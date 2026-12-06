// 막는 규칙 2/4 코어: 주소 차단을 도구에 이은 것 — web_fetch(전부 판정), 설정 주소 도구(SearXNG · 미디어 생성 · MCP HTTP)의 허용 규칙, 사건(deny.url).
// 시험은 이 컴퓨터 밖으로 나가지 않는다: 이름 풀이는 바꿔 끼운 것(urlGuardHooks.lookup), 서버는 127.0.0.1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { world, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createSession, enqueueTurn, allMessages } from '../src/core/sessions.ts';
import { SessionRunner } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import { updateSettings } from '../src/core/settings.ts';
import { listEvents } from '../src/core/events.ts';
import { addDenySite } from '../src/core/deny-rules.ts';
import { addMcpServer, closeMcp, mcpHub, McpClient, listMcpServers } from '../src/agent/mcp.ts';
import { generateMedia } from '../src/agent/media.ts';
import { searxng } from '../src/agent/websearch.ts';
import { guardedFetcher, urlGuardHooks, UrlDeniedError, type LookupAll } from '../src/core/url-guard.ts';

const META = '169.254.169.254';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

interface H extends World {
  runner: SessionRunner;
  prof: Row;
  script: (steps: Row[]) => Row[];
  settle: () => Promise<void>;
  results: (sid: string) => Row[];
}

function harness(): H {
  const w = world({ verify: [] });
  const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: 'auto' }, 't');
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  const until = async (cond: () => boolean, ms = 8000) => {
    const end = Date.now() + ms;
    while (!cond()) {
      if (Date.now() > end) throw new Error('조건이 충족되지 않음(시간 초과)');
      runner.tick();
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  return {
    ...w, runner, prof,
    script: (steps) => setFakeScript(acc.id, steps).seen as unknown as Row[],
    settle: () => until(() => runner.active.size === 0 && w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n === 0),
    results: (sid) => allMessages(w.db, sid).flatMap((m) => (m.content as Row[]).filter((b) => b.type === 'tool_result')),
    cleanup: () => { for (const ac of runner.active.values()) ac.abort(); closeMcp(w.db.home); urlGuardHooks.lookup = null; w.cleanup(); },
  };
}

async function serve(handler: (req: IncomingMessage, res: ServerResponse) => void) {
  const server = createServer(handler);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  return { port, close: () => new Promise<void>((r) => server.close(() => r())) };
}

const fixed = (map: Record<string, string[]>): LookupAll => async (h) => {
  if (!map[h]) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${h}`), { code: 'ENOTFOUND' });
  return map[h]!.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
};
const denyEvents = (h: H) => listEvents(h.db).filter((e) => e.type === 'deny.url');

// ───────────────────────── web_fetch ─────────────────────────

test('web_fetch: 로컬 개발 서버(루프백)는 기본으로 막고, 풀어 주는 설정을 켜면 읽는다. 메타데이터 · 차단 사이트 · 리다이렉트도 막고 사건을 남긴다', async () => {
  const h = harness();
  const hits: string[] = [];
  const srv = await serve((req, res) => {
    hits.push(req.url!);
    if (req.url === '/hop') return void res.writeHead(302, { location: 'http://meta.test/latest/' }).end();
    res.writeHead(200, { 'content-type': 'text/html' }).end('<p>개발 서버 글</p>');
  });
  urlGuardHooks.lookup = fixed({ 'dev.test': ['127.0.0.1'], 'meta.test': [META], 'pub.test': ['93.184.216.34'] });
  try {
    addDenySite(h.db, 'evil.test', 'user:cli');
    h.script([
      { tools: [
        { name: 'web_fetch', input: { url: `http://localhost.invalid:${srv.port}/` } },
        { name: 'web_fetch', input: { url: `http://127.0.0.1:${srv.port}/a?token=SECRET1` } },
        { name: 'web_fetch', input: { url: `http://dev.test:${srv.port}/b` } },
        { name: 'web_fetch', input: { url: 'http://meta.test/latest/meta-data/iam?x=SECRET2' } },
        { name: 'web_fetch', input: { url: 'https://www.evil.test/page' } },
      ] },
      { text: '막혔습니다.' },
    ]);
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '읽어줘', 'user:test');
    await h.settle();
    const r = h.results(s.id);
    assert.match(r[0]!.content, /ENOTFOUND|찾지 못/, '풀리지 않는 이름은 그냥 실패');
    assert.equal(r[1]!.is_error, true);
    assert.match(r[1]!.content, /루프백[\s\S]*url_allow_private/, '풀 곳(설정)을 알린다');
    assert.match(r[2]!.content, /dev\.test[\s\S]*루프백/);
    assert.match(r[3]!.content, /메타데이터[\s\S]*늘 막/);
    assert.match(r[4]!.content, /차단 사이트[\s\S]*evil\.test/);
    assert.deepEqual(hits, [], '막은 주소에는 닿지 않는다');
    const evs = denyEvents(h);
    assert.deepEqual(evs.map((e) => [e.data.session_id, e.data.tool, e.data.rule, e.data.host]).sort(), [
      [s.id, 'web_fetch', 'loopback', '127.0.0.1'], [s.id, 'web_fetch', 'loopback', 'dev.test'], [s.id, 'web_fetch', 'metadata', 'meta.test'], [s.id, 'web_fetch', 'site', 'www.evil.test'],
    ].sort());
    assert.ok(!JSON.stringify(evs).includes('SECRET'), '사건에 경로 · 쿼리를 싣지 않는다');
    assert.ok(!JSON.stringify(evs).includes('/latest'), '사건에 경로를 싣지 않는다');

    // 풀어 주는 설정을 켜면 로컬 개발 서버를 읽는다. 리다이렉트로 메타데이터에 가면 막는다.
    updateSettings(h.db, { url_allow_private: true }, 'user:cli');
    h.script([
      { tools: [{ name: 'web_fetch', input: { url: `http://127.0.0.1:${srv.port}/ok` } }, { name: 'web_fetch', input: { url: `http://dev.test:${srv.port}/hop` } }] },
      { text: '끝' },
    ]);
    const s2 = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s2.id, '읽어줘', 'user:test');
    await h.settle();
    const r2 = h.results(s2.id);
    assert.match(r2[0]!.content, /<untrusted_web_data source="web_fetch"[\s\S]*개발 서버 글/);
    assert.match(r2[1]!.content, /meta\.test[\s\S]*메타데이터/);
    assert.deepEqual(hits, ['/ok', '/hop']);
    assert.equal(denyEvents(h).filter((e) => e.data.session_id === s2.id && e.data.rule === 'metadata').length, 1);
  } finally {
    await srv.close();
    h.cleanup();
  }
});

