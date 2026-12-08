// 고치는 파일이 겹치는 작업을 떼어 놓기(개선 후보 12). 이름 · 값 · 설계는 지시서를 쓴 에이전트가 정한 것이다(사용자 결정 아님).
//
// A — 미리 알려 준 영역(작업 flags.touches: 저장소 안 상대 경로 글롭, --touches · API touches · 지시서 맨 위쪽의 `touches:` 줄):
//   대기열 작업이 작업 단계를 처음 시작하려 할 때, 같은 저장소 · 같은 기준 브랜치에서 아직 끝나지 않고 이미 시작한 다른 작업과
//   영역이 겹치면 시작하지 않고 기다린다. 둘 다 시작 전이면 먼저 만든 쪽이 먼저다. 이미 시작한 작업은 영역으로 기다리지 않는다(서로 기다리지 않게).
//   앞선 작업이 확인 필요로 stale_inbox_min(0이면 OVERLAP_STALE_DEFAULT_MIN)분 넘게 서 있으면 기다리지 않는다(task.overlap_waived).
//   겹침이 모두 프로젝트의 공용 파일(projects.shared_files) 안이면 기다리지 않고, 영역으로 기다린 지 overlap_wait_max_min분(0이면 상한 없음)이
//   지나면 기다리지 않는다 — 둘 다 "넘김"(passed: shared · cap)으로 돌려주고 엔진이 task.overlap_passed와 지시 앞 사정 문단으로 남긴다.
//   기다리기 시작한 때는 작업 flags.overlap_wait_since(엔진이 적음)라 서버를 다시 띄워도 이어진다.
// B — 알려 주지 않은 겹침(작업 flags.changed_files: 작업 단계가 끝날 때 · 검증에 들어갈 때 기준과 견준 바뀐 파일):
//   검증 대기열의 작업은, 같은 저장소 · 같은 기준 브랜치에서 먼저 검증 단계에 들어온(verify_since) 작업 가운데 검증 · 리뷰 · 반영 단계에서
//   실행 중이거나 대기열에 있는 것과 바뀐 파일이 겹치면 그 작업이 반영되거나 그 단계들에서 빠질 때까지 검증을 시작하지 않는다.
//
// 판정(touchesWait · filesWait)은 메모리 위의 순수 계산이다. 엔진(src/engine/engine.ts)과 뿌리 원인(src/core/blockers.ts)이
// overlapContext로 한 번 읽은 것 위에서 같은 함수를 부른다. "같은 저장소"는 반영 차례와 같은 정규화(repoKey — git.repoIdentity)에 기준 브랜치를 더한 것이다.
import { createHash } from 'node:crypto';
import type { Db, Row } from './db.ts';
import { IrisError, globToRegExp, matchAny, now, parseJson } from './util.ts';
import { getSettings } from './settings.ts';
import { checkRepoPath } from '../engine/rules.ts';
import { repoKey } from './parallel-limit.ts';

/** 한 작업에 적을 수 있는 고칠 영역 글롭 수. 에이전트가 정한 값. */
export const TOUCHES_MAX = 20;
/** 지시서에서 `touches:` 줄을 찾는 맨 위 줄 수. 에이전트가 정한 값. */
export const BRIEF_TOUCHES_LINES = 20;
/** 작업 flags에 기억하는 바뀐 파일 수의 상한. 넘으면 앞에서 자르고 넘었다는 것(changed_files_more)을 기억한다 — 잘린 작업은 겹치는 것으로 본다(겹침을 놓치지 않게). 에이전트가 정한 값. */
export const CHANGED_FILES_MAX = 1000;
/** stale_inbox_min이 0(끔)일 때 확인 필요로 선 앞선 작업을 기다리는 분. 에이전트가 정한 값. */
export const OVERLAP_STALE_DEFAULT_MIN = 60;
/** 프로젝트에 적을 수 있는 공용 파일 글롭 수. 에이전트가 정한 값. */
export const SHARED_FILES_MAX = 50;
/** 사유 글에 보일 겹친 파일 수. 에이전트가 정한 값. */
const FILES_SHOWN = 3;

// ───────────────────────── 값 검사 · 판정 함수 ─────────────────────────

/**
 * 고칠 영역 값을 읽는다: 쉼표로 이은 글 또는 목록. 비었거나 'none'이면 null(지움).
 * 저장소 안 상대 경로만(checkRepoPath와 같은 규칙), 최대 TOUCHES_MAX개. 앞의 ./와 중복은 정리한다.
 */
