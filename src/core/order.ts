// 작업 순서와 묶음. 순서 정보는 DB(task_deps · tasks의 brief/chain 칸)에 있어 엔진이 꺼졌다 켜져도 이어진다.
//
// 앞 작업 기다리기: 작업은 대기열(queued) 그대로 두고, 엔진이 잡기 전에 "앞 작업이 모두 반영(done)됐는가"를 본다.
//   상태 값을 새로 만들지 않은 까닭: 상태 전이(transition) · 취소 · 다시 실행 · 확인함 처리 · 요약 수(summary)가
//   지금 상태 집합에 묶여 있다. 기다림은 "대기열 안에서 아직 잡히지 않는 것"이라 대기열에 표시만 하면 그 길을 하나도 바꾸지 않는다.
//   앞 작업이 취소됐을 때만 확인함에 묻는다(그때는 기존 needs_user · askUser를 탄다).
// 본문을 파일에서(brief_path): 작업이 시작될 때 그 프로젝트 기준 브랜치의 파일을 읽어 본문으로 쓴다.
// 이어 올리기(then_briefs): 작업이 반영되면 기준 브랜치에서 글롭에 맞는 지시문 파일을 이름순으로 작업으로 올리고 앞뒤를 잇는다.
//   이어 올려진 작업은 또 이어 올리지 못한다(한 단계까지만). 한 번에 올리는 수도 상한이 있다.
// 기준 브랜치에서 읽는 글은 자료다 — 본문 자리에만 들어가고, 지시문의 작업 규칙 · 출력 형식 절은 그 뒤에 그대로 온다(prompt.ts).
import type { Db, Row } from './db.ts';
import { IrisError, now, parseJson } from './util.ts';
import { emit } from './events.ts';
import { getProject, resolveRef } from './config.ts';
import { addInbox, createTask, getTask, SPLIT_DIR, type InboxOption, type InboxOutcome } from './tasks.ts';
import { askBody } from '../engine/ask-body.ts';
import { checkRepoPath, listFromBase, readFromBase } from '../engine/rules.ts';
import * as g from '../engine/git.ts';
import { briefTouches } from './overlap.ts';

export type SplitOutcome = 'split' | 'mixed' | 'direct';

/**
 * 나누기가 건 작업의 바뀐 파일로 나눴는지 가린다(작업자 보고는 자기보고라 쓰지 않는다).
 * 지시서 = `docs/tasks/split/<작업 id>-`로 시작하고 `.md`로 끝나는 파일(splitGlob과 같은 규칙).
 * split: 바뀐 파일이 하나 이상이고 모두 지시서. mixed: 지시서와 다른 파일이 함께. direct: 지시서가 없음(빈 목록 포함).
 * 이 작업의 글롭에 맞지 않는 파일은 무엇이든(다른 작업 id의 지시서 포함) "다른 파일"로 센다.
 */
export function splitOutcome(taskId: string, files: string[]): SplitOutcome {
  const briefs = splitBriefs(taskId, files).length;
  if (!briefs) return 'direct';
  return briefs < files.length ? 'mixed' : 'split';
}

/** 바뀐 파일 가운데 이 작업의 지시서만. */
export function splitBriefs(taskId: string, files: string[]): string[] {
  const prefix = `${SPLIT_DIR}/${taskId}-`;
  return files.filter((f) => f.startsWith(prefix) && f.endsWith('.md'));
}

/** 이어 올리는 지시문 수: 기본 · 상한. */
export const THEN_MAX_DEFAULT = 8;
export const THEN_MAX_LIMIT = 20;
/** 작업 지시문 파일(--brief) 길이 상한(글자). 넘으면 시작하지 않고 확인함에 알린다. */
export const BRIEF_LIMIT = 100_000;

export interface AfterRef {
  id: string;
  /** true면 "이 작업과 그것이 이어 올린 작업 전부"(`<id>+`). */
  chain: boolean;
}

/** "t_a, t_b+" 또는 목록 → 앞 작업 목록. 빈 값이면 []. 같은 작업이 겹치면 하나로(+가 있으면 +). */
export function parseAfter(v: unknown): AfterRef[] {
  if (v === null || v === undefined || v === '') return [];
  const parts = (Array.isArray(v) ? v : [v]).flatMap((x) => {
    if (typeof x !== 'string') throw new IrisError('bad_task', '앞 작업(--after)은 작업 ID 글이어야 합니다.');
    return x.split(',');
  });
  const out = new Map<string, AfterRef>();
  for (const raw of parts) {
    const s = raw.trim();
    if (!s) continue;
    const chain = s.endsWith('+');
    const id = chain ? s.slice(0, -1).trim() : s;
    if (!id) throw new IrisError('bad_task', `앞 작업 ID가 비어 있습니다: "${raw}"`);
    const prev = out.get(id);
    out.set(id, { id, chain: chain || Boolean(prev?.chain) });
  }
  return [...out.values()];
}

