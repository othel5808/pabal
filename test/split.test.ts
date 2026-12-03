// 나누기(project.split=auto): 새 change 작업에 then_briefs(docs/tasks/split/<작업 id>-*.md)를 자동으로 걸고, 첫 실행 지시문에 "크기 가늠" 절을 싣는다.
// 작업자가 지시서를 쓰면 반영 뒤 차례로 이어 올리고, 쓰지 않으면("바로 함") 확인함에 묻지 않고 끝낸다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createApp } from '../src/server/server.ts';
import { world, tmp, type World } from './helpers.ts';
import { createTask, getTask, taskDetail, listInbox, listTasks, resolveInbox } from '../src/core/tasks.ts';
import { updateProject, addProject, addProfile, getProject } from '../src/core/config.ts';
import { listEvents } from '../src/core/events.ts';
import type { Row } from '../src/core/db.ts';

function fk(script: Row): string {
  return `<fake>${JSON.stringify(script).replace(/<\//g, '<\\/')}</fake>`;
}

const workRuns = (w: World, taskId: string) => w.db.all("SELECT * FROM runs WHERE task_id = ? AND stage = 'work' ORDER BY rowid", taskId);
function promptOf(w: World, taskId: string, n = 1): string {
  return readFileSync(`${workRuns(w, taskId)[n - 1]!.log_path}.prompt.txt`, 'utf8');
}
const SECTION = /## 먼저 크기를 가늠한다/;

/** 만든 뒤에야 아는 작업 id로 가짜 작업자 대본을 넣는다(지시서 이름에 id가 들어가므로). */
function setScript(w: World, taskId: string, script: Row): void {
  w.db.run('UPDATE tasks SET body = ? WHERE id = ?', `큰 요청 ${fk(script)}`, taskId);
}

test('split auto: 새 change 작업에 그 작업 id의 글롭이 자동으로 걸린다. off · --no-split · --brief · report · 이어 올려진 작업 · 사람이 준 --then-briefs에는 걸지 않는다', () => {
  const w = world({ verify: ['true'] });
  try {
    const off = createTask(w.db, { project: 'demo', title: 'off일 때' }, 'test').task;
    assert.equal(off.then_briefs, null, '기본(off)에는 걸리지 않는다');
    updateProject(w.db, 'demo', { split: 'auto' }, 'test');
    const a = createTask(w.db, { project: 'demo', title: '큰 요청', model: 'm-1' }, 'test').task;
    assert.deepEqual(a.then_briefs, { glob: `docs/tasks/split/${a.id}-*.md`, project_id: null, model: 'm-1', max: 8, auto: true });
    assert.equal(a.chain_state, 'pending');
    assert.equal(createTask(w.db, { project: 'demo', title: '안 나눔', no_split: true }, 'test').task.then_briefs, null);
    assert.equal(createTask(w.db, { project: 'demo', title: '보고', kind: 'report' }, 'test').task.then_briefs, null);
    assert.equal(createTask(w.db, { project: 'demo', brief: 'docs/x.md' }, 'test').task.then_briefs, null);
    assert.equal(createTask(w.db, { project: 'demo', title: '이어 올려진 것', chain_parent: a.id, chain_seq: 1 } as any, 'test').task.then_briefs, null);
    const manual = createTask(w.db, { project: 'demo', title: '사람이 건 것', then_briefs: 'docs/plan/*.md', then_max: 3 }, 'test').task;
    assert.deepEqual(manual.then_briefs, { glob: 'docs/plan/*.md', project_id: null, model: null, max: 3 });
    // 아직 나뉘었는지 모르므로 목록 · 상세에 묶음 표시가 없다.
    assert.equal(taskDetail(w.db, a.id).chain_info, null);
  } finally {
    w.cleanup();
  }
});

