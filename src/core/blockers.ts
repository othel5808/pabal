// 작업이 서 있는 뿌리 원인과 상태별 누적 시간(개선 후보 6). 읽기만 한다 — 작업 상태 · 엔진 동작을 바꾸지 않고 새 DB 칸도 없다.
//
// 뿌리 원인(rootBlocker): 끝나지 않은 작업에서 출발해 앞 작업(task_deps)과 묶음(--then-briefs · 나누기가 이어 올린 조각)을 따라 내려가,
//   실제로 무엇인가를 기다리는 작업(확인 요청 · 계정 한도 · 겹침 대기 · 검증 차례 · 동시 수 상한 · 실행 중 · 대기열 차례 · 예정 · 큐 멈춤 · 엔진 꺼짐)에 닿으면 멈춘다.
//   앞 작업이 "끝났는가"의 판정은 order.ts의 depView와 같다(그 규칙을 메모리 위에서 다시 탄다 — 목록에서 작업마다 조회하지 않으려고).
//   필요한 것(작업 · 앞 작업 줄 · 대기 요청 · 도는 실행 · 설정)을 blockerContext로 한 번에 읽고 그 위에서 모든 작업을 계산한다.
// 상태별 시간(taskTimeline): 사건 기록의 task.created · task.status(data.from · data.to)를 이어 구간을 만든다.
//   앞 전이의 to와 다음 전이의 from이 다르면(기록이 빠짐) 그 사이는 "기록 없음"으로 둔다 — 추측해 채우지 않는다.
//   task.created가 없는 옛 작업은 만든 때부터 첫 전이까지가 "기록 없음"이다.
import type { Db, Row } from './db.ts';
import { now, parseJson } from './util.ts';
import { emit } from './events.ts';
import { getSettings, engineStatus } from './settings.ts';
import { queueState } from './queue-pause.ts';
import { inboxOwner, type InboxOwner } from './inbox-owner.ts';
import { followsChain, peekBriefTouches } from './order.ts';
import { limitConfig, limitWait, limitReason, type LimitConfig, type LimitWait } from './parallel-limit.ts';
import { overlapContext, overlapWait, overlapReason, withTouches, type OverlapContext, type OverlapWait } from './overlap.ts';
import { quietMinutes, quietText } from './quiet-run-view.ts';
import { taskPauseInfo, pauseLine, type TaskPauseInfo } from './task-pause.ts';

// ───────────────────────── 뿌리 원인 ─────────────────────────

export type BlockerKind =
  | 'inbox' // 확인 요청 대기
  | 'needs_user' // 확인 필요 상태인데 대기 요청이 없음(이어 올릴 지시문 없음 등)
  | 'account_limit' // 계정 한도 · 인증 대기
  | 'verify_turn' // 같은 저장소의 다른 검증이 끝나기를 기다림
  | 'parallel_limit' // 프로젝트 동시 수 · 저장소 동시 수에 닿아 기다림(src/core/parallel-limit.ts)
  | 'overlap' // 고칠 영역 · 바뀐 파일이 겹치는 다른 작업을 기다림(src/core/overlap.ts)
  | 'running' // 실행 중
  | 'queued' // 대기열에서 차례를 기다림
  | 'planned' // 예정 상태(결정 필요 여부)
  | 'queue_paused' // 큐 멈춤
  | 'task_paused' // 작업 하나를 세워 둠(src/core/task-pause.ts)
  | 'engine_off' // 엔진 꺼짐
  | 'chain_pending' // 반영된 작업의 지시문(조각)을 이어 올리는 중
  | 'dep_cancelled' // 앞 작업(또는 그 조각)이 취소 · 삭제됨
  | 'cycle' // 돌고 도는 순서
  | 'error'; // 까닭을 찾다가 오류가 남(그 작업만 — 나머지 상태 읽기는 그대로 나온다)

export interface BlockerInbox {
  id: string;
  kind: string;
  title: string;
  owner: InboxOwner;
  /** 요청이 올라온 뒤 몇 분째인지. */
  waited_min: number;
}

export interface Blocker {
  kind: BlockerKind;
  /** 맨 끝 원인이 걸린 작업(물은 작업 자신일 수도 있다). */
  task_id: string;
  task_title: string | null;
  /** 물은 작업에서 원인 작업까지 내려간 길(양 끝 포함). 순환이면 다시 만난 작업으로 끝난다. */
  path: string[];
  /** 사람이 읽는 한 줄(작업 id는 넣지 않는다 — 보이는 쪽이 붙인다). */
  text: string;
  inbox?: BlockerInbox;
  account?: { name: string | null; until: number | null };
  /** quiet_min: 마지막 활동 뒤 설정 quiet_run_min분을 넘게 조용하면 그 분(src/core/quiet-run-view.ts), 아니면 null. */
  run?: { stage: string; minutes: number; steps: number; quiet_min: number | null };
  needs_decision?: boolean;
  /** 검증 차례: 앞에서 돌거나 기다리는 작업들. */
  ahead?: string[];
  /** 동시 수 상한: 어느 상한(project · repo)에 몇으로 닿았고 무엇이 채우고 있는지. */
  limit?: LimitWait;
  /** 겹침 대기: 어느 작업과 무엇(영역 글롭 · 파일)이 겹치는지. */
  overlap?: OverlapWait;
  /** 세워 둠: 누가 · 언제 · 까닭 · 세울 때의 상태와 단계. */
  pause?: TaskPauseInfo;
}