export interface ThenBriefs {
  glob: string;
  project_id: string | null;
  model: string | null;
  max: number;
  /** 나누기(project.split=auto)가 자동으로 건 것. 맞는 지시서가 없으면("바로 함") 확인함에 묻지 않고 조용히 끝낸다. */
  auto?: boolean;
}

/** --then-briefs 값 검사. 글롭은 저장소 안 상대 경로만. */
export function checkThenBriefs(db: Db, glob: unknown, o: { project?: string | null; model?: string | null; max?: number | null }): ThenBriefs {
  const g = checkRepoPath(glob, '이어 올릴 지시문 글롭');
  if (!g) throw new IrisError('bad_task', '이어 올릴 지시문 글롭(--then-briefs)이 비어 있습니다.');
  const max = o.max === undefined || o.max === null ? THEN_MAX_DEFAULT : Number(o.max);
  if (!Number.isInteger(max) || max < 1 || max > THEN_MAX_LIMIT) throw new IrisError('bad_task', `이어 올릴 지시문 수(--then-max)는 1~${THEN_MAX_LIMIT} 사이의 정수여야 합니다.`);
  const project = o.project ? resolveRef(db, 'projects', o.project, '프로젝트').id : null;
  return { glob: g, project_id: project, model: o.model?.trim() || null, max };
}

// ───────────────────────── 앞 작업 ─────────────────────────

/** 나누기(project.split=auto)가 자동으로 건 이어 올리기인가. then_briefs는 DB 원문(JSON 글)이거나 이미 읽은 값. */
export function isAutoSplit(thenBriefs: unknown): boolean {
  const spec = typeof thenBriefs === 'string' ? parseJson<ThenBriefs | null>(thenBriefs, null) : (thenBriefs as ThenBriefs | null | undefined);
  return Boolean(spec?.auto);
}

/**
 * 앞 작업 줄이 그 작업이 이어 올린 묶음(조각)까지 기다리는가.
 * 대상에 `--then-briefs`가 걸려 있으면(사람이 건 것이든 나누기가 자동으로 건 것이든) `+`가 없어도 그렇다 —
 * 그 작업의 커밋에는 지시문만 있고 구현이 없으며, 뒤 작업을 세운 쪽이 `+`를 기억해야 하는 일을 없앤다.
 * `<id>+`는 예전 표기로 계속 받으며 뜻이 같다. 다만 기다리는 쪽이 그 작업이 이어 올린 작업 자신이면
 * (첫째는 부모를 앞 작업으로 가진다) 자기 자신을 기다리게 되므로 `+`가 없을 때는 따르지 않는다
 * (`<부모>+`를 걸면 지금처럼 돌고 도는 순서로 거절된다).
 */
export function followsChain(depChain: boolean, selfChainParent: string | null | undefined, targetId: string, targetThenBriefs: unknown): boolean {
  if (!targetThenBriefs) return false;
  if (depChain) return true;
  return selfChainParent !== targetId;
}

const chainChildren = (db: Db, parentId: string): string[] => db.all('SELECT id FROM tasks WHERE chain_parent = ?', parentId).map((c) => c.id);
const chainParentOf = (db: Db, taskId: string): string | null => db.get('SELECT chain_parent FROM tasks WHERE id = ?', taskId)?.chain_parent ?? null;
const thenBriefsOf = (db: Db, taskId: string): unknown => db.get('SELECT then_briefs FROM tasks WHERE id = ?', taskId)?.then_briefs ?? null;

/** 이 작업이 기다리는 작업 id들(--then-briefs를 건 작업은 이어 올린 작업까지 펼친다 — followsChain). 돌고 도는 순서를 찾는 데 쓴다. */
function waitsOn(db: Db, taskId: string): string[] {
  const out: string[] = [];
  const self = chainParentOf(db, taskId);
  for (const d of db.all('SELECT after_id, chain FROM task_deps WHERE task_id = ? AND waived_at IS NULL', taskId)) {
    out.push(d.after_id);
    if (followsChain(Boolean(d.chain), self, d.after_id, thenBriefsOf(db, d.after_id))) out.push(...chainChildren(db, d.after_id));
  }
  return out;
}

