// 고치는 파일이 겹치는 작업을 떼어 놓기(개선 후보 12). 이름 · 값 · 설계는 지시서를 쓴 에이전트가 정한 것이다(사용자 결정 아님).
//
// A — 미리 알려 준 영역(작업 flags.touches: 저장소 안 상대 경로 글롭, --touches · API touches · 지시서 맨 위쪽의 `touches:` 줄):
//   대기열 작업이 작업 단계를 처음 시작하려 할 때, 같은 저장소 · 같은 기준 브랜치에서 아직 끝나지 않고 이미 시작한 다른 작업과
//   영역이 겹치면 시작하지 않고 기다린다. 둘 다 시작 전이면 먼저 만든 쪽이 먼저다. 이미 시작한 작업은 영역으로 기다리지 않는다(서로 기다리지 않게).
//   앞선 작업이 확인 필요로 stale_inbox_min(0이면 OVERLAP_STALE_DEFAULT_MIN)분 넘게 서 있으면 기다리지 않는다(task.overlap_waived).
// B — 알려 주지 않은 겹침(작업 flags.changed_files: 작업 단계가 끝날 때 · 검증에 들어갈 때 기준과 견준 바뀐 파일):
//   검증 대기열의 작업은, 같은 저장소 · 같은 기준 브랜치에서 먼저 검증 단계에 들어온(verify_since) 작업 가운데 검증 · 리뷰 · 반영 단계에서
//   실행 중이거나 대기열에 있는 것과 바뀐 파일이 겹치면 그 작업이 반영되거나 그 단계들에서 빠질 때까지 검증을 시작하지 않는다.
//
// 판정(touchesWait · filesWait)은 메모리 위의 순수 계산이다. 엔진(src/engine/engine.ts)과 뿌리 원인(src/core/blockers.ts)이
// overlapContext로 한 번 읽은 것 위에서 같은 함수를 부른다. "같은 저장소"는 반영 차례와 같은 정규화(repoKey — git.repoIdentity)에 기준 브랜치를 더한 것이다.
import type { Db, Row } from './db.ts';
import { IrisError, now, parseJson } from './util.ts';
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
/** 사유 글에 보일 겹친 파일 수. 에이전트가 정한 값. */
const FILES_SHOWN = 3;

// ───────────────────────── 값 검사 · 판정 함수 ─────────────────────────

/**
 * 고칠 영역 값을 읽는다: 쉼표로 이은 글 또는 목록. 비었거나 'none'이면 null(지움).
 * 저장소 안 상대 경로만(checkRepoPath와 같은 규칙), 최대 TOUCHES_MAX개. 앞의 ./와 중복은 정리한다.
 */
export function parseTouches(v: unknown): string[] | null {
  if (v === null || v === undefined) return null;
  let parts: unknown[];
  if (Array.isArray(v)) parts = v;
  else if (typeof v === 'string') parts = v.split(',');
  else throw new IrisError('bad_value', '고칠 영역(touches)은 쉼표로 이은 글롭 글이나 글롭 목록이어야 합니다.');
  const raw = parts.map((p) => (typeof p === 'string' ? p.trim() : p)).filter((p) => p !== '');
  if (raw.length === 1 && raw[0] === 'none') return null;
  // 중복을 줄이기 전에 센다 — 같은 글롭을 21번 줘도 받은 글롭 수는 21개다.
  if (raw.length > TOUCHES_MAX) throw new IrisError('bad_value', `고칠 영역(touches)은 글롭 ${TOUCHES_MAX}개까지입니다(받은 것 ${raw.length}개).`);
  const out: string[] = [];
  for (const p of raw) {
    if (typeof p !== 'string') throw new IrisError('bad_value', '고칠 영역(touches)의 글롭은 문자열이어야 합니다.');
    const g = checkRepoPath(p, '고칠 영역');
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
}

export interface OverlapContext {
  at: number;
  /** 끝나지 않고 예정도 아닌 작업들. */
  tasks: Map<string, OverlapTask>;
  /** 프로젝트의 차례 열쇠(저장소 정체 + 기준 브랜치). git 프로젝트가 아니면 null. 처음 물을 때 계산해 기억한다. */
  lane: (projectId: string) => string | null;
  /** 확인 필요로 선 앞선 작업을 기다리는 분. */
  staleMin: number;
}

export type OverlapWait =
  | { kind: 'touches'; with: string; globs: string[] }
  | { kind: 'files'; with: string; files: string[]; /** 어느 한쪽의 바뀐 파일 목록이 잘려(상한 초과) 겹치는 것으로 본 경우. */ assumed?: boolean };

export interface OverlapResult {
  wait: OverlapWait | null;
  /** 확인 필요로 오래 서 있어 기다리지 않기로 한 앞선 작업들. */
  waived: string[];
}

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
    });
  }
  const projects = new Map<string, Row>(db.all('SELECT id, kind, path, base_branch FROM projects').map((p) => [p.id, p]));
  const lanes = new Map<string, string | null>();
  const lane = (projectId: string): string | null => {
    if (lanes.has(projectId)) return lanes.get(projectId)!;
    const p = projects.get(projectId);
    const k = p && p.kind === 'git' && p.base_branch ? `${repoKey(p.path)}\0${p.base_branch}` : null;
    lanes.set(projectId, k);
    return k;
  };
  const stale = getSettings(db).stale_inbox_min;
  return { at, tasks, lane, staleMin: stale > 0 ? stale : OVERLAP_STALE_DEFAULT_MIN };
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
}

