// agy(Antigravity) 계정 한도 사용률(모델 묶음별 5시간 · 7일 창) 읽기 · 저장과 코어 한도 조회.
// 실제 agy CLI · 실제 모델을 부르지 않는다 — PATH 앞의 대역 스크립트와 지어낸 값만 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, world } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { agyUsageLimits } from '../src/engine/tokens.ts';
import { agyRunner, agyUsageProbe, probeAgyUsage, resetAgyUsageCache } from '../src/engine/runners/agy.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createSession, enqueueTurn } from '../src/core/sessions.ts';
import { accountCliLimits, accountUsage, recordRateLimits } from '../src/core/usage.ts';
import { SessionRunner } from '../src/agent/runner.ts';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const T_WEEK = '2026-12-08T13:36:56Z';
const T_FIVE = '2026-12-04T17:47:44Z';
const EPOCH = '1970-01-01T00:00:00Z';
const USAGE_TEXT = [
  `Gemini Models\tWeekly Limit Remaining\t49%\t${T_WEEK}`,
  `Gemini Models\tFive Hour Limit Remaining\t100%\t${T_FIVE}`,
  `Claude and GPT models\tWeekly Limit Remaining\t100%\t${EPOCH}`,
  `Claude and GPT models\tFive Hour Limit Remaining\t100%\t${EPOCH}`,
].join('\n');

// ───────────── 순수 해석 ─────────────

test('agyUsageLimits: 남은 %를 쓴 비율로 뒤집고, 묶음:창 키와 1970 → resets_at 0으로 읽는다', () => {
  const got = agyUsageLimits(USAGE_TEXT);
  assert.deepEqual(got, [
    { window: 'gemini:seven_day', utilization: 0.51, resets_at: Date.parse(T_WEEK), status: null },
    { window: 'gemini:five_hour', utilization: 0, resets_at: Date.parse(T_FIVE), status: null },
    { window: 'claude_gpt:seven_day', utilization: 0, resets_at: 0, status: null },
    { window: 'claude_gpt:five_hour', utilization: 0, resets_at: 0, status: null },
  ]);
  for (const o of got) assert.deepEqual(Object.keys(o), ['window', 'utilization', 'resets_at', 'status']);
  // 0% 남음 → 1, Used는 그대로, CRLF도 읽는다
  assert.deepEqual(agyUsageLimits(`Gemini Models\tFive Hour Limit Remaining\t0%\t${T_FIVE}\r\nGemini Models\tWeekly Limit Used\t12.5%\t${T_WEEK}\r\n`).map((o) => [o.window, o.utilization]), [['gemini:five_hour', 1], ['gemini:seven_day', 0.125]]);
});

test('agyUsageLimits: 모르는 묶음 · 모르는 창 · 범위 밖 % · 잘못된 날짜 · 빈 줄 · 탭 부족 줄은 예외 없이 버린다', () => {
  const bad = [
    '',
    'Usage',
    `Other Models\tWeekly Limit Remaining\t10%\t${T_WEEK}`,
    `Gemini Models\tMonthly Limit Remaining\t10%\t${T_WEEK}`,
    `Gemini Models\tWeekly Limit\t10%\t${T_WEEK}`,
    `Gemini Models\tWeekly Limit Remaining\t101%\t${T_WEEK}`,
    `Gemini Models\tWeekly Limit Remaining\t-1%\t${T_WEEK}`,
    `Gemini Models\tWeekly Limit Remaining\tabc%\t${T_WEEK}`,
    `Gemini Models\tWeekly Limit Remaining\t10\t${T_WEEK}`,
    'Gemini Models\tWeekly Limit Remaining\t10%\tnot-a-date',
    'Gemini Models\tWeekly Limit Remaining\t10%',
    'Gemini Models Weekly Limit Remaining 10% 2026-12-08T13:36:56Z',
  ].join('\n');
  assert.deepEqual(agyUsageLimits(bad), []);
  assert.deepEqual(agyUsageLimits(''), []);
  assert.deepEqual(agyUsageLimits(undefined as unknown as string), []);
  assert.deepEqual(agyUsageLimits(null as unknown as string), []);
});

