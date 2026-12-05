// 공통 일정 모델 + 동기화 틀: 가짜 어댑터(메모리 안의 가짜 캘린더 서버)로만 돈다. 어떤 실제 서버에도 접속하지 않는다.
// 비밀값은 메모리 · 시험용 파일 보관소에만 둔다(실제 키체인을 쓰지 않는다). 주소 · 아이디 · 비밀값은 모두 지어낸 것이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmp, world } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { openDb } from '../src/core/db.ts';
import { listEvents } from '../src/core/events.ts';
import { listInbox, resolveInbox } from '../src/core/tasks.ts';
import { createApp } from '../src/server/server.ts';
import { addConnection, getConnection, setConnectionSecret, updateConnection } from '../src/connect/accounts.ts';
import { MemorySecretStore } from '../src/connect/secrets.ts';
import { CalendarError } from '../src/connect/adapter.ts';
import { FakeCalendarServer, FakeCalendarAdapter, registerFakeServer, seedFakeServer } from '../src/connect/fake.ts';
import { syncConnection, syncDue, listCalendars, setCalendarVisible, listOccurrences } from '../src/connect/calendar.ts';
import { expandIcs, zonedToUtc } from '../src/connect/recur.ts';

const PASS_A = 'FAKE-calpass-A-QX81';
const PASS_B = 'FAKE-calpass-B-JW22';

/** VEVENT 줄들을 iCalendar 글로 감싼다(CRLF). */
function ics(...vevents: string[][]): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//iris test//EN'];
  for (const v of vevents) lines.push('BEGIN:VEVENT', ...v, 'END:VEVENT');
  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}
const ev = (uid: string, summary: string, start: string, end: string, ...more: string[]) => ics([`UID:${uid}`, `SUMMARY:${summary}`, `DTSTART:${start}`, `DTEND:${end}`, ...more]);

