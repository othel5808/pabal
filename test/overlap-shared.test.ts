// 겹침 줄 세우기 고침: 공용 파일만 겹치면 줄 세우지 않기 · 영역 기다림에 상한 · 넘겨 같이 돌린 수 보이기.
// 판정은 순수 함수(src/core/overlap.ts)로 경계 사례를 고정하고, 엔진은 가짜 실행기의 hold로 동시에 돌려 상태가 될 때까지 틱을 돌린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, fake, tmp, gitIn, type World } from './helpers.ts';
import { addProject, getProject, updateProject } from '../src/core/config.ts';
import { createTask, getTask } from '../src/core/tasks.ts';
import { getSettings, updateSettings } from '../src/core/settings.ts';
import { listEvents } from '../src/core/events.ts';
import { rootBlocker } from '../src/core/blockers.ts';
import { globWithin, overlapContext, parseSharedFiles, sharedOnlyOverlap, touchesWait, overlapReason } from '../src/core/overlap.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function iris(home: string, args: string[]) {
  const env: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete env.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env, input: '' });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}
const events = (w: World, type: string, taskId?: string) => listEvents(w.db, { limit: 5000 }).filter((e: any) => e.type === type && (!taskId || e.task_id === taskId));
async function until(w: World, what: string, cond: () => boolean, timeoutMs = 30_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    await w.engine.tick();
    if (cond()) return;
    if (Date.now() > end) throw new Error(`기다리다 시간 초과: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
const held = (w: World, title: string, hold: string, touches: string) =>
  createTask(w.db, { project: 'demo', title, body: fake({ work: [{ hold, write: { [`${title}.txt`]: '1' } }] }), touches }, 'test').task;
function promptOf(w: World, taskId: string): string {
  const run = w.db.get("SELECT * FROM runs WHERE task_id = ? AND stage = 'work' ORDER BY started_at, attempt LIMIT 1", taskId)!;
  return readFileSync(`${run.log_path}.prompt.txt`, 'utf8');
}

// ───────────────────────── 순수 판정 ─────────────────────────

test('글롭 포함: 겹친 쪽 글롭이 공용 글롭 안에 온전히 들 때만', () => {
  assert.equal(globWithin('README.md', 'README.md'), true, '같은 파일');
  assert.equal(globWithin('src/server/server.ts', 'src/server/**'), true, '폴더 글롭 안의 파일');
  assert.equal(globWithin('src/server/a/**', 'src/server/**'), true, '폴더 글롭 안의 더 좁은 폴더 글롭');
  assert.equal(globWithin('src/core/db.ts', 'src/core/*.ts'), true, '한 층 글롭에 맞는 파일');
  assert.equal(globWithin('docs/a.md', '**/*.md'), true);
  assert.equal(globWithin('src/**', 'src/server/server.ts'), false, '넓은 글롭은 그 안의 공용 파일에 들지 않는다');
  assert.equal(globWithin('src/**', 'src/**/*.ts'), false, '넓은 쪽이 더 넓다');
  assert.equal(globWithin('src/core/*.ts', 'src/core/db.ts'), false);
  assert.equal(globWithin('src/core/a/db.ts', 'src/core/*.ts'), false, '* 는 한 층만');
  assert.equal(globWithin('src/core/*.ts', 'src/core/*.ts'), true, '같은 글롭');
  assert.equal(globWithin('src/core/*', 'src/core/*.ts'), false, '와일드카드 글롭은 같거나 폴더 글롭 안일 때만');
  assert.equal(globWithin('READMEx.md', 'README.md'), false);
  assert.equal(globWithin('src/serverx/a.ts', 'src/server/**'), false, '글자 접두가 아니라 폴더 경계');
});

test('공용 파일뿐인 겹침: 겹친 짝마다 양쪽 글롭이 모두 공용 안이어야', () => {
  const shared = ['README.md', 'src/server/server.ts', 'src/core/db.ts'];
  assert.equal(sharedOnlyOverlap(['README.md', 'src/a/**'], ['README.md', 'src/b/**'], shared), true, '공용만 겹침');
  assert.equal(sharedOnlyOverlap(['README.md', 'src/a/**'], ['README.md', 'src/a/x.ts'], shared), false, '공용이 아닌 겹침이 하나라도 있으면');
  assert.equal(sharedOnlyOverlap(['src/**'], ['src/server/server.ts'], shared), false, '넓은 글롭이 공용 파일을 품는 것만으로는 아니다');
  assert.equal(sharedOnlyOverlap(['src/server/server.ts'], ['src/**'], shared), false, '순서를 바꿔도');
  assert.equal(sharedOnlyOverlap(['README.md'], ['README.md'], []), false, '공용 목록이 비면 언제나 아니다');
  assert.equal(sharedOnlyOverlap(['src/a/**'], ['src/b/**'], shared), false, '겹침이 없으면 아니다(기다릴 일이 없다)');
  assert.equal(sharedOnlyOverlap(['src/server/**'], ['src/server/server.ts'], ['src/server/**']), true, '공용 글롭이 폴더면 그 안끼리');
});

test('공용 파일 값 검사: 저장소 안 상대 경로 · none은 비움 · 저장소 밖 거절', () => {
  assert.deepEqual(parseSharedFiles('README.md, ./src/core/db.ts,README.md'), ['README.md', 'src/core/db.ts']);
  assert.deepEqual(parseSharedFiles('none'), []);
  assert.deepEqual(parseSharedFiles(''), []);
  assert.deepEqual(parseSharedFiles(['a.ts']), ['a.ts']);
  assert.throws(() => parseSharedFiles('../x'), /공용 파일/);
  assert.throws(() => parseSharedFiles('/etc/passwd'), /공용 파일/);
});

test('판정: 공용만 겹치면 넘김(shared) · 상한이 지나면 넘김(cap) · 상한 0은 끝까지 · 남은 분을 사유에', () => {
  const w = world();
  try {
    const mk = (title: string, touches: string[], created: number) => {
      const t = createTask(w.db, { project: 'demo', title, body: 'b' } as any, 'test').task;
      w.db.run('UPDATE tasks SET created_at = ?, flags = ? WHERE id = ?', created, JSON.stringify({ touches }), t.id);
      return t;
    };
    const x = mk('x', ['README.md', 'src/a/**'], 1000);
    const y = mk('y', ['README.md', 'src/b/**'], 2000);
    const z = mk('z', ['src/a/x.ts'], 3000);
    const at = 10_000_000;
    // 공용 목록이 없으면 지금처럼 기다린다.
    assert.equal(touchesWait(overlapContext(w.db, at), y.id, () => true).wait?.with, x.id);
    updateProject(w.db, 'demo', { shared_files: 'README.md' }, 'test');
    let ctx = overlapContext(w.db, at);
    let r = touchesWait(ctx, y.id, () => true);
    assert.equal(r.wait, null, '공용 파일만 겹치면 기다리지 않는다');
    assert.deepEqual(r.passed, [{ with: x.id, why: 'shared', globs: ['README.md'] }]);
    // 공용이 아닌 겹침(src/a/**)은 기다린다 — 기다리기 시작한 때가 없으면 지금부터 센다.
    r = touchesWait(ctx, z.id, () => true);
    assert.equal(r.wait?.with, x.id);
    assert.equal((r.wait as any).until, at + 30 * 60_000, '기본 상한 30분');
    assert.match(overlapReason(r.wait!, at + 18 * 60_000), /12분 뒤 기다리지 않고 시작/);
    // 기다리기 시작한 지 30분이 지나면 넘긴다.
    w.db.run('UPDATE tasks SET flags = ? WHERE id = ?', JSON.stringify({ touches: ['src/a/x.ts'], overlap_wait_since: at - 30 * 60_000 }), z.id);
    ctx = overlapContext(w.db, at);
    r = touchesWait(ctx, z.id, () => true);
    assert.equal(r.wait, null);
    assert.deepEqual(r.passed, [{ with: x.id, why: 'cap', globs: ['src/a/x.ts'] }]);
    // 상한 0이면 끝까지 기다리고 사유에 넘어가는 때가 없다.
    updateSettings(w.db, { overlap_wait_max_min: 0 }, 'test');
    ctx = overlapContext(w.db, at);
    r = touchesWait(ctx, z.id, () => true);
    assert.equal(r.wait?.with, x.id);
    assert.equal((r.wait as any).until, undefined);
    assert.doesNotMatch(overlapReason(r.wait!, at), /뒤 기다리지 않고/);
  } finally {
    w.cleanup();
  }
});

test('설정 값 검사: overlap_wait_max_min 기본 30 · 0~1440 정수', () => {
  const w = world();
  try {
    assert.equal(getSettings(w.db).overlap_wait_max_min, 30);
    assert.throws(() => updateSettings(w.db, { overlap_wait_max_min: -1 }, 'test'), /overlap_wait_max_min/);
    assert.throws(() => updateSettings(w.db, { overlap_wait_max_min: 1.5 }, 'test'), /overlap_wait_max_min/);
    assert.equal(updateSettings(w.db, { overlap_wait_max_min: 0 }, 'test').overlap_wait_max_min, 0);
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── 엔진에서 실제로 ─────────────────────────

test('(가)(라)(마) 공용 파일만 겹치는 두 작업은 같이 시작 · 사정 문단 · 사건 · task show · status', async () => {
  const w = world({ verify: ['true'] });
  const hold = join(tmp('hold'), 'go');
  try {
    updateSettings(w.db, { max_parallel: 5 }, 'test');
    // 명령으로 공용 파일을 정한다 — 사건으로 남는다.
    const set = iris(w.db.home, ['project', 'set', 'demo', '--shared-files', 'README.md,src/core/db.ts']);
    assert.equal(set.code, 0, set.out);
    assert.deepEqual(getProject(w.db, w.project.id)!.shared_files, ['README.md', 'src/core/db.ts']);
    assert.ok(events(w, 'project.updated').some((e: any) => e.data?.changes?.shared_files));
    const a = held(w, 'a', hold, 'README.md, src/a/**');
    const b = held(w, 'b', hold, 'README.md, src/b/**');
    await w.engine.tick();
    assert.equal(getTask(w.db, a.id).status, 'running');
    assert.equal(getTask(w.db, b.id).status, 'running', '공용 파일만 겹치면 같이 시작');
    const ev = events(w, 'task.overlap_passed', b.id);
    assert.equal(ev.length, 1);
    assert.equal(ev[0].data.with, a.id);
    assert.equal(ev[0].data.why, 'shared');
    await until(w, 'b 지시 기록', () => w.db.get("SELECT 1 FROM runs WHERE task_id = ? AND stage = 'work'", b.id) !== undefined);
    const p = promptOf(w, b.id);
    assert.match(p, new RegExp(`${a.id}.*README\\.md`), '어느 작업이 어느 파일을 같이 고치는지');
    assert.match(p, /고치는 범위를 작게/);
    assert.match(p, /최신 기준에 맞춰 다시/);
    assert.doesNotMatch(promptOf(w, a.id), /같이 고치는 중/, '먼저 시작한 쪽에는 붙이지 않는다');
    const show = iris(w.db.home, ['task', 'show', b.id]).stdout;
    assert.match(show, new RegExp(`${a.id}와 같은 파일\\(README\\.md\\)을 같이 고침 — 공용 파일`));
    writeFileSync(hold, '1');
    await w.engine.drain();
    assert.equal(getTask(w.db, b.id).status, 'done');
    const st = iris(w.db.home, ['status']).stdout;
    assert.match(st, /최근 7일 고칠 영역 표시를 넘겨 같이 돌린 작업 1개\(공용 파일 1 · 상한 0\) — 그 가운데 반영 때 어긋나 다시 작업 0개/);
    const js = JSON.parse(iris(w.db.home, ['status', '--json']).stdout);
    assert.deepEqual(js.overlap_passed, { shared: 1, cap: 0, total: 1, reworked: 0 });
  } finally {
    writeFileSync(hold, '1');
    w.cleanup();
  }
});

test('(나)(다) 공용이 아닌 겹침은 기다리다가 상한이 지나면 시작 · 상한 0이면 끝까지 · 사유에 남은 분', async () => {
  const w = world({ verify: ['true'] });
  const hold = join(tmp('hold'), 'go');
  try {
    updateSettings(w.db, { max_parallel: 5 }, 'test');
    updateProject(w.db, 'demo', { shared_files: ['README.md'] }, 'test');
    const a = held(w, 'a', hold, 'src/a/**');
    const b = held(w, 'b', hold, 'src/a/x.ts, README.md');
    await w.engine.tick();
    assert.equal(getTask(w.db, b.id).status, 'queued');
    const since = getTask(w.db, b.id).flags.overlap_wait_since;
    assert.equal(typeof since, 'number', '기다리기 시작한 때를 적어 둔다(서버를 다시 띄워도 이어진다)');
    assert.match(getTask(w.db, b.id).status_reason, /30분 기다려도 끝나지 않으면 같이 시작/);
    assert.match(rootBlocker(w.db, b.id)!.text, /\d+분 뒤 기다리지 않고 시작/);
    // 상한 0이면 아무리 오래 기다려도 그대로.
    updateSettings(w.db, { overlap_wait_max_min: 0 }, 'test');
    w.db.run('UPDATE tasks SET flags = json_set(flags, \'$.overlap_wait_since\', ?) WHERE id = ?', since - 10 * 24 * 60 * 60_000, b.id);
    await w.engine.tick();
    await w.engine.tick();
    assert.equal(getTask(w.db, b.id).status, 'queued', '상한 0이면 끝까지 기다린다');
    assert.doesNotMatch(getTask(w.db, b.id).status_reason, /같이 시작/);
    assert.equal(events(w, 'task.overlap_passed', b.id).length, 0);
    // 상한 30분 · 기다린 지 31분 → 시작.
    updateSettings(w.db, { overlap_wait_max_min: 30 }, 'test');
    w.db.run('UPDATE tasks SET flags = json_set(flags, \'$.overlap_wait_since\', ?) WHERE id = ?', Date.now() - 31 * 60_000, b.id);
    await until(w, 'b 시작', () => getTask(w.db, b.id).status === 'running');
    assert.equal(getTask(w.db, a.id).status, 'running');
    const ev = events(w, 'task.overlap_passed', b.id);
    assert.equal(ev.length, 1);
    assert.equal(ev[0].data.why, 'cap');
    assert.equal(ev[0].data.with, a.id);
    await until(w, 'b 지시 기록', () => w.db.get("SELECT 1 FROM runs WHERE task_id = ? AND stage = 'work'", b.id) !== undefined);
    assert.match(promptOf(w, b.id), new RegExp(`${a.id}.*src/a/x\\.ts`));
    assert.match(iris(w.db.home, ['task', 'show', b.id]).stdout, /같이 고침 — 30분 넘게 기다려 상한이 지남/);
    writeFileSync(hold, '1');
    await w.engine.drain();
    assert.match(iris(w.db.home, ['status']).stdout, /넘겨 같이 돌린 작업 1개\(공용 파일 0 · 상한 1\)/);
  } finally {
    writeFileSync(hold, '1');
    w.cleanup();
  }
});

test('넘긴 일이 없으면 status에 그 줄을 내지 않는다', () => {
  const w = world();
  try {
    assert.doesNotMatch(iris(w.db.home, ['status']).stdout, /넘겨 같이 돌린/);
  } finally {
    w.cleanup();
  }
});

test('실행 슬롯이 다 찬 동안에도 영역 기다림이 시작된 때를 적는다', async () => {
  const w = world({ verify: ['true'] });
  const hold = join(tmp('hold'), 'go');
  try {
    updateSettings(w.db, { max_parallel: 1 }, 'test');
    const a = held(w, 'a', hold, 'src/a/**');
    await until(w, 'a 시작', () => getTask(w.db, a.id).status === 'running');
    const b = held(w, 'b', hold, 'src/a/x.ts');
    await w.engine.tick();
    assert.equal(getTask(w.db, b.id).status, 'queued');
    assert.equal(typeof getTask(w.db, b.id).flags.overlap_wait_since, 'number', '슬롯과 무관하게 기다리기 시작한 때를 적는다');
    assert.equal(events(w, 'task.overlap_passed', b.id).length, 0);
  } finally {
    writeFileSync(hold, '1');
    await w.engine.drain();
    w.cleanup();
  }
});

test('같은 틱에서 앞 작업이 마지막 슬롯을 잡아도 뒤 작업의 영역 기다림 시작 때를 적는다', async () => {
  const w = world({ verify: ['true'] });
  const hold = join(tmp('hold'), 'go');
  try {
    updateSettings(w.db, { max_parallel: 1 }, 'test');
    const a = held(w, 'a', hold, 'src/a/**');
    const b = held(w, 'b', hold, 'src/a/x.ts');
    await w.engine.tick();
    assert.equal(getTask(w.db, a.id).status, 'running');
    assert.equal(getTask(w.db, b.id).status, 'queued');
    assert.equal(typeof getTask(w.db, b.id).flags.overlap_wait_since, 'number', '슬롯이 이 틱에서 찼어도 기다리기 시작한 때를 적는다');
  } finally {
    writeFileSync(hold, '1');
    await w.engine.drain();
    w.cleanup();
  }
});

test('실행 슬롯이 다 찬 동안 올린 --brief 작업도 지시서의 touches: 줄로 기다리기 시작한 때를 적는다 — 본문은 시작할 때 최신 것으로 읽는다', async () => {
  const hold = join(tmp('hold'), 'go');
  const script = fake({ work: [{ hold, write: { 'b.txt': '1' } }] });
  const w = world({ verify: ['true'] }, { 'README.md': 'hello\n', 'b.md': `# 비\ntouches: src/a/x.ts\n\n옛 본문\n${script}\n` });
  try {
    updateSettings(w.db, { max_parallel: 1 }, 'test');
    const a = held(w, 'a', hold, 'src/a/**');
    await until(w, 'a 시작', () => getTask(w.db, a.id).status === 'running');
    const b = createTask(w.db, { project: 'demo', brief: 'b.md' }, 'test').task;
    await w.engine.tick();
    assert.equal(getTask(w.db, b.id).status, 'queued');
    assert.equal(typeof getTask(w.db, b.id).flags.overlap_wait_since, 'number', '슬롯이 찬 동안에도 지시서의 영역으로 기다리기 시작한 때를 적는다');
    assert.equal(getTask(w.db, b.id).flags.brief_sha, undefined, '기다리는 동안 지시서 본문을 확정하지 않는다');
    assert.equal(getTask(w.db, b.id).flags.touches, undefined, '기다리는 동안 읽은 영역도 싣지 않는다');
    assert.doesNotMatch(getTask(w.db, b.id).body ?? '', /옛 본문/);
    // 기다리는 사이 기준 브랜치의 지시서가 바뀐다.
    writeFileSync(join(w.repo, 'b.md'), `# 비\ntouches: src/a/x.ts\n\n새 본문\n${script}\n`);
    gitIn(w.repo, 'commit', '-q', '-am', '지시서 고침');
    // 슬롯을 늘리면 이미 기다린 시간이 상한에 든다.
    w.db.run('UPDATE tasks SET flags = json_set(flags, \'$.overlap_wait_since\', ?) WHERE id = ?', Date.now() - 31 * 60_000, b.id);
    updateSettings(w.db, { max_parallel: 2 }, 'test');
    await until(w, 'b 시작', () => getTask(w.db, b.id).status === 'running');
    assert.equal(events(w, 'task.overlap_passed', b.id)[0]?.data.why, 'cap');
    assert.match(getTask(w.db, b.id).body, /새 본문/, '시작할 때 최신 지시서 본문을 읽는다');
    assert.deepEqual(getTask(w.db, b.id).flags.touches, ['src/a/x.ts']);
    assert.match(promptOf(w, b.id), /새 본문/);
    assert.doesNotMatch(promptOf(w, b.id), /옛 본문/);
  } finally {
    writeFileSync(hold, '1');
    await w.engine.drain();
    w.cleanup();
  }
});

