// Claude CLI의 rate_limit_event에 5시간 · 7일 말고 다른 창(모델별 주간 — seven_day_opus 등, 그 밖의 종류)이 와도 버리지 않고
// account_cli_limits에 `cli:<원래 창 이름>`으로 저장해 accountCliLimits · 요약(accountSummary) · iris account usage · iris usage --accounts에 보인다.
// 창 이름은 Claude Code 2.1.330 실행 파일에 든 이름(seven_day_opus · seven_day_sonnet · seven_day_overage_included 등)을 따랐다. 값은 지어낸 것이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world } from './helpers.ts';
import { claudeRateLimits, rateLimitCollector } from '../src/engine/tokens.ts';
import { addAccount } from '../src/core/config.ts';
import { accountCliLimits, accountSummary, recordRateLimits } from '../src/core/usage.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
const iris = (home: string, ...args: string[]) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' } });

const H = 3_600_000;
const D = 86_400_000;

/** 5시간 · 7일 · 모델별 주간(opus) · 그 밖의 종류(Iris가 모르는 이름 둘)가 함께 실린 사건. resetsAt은 초 단위. */
const ev = (baseSec: number) => ({
  type: 'rate_limit_event',
  rate_limit_info: {
    status: 'allowed', resetsAt: baseSec + 3600, rateLimitType: 'five_hour',
    unifiedWindows: {
      five_hour: { utilization: 0.1, resetsAt: baseSec + 3600, status: 'allowed' },
      seven_day: { utilization: 0.4, resetsAt: baseSec + 3 * 86400, status: 'allowed' },
      seven_day_opus: { utilization: 0.7, resetsAt: baseSec + 2 * 86400, status: 'allowed_warning' },
      seven_day_overage_included: { utilization: 0.2, resetsAt: baseSec + 4 * 86400, status: 'allowed' },
      made_up_window: { utilization: 0.05, resetsAt: baseSec + 86400 },
    },
  },
  session_id: 'sess-made-up', uuid: 'uuid-made-up',
});

test('읽기: 네 종류(5시간 · 7일 · 모델별 주간 · 모르는 창)를 모두 읽는다 — 모르는 창은 `cli:<이름>`', () => {
  const got = claudeRateLimits(ev(1_900_000_000));
  assert.deepEqual(got.map((o) => o.window).sort(), ['cli:made_up_window', 'cli:seven_day_opus', 'cli:seven_day_overage_included', 'five_hour', 'seven_day']);
  const opus = got.find((o) => o.window === 'cli:seven_day_opus')!;
  assert.deepEqual(opus, { window: 'cli:seven_day_opus', utilization: 0.7, resets_at: (1_900_000_000 + 2 * 86400) * 1000, status: 'allowed_warning' });
  assert.equal(got.find((o) => o.window === 'cli:made_up_window')!.status, null);
});

test('읽기: unifiedWindows가 없으면 맨 위 rateLimitType이 모르는 이름이어도 그 이름으로 한 창', () => {
  assert.deepEqual(claudeRateLimits({ type: 'rate_limit_event', rate_limit_info: { resetsAt: 1764830000, rateLimitType: 'seven_day_sonnet', utilization: 0.4, status: 'allowed' } }), [
    { window: 'cli:seven_day_sonnet', utilization: 0.4, resets_at: 1764830000_000, status: 'allowed' },
  ]);
});

test('읽기: 꼴이 틀린 창만 빠지고 나머지는 읽힌다 · 예외 없음', () => {
  const got = claudeRateLimits({
    type: 'rate_limit_event',
    rate_limit_info: {
      unifiedWindows: {
        five_hour: { utilization: 0.1, resetsAt: 1764830000, status: 'allowed' },
        seven_day: { utilization: '40%', resetsAt: 1764900000 },
        seven_day_opus: { utilization: 0.3 },
        seven_day_sonnet: { utilization: 0.6, resetsAt: 1764900000 },
        weird: null,
        '': { utilization: 0.5, resetsAt: 1764900000 },
      },
    },
  });
  assert.deepEqual(got.map((o) => o.window).sort(), ['cli:seven_day_sonnet', 'five_hour']);
  assert.doesNotThrow(() => claudeRateLimits({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: [1, 2] } }));
});

