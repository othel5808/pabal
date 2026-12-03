// IMAP 메일 어댑터: 앱 비밀번호로 로그인하는 IMAP 서버(Naver · Gmail 앱 비밀번호 등)의 메일을 읽는다. 어댑터 규격은 mail-adapter.ts.
//
// imapflow(2.12.2)를 부르는 곳은 realImapConnect 하나뿐이다. 어댑터는 그것이 돌려주는 좁은 연결(ImapConn)만 쓴다.
// 시험은 이 자리에 가짜 연결(fake-imap.ts)을 끼워 어댑터의 로직(처음 범위 · 증분 · 표식 · 지워짐 · 오류 가름)을 돌린다 —
// 그래서 realImapConnect 자체(imapflow 호출)는 그 시험으로는 확인되지 않는다. test/imap-wire.test.ts가 node:net 가짜 서버로 접속 한 번을 태우고,
// 나머지는 타입 검사와 사용자의 `iris connect test <계정>`(실제 계정)으로 확인한다.
//
// 읽기만 한다:
//  - 메일함은 늘 읽기 전용(EXAMINE)으로 연다(mailboxOpen readOnly).
//  - 본문 · 머리말은 imapflow가 BODY.PEEK로 받는다 → 서버의 "읽음" 표시가 바뀌지 않는다.
//  - ImapConn에는 표시 바꾸기 · 지우기 · 옮기기 · 넣기가 아예 없다.
// 처음에는 최근 것만(정책: 기간 · 개수), 그 뒤로는 표식으로 증분: 새 메일(UIDNEXT 뒤), 바뀐 표시(CONDSTORE면 CHANGEDSINCE, 아니면 통째로 견줌),
// 지워진 것(가진 범위의 UID 목록 견줌). 메일함의 판(UIDVALIDITY)이 바뀌면 처음부터.
// 본문은 글 · HTML 부분만 한도까지 받고, 첨부 내용은 요청할 때만(크기 한도 안에서) 받는다.
// 비밀값: 접속할 때 imapflow에 넘길 뿐 로그 · 오류 글에 넣지 않는다(imapflow 기록은 끈다).
// OAuth 계정(5b단계 — Google): 앱 비밀번호 대신 접근 토큰으로 로그인한다(imapflow의 auth.accessToken → AUTHENTICATE XOAUTH2 또는 OAUTHBEARER).
// 서버가 토큰을 받지 않으면 한 번만 갱신해 다시 접속한다(oauth.ts). 갱신이 거절되면 로그인 실패(auth), 공급자에 닿지 못하면 일시적.
import { ImapFlow } from 'imapflow';
import type { Row } from '../core/db.ts';
import { CalendarError } from './adapter.ts';
import { classifyImapError, type FetchPolicy, type FolderMark, type MailAdapter, type MailChangeSet, type RemoteMailbox, type RemoteMessage } from './mail-adapter.ts';
import { bodyNodes, decodeTransfer, normalizeParams, type MimeNode } from './mime.ts';
import type { Security } from './accounts.ts';
import { providerOf, type TokenSource } from './oauth.ts';

// ───────────────────────── 경계: 좁은 IMAP 연결 ─────────────────────────

export interface ImapConnOptions {
  host: string;
  port: number;
  security: Security;
  user: string;
  pass: string;
  /** OAuth 접근 토큰. 주면 pass 대신 이것으로 로그인한다(XOAUTH2). */
  accessToken?: string;
  /** 접속 · 응답 시간 한도(ms). */
  timeoutMs?: number;
}

/** imapflow의 BODYSTRUCTURE 모양(필요한 것만). 맨 위에는 part가 없다. */
export interface ImapStructure {
  part?: string;
  type: string;
  parameters?: Record<string, string>;
  id?: string;
  encoding?: string;
  size?: number;
  disposition?: string;
  dispositionParameters?: Record<string, string>;
  childNodes?: ImapStructure[];
}

