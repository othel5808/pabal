// 오래 조용한 실행 경고 1/3(작업 t_awsgpqdq): 조용함 판정 · 설정 · 확인함 항목 저절로 열고 닫기 · 사건.
// 시각은 모두 넣어 주는 값이다(고정 기다림 없음). 실제 명령을 오래 돌리지 않는다. 임시 홈에서만 돈다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import type { Db, Row } from '../src/core/db.ts';
import { createTask, startRun, finishRun, noteRunProgress, transition, getTask } from '../src/core/tasks.ts';
import { getSettings, updateSettings } from '../src/core/settings.ts';
import { INBOX_OWNERS, inboxOwner } from '../src/core/inbox-owner.ts';
import { quietVerdict, quietRunTick, QUIET_KIND, QUIET_OPTIONS, type QuietRun } from '../src/core/quiet-run.ts';
import { exec } from '../src/engine/exec.ts';

const m = 60_000;
const T0 = 1_800_000_000_000;

// ───────────── 순수 판정 ─────────────

const base = { at: T0 + 25 * m, quiet_min: 20, repeat_min: 60, stage_timeout_min: 60, running: true, last_activity: T0, open: null, last_opened_at: null };

test('판정: 문턱 앞은 그대로, 뒤는 열기, 설정 0이면 끔', () => {
  assert.deepEqual(quietVerdict({ ...base, at: T0 + 19 * m }), { act: 'none' });
  assert.deepEqual(quietVerdict({ ...base, at: T0 + 20 * m }), { act: 'open', quiet_min: 20 });
  assert.deepEqual(quietVerdict({ ...base }), { act: 'open', quiet_min: 25 });
  assert.deepEqual(quietVerdict({ ...base, quiet_min: 0 }), { act: 'none' });
});

test('판정: 이미 열린 항목이 있으면 다시 열지 않음, 활동이 다시 생기면 닫힘, 실행이 끝나면 닫힘', () => {
  const open = { since: T0 };
  assert.deepEqual(quietVerdict({ ...base, at: T0 + 90 * m, open }), { act: 'none' });
  assert.deepEqual(quietVerdict({ ...base, open, last_activity: T0 + 30 * m }), { act: 'close', why: 'active' });
  assert.deepEqual(quietVerdict({ ...base, open, running: false }), { act: 'close', why: 'ended' });
  // 끈 뒤에도 열린 것은 활동 · 끝남으로 닫힌다.
  assert.deepEqual(quietVerdict({ ...base, open, quiet_min: 0, running: false }), { act: 'close', why: 'ended' });
});

test('판정: 다시 조용해지면 되풀이 간격을 지난 뒤에만 다시 열림', () => {
  const again = { ...base, last_opened_at: T0 - 10 * m };
  // 마지막으로 연 지 35분 — 간격 60분 전이라 그대로
  assert.deepEqual(quietVerdict(again), { act: 'none' });
  assert.deepEqual(quietVerdict({ ...again, at: T0 + 50 * m }), { act: 'open', quiet_min: 50 });
  assert.deepEqual(quietVerdict({ ...again, repeat_min: 0 }), { act: 'open', quiet_min: 25 });
});

test('판정: 실행이 끝났거나 단계 제한 시간이 문턱보다 짧거나 같으면 열지 않음', () => {
  assert.deepEqual(quietVerdict({ ...base, running: false }), { act: 'none' });
  assert.deepEqual(quietVerdict({ ...base, stage_timeout_min: 20 }), { act: 'none' });
  assert.deepEqual(quietVerdict({ ...base, stage_timeout_min: 15 }), { act: 'none' });
  assert.deepEqual(quietVerdict({ ...base, stage_timeout_min: 21 }), { act: 'open', quiet_min: 25 });
});

// ───────────── 설정 ─────────────