test('읽기: 이름이 무엇이든(콜론 · 공백 · 기호 · 한글 · 긴 이름) 값이 맞으면 이름을 그대로 살려 읽는다', () => {
  const got = claudeRateLimits({
    type: 'rate_limit_event',
    rate_limit_info: {
      unifiedWindows: {
        'overage:extra': { utilization: 0.3, resetsAt: 1764900000, status: 'allowed' },
        'bad name!': { utilization: 0.5, resetsAt: 1764900000 },
        '주간 한도': { utilization: 0.6, resetsAt: 1764900000 },
        ['x'.repeat(300)]: { utilization: 0.7, resetsAt: 1764900000 },
        'esc\u001b[31mred\u0007': { utilization: 0.8, resetsAt: 1764900000 },
      },
    },
  });
  const names = got.map((o) => o.window);
  assert.ok(names.includes('cli:overage:extra'), '콜론이 든 이름');
  assert.ok(names.includes('cli:bad name!'), '공백 · 기호');
  assert.ok(names.includes('cli:주간 한도'), '한글');
  assert.ok(names.includes(`cli:${'x'.repeat(300)}`), '긴 이름도 줄이지 않고 그대로');
  // 제어 문자는 터미널을 흔들 수 있어 \uXXXX 글로 바꿔 살린다(버리지 않는다).
  assert.ok(names.includes('cli:esc\\u001b[31mred\\u0007'), JSON.stringify(names));
  assert.equal(got.length, 5);
  // 바꿔 쓴 글이 원래 글과 겹치지 않는다: 제어 문자와 그 글을 그대로 적은 이름은 서로 다른 창이다(역슬래시도 \\로).
  const esc = claudeRateLimits({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: {
    'a\u0001': { utilization: 0.1, resetsAt: 1764900000 },
    'a\\u0001': { utilization: 0.2, resetsAt: 1764900000 },
  } } }).map((o) => o.window);
  assert.equal(new Set(esc).size, 2, JSON.stringify(esc));
  // rateLimitType 하나만 올 때도 같다.
  assert.deepEqual(claudeRateLimits({ type: 'rate_limit_event', rate_limit_info: { rateLimitType: 'overage:extra', utilization: 0.2, resetsAt: 1764830000 } }).map((o) => o.window), ['cli:overage:extra']);
});

test('저장 · 요약 · 터미널: 콜론이 든 모르는 이름(overage:extra)도 그대로 저장되고 others · 출력에 나온다', () => {
  const w = world();
  try {
    const T = 1_900_000_000_000;
    const { account } = addAccount(w.db, { name: 'claude-o', runner: 'claude' }, 'test');
    const col = rateLimitCollector();
    col.see({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: {
      five_hour: { utilization: 0.1, resetsAt: T / 1000 + 3600 },
      'overage:extra': { utilization: 0.3, resetsAt: T / 1000 + 86400, status: 'allowed' },
    } } }, T - 1000);
    recordRateLimits(w.db, account.id, col.list());
    assert.deepEqual(w.db.all('SELECT window FROM account_cli_limits WHERE account_id = ? ORDER BY window', account.id).map((r) => r.window), ['cli:overage:extra', 'five_hour']);
    assert.deepEqual(accountCliLimits(w.db, account.id, T).others!.map((o) => [o.window, o.model, o.utilization]), [['overage:extra', null, 0.3]]);
    const a = accountSummary(w.db, T).accounts.find((x) => x.name === 'claude-o')!;
    assert.deepEqual(a.others!.map((o) => [o.window, o.remaining_pct]), [['overage:extra', 70]]);

    // 터미널은 실제 시계로 초기화 전인지 보므로, 먼 미래의 초기화 시각으로 한 번 더 넣는다.
    const far = Date.now() + 365 * D;
    recordRateLimits(w.db, account.id, [{ window: 'cli:overage:extra', utilization: 0.3, resets_at: far, status: 'allowed', observed_at: T }]);
    let r = iris(w.db.home, 'account', 'usage');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout.replace(/\s+/g, ' '), /overage:extra 30%/);
    r = iris(w.db.home, 'usage', '--accounts');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout.split('claude-o')[1]!, /overage:extra 30% \(CLI 관측 · /);
  } finally {
    w.cleanup();
  }
});