/** taskId가 refs를 기다리게 하면 돌고 도는 순서가 생기는가: refs(와 그 묶음)에서 출발해 taskId에 닿으면 그렇다. */
function makesCycle(db: Db, taskId: string, refs: AfterRef[]): boolean {
  const start: string[] = [];
  const self = chainParentOf(db, taskId);
  for (const r of refs) {
    start.push(r.id);
    if (followsChain(r.chain, self, r.id, thenBriefsOf(db, r.id))) start.push(...chainChildren(db, r.id));
  }
  const seen = new Set<string>();
  const stack = [...start];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === taskId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...waitsOn(db, id));
  }
  return false;
}

/** 앞 작업 줄을 넣는다(검사 포함). 트랜잭션 안에서 부른다. */
export function insertDeps(db: Db, taskId: string, refs: AfterRef[]): void {
  for (const r of refs) {
    if (r.id === taskId) throw new IrisError('bad_after', '작업이 자기 자신을 기다릴 수 없습니다.');
    if (!db.get('SELECT 1 FROM tasks WHERE id = ?', r.id)) throw new IrisError('not_found', `앞 작업을 찾을 수 없습니다: ${r.id}`, 404);
  }
  if (makesCycle(db, taskId, refs)) throw new IrisError('bad_after', `돌고 도는 순서가 됩니다: ${refs.map((r) => `${r.id}${r.chain ? '+' : ''}`).join(', ')}가 이미 이 작업(${taskId})을 기다립니다.`);
  for (const r of refs) db.run('INSERT OR REPLACE INTO task_deps (task_id, after_id, chain, created_at) VALUES (?,?,?,?)', taskId, r.id, r.chain ? 1 : 0, now());
}

/** 아직 시작하지 않은 작업의 앞 작업을 바꾼다(빈 값이면 지움). */
export function setTaskAfter(db: Db, taskId: string, spec: unknown, actor: string): Row {
  const refs = parseAfter(spec);
  return db.tx(() => {
    const t = getTask(db, taskId);
    const started = db.get('SELECT 1 FROM runs WHERE task_id = ? LIMIT 1', taskId);
    if (!['planned', 'queued', 'needs_user'].includes(t.status) || started) throw new IrisError('bad_state', `이미 시작했거나 끝난 작업은 앞 작업을 바꿀 수 없습니다(지금: ${t.status}).`, 409);
    if (refs.some((r) => r.id === taskId)) throw new IrisError('bad_after', '작업이 자기 자신을 기다릴 수 없습니다.');
    db.run('DELETE FROM task_deps WHERE task_id = ?', taskId);
    insertDeps(db, taskId, refs);
    emit(db, {
      type: 'task.after', actor, task_id: taskId, project_id: t.project_id,
      message: refs.length ? `앞 작업을 ${refs.map((r) => `${r.id}${r.chain ? '+' : ''}`).join(', ')}(으)로 정함` : '앞 작업을 지움',
      data: { after: refs },
    });
    return getTask(db, taskId);
  });
}

export type DepState = 'done' | 'waiting' | 'needs_user' | 'cancelled' | 'waived';

export interface DepView {
  id: string;
  title: string | null;
  status: string | null;
  chain: boolean;
  state: DepState;
  /** + 묶음: 이어 올린 작업 진행(이어 올리기 전이면 null). */
  chain_done?: number | null;
  chain_total?: number | null;
  /** 사람이 읽는 한 줄. */
  note: string;
}

const ref = (id: string, chain: boolean) => `${id}${chain ? '+' : ''}`;

/** 묶음(이어 올린 작업) 진행. 원래 작업이 아니면 total 0. */
export function chainProgress(db: Db, parentId: string): { done: number; total: number; cancelled: number; needs_user: number } {
  const r = db.get<Row>(
    "SELECT count(*) AS total, sum(status = 'done') AS done, sum(status = 'cancelled') AS cancelled, sum(status = 'needs_user') AS needs_user FROM tasks WHERE chain_parent = ?",
    parentId,
  )!;
  return { total: r.total ?? 0, done: r.done ?? 0, cancelled: r.cancelled ?? 0, needs_user: r.needs_user ?? 0 };
}

