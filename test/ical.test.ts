// iCalendar 글 ↔ 공통 일정 모델: 쓰기(writeIcs) · 읽기(parseIcs) 왕복, 고쳐 쓰기(patchIcs)가 모르는 항목을 잃지 않는지.
// 실제 서비스들이 내는 모양을 흉내 낸 예시는 모두 지어낸 값이다(주소 · 이름 · UID).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIcs, type IcsTime } from '../src/connect/ical.ts';
import { patchIcs, vtimezoneLines, writeIcs, type EventDraft } from '../src/connect/icalwrite.ts';
import { expandIcs, zonedToUtc } from '../src/connect/recur.ts';

const STAMP = Date.UTC(2026, 11, 3, 1, 2, 3);
const T = (date: string, time: string | null = null, tz: string | null = null): IcsTime => ({ date, time, tz });
const lines = (s: string) => s.split('\r\n').filter(Boolean);
/** 한 줄 짜리로 편 글(접힌 줄을 이어 붙임). */
const unfolded = (s: string) => s.replace(/\r\n[ \t]/g, '').split('\r\n').filter(Boolean);

test('쓰기 → 읽기 왕복: 글자 이스케이프(\\ ; , 줄바꿈), 75바이트 줄 접기(한글을 가르지 않음)', () => {
  const summary = '회의; 준비, 자료\\경로 "따옴표"';
  const description = `첫 줄\n둘째 줄, 쉼표; 세미콜론\\역슬래시\n${'아주 긴 한글 설명이 여러 번 되풀이됩니다. '.repeat(8)}`;
  const text = writeIcs([{ uid: 'esc-1@iris.test', summary, description, location: '서울, 중구; 3층', start: T('2026-12-10', '09:00:00', 'UTC'), end: T('2026-12-10', '10:00:00', 'UTC') }], { stamp: STAMP });
  assert.ok(text.endsWith('\r\n'));
  for (const l of lines(text)) assert.ok(Buffer.byteLength(l) <= 75, `75바이트를 넘는 줄: ${l}`);
  assert.ok(lines(text).some((l) => l.startsWith(' ')), '긴 줄은 접힌다');
  // 접힌 자리에서 여러 바이트 글자가 갈리지 않는다(각 줄이 올바른 UTF-8).
  for (const l of lines(text)) assert.equal(Buffer.from(l, 'utf8').toString('utf8'), l);
  assert.match(unfolded(text).find((l) => l.startsWith('SUMMARY'))!, /^SUMMARY:회의\\; 준비\\, 자료\\\\경로 "따옴표"$/);
  const [e] = parseIcs(text);
  assert.equal(e!.summary, summary);
  assert.equal(e!.description, description);
  assert.equal(e!.location, '서울, 중구; 3층');
  assert.equal(e!.uid, 'esc-1@iris.test');
});

