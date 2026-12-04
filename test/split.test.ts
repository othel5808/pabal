// 나누기(project.split=auto): 새 change 작업에 then_briefs(docs/tasks/split/<작업 id>-*.md)를 자동으로 걸고, 첫 실행 지시문에 "크기 가늠" 절을 싣는다.
// 작업자가 지시서를 쓰면 반영 뒤 차례로 이어 올리고, 쓰지 않으면("바로 함") 확인함에 묻지 않고 끝낸다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createApp } from '../src/server/server.ts';
import { world, tmp, gitIn, type World } from './helpers.ts';
import { createTask, getTask, taskDetail, listInbox, listTasks, resolveInbox, listLessons, cancelTask, readyTask } from '../src/core/tasks.ts';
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
    // 다른 작업의 지시서가 기준 브랜치에 이미 있다 — 글롭에 안 맞으므로 이어 올리지 않는다.
    // (이 작업이 그것을 함께 고치면 mixed가 되어 아예 이어 올리지 않으므로, 미리 기준 브랜치에 넣어 둔다.)
    mkdirSync(join(w.repo, 'docs/tasks/split'), { recursive: true });
    writeFileSync(join(w.repo, 'docs/tasks/split/t_other-01-x.md'), brief('x'));
    gitIn(w.repo, 'add', '-A');
    gitIn(w.repo, 'commit', '-q', '-m', 'other brief');
    setScript(w, t.id, { work: [{ write: { [`docs/tasks/split/${t.id}-02-b.md`]: brief('b'), [`docs/tasks/split/${t.id}-01-a.md`]: brief('a') } }] });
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

// ───────────── 나누기 지시서와 검토 · 재작업 · 반영 뒤 · 학습 (x23) ─────────────

const reviewRuns = (w: World, taskId: string) => w.db.all("SELECT * FROM runs WHERE task_id = ? AND stage = 'review' ORDER BY rowid", taskId);
function reviewPromptOf(w: World, taskId: string, n = 1): string {
  return readFileSync(`${reviewRuns(w, taskId)[n - 1]!.log_path}.prompt.txt`, 'utf8');
}
const REVIEW_SECTION = /## 이 변경은 작업을 나눈 지시서다 — 지시서를 검토한다/;
const REWORK_SECTION = /## 이 작업은 지시서로 나눴다 — 이번에도 지시서만 고친다/;
const evData = (e: Row) => (typeof e.data === 'string' ? JSON.parse(e.data) : e.data);

function splitWorld(): { w: World; reviewer: Row } {
  const w = world({ verify: ['true'] });
  const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
  updateProject(w.db, 'demo', { split: 'auto', reviewer_profile: reviewer.id }, 'test');
  return { w, reviewer };
}
const NAMES = ['greet', 'count', 'echo', 'stamp'];
const briefPaths = (id: string) => NAMES.map((n, i) => `docs/tasks/split/${id}-0${i + 1}-${n}.md`);
function fourBriefs(id: string, extra = ''): Record<string, string> {
  const out: Record<string, string> = {};
  briefPaths(id).forEach((p, i) => { out[p] = `# 단계 ${NAMES[i]}${extra}\n${fk({ work: [{ write: { [`${NAMES[i]}/hello.txt`]: NAMES[i]! } }] })}\n`; });
  return out;
}

test('splitOutcome: 바뀐 파일로 나눴는지 가린다', async () => {
  const { splitOutcome } = await import('../src/core/order.ts');
  const id = 't_abc';
  assert.equal(splitOutcome(id, []), 'direct');
  assert.equal(splitOutcome(id, ['docs/tasks/split/t_other-01-x.md']), 'direct');
  assert.equal(splitOutcome(id, ['src/a.ts']), 'direct');
  assert.equal(splitOutcome(id, [`docs/tasks/split/${id}-01-a.md`, `docs/tasks/split/${id}-02-b.md`]), 'split');
  assert.equal(splitOutcome(id, [`docs/tasks/split/${id}-01-a.md`, 'src/a.ts']), 'mixed');
  assert.equal(splitOutcome(id, [`docs/tasks/split/${id}-01-a.md`, `docs/tasks/split/${id}-notes.txt`]), 'mixed', '.md가 아닌 파일');
  assert.equal(splitOutcome(id, [`docs/tasks/split/${id}-01-a.md`, 'docs/tasks/split/t_other-01-x.md']), 'mixed', '다른 작업 id의 지시서도 이 작업의 글롭에 안 맞으므로 섞인 것');
});

