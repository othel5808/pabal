// 대화 목록 상태의 서버 쪽: GET /api/sessions 줄의 activity 칸, POST /api/sessions/:id/seen(본 것으로 치기).
// 실제 서버를 127.0.0.1 임의 포트에 접근 토큰을 켠 채 띄운다. 시계는 넣어 준 값으로만 맞춘다(기다리지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { world } from './helpers.ts';
import { createApp } from '../src/server/server.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createSession, getSession } from '../src/core/sessions.ts';

const TOKEN = 'made-up-access-token';
const T0 = Date.UTC(2026, 11, 7, 3, 0, 0); // 지어낸 시각

async function withApp() {
  const w = world();
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'ask' }, 't');
  const app = createApp(w.db, { port: 0, token: TOKEN, now: () => T0 + 5000, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const raw = async (method: string, path: string, headers: Record<string, string> = {}, body?: unknown) => {
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() as any };
  };
  const web = (method: string, path: string) =>
    raw(method, path, { authorization: `Bearer ${TOKEN}`, origin: base, ...(method === 'GET' ? {} : { 'content-type': 'application/json' }) }, method === 'GET' ? undefined : {});
  return { w, prof, raw, web, close: async () => { await app.close(); w.cleanup(); } };
}

test('GET /api/sessions: 줄마다 activity 칸이 있다(상세에도)', async () => {
  const s = await withApp();
  try {
    const c = createSession(s.w.db, { profile: s.prof.id, title: '대화' }, 'user:test');
    s.w.db.run("INSERT INTO messages (session_id, role, content, kind, meta, created_at) VALUES (?, 'assistant', '[]', 'normal', '{}', ?)", c.id, T0);
    const list = await s.web('GET', '/api/sessions');
    assert.equal(list.status, 200, list.text);
    assert.equal(list.json[0].id, c.id);
    assert.equal(list.json[0].activity, 'new_reply');
    const d = await s.web('GET', `/api/sessions/${c.id}`);
    assert.equal(d.json.activity, 'new_reply');
  } finally { await s.close(); }
});

test('POST /api/sessions/:id/seen: 본 때를 서버 시각으로 바꾸고 새 답이 사라진다 — updated_at은 그대로', async () => {
  const s = await withApp();
  try {
    const c = createSession(s.w.db, { profile: s.prof.id, title: '대화' }, 'user:test');
    s.w.db.run("INSERT INTO messages (session_id, role, content, kind, meta, created_at) VALUES (?, 'assistant', '[]', 'normal', '{}', ?)", c.id, T0);
    const before = getSession(s.w.db, c.id).updated_at;
    const r = await s.web('POST', `/api/sessions/${c.id}/seen`);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.seen_at, T0 + 5000);
    assert.equal(r.json.activity, 'none');
    assert.equal(getSession(s.w.db, c.id).updated_at, before);
    assert.equal((await s.web('GET', '/api/sessions')).json[0].activity, 'none');
  } finally { await s.close(); }
});

test('POST /api/sessions/:id/seen: 토큰 없이 401, Origin 없이 403, 없는 대화는 404', async () => {
  const s = await withApp();
  try {
    const c = createSession(s.w.db, { profile: s.prof.id, title: '대화' }, 'user:test');
    const json = { 'content-type': 'application/json' };
    assert.equal((await s.raw('POST', `/api/sessions/${c.id}/seen`, json, {})).status, 401);
    assert.equal((await s.raw('POST', `/api/sessions/${c.id}/seen`, { ...json, authorization: `Bearer ${TOKEN}` }, {})).status, 403);
    assert.equal((await s.web('POST', '/api/sessions/s_nope/seen')).status, 404);
    assert.equal(getSession(s.w.db, c.id).seen_at, null, '거절된 요청은 값을 바꾸지 않는다');
  } finally { await s.close(); }
});
