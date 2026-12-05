// 화면 3/3(작업 t_1m2evjqc): 웹의 "확인함" 메뉴를 없애고 답할 것을 작업 화면 맨 위 "내 차례"에 모은 것의 화면 로직(web/src/myTurn.ts)과
// 화면 글 · 링크에 옛 이름이 남지 않았는지를 본다. 순수 함수와 소스 글만 본다(브라우저 · 서버를 띄우지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { inboxPath } from '../web/src/yolo.ts';
import { HANDLED_VIEWS, legacyRedirect, myTurnCount, myTurnGroups, myTurnTaskIds, tasksNavBadges } from '../web/src/myTurn.ts';

const item = (id: string, owner: string, extra: Record<string, unknown> = {}) => ({ id, owner, status: 'pending', created_at: 1, ...extra });

test('옛 주소 #/inbox 는 작업 화면(내 차례)으로 옮긴다. 다른 주소는 건드리지 않는다', () => {
  assert.equal(legacyRedirect(['inbox']), 'tasks');
  assert.equal(legacyRedirect(['inbox', 'i_1']), 'tasks');
  for (const r of [[], ['chat'], ['tasks'], ['tasks', 't_1'], ['settings', 'accounts'], ['mail', 'inbox']]) assert.equal(legacyRedirect(r), null, r.join('/'));
});

test('사이드바 "작업" 배지: 실행 수와 내 차례 수를 이름을 붙여 따로 보인다', () => {
  assert.deepEqual(tasksNavBadges(undefined), []);
  assert.deepEqual(tasksNavBadges({ tasks: { running: 0 }, inbox_pending: 0 }), []);
  assert.deepEqual(tasksNavBadges({ tasks: { running: 3 }, inbox_pending: 0 }), [{ key: 'running', label: '실행 3', variant: 'info' }]);
  assert.deepEqual(tasksNavBadges({ tasks: { running: 0 }, inbox_pending: 2 }), [{ key: 'turn', label: '내 차례 2', variant: 'purple' }]);
  assert.deepEqual(tasksNavBadges({ tasks: { running: 1 }, inbox_pending: 2 }), [
    { key: 'turn', label: '내 차례 2', variant: 'purple' },
    { key: 'running', label: '실행 1', variant: 'info' },
  ]);
  // 내 차례 수는 사용자 몫만이다(에이전트가 처리할 수 있는 것 · 알림은 세지 않는다).
  assert.equal(myTurnCount({ inbox_pending: 2, inbox_agent: 5, inbox_notice: 1 }), 2);
  assert.equal(myTurnCount(undefined), 0);
});

test('내 차례 묶음: 사용자 몫 · 에이전트가 처리할 수 있는 것 · 알림으로 나누고, 방금 처리한 것은 제자리에 남되 건수에는 세지 않는다', () => {
  const loaded = [item('a', 'user', { created_at: 1 }), item('b', 'agent', { created_at: 2 }), item('c', 'notice', { created_at: 3 }), item('d', 'user', { created_at: 4 })];
  const g = myTurnGroups(loaded, {});
  assert.deepEqual(g.mine.map(i => i.id), ['d', 'a']);
  assert.deepEqual(g.theirs.map(i => i.id), ['b']);
  assert.deepEqual(g.notices.map(i => i.id), ['c']);
  assert.deepEqual([g.mineWaiting, g.theirsWaiting, g.noticesWaiting], [2, 1, 1]);

  // a를 방금 처리했다: 서버 목록(대기 중)에서는 빠졌지만 화면에는 결과와 함께 남는다. 건수는 준다.
  const done = { ...item('a', 'user'), status: 'resolved', outcome: '작업을 되돌림' };
  const after = myTurnGroups(loaded.filter(i => i.id !== 'a'), { a: done });
  assert.deepEqual(after.mine.map(i => i.id), ['d', 'a']);
  assert.equal(after.mine[1]!.status, 'resolved');
  assert.equal(after.mineWaiting, 1);

  // 서버 목록이 아직 옛 값(대기 중)이어도 방금 처리한 결과를 쓴다.
  assert.equal(myTurnGroups(loaded, { a: done }).mine.find(i => i.id === 'a')!.status, 'resolved');
  // 치운 것은 사라진다.
  assert.deepEqual(myTurnGroups([], { a: { ...done, dismissed_at: 5 } }).mine, []);
  // 답할 것이 없으면 비어 있다(칸을 그리지 않는 조건).
  assert.deepEqual(myTurnGroups([item('b', 'agent')], {}).mine, []);
});

test('확인을 기다리는 작업 줄 표시: 사용자 몫 대기 요청이 걸린 작업만 "내 차례"다', () => {
  const ids = myTurnTaskIds([item('a', 'user', { task_id: 't_1' }), item('b', 'agent', { task_id: 't_2' }), item('c', 'user', { task_id: null }), item('d', 'user', { task_id: 't_3', status: 'resolved' })]);
  assert.deepEqual([...ids], ['t_1']);
});

test('처리한 확인 요청 보기: 방금 처리한 것 · 처리됨 · yolo로 처리됨의 목록 주소', () => {
  assert.deepEqual(HANDLED_VIEWS.map(v => v.value), ['recent', 'resolved', 'yolo']);
  assert.equal(inboxPath('pending'), '/api/inbox?status=pending');
  assert.equal(inboxPath('recent'), '/api/inbox?status=recent');
  assert.equal(inboxPath('resolved'), '/api/inbox?status=resolved');
  assert.equal(inboxPath('yolo'), '/api/inbox?status=resolved&yolo=1');
});

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? sources(p) : /\.(tsx?|html)$/.test(name) ? [p] : [];
  });
}

test('웹 화면 소스에 "확인함"이라는 낱말과 #/inbox 링크가 남아 있지 않다', () => {
  const root = join(import.meta.dirname, '..', 'web', 'src');
  const left: string[] = [];
  for (const file of sources(root)) {
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (line.includes('확인함') || line.includes('#/inbox')) left.push(`${file.slice(root.length + 1)}:${i + 1}`);
    });
  }
  assert.deepEqual(left, []);
});

test('사이드바: "확인함" 항목이 없고 옛 화면(InboxPage)을 그리지 않는다', () => {
  const app = readFileSync(join(import.meta.dirname, '..', 'web', 'src', 'App.tsx'), 'utf8');
  assert.ok(!app.includes("nav('inbox'"));
  assert.ok(!app.includes('InboxPage'));
  assert.ok(app.includes('tasksNavBadges('));
  assert.ok(app.includes('legacyRedirect('));
});
