// 가짜 메일 서버: IMAP 어댑터(imap.ts)의 연결 자리(ImapConnect)에 끼우는 메모리 안의 메일함. 어떤 서버에도 접속하지 않는다.
// 어댑터의 로직은 그대로 돈다 — 이것은 imapflow가 돌려줄 값(메일함 상태 · UID 검색 · 표시 · 구조 · 부분)을 흉내 낼 뿐이다.
// 테스트가 서버 쪽 변화를 흉내 낸다: 메일 더하기, 표시 바꾸기(CONDSTORE 표식이 오른다), 지우기, 메일함의 판(UIDVALIDITY) 바꾸기,
// 로그인 실패(password), 접속 실패(down), CONDSTORE 없는 서버(condstore = false).
// 미리 설정이 `fake`인 연결 계정의 메일은 이것으로 돈다. 테스트는 registerFakeMailServer로 붙이고,
// CLI · 서버(화면 확인)는 데이터 홈의 fake-mail/<연결 ID>.json 파일에 둔 서버를 쓴다(`iris mail fake-seed`로 채운다).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { IrisError } from '../core/util.ts';
import { parseMessage, type MimeNode } from './mime.ts';
import type { ImapBox, ImapConn, ImapConnect, ImapFetched, ImapFetchQuery, ImapListed, ImapStructure } from './imap.ts';

interface FakeMessage {
  raw: Buffer;
  flags: Set<string>;
  date: number;
  modseq: bigint;
}

interface FakeBox {
  specialUse: string | null;
  uidValidity: bigint;
  uidNext: number;
  modseq: bigint;
  messages: Map<number, FakeMessage>;
}

export interface FakeCall {
  op: 'connect' | 'list' | 'open' | 'search' | 'fetch' | 'logout';
  path?: string;
  readOnly?: boolean;
  range?: string;
  parts?: string[];
  changedSince?: string | null;
}

const imapError = (message: string, props: Record<string, unknown>): Error => Object.assign(new Error(message), props);

/** MimeNode → imapflow가 주는 모양(맨 위에는 part가 없다). */
function toImapStructure(n: MimeNode, top: boolean): ImapStructure {
  return {
    ...(top ? {} : { part: n.part }),
    type: n.type,
    parameters: { ...n.params },
    encoding: n.encoding,
    size: n.size,
    ...(n.id ? { id: `<${n.id}>` } : {}),
    ...(n.disposition ? { disposition: n.disposition, dispositionParameters: { ...n.dispParams } } : {}),
    ...(n.children.length ? { childNodes: n.children.map((c) => toImapStructure(c, false)) } : {}),
  };
}

/** "1:3,7,9:*" → 그 범위에 드는지. */
function inRange(range: string, uid: number, max: number): boolean {
  return range.split(',').some((p) => {
    const [a, b] = p.split(':');
    const lo = a === '*' ? max : Number(a);
    if (b === undefined) return uid === lo;
    const hi = b === '*' ? max : Number(b);
    return uid >= Math.min(lo, hi) && uid <= Math.max(lo, hi);
  });
}

export class FakeMailServer {
  /** null이면 아무 비밀값이나 받는다. 파일에는 쓰지 않는다. */
  password: string | null;
  /** CONDSTORE를 알리는 서버인지. false면 표식(HIGHESTMODSEQ)이 없다. */
  condstore = true;
  /** 값이 있으면 접속이 그 오류 코드로 실패한다(ECONNREFUSED 등). */
  down: string | null = null;
  /** true면 UID SEARCH를 서버가 NO로 거절한다 — imapflow는 이때 throw하지 않고 false를 돌려준다. */
  rejectSearch = false;
  boxes = new Map<string, FakeBox>();
  calls: FakeCall[] = [];

  constructor(opts: { password?: string | null } = {}) {
    this.password = opts.password ?? null;
  }

  // ── 서버 쪽 변화 흉내 ──
  addBox(path: string, o: { specialUse?: string | null } = {}): void {
    if (!this.boxes.has(path)) this.boxes.set(path, { specialUse: o.specialUse ?? null, uidValidity: BigInt(1000 + this.boxes.size), uidNext: 1, modseq: 1n, messages: new Map() });
  }