test('split auto: 작업자가 지시서 둘을 쓰고 끝남 → 반영 뒤 둘이 차례로 올라가고, 올라간 작업에는 크기 가늠 절 · 자동 then_briefs가 없다. task.split 이벤트에 제목 둘', async () => {
  const w = world({ verify: ['true'] });
  try {
    updateProject(w.db, 'demo', { split: 'auto' }, 'test');
    const t = createTask(w.db, { project: 'demo', title: '큰 요청' }, 'test').task;
    const brief = (name: string) => `# 단계 ${name}\n${fk({ work: [{ write: { [`out/${name}.txt`]: name } }] })}\n`;
    setScript(w, t.id, { work: [{ write: { [`docs/tasks/split/${t.id}-02-b.md`]: brief('b'), [`docs/tasks/split/${t.id}-01-a.md`]: brief('a'), 'docs/tasks/split/t_other-01-x.md': brief('x') } }] });
    await w.engine.drain();
    const p = promptOf(w, t.id);
    assert.match(p, SECTION);
    assert.ok(p.includes(`docs/tasks/split/${t.id}-NN-<짧은 이름>.md`), '실제 작업 id가 채워진다');
    assert.ok(p.indexOf('큰 요청') < p.search(SECTION) && p.search(SECTION) < p.indexOf('## 작업 규칙'), '요청 바로 뒤');
    const d = taskDetail(w.db, t.id);
    assert.deepEqual(d.chain.map((x: Row) => x.title), ['단계 a', '단계 b'], '다른 작업의 지시서는 올리지 않는다');
    assert.ok(d.chain.every((x: Row) => x.status === 'done'));
    const [c1, c2] = d.chain;
    assert.deepEqual(taskDetail(w.db, c2.id).after.map((x: Row) => x.id), [c1.id], '둘째는 첫째 뒤');
    assert.ok(workRuns(w, c2.id)[0].started_at >= getTask(w.db, c1.id).finished_at);
    for (const c of d.chain) {
      assert.equal(getTask(w.db, c.id).then_briefs, null, '나눈 것을 다시 나누지 않는다');
      assert.doesNotMatch(promptOf(w, c.id), SECTION);
    }
    const ev = listEvents(w.db, { task_id: t.id }).find((e) => e.type === 'task.split');
    assert.ok(ev, 'task.split 이벤트');
    const data = typeof ev!.data === 'string' ? JSON.parse(ev!.data) : ev!.data;
    assert.deepEqual(data.titles, ['단계 a', '단계 b']);
    assert.match(ev!.message, /나눔: 2단계 — 단계 a → 단계 b/);
    assert.equal(d.chain_info.split, true);
    assert.equal(d.chain_info.total, 2);
    const row = listTasks(w.db, {}).find((x) => x.id === t.id)!;
    assert.equal(row.chain_info.split, true);
    assert.equal(listInbox(w.db).length, 0);
  } finally {
    w.cleanup();
  }
});

test('split auto: 작업자가 지시서 없이 코드만 고치고 끝남("바로 함") → 반영되고 확인함에 아무것도 없다. 묶음 표시 없음 · +로 기다리던 작업은 바로 시작', async () => {
  const w = world({ verify: ['true'] });
  try {
    updateProject(w.db, 'demo', { split: 'auto' }, 'test');
    const t = createTask(w.db, { project: 'demo', title: '작은 요청' }, 'test').task;
    setScript(w, t.id, { work: [{ write: { 'a.txt': '1' } }] });
    const next = createTask(w.db, { project: 'demo', title: '뒤', body: fk({ work: [{ write: { 'b.txt': '1' } }] }), after: `${t.id}+`, no_split: true }, 'test').task;
    await w.engine.drain();
    assert.equal(getTask(w.db, t.id).status, 'done');
    assert.equal(getTask(w.db, next.id).status, 'done');
    assert.equal(listInbox(w.db).length, 0);
    assert.equal(getTask(w.db, t.id).chain_state, 'direct');
    assert.equal(taskDetail(w.db, t.id).chain_info, null);
    assert.ok(!listEvents(w.db, { task_id: t.id }).some((e) => e.type === 'task.split'));
  } finally {
    w.cleanup();
  }
});

test('split auto: 재작업(2회차 이후) 지시문에는 크기 가늠 절이 없다', async () => {
  const w = world({ verify: ['test ! -f a.txt || grep -q ok a.txt'] });
  try {
    updateProject(w.db, 'demo', { split: 'auto' }, 'test');
    const t = createTask(w.db, { project: 'demo', title: '작은 요청' }, 'test').task;
    setScript(w, t.id, { work: [{ write: { 'a.txt': 'bad\n' } }, { write: { 'a.txt': 'ok\n' } }] });
    await w.engine.drain();
    assert.equal(getTask(w.db, t.id).status, 'done');
    assert.equal(workRuns(w, t.id).length, 2);
    assert.match(promptOf(w, t.id, 1), SECTION);
    assert.doesNotMatch(promptOf(w, t.id, 2), SECTION);
  } finally {
    w.cleanup();
  }
});

test('split auto: 첫 작업 실행이 끝나지 못하고(한도) 다시 돌면, 그 재시도 지시문에는 크기 가늠 절이 없다', async () => {
  const w = world({ verify: ['true'] });
  try {
    updateProject(w.db, 'demo', { split: 'auto' }, 'test');
    const t = createTask(w.db, { project: 'demo', title: '작은 요청' }, 'test').task;
    setScript(w, t.id, { work: [{ exit: 'rate_limit', reset: 60_000 }, { write: { 'a.txt': '1' } }] });
    await w.engine.drain();
    assert.equal(getTask(w.db, t.id).status, 'waiting');
    w.db.run('UPDATE account_states SET release_at = ?', Date.now() - 1);
    await w.engine.drain();
    assert.equal(getTask(w.db, t.id).status, 'done');
    const runs = workRuns(w, t.id);
    assert.equal(runs.length, 2);
    assert.notEqual(runs[0].status, 'ok');
    assert.match(promptOf(w, t.id, 1), SECTION);
    assert.doesNotMatch(promptOf(w, t.id, 2), SECTION, '실제 첫 실행에만 싣는다');
  } finally {
    w.cleanup();
  }
});

