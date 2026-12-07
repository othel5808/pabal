// agy(Antigravity) 계정 한도 사용률(모델 묶음별 5시간 · 7일 창) 읽기 · 저장과 코어 한도 조회.
// 실제 agy CLI · 실제 모델을 부르지 않는다 — PATH 앞의 대역 스크립트와 지어낸 값만 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, world } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { agyUsageLimits } from '../src/engine/tokens.ts';
import { agyRunner, agyUsageProbe, probeAgyUsage, probeAgyUsageManual, refreshAgyLimits, resetAgyUsageCache } from '../src/engine/runners/agy.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createSession, enqueueTurn } from '../src/core/sessions.ts';
import { createTask } from '../src/core/tasks.ts';
import { accountCliLimits, accountUsage, recordRateLimits } from '../src/core/usage.ts';
import { SessionRunner } from '../src/agent/runner.ts';
import { createApp } from '../src/server/server.ts';
import { spawnSync } from 'node:child_process';
import { IrisError } from '../src/core/util.ts';

const NOW = Date.parse('2026-12-04T12:00:00Z');
// 초기화 시각은 파일을 읽는 때의 실제 시각 기준 미래로 만든다 — 몇몇 시험(373 · 433 · 511 · 572행 등)은
// 관측을 실제 시계로 거르므로, 박힌 시각은 시계가 지나면 시험을 떨어뜨린다. 초 단위 ISO(`…:SSZ`)로 둔다.
const isoSec = (ms: number): string => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z');
const T_WEEK = isoSec(Date.now() + 4 * 24 * 3600_000);
const T_FIVE = isoSec(Date.now() + 3 * 3600_000);
const EPOCH = '1970-01-01T00:00:00Z';
const USAGE_TEXT = [
  `Gemini Models\tWeekly Limit Remaining\t49%\t${T_WEEK}`,
  `Gemini Models\tFive Hour Limit Remaining\t100%\t${T_FIVE}`,
  `Claude and GPT models\tWeekly Limit Remaining\t100%\t${EPOCH}`,
  `Claude and GPT models\tFive Hour Limit Remaining\t100%\t${EPOCH}`,
].join('\n');

test('가짜 초기화 시각 T_FIVE · T_WEEK는 늘 실제 시각과 고정 NOW보다 미래인 초 단위 ISO다 — 실제 시계에 기대는 시험(373 · 433 · 511 · 572행 등)을 위한 것', () => {
  const five = Date.parse(T_FIVE);
  const week = Date.parse(T_WEEK);
  const now = Date.now();
  assert.ok(five > now, `T_FIVE ${T_FIVE}가 지금보다 미래여야 한다`);
  assert.ok(week > now, `T_WEEK ${T_WEEK}가 지금보다 미래여야 한다`);
  assert.ok(five > NOW && week > NOW);
  assert.ok(five < week);
  assert.match(T_FIVE, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.match(T_WEEK, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
});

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
  const done = () => {
    // agy.usage.fail-first(종료 코드)가 있으면 첫 /usage만 출력 없이 그 코드로 끝난다 — 잠깐의 조회 실패(재시도 시험용).
    const ff = path.join(d, 'agy.usage.fail-first'), seen = path.join(d, 'agy.usage.seen');
    if (fs.existsSync(ff) && !fs.existsSync(seen)) { fs.writeFileSync(seen, ''); process.exit(Number(fs.readFileSync(ff, 'utf8'))); }
    const f = path.join(d, 'agy.usage');
    if (fs.existsSync(f)) process.stdout.write(fs.readFileSync(f, 'utf8'));
    const e = path.join(d, 'agy.usage.exit');
    process.exit(fs.existsSync(e) ? Number(fs.readFileSync(e, 'utf8')) : 0);
  };
  // agy.usage.hang이 있으면 시험이 agy.usage.release를 만들 때까지 답하지 않는다(조회 중 취소 시험용).
  if (!fs.existsSync(path.join(d, 'agy.usage.hang'))) done();
  else setInterval(() => { if (fs.existsSync(path.join(d, 'agy.usage.release'))) done(); }, 10);
} else if (argv[0] === 'acp') {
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

function stubBin(usage: string | null = USAGE_TEXT, exit = 0, hang = false): { bin: string; calls: () => string[][]; release: () => void } {
  const bin = tmp('agy-bin');
  writeFileSync(join(bin, 'agy'), AGY_STUB);
  chmodSync(join(bin, 'agy'), 0o755);
  if (usage !== null) writeFileSync(join(bin, 'agy.usage'), usage);
  if (exit) writeFileSync(join(bin, 'agy.usage.exit'), String(exit));
  if (hang) writeFileSync(join(bin, 'agy.usage.hang'), '');
  const f = join(bin, 'agy.calls');
  return { bin, calls: () => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []), release: () => writeFileSync(join(bin, 'agy.usage.release'), '') };
}

/** cond가 참이 될 때까지 기다린다(고정된 기다림 없이 상태를 본다). */
async function until(cond: () => boolean, what: string, limitMs = 20_000): Promise<void> {
  const end = Date.now() + limitMs;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`${what}: 기다리다 지침`);
    await new Promise((r) => setTimeout(r, 10));
  }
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

test('probeAgyUsage: 초기값은 IRIS_TEST=1일 때만 꺼져 있고, 꺼져 있으면 agy를 부르지 않는다', async () => {
  // 시험 실행기(npm test)와 node --test 직접 실행 모두에서 맞도록 환경에 따른 초기값을 확인하고, 끈 상태는 명시적으로 만든다.
  assert.equal(agyUsageProbe.enabled, process.env.IRIS_TEST !== '1');
  const saved = agyUsageProbe.enabled;
  agyUsageProbe.enabled = false;
  resetAgyUsageCache();
  try {
    const { bin, calls } = stubBin();
    assert.deepEqual(await probeAgyUsage({ ...process.env, PATH: `${bin}:${process.env.PATH}` }, { force: true }), []);
    assert.deepEqual(calls(), []);
  } finally {
    agyUsageProbe.enabled = saved;
    resetAgyUsageCache();
  }
});

