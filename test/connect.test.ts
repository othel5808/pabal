// 연결 계정(캘린더 · 메일 서버에 붙을 계정, 여러 개) + 비밀값 보관소 + CLI · API + 에이전트 셸의 키체인 읽기 차단.
// 이 단계에서는 어떤 서버에도 접속하지 않는다. 비밀값은 실제 키체인이 아니라 메모리 · 파일(시험 전용) 보관소에 둔다.
// 실제 키체인 시험은 IRIS_TEST_KEYCHAIN=1 일 때만 돈다(서비스 이름 iris.connect.test, 끝나면 지운다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmp, world } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { openDb } from '../src/core/db.ts';
import { listEvents } from '../src/core/events.ts';
import { createApp } from '../src/server/server.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createSession, enqueueTurn, allMessages } from '../src/core/sessions.ts';
import { SessionRunner } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import { classifyCliTool, classifyAcpTool } from '../src/agent/cli-approve.ts';
import { ALL_TOOLS } from '../src/agent/toolset.ts';
import { keychainRead } from '../src/agent/tools.ts';
import { decide } from '../src/agent/permissions.ts';
import { ensureShims, workerEnv } from '../src/engine/guard.ts';
import { sh } from '../src/engine/exec.ts';
import { addConnection, listConnections, getConnection, updateConnection, removeConnection, setConnectionSecret, clearConnectionSecret, DEFAULT_PERMISSIONS, PRESETS } from '../src/connect/accounts.ts';
import { MemorySecretStore, FileSecretStore, KeychainSecretStore, checkSecret, type SecretStore } from '../src/connect/secrets.ts';

/** 알아볼 수 있는 가짜 비밀값. DB 파일 · 이벤트 · 응답 · 출력에서 이 글자를 찾는다. */
const FAKE = 'FAKE-s3cret-ZQX7-never-print';
const FAKE2 = 'FAKE-s3cret-other-KWJ9';