  private box(path: string): FakeBox {
    const b = this.boxes.get(path);
    if (!b) throw imapError(`메일함이 없습니다: ${path}`, { serverResponseCode: 'NONEXISTENT' });
    return b;
  }

  /** 메일을 넣고 UID를 돌려준다. */
  addMessage(path: string, raw: string | Buffer, o: { flags?: string[]; date?: number } = {}): number {
    const b = this.box(path);
    const uid = b.uidNext++;
    b.modseq += 1n;
    b.messages.set(uid, { raw: Buffer.isBuffer(raw) ? raw : Buffer.from(raw, 'utf8'), flags: new Set(o.flags ?? []), date: o.date ?? Date.now(), modseq: b.modseq });
    return uid;
  }

  setFlags(path: string, uid: number, flags: string[]): void {
    const b = this.box(path);
    const m = b.messages.get(uid);
    if (!m) throw new Error(`없는 메일: ${uid}`);
    b.modseq += 1n;
    m.flags = new Set(flags);
    m.modseq = b.modseq;
  }

  expunge(path: string, uid: number): void {
    const b = this.box(path);
    b.messages.delete(uid);
    b.modseq += 1n;
  }

  resetUidValidity(path: string): void {
    this.box(path).uidValidity += 1n;
  }

  // ── 연결 ──
  /** IMAP 어댑터에 끼울 연결 함수. 비밀값이 틀리면 로그인 실패, down이면 접속 실패. */
  readonly connect: ImapConnect = async (o) => {
    this.calls.push({ op: 'connect' });
    if (this.down) throw imapError(`connect ${this.down}`, { code: this.down });
    if (this.password !== null && o.pass !== this.password) throw imapError('Authentication failed.', { authenticationFailed: true, serverResponseCode: 'AUTHENTICATIONFAILED' });
    return this.connectSync();
  };

  /** 로그인 확인 없이 연결 하나(시험에서 경계의 모양을 볼 때). */
  connectSync(): ImapConn {
    const self = this;
    return {
      get capabilities() {
        return new Map<string, boolean | number>([['IMAP4rev1', true], ...(self.condstore ? ([['CONDSTORE', true]] as const) : [])]);
      },
      list: async (): Promise<ImapListed[]> => {
        self.calls.push({ op: 'list' });
        return [...self.boxes].map(([path, b]) => ({ path, name: path.split('/').at(-1) ?? path, delimiter: '/', specialUse: b.specialUse ?? undefined, flags: new Set<string>() }));
      },
      mailboxOpen: async (path: string, opts: { readOnly: true }): Promise<ImapBox> => {
        self.calls.push({ op: 'open', path, readOnly: opts?.readOnly });
        const b = self.box(path);
        return { uidValidity: b.uidValidity, uidNext: b.uidNext, exists: b.messages.size, ...(self.condstore ? { highestModseq: b.modseq } : {}) };
      },
      search: async (q: { since?: Date; uid?: string; all?: boolean }): Promise<number[] | false> => {
        const path = [...self.calls].reverse().find((c) => c.op === 'open')?.path ?? 'INBOX';
        self.calls.push({ op: 'search', path, range: q.uid });
        if (self.rejectSearch) return false;
        const b = self.box(path);
        const max = Math.max(0, ...b.messages.keys());
        return [...b.messages].filter(([uid, m]) => (!q.since || m.date >= new Date(q.since).setUTCHours(0, 0, 0, 0)) && (!q.uid || inRange(q.uid, uid, max))).map(([uid]) => uid).sort((x, y) => x - y);
      },
      fetchAll: async (range: string, query: ImapFetchQuery, opts: { uid: true; changedSince?: bigint }): Promise<ImapFetched[]> => {
        const path = [...self.calls].reverse().find((c) => c.op === 'open')?.path ?? 'INBOX';
        self.calls.push({ op: 'fetch', path, range, parts: query.bodyParts?.map((p) => p.key), changedSince: opts.changedSince != null ? String(opts.changedSince) : null });
        const b = self.box(path);
        const max = Math.max(0, ...b.messages.keys());
        const out: ImapFetched[] = [];
        for (const [uid, m] of [...b.messages].sort((x, y) => x[0] - y[0])) {
          if (!inRange(range, uid, max)) continue;
          if (opts.changedSince != null && m.modseq <= opts.changedSince) continue;
          const parsed = parseMessage(m.raw);
          const r: ImapFetched = { uid };
          if (query.flags) r.flags = new Set(m.flags);
          if (query.size) r.size = m.raw.length;
          if (query.internalDate) r.internalDate = new Date(m.date);
          if (query.bodyStructure) r.bodyStructure = toImapStructure(parsed.root, true);
          if (query.headers) r.headers = Buffer.concat([parsed.header, Buffer.from('\r\n\r\n')]);
          if (query.bodyParts?.length) {
            r.bodyParts = new Map();
            for (const p of query.bodyParts) {
              const body = parsed.parts.get(p.key);
              if (body) r.bodyParts.set(p.key, p.maxLength ? body.subarray(0, p.maxLength) : body);
            }
          }
          out.push(r);
        }
        return out;
      },
      logout: async () => {
        self.calls.push({ op: 'logout' });
      },
    };
  }

