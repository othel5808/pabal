// 화면 관제실 남은 것 4/5(작업 t_bxnc2df4): 휴대전화 폭의 맨 위 메뉴는 배지를 숫자 하나로 줄여 다섯 항목이 한 줄에 들게 한다.
// 줄인 표시를 고르는 순수 함수(web/src/phoneNav.ts)만 본다(브라우저 · 서버를 띄우지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { phoneNavMarks } from '../web/src/phoneNav.ts';

test('배지가 알릴 것이 없으면 표시가 없다', () => {
  assert.deepEqual(phoneNavMarks(undefined), {});
  assert.deepEqual(phoneNavMarks({ tasks: { running: 0 }, inbox_pending: 0, todos_open: 0 }), {});
});

test('"작업": 내 차례가 있으면 그 수(주황), 없으면 실행 수(초록). 이름표에는 두 수가 다 실린다', () => {
  assert.deepEqual(phoneNavMarks({ tasks: { running: 2 }, inbox_pending: 1 }).tasks, { label: '1', variant: 'warning', title: '내 차례 1 · 실행 2' });
  assert.deepEqual(phoneNavMarks({ tasks: { running: 2 }, inbox_pending: 0 }).tasks, { label: '2', variant: 'success', title: '실행 2' });
  assert.deepEqual(phoneNavMarks({ tasks: { running: 0 }, inbox_pending: 3, inbox_agent: 1 }).tasks, { label: '4', variant: 'warning', title: '내 차례 4' });
});

test('"할 일": 열린 수 하나. 지난 것이 있으면 빨강이고 이름표에 지난 수가 실린다', () => {
  assert.deepEqual(phoneNavMarks({ todos_open: 4, todos_overdue: 1 }).todos, { label: '4', variant: 'error', title: '할 일 4 · 지남 1' });
  assert.deepEqual(phoneNavMarks({ todos_open: 4, todos_overdue: 0 }).todos, { label: '4', variant: 'neutral', title: '할 일 4' });
  assert.equal(phoneNavMarks({ todos_open: 0 }).todos, undefined);
});

test('줄인 표시는 숫자뿐이다(글자 배지가 메뉴를 밀어내지 않게)', () => {
  const m = phoneNavMarks({ tasks: { running: 12 }, inbox_pending: 0, todos_open: 30, todos_overdue: 5 });
  for (const k of ['tasks', 'todos'] as const) assert.match(m[k]!.label, /^\d+$/);
});
