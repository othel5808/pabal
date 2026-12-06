// 막는 규칙 2/4 코어: 주소 차단(src/core/url-guard.ts) — 주소 판정 · 차단 사이트 · 풀어 주는 설정 · 검사한 주소로만 접속 · 리다이렉트.
// 도구에 이은 것(web_fetch · SearXNG · 미디어 · MCP HTTP)과 사건 기록은 web-fetch-guard.test.ts.
// 시험은 이 컴퓨터 밖으로 나가지 않는다: 이름 풀이는 바꿔 끼운 것, 서버는 127.0.0.1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { gzipSync } from 'node:zlib';
import { world } from './helpers.ts';
import { getSettings, updateSettings } from '../src/core/settings.ts';
import { listEvents } from '../src/core/events.ts';
import { addDenySite, listDenySites, removeDenySite } from '../src/core/deny-rules.ts';
import {
  classifyAddress, guardedFetch, judgeHost, normalizeSite, siteHit, urlPolicy, UrlDeniedError, type LookupAll, type UrlPolicy,
} from '../src/core/url-guard.ts';

// 시험용 주소는 지어낸 이름(.test)과 문서용 · 사설 주소만 쓴다.
const META = '169.254.169.254';

async function serve(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<{ server: Server; port: number; close: () => Promise<void> }> {
  const server = createServer(handler);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  return { server, port, close: () => new Promise<void>((r) => server.close(() => r())) };
}

const noLookup: LookupAll = async (h) => { throw new Error(`이름 풀이를 부르면 안 됨: ${h}`); };
const fixed = (map: Record<string, string[]>): LookupAll => async (h) => (map[h] ?? []).map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
const pol = (o: Partial<UrlPolicy> = {}): UrlPolicy => ({ allowPrivate: false, sites: [], lookup: noLookup, ...o });

// ───────────────────────── 주소 판정 ─────────────────────────

test('주소 판정: 메타데이터 · 링크 로컬 · 루프백 · 사설망, IPv4가 섞인 IPv6도 같은 판정', () => {
  const cases: [string, string | null][] = [
    [META, 'metadata'], ['169.254.170.2', 'metadata'], ['100.100.100.200', 'metadata'], ['fd00:ec2::254', 'metadata'],
    ['169.254.1.1', 'link_local'], ['169.254.255.255', 'link_local'], ['fe80::1', 'link_local'], ['febf::1', 'link_local'], ['fe80::1%en0', 'link_local'],
    ['127.0.0.1', 'loopback'], ['127.8.9.10', 'loopback'], ['::1', 'loopback'], ['0.0.0.0', 'loopback'], ['::', 'loopback'],
    ['10.0.0.5', 'private'], ['172.16.0.1', 'private'], ['172.31.255.255', 'private'], ['192.168.1.1', 'private'], ['fc00::1', 'private'], ['fd12:3456::1', 'private'], ['100.64.0.1', 'private'],
    // IPv4가 섞인 IPv6(대응 주소 · 옛 호환 주소 · NAT64)
    ['::ffff:169.254.169.254', 'metadata'], ['::ffff:a9fe:a9fe', 'metadata'], ['::ffff:127.0.0.1', 'loopback'], ['::ffff:10.1.2.3', 'private'], ['::169.254.169.254', 'metadata'], ['64:ff9b::a9fe:a9fe', 'metadata'],
    // 공인 주소(문서용)는 걸리지 않는다
    ['93.184.216.34', null], ['172.32.0.1', null], ['192.169.0.1', null], ['2001:db8::1', null], ['::ffff:93.184.216.34', null], ['100.128.0.1', null],
  ];
  for (const [ip, want] of cases) assert.equal(classifyAddress(ip), want, ip);
  assert.equal(classifyAddress('[::1]'), 'loopback', '괄호 친 IPv6도');
});

test('주소 판정: 이상한 표기는 URL 파서가 정규화한 뒤 판정한다(10진수 · 16진수 · 줄인 IPv4 · 섞인 IPv6) — 이름 풀이 없이', async () => {
  const odd = ['http://2852039166/', 'http://0xa9.0xfe.0xa9.0xfe/', 'http://0251.0376.0251.0376/', 'http://169.254.43518/', 'http://[::ffff:169.254.169.254]/', 'http://[::ffff:a9fe:a9fe]/', 'http://169.254.169.254./'];
  for (const u of odd) {
    await assert.rejects(guardedFetch(u, {}, pol({ allowPrivate: true })), (e: unknown) => e instanceof UrlDeniedError && e.hit.rule === 'metadata', u);
  }
  await assert.rejects(guardedFetch('http://0x7f.1/', {}, pol()), (e: unknown) => e instanceof UrlDeniedError && e.hit.rule === 'loopback');
  await assert.rejects(guardedFetch('http://[::1]:9/', {}, pol()), (e: unknown) => e instanceof UrlDeniedError && e.hit.rule === 'loopback');
  await assert.rejects(guardedFetch('http://0/', {}, pol()), (e: unknown) => e instanceof UrlDeniedError && e.hit.rule === 'loopback');
  await assert.rejects(guardedFetch('file:///etc/passwd', {}, pol()), /http\(s\)/);
});

test('주소 판정: 사설망 · 루프백은 풀어 주는 설정을 켜거나 사용자가 설정에 적은 호스트일 때만 지나가고, 메타데이터 · 링크 로컬은 무조건 막는다', () => {
  const a = (...ips: string[]) => ips.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  assert.equal(judgeHost('dev.test', a('127.0.0.1'), pol())?.rule, 'loopback');
  assert.equal(judgeHost('dev.test', a('10.0.0.2'), pol())?.rule, 'private');
  assert.equal(judgeHost('dev.test', a('127.0.0.1', '10.0.0.2'), pol({ allowPrivate: true })), null, '풀어 주는 설정을 켜면 지나간다');
  assert.equal(judgeHost('dev.test', a('127.0.0.1'), pol({ trustedHost: 'dev.test' })), null, '설정에 적은 호스트는 지나간다');
  assert.equal(judgeHost('other.test', a('127.0.0.1'), pol({ trustedHost: 'dev.test' }))?.rule, 'loopback', '다른 호스트는 막는다');
  assert.equal(judgeHost('dev.test', a(META), pol({ allowPrivate: true, trustedHost: 'dev.test' }))?.rule, 'metadata', '메타데이터는 무조건');
  assert.equal(judgeHost('dev.test', a('169.254.3.3'), pol({ allowPrivate: true, trustedHost: 'dev.test' }))?.rule, 'link_local', '링크 로컬은 무조건');
  assert.equal(judgeHost('dev.test', a('93.184.216.34', META), pol({ allowPrivate: true }))?.rule, 'metadata', '하나라도 막을 주소면 전체를 거부');
  assert.equal(judgeHost('dev.test', a('10.0.0.2', META), pol())?.rule, 'metadata', '더 무거운 규칙을 알린다');
  assert.equal(judgeHost('pub.test', a('93.184.216.34'), pol()), null);
});

// ───────────────────────── 차단 사이트 ─────────────────────────

test('차단 사이트: 도메인과 하위 도메인이 걸리고, 비슷한 이름은 걸리지 않는다. 적은 모양을 정리한다', () => {
  assert.equal(normalizeSite('Example.TEST'), 'example.test');
  assert.equal(normalizeSite('https://Blocked.Example.test:8443/path?q=1'), 'blocked.example.test');
  assert.equal(normalizeSite('*.example.test'), 'example.test');
  assert.equal(normalizeSite('.example.test.'), 'example.test');
  assert.equal(normalizeSite('한국.test'), 'xn--3e0b707e.test', '국제화 도메인은 퓨니코드로');
  for (const bad of ['', '   ', 'exa mple.test', 'a/b', '*', 'http://']) assert.throws(() => normalizeSite(bad), /차단 사이트/, bad);
  const sites = ['example.test', 'evil.test'];
  assert.equal(siteHit('example.test', sites), 'example.test');
  assert.equal(siteHit('a.b.example.test', sites), 'example.test', '하위 도메인');
  assert.equal(siteHit('EXAMPLE.test.', sites), 'example.test', '대소문자 · 끝 점');
  assert.equal(siteHit('notexample.test', sites), null, '비슷한 이름은 안 걸림');
  assert.equal(siteHit('example.test.other.test', sites), null);
  assert.equal(siteHit('example.tes', sites), null);
});

test('차단 사이트: 이름 풀이 전에 막는다(사설 · 공인 주소와 상관없이)', async () => {
  await assert.rejects(guardedFetch('https://www.evil.test/x?token=abc', {}, pol({ sites: ['evil.test'], allowPrivate: true })), (e: unknown) => {
    assert.ok(e instanceof UrlDeniedError);
    assert.deepEqual([e.hit.rule, e.hit.host, e.hit.site], ['site', 'www.evil.test', 'evil.test']);
    assert.match(e.message, /차단 사이트/);
    assert.ok(!e.message.includes('token=abc'), '거부 글에 경로 · 쿼리를 싣지 않는다');
    return true;
  });
});

test('차단 사이트 저장: 사용자만 더하고 빼며, 바꿀 때마다 사건을 남긴다. 설정으로 직접 바꾸는 길은 막혀 있다', () => {
  const w = world({ verify: [] });
  try {
    assert.deepEqual(listDenySites(w.db), []);
    assert.deepEqual(addDenySite(w.db, 'https://Evil.test/a', 'user:cli'), { n: 1, site: 'evil.test' });
    assert.deepEqual(addDenySite(w.db, 'ads.example.test', 'user:web'), { n: 2, site: 'ads.example.test' });
    assert.throws(() => addDenySite(w.db, 'EVIL.test', 'user:cli'), /이미 있는/);
    assert.throws(() => addDenySite(w.db, 'x.test', 'agent:dev'), (e: Error & { status?: number }) => e.status === 403);
    assert.throws(() => removeDenySite(w.db, 1, 'agent:dev'), (e: Error & { status?: number }) => e.status === 403);
    assert.throws(() => removeDenySite(w.db, 9, 'user:cli'), /없는 차단 사이트 번호/);
    assert.deepEqual(removeDenySite(w.db, 1, 'user:cli'), { n: 1, site: 'evil.test' });
    assert.deepEqual(listDenySites(w.db), ['ads.example.test']);
    assert.deepEqual(getSettings(w.db).deny_sites, ['ads.example.test']);
    const evs = listEvents(w.db).filter((e) => String(e.type).startsWith('deny.site'));
    assert.deepEqual(evs.map((e) => [e.type, e.actor, e.data.site]).reverse().sort(), [
      ['deny.site_added', 'user:cli', 'evil.test'], ['deny.site_added', 'user:web', 'ads.example.test'], ['deny.site_removed', 'user:cli', 'evil.test'],
    ].sort());
    assert.throws(() => updateSettings(w.db, { deny_sites: [] }, 'user:cli'), /iris deny site/);
    assert.throws(() => updateSettings(w.db, { deny_sites: [] }, 'agent:dev'), (e: Error & { status?: number }) => e.status === 403);
  } finally {
    w.cleanup();
  }
});

test('풀어 주는 설정(url_allow_private): 기본 꺼짐, 사용자만 바꾸고, 정책에 그대로 실린다', () => {
  const w = world({ verify: [] });
  try {
    assert.equal(getSettings(w.db).url_allow_private, false);
    assert.equal(urlPolicy(w.db).allowPrivate, false);
    assert.throws(() => updateSettings(w.db, { url_allow_private: true }, 'agent:dev'), (e: Error & { status?: number }) => e.status === 403);
    assert.throws(() => updateSettings(w.db, { url_allow_private: 'yes' as unknown as boolean }, 'user:cli'), /true \| false/);
    updateSettings(w.db, { url_allow_private: true }, 'user:cli');
    addDenySite(w.db, 'evil.test', 'user:cli');
    const p = urlPolicy(w.db, { trustedUrl: 'http://LocalHost:8888/' });
    assert.deepEqual([p.allowPrivate, p.sites, p.trustedHost], [true, ['evil.test'], 'localhost']);
    assert.equal(urlPolicy(w.db, { trustedUrl: 'http://[::1]:8888' }).trustedHost, '::1');
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── 검사한 주소로만 접속 ─────────────────────────

test('접속: 루프백을 풀어 둔 정책으로 시험 서버에 닿고(응답은 표준 Response), 끈 정책이면 막는다', async () => {
  const srv = await serve((req, res) => {
    if (req.url === '/gz') return void res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' }).end(gzipSync('압축된 글'));
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => res.writeHead(201, { 'content-type': 'application/json', 'x-a': '1' }).end(JSON.stringify({ method: req.method, body, ua: req.headers['user-agent'] })));
  });
  try {
    const r = await guardedFetch(`http://127.0.0.1:${srv.port}/p`, { method: 'POST', headers: { 'user-agent': 'iris-agent', 'content-type': 'application/json' }, body: '{"a":1}' }, pol({ allowPrivate: true }));
    assert.ok(r instanceof Response);
    assert.deepEqual([r.status, r.ok, r.headers.get('x-a')], [201, true, '1']);
    assert.deepEqual(await r.json(), { method: 'POST', body: '{"a":1}', ua: 'iris-agent' });
    assert.equal(await (await guardedFetch(`http://127.0.0.1:${srv.port}/gz`, {}, pol({ allowPrivate: true }))).text(), '압축된 글', 'gzip을 풀어 준다');
    await assert.rejects(guardedFetch(`http://127.0.0.1:${srv.port}/p`, {}, pol()), (e: unknown) => e instanceof UrlDeniedError && e.hit.rule === 'loopback');
    // 이름으로 적어도 같은 판정(이름을 푼 주소로)
    await assert.rejects(guardedFetch(`http://dev.test:${srv.port}/`, {}, pol({ lookup: fixed({ 'dev.test': ['127.0.0.1'] }) })), (e: unknown) => e instanceof UrlDeniedError && e.hit.rule === 'loopback' && e.hit.host === 'dev.test');
    const ok = await guardedFetch(`http://dev.test:${srv.port}/`, {}, pol({ lookup: fixed({ 'dev.test': ['127.0.0.1'] }), trustedHost: 'dev.test' }));
    assert.equal(ok.status, 201, '설정에 적은 호스트면 지나간다');
    await assert.rejects(guardedFetch(`http://nowhere.test:${srv.port}/`, {}, pol({ lookup: fixed({}) })), /ENOTFOUND|찾지 못/);
  } finally {
    await srv.close();
  }
});

test('접속: 검사와 접속이 이름을 따로 풀지 않는다 — 첫 풀이는 허용 주소, 그 뒤 풀이는 메타데이터여도 검사한 주소로 접속하고 풀이는 한 번만 불린다', async () => {
  const srv = await serve((_req, res) => res.writeHead(200, { 'content-type': 'text/plain' }).end('닿음'));
  try {
    let calls = 0;
    const rebinding: LookupAll = async () => {
      calls++;
      return [{ address: calls === 1 ? '127.0.0.1' : META, family: 4 }];
    };
    const r = await guardedFetch(`http://rebind.test:${srv.port}/`, {}, pol({ allowPrivate: true, lookup: rebinding }));
    assert.equal(await r.text(), '닿음');
    assert.equal(calls, 1, '이름 풀이는 접속마다 한 번');
    // 허용 주소와 메타데이터 주소를 함께 돌려주면 거부한다
    let mixedCalls = 0;
    const mixed: LookupAll = async () => {
      mixedCalls++;
      return [{ address: '127.0.0.1', family: 4 }, { address: META, family: 4 }];
    };
    await assert.rejects(guardedFetch(`http://mixed.test:${srv.port}/`, {}, pol({ allowPrivate: true, lookup: mixed })), (e: unknown) => e instanceof UrlDeniedError && e.hit.rule === 'metadata' && e.hit.address === META);
    assert.equal(mixedCalls, 1);
    // IPv6 메타데이터 · 섞인 IPv6로 풀려도
    await assert.rejects(guardedFetch(`http://v6.test:${srv.port}/`, {}, pol({ allowPrivate: true, lookup: fixed({ 'v6.test': ['fd00:ec2::254'] }) })), (e: unknown) => e instanceof UrlDeniedError && e.hit.rule === 'metadata');
    await assert.rejects(guardedFetch(`http://m6.test:${srv.port}/`, {}, pol({ allowPrivate: true, lookup: fixed({ 'm6.test': ['::ffff:169.254.169.254'] }) })), (e: unknown) => e instanceof UrlDeniedError && e.hit.rule === 'metadata');
  } finally {
    await srv.close();
  }
});

test('접속: 멈춤 신호를 따른다', async () => {
  let hold: () => void = () => {};
  let arrived = false;
  const srv = await serve((_req, res) => { arrived = true; hold = () => res.end('늦음'); });
  try {
    const ac = new AbortController();
    const p = guardedFetch(`http://127.0.0.1:${srv.port}/`, { signal: ac.signal }, pol({ allowPrivate: true }));
    while (!arrived) await new Promise((r) => setImmediate(r));
    ac.abort();
    await assert.rejects(p, (e: Error) => e.name === 'AbortError');
    await assert.rejects(guardedFetch(`http://127.0.0.1:${srv.port}/`, { signal: AbortSignal.abort() }, pol({ allowPrivate: true })), (e: Error) => e.name === 'AbortError');
  } finally {
    hold();
    await srv.close();
  }
});

// ───────────────────────── 리다이렉트 ─────────────────────────

test('리다이렉트: 옮겨 간 주소마다 같은 검사를 한다 — 메타데이터 · 사설 주소 · 차단 사이트로 가면 거부, 같은 곳 안에서는 따라간다', async () => {
  const seen: { url: string; auth: string | undefined; method: string }[] = [];
  const srv = await serve((req, res) => {
    seen.push({ url: req.url!, auth: req.headers.authorization, method: req.method! });
    const port = (srv.server.address() as { port: number }).port;
    if (req.url === '/to-meta') return void res.writeHead(302, { location: `http://meta.test/latest/meta-data/` }).end();
    if (req.url === '/to-private') return void res.writeHead(301, { location: `http://inner.test:${port}/secret` }).end();
    if (req.url === '/to-site') return void res.writeHead(307, { location: `https://cdn.evil.test/x` }).end();
    if (req.url === '/to-self') return void res.writeHead(303, { location: `/done` }).end();
    if (req.url === '/to-other') return void res.writeHead(308, { location: `http://other.test:${port}/done` }).end();
    if (req.url === '/to-file') return void res.writeHead(302, { location: 'file:///etc/passwd' }).end();
    if (req.url === '/loop') return void res.writeHead(302, { location: '/loop' }).end();
    res.writeHead(200, { 'content-type': 'text/plain' }).end(`끝 ${req.url}`);
  });
  const lookup = fixed({ 'meta.test': [META], 'inner.test': ['127.0.0.1'], 'other.test': ['127.0.0.1'], 'svc.test': ['127.0.0.1'] });
  const base = `http://svc.test:${srv.port}`;
  // 설정 주소 도구처럼: 처음 호스트(svc.test)만 사설 · 루프백을 허용한다
  const p = pol({ lookup, trustedHost: 'svc.test', sites: ['evil.test'] });
  try {
    await assert.rejects(guardedFetch(`${base}/to-meta`, {}, { ...p, allowPrivate: true }), (e: unknown) => e instanceof UrlDeniedError && e.hit.rule === 'metadata' && e.hit.host === 'meta.test');
    await assert.rejects(guardedFetch(`${base}/to-private`, {}, p), (e: unknown) => e instanceof UrlDeniedError && e.hit.rule === 'loopback' && e.hit.host === 'inner.test');
    assert.ok(!seen.some((s) => s.url === '/secret'), '옮겨 간 사설 주소에는 닿지 않는다');
    await assert.rejects(guardedFetch(`${base}/to-site`, {}, p), (e: unknown) => e instanceof UrlDeniedError && e.hit.rule === 'site');
    await assert.rejects(guardedFetch(`${base}/to-file`, {}, p), /http\(s\)/);
    await assert.rejects(guardedFetch(`${base}/loop`, {}, p), /리다이렉트/);
    // 같은 호스트 안에서는 따라가고, 303이면 GET으로 바꾼다
    const r = await guardedFetch(`${base}/to-self`, { method: 'POST', body: 'x', headers: { authorization: 'Bearer t-1' } }, p);
    assert.equal(await r.text(), '끝 /done');
    assert.deepEqual(seen.filter((s) => s.url === '/done').map((s) => [s.method, s.auth]), [['GET', 'Bearer t-1']]);
    // 다른 호스트로 옮겨 가면 그 호스트는 전부 판정(풀어 주는 설정을 켜면 지나간다) — 인증 헤더는 넘기지 않는다
    seen.length = 0;
    const r2 = await guardedFetch(`${base}/to-other`, { method: 'POST', body: 'y', headers: { authorization: 'Bearer t-1' } }, { ...p, allowPrivate: true });
    assert.equal(await r2.text(), '끝 /done');
    assert.deepEqual(seen.map((s) => [s.url, s.method, s.auth ?? null]), [['/to-other', 'POST', 'Bearer t-1'], ['/done', 'POST', null]]);
    // manual이면 따라가지 않고 그대로 돌려준다
    const m = await guardedFetch(`${base}/to-meta`, { redirect: 'manual' }, p);
    assert.deepEqual([m.status, m.headers.get('location')], [302, 'http://meta.test/latest/meta-data/']);
  } finally {
    await srv.close();
  }
});
