// 메일(IMAP) 사본과 동기화: 여러 연결 계정의 메일을 한 모양(mail_folders · mail_threads · mail_messages)으로 Iris DB에 둔다.
// 공급자 쪽 일은 메일 어댑터(mail-adapter.ts 규격, imap.ts 구현)가 맡는다. 캘린더 동기화(calendar.ts)와 같은 틀이다.
//
// 동기화 한 번(계정 하나): 메일함 목록을 맞추고(없어진 메일함과 그 메일은 지운다) → 동기화하는 메일함(기본: 받은편지함)마다 변경분을 받아 맞춘다.
//  - 처음에는 최근 것만(설정 mail_recent_days · mail_recent_count). 더 오래된 것은 요청할 때(fetchOlderMail, 머리말만), 본문은 열 때(openMail).
//  - 메일함 하나의 변경분과 표식은 한 트랜잭션에 넣는다. 같은 동기화를 두 번 돌려도 결과가 같다.
//  - 오류: 로그인 실패 → 계정 상태 "로그인 필요" + 확인함에 한 번만 알림(다시 되면 닫힌다). 일시적 → 다음 시도를 미룬다(간격 × 2^(n-1), 최대 4시간).
//          거절 · 그 밖 → 그 메일함(또는 계정)의 결과에 적고 다음 주기에 다시. 한 계정의 실패가 다른 계정을 막지 않는다.
//  - 메일을 켠 계정만 돈다. 캘린더 동기화와 상태 열(mail_*)이 따로다(같은 계정의 캘린더가 되고 메일만 실패할 수 있다).
// 서버의 메일은 바꾸지 않는다(읽음 표시도) — 어댑터가 읽기 전용으로 연다. 여기의 읽음 · 별표는 서버의 표시를 옮겨 적은 것이다.
// 비밀값은 보관소에서 읽어 어댑터에 넘길 뿐, DB · 이벤트 · 오류 글 · 돌려주는 값에 넣지 않는다.
// 화면 · 에이전트에 줄 본문은 글이다: 글 본문이 있으면 그것, HTML만 있으면 htmlToText로 바꾼 것. HTML 원문은 내보내지 않는다.
import type { Db, Row } from '../core/db.ts';
import { IrisError, newId, now, parseJson } from '../core/util.ts';
import { emit } from '../core/events.ts';
import { addInbox } from '../core/tasks.ts';
import { getSettings } from '../core/settings.ts';
import { addTodo, getTodo } from '../core/todos.ts';
import type { SecretStore } from './secrets.ts';
import { CalendarError, ERROR_KIND_KO, type CalendarErrorKind } from './adapter.ts';
import { classifyImapError, type FetchPolicy, type FolderMark, type MailAdapter, type MailAdapterFactory, type MailChangeSet, type RemoteMailbox, type RemoteMessage } from './mail-adapter.ts';
import { ImapMailAdapter, imapAdapterFor, isImapConnection, realImapConnect } from './imap.ts';
import { oauthTokens } from './oauth.ts';
import { fakeMailServerFor } from './fake-imap.ts';
import { attachmentList, bodyNodes, decodePart, htmlToText, isReplySubject, parseHeaderBlock, previewOf, readHeaders, threadSubject, type Address, type MimeNode } from './mime.ts';
import { NEW_MAIL_DAYS, onMailSynced, openSuggestions } from './todo-suggest.ts';
import { connRow, redact } from './calendar.ts';
import { serverText } from './accounts.ts';

const MIN = 60_000;
const DAY = 86_400_000;
const MAX_BACKOFF = 4 * 3_600_000;
/** 글 · HTML 부분 하나에서 받을 최대 바이트. */
export const MAX_TEXT_BYTES = 512 * 1024;
/** 요청할 때 받는 첨부의 최대 크기. 이보다 큰 첨부는 받지 않는다. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

/**
 * 기본 어댑터: 미리 설정이 fake인 계정은 가짜 메일 서버(fake-imap.ts)를 IMAP 연결 자리에 끼운 IMAP 어댑터, 그 밖은 실제 IMAP.
 * 주기 동기화(supports)는 IMAP 서버 · 아이디가 있는 앱 비밀번호 계정과, 공급자를 아는 OAuth 계정(Google — XOAUTH2, 5b단계).
 */
export function defaultMailAdapters(db: Db): MailAdapterFactory {
  return {
    supports: (c) => Boolean(c.mail) && (c.preset === 'fake' || isImapConnection(c)),
    create: ({ connection, secret, store }) => {
      if (connection.preset === 'fake') {
        return new ImapMailAdapter({ host: 'fake', port: 0, security: 'none', user: String(connection.username ?? 'fake'), pass: secret ?? '' }, fakeMailServerFor(db.home, connection.id).connect);
      }
      return imapAdapterFor(connection, secret, realImapConnect, connection.auth === 'oauth' && store ? oauthTokens(db, store, connection) : null);
    },
  };
}

export interface MailSyncResult {
  connection_id: string;
  name: string;
  ok: boolean;
  skipped?: string;
  error?: { kind: string; message: string };
  /** 동기화한 메일함 수. */
  folders: number;
  added: number;
  updated: number;
  removed: number;
  folder_errors: { folder: string; message: string }[];
}

export interface MailSyncOptions {
  at?: number;
  adapters?: MailAdapterFactory;
  actor?: string;
  /** syncMailDue: 이 때 전에 마지막으로 동기화한 계정은 간격과 상관없이 때가 된 것으로 본다(서버가 켜진 뒤 첫 동기화 — 실패 뒤 미루기는 그대로 따른다). */
  since?: number;
}

export function mailPolicy(db: Db, at: number): FetchPolicy {
  const s = getSettings(db);
  return { sinceMs: at - s.mail_recent_days * DAY, maxCount: s.mail_recent_count, maxTextBytes: MAX_TEXT_BYTES };
}

const isInbox = (m: { path: string; specialUse: string | null }) => m.specialUse === '\\Inbox' || m.path.toUpperCase() === 'INBOX';

// ───────────────────────── 메일 하나 → 행 ─────────────────────────

const lc = (s: string | null | undefined) => (s ? s.toLowerCase() : null);

