// 웹 화면의 알림(작업 t_s9vbtfyk): 웹으로 접속해 있을 때 내 차례가 생기면 화면 안 한 줄 · 탭 제목 수 · (될 때만) 브라우저 알림으로 알린다.
// 순수 함수만 본다(web/src/webNotify.ts — 브라우저 · 서버를 띄우지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  NoticeTracker, WebNotifyFeed, sessionLookupPath, WEB_NOTIFY_DEFAULT, WEB_NOTIFY_KEY, WEB_NOTIFY_LEVELS, allLevelNotice, allLevelTarget, browserNotifyState, clearInboxFocus, focusInbox, focusedInbox, inboxNotice, subscribeInboxFocus, inboxNotifiable, parseLevel, readLevel, tabTitle, titleCount,
} from '../web/src/webNotify.ts';

const item = (id: string, owner: string, extra: Record<string, unknown> = {}) => ({ id, owner, status: 'pending', title: `요청 ${id}`, created_at: 1, ...extra });

test('단계는 끔 · 내 차례만 · 모두 셋이고 기본은 "내 차례만"이다. 모르는 값 · 저장 실패는 기본값', () => {
  assert.deepEqual(WEB_NOTIFY_LEVELS.map(l => l.value).sort(), ['all', 'inbox', 'off']);
  assert.equal(WEB_NOTIFY_DEFAULT, 'inbox');
  assert.equal(parseLevel(null), 'inbox');
  assert.equal(parseLevel('weird'), 'inbox');
  assert.equal(parseLevel('off'), 'off');
  assert.equal(parseLevel('all'), 'all');
  assert.equal(readLevel({ getItem: k => (k === WEB_NOTIFY_KEY ? 'off' : null) }), 'off');
  assert.equal(readLevel({ getItem: () => { throw new Error('막힘'); } }), 'inbox');
});

test('알릴 것을 고르는 규칙: 사용자 몫 · 알림은 알리고, 에이전트가 처리할 수 있는 것과 끝난 요청은 알리지 않는다. 끔이면 아무것도', () => {
  for (const level of ['inbox', 'all'] as const) {
    assert.equal(inboxNotifiable(item('a', 'user'), level), true, level);
    assert.equal(inboxNotifiable(item('b', 'notice'), level), true, level);
    assert.equal(inboxNotifiable(item('c', 'agent'), level), false, level);
    assert.equal(inboxNotifiable(item('d', 'user', { status: 'resolved' }), level), false, level);
  }
  assert.equal(inboxNotifiable(item('a', 'user'), 'off'), false);
});

test('화면을 열기 전부터 있던 요청은 띄우지 않고, 새 요청은 한 번만 알린다', () => {
  const t = new NoticeTracker();
  assert.deepEqual(t.take([item('old', 'user')], 'inbox'), [], '처음 읽은 것은 줄을 띄우지 않는다');
  const first = t.take([item('old', 'user'), item('new', 'user')], 'inbox');
  assert.deepEqual(first.map(n => n.key), ['inbox:new']);
  assert.deepEqual(t.take([item('old', 'user'), item('new', 'user')], 'inbox'), [], '같은 요청은 다시 알리지 않는다');
  assert.deepEqual(t.take([item('new', 'user')], 'inbox'), []);
  // 에이전트 몫 · 꺼진 동안 온 것도 본 것으로 둔다 — 단계를 바꾼 뒤 몰아서 뜨지 않게.
  assert.deepEqual(t.take([item('ag', 'agent'), item('quiet', 'user')], 'off'), []);
  assert.deepEqual(t.take([item('ag', 'agent'), item('quiet', 'user')], 'inbox'), []);
  // 처음 읽기가 실패해 아직 기준이 없으면 그다음 읽은 것도 기준만 잡는다.
  const u = new NoticeTracker();
  assert.equal(u.primed, false);
  u.take([], 'inbox');
  assert.equal(u.primed, true);
  assert.deepEqual(u.take([item('x', 'notice')], 'inbox').map(n => n.key), ['inbox:x']);
});

