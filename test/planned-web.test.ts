// 웹 큐 화면의 "예정" · "결정 필요" 표시(web/src/plannedTasks.ts)와 예정 관리 웹 API(PATCH /api/tasks/:id, POST /api/tasks/:id/ready).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { world, fake } from './helpers.ts';
import { createApp } from '../src/server/server.ts';
import { taskStatusView, splitQueueTasks, plannedSummaryLine, queueSummaryText, isAgentCreated, newTaskSubtitle, showsRunCounts, commentBlockView, runStartedAt } from '../web/src/plannedTasks.ts';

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

test('newTaskSubtitle: 예정이면 엔진이 실행하지 않는다는 설명', () => {
  assert.equal(newTaskSubtitle(false), '큐에 넣으면 엔진이 작업 → 검증 → 리뷰 → 반영 순서로 진행합니다.');
  assert.equal(newTaskSubtitle(true), '예정으로 올리면 엔진은 실행하지 않습니다. 지시서를 붙여 대기열로 넘기면 작업 → 검증 → 리뷰 → 반영 순서로 진행합니다.');
});

test('showsRunCounts: 예정만 시도 · 재시도 수를 감춘다', () => {
  assert.equal(showsRunCounts({ status: 'planned' }), false);
  for (const status of ['queued', 'running', 'needs_user', 'done', 'cancelled']) assert.equal(showsRunCounts({ status }), true, status);
});

test('commentBlockView: 예정 · 끝난 작업 · 그 밖의 추가 지시 칸', () => {
  assert.deepEqual(commentBlockView({ status: 'planned', comments: [] }), { show: false, canAdd: false, hint: '' });
  assert.deepEqual(commentBlockView({ status: 'planned' }), { show: false, canAdd: false, hint: '' });
  assert.deepEqual(commentBlockView({ status: 'planned', comments: [{ id: 'c1' }] }), {
    show: true,
    canAdd: false,
    hint: '예정 작업에는 추가 지시를 남기지 않습니다. 이미 남긴 지시는 지시서를 붙여 대기열로 넘긴 뒤 첫 작업 실행 때 전달됩니다.',
  });
  assert.deepEqual(commentBlockView({ status: 'queued', comments: [] }), { show: true, canAdd: true, hint: '남기면 다음 작업 실행 때 작업자에게 전달됩니다.' });
  assert.deepEqual(commentBlockView({ status: 'queued' }), { show: true, canAdd: true, hint: '남기면 다음 작업 실행 때 작업자에게 전달됩니다.' });
  for (const status of ['done', 'cancelled']) {
    assert.deepEqual(commentBlockView({ status, comments: [] }), { show: true, canAdd: false, hint: '끝난 작업에는 지시를 더할 수 없습니다. 새 작업을 만드세요.' }, status);
    assert.deepEqual(commentBlockView({ status }), { show: true, canAdd: false, hint: '끝난 작업에는 지시를 더할 수 없습니다. 새 작업을 만드세요.' }, status);
  }
});

test('API: 예정 작업에는 추가 지시를 받지 않고(409), 대기열 작업은 받는다', async () => {
  const s = await withApp();
  try {
    const p = await s.call('POST', '/api/tasks', { project: 'demo', title: '예정 지시', planned: true });
    const pid = p.json.task.id;
    const r = await s.call('POST', `/api/tasks/${pid}/comments`, { body: 'x' });
    assert.equal(r.status, 409);
    assert.equal(s.w.db.all('SELECT * FROM comments WHERE task_id = ?', pid).length, 0);
    const q = await s.call('POST', '/api/tasks', { project: 'demo', title: '대기 지시', body: 'b' });
    const r2 = await s.call('POST', `/api/tasks/${q.json.task.id}/comments`, { body: 'x' });
    assert.equal(r2.status, 200);
    assert.equal(s.w.db.all('SELECT * FROM comments WHERE task_id = ?', q.json.task.id).length, 1);
  } finally {
    await s.close();
  }
});

test('runStartedAt: 진행 중 줄의 걸린 시간 기준 — 지금 도는 실행의 시작, 없으면 검증이 실제로 돌기 시작한 시각(모르면 null)', () => {
  const runs = [
    { status: 'ok', started_at: 100 },
    { status: 'running', started_at: 300 },
    { status: 'running', started_at: 500 },
  ];
  assert.equal(runStartedAt({ status: 'running', stage: 'work' }, runs, []), 500);
  const ev = (id: number, ts: number, from: [string, string], to: [string, string]) =>
    ({ id, ts, type: 'task.status', data: { from: { status: from[0], stage: from[1] }, to: { status: to[0], stage: to[1] } } });
  // 검증 대기열에 700에 들어와(verify_since) 기다리다 900에 실제로 돌기 시작 — 기준은 900이다(기다린 시간은 넣지 않는다).
  const verifyEvents = [
    ev(1, 600, ['running', 'work'], ['queued', 'verify']),
    { id: 2, ts: 650, type: 'run.note', data: {} },
    ev(3, 900, ['queued', 'verify'], ['running', 'verify']),
  ];
  assert.equal(runStartedAt({ status: 'running', stage: 'verify', verify_since: 700 }, [{ status: 'ok', started_at: 100 }], verifyEvents), 900);
  // 아직 기다리는 중(대기열)이면 실행 시작이 없다.
  assert.equal(runStartedAt({ status: 'queued', stage: 'verify', verify_since: 700 }, [], verifyEvents.slice(0, 2)), null);
  // 돌고 있다는데 실제 시작 기록이 없으면 verify_since로 메우지 않는다.
  assert.equal(runStartedAt({ status: 'running', stage: 'verify', verify_since: 700 }, [], verifyEvents.slice(0, 2)), null);
  assert.equal(runStartedAt({ status: 'running', stage: 'verify', verify_since: 700 }, [], undefined), null);
  assert.equal(runStartedAt({ status: 'running', stage: 'work', verify_since: 700 }, [{ status: 'ok', started_at: 100 }], verifyEvents), null);
  assert.equal(runStartedAt({ status: 'running', stage: 'review' }, undefined, undefined), null);
});
