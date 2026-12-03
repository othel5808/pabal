// 공통 일정 모델과 동기화: 여러 연결 계정의 캘린더를 한 모양(calendars · calendar_events)으로 Iris DB에 사본으로 둔다.
// 공급자 쪽 일은 어댑터(adapter.ts)가 맡고, 여기서는 어댑터 규격만 본다. 어댑터: 가짜(fake.ts — 미리 설정 fake), CalDAV(caldav.ts — 그 밖의 앱 비밀번호 계정).
//
// 동기화 한 번(계정 하나): 캘린더 목록을 맞추고(없어진 캘린더와 그 일정은 지운다) → 켜 둔 캘린더마다 변경분을 가져와 DB를 맞춘다.
//  - 캘린더 하나의 변경분과 그 표식은 한 트랜잭션에 넣는다. 도중에 죽어도 끝난 캘린더는 다음 표식부터, 나머지는 이전 표식부터 이어서 맞춘다.
//  - 일정은 (캘린더, 서버 주소)로 덮어쓰고 판 표식 · 원문이 같으면 건드리지 않는다 → 같은 동기화를 두 번 돌려도 결과가 같다.
//  - 오류: 로그인 실패 → 계정 상태 "로그인 필요" + 확인함에 한 번만 알림(다시 성공하면 상태가 돌아오고 알림이 닫힌다).
//          일시적 오류 → 다음 시도를 간격 × 2^(n-1)(최대 4시간) 뒤로 미룬다. 거절 · 그 밖 → 그 캘린더(또는 계정)의 결과에 적고 다음 주기에 다시.
//  - 한 계정의 실패가 다른 계정을 막지 않는다.
// 비밀값은 보관소(키체인)에서 읽어 어댑터에 넘길 뿐, DB · 이벤트 · 오류 글 · 돌려주는 값에 넣지 않는다.
import type { Db, Row } from '../core/db.ts';
import { IrisError, newId, now, parseJson } from '../core/util.ts';
import { emit } from '../core/events.ts';
import { addInbox } from '../core/tasks.ts';
import { getSettings } from '../core/settings.ts';
import { parseDue } from '../core/todos.ts';
import type { SecretStore } from './secrets.ts';
import { CalendarError, ERROR_KIND_KO, toCalendarError, type AdapterFactory, type CalendarErrorKind, type ChangeSet, type RemoteCalendar, type RemoteEvent } from './adapter.ts';
import { FakeCalendarAdapter, fakeServerFor } from './fake.ts';
import { caldavAdapterFor, caldavBaseUrl, isCalDavConnection } from './caldav.ts';
import { oauthTokens } from './oauth.ts';
import { parseIcs, type VEvent } from './ical.ts';
import { expandEvents, parseRrule, toMs, type Occurrence } from './recur.ts';
import { checkConflicts } from './conflicts.ts';

const MIN = 60_000;
/** 종일 일정의 기간 거르기 여유(어느 시간대에서 봐도 걸리게). */
const TZ_MARGIN = 15 * 3_600_000;
const MAX_BACKOFF = 4 * 3_600_000;

/**
 * 기본 어댑터: 미리 설정이 fake인 계정은 가짜 서버, 그 밖은 CalDAV(caldav.ts).
 * 주기 동기화(supports)는 CalDAV 서버 · 아이디가 있는 앱 비밀번호 계정과, 공급자를 아는 OAuth 계정(Google — 5b단계)이 돈다.
 * OAuth 계정은 보관소의 갱신 토큰으로 접근 토큰을 받아(oauth.ts) Bearer로 붙는다.
 */
export function defaultAdapters(db: Db): AdapterFactory {
  return {
    supports: (c) => c.preset === 'fake' || isCalDavConnection(c),
    create: (ctx) => {
      const { connection, secret } = ctx;
      if (connection.preset === 'fake') return new FakeCalendarAdapter(fakeServerFor(db.home, connection.id), secret);
      return caldavAdapterFor(connection, secret, connection.auth === 'oauth' && ctx.store ? oauthTokens(db, ctx.store, connection) : null);
    },
  };
}

export interface SyncResult {
  connection_id: string;
  name: string;
  ok: boolean;
  /** 돌지 않은 까닭(꺼 둠 · 캘린더를 쓰지 않음 · 이미 도는 중). */
  skipped?: string;
  error?: { kind: string; message: string };
  /** 가져온 캘린더 수(켜 둔 것). */
  calendars: number;
  added: number;
  updated: number;
  removed: number;
  /** 캘린더별로 남은 오류(거절 · 그 밖). 계정 전체는 진행했다. */
  calendar_errors: { calendar: string; message: string }[];
}

export function connRow(db: Db, ref: string): Row {
  const r = db.get('SELECT * FROM connections WHERE id = ?', ref) ?? db.get('SELECT * FROM connections WHERE name = ?', String(ref).trim());
  if (!r) throw new IrisError('not_found', `연결 계정을 찾을 수 없습니다: ${ref}`, 404);
  return r;
}

/** 오류 글에서 비밀값을 지우고 길이를 묶는다. */
export function redact(msg: string, secret: string | null): string {
  let m = msg;
  if (secret && secret.length >= 3) m = m.split(secret).join('***');
  return m.replace(/[\r\n]+/g, ' ').slice(0, 300);
}

