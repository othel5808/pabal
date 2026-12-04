// 실행마다 토큰 사용량을 남기고, 작업 상세 · 계정별 요약에 달러 · 토큰 · 퍼센트로 보인다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, fake } from './helpers.ts';
import { claudeResultUsage, codexTurnUsage, usageFromLog } from '../src/engine/tokens.ts';
import { createTask, taskDetail } from '../src/core/tasks.ts';
import { addAccount, updateAccount } from '../src/core/config.ts';
import { listEvents } from '../src/core/events.ts';
import { fmtTokens } from '../src/core/util.ts';
import { createApp } from '../src/server/server.ts';
import { readableLine } from '../src/engine/logview.ts';
import { accountUsage, runUsageByAccount } from '../src/core/usage.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
const iris = (home: string, ...args: string[]) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' } });

const MU = {
  'claude-opus-x': { inputTokens: 100, outputTokens: 2000, cacheReadInputTokens: 40_000_000, cacheCreationInputTokens: 300_000, costUSD: 9 },
  'claude-haiku-x': { inputTokens: 20, outputTokens: 500, cacheReadInputTokens: 1_000_000, cacheCreationInputTokens: 40_000, costUSD: 1 },
};

test('Claude 결과 줄: 같은 modelUsage 블록이 한 줄에 두 번 실려도 한 번만 세고, 모델 둘을 더한다', () => {
  const ev = { type: 'result', subtype: 'success', num_turns: 207, total_cost_usd: 10, modelUsage: MU, result: `요약 "modelUsage":${JSON.stringify(MU)}`, extra: { modelUsage: MU } };
  const line = JSON.stringify(ev);
  assert.equal(line.split('modelUsage').length - 1, 3, '시험 줄에 같은 블록이 여러 번 실려 있다');
  assert.equal(line.split('cacheReadInputTokens":40000000').length - 1, 2, '정규식으로 세면 두 번 셀 블록이 있다');
  assert.deepEqual(claudeResultUsage(JSON.parse(line)), { input: 120, cacheWrite: 340_000, cacheRead: 41_000_000, output: 2500 });
  assert.deepEqual(usageFromLog(`{"type":"system","subtype":"init","model":"m"}\n${line}\n`), { input: 120, cacheWrite: 340_000, cacheRead: 41_000_000, output: 2500 });
});

test('Codex 결과 줄: 여러 번 나오면 더하고, 새 입력은 캐시된 것을 뺀 값이다', () => {
  const t1 = { type: 'turn.completed', usage: { input_tokens: 1000, cached_input_tokens: 800, cache_write_input_tokens: 50, output_tokens: 70 } };
  const t2 = { type: 'turn.completed', usage: { input_tokens: 3000, cached_input_tokens: 2500, output_tokens: 30 } };
  assert.deepEqual(codexTurnUsage(t1), { input: 200, cacheWrite: 50, cacheRead: 800, output: 70 });
  assert.deepEqual(usageFromLog([JSON.stringify({ type: 'thread.started' }), JSON.stringify(t1), JSON.stringify(t2)].join('\n')), { input: 700, cacheWrite: 50, cacheRead: 3300, output: 100 });
});

test('결과 줄이 없으면 빈 값(0이 아니다)', () => {
  assert.equal(usageFromLog('{"type":"system","subtype":"init"}\n그냥 글\n{"type":"assistant","message":{"content":[]}}\n'), null);
  assert.equal(usageFromLog(''), null);
  assert.equal(claudeResultUsage({ type: 'result', subtype: 'success' }), null);
});

test('토큰 표기: 1.2M · 340k', () => {
  assert.equal(fmtTokens(1_234_567), '1.2M');
  assert.equal(fmtTokens(340_200), '340k');
  assert.equal(fmtTokens(999), '999');
  assert.equal(fmtTokens(999_700), '1.0M');
});