const STAGE_KO: Record<string, string> = { work: '작업', verify: '검증', review: '리뷰', merge: '반영' };
const OWNER_KO: Record<InboxOwner, string> = { user: '사용자', agent: '에이전트', notice: '알림' };
const OWNER_RANK: Record<InboxOwner, number> = { user: 0, agent: 1, notice: 2 };
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });

interface TaskLite {
  id: string; title: string; status: string; stage: string; status_reason: string; chain_state: string | null; then_briefs: string | null;
  chain_parent: string | null; chain_seq: number | null; flags: string; wait_until: number | null; profile_id: string; project_id: string;
  verify_since: number | null; created_at: number; pause: string | null; brief_path: string | null;
}

export interface BlockerContext {
  at: number;
  tasks: Map<string, TaskLite>;
  deps: Map<string, Row[]>;
  children: Map<string, TaskLite[]>;
  inbox: Map<string, BlockerInbox[]>;
  runs: Map<string, Row>;
  /** 오래 조용한 실행의 문턱(설정 quiet_run_min, 0이면 끔). */
  quietMin: number;
  /** 검증 단계 작업 → 열린 조용함 항목(run_quiet)의 since(마지막 출력 시각). 검증 명령은 runs에 없고 엔진 메모리에만 있어 이것으로 잰다. */
  verifyQuiet: Map<string, number>;
  started: Set<string>;
  engineOn: boolean;
  queue: { paused: boolean; actor_label: string | null; reason: string | null };
  verifyParallel: number;
  /** 프로젝트 · 저장소 동시 수(상한이 하나도 없으면 null). 엔진과 같은 판정(limitWait)을 실행 중 작업으로 한다. */
  limits: LimitConfig | null;
  /** 동시 수에서 세는 것: 돌고 있는 작업(상한이 없으면 비움). */
  holders: TaskLite[];
  /** 겹침 대기 판정에 쓰는 것(엔진과 같은 overlapWait를 부른다). */
  overlap: OverlapContext;
  /**
   * 아직 읽지 않은 지시문 파일(--brief)의 touches: 줄을 임시로 읽는다(peekBriefTouches — 저장하지 않는다, 작업마다 한 번만 읽고 기억).
   * 엔진이 시작을 따질 때(readyToStart) 같은 값으로 영역을 보므로 뿌리 원인도 이것으로 판정한다. 없거나 못 읽으면 null.
   */
  briefTouches: (id: string) => string[] | null;
  projectPath: Map<string, string>;
  accountOf: Map<string, string | null>;
}

/**
 * 뿌리 원인 계산에 필요한 것을 한 번에 읽는다. 작업 표는 짧은 칸만(본문 · 결과 글은 읽지 않는다).
 * 대기 요청 · 도는 실행 · 앞 작업 줄은 각각 쿼리 하나. 목록 · iris status가 작업 수와 무관하게 이것만 부른다.
 */
export function blockerContext(db: Db, at = now()): BlockerContext {
  const tasks = new Map<string, TaskLite>();
  const children = new Map<string, TaskLite[]>();
  for (const t of db.all<TaskLite>(
    `SELECT id, title, status, stage, status_reason, chain_state, then_briefs, chain_parent, chain_seq, flags, wait_until, profile_id, project_id, verify_since, created_at, pause, brief_path FROM tasks`,
  )) {
    tasks.set(t.id, t);
    if (t.chain_parent) (children.get(t.chain_parent) ?? children.set(t.chain_parent, []).get(t.chain_parent)!).push(t);
  }
  for (const list of children.values()) list.sort((a, b) => (a.chain_seq ?? 0) - (b.chain_seq ?? 0));
  const deps = new Map<string, Row[]>();
  for (const d of db.all('SELECT task_id, after_id, chain, waived_at FROM task_deps ORDER BY created_at, after_id')) {
    (deps.get(d.task_id) ?? deps.set(d.task_id, []).get(d.task_id)!).push(d);
  }
  const own = getSettings(db).inbox_owner;
  const inbox = new Map<string, BlockerInbox[]>();
  for (const i of db.all("SELECT id, kind, title, task_id, created_at FROM inbox WHERE status = 'pending' AND task_id IS NOT NULL ORDER BY created_at")) {
    const v: BlockerInbox = { id: i.id, kind: i.kind, title: i.title, owner: inboxOwner(i as Pick<Row, 'kind' | 'title'>, own).owner, waited_min: Math.max(0, Math.floor((at - i.created_at) / 60_000)) };
    (inbox.get(i.task_id) ?? inbox.set(i.task_id, []).get(i.task_id)!).push(v);
  }
  for (const list of inbox.values()) list.sort((a, b) => OWNER_RANK[a.owner] - OWNER_RANK[b.owner]);
  const runs = new Map<string, Row>();
  for (const r of db.all("SELECT task_id, stage, started_at, activity_at, steps FROM runs WHERE status = 'running' ORDER BY started_at")) runs.set(r.task_id, r);
  const verifyQuiet = new Map<string, number>();
  for (const i of db.all("SELECT task_id, payload FROM inbox WHERE kind = 'run_quiet' AND status = 'pending' AND task_id IS NOT NULL")) {
    const p = parseJson<Row>(i.payload, {});
    if (p.stage === 'verify' && Number.isFinite(Number(p.since))) verifyQuiet.set(i.task_id, Number(p.since));
  }
  // 이미 한 번 시작한(실행 기록이 있는) 작업은 앞 작업이 막지 않는다(orderState와 같다). 끝나지 않은 작업만 본다.
  const started = new Set<string>(db.all("SELECT DISTINCT r.task_id FROM runs r JOIN tasks t ON t.id = r.task_id WHERE t.status NOT IN ('done','cancelled')").map((r) => r.task_id));
  const accountOf = new Map<string, string | null>(db.all('SELECT p.id, a.name FROM profiles p LEFT JOIN accounts a ON a.id = p.account_id').map((r) => [r.id, r.name ?? null]));
  const q = queueState(db);
  const limits = limitConfig(db, getSettings(db).repo_parallel);
  return {
    at, tasks, deps, children, inbox, runs, started,
    quietMin: getSettings(db).quiet_run_min,
    verifyQuiet,
    engineOn: Boolean(engineStatus(db).running),
    queue: { paused: q.paused, actor_label: q.actor_label, reason: q.reason },
    verifyParallel: getSettings(db).verify_parallel,
    limits,
    holders: limits ? [...tasks.values()].filter((t) => t.status === 'running') : [],
    overlap: overlapContext(db, at),
    briefTouches: (() => {
      const seen = new Map<string, string[] | null>();
      return (id: string) => {
        if (!seen.has(id)) {
          const p = peekBriefTouches(db, id);
          seen.set(id, p.ok ? p.touches : null);
        }
        return seen.get(id)!;
      };
    })(),
    projectPath: new Map(db.all('SELECT id, path FROM projects').map((p) => [p.id, p.path])),
    accountOf,
  };
}

