// 대화 파일 탐색기의 내용 찾기(읽기만): 뿌리 안 한 폴더 아래 파일들의 글에서 찾는 말을 찾는다.
//
// - 글 그대로 · 대소문자 가리지 않고 견준다(정규식이 아니다). 한 줄 안에서만 맞는다 — 줄바꿈이 든 찾는 말은 맞는 것이 없다.
// - git 저장소면 `git grep`(추적 · 미추적, 무시된 파일 · 바이너리 제외), 아니면 직접 훑는다(node_modules · .git · 큰 파일 · 바이너리 건너뜀).
//   git grep -i(C 로캘)는 ASCII만 접으므로, ASCII 밖 글자나 i · k가 든 찾는 말은 git ls-files가 고른 파일(같은 범위)을 직접 견준다(gitFoldSafe).
//   직접 훑다가 `.git`이 든 폴더(작업 폴더 안의 프로젝트 저장소)를 만나면 그 아래는 git grep으로 찾는다 — 무시된 파일이 섞이지 않게.
// - 찾는 말은 셸에 넘기지 않는다: files.ts의 git()이 셸 없이 인자 배열로 부르고, 찾는 말은 `-e` 바로 뒤 · 경로는 `--` 뒤라 옵션으로 읽히지 않는다.
// - 맞은 곳의 자리(시작 · 길이)는 서버가 계산한다(UTF-16 단위 — 웹이 String.slice로 그대로 쓴다). git이 준 줄도 여기서 다시 견줘 자리를 잡는다.
// - 상한(FILE_LIMITS의 search* · maxSearch*): 시간 · 맞은 줄 수 · 파일 수 · 줄 길이 · 파일 크기. 넘으면 그때까지 찾은 것만 + truncated와 까닭.
import { lstatSync, realpathSync, statSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { Db } from './db.ts';
import { fail, git, lim, resolveInRoot, toSlash, within, type FileLimits, type FileRoot, type LimitOpt } from './files.ts';

export interface SearchRange {
  /** text 안의 시작 자리(UTF-16 단위) */
  start: number;
  length: number;
}
export interface SearchHit {
  /** 줄 번호(1부터) */
  line: number;
  /** 줄 글. 줄 끝 CR은 뺀다. 길면 첫 맞은 곳 둘레만. */
  text: string;
  /** 줄의 앞 · 뒤를 잘랐는가 */
  cut_before: boolean;
  cut_after: boolean;
  /** 맞은 곳들(text 기준, 겹치지 않음, 앞에서부터) */
  ranges: SearchRange[];
}
export interface SearchFile {
  /** 뿌리 기준 상대 경로 — /api/files/content · diff에 그대로 넘긴다. */
  path: string;
  hits: SearchHit[];
}
export type SearchCutReason = 'max_matches' | 'max_files' | 'timeout' | 'output';
export interface ContentSearch {
  root: FileRoot;
  /** 찾은 폴더(뿌리 기준) */
  path: string;
  q: string;
  /** 찾은 폴더가 git 저장소 안이라 git grep으로 찾았는가 */
  git: boolean;
  /** 파일마다 묶은 결과(경로순) */
  files: SearchFile[];
  /** 맞은 줄 수(돌려준 것) */
  matches: number;
  /** 상한에 닿아 앞부분만 돌려줬는가 */
  truncated: boolean;
  reason: SearchCutReason | null;
}

/** git이 바이너리를 가를 때 보는 앞부분 크기와 같게. */
const BINARY_SNIFF = 8000;
const META_BUF = 64 * 1024;
const SKIP_DIRS = new Set(['node_modules', '.git']);

// ───────────────────────── 맞은 곳 ─────────────────────────

/** 글을 한 글자씩 소문자로 바꾸며, 바뀐 글의 자리 → 원래 글의 [시작, 끝) 자리를 함께 둔다(소문자가 되며 길이가 바뀌는 글자가 있다). */
function fold(s: string): { f: string; from: number[]; to: number[] } {
  let f = '';
  const from: number[] = [];
  const to: number[] = [];
  let i = 0;
  for (const ch of s) {
    const low = ch.toLowerCase();
    for (let k = 0; k < low.length; k++) {
      from.push(i);
      to.push(i + ch.length);
    }
    f += low;
    i += ch.length;
  }
  return { f, from, to };
}

/** 줄 안에서 q가 맞는 곳들(대소문자 무시 · 글 그대로 · 겹치지 않게). 자리는 원래 줄 기준. */
export function findRanges(line: string, q: string): SearchRange[] {
  if (!q) return [];
  const { f, from, to } = fold(line);
  const fq = fold(q).f;
  const out: SearchRange[] = [];
  let at = 0;
  for (;;) {
    const k = f.indexOf(fq, at);
    if (k < 0) break;
    const start = from[k]!;
    const end = to[k + fq.length - 1]!;
    const prev = out[out.length - 1];
    if (!prev || start >= prev.start + prev.length) out.push({ start, length: end - start });
    at = k + fq.length;
  }
  return out;
}

/** 긴 줄은 첫 맞은 곳이 보이게 max 글자만 남긴다. 대리 쌍을 가르지 않는다. */
function clip(text: string, ranges: SearchRange[], max: number): Omit<SearchHit, 'line'> {
  if (text.length <= max) return { text, cut_before: false, cut_after: false, ranges };
  const first = ranges[0]!;
  let s = 0;
  if (first.start + first.length > max) s = Math.max(0, Math.min(first.start - Math.floor(Math.max(0, max - first.length) / 2), text.length - max));
  let e = Math.min(text.length, s + max);
  if (s > 0 && /[\udc00-\udfff]/.test(text[s]!)) s++;
  if (e < text.length && /[\ud800-\udbff]/.test(text[e - 1]!)) e--;
  const rs: SearchRange[] = [];
  for (const r of ranges) {
    const a = Math.max(r.start, s);
    const b = Math.min(r.start + r.length, e);
    if (b > a) rs.push({ start: a - s, length: b - a });
  }
  return { text: text.slice(s, e), cut_before: s > 0, cut_after: e < text.length, ranges: rs };
}

// ───────────────────────── 모으기 ─────────────────────────

class Collector {
  files = new Map<string, SearchFile>();
  matches = 0;
  reason: SearchCutReason | null = null;
  private readonly deadline: number;
  private readonly q: string;
  private readonly L: FileLimits;
  constructor(q: string, L: FileLimits) {
    this.q = q;
    this.L = L;
    this.deadline = Date.now() + L.searchTimeoutMs;
  }
  get done(): boolean {
    return this.reason !== null;
  }
  /** 남은 시간(ms). 다 썼으면 까닭을 'timeout'으로 두고 0. */
  left(): number {
    if (this.reason) return 0;
    const n = this.deadline - Date.now();
    if (n <= 0) {
      this.reason = 'timeout';
      return 0;
    }
    return n;
  }
  /** 한 줄을 견줘 맞으면 담는다. 상한에 닿으면 false(그만 찾는다). */
  add(rel: string, line: number, raw: string): boolean {
    if (this.reason) return false;
    const text = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const ranges = findRanges(text, this.q);
    if (!ranges.length) return true;
    let f = this.files.get(rel);
    if (!f && this.files.size >= this.L.maxSearchFiles) return this.stop('max_files');
    if (this.matches >= this.L.maxSearchMatches) return this.stop('max_matches');
    if (!f) this.files.set(rel, (f = { path: rel, hits: [] }));
    f.hits.push({ line, ...clip(text, ranges, this.L.maxSearchLineChars) });
    this.matches++;
    return true;
  }
  stop(reason: SearchCutReason): false {
    this.reason ??= reason;
    return false;
  }
}

// ───────────────────────── git grep ─────────────────────────

/**
 * git grep -i(LC_ALL=C)이 findRanges와 같은 줄을 빠짐없이 내는 찾는 말인가.
 * C 로캘의 -i는 ASCII 글자만 접는다. 그래서 소문자로 바꾼 찾는 말이 모두 ASCII이고,
 * 소문자로 바꾸면 ASCII가 되는 ASCII 밖 글자(U+212A 켈빈 기호 → k, U+0130 İ → i̇)가 닿는 i · k가 없을 때만 git grep에 맡긴다.
 * 아니면 git이 고른 파일 목록(추적 · 미추적, 무시 제외)을 받아 직접 견준다 — git이 넘긴 줄도 어차피 findRanges로 다시 견준다.
 */
export function gitFoldSafe(q: string): boolean {
  return /^[\x00-\x7f]*$/.test(q) && !/[ik]/i.test(q);
}

/** git ls-files로 dir 아래 추적 · 미추적(무시 제외) 파일을 받아 직접 견준다. 경로는 dir 기준. */
async function gitListSearch(rootReal: string, dir: string, L: FileLimits, c: Collector, left: number): Promise<boolean> {
  const g = await git(dir, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.'], { ...L, gitTimeoutMs: left });
  if (!g.ok && !g.overflow && !g.timedOut) return false;
  const list = g.out.split('\0');
  if (!g.ok) list.pop(); // 잘린 끝 조각
  const names = [...new Set(list.filter(Boolean))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const p of names) {
    if (!c.left()) break;
    const abs = join(dir, ...p.split('/'));
    if (!within(rootReal, abs)) continue;
    let target: string;
    let st;
    try {
      // git grep처럼 링크는 대상을 따라 읽지 않는다 — 링크가 무시된 파일을 가리키면 그 글이 새어 나간다.
      if (lstatSync(abs).isSymbolicLink()) continue;
      target = realpathSync(abs);
      if (!within(rootReal, target)) continue;
      st = statSync(target);
    } catch {
      continue; // 지워진 추적 파일 등
    }
    if (!st.isFile()) continue; // 하위 모듈 · 폴더 링크
    if (!(await scanFile(rootReal, abs, target, st.size, L, c))) break;
  }
  if (!c.done && g.timedOut) c.stop('timeout');
  if (!c.done && g.overflow) c.stop('output');
  return true;
}

/**
 * dir(실제 경로) 아래를 git grep으로 찾는다. dir이 git 저장소 안이 아니거나 git이 실패하면 false(직접 훑기로).
 * 출력 꼴(--null): `경로\0줄번호\0줄글\n`. 경로는 dir 기준이다.
 */
async function gitSearch(rootReal: string, dir: string, q: string, L: FileLimits, c: Collector): Promise<boolean> {
  const left = c.left();
  if (!left) return false; // 시간이 없다 — 부른 쪽의 직접 훑기도 곧 멈춘다
  const top = await git(dir, ['rev-parse', '--show-toplevel'], { ...L, gitTimeoutMs: left }, META_BUF);
  if (!top.ok) return false;
  const left2 = c.left();
  if (!left2) return true;
  if (!gitFoldSafe(q)) return gitListSearch(rootReal, dir, L, c, left2);
  const g = await git(dir, [
    'grep', '--no-color', '-n', '-I', '-i', '-F', '--untracked', '--exclude-standard', '--null',
    '-e', q, '--', '.',
  ], { ...L, gitTimeoutMs: left2 });
  // 맞은 것이 없으면 1로 끝난다. 시간 · 출력 상한이 아닌 실패(그 밖의 코드)는 직접 훑기로 넘긴다.
  if (!g.ok && !g.overflow && !g.timedOut && g.exitCode !== 1) return false;
  const sizeOk = new Map<string, boolean>();
  const fileOk = (abs: string): boolean => {
    let ok = sizeOk.get(abs);
    if (ok === undefined) {
      try {
        const r = realpathSync(abs);
        ok = within(rootReal, r) && statSync(r).size <= L.maxSearchFileBytes;
      } catch {
        ok = false;
      }
      sizeOk.set(abs, ok);
    }
    return ok;
  };
  const out = g.out;
  let i = 0;
  while (i < out.length && !c.done) {
    const a = out.indexOf('\0', i);
    const b = a < 0 ? -1 : out.indexOf('\0', a + 1);
    const e = b < 0 ? -1 : out.indexOf('\n', b + 1);
    if (e < 0) break; // 잘린 끝 조각
    const p = out.slice(i, a);
    const line = Number(out.slice(a + 1, b));
    const text = out.slice(b + 1, e);
    i = e + 1;
    const abs = join(dir, ...p.split('/'));
    if (!within(rootReal, abs) || !Number.isInteger(line) || !fileOk(abs)) continue;
    c.add(toSlash(relative(rootReal, abs)), line, text);
  }
  if (!c.done && g.timedOut) c.stop('timeout');
  if (!c.done && g.overflow) c.stop('output');
  return true;
}

// ───────────────────────── 직접 훑기 ─────────────────────────

/** dir(실제 경로) 아래를 이름순으로 훑는다. 폴더 링크는 따라가지 않고, 파일 링크는 뿌리 안을 가리킬 때만 읽는다. */
async function walk(rootReal: string, dir: string, q: string, L: FileLimits, c: Collector, top: boolean): Promise<void> {
  if (!c.left()) return;
  let names;
  try {
    names = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  // 안쪽의 git 저장소는 git grep으로(무시된 파일을 빼려고). 맨 위는 이미 해 봤다.
  if (!top && names.some((d) => d.name === '.git') && (await gitSearch(rootReal, dir, q, L, c))) return;
  names.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const d of names) {
    if (!c.left()) return;
    if (SKIP_DIRS.has(d.name)) continue;
    const abs = join(dir, d.name);
    let target = abs;
    let st;
    try {
      const ls = lstatSync(abs);
      if (ls.isSymbolicLink()) {
        target = realpathSync(abs);
        if (!within(rootReal, target)) continue;
        st = statSync(target);
        if (st.isDirectory()) continue; // 폴더 링크는 따라가지 않는다(돌고 도는 것을 막는다)
      } else st = ls;
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      await walk(rootReal, abs, q, L, c, false);
      continue;
    }
    if (!st.isFile()) continue;
    if (!(await scanFile(rootReal, abs, target, st.size, L, c))) return;
  }
}

/** 파일 하나를 읽어 줄마다 견준다(큰 파일 · 바이너리 건너뜀). 상한에 닿으면 false. */
async function scanFile(rootReal: string, abs: string, target: string, size: number, L: FileLimits, c: Collector): Promise<boolean> {
  if (size > L.maxSearchFileBytes) return true;
  let buf: Buffer;
  try {
    buf = await readFile(target);
  } catch {
    return true;
  }
  if (buf.subarray(0, BINARY_SNIFF).includes(0)) return true;
  const rel = toSlash(relative(rootReal, abs));
  const lines = buf.toString('utf8').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  for (let n = 0; n < lines.length; n++) if (!c.add(rel, n + 1, lines[n]!)) return false;
  return true;
}

// ───────────────────────── 찾기 ─────────────────────────

/** 찾는 말 검사: 글 · NUL 없음 · 두 글자 이상 · 상한 이하. 앞뒤 빈칸도 찾는 말의 일부다(글 그대로). */
function checkQuery(q: unknown, L: FileLimits): string {
  if (typeof q !== 'string') throw fail('files_bad_query', '찾는 말(q)이 없습니다.');
  if (q.includes('\0')) throw fail('files_bad_query', '찾는 말에 NUL이 있습니다.');
  const n = [...q].length;
  if (n < 2) throw fail('files_bad_query', '찾는 말은 두 글자 이상이어야 합니다.');
  if (n > L.maxSearchQueryChars) throw fail('files_bad_query', `찾는 말이 너무 깁니다(${L.maxSearchQueryChars}글자까지).`);
  return q;
}

/** 뿌리 id + 뿌리 안 폴더(그 아래만) + 찾는 말. 경로 검사는 resolveInRoot(뿌리 밖 · 뿌리 밖 링크 거절)를 그대로 지난다. */
export async function searchContent(db: Db, rootId: string, rel: unknown, q: unknown, opts: LimitOpt = {}): Promise<ContentSearch> {
  const L = lim(opts);
  const r = resolveInRoot(db, rootId, rel);
  if (!r.stat.isDirectory()) throw fail('files_not_a_dir', `폴더가 아닙니다: ${r.rel}`);
  const query = checkQuery(q, L);
  const c = new Collector(query, L);
  let isGit = false;
  // 한 줄 안에서만 맞으니 줄바꿈이 든 말은 맞는 것이 없다 — git에 넘기면 줄마다 따로 찾는 말이 되므로 넘기지 않는다.
  if (!/[\r\n]/.test(query)) {
    isGit = await gitSearch(r.rootReal, r.real, query, L, c);
    if (!isGit) await walk(r.rootReal, r.real, query, L, c, true);
  }
  const files = [...c.files.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { root: r.root, path: r.rel, q: query, git: isGit, files, matches: c.matches, truncated: c.reason !== null, reason: c.reason };
}