test('쓰기 → 읽기 왕복: 시간대가 붙은 시각(VTIMEZONE 함께) · UTC · 종일 · 떠 있는 시각', () => {
  const zoned = writeIcs([{ uid: 'z@iris.test', summary: 'z', start: T('2026-12-10', '09:30:00', 'Asia/Seoul'), end: T('2026-12-10', '10:00:00', 'Asia/Seoul') }], { stamp: STAMP });
  assert.ok(zoned.includes('DTSTART;TZID=Asia/Seoul:20261210T093000'));
  assert.ok(zoned.includes('BEGIN:VTIMEZONE\r\nTZID:Asia/Seoul'), 'TZID를 쓰면 VTIMEZONE 정의도 붙인다');
  assert.ok(zoned.indexOf('BEGIN:VTIMEZONE') < zoned.indexOf('BEGIN:VEVENT'));
  const z = parseIcs(zoned)[0]!;
  assert.deepEqual([z.start, z.end], [T('2026-12-10', '09:30:00', 'Asia/Seoul'), T('2026-12-10', '10:00:00', 'Asia/Seoul')]);

  const utc = writeIcs([{ uid: 'u@iris.test', summary: 'u', start: T('2026-12-10', '00:30:00', 'UTC'), end: T('2026-12-10', '01:00:00', 'UTC') }], { stamp: STAMP });
  assert.ok(utc.includes('DTSTART:20261210T003000Z'));
  assert.ok(!utc.includes('VTIMEZONE'), 'UTC에는 VTIMEZONE이 필요 없다');
  assert.deepEqual(parseIcs(utc)[0]!.start, T('2026-12-10', '00:30:00', 'UTC'));

  const day = writeIcs([{ uid: 'd@iris.test', summary: 'd', start: T('2026-12-24'), end: T('2026-12-26') }], { stamp: STAMP });
  assert.ok(day.includes('DTSTART;VALUE=DATE:20261224'));
  assert.ok(day.includes('DTEND;VALUE=DATE:20261226'));
  assert.deepEqual([parseIcs(day)[0]!.start, parseIcs(day)[0]!.end], [T('2026-12-24'), T('2026-12-26')]);

  const floating = writeIcs([{ uid: 'f@iris.test', summary: 'f', start: T('2026-12-10', '09:00:00') }], { stamp: STAMP });
  assert.ok(floating.includes('DTSTART:20261210T090000\r\n'));
  assert.deepEqual(parseIcs(floating)[0]!.start, T('2026-12-10', '09:00:00'));
  assert.equal(parseIcs(floating)[0]!.end, null);
});

test('쓰기 → 읽기 왕복: 되풀이 규칙 · 제외 날짜 · 바뀐 회차(옮김 · 취소), 참석자 · 주최자, 취소 상태', () => {
  const tz = 'Asia/Seoul';
  const master: EventDraft = {
    uid: 'rec@iris.test', summary: '주간 회의', start: T('2026-12-07', '10:00:00', tz), end: T('2026-12-07', '11:00:00', tz),
    rrule: 'FREQ=WEEKLY;BYDAY=MO;COUNT=5', exdates: [T('2026-12-14', '10:00:00', tz)],
    organizer: 'boss@iris.test', organizerName: '김 대표',
    attendees: [{ name: '이, 참석', email: 'lee@iris.test', status: 'accepted' }, { name: null, email: 'park@iris.test', status: 'needs-action' }],
  };
  const moved: EventDraft = { uid: 'rec@iris.test', recurrenceId: T('2026-12-21', '10:00:00', tz), summary: '주간 회의(옮김)', start: T('2026-12-22', '15:00:00', tz), end: T('2026-12-22', '16:00:00', tz) };
  const cancelled: EventDraft = { uid: 'rec@iris.test', recurrenceId: T('2026-12-28', '10:00:00', tz), summary: '주간 회의', start: T('2026-12-28', '10:00:00', tz), end: T('2026-12-28', '11:00:00', tz), status: 'cancelled' };
  const text = writeIcs([master, moved, cancelled], { stamp: STAMP });
  assert.equal((text.match(/BEGIN:VTIMEZONE/g) ?? []).length, 1, '같은 시간대의 정의는 한 번만');
  assert.ok(text.includes('EXDATE;TZID=Asia/Seoul:20261214T100000'));
  assert.ok(text.includes('RECURRENCE-ID;TZID=Asia/Seoul:20261221T100000'));
  assert.ok(text.includes('STATUS:CANCELLED'));
  const comps = parseIcs(text);
  assert.equal(comps.length, 3);
  const m = comps[0]!;
  assert.equal(m.rrule, 'FREQ=WEEKLY;BYDAY=MO;COUNT=5');
  assert.deepEqual(m.exdates, [T('2026-12-14', '10:00:00', tz)]);
  assert.equal(m.organizer, 'boss@iris.test');
  assert.deepEqual(m.attendees, [{ name: '이, 참석', email: 'lee@iris.test', status: 'accepted' }, { name: null, email: 'park@iris.test', status: 'needs-action' }]);
  assert.deepEqual(comps[1]!.recurrenceId, T('2026-12-21', '10:00:00', tz));
  assert.equal(comps[2]!.status, 'cancelled');

  const exp = expandIcs(text, Date.UTC(2026, 11, 1), Date.UTC(2027, 0, 31));
  const live = exp.occurrences.filter((o) => (o.comp.status ?? o.master.status) !== 'cancelled');
  assert.deepEqual(live.map((o) => [o.title, o.start_at]), [
    ['주간 회의', zonedToUtc('2026-12-07', '10:00:00', tz)],
    ['주간 회의(옮김)', zonedToUtc('2026-12-22', '15:00:00', tz)],
    ['주간 회의', zonedToUtc('2027-01-04', '10:00:00', tz)],
  ]);
});

