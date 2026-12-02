// 메일 원문 풀기(MIME)와 머리말 읽기 — 패키지 없이 직접 구현했다(8단계 지시: 다른 패키지를 더하지 않는다).
//
// 두 길이 같은 모양(MimeNode)으로 모인다:
//  - IMAP 서버: imapflow가 준 구조 정보(BODYSTRUCTURE)를 MimeNode로 옮기고(imap.ts), 필요한 부분(글 · HTML)만 받아 온다.
//  - 원문 전체(가짜 서버 · 시험): parseMessage가 원문을 잘라 MimeNode와 부분별 원문(전송 인코딩 그대로)을 만든다.
// 그 뒤의 일(본문 고르기 · 첨부 목록 · 풀기)은 같은 함수가 한다.
//
// 부분 번호는 IMAP 규칙을 따른다: 여러 부분의 자식은 1, 2, …, 그 아래는 1.1, 1.2 …. 한 부분짜리 메일의 본문은 "1".
// message/rfc822(첨부된 메일)는 안으로 들어가지 않고 첨부 하나로 본다.
//
// 화면 · 에이전트에 줄 HTML은 그대로 쓰지 않는다: htmlToText가 글로 바꾼다(스크립트 · 스타일 · 그림을 버리고 링크는 실제 주소를 보인다).

export interface Address {
  name: string | null;
  address: string | null;
}

export interface MimeNode {
  /** IMAP 부분 번호("1", "1.2"). 여러 부분 묶음(multipart)도 번호가 있다(맨 위는 ""). */
  part: string;
  /** 소문자 "type/subtype". */
  type: string;
  params: Record<string, string>;
  /** attachment | inline | null */
  disposition: string | null;
  dispParams: Record<string, string>;
  /** 전송 인코딩(소문자): 7bit · 8bit · base64 · quoted-printable · binary */
  encoding: string;
  /** 전송 인코딩된 크기(바이트). */
  size: number;
  /** Content-ID(꺾쇠 없이). */
  id: string | null;
  children: MimeNode[];
}

export interface ParsedHeaders {
  subject: string;
  from: Address[];
  to: Address[];
  cc: Address[];
  replyTo: Address[];
  /** UTC ms. 읽지 못하면 null. */
  date: number | null;
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
}

export interface AttachmentInfo {
  part: string;
  name: string;
  type: string;
  /** 전송 인코딩된 크기에서 어림한 실제 크기(바이트). */
  size: number;
  /** 본문 안에 들어가는 그림(Content-ID가 있는 inline). */
  inline: boolean;
  content_id: string | null;
}

// ───────────────────────── 글자 풀기 ─────────────────────────

const CHARSET_ALIAS: Record<string, string> = { 'ks_c_5601-1987': 'euc-kr', ks_c_5601: 'euc-kr', 'x-windows-949': 'euc-kr', cp949: 'euc-kr', 'ms949': 'euc-kr', 'utf8': 'utf-8', 'us-ascii': 'utf-8', 'ascii': 'utf-8' };

/** 바이트 → 글. 모르는 문자셋은 UTF-8로 읽는다(깨진 바이트는 대체 글자). */
export function decodeCharset(buf: Uint8Array, charset?: string | null): string {
  const cs = String(charset ?? 'utf-8').trim().toLowerCase().replace(/^"|"$/g, '') || 'utf-8';
  const label = CHARSET_ALIAS[cs] ?? cs;
  try {
    return new TextDecoder(label).decode(buf);
  } catch {
    return new TextDecoder('utf-8').decode(buf);
  }
}