test('probeAgyUsage: 부른 쪽의 signal이 취소되면 함께 쓰는 조회를 기다리지 않고 []를 돌려주고, 다른 쪽은 결과를 받는다', async () => {
  const s = stubBin(USAGE_TEXT, 0, true);
  const env = { ...process.env, PATH: `${s.bin}:${process.env.PATH}` };
  await withProbe(async () => {
    const ac = new AbortController();
    const cut = probeAgyUsage(env, { nowMs: NOW, signal: ac.signal });
    const other = probeAgyUsage(env, { nowMs: NOW });
    await until(() => usageCalls(s.calls()) === 1, '/usage 호출');
    ac.abort();
    assert.deepEqual(await cut, []);
    s.release();
    assert.equal((await other).length, 4);
    assert.equal(usageCalls(s.calls()), 1);
    assert.deepEqual(await probeAgyUsage(env, { force: true, signal: AbortSignal.abort() }), [], '이미 취소된 signal이면 부르지 않는다');
    assert.equal(usageCalls(s.calls()), 1);
  });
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

test('probeAgyUsage: agy가 0이 아닌 코드로 끝나면 한 번만 다시 읽고, 그래도 실패면 예외 없이 []', async () => {
  const { bin, calls } = stubBin(USAGE_TEXT, 1);
  await withProbe(async () => {
    assert.deepEqual(await probeAgyUsage({ ...process.env, PATH: `${bin}:${process.env.PATH}` }, { nowMs: NOW }), []);
  });
  assert.equal(usageCalls(calls()), 2, '자동 조회는 실패 뒤 한 번 더(그 이상은 없음)');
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
        { id: 'gemini', label: 'Gemini', five_hour: null, seven_day: { utilization: 0.51, remaining_pct: 49, resets_at: NOW + 3_600_000, status: null, observed_at: NOW - 10 } },
        { id: 'claude_gpt', label: 'Claude · GPT', five_hour: null, seven_day: { utilization: 0, remaining_pct: 100, resets_at: null, status: null, observed_at: NOW - 10 } },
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

async function runAgy(account: Row | null, bin: string, signal = new AbortController().signal) {
  const work = tmp('work');
  return agyRunner.run({
    mode: 'work', cwd: work, prompt: '해 줘', model: null, account, profile: {}, task: {},
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, logPath: join(work, 'run.log'), timeoutMs: 30_000, signal, seq: 1,
  });
}

test('agyRunner: 본 실행 뒤 /usage를 읽는 사이에 취소되면 성공이 아니라 취소로 끝난다', async () => {
  await withProbe(async () => {
    const s = stubBin(USAGE_TEXT, 0, true);
    const ac = new AbortController();
    const run = runAgy({ id: 'a1', name: 'x', runner: 'agy' }, s.bin, ac.signal);
    try {
      await until(() => usageCalls(s.calls()) === 1, '/usage 호출');
      ac.abort();
    } finally {
      s.release();
    }
    const res = await run;
    assert.equal(res.ok, false);
    assert.equal(res.failureClass, 'cancelled');
    assert.ok(!res.rateLimits?.length);
  });
});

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

async function chatTurn(withAccount: boolean, cancelDuringProbe = false, linkProfile = true): Promise<{ rows: Row[]; calls: string[][]; status: string }> {
  const w = world({ verify: [] });
  const { bin, calls, release } = stubBin(USAGE_TEXT, 0, cancelDuringProbe);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  try {
    const acc = withAccount ? addAccount(w.db, { name: 'google', runner: 'agy' }, 't').account : null;
    const prof = addProfile(w.db, { name: 'anti', runner: 'agy', ...(acc && linkProfile ? { account: acc.id } : {}), permission_mode: 'edit' }, 't');
    const s = createSession(w.db, { profile: prof.id, project: 'demo' }, 'user:test');
    const turn = enqueueTurn(w.db, s.id, '안녕', 'user:test');
    if (cancelDuringProbe) {
      try {
        runner.tick();
        await until(() => usageCalls(calls()) === 1, '/usage 호출');
        for (const ac of runner.active.values()) ac.abort();
      } finally {
        release();
      }
    }
    const end = Date.now() + 20_000;
    const busy = () => runner.active.size > 0 || w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n > 0;
    do {
      if (Date.now() > end) throw new Error('대화가 끝나지 않음');
      runner.tick();
      await new Promise((r) => setTimeout(r, 15));
    } while (busy());
    const status = w.db.get<{ status: string }>('SELECT status FROM turns WHERE id = ?', turn.id)!.status;
    return { rows: w.db.all('SELECT a.name AS account, l.window, l.utilization, l.resets_at, l.status FROM account_cli_limits l JOIN accounts a ON a.id = l.account_id ORDER BY l.window'), calls: calls(), status };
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

test('agy CLI 대화: 프로필에 계정을 잇지 않았어도(CLI 기본 로그인) 등록된 agy 계정이 있으면 /usage 관측이 그 계정에 남는다 — 운영에서 agy 줄이 비던 길', async () => {
  const { rows, calls } = await withProbe(() => chatTurn(true, false, false));
  assert.equal(usageCalls(calls), 1, '/usage는 한 번');
  assert.deepEqual(rows.map((r) => [r.account, r.window, r.utilization]), [
    ['google', 'claude_gpt:five_hour', 0],
    ['google', 'claude_gpt:seven_day', 0],
    ['google', 'gemini:five_hour', 0],
    ['google', 'gemini:seven_day', 0.51],
  ]);
});

test('agy CLI 대화: 계정이 없으면 /usage를 부르지 않고 남기지 않는다', async () => {
  const { rows, calls } = await withProbe(() => chatTurn(false));
  assert.ok(calls.some((a) => a[0] === 'acp'));
  assert.equal(usageCalls(calls), 0);
  assert.deepEqual(rows, []);
});

test('agy CLI 대화: 답한 뒤 /usage를 읽는 사이에 멈추면 요청이 취소로 끝나고 한도를 남기지 않는다', async () => {
  const { rows, calls, status } = await withProbe(() => chatTurn(true, true));
  assert.equal(usageCalls(calls), 1);
  assert.equal(status, 'cancelled');
  assert.deepEqual(rows, []);
});

// ───────────── 사용자가 시키는 한도 새로고침(실행 없이) ─────────────

const SECRET = 'SECRET_TOKEN_12345 secret@example.test';
const stubEnv = (bin: string) => ({ ...process.env, PATH: `${bin}:${process.env.PATH}` });
const limitRows = (w: { db: { all: (sql: string, ...a: unknown[]) => Row[] } }, id: string) => w.db.all('SELECT window, utilization, resets_at, observed_at FROM account_cli_limits WHERE account_id = ? ORDER BY window', id);
const refreshEvents = (w: { db: { all: (sql: string, ...a: unknown[]) => Row[] } }) => w.db.all("SELECT actor, message, data FROM events WHERE type = 'account.limits_refreshed'");

/** 새로고침 시험은 쿨다운 · 진행 중 조회를 깨끗이 시작하고 끝낸다. 자동 조회(enabled)는 켜지 않는다 — 수동 새로고침은 IRIS_TEST=1에서도 돈다. */
async function fresh<T>(fn: () => Promise<T>): Promise<T> {
  const saved = { ...agyUsageProbe };
  agyUsageProbe.enabled = false;
  resetAgyUsageCache();
  try {
    return await fn();
  } finally {
    Object.assign(agyUsageProbe, saved);
    resetAgyUsageCache();
  }
}

test('refreshAgyLimits: 관측 전 agy 계정을 실행 없이 읽어 4행을 남기고 이벤트 1건, 쿨다운 안의 재호출은 agy를 부르지 않는다', async () => {
  const w = world({ verify: [] });
  try {
    await fresh(async () => {
      const { account } = addAccount(w.db, { name: 'google', runner: 'agy' }, 't');
      const s = stubBin();
      const env = stubEnv(s.bin);
      const r = await refreshAgyLimits(w.db, { ref: 'google', actor: 'user:test', env });
      assert.equal(r.status, 'ok');
      assert.equal(r.message, 'agy 한도를 새로고침했습니다(google).');
      assert.deepEqual(r.accounts.map((a) => [a.id, a.name]), [[account.id, 'google']]);
      assert.deepEqual(r.accounts[0]!.cli_limits.groups!.map((g) => g.id), ['gemini', 'claude_gpt']);
      const rows = limitRows(w, account.id);
      assert.deepEqual(rows.map((x) => x.window), ['claude_gpt:five_hour', 'claude_gpt:seven_day', 'gemini:five_hour', 'gemini:seven_day']);
      const ev = refreshEvents(w);
      assert.equal(ev.length, 1);
      assert.equal(ev[0]!.actor, 'user:test');
      assert.deepEqual(JSON.parse(ev[0]!.data), { account_ids: [account.id], windows: 4 });
      assert.deepEqual(w.db.all('SELECT * FROM account_states'), []);
      assert.equal(usageCalls(s.calls()), 1);

      const again = await refreshAgyLimits(w.db, { ref: 'google', actor: 'user:test', env });
      assert.equal(again.status, 'cooldown');
      assert.ok(again.retry_after_sec! >= 1);
      assert.match(again.message, /^방금 한도를 읽었습니다\. \d+초 뒤에 다시 시도하세요\.$/);
      assert.deepEqual(again.accounts[0]!.cli_limits.groups!.map((g) => g.id), ['gemini', 'claude_gpt'], '쿨다운에도 저장된 관측을 돌려준다');
      assert.deepEqual(limitRows(w, account.id), rows);
      assert.equal(refreshEvents(w).length, 1, '쿨다운에는 이벤트를 남기지 않는다');
      assert.equal(usageCalls(s.calls()), 1);
    });
  } finally {
    w.cleanup();
  }
});

test('refreshAgyLimits: 읽기에 실패한 뒤의 쿨다운 글은 "방금 한도 읽기에 실패했습니다"이고 agy를 다시 부르지 않는다', async () => {
  const w = world({ verify: [] });
  try {
    await fresh(async () => {
      addAccount(w.db, { name: 'google', runner: 'agy' }, 't');
      const s = stubBin(USAGE_TEXT, 1);
      const env = stubEnv(s.bin);
      const r = await refreshAgyLimits(w.db, { ref: 'google', actor: 'user:test', env });
      assert.equal(r.status, 'error');
      const again = await refreshAgyLimits(w.db, { ref: 'google', actor: 'user:test', env });
      assert.equal(again.status, 'cooldown');
      assert.match(again.message, /^방금 한도 읽기에 실패했습니다\. \d+초 뒤에 다시 시도하세요\.$/);
      assert.ok(again.retry_after_sec! >= 1);
      assert.equal(usageCalls(s.calls()), 1);
    });
  } finally {
    w.cleanup();
  }
});

test('refreshAgyLimits: 메모리 쿨다운이 비어도(새 CLI 프로세스와 같은 조건) DB의 60초 안 agy 관측이면 부르지 않고 쿨다운', async () => {
  const w = world({ verify: [] });
  try {
    const google = addAccount(w.db, { name: 'google', runner: 'agy' }, 't').account;
    const google2 = addAccount(w.db, { name: 'google-2', runner: 'agy' }, 't').account;
    const claude = addAccount(w.db, { name: 'claude-a', runner: 'claude' }, 't').account;
    const seen = (id: string, observed_at: number) => recordRateLimits(w.db, id, agyUsageLimits(USAGE_TEXT).map((o) => ({ ...o, observed_at })));
    const clear = () => w.db.run('DELETE FROM account_cli_limits');

    // 10초 전 관측 → 쿨다운, 부르지 않음, 이벤트 없음
    await fresh(async () => {
      clear();
      seen(google.id, Date.now() - 10_000);
      const s = stubBin();
      const r = await refreshAgyLimits(w.db, { ref: 'google', actor: 'user:test', env: stubEnv(s.bin) });
      assert.equal(r.status, 'cooldown');
      assert.match(r.message, /^방금 한도를 읽었습니다\. \d+초 뒤에 다시 시도하세요\.$/);
      assert.ok(r.retry_after_sec! >= 1 && r.retry_after_sec! <= 50, String(r.retry_after_sec));
      assert.equal(usageCalls(s.calls()), 0);
      assert.deepEqual(refreshEvents(w), []);
    });
    // 61초 전 관측 → 부른다
    await fresh(async () => {
      clear();
      seen(google.id, Date.now() - 61_000);
      const s = stubBin();
      const r = await refreshAgyLimits(w.db, { ref: 'google', actor: 'user:test', env: stubEnv(s.bin) });
      assert.equal(r.status, 'ok');
      assert.equal(usageCalls(s.calls()), 1);
    });
    // force면 10초 전 관측이어도 부른다
    await fresh(async () => {
      clear();
      seen(google.id, Date.now() - 10_000);
      const s = stubBin();
      const r = await refreshAgyLimits(w.db, { ref: 'google', actor: 'user:test', env: stubEnv(s.bin), force: true });
      assert.equal(r.status, 'ok');
      assert.equal(usageCalls(s.calls()), 1);
    });
    // 미래 관측(시계 어긋남)은 최근으로 치지 않는다
    await fresh(async () => {
      clear();
      seen(google.id, Date.now() + 3_600_000);
      const s = stubBin();
      const r = await refreshAgyLimits(w.db, { ref: 'google', actor: 'user:test', env: stubEnv(s.bin) });
      assert.equal(r.status, 'ok');
      assert.equal(usageCalls(s.calls()), 1);
    });
    // claude 계정의 최근 관측은 agy 새로고침을 막지 않는다
    await fresh(async () => {
      clear();
      seen(claude.id, Date.now() - 10_000);
      const s = stubBin();
      const r = await refreshAgyLimits(w.db, { ref: 'google', actor: 'user:test', env: stubEnv(s.bin) });
      assert.equal(r.status, 'ok');
      assert.equal(usageCalls(s.calls()), 1);
    });
    // 다른 agy 계정의 10초 전 관측도 쿨다운(agy 전체 판정)
    await fresh(async () => {
      clear();
      seen(google2.id, Date.now() - 10_000);
      const s = stubBin();
      const r = await refreshAgyLimits(w.db, { ref: 'google', actor: 'user:test', env: stubEnv(s.bin) });
      assert.equal(r.status, 'cooldown');
      assert.equal(usageCalls(s.calls()), 0);
    });
  } finally {
    w.cleanup();
  }
});

test('refreshAgyLimits: DB의 최근 성공 관측과 이 프로세스의 조회 실패가 함께 있으면 더 나중 것의 글과 남은 초를 보인다', async () => {
  const w = world({ verify: [] });
  try {
    const google = addAccount(w.db, { name: 'google', runner: 'agy' }, 't').account;
    const seen = (observed_at: number) => recordRateLimits(w.db, google.id, agyUsageLimits(USAGE_TEXT).map((o) => ({ ...o, observed_at })));

    // 다른 프로세스(CLI)의 20초 전 성공 관측 뒤에 이 프로세스의 조회가 실패 → 실패 글
    await fresh(async () => {
      w.db.run('DELETE FROM account_cli_limits');
      seen(Date.now() - 20_000);
      const bad = stubBin(USAGE_TEXT, 1);
      const env = stubEnv(bad.bin);
      const failed = await refreshAgyLimits(w.db, { ref: 'google', actor: 'user:test', env, force: true });
      assert.equal(failed.status, 'error');
      const r = await refreshAgyLimits(w.db, { ref: 'google', actor: 'user:test', env });
      assert.equal(r.status, 'cooldown');
      assert.match(r.message, /^방금 한도 읽기에 실패했습니다\. \d+초 뒤에 다시 시도하세요\.$/);
      assert.ok(r.retry_after_sec! > 40, `실패 시각부터 센 남은 초여야 한다: ${r.retry_after_sec}`);
      assert.equal(usageCalls(bad.calls()), 1);
    });

    // 이 프로세스의 조회 실패 뒤에 다른 프로세스(CLI)가 성공 관측을 남김 → 성공 글
    await fresh(async () => {
      w.db.run('DELETE FROM account_cli_limits');
      const bad = stubBin(USAGE_TEXT, 1);
      const env = stubEnv(bad.bin);
      const failed = await refreshAgyLimits(w.db, { ref: 'google', actor: 'user:test', env });
      assert.equal(failed.status, 'error');
      seen(Date.now());
      const r = await refreshAgyLimits(w.db, { ref: 'google', actor: 'user:test', env });
      assert.equal(r.status, 'cooldown');
      assert.match(r.message, /^방금 한도를 읽었습니다\. \d+초 뒤에 다시 시도하세요\.$/);
      assert.ok(r.retry_after_sec! >= 1);
      assert.equal(usageCalls(bad.calls()), 1);
    });
  } finally {
    w.cleanup();
  }
});

test('refreshAgyLimits: 진행 중에 겹친 두 요청은 agy를 한 번만 부르고 둘 다 ok, 계정이 둘이어도 한 번만 불러 둘 다 저장', async () => {
  const w = world({ verify: [] });
  try {
    await fresh(async () => {
      const a1 = addAccount(w.db, { name: 'google', runner: 'agy' }, 't').account;
      const a2 = addAccount(w.db, { name: 'google-2', runner: 'agy' }, 't').account;
      const s = stubBin(USAGE_TEXT, 0, true);
      const env = stubEnv(s.bin);
      const p1 = refreshAgyLimits(w.db, { actor: 'user:test', env });
      const p2 = refreshAgyLimits(w.db, { actor: 'user:test', env });
      await until(() => usageCalls(s.calls()) === 1, '/usage 호출');
      s.release();
      const [r1, r2] = await Promise.all([p1, p2]);
      assert.equal(r1.status, 'ok');
      assert.equal(r2.status, 'ok');
      assert.equal(r1.message, 'agy 한도를 새로고침했습니다(google, google-2).');
      assert.equal(usageCalls(s.calls()), 1);
      assert.equal(limitRows(w, a1.id).length, 4);
      assert.equal(limitRows(w, a2.id).length, 4);
    });
  } finally {
    w.cleanup();
  }
});

test('refreshAgyLimits: 실패 4종은 고정 문구만 돌려주고 기존 관측 · account_states · 이벤트를 그대로 두며 CLI 원문을 싣지 않는다', async () => {
  const w = world({ verify: [] });
  try {
    const { account } = addAccount(w.db, { name: 'google', runner: 'agy' }, 't');
    recordRateLimits(w.db, account.id, agyUsageLimits(USAGE_TEXT).map((o) => ({ ...o, observed_at: NOW })));
    w.db.run("INSERT INTO account_states (account_id, model, status, reason, set_by, measured_at) VALUES (?, '*', 'rate_limited', '지어낸 사유', 'test', ?)", account.id, NOW);
    const before = { rows: limitRows(w, account.id), states: w.db.all('SELECT * FROM account_states') };
    const check = (r: Awaited<ReturnType<typeof refreshAgyLimits>>, reason: string, message: string | RegExp) => {
      assert.equal(r.status, 'error');
      assert.equal(r.reason, reason);
      if (typeof message === 'string') assert.equal(r.message, message);
      else assert.match(r.message, message);
      assert.deepEqual(limitRows(w, account.id), before.rows);
      assert.deepEqual(w.db.all('SELECT * FROM account_states'), before.states);
      assert.deepEqual(refreshEvents(w), []);
      const dump = JSON.stringify(r) + JSON.stringify(w.db.all('SELECT * FROM events'));
      assert.ok(!dump.includes('SECRET_TOKEN_12345') && !dump.includes('secret@example.test'), '원문이 새지 않는다');
      assert.deepEqual(r.accounts[0]!.cli_limits.groups!.map((g) => g.id), ['gemini', 'claude_gpt'], '저장된 관측을 그대로 돌려준다');
    };
    await fresh(async () => {
      const s = stubBin(`${USAGE_TEXT}\n${SECRET}\n`, 1);
      check(await refreshAgyLimits(w.db, { ref: account.id, actor: 'user:test', env: stubEnv(s.bin) }), 'exit', 'agy 한도 조회가 실패했습니다(종료 코드 1). 터미널에서 agy 로그인 상태를 확인하세요.');
    });
    await fresh(async () => {
      const s = stubBin('hello secret@example.test\n');
      check(await refreshAgyLimits(w.db, { ref: 'google', actor: 'user:test', env: stubEnv(s.bin) }), 'empty', 'agy 출력에서 한도 정보를 읽지 못했습니다. 터미널에서 agy 로그인 상태를 확인하세요.');
    });
    await fresh(async () => {
      agyUsageProbe.timeoutMs = 300;
      const s = stubBin(SECRET, 0, true);
      check(await refreshAgyLimits(w.db, { ref: 'google', actor: 'user:test', env: stubEnv(s.bin) }), 'timeout', /제한 시간/);
      s.release();
    });
    await fresh(async () => {
      check(await refreshAgyLimits(w.db, { ref: 'google', actor: 'user:test', env: { ...process.env, PATH: tmp('empty-path') } }), 'spawn', 'agy 명령을 실행하지 못했습니다. agy CLI가 설치돼 있고 PATH에 있는지 확인하세요.');
    });
  } finally {
    w.cleanup();
  }
});

test('refreshAgyLimits: 없는 계정은 404, claude · codex 계정은 400 unsupported_runner, agy 계정이 없으면 no_accounts — 모두 agy를 부르지 않는다', async () => {
  const w = world({ verify: [] });
  try {
    await fresh(async () => {
      addAccount(w.db, { name: 'claude-a', runner: 'claude' }, 't');
      addAccount(w.db, { name: 'codex-a', runner: 'codex' }, 't');
      const s = stubBin();
      const env = stubEnv(s.bin);
      await assert.rejects(refreshAgyLimits(w.db, { ref: 'nope', actor: 'user:test', env }), (e: unknown) => e instanceof IrisError && e.code === 'not_found' && e.status === 404);
      for (const ref of ['claude-a', 'codex-a']) {
        await assert.rejects(refreshAgyLimits(w.db, { ref, actor: 'user:test', env }), (e: unknown) => e instanceof IrisError && e.code === 'unsupported_runner' && e.status === 400 && e.message === '한도 새로고침은 agy 계정만 지원합니다. Claude · Codex 계정은 실행 뒤에만 읽힙니다.');
      }
      const none = await refreshAgyLimits(w.db, { actor: 'user:test', env });
      assert.deepEqual(none, { status: 'no_accounts', message: '등록된 agy 계정이 없습니다.', accounts: [] });
      assert.equal(usageCalls(s.calls()), 0);
    });
  } finally {
    w.cleanup();
  }
});

test('probeAgyUsageManual: 자동 조회가 꺼져도(IRIS_TEST) 돌고, 이미 취소된 signal이면 부르지 않고 aborted', async () => {
  await fresh(async () => {
    const s = stubBin();
    const env = stubEnv(s.bin);
    const ab = await probeAgyUsageManual(env, { signal: AbortSignal.abort() });
    assert.equal(ab.status, 'error');
    assert.equal(ab.status === 'error' && ab.reason, 'aborted');
    assert.equal(usageCalls(s.calls()), 0);
    const r = await probeAgyUsageManual(env, { nowMs: NOW });
    assert.equal(r.status, 'ok');
    assert.equal(r.limits.length, 4);
    assert.deepEqual(await probeAgyUsage(env, { force: true }), [], '자동 조회는 여전히 꺼져 있다');
    assert.equal(usageCalls(s.calls()), 1);
  });
});

test('POST /api/accounts/:id/refresh-limits: ok · cooldown · 404 · 400 · 403 cross_site · 415, GET으로는 부르지 않는다', async () => {
  const w = world({ verify: [] });
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  const s = stubBin();
  const path = process.env.PATH;
  process.env.PATH = `${s.bin}:${path}`;
  try {
    await fresh(async () => {
      const { account } = addAccount(w.db, { name: 'google', runner: 'agy' }, 't');
      addAccount(w.db, { name: 'claude-a', runner: 'claude' }, 't');
      const { port } = await app.listen();
      const base = `http://127.0.0.1:${port}`;
      const post = (ref: string, headers: Record<string, string> = { 'content-type': 'application/json' }) => fetch(`${base}/api/accounts/${ref}/refresh-limits`, { method: 'POST', headers, body: '{}' });

      let res = await fetch(`${base}/api/accounts/usage`);
      assert.equal(res.status, 200);
      res = await fetch(`${base}/api/accounts/${account.id}/refresh-limits`);
      assert.equal(res.status, 404);
      res = await post(account.id, { 'content-type': 'application/json', origin: 'http://evil.example' });
      assert.equal(res.status, 403);
      assert.equal(((await res.json()) as any).error.code, 'cross_site');
      res = await post(account.id, {});
      assert.equal(res.status, 415);
      assert.equal(((await res.json()) as any).error.code, 'bad_content_type');
      assert.equal(usageCalls(s.calls()), 0, 'GET · 막힌 요청은 agy를 부르지 않는다');

      res = await post('nope');
      assert.equal(res.status, 404);
      assert.equal(((await res.json()) as any).error.code, 'not_found');
      res = await post('claude-a');
      assert.equal(res.status, 400);
      assert.equal(((await res.json()) as any).error.code, 'unsupported_runner');
      assert.equal(usageCalls(s.calls()), 0);

      res = await post(account.id);
      assert.equal(res.status, 200);
      const ok = (await res.json()) as any;
      assert.equal(ok.status, 'ok');
      assert.deepEqual(ok.accounts[0].cli_limits.groups.map((g: Row) => g.id), ['gemini', 'claude_gpt']);
      const usage = (await (await fetch(`${base}/api/accounts/usage`)).json()) as any[];
      assert.deepEqual(usage.find((a) => a.id === account.id).cli_limits.groups.map((g: Row) => g.id), ['gemini', 'claude_gpt']);
      const ev = w.db.all("SELECT actor FROM events WHERE type = 'account.limits_refreshed'");
      assert.deepEqual(ev.map((e) => e.actor), ['user:web']);

      res = await post('google');
      assert.equal(res.status, 200);
      const cd = (await res.json()) as any;
      assert.equal(cd.status, 'cooldown');
      assert.ok(cd.retry_after_sec >= 1);
      assert.equal(usageCalls(s.calls()), 1);
    });
  } finally {
    process.env.PATH = path;
    await app.close();
    w.cleanup();
  }
});

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
const irisCli = (home: string, bin: string, ...args: string[]) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', IRIS_TEST: '1', PATH: `${bin}:${process.env.PATH}` } });

test('iris account usage --refresh: 관측 전 agy 계정을 읽어 표에 보이고, --json · 다른 실행기 · 실패 · --refresh 없는 계정 지정을 다룬다', () => {
  const w = world({ verify: [] });
  try {
    addAccount(w.db, { name: 'google', runner: 'agy' }, 't');
    addAccount(w.db, { name: 'claude-a', runner: 'claude' }, 't');
    const s = stubBin();

    let r = irisCli(w.db.home, s.bin, 'account', 'usage');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /google.*관측 전/);
    assert.equal(usageCalls(s.calls()), 0, '--refresh 없이는 부르지 않는다');

    const bad = stubBin(`${USAGE_TEXT}\n${SECRET}\n`, 1);
    r = irisCli(w.db.home, bad.bin, 'account', 'usage', '--refresh');
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes('agy 한도 조회가 실패했습니다(종료 코드 1). 터미널에서 agy 로그인 상태를 확인하세요.'), r.stderr);
    assert.ok(!(r.stdout + r.stderr).includes('SECRET_TOKEN_12345') && !(r.stdout + r.stderr).includes('secret@example.test'));
    assert.equal(usageCalls(bad.calls()), 1);

    r = irisCli(w.db.home, s.bin, 'account', 'usage', '--refresh');
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes('agy 한도를 새로고침했습니다(google).'), r.stdout);
    assert.ok(r.stdout.includes('Gemini 5시간 0% · 7일 51% / Claude · GPT 5시간 0% · 7일 0%'), r.stdout);
    assert.doesNotMatch(r.stdout, /google.*관측 전/, 'agy 계정은 더 이상 관측 전이 아니다(claude 계정은 그대로 관측 전)');
    assert.equal(usageCalls(s.calls()), 1);

    r = irisCli(w.db.home, s.bin, 'account', 'usage', '--refresh', 'google', '--json');
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.equal(j.refresh.status, 'cooldown');
    assert.equal(usageCalls(s.calls()), 1, '60초 안의 두 번째 CLI 호출은 agy를 부르지 않는다');
    assert.ok(Array.isArray(j.accounts));
    assert.ok(j.accounts.some((a: Row) => a.name === 'google' && a.cli_limits.groups.length === 2));

    r = irisCli(w.db.home, s.bin, 'account', 'usage', '--refresh', 'claude-a');
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes('한도 새로고침은 agy 계정만 지원합니다. Claude · Codex 계정은 실행 뒤에만 읽힙니다.'), r.stderr);

    r = irisCli(w.db.home, s.bin, 'account', 'usage', 'google');
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes('특정 계정을 지정하는 것은 --refresh와 함께 씁니다'), r.stderr);

  } finally {
    w.cleanup();
  }
});

test('iris account usage --refresh를 잇달아 두 번 부르면 둘째는 DB 관측으로 쿨다운 — agy는 한 번만 불린다', () => {
  const w = world({ verify: [] });
  try {
    addAccount(w.db, { name: 'google', runner: 'agy' }, 't');
    const s = stubBin();
    let r = irisCli(w.db.home, s.bin, 'account', 'usage', '--refresh');
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes('agy 한도를 새로고침했습니다(google).'), r.stdout);
    r = irisCli(w.db.home, s.bin, 'account', 'usage', '--refresh');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /방금 한도를 읽었습니다\. \d+초 뒤에 다시 시도하세요\./);
    assert.equal(usageCalls(s.calls()), 1);
  } finally {
    w.cleanup();
  }
});

