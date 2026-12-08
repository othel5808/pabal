// 개선 후보 11: 프로젝트별 동시 수(projects.parallel)와 저장소별 동시 수(설정 repo_parallel).
// 엔진이 대기열에서 작업을 집을 때 그 작업의 프로젝트 · 저장소가 상한에 닿아 있으면 건너뛰고 다음 작업을 본다.
// 동시성은 가짜 실행기의 hold(파일이 생길 때까지 기다림)로 만든다 — 고정된 기다림으로 순서를 맞추지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, fake, makeRepo, tmp, gitIn, type World } from './helpers.ts';
import { openDb } from '../src/core/db.ts';
import { createTask, getTask } from '../src/core/tasks.ts';
import { addProject, getProject, updateProject } from '../src/core/config.ts';
import { getSettings, updateSettings } from '../src/core/settings.ts';
import { listEvents } from '../src/core/events.ts';
import { pauseQueue, resumeQueue } from '../src/core/queue-pause.ts';
import { rootBlocker } from '../src/core/blockers.ts';
import { createApp } from '../src/server/server.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function iris(home: string, args: string[]) {
  const env: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete env.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env, input: '' });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}

/** hold 파일이 생길 때까지 작업 단계에 머무는 작업. */
const held = (w: World, project: string, title: string, hold: string) =>
  createTask(w.db, { project, title, body: fake({ work: [{ hold, write: { [`${title}.txt`]: '1' } }] }) }, 'test').task;
const waits = (w: World) => listEvents(w.db, { limit: 1000 }).filter((e: any) => e.type === 'parallel.waiting');

test('⑥ 기본값 0: 새 DB · 칸이 없던 옛 DB의 프로젝트 · 설정 칸이 없는 옛 설정 모두', () => {
  const w = world();
  const home = w.db.home;
  try {
    assert.equal(getProject(w.db, w.project.id)!.parallel, 0);
    assert.equal(getSettings(w.db).repo_parallel, 0);
    w.db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('settings', ?)", JSON.stringify({ max_parallel: 2 }));
    assert.equal(getSettings(w.db).repo_parallel, 0);
    // 옛 DB: 프로젝트 동시 수 칸의 마이그레이션과 그 뒤의 것(지속 목표 표 · turns.goal · goal_pending, 스킬 기록 표, 들어오는 웹훅 표와 그 바꾼 때 · 길 칸 — 표째 지운다, 예약 운영 칸, 대화의 본 때 칸, 작업 세움 칸, 공용 파일 칸)을 되돌려 놓고 다시 연다.
    const v = w.db.get<{ v: number }>('SELECT max(v) AS v FROM schema_version')!.v;
    w.db.raw.exec('ALTER TABLE projects DROP COLUMN shared_files; ALTER TABLE tasks DROP COLUMN pause_seq; ALTER TABLE tasks DROP COLUMN pause');
    w.db.raw.exec('ALTER TABLE schedules DROP COLUMN once; ALTER TABLE schedules DROP COLUMN run_at; ALTER TABLE schedules DROP COLUMN fail_streak; ALTER TABLE schedules DROP COLUMN auto_stopped_at; ALTER TABLE schedules DROP COLUMN last_fail_reason');
    w.db.raw.exec('DROP TABLE inbound_webhook_deliveries; DROP TABLE inbound_webhooks');
    w.db.raw.exec('ALTER TABLE sessions DROP COLUMN seen_at');
    w.db.raw.exec('DROP TABLE skill_records; DROP TABLE skill_use_scopes');
    w.db.raw.exec('DROP TABLE session_goals');
    w.db.raw.exec('ALTER TABLE turns DROP COLUMN goal_pending');
    w.db.raw.exec('ALTER TABLE turns DROP COLUMN goal');
    w.db.raw.exec('ALTER TABLE projects DROP COLUMN parallel');
    w.db.run('DELETE FROM schema_version WHERE v >= ?', v - 8);
    w.db.close();
    const db = openDb(home);
    try {
      assert.equal(db.get<{ v: number }>('SELECT max(v) AS v FROM schema_version')!.v, v);
      assert.equal(getProject(db, w.project.id)!.parallel, 0);
    } finally {
      db.close();
    }
  } finally {
    w.db.close = () => {};
    w.cleanup();
  }
});

