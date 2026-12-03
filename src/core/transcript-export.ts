// 대화 내보내기(R11): 대화 전체나 고른 범위를 .md · .html 파일 내용으로 만든다. 웹(내려받기)과 CLI(iris session export)가 같이 쓴다.
// 사람과 에이전트의 글만 싣는다 — 하네스가 붙인 부분(환경 · 안내 · 첨부 설명 · 이어 온 발췌) · 도구 호출과 결과 · 설정 기록은 뺀다.
// 바깥 패키지 · Node API를 쓰지 않는다(브라우저에서도 돈다).
import { escapeHtml, mdToHtml } from './copy-format.ts';

export interface ExportMessage {
  id: number;
  role: string;
  kind?: string | null;
  content: unknown;
  created_at: number;
}

export interface ExportEntry {
  id: number;
  /** user: 사람 · assistant: 에이전트 · relay: 다른 대화나 우편함에서 넘어온 글(사람의 말이 아님) */
  who: 'user' | 'assistant' | 'relay';
  text: string;
  at: number;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 이어 온 대화의 첫 요청에 하네스가 붙인 발췌를 뗀다. 첫 요청이 아니거나 이 대화가 든 발췌가 아니면 그대로 둔다. */
export function stripCarry(text: string, carry: { from_session?: unknown } | null | undefined, first: boolean): string {
  if (!first || typeof carry?.from_session !== 'string' || !carry.from_session) return text;
  const head = `<이어 온 대화>\n\\[Iris 하네스\\] 아래는 이전 대화 「[^\n]*」\\(id ${escapeRe(carry.from_session)}\\)에서 사람과 에이전트가 나눈 글의 발췌다\\.`;
  return text.replace(new RegExp(`^\\s*${head}[\\s\\S]*?\\n<\\/이어 온 대화>\\s*`), '');
}

/**
 * 사용자 메시지에서 하네스가 붙인 환경 · 첨부 설명 · (이어 온 대화의 첫 요청이면) 발췌를 떼고, 하네스 안내(맞는 스킬 · 관련 교훈)는 따로 돌려준다.
 * 화면의 말풍선(web/src/pages/Chat.tsx)과 내보내기가 같이 쓴다.
 */
export function splitUserText(raw: string, carry: { from_session?: unknown } | null = null, first = false): { text: string; hint: string | undefined } {
  const body = stripCarry(raw.replace(/^<환경>[\s\S]*?<\/환경>\s*/, ''), carry, first);
  const hint = /<하네스 안내>\n?([\s\S]*?)\n?<\/하네스 안내>/.exec(body)?.[1];
  const text = body
    .replace(/\s*<하네스 안내>[\s\S]*?<\/하네스 안내>\s*/, '')
    .replace(/\s*<첨부 파일>[\s\S]*?<\/첨부 파일>/g, '')
    .replace(/\s*<첨부 내용 [^>]*>[\s\S]*?<\/첨부 내용>/g, '');
  return { text, hint };
}

/** 사용자의 말이 아닌 요청(다른 대화의 에이전트 · 넘긴 일의 보고 · 비서의 편지)의 머리. */
export const RELAY_HEADS: [RegExp, string][] = [
  [/^【다른 대화의 에이전트가 넘긴 요청/, '다른 대화에서 넘어온 요청 — 사용자의 말이 아님'],
  [/^【넘긴 일의 보고/, '넘긴 일의 보고 — 사용자의 말이 아님'],
  [/^【AI 비서의 편지/, '비서의 편지 — 사용자의 말이 아님'],
];

type Block = { type?: string; text?: unknown };
const textOf = (content: unknown, sep: string): string =>
  (Array.isArray(content) ? (content as Block[]) : []).filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => String(b.text)).join(sep);

/** 대화 기록을 내보낼 글 목록으로. 화면(Transcript)이 사람에게 보이는 글과 같은 규칙으로 고른다. */
export function transcriptEntries(messages: ExportMessage[], carry: { from_session?: unknown } | null | undefined): ExportEntry[] {
  const firstUser = messages.find((m) => m.role === 'user' && (m.kind ?? 'normal') === 'normal' && textOf(m.content, '\n'))?.id;
  const out: ExportEntry[] = [];
  for (const m of messages) {
    const kind = m.kind ?? 'normal';
    if (kind === 'setting' || kind === 'handover' || kind === 'summary') continue;
    if (m.role === 'assistant') {
      const text = textOf(m.content, '\n\n').trim();
      if (text) out.push({ id: m.id, who: 'assistant', text, at: m.created_at });
      continue;
    }
    if (m.role !== 'user') continue;
    const { text: raw } = splitUserText(textOf(m.content, '\n'), carry ?? null, m.id === firstUser);
    const text = raw.trim();
    if (!text || text.startsWith('[하네스]')) continue;
    if (RELAY_HEADS.some(([re]) => re.test(text))) out.push({ id: m.id, who: 'relay', text: text.split('\n---\n(하네스 안내)')[0]!.trim(), at: m.created_at });
    else out.push({ id: m.id, who: 'user', text, at: m.created_at });
  }
  return out;
}

