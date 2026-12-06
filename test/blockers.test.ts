// 개선 후보 6: 작업이 서 있는 뿌리 원인(rootBlocker)과 상태별 누적 시간(taskTimeline · taskTimes).
// 읽기만 하는 계산이라 엔진을 돌리지 않고 DB의 상태 · 사건 기록을 직접 꾸며 판정을 본다. 임시 홈에서만 돈다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, fake, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addInbox, cancelTask, createTask, listTasks, retryTask, taskDetail } from '../src/core/tasks.ts';
import { pauseQueue } from '../src/core/queue-pause.ts';
import { rootBlocker, stalledGroups, taskTimeline, taskTimes, TIME_LABEL } from '../src/core/blockers.ts';
import { createApp } from '../src/server/server.ts';
import { blockerView } from '../web/src/blocker.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function cli(home: string, args: string[]) {
  const base: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete base.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env: base });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}

const OPT = [{ id: 'ok', label: '확인', effect: '닫는다' }];
const set = (w: World, id: string, cols: Row) => w.db.run(`UPDATE tasks SET ${Object.keys(cols).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(cols), id);
const task = (w: World, title: string, extra: Row = {}) => createTask(w.db, { project: 'demo', title, body: fake({ work: [{ write: { [`${title}.txt`]: '1' } }] }), ...extra }, 'test').task;
/** 엔진이 켜진 것처럼 잠금을 남긴다(이 프로세스 pid · 방금 박동). */
const engineOn = (w: World) => w.db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('engine_lock', ?)", JSON.stringify({ pid: process.pid, heartbeat: Date.now(), started_at: Date.now(), active: [], version: 'test' }));

test('① A → B → C 순서에서 A가 확인 요청 대기면 B · C의 뿌리 원인이 A의 그 요청이다(길 포함)', () => {
  const w = world();
  try {
    engineOn(w);
    const a = task(w, 'a');
    const b = task(w, 'b', { after: a.id });
    const c = task(w, 'c', { after: b.id });
    set(w, a.id, { status: 'needs_user' });
    const ibx = addInbox(w.db, { kind: 'attempts_exhausted', task_id: a.id, project_id: w.project.id, title: '3번 시도했지만 통과하지 못함', options: OPT }, 'test')!;
    for (const id of [b.id, c.id]) {
      const r = rootBlocker(w.db, id)!;
      assert.equal(r.kind, 'inbox');
      assert.equal(r.task_id, a.id);
      assert.equal(r.inbox?.id, ibx);
      assert.equal(r.inbox?.owner, 'agent');
      assert.equal(typeof r.inbox?.waited_min, 'number');
    }
    assert.deepEqual(rootBlocker(w.db, c.id)!.path, [c.id, b.id, a.id]);
    assert.match(rootBlocker(w.db, c.id)!.text, /확인 요청/);
    // 끝난 작업에는 원인이 없다.
    set(w, a.id, { status: 'done' });
    assert.equal(rootBlocker(w.db, a.id), null);
  } finally { w.cleanup(); }
});

test('② 나뉜 작업(조각)을 기다리는 작업의 뿌리 원인은 조각의 원인까지 내려간다', () => {
  const w = world({ split: 'auto' });
  try {
    engineOn(w);
    const p = task(w, 'parent');
    assert.ok(p.then_briefs?.auto, '나누기가 자동으로 걸린다');
    const d = task(w, 'after-parent', { after: p.id });
    const c1 = task(w, 'piece1');
    const c2 = task(w, 'piece2');
    set(w, p.id, { status: 'done', chain_state: 'spawned' });
    set(w, c1.id, { status: 'done', chain_parent: p.id, chain_seq: 1 });
    set(w, c2.id, { status: 'waiting', chain_parent: p.id, chain_seq: 2, wait_until: Date.now() + 3_600_000, status_reason: '대기(계정): acc-main: 한도' });
    const r = rootBlocker(w.db, d.id)!;
    assert.equal(r.kind, 'account_limit');
    assert.equal(r.task_id, c2.id);
    assert.deepEqual(r.path, [d.id, p.id, c2.id]);
    assert.equal(r.account?.name, 'acc-main');
    // 앞 조각은 돌고 있고 뒤 조각이 사용자 답을 기다리면, 원인은 뒤 조각의 확인 요청이다(확인 요청이 먼저).
    set(w, c1.id, { status: 'running' });
    set(w, c2.id, { status: 'needs_user', wait_until: null });
    const ask = addInbox(w.db, { kind: 'merge_approval', task_id: c2.id, project_id: w.project.id, title: '반영 승인', options: OPT }, 'test')!;
    const r2 = rootBlocker(w.db, d.id)!;
    assert.equal(r2.kind, 'inbox');
    assert.equal(r2.inbox?.id, ask);
    assert.deepEqual(r2.path, [d.id, p.id, c2.id]);
    w.db.run("UPDATE inbox SET status = 'resolved' WHERE id = ?", ask);
    set(w, c1.id, { status: 'done' });
    // 조각이 모두 반영되면 서 있지 않다(그 작업 자신의 차례).
    set(w, c2.id, { status: 'done' });
    assert.equal(rootBlocker(w.db, d.id)!.kind, 'queued');
    // 나뉜 조각을 아직 확인하는 중(chain_state pending)이면 그 작업에서 멈춘다.
    set(w, p.id, { chain_state: 'pending' });
    assert.equal(rootBlocker(w.db, d.id)!.kind, 'chain_pending');
  } finally { w.cleanup(); }
});

test('③ 계정 한도 대기 · 실행 중 · 예정(결정 필요) · 검증 차례 · 큐 멈춤 · 엔진 꺼짐이 각각 원인으로 나온다', () => {
  const w = world();
  try {
    // 엔진 꺼짐: 대기열의 작업
    const q = task(w, 'q');
    assert.equal(rootBlocker(w.db, q.id)!.kind, 'engine_off');
    engineOn(w);
    assert.equal(rootBlocker(w.db, q.id)!.kind, 'queued');
    // 실행 중: 단계 · 몇 분째 · 걸음 수
    const run = task(w, 'run');
    set(w, run.id, { status: 'running', stage: 'work' });
    w.db.run("INSERT INTO runs (id, task_id, stage, attempt, status, started_at, steps) VALUES ('r_1', ?, 'work', 1, 'running', ?, 7)", run.id, Date.now() - 5 * 60_000);
    const after = task(w, 'after-run', { after: run.id });
    const r = rootBlocker(w.db, after.id)!;
    assert.equal(r.kind, 'running');
    assert.equal(r.run?.stage, 'work');
    assert.equal(r.run?.steps, 7);
    assert.ok(r.run!.minutes >= 4 && r.run!.minutes <= 6);
    // 예정(결정 필요)
    const pl = createTask(w.db, { project: 'demo', title: 'plan', planned: true, needs_decision: 'A로 할까 B로 할까' }, 'test').task;
    const afterPl = task(w, 'after-plan', { after: pl.id });
    const rp = rootBlocker(w.db, afterPl.id)!;
    assert.equal(rp.kind, 'planned');
    assert.equal(rp.needs_decision, true);
    assert.equal(rp.inbox?.owner, 'user');
    const pl2 = createTask(w.db, { project: 'demo', title: 'plan2', planned: true }, 'test').task;
    assert.equal(rootBlocker(w.db, pl2.id)!.needs_decision, false);
    // 계정 한도 대기
    const wt = task(w, 'wait');
    const until = Date.now() + 30 * 60_000;
    set(w, wt.id, { status: 'waiting', wait_until: until });
    const ra = rootBlocker(w.db, wt.id)!;
    assert.equal(ra.kind, 'account_limit');
    assert.equal(ra.account?.until, until);
    // 검증 차례: 같은 저장소의 다른 검증이 돌고 있음(verify_parallel 1)
    const v1 = task(w, 'v1');
    const v2 = task(w, 'v2');
    set(w, v1.id, { status: 'running', stage: 'verify', verify_since: 1 });
    set(w, v2.id, { status: 'queued', stage: 'verify', verify_since: 2 });
    const rv = rootBlocker(w.db, v2.id)!;
    assert.equal(rv.kind, 'verify_turn');
    assert.deepEqual(rv.ahead, [v1.id]);
    // 큐 멈춤: 대기열의 작업
    pauseQueue(w.db, { actor: 'user:cli', reason: '배포 확인' });
    assert.equal(rootBlocker(w.db, q.id)!.kind, 'queue_paused');
    assert.match(rootBlocker(w.db, q.id)!.text, /배포 확인/);
  } finally { w.cleanup(); }
});

test('④ 돌고 도는 순서(DB에 직접 들어간 고리)가 있어도 끝나고 cycle로 알린다', () => {
  const w = world();
  try {
    engineOn(w);
    const a = task(w, 'a');
    const b = task(w, 'b', { after: a.id });
    // insertDeps는 고리를 막으므로 직접 넣는다.
    w.db.run('INSERT INTO task_deps (task_id, after_id, chain, created_at) VALUES (?,?,0,?)', a.id, b.id, Date.now());
    const r = rootBlocker(w.db, a.id)!;
    assert.equal(r.kind, 'cycle');
    assert.deepEqual(r.path, [a.id, b.id, a.id]);
    const rows = listTasks(w.db, { open: true });
    assert.equal(rows.find((t) => t.id === b.id)!.blocker.kind, 'cycle');
  } finally { w.cleanup(); }
});

test('⑤ iris status: 서 있는 작업을 원인별로 묶고 사용자 몫 요청이 맨 위다(--json에도). 목록 · 상세 API에 blocker', async () => {
  const w = world();
  try {
    engineOn(w);
    // 에이전트 몫 요청 때문에 두 작업이 섬
    const a = task(w, 'a');
    task(w, 'a2', { after: a.id });
    task(w, 'a3', { after: a.id });
    set(w, a.id, { status: 'needs_user' });
    addInbox(w.db, { kind: 'attempts_exhausted', task_id: a.id, project_id: w.project.id, title: '시도 상한', options: OPT }, 'test');
    // 사용자 몫 요청 때문에 한 작업이 섬(나중에 만들었어도 맨 위)
    const u = task(w, 'u');
    set(w, u.id, { status: 'needs_user' });
    const uIbx = addInbox(w.db, { kind: 'protected_paths', task_id: u.id, project_id: w.project.id, title: '보호 경로 승인', options: OPT }, 'test')!;
    const groups = stalledGroups(w.db);
    assert.equal(groups[0]!.blocker.inbox?.id, uIbx);
    assert.equal(groups[0]!.blocker.inbox?.owner, 'user');
    const ag = groups.find((g) => g.blocker.task_id === a.id)!;
    assert.equal(ag.tasks.length, 3, '요청이 걸린 작업 자신 + 기다리는 두 작업');

    const home = w.db.home;
    const txt = cli(home, ['status']);
    assert.equal(txt.code, 0, txt.out);
    assert.match(txt.stdout, /서 있는 것/);
    const userAt = txt.stdout.indexOf('보호 경로 승인');
    const agentAt = txt.stdout.indexOf('시도 상한');
    assert.ok(userAt > 0 && agentAt > userAt, txt.stdout);
    assert.match(txt.stdout, /3개/);
    const js = JSON.parse(cli(home, ['status', '--json']).stdout);
    assert.equal(js.stalled[0].blocker.inbox.id, uIbx);

    const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
    try {
      const { port } = await app.listen();
      const get = async (path: string) => (await fetch(`http://127.0.0.1:${port}${path}`)).json() as Promise<any>;
      const list = await get('/api/tasks?open=1') as Row[];
      const b3 = list.find((t) => t.title === 'a3')!;
      assert.equal(b3.blocker.task_id, a.id);
      const det = await get(`/api/tasks/${b3.id}`);
      assert.equal(det.blocker.kind, 'inbox');
      assert.ok(Array.isArray(det.times.by));
    } finally { await app.close(); }
  } finally { w.cleanup(); }
});

