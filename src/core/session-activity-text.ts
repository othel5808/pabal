// 대화 목록 상태 값(src/core/session-activity.ts)의 짧은 글. 터미널(iris session list)과 웹 대화 목록이 이 표 하나를 같이 쓴다.
// 순수 모듈 — 웹이 '../../src/core/…'로 가져갈 수 있게 DB · 노드 모듈을 들이지 않는다(타입만).
import type { SessionActivity } from './session-activity.ts';

export const SESSION_ACTIVITY_TEXT: Record<SessionActivity, string> = {
  waiting_me: '내 답을 기다림',
  failed: '실패',
  stopped: '멈춤',
  running: '도는 중',
  waiting_children: '하위 작업 도는 중',
  new_reply: '새 답',
  none: '-',
};

/** 상태 값의 글. 없음 · 모르는 값 · 값이 없는 줄은 '-'. */
export function sessionActivityText(a: string | null | undefined): string {
  return (a && a !== 'none' && SESSION_ACTIVITY_TEXT[a as SessionActivity]) || '-';
}