/** 먼저 만들었는가(시각, 같으면 만든 차례). */
const before = (a: OverlapTask, b: OverlapTask) => a.created_at < b.created_at || (a.created_at === b.created_at && a.seq < b.seq);

/**
 * A: 대기열에서 작업 단계를 처음 시작하려는 작업이 기다려야 하는가.
 * 앞선 것: 같은 차례 열쇠 · 영역이 겹치고 (이미 시작함) 또는 (시작 전 · 대기열 · 먼저 만듦 · 앞 작업에 막히지 않음 — ready).
 * 이미 시작한 앞선 작업이 확인 필요로 오래 서 있으면 waived에 넣고 건너뛴다.
 */
export function touchesWait(ctx: OverlapContext, id: string, ready: (id: string) => boolean): OverlapResult {
  const t = ctx.tasks.get(id);
  if (!t || t.status !== 'queued' || t.stage !== 'work' || t.started || !t.touches.length) return NONE;
  const lane = ctx.lane(t.project_id);
  if (!lane) return NONE;
  const waived: string[] = [];
  const others = [...ctx.tasks.values()].filter((o) => o.id !== t.id && o.touches.length).sort((a, b) => (before(a, b) ? -1 : 1));
  for (const o of others) {
    const globs = touchesOverlap(t.touches, o.touches);
    if (!globs.length || ctx.lane(o.project_id) !== lane) continue;
    if (o.started) {
      if (o.status === 'needs_user' && o.user_since !== null && ctx.at - o.user_since >= ctx.staleMin * 60_000) {
        waived.push(o.id);
        continue;
      }
      return { wait: { kind: 'touches', with: o.id, globs }, waived };
    }
    if (o.status === 'queued' && o.stage === 'work' && before(o, t) && ready(o.id)) return { wait: { kind: 'touches', with: o.id, globs }, waived };
  }
  return { wait: null, waived };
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

/** 대기열 작업의 사유 글. 같은 앞선 작업 · 같은 겹침이면 같은 글이다(사건은 글이 바뀔 때만 남는다). */
export function overlapReason(w: OverlapWait): string {
  if (w.kind === 'touches') return `겹치는 영역(${w.globs.join(', ')})을 고치는 ${w.with}가 끝나기를 기다림`;
  if (!w.files.length) return `바뀐 파일이 ${CHANGED_FILES_MAX.toLocaleString('en-US')}개를 넘어 겹치는 것으로 보고 ${w.with}가 먼저 반영되기를 기다림 — 반영되면 그 위로 다시 올려 검증`;
  const shown = w.files.slice(0, FILES_SHOWN).join(', ');
  return `같은 파일(${shown}${w.files.length > FILES_SHOWN ? ` 외 ${w.files.length - FILES_SHOWN}개` : ''})을 바꾼 ${w.with}가 먼저 반영되기를 기다림 — 반영되면 그 위로 다시 올려 검증`;
}

/** 바뀐 파일 목록을 flags에 실을 꼴로: 상한까지의 목록과, 상한을 넘어 잘렸는지. */
export function changedFilesFlags(files: string[]): { changed_files: string[]; changed_files_more: boolean } {
  return { changed_files: files.slice(0, CHANGED_FILES_MAX), changed_files_more: files.length > CHANGED_FILES_MAX };
}