export function parseTouches(v: unknown): string[] | null {
  return parseGlobs(v, '고칠 영역', 'touches', TOUCHES_MAX);
}

/** 프로젝트의 공용 파일 글롭 목록을 읽는다(고칠 영역과 같은 값 검사, 최대 SHARED_FILES_MAX개). 비었거나 'none'이면 빈 목록. */
export function parseSharedFiles(v: unknown): string[] {
  return parseGlobs(v, '공용 파일', 'shared_files', SHARED_FILES_MAX) ?? [];
}

function parseGlobs(v: unknown, label: string, key: string, max: number): string[] | null {
  if (v === null || v === undefined) return null;
  let parts: unknown[];
  if (Array.isArray(v)) parts = v;
  else if (typeof v === 'string') parts = v.split(',');
  else throw new IrisError('bad_value', `${label}(${key})은 쉼표로 이은 글롭 글이나 글롭 목록이어야 합니다.`);
  const raw = parts.map((p) => (typeof p === 'string' ? p.trim() : p)).filter((p) => p !== '');
  if (raw.length === 1 && raw[0] === 'none') return null;
  // 중복을 줄이기 전에 센다 — 같은 글롭을 21번 줘도 받은 글롭 수는 21개다.
  if (raw.length > max) throw new IrisError('bad_value', `${label}(${key})은 글롭 ${max}개까지입니다(받은 것 ${raw.length}개).`);
  const out: string[] = [];
  for (const p of raw) {
    if (typeof p !== 'string') throw new IrisError('bad_value', `${label}(${key})의 글롭은 문자열이어야 합니다.`);
    const g = checkRepoPath(p, label);
    if (g && !out.includes(g)) out.push(g);
  }
  return out.length ? out : null;
}

/** 사람이 고칠 영역을 "없음"으로 분명히 정했는가: 글 'none' 또는 목록 ['none']. 빈 글 · null · 주지 않음은 아니다. */
export function touchesIsNone(v: unknown): boolean {
  if (typeof v === 'string') return v.trim() === 'none';
  return Array.isArray(v) && v.length === 1 && typeof v[0] === 'string' && v[0].trim() === 'none';
}

/** 지시서 맨 위쪽(첫 BRIEF_TOUCHES_LINES줄)의 `touches: <글롭>, <글롭>` 줄. 없으면 null, 값이 잘못됐으면 null과 까닭. */
export function briefTouches(text: string): { touches: string[] | null; error?: string } {
  const lines = text.split(/\r?\n/).slice(0, BRIEF_TOUCHES_LINES);
  for (const l of lines) {
    const m = /^\s*touches\s*:\s*(.*)$/i.exec(l);
    if (!m) continue;
    try {
      return { touches: parseTouches(m[1]!.trim()) };
    } catch (e) {
      return { touches: null, error: (e as Error).message };
    }
  }
  return { touches: null };
}