export interface ImapFetched {
  uid: number;
  flags?: Set<string>;
  size?: number;
  internalDate?: Date | string;
  bodyStructure?: ImapStructure;
  headers?: Buffer;
  bodyParts?: Map<string, Buffer>;
  /** BINARY로 받아 전송 인코딩이 이미 풀린 부분. */
  binaryParts?: Set<string>;
  modseq?: bigint;
}

export interface ImapFetchQuery {
  uid: true;
  flags?: boolean;
  size?: boolean;
  internalDate?: boolean;
  bodyStructure?: boolean;
  headers?: boolean;
  bodyParts?: { key: string; maxLength?: number }[];
}

export interface ImapBox {
  uidValidity: bigint;
  uidNext: number;
  highestModseq?: bigint;
  exists: number;
}

export interface ImapListed {
  path: string;
  name: string;
  delimiter?: string;
  specialUse?: string;
  flags?: Set<string>;
}

/** 어댑터가 쓰는 IMAP 연결. 읽기만 있다 — 표시 바꾸기 · 지우기 · 옮기기 · 넣기는 이 경계에 없다. */
export interface ImapConn {
  readonly capabilities: Map<string, boolean | number>;
  list(): Promise<ImapListed[]>;
  /** 늘 readOnly(EXAMINE). */
  mailboxOpen(path: string, opts: { readOnly: true }): Promise<ImapBox>;
  search(q: { since?: Date; uid?: string; all?: boolean }, opts: { uid: true }): Promise<number[] | false | undefined>;
  fetchAll(range: string, query: ImapFetchQuery, opts: { uid: true; changedSince?: bigint }): Promise<ImapFetched[]>;
  logout(): Promise<void>;
}

export type ImapConnect = (o: ImapConnOptions) => Promise<ImapConn>;

/**
 * 실제 IMAP 접속(imapflow). 이 함수만 imapflow를 부른다.
 * 보안: tls → 처음부터 TLS, starttls → STARTTLS 필수(못 하면 실패), none → 암호화 없음(accounts.ts가 이 컴퓨터 안의 서버에만 허락한다).
 */
export const realImapConnect: ImapConnect = async (o) => {
  const timeout = o.timeoutMs ?? 30_000;
  const client = new ImapFlow({
    host: o.host,
    port: o.port,
    secure: o.security === 'tls',
    doSTARTTLS: o.security === 'starttls' ? true : o.security === 'none' ? false : undefined,
    auth: o.accessToken ? { user: o.user, accessToken: o.accessToken } : { user: o.user, pass: o.pass },
    logger: false,
    emitLogs: false,
    disableAutoIdle: true,
    connectionTimeout: timeout,
    greetingTimeout: timeout,
    socketTimeout: Math.max(timeout * 4, 60_000),
  });
  // 연결 뒤의 소켓 오류가 처리되지 않은 'error'로 프로세스를 죽이지 않게. 오류는 다음 명령의 실패로 드러난다.
  client.on('error', () => {});
  await client.connect();
  return {
    get capabilities() {
      return client.capabilities;
    },
    list: async () => (await client.list()).map((l) => ({ path: l.path, name: l.name, delimiter: l.delimiter, specialUse: l.specialUse, flags: l.flags })),
    mailboxOpen: async (path) => {
      const b = await client.mailboxOpen(path, { readOnly: true });
      return { uidValidity: b.uidValidity, uidNext: b.uidNext, highestModseq: b.highestModseq, exists: b.exists };
    },
    search: (q) => client.search(q, { uid: true }),
    fetchAll: async (range, query, opts) => (await client.fetchAll(range, query, { uid: true, changedSince: opts.changedSince })) as ImapFetched[],
    logout: () => client.logout(),
  };
};

// ───────────────────────── 구조 · 범위 ─────────────────────────

