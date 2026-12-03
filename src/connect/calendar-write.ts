// 사용자가 화면(웹)에서 하는 일정 쓰기: 내 일정 만들기 · 고치기 · 지우기. 어댑터(가짜 · CalDAV)를 거쳐 서버에 먼저 쓰고,
// 서버가 받으면 그 결과(주소 · 판 표식 · 글)를 DB 사본에 바로 맞춘다(다음 동기화는 같은 것을 다시 바꾸지 않는다).
//
// 막는 것(calendar.ts의 eventLockReason과 같은 기준):
//  - 읽기 전용 캘린더, 꺼 둔 계정
//  - 참석자가 있는 일정(고치면 초대 알림이 나간다 — 승인 흐름은 7단계), 다른 사람이 주최한 일정
//  - 되풀이 일정의 시각(모든 회차가 옮겨진다 — 제목 · 장소 · 설명만 고친다). 지우기는 모든 회차를 지운다.
// 판 표식이 어긋나면(서버에서 먼저 바뀜) 덮어쓰지 않고 409로 끝난다.
// 비밀값은 보관소에서 읽어 어댑터에 넘길 뿐, 돌려주는 값 · 이벤트 · 오류 글에 넣지 않는다.
// 에이전트의 일정 도구(7단계, agent-calendar.ts)는 이 함수들 위에 권한(계정의 permissions)과 승인을 얹는다 — 여기서는 사람의 손이라 권한을 보지 않는다.
// 참석자(초대)는 에이전트 길에서 규칙 · 승인을 지난 뒤에만 넣고 고친다(opts.allowAttendees). 화면 · API의 손으로는 여전히 막는다.
import type { Db, Row } from '../core/db.ts';
import { IrisError, newId, now } from '../core/util.ts';
import { emit } from '../core/events.ts';
import type { SecretStore } from './secrets.ts';
import { toCalendarError, type AdapterFactory, type CalendarAdapter } from './adapter.ts';
import { connRow, defaultAdapters, eventLockFacts, eventLockReason, listOccurrences, redact, storeEvent } from './calendar.ts';
import { parseIcs, validZone, type Attendee, type IcsTime } from './ical.ts';
import { addDays, toMs } from './recur.ts';
import { patchIcs, writeIcs, type EventPatch } from './icalwrite.ts';

export interface EventInput {
  /** 캘린더 ID. */
  calendar: string;
  title: string;
  /** 종일: "YYYY-MM-DD". 시각: "YYYY-MM-DDTHH:MM"(또는 사이에 빈칸) — tz의 벽시계 값. */
  start: string;
  /** 없으면 시각 일정은 한 시간, 종일은 하루. 종일의 끝은 그날을 빼는 날짜(조회 결과의 end와 같은 뜻). */
  end?: string | null;
  all_day?: boolean;
  /** IANA 시간대. 없으면 이 컴퓨터의 시간대. */
  tz?: string | null;
  location?: string | null;
  description?: string | null;
  /** 초대할 사람. opts.allowAttendees일 때만 받는다(에이전트 길 — 승인을 지난 뒤). 주최자는 계정의 아이디(이메일). */
  attendees?: AttendeeInput[] | null;
}

export interface AttendeeInput { email: string; name?: string | null }

export interface EventEdit {
  title?: string;
  start?: string;
  end?: string | null;
  all_day?: boolean;
  tz?: string | null;
  /** null이면 지운다. */
  location?: string | null;
  description?: string | null;
  /** 참석자 목록 전체(바꾼 뒤). opts.allowAttendees일 때만 받는다. */
  attendees?: AttendeeInput[] | null;
}

export interface WriteOptions {
  at?: number;
  adapters?: AdapterFactory;
  /** 참석자가 있는 일정을 만들고 고치고 지울 수 있게 한다(초대 · 변경 알림이 나간다). 에이전트 길에서 승인을 지난 뒤에만 준다. */
  allowAttendees?: boolean;
}

const bad = (msg: string) => new IrisError('bad_event', msg);
const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

function cleanTitle(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) throw bad('일정 제목을 적으세요.');
  const s = v.trim();
  if (/[\r\n]/.test(s)) throw bad('일정 제목은 한 줄로 적습니다. 자세한 내용은 설명에 적으세요.');
  if (s.length > 300) throw bad('일정 제목은 300자까지입니다.');
  return s;
}

function cleanText(v: unknown, what: string, max: number): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') throw bad(`${what}은(는) 글이어야 합니다.`);
  const s = v.trim();
  if (s.length > max) throw bad(`${what}은(는) ${max}자까지입니다.`);
  return s || null;
}

