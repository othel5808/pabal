// 큐의 "예정"(planned) 상태와 "결정 필요"(확인함 plan_decision): 제목 · 메모만으로 올려 두고, 결정은 확인함으로 받고,
// 지시서가 준비되면 readyTask로 대기열(queued)에 넘긴다. 엔진은 예정 작업을 절대 돌리지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, type World } from './helpers.ts';
import { AGENT_ENV_MARKERS } from '../src/core/decisions.ts';
import { createTask, getTask, taskDetail, listInbox, resolveInbox, cancelTask, retryTask, editPlannedTask, readyTask, finishPlannedTask, summary, askUser, addComment } from '../src/core/tasks.ts';
import { setTaskAfter, orderState } from '../src/core/order.ts';
import { updateProject } from '../src/core/config.ts';
import type { Row } from '../src/core/db.ts';

function fk(script: Row): string {
  return `<fake>${JSON.stringify(script).replace(/<\//g, '<\\/')}</fake>`;
}

const runsOf = (db: any, id: string) => db.all('SELECT * FROM runs WHERE task_id = ?', id);
const pendingOf = (db: any, id: string) => db.all("SELECT * FROM inbox WHERE task_id = ? AND status = 'pending'", id);

function code(fn: () => unknown): { code: string; status?: number } {
  try {
    fn();
  } catch (e: any) {
    return { code: e.code, status: e.status };
  }
  assert.fail('오류가 나야 한다');
}

test('예정 작업은 엔진이 돌리지 않고(나누기도 걸지 않음), ready 뒤에 나누기가 걸려 평소처럼 끝난다', async () => {
  const w = world({ verify: ['true'] });
  try {
    updateProject(w.db, 'demo', { split: 'auto' }, 'test');
    const r1 = createTask(w.db, { project: 'demo', title: '예정 A', planned: true, note: '메모' }, 'user:test');
    const r2 = createTask(w.db, { project: 'demo', title: '예정 B', planned: true, needs_decision: 'A안 vs B안?' }, 'user:test');
    assert.equal(r1.duplicate, false);
    assert.equal(r1.inbox_id ?? null, null);
    assert.ok(r2.inbox_id);
    const a = r1.task;
    const b = r2.task;
    assert.equal(a.plan_note, '메모');
    assert.equal(a.body, '');
    assert.equal(a.status_reason, '사용자가 올림');
    assert.equal(b.status_reason, '결정 필요: A안 vs B안?');
    await w.engine.drain();
    for (const id of [a.id, b.id]) {
      const t = getTask(w.db, id);
      assert.equal(t.status, 'planned');
      assert.equal(t.stage, 'work');
      assert.equal(runsOf(w.db, id).length, 0);
      assert.equal(t.then_briefs, null);
      assert.equal(t.chain_state, null);
      assert.equal(t.flags.planned, true);
    }
    const item = w.db.get('SELECT * FROM inbox WHERE id = ?', r2.inbox_id)!;
    assert.equal(item.kind, 'plan_decision');
    assert.equal(item.task_id, b.id);
    assert.equal(item.title, '결정 필요 — 예정 B');
    // 원문은 그대로 두고 그 앞에 정해 달라는 한 줄만 붙인다.
    assert.equal(item.body, '아래 물음에 답해 결정해 주세요 — 결정 답하기 · 예정 취소\n\nA안 vs B안?');
    assert.equal(taskDetail(w.db, b.id).pending_inbox, 1);
    assert.equal(taskDetail(w.db, a.id).pending_inbox, 0);

    const ready = readyTask(w.db, a.id, { body: fk({ work: [{ write: { 'a.txt': '1' } }] }) }, 'user:test');
    assert.equal(ready.status, 'queued');
    assert.equal(ready.stage, 'work');
    assert.equal(ready.then_briefs.auto, true);
    assert.equal(ready.chain_state, 'pending');
    assert.equal(ready.flags.planned, false);
    assert.equal(ready.flags.plan_note, '메모', '메모는 기록으로 남는다');
    await w.engine.drain();
    const done = getTask(w.db, a.id);
    assert.equal(done.status, 'done');
    assert.equal(done.chain_state, 'direct');
    assert.equal(getTask(w.db, b.id).status, 'planned');
  } finally {
    w.cleanup();
  }
});

test('예정 · 일반 작업의 유효성과 상태 보호', () => {
  const w = world();
  try {
    assert.equal(code(() => createTask(w.db, { project: 'demo', title: 'x', planned: true, body: '본문' }, 'user:test')).code, 'bad_task');
    assert.equal(code(() => createTask(w.db, { project: 'demo', title: 'x', planned: true, brief: 'docs/a.md' }, 'user:test')).code, 'bad_task');
    assert.equal(code(() => createTask(w.db, { project: 'demo', title: 'x', planned: true, then_briefs: 'docs/*.md' }, 'user:test')).code, 'bad_task');
    assert.equal(code(() => createTask(w.db, { project: 'demo', title: 'x', planned: true, needs_decision: '   ' }, 'user:test')).code, 'bad_task');
    assert.equal(code(() => createTask(w.db, { project: 'demo', title: 'x', body: 'b', note: '메모' }, 'user:test')).code, 'bad_task');
    assert.equal(code(() => createTask(w.db, { project: 'demo', title: 'x', body: 'b', needs_decision: '물음' }, 'user:test')).code, 'bad_task');
    assert.equal(w.db.get('SELECT count(*) AS n FROM tasks')!.n, 0);

    const p = createTask(w.db, { project: 'demo', title: '예정', planned: true }, 'user:test').task;
    assert.equal(p.plan_note, null);
    assert.equal(code(() => readyTask(w.db, p.id, {}, 'user:test')).code, 'bad_task');
    assert.equal(code(() => readyTask(w.db, p.id, { body: '  ' }, 'user:test')).code, 'bad_task');
    assert.equal(code(() => readyTask(w.db, p.id, { body: 'b', brief: 'docs/a.md' }, 'user:test')).code, 'bad_task');
    assert.equal(getTask(w.db, p.id).status, 'planned');

    cancelTask(w.db, p.id, '', 'user:test');
    assert.equal(getTask(w.db, p.id).status, 'cancelled');
    assert.deepEqual(code(() => retryTask(w.db, p.id, undefined, 'user:test')), { code: 'bad_state', status: 409 });
    assert.equal(getTask(w.db, p.id).status, 'cancelled');

    const q = createTask(w.db, { project: 'demo', title: '결정 남음', planned: true, needs_decision: '어느 쪽?' }, 'user:test').task;
    assert.deepEqual(code(() => readyTask(w.db, q.id, { body: 'b' }, 'user:test')), { code: 'decision_pending', status: 409 });
    assert.equal(getTask(w.db, q.id).status, 'planned');

    // 공백뿐인 본문은 예정 작업에서 빈 글로 저장되고, 확인함 머리에는 메모가 보인다.
    const ws = createTask(w.db, { project: 'demo', title: '공백 본문', planned: true, body: '   \n ', note: '메모 글', needs_decision: '물음?' }, 'user:test');
    assert.equal(ws.task.body, '');
    const wsItem = taskDetail(w.db, ws.task.id).inbox.find((i: Row) => i.id === ws.inbox_id);
    assert.equal(wsItem.origin.task.summary, '메모 글');

    const n = createTask(w.db, { project: 'demo', title: '일반', body: 'b' }, 'user:test').task;
    assert.deepEqual(code(() => readyTask(w.db, n.id, { body: 'b' }, 'user:test')), { code: 'bad_state', status: 409 });
    assert.deepEqual(code(() => editPlannedTask(w.db, n.id, { title: 'y' }, 'user:test')), { code: 'bad_state', status: 409 });
  } finally {
    w.cleanup();
  }
});