/** 글롭의 와일드카드(* ? [ {) 앞 고정 접두. 와일드카드가 없으면 글롭 전체. */
export function globPrefix(glob: string): string {
  const i = glob.search(/[*?[{]/);
  return i < 0 ? glob : glob.slice(0, i);
}

/**
 * 두 글롭이 같은 경로에 맞을 수 있는가 — 정확한 교집합 대신 단순하고 보수적인 규칙:
 * 같은 글롭이거나, 고정 접두 하나가 다른 쪽의 접두이면 겹침으로 본다(글자 단위라 `src/a`와 `src/ab.ts`도 겹침으로 본다).
 */
export function globsOverlap(a: string, b: string): boolean {
  if (a === b) return true;
  const pa = globPrefix(a);
  const pb = globPrefix(b);
  return pa.startsWith(pb) || pb.startsWith(pa);
}

/**
 * 글롭 g가 맞는 경로가 모두 글롭 s에도 맞는가 — 보수적으로(모르면 아니다):
 * 같은 글롭이거나, g에 와일드카드가 없고 s에 맞거나, s가 `<폴더>/**`(또는 `**`)이고 g가 그 폴더 안에서 시작할 때만.
 * 넓은 글롭(`src/**`)은 그 안의 파일 글롭(`src/server/server.ts`)에 들지 않는다.
 */
export function globWithin(g: string, s: string): boolean {
  if (g === s) return true;
  if (!/[*?[{]/.test(g)) return globToRegExp(s).test(g);
  if (s === '**') return true;
  if (s.endsWith('/**') && !/[*?[{]/.test(s.slice(0, -3))) return g.startsWith(s.slice(0, -2));
  return false;
}

/**
 * 두 작업의 영역 겹침이 모두 공용 파일 안인가. 겹친 짝(a의 x · b의 y)마다 x와 y가 둘 다 공용 글롭 하나 안에 온전히 들어야 한다.
 * 겹침이 없거나 공용 목록이 비면 false.
 */
export function sharedOnlyOverlap(a: string[], b: string[], shared: string[]): boolean {
  if (!shared.length) return false;
  const inShared = (g: string) => shared.some((s) => globWithin(g, s));
  let any = false;
  for (const x of a) for (const y of b) {
    if (!globsOverlap(x, y)) continue;
    any = true;
    if (!inShared(x) || !inShared(y)) return false;
  }
  return any;
}

/** a의 글롭 가운데 b의 어느 글롭과 겹치는 것들(a의 순서). */
export function touchesOverlap(a: string[], b: string[]): string[] {
  return a.filter((x) => b.some((y) => globsOverlap(x, y)));
}

// ───────────────────────── 판정에 필요한 것 ─────────────────────────

export interface OverlapTask {
  id: string;
  project_id: string;
  status: string;
  stage: string;
  created_at: number;
  /** 만든 차례(같은 밀리초에 만들어진 작업을 가른다 — 표의 rowid). */
  seq: number;
  verify_since: number | null;
  touches: string[];
  changed_files: string[];
  /** 바뀐 파일이 CHANGED_FILES_MAX를 넘어 목록이 잘렸다 — 겹침 판정에서 겹치는 것으로 본다. */
  changed_more: boolean;
  /** 이미 시작함: 실행 기록이 있거나 지금 실행 중이거나 작업 단계를 지났다. */
  started: boolean;
  /** 확인 필요로 선 때(가장 오래된 대기 요청의 시각, 없으면 마지막 갱신 시각). 확인 필요가 아니면 null. */
  user_since: number | null;
  /** 영역 때문에 기다리기 시작한 때(flags.overlap_wait_since — 엔진이 적는다). 없으면 null. */
  wait_since: number | null;
}

export interface OverlapContext {
  at: number;
  /** 끝나지 않고 예정도 아닌 작업들. */
  tasks: Map<string, OverlapTask>;
  /** 프로젝트의 차례 열쇠(저장소 정체 + 기준 브랜치). git 프로젝트가 아니면 null. 처음 물을 때 계산해 기억한다. */
  lane: (projectId: string) => string | null;
  /** 확인 필요로 선 앞선 작업을 기다리는 분. */
  staleMin: number;
  /** 프로젝트의 공용 파일 글롭(projects.shared_files). */
  shared: (projectId: string) => string[];
  /** 영역으로 기다리는 상한(분, 0이면 상한 없음 — overlap_wait_max_min). */
  waitMaxMin: number;
}

export type OverlapWait =
  | { kind: 'touches'; with: string; globs: string[]; /** 이때가 지나면 기다리지 않고 시작한다(상한 0이면 없음). */ until?: number }
  | { kind: 'files'; with: string; files: string[]; /** 어느 한쪽의 바뀐 파일 목록이 잘려(상한 초과) 겹치는 것으로 본 경우. */ assumed?: boolean };

export interface OverlapResult {
  wait: OverlapWait | null;
  /** 확인 필요로 오래 서 있어 기다리지 않기로 한 앞선 작업들. */
  waived: string[];
  /** 영역이 겹치지만 넘겨 같이 시작하는 앞선 작업들(공용 파일뿐 · 상한이 지남). 기다리면(wait) 비어 있다. */
  passed?: OverlapPass[];
}

export type OverlapPassWhy = 'shared' | 'cap';
export interface OverlapPass { with: string; why: OverlapPassWhy; globs: string[]; /** 상한으로 넘겼을 때 그때의 상한(분) — 엔진이 적는다. */ max_min?: number }

const NONE: OverlapResult = { wait: null, waived: [] };

const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** 판정에 필요한 것을 한 번에 읽는다(쿼리 넷). 엔진 틱 · 뿌리 원인 계산이 부른다. */
export function overlapContext(db: Db, at = now()): OverlapContext {
  // 세워 둔 작업(src/core/task-pause.ts)은 겹침 상대에서 뺀다 — 작업 하나를 세운 것이 같은 영역의 다른 작업까지 세우지 않게.
  const rows = db.all("SELECT rowid AS seq, id, project_id, status, stage, flags, created_at, updated_at, verify_since FROM tasks WHERE status NOT IN ('done','cancelled','planned') AND pause IS NULL");
  const ran = new Set<string>(db.all("SELECT DISTINCT r.task_id FROM runs r JOIN tasks t ON t.id = r.task_id WHERE t.status NOT IN ('done','cancelled','planned')").map((r) => r.task_id));
  const asked = new Map<string, number>(db.all("SELECT task_id, min(created_at) AS at FROM inbox WHERE status = 'pending' AND task_id IS NOT NULL GROUP BY task_id").map((r) => [r.task_id, r.at]));
  const tasks = new Map<string, OverlapTask>();
  for (const r of rows) {
    const f = parseJson<Row>(r.flags, {});
    tasks.set(r.id, {
      id: r.id, project_id: r.project_id, status: r.status, stage: r.stage, created_at: r.created_at, seq: r.seq, verify_since: r.verify_since ?? null,
      touches: strList(f.touches), changed_files: strList(f.changed_files), changed_more: f.changed_files_more === true,
      started: ran.has(r.id) || r.status === 'running' || r.stage !== 'work',
      user_since: r.status === 'needs_user' ? (asked.get(r.id) ?? r.updated_at) : null,
      wait_since: typeof f.overlap_wait_since === 'number' ? f.overlap_wait_since : null,
    });
  }
  const projects = new Map<string, Row>(db.all('SELECT id, kind, path, base_branch, shared_files FROM projects').map((p) => [p.id, p]));
  const shared = (projectId: string): string[] => strList(parseJson<unknown>(projects.get(projectId)?.shared_files, []));
  const lanes = new Map<string, string | null>();
  const lane = (projectId: string): string | null => {
    if (lanes.has(projectId)) return lanes.get(projectId)!;
    const p = projects.get(projectId);
    const k = p && p.kind === 'git' && p.base_branch ? `${repoKey(p.path)}\0${p.base_branch}` : null;
    lanes.set(projectId, k);
    return k;
  };
  const s = getSettings(db);
  const stale = s.stale_inbox_min;
  return { at, tasks, lane, staleMin: stale > 0 ? stale : OVERLAP_STALE_DEFAULT_MIN, shared, waitMaxMin: s.overlap_wait_max_min };
}

/** 틱 안에서 작업을 집었으면 그 작업을 "실행 중 · 시작함"으로 고쳐 둔다(같은 틱의 다음 판정이 보게). */
export function noteClaimed(ctx: OverlapContext, id: string): void {
  const t = ctx.tasks.get(id);
  if (t) {
    t.status = 'running';
    t.started = true;
    t.user_since = null;
  }
}

/** 한 작업의 고칠 영역 · 바뀐 파일을 지금 값(flags를 읽은 작업 행)으로 고쳐 둔다. */
export function refreshOverlapTask(ctx: OverlapContext, t: Row): void {
  const o = ctx.tasks.get(t.id);
  if (!o) return;
  o.touches = strList(t.flags?.touches);
  o.changed_files = strList(t.flags?.changed_files);
  o.changed_more = t.flags?.changed_files_more === true;
  o.wait_since = typeof t.flags?.overlap_wait_since === 'number' ? t.flags.overlap_wait_since : null;
}

/**
 * 한 작업의 고칠 영역만 바꿔 본 판정용 맥락(원래 맥락은 그대로 둔다). 아직 읽지 않은 지시문 파일(--brief)의 touches: 줄을
 * 임시로 읽어(peekBriefTouches) 엔진과 같은 영역으로 판정할 때 쓴다 — 엔진이 refreshOverlapTask에 peekTouches를 주는 것과 같은 값.
 */
export function withTouches(ctx: OverlapContext, id: string, touches: string[]): OverlapContext {
  const o = ctx.tasks.get(id);
  if (!o) return ctx;
  const tasks = new Map(ctx.tasks);
  tasks.set(id, { ...o, touches: [...touches] });
  return { ...ctx, tasks };
}

/** 먼저 만들었는가(시각, 같으면 만든 차례). */
const before = (a: OverlapTask, b: OverlapTask) => a.created_at < b.created_at || (a.created_at === b.created_at && a.seq < b.seq);

/**
 * A: 대기열에서 작업 단계를 처음 시작하려는 작업이 기다려야 하는가.
 * 앞선 것: 같은 차례 열쇠 · 영역이 겹치고 (이미 시작함) 또는 (시작 전 · 대기열 · 먼저 만듦 · 앞 작업에 막히지 않음 — ready).
 * 이미 시작한 앞선 작업이 확인 필요로 오래 서 있으면 waived에 넣고 건너뛴다.
 * 겹침이 모두 공용 파일 안이면(sharedOnlyOverlap) 'shared', 기다린 지 상한이 지났으면 'cap'으로 passed에 넣고 건너뛴다.
 * 기다리면 wait.until에 넘어가는 때(기다리기 시작한 때 + 상한, 시작한 때가 없으면 지금부터)를 싣는다.
 */
export function touchesWait(ctx: OverlapContext, id: string, ready: (id: string) => boolean): OverlapResult {
  const t = ctx.tasks.get(id);
  if (!t || t.status !== 'queued' || t.stage !== 'work' || t.started || !t.touches.length) return NONE;
  const lane = ctx.lane(t.project_id);
  if (!lane) return NONE;
  const waived: string[] = [];
  const passed: OverlapPass[] = [];
  const shared = ctx.shared(t.project_id);
  const until = ctx.waitMaxMin > 0 ? (t.wait_since ?? ctx.at) + ctx.waitMaxMin * 60_000 : undefined;
  const capped = until !== undefined && ctx.at >= until;
  const others = [...ctx.tasks.values()].filter((o) => o.id !== t.id && o.touches.length).sort((a, b) => (before(a, b) ? -1 : 1));
  for (const o of others) {
    const globs = touchesOverlap(t.touches, o.touches);
    if (!globs.length || ctx.lane(o.project_id) !== lane) continue;
    let blocks = false;
    if (o.started) {
      if (o.status === 'needs_user' && o.user_since !== null && ctx.at - o.user_since >= ctx.staleMin * 60_000) {
        waived.push(o.id);
        continue;
      }
      blocks = true;
    } else blocks = o.status === 'queued' && o.stage === 'work' && before(o, t) && ready(o.id);
    if (!blocks) continue;
    if (sharedOnlyOverlap(t.touches, o.touches, shared)) passed.push({ with: o.id, why: 'shared', globs });
    else if (capped) passed.push({ with: o.id, why: 'cap', globs });
    else return { wait: { kind: 'touches', with: o.id, globs, ...(until !== undefined ? { until } : {}) }, waived };
  }
  return { wait: null, waived, ...(passed.length ? { passed } : {}) };
}

const B_STAGES = new Set(['verify', 'review', 'merge']);
const since = (x: OverlapTask) => x.verify_since ?? x.created_at;

/**
 * B: 검증 대기열의 작업이 검증을 시작하지 않고 기다려야 하는가.
 * 앞선 것: 같은 차례 열쇠 · 검증 · 리뷰 · 반영 단계에서 실행 중이거나 대기열에 있음 · 먼저 검증 단계에 들어옴(같으면 id) · 바뀐 파일이 겹침.
 * 가장 먼저 들어온 앞선 작업 하나를 돌려준다.
 */
export function filesWait(ctx: OverlapContext, id: string): OverlapResult {
  const t = ctx.tasks.get(id);
  if (!t || t.status !== 'queued' || t.stage !== 'verify' || !t.changed_files.length) return NONE;
  const lane = ctx.lane(t.project_id);
  if (!lane) return NONE;
  const mine = new Set(t.changed_files);
  const ahead = [...ctx.tasks.values()]
    .filter((o) => o.id !== t.id && B_STAGES.has(o.stage) && (o.status === 'running' || o.status === 'queued') && (since(o) < since(t) || (since(o) === since(t) && o.id < t.id)))
    .sort((a, b) => since(a) - since(b) || (a.id < b.id ? -1 : 1));
  for (const o of ahead) {
    const files = o.changed_files.filter((f) => mine.has(f));
    // 어느 한쪽의 목록이 잘렸으면(상한 초과) 잘린 곳에 공통 파일이 있을 수 있다 — 겹치는 것으로 본다.
    const assumed = !files.length && (t.changed_more || o.changed_more);
    if ((files.length || assumed) && ctx.lane(o.project_id) === lane) return { wait: { kind: 'files', with: o.id, files, ...(assumed ? { assumed: true } : {}) }, waived: [] };
  }
  return NONE;
}

/** 작업의 단계에 맞는 판정(작업 단계 → A, 검증 단계 → B). */
export function overlapWait(ctx: OverlapContext, id: string, ready: (id: string) => boolean): OverlapResult {
  const t = ctx.tasks.get(id);
  if (!t) return NONE;
  return t.stage === 'verify' ? filesWait(ctx, id) : touchesWait(ctx, id, ready);
}

/**
 * 대기열 작업의 사유 글. 같은 앞선 작업 · 같은 겹침이면 같은 글이다(사건은 글이 바뀔 때만 남는다).
 * at을 주면(보여 줄 때) 영역 기다림에 상한까지 남은 분을 붙인다 — 엔진이 적는 사유는 분마다 바뀌지 않게 at 없이 상한 분만 적는다.
 */
export function overlapReason(w: OverlapWait, at?: number, waitMaxMin?: number): string {
  if (w.kind === 'touches') {
    const base = `겹치는 영역(${w.globs.join(', ')})을 고치는 ${w.with}가 끝나기를 기다림`;
    if (w.until === undefined) return base;
    if (at !== undefined) return `${base} — ${Math.max(1, Math.ceil((w.until - at) / 60_000))}분 뒤 기다리지 않고 시작`;
    return waitMaxMin ? `${base} — ${waitMaxMin}분 기다려도 끝나지 않으면 같이 시작` : base;
  }
  if (!w.files.length) return `바뀐 파일이 ${CHANGED_FILES_MAX.toLocaleString('en-US')}개를 넘어 겹치는 것으로 보고 ${w.with}가 먼저 반영되기를 기다림 — 반영되면 그 위로 다시 올려 검증`;
  const shown = w.files.slice(0, FILES_SHOWN).join(', ');
  return `같은 파일(${shown}${w.files.length > FILES_SHOWN ? ` 외 ${w.files.length - FILES_SHOWN}개` : ''})을 바꾼 ${w.with}가 먼저 반영되기를 기다림 — 반영되면 그 위로 다시 올려 검증`;
}

/** 넘김 까닭을 사람 말로. */
export function overlapPassWhyText(why: OverlapPassWhy, maxMin?: number): string {
  return why === 'shared' ? '공용 파일' : `${maxMin ? `${maxMin}분 ` : ''}넘게 기다려 상한이 지남`;
}

/** 넘겨 같이 시작한 작업의 지시 앞에 붙이는 사정 문단. */
export function overlapPassNotice(passed: { with: string; why: OverlapPassWhy; globs: string[] }[]): string {
  const lines = passed.map((p) => `- ${p.with}가 ${p.globs.join(', ')}을(를) 같이 고치는 중(${p.why === 'shared' ? '공용 파일이라 줄 세우지 않음' : '기다림 상한이 지나 같이 시작'})`);
  return [
    '## 같은 파일을 같이 고치는 작업이 있다',
    '고칠 영역이 겹치는 다른 작업이 아직 끝나지 않았지만 같이 시작했다.',
    ...lines,
    '그 파일은 고치는 범위를 작게 잡는다(필요한 줄만 보태고, 옮기기 · 이름 바꾸기 · 정리는 하지 않는다). 반영 때 기준과 어긋나면 최신 기준에 맞춰 다시 올린다.',
  ].join('\n');
}

/** 최근 며칠의 넘김 셈: 넘겨 같이 돌린 작업 수(까닭별 · 합)와, 그 가운데 넘긴 뒤 반영 때 기준과 어긋나(rebase 충돌) 다시 작업한 수. */
export interface OverlapPassStats { shared: number; cap: number; total: number; reworked: number }
export function overlapPassStats(db: Db, at = now(), days = 7): OverlapPassStats {
  const rows = db.all("SELECT task_id, min(ts) AS ts, json_extract(data, '$.why') AS why FROM events WHERE type = 'task.overlap_passed' AND ts >= ? AND task_id IS NOT NULL GROUP BY task_id, why", at - days * 86_400_000);
  const first = new Map<string, number>();
  const by = { shared: new Set<string>(), cap: new Set<string>() };
  for (const r of rows) {
    if (r.why === 'shared' || r.why === 'cap') by[r.why as OverlapPassWhy].add(r.task_id);
    first.set(r.task_id, Math.min(first.get(r.task_id) ?? Infinity, r.ts));
  }
  let reworked = 0;
  for (const [id, ts] of first) if (db.get("SELECT 1 FROM evidence WHERE task_id = ? AND kind = 'rebase' AND passed = 0 AND created_at >= ? LIMIT 1", id, ts)) reworked++;
  return { shared: by.shared.size, cap: by.cap.size, total: first.size, reworked };
}

/** 바뀐 파일 목록을 flags에 실을 꼴로: 상한까지의 목록과, 상한을 넘어 잘렸는지. */
export function changedFilesFlags(files: string[]): { changed_files: string[]; changed_files_more: boolean } {
  return { changed_files: files.slice(0, CHANGED_FILES_MAX), changed_files_more: files.length > CHANGED_FILES_MAX };
}

// ───────────────────────── 적어 둔 영역 밖을 고침 ─────────────────────────
// 고칠 영역(touches)은 차례를 정하는 데만 쓰인다. 작업이 실제로 바꾼 파일이 그 영역 밖이면 기록만 한다(막거나 되돌리지 않는다, 차례 판정도 그대로).
// 엔진이 바뀐 파일을 기억할 때(작업 단계 끝 · 검증 들어갈 때) 견주어, 밖의 목록이 달라졌을 때만 사건 task.outside_touches를 남기고 flags.outside_touches에 적는다.

/** 사건 · 보이기에 싣는 영역 밖 파일 수. 넘으면 수만 센다. 에이전트가 정한 값. */
export const OUTSIDE_SHOWN = 5;

/** 바뀐 파일 가운데 고칠 영역의 어느 글롭에도 맞지 않고 공용 파일도 아닌 것(바뀐 파일 순서). 영역이 없으면 빈 목록. */
export function outsideTouches(touches: string[], files: string[], shared: string[]): string[] {
  if (!touches.length) return [];
  return files.filter((f) => !matchAny(touches, f) && !matchAny(shared, f));
}

/** 영역 밖 파일 목록을 사람 말로: 앞의 몇 개와 나머지 수. */
export function outsideTouchesText(files: string[], count = files.length): string {
  const shown = files.slice(0, OUTSIDE_SHOWN).join(', ');
  return count > OUTSIDE_SHOWN ? `${shown} 외 ${count - OUTSIDE_SHOWN}개` : shown;
}

/** 영역 밖 파일 전체 목록의 지문. flags에는 상한까지만 싣으므로, 잘린 뒤쪽의 변화는 이것으로 알아챈다. */
function outsideSig(files: string[]): string {
  return createHash('sha256').update(files.join('\0')).digest('hex');
}

/**
 * 영역 밖을 고친 것을 견주어 flags에 실을 꼴로. 영역을 적지 않았으면 null(대상 아님 · 손대지 않음).
 * flags: 목록은 상한(CHANGED_FILES_MAX)까지, 전체 수(outside_touches_count)와 전체 목록의 지문(outside_touches_sig)을 같이 싣는다.
 * changed: 지난번과 전체 목록이 다르다(지문으로 견준다. 지문이 없던 옛 기록은 목록으로) — 엔진은 달라졌고 비지 않았을 때만 사건을 남긴다.
 */
export function outsideTouchesNote(flags: Row, files: string[], shared: string[]): {
  outside: string[]; count: number;
  flags: { outside_touches: string[] | null; outside_touches_count: number | null; outside_touches_sig: string | null };
  changed: boolean;
} | null {
  const touches = strList(flags?.touches);
  if (!touches.length) return null;
  const all = outsideTouches(touches, files, shared);
  const sig = all.length ? outsideSig(all) : null;
  const before: string | null = typeof flags?.outside_touches_sig === 'string'
    ? flags.outside_touches_sig
    : (strList(flags?.outside_touches).length ? outsideSig(strList(flags?.outside_touches)) : null);
  const outside = all.slice(0, CHANGED_FILES_MAX);
  return {
    outside, count: all.length,
    flags: { outside_touches: all.length ? outside : null, outside_touches_count: all.length || null, outside_touches_sig: sig },
    changed: before !== sig,
  };
}

/** 최근 며칠 사이 영역 밖을 고쳐 사건을 남긴 작업 수. */
export function outsideTouchesStats(db: Db, at = now(), days = 7): number {
  return db.get("SELECT count(DISTINCT task_id) AS n FROM events WHERE type = 'task.outside_touches' AND ts >= ? AND task_id IS NOT NULL", at - days * 86_400_000)?.n ?? 0;
}