test('실행 슬롯이 남아도 영역으로 기다리는 --brief 작업은 본문을 확정하지 않는다 — 시작할 때 최신 지시서로 돈다', async () => {
  const hold = join(tmp('hold'), 'go');
  const script = fake({ work: [{ hold, write: { 'b.txt': '1' } }] });
  const w = world({ verify: ['true'] }, { 'README.md': 'hello\n', 'b.md': `# 비\ntouches: src/a/x.ts\n\n옛 본문\n${script}\n` });
  try {
    updateSettings(w.db, { max_parallel: 5 }, 'test');
    const a = held(w, 'a', hold, 'src/a/**');
    await until(w, 'a 시작', () => getTask(w.db, a.id).status === 'running');
    const b = createTask(w.db, { project: 'demo', brief: 'b.md' }, 'test').task;
    await w.engine.tick();
    await w.engine.tick();
    assert.equal(getTask(w.db, b.id).status, 'queued');
    assert.match(getTask(w.db, b.id).status_reason ?? '', /a|src\/a/, '지시서의 영역으로 기다린다');
    assert.equal(typeof getTask(w.db, b.id).flags.overlap_wait_since, 'number');
    assert.equal(getTask(w.db, b.id).flags.brief_sha, undefined, '기다리는 동안 지시서 본문을 확정하지 않는다');
    assert.doesNotMatch(getTask(w.db, b.id).body ?? '', /옛 본문/);
    // 뿌리 원인(iris status)도 엔진처럼 지시서의 영역을 임시로 읽어 같은 겹침 대기와 남은 분을 보인다.
    const rb = rootBlocker(w.db, b.id)!;
    assert.equal(rb.kind, 'overlap', `엔진과 같은 대기 사유: ${rb.text}`);
    assert.equal(rb.overlap?.with, a.id);
    assert.match(rb.text, /\d+분 뒤 기다리지 않고 시작/);
    assert.equal(getTask(w.db, b.id).flags.brief_sha, undefined, '뿌리 원인을 구해도 지시서 본문을 확정하지 않는다');
    assert.equal(getTask(w.db, b.id).flags.touches, undefined, '뿌리 원인을 구해도 영역을 저장하지 않는다');
    writeFileSync(join(w.repo, 'b.md'), `# 비\ntouches: src/a/x.ts\n\n새 본문\n${script}\n`);
    gitIn(w.repo, 'commit', '-q', '-am', '지시서 고침');
    w.db.run('UPDATE tasks SET flags = json_set(flags, \'$.overlap_wait_since\', ?) WHERE id = ?', Date.now() - 31 * 60_000, b.id);
    await until(w, 'b 시작', () => getTask(w.db, b.id).status === 'running');
    assert.equal(events(w, 'task.overlap_passed', b.id)[0]?.data.why, 'cap');
    assert.match(getTask(w.db, b.id).body, /새 본문/);
    assert.match(promptOf(w, b.id), /새 본문/);
    assert.doesNotMatch(promptOf(w, b.id), /옛 본문/);
  } finally {
    writeFileSync(hold, '1');
    await w.engine.drain();
    w.cleanup();
  }
});

