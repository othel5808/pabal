// iCalendar(RFC 5545) 글을 읽는다 — 공급자와 무관한 공통 일정 모델로 옮기는 데 필요한 만큼만.
// 원문은 DB에 그대로 두므로(고쳐 쓸 때 잃는 것이 없게) 여기서는 읽기만 한다. 외부 패키지 없이 직접 구현한다.
//
// 시각은 "벽시계 값 + 시간대"로 읽는다: 날짜(YYYY-MM-DD), 시각(HH:MM:SS, 종일이면 없음), 시간대('UTC' | IANA 이름 | null = 떠 있는 시각).
// 떠 있는 시각(시간대 없음)과 종일 날짜는 보는 사람(이 컴퓨터)의 지역 시간으로 푼다.

export interface IcsTime {
  date: string;
  time: string | null;
  tz: string | null;
}

export interface Attendee {
  name: string | null;
  email: string | null;
  /** PARTSTAT을 소문자로: needs-action | accepted | declined | tentative | delegated … */
  status: string;
}

export interface VEvent {
  uid: string | null;
  summary: string | null;
  location: string | null;
  description: string | null;
  start: IcsTime | null;
  end: IcsTime | null;
  /** DURATION(ms 단위로 풀어 둔 것). DTEND가 없을 때만 쓴다. 종일이면 일 수 × 하루. */
  durationMs: number | null;
  rrule: string | null;
  rdates: IcsTime[];
  exdates: IcsTime[];
  recurrenceId: IcsTime | null;
  /** STATUS 소문자(confirmed | tentative | cancelled). 없으면 null. */
  status: string | null;
  organizer: string | null;
  attendees: Attendee[];
  /** 시간대 이름을 알아보지 못해 떠 있는 시각으로 읽은 것이 있는지. */
  tzUnknown: boolean;
}

export interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

/** 접힌 줄(CRLF 다음 공백 · 탭)을 펴서 줄로 나눈다. */
function unfold(text: string): string[] {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n[ \t]/g, '').split('\n').filter((l) => l.length > 0);
}

/** 한 줄 → 이름 · 매개변수 · 값. 따옴표 안의 ; : 는 구분자가 아니다. */
export function parseLine(line: string): Prop | null {
  let i = 0;
  let inQ = false;
  let nameEnd = -1;
  let valueStart = -1;
  for (; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQ = !inQ;
    else if (!inQ && ch === ';' && nameEnd < 0) nameEnd = i;
    else if (!inQ && ch === ':') {
      valueStart = i + 1;
      if (nameEnd < 0) nameEnd = i;
      break;
    }
  }
  if (valueStart < 0) return null;
  const name = line.slice(0, nameEnd).toUpperCase();
  const params: Record<string, string> = {};
  const rawParams = line.slice(nameEnd, valueStart - 1);
  const re = /;([A-Za-z0-9-]+)=("([^"]*)"|[^;]*)/g;
  for (let m = re.exec(rawParams); m; m = re.exec(rawParams)) params[m[1]!.toUpperCase()] = m[3] ?? m[2]!;
  return { name, params, value: line.slice(valueStart) };
}

/** TEXT 값의 이스케이프를 푼다(\\n · \\, · \\; · \\\\). */
export function unescapeText(v: string): string {
  return v.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}

const tzOk = new Map<string, boolean>();
export function validZone(tz: string): boolean {
  let ok = tzOk.get(tz);
  if (ok === undefined) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      ok = true;
    } catch {
      ok = false;
    }
    tzOk.set(tz, ok);
  }
  return ok;
}

/**
 * TZID → IANA 이름. 그대로 알아보면 그것, "/mozilla.org/…/Asia/Seoul"처럼 앞에 붙은 것이 있으면 끝의 "지역/도시".
 * 알아보지 못하면 null(떠 있는 시각으로 읽는다 — VTIMEZONE 정의를 풀지는 않는다).
 */
export function normalizeTzid(tzid: string): string | null {
  const t = tzid.trim();
  if (/^(utc|gmt|z)$/i.test(t)) return 'UTC';
  if (validZone(t)) return t;
  const m = /([A-Za-z_]+\/[A-Za-z_+-]+(?:\/[A-Za-z_+-]+)?)$/.exec(t);
  if (m && validZone(m[1]!)) return m[1]!;
  return null;
}

/** DATE 또는 DATE-TIME 값 하나 → IcsTime. 알아볼 수 없으면 null. */
function parseTimeValue(value: string, params: Record<string, string>): { t: IcsTime; tzUnknown: boolean } | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  if (!m[4] || params.VALUE?.toUpperCase() === 'DATE') return { t: { date, time: null, tz: null }, tzUnknown: false };
  const time = `${m[4]}:${m[5]}:${m[6]}`;
  if (m[7]) return { t: { date, time, tz: 'UTC' }, tzUnknown: false };
  if (params.TZID) {
    const tz = normalizeTzid(params.TZID);
    return { t: { date, time, tz }, tzUnknown: tz === null };
  }
  return { t: { date, time, tz: null }, tzUnknown: false };
}

/** DURATION(P1D, PT1H30M, P2W, -PT15M …) → ms. 알아볼 수 없으면 null. */
export function parseDuration(v: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return null;
  const n = (i: number) => Number(m[i] ?? 0);
  const ms = (((n(2) * 7 + n(3)) * 24 + n(4)) * 60 + n(5)) * 60_000 + n(6) * 1000;
  return m[1] === '-' ? -ms : ms;
}