test('설정: quiet_run_min(기본 20, 0~1440) · quiet_run_repeat_min(기본 60, 0~1440) 범위 검사', () => {
  const w = world();
  try {
    const s = getSettings(w.db);
    assert.equal(s.quiet_run_min, 20);
    assert.equal(s.quiet_run_repeat_min, 60);
    assert.equal(updateSettings(w.db, { quiet_run_min: 0 }, 'test').quiet_run_min, 0);
    assert.equal(updateSettings(w.db, { quiet_run_min: 1440 }, 'test').quiet_run_min, 1440);
    assert.equal(updateSettings(w.db, { quiet_run_repeat_min: 0 }, 'test').quiet_run_repeat_min, 0);
    for (const bad of [-1, 1441, 1.5, null, '', true]) {
      assert.throws(() => updateSettings(w.db, { quiet_run_min: bad as any }, 'test'), /quiet_run_min/);
      assert.throws(() => updateSettings(w.db, { quiet_run_repeat_min: bad as any }, 'test'), /quiet_run_repeat_min/);
    }
  } finally {
    w.cleanup();
  }
});

test('몫: run_quiet은 에이전트 몫', () => {
  assert.equal(INBOX_OWNERS[QUIET_KIND]?.owner, 'agent');
  assert.equal(inboxOwner({ kind: QUIET_KIND, title: 't' }).owner, 'agent');
  assert.deepEqual(QUIET_OPTIONS.map((o) => o.id), ['wait', 'restart', 'cancel']);
});

// ───────────── DB 위의 점검 ─────────────

function events(db: Db, type: string): Row[] {
  return db.all('SELECT * FROM events WHERE type = ? ORDER BY id', type).map((e) => ({ ...e, data: JSON.parse(e.data) }));
}
function items(db: Db): Row[] {
  return db.all('SELECT * FROM inbox WHERE kind = ? ORDER BY created_at, id', QUIET_KIND).map((i) => ({ ...i, payload: JSON.parse(i.payload) }));
}

function runningTask(db: Db, title = '조용한 작업'): Row {
  const { task } = createTask(db, { project: 'demo', title, body: 'x' }, 'test');
  transition(db, task.id, { status: 'running', stage: 'work', reason: '시험', actor: 'test' });
  return getTask(db, task.id);
}