// ── B. 상태별 누적 시간 ──

const T0 = Date.UTC(2026, 11, 1, 0, 0, 0);
const MIN = 60_000;
/** 작업의 사건 기록을 정해진 시각의 것으로 바꾼다. created: task.created를 남길지. */
function seedEvents(w: World, id: string, o: { created: boolean; planned?: boolean; steps: [number, string, string][] }) {
  w.db.run("DELETE FROM events WHERE task_id = ? AND type IN ('task.created','task.status')", id);
  w.db.run('UPDATE tasks SET created_at = ? WHERE id = ?', T0, id);
  if (o.created) w.db.run("INSERT INTO events (ts, type, actor, task_id, message, data) VALUES (?, 'task.created', 'test', ?, '', ?)", T0, id, JSON.stringify(o.planned ? { planned: true } : {}));
  let prev = o.planned ? 'planned/work' : 'queued/work';
  for (const [min, from, to] of o.steps) {
    const [fs, fst] = (from || prev).split('/');
    const [ts, tst] = to.split('/');
    w.db.run("INSERT INTO events (ts, type, actor, task_id, message, data) VALUES (?, 'task.status', 'engine', ?, '', ?)", T0 + min * MIN, id, JSON.stringify({ from: { status: fs, stage: fst }, to: { status: ts, stage: tst } }));
    prev = to;
  }
}
const ms = (tl: { by: { key: string; ms: number }[] }, key: string) => tl.by.find((b) => b.key === key)?.ms ?? 0;

