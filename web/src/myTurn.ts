// "내 차례": 사용자가 답해야 진행되는 확인 요청을 작업 화면 맨 위에 모으는 것의 화면 로직(화면 3/3 — 작업 t_1m2evjqc).
// 순수 함수만 둔다(화면 없이 시험한다 — test/my-turn-web.test.ts). 그리는 것은 components/MyTurn.tsx · pages/Tasks.tsx · App.tsx.

type Item = Record<string, any>;

/** "내 차례"가 있는 화면의 주소('#/' 뒤). */
export const MY_TURN_ROUTE = 'tasks';

/** 옛 주소(inbox — 없어진 메뉴)는 작업 화면으로 옮긴다. 그런 주소가 아니면 null. */
export function legacyRedirect(route: string[]): string | null {
  return route[0] === 'inbox' ? MY_TURN_ROUTE : null;
}

/**
 * 내 차례 수: 답을 기다리는 확인 요청 — 사용자 몫(summary.inbox_pending)과 에이전트가 처리할 수 있는 것(summary.inbox_agent — 학습 · 가드 제안 등).
 * 둘 다 "내 차례" 칸에 나오므로 같이 센다. 알림은 세지 않는다.
 */
export function myTurnCount(summary: Item | undefined): number {
  return Number(summary?.inbox_pending ?? 0) + Number(summary?.inbox_agent ?? 0);
}

export interface NavBadge {
  key: 'turn' | 'running';
  label: string;
  variant: 'warning' | 'success';
}

/** 사이드바 "작업" 항목의 배지. 두 수가 같이 보여도 헷갈리지 않게 이름을 붙인다("내 차례 2", "실행 1"). */
export function tasksNavBadges(summary: Item | undefined): NavBadge[] {
  const out: NavBadge[] = [];
  const turn = myTurnCount(summary);
  const running = Number(summary?.tasks?.running ?? 0);
  if (turn) out.push({key: 'turn', label: `내 차례 ${turn}`, variant: 'warning'});
  if (running) out.push({key: 'running', label: `실행 ${running}`, variant: 'success'});
  return out;
}

export interface MyTurnGroups {
  /** "내 차례" 칸: 사용자 몫이 먼저, 그 아래 에이전트가 처리할 수 있는 것. 다른 요청이 기다리는 동안은 방금 처리한 것도 결과와 함께 제자리에 남는다. */
  turn: Item[];
  /** 알리기만 하는 것. */
  notices: Item[];
  turnWaiting: number;
  noticesWaiting: number;
  /** 방금 처리했지만 그 칸에 기다리는 것이 더 없어 "처리한 확인 요청" 칸으로 옮겨 보일 것. */
  moved: Item[];
}

/**
 * 대기 중인 요청(loaded)과 이 화면에서 방금 처리한 것(fresh: id → 처리된 요청)을 칸별로 나눈다.
 * 방금 처리한 것은 서버 목록에서 빠져도 그 자리에 남고(치우면 사라진다), 건수에는 대기 중인 것만 센다. 새것이 위다.
 * 한 칸에 기다리는 것이 하나도 없으면 그 칸은 비운다("내 차례 (0)"이 남지 않게) — 방금 처리한 것은 moved로 간다.
 */
export function myTurnGroups(loaded: Item[], fresh: Record<string, Item>): MyTurnGroups {
  const items = [...loaded.map(i => fresh[i.id] ?? i), ...Object.values(fresh).filter(f => !loaded.some(i => i.id === f.id))]
    .filter(i => !fresh[i.id]?.dismissed_at)
    .sort((a, b) => b.created_at - a.created_at);
  const of = (owner: string) => items.filter(i => i.owner === owner);
  const waiting = (xs: Item[]) => xs.filter(i => i.status === 'pending').length;
  const turn = [...of('user'), ...of('agent')];
  const notices = of('notice');
  const turnWaiting = waiting(turn);
  const noticesWaiting = waiting(notices);
  return {
    turn: turnWaiting ? turn : [],
    notices: noticesWaiting ? notices : [],
    turnWaiting,
    noticesWaiting,
    moved: [...(turnWaiting ? [] : turn), ...(noticesWaiting ? [] : notices)],
  };
}

