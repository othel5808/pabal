// 통합 화면(6단계)이 쓰는 API: 화면에서 내 일정 만들기 · 고치기 · 지우기, 연결 계정 접속 시험, 서비스 미리 설정.
// 가짜 어댑터(메모리 안의 가짜 캘린더 서버)로만 돈다. 어떤 실제 서버에도 접속하지 않는다. 비밀값은 메모리 보관소에만 둔다(지어낸 값).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { world } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { listEvents } from '../src/core/events.ts';
import { createApp } from '../src/server/server.ts';
import { addConnection, setConnectionSecret } from '../src/connect/accounts.ts';
import { MemorySecretStore } from '../src/connect/secrets.ts';
import { FakeCalendarServer, registerFakeServer } from '../src/connect/fake.ts';
import { syncConnection, listOccurrences } from '../src/connect/calendar.ts';
import { createCalendarEvent, updateCalendarEvent, deleteCalendarEvent } from '../src/connect/calendar-write.ts';
import { parseIcs } from '../src/connect/ical.ts';

const PASS = 'FAKE-write-pass-ZK19';
const AT = Date.UTC(2026, 11, 3, 1);
const RANGE = { from: Date.UTC(2026, 11, 1), to: Date.UTC(2026, 11, 20) };

function ics(...lines: string[]): string {
  return `${['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//iris test//EN', 'BEGIN:VEVENT', ...lines, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')}\r\n`;
}