test('split auto 사건 그대로: 지시서만 쓴 1회차는 지시서로 검토하고 학습하지 않는다. 재작업에 지시서만 고치라고 하지만 작업자가 구현을 섞어 반영하면 이어 올리지 않는다', async () => {
  const { w } = splitWorld();
  try {
    const t = createTask(w.db, { project: 'demo', title: '서로 독립된 네 가지 작은 기능 추가' }, 'test').task;
    const blocking = NAMES.map((n) => `V-08: ${n}/hello.txt를 열려고 하면 파일이 없다. 요청한 기능이 구현되지 않았다. 별도로 검토 가능하게 제출해야 한다.`);
    const impl: Record<string, string> = {};
    for (const n of NAMES) impl[`${n}/hello.txt`] = n;
    setScript(w, t.id, {
      work: [{ write: fourBriefs(t.id), say: '나눔: 4단계 — greet → count → echo → stamp' }, { write: impl, say: '바로 함' }],
      review: [{ verdict: 'block', blocking }, { verdict: 'pass' }],
    });
    const next = createTask(w.db, { project: 'demo', title: '뒤', body: fk({ work: [{ write: { 'after.txt': '1' } }] }), after: `${t.id}+`, no_split: true }, 'test').task;
    await w.engine.drain();

    const r1 = reviewPromptOf(w, t.id, 1);
    assert.match(r1, REVIEW_SECTION);
    for (const p of briefPaths(t.id)) assert.ok(r1.includes(p), `리뷰 1회차에 ${p}`);
    assert.ok(r1.search(REVIEW_SECTION) < r1.indexOf('## 판정 기준'), '판정 기준은 뒤에');
    assert.doesNotMatch(reviewPromptOf(w, t.id, 2), REVIEW_SECTION, '구현이 섞인 2회차는 구현으로 검토');

    assert.equal(listLessons(w.db).length, 0, '지시서 검토 회차의 지적은 학습하지 않는다');
    const skipped = listEvents(w.db, { task_id: t.id }).filter((e) => e.type === 'lesson.skipped');
    assert.equal(skipped.length, 1);
    assert.equal(evData(skipped[0]!).reason, 'split_briefs');
    assert.equal(evData(skipped[0]!).findings.length, 4);
    const found = w.db.all("SELECT * FROM findings WHERE task_id = ? AND severity = 'blocking'", t.id);
    assert.equal(found.length, 4, '막는 결함은 그대로 남는다');

    const p2 = promptOf(w, t.id, 2);
    assert.match(p2, REWORK_SECTION);
    assert.doesNotMatch(p2, SECTION);
    for (const p of briefPaths(t.id)) assert.ok(p2.includes(p));

    const done = getTask(w.db, t.id);
    assert.equal(done.status, 'done');
    assert.equal(done.chain_state, 'direct');
    assert.equal(taskDetail(w.db, t.id).chain.length, 0, '이어 올린 작업 없음');
    const evs = listEvents(w.db, { task_id: t.id });
    const cs = evs.filter((e) => e.type === 'task.chain_state');
    assert.equal(cs.length, 1);
    assert.equal(evData(cs[0]!).reason, 'mixed');
    assert.equal(evData(cs[0]!).chain_state, 'direct');
    assert.deepEqual(evData(cs[0]!).files, briefPaths(t.id));
    assert.ok(!evs.some((e) => e.type === 'task.chain_spawned' || e.type === 'task.split'));
    assert.equal(listInbox(w.db).length, 0);
    assert.equal(getTask(w.db, next.id).status, 'done', '+로 기다리던 작업은 바로 시작');
  } finally {
    w.cleanup();
  }
});