function depView(db: Db, d: Row, selfChainParent: string | null): DepView {
  const a = db.get('SELECT id, title, status, chain_state, then_briefs, flags FROM tasks WHERE id = ?', d.after_id);
  const chain = Boolean(d.chain);
  const base = { id: d.after_id, title: a?.title ?? null, status: a?.status ?? null, chain };
  const r = ref(d.after_id, chain);
  if (d.waived_at) return { ...base, state: 'waived', note: `앞 작업 ${r}: 취소된 뒤 사용자가 넘어가기로 함` };
  if (!a) return { ...base, state: 'cancelled', note: `앞 작업 ${r}이(가) 지워짐` };
  if (a.status === 'cancelled') return { ...base, state: 'cancelled', note: `앞 작업 ${r}이(가) 취소됨` };
  if (a.status === 'needs_user') return { ...base, state: 'needs_user', note: `앞 작업 ${r}이(가) 결정 대기 중` };
  if (a.status === 'planned') {
    return db.get("SELECT 1 FROM inbox WHERE task_id = ? AND status = 'pending' LIMIT 1", a.id)
      ? { ...base, state: 'needs_user', note: `앞 작업 ${r}이(가) 결정 필요(예정)` }
      : { ...base, state: 'waiting', note: `앞 작업 ${r}이(가) 예정 상태(지시서 대기)` };
  }
  if (a.status !== 'done') return { ...base, state: 'waiting', note: `앞 작업 ${r}의 반영을 기다림` };
  // 예정 상태에서 완료로 닫힌 작업(엔진 밖에서 끝낸 일): 반영한 것이 없으므로 "끝남"으로 적는다.
  if (parseJson<Row>(a.flags, {}).planned) return { ...base, state: 'done', note: `앞 작업 ${r} 끝남(엔진 밖)` };
  const spec = a.then_briefs ? parseJson<ThenBriefs | null>(a.then_briefs, null) : null;
  const autoSplit = Boolean(spec?.auto);
  // --then-briefs를 건 작업(사람이 건 것 · 나누기 auto): 이어 올리기를 마치고(또는 넘어가기로 하고) 이어 올린 작업이 모두 반영돼야 한다.
  // "바로 함" · 섞임(direct)과 나누기를 넘어간 것(skipped)은 묶음이 없으므로 그 작업만 본다(묶음 0/0을 보이지 않는다).
  if (!followsChain(chain, selfChainParent, a.id, spec) || a.chain_state === 'direct' || (autoSplit && a.chain_state === 'skipped')) {
    return { ...base, state: 'done', note: `앞 작업 ${r} 반영됨` };
  }
  if (a.chain_state === 'pending') return { ...base, state: 'waiting', chain_done: null, chain_total: null, note: autoSplit ? `앞 작업 ${r}: 나뉜 조각을 확인하는 중` : `앞 작업 ${r}: 지시문을 이어 올리는 중` };
  if (a.chain_state === 'empty') return { ...base, state: 'needs_user', chain_done: null, chain_total: null, note: `앞 작업 ${r}: 이어 올릴 지시문이 없어 결정 대기 중` };
  const p = chainProgress(db, a.id);
  const prog = { chain_done: p.done, chain_total: p.total };
  if (autoSplit) {
    if (p.cancelled) return { ...base, ...prog, state: 'cancelled', note: `앞 작업 ${r}의 조각 중 ${p.cancelled}개가 취소됨` };
    if (p.done === p.total) return { ...base, ...prog, state: 'done', note: `앞 작업 ${r}의 조각 ${p.total}개 반영됨` };
    if (p.needs_user) return { ...base, ...prog, state: 'needs_user', note: `앞 작업 ${r}의 조각(${p.done}/${p.total})이 결정 대기 중` };
    return { ...base, ...prog, state: 'waiting', note: `앞 작업 ${r}의 조각(${p.done}/${p.total}) 반영을 기다림` };
  }
  if (p.cancelled) return { ...base, ...prog, state: 'cancelled', note: `앞 작업 ${r}의 묶음 중 ${p.cancelled}개가 취소됨` };
  if (p.done === p.total) return { ...base, ...prog, state: 'done', note: `앞 작업 ${r}과 묶음 ${p.total}개 반영됨` };
  if (p.needs_user) return { ...base, ...prog, state: 'needs_user', note: `앞 작업 ${r}의 묶음(${p.done}/${p.total})이 결정 대기 중` };
  return { ...base, ...prog, state: 'waiting', note: `앞 작업 ${r}의 묶음(${p.done}/${p.total})을 기다림` };
}

/**
 * 작업 하나를 "앞 작업"으로 기다린다면 어떻게 보이는가(`--after <id>`와 같은 판정 — --then-briefs · 나누기를 건 작업은 이어 올린 묶음까지).
 * iris wait --until done이 쓴다(src/core/wait.ts).
 */