/** 서버에서 받은 일정 하나 → 표의 열. */
function eventFields(ev: RemoteEvent, conn: Row): Row | null {
  const comps = parseIcs(ev.ics);
  if (!comps.length) return null;
  const m: VEvent = comps.find((c) => !c.recurrenceId) ?? comps[0]!;
  if (!m.start) return null;
  const allDay = !m.start.time;
  const firstOcc = expandEvents([{ ...m, rrule: null, rdates: [], recurrenceId: null }], -8.64e15, 8.64e15).occurrences[0];
  const recurring = Boolean(m.rrule || m.rdates.length || comps.length > 1);
  const incomplete = Boolean(m.rrule && !parseRrule(m.rrule));
  const startAt = firstOcc?.start_at ?? toMs(m.start);
  const endAt = firstOcc?.end_at ?? startAt;
  let rangeStart: number | null = allDay ? startAt - TZ_MARGIN : startAt;
  let rangeEnd: number | null = allDay ? endAt + TZ_MARGIN : endAt;
  if (recurring && !incomplete) {
    const rule = m.rrule ? parseRrule(m.rrule) : null;
    // 끝이 정해진 규칙(UNTIL)이고 따로 바뀐 회차 · 더한 날짜가 없을 때만 끝을 안다. 그 밖은 끝이 없는 것으로 둔다.
    rangeEnd = rule?.until && comps.length === 1 && !m.rdates.length ? toMs(rule.until) + (endAt - startAt) + TZ_MARGIN + 86_400_000 : null;
    // 따로 바뀐 회차(옮겨져 앞설 수 있다)나 더한 날짜(RDATE — DTSTART보다 앞설 수 있다)가 있으면 시작도 모르는 것으로 둔다.
    if (comps.length > 1 || m.rdates.length) rangeStart = null;
  }
  const me = String(conn.username ?? '').trim().toLowerCase();
  return {
    uid: m.uid, title: m.summary ?? '', location: m.location, description: m.description,
    all_day: allDay ? 1 : 0,
    start_at: allDay ? null : startAt, end_at: allDay ? null : endAt,
    start_date: allDay ? firstOcc?.date ?? m.start.date : null, end_date: allDay ? firstOcc?.end_date ?? null : null,
    tz: allDay ? null : m.start.tz,
    rrule: m.rrule, recurring: recurring ? 1 : 0, recurrence_incomplete: incomplete ? 1 : 0,
    attendees: JSON.stringify(m.attendees),
    organizer: m.organizer, organizer_is_me: !m.organizer || (me && m.organizer === me) ? 1 : 0,
    status: m.status ?? 'confirmed',
    range_start: rangeStart, range_end: rangeEnd,
  };
}

const FIELD_COLS = ['uid', 'title', 'location', 'description', 'all_day', 'start_at', 'end_at', 'start_date', 'end_date', 'tz', 'rrule', 'recurring', 'recurrence_incomplete', 'attendees', 'organizer', 'organizer_is_me', 'status', 'range_start', 'range_end'];

/**
 * 서버의 일정 하나를 DB 사본에 맞춘다(캘린더 · 주소로 덮어쓰기). 판 표식 · 원문이 같으면 건드리지 않는다.
 * 동기화와 화면에서의 쓰기(calendar-write.ts)가 함께 쓴다. 돌려주는 값: 행 ID(지웠거나 두지 않으면 null)와 바뀐 종류.
 */
export function storeEvent(db: Db, conn: Row, cal: Row, ev: RemoteEvent, at: number): { id: string | null; change: 'added' | 'updated' | 'removed' | 'same' | 'skipped' } {
  const cur = db.get('SELECT id, etag, raw FROM calendar_events WHERE calendar_id = ? AND href = ?', cal.id, ev.href);
  if (cur && cur.etag === ev.etag && cur.raw === ev.ics) return { id: cur.id, change: 'same' };
  const f = eventFields(ev, conn);
  if (!f) {
    // 일정(VEVENT)이 아닌 것(할 일 · 읽지 못한 글)은 두지 않는다.
    if (cur) {
      db.run('DELETE FROM calendar_events WHERE id = ?', cur.id);
      return { id: null, change: 'removed' };
    }
    return { id: null, change: 'skipped' };
  }
  if (cur) {
    db.run(`UPDATE calendar_events SET ${FIELD_COLS.map((c) => `${c} = ?`).join(', ')}, etag = ?, raw = ?, updated_at = ? WHERE id = ?`, ...FIELD_COLS.map((c) => f[c] ?? null), ev.etag, ev.ics, at, cur.id);
    return { id: cur.id, change: 'updated' };
  }
  const id = newId('cev');
  db.run(
    `INSERT INTO calendar_events (id, calendar_id, href, etag, raw, fetched_at, updated_at, ${FIELD_COLS.join(', ')}) VALUES (?,?,?,?,?,?,?,${FIELD_COLS.map(() => '?').join(',')})`,
    id, cal.id, ev.href, ev.etag, ev.ics, at, at, ...FIELD_COLS.map((c) => f[c] ?? null),
  );
  return { id, change: 'added' };
}

/** 한 캘린더의 변경분을 DB에 맞춘다(표식과 함께 한 트랜잭션). */
function applyChanges(db: Db, conn: Row, cal: Row, cs: ChangeSet, at: number): { added: number; updated: number; removed: number } {
  return db.tx(() => {
    let added = 0;
    let updated = 0;
    let removed = 0;
    const seen = new Set<string>();
    for (const ev of cs.events) {
      seen.add(ev.href);
      const r = storeEvent(db, conn, cal, ev, at);
      if (r.change === 'added') added++;
      else if (r.change === 'updated') updated++;
      else if (r.change === 'removed') removed++;
    }
    const gone = cs.full ? db.all('SELECT id, href FROM calendar_events WHERE calendar_id = ?', cal.id).filter((r) => !seen.has(r.href)).map((r) => r.href) : cs.deleted;
    for (const href of gone) removed += db.run('DELETE FROM calendar_events WHERE calendar_id = ? AND href = ?', cal.id, href).changes;
    db.run("UPDATE calendars SET sync_token = ?, last_sync_at = ?, last_sync_result = 'ok', updated_at = ? WHERE id = ?", cs.syncToken, at, at, cal.id);
    return { added, updated, removed };
  });
}