/** quoted-printable → 바이트. q가 참이면 RFC 2047의 Q 꼴("_"는 빈칸). */
export function decodeQP(input: string, q = false): Buffer {
  const s = q ? input.replace(/_/g, ' ') : input.replace(/[ \t]+(\r?\n)/g, '$1').replace(/=\r?\n/g, '');
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x3d && /^[0-9a-fA-F]{2}$/.test(s.slice(i + 1, i + 3))) {
      out.push(parseInt(s.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (c > 0xff) {
      out.push(...Buffer.from(s[i]!, 'utf8'));
    } else out.push(c);
  }
  return Buffer.from(out);
}

/** 전송 인코딩을 푼다. 모르는 것(7bit · 8bit · binary …)은 그대로. */
export function decodeTransfer(buf: Buffer, encoding: string | null | undefined): Buffer {
  const e = String(encoding ?? '').trim().toLowerCase();
  if (e === 'base64') return Buffer.from(buf.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  if (e === 'quoted-printable') return decodeQP(buf.toString('latin1'));
  return buf;
}

const ENCODED_WORD = /=\?([^?\s*]+)(?:\*[^?\s]*)?\?([bBqQ])\?([^?\s]*)\?=/g;

/** RFC 2047 인코딩 단어를 푼다. 이어진 인코딩 단어 사이의 공백은 버린다. 잘못된 단어는 그대로 둔다. */
export function decodeWords(input: string): string {
  const s = String(input ?? '');
  if (!s.includes('=?')) return s;
  // 인코딩 단어 사이의 공백(접힌 줄 포함)은 지운다(RFC 2047 6.2).
  const joined = s.replace(/(\?=)\s+(?==\?[^?\s]+\?[bBqQ]\?)/g, '$1');
  return joined.replace(ENCODED_WORD, (whole, cs: string, enc: string, text: string) => {
    try {
      const bytes = enc.toUpperCase() === 'B' ? Buffer.from(text, 'base64') : decodeQP(text, true);
      return decodeCharset(bytes, cs);
    } catch {
      return whole;
    }
  });
}

// ───────────────────────── 머리말 ─────────────────────────

/** 머리말 덩어리 → 이름(소문자) → 값들(접힌 줄을 편 원문). */
export function parseHeaderBlock(raw: string | Buffer): Map<string, string[]> {
  // 8비트 머리말(인코딩하지 않은 UTF-8)도 있으므로 UTF-8로 읽는다.
  const text = typeof raw === 'string' ? raw : raw.toString('utf8');
  const out = new Map<string, string[]>();
  let cur: { name: string; value: string } | null = null;
  const flush = () => {
    if (!cur) return;
    const list = out.get(cur.name) ?? [];
    list.push(cur.value.trim());
    out.set(cur.name, list);
    cur = null;
  };
  for (const line of text.split(/\r?\n/)) {
    if (!line) {
      flush();
      break;
    }
    if (/^[ \t]/.test(line) && cur) {
      (cur as { value: string }).value += ` ${line.trim()}`;
      continue;
    }
    flush();
    const i = line.indexOf(':');
    if (i <= 0) continue;
    cur = { name: line.slice(0, i).trim().toLowerCase(), value: line.slice(i + 1) };
  }
  flush();
  return out;
}

const first = (h: Map<string, string[]>, k: string): string | null => h.get(k)?.[0] ?? null;

/** 괄호 주석을 지운다(따옴표 안은 둔다). */
function stripComments(s: string): string {
  let out = '';
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === '\\' && i + 1 < s.length) {
      if (depth === 0) out += c + s[i + 1];
      i++;
      continue;
    }
    if (c === '"' && depth === 0) quoted = !quoted;
    if (!quoted && c === '(') depth++;
    else if (!quoted && c === ')' && depth > 0) depth--;
    else if (depth === 0) out += c;
  }
  return out;
}

/** 따옴표 · 꺾쇠 · 그룹을 생각해 쉼표로 나눈다. */
function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  let angle = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === '\\' && i + 1 < s.length) {
      cur += c + s[i + 1];
      i++;
      continue;
    }
    if (c === '"') quoted = !quoted;
    else if (!quoted && c === '<') angle++;
    else if (!quoted && c === '>' && angle > 0) angle--;
    if (!quoted && angle === 0 && sep.includes(c)) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out;
}

const unquote = (s: string): string => {
  const t = s.trim();
  return t.startsWith('"') && t.endsWith('"') && t.length >= 2 ? t.slice(1, -1).replace(/\\(.)/g, '$1') : t;
};

