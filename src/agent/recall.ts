// 과거 기록 검색: 이전 대화·작업의 글에서 찾는다. 모델이 "전에 어떻게 했더라"를 추측하지 않게 한다.
import type { Db, Row } from '../core/db.ts';
import { fmtTime, parseJson } from '../core/util.ts';

export interface RecallHit {
  session_id: string;
  title: string;
  kind: string;
  at: number;
  role: string;
  snippet: string;
}

const like = (w: string) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** 띄어 쓴 낱말이 모두 들어 있는 메시지를 최근 것부터 찾는다. 도구 결과가 아니라 사람과 에이전트가 쓴 글만 본다. */
export function searchHistory(db: Db, query: string, opts: { project_id?: string | null; exclude_session?: string | null; limit?: number } = {}): RecallHit[] {
  const words = query.split(/\s+/).map((w) => w.trim()).filter((w) => w.length >= 2).slice(0, 6);
  if (!words.length) return [];
  const where = words.map(() => "m.content LIKE ? ESCAPE '\\'").join(' AND ');
  const params: unknown[] = words.map(like);
  let sql = `SELECT m.id, m.role, m.content, m.created_at, s.id AS session_id, s.title, s.kind FROM messages m JOIN sessions s ON s.id = m.session_id WHERE ${where} AND s.kind IN ('chat','task')`;
  if (opts.project_id) { sql += ' AND s.project_id = ?'; params.push(opts.project_id); }
  if (opts.exclude_session) { sql += ' AND s.id != ?'; params.push(opts.exclude_session); }
  sql += ' ORDER BY m.id DESC LIMIT 400';
  const hits: RecallHit[] = [];
  const perSession = new Map<string, number>();
  for (const r of db.all(sql, ...params)) {
    const text = parseJson<Row[]>(r.content, []).filter((b) => b.type === 'text').map((b) => String(b.text)).join('\n');
    const low = text.toLowerCase();
    if (!text || text.startsWith('[하네스]') || !words.every((w) => low.includes(w.toLowerCase()))) continue;
    const n = perSession.get(r.session_id) ?? 0;
    if (n >= 3) continue;
    perSession.set(r.session_id, n + 1);
    const at = low.indexOf(words[0]!.toLowerCase());
    const from = Math.max(0, at - 160);
    hits.push({ session_id: r.session_id, title: r.title, kind: r.kind, at: r.created_at, role: r.role, snippet: `${from > 0 ? '…' : ''}${text.slice(from, from + 520).replace(/\n{2,}/g, '\n')}${from + 520 < text.length ? '…' : ''}` });
    if (hits.length >= (opts.limit ?? 8)) break;
  }
  return hits;
}

export function renderRecall(db: Db, query: string, hits: RecallHit[], journal: Row[]): string {
  if (!hits.length && !journal.length) return `"${query}"에 맞는 과거 기록이 없습니다. 낱말을 줄이거나 바꿔 보세요. 없으면 없는 것으로 보고 진행합니다.`;
  const parts: string[] = [];
  if (journal.length) parts.push(`작업 일지:\n${journal.map((j) => `- ${fmtTime(j.created_at).slice(0, 16)} [${j.outcome}] ${j.title} — ${String(j.summary).replace(/\s+/g, ' ').slice(0, 240)}`).join('\n')}`);
  for (const h of hits) parts.push(`── ${fmtTime(h.at).slice(0, 16)} · ${h.kind === 'task' ? '작업' : '대화'} "${h.title}" (${h.session_id}) · ${h.role === 'user' ? '사용자' : '에이전트'}\n${h.snippet}`);
  return parts.join('\n\n');
}
