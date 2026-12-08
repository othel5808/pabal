// 작업 하나 세우기 · 이어 가기(작업 t_pcrt3491을 나눈 1/4 — 코어). DB만 다룬다: 실행을 실제로 끊는 것은 엔진(2/4) 몫이다.
// 시각은 넣어 주는 값이거나 상태로만 본다(고정 기다림 없음). 임시 홈에서만 돈다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { world, fake, tmp, makeRepo, type World } from './helpers.ts';
import { openDb, type Row } from '../src/core/db.ts';
import { addAccount, addProfile, addProject } from '../src/core/config.ts';
import { createTask, transition, getTask, cancelTask, startRun, noteRunProgress, addInbox, readyTask, resolveInbox } from '../src/core/tasks.ts';
import { pauseTask, resumeTask, taskPauseInfo, isTaskPaused, taskStartBlock, takeRunHints, PAUSE_RESUME_NOTE } from '../src/core/task-pause.ts';
import { rootBlocker, stalledGroups } from '../src/core/blockers.ts';
import { overlapContext, overlapWait } from '../src/core/overlap.ts';
import { pauseQueue, resumeQueue } from '../src/core/queue-pause.ts';
import { waitSnapshot, waitReason } from '../src/core/wait.ts';
import { quietRunTick, QUIET_KIND } from '../src/core/quiet-run.ts';
import { limitConfig, limitWait } from '../src/core/parallel-limit.ts';
import { updateProject } from '../src/core/config.ts';

const m = 60_000;
const T0 = 1_800_000_000_000;
const engineOn = (w: World) => w.db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('engine_lock', ?)", JSON.stringify({ pid: process.pid, heartbeat: Date.now(), started_at: Date.now(), active: [], version: 'test' }));
const task = (w: World, title: string, extra: Row = {}) => createTask(w.db, { project: 'demo', title, body: fake({ work: [{ write: { [`${title}.txt`]: '1' } }] }), ...extra }, 'test').task;
const run = (w: World, id: string, stage: 'work' | 'verify' | 'review' | 'merge' = 'work') => transition(w.db, id, { status: 'running', stage, reason: '시험', actor: 'test' });
const events = (w: World, id: string, type: string) => w.db.all('SELECT * FROM events WHERE task_id = ? AND type = ? ORDER BY id', id, type);

test('도는 작업을 세우면 같은 단계의 대기열로 서고 세움 칸 · 세움 횟수가 채워진다 — 시도 횟수 · 리뷰 회차 · 브랜치는 그대로', () => {
  const w = world();
  try {
    const t = task(w, 'a');
    run(w, t.id, 'review');
    w.db.run("UPDATE tasks SET attempt = 2, review_round = 1, branch = 'iris/x', head_sha = 'abc' WHERE id = ?", t.id);
    const r = pauseTask(w.db, t.id, { reason: '한도 찬 계정', actor: 'user:cli', now: T0 });
    assert.equal(r.status, 'queued');
    assert.equal(r.stage, 'review');
    assert.equal(r.attempt, 2);
    assert.equal(r.review_round, 1);
    assert.equal(r.branch, 'iris/x');
    assert.equal(r.head_sha, 'abc');
    assert.equal(r.pause_seq, 1);
    const p = taskPauseInfo(r)!;
    assert.deepEqual({ since: p.since, actor: p.actor, reason: p.reason, status: p.status, stage: p.stage }, { since: T0, actor: 'user:cli', reason: '한도 찬 계정', status: 'running', stage: 'review' });
    assert.equal(p.actor_label, '사용자(CLI)');
    assert.ok(isTaskPaused(r));
    const ev = events(w, t.id, 'task.paused');
    assert.equal(ev.length, 1);
    assert.match(ev[0].message, /세움/);
    assert.match(ev[0].message, /한도 찬 계정/);
  } finally {
    w.cleanup();
  }
});