test('서 있는 것: 큐 멈춤 · 엔진 꺼짐은 작업마다 따로가 아니라 한 묶음으로 보인다', () => {
  const w = world();
  try {
    engineOn(w);
    const a = task(w, 'a');
    const b = task(w, 'b');
    pauseQueue(w.db, { actor: 'ext-agent:cli', reason: '배포 확인' });
    const groups = stalledGroups(w.db);
    assert.equal(groups.length, 1, JSON.stringify(groups.map((g) => g.blocker.kind)));
    assert.equal(groups[0]!.blocker.kind, 'queue_paused');
    assert.deepEqual([...groups[0]!.tasks].sort(), [a.id, b.id].sort());
    const out = cli(w.db.home, ['status']).stdout;
    assert.match(out, /이 때문에 서 있는 작업 2개/);
    assert.equal(out.split('\n').filter((l) => /^\s+큐 멈춤 — /.test(l)).length, 1, out);
    // 엔진 꺼짐도 같다.
    w.db.run("DELETE FROM meta WHERE key = 'engine_lock'");
    const off = stalledGroups(w.db);
    assert.equal(off.length, 1);
    assert.equal(off[0]!.blocker.kind, 'engine_off');
    assert.equal(off[0]!.tasks.length, 2);
  } finally { w.cleanup(); }
});