// ───────────────────────── 설정 주소 도구 ─────────────────────────

test('SearXNG: 사용자가 적은 127.0.0.1 검색 서버로는 지금처럼 접속하고(풀어 주는 설정은 꺼 둔 채), 그 이름이 메타데이터로 풀리거나 차단 사이트면 거부한다', async () => {
  const h = harness();
  const srv = await serve((_req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ results: [{ title: '결과', url: 'https://example.test/a', content: '본문' }] })));
  try {
    // 대화 도구로: 지금처럼 된다
    updateSettings(h.db, { searxng_url: `http://127.0.0.1:${srv.port}` }, 't');
    h.script([{ tools: [{ name: 'web_search', input: { query: 'iris' } }] }, { text: '끝' }]);
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '찾아줘', 'user:test');
    await h.settle();
    assert.match(h.results(s.id)[0]!.content, /1\. 결과\n   https:\/\/example\.test\/a/);

    // 설정 주소의 이름이 메타데이터로 풀리면 거부하고 사건을 남긴다
    urlGuardHooks.lookup = fixed({ 'search.test': [META], 'lan.test': ['127.0.0.1'] });
    updateSettings(h.db, { searxng_url: `http://search.test:${srv.port}` }, 't');
    h.script([{ tools: [{ name: 'web_search', input: { query: 'iris' } }] }, { text: '끝' }]);
    const s2 = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s2.id, '찾아줘', 'user:test');
    await h.settle();
    assert.match(h.results(s2.id)[0]!.content, /search\.test[\s\S]*메타데이터/);
    assert.deepEqual(denyEvents(h).map((e) => [e.data.session_id, e.data.tool, e.data.rule, e.data.host]), [[s2.id, 'web_search', 'metadata', 'search.test']]);

    // 설정에 적은 이름(lan.test)이 루프백으로 풀리면 지나가고, 차단 사이트에 넣으면 막는다
    const fetcher = guardedFetcher(h.db, { trustedUrl: `http://lan.test:${srv.port}` });
    assert.equal((await searxng(`http://lan.test:${srv.port}`, 'q', new AbortController().signal, fetcher)).hits.length, 1);
    addDenySite(h.db, 'lan.test', 'user:cli');
    await assert.rejects(searxng(`http://lan.test:${srv.port}`, 'q', new AbortController().signal, fetcher), (e: unknown) => e instanceof UrlDeniedError && e.hit.rule === 'site');
  } finally {
    await srv.close();
    h.cleanup();
  }
});

