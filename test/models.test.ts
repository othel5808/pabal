// 실행기 · 계정별 "쓸 수 있는 모델" 목록. 실제 네트워크 · CLI · 로그인 폴더를 쓰지 않는다 — 조회 길은 모두 대역으로 넣는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import { addAccount, addProfile, updateProfile } from '../src/core/config.ts';
import { createSession } from '../src/core/sessions.ts';
import { CLAUDE_MODELS, CODEX_MODELS, listModelGroups, listModels, type ModelDeps } from '../src/core/models.ts';
import { unrecognizedModel } from '../src/engine/runners/types.ts';
import { createApp } from '../src/server/server.ts';

const KEY_ENV = 'IRIS_TEST_MODELS_KEY';
const SECRET = 'sk-test-made-up-value-123';

/** 어떤 조회 길도 열지 않는 대역. 부르면 시험이 실패한다. */
function closed(over: Partial<ModelDeps> = {}): ModelDeps {
  return {
    fetch: (async () => { throw new Error('시험에서 네트워크를 불렀습니다'); }) as unknown as typeof fetch,
    agyModels: async () => { throw new Error('시험에서 agy를 불렀습니다'); },
    readFile: () => null,
    env: {},
    now: () => 1_000_000,
    ...over,
  };
}

/** 대역이 받은 머리(SDK는 Headers로, 직접 부를 때는 객체로 준다)를 소문자 이름의 객체로. */
function headersOf(h: unknown): Record<string, string> {
  if (h instanceof Headers) return Object.fromEntries(h.entries());
  return Object.fromEntries(Object.entries((h ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
}

function jsonFetch(body: unknown, seen: { url: string; headers: Record<string, string> }[] = [], status = 200): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    seen.push({ url: String(url), headers: headersOf(init?.headers) });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
}

const ids = (l: { items: { id: string }[] }) => l.items.map((i) => i.id);

test('native(openai 호환): 계정의 주소 · 키로 /models를 조회하고 1시간 동안 다시 조회하지 않는다. refresh면 다시 조회한다', async () => {
  const w = world();
  try {
    const { account } = addAccount(w.db, { name: 'local', runner: 'native', provider: 'openai', base_url: 'http://127.0.0.1:9/v1/', key_env: KEY_ENV }, 't');
    const seen: { url: string; headers: Record<string, string> }[] = [];
    let t = 1_000_000;
    const deps = closed({ fetch: jsonFetch({ data: [{ id: 'm-b' }, { id: 'm-a' }, { id: 'm-b' }] }, seen), env: { [KEY_ENV]: SECRET }, now: () => t });

    const first = await listModels(w.db, { runner: 'native', account: account.id }, deps);
    assert.equal(first.live, true, first.reason ?? "");
    assert.equal(first.reason, null);
    assert.equal(first.cached, false);
    assert.equal(first.fetched_at, 1_000_000);
    assert.deepEqual(first.items, [{ id: 'm-b', source: 'live' }, { id: 'm-a', source: 'live' }]);
    assert.deepEqual(first.account, { id: account.id, name: 'local' });
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.url, 'http://127.0.0.1:9/v1/models');
    assert.equal(seen[0]!.headers.authorization, `Bearer ${SECRET}`);

    t += 59 * 60_000;
    const second = await listModels(w.db, { runner: 'native', account: account.id }, deps);
    assert.equal(seen.length, 1, '1시간 안에는 다시 조회하지 않는다');
    assert.equal(second.cached, true);
    assert.equal(second.live, true);
    assert.equal(second.fetched_at, 1_000_000);
    assert.deepEqual(ids(second), ['m-b', 'm-a']);

    const forced = await listModels(w.db, { runner: 'native', account: account.id, refresh: true }, deps);
    assert.equal(seen.length, 2, 'refresh면 캐시를 버린다');
    assert.equal(forced.cached, false);
    assert.equal(forced.fetched_at, t);

    t += 61 * 60_000;
    await listModels(w.db, { runner: 'native', account: account.id }, deps);
    assert.equal(seen.length, 3, '1시간이 지나면 다시 조회한다');
    // 응답 어디에도 키가 실리지 않는다.
    assert.ok(!JSON.stringify([first, second, forced]).includes(SECRET));
  } finally {
    w.cleanup();
  }
});

/** SDK가 키를 실은 머리(판에 따라 x-api-key 또는 Bearer). */
const sentKey = (h: Record<string, string>) => h['x-api-key'] ?? h.authorization?.replace(/^Bearer /, '');

test('native(anthropic): 실행 경로와 같은 SDK로 모델 목록 API를 계정의 키로 부르고 표시 이름을 싣는다', async () => {
  const w = world();
  try {
    const { account } = addAccount(w.db, { name: 'ant', runner: 'native', provider: 'anthropic', key_env: KEY_ENV }, 't');
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const deps = closed({ fetch: jsonFetch({ data: [{ id: 'claude-x-1', display_name: 'Claude X 1' }] }, seen), env: { [KEY_ENV]: SECRET } });
    const l = await listModels(w.db, { runner: 'native', account: account.id }, deps);
    assert.deepEqual(l.items, [{ id: 'claude-x-1', label: 'Claude X 1', source: 'live' }]);
    assert.match(seen[0]!.url, /^https:\/\/api\.anthropic\.com\/v1\/models/);
    assert.equal(sentKey(seen[0]!.headers), SECRET);
    assert.ok(seen[0]!.headers['anthropic-version']);
  } finally {
    w.cleanup();
  }
});

/** Anthropic 모델 목록을 여러 쪽으로 나눠 주는 대역. failAt 쪽에서는 500을 준다. */
function pagedFetch(pages: { id: string }[][], seen: string[], failAt = -1): typeof fetch {
  return (async (url: string) => {
    const u = new URL(String(url));
    seen.push(u.search);
    const after = u.searchParams.get('after_id');
    const i = after ? pages.findIndex((p) => p[p.length - 1]!.id === after) + 1 : 0;
    if (i === failAt) return new Response(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'boom' } }), { status: 500, headers: { 'content-type': 'application/json' } });
    const data = pages[i]!;
    return new Response(JSON.stringify({ data, has_more: i < pages.length - 1, first_id: data[0]!.id, last_id: data[data.length - 1]!.id }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
}

test('native(anthropic): 목록이 여러 쪽이면 모두 합친다. 중간 쪽이 실패하면 live:false이고 일부를 캐시하지 않는다', async () => {
  const w = world();
  try {
    const { account } = addAccount(w.db, { name: 'ant', runner: 'native', provider: 'anthropic', key_env: KEY_ENV }, 't');
    const pages = [[{ id: 'claude-a' }, { id: 'claude-b' }], [{ id: 'claude-c' }], [{ id: 'claude-d' }]];
    const seen: string[] = [];
    const l = await listModels(w.db, { runner: 'native', account: account.id }, closed({ fetch: pagedFetch(pages, seen), env: { [KEY_ENV]: SECRET } }));
    assert.equal(l.live, true);
    assert.deepEqual(ids(l), ['claude-a', 'claude-b', 'claude-c', 'claude-d']);
    assert.equal(seen.length, 3);
    assert.match(seen[1]!, /after_id=claude-b/);

    const seen2: string[] = [];
    const bad = await listModels(w.db, { runner: 'native', account: account.id, refresh: true }, closed({ fetch: pagedFetch(pages, seen2, 1), env: { [KEY_ENV]: SECRET } }));
    assert.equal(bad.live, false, '중간 쪽 실패를 성공으로 보이지 않는다');
    assert.match(bad.reason ?? '', /500/);
    assert.deepEqual(ids(bad), []);
    assert.ok(!JSON.stringify(bad).includes(SECRET));
  } finally {
    w.cleanup();
  }
});

test('native(anthropic): key_env가 없으면 실행 경로와 같이 SDK의 기본 자격증명으로 조회한다', async () => {
  const w = world();
  const saved = { key: process.env.ANTHROPIC_API_KEY, token: process.env.ANTHROPIC_AUTH_TOKEN };
  try {
    process.env.ANTHROPIC_API_KEY = SECRET;
    delete process.env.ANTHROPIC_AUTH_TOKEN;
    const { account } = addAccount(w.db, { name: 'ant', runner: 'native', provider: 'anthropic' }, 't');
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const l = await listModels(w.db, { runner: 'native', account: account.id }, closed({ fetch: jsonFetch({ data: [{ id: 'claude-x-1' }], has_more: false }, seen) }));
    assert.equal(l.live, true, l.reason ?? '');
    assert.deepEqual(ids(l), ['claude-x-1']);
    assert.equal(sentKey(seen[0]!.headers), SECRET);
  } finally {
    if (saved.key === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = saved.key;
    if (saved.token !== undefined) process.env.ANTHROPIC_AUTH_TOKEN = saved.token;
    w.cleanup();
  }
});

test('refresh 조회가 실패하면 앞서 캐시한 성공 결과도 버린다 — 다음 일반 요청이 낡은 목록을 live:true로 내주지 않는다', async () => {
  const w = world();
  try {
    const { account } = addAccount(w.db, { name: 'local', runner: 'native', provider: 'openai', base_url: 'http://127.0.0.1:9/v1', key_env: KEY_ENV }, 't');
    const ok = await listModels(w.db, { runner: 'native', account: account.id }, closed({ fetch: jsonFetch({ data: [{ id: 'm-a' }] }), env: { [KEY_ENV]: SECRET } }));
    assert.equal(ok.live, true);
    let calls = 0;
    const failing = closed({ fetch: (async () => { calls++; throw new Error('connect ECONNREFUSED'); }) as unknown as typeof fetch, env: { [KEY_ENV]: SECRET } });
    const forced = await listModels(w.db, { runner: 'native', account: account.id, refresh: true }, failing);
    assert.equal(forced.live, false);
    const next = await listModels(w.db, { runner: 'native', account: account.id }, failing);
    assert.equal(calls, 2, '캐시가 버려져 다시 조회한다');
    assert.equal(next.live, false);
    assert.equal(next.cached, false);
  } finally {
    w.cleanup();
  }
});

test('조회가 실패하면 이미 쓴 모델로 돌아가고 live:false와 까닭을 준다. 실패는 캐시하지 않고, 까닭에 키가 실리지 않는다', async () => {
  const w = world();
  try {
    const { account } = addAccount(w.db, { name: 'local', runner: 'native', provider: 'openai', base_url: 'http://127.0.0.1:9/v1', key_env: KEY_ENV }, 't');
    addProfile(w.db, { name: 'p1', runner: 'native', account: account.id, model: 'used-1' }, 't');
    let calls = 0;
    const failing = closed({ fetch: (async () => { calls++; throw new Error(`connect ECONNREFUSED (auth ${SECRET})`); }) as unknown as typeof fetch, env: { [KEY_ENV]: SECRET } });
    const l = await listModels(w.db, { runner: 'native', account: account.id }, failing);
    assert.equal(l.live, false);
    assert.match(l.reason ?? '', /ECONNREFUSED/);
    assert.ok(!JSON.stringify(l).includes(SECRET), '실패 까닭에서 키를 가린다');
    assert.deepEqual(l.items, [{ id: 'used-1', source: 'used' }]);
    await listModels(w.db, { runner: 'native', account: account.id }, failing);
    assert.equal(calls, 2, '실패는 캐시하지 않는다');

    const http = await listModels(w.db, { runner: 'native', account: account.id }, closed({ fetch: jsonFetch({ error: 'no' }, [], 401), env: { [KEY_ENV]: SECRET } }));
    assert.equal(http.live, false);
    assert.match(http.reason ?? '', /401/);

    const nokey = await listModels(w.db, { runner: 'native', account: account.id }, closed());
    assert.equal(nokey.live, false);
    assert.match(nokey.reason ?? '', new RegExp(KEY_ENV));
    assert.deepEqual(ids(nokey), ['used-1']);
  } finally {
    w.cleanup();
  }
});

test('이미 쓴 모델(같은 실행기의 프로필 · 대화)을 합치고 중복은 뺀다. 다른 실행기의 것은 섞지 않는다', async () => {
  const w = world();
  try {
    const prof = addProfile(w.db, { name: 'c1', runner: 'claude', model: 'my-custom-model' }, 't');
    addProfile(w.db, { name: 'c2', runner: 'claude', model: 'opus' }, 't');
    addProfile(w.db, { name: 'x1', runner: 'codex', model: 'codex-only-model' }, 't');
    createSession(w.db, { profile: prof.id, project: w.project.id, model: 'session-model' }, 'user:test');
    createSession(w.db, { profile: prof.id, project: w.project.id, model: 'my-custom-model' }, 'user:test');

    const l = await listModels(w.db, { runner: 'claude' }, closed());
    assert.equal(l.live, false);
    assert.ok(l.reason);
    assert.deepEqual(ids(l).slice(0, CLAUDE_MODELS.length), CLAUDE_MODELS.map((m) => m.id));
    assert.deepEqual(l.items.filter((i) => i.source === 'used'), [{ id: 'my-custom-model', source: 'used' }, { id: 'session-model', source: 'used' }]);
    assert.equal(new Set(ids(l)).size, l.items.length, '중복이 없다');
    assert.equal(l.items.find((i) => i.id === 'opus')!.source, 'default', '기본 목록에 있는 이름은 기본 목록 쪽으로 한 번만');
    assert.ok(!ids(l).includes('codex-only-model'));
    // 별칭이 전체 이름보다 앞에 온다.
    assert.ok(ids(l).indexOf('opus') < ids(l).indexOf('claude-opus-5-5'));
  } finally {
    w.cleanup();
  }
});

test('codex: 계정 로그인 폴더의 models_cache.json을 읽는다. 숨김 모델은 빼고, 없으면 기본 목록으로 돌아간다', async () => {
  const w = world();
  try {
    const { account } = addAccount(w.db, { name: 'cx', runner: 'codex', config_dir: '/지어낸/codex-home' }, 't');
    const asked: string[] = [];
    const file = JSON.stringify({ fetched_at: '2026-12-01T00:00:00Z', models: [{ slug: 'gpt-a', display_name: 'GPT A', visibility: 'list' }, { slug: 'gpt-hidden', visibility: 'hide' }, { slug: 'gpt-b' }] });
    const l = await listModels(w.db, { runner: 'codex', account: account.id }, closed({ readFile: (p) => { asked.push(p); return file; } }));
    assert.deepEqual(asked, ['/지어낸/codex-home/models_cache.json']);
    assert.equal(l.live, true);
    assert.equal(l.fetched_at, Date.parse('2026-12-01T00:00:00Z'));
    assert.deepEqual(l.items, [{ id: 'gpt-a', label: 'GPT A', source: 'live' }, { id: 'gpt-b', source: 'live' }]);

    const none = await listModels(w.db, { runner: 'codex', account: account.id }, closed());
    assert.equal(none.live, false);
    assert.match(none.reason ?? '', /models_cache\.json/);
    assert.deepEqual(ids(none), CODEX_MODELS.map((m) => m.id));

    const broken = await listModels(w.db, { runner: 'codex' }, closed({ readFile: () => '{깨진', env: { CODEX_HOME: '/지어낸/기본' } }));
    assert.equal(broken.live, false);
    assert.deepEqual(ids(broken), CODEX_MODELS.map((m) => m.id));
  } finally {
    w.cleanup();
  }
});

test('agy: `agy models` 출력(id<탭>표시 이름)을 목록으로 쓰고 캐시한다. 실패하면 이미 쓴 모델로 돌아간다', async () => {
  const w = world();
  try {
    addProfile(w.db, { name: 'g1', runner: 'agy', model: 'gem-used' }, 't');
    let calls = 0;
    const deps = closed({ agyModels: async () => { calls++; return 'Fetching available models...\ngem-1\tGem One (High)\ngem-2\tGem Two\n\ngem-1\tGem One (High)\n'; } });
    const l = await listModels(w.db, { runner: 'agy' }, deps);
    assert.equal(l.live, true);
    assert.deepEqual(l.items, [{ id: 'gem-1', label: 'Gem One (High)', source: 'live' }, { id: 'gem-2', label: 'Gem Two', source: 'live' }, { id: 'gem-used', source: 'used' }]);
    await listModels(w.db, { runner: 'agy' }, deps);
    assert.equal(calls, 1);
    // 캐시된 뒤에 새로 쓴 모델도 합쳐진다(캐시는 조회 결과만 담는다).
    addProfile(w.db, { name: 'g2', runner: 'agy', model: 'gem-later' }, 't');
    assert.deepEqual(ids(await listModels(w.db, { runner: 'agy' }, deps)), ['gem-1', 'gem-2', 'gem-later', 'gem-used']);

    const bad = await listModels(w.db, { runner: 'agy', refresh: true }, closed({ agyModels: async () => { throw new Error('agy 없음'); } }));
    assert.equal(bad.live, false);
    assert.match(bad.reason ?? '', /agy 없음/);
    assert.deepEqual(ids(bad), ['gem-later', 'gem-used']);
    const empty = await listModels(w.db, { runner: 'agy', refresh: true }, closed({ agyModels: async () => 'Please log in\n' }));
    assert.equal(empty.live, false);
  } finally {
    w.cleanup();
  }
});

test('묶음: 실행기 · 계정별로 나눠 주고, 한 묶음의 실패가 다른 묶음을 막지 않는다. 틀린 실행기 · 맞지 않는 계정은 거절한다', async () => {
  const w = world();
  try {
    const { account: n1 } = addAccount(w.db, { name: 'n1', runner: 'native', provider: 'openai', base_url: 'http://127.0.0.1:9/v1' }, 't');
    addAccount(w.db, { name: 'cx1', runner: 'codex', config_dir: '/지어낸/a' }, 't');
    addAccount(w.db, { name: 'cx2', runner: 'codex', config_dir: '/지어낸/b' }, 't');
    const deps = closed({ fetch: jsonFetch({ data: [{ id: 'n-model' }] }) });
    const groups = await listModelGroups(w.db, {}, deps);
    assert.deepEqual(groups.map((g) => [g.runner, g.account?.name ?? null, g.live]), [['native', 'n1', true], ['claude', null, false], ['codex', 'cx1', false], ['codex', 'cx2', false], ['agy', null, false]]);
    assert.deepEqual((await listModelGroups(w.db, { runner: 'codex' }, deps)).map((g) => g.account?.name), ['cx1', 'cx2']);
    // 계정만 주면 그 계정의 실행기로.
    assert.deepEqual((await listModelGroups(w.db, { account: 'n1' }, deps)).map((g) => [g.runner, g.account?.id]), [['native', n1.id]]);
    await assert.rejects(() => listModelGroups(w.db, { runner: 'nope' }, deps), /실행기/);
    await assert.rejects(() => listModelGroups(w.db, { runner: 'claude', account: 'n1' }, deps), /native 실행기용/);
    // native는 계정 없이 조회할 수 없다 — 막지 않고 까닭만 준다.
    const bare = await listModels(w.db, { runner: 'native' }, deps);
    assert.equal(bare.live, false);
    assert.ok(bare.reason);
  } finally {
    w.cleanup();
  }
});

test('GET /api/models: 묶음을 돌려주고 refresh=1이면 캐시를 버린다', async () => {
  const w = world();
  let calls = 0;
  const app = createApp(w.db, { port: 0, modelDeps: closed({ agyModels: async () => { calls++; return 'gem-1\tGem One\n'; } }) });
  try {
    const { port } = await app.listen();
    const get = async (q: string) => {
      const res = await fetch(`http://127.0.0.1:${port}/api/models${q}`);
      return { status: res.status, body: (await res.json()) as any };
    };
    const a = await get('?runner=agy');
    assert.equal(a.status, 200);
    assert.equal(a.body.groups.length, 1);
    assert.deepEqual(a.body.groups[0].items, [{ id: 'gem-1', label: 'Gem One', source: 'live' }]);
    assert.equal(a.body.groups[0].live, true);
    await get('?runner=agy');
    assert.equal(calls, 1);
    await get('?runner=agy&refresh=1');
    assert.equal(calls, 2);
    const c = await get('?runner=claude');
    assert.equal(c.body.groups[0].live, false);
    assert.ok(c.body.groups[0].items.some((i: any) => i.id === 'sonnet'));
    assert.equal((await get('?runner=nope')).status, 400);
  } finally {
    await app.close();
    w.cleanup();
  }
});

test('프로필 저장: 모델 이름의 모양을 검사한다. 목록에 없는 이름은 그대로 저장된다', () => {
  const w = world();
  try {
    assert.throws(() => addProfile(w.db, { name: 'bad', runner: 'claude', model: '--dangerously-skip' }, 't'), /모델 이름/);
    assert.throws(() => addProfile(w.db, { name: 'bad', runner: 'claude', model: 'a b' }, 't'), /모델 이름/);
    const p = addProfile(w.db, { name: 'ok', runner: 'claude', model: '  brand-new-model-9  ' }, 't');
    assert.equal(p.model, 'brand-new-model-9');
    assert.throws(() => updateProfile(w.db, p.id, { model: 'x;rm -rf' }, 't'), /모델 이름/);
    assert.equal(updateProfile(w.db, p.id, { model: 'another/new:model' }, 't').model, 'another/new:model');
    assert.equal(updateProfile(w.db, p.id, { model: '' }, 't').model, null);
    assert.equal(addProfile(w.db, { name: 'nomodel', runner: 'claude' }, 't').model, null);
  } finally {
    w.cleanup();
  }
});

test('Claude가 모델을 못 알아본 출력을 알아챈다', () => {
  assert.match(unrecognizedModel('[claude-code:unrecognized_model] {"model":"nope-1","query_source":"sdk"}\n{"type":"result"}', 'fallback') ?? '', /모델 "nope-1"을 Claude가 받지 않습니다\. 목록에서 다시 고르거나 이름을 확인하세요/);
  assert.match(unrecognizedModel("There's an issue with the selected model (x). It may not exist", 'given') ?? '', /모델 "given"을/);
  assert.equal(unrecognizedModel('You have hit your limit', 'm'), null);
});