const isOpen = (t: TaskLite | undefined) => Boolean(t && t.status !== 'done' && t.status !== 'cancelled');

function inboxText(i: BlockerInbox): string {
  return `확인 요청 "${i.title}" — ${OWNER_KO[i.owner]} 몫 · ${i.waited_min}분째 (${i.id})`;
}

function leaf(t: TaskLite, path: string[], kind: BlockerKind, text: string, extra: Partial<Blocker> = {}): Blocker {
  return { kind, task_id: t.id, task_title: t.title, path, text, ...extra };
}

/**
 * 앞 작업에 막히지 않았는가(겹침 판정의 "먼저 만든 시작 전 작업"이 지금 시작할 수 있는지 — 엔진은 orderState로 같은 것을 본다).
 * orderState처럼 한 단계만 본다: 앞 작업 줄마다 "끝났는가"(depOpen)만 묻고 그 앞 작업 · 조각의 원인은 따라가지 않는다.
 * 따라가면 조각 K의 겹침 판정 → 먼저 만든 F의 ready → F의 앞 작업(묶음 부모)의 조각 K → 다시 K의 겹침 판정 … 으로 끝나지 않는다(2026-12-07 운영).
 */
function depsClear(ctx: BlockerContext, id: string): boolean {
  const o = ctx.tasks.get(id);
  if (!o) return false;
  if (ctx.started.has(id)) return true;
  return !(ctx.deps.get(id) ?? []).some((d) => depOpen(ctx, o, d));
}

/** 앞 작업 줄 하나가 아직 시작을 막는가(depView의 state가 done · waived가 아님과 같다). depBlocker가 null이 아닐 때와 같은 판정을 재귀 없이 한다. */
function depOpen(ctx: BlockerContext, self: TaskLite, d: Row): boolean {
  if (d.waived_at) return false;
  const a = ctx.tasks.get(d.after_id);
  if (!a || a.status !== 'done') return true;
  if (parseJson<Row>(a.flags, {}).planned) return false;
  const spec = a.then_briefs ? parseJson<Row | null>(a.then_briefs, null) : null;
  if (!followsChain(Boolean(d.chain), self.chain_parent, a.id, spec) || a.chain_state === 'direct' || (Boolean(spec?.auto) && a.chain_state === 'skipped')) return false;
  if (a.chain_state === 'pending' || a.chain_state === 'empty') return true;
  return (ctx.children.get(a.id) ?? []).some((k) => k.status !== 'done');
}

