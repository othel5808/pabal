// OAuth 로그인(5b단계): 이 컴퓨터 안의 가짜 OAuth 서버(test/fake-oauth.ts)와 가짜 CalDAV(Bearer) · SMTP · IMAP(XOAUTH2) 서버로만 돈다.
// 실제 Google 서버 · 실제 계정은 쓰지 않는다. 클라이언트 ID · secret · 주소 · 토큰은 모두 지어낸 것이다. 비밀값은 메모리 보관소(또는 시험용 파일 보관소)에만 둔다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmp } from './helpers.ts';
import { FakeOAuthServer } from './fake-oauth.ts';
import { FakeCalDavServer } from './fake-caldav.ts';
import { FakeSmtpServer } from './fake-smtp-server.ts';
import { WireImapServer } from './fake-imap-server.ts';
import type { Row } from '../src/core/db.ts';
import { openDb } from '../src/core/db.ts';
import { listEvents } from '../src/core/events.ts';
import { listInbox } from '../src/core/tasks.ts';
import { addConnection, getConnection, removeConnection, setConnectionSecret, updateConnection } from '../src/connect/accounts.ts';
import { caldavBaseUrl } from '../src/connect/caldav.ts';
import type { CalendarError } from '../src/connect/adapter.ts';
import { MemorySecretStore, FileSecretStore, MAX_SECRET_BYTES, type SecretStore } from '../src/connect/secrets.ts';
import { syncConnection, testCalendarConnection } from '../src/connect/calendar.ts';
import { testMailConnection } from '../src/connect/mail.ts';
import { smtpSender } from '../src/connect/smtp.ts';
import { createApp } from '../src/server/server.ts';
import {
  setOAuthEndpointsForTest, getOAuthClient, setOAuthClient, clearOAuthClient, oauthScopes, startLogin, loginStatus, pasteLogin, confirmLogin, waitLogin,
  logoutConnection, oauthTokens, resetOAuthState, oauthTestHooks, GOOGLE_SCOPES,
} from '../src/connect/oauth.ts';

const CLIENT_ID = 'fake-client-123.apps.example.invalid';
const CLIENT_SECRET = 'FAKE-client-secret-Xy7';
const EMAIL = 'fake.owner@example.invalid';

function filesContaining(dir: string, needle: string): string[] {
  const hits: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (readFileSync(p).includes(Buffer.from(needle))) hits.push(p);
    }
  };
  walk(dir);
  return hits;
}

