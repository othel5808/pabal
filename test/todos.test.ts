// 사용자의 할 일: 적어 두기만 하는 목록(실행되지 않는다). 코어 · CLI · HTTP API · 대화 도구(user_todo).
// 날짜는 이 컴퓨터(사용자)의 지역 시간대 기준이다. 시험의 "지금"은 지역 시각으로 만든다(new Date(년, 월, 일, 시, 분)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { tmp, world } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { openDb } from '../src/core/db.ts';
import { addTodo, listTodos, getTodo, editTodo, setTodoStatus, parseDue, localDate } from '../src/core/todos.ts';
import { listEvents } from '../src/core/events.ts';
import { createApp } from '../src/server/server.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createSession, enqueueTurn, allMessages, getSession } from '../src/core/sessions.ts';
import { SessionRunner } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import { runIrisTool, IRIS_CLI_TOOLS } from '../src/agent/cli-approve.ts';
import { ALL_TOOLS } from '../src/agent/toolset.ts';

/** 지역 시각 → ms. 월은 1부터. */
const at = (y: number, mo: number, d: number, h = 12, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const titles = (rows: Row[]) => rows.map((r) => r.title);

function home() {
  const dir = tmp('todo');
  const db = openDb(dir);
  return { db, dir, done: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('할 일 코어: 추가 — 제목은 필수, 기한은 날짜만 / 날짜와 시각을 구별해 저장한다, 누가 적었는지 남는다', () => {
  const h = home();
  try {
    const now = at(2026, 12, 2);
    assert.throws(() => addTodo(h.db, { title: '   ' }, 'user:cli', now), /제목/);
    assert.throws(() => addTodo(h.db, { title: '줄\n바꿈' }, 'user:cli', now), /한 줄/);
    assert.throws(() => addTodo(h.db, { title: 'x', due: '2026-02-30' }, 'user:cli', now), /기한/);
    const a = addTodo(h.db, { title: '  치과 예약  ', note: '오후로', due: '2026-12-03' }, 'user:cli', now);
    assert.equal(a.title, '치과 예약');
    assert.deepEqual([a.due_date, a.due_time, a.status, a.created_by, a.session_id, a.done_at], ['2026-12-03', null, 'open', 'user', null, null]);
    const b = addTodo(h.db, { title: '회의', due: '2026-12-03 14:30' }, 'user:web', now);
    assert.deepEqual([b.due_date, b.due_time], ['2026-12-03', '14:30']);
    assert.equal(b.created_at, now);
    assert.equal(b.updated_at, now);
    // 상대 표기: 오늘 · 내일(지역 날짜)
    assert.deepEqual(parseDue('내일 9:05', at(2026, 12, 31, 23, 59)), { date: '2027-01-01', time: '09:05' });
    assert.deepEqual(parseDue('today', at(2026, 12, 2, 0, 0)), { date: '2026-12-02', time: null });
    assert.equal(parseDue('', now), null);
    assert.throws(() => parseDue('2026-12-03 25:00', now), /기한/);
    const ev = listEvents(h.db).filter((e) => e.type === 'todo.added');
    assert.equal(ev.length, 2);
    assert.equal(ev[0]!.data.todo_id, a.id);
    assert.equal(ev[0]!.actor, 'user:cli');
  } finally {
    h.done();
  }
});

test('할 일 코어: 목록은 기한이 가까운 순, 같은 날은 시각 있는 것 먼저, 기한 없는 것은 뒤. 지난 것은 표시된다', () => {
  const h = home();
  try {
    const now = at(2026, 12, 2, 12);
    addTodo(h.db, { title: '기한 없음 1' }, 'user:cli', now);
    addTodo(h.db, { title: '모레' , due: '2026-12-04' }, 'user:cli', now + 1);
    addTodo(h.db, { title: '내일 종일', due: '2026-12-03' }, 'user:cli', now + 2);
    addTodo(h.db, { title: '내일 09:00', due: '2026-12-03 09:00' }, 'user:cli', now + 3);
    addTodo(h.db, { title: '어제', due: '2026-12-01' }, 'user:cli', now + 4);
    addTodo(h.db, { title: '오늘 오전(지남)', due: '2026-12-02 08:00' }, 'user:cli', now + 5);
    addTodo(h.db, { title: '오늘 종일', due: '2026-12-02' }, 'user:cli', now + 6);
    addTodo(h.db, { title: '기한 없음 2' }, 'user:cli', now + 7);
    const rows = listTodos(h.db, { at: now });
    assert.deepEqual(titles(rows), ['어제', '오늘 오전(지남)', '오늘 종일', '내일 09:00', '내일 종일', '모레', '기한 없음 1', '기한 없음 2']);
    assert.deepEqual(rows.map((r) => r.overdue), [true, true, false, false, false, false, false, false], '날짜만 있는 항목은 그날이 지나야 지난 것이다');
    assert.deepEqual(titles(listTodos(h.db, { at: now, undated: false })).slice(-1), ['모레'], '기한 없는 것 빼기');
  } finally {
    h.done();
  }
});

test('할 일 코어: 기한 거르기 — 오늘 / 이번 주(월~일), 날짜만 있는 항목 포함, 자정 경계', () => {
  const h = home();
  try {
    // 2026-12-02는 수요일. 이번 주는 11-30(월) ~ 12-06(일).
    const base = at(2026, 12, 2, 12);
    addTodo(h.db, { title: '오늘 23:59', due: '2026-12-02 23:59' }, 'user:cli', base);
    addTodo(h.db, { title: '내일 00:00', due: '2026-12-03 00:00' }, 'user:cli', base + 1);
    addTodo(h.db, { title: '오늘 날짜만', due: '2026-12-02' }, 'user:cli', base + 2);
    addTodo(h.db, { title: '일요일', due: '2026-12-06' }, 'user:cli', base + 3);
    addTodo(h.db, { title: '다음 월요일', due: '2026-12-07 00:00' }, 'user:cli', base + 4);
    addTodo(h.db, { title: '지난주', due: '2026-11-27' }, 'user:cli', base + 5);
    addTodo(h.db, { title: '기한 없음' }, 'user:cli', base + 6);

    // 오늘 정오: "오늘"은 오늘 기한까지(밀린 것 포함), 기한 없는 것은 빠진다.
    assert.deepEqual(titles(listTodos(h.db, { due: 'today', at: base })), ['지난주', '오늘 23:59', '오늘 날짜만']);
    // 23:59:30에도 내일 00:00은 아직 "오늘"이 아니다.
    const lastMinute = at(2026, 12, 2, 23, 59) + 30_000;
    assert.deepEqual(titles(listTodos(h.db, { due: 'today', at: lastMinute })), ['지난주', '오늘 23:59', '오늘 날짜만']);
    const lm = listTodos(h.db, { at: lastMinute });
    assert.deepEqual([lm.find((r) => r.title === '오늘 23:59')!.overdue, lm.find((r) => r.title === '오늘 날짜만')!.overdue, lm.find((r) => r.title === '내일 00:00')!.overdue], [true, false, false], '시각이 있으면 그 시각이 지나면, 날짜만 있으면 그날이 끝나야 지난 것');
    assert.equal(listTodos(h.db, { at: at(2026, 12, 2, 23, 58) }).find((r) => r.title === '오늘 23:59')!.overdue, false);
    // 자정을 넘기면 날이 바뀐다: 어제 23:59와 어제 날짜만인 항목은 지난 것, 00:00 항목이 "오늘"이 된다.
    const afterMidnight = at(2026, 12, 3, 0, 0) + 30_000;
    const today2 = listTodos(h.db, { due: 'today', at: afterMidnight });
    assert.deepEqual(titles(today2), ['지난주', '오늘 23:59', '오늘 날짜만', '내일 00:00']);
    assert.deepEqual(today2.map((r) => r.overdue), [true, true, true, true], '00:00 항목도 00:00:30에는 지났다');
    assert.equal(localDate(afterMidnight), '2026-12-03');

    // 이번 주: 일요일(날짜만)까지, 다음 월요일 00:00은 빠진다.
    assert.deepEqual(titles(listTodos(h.db, { due: 'week', at: base })), ['지난주', '오늘 23:59', '오늘 날짜만', '내일 00:00', '일요일']);
    // 일요일 밤에도 이번 주는 그 일요일까지다(다음 주로 넘어가지 않는다).
    assert.ok(!titles(listTodos(h.db, { due: 'week', at: at(2026, 12, 6, 23, 59) })).includes('다음 월요일'));
    assert.ok(titles(listTodos(h.db, { due: 'week', at: at(2026, 12, 7, 0, 0) })).includes('다음 월요일'), '월요일 00:00부터는 새 주');
    // 날짜 범위와 기한 없는 것 포함
    assert.deepEqual(titles(listTodos(h.db, { from: '2026-12-03', to: '2026-12-06', at: base })), ['내일 00:00', '일요일']);
    assert.deepEqual(titles(listTodos(h.db, { due: 'today', undated: true, at: base })).slice(-1), ['기한 없음']);
  } finally {
    h.done();
  }
});

test('할 일 코어: 상태 전이 — 끝냄 / 다시 열기 / 버림. 버린 항목은 기본 목록에서 빠지고 지워지지 않는다', () => {
  const h = home();
  try {
    const t0 = at(2026, 12, 2, 9);
    const a = addTodo(h.db, { title: '보고서', due: '2026-12-02' }, 'user:cli', t0);
    const b = addTodo(h.db, { title: '장보기' }, 'user:cli', t0);
    const d = setTodoStatus(h.db, a.id, 'done', 'user:cli', t0 + 1000);
    assert.deepEqual([d.status, d.done_at, d.updated_at], ['done', t0 + 1000, t0 + 1000]);
    assert.deepEqual(titles(listTodos(h.db, { at: t0 })), ['장보기'], '끝낸 것은 기본 목록에서 빠진다');
    const r = setTodoStatus(h.db, a.id, 'open', 'user:cli', t0 + 2000);
    assert.deepEqual([r.status, r.done_at], ['open', null], '다시 열면 끝낸 때가 지워진다');
    setTodoStatus(h.db, b.id, 'dropped', 'user:cli', t0 + 3000);
    assert.deepEqual(titles(listTodos(h.db, { at: t0 })), ['보고서']);
    assert.equal(getTodo(h.db, b.id).status, 'dropped', '실제로 지우지 않는다');
    assert.deepEqual(titles(listTodos(h.db, { status: 'dropped', at: t0 })), ['장보기']);
    assert.deepEqual(titles(listTodos(h.db, { status: 'all', at: t0 })), ['보고서', '장보기']);
    assert.throws(() => setTodoStatus(h.db, b.id, 'done', 'user:cli'), /버린/);
    assert.throws(() => setTodoStatus(h.db, a.id, 'open', 'user:cli'), /이미 열려/);
    assert.throws(() => setTodoStatus(h.db, a.id, 'nope' as any, 'user:cli'), /상태/);
    assert.throws(() => getTodo(h.db, 'td_none'), (e: any) => e.status === 404);
    // 고치기: 기한을 지우고("" / none), 제목은 비울 수 없다
    const e = editTodo(h.db, a.id, { title: '보고서 제출', due: null, note: '메일로' }, 'user:web', t0 + 4000);
    assert.deepEqual([e.title, e.due_date, e.due_time, e.note, e.updated_at], ['보고서 제출', null, null, '메일로', t0 + 4000]);
    assert.throws(() => editTodo(h.db, a.id, { title: '' }, 'user:web'), /제목/);
    assert.deepEqual(listEvents(h.db).filter((x) => x.type.startsWith('todo.')).map((x) => x.type), ['todo.added', 'todo.added', 'todo.done', 'todo.reopened', 'todo.dropped', 'todo.updated']);
  } finally {
    h.done();
  }
});

test('할 일 CLI: add → list → done → list --all', () => {
  const dir = tmp('todo-cli');
  const bin = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
  const iris = (...args: string[]) => {
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', bin, ...args, '--home', dir], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  try {
    const add = iris('todo', 'add', '보험 서류 내기', '--due', '2000-01-01', '--note', '등기로', '--json');
    assert.equal(add.code, 0, add.err);
    const a = JSON.parse(add.out);
    assert.deepEqual([a.title, a.due_date, a.note, a.created_by], ['보험 서류 내기', '2000-01-01', '등기로', 'user']);
    assert.equal(iris('todo', 'add', '우유 사기').code, 0);
    assert.equal(iris('todo', 'add', '').code, 1, '빈 제목은 거부');

    const list = iris('todo', 'list');
    assert.equal(list.code, 0, list.err);
    assert.match(list.out, /보험 서류 내기/);
    assert.match(list.out, /우유 사기/);
    assert.match(list.out, /지남/, '기한 지난 것은 표시가 난다');
    assert.ok(list.out.indexOf('보험') < list.out.indexOf('우유'), '기한 있는 것이 먼저');

    assert.equal(iris('todo', 'done', a.id).code, 0);
    assert.doesNotMatch(iris('todo', 'list').out, /보험/);
    const all = JSON.parse(iris('todo', 'list', '--all', '--json').out);
    assert.deepEqual(all.map((r: Row) => [r.title, r.status]), [['보험 서류 내기', 'done'], ['우유 사기', 'open']]);
    assert.match(iris('todo', 'list', '--all').out, /끝남/);

    assert.equal(iris('todo', 'reopen', a.id).code, 0);
    assert.equal(iris('todo', 'edit', a.id, '--title', '보험 서류 등기', '--due', 'none').code, 0);
    const shown = JSON.parse(iris('todo', 'show', a.id, '--json').out);
    assert.deepEqual([shown.title, shown.due_date, shown.status], ['보험 서류 등기', null, 'open']);
    assert.equal(iris('todo', 'drop', a.id).code, 0);
    assert.match(iris('todo', 'show', a.id).out, /버림/);
    assert.match(iris('help').out, /iris todo add/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('할 일 API: 인증 없는 요청 거부, 추가 · 목록 · 고치기 · 상태 바꾸기, 바뀌면 실시간 알림(이벤트)이 남는다', async () => {
  const w = world();
  const app = createApp(w.db, { port: 0, token: 'secret-token', webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  const call = async (method: string, path: string, body?: unknown, auth = true) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(auth ? { authorization: 'Bearer secret-token' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any };
  };
  try {
    assert.equal((await call('GET', '/api/todos', undefined, false)).status, 401);
    assert.equal((await call('POST', '/api/todos', { title: '몰래' }, false)).status, 401);
    assert.equal(w.db.get<{ n: number }>('SELECT count(*) AS n FROM todos')!.n, 0);

    const bad = await call('POST', '/api/todos', { title: '' });
    assert.equal(bad.status, 400);
    assert.match(bad.json.error.message, /제목/);
    const made = await call('POST', '/api/todos', { title: '세금 신고', due: '2026-12-10 18:00', note: '홈택스' });
    assert.equal(made.status, 200);
    assert.deepEqual([made.json.title, made.json.due_date, made.json.due_time, made.json.created_by], ['세금 신고', '2026-12-10', '18:00', 'user']);
    const id = made.json.id;
    await call('POST', '/api/todos', { title: '기한 없음' });

    const listed = await call('GET', '/api/todos');
    assert.deepEqual(listed.json.map((r: Row) => r.title), ['세금 신고', '기한 없음']);
    assert.deepEqual((await call('GET', '/api/todos?undated=0')).json.map((r: Row) => r.title), ['세금 신고']);

    const edited = await call('PATCH', `/api/todos/${id}`, { title: '종합소득세 신고', due: '2026-12-11' });
    assert.deepEqual([edited.json.title, edited.json.due_date, edited.json.due_time], ['종합소득세 신고', '2026-12-11', null]);
    const done = await call('POST', `/api/todos/${id}/status`, { status: 'done' });
    assert.equal(done.json.status, 'done');
    assert.ok(done.json.done_at);
    assert.deepEqual((await call('GET', '/api/todos')).json.map((r: Row) => r.title), ['기한 없음']);
    assert.equal((await call('GET', '/api/todos?status=all')).json.length, 2);
    assert.equal((await call('POST', `/api/todos/${id}/status`, { status: 'weird' })).status, 400);
    assert.equal((await call('GET', '/api/todos/td_nope')).status, 404);
    assert.equal((await call('GET', `/api/todos/${id}`)).json.title, '종합소득세 신고');

    const evs = listEvents(w.db).filter((e) => e.type.startsWith('todo.'));
    assert.deepEqual(evs.map((e) => [e.type, e.actor]), [['todo.added', 'user:web'], ['todo.added', 'user:web'], ['todo.updated', 'user:web'], ['todo.done', 'user:web']]);
  } finally {
    await app.close();
    w.cleanup();
  }
});

test('할 일 API: title · note가 null이거나 due가 문자열이 아니면 "null"을 저장하거나 500을 내지 않는다', async () => {
  const w = world();
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any };
  };
  const count = () => w.db.get<{ n: number }>('SELECT count(*) AS n FROM todos')!.n;
  try {
    // 추가: 제목은 문자열이어야 한다. null · 숫자 · 객체는 400이고 아무것도 저장되지 않는다.
    for (const title of [null, 42, { a: 1 }, ['x']]) assert.equal((await call('POST', '/api/todos', { title })).status, 400, `title ${JSON.stringify(title)}`);
    // 기한은 문자열 또는 null(기한 없음)이다. 숫자 · 객체 · 참거짓은 400.
    for (const due of [20261210, { date: '2026-12-10' }, true]) assert.equal((await call('POST', '/api/todos', { title: '기한 이상', due })).status, 400, `due ${JSON.stringify(due)}`);
    // 메모는 문자열 또는 null(빈 메모)이다. 숫자 · 객체는 400.
    for (const note of [7, { a: 1 }]) assert.equal((await call('POST', '/api/todos', { title: '메모 이상', note })).status, 400, `note ${JSON.stringify(note)}`);
    assert.equal(count(), 0);

    const made = await call('POST', '/api/todos', { title: '메모 없음', note: null, due: null });
    assert.equal(made.status, 200);
    assert.deepEqual([made.json.note, made.json.due_date], ['', null]);
    const id = made.json.id;

    // 고치기: 제목 null은 400(제목을 "null"로 바꾸지 않는다). 메모 null은 비우기, 기한 null은 기한 없애기.
    assert.equal((await call('PATCH', `/api/todos/${id}`, { title: null })).status, 400);
    assert.equal((await call('PATCH', `/api/todos/${id}`, { title: 5 })).status, 400);
    assert.equal((await call('PATCH', `/api/todos/${id}`, { due: 20261210 })).status, 400);
    assert.equal((await call('PATCH', `/api/todos/${id}`, { note: { a: 1 } })).status, 400);
    assert.equal((await call('GET', `/api/todos/${id}`)).json.title, '메모 없음');
    await call('PATCH', `/api/todos/${id}`, { note: '적어 둠', due: '2026-12-10' });
    const cleared = await call('PATCH', `/api/todos/${id}`, { note: null, due: null });
    assert.equal(cleared.status, 200);
    assert.deepEqual([cleared.json.title, cleared.json.note, cleared.json.due_date], ['메모 없음', '', null]);
    assert.equal(w.db.get<{ n: number }>("SELECT count(*) AS n FROM todos WHERE title = 'null' OR note = 'null'")!.n, 0);
  } finally {
    await app.close();
    w.cleanup();
  }
});

test('상태 API: 메뉴에 보일 열린 할 일 수와 기한 지난 수', async () => {
  const w = world();
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  try {
    addTodo(w.db, { title: '지난 일', due: '2020-01-01' }, 't');
    addTodo(w.db, { title: '기한 없음' }, 't');
    const gone = addTodo(w.db, { title: '끝낸 일' }, 't');
    setTodoStatus(w.db, gone.id, 'done', 't');
    const s = (await (await fetch(`http://127.0.0.1:${port}/api/state`)).json()) as any;
    assert.deepEqual([s.summary.todos_open, s.summary.todos_overdue], [2, 1]);
  } finally {
    await app.close();
    w.cleanup();
  }
});

test('대화 도구 user_todo: 에이전트가 등록한 항목에 에이전트 · 대화 id · 이유가 남고, todo(진행 단계)는 그대로다', async () => {
  const w = world();
  const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: 'ask' }, 't');
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  const settle = async () => {
    const end = Date.now() + 8000;
    while (runner.active.size || w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n) {
      if (Date.now() > end) throw new Error('시간 초과');
      runner.tick();
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  try {
    const user = addTodo(w.db, { title: '병원 예약 확인', due: '2026-12-05' }, 'user:cli');
    const seen = setFakeScript(acc.id, [
      { tools: [{ name: 'user_todo', input: { action: 'add', title: '항공권 결제', due: '2026-12-20', note: '마일리지 먼저', reason: '사용자가 "할 일에 넣어 줘"라고 함' } }] },
      { tools: [{ name: 'user_todo', input: { action: 'list' } }, { name: 'todo', input: { items: [{ text: '할 일 등록', status: 'done' }] } }] },
      { tools: [{ name: 'user_todo', input: { action: 'done', id: user.id } }] },
      { text: '넣었습니다.' },
    ]).seen as unknown as Row[];
    const s = createSession(w.db, { profile: prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(w.db, s.id, '항공권 결제 할 일에 넣어 줘', 'user:test');
    await settle();
    const results = allMessages(w.db, s.id).flatMap((m) => (m.content as Row[]).filter((b) => b.type === 'tool_result'));
    assert.ok(results.every((r) => !r.is_error), JSON.stringify(results));
    assert.equal(w.db.get<{ n: number }>("SELECT count(*) AS n FROM inbox WHERE kind = 'tool_approval'")!.n, 0, '묻기 방식에서도 승인 없이 된다(파일·바깥을 건드리지 않는다)');
    const mine = listTodos(w.db, { status: 'all' }).find((r) => r.title === '항공권 결제')!;
    assert.deepEqual([mine.created_by, mine.session_id, mine.reason, mine.actor, mine.due_date, mine.note], ['agent', s.id, '사용자가 "할 일에 넣어 줘"라고 함', 'agent:agent', '2026-12-20', '마일리지 먼저']);
    assert.match(results[1]!.content, /병원 예약 확인/, '목록에서 사용자가 적은 것도 읽는다');
    assert.match(results[1]!.content, /항공권 결제/);
    assert.equal(getTodo(w.db, user.id).status, 'done');
    // 진행 단계 목록(todo)은 세션 상태에 그대로 남고, 사용자의 할 일 표에는 들어가지 않는다
    assert.deepEqual(getSession(w.db, s.id).state.todo, [{ text: '할 일 등록', status: 'done' }]);
    assert.equal(w.db.get<{ n: number }>("SELECT count(*) AS n FROM todos WHERE title = '할 일 등록'")!.n, 0);
    // 두 도구의 설명이 갈린다
    const specs = (seen[0]!.tools as Row[]);
    const ut = specs.find((t) => t.name === 'user_todo')!;
    const td = specs.find((t) => t.name === 'todo')!;
    assert.match(ut.description, /사용자가 (직접 )?할 일/);
    assert.match(td.description, /이번 요청/);
    assert.match(String(seen[0]!.system), /user_todo/, '시스템 프롬프트의 도구 안내에 있다');
  } finally {
    for (const ac of runner.active.values()) ac.abort();
    w.cleanup();
  }
});

test('대화 도구 user_todo: 바깥 CLI 대화의 Iris 도구 서버에서도 같은 도구로 보이고 같은 곳에 남는다', async () => {
  const w = world();
  try {
    assert.ok((IRIS_CLI_TOOLS as readonly string[]).includes('user_todo'));
    assert.ok(ALL_TOOLS.some((t) => t.spec.name === 'user_todo'));
    const prof = addProfile(w.db, { name: 'max', runner: 'claude' }, 't');
    const s = createSession(w.db, { profile: prof.id, project: 'demo' }, 'user:test');
    const out = await runIrisTool(w.db, s.id, 'user_todo', { action: 'add', title: '렌터카 반납', due: '2026-12-09 10:00', reason: '사용자 일정에 관해' }, new AbortController().signal);
    assert.match(out, /렌터카 반납/);
    const row = listTodos(w.db).find((r) => r.title === '렌터카 반납')!;
    assert.deepEqual([row.created_by, row.session_id, row.actor, row.due_time], ['agent', s.id, 'agent:max', '10:00']);
    await assert.rejects(runIrisTool(w.db, s.id, 'user_todo', { action: 'add', title: '이유 없음' }, new AbortController().signal), /reason/);
    const edited = await runIrisTool(w.db, s.id, 'user_todo', { action: 'update', id: row.id, due: '' }, new AbortController().signal);
    assert.match(edited, /고쳤습니다/);
    assert.equal(getTodo(w.db, row.id).due_date, null);
    assert.equal(listEvents(w.db).filter((e) => e.type === 'todo.added').at(-1)!.actor, 'agent:max');
  } finally {
    w.cleanup();
  }
});
