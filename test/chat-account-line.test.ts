// 대화 머리줄의 계정 한 줄(c5): GET /api/sessions/:id 의 account(c4 src/core/usage.ts sessionAccount)를 글로. 화면 없이 순수 모듈만 시험한다.
// 시각 글은 시험용 fmt로 만든다(시간대에 기대지 않는다). 계정 이름 · 값은 지어낸 것이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountLineView, type SessionAccount } from '../web/src/chatSettings.ts';

const fmt = (ms: number) => `T${ms}`;
const NOW = 1_800_000_000_000;
const H = 3_600_000;
const D = 86_400_000;

const claude = (limits: SessionAccount['limits'], extra: Partial<SessionAccount> = {}): SessionAccount => ({
  id: 'acc_a', name: 'claude-a', runner: 'claude', source: 'last_call', last_call_at: NOW - 5000, state: null, limits, ...extra,
});
const five = (utilization: number, status = 'allowed') => ({ utilization, resets_at: NOW + 2 * H, status, observed_at: NOW - 1000 });
const seven = (utilization: number, status = 'allowed') => ({ utilization, resets_at: NOW + 3 * D, status, observed_at: NOW - 2000 });

test('관측 있음: 5시간 창 % · 초기화 시각, 자세히에 7일 창과 관측 시각', () => {
  const v = accountLineView(claude({ kind: 'observed', five_hour: five(0.46), seven_day: seven(0.72) }), fmt);
  assert.equal(v.text, `claude-a · 5시간 창 46% · T${NOW + 2 * H} 초기화`);
  assert.equal(v.tone, 'normal');
  assert.equal(v.badge, null);
  assert.match(v.detail, /5시간 창 46%/);
  assert.match(v.detail, new RegExp(`7일 창 72% · T${NOW + 3 * D} 초기화`));
  assert.match(v.detail, new RegExp(`CLI 관측 · T${NOW - 1000}에 봄\\(마지막 응답 때의 값\\)`));
});

test('관측 있음: 5시간 창이 없고 7일 창만 있으면 7일 창을 줄에', () => {
  const v = accountLineView(claude({ kind: 'observed', five_hour: null, seven_day: seven(0.3) }), fmt);
  assert.equal(v.text, `claude-a · 7일 창 30% · T${NOW + 3 * D} 초기화`);
  assert.doesNotMatch(v.detail, /5시간/);
});

test('관측 있음: rejected는 오류 강조, allowed_warning은 경고', () => {
  assert.equal(accountLineView(claude({ kind: 'observed', five_hour: five(1, 'rejected'), seven_day: null }), fmt).tone, 'error');
  assert.equal(accountLineView(claude({ kind: 'observed', five_hour: five(0.85, 'allowed_warning'), seven_day: null }), fmt).tone, 'warning');
  // 줄에 없는 7일 창이 한도면 강조한다(그 계정은 막혀 있다). 경고는 자세히에만.
  assert.equal(accountLineView(claude({ kind: 'observed', five_hour: five(0.1), seven_day: seven(0.9, 'allowed_warning') }), fmt).tone, 'normal');
  const hidden = accountLineView(claude({ kind: 'observed', five_hour: five(0.1), seven_day: seven(1, 'rejected') }), fmt);
  assert.equal(hidden.tone, 'error');
  assert.deepEqual(hidden.toneBadge, { label: '7일 창 한도', variant: 'error' });
  assert.deepEqual(accountLineView(claude({ kind: 'observed', five_hour: five(0.85, 'allowed_warning'), seven_day: seven(0.2) }), fmt).toneBadge, { label: '경고', variant: 'warning' });
  assert.equal(accountLineView(claude({ kind: 'observed', five_hour: five(0.46), seven_day: seven(0.72) }), fmt).toneBadge, null);
});