/** 대기열 작업이 앞 작업에 막히지 않았을 때: 엔진 꺼짐 > 큐 멈춤 > 겹침 대기 > 검증 차례 > 동시 수 상한 > 대기열 차례(엔진 틱이 보는 순서와 같다). */
function queuedLeaf(ctx: BlockerContext, t: TaskLite, path: string[]): Blocker {
  if (!ctx.engineOn) return leaf(t, path, 'engine_off', '엔진이 꺼져 있음 — iris serve로 시작');
  if (ctx.queue.paused) return leaf(t, path, 'queue_paused', `큐 멈춤 — ${ctx.queue.actor_label ?? '?'}${ctx.queue.reason ? ` · ${ctx.queue.reason}` : ''} · 재개: iris queue resume`);
  // 엔진 overlapWait와 같은 판정(작업 단계는 고칠 영역, 검증 단계는 바뀐 파일). 확인 필요로 오래 선 앞선 작업은 엔진처럼 건너뛴다.
  // 아직 읽지 않은 지시문 파일(--brief)이면 엔진처럼 지시서의 touches: 줄을 임시로 읽어 이 작업의 영역으로 본다.
  const peek = t.stage === 'work' && t.brief_path && !parseJson<Row>(t.flags, {}).brief_sha ? ctx.briefTouches(t.id) : null;
  const octx = peek ? withTouches(ctx.overlap, t.id, peek) : ctx.overlap;
  const ow = overlapWait(octx, t.id, (id) => depsClear(ctx, id)).wait;
  // 보여 줄 때는 상한까지 남은 분을 붙인다(엔진이 적는 사유는 분마다 바뀌지 않게 남은 분이 없다).
  if (ow) return leaf(t, path, 'overlap', overlapReason(ow, octx.at), { overlap: ow });
  if (t.stage === 'verify') {
    // 엔진 verifyWait와 같은 규칙: 같은 저장소의 검증은 verify_parallel개까지, 먼저 검증 단계에 들어온 작업이 먼저.
    const path0 = ctx.projectPath.get(t.project_id);
    const since = (x: TaskLite) => x.verify_since ?? x.created_at;
    // 세워 둔 작업은 검증 차례로 세지 않는다(세운 작업 하나가 다른 작업의 검증을 막지 않게 — src/core/task-pause.ts).
    const others = [...ctx.tasks.values()].filter((o) => o.id !== t.id && !o.pause && o.stage === 'verify' && (o.status === 'running' || o.status === 'queued') && ctx.projectPath.get(o.project_id) === path0);
    const running = others.filter((o) => o.status === 'running');
    // 같은 파일 겹침으로 기다리는 작업은 앞선 검증 차례로 세지 않는다(엔진 verifyWait와 같다).
    const ahead = others.filter((o) => o.status === 'queued' && !parseJson<Row>(o.flags, {}).overlap_wait && (since(o) < since(t) || (since(o) === since(t) && o.id < t.id))).sort((a, b) => since(a) - since(b));
    if (running.length + ahead.length >= ctx.verifyParallel) {
      const ids = [...running, ...ahead].map((o) => o.id);
      return leaf(t, path, 'verify_turn', `검증 차례를 기다림 — 앞: ${ids.join(', ')}`, { ahead: ids });
    }
  }
  if (ctx.limits) {
    // 엔진 parallelWait와 같은 판정: 세는 것은 돌고 있는 작업 단계.
    const w = limitWait(ctx.limits, t, ctx.holders);
    if (w) return leaf(t, path, 'parallel_limit', `${limitReason(w)} — 도는 작업: ${w.holders.join(', ')}`, { limit: w });
  }
  return leaf(t, path, 'queued', `대기열에서 차례를 기다림${t.stage !== 'work' ? `(${STAGE_KO[t.stage] ?? t.stage})` : ''}`);
}

/** 앞 작업 줄 하나: 끝났으면 null, 아니면 그쪽의 뿌리 원인. depView(order.ts)와 같은 판정. */
function depBlocker(ctx: BlockerContext, self: TaskLite, d: Row, path: string[], seen: Set<string>): Blocker | null {
  if (d.waived_at) return null;
  const a = ctx.tasks.get(d.after_id);
  if (!a) return leaf(self, path, 'dep_cancelled', `앞 작업 ${d.after_id}이(가) 지워짐 — 확인함에서 정해 주세요`);
  if (a.status === 'cancelled') return leaf(self, path, 'dep_cancelled', `앞 작업 ${a.id}이(가) 취소됨 — 확인함에서 정해 주세요`);
  if (a.status !== 'done') return walk(ctx, a.id, path, seen);
  if (parseJson<Row>(a.flags, {}).planned) return null;
  const spec = a.then_briefs ? parseJson<Row | null>(a.then_briefs, null) : null;
  const autoSplit = Boolean(spec?.auto);
  if (!followsChain(Boolean(d.chain), self.chain_parent, a.id, spec) || a.chain_state === 'direct' || (autoSplit && a.chain_state === 'skipped')) return null;
  const at = [...path, a.id];
  if (a.chain_state === 'pending') {
    if (!ctx.engineOn) return leaf(a, at, 'engine_off', '엔진이 꺼져 있음 — iris serve로 시작');
    return leaf(a, at, 'chain_pending', autoSplit ? '반영됨 — 나뉜 조각을 확인하는 중' : '반영됨 — 지시문을 이어 올리는 중');
  }
  if (a.chain_state === 'empty') {
    const i = ctx.inbox.get(a.id)?.[0];
    return i ? leaf(a, at, 'inbox', inboxText(i), { inbox: i }) : leaf(a, at, 'needs_user', '이어 올릴 지시문이 없어 결정 대기');
  }
  const kids = ctx.children.get(a.id) ?? [];
  const cancelled = kids.find((k) => k.status === 'cancelled');
  if (cancelled) return leaf(cancelled, [...at, cancelled.id], 'dep_cancelled', `${autoSplit ? '조각' : '묶음'} ${cancelled.id}이(가) 취소됨 — 확인함에서 정해 주세요`);
  const open = kids.filter((k) => k.status !== 'done');
  if (!open.length) return null;
  // 끝나지 않은 조각을 모두 따라가 보일 원인을 고른다(leadOf — 확인 요청이 먼저, 같으면 앞 조각): 앞 조각이 돌고 있어도 뒤 조각이 사용자 답을 기다리면 그것이 원인이다.
  return leadOf(open.map((k) => (seen.has(k.id) ? leaf(k, [...at, k.id], 'cycle', `돌고 도는 순서 — ${[...at, k.id].join(' → ')}`) : walk(ctx, k.id, at, new Set(seen)))));
}

