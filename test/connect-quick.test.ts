// 네이버 한 번에 추가 · 서비스 목록 · CLI connect new · 에이전트 셸의 iris connect 차단(login-02).
// 이 컴퓨터 안의 가짜 CalDAV(앱 비밀번호 Basic) · 가짜 IMAP(LOGIN) · 가짜 OAuth 서버와 메모리(또는 시험용 파일) 보관소로만 돈다.
// 아이디 · 앱 비밀번호 · 클라이언트 값은 모두 지어낸 것이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmp } from './helpers.ts';
import { FakeCalDavServer } from './fake-caldav.ts';
import { WireImapServer } from './fake-imap-server.ts';
import { FakeOAuthServer } from './fake-oauth.ts';
import type { Row } from '../src/core/db.ts';
import { openDb } from '../src/core/db.ts';
import { listEvents } from '../src/core/events.ts';
import { addConnection } from '../src/connect/accounts.ts';
import { MemorySecretStore, FileSecretStore, type SecretStore } from '../src/connect/secrets.ts';
import { firstSyncAfterLogin } from '../src/connect/signin-sync.ts';
import { addAccountWithSecret, setQuickServersForTest } from '../src/connect/quick-add.ts';
import { connectionServices } from '../src/connect/services.ts';
import { setOAuthClient, setOAuthEndpointsForTest, resetOAuthState, setSigninRuntime } from '../src/connect/oauth.ts';
import { createApp } from '../src/server/server.ts';
import { connectChange, shellBlocked } from '../src/agent/tools.ts';
import { ALL_TOOLS } from '../src/agent/toolset.ts';
import { classifyAcpTool, classifyCliTool } from '../src/agent/cli-approve.ts';
import { decide } from '../src/agent/permissions.ts';

const USER = 'fakenaveruser';
const PASS = 'FAKEAPPPW-quick-9Zx7';
const WRONG = 'FAKEWRONG-quick-3Kq1';
const CLIENT_ID = 'fake-quick-client-55.apps.example.invalid';
const CLIENT_SECRET = 'FAKE-quick-client-secret-Lm8';
const EMAIL = 'fake.quick@example.invalid';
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

function wireMessage(uid: number, subject: string, to: string) {
  const date = new Date(Date.now() - 60_000 * uid);
  return {
    uid, flags: [], date,
    header: `From: sender@example.invalid\r\nTo: ${to}\r\nSubject: =?UTF-8?B?${b64(subject)}?=\r\nDate: ${date.toUTCString()}\r\nMessage-ID: <quick-${uid}@example.invalid>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n`,
    body: `${b64('본문')}\r\n`,
  };
}

