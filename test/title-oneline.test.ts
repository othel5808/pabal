// 작업 제목은 한 줄이다: 줄바꿈이 든 제목은 입구(createTask · addSchedule)에서 거부하고, 대화 에이전트가 제안한 제목은 한 줄로 줄여 만든다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { world } from './helpers.ts';
import { addInbox, createTask, resolveInbox, getTask } from '../src/core/tasks.ts';
import { addSchedule } from '../src/core/schedules.ts';
import { createApp } from '../src/server/server.ts';
import { IrisError } from '../src/core/util.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function cli(home: string, ...args: string[]) {
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' } });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

const taskCount = (w: ReturnType<typeof world>) => Number(w.db.get('SELECT COUNT(*) AS n FROM tasks')!.n);
const isBadTask = (e: unknown) => e instanceof IrisError && e.code === 'bad_task' && /--body/.test(e.message);

test('createTask: 줄바꿈(\\n · \\r\\n · \\r · U+2028 · U+2029)이 든 제목은 bad_task로 거부하고 작업을 만들지 않는다', () => {
  const w = world();
  try {
    for (const title of ['제목\n둘째 줄', '제목\r\n둘째', '제목\r둘째', '제목\u2028둘째', '제목\u2029둘째']) {
      assert.throws(() => createTask(w.db, { project: 'demo', title }, 'test'), isBadTask, JSON.stringify(title));
    }
    // 앞이나 뒤에만 붙은 줄바꿈도 trim으로 지우지 않고 거부한다(원래 제목을 본다).
    for (const title of ['\n한 줄 제목', '한 줄 제목\n', '\r\n한 줄 제목\r\n', '한 줄 제목\u2028']) {
      assert.throws(() => createTask(w.db, { project: 'demo', title }, 'test'), isBadTask, JSON.stringify(title));
    }
    assert.equal(taskCount(w), 0);
    // 앞뒤의 공백 · 탭은 지금처럼 떼고 받는다.
    const { task } = createTask(w.db, { project: 'demo', title: '  한 줄 제목\t' }, 'test');
    assert.equal(task.title, '한 줄 제목');
  } finally { w.cleanup(); }
});

test('CLI task add: 줄바꿈이 든 제목이면 오류로 끝나고 작업이 생기지 않는다', () => {
  const w = world();
  try {
    const r = cli(w.db.home, 'task', 'add', '--project', 'demo', '제목\n둘째');
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /--body/);
    const tail = cli(w.db.home, 'task', 'add', '--project', 'demo', '--title', '한 줄 제목\n');
    assert.notEqual(tail.code, 0, tail.out);
    assert.match(tail.out, /--body/);
    assert.equal(taskCount(w), 0);
    const ok = cli(w.db.home, 'task', 'add', '--project', 'demo', '한 줄 제목');
    assert.equal(ok.code, 0, ok.out);
    assert.equal(taskCount(w), 1);
  } finally { w.cleanup(); }
});

test('POST /api/tasks: 줄바꿈이 든 제목이면 400 bad_task', async () => {
  const w = world();
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  try {
    const { port } = await app.listen();
    const res = await fetch(`http://127.0.0.1:${port}/api/tasks`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: 'demo', title: '제목\r\n둘째' }) });
    const json = (await res.json()) as any;
    assert.equal(res.status, 400);
    assert.equal(json.error?.code ?? json.code, 'bad_task');
    const lead = await fetch(`http://127.0.0.1:${port}/api/tasks`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: 'demo', title: '\n한 줄 제목' }) });
    const leadJson = (await lead.json()) as any;
    assert.equal(lead.status, 400);
    assert.equal(leadJson.error?.code ?? leadJson.code, 'bad_task');
    assert.equal(taskCount(w), 0);
  } finally { await app.close(); w.cleanup(); }
});

test('addSchedule: 줄바꿈이 든 제목이면 거부하고 일정을 만들지 않는다', () => {
  const w = world();
  try {
    for (const title of ['제목\n둘째', '한 줄\n', '\r\n한 줄']) {
      assert.throws(() => addSchedule(w.db, { name: '매일', project: 'demo', title, cron: '@every 1d' }, 'test'), (e: unknown) => e instanceof IrisError && /--body/.test(e.message), JSON.stringify(title));
    }
    assert.equal(Number(w.db.get('SELECT COUNT(*) AS n FROM schedules')!.n), 0);
    const s = addSchedule(w.db, { name: '매일', project: 'demo', title: '한 줄', cron: '@every 1d' }, 'test');
    assert.equal(s.title, '한 줄');
  } finally { w.cleanup(); }
});

test('확인함 효과: 대화 에이전트가 제안한 작업 · 일정의 제목에 줄바꿈이 있으면 한 줄로 줄여 만든다', () => {
  const w = world();
  try {
    const t = addInbox(w.db, { kind: 'task_proposal', project_id: w.project.id, title: '작업 제안', payload: { project_id: w.project.id, title: '제안된\n\n 작업\r\n제목', body: '본문' }, options: [{ id: 'approve', label: '큐에', effect: 'x' }] }, 't')!;
    const out = resolveInbox(w.db, t, 'approve', undefined, 'user:test');
    const id = (out as any).outcome?.refs?.task_id ?? (w.db.get('SELECT id FROM tasks ORDER BY created_at DESC LIMIT 1')!.id as string);
    assert.equal(getTask(w.db, id).title, '제안된 작업 제목');

    const s = addInbox(w.db, { kind: 'schedule_proposal', project_id: w.project.id, title: '일정 제안', payload: { project_id: w.project.id, name: '제안 일정', cron: '@every 1d', title: '일정\n제목', body: '본문' }, options: [{ id: 'approve', label: '만들기', effect: 'x' }] }, 't')!;
    resolveInbox(w.db, s, 'approve', undefined, 'user:test');
    assert.equal(w.db.get('SELECT title FROM schedules WHERE name = ?', '제안 일정')!.title, '일정 제목');
  } finally { w.cleanup(); }
});
