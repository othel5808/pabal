// 웹 "계정 추가" 창의 흐름(login-03): 화면이 무엇을 보일지와 사용자 걸음 수를 계획(docs/login-accounts-plan.md 3.6)과 맞춘다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkSummary, existingAccount, initialFlow, isUserStep, loginOutcome, naverFailures, pickable, remainingText, reloginFlow, run, screenOf, shouldPoll,
  type FlowEvent, type LoginLike, type ServiceLike,
} from '../web/src/addAccount.ts';

const services = (clientReady: boolean): ServiceLike[] => [
  { id: 'google', label: 'Google', method: 'oauth', ready: clientReady, reason: clientReady ? null : '클라이언트를 넣어야 합니다' },
  { id: 'naver', label: '네이버', method: 'app_password', ready: true, reason: null },
  { id: 'microsoft', label: 'Microsoft', method: 'oauth', ready: false, reason: '메일 · 캘린더를 읽는 기능이 아직 없습니다' },
  { id: 'custom', label: '직접 입력', method: 'manual', ready: true, reason: null },
];

const waiting: LoginLike = { id: 'L1', kind: 'signin', status: 'waiting', status_ko: '로그인을 기다리는 중', expires_at: 1_000_000, created: null, check: null };
const created = (over: Partial<LoginLike> = {}): LoginLike => ({
  ...waiting, status: 'done', status_ko: '로그인 끝', connection_id: 'c1', connection_name: 'me@example.test', account_email: 'me@example.test', created: true,
  check: { calendar: { ok: true, calendars: [{ name: '내 캘린더', read_only: false }] }, mail: { ok: true, added: 12 } }, ...over,
});

/** 사건들을 차례로 흘리고 사용자 걸음과 지나간 화면을 센다. */
function walk(events: FlowEvent[], clientReady: boolean) {
  let f = initialFlow(services(clientReady));
  const screens: string[] = [screenOf(f)];
  let steps = 0;
  for (const e of events) {
    f = run(f, e);
    if (isUserStep(e)) steps++;
    if (screens.at(-1) !== screenOf(f)) screens.push(screenOf(f));
  }
  return { f, steps, screens };
}

const googleSameComputer: FlowEvent[] = [
  { type: 'open' }, { type: 'pick', service: 'google' }, { type: 'signin' }, { type: 'login', login: waiting }, { type: 'provider_login' }, { type: 'login', login: created() },
];

test('Google · 클라이언트 있음 · 같은 컴퓨터: 계정 추가 → Google → Google로 로그인 → 공급자 로그인 → 결과 = 4걸음', () => {
  const { f, steps, screens } = walk(googleSameComputer, true);
  assert.equal(steps, 4);
  assert.deepEqual(screens, ['closed', 'pick', 'google', 'starting', 'waiting', 'result']);
  const o = loginOutcome(f.login!);
  assert.equal(o.tone, 'success');
  assert.match(o.title, /새 계정 “me@example.test”을\(를\) 만들었습니다/);
});

test('Google · 다른 컴퓨터: 붙여넣기 · "넣기"로 +2 = 6걸음', () => {
  const { steps, screens } = walk([
    { type: 'open' }, { type: 'pick', service: 'google' }, { type: 'signin' }, { type: 'login', login: waiting }, { type: 'provider_login' },
    { type: 'paste_input' }, { type: 'paste_submit' }, { type: 'login', login: created() },
  ], true);
  assert.equal(steps, 6);
  assert.equal(screens.at(-1), 'result');
});

test('Google · 클라이언트 없음: 준비 화면이 먼저 한 번(+ID · secret · 넣기 3), 넣은 뒤에는 다시 나오지 않는다', () => {
  const { f, steps, screens } = walk([
    { type: 'open' }, { type: 'pick', service: 'google' }, { type: 'client_id' }, { type: 'client_secret' }, { type: 'client_submit' }, { type: 'client_saved' },
    { type: 'signin' }, { type: 'login', login: waiting }, { type: 'provider_login' }, { type: 'login', login: created() },
  ], false);
  assert.equal(steps, 7);
  assert.deepEqual(screens, ['closed', 'pick', 'client', 'google', 'starting', 'waiting', 'result']);
  assert.equal(f.clientReady, true);
  // 넣기 전에는 로그인을 시작할 수 없다.
  let g = run(run(initialFlow(services(false)), { type: 'open' }), { type: 'pick', service: 'google' });
  assert.throws(() => run(g, { type: 'signin' }));
  // 실패한 로그인 뒤 다시 해도 준비 화면은 다시 나오지 않는다.
  g = run(run(run(g, { type: 'client_saved' }), { type: 'signin' }), { type: 'login', login: { ...waiting, status: 'failed', status_ko: '실패', error: 'x' } });
  assert.equal(screenOf(run(g, { type: 'retry' })), 'google');
});