/** 서버의 캘린더 목록에 맞춘다. 없어진 캘린더와 그 일정은 지운다. 돌려주는 값: 지운 일정 수. */
function reconcileCalendars(db: Db, conn: Row, remote: RemoteCalendar[], at: number): number {
  return db.tx(() => {
    const hrefs = new Set(remote.map((r) => r.href));
    for (const r of remote) {
      const cur = db.get('SELECT * FROM calendars WHERE connection_id = ? AND href = ?', conn.id, r.href);
      const name = String(r.name ?? '').trim() || r.href;
      if (!cur) {
        db.run('INSERT INTO calendars (id, connection_id, href, name, color, read_only, visible, created_at, updated_at) VALUES (?,?,?,?,?,?,1,?,?)', newId('cal'), conn.id, r.href, name, r.color ?? null, r.readOnly ? 1 : 0, at, at);
      } else if (cur.name !== name || cur.color !== (r.color ?? null) || cur.read_only !== (r.readOnly ? 1 : 0)) {
        db.run('UPDATE calendars SET name = ?, color = ?, read_only = ?, updated_at = ? WHERE id = ?', name, r.color ?? null, r.readOnly ? 1 : 0, at, cur.id);
      }
    }
    let removed = 0;
    for (const c of db.all('SELECT id, href FROM calendars WHERE connection_id = ?', conn.id)) {
      if (hrefs.has(c.href)) continue;
      removed += db.get<{ n: number }>('SELECT count(*) AS n FROM calendar_events WHERE calendar_id = ?', c.id)!.n;
      db.run('DELETE FROM calendars WHERE id = ?', c.id);
    }
    return removed;
  });
}

const running = new Set<string>();
const loginKey = (id: string) => `calendar_login:${id}`;

export interface SyncOptions {
  at?: number;
  adapters?: AdapterFactory;
  actor?: string;
  /** syncDue: 이 때 전에 마지막으로 동기화한 계정은 간격과 상관없이 때가 된 것으로 본다(서버가 켜진 뒤 첫 동기화 — 실패 뒤 미루기는 그대로 따른다). */
  since?: number;
}

/** 연결 계정 하나의 캘린더를 동기화한다. 실패해도 던지지 않고 결과에 적는다(찾을 수 없는 계정만 던진다). */
export async function syncConnection(db: Db, store: SecretStore, ref: string, opts: SyncOptions = {}): Promise<SyncResult> {
  const conn = connRow(db, ref);
  const at = opts.at ?? now();
  const actor = opts.actor ?? 'engine';
  const res: SyncResult = { connection_id: conn.id, name: conn.name, ok: false, calendars: 0, added: 0, updated: 0, removed: 0, calendar_errors: [] };
  if (conn.status === 'disabled') return { ...res, skipped: '꺼 둔 계정' };
  if (!conn.calendar) return { ...res, skipped: '캘린더를 쓰지 않는 계정' };
  if (running.has(conn.id)) return { ...res, skipped: '이미 동기화하는 중' };
  running.add(conn.id);
  const factory = opts.adapters ?? defaultAdapters(db);
  let secret: string | null = null;
  try {
    secret = store.get(conn.id);
    const adapter = factory.create({ connection: conn, secret, store });
    const remote = await adapter.listCalendars();
    res.removed += reconcileCalendars(db, conn, remote, at);
    for (const cal of db.all('SELECT * FROM calendars WHERE connection_id = ? AND visible = 1 ORDER BY name', conn.id)) {
      res.calendars++;
      try {
        const known = new Map(db.all('SELECT href, etag FROM calendar_events WHERE calendar_id = ?', cal.id).map((r) => [String(r.href), String(r.etag ?? '')] as const));
        const cs = await adapter.fetchChanges(cal.href, cal.sync_token ?? null, known);
        const n = applyChanges(db, conn, cal, cs, at);
        res.added += n.added;
        res.updated += n.updated;
        res.removed += n.removed;
      } catch (e) {
        const ce = toCalendarError(e);
        // 로그인 실패 · 일시적 오류는 계정 전체의 일이다. 끝난 캘린더는 이미 저장됐다.
        if (ce.kind === 'auth' || ce.kind === 'transient') throw ce;
        const message = redact(ce.message, secret);
        db.run('UPDATE calendars SET last_sync_at = ?, last_sync_result = ?, updated_at = ? WHERE id = ?', at, message, at, cal.id);
        res.calendar_errors.push({ calendar: cal.name, message });
      }
    }
    onSuccess(db, conn, res, at, actor);
    res.ok = true;
    // 동기화 뒤 앞으로 7일의 일정 충돌을 맞춘다(11단계, conflicts.ts — 새 충돌만 알린다). 실패해도 동기화 결과는 그대로다.
    try {
      checkConflicts(db, at);
    } catch (e) {
      emit(db, { type: 'calendar.conflict_failed', actor: 'engine', message: `일정 충돌을 확인하지 못함: ${(e as Error).message.slice(0, 200)}`, data: { connection_id: conn.id } });
    }
  } catch (e) {
    const ce = e instanceof IrisError ? new CalendarError('other', e.message) : toCalendarError(e);
    res.error = { kind: ce.kind, message: redact(ce.message, secret) };
    onFailure(db, conn, ce.kind, res.error.message, at, actor);
    if (res.added + res.updated + res.removed > 0) emitSynced(db, conn, res, actor);
  } finally {
    running.delete(conn.id);
  }
  return res;
}

function emitSynced(db: Db, conn: Row, res: SyncResult, actor: string): void {
  emit(db, { type: 'calendar.synced', actor, message: `캘린더 동기화: ${conn.name} (더함 ${res.added} · 고침 ${res.updated} · 지움 ${res.removed})`, data: { connection_id: conn.id, added: res.added, updated: res.updated, removed: res.removed } });
}