test('split auto: 기본이 아닌 프로필(모델이 다름)로 만든 작업을 나누면 이어 올린 작업도 같은 프로필 · 같은 모델로 돈다', async () => {
  const w = world({ verify: ['true'] });
  try {
    updateProject(w.db, 'demo', { split: 'auto' }, 'test');
    w.db.run("UPDATE profiles SET model = 'm-default' WHERE id = ?", w.worker.id);
    const other = addProfile(w.db, { name: 'other', runner: 'fake', account: w.account.id, model: 'm-other' }, 'test');
    const t = createTask(w.db, { project: 'demo', title: '큰 요청', profile: other.id }, 'test').task;
    const brief = `# 단계 a\n${fk({ work: [{ write: { 'out/a.txt': 'a' } }] })}\n`;
    setScript(w, t.id, { work: [{ write: { [`docs/tasks/split/${t.id}-01-a.md`]: brief } }] });
    await w.engine.drain();
    assert.equal(workRuns(w, t.id)[0].model, 'm-other');
    const [c] = taskDetail(w.db, t.id).chain;
    assert.ok(c, '이어 올린 작업');
    assert.equal(getTask(w.db, c.id).profile_id, other.id);
    assert.equal(getTask(w.db, c.id).status, 'done');
    assert.equal(workRuns(w, c.id)[0].model, 'm-other');
  } finally {
    w.cleanup();
  }
});

test('사람이 건 --then-briefs는 맞는 파일이 없으면 지금처럼 확인함에 알린다(split auto여도)', async () => {
  const w = world({ verify: ['true'] });
  try {
    updateProject(w.db, 'demo', { split: 'auto' }, 'test');
    const t = createTask(w.db, { project: 'demo', title: '계획', then_briefs: 'docs/plan/*.md', body: fk({ work: [{ write: { 'p.txt': '1' } }] }) }, 'test').task;
    await w.engine.drain();
    assert.doesNotMatch(promptOf(w, t.id), SECTION);
    const [item] = listInbox(w.db);
    assert.equal(item?.kind, 'chain_empty');
    resolveInbox(w.db, item.id, 'skip', undefined, 'user:test');
  } finally {
    w.cleanup();
  }
});

test('split 설정: CLI · API로 켜고 끄기, 잘못된 값 · git이 아닌 프로젝트의 auto는 거절, CLI task add --no-split', async () => {
  const w = world({ verify: ['true'] });
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  try {
    assert.equal(getProject(w.db, w.project.id)!.split, 'off');
    const cli = (...args: string[]) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', join(import.meta.dirname, '..', 'bin', 'iris.mjs'), ...args, '--home', w.db.home], { encoding: 'utf8' });
    let r = cli('project', 'set', 'demo', '--split', 'auto');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /나누기: 자동/);
    assert.equal(getProject(w.db, w.project.id)!.split, 'auto');
    r = cli('task', 'add', '--project', 'demo', '안 나눔', '--no-split', '--json');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).task.then_briefs, null);
    r = cli('task', 'add', '--project', 'demo', '나눔', '--json');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).task.then_briefs.auto, true);
    r = cli('project', 'set', 'demo', '--split', 'maybe');
    assert.notEqual(r.status, 0);
    r = cli('project', 'set', 'demo', '--split', 'off');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(getProject(w.db, w.project.id)!.split, 'off');

    const call = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, json: (await res.json()) as any };
    };
    assert.equal((await call('PATCH', '/api/projects/demo', { split: 'auto' })).json.split, 'auto');
    const t1 = await call('POST', '/api/tasks', { project: 'demo', title: 'API 나눔' });
    assert.equal(t1.json.task.then_briefs.glob, `docs/tasks/split/${t1.json.task.id}-*.md`);
    const t2 = await call('POST', '/api/tasks', { project: 'demo', title: 'API 안 나눔', no_split: true });
    assert.equal(t2.json.task.then_briefs, null);
    assert.equal((await call('PATCH', '/api/projects/demo', { split: 'yes' })).status, 400);
    assert.equal((await call('PATCH', '/api/projects/demo', { split: 'off' })).json.split, 'off');

    const dir = addProject(w.db, { name: 'plain', path: tmp('plain'), default_profile: w.worker.id }, 'test');
    assert.equal(dir.kind, 'dir');
    assert.throws(() => updateProject(w.db, 'plain', { split: 'auto' }, 'test'), /git 프로젝트에서만/);
    assert.equal((await call('PATCH', '/api/projects/plain', { split: 'auto' })).status, 400);
    assert.throws(() => addProject(w.db, { name: 'plain2', path: tmp('plain2'), split: 'auto' }, 'test'), /git 프로젝트에서만/);
    assert.equal(updateProject(w.db, 'plain', { split: 'off' }, 'test').split, 'off');
  } finally {
    await app.close();
    w.cleanup();
  }
});
