// 캘린더 어댑터 규격: 공급자(CalDAV 서버 · 가짜 서버 …)마다 이것을 구현한다. 동기화(calendar.ts)는 이 규격만 본다.
// 구현: 가짜(fake.ts), CalDAV(caldav.ts — tsdav).
//
// 식별자: 캘린더와 일정은 서버 쪽 주소(href)로 가린다. 일정의 판 표식(etag)이 어긋나면 쓰기가 "서버에서 먼저 바뀜"으로 실패한다.
// 오류는 CalendarError의 종류(kind)로 가른다. 오류 글에 비밀값을 넣지 않는다.
import type { Row } from '../core/db.ts';
import type { SecretStore } from './secrets.ts';

export type CalendarErrorKind = 'auth' | 'transient' | 'rejected' | 'other';
export const ERROR_KIND_KO: Record<CalendarErrorKind, string> = {
  auth: '로그인 실패(비밀값이 틀렸거나 만료됨)',
  transient: '일시적 오류(네트워크 · 서버 바쁨)',
  rejected: '서버가 거절함(권한 · 판 어긋남)',
  other: '그 밖의 오류',
};

export class CalendarError extends Error {
  kind: CalendarErrorKind;
  /** 판 표식(etag)이 어긋나 거절됐는지 — "서버에서 먼저 바뀜". */
  conflict: boolean;
  constructor(kind: CalendarErrorKind, message: string, opts: { conflict?: boolean } = {}) {
    super(message);
    this.kind = kind;
    this.conflict = opts.conflict ?? false;
  }
}

/** 어떤 오류든 CalendarError로. 모르는 것은 "그 밖". 네트워크 오류 코드는 일시적으로 본다. */
export function toCalendarError(e: unknown): CalendarError {
  if (e instanceof CalendarError) return e;
  const code = (e as NodeJS.ErrnoException)?.code ?? '';
  if (['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'].includes(code)) return new CalendarError('transient', `네트워크 오류(${code})`);
  return new CalendarError('other', (e as Error)?.message ?? String(e));
}

export interface RemoteCalendar {
  /** 서버 쪽 주소(캘린더마다 다르고 바뀌지 않는다). */
  href: string;
  name: string;
  color?: string | null;
  /** 공유받은 읽기 전용 캘린더 등. */
  readOnly?: boolean;
}

export interface RemoteEvent {
  /** 서버 쪽 주소. */
  href: string;
  /** 판 표식. 내용이 바뀌면 달라진다. */
  etag: string;
  /** iCalendar 글 그대로. */
  ics: string;
}

export interface ChangeSet {
  /** true면 events가 그 캘린더의 전체다(없는 것은 지운다). false면 표식 뒤의 변경분이다. */
  full: boolean;
  events: RemoteEvent[];
  /** 표식 뒤에 지워진 일정의 주소(full이면 비어 있다). */
  deleted: string[];
  /** 다음 증분에 넘길 표식. */
  syncToken: string | null;
}

export interface CalendarAdapter {
  /** 이 계정에서 보이는 캘린더(공유받은 것 포함). */
  listCalendars(): Promise<RemoteCalendar[]>;
  /**
   * 한 캘린더의 변경분. 표식이 없거나 서버가 표식을 받지 않으면 전체(full)를 준다.
   * known(선택): 이미 가진 일정의 주소 → 판 표식. 주면 어댑터는 판 표식이 같은 일정을 다시 받지 않고,
   * 전체를 다시 견줄 때도 full 대신 "바뀐 것 + 지워진 것"으로 줄 수 있다(CalDAV의 판 표식 견주기).
   */
  fetchChanges(calendarHref: string, syncToken: string | null, known?: ReadonlyMap<string, string>): Promise<ChangeSet>;
  createEvent(calendarHref: string, ics: string): Promise<{ href: string; etag: string }>;
  /** etag가 서버의 판과 다르면 CalendarError('rejected', …, { conflict: true }). */
  updateEvent(href: string, ics: string, etag: string): Promise<{ etag: string }>;
  deleteEvent(href: string, etag: string): Promise<void>;
}

export interface AdapterContext {
  /** connections 표의 행(비밀값은 없다). */
  connection: Row;
  /** 보관소(키체인)에서 읽은 비밀값. 없으면 null. 어댑터는 이 값을 오류 글 · 로그에 넣지 않는다. OAuth 계정이면 갱신 토큰이다. */
  secret: string | null;
  /** 보관소. OAuth 계정의 접근 토큰을 갱신할 때 쓴다(oauth.ts). */
  store?: SecretStore;
}

export interface AdapterFactory {
  /** 이 계정에 쓸 어댑터가 있는지(없으면 주기 동기화에서 건너뛴다). */
  supports(connection: Row): boolean;
  create(ctx: AdapterContext): CalendarAdapter;
}