test('미디어 생성: 사용자가 적은 이 컴퓨터의 생성 서버로는 지금처럼 만들고, localhost가 메타데이터 · 링크 로컬로 풀리면 거부한다(잠금을 남기지 않는다)', async () => {
  const h = harness();
  const json = { 'content-type': 'application/json' };
  const srv = await serve((req, res) => {
    req.resume();
    if (req.url === '/v1/models') return void res.writeHead(200, json).end(JSON.stringify({ data: [{ id: 'img', capabilities: ['image'] }] }));
    req.on('end', () => res.writeHead(200, json).end(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] })));
  });
  try {
    updateSettings(h.db, { media_url: `http://127.0.0.1:${srv.port}` }, 't');
    h.script([{ tools: [{ name: 'media_generate', input: { kind: 'image', prompt: 'a lighthouse' } }] }, { text: '끝' }]);
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '그려줘', 'user:test');
    await h.settle();
    assert.match(h.results(s.id)[0]!.content, /^만들었습니다: generated\/image\//);

    urlGuardHooks.lookup = fixed({ localhost: [META] });
    updateSettings(h.db, { media_url: `http://localhost:${srv.port}` }, 't');
    h.script([{ tools: [{ name: 'media_generate', input: { kind: 'image', prompt: 'a lighthouse' } }] }, { text: '끝' }]);
    const s2 = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s2.id, '그려줘', 'user:test');
    await h.settle();
    assert.match(h.results(s2.id)[0]!.content, /localhost[\s\S]*메타데이터/);
    assert.deepEqual(denyEvents(h).map((e) => [e.data.tool, e.data.rule, e.data.host]), [['media_generate', 'metadata', 'localhost']]);

    urlGuardHooks.lookup = fixed({ localhost: ['169.254.7.7'] });
    const ctx = { cwd: h.repo, session_id: s2.id, signal: new AbortController().signal };
    await assert.rejects(generateMedia(h.db, `http://localhost:${srv.port}`, { kind: 'image', prompt: 'x' }, ctx, guardedFetcher(h.db, { trustedUrl: `http://localhost:${srv.port}` })), (e: unknown) => e instanceof UrlDeniedError && e.hit.rule === 'link_local');
    urlGuardHooks.lookup = fixed({ localhost: ['127.0.0.1'] });
    const ok = await generateMedia(h.db, `http://localhost:${srv.port}`, { kind: 'image', prompt: 'x' }, ctx, guardedFetcher(h.db, { trustedUrl: `http://localhost:${srv.port}` }));
    assert.equal(ok.model, 'img', '설정에 적은 localhost가 루프백으로 풀리면 지나간다');
  } finally {
    await srv.close();
    h.cleanup();
  }
});

