// 작업 단계 실행의 걸음(도구 호출 수) 상한(projects.max_steps). 넘으면 실행을 끊고 시도 하나를 쓴 "작업자 실행 실패"로 다룬다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { world, fake } from './helpers.ts';
import { createTask, getTask, taskDetail, listInbox, cancelTask } from '../src/core/tasks.ts';
import { addAccount, addProfile, addProject, updateProject, getProject, listAccounts } from '../src/core/config.ts';
import { listEvents, lastEventId } from '../src/core/events.ts';
import { openDb, DEFAULT_MAX_STEPS } from '../src/core/db.ts';
import { Engine } from '../src/engine/engine.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import type { Runner, RunRequest, RunResult } from '../src/engine/runners/types.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function iris(home: string, args: string[]) {
  const env: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete env.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env, input: '' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('기본값: 새 프로젝트는 걸음 상한 DEFAULT_MAX_STEPS(250)를 갖는다', () => {
  assert.equal(DEFAULT_MAX_STEPS, 250);
  const w = world();
  try {
    assert.equal(getProject(w.db, w.project.id)!.max_steps, DEFAULT_MAX_STEPS);
  } finally {
    w.cleanup();
  }
});

test('마이그레이션: 칸이 없던 옛 DB의 프로젝트도 기본 걸음 상한을 받는다', () => {
  const w = world();
  const home = w.db.home;
  try {
    // 옛 DB를 흉내 낸다: 걸음 상한 칸의 마이그레이션과 그 뒤의 것(프로젝트 동시 수 칸, 지속 목표 표 · turns.goal · goal_pending, 스킬 기록 표, 들어오는 웹훅 표와 그 바꾼 때 · 길 칸 — 표째 지운다, 예약 운영 칸, 대화의 본 때 칸, 작업 세움 칸)을 되돌려 놓고 다시 연다.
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
    w.db.raw.exec('ALTER TABLE projects DROP COLUMN max_steps');
    w.db.run('DELETE FROM schema_version WHERE v >= ?', v - 9);
    w.db.close();
    const db = openDb(home);
    try {
      assert.equal(db.get<{ v: number }>('SELECT max(v) AS v FROM schema_version')!.v, v, '되돌린 마이그레이션이 다시 걸렸다');
      assert.equal(getProject(db, w.project.id)!.max_steps, DEFAULT_MAX_STEPS);
    } finally {
      db.close();
    }
  } finally {
    w.db.close = () => {};
    w.cleanup();
  }
});

test('설정: 0 ~ 5000만 받는다(0 = 상한 없음). add · set · CLI 모두', () => {
  const w = world();
  try {
    assert.equal(updateProject(w.db, 'demo', { max_steps: 0 }, 'test').max_steps, 0);
    assert.equal(updateProject(w.db, 'demo', { max_steps: 5000 }, 'test').max_steps, 5000);
    assert.throws(() => updateProject(w.db, 'demo', { max_steps: 5001 }, 'test'), /걸음 상한/);
    assert.throws(() => updateProject(w.db, 'demo', { max_steps: -1 }, 'test'), /걸음 상한/);
    assert.throws(() => addProject(w.db, { name: 'other', path: w.repo, max_steps: 9999 }, 'test'), /걸음 상한/);
    const home = w.db.home;
    let r = iris(home, ['project', 'set', 'demo', '--max-steps', '5001']);
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /걸음 상한/);
    r = iris(home, ['project', 'set', 'demo', '--max-steps', '-1']);
    assert.notEqual(r.code, 0, r.out);
    r = iris(home, ['project', 'set', 'demo', '--max-steps', '120']);
    assert.equal(r.code, 0, r.out);
    assert.equal(getProject(w.db, w.project.id)!.max_steps, 120);
    r = iris(home, ['project', 'list']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /걸음 상한/);
    assert.match(r.out, /120/);
    r = iris(home, ['project', 'list', '--json']);
    assert.equal(JSON.parse(r.out)[0].max_steps, 120);
  } finally {
    w.cleanup();
  }
});