/** 큐 작업 하나를 가짜 agy로 돌린다(작업 단계 실행이 끝날 때까지 — 고정 기다림 없이 상태를 본다). */
async function queueRun(stub: ReturnType<typeof stubBin>, opts: { link?: boolean; accounts?: string[] } = {}): Promise<{ rows: Row[]; events: Row[]; taskId: string; accountId: string }> {
  const w = world({ verify: [] });
  const path = process.env.PATH;
  process.env.PATH = `${stub.bin}:${path}`;
  try {
    const names = opts.accounts ?? ['google'];
    const accs = names.map((name) => addAccount(w.db, { name, runner: 'agy' }, 't').account);
    const acc = accs[0] ?? { id: '' };
    const prof = addProfile(w.db, { name: 'anti', runner: 'agy', ...(opts.link !== false && accs[0] ? { account: acc.id } : {}) }, 't');
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: '해 줘', profile: prof.id }, 'test');
    w.engine.start();
    await until(() => !!w.db.get("SELECT 1 FROM runs WHERE task_id = ? AND stage = 'work' AND status != 'running'", task.id), '작업 단계 실행 끝');
    await w.engine.stop();
    return {
      rows: w.db.all('SELECT l.account_id, a.name AS account, l.window, l.utilization FROM account_cli_limits l JOIN accounts a ON a.id = l.account_id ORDER BY a.name, l.window'),
      events: w.db.all("SELECT type, task_id, message, data FROM events WHERE type LIKE 'account.limits%' ORDER BY id"),
      taskId: task.id, accountId: acc.id,
    };
  } finally {
    process.env.PATH = path;
    w.cleanup();
  }
}