test('⑤ 범위 밖 값 거절(0 ~ 20): 함수 · CLI · API, 받은 값은 project list · settings에 보인다', async () => {
  const w = world();
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  try {
    for (const v of [21, -1, 1.5, 'abc']) {
      assert.throws(() => updateProject(w.db, 'demo', { parallel: v as any }, 'test'), /동시 수/, `project ${v}`);
      assert.throws(() => updateSettings(w.db, { repo_parallel: v as any }, 'test'), /repo_parallel/, `settings ${v}`);
    }
    assert.throws(() => addProject(w.db, { name: 'other', path: w.repo, parallel: 99 }, 'test'), /동시 수/);
    assert.equal(updateProject(w.db, 'demo', { parallel: 20 }, 'test').parallel, 20);
    assert.equal(updateSettings(w.db, { repo_parallel: 20 }, 'test').repo_parallel, 20);
    const home = w.db.home;
    for (const v of ['21', '-1']) {
      let r = iris(home, ['project', 'set', 'demo', '--parallel', v]);
      assert.notEqual(r.code, 0, r.out);
      assert.match(r.out, /동시 수/);
      r = iris(home, ['settings', '--repo-parallel', v]);
      assert.notEqual(r.code, 0, r.out);
      assert.match(r.out, /repo_parallel/);
    }
    let r = iris(home, ['project', 'set', 'demo', '--parallel', '2']);
    assert.equal(r.code, 0, r.out);
    assert.equal(getProject(w.db, w.project.id)!.parallel, 2);
    r = iris(home, ['project', 'list']);
    assert.match(r.out, /동시 수/);
    assert.equal(JSON.parse(iris(home, ['project', 'list', '--json']).stdout)[0].parallel, 2);
    r = iris(home, ['settings', '--repo-parallel', '3']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /같은 저장소의 작업 동시 3개/);
    assert.equal(getSettings(w.db).repo_parallel, 3);
    const { port } = await app.listen();
    const call = (method: string, path: string, body: unknown) => fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await call('PATCH', `/api/projects/${w.project.id}`, { parallel: 21 })).status, 400);
    assert.equal((await call('PATCH', '/api/settings', { repo_parallel: 21 })).status, 400);
    assert.equal((await call('PATCH', `/api/projects/${w.project.id}`, { parallel: 0 })).status, 200);
    assert.equal((await call('PATCH', '/api/settings', { repo_parallel: 0 })).status, 200);
    assert.equal(getProject(w.db, w.project.id)!.parallel, 0);
    assert.equal(getSettings(w.db).repo_parallel, 0);
  } finally {
    await app.close();
    w.cleanup();
  }
});

test('① ④ 프로젝트 parallel 1: 그 프로젝트의 두 작업은 같이 돌지 않고 다른 프로젝트는 돈다 · 사유가 보이고 풀리면 돈다', async () => {
  const w = world({ verify: ['true'] });
  const hold = join(tmp('hold'), 'go');
  try {
    addProject(w.db, { name: 'other', path: makeRepo(), merge_policy: 'auto', default_profile: w.worker.id, verify: ['true'] }, 'test');
    updateProject(w.db, 'demo', { parallel: 1 }, 'test');
    const a1 = held(w, 'demo', 'a1', hold);
    const a2 = held(w, 'demo', 'a2', hold);
    const b1 = held(w, 'other', 'b1', hold);
    await w.engine.tick();
    assert.equal(getTask(w.db, a1.id).status, 'running');
    assert.equal(getTask(w.db, a2.id).status, 'queued', '같은 프로젝트의 두 번째 작업은 기다린다');
    assert.equal(getTask(w.db, b1.id).status, 'running', '뒤의 다른 프로젝트 작업은 막히지 않는다');
    assert.match(getTask(w.db, a2.id).status_reason, /^프로젝트 동시 수 1에 닿아 기다림/);
    // 뿌리 원인 · iris status가 엔진과 같은 판정을 보인다.
    const b = rootBlocker(w.db, a2.id)!;
    assert.equal(b.kind, 'parallel_limit');
    assert.match(b.text, /프로젝트 동시 수 1/);
    const js = JSON.parse(iris(w.db.home, ['status', '--json']).stdout);
    assert.equal(js.parallel_waiting, 1);
    assert.ok(js.stalled.some((g: any) => g.blocker.kind === 'parallel_limit' && g.tasks.includes(a2.id)));
    const txt = iris(w.db.home, ['status']).stdout;
    assert.match(txt, /동시 수 상한에 닿아 기다리는 작업 1개/);
    // 틱마다 사건을 쌓지 않는다.
    await w.engine.tick();
    await w.engine.tick();
    assert.equal(getTask(w.db, a2.id).status, 'queued');
    assert.equal(waits(w).length, 1);
    // 큐 멈춤과 사유 글이 엉키지 않는다: 멈추면 머리가 붙고, 재개하면 떨어진 뒤 같은 사유라 사건이 새로 생기지 않는다.
    pauseQueue(w.db, { actor: 'user:cli' });
    await w.engine.tick();
    assert.match(getTask(w.db, a2.id).status_reason, /^큐 멈춤 · 프로젝트 동시 수 1에 닿아 기다림/);
    resumeQueue(w.db, { actor: 'user:cli' });
    await w.engine.tick();
    assert.match(getTask(w.db, a2.id).status_reason, /^프로젝트 동시 수 1에 닿아 기다림/);
    assert.equal(waits(w).length, 1);
    // 상한이 풀리면(앞 작업이 끝나면) 기다리던 작업이 돈다.
    writeFileSync(hold, '1');
    await w.engine.drain();
    for (const t of [a1, a2, b1]) assert.equal(getTask(w.db, t.id).status, 'done', t.title);
    // a2는 a1이 끝난 뒤에 시작했다.
    const started = (id: string) => listEvents(w.db, { limit: 1000 }).filter((e: any) => e.task_id === id && e.type === 'task.status' && e.data?.to?.status === 'running').map((e: any) => e.id);
    const finished = listEvents(w.db, { limit: 1000 }).filter((e: any) => e.task_id === a1.id && e.type === 'task.status' && e.data?.to?.status === 'done').map((e: any) => e.id);
    assert.ok(Math.min(...started(a2.id)) > finished[0], 'a2는 a1이 끝난 뒤 시작');
  } finally {
    writeFileSync(hold, '1');
    w.cleanup();
  }
});