export function chainView(db: Db, taskId: string): DepView {
  return depView(db, { after_id: taskId, chain: 0, waived_at: null }, null);
}

export function depsOf(db: Db, taskId: string): DepView[] {
  const self = chainParentOf(db, taskId);
  return db.all('SELECT * FROM task_deps WHERE task_id = ? ORDER BY created_at, after_id', taskId).map((d) => depView(db, d, self));
}

export interface OrderState {
  deps: DepView[];
  /** 아직 잡으면 안 됨(반영되지 않은 앞 작업이 있음 — 취소된 것 포함). */
  blocked: boolean;
  cancelled: DepView[];
  /** 목록에 보일 한 줄(기다리지 않으면 null). */
  text: string | null;
}

/** 앞 작업은 시작을 막는다. 이미 한 번 시작한(실행 기록이 있는) 작업은 다시 대기열에 와도 막지 않는다. */
export function orderState(db: Db, taskId: string): OrderState {
  const deps = depsOf(db, taskId);
  if (deps.length && db.get('SELECT 1 FROM runs WHERE task_id = ? LIMIT 1', taskId)) return { deps, blocked: false, cancelled: [], text: null };
  const open = deps.filter((d) => d.state !== 'done' && d.state !== 'waived');
  const cancelled = open.filter((d) => d.state === 'cancelled');
  const lead = cancelled[0] ?? open.find((d) => d.state === 'needs_user') ?? open[0];
  const text = lead ? `${lead.note}${cancelled.length ? ' — 내 차례에서 정해 주세요' : ''}${open.length > 1 ? ` (외 ${open.length - 1}개)` : ''}` : null;
  return { deps, blocked: open.length > 0, cancelled, text };
}

/** 이 작업을 기다리는 작업(뒤 작업). */
export function dependentsOf(db: Db, taskId: string): Row[] {
  return db.all(
    `SELECT t.id, t.title, t.status, d.chain FROM task_deps d JOIN tasks t ON t.id = d.task_id
     WHERE d.after_id = ? ORDER BY t.created_at`,
    taskId,
  ).map((r) => ({ ...r, chain: Boolean(r.chain) }));
}

/** 취소된 앞 작업 줄을 "넘어가기"로 표시한다(사용자가 "그래도 시작"을 골랐을 때). 표시한 수. */
export function waiveCancelledDeps(db: Db, taskId: string, actor: string): string[] {
  const ids = orderState(db, taskId).cancelled.map((d) => d.id);
  for (const id of ids) db.run('UPDATE task_deps SET waived_at = ?, waived_by = ? WHERE task_id = ? AND after_id = ?', now(), actor, taskId, id);
  return ids;
}

// ───────────────────────── 지시문 파일(--brief) ─────────────────────────

/** 마크다운의 첫 "# " 줄(1단계 제목). 코드 블록 안은 보지 않는다. */
export function firstHeading(md: string): string | null {
  let fence = false;
  for (const l of md.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    if (fence) continue;
    const m = /^#\s+(.+?)\s*#*\s*$/.exec(l);
    if (m) return m[1]!.trim().slice(0, 200) || null;
  }
  return null;
}

/** 지시문 파일을 읽을 프로젝트(작업의 brief_project_id — 이어 올린 작업은 지시문이 있던 프로젝트 — 없으면 작업의 프로젝트). */
function briefProject(db: Db, t: Row): Row | undefined {
  return getProject(db, t.brief_project_id ?? t.project_id);
}

/**
 * 작업이 시작될 때 지시문 파일을 기준 브랜치에서 읽어 본문으로 쓴다. 한 번 읽으면(flags.brief_sha) 다시 읽지 않는다 —
 * 재작업 · 다시 검증 때 지시가 바뀌지 않게. 못 읽으면 { ok: false, reason }(엔진이 확인함에 묻는다).
 */