/** 받은 본문 부분 → 글 · HTML · 상태. 본문을 받지 않았으면 null들. */
function bodiesOf(rm: RemoteMessage): { text: string | null; html: string | null; state: string } {
  if (!rm.bodies) return { text: null, html: null, state: 'none' };
  const n = bodyNodes(rm.root);
  const dec = (node: MimeNode) => decodePart(node, rm.parts.get(node.part) ?? Buffer.alloc(0), rm.decoded.has(node.part));
  const texts = n.text.map(dec).filter((t) => t.trim());
  return { text: texts.length ? texts.join('\n\n') : null, html: n.html ? dec(n.html) : null, state: rm.truncated ? 'truncated' : 'full' };
}

function flagCols(flags: readonly string[]): Row {
  const f = new Set(flags.map((x) => x.toLowerCase()));
  return { seen: f.has('\\seen') ? 1 : 0, flagged: f.has('\\flagged') ? 1 : 0, answered: f.has('\\answered') ? 1 : 0, draft: f.has('\\draft') ? 1 : 0, flags: JSON.stringify([...flags].sort()) };
}

/**
 * 대화 묶음 정하기(같은 계정 안에서):
 *  1) 이 메일이 답한 메일(In-Reply-To · References)의 묶음, 2) 이 메일에 답한 메일(먼저 와 있던 답장)의 묶음 — 여럿이면 하나로 합친다.
 *  3) 없으면 답장 · 전달 머리(Re: · Fwd: · 답장: …)가 붙은 제목이거나 답장 머리말이 있을 때 같은 제목의 가장 최근 묶음.
 *  4) 그래도 없으면 새 묶음. (답장 머리가 없는 같은 제목은 우연일 수 있어 묶지 않는다.)
 */
function assignThread(db: Db, connId: string, m: { id: string; message_id: string | null; in_reply_to: string | null; refs: string[]; subject: string }, at: number): string {
  const linked = [...new Set([m.in_reply_to, ...m.refs].filter((x): x is string => Boolean(x)))];
  const found = new Set<string>();
  if (linked.length) {
    for (const r of db.all(`SELECT DISTINCT thread_id FROM mail_messages WHERE connection_id = ? AND thread_id IS NOT NULL AND id != ? AND message_id IN (${linked.map(() => '?').join(',')})`, connId, m.id, ...linked)) found.add(r.thread_id);
  }
  if (m.message_id) {
    for (const r of db.all('SELECT DISTINCT thread_id FROM mail_messages WHERE connection_id = ? AND thread_id IS NOT NULL AND id != ? AND (in_reply_to = ? OR instr(refs, ?) > 0)', connId, m.id, m.message_id, JSON.stringify(m.message_id))) found.add(r.thread_id);
  }
  const key = threadSubject(m.subject);
  if (!found.size && key && (isReplySubject(m.subject) || linked.length)) {
    const t = db.get(
      `SELECT t.id FROM mail_threads t LEFT JOIN mail_messages x ON x.thread_id = t.id WHERE t.connection_id = ? AND t.subject_key = ? GROUP BY t.id ORDER BY max(x.date) DESC, t.created_at DESC LIMIT 1`,
      connId, key,
    );
    if (t) found.add(t.id);
  }
  if (!found.size) {
    const id = newId('mth');
    db.run('INSERT INTO mail_threads (id, connection_id, subject_key, created_at) VALUES (?,?,?,?)', id, connId, key, at);
    return id;
  }
  const ids = [...found];
  const keep = db.get(`SELECT id FROM mail_threads WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY created_at, id LIMIT 1`, ...ids)?.id ?? ids[0]!;
  for (const other of ids) {
    if (other === keep) continue;
    db.run('UPDATE mail_messages SET thread_id = ? WHERE thread_id = ?', keep, other);
    db.run('DELETE FROM mail_threads WHERE id = ?', other);
  }
  // 묶음의 제목 열쇠가 비어 있으면(답장이 먼저 와 제목이 없던 경우 등) 채운다.
  if (key) db.run("UPDATE mail_threads SET subject_key = ? WHERE id = ? AND subject_key = ''", key, keep);
  return keep;
}

/** 소식지 · 광고 머리말이 있는지(할 일 제안이 광고를 거르는 데 쓴다 — todo-suggest.ts). */
export function isBulkHeader(raw: Buffer | string): boolean {
  const h = parseHeaderBlock(raw);
  const one = (k: string) => String(h.get(k)?.[0] ?? '').trim().toLowerCase();
  if (h.has('list-unsubscribe') || h.has('list-id')) return true;
  if (/^(bulk|list|junk)$/.test(one('precedence'))) return true;
  const auto = one('auto-submitted');
  return Boolean(auto && auto !== 'no');
}