function validDate(d: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) return false;
  const x = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return x.getUTCFullYear() === Number(m[1]) && x.getUTCMonth() === Number(m[2]) - 1 && x.getUTCDate() === Number(m[3]);
}

/** 화면의 날짜 · 시각 글 → IcsTime. */
function parseWhen(text: unknown, allDay: boolean, tz: string, what: string): IcsTime {
  const s = typeof text === 'string' ? text.trim() : '';
  if (allDay) {
    const d = s.slice(0, 10);
    if (!validDate(d)) throw bad(`${what} 날짜를 알아볼 수 없습니다: ${s || '(비었음)'}. YYYY-MM-DD 꼴로 적으세요.`);
    return { date: d, time: null, tz: null };
  }
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s);
  if (!m || !validDate(m[1]!) || Number(m[2]) > 23 || Number(m[3]) > 59) throw bad(`${what} 시각을 알아볼 수 없습니다: ${s || '(비었음)'}. YYYY-MM-DDTHH:MM 꼴로 적으세요.`);
  return { date: m[1]!, time: `${m[2]!.padStart(2, '0')}:${m[3]}:00`, tz };
}

function cleanZone(v: unknown): string {
  if (v === undefined || v === null || v === '') return localZone();
  if (typeof v !== 'string' || !validZone(v)) throw bad(`모르는 시간대입니다: ${String(v)}. 예: Asia/Seoul`);
  return v;
}

/** 시작 · 끝을 정하고 끝이 시작보다 뒤인지 본다. */
function span(startText: unknown, endText: unknown, allDay: boolean, tz: string): { start: IcsTime; end: IcsTime } {
  const start = parseWhen(startText, allDay, tz, '시작');
  let end: IcsTime;
  if (endText === undefined || endText === null || endText === '') {
    end = allDay ? { date: addDays(start.date, 1), time: null, tz: null } : timeAfter(start, 3_600_000);
  } else end = parseWhen(endText, allDay, tz, '끝');
  if (toMs(end) <= toMs(start)) throw bad(allDay ? '끝 날짜는 시작 날짜보다 뒤여야 합니다(종일 일정의 끝은 마지막 날의 다음 날).' : '끝 시각은 시작 시각보다 뒤여야 합니다.');
  return { start, end };
}

/** 같은 시간대의 벽시계로 ms만큼 뒤(한 시간 뒤 같은 기본 끝). */
function timeAfter(t: IcsTime, ms: number): IcsTime {
  const [h, mi] = t.time!.split(':').map(Number);
  const total = h! * 60 + mi! + Math.round(ms / 60_000);
  const days = Math.floor(total / 1440);
  const rest = total - days * 1440;
  return { date: addDays(t.date, days), time: `${String(Math.floor(rest / 60)).padStart(2, '0')}:${String(rest % 60).padStart(2, '0')}:00`, tz: t.tz };
}