/** 여러 앞 작업 가운데 보일 원인: 취소됨 > 사용자 몫 요청 > 그 밖의 요청 > 먼저 건 것(orderState의 lead와 같은 순서). */
function leadOf(list: Blocker[]): Blocker {
  const rank = (b: Blocker) => (b.kind === 'dep_cancelled' ? 0 : b.inbox ? 1 + OWNER_RANK[b.inbox.owner] : 9);
  return [...list].sort((a, b) => rank(a) - rank(b))[0]!;
}

function walk(ctx: BlockerContext, id: string, path0: string[], seen: Set<string>): Blocker {
  const t = ctx.tasks.get(id)!;
  const path = [...path0, id];
  if (seen.has(id)) return leaf(t, path, 'cycle', `돌고 도는 순서 — ${path.join(' → ')}`);
  seen.add(id);
  // 세워 둔 작업은 상태와 관계없이 그것이 서 있는 까닭이다(이어 가기 전까지 시작하지 않는다). 큐도 멈춰 있으면 함께 보인다.
  const pause = taskPauseInfo(t);
  if (pause) {
    const q = ctx.queue.paused ? ` · 큐도 멈춤 — ${ctx.queue.actor_label ?? '?'}${ctx.queue.reason ? ` · ${ctx.queue.reason}` : ''}` : '';
    return leaf(t, path, 'task_paused', `${pauseLine(pause)}${q} · 이어 가기: iris task resume ${t.id}`, { pause });
  }
  const pending = ctx.inbox.get(id)?.[0];
  switch (t.status) {
    case 'needs_user':
      return pending ? leaf(t, path, 'inbox', inboxText(pending), { inbox: pending }) : leaf(t, path, 'needs_user', `확인 필요 — ${t.status_reason}`);
    case 'planned':
      return pending
        ? leaf(t, path, 'planned', `예정 — 결정 필요: ${inboxText(pending)}`, { needs_decision: true, inbox: pending })
        : leaf(t, path, 'planned', '예정 — 지시서를 붙여 대기열로 넘기기를 기다림', { needs_decision: false });
    case 'waiting': {
      if (!ctx.engineOn) return leaf(t, path, 'engine_off', '엔진이 꺼져 있음 — iris serve로 시작');
      const name = ctx.accountOf.get(t.profile_id) ?? null;
      return leaf(t, path, 'account_limit', `계정 대기 — ${name ?? '기본 로그인'}${t.wait_until ? ` · ${hhmm(t.wait_until)} 이후 자동 재개` : ' · 재로그인 확인 뒤 재개'}`, { account: { name, until: t.wait_until } });
    }
    case 'running': {
      if (!ctx.engineOn) return leaf(t, path, 'engine_off', '엔진이 꺼져 있음 — iris serve로 시작(돌던 실행은 다시 켤 때 정리됨)');
      const r = ctx.runs.get(id);
      const minutes = r ? Math.max(0, Math.floor((ctx.at - r.started_at) / 60_000)) : 0;
      const steps = r?.steps ?? 0;
      const stage = r?.stage ?? t.stage;
      // 마지막 활동: 작업 · 검토 실행은 activity_at ?? started_at, 검증은 열린 조용함 항목의 since(src/core/quiet-run.ts와 같은 기준).
      const last = r && (r.stage === 'work' || r.stage === 'review') ? (r.activity_at ?? r.started_at) : t.stage === 'verify' ? (ctx.verifyQuiet.get(id) ?? null) : null;
      const quiet = quietMinutes({ last_activity: last, at: ctx.at, quiet_min: ctx.quietMin });
      return leaf(t, path, 'running', `실행 중 — ${STAGE_KO[stage] ?? stage} ${minutes}분째 · 도구 ${steps}번${quiet !== null ? ` · ${quietText(quiet)}` : ''}`, { run: { stage, minutes, steps, quiet_min: quiet } });
    }
    case 'queued': {
      if (!ctx.started.has(id)) {
        const open = (ctx.deps.get(id) ?? []).map((d) => depBlocker(ctx, t, d, path, new Set(seen))).filter((b): b is Blocker => b !== null);
        if (open.length) return leadOf(open);
      }
      return queuedLeaf(ctx, t, path);
    }
    default:
      // 끝난 작업에 닿는 길은 depBlocker가 먼저 거른다. 여기 오면 원인 없이 그 작업에서 멈춘다.
      return leaf(t, path, 'queued', `${t.status}`);
  }
}

