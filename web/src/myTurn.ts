// "내 차례": 사용자가 답해야 진행되는 확인 요청을 작업 화면 맨 위에 모으는 것의 화면 로직(화면 3/3 — 작업 t_1m2evjqc).
// 순수 함수만 둔다(화면 없이 시험한다 — test/my-turn-web.test.ts). 그리는 것은 components/MyTurn.tsx · pages/Tasks.tsx · App.tsx.

type Item = Record<string, any>;

/** "내 차례"가 있는 화면의 주소('#/' 뒤). */
export const MY_TURN_ROUTE = 'tasks';

/** 옛 주소(inbox — 없어진 메뉴)는 작업 화면으로 옮긴다. 그런 주소가 아니면 null. */
export function legacyRedirect(route: string[]): string | null {
  return route[0] === 'inbox' ? MY_TURN_ROUTE : null;
}

/** 내 차례 수: 사용자 몫의 대기 요청만(서버 summary.inbox_pending). 에이전트가 처리할 수 있는 것 · 알림은 세지 않는다. */
export function myTurnCount(summary: Item | undefined): number {
  return Number(summary?.inbox_pending ?? 0);
}

export interface NavBadge {
  key: 'turn' | 'running';
  label: string;
  variant: 'purple' | 'info';
}

/** 사이드바 "작업" 항목의 배지. 두 수가 같이 보여도 헷갈리지 않게 이름을 붙인다("내 차례 2", "실행 1"). */
export function tasksNavBadges(summary: Item | undefined): NavBadge[] {
  const out: NavBadge[] = [];
  const turn = myTurnCount(summary);
  const running = Number(summary?.tasks?.running ?? 0);
  if (turn) out.push({key: 'turn', label: `내 차례 ${turn}`, variant: 'purple'});
  if (running) out.push({key: 'running', label: `실행 ${running}`, variant: 'info'});
  return out;
}

export interface MyTurnGroups {
  /** 사용자 몫("내 차례"). 방금 처리한 것은 결과와 함께 제자리에 남는다. */
  mine: Item[];
  /** 에이전트가 처리할 수 있는 것. */
  theirs: Item[];
  /** 알리기만 하는 것. */
  notices: Item[];
  mineWaiting: number;
  theirsWaiting: number;
  noticesWaiting: number;
}

/**
 * 대기 중인 요청(loaded)과 이 화면에서 방금 처리한 것(fresh: id → 처리된 요청)을 몫별로 나눈다.
 * 방금 처리한 것은 서버 목록에서 빠져도 그 자리에 남고(치우면 사라진다), 건수에는 대기 중인 것만 센다. 새것이 위다.
 */
export function myTurnGroups(loaded: Item[], fresh: Record<string, Item>): MyTurnGroups {
  const items = [...loaded.map(i => (fresh[i.id] && i.status === 'pending' ? fresh[i.id]! : i)), ...Object.values(fresh).filter(f => !loaded.some(i => i.id === f.id))]
    .filter(i => !fresh[i.id]?.dismissed_at)
    .sort((a, b) => b.created_at - a.created_at);
  const of = (owner: string) => items.filter(i => i.owner === owner);
  const waiting = (xs: Item[]) => xs.filter(i => i.status === 'pending').length;
  const mine = of('user');
  const theirs = of('agent');
  const notices = of('notice');
  return {mine, theirs, notices, mineWaiting: waiting(mine), theirsWaiting: waiting(theirs), noticesWaiting: waiting(notices)};
}

/** 사용자 몫의 대기 요청이 걸린 작업들 — 작업 줄에 "내 차례" 표시를 붙일 곳. */
export function myTurnTaskIds(pending: Item[]): Set<string> {
  return new Set(pending.filter(i => i.owner === 'user' && i.status === 'pending' && i.task_id).map(i => i.task_id as string));
}

/** "처리한 확인 요청" 칸의 보기(목록 주소는 yolo.ts의 inboxPath가 만든다). */
export const HANDLED_VIEWS = [
  {value: 'recent', label: '방금 처리한 것'},
  {value: 'resolved', label: '처리됨'},
  {value: 'yolo', label: 'yolo로 처리됨'},
];
