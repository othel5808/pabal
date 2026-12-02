// 가짜 캘린더 서버와 어댑터: 메모리 안의 캘린더 · 일정으로 어댑터 규격(adapter.ts)을 구현한다. 어떤 서버에도 접속하지 않는다.
// 테스트가 서버 쪽 변화를 흉내 낸다: 일정 더하기 · 고치기 · 지우기, 캘린더 없애기, 로그인 실패(password 바꾸기), 일시적 오류(fail), 표식 만료.
// 미리 설정이 `fake`인 연결 계정은 이것으로 돈다. 테스트는 registerFakeServer로 서버를 붙이고,
// CLI · 서버(뒤 단계의 화면 확인)는 데이터 홈의 fake-calendar/<연결 ID>.json 파일에 둔 서버를 쓴다(`iris calendar fake-seed`로 채운다).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { IrisError } from '../core/util.ts';
import { CalendarError, type CalendarAdapter, type CalendarErrorKind, type ChangeSet, type RemoteCalendar } from './adapter.ts';
import { buildIcs, icsUid, type IcsTime } from './ical.ts';
import { addDays } from './recur.ts';

interface FakeEvent { etag: string; ics: string; seq: number }
export interface FakeCalendar {
  name: string;
  color: string | null;
  readOnly: boolean;
  events: Map<string, FakeEvent>;
  /** 지운 일정의 주소 → 지운 때의 seq(증분에 "지워짐"으로 보이게). */
  tombstones: Map<string, number>;
}

interface Failure { kind: CalendarErrorKind; op: string | null; calendar: string | null; times: number }

export class FakeCalendarServer {
  /** null이면 아무 비밀값(없어도)이나 받는다. 값이 있으면 같아야 한다. 파일에는 쓰지 않는다. */
  password: string | null;
  calendars = new Map<string, FakeCalendar>();
  /** 어댑터가 부른 기록(테스트가 본다). */
  calls: { op: string; calendar?: string; token?: string | null }[] = [];
  private seq = 0;
  private minToken = 0;
  private failures: Failure[] = [];
  private path: string | null = null;

  constructor(opts: { password?: string | null } = {}) {
    this.password = opts.password ?? null;
  }

  // ── 서버 쪽 변화 흉내 ──
  addCalendar(href: string, o: { name: string; color?: string | null; readOnly?: boolean }): void {
    const cur = this.calendars.get(href);
    if (cur) Object.assign(cur, { name: o.name, color: o.color ?? cur.color, readOnly: o.readOnly ?? cur.readOnly });
    else this.calendars.set(href, { name: o.name, color: o.color ?? null, readOnly: o.readOnly ?? false, events: new Map(), tombstones: new Map() });
    this.save();
  }

  removeCalendar(href: string): void {
    this.calendars.delete(href);
    this.save();
  }

  /** 일정을 넣거나 고친다(주소를 주지 않으면 캘린더 주소 + UID + .ics). 판 표식이 새로 바뀐다. */
  putEvent(calHref: string, ics: string, href?: string): { href: string; etag: string } {
    const cal = this.cal(calHref);
    const h = href ?? `${calHref}${icsUid(ics) ?? `ev${this.seq + 1}`}.ics`;
    const seq = ++this.seq;
    const etag = `"e${seq}"`;
    cal.events.set(h, { etag, ics, seq });
    cal.tombstones.delete(h);
    this.save();
    return { href: h, etag };
  }

  deleteEvent(href: string): void {
    for (const cal of this.calendars.values()) {
      if (cal.events.delete(href)) {
        cal.tombstones.set(href, ++this.seq);
        this.save();
        return;
      }
    }
    throw new Error(`가짜 서버에 없는 일정: ${href}`);
  }

  /** 다음 호출(들)을 실패하게 한다. op · calendar를 주면 그 호출에만. */
  fail(kind: CalendarErrorKind, o: { op?: string; calendar?: string; times?: number } = {}): void {
    this.failures.push({ kind, op: o.op ?? null, calendar: o.calendar ?? null, times: o.times ?? 1 });
  }

  /** 지금까지 준 표식을 모두 못 쓰게 한다(다음 가져오기는 전체). */
  expireTokens(): void {
    this.minToken = this.seq + 1;
  }

  // ── 어댑터가 쓰는 것 ──
  /** 호출을 적고, 걸어 둔 실패가 있으면 던진다. 그다음 비밀값을 본다. */
  check(op: string, secret: string | null, calendar?: string, token?: string | null): void {
    this.calls.push({ op, ...(calendar !== undefined ? { calendar } : {}), ...(token !== undefined ? { token } : {}) });
    const f = this.failures.find((x) => (!x.op || x.op === op) && (!x.calendar || x.calendar === calendar));
    if (f) {
      if (--f.times <= 0) this.failures.splice(this.failures.indexOf(f), 1);
      const msg: Record<CalendarErrorKind, string> = { auth: '로그인 실패(가짜 서버)', transient: '가짜 서버가 잠시 응답하지 않음', rejected: '가짜 서버가 거절함', other: '가짜 서버 오류' };
      throw new CalendarError(f.kind, msg[f.kind]);
    }
    if (this.password !== null && secret !== this.password) throw new CalendarError('auth', '로그인 실패: 가짜 서버가 비밀값을 받지 않았습니다.');
  }

