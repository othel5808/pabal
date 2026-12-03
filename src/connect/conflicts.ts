// 일정 충돌 · 임박 알림(11단계): 켜 둔 캘린더들에서 앞으로 7일 안에 서로 겹치는 일정을 찾는다.
//
// - 겹침: 두 회차의 [시작, 끝)이 겹친다(a.시작 < b.끝 그리고 b.시작 < a.끝). 경계가 맞닿은 것(앞의 끝 = 뒤의 시작)은 충돌이 아니다.
//   시각은 UTC로 비교한다(시간대가 달라도 같은 순간이면 겹친다). 되풀이 일정은 회차로 풀어 회차마다 따진다.
// - 빼는 것: 종일 일정 · 취소된 일정 · 내가 거절한 일정(참석자 중 그 계정의 아이디가 PARTSTAT=DECLINED) · 같은 일정(같은 UID · 같은 시작 — 두 캘린더에 함께 보이는 초대).
// - 알림: 동기화(calendar.ts syncConnection)가 끝나면 checkConflicts가 돈다. 새로 생긴 충돌만 확인함 알림(답 없음) 하나로 묶어 알리고,
//   같은 충돌(같은 두 회차)은 되풀이해 알리지 않는다. 풀리면 calendar_conflicts.resolved_at을 적고, 그 알림의 충돌이 모두 풀리면 알림을 닫는다.
// - 표시: 일정 화면(/api/calendar-events)의 회차마다 겹치는 회차 목록(conflicts)을 그때그때 계산해 붙인다(annotateConflicts) — 풀리면 바로 사라진다.
// - 설정 calendar_conflicts를 끄면 알림도 표시도 하지 않는다.
import type { Db, Row } from '../core/db.ts';
import { now } from '../core/util.ts';
import { emit } from '../core/events.ts';
import { addInbox } from '../core/tasks.ts';
import { getSettings } from '../core/settings.ts';
import { listOccurrences } from './calendar.ts';
import { NOTICE_OPTIONS } from './brief.ts';

const DAY = 86_400_000;
/** 충돌을 찾는 기간(지금부터). */
export const CONFLICT_DAYS = 7;

/** 연결 계정 ID → 그 계정의 아이디(소문자). "내가 거절한 일정"을 가리는 데 쓴다. */
export function myAddresses(db: Db): Map<string, string> {
  return new Map(db.all('SELECT id, username FROM connections').map((c) => [String(c.id), String(c.username ?? '').trim().toLowerCase()] as const));
}

function declinedByMe(o: Row, me: string | undefined): boolean {
  if (!me) return false;
  const list = Array.isArray(o.attendees) ? o.attendees : [];
  return list.some((a: Row) => String(a?.email ?? '').trim().toLowerCase() === me && String(a?.status ?? '').toLowerCase() === 'declined');
}

/** 충돌을 따지는 회차인가: 시각이 있고(종일 아님) · 취소되지 않았고 · 내가 거절하지 않은 것. */
export function countsForConflict(o: Row, me: Map<string, string>): boolean {
  return !o.all_day && o.status !== 'cancelled' && Number.isFinite(o.start_at) && Number.isFinite(o.end_at) && !declinedByMe(o, me.get(String(o.connection_id)));
}

/** 회차 목록에서 서로 겹치는 짝을 찾는다(시작 순으로 훑는다). */
export function conflictPairs(occs: Row[], me: Map<string, string>): { a: Row; b: Row }[] {
  const xs = occs.filter((o) => countsForConflict(o, me)).sort((a, b) => a.start_at - b.start_at || a.end_at - b.end_at || String(a.occurrence_id).localeCompare(String(b.occurrence_id)));
  const out: { a: Row; b: Row }[] = [];
  for (let i = 0; i < xs.length; i++) {
    const a = xs[i]!;
    for (let j = i + 1; j < xs.length; j++) {
      const b = xs[j]!;
      if (b.start_at >= a.end_at) break;
      if (!(a.start_at < b.end_at && b.start_at < a.end_at)) continue;
      if (a.event_id === b.event_id && a.occurrence_id === b.occurrence_id) continue;
      if (a.uid && a.uid === b.uid && a.start_at === b.start_at) continue;
      out.push({ a, b });
    }
  }
  return out;
}

