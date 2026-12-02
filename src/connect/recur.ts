// 되풀이 규칙(RRULE)을 풀어 기간 안의 회차를 계산한다. 외부 패키지 없이 직접 구현한다.
//
// 지원: FREQ=DAILY · WEEKLY · MONTHLY · YEARLY, INTERVAL, COUNT, UNTIL, BYDAY(매주의 요일 · 매월/매년의 n번째 요일), BYMONTHDAY(음수 포함),
//       BYMONTH, WKST, 제외 날짜(EXDATE), 더한 날짜(RDATE), 특정 회차만 바뀐 것(RECURRENCE-ID — 옮김 · 내용 바꿈 · 취소).
// 지원하지 않는 규칙(HOURLY 이하, BYSETPOS, BYWEEKNO, BYYEARDAY, BYHOUR …)은 조용히 틀리게 풀지 않는다:
//       첫 회차만 내고 incomplete(다 풀지 못함)를 표시한다.
//
// 회차는 시작 시각의 "벽시계 값"(그 시간대의 날짜 · 시각)으로 만든 뒤 시간대로 UTC를 계산한다.
// 그래서 서머타임을 넘어도 매주 09:00 회의는 현지 09:00에 선다. 회차의 길이는 첫 회차와 같다.
import { parseIcs, type IcsTime, type VEvent } from './ical.ts';

const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');

// ───────────────────────── 시간대 ─────────────────────────

const fmts = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    fmts.set(tz, f);
  }
  return f;
}

/** 그 순간(ms) 그 시간대의 UTC 오프셋(ms). */
export function offsetAt(ms: number, tz: string): number {
  const p: Record<string, number> = {};
  for (const part of fmt(tz).formatToParts(new Date(ms))) if (part.type !== 'literal') p[part.type] = Number(part.value);
  const wall = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour! % 24, p.minute!, p.second!);
  return wall - Math.floor(ms / 1000) * 1000;
}

const wallMs = (date: string, time: string) => {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm, ss] = time.split(':').map(Number);
  return Date.UTC(y!, m! - 1, d!, hh!, mm!, ss ?? 0);
};

/**
 * 시간대 tz의 벽시계 날짜 · 시각 → UTC ms.
 * 없는 시각(서머타임 시작의 빈 시간)은 그 앞 오프셋으로 풀고(02:30 → 03:30), 두 번 있는 시각(서머타임 끝)은 앞의 것으로 푼다(RFC 5545 3.3.5).
 */
export function zonedToUtc(date: string, time: string, tz: string): number {
  const wall = wallMs(date, time);
  if (tz === 'UTC') return wall;
  // 전환 앞뒤의 오프셋(하루 앞 · 뒤)을 모두 후보로 보고, 그 오프셋으로 푼 순간이 실제로 그 오프셋인 것만 맞는 답이다.
  const before = offsetAt(wall - DAY, tz);
  const after = offsetAt(wall + DAY, tz);
  const hits: number[] = [];
  for (const off of new Set([before, offsetAt(wall, tz), after])) {
    const t = wall - off;
    if (offsetAt(t, tz) === off) hits.push(t);
  }
  // 겹치는 시각이면 앞의 순간, 없는 시각이면 전환 앞의 오프셋으로(벽시계가 그만큼 앞으로 밀린다).
  return hits.length ? Math.min(...hits) : wall - before;
}

/** IcsTime → UTC ms. 종일 날짜와 떠 있는 시각은 이 컴퓨터(보는 사람)의 지역 시간으로 푼다. */
export function toMs(t: IcsTime): number {
  const [y, m, d] = t.date.split('-').map(Number);
  if (!t.time) return new Date(y!, m! - 1, d!).getTime();
  if (t.tz) return zonedToUtc(t.date, t.time, t.tz);
  const [hh, mm, ss] = t.time.split(':').map(Number);
  return new Date(y!, m! - 1, d!, hh!, mm!, ss ?? 0).getTime();
}

// ───────────────────────── 날짜 셈(날 번호) ─────────────────────────

