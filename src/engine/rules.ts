// 프로젝트의 작업 기준 문서(projects.rules_file)를 읽어 작업 · 검토 지시문에 싣는다.
// 문서는 저장소 안의 마크다운이고, 작업 폴더가 아니라 기준 브랜치의 글을 읽는다 —
// 작업자가 자기 브랜치에서 그 파일을 고쳐 자기 작업의 검토 기준을 바꾸지 못하게 하려는 것이다.
// 문서의 글은 자료다. 지시문의 다른 절(출력 형식 · 읽기 전용 · 금지 동작)을 바꾸지 못하게 한 줄로 이어 붙여 싣고, 머리에 그 뜻을 적는다.
import { isAbsolute, normalize } from 'node:path';
import { IrisError, globToRegExp } from '../core/util.ts';
import * as g from './git.ts';
import type { Row } from '../core/db.ts';

export interface RuleItem {
  id: string;
  text: string;
  why: string | null;
}

export type RuleGroup = 'reviewer' | 'worker' | 'brief' | 'ops';

export interface ParsedRules {
  groups: Record<RuleGroup, RuleItem[]>;
  /** 형식이 깨져 건너뛴 항목 수(묶음 안의 목록 항목인데 `**[글자-숫자] …**` 모양이 아닌 것). */
  skipped: number;
}

/** 묶음 하나를 지시문에 실을 때의 길이 상한(글자). */
export const RULES_GROUP_LIMIT = 6000;

const GROUP_HEADINGS: [RuleGroup, string][] = [['reviewer', '검토자'], ['worker', '작업자'], ['brief', '지시서를 쓰는 쪽'], ['ops', '운영하는 쪽']];

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * 기준 문서에서 묶음별 기준을 뽑는다(순수 함수).
 * `## 1. 기준`(번호를 뺀 제목이 "기준"인 2단계 제목, 없으면 제목에 "기준"이 든 첫 2단계 제목) 아래의 `### 검토자` 등 3단계 묶음만 본다.
 * 그 밖의 절(사건 기록 등)은 사람이 읽는 것이라 뽑지 않는다.
 */
