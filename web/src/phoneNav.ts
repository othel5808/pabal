// 휴대전화 폭의 맨 위 메뉴(App.tsx의 PhoneNav)에 붙는 짧은 표시. 넓은 화면의 왼쪽 메뉴는 이름 붙은 배지("내 차례 1" · "실행 2" · "4 · 지남 1")를
// 그대로 쓰지만, 390폭에서는 그 글이 "일정" · "메일"을 화면 밖으로 밀어내므로 항목마다 숫자 하나로 줄인다.
// 숫자가 무엇인지는 색과 이름표(title — 풍선말 · 화면 읽기 도구)로 알리고, 두 수 전부는 작업 화면 머리 줄 · 할 일 화면에서도 보인다.
// 순수 함수만 둔다(시험: test/phone-nav-web.test.ts).
import {myTurnCount} from './myTurn.ts';

type Item = Record<string, any>;

export interface PhoneNavMark {
  /** 숫자 하나. */
  label: string;
  variant: 'warning' | 'success' | 'error' | 'neutral';
  /** 줄이기 전의 전체 글. */
  title: string;
}

/**
 * "작업": 내 차례가 있으면 그 수(주황 — 답할 것이 먼저), 없으면 실행 수(초록).
 * "할 일": 열린 수, 지난 것이 있으면 빨강. 알릴 것이 없는 항목은 키가 없다.
 */
export function phoneNavMarks(summary: Item | undefined): {tasks?: PhoneNavMark; todos?: PhoneNavMark} {
  const out: {tasks?: PhoneNavMark; todos?: PhoneNavMark} = {};
  const turn = myTurnCount(summary);
  const running = Number(summary?.tasks?.running ?? 0);
  const parts = [turn ? `내 차례 ${turn}` : '', running ? `실행 ${running}` : ''].filter(Boolean);
  if (turn) out.tasks = {label: String(turn), variant: 'warning', title: parts.join(' · ')};
  else if (running) out.tasks = {label: String(running), variant: 'success', title: parts.join(' · ')};
  const open = Number(summary?.todos_open ?? 0);
  const overdue = Number(summary?.todos_overdue ?? 0);
  if (open) out.todos = {label: String(open), variant: overdue ? 'error' : 'neutral', title: overdue ? `할 일 ${open} · 지남 ${overdue}` : `할 일 ${open}`};
  return out;
}
