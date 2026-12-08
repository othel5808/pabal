// 개선 후보 12: 고치는 파일이 겹치는 작업을 떼어 놓기.
// A — 미리 알려 준 영역(--touches · 지시서의 touches: 줄)이 겹치는 작업은 작업 단계를 같이 돌지 않는다(먼저 만든 쪽 먼저).
// B — 알려 주지 않은 겹침: 작업 단계가 끝나 검증에 들어갈 때, 먼저 검증 · 리뷰 · 반영에 들어간 같은 저장소의 작업과 바꾼 파일이 겹치면 그 작업이 반영되기를 기다린다.
// 동시성은 가짜 실행기의 hold(파일이 생길 때까지 기다림)로 만들고, 상태가 될 때까지 틱을 돌려 기다린다(고정된 기다림으로 순서를 맞추지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, fake, tmp, type World } from './helpers.ts';
import { addProfile, updateProject } from '../src/core/config.ts';
import { cancelTask, createTask, getTask, readyTask, editPlannedTask } from '../src/core/tasks.ts';
import { updateSettings } from '../src/core/settings.ts';
import { listEvents } from '../src/core/events.ts';
import { pauseQueue, resumeQueue } from '../src/core/queue-pause.ts';
import { rootBlocker } from '../src/core/blockers.ts';
import { createApp } from '../src/server/server.ts';
import { now } from '../src/core/util.ts';
import { briefTouches, changedFilesFlags, filesWait, globsOverlap, overlapContext, overlapReason, parseTouches, touchesOverlap, touchesWait, CHANGED_FILES_MAX, TOUCHES_MAX } from '../src/core/overlap.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function iris(home: string, args: string[]) {
  const env: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete env.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env, input: '' });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}

const events = (w: World, type: string, taskId?: string) => listEvents(w.db, { limit: 5000 }).filter((e: any) => e.type === type && (!taskId || e.task_id === taskId));
const verifyRuns = (w: World, id: string) => w.db.all("SELECT * FROM evidence WHERE task_id = ? AND kind = 'verify'", id).length;

