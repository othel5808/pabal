// 창 크기 알아내기 2/3: native 대화 루프 · /context · 대화 상세 응답 · iris doctor가 1단계의 정하는 순서(src/core/context-window.ts)를 쓴다.
// 임시 홈 · 대본 모델 호출(deps.call) · 대역 fetch(창 읽기)만 쓴다. 바깥 접속 없음, 시간에 기대지 않는다(시각은 넣어 주는 값).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world } from './helpers.ts';
import type { Db, Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createSession, getSession } from '../src/core/sessions.ts';
import { listEvents } from '../src/core/events.ts';
import { assumedWindowNotice, contextLines } from '../src/core/context-usage.ts';
import { AccountSwitched, runTurn, sessionContextUsage, type LoopDeps, type ModelCall } from '../src/agent/loop.ts';
import { routedCall } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import type { ModelRequest, ModelResponse } from '../src/agent/types.ts';
import { createApp } from '../src/server/server.ts';

const BASE = 'http://127.0.0.1:9/v1';
const MODEL_CALLS = ['/chat/completions', '/messages', '/api/chat', '/api/generate', '/completions', '/responses', '/embeddings'];

/** 창 읽기용 대역 fetch. 주소 → 응답(표에 없으면 404), 'throw'는 네트워크 예외. 부른 주소를 모두 남긴다. */
function fakeFetch(routes: Record<string, unknown | 'throw'>, seen: string[]): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    seen.push(url);
    const r = routes[url];
    if (r === 'throw') throw new TypeError('fetch failed: connect ECONNREFUSED');
    if (r === undefined) return new Response('{"error":"not found"}', { status: 404, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify(r), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
}

type Step = { text?: string; tool?: boolean; input?: number };
/** 대본 모델 호출: 차례대로 답한다. 목적(main · compact …)과 요청을 남긴다. */
function scripted(steps: Step[]): { call: ModelCall; purposes: string[]; reqs: ModelRequest[] } {
  const purposes: string[] = [];
  const reqs: ModelRequest[] = [];
  let i = 0;
  const call: ModelCall = async (req, purpose) => {
    purposes.push(purpose);
    reqs.push({ ...req, messages: structuredClone(req.messages), signal: undefined, onText: undefined });
    const st = purpose === 'compact' ? { text: '요약: echo를 했다. 다음: 끝낸다.' } : steps[Math.min(i++, steps.length - 1)]!;
    const res: ModelResponse = {
      content: st.tool ? [{ type: 'tool_use', id: `tu_${i}`, name: 'bash', input: { command: 'echo hi' } }] : [{ type: 'text', text: st.text ?? '끝.' }],
      stopReason: st.tool ? 'tool_use' : 'end_turn', model: req.model,
      usage: { input: st.input ?? 100, output: 10, cacheRead: 0, cacheWrite: 0 },
    };
    return { res, account: null, requested: null };
  };
  return { call, purposes, reqs };
}

function setup(profileExtra: Row = {}) {
  const w = world({ verify: [] });
  const { account } = addAccount(w.db, { name: 'local', runner: 'native', provider: 'openai', base_url: BASE }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'm1', permission_mode: 'auto', ...profileExtra } as Row, 't');
  return { ...w, acc: account, prof };
}

function deps(db: Db, call: ModelCall, routes: Record<string, unknown>, seen: string[]): LoopDeps {
  return { db, call, signal: new AbortController().signal, windowDeps: { fetch: fakeFetch(routes, seen), env: {}, now: () => 1_000_000, timeoutMs: 1000 } };
}

const serverSays10k = { [`${BASE}/models/m1`]: { id: 'm1', context_length: 10_000 } };
const assumedEvents = (db: Db, sid: string) =>
  listEvents(db, { limit: 500 }).filter((e) => e.type === 'session.context_warn' && e.data.session_id === sid && e.data.window_source === 'assumed');

function assertNoModelCall(seen: string[]): void {
  for (const u of seen) for (const p of MODEL_CALLS) assert.ok(!new URL(u).pathname.endsWith(p), `창 읽기가 모델을 부르는 길을 썼다: ${u}`);
}