test('⑥ 상태별 시간: 정해진 시각의 전이에서 구간 합이 맞고, 끝나지 않은 작업은 지금까지, 기록이 빈 구간은 "기록 없음"', () => {
  const w = world();
  try {
    // 끝난 작업: 대기열 10분 → 작업 30분 → 검증 대기 5분 → 검증 10분 → 리뷰 15분(차례 5 · 실행 10) → 결정 대기 20분 → 리뷰 5분 → 반영 5분 → 완료
    const a = task(w, 'a');
    seedEvents(w, a.id, { created: true, steps: [
      [10, '', 'running/work'], [40, '', 'queued/verify'], [45, '', 'running/verify'], [55, '', 'queued/review'], [60, '', 'running/review'],
      [70, '', 'needs_user/review'], [90, '', 'queued/review'], [95, '', 'queued/merge'], [100, '', 'done/merge'],
    ] });
    set(w, a.id, { status: 'done', stage: 'merge', finished_at: T0 + 100 * MIN });
    const tl = taskTimeline(w.db, a.id, T0 + 500 * MIN);
    assert.equal(ms(tl, 'start_wait'), 10 * MIN);
    assert.equal(ms(tl, 'work'), 30 * MIN);
    assert.equal(ms(tl, 'verify_wait'), 5 * MIN);
    assert.equal(ms(tl, 'verify'), 10 * MIN);
    assert.equal(ms(tl, 'review'), 20 * MIN);
    assert.equal(ms(tl, 'decision'), 20 * MIN);
    assert.equal(ms(tl, 'merge'), 5 * MIN);
    assert.equal(ms(tl, 'unknown'), 0);
    assert.equal(tl.total_ms, 100 * MIN);
    assert.equal(tl.open, false);
    // 큰 것부터
    assert.deepEqual(tl.by.map((b) => b.ms), [...tl.by.map((b) => b.ms)].sort((x, y) => y - x));
    assert.equal(tl.by[0]!.label, TIME_LABEL.work);

    // 끝나지 않은 작업: 예정 20분 → 대기열 10분 → 계정 한도 대기(지금까지 30분)
    const b = task(w, 'b');
    seedEvents(w, b.id, { created: true, planned: true, steps: [[20, '', 'queued/work'], [30, '', 'waiting/work']] });
    set(w, b.id, { status: 'waiting', stage: 'work' });
    const tb = taskTimeline(w.db, b.id, T0 + 60 * MIN);
    assert.equal(ms(tb, 'planned'), 20 * MIN);
    assert.equal(ms(tb, 'start_wait'), 10 * MIN);
    assert.equal(ms(tb, 'account_wait'), 30 * MIN);
    assert.equal(tb.open, true);
    assert.equal(tb.total_ms, 60 * MIN);

    // 옛 작업: task.created가 없고(만든 뒤 첫 전이까지 모름), 중간 전이 하나가 빠짐(from이 앞 to와 다름)
    const c = task(w, 'c');
    seedEvents(w, c.id, { created: false, steps: [[15, 'queued/work', 'running/work'], [25, '', 'queued/verify'], [40, 'running/review', 'queued/merge'], [50, '', 'done/merge']] });
    set(w, c.id, { status: 'done', stage: 'merge', finished_at: T0 + 50 * MIN });
    const tc = taskTimeline(w.db, c.id, T0 + 500 * MIN);
    assert.equal(ms(tc, 'unknown'), 15 * MIN + 15 * MIN, '처음 15분 + 검증 대기에서 리뷰로 간 기록이 빠진 15분');
    assert.equal(ms(tc, 'work'), 10 * MIN);
    assert.equal(ms(tc, 'merge'), 10 * MIN);
    assert.equal(ms(tc, 'verify_wait'), 0, '빠진 구간을 추측해 채우지 않는다');
    assert.equal(tc.by.find((x) => x.key === 'unknown')!.label, '기록 없음');

    // 상세 API · task show에 같은 시간
    const d = taskDetail(w.db, a.id);
    assert.equal(d.times.total_ms, 100 * MIN);
    const out = cli(w.db.home, ['task', 'show', a.id]);
    assert.match(out.stdout, /시간: 작업 30분 · 리뷰 20분 · 결정 대기 20분/);
  } finally { w.cleanup(); }
});

