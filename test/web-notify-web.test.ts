// 웹 화면의 알림(작업 t_s9vbtfyk): 웹으로 접속해 있을 때 내 차례가 생기면 화면 안 한 줄 · 탭 제목 수 · (될 때만) 브라우저 알림으로 알린다.
// 순수 함수만 본다(web/src/webNotify.ts — 브라우저 · 서버를 띄우지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  NoticeTracker, WEB_NOTIFY_DEFAULT, WEB_NOTIFY_KEY, WEB_NOTIFY_LEVELS, browserNotifyState, completionTaskId, inboxNotice, inboxNotifiable, parseLevel, readLevel, tabTitle, titleCount,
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

test('"모두"일 때만 작업 완료를 더 알린다(이 컴퓨터 알림의 "끝난 일도"와 같은 뜻)', () => {
  const done = { id: 7, type: 'task.status', task_id: 't_1', data: { from: { status: 'running' }, to: { status: 'done' } } };
  assert.equal(completionTaskId(done, 'all'), 't_1');
  assert.equal(completionTaskId(done, 'inbox'), null);
  assert.equal(completionTaskId(done, 'off'), null);
  assert.equal(completionTaskId({ ...done, data: { from: { status: 'done' }, to: { status: 'done' } } }, 'all'), null);
  assert.equal(completionTaskId({ ...done, data: { from: { status: 'queued' }, to: { status: 'running' } } }, 'all'), null);
  assert.equal(completionTaskId({ type: 'inbox.added' }, 'all'), null);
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