function onSuccess(db: Db, conn: Row, res: SyncResult, at: number, actor: string): void {
  const error = res.calendar_errors.length ? res.calendar_errors.map((e) => `${e.calendar}: ${e.message}`).join(' / ').slice(0, 300) : null;
  db.tx(() => {
    // 같은 계정의 메일 로그인이 아직 실패 중이면(mail.ts) "로그인 필요"를 남긴다(같은 비밀값을 쓴다).
    db.run(
      "UPDATE connections SET status = CASE WHEN status = 'disabled' THEN status WHEN mail = 1 AND mail_login_failed = 1 THEN 'login_required' ELSE 'ok' END, sync_failures = 0, sync_next_at = NULL, last_sync_at = ?, last_sync_error = ?, login_notified = 0, login_failed = 0 WHERE id = ?",
      at, error, conn.id,
    );
    const closed = db.run("UPDATE inbox SET status = 'resolved', resolution = 'recovered', resolved_by = 'engine', resolved_at = ? WHERE dedupe_key = ? AND status = 'pending'", at, loginKey(conn.id)).changes;
    if (conn.login_failed || closed) emit(db, { type: 'calendar.login_ok', actor, message: `캘린더 로그인이 다시 됨: ${conn.name}`, data: { connection_id: conn.id } });
  });
  if (res.added + res.updated + res.removed > 0) emitSynced(db, conn, res, actor);
}

function onFailure(db: Db, conn: Row, kind: string, message: string, at: number, actor: string): void {
  const interval = getSettings(db).calendar_sync_min * MIN;
  db.tx(() => {
    if (kind === 'auth') {
      db.run("UPDATE connections SET status = CASE WHEN status = 'disabled' THEN status ELSE 'login_required' END, login_failed = 1, sync_failures = 0, sync_next_at = NULL, last_sync_at = ?, last_sync_error = ? WHERE id = ?", at, message, conn.id);
      // 실패가 이어지는 동안 한 번만 알린다(알림을 닫아도 다시 쌓지 않는다). 다시 성공하거나 비밀값을 새로 넣으면 login_notified가 0으로 돌아간다.
      if (!conn.login_notified) {
        db.run('UPDATE connections SET login_notified = 1 WHERE id = ?', conn.id);
        emit(db, { type: 'calendar.login_required', actor, message: `캘린더 로그인 필요: ${conn.name} — ${message}`, data: { connection_id: conn.id } });
        addInbox(db, {
          kind: 'calendar_login',
          title: `캘린더 로그인 필요: ${conn.name}`,
          body: conn.auth === 'oauth'
            ? `연결 계정 "${conn.name}"의 로그인이 더 이상 받아들여지지 않습니다(${message}).\nGoogle 계정에서 접근을 취소했거나, 오래 쓰지 않았거나, 비밀번호를 바꿔 토큰이 폐기됐을 수 있습니다. \`iris connect login "${conn.name}"\`(또는 연결 계정 화면의 "로그인")으로 다시 로그인하면 다음 동기화 때 이어서 합니다.\n그동안 이 계정의 주기 동기화는 쉽니다. 이미 가져온 일정은 그대로 보입니다.`
            : `연결 계정 "${conn.name}"의 캘린더 서버가 로그인을 받지 않았습니다(${message}).\n앱 비밀번호가 틀렸거나 만료됐을 수 있습니다. 서비스의 보안 설정에서 새로 발급해 \`iris connect secret "${conn.name}"\`으로 넣으면 다음 동기화 때 이어서 합니다.\n그동안 이 계정의 주기 동기화는 쉽니다. 이미 가져온 일정은 그대로 보입니다.`,
          options: [{ id: 'ok', label: '확인', effect: conn.auth === 'oauth' ? '알림만 닫습니다. 다시 로그인하기 전까지 이 계정은 동기화하지 않고, 다시 알리지도 않습니다.' : '알림만 닫습니다. 비밀값을 다시 넣기 전까지 이 계정은 동기화하지 않고, 다시 알리지도 않습니다.' }],
          dedupe_key: loginKey(conn.id),
        }, actor);
      }
      return;
    }
    if (kind === 'transient') {
      const n = (conn.sync_failures ?? 0) + 1;
      const delay = Math.min(interval * 2 ** (n - 1), Math.max(MAX_BACKOFF, interval));
      db.run('UPDATE connections SET sync_failures = ?, sync_next_at = ?, last_sync_at = ?, last_sync_error = ? WHERE id = ?', n, at + delay, at, message, conn.id);
    } else {
      db.run('UPDATE connections SET sync_failures = 0, sync_next_at = NULL, last_sync_at = ?, last_sync_error = ? WHERE id = ?', at, message, conn.id);
    }
    // 같은 오류를 되풀이해 이벤트로 쌓지 않는다.
    if (conn.last_sync_error !== message) emit(db, { type: 'calendar.sync_failed', actor, message: `캘린더 동기화 실패: ${conn.name} — ${message}`, data: { connection_id: conn.id, kind } });
  });
}

/** 주기 실행에서 돌 계정: 캘린더를 쓰고, 꺼 두지 않았고, 로그인 실패를 알린 채 비밀값을 다시 넣지 않은 것이 아니며, 어댑터가 있는 것. */
function eligible(db: Db, factory: AdapterFactory): Row[] {
  return db.all("SELECT * FROM connections WHERE calendar = 1 AND status != 'disabled' AND (status = 'ok' OR login_notified = 0) ORDER BY name").filter((c) => factory.supports(c));
}

