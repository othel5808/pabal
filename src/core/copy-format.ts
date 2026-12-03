// 복사 · 내보내기 형식 만들기(R11). 화면에 그려진 모양이 아니라 메시지 원문(Markdown)의 구조에서 만든다 — 화면 폭이 달라도 결과가 같다.
// 화면(web)과 CLI가 같이 쓴다. 바깥 패키지 · Node API를 쓰지 않는다(브라우저에서도 돈다).
// 다루는 문법: 제목(#) · 문단 · 굵게 · 기울임 · 취소선 · 코드(`…`) · 링크 · 자동 링크 · 칸 안 줄 바꿈(<br>) · 목록(겹침 · 번호 시작 값) ·
// 인용(>) · 가로줄 · 코드 블록(``` · ~~~) · 표(GFM, 정렬). 그 밖의 HTML 태그는 글자로 둔다.

// ───────────────────────── 구조 ─────────────────────────

export type Align = 'left' | 'center' | 'right' | null;
export type MdBlock =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'code'; lang: string; code: string }
  | { type: 'list'; ordered: boolean; start: number; items: MdBlock[][] }
  | { type: 'table'; align: Align[]; header: string[]; rows: string[][] }
  | { type: 'quote'; blocks: MdBlock[] }
  | { type: 'hr' };

interface Located { block: MdBlock; from: number; to: number }

const FENCE = /^( {0,3})(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
const LIST = /^( *)([-+*]|\d{1,9}[.)])([ \t]+|$)/;
const DELIM = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

const blank = (s: string): boolean => /^[ \t]*$/.test(s);
const indentOf = (s: string): number => {
  let n = 0;
  for (const ch of s) {
    if (ch === ' ') n++;
    else if (ch === '\t') n += 4 - (n % 4);
    else break;
  }
  return n;
};
/** 앞쪽 공백을 n칸까지 덜어 낸다(탭은 4칸). */
function dedent(s: string, n: number): string {
  let i = 0;
  let w = 0;
  while (i < s.length && w < n && (s[i] === ' ' || s[i] === '\t')) {
    w += s[i] === '\t' ? 4 - (w % 4) : 1;
    i++;
  }
  return s.slice(i);
}

/** 표 한 줄을 칸으로 나눈다. 코드 안의 |와 \|는 나누지 않는다. */
function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  let tick = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === '\\' && s[i + 1] === '|') {
      cur += tick ? '|' : '\\|';
      i++;
    } else if (ch === '`') {
      let n = 1;
      while (s[i + n] === '`') n++;
      if (!tick) tick = n;
      else if (tick === n) tick = 0;
      cur += '`'.repeat(n);
      i += n - 1;
    } else if (ch === '|' && !tick) {
      cells.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function isTableStart(lines: string[], i: number): boolean {
  const head = lines[i];
  const delim = lines[i + 1];
  if (head === undefined || delim === undefined || !head.includes('|') || !DELIM.test(delim) || !delim.includes('-')) return false;
  if (indentOf(head) > 3) return false;
  return splitRow(head).length === splitRow(delim).length;
}

function startsBlock(lines: string[], i: number): boolean {
  const l = lines[i]!;
  return FENCE.test(l) || HR.test(l) || HEADING.test(l) || QUOTE.test(l) || isTableStart(lines, i) || (LIST.test(l) && indentOf(l) <= 3 && !blank(l.replace(LIST, '')));
}

/** 인용 · 목록 안(depth > 0)에서 찾은 표 · 코드 블록의 원문 조각을 받는다. */
type PartSink = (kind: 'table' | 'code', source: string) => void;

function parseLines(lines: string[], sink?: PartSink, depth = 0): Located[] {
  const out: Located[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (blank(line)) {
      i++;
      continue;
    }
    const from = i;
    const fence = FENCE.exec(line);
    if (fence) {
      const [, ind, mark, lang] = fence;
      const body: string[] = [];
      i++;
      while (i < lines.length) {
        const l = lines[i]!;
        const close = new RegExp(`^ {0,3}${mark![0] === '`' ? '`' : '~'}{${mark!.length},}[ \\t]*$`);
        if (close.test(l)) {
          i++;
          break;
        }
        body.push(dedent(l, ind!.length));
        i++;
      }
      out.push({ block: { type: 'code', lang: lang ?? '', code: body.join('\n') }, from, to: i });
      if (sink && depth > 0) sink('code', lines.slice(from, i).join('\n'));
      continue;
    }
    if (HR.test(line)) {
      out.push({ block: { type: 'hr' }, from, to: ++i });
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      out.push({ block: { type: 'heading', level: h[1]!.length, text: (h[2] ?? '').trim() }, from, to: ++i });
      continue;
    }
    if (isTableStart(lines, i)) {
      const header = splitRow(line);
      const align = splitRow(lines[i + 1]!).map((c): Align => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : null));
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && !blank(lines[i]!) && lines[i]!.includes('|') && !FENCE.test(lines[i]!)) {
        const cells = splitRow(lines[i]!);
        // 머리보다 칸이 많은 줄은 표의 행이 아니다(넘치는 칸을 버리지 않도록 표를 여기서 끝내고 그 줄은 글로 둔다).
        if (cells.length > header.length) break;
        rows.push(header.map((_, k) => cells[k] ?? ''));
        i++;
      }
      out.push({ block: { type: 'table', align, header, rows }, from, to: i });
      if (sink && depth > 0) sink('table', lines.slice(from, i).join('\n'));
      continue;
    }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) body.push(lines[i++]!.replace(QUOTE, ''));
      out.push({ block: { type: 'quote', blocks: parseLines(body, sink, depth + 1).map((x) => x.block) }, from, to: i });
      continue;
    }
    const lm = LIST.exec(line);
    if (lm && indentOf(line) <= 3) {
      const r = parseList(lines, i, sink, depth);
      out.push({ block: r.block, from, to: r.end });
      i = r.end;
      continue;
    }
    const para: string[] = [line.trim()];
    i++;
    while (i < lines.length && !blank(lines[i]!) && !startsBlock(lines, i)) para.push(lines[i++]!.trim());
    out.push({ block: { type: 'paragraph', text: para.join('\n') }, from, to: i });
  }
  return out;
}