async function setup() {
  const w = world();
  const store = new MemorySecretStore();
  const A = addConnection(w.db, store, { name: '가짜 쓰기', preset: 'fake' }, 'test');
  setConnectionSecret(w.db, store, A.id, PASS, 'test');
  const s = new FakeCalendarServer({ password: PASS });
  s.addCalendar('/w/mine/', { name: '내 캘린더', color: '#3b82f6' });
  s.addCalendar('/w/ro/', { name: '공유받음', readOnly: true });
  s.putEvent('/w/mine/', ics('UID:meet', 'SUMMARY:회의(참석자)', 'DTSTART:20261208T010000Z', 'DTEND:20261208T020000Z', 'ORGANIZER:mailto:me@iris.fake', 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:kim@iris.fake'));
  s.putEvent('/w/mine/', ics('UID:daily', 'SUMMARY:매일 산책', 'DTSTART:20261201T090000Z', 'DTEND:20261201T093000Z', 'RRULE:FREQ=DAILY;COUNT=5'));
  s.putEvent('/w/ro/', ics('UID:ro1', 'SUMMARY:남의 일정', 'DTSTART:20261209T010000Z', 'DTEND:20261209T020000Z'));
  registerFakeServer(A.id, s);
  const r = await syncConnection(w.db, store, A.id, { at: AT });
  assert.equal(r.ok, true, JSON.stringify(r));
  const cal = (name: string) => w.db.get('SELECT * FROM calendars WHERE name = ?', name)!;
  const occ = () => listOccurrences(w.db, RANGE);
  return { w, db: w.db, store, A, s, cal, occ };
}

const serverTitles = (s: FakeCalendarServer, href: string) => [...s.calendars.get(href)!.events.values()].map((e) => parseIcs(e.ics)[0]!.summary).sort();

test('일정 만들기: 고른 계정 · 캘린더의 서버에 넣고 DB 사본에도 바로 보인다. 다음 동기화는 아무것도 바꾸지 않는다', async () => {
  const { w, db, store, A, s, cal, occ } = await setup();
  try {
    const made = await createCalendarEvent(db, store, { calendar: cal('내 캘린더').id, title: '치과', start: '2026-12-10T14:00', end: '2026-12-10T15:00', tz: 'Asia/Seoul', location: '역 앞', description: '정기 검진' }, 'test', { at: AT });
    assert.equal(made.title, '치과');
    assert.equal(made.start_at, Date.UTC(2026, 11, 10, 5));
    assert.equal(made.end_at, Date.UTC(2026, 11, 10, 6));
    assert.equal(made.editable, true);
    assert.ok(serverTitles(s, '/w/mine/').includes('치과'));
    const o = occ().find((x) => x.title === '치과')!;
    assert.equal(o.location, '역 앞');
    assert.equal(o.connection_name, '가짜 쓰기');
    // 종일 일정: 끝은 다음 날(끝 날짜 제외)
    const allDay = await createCalendarEvent(db, store, { calendar: cal('내 캘린더').id, title: '연차', start: '2026-12-11', end: '2026-12-13', all_day: true }, 'test', { at: AT });
    assert.equal(allDay.all_day, true);
    assert.equal(allDay.start, '2026-12-11');
    assert.equal(allDay.end, '2026-12-13');
    // 끝을 안 주면 시각 일정은 한 시간, 종일은 하루
    const quick = await createCalendarEvent(db, store, { calendar: cal('내 캘린더').id, title: '빠른 메모', start: '2026-12-12T09:00', tz: 'UTC' }, 'test', { at: AT });
    assert.equal(quick.end_at - quick.start_at, 3_600_000);
    const again = await syncConnection(db, store, A.id, { at: AT + 1000 });
    assert.equal(again.added + again.updated + again.removed, 0, JSON.stringify(again));
    assert.ok(listEvents(db, { limit: 50 }).some((e) => e.type === 'calendar.event_created'));
    assert.equal(JSON.stringify(listEvents(db, { limit: 200 })).includes(PASS), false);
  } finally {
    w.cleanup();
  }
});

test('일정 만들기 거절: 읽기 전용 캘린더, 빈 제목, 끝이 시작보다 앞, 모르는 시간대 — 서버에 아무것도 가지 않는다', async () => {
  const { w, db, store, s, cal } = await setup();
  try {
    const before = s.calls.length;
    await assert.rejects(createCalendarEvent(db, store, { calendar: cal('공유받음').id, title: 'x', start: '2026-12-10T14:00' }, 'test'), (e: any) => e.code === 'read_only' && /읽기 전용/.test(e.message));
    await assert.rejects(createCalendarEvent(db, store, { calendar: cal('내 캘린더').id, title: '  ', start: '2026-12-10T14:00' }, 'test'), (e: any) => e.code === 'bad_event');
    await assert.rejects(createCalendarEvent(db, store, { calendar: cal('내 캘린더').id, title: 'x', start: '2026-12-10T14:00', end: '2026-12-10T13:00' }, 'test'), (e: any) => e.code === 'bad_event');
    await assert.rejects(createCalendarEvent(db, store, { calendar: cal('내 캘린더').id, title: 'x', start: '2026-12-10T14:00', tz: 'Mars/Base' }, 'test'), (e: any) => e.code === 'bad_event');
    await assert.rejects(createCalendarEvent(db, store, { calendar: cal('내 캘린더').id, title: 'x', start: '어제쯤' }, 'test'), (e: any) => e.code === 'bad_event');
    assert.equal(s.calls.filter((c) => c.op === 'createEvent').length, 0);
    assert.equal(s.calls.length, before);
  } finally {
    w.cleanup();
  }
});

test('조회 결과에 고칠 수 있는지와 그 까닭이 붙는다: 읽기 전용 · 참석자 있음', async () => {
  const { w, occ } = await setup();
  try {
    const rows = occ();
    const meet = rows.find((o) => o.title === '회의(참석자)')!;
    assert.equal(meet.editable, false);
    assert.match(meet.lock_reason, /참석자/);
    const ro = rows.find((o) => o.title === '남의 일정')!;
    assert.equal(ro.editable, false);
    assert.match(ro.lock_reason, /읽기 전용/);
    const walk = rows.find((o) => o.title === '매일 산책')!;
    assert.equal(walk.editable, true);
    assert.equal(walk.lock_reason, null);
  } finally {
    w.cleanup();
  }
});

test('일정 고치기: 제목 · 시각 · 장소를 바꾸면 서버와 DB가 같이 바뀐다. 참석자 있음 · 읽기 전용 · 되풀이의 시각은 거절한다', async () => {
  const { w, db, store, A, s, cal, occ } = await setup();
  try {
    const made = await createCalendarEvent(db, store, { calendar: cal('내 캘린더').id, title: '독서', start: '2026-12-10T20:00', end: '2026-12-10T21:00', tz: 'UTC' }, 'test', { at: AT });
    const upd = await updateCalendarEvent(db, store, made.event_id, { title: '독서 모임', start: '2026-12-10T19:00', end: '2026-12-10T21:30', location: '도서관' }, 'test', { at: AT + 1 });
    assert.equal(upd.title, '독서 모임');
    assert.equal(upd.start_at, Date.UTC(2026, 11, 10, 19));
    assert.equal(upd.location, '도서관');
    assert.ok(serverTitles(s, '/w/mine/').includes('독서 모임'));
    // 장소를 비우기
    const cleared = await updateCalendarEvent(db, store, made.event_id, { location: null }, 'test', { at: AT + 2 });
    assert.equal(cleared.location, null);
    const again = await syncConnection(db, store, A.id, { at: AT + 1000 });
    assert.equal(again.added + again.updated + again.removed, 0);

    const meet = occ().find((o) => o.title === '회의(참석자)')!;
    await assert.rejects(updateCalendarEvent(db, store, meet.event_id, { title: 'x' }, 'test'), (e: any) => e.code === 'has_attendees' && /참석자/.test(e.message));
    const ro = occ().find((o) => o.title === '남의 일정')!;
    await assert.rejects(updateCalendarEvent(db, store, ro.event_id, { title: 'x' }, 'test'), (e: any) => e.code === 'read_only');
    const walk = occ().find((o) => o.title === '매일 산책')!;
    await assert.rejects(updateCalendarEvent(db, store, walk.event_id, { start: '2026-12-01T10:00' }, 'test'), (e: any) => e.code === 'recurring_time');
    const renamed = await updateCalendarEvent(db, store, walk.event_id, { title: '매일 걷기' }, 'test', { at: AT + 3 });
    assert.equal(renamed.title, '매일 걷기');
    assert.equal(occ().filter((o) => o.title === '매일 걷기').length, 5);
    assert.equal(s.calls.filter((c) => c.op === 'updateEvent').length, 3);
  } finally {
    w.cleanup();
  }
});

test('서버에서 먼저 바뀐 일정은 고치기 · 지우기가 "서버에서 먼저 바뀜"으로 실패하고 덮어쓰지 않는다', async () => {
  const { w, db, store, s, cal } = await setup();
  try {
    const made = await createCalendarEvent(db, store, { calendar: cal('내 캘린더').id, title: '원래', start: '2026-12-10T08:00', tz: 'UTC' }, 'test', { at: AT });
    const row = db.get('SELECT * FROM calendar_events WHERE id = ?', made.event_id)!;
    s.putEvent('/w/mine/', String(row.raw).replace('SUMMARY:원래', 'SUMMARY:남이 고침'), row.href);
    await assert.rejects(updateCalendarEvent(db, store, made.event_id, { title: '내가 고침' }, 'test'), (e: any) => e.code === 'conflict' && e.status === 409 && /먼저 바뀜/.test(e.message));
    await assert.rejects(deleteCalendarEvent(db, store, made.event_id, 'test'), (e: any) => e.code === 'conflict');
    assert.ok(serverTitles(s, '/w/mine/').includes('남이 고침'));
  } finally {
    w.cleanup();
  }
});

test('일정 지우기: 서버와 DB에서 지운다. 되풀이는 모든 회차가 지워진다. 읽기 전용은 거절', async () => {
  const { w, db, store, s, cal, occ } = await setup();
  try {
    const made = await createCalendarEvent(db, store, { calendar: cal('내 캘린더').id, title: '지울 것', start: '2026-12-10T08:00', tz: 'UTC' }, 'test', { at: AT });
    await deleteCalendarEvent(db, store, made.event_id, 'test');
    assert.equal(serverTitles(s, '/w/mine/').includes('지울 것'), false);
    assert.equal(db.get('SELECT 1 FROM calendar_events WHERE id = ?', made.event_id), undefined);
    const walk = occ().find((o) => o.title === '매일 산책')!;
    await deleteCalendarEvent(db, store, walk.event_id, 'test');
    assert.equal(occ().some((o) => o.title === '매일 산책'), false);
    const ro = occ().find((o) => o.title === '남의 일정')!;
    await assert.rejects(deleteCalendarEvent(db, store, ro.event_id, 'test'), (e: any) => e.code === 'read_only');
    await assert.rejects(deleteCalendarEvent(db, store, 'cev_nope', 'test'), (e: any) => e.status === 404);
    assert.ok(listEvents(db, { limit: 50 }).some((e) => e.type === 'calendar.event_deleted'));
  } finally {
    w.cleanup();
  }
});

test('로그인이 안 되면 쓰기는 오류로 끝나고 오류 글에 비밀값이 없다', async () => {
  const { w, db, store, A, cal } = await setup();
  try {
    setConnectionSecret(db, store, A.id, 'FAKE-wrong-pass-77', 'test');
    await assert.rejects(createCalendarEvent(db, store, { calendar: cal('내 캘린더').id, title: 'x', start: '2026-12-10T08:00' }, 'test'), (e: any) => e.code === 'calendar_auth' && !e.message.includes('FAKE-wrong-pass-77') && !e.message.includes(PASS));
  } finally {
    w.cleanup();
  }
});

test('HTTP API: 일정 만들기 · 고치기 · 지우기, 연결 계정 접속 시험, 서비스 미리 설정 — 응답에 비밀값이 없다', async () => {
  const { w, db, store, A, cal } = await setup();
  const app = createApp(db, { port: 0, webDir: join(db.home, 'no-web'), secrets: store });
  const { port } = await app.listen();
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null, text };
  };
  try {
    const c = await call('POST', '/api/calendar-events', { calendar: cal('내 캘린더').id, title: '화면에서', start: '2026-12-15T10:00', end: '2026-12-15T11:00', tz: 'UTC' });
    assert.equal(c.status, 200, c.text);
    assert.equal(c.json.title, '화면에서');
    const p = await call('PATCH', `/api/calendar-events/${c.json.event_id}`, { title: '화면에서 고침', description: '메모' });
    assert.equal(p.status, 200, p.text);
    assert.equal(p.json.description, '메모');
    const ev = await call('GET', '/api/calendar-events?from=2026-12-15&to=2026-12-15');
    assert.deepEqual(ev.json.map((o: Row) => o.title), ['화면에서 고침']);
    assert.equal((await call('POST', '/api/calendar-events', { calendar: cal('공유받음').id, title: 'x', start: '2026-12-15T10:00' })).status, 403);
    const d = await call('DELETE', `/api/calendar-events/${c.json.event_id}`);
    assert.equal(d.status, 200, d.text);
    assert.equal((await call('GET', '/api/calendar-events?from=2026-12-15&to=2026-12-15')).json.length, 0);

    const t = await call('POST', `/api/connections/${A.id}/test`, {});
    assert.equal(t.status, 200, t.text);
    assert.equal(t.json.ok, true);
    assert.deepEqual(t.json.calendars.map((x: Row) => x.name).sort(), ['공유받음', '내 캘린더']);
    setConnectionSecret(db, store, A.id, 'FAKE-wrong-pass-88', 'test');
    const bad = await call('POST', `/api/connections/${A.id}/test`, {});
    assert.equal(bad.json.ok, false);
    assert.equal(bad.json.error.kind, 'auth');
    assert.equal(bad.text.includes('FAKE-wrong-pass-88'), false);

    const pr = await call('GET', '/api/connection-presets');
    assert.equal(pr.status, 200, pr.text);
    const naver = pr.json.find((x: Row) => x.name === 'naver');
    assert.equal(naver.caldav.host, 'caldav.calendar.naver.com');
    assert.equal(naver.imap.port, 993);
    assert.equal(pr.json.find((x: Row) => x.name === 'gmail').caldav_oauth_only, true);
    // 미리 설정 경로가 계정 하나 읽기(/api/connections/:id)에 먹히지 않는다
    const conns = (await call('GET', '/api/connections')).json;
    assert.equal(conns.length, 1);
    // 마지막 동기화 때와 오류가 연결 계정 목록에 실린다(화면의 동기화 표시)
    assert.equal(conns[0].last_sync_at, AT);
    assert.equal(conns[0].last_sync_error, null);

    for (const r of [c, p, t]) assert.equal(r.text.includes(PASS), false);
  } finally {
    await app.close();
    w.cleanup();
  }
});