test('실행 슬롯이 다 찬 동안 영역 겹침이 풀리면 기다리기 시작한 때를 지운다 — 뒤에 다시 겹치면 새로 센다', async () => {
  const w = world({ verify: ['true'] });
  const hold = join(tmp('hold'), 'go');
  try {
    updateSettings(w.db, { max_parallel: 1 }, 'test');
    const a = held(w, 'a', hold, 'src/a/**');
    await until(w, 'a 시작', () => getTask(w.db, a.id).status === 'running');
    const b = held(w, 'b', hold, 'src/a/x.ts');
    const longAgo = Date.now() - 31 * 60_000;
    w.db.run('UPDATE tasks SET flags = json_set(flags, \'$.overlap_wait_since\', ?) WHERE id = ?', longAgo, b.id);
    w.db.run('UPDATE tasks SET flags = json_set(flags, \'$.touches\', json(?)) WHERE id = ?', JSON.stringify(['src/b/**']), b.id);
    await w.engine.tick();
    assert.equal(getTask(w.db, b.id).status, 'queued', '슬롯이 다 참');
    assert.equal(getTask(w.db, b.id).flags.overlap_wait_since ?? null, null, '겹침이 풀리면 지난 기다림 시각을 지운다');
    w.db.run('UPDATE tasks SET flags = json_set(flags, \'$.touches\', json(?)) WHERE id = ?', JSON.stringify(['src/a/y.ts']), b.id);
    await w.engine.tick();
    const since = getTask(w.db, b.id).flags.overlap_wait_since;
    assert.equal(typeof since, 'number');
    assert.ok(since > longAgo + 30 * 60_000, '새 겹침은 처음부터 센다');
    updateSettings(w.db, { max_parallel: 2 }, 'test');
    await w.engine.tick();
    await w.engine.tick();
    assert.equal(getTask(w.db, b.id).status, 'queued', '상한이 지나지 않았으니 기다린다');
    assert.equal(events(w, 'task.overlap_passed', b.id).length, 0);
  } finally {
    writeFileSync(hold, '1');
    await w.engine.drain();
    w.cleanup();
  }
});

