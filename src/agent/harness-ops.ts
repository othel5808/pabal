// 하네스 기능의 실제 동작: 진행 단계 목록(todo) · 사용자의 할 일(user_todo) · 과거 기록 찾기 · 기억 · 큐에 올리기 제안 · 일정 제안.
// 하네스 본체의 대화(loop.ts)와 공식 CLI로 하는 대화(cli-approve.ts의 도구 서버)가 같은 함수를 쓴다.
import type { Db, Row } from '../core/db.ts';
import { fmtTime, now, sha256 } from '../core/util.ts';
import { getSession, patchSession } from '../core/sessions.ts';
import { addInbox, addLesson, type InboxOption } from '../core/tasks.ts';
import { askBody } from '../engine/ask-body.ts';
import { nextRun } from '../core/schedules.ts';
import { addTodo, editTodo, getTodo, listTodos, setTodoStatus, todoDetail, todoLine, type TodoQuery } from '../core/todos.ts';
import { renderRecall, searchHistory } from './recall.ts';

/** 도구 승인 요청의 선택지 — 하네스 본체(loop.ts)와 공식 CLI 대화(cli-approve.ts)가 같이 쓴다. */
export const TOOL_APPROVAL_OPTIONS: InboxOption[] = [
  { id: 'allow', label: '이번만 허용', effect: '이 호출 한 번만 실행합니다.' },
  { id: 'allow_always', label: '이 세션에서 계속 허용', effect: '이 세션에서 같은 종류의 동작은 다시 묻지 않습니다(외부·파괴적 동작은 똑같은 명령에만 적용).' },
  { id: 'deny', label: '거부', effect: '실행하지 않고, 거부됐다는 사실을 에이전트에게 알립니다. 메모를 적으면 그 말도 함께 전합니다.' },
];

/** 도구 승인 요청 글 — 용건 먼저, 무엇을 하려는지와 입력 원문은 아래. */
export function toolApprovalBody(summary: string, reason: string, input: unknown): string {
  return askBody({
    ask: '이 도구 호출을 실행할지 정해 주세요',
    before: '대화 중인 에이전트가 도구를 부르려 합니다(무엇을 하는지와 입력은 아래).',
    problem: `승인이 필요한 까닭: ${reason}.`,
    detail: `${summary}\n\n입력:\n${JSON.stringify(input, null, 2).slice(0, 3000)}`,
  }, TOOL_APPROVAL_OPTIONS);
}

export interface TodoItem { text: string; status: 'pending' | 'doing' | 'done' | 'blocked' }

export function saveTodo(db: Db, sessionId: string, items: Row[]): { items: TodoItem[]; text: string } {
  const clean: TodoItem[] = items.map((i) => ({ text: String(i?.text ?? '').trim().slice(0, 300), status: (['pending', 'doing', 'done', 'blocked'].includes(i?.status) ? i.status : 'pending') as TodoItem['status'] })).filter((i) => i.text).slice(0, 40);
  const st = getSession(db, sessionId).state;
  patchSession(db, sessionId, { state: { ...st, todo: clean } });
  const done = clean.filter((i) => i.status === 'done').length;
  const next = clean.find((i) => i.status === 'doing') ?? clean.find((i) => i.status === 'pending');
  return { items: clean, text: `할 일 목록을 저장했습니다(완료 ${done}/${clean.length}).${next ? ` 다음: ${next.text}` : ' 남은 항목이 없습니다.'}` };
}

export function recallHistory(db: Db, s: Row, query: string, scope: string): string {
  const pid = scope === 'all' ? null : s.project_id;
  const words = query.split(/\s+/).filter((w) => w.length >= 2).slice(0, 6);
  const journal = words.length ? db.all(`SELECT * FROM journal WHERE ${words.map(() => '(title LIKE ? OR summary LIKE ?)').join(' AND ')}${pid ? ' AND project_id = ?' : ''} ORDER BY id DESC LIMIT 5`, ...words.flatMap((w) => [`%${w}%`, `%${w}%`]), ...(pid ? [pid] : [])) : [];
  return renderRecall(db, query, searchHistory(db, query, { project_id: pid, exclude_session: s.id }), journal);
}