test('점검(작업 실행): 조용하면 항목 · 사건이 생기고 작업은 running 그대로, 다시 움직이면 닫힘, 또 조용해지면 간격 뒤에만 다시 열림, 끝나면 닫힘', () => {
  const w = world();
  try {
    const t = runningTask(w.db);
    const runId = startRun(w.db, { task_id: t.id, stage: 'work', attempt: 1 });
    noteRunProgress(w.db, runId, { activity: '파일 읽음', activity_at: T0, steps: 1, model: null });

    assert.deepEqual(quietRunTick(w.db, { at: T0 + 19 * m, verify: [] }), { opened: [], closed: [] });
    const r1 = quietRunTick(w.db, { at: T0 + 21 * m, verify: [] });
    assert.equal(r1.opened.length, 1);
    let list = items(w.db);
    assert.equal(list.length, 1);
    const it = list[0]!;
    assert.equal(it.status, 'pending');
    assert.equal(it.task_id, t.id);
    assert.match(it.title, /조용한 작업/);
    assert.match(it.title, /21분째 조용함/);
    assert.match(it.body.split('\n')[0]!, /계속 기다림 · .*다시 시도 · 작업 취소/);
    assert.equal(it.payload.stage, 'work');
    assert.equal(it.payload.run_id, runId);
    assert.equal(it.payload.mark, null);
    assert.deepEqual(JSON.parse(it.options).map((o: Row) => o.id), ['wait', 'restart', 'cancel']);
    assert.equal(getTask(w.db, t.id).status, 'running', '작업 상태는 바꾸지 않는다');
    const q = events(w.db, 'run.quiet');
    assert.equal(q.length, 1);
    assert.equal(q[0]!.task_id, t.id);
    assert.deepEqual({ run_id: q[0]!.data.run_id, stage: q[0]!.data.stage, task_id: q[0]!.data.task_id, quiet_min: q[0]!.data.quiet_min }, { run_id: runId, stage: 'work', task_id: t.id, quiet_min: 21 });

    // 실행마다 한 번 — 다음 틱에 다시 열지 않는다.
    assert.deepEqual(quietRunTick(w.db, { at: T0 + 40 * m, verify: [] }), { opened: [], closed: [] });

    // 다시 움직임 → 닫힘
    noteRunProgress(w.db, runId, { activity: '도구 호출', activity_at: T0 + 41 * m, steps: 2, model: null });
    const r2 = quietRunTick(w.db, { at: T0 + 41 * m + 500, verify: [] });
    assert.deepEqual(r2.closed, [{ id: it.id, why: 'active' }]);
    list = items(w.db);
    assert.equal(list[0]!.status, 'resolved');
    assert.equal(list[0]!.resolution, 'resumed');
    assert.equal(list[0]!.resolved_by, 'engine');
    assert.match(list[0]!.outcome, /다시 움직임/);
    const a = events(w.db, 'run.active');
    assert.equal(a.length, 1);
    assert.equal(a[0]!.data.run_id, runId);
    assert.equal(a[0]!.data.quiet_min, 41);

    // 또 조용해짐: 활동 41분 → 61분에 문턱을 넘지만 마지막으로 연 때(21분)부터 60분이 안 지남 → 81분에 다시 연다.
    assert.equal(quietRunTick(w.db, { at: T0 + 62 * m, verify: [] }).opened.length, 0);
    assert.equal(quietRunTick(w.db, { at: T0 + 81 * m, verify: [] }).opened.length, 1);
    list = items(w.db);
    assert.equal(list.length, 2);
    assert.equal(list[1]!.status, 'pending');

    // 실행 끝남 → 닫힘
    finishRun(w.db, runId, { status: 'ok' });
    const r3 = quietRunTick(w.db, { at: T0 + 82 * m, verify: [] });
    assert.deepEqual(r3.closed, [{ id: list[1]!.id, why: 'ended' }]);
    list = items(w.db);
    assert.equal(list[1]!.resolution, 'run_ended');
    assert.match(list[1]!.outcome, /실행 끝남/);
    assert.equal(events(w.db, 'run.quiet_ended').length, 1);
    assert.equal(getTask(w.db, t.id).status, 'running');
  } finally {
    w.cleanup();
  }
});

test('점검: 활동 기록이 없으면 시작 시각부터 재고, 검토 실행도 보고, 단계 제한 시간 ≤ 문턱이면 열지 않음, 설정 0이면 끔', () => {
  const w = world({ stage_timeout_min: 20 });
  try {
    const t = runningTask(w.db);
    const runId = startRun(w.db, { task_id: t.id, stage: 'review', attempt: 1 });
    const started = w.db.get('SELECT started_at FROM runs WHERE id = ?', runId)!.started_at as number;
    assert.equal(quietRunTick(w.db, { at: started + 30 * m, verify: [] }).opened.length, 0, '제한 시간 20분 ≤ 문턱 20분');
    w.db.run('UPDATE projects SET stage_timeout_min = 60');
    updateSettings(w.db, { quiet_run_min: 0 }, 'test');
    assert.equal(quietRunTick(w.db, { at: started + 30 * m, verify: [] }).opened.length, 0, '0이면 끔');
    updateSettings(w.db, { quiet_run_min: 20 }, 'test');
    assert.equal(quietRunTick(w.db, { at: started + 19 * m, verify: [] }).opened.length, 0);
    assert.equal(quietRunTick(w.db, { at: started + 20 * m, verify: [] }).opened.length, 1);
    assert.equal(items(w.db)[0]!.payload.stage, 'review');
    // 감독 실행(supervise)은 보지 않는다.
    const sup = startRun(w.db, { task_id: t.id, stage: 'supervise', attempt: 1 });
    assert.equal(quietRunTick(w.db, { at: started + 90 * m, verify: [] }).opened.length, 0);
    assert.ok(!items(w.db).some((i) => i.payload.run_id === sup));
  } finally {
    w.cleanup();
  }
});

