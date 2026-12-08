// 돌고 있지 않은 작업의 작업자 · 모델 바꾸기 CLI · API(작업 t_pcrt3491을 나눈 3/4). 임시 홈에서만 돈다. 서버는 빈 포트(0)에 띄우고 끝나면 끈다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, fake, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createTask, transition, getTask } from '../src/core/tasks.ts';
import { pauseTask } from '../src/core/task-pause.ts';
import { createApp } from '../src/server/server.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function cli(home: string, args: string[], env: Record<string, string> = {}) {
  const base: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete base.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env: { ...base, ...env } });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}
const task = (w: World, title: string, extra: Row = {}) => createTask(w.db, { project: 'demo', title, body: fake({ work: [{ write: { [`${title}.txt`]: '1' } }] }), ...extra }, 'test').task;
function other(w: World, name = 'other'): Row {
  const { account } = addAccount(w.db, { name: `acc-${name}`, runner: 'fake' }, 'test');
  return addProfile(w.db, { name, runner: 'fake', account: account.id }, 'test');
}

test('iris task edit --profile: 도는 작업은 "먼저 세우세요", 다른 칸과 섞으면 거절, 세운 작업은 바꾸고 전 · 뒤가 보기에 남는다', () => {
  const w = world();
  try {
    const p2 = other(w);
    const t = task(w, 'r');
    transition(w.db, t.id, { status: 'running', reason: '시험', actor: 'test' });
    const run = cli(w.db.home, ['task', 'edit', t.id, '--profile', 'other']);
    assert.equal(run.code, 1);
    assert.match(run.out, new RegExp(`먼저 세우세요: iris task pause ${t.id}`));

    pauseTask(w.db, t.id, { actor: 'user:cli', reason: '한도' });
    const mix = cli(w.db.home, ['task', 'edit', t.id, '--profile', 'other', '--title', '새 제목']);
    assert.equal(mix.code, 1);
    assert.match(mix.out, /작업자 바꾸기\(--profile · --model\)는 다른 칸과 함께 주지 않습니다/);
    assert.equal(getTask(w.db, t.id).profile_id, w.worker.id, '섞으면 아무것도 바꾸지 않는다');

    const no = cli(w.db.home, ['task', 'edit', t.id, '--profile', 'nope']);
    assert.equal(no.code, 1);
    assert.match(no.out, /nope/);

    const ok = cli(w.db.home, ['task', 'edit', t.id, '--profile', 'other', '--as', 'agent']);
    assert.equal(ok.code, 0, ok.out);
    assert.match(ok.out, /작업자를 바꿨습니다/);
    assert.match(ok.out, /worker → other/);
    assert.match(ok.out, /다음 실행부터/);
    assert.match(ok.out, /세워 둔 작업/, '세운 작업이면 이어 가기를 알린다');
    assert.equal(getTask(w.db, t.id).profile_id, p2.id);
    assert.equal(w.db.get("SELECT actor FROM events WHERE task_id = ? AND type = 'task.reassigned'", t.id)!.actor, 'ext-agent:cli');

    const same = cli(w.db.home, ['task', 'edit', t.id, '--profile', 'other']);
    assert.equal(same.code, 0, same.out);
    assert.match(same.out, /바뀐 것이 없습니다/);

    // 모델을 고르지 않는 실행기(fake)에는 모델을 줄 수 없다 — 기존 검사의 문구가 그대로 나온다. none은 된다.
    const bad = cli(w.db.home, ['task', 'edit', t.id, '--model', 'm-x']);
    assert.equal(bad.code, 1);
    assert.match(bad.out, /fake 실행기는 모델을 고르지 않습니다/);
    assert.equal(cli(w.db.home, ['task', 'edit', t.id, '--model', 'none']).code, 0);

    const show = cli(w.db.home, ['task', 'show', t.id]);
    assert.match(show.out, /── 작업자 바꾸기/);
    assert.match(show.out, /worker → other/);
    assert.match(show.out, /에이전트/);
    const sj = JSON.parse(cli(w.db.home, ['task', 'show', t.id, '--json']).stdout);
    assert.equal(sj.reassigns.length, 1);
    assert.equal(sj.reassigns[0].from.profile_name, 'worker');
    assert.equal(sj.reassigns[0].to.profile_name, 'other');
    assert.equal(sj.reassigns[0].actor_label, '에이전트');

    // 기존 task edit(예정 작업의 제목 등)은 그대로.
    const pl = createTask(w.db, { project: 'demo', title: '예정', planned: true }, 'test').task;
    const ed = cli(w.db.home, ['task', 'edit', pl.id, '--title', '예정 2']);
    assert.equal(ed.code, 0, ed.out);
    assert.equal(getTask(w.db, pl.id).title, '예정 2');
    const help = cli(w.db.home, ['help']);
    assert.match(help.out, /iris task edit <id> --profile <프로필> \[--model <모델>\|none\]/);
  } finally { w.cleanup(); }
});

test('API: POST /api/tasks/:id/reassign — 처리자 user:web, 응답에 전 · 뒤, 도는 작업 · 없는 프로필은 거절', async () => {
  const w = world();
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  const call = async (method: string, path: string, body?: Row) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: (await r.json()) as any };
  };
  try {
    const p2 = other(w);
    const t = task(w, 'a');
    transition(w.db, t.id, { status: 'running', reason: '시험', actor: 'test' });
    const run = await call('POST', `/api/tasks/${t.id}/reassign`, { profile: 'other' });
    assert.equal(run.status, 409);
    assert.match(JSON.stringify(run.json), /먼저 세우세요/);

    await call('POST', `/api/tasks/${t.id}/pause`, {});
    const bad = await call('POST', `/api/tasks/${t.id}/reassign`, { profile: 'nope' });
    assert.ok(bad.status >= 400 && bad.status < 500, String(bad.status));
    const ok = await call('POST', `/api/tasks/${t.id}/reassign`, { profile: p2.id, model: null });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.changed, true);
    assert.equal(ok.json.task.profile_id, p2.id);
    assert.equal(ok.json.task.reassigns.at(-1).to.profile_name, 'other');
    assert.equal(ok.json.task.reassigns.at(-1).actor, 'user:web');
    assert.ok(ok.json.task.pause_info, '세운 채로 남는다');
    const empty = await call('POST', `/api/tasks/${t.id}/reassign`, {});
    assert.equal(empty.status, 400);
  } finally {
    await app.close();
    w.cleanup();
  }
});
