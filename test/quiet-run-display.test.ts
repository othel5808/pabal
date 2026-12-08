// 오래 조용한 실행 경고 3/3(작업 t_k8mq9fz3): "N분째 조용함" 표시 — 순수 글 함수, 뿌리 원인(blocker)의 실행 칸,
// iris status의 "서 있는 것" · task show의 "지금:" 줄, 웹 작업 줄의 글 조각.
// 시각은 넣어 주는 값이다(blockerContext의 at). CLI 시험만 지금 시각을 쓰는데, 마지막 활동을 하루 전으로 두어 문턱과 멀리 떨어뜨린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { createTask, transition, startRun, noteRunProgress, getTask, addInbox, listTasks, taskDetail } from '../src/core/tasks.ts';
import { updateSettings } from '../src/core/settings.ts';
import { blockerContext, rootBlocker, stalledGroups } from '../src/core/blockers.ts';
import { quietMinutes, quietText } from '../src/core/quiet-run-view.ts';
import { QUIET_KIND, QUIET_OPTIONS } from '../src/core/quiet-run.ts';
import { quietRunLabel } from '../web/src/blocker.ts';

const m = 60_000;
const T0 = 1_800_000_000_000;

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function cli(home: string, args: string[]) {
  const env: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete env.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}
const engineOn = (w: World) => w.db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('engine_lock', ?)", JSON.stringify({ pid: process.pid, heartbeat: Date.now(), started_at: Date.now(), active: [], version: 'test' }));

function runningTask(w: World, title: string, stage: 'work' | 'verify' = 'work'): Row {
  const { task } = createTask(w.db, { project: 'demo', title, body: 'x' }, 'test');
  transition(w.db, task.id, { status: 'running', stage, reason: '시험', actor: 'test' });
  return getTask(w.db, task.id);
}

// ───────────── 순수 글 ─────────────

test('글: 문턱 앞은 없음, 문턱부터 "N분째 조용함", 설정 0이면 없음, 마지막 활동을 모르면 없음', () => {
  assert.equal(quietMinutes({ last_activity: T0, at: T0 + 19 * m + 59_999, quiet_min: 20 }), null);
  assert.equal(quietMinutes({ last_activity: T0, at: T0 + 20 * m, quiet_min: 20 }), 20);
  assert.equal(quietMinutes({ last_activity: T0, at: T0 + 47 * m + 30_000, quiet_min: 20 }), 47);
  assert.equal(quietMinutes({ last_activity: T0, at: T0 + 90 * m, quiet_min: 0 }), null);
  assert.equal(quietMinutes({ last_activity: null, at: T0 + 90 * m, quiet_min: 20 }), null);
  assert.equal(quietText(47), '47분째 조용함');
  assert.equal(quietText(null), null);
});

// ───────────── 뿌리 원인의 실행 칸 ─────────────

test('작업 실행: 마지막 활동(activity_at) 뒤 문턱을 넘으면 blocker.run.quiet_min과 글, 앞이면 없음, 설정 0이면 없음', () => {
  const w = world();
  try {
    engineOn(w);
    const t = runningTask(w, '조용한 작업');
    const runId = startRun(w.db, { task_id: t.id, stage: 'work', attempt: 1 });
    noteRunProgress(w.db, runId, { activity: '파일 읽음', activity_at: T0, steps: 3, model: null });
    const before = rootBlocker(w.db, t.id, blockerContext(w.db, T0 + 19 * m))!;
    assert.equal(before.kind, 'running');
    assert.equal(before.run?.quiet_min ?? null, null);
    assert.doesNotMatch(before.text, /조용함/);
    const after = rootBlocker(w.db, t.id, blockerContext(w.db, T0 + 25 * m))!;
    assert.equal(after.run?.quiet_min, 25);
    assert.match(after.text, /^실행 중 — 작업 .* · 25분째 조용함$/);
    updateSettings(w.db, { quiet_run_min: 0 }, 'test');
    const off = rootBlocker(w.db, t.id, blockerContext(w.db, T0 + 25 * m))!;
    assert.equal(off.run?.quiet_min ?? null, null);
    assert.doesNotMatch(off.text, /조용함/);
  } finally { w.cleanup(); }
});

