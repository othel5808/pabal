// iCalendar(RFC 5545) 글 쓰기: 공통 일정 모델 → 글(writeIcs), 그리고 보관한 원문을 고쳐 쓰기(patchIcs). 외부 패키지 없이 직접 구현한다.
// 읽기는 ical.ts(parseIcs)가 한다. 둘을 오가도 같은 값이 나오게 맞춘다(테스트: test/ical.test.ts).
//
// 고쳐 쓰기의 원칙: 원문에서 바꾼 항목의 줄만 바꾼다. 우리가 모르는 항목(알림 VALARM, X- 항목, 서버 전용 항목, 시간대 정의)과
// 손대지 않은 줄은 접힌 모양까지 원문 그대로 둔다. 고친 때(DTSTAMP · 있으면 LAST-MODIFIED)는 새로 적고,
// 시각 · 되풀이 · 제외 날짜 · 상태가 바뀌면 SEQUENCE를 하나 올린다(RFC 5545 3.8.7.4).
// 시간대가 붙은 시각(TZID)을 새로 쓰면 그 시간대의 정의(VTIMEZONE)도 붙인다. 원문에 같은 시간대의 정의가 있으면 그 TZID 이름을 그대로 쓴다.
import { IrisError } from '../core/util.ts';
import { fold, normalizeTzid, parseIcs, parseLine, type Attendee, type IcsTime, type VEvent } from './ical.ts';
import { offsetAt, toMs } from './recur.ts';

const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');

/** TEXT 값 이스케이프(\\ ; , 줄바꿈). */
export function escapeText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
}

