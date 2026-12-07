// 대화 화면 오른쪽 칸의 "진행" 탭(대화 파일 탐색기 5 · 3단계)의 순수 로직. 화면(components/RunTab.tsx · SidePanel.tsx)과 시험(test/web-run-tab.test.ts)이 같이 쓴다.
// 새 값을 만들지 않고 이미 있는 API의 응답을 줄로 옮기기만 한다:
//   창 사용 GET …/context · 하위 에이전트 · 백그라운드 명령 GET …/agents · 지속 목표 GET …/goal · 되돌리기 스냅숏 GET …/checkpoints.
// 지금 시각이 필요한 곳은 인자(at)로 받는다.
import {warnStage} from '../../src/core/context-usage.ts';
import type {SessionAgentItem} from '../../src/core/agents-view.ts';
import type {ContextResponse} from './chatContext.ts';
import type {GoalResponse} from './chatGoal.ts';
import type {CheckpointList} from './chatRollback.ts';
import type {SideTab, TabCount} from './sidePanel.ts';

/** GET /api/sessions/:id/agents — 화면이 쓰는 모양(items는 코어 SessionAgentItem). */
export interface RunAgentsResponse {
  items: SessionAgentItem[];
  lines: string[];
}

const fmtNum = (n: number): string => Math.round(n).toLocaleString('en-US');
const fmtK = (n: number): string => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n)));