test('시작 전 작업(예정 · 대기열 · 계정 대기 · 확인 필요)은 상태를 그대로 두고 세움 칸만 채운다', () => {
  const w = world();
  try {
    const planned = createTask(w.db, { project: 'demo', title: '예정', planned: true }, 'test').task;
    const queued = task(w, 'q');
    const waiting = task(w, 'w');
    transition(w.db, waiting.id, { status: 'waiting', reason: '한도', actor: 'test', set: { wait_until: T0 } });
    const nu = task(w, 'n');
    transition(w.db, nu.id, { status: 'needs_user', reason: '확인', actor: 'test' });
    for (const [t, st] of [[planned, 'planned'], [queued, 'queued'], [waiting, 'waiting'], [nu, 'needs_user']] as const) {
      const r = pauseTask(w.db, t.id, { actor: 'ext-agent:cli' });
      assert.equal(r.status, st);
      assert.equal(taskPauseInfo(r)!.status, st);
      assert.equal(taskPauseInfo(r)!.actor_label, '에이전트');
      assert.equal(taskPauseInfo(r)!.reason, null);
    }
    // 예정 작업을 대기열로 넘겨도 세움은 남는다 — 이어 가기 전까지 시작하지 않는다.
    readyTask(w.db, planned.id, { body: 'x' }, 'test');
    assert.ok(isTaskPaused(getTask(w.db, planned.id)));
    assert.equal(taskStartBlock(w.db, planned.id)?.kind, 'task_paused');
  } finally {
    w.cleanup();
  }
});

test('끝남 · 취소 · 이미 세움 · 반영 중은 알기 쉬운 말로 거절한다', () => {
  const w = world();
  try {
    const done = task(w, 'd');
    transition(w.db, done.id, { status: 'done', reason: '끝', actor: 'test' });
    assert.throws(() => pauseTask(w.db, done.id, { actor: 'user:cli' }), /이미 끝난 작업이라 세우지 않습니다\(완료\)/);
    const can = task(w, 'c');
    cancelTask(w.db, can.id, '그만', 'user:cli');
    assert.throws(() => pauseTask(w.db, can.id, { actor: 'user:cli' }), /이미 끝난 작업이라 세우지 않습니다\(취소\)/);
    const twice = task(w, 't');
    pauseTask(w.db, twice.id, { actor: 'user:cli' });
    assert.throws(() => pauseTask(w.db, twice.id, { actor: 'user:cli' }), /이미 세워 둔 작업입니다.*iris task resume/);
    const merging = task(w, 'm');
    run(w, merging.id, 'merge');
    assert.throws(() => pauseTask(w.db, merging.id, { actor: 'user:cli' }), /반영 중이라 세우지 않습니다 — 끝난 뒤 다시/);
    assert.equal(getTask(w.db, merging.id).status, 'running');
    assert.equal(getTask(w.db, merging.id).pause_seq, 0);
    // 반영 단계라도 아직 시작하지 않았으면(대기열) 세운다.
    const mq = task(w, 'mq');
    transition(w.db, mq.id, { status: 'queued', stage: 'merge', reason: '시험', actor: 'test' });
    assert.ok(isTaskPaused(pauseTask(w.db, mq.id, { actor: 'user:cli' })));
    assert.throws(() => pauseTask(w.db, 't_nope', { actor: 'user:cli' }), /작업을 찾을 수 없습니다/);
    assert.throws(() => pauseTask(w.db, mq.id, { actor: 'user:cli', reason: 'x'.repeat(501) }), /500자/);
  } finally {
    w.cleanup();
  }
});

test('이어 가면 세운 단계부터 대기열에 서고, 시도 횟수 · 리뷰 회차는 늘지 않으며 사정 표시 · 추가 지시가 남는다', () => {
  const w = world();
  try {
    const t = task(w, 'a');
    run(w, t.id, 'work');
    w.db.run('UPDATE tasks SET attempt = 1, review_round = 2 WHERE id = ?', t.id);
    pauseTask(w.db, t.id, { actor: 'user:cli' });
    assert.throws(() => resumeTask(w.db, task(w, 'b').id, { actor: 'user:cli' }), /세워 둔 작업이 아닙니다/);
    const r = resumeTask(w.db, t.id, { note: '테스트부터 보라', actor: 'user:cli' });
    assert.equal(r.status, 'queued');
    assert.equal(r.stage, 'work');
    assert.equal(r.attempt, 1);
    assert.equal(r.review_round, 2);
    assert.equal(taskPauseInfo(r), null);
    assert.equal(r.pause_seq, 1, '이어 가도 세움 횟수는 줄지 않는다');
    const c = w.db.get('SELECT * FROM comments WHERE task_id = ?', t.id)!;
    assert.equal(c.body, '테스트부터 보라');
    assert.equal(c.consumed_at, null);
    assert.equal(events(w, t.id, 'task.resumed').length, 1);
    // 엔진이 꺼내 쓰는 표시: 도는 실행을 끊고 세웠으니 사정 글이 붙는다. 한 번 꺼내면 지워진다.
    const h = takeRunHints(w.db, t.id);
    assert.equal(h.resume_note, PAUSE_RESUME_NOTE);
    assert.equal(h.fresh_session, false);
    assert.deepEqual(takeRunHints(w.db, t.id), { resume_note: null, fresh_session: false });
    assert.equal(taskStartBlock(w.db, t.id), null);
  } finally {
    w.cleanup();
  }
});