test('저장 · 요약 · 터미널: 앞 200자가 같고 뒤가 다른 두 긴 이름은 서로 다른 창으로 둘 다 저장 · 표시된다', () => {
  const w = world();
  try {
    const T = 1_900_000_000_000;
    const { account } = addAccount(w.db, { name: 'claude-long', runner: 'claude' }, 'test');
    const head = 'w'.repeat(200);
    // 요약은 넣어 준 시계(T)로, 터미널은 실제 시계로 보므로 둘 다보다 먼 초기화 시각.
    const far = Math.max(T, Date.now()) + 365 * D;
    const col = rateLimitCollector();
    col.see({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: {
      [`${head}_alpha`]: { utilization: 0.11, resetsAt: far / 1000 },
      [`${head}_beta`]: { utilization: 0.22, resetsAt: far / 1000 },
    } } }, T - 1000);
    recordRateLimits(w.db, account.id, col.list());
    assert.deepEqual(w.db.all('SELECT window, utilization FROM account_cli_limits WHERE account_id = ? ORDER BY window', account.id).map((r) => [r.window, r.utilization]), [
      [`cli:${head}_alpha`, 0.11],
      [`cli:${head}_beta`, 0.22],
    ]);
    assert.deepEqual(accountCliLimits(w.db, account.id, T).others!.map((o) => [o.window, o.utilization]), [[`${head}_alpha`, 0.11], [`${head}_beta`, 0.22]]);
    const a = accountSummary(w.db, T).accounts.find((x) => x.name === 'claude-long')!;
    assert.deepEqual(a.others!.map((o) => [o.window, o.remaining_pct]), [[`${head}_alpha`, 89], [`${head}_beta`, 78]]);
    const r = iris(w.db.home, 'account', 'usage');
    assert.equal(r.status, 0, r.stderr);
    const out = r.stdout.replace(/\s+/g, ' ');
    assert.ok(out.includes(`${head}_alpha 11%`), out);
    assert.ok(out.includes(`${head}_beta 22%`), out);
  } finally {
    w.cleanup();
  }
});

test('저장 · accountCliLimits · accountSummary: 모델별 주간은 fable 항목(모델마다 하나), 그 밖의 종류는 others에 창 이름 그대로', () => {
  const w = world();
  try {
    const T = 1_900_000_000_000;
    const { account } = addAccount(w.db, { name: 'claude-x', runner: 'claude' }, 'test');
    const col = rateLimitCollector();
    col.see(ev(T / 1000), T - 1000);
    recordRateLimits(w.db, account.id, col.list());
    const rows = w.db.all('SELECT window FROM account_cli_limits WHERE account_id = ? ORDER BY window', account.id).map((r) => r.window);
    assert.deepEqual(rows, ['cli:made_up_window', 'cli:seven_day_opus', 'cli:seven_day_overage_included', 'five_hour', 'seven_day'], '네 종류 모두 저장');

    const cli = accountCliLimits(w.db, account.id, T);
    assert.equal(cli.five_hour!.utilization, 0.1);
    assert.equal(cli.seven_day!.utilization, 0.4);
    assert.deepEqual(cli.others!.map((o) => [o.window, o.model, o.utilization]), [
      ['made_up_window', null, 0.05],
      ['seven_day_opus', 'opus', 0.7],
      ['seven_day_overage_included', null, 0.2],
    ]);
    assert.equal(cli.others![1]!.resets_at, T + 2 * D);
    assert.equal(cli.others![1]!.observed_at, T - 1000);

    const a = accountSummary(w.db, T).accounts.find((x) => x.name === 'claude-x')!;
    assert.deepEqual(a.items.map((i) => i.key), ['quota', 'weekly', 'fable']);
    const fable = a.items.find((i) => i.key === 'fable')!;
    assert.deepEqual(fable, { key: 'fable', group: null, remaining_pct: 30, basis: 'cli_observed', resets_at: T + 2 * D, observed_at: T - 1000, model: 'opus', window: 'seven_day_opus' });
    assert.deepEqual(a.others!.map((o) => [o.window, o.remaining_pct, o.basis, o.resets_at, o.observed_at]), [
      ['made_up_window', 95, 'cli_observed', T + D, T - 1000],
      ['seven_day_overage_included', 80, 'cli_observed', T + 4 * D, T - 1000],
    ]);

    // 모델이 둘이면 fable 항목이 모델마다 하나(창 이름 순).
    recordRateLimits(w.db, account.id, [{ window: 'cli:seven_day_sonnet', utilization: 0.25, resets_at: T + D, status: 'allowed', observed_at: T }]);
    const two = accountSummary(w.db, T).accounts.find((x) => x.name === 'claude-x')!;
    assert.deepEqual(two.items.filter((i) => i.key === 'fable').map((i) => [i.model, i.remaining_pct]), [['opus', 30], ['sonnet', 75]]);
  } finally {
    w.cleanup();
  }
});

