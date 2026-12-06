// 막는 규칙 4/4(작업 t_p0rp139a): 웹 — 서버 API(GET /api/deny, 명령 규칙 · 차단 사이트 더하기 · 빼기, 사설망 · 루프백 막기 바꾸기)와
// 화면 로직(web/src/denyRules.ts — 대화 기록의 도구 결과에서 걸린 규칙 읽기, 닿지 않는 실행기 안내 글).
// 임시 홈 · 임의 포트에서만 돈다. 바깥에 접속하지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { world, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { denyRuleReason, listDenyRules, listDenySites } from '../src/core/deny-rules.ts';
import { getSettings } from '../src/core/settings.ts';
import { addProfile } from '../src/core/config.ts';
import { createApp } from '../src/server/server.ts';
import { denyGapNotice, denyHitInResult } from '../web/src/denyRules.ts';

type Call = (method: string, path: string, body?: unknown, o?: { origin?: boolean }) => Promise<{ status: number; json: any }>;
/** 브라우저처럼 같은 출처의 Origin을 붙여 부른다(origin: false면 붙이지 않는다 — 에이전트 셸의 단순한 curl). */
async function withApp(w: World, fn: (call: Call) => Promise<void>): Promise<void> {
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const call: Call = async (method, path, body, o = {}) => {
    const headers: Record<string, string> = body === undefined ? {} : { 'content-type': 'application/json' };
    if (o.origin !== false && method !== 'GET') headers.origin = base;
    const r = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: await r.json() };
  };
  try { await fn(call); } finally { await app.close(); }
}
const denyEvents = (w: World): Row[] => w.db.all("SELECT * FROM events WHERE type LIKE 'deny.%' ORDER BY id");

test('GET /api/deny: 빈 규칙 · 빈 차단 사이트 · 사설망 막음이 기본이고, 닿지 않는 실행기와 그 안내 글을 준다', async () => {
  const w = world();
  try {
    await withApp(w, async (call) => {
      const r = await call('GET', '/api/deny');
      assert.equal(r.status, 200);
      assert.deepEqual(r.json.rules, []);
      assert.deepEqual(r.json.sites, []);
      assert.equal(r.json.block_private, true);
      assert.ok(Array.isArray(r.json.gaps.chat) && Array.isArray(r.json.gaps.queue));
      assert.equal(typeof r.json.gap_text, 'string');
      assert.match(r.json.gap_text, /닿지 않는 실행기/);
    });
  } finally { w.cleanup(); }
});

test('POST · DELETE /api/deny/rules: 웹의 사용자로 더하고 빼며, 사건이 남고, 바뀐 뒤 전체를 돌려준다', async () => {
  const w = world();
  try {
    await withApp(w, async (call) => {
      const a = await call('POST', '/api/deny/rules', { pattern: '  rm   -rf * ' });
      assert.equal(a.status, 200);
      assert.deepEqual(a.json.rules, [{ n: 1, pattern: 'rm -rf *' }], '공백을 정리해 저장');
      await call('POST', '/api/deny/rules', { pattern: 'git push*' });
      assert.deepEqual(listDenyRules(w.db), ['rm -rf *', 'git push*']);
      const d = await call('DELETE', '/api/deny/rules/1');
      assert.equal(d.status, 200);
      assert.deepEqual(d.json.rules, [{ n: 1, pattern: 'git push*' }], '뒤 번호가 당겨진다');
      const ev = denyEvents(w);
      assert.deepEqual(ev.map((e) => e.type), ['deny.rule_added', 'deny.rule_added', 'deny.rule_removed']);
      assert.ok(ev.every((e) => e.actor === 'user:web'), '처리자는 웹의 사용자');
    });
  } finally { w.cleanup(); }
});

