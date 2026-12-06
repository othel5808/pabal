// 웹 화면의 알림(작업 t_s9vbtfyk): 웹으로 접속해 있을 때 내 차례가 생기면 화면 안 한 줄 · 탭 제목 수 · (될 때만) 브라우저 알림으로 알린다.
// 순수 함수만 본다(web/src/webNotify.ts — 브라우저 · 서버를 띄우지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  INBOX_PAGE, NoticeTracker, WebNotifyFeed, pendingPagePath, sessionLookupPath, WEB_NOTIFY_DEFAULT, WEB_NOTIFY_KEY, WEB_NOTIFY_LEVELS, allLevelNotice, allLevelTarget, browserNotifyState, clearInboxFocus, focusInbox, focusedInbox, inboxNotice, subscribeInboxFocus, inboxNotifiable, parseLevel, focusLookupPath, needsFocusLookup, mergeFocused, readLevel, tabTitle, titleCount,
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

test('화면을 열기 전부터 있던 요청은 띄우지 않고, 새 요청은 한 번만 알린다(새 요청 = 화면을 연 뒤 서버에서 만든 것)', () => {
  const t = new NoticeTracker();
  // 서버 시각 1500에 받은 응답, 화면을 연 지 500 지남 → 화면을 연 때는 서버 시각 1000.
  assert.deepEqual(t.clock(1500, 500, 'inbox'), []);
  assert.equal(t.openedAt, 1000);
  assert.deepEqual(t.take([item('old', 'user', { created_at: 900 })], 'inbox'), [], '전부터 있던 것은 줄을 띄우지 않는다');
  const first = t.take([item('old', 'user', { created_at: 900 }), item('new', 'user', { created_at: 1100 })], 'inbox');
  assert.deepEqual(first.map(n => n.key), ['inbox:new']);
  assert.deepEqual(t.take([item('old', 'user', { created_at: 900 }), item('new', 'user', { created_at: 1100 })], 'inbox'), [], '같은 요청은 다시 알리지 않는다');
  // 에이전트 몫 · 꺼진 동안 온 것도 본 것으로 둔다 — 단계를 바꾼 뒤 몰아서 뜨지 않게.
  assert.deepEqual(t.take([item('ag', 'agent', { created_at: 1200 }), item('quiet', 'user', { created_at: 1200 })], 'off'), []);
  assert.deepEqual(t.take([item('ag', 'agent', { created_at: 1200 }), item('quiet', 'user', { created_at: 1200 })], 'inbox'), []);
  // 화면을 연 때는 처음 한 번만 정한다.
  t.clock(9000, 10, 'inbox');
  assert.equal(t.openedAt, 1000);
  // 만든 때를 모르면(경계가 애매하면) 알리는 쪽으로.
  assert.deepEqual(t.take([item('nodate', 'user', { created_at: undefined })], 'inbox').map(n => n.key), ['inbox:nodate']);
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

test('어느 길로 처음 보든(첫 목록 · 사건이 먼저 · 첫 읽기 실패 뒤 다시 · 둘째 쪽 실패 뒤 다시) 화면을 연 뒤 만든 것만 한 번씩 알린다', () => {
  // 화면을 연 때는 서버 시각 1000(응답의 서버 시각 1500 − 화면을 연 뒤 지난 500).
  const old = item('old', 'user', { created_at: 900 });
  const n1 = item('n1', 'user', { created_at: 1001 });
  const n2 = item('n2', 'notice', { created_at: 1400 });
  const ag = item('ag', 'agent', { created_at: 1300 });
  const all = [old, n1, n2, ag];
  const run = (steps: ((t: NoticeTracker) => { key: string }[])[]) => {
    const t = new NoticeTracker();
    return steps.flatMap(f => f(t)).map(n => n.key);
  };
  const clock = (t: NoticeTracker) => t.clock(1500, 500, 'inbox');
  const take = (items: typeof all) => (t: NoticeTracker) => t.take(items, 'inbox');
  const failed = () => [] as { key: string }[]; // 읽기 실패: 아무것도 넘기지 못한다
  const cases: Record<string, ((t: NoticeTracker) => { key: string }[])[]> = {
    '(가) 첫 목록에 다 들어 있음': [take(all), clock],
    '(가′) 서버 시각을 먼저 알고 첫 목록': [clock, take(all)],
    '(나) 사건이 먼저 와 다시 읽은 목록에 일부, 그 뒤 첫 목록': [take([n1]), clock, take(all)],
    '(다) 첫 읽기 실패 뒤 다시 읽음': [failed, clock, failed, take(all)],
    '(라) 두 쪽으로 나눠 읽다 둘째 쪽 실패 뒤 다시 읽음': [take([old, n1]), failed, clock, take([old, n1]), take([n2, ag]), take(all)],
    '(라′) 서버 시각을 안 뒤 둘째 쪽 실패': [clock, take([old, n1]), failed, take(all), take(all)],
  };
  for (const [name, steps] of Object.entries(cases)) {
    assert.deepEqual(run(steps).sort(), ['inbox:n1', 'inbox:n2'], name);
  }
  // 서버 시각을 알기 전에 본 요청은 버리지 않고 시각을 안 뒤에 가른다.
  const t = new NoticeTracker();
  assert.deepEqual(t.take(all, 'inbox'), []);
  assert.equal(t.openedAt, null);
  assert.deepEqual(t.clock(1500, 500, 'inbox').map(n => n.key).sort(), ['inbox:n1', 'inbox:n2']);
  assert.deepEqual(t.take(all, 'inbox'), []);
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
/** 가짜 서버: 사건 기록 · 대기 목록 · 서버 시각을 들고, 읽기를 손으로 풀거나 떨어뜨릴 수 있다(시간을 기다리지 않는다 — 시계는 넣어 준 값). */
function fakeServer(level: 'off' | 'inbox' | 'all' = 'inbox') {
  const events: Ev[] = [];
  const pending: Ev[] = [];
  const sessions: Record<string, Ev> = {};
  const announced: string[] = [];
  const lookups: string[] = [];
  let serverNow = 10_000; // 서버 시각
  let clientNow = 0; // 브라우저의 단조 시계
  let hold: (() => void) | null = null;
  let holdNext = false;
  let failLists = 0;
  let failPagesAfterFirst = 0;
  const pageCalls: (string | null)[] = [];
  let eventReads = 0;
  let lvl = level;
  const add = (ev: Ev) => {
    const e = { id: events.length + 1, ...ev };
    events.push(e);
    return e;
  };
  const io = {
    level: () => lvl,
    now: () => clientNow,
    announce: (n: { key: string }) => announced.push(n.key),
    pending: async (before?: { created_at: number; id: string }) => {
      pageCalls.push(before ? before.id : null);
      if (failLists > 0) {
        failLists--;
        throw new Error('읽기 실패');
      }
      if (before && failPagesAfterFirst > 0) {
        failPagesAfterFirst--;
        throw new Error('다음 쪽 읽기 실패');
      }
      // 서버처럼: 새것부터(만든 때 · id 내림차순), before 뒤의 것, 한 쪽 INBOX_PAGE건.
      const sorted = [...pending].sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
      const after = before ? sorted.filter(x => x.created_at < before.created_at || (x.created_at === before.created_at && x.id < before.id)) : sorted;
      const snap = after.slice(0, INBOX_PAGE).map(x => ({ ...x }));
      if (holdNext) {
        holdNext = false;
        await new Promise<void>(r => (hold = r));
      }
      return snap;
    },
    eventsAfter: async (after: number) => {
      eventReads++;
      return events.filter(e => e.id > after).slice(0, 2);
    },
    lookup: async (t: { kind: string; id: string }) => {
      lookups.push(`${t.kind}:${t.id}`);
      return t.kind === 'session' ? sessions[t.id] ?? null : null;
    },
  };
  return {
    io, events, pending, sessions, announced, lookups, add, pageCalls,
    eventReads: () => eventReads,
    setLevel(v: 'off' | 'inbox' | 'all') { lvl = v; },
    failNextPagesAfterFirst(n: number) { failPagesAfterFirst = n; },
    /** 시간이 흐른다(서버 · 브라우저 같이). */
    tick(ms: number) { serverNow += ms; clientNow += ms; },
    serverNow: () => serverNow,
    newRequest(id: string, owner = 'user') {
      serverNow += 1;
      clientNow += 1;
      pending.push(item(id, owner, { created_at: serverNow }));
      return add({ type: 'inbox.added', data: { inbox_id: id } });
    },
    holdNextList() { holdNext = true; },
    failNextLists(n: number) { failLists = n; },
    release() { const h = hold; hold = null; h?.(); },
  };
}

test('화면을 연 직후 · 실시간 연결과 첫 상태 응답 전에 생겨 첫 목록에 든 요청도 한 번 알린다(사건을 받지 못해도)', async () => {
  const s = fakeServer();
  s.newRequest('old');
  s.tick(100);
  const feed = new WebNotifyFeed(s.io); // 화면을 엶
  s.newRequest('gap'); // 실시간 연결 · 첫 상태 응답 전에 생김 — 실시간으로는 오지 않는다
  s.newRequest('gap2');
  await feed.refresh(); // 첫 대기 목록
  assert.deepEqual(s.announced, [], '서버 시각을 알기 전에는 가르지 않고 들고 있는다');
  s.tick(50);
  feed.serverTime(s.serverNow()); // 첫 /api/state 응답
  assert.deepEqual(s.announced, ['inbox:gap', 'inbox:gap2'], '화면을 열기 전부터 있던 요청은 띄우지 않는다');
  feed.start(s.events.length);
  await feed.opened();
  feed.onEvent(s.events[1]!); // 같은 사건이 실시간으로 다시 와도 한 번만
  await feed.settled();
  assert.deepEqual(s.announced, ['inbox:gap', 'inbox:gap2']);
  feed.onEvent(s.newRequest('live')); // 실시간으로 온 새 요청
  await feed.settled();
  assert.deepEqual(s.announced, ['inbox:gap', 'inbox:gap2', 'inbox:live']);
});

test('첫 목록 읽기가 실패해도 다음 사건 · 다시 연결에서 다시 읽어 화면을 연 뒤의 요청을 한 번 알린다', async () => {
  const s = fakeServer();
  s.newRequest('old');
  s.tick(100);
  const feed = new WebNotifyFeed(s.io);
  feed.serverTime(s.serverNow());
  s.newRequest('n1');
  s.failNextLists(2);
  await feed.refresh();
  await feed.opened();
  assert.deepEqual(s.announced, []);
  feed.onEvent({ id: 999, type: 'task.status', data: {} }); // 다른 사건이 와도 밀린 읽기를 다시 한다
  await feed.settled();
  assert.deepEqual(s.announced, ['inbox:n1']);
  await feed.opened();
  assert.deepEqual(s.announced, ['inbox:n1']);
});

test('첫 목록을 읽는 동안 생긴 요청: 목록에 없고 사건으로만 알면 목록을 다시 읽어 한 번 알린다. 그동안 실시간으로 온 사건도 겹치지 않는다', async () => {
  const s = fakeServer();
  s.newRequest('old');
  s.tick(100);
  const feed = new WebNotifyFeed(s.io);
  feed.serverTime(s.serverNow());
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

test('실시간 연결이 끊겼다 다시 서면 목록을 다시 읽어 끊긴 동안 생긴 요청을 알린다', async () => {
  const s = fakeServer();
  const feed = new WebNotifyFeed(s.io);
  feed.serverTime(s.serverNow());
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

// ── 3회차 검토 뒤(작업 t_s9vbtfyk): 200건 넘는 새 요청, 사건 기록은 "끝난 일도"에서만 ──

test('끊긴 동안 새 요청이 한 쪽(200건)보다 많이 생겨도 여러 쪽을 읽어 모두 한 번씩 알린다. 둘째 쪽이 실패해도 다음 사건에서 다시 읽어 남은 것만 한 번', async () => {
  const s = fakeServer();
  for (let i = 0; i < 5; i++) s.newRequest(`old${i}`);
  s.tick(100);
  const feed = new WebNotifyFeed(s.io);
  feed.serverTime(s.serverNow());
  feed.start(s.events.length);
  await feed.opened();
  const n = INBOX_PAGE + 50;
  const want: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = `n${String(i).padStart(4, '0')}`;
    s.newRequest(id);
    want.push(`inbox:${id}`);
  }
  s.failNextPagesAfterFirst(1);
  await feed.opened(); // 다시 연결: 첫 쪽은 읽고 둘째 쪽에서 실패
  assert.equal(s.announced.length, INBOX_PAGE, '첫 쪽의 것만 먼저');
  feed.onEvent({ id: 99_999, type: 'task.status', data: {} }); // 다음 사건에서 다시 읽는다
  await feed.settled();
  assert.deepEqual([...s.announced].sort(), want.sort(), '모두, 한 번씩');
  assert.equal(new Set(s.announced).size, s.announced.length);
});

test('다음 쪽은 새 요청이 한 쪽을 넘을 때만 읽는다 — 화면을 열기 전부터 있던 요청이 많아도 한 쪽에서 멈춘다', async () => {
  const s = fakeServer();
  for (let i = 0; i < INBOX_PAGE + 100; i++) s.newRequest(`old${String(i).padStart(4, '0')}`);
  s.tick(100);
  const feed = new WebNotifyFeed(s.io);
  feed.serverTime(s.serverNow());
  s.newRequest('fresh');
  await feed.refresh();
  assert.deepEqual(s.announced, ['inbox:fresh']);
  assert.equal(s.pageCalls.length, 1, '한 쪽만 읽었다');
  assert.equal(pendingPagePath(), `/api/inbox?status=pending&limit=${INBOX_PAGE}`);
  assert.equal(pendingPagePath({ created_at: 5, id: 'i/1' }), `/api/inbox?status=pending&limit=${INBOX_PAGE}&before=5&before_id=i%2F1`);
});

test('서버 시각을 알기 전에 첫 쪽이 꽉 차 있으면 서버 시각을 안 뒤 다시 읽어 넘친 새 요청도 알린다', async () => {
  const s = fakeServer();
  s.newRequest('old');
  s.tick(100);
  const feed = new WebNotifyFeed(s.io);
  for (let i = 0; i < INBOX_PAGE + 3; i++) s.newRequest(`g${String(i).padStart(4, '0')}`);
  await feed.refresh(); // 서버 시각 전: 첫 쪽만 들고 있는다
  assert.equal(s.pageCalls.length, 1);
  s.tick(10);
  feed.serverTime(s.serverNow());
  await feed.settled();
  assert.equal(s.announced.length, INBOX_PAGE + 3);
  assert.ok(!s.announced.includes('inbox:old'));
});

test('"내 차례만" · "끄기"에서는 처음 연결 · 다시 연결 때 사건 기록을 읽지 않는다. "끝난 일도"에서만 따라 읽는다', async () => {
  for (const level of ['inbox', 'off'] as const) {
    const s = fakeServer(level);
    const feed = new WebNotifyFeed(s.io);
    feed.serverTime(s.serverNow());
    feed.start(0);
    await feed.opened();
    s.add({ type: 'task.status', task_id: 't1', data: { from: { status: 'running' }, to: { status: 'done' } } });
    await feed.opened();
    feed.onEvent({ id: 50, type: 'task.status', data: {} });
    await feed.settled();
    assert.equal(s.eventReads(), 0, level);
  }
  const s = fakeServer('all');
  const feed = new WebNotifyFeed(s.io);
  feed.serverTime(s.serverNow());
  feed.start(0);
  await feed.opened();
  assert.ok(s.eventReads() > 0, '"끝난 일도"는 따라 읽는다');
});

test('"내 차례만"으로 끊겼다 다시 선 뒤 "끝난 일도"로 바꿔도, 그 사이 끝난 일을 뒤늦게 몰아서 띄우지 않는다(다음 상태 응답의 마지막 사건 번호부터)', async () => {
  const s = fakeServer('inbox');
  s.sessions.s1 = { id: 's1', title: '대화', kind: 'chat', parent_id: null, project_name: '알파' };
  const feed = new WebNotifyFeed(s.io);
  feed.serverTime(s.serverNow());
  feed.start(0);
  await feed.opened();
  s.add({ type: 'turn.done', data: { session_id: 's1', turn_id: 'old', stop: 'end_turn' } }); // 끊긴 동안, "내 차례만"일 때
  await feed.opened(); // 다시 연결 — 사건 기록을 읽지 않는다
  feed.cursor(s.events.length); // 다음 /api/state 응답의 마지막 사건 번호
  s.setLevel('all');
  const ev = s.add({ type: 'turn.done', data: { session_id: 's1', turn_id: 'new', stop: 'end_turn' } });
  await feed.opened();
  feed.onEvent(ev);
  await feed.settled();
  assert.deepEqual(s.announced, ['turn:new']);
});

test('알림을 누른 요청이 작업 화면의 대기 목록(첫 200건) 밖에 있으면 그 요청 하나만 따로 읽어 카드로 붙인다', () => {
  const loaded = Array.from({ length: INBOX_PAGE }, (_, i) => item(`n${i}`, 'user', { created_at: 1000 + i }));
  // 목록 안에 있으면 따로 읽지 않는다.
  assert.equal(needsFocusLookup('n5', loaded), false);
  assert.equal(needsFocusLookup(null, loaded), false);
  // 목록 밖이면 그 요청 하나만 읽는다(대기 중인 것만).
  assert.equal(needsFocusLookup('old1', loaded), true);
  assert.equal(focusLookupPath('old 1'), '/api/inbox?status=pending&id=old%201');
  // 읽어 온 것을 붙인다. 이미 목록에 있는 것 · 대기가 아닌 것은 붙이지 않는다.
  const extra = [item('old1', 'user', { created_at: 5 }), item('n5', 'user'), item('gone', 'user', { status: 'resolved' })];
  const merged = mergeFocused(loaded, extra);
  assert.equal(merged.length, INBOX_PAGE + 1);
  assert.equal(merged.filter(i => i.id === 'n5').length, 1);
  assert.ok(merged.some(i => i.id === 'old1'));
  assert.ok(!merged.some(i => i.id === 'gone'));
  assert.equal(mergeFocused(loaded, []), loaded, '붙일 것이 없으면 그대로');
});
