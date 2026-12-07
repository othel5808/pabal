// Claude CLI가 실행 중에 알려 주는 계정의 한도 사용률(rate_limit_event)을 읽어 계정마다 창별 마지막 관측으로 남기고 보인다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { world, fake } from './helpers.ts';
import { claudeRateLimits } from '../src/engine/tokens.ts';
import { claudeRunner } from '../src/engine/runners/claude.ts';
import { createTask } from '../src/core/tasks.ts';
import { addAccount, updateAccount } from '../src/core/config.ts';
import { recordRateLimits, runUsageByAccount } from '../src/core/usage.ts';
import { createApp } from '../src/server/server.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
const iris = (home: string, ...args: string[]) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' } });

const FULL = {
  type: 'rate_limit_event',
  rate_limit_info: {
    status: 'allowed_warning', resetsAt: 1764900000, rateLimitType: 'seven_day', utilization: 0.76, overageStatus: 'rejected', isUsingOverage: false,
    unifiedWindows: { five_hour: { utilization: 0.06, resetsAt: 1764830000, status: 'allowed' }, seven_day: { utilization: 0.76, resetsAt: 1764900000, status: 'allowed_warning' } },
  },
  session_id: 'sess-made-up', uuid: 'uuid-made-up',
};

test('읽기: unifiedWindows의 두 창을 읽고 resetsAt(초)을 밀리초로 바꾼다', () => {
  assert.deepEqual(claudeRateLimits(FULL), [
    { window: 'five_hour', utilization: 0.06, resets_at: 1764830000_000, status: 'allowed' },
    { window: 'seven_day', utilization: 0.76, resets_at: 1764900000_000, status: 'allowed_warning' },
  ]);
});

test('읽기: unifiedWindows가 없으면 맨 위 rateLimitType · utilization으로 한 창', () => {
  assert.deepEqual(claudeRateLimits({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: 1764830000, rateLimitType: 'five_hour', utilization: 0.4 } }), [
    { window: 'five_hour', utilization: 0.4, resets_at: 1764830000_000, status: 'allowed' },
  ]);
  assert.deepEqual(claudeRateLimits({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: 1764830000, rateLimitType: 'five_hour' } }), [], '맨 위 utilization이 없으면 읽지 않는다');
  // 5시간 · 7일 말고 다른 창 이름도 버리지 않고 `cli:<이름>`으로 읽는다(계정 사용량 1/4 — 예전에는 버렸다).
  assert.deepEqual(claudeRateLimits({ type: 'rate_limit_event', rate_limit_info: { resetsAt: 1764830000, rateLimitType: 'seven_day_opus', utilization: 0.4 } }), [
    { window: 'cli:seven_day_opus', utilization: 0.4, resets_at: 1764830000_000, status: null },
  ], '다른 창 이름은 cli:<이름>');
});

test('읽기: 맨 위 utilization이 없어도 unifiedWindows에서 읽고, 다른 창은 cli:<이름>으로 · 모르는 칸은 무시한다', () => {
  const ev = {
    type: 'rate_limit_event',
    rate_limit_info: {
      status: 'allowed', resetsAt: 1764830000, rateLimitType: 'five_hour', surpassedThreshold: 0.5,
      unifiedWindows: {
        five_hour: { utilization: 0.1, resetsAt: 1764830000, status: 'allowed', surpassedThreshold: 0.5 },
        seven_day_overage_included: { utilization: 0.9, resetsAt: 1764900000, status: 'allowed' },
      },
    },
  };
  assert.deepEqual(claudeRateLimits(ev), [
    { window: 'five_hour', utilization: 0.1, resets_at: 1764830000_000, status: 'allowed' },
    { window: 'cli:seven_day_overage_included', utilization: 0.9, resets_at: 1764900000_000, status: 'allowed' },
  ]);
});

