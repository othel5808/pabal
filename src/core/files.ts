// 대화 파일 탐색기의 코어: 볼 수 있는 곳(뿌리) · 경로 검사 · 한 폴더 목록(git 상태) · 파일 읽기 · 날것 열기 · 한 파일의 diff.
// 모두 읽기 전용이다. 서버 경로 · 접근 토큰 · 화면은 뒤 단계의 몫이다.
//
// 지키는 것은 뿌리 제한뿐이다(그리고 뒤 단계의 접근 토큰). `.env`를 포함해 비밀값처럼 보이는 파일을 이름 · 자리로 막지 않는다
// — 사용자가 "필요하면 열어봐야 하니까" 가리지 말라고 정했다.
//
// 목록은 "폴더를 펼칠 때 한 폴더씩" 읽는다. 기본 작업 폴더에는 프로젝트 폴더가 여럿 들고 그 안에 node_modules 같은 큰 폴더가 있을 수 있어,
// 한 번에 읽으면 상한에 금방 닿아 정작 보려던 곳이 잘린다. 한 폴더씩이면 펼치지 않은 폴더(node_modules · .git 포함)는 아예 읽지 않고,
// 상한도 폴더마다 걸린다. 대신 경로로 찾기는 웹이 지금까지 읽은 폴더 안에서만 된다(뒤 단계가 알아야 할 점).
import { execFile } from 'node:child_process';
import { closeSync, lstatSync, openSync, readdirSync, readSync, realpathSync, statSync, type Stats } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import type { Db, Row } from './db.ts';
import { listProjects } from './config.ts';
import { sniffFile } from './attachments.ts';
import { IrisError } from './util.ts';

// ───────────────────────── 한도 ─────────────────────────

/**
 * 한도 값. 설정으로 빼지 않는다 — 사용자가 고를 값이 아니라 응답 크기 · 기다림을 묶는 안전선이고, 설정으로 빼면 지켜야 할 입력만 는다.
 * 시험은 함수의 `limits`로 작은 값을 주입한다.
 */
export const FILE_LIMITS = {
  /** 한 폴더 목록의 항목 수. 넘으면 앞부분만(폴더 먼저 · 이름순) + truncated. */
  maxEntries: 2000,
  /** 파일 내용(글)으로 돌려줄 앞부분 바이트. 화면에서 읽을 만한 크기. */
  maxTextBytes: 512 * 1024,
  /** 날것 열기(미리 보기 · 내려받기) 크기. 첨부 상한(attachments의 MAX_FILE_BYTES)과 같게 — 영상 · 소리가 크다. */
  maxRawBytes: 100 * 1024 * 1024,
  /** 한 파일 diff의 출력 바이트. */
  maxDiffBytes: 512 * 1024,
  /** git 명령 하나의 시간 제한. 넘으면 그 정보 없이("git 아님"처럼) 목록만 보인다. */
  gitTimeoutMs: 5000,
  /** git 목록 출력 상한. status가 넘으면 git 정보를 버리고, 미추적 폴더를 펴는 ls-files가 넘으면 앞부분만 + changes_truncated. */
  gitMaxBuffer: 8 * 1024 * 1024,
  /** 변경 목록 항목 수. */
  maxChanges: 1000,
  /** 미추적 파일의 +줄을 세려고 읽는 바이트(이보다 크면 add는 null). */
  maxCountBytes: 1024 * 1024,
  /** 내용 찾기(file-search.ts) 하나의 시간 제한. 넘으면 그때까지 찾은 것만 + truncated('timeout'). */
  searchTimeoutMs: 5000,
  /** 내용 찾기의 맞은 줄 수(모든 파일을 합쳐). */
  maxSearchMatches: 500,
  /** 내용 찾기에서 맞은 줄이 있는 파일 수. */
  maxSearchFiles: 200,
  /** 맞은 줄 하나로 돌려줄 글자 수(UTF-16 단위). 넘으면 첫 맞은 곳 둘레만 + cut_before · cut_after. */
  maxSearchLineChars: 300,
  /** 이보다 큰 파일은 내용 찾기에서 건너뛴다. */
  maxSearchFileBytes: 1024 * 1024,
  /** 찾는 말의 글자 수 상한. */
  maxSearchQueryChars: 200,
};
export type FileLimits = typeof FILE_LIMITS;
export type LimitOpt = { limits?: Partial<FileLimits> };
export const lim = (o?: LimitOpt): FileLimits => ({ ...FILE_LIMITS, ...(o?.limits ?? {}) });

/** 펼치기 전에는 읽지 않는 큰 폴더. 웹이 접어 두라는 표시(heavy)로만 쓴다 — 한 폴더씩 읽으니 펼치기 전에는 어차피 세지 않는다. */
const HEAVY = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', 'dist', 'build', 'target', '.next', '.cache', '.turbo', 'coverage']);