test('관측 없음 · 모름 · 계정 없음', () => {
  assert.equal(accountLineView(claude({ kind: 'not_observed' }), fmt).text, 'claude-a · 한도 관측 전(응답이 오면 보임)');
  const u = accountLineView({ id: 'acc_c', name: 'codex', runner: 'codex', source: 'last_call', last_call_at: NOW, state: null, limits: { kind: 'unknown' } }, fmt);
  assert.equal(u.text, 'codex · 쓴 양만 앎');
  assert.equal(u.detail, '이 실행기는 남은 양을 알려 주지 않습니다. 쓴 양은 AI 계정 화면에서 봅니다.');
  const none = accountLineView(null, fmt);
  assert.equal(none.text, '계정 지정 없음 · CLI 기본 로그인');
  assert.equal(none.badge, null);
});

test('공급자 머리글: 남은 요청 · 토큰, 없는 값은 빠진다', () => {
  const base = { id: 'acc_n', name: 'native-a', runner: 'native', source: 'last_call', last_call_at: NOW, state: null } as const;
  assert.equal(
    accountLineView({ ...base, limits: { kind: 'provider', requests_remaining: 40, requests_limit: 50, tokens_remaining: 9000, tokens_limit: 10000, measured_at: NOW } }, fmt).text,
    'native-a · 남은 요청 40/50 · 남은 토큰 9000/10000',
  );
  assert.equal(
    accountLineView({ ...base, limits: { kind: 'provider', requests_remaining: null, requests_limit: null, tokens_remaining: 9000, tokens_limit: null, measured_at: NOW } }, fmt).text,
    'native-a · 남은 토큰 9000',
  );
});

test('상태: limited는 "한도 대기"와 해제 시각, auth_blocked는 "인증 막힘", probe는 "시험 중"', () => {
  const lim = accountLineView(claude({ kind: 'not_observed' }, { state: { status: 'limited', release_at: NOW + H } }), fmt);
  assert.deepEqual(lim.badge, { label: `한도 대기 · T${NOW + H} 이후`, variant: 'warning' });
  assert.deepEqual(accountLineView(claude({ kind: 'not_observed' }, { state: { status: 'limited', release_at: null } }), fmt).badge, { label: '한도 대기', variant: 'warning' });
  assert.deepEqual(accountLineView(claude({ kind: 'not_observed' }, { state: { status: 'auth_blocked', release_at: null } }), fmt).badge, { label: '인증 막힘', variant: 'error' });
  assert.deepEqual(accountLineView(claude({ kind: 'not_observed' }, { state: { status: 'probe', release_at: null } }), fmt).badge, { label: '시험 중', variant: 'info' });
});

test('source profile이면 자세히에 "아직 부른 적 없음"', () => {
  const v = accountLineView(claude({ kind: 'not_observed' }, { source: 'profile', last_call_at: null }), fmt);
  assert.match(v.detail, /아직 이 대화로 부른 적이 없어 프로필의 기본 계정을 보입니다/);
  assert.doesNotMatch(accountLineView(claude({ kind: 'not_observed' }), fmt).detail, /부른 적이 없어/);
});

test('full: 줄이 잘려도 툴팁에서 볼 수 있게 배지 · 줄 전체를 한 글로', () => {
  const longName = 'claude-very-long-account-name-for-narrow-screen';
  const p = accountLineView({ id: 'acc_n', name: longName, runner: 'native', source: 'last_call', last_call_at: NOW, state: { status: 'limited', release_at: NOW + H }, limits: { kind: 'provider', requests_remaining: 40, requests_limit: 50, tokens_remaining: 9000, tokens_limit: 10000, measured_at: NOW } }, fmt);
  assert.equal(p.full, `한도 대기 · T${NOW + H} 이후 · ${longName} · 남은 요청 40/50 · 남은 토큰 9000/10000`);
  const hidden = accountLineView(claude({ kind: 'observed', five_hour: five(0.1), seven_day: seven(1, 'rejected') }), fmt);
  assert.equal(hidden.full, `7일 창 한도 · claude-a · 5시간 창 10% · T${NOW + 2 * H} 초기화`);
  const plain = accountLineView(claude({ kind: 'unknown' }), fmt);
  assert.equal(plain.full, 'claude-a · 쓴 양만 앎');
  assert.equal(accountLineView(null, fmt).full, '계정 지정 없음 · CLI 기본 로그인');
});

