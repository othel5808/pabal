// 로그인 직후 첫 동기화(login-01): 로그인을 저장한 뒤 그 프로세스에서 이어서 캘린더(켰으면) · 메일(켰으면)을 동기화하고 결과를 돌려준다.
// oauth.ts는 이 모듈을 직접 가져오지 않는다(calendar.ts · mail.ts가 oauth.ts를 가져오므로 가져오기가 돈다) — 서버 · CLI가 시작할 때
// setSigninRuntime({ afterLogin: firstSyncAfterLogin })으로 끼운다.
// 동기화의 실패는 기존 처리(로그인 필요 · 확인함 · 일시적 오류의 대기)를 그대로 탄다. 계정은 지우지 않는다(계획 6절 2).
// 결과의 오류는 기존의 종류 · 쉬운 글(비밀값을 지운 것) · 다음에 할 일만 싣는다.
import { ERROR_KIND_KO, type CalendarErrorKind } from './adapter.ts';
import { calendarNextStep, connRow, listCalendars, syncConnection } from './calendar.ts';
import { mailNextStep, syncMail } from './mail.ts';
import type { LoginCheck, LoginCheckError, SigninRuntime } from './oauth.ts';

const KINDS: readonly CalendarErrorKind[] = ['auth', 'transient', 'rejected', 'other'];

function errorOf(e: { kind: string; message: string }, next: (k: CalendarErrorKind) => string): LoginCheckError {
  const kind: CalendarErrorKind = KINDS.includes(e.kind as CalendarErrorKind) ? (e.kind as CalendarErrorKind) : 'other';
  return { kind, kind_ko: ERROR_KIND_KO[kind], message: e.message, next: next(kind) };
}

/** 실행 고리(oauth.ts SigninRuntime.afterLogin): 켠 기능만 차례로 동기화한다. */
export const firstSyncAfterLogin: SigninRuntime['afterLogin'] = async ({ db, store, connectionId, features, actor }) => {
  const out: LoginCheck = {};
  if (features.calendar) {
    const r = await syncConnection(db, store, connectionId, { actor });
    const conn = connRow(db, connectionId);
    out.calendar = r.ok
      ? { ok: true, calendars: listCalendars(db, { connection: connectionId }).filter((c) => c.visible).map((c) => ({ name: String(c.name ?? ''), read_only: Boolean(c.read_only) })) }
      : { ok: false, calendars: [], ...(r.skipped ? { skipped: r.skipped } : {}), ...(r.error ? { error: errorOf(r.error, (k) => calendarNextStep(k, conn)) } : {}) };
  }
  if (features.mail) {
    const r = await syncMail(db, store, connectionId, { actor });
    const conn = connRow(db, connectionId);
    out.mail = r.ok
      ? { ok: true, added: r.added }
      : { ok: false, added: r.added, ...(r.skipped ? { skipped: r.skipped } : {}), ...(r.error ? { error: errorOf(r.error, (k) => mailNextStep(k, conn)) } : {}) };
  }
  return out;
};