test('split auto 바라는 흐름: 지시서 → 막힘 → 지시서만 고침 → 통과 → 넷이 차례로 올라감. 두 리뷰 모두 지시서 검토, 교훈 없음', async () => {
  const { w } = splitWorld();
  try {
    const t = createTask(w.db, { project: 'demo', title: '서로 독립된 네 가지 작은 기능 추가' }, 'test').task;
    setScript(w, t.id, {
      work: [{ write: fourBriefs(t.id), say: '나눔: 4단계' }, { write: fourBriefs(t.id, ' (테스트 더함)'), say: '나눔: 4단계' }],
      review: [{ verdict: 'block', blocking: ['02 지시서에 테스트가 없다'] }, { verdict: 'pass' }],
    });
    await w.engine.drain();
    assert.match(reviewPromptOf(w, t.id, 1), REVIEW_SECTION);
    assert.match(reviewPromptOf(w, t.id, 2), REVIEW_SECTION);
    assert.match(promptOf(w, t.id, 2), REWORK_SECTION);
    assert.equal(listLessons(w.db).length, 0);
    const d = taskDetail(w.db, t.id);
    assert.equal(d.status, 'done');
    assert.deepEqual(d.chain.map((x: Row) => x.title), NAMES.map((n) => `단계 ${n} (테스트 더함)`));
    assert.ok(d.chain.every((x: Row) => x.status === 'done'));
    assert.ok(listEvents(w.db, { task_id: t.id }).some((e) => e.type === 'task.split'));
  } finally {
    w.cleanup();
  }
});

test('split auto: 지시서 넷이 리뷰 1회차에 바로 통과 → 넷이 올라간다', async () => {
  const { w } = splitWorld();
  try {
    const t = createTask(w.db, { project: 'demo', title: '네 가지' }, 'test').task;
    setScript(w, t.id, { work: [{ write: fourBriefs(t.id) }], review: [{ verdict: 'pass' }] });
    await w.engine.drain();
    assert.match(reviewPromptOf(w, t.id, 1), REVIEW_SECTION);
    const d = taskDetail(w.db, t.id);
    assert.equal(d.chain.length, 4);
    assert.ok(d.chain.every((x: Row) => x.status === 'done'));
    assert.equal(getTask(w.db, t.id).chain_state, 'spawned');
  } finally {
    w.cleanup();
  }
});

test('split auto: 자기 지시서와 다른 작업 id의 지시서를 함께 고침 → mixed: 구현으로 검토 · 학습함 · 반영 뒤 이어 올리지 않음', async () => {
  const { w } = splitWorld();
  try {
    const t = createTask(w.db, { project: 'demo', title: '네 가지' }, 'test').task;
    const files = { ...fourBriefs(t.id), 'docs/tasks/split/t_other-01-x.md': `# 남의 단계\n` };
    setScript(w, t.id, { work: [{ write: files }, { write: files }], review: [{ verdict: 'block', blocking: ['다른 작업의 지시서를 고쳤다'] }, { verdict: 'pass' }] });
    await w.engine.drain();
    assert.doesNotMatch(reviewPromptOf(w, t.id, 1), REVIEW_SECTION);
    assert.doesNotMatch(promptOf(w, t.id, 2), REWORK_SECTION);
    assert.equal(listLessons(w.db).length, 1, '지시서 검토 회차가 아니므로 학습한다');
    assert.ok(!listEvents(w.db, { task_id: t.id }).some((e) => e.type === 'lesson.skipped'));
    const d = taskDetail(w.db, t.id);
    assert.equal(d.status, 'done');
    assert.equal(d.chain_state, 'direct');
    assert.equal(d.chain.length, 0);
    const cs = listEvents(w.db, { task_id: t.id }).filter((e) => e.type === 'task.chain_state');
    assert.equal(evData(cs[0]!).reason, 'mixed');
  } finally {
    w.cleanup();
  }
});

test('split auto로 바로 구현한 작업(direct)과 나누기가 꺼진 작업: 리뷰에 지시서 검토 절이 없고 막는 지적은 학습으로 간다', async () => {
  for (const mode of ['auto', 'off'] as const) {
    const { w } = splitWorld();
    try {
      if (mode === 'off') updateProject(w.db, 'demo', { split: 'off' }, 'test');
      const t = createTask(w.db, { project: 'demo', title: '작은 요청' }, 'test').task;
      setScript(w, t.id, { work: [{ write: { 'a.txt': '1' } }, { write: { 'a.txt': '2' } }], review: [{ verdict: 'block', blocking: ['빈 입력을 처리하지 않음'] }, { verdict: 'pass' }] });
      await w.engine.drain();
      assert.equal(getTask(w.db, t.id).status, 'done', mode);
      assert.doesNotMatch(reviewPromptOf(w, t.id, 1), REVIEW_SECTION, mode);
      assert.doesNotMatch(promptOf(w, t.id, 2), REWORK_SECTION, mode);
      assert.equal(listLessons(w.db).length, 1, mode);
      assert.ok(!listEvents(w.db, { task_id: t.id }).some((e) => e.type === 'lesson.skipped'), mode);
    } finally {
      w.cleanup();
    }
  }
});

