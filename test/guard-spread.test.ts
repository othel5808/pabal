// 가드 후보(lesson_guard)는 교훈의 실패가 여러 작업 · 대화에 걸쳤을 때만 확인함에 올린다(설정 guard_min_tasks, 기본 2).
// 한 작업의 검토 회차들에서만 되풀이된 것은 그 작업의 사정일 때가 많아 기다린다(이벤트 lesson.guard_waiting).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { world, fake, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile, updateProject } from '../src/core/config.ts';
import { createSession } from '../src/core/sessions.ts';
import { addLesson, createTask, getTask, listInbox, listLessons } from '../src/core/tasks.ts';
import { listEvents } from '../src/core/events.ts';
import { condenseFinding, guardSpread, noteRecurrence, recordApplied } from '../src/core/learning.ts';
import { getSettings, updateSettings } from '../src/core/settings.ts';
import { createApp } from '../src/server/server.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function cli(home: string, ...args: string[]) {
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' } });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

const EMPTY_TITLE = 'src/core/todos.ts:42 에서 빈 제목을 걸러 내지 않아 빈 할 일이 저장된다. 저장하기 전에 입력을 검증해야 한다.';
const AGAIN = 'web/src/pages/Todo.tsx 118번째 줄: 빈 제목을 걸러 내지 않아 빈 할 일이 저장된다.';

const guards = (w: World, lessonId: string): Row[] => listInbox(w.db, { status: 'all', limit: 5000 }).filter((i) => i.kind === 'lesson_guard' && i.payload?.lesson_id === lessonId);
const waiting = (w: World): Row[] => listEvents(w.db, { limit: 5000 }).filter((e) => e.type === 'lesson.guard_waiting');

function setup(w: World): Row {
  const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
  updateProject(w.db, 'demo', { reviewer_profile: reviewer.id }, 'test');
  // 사람이 적은 교훈(나온 작업 없음). 작업마다 지시에 실린다.
  return addLesson(w.db, { scope: 'project', project: 'demo', kind: 'pitfall', text: condenseFinding(EMPTY_TITLE).text, evidence: '사용자가 직접 정함', source: 't' }, 'test')!;
}

/** 교훈이 실린 실행마다 같은 지적을 n번 받고 통과하는 작업. */
async function recurringTask(w: World, title: string, n: number): Promise<Row> {
  const work = Array.from({ length: n + 1 }, (_, i) => ({ write: { [`${title}.txt`]: String(i) } }));
  const review = [...Array.from({ length: n }, () => ({ verdict: 'block', blocking: [AGAIN] })), { verdict: 'pass' }];
  const { task } = createTask(w.db, { project: 'demo', title, body: fake({ work, review }) }, 'test');
  await w.engine.drain();
  assert.equal(getTask(w.db, task.id).status, 'done');
  return task;
}

test('한 작업의 검토 회차들에서만 되풀이 → 요청 없이 기다림. 다른 작업에서 되풀이되면 그때 하나, 대기 중이면 둘째는 없다', async () => {
  const w = world({ verify: ['true'], max_review_rounds: 5 });
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  try {
    assert.equal(getSettings(w.db).guard_min_tasks, 2, '기본은 2');
    const lesson = setup(w);

    const a = await recurringTask(w, 'a', 2);
    let row = listLessons(w.db).find((l) => l.id === lesson.id)!;
    assert.equal(row.recurred, 2, '한 작업의 두 회차에서 되풀이');
    assert.equal(guards(w, lesson.id).length, 0, '한 작업만으로는 가드 후보를 올리지 않는다');
    const ev = waiting(w);
    assert.equal(ev.length, 1, '되풀이 수가 닿은 때 기다림을 이벤트로 남긴다');
    assert.deepEqual([ev[0]!.data.lesson_id, ev[0]!.data.recurred, ev[0]!.data.spread, ev[0]!.data.need], [lesson.id, 2, 1, 2]);
    assert.equal(ev[0]!.task_id, a.id);
    assert.deepEqual([row.guard_spread, row.guard_need], [1, 2]);

    const { port } = await app.listen();
    const api = (await (await fetch(`http://127.0.0.1:${port}/api/lessons`)).json()) as Row[];
    const ar = api.find((l) => l.id === lesson.id)!;
    assert.deepEqual([ar.guard_spread, ar.guard_need], [1, 2], 'API 행에 센 수와 필요한 수');
    await app.close();

    const list = cli(w.db.home, 'lesson', 'list');
    assert.equal(list.code, 0, list.out);
    assert.match(list.out, /가드 후보 아님 — 1\/2개 작업/);
    const show = cli(w.db.home, 'lesson', 'show', lesson.id);
    assert.equal(show.code, 0, show.out);
    assert.match(show.out, /가드 후보 아님 — 1\/2개 작업/);

    // 다른 작업에서 한 번 되풀이: 이번 작업의 판정이 셈보다 먼저라 이 작업까지 세어 2에 닿는다.
    await recurringTask(w, 'b', 1);
    const g = guards(w, lesson.id);
    assert.equal(g.length, 1, '다른 작업에서 되풀이되면 요청이 하나 생긴다');
    assert.match(g[0]!.body, /2개 작업 · 대화에서 되풀이됨/);
    assert.deepEqual(g[0]!.options.map((o: Row) => o.id), ['guard', 'guard_task', 'keep', 'retire']);
    assert.equal(guardSpread(w.db, lesson.id), 2);
    row = listLessons(w.db).find((l) => l.id === lesson.id)!;
    assert.deepEqual([row.guard_spread, row.guard_need], [2, 2]);
    assert.doesNotMatch(cli(w.db.home, 'lesson', 'list').out, /가드 후보 아님/, '닿은 뒤에는 표시하지 않는다');

    // 세 번째 작업: 같은 교훈의 요청이 대기 중이므로 새로 만들지 않는다.
    await recurringTask(w, 'c', 1);
    assert.equal(guards(w, lesson.id).length, 1, '대기 중이면 둘째는 생기지 않는다');
  } finally {
    await app.close().catch(() => {});
    w.cleanup();
  }
});

