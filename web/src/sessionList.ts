// 대화 목록 정리(R18)의 화면 쪽 규칙: 이름으로 찾기 · 삭제 확인 글 · 이름 바꾸기 판단 · 지운 뒤 갈 곳.
// 화면(pages/Chat.tsx의 SessionList)은 그리기만 한다. 화면 없이 시험한다(test/session-list.test.ts).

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
