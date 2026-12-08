// 적어 둔 고칠 영역 밖을 고친 것을 기록하고 보이기(겹침 줄 세우기 덧붙임).
// 판정은 순수 함수(outsideTouches)로 고정하고, 엔진은 가짜 실행기로 실제로 돌려 사건 · task show · status를 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, fake, type World } from './helpers.ts';
import { createTask, getTask } from '../src/core/tasks.ts';
import { updateProject } from '../src/core/config.ts';
import { listEvents } from '../src/core/events.ts';
import { outsideTouches, outsideTouchesStats } from '../src/core/overlap.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function iris(home: string, args: string[]) {
  const env: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete env.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env, input: '' });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}
const events = (w: World, type: string, taskId?: string) => listEvents(w.db, { limit: 5000 }).filter((e: any) => e.type === type && (!taskId || e.task_id === taskId));

test('영역 밖 파일 가려내기: 어느 글롭에도 맞지 않는 것 · 공용 파일은 밖으로 치지 않음 · 영역이 없으면 없음', () => {
  assert.deepEqual(outsideTouches(['src/a.ts'], ['src/a.ts', 'src/b.ts'], []), ['src/b.ts']);
  assert.deepEqual(outsideTouches(['src/a/**'], ['src/a/x.ts', 'src/a/y/z.ts', 'src/ab.ts'], []), ['src/ab.ts'], '폴더 글롭 안은 안, 글자 접두만 같은 것은 밖');
  assert.deepEqual(outsideTouches(['src/*.ts', 'test/**'], ['src/a.ts', 'src/x/a.ts', 'test/a.test.ts'], []), ['src/x/a.ts']);
  assert.deepEqual(outsideTouches(['src/a.ts'], ['src/a.ts', 'README.md', 'src/b.ts'], ['README.md']), ['src/b.ts'], '공용 파일은 밖이 아니다');
  assert.deepEqual(outsideTouches(['src/a.ts'], ['src/a.ts'], []), []);
  assert.deepEqual(outsideTouches([], ['src/b.ts'], []), [], '영역을 적지 않은 작업은 대상이 아니다');
});

test('엔진: 영역 밖을 고치면 사건 · task show · status에 보이고, 영역 안만 고친 작업은 아무것도 안 나옴', async () => {
  const w = world({ verify: ['true'] });
  try {
    const out = createTask(w.db, { project: 'demo', title: 'out', body: fake({ work: [{ write: { 'src/a.ts': '1', 'src/b.ts': '1' } }] }), touches: 'src/a.ts' }, 'test').task;
    await w.engine.drain();
    assert.equal(getTask(w.db, out.id).status, 'done', '기록만 한다 — 작업을 막지 않는다');
    const ev = events(w, 'task.outside_touches', out.id);
    assert.equal(ev.length, 1, '같은 내용은 되풀이해 남기지 않는다(작업 끝 · 검증 들어갈 때 두 번 봄)');
    assert.deepEqual(ev[0].data.files, ['src/b.ts']);
    assert.equal(ev[0].data.count, 1);
    assert.match(ev[0].message, /src\/b\.ts/);
    const show = iris(w.db.home, ['task', 'show', out.id]).stdout;
    assert.match(show, /적어 둔 영역 밖을 고침: src\/b\.ts/);
    let st = iris(w.db.home, ['status']).stdout;
    assert.match(st, /영역 밖을 고친 작업 1개/);
    const js = JSON.parse(iris(w.db.home, ['status', '--json']).stdout);
    assert.equal(js.overlap_outside, 1);
    assert.equal(outsideTouchesStats(w.db), 1);

    const inside = createTask(w.db, { project: 'demo', title: 'in', body: fake({ work: [{ write: { 'src/a.ts': '2' } }] }), touches: 'src/a.ts' }, 'test').task;
    const none = createTask(w.db, { project: 'demo', title: 'none', body: fake({ work: [{ write: { 'src/c.ts': '1' } }] }) }, 'test').task;
    await w.engine.drain();
    assert.equal(getTask(w.db, inside.id).status, 'done');
    assert.equal(getTask(w.db, none.id).status, 'done');
    assert.equal(events(w, 'task.outside_touches', inside.id).length, 0);
    assert.equal(events(w, 'task.outside_touches', none.id).length, 0, '영역을 적지 않은 작업은 대상이 아니다');
    assert.doesNotMatch(iris(w.db.home, ['task', 'show', inside.id]).stdout, /영역 밖/);
    st = iris(w.db.home, ['status']).stdout;
    assert.match(st, /영역 밖을 고친 작업 1개/, '영역 안만 고친 작업은 세지 않는다');
  } finally {
    w.cleanup();
  }
});

test('엔진: 공용 파일은 영역 밖으로 치지 않는다 · 영역 밖이 없으면 status 줄에 붙지 않는다', async () => {
  const w = world({ verify: ['true'] });
  try {
    updateProject(w.db, 'demo', { shared_files: 'README.md' }, 'test');
    const t = createTask(w.db, { project: 'demo', title: 's', body: fake({ work: [{ write: { 'src/a.ts': '1', 'README.md': 'x' } }] }), touches: 'src/a.ts' }, 'test').task;
    await w.engine.drain();
    assert.equal(getTask(w.db, t.id).status, 'done');
    assert.equal(events(w, 'task.outside_touches', t.id).length, 0);
    assert.doesNotMatch(iris(w.db.home, ['status']).stdout, /영역 밖을 고친/);
  } finally {
    w.cleanup();
  }
});