test('큐 실행(가짜 agy): 작업 단계가 끝난 뒤 /usage 자동 조회가 그 계정에 묶음별 4행으로 저장된다', async () => {
  const s = stubBin();
  const { rows, events, accountId } = await withProbe(() => queueRun(s));
  assert.equal(usageCalls(s.calls()), 1, '/usage는 한 번');
  assert.deepEqual(rows.map((r) => [r.account_id, r.window, r.utilization]), [
    [accountId, 'claude_gpt:five_hour', 0],
    [accountId, 'claude_gpt:seven_day', 0],
    [accountId, 'gemini:five_hour', 0],
    [accountId, 'gemini:seven_day', 0.51],
  ]);
  assert.deepEqual(events, [], '성공하면 실패 사건이 없다');
});

test('큐 실행(가짜 agy): 실행 뒤 /usage 자동 조회가 실패하면 그 작업의 사건에 고정 문구로 남는다(CLI 출력은 싣지 않음 · 관측 없음)', async () => {
  const s = stubBin('비밀스러운 CLI 출력 sk-fake-123', 3);
  const { rows, events, taskId, accountId } = await withProbe(() => queueRun(s));
  assert.equal(usageCalls(s.calls()), 2, '실패 뒤 한 번 더 읽고 그래도 실패');
  assert.deepEqual(rows, []);
  assert.equal(events.length, 1);
  const e = events[0]!;
  assert.equal(e.type, 'account.limits_read_failed');
  assert.equal(e.task_id, taskId);
  assert.match(e.message, /google/);
  assert.match(e.message, /종료 코드 3/);
  assert.equal(JSON.parse(e.data).account_id, accountId);
  assert.equal(JSON.parse(e.data).reason, 'exit');
  assert.doesNotMatch(JSON.stringify(e), /비밀스러운|sk-fake/);
});