test('가짜 작업자가 사용량을 실어 끝나면 runs에 저장되고 iris task show · API에 보인다. 알려 주지 않은 실행은 비어 있다', async () => {
  const w = world({ verify: ['true'], merge_policy: 'approval' });
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  try {
    const usage = { input: 1200, cacheWrite: 340_000, cacheRead: 1_234_567, output: 5600 };
    const { task } = createTask(w.db, { project: 'demo', title: '사용량', body: fake({ work: [{ write: { 'a.txt': '1\n' }, usage, cost: 0.42, steps: 3 }] }) }, 'test');
    const { task: plain } = createTask(w.db, { project: 'demo', title: '모름', body: fake({ work: [{ write: { 'b.txt': '1\n' } }] }) }, 'test');
    await w.engine.drain();
    const run = w.db.get("SELECT * FROM runs WHERE task_id = ? AND stage = 'work'", task.id)!;
    assert.equal(run.tokens_in, 1200);
    assert.equal(run.tokens_cache_write, 340_000);
    assert.equal(run.tokens_cache_read, 1_234_567);
    assert.equal(run.tokens_out, 5600);
    assert.equal(run.cost_usd, 0.42);
    assert.equal(run.steps, 3);
    const none = w.db.get("SELECT * FROM runs WHERE task_id = ? AND stage = 'work'", plain.id)!;
    assert.deepEqual([none.tokens_in, none.tokens_cache_write, none.tokens_cache_read, none.tokens_out], [null, null, null, null], '알려 주지 않으면 0으로 채우지 않는다');

    const r = iris(w.db.home, 'task', 'show', task.id);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /걸음/);
    assert.match(r.stdout, /\$0\.42/);
    assert.match(r.stdout, /1\.2M/);
    assert.match(r.stdout, /340k/);
    assert.match(r.stdout, /API 환산 추정 — 구독은 과금되지 않음/);

    const { port } = await app.listen();
    const res = await fetch(`http://127.0.0.1:${port}/api/tasks/${task.id}`);
    const d = (await res.json()) as any;
    const apiRun = d.runs.find((x: any) => x.stage === 'work');
    assert.deepEqual([apiRun.tokens_in, apiRun.tokens_cache_write, apiRun.tokens_cache_read, apiRun.tokens_out, apiRun.steps], [1200, 340_000, 1_234_567, 5600, 3]);
  } finally {
    await app.close();
    w.cleanup();
  }
});

test('iris usage --accounts: 창 크기가 있으면 퍼센트, 없으면 안내 줄. 환산 비용에는 늘 꼬리표가 붙는다', async () => {
  const w = world({ verify: ['true'], merge_policy: 'approval' });
  try {
    const big = { input: 10, cacheWrite: 20, cacheRead: 49_300_000, output: 30 };
    createTask(w.db, { project: 'demo', title: '큰 실행', body: fake({ work: [{ write: { 'a.txt': '1\n' }, usage: big, cost: 3, steps: 5 }] }) }, 'test');
    createTask(w.db, { project: 'demo', title: '작은 실행', body: fake({ work: [{ write: { 'b.txt': '1\n' }, usage: { input: 1, cacheWrite: 2, cacheRead: 1000, output: 3 }, cost: 1 }] }) }, 'test');
    await w.engine.drain();

    let r = iris(w.db.home, 'usage', '--accounts');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /acc-main/);
    assert.match(r.stdout, /실행 2건/);
    assert.match(r.stdout, /\$4\.00 \(API 환산 추정 — 구독은 과금되지 않음\)/);
    assert.match(r.stdout, /49\.3M/);
    assert.match(r.stdout, /큰 실행 · 5걸음 · 캐시 읽기 49\.3M/);
    assert.match(r.stdout, /창 크기를 설정하면 퍼센트를 보입니다/);
    assert.doesNotMatch(r.stdout, /5시간 창 약/);

    updateAccount(w.db, 'acc-main', { usage_window_usd: 20 }, 'test');
    r = iris(w.db.home, 'usage', '--accounts', '--since', '24h');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /5시간 창 약 20% \(어림값 — 최근 5시간 \$4\.00 \/ 창 \$20\)/);
    assert.match(r.stdout, /API 환산 추정 — 구독은 과금되지 않음/);
    assert.doesNotMatch(r.stdout, /창 크기를 설정하면/);

    r = iris(w.db.home, 'account', 'set', 'acc-main', '--usage-window-usd', 'none');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(w.db.get("SELECT usage_window_usd FROM accounts WHERE name = 'acc-main'")!.usage_window_usd, null);
    r = iris(w.db.home, 'account', 'set', 'acc-main', '--usage-window-usd', '40');
    assert.equal(r.status, 0, r.stderr);
    r = iris(w.db.home, 'usage', '--accounts', '--json');
    const rows = JSON.parse(r.stdout).accounts;
    const acc = rows.find((x: any) => x.name === 'acc-main');
    assert.equal(acc.runs, 2);
    assert.equal(acc.window_pct, 10);
    assert.equal(acc.tokens.cache_read, 49_301_000);
    assert.equal(acc.top[0].title, '큰 실행');

    r = iris(w.db.home, 'usage', '--accounts', '--since', '어제');
    assert.notEqual(r.status, 0, '읽을 수 없는 시각은 거부한다');
  } finally {
    w.cleanup();
  }
});

