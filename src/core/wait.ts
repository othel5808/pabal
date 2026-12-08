// iris wait(개선 후보 5 — A): 큐 상태가 바뀔 때까지 기다리는 명령의 판정. CLI(src/cli/main.ts waitCmd)는 DB를 주기적으로 읽어 여기에 넘기기만 한다.
// 서버 없이도 돈다(CLI가 DB를 직접 읽는 기존 방식). 판정 함수(waitReason)는 두 상태 사진(시작 때 · 지금)만 보고 정하는 순수 함수다 — 시험은 여기에 건다.
//
// 조건(어느 하나라도 참이면 끝난다):
//   inbox  — 범위 안 작업에 묶인 대기 중 확인 요청이 있다(대화에서 나온 요청 — task_id가 없는 것 — 과 알림은 세지 않는다).
//   idle   — 범위 안에 대기열 · 실행 중 · 계정 대기 작업이 없다(예정 · 확인 필요는 "돌 것이 남음"으로 치지 않는다).
//            세워 둔 작업(src/core/task-pause.ts)은 돌지 않으니 세지 않는다.
//            큐가 멈춰 있고 범위 안에 실행 중인 것이 없으면 대기열이 남아 있어도 끝난다(사유 paused — 멈춘 동안은 진행되지 않는다).
//   done   — --task로 준 작업이 모두 끝났다(완료 또는 취소. 나뉜 · 이어 올린 작업은 묶음까지 — --after와 같은 판정, order.ts chainView).
//   change — 범위 안 작업의 상태 · 단계 · 세움 여부가 시작한 때와 달라졌다(범위에 새로 든 작업 · 빠진 작업 포함).
// 계정 한도 대기(waiting)는 끝나는 조건이 아니다(Iris가 스스로 이어 간다) — CLI가 들어갈 때 한 줄 알린다(waitingEntered).
import type { Db, Row } from './db.ts';
import { IrisError } from './util.ts';
import { resolveRef } from './config.ts';
import { chainProgress, chainView } from './order.ts';
import { inboxOwnerIn } from './inbox-owner.ts';
import { isQueuePaused } from './queue-pause.ts';

export const WAIT_CONDS = ['inbox', 'idle', 'done', 'change'] as const;
export type WaitCond = (typeof WAIT_CONDS)[number];
/** --until을 주지 않았을 때. */
export const WAIT_DEFAULT: readonly WaitCond[] = ['inbox', 'idle'];
/** DB를 다시 읽는 간격(ms). 지시서를 쓴 에이전트가 정한 값(2초). */
export const WAIT_POLL_MS = 2000;
/** --timeout이 지나 끝날 때의 종료 코드(timeout(1)과 같은 124). */
export const WAIT_TIMEOUT_EXIT = 124;

export type WaitReason = 'inbox' | 'idle' | 'paused' | 'done' | 'change';
export const WAIT_REASON_KO: Record<WaitReason, string> = {
  inbox: '작업에 묶인 확인 요청이 들어옴',
  idle: '돌 작업이 없음(대기열 · 실행 중 · 계정 대기 0)',
  paused: '큐가 멈춰 있고 돌고 있는 실행이 없음 — 재개해야 진행됨',
  done: '기다리던 작업이 모두 끝남',
  change: '작업의 상태 · 단계가 바뀜',
};

/** 진행 중으로 치는 상태(idle 판정). 완료됐지만 이어 올릴 묶음이 남은 작업(chain_state pending)도 센다 — 엔진이 곧 조각을 올린다. */
const ACTIVE = new Set(['queued', 'running', 'waiting']);

export interface WaitScope {
  /** --task로 준 작업 id(없으면 빈 배열). 범위는 이것들과 이어 올린 조각. */
  tasks: string[];
  /** --project로 준 프로젝트 id(없으면 null). */
  project: string | null;
}

export interface WaitTask {
  id: string;
  title: string;
  status: string;
  stage: string;
  project: string;
  status_reason: string;
  wait_until: number | null;
  chain_state: string | null;
  /** 세워 둔 작업인가(src/core/task-pause.ts). 옛 사진(칸 없음)은 아님으로 본다. */
  paused?: boolean;
}

export interface WaitInbox {
  id: string;
  kind: string;
  title: string;
  task_id: string;
  owner: string;
}

