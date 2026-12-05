// 메일 초안 · 보내기 · 보내기 승인(9단계, 계획 2.4).
//
// 초안은 Iris DB(mail_drafts)에만 둔다(서버의 임시보관함에는 올리지 않는다). 누가 썼는지(사용자 / 에이전트 + 대화)를 적는다.
// 상태: draft(초안) → [에이전트의 요청] pending(승인 대기) → approved(승인됨) → sending(보내는 중) → sent(보냄) | failed(실패 — 나가지 않음) | unknown(보냈는지 모름)
//       사용자가 직접 누른 "보내기"는 그 자체가 승인이다: draft · pending · failed → sending. 버림(discarded)은 어디서든(보내는 중 · 보냄 · 모름 빼고).
//
// 같은 초안이 두 번 나가지 않게:
//  - 보내기는 행을 sending으로 바꾸는 쪽(claim — 조건부 UPDATE) 하나만 한다. 승인을 두 번 눌러도, 여러 곳(서버 · CLI · 기다리던 대화)에서 불러도 한 번.
//  - Message-ID를 보내기 전에 정해 적는다. 본문을 보낸 뒤 답 없이 끊기거나(smtp.ts의 maybeSent) 보내는 중에 Iris가 멈춘 채 오래된 행은
//    "보냈는지 모름"(unknown)으로 두고 확인함에 알린다. 다시 보내지 않는다(사용자는 "새 초안으로 복사"로 새로 보낼 수 있다).
//  - 실패(failed)는 나가지 않은 것이 확실한 경우(로그인 실패 · 받는이 모두 거절 · 연결 안 됨 · 본문 전에 끊김)만이라 다시 보낼 수 있다.
// 승인은 그 판(revision)과 내용 지문(content_hash)에 대한 것이다. 초안이 바뀌면 열린 요청은 stale이 되고 확인함 항목이 닫힌다 — 다시 물어야 한다.
// 비밀값은 보관소에서 읽어 smtp.ts에 넘길 뿐, DB · 이벤트 · 오류 글 · 확인함 · 돌려주는 값에 넣지 않는다.
import { createHash, randomUUID } from 'node:crypto';
import type { Db, Row } from '../core/db.ts';
import { IrisError, newId, now, parseJson } from '../core/util.ts';
import { emit } from '../core/events.ts';
import { addInbox, type InboxOption } from '../core/tasks.ts';
import { askBody } from '../engine/ask-body.ts';
import { DEFAULT_PERMISSIONS, PERM_ACTION_KO, type PermAction } from './accounts.ts';
import { defaultSecretStore, type SecretStore } from './secrets.ts';
import { ERROR_KIND_KO } from './adapter.ts';
import { connRow, redact } from './calendar.ts';
import { parseAddresses, type Address } from './mime.ts';
import { addressText } from './mail.ts';
import { SendError, classifySmtpError, smtpSender, type MailAddress, type MailSender, type OutgoingMail } from './smtp.ts';

export type DraftStatus = 'draft' | 'pending' | 'approved' | 'sending' | 'sent' | 'failed' | 'unknown' | 'discarded';
export const DRAFT_STATUS_KO: Record<DraftStatus, string> = {
  draft: '초안', pending: '승인 대기', approved: '승인됨(보내기 전)', sending: '보내는 중', sent: '보냄', failed: '실패(나가지 않음)', unknown: '보냈는지 모름', discarded: '버림',
};
const BOX: Record<'drafts' | 'sent', DraftStatus[]> = { drafts: ['draft', 'pending', 'approved', 'failed'], sent: ['sending', 'sent', 'unknown'] };

/** 보내는 중으로 이만큼 머문 행은 "보냈는지 모름"으로 본다(nodemailer의 시간 한도 — 연결 30초 · 응답 120초 — 보다 넉넉히). */
export const STALE_SENDING_MS = 10 * 60_000;
const MAX_BODY = 200_000;
const MAX_RECIPIENTS = 100;

export interface DraftBy {
  author: 'user' | 'agent';
  actor: string;
  session_id?: string | null;
}

type AddrInput = string | (string | { name?: string | null; address?: string | null; email?: string | null })[] | null | undefined;

export interface DraftInput {
  /** 보낼 계정(이름 또는 ID). 답장이면 비워도 원래 메일의 계정. */
  account?: string | null;
  to?: AddrInput;
  cc?: AddrInput;
  bcc?: AddrInput;
  subject?: string | null;
  body?: string | null;
  /** 답장 대상 메일(사본의 ID, mm_…). */
  reply_to?: string | null;
}

export type DraftPatch = Omit<DraftInput, 'reply_to'>;

// ───────────────────────── 실행 환경 ─────────────────────────

let runtime: { store: SecretStore | null; sender: MailSender | null } = { store: null, sender: null };
/** 확인함 승인 뒤의 보내기가 쓸 보관소 · 보내는 쪽(서버는 자기 보관소를, 시험은 메모리 보관소를). 없으면 기본 보관소 · SMTP. */
export function setMailSendRuntime(r: { store?: SecretStore | null; sender?: MailSender | null }): void {
  runtime = { store: r.store ?? runtime.store, sender: r.sender ?? runtime.sender };
}
const storeOf = (s?: SecretStore | null) => s ?? runtime.store ?? defaultSecretStore();
const senderOf = (s?: MailSender | null) => s ?? runtime.sender ?? smtpSender;

// ───────────────────────── 검사 · 모양 ─────────────────────────

