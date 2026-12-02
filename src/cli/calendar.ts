// iris calendar: 연결 계정들의 캘린더(공통 일정 모델) — 목록 · 켜고 끔 · 동기화 · 일정 보기.
// 지금 동기화되는 계정은 미리 설정이 fake인 가짜 계정뿐이다(CalDAV는 다음 단계). 숨은 명령 `fake-seed <계정>`이 가짜 계정에 예시 일정을 채운다.
import type { Db, Row } from '../core/db.ts';
import { IrisError, fmtTime, now } from '../core/util.ts';
import { defaultSecretStore, type SecretStore } from '../connect/secrets.ts';
import { getConnection } from '../connect/accounts.ts';
import { listCalendars, listOccurrences, parseRange, setCalendarVisible, syncNow, type SyncResult } from '../connect/calendar.ts';
import { fakeServerFor, seedFakeServer } from '../connect/fake.ts';
import { addDays } from '../connect/recur.ts';
import { ERROR_KIND_KO, type CalendarErrorKind } from '../connect/adapter.ts';
import type { Cli } from './extra.ts';

const flag = (x: Cli, k: string): string | undefined => {
  const v = x.a.flags[k];
  return typeof v === 'string' ? v : Array.isArray(v) ? v.at(-1) : undefined;
};

const pad = (n: number) => String(n).padStart(2, '0');
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const hm = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const dayKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} (${WEEK[d.getDay()]})`;
};

function resultLine(x: Cli, r: SyncResult): string {
  if (r.skipped) return `${r.name}: ${x.dim(`건너뜀 — ${r.skipped}`)}`;
  if (!r.ok) return `${r.name}: ${x.c('31', `실패 — ${ERROR_KIND_KO[r.error!.kind as CalendarErrorKind] ?? r.error!.kind}`)} ${x.dim(r.error!.message)}`;
  const errs = r.calendar_errors.length ? x.c('33', ` · 캘린더 오류 ${r.calendar_errors.map((e) => `${e.calendar}: ${e.message}`).join(' / ')}`) : '';
  return `${r.name}: ${x.c('32', '동기화함')} — 캘린더 ${r.calendars}개 · 더함 ${r.added} · 고침 ${r.updated} · 지움 ${r.removed}${errs}`;
}

export async function calendarCmd(db: Db, x: Cli, store: SecretStore = defaultSecretStore()): Promise<void> {
  const [sub, ref] = x.a._.slice(1);

  if (!sub || sub === 'list' || sub === 'ls') {
    const rows = listCalendars(db, { connection: flag(x, 'account') ?? null });
    return x.out(rows, () => {
      if (!rows.length) return console.log('캘린더가 없습니다. 연결 계정을 동기화하면 생깁니다: iris calendar sync');
      x.table(
        ['계정', '캘린더', '보임', '읽기 전용', '일정', '마지막 동기화', '결과', 'ID'],
        rows.map((c) => [
          c.connection_name, c.name, c.visible ? x.c('32', '켬') : x.dim('끔'), c.read_only ? '예' : '', String(c.event_count),
          c.last_sync_at ? fmtTime(c.last_sync_at) : x.dim('-'), c.last_sync_result === 'ok' ? '정상' : c.last_sync_result ? x.c('33', x.clip(c.last_sync_result, 40)) : x.dim('-'), x.dim(c.id),
        ]),
      );
      const accounts = new Map(rows.map((c) => [c.connection_id, c]));
      for (const c of accounts.values()) {
        if (c.connection_status === 'login_required') console.log(x.c('33', `${c.connection_name}: 로그인 필요 — iris connect secret "${c.connection_name}"`));
        else if (c.account_error) console.log(x.c('33', `${c.connection_name}: 마지막 동기화 오류 — ${c.account_error}`));
      }
    });
  }

  if (sub === 'show' || sub === 'hide') {
    if (!ref) throw new IrisError('bad_args', `캘린더를 주세요: iris calendar ${sub} <캘린더 ID | 이름 | 계정/캘린더>`);
    const c = setCalendarVisible(db, ref, sub === 'show', x.actor);
    return x.out(c, () => console.log(`${c.connection_name}/${c.name}: ${c.visible ? '켬(보임)' : '끔(안 보임, 동기화도 건너뜀)'}`));
  }

  if (sub === 'sync') {
    const results = await syncNow(db, store, ref ?? flag(x, 'account') ?? null, { actor: x.actor });
    return x.out(results, () => {
      if (!results.length) return console.log('캘린더를 쓰는 켜 둔 연결 계정이 없습니다. 추가: iris connect add …');
      for (const r of results) console.log(resultLine(x, r));
    });
  }

  if (sub === 'events') {
    const { from, to } = parseRange(flag(x, 'from'), flag(x, 'to'));
    const rows = listOccurrences(db, { from, to, connection: flag(x, 'account') ?? null, calendar: flag(x, 'calendar') ?? null });
    return x.out(rows, () => {
      console.log(x.dim(`${dayKey(from)} ~ ${dayKey(to - 1)}`));
      if (!rows.length) return console.log('이 기간에 일정이 없습니다.');
      let last = '';
      for (const o of rows) {
        const key = dayKey(Math.max(o.start_at, from));
        if (key !== last) {
          console.log(`\n${x.bold(key)}`);
          last = key;
        }
        const lastDay = o.all_day && o.end ? addDays(o.end, -1) : null;
        const when = o.all_day ? `종일${lastDay && lastDay !== o.start ? x.dim(` ~${lastDay}`) : ''}`.padEnd(11) : `${hm(o.start_at)}–${hm(o.end_at)}`;
        const marks = [o.status === 'tentative' ? '미정' : '', o.recurring ? '반복' : '', o.recurrence_incomplete ? x.c('33', '되풀이 규칙을 다 풀지 못함') : ''].filter(Boolean).join(' · ');
        console.log(`  ${when}  ${o.title || x.dim('(제목 없음)')}${o.location ? x.dim(` · ${o.location}`) : ''}  ${x.dim(`[${o.connection_name}/${o.calendar_name}]`)}${marks ? ` ${x.dim(marks)}` : ''}`);
      }
    });
  }

  // 숨은 명령: 가짜 계정에 예시 일정을 채운다(테스트 · 화면 확인용).
  if (sub === 'fake-seed') {
    if (!ref) throw new IrisError('bad_args', 'iris calendar fake-seed <가짜 계정>');
    const c = getConnection(db, store, ref);
    if (c.preset !== 'fake') throw new IrisError('bad_args', `가짜(fake) 계정에만 쓸 수 있습니다: ${c.name}`);
    const s = fakeServerFor(db.home, c.id);
    seedFakeServer(s, now());
    const n = [...s.calendars.values()].reduce((a, k) => a + k.events.size, 0);
    const out: Row = { connection_id: c.id, calendars: s.calendars.size, events: n };
    return x.out(out, () => console.log(`가짜 계정 ${c.name}에 예시 일정을 채웠습니다: 캘린더 ${out.calendars}개 · 일정 ${n}개. 가져오려면: iris calendar sync "${c.name}"`));
  }

  throw new IrisError('bad_args', `모르는 명령: calendar ${sub}`);
}