export function loadBrief(db: Db, taskId: string, actor = 'engine'): { ok: true } | { ok: false; reason: string } {
  const t = getTask(db, taskId);
  if (!t.brief_path || t.flags.brief_sha) return { ok: true };
  const project = briefProject(db, t);
  if (!project) return { ok: false, reason: '지시문 파일이 있던 프로젝트가 없어짐' };
  const f = readFromBase(project, t.brief_path);
  if (!f.ok) return { ok: false, reason: f.reason };
  if (f.text.length > BRIEF_LIMIT) return { ok: false, reason: `${f.path}@${f.sha.slice(0, 7)}가 ${f.text.length.toLocaleString()}자로 상한(${BRIEF_LIMIT.toLocaleString()}자)을 넘음 — 잘라서 쓰지 않음` };
  const title = t.flags.brief_title_auto ? firstHeading(f.text) ?? t.title : t.title;
  // 고칠 영역(src/core/overlap.ts): 지시서 맨 위쪽의 `touches:` 줄. 사람이 준 것(--touches — "없음"으로 정한 none도, flags.touches_from = 'user')이 있으면 그쪽이 먼저다. 값이 잘못됐으면 싣지 않고 사건 글에 까닭을 남긴다.
  const bt = Array.isArray(t.flags.touches) || t.flags.touches_from === 'user' ? { touches: null } : briefTouches(f.text);
  const touchFlags = bt.touches ? { touches: bt.touches, touches_from: 'brief' } : {};
  db.run('UPDATE tasks SET body = ?, title = ?, flags = ?, updated_at = ? WHERE id = ?', f.text, title, JSON.stringify({ ...t.flags, ...touchFlags, brief_sha: f.sha, brief_loaded_at: now() }), now(), t.id);
  emit(db, {
    type: 'task.brief', actor, task_id: t.id, project_id: t.project_id,
    message: `지시문 ${f.path}@${f.sha.slice(0, 7)}을(를) 본문으로 읽음 (${f.text.length.toLocaleString()}자${project.id !== t.project_id ? ` · 프로젝트 ${project.name}의 ${project.base_branch}` : ''})${bt.touches ? ` · 고칠 영역 ${bt.touches.join(', ')}` : ''}${'error' in bt && bt.error ? ` · touches: 줄을 쓰지 않음(${bt.error})` : ''}`,
    data: { path: f.path, sha: f.sha, project_id: project.id, ...(bt.touches ? { touches: bt.touches } : {}) },
  });
  return { ok: true };
}

/**
 * 기다리는 동안(실행 슬롯이 다 참) 영역 판정에 쓸 지시서의 `touches:` 줄만 기준 브랜치에서 임시로 읽는다 — 아무것도 저장하지 않는다.
 * 본문 · 영역은 작업이 실제로 시작될 때 loadBrief가 그때의 최신 지시서로 확정한다. 사람이 준 영역이 있으면 null(그쪽이 먼저다).
 * 못 읽으면 { ok: false } — 시작을 따지는 틱의 loadBrief가 확인함에 묻는다.
 */
export function peekBriefTouches(db: Db, taskId: string): { ok: true; touches: string[] | null } | { ok: false } {
  const t = getTask(db, taskId);
  if (!t.brief_path || t.flags.brief_sha) return { ok: true, touches: null };
  if (Array.isArray(t.flags.touches) || t.flags.touches_from === 'user') return { ok: true, touches: null };
  const project = briefProject(db, t);
  if (!project) return { ok: false };
  const f = readFromBase(project, t.brief_path);
  if (!f.ok || f.text.length > BRIEF_LIMIT) return { ok: false };
  return { ok: true, touches: briefTouches(f.text).touches };
}

/** 작업을 만들 때 미리 보일 제목: 기준 브랜치에 지금 그 파일이 있으면 첫 "# " 줄, 없으면 경로(시작할 때 다시 정한다). */
export function briefTitle(project: Row, path: string): string {
  const f = readFromBase(project, path);
  return (f.ok && firstHeading(f.text)) || path;
}

// ───────────────────────── 이어 올리기(--then-briefs) ─────────────────────────

/**
 * 반영된 작업의 지시문들을 작업으로 올린다(엔진 틱에서 chain_state='pending'인 done 작업마다). 같은 작업을 두 번 올리지 않는다(멱등 키).
 * 맞는 파일이 없으면 chain_state='empty'로 두고 확인함에 묻는다.
 */