/** 조건이 참이 될 때까지 엔진 틱을 돌린다(시간이 아니라 상태를 기다린다). */
async function until(w: World, what: string, cond: () => boolean, timeoutMs = 30_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    await w.engine.tick();
    if (cond()) return;
    if (Date.now() > end) throw new Error(`기다리다 시간 초과: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

// ───────────────────────── ⑤ 겹침 판정 함수 · ⑨ 범위 밖 값 ─────────────────────────

test('⑤ 겹침 판정: 같은 글롭 · 접두 관계는 겹침, 무관한 경로는 아님', () => {
  assert.equal(globsOverlap('src/a/**', 'src/a/**'), true, '같은 글롭');
  assert.equal(globsOverlap('src/a/x.ts', 'src/a/x.ts'), true, '같은 파일');
  assert.equal(globsOverlap('src/a/**', 'src/a/b/c.ts'), true, '폴더 글롭 ↔ 그 안의 파일');
  assert.equal(globsOverlap('src/a/b/c.ts', 'src/a/**'), true, '순서를 바꿔도 같다');
  assert.equal(globsOverlap('src/**', 'src/engine/*.ts'), true, '고정 접두 src/ ↔ src/engine/');
  assert.equal(globsOverlap('src/engine', 'src/engine/git.ts'), true, '와일드카드 없는 폴더 이름도 접두로 본다(보수적)');
  assert.equal(globsOverlap('**/*.md', 'src/x.ts'), true, '고정 접두가 비면 무엇과도 겹침(보수적)');
  assert.equal(globsOverlap('src/a/**', 'src/b/**'), false, '무관한 폴더');
  assert.equal(globsOverlap('web/src/App.tsx', 'src/App.tsx'), false, '앞이 다른 경로');
  assert.equal(globsOverlap('docs/*.md', 'src/*.md'), false);
  assert.deepEqual(touchesOverlap(['src/a/**', 'web/**'], ['lib/**', 'src/a/x.ts']), ['src/a/**']);
  assert.deepEqual(touchesOverlap(['src/a/**'], ['src/b/**']), []);
});

test('⑨ 범위 밖 값 거절: 글롭 21개 · 저장소 밖(../) · 절대 경로 — 함수 · 작업 만들기 · CLI · API', async () => {
  const many = Array.from({ length: TOUCHES_MAX + 1 }, (_, i) => `src/m${i}/**`);
  assert.equal(TOUCHES_MAX, 20);
  assert.throws(() => parseTouches(many.join(',')), /20개/);
  assert.equal(parseTouches(many.slice(0, 20).join(','))!.length, 20);
  // 같은 글롭을 21번 줘도 거절한다(중복을 줄이기 전에 센다).
  const dup = Array.from({ length: TOUCHES_MAX + 1 }, () => 'src/same/**');
  assert.throws(() => parseTouches(dup.join(',')), /20개/);
  assert.throws(() => parseTouches(dup), /20개/);
  assert.throws(() => parseTouches('../x/**'), /저장소 밖/);
  assert.throws(() => parseTouches('src/../../x'), /저장소 밖/);
  assert.throws(() => parseTouches('/etc/**'), /상대 경로/);
  assert.equal(parseTouches('none'), null);
  assert.equal(parseTouches(''), null);
  assert.deepEqual(parseTouches(' src/a/** , ./web/x.ts,src/a/** '), ['src/a/**', 'web/x.ts'], '앞뒤 공백 · ./ · 중복 정리');
  assert.deepEqual(parseTouches(['src/a/**', 'lib/b.ts']), ['src/a/**', 'lib/b.ts'], '목록도 받는다(API)');
  const w = world();
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  try {
    assert.throws(() => createTask(w.db, { project: 'demo', title: 'x', body: 'b', touches: many.join(',') }, 'test'), /20개/);
    assert.throws(() => createTask(w.db, { project: 'demo', title: 'y', body: 'b', touches: '../up/**' }, 'test'), /저장소 밖/);
    const home = w.db.home;
    let r = iris(home, ['task', 'add', '--project', 'demo', 'z', '--body', 'b', '--touches', many.join(',')]);
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /20개/);
    r = iris(home, ['task', 'add', '--project', 'demo', 'z', '--body', 'b', '--touches', dup.join(',')]);
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /20개/);
    r = iris(home, ['task', 'add', '--project', 'demo', 'z', '--body', 'b', '--touches', '../x']);
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /저장소 밖/);
    const { port } = await app.listen();
    const call = (method: string, path: string, body: unknown) => fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await call('POST', '/api/tasks', { project: 'demo', title: 'api', body: 'b', touches: '../x' })).status, 400);
    assert.equal((await call('POST', '/api/tasks', { project: 'demo', title: 'api', body: 'b', touches: many })).status, 400);
    assert.equal((await call('POST', '/api/tasks', { project: 'demo', title: 'api', body: 'b', touches: dup })).status, 400, '같은 글롭 21개도 거절');
    const ok = await call('POST', '/api/tasks', { project: 'demo', title: 'api', body: 'b', touches: ['src/a/**'] });
    assert.equal(ok.status, 200);
    const id = (await ok.json()).task.id;
    assert.deepEqual(getTask(w.db, id).flags.touches, ['src/a/**']);
    // 편집: 아직 시작하지 않은 대기열 작업의 고칠 영역을 바꾸고(PATCH) · 지운다(none).
    assert.equal((await call('PATCH', `/api/tasks/${id}`, { touches: '../x' })).status, 400);
    assert.equal((await call('PATCH', `/api/tasks/${id}`, { touches: 'web/**, src/b.ts' })).status, 200);
    assert.deepEqual(getTask(w.db, id).flags.touches, ['web/**', 'src/b.ts']);
    r = iris(home, ['task', 'show', id]);
    assert.match(r.out, /고칠 영역: web\/\*\*, src\/b\.ts/);
    assert.deepEqual(JSON.parse(iris(home, ['task', 'show', id, '--json']).stdout).touches, ['web/**', 'src/b.ts']);
    r = iris(home, ['task', 'edit', id, '--touches', 'none']);
    assert.equal(r.code, 0, r.out);
    assert.equal(getTask(w.db, id).flags.touches, undefined);
    // 대기열 작업에서 제목 같은 다른 칸은 여전히 예정 작업만 고친다.
    assert.throws(() => editPlannedTask(w.db, id, { title: '새 제목' }, 'test'), /예정 상태/);
    // 예정 작업: --touches로 올리고 task ready에서 바꾼다.
    const p = createTask(w.db, { project: 'demo', title: '예정', planned: true, touches: 'src/p/**' }, 'test').task;
    assert.deepEqual(p.flags.touches, ['src/p/**']);
    readyTask(w.db, p.id, { body: 'b', touches: 'src/q/**' }, 'test');
    assert.deepEqual(getTask(w.db, p.id).flags.touches, ['src/q/**']);
  } finally {
    await app.close();
    w.cleanup();
  }
});

test('④ 지시서 맨 위쪽의 touches: 줄을 고칠 영역으로 읽음 — 사람이 준 --touches가 먼저', async () => {
  const script = fake({ work: [{ write: { 'out.txt': '1' } }] });
  const w = world({ verify: ['true'] }, {
    'README.md': 'hello\n',
    'one.md': `# 하나\n\ntouches: src/a/**, src/b.ts\n\n${script}\n`,
    'two.md': `# 둘\ntouches: src/z/**\n${script}\n`,
    'late.md': `# 늦은 줄\n${'\n'.repeat(25)}touches: src/late/**\n${script}\n`,
    'cli.md': `# CLI로 올림\ntouches: src/c/**\n${script}\n`,
    'edit.md': `# 편집으로 지움\ntouches: src/e/**\n${script}\n`,
    'ready.md': `# 예정에서 넘김\ntouches: src/r/**\n${script}\n`,
    'none.md': `# 없음으로 올림\ntouches: src/n/**\n${script}\n`,
    'null.md': `# null로 올림(API)\ntouches: src/u/**\n${script}\n`,
  });
  try {
    const one = createTask(w.db, { project: 'demo', brief: 'one.md' }, 'test').task;
    const two = createTask(w.db, { project: 'demo', brief: 'two.md', touches: 'lib/**' }, 'test').task;
    const late = createTask(w.db, { project: 'demo', brief: 'late.md' }, 'test').task;
    // 사람이 "없음"(none)으로 정한 것도 사람의 지정이다 — 지시서의 touches: 줄을 다시 싣지 않는다(만들 때 · 편집 · 예정에서 넘길 때).
    const none = createTask(w.db, { project: 'demo', brief: 'none.md', touches: 'none' }, 'test').task;
    const edited = createTask(w.db, { project: 'demo', brief: 'edit.md', touches: 'lib/**' }, 'test').task;
    editPlannedTask(w.db, edited.id, { touches: 'none' }, 'test');
    const planned = createTask(w.db, { project: 'demo', title: '예정', planned: true }, 'test').task;
    readyTask(w.db, planned.id, { brief: 'ready.md', touches: 'none' }, 'test');
    const viaCli = JSON.parse(iris(w.db.home, ['task', 'add', '--project', 'demo', '--brief', 'cli.md', '--touches', 'none', '--json']).stdout).task.id;
    const viaNull = createTask(w.db, { project: 'demo', brief: 'null.md', touches: null }, 'test').task.id; // API의 touches: null도 지움 지정
    await w.engine.drain();
    assert.equal(new Set([none.id, edited.id, planned.id, viaCli, viaNull, one.id, two.id, late.id]).size, 8, '서로 다른 작업');
    for (const id of [none.id, edited.id, planned.id, viaCli, viaNull]) {
      assert.ok(getTask(w.db, id).flags.brief_sha, `지시서를 읽었다: ${id}`);
      assert.ok(!Array.isArray(getTask(w.db, id).flags.touches), `none으로 정한 작업에 지시서 값이 실리지 않는다: ${id}`);
    }
    assert.deepEqual(getTask(w.db, one.id).flags.touches, ['src/a/**', 'src/b.ts']);
    assert.equal(getTask(w.db, one.id).flags.touches_from, 'brief');
    assert.deepEqual(getTask(w.db, two.id).flags.touches, ['lib/**'], '사람이 준 것이 먼저');
    assert.equal(getTask(w.db, late.id).flags.touches, undefined, '첫 20줄 밖의 줄은 읽지 않음');
    // 함수: 첫 20줄 · 쉼표 · 앞뒤 공백 · 대소문자 무관한 머리말. 잘못된 값은 버리고 까닭을 돌려준다.
    assert.deepEqual(briefTouches('# t\nTouches:  a/** ,b.ts\n').touches, ['a/**', 'b.ts']);
    assert.equal(briefTouches('# t\nbody').touches, null);
    const bad = briefTouches('touches: ../x');
    assert.equal(bad.touches, null);
    assert.match(bad.error!, /저장소 밖/);
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── A: 미리 알려 준 영역 ─────────────────────────

const held = (w: World, title: string, hold: string, o: { touches?: string; priority?: number; file?: string } = {}) =>
  createTask(w.db, { project: 'demo', title, body: fake({ work: [{ hold, write: { [o.file ?? `${title}.txt`]: '1' } }] }), touches: o.touches, priority: o.priority }, 'test').task;

test('① ② 영역이 겹치는 두 작업은 같이 돌지 않음(먼저 만든 쪽 먼저) · 겹치지 않는 작업은 같이 돎 · 큐 멈춤 사유와 엉키지 않음 · 앞 작업이 끝나면 풀림', async () => {
  const w = world({ verify: ['true'] });
  const hold = join(tmp('hold'), 'go');
  try {
    updateSettings(w.db, { max_parallel: 5 }, 'test');
    const a = held(w, 'a', hold, { touches: 'src/a/**' });
    // b는 나중에 만들었지만 우선순위가 높아 틱이 먼저 본다 — 그래도 겹치는 a(먼저 만듦 · 아직 시작 전)가 먼저다.
    const b = held(w, 'b', hold, { touches: 'src/a/x.ts', priority: 5 });
    const c = held(w, 'c', hold, { touches: 'src/c/**' });
    const d = held(w, 'd', hold);
    await w.engine.tick();
    assert.equal(getTask(w.db, a.id).status, 'running');
    assert.equal(getTask(w.db, b.id).status, 'queued', '겹치는 b는 기다린다');
    assert.equal(getTask(w.db, c.id).status, 'running', '겹치지 않는 작업은 같이 돈다');
    assert.equal(getTask(w.db, d.id).status, 'running', '고칠 영역이 없는 작업은 지금과 같다');
    assert.equal(getTask(w.db, b.id).status_reason, `겹치는 영역(src/a/x.ts)을 고치는 ${a.id}가 끝나기를 기다림 — 30분 기다려도 끝나지 않으면 같이 시작`);
    const bl = rootBlocker(w.db, b.id)!;
    assert.equal(bl.kind, 'overlap');
    assert.match(bl.text, new RegExp(`겹치는 영역\\(src/a/x\\.ts\\)을 고치는 ${a.id}`));
    const js = JSON.parse(iris(w.db.home, ['status', '--json']).stdout);
    assert.ok(js.stalled.some((g: any) => g.blocker.kind === 'overlap' && g.tasks.includes(b.id)));
    assert.equal(js.overlap_waiting, 1);
    assert.match(iris(w.db.home, ['status']).stdout, /고치는 파일이 겹치는 작업을 기다리는 작업 1개\(영역 1 · 같은 파일 0\)/);
    // 틱마다 사건을 쌓지 않고, 큐 멈춤 머리말이 붙었다 떨어져도 같은 사유라 새 사건이 없다.
    await w.engine.tick();
    await w.engine.tick();
    assert.equal(events(w, 'task.overlap', b.id).length, 1);
    assert.equal(events(w, 'task.overlap', b.id)[0].data.with, a.id);
    pauseQueue(w.db, { actor: 'user:cli' });
    await w.engine.tick();
    assert.match(getTask(w.db, b.id).status_reason, /^큐 멈춤 · 겹치는 영역/);
    resumeQueue(w.db, { actor: 'user:cli' });
    await w.engine.tick();
    assert.equal(getTask(w.db, b.id).status_reason, `겹치는 영역(src/a/x.ts)을 고치는 ${a.id}가 끝나기를 기다림 — 30분 기다려도 끝나지 않으면 같이 시작`);
    assert.equal(events(w, 'task.overlap', b.id).length, 1);
    writeFileSync(hold, '1');
    await w.engine.drain();
    for (const t of [a, b, c, d]) assert.equal(getTask(w.db, t.id).status, 'done', t.title);
    const started = (id: string) => listEvents(w.db, { limit: 5000 }).filter((e: any) => e.task_id === id && e.type === 'task.status' && e.data?.to?.status === 'running').map((e: any) => e.id);
    const doneAt = listEvents(w.db, { limit: 5000 }).find((e: any) => e.task_id === a.id && e.type === 'task.status' && e.data?.to?.status === 'done')!.id;
    assert.ok(Math.min(...started(b.id)) > doneAt, 'b는 a가 끝난 뒤에 시작');
  } finally {
    writeFileSync(hold, '1');
    w.cleanup();
  }
});

test('② 앞선 작업이 취소되면 풀림 · --after로 건 순서와 함께 걸려도 둘 다 풀려야 시작', async () => {
  const w = world({ verify: ['true'] });
  const hold = join(tmp('hold'), 'go');
  try {
    const a = held(w, 'a', hold, { touches: 'src/**' });
    const b = held(w, 'b', hold, { touches: 'src/x.ts' });
    await w.engine.tick();
    assert.equal(getTask(w.db, a.id).status, 'running');
    assert.equal(getTask(w.db, b.id).status, 'queued');
    cancelTask(w.db, a.id, '시험: 취소', 'test', { confirmed: true });
    await until(w, 'b 시작', () => getTask(w.db, b.id).status === 'running' || getTask(w.db, b.id).status === 'done');
    // --after로 b를 기다리는 c(영역도 겹침): b가 끝나야 시작한다 — 앞 작업 대기가 먼저 보인다.
    const c = createTask(w.db, { project: 'demo', title: 'c', body: fake({ work: [{ write: { 'c.txt': '1' } }] }), touches: 'src/**', after: b.id }, 'test').task;
    await w.engine.tick();
    assert.equal(getTask(w.db, c.id).status, 'queued');
    assert.equal(rootBlocker(w.db, c.id)!.task_id, b.id, '앞 작업(b)이 원인');
    writeFileSync(hold, '1');
    await w.engine.drain();
    assert.equal(getTask(w.db, b.id).status, 'done');
    assert.equal(getTask(w.db, c.id).status, 'done');
  } finally {
    writeFileSync(hold, '1');
    w.cleanup();
  }
});

test('③ 앞선 작업이 확인 필요로 오래 서면(stale_inbox_min, 0이면 60분) 기다리지 않고 시작하고 task.overlap_waived가 남음', async () => {
  // a는 보호 경로를 바꿔 검증 앞에서 확인 필요(보호 경로 승인)로 선다 — 이미 시작한 작업이다.
  const w = world({ verify: ['true'], protected: ['prot/**'] });
  try {
    const a = createTask(w.db, { project: 'demo', title: 'a', body: fake({ work: [{ write: { 'prot/x.txt': '1' } }] }), touches: 'prot/**' }, 'test').task;
    await until(w, 'a 확인 필요', () => getTask(w.db, a.id).status === 'needs_user');
    const b = createTask(w.db, { project: 'demo', title: 'b', body: fake({ work: [{ write: { 'b.txt': '1' } }] }), touches: 'prot/y.txt' }, 'test').task;
    await w.engine.tick();
    assert.equal(getTask(w.db, b.id).status, 'queued', '확인 필요로 막 선 앞 작업은 기다린다');
    assert.match(getTask(w.db, b.id).status_reason, /^겹치는 영역\(prot\/y\.txt\)을 고치는 /);
    // stale_inbox_min 0 → 60분: 45분째면 아직 기다리고, 61분째면 시작한다.
    updateSettings(w.db, { stale_inbox_min: 0 }, 'test');
    w.db.run("UPDATE inbox SET created_at = ? WHERE task_id = ? AND status = 'pending'", now() - 45 * 60_000, a.id);
    await w.engine.tick();
    assert.equal(getTask(w.db, b.id).status, 'queued');
    assert.equal(events(w, 'task.overlap_waived', b.id).length, 0);
    w.db.run("UPDATE inbox SET created_at = ? WHERE task_id = ? AND status = 'pending'", now() - 61 * 60_000, a.id);
    await until(w, 'b 끝남', () => getTask(w.db, b.id).status === 'done');
    const waived = events(w, 'task.overlap_waived', b.id);
    assert.equal(waived.length, 1);
    assert.equal(waived[0].data.with, a.id);
    assert.equal(getTask(w.db, a.id).status, 'needs_user');
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── B: 알려 주지 않은 겹침 ─────────────────────────

const TEN = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join('\n') + '\n';
const edit = (line: number, text: string) => TEN.split('\n').map((l, i) => (i === line - 1 ? text : l)).join('\n');

/** a: 첫 줄을 바꾸고 리뷰에서 hold로 멈춤. b: 작업에서 holdB로 멈췄다가 끝 줄(또는 다른 파일)을 바꿈. */
async function scenario(w: World, bFile: 'shared.txt' | 'other.txt', mergePolicy: 'auto' | 'approval') {
  const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
  updateProject(w.db, 'demo', { reviewer_profile: reviewer.id, merge_policy: mergePolicy }, 'test');
  const dir = tmp('hold');
  const holdA = join(dir, 'a');
  const holdB = join(dir, 'b');
  const a = createTask(w.db, { project: 'demo', title: 'a', body: fake({ work: [{ write: { 'shared.txt': edit(1, 'A') } }], review: [{ hold: holdA, verdict: 'pass' }] }) }, 'test').task;
  const b = createTask(w.db, { project: 'demo', title: 'b', body: fake({ work: [{ hold: holdB, write: { [bFile]: bFile === 'shared.txt' ? edit(10, 'B') : 'other\n' } }], review: [{ verdict: 'pass' }] }) }, 'test').task;
  await until(w, 'a 리뷰 중', () => { const t = getTask(w.db, a.id); return t.stage === 'review' && t.status === 'running'; });
  writeFileSync(holdB, '1');
  return { a, b, holdA, holdB };
}

test('⑥ 같은 파일을 바꾼 두 작업: 늦게 검증에 들어온 쪽은 검증을 돌리지 않고 기다렸다가, 앞선 쪽이 반영된 뒤 그 위로 다시 올려 한 번만 검증 · 반영', async () => {
  const w = world({ verify: ['true'] }, { 'shared.txt': TEN });
  let holdA = '';
  try {
    const s = await scenario(w, 'shared.txt', 'auto');
    holdA = s.holdA;
    const { a, b } = s;
    await until(w, 'b 겹침 대기', () => /^같은 파일/.test(getTask(w.db, b.id).status_reason));
    const tb = getTask(w.db, b.id);
    assert.equal(tb.status, 'queued');
    assert.equal(tb.stage, 'verify');
    assert.equal(tb.status_reason, `같은 파일(shared.txt)을 바꾼 ${a.id}가 먼저 반영되기를 기다림 — 반영되면 그 위로 다시 올려 검증`);
    assert.equal(verifyRuns(w, b.id), 0, '기다리는 동안 검증을 돌리지 않는다');
    const ev = events(w, 'task.overlap', b.id);
    assert.equal(ev.length, 1);
    assert.deepEqual(ev[0].data.files, ['shared.txt']);
    assert.equal(ev[0].data.with, a.id);
    const bl = rootBlocker(w.db, b.id)!;
    assert.equal(bl.kind, 'overlap');
    assert.match(bl.text, /같은 파일\(shared\.txt\)/);
    await w.engine.tick();
    assert.equal(events(w, 'task.overlap', b.id).length, 1, '틱마다 쌓지 않는다');
    writeFileSync(holdA, '1');
    await w.engine.drain();
    assert.equal(getTask(w.db, a.id).status, 'done');
    assert.equal(getTask(w.db, b.id).status, 'done');
    // 검증은 각각 한 번 — 겹침이 없을 때(아래 대조)보다 한 번 적다.
    assert.equal(verifyRuns(w, a.id), 1);
    assert.equal(verifyRuns(w, b.id), 1);
    const rebase = w.db.all("SELECT * FROM evidence WHERE task_id = ? AND kind = 'rebase' AND passed = 1", b.id);
    assert.equal(rebase.length, 1, 'a가 반영된 기준 위로 다시 올림');
    const verified = w.db.get("SELECT revision FROM evidence WHERE task_id = ? AND kind = 'verify'", b.id)!.revision;
    assert.equal(verified, getTask(w.db, b.id).merged_sha, '다시 올린 커밋을 검증하고 그것을 반영');
  } finally {
    if (holdA) writeFileSync(holdA, '1');
    w.cleanup();
  }
});

test('⑥ 대조: 바꾼 파일이 겹치지 않으면 지금처럼 기다리지 않음 — 먼저 반영된 쪽 때문에 다른 쪽이 검증을 다시 탄다(합 3번)', async () => {
  const w = world({ verify: ['true'] }, { 'shared.txt': TEN });
  let holdA = '';
  try {
    const s = await scenario(w, 'other.txt', 'auto');
    holdA = s.holdA;
    const { a, b } = s;
    await until(w, 'b 검증', () => verifyRuns(w, b.id) >= 1);
    assert.equal(events(w, 'task.overlap', b.id).length, 0);
    writeFileSync(holdA, '1');
    await w.engine.drain();
    assert.equal(getTask(w.db, a.id).status, 'done');
    assert.equal(getTask(w.db, b.id).status, 'done');
    assert.equal(verifyRuns(w, a.id) + verifyRuns(w, b.id), 3);
  } finally {
    if (holdA) writeFileSync(holdA, '1');
    w.cleanup();
  }
});

test('바뀐 파일이 상한(1,000개)을 넘어 목록이 잘린 작업은 겹침을 놓치지 않게 겹치는 것으로 본다', () => {
  const w = world();
  try {
    const mk = (title: string) => createTask(w.db, { project: 'demo', title, body: 'b' }, 'test').task;
    const a = mk('a');
    const b = mk('b');
    const c = mk('c');
    const many = Array.from({ length: CHANGED_FILES_MAX + 1 }, (_, i) => `gen/f${String(i).padStart(5, '0')}.txt`);
    // 공통 파일은 잘려 나간 1,001번째(gen/f01000.txt)뿐이다.
    const fa = changedFilesFlags(many);
    assert.equal(fa.changed_files.length, CHANGED_FILES_MAX);
    assert.equal(fa.changed_files_more, true);
    assert.equal(changedFilesFlags(['x.txt']).changed_files_more, false);
    const set = (id: string, since: number, flags: object) => w.db.run("UPDATE tasks SET status = 'queued', stage = 'verify', verify_since = ?, flags = ? WHERE id = ?", since, JSON.stringify(flags), id);
    set(a.id, 1000, fa);
    set(b.id, 2000, changedFilesFlags([many[CHANGED_FILES_MAX]!]));
    set(c.id, 3000, changedFilesFlags(['other/only.txt']));
    const ctx = overlapContext(w.db);
    const rb = filesWait(ctx, b.id);
    assert.equal(rb.wait?.with, a.id, '앞선 쪽 목록이 잘렸으면 겹치는 것으로 본다');
    assert.match(overlapReason(rb.wait!), /1,000개를 넘어/);
    assert.equal(filesWait(ctx, a.id).wait, null, '먼저 들어온 쪽은 기다리지 않는다');
    // 늦은 쪽 목록이 잘린 경우도 같다.
    set(a.id, 5000, fa);
    const ctx2 = overlapContext(w.db);
    assert.equal(filesWait(ctx2, a.id).wait?.with, b.id);
    // 둘 다 잘리지 않았고 공통 파일이 없으면 기다리지 않는다.
    assert.equal(filesWait(ctx2, c.id).wait?.with ?? null, null);
  } finally {
    w.cleanup();
  }
});

test('⑦ 앞선 쪽이 확인 필요로 빠지면 늦은 쪽이 기다리지 않고 진행', async () => {
  const w = world({ verify: ['true'] }, { 'shared.txt': TEN });
  let holdA = '';
  try {
    const s = await scenario(w, 'shared.txt', 'approval');
    holdA = s.holdA;
    const { a, b } = s;
    await until(w, 'b 겹침 대기', () => /^같은 파일/.test(getTask(w.db, b.id).status_reason));
    writeFileSync(holdA, '1');
    // a는 리뷰를 통과해 반영 승인을 기다리며(확인 필요) 선다 → b는 기다리지 않고 검증한다.
    await until(w, 'a 확인 필요', () => getTask(w.db, a.id).status === 'needs_user');
    await until(w, 'b 검증', () => verifyRuns(w, b.id) >= 1);
    await w.engine.drain();
    assert.equal(getTask(w.db, a.id).status, 'needs_user');
    assert.equal(getTask(w.db, b.id).status, 'needs_user', 'b도 검증 · 리뷰를 마치고 반영 승인을 기다린다');
    assert.equal(getTask(w.db, b.id).stage, 'merge');
  } finally {
    if (holdA) writeFileSync(holdA, '1');
    w.cleanup();
  }
});

test('⑧ 서로 기다리지 않음: 먼저 검증에 들어온 쪽만 앞선 것 · 이미 시작한 작업끼리는 영역으로 기다리지 않음', () => {
  const w = world();
  try {
    const mk = (title: string, o: Record<string, unknown>) => createTask(w.db, { project: 'demo', title, body: 'b', ...o } as any, 'test').task;
    const x = mk('x', {});
    const y = mk('y', {});
    // 만든 순서를 분명히 한다(같은 밀리초에 만들어질 수 있다).
    w.db.run('UPDATE tasks SET created_at = 1000 WHERE id = ?', x.id);
    w.db.run('UPDATE tasks SET created_at = 2000 WHERE id = ?', y.id);
    const flags = JSON.stringify({ changed_files: ['src/a.ts', 'README.md'] });
    w.db.run("UPDATE tasks SET stage = 'verify', status = 'queued', verify_since = 100, flags = ? WHERE id = ?", flags, x.id);
    w.db.run("UPDATE tasks SET stage = 'verify', status = 'queued', verify_since = 200, flags = ? WHERE id = ?", flags, y.id);
    let ctx = overlapContext(w.db);
    assert.equal(filesWait(ctx, x.id).wait, null, '먼저 들어온 x는 기다리지 않는다');
    assert.equal(filesWait(ctx, y.id).wait?.with, x.id, '늦게 들어온 y만 기다린다');
    assert.deepEqual((filesWait(ctx, y.id).wait as any).files, ['src/a.ts', 'README.md']);
    // 같은 시각이면 id 순서 하나로만 앞선다.
    w.db.run('UPDATE tasks SET verify_since = 100 WHERE id IN (?, ?)', x.id, y.id);
    ctx = overlapContext(w.db);
    const waits = [filesWait(ctx, x.id).wait, filesWait(ctx, y.id).wait].filter(Boolean);
    assert.equal(waits.length, 1);
    // 앞선 쪽이 확인 필요 · 계정 대기 · 작업 단계로 돌아가면 기다리지 않는다.
    for (const [status, stage] of [['needs_user', 'review'], ['waiting', 'verify'], ['queued', 'work']]) {
      w.db.run('UPDATE tasks SET status = ?, stage = ?, verify_since = 100 WHERE id = ?', status, stage, x.id);
      w.db.run('UPDATE tasks SET verify_since = 200 WHERE id = ?', y.id);
      assert.equal(filesWait(overlapContext(w.db), y.id).wait, null, `${status}/${stage}`);
    }
    // 영역: 이미 시작한(실행 기록이 있는) 작업끼리는 둘 다 대기열에 있어도 서로 기다리지 않는다.
    const tf = JSON.stringify({ touches: ['src/**'] });
    w.db.run("UPDATE tasks SET stage = 'work', status = 'queued', flags = ? WHERE id IN (?, ?)", tf, x.id, y.id);
    for (const id of [x.id, y.id]) w.db.run("INSERT INTO runs (id, task_id, stage, attempt, status, started_at) VALUES (?, ?, 'work', 1, 'failed', ?)", `r_${id}`, id, now());
    ctx = overlapContext(w.db);
    assert.equal(touchesWait(ctx, x.id, () => true).wait, null);
    assert.equal(touchesWait(ctx, y.id, () => true).wait, null);
    // 둘 다 시작 전이면 먼저 만든 쪽만 앞선다.
    w.db.run('DELETE FROM runs');
    ctx = overlapContext(w.db);
    assert.equal(touchesWait(ctx, x.id, () => true).wait, null);
    assert.equal(touchesWait(ctx, y.id, () => true).wait?.with, x.id);
    // 먼저 만든 쪽이 앞 작업을 기다려 시작할 수 없으면 늦은 쪽을 막지 않는다(--after와 엇갈려 서로 기다리지 않게).
    assert.equal(touchesWait(ctx, y.id, (id) => id !== x.id).wait, null);
  } finally {
    w.cleanup();
  }
});

test('나누기 지시문은 지시서 맨 위에 touches: 줄을 적으라고 한다', async () => {
  const { splitSection } = await import('../src/engine/prompt.ts');
  assert.match(splitSection('t_x'), /맨 위\(제목 바로 아래 줄\)에 `touches: <글롭>, <글롭>`/);
  assert.match(splitSection('t_x'), /모르면 적지 않는다/);
});
