// imapflow를 실제로 부르는 부분(realImapConnect)을 한 번 태운다: node:net으로 띄운 최소 IMAP 서버(test/fake-imap-server.ts, 127.0.0.1, 암호화 없음).
// 로그인 · 메일함 목록 · 읽기 전용으로 열기(EXAMINE) · UID 검색 · 가져오기(BODY.PEEK) → 사본에 저장. 틀린 비밀번호 · 닫힌 포트의 오류 가름도 실제 imapflow 오류로 본다.
// 이 서버는 실제 IMAP 서버의 일부만 흉내 낸다(TLS · STARTTLS · CONDSTORE · 여러 부분 메일 없음). 실제 계정 확인은 사용자의 `iris connect test`로 한다.
// 아이디 · 비밀값 · 메일은 모두 지어낸 것이다. 이 컴퓨터 밖으로 접속하지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { rmSync } from 'node:fs';
import { tmp } from './helpers.ts';
import { openDb } from '../src/core/db.ts';
import { addConnection, setConnectionSecret, getConnection } from '../src/connect/accounts.ts';
import { MemorySecretStore } from '../src/connect/secrets.ts';
import { syncMail, listMail, getMail, testMailConnection } from '../src/connect/mail.ts';
import { WireImapServer } from './fake-imap-server.ts';

const USER = 'wire@example.test';
const PASS = 'FAKE-wire-pass-42';
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

function message(uid: number, subject: string, text: string, ago: number, flags: string[] = []) {
  const date = new Date(Date.now() - ago);
  return {
    uid, flags, date,
    header: `From: =?UTF-8?B?${b64('보낸이')}?= <from@example.test>\r\nTo: ${USER}\r\nSubject: =?UTF-8?B?${b64(subject)}?=\r\nDate: ${date.toUTCString()}\r\nMessage-ID: <wire-${uid}@example.test>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n`,
    body: `${b64(text)}\r\n`,
  };
}

test('실제 imapflow로 최소 IMAP 서버에 접속: 로그인 · 목록 · EXAMINE · 검색 · BODY.PEEK 가져오기 → 사본. 바꾸는 명령은 보내지 않는다', async () => {
  const dir = tmp('imap-wire');
  const db = openDb(dir);
  const store = new MemorySecretStore();
  const srv = new WireImapServer(USER, PASS);
  srv.messages.push(message(1, '첫 메일', '안녕하세요, 첫 메일입니다.', 3_600_000, ['\\Seen']), message(2, '둘째 메일', '두 번째 본문', 60_000));
  const port = await srv.start();
  try {
    const c = addConnection(db, store, { name: '와이어', preset: 'custom', mail: true, calendar: false, username: USER, imap_host: '127.0.0.1', imap_port: port, imap_security: 'none', smtp_host: '127.0.0.1', smtp_port: 1, smtp_security: 'none' }, 'test');
    setConnectionSecret(db, store, c.id, PASS, 'test');
    const t = await testMailConnection(db, store, c.id);
    assert.equal(t.ok, true, JSON.stringify(t.error));
    assert.deepEqual(t.mailboxes.map((b) => b.path), ['INBOX']);

    const r = await syncMail(db, store, c.id);
    assert.equal(r.ok, true, JSON.stringify(r.error));
    assert.equal(r.added, 2);
    const rows = listMail(db, {});
    assert.deepEqual(rows.map((m) => [m.subject, m.seen, m.from_text]), [['둘째 메일', false, '보낸이 <from@example.test>'], ['첫 메일', true, '보낸이 <from@example.test>']]);
    assert.equal(getMail(db, rows[1]!.id).body, '안녕하세요, 첫 메일입니다.');

    const sent = srv.commands.map((x) => x.toUpperCase());
    assert.ok(sent.some((x) => x.startsWith('EXAMINE')), sent.join(' | '));
    assert.equal(sent.some((x) => x.startsWith('SELECT')), false, '읽기 전용(EXAMINE)으로만 연다');
    for (const bad of ['STORE', 'EXPUNGE', 'COPY', 'MOVE', 'APPEND', 'DELETE', 'RENAME', 'CREATE']) {
      assert.equal(sent.some((x) => x.startsWith(bad) || x.startsWith(`UID ${bad}`)), false, bad);
    }
    const fetches = sent.filter((x) => x.startsWith('UID FETCH'));
    assert.ok(fetches.length >= 2);
    assert.ok(fetches.every((x) => !/BODY\[/.test(x)), `본문은 PEEK로만 받는다(읽음 표시가 바뀌지 않게): ${fetches.join(' | ')}`);
    assert.ok(srv.commands.every((x) => !x.includes(PASS)));
  } finally {
    await srv.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('실제 imapflow 오류 가름: 틀린 비밀번호 → 로그인 실패(로그인 필요), 닫힌 포트 → 일시적', async () => {
  const dir = tmp('imap-wire-err');
  const db = openDb(dir);
  const store = new MemorySecretStore();
  const srv = new WireImapServer(USER, PASS);
  const port = await srv.start();
  // 닫힌 포트: 잠깐 열었다 닫아 쓰지 않는 포트 번호를 얻는다.
  const tmpSrv = createServer();
  await new Promise<void>((r) => tmpSrv.listen(0, '127.0.0.1', r));
  const closedPort = (tmpSrv.address() as { port: number }).port;
  await new Promise<void>((r) => tmpSrv.close(() => r()));
  try {
    const base = { preset: 'custom' as const, mail: true, calendar: false, username: USER, imap_host: '127.0.0.1', imap_security: 'none' as const, smtp_host: '127.0.0.1', smtp_port: 1, smtp_security: 'none' as const };
    const c = addConnection(db, store, { ...base, name: '틀린 비번', imap_port: port }, 'test');
    setConnectionSecret(db, store, c.id, 'FAKE-wrong-wire-1', 'test');
    const r = await syncMail(db, store, c.id);
    assert.deepEqual([r.ok, r.error?.kind], [false, 'auth'], JSON.stringify(r.error));
    assert.equal(getConnection(db, store, c.id).status, 'login_required');
    assert.equal(JSON.stringify(r).includes('FAKE-wrong-wire-1'), false);
    const d = addConnection(db, store, { ...base, name: '닫힌 포트', imap_port: closedPort }, 'test');
    setConnectionSecret(db, store, d.id, PASS, 'test');
    const r2 = await syncMail(db, store, d.id);
    assert.deepEqual([r2.ok, r2.error?.kind], [false, 'transient'], JSON.stringify(r2.error));
  } finally {
    await srv.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