export interface WaitSnapshot {
  /** 범위 안의 열린 작업(끝나지 않은 것 · 묶음이 남은 것)과 --task로 준 작업. */
  tasks: WaitTask[];
  /** 범위 안 작업에 묶인 대기 중 확인 요청(알림 제외). */
  inbox: WaitInbox[];
  /** 큐가 멈춰 있는가(src/core/queue-pause.ts). */
  paused: boolean;
  /** --task로 준 작업이 모두 끝났는가. --task가 없으면 null. */
  done: boolean | null;
}

/** --until 글을 조건 목록으로. 비우면 기본(inbox,idle). 모르는 조건은 bad_args. */
export function parseWaitUntil(v: string | undefined): WaitCond[] {
  if (v === undefined) return [...WAIT_DEFAULT];
  const parts = v.split(',').map((x) => x.trim()).filter(Boolean);
  if (!parts.length) throw new IrisError('bad_args', `--until 에 조건을 주세요(쉼표로 여럿): ${WAIT_CONDS.join(', ')}`);
  for (const p of parts) if (!(WAIT_CONDS as readonly string[]).includes(p)) throw new IrisError('bad_args', `--until 에 모르는 조건: ${p}. 쓸 수 있는 것: ${WAIT_CONDS.join(', ')}`);
  return [...new Set(parts)] as WaitCond[];
}

/** 범위를 확인한다: 작업 · 프로젝트가 있는지, done이면 --task가 있는지. */
export function resolveWaitScope(db: Db, o: { tasks?: string[]; project?: string; conds: WaitCond[] }): WaitScope {
  const tasks = [...new Set((o.tasks ?? []).flatMap((x) => x.split(',')).map((x) => x.trim()).filter(Boolean))];
  for (const id of tasks) if (!db.get('SELECT 1 FROM tasks WHERE id = ?', id)) throw new IrisError('not_found', `작업을 찾을 수 없습니다: ${id}`, 404);
  const project = o.project ? String(resolveRef(db, 'projects', o.project, '프로젝트').id) : null;
  if (o.conds.includes('done') && !tasks.length) throw new IrisError('bad_args', '--until done 은 --task <id> 와 함께 씁니다(어느 작업이 끝나기를 기다릴지).');
  return { tasks, project };
}

/** --task 작업과 그것이 이어 올린 조각(조각이 또 나뉘었으면 그 아래까지). */
function expandTasks(db: Db, ids: string[]): string[] {
  const seen = new Set<string>();
  const stack = [...ids];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const c of db.all('SELECT id FROM tasks WHERE chain_parent = ?', id)) stack.push(c.id);
  }
  return [...seen];
}

/** 작업이 끝났는가(완료 또는 취소). 나뉜 · 이어 올린 작업은 --after와 같은 판정으로 묶음까지 보고, 묶음의 조각이 모두 완료 · 취소면 끝난 것이다. */
export function taskSettled(db: Db, id: string): boolean {
  const t = db.get('SELECT status FROM tasks WHERE id = ?', id);
  if (!t) return true;
  // 취소된 작업도 이어 올린 조각이 남아 돌고 있으면 아직 끝난 것이 아니다(조각이 없으면 total 0 → 끝남).
  if (t.status === 'cancelled') {
    const c = chainProgress(db, id);
    return c.done + c.cancelled === c.total;
  }
  if (t.status !== 'done') return false;
  const v = chainView(db, id);
  if (v.state === 'done' || v.state === 'waived') return true;
  // 묶음 조각 중 취소된 것이 있으면 --after는 "취소됨"으로 보지만, 기다리기에는 나머지 조각이 다 끝나야 끝난 것이다.
  if (v.chain_total == null) return false;
  const p = chainProgress(db, id);
  return p.done + p.cancelled === p.total;
}