export interface ExportInfo {
  id: string;
  title: string;
  profile?: string | null;
  project?: string | null;
}

export interface ExportOptions {
  format: 'md' | 'html';
  /** 메시지 번호(포함). 비우면 처음부터 · 끝까지. */
  from?: number | null;
  to?: number | null;
  now: number;
}

const WHO: Record<ExportEntry['who'], string> = { user: '사용자', assistant: '에이전트', relay: '넘어온 글' };
const two = (n: number): string => String(n).padStart(2, '0');
const stamp = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

/** 내보낸 파일 이름: 제목(파일 이름에 못 쓰는 글자는 _) + 내보낸 때. */
function fileName(title: string, now: number, ext: string): string {
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60) || 'iris-대화';
  return `${base}-${stamp(now).replace(/[-:]/g, '').replace(' ', '-')}.${ext}`;
}

/** 대화(또는 고른 범위)를 파일 내용으로. 범위에 글이 없으면 거절한다. 이어진 같은 쪽의 글(도구를 쓰며 나눠 쓴 답)은 한 덩이로 묶는다. */
export function exportTranscript(info: ExportInfo, entries: ExportEntry[], opts: ExportOptions): { filename: string; mime: string; content: string; count: number } {
  let lo = opts.from ?? -Infinity;
  let hi = opts.to ?? Infinity;
  if (lo > hi) [lo, hi] = [hi, lo];
  const picked = entries.filter((e) => e.id >= lo && e.id <= hi);
  if (!picked.length) throw new Error('고른 범위에 내보낼 메시지가 없습니다.');
  const groups: { who: ExportEntry['who']; at: number; text: string }[] = [];
  for (const e of picked) {
    const last = groups[groups.length - 1];
    if (last && last.who === e.who && e.who === 'assistant') last.text += `\n\n${e.text}`;
    else groups.push({ who: e.who, at: e.at, text: e.text });
  }
  const ranged = opts.from != null || opts.to != null;
  const range = ranged ? `메시지 ${picked[0]!.id}–${picked[picked.length - 1]!.id} (${picked.length}개)` : `전체 (메시지 ${picked.length}개)`;
  const meta = [`대화: ${info.id}`, `프로필: ${info.profile ?? '-'} · 프로젝트: ${info.project ?? '기본 작업 공간'}`, `범위: ${range}`, `내보낸 때: ${stamp(opts.now)}`];
  if (opts.format === 'md') {
    const body = groups.map((g) => `## ${WHO[g.who]} · ${stamp(g.at)}\n\n${g.text}`).join('\n\n');
    return { filename: fileName(info.title, opts.now, 'md'), mime: 'text/markdown;charset=utf-8', count: picked.length, content: `# ${info.title}\n\n${meta.map((m) => `- ${m}`).join('\n')}\n\n---\n\n${body}\n` };
  }
  const style = 'body{font-family:system-ui,sans-serif;max-width:52rem;margin:2rem auto;padding:0 1rem;line-height:1.6}table{border-collapse:collapse}th,td{border:1px solid #999;padding:4px 8px}pre{background:#f4f4f4;padding:.75rem;overflow:auto}section{margin:1.5rem 0}h2{font-size:1rem;color:#555}';
  const sections = groups.map((g) => `<section>\n<h2>${WHO[g.who]} · ${stamp(g.at)}</h2>\n${mdToHtml(g.text)}\n</section>`).join('\n');
  const content = [
    '<!doctype html>',
    '<html lang="ko">',
    '<head>',
    '<meta charset="utf-8">',
    `<title>${escapeHtml(info.title)}</title>`,
    `<style>${style}</style>`,
    '</head>',
    '<body>',
    `<h1>${escapeHtml(info.title)}</h1>`,
    `<ul>\n${meta.map((m) => `<li>${escapeHtml(m)}</li>`).join('\n')}\n</ul>`,
    '<hr>',
    sections,
    '</body>',
    '</html>',
    '',
  ].join('\n');
  return { filename: fileName(info.title, opts.now, 'html'), mime: 'text/html;charset=utf-8', count: picked.length, content };
}