test('알림 글에는 요청 제목과 나온 곳(프로젝트 · 작업 또는 대화 제목)만 싣는다 — 본문 · 교훈 글 · 명령은 싣지 않는다', () => {
  const n = inboxNotice(item('i1', 'user', {
    title: '승인 필요: 배포',
    body: 'export TOKEN=secret-made-up',
    origin: { project: { name: '알파' }, task: { id: 't_1', title: '로그인 고치기' }, lesson: { text: '비밀 교훈 글' }, session: { title: '대화 하나' }, line: '알파 · 교훈 "비밀 교훈 글"' },
  }));
  assert.equal(n.title, '승인 필요: 배포');
  assert.equal(n.from, '알파 · 로그인 고치기');
  assert.equal(n.href, '#/tasks');
  assert.ok(!JSON.stringify(n).includes('secret'));
  assert.ok(!JSON.stringify(n).includes('교훈'));
  assert.equal(inboxNotice(item('i2', 'user', { origin: { session: { title: '저녁 계획' } } })).from, '대화 "저녁 계획"');
  assert.equal(inboxNotice(item('i3', 'user', { origin: { task: { id: 't_9', deleted: true } } })).from, '작업 t_9(지워짐)');
  assert.equal(inboxNotice(item('i4', 'user')).from, '');
  assert.ok(inboxNotice(item('i5', 'user', { title: 'ㄱ'.repeat(500) })).title.length <= 120);
});

test('탭 제목 수: 내가 정할 것(사용자 몫)만 세고, 0이면 수를 없앤다', () => {
  assert.equal(titleCount({ inbox_pending: 2, inbox_agent: 5 }), 2);
  assert.equal(titleCount(undefined), 0);
  assert.equal(tabTitle('Iris', 2), '(2) Iris');
  assert.equal(tabTitle('Iris', 0), 'Iris');
  assert.equal(tabTitle('(3) Iris', 1), '(1) Iris', '이미 붙은 수는 갈아 끼운다');
  assert.equal(tabTitle('(3) Iris', 0), 'Iris');
});

test('브라우저 알림은 안전한 주소(https · localhost)에서만 쓰고, 안 되면 까닭을 한 줄로 보인다', () => {
  assert.deepEqual(browserNotifyState({ secure: false, supported: true, permission: 'default' }), { usable: false, permission: 'default', reason: '이 주소는 https가 아니어서 브라우저 알림을 쓸 수 없습니다(localhost나 https 주소로 열면 됩니다). 화면 안 알림과 탭 제목 수는 그대로 옵니다.' });
  assert.equal(browserNotifyState({ secure: true, supported: false, permission: 'default' }).usable, false);
  assert.match(browserNotifyState({ secure: true, supported: false, permission: 'default' }).reason!, /지원하지 않/);
  assert.deepEqual(browserNotifyState({ secure: true, supported: true, permission: 'granted' }), { usable: true, permission: 'granted', reason: null });
  assert.match(browserNotifyState({ secure: true, supported: true, permission: 'denied' }).reason!, /막/);
});

test('허락은 단추를 눌렀을 때만 묻는다 — 화면 코드가 들어오자마자 requestPermission을 부르지 않는다', () => {
  const src = readFileSync(new URL('../web/src/components/WebNotify.tsx', import.meta.url), 'utf8');
  const calls = src.split('requestPermission(').length - 1;
  assert.equal(calls, 1, '허락 단추 한 곳에서만 부른다');
  assert.match(src, /label="브라우저 알림 허락"/);
});

// ── 1회차 검토 뒤(작업 t_s9vbtfyk) ──