/** 서버의 메일 하나를 사본에 넣는다(같은 메일함 · UID가 있으면 덮어쓴다). */
function storeMessage(db: Db, conn: Row, folder: Row, rm: RemoteMessage, at: number): 'added' | 'updated' {
  const h = readHeaders(rm.header);
  const b = bodiesOf(rm);
  const nodes = bodyNodes(rm.root);
  const attachments = attachmentList(nodes.attachments);
  const preview = previewOf(b.text ?? (b.html ? htmlToText(b.html) : ''), 200);
  const fromEmail = lc(h.from[0]?.address ?? null);
  const cols: Row = {
    message_id: h.messageId, in_reply_to: h.inReplyTo, refs: JSON.stringify(h.references),
    from_addr: JSON.stringify(h.from), from_email: fromEmail, to_addr: JSON.stringify(h.to), cc_addr: JSON.stringify(h.cc), reply_to: JSON.stringify(h.replyTo),
    subject: h.subject, date: h.date ?? rm.internalDate ?? at, internal_date: rm.internalDate,
    ...flagCols(rm.flags), preview, body_text: b.text, body_html: b.html, body_state: b.state,
    attachments: JSON.stringify(attachments), structure: JSON.stringify(rm.root), size: rm.size,
    bulk: isBulkHeader(rm.header) ? 1 : 0,
  };
  const cur = db.get('SELECT id, thread_id FROM mail_messages WHERE folder_id = ? AND uid = ?', folder.id, rm.uid);
  const keys = Object.keys(cols);
  if (cur) {
    db.run(`UPDATE mail_messages SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...keys.map((k) => cols[k] ?? null), at, cur.id);
    return 'updated';
  }
  const id = newId('mm');
  db.run(
    `INSERT INTO mail_messages (id, connection_id, folder_id, uid, created_at, updated_at, ${keys.join(', ')}) VALUES (?,?,?,?,?,?,${keys.map(() => '?').join(',')})`,
    id, conn.id, folder.id, rm.uid, at, at, ...keys.map((k) => cols[k] ?? null),
  );
  const thread = assignThread(db, conn.id, { id, message_id: h.messageId, in_reply_to: h.inReplyTo, refs: h.references, subject: h.subject }, at);
  db.run('UPDATE mail_messages SET thread_id = ? WHERE id = ?', thread, id);
  return 'added';
}

/** 메일이 하나도 없는 묶음을 지운다. */
function dropEmptyThreads(db: Db, connId: string): void {
  db.run('DELETE FROM mail_threads WHERE connection_id = ? AND NOT EXISTS (SELECT 1 FROM mail_messages m WHERE m.thread_id = mail_threads.id)', connId);
}

const markOf = (f: Row): FolderMark | null =>
  f.uid_validity ? { uidValidity: String(f.uid_validity), uidNext: Number(f.uid_next ?? 1), highestModseq: f.highest_modseq ?? null, oldestUid: Number(f.oldest_uid ?? f.uid_next ?? 1) } : null;

/** 한 메일함의 변경분을 사본에 맞춘다(표식과 함께 한 트랜잭션). */
function applyChanges(db: Db, conn: Row, folder: Row, cs: MailChangeSet, at: number): { added: number; updated: number; removed: number } {
  return db.tx(() => {
    let added = 0;
    let updated = 0;
    let removed = 0;
    if (cs.reset) removed += db.run('DELETE FROM mail_messages WHERE folder_id = ?', folder.id).changes;
    for (const rm of cs.added) {
      if (storeMessage(db, conn, folder, rm, at) === 'added') added++;
      else updated++;
    }
    for (const f of cs.flags) {
      const cols = flagCols(f.flags);
      const n = db.run('UPDATE mail_messages SET seen = ?, flagged = ?, answered = ?, draft = ?, flags = ?, updated_at = ? WHERE folder_id = ? AND uid = ? AND flags != ?', cols.seen, cols.flagged, cols.answered, cols.draft, cols.flags, at, folder.id, f.uid, cols.flags).changes;
      updated += n;
    }
    for (const uid of cs.vanished) removed += db.run('DELETE FROM mail_messages WHERE folder_id = ? AND uid = ?', folder.id, uid).changes;
    db.run(
      "UPDATE mail_folders SET uid_validity = ?, uid_next = ?, highest_modseq = ?, oldest_uid = ?, has_older = ?, last_sync_at = ?, last_sync_result = 'ok', updated_at = ? WHERE id = ?",
      cs.mark.uidValidity, cs.mark.uidNext, cs.mark.highestModseq, cs.mark.oldestUid, cs.hasOlder ? 1 : 0, at, at, folder.id,
    );
    dropEmptyThreads(db, conn.id);
    return { added, updated, removed };
  });
}

/** 서버의 메일함 목록에 맞춘다. 새 받은편지함은 동기화를 켠다. 없어진 메일함과 그 메일은 지운다. 돌려주는 값: 지운 메일 수. */
function reconcileFolders(db: Db, conn: Row, remote: RemoteMailbox[], at: number): number {
  return db.tx(() => {
    const paths = new Set(remote.map((r) => r.path));
    for (const r of remote) {
      const cur = db.get('SELECT * FROM mail_folders WHERE connection_id = ? AND path = ?', conn.id, r.path);
      const name = isInbox(r) ? '받은편지함' : String(r.name ?? '').trim() || r.path;
      if (!cur) {
        db.run('INSERT INTO mail_folders (id, connection_id, path, name, special_use, delimiter, sync, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', newId('mf'), conn.id, r.path, name, r.specialUse, r.delimiter, isInbox(r) ? 1 : 0, at, at);
      } else if (cur.name !== name || cur.special_use !== r.specialUse) {
        db.run('UPDATE mail_folders SET name = ?, special_use = ?, updated_at = ? WHERE id = ?', name, r.specialUse, at, cur.id);
      }
    }
    let removed = 0;
    for (const f of db.all('SELECT id, path FROM mail_folders WHERE connection_id = ?', conn.id)) {
      if (paths.has(f.path)) continue;
      removed += db.get<{ n: number }>('SELECT count(*) AS n FROM mail_messages WHERE folder_id = ?', f.id)!.n;
      db.run('DELETE FROM mail_folders WHERE id = ?', f.id);
    }
    dropEmptyThreads(db, conn.id);
    return removed;
  });
}

// ───────────────────────── 동기화 ─────────────────────────

const running = new Set<string>();
const loginKey = (id: string) => `mail_login:${id}`;

const toError = (e: unknown): CalendarError => (e instanceof IrisError ? new CalendarError('other', e.message) : classifyImapError(e));

/** 연결 계정 하나의 메일을 동기화한다. 실패해도 던지지 않고 결과에 적는다(찾을 수 없는 계정만 던진다). */
export async function syncMail(db: Db, store: SecretStore, ref: string, opts: MailSyncOptions = {}): Promise<MailSyncResult> {
  const conn = connRow(db, ref);
  const at = opts.at ?? now();
  const actor = opts.actor ?? 'engine';
  const res: MailSyncResult = { connection_id: conn.id, name: conn.name, ok: false, folders: 0, added: 0, updated: 0, removed: 0, folder_errors: [] };
  if (conn.status === 'disabled') return { ...res, skipped: '꺼 둔 계정' };
  if (!conn.mail) return { ...res, skipped: '메일을 쓰지 않는 계정' };
  if (running.has(conn.id)) return { ...res, skipped: '이미 동기화하는 중' };
  running.add(conn.id);
  let secret: string | null = null;
  let adapter: MailAdapter | null = null;
  // 할 일 제안이 "새로 온 메일"로 볼 것(todo-suggest.ts): 이어 받은 메일함은 지난 UIDNEXT 이상(보낸 날짜와 상관없이),
  // 처음 받거나 판이 바뀐 메일함은 보낸 때가 최근 NEW_MAIL_DAYS일 안인 것.
  const fresh = new Set<string>();
  try {
    secret = store.get(conn.id);
    adapter = (opts.adapters ?? defaultMailAdapters(db)).create({ connection: conn, secret, store });
    const remote = await adapter.listMailboxes();
    res.removed += reconcileFolders(db, conn, remote, at);
    const policy = mailPolicy(db, at);
    for (const folder of db.all('SELECT * FROM mail_folders WHERE connection_id = ? AND sync = 1 ORDER BY path', conn.id)) {
      res.folders++;
      try {
        const known = db.all<{ uid: number }>('SELECT uid FROM mail_messages WHERE folder_id = ?', folder.id).map((r) => r.uid);
        const prev = markOf(folder);
        const cs = await adapter.fetchChanges(folder.path, prev, known, policy);
        const n = applyChanges(db, conn, folder, cs, at);
        if (n.added) {
          const cont = prev && !cs.reset && prev.uidValidity === String(cs.mark.uidValidity);
          const ids = cont
            ? db.all('SELECT id FROM mail_messages WHERE folder_id = ? AND created_at = ? AND uid >= ?', folder.id, at, prev.uidNext)
            : db.all('SELECT id FROM mail_messages WHERE folder_id = ? AND created_at = ? AND coalesce(date, internal_date, 0) >= ?', folder.id, at, at - NEW_MAIL_DAYS * 86_400_000);
          for (const r of ids) fresh.add(r.id);
        }
        res.added += n.added;
        res.updated += n.updated;
        res.removed += n.removed;
      } catch (e) {
        const ce = toError(e);
        // 로그인 실패 · 일시적 오류는 계정 전체의 일이다. 끝난 메일함은 이미 저장됐다.
        if (ce.kind === 'auth' || ce.kind === 'transient') throw ce;
        const message = redact(ce.message, secret);
        db.run('UPDATE mail_folders SET last_sync_at = ?, last_sync_result = ?, updated_at = ? WHERE id = ?', at, message, at, folder.id);
        res.folder_errors.push({ folder: folder.name, message });
      }
    }
    onSuccess(db, conn, res, at, actor);
    res.ok = true;
  } catch (e) {
    const ce = toError(e);
    res.error = { kind: ce.kind, message: redact(ce.message, secret) };
    onFailure(db, conn, ce.kind, res.error.message, at, actor);
    if (res.added + res.updated + res.removed > 0) emitSynced(db, conn, res, actor);
  } finally {
    await adapter?.close();
    running.delete(conn.id);
  }
  // 이번에 새로 들어온 메일에 할 일 제안을 붙인다(11단계, todo-suggest.ts). 실패해도 동기화 결과는 그대로다.
  if (res.added > 0) {
    try {
      onMailSynced(db, conn.id, at, fresh);
    } catch (e) {
      emit(db, { type: 'mail.todo_suggest_failed', actor: 'engine', message: `할 일 제안을 붙이지 못함: ${conn.name} — ${(e as Error).message.slice(0, 200)}`, data: { connection_id: conn.id } });
    }
  }
  return res;
}

function emitSynced(db: Db, conn: Row, res: MailSyncResult, actor: string): void {
  emit(db, { type: 'mail.synced', actor, message: `메일 동기화: ${conn.name} (더함 ${res.added} · 고침 ${res.updated} · 지움 ${res.removed})`, data: { connection_id: conn.id, added: res.added, updated: res.updated, removed: res.removed } });
}

function onSuccess(db: Db, conn: Row, res: MailSyncResult, at: number, actor: string): void {
  const error = res.folder_errors.length ? res.folder_errors.map((e) => `${e.folder}: ${e.message}`).join(' / ').slice(0, 300) : null;
  db.tx(() => {
    // 같은 계정의 캘린더 로그인이 아직 실패 중이면 "로그인 필요"를 남긴다(같은 비밀값을 쓴다).
    db.run(
      "UPDATE connections SET status = CASE WHEN status = 'disabled' THEN status WHEN calendar = 1 AND login_failed = 1 THEN 'login_required' ELSE 'ok' END, mail_sync_failures = 0, mail_sync_next_at = NULL, mail_last_sync_at = ?, mail_last_sync_error = ?, mail_login_notified = 0, mail_login_failed = 0 WHERE id = ?",
      at, error, conn.id,
    );
    const closed = db.run("UPDATE inbox SET status = 'resolved', resolution = 'recovered', resolved_by = 'engine', resolved_at = ? WHERE dedupe_key = ? AND status = 'pending'", at, loginKey(conn.id)).changes;
    if (conn.mail_login_failed || closed) emit(db, { type: 'mail.login_ok', actor, message: `메일 로그인이 다시 됨: ${conn.name}`, data: { connection_id: conn.id } });
  });
  if (res.added + res.updated + res.removed > 0) emitSynced(db, conn, res, actor);
}

function onFailure(db: Db, conn: Row, kind: string, message: string, at: number, actor: string): void {
  const interval = getSettings(db).mail_sync_min * MIN;
  db.tx(() => {
    if (kind === 'auth') {
      db.run("UPDATE connections SET status = CASE WHEN status = 'disabled' THEN status ELSE 'login_required' END, mail_login_failed = 1, mail_sync_failures = 0, mail_sync_next_at = NULL, mail_last_sync_at = ?, mail_last_sync_error = ? WHERE id = ?", at, message, conn.id);
      // 실패가 이어지는 동안 한 번만 알린다. 다시 되거나 비밀값을 새로 넣으면 mail_login_notified가 0으로 돌아간다.
      if (!conn.mail_login_notified) {
        db.run('UPDATE connections SET mail_login_notified = 1 WHERE id = ?', conn.id);
        emit(db, { type: 'mail.login_required', actor, message: `메일 로그인 필요: ${conn.name} — ${message}`, data: { connection_id: conn.id } });
        addInbox(db, {
          kind: 'mail_login',
          title: `메일 로그인 필요: ${conn.name}`,
          body: conn.auth === 'oauth'
            ? `연결 계정 "${conn.name}"의 메일 로그인이 더 이상 받아들여지지 않습니다(${message}).\nGoogle 계정에서 접근을 취소했거나 비밀번호를 바꿔 토큰이 폐기됐을 수 있습니다. \`iris connect login "${conn.name}"\`(또는 연결 계정 화면의 "로그인")으로 다시 로그인하면 다음 동기화 때 이어서 합니다.\n그동안 이 계정의 메일 주기 동기화는 쉽니다. 이미 가져온 메일은 그대로 보입니다.`
            : `연결 계정 "${conn.name}"의 메일 서버(IMAP)가 로그인을 받지 않았습니다(${message}).\n앱 비밀번호가 틀렸거나 만료됐을 수 있고, 서비스 설정에서 IMAP 사용을 켜야 할 수도 있습니다. 새로 발급해 \`iris connect secret "${conn.name}"\`으로 넣으면 다음 동기화 때 이어서 합니다.\n그동안 이 계정의 메일 주기 동기화는 쉽니다. 이미 가져온 메일은 그대로 보입니다.`,
          options: [{ id: 'ok', label: '확인', effect: '알림만 닫습니다. 비밀값을 다시 넣기 전까지 이 계정의 메일은 동기화하지 않고, 다시 알리지도 않습니다.' }],
          dedupe_key: loginKey(conn.id),
        }, actor);
      }
      return;
    }
    if (kind === 'transient') {
      const n = (conn.mail_sync_failures ?? 0) + 1;
      const delay = Math.min(interval * 2 ** (n - 1), Math.max(MAX_BACKOFF, interval));
      db.run('UPDATE connections SET mail_sync_failures = ?, mail_sync_next_at = ?, mail_last_sync_at = ?, mail_last_sync_error = ? WHERE id = ?', n, at + delay, at, message, conn.id);
    } else {
      db.run('UPDATE connections SET mail_sync_failures = 0, mail_sync_next_at = NULL, mail_last_sync_at = ?, mail_last_sync_error = ? WHERE id = ?', at, message, conn.id);
    }
    if (conn.mail_last_sync_error !== message) emit(db, { type: 'mail.sync_failed', actor, message: `메일 동기화 실패: ${conn.name} — ${message}`, data: { connection_id: conn.id, kind } });
  });
}