async function setup(o: { email?: string | null; mail?: boolean; username?: string | null; secretsFile?: string } = {}) {
  resetOAuthState();
  const dir = tmp('oauth');
  const db = openDb(dir);
  const store: SecretStore = o.secretsFile ? new FileSecretStore(o.secretsFile) : new MemorySecretStore();
  const op = new FakeOAuthServer({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, email: o.email === undefined ? EMAIL : o.email });
  await op.start();
  setOAuthEndpointsForTest('google', op.endpoints());
  const dav = new FakeCalDavServer({ username: 'unused', password: 'unused', bearer: (t) => op.accessTokens.has(t) });
  await dav.start();
  const personal = dav.addCalendar('personal', { name: '개인' });
  dav.putEvent(personal, 'p1.ics', ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//fake//EN', 'BEGIN:VEVENT', 'UID:p1', 'DTSTAMP:20261201T000000Z', 'DTSTART:20261207T010000Z', 'DTEND:20261207T020000Z', 'SUMMARY:치과', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n'));
  setOAuthClient(db, store, 'google', { client_id: CLIENT_ID, client_secret: CLIENT_SECRET }, 'test');
  const conn = addConnection(db, store, {
    name: '구글', preset: 'gmail', username: o.username === undefined ? EMAIL : o.username, calendar: true, mail: o.mail ?? false,
    caldav_host: '127.0.0.1', caldav_port: dav.port, caldav_security: 'none',
    ...(o.mail ? { imap_host: '127.0.0.1', imap_port: 1, imap_security: 'none' as const, smtp_host: '127.0.0.1', smtp_port: 1, smtp_security: 'none' as const } : {}),
  }, 'test');
  return {
    dir, db, store, op, dav, conn,
    row: () => db.get('SELECT * FROM connections WHERE id = ?', conn.id)!,
    done: async () => {
      resetOAuthState();
      setOAuthEndpointsForTest('google', null);
      await op.stop();
      await dav.stop();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** 로그인을 끝까지(루프백 길). */
async function loginVia(h: Awaited<ReturnType<typeof setup>>, path: 'loopback' | 'paste' = 'loopback') {
  const v = await startLogin(h.db, h.store, h.conn.id, 'test');
  const back = await h.op.authorize(v.auth_url);
  if (path === 'loopback') {
    const r = await fetch(back);
    assert.equal(r.status, 200);
    await r.text();
    return waitLogin(v.id);
  }
  return pasteLogin(v.id, back);
}

test('OAuth 클라이언트 설정: ID는 설정(DB)에, secret은 보관소에만. 보기는 있음/없음만, 지우면 둘 다 없어진다', async () => {
  const h = await setup();
  try {
    const c = getOAuthClient(h.db, h.store, 'google');
    assert.deepEqual([c.client_id, c.has_secret], [CLIENT_ID, true]);
    assert.equal(JSON.stringify(c).includes(CLIENT_SECRET), false);
    assert.deepEqual(filesContaining(h.dir, CLIENT_SECRET), [], 'secret은 DB · 파일에 없다');
    assert.ok(filesContaining(h.dir, CLIENT_ID).length > 0, 'ID는 설정에 있다');
    assert.throws(() => setOAuthClient(h.db, h.store, 'google', { client_id: 'has space' }, 'test'), /클라이언트 ID/);
    assert.throws(() => setOAuthClient(h.db, h.store, 'nope' as 'google', { client_id: 'x' }, 'test'), /공급자/);
    // secret 없이 ID만 바꾸면 secret은 그대로.
    setOAuthClient(h.db, h.store, 'google', { client_id: `${CLIENT_ID}2` }, 'test');
    assert.deepEqual(Object.values(getOAuthClient(h.db, h.store, 'google')).slice(2, 4), [`${CLIENT_ID}2`, true]);
    clearOAuthClient(h.db, h.store, 'google', 'test');
    const z = getOAuthClient(h.db, h.store, 'google');
    assert.deepEqual([z.client_id, z.has_secret], [null, false]);
    await assert.rejects(startLogin(h.db, h.store, h.conn.id, 'test'), /클라이언트/);
    assert.equal(listEvents(h.db).some((e) => e.message.includes(CLIENT_SECRET) || JSON.stringify(e.data).includes(CLIENT_SECRET)), false);
  } finally {
    await h.done();
  }
});

test('범위: 켠 기능에 맞춰 처음에 한 번에 — 캘린더만 켠 계정은 메일 범위를 요청하지 않는다. PKCE S256 · state · 루프백 주소', async () => {
  const h = await setup();
  try {
    const v = await startLogin(h.db, h.store, h.conn.id, 'test');
    const u = new URL(v.auth_url);
    const scope = (u.searchParams.get('scope') ?? '').split(' ');
    assert.ok(scope.includes(GOOGLE_SCOPES.calendar));
    assert.equal(scope.includes(GOOGLE_SCOPES.mail), false, '캘린더만 → 메일 범위 없음');
    assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
    assert.match(u.searchParams.get('code_challenge') ?? '', /^[A-Za-z0-9_-]{43}$/);
    assert.ok((u.searchParams.get('state') ?? '').length >= 16);
    assert.match(u.searchParams.get('redirect_uri') ?? '', /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(u.searchParams.get('client_id'), CLIENT_ID);
    assert.ok(v.scopes.every((s) => s.why.length > 0), '범위마다 왜 요청하는지 적는다');
    assert.deepEqual(oauthScopes(h.row()).map((s) => s.scope).includes(GOOGLE_SCOPES.mail), false);
    assert.ok(oauthScopes({ ...h.row(), mail: 1 }).map((s) => s.scope).includes(GOOGLE_SCOPES.mail), '메일도 켜면 메일 범위까지');
    assert.equal(oauthScopes({ ...h.row(), mail: 1, calendar: 0 }).map((s) => s.scope).includes(GOOGLE_SCOPES.calendar), false);
  } finally {
    await h.done();
  }
});

test('전체 왕복(루프백): 로그인 시작 → 루프백으로 코드 도착 → 갱신 토큰 보관 → 캘린더 동기화(Bearer)', async () => {
  const h = await setup();
  try {
    assert.equal(h.row().status, 'login_required');
    const v = await loginVia(h, 'loopback');
    assert.equal(v.status, 'done', v.error ?? '');
    assert.equal(h.store.get(h.conn.id), h.op.lastRefresh, '갱신 토큰을 보관소에');
    assert.equal(h.row().status, 'ok');
    const ex = h.op.tokenRequests.find((p) => p.get('grant_type') === 'authorization_code')!;
    assert.ok(ex.get('code_verifier'), 'PKCE verifier를 보낸다');
    assert.equal(ex.get('redirect_uri'), new URL(v.auth_url).searchParams.get('redirect_uri'));
    const r = await syncConnection(h.db, h.store, h.conn.id);
    assert.equal(r.ok, true, JSON.stringify(r.error));
    assert.equal(r.added, 1);
    assert.ok(h.dav.requests.length > 0 && h.dav.requests.every((q) => q.auth === 'ok'), 'Bearer로 붙는다');
    assert.equal(h.op.counts.refresh, 0, '교환 때 받은 접근 토큰을 메모리에서 쓴다');
    const t = await testCalendarConnection(h.db, h.store, h.conn.id);
    assert.equal(t.ok, true, JSON.stringify(t.error));
    // 루프백 수신기는 한 번 받고 닫힌다.
    await assert.rejects(fetch(new URL(v.auth_url).searchParams.get('redirect_uri')!));
  } finally {
    await h.done();
  }
});

test('붙여넣기 길: 돌아온 주소 전체(또는 코드만)를 넣어도 같은 결과', async () => {
  const h = await setup();
  try {
    const v = await loginVia(h, 'paste');
    assert.equal(v.status, 'done', v.error ?? '');
    assert.equal(h.store.get(h.conn.id), h.op.lastRefresh);
    const r = await syncConnection(h.db, h.store, h.conn.id);
    assert.equal(r.ok, true, JSON.stringify(r.error));
    // 코드만
    const v2 = await startLogin(h.db, h.store, h.conn.id, 'test');
    const back = new URL(await h.op.authorize(v2.auth_url));
    const done = await pasteLogin(v2.id, `  ${back.searchParams.get('code')}  `);
    assert.equal(done.status, 'done', done.error ?? '');
    assert.equal(h.store.get(h.conn.id), h.op.lastRefresh);
  } finally {
    await h.done();
  }
});

test('거절: state 불일치 · PKCE 검증 실패 · 제한 시간 지남 · 같은 코드 두 번', async () => {
  const h = await setup();
  try {
    // state 불일치: 루프백은 버리고(400) 계속 기다린다. 붙여넣기도 거절하고 계속 기다린다.
    const v = await startLogin(h.db, h.store, h.conn.id, 'test');
    const back = new URL(await h.op.authorize(v.auth_url));
    const bad = new URL(back.href);
    bad.searchParams.set('state', 'not-the-state-0123456789');
    const r = await fetch(bad);
    assert.equal(r.status, 400);
    await r.text();
    assert.equal(loginStatus(v.id).status, 'waiting');
    await assert.rejects(pasteLogin(v.id, bad.href), /state|다른 로그인/);
    assert.equal(loginStatus(v.id).status, 'waiting');
    assert.equal(h.op.counts.exchange, 0, 'state가 다르면 교환하지 않는다');
    // 같은 코드 두 번: 첫 번은 되고, 두 번째는 끝난 로그인이라 거절.
    const ok = await pasteLogin(v.id, back.href);
    assert.equal(ok.status, 'done');
    await assert.rejects(pasteLogin(v.id, back.href), /끝난|이미/);
    assert.equal(h.op.counts.exchange, 1);

    // PKCE 검증 실패: 다른 challenge로 발급된 코드(가로챈 코드 흉내)는 공급자가 거절 → 로그인 실패, 보관소는 그대로.
    const before = h.store.get(h.conn.id);
    const v2 = await startLogin(h.db, h.store, h.conn.id, 'test');
    const injected = await h.op.authorize(v2.auth_url, { challenge: 'A'.repeat(43) });
    const failed = await pasteLogin(v2.id, injected).catch((e) => e);
    assert.match(String(failed.message ?? failed.error), /verifier|거절|invalid_grant/);
    assert.equal(loginStatus(v2.id).status, 'failed');
    assert.equal(h.store.get(h.conn.id), before);

    // 제한 시간: 지나면 닫히고, 붙여넣기도 거절.
    const v3 = await startLogin(h.db, h.store, h.conn.id, 'test', { timeoutMs: 120 });
    const late = await h.op.authorize(v3.auth_url);
    await new Promise((res) => setTimeout(res, 250));
    assert.equal(loginStatus(v3.id).status, 'expired');
    await assert.rejects(pasteLogin(v3.id, late), /시간|만료|끝난/);
    await assert.rejects(fetch(late), '루프백 수신기가 닫혔다');
  } finally {
    await h.done();
  }
});

test('토큰: 접근 토큰 만료 → 자동 갱신 뒤 성공(갱신 한 번), 만료가 가까우면 미리 갱신, 동시 요청도 갱신은 한 번', async () => {
  const h = await setup();
  try {
    await loginVia(h);
    h.op.expireAccess();
    h.dav.requests.length = 0;
    const r = await syncConnection(h.db, h.store, h.conn.id);
    assert.equal(r.ok, true, JSON.stringify(r.error));
    assert.equal(h.op.counts.refresh, 1, '401 뒤 한 번 갱신');
    assert.ok(h.dav.requests.some((q) => q.status === 401));

    h.op.expiresIn = 5; // 만료가 가깝다 → 다음 요청 전에 미리 갱신
    const tok = oauthTokens(h.db, h.store, h.row());
    await tok.renew(await tok.get());
    const n = h.op.counts.refresh;
    await tok.get();
    assert.equal(h.op.counts.refresh, n + 1, '만료 직전이면 쓰기 전에 갱신');

    h.op.expiresIn = 3600;
    h.op.refreshDelayMs = 50;
    resetOAuthState();
    const m = h.op.counts.refresh;
    const all = await Promise.all(Array.from({ length: 6 }, () => oauthTokens(h.db, h.store, h.row()).get()));
    assert.equal(new Set(all).size, 1);
    assert.equal(h.op.counts.refresh, m + 1, '동시에 여러 요청 → 갱신은 한 번');
    // 같은 낡은 토큰으로 동시에 renew를 불러도 한 번.
    const stale = all[0]!;
    await Promise.all([tok.renew(stale), tok.renew(stale), tok.renew(stale)]);
    assert.equal(h.op.counts.refresh, m + 2);
    // 동시 동기화 두 개(같은 계정)도 갱신은 한 번.
    h.op.expireAccess();
    resetOAuthState();
    const k = h.op.counts.refresh;
    await Promise.all([testCalendarConnection(h.db, h.store, h.conn.id), testCalendarConnection(h.db, h.store, h.conn.id)]);
    assert.equal(h.op.counts.refresh, k + 1);
  } finally {
    await h.done();
  }
});

test('갱신 거절(폐기 · 만료) → 로그인 필요 + 확인함 한 번. 일시적 실패(네트워크 · 5xx)는 로그인 필요가 아니다', async () => {
  const h = await setup();
  try {
    await loginVia(h);
    // 일시적: 공급자 503 (접근 토큰이 만료돼 갱신이 필요하다)
    resetOAuthState();
    h.op.expireAccess();
    h.op.failNext = { status: 503, times: 1 };
    const t1 = await syncConnection(h.db, h.store, h.conn.id);
    assert.equal(t1.ok, false);
    assert.equal(t1.error!.kind, 'transient');
    assert.equal(h.row().status, 'ok');
    // 일시적: 공급자에 닿지 못함
    setOAuthEndpointsForTest('google', { authorize: 'http://127.0.0.1:1/a', token: 'http://127.0.0.1:1/token', revoke: 'http://127.0.0.1:1/r' });
    const t2 = await syncConnection(h.db, h.store, h.conn.id);
    assert.equal(t2.error!.kind, 'transient');
    assert.equal(h.row().status, 'ok');
    assert.equal(listInbox(h.db).filter((i: Row) => i.kind === 'calendar_login').length, 0);
    setOAuthEndpointsForTest('google', h.op.endpoints());

    // 거절: 사용자가 접근을 취소함
    h.op.revokeAll();
    resetOAuthState();
    const a = await syncConnection(h.db, h.store, h.conn.id);
    assert.equal(a.error!.kind, 'auth');
    assert.equal(h.row().status, 'login_required');
    const b = await syncConnection(h.db, h.store, h.conn.id);
    assert.equal(b.error!.kind, 'auth');
    const inbox = listInbox(h.db).filter((i: Row) => i.kind === 'calendar_login');
    assert.equal(inbox.length, 1, '확인함에는 한 번만');
    assert.match(inbox[0]!.body, /iris connect login/, 'OAuth 계정은 다시 로그인하라고 안내');

    // 다시 로그인하면 정상으로 돌아오고 동기화가 된다.
    await loginVia(h);
    assert.equal(h.row().status, 'ok');
    const c = await syncConnection(h.db, h.store, h.conn.id);
    assert.equal(c.ok, true, JSON.stringify(c.error));
  } finally {
    await h.done();
  }
});

test('로그인한 계정의 주소가 연결 계정의 아이디와 다르면 확인을 받는다(받아들이면 저장, 거절하면 버리고 폐기 요청)', async () => {
  const h = await setup({ email: 'someone.else@example.invalid' });
  try {
    const v = await loginVia(h);
    assert.equal(v.status, 'confirm');
    assert.equal(v.account_email, 'someone.else@example.invalid');
    assert.equal(v.expected_email, EMAIL);
    assert.equal(h.store.has(h.conn.id), false, '확인 전에는 저장하지 않는다');
    const no = await confirmLogin(v.id, false);
    assert.equal(no.status, 'cancelled');
    assert.equal(h.store.has(h.conn.id), false);
    assert.equal(h.op.counts.revoke, 1, '버린 토큰은 공급자에 폐기 요청');

    const v2 = await loginVia(h);
    assert.equal(v2.status, 'confirm');
    const yes = await confirmLogin(v2.id, true);
    assert.equal(yes.status, 'done');
    assert.equal(h.store.get(h.conn.id), h.op.lastRefresh);
    // 받아들이면 연결 계정의 아이디를 로그인한 계정으로 바꾼다 — CalDAV 주체 경로 · IMAP · SMTP의 XOAUTH2 user가 토큰의 계정과 맞아야 한다.
    assert.equal(getConnection(h.db, h.store, h.conn.id).username, 'someone.else@example.invalid');
    // 실제 Google 주소였다면 CalDAV 주체 경로도 새 아이디로 바뀐다.
    assert.match(caldavBaseUrl({ ...h.row(), caldav_host: 'apidata.googleusercontent.com', caldav_port: 443, caldav_security: 'tls' }), /someone\.else%40example\.invalid/);
    assert.ok(listEvents(h.db).some((e) => e.type === 'connect.oauth_login' && e.message.includes('someone.else@example.invalid')), '아이디를 바꾼 것을 기록에 남긴다');
    const sync = await syncConnection(h.db, h.store, h.conn.id);
    assert.equal(sync.ok, true, JSON.stringify(sync.error));
  } finally {
    await h.done();
  }
  // 아이디가 비어 있으면 로그인한 주소로 채운다.
  const h2 = await setup({ username: null });
  try {
    const v = await loginVia(h2);
    assert.equal(v.status, 'done');
    assert.equal(getConnection(h2.db, h2.store, h2.conn.id).username, EMAIL);
  } finally {
    await h2.done();
  }
});

test('교환 중에 로그아웃하거나 새 로그인을 시작하면, 늦게 끝난 이전 교환은 토큰을 저장하지 않고 상태를 바꾸지 않는다(받은 토큰은 폐기 요청)', async () => {
  const h = await setup();
  try {
    // ① 교환 중 로그아웃
    h.op.exchangeDelayMs = 200;
    const v = await startLogin(h.db, h.store, h.conn.id, 'test');
    const back = await h.op.authorize(v.auth_url);
    const pasted = pasteLogin(v.id, back).catch((e) => e);
    while (loginStatus(v.id).status !== 'exchanging') await new Promise((r) => setTimeout(r, 5));
    await logoutConnection(h.db, h.store, h.conn.id, 'test');
    const r1 = await pasted;
    assert.ok(r1 instanceof Error, '늦게 끝난 교환은 실패로 돌려준다');
    assert.notEqual(loginStatus(v.id).status, 'done');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(h.store.has(h.conn.id), false, '로그아웃 뒤에는 토큰을 저장하지 않는다');
    assert.equal(h.row().status, 'login_required');
    assert.ok(h.op.revoked.includes(h.op.lastRefresh!), '버린 토큰은 공급자에 폐기 요청');
    assert.equal((await syncConnection(h.db, h.store, h.conn.id)).error!.kind, 'auth', '메모리의 접근 토큰도 쓰지 않는다');

    // ② 교환 중 새 로그인 시작 → 이전 교환은 버리고, 새 로그인은 그대로 기다린다.
    const a = await startLogin(h.db, h.store, h.conn.id, 'test');
    const backA = await h.op.authorize(a.auth_url);
    const pastedA = pasteLogin(a.id, backA).catch((e) => e);
    while (loginStatus(a.id).status !== 'exchanging') await new Promise((r) => setTimeout(r, 5));
    const b = await startLogin(h.db, h.store, h.conn.id, 'test');
    assert.ok((await pastedA) instanceof Error);
    assert.equal(loginStatus(a.id).status, 'cancelled');
    assert.equal(loginStatus(b.id).status, 'waiting', '새 로그인은 이전 교환에 흔들리지 않는다');
    assert.equal(h.store.has(h.conn.id), false);
    assert.equal(h.row().status, 'login_required');
    h.op.exchangeDelayMs = 0;
    const done = await pasteLogin(b.id, await h.op.authorize(b.auth_url));
    assert.equal(done.status, 'done');
    assert.equal(h.store.get(h.conn.id), h.op.lastRefresh);

    // ③ 갱신 중 로그아웃 → 늦게 온 갱신 결과(회전된 갱신 토큰 · 접근 토큰)를 저장하지 않는다.
    h.op.rotateRefresh = true;
    h.op.refreshDelayMs = 200;
    const tokens = oauthTokens(h.db, h.store, h.row());
    const stale = await tokens.get();
    const renewing = tokens.renew(stale).catch((e) => e);
    await new Promise((r) => setTimeout(r, 50));
    await logoutConnection(h.db, h.store, h.conn.id, 'test');
    assert.ok((await renewing) instanceof Error, '로그아웃 뒤 끝난 갱신은 쓰지 않는다');
    assert.equal(h.store.has(h.conn.id), false, '회전된 갱신 토큰을 다시 넣지 않는다');
    h.op.refreshDelayMs = 0;
    await assert.rejects(oauthTokens(h.db, h.store, h.row()).get(), /로그인/);
  } finally {
    await h.done();
  }
});

test('로그아웃의 폐기 요청을 기다리는 사이 새 로그인이 끝나도, 그 로그아웃이 새 갱신 토큰을 지우거나 상태를 되돌리지 않는다', async () => {
  const h = await setup();
  try {
    await loginVia(h);
    const oldRt = h.store.get(h.conn.id)!;
    h.op.revokeDelayMs = 300;
    const out = logoutConnection(h.db, h.store, h.conn.id, 'test');
    // 로그아웃은 폐기 요청을 기다리기 전에 지우고 상태를 바꾼다.
    assert.equal(h.store.has(h.conn.id), false);
    assert.equal(h.row().status, 'login_required');
    const v = await startLogin(h.db, h.store, h.conn.id, 'test');
    const done = await pasteLogin(v.id, await h.op.authorize(v.auth_url));
    assert.equal(done.status, 'done');
    const newRt = h.store.get(h.conn.id)!;
    assert.notEqual(newRt, oldRt);
    const r = await out;
    assert.equal(r.status, 'login_required');
    assert.ok(h.op.revoked.includes(oldRt), '예전 갱신 토큰은 폐기 요청');
    assert.equal(h.store.get(h.conn.id), newRt, '새 갱신 토큰은 그대로');
    assert.equal(h.row().status, 'ok', '새 로그인의 정상 상태는 그대로');
  } finally {
    h.op.revokeDelayMs = 0;
    await h.done();
  }
});

test('로그인 중에 로그인 방식을 앱 비밀번호로 바꾸거나 계정을 지우면, 늦게 끝난 로그인은 토큰을 저장하지 않는다(앱 비밀번호를 덮지 않는다)', async () => {
  const h = await setup({ mail: true });
  try {
    // ① 교환 중에 바꿈
    h.op.exchangeDelayMs = 200;
    const v = await startLogin(h.db, h.store, h.conn.id, 'test');
    const pasted = pasteLogin(v.id, await h.op.authorize(v.auth_url)).catch((e) => e);
    while (loginStatus(v.id).status !== 'exchanging') await new Promise((r) => setTimeout(r, 5));
    updateConnection(h.db, h.store, h.conn.id, { auth: 'app_password', calendar: false }, 'test');
    assert.equal(loginStatus(v.id).status, 'cancelled', '방식을 바꾸면 진행 중인 로그인은 그만둔다');
    setConnectionSecret(h.db, h.store, h.conn.id, 'fake-app-password-1', 'test');
    assert.ok((await pasted) instanceof Error);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(h.store.get(h.conn.id), 'fake-app-password-1', '앱 비밀번호를 갱신 토큰으로 덮지 않는다');
    assert.equal(h.row().auth, 'app_password');
    assert.ok(h.op.revoked.includes(h.op.lastRefresh!), '받은 토큰은 공급자에 폐기 요청');
    h.op.exchangeDelayMs = 0;

    // ② 계정 확인(confirm) 대기 중에 바꿈 → 받아들여도 저장하지 않는다.
    updateConnection(h.db, h.store, h.conn.id, { auth: 'oauth', username: 'other.owner@example.invalid' }, 'test');
    const c = await startLogin(h.db, h.store, h.conn.id, 'test');
    const waiting = await pasteLogin(c.id, await h.op.authorize(c.auth_url));
    assert.equal(waiting.status, 'confirm');
    const held = h.op.lastRefresh!;
    updateConnection(h.db, h.store, h.conn.id, { auth: 'app_password', calendar: false }, 'test');
    setConnectionSecret(h.db, h.store, h.conn.id, 'fake-app-password-2', 'test');
    await assert.rejects(confirmLogin(c.id, true), /확인할 로그인이 아닙니다|OAuth가 아니게/);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(h.store.get(h.conn.id), 'fake-app-password-2');
    assert.equal(h.row().username, 'other.owner@example.invalid', '아이디도 바꾸지 않는다');
    assert.ok(h.op.revoked.includes(held), '들고 있던 토큰은 폐기 요청');

    // ③ 교환 중에 계정을 지움
    updateConnection(h.db, h.store, h.conn.id, { auth: 'oauth', username: EMAIL }, 'test');
    h.op.exchangeDelayMs = 200;
    const d = await startLogin(h.db, h.store, h.conn.id, 'test');
    const pd = pasteLogin(d.id, await h.op.authorize(d.auth_url)).catch((e) => e);
    while (loginStatus(d.id).status !== 'exchanging') await new Promise((r) => setTimeout(r, 5));
    removeConnection(h.db, h.store, h.conn.id, 'test');
    assert.ok((await pd) instanceof Error);
    assert.equal(h.store.has(h.conn.id), false, '지운 계정의 자리에 토큰을 넣지 않는다');
  } finally {
    h.op.exchangeDelayMs = 0;
    await h.done();
  }
});

test('토큰 서버의 error_description(코드 · 토큰 · secret이 들어 있을 수 있다)을 오류 · 로그인 상태 · 동기화 오류 · 확인함에 옮기지 않는다', async () => {
  const h = await setup();
  try {
    // 교환 거절(PKCE 실패): 가짜 서버는 error_description에 verifier · code를 되돌려 준다.
    const v = await startLogin(h.db, h.store, h.conn.id, 'test');
    const injected = new URL(await h.op.authorize(v.auth_url, { challenge: 'A'.repeat(43) }));
    const failed = await pasteLogin(v.id, injected.href).catch((e) => e);
    const verifier = h.op.tokenRequests.at(-1)!.get('code_verifier')!;
    const code = injected.searchParams.get('code')!;
    for (const s of [verifier, code, 'Invalid code verifier']) {
      assert.equal(String(failed.message).includes(s), false, `오류에 없음: ${s.slice(0, 12)}`);
      assert.equal(JSON.stringify(loginStatus(v.id)).includes(s), false);
    }
    assert.match(String(failed.message), /invalid_grant/, '오류 코드(정해진 낱말)만 보인다');

    // 갱신 거절: error_description에 갱신 토큰 · secret이 들어 있다.
    await loginVia(h);
    const rt = h.store.get(h.conn.id)!;
    h.op.revokeAll();
    resetOAuthState();
    const r = await syncConnection(h.db, h.store, h.conn.id);
    assert.equal(r.error!.kind, 'auth');
    // 잘못된 클라이언트(invalid_client): 다른 secret을 넣고 갱신.
    setOAuthClient(h.db, h.store, 'google', { client_id: CLIENT_ID, client_secret: 'FAKE-wrong-secret-Q9' }, 'test');
    h.store.set(h.conn.id, rt);
    const r2 = await syncConnection(h.db, h.store, h.conn.id);
    assert.equal(r2.ok, false);
    const all = JSON.stringify([r, r2, listInbox(h.db), listEvents(h.db), h.row()]);
    for (const s of [rt, CLIENT_SECRET, 'FAKE-wrong-secret-Q9', 'expired or revoked', 'was not found']) {
      assert.equal(all.includes(s), false, `동기화 오류 · 확인함 · 이벤트 · 계정에 없음: ${s.slice(0, 12)}`);
      assert.deepEqual(filesContaining(h.dir, s), [], `파일에 없음: ${s.slice(0, 12)}`);
    }
  } finally {
    await h.done();
  }
});

test('갱신 토큰이 보관소 한도보다 길면 분명히 실패한다(잘라 넣지 않는다)', async () => {
  const h = await setup();
  try {
    h.op.refreshTokenLength = MAX_SECRET_BYTES + 200;
    const v = await loginVia(h, 'paste').catch((e) => e);
    assert.match(String(v.message ?? v.error), /한도|길/);
    assert.equal(h.store.has(h.conn.id), false);
    assert.equal(h.op.counts.revoke, 1, '저장하지 못한 토큰은 폐기 요청');
  } finally {
    await h.done();
  }
});

test('갱신 응답의 새(회전된) 갱신 토큰이 보관소 한도보다 길면 분명히 실패한다: 받은 접근 토큰을 쓰지 않고, 로그인 필요 + 확인함 한 번에 까닭을 알린다', async () => {
  const h = await setup();
  try {
    await loginVia(h);
    h.op.rotateRefresh = true;
    h.op.refreshTokenLength = MAX_SECRET_BYTES + 200;
    resetOAuthState();
    h.op.expireAccess();
    const issuedBefore = h.op.lastAccess;
    h.dav.requests.length = 0;
    const r = await syncConnection(h.db, h.store, h.conn.id);
    assert.equal(r.ok, false, '조용히 넘어가지 않는다');
    assert.equal(r.error!.kind, 'auth');
    assert.match(r.error!.message, /한도/);
    assert.equal(h.op.counts.refresh, 1);
    assert.notEqual(h.op.lastAccess, issuedBefore);
    const tok = oauthTokens(h.db, h.store, h.row());
    assert.ok(h.dav.requests.every((q) => q.auth !== 'ok'), '그 갱신에서 받은 접근 토큰을 쓰지 않는다');
    assert.equal(h.store.has(h.conn.id), false, '예전 갱신 토큰을 남겨 두지 않는다(공급자가 이미 무효로 했을 수 있다)');
    assert.equal(h.row().status, 'login_required');
    const inbox = listInbox(h.db).filter((i: Row) => i.kind === 'calendar_login');
    assert.equal(inbox.length, 1);
    assert.match(inbox[0]!.body, /한도/, '확인함에 까닭');
    assert.ok(!inbox[0]!.body.includes(h.op.lastRefresh!), '토큰 값은 넣지 않는다');
    for (let i = 0; i < 100 && !h.op.revoked.includes(h.op.lastRefresh!); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(h.op.revoked.includes(h.op.lastRefresh!), '저장하지 못한 새 갱신 토큰은 폐기 요청');
    await assert.rejects(tok.get(), (e: Error) => /로그인/.test(e.message));
    const again = await syncConnection(h.db, h.store, h.conn.id);
    assert.equal(again.error!.kind, 'auth');
    assert.equal(listInbox(h.db).filter((i: Row) => i.kind === 'calendar_login').length, 1, '확인함에는 한 번만');
  } finally {
    await h.done();
  }
});

test('로그아웃: 공급자에 폐기 요청 + 보관소에서 지움 → 로그인 필요. OAuth 계정에는 비밀값을 손으로 넣지 않는다', async () => {
  const h = await setup();
  try {
    await loginVia(h);
    const rt = h.store.get(h.conn.id);
    const out = await logoutConnection(h.db, h.store, h.conn.id, 'test');
    assert.equal(out.revoked, true);
    assert.deepEqual(h.op.revoked, [rt]);
    assert.equal(h.store.has(h.conn.id), false);
    assert.equal(h.row().status, 'login_required');
    const r = await syncConnection(h.db, h.store, h.conn.id);
    assert.equal(r.error!.kind, 'auth');
    assert.throws(() => setConnectionSecret(h.db, h.store, h.conn.id, 'some-token-value', 'test'), /login/);
    // 공급자에 닿지 못해도 보관소에서는 지운다.
    await loginVia(h);
    setOAuthEndpointsForTest('google', { authorize: 'http://127.0.0.1:1/a', token: 'http://127.0.0.1:1/t', revoke: 'http://127.0.0.1:1/r' });
    const out2 = await logoutConnection(h.db, h.store, h.conn.id, 'test');
    assert.equal(out2.revoked, false);
    assert.equal(h.store.has(h.conn.id), false);
  } finally {
    await h.done();
  }
});

test('비밀이 남지 않는다: 코드 · 토큰 · secret · PKCE 값이 DB · 파일 · 이벤트 · 로그인 상태에 없다', async () => {
  const h = await setup();
  try {
    const v = await startLogin(h.db, h.store, h.conn.id, 'test');
    const back = new URL(await h.op.authorize(v.auth_url));
    const done = await pasteLogin(v.id, back.href);
    await syncConnection(h.db, h.store, h.conn.id);
    const verifier = h.op.tokenRequests.find((p) => p.get('grant_type') === 'authorization_code')!.get('code_verifier')!;
    const secrets = [back.searchParams.get('code')!, h.op.lastRefresh!, h.op.lastAccess!, CLIENT_SECRET, verifier];
    for (const s of secrets) {
      assert.deepEqual(filesContaining(h.dir, s), [], `파일에 없음: ${s.slice(0, 8)}…`);
      assert.equal(listEvents(h.db).some((e) => e.message.includes(s) || JSON.stringify(e.data).includes(s)), false);
      assert.equal(JSON.stringify(done).includes(s), false);
      assert.equal(JSON.stringify(loginStatus(v.id)).includes(s), false);
    }
  } finally {
    await h.done();
  }
});

test('XOAUTH2: SMTP 보내기 · IMAP 접속이 접근 토큰으로 된다. 서버가 토큰을 거절하면 한 번 갱신해 다시', async () => {
  const h = await setup({ mail: true });
  const smtp = new FakeSmtpServer({ user: EMAIL, password: 'unused' });
  smtp.xoauth2 = (u, t) => u === EMAIL && h.op.accessTokens.has(t);
  await smtp.listen();
  const imap = new WireImapServer(EMAIL, 'unused-pass');
  imap.xoauth2 = (u, t) => u === EMAIL && h.op.accessTokens.has(t);
  await imap.start();
  try {
    h.db.run('UPDATE connections SET smtp_port = ?, imap_port = ? WHERE id = ?', smtp.port, imap.port, h.conn.id);
    const v = await loginVia(h);
    assert.ok(new URL(v.auth_url).searchParams.get('scope')!.split(' ').includes(GOOGLE_SCOPES.mail), '메일을 켰으면 메일 범위까지');
    const mail = { from: { address: EMAIL }, to: [{ address: 'to@example.invalid' }], cc: [], bcc: [], subject: '시험', text: '본문', messageId: '<oauth-1@example.invalid>' };
    const sent = await smtpSender.send(h.db, h.row(), h.store.get(h.conn.id), mail, h.store);
    assert.deepEqual(sent.accepted, ['to@example.invalid']);
    assert.equal(smtp.messages.length, 1);
    assert.ok(smtp.log.includes('AUTH XOAUTH2'));

    const t = await testMailConnection(h.db, h.store, h.conn.id);
    assert.equal(t.ok, true, JSON.stringify(t.error));
    assert.ok(imap.commands.includes('AUTHENTICATE ***'));

    // 토큰 만료 → 서버 거절 → 한 번 갱신해 다시
    h.op.expireAccess();
    const n = h.op.counts.refresh;
    const sent2 = await smtpSender.send(h.db, h.row(), h.store.get(h.conn.id), { ...mail, messageId: '<oauth-2@example.invalid>' }, h.store);
    assert.deepEqual(sent2.accepted, ['to@example.invalid']);
    assert.equal(h.op.counts.refresh, n + 1);
    h.op.expireAccess();
    const t2 = await testMailConnection(h.db, h.store, h.conn.id);
    assert.equal(t2.ok, true, JSON.stringify(t2.error));
    assert.equal(h.op.counts.refresh, n + 2);

    // 갱신이 거절되면 로그인 실패(auth)로
    h.op.revokeAll();
    resetOAuthState();
    const err = await smtpSender.send(h.db, h.row(), h.store.get(h.conn.id), { ...mail, messageId: '<oauth-3@example.invalid>' }, h.store).catch((e) => e);
    assert.equal(err.kind, 'auth');
    const t3 = await testMailConnection(h.db, h.store, h.conn.id);
    assert.equal(t3.error?.kind, 'auth');
    // 공급자가 잠시 안 되면 일시적
    h.op.failNext = { status: 503, times: 5 };
    const err2 = await smtpSender.send(h.db, h.row(), h.store.get(h.conn.id), { ...mail, messageId: '<oauth-4@example.invalid>' }, h.store).catch((e) => e);
    assert.equal(err2.kind, 'transient');
  } finally {
    await smtp.close();
    await imap.stop();
    await h.done();
  }
});

test('API: 클라이언트 설정 · 로그인 시작 · 상태 · 붙여넣기 · 로그아웃. 응답에 코드 · 토큰 · secret · PKCE 값이 없다', async () => {
  const h = await setup();
  clearOAuthClient(h.db, h.store, 'google', 'test');
  const app = createApp(h.db, { port: 0, webDir: join(h.dir, 'no-web'), secrets: h.store });
  const { port } = await app.listen();
  const bodies: string[] = [];
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text();
    if (!(method === 'PUT' && path.startsWith('/api/oauth-clients'))) bodies.push(text);
    return { status: res.status, json: JSON.parse(text) };
  };
  try {
    const put = await call('PUT', '/api/oauth-clients/google', { client_id: CLIENT_ID, client_secret: CLIENT_SECRET });
    assert.equal(put.status, 200);
    assert.equal(JSON.stringify(put.json).includes(CLIENT_SECRET), false);
    const g = await call('GET', '/api/oauth-clients');
    assert.deepEqual(g.json.map((c: Row) => [c.provider, c.client_id, c.has_secret]), [['google', CLIENT_ID, true]]);
    assert.ok(g.json[0].steps.length > 0, '준비 절차를 짧게 보여 준다');

    const st = await call('POST', `/api/connections/${h.conn.id}/oauth/login`, {});
    assert.equal(st.status, 200);
    assert.equal(st.json.status, 'waiting');
    const back = new URL(await h.op.authorize(st.json.auth_url));
    const pasted = await call('POST', `/api/oauth-logins/${st.json.id}/paste`, { url: back.href });
    assert.equal(pasted.json.status, 'done', JSON.stringify(pasted.json));
    const s2 = await call('GET', `/api/oauth-logins/${st.json.id}`);
    assert.equal(s2.json.status, 'done');
    const conn = await call('GET', `/api/connections/${h.conn.id}`);
    assert.equal(conn.json.status, 'ok');
    assert.equal(conn.json.has_secret, true);
    const t = await call('POST', `/api/connections/${h.conn.id}/test`, {});
    assert.equal(t.json.ok, true, JSON.stringify(t.json));
    const verifier = h.op.tokenRequests.find((p) => p.get('grant_type') === 'authorization_code')!.get('code_verifier')!;
    const secrets = [back.searchParams.get('code')!, h.op.lastRefresh!, h.op.lastAccess!, CLIENT_SECRET, verifier];
    const out = await call('POST', `/api/connections/${h.conn.id}/oauth/logout`, {});
    assert.equal(out.json.revoked, true);
    assert.equal((await call('GET', `/api/connections/${h.conn.id}`)).json.status, 'login_required');
    for (const s of secrets) assert.equal(bodies.some((b) => b.includes(s)), false, `API 응답에 없음: ${s.slice(0, 8)}…`);
    assert.equal((await call('GET', '/api/oauth-logins/ol_nope')).status, 404);
    assert.equal((await call('DELETE', '/api/oauth-clients/google')).status, 200);
    assert.equal((await call('GET', '/api/oauth-clients')).json[0].has_secret, false);
  } finally {
    await app.close();
    await h.done();
  }
});

/** CLI를 띄우고 표준 입력 · 출력을 주고받는다. */
function cli(dir: string, secretsFile: string, oauthBase: string, args: string[]) {
  const bin = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', bin, ...args, '--home', dir], { env: { ...process.env, NO_COLOR: '1', IRIS_TEST: '1', IRIS_SECRETS_FILE: secretsFile, IRIS_TEST_OAUTH_BASE: oauthBase }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const exit = new Promise<number>((res) => child.on('close', (c) => res(c ?? -1)));
  return {
    child, exit,
    get out() { return out; },
    async until(re: RegExp, ms = 15_000): Promise<RegExpMatchArray> {
      const end = Date.now() + ms;
      for (;;) {
        const m = out.match(re);
        if (m) return m;
        if (Date.now() > end) throw new Error(`출력을 기다리다 시간 초과: ${re}\n${out}`);
        await new Promise((r) => setTimeout(r, 20));
      }
    },
  };
}

test('CLI: oauth-client(가려 입력 · --show · --clear) · login(붙여넣기 / 루프백) · test · logout. 출력에 비밀이 없다', async () => {
  const h = await setup();
  const secretsFile = join(tmp('oauth-secrets'), 'secrets.json');
  const run = async (args: string[], input?: string) => {
    const c = cli(h.dir, secretsFile, h.op.base, args);
    if (input !== undefined) c.child.stdin.end(input);
    const code = await c.exit;
    return { code, out: c.out };
  };
  const outs: string[] = [];
  try {
    // 비밀값을 인자로 받지 않는다.
    assert.equal((await run(['connect', 'oauth-client', 'google', '--client-id', CLIENT_ID, '--client-secret', CLIENT_SECRET])).code, 1);
    const set = await run(['connect', 'oauth-client', 'google', '--client-id', CLIENT_ID], `${CLIENT_SECRET}\n`);
    outs.push(set.out);
    assert.equal(set.code, 0, set.out);
    assert.match(set.out, /Personal|데스크톱/, '준비 절차를 짧게 안내');
    const show = await run(['connect', 'oauth-client', 'google', '--show']);
    outs.push(show.out);
    assert.match(show.out, new RegExp(CLIENT_ID.replace(/\./g, '\\.')));
    assert.match(show.out, /있음/);

    // 붙여넣기 길
    const c = cli(h.dir, secretsFile, h.op.base, ['connect', 'login', '구글']);
    const m = await c.until(/(http:\/\/127\.0\.0\.1:\d+\/authorize\?\S+)/);
    await c.until(/붙여/);
    const back = await h.op.authorize(m[1]!);
    c.child.stdin.write(`${back}\n`);
    assert.equal(await c.exit, 0, c.out);
    outs.push(c.out);
    assert.match(c.out, /로그인했습니다|로그인 완료/);

    // 루프백 길
    const c2 = cli(h.dir, secretsFile, h.op.base, ['connect', 'login', '구글']);
    const m2 = await c2.until(/(http:\/\/127\.0\.0\.1:\d+\/authorize\?\S+)/);
    const back2 = await h.op.authorize(m2[1]!);
    const r = await fetch(back2);
    await r.text();
    assert.equal(await c2.exit, 0, c2.out);
    outs.push(c2.out);

    const t = await run(['connect', 'test', '구글']);
    outs.push(t.out);
    assert.equal(t.code, 0, t.out);
    assert.match(t.out, /접속 성공/);

    const lo = await run(['connect', 'logout', '구글']);
    outs.push(lo.out);
    assert.equal(lo.code, 0, lo.out);
    assert.match(lo.out, /폐기/);
    const secrets = [h.op.lastRefresh!, h.op.lastAccess!, CLIENT_SECRET, new URL(back).searchParams.get('code')!, new URL(back2).searchParams.get('code')!,
      ...h.op.tokenRequests.filter((p) => p.get('grant_type') === 'authorization_code').map((p) => p.get('code_verifier')!)];
    for (const s of secrets) assert.equal(outs.some((o) => o.includes(s)), false, `CLI 출력에 없음: ${s.slice(0, 8)}…`);
    const cl = await run(['connect', 'oauth-client', 'google', '--clear']);
    assert.equal(cl.code, 0, cl.out);
    assert.match((await run(['connect', 'oauth-client', 'google', '--show'])).out, /없음/);
  } finally {
    await h.done();
  }
});

test('다른 프로세스(CLI)의 로그아웃이 이 프로세스의 갱신과 겹쳐도: 늦게 온 갱신 결과를 쓰거나 저장하지 않고, 메모리의 접근 토큰도 버린다', async () => {
  const secretsFile = join(tmp('oauth-xproc'), 'secrets.json');
  const h = await setup({ secretsFile });
  try {
    await loginVia(h);
    const tokens = oauthTokens(h.db, h.store, h.row());
    const cached = await tokens.get();

    // ① 메모리에 들고 있던 접근 토큰: 다른 프로세스가 로그아웃하면 더는 내주지 않는다.
    const lo1 = cli(h.dir, secretsFile, h.op.base, ['connect', 'logout', '구글']);
    assert.equal(await lo1.exit, 0, lo1.out);
    assert.equal(h.store.has(h.conn.id), false);
    await assert.rejects(tokens.get(), /로그인/, '다른 프로세스의 로그아웃 뒤에는 메모리의 접근 토큰을 쓰지 않는다');
    assert.equal(h.op.counts.refresh, 0);
    void cached;

    // ② 갱신 요청이 공급자에서 이미 처리된(회전된 갱신 토큰 · 새 접근 토큰이 나온) 뒤 응답이 오기 전에 다른 프로세스가 로그아웃한다.
    await loginVia(h);
    h.op.rotateRefresh = true;
    let release!: () => void;
    h.op.refreshGate = new Promise<void>((r) => (release = r));
    const t2 = oauthTokens(h.db, h.store, h.row());
    const stale = await t2.get();
    const before = h.op.counts.refresh;
    const renewing = t2.renew(stale).catch((e) => e);
    while (h.op.counts.refresh === before) await new Promise((r) => setTimeout(r, 5));
    const lo2 = cli(h.dir, secretsFile, h.op.base, ['connect', 'logout', '구글']);
    assert.equal(await lo2.exit, 0, lo2.out);
    release();
    const late = await renewing;
    assert.ok(late instanceof Error, '로그아웃 뒤에 도착한 접근 토큰을 쓰지 않는다');
    assert.equal(h.store.has(h.conn.id), false, '회전된 갱신 토큰을 보관소에 다시 넣지 않는다');
    assert.equal(h.row().status, 'login_required');
    h.op.refreshGate = null;
    await assert.rejects(oauthTokens(h.db, h.store, h.row()).get(), /로그인/);
    assert.equal((await syncConnection(h.db, h.store, h.conn.id)).error!.kind, 'auth');

    // ③ 다른 프로세스에서 다시 로그인했다면: 이 프로세스의 늦은 갱신이 새 갱신 토큰을 덮지 않는다.
    await loginVia(h);
    h.op.refreshGate = new Promise<void>((r) => (release = r));
    const t3 = oauthTokens(h.db, h.store, h.row());
    const stale3 = await t3.get();
    const b3 = h.op.counts.refresh;
    const renewing3 = t3.renew(stale3).catch((e) => e);
    while (h.op.counts.refresh === b3) await new Promise((r) => setTimeout(r, 5));
    const lo3 = cli(h.dir, secretsFile, h.op.base, ['connect', 'logout', '구글']);
    assert.equal(await lo3.exit, 0, lo3.out);
    const c = cli(h.dir, secretsFile, h.op.base, ['connect', 'login', '구글']);
    const m = await c.until(/(http:\/\/127\.0\.0\.1:\d+\/authorize\?\S+)/);
    await (await fetch(await h.op.authorize(m[1]!))).text();
    assert.equal(await c.exit, 0, c.out);
    const newRt = h.store.get(h.conn.id)!;
    assert.ok(newRt);
    release();
    assert.ok((await renewing3) instanceof Error);
    assert.equal(h.store.get(h.conn.id), newRt, '다른 프로세스가 새로 넣은 갱신 토큰은 그대로');
    assert.equal(h.op.revoked.includes(newRt), false, '새 로그인의 토큰을 폐기 요청하지 않는다');
    h.op.refreshGate = null;
    assert.equal(h.row().status, 'ok');
  } finally {
    h.op.refreshGate = null;
    await h.done();
  }
});

/** 다른 Iris 프로세스 흉내(worker_threads): 모듈 상태가 따로이고 같은 DB 파일 · 같은 파일 보관소를 다른 연결로 연다. */
function otherProcess(dir: string, secretsFile: string, endpoints: { authorize: string; token: string; revoke: string }) {
  const w = new Worker(new URL('./oauth-worker.ts', import.meta.url), { workerData: { dir, secretsFile, endpoints }, env: { ...process.env, IRIS_TEST: '1' } });
  let seq = 0;
  const waiting = new Map<number, (r: { ok: boolean; value?: any; error?: string }) => void>();
  w.on('message', (m: { id: number; ok: boolean; value?: unknown; error?: string }) => waiting.get(m.id)?.(m));
  const call = (msg: Record<string, unknown>) => new Promise<{ ok: boolean; value?: any; error?: string }>((res) => {
    const id = ++seq;
    waiting.set(id, res);
    w.postMessage({ ...msg, id });
  });
  return { call, stop: () => w.terminate() };
}

test('다른 프로세스: 로그아웃이 세대를 올린 뒤 · 보관소를 지우기 전에 시작한 갱신도 이전 갱신 토큰으로 접근 토큰을 받지 않는다', async () => {
  const secretsFile = join(tmp('oauth-xproc2'), 'secrets.json');
  const h = await setup({ secretsFile });
  const other = otherProcess(h.dir, secretsFile, h.op.endpoints());
  try {
    await loginVia(h);
    const rt = h.store.get(h.conn.id)!;
    const signal = new Int32Array(new SharedArrayBuffer(4));
    const box: { pending?: Promise<{ ok: boolean; value?: any; error?: string }> } = {};
    // 로그아웃의 한가운데(세대를 올렸고 아직 보관소를 지우지 않음)에서 다른 프로세스가 갱신을 시작한다.
    oauthTestHooks.logoutCritical = () => {
      box.pending = other.call({ op: 'refresh', connId: h.conn.id, signal });
      Atomics.wait(signal, 0, 0, 5000); // 다른 프로세스가 갱신을 막 시작했다
      Atomics.wait(signal, 0, 1, 300); // 그 갱신이 보관소 · 세대를 읽을 틈을 준다
    };
    const before = h.op.counts.refresh;
    await logoutConnection(h.db, h.store, h.conn.id, 'test');
    oauthTestHooks.logoutCritical = undefined;
    assert.ok(box.pending, '다른 프로세스가 갱신을 시작했다');
    const r = await box.pending;
    assert.equal(r.ok, false, `로그아웃 뒤에는 접근 토큰을 받지 않는다: ${JSON.stringify(r)}`);
    assert.match(r.error!, /로그인/);
    assert.equal(h.op.counts.refresh, before, '이전 갱신 토큰으로 공급자에 갱신을 보내지 않는다');
    assert.equal(h.store.has(h.conn.id), false);
    assert.ok(h.op.revoked.includes(rt));
    assert.equal(h.row().status, 'login_required');
  } finally {
    oauthTestHooks.logoutCritical = undefined;
    await other.stop();
    await h.done();
  }
});

test('다른 프로세스: 그 프로세스에서 코드를 교환하는 사이 이 프로세스가 로그아웃하면, 늦게 받은 토큰을 저장하지 않는다(다시 로그인 상태가 되지 않는다)', async () => {
  const secretsFile = join(tmp('oauth-xproc3'), 'secrets.json');
  const h = await setup({ secretsFile });
  const other = otherProcess(h.dir, secretsFile, h.op.endpoints());
  try {
    const s = await other.call({ op: 'start', connId: h.conn.id });
    assert.equal(s.ok, true, s.error);
    const back = await h.op.authorize(s.value.auth_url);
    h.op.exchangeDelayMs = 300;
    const before = h.op.counts.exchange;
    const pasted = other.call({ op: 'paste', loginId: s.value.id, text: back });
    while (h.op.counts.exchange === before) await new Promise((r) => setTimeout(r, 5));
    await logoutConnection(h.db, h.store, h.conn.id, 'test');
    const r = await pasted;
    assert.equal(r.ok, false, `로그아웃 뒤에 끝난 교환은 실패: ${JSON.stringify(r)}`);
    assert.equal(h.store.has(h.conn.id), false, '늦게 받은 갱신 토큰을 넣지 않는다');
    assert.equal(h.row().status, 'login_required');
    for (let i = 0; i < 200 && !h.op.revoked.includes(h.op.lastRefresh!); i++) await new Promise((res) => setTimeout(res, 10));
    assert.ok(h.op.revoked.includes(h.op.lastRefresh!), '버린 토큰은 폐기 요청');

    // 로그아웃 뒤 새로 시작한 로그인(다른 프로세스)은 그대로 된다.
    h.op.exchangeDelayMs = 0;
    const s2 = await other.call({ op: 'start', connId: h.conn.id });
    const r2 = await other.call({ op: 'paste', loginId: s2.value.id, text: await h.op.authorize(s2.value.auth_url) });
    assert.equal(r2.ok, true, r2.error);
    assert.equal(h.store.get(h.conn.id), h.op.lastRefresh);
    assert.equal(h.row().status, 'ok');
  } finally {
    h.op.exchangeDelayMs = 0;
    await other.stop();
    await h.done();
  }
});

test('제한 시간이 코드 교환 중에 지나면: 늦게 받은 토큰을 저장하지 않고(폐기 요청), 상태는 "제한 시간 지남", 기다리는 쪽도 깨어난다', async () => {
  const h = await setup();
  try {
    h.op.exchangeDelayMs = 400;
    const v = await startLogin(h.db, h.store, h.conn.id, 'test', { timeoutMs: 150 });
    const back = await h.op.authorize(v.auth_url);
    const waiting = waitLogin(v.id);
    const pasted = pasteLogin(v.id, back).catch((e) => e);
    while (loginStatus(v.id).status === 'waiting') await new Promise((r) => setTimeout(r, 5));
    const w = await Promise.race([waiting, new Promise<null>((r) => setTimeout(() => r(null), 1000))]);
    assert.ok(w, '교환 중에도 제한 시간이 지나면 기다리는 쪽이 깨어난다');
    assert.equal(w!.status, 'expired');
    const r = await pasted;
    assert.ok(r instanceof Error, '제한 시간 뒤에 끝난 교환은 실패');
    assert.equal(loginStatus(v.id).status, 'expired');
    assert.equal(h.store.has(h.conn.id), false, '기한이 지난 로그인의 토큰은 저장하지 않는다');
    assert.notEqual(h.row().status, 'ok');
    for (let i = 0; i < 200 && !h.op.revoked.includes(h.op.lastRefresh!); i++) await new Promise((res) => setTimeout(res, 10));
    assert.ok(h.op.revoked.includes(h.op.lastRefresh!), '버린 토큰은 폐기 요청');

    // 계정 확인을 기다리는 동안 제한 시간이 지나도 끝난다(무기한 기다리지 않는다).
    h.op.exchangeDelayMs = 0;
    updateConnection(h.db, h.store, h.conn.id, { username: 'someone.else@example.invalid' }, 'test');
    const c = await startLogin(h.db, h.store, h.conn.id, 'test', { timeoutMs: 200 });
    const cv = await pasteLogin(c.id, await h.op.authorize(c.auth_url));
    assert.equal(cv.status, 'confirm');
    await new Promise((res) => setTimeout(res, 300));
    assert.equal(loginStatus(c.id).status, 'expired');
    await assert.rejects(confirmLogin(c.id, true), /확인할 로그인이 아닙니다/);
    assert.equal(h.store.has(h.conn.id), false);
  } finally {
    h.op.exchangeDelayMs = 0;
    await h.done();
  }
});

test('다른 프로세스: 서버와 CLI가 동시에 갱신을 일으켜도 공급자에 가는 갱신은 한 번이고 같은 접근 토큰을 쓴다(회전돼도 로그인 필요가 되지 않는다) — 접근 토큰은 보관소 · DB에 남지 않는다', async () => {
  const secretsFile = join(tmp('oauth-xproc4'), 'secrets.json');
  const h = await setup({ secretsFile });
  const other = otherProcess(h.dir, secretsFile, h.op.endpoints());
  try {
    h.op.expiresIn = 5; // 받은 접근 토큰이 곧 만료 → 두 프로세스 모두 갱신이 필요하다
    await loginVia(h);
    h.op.expiresIn = 3600;
    h.op.rotateRefresh = true;
    h.op.refreshDelayMs = 200;
    const before = h.op.counts.refresh;
    const [mine, theirs] = await Promise.all([oauthTokens(h.db, h.store, h.row()).get(), other.call({ op: 'refresh', connId: h.conn.id })]);
    assert.equal(theirs.ok, true, theirs.error);
    assert.equal(h.op.counts.refresh, before + 1, '두 프로세스의 동시 갱신이 하나로 합쳐진다');
    assert.equal(theirs.value, mine, '같은 접근 토큰');
    assert.equal(h.store.get(h.conn.id), h.op.lastRefresh, '회전된 갱신 토큰이 보관소에');
    assert.equal(h.row().status, 'ok');
    // 접근 토큰은 각 프로세스의 메모리에만 있다: 보관소 파일 · DB에 없다(건네기는 로컬 소켓으로만).
    assert.ok(!readFileSync(secretsFile, 'utf8').includes(mine), '보관소에 접근 토큰이 없다');
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(secretsFile, 'utf8'))).filter((k) => k !== h.conn.id && !k.startsWith('oauth_client')), [], '보관소에는 갱신 토큰(과 클라이언트 secret)만');
    assert.deepEqual(filesContaining(h.dir, mine), [], 'DB · 파일에 접근 토큰이 없다');
    // 그래서 동시가 아닌 나중의 갱신(새로 뜬 프로세스 · 서버가 거절한 토큰)은 스스로 공급자에 간다.
    const again = await oauthTokens(h.db, h.store, h.row()).renew(mine);
    assert.notEqual(again, mine);
    assert.equal(h.op.counts.refresh, before + 2);
    // 로그아웃하면 다른 프로세스도 그 접근 토큰을 쓰지 않는다.
    await logoutConnection(h.db, h.store, h.conn.id, 'test');
    const after = await other.call({ op: 'refresh', connId: h.conn.id });
    assert.equal(after.ok, false);
    assert.match(after.error!, /로그인/);
  } finally {
    h.op.refreshDelayMs = 0;
    await other.stop();
    await h.done();
  }
});

test('다른 프로세스: 갱신이 거절되면 기다리던 프로세스도 같은 거절(로그인 실패)을 받고, 공급자에 가는 갱신은 한 번이다', async () => {
  const secretsFile = join(tmp('oauth-xproc5'), 'secrets.json');
  const h = await setup({ secretsFile });
  const other = otherProcess(h.dir, secretsFile, h.op.endpoints());
  try {
    h.op.expiresIn = 5;
    await loginVia(h);
    h.op.revokeAll();
    h.op.refreshDelayMs = 200;
    const before = h.op.counts.refresh;
    const [mine, theirs] = await Promise.all([
      oauthTokens(h.db, h.store, h.row()).get().then(() => null, (e) => e as CalendarError),
      other.call({ op: 'refresh', connId: h.conn.id }),
    ]);
    assert.equal(mine?.kind, 'auth');
    assert.equal(theirs.ok, false);
    assert.match(theirs.error!, /거절/);
    assert.equal(h.op.counts.refresh, before + 1, '거절도 한 번의 갱신으로 합쳐진다');
  } finally {
    h.op.refreshDelayMs = 0;
    await other.stop();
    await h.done();
  }
});

test('미리 설정 gmail: CalDAV 시작 주소는 계정의 주체 경로, 로그인 방식을 바꾸면 예전 비밀값(앱 비밀번호 ↔ 갱신 토큰)을 지운다', async () => {
  const dir = tmp('oauth-preset');
  const db = openDb(dir);
  const store = new MemorySecretStore();
  try {
    const g = addConnection(db, store, { name: 'g', preset: 'gmail', username: 'Fake.Owner@example.invalid' }, 'test');
    const row = db.get('SELECT * FROM connections WHERE id = ?', g.id)!;
    assert.equal(caldavBaseUrl(row), 'https://apidata.googleusercontent.com/caldav/v2/Fake.Owner%40example.invalid/user');
    assert.equal(caldavBaseUrl({ ...row, caldav_host: '127.0.0.1', caldav_port: 8080, caldav_security: 'none' }), 'http://127.0.0.1:8080/', '서버 주소를 바꾸면 경로를 붙이지 않는다');
    const m = addConnection(db, store, { name: 'm', preset: 'gmail', auth: 'app_password', username: 'x@example.invalid' }, 'test');
    setConnectionSecret(db, store, m.id, 'FAKE-app-pass-1234', 'test');
    const changed = updateConnection(db, store, m.id, { auth: 'oauth' }, 'test');
    assert.deepEqual([changed.auth, changed.has_secret, changed.status], ['oauth', false, 'login_required']);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