  // ── 파일(CLI · 화면 확인용) ──
  saveTo(path: string): void {
    mkdirSync(dirname(path), { recursive: true });
    const data = {
      condstore: this.condstore,
      boxes: [...this.boxes].map(([p, b]) => ({ path: p, specialUse: b.specialUse, uidValidity: String(b.uidValidity), uidNext: b.uidNext, modseq: String(b.modseq), messages: [...b.messages].map(([uid, m]) => ({ uid, raw: m.raw.toString('base64'), flags: [...m.flags], date: m.date, modseq: String(m.modseq) })) })),
    };
    writeFileSync(path, JSON.stringify(data), { mode: 0o600 });
  }

  static load(path: string): FakeMailServer {
    const s = new FakeMailServer({ password: null });
    if (!existsSync(path)) return s;
    const d = JSON.parse(readFileSync(path, 'utf8'));
    s.condstore = d.condstore !== false;
    for (const b of d.boxes ?? []) {
      s.boxes.set(b.path, {
        specialUse: b.specialUse ?? null, uidValidity: BigInt(b.uidValidity), uidNext: b.uidNext, modseq: BigInt(b.modseq),
        messages: new Map((b.messages ?? []).map((m: any) => [m.uid, { raw: Buffer.from(m.raw, 'base64'), flags: new Set(m.flags), date: m.date, modseq: BigInt(m.modseq) }])),
      });
    }
    return s;
  }
}

// ── 가짜 서버 찾기 ──

const registry = new Map<string, FakeMailServer>();

/** 테스트: 연결 계정에 메모리 안의 가짜 메일 서버를 붙인다. */
export function registerFakeMailServer(connectionId: string, server: FakeMailServer): void {
  registry.set(connectionId, server);
}

export const fakeMailPath = (home: string, connectionId: string) => join(home, 'fake-mail', `${connectionId}.json`);

/** 붙여 둔 메모리 서버, 없으면 데이터 홈의 파일에 둔 서버(없으면 빈 서버 — 받은편지함 하나). */
export function fakeMailServerFor(home: string, connectionId: string): FakeMailServer {
  if (!/^[a-z0-9_]+$/.test(connectionId)) throw new IrisError('bad_id', '연결 ID가 올바르지 않습니다.');
  const s = registry.get(connectionId) ?? FakeMailServer.load(fakeMailPath(home, connectionId));
  if (!s.boxes.size) s.addBox('INBOX', { specialUse: '\\Inbox' });
  return s;
}

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
const word = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

/**
 * 예시 메일을 채운다(화면 확인용): 대화 묶음 하나(답장 둘), HTML만 있는 광고(스크립트 · 추적 그림 · 링크), 첨부가 있는 메일, 읽은 · 별표 메일.
 * 같은 Message-ID가 이미 있으면 넣지 않는다(두 번 채워도 늘지 않는다).
 */
