// 화면 3/3(작업 t_1m2evjqc): 웹의 "확인함" 메뉴를 없애고 답할 것을 작업 화면 맨 위 "내 차례"에 모은 것의 화면 로직(web/src/myTurn.ts)과
// 화면 글 · 링크에 옛 이름이 남지 않았는지를 본다. 순수 함수와 소스 글만 본다(브라우저 · 서버를 띄우지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { inboxPath } from '../web/src/yolo.ts';
import { HANDLED_VIEWS, inboxPrimaryAction, legacyRedirect, myTurnCount, myTurnGroups, myTurnTaskIds, primaryInboxId, splitTurnRows, tasksNavBadges } from '../web/src/myTurn.ts';

const item = (id: string, owner: string, extra: Record<string, unknown> = {}) => ({ id, owner, status: 'pending', created_at: 1, ...extra });

test('옛 주소 #/inbox 는 작업 화면(내 차례)으로 옮긴다. 다른 주소는 건드리지 않는다', () => {
  assert.equal(legacyRedirect(['inbox']), 'tasks');
  assert.equal(legacyRedirect(['inbox', 'i_1']), 'tasks');
  for (const r of [[], ['chat'], ['tasks'], ['tasks', 't_1'], ['settings', 'accounts'], ['mail', 'inbox']]) assert.equal(legacyRedirect(r), null, r.join('/'));
});

test('사이드바 "작업" 배지: 실행 수와 내 차례 수를 이름을 붙여 따로 보인다', () => {
  assert.deepEqual(tasksNavBadges(undefined), []);
  assert.deepEqual(tasksNavBadges({ tasks: { running: 0 }, inbox_pending: 0 }), []);
  assert.deepEqual(tasksNavBadges({ tasks: { running: 3 }, inbox_pending: 0 }), [{ key: 'running', label: '실행 3', variant: 'success' }]);
  assert.deepEqual(tasksNavBadges({ tasks: { running: 0 }, inbox_pending: 2 }), [{ key: 'turn', label: '내 차례 2', variant: 'warning' }]);
  assert.deepEqual(tasksNavBadges({ tasks: { running: 1 }, inbox_pending: 2 }), [
    { key: 'turn', label: '내 차례 2', variant: 'warning' },
    { key: 'running', label: '실행 1', variant: 'success' },
  ]);
  // 내 차례 수는 답을 기다리는 것 전부다: 사용자 몫 + 에이전트가 처리할 수 있는 것(학습 · 가드 제안 등 — 같은 칸에 나온다). 알림은 세지 않는다.
  assert.equal(myTurnCount({ inbox_pending: 2, inbox_agent: 5, inbox_notice: 1 }), 7);
  assert.equal(myTurnCount(undefined), 0);
  assert.deepEqual(tasksNavBadges({ tasks: { running: 0 }, inbox_pending: 0, inbox_agent: 1 }), [{ key: 'turn', label: '내 차례 1', variant: 'warning' }]);
});

test('내 차례 묶음: 사용자 몫과 에이전트가 처리할 수 있는 것이 같은 칸에(사용자 몫 먼저), 알림은 따로. 방금 처리한 것은 제자리에 남되 건수에는 세지 않는다', () => {
  const loaded = [item('a', 'user', { created_at: 1 }), item('b', 'agent', { created_at: 2 }), item('c', 'notice', { created_at: 3 }), item('d', 'user', { created_at: 4 })];
  const g = myTurnGroups(loaded, {});
  assert.deepEqual(g.turn.map(i => i.id), ['d', 'a', 'b']);
  assert.deepEqual(g.notices.map(i => i.id), ['c']);
  assert.deepEqual([g.turnWaiting, g.noticesWaiting], [3, 1]);

  // a를 방금 처리했다: 서버 목록(대기 중)에서는 빠졌지만 다른 요청이 기다리는 동안은 결과와 함께 제자리에 남는다. 건수는 준다.
  const done = { ...item('a', 'user'), status: 'resolved', outcome: '작업을 되돌림' };
  const after = myTurnGroups(loaded.filter(i => i.id !== 'a'), { a: done });
  assert.deepEqual(after.turn.map(i => i.id), ['d', 'a', 'b']);
  assert.equal(after.turn[1]!.status, 'resolved');
  assert.equal(after.turnWaiting, 2);

  // 서버 목록이 아직 옛 값(대기 중)이어도 방금 처리한 결과를 쓴다.
  assert.equal(myTurnGroups(loaded, { a: done }).turn.find(i => i.id === 'a')!.status, 'resolved');
  // 치운 것은 사라진다.
  assert.deepEqual(myTurnGroups([], { a: { ...done, dismissed_at: 5 } }).turn, []);
});

test('학습 · 가드 제안처럼 에이전트가 처리할 수 있는 것만 기다려도 "내 차례" 칸에 나온다', () => {
  const g = myTurnGroups([item('g', 'agent', { kind: 'lesson_guard' })], {});
  assert.deepEqual(g.turn.map(i => i.id), ['g']);
  assert.equal(g.turnWaiting, 1);
});