/** imapflow 구조 → MimeNode. 맨 위 한 부분짜리의 번호는 "1". 첨부된 메일(message/rfc822) 안으로는 들어가지 않는다. */
export function fromImapStructure(s: ImapStructure | undefined): MimeNode {
  const walk = (x: ImapStructure): MimeNode => {
    const type = String(x.type || 'text/plain').toLowerCase();
    const multi = type.startsWith('multipart/');
    return {
      part: x.part ?? (multi ? '' : '1'),
      type,
      params: normalizeParams(x.parameters),
      disposition: x.disposition ? String(x.disposition).toLowerCase() : null,
      dispParams: normalizeParams(x.dispositionParameters),
      encoding: String(x.encoding ?? '7bit').toLowerCase(),
      size: Number(x.size ?? 0) || 0,
      id: x.id ? String(x.id).replace(/^<|>$/g, '') : null,
      children: multi && x.childNodes ? x.childNodes.map(walk) : [],
    };
  };
  return walk(s ?? { type: 'text/plain' });
}

/** UID 목록 → "1:3,7,9:12". */
export function uidSet(uids: readonly number[]): string {
  const s = [...new Set(uids)].filter((u) => Number.isInteger(u) && u > 0).sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < s.length; ) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j]! + 1) j++;
    out.push(i === j ? String(s[i]) : `${s[i]}:${s[j]}`);
    i = j + 1;
  }
  return out.join(',');
}

const chunks = <T>(xs: readonly T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
};

const findNode = (n: MimeNode, part: string): MimeNode | null => (n.part === part && !n.children.length ? n : n.children.map((c) => findNode(c, part)).find(Boolean) ?? null);

const META: ImapFetchQuery = { uid: true, flags: true, size: true, internalDate: true, bodyStructure: true, headers: true };
const DEFAULT_TEXT_MAX = 512 * 1024;

// ───────────────────────── 어댑터 ─────────────────────────

/**
 * imapflow의 search()는 서버가 UID SEARCH를 NO/BAD로 거절하면 throw하지 않고 false를 돌려준다.
 * 그것을 빈 결과로 보면 가진 메일이 모두 지워진 것으로 판정되므로, 배열이 아니면 거절 오류로 멈춘다.
 */
function uidsOf(r: number[] | false | undefined, path: string): number[] {
  if (!Array.isArray(r)) throw new CalendarError('rejected', `서버가 메일함(${path})의 찾기(UID SEARCH)를 거절했습니다.`);
  return r;
}

export class ImapMailAdapter implements MailAdapter {
  private readonly opts: ImapConnOptions;
  private readonly connectFn: ImapConnect;
  private readonly tokens: TokenSource | null;
  private token: string | null = null;
  private conn: ImapConn | null = null;

  constructor(opts: ImapConnOptions, connect: ImapConnect = realImapConnect, tokens: TokenSource | null = null) {
    this.opts = opts;
    this.connectFn = connect;
    this.tokens = tokens;
  }

  /** 오류를 네 종류로 가르고, 혹시 오류 글에 비밀값(앱 비밀번호 · 접근 토큰)이 섞였으면 지운다. */
  private fail(e: unknown): CalendarError {
    let ce = classifyImapError(e);
    if (this.tokens && ce.kind === 'auth' && !(e instanceof CalendarError)) ce = new CalendarError('auth', '메일 서버가 접근 토큰을 받지 않았습니다(XOAUTH2). 다시 로그인하세요(iris connect login).');
    let msg = ce.message;
    for (const v of [this.opts.pass, this.token]) if (v && v.length >= 3 && msg.includes(v)) msg = msg.split(v).join('***');
    return msg === ce.message ? ce : new CalendarError(ce.kind, msg, { conflict: ce.conflict });
  }

  /** 접속 한 번. OAuth면 접근 토큰으로, 서버가 받지 않으면 한 번만 갱신해 다시. */
  private async connectOnce(): Promise<ImapConn> {
    if (!this.tokens) return this.connectFn(this.opts);
    this.token = await this.tokens.get();
    try {
      return await this.connectFn({ ...this.opts, pass: '', accessToken: this.token });
    } catch (e) {
      if (classifyImapError(e).kind !== 'auth') throw e;
      this.token = await this.tokens.renew(this.token);
      return await this.connectFn({ ...this.opts, pass: '', accessToken: this.token });
    }
  }

  private async guard<T>(fn: (c: ImapConn) => Promise<T>): Promise<T> {
    try {
      this.conn ??= await this.connectOnce();
      return await fn(this.conn);
    } catch (e) {
      throw this.fail(e);
    }
  }