test('큐 실행(가짜 agy): 자동 조회가 꺼져 있거나 쿨다운 안이면 실패 사건을 남기지 않는다', async () => {
  const off = stubBin(null, 3);
  const r1 = await withProbe(async () => {
    agyUsageProbe.enabled = false;
    return queueRun(off);
  });
  assert.equal(usageCalls(off.calls()), 0);
  assert.deepEqual(r1.events, []);
  const cool = stubBin(null, 3);
  const r2 = await withProbe(async () => {
    // 같은 프로세스에서 방금 조회한 것처럼 쿨다운을 건다.
    await probeAgyUsageManual({ ...process.env, PATH: `${stubBin().bin}:${process.env.PATH}` }, { force: true });
    return queueRun(cool);
  });
  assert.equal(usageCalls(cool.calls()), 0);
  assert.deepEqual(r2.events, []);
});

test('큐 실행(가짜 agy): 프로필에 계정을 잇지 않았어도(CLI 기본 로그인) 실행 뒤 /usage 관측이 등록된 agy 계정 모두에 남는다 — 운영에서 agy 줄이 비던 길', async () => {
  const s = stubBin();
  const { rows, events } = await withProbe(() => queueRun(s, { link: false, accounts: ['google', 'google2'] }));
  assert.equal(usageCalls(s.calls()), 1, '계정이 둘이어도 /usage는 한 번(CLI 로그인 하나)');
  assert.deepEqual(rows.map((r) => [r.account, r.window, r.utilization]), [
    ['google', 'claude_gpt:five_hour', 0],
    ['google', 'claude_gpt:seven_day', 0],
    ['google', 'gemini:five_hour', 0],
    ['google', 'gemini:seven_day', 0.51],
    ['google2', 'claude_gpt:five_hour', 0],
    ['google2', 'claude_gpt:seven_day', 0],
    ['google2', 'gemini:five_hour', 0],
    ['google2', 'gemini:seven_day', 0.51],
  ]);
  assert.deepEqual(events, []);
});