test('VTIMEZONE: 서머타임이 없는 곳은 표준 하나, 있는 곳은 전환 규칙(뉴욕 · 베를린)', () => {
  const seoul = vtimezoneLines('Asia/Seoul', 2026).join('\n');
  assert.match(seoul, /BEGIN:STANDARD\nDTSTART:19700101T000000\nTZOFFSETFROM:\+0900\nTZOFFSETTO:\+0900\nEND:STANDARD/);
  assert.ok(!seoul.includes('DAYLIGHT'));
  const ny = vtimezoneLines('America/New_York', 2026).join('\n');
  assert.match(ny, /BEGIN:DAYLIGHT\nDTSTART:20260308T020000\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU\nTZOFFSETFROM:-0500\nTZOFFSETTO:-0400\nEND:DAYLIGHT/);
  assert.match(ny, /BEGIN:STANDARD\nDTSTART:20261101T020000\nRRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU\nTZOFFSETFROM:-0400\nTZOFFSETTO:-0500\nEND:STANDARD/);
  const berlin = vtimezoneLines('Europe/Berlin', 2026).join('\n');
  assert.match(berlin, /BEGIN:DAYLIGHT\nDTSTART:20260329T020000\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU\nTZOFFSETFROM:\+0100\nTZOFFSETTO:\+0200/);
  assert.match(berlin, /BEGIN:STANDARD\nDTSTART:20261025T030000\nRRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU\nTZOFFSETFROM:\+0200\nTZOFFSETTO:\+0100/);
});

// ── 실제 서비스가 내는 모양(지어낸 값) ──