  private async open(c: ImapConn, path: string, uidValidity?: string): Promise<ImapBox> {
    const box = await c.mailboxOpen(path, { readOnly: true });
    if (uidValidity !== undefined && String(box.uidValidity) !== uidValidity) {
      throw new CalendarError('rejected', `서버의 메일함(${path})이 바뀌었습니다(UIDVALIDITY). 다시 동기화한 뒤 하세요.`);
    }
    return box;
  }

  async listMailboxes(): Promise<RemoteMailbox[]> {
    return this.guard(async (c) => (await c.list()).map((l) => ({ path: l.path, name: l.name || l.path, specialUse: l.specialUse ?? null, delimiter: l.delimiter ?? null })));
  }

  async fetchChanges(path: string, mark: FolderMark | null, knownUids: readonly number[], policy: FetchPolicy): Promise<MailChangeSet> {
    return this.guard(async (c) => {
      const box = await this.open(c, path);
      const uv = String(box.uidValidity);
      // 0은 표식이 아니다(RFC 7162: 표식을 쓰지 않는 메일함). 그때는 CONDSTORE 없이 표시를 다시 받는다.
      const modseq = box.highestModseq != null && box.highestModseq > 0n ? String(box.highestModseq) : null;
      if (!mark || mark.uidValidity !== uv) {
        // 처음(또는 판이 바뀜): 기간 안의 메일 중 가장 최근 maxCount통.
        const found = box.exists > 0 ? uidsOf(await c.search({ since: new Date(policy.sinceMs) }, { uid: true }), path) : [];
        const uids = [...found].sort((a, b) => a - b).slice(-Math.max(0, policy.maxCount));
        const added = await this.fetchMessages(c, uids, policy.maxTextBytes);
        return {
          reset: true,
          mark: { uidValidity: uv, uidNext: box.uidNext, highestModseq: modseq, oldestUid: uids[0] ?? box.uidNext },
          added, flags: [], vanished: [], hasOlder: box.exists > uids.length,
        };
      }
      const known = new Set(knownUids);
      // 가진 범위(oldestUid 이상)에 지금 있는 UID — 지워진 것과 새 것을 함께 가린다.
      // "n:*"는 n이 가장 큰 UID보다 커도 마지막 메일을 돌려주므로(그 메일이 n보다 작을 수 있다) 가진 범위 밖은 거른다.
      const present = box.exists > 0
        ? new Set(uidsOf(await c.search({ uid: `${Math.max(1, mark.oldestUid)}:*` }, { uid: true }), path).filter((u) => u >= mark.oldestUid))
        : new Set<number>();
      const fresh = [...present].filter((u) => u >= mark.uidNext && !known.has(u)).sort((a, b) => a - b);
      const added = await this.fetchMessages(c, fresh, policy.maxTextBytes);
      const vanished = knownUids.filter((u) => !present.has(u)).sort((a, b) => a - b);
      const live = knownUids.filter((u) => present.has(u));
      let flags: { uid: number; flags: string[] }[] = [];
      if (live.length) {
        const condstore = Boolean(mark.highestModseq && modseq && c.capabilities.has('CONDSTORE'));
        if (!condstore || mark.highestModseq !== modseq) {
          const rows: ImapFetched[] = [];
          for (const part of chunks(live, 1000)) {
            rows.push(...(await c.fetchAll(uidSet(part), { uid: true, flags: true }, condstore ? { uid: true, changedSince: BigInt(mark.highestModseq!) } : { uid: true })));
          }
          flags = rows.filter((r) => known.has(r.uid)).map((r) => ({ uid: r.uid, flags: [...(r.flags ?? [])] }));
        }
      }
      return {
        reset: false,
        mark: { uidValidity: uv, uidNext: Math.max(box.uidNext, mark.uidNext), highestModseq: modseq, oldestUid: mark.oldestUid },
        added, flags, vanished, hasOlder: box.exists > present.size,
      };
    });
  }