test('걸음 상한을 넘은 작업 실행은 끊기고 시도 하나를 쓴 뒤 피드백과 함께 다시 작업 대기열로 간다. 기록에 드러나고 계정은 그대로다', async () => {
  const w = world({ verify: ['true'], max_steps: 5, max_attempts: 3 });
  try {
    const start = lastEventId(w.db);
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ steps: 9, sleep: 5000, write: { 'a.txt': 'x' } }, { steps: 3, write: { 'a.txt': 'ok' } }] }) }, 'test');
    await w.engine.drain();
    const d = taskDetail(w.db, task.id);
    assert.equal(d.status, 'done');
    assert.equal(d.attempt, 1, '시도 하나를 썼다');
    const work = d.runs.filter((r: any) => r.stage === 'work');
    assert.equal(work.length, 2);
    assert.equal(work[0].status, 'failed');
    assert.equal(work[0].failure_class, 'step_limit');
    assert.match(work[0].summary, /걸음 상한\(5\)/);
    assert.ok(work[0].ended_at - work[0].started_at < 4000, '잠들기(5초)를 기다리지 않고 끊었다');
    assert.equal(work[1].status, 'ok');
    // 다시 작업으로 간 상태 전이와, 다음 실행의 지시문에 실린 피드백
    const back = listEvents(w.db, { task_id: task.id, limit: 200 }).find((e: any) => e.type === 'task.status' && /걸음 상한\(5\) 초과 → 다시 작업/.test(e.message));
    assert.ok(back, '사유 "걸음 상한(5) 초과 → 다시 작업"으로 작업 대기열에 돌아갔다');
    const prompt2 = readFileSync(`${work[1].log_path}.prompt.txt`, 'utf8');
    assert.match(prompt2, /걸음 상한 5에 닿아 실행을 끊었다/);
    assert.match(prompt2, /처음부터 다시 하지 말고 남은 일만 마무리하라/);
    assert.match(prompt2, /범위를 줄여/);
    // 사건 기록
    const ev = listEvents(w.db, { task_id: task.id, limit: 200 }).filter((e: any) => e.type === 'run.step_limit');
    assert.equal(ev.length, 1);
    assert.equal(ev[0].data.run_id, work[0].id);
    assert.equal(ev[0].data.max_steps, 5);
    // 계정 문제로 치지 않는다
    assert.equal(listAccounts(w.db)[0].states.length, 0, '계정을 한도 상태로 만들지 않는다');
    assert.deepEqual(listEvents(w.db, { after: start, limit: 1000 }).filter((e: any) => /^account\./.test(e.type)).map((e: any) => e.type), [], '계정 사건(한도 · 넘김 · 시험)이 없다');
    // iris task show의 실행 기록에서 알아볼 수 있다
    const r = iris(w.db.home, ['task', 'show', task.id]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /failed\(step_limit\)/);
    assert.match(r.out, new RegExp(`${work[0].id}: 걸음 상한\\(5\\)`));
  } finally {
    w.cleanup();
  }
});

test('걸음 상한으로 끊겨 시도 상한에 닿으면 attempts_exhausted 확인 요청으로 간다', async () => {
  const w = world({ verify: ['true'], max_steps: 3, max_attempts: 1 });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ steps: 10, write: { 'a.txt': 'x' } }] }) }, 'test');
    await w.engine.drain();
    const t = getTask(w.db, task.id);
    assert.equal(t.status, 'needs_user');
    const [item] = listInbox(w.db);
    assert.equal(item.kind, 'attempts_exhausted');
    assert.match(t.status_reason, /시도 상한\(1\) 도달: 걸음 상한\(3\) 초과/);
    assert.match(item.body, /걸음 상한\(3\) 초과/);
    assert.match(t.feedback, /걸음 상한 3에 닿아 실행을 끊었다/);
  } finally {
    w.cleanup();
  }
});