test('검증 단계: runs에 없으므로 열린 조용함 항목의 마지막 출력 시각(since)으로 같은 함수를 쓴다 — 항목이 없으면 없음', () => {
  const w = world();
  try {
    engineOn(w);
    const t = runningTask(w, '검증 작업', 'verify');
    assert.equal(rootBlocker(w.db, t.id, blockerContext(w.db, T0 + 30 * m))!.run?.quiet_min ?? null, null);
    addInbox(w.db, { kind: QUIET_KIND, task_id: t.id, project_id: w.project.id, title: '작업 검증 작업의 검증 실행이 21분째 조용함', options: QUIET_OPTIONS, payload: { key: 'vrf_x', stage: 'verify', run_id: null, mark: 'vrf_x', command: 'npm test', since: T0, quiet_min: 21 }, dedupe_key: `${QUIET_KIND}:vrf_x` }, 'engine');
    const b = rootBlocker(w.db, t.id, blockerContext(w.db, T0 + 30 * m))!;
    assert.equal(b.run?.stage, 'verify');
    assert.equal(b.run?.quiet_min, 30);
    assert.match(b.text, /^실행 중 — 검증 .* · 30분째 조용함$/);
    // 웹 줄의 글 조각도 같은 값.
    assert.equal(quietRunLabel({ id: t.id, status: 'running', blocker: b }), '30분째 조용함');
  } finally { w.cleanup(); }
});

test('서 있는 것: 조용한 실행 중 작업은 묶음으로 보이고, 조용하지 않은 실행 중 작업은 넣지 않는다', () => {
  const w = world();
  try {
    engineOn(w);
    const q = runningTask(w, '조용함');
    const busy = runningTask(w, '바쁨');
    noteRunProgress(w.db, startRun(w.db, { task_id: q.id, stage: 'work', attempt: 1 }), { activity: 'a', activity_at: T0, steps: 1, model: null });
    noteRunProgress(w.db, startRun(w.db, { task_id: busy.id, stage: 'work', attempt: 1 }), { activity: 'b', activity_at: T0 + 20 * m, steps: 1, model: null });
    const groups = stalledGroups(w.db, blockerContext(w.db, T0 + 30 * m));
    assert.deepEqual(groups.map((g) => g.blocker.task_id), [q.id]);
    assert.equal(groups[0]!.blocker.run?.quiet_min, 30);
    assert.deepEqual(groups[0]!.tasks, [q.id]);
  } finally { w.cleanup(); }
});

test('웹 줄 글 조각: 자기 실행이 조용할 때만 — 다른 작업 때문에 서 있거나 끝난 작업이면 없음', () => {
  const run = { kind: 'running', task_id: 't_a', task_title: 'a', path: ['t_a'], text: '실행 중', run: { stage: 'work', minutes: 40, steps: 2, quiet_min: 33 } };
  assert.equal(quietRunLabel({ id: 't_a', status: 'running', blocker: run }), '33분째 조용함');
  assert.equal(quietRunLabel({ id: 't_a', status: 'running', blocker: { ...run, run: { ...run.run, quiet_min: null } } }), null);
  assert.equal(quietRunLabel({ id: 't_b', status: 'queued', blocker: { ...run, path: ['t_b', 't_a'] } }), null);
  assert.equal(quietRunLabel({ id: 't_a', status: 'done', blocker: run }), null);
  assert.equal(quietRunLabel({ id: 't_a', status: 'running', blocker: null }), null);
});

test('목록 · 상세 응답이 blocker.run.quiet_min을 싣는다(웹이 그 값으로 보인다)', () => {
  const w = world();
  try {
    engineOn(w);
    const t = runningTask(w, '조용한 작업');
    noteRunProgress(w.db, startRun(w.db, { task_id: t.id, stage: 'work', attempt: 1 }), { activity: 'a', activity_at: Date.now() - 24 * 60 * m, steps: 1, model: null });
    const row = listTasks(w.db, { open: true }).find((r) => r.id === t.id)!;
    assert.ok(row.blocker.run.quiet_min >= 24 * 60);
    assert.ok(taskDetail(w.db, t.id).blocker.run.quiet_min >= 24 * 60);
  } finally { w.cleanup(); }
});

test('CLI: iris status의 "서 있는 것"과 task show의 "지금:" 줄에 "N분째 조용함"', () => {
  const w = world();
  try {
    engineOn(w);
    const t = runningTask(w, '조용한 작업');
    noteRunProgress(w.db, startRun(w.db, { task_id: t.id, stage: 'work', attempt: 1 }), { activity: '파일 읽음', activity_at: Date.now() - 24 * 60 * m, steps: 2, model: null });
    const st = cli(w.db.home, ['status']);
    assert.equal(st.code, 0, st.out);
    const at = st.stdout.indexOf('서 있는 것');
    assert.ok(at >= 0, st.stdout);
    assert.match(st.stdout.slice(at), new RegExp(`${t.id} .*실행 중 — 작업 .*\\d+분째 조용함`));
    const show = cli(w.db.home, ['task', 'show', t.id]);
    assert.equal(show.code, 0, show.out);
    assert.match(show.stdout, /지금: 파일 읽음 .*마지막 활동 .* · \d+분째 조용함/);
    // 끄면 둘 다 없다.
    updateSettings(w.db, { quiet_run_min: 0 }, 'test');
    assert.doesNotMatch(cli(w.db.home, ['status']).stdout, /조용함/);
    assert.doesNotMatch(cli(w.db.home, ['task', 'show', t.id]).stdout, /조용함/);
  } finally { w.cleanup(); }
});