/** 끝나지 않은 작업이 지금 무엇 때문에 진행되지 않는지(맨 끝 원인). 끝난 작업 · 없는 작업이면 null. */
export function rootBlocker(db: Db, taskId: string, ctx: BlockerContext = blockerContext(db)): Blocker | null {
  const t = ctx.tasks.get(taskId);
  if (!isOpen(t)) return null;
  try {
    return walk(ctx, taskId, [], new Set());
  } catch (e) {
    // 한 작업의 까닭을 찾다 난 오류로 iris status · 작업 목록 · 상태 API 전체가 죽지 않게: 그 작업만 "까닭을 찾지 못함"으로 둔다.
    const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    noteBlockerError(db, t!, msg);
    return leaf(t!, [taskId], 'error', `까닭을 찾지 못함(오류) — ${msg}`);
  }
}

/** 까닭 계산 오류를 사건(task.blocker_error)으로 남긴다 — 같은 작업 · 같은 오류는 한 번만(읽을 때마다 · 틱마다 쌓지 않는다). 남기지 못하면 서버 기록(stderr)에. */
function noteBlockerError(db: Db, t: TaskLite, msg: string): void {
  const message = `서 있는 까닭을 찾지 못함(오류): ${msg}`;
  try {
    if (db.get("SELECT 1 FROM events WHERE type = 'task.blocker_error' AND task_id = ? AND message = ? LIMIT 1", t.id, message)) return;
    emit(db, { type: 'task.blocker_error', actor: 'system', task_id: t.id, project_id: t.project_id, message, data: { error: msg } });
  } catch (e2) {
    console.error(`[blockers] ${t.id} ${message} (사건을 남기지 못함: ${(e2 as Error).message})`);
  }
}

/** 목록 행마다 blocker를 붙인다(끝난 작업은 null). 읽기는 blockerContext 한 번. */
export function withBlockers(db: Db, rows: Row[]): Row[] {
  if (!rows.some((r) => r.status !== 'done' && r.status !== 'cancelled')) return rows.map((r) => ({ ...r, blocker: null }));
  const ctx = blockerContext(db);
  return rows.map((r) => ({ ...r, blocker: rootBlocker(db, r.id, ctx) }));
}

export interface StalledGroup {
  blocker: Blocker;
  /** 이 원인 때문에 서 있는 작업 id들(원인이 걸린 작업 자신도 서 있으면 포함). */
  tasks: string[];
}

/** 서 있다고 보는 작업: 대기열 · 계정 대기 · 확인 필요, 그리고 결정을 기다리는 예정 작업. 실행 중인 작업은 진행 중이라 넣지 않는다 — 다만 자기 실행이 오래 조용하면(run.quiet_min) 넣는다. */
const STALLED = new Set(['queued', 'waiting', 'needs_user']);

/**
 * iris status의 "서 있는 것": 진행되지 않는 작업을 뿌리 원인별로 묶는다. 사용자 몫 요청이 원인인 묶음이 맨 위, 그다음 에이전트 몫 요청,
 * 그 밖은 서 있는 작업이 많은 순. 순서는 에이전트가 정한 것.
 */
/** 작업 하나가 아니라 큐 전체에 걸린 원인(서 있는 것 보기에서 한 묶음으로 보인다). */
export const GLOBAL_KINDS: ReadonlySet<BlockerKind> = new Set<BlockerKind>(['queue_paused', 'engine_off']);

export function stalledGroups(db: Db, ctx: BlockerContext = blockerContext(db)): StalledGroup[] {
  const groups = new Map<string, StalledGroup>();
  for (const t of ctx.tasks.values()) {
    // 세워 둔 예정 작업도 서 있는 것이다(확인 요청이 없어도 "세워 둠"이 까닭으로 보이게).
    const decide = t.status === 'planned' && (ctx.inbox.has(t.id) || Boolean(t.pause));
    if (!STALLED.has(t.status) && !decide && t.status !== 'running') continue;
    const b = rootBlocker(db, t.id, ctx);
    if (!b) continue;
    if (t.status === 'running' && (b.kind !== 'running' || b.run?.quiet_min == null)) continue;
    // 큐 멈춤 · 엔진 꺼짐은 어느 작업의 원인이 아니라 전체의 원인이다 — 작업마다 따로 묶지 않고 한 묶음으로 보인다.
    const key = GLOBAL_KINDS.has(b.kind) ? b.kind : `${b.kind}:${b.task_id}:${b.inbox?.id ?? ''}`;
    const g = groups.get(key) ?? groups.set(key, { blocker: b, tasks: [] }).get(key)!;
    g.tasks.push(t.id);
  }
  const rank = (g: StalledGroup) => (g.blocker.inbox ? OWNER_RANK[g.blocker.inbox.owner] : 3);
  return [...groups.values()].sort((a, b) => rank(a) - rank(b) || b.tasks.length - a.tasks.length || a.blocker.task_id.localeCompare(b.blocker.task_id));
}

/** 뿌리 원인 한 줄: "<원인 작업> <원인>"(길이 둘 이상이면 "← 길"). task show · 웹이 쓴다. */
export function blockerLine(b: Blocker): string {
  const via = b.path.length > 1 ? ` (길: ${b.path.join(' → ')})` : '';
  return `${b.path.length > 1 || b.kind === 'cycle' ? `${b.task_id} ` : ''}${b.text}${via}`;
}