test('앞 작업이 예정이면 뒤 작업은 기다리고(예정 · 결정 필요 글), A를 ready → 반영하면 B가 돈다. 예정 작업의 앞 작업도 바꿀 수 있다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const a = createTask(w.db, { project: 'demo', title: 'A', planned: true }, 'user:test').task;
    const b = createTask(w.db, { project: 'demo', title: 'B', body: fk({ work: [{ write: { 'b.txt': '1' } }] }), after: a.id }, 'user:test').task;
    await w.engine.drain();
    assert.equal(runsOf(w.db, b.id).length, 0);
    assert.equal(getTask(w.db, b.id).status, 'queued');
    assert.equal(orderState(w.db, b.id).text, `앞 작업 ${a.id}이(가) 예정 상태(지시서 대기)`);
    assert.equal(orderState(w.db, b.id).blocked, true);

    const { inbox_id } = editPlannedTask(w.db, a.id, { needs_decision: '어떻게?' }, 'user:test');
    assert.ok(inbox_id);
    assert.equal(orderState(w.db, b.id).text, `앞 작업 ${a.id}이(가) 결정 필요(예정)`);
    resolveInbox(w.db, inbox_id!, 'answer', '이렇게', 'user:test');
    assert.equal(orderState(w.db, b.id).text, `앞 작업 ${a.id}이(가) 예정 상태(지시서 대기)`);

    readyTask(w.db, a.id, { body: fk({ work: [{ write: { 'a.txt': '1' } }] }) }, 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, a.id).status, 'done');
    assert.equal(getTask(w.db, b.id).status, 'done');

    // 예정 작업에 앞 작업 붙이기 · 지우기
    const c = createTask(w.db, { project: 'demo', title: 'C', planned: true }, 'user:test').task;
    const d = createTask(w.db, { project: 'demo', title: 'D', planned: true }, 'user:test').task;
    setTaskAfter(w.db, d.id, c.id, 'user:test');
    assert.equal(orderState(w.db, d.id).text, `앞 작업 ${c.id}이(가) 예정 상태(지시서 대기)`);
    // ready에서 앞 작업을 바꿀 수 있다(빈 목록이면 지움).
    const ready = readyTask(w.db, d.id, { body: 'b', after: [] }, 'user:test');
    assert.equal(ready.status, 'queued');
    assert.equal(orderState(w.db, d.id).blocked, false);
    assert.equal(code(() => readyTask(w.db, c.id, { body: 'b', after: c.id }, 'user:test')).code, 'bad_after');
    assert.equal(getTask(w.db, c.id).status, 'planned');
  } finally {
    w.cleanup();
  }
});

test('plan_decision: 답하기는 메모나 옮긴 말이 필요하고 작업은 예정 그대로, 취소는 작업을 취소한다', () => {
  const w = world();
  try {
    const a = createTask(w.db, { project: 'demo', title: 'A', planned: true, needs_decision: 'A안 vs B안?' }, 'user:test');
    const ibx = a.inbox_id!;
    const [item] = listInbox(w.db);
    assert.equal(item.id, ibx);
    const answer = item.options.find((o: Row) => o.id === 'answer');
    assert.equal(answer.note_required, true);
    assert.match(answer.next.text, /결정을 기록합니다/);
    assert.match(item.options.find((o: Row) => o.id === 'cancel').next.text, /작업을 취소합니다/);
    assert.equal(item.origin.task.stage_label, '예정');
    assert.equal(item.task_now.pending_inbox, 1);

    assert.equal(code(() => resolveInbox(w.db, ibx, 'answer', '  ', 'user:test')).code, 'bad_choice');
    assert.equal(pendingOf(w.db, a.task.id).length, 1);
    const r = resolveInbox(w.db, ibx, 'answer', 'A안', 'user:test');
    assert.equal(r.resolver, 'user');
    assert.equal(r.outcome, '결정을 기록함 — 작업은 예정 상태로 남음(지시서가 준비되면 대기열로 올림)');
    const t = getTask(w.db, a.task.id);
    assert.equal(t.status, 'planned');
    assert.equal(t.status_reason, '결정 완료 (사용자): A안');

    // 옮긴 사용자 말만으로도 답할 수 있다.
    const b = createTask(w.db, { project: 'demo', title: 'B', planned: true, needs_decision: '물음' }, 'ext-agent:cli');
    assert.equal(b.task.created_by, 'ext-agent:cli');
    const rb = resolveInbox(w.db, b.inbox_id!, 'answer', undefined, 'ext-agent:cli', { relayed_words: 'A안으로 해' });
    assert.equal(rb.resolver, 'relay');
    assert.equal(rb.relayed_words, 'A안으로 해');
    assert.match(getTask(w.db, b.task.id).status_reason, /^결정 완료 \(에이전트\(사용자 말 옮김: "A안으로 해"\)\): A안으로 해$/);

    // 취소
    const c = createTask(w.db, { project: 'demo', title: 'C', planned: true, needs_decision: '할까?' }, 'user:test');
    const rc = resolveInbox(w.db, c.inbox_id!, 'cancel', undefined, 'user:test');
    assert.equal(rc.outcome, '예정 작업을 취소함');
    assert.equal(getTask(w.db, c.task.id).status, 'cancelled');

    // 작업이 이미 예정이 아니면 상태를 바꾸지 않는다.
    const d = createTask(w.db, { project: 'demo', title: 'D', planned: true, needs_decision: '?' }, 'user:test');
    w.db.run("UPDATE tasks SET status = 'queued' WHERE id = ?", d.task.id);
    const rd = resolveInbox(w.db, d.inbox_id!, 'cancel', undefined, 'user:test');
    assert.equal(rd.outcome, '작업이 예정 상태가 아니어서(지금: 대기열) 작업 상태는 바꾸지 않음');
    assert.equal(getTask(w.db, d.task.id).status, 'queued');
  } finally {
    w.cleanup();
  }
});

