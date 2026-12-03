// 로그인 한 번으로 Google 계정 만들기(login-01): 계정 없이 로그인을 시작하고, 로그인 결과의 확인된 주소로 계정을 만들거나 이미 있는 계정에 넣는다.
// 이 컴퓨터 안의 가짜 OAuth(test/fake-oauth.ts) · 가짜 CalDAV(Bearer) · 가짜 IMAP(XOAUTH2) 서버와 메모리(또는 시험용 파일) 보관소로만 돈다.
// 주소 · 클라이언트 ID · secret · 토큰은 모두 지어낸 것이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmp } from './helpers.ts';
import { FakeOAuthServer } from './fake-oauth.ts';
import { FakeCalDavServer } from './fake-caldav.ts';
import { WireImapServer } from './fake-imap-server.ts';
import type { Row } from '../src/core/db.ts';
import { openDb } from '../src/core/db.ts';
import { listEvents } from '../src/core/events.ts';
import { addConnection, setConnectionSecret } from '../src/connect/accounts.ts';
import { MemorySecretStore, FileSecretStore, type SecretStore } from '../src/connect/secrets.ts';
import { syncConnection } from '../src/connect/calendar.ts';
import { firstSyncAfterLogin } from '../src/connect/signin-sync.ts';
import { createApp } from '../src/server/server.ts';
import {
  setOAuthEndpointsForTest, setOAuthClient, startSignin, startLogin, loginStatus, pasteLogin, confirmLogin, cancelLogin, waitLogin, waitLoginCheck,
  logoutConnection, oauthTokens, resetOAuthState, setSigninRuntime, setSigninServersForTest, GOOGLE_SCOPES, type LoginView,
} from '../src/connect/oauth.ts';

const CLIENT_ID = 'fake-signin-client-77.apps.example.invalid';
const CLIENT_SECRET = 'FAKE-signin-secret-Qw3';
const EMAIL = 'fake.signin@example.invalid';
const OTHER = 'second.person@example.invalid';
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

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

function wireMessage(uid: number, subject: string) {
  const date = new Date(Date.now() - 60_000 * uid);
  return {
    uid, flags: [], date,
    header: `From: sender@example.invalid\r\nTo: ${EMAIL}\r\nSubject: =?UTF-8?B?${b64(subject)}?=\r\nDate: ${date.toUTCString()}\r\nMessage-ID: <signin-${uid}@example.invalid>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n`,
    body: `${b64('본문')}\r\n`,
  };
}

/** 메모리 보관소 + 들어 있는 항목 이름 보기(시험이 "비어 있음"을 본다). */
class KeyedStore extends MemorySecretStore {
  private ids = new Set<string>();
  override set(id: string, value: string) {
    super.set(id, value);
    this.ids.add(id);
  }
  override delete(id: string) {
    this.ids.delete(id);
    return super.delete(id);
  }
  keys(): string[] {
    return [...this.ids];
  }
}