/** 간격(설정 calendar_sync_min)이 된 계정을 차례로 동기화한다. 한 계정의 실패는 다른 계정을 막지 않는다. */
export async function syncDue(db: Db, store: SecretStore, opts: SyncOptions = {}): Promise<SyncResult[]> {
  const at = opts.at ?? now();
  const interval = getSettings(db).calendar_sync_min * MIN;
  const factory = opts.adapters ?? defaultAdapters(db);
  const out: SyncResult[] = [];
  for (const c of eligible(db, factory)) {
    // 로그인 실패 뒤 비밀값을 새로 넣은 계정(login_failed인데 아직 알리지 않음)은 간격을 기다리지 않고 바로 다시 해 본다.
    const retryLogin = c.login_failed && !c.login_notified;
    const stale = c.last_sync_at == null || c.last_sync_at + interval <= at || (opts.since != null && c.last_sync_at < opts.since);
    const due = retryLogin || (c.sync_failures > 0 && c.sync_next_at ? c.sync_next_at <= at : stale);
    if (!due) continue;
    try {
      out.push(await syncConnection(db, store, c.id, { ...opts, at, adapters: factory }));
    } catch (e) {
      out.push({ connection_id: c.id, name: c.name, ok: false, error: { kind: 'other', message: (e as Error).message.slice(0, 300) }, calendars: 0, added: 0, updated: 0, removed: 0, calendar_errors: [] });
    }
  }
  return out;
}

/** 손으로 하는 동기화: 계정을 주면 그것만, 없으면 캘린더를 쓰는 켜 둔 계정 모두(간격 · 로그인 필요와 상관없이). */
export async function syncNow(db: Db, store: SecretStore, ref?: string | null, opts: SyncOptions = {}): Promise<SyncResult[]> {
  if (ref) return [await syncConnection(db, store, ref, opts)];
  const factory = opts.adapters ?? defaultAdapters(db);
  const out: SyncResult[] = [];
  for (const c of db.all("SELECT id FROM connections WHERE calendar = 1 AND status != 'disabled' ORDER BY name")) out.push(await syncConnection(db, store, c.id, { ...opts, adapters: factory }));
  return out;
}

/**
 * 서버가 돌 때 주기 동기화를 건다(우편함 확인과 같은 방식: 짧은 간격으로 깨어 때가 된 계정만 돈다).
 * 돌려주는 함수를 부르면 멈춘다. 켜진 뒤 처음에는 켜지기 전에 동기화한 계정을 간격을 기다리지 않고 한 번 돈다(아침 요약이 이것을 기다린다).
 */
export function startCalendarSync(db: Db, store: SecretStore, everyMs = 30_000): () => void {
  let busy = false;
  const startedAt = now();
  const run = (): void => {
    if (busy) return;
    busy = true;
    syncDue(db, store, { since: startedAt })
      .catch((e) => { try { emit(db, { type: 'calendar.sync_failed', actor: 'engine', message: `캘린더 주기 동기화 오류: ${(e as Error).message.slice(0, 250)}`, data: {} }); } catch {} })
      .finally(() => { busy = false; });
  };
  const first = setTimeout(run, 3000);
  const timer = setInterval(run, everyMs);
  timer.unref();
  first.unref();
  return () => { clearTimeout(first); clearInterval(timer); };
}

// ───────────────────────── 연결 확인 ─────────────────────────

export interface ConnectionTestResult {
  ok: boolean;
  connection_id: string;
  name: string;
  /** 접속한 서버 주소(가짜 계정은 null). */
  server: string | null;
  calendars: { name: string; read_only: boolean; color: string | null }[];
  error?: { kind: CalendarErrorKind; kind_ko: string; message: string; next: string };
}

/** 실패 종류별로 사람이 다음에 할 일. */
function nextStep(kind: CalendarErrorKind, conn: Row): string {
  const n = conn.name;
  if (conn.auth === 'oauth') {
    if (kind === 'auth') return `다시 로그인하세요: iris connect login "${n}" (또는 연결 계정 화면의 "로그인").`;
    if (kind === 'transient') return '네트워크를 확인하고 잠시 뒤 다시 하세요(Google 로그인 서버 또는 캘린더 서버에 닿지 못했습니다).';
    if (kind === 'rejected') return 'Google Cloud 프로젝트에서 Google Calendar API를 사용 설정했는지, 로그인 때 캘린더 권한에 동의했는지 확인하세요.';
    return `OAuth 클라이언트 설정(iris connect oauth-client google --show)과 계정 설정(iris connect show "${n}")을 확인하세요(위 오류 글).`;
  }
  if (kind === 'auth') return `아이디와 앱 비밀번호를 확인하세요. 서비스의 보안 설정에서 앱 비밀번호를 새로 발급해 넣을 수 있습니다: iris connect secret "${n}" (아이디: iris connect set "${n}" --user <아이디>)`;
  if (kind === 'transient') return `서버 주소 · 포트와 네트워크를 확인하고 잠시 뒤 다시 하세요: iris connect show "${n}" · iris connect set "${n}" --caldav <호스트>[:<포트>]`;
  if (kind === 'rejected') return '서버가 거절했습니다. 이 계정에 캘린더(CalDAV) 권한이 있는지, 서비스 설정에서 CalDAV 접근을 켰는지 확인하세요.';
  return `설정을 확인하세요(위 오류 글): iris connect show "${n}". 서버 주소가 CalDAV 서버가 맞는지 확인하세요.`;
}

/**
 * 연결 확인: 그 계정으로 실제로 접속해 캘린더 목록까지 가져와 본다(DB는 바꾸지 않는다). 사용자가 실제 계정을 붙일 때 쓴다.
 * 결과 · 오류 글에 비밀값을 넣지 않는다.
 */
