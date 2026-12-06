// 실행 중인 작업을 취소할 때 확인(개선 후보 15): CLI는 --yes, HTTP는 본문 confirm: true가 있어야 실행 중인 작업을 취소한다.
// 실행 중이 아닌 작업(대기열 · 예정 · 확인 필요)과 엔진 안의 취소(확인함 "작업 취소" 선택지, 앞 작업 취소 뒤의 확인 요청)는 지금처럼 묻지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, fake, type World } from './helpers.ts';
import type { Db, Row } from '../src/core/db.ts';
import { addInbox, askUser, cancelTask, createTask, getTask, listInbox, noteRunProgress, resolveInbox, startRun, transition } from '../src/core/tasks.ts';
import { AGENT_ENV_MARKERS } from '../src/core/decisions.ts';
import { createApp } from '../src/server/server.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');

function cli(w: World, args: string[], env: Record<string, string | undefined> = {}) {
  const e: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1', IRIS_ACTOR: undefined, IRIS_TEST_AGENT_ENV: undefined };
  for (const k of AGENT_ENV_MARKERS) e[k] = undefined;
  Object.assign(e, env);
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  return spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', w.db.home], { encoding: 'utf8', env: e as NodeJS.ProcessEnv });
}

async function withApp(db: Db) {
  const app = createApp(db, { port: 0, webDir: join(db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { origin: base, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any };
  };
  return { call, close: () => app.close() };
}

/** 실행 중인 작업 하나: 작업 단계의 실행이 7분 전에 시작해 도구를 12번 불렀다. */
function running(w: World, title = '도는 작업'): { task: string; run: string } {
  const task = createTask(w.db, { project: 'demo', title, body: '본문' }, 'test').task.id;
  transition(w.db, task, { status: 'running', stage: 'work', reason: '시험: 실행 중', actor: 'engine' });
  const run = startRun(w.db, { task_id: task, stage: 'work', attempt: 1, profile_id: w.worker.id });
  w.db.run('UPDATE runs SET started_at = ? WHERE id = ?', Date.now() - 7 * 60_000, run);
  noteRunProgress(w.db, run, { activity: '파일 읽는 중', activity_at: Date.now(), steps: 12 });
  return { task, run };
}
const runRow = (w: World, id: string): Row => w.db.get('SELECT * FROM runs WHERE id = ?', id)!;

test('CLI: 실행 중인 작업을 --yes 없이 취소하면 거절 — 무엇이 도는지 보이고 작업 · 실행 기록은 그대로, --yes면 취소', () => {
  const w = world();
  try {
    const { task, run } = running(w);
    const before = getTask(w.db, task);
    const r = cli(w, ['task', 'cancel', task]);
    assert.notEqual(r.status, 0, '0이 아닌 종료 코드');
    const msg = r.stdout + r.stderr;
    assert.match(msg, /--yes/);
    assert.match(msg, /작업 단계/);
    assert.match(msg, /7분/);
    assert.match(msg, /12번/);
    assert.match(msg, /worker/);
    const after = getTask(w.db, task);
    assert.equal(after.status, 'running');
    assert.equal(after.status_reason, before.status_reason);
    assert.equal(runRow(w, run).status, 'running');
    assert.equal(runRow(w, run).ended_at, null);

    // --json이면 같은 형식의 오류(needs_confirm)
    const j = cli(w, ['task', 'cancel', task, '--json']);
    assert.notEqual(j.status, 0);
    const err = JSON.parse(j.stdout).error;
    assert.equal(err.code, 'needs_confirm');
    assert.match(err.message, /--yes/);
    assert.equal(getTask(w.db, task).status, 'running');

    const y = cli(w, ['task', 'cancel', task, '--yes', '--reason', '그만']);
    assert.equal(y.status, 0, y.stderr);
    assert.equal(getTask(w.db, task).status, 'cancelled');
    assert.equal(getTask(w.db, task).status_reason, '그만');
  } finally {
    w.cleanup();
  }
});

test('CLI: 대기열 · 예정 · 확인 필요 작업은 --yes 없이 취소된다(묻지 않는다)', () => {
  const w = world();
  try {
    const queued = createTask(w.db, { project: 'demo', title: '대기 작업', body: '본문' }, 'test').task.id;
    const planned = createTask(w.db, { project: 'demo', title: '예정 작업', planned: true }, 'test').task.id;
    const waiting = createTask(w.db, { project: 'demo', title: '확인 필요 작업', body: '본문' }, 'test').task;
    askUser(w.db, getTask(w.db, waiting.id), { kind: 'review_limit', title: '시험', body: '', reason: '시험', options: [{ id: 'approve', label: '승인', effect: '설명.' }] });
    assert.equal(getTask(w.db, planned).status, 'planned');
    assert.equal(getTask(w.db, waiting.id).status, 'needs_user');
    for (const id of [queued, planned, waiting.id]) {
      const r = cli(w, ['task', 'cancel', id]);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(getTask(w.db, id).status, 'cancelled', id);
    }
  } finally {
    w.cleanup();
  }
});

test('코어: cancelTask는 실행 중이면 confirmed 없이 거절(needs_confirm, 409), confirmed면 취소', () => {
  const w = world();
  try {
    const { task, run } = running(w);
    assert.throws(() => cancelTask(w.db, task, '', 'user:test'), (e: any) => e.code === 'needs_confirm' && e.status === 409);
    assert.equal(getTask(w.db, task).status, 'running');
    assert.equal(runRow(w, run).status, 'running');
    cancelTask(w.db, task, '', 'user:test', { confirmed: true });
    assert.equal(getTask(w.db, task).status, 'cancelled');
  } finally {
    w.cleanup();
  }
});

test('API: confirm 없이 실행 중인 작업 취소는 409(needs_confirm), confirm: true면 취소 · 대기열 작업은 confirm 없이 취소', async () => {
  const w = world();
  const a = await withApp(w.db);
  try {
    const { task, run } = running(w);
    let r = await a.call('POST', `/api/tasks/${task}/cancel`, { reason: '그만' });
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'needs_confirm');
    assert.equal(getTask(w.db, task).status, 'running');
    assert.equal(runRow(w, run).status, 'running');
    r = await a.call('POST', `/api/tasks/${task}/cancel`, { reason: '그만', confirm: 'yes' });
    assert.equal(r.status, 409, 'true만 확인으로 본다');
    r = await a.call('POST', `/api/tasks/${task}/cancel`, { reason: '그만', confirm: true });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.status, 'cancelled');

    const queued = createTask(w.db, { project: 'demo', title: '대기 작업', body: '본문' }, 'test').task.id;
    r = await a.call('POST', `/api/tasks/${queued}/cancel`, {});
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(getTask(w.db, queued).status, 'cancelled');
  } finally {
    await a.close();
    w.cleanup();
  }
});