test('걸음이 상한 이하이면 지금과 같다(끊지 않는다)', async () => {
  const w = world({ verify: ['true'], max_steps: 5 });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ steps: 5, write: { 'a.txt': 'ok' } }] }) }, 'test');
    await w.engine.drain();
    const d = taskDetail(w.db, task.id);
    assert.equal(d.status, 'done');
    assert.equal(d.attempt, 0);
    assert.equal(d.runs.filter((r: any) => r.stage === 'work').length, 1);
    assert.equal(d.runs[0].steps, 5);
    assert.equal(listEvents(w.db, { task_id: task.id, limit: 200 }).filter((e: any) => e.type === 'run.step_limit').length, 0);
  } finally {
    w.cleanup();
  }
});

test('max_steps = 0이면 걸음이 많아도 끊지 않는다', async () => {
  const w = world({ verify: ['true'], max_steps: 0 });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ steps: 300, write: { 'a.txt': 'ok' } }] }) }, 'test');
    await w.engine.drain();
    const d = taskDetail(w.db, task.id);
    assert.equal(d.status, 'done');
    assert.equal(d.attempt, 0);
    assert.equal(d.runs[0].steps, 300);
  } finally {
    w.cleanup();
  }
});

test('리뷰 실행은 걸음이 많아도 끊지 않는다', async () => {
  const w = world({ verify: ['true'], max_steps: 5 });
  try {
    const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
    updateProject(w.db, 'demo', { reviewer_profile: reviewer.id }, 'test');
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ steps: 2, write: { 'a.txt': 'ok' } }], review: [{ steps: 50, verdict: 'pass' }] }) }, 'test');
    await w.engine.drain();
    const d = taskDetail(w.db, task.id);
    assert.equal(d.status, 'done');
    const review = d.runs.filter((r: any) => r.stage === 'review');
    assert.equal(review.length, 1);
    assert.equal(review[0].status, 'ok');
    assert.equal(review[0].steps, 50);
    assert.equal(d.attempt, 0);
  } finally {
    w.cleanup();
  }
});

/** 끊긴 뒤에도 알림을 더 보내고(늦은 알림), 결과로 한도 실패를 내는 실행기 — 경합 · 분류 섞임 시험용. */
function lateRunner(seen: { aborted: boolean; late: number }): Runner {
  return {
    async run(req: RunRequest): Promise<RunResult> {
      req.onSpawn?.(process.pid);
      for (let i = 0; i < 100 && !req.signal.aborted; i++) {
        req.onProgress?.({ activity: `도구 ${i + 1}`, step: true, reply: true });
        await sleep(2);
      }
      seen.aborted = req.signal.aborted;
      // 끊긴 뒤 같은 흐름에서 조금 더, 그리고 실행이 끝난 뒤에 늦게 알림이 온다.
      for (let i = 0; i < 5; i++) req.onProgress?.({ activity: '늦은 도구', step: true });
      setTimeout(() => {
        for (let i = 0; i < 20; i++) req.onProgress?.({ activity: '아주 늦은 도구', step: true });
        seen.late++;
      }, 80);
      return { ok: false, exitCode: 1, finalText: '', failureClass: 'rate_limit', failureDetail: '429 usage limit reached (가짜)', releaseAt: Date.now() + 3_600_000 };
    },
  };
}

test('경합: 끊긴 뒤 늦게 온 진행 알림 · 결과가 상태를 다시 바꾸지 않고, 한도 실패로 섞이지 않는다', async () => {
  const w = world({ verify: ['true'], max_steps: 4, max_attempts: 1 });
  const seen = { aborted: false, late: 0 };
  const engine = new Engine(w.db, { tickMs: 10, runners: { fake: lateRunner(seen) } });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: 'x' }, 'test');
    await engine.drain();
    assert.ok(seen.aborted, '실행기는 신호로 끊겼다');
    const t = getTask(w.db, task.id);
    assert.equal(t.status, 'needs_user');
    const run1 = taskDetail(w.db, task.id).runs[0];
    assert.equal(run1.failure_class, 'step_limit', '실행기가 한도 실패를 냈어도 걸음 상한으로 친다');
    const stepsAtFinish = run1.steps;
    await sleep(250);
    assert.equal(seen.late, 1, '늦은 알림이 실제로 왔다');
    const after = taskDetail(w.db, task.id);
    assert.equal(after.status, 'needs_user', '상태가 다시 바뀌지 않았다');
    assert.equal(after.attempt, 1);
    assert.equal(after.runs.length, 1);
    assert.equal(after.runs[0].steps, stepsAtFinish, '끝난 실행의 걸음 수를 늦은 알림이 고치지 않는다');
    assert.equal(after.runs[0].status, 'failed');
    assert.equal(listInbox(w.db).length, 1);
    assert.equal(listEvents(w.db, { task_id: task.id, limit: 200 }).filter((e: any) => e.type === 'run.step_limit').length, 1);
    assert.equal(listAccounts(w.db)[0].states.length, 0, '계정을 한도 상태로 만들지 않는다');
  } finally {
    await engine.stop();
    w.cleanup();
  }
});