export async function testCalendarConnection(db: Db, store: SecretStore, ref: string, opts: { adapters?: AdapterFactory } = {}): Promise<ConnectionTestResult> {
  const conn = connRow(db, ref);
  return testCalendarShape(db, conn, () => store.get(conn.id), { adapters: opts.adapters, store });
}

/**
 * 연결 확인의 몸통: 계정 모양(저장된 행이든, 아직 저장하지 않은 모양이든)과 비밀값 읽기로 접속해 캘린더 목록까지 가져와 본다.
 * DB · 보관소에 아무것도 쓰지 않는다. 앱 비밀번호로 한 번에 추가(quick-add.ts)가 저장하기 전에 쓴다 — 그때 store는 주지 않는다(앱 비밀번호 계정은 받은 secret으로 붙는다).
 */
export async function testCalendarShape(db: Db, conn: Row, readSecret: () => string | null, opts: { adapters?: AdapterFactory; store?: SecretStore } = {}): Promise<ConnectionTestResult> {
  const store = opts.store;
  const res: ConnectionTestResult = { ok: false, connection_id: conn.id, name: conn.name, server: conn.preset !== 'fake' && conn.caldav_host ? caldavBaseUrl(conn) : null, calendars: [] };
  const fail = (kind: CalendarErrorKind, message: string, secret: string | null): ConnectionTestResult => ({ ...res, error: { kind, kind_ko: ERROR_KIND_KO[kind], message: redact(message, secret), next: nextStep(kind, conn) } });
  if (!conn.calendar) return fail('other', '이 계정은 캘린더를 쓰지 않습니다(메일 접속 확인은 POST /api/connections/<id>/test-mail · iris connect test). 켜려면: iris connect set "' + conn.name + '" --calendar on', null);
  let secret: string | null = null;
  try {
    secret = readSecret();
    const adapter = (opts.adapters ?? defaultAdapters(db)).create({ connection: conn, secret, store });
    const cals = await adapter.listCalendars();
    return { ...res, ok: true, calendars: cals.map((c) => ({ name: String(c.name ?? '').trim() || c.href, read_only: Boolean(c.readOnly), color: c.color ?? null })) };
  } catch (e) {
    const ce = e instanceof IrisError ? new CalendarError('other', e.message) : toCalendarError(e);
    return fail(ce.kind, ce.message, secret);
  }
}

// ───────────────────────── 캘린더 목록 · 켜고 끔 ─────────────────────────

const calView = (r: Row): Row => ({
  id: r.id, connection_id: r.connection_id, connection_name: r.connection_name, connection_status: r.connection_status,
  href: r.href, name: r.name, color: r.color, read_only: Boolean(r.read_only), visible: Boolean(r.visible),
  last_sync_at: r.last_sync_at, last_sync_result: r.last_sync_result, event_count: r.event_count,
  account_last_sync_at: r.account_last_sync_at, account_error: r.account_error,
});

const CAL_SELECT = `SELECT c.*, n.name AS connection_name, n.status AS connection_status, n.last_sync_at AS account_last_sync_at, n.last_sync_error AS account_error,
  (SELECT count(*) FROM calendar_events e WHERE e.calendar_id = c.id) AS event_count
  FROM calendars c JOIN connections n ON n.id = c.connection_id`;

export function listCalendars(db: Db, opts: { connection?: string | null } = {}): Row[] {
  const conn = opts.connection ? connRow(db, opts.connection) : null;
  return db.all(`${CAL_SELECT} ${conn ? 'WHERE c.connection_id = ?' : ''} ORDER BY n.name COLLATE NOCASE, c.name COLLATE NOCASE`, ...(conn ? [conn.id] : [])).map(calView);
}

/** 캘린더 찾기: ID, 이름(모든 계정에서 하나일 때), 또는 "계정/캘린더". */
export function resolveCalendar(db: Db, ref: string): Row {
  const s = String(ref ?? '').trim();
  const byId = db.get(`${CAL_SELECT} WHERE c.id = ?`, s);
  if (byId) return calView(byId);
  let rows = db.all(`${CAL_SELECT} WHERE c.name = ?`, s);
  if (!rows.length && s.includes('/')) {
    const i = s.indexOf('/');
    rows = db.all(`${CAL_SELECT} WHERE (n.name = ? COLLATE NOCASE OR n.id = ?) AND c.name = ?`, s.slice(0, i).trim(), s.slice(0, i).trim(), s.slice(i + 1).trim());
  }
  if (!rows.length) throw new IrisError('not_found', `캘린더를 찾을 수 없습니다: ${s}. 목록: iris calendar list`, 404);
  if (rows.length > 1) throw new IrisError('ambiguous', `같은 이름의 캘린더가 여러 계정에 있습니다: ${rows.map((r) => `${r.connection_name}/${r.name} (${r.id})`).join(', ')}. "계정/캘린더" 또는 ID로 적으세요.`, 409);
  return calView(rows[0]!);
}

export function setCalendarVisible(db: Db, ref: string, visible: boolean, actor: string): Row {
  const c = resolveCalendar(db, ref);
  if (typeof visible !== 'boolean') throw new IrisError('bad_value', 'visible 은 true | false 입니다.');
  if (c.visible !== visible) {
    db.run('UPDATE calendars SET visible = ?, updated_at = ? WHERE id = ?', visible ? 1 : 0, now(), c.id);
    emit(db, { type: 'calendar.visibility', actor, message: `캘린더 ${visible ? '켬' : '끔'}: ${c.connection_name}/${c.name}`, data: { calendar_id: c.id, visible } });
  }
  return resolveCalendar(db, c.id);
}

// ───────────────────────── 조회 ─────────────────────────