test('루프: 프로필에 창이 없고 서버가 10,000을 알려 주면 자동 요약 문턱 7,500을 따른다 · 창 읽기는 모델을 부르지 않는다', async () => {
  const h = setup();
  try {
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    const m = scripted([{ tool: true, input: 7_600 }, { text: '끝.' }]);
    const seen: string[] = [];
    const r = await runTurn(deps(h.db, m.call, serverSays10k, seen), s.id, '해 줘');
    assert.equal(r.stop, 'end_turn');
    assert.deepEqual(m.purposes, ['main', 'compact', 'main'], '7,600 > 7,500이라 다음 요청 전에 요약');
    assert.ok(seen.length > 0, '서버에서 읽었다');
    assertNoModelCall(seen);
    assert.equal(assumedEvents(h.db, s.id).length, 0, '서버에서 읽었으면 가정 경고가 없다');
    // /context(iris chat · 웹이 같이 쓰는 함수): 네트워크 없이 기억된 값과 출처.
    const u = sessionContextUsage(h.db, s.id);
    assert.equal(u.window, 10_000);
    assert.equal(u.window_source, 'server');
    assert.match(contextLines(u).join('\n'), /창 크기 출처: 서버에서 읽음/);
  } finally { h.cleanup(); }
});

test('루프: 서버 읽기가 실패하면 200,000 가정으로 돌고 차례는 막히지 않는다 — 가정 경고는 대화마다 한 번, 모델에게 가는 글에는 없다', async () => {
  const h = setup();
  try {
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    const m = scripted([{ tool: true, input: 7_600 }, { text: '끝.' }, { text: '또 끝.' }]);
    const seen: string[] = [];
    const routes = { [`${BASE.replace(/\/v1$/, '')}/api/version`]: 'throw', [`${BASE}/models/m1`]: 'throw', [`${BASE}/models`]: 'throw' };
    const r1 = await runTurn(deps(h.db, m.call, routes, seen), s.id, '해 줘');
    assert.equal(r1.stop, 'end_turn');
    assert.deepEqual(m.purposes, ['main', 'main'], '200,000 가정이면 7,600은 문턱 아래 — 요약 없음');
    const r2 = await runTurn(deps(h.db, m.call, routes, seen), s.id, '한 번 더');
    assert.equal(r2.stop, 'end_turn');
    const ev = assumedEvents(h.db, s.id);
    assert.equal(ev.length, 1, '같은 대화의 두 차례에서 한 번만');
    assert.equal(ev[0]!.message, assumedWindowNotice(200_000));
    const sent = JSON.stringify(m.reqs.map((q) => ({ system: q.system, messages: q.messages })));
    assert.ok(!sent.includes(assumedWindowNotice(200_000)), '가정 경고가 모델 요청에 들어감');
    assertNoModelCall(seen);
    const u = sessionContextUsage(h.db, s.id);
    assert.equal(u.window_source, 'assumed');
    assert.match(contextLines(u).join('\n'), /창 크기 출처: 가정/);
  } finally { h.cleanup(); }
});

test('루프: 프로필에 창이 있으면 서버에 묻지 않고 경고도 없다', async () => {
  const h = setup({ context_window: 50_000 });
  try {
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    const m = scripted([{ text: '네.' }]);
    const seen: string[] = [];
    await runTurn(deps(h.db, m.call, serverSays10k, seen), s.id, '안녕');
    assert.equal(seen.length, 0);
    assert.equal(assumedEvents(h.db, s.id).length, 0);
    assert.equal(sessionContextUsage(h.db, s.id).window_source, 'profile');
  } finally { h.cleanup(); }
});