test('MCP HTTP: 사용자가 적은 127.0.0.1 서버로는 지금처럼 연결하고, 그 이름이 메타데이터로 풀리거나 차단 사이트면 연결하지 않고 사건을 남긴다', async () => {
  const h = harness();
  const srv = await serve((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const m = body ? JSON.parse(body) : {};
      if (req.method === 'DELETE' || m.id === undefined) return void res.writeHead(202).end();
      if (m.method === 'initialize') return void res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'sess-1' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'remote' } } }));
      if (m.method === 'tools/list') return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'echo', inputSchema: { type: 'object', properties: { s: { type: 'string' } } }, annotations: { readOnlyHint: true } }] } }));
      if (m.method === 'tools/call') return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: `메아리 ${m.params.arguments.s}` }] } }));
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no' } }));
    });
  });
  try {
    addMcpServer(h.db, { name: 'local', url: `http://127.0.0.1:${srv.port}/mcp` }, 't');
    const r = await mcpHub(h.db.home).test(h.db, 'local');
    assert.deepEqual(r.tools.map((t: Row) => t.name), ['echo']);
    h.script([{ tools: [{ name: 'mcp__local__echo', input: { s: '안녕' } }] }, { text: '끝' }]);
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '불러줘', 'user:test');
    await h.settle();
    assert.match(h.results(s.id)[0]!.content, /메아리 안녕/);

    // 설정 주소의 이름이 메타데이터로 풀리면 연결하지 않는다
    urlGuardHooks.lookup = fixed({ 'mcp.test': [META], 'lan.test': ['127.0.0.1'] });
    addMcpServer(h.db, { name: 'meta', url: `http://mcp.test:${srv.port}/mcp` }, 't');
    await assert.rejects(mcpHub(h.db.home).test(h.db, 'meta'), /메타데이터/);
    const ev = denyEvents(h);
    assert.deepEqual(ev.map((e) => [e.data.tool, e.data.rule, e.data.host]), [['mcp:meta', 'metadata', 'mcp.test']]);

    // 대화 도구의 호출 도중에도: 연결된 서버가 차단 사이트에 오르면 그 호출을 거부하고 사건을 남긴다
    addMcpServer(h.db, { name: 'lan', url: `http://lan.test:${srv.port}/mcp` }, 't');
    await mcpHub(h.db.home).test(h.db, 'lan');
    addDenySite(h.db, 'lan.test', 'user:cli');
    h.script([{ tools: [{ name: 'mcp__lan__echo', input: { s: 'x' } }] }, { text: '끝' }]);
    const s2 = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s2.id, '불러줘', 'user:test');
    await h.settle();
    assert.match(h.results(s2.id)[0]!.content, /차단 사이트[\s\S]*lan\.test/);
    assert.ok(denyEvents(h).some((e) => e.data.session_id === s2.id && e.data.tool === 'mcp__lan__echo' && e.data.rule === 'site' && e.data.host === 'lan.test'));

    // McpClient에 직접 넘긴 fetcher도 같은 규칙
    const cfg = listMcpServers(h.db).find((x) => x.name === 'lan')!;
    await assert.rejects(new McpClient(cfg, guardedFetcher(h.db, { trustedUrl: cfg.url })).connect(), (e: unknown) => e instanceof UrlDeniedError && e.hit.rule === 'site');
  } finally {
    await srv.close();
    h.cleanup();
  }
});

test('GET /api/media(생성 서버 상태): 설정에 적은 127.0.0.1 서버는 지금처럼 조회하고, 그 이름이 메타데이터 · 링크 로컬로 풀리거나 차단 사이트면 접속하지 않고 사건을 남긴다', async () => {
  const h = harness();
  const hits: string[] = [];
  const srv = await serve((req, res) => {
    hits.push(req.url!);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'img', loaded: true, capabilities: ['image'] }] }));
  });
  const { createApp } = await import('../src/server/server.ts');
  const { join } = await import('node:path');
  const app = createApp(h.db, { port: 0, webDir: join(h.db.home, 'no-web') });
  try {
    const { port } = await app.listen();
    const get = async () => (await (await fetch(`http://127.0.0.1:${port}/api/media`)).json()) as Row;

    updateSettings(h.db, { media_url: `http://127.0.0.1:${srv.port}` }, 't');
    const ok = await get();
    assert.equal(ok.ok, true, '설정에 적은 루프백 서버는 풀어 주는 설정 없이도 조회된다');
    assert.deepEqual((ok.image as Row[]).map((m) => m.id), ['img']);
    assert.equal(hits.length, 1);

    // 생성 서버 주소는 이 컴퓨터 이름만 받으므로(설정 검사), localhost가 무엇으로 풀리는지를 바꿔 본다.
    updateSettings(h.db, { media_url: `http://localhost:${srv.port}` }, 't');
    urlGuardHooks.lookup = fixed({ localhost: [META] });
    const meta = await get();
    assert.equal(meta.ok, false);
    assert.match(String(meta.error), /localhost[\s\S]*메타데이터/);

    urlGuardHooks.lookup = fixed({ localhost: ['169.254.7.7'] });
    assert.equal((await get()).ok, false);

    urlGuardHooks.lookup = fixed({ localhost: ['127.0.0.1'] });
    addDenySite(h.db, 'localhost', 'user:cli');
    assert.equal((await get()).ok, false);

    assert.equal(hits.length, 1, '거부된 주소로는 접속하지 않는다');
    assert.deepEqual(denyEvents(h).map((e) => [e.data.tool, e.data.rule, e.data.host]), [
      ['media_status', 'metadata', 'localhost'], ['media_status', 'link_local', 'localhost'], ['media_status', 'site', 'localhost'],
    ]);
  } finally {
    await app.close();
    await srv.close();
    h.cleanup();
  }
});