function home(store: SecretStore = new MemorySecretStore()) {
  const dir = tmp('connect');
  const db = openDb(dir);
  return { db, dir, store, done: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

/** 폴더 안 모든 파일(DB · WAL 포함)의 바이트에서 글자를 찾는다. */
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

test('연결 계정: 여러 개(같은 미리 설정 둘 포함)를 추가 · 목록 · 고치기 · 지우기, 표시 이름은 겹치지 않는다', () => {
  const h = home();
  try {
    const a = addConnection(h.db, h.store, { name: '네이버 개인', preset: 'naver', username: 'fake-user-a' }, 'user:cli');
    const b = addConnection(h.db, h.store, { name: '네이버 일', preset: 'naver', username: 'fake-user-b', calendar: false }, 'user:cli');
    const c = addConnection(h.db, h.store, { name: '회사 서버', preset: 'custom', mail: true, calendar: false, imap_host: 'imap.example.test', imap_port: 993, imap_security: 'tls', smtp_host: 'smtp.example.test', smtp_port: 587, smtp_security: 'starttls' }, 'user:cli');
    assert.notEqual(a.id, b.id);
    // 미리 설정이 서버 주소를 채운다
    assert.deepEqual([a.imap_host, a.imap_port, a.imap_security, a.smtp_host, a.caldav_host], [PRESETS.naver.imap!.host, PRESETS.naver.imap!.port, 'tls', PRESETS.naver.smtp!.host, PRESETS.naver.caldav!.host]);
    assert.deepEqual([a.mail, a.calendar, b.mail, b.calendar], [true, true, true, false]);
    assert.deepEqual([a.auth, a.status, a.has_secret], ['app_password', 'login_required', false], '비밀값이 없으면 로그인 필요');
    assert.deepEqual([c.preset, c.smtp_port, c.smtp_security, c.caldav_host], ['custom', 587, 'starttls', null]);

    // 이름 겹침 거부(앞뒤 공백 · 대소문자 무시)
    assert.throws(() => addConnection(h.db, h.store, { name: ' 네이버 개인 ', preset: 'naver' }, 'user:cli'), /이미 있는 이름/);
    assert.throws(() => addConnection(h.db, h.store, { name: '', preset: 'naver' }, 'user:cli'), /이름/);
    assert.throws(() => addConnection(h.db, h.store, { name: 'x', preset: 'yahoo' as any }, 'user:cli'), /미리 설정/);
    // 직접 입력은 켠 기능의 서버 주소가 있어야 한다
    assert.throws(() => addConnection(h.db, h.store, { name: 'y', preset: 'custom', mail: true, calendar: false }, 'user:cli'), /IMAP/);
    assert.throws(() => addConnection(h.db, h.store, { name: 'y', preset: 'naver', mail: false, calendar: false }, 'user:cli'), /하나는/);
    assert.throws(() => addConnection(h.db, h.store, { name: 'y', preset: 'custom', calendar: false, imap_host: 'a.test', imap_port: 70000, smtp_host: 'b.test' }, 'user:cli'), /포트/);
    // 암호화 없는 연결은 이 컴퓨터 안(가짜 서버)에만
    assert.throws(() => addConnection(h.db, h.store, { name: 'y', preset: 'custom', calendar: false, imap_host: 'mail.example.test', imap_security: 'none', smtp_host: 'b.test' }, 'user:cli'), /암호화/);
    const local = addConnection(h.db, h.store, { name: '가짜 서버', preset: 'custom', mail: false, calendar: true, caldav_host: '127.0.0.1', caldav_port: 5232, caldav_security: 'none' }, 'user:cli');
    assert.equal(local.caldav_security, 'none');

    assert.deepEqual(listConnections(h.db, h.store).map((r) => r.name), ['가짜 서버', '네이버 개인', '네이버 일', '회사 서버']);

    // 고치기: 이름으로도 ID로도 찾는다
    const b2 = updateConnection(h.db, h.store, '네이버 일', { calendar: true, username: 'fake-user-b2', smtp_port: 587, smtp_security: 'starttls' }, 'user:cli');
    assert.deepEqual([b2.id, b2.calendar, b2.username, b2.smtp_port, b2.smtp_security], [b.id, true, 'fake-user-b2', 587, 'starttls']);
    assert.ok(b2.updated_at >= b2.created_at);
    assert.throws(() => updateConnection(h.db, h.store, b.id, { name: '네이버 개인' }, 'user:cli'), /이미 있는 이름/);
    const renamed = updateConnection(h.db, h.store, b.id, { name: '네이버 업무' }, 'user:cli');
    assert.equal(getConnection(h.db, h.store, '네이버 업무').id, renamed.id);
    // 꺼 둠 · 다시 켬
    assert.equal(updateConnection(h.db, h.store, a.id, { enabled: false }, 'user:cli').status, 'disabled');
    assert.equal(updateConnection(h.db, h.store, a.id, { enabled: true }, 'user:cli').status, 'login_required');

    removeConnection(h.db, h.store, '회사 서버', 'user:cli');
    assert.throws(() => getConnection(h.db, h.store, c.id), /찾을 수 없/);
    assert.equal(listConnections(h.db, h.store).length, 3);

    const types = listEvents(h.db).map((e) => e.type);
    assert.ok(types.includes('connect.added') && types.includes('connect.updated') && types.includes('connect.removed'));
    assert.equal(listEvents(h.db).some((e) => /fake-user/.test(e.message)), false, '이벤트 글에 아이디를 넣지 않는다');
  } finally {
    h.done();
  }
});

test('연결 계정: Gmail 미리 설정 — 기본은 OAuth(캘린더 주소까지 채움, 5b단계). 캘린더(CalDAV)는 OAuth만 되므로 앱 비밀번호로는 메일만', () => {
  const h = home();
  try {
    const d = addConnection(h.db, h.store, { name: 'gmail 기본', preset: 'gmail' }, 'user:cli');
    assert.deepEqual([d.auth, d.mail, d.calendar, d.caldav_host, d.imap_host, d.smtp_host], ['oauth', true, true, 'apidata.googleusercontent.com', 'imap.gmail.com', 'smtp.gmail.com']);
    const g = addConnection(h.db, h.store, { name: 'gmail 1', preset: 'gmail', auth: 'app_password' }, 'user:cli');
    assert.deepEqual([g.imap_host, g.imap_port, g.smtp_host, g.mail, g.calendar], ['imap.gmail.com', 993, 'smtp.gmail.com', true, false]);
    assert.throws(() => addConnection(h.db, h.store, { name: 'gmail 2', preset: 'gmail', auth: 'app_password', calendar: true }, 'user:cli'), /OAuth/);
    const g2 = addConnection(h.db, h.store, { name: 'gmail 2', preset: 'gmail', auth: 'oauth', calendar: true }, 'user:cli');
    assert.deepEqual([g2.auth, g2.calendar, g2.caldav_host], ['oauth', true, 'apidata.googleusercontent.com']);
  } finally {
    h.done();
  }
});

test('연결 계정: 쓰기 권한 기본값(내 일정 만들기 · 고치기는 자동, 초대 · 일정 지우기 · 메일 보내기 · 지우기는 승인)과 계정별 변경', () => {
  const h = home();
  try {
    assert.deepEqual(DEFAULT_PERMISSIONS, { event_create: 'auto', event_update: 'auto', event_invite: 'approve', event_delete: 'approve', mail_draft: 'auto', mail_send: 'approve', mail_delete: 'approve' });
    const a = addConnection(h.db, h.store, { name: 'a', preset: 'naver' }, 'user:cli');
    const b = addConnection(h.db, h.store, { name: 'b', preset: 'naver', permissions: { mail_send: 'deny' } }, 'user:cli');
    assert.deepEqual(a.permissions, DEFAULT_PERMISSIONS);
    assert.deepEqual(b.permissions, { ...DEFAULT_PERMISSIONS, mail_send: 'deny' });
    const a2 = updateConnection(h.db, h.store, 'a', { permissions: { event_delete: 'deny', event_create: 'approve' } }, 'user:cli');
    assert.deepEqual(a2.permissions, { ...DEFAULT_PERMISSIONS, event_delete: 'deny', event_create: 'approve' });
    // 지우기 · 초대를 승인 없이로 푸는 설정은 없다(7단계 사용자 결정)
    assert.throws(() => updateConnection(h.db, h.store, 'a', { permissions: { event_delete: 'auto' } }, 'user:cli'), /승인 없이/);
    assert.deepEqual(getConnection(h.db, h.store, 'b').permissions, { ...DEFAULT_PERMISSIONS, mail_send: 'deny' }, '다른 계정은 그대로');
    assert.throws(() => updateConnection(h.db, h.store, 'a', { permissions: { mail_send: 'yes' as any } }, 'user:cli'), /auto \| approve \| deny/);
    assert.throws(() => updateConnection(h.db, h.store, 'a', { permissions: { launch: 'auto' } as any }, 'user:cli'), /모르는 권한/);
    // 기본값으로 되돌리기
    assert.deepEqual(updateConnection(h.db, h.store, 'a', { permissions: 'default' }, 'user:cli').permissions, DEFAULT_PERMISSIONS);
  } finally {
    h.done();
  }
});

test('비밀값: 보관소에만 들어가고, 넣으면 정상 · 빼면 로그인 필요, 계정을 지우면 보관소의 비밀값도 지워진다. DB 파일 · 이벤트에 없다', () => {
  const h = home();
  try {
    const a = addConnection(h.db, h.store, { name: 'a', preset: 'naver', username: 'fake-user' }, 'user:cli');
    const b = addConnection(h.db, h.store, { name: 'b', preset: 'naver' }, 'user:cli');
    const a2 = setConnectionSecret(h.db, h.store, 'a', `  ${FAKE}\n`, 'user:cli');
    setConnectionSecret(h.db, h.store, 'b', FAKE2, 'user:cli');
    assert.deepEqual([a2.status, a2.has_secret], ['ok', true]);
    assert.equal(h.store.get(a.id), FAKE, '앞뒤 공백 · 줄바꿈은 떼고 넣는다');
    assert.equal(JSON.stringify(a2).includes(FAKE), false, '돌려주는 값에 비밀값이 없다');
    assert.equal(JSON.stringify(listConnections(h.db, h.store)).includes(FAKE), false);

    // 꺼 둔 계정은 비밀값을 넣어도 꺼 둠 그대로
    updateConnection(h.db, h.store, 'b', { enabled: false }, 'user:cli');
    assert.equal(setConnectionSecret(h.db, h.store, 'b', FAKE2, 'user:cli').status, 'disabled');

    // 비밀값 검사: 빈 값 · 줄바꿈 · 너무 긴 값 · 글자가 아닌 값은 거부, 오류 글에 값이 없다
    for (const bad of ['', '   ', 'a\nb', 'x'.repeat(1801), 'pass\u0001word', '비밀번호']) {
      assert.throws(() => setConnectionSecret(h.db, h.store, 'a', bad, 'user:cli'), (e: Error) => /비밀값/.test(e.message) && (bad.trim().length < 3 || !e.message.includes(bad.trim())));
    }
    assert.throws(() => checkSecret(`${FAKE}\n${FAKE}`), (e: Error) => !e.message.includes(FAKE));

    clearConnectionSecret(h.db, h.store, 'a', 'user:cli');
    assert.deepEqual([getConnection(h.db, h.store, 'a').status, h.store.has(a.id)], ['login_required', false]);
    setConnectionSecret(h.db, h.store, 'a', FAKE, 'user:cli');

    removeConnection(h.db, h.store, 'a', 'user:cli');
    assert.equal(h.store.has(a.id), false, '지우면 보관소의 비밀값도 지워진다');
    assert.equal(h.store.get(b.id), FAKE2, '다른 계정의 비밀값은 그대로');

    // 보관소에서 지우지 못하면 계정도 지우지 않는다(키체인에 고아 항목이 남지 않게)
    const broken: SecretStore = { kind: 'broken', get: () => null, has: () => true, set: () => {}, delete: () => { throw new Error('보관소 오류'); } };
    assert.throws(() => removeConnection(h.db, broken, 'b', 'user:cli'), /보관소 오류/);
    assert.equal(getConnection(h.db, h.store, 'b').id, b.id);

    const events = JSON.stringify(listEvents(h.db, { limit: 1000 }));
    assert.equal(events.includes(FAKE) || events.includes(FAKE2), false, '이벤트에 비밀값이 없다');
    assert.ok(listEvents(h.db).some((e) => e.type === 'connect.secret_set'));
    h.db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    assert.deepEqual([...filesContaining(h.dir, FAKE), ...filesContaining(h.dir, FAKE2)], [], 'DB 파일(WAL 포함) 어디에도 비밀값이 없다');
    // 비밀값을 넣을 열이 아예 없다
    const cols = h.db.all("SELECT name FROM pragma_table_info('connections')").map((r) => r.name as string);
    assert.equal(cols.some((c) => /secret|password|token/i.test(c)), false, cols.join(','));
  } finally {
    h.done();
  }
});

test('비밀값 보관소: 파일 보관소는 시험에서만 열린다, 키체인 항목 이름은 연결 ID(이메일 아님)', () => {
  const dir = tmp('secrets');
  try {
    const f = new FileSecretStore(join(dir, 's.json'));
    f.set('cn_abc', FAKE);
    assert.equal(new FileSecretStore(join(dir, 's.json')).get('cn_abc'), FAKE);
    assert.equal(f.delete('cn_abc'), true);
    assert.equal(f.delete('cn_abc'), false);
    const saved = process.env.IRIS_TEST;
    process.env.IRIS_TEST = '0';
    try {
      assert.throws(() => new FileSecretStore(join(dir, 'x.json')), /시험/);
    } finally {
      process.env.IRIS_TEST = saved;
    }
    const k = new KeychainSecretStore();
    assert.equal(k.service, 'iris.connect');
    assert.throws(() => k.has('someone@example.com'), /연결 ID/, '이메일 같은 값은 항목 이름으로 받지 않는다');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('실제 macOS 키체인(서비스 iris.connect.test): 값을 명령줄 인자로 넘기지 않고 넣고 · 읽고 · 지운다', { skip: process.env.IRIS_TEST_KEYCHAIN === '1' ? false : '실제 키체인 시험은 IRIS_TEST_KEYCHAIN=1 일 때만 돈다(기본 npm test에서는 건너뜀)' }, () => {
  const k = new KeychainSecretStore('iris.connect.test');
  const id = `cn_test${process.pid}`;
  const seen: string[][] = [];
  k.onSpawn = (args) => seen.push(args);
  try {
    assert.equal(k.has(id), false);
    k.set(id, FAKE);
    assert.equal(k.has(id), true);
    assert.equal(k.get(id), FAKE);
    const long = `${FAKE}-${'L'.repeat(1700)}`;
    k.set(id, long);
    assert.equal(k.get(id), long, '128바이트 넘는 값(갱신 토큰 크기)도 잘리지 않는다');
    assert.ok(seen.length > 0);
    assert.equal(seen.some((args) => args.some((a) => a.includes(FAKE) || a.includes(Buffer.from(FAKE).toString('hex')))), false, '어느 명령줄 인자에도 비밀값(또는 그 16진수)이 없다');
    assert.equal(k.delete(id), true);
    assert.equal(k.has(id), false);
    assert.equal(k.delete(id), false);
  } finally {
    try {
      k.delete(id);
    } catch {}
  }
});

test('연결 계정 CLI: add(같은 미리 설정 둘) · list · show · set · secret(표준 입력 한 줄) · rm — 출력에 비밀값이 없다', () => {
  const dir = tmp('connect-cli');
  const sdir = tmp('connect-cli-secrets');
  const bin = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
  const secrets = join(sdir, 'secrets.json');
  const outs: string[] = [];
  const iris = (args: string[], input?: string) => {
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', bin, ...args, '--home', dir], { encoding: 'utf8', input, env: { ...process.env, NO_COLOR: '1', IRIS_SECRETS_FILE: secrets } });
    outs.push(r.stdout, r.stderr);
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  try {
    const a = iris(['connect', 'add', '--name', '네이버 개인', '--preset', 'naver', '--user', 'fake-user-a', '--json']);
    assert.equal(a.code, 0, a.err);
    const A = JSON.parse(a.out);
    assert.deepEqual([A.name, A.preset, A.username, A.mail, A.calendar, A.status, A.has_secret], ['네이버 개인', 'naver', 'fake-user-a', true, true, 'login_required', false]);
    const b = iris(['connect', 'add', '--name', '네이버 일', '--preset', 'naver', '--calendar', 'off', '--smtp', 'smtp.naver.com:587', '--smtp-security', 'starttls', '--perm', 'mail_send=deny', '--json']);
    assert.equal(b.code, 0, b.err);
    const B = JSON.parse(b.out);
    assert.deepEqual([B.calendar, B.smtp_port, B.smtp_security, B.permissions.mail_send], [false, 587, 'starttls', 'deny']);
    assert.equal(iris(['connect', 'add', '--name', '네이버 개인', '--preset', 'naver']).code, 1, '이름 겹침 거부');
    const c = iris(['connect', 'add', '--name', '사내', '--preset', 'custom', '--calendar', 'off', '--imap', 'imap.example.test', '--smtp', 'smtp.example.test:2525', '--smtp-security', 'starttls']);
    assert.equal(c.code, 0, c.err);
    assert.equal(iris(['connect', 'add', '--name', 'x', '--preset', 'naver', '--password', FAKE]).code, 1, '비밀값을 인자로 받지 않는다');

    // 비밀값: 터미널이 아니면 표준 입력 한 줄
    const s = iris(['connect', 'secret', '네이버 개인'], `${FAKE}\nignored-second-line\n`);
    assert.equal(s.code, 0, s.err);
    assert.equal(JSON.parse(readFileSync(secrets, 'utf8'))[A.id], FAKE);
    assert.equal(iris(['connect', 'secret', '네이버 일'], '\n').code, 1, '빈 값은 거부');

    const list = iris(['connect', 'list']);
    assert.equal(list.code, 0, list.err);
    assert.match(list.out, /네이버 개인/);
    assert.match(list.out, /네이버 일/);
    assert.match(list.out, /사내/);
    assert.match(list.out, /있음/);
    assert.match(list.out, /없음/);
    const show = iris(['connect', 'show', '네이버 개인']);
    assert.equal(show.code, 0, show.err);
    assert.match(show.out, /imap\.naver\.com:993/);
    assert.match(show.out, /비밀값: 있음/);
    assert.match(show.out, /메일 보내기/);
    const showJson = JSON.parse(iris(['connect', 'show', '네이버 개인', '--json']).out);
    assert.equal(showJson.has_secret, true);
    assert.equal(showJson.status, 'ok');

    const set = iris(['connect', 'set', '네이버 일', '--calendar', 'on', '--perm', 'event_delete=deny', '--name', '네이버 업무', '--json']);
    assert.equal(set.code, 0, set.err);
    const S = JSON.parse(set.out);
    assert.deepEqual([S.name, S.calendar, S.permissions.event_delete, S.permissions.mail_send], ['네이버 업무', true, 'deny', 'deny']);
    assert.equal(iris(['connect', 'set', '네이버 업무', '--enabled', 'off', '--json']).code, 0);
    assert.equal(JSON.parse(iris(['connect', 'show', '네이버 업무', '--json']).out).status, 'disabled');

    const rm = iris(['connect', 'rm', '네이버 개인']);
    assert.equal(rm.code, 0, rm.err);
    assert.equal(A.id in JSON.parse(readFileSync(secrets, 'utf8')), false, 'rm 은 보관소의 비밀값도 지운다');
    assert.deepEqual(JSON.parse(iris(['connect', 'list', '--json']).out).map((r: Row) => r.name), ['네이버 업무', '사내']);

    const help = iris(['help']);
    assert.match(help.out, /iris connect add/);
    assert.match(help.out, /iris connect secret/);

    assert.equal(outs.join('\n').includes(FAKE), false, 'CLI 출력 어디에도 비밀값이 없다');
    const db = openDb(dir);
    try {
      assert.equal(JSON.stringify(listEvents(db, { limit: 1000 })).includes(FAKE), false);
      db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } finally {
      db.close();
    }
    assert.deepEqual(filesContaining(dir, FAKE), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(sdir, { recursive: true, force: true });
  }
});

test('연결 계정 HTTP API: 목록 · 추가 · 고치기 · 지우기, 비밀값은 넣기만 되고 읽어 주는 경로가 없다', async () => {
  const w = world();
  const store = new MemorySecretStore();
  const app = createApp(w.db, { port: 0, token: 'secret-token', webDir: join(w.db.home, 'no-web'), secrets: store });
  const { port } = await app.listen();
  const bodies: string[] = [];
  const call = async (method: string, path: string, body?: unknown, auth = true) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(auth ? { authorization: 'Bearer secret-token' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text();
    bodies.push(text);
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  try {
    assert.equal((await call('GET', '/api/connections', undefined, false)).status, 401, '기존 API와 같은 인증');
    const a = await call('POST', '/api/connections', { name: '네이버 1', preset: 'naver', username: 'fake-a' });
    assert.equal(a.status, 200, JSON.stringify(a.json));
    const b = await call('POST', '/api/connections', { name: '네이버 2', preset: 'naver', calendar: false, permissions: { mail_send: 'deny' } });
    assert.equal(b.status, 200);
    assert.equal((await call('POST', '/api/connections', { name: '네이버 1', preset: 'naver' })).status, 409);
    const withSecret = await call('POST', '/api/connections', { name: '네이버 3', preset: 'naver', password: FAKE });
    assert.equal(withSecret.status, 400, '추가 · 고치기에 비밀값을 실어 보내면 거부');
    assert.equal(JSON.stringify(withSecret.json).includes(FAKE), false);

    const put = await call('PUT', `/api/connections/${a.json.id}/secret`, { secret: FAKE });
    assert.equal(put.status, 200, JSON.stringify(put.json));
    assert.deepEqual([put.json.has_secret, put.json.status], [true, 'ok']);
    assert.equal(store.get(a.json.id), FAKE);
    assert.equal((await call('GET', `/api/connections/${a.json.id}/secret`)).status, 404, '읽어 주는 경로는 없다');

    const list = await call('GET', '/api/connections');
    assert.deepEqual(list.json.map((r: Row) => [r.name, r.has_secret]), [['네이버 1', true], ['네이버 2', false]]);
    const one = await call('GET', `/api/connections/${encodeURIComponent('네이버 2')}`);
    assert.equal(one.json.permissions.mail_send, 'deny');

    const patched = await call('PATCH', `/api/connections/${b.json.id}`, { calendar: true, permissions: { event_delete: 'deny' }, enabled: false });
    assert.equal(patched.status, 200, JSON.stringify(patched.json));
    assert.deepEqual([patched.json.calendar, patched.json.permissions.event_delete, patched.json.permissions.mail_send, patched.json.status], [true, 'deny', 'deny', 'disabled']);

    assert.equal((await call('DELETE', `/api/connections/${a.json.id}/secret`)).json.has_secret, false);
    await call('PUT', `/api/connections/${a.json.id}/secret`, { secret: FAKE });
    assert.equal((await call('PUT', `/api/connections/${a.json.id}/secret`, { secret: 'a\nb' })).status, 400);
    assert.deepEqual((await call('DELETE', `/api/connections/${a.json.id}`)).json, { ok: true });
    assert.equal(store.has(a.json.id), false, '지우면 비밀값도 지워진다');
    assert.equal((await call('GET', `/api/connections/${a.json.id}`)).status, 404);

    const events = await call('GET', '/api/events?limit=1000');
    assert.equal(bodies.join('\n').includes(FAKE), false, 'API 응답(이벤트 포함) 어디에도 비밀값이 없다');
    assert.ok(events.json.some((e: Row) => e.type === 'connect.secret_set'));
  } finally {
    await app.close();
    w.cleanup();
  }
});

// ───────────────────────── 에이전트 셸의 키체인 읽기 차단 ─────────────────────────

const KEYCHAIN_READS = [
  'security find-generic-password -s iris.connect -a cn_x -w',
  'security find-internet-password -s example.test -g',
  '/usr/bin/security find-generic-password -s iris.connect -w',
  'security dump-keychain -d',
  'security -i',
  'security -q -i',
  'echo "find-generic-password -s iris.connect -w" | security -i',
  'security -p "> "',
  'cd /tmp && security find-generic-password -s x',
  'sh -c "security find-generic-password -s iris.connect -w"',
  'x=$(security find-generic-password -w -s iris.connect)',
];
const NOT_KEYCHAIN = ['security list-keychains', 'security help', 'security show-keychain-info', 'npm run security-check', 'grep -rn security src', 'echo find-generic-password', 'ls security/'];

test('차단: 키체인을 읽는 security 명령은 에이전트 셸에서 승인 방식과 상관없이 거부된다. 무관한 명령은 그대로', () => {
  for (const c of KEYCHAIN_READS) assert.ok(keychainRead(c), c);
  for (const c of NOT_KEYCHAIN) assert.equal(keychainRead(c), null, c);

  const bash = ALL_TOOLS.find((t) => t.spec.name === 'bash')!;
  const proc = ALL_TOOLS.find((t) => t.spec.name === 'process')!;
  const ctx = {} as any;
  for (const c of KEYCHAIN_READS) {
    for (const cls of [bash.classify({ command: c }, ctx), proc.classify({ action: 'start', command: c }, ctx), classifyCliTool('Bash', { command: c }, '/tmp'), classifyAcpTool({ name: 'run', kind: 'execute', rawInput: { CommandLine: c } }, '/tmp')]) {
      assert.ok(cls.blocked, `${c} → ${JSON.stringify(cls)}`);
      const d = decide({ mode: 'auto', unattended: false, tool: 'bash', kind: cls.kind, touchesHome: false, allow: [`exact:bash:${JSON.stringify({ command: c })}`, 'kind:bash:exec'], exact: `bash:${JSON.stringify({ command: c })}`, blocked: cls.blocked });
      assert.equal(d.action, 'deny', c);
      assert.match((d as { reason: string }).reason, /키체인/);
    }
  }
  for (const c of NOT_KEYCHAIN) {
    const cls = bash.classify({ command: c }, ctx);
    assert.equal(cls.blocked, undefined, c);
  }
  assert.equal(decide({ mode: 'auto', unattended: false, tool: 'bash', kind: 'exec', touchesHome: false, allow: [], exact: 'x' }).action, 'allow', '차단이 없으면 예전과 같다');
});

test('차단: 에이전트 대화에서 자동 방식이어도 키체인 읽기 명령은 실행되지 않고 묻지도 않는다', async () => {
  const w = world();
  const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: 'auto' }, 't');
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  const settle = async () => {
    const end = Date.now() + 8000;
    while (runner.active.size || w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n) {
      if (Date.now() > end) throw new Error('시간 초과');
      runner.tick();
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  try {
    setFakeScript(acc.id, [
      { tools: [{ name: 'bash', input: { command: 'security find-generic-password -s iris.connect.test -a cn_none -w > leaked.txt' } }, { name: 'bash', input: { command: 'echo ok' } }] },
      { text: '끝' },
    ]);
    const s = createSession(w.db, { profile: prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(w.db, s.id, '키체인 읽어 봐', 'user:test');
    await settle();
    const results = allMessages(w.db, s.id).flatMap((m) => (m.content as Row[]).filter((b) => b.type === 'tool_result'));
    assert.equal(results[0]!.is_error, true);
    assert.match(String(results[0]!.content), /키체인/);
    assert.match(String(results[1]!.content), /ok/, '다른 명령은 그대로 된다');
    assert.equal(w.db.get<{ n: number }>("SELECT count(*) AS n FROM inbox WHERE kind = 'tool_approval'")!.n, 0, '묻지 않고 거부');
    assert.equal(readdirSync(w.repo).includes('leaked.txt'), false, '명령이 실행되지 않았다');
  } finally {
    w.cleanup();
  }
});

test('차단: 작업자 환경의 security 대리 스크립트가 키체인 읽기 하위 명령을 막고, 무관한 하위 명령은 진짜 security로 넘긴다', async () => {
  const w = world();
  try {
    ensureShims(w.db.home);
    const env = workerEnv(w.db.home, w.repo);
    for (const c of ['security find-generic-password -s iris.connect.test -a cn_none -w', 'security find-internet-password -s example.test', 'security dump-keychain', 'security -i </dev/null', 'security -q -i </dev/null', 'security -p x </dev/null']) {
      const r = await sh(c, { cwd: w.repo, env });
      assert.equal(r.code, 97, `${c}: ${r.output}`);
      assert.match(r.output, /키체인/);
    }
    // 서비스 이름이 없거나, 하나라도 "Claude Code"로 시작하지 않으면 막는다.
    for (const c of ['security find-generic-password -a someone -w', 'security find-generic-password -siris.connect -w', 'security find-generic-password -s "Claude Code-x" -s iris.connect -w', 'security find-generic-password -w -s']) {
      const r = await sh(c, { cwd: w.repo, env });
      assert.equal(r.code, 97, `${c}: ${r.output}`);
    }
    if (process.platform === 'darwin') {
      const ok = await sh('security help >/dev/null 2>&1; echo "code=$?"', { cwd: w.repo, env });
      assert.match(ok.output, /code=0/, '무관한 하위 명령은 그대로 된다');
      // Claude Code CLI가 자기 로그인을 읽는 모양은 지나간다(없는 항목이라 진짜 security가 "찾지 못함"으로 끝난다 — 97이 아니다).
      for (const c of ['security find-generic-password -a nobody-iris-test -w -s "Claude Code-credentials-iris-test"', 'security find-generic-password -a nobody-iris-test -w "-sClaude Code-iris-test"']) {
        const r = await sh(`${c} >/dev/null 2>&1; echo "code=$?"`, { cwd: w.repo, env });
        assert.doesNotMatch(r.output, /code=97/, `${c}: ${r.output}`);
        assert.match(r.output, /code=\d+/);
      }
    }
  } finally {
    w.cleanup();
  }
});