test('사람이 건 --then-briefs 작업이 지시서와 구현을 함께 반영 → 지금처럼 이어 올린다(mixed 규칙은 auto에만)', async () => {
  const { w } = splitWorld();
  try {
    const brief = `# 계획 a\n${fk({ work: [{ write: { 'out/a.txt': 'a' } }] })}\n`;
    const t = createTask(w.db, { project: 'demo', title: '계획', then_briefs: 'docs/plan/*.md', body: fk({ work: [{ write: { 'docs/plan/01-a.md': brief, 'impl.txt': '1' } }] }) }, 'test').task;
    await w.engine.drain();
    assert.doesNotMatch(reviewPromptOf(w, t.id, 1), REVIEW_SECTION);
    const d = taskDetail(w.db, t.id);
    assert.equal(d.chain_state, 'spawned');
    assert.deepEqual(d.chain.map((x: Row) => x.title), ['계획 a']);
  } finally {
    w.cleanup();
  }
});

// ───────────── 나눌 때 요청의 "지시서 보관" 절과 부딪히지 않게 (t_ke1dsnve) ─────────────

const NO_ARCHIVE_WORK = '저장하지 않는다';
const NO_OTHER_FILES = '다른 파일을 하나도 바꾸지 않는다';
const NO_ARCHIVE_REVIEW = '저장하지 않은 것은 결함이 아니다';

test('split auto: 나누기 지시문 세 곳이 지시서 밖의 파일(요청의 보관 절 포함)을 바꾸지 말라고 말하고, 검토자에게 보관하지 않은 것은 결함이 아니라고 말한다', async () => {
  const { w } = splitWorld();
  try {
    const t = createTask(w.db, { project: 'demo', title: '서로 독립된 네 가지 작은 기능 추가' }, 'test').task;
    setScript(w, t.id, {
      work: [{ write: fourBriefs(t.id), say: '나눔: 4단계' }, { write: fourBriefs(t.id, ' (테스트 더함)'), say: '나눔: 4단계' }],
      review: [{ verdict: 'block', blocking: ['02 지시서에 테스트가 없다'] }, { verdict: 'pass' }],
    });
    await w.engine.drain();
    const p1 = promptOf(w, t.id, 1);
    assert.ok(p1.includes(NO_ARCHIVE_WORK), '첫 작업 지시문: 보관 절이 있어도 저장하지 않는다');
    assert.ok(p1.includes(NO_OTHER_FILES), '첫 작업 지시문: 지시서 말고 다른 파일을 바꾸지 않는다');
    assert.ok(p1.search(SECTION) < p1.indexOf(NO_OTHER_FILES), '크기 가늠 절 안에');
    const p2 = promptOf(w, t.id, 2);
    assert.ok(p2.includes(NO_ARCHIVE_WORK), '재작업 지시문: 저장하지 않는다');
    assert.ok(p2.search(REWORK_SECTION) < p2.indexOf(NO_ARCHIVE_WORK), '재작업 절 안에');
    for (const n of [1, 2]) {
      const r = reviewPromptOf(w, t.id, n);
      assert.ok(r.includes(NO_ARCHIVE_REVIEW), `리뷰 ${n}회차: 보관하지 않은 것은 결함이 아니다`);
      assert.ok(r.search(REVIEW_SECTION) < r.indexOf(NO_ARCHIVE_REVIEW), `리뷰 ${n}회차: 지시서 검토 절 안에`);
    }
    assert.equal(taskDetail(w.db, t.id).chain.length, 4);
  } finally {
    w.cleanup();
  }
});