test('넘김은 실제로 시작할 때 확정한다 — 동시 수에 막혀 시작하지 못하면 사건 · 표시가 없고 상한을 처음부터 세지 않는다', async () => {
  const w = world({ verify: ['true'] });
  const hold = join(tmp('hold'), 'go');
  try {
    updateSettings(w.db, { max_parallel: 5 }, 'test');
    updateProject(w.db, 'demo', { shared_files: ['README.md'], parallel: 1 }, 'test');
    const a = held(w, 'a', hold, 'README.md, src/a/**');
    await until(w, 'a 시작', () => getTask(w.db, a.id).status === 'running');
    const b = held(w, 'b', hold, 'README.md, src/b/**');
    const c = held(w, 'c', hold, 'src/a/x.ts');
    const longAgo = Date.now() - 31 * 60_000;
    w.db.run('UPDATE tasks SET flags = json_set(flags, \'$.overlap_wait_since\', ?) WHERE id = ?', longAgo, c.id);
    await w.engine.tick();
    await w.engine.tick();
    assert.equal(getTask(w.db, b.id).status, 'queued', '프로젝트 동시 수에 막힘');
    assert.equal(getTask(w.db, c.id).status, 'queued');
    assert.equal(events(w, 'task.overlap_passed', b.id).length, 0, '시작하지 않았으면 넘김 사건이 없다');
    assert.equal(events(w, 'task.overlap_passed', c.id).length, 0);
    assert.equal(getTask(w.db, b.id).flags.overlap_passed, undefined);
    assert.equal(getTask(w.db, c.id).flags.overlap_wait_since, longAgo, '상한으로 넘길 수 있는 동안 기다리기 시작한 때를 지우지 않는다');
    assert.doesNotMatch(iris(w.db.home, ['task', 'show', b.id]).stdout, /같이 고침/);
    assert.doesNotMatch(iris(w.db.home, ['status']).stdout, /넘겨 같이 돌린/);
    updateProject(w.db, 'demo', { parallel: 0 }, 'test');
    await until(w, 'b · c 시작', () => getTask(w.db, b.id).status === 'running' && getTask(w.db, c.id).status === 'running');
    assert.equal(events(w, 'task.overlap_passed', b.id).length, 1);
    assert.equal(events(w, 'task.overlap_passed', c.id)[0]?.data.why, 'cap');
    assert.equal(getTask(w.db, c.id).flags.overlap_wait_since, null, '시작하면 지운다');
  } finally {
    writeFileSync(hold, '1');
    await w.engine.drain();
    w.cleanup();
  }
});

test('project add: 공용 파일 값이 잘못되면 프로젝트를 만들지 않는다', () => {
  const w = world();
  try {
    const dir = tmp('plain');
    assert.throws(() => addProject(w.db, { name: 'bad-shared', path: dir, shared_files: '../x' } as any, 'test'), /공용 파일/);
    assert.equal(w.db.get("SELECT 1 FROM projects WHERE name = 'bad-shared'"), undefined);
  } finally {
    w.cleanup();
  }
});