function parseList(lines: string[], start: number, sink?: PartSink, depth = 0): { block: MdBlock; end: number } {
  const first = LIST.exec(lines[start]!)!;
  const base = indentOf(lines[start]!);
  const ordered = /\d/.test(first[2]!);
  const delim = ordered ? first[2]!.slice(-1) : first[2]!;
  const items: MdBlock[][] = [];
  let i = start;
  while (i < lines.length) {
    const m = LIST.exec(lines[i]!);
    if (!m) break;
    const ind = indentOf(lines[i]!);
    const sameKind = ordered ? /\d/.test(m[2]!) && m[2]!.slice(-1) === delim : m[2] === delim;
    if (ind > base + 3 || ind < base || !sameKind) break;
    const offset = ind + m[2]!.length + Math.max(1, Math.min(m[3]!.length, 4));
    const body: string[] = [lines[i]!.slice(m[0].length)];
    i++;
    let lastBlank = false;
    while (i < lines.length) {
      const l = lines[i]!;
      if (blank(l)) {
        body.push('');
        lastBlank = true;
        i++;
        continue;
      }
      const li = indentOf(l);
      const nested = LIST.test(l) && li > ind;
      if (li >= offset || nested) {
        body.push(dedent(l, Math.min(li, offset)));
        lastBlank = false;
        i++;
        continue;
      }
      // 들여 쓰지 않은 이어지는 줄(게으른 이어 쓰기)은 문단이 이어질 때만 받는다.
      if (!lastBlank && !startsBlock(lines, i)) {
        body.push(l.trim());
        i++;
        continue;
      }
      break;
    }
    while (body.length && blank(body[body.length - 1]!)) body.pop();
    items.push(parseLines(body, sink, depth + 1).map((x) => x.block));
  }
  return { block: { type: 'list', ordered, start: ordered ? Number.parseInt(first[2]!, 10) : 1, items }, end: i };
}

const toLines = (src: string): string[] => src.replace(/\r\n?/g, '\n').split('\n');

export function parseMarkdown(src: string): MdBlock[] {
  return parseLines(toLines(src)).map((x) => x.block);
}

// ───────────────────────── 글 안의 서식 ─────────────────────────

type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'br' }
  | { t: 'strong' | 'em' | 'del'; c: Inline[] }
  | { t: 'link'; href: string; c: Inline[] };