// ───────────── /usage 조회 · 캐시 · 가드 ─────────────

/** 대역 agy: 부를 때마다 agy.calls에 인자를 적는다. `-p /usage`면 agy.usage 글과 agy.usage.exit 종료 코드를, `acp`면 최소 ACP 대화를, 그 밖(-p 작업)은 stream-json 결과 한 줄을 낸다. */
const AGY_STUB = `#!${process.execPath}
const fs = require('fs'), path = require('path'), readline = require('readline');
const d = __dirname;
const argv = process.argv.slice(2);
fs.appendFileSync(path.join(d, 'agy.calls'), JSON.stringify(argv) + '\\n');
if (argv[0] === '-p' && argv[1] === '/usage') {
  const f = path.join(d, 'agy.usage');
  if (fs.existsSync(f)) process.stdout.write(fs.readFileSync(f, 'utf8'));
  const e = path.join(d, 'agy.usage.exit');
  process.exit(fs.existsSync(e) ? Number(fs.readFileSync(e, 'utf8')) : 0);
}
if (argv[0] === 'acp') {
  const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n');
  readline.createInterface({ input: process.stdin }).on('line', (l) => {
    const m = JSON.parse(l);
    if (m.id !== undefined && !m.method) return;
    if (m.method === 'initialize') return out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: {} } });
    if (m.method === 'session/new') return out({ id: m.id, result: { sessionId: 'conv-1', models: { currentModelId: 'gemini-x', availableModels: [{ modelId: 'gemini-x' }] } } });
    if (m.method === 'session/set_mode' || m.method === 'session/set_model') return out({ id: m.id, result: {} });
    if (m.method !== 'session/prompt') return;
    out({ method: 'session/update', params: { sessionId: 'conv-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '안녕하세요.' } } } });
    out({ id: m.id, result: { stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } } });
  });
} else {
  process.stdout.write(JSON.stringify({ step_update: { step_type: 'agent_response', step_index: 0, text_delta: '끝', state: 'DONE' } }) + '\\n');
  process.stdout.write(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: '끝' } }) + '\\n');
}
`;

function stubBin(usage: string | null = USAGE_TEXT, exit = 0): { bin: string; calls: () => string[][] } {
  const bin = tmp('agy-bin');
  writeFileSync(join(bin, 'agy'), AGY_STUB);
  chmodSync(join(bin, 'agy'), 0o755);
  if (usage !== null) writeFileSync(join(bin, 'agy.usage'), usage);
  if (exit) writeFileSync(join(bin, 'agy.usage.exit'), String(exit));
  const f = join(bin, 'agy.calls');
  return { bin, calls: () => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []) };
}

const usageCalls = (calls: string[][]) => calls.filter((a) => a[0] === '-p' && a[1] === '/usage').length;

/** 조회를 켠 채로 fn을 돌리고, 끝나면 원래 값과 캐시를 되돌린다. */
async function withProbe<T>(fn: () => Promise<T>, minIntervalMs = agyUsageProbe.minIntervalMs): Promise<T> {
  const saved = { ...agyUsageProbe };
  agyUsageProbe.enabled = true;
  agyUsageProbe.minIntervalMs = minIntervalMs;
  resetAgyUsageCache();
  try {
    return await fn();
  } finally {
    Object.assign(agyUsageProbe, saved);
    resetAgyUsageCache();
  }
}

test('probeAgyUsage: 기본 시험 실행(IRIS_TEST=1)에서는 꺼져 있어 agy를 부르지 않는다', async () => {
  assert.equal(agyUsageProbe.enabled, false);
  const { bin, calls } = stubBin();
  assert.deepEqual(await probeAgyUsage({ ...process.env, PATH: `${bin}:${process.env.PATH}` }), []);
  assert.deepEqual(calls(), []);
});