async function setup(o: { secretsFile?: string; runtime?: boolean } = {}) {
  resetOAuthState();
  const dir = tmp('signin');
  const db = openDb(dir);
  const store: SecretStore = o.secretsFile ? new FileSecretStore(o.secretsFile) : new KeyedStore();
  const op = new FakeOAuthServer({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, email: EMAIL });
  await op.start();
  setOAuthEndpointsForTest('google', op.endpoints());
  const dav = new FakeCalDavServer({ username: 'unused', password: 'unused', bearer: (t) => op.accessTokens.has(t) });
  await dav.start();
  const personal = dav.addCalendar('personal', { name: '개인' });
  dav.putEvent(personal, 'p1.ics', ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//fake//EN', 'BEGIN:VEVENT', 'UID:p1', 'DTSTAMP:20261201T000000Z', 'DTSTART:20261207T010000Z', 'DTEND:20261207T020000Z', 'SUMMARY:치과', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n'));
  const imap = new WireImapServer(EMAIL, 'unused-pass');
  imap.xoauth2 = (_u, t) => op.accessTokens.has(t);
  imap.messages.push(wireMessage(1, '첫 메일'), wireMessage(2, '둘째 메일'));
  await imap.start();
  setOAuthClient(db, store, 'google', { client_id: CLIENT_ID, client_secret: CLIENT_SECRET }, 'test');
  // 새로 만드는 계정의 서버 주소를 이 컴퓨터 안의 가짜 서버로(시험에서만).
  setSigninServersForTest('google', {
    caldav_host: '127.0.0.1', caldav_port: dav.port, caldav_security: 'none',
    imap_host: '127.0.0.1', imap_port: imap.port, imap_security: 'none',
    smtp_host: '127.0.0.1', smtp_port: 1, smtp_security: 'none',
  });
  if (o.runtime !== false) setSigninRuntime({ afterLogin: firstSyncAfterLogin });
  return {
    dir, db, store, op, dav, imap,
    conns: () => db.all('SELECT * FROM connections ORDER BY created_at, name'),
    metaKeys: () => db.all<{ key: string }>("SELECT key FROM meta WHERE key LIKE 'oauth_gen:cn_%' OR key LIKE 'oauth_refresh:%'").map((r) => r.key),
    storeKeys: () => (o.secretsFile ? Object.keys(JSON.parse(readFileSync(o.secretsFile, 'utf8'))) : (store as KeyedStore).keys()).filter((k) => !k.startsWith('oauth_client')),
    done: async () => {
      resetOAuthState();
      setSigninRuntime(null);
      setSigninServersForTest('google', null);
      setOAuthEndpointsForTest('google', null);
      await op.stop();
      await dav.stop();
      await imap.stop();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
type H = Awaited<ReturnType<typeof setup>>;

/** 계정 없이 로그인을 끝까지. */
async function signin(h: H, o: { calendar?: boolean; mail?: boolean; path?: 'loopback' | 'paste' } = {}): Promise<LoginView> {
  const v = await startSignin(h.db, h.store, { provider: 'google', calendar: o.calendar ?? true, mail: o.mail ?? true }, 'test');
  const back = await h.op.authorize(v.auth_url);
  if ((o.path ?? 'loopback') === 'loopback') {
    const r = await fetch(back);
    await r.text();
  } else {
    await pasteLogin(v.id, back).catch(() => {});
  }
  return waitLoginCheck(v.id);
}

async function revokedSoon(h: H, t: string): Promise<boolean> {
  for (let i = 0; i < 200 && !h.op.revoked.includes(t); i++) await new Promise((r) => setTimeout(r, 10));
  return h.op.revoked.includes(t);
}

/** 실패 뒤 남는 것이 없다: 연결 계정 0, 보관소 비어 있음(클라이언트 secret 말고), 세대 · 갱신 자리 없음, 받은 갱신 토큰은 폐기 요청. */
async function nothingLeft(h: H, label: string, revoke: string | null = h.op.lastRefresh) {
  assert.equal(h.conns().length, 0, `${label}: 연결 계정 행 없음`);
  assert.deepEqual(h.storeKeys(), [], `${label}: 보관소 비어 있음`);
  assert.deepEqual(h.metaKeys(), [], `${label}: 세대 · 갱신 자리 없음`);
  if (revoke) assert.ok(await revokedSoon(h, revoke), `${label}: 받은 갱신 토큰은 폐기 요청`);
}

test('로그인 한 번으로 계정이 만들어지고 첫 동기화까지 간다(루프백 · 붙여넣기)', async () => {
  const h = await setup();
  try {
    assert.equal(h.conns().length, 0);
    const v0 = await startSignin(h.db, h.store, { provider: 'google', calendar: true, mail: true }, 'test');
    assert.equal(v0.connection_id, null, '끝날 때까지 계정 없음');
    assert.equal(v0.status, 'waiting');
    const u = new URL(v0.auth_url);
    const scope = (u.searchParams.get('scope') ?? '').split(' ');
    assert.ok(scope.includes(GOOGLE_SCOPES.calendar) && scope.includes(GOOGLE_SCOPES.mail) && scope.includes('openid') && scope.includes('email'));
    assert.equal(u.searchParams.has('login_hint'), false, 'login_hint를 붙이지 않는다');
    assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(v0.scopes.every((s) => s.why.length > 0), '범위마다 까닭');
    assert.equal(h.conns().length, 0, '시작만으로는 계정이 생기지 않는다');
    await cancelLogin(v0.id);

    const v = await signin(h);
    assert.equal(v.status, 'done', v.error ?? '');
    assert.equal(v.created, true);
    const rows = h.conns();
    assert.equal(rows.length, 1);
    const c = rows[0]!;
    assert.deepEqual([c.name, c.username, c.preset, c.auth, c.calendar, c.mail, c.status], [EMAIL, EMAIL, 'gmail', 'oauth', 1, 1, 'ok']);
    assert.equal(v.connection_id, c.id);
    assert.equal(v.connection_name, EMAIL);
    assert.equal(h.store.get(c.id), h.op.lastRefresh, '갱신 토큰은 보관소에, 그 계정 ID로');
    assert.ok(v.check && v.check !== 'running');
    assert.equal(v.check.calendar?.ok, true, JSON.stringify(v.check));
    assert.deepEqual(v.check.calendar?.calendars.map((x) => x.name), ['개인']);
    assert.equal(v.check.mail?.ok, true, JSON.stringify(v.check));
    assert.equal(v.check.mail?.added, 2);
    assert.ok(h.dav.requests.length > 0 && h.dav.requests.every((q) => q.auth === 'ok'), 'CalDAV는 Bearer로');
    assert.ok(h.imap.commands.includes('AUTHENTICATE ***'), 'IMAP은 XOAUTH2로');
    assert.equal(h.op.counts.refresh, 0, '교환 때 받은 접근 토큰을 메모리에서 쓴다');
    const ev = listEvents(h.db).filter((e) => e.type === 'connect.added');
    assert.equal(ev.length, 1);
    assert.deepEqual(ev[0]!.data, { connection_id: c.id });
  } finally {
    await h.done();
  }

  const h2 = await setup();
  try {
    const v = await signin(h2, { path: 'paste' });
    assert.equal(v.status, 'done', v.error ?? '');
    assert.equal(v.created, true);
    assert.equal(h2.conns().length, 1);
    assert.equal(h2.store.get(v.connection_id!), h2.op.lastRefresh);
    assert.ok(v.check && v.check !== 'running' && v.check.calendar?.ok && v.check.mail?.ok, JSON.stringify(v.check));
  } finally {
    await h2.done();
  }
});

test('시작 거절: 클라이언트가 없으면 oauth_no_client, 기능을 하나도 고르지 않으면 거절. 캘린더만 고르면 메일 범위를 요청하지 않는다', async () => {
  const h = await setup();
  try {
    await assert.rejects(startSignin(h.db, h.store, { provider: 'google', calendar: false, mail: false }, 'test'), /하나/);
    await assert.rejects(startSignin(h.db, h.store, { provider: 'nope' as 'google', calendar: true, mail: false }, 'test'), /공급자/);
    const v = await startSignin(h.db, h.store, { provider: 'google', calendar: true, mail: false }, 'test');
    const scope = (new URL(v.auth_url).searchParams.get('scope') ?? '').split(' ');
    assert.ok(scope.includes(GOOGLE_SCOPES.calendar));
    assert.equal(scope.includes(GOOGLE_SCOPES.mail), false, '캘린더만 → 메일 범위 없음');
    assert.deepEqual(v.features, { calendar: true, mail: false });
    await cancelLogin(v.id);
    const done = await signin(h, { calendar: true, mail: false });
    assert.equal(done.status, 'done', done.error ?? '');
    assert.deepEqual([h.conns()[0]!.calendar, h.conns()[0]!.mail], [1, 0]);
    assert.ok(done.check && done.check !== 'running' && done.check.calendar?.ok && !done.check.mail, '메일을 끈 계정은 메일 동기화를 돌지 않는다');
    // 클라이언트가 없으면
    h.db.run("DELETE FROM meta WHERE key = 'oauth_clients'");
    await assert.rejects(startSignin(h.db, h.store, { provider: 'google', calendar: true, mail: true }, 'test'), (e: Error & { code?: string }) => e.code === 'oauth_no_client');
  } finally {
    await h.done();
  }
});

test('중간 실패 뒤 남는 것이 없다: 그만둠 · 제한 시간 · state 불일치 · 동의 거절 · 교환 거절 · id_token 없음 · 확인되지 않은 주소 · 범위 빠짐 · 교환 중 클라이언트 바꿈', async () => {
  const h = await setup();
  const start = (o: { timeoutMs?: number } = {}) => startSignin(h.db, h.store, { provider: 'google', calendar: true, mail: true }, 'test', o);
  try {
    // 그만둠(교환 전)
    const a = await start();
    const backA = await h.op.authorize(a.auth_url);
    assert.equal((await cancelLogin(a.id)).status, 'cancelled');
    await assert.rejects(pasteLogin(a.id, backA));
    await nothingLeft(h, '그만둠', null);

    // 그만둠(교환 중)
    h.op.exchangeDelayMs = 200;
    const a2 = await start();
    const p2 = pasteLogin(a2.id, await h.op.authorize(a2.auth_url)).catch((e) => e);
    while (loginStatus(a2.id).status !== 'exchanging') await new Promise((r) => setTimeout(r, 5));
    await cancelLogin(a2.id);
    assert.ok((await p2) instanceof Error);
    await nothingLeft(h, '교환 중 그만둠');
    h.op.exchangeDelayMs = 0;

    // 제한 시간 지남(교환 전)
    const b = await start({ timeoutMs: 100 });
    const lateB = await h.op.authorize(b.auth_url);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(loginStatus(b.id).status, 'expired');
    await assert.rejects(pasteLogin(b.id, lateB));
    await nothingLeft(h, '제한 시간', null);

    // 제한 시간 지남(교환 중) — 기다리는 쪽도 깨어난다
    h.op.exchangeDelayMs = 400;
    const b2 = await start({ timeoutMs: 150 });
    const backB2 = await h.op.authorize(b2.auth_url);
    const waiting = waitLogin(b2.id);
    const pb2 = pasteLogin(b2.id, backB2).catch((e) => e);
    const w = await Promise.race([waiting, new Promise<null>((r) => setTimeout(() => r(null), 1000))]);
    assert.equal(w?.status, 'expired');
    assert.ok((await pb2) instanceof Error);
    await nothingLeft(h, '교환 중 제한 시간');
    h.op.exchangeDelayMs = 0;

    // state 불일치: 교환하지 않고 계속 기다린다
    const c = await start();
    const bad = new URL(await h.op.authorize(c.auth_url));
    bad.searchParams.set('state', 'not-the-state-0123456789');
    const before = h.op.counts.exchange;
    await assert.rejects(pasteLogin(c.id, bad.href), /state/);
    const r = await fetch(bad);
    assert.equal(r.status, 400);
    await r.text();
    assert.equal(h.op.counts.exchange, before);
    assert.equal(loginStatus(c.id).status, 'waiting');
    await cancelLogin(c.id);
    await nothingLeft(h, 'state 불일치', null);

    // 동의 거절
    const d = await start();
    const deny = new URL(new URL(d.auth_url).searchParams.get('redirect_uri')!);
    deny.searchParams.set('error', 'access_denied');
    deny.searchParams.set('state', new URL(d.auth_url).searchParams.get('state')!);
    const dr = await fetch(deny);
    await dr.text();
    assert.equal(loginStatus(d.id).status, 'failed');
    assert.match(loginStatus(d.id).error ?? '', /동의하지 않았습니다/);
    await nothingLeft(h, '동의 거절', null);

    // 토큰 교환 거절(PKCE 실패)
    const e = await start();
    await pasteLogin(e.id, await h.op.authorize(e.auth_url, { challenge: 'A'.repeat(43) })).catch(() => {});
    assert.equal(loginStatus(e.id).status, 'failed');
    await nothingLeft(h, '교환 거절', null);

    // id_token 없음
    h.op.omitIdToken = true;
    const f = await signin(h);
    assert.equal(f.status, 'failed');
    assert.match(f.error ?? '', /주소/);
    await nothingLeft(h, 'id_token 없음');
    h.op.omitIdToken = false;

    // email_verified 거짓 · 빠짐
    for (const ev of [false, 'omit'] as const) {
      h.op.emailVerified = ev;
      const g = await signin(h);
      assert.equal(g.status, 'failed', String(ev));
      assert.match(g.error ?? '', /확인되지 않은 주소/);
      await nothingLeft(h, `email_verified ${ev}`);
    }
    h.op.emailVerified = 'true';
    const gs = await signin(h);
    assert.equal(gs.status, 'done', `문자열 "true"도 확인된 것으로 본다: ${gs.error}`);
    h.db.run('DELETE FROM connections');
    h.store.delete(gs.connection_id!);
    h.db.run("DELETE FROM meta WHERE key LIKE 'oauth_gen:cn_%'");
    h.op.emailVerified = true;

    // 받은 범위에서 메일 빠짐
    h.op.dropScopes = [GOOGLE_SCOPES.mail];
    const s = await signin(h);
    assert.equal(s.status, 'failed');
    assert.match(s.error ?? '', /메일/);
    await nothingLeft(h, '메일 범위 빠짐');
    h.op.dropScopes = [];

    // 교환 중 클라이언트 바꿈(같은 값으로 다시 넣어도 바꾼 것이다)
    h.op.exchangeDelayMs = 200;
    const k = await start();
    const pk = pasteLogin(k.id, await h.op.authorize(k.auth_url)).catch((err) => err);
    while (loginStatus(k.id).status !== 'exchanging') await new Promise((res) => setTimeout(res, 5));
    setOAuthClient(h.db, h.store, 'google', { client_id: CLIENT_ID, client_secret: CLIENT_SECRET }, 'test');
    assert.ok((await pk) instanceof Error);
    assert.equal(loginStatus(k.id).status, 'cancelled');
    await nothingLeft(h, '교환 중 클라이언트 바꿈');
    h.op.exchangeDelayMs = 0;

    // scope가 응답에 없으면 요청한 대로 받은 것으로 본다
    h.op.omitScope = true;
    const ok = await signin(h);
    assert.equal(ok.status, 'done', ok.error ?? '');
  } finally {
    h.op.exchangeDelayMs = 0;
    await h.done();
  }
});

test('같은 주소로 다시 로그인하면 계정이 늘지 않는다: 새 갱신 토큰, 예전 접근 토큰은 쓰지 않음, 기능이 바뀌면 알림. 대소문자가 달라도 같다', async () => {
  const h = await setup();
  try {
    const first = await signin(h);
    assert.equal(first.created, true);
    const id = first.connection_id!;
    const oldRt = h.store.get(id)!;
    const oldAt = h.op.lastAccess!;
    const second = await signin(h);
    assert.equal(second.status, 'done', second.error ?? '');
    assert.equal(second.created, false, '기존 계정에 넣음');
    assert.equal(second.connection_id, id);
    assert.equal(second.features_changed, null);
    assert.equal(h.conns().length, 1);
    assert.equal(h.store.get(id), h.op.lastRefresh);
    assert.notEqual(h.store.get(id), oldRt);
    assert.notEqual(await oauthTokens(h.db, h.store, h.conns()[0]!).get(), oldAt, '예전 접근 토큰은 쓰지 않는다');
    assert.ok(listEvents(h.db).some((e) => e.type === 'connect.oauth_login' && (e.data as Row).connection_id === id));

    // 기능을 다르게 고르면 계정의 기능이 바뀌고 상태에 실린다.
    const third = await signin(h, { calendar: true, mail: false });
    assert.equal(third.status, 'done', third.error ?? '');
    assert.deepEqual(third.features_changed, { before: { calendar: true, mail: true }, after: { calendar: true, mail: false } });
    assert.deepEqual([h.conns()[0]!.calendar, h.conns()[0]!.mail], [1, 0]);

    // 대소문자가 다른 주소
    h.op.email = EMAIL.toUpperCase();
    const fourth = await signin(h);
    assert.equal(fourth.status, 'done', fourth.error ?? '');
    assert.equal(fourth.created, false);
    assert.equal(h.conns().length, 1);
    assert.equal(h.store.get(id), h.op.lastRefresh);
  } finally {
    await h.done();
  }
});

test('둘째 계정 추가: 다른 주소 → 계정 둘, 각자의 갱신 토큰이 각자의 ID에. 표시 이름이 겹치면 " (2)"', async () => {
  const h = await setup();
  try {
    const a = await signin(h);
    const rtA = h.store.get(a.connection_id!)!;
    // 둘째 주소와 같은 이름의 다른 계정이 이미 있다 → " (2)"
    addConnection(h.db, h.store, { name: OTHER, preset: 'custom', username: 'someone@example.invalid', calendar: true, mail: false, caldav_host: '127.0.0.1', caldav_port: h.dav.port, caldav_security: 'none' }, 'test');
    h.op.email = OTHER;
    const b = await signin(h);
    assert.equal(b.status, 'done', b.error ?? '');
    assert.equal(b.created, true);
    assert.equal(b.connection_name, `${OTHER} (2)`);
    const gmail = h.conns().filter((c) => c.preset === 'gmail');
    assert.equal(gmail.length, 2);
    assert.notEqual(a.connection_id, b.connection_id);
    assert.equal(h.store.get(a.connection_id!), rtA, '첫 계정의 갱신 토큰은 그대로');
    assert.equal(h.store.get(b.connection_id!), h.op.lastRefresh, '둘째 계정의 갱신 토큰은 둘째 ID에');
    assert.equal(h.db.get('SELECT username FROM connections WHERE id = ?', b.connection_id)!.username, OTHER);
  } finally {
    await h.done();
  }
});

test('같은 주소의 앱 비밀번호 계정이 있으면 만들지 않고 그 앱 비밀번호는 그대로다', async () => {
  const h = await setup();
  try {
    const m = addConnection(h.db, h.store, { name: '앱비번', preset: 'gmail', auth: 'app_password', username: EMAIL.toUpperCase(), mail: true, calendar: false }, 'test');
    setConnectionSecret(h.db, h.store, m.id, 'FAKE-app-pass-9876', 'test');
    const v = await signin(h);
    assert.equal(v.status, 'failed');
    assert.match(v.error ?? '', /앱 비밀번호 계정/);
    assert.equal(h.conns().length, 1);
    assert.equal(h.store.get(m.id), 'FAKE-app-pass-9876');
    assert.ok(await revokedSoon(h, h.op.lastRefresh!), '받은 토큰은 폐기 요청');
  } finally {
    await h.done();
  }
});

test('동시에: 같은 주소로 두 로그인이 둘 다 교환을 마치면 계정은 하나이고 늦게 끝난 쪽은 저장하지 않는다', async () => {
  const h = await setup();
  try {
    const a = await startSignin(h.db, h.store, { provider: 'google', calendar: true, mail: true }, 'test');
    const b = await startSignin(h.db, h.store, { provider: 'google', calendar: true, mail: true }, 'test');
    const backA = await h.op.authorize(a.auth_url);
    const backB = await h.op.authorize(b.auth_url);
    const ra = await pasteLogin(a.id, backA);
    const rtA = h.op.lastRefresh!;
    assert.equal(ra.status, 'done');
    const rb = await pasteLogin(b.id, backB).catch((e) => e);
    const rtB = h.op.lastRefresh!;
    assert.ok(rb instanceof Error);
    assert.equal(loginStatus(b.id).status, 'cancelled');
    assert.equal(h.conns().length, 1);
    assert.equal(h.store.get(ra.connection_id!), rtA, '먼저 끝난 쪽의 갱신 토큰만');
    assert.notEqual(rtA, rtB);
    // 늦게 끝난 쪽의 토큰은 저장하지 않는다. 폐기 요청은 하지 않는다 — 같은 계정 · 같은 클라이언트의 승인이라 먼저 저장된 토큰까지 함께 폐기될 수 있다(기존 save와 같은 규칙).
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(h.op.revoked.includes(rtA), false);
    await waitLoginCheck(a.id);
    // 동시에 교환이 끝나도(교환 지연) 계정은 하나.
    h.db.run('DELETE FROM connections');
    h.store.delete(ra.connection_id!);
    h.op.exchangeDelayMs = 100;
    const c = await startSignin(h.db, h.store, { provider: 'google', calendar: true, mail: false }, 'test');
    const d = await startSignin(h.db, h.store, { provider: 'google', calendar: true, mail: false }, 'test');
    const [rc, rd] = await Promise.all([pasteLogin(c.id, await h.op.authorize(c.auth_url)).catch((e) => e), pasteLogin(d.id, await h.op.authorize(d.auth_url)).catch((e) => e)]);
    assert.equal([rc, rd].filter((x) => x instanceof Error).length, 1);
    assert.equal(h.conns().length, 1);
    await waitLoginCheck(c.id);
    await waitLoginCheck(d.id);
  } finally {
    h.op.exchangeDelayMs = 0;
    await h.done();
  }
});

test('로그인 중에 같은 주소의 기존 계정에서 로그아웃하면(같은 프로세스) 늦게 온 토큰을 저장하지 않는다', async () => {
  const h = await setup();
  try {
    const first = await signin(h);
    const id = first.connection_id!;
    h.op.exchangeDelayMs = 200;
    const v = await startSignin(h.db, h.store, { provider: 'google', calendar: true, mail: true }, 'test');
    const p = pasteLogin(v.id, await h.op.authorize(v.auth_url)).catch((e) => e);
    while (loginStatus(v.id).status !== 'exchanging') await new Promise((r) => setTimeout(r, 5));
    await logoutConnection(h.db, h.store, id, 'test');
    assert.ok((await p) instanceof Error);
    assert.equal(loginStatus(v.id).status, 'cancelled');
    assert.equal(h.store.has(id), false);
    assert.equal(h.db.get('SELECT status FROM connections WHERE id = ?', id)!.status, 'login_required');
    assert.ok(await revokedSoon(h, h.op.lastRefresh!));
    assert.equal(h.conns().length, 1);
  } finally {
    h.op.exchangeDelayMs = 0;
    await h.done();
  }
});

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

test('다른 프로세스: 이 프로세스의 로그인(교환 중)과 그 프로세스의 같은 주소 계정 로그아웃이 겹치면 늦게 온 토큰을 저장하지 않는다', async () => {
  const secretsFile = join(tmp('signin-xproc'), 'secrets.json');
  const h = await setup({ secretsFile });
  const other = otherProcess(h.dir, secretsFile, h.op.endpoints());
  try {
    const first = await signin(h);
    const id = first.connection_id!;
    h.op.exchangeDelayMs = 300;
    const v = await startSignin(h.db, h.store, { provider: 'google', calendar: true, mail: true }, 'test');
    const back = await h.op.authorize(v.auth_url);
    const before = h.op.counts.exchange;
    const p = pasteLogin(v.id, back).catch((e) => e);
    while (h.op.counts.exchange === before) await new Promise((r) => setTimeout(r, 5));
    const lo = await other.call({ op: 'logout', connId: id });
    assert.equal(lo.ok, true, lo.error);
    assert.ok((await p) instanceof Error);
    assert.equal(loginStatus(v.id).status, 'cancelled');
    assert.equal(h.store.has(id), false, '늦게 받은 갱신 토큰을 넣지 않는다');
    assert.equal(h.db.get('SELECT status FROM connections WHERE id = ?', id)!.status, 'login_required');
    assert.ok(await revokedSoon(h, h.op.lastRefresh!));
    assert.equal(h.conns().length, 1);
  } finally {
    h.op.exchangeDelayMs = 0;
    await other.stop();
    await h.done();
  }
});

test('기존 계정의 "다시 로그인": 다른 계정의 주소를 받아들이면 거절, 확인되지 않은 주소는 확인을 받는다. 다시 로그인한 뒤에도 첫 동기화가 돈다', async () => {
  const h = await setup();
  try {
    const a = await signin(h); // EMAIL 계정
    h.op.email = OTHER;
    const b = await signin(h); // OTHER 계정
    assert.equal(h.conns().length, 2);
    const rtB = h.store.get(b.connection_id!)!;
    // A 계정에서 다시 로그인했는데 B의 주소로 로그인됨 → 확인 → 받아들여도 거절
    const v = await startLogin(h.db, h.store, a.connection_id!, 'test');
    const c = await pasteLogin(v.id, await h.op.authorize(v.auth_url));
    assert.equal(c.status, 'confirm');
    await assert.rejects(confirmLogin(v.id, true), /다른 연결 계정/);
    assert.equal(loginStatus(v.id).status, 'failed');
    assert.equal(h.db.get('SELECT username FROM connections WHERE id = ?', a.connection_id)!.username, EMAIL, '아이디를 바꾸지 않는다');
    assert.equal(h.store.get(b.connection_id!), rtB, 'B의 갱신 토큰은 그대로');
    assert.equal(h.op.revoked.includes(rtB), false);

    // 확인되지 않은 주소 → 기존 확인 길
    h.op.email = EMAIL;
    h.op.emailVerified = false;
    const u = await startLogin(h.db, h.store, a.connection_id!, 'test');
    const uc = await pasteLogin(u.id, await h.op.authorize(u.auth_url));
    assert.equal(uc.status, 'confirm');
    assert.equal(uc.account_email, null, '확인되지 않은 주소는 주소를 확인하지 못한 것으로 본다');
    await confirmLogin(u.id, false);
    h.op.emailVerified = true;

    // 정상 다시 로그인 → 첫 동기화
    const n = h.dav.requests.length;
    const r = await startLogin(h.db, h.store, a.connection_id!, 'test');
    await pasteLogin(r.id, await h.op.authorize(r.auth_url));
    const done = await waitLoginCheck(r.id);
    assert.equal(done.status, 'done');
    assert.ok(done.check && done.check !== 'running' && done.check.calendar?.ok && done.check.mail?.ok, JSON.stringify(done.check));
    assert.ok(h.dav.requests.length > n, '다시 로그인한 뒤 캘린더를 동기화했다');
  } finally {
    await h.done();
  }
});

test('첫 동기화가 실패해도 계정은 남고, 실패는 기존 처리(로그인 필요 · 확인함)를 탄다. check에는 종류 · 글 · 다음에 할 일만', async () => {
  const h = await setup();
  try {
    await h.dav.stop(); // 캘린더 서버에 닿지 못함
    const v = await signin(h);
    assert.equal(v.status, 'done');
    assert.equal(h.conns().length, 1, '계정은 지우지 않는다');
    assert.ok(v.check && v.check !== 'running');
    assert.equal(v.check.calendar?.ok, false);
    assert.equal(v.check.calendar?.error?.kind, 'transient');
    assert.ok(v.check.calendar?.error?.next);
    assert.ok(v.check.calendar?.error?.kind_ko);
    assert.equal(v.check.mail?.ok, true);
    assert.ok(h.conns()[0]!.last_sync_error, '동기화 실패는 계정에 기록(기존 처리)');
    await h.dav.start().catch(() => {});
  } finally {
    await h.done().catch(() => {});
  }
});

test('실행 고리가 없으면 check는 null(동기화하지 않는다)', async () => {
  const h = await setup({ runtime: false });
  try {
    const v = await signin(h);
    assert.equal(v.status, 'done');
    assert.equal(v.check, null);
    assert.equal(h.dav.requests.length, 0);
    assert.equal((await syncConnection(h.db, h.store, v.connection_id!)).ok, true);
  } finally {
    await h.done();
  }
});

test('비밀값이 어디에도 남지 않는다: 코드 · 갱신 토큰 · 접근 토큰 · secret · code_verifier가 DB 파일(WAL 포함) · 이벤트 · API 응답 · 로그인 상태 · check · 오류 글에 없다', async () => {
  const h = await setup();
  const app = createApp(h.db, { port: 0, webDir: join(h.dir, 'no-web'), secrets: h.store });
  setSigninRuntime({ afterLogin: firstSyncAfterLogin });
  const { port } = await app.listen();
  const bodies: string[] = [];
  const views: LoginView[] = [];
  const errors: string[] = [];
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text();
    bodies.push(text);
    return { status: res.status, json: JSON.parse(text) };
  };
  const codes: string[] = [];
  try {
    // API로 만들기
    const st = await call('POST', '/api/oauth-signins', { provider: 'google', calendar: true, mail: true });
    assert.equal(st.status, 200, JSON.stringify(st.json));
    assert.equal(st.json.connection_id, null);
    assert.equal(st.json.status, 'waiting');
    const back = new URL(await h.op.authorize(st.json.auth_url));
    codes.push(back.searchParams.get('code')!);
    await call('POST', `/api/oauth-logins/${st.json.id}/paste`, { url: back.href });
    views.push(await waitLoginCheck(st.json.id));
    const s = await call('GET', `/api/oauth-logins/${st.json.id}`);
    assert.equal(s.json.status, 'done');
    assert.ok(s.json.connection_id);
    assert.ok(s.json.check?.calendar?.ok, JSON.stringify(s.json.check));
    // 실패 몇 가지(오류 글)
    h.op.emailVerified = false;
    const f = await call('POST', '/api/oauth-signins', { provider: 'google', calendar: true, mail: true });
    const fb = new URL(await h.op.authorize(f.json.auth_url));
    codes.push(fb.searchParams.get('code')!);
    const fr = await call('POST', `/api/oauth-logins/${f.json.id}/paste`, { url: fb.href });
    errors.push(JSON.stringify(fr.json));
    h.op.emailVerified = true;
    const g = await startSignin(h.db, h.store, { provider: 'google', calendar: true, mail: true }, 'test');
    const gb = new URL(await h.op.authorize(g.auth_url, { challenge: 'A'.repeat(43) }));
    codes.push(gb.searchParams.get('code')!);
    errors.push(String((await pasteLogin(g.id, gb.href).catch((e) => e)).message));
    views.push(loginStatus(g.id), loginStatus(f.json.id));
    await call('DELETE', `/api/oauth-logins/${f.json.id}`);

    const verifiers = h.op.tokenRequests.map((p) => p.get('code_verifier')).filter((x): x is string => Boolean(x));
    const secrets = [...codes, ...h.op.issuedRefresh, ...h.op.issuedAccess, CLIENT_SECRET, ...verifiers];
    assert.ok(secrets.length >= 7);
    h.db.run('PRAGMA wal_checkpoint(PASSIVE)');
    const events = JSON.stringify(listEvents(h.db, { limit: 10_000 }));
    for (const x of secrets) {
      assert.deepEqual(filesContaining(h.dir, x), [], `DB · 파일에 없음: ${x.slice(0, 10)}…`);
      assert.equal(events.includes(x), false, `이벤트에 없음: ${x.slice(0, 10)}…`);
      assert.equal(bodies.some((b) => b.includes(x)), false, `API 응답에 없음: ${x.slice(0, 10)}…`);
      assert.equal(JSON.stringify(views).includes(x), false, `로그인 상태 · check에 없음: ${x.slice(0, 10)}…`);
      assert.equal(errors.some((e) => e.includes(x)), false, `오류 글에 없음: ${x.slice(0, 10)}…`);
    }
  } finally {
    await app.close();
    await h.done();
  }
});

test('API: 토큰을 주고 띄운 서버에서 POST /api/oauth-signins · 붙여넣기는 토큰 없이 401, 토큰을 주면 왕복이 된다', async () => {
  const h = await setup();
  const TOKEN = 'fake-api-token-signin-1';
  const app = createApp(h.db, { port: 0, token: TOKEN, webDir: join(h.dir, 'no-web'), secrets: h.store });
  const { port } = await app.listen();
  const call = async (method: string, path: string, body?: unknown, auth = true) => {
    const headers: Record<string, string> = body !== undefined ? { 'content-type': 'application/json' } : {};
    if (auth) headers.authorization = `Bearer ${TOKEN}`;
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: res.status, json: JSON.parse(await res.text()) };
  };
  try {
    assert.equal((await call('POST', '/api/oauth-signins', { provider: 'google', calendar: true, mail: true }, false)).status, 401);
    const st = await call('POST', '/api/oauth-signins', { provider: 'google', calendar: true, mail: true });
    assert.equal(st.status, 200, JSON.stringify(st.json));
    const back = await h.op.authorize(st.json.auth_url);
    assert.equal((await call('POST', `/api/oauth-logins/${st.json.id}/paste`, { url: back }, false)).status, 401);
    assert.equal((await call('GET', `/api/oauth-logins/${st.json.id}`, undefined, false)).status, 401);
    assert.equal(loginStatus(st.json.id).status, 'waiting', '토큰 없는 요청은 아무것도 바꾸지 않는다');
    const pasted = await call('POST', `/api/oauth-logins/${st.json.id}/paste`, { url: back });
    assert.equal(pasted.json.status, 'done', JSON.stringify(pasted.json));
    await waitLoginCheck(st.json.id);
    const s = await call('GET', `/api/oauth-logins/${st.json.id}`);
    assert.equal(s.json.created, true);
    assert.ok(s.json.check?.calendar?.ok && s.json.check?.mail?.ok, JSON.stringify(s.json.check));
    const conns = await call('GET', '/api/connections');
    assert.deepEqual(conns.json.map((c: Row) => [c.name, c.auth, c.has_secret]), [[EMAIL, 'oauth', true]]);
    // 잘못된 요청
    assert.equal((await call('POST', '/api/oauth-signins', { provider: 'google', calendar: false, mail: false })).status, 400);
  } finally {
    await app.close();
    await h.done();
  }
});
