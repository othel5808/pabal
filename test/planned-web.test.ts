// 웹 큐 화면의 "예정" · "결정 필요" 표시(web/src/plannedTasks.ts)와 예정 관리 웹 API(PATCH /api/tasks/:id, POST /api/tasks/:id/ready).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { world, fake } from './helpers.ts';
import { createApp } from '../src/server/server.ts';
import { taskStatusView, splitQueueTasks, plannedSummaryLine, queueSummaryText, isAgentCreated } from '../web/src/plannedTasks.ts';

test('taskStatusView: 예정은 단계 없이 예정 / 결정 필요, 나머지는 상태 · 단계', () => {
  assert.deepEqual(taskStatusView({ status: 'planned', stage: 'work', pending_inbox: 0 }), { label: '예정', variant: 'neutral' });
  assert.deepEqual(taskStatusView({ status: 'planned', stage: 'work', pending_inbox: 1 }), { label: '결정 필요', variant: 'purple' });
  assert.deepEqual(taskStatusView({ status: 'planned', stage: 'work', inbox: [{ status: 'pending' }] }), { label: '결정 필요', variant: 'purple' });
  assert.deepEqual(taskStatusView({ status: 'planned', stage: 'work', inbox: [{ status: 'answered' }] }), { label: '예정', variant: 'neutral' });
  assert.deepEqual(taskStatusView({ status: 'queued', stage: 'work' }), { label: '대기열 · 작업', variant: 'neutral' });
  assert.deepEqual(taskStatusView({ status: 'done', stage: 'merge' }), { label: '완료', variant: 'success' });
});

test('splitQueueTasks: 예정과 나머지로 나누고 결정 필요를 앞에', () => {
  const tasks = [
    { id: 'a', status: 'queued' },
    { id: 'b', status: 'planned', pending_inbox: 0 },
    { id: 'c', status: 'running' },
    { id: 'd', status: 'planned', pending_inbox: 1 },
    { id: 'e', status: 'planned', pending_inbox: 0 },
  ];
  const { active, planned } = splitQueueTasks(tasks);
  assert.deepEqual(active.map((t) => t.id), ['a', 'c']);
  assert.deepEqual(planned.map((t) => t.id), ['d', 'b', 'e']);
});

test('plannedSummaryLine · queueSummaryText · isAgentCreated', () => {
  assert.equal(plannedSummaryLine({ plan_note: '메모', status_reason: '예정 (user:web)' }), '메모');
  assert.equal(plannedSummaryLine({ plan_note: null, status_reason: '예정 (user:web)' }), '예정 (user:web)');
  assert.equal(plannedSummaryLine({}), '지시서 대기');
  assert.equal(
    queueSummaryText({ tasks: { running: 1, queued: 2, planned: 3, waiting: 0, needs_user: 0, done: 4 }, planned_needs_decision: 1 }),
    '실행 1 · 대기열 2 · 예정 3(결정 필요 1) · 계정 대기 0 · 확인 필요 0 · 완료 4',
  );
  assert.equal(
    queueSummaryText({ tasks: { running: 0, queued: 0, planned: 2, waiting: 0, needs_user: 0, done: 0 }, planned_needs_decision: 0 }),
    '실행 0 · 대기열 0 · 예정 2 · 계정 대기 0 · 확인 필요 0 · 완료 0',
  );
  assert.equal(isAgentCreated({ created_by: 'ext-agent:cli' }), true);
  assert.equal(isAgentCreated({ created_by: 'user:cli' }), false);
  assert.equal(isAgentCreated({ created_by: 'user:web' }), false);
});

async function withApp() {
  const w = world({ verify: ['true'], merge_policy: 'approval' });
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any };
  };
  return { w, call, close: async () => { await app.close(); w.cleanup(); } };
}

test('API: 예정 작업을 웹에서 올리고, 고치고, 결정에 답하고, 대기열로 넘긴다', async () => {
  const s = await withApp();
  try {
    const created = await s.call('POST', '/api/tasks', { project: 'demo', title: '예정 일', planned: true, note: '메모', needs_decision: 'A안 vs B안?' });
    assert.equal(created.status, 200);
    const id = created.json.task.id;
    assert.equal(created.json.task.status, 'planned');
    assert.equal(created.json.task.plan_note, '메모');
    assert.equal(created.json.task.created_by, 'user:web');

    const inbox = await s.call('GET', '/api/inbox');
    const decisions = inbox.json.filter((i: any) => i.kind === 'plan_decision');
    assert.equal(decisions.length, 1);
    let state = await s.call('GET', '/api/state');
    assert.equal(state.json.summary.tasks.planned, 1);
    assert.equal(state.json.summary.planned_needs_decision, 1);

    const early = await s.call('POST', `/api/tasks/${id}/ready`, { body: '본문' });
    assert.equal(early.status, 409);
    assert.equal(early.json.error.code, 'decision_pending');

    const edited = await s.call('PATCH', `/api/tasks/${id}`, { title: '새 제목', note: '고친 메모' });
    assert.equal(edited.status, 200);
    assert.equal(edited.json.task.title, '새 제목');
    assert.equal(edited.json.task.plan_note, '고친 메모');
    assert.equal(edited.json.inbox_id, null);
    const cleared = await s.call('PATCH', `/api/tasks/${id}`, { note: null });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.json.task.plan_note, null);
    assert.equal(cleared.json.task.title, '새 제목');
    assert.equal((await s.call('PATCH', `/api/tasks/${id}`, {})).status, 400);

    const resolved = await s.call('POST', `/api/inbox/${decisions[0].id}/resolve`, { choice: 'answer', note: 'A안으로' });
    assert.equal(resolved.status, 200);
    const item = (await s.call('GET', '/api/inbox?status=all')).json.find((i: any) => i.id === decisions[0].id);
    assert.equal(item.task_now.status, 'planned');
    assert.equal(item.resolved_by, 'user:web');
    state = await s.call('GET', '/api/state');
    assert.equal(state.json.summary.planned_needs_decision, 0);

    const ready = await s.call('POST', `/api/tasks/${id}/ready`, { body: '본문' });
    assert.equal(ready.status, 200);
    assert.equal(ready.json.status, 'queued');
    assert.equal(ready.json.body, '본문');

    assert.equal((await s.call('PATCH', `/api/tasks/${id}`, { title: '또' })).status, 409);
    assert.equal((await s.call('POST', `/api/tasks/${id}/ready`, { body: '또' })).status, 409);
  } finally {
    await s.close();
  }
});

test('API: 예정 편집으로 결정 물음을 붙이면 확인함 id를 돌려준다', async () => {
  const s = await withApp();
  try {
    const id = (await s.call('POST', '/api/tasks', { project: 'demo', title: '나중 일', planned: true })).json.task.id;
    const r = await s.call('PATCH', `/api/tasks/${id}`, { needs_decision: '어느 쪽?' });
    assert.equal(r.status, 200);
    assert.ok(r.json.inbox_id);
    const q = await s.call('POST', '/api/tasks', { project: 'demo', title: '바로 일', body: fake({ work: [] }) });
    assert.equal(q.json.task.status, 'queued');
    assert.equal((await s.call('PATCH', `/api/tasks/${q.json.task.id}`, { title: 'x' })).status, 409);
  } finally {
    await s.close();
  }
});