export function rememberLesson(db: Db, s: Row, profileName: string, text: string, scope: string, kind: string): string {
  const global = scope === 'global';
  const base = { text, kind, session_id: s.id, task_id: s.task_id ?? null };
  const l = addLesson(db, global ? { ...base, scope: 'global', source: `에이전트 제안 (세션 ${s.id})`, status: 'proposed' } : s.project_id ? { ...base, scope: 'project_profile', profile: s.profile_id, project: s.project_id, source: `에이전트 (세션 ${s.id})` } : { ...base, scope: 'profile', profile: s.profile_id, source: `에이전트 (세션 ${s.id})` }, `agent:${profileName}`);
  if (!l) return '이미 같은 내용이 저장돼 있습니다.';
  return global ? '공통 범위로 제안했습니다. 사용자가 학습 화면에서 승인하면 모든 프로젝트에 적용됩니다.' : '저장했습니다. 다음 세션부터 적용됩니다.';
}

/** 작업 큐에 올리자는 제안을 확인함에 올린다. 올렸으면 true(같은 제안이 이미 있으면 false). */
export function proposeTask(db: Db, s: Row, profileName: string, title: string, body: string, to: string | null): boolean {
  if (!s.project_id) throw new Error('이 세션은 프로젝트에 속하지 않아 작업을 제안할 수 없습니다.');
  if (!title.trim() || !body.trim()) throw new Error('title과 body를 모두 적으세요.');
  const options: InboxOption[] = [{ id: 'approve', label: '큐에 넣기', effect: '작업을 만들어 큐에 넣습니다. 메모를 적으면 추가 지시로 붙습니다.' }, { id: 'reject', label: '넣지 않음', effect: '작업을 만들지 않습니다.' }];
  const id = addInbox(db, {
    kind: 'task_proposal', session_id: s.id, project_id: s.project_id, title: `작업 제안: ${title.slice(0, 80)}`, dedupe_key: `task_proposal:${s.project_id}:${sha256(title + body).slice(0, 16)}`,
    payload: { project_id: s.project_id, title: title.trim(), body: body.trim(), profile: to },
    body: askBody({
      ask: '에이전트가 제안한 작업을 큐에 넣을지 정해 주세요',
      before: `에이전트(${profileName})가 대화 중에 이 일을 작업 큐에 올리자고 제안했습니다. 큐에 넣으면 전용 작업 폴더에서 실행 → 시스템 검증 → 독립 리뷰 → 반영 순서로 진행됩니다.`,
      detail: `제목: ${title}\n${to ? `맡길 프로필: ${to}\n` : ''}\n${body}`,
    }, options),
    options,
  }, `agent:${profileName}`);
  return Boolean(id);
}

export interface ScheduleProposal { name: string; cron: string; title: string; body: string; profile: string | null }

