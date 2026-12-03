// 메일 보내기(SMTP) — nodemailer 10의 createTransport · sendMail로 보낸다. 보내기를 정하는 일(초안 · 승인 · 두 번 막기)은 mail-drafts.ts가 한다.
//
// 연결: 계정의 SMTP 설정(호스트 · 포트 · 보안 tls | starttls | none) + 보관소의 비밀값(앱 비밀번호). none은 이 컴퓨터 안의 서버만(accounts.ts가 막는다).
// 실패는 종류로 가른다(오류 글에 비밀값이 없다):
//  - auth: 로그인 실패(EAUTH · ENOAUTH)
//  - rejected: 서버가 받는이 · 메일을 영구 거절(5xx)
//  - transient: 연결이 안 됨 · 끊김 · 시간 초과 · 잠시 거절(4xx)
//  - other: 그 밖(TLS · 설정 등)
// "보냈는지 모름"(maybeSent): 본문을 보내기 시작한 뒤(서버가 DATA에 354로 답한 뒤) 서버의 마지막 답 없이 끊기면, 서버가 받았을 수 있다.
//  nodemailer의 오류만으로는 어느 단계에서 끊겼는지 알 수 없어(모두 ECONNECTION) 서버의 답 줄을 보는 기록기(logger)를 붙여 354를 봤는지 본다.
//  기록기는 아무것도 남기지 않는다(줄을 저장하지 않는다). nodemailer는 AUTH 줄의 비밀값을 가린 뒤 넘긴다.
// OAuth 계정(5b단계 — Google): 앱 비밀번호 대신 XOAUTH2로 로그인한다. nodemailer의 auth { type: 'OAuth2', user, provisionCallback }을 쓰고,
//  접근 토큰은 oauth.ts가 준다(nodemailer가 스스로 토큰을 만들지 않는다). 서버가 토큰을 거절하면 nodemailer가 renew=true로 다시 묻고 → 한 번 갱신.
//  토큰을 받는 데서 난 오류는 nodemailer가 모두 EAUTH로 싸므로, 그 종류(auth · transient)를 따로 들고 있다가 그대로 쓴다.
// 가짜(fake) 계정: 실제로 보내지 않고 nodemailer로 원문을 만들어 가짜 메일 서버의 "보낸편지함"에 넣는다(화면 확인용).
import nodemailer from 'nodemailer';
import type { Db, Row } from '../core/db.ts';
import { fakeMailPath, fakeMailServerFor } from './fake-imap.ts';
import { toCalendarError, type CalendarErrorKind } from './adapter.ts';
import type { SecretStore } from './secrets.ts';
import { oauthTokens, providerOf } from './oauth.ts';

export interface MailAddress {
  name?: string | null;
  address: string;
}

export interface OutgoingMail {
  from: MailAddress;
  to: MailAddress[];
  cc: MailAddress[];
  bcc: MailAddress[];
  subject: string;
  text: string;
  /** 꺾쇠를 포함한 Message-ID. 보내기 전에 정해 둔다. */
  messageId: string;
  inReplyTo?: string | null;
  references?: string[];
}

export interface SendResult {
  messageId: string;
  accepted: string[];
  rejected: { address: string; response: string }[];
  response: string;
}

export type SendFailureKind = CalendarErrorKind;

export class SendError extends Error {
  kind: SendFailureKind;
  /** 서버가 받았을 수 있다(본문을 보낸 뒤 답 없이 끊김). 이때는 다시 보내지 않는다. */
  maybeSent: boolean;
  rejected: { address: string; response: string }[];
  constructor(kind: SendFailureKind, message: string, o: { maybeSent?: boolean; rejected?: { address: string; response: string }[] } = {}) {
    super(message);
    this.kind = kind;
    this.maybeSent = o.maybeSent ?? false;
    this.rejected = o.rejected ?? [];
  }
}

/** 보내는 쪽(시험에서 바꿔 끼울 수 있다). 기본은 nodemailer SMTP. store는 OAuth 계정의 접근 토큰을 갱신할 때 쓴다. */
export interface MailSender {
  send(db: Db, conn: Row, secret: string | null, mail: OutgoingMail, store?: SecretStore | null): Promise<SendResult>;
}

const one = (s: unknown) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();
const addr = (a: MailAddress) => (a.name ? { name: a.name, address: a.address } : a.address);