test('"모두"는 이 컴퓨터 알림(os_notify)의 "모두"와 같은 대상: 일반 대화의 응답 완료 · 실패, 지속 목표 멈춤, 작업 완료', () => {
  const ev = (type: string, data: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ id: 11, type, data, ...extra });
  // 대화: 어느 대화인지만 돌려주고(대화 종류 · 위 대화는 화면이 읽어 allLevelNotice에서 거른다), 다른 단계에서는 null.
  assert.deepEqual(allLevelTarget(ev('turn.done', { session_id: 's1', turn_id: 't1', stop: 'end_turn' }), 'all'), { kind: 'session', id: 's1', key: 'turn:t1' });
  assert.deepEqual(allLevelTarget(ev('turn.failed', { session_id: 's1', turn_id: 't2' }), 'all'), { kind: 'session', id: 's1', key: 'turn:t2' });
  assert.equal(allLevelTarget(ev('turn.done', { session_id: 's1', turn_id: 't1' }), 'inbox'), null);
  assert.equal(allLevelTarget(ev('turn.done', { session_id: 's1', turn_id: 't1' }), 'off'), null);
  assert.equal(allLevelTarget(ev('turn.done', { session_id: 's1', turn_id: 't1', stop: 'cancelled' }), 'all'), null, '사용자가 멈춘 것은 알리지 않는다');
  assert.equal(allLevelTarget(ev('turn.done', { session_id: 's1', turn_id: 't1', goal: true }), 'all'), null, '지속 목표의 응답 완료는 목표가 멈출 때 한 번');
  assert.equal(allLevelTarget(ev('turn.done', { turn_id: 't1' }), 'all'), null);
  assert.deepEqual(allLevelTarget(ev('goal.stopped', { session_id: 's2', code: 'done' }), 'all'), { kind: 'session', id: 's2', key: 'goal:11' });
  assert.deepEqual(allLevelTarget(ev('goal.stopped', { session_id: 's2', code: 'limit' }), 'all'), { kind: 'session', id: 's2', key: 'goal:11' });
  assert.equal(allLevelTarget(ev('goal.stopped', { session_id: 's2', code: 'cancelled' }), 'all'), null);
  assert.equal(allLevelTarget(ev('goal.stopped', { session_id: 's2', code: 'failed' }), 'all'), null, '실패로 멈춘 것은 그 요청의 실패 알림이 이미 알린다');
  assert.deepEqual(allLevelTarget(ev('task.status', { from: { status: 'running' }, to: { status: 'done' } }, { task_id: 't_1' }), 'all'), { kind: 'task', id: 't_1', key: 'done:t_1:11' });
  assert.equal(allLevelTarget(ev('inbox.added', { inbox_id: 'i1' }), 'all'), null);
  const taskDone = ev('task.status', { from: { status: 'running' }, to: { status: 'done' } }, { task_id: 't_1' });
  assert.equal(allLevelTarget(taskDone, 'inbox'), null);
  assert.equal(allLevelTarget(taskDone, 'off'), null);
  assert.equal(allLevelTarget(ev('task.status', { from: { status: 'done' }, to: { status: 'done' } }, { task_id: 't_1' }), 'all'), null);
  assert.equal(allLevelTarget(ev('task.status', { from: { status: 'queued' }, to: { status: 'running' } }, { task_id: 't_1' }), 'all'), null);

  // 글: 대화 종류가 chat이고 위 대화가 없을 때만. 제목과 나온 곳만 — 목표가 멈춘 까닭 · 오류 글은 싣지 않는다.
  const s = { id: 's1', title: '저녁 계획', kind: 'chat', parent_id: null, project_name: '알파' };
  const done = allLevelNotice(ev('turn.done', { session_id: 's1', turn_id: 't1' }), { kind: 'session', id: 's1', key: 'turn:t1' }, s)!;
  assert.deepEqual(done, { key: 'turn:t1', title: '응답 완료 — 저녁 계획', from: '알파', href: '#/chat/s1' });
  assert.equal(allLevelNotice(ev('turn.failed', { session_id: 's1', turn_id: 't2' }, { message: '요청 실패: secret-made-up' }), { kind: 'session', id: 's1', key: 'turn:t2' }, s)!.title, '대화 실패 — 저녁 계획');
  const g = allLevelNotice(ev('goal.stopped', { session_id: 's1', code: 'done', reason: '비밀 까닭' }), { kind: 'session', id: 's1', key: 'goal:11' }, s)!;
  assert.equal(g.title, '목표 끝남 — 저녁 계획');
  assert.ok(!JSON.stringify(g).includes('비밀'));
  assert.equal(allLevelNotice(ev('goal.stopped', { session_id: 's1', code: 'limit' }), { kind: 'session', id: 's1', key: 'goal:11' }, s)!.title, '목표 멈춤 — 저녁 계획');
  const target = { kind: 'session' as const, id: 's1', key: 'turn:t1' };
  assert.equal(allLevelNotice(ev('turn.done', { session_id: 's1' }), target, { ...s, kind: 'review' }), null, '검토 · 위임 대화는 알리지 않는다');
  assert.equal(allLevelNotice(ev('turn.done', { session_id: 's1' }), target, { ...s, parent_id: 's0' }), null, '하위 대화는 알리지 않는다');
  assert.equal(allLevelNotice(ev('turn.done', { session_id: 's1' }), target, undefined), null, '대화를 찾지 못하면 알리지 않는다');
  assert.deepEqual(
    allLevelNotice(ev('task.status', {}, { task_id: 't_1' }), { kind: 'task', id: 't_1', key: 'done:t_1:11' }, { id: 't_1', title: '로그인 고치기', project: { name: '알파' } }),
    { key: 'done:t_1:11', title: '작업 완료 — 로그인 고치기', from: '알파', href: '#/tasks/t_1' },
  );
});