const EMAIL = /^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+\.[^\s@<>"(),;:]+$/;

/** 참석자 목록을 다듬는다(이메일 꼴 · 한 줄 이름 · 겹침 없음 · 50명까지). 남는 사람의 응답은 예전 것을 이어 둔다. */
export function cleanAttendees(v: unknown, prev: Attendee[] = []): Attendee[] {
  if (v === null || v === undefined) return [];
  if (!Array.isArray(v)) throw bad('참석자는 [{email, name?}] 목록입니다.');
  if (v.length > 50) throw bad('참석자는 50명까지입니다.');
  const seen = new Set<string>();
  const out: Attendee[] = [];
  for (const a of v) {
    const email = String((a as Row)?.email ?? a ?? '').trim().toLowerCase();
    if (!EMAIL.test(email)) throw bad(`참석자의 이메일 주소를 알아볼 수 없습니다: ${email || '(비었음)'}`);
    if (seen.has(email)) continue;
    seen.add(email);
    const name = (a as Row)?.name == null ? null : String((a as Row).name).trim();
    if (name && (/[\r\n]/.test(name) || name.length > 100)) throw bad('참석자 이름은 한 줄, 100자까지입니다.');
    out.push({ email, name: name || null, status: prev.find((p) => p.email === email)?.status ?? 'needs-action' });
  }
  return out;
}

/** 주최자로 적을 계정의 아이디(이메일). 없으면 초대를 보낼 수 없다. */
export function organizerOf(conn: Row): string {
  const me = String(conn.username ?? '').trim().toLowerCase();
  if (!EMAIL.test(me)) throw new IrisError('no_organizer', `연결 계정 "${conn.name}"의 아이디가 이메일 주소가 아니라 주최자로 적을 수 없습니다. 참석자 없이 만들거나 계정의 아이디를 이메일로 고치세요.`, 409);
  return me;
}

/** 캘린더(+ 계정) 행. 쓰기 전에 읽기 전용 · 꺼 둔 계정을 본다. */
function calendarFor(db: Db, id: string): { cal: Row; conn: Row } {
  const cal = db.get('SELECT * FROM calendars WHERE id = ?', String(id ?? ''));
  if (!cal) throw new IrisError('not_found', `캘린더를 찾을 수 없습니다: ${id}`, 404);
  const conn = connRow(db, cal.connection_id);
  if (cal.read_only) throw new IrisError('read_only', `"${cal.name}"은(는) 읽기 전용 캘린더라 일정을 넣거나 고칠 수 없습니다.`, 403);
  if (conn.status === 'disabled') throw new IrisError('disabled', `연결 계정 "${conn.name}"을(를) 꺼 두었습니다. 켠 뒤에 하세요.`, 409);
  return { cal, conn };
}

function eventRow(db: Db, id: string): Row {
  const r = db.get(
    `SELECT e.*, c.read_only, c.connection_id, n.status AS connection_status, n.username AS connection_username FROM calendar_events e
     JOIN calendars c ON c.id = e.calendar_id JOIN connections n ON n.id = c.connection_id WHERE e.id = ?`,
    String(id ?? '').split(':')[0],
  );
  if (!r) throw new IrisError('not_found', `일정을 찾을 수 없습니다(다른 곳에서 지워졌을 수 있습니다): ${id}`, 404);
  return r;
}

/** 쓰기를 막는 까닭이 있으면 그 종류의 오류로. 바뀐 회차(RECURRENCE-ID)들의 참석자 · 주최자도 본다. */
function assertWritable(r: Row, allowAttendees = false): void {
  const facts = eventLockFacts(r, r.connection_username);
  const lock = eventLockReason({ ...r, ...facts, ...(allowAttendees ? { attendees: [] } : {}) });
  if (lock) throw new IrisError(lock.code, lock.message, lock.code === 'disabled' ? 409 : 403);
}

/** 어댑터를 만들고 일을 시킨다. 실패는 종류에 맞는 IrisError로(비밀값은 지운다). */
async function withAdapter<T>(db: Db, store: SecretStore, conn: Row, opts: WriteOptions, fn: (a: CalendarAdapter) => Promise<T>): Promise<T> {
  let secret: string | null = null;
  try {
    secret = store.get(conn.id);
    const adapter = (opts.adapters ?? defaultAdapters(db)).create({ connection: conn, secret, store });
    return await fn(adapter);
  } catch (e) {
    if (e instanceof IrisError) throw e;
    const ce = toCalendarError(e);
    const msg = redact(ce.message, secret);
    if (ce.conflict) throw new IrisError('conflict', `서버에서 먼저 바뀜: ${msg} — "지금 동기화"로 새로 가져온 뒤 다시 하세요.`, 409);
    if (ce.kind === 'auth') throw new IrisError('calendar_auth', `캘린더 서버가 로그인을 받지 않았습니다(${msg}). 연결 계정 화면에서 앱 비밀번호를 다시 넣으세요.`, 409);
    if (ce.kind === 'transient') throw new IrisError('calendar_unavailable', `캘린더 서버에 닿지 못했습니다(${msg}). 잠시 뒤 다시 하세요.`, 503);
    if (ce.kind === 'rejected') throw new IrisError('calendar_rejected', `캘린더 서버가 거절했습니다: ${msg}`, 409);
    throw new IrisError('calendar_error', `캘린더 서버 오류: ${msg}`, 502);
  }
}

/** 저장한 일정 하나를 조회 결과 모양(첫 회차)으로 돌려준다. */
function viewOf(db: Db, id: string): Row {
  const r = db.get('SELECT * FROM calendar_events WHERE id = ?', id);
  if (!r) throw new IrisError('not_found', '저장한 일정을 다시 읽지 못했습니다.', 500);
  const start = r.all_day ? toMs({ date: r.start_date, time: null, tz: null }) : r.start_at;
  const end = r.all_day ? toMs({ date: r.end_date ?? addDays(r.start_date, 1), time: null, tz: null }) : r.end_at;
  // 종일은 어느 시간대에서 봐도 걸리게 넉넉히 잡고 이 일정만 고른다. 시작 앞뒤 하루만 본다 — 조회는 걸치는 일정을 고르므로
  // 아주 긴 일정(조회 상한 400일 넘게)도 시작 근처의 창에서 찾는다.
  const rows = listOccurrences(db, { from: start - 86_400_000, to: start + 2 * 86_400_000, calendar: r.calendar_id, includeCancelled: true });
  const hit = rows.find((o) => o.event_id === id);
  if (hit) return hit;
  // 꺼 둔 캘린더라 조회에 안 보이면 행에서 바로 만든다.
  return { event_id: id, calendar_id: r.calendar_id, title: r.title, location: r.location, description: r.description, all_day: Boolean(r.all_day), start_at: start, end_at: end, recurring: Boolean(r.recurring) };
}

/** 만들 일정을 쓰지 않고 검사해 다듬은 모양으로(승인 요청의 "후"에 보일 것). 틀렸으면 만들기와 같은 오류. */
export function previewEventInput(input: EventInput): { title: string; all_day: boolean; tz: string; start: IcsTime; end: IcsTime; location: string | null; description: string | null; attendees: Attendee[] } {
  const title = cleanTitle(input?.title);
  const allDay = Boolean(input.all_day);
  const tz = cleanZone(input.tz);
  const { start, end } = span(input.start, input.end, allDay, tz);
  return { title, all_day: allDay, tz, start, end, location: cleanText(input.location, '장소', 500), description: cleanText(input.description, '설명', 8000), attendees: cleanAttendees(input.attendees) };
}

export async function createCalendarEvent(db: Db, store: SecretStore, input: EventInput, actor: string, opts: WriteOptions = {}): Promise<Row> {
  const at = opts.at ?? now();
  const title = cleanTitle(input?.title);
  const allDay = Boolean(input.all_day);
  const tz = cleanZone(input.tz);
  const { start, end } = span(input.start, input.end, allDay, tz);
  const location = cleanText(input.location, '장소', 500);
  const description = cleanText(input.description, '설명', 8000);
  if (input.attendees?.length && !opts.allowAttendees) throw new IrisError('has_attendees', '참석자(초대)는 여기서 넣지 않습니다. 초대가 나가는 일은 승인 흐름을 거칩니다.', 403);
  const attendees = cleanAttendees(input.attendees);
  const { cal, conn } = calendarFor(db, input.calendar);
  const organizer = attendees.length ? organizerOf(conn) : null;
  const uid = `${newId('iris')}@iris`;
  const ics = writeIcs([{ uid, summary: title, start, end, location, description, organizer, attendees }], { stamp: at });
  const made = await withAdapter(db, store, conn, opts, (a) => a.createEvent(cal.href, ics));
  const stored = db.tx(() => storeEvent(db, conn, cal, { href: made.href, etag: made.etag, ics }, at));
  if (!stored.id) throw new IrisError('calendar_error', '서버는 받았지만 사본에 넣지 못했습니다. "지금 동기화"를 해 보세요.', 500);
  emit(db, { type: 'calendar.event_created', actor, message: `일정 만듦: ${title} (${conn.name}/${cal.name})`, data: { event_id: stored.id, calendar_id: cal.id, connection_id: conn.id } });
  return viewOf(db, stored.id);
}

/**
 * 고치기에서 때가 어떻게 바뀌는지 정한다(바꾸지 않으면 null). 승인 요청(agent-calendar.ts)과 실제 쓰기가 같은 값을 쓴다.
 *  - 끝을 주지 않으면 원래 길이를 지킨다(종일 ↔ 시각을 바꾸면 기본 길이: 한 시간 · 하루).
 *  - 시간대를 주지 않으면 원래 일정의 것(떠 있는 시각이면 이 컴퓨터의 것).
 *  - 시간대만 주거나(시작 없이) 바꿀 때가 정해지지 않으면 거절한다 — 같은 벽시계를 다른 시간대로 옮기는 것인지 알 수 없다.
 */
export function planEventTime(r: Row, e: EventEdit): { start: IcsTime; end: IcsTime; all_day: boolean } | null {
  if (e.start === undefined && e.end === undefined && e.all_day === undefined && e.tz === undefined) return null;
  if (r.recurring) throw new IrisError('recurring_time', '되풀이 일정의 시각은 여기서 바꾸지 않습니다(모든 회차가 옮겨집니다). 제목 · 장소 · 설명만 고칠 수 있습니다.', 403);
  const allDay = e.all_day ?? Boolean(r.all_day);
  const tzOnly = e.start === undefined && e.end === undefined && e.all_day === undefined;
  if (e.tz !== undefined && (tzOnly || (e.start === undefined && !allDay))) throw bad('시간대만 바꾸지 않습니다. 그 시간대의 시작 시각(start, 필요하면 end)과 함께 주세요.');
  const master = parseIcs(r.raw).find((c) => !c.recurrenceId);
  const tz = e.tz !== undefined && e.tz !== null && e.tz !== '' ? cleanZone(e.tz) : master?.start?.tz && validZone(master.start.tz) ? master.start.tz : localZone();
  const sameKind = allDay === Boolean(r.all_day);
  const curStart = sameKind && master?.start ? (allDay ? master.start.date : `${master.start.date}T${master.start.time!.slice(0, 5)}`) : undefined;
  const startText = e.start ?? curStart;
  if (startText === undefined) throw bad('종일과 시각 일정을 바꿀 때는 시작도 주세요.');
  if ((e.end === undefined || e.end === null || e.end === '') && sameKind && master?.start) {
    const start = parseWhen(startText, allDay, tz, '시작');
    const origEnd = master.end ?? (master.durationMs != null && !allDay ? timeAfter(master.start, master.durationMs) : null);
    if (allDay) {
      const days = origEnd ? Math.max(1, Math.round((toMs(origEnd) - toMs(master.start)) / 86_400_000)) : 1;
      return { start, end: { date: addDays(start.date, days), time: null, tz: null }, all_day: true };
    }
    const len = origEnd ? toMs(origEnd) - toMs(master.start) : 3_600_000;
    return { start, end: timeAfter(start, len > 0 ? len : 3_600_000), all_day: false };
  }
  const { start, end } = span(startText, e.end, allDay, tz);
  return { start, end, all_day: allDay };
}

export async function updateCalendarEvent(db: Db, store: SecretStore, eventId: string, edit: EventEdit, actor: string, opts: WriteOptions = {}): Promise<Row> {
  const at = opts.at ?? now();
  const r = eventRow(db, eventId);
  assertWritable(r, opts.allowAttendees);
  const e = (edit ?? {}) as EventEdit;
  const patch: EventPatch = {};
  if (e.attendees !== undefined) {
    if (!opts.allowAttendees) throw new IrisError('has_attendees', '참석자(초대)는 여기서 고치지 않습니다. 초대가 나가는 일은 승인 흐름을 거칩니다.', 403);
    const master = parseIcs(r.raw).find((c) => !c.recurrenceId);
    patch.attendees = cleanAttendees(e.attendees, master?.attendees ?? []);
    if (patch.attendees.length && !master?.organizer) patch.organizer = organizerOf(connRow(db, r.connection_id));
  }
  if (e.title !== undefined) patch.summary = cleanTitle(e.title);
  if (e.location !== undefined) patch.location = cleanText(e.location, '장소', 500);
  if (e.description !== undefined) patch.description = cleanText(e.description, '설명', 8000);
  const time = planEventTime(r, e);
  if (time) {
    patch.start = time.start;
    patch.end = time.end;
  }
  if (!Object.keys(patch).length) return viewOf(db, r.id);
  const ics = patchIcs(r.raw, patch, { stamp: at });
  const conn = connRow(db, r.connection_id);
  const cal = db.get('SELECT * FROM calendars WHERE id = ?', r.calendar_id)!;
  const res = await withAdapter(db, store, conn, opts, (a) => a.updateEvent(r.href, ics, r.etag ?? ''));
  db.tx(() => storeEvent(db, conn, cal, { href: r.href, etag: res.etag, ics }, at));
  const title = patch.summary ?? r.title;
  emit(db, { type: 'calendar.event_updated', actor, message: `일정 고침: ${title} (${conn.name}/${cal.name})`, data: { event_id: r.id, calendar_id: cal.id, connection_id: conn.id } });
  return viewOf(db, r.id);
}

/** 일정을 지운다. 되풀이 일정은 모든 회차가 지워진다. */
export async function deleteCalendarEvent(db: Db, store: SecretStore, eventId: string, actor: string, opts: WriteOptions = {}): Promise<{ ok: true; event_id: string }> {
  const r = eventRow(db, eventId);
  assertWritable(r, opts.allowAttendees);
  const conn = connRow(db, r.connection_id);
  const cal = db.get('SELECT * FROM calendars WHERE id = ?', r.calendar_id)!;
  await withAdapter(db, store, conn, opts, (a) => a.deleteEvent(r.href, r.etag ?? ''));
  db.run('DELETE FROM calendar_events WHERE id = ?', r.id);
  emit(db, { type: 'calendar.event_deleted', actor, message: `일정 지움: ${r.title || '(제목 없음)'} (${conn.name}/${cal.name})${r.recurring ? ' — 모든 회차' : ''}`, data: { event_id: r.id, calendar_id: cal.id, connection_id: conn.id } });
  return { ok: true, event_id: r.id };
}
