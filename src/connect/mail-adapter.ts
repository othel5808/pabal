// 메일 어댑터 규격: 캘린더 어댑터(adapter.ts)와 같은 결로 정한다. 동기화(mail.ts)는 이 규격만 본다.
// 구현: IMAP(imap.ts — imapflow). 가짜 서버(fake-imap.ts)는 어댑터가 아니라 IMAP 연결 자리에 끼워 IMAP 어댑터의 로직을 그대로 돌린다.
//
// 식별자: 메일함은 서버 쪽 경로(path), 메일은 (메일함, UID). UID는 메일함의 판(UIDVALIDITY)이 같을 때만 뜻이 있다 —
// 판이 바뀌면 가진 사본을 버리고 처음부터 받는다(reset).
// 읽기만 한다: 메일함은 읽기 전용(EXAMINE)으로 열고, 본문은 PEEK로 받아 서버의 "읽음" 표시도 바꾸지 않는다.
// 오류는 캘린더와 같은 네 종류(CalendarError의 kind: auth · transient · rejected · other)로 가른다. 오류 글에 비밀값을 넣지 않는다.
import type { Row } from '../core/db.ts';
import type { SecretStore } from './secrets.ts';
import { CalendarError, type CalendarErrorKind } from './adapter.ts';
import type { MimeNode } from './mime.ts';

export interface RemoteMailbox {
  /** 서버 쪽 경로(예: INBOX, "Sent Messages"). */
  path: string;
  name: string;
  /** 특수 용도(\Inbox · \Sent · \Drafts · \Trash · \Junk · \Archive · \All …). */
  specialUse: string | null;
  delimiter: string | null;
}

/** 한 메일함의 동기화 표식. */
export interface FolderMark {
  uidValidity: string;
  /** 다음 메일이 받을 UID(이보다 작은 것까지 보았다). */
  uidNext: number;
  /** CONDSTORE 표식(없는 서버면 null — 그때는 표시를 통째로 견준다). */
  highestModseq: string | null;
  /** 사본으로 가진 가장 오래된 UID(이보다 작은 것은 "더 오래된 것"으로 요청할 때 받는다). */
  oldestUid: number;
}

/** 서버에서 받은 메일 하나: 머리말 원문 · 구조 · (받았으면) 본문 부분들. */
export interface RemoteMessage {
  uid: number;
  flags: string[];
  /** 서버가 아는 크기(바이트). */
  size: number;
  /** 서버가 받은 때(UTC ms). */
  internalDate: number | null;
  /** 머리말 원문. */
  header: Buffer;
  root: MimeNode;
  /** 받은 본문 부분: 부분 번호 → 몸통(전송 인코딩 그대로, decoded에 든 것은 이미 풀린 것). */
  parts: Map<string, Buffer>;
  decoded: Set<string>;
  /** 본문(글 · HTML 부분)을 받았는지. false면 머리말 · 구조만(오래된 것, 요청할 때 받는다). */
  bodies: boolean;
  /** 본문이 한도(maxTextBytes)에서 잘렸는지. */
  truncated: boolean;
}

export interface MailChangeSet {
  /** true면 가진 사본을 버리고 added로 새로 채운다(처음이거나 메일함의 판이 바뀜). */
  reset: boolean;
  mark: FolderMark;
  added: RemoteMessage[];
  /** 가진 메일 중 표시가 바뀐 것(CONDSTORE가 없으면 가진 것 전부의 지금 표시). */
  flags: { uid: number; flags: string[] }[];
  /** 가진 메일 중 서버에서 사라진 UID. */
  vanished: number[];
  /** 사본보다 오래된 메일이 서버에 더 있는지. */
  hasOlder: boolean;
}

/** 처음 받을 범위와 본문 한도(설정 mail_recent_days · mail_recent_count). */
export interface FetchPolicy {
  /** 이때(UTC ms) 뒤에 받은 메일만 처음에 받는다. */
  sinceMs: number;
  /** 처음에 받을 최대 개수(가장 최근 것부터). */
  maxCount: number;
  /** 글 · HTML 부분 하나에서 받을 최대 바이트. */
  maxTextBytes: number;
}