test('마지막 요청을 처리하면 "내 차례 (0)" 칸이 남지 않는다 — 방금 처리한 것은 처리한 확인 요청 칸으로 간다', () => {
  const done = { ...item('a', 'user'), status: 'resolved' };
  // 서버 목록에서 빠진 뒤에도, 아직 옛 값(대기 중)으로 남아 있어도 같다.
  for (const loaded of [[], [item('a', 'user')]]) {
    const g = myTurnGroups(loaded, { a: done });
    assert.deepEqual(g.turn, []);
    assert.equal(g.turnWaiting, 0);
    assert.deepEqual(g.moved.map(i => i.id), ['a']);
  }
  // 알림만 남아 있어도 내 차례 칸은 없다. 알림도 마지막 것을 닫으면 칸이 없어진다.
  const n = myTurnGroups([item('c', 'notice')], { a: done });
  assert.deepEqual([n.turn.length, n.notices.length], [0, 1]);
  const ack = myTurnGroups([], { c: { ...item('c', 'notice'), status: 'resolved' } });
  assert.deepEqual([ack.notices.length, ack.moved.map(i => i.id)], [0, ['c']]);
  // 기다리는 것이 남아 있으면 옮기지 않는다.
  assert.deepEqual(myTurnGroups([item('d', 'user')], { a: done }).moved, []);
});

test('확인을 기다리는 작업 줄 표시: 답을 기다리는 요청(알림 빼고)이 걸린 작업이 "내 차례"다', () => {
  const ids = myTurnTaskIds([item('a', 'user', { task_id: 't_1' }), item('b', 'agent', { task_id: 't_2' }), item('c', 'user', { task_id: null }), item('d', 'user', { task_id: 't_3', status: 'resolved' }), item('e', 'notice', { task_id: 't_4' })]);
  assert.deepEqual([...ids], ['t_1', 't_2']);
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

test('서버가 사용자에게 보이는 글(오류 · 기록 · Discord)로 없어진 "확인함" 메뉴를 가리키지 않는다 — 작업 화면의 "내 차례"를 안내한다', () => {
  const src = (f: string) => readFileSync(join(import.meta.dirname, '..', 'src', f), 'utf8');
  const tasks = src('core/tasks.ts');
  // 예정 작업의 결정 대기 오류 · 정할 일 표시 요청이 남은 채 다시 실행
  assert.equal((tasks.match(/IrisError\('(decision_pending|bad_choice)', `[^`]*확인함/g) ?? []).length, 0);
  assert.equal((tasks.match(/IrisError\('decision_pending', `[^`]*작업 화면의 내 차례\(CLI: iris inbox\)/g) ?? []).length, 3);
  assert.ok(!/message: `[^`]*확인함에서/.test(tasks), '기록(이벤트) 글');
  assert.ok(!src('core/order.ts').includes('확인함에서 정해'));
  assert.ok(!src('core/effects.ts').includes('확인함 요청'));
  const discord = src('gateway/discord.ts');
  assert.ok(!discord.includes('웹 화면의 확인함'));
  assert.ok(discord.includes('웹 작업 화면의 내 차례에서 전체를 보고 답해 주세요'));
  assert.ok(!/\\n확인함 \$\{/.test(discord), '!status');
});

test('primaryInboxId: 채운 단추는 화면에 하나 — 마지막에 펼친 대기 요청, 펼친 것이 없으면 맨 위 대기 요청', () => {
  const rows = [item('a', 'user'), item('b', 'user'), item('c', 'agent', { status: 'resolved' })];
  assert.equal(primaryInboxId(rows, []), 'a');
  assert.equal(primaryInboxId(rows, ['b']), 'b');
  assert.equal(primaryInboxId(rows, ['b', 'a']), 'a');
  // 펼친 것이 처리돼 대기에서 빠지면 그 앞에 펼친 것으로.
  assert.equal(primaryInboxId(rows, ['a', 'c']), 'a');
  assert.equal(primaryInboxId([item('c', 'agent', { status: 'resolved' })], []), null);
  assert.equal(primaryInboxId(rows, [], true), null, '조용히(서랍이 열려 있을 때)는 없음');
});

test('inboxPrimaryAction: 감독 의견이 권하는 것이 있으면 "의견대로", 없으면 첫 선택지(취소면 없음)', () => {
  const options = [{ id: 'approve' }, { id: 'cancel' }];
  assert.equal(inboxPrimaryAction({ status: 'pending', options, advice: { status: 'ok', recommend: 'approve' } }), 'advice');
  assert.equal(inboxPrimaryAction({ status: 'pending', options, advice: { status: 'ok', recommend: null } }), 'approve');
  assert.equal(inboxPrimaryAction({ status: 'pending', options, advice: { status: 'failed', recommend: 'approve' } }), 'approve');
  assert.equal(inboxPrimaryAction({ status: 'pending', options: [{ id: 'cancel' }, { id: 'approve' }] }), null);
  assert.equal(inboxPrimaryAction({ status: 'resolved', options }), null);
});

test('대기 줄과 내 차례가 겹치면 내 차례에만 둔다: 대기에서는 빼고 몇 개를 뺐는지 센다(내 차례 줄에 그 작업으로 가는 링크가 있다)', () => {
  const rows = [{ id: 't_1' }, { id: 't_2' }, { id: 't_3' }];
  assert.deepEqual(splitTurnRows(rows, new Set(['t_2'])), { rows: [{ id: 't_1' }, { id: 't_3' }], inTurn: 1 });
  // 내 차례를 아직 못 읽었으면(빈 집합) 아무것도 빼지 않는다.
  assert.deepEqual(splitTurnRows(rows, new Set()), { rows, inTurn: 0 });
});