test('확인함의 "작업 취소" 선택지와 앞 작업 취소 뒤의 "이 작업도 취소"는 지금처럼 확인 없이 취소한다', async () => {
  const w = world();
  try {
    // 확인 필요 작업의 "작업 취소" 선택지
    const t = createTask(w.db, { project: 'demo', title: '확인 필요 작업', body: '본문' }, 'test').task;
    askUser(w.db, getTask(w.db, t.id), { kind: 'review_limit', title: '시험', body: '', reason: '시험', options: [{ id: 'retry', label: '다시', effect: '설명.' }, { id: 'cancel', label: '작업 취소', effect: '설명.' }] });
    const item = listInbox(w.db).find((i) => i.task_id === t.id)!;
    resolveInbox(w.db, item.id, 'cancel', undefined, 'user:test');
    assert.equal(getTask(w.db, t.id).status, 'cancelled');

    // 앞 작업 A를 취소 → 기다리던 B는 확인함에 묻고, "이 작업도 취소"로 취소된다.
    const A = createTask(w.db, { project: 'demo', title: 'A', body: fake({ work: [{ write: { 'a.txt': '1' } }] }) }, 'test').task;
    const B = createTask(w.db, { project: 'demo', title: 'B', body: fake({ work: [{ write: { 'b.txt': '1' } }] }), after: A.id, no_split: true }, 'test').task;
    cancelTask(w.db, A.id, '필요 없어짐', 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, B.id).status, 'needs_user');
    const ib = listInbox(w.db).find((i) => i.kind === 'after_cancelled' && i.task_id === B.id)!;
    assert.ok(ib);
    resolveInbox(w.db, ib.id, 'cancel', undefined, 'user:test');
    assert.equal(getTask(w.db, B.id).status, 'cancelled');
  } finally {
    w.cleanup();
  }
});

test('사용자 몫 확인 요청이 걸린 실행 중인 작업은 --yes를 줘도 에이전트 이름표로 취소하지 못한다(user_owned 그대로)', () => {
  const w = world();
  try {
    const { task } = running(w);
    const inbox = addInbox(w.db, { kind: 'protected_paths', title: '보호 경로', body: '', task_id: task, options: [{ id: 'ok', label: '확인', effect: '설명.' }] }, 'test')!;
    const r = cli(w, ['task', 'cancel', task, '--yes', '--json'], { IRIS_TEST_AGENT_ENV: '1', CLAUDECODE: '1' });
    assert.notEqual(r.status, 0);
    assert.equal(JSON.parse(r.stdout).error.code, 'user_owned');
    assert.equal(getTask(w.db, task).status, 'running');
    assert.equal(w.db.get('SELECT status FROM inbox WHERE id = ?', inbox)!.status, 'pending');
    assert.throws(() => cancelTask(w.db, task, '', 'ext-agent:cli', { confirmed: true }), (e: any) => e.code === 'user_owned');
  } finally {
    w.cleanup();
  }
});

test('상태 확인과 취소는 한 트랜잭션이다 — 잠금을 얻기 직전에 엔진이 실행 중으로 바꿨으면 확인 없는 취소는 거절된다', () => {
  const w = world();
  try {
    const task = createTask(w.db, { project: 'demo', title: '곧 시작할 작업', body: '본문' }, 'test').task.id;
    assert.equal(getTask(w.db, task).status, 'queued');
    // 취소가 쓰기 잠금을 얻기 직전에 다른 쓰기(엔진)가 작업을 실행 중으로 바꾼 상황을 만든다:
    // 트랜잭션을 여는 순간 먼저 상태를 바꿔 넣는다. 상태를 트랜잭션 밖에서 읽는 구현이면 "대기열"로 보고 취소해 버린다.
    const tx = w.db.tx.bind(w.db);
    let flipped = false;
    (w.db as any).tx = (fn: () => unknown) => {
      if (!flipped) {
        flipped = true;
        w.db.run("UPDATE tasks SET status = 'running' WHERE id = ?", task);
      }
      return tx(fn);
    };
    assert.throws(() => cancelTask(w.db, task, '', 'user:cli'), (e: any) => e.code === 'needs_confirm');
    (w.db as any).tx = tx;
    assert.equal(getTask(w.db, task).status, 'running', '취소되지 않았다');
    cancelTask(w.db, task, '', 'user:cli', { confirmed: true });
    assert.equal(getTask(w.db, task).status, 'cancelled');
  } finally {
    w.cleanup();
  }
});