test('split auto: 작업자가 지시서 넷과 함께 docs/tasks/<이름>.md 보관 파일을 내면 지금처럼 mixed — 구현으로 검토, 이어 올리지 않음', async () => {
  const { w } = splitWorld();
  try {
    const t = createTask(w.db, { project: 'demo', title: '네 가지' }, 'test').task;
    const files = { ...fourBriefs(t.id), 'docs/tasks/x99-archive.md': `# 원래 요청\n` };
    setScript(w, t.id, { work: [{ write: files }], review: [{ verdict: 'pass' }] });
    await w.engine.drain();
    assert.doesNotMatch(reviewPromptOf(w, t.id, 1), REVIEW_SECTION);
    const d = taskDetail(w.db, t.id);
    assert.equal(d.status, 'done');
    assert.equal(d.chain_state, 'direct');
    assert.equal(d.chain.length, 0, '이어 올린 작업 없음');
    const cs = listEvents(w.db, { task_id: t.id }).filter((e) => e.type === 'task.chain_state');
    assert.equal(cs.length, 1);
    assert.equal(evData(cs[0]!).reason, 'mixed');
    assert.ok(!listTasks(w.db, {}).some((x) => x.id !== t.id), '보관 파일도 지시서도 작업으로 올라가지 않는다');
  } finally {
    w.cleanup();
  }
});

test('나누기가 꺼진 작업과 사람이 건 --then-briefs 작업의 작업 지시문에는 보관 관련 새 문장이 없다', async () => {
  for (const mode of ['off', 'manual'] as const) {
    const { w } = splitWorld();
    try {
      if (mode === 'off') updateProject(w.db, 'demo', { split: 'off' }, 'test');
      const t = mode === 'off'
        ? createTask(w.db, { project: 'demo', title: '작은 요청', body: fk({ work: [{ write: { 'a.txt': '1' } }], review: [{ verdict: 'pass' }] }) }, 'test').task
        : createTask(w.db, { project: 'demo', title: '계획', then_briefs: 'docs/plan/*.md', body: fk({ work: [{ write: { 'docs/plan/01-a.md': `# 계획 a\n` } }], review: [{ verdict: 'pass' }] }) }, 'test').task;
      await w.engine.drain();
      const p = promptOf(w, t.id, 1);
      assert.ok(!p.includes(NO_ARCHIVE_WORK), mode);
      assert.ok(!p.includes(NO_OTHER_FILES), mode);
      assert.ok(!reviewPromptOf(w, t.id, 1).includes(NO_ARCHIVE_REVIEW), mode);
    } finally {
      w.cleanup();
    }
  }
});

// ───────────── 나뉜 작업을 --after <id>(+ 없이)로 가리킨 뒤 작업은 조각이 모두 반영될 때까지 기다린다 (t_e0016552) ─────────────

const approveMerge = (w: World, taskId: string) => {
  const item = listInbox(w.db).find((i) => i.task_id === taskId && i.kind === 'merge_approval');
  assert.ok(item, `${taskId}의 반영 승인 요청`);
  resolveInbox(w.db, item!.id, 'approve', undefined, 'user:test');
};
const twoBriefs = (id: string): Record<string, string> => ({
  [`docs/tasks/split/${id}-01-core.md`]: `# 조각 core\n${fk({ work: [{ write: { 'core.txt': '1' } }] })}\n`,
  [`docs/tasks/split/${id}-02-cli.md`]: `# 조각 cli\n${fk({ work: [{ write: { 'cli.txt': '1' } }] })}\n`,
});
const irisCli = (w: World, ...args: string[]) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', join(import.meta.dirname, '..', 'bin', 'iris.mjs'), ...args, '--home', w.db.home], { encoding: 'utf8' });

/** 지시서 둘을 기준 브랜치에 넣고 P를 "반영됨 · 나눔 확인 전"으로 만든 뒤 조각을 올린다(엔진 없이). */
async function spawnedByHand(w: World, p: Row): Promise<Row[]> {
  const { spawnChain } = await import('../src/core/order.ts');
  mkdirSync(join(w.repo, 'docs/tasks/split'), { recursive: true });
  for (const [f, text] of Object.entries(twoBriefs(p.id))) writeFileSync(join(w.repo, f), text);
  gitIn(w.repo, 'add', '-A');
  gitIn(w.repo, 'commit', '-q', '-m', 'split briefs');
  w.db.run("UPDATE tasks SET status = 'done', finished_at = ? WHERE id = ?", Date.now(), p.id);
  return spawnChain(w.db, p.id, 'test');
}