const dayNum = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return Math.round(Date.UTC(y!, m! - 1, d!) / DAY);
};
const ymdNum = (y: number, m: number, d: number) => Math.round(Date.UTC(y, m - 1, d) / DAY);
export const fromDayNum = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
/** 0 = 일요일. */
const weekday = (n: number) => (((n + 4) % 7) + 7) % 7;
export const addDays = (date: string, n: number) => fromDayNum(dayNum(date) + n);

// ───────────────────────── 규칙 ─────────────────────────

const WD: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

export interface Rule {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  interval: number;
  count: number | null;
  until: IcsTime | null;
  /** n = 0이면 그 요일 모두, 1이면 첫째, -1이면 마지막. */
  byday: { n: number; wd: number }[] | null;
  bymonthday: number[] | null;
  bymonth: number[] | null;
  wkst: number;
}

const ALLOWED = new Set(['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'WKST']);
const intList = (v: string, lo: number, hi: number, neg: boolean): number[] | null => {
  const out: number[] = [];
  for (const s of v.split(',')) {
    if (!/^[+-]?\d+$/.test(s)) return null;
    const n = Number(s);
    if (n === 0 || Math.abs(n) < lo || Math.abs(n) > hi || (!neg && n < 0)) return null;
    out.push(n);
  }
  return out;
};

/** RRULE 글 → 규칙. 이 구현이 풀지 못하는 규칙이면 null. */
export function parseRrule(text: string): Rule | null {
  const kv: Record<string, string> = {};
  for (const part of text.trim().replace(/^RRULE:/i, '').split(';')) {
    if (!part) continue;
    const i = part.indexOf('=');
    if (i < 0) return null;
    const k = part.slice(0, i).toUpperCase();
    if (!ALLOWED.has(k)) return null;
    kv[k] = part.slice(i + 1).toUpperCase();
  }
  const freq = kv.FREQ as Rule['freq'];
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) return null;
  const interval = kv.INTERVAL ? Number(kv.INTERVAL) : 1;
  if (!Number.isInteger(interval) || interval < 1) return null;
  const count = kv.COUNT ? Number(kv.COUNT) : null;
  if (count !== null && (!Number.isInteger(count) || count < 1)) return null;
  let until: IcsTime | null = null;
  if (kv.UNTIL) {
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(kv.UNTIL);
    if (!m) return null;
    until = { date: `${m[1]}-${m[2]}-${m[3]}`, time: m[4] ? `${m[4]}:${m[5]}:${m[6]}` : null, tz: m[7] ? 'UTC' : null };
  }
  if (count !== null && until) return null;
  let byday: Rule['byday'] = null;
  if (kv.BYDAY) {
    byday = [];
    for (const s of kv.BYDAY.split(',')) {
      const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(s);
      if (!m) return null;
      const n = m[1] ? Number(m[1]) : 0;
      if (Math.abs(n) > 5 || (m[1] && n === 0)) return null;
      byday.push({ n, wd: WD[m[2]!]! });
    }
  }
  const bymonthday = kv.BYMONTHDAY ? intList(kv.BYMONTHDAY, 1, 31, true) : null;
  if (kv.BYMONTHDAY && !bymonthday) return null;
  const bymonth = kv.BYMONTH ? intList(kv.BYMONTH, 1, 12, false) : null;
  if (kv.BYMONTH && !bymonth) return null;
  const wkst = kv.WKST ? WD[kv.WKST] : 1;
  if (wkst === undefined) return null;
  const ordinal = byday?.some((b) => b.n !== 0);
  // 이 구현이 다루는 조합만 받는다.
  if ((freq === 'DAILY' || freq === 'WEEKLY') && ordinal) return null;
  if (freq === 'WEEKLY' && bymonthday) return null;
  if (freq === 'YEARLY' && (byday || bymonthday) && !bymonth) return null;
  return { freq, interval, count, until, byday, bymonthday, bymonth, wkst };
}

/** 한 달 안에서 규칙에 맞는 날(날 번호, 오름차순). 없는 날(2월 30일 등)은 건너뛴다. */
function monthDays(r: Rule, y: number, m: number, dom0: number): number[] {
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const first = ymdNum(y, m, 1);
  let a: number[] | null = null;
  let b: number[] | null = null;
  if (r.bymonthday) a = r.bymonthday.map((d) => (d > 0 ? d : dim + d + 1)).filter((d) => d >= 1 && d <= dim).map((d) => first + d - 1);
  if (r.byday) {
    b = [];
    for (const bd of r.byday) {
      const all: number[] = [];
      for (let i = 0; i < dim; i++) if (weekday(first + i) === bd.wd) all.push(first + i);
      if (bd.n === 0) b.push(...all);
      else {
        const pick = bd.n > 0 ? all[bd.n - 1] : all[all.length + bd.n];
        if (pick !== undefined) b.push(pick);
      }
    }
  }
  let days: number[];
  if (a && b) days = a.filter((x) => b!.includes(x));
  else days = a ?? b ?? (dom0 <= dim ? [first + dom0 - 1] : []);
  return [...new Set(days)].sort((x, y2) => x - y2);
}

/** 규칙이 만드는 날(날 번호)을 오름차순으로. stopDay를 넘는 기간에서 멈춘다. */
function* ruleDays(r: Rule, dtDay: number, stopDay: number): Generator<number> {
  const d0 = new Date(dtDay * DAY);
  const y0 = d0.getUTCFullYear();
  const m0 = d0.getUTCMonth() + 1;
  const dom0 = d0.getUTCDate();
  const monthOk = (n: number) => !r.bymonth || r.bymonth.includes(new Date(n * DAY).getUTCMonth() + 1);
  const dayFilter = (n: number) => {
    if (!monthOk(n)) return false;
    if (r.freq === 'DAILY') {
      if (r.byday && !r.byday.some((b) => b.wd === weekday(n))) return false;
      if (r.bymonthday) {
        const d = new Date(n * DAY);
        const dim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
        if (!r.bymonthday.some((x) => (x > 0 ? x : dim + x + 1) === d.getUTCDate())) return false;
      }
    }
    return true;
  };
  for (let p = 0; ; p++) {
    let start: number;
    let days: number[];
    if (r.freq === 'DAILY') {
      start = dtDay + p * r.interval;
      days = [start];
    } else if (r.freq === 'WEEKLY') {
      const ws0 = dtDay - ((weekday(dtDay) - r.wkst + 7) % 7);
      start = ws0 + p * 7 * r.interval;
      const wds = r.byday ? r.byday.map((b) => b.wd) : [weekday(dtDay)];
      days = [...new Set(wds.map((wd) => start + ((wd - r.wkst + 7) % 7)))].sort((a, b) => a - b);
    } else if (r.freq === 'MONTHLY') {
      const mi = y0 * 12 + (m0 - 1) + p * r.interval;
      const y = Math.floor(mi / 12);
      const m = (mi % 12) + 1;
      start = ymdNum(y, m, 1);
      days = r.bymonth && !r.bymonth.includes(m) ? [] : monthDays(r, y, m, dom0);
    } else {
      const y = y0 + p * r.interval;
      start = ymdNum(y, 1, 1);
      days = [...(r.bymonth ?? [m0])].sort((a, b) => a - b).flatMap((m) => monthDays(r, y, m, dom0));
    }
    if (start > stopDay) return;
    for (const d of days) if (d >= dtDay && d <= stopDay && dayFilter(d)) yield d;
  }
}

// ───────────────────────── 회차 ─────────────────────────

export interface Occurrence {
  /** 이 회차의 내용(따로 바뀐 회차면 그 VEVENT, 아니면 본 일정). */
  comp: VEvent;
  master: VEvent;
  title: string;
  all_day: boolean;
  start_at: number;
  end_at: number;
  /** 종일 일정: 시작 날짜 · 끝 날짜(끝 날짜는 그날을 포함하지 않는다). */
  date: string | null;
  end_date: string | null;
  /** 되풀이 회차의 원래 시작(종일이면 날짜, 아니면 UTC ISO). 되풀이가 아니면 null. */
  recurrence_id: string | null;
}

export interface Expanded {
  occurrences: Occurrence[];
  /** 되풀이 규칙을 다 풀지 못했는지(지원하지 않는 규칙 → 첫 회차만). */
  incomplete: boolean;
  recurring: boolean;
}

/** 시작 · 끝 → 종일 여부, ms, 날짜. */
function span(c: VEvent): { allDay: boolean; startAt: number; endAt: number; date: string | null; endDate: string | null } | null {
  if (!c.start) return null;
  if (!c.start.time) {
    let endDate = c.end && !c.end.time ? c.end.date : c.durationMs ? addDays(c.start.date, Math.max(1, Math.round(c.durationMs / DAY))) : addDays(c.start.date, 1);
    if (dayNum(endDate) <= dayNum(c.start.date)) endDate = addDays(c.start.date, 1);
    return { allDay: true, startAt: toMs(c.start), endAt: toMs({ date: endDate, time: null, tz: null }), date: c.start.date, endDate };
  }
  const startAt = toMs(c.start);
  const endAt = c.end ? toMs(c.end.time ? c.end : { ...c.end, time: c.start.time, tz: c.start.tz }) : startAt + (c.durationMs ?? 0);
  return { allDay: false, startAt, endAt: Math.max(endAt, startAt), date: null, endDate: null };
}

const MAX_OCCURRENCES = 20_000;

/** 한 일정(같은 UID의 본 일정 + 따로 바뀐 회차들)을 [from, to) 기간의 회차로 푼다. */
function expandOne(master: VEvent | null, overrides: VEvent[], from: number, to: number): Expanded {
  const inRange = (o: { start_at: number; end_at: number }) => (o.end_at > o.start_at ? o.start_at < to && o.end_at > from : o.start_at >= from && o.start_at < to);
  const single = (c: VEvent, m: VEvent, rid: string | null): Occurrence | null => {
    const s = span(c);
    return s ? { comp: c, master: m, title: c.summary ?? m.summary ?? '', all_day: s.allDay, start_at: s.startAt, end_at: s.endAt, date: s.date, end_date: s.endDate, recurrence_id: rid } : null;
  };
  // 본 일정이 없으면(따로 바뀐 회차만 받은 경우) 각각 한 번짜리로 본다.
  if (!master) {
    const occ = overrides.filter((c) => c.status !== 'cancelled').flatMap((c) => single(c, c, null) ?? []).filter(inRange);
    return { occurrences: occ, incomplete: false, recurring: true };
  }
  const recurring = Boolean(master.rrule || master.rdates.length || overrides.length);
  const first = single(master, master, null);
  if (!first) return { occurrences: [], incomplete: false, recurring };
  if (!recurring) return { occurrences: inRange(first) ? [first] : [], incomplete: false, recurring };

  const rule = master.rrule ? parseRrule(master.rrule) : null;
  if (master.rrule && !rule) {
    // 지원하지 않는 규칙: 첫 회차만, "다 풀지 못함" 표시.
    return { occurrences: inRange(first) ? [first] : [], incomplete: true, recurring: true };
  }
  const st = master.start!;
  const allDay = first.all_day;
  const dur = first.end_at - first.start_at;
  const durDays = allDay ? dayNum(first.end_date!) - dayNum(first.date!) : 0;
  const keyOf = (t: IcsTime): string => (allDay || !t.time ? `D:${t.date}` : new Date(toMs(t)).toISOString());
  const make = (day: number): { key: string; occ: Occurrence } => {
    const date = fromDayNum(day);
    if (allDay) {
      const end = addDays(date, durDays);
      return { key: `D:${date}`, occ: { comp: master, master, title: master.summary ?? '', all_day: true, start_at: toMs({ date, time: null, tz: null }), end_at: toMs({ date: end, time: null, tz: null }), date, end_date: end, recurrence_id: date } };
    }
    const startAt = toMs({ date, time: st.time, tz: st.tz });
    const iso = new Date(startAt).toISOString();
    return { key: iso, occ: { comp: master, master, title: master.summary ?? '', all_day: false, start_at: startAt, end_at: startAt + dur, date: null, end_date: null, recurrence_id: iso } };
  };

  let incomplete = false;
  const slots = new Map<string, { occ: Occurrence; wallDate: string }>();
  const dtDay = dayNum(st.date);
  const stopDay = Math.min(rule?.until ? dayNum(rule.until.date) + 1 : Infinity, Math.floor(to / DAY) + 2);
  const untilMs = rule?.until ? (rule.until.time ? toMs(rule.until) : null) : null;
  const untilDay = rule?.until && !rule.until.time ? dayNum(rule.until.date) : null;
  // DTSTART는 늘 첫 회차다(RFC 5545 3.8.5.3).
  const firstSlot = make(dtDay);
  slots.set(firstSlot.key, { occ: firstSlot.occ, wallDate: st.date });
  if (rule) {
    let n = 1;
    for (const d of ruleDays(rule, dtDay, stopDay)) {
      if (d === dtDay) continue;
      if (rule.count !== null && n >= rule.count) break;
      const s = make(d);
      if (untilDay !== null && d > untilDay) break;
      if (untilMs !== null && s.occ.start_at > untilMs) break;
      if (s.occ.start_at >= to && rule.count === null) break;
      slots.set(s.key, { occ: s.occ, wallDate: fromDayNum(d) });
      n++;
      if (slots.size > MAX_OCCURRENCES) {
        incomplete = true;
        break;
      }
    }
  }
  for (const r of master.rdates) {
    const s = make(dayNum(r.date));
    if (!allDay && r.time) {
      const at = toMs(r);
      const iso = new Date(at).toISOString();
      slots.set(iso, { occ: { ...s.occ, start_at: at, end_at: at + dur, recurrence_id: iso }, wallDate: r.date });
    } else slots.set(s.key, { occ: s.occ, wallDate: r.date });
  }
  const ex = new Set(master.exdates.map(keyOf));
  const ov = new Map(overrides.map((c) => [keyOf(c.recurrenceId!), c]));
  const used = new Set<string>();
  const out: Occurrence[] = [];
  for (const [key, { occ, wallDate }] of slots) {
    if (ex.has(key) || ex.has(`D:${wallDate}`)) continue;
    const o = ov.get(key) ?? ov.get(`D:${wallDate}`);
    if (o) {
      used.add(key);
      used.add(`D:${wallDate}`);
      if (o.status === 'cancelled') continue;
      const moved = single(o, master, occ.recurrence_id);
      if (moved) out.push(moved);
      continue;
    }
    out.push(occ);
  }
  // 원래 자리가 기간 밖(또는 규칙이 만들지 않은 자리)인데 옮겨져 들어온 회차.
  for (const [key, c] of ov) {
    if (used.has(key) || c.status === 'cancelled') continue;
    const rid = c.recurrenceId!;
    const moved = single(c, master, allDay || !rid.time ? rid.date : new Date(toMs(rid)).toISOString());
    if (moved) out.push(moved);
  }
  return { occurrences: out.filter(inRange).sort((a, b) => a.start_at - b.start_at), incomplete, recurring: true };
}

/** 한 자원(서버의 일정 하나 = iCalendar 글 하나)의 VEVENT들을 UID별로 묶어 푼다. */
export function expandEvents(comps: VEvent[], from: number, to: number): Expanded {
  const groups = new Map<string, VEvent[]>();
  for (const c of comps) {
    const k = c.uid ?? '';
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  const all: Occurrence[] = [];
  let incomplete = false;
  let recurring = false;
  for (const g of groups.values()) {
    const master = g.find((c) => !c.recurrenceId) ?? null;
    const r = expandOne(master, g.filter((c) => c.recurrenceId), from, to);
    all.push(...r.occurrences);
    incomplete ||= r.incomplete;
    recurring ||= r.recurring;
  }
  return { occurrences: all.sort((a, b) => a.start_at - b.start_at), incomplete, recurring };
}

export function expandIcs(text: string, from: number, to: number): Expanded {
  return expandEvents(parseIcs(text), from, to);
}

/** 되풀이 규칙을 이 구현이 다 풀 수 있는지(규칙이 없으면 true). */
export function ruleSupported(rrule: string | null): boolean {
  return !rrule || parseRrule(rrule) !== null;
}

/** 로컬 날짜 · 시각 표시용. */
export function localStamp(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