/**
 * 목록 표(iris task list)의 사유 칸에 덧붙일 까닭: 까닭을 찾다 오류가 난 작업만 그 글을 돌려준다(다른 까닭은 순서 칸 · 상세에서 본다).
 * 원래 사유가 있으면 뒤에 잇는다. 오류가 아니면 null — 원래 사유 칸 그대로.
 */
export function blockerListCell(t: Row): string | null {
  const b = t.blocker as Blocker | null | undefined;
  if (!b || b.kind !== 'error' || t.status === 'done' || t.status === 'cancelled') return null;
  return `${b.text}${t.status_reason ? ` · ${t.status_reason}` : ''}`;
}

// ───────────────────────── 상태별 누적 시간 ─────────────────────────

export type TimeKey = 'planned' | 'start_wait' | 'work' | 'verify_wait' | 'verify' | 'review' | 'merge' | 'decision' | 'account_wait' | 'unknown';

export const TIME_LABEL: Record<TimeKey, string> = {
  planned: '예정',
  start_wait: '시작 대기',
  work: '작업',
  verify_wait: '검증 대기',
  verify: '검증',
  review: '리뷰',
  merge: '반영',
  decision: '결정 대기',
  account_wait: '계정 한도 대기',
  unknown: '기록 없음',
};
const TIME_ORDER = Object.keys(TIME_LABEL) as TimeKey[];

/** "선 시간"으로 세는 구간: 시작 대기 · 검증 대기 · 결정 대기 · 계정 한도 대기. 예정 · 기록 없음은 넣지 않는다(에이전트가 정한 것). */
export const STOOD_KEYS: TimeKey[] = ['start_wait', 'verify_wait', 'decision', 'account_wait'];

/** (상태, 단계) → 시간 칸. 끝난 상태는 null(구간을 닫는다). */
export function timeKey(status: string, stage: string): TimeKey | null {
  if (status === 'done' || status === 'cancelled') return null;
  if (status === 'planned') return 'planned';
  if (status === 'needs_user') return 'decision';
  if (status === 'waiting') return 'account_wait';
  if (stage === 'work') return status === 'running' ? 'work' : 'start_wait';
  if (stage === 'verify') return status === 'running' ? 'verify' : 'verify_wait';
  if (stage === 'review') return 'review';
  if (stage === 'merge') return 'merge';
  return 'unknown';
}

export interface TimeBucket { key: TimeKey; label: string; ms: number }

export interface Timeline {
  /** 큰 것부터. 0인 칸은 뺀다. */
  by: TimeBucket[];
  total_ms: number;
  /** 끝나지 않아 지금까지로 센 것인가. */
  open: boolean;
  /** "작업 30분 · 리뷰 25분 · … (모두 1시간 40분)" */
  text: string;
}

interface StatusEv { ts: number; type: string; data: Row }
interface TaskTimeRow { created_at: number; status: string; stage: string; finished_at: number | null }

/** 사건 기록(이 작업의 task.created · task.status, id 순)에서 칸별 시간을 낸다. 순수 함수. */
export function timelineFrom(t: TaskTimeRow, events: StatusEv[], at = now()): Timeline {
  const acc = new Map<TimeKey, number>();
  const add = (k: TimeKey, from: number, to: number) => {
    if (to > from) acc.set(k, (acc.get(k) ?? 0) + (to - from));
  };
  const created = events.find((e) => e.type === 'task.created');
  // cur: 지금 아는 상태의 칸(null이면 모름), since: 그 칸이 시작된 시각.
  let cur: { key: TimeKey | null; status: string | null; since: number } = created
    ? { key: created.data.planned ? 'planned' : 'start_wait', status: created.data.planned ? 'planned' : 'queued', since: created.ts }
    : { key: null, status: null, since: t.created_at };
  // closed: 사건 기록으로 보아 지금 닫힌(완료 · 취소) 상태인가. 닫혀 있던 사이는 어느 칸에도 세지 않고,
  // 다시 열리면(취소 뒤 다시 시도 등) 그때부터 다시 센다 — 첫 닫힘에서 끊지 않는다.
  let closed = false;
  for (const e of events) {
    if (e.type !== 'task.status') continue;
    const from = e.data.from as Row | undefined;
    const to = e.data.to as Row | undefined;
    if (!to) continue;
    if (!closed) {
      const fromKey = from ? timeKey(from.status, from.stage) : undefined;
      // 앞에서 안 칸과 이 전이의 출발 칸이 같을 때만 그 구간을 그 칸으로 센다. 다르면 사이에 빠진 기록이 있다.
      add(cur.key !== null && fromKey === cur.key ? cur.key : 'unknown', cur.since, e.ts);
    }
    const k = timeKey(to.status, to.stage);
    cur = { key: k, status: to.status, since: e.ts };
    closed = k === null;
  }
  const finished = t.status === 'done' || t.status === 'cancelled';
  const end = finished ? t.finished_at ?? cur.since : at;
  if (!closed) {
    // 마지막으로 안 칸이 지금(또는 끝난) 상태와 맞으면 끝까지 그 칸, 아니면 기록 없음.
    const nowKey = timeKey(t.status, t.stage);
    add(!finished && cur.key !== null && cur.key === nowKey ? cur.key : 'unknown', cur.since, end);
  } else if (!finished) {
    // 기록은 닫힘에서 끝났는데 작업은 열려 있다 — 다시 열린 전이 기록이 빠졌다.
    add('unknown', cur.since, end);
  }
  return timelineOf(acc, !finished);
}