test('겹침: 걸음 상한으로 끊는 사이 사용자가 작업을 취소하면 취소를 따른다(시도를 쓰지 않고 상한 사건도 없다)', async () => {
  const w = world({ verify: ['true'], max_steps: 2, max_attempts: 3 });
  let taskId = '';
  const runner: Runner = {
    async run(req: RunRequest): Promise<RunResult> {
      for (let i = 0; i < 10 && !req.signal.aborted; i++) req.onProgress?.({ activity: `도구 ${i + 1}`, step: true, reply: true });
      // 상한으로 끊기는 중에 사용자가 취소한다. 엔진 틱이 바깥 신호를 끊을 때까지 프로세스가 늦게 죽는 것처럼 기다린다.
      cancelTask(w.db, taskId, '시험 취소', 'user:test', { confirmed: true }); // 실행 중 — 확인을 받은 취소
      await sleep(150);
      return { ok: false, exitCode: null, finalText: '', failureClass: 'cancelled', failureDetail: '취소됨' };
    },
  };
  const engine = new Engine(w.db, { tickMs: 10, runners: { fake: runner } });
  try {
    taskId = createTask(w.db, { project: 'demo', title: 't', body: 'x' }, 'test').task.id;
    await engine.drain();
    const d = taskDetail(w.db, taskId);
    assert.equal(d.status, 'cancelled');
    assert.equal(d.attempt, 0, '시도를 쓰지 않았다');
    assert.equal(d.runs[0].status, 'cancelled');
    assert.notEqual(d.runs[0].failure_class, 'step_limit');
    assert.equal(listEvents(w.db, { task_id: taskId, limit: 200 }).filter((e: any) => e.type === 'run.step_limit').length, 0);
  } finally {
    await engine.stop();
    w.cleanup();
  }
});

test('native 작업자: 상한을 넘긴 도구 호출(파일 쓰기)과 그 뒤 호출은 실행되지 않는다', async () => {
  const w = world({ verify: ['true'], max_steps: 2, max_attempts: 1 });
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 'test');
  const p = addProfile(w.db, { name: 'nat', runner: 'native', account: account.id, model: 'fake-1' }, 'test');
  // 한 응답에 쓰기 넷: 1 · 2번째는 상한 안, 3번째가 상한을 넘기고, 4번째는 그 뒤.
  setFakeScript(account.id, [
    { tools: [1, 2, 3, 4].map((n) => ({ name: 'write_file', input: { path: `f${n}.txt`, content: `${n}\n` } })) },
    { text: '끝냈습니다.' },
  ]);
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: '쓰기', profile: p.id }, 'test');
    await w.engine.drain(30_000);
    const t = getTask(w.db, task.id);
    assert.equal(t.status, 'needs_user');
    const d = taskDetail(w.db, task.id);
    assert.equal(d.runs[0].failure_class, 'step_limit');
    const wt = d.worktree ?? t.worktree;
    assert.ok(wt && existsSync(wt), '작업 폴더가 남아 있다');
    assert.ok(existsSync(join(wt, 'f1.txt')) && existsSync(join(wt, 'f2.txt')), '상한 안의 호출은 실행됐다');
    assert.equal(existsSync(join(wt, 'f3.txt')), false, '상한을 넘긴 호출은 실행되지 않았다');
    assert.equal(existsSync(join(wt, 'f4.txt')), false, '그 뒤 호출도 실행되지 않았다');
  } finally {
    await w.engine.stop();
    w.cleanup();
  }
});
