// 웹의 "서 있는 까닭" 한 줄(개선 후보 6 — A). 화면 없이 시험한다(test/blockers.test.ts).
// 서버 쪽 정본은 src/core/blockers.ts(rootBlocker)이고, 여기는 서버가 준 blocker를 글과 링크로 옮기기만 한다.
import {quietText} from '../../src/core/quiet-run-view.ts';

export interface BlockerLike {
  kind: string;
  task_id: string;
  task_title: string | null;
  path: string[];
  text: string;
  inbox?: {id: string; owner: string} | null;
  /** 실행 중이면 그 실행(quiet_min: 오래 조용한 분 — 서버가 src/core/quiet-run-view.ts로 잰 값). */
  run?: {stage: string; minutes: number; steps: number; quiet_min?: number | null} | null;
}

export interface BlockerView {
  /** "서 있는 까닭: <원인 작업> <원인>" */
  text: string;
  /** 원인이 걸린 작업의 상세(확인 요청이면 거기서 답한다). */
  href: string;
  /** 링크 글: 확인 요청이면 "확인 요청 보기", 아니면 원인 작업 id. */
  linkLabel: string;
  /** 사용자 몫 확인 요청이 원인인가(강조). */
  userTurn: boolean;
  /** 상세의 이름표: 자기 실행이 돌고 있으면 "지금 상태", 아니면 "지금 서 있는 까닭". */
  label: string;
}

/**
 * 목록 줄에 보일지와 그 글. 끝난 작업, 원인이 그 작업 자신에게 있는 작업(사유 칸에 이미 보인다)은 null —
 * 다른 작업 때문에 서 있을 때(길이 둘 이상)와 순환일 때만 보인다. 상세는 detail: true로 자기 원인도 보인다
 * (실행 중인 작업도 — 엔진이 꺼져 있으면 "엔진 꺼짐", 돌고 있으면 "지금 상태"로 실행 중).
 */
export function blockerView(t: {status: string; blocker?: BlockerLike | null}, o: {detail?: boolean} = {}): BlockerView | null {
  const b = t.blocker;
  if (!b || t.status === 'done' || t.status === 'cancelled') return null;
  const elsewhere = b.path.length > 1 || b.kind === 'cycle';
  // 까닭을 찾다 오류가 난 작업은 목록에서도 보인다(사유 칸에는 없는 것이라).
  if (!elsewhere && !o.detail && b.kind !== 'error') return null;
  const selfRun = !elsewhere && b.kind === 'running';
  return {
    label: selfRun ? '지금 상태' : '지금 서 있는 까닭',
    text: selfRun ? b.text : `서 있는 까닭: ${elsewhere ? `${b.task_id} ` : ''}${b.text}${b.path.length > 2 ? ` (길: ${b.path.join(', ')})` : ''}`,
    href: `#/tasks/${b.task_id}`,
    linkLabel: b.inbox ? '확인 요청 보기' : b.task_id,
    userTurn: b.inbox?.owner === 'user',
  };
}

/**
 * 작업 줄 · 상세에 붙일 "N분째 조용함"(오래 조용한 실행 경고 3/3). 자기 실행이 돌고 있고 서버가 잰 조용한 분이 있을 때만 —
 * 다른 작업 때문에 서 있거나 끝난 작업이면 null. 글은 CLI와 같은 함수(quietText)로 만든다.
 */
export function quietRunLabel(t: {id: string; status: string; blocker?: BlockerLike | null}): string | null {
  const b = t.blocker;
  if (!b || t.status !== 'running' || b.kind !== 'running' || b.task_id !== t.id) return null;
  return quietText(b.run?.quiet_min ?? null);
}
