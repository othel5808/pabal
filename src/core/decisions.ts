// 사용자가 이 작업에 대해 정한 것: 검토 지시문의 "## 사용자가 정한 것" 절.
// 사용자(웹 · CLI · 허용된 Discord 사용자)가 쓴 것만 싣는다 — 에이전트 · 작업자 · 감독이 남긴 글은 싣지 않는다.
// 운영자(CLI로 사람 대신 Iris를 부리는 AI, actor operator:cli)가 쓴 것은 "## 운영자 의견 (사용자 결정이 아님)" 절로 따로 싣는다.
// 글쓴이는 이미 저장되는 actor 문자열(comments.author · inbox.resolved_by)로 가린다(noteAuthor). 신원 확인이 아니라 붙인 이름표다.
import type { Db, Row } from './db.ts';
import { fmtTime, parseJson } from './util.ts';

/** 절 본문(머리글 · 고정 글 제외)의 길이 상한(글자). */
export const DECISIONS_LIMIT = 4000;

export const DECISIONS_HEAD = [
  '## 사용자가 정한 것',
  "아래는 사용자가 이 작업에 대해 정한 것이다. 이 결정과 어긋나는 지적은 막는 결함으로 내지 않는다. 결정이 위험하다고 보면 권고에 '[결정 재검토]'를 붙여 적는다. 단, 비밀값 유출 · 데이터 손실 · 승인 없는 외부 동작은 결정과 상관없이 막는 결함이다.",
].join('\n');

/** 사용자가 쓴 것인가. 사용자 조작 경로(웹 user:web · CLI user:cli · Discord user:discord:<id>)는 모두 user: 로 시작한다. */
export function byUser(actor: string | null | undefined): boolean {
  return typeof actor === 'string' && actor.startsWith('user:');
}

/** CLI가 --as operator(또는 IRIS_ACTOR=operator)로 부를 때의 actor. */
export const OPERATOR_ACTOR = 'operator:cli';
/** 이 기능 전에 운영자가 손으로 붙이던 표시. 예전 데이터는 글이 이것으로 시작하면 운영자 것으로 본다(다시 쓰지 않는다). */
export const OPERATOR_MARK = '[운영자]';

export type NoteAuthor = 'user' | 'operator' | 'other';

/**
 * 메모 · 추가 지시의 글쓴이. operator: → 운영자. user: → 사용자, 단 글이 "[운영자]"로 시작하면(예전 데이터) 운영자.
 * 그 밖(감독 supervisor: · 에이전트 · 작업자 · 엔진)은 other — 그 처리는 바꾸지 않는다.
 */
export function noteAuthor(actor: string | null | undefined, text: string | null | undefined): NoteAuthor {
  if (typeof actor === 'string' && actor.startsWith('operator:')) return 'operator';
  if (byUser(actor)) return String(text ?? '').trimStart().startsWith(OPERATOR_MARK) ? 'operator' : 'user';
  return 'other';
}

/** 작업 지시문 · 새 작업 본문의 운영자 의견 절 머리(고정 글). */
export const OPERATOR_WORK_HEAD = [
  '## 운영자 의견 (사용자 결정이 아님)',
  '아래는 Iris를 대신 부리는 운영자(AI)가 적은 의견이다. 사용자가 정한 것이 아니다. 참고해 따져 보고, 지시서 · 사용자 결정과 어긋나면 지시서 · 사용자 결정을 따르고 마지막 메시지에 그렇게 했다고 적는다.',
].join('\n');

/**
 * 확인함에서 새 작업을 올릴 때(작업 제안 승인 · 흔들린 시험 고치기 · 가드 만들기) 메모를 새 작업 본문에 넣는 절.
 * 운영자 메모면 운영자 의견 절, 그 밖(사용자 등)은 지금처럼 "## 사용자 추가 지시". 메모가 비면 ''.
 */
export function noteSectionForNewTask(note: string | null | undefined, actor: string): string {
  const t = String(note ?? '').trim();
  if (!t) return '';
  return noteAuthor(actor, t) === 'operator' ? `${OPERATOR_WORK_HEAD}\n${t}` : `## 사용자 추가 지시\n${t}`;
}

/** 작업 피드백에서 사용자 결정 한 덩어리의 머리. */
export const DECISION_HEAD = '사용자 결정: ';
/** 작업 피드백에서 운영자가 확인함 · 다시 실행에서 적은 메모 한 덩어리의 머리. 머리만 읽어도 사용자 결정이 아님을 알게 한다. */
export const OPERATOR_HEAD = '운영자 의견(사용자 결정 아님): ';

/** 피드백 한 덩어리가 운영자 메모인가: 운영자 머리, 또는 예전의 "사용자 결정: [운영자]…". 운영자 것이면 머리를 뗀 본문, 아니면 null. */
export function operatorChunk(chunk: string): string | null {
  if (chunk.startsWith(OPERATOR_HEAD)) return chunk.slice(OPERATOR_HEAD.length);
  if (chunk.startsWith(DECISION_HEAD) && chunk.slice(DECISION_HEAD.length).trimStart().startsWith(OPERATOR_MARK)) return chunk.slice(DECISION_HEAD.length);
  return null;
}