test('큐 실행(가짜 agy): 프로필에 계정이 없고 agy 계정도 하나도 없으면 /usage를 부르지 않는다(남길 곳이 없다)', async () => {
  const s = stubBin();
  const { rows, events } = await withProbe(() => queueRun(s, { link: false, accounts: [] }));
  assert.equal(usageCalls(s.calls()), 0);
  assert.deepEqual(rows, []);
  assert.deepEqual(events, []);
});

test('큐 실행(가짜 agy): 계정 없이 돈 실행의 자동 조회가 실패하면 고정 문구 사건이 남는다(계정 이름 대신 CLI 기본 로그인)', async () => {
  const s = stubBin('비밀스러운 CLI 출력', 3);
  const { rows, events } = await withProbe(() => queueRun(s, { link: false }));
  assert.deepEqual(rows, []);
  assert.equal(events.length, 1);
  assert.equal(events[0]!.type, 'account.limits_read_failed');
  assert.match(events[0]!.message, /CLI 기본 로그인/);
  assert.doesNotMatch(JSON.stringify(events[0]), /비밀스러운/);
});

test('agy 한도 자동 조회의 제한 시간은 30초 — 실제 agy 1.5.13의 /usage가 쉬는 컴퓨터에서도 6 ~ 7초 걸려 10초로는 바쁠 때 넘긴다(2026-12-07 실측)', () => {
  assert.ok(agyUsageProbe.timeoutMs >= 30_000);
});