/** 되풀이 일정을 만들자는 제안을 확인함에 올린다. 주기 식이 틀렸으면 올리기 전에 예외로 돌려보낸다. */
export function proposeSchedule(db: Db, s: Row, profileName: string, i: ScheduleProposal): { added: boolean; first: number } {
  if (!s.project_id) throw new Error('이 세션은 프로젝트에 속하지 않아 일정을 제안할 수 없습니다.');
  if (!i.name.trim() || !i.title.trim() || !i.body.trim()) throw new Error('name, title, body를 모두 적으세요.');
  const first = nextRun(i.cron, now());
  if (db.get('SELECT 1 FROM schedules WHERE name = ?', i.name.trim())) throw new Error(`같은 이름의 일정이 이미 있습니다: ${i.name}. 다른 이름을 쓰거나, 바꾸려는 것이면 사용자에게 알리세요.`);
  const options: InboxOption[] = [{ id: 'approve', label: '일정 만들기', effect: '일정을 만듭니다. 메모에 주기 식(cron)을 적으면 제안된 주기 대신 그것을 씁니다.' }, { id: 'reject', label: '만들지 않음', effect: '일정을 만들지 않습니다.' }];
  const id = addInbox(db, {
    kind: 'schedule_proposal', session_id: s.id, project_id: s.project_id, title: `일정 제안: ${i.name.slice(0, 80)}`, dedupe_key: `schedule_proposal:${s.project_id}:${i.name.trim()}`,
    payload: { project_id: s.project_id, name: i.name.trim(), cron: i.cron.trim(), title: i.title.trim(), body: i.body.trim(), profile: i.profile },
    body: askBody({
      ask: '에이전트가 제안한 되풀이 일정을 만들지 정해 주세요',
      before: `에이전트(${profileName})가 대화 중에 되풀이해 돌릴 일정을 만들자고 제안했습니다. 만들면 정한 시각마다 작업이 큐에 만들어집니다.`,
      detail: `이름: ${i.name}\n주기: ${i.cron} (첫 실행 ${fmtTime(first).slice(0, 16)})\n매번 만들 작업: ${i.title}\n${i.profile ? `맡길 프로필: ${i.profile}\n` : ''}\n${i.body}`,
    }, options),
    options,
  }, `agent:${profileName}`);
  return { added: Boolean(id), first };
}

/**
 * 사용자의 할 일(core/todos.ts)을 대화에서 읽고 · 적고 · 고치고 · 끝냄 처리한다.
 * 에이전트가 적은 항목에는 이 대화(세션 id)와 이유가 남는다. 적기만 한다 — 적었다고 무엇이 실행되지는 않는다.
 */
export function userTodoOp(db: Db, s: Row, profileName: string, a: Row): string {
  const actor = `agent:${profileName}`;
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  const id = str(a.id).trim();
  const need = () => {
    if (!id) throw new Error('id가 비어 있습니다. 먼저 action "list"로 목록을 보고 id를 고르세요.');
    return id;
  };
  switch (str(a.action)) {
    case 'list': {
      const status = (str(a.status) || 'open') as TodoQuery['status'];
      const due = (str(a.due) || undefined) as TodoQuery['due'];
      const rows = listTodos(db, { status, due });
      if (!rows.length) return '해당하는 할 일이 없습니다.';
      return `사용자의 할 일 ${rows.length}건(기한 가까운 순, 오늘 ${fmtTime(now()).slice(0, 10)}):\n${rows.map(todoLine).join('\n')}`;
    }
    case 'show':
      return todoDetail(getTodo(db, need()));
    case 'add': {
      if (!str(a.reason).trim()) throw new Error('reason이 비어 있습니다. 왜 적는지(예: 사용자가 "할 일에 넣어 줘"라고 함, 사용자 일정에 관해) 한 줄로 적으세요.');
      const t = addTodo(db, { title: str(a.title), note: str(a.note), due: str(a.due) || null, agent: { session_id: s.id, reason: str(a.reason) } }, actor);
      return `사용자의 할 일에 적었습니다(실행되지 않고 목록에만 남습니다):\n${todoLine(t)}`;
    }
    case 'update': {
      const t = editTodo(db, need(), { title: a.title === undefined ? undefined : str(a.title), note: a.note === undefined ? undefined : str(a.note), due: a.due === undefined ? undefined : str(a.due) || null }, actor);
      return `고쳤습니다:\n${todoLine(t)}`;
    }
    case 'done':
    case 'reopen':
    case 'drop': {
      const to = ({ done: 'done', reopen: 'open', drop: 'dropped' } as const)[str(a.action) as 'done' | 'reopen' | 'drop'];
      const t = setTodoStatus(db, need(), to, actor);
      return `바꿨습니다:\n${todoLine(t)}`;
    }
    default:
      throw new Error('action은 list | show | add | update | done | reopen | drop 중 하나입니다.');
  }
}