test('② repo_parallel 1: 같은 저장소(다른 경로의 작업 나무라도)를 쓰는 두 프로젝트는 같이 돌지 않고 다른 저장소는 돈다', async () => {
  const w = world({ verify: ['true'] });
  const hold = join(tmp('hold'), 'go');
  const wt = join(tmp('wt'), 'linked');
  try {
    gitIn(w.repo, 'worktree', 'add', '-q', '-b', 'side', wt);
    addProject(w.db, { name: 'demo-wt', path: wt, base_branch: 'side', merge_policy: 'auto', default_profile: w.worker.id, verify: ['true'] }, 'test');
    addProject(w.db, { name: 'other', path: makeRepo(), merge_policy: 'auto', default_profile: w.worker.id, verify: ['true'] }, 'test');
    updateSettings(w.db, { repo_parallel: 1 }, 'test');
    const a = held(w, 'demo', 'a', hold);
    const c = held(w, 'demo-wt', 'c', hold);
    const b = held(w, 'other', 'b', hold);
    await w.engine.tick();
    assert.equal(getTask(w.db, a.id).status, 'running');
    assert.equal(getTask(w.db, c.id).status, 'queued', '같은 저장소의 다른 프로젝트 작업은 기다린다');
    assert.equal(getTask(w.db, b.id).status, 'running', '다른 저장소의 작업은 돈다');
    assert.match(getTask(w.db, c.id).status_reason, /^저장소 동시 수 1에 닿아 기다림/);
    const bl = rootBlocker(w.db, c.id)!;
    assert.equal(bl.kind, 'parallel_limit');
    assert.match(bl.text, /저장소 동시 수 1/);
    writeFileSync(hold, '1');
    await w.engine.drain();
    for (const t of [a, c, b]) assert.equal(getTask(w.db, t.id).status, 'done', t.title);
  } finally {
    writeFileSync(hold, '1');
    w.cleanup();
  }
});

test('③ 둘 다 0(기본)이면 지금처럼 전역 상한까지 같이 돈다', async () => {
  const w = world({ verify: ['true'] });
  const hold = join(tmp('hold'), 'go');
  try {
    const ts = ['x1', 'x2', 'x3', 'x4'].map((n) => held(w, 'demo', n, hold));
    await w.engine.tick();
    assert.deepEqual(ts.map((t) => getTask(w.db, t.id).status), ['running', 'running', 'running', 'queued'], '전역 max_parallel 3까지');
    assert.doesNotMatch(getTask(w.db, ts[3]!.id).status_reason, /동시 수/);
    assert.equal(rootBlocker(w.db, ts[3]!.id)!.kind, 'queued');
    assert.equal(waits(w).length, 0);
    writeFileSync(hold, '1');
    await w.engine.drain();
    for (const t of ts) assert.equal(getTask(w.db, t.id).status, 'done');
  } finally {
    writeFileSync(hold, '1');
    w.cleanup();
  }
});