test('150걸음을 넘긴 실행은 run.long 이벤트가 한 번만 남고 작업 상세에 안내가 보인다. 실행은 끊지 않는다', async () => {
  const w = world({ verify: ['true'], merge_policy: 'approval' });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: '긴 실행', body: fake({ work: [{ write: { 'a.txt': '1\n' }, steps: 151, usage: { input: 1, cacheWrite: 1, cacheRead: 49_300_000, output: 1 } }] }) }, 'test');
    const { task: short } = createTask(w.db, { project: 'demo', title: '짧은 실행', body: fake({ work: [{ write: { 'b.txt': '1\n' }, steps: 150 }] }) }, 'test');
    await w.engine.drain();
    const long = listEvents(w.db, { task_id: task.id }).filter((e) => e.type === 'run.long');
    assert.equal(long.length, 1);
    assert.match(long[0]!.message, /151걸음/);
    assert.equal(listEvents(w.db, { task_id: short.id }).filter((e) => e.type === 'run.long').length, 0, '150걸음은 넘긴 것이 아니다');
    const run = taskDetail(w.db, task.id).runs.find((x: any) => x.stage === 'work');
    assert.equal(run.status, 'ok', '끊지 않는다');
    assert.equal(run.long_note, '이 실행은 151걸음 · 캐시 읽기 49.3M — 작업을 나누면 줄어듭니다');
    const r = iris(w.db.home, 'task', 'show', task.id);
    assert.match(r.stdout, /이 실행은 151걸음 · 캐시 읽기 49\.3M — 작업을 나누면 줄어듭니다/);
  } finally {
    w.cleanup();
  }
});

test('사람이 읽는 Claude 로그의 환산 비용에도 꼬리표가 붙는다', () => {
  const line = readableLine(JSON.stringify({ type: 'result', subtype: 'success', num_turns: 3, total_cost_usd: 1.5, modelUsage: MU }))!;
  assert.match(line, /환산 비용 \$1\.50 \(API 환산 추정 — 구독은 과금되지 않음\)/);
  assert.doesNotMatch(readableLine(JSON.stringify({ type: 'result', subtype: 'success', num_turns: 3 }))!, /환산/, '비용이 없으면 꼬리표도 없다');
});