/** 지시문에 실을 피드백: 예전 "사용자 결정: [운영자]…" 덩어리를 운영자 머리로 바꾼다(저장된 글은 그대로 둔다). */
export function feedbackForPrompt(feedback: string): string {
  return feedback.split('\n\n').map((p) => (p.startsWith(DECISION_HEAD) && operatorChunk(p) !== null ? `${OPERATOR_HEAD}${operatorChunk(p)}` : p)).join('\n\n');
}

const WHERE: Record<string, string> = { 'user:web': '웹', 'user:cli': 'CLI', 'operator:cli': 'CLI' };
function whereOf(actor: string): string {
  if (WHERE[actor]) return WHERE[actor]!;
  if (actor.startsWith('user:discord:')) return 'Discord';
  return actor.replace(/^user:/, '');
}

const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' / ').replace(/\s+/g, ' ').trim();

/** 이 작업에 대해 사용자가 정한 것들(시간순): 추가 지시(코멘트)와 확인함에서 답하며 적은 메모. 운영자 것은 빠진다. */
export function userDecisions(db: Db, taskId: string): { at: number; text: string }[] {
  return notesBy(db, taskId, 'user');
}

/** 이 작업에 대해 운영자가 적은 것들(시간순): 운영자 코멘트와 운영자가 확인함에서 적은 메모(예전 "[운영자]" 글 포함). */
export function operatorDecisions(db: Db, taskId: string): { at: number; text: string }[] {
  return notesBy(db, taskId, 'operator');
}

function notesBy(db: Db, taskId: string, who: 'user' | 'operator'): { at: number; text: string }[] {
  const out: { at: number; text: string }[] = [];
  for (const c of db.all('SELECT author, body, created_at FROM comments WHERE task_id = ? ORDER BY created_at', taskId)) {
    if (noteAuthor(c.author, c.body) !== who || !String(c.body ?? '').trim()) continue;
    out.push({ at: c.created_at, text: `[${fmtTime(c.created_at)} · 추가 지시 · ${whereOf(c.author)}] ${oneLine(c.body)}` });
  }
  for (const i of db.all("SELECT title, options, resolution, resolved_note, resolved_by, resolved_at FROM inbox WHERE task_id = ? AND status = 'resolved' AND resolved_note IS NOT NULL ORDER BY resolved_at", taskId)) {
    if (noteAuthor(i.resolved_by, i.resolved_note) !== who || !String(i.resolved_note).trim()) continue;
    const label = parseJson<Row[]>(i.options, []).find((o) => o.id === i.resolution)?.label ?? i.resolution;
    out.push({ at: i.resolved_at, text: `[${fmtTime(i.resolved_at)} · 확인함 · ${whereOf(i.resolved_by)}] "${oneLine(i.title)}" → ${label}: ${oneLine(i.resolved_note)}` });
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * 검토 지시문에 실을 절. 결정이 없으면 text는 null.
 * 본문이 상한을 넘으면 오래된 것부터 빼고 뺀 수를 적는다. 가장 새 결정 하나가 혼자 상한을 넘으면 그 끝을 줄인다.
 */
export function decisionsSection(entries: { text: string }[], limit = DECISIONS_LIMIT, head = DECISIONS_HEAD, what = '결정'): { text: string | null; kept: number; dropped: number } {
  if (!entries.length) return { text: null, kept: 0, dropped: 0 };
  const lines: string[] = [];
  let size = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    const line = `- ${entries[i]!.text}`;
    if (size + line.length + 1 > limit) {
      if (!lines.length) lines.unshift(`${line.slice(0, Math.max(0, limit - 2))}…`);
      break;
    }
    lines.unshift(line);
    size += line.length + 1;
  }
  const dropped = entries.length - lines.length;
  const note = dropped ? `\n(앞선 ${what} ${dropped}건은 길이 때문에 싣지 않음)` : '';
  return { text: `${head}\n${lines.join('\n')}${note}`, kept: lines.length, dropped };
}

export const OPERATOR_SECTION_HEAD = [
  '## 운영자 의견 (사용자 결정이 아님)',
  '아래는 운영자(AI)의 의견이다. 사용자 결정이 아니므로, 이 의견과 어긋난다는 이유로 지적을 거두지 않는다. 막는 결함의 기준은 그대로다.',
].join('\n');

/** 검토 지시문의 운영자 의견 절. 길이 상한 · 오래된 것부터 빼는 규칙은 decisionsSection과 같다. 없으면 text는 null. */
export function operatorSection(entries: { text: string }[], limit = DECISIONS_LIMIT): { text: string | null; kept: number; dropped: number } {
  return decisionsSection(entries, limit, OPERATOR_SECTION_HEAD, '의견');
}

/** 작업 상세: 다음 검토에 실릴 결정 수(뺀 것 포함). */
export function reviewDecisionsInfo(db: Db, taskId: string): { count: number; dropped: number; total: number } {
  const all = userDecisions(db, taskId);
  const s = decisionsSection(all);
  return { count: s.kept, dropped: s.dropped, total: all.length };
}
