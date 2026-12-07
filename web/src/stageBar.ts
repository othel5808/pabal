// 작업의 네 칸 단계 막대(작업 · 검증 · 리뷰 · 반영) 값. JSX 없는 순수 모듈이라 Node 시험이 직접 부른다(test/stage-bar.test.ts).
// 그리는 것은 ui.tsx의 StageBar다. 화살표 글("작업 → 검증 …") 대신 이 막대와 지금 단계 이름으로 보인다(docs/ui-rules.md).
import {TASK_STAGE, TASK_STATUS, hasPendingDecision} from './plannedTasks.ts';

export const STAGE_ORDER = ['work', 'verify', 'review', 'merge'] as const;

/** 칸 하나의 상태: 끝남 · 지금 · 아직. */
export type StageCell = 'done' | 'current' | 'todo';
/** 지금 칸의 색: 진행(초록) · 내 차례(주황) · 멈춤(붉은색) · 기다림(흐린 색). */
export type StageTone = 'good' | 'warn' | 'bad' | 'neutral';

export interface StageBarView {
  cells: StageCell[];
  tone: StageTone;
  /** 막대 옆에 쓰는 지금 단계 이름(완료 · 예정이면 상태 이름). */
  label: string;
  /** 칸마다의 단계 이름(작업 · 검증 · 리뷰 · 반영). */
  names: string[];
}

type Task = Record<string, any>;

export function stageBar(task: Task): StageBarView {
  const names = STAGE_ORDER.map(s => TASK_STAGE[s]);
  const status = String(task.status ?? '');
  const statusLabel = TASK_STATUS[status]?.label ?? status;
  if (status === 'done') return {cells: STAGE_ORDER.map(() => 'done'), tone: 'good', label: statusLabel, names};
  if (status === 'planned') return {cells: STAGE_ORDER.map(() => 'todo'), tone: 'neutral', label: statusLabel, names};
  const at = STAGE_ORDER.indexOf(task.stage);
  const stageLabel = TASK_STAGE[task.stage] ?? String(task.stage ?? '');
  if (at < 0) return {cells: STAGE_ORDER.map(() => 'todo'), tone: 'neutral', label: stageLabel, names};
  const cells = STAGE_ORDER.map((_, i): StageCell => (i < at ? 'done' : i === at ? 'current' : 'todo'));
  if (status === 'cancelled') return {cells, tone: 'bad', label: `${statusLabel} · ${stageLabel}`, names};
  const tone: StageTone = status === 'needs_user' || hasPendingDecision(task) ? 'warn' : status === 'running' ? 'good' : 'neutral';
  return {cells, tone, label: stageLabel, names};
}