test('읽기: utilization이 글이거나 resetsAt이 없거나 JSON이 깨졌으면 빈 목록, 예외 없음', () => {
  assert.deepEqual(claudeRateLimits({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: '6%', resetsAt: 1764830000 }, seven_day: { utilization: 0.7 } } } }), []);
  assert.deepEqual(claudeRateLimits('{"type":"rate_limit_event","rate_limit_info":{'), []);
  assert.deepEqual(claudeRateLimits(null), []);
  assert.deepEqual(claudeRateLimits({ type: 'rate_limit_event', rate_limit_info: 'x' }), []);
  assert.deepEqual(claudeRateLimits({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: null, seven_day: 3 } } }), []);
  assert.deepEqual(claudeRateLimits({ type: 'result' }), []);
  const evil = { type: 'rate_limit_event', get rate_limit_info() { throw new Error('boom'); } };
  assert.deepEqual(claudeRateLimits(evil), []);
});

test('claudeRunner: 실행 중 같은 창이 두 번 오면 마지막 관측이 실리고, 실패로 끝나도 실린다. 원래 줄의 다른 칸은 옮기지 않는다', async () => {
  const bin = mkdtempSync(join(tmpdir(), 'iris-rl-bin-'));
  const cwd = mkdtempSync(join(tmpdir(), 'iris-rl-cwd-'));
  const run = async (lines: unknown[], exit: number) => {
    writeFileSync(join(bin, 'claude'), `#!/bin/sh\ncat > /dev/null\n${lines.map((l) => `printf '%s\\n' '${JSON.stringify(l)}'`).join('\n')}\nexit ${exit}\n`);
    chmodSync(join(bin, 'claude'), 0o755);
    return claudeRunner.run({
      mode: 'work', cwd, prompt: 'x', model: null, account: null, profile: { runner: 'claude', runner_args: ['--permission-mode', 'acceptEdits'] }, task: { id: 't', body: '' },
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, logPath: join(cwd, `log-${exit}`), timeoutMs: 10_000, signal: new AbortController().signal, seq: 1,
    });
  };
  try {
    const second = { type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.2, resetsAt: 1764831000, status: 'allowed' } } } };
    const ok = await run([{ type: 'system', subtype: 'init', model: 'm' }, FULL, 'not json', second, { type: 'result', subtype: 'success', is_error: false, result: '끝' }], 0);
    assert.equal(ok.ok, true);
    const byWin = Object.fromEntries((ok.rateLimits ?? []).map((l) => [l.window, l]));
    assert.equal(Object.keys(byWin).length, 2);
    assert.equal(byWin.five_hour.utilization, 0.2, '같은 창은 마지막 관측');
    assert.equal(byWin.five_hour.resets_at, 1764831000_000);
    assert.equal(byWin.seven_day.utilization, 0.76);
    assert.equal(typeof byWin.five_hour.observed_at, 'number');
    assert.deepEqual(Object.keys(byWin.five_hour).sort(), ['observed_at', 'resets_at', 'status', 'utilization', 'window']);

    const failed = await run([FULL, { type: 'result', subtype: 'success', is_error: true, result: 'Claude AI usage limit reached|1893456000' }], 1);
    assert.equal(failed.failureClass, 'rate_limit');
    assert.equal(failed.rateLimits?.length, 2, '한도로 끝나도 싣는다');

    // 관측 줄(rate_limit_event)이 출력에 있어도, 한도와 무관한 오류로 끝나면 한도 실패로 분류하지 않는다.
    const other = await run([FULL, { type: 'result', subtype: 'error_during_execution', is_error: true, result: 'API Error: 500 Internal server error' }], 1);
    assert.equal(other.failureClass, 'error', '관측 줄의 이벤트 이름은 한도 실패의 근거가 아니다');
    assert.equal(other.rateLimits?.length, 2);
    assert.doesNotMatch(other.failureDetail ?? '', /rate_limit_event/);
    const noResult = await run([FULL, 'segfault'], 2);
    assert.equal(noResult.failureClass, 'error', 'result 줄 없이 끝나도 관측 줄로 한도라 하지 않는다');
    assert.doesNotMatch(noResult.failureDetail ?? '', /rate_limit_event/, '실패 설명에 관측 줄을 옮기지 않는다');
    const rejected = await run([{ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', unifiedWindows: { five_hour: { utilization: 1, resetsAt: 1764830000, status: 'rejected' } } } }, { type: 'result', is_error: true, result: 'API Error: 500' }], 1);
    assert.equal(rejected.failureClass, 'error', '한도 판단은 실패 출력으로 한다 — 관측의 status로 하지 않는다');
  } finally {
    rmSync(bin, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('저장: (계정, 창)마다 한 줄. 더 새 관측은 덮어쓰고 더 오래된 관측은 덮어쓰지 않는다. 계정이 없으면 저장하지 않는다', () => {
  const w = world();
  try {
    const id = w.account.id;
    const t = Date.now();
    recordRateLimits(w.db, id, [{ window: 'five_hour', utilization: 0.3, resets_at: t + 3_600_000, status: 'allowed', observed_at: t }]);
    recordRateLimits(w.db, id, [{ window: 'five_hour', utilization: 0.5, resets_at: t + 3_600_000, status: 'allowed_warning', observed_at: t + 1000 }]);
    recordRateLimits(w.db, id, [{ window: 'five_hour', utilization: 0.1, resets_at: t + 3_600_000, status: 'allowed', observed_at: t - 1000 }]);
    const rows = w.db.all('SELECT * FROM account_cli_limits WHERE account_id = ?', id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.utilization, 0.5);
    assert.equal(rows[0]!.status, 'allowed_warning');
    assert.equal(rows[0]!.observed_at, t + 1000);
    recordRateLimits(w.db, null, [{ window: 'seven_day', utilization: 0.3, resets_at: t + 3_600_000, status: 'allowed', observed_at: t }]);
    assert.equal(w.db.get<{ n: number }>('SELECT count(*) AS n FROM account_cli_limits')!.n, 1, '계정 없는 실행은 저장하지 않는다');
  } finally {
    w.cleanup();
  }
});

test('큐 실행: 실행기가 실어 보낸 관측을 엔진이 account_used로 저장하고 iris usage --accounts · API에 보인다. 초기화가 지나면 어림값으로 돌아간다', async () => {
  const w = world({ verify: ['true'], merge_policy: 'approval' });
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  try {
    const t = Date.now();
    const rateLimits = [
      { window: 'five_hour', utilization: 0.06, resets_at: t + 2 * 3_600_000, status: 'allowed', observed_at: t },
      { window: 'seven_day', utilization: 0.76, resets_at: t + 3 * 86_400_000, status: 'allowed_warning', observed_at: t },
    ];
    createTask(w.db, { project: 'demo', title: '관측', body: fake({ work: [{ write: { 'a.txt': '1\n' }, cost: 2, rateLimits }] }) }, 'test');
    await w.engine.drain();
    assert.equal(w.db.get<{ n: number }>('SELECT count(*) AS n FROM account_cli_limits WHERE account_id = ?', w.account.id)!.n, 2);

    let r = iris(w.db.home, 'usage', '--accounts');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /5시간 창 6% \(CLI 관측 · \d\d:\d\d에 봄 · [\d- ]*\d\d:\d\d에 초기화\)/);
    assert.match(r.stdout, /7일 창 76% · 경고 \(CLI 관측 · /);
    assert.match(r.stdout, /\$2\.00 \(API 환산 추정 — 구독은 과금되지 않음\)/, '환산 비용의 꼬리표는 그대로');
    assert.doesNotMatch(r.stdout, /어림값 —/);
    assert.doesNotMatch(r.stdout, /창 크기를 설정하면/, '관측이 있으면 창 크기 안내는 없다');

    r = iris(w.db.home, 'usage', '--accounts', '--json');
    const acc = JSON.parse(r.stdout).accounts.find((x: any) => x.name === 'acc-main');
    assert.equal(acc.limits.five_hour.utilization, 0.06);
    assert.equal(acc.limits.five_hour.resets_at, t + 2 * 3_600_000);
    assert.equal(acc.limits.five_hour.observed_at, t);
    assert.equal(acc.limits.seven_day.status, 'allowed_warning');

    const { port } = await app.listen();
    const api = (await (await fetch(`http://127.0.0.1:${port}/api/accounts/run-usage?since=5h`)).json()) as any;
    assert.equal(api.accounts.find((x: any) => x.name === 'acc-main').limits.seven_day.utilization, 0.76);

    // 초기화가 지난 관측: 5시간 창은 어림값(창 크기가 있을 때), 7일 창은 보이지 않는다.
    w.db.run('UPDATE account_cli_limits SET resets_at = ?', t - 1000);
    updateAccount(w.db, 'acc-main', { usage_window_usd: 20 }, 'test');
    r = iris(w.db.home, 'usage', '--accounts');
    assert.match(r.stdout, /5시간 창 약 10% \(어림값 — 최근 5시간 \$2\.00 \/ 창 \$20\)/);
    assert.doesNotMatch(r.stdout, /\(CLI 관측 ·/);
    assert.doesNotMatch(r.stdout, /7일 창/);
    const stale = runUsageByAccount(w.db, t - 3_600_000).accounts.find((a) => a.name === 'acc-main')!;
    assert.deepEqual(stale.limits, { five_hour: null, seven_day: null });

    // 관측도 창 크기도 없으면 안내 줄.
    updateAccount(w.db, 'acc-main', { usage_window_usd: null }, 'test');
    r = iris(w.db.home, 'usage', '--accounts');
    assert.match(r.stdout, /창 크기를 설정하면 퍼센트를 보입니다/);
    assert.match(r.stdout, /Claude · Codex · agy 계정은 CLI가 알려 준 값/);
  } finally {
    await app.close();
    w.cleanup();
  }
});

test('rejected 관측은 "한도"를 붙인다', () => {
  const w = world();
  try {
    const t = Date.now();
    recordRateLimits(w.db, w.account.id, [{ window: 'five_hour', utilization: 1, resets_at: t + 3_600_000, status: 'rejected', observed_at: t }]);
    const r = iris(w.db.home, 'usage', '--accounts');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /5시간 창 100% · 한도 \(CLI 관측/);
  } finally {
    w.cleanup();
  }
});

test('agy 묶음: iris usage --accounts가 묶음별 창을 보이고, 쓰지 않은 창(resets_at 0)은 "초기화 미정" — 1970 · 창 크기 안내 없음', () => {
  const w = world();
  try {
    const t = Date.now();
    const { account } = addAccount(w.db, { name: 'agy-a', runner: 'agy' }, 'test');
    recordRateLimits(w.db, account.id, [
      { window: 'gemini:five_hour', utilization: 0, resets_at: 0, status: null, observed_at: t },
      { window: 'gemini:seven_day', utilization: 0.51, resets_at: t + 3 * 86_400_000, status: null, observed_at: t },
      { window: 'claude_gpt:seven_day', utilization: 0, resets_at: 0, status: null, observed_at: t },
    ]);
    const r = iris(w.db.home, 'usage', '--accounts');
    assert.equal(r.status, 0, r.stderr);
    const block = r.stdout.split('agy-a')[1]!.split('\n\n')[0]!;
    assert.match(block, /Gemini 5시간 창 0% \(CLI 관측 · [\d- ]*\d\d:\d\d에 봄 · 초기화 미정\)/);
    assert.match(block, /Gemini 7일 창 51% \(CLI 관측 · .*에 초기화\)/);
    assert.match(block, /Claude · GPT 7일 창 0% \(CLI 관측 · .* · 초기화 미정\)/);
    assert.doesNotMatch(r.stdout, /1970|01-01/);
    assert.doesNotMatch(block, /창 크기를 설정하면/);
    assert.match(r.stdout, /Claude · Codex · agy 계정은 CLI가 알려 준 값/);
  } finally {
    w.cleanup();
  }
});

test('7일 창 관측만 남은 계정: iris usage --accounts가 관측만 보이고 5시간 어림값 · 창 크기 안내를 섞지 않는다', () => {
  const w = world();
  try {
    const t = Date.now();
    const { account } = addAccount(w.db, { name: 'codex-7d', runner: 'codex', usage_window_usd: 10 } as any, 'test');
    recordRateLimits(w.db, account.id, [{ window: 'seven_day', utilization: 0.17, resets_at: t + 3 * 86_400_000, status: 'allowed', observed_at: t }]);
    const { account: plain } = addAccount(w.db, { name: 'codex-7d-plain', runner: 'codex' }, 'test');
    recordRateLimits(w.db, plain.id, [{ window: 'seven_day', utilization: 0.2, resets_at: t + 3 * 86_400_000, status: 'allowed', observed_at: t }]);
    const r = iris(w.db.home, 'usage', '--accounts');
    assert.equal(r.status, 0, r.stderr);
    const block = r.stdout.split('codex-7d ')[1]!.split('\n\n')[0]!;
    assert.match(block, /7일 창 17% \(CLI 관측 · /);
    assert.doesNotMatch(block, /5시간 창 약|창 크기를 설정하면|셈할 수 없음/);
    const plainBlock = r.stdout.split('codex-7d-plain')[1]!.split('\n\n')[0]!;
    assert.match(plainBlock, /7일 창 20% \(CLI 관측 · /);
    assert.doesNotMatch(plainBlock, /5시간 창 약|창 크기를 설정하면/);
  } finally {
    w.cleanup();
  }
});

test('iris account usage: "알려 준 한도" 칸에 CLI 관측 사용률 · 관측 전 · 알려 주지 않음', () => {
  const w = world();
  try {
    const t = Date.now();
    const add = (name: string, runner: string, extra: Record<string, unknown> = {}) => addAccount(w.db, { name, runner, ...extra } as any, 'test').account.id;
    const cl = add('claude-a', 'claude');
    const cx = add('codex-a', 'codex');
    const ag = add('agy-a', 'agy');
    add('codex-b', 'codex');
    add('shell-a', 'shell', { command: 'true' });
    recordRateLimits(w.db, cl, [
      { window: 'five_hour', utilization: 0.11, resets_at: t + 3_600_000, status: 'allowed', observed_at: t },
      { window: 'seven_day', utilization: 0.17, resets_at: t + 86_400_000, status: 'allowed_warning', observed_at: t },
    ]);
    recordRateLimits(w.db, cx, [
      { window: 'five_hour', utilization: 0.4, resets_at: t + 3_600_000, status: null, observed_at: t },
      { window: 'seven_day', utilization: 1, resets_at: t + 86_400_000, status: 'rejected', observed_at: t },
    ]);
    recordRateLimits(w.db, ag, [
      { window: 'gemini:five_hour', utilization: 0, resets_at: 0, status: null, observed_at: t },
      { window: 'gemini:seven_day', utilization: 0.51, resets_at: t + 86_400_000, status: null, observed_at: t },
      { window: 'claude_gpt:seven_day', utilization: 0, resets_at: 0, status: null, observed_at: t },
    ]);
    const r = iris(w.db.home, 'account', 'usage');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /알려 준 한도/);
    assert.doesNotMatch(r.stdout, /공급자가 알려 준 한도/);
    const line = (name: string) => r.stdout.split('\n').find((l) => l.includes(name)) ?? '';
    assert.match(line('claude-a'), /5시간 11% · 7일 17% · 경고/);
    assert.match(line('codex-a'), /5시간 40% · 7일 100% · 한도/);
    assert.match(line('agy-a'), /Gemini 5시간 0% · 7일 51% \/ Claude · GPT 7일 0%/);
    assert.match(line('codex-b'), /관측 전/);
    assert.match(line('shell-a'), /알려 주지 않음/);
    assert.doesNotMatch(r.stdout, /1970/);
  } finally {
    w.cleanup();
  }
});
