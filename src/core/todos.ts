// 사용자의 할 일: 사용자가 직접 진행할 일(스케줄 등)을 적어 두는 곳.
// 적어 두기만 한다 — 여기에 있다고 무엇이 실행되지는 않는다(실행은 작업 큐 tasks의 일이다).
// 사용자가 적거나, 에이전트가 사용자의 요청으로 또는 사용자의 일정에 관해 적는다. 에이전트가 적은 것은 어느 대화에서 왜 적었는지 남긴다.
//
// 기한은 사용자의 지역 시간대 기준 "벽시계" 값으로 둔다: 날짜(YYYY-MM-DD)와, 있으면 시각(HH:MM).
// 날짜만 있는 항목은 그날 하루 전체가 기한이다 — 그날이 지나야 "지남"이 된다.
import type { Db, Row } from './db.ts';
import { IrisError, fmtTime, newId, now } from './util.ts';
import { emit } from './events.ts';

export type TodoStatus = 'open' | 'done' | 'dropped';
export const TODO_STATUS: readonly TodoStatus[] = ['open', 'done', 'dropped'];
export const TODO_STATUS_KO: Record<TodoStatus, string> = { open: '열림', done: '끝남', dropped: '버림' };

export interface Due { date: string; time: string | null }

export interface TodoInput {
  title: string;
  note?: string;
  /** "2026-12-03", "2026-12-03 14:30", "오늘", "내일 9:00" … 비우면 기한 없음. */
  due?: string | null;
  /** 에이전트가 적을 때: 어느 대화에서, 왜. 없으면 사용자가 적은 것이다. */
  agent?: { session_id: string | null; reason: string };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** ms → 지역 날짜 "YYYY-MM-DD". */
export function localDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function addDays(ms: number, n: number): number {
  const d = new Date(ms);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

/** 이번 주(월요일 시작)의 마지막 날(일요일)의 지역 날짜. */
export function weekEnd(ms: number): string {
  const dow = new Date(ms).getDay(); // 0 = 일요일
  return localDate(addDays(ms, dow === 0 ? 0 : 7 - dow));
}

function validDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const x = new Date(y, mo - 1, d);
  return x.getFullYear() === y && x.getMonth() === mo - 1 && x.getDate() === d;
}

/**
 * 기한 글 → 날짜와 시각. 비었으면 null(기한 없음). 알아볼 수 없으면 오류.
 * 받는 꼴: "2026-12-03", "2026-12-03 14:30", "2026-12-03T14:30", "오늘" · "today", "내일" · "tomorrow" (뒤에 " 9:00" 가능).
 */
export function parseDue(text: string | null | undefined, at = now()): Due | null {
  const s = (text ?? '').trim();
  if (!s || s === 'none') return null;
  const bad = () => new IrisError('bad_due', `기한을 알아볼 수 없습니다: ${s}. "2026-12-03" 또는 "2026-12-03 14:30"(또는 "오늘" · "내일" 뒤에 시각) 꼴로 적으세요.`);
  const m = /^(\S+?)(?:[ T](\d{1,2}):(\d{2}))?$/.exec(s);
  if (!m) throw bad();
  const word = m[1]!.toLowerCase();
  const date = word === 'today' || word === '오늘' ? localDate(at) : word === 'tomorrow' || word === '내일' ? localDate(addDays(at, 1)) : m[1]!;
  if (!validDate(date)) throw bad();
  if (m[2] === undefined) return { date, time: null };
  const h = Number(m[2]);
  const mi = Number(m[3]);
  if (h > 23 || mi > 59) throw bad();
  return { date, time: `${pad(h)}:${pad(mi)}` };
}

function cleanTitle(t: unknown): string {
  const s = typeof t === 'string' ? t.trim() : '';
  if (!s) throw new IrisError('bad_todo', '할 일의 제목이 비어 있습니다.');
  if (/[\r\n]/.test(s)) throw new IrisError('bad_todo', '할 일의 제목은 한 줄로 적습니다. 자세한 내용은 메모에 적으세요.');
  if (s.length > 300) throw new IrisError('bad_todo', '할 일의 제목이 너무 깁니다(300자까지). 자세한 내용은 메모에 적으세요.');
  return s;
}

/** 기한이 지났는가: 시각이 있으면 그 시각, 날짜만 있으면 그날이 끝났을 때. 열린 항목만 따진다. */
export function isOverdue(t: Row, at = now()): boolean {
  if (t.status !== 'open' || !t.due_date) return false;
  if (!t.due_time) return t.due_date < localDate(at);
  const [y, mo, d] = String(t.due_date).split('-').map(Number);
  const [h, mi] = String(t.due_time).split(':').map(Number);
  return at > new Date(y!, mo! - 1, d!, h!, mi!).getTime();
}

/** 열린 할 일 수와 그중 기한이 지난 수(/api/state). 목록(상한 1000)을 읽지 않고 센다 — 오늘 시각이 있는 것만 읽어 isOverdue와 같은 기준으로 본다. */
export function todoCounts(db: Db, at = now()): { todos_open: number; todos_overdue: number } {
  const today = localDate(at);
  const open = db.get<{ n: number }>("SELECT count(*) AS n FROM todos WHERE status = 'open'")!.n;
  const before = db.get<{ n: number }>("SELECT count(*) AS n FROM todos WHERE status = 'open' AND due_date IS NOT NULL AND due_date < ?", today)!.n;
  const todayTimed = db.all("SELECT status, due_date, due_time FROM todos WHERE status = 'open' AND due_date = ? AND due_time IS NOT NULL", today).filter((t) => isOverdue(t, at)).length;
  return { todos_open: open, todos_overdue: before + todayTimed };
}

/** 화면에 보일 기한: "2026-12-03" 또는 "2026-12-03 14:30". */
export function dueText(t: Row): string {
  return t.due_date ? `${t.due_date}${t.due_time ? ` ${t.due_time}` : ''}` : '';
}

/** 메일에서 만든 할 일이면 그 메일(제목 · 보낸이 · 계정). 메일이 사본에서 지워졌으면 null. */
function mailRef(db: Db, id: unknown): Row | null {
  if (!id) return null;
  const m = db.get('SELECT m.id, m.subject, m.from_addr, m.date, n.name AS connection_name FROM mail_messages m JOIN connections n ON n.id = m.connection_id WHERE m.id = ?', id);
  if (!m) return null;
  const from = (() => {
    try {
      const a = JSON.parse(m.from_addr)[0];
      return a ? (a.name && a.address ? `${a.name} <${a.address}>` : a.address ?? a.name ?? '') : '';
    } catch {
      return '';
    }
  })();
  return { id: m.id, subject: m.subject, from_text: from, date: m.date, connection_name: m.connection_name };
}

const inflate = (db: Db, t: Row, at: number): Row => ({ ...t, due: dueText(t) || null, overdue: isOverdue(t, at), mail: mailRef(db, t.mail_message_id) });

export function getTodo(db: Db, id: string, at = now()): Row {
  const t = db.get('SELECT * FROM todos WHERE id = ?', id);
  if (!t) throw new IrisError('not_found', `할 일을 찾을 수 없습니다: ${id}`, 404);
  return inflate(db, t, at);
}

export function addTodo(db: Db, i: TodoInput, actor: string, at = now()): Row {
  const title = cleanTitle(i.title);
  const due = parseDue(i.due, at);
  if (i.agent && !i.agent.reason?.trim()) throw new IrisError('bad_todo', '에이전트가 적는 할 일에는 왜 적는지(reason)가 있어야 합니다.');
  const id = newId('td');
  db.run(
    'INSERT INTO todos (id, title, note, due_date, due_time, status, created_by, actor, session_id, reason, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    id, title, (i.note ?? '').trim(), due?.date ?? null, due?.time ?? null, 'open', i.agent ? 'agent' : 'user', actor, i.agent?.session_id ?? null, i.agent?.reason.trim() ?? null, at, at,
  );
  emit(db, { type: 'todo.added', actor, message: `할 일 추가: ${title}${due ? ` (기한 ${due.date}${due.time ? ` ${due.time}` : ''})` : ''}`, data: { todo_id: id, session_id: i.agent?.session_id ?? null } });
  return getTodo(db, id, at);
}

export interface TodoPatch { title?: string; note?: string; due?: string | null }

export function editTodo(db: Db, id: string, p: TodoPatch, actor: string, at = now()): Row {
  const t = getTodo(db, id, at);
  const sets: string[] = [];
  const vals: any[] = [];
  if (p.title !== undefined) {
    sets.push('title = ?');
    vals.push(cleanTitle(p.title));
  }
  if (p.note !== undefined) {
    sets.push('note = ?');
    vals.push(String(p.note ?? '').trim());
  }
  if (p.due !== undefined) {
    const due = parseDue(p.due, at);
    sets.push('due_date = ?', 'due_time = ?');
    vals.push(due?.date ?? null, due?.time ?? null);
  }
  if (!sets.length) return t;
  db.run(`UPDATE todos SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`, ...vals, at, id);
  const after = getTodo(db, id, at);
  emit(db, { type: 'todo.updated', actor, message: `할 일 고침: ${after.title}`, data: { todo_id: id } });
  return after;
}

const STATUS_EVENT: Record<TodoStatus, string> = { open: 'todo.reopened', done: 'todo.done', dropped: 'todo.dropped' };
const STATUS_VERB: Record<TodoStatus, string> = { open: '다시 엶', done: '끝냄', dropped: '버림' };

/** 끝냄(열림 → 끝남) · 다시 열기(끝남 · 버림 → 열림) · 버림(열림 · 끝남 → 버림). 지우지 않는다. */
export function setTodoStatus(db: Db, id: string, status: TodoStatus, actor: string, at = now()): Row {
  if (!TODO_STATUS.includes(status)) throw new IrisError('bad_status', `할 일의 상태는 ${TODO_STATUS.join(' | ')} 중 하나입니다: ${status}`);
  const t = getTodo(db, id, at);
  if (t.status === status) throw new IrisError('no_change', status === 'open' ? '이미 열려 있는 할 일입니다.' : `이미 ${TODO_STATUS_KO[status]} 상태입니다.`, 409);
  if (status === 'done' && t.status === 'dropped') throw new IrisError('bad_status', '버린 할 일은 끝냄으로 바꿀 수 없습니다. 먼저 다시 여세요.', 409);
  db.run('UPDATE todos SET status = ?, done_at = ?, updated_at = ? WHERE id = ?', status, status === 'done' ? at : null, at, id);
  emit(db, { type: STATUS_EVENT[status], actor, message: `할 일 ${STATUS_VERB[status]}: ${t.title}`, data: { todo_id: id } });
  return getTodo(db, id, at);
}

export interface TodoQuery {
  /** 기본 open. all이면 모든 상태. */
  status?: TodoStatus | 'all';
  /** today: 오늘 기한까지(밀린 것 포함) · week: 이번 주 일요일까지(밀린 것 포함). */
  due?: 'today' | 'week';
  /** 기한 날짜 범위(지역 날짜, 양끝 포함). due와 함께 주면 둘 다 적용된다(끝 날짜는 둘 중 이른 것). */
  from?: string;
  to?: string;
  /** 기한 없는 것도 넣을지. 기한으로 거르지 않으면 기본 넣고, 거르면 기본 뺀다. */
  undated?: boolean;
  at?: number;
}

/** 목록: 기한이 가까운 순(같은 날은 시각 있는 것 먼저), 기한 없는 것은 뒤(적은 순). */
export function listTodos(db: Db, q: TodoQuery = {}): Row[] {
  const at = q.at ?? now();
  const where: string[] = [];
  const params: any[] = [];
  const status = q.status ?? 'open';
  if (status !== 'all') {
    if (!TODO_STATUS.includes(status)) throw new IrisError('bad_status', `할 일의 상태는 ${TODO_STATUS.join(' | ')} | all 중 하나입니다: ${status}`);
    where.push('status = ?');
    params.push(status);
  }
  for (const d of [q.from, q.to]) if (d !== undefined && !validDate(d)) throw new IrisError('bad_due', `날짜는 YYYY-MM-DD 꼴입니다: ${d}`);
  let to = q.to;
  const dueEnd = q.due === 'today' ? localDate(at) : q.due === 'week' ? weekEnd(at) : undefined;
  if (q.due !== undefined && dueEnd === undefined) throw new IrisError('bad_args', `기한 거르기는 today 또는 week 입니다: ${q.due}`);
  // 둘 다 있으면 이른 쪽(YYYY-MM-DD는 글자 비교가 날짜 비교와 같다).
  if (dueEnd !== undefined) to = to === undefined || dueEnd < to ? dueEnd : to;
  const ranged = to !== undefined || q.from !== undefined;
  const dated: string[] = [];
  if (q.from !== undefined) {
    dated.push('due_date >= ?');
    params.push(q.from);
  }
  if (to !== undefined) {
    dated.push('due_date <= ?');
    params.push(to);
  }
  const undated = q.undated ?? !ranged;
  if (dated.length) where.push(`((due_date IS NOT NULL AND ${dated.join(' AND ')})${undated ? ' OR due_date IS NULL' : ''})`);
  else if (!undated) where.push('due_date IS NOT NULL');
  const rows = db.all(
    `SELECT * FROM todos ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY due_date IS NULL, due_date, due_time IS NULL, due_time, created_at, rowid LIMIT 1000`,
    ...params,
  );
  return rows.map((t) => inflate(db, t, at));
}

/** 대화 도구 · 화면에 쓸 한 줄. */
/** 할 일 하나 자세히(에이전트의 user_todo show): 메모 전문(줄바꿈 그대로) · 적은 까닭 · 대화 · 시각. 목록 한 줄(todoLine)과 달리 자르지 않는다. */
export function todoDetail(t: Row): string {
  const lines = [`[${t.id}] ${t.title}`, `상태: ${TODO_STATUS_KO[t.status as TodoStatus] ?? t.status}`, `기한: ${t.due ? `${t.due}${t.overdue ? ' (지남)' : ''}` : '없음'}`];
  lines.push(`적은 이: ${t.created_by === 'agent' ? `에이전트(${t.actor})` : '사용자'}`);
  if (t.reason) lines.push(`까닭: ${t.reason}`);
  if (t.session_id) lines.push(`대화: ${t.session_id}`);
  if (t.mail?.subject) lines.push(`연결된 메일: ${t.mail.subject}`);
  lines.push(`만든 때: ${fmtTime(t.created_at)} · 고친 때: ${fmtTime(t.updated_at)}${t.done_at ? ` · 끝낸 때: ${fmtTime(t.done_at)}` : ''}`);
  return `${lines.join('\n')}\n메모:${t.note ? `\n${t.note}` : ' (없음)'}`;
}

export function todoLine(t: Row): string {
  const bits = [`[${t.id}] ${t.title}`];
  if (t.due) bits.push(`기한 ${t.due}${t.overdue ? ' (지남)' : ''}`);
  if (t.status !== 'open') bits.push(TODO_STATUS_KO[t.status as TodoStatus]);
  if (t.created_by === 'agent') bits.push('에이전트가 적음');
  return `- ${bits.join(' · ')}${t.note ? `\n  메모: ${String(t.note).replace(/\s+/g, ' ').slice(0, 200)}` : ''}`;
}
