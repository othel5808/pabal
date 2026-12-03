// iris todo: 사용자의 할 일(적어 두기만 하는 목록). 작업 큐(iris task)와 다르다 — 여기 적은 것은 실행되지 않는다.
import type { Db, Row } from '../core/db.ts';
import { IrisError, fmtTime } from '../core/util.ts';
import { addTodo, editTodo, getTodo, listTodos, setTodoStatus, TODO_STATUS_KO, type TodoStatus } from '../core/todos.ts';
import type { Cli } from './extra.ts';

const flag = (x: Cli, k: string): string | undefined => (typeof x.a.flags[k] === 'string' ? (x.a.flags[k] as string) : undefined);

export function todoCmd(db: Db, x: Cli): void {
  const [sub, ref, ...rest] = x.a._.slice(1);
  const status = (t: Row) => (t.status === 'done' ? x.c('32', TODO_STATUS_KO.done) : t.status === 'dropped' ? x.dim(TODO_STATUS_KO.dropped) : TODO_STATUS_KO.open);
  const due = (t: Row) => (!t.due ? x.dim('-') : t.overdue ? x.c('31', `${t.due} 지남`) : t.due);
  const by = (t: Row) => (t.created_by === 'agent' ? `에이전트${t.session_id ? x.dim(` (${t.session_id})`) : ''}` : '나');

  if (!sub || sub === 'list' || sub === 'ls') {
    const d = flag(x, 'due');
    if (d !== undefined && d !== 'today' && d !== 'week') throw new IrisError('bad_args', '--due 는 today 또는 week 입니다.');
    const rows = listTodos(db, { status: x.a.flags.all ? 'all' : 'open', due: d as 'today' | 'week' | undefined });
    return x.out(rows, () => {
      x.table(['ID', '기한', '제목', ...(x.a.flags.all ? ['상태'] : []), '적은 이'], rows.map((t) => [t.id, due(t), x.clip(t.title, 50), ...(x.a.flags.all ? [status(t)] : []), by(t)]));
      if (!x.a.flags.all) console.log(x.dim('끝낸 것·버린 것까지 보려면 --all   추가: iris todo add "<제목>" [--due "2026-12-03 14:30"]'));
    });
  }
  if (sub === 'add') {
    const title = [ref, ...rest].filter((v) => v !== undefined).join(' ');
    const t = addTodo(db, { title, note: flag(x, 'note'), due: flag(x, 'due') }, x.actor);
    return x.out(t, () => console.log(`할 일을 적었습니다: ${t.title}${t.due ? ` — 기한 ${t.due}` : ''}  ${x.dim(t.id)}`));
  }
  if (!ref) throw new IrisError('bad_args', '할 일 ID를 주세요. 목록: iris todo list');
  if (sub === 'show') {
    const t = getTodo(db, ref);
    return x.out(t, () => {
      console.log(`${x.bold(t.title)}  ${x.dim(t.id)}  ${status(t)}`);
      console.log(`기한: ${t.due ? due(t) : '없음'}`);
      if (t.note) console.log(`메모: ${t.note}`);
      console.log(x.dim(`적은 이: ${t.created_by === 'agent' ? `에이전트(${t.actor})${t.session_id ? ` · 대화 ${t.session_id}` : ''}` : `나(${t.actor})`}`));
      if (t.reason) console.log(x.dim(`적은 이유: ${t.reason}`));
      console.log(x.dim(`만든 때 ${fmtTime(t.created_at)} · 고친 때 ${fmtTime(t.updated_at)}${t.done_at ? ` · 끝낸 때 ${fmtTime(t.done_at)}` : ''}`));
    });
  }
  if (sub === 'edit') {
    const d = flag(x, 'due');
    const t = editTodo(db, ref, { title: flag(x, 'title'), note: flag(x, 'note'), due: d === undefined ? undefined : d === '' || d === 'none' ? null : d }, x.actor);
    return x.out(t, () => console.log(`고쳤습니다: ${t.title}${t.due ? ` — 기한 ${t.due}` : ''}`));
  }
  const to: Record<string, TodoStatus> = { done: 'done', reopen: 'open', drop: 'dropped' };
  if (to[sub]) {
    const t = setTodoStatus(db, ref, to[sub]!, x.actor);
    return x.out(t, () => console.log(`${t.title} → ${TODO_STATUS_KO[t.status as TodoStatus]}`));
  }
  throw new IrisError('bad_args', `모르는 명령: todo ${sub}`);
}
