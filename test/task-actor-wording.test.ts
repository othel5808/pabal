// 보통 작업의 사유 글(만들 때 · 다시 실행)과 CLI 처리자(task add · task after):
// 알려진 처리자(사용자 경로 · 에이전트)는 "사용자(CLI)가 올림"처럼 읽히는 글로, 그 밖의 처리자는 원문 그대로.
// 에이전트 셸에서 돌린 일반 task add · task after는 ext-agent:cli로 남는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, type World } from './helpers.ts';
import { AGENT_ENV_MARKERS } from '../src/core/decisions.ts';
import { createTask, getTask, cancelTask, retryTask } from '../src/core/tasks.ts';
import type { Row } from '../src/core/db.ts';

test('createTask(보통): 알려진 처리자는 "<이름표>가 올림", 모르는 처리자는 "생성됨 (<원문>)"', () => {
  const w = world();
  try {
    const reason = (title: string, actor: string) => createTask(w.db, { project: 'demo', title, body: 'b' }, actor).task.status_reason;
    assert.equal(reason('cli', 'user:cli'), '사용자(CLI)가 올림');
    assert.equal(reason('web', 'user:web'), '사용자(웹)가 올림');
    assert.equal(reason('agent', 'ext-agent:cli'), '에이전트가 올림');
    assert.equal(reason('test', 'test'), '생성됨 (test)');
  } finally {
    w.cleanup();
  }
});

test('retryTask: 알려진 처리자는 "<이름표>가 다시 실행[: 메모]", 모르는 처리자는 "다시 실행 (<원문>)"', () => {
  const w = world();
  try {
    const retried = (title: string, note: string | undefined, actor: string) => {
      const t = createTask(w.db, { project: 'demo', title, body: 'b' }, 'test').task;
      cancelTask(w.db, t.id, '멈춤', 'test');
      retryTask(w.db, t.id, note, actor);
      return getTask(w.db, t.id).status_reason;
    };
    assert.equal(retried('a', '한 번 더', 'user:cli'), '사용자(CLI)가 다시 실행: 한 번 더');
    assert.equal(retried('b', undefined, 'ext-agent:cli'), '에이전트가 다시 실행');
    assert.equal(retried('c', undefined, 'test'), '다시 실행 (test)');
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── CLI ─────────────────────────

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
const AGENT_SHELL = { IRIS_TEST_AGENT_ENV: '1', CLAUDECODE: '1' };

/** test/planned-task.test.ts의 cli()와 같다: 작업자 셸의 표시를 물려받지 않게 지운 뒤 env를 얹는다. */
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

test('CLI task add(보통): 에이전트 셸이면 ext-agent:cli · "에이전트가 올림", 아니면 user:cli · "사용자(CLI)가 올림", --as user · --on-behalf', () => {
  const w = world();
  try {
    ok(cli(w, ['task', 'add', '--project', 'demo', '에이전트 작업', '--body', 'b'], AGENT_SHELL));
    const a = taskByTitle(w, '에이전트 작업');
    assert.equal(a.created_by, 'ext-agent:cli');
    assert.match(listLine(w, a.id), /에이전트가 올림/);

    ok(cli(w, ['task', 'add', '--project', 'demo', '사용자 작업', '--body', 'b']));
    const u = taskByTitle(w, '사용자 작업');
    assert.equal(u.created_by, 'user:cli');
    assert.match(listLine(w, u.id), /사용자\(CLI\)가 올림/);

    ok(cli(w, ['task', 'add', '--project', 'demo', '사람이 직접', '--body', 'b', '--as', 'user'], AGENT_SHELL));
    assert.equal(taskByTitle(w, '사람이 직접').created_by, 'user:cli');

    const r = cli(w, ['task', 'add', '--project', 'demo', '옮긴 말', '--body', 'b', '--on-behalf', 'x'], AGENT_SHELL);
    assert.notEqual(r.status, 0);
    assert.equal(w.db.get('SELECT id FROM tasks WHERE title = ?', '옮긴 말'), undefined);
  } finally {
    w.cleanup();
  }
});

test('CLI task after: 에이전트 셸이면 task.after 이벤트의 처리자가 ext-agent:cli', () => {
  const w = world();
  try {
    const first = createTask(w.db, { project: 'demo', title: '앞', body: 'b' }, 'test').task;
    const next = createTask(w.db, { project: 'demo', title: '뒤', body: 'b' }, 'test').task;
    ok(cli(w, ['task', 'after', next.id, first.id], AGENT_SHELL));
    const ev = w.db.get("SELECT actor FROM events WHERE type = 'task.after' AND task_id = ? ORDER BY id DESC LIMIT 1", next.id);
    assert.equal(ev?.actor, 'ext-agent:cli');
  } finally {
    w.cleanup();
  }
});