export function spawnChain(db: Db, parentId: string, actor = 'engine'): Row[] {
  return db.tx(() => {
    const parent = getTask(db, parentId);
    if (parent.status !== 'done' || parent.chain_state !== 'pending' || !parent.then_briefs) return [];
    const spec = parent.then_briefs as ThenBriefs;
    const src = getProject(db, parent.project_id)!;
    const found = listFromBase(src, spec.glob);
    const files = found.ok ? found.files : [];
    if (!files.length && found.ok && spec.auto) {
      // 나누기가 자동으로 건 것이고 작업자가 지시서를 쓰지 않았다 = 바로 했다. 묻지 않고 묶음 없이 끝낸다.
      db.run("UPDATE tasks SET chain_state = 'direct', updated_at = ? WHERE id = ?", now(), parent.id);
      emit(db, { type: 'task.chain_state', actor, task_id: parent.id, project_id: parent.project_id, message: '나누지 않고 바로 함 — 이어 올릴 지시서 없음', data: { chain_state: 'direct', glob: spec.glob } });
      return [];
    }
    if (!files.length) {
      db.run("UPDATE tasks SET chain_state = 'empty', updated_at = ? WHERE id = ?", now(), parent.id);
      const why = found.ok ? `기준 브랜치 ${src.base_branch}(${found.sha.slice(0, 7)})에 "${spec.glob}"에 맞는 파일이 없음` : found.reason;
      emit(db, { type: 'task.chain_empty', actor, task_id: parent.id, project_id: parent.project_id, message: `이어 올릴 지시문이 없음: ${why}`, data: { glob: spec.glob } });
      const options: InboxOption[] = [
        { id: 'rescan', label: '다시 찾기', effect: '기준 브랜치에서 다시 찾아 맞는 지시문을 작업으로 올립니다(파일을 넣은 뒤에 고르세요).' },
        { id: 'skip', label: '넘어가기', effect: '이어 올릴 작업 없이 묶음을 끝난 것으로 둡니다. 이 묶음 뒤를 기다리던 작업이 시작됩니다.' },
      ];
      addInbox(db, {
        kind: 'chain_empty', task_id: parent.id, project_id: parent.project_id, dedupe_key: `chain_empty:${parent.id}`,
        title: `이어 올릴 지시문이 없음 — ${parent.title}`,
        body: askBody({
          ask: '지시문을 다시 찾을지 넘어갈지 정해 주세요',
          before: `작업 "${parent.title}"(${parent.id})이 반영된 뒤, 그 작업이 만든 지시문 파일을 찾아 다음 작업으로 이어 올리려 했습니다.`,
          problem: `맞는 지시문 파일이 없었습니다. 이 묶음 뒤를 기다리는 작업(\`--after ${parent.id}+\`)은 정할 때까지 시작하지 않습니다.`,
          detail: `- 글롭: ${spec.glob}\n- ${why}`,
        }, options),
        options,
      }, actor);
      return [];
    }
    if (spec.auto && found.ok && parent.base_sha && (parent.merged_sha || parent.head_sha) && src.kind === 'git') {
      // 작업자가 지시서와 함께 구현도 반영했다(mixed) = 그 커밋은 구현으로 검토받고 통과했다. 이어 올리면 같은 일을 또 시킨다 — 묻지 않고 묶음 없이 끝낸다.
      // 반영한 파일을 셀 수 없으면(base_sha · 반영 커밋을 모름) 추측해서 막지 않고 지금처럼 이어 올린다.
      const merged = g.changedFiles(src.path, parent.base_sha, parent.merged_sha ?? parent.head_sha);
      if (splitOutcome(parent.id, merged) === 'mixed') {
        db.run("UPDATE tasks SET chain_state = 'direct', updated_at = ? WHERE id = ?", now(), parent.id);
        emit(db, {
          type: 'task.chain_state', actor, task_id: parent.id, project_id: parent.project_id,
          message: `작업자가 지시서와 함께 구현도 반영함 — 지시서 ${files.length}개를 이어 올리지 않음`,
          data: { chain_state: 'direct', reason: 'mixed', glob: spec.glob, files },
        });
        return [];
      }
    }
    const take = files.slice(0, spec.max);
    const projectRef = spec.project_id ?? parent.project_id;
    const made: Row[] = [];
    let prev = parent.id;
    take.forEach((path, i) => {
      const { task } = createTask(db, {
        project: projectRef, title: briefTitle(src, path), brief: path, brief_project: src.id, model: spec.model, key: `chain:${parent.id}:${path}`,
        // 나누기가 건 것은 원래 작업과 같은 프로필로 올린다 — 모델을 생략한 작업은 프로필의 모델로 돌므로 그래야 같은 모델이 된다.
        ...(spec.auto ? { profile: parent.profile_id, model: spec.model ?? parent.model ?? null } : {}),
        after: prev, chain_parent: parent.id, chain_seq: i + 1, title_from_brief: true,
      }, actor);
      made.push(task);
      prev = task.id;
    });
    db.run("UPDATE tasks SET chain_state = 'spawned', updated_at = ? WHERE id = ?", now(), parent.id);
    const more = files.length - take.length;
    emit(db, {
      type: 'task.chain_spawned', actor, task_id: parent.id, project_id: parent.project_id,
      message: `지시문 ${take.length}개를 작업으로 이어 올림: ${made.map((m) => `${m.id}(${m.title})`).join(' → ')}${more ? ` · 상한 ${spec.max}개라 ${more}개는 올리지 않음(${files.slice(spec.max).join(', ')})` : ''}`,
      data: { tasks: made.map((m) => m.id), files: take, skipped: files.slice(spec.max), sha: found.ok ? found.sha : null },
    });
    if (spec.auto) {
      emit(db, {
        type: 'task.split', actor, task_id: parent.id, project_id: parent.project_id,
        message: `나눔: ${made.length}단계 — ${made.map((m) => m.title).join(' → ')}`,
        data: { tasks: made.map((m) => m.id), titles: made.map((m) => m.title), files: take },
      });
    }
    return made;
  });
}