test('split auto 사건 재현: --after <id>(+ 없이)로 세운 뒤 작업은 나누기 커밋 반영만으로 풀리지 않고 조각 1/2 · 2/2가 모두 반영된 뒤 시작한다. 목록 · 상세 · CLI · API 순서 글', async () => {
  const w = world({ verify: ['true'], merge_policy: 'approval' });
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  try {
    const { orderState, setTaskAfter } = await import('../src/core/order.ts');
    updateProject(w.db, 'demo', { split: 'auto' }, 'test');
    const p = createTask(w.db, { project: 'demo', title: '큰 요청' }, 'test').task;
    setScript(w, p.id, { work: [{ write: twoBriefs(p.id) }] });
    const b = createTask(w.db, { project: 'demo', title: '뒤 작업(웹)', body: fk({ work: [{ write: { 'web.txt': '1' } }] }), after: p.id, no_split: true }, 'test').task;
    await w.engine.drain();
    approveMerge(w, p.id);
    await w.engine.drain();

    const pd = getTask(w.db, p.id);
    assert.equal(pd.status, 'done');
    assert.equal(pd.chain_state, 'spawned');
    const [c1, c2] = taskDetail(w.db, p.id).chain;
    assert.ok(c1 && c2, '조각 둘');
    assert.equal(getTask(w.db, c1.id).status, 'needs_user', '첫째 조각은 자기 부모를 기다리며 막히지 않고 승인 대기까지 간다');
    assert.equal(workRuns(w, c1.id).length, 1);
    assert.equal(getTask(w.db, b.id).status, 'queued');
    assert.equal(workRuns(w, b.id).length, 0, '나누기 커밋 반영만으로 뒤 작업이 시작되면 안 된다');
    const want0 = `앞 작업 ${p.id}의 조각(0/2)이 결정 대기 중`;
    const st = orderState(w.db, b.id);
    assert.equal(st.blocked, true);
    assert.equal(st.text, want0);
    assert.equal(taskDetail(w.db, b.id).after[0].note, want0, 'depView가 돌려주는 글 전체');

    // CLI: 목록 "순서" 칸이 40칸에서 잘리는 것은 다른 순서 글과 같은 기존 동작이라 그대로 둔다
    // (에이전트 판단, 2026-12-05). 목록은 잘리기 전 앞부분과 --json 원문, 상세는 글 전체를 단언한다.
    let r = irisCli(w, 'task', 'list');
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes(`앞 작업 ${p.id}의 조각(0/2)이`), r.stdout);
    r = irisCli(w, 'task', 'list', '--json');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).find((x: Row) => x.id === b.id).order_text, want0);
    r = irisCli(w, 'task', 'show', b.id);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes(`순서: ${want0}`), r.stdout);
    assert.ok(r.stdout.includes('묶음 0/2'), r.stdout);

    // API
    const list = (await (await fetch(`http://127.0.0.1:${port}/api/tasks`)).json()) as Row[];
    assert.equal(list.find((x) => x.id === b.id)!.order_text, want0);
    const detail = (await (await fetch(`http://127.0.0.1:${port}/api/tasks/${b.id}`)).json()) as Row;
    assert.equal(detail.order_text, want0);

    // 1/2 반영 · 둘째 조각은 아직 대기열(잠깐 다른 앞 작업에 걸어 둔다).
    const hold = createTask(w.db, { project: 'demo', title: '잠깐 붙잡기', planned: true }, 'test').task;
    setTaskAfter(w.db, c2.id, `${c1.id},${hold.id}`, 'test');
    approveMerge(w, c1.id);
    await w.engine.drain();
    assert.equal(getTask(w.db, c1.id).status, 'done');
    assert.equal(getTask(w.db, c2.id).status, 'queued');
    assert.equal(orderState(w.db, b.id).text, `앞 작업 ${p.id}의 조각(1/2) 반영을 기다림`);
    assert.equal(workRuns(w, b.id).length, 0);
    setTaskAfter(w.db, c2.id, c1.id, 'test');
    cancelTask(w.db, hold.id, '시험 끝', 'test');
    await w.engine.drain();
    assert.equal(getTask(w.db, c2.id).status, 'needs_user');
    assert.equal(orderState(w.db, b.id).text, `앞 작업 ${p.id}의 조각(1/2)이 결정 대기 중`);
    assert.equal(workRuns(w, b.id).length, 0);

    approveMerge(w, c2.id);
    await w.engine.drain();
    assert.equal(getTask(w.db, c2.id).status, 'done');
    assert.equal(workRuns(w, b.id).length, 1);
    assert.ok(workRuns(w, b.id)[0].started_at >= getTask(w.db, c2.id).finished_at);
    const after = taskDetail(w.db, b.id).after;
    assert.equal(after[0].note, `앞 작업 ${p.id}의 조각 2개 반영됨`);
    assert.equal(after[0].chain, false, '사용자가 쓰지 않은 +는 생기지 않는다');
  } finally {
    await app.close();
    w.cleanup();
  }
});