// ───────────────────────── 오류 ─────────────────────────

/** 정해진 오류 코드. IrisError의 status가 그대로 HTTP 상태가 된다. */
export const FILE_ERRORS = {
  files_unknown_root: 404,
  files_root_missing: 404,
  files_root_unviewable: 403,
  files_bad_path: 400,
  files_outside_root: 403,
  files_not_found: 404,
  files_not_a_file: 400,
  files_not_a_dir: 400,
  files_too_large: 413,
  files_bad_query: 400,
} as const;
export type FileErrorCode = keyof typeof FILE_ERRORS;
export const fail = (code: FileErrorCode, message: string): IrisError => new IrisError(code, message, FILE_ERRORS[code]);

// ───────────────────────── 뿌리 ─────────────────────────

export interface FileRoot {
  /** `workspace` 또는 `project:<프로젝트 id>` */
  id: string;
  kind: 'workspace' | 'project';
  name: string;
  /** 보여 주기용 절대 경로(요청은 이 값을 받지 않는다 — 뿌리 id + 상대 경로만 받는다). */
  path: string;
  project_id: string | null;
  exists: boolean;
  viewable: boolean;
  /** viewable이 false인 까닭 한 줄. */
  reason: string | null;
}

export const real = (p: string): string | null => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};
/** child가 parent 안(같은 곳 포함)인가. 둘 다 실제 경로여야 한다. */
export const within = (parent: string, child: string): boolean => {
  const rel = relative(parent, child);
  return !(rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel));
};
export const toSlash = (p: string): string => p.split(sep).join('/');

export const workspaceDir = (db: Db): string => join(db.home, 'workspace');

/**
 * 뿌리 목록: 기본 작업 폴더 + 등록된 프로젝트 폴더. 데이터 홈의 다른 것(DB · 토큰 · 로그인 폴더 · 로그 · 백업 · worktrees)은 뿌리가 아니다.
 * 프로젝트 폴더가 데이터 홈 자체 · 그 위 폴더 · 기본 작업 폴더 밖의 데이터 홈 안이면 볼 수 없음으로 둔다.
 */
