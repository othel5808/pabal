// 작업 상태 표기와 큐 화면의 "예정" · "결정 필요" 묶음. JSX 없는 순수 모듈이라 Node 시험이 직접 부른다(test/planned-web.test.ts).
// 예정(planned) = 제목만 먼저 올려 둔 작업. 엔진은 돌리지 않고, 지시서가 붙으면(POST /api/tasks/:id/ready) 대기열로 넘어간다.
import {actorView} from './actors.ts';

export type BadgeVariant = 'neutral' | 'info' | 'success' | 'warning' | 'error' | 'purple';
type Task = Record<string, any>;

/** 작업 상태의 한국어 글과 배지 색(ui.tsx STATUS가 이것을 쓴다). */
export const TASK_STATUS: Record<string, {label: string; variant: BadgeVariant}> = {
  planned: {label: '예정', variant: 'neutral'},
  queued: {label: '대기열', variant: 'neutral'},
  running: {label: '실행 중', variant: 'info'},
  waiting: {label: '계정 대기', variant: 'warning'},
  needs_user: {label: '확인 필요', variant: 'purple'},
  done: {label: '완료', variant: 'success'},
  cancelled: {label: '취소', variant: 'neutral'},
};

export const TASK_STAGE: Record<string, string> = {work: '작업', verify: '검증', review: '리뷰', merge: '반영'};

/** 작업에 답을 기다리는 확인 요청이 있는가(목록의 pending_inbox, 또는 상세의 inbox 배열). */
export function hasPendingDecision(task: Task): boolean {
  return Number(task.pending_inbox) > 0 || (Array.isArray(task.inbox) && task.inbox.some((i: Task) => i?.status === 'pending'));
}

/** 상태 배지의 글과 색. 예정은 단계를 붙이지 않고, 답을 기다리는 결정이 있으면 "결정 필요". */
export function taskStatusView(task: Task): {label: string; variant: BadgeVariant} {
  if (task.status === 'planned') return hasPendingDecision(task) ? {label: '결정 필요', variant: 'purple'} : {label: '예정', variant: 'neutral'};
  const s = TASK_STATUS[task.status] ?? {label: String(task.status), variant: 'neutral' as const};
  const open = task.status !== 'done' && task.status !== 'cancelled';
  return {label: open ? `${s.label} · ${TASK_STAGE[task.stage] ?? task.stage}` : s.label, variant: s.variant};
}

/** 큐 목록을 대기열 · 진행 중(active)과 예정(planned)으로 나눈다. 예정 안에서는 결정 필요가 앞, 나머지는 원래 순서. */
export function splitQueueTasks<T extends Task>(tasks: T[]): {active: T[]; planned: T[]} {
  const active: T[] = [];
  const decide: T[] = [];
  const rest: T[] = [];
  for (const t of tasks) {
    if (t.status !== 'planned') active.push(t);
    else if (hasPendingDecision(t)) decide.push(t);
    else rest.push(t);
  }
  return {active, planned: [...decide, ...rest]};
}

/** 예정 행의 둘째 줄: 메모가 있으면 메모, 없으면 상태 사유. */
export function plannedSummaryLine(task: Task): string {
  return task.plan_note || task.status_reason || '지시서 대기';
}

/** 작업 화면 머리 설명 한 줄. */
export function queueSummaryText(summary: Task): string {
  const c = (summary?.tasks ?? {}) as Record<string, number>;
  const n = (k: string) => Number(c[k] ?? 0);
  const decide = Number(summary?.planned_needs_decision ?? 0);
  return [
    `실행 ${n('running')}`,
    `대기열 ${n('queued')}`,
    `예정 ${n('planned')}${decide > 0 ? `(결정 필요 ${decide})` : ''}`,
    `계정 대기 ${n('waiting')}`,
    `확인 필요 ${n('needs_user')}`,
    `완료 ${n('done')}`,
  ].join(' · ');
}

/** 에이전트(CLI로 Iris를 부리는 AI)가 올린 작업인가. */
export function isAgentCreated(task: Task): boolean {
  return actorView(task.created_by)?.resolver === 'agent';
}

/** 새 작업 대화상자의 머리 설명. 예정으로 올리면 엔진이 실행하지 않는다. */
export function newTaskSubtitle(planned: boolean): string {
  return planned
    ? '예정으로 올리면 엔진은 실행하지 않습니다. 지시서를 붙여 대기열로 넘기면 작업 → 검증 → 리뷰 → 반영 순서로 진행합니다.'
    : '큐에 넣으면 엔진이 작업 → 검증 → 리뷰 → 반영 순서로 진행합니다.';
}

/** 시도 · 리뷰 회차 같은 큐 실행용 수를 보일까. 예정 작업은 아직 실행되지 않으므로 감춘다(서랍 개요 · 확인 요청의 출처). */
export function showsRunCounts(task: Task): boolean {
  return task.status !== 'planned';
}

/** 서랍의 "추가 지시" 칸: 보일지, 새로 남길 수 있는지, 설명 글. 예정에서는 이미 남긴 지시가 있을 때만 목록을 보인다. */
export function commentBlockView(task: Task): {show: boolean; canAdd: boolean; hint: string} {
  const hasComments = Array.isArray(task.comments) && task.comments.length > 0;
  if (task.status === 'planned') {
    return hasComments
      ? {show: true, canAdd: false, hint: '예정 작업에는 추가 지시를 남기지 않습니다. 이미 남긴 지시는 지시서를 붙여 대기열로 넘긴 뒤 첫 작업 실행 때 전달됩니다.'}
      : {show: false, canAdd: false, hint: ''};
  }
  if (task.status === 'done' || task.status === 'cancelled') return {show: true, canAdd: false, hint: '끝난 작업에는 지시를 더할 수 없습니다. 새 작업을 만드세요.'};
  return {show: true, canAdd: true, hint: '남기면 다음 작업 실행 때 작업자에게 전달됩니다.'};
}

/**
 * 진행 중 줄의 "걸린 시간" 기준 시각: 지금 도는 실행(runs의 status = running) 가운데 가장 늦게 시작한 것의 시작 시각.
 * 도는 실행이 없고 검증 단계에서 돌고 있으면(검증은 시스템이 직접 돌려 실행 기록이 없다) 사건 기록에서 마지막 상태 바뀜이
 * 검증 실행 시작(→ running/verify)인 그 시각. verify_since는 검증 대기열에 들어온 시각이라 기다린 시간이 섞여 쓰지 않는다.
 * 그 밖(모름)은 null — 잘못된 시간을 보이지 않는다.
 */
export function runStartedAt(task: Task, runs: Task[] | undefined, events: Task[] | undefined): number | null {
  const started = (runs ?? []).filter(r => r?.status === 'running' && typeof r.started_at === 'number').map(r => r.started_at as number);
  if (started.length) return Math.max(...started);
  if (task.stage !== 'verify' || task.status !== 'running') return null;
  const last = (events ?? []).filter(e => e?.type === 'task.status').at(-1);
  const to = last?.data?.to;
  return to?.status === 'running' && to?.stage === 'verify' && typeof last?.ts === 'number' ? last.ts : null;
}