test('루프: 모델 호출이 대체 계정으로 옮겨 가면 그 계정의 창 크기로 자동 요약 · 경고 · /context를 정한다', async () => {
  const w = world({ verify: [] });
  try {
    const BASE_B = 'http://127.0.0.1:9/b/v1';
    const { account: a } = addAccount(w.db, { name: 'main', runner: 'native', provider: 'openai', base_url: BASE }, 't');
    const { account: b } = addAccount(w.db, { name: 'spare', runner: 'native', provider: 'openai', base_url: BASE_B }, 't');
    const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: a.id, fallback_accounts: [b.id], model: 'm1', permission_mode: 'auto' } as Row, 't');
    const s = createSession(w.db, { profile: prof.id, project: 'demo' }, 'user:test');
    const m = scripted([{ tool: true, input: 7_600 }, { text: '끝.' }]);
    // 대체 계정(b)이 실제로 답한다 — routedCall처럼 기본 계정(a)이 한도에 걸려 한도 대기로 올라간 뒤 옮겨 간다.
    const call: ModelCall = async (req, purpose) => {
      w.db.run("INSERT OR IGNORE INTO account_states (account_id, model, status, reason, set_by, measured_at, release_at) VALUES (?, '*', 'limited', '지어낸 한도', 'test', 1, NULL)", a.id);
      return { ...(await m.call(req, purpose)), account: b, requested: a };
    };
    const seen: string[] = [];
    const routes = { [`${BASE}/models/m1`]: { id: 'm1', context_length: 200_000 }, [`${BASE_B}/models/m1`]: { id: 'm1', context_length: 10_000 } };
    const r = await runTurn(deps(w.db, call, routes, seen), s.id, '해 줘');
    assert.equal(r.stop, 'end_turn');
    assert.deepEqual(m.purposes, ['main', 'compact', 'main'], '대체 계정의 창 10,000 → 문턱 7,500을 넘어 요약');
    assertNoModelCall(seen);
    const ev = listEvents(w.db, { limit: 500 }).filter((e) => e.type === 'session.context_warn' && e.data.session_id === s.id && e.data.stage);
    assert.ok(ev.length > 0 && ev.every((e) => e.data.window === 10_000), '경고는 대체 계정의 창으로 계산');
    const u = sessionContextUsage(w.db, s.id);
    assert.equal(u.window, 10_000, '/context도 마지막에 답한 계정의 창');
    assert.equal(u.window_source, 'server');
  } finally { w.cleanup(); }
});

test('루프: 기본 계정이 막혀 다음 호출이 대체 계정으로 갈 때는 호출 전 자동 요약도 대체 계정의 창으로 판단한다', async () => {
  const w = world({ verify: [] });
  try {
    const BASE_B = 'http://127.0.0.1:9/b/v1';
    const { account: a } = addAccount(w.db, { name: 'main', runner: 'native', provider: 'openai', base_url: BASE }, 't');
    const { account: b } = addAccount(w.db, { name: 'spare', runner: 'native', provider: 'openai', base_url: BASE_B }, 't');
    const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: a.id, fallback_accounts: [b.id], model: 'm1', permission_mode: 'auto' } as Row, 't');
    const s = createSession(w.db, { profile: prof.id, project: 'demo' }, 'user:test');
    const routes = { [`${BASE}/models/m1`]: { id: 'm1', context_length: 200_000 }, [`${BASE_B}/models/m1`]: { id: 'm1', context_length: 10_000 } };
    // 첫 차례: 기본 계정(a, 창 200,000)이 8,000토큰으로 답한다 — a의 문턱 150,000 아래라 요약 없음.
    const m1 = scripted([{ text: '첫 답.', input: 8_000 }]);
    const callA: ModelCall = async (req, purpose) => ({ ...(await m1.call(req, purpose)), account: a, requested: a });
    await runTurn(deps(w.db, callA, routes, []), s.id, '하나');
    assert.deepEqual(m1.purposes, ['main']);
    // a가 한도 대기에 들어가 다음 호출은 대체 계정(b, 창 10,000)으로 간다.
    w.db.run("INSERT INTO account_states (account_id, model, status, reason, set_by, measured_at, release_at) VALUES (?, '*', 'limited', '지어낸 한도', 'test', 1, NULL)", a.id);
    const m2 = scripted([{ text: '끝.', input: 100 }]);
    const callB: ModelCall = async (req, purpose) => ({ ...(await m2.call(req, purpose)), account: b, requested: a });
    const r = await runTurn(deps(w.db, callB, routes, []), s.id, '둘');
    assert.equal(r.stop, 'end_turn');
    assert.deepEqual(m2.purposes, ['compact', 'main'], '8,000 > b의 문턱 7,500 — b로 가는 첫 호출 전에 요약');
  } finally { w.cleanup(); }
});