export function listRoots(db: Db): FileRoot[] {
  const homeReal = real(db.home) ?? db.home;
  const ws = workspaceDir(db);
  const wsReal = real(ws);
  const out: FileRoot[] = [{
    id: 'workspace', kind: 'workspace', name: '기본 작업 폴더', path: ws, project_id: null,
    exists: wsReal !== null && isDir(wsReal), viewable: true, reason: null,
  }];
  for (const p of listProjects(db)) {
    const path = String(p.path);
    const r = real(path);
    const exists = r !== null && isDir(r);
    let reason: string | null = null;
    if (r !== null) {
      if (within(r, homeReal)) reason = r === homeReal ? 'Iris 데이터 홈 자체라 볼 수 없습니다.' : 'Iris 데이터 홈을 품은 폴더라 볼 수 없습니다.';
      else if (within(homeReal, r) && !(wsReal && within(wsReal, r))) reason = 'Iris 데이터 홈 안(기본 작업 폴더 밖)이라 볼 수 없습니다.';
    }
    out.push({ id: `project:${p.id}`, kind: 'project', name: String(p.name), path, project_id: String(p.id), exists, viewable: reason === null, reason });
  }
  return out;
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** 뿌리 하나를 찾아 실제 경로까지 확인한다. */
function rootOf(db: Db, rootId: string): { root: FileRoot; real: string } {
  const root = typeof rootId === 'string' ? listRoots(db).find((r) => r.id === rootId) : undefined;
  if (!root) throw fail('files_unknown_root', `볼 수 있는 곳이 아닙니다: ${String(rootId)}`);
  if (!root.viewable) throw fail('files_root_unviewable', `${root.name}: ${root.reason}`);
  const r = real(root.path);
  if (!root.exists || r === null) throw fail('files_root_missing', `${root.name} 폴더가 없습니다.`);
  return { root, real: r };
}

// ───────────────────────── 경로 검사 ─────────────────────────

export interface Resolved {
  root: FileRoot;
  /** 뿌리의 실제 경로 */
  rootReal: string;
  /** 뿌리 기준 상대 경로('/'로 잇는다, 뿌리 자체는 '') */
  rel: string;
  /** 링크를 푼 실제 경로(뿌리 안임이 확인됨) */
  real: string;
  stat: Stats;
}

/** 입력 경로를 조각으로: 절대 경로 · `..` · NUL · 역슬래시는 거절, `.`과 빈 조각은 버린다. */
function cleanRel(rel: unknown): string {
  if (rel === undefined || rel === null) return '';
  if (typeof rel !== 'string') throw fail('files_bad_path', '경로는 글이어야 합니다.');
  if (rel.includes('\0')) throw fail('files_bad_path', '경로에 NUL이 있습니다.');
  if (rel.includes('\\')) throw fail('files_bad_path', '경로에 역슬래시를 쓸 수 없습니다.');
  if (rel.startsWith('/') || isAbsolute(rel) || /^[a-zA-Z]:/.test(rel)) throw fail('files_bad_path', '절대 경로는 받지 않습니다 — 뿌리 안의 상대 경로만.');
  const parts = rel.split('/').filter((s) => s !== '' && s !== '.');
  if (parts.includes('..')) throw fail('files_bad_path', '경로에 ".."를 쓸 수 없습니다.');
  return parts.join('/');
}

/**
 * 뿌리 id + 상대 경로를 실제 경로로 푼다. 링크를 푼 실제 경로가 뿌리의 실제 경로 밖이면 거절한다
 * (agent/tools.ts의 insideHome과 같은 방식 — 링크를 풀지 않고 견주면 뿌리 밖 링크를 놓친다).
 */
export function resolveInRoot(db: Db, rootId: string, rel: unknown): Resolved {
  const clean = cleanRel(rel);
  const { root, real: rootReal } = rootOf(db, rootId);
  const abs = clean ? join(rootReal, ...clean.split('/')) : rootReal;
  let r: string;
  try {
    r = realpathSync(abs);
  } catch {
    // 끊긴 링크 · 없는 파일. 링크 자체가 있는지로 "뿌리 밖 링크"를 가르지 않는다 — 어느 쪽이든 내줄 것이 없다.
    throw fail('files_not_found', `없는 경로입니다: ${clean}`);
  }
  if (!within(rootReal, r)) throw fail('files_outside_root', `뿌리 밖을 가리킵니다: ${clean}`);
  return { root, rootReal, rel: clean, real: r, stat: statSync(r) };
}

/**
 * 디스크에 없는 경로(지운 추적 파일)를 뿌리 안의 자리로 푼다 — diff에만 쓴다.
 * 남아 있는 가장 가까운 윗 폴더를 실제 경로로 풀어 뿌리 안인지 견주고, 없는 나머지 조각을 그 뒤에 잇는다
 * (없는 조각에는 따라갈 링크가 없다). 무엇이든 디스크에 있으면(끊긴 링크 포함) 이 길로 오지 않는다.
 */
function resolveGone(db: Db, rootId: string, rel: unknown): { root: FileRoot; rootReal: string; rel: string; abs: string } {
  const clean = cleanRel(rel);
  const { root, real: rootReal } = rootOf(db, rootId);
  const parts = clean.split('/');
  try {
    lstatSync(join(rootReal, ...parts));
    throw fail('files_not_found', `없는 경로입니다: ${clean}`);
  } catch (e) {
    if (e instanceof IrisError) throw e;
  }
  for (let i = parts.length - 1; i >= 0; i--) {
    const up = real(join(rootReal, ...parts.slice(0, i)));
    if (up === null) continue;
    if (!within(rootReal, up)) throw fail('files_outside_root', `뿌리 밖을 가리킵니다: ${clean}`);
    const abs = join(up, ...parts.slice(i));
    return { root, rootReal, rel: toSlash(relative(rootReal, abs)), abs };
  }
  throw fail('files_not_found', `없는 경로입니다: ${clean}`);
}

// ───────────────────────── git ─────────────────────────

export type GitStatus = 'modified' | 'added' | 'deleted' | 'untracked' | 'ignored';
export interface GitChange { path: string; status: Exclude<GitStatus, 'ignored'>; add: number | null; del: number | null }
export interface GitInfo {
  /** 저장소 꼭대기의 뿌리 기준 경로. 뿌리가 저장소 안쪽이면 ''. */
  top: string;
  branch: string | null;
  head: { hash: string; subject: string } | null;
  /** push 전 커밋 수. 상류가 없으면 null. */
  ahead: number | null;
  /** 커밋하지 않은 변경(무시된 파일은 빼고), 뿌리 기준 경로. */
  changes: GitChange[];
  changes_truncated: boolean;
}

/** git을 셸 없이, 시간 제한 · 출력 상한을 두고 부른다. 저장소 설정이 명령을 돌리지 못하게(fsmonitor · 외부 diff · textconv) 끈다. */
export function git(cwd: string, args: string[], L: FileLimits, maxBuffer = L.gitMaxBuffer): Promise<{ ok: boolean; out: string; overflow: boolean; timedOut?: boolean; exitCode?: number }> {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('GIT_')) env[k] = v;
  Object.assign(env, { GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_LITERAL_PATHSPECS: '1', LC_ALL: 'C' });
  const flags = ['-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false', '-c', 'color.ui=false', '-c', 'diff.external=', '-c', 'core.pager=cat'];
  return new Promise((res) => {
    execFile('git', [...flags, ...args], { cwd, env, encoding: 'utf8', timeout: L.gitTimeoutMs, killSignal: 'SIGKILL', maxBuffer }, (err, stdout) => {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return res({ ok: false, out: String(stdout ?? ''), overflow: true });
      // 시간 제한으로 죽였는지 · 끝난 코드(git grep은 맞은 것이 없으면 1로 끝난다)를 함께 — 내용 찾기가 가른다.
      const timedOut = Boolean((err as { killed?: boolean } | null)?.killed);
      res({ ok: !err, out: String(stdout ?? ''), overflow: false, timedOut, exitCode: typeof code === 'number' ? code : err ? undefined : 0 });
    });
  });
}