export interface MailAdapter {
  listMailboxes(): Promise<RemoteMailbox[]>;
  /** 한 메일함의 변경분. mark가 없거나 판이 바뀌면 처음부터(reset). knownUids: 사본으로 가진 UID. */
  fetchChanges(path: string, mark: FolderMark | null, knownUids: readonly number[], policy: FetchPolicy): Promise<MailChangeSet>;
  /** 사본보다 오래된 메일 count통(머리말 · 구조만, 본문 없이). */
  fetchOlder(path: string, mark: FolderMark, count: number): Promise<{ added: RemoteMessage[]; oldestUid: number; hasOlder: boolean }>;
  /** 메일 하나의 본문(글 · HTML 부분). 서버에 없으면 null. 판이 다르면 거절. */
  fetchBody(path: string, uidValidity: string, uid: number, maxTextBytes?: number): Promise<RemoteMessage | null>;
  /** 첨부 하나의 내용(전송 인코딩을 푼 바이트). maxBytes를 넘으면 거절(받지 않는다). 없으면 null. */
  fetchPart(path: string, uidValidity: string, uid: number, part: string, maxBytes: number): Promise<Buffer | null>;
  /** 연결을 닫는다(로그아웃). 실패해도 던지지 않는다. */
  close(): Promise<void>;
}

export interface MailAdapterContext {
  /** connections 표의 행(비밀값은 없다). */
  connection: Row;
  /** 보관소(키체인)에서 읽은 비밀값. 없으면 null. OAuth 계정이면 갱신 토큰이다. */
  secret: string | null;
  /** 보관소. OAuth 계정의 접근 토큰을 갱신할 때 쓴다(oauth.ts). */
  store?: SecretStore;
}

export interface MailAdapterFactory {
  /** 이 계정에 쓸 메일 어댑터가 있는지(없으면 주기 동기화에서 건너뛴다). */
  supports(connection: Row): boolean;
  create(ctx: MailAdapterContext): MailAdapter;
}

const NETWORK = ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'EHOSTUNREACH', 'ENETUNREACH', 'ECONNABORTED'];
const IMAP_TRANSIENT = ['NoConnection', 'EConnectionClosed', 'ClosedAfterConnectText', 'ClosedAfterConnectTLS', 'CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT', 'ETIMEOUT', 'LockTimeout', 'ETHROTTLE'];
const TRANSIENT_RESP = ['UNAVAILABLE', 'INUSE', 'LIMIT', 'SERVERBUG', 'OVERQUOTA'];
const REJECTED_RESP = ['NONEXISTENT', 'NOPERM', 'AUTHORIZATIONFAILED', 'CANNOT', 'CLIENTBUG', 'CONTACTADMIN'];

const shortText = (e: unknown): string => String((e as Error)?.message ?? e).replace(/\s+/g, ' ').slice(0, 200);

/**
 * imapflow · 소켓 오류 → 네 종류.
 * 로그인 실패(authenticationFailed · AUTHENTICATIONFAILED) → auth, 네트워크 · 시간 초과 · 서버 바쁨 → transient,
 * 메일함 없음 · 권한 없음 → rejected, 그 밖(TLS 실패 · 응답을 읽지 못함 …) → other.
 */
export function classifyImapError(e: unknown): CalendarError {
  if (e instanceof CalendarError) return e;
  const x = (e ?? {}) as { code?: string; serverResponseCode?: string; authenticationFailed?: boolean; tlsFailed?: boolean; responseText?: string };
  const resp = String(x.serverResponseCode ?? '').toUpperCase();
  if (x.authenticationFailed || resp === 'AUTHENTICATIONFAILED' || resp === 'EXPIRED' || resp === 'PRIVACYREQUIRED') {
    return new CalendarError('auth', `메일 서버가 로그인을 받지 않았습니다${resp ? `(${resp})` : ''}. 아이디 · 앱 비밀번호를 확인하세요.`);
  }
  if (x.tlsFailed) return new CalendarError('other', `암호화 연결(TLS)을 맺지 못했습니다: ${shortText(e)}`);
  if (NETWORK.includes(String(x.code)) || IMAP_TRANSIENT.includes(String(x.code)) || TRANSIENT_RESP.includes(resp)) {
    return new CalendarError('transient', `일시적 오류(${x.code ?? resp}): ${shortText(e)}`);
  }
  if (REJECTED_RESP.includes(resp)) return new CalendarError('rejected', `서버가 거절함(${resp}): ${shortText(e)}`);
  return new CalendarError('other', shortText(e));
}

export type { CalendarErrorKind as MailErrorKind };