/** 매개변수 값: 따옴표 · 제어 문자는 뺀다(RFC 5545에서 매개변수 값에 따옴표를 넣을 방법이 없다). : ; , 가 있으면 따옴표로 감싼다. */
function paramValue(s: string): string {
  const v = s.replace(/["\x00-\x1f\x7f]/g, '');
  return /[:;,]/.test(v) ? `"${v}"` : v;
}

const compact = (t: IcsTime) => t.date.replace(/-/g, '') + (t.time ? `T${t.time.replace(/:/g, '')}${t.tz === 'UTC' ? 'Z' : ''}` : '');
const stampText = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** 시각 하나를 한 줄로. tzid는 IANA 이름 → 글에 쓸 TZID(원문에 있던 이름일 수 있다). */
function timeProp(name: string, t: IcsTime, tzid: (tz: string) => string): string {
  if (!t.time) return `${name};VALUE=DATE:${compact(t)}`;
  if (t.tz && t.tz !== 'UTC') return `${name};TZID=${paramValue(tzid(t.tz))}:${compact(t)}`;
  return `${name}:${compact(t)}`;
}

function attendeeProp(a: Attendee): string {
  const cn = a.name ? `;CN=${paramValue(a.name)}` : '';
  return `ATTENDEE${cn};PARTSTAT=${(a.status || 'needs-action').toUpperCase()}:mailto:${a.email ?? ''}`;
}

function organizerProp(email: string, name?: string | null): string {
  return `ORGANIZER${name ? `;CN=${paramValue(name)}` : ''}:mailto:${email}`;
}

// ───────────────────────── VTIMEZONE ─────────────────────────

function offsetText(ms: number): string {
  const sign = ms < 0 ? '-' : '+';
  const a = Math.abs(Math.round(ms / 1000));
  const h = Math.floor(a / 3600);
  const m = Math.floor((a % 3600) / 60);
  const s = a % 60;
  return `${sign}${pad(h)}${pad(m)}${s ? pad(s) : ''}`;
}

const WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/**
 * IANA 시간대 → VTIMEZONE 줄들. 그해(year)의 전환을 찾아 "몇째(마지막) 무슨 요일" 규칙으로 적는다.
 * 서머타임이 없는 곳은 표준 하나. 규칙이 해마다 바뀌는 곳은 그해 기준이다(다른 해의 일정은 서버 · 받는 쪽이 IANA 이름으로 푼다).
 */
export function vtimezoneLines(tz: string, year: number): string[] {
  const start = Date.UTC(year, 0, 1);
  const end = Date.UTC(year + 1, 0, 1);
  const trans: { at: number; from: number; to: number }[] = [];
  let prev = offsetAt(start, tz);
  for (let t = start + DAY; t <= end; t += DAY) {
    const cur = offsetAt(t, tz);
    if (cur !== prev) {
      // 하루 안에서 전환 순간을 1분 단위로 좁힌다.
      let lo = t - DAY;
      let hi = t;
      while (hi - lo > 60_000) {
        const mid = lo + Math.floor((hi - lo) / 120_000) * 60_000;
        if (offsetAt(mid, tz) === prev) lo = mid;
        else hi = mid;
      }
      trans.push({ at: hi, from: prev, to: cur });
      prev = cur;
    }
  }
  const out = ['BEGIN:VTIMEZONE', `TZID:${tz}`];
  if (!trans.length) {
    const o = offsetText(prev);
    out.push('BEGIN:STANDARD', 'DTSTART:19700101T000000', `TZOFFSETFROM:${o}`, `TZOFFSETTO:${o}`, 'END:STANDARD');
  }
  for (const x of trans) {
    // 전환 순간의 벽시계(전환 전 오프셋 기준).
    const wall = new Date(x.at + x.from);
    const y = wall.getUTCFullYear();
    const mo = wall.getUTCMonth() + 1;
    const d = wall.getUTCDate();
    const dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    const nth = d + 7 > dim ? -1 : Math.ceil(d / 7);
    const kind = x.to > x.from ? 'DAYLIGHT' : 'STANDARD';
    out.push(
      `BEGIN:${kind}`,
      `DTSTART:${y}${pad(mo)}${pad(d)}T${pad(wall.getUTCHours())}${pad(wall.getUTCMinutes())}${pad(wall.getUTCSeconds())}`,
      `RRULE:FREQ=YEARLY;BYMONTH=${mo};BYDAY=${nth}${WD[wall.getUTCDay()]}`,
      `TZOFFSETFROM:${offsetText(x.from)}`,
      `TZOFFSETTO:${offsetText(x.to)}`,
      `END:${kind}`,
    );
  }
  out.push('END:VTIMEZONE');
  return out;
}

// ───────────────────────── 새로 쓰기 ─────────────────────────

export interface EventDraft {
  uid: string;
  summary?: string | null;
  start: IcsTime;
  end?: IcsTime | null;
  location?: string | null;
  description?: string | null;
  rrule?: string | null;
  exdates?: IcsTime[];
  rdates?: IcsTime[];
  /** 바뀐 회차면 원래 회차의 시각. */
  recurrenceId?: IcsTime | null;
  /** confirmed | tentative | cancelled */
  status?: string | null;
  organizer?: string | null;
  organizerName?: string | null;
  attendees?: Attendee[];
}

const timesOf = (e: EventDraft): IcsTime[] => [e.start, ...(e.end ? [e.end] : []), ...(e.exdates ?? []), ...(e.rdates ?? []), ...(e.recurrenceId ? [e.recurrenceId] : [])];
const zonesOf = (ts: IcsTime[]) => [...new Set(ts.filter((t) => t.time && t.tz && t.tz !== 'UTC').map((t) => t.tz!))];

function eventLines(e: EventDraft, stamp: string, tzid: (tz: string) => string): string[] {
  const l = ['BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${stamp}`];
  if (e.recurrenceId) l.push(timeProp('RECURRENCE-ID', e.recurrenceId, tzid));
  l.push(timeProp('DTSTART', e.start, tzid));
  if (e.end) l.push(timeProp('DTEND', e.end, tzid));
  if (e.summary != null) l.push(`SUMMARY:${escapeText(e.summary)}`);
  if (e.location) l.push(`LOCATION:${escapeText(e.location)}`);
  if (e.description) l.push(`DESCRIPTION:${escapeText(e.description)}`);
  if (e.rrule) l.push(`RRULE:${e.rrule}`);
  for (const t of e.rdates ?? []) l.push(timeProp('RDATE', t, tzid));
  for (const t of e.exdates ?? []) l.push(timeProp('EXDATE', t, tzid));
  if (e.status) l.push(`STATUS:${e.status.toUpperCase()}`);
  if (e.organizer) l.push(organizerProp(e.organizer, e.organizerName));
  for (const a of e.attendees ?? []) l.push(attendeeProp(a));
  l.push('END:VEVENT');
  return l;
}

/** 일정(첫째가 본 일정, 나머지는 같은 UID의 바뀐 회차)을 iCalendar 글로. 쓰인 시간대마다 VTIMEZONE을 한 번 붙인다. */
export function writeIcs(events: EventDraft[], opts: { stamp: number; prodId?: string }): string {
  if (!events.length) throw new IrisError('bad_event', '쓸 일정이 없습니다.');
  const stamp = stampText(opts.stamp);
  const year = Number(events[0]!.start.date.slice(0, 4));
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:${opts.prodId ?? '-//Iris//Calendar//KO'}`, 'CALSCALE:GREGORIAN'];
  for (const tz of zonesOf(events.flatMap(timesOf))) lines.push(...vtimezoneLines(tz, year));
  for (const e of events) lines.push(...eventLines(e, stamp, (tz) => tz));
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

// ───────────────────────── 고쳐 쓰기 ─────────────────────────

/** 바꿀 항목만. undefined는 그대로, null은 그 항목을 뺀다. */
export interface EventPatch {
  summary?: string | null;
  location?: string | null;
  description?: string | null;
  start?: IcsTime;
  /** 끝 시각. 주면 DURATION은 뺀다. */
  end?: IcsTime | null;
  rrule?: string | null;
  /** 제외 날짜 전체(바꾼 뒤의 목록). */
  exdates?: IcsTime[];
  status?: string | null;
  organizer?: string | null;
  attendees?: Attendee[];
}

interface Logical {
  /** 편 한 줄. */
  text: string;
  /** 원문의 물리 줄(접힌 그대로). null이면 새로 쓴 줄이라 접어서 낸다. */
  orig: string[] | null;
}

function logicalLines(raw: string): Logical[] {
  const out: Logical[] = [];
  for (const phys of raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')) {
    if (/^[ \t]/.test(phys) && out.length) {
      const last = out[out.length - 1]!;
      last.text += phys.slice(1);
      last.orig!.push(phys);
    } else if (phys.length) out.push({ text: phys, orig: [phys] });
  }
  return out;
}

const nameOf = (l: Logical) => parseLine(l.text)?.name ?? '';
const valueOf = (l: Logical) => parseLine(l.text)?.value.trim() ?? '';
/** 같은 때인지. 시각이면 순간(UTC ms)으로 견준다 — 회차 ID가 UTC(Occurrence.recurrence_id)로 와도 원문의 TZID 값과 맞춰 본다. 날짜는 날짜끼리. */
const sameTime = (a: IcsTime | null, b: IcsTime | null) => {
  if (!a || !b) return false;
  if (!a.time || !b.time) return !a.time && !b.time && a.date === b.date;
  if (a.date === b.date && a.time === b.time && a.tz === b.tz) return true;
  return toMs(a) === toMs(b);
};

interface VeventSpan {
  begin: number;
  end: number;
  /** 이 VEVENT 바로 아래 줄(중첩 묶음 밖)의 자리. */
  direct: number[];
  /** 첫 중첩 묶음(VALARM 등)의 BEGIN 자리. 없으면 END 자리. */
  firstNested: number;
  parsed: VEvent | null;
}

function spans(lines: Logical[]): VeventSpan[] {
  const out: VeventSpan[] = [];
  const stack: string[] = [];
  let cur: VeventSpan | null = null;
  lines.forEach((l, i) => {
    const n = nameOf(l);
    if (n === 'BEGIN') {
      const what = valueOf(l).toUpperCase();
      stack.push(what);
      if (what === 'VEVENT' && stack.length === 2) cur = { begin: i, end: -1, direct: [], firstNested: -1, parsed: null };
      else if (cur && cur.firstNested < 0) cur.firstNested = i;
      return;
    }
    if (n === 'END') {
      const what = stack.pop();
      if (what === 'VEVENT' && cur && stack.length === 1) {
        cur.end = i;
        if (cur.firstNested < 0) cur.firstNested = i;
        const text = ['BEGIN:VCALENDAR', ...lines.slice(cur.begin, i + 1).map((x) => x.text), 'END:VCALENDAR'].join('\r\n');
        cur.parsed = parseIcs(text)[0] ?? null;
        out.push(cur);
        cur = null;
      }
      return;
    }
    if (cur && stack.length === 2) cur.direct.push(i);
  });
  return out;
}

/**
 * 보관한 원문(raw)에서 바꾼 항목만 고친다. 다른 줄(모르는 항목 포함)은 원문 그대로 남는다.
 * opts.recurrenceId를 주면 그 바뀐 회차(RECURRENCE-ID가 같은 VEVENT)를, 없으면 본 일정을 고친다.
 */
export function patchIcs(raw: string, patch: EventPatch, opts: { stamp: number; recurrenceId?: IcsTime | null }): string {
  const lines = logicalLines(raw);
  const evs = spans(lines);
  if (!evs.length) throw new IrisError('bad_event', '고칠 일정(VEVENT)이 원문에 없습니다.');
  let target: VeventSpan | undefined;
  if (opts.recurrenceId) {
    target = evs.find((s) => sameTime(s.parsed?.recurrenceId ?? null, opts.recurrenceId!));
    if (!target) throw new IrisError('not_found', '고칠 바뀐 회차(RECURRENCE-ID)를 원문에서 찾을 수 없습니다.', 404);
  } else target = evs.find((s) => !s.parsed?.recurrenceId) ?? evs[0]!;

  // 원문의 시간대 정의: IANA 이름 → 원문의 TZID.
  const zoneIds = new Map<string, string>();
  for (const l of lines) {
    if (nameOf(l) !== 'TZID') continue;
    const id = valueOf(l);
    const iana = normalizeTzid(id);
    if (iana && !zoneIds.has(iana)) zoneIds.set(iana, id);
  }
  const newZones: string[] = [];
  const tzid = (tz: string) => {
    const known = zoneIds.get(tz);
    if (known) return known;
    zoneIds.set(tz, tz);
    newZones.push(tz);
    return tz;
  };

  /** 자리 → 바꿀 줄들(빈 배열이면 지움). insertAt은 새 항목을 넣을 자리 앞. */
  const replaced = new Map<number, string[]>();
  const inserted: string[] = [];
  const t = target;
  const setProp = (names: string[], newLines: string[]) => {
    const idx = t.direct.filter((i) => names.includes(nameOf(lines[i]!)));
    if (idx.length) {
      replaced.set(idx[0]!, newLines);
      for (const i of idx.slice(1)) replaced.set(i, []);
    } else inserted.push(...newLines);
  };

  const text = (name: string, v: string | null | undefined) => (v == null ? [] : [`${name}:${escapeText(v)}`]);
  if (patch.summary !== undefined) setProp(['SUMMARY'], text('SUMMARY', patch.summary));
  if (patch.location !== undefined) setProp(['LOCATION'], text('LOCATION', patch.location));
  if (patch.description !== undefined) setProp(['DESCRIPTION'], text('DESCRIPTION', patch.description));
  if (patch.start !== undefined) setProp(['DTSTART'], [timeProp('DTSTART', patch.start, tzid)]);
  if (patch.end !== undefined) setProp(['DTEND', 'DURATION'], patch.end ? [timeProp('DTEND', patch.end, tzid)] : []);
  if (patch.rrule !== undefined) setProp(['RRULE'], patch.rrule ? [`RRULE:${patch.rrule}`] : []);
  if (patch.exdates !== undefined) setProp(['EXDATE'], patch.exdates.map((x) => timeProp('EXDATE', x, tzid)));
  if (patch.status !== undefined) setProp(['STATUS'], patch.status ? [`STATUS:${patch.status.toUpperCase()}`] : []);
  if (patch.organizer !== undefined) setProp(['ORGANIZER'], patch.organizer ? [organizerProp(patch.organizer)] : []);
  if (patch.attendees !== undefined) setProp(['ATTENDEE'], patch.attendees.map(attendeeProp));

  const stamp = stampText(opts.stamp);
  setProp(['DTSTAMP'], [`DTSTAMP:${stamp}`]);
  const lm = t.direct.find((i) => nameOf(lines[i]!) === 'LAST-MODIFIED');
  if (lm !== undefined) replaced.set(lm, [`LAST-MODIFIED:${stamp}`]);
  const significant = ['start', 'end', 'rrule', 'exdates', 'status'].some((k) => (patch as Record<string, unknown>)[k] !== undefined);
  if (significant) {
    const seqIdx = t.direct.find((i) => nameOf(lines[i]!) === 'SEQUENCE');
    const cur = seqIdx !== undefined ? Number.parseInt(valueOf(lines[seqIdx]!), 10) || 0 : 0;
    setProp(['SEQUENCE'], [`SEQUENCE:${cur + 1}`]);
  }

  // 새 시간대 정의는 첫 VEVENT 앞에(VCALENDAR 바로 아래).
  const year = Number((patch.start ?? t.parsed?.start)?.date.slice(0, 4) ?? new Date(opts.stamp).getUTCFullYear());
  const zoneLines = newZones.flatMap((z) => vtimezoneLines(z, year));

  const out: string[] = [];
  const emit = (l: Logical) => out.push(...(l.orig ?? [fold(l.text)]));
  lines.forEach((l, i) => {
    if (i === evs[0]!.begin) for (const z of zoneLines) out.push(fold(z));
    if (i === t.firstNested) for (const n of inserted) out.push(fold(n));
    const r = replaced.get(i);
    if (r) for (const n of r) out.push(fold(n));
    else emit(l);
  });
  return `${out.join('\r\n')}\r\n`;
}