test('첫 대기 목록 읽기가 끝나기 전에 생긴 요청(실시간 이벤트로 먼저 안 것)은 새 요청으로 한 번 알린다', () => {
  // 첫 읽기 전에 이벤트가 먼저 온 경우.
  const t = new NoticeTracker();
  t.noteAdded('new');
  assert.deepEqual(t.take([item('old', 'user'), item('new', 'user')], 'inbox').map(n => n.key), ['inbox:new']);
  assert.deepEqual(t.take([item('old', 'user'), item('new', 'user')], 'inbox'), [], '한 번만');
  // 첫 읽기 결과에 이미 들어 있었고 이벤트는 그 뒤에 온 경우: 이벤트를 받고 다시 읽으면 한 번 알린다.
  const u = new NoticeTracker();
  assert.deepEqual(u.take([item('old', 'user'), item('late', 'user')], 'inbox'), []);
  u.noteAdded('late');
  assert.deepEqual(u.take([item('old', 'user'), item('late', 'user')], 'inbox').map(n => n.key), ['inbox:late']);
  assert.deepEqual(u.take([item('old', 'user'), item('late', 'user')], 'inbox'), []);
  // 이벤트가 없는 옛 요청은 끝까지 띄우지 않는다. 에이전트 몫은 이벤트가 와도 띄우지 않는다.
  u.noteAdded('ag');
  assert.deepEqual(u.take([item('old', 'user'), item('ag', 'agent')], 'inbox'), []);
});

test('알림을 누르면 그 요청을 가리킨다: 고른 요청 id를 화면(내 차례 카드)이 읽고 지운다', () => {
  const n = inboxNotice(item('i9', 'user'));
  assert.equal(n.inboxId, 'i9');
  let calls = 0;
  const off = subscribeInboxFocus(() => calls++);
  assert.equal(focusedInbox(), null);
  focusInbox('i9');
  assert.equal(focusedInbox(), 'i9');
  clearInboxFocus();
  assert.equal(focusedInbox(), null);
  off();
  focusInbox('i10');
  assert.equal(calls, 2, '뗀 뒤에는 부르지 않는다');
  clearInboxFocus();
});

// ── 2회차 검토 뒤(작업 t_s9vbtfyk): 첫 목록 · 실시간 연결 사이의 틈, "모두"의 대화 찾기 ──

type Ev = Record<string, any>;
/** 가짜 서버: 사건 기록과 대기 목록을 들고, 읽기를 손으로 풀어 줄 수 있다(시간을 기다리지 않는다). */
function fakeServer(level: 'off' | 'inbox' | 'all' = 'inbox') {
  const events: Ev[] = [];
  const pending: Ev[] = [];
  const sessions: Record<string, Ev> = {};
  const announced: string[] = [];
  const lookups: string[] = [];
  let hold: (() => void) | null = null;
  let holdNext = false;
  const add = (ev: Ev) => {
    const e = { id: events.length + 1, ...ev };
    events.push(e);
    return e;
  };
  const io = {
    level: () => level,
    announce: (n: { key: string }) => announced.push(n.key),
    pending: async () => {
      const snap = pending.map(x => ({ ...x }));
      if (holdNext) {
        holdNext = false;
        await new Promise<void>(r => (hold = r));
      }
      return snap;
    },
    eventsAfter: async (after: number) => events.filter(e => e.id > after).slice(0, 2),
    lookup: async (t: { kind: string; id: string }) => {
      lookups.push(`${t.kind}:${t.id}`);
      return t.kind === 'session' ? sessions[t.id] ?? null : null;
    },
  };
  return {
    io, events, pending, sessions, announced, lookups, add,
    newRequest(id: string, owner = 'user') {
      pending.push(item(id, owner));
      return add({ type: 'inbox.added', data: { inbox_id: id } });
    },
    holdNextList() { holdNext = true; },
    release() { const h = hold; hold = null; h?.(); },
  };
}