  cal(href: string): FakeCalendar {
    const c = this.calendars.get(href);
    if (!c) throw new CalendarError('rejected', `캘린더가 없습니다: ${href}`);
    return c;
  }

  find(href: string): { cal: FakeCalendar; ev: FakeEvent } | null {
    for (const cal of this.calendars.values()) {
      const ev = cal.events.get(href);
      if (ev) return { cal, ev };
    }
    return null;
  }

  changes(calHref: string, token: string | null): ChangeSet {
    const cal = this.cal(calHref);
    const m = token ? /^fake:(\d+)$/.exec(token) : null;
    const since = m ? Number(m[1]) : null;
    const next = `fake:${this.seq}`;
    if (since === null || since < this.minToken) {
      return { full: true, events: [...cal.events].map(([href, e]) => ({ href, etag: e.etag, ics: e.ics })), deleted: [], syncToken: next };
    }
    return {
      full: false,
      events: [...cal.events].filter(([, e]) => e.seq > since).map(([href, e]) => ({ href, etag: e.etag, ics: e.ics })),
      deleted: [...cal.tombstones].filter(([, s]) => s > since).map(([href]) => href),
      syncToken: next,
    };
  }

  // ── 파일에 두기(CLI · 서버 프로세스가 같은 가짜 서버를 보도록) ──
  static load(path: string): FakeCalendarServer {
    const s = new FakeCalendarServer();
    if (existsSync(path)) {
      const j = JSON.parse(readFileSync(path, 'utf8'));
      s.seq = j.seq ?? 0;
      s.minToken = j.minToken ?? 0;
      for (const c of j.calendars ?? []) {
        s.calendars.set(c.href, {
          name: c.name, color: c.color ?? null, readOnly: Boolean(c.readOnly),
          events: new Map((c.events ?? []).map((e: any) => [e.href, { etag: e.etag, ics: e.ics, seq: e.seq }])),
          tombstones: new Map((c.tombstones ?? []).map((t: any) => [t.href, t.seq])),
        });
      }
    }
    s.path = path;
    return s;
  }

  private save(): void {
    if (!this.path) return;
    const j = {
      seq: this.seq, minToken: this.minToken,
      calendars: [...this.calendars].map(([href, c]) => ({
        href, name: c.name, color: c.color, readOnly: c.readOnly,
        events: [...c.events].map(([h, e]) => ({ href: h, ...e })),
        tombstones: [...c.tombstones].map(([h, seq]) => ({ href: h, seq })),
      })),
    };
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(j, null, 1));
  }
}

/** 가짜 서버로 어댑터 규격을 구현한다. */
export class FakeCalendarAdapter implements CalendarAdapter {
  private server: FakeCalendarServer;
  private secret: string | null;
  constructor(server: FakeCalendarServer, secret: string | null) {
    this.server = server;
    this.secret = secret;
  }

  async listCalendars(): Promise<RemoteCalendar[]> {
    this.server.check('listCalendars', this.secret);
    return [...this.server.calendars].map(([href, c]) => ({ href, name: c.name, color: c.color, readOnly: c.readOnly }));
  }

  async fetchChanges(calendarHref: string, syncToken: string | null): Promise<ChangeSet> {
    this.server.check('fetchChanges', this.secret, calendarHref, syncToken);
    return this.server.changes(calendarHref, syncToken);
  }

  async createEvent(calendarHref: string, ics: string): Promise<{ href: string; etag: string }> {
    this.server.check('createEvent', this.secret, calendarHref);
    const cal = this.server.cal(calendarHref);
    if (cal.readOnly) throw new CalendarError('rejected', '읽기 전용 캘린더에는 일정을 만들 수 없습니다.');
    const uid = icsUid(ics);
    if (!uid) throw new CalendarError('rejected', 'UID가 없는 일정은 받지 않습니다.');
    if (cal.events.has(`${calendarHref}${uid}.ics`)) throw new CalendarError('rejected', '같은 UID의 일정이 이미 있습니다.', { conflict: true });
    return this.server.putEvent(calendarHref, ics);
  }

  async updateEvent(href: string, ics: string, etag: string): Promise<{ etag: string }> {
    this.server.check('updateEvent', this.secret);
    const f = this.server.find(href);
    if (!f) throw new CalendarError('rejected', '서버에 없는 일정입니다(서버에서 먼저 지워졌을 수 있음).', { conflict: true });
    if (f.cal.readOnly) throw new CalendarError('rejected', '읽기 전용 캘린더의 일정은 고칠 수 없습니다.');
    if (f.ev.etag !== etag) throw new CalendarError('rejected', '서버에서 먼저 바뀜: 판 표식이 다릅니다. 다시 가져온 뒤 고치세요.', { conflict: true });
    const calHref = [...this.server.calendars].find(([, c]) => c === f.cal)![0];
    return { etag: this.server.putEvent(calHref, ics, href).etag };
  }