test('되풀이 일정의 바뀐 회차(RECURRENCE-ID) 하나에만 참석자 · 다른 주최자가 있어도 모든 회차가 잠기고 고치기 · 지우기가 거절된다', async () => {
  const { w, db, store, A, s, occ } = await setup();
  try {
    const multi = (...overrideLines: string[]) => `${[
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//iris test//EN',
      'BEGIN:VEVENT', ...overrideLines.slice(0, 2), 'DTSTART:20261202T030000Z', 'DTEND:20261202T040000Z', 'RRULE:FREQ=DAILY;COUNT=4', 'END:VEVENT',
      'BEGIN:VEVENT', overrideLines[0]!, 'RECURRENCE-ID:20261203T030000Z', 'DTSTART:20261203T050000Z', 'DTEND:20261203T060000Z', ...overrideLines.slice(2), 'END:VEVENT',
      'END:VCALENDAR'].join('\r\n')}\r\n`;
    s.putEvent('/w/mine/', multi('UID:series-att', 'SUMMARY:주간 점검', 'SUMMARY:주간 점검(손님)', 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:lee@iris.fake'));
    s.putEvent('/w/mine/', multi('UID:series-org', 'SUMMARY:아침 회의', 'SUMMARY:아침 회의(남이 주최)', 'ORGANIZER:mailto:boss@other.fake'));
    const r = await syncConnection(db, store, A.id, { at: AT + 10 });
    assert.equal(r.ok, true, JSON.stringify(r));
    for (const [title, code] of [['주간 점검', 'has_attendees'], ['아침 회의', 'not_organizer']] as const) {
      const rows = occ().filter((o) => String(o.title).startsWith(title));
      assert.equal(rows.length, 4, title);
      for (const o of rows) assert.equal(o.editable, false, `${o.title} ${o.start}`);
      const plain = rows.find((o) => o.title === title)!;
      const before = s.calls.length;
      await assert.rejects(updateCalendarEvent(db, store, plain.occurrence_id, { title: 'x' }, 'test'), (e: any) => e.code === code);
      await assert.rejects(deleteCalendarEvent(db, store, plain.event_id, 'test'), (e: any) => e.code === code);
      assert.equal(s.calls.length, before);
    }
  } finally {
    w.cleanup();
  }
});