test('상태별 시간: 취소 · 완료 뒤 다시 열린 작업은 다시 열린 뒤의 시간도 세고, 닫혀 있던 사이는 세지 않는다', () => {
  const w = world();
  try {
    // 대기열 10분 → 작업 10분 → 취소(닫힘 40분) → 다시 대기열 10분 → 작업 30분 → 완료
    const a = task(w, 'a');
    seedEvents(w, a.id, { created: true, steps: [
      [10, '', 'running/work'], [20, '', 'cancelled/work'], [60, '', 'queued/work'], [70, '', 'running/work'], [100, '', 'done/work'],
    ] });
    set(w, a.id, { status: 'done', stage: 'work', finished_at: T0 + 100 * MIN });
    const tl = taskTimeline(w.db, a.id, T0 + 500 * MIN);
    assert.equal(ms(tl, 'start_wait'), 20 * MIN);
    assert.equal(ms(tl, 'work'), 40 * MIN);
    assert.equal(ms(tl, 'unknown'), 0);
    assert.equal(tl.total_ms, 60 * MIN, '닫혀 있던 40분은 세지 않는다');
    assert.equal(tl.open, false);

    // 실제 경로: 취소한 작업을 다시 시도하면(retryTask) 그 뒤의 시간이 지금까지로 잡힌다.
    const b = task(w, 'b');
    cancelTask(w.db, b.id, '그만', 'user:cli');
    retryTask(w.db, b.id, undefined, 'user:cli');
    const evs = w.db.all("SELECT id, type FROM events WHERE task_id = ? AND type IN ('task.created','task.status') ORDER BY id", b.id);
    assert.deepEqual(evs.map((e) => e.type), ['task.created', 'task.status', 'task.status']);
    // 시각만 정한다: 만듦 0분 · 취소 10분 · 다시 시도 50분. 사건의 내용은 실제 경로가 남긴 그대로다.
    [0, 10, 50].forEach((m, i) => w.db.run('UPDATE events SET ts = ? WHERE id = ?', T0 + m * MIN, evs[i]!.id));
    assert.equal(w.db.get('SELECT status FROM tasks WHERE id = ?', b.id)!.status, 'queued');
    const tb = taskTimeline(w.db, b.id, T0 + 80 * MIN);
    assert.equal(ms(tb, 'start_wait'), 10 * MIN + 30 * MIN, '취소 전 10분 + 다시 시도 뒤 지금까지 30분');
    assert.equal(ms(tb, 'unknown'), 0);
    assert.equal(tb.open, true);
    assert.equal(tb.total_ms, 40 * MIN);
  } finally { w.cleanup(); }
});