test('split auto: 나누기 커밋이 반영되고 조각을 올리기 전(chain_state=pending)에는 뒤 작업이 "나뉜 조각을 확인하는 중"으로 기다린다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const { orderState } = await import('../src/core/order.ts');
    updateProject(w.db, 'demo', { split: 'auto' }, 'test');
    const p = createTask(w.db, { project: 'demo', title: '큰 요청' }, 'test').task;
    const b = createTask(w.db, { project: 'demo', title: '뒤', after: p.id, no_split: true }, 'test').task;
    w.db.run("UPDATE tasks SET status = 'done' WHERE id = ?", p.id);
    assert.equal(getTask(w.db, p.id).chain_state, 'pending');
    const st = orderState(w.db, b.id);
    assert.equal(st.blocked, true);
    assert.equal(st.text, `앞 작업 ${p.id}: 나뉜 조각을 확인하는 중`);
  } finally {
    w.cleanup();
  }
});

test('split auto: 나뉜 작업의 조각이 취소되면 --after <id>로 기다리던 작업은 확인함에 묻는다 — 그래도 시작 / 이 작업도 취소', async () => {
  const w = world({ verify: ['true'], merge_policy: 'approval' });
  try {
    updateProject(w.db, 'demo', { split: 'auto' }, 'test');
    const p = createTask(w.db, { project: 'demo', title: '큰 요청' }, 'test').task;
    setScript(w, p.id, { work: [{ write: twoBriefs(p.id) }] });
    const b = createTask(w.db, { project: 'demo', title: 'B', body: fk({ work: [{ write: { 'b.txt': '1' } }] }), after: p.id, no_split: true }, 'test').task;
    const c3 = createTask(w.db, { project: 'demo', title: 'C3', body: fk({ work: [{ write: { 'c3.txt': '1' } }] }), after: p.id, no_split: true }, 'test').task;
    await w.engine.drain();
    approveMerge(w, p.id);
    await w.engine.drain();
    const [c1] = taskDetail(w.db, p.id).chain;
    assert.equal(workRuns(w, b.id).length, 0);
    cancelTask(w.db, c1.id, '필요 없어짐', 'user:test');
    await w.engine.drain();
    for (const id of [b.id, c3.id]) {
      assert.equal(getTask(w.db, id).status, 'needs_user');
      assert.equal(workRuns(w, id).length, 0);
    }
    const items = listInbox(w.db).filter((i) => i.kind === 'after_cancelled');
    const ib = items.find((i) => i.task_id === b.id)!;
    const ic = items.find((i) => i.task_id === c3.id)!;
    assert.ok(ib && ic);
    assert.ok(ib.body.includes(`앞 작업 ${p.id}의 조각 중 1개가 취소됨`), ib.body);
    resolveInbox(w.db, ib.id, 'start', undefined, 'user:test');
    resolveInbox(w.db, ic.id, 'cancel', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(workRuns(w, b.id).length, 1, '그래도 시작');
    assert.equal(getTask(w.db, c3.id).status, 'cancelled');
    assert.equal(workRuns(w, c3.id).length, 0);
  } finally {
    w.cleanup();
  }
});

test('split auto: 바로 구현한(direct) 작업 뒤는 바로 시작하고 묶음 0/0이 붙지 않는다', async () => {
  const w = world({ verify: ['true'] });
  try {
    updateProject(w.db, 'demo', { split: 'auto' }, 'test');
    const p = createTask(w.db, { project: 'demo', title: '작은 요청' }, 'test').task;
    setScript(w, p.id, { work: [{ write: { 'a.txt': '1' } }] });
    const b = createTask(w.db, { project: 'demo', title: '뒤', body: fk({ work: [{ write: { 'b.txt': '1' } }] }), after: p.id, no_split: true }, 'test').task;
    await w.engine.drain();
    assert.equal(getTask(w.db, p.id).chain_state, 'direct');
    assert.equal(getTask(w.db, b.id).status, 'done');
    const [d] = taskDetail(w.db, b.id).after;
    assert.equal(d.note, `앞 작업 ${p.id} 반영됨`);
    assert.equal(d.chain_total ?? null, null);
  } finally {
    w.cleanup();
  }
});

test('split auto: 예정(planned) 작업을 --after로 세운 뒤 ready로 넘겨 나뉘어도 조각이 모두 반영될 때까지 기다린다', async () => {
  const w = world({ verify: ['true'] });
  try {
    updateProject(w.db, 'demo', { split: 'auto' }, 'test');
    const p = createTask(w.db, { project: 'demo', title: '예정 큰 요청', planned: true }, 'test').task;
    const b = createTask(w.db, { project: 'demo', title: '뒤', body: fk({ work: [{ write: { 'b.txt': '1' } }] }), after: p.id, no_split: true }, 'test').task;
    readyTask(w.db, p.id, { body: `큰 요청 ${fk({ work: [{ write: twoBriefs(p.id) }] })}` }, 'test');
    assert.equal(getTask(w.db, p.id).then_briefs?.auto, true);
    await w.engine.drain();
    const chain = taskDetail(w.db, p.id).chain;
    assert.equal(chain.length, 2);
    assert.ok(chain.every((c: Row) => c.status === 'done'));
    assert.equal(getTask(w.db, b.id).status, 'done');
    assert.ok(workRuns(w, b.id)[0].started_at >= getTask(w.db, chain[1].id).finished_at, '둘째 조각 반영 뒤에 시작');
  } finally {
    w.cleanup();
  }
});

test('split auto: 나뉜 작업 뒤 작업을 조각이 기다리게 하면 돌고 도는 순서로 거절, 첫째 조각에 <부모>+도 거절', async () => {
  const w = world({ verify: ['true'] });
  try {
    const { setTaskAfter } = await import('../src/core/order.ts');
    updateProject(w.db, 'demo', { split: 'auto' }, 'test');
    const p = createTask(w.db, { project: 'demo', title: '큰 요청' }, 'test').task;
    const b = createTask(w.db, { project: 'demo', title: '뒤', after: p.id, no_split: true }, 'test').task;
    const [c1, c2] = await spawnedByHand(w, p);
    assert.ok(c1 && c2, '첫째 조각도 정상으로 만들어진다');
    assert.throws(() => setTaskAfter(w.db, c2.id, b.id, 'test'), /돌고 도는/);
    assert.throws(() => setTaskAfter(w.db, c1.id, `${p.id}+`, 'test'), /돌고 도는/);
  } finally {
    w.cleanup();
  }
});

test('split auto여도 사람이 건 --then-briefs는 기존 규칙: --after <id>는 반영 직후, --after <id>+는 묶음이 모두 반영된 뒤', async () => {
  const w = world({ verify: ['true'] });
  try {
    updateProject(w.db, 'demo', { split: 'auto' }, 'test');
    const brief = `# 계획 a\n${fk({ work: [{ write: { 'out/a.txt': 'a' } }] })}\n`;
    const m = createTask(w.db, { project: 'demo', title: '계획', then_briefs: 'docs/plan/*.md', body: fk({ work: [{ write: { 'docs/plan/01-a.md': brief } }] }) }, 'test').task;
    const x = createTask(w.db, { project: 'demo', title: 'X', body: fk({ work: [{ write: { 'x.txt': '1' } }] }), after: m.id, no_split: true }, 'test').task;
    const y = createTask(w.db, { project: 'demo', title: 'Y', body: fk({ work: [{ write: { 'y.txt': '1' } }] }), after: `${m.id}+`, no_split: true }, 'test').task;
    await w.engine.drain();
    const [c] = taskDetail(w.db, m.id).chain;
    assert.ok(c);
    assert.ok(workRuns(w, x.id)[0].started_at <= workRuns(w, c.id)[0].started_at, 'X는 묶음을 기다리지 않는다');
    assert.equal(taskDetail(w.db, x.id).after[0].note, `앞 작업 ${m.id} 반영됨`);
    assert.ok(workRuns(w, y.id)[0].started_at >= getTask(w.db, c.id).finished_at, 'Y는 묶음 뒤');
    assert.equal(taskDetail(w.db, y.id).after[0].note, `앞 작업 ${m.id}+과 묶음 1개 반영됨`);
  } finally {
    w.cleanup();
  }
});