// ───────────── 검증 단계 ─────────────

function vrf(t: Row, over: Partial<QuietRun> = {}): QuietRun {
  return { key: 'vrf_aaa', stage: 'verify', task_id: t.id, project_id: t.project_id, run_id: null, mark: 'vrf_aaa', command: 'npm test', started_at: T0, last_activity: T0, stage_timeout_min: 60, ...over };
}

test('검증: 출력 없이 문턱을 넘으면 열림, 그 사이 출력이 있었으면 그대로, 출력이 다시 나오면 닫힘, 명령이 끝나면 닫힘', () => {
  const w = world();
  try {
    const t = runningTask(w.db, '검증 작업');
    assert.equal(quietRunTick(w.db, { at: T0 + 25 * m, verify: [vrf(t, { last_activity: T0 + 10 * m })] }).opened.length, 0, '출력이 있었으면 그대로');
    assert.equal(quietRunTick(w.db, { at: T0 + 25 * m, verify: [vrf(t)] }).opened.length, 1);
    const it = items(w.db)[0]!;
    assert.equal(it.payload.stage, 'verify');
    assert.equal(it.payload.mark, 'vrf_aaa');
    assert.equal(it.payload.command, 'npm test');
    assert.equal(it.payload.run_id, null);
    assert.match(it.title, /검증/);
    assert.equal(events(w.db, 'run.quiet')[0]!.data.mark, 'vrf_aaa');
    assert.equal(getTask(w.db, t.id).status, 'running');

    // 출력이 다시 나옴 → 닫힘
    assert.deepEqual(quietRunTick(w.db, { at: T0 + 26 * m, verify: [vrf(t, { last_activity: T0 + 26 * m })] }).closed, [{ id: it.id, why: 'active' }]);

    // 같은 명령을 다시 돌림(새 표식) → 새 실행: 앞 실행의 되풀이 간격과 상관없이 연다.
    const again = vrf(t, { key: 'vrf_bbb', mark: 'vrf_bbb', started_at: T0 + 30 * m, last_activity: T0 + 30 * m });
    assert.equal(quietRunTick(w.db, { at: T0 + 51 * m, verify: [again] }).opened.length, 1);
    const it2 = items(w.db)[1]!;
    assert.equal(it2.payload.mark, 'vrf_bbb');

    // 명령이 끝남(돌고 있는 검증 표에서 빠짐) → 닫힘
    assert.deepEqual(quietRunTick(w.db, { at: T0 + 52 * m, verify: [] }).closed, [{ id: it2.id, why: 'ended' }]);
    assert.equal(items(w.db)[1]!.resolution, 'run_ended');
  } finally {
    w.cleanup();
  }
});

test('검증: 단계 제한 시간 ≤ 문턱이면 열지 않음', () => {
  const w = world();
  try {
    const t = runningTask(w.db);
    assert.equal(quietRunTick(w.db, { at: T0 + 25 * m, verify: [vrf(t, { stage_timeout_min: 20 })] }).opened.length, 0);
  } finally {
    w.cleanup();
  }
});

test('출력 콜백(onOutput): 명령이 출력을 낼 때마다 불린다 — 줄바꿈 없는 출력도', async () => {
  let n = 0;
  const r = await exec({ cmd: '/bin/sh', args: ['-c', 'printf a; printf b 1>&2'], cwd: process.cwd(), onOutput: () => n++ });
  assert.equal(r.code, 0);
  assert.ok(n >= 1, `불린 수 ${n}`);
});