test('task show · 웹 상세: 실행 중인 작업에도 원인이 보인다(엔진이 꺼져 있으면 "엔진 꺼짐")', () => {
  const w = world();
  try {
    const a = task(w, 'a');
    set(w, a.id, { status: 'running', stage: 'work' });
    // 엔진 꺼짐(잠금 없음)
    const d = taskDetail(w.db, a.id);
    assert.equal(d.blocker.kind, 'engine_off');
    assert.match(cli(w.db.home, ['task', 'show', a.id]).stdout, /지금 서 있는 까닭: .*엔진이 꺼져 있음/);
    const v = blockerView({ status: 'running', blocker: d.blocker }, { detail: true })!;
    assert.equal(v.label, '지금 서 있는 까닭');
    assert.match(v.text, /엔진이 꺼져 있음/);
    assert.equal(blockerView({ status: 'running', blocker: d.blocker }), null, '목록에서는 자기 원인을 줄로 보이지 않는다');
    // 엔진이 켜져 있으면 "실행 중"이 지금 상태로 보인다.
    engineOn(w);
    const d2 = taskDetail(w.db, a.id);
    assert.equal(d2.blocker.kind, 'running');
    const v2 = blockerView({ status: 'running', blocker: d2.blocker }, { detail: true })!;
    assert.equal(v2.label, '지금 상태');
    assert.match(v2.text, /^실행 중/);
  } finally { w.cleanup(); }
});