test('Google · 둘째 계정: 서비스 목록이 준비됨이면 클라이언트 화면 없이 4걸음', () => {
  const second = created({ id: 'L2', connection_id: 'c2', connection_name: 'two@example.test' });
  const { steps, screens } = walk([...googleSameComputer.slice(0, 5), { type: 'login', login: second }], true);
  assert.equal(steps, 4);
  assert.ok(!screens.includes('client'));
});

test('Google · 기능 고르기: 기본은 둘 다 켬, 바꾸면 +1, 둘 다 끄면 로그인할 수 없다', () => {
  let f = run(run(initialFlow(services(true)), { type: 'open' }), { type: 'pick', service: 'google' });
  assert.deepEqual(f.features, { calendar: true, mail: true });
  f = run(f, { type: 'feature', key: 'mail', on: false });
  assert.ok(isUserStep({ type: 'feature', key: 'mail', on: false }));
  assert.deepEqual(f.features, { calendar: true, mail: false });
  f = run(f, { type: 'feature', key: 'calendar', on: false });
  assert.throws(() => run(f, { type: 'signin' }), /하나 이상/);
});

test('네이버: 계정 추가 → 네이버 → 아이디 → 앱 비밀번호 → 추가 = 5걸음, 실패 결과 뒤에는 입력 화면으로 돌아간다', () => {
  const ok = { ok: true, created: true, connection: { id: 'n1', name: '네이버 me' }, tests: { calendar: { ok: true }, mail: { ok: true } }, check: { mail: { ok: true, added: 3 } } };
  const good = walk([{ type: 'open' }, { type: 'pick', service: 'naver' }, { type: 'naver_id' }, { type: 'naver_secret' }, { type: 'naver_submit' }, { type: 'naver_result', result: ok }], true);
  assert.equal(good.steps, 5);
  assert.deepEqual(good.screens, ['closed', 'pick', 'naver', 'result']);

  const failed = {
    ok: false, created: false, connection: null, check: null,
    tests: { calendar: { ok: true }, mail: { ok: false, error: { kind: 'auth', kind_ko: '로그인 실패', message: 'IMAP 로그인이 거절됐습니다', next: 'IMAP/SMTP 사용함을 켰는지 보세요' } } },
  };
  const bad = walk([{ type: 'open' }, { type: 'pick', service: 'naver' }, { type: 'naver_id' }, { type: 'naver_secret' }, { type: 'naver_submit' }, { type: 'naver_result', result: failed }], true);
  assert.equal(screenOf(bad.f), 'naver');
  const why = naverFailures(bad.f.naver!);
  assert.equal(why.length, 1);
  assert.equal(why[0]!.feature, '메일');
  assert.match(why[0]!.next, /IMAP/);
  // 다시 넣으면(5걸음 중 아이디 · 비밀번호 · 추가) 성공 결과로 간다.
  const again = run(run(run(run(bad.f, { type: 'naver_id' }), { type: 'naver_secret' }), { type: 'naver_submit' }), { type: 'naver_result', result: ok });
  assert.equal(screenOf(again), 'result');

  // 같은 아이디의 계정: 입력 화면에 남고 그 계정을 가리킨다.
  const dup = run(run(run(initialFlow(services(true)), { type: 'open' }), { type: 'pick', service: 'naver' }), { type: 'naver_error', message: '같은 아이디', exists: true });
  assert.equal(screenOf(dup), 'naver');
  assert.equal(dup.naverExists, true);
  const conns = [{ id: 'a', preset: 'naver', username: 'Me', name: '네이버 me' }, { id: 'b', preset: 'gmail', username: 'me', name: 'g' }];
  assert.equal(existingAccount(conns, 'naver', ' me ')?.id, 'a');
  assert.equal(existingAccount(conns, 'naver', 'other'), null);
});