  async fetchOlder(path: string, mark: FolderMark, count: number): Promise<{ added: RemoteMessage[]; oldestUid: number; hasOlder: boolean }> {
    return this.guard(async (c) => {
      const box = await this.open(c, path, mark.uidValidity);
      if (mark.oldestUid <= 1 || box.exists === 0) return { added: [], oldestUid: mark.oldestUid, hasOlder: false };
      const below = uidsOf(await c.search({ uid: `1:${mark.oldestUid - 1}` }, { uid: true }), path).filter((u) => u < mark.oldestUid).sort((a, b) => a - b);
      const uids = below.slice(-Math.max(1, count));
      const added = await this.fetchMessages(c, uids, null);
      return { added, oldestUid: uids[0] ?? mark.oldestUid, hasOlder: below.length > uids.length };
    });
  }

  async fetchBody(path: string, uidValidity: string, uid: number, maxTextBytes = DEFAULT_TEXT_MAX): Promise<RemoteMessage | null> {
    return this.guard(async (c) => {
      await this.open(c, path, uidValidity);
      const [m] = await this.fetchMessages(c, [uid], maxTextBytes);
      return m ?? null;
    });
  }

  async fetchPart(path: string, uidValidity: string, uid: number, part: string, maxBytes: number): Promise<Buffer | null> {
    if (!/^\d+(\.\d+)*$/.test(part)) throw new CalendarError('rejected', `부분 번호가 올바르지 않습니다: ${part}`);
    return this.guard(async (c) => {
      await this.open(c, path, uidValidity);
      const [meta] = await c.fetchAll(String(uid), { uid: true, bodyStructure: true }, { uid: true });
      if (!meta) return null;
      const node = findNode(fromImapStructure(meta.bodyStructure), part);
      if (!node) return null;
      const estimate = node.encoding === 'base64' ? Math.floor((node.size * 3) / 4) : node.size;
      if (estimate > maxBytes) throw new CalendarError('rejected', `첨부가 너무 커서(${estimate}바이트, 한도 ${maxBytes}바이트) 받지 않습니다.`);
      const [r] = await c.fetchAll(String(uid), { uid: true, bodyParts: [{ key: part }] }, { uid: true });
      const raw = r?.bodyParts?.get(part);
      if (!raw) return null;
      const data = r?.binaryParts?.has(part) ? raw : decodeTransfer(raw, node.encoding);
      if (data.length > maxBytes) throw new CalendarError('rejected', `첨부가 너무 커서(${data.length}바이트, 한도 ${maxBytes}바이트) 받지 않습니다.`);
      return data;
    });
  }

  async close(): Promise<void> {
    const c = this.conn;
    this.conn = null;
    if (!c) return;
    try {
      await c.logout();
    } catch {
      // 닫기 실패는 무시한다(이미 끊긴 연결 등).
    }
  }

  /** 머리말 · 구조 · 표시를 받고, maxTextBytes가 있으면 글 · HTML 부분도 받는다(첨부는 받지 않는다). */
  private async fetchMessages(c: ImapConn, uids: readonly number[], maxTextBytes: number | null): Promise<RemoteMessage[]> {
    if (!uids.length) return [];
    const out: RemoteMessage[] = [];
    for (const part of chunks([...uids].sort((a, b) => a - b), 200)) {
      for (const r of await c.fetchAll(uidSet(part), META, { uid: true })) {
        if (!uids.includes(r.uid)) continue;
        const d = r.internalDate instanceof Date ? r.internalDate.getTime() : r.internalDate ? Date.parse(r.internalDate) : NaN;
        out.push({
          uid: r.uid, flags: [...(r.flags ?? [])], size: Number(r.size ?? 0), internalDate: Number.isFinite(d) ? d : null,
          header: r.headers ?? Buffer.alloc(0), root: fromImapStructure(r.bodyStructure), parts: new Map(), decoded: new Set(), bodies: false, truncated: false,
        });
      }
    }
    if (maxTextBytes !== null) await this.fillBodies(c, out, maxTextBytes);
    return out.sort((a, b) => a.uid - b.uid);
  }