/** 주기 실행에서 돌 계정: 메일을 켜고, 꺼 두지 않았고, 로그인 실패를 알린 채 비밀값을 다시 넣지 않은 것이 아니며, 어댑터가 있는 것. */
function eligible(db: Db, factory: MailAdapterFactory): Row[] {
  return db.all("SELECT * FROM connections WHERE mail = 1 AND status != 'disabled' AND (mail_login_failed = 0 OR mail_login_notified = 0) ORDER BY name").filter((c) => factory.supports(c));
}

/** 간격(설정 mail_sync_min)이 된 계정을 차례로 동기화한다. 한 계정의 실패는 다른 계정을 막지 않는다. */
export async function syncMailDue(db: Db, store: SecretStore, opts: MailSyncOptions = {}): Promise<MailSyncResult[]> {
  const at = opts.at ?? now();
  const interval = getSettings(db).mail_sync_min * MIN;
  const factory = opts.adapters ?? defaultMailAdapters(db);
  const out: MailSyncResult[] = [];
  for (const c of eligible(db, factory)) {
    const retryLogin = c.mail_login_failed && !c.mail_login_notified;
    const stale = c.mail_last_sync_at == null || c.mail_last_sync_at + interval <= at || (opts.since != null && c.mail_last_sync_at < opts.since);
    const due = retryLogin || (c.mail_sync_failures > 0 && c.mail_sync_next_at ? c.mail_sync_next_at <= at : stale);
    if (!due) continue;
    try {
      out.push(await syncMail(db, store, c.id, { ...opts, at, adapters: factory }));
    } catch (e) {
      out.push({ connection_id: c.id, name: c.name, ok: false, error: { kind: 'other', message: (e as Error).message.slice(0, 300) }, folders: 0, added: 0, updated: 0, removed: 0, folder_errors: [] });
    }
  }
  return out;
}