const mailto = (v: string): string | null => {
  const s = v.trim().replace(/^mailto:/i, '').trim();
  return s ? s.toLowerCase() : null;
};

/** 글 안의 모든 VEVENT를 읽는다(VTIMEZONE · VALARM 등 다른 묶음 안의 줄은 건너뛴다). */
export function parseIcs(text: string): VEvent[] {
  const out: VEvent[] = [];
  const stack: string[] = [];
  let cur: VEvent | null = null;
  for (const line of unfold(text)) {
    const p = parseLine(line);
    if (!p) continue;
    if (p.name === 'BEGIN') {
      const what = p.value.trim().toUpperCase();
      stack.push(what);
      if (what === 'VEVENT' && stack.length === 2) cur = { uid: null, summary: null, location: null, description: null, start: null, end: null, durationMs: null, rrule: null, rdates: [], exdates: [], recurrenceId: null, status: null, organizer: null, attendees: [], tzUnknown: false };
      continue;
    }
    if (p.name === 'END') {
      const what = stack.pop();
      if (what === 'VEVENT' && cur && stack.length === 1) {
        out.push(cur);
        cur = null;
      }
      continue;
    }
    // VEVENT 바로 아래 줄만 읽는다(VALARM 안의 DESCRIPTION 등은 건너뜀).
    if (!cur || stack.length !== 2 || stack[1] !== 'VEVENT') continue;
    const time = () => {
      const r = parseTimeValue(p.value, p.params);
      if (r?.tzUnknown) cur!.tzUnknown = true;
      return r?.t ?? null;
    };
    const times = () =>
      p.value.split(',').flatMap((v) => {
        const r = parseTimeValue(v, p.params);
        if (r?.tzUnknown) cur!.tzUnknown = true;
        return r ? [r.t] : [];
      });
    switch (p.name) {
      case 'UID': cur.uid = p.value.trim(); break;
      case 'SUMMARY': cur.summary = unescapeText(p.value); break;
      case 'LOCATION': cur.location = unescapeText(p.value); break;
      case 'DESCRIPTION': cur.description = unescapeText(p.value); break;
      case 'DTSTART': cur.start = time(); break;
      case 'DTEND': cur.end = time(); break;
      case 'DURATION': cur.durationMs = parseDuration(p.value); break;
      case 'RRULE': cur.rrule = p.value.trim(); break;
      case 'RDATE': if (p.params.VALUE?.toUpperCase() !== 'PERIOD') cur.rdates.push(...times()); break;
      case 'EXDATE': cur.exdates.push(...times()); break;
      case 'RECURRENCE-ID': cur.recurrenceId = time(); break;
      case 'STATUS': cur.status = p.value.trim().toLowerCase(); break;
      case 'ORGANIZER': cur.organizer = mailto(p.value); break;
      case 'ATTENDEE':
        cur.attendees.push({ name: p.params.CN ? unescapeText(p.params.CN) : null, email: mailto(p.value), status: (p.params.PARTSTAT ?? 'NEEDS-ACTION').toLowerCase() });
        break;
    }
  }
  return out;
}

/** 첫 UID를 찾는다(가짜 서버가 주소를 정할 때). */
export function icsUid(text: string): string | null {
  return parseIcs(text)[0]?.uid ?? null;
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const compact = (t: IcsTime) => t.date.replace(/-/g, '') + (t.time ? `T${t.time.replace(/:/g, '')}${t.tz === 'UTC' ? 'Z' : ''}` : '');
function timeLine(name: string, t: IcsTime): string {
  if (!t.time) return `${name};VALUE=DATE:${compact(t)}`;
  if (t.tz && t.tz !== 'UTC') return `${name};TZID=${t.tz}:${compact(t)}`;
  return `${name}:${compact(t)}`;
}

/** 75바이트를 넘는 줄을 접는다(RFC 5545 3.1). 여러 바이트 글자를 가르지 않는다. */
export function fold(line: string): string {
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

export interface NewEvent {
  uid: string;
  summary: string;
  start: IcsTime;
  end: IcsTime;
  location?: string | null;
  description?: string | null;
  rrule?: string | null;
  attendees?: Attendee[];
  organizer?: string | null;
  status?: string | null;
  /** DTSTAMP(UTC ms). */
  stamp: number;
}

/** 새 일정 하나를 iCalendar 글로 쓴다(가짜 서버의 예시 일정, 뒤 단계의 일정 만들기). */
export function buildIcs(e: NewEvent): string {
  const stamp = new Date(e.stamp).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Iris//Calendar//KO', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${stamp}`, timeLine('DTSTART', e.start), timeLine('DTEND', e.end), `SUMMARY:${esc(e.summary)}`];
  if (e.location) lines.push(`LOCATION:${esc(e.location)}`);
  if (e.description) lines.push(`DESCRIPTION:${esc(e.description)}`);
  if (e.rrule) lines.push(`RRULE:${e.rrule}`);
  if (e.status) lines.push(`STATUS:${e.status.toUpperCase()}`);
  if (e.organizer) lines.push(`ORGANIZER:mailto:${e.organizer}`);
  for (const a of e.attendees ?? []) lines.push(`ATTENDEE;${a.name ? `CN="${a.name.replace(/"/g, '')}";` : ''}PARTSTAT=${a.status.toUpperCase()}:mailto:${a.email}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