test('루프: 이전에 답한 계정의 창을 읽지 못해도 그 계정이 한도 대기라 이번 호출이 대체 계정으로 가면, 가정 경고를 내지 않는다(실제로 부를 계정 기준)', async () => {
  const w = world({ verify: [] });
  try {
    const BASE_B = 'http://127.0.0.1:9/b/v1';
    const { account: a } = addAccount(w.db, { name: 'main', runner: 'native', provider: 'openai', base_url: BASE }, 't');
    const { account: b } = addAccount(w.db, { name: 'spare', runner: 'native', provider: 'openai', base_url: BASE_B }, 't');
    const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: a.id, fallback_accounts: [b.id], model: 'm1', permission_mode: 'auto' } as Row, 't');
    const s = createSession(w.db, { profile: prof.id, project: 'demo' }, 'user:test');
    // 첫 차례: a가 답한다(a의 창은 서버에서 읽음).
    const m1 = scripted([{ text: '첫 답.' }]);
    await runTurn(deps(w.db, async (req, purpose) => ({ ...(await m1.call(req, purpose)), account: a, requested: a }), { [`${BASE}/models/m1`]: { id: 'm1', context_length: 200_000 } }, []), s.id, '하나');
    // 이틀 뒤: a의 서버는 창을 알려 주지 않고(읽기 실패) a는 한도 대기 — 다음 호출은 b(창 10,000을 알려 줌)로 간다.
    w.db.run("INSERT INTO account_states (account_id, model, status, reason, set_by, measured_at, release_at) VALUES (?, '*', 'limited', '지어낸 한도', 'test', 1, NULL)", a.id);
    const routes = { [`${BASE}/models/m1`]: 'throw', [`${BASE}/models`]: 'throw', [`${BASE_B}/models/m1`]: { id: 'm1', context_length: 10_000 } };
    const m2 = scripted([{ text: '끝.' }]);
    const later = { ...deps(w.db, async (req, purpose) => ({ ...(await m2.call(req, purpose)), account: b, requested: a }), routes, []) };
    later.windowDeps = { ...later.windowDeps!, now: () => 1_000_000 + 2 * 86_400_000 };
    const r = await runTurn(later, s.id, '둘');
    assert.equal(r.stop, 'end_turn');
    assert.equal(assumedEvents(w.db, s.id).length, 0, '부르지 않은 계정(a)의 가정 경고가 나왔다');
    assert.equal(getSession(w.db, s.id).state.window_assumed_noted, undefined);
  } finally { w.cleanup(); }
});

/**
 * 한 호출 안에서 옮겨 감: 기본 계정(a)으로 부르려다 a가 한도 오류를 내고, 같은 호출이 대체 계정(b)으로 다시 부른다(routedCall의 꼴 —
 * 계정마다 부르기 직전에 opts.onAccount를 부르고, true면 부르지 않고 AccountSwitched를 던진다. 그 꼴 자체는 아래 routedCall 시험이 본다).
 */