export function seedFakeMail(s: FakeMailServer, at: number): number {
  s.addBox('INBOX', { specialUse: '\\Inbox' });
  s.addBox('Sent', { specialUse: '\\Sent' });
  const have = new Set<string>();
  for (const m of s.boxes.get('INBOX')!.messages.values()) {
    const id = /^message-id:\s*(<[^>]+>)/im.exec(m.raw.toString('utf8'))?.[1];
    if (id) have.add(id);
  }
  const H = 3_600_000;
  const items: { id: string; from: string; subject: string; ago: number; body: string; html?: boolean; reply?: string[]; flags?: string[]; attach?: { name: string; type: string; data: string } }[] = [
    { id: 'seed-1@iris.fake', from: '김가짜 <kim@iris.fake>', subject: '다음 주 회의 안건', ago: 50 * H, body: '안녕하세요.\n다음 주 회의 안건을 정리했습니다.\n1. 일정 확인\n2. 예산\n\n자료: https://docs.iris.fake/agenda', flags: ['\\Seen'] },
    { id: 'seed-2@iris.fake', from: '이가짜 <lee@iris.fake>', subject: 'Re: 다음 주 회의 안건', ago: 30 * H, body: '좋습니다. 예산 항목은 제가 준비하겠습니다.', reply: ['seed-1@iris.fake'], flags: ['\\Seen'] },
    { id: 'seed-3@iris.fake', from: '김가짜 <kim@iris.fake>', subject: 'Re: 다음 주 회의 안건', ago: 3 * H, body: '감사합니다. 회의실은 2층입니다.', reply: ['seed-1@iris.fake', 'seed-2@iris.fake'] },
    { id: 'seed-4@iris.fake', from: '가짜 쇼핑 <news@shop.iris.fake>', subject: '이번 주 할인 소식', ago: 20 * H, html: true, body: '<html><head><script>track()</script><style>p{color:red}</style></head><body><p>이번 주 <b>할인</b> 소식입니다.</p><p><a href="https://shop.iris.fake/sale?u=1">할인 보러 가기</a></p><img src="https://pixel.iris.fake/open.gif?u=1" width="1" height="1"></body></html>' },
    { id: 'seed-5@iris.fake', from: '박가짜 <park@iris.fake>', subject: '견적서 보내드립니다', ago: 6 * H, body: '요청하신 견적서를 첨부합니다. 금요일까지 회신 부탁드립니다.', attach: { name: '견적서.pdf', type: 'application/pdf', data: '%PDF-1.4 iris fake quote' }, flags: ['\\Flagged'] },
  ];
  let n = 0;
  for (const m of items) {
    if (have.has(`<${m.id}>`)) continue;
    const date = at - m.ago;
    const head = [`From: ${word(m.from.replace(/ <.*$/, ''))} ${m.from.match(/<.*>$/)?.[0] ?? ''}`.trim(), 'To: me@iris.fake', `Subject: ${word(m.subject)}`, `Date: ${new Date(date).toUTCString()}`, `Message-ID: <${m.id}>`, ...(m.reply ? [`In-Reply-To: <${m.reply.at(-1)}>`, `References: ${m.reply.map((r) => `<${r}>`).join(' ')}`] : []), 'MIME-Version: 1.0'];
    const bodyPart = [`Content-Type: text/${m.html ? 'html' : 'plain'}; charset=utf-8`, 'Content-Transfer-Encoding: base64', '', b64(m.body)].join('\r\n');
    const raw = m.attach
      ? `${[...head, 'Content-Type: multipart/mixed; boundary="seed"'].join('\r\n')}\r\n\r\n--seed\r\n${bodyPart}\r\n--seed\r\nContent-Type: ${m.attach.type}\r\nContent-Disposition: attachment; filename="${word(m.attach.name)}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(m.attach.data)}\r\n--seed--\r\n`
      : `${head.join('\r\n')}\r\n${bodyPart}\r\n`;
    s.addMessage('INBOX', raw, { date, flags: m.flags });
    n++;
  }
  return n;
}