test('도는 중이 아닐 때 세웠다 이어 가면 사정 글은 붙지 않는다', () => {
  const w = world();
  try {
    const t = task(w, 'a');
    pauseTask(w.db, t.id, { actor: 'user:cli' });
    resumeTask(w.db, t.id, { actor: 'user:cli' });
    assert.equal(takeRunHints(w.db, t.id).resume_note, null);
  } finally {
    w.cleanup();
  }
});

test('세움 횟수는 세울 때마다 늘고, 이어 감 · 취소 · DB 다시 열기 뒤에도 줄지 않는다 — 세운 직후 이어 가기는 거절되지 않는다', () => {
  const home = tmp('home');
  const repo = makeRepo();
  let db = openDb(home);
  try {
    const { account } = addAccount(db, { name: 'acc-main', runner: 'fake' }, 'test');
    const worker = addProfile(db, { name: 'worker', runner: 'fake', account: account.id }, 'test');
    addProject(db, { name: 'demo', path: repo, merge_policy: 'auto', default_profile: worker.id }, 'test');
    const t = createTask(db, { project: 'demo', title: 'a', body: 'x' }, 'test').task;
    transition(db, t.id, { status: 'running', reason: '시험', actor: 'test' });
    startRun(db, { task_id: t.id, stage: 'work', attempt: 0 }); // 앞 실행은 아직 끝나지 않았다(엔진이 끊기 전)
    pauseTask(db, t.id, { actor: 'user:cli', reason: '잠깐' });
    resumeTask(db, t.id, { actor: 'user:cli' }); // 세운 직후 — 앞 실행이 아직 running이어도 받는다
    pauseTask(db, t.id, { actor: 'user:cli', reason: '다시 잠깐' });
    assert.equal(getTask(db, t.id).pause_seq, 2);
    db.close();
    db = openDb(home);
    const again = getTask(db, t.id);
    assert.equal(again.pause_seq, 2);
    assert.equal(taskPauseInfo(again)!.reason, '다시 잠깐', '서버를 다시 띄워도 세움이 남는다');
    // 세운 작업도 취소한다. 끝난 작업에는 세움 표시가 보이지 않고 횟수는 그대로.
    cancelTask(db, t.id, '', 'user:cli');
    const c = getTask(db, t.id);
    assert.equal(c.status, 'cancelled');
    assert.equal(taskPauseInfo(c), null);
    assert.equal(c.pause_seq, 2);
  } finally {
    db.close();
    rmSync(home, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

test('서 있는 까닭: 세운 작업은 "세워 둠 — 누가 · 언제 · 까닭"이고, 그것을 앞 작업으로 기다리는 뒤 작업의 뿌리 원인이다', () => {
  const w = world();
  try {
    engineOn(w);
    const a = task(w, 'a');
    const b = task(w, 'b', { after: a.id });
    pauseTask(w.db, a.id, { actor: 'user:web', reason: '계정 한도', now: T0 });
    const ra = rootBlocker(w.db, a.id)!;
    assert.equal(ra.kind, 'task_paused');
    assert.match(ra.text, /^세워 둠 — 사용자\(웹\) .* · 계정 한도 · 이어 가기: iris task resume/);
    assert.equal(ra.pause?.actor, 'user:web');
    const rb = rootBlocker(w.db, b.id)!;
    assert.equal(rb.kind, 'task_paused');
    assert.equal(rb.task_id, a.id);
    assert.deepEqual(rb.path, [b.id, a.id]);
    const g = stalledGroups(w.db).find((x) => x.blocker.kind === 'task_paused')!;
    assert.deepEqual(g.tasks.sort(), [a.id, b.id].sort());
    // 큐 전체 멈춤과 함께 걸리면 까닭은 둘 다 보인다. 이어 가도 큐가 멈춰 있으면 시작하지 않는다.
    pauseQueue(w.db, { actor: 'user:cli', reason: '배포' });
    assert.match(rootBlocker(w.db, a.id)!.text, /세워 둠 — .* · 큐도 멈춤 — 사용자\(CLI\) · 배포/);
    assert.equal(taskStartBlock(w.db, a.id)?.kind, 'task_paused');
    resumeTask(w.db, a.id, { actor: 'user:cli' });
    assert.equal(rootBlocker(w.db, a.id)!.kind, 'queue_paused');
    assert.equal(taskStartBlock(w.db, a.id)?.kind, 'queue_paused');
    resumeQueue(w.db, { actor: 'user:cli' });
    assert.equal(taskStartBlock(w.db, a.id), null);
  } finally {
    w.cleanup();
  }
});

test('세운 작업은 동시 실행 수를 차지하지 않고, 검증 차례 · 겹침 상대로도 세지 않는다', () => {
  const w = world();
  try {
    engineOn(w);
    updateProject(w.db, 'demo', { parallel: 1 }, 'test');
    const a = task(w, 'a', { touches: 'src/**' });
    const b = task(w, 'b', { touches: 'src/**' });
    run(w, a.id, 'work');
    startRun(w.db, { task_id: a.id, stage: 'work', attempt: 0 });
    // 세우기 전: a가 돌고 있어 b는 겹침으로 기다린다.
    assert.ok(overlapWait(overlapContext(w.db), b.id, () => true).wait);
    pauseTask(w.db, a.id, { actor: 'user:cli' });
    const holders = w.db.all<{ id: string; project_id: string }>("SELECT id, project_id FROM tasks WHERE status = 'running'");
    assert.equal(holders.length, 0, '세운 작업은 running이 아니다');
    assert.equal(limitWait(limitConfig(w.db, 0)!, { id: b.id, project_id: w.project.id }, holders), null);
    assert.equal(overlapWait(overlapContext(w.db), b.id, () => true).wait, null, '세운 작업은 겹침으로 다른 작업을 막지 않는다');
    assert.equal(rootBlocker(w.db, b.id)!.kind, 'queued');
    // 검증 차례: 세운 검증 작업은 앞선 차례로 세지 않는다.
    const v1 = task(w, 'v1');
    const v2 = task(w, 'v2');
    transition(w.db, v1.id, { status: 'queued', stage: 'verify', reason: '시험', actor: 'test' });
    transition(w.db, v2.id, { status: 'queued', stage: 'verify', reason: '시험', actor: 'test' });
    w.db.run('UPDATE tasks SET verify_since = 1 WHERE id = ?', v1.id);
    assert.equal(rootBlocker(w.db, v2.id)!.kind, 'verify_turn');
    pauseTask(w.db, v1.id, { actor: 'user:cli' });
    assert.notEqual(rootBlocker(w.db, v2.id)!.kind, 'verify_turn');
  } finally {
    w.cleanup();
  }
});

test('wait: 세운 작업만 남으면 idle이고, 세움 · 이어 감은 change로 잡힌다', () => {
  const w = world();
  try {
    const t = task(w, 'a');
    const scope = { tasks: [], project: null };
    const s0 = waitSnapshot(w.db, scope);
    assert.equal(waitReason(s0, s0, ['idle']), null);
    pauseTask(w.db, t.id, { actor: 'user:cli' });
    const s1 = waitSnapshot(w.db, scope);
    assert.equal(waitReason(s1, s1, ['idle']), 'idle');
    assert.equal(waitReason(s0, s1, ['change']), 'change', '대기열 작업을 세우면(상태 그대로) change');
    resumeTask(w.db, t.id, { actor: 'user:cli' });
    const s2 = waitSnapshot(w.db, scope);
    assert.equal(waitReason(s1, s2, ['change']), 'change');
    assert.equal(waitReason(s2, s2, ['idle']), null);
  } finally {
    w.cleanup();
  }
});

test('조용한 실행: 세울 때 열린 경고를 닫고, 세운 작업의 (아직 끊기지 않은) 실행에는 새로 열지 않는다', () => {
  const w = world();
  try {
    const t = task(w, 'a');
    run(w, t.id, 'work');
    const runId = startRun(w.db, { task_id: t.id, stage: 'work', attempt: 0 });
    noteRunProgress(w.db, runId, { activity: '읽음', activity_at: T0, steps: 1, model: null });
    assert.equal(quietRunTick(w.db, { at: T0 + 25 * m, verify: [] }).opened.length, 1);
    pauseTask(w.db, t.id, { actor: 'user:cli' });
    const it = w.db.get('SELECT * FROM inbox WHERE kind = ? AND task_id = ?', QUIET_KIND, t.id)!;
    assert.equal(it.status, 'resolved');
    assert.equal(it.resolution, 'task_paused');
    // 엔진이 아직 실행을 끊지 않았어도(실행 running) 되풀이 간격 뒤에 다시 열지 않는다.
    assert.equal(quietRunTick(w.db, { at: T0 + 200 * m, verify: [] }).opened.length, 0);
  } finally {
    w.cleanup();
  }
});

test('세운 확인 필요 작업에 확인함에서 답해 대기열로 가도 세움은 남아 시작하지 않는다', () => {
  const w = world();
  try {
    const t = task(w, 'a');
    transition(w.db, t.id, { status: 'needs_user', reason: '확인', actor: 'test' });
    const ibx = addInbox(w.db, { kind: 'brief_missing', task_id: t.id, project_id: w.project.id, title: '지시문 없음', options: [{ id: 'retry', label: '다시', effect: '다시' }] }, 'test')!;
    pauseTask(w.db, t.id, { actor: 'user:cli' });
    resolveInbox(w.db, ibx, 'retry', undefined, 'user:cli');
    assert.equal(getTask(w.db, t.id).status, 'queued');
    assert.equal(taskStartBlock(w.db, t.id)?.kind, 'task_paused');
  } finally {
    w.cleanup();
  }
});

test('조용한 실행: 엔진이 넘긴 검증 실행도 세운 작업 것이면 경고를 열지 않는다(세운 직후 엔진이 아직 끊기 전)', () => {
  const w = world();
  try {
    const t = task(w, 'a');
    run(w, t.id, 'verify');
    const v = { key: `verify:${t.id}`, stage: 'verify' as const, task_id: t.id, project_id: w.project.id, run_id: null as unknown as string, mark: null, command: 'npm test', started_at: T0, last_activity: T0, stage_timeout_min: 60 };
    pauseTask(w.db, t.id, { actor: 'user:cli' });
    assert.equal(quietRunTick(w.db, { at: T0 + 200 * m, verify: [v] }).opened.length, 0);
    assert.equal(w.db.get('SELECT COUNT(*) AS n FROM inbox WHERE kind = ? AND task_id = ?', QUIET_KIND, t.id)!.n, 0);
    // 이어 간 뒤 같은 검증이 조용하면 다시 연다(세움만 걸렀다는 확인).
    resumeTask(w.db, t.id, { actor: 'user:cli' });
    assert.equal(quietRunTick(w.db, { at: T0 + 200 * m, verify: [v] }).opened.length, 1);
  } finally {
    w.cleanup();
  }
});

test('서 있는 것: 확인 요청이 없는 예정 작업도 세우면 "세워 둠" 묶음에 나온다', () => {
  const w = world();
  try {
    engineOn(w);
    const p = createTask(w.db, { project: 'demo', title: '예정', planned: true }, 'test').task;
    assert.equal(stalledGroups(w.db).some((g) => g.tasks.includes(p.id)), false, '세우기 전 확인 요청 없는 예정 작업은 서 있는 것이 아니다');
    pauseTask(w.db, p.id, { actor: 'user:cli', reason: '나중에' });
    const g = stalledGroups(w.db).find((x) => x.tasks.includes(p.id));
    assert.equal(g?.blocker.kind, 'task_paused');
    assert.match(g!.blocker.text, /^세워 둠 — .* · 나중에/);
  } finally {
    w.cleanup();
  }
});