test('⑦ task times: 그 기간에 끝난 작업들의 상태별 합계 · 비율 · 가장 오래 선 작업', () => {
  const w = world();
  try {
    const mk = (title: string, steps: [number, string, string][], end: number) => {
      const t = task(w, title);
      seedEvents(w, t.id, { created: true, steps });
      set(w, t.id, { status: 'done', stage: 'merge', finished_at: T0 + end * MIN });
      return t;
    };
    // a: 시작 대기 10 · 작업 30 · 반영 10 (선 시간 10)
    const a = mk('a', [[10, '', 'running/work'], [40, '', 'queued/merge'], [50, '', 'done/merge']], 50);
    // b: 시작 대기 60 · 작업 20 · 결정 대기 20 (선 시간 80)
    const b = mk('b', [[60, '', 'running/work'], [80, '', 'needs_user/work'], [100, '', 'done/work']], 100);
    // 기간 밖(오래전에 끝남)
    const old = task(w, 'old');
    set(w, old.id, { status: 'done', finished_at: T0 - 30 * 86_400_000 });
    // 끝나지 않은 작업은 세지 않는다
    task(w, 'open');

    const r = taskTimes(w.db, { since: T0 - 86_400_000, now: T0 + 200 * MIN });
    assert.equal(r.tasks, 2);
    assert.equal(r.total_ms, 150 * MIN);
    const by = (k: string) => r.by.find((x) => x.key === k)!;
    assert.equal(by('start_wait').ms, 70 * MIN);
    assert.equal(by('work').ms, 50 * MIN);
    assert.equal(by('decision').ms, 20 * MIN);
    assert.equal(by('merge').ms, 10 * MIN);
    assert.ok(Math.abs(by('start_wait').ratio - 70 / 150) < 1e-9);
    assert.equal(r.by[0]!.key, 'start_wait', '큰 것부터');
    assert.deepEqual(r.longest.map((x) => x.id), [b.id, a.id]);
    assert.equal(r.longest[0]!.stood_ms, 80 * MIN);

    const out = cli(w.db.home, ['task', 'times', '--since', '2026-11-30']);
    assert.equal(out.code, 0, out.out);
    assert.match(out.stdout, /끝난 작업 2개/);
    assert.match(out.stdout, /시작 대기/);
    assert.match(out.stdout, new RegExp(b.id));
    const js = JSON.parse(cli(w.db.home, ['task', 'times', '--since', '2026-11-30', '--json']).stdout);
    assert.equal(js.tasks, 2);
  } finally { w.cleanup(); }
});

test('웹 줄: 다른 작업 때문에 서 있을 때만 목록에 보이고, 원인이 확인 요청이면 그 작업으로 가는 "확인 요청 보기" 링크', () => {
  const b = { kind: 'inbox', task_id: 't_a', task_title: 'a', path: ['t_c', 't_b', 't_a'], text: '확인 요청 "x" — 사용자 몫 · 3분째 (ibx_1)', inbox: { id: 'ibx_1', owner: 'user' } };
  const v = blockerView({ status: 'queued', blocker: b })!;
  assert.equal(v.href, '#/tasks/t_a');
  assert.equal(v.linkLabel, '확인 요청 보기');
  assert.equal(v.userTurn, true);
  assert.match(v.text, /^서 있는 까닭: t_a 확인 요청/);
  assert.match(v.text, /길: t_c → t_b → t_a/);
  const own = { ...b, path: ['t_a'] };
  assert.equal(blockerView({ status: 'needs_user', blocker: own }), null, '자기 원인은 목록에서 사유 칸이 보인다');
  assert.ok(blockerView({ status: 'needs_user', blocker: own }, { detail: true }), '상세에서는 보인다');
  assert.equal(blockerView({ status: 'done', blocker: null }), null);
});