  /** 글 · HTML 부분을 받는다. 같은 부분 번호 묶음끼리 한 번에 요청한다. */
  private async fillBodies(c: ImapConn, msgs: RemoteMessage[], maxTextBytes: number): Promise<void> {
    const groups = new Map<string, RemoteMessage[]>();
    for (const m of msgs) {
      const n = bodyNodes(m.root);
      const nodes = [...n.text, ...(n.html ? [n.html] : [])];
      m.bodies = true;
      m.truncated = nodes.some((x) => x.size > maxTextBytes);
      if (!nodes.length) continue;
      const key = nodes.map((x) => x.part).join(',');
      groups.set(key, [...(groups.get(key) ?? []), m]);
    }
    for (const [key, list] of groups) {
      const parts = key.split(',');
      for (const part of chunks(list, 100)) {
        const byUid = new Map(part.map((m) => [m.uid, m]));
        const rows = await c.fetchAll(uidSet(part.map((m) => m.uid)), { uid: true, bodyParts: parts.map((p) => ({ key: p, maxLength: maxTextBytes })) }, { uid: true });
        for (const r of rows) {
          const m = byUid.get(r.uid);
          if (!m) continue;
          for (const p of parts) {
            const v = r.bodyParts?.get(p) ?? r.bodyParts?.get(p.toLowerCase());
            if (v) m.parts.set(p, v);
            if (r.binaryParts?.has(p)) m.decoded.add(p);
          }
        }
      }
    }
  }
}

// ───────────────────────── 연결 계정 → 어댑터 ─────────────────────────

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

/** 이 계정의 메일을 IMAP 어댑터로 돌릴 수 있는지(주기 동기화 대상): 아이디가 있는 앱 비밀번호 계정, 또는 공급자를 아는 OAuth 계정(Google). */
export function isImapConnection(c: Row): boolean {
  if (c.preset === 'fake' || !c.mail || !c.imap_host || !String(c.username ?? '').trim()) return false;
  return c.auth === 'oauth' ? providerOf(c) !== null : c.auth === 'app_password';
}

/**
 * 연결 계정 + 보관소의 비밀값 → IMAP 어댑터. 접속할 수 없는 설정이면 접속하기 전에 분명한 오류를 낸다.
 * OAuth 계정은 secret이 갱신 토큰(있는지만 본다)이고, 접근 토큰은 tokens(oauth.ts)가 준다.
 */
export function imapAdapterFor(conn: Row, secret: string | null, connect: ImapConnect = realImapConnect, tokens: TokenSource | null = null): ImapMailAdapter {
  if (!conn.imap_host) throw new CalendarError('other', `IMAP 서버 주소가 없습니다: iris connect set "${conn.name}" --imap <호스트>[:<포트>]`);
  const oauth = conn.auth === 'oauth';
  if (oauth && !providerOf(conn)) throw new CalendarError('other', 'OAuth 로그인은 지금 Google(미리 설정 gmail) 계정만 됩니다. 이 서버는 앱 비밀번호로 연결하세요(iris connect set --auth app-password).');
  const user = String(conn.username ?? '').trim();
  if (!user) throw new CalendarError('other', `아이디가 없어 IMAP에 로그인할 수 없습니다: iris connect set "${conn.name}" --user <아이디>`);
  if (!secret) throw new CalendarError('auth', oauth ? `로그인하지 않았습니다: iris connect login "${conn.name}" (또는 연결 계정 화면의 "로그인")` : `비밀값(앱 비밀번호)이 없습니다: iris connect secret "${conn.name}"`);
  if (oauth && !tokens) throw new CalendarError('other', 'OAuth 계정의 접근 토큰을 받을 곳이 없습니다(내부 오류: 보관소 없이 어댑터를 만들었다).');
  if (process.env.IRIS_TEST === '1' && !LOOPBACK.has(String(conn.imap_host))) {
    throw new CalendarError('other', `시험(IRIS_TEST=1) 중에는 이 컴퓨터 밖의 서버(${conn.imap_host})에 접속하지 않습니다.`);
  }
  return new ImapMailAdapter({ host: String(conn.imap_host), port: Number(conn.imap_port), security: (conn.imap_security ?? 'tls') as Security, user, pass: oauth ? '' : secret }, connect, oauth ? tokens : null);
}