/** 주소 목록 머리말 → [{name, address}]. 그룹("팀: a, b;")은 풀고, 빈 그룹은 버린다. */
export function parseAddresses(value: string | null | undefined): Address[] {
  const v = String(value ?? '').trim();
  if (!v) return [];
  const out: Address[] = [];
  // 쉼표 · ";"(그룹 끝)로 나누고, 그룹 이름("이름:")은 버린다. 따옴표 · 꺾쇠 · 괄호 안의 기호는 건드리지 않는다.
  const items: string[] = [];
  let cur = '';
  let quoted = false;
  let angle = 0;
  let paren = 0;
  for (let i = 0; i < v.length; i++) {
    const c = v[i]!;
    if (c === '\\' && i + 1 < v.length) {
      cur += c + v[i + 1];
      i++;
      continue;
    }
    if (c === '"' && paren === 0) quoted = !quoted;
    else if (!quoted && c === '(') paren++;
    else if (!quoted && c === ')' && paren > 0) paren--;
    else if (!quoted && paren === 0 && c === '<') angle++;
    else if (!quoted && paren === 0 && c === '>' && angle > 0) angle--;
    if (!quoted && paren === 0 && angle === 0) {
      if (c === ',' || c === ';') {
        items.push(cur);
        cur = '';
        continue;
      }
      if (c === ':') {
        cur = '';
        continue;
      }
    }
    cur += c;
  }
  items.push(cur);
  for (const raw of items) {
    const item = raw.trim();
    if (!item) continue;
    const m = /^(.*?)<([^<>]*)>\s*(\(.*\))?\s*$/s.exec(item);
    if (m) {
      const name = decodeWords(unquote(stripComments(m[1]!).trim()));
      const address = m[2]!.trim();
      if (!address && !name) continue;
      out.push({ name: name || null, address: address || null });
    } else {
      // 꺾쇠 없는 주소. 주석 속 이름(옛 꼴 "a@b (이름)")은 이름으로 쓴다.
      const comment = /\(([^()]*)\)/.exec(item)?.[1] ?? null;
      const address = stripComments(item).trim();
      if (!address) continue;
      if (!address.includes('@')) continue;
      out.push({ name: comment ? decodeWords(comment.trim()) || null : null, address });
    }
  }
  return out;
}

const MSGID = /<[^<>\s]+>/g;

/** 머리말 덩어리에서 메일 목록 · 묶기에 쓸 값을 읽는다. */
export function readHeaders(raw: string | Buffer): ParsedHeaders {
  const h = parseHeaderBlock(raw);
  const dateText = first(h, 'date');
  const t = dateText ? Date.parse(stripComments(dateText).trim()) : NaN;
  const ids = (k: string) => (first(h, k) ?? '').match(MSGID) ?? [];
  return {
    subject: decodeWords(first(h, 'subject') ?? '').replace(/\s+/g, ' ').trim(),
    from: parseAddresses(first(h, 'from')),
    to: (h.get('to') ?? []).flatMap((v) => parseAddresses(v)),
    cc: (h.get('cc') ?? []).flatMap((v) => parseAddresses(v)),
    replyTo: parseAddresses(first(h, 'reply-to')),
    date: Number.isFinite(t) ? t : null,
    messageId: ids('message-id')[0] ?? null,
    inReplyTo: ids('in-reply-to')[0] ?? null,
    references: ids('references'),
  };
}

// ───────────────────────── Content-Type · 매개변수 ─────────────────────────

/** "type/sub; a=b; c*=utf-8''%..; d*0=..; d*1=.." → 값과 매개변수(RFC 2231 풀기, 이름은 소문자). */
export function parseParamHeader(value: string | null | undefined): { value: string; params: Record<string, string> } {
  const parts = splitTop(String(value ?? ''), ';');
  const main = stripComments(parts.shift() ?? '').trim().toLowerCase();
  const raw: Record<string, string> = {};
  for (const p of parts) {
    const i = p.indexOf('=');
    if (i <= 0) continue;
    raw[p.slice(0, i).trim().toLowerCase()] = unquote(p.slice(i + 1).trim());
  }
  return { value: main, params: rfc2231(raw) };
}

/** 서버가 준 매개변수 표(이름 대소문자 섞임, RFC 2231 조각 · RFC 2047 단어가 남아 있을 수 있음)를 parseParamHeader와 같은 모양으로. */
export function normalizeParams(raw: Record<string, string> | null | undefined): Record<string, string> {
  const lower: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw ?? {})) lower[k.toLowerCase()] = String(v ?? '');
  return rfc2231(lower);
}

