// Codex 계정 한도 사용률(5시간 · 7일 창) 읽기 · 저장.
// 실제 codex CLI · 실제 ~/.codex · 실제 모델을 부르지 않는다 — 임시 CODEX_HOME과 PATH 앞의 대역 스크립트, 지어낸 값만 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, world } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { codexRateLimits, rateLimitCollector } from '../src/engine/tokens.ts';
import { codexRunner, readCodexRolloutLimits } from '../src/engine/runners/codex.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createSession, enqueueTurn } from '../src/core/sessions.ts';
import { runUsageByAccount } from '../src/core/usage.ts';
import { SessionRunner } from '../src/agent/runner.ts';

const R5 = 1_796_000_000; // 지어낸 초 단위 초기화 시각
const R7 = 1_796_500_000;
const limitsObj = (p5 = 11.0, p7 = 17.0, extra: Row = {}) => ({
  limit_id: 'codex', limit_name: null,
  primary: { used_percent: p5, window_minutes: 300, resets_at: R5 },
  secondary: { used_percent: p7, window_minutes: 10080, resets_at: R7 },
  credits: { has_credits: false, unlimited: false, balance: '0' }, plan_type: 'plus', ...extra,
});
const rolloutLine = (p5 = 11.0, p7 = 17.0) => JSON.stringify({ timestamp: '2026-12-04T00:00:00.000Z', type: 'event_msg', payload: { type: 'token_count', info: null, rate_limits: limitsObj(p5, p7) } });
const chatLine = JSON.stringify({ timestamp: '2026-12-04T00:00:00.000Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '비밀 대화 글 secret-xyz' }] } });

// ───────────── 순수 해석 ─────────────

test('codexRateLimits: primary(300분) · secondary(10080분)를 5시간 · 7일 창으로 바꾸고 네 칸만 옮긴다', () => {
  const ev = { type: 'event_msg', payload: { type: 'token_count', rate_limits: limitsObj() } };
  const got = codexRateLimits(ev);
  assert.deepEqual(got, [
    { window: 'five_hour', utilization: 0.11, resets_at: R5 * 1000, status: null },
    { window: 'seven_day', utilization: 0.17, resets_at: R7 * 1000, status: null },
  ]);
  for (const o of got) assert.deepEqual(Object.keys(o), ['window', 'utilization', 'resets_at', 'status']);
  // 최상위 rate_limits도, JSON 문자열도 읽는다
  assert.equal(codexRateLimits({ type: 'token_count', rate_limits: limitsObj(50, 1) }).length, 2);
  assert.deepEqual(codexRateLimits(JSON.stringify(ev)), got);
  // limit_id가 없어도 받는다
  assert.equal(codexRateLimits({ rate_limits: { ...limitsObj(), limit_id: undefined } }).length, 2);
});

test('codexRateLimits: 다른 버킷 · 모르는 창 · 꼴이 틀린 값은 예외 없이 버린다', () => {
  assert.deepEqual(codexRateLimits({ rate_limits: limitsObj(11, 17, { limit_id: 'other_bucket' }) }), []);
  assert.deepEqual(codexRateLimits({ rate_limits: { limit_id: 'codex', primary: { used_percent: 5, window_minutes: 60, resets_at: R5 } } }), []);
  const bad = (w: Row) => codexRateLimits({ rate_limits: { limit_id: 'codex', primary: w } });
  assert.deepEqual(bad({ used_percent: '11', window_minutes: 300, resets_at: R5 }), []);
  assert.deepEqual(bad({ used_percent: -1, window_minutes: 300, resets_at: R5 }), []);
  assert.deepEqual(bad({ used_percent: 100.5, window_minutes: 300, resets_at: R5 }), []);
  assert.deepEqual(bad({ used_percent: 10, window_minutes: 300 }), []);
  assert.deepEqual(bad({ used_percent: 10, window_minutes: 300, resets_at: 0 }), []);
  assert.deepEqual(bad({ used_percent: 10, window_minutes: 300, resets_at: -5 }), []);
  assert.deepEqual(codexRateLimits('{"rate_limits": {'), []);
  assert.deepEqual(codexRateLimits(null), []);
  assert.deepEqual(codexRateLimits(undefined), []);
  assert.deepEqual(codexRateLimits({ rate_limits: null }), []);
  assert.deepEqual(codexRateLimits({ type: 'rate_limit_event', rate_limit_info: { rateLimitType: 'five_hour', utilization: 0.5, resetsAt: R5 } }), [], 'Claude 줄은 Codex 해석에 걸리지 않는다');
});

test('rateLimitCollector(codexRateLimits): 창마다 마지막 관측만 남기고, 기본값은 Claude 해석 그대로', () => {
  const c = rateLimitCollector(codexRateLimits);
  c.see({ rate_limits: limitsObj(10, 20) }, 1);
  c.see({ rate_limits: limitsObj(12, 21) }, 2);
  assert.deepEqual(c.list().map((o) => [o.window, o.utilization, o.observed_at]), [['five_hour', 0.12, 2], ['seven_day', 0.21, 2]]);
  const d = rateLimitCollector();
  d.see({ rate_limits: limitsObj() }, 1);
  assert.deepEqual(d.list(), []);
  d.see({ type: 'rate_limit_event', rate_limit_info: { rateLimitType: 'five_hour', utilization: 0.5, resetsAt: R5 } }, 1);
  assert.equal(d.list().length, 1);
});

// ───────────── rollout 파일 읽기 ─────────────

function writeRollout(home: string, name: string, lines: string[], mtimeSec?: number, day = ['2026', '12', '04']): string {
  const dir = join(home, 'sessions', ...day);
  mkdirSync(dir, { recursive: true });
  const p = join(dir, name);
  writeFileSync(p, `${lines.join('\n')}\n`);
  if (mtimeSec !== undefined) utimesSync(p, mtimeSec, mtimeSec);
  return p;
}

test('readCodexRolloutLimits: 스레드 이름이 든 파일에서 창별 마지막 관측만 꺼낸다(대화 글은 옮기지 않는다)', () => {
  const home = tmp('codex-home');
  writeRollout(home, 'rollout-2026-12-04T00-00-00-th-1.jsonl', [chatLine, rolloutLine(5, 15), chatLine, rolloutLine(11, 17)]);
  // 더 새 다른 스레드 파일이 있어도 일치하는 것을 고른다
  writeRollout(home, 'rollout-2026-12-04T00-10-00-th-other.jsonl', [rolloutLine(90, 90)]);
  const got = readCodexRolloutLimits(home, { threadId: 'th-1', sinceMs: Date.now(), nowMs: 42 });
  assert.deepEqual(got, [
    { window: 'five_hour', utilization: 0.11, resets_at: R5 * 1000, status: null, observed_at: 42 },
    { window: 'seven_day', utilization: 0.17, resets_at: R7 * 1000, status: null, observed_at: 42 },
  ]);
  assert.ok(!JSON.stringify(got).includes('secret'));
});

test('readCodexRolloutLimits: 스레드를 모르면 sinceMs 뒤에 바뀐 가장 새 파일 하나만 읽는다', () => {
  const home = tmp('codex-home');
  const since = Date.now();
  const old = Math.floor(since / 1000) - 3600;
  writeRollout(home, 'rollout-a-old.jsonl', [rolloutLine(70, 70)], old);
  assert.deepEqual(readCodexRolloutLimits(home, { sinceMs: since }), [], '실행 전에 바뀐 파일은 무시한다');
  writeRollout(home, 'rollout-b-new.jsonl', [rolloutLine(33, 44)], Math.floor(since / 1000) + 5);
  writeRollout(home, 'notes.jsonl', [rolloutLine(99, 99)], Math.floor(since / 1000) + 10);
  writeRollout(home, 'rollout-c-newer.jsonl', [rolloutLine(1, 2)], Math.floor(since / 1000) + 8, ['2026', '12', '03']);
  const got = readCodexRolloutLimits(home, { threadId: 'th-none', sinceMs: since });
  assert.deepEqual(got.map((o) => o.utilization), [0.01, 0.02], '가장 새 rollout 파일(다른 날짜 폴더여도) — rollout-*.jsonl이 아닌 파일은 보지 않는다');
});

test('readCodexRolloutLimits: 스레드가 없거나 안 맞으면 날짜 폴더 전체에서 sinceMs 뒤 mtime이 가장 새 파일을 고른다(최근 폴더 수에 묶이지 않는다)', () => {
  const home = tmp('codex-home');
  const since = Date.now();
  const s = Math.floor(since / 1000);
  // 더 새 날짜 폴더 10개에는 실행 전에 바뀐 파일만 있다
  for (let d = 10; d <= 19; d++) writeRollout(home, `rollout-2026-11-${d}-x.jsonl`, [rolloutLine(80, 80)], s - 3600, ['2026', '11', String(d)]);
  // 이번 실행이 이어 쓴 오래된 날짜 폴더의 파일(이어 가기 등)
  writeRollout(home, 'rollout-2026-10-01-resumed.jsonl', [rolloutLine(21, 31)], s + 5, ['2026', '10', '01']);
  assert.deepEqual(readCodexRolloutLimits(home, { sinceMs: since }).map((o) => o.utilization), [0.21, 0.31]);
  assert.deepEqual(readCodexRolloutLimits(home, { threadId: 'th-none', sinceMs: since }).map((o) => o.utilization), [0.21, 0.31]);
  // 더 오래된 폴더에 더 새 mtime 파일이 있으면 그것을 고른다
  writeRollout(home, 'rollout-2025-01-01-later.jsonl', [rolloutLine(3, 4)], s + 9, ['2025', '01', '01']);
  assert.deepEqual(readCodexRolloutLimits(home, { sinceMs: since }).map((o) => o.utilization), [0.03, 0.04]);
});

test('readCodexRolloutLimits: sessions 폴더가 없거나 비어 있으면 []이고, auth.json은 상관없다', () => {
  const home = tmp('codex-home');
  assert.deepEqual(readCodexRolloutLimits(home, { sinceMs: 0 }), []);
  assert.deepEqual(readCodexRolloutLimits(join(home, 'nope'), { threadId: 'x', sinceMs: 0 }), []);
  mkdirSync(join(home, 'sessions'), { recursive: true });
  writeFileSync(join(home, 'auth.json'), '{"tokens":"fake"}');
  chmodSync(join(home, 'auth.json'), 0o000);
  assert.deepEqual(readCodexRolloutLimits(home, { sinceMs: 0 }), []);
  writeRollout(home, 'rollout-x-th-z.jsonl', [rolloutLine()]);
  assert.equal(readCodexRolloutLimits(home, { threadId: 'th-z', sinceMs: 0 }).length, 2);
  chmodSync(join(home, 'auth.json'), 0o600);
});

// ───────────── 실행기 ─────────────

const RUN_STUB = `#!/bin/sh
cat > /dev/null
[ -n "$STUB_DO" ] && sh "$STUB_DO"
[ -n "$STUB_OUT" ] && cat "$STUB_OUT"
exit \${STUB_EXIT:-0}
`;

async function runStub(opts: { events: Row[]; rollout?: string[]; exit?: number }): Promise<Awaited<ReturnType<typeof codexRunner.run>>> {
  const bin = tmp('bin');
  writeFileSync(join(bin, 'codex'), RUN_STUB);
  chmodSync(join(bin, 'codex'), 0o755);
  const home = tmp('codex-home');
  const work = tmp('work');
  const outFile = join(work, 'out.jsonl');
  writeFileSync(outFile, `${opts.events.map((e) => JSON.stringify(e)).join('\n')}\n`);
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${bin}:${process.env.PATH}`, STUB_OUT: outFile, STUB_EXIT: String(opts.exit ?? 0) };
  if (opts.rollout) {
    const src = join(work, 'rollout.src');
    writeFileSync(src, `${opts.rollout.join('\n')}\n`);
    const doFile = join(work, 'do.sh');
    writeFileSync(doFile, `mkdir -p "$CODEX_HOME/sessions/2026/12/04" && cp "${src}" "$CODEX_HOME/sessions/2026/12/04/rollout-2026-12-04T00-00-00-th1.jsonl"\n`);
    env.STUB_DO = doFile;
  }
  return codexRunner.run({
    mode: 'work', cwd: work, prompt: '해 줘', model: null, account: { id: 'a1', name: 'x', runner: 'codex', config_dir: home }, profile: {}, task: {},
    env, logPath: join(work, 'run.log'), timeoutMs: 30_000, signal: new AbortController().signal, seq: 1,
  });
}

const okEvents = [{ type: 'thread.started', thread_id: 'th1' }, { type: 'item.completed', item: { type: 'agent_message', text: '끝' } }, { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } }];

test('codexRunner: 이번 실행의 rollout 파일에서 5시간 · 7일 창을 읽어 결과에 싣는다', async () => {
  const res = await runStub({ events: okEvents, rollout: [chatLine, rolloutLine(11, 17)] });
  assert.equal(res.ok, true);
  assert.deepEqual(res.rateLimits?.map((o) => [o.window, o.utilization, o.resets_at, o.status]), [['five_hour', 0.11, R5 * 1000, null], ['seven_day', 0.17, R7 * 1000, null]]);
});

test('codexRunner: 일반 오류로 끝나도 관측을 싣고, 한도 실패로 잘못 나누지 않는다', async () => {
  const res = await runStub({ events: [{ type: 'thread.started', thread_id: 'th1' }, { type: 'error', message: 'something broke' }], rollout: [rolloutLine(11, 17)], exit: 1 });
  assert.equal(res.ok, false);
  assert.equal(res.failureClass, 'error');
  assert.equal(res.rateLimits?.length, 2);
});

test('codexRunner: 출력 흐름에 rate_limits가 오면 rollout 없이도 싣고, 그 줄로 한도 실패를 만들지 않는다', async () => {
  const res = await runStub({ events: [{ type: 'thread.started', thread_id: 'th1' }, { type: 'token_count', rate_limits: limitsObj(40, 60) }, { type: 'error', message: 'something broke' }], exit: 1 });
  assert.equal(res.failureClass, 'error');
  assert.deepEqual(res.rateLimits?.map((o) => o.utilization), [0.4, 0.6]);
  const ok = await runStub({ events: [{ type: 'event_msg', payload: { type: 'token_count', rate_limits: limitsObj(40, 60) } }, ...okEvents] });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.rateLimits?.map((o) => o.utilization), [0.4, 0.6]);
});

// ───────────── CLI 대화 · 저장 ─────────────

const CHAT_STUB = `#!/bin/sh
d=$(dirname "$0"); me=$(basename "$0")
n=$(cat "$d/$me.n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$d/$me.n"
cat > /dev/null
[ -f "$d/$me.do.$n" ] && sh "$d/$me.do.$n"
[ -f "$d/$me.out.$n" ] && cat "$d/$me.out.$n"
exit 0
`;

async function chatTurn(withAccount: boolean): Promise<{ rows: Row[]; usage: Row | undefined }> {
  const w = world({ verify: [] });
  const bin = tmp('bin');
  writeFileSync(join(bin, 'codex'), CHAT_STUB);
  chmodSync(join(bin, 'codex'), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  try {
    const home = tmp('codex-home');
    const src = join(home, '..', `rollout-src-${Date.now()}`);
    writeFileSync(src, `${chatLine}\n${rolloutLine(11, 17)}\n`);
    writeFileSync(join(bin, 'codex.do.1'), `mkdir -p "${home}/sessions/2026/12/04" && cp "${src}" "${home}/sessions/2026/12/04/rollout-2026-12-04T00-00-00-th-c1.jsonl"\n`);
    writeFileSync(join(bin, 'codex.out.1'), `${okEvents.map((e) => JSON.stringify(e.type === 'thread.started' ? { ...e, thread_id: 'th-c1' } : e)).join('\n')}\n`);
    const acc = withAccount ? addAccount(w.db, { name: 'chatgpt', runner: 'codex', config_dir: home }, 't').account : null;
    const prof = addProfile(w.db, { name: 'gpt', runner: 'codex', ...(acc ? { account: acc.id } : {}), permission_mode: 'edit' }, 't');
    const s = createSession(w.db, { profile: prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(w.db, s.id, '안녕', 'user:test');
    const end = Date.now() + 10_000;
    const busy = () => runner.active.size > 0 || w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n > 0;
    do {
      if (Date.now() > end) throw new Error('대화가 끝나지 않음');
      runner.tick();
      await new Promise((r) => setTimeout(r, 15));
    } while (busy());
    assert.ok(existsSync(join(bin, 'codex.n')) && readFileSync(join(bin, 'codex.n'), 'utf8').trim() === '1');
    const rows = w.db.all('SELECT account_id, window, utilization, resets_at, status FROM account_cli_limits ORDER BY window');
    const usage = acc ? runUsageByAccount(w.db, 0, R5 * 1000 - 1000).accounts.find((a) => a.id === acc.id) : undefined;
    return { rows, usage };
  } finally {
    process.env.PATH = path;
    for (const ac of runner.active.values()) ac.abort();
    w.cleanup();
  }
}

test('Codex CLI 대화: 계정이 있으면 rollout의 창 관측이 account_cli_limits에 남고 사용량 표에 잡힌다', async () => {
  const { rows, usage } = await chatTurn(true);
  assert.deepEqual(rows.map((r) => [r.window, r.utilization, r.resets_at, r.status]), [['five_hour', 0.11, R5 * 1000, null], ['seven_day', 0.17, R7 * 1000, null]]);
  assert.equal(usage!.limits.five_hour.utilization, 0.11);
  assert.equal(usage!.limits.seven_day.utilization, 0.17);
});

test('Codex CLI 대화: 계정이 없으면 남기지 않는다', async () => {
  const { rows } = await chatTurn(false);
  assert.deepEqual(rows, []);
});