/** 메모리 보관소 + 들어 있는 항목 이름 보기. */
class KeyedStore extends MemorySecretStore {
  private ids = new Set<string>();
  failSet = false;
  override set(id: string, value: string) {
    if (this.failSet) throw new Error('보관소 시험 실패');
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

/** 닫힌 포트(서버에 닿지 못함). */
async function closedPort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  const port = (s.address() as AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

async function setup(o: { secretsFile?: string } = {}) {
  const dir = tmp('quick');
  const db = openDb(dir);
  const store: SecretStore = o.secretsFile ? new FileSecretStore(o.secretsFile) : new KeyedStore();
  const dav = new FakeCalDavServer({ username: USER, password: PASS });
  await dav.start();
  dav.addCalendar('personal', { name: '개인' });
  const imap = new WireImapServer(USER, PASS);
  imap.messages.push(wireMessage(1, '첫 메일', USER), wireMessage(2, '둘째 메일', USER));
  await imap.start();
  const servers = (imapPort = imap.port, davPort = dav.port) => ({
    caldav_host: '127.0.0.1', caldav_port: davPort, caldav_security: 'none',
    imap_host: '127.0.0.1', imap_port: imapPort, imap_security: 'none',
    smtp_host: '127.0.0.1', smtp_port: 1, smtp_security: 'none',
  });
  setQuickServersForTest('naver', servers());
  setSigninRuntime({ afterLogin: firstSyncAfterLogin });
  return {
    dir, db, store, dav, imap, servers,
    conns: () => db.all('SELECT * FROM connections ORDER BY created_at, name'),
    storeKeys: () => (o.secretsFile ? (existsSync(o.secretsFile) ? Object.keys(JSON.parse(readFileSync(o.secretsFile, 'utf8'))) : []) : (store as KeyedStore).keys()).filter((k) => !k.startsWith('oauth_client')),
    done: async () => {
      setSigninRuntime(null);
      setQuickServersForTest('naver', null);
      await dav.stop();
      await imap.stop();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const input = (o: Partial<{ username: string; secret: string; calendar: boolean; mail: boolean; preset: string }> = {}) =>
  ({ preset: (o.preset ?? 'naver') as 'naver', username: o.username ?? USER, calendar: o.calendar ?? true, mail: o.mail ?? true, secret: o.secret ?? PASS });

test('네이버 한 번에 추가: 맞는 아이디 · 앱 비밀번호 → 계정 하나 + 보관소에 비밀값 + 첫 동기화 결과. 아이디는 넣은 그대로', async () => {
  const h = await setup();
  try {
    const r = await addAccountWithSecret(h.db, h.store, input(), 'test');
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.created, true);
    assert.equal(r.tests.calendar?.ok, true);
    assert.equal(r.tests.mail?.ok, true);
    assert.deepEqual(r.tests.calendar?.calendars?.map((c) => c.name), ['개인']);
    assert.ok(r.tests.mail?.mailboxes?.some((b) => b.path === 'INBOX'));
    assert.equal(h.conns().length, 1);
    const c = h.conns()[0]!;
    assert.equal(c.name, `네이버 ${USER}`);
    assert.equal(c.username, USER, '아이디의 꼴은 바꾸지 않는다');
    assert.equal(c.preset, 'naver');
    assert.equal(c.auth, 'app_password');
    assert.equal(c.status, 'ok');
    assert.equal(r.connection?.id, c.id);
    assert.equal(r.connection?.has_secret, true);
    assert.equal(h.store.get(c.id), PASS);
    assert.ok(r.check?.calendar?.ok, JSON.stringify(r.check));
    assert.deepEqual(r.check?.calendar?.calendars.map((x) => x.name), ['개인']);
    assert.equal(r.check?.mail?.ok, true, JSON.stringify(r.check));
    assert.equal(r.check?.mail?.added, 2);
    assert.ok(listEvents(h.db, { limit: 100 }).some((e) => e.type === 'connect.added'));
  } finally {
    await h.done();
  }
});

test('표시 이름이 겹치면 " (2)": 같은 이름의 다른 계정이 있을 때', async () => {
  const h = await setup();
  try {
    addConnection(h.db, h.store, { name: `네이버 ${USER}`, preset: 'custom', imap_host: '127.0.0.1', imap_security: 'none', smtp_host: '127.0.0.1', smtp_security: 'none', calendar: false }, 'test');
    const r = await addAccountWithSecret(h.db, h.store, input({ mail: false }), 'test');
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.connection?.name, `네이버 ${USER} (2)`);
    assert.equal(r.tests.mail, undefined, '끈 기능은 시험하지 않는다');
    assert.equal(r.check?.mail, undefined);
    assert.equal(r.connection?.mail, false);
  } finally {
    await h.done();
  }
});

test('실패하면 만들지 않는다: 비밀번호 틀림 · 메일만 실패 · 서버에 닿지 못함 → 계정 0개 · 보관소 비어 있음 · 기능별 실패', async () => {
  const h = await setup();
  try {
    // ① 비밀번호 틀림
    const bad = await addAccountWithSecret(h.db, h.store, input({ secret: WRONG }), 'test');
    assert.equal(bad.ok, false);
    assert.equal(bad.created, false);
    assert.equal(bad.connection, null);
    assert.equal(bad.tests.calendar?.ok, false);
    assert.equal(bad.tests.calendar?.error?.kind, 'auth');
    assert.equal(bad.tests.mail?.ok, false);
    assert.equal(bad.tests.mail?.error?.kind, 'auth');
    assert.ok(bad.tests.mail?.error?.next, '다음에 할 일');
    assert.ok(bad.tests.mail?.error?.kind_ko);
    assert.equal(bad.check, null);
    assert.equal(h.conns().length, 0);
    assert.deepEqual(h.storeKeys(), []);

    // ② 메일만 실패(IMAP이 다른 비밀번호를 받는다)
    const imap2 = new WireImapServer(USER, 'FAKE-other-pass');
    await imap2.start();
    try {
      setQuickServersForTest('naver', h.servers(imap2.port));
      const mailOnly = await addAccountWithSecret(h.db, h.store, input(), 'test');
      assert.equal(mailOnly.ok, false);
      assert.equal(mailOnly.tests.calendar?.ok, true);
      assert.equal(mailOnly.tests.mail?.ok, false);
      assert.equal(mailOnly.tests.mail?.error?.kind, 'auth');
      assert.match(mailOnly.tests.mail!.error!.next, /IMAP/);
      assert.equal(h.conns().length, 0);
      assert.deepEqual(h.storeKeys(), []);
    } finally {
      await imap2.stop();
    }

    // ③ 서버에 닿지 못함
    const dead = await closedPort();
    setQuickServersForTest('naver', h.servers(dead, dead));
    const far = await addAccountWithSecret(h.db, h.store, input(), 'test');
    assert.equal(far.ok, false);
    assert.equal(far.tests.calendar?.ok, false);
    assert.equal(far.tests.mail?.ok, false);
    assert.equal(far.tests.mail?.error?.kind, 'transient');
    assert.equal(h.conns().length, 0);
    assert.deepEqual(h.storeKeys(), []);

    // ④ 보관소에 넣다 실패 → 계정 행도 없다
    setQuickServersForTest('naver', h.servers());
    (h.store as KeyedStore).failSet = true;
    await assert.rejects(addAccountWithSecret(h.db, h.store, input(), 'test'), /보관소/);
    (h.store as KeyedStore).failSet = false;
    assert.equal(h.conns().length, 0);
    assert.deepEqual(h.storeKeys(), []);

    // 오류 글 · 이벤트에 비밀값이 없다
    const all = JSON.stringify([bad, far]) + JSON.stringify(listEvents(h.db, { limit: 1000 }));
    assert.equal(all.includes(WRONG), false);
    assert.equal(all.includes(PASS), false);
  } finally {
    await h.done();
  }
});

test('입력 검사: 아이디 필수 · 기능 하나 이상 · 비밀값 검사 · 미리 설정은 앱 비밀번호 서비스만. 시험 전에 거절하고 아무것도 남기지 않는다', async () => {
  const h = await setup();
  try {
    await assert.rejects(addAccountWithSecret(h.db, h.store, input({ username: '  ' }), 'test'), /아이디/);
    await assert.rejects(addAccountWithSecret(h.db, h.store, input({ calendar: false, mail: false }), 'test'), /하나/);
    await assert.rejects(addAccountWithSecret(h.db, h.store, input({ secret: '' }), 'test'), /비밀값/);
    await assert.rejects(addAccountWithSecret(h.db, h.store, input({ secret: 'a\nb' }), 'test'), /한 줄/);
    await assert.rejects(addAccountWithSecret(h.db, h.store, input({ preset: 'gmail' }), 'test'), /naver|custom/);
    assert.equal(h.dav.requests.length, 0, '시험하지 않았다');
    assert.equal(h.conns().length, 0);
    assert.deepEqual(h.storeKeys(), []);
  } finally {
    await h.done();
  }
});

test('같은 아이디로 다시 추가 → 409, 계정이 늘지 않고 기존 비밀값은 그대로(대소문자 무시)', async () => {
  const h = await setup();
  try {
    const r = await addAccountWithSecret(h.db, h.store, input(), 'test');
    assert.equal(r.ok, true);
    const id = r.connection!.id;
    const e = await addAccountWithSecret(h.db, h.store, input({ username: ` ${USER.toUpperCase()} `, secret: 'FAKE-new-pass-1' }), 'test').catch((x) => x);
    assert.equal(e.status, 409, String(e));
    assert.match(e.message, /앱 비밀번호/);
    assert.match(e.message, new RegExp(`네이버 ${USER}`));
    assert.equal(e.message.includes('FAKE-new-pass-1'), false);
    assert.equal(h.conns().length, 1);
    assert.equal(h.store.get(id), PASS);
  } finally {
    await h.done();
  }
});

test('custom 미리 설정에도 쓸 수 있다(서버 주소를 준다)', async () => {
  const h = await setup();
  try {
    const r = await addAccountWithSecret(h.db, h.store, { preset: 'custom', username: USER, calendar: true, mail: true, secret: PASS, servers: h.servers() }, 'test');
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.connection?.name, USER);
    assert.equal(r.connection?.preset, 'custom');
  } finally {
    await h.done();
  }
});

// ───────────────────────── API ─────────────────────────

test('API: POST /api/connections/quick · GET /api/connection-services. 비밀값이 DB 파일 · 이벤트 · 응답에 없다', async () => {
  const h = await setup();
  resetOAuthState();
  const app = createApp(h.db, { port: 0, webDir: join(h.dir, 'no-web'), secrets: h.store });
  const { port } = await app.listen();
  const bodies: string[] = [];
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text();
    bodies.push(text);
    return { status: res.status, json: JSON.parse(text) };
  };
  try {
    // 서비스 목록: 클라이언트 없음
    const s0 = await call('GET', '/api/connection-services');
    assert.equal(s0.status, 200);
    const by = (rows: Row[]) => Object.fromEntries(rows.map((r) => [r.id, r]));
    const g0 = by(s0.json).google;
    assert.deepEqual(s0.json.map((r: Row) => r.id), ['google', 'naver', 'microsoft', 'custom']);
    assert.equal(g0.method, 'oauth');
    assert.equal(g0.ready, false);
    assert.deepEqual(g0.client, { has_id: false, has_secret: false });
    assert.ok(g0.steps.length >= 3);
    assert.ok(g0.features.calendar.scope && g0.features.calendar.why);
    assert.ok(g0.features.mail.scope && g0.features.mail.why);
    assert.equal(g0.existing_accounts, 0);
    assert.equal(g0.note, null);
    const n0 = by(s0.json).naver;
    assert.equal(n0.method, 'app_password');
    assert.equal(n0.ready, true);
    assert.equal(n0.verified, false);
    assert.match(JSON.stringify(n0.steps), /nid\.naver\.com → 보안설정 → 2단계 인증 관리 → 애플리케이션 비밀번호 관리 → 생성/);
    assert.match(JSON.stringify(n0.steps), /IMAP\/SMTP 사용함/);
    assert.match(n0.source, /블로그/);
    const m0 = by(s0.json).microsoft;
    assert.equal(m0.ready, false);
    assert.match(m0.reason, /메일 · 캘린더를 읽는 기능이 아직 없습니다/);
    assert.equal(by(s0.json).custom.method, 'manual');

    // 클라이언트 있음 + 같은 공급자의 OAuth 계정 있음
    setOAuthClient(h.db, h.store, 'google', { client_id: CLIENT_ID, client_secret: CLIENT_SECRET }, 'test');
    addConnection(h.db, h.store, { name: '구글', preset: 'gmail', username: EMAIL }, 'test');
    const g1 = by((await call('GET', '/api/connection-services')).json).google;
    assert.equal(g1.ready, true);
    assert.deepEqual(g1.client, { has_id: true, has_secret: true });
    assert.equal(g1.existing_accounts, 1);
    assert.match(g1.note, /Personal 클라이언트는 만든 계정 하나만 로그인됩니다/);
    assert.equal(connectionServices(h.db, h.store).length, 4);

    // 한 번에 추가: 틀린 비밀번호 → 만들지 않음(기능별 실패)
    const bad = await call('POST', '/api/connections/quick', { preset: 'naver', username: USER, calendar: true, mail: true, secret: WRONG });
    assert.equal(bad.status, 200, JSON.stringify(bad.json));
    assert.equal(bad.json.ok, false);
    assert.equal(bad.json.tests.calendar.error.kind, 'auth');
    // 맞는 비밀번호
    const ok = await call('POST', '/api/connections/quick', { preset: 'naver', username: USER, calendar: true, mail: true, secret: PASS });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.ok, true);
    assert.equal(ok.json.connection.name, `네이버 ${USER}`);
    assert.equal(ok.json.check.mail.added, 2);
    // 다시 → 409
    const dup = await call('POST', '/api/connections/quick', { preset: 'naver', username: USER, calendar: true, mail: true, secret: 'FAKE-dup-pass-2' });
    assert.equal(dup.status, 409);
    assert.equal(h.conns().filter((c) => c.preset === 'naver').length, 1);
    // 입력 오류 → 400
    assert.equal((await call('POST', '/api/connections/quick', { preset: 'naver', username: '', calendar: true, mail: true, secret: PASS })).status, 400);

    await call('GET', '/api/events?limit=1000');
    h.db.run('PRAGMA wal_checkpoint(PASSIVE)');
    const events = JSON.stringify(listEvents(h.db, { limit: 10_000 }));
    for (const x of [PASS, WRONG, 'FAKE-dup-pass-2', CLIENT_SECRET]) {
      assert.deepEqual(filesContaining(h.dir, x), [], `DB · 파일에 없음: ${x}`);
      assert.equal(events.includes(x), false, `이벤트에 없음: ${x}`);
      assert.equal(bodies.some((b) => b.includes(x)), false, `API 응답에 없음: ${x}`);
    }
    assert.equal(bodies.slice(0, 2).some((b) => b.includes(CLIENT_ID)), false, '서비스 목록에 클라이언트 ID가 없다');
  } finally {
    await app.close();
    await h.done();
  }
});

test('API: 토큰을 주고 띄운 서버에서 한 번에 추가 · 서비스 목록은 토큰 없이 401', async () => {
  const h = await setup();
  const TOKEN = 'fake-api-token-quick-1';
  const app = createApp(h.db, { port: 0, token: TOKEN, webDir: join(h.dir, 'no-web'), secrets: h.store });
  const { port } = await app.listen();
  try {
    const r1 = await fetch(`http://127.0.0.1:${port}/api/connections/quick`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input()) });
    assert.equal(r1.status, 401);
    await r1.text();
    const r2 = await fetch(`http://127.0.0.1:${port}/api/connection-services`);
    assert.equal(r2.status, 401);
    await r2.text();
    assert.equal(h.conns().length, 0);
  } finally {
    await app.close();
    await h.done();
  }
});