/** nodemailer에 줄 메일. 첨부 · HTML · 파일 · 주소(URL)에서 읽기는 쓰지 않는다. */
function message(m: OutgoingMail): Row {
  return {
    from: addr(m.from), to: m.to.map(addr), cc: m.cc.map(addr), bcc: m.bcc.map(addr),
    subject: m.subject, text: m.text, messageId: m.messageId,
    ...(m.inReplyTo ? { inReplyTo: m.inReplyTo } : {}), ...(m.references?.length ? { references: m.references } : {}),
    disableFileAccess: true, disableUrlAccess: true,
  };
}

/** 오류 → 종류. dataStarted: 서버가 본문을 받기 시작했는지(DATA에 354). */
export function classifySmtpError(e: unknown, dataStarted: boolean): SendError {
  const err = (e ?? {}) as Row;
  const code = String(err.code ?? '');
  const rc = typeof err.responseCode === 'number' ? err.responseCode : null;
  const raw = one(err.message ?? e).slice(0, 300);
  const rejected = Array.isArray(err.rejectedErrors) ? (err.rejectedErrors as Row[]).map((x) => ({ address: String(x.recipient ?? ''), response: one(x.response).slice(0, 200) })) : [];
  // 본문을 보낸 뒤 서버의 답 없이 끊김: 받았을 수 있다.
  if (dataStarted && rc == null) return new SendError('transient', `본문을 보낸 뒤 서버의 답 없이 연결이 끊겼습니다(${raw}). 서버가 받았을 수 있습니다.`, { maybeSent: true });
  if (code === 'EAUTH' || code === 'ENOAUTH') return new SendError('auth', `SMTP 로그인 실패: ${raw}`);
  if (code === 'EENVELOPE' && rejected.length) {
    const kind: SendFailureKind = rc != null && rc >= 500 ? 'rejected' : 'transient';
    return new SendError(kind, `받는이를 서버가 ${kind === 'rejected' ? '거절했습니다' : '잠시 받지 않았습니다'}: ${rejected.map((r) => `${r.address} (${r.response})`).join(', ').slice(0, 300)}`, { rejected });
  }
  if (rc != null) return new SendError(rc >= 500 && rc !== 503 ? 'rejected' : 'transient', `서버가 ${rc >= 500 ? '거절했습니다' : '잠시 받지 않았습니다'}: ${raw}`);
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE'].includes(code)) return new SendError('transient', `SMTP 서버에 닿지 못했거나 연결이 끊겼습니다: ${raw}`);
  if (code === 'ETLS' || code === 'EREQUIRETLS') return new SendError('other', `TLS(암호화) 연결 실패 — 보안 방식(tls · starttls)과 포트를 확인하세요: ${raw}`);
  return new SendError('other', raw || 'SMTP 오류');
}