function pctDecode(s: string, charset: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '%' && /^[0-9a-fA-F]{2}$/.test(s.slice(i + 1, i + 3))) {
      bytes.push(parseInt(s.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(...Buffer.from(s[i]!, 'utf8'));
  }
  return decodeCharset(Buffer.from(bytes), charset);
}

function rfc2231(raw: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  const pieces = new Map<string, { n: number; enc: boolean; v: string }[]>();
  for (const [k, v] of Object.entries(raw)) {
    const m = /^([^*]+)(?:\*(\d+))?(\*)?$/.exec(k);
    if (!m || (m[2] === undefined && !m[3])) {
      out[k] = decodeWords(v);
      continue;
    }
    const list = pieces.get(m[1]!) ?? [];
    list.push({ n: Number(m[2] ?? 0), enc: Boolean(m[3]), v });
    pieces.set(m[1]!, list);
  }
  for (const [name, list] of pieces) {
    list.sort((a, b) => a.n - b.n);
    let charset = 'utf-8';
    let text = '';
    for (const [i, p] of list.entries()) {
      let v = p.v;
      if (i === 0 && p.enc) {
        const m = /^([^']*)'[^']*'(.*)$/s.exec(v);
        if (m) {
          charset = m[1] || 'utf-8';
          v = m[2]!;
        }
      }
      text += p.enc ? pctDecode(v, charset) : v;
    }
    out[name] = text;
  }
  return out;
}

// ───────────────────────── 원문 전체 풀기 ─────────────────────────

/** 원문에서 머리말과 몸통을 가른다(빈 줄 기준). */
function splitHead(buf: Buffer): { head: Buffer; body: Buffer } {
  const s = buf.toString('latin1');
  const m = /\r?\n\r?\n/.exec(s);
  if (!m) return { head: buf, body: Buffer.alloc(0) };
  return { head: buf.subarray(0, m.index), body: buf.subarray(m.index + m[0].length) };
}

function nodeOf(headRaw: Buffer, part: string, size: number): MimeNode {
  const h = parseHeaderBlock(headRaw);
  const ct = parseParamHeader(first(h, 'content-type') ?? 'text/plain; charset=us-ascii');
  const cd = first(h, 'content-disposition');
  const disp = cd ? parseParamHeader(cd) : null;
  const id = (first(h, 'content-id') ?? '').match(/<([^<>]+)>/)?.[1] ?? null;
  return {
    part, type: ct.value.includes('/') ? ct.value : 'text/plain', params: ct.params,
    disposition: disp?.value || null, dispParams: disp?.params ?? {},
    encoding: (first(h, 'content-transfer-encoding') ?? '7bit').trim().toLowerCase(), size, id, children: [],
  };
}

const MAX_DEPTH = 20;

/**
 * 원문 전체 → 맨 위 머리말, 부분 나무, 부분별 몸통(전송 인코딩 그대로).
 * 잘린 원문도 받는다(끝 경계가 없으면 있는 데까지).
 */
export function parseMessage(raw: Buffer): { header: Buffer; root: MimeNode; parts: Map<string, Buffer> } {
  const { head, body } = splitHead(raw);
  const parts = new Map<string, Buffer>();
  const walk = (headRaw: Buffer, bodyRaw: Buffer, part: string, depth: number): MimeNode => {
    const node = nodeOf(headRaw, part, bodyRaw.length);
    const boundary = node.params.boundary;
    if (node.type.startsWith('multipart/') && boundary && depth < MAX_DEPTH) {
      const chunks = splitMultipart(bodyRaw, boundary);
      node.children = chunks.map((c, i) => {
        const sub = splitHead(c);
        return walk(sub.head, sub.body, part ? `${part}.${i + 1}` : String(i + 1), depth + 1);
      });
      return node;
    }
    // 한 부분짜리 메일의 본문 번호는 "1".
    if (!part) node.part = '1';
    parts.set(node.part, bodyRaw);
    return node;
  };
  const root = walk(head, body, '', 0);
  return { header: head, root, parts };
}

/** 경계로 자른다. 앞말(preamble) · 뒷말(epilogue)은 버린다. 각 조각 끝의 줄바꿈 하나는 경계에 속한다. */
function splitMultipart(body: Buffer, boundary: string): Buffer[] {
  const s = body.toString('latin1');
  const delim = `--${boundary}`;
  const out: Buffer[] = [];
  let pos = 0;
  let start = -1;
  for (;;) {
    let i = s.indexOf(delim, pos);
    // 경계는 줄의 처음에 있어야 한다.
    while (i > 0 && s[i - 1] !== '\n') i = s.indexOf(delim, i + 1);
    if (i < 0) break;
    if (start >= 0) {
      let end = i;
      if (s[end - 1] === '\n') end--;
      if (s[end - 1] === '\r') end--;
      out.push(body.subarray(start, Math.max(start, end)));
    }
    const after = i + delim.length;
    if (s.startsWith('--', after)) return out;
    const nl = s.indexOf('\n', after);
    if (nl < 0) return out;
    start = nl + 1;
    pos = start;
  }
  // 끝 경계가 없음(잘린 원문): 마지막 조각을 있는 데까지.
  if (start >= 0 && start < s.length) out.push(body.subarray(start));
  return out;
}

// ───────────────────────── 본문 고르기 · 첨부 ─────────────────────────

const isAttachment = (n: MimeNode): boolean => {
  if (n.disposition === 'attachment') return true;
  if (n.type === 'message/rfc822') return true;
  if (n.type !== 'text/plain' && n.type !== 'text/html') return true;
  return Boolean(n.dispParams.filename || n.params.name);
};

/**
 * 본문으로 보일 부분: 글(text/plain, 여럿이면 이어 붙인다) · HTML(처음 것 하나) · 첨부(그 밖의 잎).
 * multipart/alternative는 글과 HTML을 각각 하나씩 고르고, 나머지 대안은 버린다.
 */
export function bodyNodes(root: MimeNode): { text: MimeNode[]; html: MimeNode | null; attachments: MimeNode[] } {
  const text: MimeNode[] = [];
  let html: MimeNode | null = null;
  const attachments: MimeNode[] = [];
  const visit = (n: MimeNode, depth: number): void => {
    if (depth > MAX_DEPTH) return;
    if (n.type.startsWith('multipart/') && n.children.length) {
      if (n.type === 'multipart/alternative') {
        const leaves = (x: MimeNode): MimeNode[] => (x.children.length ? x.children.flatMap(leaves) : [x]);
        const all = n.children.flatMap(leaves);
        const plain = all.find((c) => c.type === 'text/plain' && !isAttachment(c));
        const rich = all.find((c) => c.type === 'text/html' && !isAttachment(c));
        if (plain) text.push(plain);
        if (rich && !html) html = rich;
        // 대안 안의 첨부(관련 그림 등)는 첨부로 둔다.
        for (const c of all) if (c !== plain && c !== rich && isAttachment(c)) attachments.push(c);
        return;
      }
      for (const c of n.children) visit(c, depth + 1);
      return;
    }
    if (isAttachment(n)) attachments.push(n);
    else if (n.type === 'text/html') {
      if (!html) html = n;
      else attachments.push(n);
    } else text.push(n);
  };
  visit(root, 0);
  return { text, html, attachments };
}

/** 첨부 잎 → 이름 · 종류 · 크기(base64면 3/4로 어림). */
export function attachmentList(nodes: MimeNode[]): AttachmentInfo[] {
  return nodes.map((n, i) => {
    const ext = n.type.split('/')[1]?.replace(/[^a-z0-9]/g, '') || 'bin';
    const name = String(n.dispParams.filename || n.params.name || (n.type === 'message/rfc822' ? `첨부된 메일 ${i + 1}.eml` : `첨부 ${i + 1}.${ext}`)).replace(/[\r\n]+/g, ' ').trim();
    const size = n.encoding === 'base64' ? Math.floor((n.size * 3) / 4) : n.size;
    return { part: n.part, name, type: n.type, size, inline: n.disposition === 'inline' || (Boolean(n.id) && n.disposition !== 'attachment'), content_id: n.id };
  });
}

/** 한 부분의 몸통(전송 인코딩 그대로)을 글로. 줄바꿈은 LF 하나로 맞춘다. alreadyDecoded면 전송 인코딩은 이미 풀린 것(IMAP BINARY). */
export function decodePart(n: MimeNode, raw: Buffer, alreadyDecoded = false): string {
  return decodeCharset(alreadyDecoded ? raw : decodeTransfer(raw, n.encoding), n.params.charset).replace(/\r\n?/g, '\n');
}

// ───────────────────────── HTML → 글 ─────────────────────────

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', middot: '·', bull: '•', trade: '™', laquo: '«', raquo: '»' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? whole;
  });
}

/** 링크로 보일 수 있는 주소(그 밖 — javascript: · data: · 상대 주소 — 는 버린다). */
export function safeHref(href: string): string | null {
  const h = href.trim();
  return /^(https?:\/\/|mailto:)[^\s<>"]+$/i.test(h) ? h : null;
}

const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? decodeEntities(m[1] ?? m[2] ?? m[3] ?? '') : null;
};

/**
 * HTML → 글. 화면 · 에이전트에 HTML을 그대로 주지 않기 위한 것이다.
 * 스크립트 · 스타일 · 머리(head) · 주석 · 그림(추적 그림 포함, 주소도 남기지 않는다)은 버린다.
 * 링크는 "글 (실제 주소)"로 — 글과 주소가 같으면 주소만. http(s) · mailto 밖의 주소는 버린다.
 */
export function htmlToText(html: string): string {
  let s = String(html ?? '');
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<(script|style|head|title|template|noscript|iframe|object|svg)\b[\s\S]*?<\/\1\s*>/gi, '');
  // 닫지 않은 스크립트 · 스타일은 끝까지 버린다.
  s = s.replace(/<(script|style)\b[\s\S]*$/gi, '');
  s = s.replace(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi, (_w, attrs: string, inner: string) => {
    const label = decodeEntities(inner.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
    const href = safeHref(attr(` ${attrs}`, 'href') ?? '');
    if (!href) return label;
    const bare = href.replace(/^mailto:/i, '');
    if (!label || label === href || label === bare || `${label}/` === href) return href;
    return `${label} (${href})`;
  });
  s = s.replace(/<img\b[^>]*>/gi, (tag) => {
    const alt = (attr(tag, 'alt') ?? '').trim();
    return alt ? `[그림: ${alt}]` : '';
  });
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<li\b[^>]*>/gi, '\n• ');
  s = s.replace(/<\/(p|div|tr|h[1-6]|li|ul|ol|table|blockquote|section|article|header|footer|pre)\s*>/gi, '\n');
  s = s.replace(/<(p|div|tr|h[1-6]|blockquote|table|section|article|pre)\b[^>]*>/gi, '\n');
  s = s.replace(/<\/t[dh]\s*>/gi, '\t');
  s = s.replace(/<[^>]*>/g, '');
  // 남은 "<"(닫히지 않은 꺾쇠)도 태그로 보이지 않게 지운다.
  s = s.replace(/<[a-z!/?][^\n]*$/gim, '');
  s = decodeEntities(s);
  const lines = s.split('\n').map((l) => l.replace(/[ \t ]+/g, ' ').trim());
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ───────────────────────── 묶기 · 미리보기 ─────────────────────────

const REPLY_PREFIX = /^\s*(?:(?:re|fw|fwd|aw|sv|vs|wg|답장|회신|전달|답신)\s*(?:\[\d+\])?\s*[:：]\s*|\[(?:fw|fwd|전달|회신|답장)\]\s*)+/i;

/** 대화 묶기에 쓰는 제목: 답장 · 전달 머리(Re: · Fwd: · 답장: · [전달] …)를 떼고, 공백을 하나로, 소문자로. */
export function threadSubject(subject: string | null | undefined): string {
  let s = String(subject ?? '').trim();
  for (let i = 0; i < 10; i++) {
    const t = s.replace(REPLY_PREFIX, '');
    if (t === s) break;
    s = t;
  }
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** 답장 · 전달 머리가 붙은 제목인가. */
export const isReplySubject = (subject: string | null | undefined): boolean => REPLY_PREFIX.test(String(subject ?? ''));

/** 목록에 보일 미리보기: 공백을 하나로, n자까지. */
export function previewOf(text: string | null | undefined, n = 200): string {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n)}…` : s;
}
