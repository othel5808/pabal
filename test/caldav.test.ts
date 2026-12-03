// CalDAV 어댑터(tsdav): 이 컴퓨터 안의 가짜 CalDAV 서버(test/fake-caldav.ts, 127.0.0.1의 빈 포트)에 대고만 돈다.
// 어댑터 안쪽(tsdav · fetch)을 대역으로 바꾸지 않는다 — 가짜 서버가 tsdav가 실제로 보내는 HTTP 요청에 답한다.
// 주소 · 아이디 · 비밀값은 모두 지어낸 것이다. 비밀값은 메모리 보관소 · 시험용 파일 보관소에만 둔다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmp } from './helpers.ts';
import { FakeCalDavServer } from './fake-caldav.ts';
import type { Row } from '../src/core/db.ts';
import { openDb } from '../src/core/db.ts';
import { listEvents } from '../src/core/events.ts';
import { addConnection, setConnectionSecret } from '../src/connect/accounts.ts';
import { MemorySecretStore } from '../src/connect/secrets.ts';
import { CalendarError } from '../src/connect/adapter.ts';
import { CalDavAdapter, caldavBaseUrl } from '../src/connect/caldav.ts';
import { defaultAdapters, listCalendars, listOccurrences, syncConnection, testCalendarConnection } from '../src/connect/calendar.ts';
import { parseIcs } from '../src/connect/ical.ts';
import { patchIcs, writeIcs } from '../src/connect/icalwrite.ts';

const USER = 'fake.user@example.invalid';
const PASS = 'FAKE-app-pw-Zq81Lm';
const PASS2 = 'FAKE-app-pw-Rt55Vb';