/** 같은 일정의 사본(여러 계정 · 캘린더에 함께 보이는 초대)을 하나로 보는 표식: UID + 시작. UID가 없으면 회차 자체. */
const sameEvent = (o: Row) => (o.uid ? `${o.uid}@${o.start_at}` : `occ:${o.occurrence_id}`);
const pairSig = (a: Row, b: Row) => [sameEvent(a), sameEvent(b)].sort().join('|');

const keyOf = (a: Row, b: Row) => [String(a.occurrence_id), String(b.occurrence_id)].sort().join('|');
const pad = (n: number) => String(n).padStart(2, '0');
const when = (ms: number) => { const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const label = (o: Row) => `${o.title || '(제목 없음)'} (${when(o.start_at)}–${pad(new Date(o.end_at).getHours())}:${pad(new Date(o.end_at).getMinutes())}, ${o.connection_name}/${o.calendar_name})`;

/**
 * 지금부터 7일 안의 충돌을 맞춘다: 새 충돌은 적고 확인함 알림 하나로 묶어 알린다. 없어진 충돌은 풀린 것으로 적고, 그 알림의 충돌이 다 풀리면 알림을 닫는다.
 * 돌려주는 값: 새로 알린 수 · 풀린 수 · 지금 열린 수.
 */
export function checkConflicts(db: Db, at = now()): { added: number; resolved: number; open: number; inbox_id: string | null } {
  if (!getSettings(db).calendar_conflicts) return { added: 0, resolved: 0, open: 0, inbox_id: null };
  const occs = listOccurrences(db, { from: at, to: at + CONFLICT_DAYS * DAY }).filter((o) => o.end_at > at);
  const pairs = conflictPairs(occs, myAddresses(db));
  return db.tx(() => {
    const fresh: { key: string; a: Row; b: Row }[] = [];
    const seen = new Set<string>();
    const sigs = new Set<string>();
    for (const { a, b } of pairs) {
      const key = keyOf(a, b);
      // 같은 일정의 사본과의 겹침은 한 번만 센다(같은 초대가 두 계정에 보일 때 두 번 알리지 않게).
      if (seen.has(key) || sigs.has(pairSig(a, b))) continue;
      seen.add(key);
      sigs.add(pairSig(a, b));
      const start = Math.max(a.start_at, b.start_at);
      const end = Math.min(a.end_at, b.end_at);
      const cur = db.get('SELECT * FROM calendar_conflicts WHERE key = ?', key);
      if (!cur) {
        db.run('INSERT INTO calendar_conflicts (key, a_occurrence, b_occurrence, a_title, b_title, start_at, end_at, first_seen_at, last_seen_at, notified_at) VALUES (?,?,?,?,?,?,?,?,?,?)', key, a.occurrence_id, b.occurrence_id, a.title ?? '', b.title ?? '', start, end, at, at, at);
        fresh.push({ key, a, b });
      } else if (cur.resolved_at) {
        // 풀렸다가 다시 생긴 충돌은 새 충돌이다.
        db.run('UPDATE calendar_conflicts SET a_title = ?, b_title = ?, start_at = ?, end_at = ?, last_seen_at = ?, notified_at = ?, resolved_at = NULL, inbox_id = NULL WHERE key = ?', a.title ?? '', b.title ?? '', start, end, at, at, key);
        fresh.push({ key, a, b });
      } else {
        db.run('UPDATE calendar_conflicts SET a_title = ?, b_title = ?, start_at = ?, end_at = ?, last_seen_at = ? WHERE key = ?', a.title ?? '', b.title ?? '', start, end, at, key);
      }
    }
    // 없어진 충돌(옮김 · 지움 · 취소 · 거절 · 지나감)은 풀린 것으로.
    const gone = db.all('SELECT key, inbox_id FROM calendar_conflicts WHERE resolved_at IS NULL').filter((r) => !seen.has(r.key));
    for (const r of gone) db.run('UPDATE calendar_conflicts SET resolved_at = ? WHERE key = ?', at, r.key);
    for (const ib of new Set(gone.map((r) => r.inbox_id).filter(Boolean))) {
      if (db.get('SELECT 1 FROM calendar_conflicts WHERE inbox_id = ? AND resolved_at IS NULL', ib)) continue;
      db.run("UPDATE inbox SET status = 'resolved', resolution = 'recovered', resolved_by = 'engine', resolved_at = ?, outcome = '겹침이 모두 풀려 알림을 닫음' WHERE id = ? AND status = 'pending'", at, ib);
    }
    if (gone.length) emit(db, { type: 'calendar.conflict_resolved', actor: 'engine', message: `일정 겹침 ${gone.length}건이 풀림`, data: { keys: gone.map((r) => r.key) } });
    let inboxId: string | null = null;
    if (fresh.length) {
      fresh.sort((x, y) => Math.max(x.a.start_at, x.b.start_at) - Math.max(y.a.start_at, y.b.start_at));
      const first = fresh[0]!;
      const title = fresh.length === 1 ? `일정 겹침: ${first.a.title || '(제목 없음)'} · ${first.b.title || '(제목 없음)'} (${when(Math.max(first.a.start_at, first.b.start_at))})` : `일정 겹침 ${fresh.length}건 — 가장 가까운 것 ${when(Math.max(first.a.start_at, first.b.start_at))}`;
      const body = [`앞으로 ${CONFLICT_DAYS}일 안에 서로 겹치는 일정이 새로 생겼습니다(종일 · 취소 · 내가 거절한 일정은 뺐습니다).`, ...fresh.map((f) => `- ${label(f.a)} × ${label(f.b)}`), '', '일정 화면에서 겹치는 일정에 표시가 붙습니다. 한쪽을 옮기거나 지우면 다음 동기화 때 풀린 것으로 보고, 모두 풀리면 이 알림도 닫힙니다.'].join('\n');
      inboxId = addInbox(db, { kind: 'calendar_conflict', title, body, options: NOTICE_OPTIONS }, 'engine');
      for (const f of fresh) db.run('UPDATE calendar_conflicts SET inbox_id = ? WHERE key = ?', inboxId, f.key);
      emit(db, { type: 'calendar.conflict', actor: 'engine', message: `일정 겹침 ${fresh.length}건 새로 생김`, data: { keys: fresh.map((f) => f.key), inbox_id: inboxId } });
    }
    const open = db.get<{ n: number }>('SELECT count(*) AS n FROM calendar_conflicts WHERE resolved_at IS NULL')!.n;
    return { added: fresh.length, resolved: gone.length, open, inbox_id: inboxId };
  });
}

/** 일정 화면에 붙일 표시: 회차마다 겹치는 회차(제목 · 때 · 계정/캘린더). 설정을 끄면 모두 빈 목록. */
export function annotateConflicts(db: Db, occs: Row[]): Row[] {
  if (!getSettings(db).calendar_conflicts) return occs.map((o) => ({ ...o, conflicts: [] }));
  const map = new Map<string, Row[]>();
  const brief = (o: Row) => ({ occurrence_id: o.occurrence_id, title: o.title, start_at: o.start_at, end_at: o.end_at, connection_name: o.connection_name, calendar_name: o.calendar_name });
  const add = (o: Row, other: Row) => {
    const list = map.get(o.occurrence_id) ?? [];
    // 같은 일정의 사본은 한 번만 보인다.
    if (!list.some((x) => x.sig === sameEvent(other))) list.push({ ...brief(other), sig: sameEvent(other) });
    map.set(o.occurrence_id, list);
  };
  for (const { a, b } of conflictPairs(occs, myAddresses(db))) {
    add(a, b);
    add(b, a);
  }
  return occs.map((o) => ({ ...o, conflicts: (map.get(o.occurrence_id) ?? []).map(({ sig: _sig, ...c }) => c) }));
}