// ───────────────────────── CLI ─────────────────────────

function cli(dir: string, env: Record<string, string>, args: string[]) {
  const bin = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', bin, ...args, '--home', dir], { env: { ...process.env, NO_COLOR: '1', IRIS_TEST: '1', ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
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

test('CLI: iris connect new naver --user … 가 표준 입력의 앱 비밀번호로 만든다. --password는 거절, 실패면 종료 코드 1, 출력에 비밀값 없음', async () => {
  const secretsFile = join(tmp('quick-secrets'), 'secrets.json');
  const h = await setup({ secretsFile });
  const env = { IRIS_SECRETS_FILE: secretsFile, IRIS_TEST_SERVERS: JSON.stringify({ naver: h.servers() }) };
  const run = async (args: string[], stdin?: string) => {
    const c = cli(h.dir, env, args);
    c.child.stdin.end(stdin ?? '');
    return { code: await c.exit, out: c.out };
  };
  const outs: string[] = [];
  try {
    const pw = await run(['connect', 'new', 'naver', '--user', USER, '--password', PASS]);
    outs.push(pw.out);
    assert.equal(pw.code, 1, pw.out);
    assert.match(pw.out, /명령줄 인자/);
    assert.equal(h.conns().length, 0);

    const noUser = await run(['connect', 'new', 'naver'], `${PASS}\n`);
    assert.equal(noUser.code, 1, noUser.out);
    assert.match(noUser.out, /--user/);

    const wrong = await run(['connect', 'new', 'naver', '--user', USER], `${WRONG}\n`);
    outs.push(wrong.out);
    assert.equal(wrong.code, 1, wrong.out);
    assert.match(wrong.out, /만들지 않았습니다/);
    assert.match(wrong.out, /캘린더/);
    assert.match(wrong.out, /메일/);
    assert.equal(h.conns().length, 0);
    assert.deepEqual(h.storeKeys(), []);

    const ok = await run(['connect', 'new', 'naver', '--user', USER], `${PASS}\n`);
    outs.push(ok.out);
    assert.equal(ok.code, 0, ok.out);
    assert.match(ok.out, /2단계 인증/, '준비 순서를 짧게');
    assert.match(ok.out, new RegExp(`네이버 ${USER}`));
    assert.match(ok.out, /캘린더 1개/);
    assert.match(ok.out, /메일 2통/);
    assert.equal(h.conns().length, 1);
    assert.equal(h.store.get(h.conns()[0]!.id), PASS);

    const again = await run(['connect', 'new', 'naver', '--user', USER], `FAKE-again-pass-7\n`);
    outs.push(again.out);
    assert.equal(again.code, 1, again.out);
    assert.match(again.out, /앱 비밀번호/);
    assert.equal(h.conns().length, 1);

    for (const x of [PASS, WRONG, 'FAKE-again-pass-7']) assert.equal(outs.some((o) => o.includes(x)), false, `CLI 출력에 없음: ${x}`);
  } finally {
    await h.done();
  }
});

test('CLI: iris connect new google — 붙여넣기 · 루프백으로 계정을 만들고 동기화 결과를 보인다. 같은 주소로 다시 하면 늘지 않는다. 클라이언트가 없으면 종료 코드 1', async () => {
  const secretsFile = join(tmp('quick-gsecrets'), 'secrets.json');
  const dir = tmp('quick-google');
  const db = openDb(dir);
  const store = new FileSecretStore(secretsFile);
  const op = new FakeOAuthServer({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, email: EMAIL });
  await op.start();
  const dav = new FakeCalDavServer({ username: 'unused', password: 'unused', bearer: (t) => op.accessTokens.has(t) });
  await dav.start();
  dav.addCalendar('personal', { name: '개인' });
  const imap = new WireImapServer(EMAIL, 'unused-pass');
  imap.xoauth2 = (_u, t) => op.accessTokens.has(t);
  imap.messages.push(wireMessage(1, '첫 메일', EMAIL));
  await imap.start();
  const env = {
    IRIS_SECRETS_FILE: secretsFile, IRIS_TEST_OAUTH_BASE: op.base,
    IRIS_TEST_SERVERS: JSON.stringify({ gmail: { caldav_host: '127.0.0.1', caldav_port: dav.port, caldav_security: 'none', imap_host: '127.0.0.1', imap_port: imap.port, imap_security: 'none', smtp_host: '127.0.0.1', smtp_port: 1, smtp_security: 'none' } }),
  };
  const outs: string[] = [];
  try {
    // 클라이언트 없음
    const none = cli(dir, env, ['connect', 'new', 'google']);
    none.child.stdin.end();
    assert.equal(await none.exit, 1, none.out);
    assert.match(none.out, /iris connect oauth-client google/);

    setOAuthClient(db, store, 'google', { client_id: CLIENT_ID, client_secret: CLIENT_SECRET }, 'test');
    // 붙여넣기 길
    const c = cli(dir, env, ['connect', 'new', 'google']);
    const m = await c.until(/(http:\/\/127\.0\.0\.1:\d+\/authorize\?\S+)/);
    await c.until(/붙여/);
    assert.match(c.out, /calendar/);
    assert.match(c.out, /mail\.google\.com/);
    const back = await op.authorize(m[1]!);
    c.child.stdin.write(`${back}\n`);
    assert.equal(await c.exit, 0, c.out);
    outs.push(c.out);
    assert.match(c.out, /새 계정/);
    assert.match(c.out, new RegExp(EMAIL.replace(/\./g, '\\.')));
    assert.match(c.out, /캘린더 1개/);
    assert.match(c.out, /메일 1통/);
    assert.equal(db.all('SELECT * FROM connections').length, 1);

    // 루프백 길 · 같은 주소 → 기존 계정에 넣음
    const c2 = cli(dir, env, ['connect', 'new', 'google', '--mail', 'off']);
    const m2 = await c2.until(/(http:\/\/127\.0\.0\.1:\d+\/authorize\?\S+)/);
    const back2 = await op.authorize(m2[1]!);
    await (await fetch(back2)).text();
    assert.equal(await c2.exit, 0, c2.out);
    outs.push(c2.out);
    assert.match(c2.out, /기존 계정/);
    assert.equal(db.all('SELECT * FROM connections').length, 1, '계정이 늘지 않는다');

    // 실패(동의하지 않음) → 종료 코드 1
    const c3 = cli(dir, env, ['connect', 'new', 'google']);
    const m3 = await c3.until(/(http:\/\/127\.0\.0\.1:\d+\/authorize\?\S+)/);
    const u3 = new URL(m3[1]!);
    const deny = `${u3.searchParams.get('redirect_uri')}/?error=access_denied&state=${u3.searchParams.get('state')}`;
    await (await fetch(deny)).text();
    assert.equal(await c3.exit, 1, c3.out);
    outs.push(c3.out);

    const secrets = [...op.issuedRefresh, ...op.issuedAccess, CLIENT_SECRET, new URL(back).searchParams.get('code')!, new URL(back2).searchParams.get('code')!];
    for (const x of secrets) assert.equal(outs.some((o) => o.includes(x)), false, `CLI 출력에 없음: ${x.slice(0, 8)}…`);
  } finally {
    await op.stop();
    await dav.stop();
    await imap.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// ───────────────────────── 에이전트 셸 ─────────────────────────

const CONNECT_CHANGES = [
  'iris connect new naver --user x',
  'iris connect new google',
  'iris connect add --name x --preset naver',
  'iris connect login 구글',
  'iris connect logout 구글',
  'iris connect secret 네이버',
  'iris connect oauth-client google --clear',
  'iris connect rm 네이버',
  'iris connect set 네이버 --enabled off',
  'iris --json connect logout 구글',
  'node bin/iris.mjs connect logout 구글',
  '/usr/local/bin/iris connect rm x',
  'cd /tmp && iris connect login x',
  'sh -c "iris connect logout x"',
  'echo hi; iris connect add --name y --preset custom',
];
const CONNECT_OK = ['iris connect', 'iris connect list', 'iris connect ls', 'iris connect show 구글', 'iris connect test 구글', 'iris calendar list', 'echo iris connect add', 'grep -rn "connect add" src', 'ls iris/', 'npm test', 'iris mail sync'];

test('차단: 에이전트 셸에서 iris connect의 바꾸는 하위 명령은 승인 방식과 상관없이 거부. list · show · test와 무관한 명령은 그대로', () => {
  for (const c of CONNECT_CHANGES) assert.ok(connectChange(c), c);
  for (const c of CONNECT_OK) assert.equal(connectChange(c), null, c);
  for (const c of CONNECT_OK) assert.equal(shellBlocked(c), null, c);
  assert.ok(shellBlocked('security find-generic-password -s iris.connect -w'), '키체인 읽기도 그대로 막는다');

  const bash = ALL_TOOLS.find((t) => t.spec.name === 'bash')!;
  const proc = ALL_TOOLS.find((t) => t.spec.name === 'process')!;
  const ctx = {} as any;
  for (const c of CONNECT_CHANGES) {
    for (const cls of [bash.classify({ command: c }, ctx), proc.classify({ action: 'start', command: c }, ctx), classifyCliTool('Bash', { command: c }, '/tmp'), classifyAcpTool({ name: 'run', kind: 'execute', rawInput: { CommandLine: c } }, '/tmp')]) {
      assert.ok(cls.blocked, `${c} → ${JSON.stringify(cls)}`);
      const d = decide({ mode: 'auto', unattended: false, tool: 'bash', kind: cls.kind, touchesHome: false, allow: [`exact:bash:${JSON.stringify({ command: c })}`, 'kind:bash:exec'], exact: `bash:${JSON.stringify({ command: c })}`, blocked: cls.blocked });
      assert.equal(d.action, 'deny', c);
      assert.match((d as { reason: string }).reason, /연결 계정의 추가 · 로그인 · 로그아웃은 사용자가 화면이나 터미널에서 직접 합니다/);
    }
  }
  for (const c of CONNECT_OK) {
    assert.equal(bash.classify({ command: c }, ctx).blocked, undefined, c);
    assert.equal(classifyCliTool('Bash', { command: c }, '/tmp').blocked, undefined, c);
  }
  // 앞 시도 리뷰: 환경 변수 대입 접두사, connect 앞뒤의 값 옵션
  const bypass = [
    'IRIS_HOME=/tmp/h iris connect logout 구글',
    'env FOO=1 iris connect rm x',
    'env FOO=1 BAR="a b" iris connect login x',
    'A=1 B=2 node bin/iris.mjs connect secret x',
    'cd /tmp && IRIS_HOME=/tmp/h iris connect add --name y',
    'iris connect --home /tmp/h logout 구글',
    'iris connect --user u new naver',
    'iris --home /tmp/h connect rm x',
    'iris --home /tmp/h --json connect --user u --calendar on new naver',
    'iris connect --json logout 구글',
    'iris connect --name=x add',
  ];
  for (const c of bypass) {
    assert.ok(connectChange(c), c);
    assert.ok(bash.classify({ command: c }, ctx).blocked, c);
    assert.ok(classifyCliTool('Bash', { command: c }, '/tmp').blocked, c);
  }
  for (const c of ['echo iris connect add', 'echo FOO=1 iris connect add', 'iris connect show add', 'iris connect --json show add', 'IRIS_HOME=/tmp/h iris connect list', 'iris connect --home /tmp/h test 구글', 'env FOO=1 iris connect show x', 'iris --home /tmp/h connect list']) {
    assert.equal(connectChange(c), null, c);
    assert.equal(shellBlocked(c), null, c);
  }
  // 2회차 리뷰: 긴 환경 변수 대입 뒤에 iris가 없으면 백트래킹 없이 곧바로 null
  const long = [
    'IRIS_HOME=/Users/someone/.iris/worktrees/t_abcdefgh_ijklmnop_qrstuvwx ls',
    'NODE_OPTIONS=--max-old-space-size=4096-and-a-longer-tail-value-here npm test',
    `X=${'a'.repeat(200)} ls`,
    `X=${'ab'.repeat(100)}"q"'r'${'c'.repeat(100)} echo`,
    `X=${'a'.repeat(200)}`,
  ];
  for (const c of long) {
    const t0 = Date.now();
    assert.equal(connectChange(c), null, c);
    assert.equal(shellBlocked(c), null, c);
    assert.equal(bash.classify({ command: c }, ctx).blocked, undefined, c);
    assert.ok(Date.now() - t0 < 200, `느림: ${c}`);
  }
  assert.ok(connectChange(`X=${'a'.repeat(200)} iris connect rm x`));
  // 키체인 읽기의 거부 글은 그대로
  const k = decide({ mode: 'auto', unattended: false, tool: 'bash', kind: 'exec', touchesHome: false, allow: [], exact: 'x', blocked: shellBlocked('security find-generic-password -w')! });
  assert.match((k as { reason: string }).reason, /키체인/);
});