test('화면을 연 뒤 · 실시간 연결이 서기 전에 생겨 첫 목록에 든 요청도 한 번 알린다(연결이 선 뒤 화면을 연 때부터의 사건을 따라 읽는다)', async () => {
  const s = fakeServer();
  s.newRequest('old');
  const feed = new WebNotifyFeed(s.io);
  feed.start(s.events.length); // 화면을 연 때의 마지막 사건 번호
  s.newRequest('gap'); // 실시간 연결이 서기 전에 생김 — 실시간으로는 오지 않는다
  s.newRequest('gap2');
  s.newRequest('gap3'); // 따라 읽기가 여러 쪽에 걸쳐도
  await feed.opened();
  assert.deepEqual(s.announced, ['inbox:gap', 'inbox:gap2', 'inbox:gap3'], '화면을 열기 전부터 있던 요청은 띄우지 않는다');
  // 같은 사건이 실시간으로 다시 와도 한 번만.
  feed.onEvent(s.events[1]!);
  await feed.settled();
  assert.deepEqual(s.announced, ['inbox:gap', 'inbox:gap2', 'inbox:gap3']);
  // 실시간으로 온 새 요청.
  feed.onEvent(s.newRequest('live'));
  await feed.settled();
  assert.deepEqual(s.announced, ['inbox:gap', 'inbox:gap2', 'inbox:gap3', 'inbox:live']);
});

test('연결이 서기 전 · 화면을 연 때가 정해지기 전에 온 실시간 사건은 기다렸다가 화면을 연 뒤의 것만 다룬다', async () => {
  const s = fakeServer();
  const before = s.newRequest('old');
  const feed = new WebNotifyFeed(s.io);
  feed.onEvent(before); // 화면을 연 때보다 앞선 사건
  feed.start(s.events.length);
  await feed.opened();
  assert.deepEqual(s.announced, []);
});

test('첫 목록을 읽는 동안 생긴 요청: 목록에 없고 사건으로만 알면 목록을 다시 읽어 한 번 알린다. 그동안 실시간으로 온 사건도 겹치지 않는다', async () => {
  const s = fakeServer();
  s.newRequest('old');
  const feed = new WebNotifyFeed(s.io);
  feed.start(s.events.length);
  s.holdNextList();
  const done = feed.opened();
  await Promise.resolve();
  const ev = s.newRequest('during'); // 첫 목록을 읽은 뒤에 생김
  feed.onEvent(ev); // 실시간으로도 온다
  s.release();
  await done;
  await feed.settled();
  assert.deepEqual(s.announced, ['inbox:during']);
});

test('실시간 연결이 끊겼다 다시 서면 끊긴 동안의 사건을 따라 읽는다', async () => {
  const s = fakeServer();
  const feed = new WebNotifyFeed(s.io);
  feed.start(0);
  await feed.opened();
  s.newRequest('while-offline');
  await feed.opened();
  assert.deepEqual(s.announced, ['inbox:while-offline']);
});

test('"모두": 대화는 최근 목록이 아니라 그 대화 번호로 찾는다 — 오래 돈 대화가 목록 밖으로 밀려도 알린다. 같은 사건은 한 번', async () => {
  const s = fakeServer('all');
  s.sessions.s_long = { id: 's_long', title: '오래 걸린 대화', kind: 'chat', parent_id: null, project_name: '알파' };
  const feed = new WebNotifyFeed(s.io);
  feed.start(0);
  const ev = s.add({ type: 'turn.done', data: { session_id: 's_long', turn_id: 'tu1', stop: 'end_turn' } }); // 연결 전에 끝남
  const goal = s.add({ type: 'goal.stopped', data: { session_id: 's_long', code: 'limit' } });
  await feed.opened();
  feed.onEvent(ev);
  feed.onEvent(goal);
  await feed.settled();
  assert.deepEqual(s.announced, ['turn:tu1', `goal:${goal.id}`]);
  assert.deepEqual(s.lookups, ['session:s_long', 'session:s_long']);
  assert.equal(sessionLookupPath('s_long'), '/api/sessions?id=s_long');
  assert.equal(sessionLookupPath('a/b'), '/api/sessions?id=a%2Fb');
});