/** 걸린 시간을 짧게(초 · 분 · 시간 분). */
export function elapsedText(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000);
  if (s < 60) return `${s}초`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}분`;
  return `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ''}`;
}

// ───────── 창 사용 ─────────

export type BarTone = 'accent' | 'warning' | 'error';
export interface ContextView {
  /** 막대에 쓸 창 대비 퍼센트(0 ~ 100). 모르면 null(막대 없음). */
  percent: number | null;
  tone: BarTone;
  headline: string;
  /** 큰 항목 몇 줄(범주별 어림 — native 대화만). */
  parts: {label: string; text: string}[];
}

/** 큰 항목은 이만큼만. */
export const CONTEXT_PARTS_SHOWN = 3;

export function contextView(res: ContextResponse | null | undefined): ContextView {
  const u = res?.context;
  if (!u) return {percent: null, tone: 'accent', headline: '창 사용 정보가 없습니다.', parts: []};
  const parts = [...u.parts]
    .filter(p => p.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, CONTEXT_PARTS_SHOWN)
    .map(p => ({label: p.label, text: `~${fmtK(p.tokens)}`}));
  if (!u.known || u.used == null || u.percent == null) {
    return {percent: null, tone: 'accent', headline: `창 사용량: 알 수 없음 — ${u.source} 실행기가 알려 주지 않습니다.`, parts};
  }
  const stage = warnStage(u.used, u.compactAt);
  const tone: BarTone = stage >= 85 ? 'error' : stage >= 60 ? 'warning' : 'accent';
  return {
    percent: Math.min(100, Math.max(0, u.percent)),
    tone,
    headline: `${Math.round(u.percent * 10) / 10}% — 창 ${fmtNum(u.window)}토큰 중 ${fmtNum(u.used)}`,
    parts,
  };
}

// ───────── 하위 에이전트 · 백그라운드 명령 ─────────

/** 탭 안의 묶음: 하위 에이전트(하위 · 검토 대화) · 백그라운드 명령 · 그 밖(큐 작업 · 예약 · 제안). */
export type AgentGroup = 'agents' | 'procs' | 'other';
export const AGENT_GROUPS: {id: AgentGroup; label: string}[] = [
  {id: 'agents', label: '하위 에이전트'},
  {id: 'procs', label: '백그라운드 명령'},
  {id: 'other', label: '작업 · 예약'},
];

export interface AgentRow {
  key: string;
  group: AgentGroup;
  title: string;
  status: string;
  /** "4분째"(도는 중) · "2분 걸림"(끝남). 시작 시각을 모르면 null. */
  elapsed: string | null;
  /** 지금 돌고 있는가(탭의 수로 센다). */
  active: boolean;
}

const groupOf = (i: SessionAgentItem): AgentGroup => (i.kind === 'sub' || i.kind === 'review' ? 'agents' : i.kind === 'proc' ? 'procs' : 'other');

// 상태 말은 코어(src/core/agents-view.ts agentStatusKo · src/core/tasks.ts TASK_STATUS_KO)와 같다 — 그 모듈들은 Node 모듈을 들여 화면이 가져오지 못한다.
const SESSION_STATUS: Record<string, string> = {idle: '끝남', running: '도는 중', waiting_approval: '승인 기다림', waiting_account: '계정 기다림', error: '실패', stalled: '진전 없음으로 멈춤', timed_out: '시간 상한으로 멈춤'};
const TASK_STATUS: Record<string, string> = {planned: '예정', queued: '대기열', running: '실행 중', waiting: '대기(계정)', needs_user: '확인 필요', done: '완료', cancelled: '취소', deleted: '지워짐'};
const SCHEDULE_STATUS: Record<string, string> = {enabled: '켜짐', disabled: '꺼짐', deleted: '지워짐'};

function statusText(i: SessionAgentItem): string {
  switch (i.kind) {
    case 'sub':
    case 'review':
      return SESSION_STATUS[i.status] ?? i.status;
    case 'task':
      return TASK_STATUS[i.status] ?? i.status;
    case 'schedule':
      return SCHEDULE_STATUS[i.status] ?? i.status;
    case 'task_proposal':
    case 'schedule_proposal':
      return i.status === 'pending' ? '제안 — 승인 기다림' : '거절됨';
    case 'proc':
      return i.status === 'running' ? '도는 중' : i.status;
  }
}

/** 돌고 있는 것: 도는 · 승인이나 계정을 기다리는 하위 대화, 실행 중인 큐 작업, 도는 백그라운드 명령. */
function isActive(i: SessionAgentItem): boolean {
  if (i.kind === 'sub' || i.kind === 'review') return i.status === 'running' || i.status === 'waiting_approval' || i.status === 'waiting_account';
  if (i.kind === 'task' || i.kind === 'proc') return i.status === 'running';
  return false;
}

export function agentRows(res: RunAgentsResponse | null | undefined, at: number): AgentRow[] {
  return (res?.items ?? []).map(i => {
    const active = isActive(i);
    const end = active ? at : i.lastActivityAt;
    const elapsed = i.startedAt != null && end != null ? `${elapsedText(end - i.startedAt)}${active ? '째' : ' 걸림'}` : null;
    return {key: `${i.kind}:${i.id}`, group: groupOf(i), title: i.title.replace(/\s+/g, ' ').trim() || '(제목 없음)', status: statusText(i), elapsed, active};
  });
}

/** 진행 탭에 붙일 수: 돌고 있는 것의 수(0이면 탭에 붙지 않는다). */
export function runCount(res: RunAgentsResponse | null | undefined): TabCount {
  return {count: (res?.items ?? []).filter(isActive).length, more: false};
}

/**
 * 진행 탭을 연 횟수: 다른 탭에서 진행 탭으로 올 때만 하나 는다. 칸이 읽는 /agents의 다시 읽기 열쇠에 넣어,
 * 대화가 쉬는 동안 다른 탭에 있다가 진행 탭을 열어도 목록과 수를 새로 읽게 한다.
 */
export function runOpens(opens: number, prev: SideTab, next: SideTab): number {
  return next === 'run' && prev !== 'run' ? opens + 1 : opens;
}

// ───────── 지속 목표 ─────────

export interface RunGoalView {
  text: string;
  /** 짧은 상태(표시 배지) */
  state: '켜짐' | '멈춤';
  /** 상태의 자세한 한 줄 */
  detail: string;
  tone: 'info' | 'success' | 'warning';
}

/** 세워져 있으면(켜짐 · 멈춤) 한 줄. 없거나 꺼졌으면 null. */
export function goalView(res: GoalResponse | null | undefined): RunGoalView | null {
  const g = res?.goal;
  if (!g || g.status === 'off') return null;
  const text = g.text.replace(/\s+/g, ' ').trim();
  if (g.status === 'on') return {text, state: '켜짐', detail: `자동 이어 가기 ${g.used} / ${g.max}번`, tone: 'info'};
  return {text, state: '멈춤', detail: g.stop_reason ?? '까닭 없음', tone: g.stop_code === 'done' ? 'success' : 'warning'};
}

// ───────── 되돌리기 스냅숏 ─────────

export interface RunCheckpointView {
  count: number;
  latest: {n: number; ts: number; text: string} | null;
  /** 없을 때의 한 줄. */
  note: string | null;
}

export function checkpointView(list: CheckpointList | null | undefined): RunCheckpointView {
  const items = list?.items ?? [];
  if (!items.length) return {count: 0, latest: null, note: list && !list.enabled ? '되돌리기 스냅숏이 꺼져 있습니다.' : '스냅숏이 없습니다.'};
  const cp = items.reduce((a, b) => (b.n > a.n ? b : a));
  const text = cp.reason === 'restore' ? `#${cp.n} — 복원 직전 상태` : `#${cp.n} — 바뀐 파일 ${cp.changed}개`;
  return {count: items.length, latest: {n: cp.n, ts: cp.ts, text}, note: null};
}