/** 한 줄짜리 git 출력(경로 · 브랜치 · 머리 커밋 · 수)의 상한. gitMaxBuffer는 목록 출력(status · numstat · ls-files)에만 쓴다. */
const META_BUF = 64 * 1024;

/** 빈 트리(sha1). 커밋이 아직 없는 저장소에서 HEAD 대신 견줄 기준. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

interface GitScan {
  info: GitInfo;
  /** 뿌리 기준 경로 → 상태. 폴더 상태(미추적 · 무시 폴더)는 '경로/'로 끝난다. */
  status: Map<string, GitStatus>;
  /** 파일 단위 변경(무시 빼고, 미추적 폴더는 안의 파일로 편 것). 폴더별 바뀐 수를 센다. */
  changed: Map<string, Exclude<GitStatus, 'ignored'>>;
  /** 뿌리 기준 경로를 git이 받는 상대 경로로(저장소 꼭대기 cwd 기준). */
  repoTop: string;
  rev: string;
}

/**
 * dir(실제 경로)이 든 저장소의 상태를 뿌리 범위 안에서 읽는다. git이 아니거나 실패 · 시간 초과 · 출력 초과면 null.
 * 기본 작업 폴더 안의 프로젝트 저장소처럼 뿌리보다 안쪽의 저장소도 그 폴더를 펼치면 잡힌다.
 */