/** Google 캘린더가 내보내는 모양: VTIMEZONE 정의, X- 항목, 알림(VALARM), 접힌 긴 설명, 화상 회의 항목. */
const GOOGLE_LIKE = [
  'BEGIN:VCALENDAR',
  'PRODID:-//Google Inc//Google Calendar 70.9054//EN',
  'VERSION:2.0',
  'CALSCALE:GREGORIAN',
  'X-WR-CALNAME:지어낸 캘린더',
  'X-WR-TIMEZONE:Asia/Seoul',
  'BEGIN:VTIMEZONE',
  'TZID:Asia/Seoul',
  'X-LIC-LOCATION:Asia/Seoul',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:+0900',
  'TZOFFSETTO:+0900',
  'TZNAME:KST',
  'DTSTART:19700101T000000',
  'END:STANDARD',
  'END:VTIMEZONE',
  'BEGIN:VEVENT',
  'DTSTART;TZID=Asia/Seoul:20261210T140000',
  'DTEND;TZID=Asia/Seoul:20261210T150000',
  'DTSTAMP:20261201T000000Z',
  'ORGANIZER;CN=지어낸 주최자:mailto:host@example.invalid',
  'UID:0fake0google0uid@google.com',
  'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=host@exa',
  ' mple.invalid;X-NUM-GUESTS=0:mailto:host@example.invalid',
  'ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=TENTATIVE;CN=손님;X-NUM',
  ' -GUESTS=0:mailto:guest@example.invalid',
  'X-GOOGLE-CONFERENCE:https://meet.example.invalid/abc-defg-hij',
  'CREATED:20261130T000000Z',
  'DESCRIPTION:지어낸 설명입니다. 화상 회의 링크는 위에 있습니다.\\n두 번째 줄도 있',
  ' 습니다.',
  'LAST-MODIFIED:20261201T000000Z',
  'LOCATION:',
  'SEQUENCE:2',
  'STATUS:CONFIRMED',
  'SUMMARY:설계 검토',
  'TRANSP:OPAQUE',
  'BEGIN:VALARM',
  'ACTION:DISPLAY',
  'DESCRIPTION:This is an event reminder',
  'TRIGGER:-P0DT0H10M0S',
  'END:VALARM',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\r\n');

/** Naver 류 서버의 종일 일정 모양(지어낸 X- 항목 포함). */
const NAVER_LIKE = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//FAKE//Fake Calendar Server//KO',
  'BEGIN:VEVENT',
  'UID:fake-naver-allday-0001',
  'DTSTAMP:20261201T000000Z',
  'DTSTART;VALUE=DATE:20261225',
  'DTEND;VALUE=DATE:20261226',
  'SUMMARY:성탄절 휴가',
  'X-FAKE-CATEGORY-COLOR:#ff6600',
  'X-FAKE-IMPORTANT:TRUE',
  'CLASS:PRIVATE',
  'BEGIN:VALARM',
  'ACTION:DISPLAY',
  'TRIGGER;VALUE=DATE-TIME:20261224T000000Z',
  'DESCRIPTION:알림',
  'END:VALARM',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\r\n');

/** Apple 류: mozilla 꼴 TZID, 되풀이 + 제외 날짜 + 바뀐 회차(옮김) + 취소된 회차. */
const APPLE_LIKE = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Fake Inc.//Fake Calendar 1.0//EN',
  'BEGIN:VTIMEZONE',
  'TZID:/mozilla.org/20050126_1/America/New_York',
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:-0500',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU',
  'DTSTART:20070311T020000',
  'TZNAME:EDT',
  'TZOFFSETTO:-0400',
  'END:DAYLIGHT',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:-0400',
  'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU',
  'DTSTART:20071104T020000',
  'TZNAME:EST',
  'TZOFFSETTO:-0500',
  'END:STANDARD',
  'END:VTIMEZONE',
  'BEGIN:VEVENT',
  'UID:FAKE-APPLE-RECUR-1',
  'DTSTAMP:20261101T000000Z',
  'DTSTART;TZID=/mozilla.org/20050126_1/America/New_York:20261102T090000',
  'DTEND;TZID=/mozilla.org/20050126_1/America/New_York:20261102T093000',
  'RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20261231T235959Z',
  'EXDATE;TZID=/mozilla.org/20050126_1/America/New_York:20261109T090000',
  'SUMMARY:스탠드업',
  'X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:FAKE-APPLE-RECUR-1',
  'DTSTAMP:20261101T000000Z',
  'RECURRENCE-ID;TZID=/mozilla.org/20050126_1/America/New_York:20261116T090000',
  'DTSTART;TZID=/mozilla.org/20050126_1/America/New_York:20261117T110000',
  'DTEND;TZID=/mozilla.org/20050126_1/America/New_York:20261117T113000',
  'SUMMARY:스탠드업(화요일로)',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:FAKE-APPLE-RECUR-1',
  'DTSTAMP:20261101T000000Z',
  'RECURRENCE-ID;TZID=/mozilla.org/20050126_1/America/New_York:20261123T090000',
  'DTSTART;TZID=/mozilla.org/20050126_1/America/New_York:20261123T090000',
  'DTEND;TZID=/mozilla.org/20050126_1/America/New_York:20261123T093000',
  'SUMMARY:스탠드업',
  'STATUS:CANCELLED',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\r\n');

test('실제 서비스 모양 읽기: Google 류(시간대 정의 · 참석자 · 접힌 줄) · Naver 류(종일) · Apple 류(되풀이 + 바뀐 회차 + 취소)', () => {
  const g = parseIcs(GOOGLE_LIKE)[0]!;
  assert.equal(g.summary, '설계 검토');
  assert.deepEqual(g.start, T('2026-12-10', '14:00:00', 'Asia/Seoul'));
  assert.equal(g.description, '지어낸 설명입니다. 화상 회의 링크는 위에 있습니다.\n두 번째 줄도 있습니다.', 'VALARM 안의 DESCRIPTION이 덮어쓰지 않는다');
  assert.deepEqual(g.attendees.map((a) => [a.email, a.status]), [['host@example.invalid', 'accepted'], ['guest@example.invalid', 'tentative']]);
  assert.equal(g.organizer, 'host@example.invalid');

  const n = parseIcs(NAVER_LIKE)[0]!;
  assert.deepEqual([n.start, n.end, n.summary], [T('2026-12-25'), T('2026-12-26'), '성탄절 휴가']);

  const a = parseIcs(APPLE_LIKE);
  assert.equal(a.length, 3);
  assert.equal(a[0]!.start!.tz, 'America/New_York', 'mozilla 꼴 TZID도 시간대로 알아본다');
  const exp = expandIcs(APPLE_LIKE, Date.UTC(2026, 10, 1), Date.UTC(2026, 11, 1));
  const live = exp.occurrences.filter((o) => (o.comp.status ?? o.master.status) !== 'cancelled');
  assert.deepEqual(live.map((o) => [o.title, new Date(o.start_at).toISOString()]), [
    ['스탠드업', '2026-11-02T14:00:00.000Z'], // 서머타임이 끝난 뒤(EST)
    ['스탠드업(화요일로)', '2026-11-17T16:00:00.000Z'],
    ['스탠드업', '2026-11-30T14:00:00.000Z'],
  ]);
});

test('고쳐 쓰기: 바꾼 항목만 바뀌고, 모르는 항목(알림 · X- 항목 · 시간대 정의 · 접힌 줄)은 글자 그대로 남는다', () => {
  const out = patchIcs(GOOGLE_LIKE, { summary: '설계 검토(2차)' }, { stamp: STAMP });
  const before = unfolded(GOOGLE_LIKE);
  const after = unfolded(out);
  const changed = (a: string[], b: string[]) => a.filter((l) => !b.includes(l));
  // 제목만 바꾸면 SEQUENCE는 그대로(시각 · 되풀이 · 상태가 바뀔 때만 오른다). 고친 때(DTSTAMP · LAST-MODIFIED)는 새로.
  assert.deepEqual(changed(before, after).sort(), ['DTSTAMP:20261201T000000Z', 'LAST-MODIFIED:20261201T000000Z', 'SUMMARY:설계 검토'].sort());
  assert.deepEqual(changed(after, before).sort(), ['DTSTAMP:20261203T010203Z', 'LAST-MODIFIED:20261203T010203Z', 'SUMMARY:설계 검토(2차)'].sort());
  // 손대지 않은 줄은 접힌 모양까지 그대로(원문의 바이트 그대로).
  assert.ok(out.includes('ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=host@exa\r\n mple.invalid;X-NUM-GUESTS=0:mailto:host@example.invalid'));
  assert.ok(out.includes('BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:This is an event reminder\r\nTRIGGER:-P0DT0H10M0S\r\nEND:VALARM'));
  assert.equal(parseIcs(out)[0]!.summary, '설계 검토(2차)');

  // 시각을 바꾸면 SEQUENCE가 오르고, 새 시간대의 정의가 더해진다(원래 정의는 남는다).
  const moved = patchIcs(GOOGLE_LIKE, { start: T('2026-12-11', '09:00:00', 'America/New_York'), end: T('2026-12-11', '10:00:00', 'America/New_York'), location: '회의실 B', description: null }, { stamp: STAMP });
  const m = parseIcs(moved)[0]!;
  assert.deepEqual([m.start, m.end, m.location, m.description], [T('2026-12-11', '09:00:00', 'America/New_York'), T('2026-12-11', '10:00:00', 'America/New_York'), '회의실 B', null]);
  assert.ok(moved.includes('SEQUENCE:3'));
  assert.ok(moved.includes('TZID:Asia/Seoul') && moved.includes('TZID:America/New_York'));
  assert.ok(moved.includes('X-GOOGLE-CONFERENCE:https://meet.example.invalid/abc-defg-hij'));
  assert.ok(moved.includes('TRIGGER:-P0DT0H10M0S'));
  assert.equal(parseIcs(moved)[0]!.attendees.length, 2);

  // Naver 류: 종일 → 다른 날, X- 항목 · 알림 · CLASS가 남는다.
  const n = patchIcs(NAVER_LIKE, { start: T('2026-12-31'), end: T('2027-01-01'), status: 'cancelled' }, { stamp: STAMP });
  for (const keep of ['X-FAKE-CATEGORY-COLOR:#ff6600', 'X-FAKE-IMPORTANT:TRUE', 'CLASS:PRIVATE', 'TRIGGER;VALUE=DATE-TIME:20261224T000000Z', 'DESCRIPTION:알림']) assert.ok(n.includes(keep), keep);
  const ne = parseIcs(n)[0]!;
  assert.deepEqual([ne.start, ne.end, ne.status], [T('2026-12-31'), T('2027-01-01'), 'cancelled']);
  assert.ok(!n.includes('VTIMEZONE'), '종일 일정에는 시간대 정의가 필요 없다');
});

test('고쳐 쓰기: 바뀐 회차만 고치기 · 제외 날짜 더하기 · DURATION을 끝 시각으로 바꾸기', () => {
  const tz = 'America/New_York';
  // 바뀐 회차(11/16)의 제목만 고친다. 다른 VEVENT는 그대로.
  const o = patchIcs(APPLE_LIKE, { summary: '스탠드업(화요일, 장소 바뀜)' }, { stamp: STAMP, recurrenceId: T('2026-11-16', '09:00:00', tz) });
  const comps = parseIcs(o);
  assert.deepEqual(comps.map((c) => c.summary), ['스탠드업', '스탠드업(화요일, 장소 바뀜)', '스탠드업']);
  assert.ok(o.includes('X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC'));
  assert.ok(o.includes('TZID:/mozilla.org/20050126_1/America/New_York'), '원래 시간대 정의는 그대로');
  assert.throws(() => patchIcs(APPLE_LIKE, { summary: 'x' }, { stamp: STAMP, recurrenceId: T('2026-11-30', '09:00:00', tz) }), /회차/);

  // 제외 날짜 바꾸기(하나 더함). 원문 TZID의 시간대와 같은 것은 새 VTIMEZONE을 만들지 않고 원래 이름을 쓴다.
  const ex = patchIcs(APPLE_LIKE, { exdates: [T('2026-11-09', '09:00:00', tz), T('2026-11-30', '09:00:00', tz)] }, { stamp: STAMP });
  assert.deepEqual(parseIcs(ex)[0]!.exdates, [T('2026-11-09', '09:00:00', tz), T('2026-11-30', '09:00:00', tz)]);
  assert.equal((ex.match(/BEGIN:VTIMEZONE/g) ?? []).length, 1);
  const live = expandIcs(ex, Date.UTC(2026, 10, 1), Date.UTC(2026, 11, 1)).occurrences.filter((x) => (x.comp.status ?? x.master.status) !== 'cancelled');
  assert.equal(live.length, 2);

  const withDuration = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:dur-1', 'DTSTAMP:20261201T000000Z', 'DTSTART:20261210T010000Z', 'DURATION:PT45M', 'SUMMARY:d', 'X-KEEP:1', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  const d = patchIcs(withDuration, { end: T('2026-12-10', '03:00:00', 'UTC') }, { stamp: STAMP });
  assert.ok(!d.includes('DURATION'), '끝 시각을 주면 DURATION은 뺀다');
  assert.deepEqual(parseIcs(d)[0]!.end, T('2026-12-10', '03:00:00', 'UTC'));
  assert.ok(d.includes('X-KEEP:1'));
  // 줄 끝이 LF뿐인 원문(XML을 거치며 CR이 빠진 것)도 고쳐 쓸 수 있고, 결과는 CRLF다.
  const lf = patchIcs(withDuration.replace(/\r\n/g, '\n'), { summary: 'lf' }, { stamp: STAMP });
  assert.ok(!/[^\r]\n/.test(lf));
  assert.equal(parseIcs(lf)[0]!.summary, 'lf');
});