  async deleteEvent(href: string, etag: string): Promise<void> {
    this.server.check('deleteEvent', this.secret);
    const f = this.server.find(href);
    if (!f) throw new CalendarError('rejected', '서버에 없는 일정입니다(서버에서 먼저 지워졌을 수 있음).', { conflict: true });
    if (f.cal.readOnly) throw new CalendarError('rejected', '읽기 전용 캘린더의 일정은 지울 수 없습니다.');
    if (f.ev.etag !== etag) throw new CalendarError('rejected', '서버에서 먼저 바뀜: 판 표식이 다릅니다. 다시 가져온 뒤 지우세요.', { conflict: true });
    this.server.deleteEvent(href);
  }
}

// ── 가짜 서버 찾기 ──

const registry = new Map<string, FakeCalendarServer>();

/** 테스트: 연결 계정에 메모리 안의 가짜 서버를 붙인다. */
export function registerFakeServer(connectionId: string, server: FakeCalendarServer): void {
  registry.set(connectionId, server);
}

export const fakeServerPath = (home: string, connectionId: string) => join(home, 'fake-calendar', `${connectionId}.json`);

/** 붙여 둔 메모리 서버, 없으면 데이터 홈의 파일에 둔 서버(없으면 빈 서버). */
export function fakeServerFor(home: string, connectionId: string): FakeCalendarServer {
  if (!/^[a-z0-9_]+$/.test(connectionId)) throw new IrisError('bad_id', '연결 ID가 올바르지 않습니다.');
  return registry.get(connectionId) ?? FakeCalendarServer.load(fakeServerPath(home, connectionId));
}

/**
 * 예시 일정을 채운다(at 기준 이번 주). 같은 UID로 넣으므로 두 번 채워도 늘지 않는다.
 * 캘린더 셋: 개인 · 일 · 공유받은 팀 캘린더(읽기 전용). 되풀이 · 종일 · 참석자 있는 일정 포함. 시각은 이 컴퓨터의 시간대.
 */
export function seedFakeServer(s: FakeCalendarServer, at: number): void {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const d = new Date(at);
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const t = (offset: number, time: string | null): IcsTime => ({ date: addDays(today, offset), time, tz: time ? tz : null });
  // 이번 주 월요일
  const monday = addDays(today, -((d.getDay() + 6) % 7));
  s.addCalendar('/fake/personal/', { name: '개인', color: '#3b82f6' });
  s.addCalendar('/fake/work/', { name: '일', color: '#10b981' });
  s.addCalendar('/fake/shared-team/', { name: '팀 캘린더(공유받음)', color: '#f59e0b', readOnly: true });
  const put = (cal: string, e: Omit<Parameters<typeof buildIcs>[0], 'stamp'>) => {
    const existing = s.calendars.get(cal)?.events.get(`${cal}${e.uid}.ics`);
    const ics = buildIcs({ ...e, stamp: at });
    // 내용이 같으면 그대로 둔다(판 표식이 바뀌지 않게). DTSTAMP 줄은 견주지 않는다.
    const strip = (x: string) => x.replace(/^DTSTAMP:.*$/m, '');
    if (existing && strip(existing.ics) === strip(ics)) return;
    s.putEvent(cal, ics);
  };
  put('/fake/work/', { uid: 'seed-weekly@iris.fake', summary: '주간 회의', start: { date: monday, time: '10:00:00', tz }, end: { date: monday, time: '11:00:00', tz }, rrule: 'FREQ=WEEKLY;BYDAY=MO', location: '회의실 A' });
  put('/fake/work/', { uid: 'seed-review@iris.fake', summary: '설계 검토', start: t(0, '15:00:00'), end: t(0, '16:00:00'), organizer: 'me@iris.fake', attendees: [{ name: '김가짜', email: 'kim@iris.fake', status: 'accepted' }, { name: '이가짜', email: 'lee@iris.fake', status: 'needs-action' }] });
  put('/fake/personal/', { uid: 'seed-lunch@iris.fake', summary: '점심 약속', start: t(1, '12:30:00'), end: t(1, '13:30:00'), location: '시청역' });
  put('/fake/personal/', { uid: 'seed-off@iris.fake', summary: '휴가', start: t(2, null), end: t(4, null) });
  put('/fake/personal/', { uid: 'seed-gym@iris.fake', summary: '운동', start: t(0, '07:00:00'), end: t(0, '08:00:00'), rrule: 'FREQ=DAILY;INTERVAL=2;COUNT=10' });
  put('/fake/shared-team/', { uid: 'seed-workshop@iris.fake', summary: '팀 워크숍', start: t(3, '14:00:00'), end: t(3, '17:00:00'), organizer: 'lead@iris.fake', description: '공유받은 캘린더의 일정(읽기 전용)' });
}