test('큐 실행(가짜 agy): 실행 뒤 첫 /usage가 잠깐 실패해도(종료 코드 · 빈 출력) 한 번 더 읽어 그 계정에 관측이 남고 실패 사건은 없다', async () => {
  for (const [usage, failExit] of [[USAGE_TEXT, '1'], [USAGE_TEXT, '0']] as const) {
    const s = stubBin(usage);
    // '1': 첫 조회가 종료 코드 1로 끝남 · '0': 첫 조회가 아무것도 내지 않고 0으로 끝남(해석할 것이 없음)
    writeFileSync(join(s.bin, 'agy.usage.fail-first'), failExit);
    const { rows, events, accountId } = await withProbe(() => queueRun(s));
    assert.equal(usageCalls(s.calls()), 2, `첫 조회 실패(${failExit}) 뒤 한 번 더`);
    assert.deepEqual(rows.map((r) => [r.account_id, r.window, r.utilization]), [
      [accountId, 'claude_gpt:five_hour', 0],
      [accountId, 'claude_gpt:seven_day', 0],
      [accountId, 'gemini:five_hour', 0],
      [accountId, 'gemini:seven_day', 0.51],
    ]);
    assert.deepEqual(events, [], '다시 읽어 성공하면 실패 사건이 없다');
  }
});

test('큐 실행(가짜 agy): /usage가 두 번 모두 실패하면 지어내지 않고 실패 사건만 남긴다(다시 읽기는 한 번뿐)', async () => {
  const s = stubBin('읽을 수 없는 출력', 0);
  const { rows, events } = await withProbe(() => queueRun(s));
  assert.equal(usageCalls(s.calls()), 2);
  assert.deepEqual(rows, []);
  assert.equal(events.length, 1);
  assert.equal(JSON.parse(events[0]!.data).reason, 'empty');
});