export interface OccurrenceQuery {
  from: number;
  to: number;
  /** 연결 계정(이름 또는 ID). */
  connection?: string | null;
  /** 캘린더(ID, 이름, "계정/캘린더"). */
  calendar?: string | null;
  /** 취소된 일정도 넣을지(기본: 뺀다). */
  includeCancelled?: boolean;
}

const iso = (ms: number) => new Date(ms).toISOString();

function occView(r: Row, o: Occurrence | null, incomplete: boolean, me: string): Row {
  const base = {
    event_id: r.id, calendar_id: r.calendar_id, calendar_name: r.calendar_name, calendar_color: r.calendar_color, read_only: Boolean(r.read_only),
    connection_id: r.connection_id, connection_name: r.connection_name, uid: r.uid, href: r.href,
    recurring: Boolean(r.recurring), recurrence_incomplete: incomplete,
  };
  if (!o) {
    const allDay = Boolean(r.all_day);
    const startAt = allDay ? toMs({ date: r.start_date, time: null, tz: null }) : r.start_at;
    const endAt = allDay ? toMs({ date: r.end_date, time: null, tz: null }) : r.end_at;
    return {
      ...base, occurrence_id: r.id, recurrence_id: null, title: r.title, location: r.location, description: r.description,
      all_day: allDay, start: allDay ? r.start_date : iso(startAt), end: allDay ? r.end_date : iso(endAt), start_at: startAt, end_at: endAt, tz: r.tz,
      status: r.status, attendees: parseJson(r.attendees, []), organizer: r.organizer, organizer_is_me: Boolean(r.organizer_is_me),
    };
  }
  const c = o.comp;
  const m = o.master;
  const organizer = c.organizer ?? m.organizer;
  return {
    ...base, occurrence_id: o.recurrence_id ? `${r.id}:${o.recurrence_id}` : r.id, recurrence_id: o.recurrence_id,
    title: o.title, location: c.location ?? m.location, description: c.description ?? m.description,
    all_day: o.all_day, start: o.all_day ? o.date : iso(o.start_at), end: o.all_day ? o.end_date : iso(o.end_at), start_at: o.start_at, end_at: o.end_at,
    tz: o.all_day ? null : (c.start?.tz ?? null),
    status: c.status ?? m.status ?? 'confirmed', attendees: c.attendees.length ? c.attendees : m.attendees,
    organizer, organizer_is_me: !organizer || (Boolean(me) && organizer === me),
  };
}

/**
 * 이 화면(사용자의 손)으로 고치거나 지울 수 없는 까닭. 없으면 null.
 * 참석자가 있는 일정은 고치면 초대 알림이 나가므로, 승인 흐름(7단계)이 생기기 전에는 막는다.
 */
export function eventLockReason(e: Row): { code: string; message: string } | null {
  if (e.read_only) return { code: 'read_only', message: '읽기 전용 캘린더(공유받은 것 등)의 일정이라 고치거나 지울 수 없습니다.' };
  if (e.connection_status === 'disabled') return { code: 'disabled', message: '꺼 둔 연결 계정의 일정입니다. 계정을 켜면 고칠 수 있습니다.' };
  const attendees = typeof e.attendees === 'string' ? parseJson<unknown[]>(e.attendees, []) : Array.isArray(e.attendees) ? e.attendees : [];
  if (attendees.length) return { code: 'has_attendees', message: '참석자가 있는 일정은 아직 여기서 고치거나 지울 수 없습니다. 바꾸면 참석자에게 알림이 나가는데, 그 승인 흐름은 뒤 단계에서 붙습니다.' };
  if (!e.organizer_is_me) return { code: 'not_organizer', message: '다른 사람이 주최한 일정이라 고치거나 지울 수 없습니다.' };
  return null;
}

/**
 * 일정 원문의 모든 구성 요소(본 일정 + RECURRENCE-ID로 바뀐 회차들)를 보고 잠금에 쓸 사실을 모은다.
 * 고치기 · 지우기는 원문 전체(모든 회차)를 서버에 다시 보내므로, 한 회차에만 참석자 · 다른 주최자가 있어도 전체가 잠긴다.
 */
export function eventLockFacts(r: Row, username: unknown): { attendees: unknown[]; organizer_is_me: boolean } {
  const me = String(username ?? '').trim().toLowerCase();
  const attendees: unknown[] = [...parseJson<unknown[]>(r.attendees, [])];
  let mine = Boolean(r.organizer_is_me);
  let comps: VEvent[] = [];
  try {
    comps = typeof r.raw === 'string' ? parseIcs(r.raw) : [];
  } catch {
    comps = [];
  }
  for (const c of comps) {
    attendees.push(...(c.attendees ?? []));
    if (c.organizer && !(me && c.organizer === me)) mine = false;
  }
  return { attendees, organizer_is_me: mine };
}

/** 조회 결과에 고칠 수 있는지(editable)와 까닭(lock_reason)을 붙인다. 참석자 · 주최자는 회차의 것과 원문 전체(모든 회차)의 것을 함께 본다. */
function withLock(v: Row, r: Row, facts: { attendees: unknown[]; organizer_is_me: boolean }): Row {
  const attendees = [...(Array.isArray(v.attendees) ? v.attendees : []), ...facts.attendees];
  const lock = eventLockReason({ read_only: r.read_only, attendees, organizer_is_me: v.organizer_is_me && facts.organizer_is_me, connection_status: r.connection_status });
  return { ...v, editable: !lock, lock_reason: lock?.message ?? null };
}

/**
 * 기간 [from, to) 안의 일정을 시간 순으로(같은 때면 종일이 먼저). 여러 계정의 일정이 한 목록에 선다.
 * 되풀이는 회차로 풀고, 꺼 둔 캘린더는 뺀다.
 */