/** 서버의 답 줄만 보는 기록기: 354(본문을 보내라)를 봤는지 적는다. 줄은 남기지 않는다. */
function watcher(): { logger: Row; dataStarted: () => boolean } {
  let started = false;
  const see = (meta: unknown, ...args: unknown[]) => {
    if ((meta as Row)?.tnx === 'server' && /^354\b/.test(String(args[0] ?? ''))) started = true;
  };
  const logger = { trace: see, debug: see, info: see, warn: see, error: see, fatal: see, level: () => {} };
  return { logger, dataStarted: () => started };
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

const SECURE: Record<string, Row> = {
  tls: { secure: true },
  starttls: { secure: false, requireTLS: true },
  none: { secure: false, ignoreTLS: true },
};

/** 실제 SMTP(nodemailer). */
export const smtpSender: MailSender = {
  async send(db, conn, secret, mail, store) {
    if (conn.preset === 'fake') return fakeSend(db, conn, mail);
    if (!conn.smtp_host || !conn.smtp_port) throw new SendError('other', `이 계정에 SMTP(메일 보내기) 서버 설정이 없습니다. iris connect set "${conn.name}" --smtp <호스트>[:<포트>]`);
    const oauth = conn.auth === 'oauth';
    if (oauth && !providerOf(conn)) throw new SendError('other', 'OAuth 로그인은 지금 Google(미리 설정 gmail) 계정만 됩니다. 이 서버는 앱 비밀번호로 연결하세요.');
    if (!secret) throw new SendError('auth', oauth ? `로그인하지 않았습니다. iris connect login "${conn.name}"` : `이 계정에 비밀값(앱 비밀번호)이 없습니다. iris connect secret "${conn.name}"`);
    if (!conn.username) throw new SendError('auth', `이 계정에 아이디가 없습니다. iris connect set "${conn.name}" --user <아이디>`);
    if (oauth && !store) throw new SendError('other', 'OAuth 계정의 접근 토큰을 받을 곳이 없습니다(내부 오류: 보관소 없이 보냈다).');
    // IMAP 어댑터(imap.ts imapAdapterFor)와 같게: 시험 중에는 이 컴퓨터 밖의 서버에 접속하지 않는다.
    if (process.env.IRIS_TEST === '1' && !LOOPBACK.has(String(conn.smtp_host))) throw new SendError('other', `시험(IRIS_TEST=1) 중에는 이 컴퓨터 밖의 서버(${conn.smtp_host})에 접속하지 않습니다.`);
    const w = watcher();
    let tokenErr: { kind: CalendarErrorKind; message: string } | null = null;
    let auth: Row = { user: conn.username, pass: secret };
    if (oauth) {
      const tokens = oauthTokens(db, store!, conn);
      let last: string | null = null;
      auth = {
        type: 'OAuth2',
        user: conn.username,
        provisionCallback: (_user: string, renew: boolean, cb: (err: Error | null, token?: string) => void) => {
          (renew && last ? tokens.renew(last) : tokens.get()).then(
            (t) => {
              last = t;
              cb(null, t);
            },
            (e) => {
              const ce = toCalendarError(e);
              tokenErr = { kind: ce.kind, message: ce.message };
              cb(e instanceof Error ? e : new Error(String(e)));
            },
          );
        },
      };
    }
    const transport = nodemailer.createTransport({
      host: conn.smtp_host, port: conn.smtp_port, ...(SECURE[conn.smtp_security] ?? SECURE.tls),
      auth,
      connectionTimeout: 30_000, greetingTimeout: 30_000, socketTimeout: 120_000, dnsTimeout: 30_000,
      logger: w.logger as never, transactionLog: true, debug: false,
      disableFileAccess: true, disableUrlAccess: true,
    } as never);
    try {
      const info = (await transport.sendMail(message(mail) as never)) as Row;
      const rejected = Array.isArray(info.rejectedErrors) && info.rejectedErrors.length
        ? (info.rejectedErrors as Row[]).map((x) => ({ address: String(x.recipient ?? ''), response: one(x.response).slice(0, 200) }))
        : (Array.isArray(info.rejected) ? info.rejected : []).map((a: unknown) => ({ address: String(a), response: '' }));
      return { messageId: String(info.messageId ?? mail.messageId), accepted: (Array.isArray(info.accepted) ? info.accepted : []).map(String), rejected, response: one(info.response).slice(0, 300) };
    } catch (e) {
      const te = tokenErr as { kind: CalendarErrorKind; message: string } | null;
      if (te) throw new SendError(te.kind, te.message);
      const se = classifySmtpError(e, w.dataStarted());
      if (oauth && se.kind === 'auth') throw new SendError('auth', 'SMTP 서버가 접근 토큰을 받지 않았습니다(XOAUTH2). 다시 로그인하세요(iris connect login).');
      throw se;
    } finally {
      transport.close();
    }
  },
};

/** 가짜 계정: 원문만 만들어 가짜 메일 서버의 보낸편지함(Sent)에 넣는다. 어떤 서버에도 접속하지 않는다. */
async function fakeSend(db: Db, conn: Row, mail: OutgoingMail): Promise<SendResult> {
  const t = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
  const info = (await t.sendMail(message(mail) as never)) as Row;
  const s = fakeMailServerFor(db.home, conn.id);
  s.addBox('Sent', { specialUse: '\\Sent' });
  s.addMessage('Sent', info.message as Buffer, { flags: ['\\Seen'], date: Date.now() });
  s.saveTo(fakeMailPath(db.home, conn.id));
  const all = [...mail.to, ...mail.cc, ...mail.bcc].map((a) => a.address);
  return { messageId: String(info.messageId ?? mail.messageId), accepted: all, rejected: [], response: '250 가짜 서버가 받음(실제로 보내지 않음)' };
}