/** 확인함 "이어 올릴 지시문이 없음"의 처리. */
export function resolveChainEmpty(db: Db, parentId: string, choice: string, actor: string): InboxOutcome {
  const p = db.get('SELECT * FROM tasks WHERE id = ?', parentId);
  if (!p || p.chain_state !== 'empty') return { text: `묶음 상태가 이미 바뀌어(${p?.chain_state ?? '작업 없음'}) 그대로 둠`, refs: { task_id: parentId } };
  const next = choice === 'rescan' ? 'pending' : 'skipped';
  db.run('UPDATE tasks SET chain_state = ?, updated_at = ? WHERE id = ?', next, now(), parentId);
  emit(db, { type: 'task.chain_state', actor, task_id: parentId, project_id: p.project_id, message: choice === 'rescan' ? '이어 올릴 지시문을 다시 찾기로 함' : '이어 올리기를 넘어감 — 묶음을 끝난 것으로 둠', data: { chain_state: next } });
  return { text: choice === 'rescan' ? '기준 브랜치에서 지시문을 다시 찾아 올리도록 함(엔진이 곧 찾음)' : '이어 올릴 작업 없이 묶음을 끝난 것으로 둠 — 이 묶음 뒤를 기다리던 작업이 시작될 수 있음', refs: { task_id: parentId } };
}

// ───────────────────────── 보이기 ─────────────────────────

/** 이어 올린 작업의 묶음 정보(원래 작업이면 parent, 이어 올려진 작업이면 child). 아니면 null. */
export function chainInfo(db: Db, t: Row): Row | null {
  if (t.chain_parent) {
    const parent = db.get('SELECT id, title FROM tasks WHERE id = ?', t.chain_parent);
    const p = chainProgress(db, t.chain_parent);
    return { role: 'child', parent_id: t.chain_parent, parent_title: parent?.title ?? null, seq: t.chain_seq, total: p.total, done: p.done };
  }
  if (t.then_briefs) {
    const spec = typeof t.then_briefs === 'string' ? parseJson<Row>(t.then_briefs, {}) : t.then_briefs;
    // 나누기가 자동으로 건 것은 실제로 나눴을 때만 보인다("바로 함"이면 · 아직 모르면 표시 없음).
    if (spec.auto && t.chain_state !== 'spawned' && t.chain_state !== 'empty') return null;
    const p = chainProgress(db, t.id);
    return { role: 'parent', state: t.chain_state, glob: spec.glob, max: spec.max, total: p.total, done: p.done, ...(spec.auto && t.chain_state === 'spawned' ? { split: true } : {}) };
  }
  return null;
}

/** 목록 행에 순서 · 묶음 정보를 붙인다. */
export function withOrder(db: Db, rows: Row[]): Row[] {
  if (!rows.length) return rows;
  const hasDeps = new Set(db.all('SELECT DISTINCT task_id FROM task_deps').map((r) => r.task_id));
  return rows.map((t) => {
    const st = hasDeps.has(t.id) ? orderState(db, t.id) : null;
    const open = t.status !== 'done' && t.status !== 'cancelled';
    return {
      ...t,
      after: st?.deps ?? [],
      order_text: open && st?.blocked && t.status === 'queued' ? st.text : null,
      chain_info: chainInfo(db, t),
    };
  });
}

/** 상세: 앞 작업 · 뒤 작업 · 이어 올린 작업. */
export function orderDetail(db: Db, t: Row): Row {
  const st = orderState(db, t.id);
  const open = t.status !== 'done' && t.status !== 'cancelled';
  return {
    after: st.deps,
    order_text: open && st.blocked && t.status === 'queued' ? st.text : null,
    before: dependentsOf(db, t.id),
    chain: db.all('SELECT id, title, status, chain_seq FROM tasks WHERE chain_parent = ? ORDER BY chain_seq', t.id),
    chain_info: chainInfo(db, t),
  };
}