const ESCAPABLE = /[\\`*_{}[\]()#+\-.!|~<>"'&]/;

function findClose(s: string, from: number, mark: string): number {
  let i = from;
  while (i < s.length) {
    if (s[i] === '\\') {
      i += 2;
      continue;
    }
    if (s[i] === '`') {
      let n = 1;
      while (s[i + n] === '`') n++;
      const end = s.indexOf('`'.repeat(n), i + n);
      if (end > 0) {
        i = end + n;
        continue;
      }
    }
    if (s.startsWith(mark, i) && i > from && !/\s/.test(s[i - 1]!)) return i;
    i++;
  }
  return -1;
}

function parseInline(s: string): Inline[] {
  const out: Inline[] = [];
  let text = '';
  const flush = () => {
    if (text) out.push({ t: 'text', v: text });
    text = '';
  };
  let i = 0;
  while (i < s.length) {
    const ch = s[i]!;
    if (ch === '\\' && i + 1 < s.length && ESCAPABLE.test(s[i + 1]!)) {
      text += s[i + 1];
      i += 2;
      continue;
    }
    if (ch === '\n') {
      text += '\n';
      i++;
      continue;
    }
    if (ch === '`') {
      let n = 1;
      while (s[i + n] === '`') n++;
      const end = s.indexOf('`'.repeat(n), i + n);
      if (end > 0) {
        flush();
        let v = s.slice(i + n, end);
        if (/^ .* $/.test(v)) v = v.slice(1, -1);
        out.push({ t: 'code', v });
        i = end + n;
        continue;
      }
      text += '`'.repeat(n);
      i += n;
      continue;
    }
    const br = /^<br\s*\/?>/i.exec(s.slice(i));
    if (br) {
      flush();
      out.push({ t: 'br' });
      i += br[0].length;
      continue;
    }
    const auto = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec(s.slice(i));
    if (auto) {
      flush();
      out.push({ t: 'link', href: auto[1]!, c: [{ t: 'text', v: auto[1]! }] });
      i += auto[0].length;
      continue;
    }
    if (ch === '[') {
      const close = findClose(s, i + 1, ']');
      const m = close > 0 ? /^\(\s*<?([^\s()<>]*(?:\([^\s()]*\)[^\s()<>]*)*)>?(?:\s+"[^"]*")?\s*\)/.exec(s.slice(close + 1)) : null;
      if (m) {
        flush();
        out.push({ t: 'link', href: m[1]!, c: parseInline(s.slice(i + 1, close)) });
        i = close + 1 + m[0].length;
        continue;
      }
    }
    const pairs: [string, 'strong' | 'em' | 'del'][] = [['**', 'strong'], ['__', 'strong'], ['~~', 'del'], ['*', 'em'], ['_', 'em']];
    let matched = false;
    for (const [mark, t] of pairs) {
      if (!s.startsWith(mark, i)) continue;
      // _는 낱말 안(snake_case)에서는 서식이 아니다.
      if (mark[0] === '_' && i > 0 && /[\p{L}\p{N}]/u.test(s[i - 1]!)) continue;
      if (/\s/.test(s[i + mark.length] ?? ' ')) continue;
      const end = findClose(s, i + mark.length, mark);
      if (end < 0) continue;
      if (mark[0] === '_' && /[\p{L}\p{N}]/u.test(s[end + mark.length] ?? '')) continue;
      flush();
      out.push({ t, c: parseInline(s.slice(i + mark.length, end)) });
      i = end + mark.length;
      matched = true;
      break;
    }
    if (matched) continue;
    text += ch;
    i++;
  }
  flush();
  return out;
}

// ───────────────────────── HTML ─────────────────────────

export const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const safeHref = (href: string): string | null => (/^(https?:|mailto:|#|\/(?!\/))/i.test(href) ? href : null);

function inlineHtml(nodes: Inline[]): string {
  return nodes
    .map((n) => {
      if (n.t === 'text') return escapeHtml(n.v);
      if (n.t === 'code') return `<code>${escapeHtml(n.v)}</code>`;
      if (n.t === 'br') return '<br>';
      if (n.t === 'link') {
        const href = safeHref(n.href);
        return href ? `<a href="${escapeHtml(href)}">${inlineHtml(n.c)}</a>` : `${inlineHtml(n.c)} (${escapeHtml(n.href)})`;
      }
      return `<${n.t}>${inlineHtml(n.c)}</${n.t}>`;
    })
    .join('');
}

const TABLE_STYLE = 'border-collapse:collapse';
const CELL_STYLE = 'border:1px solid #999;padding:4px 8px';

function blockHtml(b: MdBlock, tight = false): string {
  switch (b.type) {
    case 'heading':
      return `<h${b.level}>${inlineHtml(parseInline(b.text))}</h${b.level}>`;
    case 'paragraph':
      return tight ? inlineHtml(parseInline(b.text)) : `<p>${inlineHtml(parseInline(b.text))}</p>`;
    case 'code':
      return `<pre><code${b.lang ? ` class="language-${escapeHtml(b.lang)}"` : ''}>${escapeHtml(b.code)}</code></pre>`;
    case 'hr':
      return '<hr>';
    case 'quote':
      return `<blockquote>\n${b.blocks.map((x) => blockHtml(x)).join('\n')}\n</blockquote>`;
    case 'list': {
      const tag = b.ordered ? 'ol' : 'ul';
      const open = b.ordered && b.start !== 1 ? `<ol start="${b.start}">` : `<${tag}>`;
      const items = b.items.map((blocks) => {
        const t = blocks.filter((x) => x.type === 'paragraph').length <= 1;
        return `<li>${blocks.map((x, k) => (k === 0 ? '' : '\n') + blockHtml(x, t)).join('')}</li>`;
      });
      return `${open}\n${items.join('\n')}\n</${tag}>`;
    }
    case 'table': {
      const cellStyle = (k: number) => ` style="${CELL_STYLE}${b.align[k] ? `;text-align:${b.align[k]}` : ''}"`;
      const head = b.header.map((c, k) => `<th${cellStyle(k)}>${inlineHtml(parseInline(c))}</th>`).join('\n');
      const rows = b.rows.map((r) => `<tr>\n${r.map((c, k) => `<td${cellStyle(k)}>${inlineHtml(parseInline(c))}</td>`).join('\n')}\n</tr>`).join('\n');
      return `<table border="1" style="${TABLE_STYLE}">\n<thead>\n<tr>\n${head}\n</tr>\n</thead>\n<tbody>\n${rows}\n</tbody>\n</table>`;
    }
  }
}

/** 원문 → HTML 조각(문서 · 메일 · 노션에 붙이면 표가 표로 들어간다). */
export function mdToHtml(src: string): string {
  return parseMarkdown(src).map((b) => blockHtml(b)).join('\n');
}

// ───────────────────────── 일반 텍스트 · 메신저용 ─────────────────────────

type TextMode = 'plain' | 'messenger';

function inlineText(nodes: Inline[], mode: TextMode, inCell = false): string {
  return nodes
    .map((n) => {
      if (n.t === 'text') return inCell ? n.v.replace(/\n/g, ' ') : n.v;
      if (n.t === 'br') return inCell ? ' / ' : '\n';
      if (n.t === 'code') return mode === 'messenger' && !inCell ? `\`${n.v}\`` : n.v;
      if (n.t === 'link') {
        const label = inlineText(n.c, mode, inCell);
        return label === n.href ? label : `${label} (${n.href})`;
      }
      const inner = inlineText(n.c, mode, inCell);
      if (mode === 'plain' || inCell) return inner;
      return n.t === 'strong' ? `**${inner}**` : n.t === 'em' ? `*${inner}*` : `~~${inner}~~`;
    })
    .join('');
}

/** 칸 하나의 글자(서식 표시를 떼고, 칸 안 줄 바꿈은 실제 줄 바꿈으로). TSV · CSV용. */
const cellText = (c: string): string => inlineText(parseInline(c), 'plain').replace(/\r/g, '');

const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]|[\u{1F300}-\u{1FAFF}\u{20000}-\u{3FFFD}]/u;

/** 고정폭 글꼴에서의 글자 폭: 한글 · 한자 · 전각 · 그림 글자는 2칸. */
export function textWidth(s: string): number {
  let w = 0;
  for (const ch of s) w += WIDE.test(ch) ? 2 : /[̀-ͯ​-‏]/.test(ch) ? 0 : 1;
  return w;
}

const pad = (s: string, w: number, align: Align): string => {
  const gap = Math.max(0, w - textWidth(s));
  if (align === 'right') return ' '.repeat(gap) + s;
  if (align === 'center') return ' '.repeat(Math.floor(gap / 2)) + s + ' '.repeat(gap - Math.floor(gap / 2));
  return s + ' '.repeat(gap);
};

function textTable(b: Extract<MdBlock, { type: 'table' }>, mode: TextMode): string {
  const cell = (c: string) => inlineText(parseInline(c), mode, true).trim();
  const head = b.header.map(cell);
  const rows = b.rows.map((r) => r.map(cell));
  if (mode === 'plain') return [head, ...rows].map((r) => r.join('\t')).join('\n');
  // 메신저는 표를 그리지 못한다: 고정폭 코드 블록 안에 열을 맞춰 세운다.
  const widths = head.map((_, k) => Math.max(1, ...[head, ...rows].map((r) => textWidth(r[k] ?? ''))));
  const line = (r: string[]) => r.map((c, k) => pad(c, widths[k]!, b.align[k] ?? null)).join(' | ');
  const sep = widths.map((w) => '-'.repeat(w)).join('-+-');
  return ['```', line(head), sep, ...rows.map(line), '```'].join('\n');
}

function blockText(b: MdBlock, mode: TextMode): string {
  switch (b.type) {
    case 'heading': {
      const t = inlineText(parseInline(b.text), mode);
      return mode === 'messenger' ? `**${t}**` : t;
    }
    case 'paragraph':
      return inlineText(parseInline(b.text), mode);
    case 'code':
      return mode === 'messenger' ? `\`\`\`${b.lang}\n${b.code}\n\`\`\`` : b.code;
    case 'hr':
      return mode === 'messenger' ? '──────────' : '---';
    case 'quote':
      return b.blocks.map((x) => blockText(x, mode)).join('\n\n').split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n');
    case 'table':
      return textTable(b, mode);
    case 'list':
      return b.items
        .map((blocks, k) => {
          const marker = b.ordered ? `${b.start + k}. ` : '- ';
          const ind = ' '.repeat(marker.length);
          const parts = blocks.map((x) => blockText(x, mode));
          const body = parts.join('\n').split('\n');
          return [marker + (body[0] ?? ''), ...body.slice(1).map((l) => (l ? ind + l : l))].join('\n');
        })
        .join('\n');
  }
}

/** 원문 → 일반 텍스트: 서식 표시를 떼고, 목록 들여쓰기 · 코드 · 표(탭으로 나눈 칸)를 남긴다. */
export function mdToPlain(src: string): string {
  return parseMarkdown(src).map((b) => blockText(b, 'plain')).join('\n\n');
}

/** 원문 → 메신저용(Discord 등): 메신저 Markdown은 두고, 표는 고정폭 코드 블록의 글자 표로, 링크는 "글 (주소)"로. */
export function mdToMessenger(src: string): string {
  return parseMarkdown(src).map((b) => blockText(b, 'messenger')).join('\n\n');
}

// ───────────────────────── 표 전용 ─────────────────────────

export interface PlainTable { header: string[]; rows: string[][] }

/** 원문 속의 표(겹친 목록 · 인용 안의 것까지)를 칸 글자로 뽑는다. */
export function mdTables(src: string): PlainTable[] {
  const out: PlainTable[] = [];
  const walk = (blocks: MdBlock[]) => {
    for (const b of blocks) {
      if (b.type === 'table') out.push({ header: b.header.map(cellText), rows: b.rows.map((r) => r.map(cellText)) });
      else if (b.type === 'quote') walk(b.blocks);
      else if (b.type === 'list') b.items.forEach(walk);
    }
  };
  walk(parseMarkdown(src));
  return out;
}

/** 스프레드시트에 붙일 TSV. 탭 · 줄 바꿈 · 따옴표가 든 칸은 따옴표로 감싼다(스프레드시트가 복사할 때 쓰는 방식). */
export function tableToTsv(t: PlainTable): string {
  const q = (c: string) => (/[\t\n"]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  return [t.header, ...t.rows].map((r) => r.map(q).join('\t')).join('\n');
}

/** CSV(RFC 4180): 쉼표 · 따옴표 · 줄 바꿈이 든 칸과 앞뒤 공백이 있는 칸은 따옴표로 감싸고, 줄은 CRLF로 나눈다. */
export function tableToCsv(t: PlainTable): string {
  const q = (c: string) => (/[,"\n]|^\s|\s$/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  return [t.header, ...t.rows].map((r) => r.map(q).join(',')).join('\r\n');
}

// ───────────────────────── 복사 단추가 쓰는 것 ─────────────────────────

export type CopyFormat = 'html' | 'markdown' | 'tsv' | 'csv' | 'plain' | 'messenger';

export const COPY_FORMATS: Record<CopyFormat, { label: string; description: string }> = {
  html: { label: '서식 있는 텍스트', description: '문서 · 메일 · 노션에 붙이면 표가 표로 들어갑니다' },
  markdown: { label: 'Markdown 원문', description: '메시지 원문 그대로' },
  tsv: { label: '표 — 스프레드시트용 (TSV)', description: '엑셀 · 구글 시트에 붙이면 칸이 나뉩니다' },
  csv: { label: '표 — CSV', description: '쉼표로 나눈 표' },
  plain: { label: '일반 텍스트', description: '서식 표시를 뗀 글' },
  messenger: { label: '메신저용', description: 'Discord처럼 표를 못 그리는 곳 — 표는 글자 표로' },
};

/** 원문의 종류: markdown(에이전트의 답 · 보고) · text(글 그대로 — 메일 본문처럼 Markdown으로 읽으면 안 되는 것). */
export type SourceKind = 'markdown' | 'text';

/** 이 원문에서 고를 수 있는 형식. 표 전용(TSV · CSV)은 표가 있을 때만. 글 그대로인 본문은 서식 있는 텍스트 · 일반 텍스트만. */
export function copyFormats(src: string, kind: SourceKind = 'markdown'): CopyFormat[] {
  if (kind === 'text') return ['html', 'plain'];
  const tables = mdTables(src).length > 0;
  return (['html', 'markdown', 'tsv', 'csv', 'plain', 'messenger'] as CopyFormat[]).filter((f) => tables || (f !== 'tsv' && f !== 'csv'));
}

/** 글 그대로인 본문 → HTML: 글자는 이스케이프하고 빈 줄은 문단, 줄 바꿈은 <br>. */
export function textToHtml(src: string): string {
  return src.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/).map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>\n')}</p>`).join('\n');
}

/** 클립보드에 넣을 것. html이 있으면 text와 함께 넣는다(받는 곳이 고른다). */
export function buildCopy(src: string, format: CopyFormat, kind: SourceKind = 'markdown'): { text: string; html?: string } {
  if (kind === 'text') return format === 'html' ? { html: textToHtml(src), text: src } : { text: src };
  switch (format) {
    case 'html':
      return { html: mdToHtml(src), text: mdToPlain(src) };
    case 'markdown':
      return { text: src };
    case 'tsv':
      return { text: mdTables(src).map(tableToTsv).join('\n\n') };
    case 'csv':
      return { text: mdTables(src).map(tableToCsv).join('\r\n\r\n') };
    case 'plain':
      return { text: mdToPlain(src) };
    case 'messenger':
      return { text: mdToMessenger(src) };
  }
}

export interface MdPart { kind: 'table' | 'code'; source: string }
export interface MdSegment { kind: 'text' | 'table' | 'code'; source: string; parts?: MdPart[] }

/**
 * 메시지를 화면에 그릴 조각: 표와 코드 블록은 따로(각각 복사 단추를 단다), 그 밖은 이어서. 조각은 원문 줄 그대로다.
 * 글 조각 안(인용 · 목록)에 든 표 · 코드 블록은 parts로 함께 내놓는다 — 들여쓰기 · 인용 표시를 덜어 낸 원문이다.
 */
export function mdSegments(src: string): MdSegment[] {
  const lines = toLines(src);
  const out: MdSegment[] = [];
  let textFrom = -1;
  let textTo = -1;
  const flushText = () => {
    if (textFrom >= 0) {
      const part = lines.slice(textFrom, textTo);
      const parts: MdPart[] = [];
      parseLines(part, (kind, source) => parts.push({ kind, source: source.replace(/\n+$/, '') }));
      out.push({ kind: 'text', source: part.join('\n'), ...(parts.length ? { parts } : {}) });
    }
    textFrom = -1;
  };
  for (const x of parseLines(lines)) {
    if (x.block.type === 'table' || x.block.type === 'code') {
      flushText();
      out.push({ kind: x.block.type, source: lines.slice(x.from, x.to).join('\n') });
    } else {
      if (textFrom < 0) textFrom = x.from;
      textTo = x.to;
    }
  }
  flushText();
  return out.map((s) => ({ ...s, source: s.source.replace(/\n+$/, '') }));
}