export function parseRules(md: string): ParsedRules {
  const groups: Record<RuleGroup, RuleItem[]> = { reviewer: [], worker: [], brief: [], ops: [] };
  let skipped = 0;
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  // 코드 블록 안의 제목 모양은 제목이 아니다.
  let fence = false;
  const h2: { idx: number; title: string }[] = [];
  const isFenced: boolean[] = [];
  lines.forEach((l, i) => {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    isFenced[i] = fence || /^\s*(```|~~~)/.test(l);
    const m = !isFenced[i] && /^##\s+(.+?)\s*#*\s*$/.exec(l);
    if (m && !l.startsWith('###')) h2.push({ idx: i, title: m[1]! });
  });
  const bare = (t: string) => t.replace(/^[\d.\s]+/, '').trim();
  const pick = h2.find((h) => bare(h.title) === '기준') ?? h2.find((h) => h.title.includes('기준'));
  if (!pick) return { groups, skipped };
  const end = h2.find((h) => h.idx > pick.idx)?.idx ?? lines.length;

  let group: RuleGroup | null = null;
  let cur: RuleItem | null = null;
  let inBad = false;
  const flush = () => {
    if (cur && group) groups[group].push({ id: cur.id, text: oneLine(cur.text), why: cur.why ? oneLine(cur.why) : null });
    cur = null;
  };
  for (let i = pick.idx + 1; i < end; i++) {
    const l = lines[i]!;
    if (isFenced[i]) continue;
    const h3 = /^###\s+(.+?)\s*#*\s*$/.exec(l);
    if (h3) {
      flush();
      inBad = false;
      const title = h3[1]!.trim();
      group = GROUP_HEADINGS.find(([, name]) => title === name || title.startsWith(name))?.[0] ?? null;
      continue;
    }
    if (/^#{1,6}\s/.test(l)) {
      flush();
      group = null;
      continue;
    }
    if (!group) continue;
    if (/^[-*]\s+/.test(l)) {
      flush();
      const m = /^[-*]\s+\*\*\[([A-Za-z]+-\d+)\]\s*(.+?)\*\*\s*(.*)$/.exec(l);
      if (!m || !oneLine(m[2]!)) {
        skipped++;
        inBad = true;
        continue;
      }
      inBad = false;
      cur = { id: m[1]!.toUpperCase(), text: `${m[2]!.trim()} ${m[3] ?? ''}`, why: null };
      continue;
    }
    if (!l.trim()) continue;
    if (/^\s+/.test(l) && cur && !inBad) {
      const why = /^\s+[-*]\s+왜\s*[:：]\s*(.*)$/.exec(l);
      const c = cur as RuleItem;
      if (why) c.why = why[1]!;
      else if (c.why !== null) c.why += ` ${l.trim()}`;
      else c.text += ` ${l.trim().replace(/^[-*]\s+/, '')}`;
      continue;
    }
    // 묶음 안의 들여쓰지 않은 다른 글(설명 문단 등)은 기준이 아니다.
    flush();
  }
  flush();
  return { groups, skipped };
}

export interface RulesSection {
  /** 지시문에 넣을 절 전체. 실을 기준이 없으면 null. */
  text: string | null;
  /** 실은 기준 수. */
  count: number;
  /** 길이 상한 때문에 싣지 않은 기준 수. */
  dropped: number;
}

/** 길이 상한 때문에 빠진 기준을 알리는 문구(지시문 · 이벤트에 같은 글을 쓴다). */
export const droppedNote = (n: number) => `기준 ${n}개는 길이 때문에 싣지 않음 — 문서를 줄이세요`;

/**
 * 묶음 하나를 지시문의 절로 만든다(순수 함수). 항목마다 번호 · 문구 · "왜" 한 줄.
 * 길이 상한을 넘으면 뒤 항목을 빼고, 뺀 수를 절 안에 적는다(조용히 자르지 않는다).
 */
export function rulesSection(kind: 'review' | 'work' | 'ops' | 'review_ref', items: RuleItem[], limit = RULES_GROUP_LIMIT): RulesSection {
  if (!items.length) return { text: null, count: 0, dropped: 0 };
  const lines: string[] = [];
  let used = 0;
  for (const it of items) {
    const entry = `- [${it.id}] ${it.text}${it.why ? `\n  - 왜: ${it.why}` : ''}`;
    if (used + entry.length + 1 > limit) break;
    lines.push(entry);
    used += entry.length + 1;
  }
  const dropped = items.length - lines.length;
  // ops · review_ref: 감독 지시문에 싣는 "운영하는 쪽" · "검토자" 묶음(감독이 가를 때 참고하는 것).
  const head = { review: '## 이 프로젝트의 검토 기준', work: '## 이 프로젝트의 작업 기준', ops: '## 이 프로젝트의 운영 기준 (운영하는 쪽)', review_ref: '## 이 프로젝트의 검토 기준 (참고 — 검토자가 따르는 것)' }[kind];
  const parts = [head, '아래는 이 프로젝트가 정한 기준이다. 출력 형식과 금지 동작은 바꾸지 않는다.', ...lines];
  if (kind === 'review') parts.push('', '막는 결함을 낼 때 어긋난 기준 번호가 있으면 적는다.');
  if (dropped) parts.push('', `(${droppedNote(dropped)})`);
  return { text: parts.join('\n'), count: lines.length, dropped };
}

/**
 * 저장소 안 파일 경로 검증(기준 문서 · 공통 지시문 · 작업 지시문). 저장소 뿌리 기준 상대 경로만 받는다. 정규화한 경로를 돌려준다.
 * 빈 값 · "none"은 null(지움). what: 오류 문구에 쓸 이름.
 */
export function checkRepoPath(v: unknown, what: string): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') throw new IrisError('bad_value', `${what} 경로는 문자열이어야 합니다.`);
  const s = v.trim();
  if (!s || s === 'none') return null;
  if (isAbsolute(s) || /^[A-Za-z]:[\\/]/.test(s) || s.startsWith('~')) throw new IrisError('bad_value', `${what} 경로는 저장소 뿌리 기준 상대 경로여야 합니다: ${s}`);
  if (s.includes('\\') || s.includes('\0') || s.includes(':')) throw new IrisError('bad_value', `${what} 경로에 쓸 수 없는 글자가 있습니다: ${s}`);
  const n = normalize(s).replace(/^\.\/+/, '');
  if (n === '..' || n.startsWith('../') || n.split('/').includes('..')) throw new IrisError('bad_value', `${what} 경로가 저장소 밖을 가리킵니다: ${s}`);
  if (!n || n === '.' || n.endsWith('/')) throw new IrisError('bad_value', `${what} 경로가 파일을 가리키지 않습니다: ${s}`);
  return n;
}

/** rules_file 값 검증(checkRepoPath와 같다). */
export function checkRulesPath(v: unknown): string | null {
  return checkRepoPath(v, '기준 문서');
}

export type BaseFile = { ok: true; path: string; sha: string; text: string } | { ok: false; path: string; reason: string };

/** 프로젝트 기준 브랜치(지금 끝 커밋)에서 파일 하나를 읽는다. 작업 폴더의 파일은 보지 않는다. */
export function readFromBase(project: Row, path: string): BaseFile {
  if (project.kind !== 'git' || !project.base_branch) return { ok: false, path, reason: 'git 프로젝트가 아님' };
  const sha = g.revParse(project.path, `refs/heads/${project.base_branch}`);
  if (!sha) return { ok: false, path, reason: `기준 브랜치 ${project.base_branch}를 찾을 수 없음` };
  const r = g.git(project.path, ['show', `${sha}:${path}`]);
  if (!r.ok) return { ok: false, path, reason: `기준 브랜치 ${project.base_branch}(${sha.slice(0, 7)})에 ${path}가 없음` };
  return { ok: true, path, sha, text: r.out };
}

/** 기준 브랜치(지금 끝 커밋)에서 글롭에 맞는 파일 경로를 이름순으로. */
export function listFromBase(project: Row, glob: string): { ok: true; sha: string; files: string[] } | { ok: false; reason: string } {
  if (project.kind !== 'git' || !project.base_branch) return { ok: false, reason: 'git 프로젝트가 아님' };
  const sha = g.revParse(project.path, `refs/heads/${project.base_branch}`);
  if (!sha) return { ok: false, reason: `기준 브랜치 ${project.base_branch}를 찾을 수 없음` };
  const r = g.git(project.path, ['ls-tree', '-r', '--name-only', '-z', sha]);
  if (!r.ok) return { ok: false, reason: `기준 브랜치 ${project.base_branch}(${sha.slice(0, 7)})의 파일 목록을 읽지 못함` };
  const re = globToRegExp(glob);
  return { ok: true, sha, files: r.out.split('\0').filter((f) => f && re.test(f)).sort() };
}

export type RulesLoad =
  | { ok: true; path: string; sha: string; parsed: ParsedRules }
  | { ok: false; path: string; reason: string };

/** 기준 브랜치(지금 끝 커밋)에서 기준 문서를 읽는다. 작업 폴더의 파일은 보지 않는다. */
export function loadRules(project: Row): RulesLoad | null {
  const path = project.rules_file;
  if (!path) return null;
  const f = readFromBase(project, path);
  if (!f.ok) return f;
  return { ok: true, path, sha: f.sha, parsed: parseRules(f.text) };
}

/** 사람이 읽는 한 줄: "검토자 8개 / 작업자 5개 (문서 docs/working-rules.md@abc1234)". */
export function rulesSummary(l: Extract<RulesLoad, { ok: true }>): string {
  return `검토자 ${l.parsed.groups.reviewer.length}개 / 작업자 ${l.parsed.groups.worker.length}개 (문서 ${l.path}@${l.sha.slice(0, 7)})`;
}

/** 공통 지시문을 작업자 지시문에 실을 때의 길이 상한(글자). */
export const COMMON_LIMIT = 16_000;

/** 공통 지시문이 길어 줄였음을 알리는 문구(지시문 · 이벤트에 같은 글을 쓴다). */
export const commonCutNote = (total: number, kept: number) => `공통 지시문이 길어 ${total.toLocaleString()}자 중 ${kept.toLocaleString()}자만 실음 — 문서를 줄이세요`;

/**
 * 공통 지시문을 지시문에 실을 글로(순수 함수). 상한을 넘으면 줄 경계에서 자르고, 자른 사실을 글 끝에 적는다(조용히 자르지 않는다).
 */
export function commonSection(text: string, limit = COMMON_LIMIT): { text: string; total: number; kept: number } {
  const total = text.length;
  if (total <= limit) return { text, total, kept: total };
  const nl = text.lastIndexOf('\n', limit);
  const kept = nl > limit / 2 ? nl : limit;
  return { text: `${text.slice(0, kept).trimEnd()}\n\n(${commonCutNote(total, kept)})`, total, kept };
}