/** 손으로 하는 동기화: 계정을 주면 그것만, 없으면 메일을 켠 켜 둔 계정 모두(간격 · 로그인 필요와 상관없이). */
export async function syncMailNow(db: Db, store: SecretStore, ref?: string | null, opts: MailSyncOptions = {}): Promise<MailSyncResult[]> {
  if (ref) return [await syncMail(db, store, ref, opts)];
  const factory = opts.adapters ?? defaultMailAdapters(db);
  const out: MailSyncResult[] = [];
  for (const c of db.all("SELECT id FROM connections WHERE mail = 1 AND status != 'disabled' ORDER BY name")) out.push(await syncMail(db, store, c.id, { ...opts, adapters: factory }));
  return out;
}

/**
 * 서버가 돌 때 주기 동기화를 건다. 돌려주는 함수를 부르면 멈춘다.
 * 켜진 뒤 처음에는 켜지기 전에 동기화한 계정을 간격을 기다리지 않고 한 번 돈다(꺼져 있던 동안 온 메일 — 아침 요약이 이것을 기다린다).
 */
export function startMailSync(db: Db, store: SecretStore, everyMs = 30_000): () => void {
  let busy = false;
  const startedAt = now();
  const run = (): void => {
    if (busy) return;
    busy = true;
    syncMailDue(db, store, { since: startedAt })
      .catch((e) => { try { emit(db, { type: 'mail.sync_failed', actor: 'engine', message: `메일 주기 동기화 오류: ${(e as Error).message.slice(0, 250)}`, data: {} }); } catch {} })
      .finally(() => { busy = false; });
  };
  const first = setTimeout(run, 5000);
  const timer = setInterval(run, everyMs);
  timer.unref();
  first.unref();
  return () => { clearTimeout(first); clearInterval(timer); };
}

// ───────────────────────── 요청할 때: 오래된 것 · 본문 · 첨부 ─────────────────────────

/** 한 어댑터로 일을 하고 닫는다. 오류는 비밀값을 지운 IrisError로. */
async function withAdapter<T>(db: Db, store: SecretStore, conn: Row, fn: (a: MailAdapter) => Promise<T>, adapters?: MailAdapterFactory): Promise<T> {
  if (conn.status === 'disabled') throw new IrisError('disabled', `꺼 둔 연결 계정입니다: ${conn.name}`, 409);
  let secret: string | null = null;
  let a: MailAdapter | null = null;
  try {
    secret = store.get(conn.id);
    a = (adapters ?? defaultMailAdapters(db)).create({ connection: conn, secret, store });
    return await fn(a);
  } catch (e) {
    if (e instanceof IrisError) throw e;
    const ce = classifyImapError(e);
    throw new IrisError(`mail_${ce.kind}`, `메일 서버에서 가져오지 못했습니다 — ${ERROR_KIND_KO[ce.kind]}: ${redact(ce.message, secret)}`, ce.kind === 'rejected' ? 409 : 502);
  } finally {
    await a?.close();
  }
}