async function switchInsideCall(windowA: number, windowB: number) {
  const w = world({ verify: [] });
  const BASE_B = 'http://127.0.0.1:9/b/v1';
  const { account: a } = addAccount(w.db, { name: 'main', runner: 'native', provider: 'openai', base_url: BASE }, 't');
  const { account: b } = addAccount(w.db, { name: 'spare', runner: 'native', provider: 'openai', base_url: BASE_B }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: a.id, fallback_accounts: [b.id], model: 'm1', permission_mode: 'auto' } as Row, 't');
  const s = createSession(w.db, { profile: prof.id, project: 'demo' }, 'user:test');
  const routes = { [`${BASE}/models/m1`]: { id: 'm1', context_length: windowA }, [`${BASE_B}/models/m1`]: { id: 'm1', context_length: windowB } };
  // 첫 차례: a가 8,000토큰으로 답한다.
  const m1 = scripted([{ text: '첫 답.', input: 8_000 }]);
  await runTurn(deps(w.db, async (req, purpose) => ({ ...(await m1.call(req, purpose)), account: a, requested: a }), routes, []), s.id, '하나');
  // 둘째 차례: 주 호출이 a를 고른 뒤 a가 한도 오류 → 같은 호출 안에서 b로.
  const m2 = scripted([{ text: '끝.', input: 100 }]);
  const toB: ModelRequest[] = [];
  const call: ModelCall = async (req, purpose, opts) => {
    const limited = w.db.get("SELECT 1 FROM account_states WHERE account_id = ? AND status = 'limited'", a.id);
    if (!limited) {
      if (await opts?.onAccount?.(a)) throw new AccountSwitched(a);
      w.db.run("INSERT INTO account_states (account_id, model, status, reason, set_by, measured_at, release_at) VALUES (?, '*', 'limited', '지어낸 한도', 'test', 1, NULL)", a.id);
    }
    if (await opts?.onAccount?.(b)) throw new AccountSwitched(b);
    if (purpose === 'main') toB.push({ ...req, messages: structuredClone(req.messages), signal: undefined, onText: undefined });
    return { ...(await m2.call(req, purpose)), account: b, requested: a };
  };
  const r = await runTurn(deps(w.db, call, routes, []), s.id, '둘');
  return { w, s, r, m2, toB };
}

test('루프: 한 호출 안에서 기본 계정의 한도 오류로 창이 작은 대체 계정으로 옮겨 가면, 대체 계정으로 가는 요청은 요약된 뒤에 나간다', async () => {
  const { w, r, m2, toB } = await switchInsideCall(200_000, 10_000);
  try {
    assert.equal(r.stop, 'end_turn');
    assert.deepEqual(m2.purposes, ['compact', 'main'], '8,000 > b의 문턱 7,500 — b로 보내기 전에 요약');
    assert.equal(toB.length, 1, 'b로 간 주 요청은 하나');
    const sent = JSON.stringify(toB[0]!.messages);
    assert.match(sent, /앞부분을 요약으로 바꿨다/, 'b로 간 요청은 요약된 대화');
    assert.ok(!sent.includes('첫 답.'), '요약 없이 큰 대화가 그대로 가지 않는다');
  } finally { w.cleanup(); }
});

test('루프: 한 호출 안에서 옮겨 가도 창이 같으면 지금 동작 그대로(요약 없음)', async () => {
  const { w, r, m2, toB } = await switchInsideCall(200_000, 200_000);
  try {
    assert.equal(r.stop, 'end_turn');
    assert.deepEqual(m2.purposes, ['main']);
    assert.match(JSON.stringify(toB[0]!.messages), /첫 답\./);
  } finally { w.cleanup(); }
});

test('routedCall: 한도 오류로 대체 계정으로 옮겨 가기 직전에 onAccount를 부르고, true면 부르지 않고 AccountSwitched로 돌아온다', async () => {
  const w = world({ verify: [] });
  try {
    const { account: a } = addAccount(w.db, { name: 'fa', runner: 'native', provider: 'fake' }, 't');
    const { account: b } = addAccount(w.db, { name: 'fb', runner: 'native', provider: 'fake' }, 't');
    const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: a.id, fallback_accounts: [b.id], model: 'm1', permission_mode: 'auto' } as Row, 't');
    const sa = setFakeScript(a.id, [{ error: 'rate_limit' }]);
    const sb = setFakeScript(b.id, [{ text: 'b 답.' }]);
    const req: ModelRequest = { model: 'm1', system: '', messages: [{ role: 'user', content: [{ type: 'text', text: '안녕' }] }], tools: [], maxTokens: 100, effort: null };
    const asked: string[] = [];
    const call = routedCall(w.db, prof.id, { session_id: 'sess_x' }, []);
    await assert.rejects(call(req, 'main', { onAccount: async (acc) => { asked.push(acc.name); return acc.id === b.id; } }), (e) => e instanceof AccountSwitched && e.account.id === b.id);
    assert.deepEqual(asked, ['fa', 'fb'], 'a로 부르기 전 · a의 한도 오류 뒤 b로 부르기 전');
    assert.equal(sa.seen.length, 1);
    assert.equal(sb.seen.length, 0, 'b는 불리지 않았다');
    // 다시 부르면(루프가 요약한 뒤) b가 이미 고른 계정이라 false — b가 답한다.
    const out = await call(req, 'main', { onAccount: async () => false });
    assert.equal(out.account?.id, b.id);
    assert.equal(sb.seen.length, 1);
  } finally { w.cleanup(); }
});