export function listOccurrences(db: Db, q: OccurrenceQuery): Row[] {
  if (!Number.isFinite(q.from) || !Number.isFinite(q.to) || q.to <= q.from) throw new IrisError('bad_range', '기간이 올바르지 않습니다(시작이 끝보다 앞이어야 한다).');
  if (q.to - q.from > 400 * 86_400_000) throw new IrisError('bad_range', '기간은 400일까지 볼 수 있습니다.');
  const where = ['c.visible = 1', '(e.range_start IS NULL OR e.range_start < ?)', '(e.range_end IS NULL OR e.range_end >= ?)'];
  const params: any[] = [q.to, q.from];
  if (q.connection) {
    where.push('c.connection_id = ?');
    params.push(connRow(db, q.connection).id);
  }
  if (q.calendar) {
    where.push('c.id = ?');
    params.push(resolveCalendar(db, q.calendar).id);
  }
  const rows = db.all(
    `SELECT e.*, c.name AS calendar_name, c.color AS calendar_color, c.read_only, c.connection_id, n.name AS connection_name, n.username AS connection_username, n.status AS connection_status
     FROM calendar_events e JOIN calendars c ON c.id = e.calendar_id JOIN connections n ON n.id = c.connection_id
     WHERE ${where.join(' AND ')}`,
    ...params,
  );
  const out: Row[] = [];
  for (const r of rows) {
    const me = String(r.connection_username ?? '').trim().toLowerCase();
    const facts = eventLockFacts(r, r.connection_username);
    if (!r.recurring) {
      const v = occView(r, null, false, me);
      const hit = v.end_at > v.start_at ? v.start_at < q.to && v.end_at > q.from : v.start_at >= q.from && v.start_at < q.to;
      if (hit) out.push(withLock(v, r, facts));
      continue;
    }
    const exp = expandEvents(parseIcs(r.raw), q.from, q.to);
    for (const o of exp.occurrences) out.push(withLock(occView(r, o, exp.incomplete || Boolean(r.recurrence_incomplete), me), r, facts));
  }
  const agent = agentWrites(db, new Set(rows.map((r) => String(r.id))));
  return out
    .map((o): Row => ({ ...o, agent: agent.get(o.event_id) ?? null }))
    .filter((o) => q.includeCancelled || o.status !== 'cancelled')
    .sort((a, b) => a.start_at - b.start_at || Number(b.all_day) - Number(a.all_day) || String(a.title).localeCompare(String(b.title)) || String(a.occurrence_id).localeCompare(String(b.occurrence_id)));
}

/**
 * 에이전트가 만들거나 고친 일정의 기록(agent-calendar.ts가 남긴다): 일정 ID → { created, updated }(각각 마지막 것).
 * 일정 화면의 자세히에 "에이전트가 만듦 / 고침"과 그 대화로 가는 링크로 보인다.
 */
function agentWrites(db: Db, ids: Set<string>): Map<string, Row> {
  const out = new Map<string, Row>();
  if (!ids.size) return out;
  // 보이는 일정의 기록만 읽는다(calendar_agent_writes_event 색인). 모든 기록을 훑지 않는다.
  const rows = db.all(
    `SELECT w.event_id, w.op, w.session_id, w.actor, w.done_at, s.title AS session_title FROM calendar_agent_writes w LEFT JOIN sessions s ON s.id = w.session_id
     WHERE w.event_id IN (SELECT value FROM json_each(?)) AND w.status = 'done' AND w.op IN ('create', 'update') ORDER BY w.done_at`,
    JSON.stringify([...ids]),
  );
  for (const r of rows) {
    const cur = out.get(r.event_id) ?? { created: null, updated: null };
    cur[r.op === 'create' ? 'created' : 'updated'] = { session_id: r.session_id, session_title: r.session_title ?? null, actor: r.actor, at: r.done_at };
    out.set(r.event_id, cur);
  }
  return out;
}

/**
 * 조회 기간을 글에서 읽는다(사용자의 지역 시간 기준). 날짜만 준 끝(to)은 그날을 포함한다.
 * 기본: 오늘 0시부터 7일.
 */
export function parseRange(fromText?: string | null, toText?: string | null, at = now()): { from: number; to: number } {
  const local = (d: { date: string; time: string | null }) => {
    const [y, m, dd] = d.date.split('-').map(Number);
    const [hh, mi] = (d.time ?? '00:00').split(':').map(Number);
    return new Date(y!, m! - 1, dd!, hh!, mi!).getTime();
  };
  const read = (text: string, what: string) => {
    try {
      return parseDue(text, at);
    } catch {
      throw new IrisError('bad_range', `${what} 날짜를 알아볼 수 없습니다: ${text}. "2026-12-03" 또는 "2026-12-03 14:30"(또는 "오늘" · "내일" 뒤에 시각) 꼴로 적으세요.`);
    }
  };
  const f = read(fromText || 'today', '시작');
  if (!f) throw new IrisError('bad_range', '시작 날짜를 알아볼 수 없습니다.');
  const from = local(f);
  let to: number;
  if (toText) {
    const t = read(toText, '끝');
    if (!t) throw new IrisError('bad_range', '끝 날짜를 알아볼 수 없습니다.');
    if (t.time) to = local(t);
    else {
      const [y, m, d] = t.date.split('-').map(Number);
      to = new Date(y!, m! - 1, d! + 1).getTime();
    }
  } else {
    const s = new Date(from);
    to = new Date(s.getFullYear(), s.getMonth(), s.getDate() + 7, s.getHours(), s.getMinutes()).getTime();
  }
  if (to <= from) throw new IrisError('bad_range', '끝이 시작보다 뒤여야 합니다.');
  return { from, to };
}

/** 실패 종류별로 사람이 다음에 할 일(로그인 직후 첫 동기화의 결과에도 쓴다 — signin-sync.ts). */
export { nextStep as calendarNextStep };