/** 사본보다 오래된 메일을 count통 더 가져온다(머리말 · 구조만 — 본문은 열 때). 동기화하는 메일함마다. */
export async function fetchOlderMail(db: Db, store: SecretStore, ref: string, opts: { count?: number; at?: number; adapters?: MailAdapterFactory; actor?: string } = {}): Promise<{ added: number; has_older: boolean }> {
  const conn = connRow(db, ref);
  if (!conn.mail) throw new IrisError('bad_args', `메일을 쓰지 않는 계정입니다: ${conn.name}`);
  const at = opts.at ?? now();
  const count = clampInt(opts.count, 100, 1, 1000);
  let added = 0;
  let hasOlder = false;
  await withAdapter(db, store, conn, async (a) => {
    for (const folder of db.all('SELECT * FROM mail_folders WHERE connection_id = ? AND sync = 1 ORDER BY path', conn.id)) {
      const mark = markOf(folder);
      if (!mark) continue;
      const r = await a.fetchOlder(folder.path, mark, count);
      db.tx(() => {
        for (const rm of r.added) if (storeMessage(db, conn, folder, rm, at) === 'added') added++;
        db.run('UPDATE mail_folders SET oldest_uid = ?, has_older = ?, updated_at = ? WHERE id = ?', r.oldestUid, r.hasOlder ? 1 : 0, at, folder.id);
      });
      hasOlder ||= r.hasOlder;
    }
  }, opts.adapters);
  if (added) emit(db, { type: 'mail.synced', actor: opts.actor ?? 'user', message: `오래된 메일 가져옴: ${conn.name} (${added}통)`, data: { connection_id: conn.id, added, updated: 0, removed: 0 } });
  return { added, has_older: hasOlder };
}

function rowOf(db: Db, id: string): Row {
  const r = db.get(`${MSG_SELECT} WHERE m.id = ?`, String(id ?? ''));
  if (!r) throw new IrisError('not_found', `메일을 찾을 수 없습니다: ${id}`, 404);
  return r;
}

/** 메일을 연다: 본문을 아직 가져오지 않았으면 서버에서 가져와 사본에 넣는다. 가져오지 못하면 body_error에 까닭을 적고 사본만 보인다. */
export async function openMail(db: Db, store: SecretStore, id: string, opts: { adapters?: MailAdapterFactory } = {}): Promise<Row> {
  const r = rowOf(db, id);
  if (r.body_state !== 'none') return getMail(db, r.id);
  try {
    const conn = connRow(db, r.connection_id);
    const rm = await withAdapter(db, store, conn, (a) => a.fetchBody(r.folder_path, String(r.folder_uid_validity), r.uid, MAX_TEXT_BYTES), opts.adapters);
    if (!rm) return { ...getMail(db, r.id), body_error: '서버에 이 메일이 없습니다(지워졌을 수 있음). 다음 동기화 때 사본에서도 빠집니다.' };
    const b = bodiesOf(rm);
    const att = attachmentList(bodyNodes(rm.root).attachments);
    db.run(
      'UPDATE mail_messages SET body_text = ?, body_html = ?, body_state = ?, preview = ?, attachments = ?, structure = ?, updated_at = ? WHERE id = ?',
      b.text, b.html, b.state, previewOf(b.text ?? (b.html ? htmlToText(b.html) : ''), 200), JSON.stringify(att), JSON.stringify(rm.root), now(), r.id,
    );
    return getMail(db, r.id);
  } catch (e) {
    return { ...getMail(db, r.id), body_error: (e as Error).message };
  }
}

/** 첨부 하나를 서버에서 받는다(요청할 때만, MAX_ATTACHMENT_BYTES까지). 목록에 있는 첨부만. */
export async function mailAttachment(db: Db, store: SecretStore, id: string, part: string, opts: { adapters?: MailAdapterFactory } = {}): Promise<{ name: string; type: string; data: Buffer }> {
  const r = rowOf(db, id);
  const att = parseJson<Row[]>(r.attachments, []).find((a) => a.part === String(part));
  if (!att) throw new IrisError('not_found', `이 메일에 그 첨부가 없습니다: ${part}`, 404);
  const conn = connRow(db, r.connection_id);
  const data = await withAdapter(db, store, conn, (a) => a.fetchPart(r.folder_path, String(r.folder_uid_validity), r.uid, att.part, MAX_ATTACHMENT_BYTES), opts.adapters);
  if (!data) throw new IrisError('not_found', '서버에 이 첨부가 없습니다(메일이 지워졌을 수 있음).', 404);
  return { name: String(att.name), type: String(att.type || 'application/octet-stream'), data };
}

// ───────────────────────── 조회 ─────────────────────────

const MSG_SELECT = `SELECT m.*, n.name AS connection_name, n.username AS connection_username, f.path AS folder_path, f.name AS folder_name, f.uid_validity AS folder_uid_validity
  FROM mail_messages m JOIN connections n ON n.id = m.connection_id JOIN mail_folders f ON f.id = m.folder_id`;

export const addressText = (a: Address | null | undefined): string => (!a ? '' : a.name && a.address ? `${a.name} <${a.address}>` : (a.address ?? a.name ?? ''));

/** 목록에 보일 모양(본문 없이). */
function listView(r: Row): Row {
  const from = parseJson<Address[]>(r.from_addr, []);
  const att = parseJson<Row[]>(r.attachments, []).filter((a) => !a.inline);
  return {
    id: r.id, connection_id: r.connection_id, connection_name: r.connection_name, folder_id: r.folder_id, folder_path: r.folder_path, folder_name: r.folder_name,
    uid: r.uid, thread_id: r.thread_id, message_id: r.message_id,
    subject: r.subject, from: from[0] ?? null, from_text: addressText(from[0]), from_email: r.from_email,
    to: parseJson<Address[]>(r.to_addr, []), date: r.date,
    seen: Boolean(r.seen), flagged: Boolean(r.flagged), answered: Boolean(r.answered),
    preview: r.preview, has_attachments: att.length > 0, attachment_count: att.length, size: r.size, body_state: r.body_state,
  };
}