test('창 크기가 있어도 환산 비용을 알려 주지 않은 실행이 창 안에 있으면 0%로 보이지 않고 셀 수 없다고 보인다', async () => {
  const w = world({ verify: ['true'], merge_policy: 'approval' });
  try {
    // 비용을 알려 주지 않는 실행(Codex 같은): 토큰만 있다.
    createTask(w.db, { project: 'demo', title: '비용 모름', body: fake({ work: [{ write: { 'a.txt': '1\n' }, usage: { input: 5, cacheWrite: 0, cacheRead: 900, output: 7 } }] }) }, 'test');
    await w.engine.drain();
    updateAccount(w.db, 'acc-main', { usage_window_usd: 20 }, 'test');
    const acc = runUsageByAccount(w.db, Date.now() - 3_600_000).accounts.find((a) => a.name === 'acc-main')!;
    assert.equal(acc.window_pct, null, '비용을 모르면 퍼센트를 셈하지 않는다');
    assert.equal(acc.window_cost_unknown_runs, 1);
    const r = iris(w.db.home, 'usage', '--accounts');
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /창의 약 0%/);
    assert.match(r.stdout, /창의 퍼센트를 셈할 수 없음 — 환산 비용을 알려 주지 않은 실행 1건/);
    assert.doesNotMatch(r.stdout, /창 크기를 설정하면/);
  } finally {
    w.cleanup();
  }
});

test('걸음 수만 기록되고 토큰 · 비용이 없는 실행도 가장 많이 쓴 실행에 들고, 모르는 값은 빈 값이다', async () => {
  const w = world({ verify: ['true'], merge_policy: 'approval' });
  try {
    createTask(w.db, { project: 'demo', title: '걸음만', body: fake({ work: [{ write: { 'a.txt': '1\n' }, steps: 40 }] }) }, 'test');
    await w.engine.drain();
    const acc = runUsageByAccount(w.db, Date.now() - 3_600_000).accounts.find((a) => a.name === 'acc-main')!;
    assert.equal(acc.top.length, 1);
    assert.equal(acc.top[0].title, '걸음만');
    assert.equal(acc.top[0].steps, 40);
    assert.equal(acc.top[0].cache_read, null);
    assert.equal(acc.top[0].cost_usd, null);
    const r = iris(w.db.home, 'usage', '--accounts');
    assert.match(r.stdout, /걸음만 · 40걸음 · 캐시 읽기 -/);
  } finally {
    w.cleanup();
  }
});

test('구독 계정의 작업 실행 수는 오늘 · 7일 · 30일마다 따로 센다(7일 칸에도 작업 실행이 보인다)', () => {
  const w = world({ verify: ['true'] });
  try {
    const { account } = addAccount(w.db, { name: 'sub-claude', runner: 'claude' }, 'test');
    const { task } = createTask(w.db, { project: 'demo', title: '사용량' }, 'test');
    const day = 86_400_000;
    const t0 = new Date(); t0.setHours(0, 0, 0, 0);
    const put = (id: string, at: number, cost: number) =>
      w.db.run("INSERT INTO runs (id, task_id, stage, attempt, status, started_at, log_path, account_used, cost_usd) VALUES (?, ?, 'work', 1, 'done', ?, ?, ?, ?)", id, task.id, at, join(w.db.home, `${id}.log`), account.id, cost);
    put('run_today', t0.getTime() + 60_000, 1.25);
    put('run_3d', t0.getTime() - 3 * day, 0.5);
    put('run_10d', t0.getTime() - 10 * day, 2);
    const u = accountUsage(w.db).find((a) => a.id === account.id)!;
    assert.equal(u.cli_runs.today.n, 1);
    assert.equal(u.cli_runs.today.cost, 1.25);
    assert.equal(u.cli_runs.week?.n, 2, '7일 안의 작업 실행');
    assert.equal(u.cli_runs.week.cost, 1.75);
    assert.equal(u.cli_runs.month.n, 3);
    assert.equal(u.cli_runs.month.cost, 3.75);
    const r = iris(w.db.home, 'account', 'usage');
    assert.equal(r.status, 0, r.stderr);
    const line = r.stdout.split('\n').find((l) => l.includes('sub-claude'))!;
    assert.ok(line, r.stdout);
    // 오늘 · 7일 · 30일 칸이 차례로 있다.
    assert.match(line, /작업 1건 \(\$1\.25\).*작업 2건 \(\$1\.75\).*작업 3건 \(\$3\.75\)/, `7일 칸: ${line}`);
  } finally {
    w.cleanup();
  }
});
