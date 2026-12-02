// iris calendar: 연결 계정들의 캘린더(공통 일정 모델) — 목록 · 켜고 끔 · 동기화 · 일정 보기.
// 동기화되는 계정: CalDAV(앱 비밀번호) 계정과 미리 설정이 fake인 가짜 계정. 숨은 명령 `fake-seed <계정>`이 가짜 계정에 예시 일정을 채운다.
import type { Db, Row } from '../core/db.ts';
import { IrisError, fmtTime, now } from '../core/util.ts';
import { defaultSecretStore, type SecretStore } from '../connect/secrets.ts';
import { getConnection } from '../connect/accounts.ts';
import { listCalendars, listOccurrences, parseRange, resolveCalendar, setCalendarVisible, syncNow, type SyncResult } from '../connect/calendar.ts';
import { getSettings, updateSettings } from '../core/settings.ts';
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

  if (sub === 'default') {
    if (ref) {
      const id = ref === 'none' ? null : resolveCalendar(db, ref).id;
      updateSettings(db, { calendar_default: id }, x.actor);
    }
    const id = getSettings(db).calendar_default;
    const c = id ? listCalendars(db).find((k) => k.id === id) ?? null : null;
    const out: Row = { calendar_default: id, calendar: c ? { id: c.id, name: c.name, connection_name: c.connection_name } : null };
    return x.out(out, () => console.log(c ? `기본 캘린더: ${c.connection_name}/${c.name} ${x.dim(c.id)}` : id ? x.c('33', `기본 캘린더(${id})가 없어졌습니다. 다시 정하세요: iris calendar default <캘린더>`) : '기본 캘린더를 정하지 않았습니다. 에이전트가 캘린더를 고르지 않으면 사용자에게 묻습니다(지켜보지 않는 실행이면 만들지 않습니다).'));
  }

  if (sub === 'agent-writes') {
    const rows = db.all(`SELECT w.*, s.title AS session_title FROM calendar_agent_writes w LEFT JOIN sessions s ON s.id = w.session_id ${x.a.flags.all ? '' : "WHERE w.created_at > ?"} ORDER BY w.created_at DESC LIMIT 200`, ...(x.a.flags.all ? [] : [now() - 30 * 86_400_000]));
    const ST: Row = { pending: '승인 대기', approved: '승인됨(실행 전)', running: '실행 중', done: '함', rejected: '거절됨', failed: '실패', conflict: '그 사이 바뀜', cancelled: '거둠', unknown: '결과 모름' };
    const OP: Row = { create: '만들기', update: '고치기', delete: '지우기' };
    return x.out(rows.map((r) => ({ id: r.id, op: r.op, status: r.status, decision: r.decision, actor: r.actor, session_id: r.session_id, session_title: r.session_title, title: r.title, connection_id: r.connection_id, calendar_id: r.calendar_id, event_id: r.event_id, error: r.error, created_at: r.created_at, done_at: r.done_at })), () => {
      if (!rows.length) return console.log('에이전트가 한 일정 쓰기가 없습니다(최근 30일. 모두: --all).');
      x.table(['때', '누가', '대화', '무엇', '일정', '승인', '결과'], rows.map((r) => [fmtTime(r.created_at), r.actor, x.clip(r.session_title ?? r.session_id ?? '-', 24), OP[r.op] ?? r.op, x.clip(r.title ?? '', 30), r.decision === 'auto' ? '없이' : '확인함', r.status === 'done' ? x.c('32', ST.done) : x.c('33', `${ST[r.status] ?? r.status}${r.error ? ` — ${x.clip(r.error, 40)}` : ''}`)]));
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