/** 화면 · 에이전트에 보일 본문: 글 본문이 있으면 그것, HTML만 있으면 글로 바꾼 것. HTML 원문은 내보내지 않는다. */
export function displayBody(r: Row): { body: string | null; source: 'text' | 'html' | null } {
  if (r.body_text && String(r.body_text).trim()) return { body: String(r.body_text), source: 'text' };
  if (r.body_html) return { body: htmlToText(String(r.body_html)), source: 'html' };
  return { body: null, source: null };
}

/** 메일 하나 자세히(사본에 있는 것만 — 서버에 묻지 않는다). 본문은 글로(displayBody), 같은 묶음의 메일 · 이 메일에서 만든 할 일을 붙인다. */
export function getMail(db: Db, id: string): Row {
  const r = rowOf(db, id);
  const d = displayBody(r);
  const thread = r.thread_id ? db.all(`${MSG_SELECT} WHERE m.thread_id = ? ORDER BY m.date, m.id`, r.thread_id).map(listView) : [listView(r)];
  return {
    ...listView(r),
    in_reply_to: r.in_reply_to, references: parseJson<string[]>(r.refs, []),
    cc: parseJson<Address[]>(r.cc_addr, []), reply_to: parseJson<Address[]>(r.reply_to, []),
    body: d.body, body_source: d.source, has_html: Boolean(r.body_html), truncated: r.body_state === 'truncated',
    attachments: parseJson<Row[]>(r.attachments, []),
    thread,
    todos: db.all("SELECT id, title, status FROM todos WHERE mail_message_id = ? ORDER BY created_at", r.id),
    todo_suggestion: openSuggestions(db, [r.id]).get(r.id) ?? null,
  };
}

/** 개수 · 자리 값: 숫자가 아니면(NaN · 글자 · 무한) 기본값, 그 밖은 정수로 내려 [lo, hi]로 묶는다. */
function clampInt(v: unknown, def: number, lo: number, hi: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : def;
  return Math.min(Math.max(lo, n), hi);
}

export interface MailQuery {
  /** 연결 계정(이름 또는 ID). */
  account?: string | null;
  unread?: boolean;
  /** 보낸이 주소 또는 이름의 일부. */
  from?: string | null;
  /** 낱말이 모두 들어간 메일(제목 · 보낸이 · 받는이 · 본문). */
  q?: string | null;
  /** 이때(UTC ms) 이후 · 이전(보낸 때). */
  since?: number | null;
  until?: number | null;
  thread?: string | null;
  folder?: string | null;
  limit?: number;
  offset?: number;
}