test('probeAgyUsage: 켜면 4개 관측을 돌려주고, 쿨다운 안의 재호출 · 동시 호출은 agy를 한 번만 부른다', async () => {
  const { bin, calls } = stubBin();
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  await withProbe(async () => {
    const [a, b] = await Promise.all([probeAgyUsage(env, { nowMs: NOW }), probeAgyUsage(env, { nowMs: NOW })]);
    assert.deepEqual(a.map((o) => [o.window, o.utilization, o.resets_at, o.observed_at]), [
      ['gemini:seven_day', 0.51, Date.parse(T_WEEK), NOW],
      ['gemini:five_hour', 0, Date.parse(T_FIVE), NOW],
      ['claude_gpt:seven_day', 0, 0, NOW],
      ['claude_gpt:five_hour', 0, 0, NOW],
    ]);
    assert.deepEqual(b, a, '동시에 부르면 진행 중인 조회 하나를 함께 쓴다');
    assert.deepEqual(await probeAgyUsage(env, { nowMs: NOW }), [], '쿨다운 안에서는 다시 부르지 않는다');
    assert.equal(usageCalls(calls()), 1);
    assert.equal((await probeAgyUsage(env, { nowMs: NOW, force: true })).length, 4, 'force면 쿨다운을 무시한다');
    assert.equal(usageCalls(calls()), 2);
  });
});

test('probeAgyUsage: agy가 0이 아닌 코드로 끝나면 예외 없이 []', async () => {
  const { bin, calls } = stubBin(USAGE_TEXT, 1);
  await withProbe(async () => {
    assert.deepEqual(await probeAgyUsage({ ...process.env, PATH: `${bin}:${process.env.PATH}` }, { nowMs: NOW }), []);
  });
  assert.equal(usageCalls(calls()), 1);
});

// ───────────── 저장 · 조회 ─────────────

test('accountCliLimits: resets_at 0은 null로 남기고 지난 양수 관측만 빼며, 묶음을 gemini → claude_gpt 순으로 모은다', () => {
  const w = world({ verify: [] });
  try {
    const { account } = addAccount(w.db, { name: 'google', runner: 'agy' }, 't');
    recordRateLimits(w.db, account.id, [
      { window: 'claude_gpt:seven_day', utilization: 0, resets_at: 0, status: null, observed_at: NOW - 10 },
      { window: 'gemini:seven_day', utilization: 0.51, resets_at: NOW + 3_600_000, status: null, observed_at: NOW - 10 },
      { window: 'gemini:five_hour', utilization: 0.2, resets_at: NOW - 1, status: null, observed_at: NOW - 10 },
    ]);
    assert.deepEqual(accountCliLimits(w.db, account.id, NOW), {
      five_hour: null,
      seven_day: null,
      groups: [
        { id: 'gemini', label: 'Gemini', five_hour: null, seven_day: { utilization: 0.51, resets_at: NOW + 3_600_000, status: null, observed_at: NOW - 10 } },
        { id: 'claude_gpt', label: 'Claude · GPT', five_hour: null, seven_day: { utilization: 0, resets_at: null, status: null, observed_at: NOW - 10 } },
      ],
    });
    // 관측이 없는 계정은 groups 키가 없다
    const { account: c } = addAccount(w.db, { name: 'claude-made', runner: 'claude' }, 't');
    assert.deepEqual(accountCliLimits(w.db, c.id, NOW), { five_hour: null, seven_day: null });
  } finally {
    w.cleanup();
  }
});

test('accountUsage: claude · codex · agy에는 cli_limits가 실리고 native · shell은 null', () => {
  const w = world({ verify: [] });
  try {
    const ids: Record<string, string> = {};
    for (const runner of ['claude', 'codex', 'agy', 'native', 'shell']) {
      ids[runner] = addAccount(w.db, { name: `${runner}-made`, runner, ...(runner === 'native' ? { provider: 'fake' } : {}), ...(runner === 'shell' ? { command: 'true' } : {}) } as Row, 't').account.id;
    }
    recordRateLimits(w.db, ids.agy, agyUsageLimits(USAGE_TEXT).map((o) => ({ ...o, observed_at: NOW })));
    recordRateLimits(w.db, ids.codex, [{ window: 'five_hour', utilization: 0.11, resets_at: NOW + 1000, status: null, observed_at: NOW }]);
    const rows = accountUsage(w.db, NOW);
    const by = (r: string) => rows.find((a) => a.id === ids[r])!;
    assert.deepEqual(by('claude').cli_limits, { five_hour: null, seven_day: null });
    assert.equal(by('codex').cli_limits.five_hour.utilization, 0.11);
    assert.deepEqual(by('agy').cli_limits.groups.map((g: Row) => [g.id, g.five_hour?.utilization, g.seven_day?.utilization, g.seven_day?.resets_at]), [['gemini', 0, 0.51, Date.parse(T_WEEK)], ['claude_gpt', 0, 0, null]]);
    assert.equal(by('native').cli_limits, null);
    assert.equal(by('shell').cli_limits, null);
    assert.ok('limits' in by('claude'), '기존 limits 키는 그대로');
  } finally {
    w.cleanup();
  }
});