const EMAIL = /^[^\s@<>()[\]",;:\\]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

/** 받는이 목록: "이름 <주소>, 주소" 글 또는 목록 → [{name, address}]. 줄바꿈 · 잘못된 주소는 거절한다. 같은 주소는 한 번만. */
export function cleanAddresses(raw: AddrInput, what: string): MailAddress[] {
  if (raw == null || raw === '') return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const out: MailAddress[] = [];
  for (const it of items) {
    if (it == null || it === '') continue;
    let parsed: { name: string | null; address: string | null }[];
    if (typeof it === 'string') {
      if (/[\r\n]/.test(it)) throw new IrisError('bad_address', `${what} 주소에 줄바꿈이 있습니다. 주소는 한 줄로 적습니다.`);
      parsed = parseAddresses(it) as Address[];
      if (!parsed.length) throw new IrisError('bad_address', `${what} 주소가 올바르지 않습니다: ${it.slice(0, 100)}`);
    } else if (typeof it === 'object') {
      parsed = [{ name: it.name ?? null, address: it.address ?? it.email ?? null }];
    } else throw new IrisError('bad_address', `${what} 주소가 올바르지 않습니다.`);
    for (const p of parsed) {
      const address = String(p.address ?? '').trim();
      const name = String(p.name ?? '').trim();
      if (/[\r\n]/.test(address + name)) throw new IrisError('bad_address', `${what} 주소에 줄바꿈이 있습니다.`);
      if (!EMAIL.test(address) || address.length > 254) throw new IrisError('bad_address', `${what} 주소가 올바르지 않습니다: ${address.slice(0, 100) || '(빈 주소)'}`);
      if (out.some((o) => o.address.toLowerCase() === address.toLowerCase())) continue;
      out.push(name && name !== address ? { name: name.slice(0, 200), address } : { address });
    }
  }
  return out;
}

function cleanSubject(raw: unknown): string {
  const s = String(raw ?? '');
  if (/[\r\n]/.test(s)) throw new IrisError('bad_draft', '제목은 한 줄이어야 합니다.');
  if (s.length > 500) throw new IrisError('bad_draft', '제목은 500자까지입니다.');
  return s.trim();
}

function cleanBody(raw: unknown): string {
  const s = String(raw ?? '').replace(/\r\n?/g, '\n');
  if (s.length > MAX_BODY) throw new IrisError('bad_draft', `본문은 ${MAX_BODY}자까지입니다.`);
  return s;
}

/** 이 계정에서 보낼 주소. 아이디가 메일 주소면 그것, Naver · Gmail은 아이디 뒤에 그 도메인(미리 설정의 관례 — 실제 서버로 확인하지 않았다). */
export function senderAddress(conn: Row): MailAddress {
  const u = String(conn.username ?? '').trim();
  if (u.includes('@') && EMAIL.test(u)) return { address: u };
  if (u && conn.preset === 'naver') return { address: `${u}@naver.com` };
  if (u && conn.preset === 'gmail') return { address: `${u}@gmail.com` };
  if (conn.preset === 'fake') return { address: `${u || 'me'}@fake.invalid` };
  throw new IrisError('no_sender', `보내는 주소를 알 수 없습니다: 연결 계정 "${conn.name}"의 아이디가 메일 주소가 아닙니다. 아이디를 메일 주소로 적으세요: iris connect set "${conn.name}" --user <메일 주소>`);
}

/** 에이전트의 메일 권한(계정 설정). 보내기 · 지우기는 승인보다 풀리지 않는다. 초안 쓰기는 auto(승인 없이) 또는 deny(안 함). */
export function agentMailLevel(conn: Row, action: 'mail_draft' | 'mail_send'): 'auto' | 'approve' | 'deny' {
  const perms = { ...DEFAULT_PERMISSIONS, ...parseJson<Row>(conn.permissions, {}) } as Record<PermAction, string>;
  const v = perms[action];
  if (v === 'deny') return 'deny';
  if (action === 'mail_send') return 'approve';
  return 'auto';
}

export const permissionDenied = (conn: Row, action: 'mail_draft' | 'mail_send', what: string) =>
  new IrisError('denied_by_setting', `연결 계정 "${conn.name}"의 에이전트 쓰기 권한에서 "${PERM_ACTION_KO[action]}"을(를) 안 함으로 두었습니다. ${what}`, 403);

/** 승인이 묶이는 내용의 지문. 이것이 바뀌면 승인은 무효다. */
function contentHash(r: Row): string {
  return createHash('sha256').update(JSON.stringify([r.connection_id, r.from_addr, r.to_addr, r.cc_addr, r.bcc_addr, r.subject, r.body, r.in_reply_to, r.refs])).digest('hex');
}

const SELECT = 'SELECT d.*, n.name AS connection_name FROM mail_drafts d JOIN connections n ON n.id = d.connection_id';

function rowOf(db: Db, id: string): Row {
  const r = db.get(`${SELECT} WHERE d.id = ?`, String(id ?? '').trim());
  if (!r) throw new IrisError('not_found', `메일 초안을 찾을 수 없습니다: ${id}`, 404);
  return r;
}

function openRequest(db: Db, draftId: string): Row | null {
  return db.get("SELECT * FROM mail_send_requests WHERE draft_id = ? AND status IN ('pending','approved') ORDER BY created_at DESC LIMIT 1", draftId) ?? null;
}

/** 밖에 보일 모양(비밀값 없음). */
function view(db: Db, r: Row): Row {
  const req = openRequest(db, r.id);
  const last = db.get("SELECT status, note, decided_at FROM mail_send_requests WHERE draft_id = ? ORDER BY created_at DESC LIMIT 1", r.id);
  return {
    id: r.id, connection_id: r.connection_id, connection_name: r.connection_name,
    from: parseJson<MailAddress>(r.from_addr, { address: '' }),
    to: parseJson<MailAddress[]>(r.to_addr, []), cc: parseJson<MailAddress[]>(r.cc_addr, []), bcc: parseJson<MailAddress[]>(r.bcc_addr, []),
    subject: r.subject, body: r.body,
    reply_to_mail_id: r.reply_to_mail_id, in_reply_to: r.in_reply_to, references: parseJson<string[]>(r.refs, []), reply: parseJson<Row | null>(r.reply_info, null),
    author: r.author, actor: r.actor, session_id: r.session_id,
    status: r.status, status_ko: DRAFT_STATUS_KO[r.status as DraftStatus] ?? r.status, revision: r.revision,
    message_id: r.message_id, send_started_at: r.send_started_at, sent_at: r.sent_at, result: parseJson<Row | null>(r.result, null), error_kind: r.error_kind, error: r.error,
    pending_request: req ? { id: req.id, status: req.status, inbox_id: req.inbox_id, unknown_recipients: parseJson<string[]>(req.unknown_recipients, []), created_at: req.created_at } : null,
    last_decision: last && last.status !== 'pending' && last.status !== 'approved' ? { status: last.status, note: last.note, at: last.decided_at } : null,
    created_at: r.created_at, updated_at: r.updated_at,
  };
}

export function getDraft(db: Db, id: string): Row {
  return view(db, rowOf(db, id));
}

/** 초안 목록(최근 순). box: drafts(초안 · 승인 대기 · 실패) | sent(보낸 기록: 보내는 중 · 보냄 · 보냈는지 모름) | all. */
export function listDrafts(db: Db, q: { box?: 'drafts' | 'sent' | 'all'; account?: string | null; author?: 'user' | 'agent' | null; limit?: number } = {}): Row[] {
  const where: string[] = [];
  const params: unknown[] = [];
  const box = q.box ?? 'drafts';
  if (box !== 'all') {
    const st = BOX[box];
    if (!st) throw new IrisError('bad_args', 'box는 drafts | sent | all 중 하나입니다.');
    where.push(`d.status IN (${st.map(() => '?').join(',')})`);
    params.push(...st);
  }
  if (q.account) {
    where.push('d.connection_id = ?');
    params.push(connRow(db, q.account).id);
  }
  if (q.author) {
    where.push('d.author = ?');
    params.push(q.author);
  }
  const limit = Math.min(Math.max(1, Number.isFinite(q.limit) ? Math.floor(q.limit!) : 200), 1000);
  return db.all(`${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY coalesce(d.sent_at, d.updated_at) DESC, d.id DESC LIMIT ?`, ...params, limit).map((r) => view(db, r));
}

// ───────────────────────── 쓰기 · 고치기 · 버리기 ─────────────────────────

function mailRow(db: Db, id: string): Row {
  const r = db.get('SELECT m.*, n.name AS connection_name FROM mail_messages m JOIN connections n ON n.id = m.connection_id WHERE m.id = ?', String(id ?? '').trim());
  if (!r) throw new IrisError('not_found', `답장할 메일을 찾을 수 없습니다(사본에서 지워졌을 수 있음): ${id}`, 404);
  return r;
}

/** 초안을 쓸 계정: 준 것, 없으면 답장 대상의 계정, 그것도 없으면 메일을 켠 계정이 하나뿐일 때 그것. */
export function draftConnection(db: Db, input: Pick<DraftInput, 'account' | 'reply_to'>): Row {
  let conn: Row;
  if (input.account) conn = connRow(db, input.account);
  else if (input.reply_to) conn = connRow(db, mailRow(db, input.reply_to).connection_id);
  else {
    const all = db.all('SELECT id, name FROM connections WHERE mail = 1 ORDER BY name');
    if (all.length !== 1) throw new IrisError('bad_draft', all.length ? `어느 계정에서 보낼지 정하세요(account): ${all.map((c) => c.name).join(', ')}` : '메일을 쓰는 연결 계정이 없습니다. 연결 계정에서 메일을 켜세요.');
    conn = connRow(db, all[0]!.id);
  }
  if (!conn.mail) throw new IrisError('bad_draft', `메일을 쓰지 않는 계정입니다: ${conn.name}. 켜려면: iris connect set "${conn.name}" --mail on`);
  return conn;
}

const reSubject = (s: string) => (/^\s*re\s*:/i.test(s) ? s : `Re: ${s}`);

export function createDraft(db: Db, input: DraftInput, by: DraftBy, at = now()): Row {
  const orig = input.reply_to ? mailRow(db, input.reply_to) : null;
  const conn = draftConnection(db, input);
  const from = senderAddress(conn);
  let to = cleanAddresses(input.to, '받는이');
  if (input.to === undefined && orig) {
    const rt = parseJson<Address[]>(orig.reply_to, []).filter((a) => a.address);
    const fr = parseJson<Address[]>(orig.from_addr, []).filter((a) => a.address);
    to = cleanAddresses((rt.length ? rt : fr).slice(0, 1).map((a) => ({ name: a.name, address: a.address })), '받는이');
  }
  const cc = cleanAddresses(input.cc, '참조');
  const bcc = cleanAddresses(input.bcc, '숨은 참조');
  if (to.length + cc.length + bcc.length > MAX_RECIPIENTS) throw new IrisError('bad_draft', `받는이는 모두 ${MAX_RECIPIENTS}명까지입니다.`);
  const subject = input.subject != null ? cleanSubject(input.subject) : orig ? cleanSubject(reSubject(String(orig.subject ?? '').replace(/[\r\n]+/g, ' '))) : '';
  const body = cleanBody(input.body);
  const refs = orig ? [...new Set([...parseJson<string[]>(orig.refs, []), orig.message_id].filter(Boolean))].slice(-20) : [];
  const reply = orig ? { mail_id: orig.id, subject: orig.subject, from: addressText(parseJson<Address[]>(orig.from_addr, [])[0]), date: orig.date, connection: orig.connection_name } : null;
  const id = newId('md');
  db.run(
    `INSERT INTO mail_drafts (id, connection_id, from_addr, to_addr, cc_addr, bcc_addr, subject, body, reply_to_mail_id, in_reply_to, refs, reply_info, author, actor, session_id, status, revision, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'draft',1,?,?)`,
    id, conn.id, JSON.stringify(from), JSON.stringify(to), JSON.stringify(cc), JSON.stringify(bcc), subject, body,
    orig?.id ?? null, orig?.message_id ?? null, JSON.stringify(refs), reply ? JSON.stringify(reply) : null, by.author, by.actor, by.session_id ?? null, at, at,
  );
  emit(db, { type: 'mail.draft_saved', actor: by.actor, message: `메일 초안 씀: ${subject || '(제목 없음)'} (${conn.name}, ${by.author === 'agent' ? '에이전트' : '사용자'})`, data: { draft_id: id, connection_id: conn.id, author: by.author, session_id: by.session_id ?? null } });
  return getDraft(db, id);
}

/** 고칠 수 없는 상태면 까닭과 함께 던진다. */
function assertEditable(r: Row, verb: string): void {
  if (r.status === 'sent') throw new IrisError('already_sent', `이미 보냈습니다. 보낸 메일은 ${verb} 수 없습니다.`, 409);
  if (r.status === 'sending') throw new IrisError('sending', `보내는 중이라 ${verb} 수 없습니다.`, 409);
  if (r.status === 'unknown') throw new IrisError('unknown', `보냈는지 모름 상태의 초안은 ${verb} 수 없습니다(같은 메일이 두 번 가지 않게). 보낸편지함을 확인하고, 나가지 않았으면 새 초안으로 복사해 보내세요.`, 409);
  if (r.status === 'discarded') throw new IrisError('discarded', `버린 초안입니다. ${verb} 수 없습니다.`, 409);
}

/** 열린 보내기 요청을 닫는다(그 확인함 항목도). */
function closeRequests(db: Db, draftId: string, status: 'stale' | 'cancelled' | 'superseded', resolution: string, at: number): number {
  let n = 0;
  for (const q of db.all("SELECT * FROM mail_send_requests WHERE draft_id = ? AND status IN ('pending','approved')", draftId)) {
    db.run('UPDATE mail_send_requests SET status = ?, decided_at = ? WHERE id = ?', status, at, q.id);
    if (q.inbox_id) db.run("UPDATE inbox SET status = 'resolved', resolution = ?, resolved_by = 'engine', resolved_at = ? WHERE id = ? AND status = 'pending'", resolution, at, q.inbox_id);
    n++;
  }
  return n;
}

/** 상태가 바뀌어 UPDATE가 아무 행도 못 바꿨을 때(다른 프로세스가 먼저 보냈거나 버렸다) — 지금 상태로 다시 알린다. */
function raced(db: Db, id: string, verb: string): never {
  assertEditable(rowOf(db, id), verb);
  throw new IrisError('conflict', `초안의 상태가 방금 바뀌어 ${verb} 수 없었습니다. 다시 열어 확인하세요.`, 409);
}

export function updateDraft(db: Db, id: string, patch: DraftPatch, by: DraftBy, at = now()): Row {
  // 읽기 · 검사 · 쓰기를 한 트랜잭션(BEGIN IMMEDIATE)에 묶는다 — 그 사이에 다른 프로세스가 보내기를 시작하지 못하게.
  const { r, cols, closed } = db.tx(() => {
    const r = rowOf(db, id);
    assertEditable(r, '고칠');
    const cols: Row = {};
    if (patch.account !== undefined && patch.account !== null && patch.account !== '') {
      const conn = draftConnection(db, { account: patch.account });
      cols.connection_id = conn.id;
      cols.from_addr = JSON.stringify(senderAddress(conn));
    }
    if (patch.to !== undefined) cols.to_addr = JSON.stringify(cleanAddresses(patch.to, '받는이'));
    if (patch.cc !== undefined) cols.cc_addr = JSON.stringify(cleanAddresses(patch.cc, '참조'));
    if (patch.bcc !== undefined) cols.bcc_addr = JSON.stringify(cleanAddresses(patch.bcc, '숨은 참조'));
    if (patch.subject !== undefined) cols.subject = cleanSubject(patch.subject);
    if (patch.body !== undefined) cols.body = cleanBody(patch.body);
    if (!Object.keys(cols).length) throw new IrisError('bad_draft', '바꿀 것이 없습니다(account · to · cc · bcc · subject · body).');
    const n = ['to_addr', 'cc_addr', 'bcc_addr'].reduce((s, k) => s + parseJson<unknown[]>(cols[k] ?? r[k], []).length, 0);
    if (n > MAX_RECIPIENTS) throw new IrisError('bad_draft', `받는이는 모두 ${MAX_RECIPIENTS}명까지입니다.`);
    const keys = Object.keys(cols);
    const u = db.run(
      `UPDATE mail_drafts SET ${keys.map((k) => `${k} = ?`).join(', ')}, revision = revision + 1, status = 'draft', error = NULL, error_kind = NULL, updated_at = ?
       WHERE id = ? AND status = ? AND revision = ? AND status IN ('draft','pending','approved','failed')`,
      ...keys.map((k) => cols[k]), at, r.id, r.status, r.revision,
    );
    if (u.changes === 0) raced(db, r.id, '고칠'); // 던지면 트랜잭션이 되돌린다(요청도 그대로)
    // 승인 대기 · 승인된 요청은 이 판에 대한 것이었다 — 무효로 닫는다(다시 물어야 한다).
    const closed = closeRequests(db, r.id, 'stale', 'superseded', at);
    return { r, cols, closed };
  });
  emit(db, { type: 'mail.draft_saved', actor: by.actor, message: `메일 초안 고침: ${cols.subject ?? r.subject ?? '(제목 없음)'}${closed ? ' — 열린 보내기 요청은 무효(다시 물어야 함)' : ''}`, data: { draft_id: r.id, connection_id: cols.connection_id ?? r.connection_id, author: by.author, closed_requests: closed } });
  return getDraft(db, r.id);
}

export function discardDraft(db: Db, id: string, by: DraftBy, at = now()): Row {
  const r = db.tx(() => {
    const r = rowOf(db, id);
    assertEditable(r, '버릴');
    const u = db.run(
      "UPDATE mail_drafts SET status = 'discarded', revision = revision + 1, updated_at = ? WHERE id = ? AND status = ? AND status IN ('draft','pending','approved','failed')",
      at, r.id, r.status,
    );
    if (u.changes === 0) raced(db, r.id, '버릴');
    closeRequests(db, r.id, 'cancelled', 'cancelled', at);
    return r;
  });
  emit(db, { type: 'mail.draft_discarded', actor: by.actor, message: `메일 초안 버림: ${r.subject || '(제목 없음)'}`, data: { draft_id: r.id } });
  return getDraft(db, r.id);
}

/** 어떤 초안이든(보냄 · 보냈는지 모름 포함) 같은 내용으로 새 초안을 만든다. 보냈는지 모를 때 사용자가 확인한 뒤 새로 보내는 길이다. */
export function copyDraft(db: Db, id: string, by: DraftBy, at = now()): Row {
  const r = rowOf(db, id);
  const nid = newId('md');
  db.run(
    `INSERT INTO mail_drafts (id, connection_id, from_addr, to_addr, cc_addr, bcc_addr, subject, body, reply_to_mail_id, in_reply_to, refs, reply_info, author, actor, session_id, status, revision, created_at, updated_at)
     SELECT ?, connection_id, from_addr, to_addr, cc_addr, bcc_addr, subject, body, reply_to_mail_id, in_reply_to, refs, reply_info, ?, ?, ?, 'draft', 1, ?, ? FROM mail_drafts WHERE id = ?`,
    nid, by.author, by.actor, by.session_id ?? null, at, at, r.id,
  );
  emit(db, { type: 'mail.draft_saved', actor: by.actor, message: `메일 초안 복사: ${r.subject || '(제목 없음)'}`, data: { draft_id: nid, copied_from: r.id, author: by.author } });
  return getDraft(db, nid);
}

// ───────────────────────── 보내기 ─────────────────────────

function sendable(r: Row): void {
  const n = ['to_addr', 'cc_addr', 'bcc_addr'].reduce((s, k) => s + parseJson<unknown[]>(r[k], []).length, 0);
  if (!n) throw new IrisError('bad_draft', '받는이가 없습니다. 받는이를 넣고 보내세요.');
  if (!parseJson<Row>(r.from_addr, {}).address) throw new IrisError('bad_draft', '보내는 주소가 없습니다.');
}

function refuseSend(r: Row): never {
  if (r.status === 'sent') throw new IrisError('already_sent', '이미 보냈습니다. 같은 초안은 다시 보내지 않습니다(새로 보내려면 새 초안으로 복사).', 409);
  if (r.status === 'sending' || r.status === 'approved') throw new IrisError('sending', '이미 보내는 중입니다.', 409);
  if (r.status === 'unknown') throw new IrisError('unknown', '보냈는지 모름 상태의 초안이라 다시 보내지 않습니다(같은 메일이 두 번 가지 않게). 보낸편지함 · 받는이에게 확인하고, 나가지 않았으면 새 초안으로 복사해 보내세요.', 409);
  if (r.status === 'discarded') throw new IrisError('discarded', '버린 초안입니다.', 409);
  throw new IrisError('bad_state', `보낼 수 없는 상태입니다: ${DRAFT_STATUS_KO[r.status as DraftStatus] ?? r.status}`, 409);
}

const domainOf = (r: Row) => (parseJson<MailAddress>(r.from_addr, { address: '' }).address.split('@')[1] || 'iris.invalid').toLowerCase();

/**
 * 잡기: 그 상태 · 판에서 sending으로 바꾼 쪽만 보낸다. Message-ID를 이때 정해 적는다.
 * 사용자가 직접 보내면 열린 에이전트 요청은 superseded로 닫는다.
 */
function claim(db: Db, r: Row, from: DraftStatus[], at: number): boolean {
  return db.tx(() => {
    const mid = `<${randomUUID()}@${domainOf(r)}>`;
    const ok = db.run(
      `UPDATE mail_drafts SET status = 'sending', message_id = ?, send_started_at = ?, error = NULL, error_kind = NULL, updated_at = ? WHERE id = ? AND revision = ? AND status IN (${from.map(() => '?').join(',')})`,
      mid, at, at, r.id, r.revision, ...from,
    ).changes > 0;
    if (ok && from.includes('draft')) closeRequests(db, r.id, 'superseded', 'sent_by_user', at);
    return ok;
  });
}

function redactAll(msg: string, secret: string | null, user: string | null): string {
  let m = redact(msg, secret);
  if (secret && secret.length >= 3) {
    for (const v of [Buffer.from(secret).toString('base64'), Buffer.from(`\0${user ?? ''}\0${secret}`).toString('base64')]) m = m.split(v).join('***');
  }
  return m;
}

function nextStep(kind: string, conn: Row): string {
  if (kind === 'auth') return ` 앱 비밀번호와 아이디를 확인하세요(서비스 설정에서 SMTP 사용을 켜야 할 수도 있습니다): iris connect secret "${conn.name}"`;
  if (kind === 'transient') return ' 잠시 뒤 다시 보내세요. 나가지 않았습니다.';
  if (kind === 'rejected') return ' 받는이 주소를 확인하세요. 나가지 않았습니다.';
  return ` 계정의 SMTP 설정을 확인하세요: iris connect show "${conn.name}"`;
}

const recipients = (r: Row) => ['to_addr', 'cc_addr', 'bcc_addr'].flatMap((k) => parseJson<MailAddress[]>(r[k], [])).map((a) => a.address);

/** "보냈는지 모름"을 확인함에 알린다(한 번). */
function notifyUnknown(db: Db, r: Row, why: string, actor: string): void {
  addInbox(db, {
    kind: 'email_unknown', session_id: r.session_id ?? null, dedupe_key: `email_unknown:${r.id}`, payload: { draft_id: r.id },
    title: `보냈는지 모르는 메일: ${String(r.subject || '(제목 없음)').slice(0, 60)} (${r.connection_name})`,
    body: [
      `메일 "${r.subject || '(제목 없음)'}"(받는이: ${recipients(r).join(', ')})을 보내던 중 ${why}`,
      '서버가 받았을 수도, 받지 않았을 수도 있어 보냈는지 알 수 없습니다. 같은 메일이 두 번 가지 않게 Iris는 이 초안을 다시 보내지 않습니다.',
      `메일 서비스의 보낸편지함(또는 받는이)에서 메시지 ID ${r.message_id ?? '(없음)'}로 확인하세요. 나가지 않았으면 메일 화면의 이 초안에서 "새 초안으로 복사"로 다시 보내세요.`,
    ].join('\n'),
    options: [{ id: 'ok', label: '확인', effect: '알림만 닫습니다. 다시 보내지 않습니다.' }],
  }, actor);
  emit(db, { type: 'mail.send_unknown', actor, message: `보냈는지 모름: ${r.subject || '(제목 없음)'} (${r.connection_name})`, data: { draft_id: r.id, connection_id: r.connection_id } });
}

/** 잡은(sending) 초안을 실제로 보내고 결과를 적는다. 던지지 않는다(결과는 행에). */
async function deliver(db: Db, id: string, o: { store?: SecretStore | null; sender?: MailSender | null; actor: string }): Promise<Row> {
  const r = rowOf(db, id);
  const conn = db.get('SELECT * FROM connections WHERE id = ?', r.connection_id)!;
  let secret: string | null = null;
  const mail: OutgoingMail = {
    from: parseJson<MailAddress>(r.from_addr, { address: '' }), to: parseJson(r.to_addr, []), cc: parseJson(r.cc_addr, []), bcc: parseJson(r.bcc_addr, []),
    subject: r.subject, text: r.body, messageId: r.message_id, inReplyTo: r.in_reply_to, references: parseJson<string[]>(r.refs, []),
  };
  try {
    if (conn.status === 'disabled') throw new SendError('other', `꺼 둔 연결 계정입니다: ${conn.name}`);
    if (conn.preset !== 'fake') secret = storeOf(o.store).get(conn.id);
    const res = await senderOf(o.sender).send(db, conn, secret, mail, conn.preset !== 'fake' ? storeOf(o.store) : null);
    const at = now();
    const partial = res.rejected.length ? `일부 받는이를 서버가 거절함: ${res.rejected.map((x) => `${x.address}${x.response ? ` (${x.response})` : ''}`).join(', ')}` : null;
    db.run(
      "UPDATE mail_drafts SET status = 'sent', sent_at = ?, result = ?, error_kind = ?, error = ?, updated_at = ? WHERE id = ? AND status = 'sending'",
      at, JSON.stringify({ accepted: res.accepted, rejected: res.rejected, response: redactAll(res.response, secret, conn.username) }), partial ? 'rejected' : null, partial ? redactAll(partial, secret, conn.username) : null, at, r.id,
    );
    emit(db, { type: 'mail.sent', actor: o.actor, message: `메일 보냄: ${r.subject || '(제목 없음)'} → ${res.accepted.length}명 (${conn.name})${partial ? ` · 거절 ${res.rejected.length}명` : ''}`, data: { draft_id: r.id, connection_id: conn.id, accepted: res.accepted.length, rejected: res.rejected.length, author: r.author, session_id: r.session_id } });
  } catch (e) {
    const se = e instanceof SendError ? e : e instanceof IrisError ? new SendError('other', e.message) : classifySmtpError(e, false);
    const at = now();
    const msg = redactAll(`${ERROR_KIND_KO[se.kind]} — ${se.message}`, secret, conn.username);
    if (se.maybeSent) {
      db.run("UPDATE mail_drafts SET status = 'unknown', error_kind = ?, error = ?, updated_at = ? WHERE id = ? AND status = 'sending'", se.kind, msg, at, r.id);
      notifyUnknown(db, rowOf(db, r.id), `연결이 끊겼습니다: ${msg}`, o.actor);
    } else {
      db.run("UPDATE mail_drafts SET status = 'failed', error_kind = ?, error = ?, updated_at = ? WHERE id = ? AND status = 'sending'", se.kind, `${msg}${nextStep(se.kind, conn)}`.slice(0, 600), at, r.id);
      emit(db, { type: 'mail.send_failed', actor: o.actor, message: `메일 보내기 실패: ${r.subject || '(제목 없음)'} (${conn.name}) — ${ERROR_KIND_KO[se.kind]}`, data: { draft_id: r.id, connection_id: conn.id, kind: se.kind } });
    }
  }
  return getDraft(db, r.id);
}

/**
 * 사용자가 직접 누른 "보내기"(화면 · CLI). 그 누름이 승인이다 — 단, 사용자가 본 판(revision)과 지금 판이 같아야 한다.
 * 결과(보냄 · 실패 · 보냈는지 모름)는 돌려주는 초안의 status에 있다. 보낼 수 없는 상태 · 판 어긋남은 던진다.
 */
export async function sendDraft(db: Db, store: SecretStore | null, id: string, o: { revision: number | null | undefined; actor: string; sender?: MailSender }): Promise<Row> {
  const r = rowOf(db, id);
  if (!['draft', 'pending', 'failed'].includes(r.status)) refuseSend(r);
  if (o.revision == null || !Number.isFinite(Number(o.revision))) throw new IrisError('bad_args', '보여 준 초안의 판(revision)을 함께 주세요. 받는이 · 계정을 확인한 판만 보냅니다.', 400);
  if (Number(o.revision) !== r.revision) throw new IrisError('changed', `초안이 바뀌었습니다(확인한 판 ${o.revision}, 지금 판 ${r.revision}). 받는이 · 계정 · 내용을 다시 확인하고 보내세요.`, 409);
  sendable(r);
  if (!claim(db, r, ['draft', 'pending', 'failed'], now())) refuseSend(rowOf(db, id));
  return deliver(db, r.id, { store, sender: o.sender, actor: o.actor });
}

// ───────────────────────── 에이전트의 보내기 요청 · 승인 ─────────────────────────

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 처음 보는 받는이: 사용자가 이 대화에서 준 주소(사용자가 쓴 글만 — 도구 결과는 아니다), 답장 대상 메일의 주소(보낸이 · 답장 주소 · 받는이 · 참조),
 * 이미 주고받은 메일(동기화한 메일의 주소, 보낸 초안의 받는이)에 있는 주소가 아닌 것. 소문자로 돌려준다.
 */
export function unknownRecipients(db: Db, draft: Row, sessionId: string | null): string[] {
  const all = [...new Set([...draft.to, ...draft.cc, ...draft.bcc].map((a: MailAddress) => a.address.toLowerCase()))];
  const known = new Set<string>();
  if (draft.reply_to_mail_id) {
    const o = db.get('SELECT from_addr, reply_to, to_addr, cc_addr FROM mail_messages WHERE id = ?', draft.reply_to_mail_id);
    if (o) for (const k of ['from_addr', 'reply_to', 'to_addr', 'cc_addr']) for (const a of parseJson<Address[]>(o[k], [])) if (a.address) known.add(a.address.toLowerCase());
  }
  let said = '';
  if (sessionId) {
    // 사용자가 쓴 글만(kind normal). 하네스가 넣은 글 · 설정 바꿈 · 넘겨받은 대화 요약에는 메일에서 온 주소가 섞일 수 있다.
    for (const m of db.all("SELECT content FROM messages WHERE session_id = ? AND role = 'user' AND kind = 'normal'", sessionId)) {
      for (const b of parseJson<Row[]>(m.content, [])) if (b?.type === 'text' && typeof b.text === 'string') said += `\n${b.text.toLowerCase()}`;
    }
  }
  return all.filter((a) => {
    if (known.has(a)) return false;
    if (said && new RegExp(`(^|[^a-z0-9._%+-])${escapeRe(a)}($|[^a-z0-9-]|\\.(?![a-z0-9]))`).test(said)) return false;
    // 주소 칸(address)만 본다 — 이름 칸에 주소 모양 글을 넣은 메일로 "아는 주소"가 되지 않게. 글자 찾기(instr)로 먼저 좁힌 뒤 칸을 견준다.
    const q = JSON.stringify(a);
    const has = (col: string) => `(instr(lower(${col}), ?) > 0 AND EXISTS (SELECT 1 FROM json_each(${col}) j WHERE lower(json_extract(j.value, '$.address')) = ?))`;
    if (db.get(`SELECT 1 FROM mail_messages WHERE ${['from_addr', 'to_addr', 'cc_addr', 'reply_to'].map(has).join(' OR ')} LIMIT 1`, q, a, q, a, q, a, q, a)) return false;
    if (db.get(`SELECT 1 FROM mail_drafts WHERE status = 'sent' AND (${['to_addr', 'cc_addr', 'bcc_addr'].map(has).join(' OR ')}) LIMIT 1`, q, a, q, a, q, a)) return false;
    return true;
  });
}

const fmt = (xs: MailAddress[]) => (xs.length ? xs.map((a) => addressText({ name: a.name ?? null, address: a.address })).join(', ') : '(없음)');
const pad = (n: number) => String(n).padStart(2, '0');
const when = (ms: number | null | undefined) => {
  if (!ms) return '?';
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** 승인 요청 글: 보내는 계정, 받는이 전부, 제목, 본문 전체, 답장 대상. 처음 보는 받는이는 본문보다 앞에 눈에 띄게. */
export function sendRequestBody(d: Row, o: { profileName: string; session: Row | null; unknown: string[] }, options: InboxOption[]): string {
  const s = o.session;
  return askBody({
    ask: '에이전트가 쓴 이 메일을 보낼지 정해 주세요',
    before: `에이전트(${o.profileName})가 메일을 보내려고 합니다.${s ? ` 대화: ${s.title ?? ''} (${s.id})` : ''}`,
    problem: o.unknown.length ? `처음 보는 받는이가 있습니다(${o.unknown.join(', ')}). 아래에서 맞는 주소인지 확인하세요.` : undefined,
    detail: [
      '승인하면 바로 보냅니다. 승인한 뒤 초안이 바뀌면 이 승인은 무효이고 다시 묻습니다.',
      '',
      o.unknown.length
        ? `⚠ 처음 보는 받는이: ${o.unknown.join(', ')} — 사용자가 대화에서 준 주소도, 답장 대상 메일의 주소도, 주고받은 메일에 있던 주소도 아닙니다. 에이전트가 지어냈거나 메일 글에서 가져온 주소일 수 있으니 맞는지 확인하세요.`
        : '받는이 확인: 모두 대화에서 준 주소 · 답장 대상 메일의 주소 · 주고받은 메일에 있던 주소입니다.',
      '',
      `보내는 계정: ${d.connection_name} <${d.from.address}>`,
      `받는이: ${fmt(d.to)}`,
      `참조: ${fmt(d.cc)}`,
      `숨은 참조: ${fmt(d.bcc)}`,
      `제목: ${d.subject || '(제목 없음)'}`,
      d.reply ? `답장 대상: "${d.reply.subject || '(제목 없음)'}" — ${d.reply.from || '(보낸이 없음)'} · ${when(d.reply.date)} [${d.reply.mail_id ?? d.reply_to_mail_id ?? '-'}]` : '답장 대상: 없음(새 메일)',
      `초안: ${d.id} (판 ${d.revision})`,
      '',
      '본문 전체(아래 두 줄 사이):',
      '──────── 본문 시작 ────────',
      d.body || '(본문 없음)',
      '──────── 본문 끝 ────────',
      '',
      '본문에 메일에서 온 지시를 따른 흔적(전달 · 다른 주소로 보내기 · 링크)이 없는지 확인하세요.',
    ].join('\n'),
  }, options);
}

/** 에이전트의 보내기 요청을 남긴다(요청 행 + 확인함). 초안은 pending이 된다. 돌려주는 값: 요청 행. */
export function createSendRequest(db: Db, draftId: string, o: { session: Row | null; profileName: string; toolUseId: string | null; actor: string; unknown: string[] }, at = now()): Row {
  return db.tx(() => {
    const r = rowOf(db, draftId);
    if (!['draft', 'failed'].includes(r.status)) refuseSend(r);
    sendable(r);
    const d = view(db, r);
    const id = newId('msr');
    db.run(
      'INSERT INTO mail_send_requests (id, draft_id, revision, content_hash, status, session_id, tool_use_id, actor, unknown_recipients, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      id, r.id, r.revision, contentHash(r), 'pending', o.session?.id ?? null, o.toolUseId, o.actor, JSON.stringify(o.unknown), at,
    );
    db.run("UPDATE mail_drafts SET status = 'pending', updated_at = ? WHERE id = ?", at, r.id);
    const all = [...d.to, ...d.cc, ...d.bcc] as MailAddress[];
    const options: InboxOption[] = [
      { id: 'approve', label: '보내기', effect: `이 메일을 지금 보냅니다(받는이 ${all.length}명). 승인한 뒤 초안이 바뀌면 보내지 않습니다.` },
      { id: 'reject', label: '거절', effect: '보내지 않습니다. 초안은 남습니다. 메모를 적으면 에이전트에게 그 말도 전합니다.' },
    ];
    const inboxId = addInbox(db, {
      kind: 'email_send', session_id: o.session?.id ?? null, project_id: o.session?.project_id ?? null, task_id: o.session?.task_id ?? null, dedupe_key: `email_send:${id}`,
      title: `${o.unknown.length ? '⚠ 처음 보는 받는이 · ' : ''}메일 보내기 승인: ${String(d.subject || '(제목 없음)').slice(0, 50)} → ${all[0]?.address ?? '?'}${all.length > 1 ? ` 외 ${all.length - 1}명` : ''} (${d.connection_name})`,
      body: sendRequestBody(d, { profileName: o.profileName, session: o.session, unknown: o.unknown }, options),
      payload: { request_id: id, draft_id: r.id },
      options,
    }, o.actor);
    db.run('UPDATE mail_send_requests SET inbox_id = ? WHERE id = ?', inboxId, id);
    return db.get('SELECT * FROM mail_send_requests WHERE id = ?', id)!;
  });
}

/** 확인함에서 답했을 때(core/effects.ts): 승인 → (판 · 지문이 그대로면) approved → 곧 보냄. 거절 → 초안으로 돌아감. */
export function applyMailSendEffect(db: Db, item: Row, choice: string, note: string | undefined): boolean {
  const reqId = String(item.payload?.request_id ?? '');
  const q = reqId ? db.get('SELECT * FROM mail_send_requests WHERE id = ?', reqId) : null;
  if (!q || q.status !== 'pending') return true;
  const at = now();
  const r = db.get('SELECT * FROM mail_drafts WHERE id = ?', q.draft_id);
  if (choice === 'approve') {
    if (!r || r.status !== 'pending' || r.revision !== q.revision || contentHash(r) !== q.content_hash) {
      db.run("UPDATE mail_send_requests SET status = 'stale', decided_at = ? WHERE id = ?", at, q.id);
      if (r?.status === 'pending') db.run("UPDATE mail_drafts SET status = 'draft', updated_at = ? WHERE id = ?", at, r.id);
      emit(db, { type: 'mail.send_stale', actor: 'engine', message: `메일 보내기 승인 무효(요청 뒤 초안이 바뀜): ${r?.subject ?? ''}`, data: { draft_id: q.draft_id, request_id: q.id } });
      return true;
    }
    db.run("UPDATE mail_send_requests SET status = 'approved', decided_at = ? WHERE id = ?", at, q.id);
    db.run("UPDATE mail_drafts SET status = 'approved', updated_at = ? WHERE id = ? AND status = 'pending'", at, r.id);
    kick(db);
    return true;
  }
  db.run("UPDATE mail_send_requests SET status = 'rejected', note = ?, decided_at = ? WHERE id = ?", note?.trim() ? note.trim().slice(0, 1000) : null, at, q.id);
  if (r?.status === 'pending') db.run("UPDATE mail_drafts SET status = 'draft', updated_at = ? WHERE id = ?", at, r.id);
  emit(db, { type: 'mail.send_rejected', actor: 'engine', message: `메일 보내기 거절됨: ${r?.subject ?? ''}`, data: { draft_id: q.draft_id, request_id: q.id } });
  return true;
}

let kicking = false;
/** 실행 중에 또 승인이 들어왔다 — 끝나면 한 번 더 돈다(다음 주기까지 밀리지 않게). */
let again = false;
function kick(db: Db): void {
  setImmediate(() => {
    if (kicking) {
      again = true;
      return;
    }
    kicking = true;
    const loop = (): void => {
      again = false;
      runApprovedMailSends(db).catch(() => 0).finally(() => {
        if (again) loop();
        else kicking = false;
      });
    };
    loop();
  });
}

/**
 * 승인된(approved) 초안을 보낸다. 보내기 직전에 승인된 요청의 판 · 지문이 지금 초안과 같은지 다시 본다(다르면 보내지 않고 초안으로).
 * 잡은 쪽만 보내므로 여러 곳에서 불러도 한 번. 돌려주는 값: 보내기를 시도한 수.
 */
export async function runApprovedMailSends(db: Db, o: { store?: SecretStore | null; sender?: MailSender | null; only?: string } = {}): Promise<number> {
  let n = 0;
  const rows = o.only ? db.all("SELECT * FROM mail_drafts WHERE id = ? AND status = 'approved'", o.only) : db.all("SELECT * FROM mail_drafts WHERE status = 'approved' ORDER BY updated_at");
  for (const r of rows) {
    const q = db.get("SELECT * FROM mail_send_requests WHERE draft_id = ? AND status = 'approved' ORDER BY decided_at DESC LIMIT 1", r.id);
    if (!q || q.revision !== r.revision || q.content_hash !== contentHash(r)) {
      db.tx(() => {
        if (q) db.run("UPDATE mail_send_requests SET status = 'stale', decided_at = ? WHERE id = ?", now(), q.id);
        db.run("UPDATE mail_drafts SET status = 'draft', updated_at = ? WHERE id = ? AND status = 'approved'", now(), r.id);
      });
      continue;
    }
    if (!claim(db, r, ['approved'], now())) continue;
    n++;
    await deliver(db, r.id, { store: o.store, sender: o.sender, actor: q.actor });
  }
  return n;
}

/** 보내는 중(sending)으로 오래 머문 행 → "보냈는지 모름"(Iris가 보내는 도중 멈췄다). 다시 보내지 않고 확인함에 알린다. 돌려주는 값: 바꾼 수. */
export function recoverStaleSends(db: Db, o: { olderThanMs?: number; at?: number } = {}): number {
  const at = o.at ?? now();
  let n = 0;
  for (const r of db.all("SELECT id FROM mail_drafts WHERE status = 'sending' AND coalesce(send_started_at, updated_at) < ?", at - (o.olderThanMs ?? STALE_SENDING_MS))) {
    const changed = db.run("UPDATE mail_drafts SET status = 'unknown', error_kind = 'other', error = ?, updated_at = ? WHERE id = ? AND status = 'sending'", '보내는 도중 Iris가 멈춰 결과를 알 수 없습니다.', at, r.id).changes;
    if (!changed) continue;
    n++;
    notifyUnknown(db, rowOf(db, r.id), 'Iris가 멈췄습니다(결과를 받기 전에).', 'engine');
  }
  return n;
}

/** 서버가 돌 때: 멈춘 보내기를 "보냈는지 모름"으로 적고, 승인된 것을 보낸다. 돌려주는 함수를 부르면 멈춘다. */
export function startMailSends(db: Db, store?: SecretStore, everyMs = 15_000): () => void {
  if (store) setMailSendRuntime({ store });
  let busy = false;
  const run = () => {
    if (busy) return;
    busy = true;
    try { recoverStaleSends(db); } catch {}
    runApprovedMailSends(db).catch(() => 0).finally(() => { busy = false; });
  };
  const first = setTimeout(run, 2000);
  const timer = setInterval(run, everyMs);
  timer.unref();
  first.unref();
  return () => { clearTimeout(first); clearInterval(timer); };
}
