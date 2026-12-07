// 문맥 창 크기 알아내기: 프로필 → 모델 서버 → 모델 표 → 가정. 실제 네트워크를 쓰지 않는다 — 조회 길은 모두 대역으로 넣고, 시각은 넣어 주는 값이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { tmp } from './helpers.ts';
import { openDb, type Db, type Row } from '../src/core/db.ts';
import { addAccount } from '../src/core/config.ts';
import { DEFAULT_CONTEXT_WINDOW } from '../src/core/context-usage.ts';
import { CONTEXT_WINDOW_CACHE_MS, cachedContextWindow, resolveContextWindow, type WindowDeps } from '../src/core/context-window.ts';

const KEY_ENV = 'IRIS_TEST_WINDOW_KEY';
const SECRET = 'sk-test-made-up-window-456';
const BASE = 'http://127.0.0.1:9/v1';
const ROOT = 'http://127.0.0.1:9';

interface Seen { url: string; method: string; body: string | null; headers: Record<string, string> }
type Route = (seen: Seen) => { status?: number; body?: unknown } | 'throw' | 'hang';

function headersOf(h: unknown): Record<string, string> {
  if (h instanceof Headers) return Object.fromEntries(h.entries());
  return Object.fromEntries(Object.entries((h ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
}

/** 주소 → 응답. 표에 없는 주소는 404. 'throw'는 네트워크 예외, 'hang'은 중단 신호가 올 때까지 기다린다(시간 초과 흉내). */
function fakeFetch(routes: Record<string, Route | { status?: number; body?: unknown } | 'throw' | 'hang'>, seen: Seen[]): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    const s: Seen = { url, method: init?.method ?? (input instanceof Request ? input.method : 'GET'), body: typeof init?.body === 'string' ? init.body : null, headers: headersOf(init?.headers ?? (input instanceof Request ? input.headers : undefined)) };
    seen.push(s);
    const r0 = routes[url];
    const r = typeof r0 === 'function' ? r0(s) : r0;
    if (r === 'throw') throw new TypeError(`fetch failed: connect ECONNREFUSED (${SECRET})`);
    if (r === 'hang') {
      const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      return new Promise((_, reject) => {
        if (!signal) return;
        if (signal.aborted) reject(signal.reason);
        signal.addEventListener('abort', () => reject(signal.reason));
      });
    }
    if (!r) return new Response(JSON.stringify({ error: 'not found' }), { status: 404, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
}

function deps(routes: Parameters<typeof fakeFetch>[0], seen: Seen[], over: Partial<WindowDeps> = {}): Partial<WindowDeps> {
  return { fetch: fakeFetch(routes, seen), env: { [KEY_ENV]: SECRET }, now: () => 1_000_000, timeoutMs: 50, table: {}, ...over };
}

function setup(): { db: Db; done: () => void; openai: Row; anthropic: Row; fake: Row } {
  const home = tmp('cw');
  const db = openDb(home);
  const openai = addAccount(db, { name: 'local', runner: 'native', provider: 'openai', base_url: `${BASE}/`, key_env: KEY_ENV }, 't').account;
  const anthropic = addAccount(db, { name: 'ant', runner: 'native', provider: 'anthropic', base_url: 'http://127.0.0.1:9', key_env: KEY_ENV }, 't').account;
  const fake = addAccount(db, { name: 'fk', runner: 'native', provider: 'fake' }, 't').account;
  return { db, openai, anthropic, fake, done: () => { db.close(); rmSync(home, { recursive: true, force: true }); } };
}

const native = (context_window: number | null = null) => ({ runner: 'native', context_window });
const MODEL_CALLS = ['/chat/completions', '/messages', '/api/chat', '/api/generate', '/completions', '/responses', '/embeddings'];
function assertNoModelCall(seen: Seen[]): void {
  for (const s of seen) for (const p of MODEL_CALLS) assert.ok(!new URL(s.url).pathname.endsWith(p), `모델을 부르는 길을 썼다: ${s.url}`);
}

// ───────────── 정하는 순서 ─────────────

test('순서 (가): 프로필에 적은 값이 이기고 서버에 묻지 않는다', async () => {
  const t = setup();
  try {
    const seen: Seen[] = [];
    const r = await resolveContextWindow(t.db, { profile: native(64_000), account: t.openai, model: 'm1' }, deps({}, seen));
    assert.deepEqual(r, { window: 64_000, source: 'profile' });
    assert.equal(seen.length, 0);
    assert.deepEqual(cachedContextWindow(t.db, { profile: native(64_000), account: t.openai, model: 'm1' }, 1_000_000), { window: 64_000, source: 'profile' });
  } finally { t.done(); }
});

test('순서 (나): 서버에서 읽은 값이 표 · 가정보다 앞선다', async () => {
  const t = setup();
  try {
    const seen: Seen[] = [];
    const r = await resolveContextWindow(t.db, { profile: native(), account: t.openai, model: 'm1' }, deps({ [`${BASE}/models/m1`]: { body: { id: 'm1', context_length: 131_072 } } }, seen, { table: { m1: 50_000 } }));
    assert.deepEqual(r, { window: 131_072, source: 'server' });
    assertNoModelCall(seen);
    assert.equal(seen.find((s) => s.url === `${BASE}/models/m1`)?.headers.authorization, `Bearer ${SECRET}`, '지금 공급자 요청과 같은 키 길');
  } finally { t.done(); }
});

test('순서 (다): 서버가 모르면 모델 표', async () => {
  const t = setup();
  try {
    const r = await resolveContextWindow(t.db, { profile: native(), account: t.openai, model: 'm1' }, deps({}, [], { table: { m1: 50_000 } }));
    assert.deepEqual(r, { window: 50_000, source: 'table' });
  } finally { t.done(); }
});

test('순서 (라): 아무것도 모르면 가정 200,000', async () => {
  const t = setup();
  try {
    const r = await resolveContextWindow(t.db, { profile: native(), account: t.openai, model: 'm1' }, deps({}, []));
    assert.deepEqual(r, { window: DEFAULT_CONTEXT_WINDOW, source: 'assumed' });
  } finally { t.done(); }
});

test('native가 아닌 실행기 · fake 공급자 · 계정이나 모델이 없으면 서버에 묻지 않는다', async () => {
  const t = setup();
  try {
    const seen: Seen[] = [];
    const d = deps({ [`${BASE}/models/m1`]: { body: { id: 'm1', context_length: 9000 } } }, seen);
    assert.deepEqual(await resolveContextWindow(t.db, { profile: { runner: 'claude', context_window: null }, account: t.openai, model: 'm1' }, d), { window: DEFAULT_CONTEXT_WINDOW, source: 'assumed' });
    assert.deepEqual(await resolveContextWindow(t.db, { profile: { runner: 'codex', context_window: 400_000 }, account: null, model: 'm1' }, d), { window: 400_000, source: 'profile' });
    assert.deepEqual(await resolveContextWindow(t.db, { profile: native(), account: t.fake, model: 'm1' }, d), { window: DEFAULT_CONTEXT_WINDOW, source: 'assumed' });
    assert.deepEqual(await resolveContextWindow(t.db, { profile: native(), account: null, model: 'm1' }, d), { window: DEFAULT_CONTEXT_WINDOW, source: 'assumed' });
    assert.deepEqual(await resolveContextWindow(t.db, { profile: native(), account: t.openai, model: null }, d), { window: DEFAULT_CONTEXT_WINDOW, source: 'assumed' });
    assert.equal(seen.length, 0);
  } finally { t.done(); }
});

// ───────────── OpenAI 호환 응답 꼴 ─────────────

async function readOne(routes: Parameters<typeof fakeFetch>[0], model = 'm1', over: Partial<WindowDeps> = {}): Promise<{ r: { window: number; source: string }; seen: Seen[] }> {
  const t = setup();
  try {
    const seen: Seen[] = [];
    const r = await resolveContextWindow(t.db, { profile: native(), account: t.openai, model }, deps(routes, seen, over));
    assertNoModelCall(seen);
    return { r, seen };
  } finally { t.done(); }
}

test('OpenAI 호환: 아는 이름은 서버마다 다르다 — context_length · context_window · max_model_len · max_context_length', async () => {
  for (const name of ['context_length', 'context_window', 'max_model_len', 'max_context_length']) {
    const { r } = await readOne({ [`${BASE}/models/m1`]: { body: { id: 'm1', [name]: 32_768 } } });
    assert.deepEqual(r, { window: 32_768, source: 'server' }, name);
  }
});

test('OpenAI 호환: /models/<이름>이 안 되면 /models 목록에서 id가 같은 항목만 본다', async () => {
  const { r, seen } = await readOne({ [`${BASE}/models`]: { body: { data: [{ id: 'other', context_length: 1_000_000 }, { id: 'm1', max_model_len: 16_384 }] } } });
  assert.deepEqual(r, { window: 16_384, source: 'server' });
  assert.ok(seen.some((s) => s.url === `${BASE}/models/m1`));
  assert.ok(seen.some((s) => s.url === `${BASE}/models`));
});

test('OpenAI 호환: 모르는 이름만 · 값 없음 · HTTP 실패 · 네트워크 예외 · 시간 초과는 조용히 다음 순서로', async () => {
  const assumed = { window: DEFAULT_CONTEXT_WINDOW, source: 'assumed' };
  assert.deepEqual((await readOne({ [`${BASE}/models/m1`]: { body: { id: 'm1', n_ctx_train: 8192, max_tokens: 4096 } } })).r, assumed, '모르는 이름');
  assert.deepEqual((await readOne({ [`${BASE}/models/m1`]: { body: { id: 'm1' } } })).r, assumed, '값 없음');
  assert.deepEqual((await readOne({ [`${BASE}/models/m1`]: { body: { id: 'm1', context_length: null } } })).r, assumed, 'null');
  assert.deepEqual((await readOne({ [`${BASE}/models/m1`]: { status: 500, body: {} }, [`${BASE}/models`]: { status: 401, body: {} } })).r, assumed, 'HTTP 실패');
  assert.deepEqual((await readOne({ [`${BASE}/models/m1`]: 'throw', [`${BASE}/models`]: 'throw', [`${ROOT}/api/version`]: 'throw' })).r, assumed, '네트워크 예외');
  assert.deepEqual((await readOne({ [`${BASE}/models/m1`]: 'hang', [`${BASE}/models`]: 'hang', [`${ROOT}/api/version`]: 'hang' })).r, assumed, '시간 초과');
  assert.deepEqual((await readOne({ [`${BASE}/models/m1`]: { body: { id: 'm1', context_length: 20_000 } } }, 'm1', { table: { m1: 50_000 } })).r, { window: 20_000, source: 'server' });
  assert.deepEqual((await readOne({ [`${BASE}/models/m1`]: 'throw', [`${BASE}/models`]: 'throw' }, 'm1', { table: { m1: 50_000 } })).r, { window: 50_000, source: 'table' }, '실패는 표로 넘어간다');
});

test('경로별 상한(OpenRouter의 top_provider · endpoints)만 있으면 읽지 못한 것으로 친다', async () => {
  const assumed = { window: DEFAULT_CONTEXT_WINDOW, source: 'assumed' };
  const routeOnly = { id: 'm1', top_provider: { context_length: 65_536, max_completion_tokens: 8192 }, endpoints: [{ context_length: 32_000, max_prompt_tokens: 30_000 }], per_request_limits: { prompt_tokens: 1000 } };
  assert.deepEqual((await readOne({ [`${BASE}/models`]: { body: { data: [routeOnly] } } })).r, assumed);
  // 모델의 창 크기(맨 위 context_length)가 있으면 그것을 쓰고 경로별 값은 보지 않는다.
  assert.deepEqual((await readOne({ [`${BASE}/models`]: { body: { data: [{ ...routeOnly, context_length: 200_000 }] } } })).r, { window: 200_000, source: 'server' });
});

test('아는 이름 둘이 서로 다르면 가릴 수 없어 읽지 못한다. 같으면 그 값', async () => {
  assert.deepEqual((await readOne({ [`${BASE}/models/m1`]: { body: { id: 'm1', context_length: 8192, max_model_len: 4096 } } })).r, { window: DEFAULT_CONTEXT_WINDOW, source: 'assumed' });
  assert.deepEqual((await readOne({ [`${BASE}/models/m1`]: { body: { id: 'm1', context_length: 8192, max_model_len: 8192 } } })).r, { window: 8192, source: 'server' });
});

test('/models/<이름>에서 아는 이름이 서로 다르거나 값이 틀리면 목록에 값이 있어도 목록으로 넘어가지 않는다', async () => {
  const listed = { [`${BASE}/models`]: { body: { data: [{ id: 'm1', context_length: 65_536 }] } } };
  const conflict = await readOne({ [`${BASE}/models/m1`]: { body: { id: 'm1', context_length: 8192, max_model_len: 4096 } }, ...listed }, 'm1', { table: { m1: 50_000 } });
  assert.deepEqual(conflict.r, { window: 50_000, source: 'table' });
  assert.ok(!conflict.seen.some((s) => s.url === `${BASE}/models`), '목록을 묻지 않는다');
  const bad = await readOne({ [`${BASE}/models/m1`]: { body: { id: 'm1', context_length: 0 } }, ...listed });
  assert.deepEqual(bad.r, { window: DEFAULT_CONTEXT_WINDOW, source: 'assumed' });
  // 아는 이름이 하나도 없으면(모르는 이름만) 목록을 본다.
  assert.deepEqual((await readOne({ [`${BASE}/models/m1`]: { body: { id: 'm1', foo: 1 } }, ...listed })).r, { window: 65_536, source: 'server' });
});

test('작은 창은 버리지 않는다(1024 → 서버 1024). 0 · 음수 · 소수 · 문자열은 읽지 못한다', async () => {
  assert.deepEqual((await readOne({ [`${BASE}/models/m1`]: { body: { id: 'm1', context_length: 1024 } } }, 'm1', { table: { m1: 50_000 } })).r, { window: 1024, source: 'server' });
  for (const bad of [0, -5, 1024.5, '8192', true]) {
    assert.deepEqual((await readOne({ [`${BASE}/models/m1`]: { body: { id: 'm1', context_length: bad } } })).r, { window: DEFAULT_CONTEXT_WINDOW, source: 'assumed' }, String(bad));
  }
});

// ───────────── Ollama ─────────────

function ollama(show: unknown, ps: unknown = { models: [] }): Parameters<typeof fakeFetch>[0] {
  return {
    [`${ROOT}/api/version`]: { body: { version: '0.12.0' } },
    [`${ROOT}/api/show`]: { body: show },
    [`${ROOT}/api/ps`]: { body: ps },
    // 모델 최대 길이가 OpenAI 호환 길에 실려 와도 쓰지 않는다.
    [`${BASE}/models/m1`]: { body: { id: 'm1', context_length: 32_768 } },
  };
}

test('Ollama: 모델 최대 길이가 아니라 실제로 쓰는 길이(num_ctx)를 따른다', async () => {
  const show = (ctx: number | null) => ({ model_info: { 'llama.context_length': 32_768 }, parameters: ctx == null ? 'stop "<|eot|>"' : `num_ctx                        ${ctx}\nstop "<|eot|>"` });
  const a = await readOne(ollama(show(8192)));
  assert.deepEqual(a.r, { window: 8192, source: 'server' });
  const req = a.seen.find((s) => s.url === `${ROOT}/api/show`);
  assert.equal(req?.method, 'POST');
  assert.deepEqual(JSON.parse(req?.body ?? '{}'), { model: 'm1' });
  assert.deepEqual((await readOne(ollama(show(1024)))).r, { window: 1024, source: 'server' }, '작아도 쓴다');
  assert.deepEqual((await readOne(ollama(show(null)))).r, { window: DEFAULT_CONTEXT_WINDOW, source: 'assumed' }, '실제 길이를 모르면 최대 길이를 쓰지 않는다');
});

test('Ollama: 올라 있는 모델(/api/ps)의 길이가 있으면 그것이 실제로 쓰는 길이다', async () => {
  const show = { model_info: { 'llama.context_length': 32_768 }, parameters: 'num_ctx 8192' };
  assert.deepEqual((await readOne(ollama(show, { models: [{ name: 'm1:latest', model: 'm1:latest', context_length: 4096 }] }))).r, { window: 4096, source: 'server' });
  assert.deepEqual((await readOne(ollama({ model_info: { 'llama.context_length': 32_768 } }, { models: [{ name: 'm1', context_length: 16_384 }] }))).r, { window: 16_384, source: 'server' });
  assert.deepEqual((await readOne(ollama({ model_info: { 'llama.context_length': 32_768 } }, { models: [{ name: 'other', context_length: 16_384 }] }))).r, { window: DEFAULT_CONTEXT_WINDOW, source: 'assumed' }, '다른 모델의 길이는 쓰지 않는다');
});

// ───────────── Anthropic ─────────────

test('Anthropic: 같은 SDK 길로 모델 정보를 읽어 max_input_tokens를 쓴다', async () => {
  const t = setup();
  try {
    const seen: Seen[] = [];
    const r = await resolveContextWindow(t.db, { profile: native(), account: t.anthropic, model: 'claude-x' }, deps({ 'http://127.0.0.1:9/v1/models/claude-x': { body: { id: 'claude-x', type: 'model', display_name: 'X', created_at: '2026-01-01T00:00:00Z', max_input_tokens: 1_000_000, max_tokens: 64_000 } } }, seen));
    assert.deepEqual(r, { window: 1_000_000, source: 'server' });
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.headers['x-api-key'] ?? seen[0]!.headers.authorization?.replace(/^Bearer /, ''), SECRET, 'SDK가 키를 실은 머리(판에 따라 x-api-key 또는 Bearer)');
    assertNoModelCall(seen);
    const miss = await resolveContextWindow(t.db, { profile: native(), account: t.anthropic, model: 'claude-y' }, deps({ 'http://127.0.0.1:9/v1/models/claude-y': { body: { id: 'claude-y', type: 'model', max_input_tokens: null } } }, []));
    assert.deepEqual(miss, { window: DEFAULT_CONTEXT_WINDOW, source: 'assumed' });
  } finally { t.done(); }
});

test('키 환경 변수가 비어 있으면 묻지 않고 다음 순서로', async () => {
  const t = setup();
  try {
    const seen: Seen[] = [];
    const r = await resolveContextWindow(t.db, { profile: native(), account: t.openai, model: 'm1' }, deps({ [`${BASE}/models/m1`]: { body: { id: 'm1', context_length: 9000 } } }, seen, { env: {} }));
    assert.deepEqual(r, { window: DEFAULT_CONTEXT_WINDOW, source: 'assumed' });
    assert.equal(seen.length, 0);
  } finally { t.done(); }
});

// ───────────── 기억 ─────────────

test('기억: 두 번째는 묻지 않고, 24시간이 지나거나 계정이 바뀌면 다시 읽고, 모델마다 따로 읽는다', async () => {
  const t = setup();
  try {
    const seen: Seen[] = [];
    let now = 1_000_000;
    let size = 8192;
    const d = deps({ [`${BASE}/models/m1`]: () => ({ body: { id: 'm1', context_length: size } }), [`${BASE}/models/m2`]: { body: { id: 'm2', context_length: 4096 } } }, seen, { now: () => now });
    const q = { profile: native(), account: t.openai, model: 'm1' };

    assert.deepEqual(await resolveContextWindow(t.db, q, d), { window: 8192, source: 'server' });
    const n1 = seen.length;
    size = 16_384;
    now += CONTEXT_WINDOW_CACHE_MS - 1;
    assert.deepEqual(await resolveContextWindow(t.db, q, d), { window: 8192, source: 'server' });
    assert.equal(seen.length, n1, '하루 안에는 다시 묻지 않는다');

    assert.deepEqual(await resolveContextWindow(t.db, { ...q, model: 'm2' }, d), { window: 4096, source: 'server' });
    assert.ok(seen.length > n1, '다른 모델은 따로 읽는다');
    const n2 = seen.length;

    now += 1;
    assert.deepEqual(await resolveContextWindow(t.db, q, d), { window: 16_384, source: 'server' });
    assert.ok(seen.length > n2, '24시간이 지나면 다시 읽는다');
    const n3 = seen.length;

    size = 2048;
    const changed = { ...t.openai, updated_at: Number(t.openai.updated_at) + 1 };
    assert.deepEqual(cachedContextWindow(t.db, { ...q, account: changed }, now), { window: DEFAULT_CONTEXT_WINDOW, source: 'assumed' }, '바뀐 계정에 옛 기억을 쓰지 않는다');
    assert.deepEqual(await resolveContextWindow(t.db, { ...q, account: changed }, d), { window: 2048, source: 'server' });
    assert.ok(seen.length > n3, '계정이 바뀌면 다시 읽는다');
  } finally { t.done(); }
});

test('기억: 읽지 못한 결과도 기억해 차례마다 다시 묻지 않는다', async () => {
  const t = setup();
  try {
    const seen: Seen[] = [];
    const d = deps({ [`${BASE}/models/m1`]: 'throw', [`${BASE}/models`]: 'throw', [`${ROOT}/api/version`]: 'throw' }, seen, { table: { m1: 50_000 } });
    const q = { profile: native(), account: t.openai, model: 'm1' };
    assert.deepEqual(await resolveContextWindow(t.db, q, d), { window: 50_000, source: 'table' });
    const n = seen.length;
    assert.ok(n > 0);
    assert.deepEqual(await resolveContextWindow(t.db, q, d), { window: 50_000, source: 'table' });
    assert.equal(seen.length, n);
  } finally { t.done(); }
});

test('cachedContextWindow: 네트워크 없이 프로필 → 기억(지났어도) → 표 → 가정', async () => {
  const t = setup();
  try {
    const q = { profile: native(), account: t.openai, model: 'm1' };
    assert.deepEqual(cachedContextWindow(t.db, q, 1_000_000), { window: DEFAULT_CONTEXT_WINDOW, source: 'assumed' }, '기억이 없으면 가정');
    assert.deepEqual(cachedContextWindow(t.db, q, 1_000_000, { m1: 50_000 }), { window: 50_000, source: 'table' });
    await resolveContextWindow(t.db, q, deps({ [`${BASE}/models/m1`]: { body: { id: 'm1', context_length: 8192 } } }, []));
    assert.deepEqual(cachedContextWindow(t.db, q, 1_000_000 + 10 * CONTEXT_WINDOW_CACHE_MS), { window: 8192, source: 'server' }, '지난 기억도 쓴다');
    assert.deepEqual(cachedContextWindow(t.db, { ...q, profile: native(30_000) }, 1_000_000), { window: 30_000, source: 'profile' });
    assert.deepEqual(cachedContextWindow(t.db, { ...q, model: 'm2' }, 1_000_000), { window: DEFAULT_CONTEXT_WINDOW, source: 'assumed' });
  } finally { t.done(); }
});

test('키가 기억 값 · 결과에 남지 않는다', async () => {
  const t = setup();
  try {
    const q = { profile: native(), account: t.openai, model: 'm1' };
    const r1 = await resolveContextWindow(t.db, q, deps({ [`${BASE}/models/m1`]: 'throw', [`${BASE}/models`]: 'throw', [`${ROOT}/api/version`]: 'throw' }, []));
    const r2 = await resolveContextWindow(t.db, { ...q, model: 'm2' }, deps({ [`${BASE}/models/m2`]: { body: { id: 'm2', context_length: 8192 } } }, []));
    const meta = t.db.all<{ key: string; value: string }>("SELECT key, value FROM meta WHERE key LIKE 'context_window:%'");
    assert.equal(meta.length, 2);
    assert.ok(!JSON.stringify([r1, r2, meta]).includes(SECRET));
  } finally { t.done(); }
});