test('guard_min_tasks 1이면 지금처럼 한 작업만으로 올라온다', async () => {
  const w = world({ verify: ['true'], max_review_rounds: 5 });
  try {
    updateSettings(w.db, { guard_min_tasks: 1 }, 'test');
    const lesson = setup(w);
    await recurringTask(w, 'a', 2);
    assert.equal(guards(w, lesson.id).length, 1);
    assert.match(guards(w, lesson.id)[0]!.body, /1개 작업 · 대화에서 되풀이됨/);
    assert.equal(waiting(w).length, 0);
  } finally {
    w.cleanup();
  }
});

test('대화 세션 둘에서의 되풀이는 둘로 센다. 한 대화에서만이면 기다린다', () => {
  const w = world({ verify: ['npm test'] });
  try {
    const { account } = addAccount(w.db, { name: 'm', runner: 'native', provider: 'fake' }, 't');
    const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'f' }, 't');
    const l = addLesson(w.db, { scope: 'project', project: 'demo', kind: 'pitfall', text: '마이그레이션 파일을 고친 뒤에는 스키마 덤프도 다시 만든다', cue: '마이그레이션', source: 't' }, 't')!;
    const failure = '마이그레이션을 고쳤는데 스키마 덤프를 다시 만들지 않음';
    const s1 = createSession(w.db, { profile: prof.id, project: 'demo' }, 't');
    recordApplied(w.db, s1, [l]);
    noteRecurrence(w.db, s1.id, failure);
    // 같은 대화의 같은 쓰임은 판정이 한 번뿐이지만 되풀이는 센다 → 되풀이 2, 걸친 곳 1.
    noteRecurrence(w.db, s1.id, failure);
    assert.equal(guards(w, l.id).length, 0);
    assert.equal(guardSpread(w.db, l.id), 1);
    assert.equal(waiting(w).length, 1);

    const s2 = createSession(w.db, { profile: prof.id, project: 'demo' }, 't');
    recordApplied(w.db, s2, [l]);
    noteRecurrence(w.db, s2.id, failure);
    assert.equal(guardSpread(w.db, l.id), 2, '대화 둘은 둘로 센다');
    assert.equal(guards(w, l.id).length, 1);
  } finally {
    w.cleanup();
  }
});

test('설정 guard_min_tasks: 1~100 정수만 받고, iris settings 결과 줄에 보인다', () => {
  const w = world();
  try {
    for (const bad of [0, 101, 'abc', 1.5]) assert.throws(() => updateSettings(w.db, { guard_min_tasks: bad as any }, 't'), /guard_min_tasks/);
    assert.equal(updateSettings(w.db, { guard_min_tasks: 100 }, 't').guard_min_tasks, 100);
    for (const bad of ['0', '101', 'abc']) {
      const r = cli(w.db.home, 'settings', '--guard-min-tasks', bad);
      assert.notEqual(r.code, 0, `${bad}은 오류`);
      assert.match(r.out, /guard_min_tasks/);
    }
    const ok = cli(w.db.home, 'settings', '--guard-min-tasks', '3');
    assert.equal(ok.code, 0, ok.out);
    assert.match(ok.out, /가드 후보는 3개 작업 · 대화부터/);
  } finally {
    w.cleanup();
  }
});