test('/api/deny/rules: 잘못된 값은 400으로 거절하고 아무것도 바꾸지 않는다', async () => {
  const w = world();
  try {
    await withApp(w, async (call) => {
      for (const body of [{}, { pattern: '' }, { pattern: '   ' }, { pattern: 'a\nb' }, { pattern: 'x'.repeat(501) }, { pattern: 3 }]) {
        const r = await call('POST', '/api/deny/rules', body);
        assert.equal(r.status, 400, JSON.stringify(body));
        assert.equal(r.json.error.code, 'bad_value');
      }
      await call('POST', '/api/deny/rules', { pattern: 'sudo *' });
      const dup = await call('POST', '/api/deny/rules', { pattern: 'sudo *' });
      assert.equal(dup.status, 400);
      assert.match(dup.json.error.message, /이미 있는 규칙/);
      for (const n of ['0', '2', 'abc', '1.5', '-1']) {
        const r = await call('DELETE', `/api/deny/rules/${n}`);
        assert.equal(r.status, 400, n);
        assert.match(r.json.error.message, /없는 규칙 번호/);
      }
      assert.deepEqual(listDenyRules(w.db), ['sudo *']);
      assert.equal(denyEvents(w).length, 1);
    });
  } finally { w.cleanup(); }
});

test('POST · DELETE /api/deny/sites: 주소째 적어도 도메인만 남기고, 잘못된 값 · 없는 번호는 400', async () => {
  const w = world();
  try {
    await withApp(w, async (call) => {
      const a = await call('POST', '/api/deny/sites', { site: 'https://Bad.Example.test/path?q=1' });
      assert.equal(a.status, 200);
      assert.deepEqual(a.json.sites, [{ n: 1, site: 'bad.example.test' }]);
      for (const body of [{}, { site: '' }, { site: 'http://' }]) {
        const r = await call('POST', '/api/deny/sites', body);
        assert.equal(r.status, 400, JSON.stringify(body));
      }
      assert.equal((await call('POST', '/api/deny/sites', { site: 'bad.example.test' })).status, 400, '겹침');
      assert.equal((await call('DELETE', '/api/deny/sites/2')).status, 400);
      const d = await call('DELETE', '/api/deny/sites/1');
      assert.equal(d.status, 200);
      assert.deepEqual(d.json.sites, []);
      assert.deepEqual(listDenySites(w.db), []);
      assert.deepEqual(denyEvents(w).map((e) => e.type), ['deny.site_added', 'deny.site_removed']);
    });
  } finally { w.cleanup(); }
});

test('POST /api/deny/private: 사설망 · 루프백 막기를 풀고 다시 막으며, true · false가 아니면 400', async () => {
  const w = world();
  try {
    await withApp(w, async (call) => {
      const off = await call('POST', '/api/deny/private', { block: false });
      assert.equal(off.status, 200);
      assert.equal(off.json.block_private, false);
      assert.equal(getSettings(w.db).url_allow_private, true);
      for (const body of [{}, { block: 'false' }, { block: 0 }]) assert.equal((await call('POST', '/api/deny/private', body)).status, 400, JSON.stringify(body));
      assert.equal(getSettings(w.db).url_allow_private, true, '잘못된 값은 바꾸지 않는다');
      const on = await call('POST', '/api/deny/private', { block: true });
      assert.equal(on.json.block_private, true);
      assert.equal(getSettings(w.db).url_allow_private, false);
    });
  } finally { w.cleanup(); }
});

test('/api/deny 바꾸기는 웹 화면(Origin 있음)에서만 받는다 — Origin 없는 요청(에이전트 셸의 curl)은 403 origin_required, 보기는 된다', async () => {
  const w = world();
  try {
    await withApp(w, async (call) => {
      await call('POST', '/api/deny/rules', { pattern: 'rm *' });
      await call('POST', '/api/deny/sites', { site: 'a.example.test' });
      const tries: [string, string, unknown][] = [
        ['POST', '/api/deny/rules', { pattern: 'ls' }], ['DELETE', '/api/deny/rules/1', undefined],
        ['POST', '/api/deny/sites', { site: 'b.example.test' }], ['DELETE', '/api/deny/sites/1', undefined],
        ['POST', '/api/deny/private', { block: false }],
      ];
      for (const [m, p, b] of tries) {
        const r = await call(m, p, b, { origin: false });
        assert.equal(r.status, 403, `${m} ${p}`);
        assert.equal(r.json.error.code, 'origin_required');
      }
      assert.deepEqual(listDenyRules(w.db), ['rm *']);
      assert.deepEqual(listDenySites(w.db), ['a.example.test']);
      assert.equal(getSettings(w.db).url_allow_private, false);
      assert.equal((await call('GET', '/api/deny', undefined, { origin: false })).status, 200);
    });
  } finally { w.cleanup(); }
});