/** 지금 상태 사진. */
export function waitSnapshot(db: Db, scope: WaitScope): WaitSnapshot {
  const ids = scope.tasks.length ? expandTasks(db, scope.tasks) : null;
  const where: string[] = [];
  const params: unknown[] = [];
  if (ids) {
    where.push(`t.id IN (${ids.map(() => '?').join(', ')})`);
    params.push(...ids);
  }
  if (scope.project) {
    where.push('t.project_id = ?');
    params.push(scope.project);
  }
  const scoped = where.length ? `AND ${where.join(' AND ')}` : '';
  const given = new Set(scope.tasks);
  const rows = db.all(
    `SELECT t.id, t.title, t.status, t.stage, t.status_reason, t.wait_until, t.chain_state, t.pause, p.name AS project
       FROM tasks t JOIN projects p ON p.id = t.project_id
      WHERE (t.status NOT IN ('done','cancelled') OR (t.status = 'done' AND t.chain_state = 'pending')${given.size ? ` OR t.id IN (${[...given].map(() => '?').join(', ')})` : ''}) ${scoped}
      ORDER BY t.created_at`,
    ...given, ...params,
  );
  const tasks: WaitTask[] = rows.map((r: Row) => ({ id: r.id, title: r.title, status: r.status, stage: r.stage, project: r.project, status_reason: r.status_reason ?? '', wait_until: r.wait_until ?? null, chain_state: r.chain_state ?? null, paused: r.pause != null }));
  const inbox: WaitInbox[] = db
    .all(
      `SELECT i.id, i.kind, i.title, i.task_id FROM inbox i JOIN tasks t ON t.id = i.task_id
        WHERE i.status = 'pending' AND i.task_id IS NOT NULL ${scoped} ORDER BY i.created_at`,
      ...params,
    )
    .map((i: Row) => ({ id: i.id, kind: i.kind, title: i.title, task_id: i.task_id, owner: inboxOwnerIn(db, i as Pick<Row, 'kind' | 'title'>).owner }))
    .filter((i) => i.owner !== 'notice');
  return { tasks, inbox, paused: isQueuePaused(db), done: scope.tasks.length ? scope.tasks.every((id) => taskSettled(db, id)) : null };
}

const sig = (s: WaitSnapshot): Map<string, string> => new Map(s.tasks.map((t) => [t.id, `${t.status}/${t.stage}${t.paused ? '/paused' : ''}`]));

/** 상태 · 단계가 바뀐 작업이 있는가(범위에 새로 든 것 · 빠진 것 포함). */
function changed(start: WaitSnapshot, cur: WaitSnapshot): boolean {
  const a = sig(start);
  const b = sig(cur);
  if (a.size !== b.size) return true;
  for (const [id, v] of a) if (b.get(id) !== v) return true;
  return false;
}

/** 진행 중인 작업(세워 두지 않은 대기열 · 실행 중 · 계정 대기, 이어 올릴 묶음이 남은 완료). */
const isActive = (t: WaitTask): boolean => (ACTIVE.has(t.status) && !t.paused) || (t.status === 'done' && t.chain_state === 'pending');

/**
 * 끝낼 사유. 아직이면 null. 순서: inbox → done → idle(paused) → change.
 * start는 명령을 시작한 때의 사진(change 판정), cur는 지금 사진.
 */
export function waitReason(start: WaitSnapshot, cur: WaitSnapshot, conds: readonly WaitCond[]): WaitReason | null {
  if (conds.includes('inbox') && cur.inbox.length) return 'inbox';
  if (conds.includes('done') && cur.done === true) return 'done';
  if (conds.includes('idle')) {
    if (!cur.tasks.some(isActive)) return 'idle';
    if (cur.paused && !cur.tasks.some((t) => t.status === 'running')) return 'paused';
  }
  if (conds.includes('change') && changed(start, cur)) return 'change';
  return null;
}

/** 지난 사진 뒤에 계정 한도 대기에 새로 든 작업(CLI가 stderr에 한 줄 알린다). */
export function waitingEntered(prev: WaitSnapshot, cur: WaitSnapshot): WaitTask[] {
  const was = new Set(prev.tasks.filter((t) => t.status === 'waiting').map((t) => t.id));
  return cur.tasks.filter((t) => t.status === 'waiting' && !was.has(t.id));
}

/** 엔진이 꺼져 있을 때 경고할 조건인가: 조건이 idle · done · change뿐이면(확인 요청은 엔진 없이도 사람이 · CLI가 만들 수 있다). */
export function needsEngine(conds: readonly WaitCond[]): boolean {
  return !conds.includes('inbox');
}
