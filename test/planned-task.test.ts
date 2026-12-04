// 큐의 "예정"(planned) 상태와 "결정 필요"(확인함 plan_decision): 제목 · 메모만으로 올려 두고, 결정은 확인함으로 받고,
// 지시서가 준비되면 readyTask로 대기열(queued)에 넘긴다. 엔진은 예정 작업을 절대 돌리지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import { createTask, getTask, taskDetail, listInbox, resolveInbox, cancelTask, retryTask, editPlannedTask, readyTask, summary } from '../src/core/tasks.ts';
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
    assert.equal(a.status_reason, '예정 (user:test)');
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
    assert.equal(item.body, 'A안 vs B안?');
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
    assert.equal(rd.outcome, '작업이 예정 상태가 아니어서(지금: queued) 작업 상태는 바꾸지 않음');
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