test('PATCH /api/settings로는 명령 규칙 · 차단 사이트를 바꾸지 못한다(바꾸기는 /api/deny 한곳)', async () => {
  const w = world();
  try {
    await withApp(w, async (call) => {
      assert.equal((await call('PATCH', '/api/settings', { deny_commands: ['rm *'] })).status, 400);
      assert.equal((await call('PATCH', '/api/settings', { deny_sites: ['a.test'] })).status, 400);
      assert.deepEqual(listDenyRules(w.db), []);
    });
  } finally { w.cleanup(); }
});

test('PATCH /api/settings의 url_allow_private도 Origin 없는 요청(에이전트 셸의 curl)은 403 origin_required — 웹(Origin 있음)은 그대로 된다', async () => {
  const w = world();
  try {
    await withApp(w, async (call) => {
      const r = await call('PATCH', '/api/settings', { url_allow_private: true }, { origin: false });
      assert.equal(r.status, 403);
      assert.equal(r.json.error.code, 'origin_required');
      assert.equal(getSettings(w.db).url_allow_private, false, '사설망 막기가 그대로다');
      // 다른 설정은 지금처럼 Origin 없이도 바뀐다(이 검사는 url_allow_private에만).
      assert.equal((await call('PATCH', '/api/settings', { max_parallel: 2 }, { origin: false })).status, 200);
      assert.equal((await call('PATCH', '/api/settings', { url_allow_private: true })).status, 200);
      assert.equal(getSettings(w.db).url_allow_private, true);
    });
  } finally { w.cleanup(); }
});

test('GET /api/deny: 규칙이 닿지 않는 실행기(대화의 Codex)를 지금 프로필에서 찾아 알린다', async () => {
  const w = world();
  try {
    addProfile(w.db, { name: 'cx', runner: 'codex', permission_mode: 'edit' }, 'user:test');
    await withApp(w, async (call) => {
      const r = await call('GET', '/api/deny');
      assert.ok(r.json.gaps.chat.includes('codex'));
      assert.match(r.json.gap_text, /codex/);
    });
  } finally { w.cleanup(); }
});

test('화면 로직 denyHitInResult: 막는 규칙 거부 글에서 번호 · 패턴을 읽고, 아니면 null', () => {
  const reason = denyRuleReason({ n: 2, pattern: 'git push*' });
  assert.deepEqual(denyHitInResult({ is_error: true, content: `실행하지 않았습니다: ${reason}` }), { n: 2, pattern: 'git push*' });
  assert.deepEqual(denyHitInResult({ is_error: true, content: [{ type: 'text', text: reason }] }), { n: 2, pattern: 'git push*' }, '배열 꼴 결과도');
  assert.equal(denyHitInResult({ is_error: true, content: '사용자가 거부했습니다.' }), null);
  assert.equal(denyHitInResult({ is_error: false, content: reason }), null, '성공한 결과는 보지 않는다');
  assert.equal(denyHitInResult(undefined), null);
});

test('화면 로직 denyGapNotice: 규칙이 있고 닿지 않는 실행기가 있을 때만 한 줄', () => {
  const info = { rules: [{ n: 1, pattern: 'rm *' }], sites: [], block_private: true, gaps: { chat: ['codex'], queue: ['claude'] }, gap_text: '규칙이 닿지 않는 실행기: …' };
  assert.equal(denyGapNotice(info), '규칙이 닿지 않는 실행기: …');
  assert.equal(denyGapNotice({ ...info, rules: [] }), null, '규칙이 없으면 알리지 않는다');
  assert.equal(denyGapNotice({ ...info, gaps: { chat: [], queue: [] } }), null, '닿지 않는 실행기가 없으면 알리지 않는다');
  assert.equal(denyGapNotice(undefined), null);
});