test('관측이 없으면 지어내지 않는다: fable 항목은 값 null · 까닭 not_observed, others는 싣지 않는다', () => {
  const w = world();
  try {
    const T = 1_900_000_000_000;
    const { account } = addAccount(w.db, { name: 'claude-y', runner: 'claude' }, 'test');
    recordRateLimits(w.db, account.id, [{ window: 'five_hour', utilization: 0.1, resets_at: T + H, status: 'allowed', observed_at: T }]);
    assert.equal(accountCliLimits(w.db, account.id, T).others, undefined);
    const a = accountSummary(w.db, T).accounts.find((x) => x.name === 'claude-y')!;
    const fable = a.items.find((i) => i.key === 'fable')!;
    assert.deepEqual(fable, { key: 'fable', group: null, remaining_pct: null, basis: null, resets_at: null, observed_at: null, model: null, window: null, unknown_reason: 'not_observed' });
    assert.equal('others' in a, false);
  } finally {
    w.cleanup();
  }
});

test('iris account usage · iris usage --accounts: 모델별 주간과 그 밖의 종류가 창 이름으로 보인다', () => {
  const w = world();
  try {
    const t = Date.now();
    const { account } = addAccount(w.db, { name: 'claude-z', runner: 'claude' }, 'test');
    recordRateLimits(w.db, account.id, [
      { window: 'five_hour', utilization: 0.11, resets_at: t + H, status: 'allowed', observed_at: t },
      { window: 'seven_day', utilization: 0.17, resets_at: t + D, status: 'allowed', observed_at: t },
      { window: 'cli:seven_day_opus', utilization: 0.7, resets_at: t + 2 * D, status: 'allowed_warning', observed_at: t },
      { window: 'cli:made_up_window', utilization: 0.05, resets_at: t + D, status: null, observed_at: t },
    ]);
    let r = iris(w.db.home, 'account', 'usage');
    assert.equal(r.status, 0, r.stderr);
    const flat = r.stdout.replace(/\s+/g, ' ');
    assert.match(flat, /5시간 11% · 7일 17%/);
    assert.match(flat, /opus 주간 70% · 경고/);
    assert.match(flat, /made_up_window 5%/);

    r = iris(w.db.home, 'usage', '--accounts');
    assert.equal(r.status, 0, r.stderr);
    const block = r.stdout.split('claude-z')[1]!.split('\n\n')[0]!;
    assert.match(block, /opus 주간 창 70% · 경고 \(CLI 관측 · /);
    assert.match(block, /made_up_window 5% \(CLI 관측 · /);
  } finally {
    w.cleanup();
  }
});