/** 여러 계정의 메일을 한 목록으로(최신 순). */
export function listMail(db: Db, q: MailQuery = {}): Row[] {
  const where: string[] = [];
  const params: any[] = [];
  if (q.account) {
    where.push('m.connection_id = ?');
    params.push(connRow(db, q.account).id);
  }
  if (q.unread) where.push('m.seen = 0');
  if (q.from && String(q.from).trim()) {
    where.push('instr(lower(m.from_addr), ?) > 0');
    params.push(String(q.from).trim().toLowerCase());
  }
  for (const w of String(q.q ?? '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8)) {
    where.push("(instr(lower(m.subject), ?) > 0 OR instr(lower(m.from_addr), ?) > 0 OR instr(lower(m.to_addr), ?) > 0 OR instr(lower(m.cc_addr), ?) > 0 OR instr(lower(coalesce(m.body_text, m.preview, '')), ?) > 0)");
    params.push(w, w, w, w, w);
  }
  if (q.since != null && Number.isFinite(q.since)) {
    where.push('m.date >= ?');
    params.push(q.since);
  }
  if (q.until != null && Number.isFinite(q.until)) {
    where.push('m.date < ?');
    params.push(q.until);
  }
  if (q.thread) {
    where.push('m.thread_id = ?');
    params.push(q.thread);
  }
  if (q.folder) {
    where.push('(m.folder_id = ? OR f.path = ?)');
    params.push(q.folder, q.folder);
  }
  const limit = clampInt(q.limit, 200, 1, 2000);
  const offset = clampInt(q.offset, 0, 0, Number.MAX_SAFE_INTEGER);
  const rows = db.all(`${MSG_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY m.date DESC, m.id DESC LIMIT ? OFFSET ?`, ...params, limit, offset).map(listView);
  // 할 일 제안(11단계): 열린 제안이 있는 메일에 붙인다(없으면 null).
  const sug = openSuggestions(db, rows.map((m) => m.id));
  return rows.map((m) => ({ ...m, todo_suggestion: sug.get(m.id) ?? null }));
}

/** 대화 묶음 목록: 마지막 메일이 최신인 순. 거르기는 listMail과 같다(거른 메일이 든 묶음만, 수도 거른 것 기준). */
export function listThreads(db: Db, q: MailQuery = {}): Row[] {
  const rows = listMail(db, { ...q, limit: 2000, offset: 0 });
  const out = new Map<string, Row>();
  for (const m of rows) {
    const key = m.thread_id ?? m.id;
    const t = out.get(key);
    if (!t) {
      out.set(key, { id: key, connection_id: m.connection_id, connection_name: m.connection_name, subject: m.subject, latest: m, latest_at: m.date, count: 1, unread: m.seen ? 0 : 1, has_attachments: m.has_attachments, flagged: m.flagged, participants: [m.from?.name || m.from?.address].filter(Boolean) });
      continue;
    }
    t.count++;
    if (!m.seen) t.unread++;
    t.has_attachments ||= m.has_attachments;
    t.flagged ||= m.flagged;
    const who = m.from?.name || m.from?.address;
    if (who && !t.participants.includes(who)) t.participants.push(who);
  }
  const limit = clampInt(q.limit, 200, 1, 2000);
  return [...out.values()].slice(0, limit);
}

/** 계정별 메일함(동기화 여부 · 표식 · 메일 수). */
export function listFolders(db: Db, opts: { account?: string | null } = {}): Row[] {
  const conn = opts.account ? connRow(db, opts.account) : null;
  return db.all(
    `SELECT f.id, f.connection_id, n.name AS connection_name, f.path, f.name, f.special_use, f.sync, f.has_older, f.last_sync_at, f.last_sync_result,
       (SELECT count(*) FROM mail_messages m WHERE m.folder_id = f.id) AS message_count, (SELECT count(*) FROM mail_messages m WHERE m.folder_id = f.id AND m.seen = 0) AS unread_count
     FROM mail_folders f JOIN connections n ON n.id = f.connection_id ${conn ? 'WHERE f.connection_id = ?' : ''} ORDER BY n.name COLLATE NOCASE, f.sync DESC, f.path`,
    ...(conn ? [conn.id] : []),
  ).map((f) => ({ ...f, sync: Boolean(f.sync), has_older: Boolean(f.has_older) }));
}

// ───────────────────────── 메일에서 할 일 ─────────────────────────

const fmtDate = (ms: number | null) => (ms ? new Date(ms).toLocaleString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '');

/** 메일에서 할 일을 만든다(그 메일과 연결). 제목을 주지 않으면 메일 제목. */
export function todoFromMail(db: Db, id: string, actor: string, opts: { title?: string | null; due?: string | null; note?: string | null } = {}): Row {
  const r = rowOf(db, id);
  const from = addressText(parseJson<Address[]>(r.from_addr, [])[0]);
  const title = String(opts.title ?? '').trim() || String(r.subject ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 300) || `(제목 없음) ${from} 메일`;
  const note = [String(opts.note ?? '').trim(), `메일: ${r.subject || '(제목 없음)'} — ${from}${r.date ? ` · ${fmtDate(r.date)}` : ''} [${r.connection_name}]`].filter(Boolean).join('\n');
  const t = addTodo(db, { title, note, due: opts.due ?? null }, actor);
  db.run('UPDATE todos SET mail_message_id = ? WHERE id = ?', r.id, t.id);
  // 이 메일에 열린 할 일 제안이 있었으면 받아들인 것으로 둔다(같은 일을 두 번 제안하지 않게).
  db.run("UPDATE mail_todo_suggestions SET status = 'accepted', todo_id = ?, decided_at = ?, decided_by = ? WHERE mail_message_id = ? AND status = 'open'", t.id, now(), actor, r.id);
  emit(db, { type: 'todo.updated', actor, message: `할 일을 메일과 연결: ${t.title}`, data: { todo_id: t.id, mail_message_id: r.id } });
  return getTodo(db, t.id);
}

// ───────────────────────── 연결 확인 ─────────────────────────

export interface MailTestResult {
  ok: boolean;
  connection_id: string;
  name: string;
  server: string | null;
  mailboxes: { path: string; name: string; special_use: string | null }[];
  error?: { kind: CalendarErrorKind; kind_ko: string; message: string; next: string };
}

function nextStep(kind: CalendarErrorKind, conn: Row): string {
  const n = conn.name;
  if (conn.auth === 'oauth') {
    if (kind === 'auth') return `다시 로그인하세요: iris connect login "${n}" (또는 연결 계정 화면의 "로그인"). 로그인 때 메일 권한에 동의해야 합니다(메일을 켠 계정만 메일 권한을 요청합니다).`;
    if (kind === 'transient') return '네트워크를 확인하고 잠시 뒤 다시 하세요(Google 로그인 서버 또는 메일 서버에 닿지 못했습니다).';
    return `OAuth 클라이언트 설정(iris connect oauth-client google --show)과 계정 설정(iris connect show "${n}")을 확인하세요(위 오류 글).`;
  }
  if (kind === 'auth') return `아이디와 앱 비밀번호를 확인하고, 서비스의 메일 설정에서 IMAP 사용을 켰는지 보세요. 새로 넣기: iris connect secret "${n}" (아이디: iris connect set "${n}" --user <아이디>)`;
  if (kind === 'transient') return `서버 주소 · 포트와 네트워크를 확인하고 잠시 뒤 다시 하세요: iris connect show "${n}" · iris connect set "${n}" --imap <호스트>[:<포트>]`;
  if (kind === 'rejected') return '서버가 거절했습니다. 이 계정에 메일(IMAP) 권한이 있는지, 서비스 설정에서 IMAP 접근을 켰는지 확인하세요.';
  return `설정을 확인하세요(위 오류 글): iris connect show "${n}". 서버 주소가 IMAP 서버가 맞는지, 보안 방식(tls · starttls)이 맞는지 확인하세요.`;
}

/** 메일 접속 확인: 그 계정으로 실제로 로그인해 메일함 목록까지 가져와 본다(DB는 바꾸지 않는다). 결과 · 오류 글에 비밀값이 없다. */
export async function testMailConnection(db: Db, store: SecretStore, ref: string, opts: { adapters?: MailAdapterFactory } = {}): Promise<MailTestResult> {
  const conn = connRow(db, ref);
  return testMailShape(db, conn, () => store.get(conn.id), { adapters: opts.adapters, store });
}

/**
 * 메일 접속 확인의 몸통: 계정 모양(저장된 행이든, 아직 저장하지 않은 모양이든)과 비밀값 읽기로 IMAP 로그인 · 메일함 목록까지.
 * DB · 보관소에 아무것도 쓰지 않는다. 한 번에 추가(quick-add.ts)는 store 없이 부른다(앱 비밀번호 계정은 받은 secret으로 붙는다).
 */
export async function testMailShape(db: Db, conn: Row, readSecret: () => string | null, opts: { adapters?: MailAdapterFactory; store?: SecretStore } = {}): Promise<MailTestResult> {
  const store = opts.store;
  const res: MailTestResult = { ok: false, connection_id: conn.id, name: conn.name, server: conn.preset !== 'fake' ? serverText(conn, 'imap') : null, mailboxes: [] };
  const fail = (kind: CalendarErrorKind, message: string, secret: string | null): MailTestResult => ({ ...res, error: { kind, kind_ko: ERROR_KIND_KO[kind], message: redact(message, secret), next: nextStep(kind, conn) } });
  if (!conn.mail) return fail('other', `이 계정은 메일을 쓰지 않습니다. 켜려면: iris connect set "${conn.name}" --mail on`, null);
  let secret: string | null = null;
  let a: MailAdapter | null = null;
  try {
    secret = readSecret();
    a = (opts.adapters ?? defaultMailAdapters(db)).create({ connection: conn, secret, store });
    const boxes = await a.listMailboxes();
    return { ...res, ok: true, mailboxes: boxes.map((b) => ({ path: b.path, name: b.name, special_use: b.specialUse })) };
  } catch (e) {
    const ce = toError(e);
    return fail(ce.kind, ce.message, secret);
  } finally {
    await a?.close();
  }
}

/** 실패 종류별로 사람이 다음에 할 일(로그인 직후 첫 동기화의 결과에도 쓴다 — signin-sync.ts). */
export { nextStep as mailNextStep };