test('계정 이름 말고 다른 계정 값은 글에 나오지 않는다', () => {
  const leaky = { ...claude({ kind: 'unknown' }), identity: 'someone@example.test', config_dir: '/tmp/example/claude-a', key_env: 'MADE_UP_KEY' } as SessionAccount;
  const v = accountLineView(leaky, fmt);
  const all = JSON.stringify(v);
  for (const s of ['someone@example.test', '/tmp/example/claude-a', 'MADE_UP_KEY', 'acc_a']) assert.ok(!all.includes(s), s);
});

test('Codex 관측(status null): 5시간 창 % · 초기화 시각, 강조 없음, 자세히에 7일 창', () => {
  const v = accountLineView({ id: 'acc_c', name: 'codex', runner: 'codex', source: 'last_call', last_call_at: NOW, state: null, limits: { kind: 'observed', five_hour: { ...five(0.11), status: null }, seven_day: { ...seven(0.2), status: null } } }, fmt);
  assert.equal(v.text, `codex · 5시간 창 11% · T${NOW + 2 * H} 초기화`);
  assert.equal(v.tone, 'normal');
  assert.equal(v.toneBadge, null);
  assert.match(v.detail, new RegExp(`7일 창 20% · T${NOW + 3 * D} 초기화`));
});

test('agy 묶음: active_group의 묶음을 줄에, 없으면 사용률이 높은 묶음. 자세히에 모든 묶음과 "초기화 미정"', () => {
  const unused = (observed_at: number) => ({ utilization: 0, resets_at: null, status: null, observed_at });
  const groups = [
    { id: 'gemini', label: 'Gemini', five_hour: unused(NOW - 1000), seven_day: { utilization: 0.51, resets_at: NOW + 3 * D, status: null, observed_at: NOW - 1000 } },
    { id: 'claude_gpt', label: 'Claude · GPT', five_hour: null, seven_day: unused(NOW - 500) },
  ];
  const agy = (active_group?: string) => ({ id: 'acc_g', name: 'agy-a', runner: 'agy', source: 'last_call', last_call_at: NOW, state: null, limits: { kind: 'observed' as const, five_hour: null, seven_day: null, groups, ...(active_group ? { active_group } : {}) } });
  const cg = accountLineView(agy('claude_gpt'), fmt);
  assert.equal(cg.text, 'agy-a · Claude · GPT 7일 창 0%');
  assert.equal(cg.tone, 'normal');
  assert.match(cg.detail, /Gemini 5시간 창 0% · 초기화 미정/);
  assert.match(cg.detail, new RegExp(`Gemini 7일 창 51% · T${NOW + 3 * D} 초기화`));
  assert.match(cg.detail, /Claude · GPT 7일 창 0% · 초기화 미정/);
  assert.match(cg.detail, new RegExp(`CLI 관측 · T${NOW - 500}에 봄\\(마지막 응답 때의 값\\)`));
  const all = JSON.stringify(cg);
  assert.ok(!all.includes('1970') && !all.includes('Tnull') && !all.includes('T0'), all);
  assert.equal(accountLineView(agy('gemini'), fmt).text, 'agy-a · Gemini 5시간 창 0%');
  assert.equal(accountLineView(agy(), fmt).text, 'agy-a · Gemini 5시간 창 0%', '모델을 모르면 사용률이 높은 묶음');
});

test('agy 묶음: 줄에 없는 같은 묶음의 7일 창이 한도면 오류 배지', () => {
  const v = accountLineView({ id: 'acc_g', name: 'agy-a', runner: 'agy', source: 'last_call', last_call_at: NOW, state: null, limits: { kind: 'observed', five_hour: null, seven_day: null, active_group: 'gemini', groups: [
    { id: 'gemini', label: 'Gemini', five_hour: five(0.2), seven_day: seven(1, 'rejected') },
  ] } }, fmt);
  assert.equal(v.text, `agy-a · Gemini 5시간 창 20% · T${NOW + 2 * H} 초기화`);
  assert.equal(v.tone, 'error');
  assert.deepEqual(v.toneBadge, { label: '7일 창 한도', variant: 'error' });
});

