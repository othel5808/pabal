// 대화 목록 정리(R18)의 화면 쪽 규칙: 이름으로 찾기 · 삭제 확인 글 · 이름 바꾸기 판단 · 지운 뒤 갈 곳.
// 화면(pages/Chat.tsx의 SessionList)은 그리기만 한다. 화면 없이 시험한다(test/session-list.test.ts).

import {sessionActivityText} from '../../src/core/session-activity-text.ts';

export interface ListedSession {
  id: string;
  title: string;
  pending_inbox?: number;
  todos?: number;
}

/** 목록에 보이는 제목. 제목이 비었으면 "새 대화". */
export const shownTitle = (s: {title?: string | null}): string => (s.title ?? '').trim() || '새 대화';

/** 이름으로 찾기: 화면이 가진 목록에서 거른다(서버에 묻지 않는다). 대소문자 · 앞뒤 공백 무시, 빈 검색어는 목록 그대로. */
export function filterSessions<T extends {title?: string | null}>(list: T[], query: string): T[] {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return list;
  return list.filter(s => shownTitle(s).toLocaleLowerCase().includes(q));
}

export const noMatchText = (query: string): string => `‘${query.trim()}’에 맞는 대화가 없습니다`;

/** 삭제 확인 창의 글. 미처리 확인 요청은 함께 지워지고, 이 대화에서 나온 할 일은 남는다(대화 연결만 풀린다). */
export function deleteConfirm(s: ListedSession): {title: string; description: string} {
  const parts = ['대화 기록 · 요청 기록 · 하위 에이전트와 검토 기록 · 첨부 파일이 지워지고 되돌릴 수 없습니다. 프로젝트 폴더의 파일은 그대로입니다.'];
  if (s.pending_inbox) parts.push(`처리하지 않은 확인 요청 ${s.pending_inbox}건도 함께 지워집니다.`);
  if (s.todos) parts.push(`이 대화에서 나온 할 일 ${s.todos}건은 남습니다(대화 연결만 풀립니다).`);
  return {title: `‘${shownTitle(s)}’ 대화를 지울까요?`, description: parts.join(' ')};
}

/** 이름 바꾸기: 보낼 값. 앞뒤 공백을 뺀 값이 비었거나 지금 보이는 제목과 같으면 null(요청하지 않고 닫는다). */
export function renameValue(current: string, input: string): string | null {
  const v = input.trim();
  return !v || v === shownTitle({title: current}) ? null : v;
}

/**
 * 대화를 지운 뒤 갈 주소(기록을 늘리지 않고 바꿔 쓴다). null이면 그대로.
 * 한 대화 보기: 지운 대화를 열고 있었으면 대화 없음 화면('chat'). 보드: 그 창을 내린 보드.
 */
export function afterDelete(at: {view: 'single' | 'board'; open: string | null; board: string[]}, id: string): {route: string | null} {
  if (at.view === 'single') return {route: at.open === id ? 'chat' : null};
  if (!at.board.includes(id)) return {route: null};
  const rest = at.board.filter(x => x !== id);
  return {route: rest.length ? `board/${rest.join(',')}` : 'board'};
}

// ── 대화 목록 상태(작업 t_6jdyv6xb 3단계): 줄 끝 표시 · 나를 기다리는 대화만 추려 보기 · 본 것으로 치기 대상 ──
// 상태 값은 서버가 계산해 목록 줄에 싣는다(src/core/session-activity.ts). 글은 터미널(iris session list)과 같은 표를 쓴다.

export interface ActivityMark {
  /** Astryx StatusDot의 변형. 색은 상태에만 쓰고, 글(text)이 늘 함께 보인다. */
  variant: 'warning' | 'error' | 'neutral' | 'success' | 'accent';
  text: string;
  pulsing: boolean;
}

const MARKS: Record<string, Omit<ActivityMark, 'text'>> = {
  waiting_me: {variant: 'warning', pulsing: false}, // 주황
  failed: {variant: 'error', pulsing: false}, // 붉은색
  stopped: {variant: 'neutral', pulsing: false}, // 사용자가 멈춤 — 실패의 붉은색을 쓰지 않는다
  running: {variant: 'success', pulsing: true}, // 초록
  waiting_children: {variant: 'accent', pulsing: true},
  new_reply: {variant: 'accent', pulsing: false},
};

/** 줄 끝 표시. 없음 · 모르는 값 · 값이 없는 줄(옛 서버)은 null — 화면은 그때 지금처럼 시각을 보인다. */
export function activityMark(a: string | null | undefined): ActivityMark | null {
  const m = a ? MARKS[a] : undefined;
  return m ? {...m, text: sessionActivityText(a)} : null;
}

const isWaitingMe = (s: {activity?: string | null}): boolean => s.activity === 'waiting_me';

/** 나를 기다리는 대화 수(목록 전체 — 이름 찾기와 무관). */
export const waitingMeCount = (list: {activity?: string | null}[]): number => list.filter(isWaitingMe).length;

export const waitingButtonText = (n: number): string => `나를 기다리는 대화 ${n}개`;

/**
 * 추려 보기의 실제 상태. 사용자가 켰어도(requested) 나를 기다리는 대화가 0이면 필터를 푼다 — 단추가 숨은 채 빈 목록에 갇히지 않게.
 * 단추는 필터가 켜져 있거나 수가 있을 때만 보인다.
 */
export function waitingFilter(requested: boolean, count: number): {on: boolean; showButton: boolean} {
  const on = requested && count > 0;
  return {on, showButton: on || count > 0};
}

/** 보일 줄: 이름 찾기 뒤에, 추려 보기가 켜져 있으면 나를 기다리는 대화만. */
export function visibleSessions<T extends {title?: string | null; activity?: string | null}>(list: T[], query: string, waitingOnly: boolean): T[] {
  const found = filterSessions(list, query);
  return waitingOnly ? found.filter(isWaitingMe) : found;
}

/**
 * 본 것으로 치기(POST /api/sessions/:id/seen)를 부를 대화: 열려 있는 대화(한 대화 보기의 대화 · 보드에 띄운 창) 가운데
 * 새 답이 있거나, 한 번도 본 적 없거나(seen_at이 null), 마지막으로 본 뒤 바뀐(updated_at > seen_at) 것.
 * 마지막 것은 더 급한 상태(나를 기다림 · 실패 · 도는 중 등)에 가려 activity가 new_reply가 아니어도 새 답이 있을 수 있어서다 —
 * 답이 오면 updated_at이 그 시각으로 오르므로(addMessage) 가려진 새 답을 놓치지 않는다. 부르면 seen_at이 지금이 되어 되풀이되지 않는다.
 * 목록에 없거나 칸이 없는(옛 서버) 줄은 부르지 않는다.
 */
export function seenTargets(open: string[], list: {id: string; activity?: string | null; seen_at?: number | null; updated_at?: number | null}[]): string[] {
  const byId = new Map(list.map(s => [s.id, s]));
  return open.filter(id => {
    const s = byId.get(id);
    if (!s) return false;
    if (s.activity === 'new_reply' || s.seen_at === null) return true;
    return typeof s.seen_at === 'number' && typeof s.updated_at === 'number' && s.updated_at > s.seen_at;
  });
}

/** 떠난 대화: 앞서 열려 있다가 이제 닫힌(다른 대화로 옮긴 · 보드 창을 닫은) 것. 열려 있던 동안 보인 답을 본 것으로 친다. */
export function leftSessions(before: string[], after: string[]): string[] {
  const now = new Set(after);
  return before.filter(id => !now.has(id));
}