// ───────────── 실행기 · 대화 ─────────────

async function runAgy(account: Row | null, bin: string) {
  const work = tmp('work');
  return agyRunner.run({
    mode: 'work', cwd: work, prompt: '해 줘', model: null, account, profile: {}, task: {},
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, logPath: join(work, 'run.log'), timeoutMs: 30_000, signal: new AbortController().signal, seq: 1,
  });
}

test('agyRunner: 계정이 있으면 실행 뒤 /usage 관측을 결과에 싣고, 계정이 없으면 부르지 않는다', async () => {
  await withProbe(async () => {
    const s1 = stubBin();
    const res = await runAgy({ id: 'a1', name: 'x', runner: 'agy' }, s1.bin);
    assert.equal(res.ok, true);
    assert.deepEqual(res.rateLimits?.map((o) => o.window), ['gemini:seven_day', 'gemini:five_hour', 'claude_gpt:seven_day', 'claude_gpt:five_hour']);
    assert.equal(usageCalls(s1.calls()), 1);
    resetAgyUsageCache();
    const s2 = stubBin();
    const none = await runAgy(null, s2.bin);
    assert.equal(none.ok, true);
    assert.ok(!none.rateLimits?.length);
    assert.equal(usageCalls(s2.calls()), 0);
  });
});

async function chatTurn(withAccount: boolean): Promise<{ rows: Row[]; calls: string[][] }> {
  const w = world({ verify: [] });
  const { bin, calls } = stubBin();
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  try {
    const acc = withAccount ? addAccount(w.db, { name: 'google', runner: 'agy' }, 't').account : null;
    const prof = addProfile(w.db, { name: 'anti', runner: 'agy', ...(acc ? { account: acc.id } : {}), permission_mode: 'edit' }, 't');
    const s = createSession(w.db, { profile: prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(w.db, s.id, '안녕', 'user:test');
    const end = Date.now() + 20_000;
    const busy = () => runner.active.size > 0 || w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n > 0;
    do {
      if (Date.now() > end) throw new Error('대화가 끝나지 않음');
      runner.tick();
      await new Promise((r) => setTimeout(r, 15));
    } while (busy());
    return { rows: w.db.all('SELECT window, utilization, resets_at, status FROM account_cli_limits ORDER BY window'), calls: calls() };
  } finally {
    process.env.PATH = path;
    for (const ac of runner.active.values()) ac.abort();
    w.cleanup();
  }
}

test('agy CLI 대화: 계정이 있으면 /usage 관측 4행이 account_cli_limits에 남는다', async () => {
  const { rows, calls } = await withProbe(() => chatTurn(true));
  assert.ok(calls.some((a) => a[0] === 'acp'), 'ACP로 대화했다');
  assert.deepEqual(rows.map((r) => [r.window, r.utilization, r.resets_at, r.status]), [
    ['claude_gpt:five_hour', 0, 0, null],
    ['claude_gpt:seven_day', 0, 0, null],
    ['gemini:five_hour', 0, Date.parse(T_FIVE), null],
    ['gemini:seven_day', 0.51, Date.parse(T_WEEK), null],
  ]);
});

test('agy CLI 대화: 계정이 없으면 /usage를 부르지 않고 남기지 않는다', async () => {
  const { rows, calls } = await withProbe(() => chatTurn(false));
  assert.ok(calls.some((a) => a[0] === 'acp'));
  assert.equal(usageCalls(calls), 0);
  assert.deepEqual(rows, []);
});