async function scanGit(rootReal: string, dir: string, L: FileLimits): Promise<GitScan | null> {
  const t = await git(dir, ['rev-parse', '--show-toplevel'], L, META_BUF);
  if (!t.ok) return null;
  const repoTop = real(t.out.trim());
  if (!repoTop) return null;
  // 저장소 꼭대기가 뿌리 위면 뿌리만, 안쪽이면 그 저장소만 본다.
  const scope = within(rootReal, repoTop) ? repoTop : rootReal;
  const spec = toSlash(relative(repoTop, scope)) || '.';
  const fromTop = (p: string): string | null => {
    const abs = join(repoTop, p);
    if (!within(rootReal, abs)) return null;
    return toSlash(relative(rootReal, abs));
  };
  const [br, head, hasHead] = await Promise.all([
    git(repoTop, ['symbolic-ref', '--short', '-q', 'HEAD'], L, META_BUF),
    git(repoTop, ['log', '-1', '--format=%h%x00%s'], L, META_BUF),
    git(repoTop, ['rev-parse', '--verify', '-q', 'HEAD'], L, META_BUF),
  ]);
  const rev = hasHead.ok ? 'HEAD' : EMPTY_TREE;
  const [ahead, st, num] = await Promise.all([
    hasHead.ok ? git(repoTop, ['rev-list', '--count', '@{upstream}..HEAD'], L, META_BUF) : Promise.resolve({ ok: false, out: '', overflow: false }),
    git(repoTop, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=normal', '--ignored=matching', '--', spec], L),
    git(repoTop, ['diff', rev, '--numstat', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', '--', spec], L),
  ]);
  if (!st.ok) return null;

  const status = new Map<string, GitStatus>();
  for (const rec of st.out.split('\0')) {
    if (rec.length < 4) continue;
    const xy = rec.slice(0, 2);
    const p = fromTop(rec.slice(3).replace(/\/$/, ''));
    if (p === null || p === '') continue;
    const isDirRec = rec.endsWith('/');
    let s: GitStatus;
    if (xy === '??') s = 'untracked';
    else if (xy === '!!') s = 'ignored';
    else if (xy.includes('D')) s = 'deleted';
    else if (xy[0] === 'A') s = 'added';
    else s = 'modified';
    status.set(isDirRec ? `${p}/` : p, s);
  }
  const counts = new Map<string, { add: number | null; del: number | null }>();
  if (num.ok) {
    for (const rec of num.out.split('\0')) {
      const m = /^(-|\d+)\t(-|\d+)\t(.+)$/s.exec(rec);
      if (!m) continue;
      const p = fromTop(m[3]!);
      if (p) counts.set(p, { add: m[1] === '-' ? null : Number(m[1]), del: m[2] === '-' ? null : Number(m[2]) });
    }
  }
  // status는 미추적 폴더를 '폴더/' 하나로 뭉친다(그 아래 상태를 물려주는 데 쓴다). 변경 목록 · 폴더별 바뀐 수는 파일 단위여야 하니
  // 미추적 폴더 안의 파일을 ls-files로 따로 편다(무시된 것은 뺀다). 출력 상한을 넘으면 받은 앞부분만 쓰고 잘림으로 표시한다.
  const changed = new Map<string, Exclude<GitStatus, 'ignored'>>();
  let expandCut = false;
  const untrackedDirs: string[] = [];
  for (const [p, s] of status) {
    if (s === 'ignored') continue;
    if (s === 'untracked' && p.endsWith('/')) untrackedDirs.push(toSlash(relative(repoTop, join(rootReal, ...p.slice(0, -1).split('/')))));
    else changed.set(p, s);
  }
  if (untrackedDirs.length) {
    const ls = await git(repoTop, ['ls-files', '-z', '--others', '--exclude-standard', '--', ...untrackedDirs], L);
    if (!ls.ok) expandCut = true;
    const recs = ls.out.split('\0');
    if (!ls.ok || !ls.out.endsWith('\0')) recs.pop(); // 잘린 끝 조각
    for (const rec of recs) {
      const p = rec ? fromTop(rec.replace(/\/$/, '')) : null;
      if (p) changed.set(p, 'untracked');
    }
  }
  const changes: GitChange[] = [];
  for (const [path, s] of [...changed].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (changes.length >= L.maxChanges) break;
    const c = s === 'untracked' ? { add: countLines(rootReal, join(rootReal, ...path.split('/')), L), del: 0 } : counts.get(path) ?? { add: null, del: null };
    changes.push({ path, status: s, ...c });
  }
  const changesTotal = changed.size;
  const [hash, subject] = head.ok && head.out ? head.out.replace(/\n$/, '').split('\0') : [];
  return {
    status, changed, repoTop, rev,
    info: {
      top: within(rootReal, repoTop) ? toSlash(relative(rootReal, repoTop)) : '',
      branch: br.ok ? br.out.trim() || null : null,
      head: hash ? { hash, subject: subject ?? '' } : null,
      ahead: ahead.ok && /^\d+$/.test(ahead.out.trim()) ? Number(ahead.out.trim()) : null,
      changes, changes_truncated: expandCut || changesTotal > changes.length,
    },
  };
}

/**
 * 미추적 파일의 줄 수(+줄). 크거나 바이너리면 null.
 * 링크를 푼 실제 경로가 뿌리 밖이면 읽지 않고 null — 뿌리 밖 링크는 따라가지 않는다.
 */
function countLines(rootReal: string, abs: string, L: FileLimits): number | null {
  try {
    const r = realpathSync(abs);
    if (!within(rootReal, r)) return null;
    const st = statSync(r);
    if (!st.isFile() || st.size > L.maxCountBytes) return null;
    const buf = readHead(r, st.size);
    if (buf.includes(0)) return null;
    if (!buf.length) return 0;
    let n = 0;
    for (const b of buf) if (b === 10) n++;
    return buf[buf.length - 1] === 10 ? n : n + 1;
  } catch {
    return null;
  }
}

/** 뿌리 기준 경로의 상태: 제 것이 없으면 가장 가까운 미추적 · 무시 폴더를 물려받는다. */
function statusOf(status: Map<string, GitStatus>, rel: string): GitStatus | null {
  const own = status.get(rel) ?? status.get(`${rel}/`);
  if (own) return own;
  const parts = rel.split('/');
  for (let i = parts.length - 1; i > 0; i--) {
    const s = status.get(`${parts.slice(0, i).join('/')}/`);
    if (s === 'untracked' || s === 'ignored') return s;
  }
  return null;
}

/** 폴더 아래 바뀐 파일 수(파일 단위 변경에서 센다). */
function changedUnder(changed: Map<string, unknown>, rel: string): number {
  let n = 0;
  const pre = `${rel}/`;
  for (const p of changed.keys()) if (p.startsWith(pre)) n++;
  return n;
}

// ───────────────────────── 목록 ─────────────────────────

export type EntryKind = 'file' | 'dir' | 'link_outside' | 'link_broken';
export interface FileEntry {
  name: string;
  /** 뿌리 기준 상대 경로 */
  path: string;
  kind: EntryKind;
  /** 뿌리 안을 가리키는 심볼릭 링크면 true(따라간 대상의 종류 · 크기를 보인다) */
  link: boolean;
  /** 파일 크기(바이트). 폴더 · 뿌리 밖 링크는 null. */
  size: number | null;
  /** 고친 때(ms). 뿌리 밖 링크는 링크 자체의 시각. */
  mtime: number | null;
  git: GitStatus | null;
  /** 폴더면 그 아래 바뀐 파일 수(git일 때), 아니면 0. */
  changed: number;
  /** 펼치기 전에는 읽지 않는 큰 폴더(node_modules · .git 등) */
  heavy: boolean;
  /** 등록된 프로젝트의 폴더면 그 프로젝트 */
  project: { id: string; name: string } | null;
}
export interface DirListing {
  root: FileRoot;
  path: string;
  entries: FileEntry[];
  /** 상한 전의 항목 수 */
  total: number;
  truncated: boolean;
  /** git이 아니거나 git을 읽지 못하면 null("git 아님") */
  git: GitInfo | null;
}

/** 한 폴더의 목록(폴더 먼저 · 이름순). 뿌리 밖 링크는 따라가지 않고 표시만 한다. */
export async function listDir(db: Db, rootId: string, rel: unknown, opts: LimitOpt = {}): Promise<DirListing> {
  const L = lim(opts);
  const r = resolveInRoot(db, rootId, rel);
  if (!r.stat.isDirectory()) throw fail('files_not_a_dir', `폴더가 아닙니다: ${r.rel}`);
  const scan = await scanGit(r.rootReal, r.real, L);
  const projects = new Map<string, { id: string; name: string }>();
  for (const p of listProjects(db)) {
    const pr = real(String(p.path));
    if (pr) projects.set(pr, { id: String(p.id), name: String(p.name) });
  }
  // 정렬(폴더 먼저 · 이름순)과 자르기를 stat 전에 한다 — 아주 큰 폴더에서도 상한만큼만 stat한다.
  // 폴더를 가리키는 링크는 여기서는 파일 쪽에 선다(링크를 풀어 보기 전이라).
  const names = readdirSync(r.real, { withFileTypes: true });
  const order = (a: { name: string; isDirectory(): boolean }, b: { name: string; isDirectory(): boolean }): number =>
    a.isDirectory() !== b.isDirectory() ? (a.isDirectory() ? -1 : 1) : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  names.sort(order);
  const total = names.length;
  const entries: FileEntry[] = [];
  for (const d of names.slice(0, L.maxEntries)) {
    const path = r.rel ? `${r.rel}/${d.name}` : d.name;
    const abs = join(r.real, d.name);
    let kind: EntryKind;
    let st: Stats | null = null;
    let link = false;
    let target: string | null = abs;
    try {
      const ls = lstatSync(abs);
      if (ls.isSymbolicLink()) {
        link = true;
        target = real(abs);
        if (target === null) kind = 'link_broken';
        else if (!within(r.rootReal, target)) kind = 'link_outside';
        else {
          st = statSync(target);
          kind = st.isDirectory() ? 'dir' : 'file';
        }
        if (kind === 'link_broken' || kind === 'link_outside') {
          entries.push({ name: d.name, path, kind, link: false, size: null, mtime: ls.mtimeMs, git: null, changed: 0, heavy: false, project: null });
          continue;
        }
      } else {
        st = ls;
        kind = ls.isDirectory() ? 'dir' : 'file';
      }
    } catch {
      continue; // 읽는 사이에 사라진 항목
    }
    const isD = kind === 'dir';
    entries.push({
      name: d.name, path, kind, link,
      size: isD ? null : st!.size,
      mtime: st!.mtimeMs,
      git: scan ? statusOf(scan.status, path) : null,
      changed: scan && isD ? changedUnder(scan.changed, path) : 0,
      heavy: isD && HEAVY.has(d.name),
      project: isD && target ? projects.get(target) ?? null : null,
    });
  }
  return { root: r.root, path: r.rel, total, truncated: total > L.maxEntries, entries, git: scan?.info ?? null };
}

// ───────────────────────── 종류 판정 ─────────────────────────

export type FileKind = 'text' | 'markdown' | 'image' | 'audio' | 'video' | 'pdf' | 'html' | 'svg' | 'binary';

/** 브라우저 안에서 그려도 되는 형식(서버가 정한 목록). 머리를 보고 판정한 형식만 — 이름이 png여도 내용이 HTML이면 들지 않는다. */
const SAFE_TYPES = new Set([
  'application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp',
  'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/flac', 'audio/mp4', 'audio/webm',
  'video/mp4', 'video/webm', 'video/ogg', 'video/quicktime',
]);
const HEAD_BYTES = 4096;

export function readHead(abs: string, n: number): Buffer {
  const fd = openSync(abs, 'r');
  try {
    const buf = Buffer.alloc(n);
    let got = 0;
    while (got < n) {
      const k = readSync(fd, buf, got, n - got, got);
      if (k <= 0) break;
      got += k;
    }
    return buf.subarray(0, got);
  } finally {
    closeSync(fd);
  }
}

/**
 * 종류 판정. attachments.ts의 sniffFile(머리로 판정)을 쓰고, 이름은 HTML · SVG · 마크다운을 가를 때만 본다.
 * media_type은 SAFE_TYPES에 드는 것만 그대로 두고, 나머지는 글이면 text/plain, 아니면 application/octet-stream.
 */
export function kindOfFile(name: string, head: Buffer): { kind: FileKind; media_type: string } {
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
  const s = sniffFile(head, name);
  // 글인지는 따로 본다: sniffFile은 끝 4바이트를 덮어놓고 빼서 한글처럼 여러 바이트 글자가 중간에서 갈리면 글로 보지 못한다.
  const textual = !(s && s.kind !== 'document') && s?.media_type !== 'application/pdf' && isUtf8Text(head);
  if (ext === 'svg' && textual) return { kind: 'svg', media_type: 'text/plain; charset=utf-8' };
  if ((ext === 'html' || ext === 'htm') && textual) return { kind: 'html', media_type: 'text/plain; charset=utf-8' };
  if (s && SAFE_TYPES.has(s.media_type)) {
    const kind: FileKind = s.media_type === 'application/pdf' ? 'pdf' : s.kind === 'image' ? 'image' : s.kind === 'audio' ? 'audio' : s.kind === 'video' ? 'video' : 'binary';
    return { kind, media_type: s.media_type };
  }
  if (textual) return { kind: ext === 'md' || ext === 'markdown' ? 'markdown' : 'text', media_type: 'text/plain; charset=utf-8' };
  return { kind: 'binary', media_type: 'application/octet-stream' };
}

/** 머리에 0 바이트가 없고(끝의 잘린 글자를 빼면) UTF-8로 읽히는가. 빈 파일은 글. */
function isUtf8Text(head: Buffer): boolean {
  if (head.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(head.subarray(0, completeEnd(head)));
    return true;
  } catch {
    return false;
  }
}

/** 끝이 글자 중간이면 그 글자의 시작 자리, 아니면 길이. */
function completeEnd(buf: Buffer): number {
  const end = buf.length;
  let i = end - 1;
  while (i >= 0 && i > end - 4 && (buf[i]! & 0xc0) === 0x80) i--;
  if (i < 0) return end;
  const b = buf[i]!;
  const need = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1;
  return end - i < need ? i : end;
}

/** 앞부분 바이트를 글로: 끝이 글자 중간이면 그 글자는 뺀다. */
function decodeHead(buf: Buffer): string {
  return buf.subarray(0, completeEnd(buf)).toString('utf8');
}

// ───────────────────────── 파일 읽기 ─────────────────────────

export interface FileContent {
  root: FileRoot;
  path: string;
  name: string;
  size: number;
  mtime: number;
  kind: FileKind;
  media_type: string;
  /** 글(글 · 마크다운 · HTML · SVG)이면 앞부분, 아니면 null. HTML · SVG도 글로만 준다. */
  text: string | null;
  truncated: boolean;
  /** git이면 이 파일의 상태, 아니면 null */
  git: GitStatus | null;
}

const TEXT_KINDS = new Set<FileKind>(['text', 'markdown', 'html', 'svg']);

export async function readFile(db: Db, rootId: string, rel: unknown, opts: LimitOpt = {}): Promise<FileContent> {
  const L = lim(opts);
  const r = resolveInRoot(db, rootId, rel);
  if (!r.stat.isFile()) throw fail('files_not_a_file', `파일이 아닙니다: ${r.rel || '(뿌리)'}`);
  const size = r.stat.size;
  const head = readHead(r.real, Math.min(size, Math.max(HEAD_BYTES, L.maxTextBytes)));
  const { kind, media_type } = kindOfFile(basename(r.rel), head.subarray(0, HEAD_BYTES));
  const isText = TEXT_KINDS.has(kind);
  const scan = await scanGit(r.rootReal, dirname(r.real), L);
  return {
    root: r.root, path: r.rel, name: basename(r.rel), size, mtime: r.stat.mtimeMs, kind, media_type,
    text: isText ? decodeHead(head.subarray(0, L.maxTextBytes)) : null,
    truncated: isText && size > L.maxTextBytes,
    git: scan ? statusOf(scan.status, r.rel) : null,
  };
}

// ───────────────────────── 날것 열기 ─────────────────────────

export interface RawFile {
  root: FileRoot;
  path: string;
  name: string;
  /** 경로 검사를 거친 실제 경로. 뒤 단계는 이 경로만 연다. */
  real: string;
  size: number;
  kind: FileKind;
  /** 서버가 정한 안전한 형식만 그대로, 나머지는 text/plain(글) · application/octet-stream. HTML · SVG는 text/plain. */
  content_type: string;
  /** 브라우저 안에서 그려도 되는지(PDF · 그림 · 소리 · 영상만). false면 내려받기(attachment)로. */
  inline: boolean;
}

export async function openRaw(db: Db, rootId: string, rel: unknown, opts: LimitOpt = {}): Promise<RawFile> {
  const L = lim(opts);
  const r = resolveInRoot(db, rootId, rel);
  if (!r.stat.isFile()) throw fail('files_not_a_file', `파일이 아닙니다: ${r.rel || '(뿌리)'}`);
  if (r.stat.size > L.maxRawBytes) throw fail('files_too_large', `파일이 너무 큽니다(${r.stat.size}바이트, 상한 ${L.maxRawBytes}).`);
  const { kind, media_type } = kindOfFile(basename(r.rel), readHead(r.real, HEAD_BYTES));
  const inline = SAFE_TYPES.has(media_type);
  return { root: r.root, path: r.rel, name: basename(r.rel), real: r.real, size: r.stat.size, kind, content_type: media_type, inline };
}

// ───────────────────────── 한 파일의 diff ─────────────────────────

export interface FileDiff {
  root: FileRoot;
  path: string;
  /** git 저장소 안인가 */
  git: boolean;
  status: GitStatus | null;
  /** 커밋하지 않은 변경(미추적은 전부 더해진 것으로). 없으면 ''. */
  diff: string;
  truncated: boolean;
}

export async function diffFile(db: Db, rootId: string, rel: unknown, opts: LimitOpt = {}): Promise<FileDiff> {
  const L = lim(opts);
  let r: { root: FileRoot; rootReal: string; rel: string; abs: string; dir: string };
  let gone: IrisError | null = null;
  try {
    const x = resolveInRoot(db, rootId, rel);
    if (!x.stat.isFile()) throw fail('files_not_a_file', `파일이 아닙니다: ${x.rel || '(뿌리)'}`);
    // git에 넘기는 경로는 뿌리 안의 경로(링크를 풀지 않은) — 링크 자체가 추적 대상이다.
    r = { root: x.root, rootReal: x.rootReal, rel: x.rel, abs: join(x.rootReal, ...x.rel.split('/')), dir: dirname(x.real) };
  } catch (e) {
    // 지운 추적 파일은 디스크에 없다 — 남은 윗 폴더로 뿌리 안임을 확인하고, git이 "지움"이라고 할 때만 diff를 준다.
    if (!(e instanceof IrisError) || e.code !== 'files_not_found') throw e;
    gone = e;
    const g = resolveGone(db, rootId, rel);
    let dir = dirname(g.abs);
    while (!isDir(dir)) dir = dirname(dir);
    r = { ...g, dir };
  }
  const base = { root: r.root, path: r.rel };
  const scan = await scanGit(r.rootReal, r.dir, L);
  if (gone && scan?.status.get(r.rel) !== 'deleted') throw gone;
  if (!scan) return { ...base, git: false, status: null, diff: '', truncated: false };
  const status = statusOf(scan.status, r.rel);
  const spec = toSlash(relative(scan.repoTop, r.abs));
  if (status === 'ignored' || status === null) return { ...base, git: true, status, diff: '', truncated: false };
  const args = status === 'untracked'
    ? ['diff', '--no-index', '--no-ext-diff', '--no-textconv', '--', '/dev/null', spec]
    : ['diff', scan.rev, '--no-ext-diff', '--no-textconv', '--', spec];
  const out = await git(scan.repoTop, args, L, L.maxDiffBytes * 2 + 1024);
  const text = out.out;
  const truncated = out.overflow || Buffer.byteLength(text) > L.maxDiffBytes;
  return { ...base, git: true, status, diff: truncated ? decodeHead(Buffer.from(text).subarray(0, L.maxDiffBytes)) : text, truncated };
}

// ───────────────────────── 대화의 폴더 ─────────────────────────

export interface SessionFolder {
  root_id: string;
  rel: string;
  /** cwd가 고른 뿌리 안에 들었는가. false면 기본값 workspace로 둔 것이다. */
  matched: boolean;
}

/**
 * 대화의 폴더가 어느 뿌리의 어디인지: 프로젝트 있는 대화 → 그 프로젝트 뿌리, 없는 대화 → 기본 작업 폴더.
 * cwd가 어느 뿌리에도 안 들면 workspace의 맨 위로 두고 matched: false.
 */
export function sessionFolder(db: Db, sessionId: string): SessionFolder {
  const s = db.get<Row>('SELECT id, cwd, project_id FROM sessions WHERE id = ?', sessionId);
  if (!s) throw new IrisError('not_found', `대화를 찾을 수 없습니다: ${sessionId}`, 404);
  const roots = listRoots(db).filter((r) => r.viewable && r.exists);
  const cwdReal = s.cwd ? real(String(s.cwd)) : null;
  const relIn = (root: FileRoot): string | null => {
    const rr = real(root.path);
    if (!rr || !cwdReal || !within(rr, cwdReal)) return null;
    return toSlash(relative(rr, cwdReal));
  };
  const ordered = [
    ...(s.project_id ? roots.filter((r) => r.project_id === s.project_id) : []),
    ...roots.filter((r) => r.kind === 'workspace'),
  ];
  for (const r of ordered) {
    const rel = relIn(r);
    if (rel !== null) return { root_id: r.id, rel, matched: true };
  }
  return { root_id: 'workspace', rel: '', matched: false };
}
