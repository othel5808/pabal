// 웹 작업 화면의 작업 하나 세우기 · 이어 가기 · 작업자 바꾸기(작업 t_pcrt3491을 나눈 4/4 — 웹). 화면 없이 시험한다(test/task-pause-web.test.ts).
// 서버 쪽 정본은 src/core/task-pause.ts(세움 · 이어 감 · 작업자 바꾸기의 규칙과 거절)이고, 여기는 서버가 준 값(작업의 pause_info · reassigns)을 글과 단추로 옮기기만 한다.
// 단추를 막는 판정은 서버의 거절과 같은 조건이다 — 서버가 최종으로 거절한다(웹은 미리 알려 줄 뿐).
import {relTime} from './relTime.ts';

export interface PauseInfoView {
  since: number;
  actor: string;
  actor_label: string;
  reason: string | null;
  status: string;
  stage: string;
}

export interface PauseTaskLike {
  id: string;
  status: string;
  stage: string;
  pause_info?: PauseInfoView | null;
}

const STAGE_KO: Record<string, string> = {work: '작업', verify: '검증', review: '리뷰', merge: '반영'};
const closed = (t: PauseTaskLike) => t.status === 'done' || t.status === 'cancelled';

/** 세워 둔 작업이면 "세워 둠 — <누가> · <언제> · 까닭: <글>", 아니면 null. 지난 시간은 relTime 한 곳에서. */
export function taskPausedLine(t: PauseTaskLike, now: number): string | null {
  const p = t.pause_info;
  if (!p || closed(t)) return null;
  return [`세워 둠 — ${p.actor_label || p.actor}`, relTime(p.since, now), p.reason ? `까닭: ${p.reason}` : null].filter(Boolean).join(' · ');
}

/** 상세 아래쪽의 세우기 · 이어 가기 단추. disabled는 누를 수 없는 까닭(반영 중). 끝난 작업이면 null. */
export function pauseControl(t: PauseTaskLike): {kind: 'pause' | 'resume'; disabled: string | null} | null {
  if (closed(t)) return null;
  if (t.pause_info) return {kind: 'resume', disabled: null};
  if (t.status === 'running' && t.stage === 'merge') return {kind: 'pause', disabled: '반영 중이라 세우지 않습니다 — 끝난 뒤 다시 하세요.'};
  return {kind: 'pause', disabled: null};
}

/** 세우기 확인 창의 설명: 무엇이 멈추고 무엇이 그대로인지. */
export function pauseDialogText(t: PauseTaskLike): string {
  if (t.status === 'running') {
    const stage = STAGE_KO[t.stage] ?? t.stage;
    return `${stage} 실행을 멈춥니다. 작업 폴더 · 브랜치 · 커밋 · 커밋 안 한 변경은 지우거나 되돌리지 않습니다. ${t.stage === 'work' ? '이어 가면 같은 작업 폴더에서 이어 합니다.' : `이어 가면 ${stage} 단계를 처음부터 다시 합니다.`} 세운 동안 동시 실행 수를 차지하지 않습니다.`;
  }
  return '지금 상태 그대로 — 이어 가기 전까지 시작하지 않습니다. 세운 동안 동시 실행 수를 차지하지 않습니다.';
}

/** 작업자 · 모델 바꾸기: 돌고 있지 않을 때만. 도는 중이면 먼저 세우라는 안내. 끝난 작업이면 null. */
export function reassignControl(t: PauseTaskLike): {allowed: boolean; hint: string | null} | null {
  if (closed(t)) return null;
  if (t.status === 'running') return {allowed: false, hint: '실행 중인 작업이라 작업자를 바꾸지 않습니다 — 먼저 세우세요.'};
  return {allowed: true, hint: null};
}

/**
 * POST /api/tasks/:id/reassign 본문. model: undefined면 건드리지 않음(빼서 보낸다 — 같은 프로필이면 지금 모델, 다른 프로필이면 그 프로필의 모델),
 * null이면 기본 줄을 고른 것(모델을 지움), 글이면 그 모델.
 */
export function reassignBody(profile: string, model: string | null | undefined): {profile: string; model?: string | null} {
  return model === undefined ? {profile} : {profile, model};
}

export interface ReassignRecordView {
  at: number;
  actor: string;
  actor_label: string;
  via: string | null;
  inbox_id: string | null;
  from: {profile_id: string; profile_name: string | null; model: string | null};
  to: {profile_id: string; profile_name: string | null; model: string | null};
}

/** 작업자 바꾸기 기록 한 줄: "<전>(<모델>) → <뒤>(<모델>) · <누가> · <어디서>". */
export function reassignText(r: ReassignRecordView): string {
  const one = (s: ReassignRecordView['from']) => `${s.profile_name ?? s.profile_id}${s.model ? `(${s.model})` : ''}`;
  return [`${one(r.from)} → ${one(r.to)}`, r.actor_label || r.actor, r.via].filter(Boolean).join(' · ');
}