function home() {
  const dir = tmp('cal');
  const db = openDb(dir);
  const store = new MemorySecretStore();
  return { db, dir, store, done: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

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

/** 계정 둘(서로 다른 가짜 서버), 캘린더 각 둘. */
function twoAccounts(h: ReturnType<typeof home>) {
  const A = addConnection(h.db, h.store, { name: '가짜 A', preset: 'fake' }, 'test');
  const B = addConnection(h.db, h.store, { name: '가짜 B', preset: 'fake' }, 'test');
  setConnectionSecret(h.db, h.store, A.id, PASS_A, 'test');
  setConnectionSecret(h.db, h.store, B.id, PASS_B, 'test');
  const sa = new FakeCalendarServer({ password: PASS_A });
  sa.addCalendar('/a/personal/', { name: '개인', color: '#ff0000' });
  sa.addCalendar('/a/team/', { name: '팀(공유받음)', readOnly: true });
  sa.putEvent('/a/personal/', ev('a1', 'A 회의', '20261207T100000Z', '20261207T110000Z'));
  sa.putEvent('/a/team/', ev('a2', '팀 점심', '20261207T030000Z', '20261207T040000Z'));
  const sb = new FakeCalendarServer({ password: PASS_B });
  sb.addCalendar('/b/main/', { name: '기본' });
  sb.addCalendar('/b/family/', { name: '가족' });
  sb.putEvent('/b/main/', ev('b1', 'B 통화', '20261207T050000Z', '20261207T053000Z'));
  sb.putEvent('/b/family/', ev('b2', '가족 저녁', '20261208T100000Z', '20261208T120000Z'));
  registerFakeServer(A.id, sa);
  registerFakeServer(B.id, sb);
  return { A, B, sa, sb };
}

const RANGE = { from: Date.UTC(2026, 11, 7), to: Date.UTC(2026, 11, 9) };
const titles = (rows: Row[]) => rows.map((r) => r.title);

test('동기화: 계정 둘 × 캘린더 여럿이 한 목록에 시간 순으로 선다. 캘린더를 끄면 빠지고, 계정으로 거를 수 있다', async () => {
  const h = home();
  try {
    const { A, B } = twoAccounts(h);
    const ra = await syncConnection(h.db, h.store, A.id);
    const rb = await syncConnection(h.db, h.store, '가짜 B');
    assert.equal(ra.ok, true, JSON.stringify(ra));
    assert.equal(rb.ok, true, JSON.stringify(rb));
    assert.equal(ra.added, 2);

    const cals = listCalendars(h.db);
    assert.deepEqual(cals.map((c) => `${c.connection_name}/${c.name}`).sort(), ['가짜 A/개인', '가짜 A/팀(공유받음)', '가짜 B/가족', '가짜 B/기본']);
    const team = cals.find((c) => c.name === '팀(공유받음)')!;
    assert.deepEqual([team.read_only, team.visible, typeof team.last_sync_at], [true, true, 'number']);
    assert.equal(cals.find((c) => c.name === '개인')!.color, '#ff0000');

    const all = listOccurrences(h.db, RANGE);
    assert.deepEqual(titles(all), ['팀 점심', 'B 통화', 'A 회의', '가족 저녁']);
    assert.deepEqual(all.map((o) => o.connection_name), ['가짜 A', '가짜 B', '가짜 A', '가짜 B']);
    assert.equal(all[0]!.start, '2026-12-07T03:00:00.000Z');
    assert.equal(all[0]!.calendar_name, '팀(공유받음)');

    // 캘린더를 끄면 빠진다(이름이나 "계정/캘린더"로 찾는다)
    setCalendarVisible(h.db, '가짜 A/팀(공유받음)', false, 'test');
    assert.deepEqual(titles(listOccurrences(h.db, RANGE)), ['B 통화', 'A 회의', '가족 저녁']);
    assert.equal(listCalendars(h.db).find((c) => c.name === '팀(공유받음)')!.visible, false);
    // 끈 캘린더는 동기화에서도 건너뛴다
    const r2 = await syncConnection(h.db, h.store, A.id);
    assert.equal(r2.calendars, 1);
    setCalendarVisible(h.db, team.id, true, 'test');
    assert.equal(listOccurrences(h.db, RANGE).length, 4);

    // 계정 · 캘린더로 거르기
    assert.deepEqual(titles(listOccurrences(h.db, { ...RANGE, connection: '가짜 B' })), ['B 통화', '가족 저녁']);
    assert.deepEqual(titles(listOccurrences(h.db, { ...RANGE, calendar: '개인' })), ['A 회의']);
    // 기간 밖은 빠진다
    assert.deepEqual(titles(listOccurrences(h.db, { from: Date.UTC(2026, 11, 8), to: Date.UTC(2026, 11, 9) })), ['가족 저녁']);
    void B;
  } finally {
    h.done();
  }
});

test('증분: 서버에서 더하고 · 고치고 · 지운 것이 다음 동기화에 반영되고, 두 번 돌려도 같다. 없어진 캘린더와 그 일정은 지운다', async () => {
  const h = home();
  try {
    const { A, sa } = twoAccounts(h);
    await syncConnection(h.db, h.store, A.id);
    sa.putEvent('/a/personal/', ev('a3', '새 일정', '20261207T120000Z', '20261207T130000Z'));
    sa.putEvent('/a/personal/', ev('a1', 'A 회의(장소 바뀜)', '20261207T100000Z', '20261207T110000Z', 'LOCATION:3층 회의실'));
    sa.deleteEvent('/a/team/a2.ics');
    sa.calls.length = 0;
    const r = await syncConnection(h.db, h.store, A.id);
    assert.equal(r.ok, true);
    assert.deepEqual([r.added, r.updated, r.removed], [1, 1, 1]);
    // 처음 뒤에는 표식을 넘겨 변경분만 받는다
    assert.ok(sa.calls.filter((c) => c.op === 'fetchChanges').every((c) => c.token), JSON.stringify(sa.calls));
    const occ = listOccurrences(h.db, { ...RANGE, connection: A.id });
    assert.deepEqual(titles(occ), ['A 회의(장소 바뀜)', '새 일정']);
    assert.equal(occ[0]!.location, '3층 회의실');

    const snapEvents = () => JSON.stringify(h.db.all('SELECT * FROM calendar_events ORDER BY href'));
    const snap = () => snapEvents() + JSON.stringify(h.db.all('SELECT id, href, name, sync_token, visible FROM calendars ORDER BY href'));
    const before = snap();
    const beforeEvents = snapEvents();
    const again = await syncConnection(h.db, h.store, A.id);
    assert.deepEqual([again.added, again.updated, again.removed], [0, 0, 0]);
    assert.equal(snap(), before, '두 번 돌려도 같다');

    // 표식이 만료돼 전체를 다시 받아도 같은 결과
    sa.expireTokens();
    const full = await syncConnection(h.db, h.store, A.id);
    assert.deepEqual([full.added, full.updated, full.removed], [0, 0, 0]);
    assert.equal(snapEvents(), beforeEvents);

    // 원문 그대로 보관한다
    const raw = h.db.get("SELECT raw FROM calendar_events WHERE uid = 'a1'")!.raw;
    assert.match(raw, /LOCATION:3층 회의실\r\n/);

    // 서버에서 캘린더가 없어지면 그 일정도 지운다
    sa.removeCalendar('/a/team/');
    sa.putEvent('/a/personal/', ev('a4', '또 하나', '20261208T000000Z', '20261208T010000Z'));
    await syncConnection(h.db, h.store, A.id);
    assert.deepEqual(listCalendars(h.db).filter((c) => c.connection_id === A.id).map((c) => c.name), ['개인']);
    assert.equal(h.db.get("SELECT count(*) AS n FROM calendar_events e JOIN calendars c ON c.id = e.calendar_id WHERE c.href = '/a/team/'")!.n, 0);
  } finally {
    h.done();
  }
});

test('도중에 죽어도(한 캘린더 가져오기 중 일시적 오류) 다음 실행이 이어서 맞추고, 일시적 오류는 간격을 늘려 다시 한다', async () => {
  const h = home();
  try {
    const { A, sa } = twoAccounts(h);
    const t0 = Date.UTC(2026, 11, 3, 0, 0);
    await syncConnection(h.db, h.store, A.id, { at: t0 });
    sa.putEvent('/a/personal/', ev('p2', '개인 추가', '20261207T150000Z', '20261207T160000Z'));
    sa.putEvent('/a/team/', ev('t2', '팀 추가', '20261207T160000Z', '20261207T170000Z'));
    sa.fail('transient', { op: 'fetchChanges', calendar: '/a/team/', times: 2 });
    const r1 = await syncConnection(h.db, h.store, A.id, { at: t0 + 60_000 });
    assert.equal(r1.ok, false);
    assert.equal(r1.error!.kind, 'transient');
    // 앞 캘린더의 변경은 이미 들어갔다
    assert.ok(titles(listOccurrences(h.db, RANGE)).includes('개인 추가'));
    assert.ok(!titles(listOccurrences(h.db, RANGE)).includes('팀 추가'));
    const c1 = h.db.get('SELECT * FROM connections WHERE id = ?', A.id)!;
    assert.equal(c1.status, 'ok', '일시적 오류는 로그인 필요가 아니다');
    assert.equal(c1.sync_failures, 1);
    const d1 = c1.sync_next_at - (t0 + 60_000);

    // 아직 다음 시도 때가 아니면 주기 실행은 건너뛴다
    const skipped = await syncDue(h.db, h.store, { at: t0 + 61_000 });
    assert.equal(skipped.filter((r) => r.connection_id === A.id).length, 0);

    const r2 = await syncConnection(h.db, h.store, A.id, { at: t0 + 120_000 });
    assert.equal(r2.ok, false);
    const c2 = h.db.get('SELECT * FROM connections WHERE id = ?', A.id)!;
    assert.equal(c2.sync_failures, 2);
    assert.ok(c2.sync_next_at - (t0 + 120_000) > d1, '간격이 늘어난다');

    const r3 = await syncConnection(h.db, h.store, A.id, { at: t0 + 180_000 });
    assert.equal(r3.ok, true, JSON.stringify(r3));
    assert.ok(titles(listOccurrences(h.db, RANGE)).includes('팀 추가'));
    const c3 = h.db.get('SELECT * FROM connections WHERE id = ?', A.id)!;
    assert.equal(c3.sync_failures, 0);
    assert.deepEqual([c3.sync_next_at, c3.last_sync_at], [null, t0 + 180_000], '성공하면 기본 간격(10분)으로 돌아간다');
  } finally {
    h.done();
  }
});

test('로그인 실패: 그 계정만 "로그인 필요"가 되고 확인함 알림은 한 번만, 다른 계정은 동기화된다. 다시 성공하면 돌아온다. 비밀값은 DB · 이벤트에 없다', async () => {
  const h = home();
  try {
    const { A, B, sa, sb } = twoAccounts(h);
    const t0 = Date.UTC(2026, 11, 3, 0, 0);
    await syncDue(h.db, h.store, { at: t0 });
    sa.password = 'FAKE-calpass-A-changed';
    sb.putEvent('/b/main/', ev('b3', 'B 새 일정', '20261207T060000Z', '20261207T070000Z'));

    const due = await syncDue(h.db, h.store, { at: t0 + 11 * 60_000 });
    assert.equal(due.length, 2);
    assert.equal(due.find((r) => r.connection_id === A.id)!.error!.kind, 'auth');
    assert.equal(due.find((r) => r.connection_id === B.id)!.ok, true, '한 계정의 실패가 다른 계정을 막지 않는다');
    assert.ok(titles(listOccurrences(h.db, RANGE)).includes('B 새 일정'));
    assert.equal(getConnection(h.db, h.store, A.id).status, 'login_required');
    // 가져온 일정은 남는다
    assert.ok(titles(listOccurrences(h.db, RANGE)).includes('A 회의'));

    const notes = () => listInbox(h.db, { status: 'all' }).filter((i) => i.kind === 'calendar_login');
    assert.equal(notes().length, 1);
    assert.match(notes()[0]!.title, /가짜 A/);
    // 되풀이해도(직접 동기화, 알림을 닫은 뒤에도) 쌓이지 않는다
    await syncConnection(h.db, h.store, A.id, { at: t0 + 12 * 60_000 });
    resolveInbox(h.db, notes()[0]!.id, 'ok', undefined, 'user:web');
    await syncConnection(h.db, h.store, A.id, { at: t0 + 13 * 60_000 });
    // 주기 실행은 로그인 필요인 계정을 다시 두드리지 않는다
    sa.calls.length = 0;
    await syncDue(h.db, h.store, { at: t0 + 60 * 60_000 });
    assert.equal(sa.calls.length, 0);
    assert.equal(notes().length, 1);
    assert.equal(listEvents(h.db).filter((e) => e.type === 'calendar.login_required').length, 1);

    // 비밀값을 고쳐 넣으면 주기 실행이 다시 돌고 상태가 돌아온다(대기 중인 알림이 있으면 닫힌다)
    sa.password = 'FAKE-calpass-A-new';
    setConnectionSecret(h.db, h.store, A.id, 'FAKE-calpass-A-new', 'test');
    const back = await syncDue(h.db, h.store, { at: t0 + 61 * 60_000 });
    assert.equal(back.find((r) => r.connection_id === A.id)!.ok, true);
    assert.equal(getConnection(h.db, h.store, A.id).status, 'ok');
    assert.equal(listInbox(h.db).filter((i) => i.kind === 'calendar_login').length, 0);

    // 또 실패하면 새 알림 하나(새 실패 묶음)
    sa.password = 'FAKE-calpass-A-again';
    await syncConnection(h.db, h.store, A.id, { at: t0 + 80 * 60_000 });
    await syncConnection(h.db, h.store, A.id, { at: t0 + 81 * 60_000 });
    assert.equal(listInbox(h.db).filter((i) => i.kind === 'calendar_login').length, 1);

    // 꺼 둔 계정은 돌지 않는다
    updateConnection(h.db, h.store, B.id, { enabled: false }, 'test');
    sb.calls.length = 0;
    await syncDue(h.db, h.store, { at: t0 + 200 * 60_000 });
    assert.equal(sb.calls.length, 0);
    assert.equal((await syncConnection(h.db, h.store, B.id)).skipped !== undefined, true);

    // 비밀값은 DB 파일 · 이벤트 · 오류 · 확인함에 없다
    for (const s of [PASS_A, PASS_B, 'FAKE-calpass-A-new', 'FAKE-calpass-A-changed']) {
      assert.deepEqual(filesContaining(h.dir, s), [], s);
      assert.equal(JSON.stringify(listEvents(h.db, { limit: 1000 })).includes(s), false);
      assert.equal(JSON.stringify(listInbox(h.db, { status: 'all' })).includes(s), false);
    }
  } finally {
    h.done();
  }
});

test('어댑터 규격(가짜): 만들기 · 고치기 · 지우기, 판 표식이 어긋나면 "서버에서 먼저 바뀜", 오류는 종류로 갈린다', async () => {
  const s = new FakeCalendarServer({ password: PASS_A });
  s.addCalendar('/c/', { name: 'C' });
  s.addCalendar('/ro/', { name: 'RO', readOnly: true });
  const ad = new FakeCalendarAdapter(s, PASS_A);
  const made = await ad.createEvent('/c/', ev('n1', '새것', '20261210T010000Z', '20261210T020000Z'));
  assert.match(made.href, /^\/c\//);
  const ch = await ad.fetchChanges('/c/', null);
  assert.equal(ch.full, true);
  assert.equal(ch.events.length, 1);
  const upd = await ad.updateEvent(made.href, ev('n1', '고친것', '20261210T010000Z', '20261210T020000Z'), made.etag);
  assert.notEqual(upd.etag, made.etag);
  // 서버에서 먼저 바뀜
  s.putEvent('/c/', ev('n1', '남이 고침', '20261210T010000Z', '20261210T020000Z'));
  await assert.rejects(ad.updateEvent(made.href, ev('n1', 'x', '20261210T010000Z', '20261210T020000Z'), upd.etag), (e: CalendarError) => e.kind === 'rejected' && e.conflict === true && /서버에서 먼저 바뀜/.test(e.message));
  await assert.rejects(ad.deleteEvent(made.href, upd.etag), (e: CalendarError) => e.conflict === true);
  const cur = (await ad.fetchChanges('/c/', null)).events[0]!;
  await ad.deleteEvent(made.href, cur.etag);
  const after = await ad.fetchChanges('/c/', ch.syncToken);
  assert.deepEqual(after.deleted, [made.href]);
  // 읽기 전용 캘린더는 거절
  await assert.rejects(ad.createEvent('/ro/', ev('n2', 'x', '20261210T010000Z', '20261210T020000Z')), (e: CalendarError) => e.kind === 'rejected');
  // 로그인 실패 · 일시적 오류
  await assert.rejects(new FakeCalendarAdapter(s, 'FAKE-wrong').listCalendars(), (e: CalendarError) => e.kind === 'auth' && !e.message.includes('FAKE-wrong') && !e.message.includes(PASS_A));
  s.fail('transient', { times: 1 });
  await assert.rejects(ad.listCalendars(), (e: CalendarError) => e.kind === 'transient');
  assert.equal((await ad.listCalendars()).length, 2);
  s.fail('other', { op: 'listCalendars' });
  await assert.rejects(ad.listCalendars(), (e: CalendarError) => e.kind === 'other');
});

// ───────────────────────── 되풀이 · 시간대 ─────────────────────────

const day = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d);
const starts = (r: { occurrences: Row[] }) => r.occurrences.map((o) => new Date(o.start_at).toISOString().slice(0, 16));

test('되풀이: 매일(간격 · 횟수), 매주(요일 · 끝나는 날), 매월(날짜 · n번째 요일 · 31일), 매년', () => {
  const daily = expandIcs(ev('d', 'd', '20261201T090000Z', '20261201T100000Z', 'RRULE:FREQ=DAILY;INTERVAL=2;COUNT=4'), day(2026, 11, 1), day(2027, 1, 1));
  assert.deepEqual(starts(daily), ['2026-12-01T09:00', '2026-12-03T09:00', '2026-12-05T09:00', '2026-12-07T09:00']);
  assert.equal(daily.incomplete, false);

  const weekly = expandIcs(ev('w', 'w', '20261130T090000Z', '20261130T093000Z', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20261209T235959Z'), day(2026, 11, 1), day(2027, 1, 1));
  assert.deepEqual(starts(weekly), ['2026-11-30T09:00', '2026-12-02T09:00', '2026-12-04T09:00', '2026-12-07T09:00', '2026-12-09T09:00']);
  // 기간으로 자른다
  assert.deepEqual(starts(expandIcs(ev('w', 'w', '20261130T090000Z', '20261130T093000Z', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR'), day(2026, 12, 3), day(2026, 12, 8))), ['2026-12-04T09:00', '2026-12-07T09:00']);
  // 2주마다
  assert.deepEqual(starts(expandIcs(ev('w2', 'w', '20261201T090000Z', '20261201T093000Z', 'RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=3'), day(2026, 11, 1), day(2027, 2, 1))), ['2026-12-01T09:00', '2026-12-15T09:00', '2026-12-29T09:00']);

  // 31일: 31일이 없는 달은 건너뛴다
  assert.deepEqual(starts(expandIcs(ev('m', 'm', '20270131T090000Z', '20270131T100000Z', 'RRULE:FREQ=MONTHLY;COUNT=4'), day(2027, 1, 1), day(2028, 1, 1))), ['2027-01-31T09:00', '2027-03-31T09:00', '2027-05-31T09:00', '2027-07-31T09:00']);
  // 둘째 화요일 · 마지막 금요일
  assert.deepEqual(starts(expandIcs(ev('m2', 'm', '20261208T090000Z', '20261208T100000Z', 'RRULE:FREQ=MONTHLY;BYDAY=2TU;COUNT=3'), day(2026, 12, 1), day(2027, 6, 1))), ['2026-12-08T09:00', '2027-01-12T09:00', '2027-02-09T09:00']);
  assert.deepEqual(starts(expandIcs(ev('m3', 'm', '20261225T090000Z', '20261225T100000Z', 'RRULE:FREQ=MONTHLY;BYDAY=-1FR;COUNT=3'), day(2026, 12, 1), day(2027, 6, 1))), ['2026-12-25T09:00', '2027-01-29T09:00', '2027-02-26T09:00']);
  assert.deepEqual(starts(expandIcs(ev('m4', 'm', '20261215T090000Z', '20261215T100000Z', 'RRULE:FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=15,-1;COUNT=4'), day(2026, 12, 1), day(2028, 1, 1))), ['2026-12-15T09:00', '2026-12-31T09:00', '2027-03-15T09:00', '2027-03-31T09:00']);

  // 매년(종일)
  const yearly = expandIcs(ics(['UID:y', 'SUMMARY:생일', 'DTSTART;VALUE=DATE:20250310', 'DTEND;VALUE=DATE:20250311', 'RRULE:FREQ=YEARLY']), day(2026, 1, 1), day(2028, 12, 31));
  assert.deepEqual(yearly.occurrences.map((o) => [o.date, o.end_date]), [['2026-03-10', '2026-03-11'], ['2027-03-10', '2027-03-11'], ['2028-03-10', '2028-03-11']]);
  assert.deepEqual(starts(expandIcs(ev('y2', 'y', '20261101T090000Z', '20261101T100000Z', 'RRULE:FREQ=YEARLY;BYMONTH=5,11;COUNT=3'), day(2026, 1, 1), day(2029, 1, 1))), ['2026-11-01T09:00', '2027-05-01T09:00', '2027-11-01T09:00']);
});

test('되풀이: 제외 날짜, 특정 회차만 바뀐 경우(옮김 · 취소)', () => {
  const text = ics(
    ['UID:r1', 'SUMMARY:스탠드업', 'DTSTART;TZID=Asia/Seoul:20261207T093000', 'DTEND;TZID=Asia/Seoul:20261207T094500', 'RRULE:FREQ=DAILY;COUNT=5', 'EXDATE;TZID=Asia/Seoul:20261208T093000'],
    ['UID:r1', 'RECURRENCE-ID;TZID=Asia/Seoul:20261209T093000', 'SUMMARY:스탠드업(늦게)', 'DTSTART;TZID=Asia/Seoul:20261209T140000', 'DTEND;TZID=Asia/Seoul:20261209T141500'],
    ['UID:r1', 'RECURRENCE-ID;TZID=Asia/Seoul:20261210T093000', 'SUMMARY:스탠드업', 'STATUS:CANCELLED', 'DTSTART;TZID=Asia/Seoul:20261210T093000', 'DTEND;TZID=Asia/Seoul:20261210T094500'],
  );
  const r = expandIcs(text, day(2026, 12, 1), day(2026, 12, 31));
  // 서울 09:30 = 00:30Z. 8일은 제외, 9일은 14:00(05:00Z)로 옮김, 10일은 취소
  assert.deepEqual(starts(r), ['2026-12-07T00:30', '2026-12-09T05:00', '2026-12-11T00:30']);
  assert.deepEqual(r.occurrences.map((o) => o.title), ['스탠드업', '스탠드업(늦게)', '스탠드업']);
  assert.equal(r.occurrences[1]!.recurrence_id, '2026-12-09T00:30:00.000Z');
  assert.equal(r.occurrences[1]!.end_at - r.occurrences[1]!.start_at, 15 * 60_000);
});

test('시간대: 서머타임을 넘는 주간 반복은 현지 시각을 지킨다(뉴욕 · 베를린), 없는 시각 · 겹치는 시각', () => {
  // 2026-11-01 뉴욕 서머타임 끝: 09:00 EDT = 13:00Z, 09:00 EST = 14:00Z
  const ny = expandIcs(ev('ny', 'ny', '', '', 'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=3').replace('DTSTART:\r\n', 'DTSTART;TZID=America/New_York:20261019T090000\r\n').replace('DTEND:\r\n', 'DTEND;TZID=America/New_York:20261019T100000\r\n'), day(2026, 10, 1), day(2026, 12, 1));
  assert.deepEqual(starts(ny), ['2026-10-19T13:00', '2026-10-26T13:00', '2026-11-02T14:00']);
  assert.ok(ny.occurrences.every((o) => o.end_at - o.start_at === 3600_000));
  // 2027-03-28 베를린 서머타임 시작: 10:00 CET = 09:00Z, 10:00 CEST = 08:00Z
  const be = expandIcs(ics(['UID:be', 'SUMMARY:be', 'DTSTART;TZID=Europe/Berlin:20270321T100000', 'DTEND;TZID=Europe/Berlin:20270321T110000', 'RRULE:FREQ=WEEKLY;COUNT=2']), day(2027, 3, 1), day(2027, 4, 30));
  assert.deepEqual(starts(be), ['2027-03-21T09:00', '2027-03-28T08:00']);
  // 없는 시각(뉴욕 2027-03-14 02:30)은 앞 시간대의 오프셋으로(=03:30 EDT = 07:30Z), 겹치는 시각(2026-11-01 01:30)은 앞의 것(EDT, 05:30Z)
  assert.equal(new Date(zonedToUtc('2027-03-14', '02:30:00', 'America/New_York')).toISOString(), '2027-03-14T07:30:00.000Z');
  assert.equal(new Date(zonedToUtc('2026-11-01', '01:30:00', 'America/New_York')).toISOString(), '2026-11-01T05:30:00.000Z');
  assert.equal(new Date(zonedToUtc('2026-12-07', '09:30:00', 'Asia/Seoul')).toISOString(), '2026-12-07T00:30:00.000Z');
  // UTC+ 서머타임(베를린): 없는 시각 2027-03-28 02:30 → 03:30 CEST = 01:30Z, 겹치는 시각 2026-10-25 02:30 → 앞의 CEST = 00:30Z
  assert.equal(new Date(zonedToUtc('2027-03-28', '02:30:00', 'Europe/Berlin')).toISOString(), '2027-03-28T01:30:00.000Z');
  assert.equal(new Date(zonedToUtc('2026-10-25', '02:30:00', 'Europe/Berlin')).toISOString(), '2026-10-25T00:30:00.000Z');
  // 전환 바로 앞뒤의 보통 시각
  assert.equal(new Date(zonedToUtc('2027-03-28', '01:59:00', 'Europe/Berlin')).toISOString(), '2027-03-28T00:59:00.000Z');
  assert.equal(new Date(zonedToUtc('2027-03-28', '03:00:00', 'Europe/Berlin')).toISOString(), '2027-03-28T01:00:00.000Z');
  assert.equal(new Date(zonedToUtc('2026-10-25', '03:00:00', 'Europe/Berlin')).toISOString(), '2026-10-25T02:00:00.000Z');
  assert.equal(new Date(zonedToUtc('2026-10-25', '01:59:00', 'Europe/Berlin')).toISOString(), '2026-10-24T23:59:00.000Z');
  // 남반구(시드니, UTC+10/+11): 2026-10-04 02:30은 없는 시각 → 03:30 AEDT = 16:30Z(전날), 2027-04-04 02:30은 겹침 → 앞의 AEDT = 15:30Z(전날)
  assert.equal(new Date(zonedToUtc('2026-10-04', '02:30:00', 'Australia/Sydney')).toISOString(), '2026-10-03T16:30:00.000Z');
  assert.equal(new Date(zonedToUtc('2027-04-04', '02:30:00', 'Australia/Sydney')).toISOString(), '2027-04-03T15:30:00.000Z');
});

test('되풀이: 지원하지 않는 규칙은 첫 회차만 보이고 "다 풀지 못함" 표시를 남긴다(조회 결과에도)', async () => {
  for (const rule of ['RRULE:FREQ=HOURLY;COUNT=5', 'RRULE:FREQ=MONTHLY;BYDAY=MO,TU;BYSETPOS=-1', 'RRULE:FREQ=YEARLY;BYWEEKNO=20']) {
    const r = expandIcs(ev('u', '이상한 반복', '20261207T090000Z', '20261207T100000Z', rule), day(2026, 12, 1), day(2027, 12, 1));
    assert.equal(r.incomplete, true, rule);
    assert.deepEqual(starts(r), ['2026-12-07T09:00'], rule);
  }
  const h = home();
  try {
    const A = addConnection(h.db, h.store, { name: '가짜', preset: 'fake' }, 'test');
    const s = new FakeCalendarServer();
    s.addCalendar('/x/', { name: 'X' });
    s.putEvent('/x/', ev('u', '이상한 반복', '20261207T090000Z', '20261207T100000Z', 'RRULE:FREQ=HOURLY;COUNT=5'));
    s.putEvent('/x/', ev('ok', '보통 반복', '20261207T080000Z', '20261207T083000Z', 'RRULE:FREQ=DAILY;COUNT=2'));
    registerFakeServer(A.id, s);
    assert.equal((await syncConnection(h.db, h.store, A.id)).ok, true, '비밀값이 없어도 비밀번호를 걸지 않은 가짜 서버에는 붙는다');
    const occ = listOccurrences(h.db, RANGE);
    assert.deepEqual(occ.map((o) => [o.title, o.recurrence_incomplete]), [['보통 반복', false], ['이상한 반복', true], ['보통 반복', false]]);
    assert.equal(h.db.get("SELECT recurrence_incomplete FROM calendar_events WHERE uid = 'u'")!.recurrence_incomplete, 1);
  } finally {
    h.done();
  }
});

test('종일 일정은 보는 쪽 시간대가 어디든 하루 밀리지 않는다', async () => {
  const prevTz = process.env.TZ;
  const h = home();
  try {
    const A = addConnection(h.db, h.store, { name: '가짜', preset: 'fake' }, 'test');
    const s = new FakeCalendarServer();
    s.addCalendar('/x/', { name: 'X' });
    s.putEvent('/x/', ics(['UID:xmas', 'SUMMARY:성탄절', 'DTSTART;VALUE=DATE:20261225', 'DTEND;VALUE=DATE:20261226']));
    s.putEvent('/x/', ics(['UID:trip', 'SUMMARY:여행', 'DTSTART;VALUE=DATE:20261226', 'DTEND;VALUE=DATE:20261229']));
    registerFakeServer(A.id, s);
    await syncConnection(h.db, h.store, A.id);
    for (const tz of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Seoul', 'UTC']) {
      process.env.TZ = tz;
      const dayStart = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime();
      const on25 = listOccurrences(h.db, { from: dayStart(2026, 12, 25), to: dayStart(2026, 12, 26) });
      assert.deepEqual(on25.map((o) => [o.title, o.all_day, o.start, o.end]), [['성탄절', true, '2026-12-25', '2026-12-26']], tz);
      assert.equal(on25[0]!.start_at, dayStart(2026, 12, 25), tz);
      const on27 = listOccurrences(h.db, { from: dayStart(2026, 12, 27), to: dayStart(2026, 12, 28) });
      assert.deepEqual(on27.map((o) => o.title), ['여행'], tz);
      assert.deepEqual(listOccurrences(h.db, { from: dayStart(2026, 12, 29), to: dayStart(2026, 12, 30) }).map((o) => o.title), [], tz);
    }
  } finally {
    if (prevTz === undefined) delete process.env.TZ;
    else process.env.TZ = prevTz;
    h.done();
  }
});

test('조회: 길이가 0인 일정(끝이 없거나 시작 = 끝)이 기간의 시작 경계에 있어도 빠지지 않는다', async () => {
  const h = home();
  try {
    const A = addConnection(h.db, h.store, { name: '가짜', preset: 'fake' }, 'test');
    const s = new FakeCalendarServer();
    s.addCalendar('/x/', { name: 'X' });
    s.putEvent('/x/', ics(['UID:z1', 'SUMMARY:끝 없음', 'DTSTART:20261207T000000Z']));
    s.putEvent('/x/', ics(['UID:z2', 'SUMMARY:시작=끝', 'DTSTART:20261207T000000Z', 'DTEND:20261207T000000Z']));
    registerFakeServer(A.id, s);
    assert.equal((await syncConnection(h.db, h.store, A.id)).ok, true);
    assert.deepEqual(titles(listOccurrences(h.db, RANGE)), ['끝 없음', '시작=끝']);
    // 끝 경계(to)는 포함하지 않는다
    assert.deepEqual(titles(listOccurrences(h.db, { from: Date.UTC(2026, 11, 6), to: Date.UTC(2026, 11, 7) })), []);
  } finally {
    h.done();
  }
});

test('로그인 알림을 닫은 뒤 새 비밀값을 넣으면: 다시 틀리면 알림이 새로 생기고, 맞으면 "로그인이 다시 됨"이 남는다', async () => {
  const h = home();
  try {
    const { A, sa } = twoAccounts(h);
    const t0 = Date.UTC(2026, 11, 3, 0, 0);
    const notes = () => listInbox(h.db, { status: 'all' }).filter((i) => i.kind === 'calendar_login');
    const pending = () => listInbox(h.db).filter((i) => i.kind === 'calendar_login');
    sa.password = 'FAKE-calpass-A-rotated';
    await syncConnection(h.db, h.store, A.id, { at: t0 });
    assert.equal(notes().length, 1);
    resolveInbox(h.db, notes()[0]!.id, 'ok', undefined, 'user:web');

    // 틀린 새 비밀값: 주기 실행이 다시 돌고, 실패하면 확인함에 새로 알린다(조용히 멈추지 않는다)
    setConnectionSecret(h.db, h.store, A.id, 'FAKE-calpass-A-wrong', 'test');
    const r1 = await syncDue(h.db, h.store, { at: t0 + 60_000 });
    assert.equal(r1.find((r) => r.connection_id === A.id)?.error?.kind, 'auth');
    assert.equal(pending().length, 1);
    assert.equal(getConnection(h.db, h.store, A.id).status, 'login_required');
    // 같은 실패 묶음에서는 더 쌓지 않는다
    await syncConnection(h.db, h.store, A.id, { at: t0 + 2 * 60_000 });
    assert.equal(notes().length, 2);

    // 맞는 새 비밀값: 다시 되고 calendar.login_ok가 남으며 대기 알림이 닫힌다
    setConnectionSecret(h.db, h.store, A.id, 'FAKE-calpass-A-rotated', 'test');
    const r2 = await syncDue(h.db, h.store, { at: t0 + 3 * 60_000 });
    assert.equal(r2.find((r) => r.connection_id === A.id)?.ok, true);
    assert.equal(getConnection(h.db, h.store, A.id).status, 'ok');
    assert.equal(pending().length, 0);
    assert.equal(listEvents(h.db, { limit: 1000 }).filter((e) => e.type === 'calendar.login_ok').length, 1);
  } finally {
    h.done();
  }
});

test('일정 모델: 참석자 · 주최자가 나인지 · 상태 · 시간대 · 장소 · 설명을 담는다', async () => {
  const h = home();
  try {
    const A = addConnection(h.db, h.store, { name: '가짜', preset: 'fake', username: 'me@example.test' }, 'test');
    const s = new FakeCalendarServer();
    s.addCalendar('/x/', { name: 'X' });
    s.putEvent('/x/', ics([
      'UID:m1', 'SUMMARY:설계 검토\\, 1차', 'DTSTART;TZID=Asia/Seoul:20261207T140000', 'DTEND;TZID=Asia/Seoul:20261207T150000',
      'LOCATION:본사 2층', 'DESCRIPTION:안건:\\n1. 일정 모델\\n2. 동기화', 'STATUS:TENTATIVE',
      'ORGANIZER;CN=나:mailto:ME@example.test',
      'ATTENDEE;CN="김 철수";PARTSTAT=ACCEPTED:mailto:kim@example.test',
      'ATTENDEE;PARTSTAT=NEEDS-ACTION;CN=이영희:mailto:lee@exam',
      ' ple.test',
    ]));
    s.putEvent('/x/', ics(['UID:m2', 'SUMMARY:남이 연 회의', 'DTSTART:20261207T070000Z', 'DTEND:20261207T080000Z', 'ORGANIZER:mailto:boss@example.test']));
    registerFakeServer(A.id, s);
    await syncConnection(h.db, h.store, A.id);
    const [m1, m2] = listOccurrences(h.db, RANGE); // 서울 14:00 = 05:00Z 가 07:00Z 보다 먼저
    assert.equal(m1!.title, '설계 검토, 1차');
    assert.equal(m1!.description, '안건:\n1. 일정 모델\n2. 동기화');
    assert.equal(m1!.location, '본사 2층');
    assert.equal(m1!.status, 'tentative');
    assert.equal(m1!.tz, 'Asia/Seoul');
    assert.equal(m1!.start, '2026-12-07T05:00:00.000Z');
    assert.equal(m1!.organizer_is_me, true);
    assert.deepEqual(m1!.attendees, [{ name: '김 철수', email: 'kim@example.test', status: 'accepted' }, { name: '이영희', email: 'lee@example.test', status: 'needs-action' }]);
    assert.equal(m2!.organizer_is_me, false);
    const row = h.db.get("SELECT * FROM calendar_events WHERE uid = 'm1'")!;
    assert.deepEqual([row.etag != null, row.href, typeof row.fetched_at, typeof row.updated_at], [true, '/x/m1.ics', 'number', 'number']);
    // 취소된 일정은 기본으로 빠진다
    s.putEvent('/x/', ics(['UID:m2', 'SUMMARY:남이 연 회의', 'DTSTART:20261207T070000Z', 'DTEND:20261207T080000Z', 'STATUS:CANCELLED']));
    await syncConnection(h.db, h.store, A.id);
    assert.deepEqual(titles(listOccurrences(h.db, RANGE)), ['설계 검토, 1차']);
    assert.deepEqual(titles(listOccurrences(h.db, { ...RANGE, includeCancelled: true })), ['설계 검토, 1차', '남이 연 회의']);
  } finally {
    h.done();
  }
});

test('주기 실행: 간격(설정 calendar_sync_min, 기본 10분)이 되면 켜 둔 계정만 돈다. 아이디가 없는 CalDAV 계정은 건너뛰고, 손으로 돌리면 접속 없이 아이디가 없다고 알린다', async () => {
  const h = home();
  try {
    const { A, sa } = twoAccounts(h);
    addConnection(h.db, h.store, { name: '네이버', preset: 'naver' }, 'test');
    const t0 = Date.UTC(2026, 11, 3, 0, 0);
    const first = await syncDue(h.db, h.store, { at: t0 });
    assert.deepEqual(first.map((r) => r.name).sort(), ['가짜 A', '가짜 B']);
    assert.equal((await syncDue(h.db, h.store, { at: t0 + 5 * 60_000 })).length, 0);
    assert.equal((await syncDue(h.db, h.store, { at: t0 + 10 * 60_000 })).length, 2);
    const { updateSettings } = await import('../src/core/settings.ts');
    updateSettings(h.db, { calendar_sync_min: 30 }, 'test');
    sa.calls.length = 0;
    await syncDue(h.db, h.store, { at: t0 + 20 * 60_000 });
    assert.equal(sa.calls.length, 0);
    const r = await syncConnection(h.db, h.store, '네이버');
    assert.equal(r.ok, false);
    assert.match(r.error!.message, /아이디가 없어 CalDAV에 로그인할 수 없습니다/);
    void A;
  } finally {
    h.done();
  }
});

test('calendar CLI: fake 계정 + 예시 일정 채우기 · sync · list · hide/show · events(기본 오늘부터 7일) — 출력에 비밀값이 없다', () => {
  const dir = tmp('cal-cli');
  const sdir = tmp('cal-cli-secrets');
  const bin = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
  const outs: string[] = [];
  const iris = (args: string[], input?: string) => {
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', bin, ...args, '--home', dir], { encoding: 'utf8', input, env: { ...process.env, NO_COLOR: '1', IRIS_SECRETS_FILE: join(sdir, 's.json') } });
    outs.push(r.stdout, r.stderr);
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  try {
    assert.equal(iris(['connect', 'add', '--name', '가짜1', '--preset', 'fake']).code, 0);
    assert.equal(iris(['connect', 'add', '--name', '가짜2', '--preset', 'fake']).code, 0);
    assert.equal(iris(['connect', 'secret', '가짜1'], `${PASS_A}\n`).code, 0);
    const seed = iris(['calendar', 'fake-seed', '가짜1']);
    assert.equal(seed.code, 0, seed.err);
    assert.equal(iris(['calendar', 'fake-seed', '가짜2']).code, 0);
    const sync = iris(['calendar', 'sync', '--json']);
    assert.equal(sync.code, 0, sync.err);
    const S = JSON.parse(sync.out);
    assert.equal(S.length, 2);
    assert.ok(S.every((r: Row) => r.ok), sync.out);
    const one = iris(['calendar', 'sync', '가짜1']);
    assert.equal(one.code, 0, one.err);

    const list = iris(['calendar', 'list', '--json']);
    const L = JSON.parse(list.out);
    assert.ok(L.length >= 4, list.out);
    assert.ok(L.some((c: Row) => c.read_only), '공유받은(읽기 전용) 캘린더');
    const human = iris(['calendar', 'list']);
    assert.match(human.out, /가짜1/);
    assert.match(human.out, /가짜2/);

    const ev1 = JSON.parse(iris(['calendar', 'events', '--json']).out);
    assert.ok(ev1.length >= 4, JSON.stringify(ev1));
    const accounts = new Set(ev1.map((o: Row) => o.connection_name));
    assert.deepEqual([...accounts].sort(), ['가짜1', '가짜2']);
    const sorted = [...ev1].sort((a: Row, b: Row) => a.start_at - b.start_at);
    assert.deepEqual(ev1.map((o: Row) => o.start_at), sorted.map((o: Row) => o.start_at));
    const today = new Date();
    const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    assert.ok(ev1.every((o: Row) => o.end_at > t0 && o.start_at < t0 + 7 * 86400_000));
    assert.ok(ev1.some((o: Row) => o.recurring), '예시에 되풀이 일정이 있다');

    const shared = L.find((c: Row) => c.read_only && c.connection_name === '가짜1');
    assert.equal(iris(['calendar', 'hide', shared.id]).code, 0);
    const ev2 = JSON.parse(iris(['calendar', 'events', '--json', '--account', '가짜1']).out);
    assert.ok(ev2.every((o: Row) => o.calendar_id !== shared.id && o.connection_name === '가짜1'));
    assert.equal(iris(['calendar', 'show', shared.id]).code, 0);
    const human2 = iris(['calendar', 'events', '--from', '2026-01-01', '--to', '2026-01-02']);
    assert.equal(human2.code, 0, human2.err);
    const h3 = iris(['calendar', 'events']);
    assert.equal(h3.code, 0, h3.err);
    assert.ok(h3.out.split('\n').length > 4, h3.out);
    assert.equal(iris(['calendar', 'events', '--from', '어제쯤']).code, 1);
    assert.equal(iris(['calendar', 'hide', '없는 캘린더']).code, 1);
    assert.equal(outs.join('').includes(PASS_A), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(sdir, { recursive: true, force: true });
  }
});

test('calendar HTTP API: 목록 · 켜고 끔 · 동기화 · 일정 조회(기존 인증 · 응답 모양)', async () => {
  const w = world();
  const store = new MemorySecretStore();
  const app = createApp(w.db, { port: 0, token: 'secret-token', webDir: join(w.db.home, 'no-web'), secrets: store });
  const { port } = await app.listen();
  const call = async (method: string, path: string, body?: unknown, auth = true) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(auth ? { authorization: 'Bearer secret-token' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null, text };
  };
  try {
    const h = { db: w.db, store, dir: w.db.home, done: () => {} };
    const { A } = twoAccounts(h);
    assert.equal((await call('GET', '/api/calendars', undefined, false)).status, 401);
    const s1 = await call('POST', '/api/calendars/sync', {});
    assert.equal(s1.status, 200, s1.text);
    assert.equal(s1.json.length, 2);
    const s2 = await call('POST', '/api/calendars/sync', { account: '가짜 A' });
    assert.deepEqual(s2.json.map((r: Row) => r.connection_id), [A.id]);
    const cals = (await call('GET', '/api/calendars')).json;
    assert.equal(cals.length, 4);
    const team = cals.find((c: Row) => c.name === '팀(공유받음)');
    const ev1 = await call('GET', '/api/calendar-events?from=2026-12-07&to=2026-12-08');
    assert.equal(ev1.status, 200, ev1.text);
    assert.deepEqual(titles(ev1.json), ['팀 점심', 'B 통화', 'A 회의', '가족 저녁'].filter((t) => ev1.json.some((o: Row) => o.title === t)));
    assert.ok(ev1.json.length >= 3);
    const p = await call('PATCH', `/api/calendars/${team.id}`, { visible: false });
    assert.equal(p.json.visible, false);
    const ev2 = await call('GET', `/api/calendar-events?from=2026-12-06&to=2026-12-09&account=${encodeURIComponent('가짜 A')}`);
    assert.deepEqual(titles(ev2.json), ['A 회의']);
    assert.equal((await call('GET', '/api/calendar-events?from=nope')).status, 400);
    assert.equal((await call('PATCH', '/api/calendars/cal_nope', { visible: true })).status, 404);
    assert.equal(JSON.stringify([s1.json, cals, ev1.json]).includes(PASS_A), false);
  } finally {
    await app.close();
    w.cleanup();
  }
});

test('예시 일정 채우기: 같은 것을 두 번 채워도 늘지 않는다', () => {
  const s = new FakeCalendarServer();
  seedFakeServer(s, Date.UTC(2026, 11, 3, 3));
  const n = [...s.calendars.values()].reduce((a, c) => a + c.events.size, 0);
  seedFakeServer(s, Date.UTC(2026, 11, 3, 3));
  assert.equal([...s.calendars.values()].reduce((a, c) => a + c.events.size, 0), n);
  assert.ok(s.calendars.size >= 3);
});