test('editPlannedTask: 제목 · 메모 고치기, 메모 지우기, 결정 필요 붙이기(중복 거절)', () => {
  const w = world();
  try {
    const a = createTask(w.db, { project: 'demo', title: 'A', planned: true, note: '처음' }, 'user:test').task;
    assert.equal(code(() => editPlannedTask(w.db, a.id, {}, 'user:test')).code, 'bad_args');
    assert.equal(code(() => editPlannedTask(w.db, a.id, { title: '  ' }, 'user:test')).code, 'bad_task');
    assert.equal(code(() => editPlannedTask(w.db, a.id, { title: '둘\n줄' }, 'user:test')).code, 'bad_task');
    let r = editPlannedTask(w.db, a.id, { title: 'A2', note: '  고친 메모 ' }, 'user:test');
    assert.equal(r.task.title, 'A2');
    assert.equal(r.task.plan_note, '고친 메모');
    assert.equal(r.inbox_id, null);
    assert.ok(w.db.get("SELECT 1 FROM events WHERE task_id = ? AND type = 'task.edited' AND actor = 'user:test'", a.id));
    r = editPlannedTask(w.db, a.id, { note: null }, 'user:test');
    assert.equal(r.task.plan_note, null);
    assert.equal('plan_note' in r.task.flags, false);
    editPlannedTask(w.db, a.id, { note: '다시' }, 'user:test');
    r = editPlannedTask(w.db, a.id, { note: '' }, 'user:test');
    assert.equal(r.task.plan_note, null);

    assert.equal(code(() => editPlannedTask(w.db, a.id, { needs_decision: ' ' }, 'user:test')).code, 'bad_task');
    r = editPlannedTask(w.db, a.id, { needs_decision: '어느 쪽?' }, 'user:test');
    assert.ok(r.inbox_id);
    assert.equal(r.task.status_reason, '결정 필요: 어느 쪽?');
    assert.equal(r.task.status, 'planned');
    assert.deepEqual(code(() => editPlannedTask(w.db, a.id, { needs_decision: '또?' }, 'user:test')), { code: 'decision_pending', status: 409 });
    assert.equal(pendingOf(w.db, a.id).length, 1);

    cancelTask(w.db, a.id, '', 'user:test');
    assert.deepEqual(code(() => editPlannedTask(w.db, a.id, { title: 'z' }, 'user:test')), { code: 'bad_state', status: 409 });
  } finally {
    w.cleanup();
  }
});

test('summary: 예정 수와 결정 필요 수', () => {
  const w = world();
  try {
    assert.equal(summary(w.db).tasks.planned, 0);
    assert.equal(summary(w.db).planned_needs_decision, 0);
    createTask(w.db, { project: 'demo', title: 'A', planned: true }, 'user:test');
    const b = createTask(w.db, { project: 'demo', title: 'B', planned: true, needs_decision: '?' }, 'user:test');
    createTask(w.db, { project: 'demo', title: 'C', body: 'b' }, 'user:test');
    let s = summary(w.db);
    assert.equal(s.tasks.planned, 2);
    assert.equal(s.tasks.queued, 1);
    assert.equal(s.planned_needs_decision, 1);
    resolveInbox(w.db, b.inbox_id!, 'answer', '좋아', 'user:test');
    s = summary(w.db);
    assert.equal(s.tasks.planned, 2);
    assert.equal(s.planned_needs_decision, 0);
  } finally {
    w.cleanup();
  }
});