test('서버: /context와 대화 상세에 창 크기 출처(window_source)', async () => {
  const h = setup();
  const app = createApp(h.db, { port: 0, webDir: join(h.db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const get = async (path: string) => (await (await fetch(base + path, { headers: { origin: base } })).json()) as any;
  try {
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    await runTurn(deps(h.db, scripted([{ text: '네.' }]).call, serverSays10k, []), s.id, '안녕');
    const c = (await get(`/api/sessions/${s.id}/context`)).context;
    assert.equal(c.window_source, 'server');
    assert.equal(c.window, 10_000);
    const d = await get(`/api/sessions/${s.id}`);
    assert.equal(d.context.window_source, 'server');
    assert.equal(d.context.window, 10_000);
  } finally {
    await app.close();
    h.cleanup();
  }
});

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function cli(home: string, args: string[]) {
  const env: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete env.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

test('doctor: 창 크기가 가정되는 native 프로필마다 경고 한 줄(종료 코드 그대로), 프로필에 창이 있으면 없음', () => {
  const w = world({ verify: [] });
  try {
    const { account } = addAccount(w.db, { name: 'fk', runner: 'native', provider: 'fake' }, 't');
    addProfile(w.db, { name: 'guess-me', runner: 'native', account: account.id, model: 'fake-1' } as Row, 't');
    addProfile(w.db, { name: 'has-window', runner: 'native', account: account.id, model: 'fake-1', context_window: 64_000 } as Row, 't');
    const before = cli(w.db.home, ['doctor']);
    const lines = before.out.split('\n').filter((l) => l.includes(assumedWindowNotice()));
    assert.equal(lines.length, 1, before.out);
    assert.match(lines[0]!, /guess-me/);
    assert.match(lines[0]!, /fake-1/);
    assert.doesNotMatch(before.out, /has-window.*가정/);
    // --json(업데이트의 진단 걸음이 읽는 점검 표)에도 경고가 실린다 — 프로필 · 모델로 알아볼 수 있게, 실패 항목(ok:false)은 아니다.
    const jr = cli(w.db.home, ['doctor', '--json']);
    const json = JSON.parse(jr.out) as { name: string; ok: boolean; warn?: boolean; detail: string }[];
    const jw = json.filter((x) => /창 크기/.test(x.name));
    assert.equal(jw.length, 1, jr.out);
    assert.equal(jw[0]!.ok, true);
    assert.equal(jw[0]!.warn, true);
    assert.match(`${jw[0]!.name} ${jw[0]!.detail}`, /guess-me/);
    assert.match(jw[0]!.detail, /fake-1/);
    assert.ok(jw[0]!.detail.includes(assumedWindowNotice()));
    assert.equal(jr.code, before.code, '--json도 종료 코드 그대로');
    w.db.run("UPDATE profiles SET context_window = 32000 WHERE name = 'guess-me'");
    const after = cli(w.db.home, ['doctor']);
    assert.ok(!after.out.includes(assumedWindowNotice()), after.out);
    assert.equal(before.code, after.code, '경고 줄은 종료 코드를 바꾸지 않는다');
  } finally { w.cleanup(); }
});