function ics(uid: string, summary: string, start: string, end: string, ...more: string[]): string {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//fake//EN', 'BEGIN:VEVENT', `UID:${uid}`, 'DTSTAMP:20261201T000000Z', `DTSTART:${start}`, `DTEND:${end}`, `SUMMARY:${summary}`, ...more, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}

function home() {
  const dir = tmp('caldav');
  const db = openDb(dir);
  const store = new MemorySecretStore();
  return { db, dir, store, done: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

/** 가짜 서버: 일정 캘린더 둘(하나는 공유받은 읽기 전용) + 할 일만 받는 컬렉션 하나. */
async function server(opts: { syncCollection?: boolean; etagOnPut?: boolean; password?: string; wellKnownTo?: string } = {}) {
  const s = new FakeCalDavServer({ username: USER, password: opts.password ?? PASS, syncCollection: opts.syncCollection, etagOnPut: opts.etagOnPut, wellKnownTo: opts.wellKnownTo });
  await s.start();
  const personal = s.addCalendar('personal', { name: '개인', color: '#3366FF' });
  const team = s.addCalendar('team', { name: '팀(공유받음)', readOnly: true });
  s.addCalendar('tasks', { name: '할 일 목록', components: ['VTODO'] });
  s.putEvent(personal, 'p1.ics', ics('p1', '치과', '20261207T010000Z', '20261207T020000Z'));
  s.putEvent(personal, 'p2.ics', ics('p2', '점심', '20261207T030000Z', '20261207T040000Z'));
  s.putEvent(team, 't1.ics', ics('t1', '팀 회의', '20261207T050000Z', '20261207T060000Z'));
  return { s, personal, team };
}

const adapterFor = (s: FakeCalDavServer, password = PASS) => new CalDavAdapter({ baseUrl: s.baseUrl, username: USER, password });

function addCalDav(h: ReturnType<typeof home>, name: string, s: FakeCalDavServer, secret: string | null = PASS): Row {
  const c = addConnection(h.db, h.store, { name, preset: 'custom', username: USER, mail: false, calendar: true, caldav_host: '127.0.0.1', caldav_port: s.port, caldav_security: 'none' }, 'test');
  if (secret) setConnectionSecret(h.db, h.store, c.id, secret, 'test');
  return c;
}

const RANGE = { from: Date.UTC(2026, 11, 6), to: Date.UTC(2026, 11, 9) };
const titles = (rows: Row[]) => rows.map((r) => r.title);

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

test('캘린더 찾기: 서버 주소(.well-known)에서 시작해 주체 → 캘린더 집 → 목록. 일정 캘린더 둘(이름 · 색 · 읽기 전용), 할 일 컬렉션은 뺀다', async () => {
  const { s, personal, team } = await server();
  try {
    const cals = await adapterFor(s).listCalendars();
    assert.deepEqual(cals.map((c) => [new URL(c.href).pathname, c.name, c.color ?? null, Boolean(c.readOnly)]), [
      [personal, '개인', '#3366FF', false],
      [team, '팀(공유받음)', null, true],
    ]);
    const methods = s.requests.map((r) => `${r.method} ${r.url}`);
    assert.ok(methods.includes('PROPFIND /.well-known/caldav'), methods.join('\n'));
    assert.ok(methods.includes('PROPFIND /dav/'));
    assert.ok(methods.includes(`PROPFIND ${s.principal}`));
    assert.ok(methods.includes(`PROPFIND ${s.home}`));
    assert.ok(s.requests.every((r) => r.auth === 'ok'), 'Basic 로그인으로 묻는다');
  } finally {
    await s.stop();
  }
});

test('동기화(서버가 동기화 표식을 줌): 처음은 전체, 다음은 증분(더함 · 고침 · 지움), 표식이 만료되면 다시 전체로 맞춘다', async () => {
  const h = home();
  const { s, personal, team } = await server();
  try {
    const c = addCalDav(h, '사내 CalDAV', s);
    const r1 = await syncConnection(h.db, h.store, c.id);
    assert.equal(r1.ok, true, JSON.stringify(r1));
    assert.deepEqual([r1.calendars, r1.added, r1.updated, r1.removed], [2, 3, 0, 0]);
    assert.deepEqual(listCalendars(h.db).map((x) => [x.name, x.read_only, x.event_count]), [['개인', false, 2], ['팀(공유받음)', true, 1]]);
    assert.deepEqual(titles(listOccurrences(h.db, RANGE)), ['치과', '점심', '팀 회의']);
    for (const cal of h.db.all('SELECT sync_token FROM calendars')) assert.match(cal.sync_token, /^sync:/);

    // 서버 쪽 변화
    s.putEvent(personal, 'p3.ics', ics('p3', '새 일정', '20261208T010000Z', '20261208T020000Z'));
    s.putEvent(personal, 'p1.ics', ics('p1', '치과(옮김)', '20261207T070000Z', '20261207T080000Z'));
    s.deleteEvent(`${team}t1.ics`);
    s.requests.length = 0;
    const r2 = await syncConnection(h.db, h.store, c.id);
    assert.deepEqual([r2.ok, r2.added, r2.updated, r2.removed], [true, 1, 1, 1]);
    assert.deepEqual(titles(listOccurrences(h.db, RANGE)), ['점심', '치과(옮김)', '새 일정']);
    const reports = s.requests.filter((r) => r.method === 'REPORT');
    assert.ok(reports.some((r) => /sync-collection/.test(r.body) && /http:\/\/fake\/sync\/\d+/.test(r.body)), '증분은 동기화 표식으로 묻는다');
    const multiget = reports.filter((r) => /calendar-multiget/.test(r.body));
    assert.equal(multiget.length, 1, '바뀐 것만 가져온다(개인 캘린더 한 번)');
    assert.equal((multiget[0]!.body.match(/\.ics/g) ?? []).length, 2);

    // 같은 것을 다시 돌리면 아무것도 바뀌지 않는다.
    const r3 = await syncConnection(h.db, h.store, c.id);
    assert.deepEqual([r3.added, r3.updated, r3.removed], [0, 0, 0]);

    // 표식 만료(서버가 valid-sync-token 오류) → 전체를 다시 견줘 맞춘다. 판 표식이 같은 것은 다시 받지 않는다.
    s.expireTokens();
    s.deleteEvent(`${personal}p2.ics`);
    s.requests.length = 0;
    const r4 = await syncConnection(h.db, h.store, c.id);
    assert.deepEqual([r4.ok, r4.added, r4.updated, r4.removed], [true, 0, 0, 1], JSON.stringify(r4));
    assert.deepEqual(titles(listOccurrences(h.db, RANGE)), ['치과(옮김)', '새 일정']);
    assert.equal(s.requests.filter((r) => /calendar-multiget/.test(r.body)).length, 0);
  } finally {
    await s.stop();
    h.done();
  }
});

test('동기화(서버가 동기화 표식을 주지 않음): 판 표식(etag)을 견줘 증분을 만들고, 컬렉션 표식(ctag)이 같으면 목록도 묻지 않는다', async () => {
  const h = home();
  const { s, personal } = await server({ syncCollection: false });
  try {
    const c = addCalDav(h, '옛 서버', s);
    const r1 = await syncConnection(h.db, h.store, c.id);
    assert.deepEqual([r1.ok, r1.added], [true, 3], JSON.stringify(r1));
    assert.equal(s.requests.some((r) => /sync-collection/.test(r.body)), false);
    for (const cal of h.db.all('SELECT sync_token FROM calendars')) assert.match(cal.sync_token, /^ctag:/);

    s.requests.length = 0;
    const r2 = await syncConnection(h.db, h.store, c.id);
    assert.deepEqual([r2.added, r2.updated, r2.removed], [0, 0, 0]);
    assert.equal(s.requests.filter((r) => r.method === 'REPORT').length, 0, 'ctag가 같으면 일정 목록을 묻지 않는다');

    s.putEvent(personal, 'p1.ics', ics('p1', '치과(고침)', '20261207T010000Z', '20261207T020000Z'));
    s.putEvent(personal, 'p9.ics', ics('p9', '더함', '20261207T090000Z', '20261207T100000Z'));
    s.deleteEvent(`${personal}p2.ics`);
    s.requests.length = 0;
    const r3 = await syncConnection(h.db, h.store, c.id);
    assert.deepEqual([r3.added, r3.updated, r3.removed], [1, 1, 1]);
    assert.deepEqual(titles(listOccurrences(h.db, RANGE)), ['치과(고침)', '팀 회의', '더함']);
    const mg = s.requests.filter((r) => /calendar-multiget/.test(r.body));
    assert.equal(mg.length, 1);
    assert.equal((mg[0]!.body.match(/\.ics/g) ?? []).length, 2, '판 표식이 바뀐 것만 가져온다');
  } finally {
    await s.stop();
    h.done();
  }
});

test('동기화(ctag 방식, 한 어댑터로 여러 캘린더): A 재동기화가 목록을 다시 받은 뒤 B가 바뀌어도 B의 다음 동기화가 바뀐 것을 가져온다', async () => {
  const { s, personal, team } = await server({ syncCollection: false });
  try {
    const ad = adapterFor(s);
    const cals = await ad.listCalendars();
    const A = cals.find((c) => c.name === '개인')!.href;
    const B = cals.find((c) => c.name === '팀(공유받음)')!.href;
    const a1 = await ad.fetchChanges(A, null);
    const b1 = await ad.fetchChanges(B, null);
    const knownB = new Map(b1.events.map((e) => [e.href, e.etag]));
    const knownA = new Map(a1.events.map((e) => [e.href, e.etag]));
    const a2 = await ad.fetchChanges(A, a1.syncToken, knownA); // A 재동기화(목록을 다시 받을 수 있음)
    assert.deepEqual([a2.events.length, a2.deleted.length], [0, 0]);
    s.putEvent(team, 't1.ics', ics('t1', '팀 회의(옮김)', '20261207T070000Z', '20261207T080000Z'));
    const b2 = await ad.fetchChanges(B, b1.syncToken, knownB);
    assert.equal(b2.events.length, 1, 'B의 바뀐 일정을 가져온다');
    assert.match(b2.events[0]!.ics, /팀 회의\(옮김\)/);
    assert.notEqual(b2.syncToken, b1.syncToken);
    void personal;
  } finally {
    await s.stop();
  }
});

test('만들기 · 고치기 · 지우기 왕복: 판 표식 조건(If-None-Match · If-Match)으로 서버에서 먼저 바뀐 것을 덮어쓰지 않는다', async () => {
  const { s, personal, team } = await server();
  try {
    const ad = adapterFor(s);
    const cals = await ad.listCalendars();
    const P = cals.find((c) => c.name === '개인')!.href;
    const Tm = cals.find((c) => c.name === '팀(공유받음)')!.href;
    const text = writeIcs([{ uid: 'new-1@iris.test', summary: '새 일정', start: { date: '2026-12-10', time: '09:00:00', tz: 'Asia/Seoul' }, end: { date: '2026-12-10', time: '10:00:00', tz: 'Asia/Seoul' } }], { stamp: Date.UTC(2026, 11, 3) });
    const made = await ad.createEvent(P, text);
    assert.equal(new URL(made.href).pathname, `${personal}new-1@iris.test.ics`);
    assert.equal(made.etag, s.event(new URL(made.href).pathname)!.etag);
    const put = s.requests.find((r) => r.method === 'PUT')!;
    assert.equal(put.headers['if-none-match'], '*');
    assert.match(put.headers['content-type']!, /text\/calendar/);

    // 같은 UID로 다시 만들면 서버가 거절(412) → "이미 있음"(판 어긋남)
    await assert.rejects(ad.createEvent(P, text), (e: CalendarError) => e.kind === 'rejected' && e.conflict);
    // 읽기 전용 캘린더(403) → 거절, 판 어긋남은 아님
    await assert.rejects(ad.createEvent(Tm, text), (e: CalendarError) => e.kind === 'rejected' && !e.conflict);

    // 서버가 알림(VALARM)과 서버 전용 항목을 붙여 둔 것을 가져와, 제목만 고쳐 쓴다 → 모르는 항목이 남는다.
    const serverSide = text.replace('END:VEVENT', 'X-SERVER-ONLY:keep-me\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT15M\r\nDESCRIPTION:알림\r\nEND:VALARM\r\nEND:VEVENT');
    s.putEvent(personal, 'new-1@iris.test.ics', serverSide);
    const cs = await ad.fetchChanges(P, null);
    const got = cs.events.find((e) => e.href === made.href)!;
    assert.ok(got, JSON.stringify(cs.events.map((e) => e.href)));
    const upd = await ad.updateEvent(got.href, patchIcs(got.ics, { summary: '새 일정(고침)' }, { stamp: Date.UTC(2026, 11, 3, 1) }), got.etag);
    const stored = s.event(new URL(made.href).pathname)!;
    assert.equal(upd.etag, stored.etag);
    assert.equal(parseIcs(stored.ics)[0]!.summary, '새 일정(고침)');
    assert.ok(stored.ics.includes('X-SERVER-ONLY:keep-me') && stored.ics.includes('TRIGGER:-PT15M'), '모르는 항목이 고쳐 쓴 뒤에도 남는다');
    assert.equal(s.requests.filter((r) => r.method === 'PUT').at(-1)!.headers['if-match'], got.etag);

    // 서버에서 먼저 바뀜: 옛 판 표식으로 고치기 · 지우기 → 거절(판 어긋남), 서버 내용은 그대로
    await assert.rejects(ad.updateEvent(got.href, text, got.etag), (e: CalendarError) => e.kind === 'rejected' && e.conflict && /먼저 바뀜/.test(e.message));
    await assert.rejects(ad.deleteEvent(got.href, got.etag), (e: CalendarError) => e.kind === 'rejected' && e.conflict);
    assert.equal(parseIcs(s.event(new URL(made.href).pathname)!.ics)[0]!.summary, '새 일정(고침)');

    await ad.deleteEvent(got.href, upd.etag);
    assert.equal(s.event(new URL(made.href).pathname), null);
    assert.equal(s.requests.filter((r) => r.method === 'DELETE').at(-1)!.headers['if-match'], upd.etag);
    // 이미 지워진 것 → 판 어긋남
    await assert.rejects(ad.deleteEvent(got.href, upd.etag), (e: CalendarError) => e.kind === 'rejected' && e.conflict);
    void team;
  } finally {
    await s.stop();
  }
});

test('찾기가 다른 호스트로 보내도 그 호스트에는 로그인 머리말(비밀값)을 보내지 않는다', async () => {
  // .well-known이 같은 서버의 다른 이름(localhost)으로 보낸다 → 어댑터는 그리로 가지 않고, 처음 주소(127.0.0.1)에서 찾기를 이어 간다.
  const { s } = await server({ wellKnownTo: 'http://localhost:{port}/dav/' });
  try {
    const cals = await adapterFor(s).listCalendars();
    assert.equal(cals.length, 2);
    assert.ok(s.requests.every((r) => r.headers.host === `127.0.0.1:${s.port}`), JSON.stringify(s.requests.map((r) => r.headers.host)));
  } finally {
    await s.stop();
  }
});

test('PUT 응답에 판 표식이 없으면 따로 물어 채운다', async () => {
  const { s } = await server({ etagOnPut: false });
  try {
    const ad = adapterFor(s);
    const P = (await ad.listCalendars()).find((c) => c.name === '개인')!.href;
    const made = await ad.createEvent(P, ics('ne-1', 'x', '20261210T010000Z', '20261210T020000Z'));
    assert.equal(made.etag, s.event(new URL(made.href).pathname)!.etag);
  } finally {
    await s.stop();
  }
});

test('오류 종류: 틀린 비밀값 → 로그인 실패(계정은 "로그인 필요"), 서버가 죽음 · 503 → 일시적. 비밀값 · 인증 머리말이 어디에도 남지 않는다', async () => {
  const h = home();
  const { s } = await server();
  const printed: string[] = [];
  const orig = { log: console.log, error: console.error, warn: console.warn, write: process.stderr.write.bind(process.stderr) };
  console.log = (...a: unknown[]) => void printed.push(a.join(' '));
  console.error = (...a: unknown[]) => void printed.push(a.join(' '));
  console.warn = (...a: unknown[]) => void printed.push(a.join(' '));
  process.stderr.write = ((chunk: unknown, ...rest: unknown[]) => (printed.push(String(chunk)), orig.write(chunk as string, ...(rest as []))) ) as typeof process.stderr.write;
  try {
    await assert.rejects(adapterFor(s, PASS2).listCalendars(), (e: CalendarError) => e.kind === 'auth' && !e.message.includes(PASS2));

    const c = addCalDav(h, '틀린 비밀값', s, PASS2);
    const r = await syncConnection(h.db, h.store, c.id);
    assert.equal(r.ok, false);
    assert.equal(r.error!.kind, 'auth');
    assert.equal(h.db.get('SELECT status FROM connections WHERE id = ?', c.id)!.status, 'login_required');

    // 일시적: 서버가 503
    const ok = addCalDav(h, '맞는 비밀값', s, PASS);
    s.fail(503, 10);
    const r503 = await syncConnection(h.db, h.store, ok.id);
    assert.deepEqual([r503.ok, r503.error?.kind], [false, 'transient'], JSON.stringify(r503));
    // 일시적: 서버가 죽음(접속 거부)
    await s.stop();
    const rDown = await syncConnection(h.db, h.store, ok.id);
    assert.deepEqual([rDown.ok, rDown.error?.kind], [false, 'transient'], JSON.stringify(rDown));
    await assert.rejects(adapterFor(s).listCalendars(), (e: CalendarError) => e.kind === 'transient');
    assert.ok(h.db.get('SELECT sync_next_at FROM connections WHERE id = ?', ok.id)!.sync_next_at > 0, '일시적 오류는 다음 시도를 미룬다');

    // 비밀값이 어디에도 글자로 남지 않는다: 서버가 받은 요청(인증 머리말 밖), 화면 출력, 이벤트, 데이터 파일.
    const basic = (p: string) => Buffer.from(`${USER}:${p}`).toString('base64');
    const reqs = JSON.stringify(s.requests);
    for (const needle of [PASS, PASS2, basic(PASS), basic(PASS2)]) {
      assert.equal(reqs.includes(needle), false, '요청 기록(주소 · 본문 · 머리말)에 비밀값이 없다');
      assert.equal(printed.join('\n').includes(needle), false, '출력에 비밀값이 없다');
      assert.equal(JSON.stringify(listEvents(h.db, { limit: 1000 })).includes(needle), false, '이벤트에 비밀값이 없다');
      assert.equal(JSON.stringify([r, r503, rDown]).includes(needle), false);
    }
    assert.ok(s.requests.every((r) => !('authorization' in r.headers)));
    h.db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    for (const needle of [PASS, PASS2]) assert.deepEqual(filesContaining(h.dir, needle), []);
  } finally {
    console.log = orig.log;
    console.error = orig.error;
    console.warn = orig.warn;
    process.stderr.write = orig.write as typeof process.stderr.write;
    await s.stop();
    h.done();
  }
});

test('가짜 CalDAV 서버 둘 × 계정 둘을 붙이면 4단계의 조회로 한 목록에 시간 순으로 선다', async () => {
  const h = home();
  const a = await server();
  const b = new FakeCalDavServer({ username: USER, password: PASS2 });
  await b.start();
  try {
    const work = b.addCalendar('work', { name: '업무' });
    b.putEvent(work, 'w1.ics', ics('w1', 'B 계정 회의', '20261207T020000Z', '20261207T023000Z'));
    b.putEvent(work, 'w2.ics', ics('w2', 'B 계정 종일', '20261208', '20261209').replace('DTSTART:20261208', 'DTSTART;VALUE=DATE:20261208').replace('DTEND:20261209', 'DTEND;VALUE=DATE:20261209'));
    const A = addCalDav(h, '계정 A', a.s, PASS);
    const B = addCalDav(h, '계정 B', b, PASS2);
    for (const c of [A, B]) assert.equal((await syncConnection(h.db, h.store, c.id)).ok, true);
    const rows = listOccurrences(h.db, { from: Date.UTC(2026, 11, 7), to: Date.UTC(2026, 11, 7, 12) });
    assert.deepEqual(rows.map((r) => [r.title, r.connection_name]), [['치과', '계정 A'], ['B 계정 회의', '계정 B'], ['점심', '계정 A'], ['팀 회의', '계정 A']]);
    assert.ok(listOccurrences(h.db, { from: Date.UTC(2026, 11, 6), to: Date.UTC(2026, 11, 10) }).some((r) => r.title === 'B 계정 종일' && r.all_day));
    assert.deepEqual(listCalendars(h.db).map((c) => `${c.connection_name}/${c.name}`), ['계정 A/개인', '계정 A/팀(공유받음)', '계정 B/업무']);
  } finally {
    await a.s.stop();
    await b.stop();
    h.done();
  }
});

test('로그인 방식 · 미리 설정: 공급자를 모르는 OAuth 계정(직접 입력)은 접속 없이 실패(OAuth는 Google만), 아이디가 없으면 알려 준다, Naver 주소 · 시험 중 바깥 주소 막기', async () => {
  const h = home();
  const { s } = await server();
  try {
    const o = addConnection(h.db, h.store, { name: 'oauth 계정', preset: 'custom', username: USER, mail: false, auth: 'oauth', caldav_host: '127.0.0.1', caldav_port: s.port, caldav_security: 'none' }, 'test');
    assert.throws(() => setConnectionSecret(h.db, h.store, o.id, PASS, 'test'), /iris connect login/, 'OAuth 계정에는 비밀값을 손으로 넣지 않는다(5b단계)');
    s.requests.length = 0;
    const r = await syncConnection(h.db, h.store, o.id);
    assert.equal(r.ok, false);
    assert.match(r.error!.message, /OAuth/);
    assert.match(r.error!.message, /Google/);
    assert.equal(s.requests.length, 0, '접속하지 않는다');
    assert.equal(defaultAdapters(h.db).supports(h.db.get('SELECT * FROM connections WHERE id = ?', o.id)!), false, '주기 동기화는 OAuth 계정을 건너뛴다');

    const nu = addConnection(h.db, h.store, { name: '아이디 없음', preset: 'custom', mail: false, caldav_host: '127.0.0.1', caldav_port: s.port, caldav_security: 'none' }, 'test');
    setConnectionSecret(h.db, h.store, nu.id, PASS, 'test');
    const r2 = await syncConnection(h.db, h.store, nu.id);
    assert.match(r2.error!.message, /아이디/);

    const nv = addConnection(h.db, h.store, { name: '네이버', preset: 'naver', username: 'fake-naver-id', mail: false }, 'test');
    const nvRow = h.db.get('SELECT * FROM connections WHERE id = ?', nv.id)!;
    assert.equal(caldavBaseUrl(nvRow), 'https://caldav.calendar.naver.com/');
    assert.equal(defaultAdapters(h.db).supports(nvRow), true, 'Naver(앱 비밀번호) 계정은 CalDAV 어댑터를 쓴다');
    setConnectionSecret(h.db, h.store, nv.id, PASS, 'test');
    const r3 = await syncConnection(h.db, h.store, nv.id);
    assert.equal(r3.ok, false);
    assert.match(r3.error!.message, /시험/, '시험(IRIS_TEST=1) 중에는 이 컴퓨터 밖으로 접속하지 않는다');
    assert.equal(caldavBaseUrl({ caldav_host: '::1', caldav_port: 8443, caldav_security: 'tls' }), 'https://[::1]:8443/');
  } finally {
    await s.stop();
    h.done();
  }
});

test('연결 확인(testCalendarConnection): 성공이면 캘린더 이름들, 실패면 종류와 다음에 할 일. 결과에 비밀값이 없다', async () => {
  const h = home();
  const { s } = await server();
  try {
    const c = addCalDav(h, '확인용', s);
    const ok = await testCalendarConnection(h.db, h.store, c.id);
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.deepEqual(ok.calendars.map((x) => [x.name, x.read_only]), [['개인', false], ['팀(공유받음)', true]]);
    setConnectionSecret(h.db, h.store, c.id, PASS2, 'test');
    const bad = await testCalendarConnection(h.db, h.store, c.id);
    assert.equal(bad.ok, false);
    assert.equal(bad.error!.kind, 'auth');
    assert.match(bad.error!.next, /iris connect secret/);
    await s.stop();
    const down = await testCalendarConnection(h.db, h.store, c.id);
    assert.equal(down.error!.kind, 'transient');
    assert.match(down.error!.next, /주소|포트|네트워크/);
    assert.equal(JSON.stringify([ok, bad, down]).includes(PASS2), false);
    assert.equal(JSON.stringify([ok, bad, down]).includes(PASS), false);
  } finally {
    await s.stop();
    h.done();
  }
});

test('iris connect test <이름>: 실제로 접속해 캘린더 목록을 보이고, 실패하면 종류와 다음에 할 일을 보인다. 출력에 비밀값이 없다', async () => {
  const dir = tmp('caldav-cli');
  const sdir = tmp('caldav-cli-secrets');
  const bin = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
  const secrets = join(sdir, 'secrets.json');
  const { s } = await server();
  const outs: string[] = [];
  // 가짜 서버가 이 프로세스 안에서 돌므로, CLI는 막지 않는 방식(spawn)으로 부른다.
  const iris = (args: string[], input?: string) =>
    new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
      const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', bin, ...args, '--home', dir], { env: { ...process.env, NO_COLOR: '1', IRIS_SECRETS_FILE: secrets } });
      let out = '';
      let err = '';
      p.stdout.on('data', (d) => (out += d));
      p.stderr.on('data', (d) => (err += d));
      p.on('close', (code) => {
        outs.push(out, err);
        resolve({ code, out, err });
      });
      p.stdin.end(input ?? '');
    });
  try {
    const add = await iris(['connect', 'add', '--name', '사내 캘린더', '--preset', 'custom', '--mail', 'off', '--user', USER, '--caldav', `127.0.0.1:${s.port}`, '--caldav-security', 'none']);
    assert.equal(add.code, 0, add.err);
    assert.equal((await iris(['connect', 'secret', '사내 캘린더'], `${PASS}\n`)).code, 0);
    const t = await iris(['connect', 'test', '사내 캘린더']);
    assert.equal(t.code, 0, t.err);
    assert.match(t.out, /접속 성공/);
    assert.match(t.out, /개인/);
    assert.match(t.out, /팀\(공유받음\).*읽기 전용/);
    const tj = JSON.parse((await iris(['connect', 'test', '사내 캘린더', '--json'])).out);
    assert.deepEqual([tj.ok, tj.calendars.length], [true, 2]);

    assert.equal((await iris(['connect', 'secret', '사내 캘린더'], `${PASS2}\n`)).code, 0);
    const bad = await iris(['connect', 'test', '사내 캘린더']);
    assert.equal(bad.code, 1);
    assert.match(bad.out + bad.err, /로그인 실패/);
    assert.match(bad.out + bad.err, /iris connect secret/);

    const help = await iris(['help']);
    assert.match(help.out, /iris connect test/);
    for (const needle of [PASS, PASS2]) assert.equal(outs.join('\n').includes(needle), false, 'CLI 출력에 비밀값이 없다');
    assert.ok(s.requests.every((r) => !JSON.stringify(r).includes(PASS)));
  } finally {
    await s.stop();
    rmSync(dir, { recursive: true, force: true });
    rmSync(sdir, { recursive: true, force: true });
  }
});