test('계정별 작업 실행 사용량 창 칸: 7일 창 관측만 있어도 관측만 보이고 어림값 · 안내로 내려가지 않는다', async () => {
  const { runWindowKind, hasCliLimits } = await import('../web/src/chatSettings.ts');
  assert.equal(runWindowKind({ limits: { five_hour: null, seven_day: seven(0.17) }, window_pct: 12 }), 'observed');
  assert.equal(runWindowKind({ limits: { five_hour: null, seven_day: seven(0.17) }, window_pct: null }), 'observed');
  assert.equal(runWindowKind({ limits: { groups: [{ id: 'gemini', label: 'Gemini', five_hour: null, seven_day: seven(0.5) }] } }), 'observed');
  assert.equal(runWindowKind({ limits: { five_hour: null, seven_day: null }, window_pct: 12 }), 'estimate');
  assert.equal(runWindowKind({ limits: null, window_pct: null, window_cost_unknown_runs: 2 }), 'cost_unknown');
  assert.equal(runWindowKind({ limits: null, window_pct: null }), 'hint');
  assert.equal(hasCliLimits({ five_hour: null, seven_day: null, groups: [] }), false);
});

test('AI 계정 화면 agy 한도 새로고침: 단추 노출 · 단추 글 · 관측 전 글', async () => {
  const { canRefreshLimits, refreshButtonLabel, notObservedLimitsText } = await import('../web/src/chatSettings.ts');
  assert.equal(canRefreshLimits('agy'), true);
  for (const r of ['claude', 'codex', 'native', 'shell', 'fake', null]) assert.equal(canRefreshLimits(r), false);
  assert.equal(refreshButtonLabel(false), '한도 새로고침');
  assert.equal(refreshButtonLabel(true), '읽는 중…');
  assert.equal(notObservedLimitsText('agy'), '한도 관측 전');
  assert.equal(notObservedLimitsText('claude'), '한도 관측 전(실행 뒤에만 읽힘)');
  assert.equal(notObservedLimitsText('codex'), '한도 관측 전(실행 뒤에만 읽힘)');
});

test('AI 계정 화면 agy 한도 새로고침: 결과 배너(성공 · 쿨다운 · 실패 · 예외)', async () => {
  const { refreshBannerView } = await import('../web/src/chatSettings.ts');
  assert.deepEqual(refreshBannerView({ status: 'ok', message: 'agy 한도를 새로고침했습니다(google).' }), { status: 'success', title: 'agy 한도를 새로고침했습니다(google).' });
  assert.deepEqual(refreshBannerView({ status: 'cooldown', retry_after_sec: 42, message: '방금 한도를 읽었습니다. 42초 뒤에 다시 시도하세요.' }), { status: 'warning', title: '방금 한도를 읽었습니다. 42초 뒤에 다시 시도하세요.' });
  assert.deepEqual(refreshBannerView({ status: 'cooldown', retry_after_sec: 15 }), { status: 'warning', title: '방금 한도를 읽었습니다. 15초 뒤에 다시 시도하세요.' });
  assert.deepEqual(refreshBannerView({ status: 'error', message: 'agy 한도 조회가 실패했습니다(종료 코드 1). 터미널에서 agy 로그인 상태를 확인하세요.' }), { status: 'error', title: '한도를 읽지 못했습니다', description: 'agy 한도 조회가 실패했습니다(종료 코드 1). 터미널에서 agy 로그인 상태를 확인하세요.' });
  assert.deepEqual(refreshBannerView(new Error('네트워크 오류')), { status: 'error', title: '한도를 읽지 못했습니다', description: '네트워크 오류' });
});