/** 답을 기다리는 요청(알림 빼고)이 걸린 작업들 — 작업 줄에 "내 차례" 표시를 붙일 곳. */
export function myTurnTaskIds(pending: Item[]): Set<string> {
  return new Set(pending.filter(i => i.owner !== 'notice' && i.status === 'pending' && i.task_id).map(i => i.task_id as string));
}

/**
 * 작업 화면 "대기" 묶음에서 내 차례에 이미 나온 작업을 뺀다(한 작업이 두 곳에 나오지 않게 — 내 차례 쪽에 남긴다.
 * 그 줄에서 정하기 단추와 작업 링크를 같이 본다). inTurn: 뺀 수(대기 묶음에 한 줄로 알린다).
 */
export function splitTurnRows<T extends Item>(rows: T[], turnTaskIds: Set<string>): {rows: T[]; inTurn: number} {
  const kept = rows.filter(r => !turnTaskIds.has(r.id));
  return {rows: kept, inTurn: rows.length - kept.length};
}

/** "처리한 확인 요청" 칸의 보기(목록 주소는 yolo.ts의 inboxPath가 만든다). */
export const HANDLED_VIEWS = [
  {value: 'recent', label: '방금 처리한 것'},
  {value: 'resolved', label: '처리됨'},
  {value: 'yolo', label: 'yolo로 처리됨'},
];

/**
 * 화면의 채운 단추가 갈 확인 요청 하나(채운 단추는 화면의 가장 중요한 한 가지 일에만).
 * 펼친 요청(opened: 펼친 차례, 마지막이 최근) 가운데 아직 대기 중인 마지막 것, 없으면 보이는 차례로 맨 위 대기 요청. quiet이면(위에 서랍이 열려 있을 때) 없음.
 */
export function primaryInboxId(rows: Item[], opened: string[], quiet = false): string | null {
  if (quiet) return null;
  const pending = new Set(rows.filter(i => i.status === 'pending').map(i => String(i.id)));
  for (let k = opened.length - 1; k >= 0; k--) if (pending.has(opened[k]!)) return opened[k]!;
  return rows.find(i => i.status === 'pending')?.id ?? null;
}

/**
 * 채운 단추를 받는 요청 안에서 어느 단추를 채우나: 감독 의견이 권하는 선택지가 있으면 "의견대로"('advice'),
 * 아니면 첫 선택지(첫 선택지가 취소면 채우지 않는다 — 취소는 붉은 단추). 대기 중이 아니면 null.
 */
export function inboxPrimaryAction(item: Item): string | null {
  if (item.status !== 'pending') return null;
  if (item.advice?.status === 'ok' && item.advice.recommend) return 'advice';
  // 선택지가 있는 결정 요청(1단계의 decision.picks): 추천 선택지 단추('pick:<번호>'), 추천이 없으면 채우지 않는다.
  const picks: Item[] = item.decision?.picks ?? [];
  if (picks.length) {
    const rec = picks.find(p => p.recommended);
    return rec ? `pick:${rec.n}` : null;
  }
  // 에이전트(또는 사용자)가 붙인 추천(iris inbox recommend): 되돌리기 어려운 것(취소)이 아니면 그 단추를 채운다 — 누르는 것은 사람이다.
  const rec = (Array.isArray(item.recommends) ? item.recommends : []).find((r: Item) => r.by !== 'advice' && r.pick == null && r.choice !== 'cancel' && (item.options ?? []).some((o: Item) => o.id === r.choice));
  if (rec) return String(rec.choice);
  const first = (item.options ?? [])[0];
  return first && first.id !== 'cancel' ? String(first.id) : null;
}