function timelineOf(acc: Map<TimeKey, number>, open: boolean): Timeline {
  const by = TIME_ORDER.filter((k) => (acc.get(k) ?? 0) > 0).map((k) => ({ key: k, label: TIME_LABEL[k], ms: acc.get(k)! })).sort((a, b) => b.ms - a.ms);
  const total = by.reduce((s, b) => s + b.ms, 0);
  const text = by.length ? `${by.map((b) => `${b.label} ${fmtDuration(b.ms)}`).join(' · ')} (모두 ${fmtDuration(total)}${open ? ', 지금까지' : ''})` : '기록 없음';
  return { by, total_ms: total, open, text };
}

/** 걸린 시간을 짧게: 1분 미만 · N분 · N시간 M분 · N일 M시간. */
export function fmtDuration(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return '1분 미만';
  if (m < 60) return `${m}분`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}시간${m % 60 ? ` ${m % 60}분` : ''}`;
  return `${Math.floor(h / 24)}일${h % 24 ? ` ${h % 24}시간` : ''}`;
}

const TIME_EVENTS = "type IN ('task.created','task.status')";

/** 작업 하나의 상태별 누적 시간(사건 색인 events_task를 탄다). */
export function taskTimeline(db: Db, taskId: string, at = now()): Timeline {
  const t = db.get<TaskTimeRow>('SELECT created_at, status, stage, finished_at FROM tasks WHERE id = ?', taskId);
  if (!t) return timelineOf(new Map(), false);
  const evs = db.all(`SELECT ts, type, data FROM events WHERE task_id = ? AND ${TIME_EVENTS} ORDER BY id`, taskId).map((e) => ({ ts: e.ts, type: e.type, data: parseJson<Row>(e.data, {}) }));
  return timelineFrom(t, evs, at);
}

export interface TimesReport {
  since: number;
  until: number;
  project_id: string | null;
  /** 그 기간에 끝난(완료 · 취소) 작업 수. */
  tasks: number;
  done: number;
  cancelled: number;
  total_ms: number;
  /** 칸별 합계와 전체에 대한 비율(0~1), 큰 것부터. */
  by: (TimeBucket & { ratio: number })[];
  /** 선 시간(STOOD_KEYS의 합)이 가장 긴 작업 다섯. */
  longest: { id: string; title: string; status: string; stood_ms: number; total_ms: number; top: TimeBucket | null }[];
}

/** 가장 오래 선 작업을 몇 개 보일지. 에이전트가 정한 값. */
export const TIMES_LONGEST = 5;
/** 사건 조회를 작업 몇 개씩 묶어 할지(IN 목록 길이). */
const TIMES_CHUNK = 500;

/** iris task times: 기간(끝난 시각 기준) 안에 끝난 작업들의 상태별 합계 · 비율과 가장 오래 선 작업. */
export function taskTimes(db: Db, o: { since: number; project_id?: string | null; now?: number }): TimesReport {
  const until = o.now ?? now();
  const rows = db.all<Row>(
    `SELECT id, title, created_at, status, stage, finished_at FROM tasks WHERE status IN ('done','cancelled') AND finished_at >= ? ${o.project_id ? 'AND project_id = ?' : ''} ORDER BY finished_at`,
    ...(o.project_id ? [o.since, o.project_id] : [o.since]),
  );
  const evs = new Map<string, StatusEv[]>();
  for (let i = 0; i < rows.length; i += TIMES_CHUNK) {
    const ids = rows.slice(i, i + TIMES_CHUNK).map((r) => r.id);
    for (const e of db.all(`SELECT task_id, ts, type, data FROM events WHERE task_id IN (${ids.map(() => '?').join(',')}) AND ${TIME_EVENTS} ORDER BY id`, ...ids)) {
      (evs.get(e.task_id) ?? evs.set(e.task_id, []).get(e.task_id)!).push({ ts: e.ts, type: e.type, data: parseJson<Row>(e.data, {}) });
    }
  }
  const acc = new Map<TimeKey, number>();
  const per = rows.map((r) => {
    const tl = timelineFrom(r as TaskTimeRow, evs.get(r.id) ?? [], until);
    for (const b of tl.by) acc.set(b.key, (acc.get(b.key) ?? 0) + b.ms);
    const stood = tl.by.filter((b) => STOOD_KEYS.includes(b.key)).reduce((s, b) => s + b.ms, 0);
    return { id: r.id, title: r.title, status: r.status, stood_ms: stood, total_ms: tl.total_ms, top: tl.by[0] ?? null };
  });
  const sum = timelineOf(acc, false);
  return {
    since: o.since, until, project_id: o.project_id ?? null,
    tasks: rows.length, done: rows.filter((r) => r.status === 'done').length, cancelled: rows.filter((r) => r.status === 'cancelled').length,
    total_ms: sum.total_ms,
    by: sum.by.map((b) => ({ ...b, ratio: sum.total_ms ? b.ms / sum.total_ms : 0 })),
    longest: per.filter((p) => p.stood_ms > 0).sort((a, b) => b.stood_ms - a.stood_ms).slice(0, TIMES_LONGEST),
  };
}