test('Microsoft는 고를 수 없고, 직접 입력은 기존 대화상자로 간다', () => {
  const list = services(true);
  assert.equal(pickable(list.find((s) => s.id === 'microsoft')!), false);
  assert.equal(pickable(services(false).find((s) => s.id === 'google')!), true);
  const open = run(initialFlow(list), { type: 'open' });
  assert.throws(() => run(open, { type: 'pick', service: 'microsoft' }), /고를 수 없/);
  assert.equal(screenOf(run(open, { type: 'pick', service: 'custom' })), 'manual');
});

test('로그인이 실패 · 제한 시간 · 그만둠이면 결과가 그 까닭을 보이고 계정을 만들었다고 하지 않는다', () => {
  for (const [status, status_ko] of [['failed', '실패'], ['expired', '제한 시간 지남'], ['cancelled', '그만둠']] as const) {
    const login: LoginLike = { ...waiting, status, status_ko, error: `까닭-${status}` };
    const f = run(run(run(run(initialFlow(services(true)), { type: 'open' }), { type: 'pick', service: 'google' }), { type: 'signin' }), { type: 'login', login });
    assert.equal(screenOf(f), 'result');
    const o = loginOutcome(login);
    assert.equal(o.tone, 'error');
    assert.match(o.title, new RegExp(status_ko));
    assert.equal(o.detail, `까닭-${status}`);
    assert.doesNotMatch(`${o.title} ${o.detail}`, /만들었습니다|바꿨습니다/);
    assert.match(o.title, /만들지 않았습니다/);
    assert.equal(shouldPoll(login), false);
  }
});

test('created: false면 "기존 계정"으로, 바뀐 기능도 적는다. 다시 로그인(기존 계정)도 같은 결과 화면을 쓴다', () => {
  const o = loginOutcome(created({ created: false, features_changed: { before: { calendar: true, mail: true }, after: { calendar: true, mail: false } } }));
  assert.match(o.title, /기존 계정 “me@example.test”의 로그인을 바꿨습니다/);
  assert.match(o.detail ?? '', /쓰는 기능을 바꿨습니다 — 전: 캘린더 · 메일, 지금: 캘린더/);
  assert.doesNotMatch(o.title, /새 계정/);

  let f = reloginFlow();
  assert.equal(screenOf(f), 'starting');
  f = run(f, { type: 'login', login: { ...waiting, kind: 'login', connection_id: 'c1', connection_name: '구글' } });
  assert.equal(screenOf(f), 'waiting');
  f = run(f, { type: 'login', login: { ...waiting, kind: 'login', status: 'confirm', status_ko: '계정 확인 필요', error: '다른 계정' } });
  assert.equal(screenOf(f), 'confirm');
  f = run(f, { type: 'confirm', accept: true });
  f = run(f, { type: 'login', login: created({ kind: 'login', created: null, connection_name: '구글' }) });
  assert.equal(screenOf(f), 'result');
  assert.match(loginOutcome(f.login!).title, /“구글”에 로그인했습니다/);
});

test('첫 동기화 결과: 캘린더 n개 · 메일 n통, 실패는 종류 · 까닭 · 다음에 할 일, 도는 중이면 계속 읽는다', () => {
  assert.deepEqual(checkSummary(created().check), [
    { ok: true, title: '캘린더 1개', detail: '내 캘린더' },
    { ok: true, title: '메일 12통을 가져왔습니다' },
  ]);
  const failed = checkSummary({ calendar: { ok: false, calendars: [], error: { kind: 'rejected', kind_ko: '서버가 거절', message: 'API 사용 안 함', next: 'Calendar API를 켜세요' } } });
  assert.deepEqual(failed, [{ ok: false, title: '캘린더: 서버가 거절', detail: 'API 사용 안 함', next: 'Calendar API를 켜세요' }]);
  assert.equal(checkSummary('running')[0]!.ok, null);
  assert.equal(shouldPoll(created({ check: 'running' })), true);
  assert.equal(shouldPoll(created()), false);
  assert.equal(shouldPoll(waiting), true);
  assert.equal(remainingText(1_000_000, 1_000_000 - 125_000), '2분 5초');
  assert.equal(remainingText(1_000_000, 2_000_000), '0초');
});