test('같은 제목의 예정 작업을 다시 만들 때 새 메모 · 결정 필요를 버리지 않는다', () => {
  const w = world();
  try {
    const a = createTask(w.db, { project: 'demo', title: '중복', planned: true, note: '메모' }, 'user:test');
    // 같은 요청을 다시 보내면 멱등(같은 작업).
    const again = createTask(w.db, { project: 'demo', title: '중복', planned: true, note: '메모' }, 'user:test');
    assert.equal(again.duplicate, true);
    assert.equal(again.task.id, a.task.id);
    // 메모 없이 다시 보내도 같은 작업(아무것도 버려지지 않음).
    assert.equal(createTask(w.db, { project: 'demo', title: '중복', planned: true }, 'user:test').task.id, a.task.id);
    // 다른 메모나 새 결정 필요는 조용히 버리지 않고 거절한다(task edit로 붙이라고 안내).
    assert.deepEqual(code(() => createTask(w.db, { project: 'demo', title: '중복', planned: true, note: '다른 메모' }, 'user:test')), { code: 'duplicate_planned', status: 409 });
    assert.deepEqual(code(() => createTask(w.db, { project: 'demo', title: '중복', planned: true, needs_decision: 'A안?' }, 'user:test')), { code: 'duplicate_planned', status: 409 });
    assert.equal(getTask(w.db, a.task.id).plan_note, '메모');
    assert.equal(pendingOf(w.db, a.task.id).length, 0);
    assert.equal(w.db.get("SELECT count(*) AS n FROM tasks WHERE title = '중복'")!.n, 1);

    // 결정을 붙인 뒤 같은 결정으로 다시 보내면 같은 작업과 그 확인 요청을 돌려주고, ready는 막힌다.
    const ed = editPlannedTask(w.db, a.task.id, { needs_decision: 'A안?' }, 'user:test');
    const dup = createTask(w.db, { project: 'demo', title: '중복', planned: true, needs_decision: 'A안?' }, 'user:test');
    assert.equal(dup.duplicate, true);
    assert.equal(dup.inbox_id, ed.inbox_id);
    assert.deepEqual(code(() => createTask(w.db, { project: 'demo', title: '중복', planned: true, needs_decision: 'B안?' }, 'user:test')), { code: 'duplicate_planned', status: 409 });
    assert.deepEqual(code(() => readyTask(w.db, a.task.id, { body: 'b' }, 'user:test')), { code: 'decision_pending', status: 409 });

    // 예정 작업과 본문 없는 일반 작업은 서로의 중복으로 잡히지 않는다.
    const plain = createTask(w.db, { project: 'demo', title: '중복', body: '' }, 'user:test');
    assert.equal(plain.duplicate, false);
    assert.equal(plain.task.status, 'queued');
    const p2 = createTask(w.db, { project: 'demo', title: '빈 본문', body: '' }, 'user:test');
    const p3 = createTask(w.db, { project: 'demo', title: '빈 본문', planned: true }, 'user:test');
    assert.equal(p3.duplicate, false);
    assert.notEqual(p3.task.id, p2.task.id);
    assert.equal(p3.task.status, 'planned');
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── CLI ─────────────────────────

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
const AGENT_SHELL = { IRIS_TEST_AGENT_ENV: '1', CLAUDECODE: '1' };

/** test/resolver.test.ts의 cli()와 같다: 작업자 셸의 표시를 물려받지 않게 지운 뒤 env를 얹는다. */
function cli(w: World, args: string[], env: Record<string, string | undefined> = {}) {
  const e: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1', IRIS_ACTOR: undefined, IRIS_TEST_AGENT_ENV: undefined };
  for (const k of AGENT_ENV_MARKERS) e[k] = undefined;
  Object.assign(e, env);
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  return spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', w.db.home], { encoding: 'utf8', env: e as NodeJS.ProcessEnv });
}
function ok(r: ReturnType<typeof cli>): string {
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}
const taskByTitle = (w: World, title: string): Row => getTask(w.db, w.db.get('SELECT id FROM tasks WHERE title = ?', title)!.id);
const listLine = (w: World, id: string): string => ok(cli(w, ['task', 'list'])).split('\n').find((l) => l.startsWith(id)) ?? '';
const workLine = (w: World): string => ok(cli(w, ['status'])).split('\n').find((l) => l.startsWith('작업:')) ?? '';
const inboxRow = (w: World, id: string): Row => listInbox(w.db, { status: 'all' }).find((i) => i.id === id)!;

test('CLI task add --planned: 에이전트 셸이면 처리자는 에이전트, 결정 필요는 확인함에, 목록에 "결정 필요"와 [에이전트]', () => {
  const w = world();
  try {
    const out = ok(cli(w, ['task', 'add', '--project', 'demo', '결정 예정', '--planned', '--needs-decision', 'A안 vs B안?'], AGENT_SHELL));
    const t = taskByTitle(w, '결정 예정');
    assert.equal(t.status, 'planned');
    assert.equal(t.created_by, 'ext-agent:cli');
    const items = pendingOf(w.db, t.id);
    assert.equal(items.length, 1);
    assert.equal(items[0].kind, 'plan_decision');
    assert.match(out, new RegExp(`예정 작업으로 올렸습니다: ${t.id}`));
    assert.match(out, new RegExp(`결정 필요: 확인함 ${items[0].id}`));
    assert.doesNotMatch(out, /엔진이 꺼져 있습니다/);
    const line = listLine(w, t.id);
    assert.match(line, /결정 필요/);
    assert.match(line, /\[에이전트\] 결정 필요: A안 vs B안\?/);
    assert.doesNotMatch(line, /·작업/);

    // 메모: 에이전트가 올린 것은 [에이전트] <메모>, 사용자가 올린 것은 메모 한 줄 그대로. 결정이 없으면 상태 글은 "예정".
    ok(cli(w, ['task', 'add', '--project', 'demo', '에이전트 메모', '--planned', '--note', '다음에 할 일'], AGENT_SHELL));
    ok(cli(w, ['task', 'add', '--project', 'demo', '사용자 메모', '--planned', '--note', '내가 적은 메모']));
    ok(cli(w, ['task', 'add', '--project', 'demo', '메모 없음', '--planned', '--as', 'user'], AGENT_SHELL));
    const am = taskByTitle(w, '에이전트 메모');
    const um = taskByTitle(w, '사용자 메모');
    const nm = taskByTitle(w, '메모 없음');
    assert.equal(um.created_by, 'user:cli');
    assert.equal(nm.created_by, 'user:cli');
    assert.match(listLine(w, am.id), /예정 .*\[에이전트\] 다음에 할 일/);
    assert.match(listLine(w, um.id), /예정 .*  내가 적은 메모/);
    assert.doesNotMatch(listLine(w, um.id), /\[에이전트\]/);
    assert.match(listLine(w, nm.id), /  지시서 대기/);
    assert.doesNotMatch(listLine(w, am.id), /결정 필요/);

    // 일반 task add도 같은 규칙: 에이전트 셸이면 에이전트(test/task-actor-wording.test.ts).
    ok(cli(w, ['task', 'add', '--project', 'demo', '일반', '--body', 'b'], AGENT_SHELL));
    assert.equal(taskByTitle(w, '일반').created_by, 'ext-agent:cli');
    assert.equal(taskByTitle(w, '일반').status, 'queued');
  } finally {
    w.cleanup();
  }
});

test('CLI plan_decision: --as user 답은 사용자, --on-behalf는 옮긴 말, 에이전트 셸의 메모만은 거절. 취소는 작업 취소', () => {
  const w = world();
  try {
    ok(cli(w, ['task', 'add', '--project', 'demo', '결정 A', '--planned', '--needs-decision', 'A안 vs B안?'], AGENT_SHELL));
    const a = taskByTitle(w, '결정 A');
    const ia = pendingOf(w.db, a.id)[0].id;
    const res = ok(cli(w, ['inbox', 'resolve', ia, 'answer', '--note', 'A안', '--as', 'user'], AGENT_SHELL));
    assert.match(res, /작업 지금: 결정 A \(.+\) — 예정 · 결정 완료 \(사용자\(CLI\)\): A안/);
    assert.equal(inboxRow(w, ia).resolver, 'user');
    assert.equal(getTask(w.db, a.id).status, 'planned');
    const line = listLine(w, a.id);
    assert.match(line, /^\S+\s+예정\s/);
    assert.doesNotMatch(line, /결정 필요/);
    const shown = ok(cli(w, ['task', 'show', a.id]));
    assert.match(shown, /상태: 예정  \(결정 완료 \(사용자\(CLI\)\): A안\)/);
    assert.match(shown, /만든 이: \[에이전트\]/);
    assert.match(shown, /── 답한 결정\n  물음: A안 vs B안\?\n  답: A안  \(사용자\(CLI\)\)/);

    // 메모 없는 답하기는 거절(사용자 말 옮김이 없으면).
    ok(cli(w, ['task', 'add', '--project', 'demo', '결정 B', '--planned', '--needs-decision', 'B?'], AGENT_SHELL));
    const b = taskByTitle(w, '결정 B');
    const ib = pendingOf(w.db, b.id)[0].id;
    assert.notEqual(cli(w, ['inbox', 'resolve', ib, 'answer', '--as', 'user']).status, 0);
    ok(cli(w, ['inbox', 'resolve', ib, 'answer', '--on-behalf', 'A안으로 해'], AGENT_SHELL));
    assert.equal(inboxRow(w, ib).resolver, 'relay');
    assert.equal(inboxRow(w, ib).relayed_words, 'A안으로 해');
    assert.equal(getTask(w.db, b.id).status, 'planned');
    assert.match(ok(cli(w, ['task', 'show', b.id])), /  답: A안으로 해  \(에이전트\(사용자 말 옮김: "A안으로 해"\)\)/);

    ok(cli(w, ['task', 'add', '--project', 'demo', '결정 C', '--planned', '--needs-decision', 'C?'], AGENT_SHELL));
    const cT = taskByTitle(w, '결정 C');
    const ic = pendingOf(w.db, cT.id)[0].id;
    // 예정 작업의 결정은 사용자 몫 — 에이전트 셸의 메모만으로는 거절되고 대기로 남는다(어떻게 하면 되는지 알려 준다).
    const refused = cli(w, ['inbox', 'resolve', ic, 'answer', '--note', '내 생각'], AGENT_SHELL);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stdout + refused.stderr, /--on-behalf/);
    assert.equal(inboxRow(w, ic).status, 'pending');

    ok(cli(w, ['task', 'add', '--project', 'demo', '결정 D', '--planned', '--needs-decision', 'D?']));
    const d = taskByTitle(w, '결정 D');
    const id = pendingOf(w.db, d.id)[0].id;
    ok(cli(w, ['inbox', 'resolve', id, 'cancel', '--as', 'user']));
    assert.equal(getTask(w.db, d.id).status, 'cancelled');
    assert.equal(inboxRow(w, id).resolver, 'user');
  } finally {
    w.cleanup();
  }
});

test('CLI 예정 명령의 처리자 규칙과 인자 검사: --on-behalf 거절, --planned 없는 --note · --needs-decision 거절', () => {
  const w = world();
  try {
    const before = w.db.get<{ n: number }>('SELECT count(*) AS n FROM tasks')!.n;
    assert.notEqual(cli(w, ['task', 'add', '--project', 'demo', '옮김', '--planned', '--on-behalf', '사용자 말'], AGENT_SHELL).status, 0);
    assert.notEqual(cli(w, ['task', 'add', '--project', 'demo', '메모만', '--note', '메모']).status, 0);
    assert.notEqual(cli(w, ['task', 'add', '--project', 'demo', '결정만', '--needs-decision', '물음?']).status, 0);
    assert.equal(w.db.get<{ n: number }>('SELECT count(*) AS n FROM tasks')!.n, before);

    ok(cli(w, ['task', 'add', '--project', 'demo', '예정', '--planned']));
    const t = taskByTitle(w, '예정');
    assert.notEqual(cli(w, ['task', 'edit', t.id, '--title', '새', '--on-behalf', '사용자 말'], AGENT_SHELL).status, 0);
    assert.notEqual(cli(w, ['task', 'ready', t.id, '--body', '본문', '--on-behalf', '사용자 말'], AGENT_SHELL).status, 0);
    assert.equal(getTask(w.db, t.id).title, '예정');
    assert.equal(getTask(w.db, t.id).status, 'planned');

    // ready: 본문이 없으면 거절, 있으면 대기열로(처리자는 --as / 에이전트 셸).
    assert.notEqual(cli(w, ['task', 'ready', t.id]).status, 0);
    const out = ok(cli(w, ['task', 'ready', t.id, '--body', '지시서 본문', '--priority', '3'], AGENT_SHELL));
    assert.match(out, new RegExp(`대기열로 넘겼습니다: ${t.id}`));
    const r = getTask(w.db, t.id);
    assert.equal(r.status, 'queued');
    assert.equal(r.body, '지시서 본문');
    assert.equal(r.priority, 3);
    assert.match(r.status_reason, /^예정에서 대기열로 — 에이전트가 넘김/);
    assert.notEqual(cli(w, ['task', 'ready', t.id, '--body', '다시']).status, 0);
    assert.notEqual(cli(w, ['task', 'edit', t.id, '--title', '다시']).status, 0);
  } finally {
    w.cleanup();
  }
});

test('CLI iris status: 예정 수와 결정 필요 수를 대기열 뒤에 보인다', () => {
  const w = world();
  try {
    assert.match(workLine(w), /대기열 0 · 예정 0 · /);
    ok(cli(w, ['task', 'add', '--project', 'demo', 'A', '--planned']));
    ok(cli(w, ['task', 'add', '--project', 'demo', 'B', '--planned', '--needs-decision', '어느 쪽?']));
    assert.match(workLine(w), /대기열 0 · 예정 2\(결정 필요 1\) · /);
    const b = taskByTitle(w, 'B');
    ok(cli(w, ['inbox', 'resolve', pendingOf(w.db, b.id)[0].id, 'answer', '--note', '이쪽', '--as', 'user']));
    const line = workLine(w);
    assert.match(line, /대기열 0 · 예정 2 · /);
    assert.doesNotMatch(line, /결정 필요/);
  } finally {
    w.cleanup();
  }
});

test('CLI task edit: 제목 · 메모 고치기, --note none으로 지우기, --needs-decision 붙이기(중복 거절)', () => {
  const w = world();
  try {
    ok(cli(w, ['task', 'add', '--project', 'demo', '옛 제목', '--planned', '--note', '옛 메모']));
    const t = taskByTitle(w, '옛 제목');
    assert.equal(ok(cli(w, ['task', 'edit', t.id, '--title', '새 제목', '--note', '새 메모'])).trim(), `예정 작업을 고쳤습니다: ${t.id} — 제목 · 메모`);
    let g = getTask(w.db, t.id);
    assert.equal(g.title, '새 제목');
    assert.equal(g.plan_note, '새 메모');
    const shown = ok(cli(w, ['task', 'show', t.id]));
    assert.match(shown, /만든 이: 사용자\(CLI\)/);
    assert.match(shown, /── 메모\n새 메모/);
    assert.match(listLine(w, t.id), /  새 메모/);

    assert.equal(ok(cli(w, ['task', 'edit', t.id, '--note', 'none'])).trim(), `예정 작업을 고쳤습니다: ${t.id} — 메모 지움`);
    g = getTask(w.db, t.id);
    assert.equal(g.plan_note, null);
    assert.doesNotMatch(ok(cli(w, ['task', 'show', t.id])), /── 메모/);

    const out = ok(cli(w, ['task', 'edit', t.id, '--needs-decision', '어느 안?']));
    const ib = pendingOf(w.db, t.id);
    assert.equal(ib.length, 1);
    assert.equal(ib[0].kind, 'plan_decision');
    assert.equal(out.trim(), `예정 작업을 고쳤습니다: ${t.id} — 결정 필요\n결정 필요: 확인함 ${ib[0].id}에 올렸습니다 → iris inbox show ${ib[0].id}\n선택지와 추천을 주면 눌러서 답할 수 있습니다 — --option "<이름>::<고르면>"(여러 번) --recommend <번호> --recommend-why "<까닭>"`);
    assert.match(listLine(w, t.id), /결정 필요\s.*결정 필요: 어느 안\?/);
    const dup = cli(w, ['task', 'edit', t.id, '--needs-decision', '또?']);
    assert.notEqual(dup.status, 0);
    assert.match(dup.stderr, /이미 답을 기다리는 결정이 있습니다/);
    assert.equal(pendingOf(w.db, t.id).length, 1);
    // 바꿀 것이 없으면 거절.
    assert.notEqual(cli(w, ['task', 'edit', t.id]).status, 0);
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── 글 다듬기(f2) ─────────────────────────

test('예정 사유는 처리자 이름표로: 만들 때 "…가 올림", 대기열로 넘길 때 "예정에서 대기열로 — …가 넘김"', () => {
  const w = world();
  try {
    assert.equal(createTask(w.db, { project: 'demo', title: '예정 웹', planned: true }, 'user:web').task.status_reason, '사용자(웹)가 올림');
    assert.equal(createTask(w.db, { project: 'demo', title: '예정 에이전트', planned: true }, 'ext-agent:cli').task.status_reason, '에이전트가 올림');
    const c = createTask(w.db, { project: 'demo', title: '예정 CLI', planned: true }, 'user:cli').task;
    assert.equal(c.status_reason, '사용자(CLI)가 올림');
    assert.equal(readyTask(w.db, c.id, { body: '본문' }, 'user:web').status_reason, '예정에서 대기열로 — 사용자(웹)가 넘김');
  } finally {
    w.cleanup();
  }
});

test('예정이 아닌 작업의 오류 글은 상태를 한국어로 보인다', () => {
  const w = world();
  try {
    const n = createTask(w.db, { project: 'demo', title: '일반', body: 'b' }, 'user:test').task;
    const msg = (fn: () => unknown): string => {
      try {
        fn();
      } catch (e: any) {
        return e.message;
      }
      assert.fail('오류가 나야 한다');
    };
    assert.equal(msg(() => editPlannedTask(w.db, n.id, { title: 'y' }, 'user:test')), '예정 상태의 작업만 고칠 수 있습니다(지금: 대기열).');
    assert.equal(msg(() => readyTask(w.db, n.id, { body: 'b' }, 'user:test')), '예정 상태의 작업만 대기열로 넘길 수 있습니다(지금: 대기열).');
    const r = cli(w, ['task', 'edit', n.id, '--title', 'x']);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /\(지금: 대기열\)/);
    assert.doesNotMatch(r.stdout + r.stderr, /queued/);
  } finally {
    w.cleanup();
  }
});

test('CLI inbox show: 예정 확인 요청에는 실행용 글이 없고, 일반 확인 요청은 그대로', () => {
  const w = world();
  try {
    ok(cli(w, ['task', 'add', '--project', 'demo', '결정 글', '--planned', '--needs-decision', '어느 쪽?']));
    const t = taskByTitle(w, '결정 글');
    const ib = pendingOf(w.db, t.id)[0].id;
    const out = ok(cli(w, ['inbox', 'show', ib]));
    const lines = out.split('\n');
    assert.ok(lines.includes('  상태: 예정 — 결정 필요: 어느 쪽?'), out);
    assert.doesNotMatch(out, /지금까지:/);
    assert.doesNotMatch(out, /멈춘 단계:/);
    assert.doesNotMatch(out, /\[--profile/);
    assert.ok(lines.includes(`작업 지금: 결정 글 (${t.id}) — 결정 필요: 어느 쪽?`), out);
    assert.doesNotMatch(out, /결정 필요 · 결정 필요/);

    const n = createTask(w.db, { project: 'demo', title: '일반', body: 'b' }, 'user:test').task;
    askUser(w.db, getTask(w.db, n.id), { kind: 'review_limit', title: '상한', body: '', reason: '상한', options: [{ id: 'another_round', label: '한 번 더 고치기', effect: '설명.' }] });
    const nb = pendingOf(w.db, n.id)[0].id;
    const out2 = ok(cli(w, ['inbox', 'show', nb]));
    assert.match(out2, /\[--profile <프로필>\] \[--model <모델>\]/);
    assert.match(out2, /지금까지:/);
  } finally {
    w.cleanup();
  }
});

test('CLI task show: 예정 작업에는 시도 · 리뷰 회차가 없고, 대기열 작업에는 그대로', () => {
  const w = world();
  try {
    ok(cli(w, ['task', 'add', '--project', 'demo', '예정 보기', '--planned']));
    const p = taskByTitle(w, '예정 보기');
    const d = taskDetail(w.db, p.id);
    const out = ok(cli(w, ['task', 'show', p.id]));
    assert.doesNotMatch(out, /시도:/);
    assert.doesNotMatch(out, /리뷰 회차:/);
    assert.ok(out.split('\n').includes(`프로젝트: demo   작업자: ${d.profile.name}   종류: ${d.kind}`), out);
    const n = createTask(w.db, { project: 'demo', title: '대기 보기', body: 'b' }, 'user:test').task;
    assert.match(ok(cli(w, ['task', 'show', n.id])), /시도: 0   리뷰 회차: 0/);
  } finally {
    w.cleanup();
  }
});

test('CLI help: task after 줄이 있다', () => {
  const w = world();
  try {
    const out = ok(cli(w, ['help']));
    assert.ok(out.split('\n').includes('  iris task after <id> <앞 작업>[,<앞 작업>…] | after <id> --clear [--as user|agent]     아직 시작하지 않은 작업의 앞 작업 바꾸기(--then-briefs를 건 작업은 + 없이도 그것이 이어 올린 것까지, <id>+는 예전 표기)'), out);
  } finally {
    w.cleanup();
  }
});

test('CLI task show: 결정을 기다리는 예정 작업의 상태 줄은 "결정 필요"를 한 번만', () => {
  const w = world();
  try {
    ok(cli(w, ['task', 'add', '--project', 'demo', '겹침 보기', '--planned', '--needs-decision', '어느 쪽?']));
    const d = taskByTitle(w, '겹침 보기');
    const shown = ok(cli(w, ['task', 'show', d.id]));
    assert.ok(shown.split('\n').includes('상태: 결정 필요: 어느 쪽?'), shown);
    assert.ok(!shown.includes('(결정 필요:'), shown);
    ok(cli(w, ['task', 'add', '--project', 'demo', '물음 없음', '--planned']));
    const p = taskByTitle(w, '물음 없음');
    const shown2 = ok(cli(w, ['task', 'show', p.id]));
    assert.ok(shown2.split('\n').includes('상태: 예정  (사용자(CLI)가 올림)'), shown2);
  } finally {
    w.cleanup();
  }
});

test('CLI task say: 예정 작업은 거절하고(지시 0개), 대기열 작업은 지금처럼 받는다', () => {
  const w = world();
  try {
    const p = createTask(w.db, { project: 'demo', title: '예정 지시', planned: true }, 'user:test').task;
    const r = cli(w, ['task', 'say', p.id, '하나']);
    assert.notEqual(r.status, 0);
    assert.ok(r.stderr.includes(`예정 작업에는 추가 지시를 남기지 않습니다. 메모를 고치려면 iris task edit ${p.id} --note <글>, 지시서를 붙여 대기열로 넘기려면 iris task ready ${p.id} --body <글>|@파일 (또는 --brief <파일>).`), r.stderr);
    assert.ok(!r.stdout.includes('지시를 남겼습니다'), r.stdout);
    assert.equal(w.db.all('SELECT * FROM comments WHERE task_id = ?', p.id).length, 0);
    const q = createTask(w.db, { project: 'demo', title: '대기 지시', body: 'b' }, 'user:test').task;
    const out = ok(cli(w, ['task', 'say', q.id, '하나']));
    assert.ok(out.includes('지시를 남겼습니다. 다음 작업 실행 때 작업자에게 전달됩니다.'), out);
    assert.equal(w.db.all('SELECT * FROM comments WHERE task_id = ?', q.id).length, 1);
  } finally {
    w.cleanup();
  }
});

test('addComment: 예정 작업은 bad_state · 409', () => {
  const w = world();
  try {
    const p = createTask(w.db, { project: 'demo', title: '예정 코어', planned: true }, 'user:test').task;
    assert.deepEqual(code(() => addComment(w.db, p.id, 'x', 'user:test')), { code: 'bad_state', status: 409 });
    assert.equal(w.db.all('SELECT * FROM comments WHERE task_id = ?', p.id).length, 0);
  } finally {
    w.cleanup();
  }
});

test('예정 작업에 이미 남아 있던 지시는 ready 뒤 첫 작업 실행에 전달된다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const p = createTask(w.db, { project: 'demo', title: '남은 지시', planned: true }, 'user:test').task;
    w.db.run('INSERT INTO comments (id, task_id, author, body, created_at) VALUES (?,?,?,?,?)', 'c_old', p.id, 'user:cli', '예전 지시', Date.now());
    readyTask(w.db, p.id, { body: fk({ work: [{ write: { 'a.txt': '1' } }] }) }, 'user:test');
    assert.deepEqual(taskDetail(w.db, p.id).next_run.comments.map((c: Row) => c.body), ['예전 지시']);
    await w.engine.drain();
    assert.equal(getTask(w.db, p.id).status, 'done');
    assert.ok(w.db.get('SELECT consumed_at FROM comments WHERE id = ?', 'c_old')!.consumed_at);
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── 완료로 닫기(task done) ─────────────────────────

test('예정 작업을 완료로 닫는다: 엔진은 돌리지 않고, 결과 메모가 예정 메모를 바꾸며, 뒤 작업이 풀린다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const a = createTask(w.db, { project: 'demo', title: '실제 확인', planned: true, note: '확인 예정' }, 'user:test').task;
    const b = createTask(w.db, { project: 'demo', title: '뒤 작업', body: fk({ work: [{ write: { 'b.txt': '1' } }] }) }, 'user:test').task;
    setTaskAfter(w.db, b.id, a.id, 'user:test');
    assert.equal(orderState(w.db, b.id).blocked, true);

    const done = finishPlannedTask(w.db, a.id, '  결함 없음 — 시험 913개 통과  ', 'ext-agent:cli');
    assert.equal(done.status, 'done');
    assert.equal(done.status_reason, '엔진 밖에서 끝냄 — 에이전트가 닫음: 결함 없음 — 시험 913개 통과');
    assert.equal(done.plan_note, '결함 없음 — 시험 913개 통과');
    assert.ok(done.finished_at);
    assert.equal(done.flags.planned, true, '예정에서 닫힌 작업임을 남긴다');
    assert.equal(done.merged_sha ?? null, null);

    assert.equal(orderState(w.db, b.id).blocked, false);
    assert.equal(taskDetail(w.db, b.id).after[0].note, `앞 작업 ${a.id} 끝남(엔진 밖)`);
    await w.engine.drain();
    assert.equal(runsOf(w.db, a.id).length, 0, '닫힌 예정 작업은 엔진이 돌리지 않는다');
    assert.equal(getTask(w.db, b.id).status, 'done');

    // 메모 없이 닫으면 예정 메모는 그대로, 사유에는 처리자만.
    const c = createTask(w.db, { project: 'demo', title: '메모 없이', planned: true, note: '그대로' }, 'user:test').task;
    const cd = finishPlannedTask(w.db, c.id, undefined, 'user:web');
    assert.equal(cd.status_reason, '엔진 밖에서 끝냄 — 사용자(웹)가 닫음');
    assert.equal(cd.plan_note, '그대로');
  } finally {
    w.cleanup();
  }
});

test('완료로 닫기는 예정 작업만, 답을 기다리는 결정이 없을 때만 된다', () => {
  const w = world();
  try {
    const q = createTask(w.db, { project: 'demo', title: '물음', planned: true, needs_decision: 'A안 vs B안?' }, 'user:test').task;
    assert.deepEqual(code(() => finishPlannedTask(w.db, q.id, '끝', 'user:test')), { code: 'decision_pending', status: 409 });
    assert.equal(getTask(w.db, q.id).status, 'planned');

    const n = createTask(w.db, { project: 'demo', title: '보통', body: '본문' }, 'user:test').task;
    assert.deepEqual(code(() => finishPlannedTask(w.db, n.id, '끝', 'user:test')), { code: 'bad_state', status: 409 });
    assert.equal(getTask(w.db, n.id).status, 'queued');

    const p = createTask(w.db, { project: 'demo', title: '두 번', planned: true }, 'user:test').task;
    finishPlannedTask(w.db, p.id, undefined, 'user:test');
    assert.deepEqual(code(() => finishPlannedTask(w.db, p.id, undefined, 'user:test')), { code: 'bad_state', status: 409 });
    assert.deepEqual(code(() => retryTask(w.db, p.id, undefined, 'user:test')), { code: 'bad_state', status: 409 });
  } finally {
    w.cleanup();
  }
});

test('CLI task done: 예정 작업을 완료로 닫고 처리자를 남긴다; help에 줄이 있다', () => {
  const w = world();
  try {
    ok(cli(w, ['task', 'add', '--project', 'demo', '조사', '--planned']));
    const t = taskByTitle(w, '조사');
    const out = ok(cli(w, ['task', 'done', t.id, '--note', '조사 끝'], AGENT_SHELL));
    assert.match(out, new RegExp(`예정 작업을 완료로 닫았습니다: ${t.id}`));
    const r = getTask(w.db, t.id);
    assert.equal(r.status, 'done');
    assert.equal(r.status_reason, '엔진 밖에서 끝냄 — 에이전트가 닫음: 조사 끝');
    assert.notEqual(cli(w, ['task', 'done', t.id]).status, 0, '이미 끝난 작업은 거절');
    assert.match(ok(cli(w, ['help'])), /iris task done <id>/);
  } finally {
    w.cleanup();
  }
});

test('plan_decision: 물음이 배경 설명으로 시작해도 본문 첫 줄은 정해 달라는 한 줄, 원문은 그 아래 그대로', () => {
  const w = world();
  try {
    const q = '지난주 회의에서 두 안이 나왔다. 둘 다 비용이 비슷하다.\nA안으로 갈까, B안으로 갈까?';
    const r = createTask(w.db, { project: 'demo', title: '배경 먼저', planned: true, needs_decision: q }, 'user:test');
    const item = w.db.get('SELECT * FROM inbox WHERE id = ?', r.inbox_id)!;
    const [first, ...rest] = String(item.body).split('\n');
    assert.match(first!, /주세요 — 결정 답하기 · 예정 취소$/);
    assert.equal(rest.join('\n'), `\n${q}`, '원문은 바꾸지 않는다');
    // 같은 물음으로 다시 만들면 그대로 돌려준다(본문 앞줄이 붙어도 중복 판단은 물음 원문으로).
    const again = createTask(w.db, { project: 'demo', title: '배경 먼저', planned: true, needs_decision: q }, 'user:test');
    assert.equal(again.duplicate, true);
    assert.equal(again.inbox_id, r.inbox_id);
  } finally {
    w.cleanup();
  }
});
