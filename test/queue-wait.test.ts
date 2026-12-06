// 개선 후보 5: iris wait(상태가 바뀔 때까지 기다리기)의 판정과 큐 멈춤 · 재개(iris queue pause|resume|status).
// 판정은 src/core/wait.ts의 순수 함수(waitReason)에, 멈춤은 엔진(가짜 실행기 · hold 파일로 실행이 끝나는 때를 시험이 정한다)에 건다.
// 임시 홈에서만 돈다. 시간에 기대지 않고 상태가 될 때까지 틱을 돌린다(W-05).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { world, fake, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addInbox, createTask, transition } from '../src/core/tasks.ts';
import { addProject } from '../src/core/config.ts';
import { Engine } from '../src/engine/engine.ts';
import { parseWaitUntil, resolveWaitScope, taskSettled, waitReason, waitSnapshot, waitingEntered, WAIT_TIMEOUT_EXIT, type WaitCond } from '../src/core/wait.ts';
import { markPausedQueued, pauseQueue, queueHeadLine, queueState, resumeQueue, QUEUE_PAUSED_MARK } from '../src/core/queue-pause.ts';
import { getSettings, updateSettings } from '../src/core/settings.ts';
import { createApp } from '../src/server/server.ts';
import { queuePauseText, queuePaused } from '../web/src/queuePause.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function cli(home: string, args: string[], env: Record<string, string> = {}) {
  const base: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete base.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env: { ...base, ...env } });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout, stderr: r.stderr };
}

const OPT = [{ id: 'ok', label: '확인', effect: '닫는다' }];
const set = (w: World, id: string, cols: Row) => w.db.run(`UPDATE tasks SET ${Object.keys(cols).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(cols), id);
const task = (w: World, title: string, extra: Row = {}) => createTask(w.db, { project: 'demo', title, body: fake({ work: [{ write: { [`${title}.txt`]: '1' } }] }), ...extra }, 'test').task;
const judge = (w: World, conds: WaitCond[], o: { tasks?: string[]; project?: string } = {}) => {
  const scope = resolveWaitScope(w.db, { ...o, conds });
  const start = waitSnapshot(w.db, scope);
  return { scope, start, now: () => waitReason(start, waitSnapshot(w.db, scope), conds) };
};
/** 조건이 될 때까지 엔진 틱을 돌린다(고정 기다림 없이). */
async function until(e: Engine, cond: () => boolean, what: string, ms = 30_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`기다림 시간 초과: ${what}`);
    await e.tick();
    await new Promise((r) => setTimeout(r, 10));
  }
}
const status = (w: World, id: string) => w.db.get('SELECT status, stage, status_reason FROM tasks WHERE id = ?', id)!;

// ── A. 판정 ──

test('wait 조건 글: 기본은 inbox,idle, 쉼표로 여럿, 모르는 조건 · 빈 글은 bad_args. done은 --task가 있어야 한다', () => {
  assert.deepEqual(parseWaitUntil(undefined), ['inbox', 'idle']);
  assert.deepEqual(parseWaitUntil('done, change'), ['done', 'change']);
  assert.throws(() => parseWaitUntil('nope'), /모르는 조건/);
  assert.throws(() => parseWaitUntil(' , '), /조건을 주세요/);
  const w = world();
  try {
    assert.throws(() => resolveWaitScope(w.db, { conds: ['done'] }), /--task/);
    assert.throws(() => resolveWaitScope(w.db, { tasks: ['t_none'], conds: ['idle'] }), /찾을 수 없습니다/);
    assert.throws(() => resolveWaitScope(w.db, { project: 'nope', conds: ['idle'] }), /찾을 수 없습니다/);
  } finally { w.cleanup(); }
});

test('① inbox: 작업에 묶인 대기 요청이 생기면 참, 대화에서 나온 요청(task_id 없음)만 있으면 거짓', () => {
  const w = world();
  try {
    const t = task(w, 'a');
    set(w, t.id, { status: 'needs_user' });
    const j = judge(w, ['inbox']);
    assert.equal(j.now(), null);
    addInbox(w.db, { kind: 'config_error', title: '대화에서 나온 요청', options: OPT }, 'test');
    assert.equal(j.now(), null, '대화에서 나온 요청은 세지 않는다');
    addInbox(w.db, { kind: 'config_error', task_id: t.id, project_id: w.project.id, title: '작업 요청', options: OPT }, 'test');
    assert.equal(j.now(), 'inbox');
    assert.equal(waitSnapshot(w.db, j.scope).inbox.length, 1);
  } finally { w.cleanup(); }
});

test('② idle: 대기열 · 실행 · 계정 대기가 0이면 참, 예정 · 확인 필요만 남아도 참', () => {
  const w = world();
  try {
    const a = task(w, 'a');
    const j = judge(w, ['idle']);
    assert.equal(j.now(), null, '대기열이 있으면 거짓');
    for (const s of ['running', 'waiting']) {
      set(w, a.id, { status: s });
      assert.equal(j.now(), null, `${s}이면 거짓`);
    }
    set(w, a.id, { status: 'needs_user' });
    createTask(w.db, { project: 'demo', title: '예정', planned: true } as any, 'test');
    assert.equal(j.now(), 'idle', '확인 필요 · 예정만 남음');
    set(w, a.id, { status: 'done' });
    assert.equal(j.now(), 'idle');
  } finally { w.cleanup(); }
});

test('③ done: 나뉜 작업은 조각이 다 끝나야 참(완료 또는 취소), 나뉘지 않은 작업은 완료 · 취소면 참', () => {
  const w = world();
  try {
    const plain = task(w, 'plain');
    const parent = task(w, 'parent');
    const j1 = judge(w, ['done'], { tasks: [plain.id] });
    assert.equal(j1.now(), null);
    set(w, plain.id, { status: 'cancelled' });
    assert.equal(j1.now(), 'done', '취소도 끝남');

    // 나뉜 작업: 반영 뒤 조각 둘이 올라옴.
    set(w, parent.id, { status: 'done', then_briefs: JSON.stringify({ glob: `docs/tasks/split/${parent.id}-*.md`, project_id: null, model: null, max: 8, auto: true }), chain_state: 'pending' });
    const j2 = judge(w, ['done'], { tasks: [parent.id] });
    assert.equal(j2.now(), null, '조각을 올리기 전');
    const c1 = createTask(w.db, { project: 'demo', title: 'c1', chain_parent: parent.id, chain_seq: 1 } as any, 'test').task;
    const c2 = createTask(w.db, { project: 'demo', title: 'c2', chain_parent: parent.id, chain_seq: 2 } as any, 'test').task;
    set(w, parent.id, { chain_state: 'spawned' });
    assert.equal(j2.now(), null, '조각이 대기열');
    set(w, c1.id, { status: 'done' });
    assert.equal(j2.now(), null, '조각 하나만 끝남');
    set(w, c2.id, { status: 'cancelled' });
    assert.equal(j2.now(), 'done', '조각이 모두 완료 · 취소');
    // 범위에 조각이 든다: 조각의 확인 요청도 inbox로 센다.
    set(w, c2.id, { status: 'needs_user' });
    addInbox(w.db, { kind: 'config_error', task_id: c2.id, project_id: w.project.id, title: '조각 요청', options: OPT }, 'test');
    assert.equal(judge(w, ['inbox'], { tasks: [parent.id] }).now(), 'inbox');
  } finally { w.cleanup(); }
});

test('④ change: 범위 안 작업의 상태 · 단계가 시작 때와 달라지면 참', () => {
  const w = world();
  try {
    const a = task(w, 'a');
    const j = judge(w, ['change']);
    assert.equal(j.now(), null);
    set(w, a.id, { status: 'running' });
    assert.equal(j.now(), 'change', '상태');
    const j2 = judge(w, ['change']);
    set(w, a.id, { stage: 'verify' });
    assert.equal(j2.now(), 'change', '단계');
    const j3 = judge(w, ['change']);
    task(w, 'b');
    assert.equal(j3.now(), 'change', '범위에 새로 든 작업');
  } finally { w.cleanup(); }
});

test('⑤ 범위: --task · --project 밖의 작업 · 요청은 세지 않는다', () => {
  const w = world();
  try {
    const other = addProject(w.db, { name: 'other', path: w.repo, default_profile: w.worker.id }, 'test');
    const a = task(w, 'a');
    const b = task(w, 'b');
    const x = createTask(w.db, { project: 'other', title: 'x', body: fake({}) }, 'test').task;
    set(w, a.id, { status: 'done' });
    // --task a: b(대기열) · x(대기열)는 밖 — idle.
    assert.equal(judge(w, ['idle'], { tasks: [a.id] }).now(), 'idle');
    // --project other: x만 — 대기열이라 거짓, demo의 요청은 세지 않는다.
    const jp = judge(w, ['idle', 'inbox', 'change'], { project: 'other' });
    addInbox(w.db, { kind: 'config_error', task_id: b.id, project_id: w.project.id, title: 'demo 요청', options: OPT }, 'test');
    set(w, b.id, { status: 'running' });
    assert.equal(jp.now(), null, '범위 밖의 요청 · 변화');
    set(w, x.id, { status: 'cancelled' });
    assert.equal(jp.now(), 'idle');
    assert.equal(other.name, 'other');
  } finally { w.cleanup(); }
});

test('계정 한도 대기에 새로 든 작업을 알아본다(끝나는 조건은 아니다)', () => {
  const w = world();
  try {
    const a = task(w, 'a');
    const scope = resolveWaitScope(w.db, { conds: ['idle'] });
    const prev = waitSnapshot(w.db, scope);
    set(w, a.id, { status: 'waiting', wait_until: Date.now() + 60_000 });
    const cur = waitSnapshot(w.db, scope);
    assert.deepEqual(waitingEntered(prev, cur).map((t) => t.id), [a.id]);
    assert.equal(waitReason(prev, cur, ['idle']), null, '계정 대기는 idle이 아니다');
  } finally { w.cleanup(); }
});

test('⑥ iris wait: --timeout이 지나면 124와 메시지, 조건이 이미 참이면 바로 0으로 끝나며 사유 · 요약을 찍는다(--json은 {reason, tasks, inbox})', () => {
  const w = world();
  try {
    const t = task(w, 'a');
    // 엔진이 꺼진 채 대기열 작업이 있으므로 idle은 오지 않는다. --timeout 0.02분(1.2초).
    const r = cli(w.db.home, ['wait', '--until', 'idle', '--timeout', '0.02']);
    assert.equal(r.code, WAIT_TIMEOUT_EXIT, r.out);
    assert.match(r.out, /시간이 지남/);
    assert.match(r.stderr, /엔진이 꺼져 있어/, '엔진이 꺼져 있으면 한 번 경고');
    addInbox(w.db, { kind: 'config_error', task_id: t.id, project_id: w.project.id, title: '작업 요청', options: OPT }, 'test');
    const ok = cli(w.db.home, ['wait']);
    assert.equal(ok.code, 0, ok.out);
    assert.match(ok.out, /확인 요청/);
    assert.match(ok.out, /작업 요청/);
    assert.match(ok.out, new RegExp(t.id));
    const js = JSON.parse(cli(w.db.home, ['wait', '--json']).stdout);
    assert.equal(js.reason, 'inbox');
    assert.equal(js.tasks[0].id, t.id);
    assert.equal(js.inbox[0].title, '작업 요청');
    const bad = cli(w.db.home, ['wait', '--timeout', 'x']);
    assert.equal(bad.code, 1, bad.out);
  } finally { w.cleanup(); }
});

// ── B. 큐 멈춤 ──

test('⑦⑧ 큐 멈춤: 대기열 작업은 시작하지 않고, 돌던 실행은 끝나되 다음 단계로 넘어가지 않으며, 새 엔진에서도 멈춤이 유지되고, 재개하면 이어 간다', async () => {
  const w = world();
  const hold = join(w.db.home, 'release');
  let e2: Engine | null = null;
  try {
    const a = createTask(w.db, { project: 'demo', title: 'a', body: fake({ work: [{ hold, write: { 'a.txt': '1' } }] }) }, 'test').task;
    await until(w.engine, () => status(w, a.id).status === 'running' && w.engine.active.size === 1, 'a가 작업 단계 실행');
    const p = pauseQueue(w.db, { actor: 'user:cli', reason: '배포 확인' });
    assert.equal(p.paused, true);
    assert.equal(p.running, 1);
    const b = task(w, 'b');
    writeFileSync(hold, '');
    await until(w.engine, () => w.engine.active.size === 0, '돌던 실행이 끝남');
    for (let i = 0; i < 5; i++) await w.engine.tick();
    const sa = status(w, a.id);
    assert.equal(sa.status, 'queued', '작업 실행은 끝났지만');
    assert.equal(sa.stage, 'verify', '검증 단계를 시작하지 않고 대기열에');
    assert.ok(sa.status_reason.startsWith(QUEUE_PAUSED_MARK), `사유 글에 큐 멈춤: ${sa.status_reason}`);
    assert.equal(status(w, b.id).status, 'queued');
    assert.equal(w.db.get('SELECT count(*) AS n FROM runs WHERE task_id = ?', b.id)!.n, 0, 'b는 시작하지 않음');
    assert.match(status(w, b.id).status_reason, /^큐 멈춤 · /);
    await w.engine.drain(5_000); // 멈춘 큐에서는 drain이 기다리지 않는다
    // 멈춘 채 실행 0 → wait(idle)이 paused로 끝난다(⑩).
    assert.equal(judge(w, ['inbox', 'idle']).now(), 'paused');
    assert.equal(judge(w, ['inbox']).now(), null, 'idle이 없으면 paused로 끝나지 않는다');
    // 서버를 다시 띄운 것(새 엔진 인스턴스): 멈춤은 DB에 남아 그대로다.
    await w.engine.stop();
    e2 = new Engine(w.db, { tickMs: 10 });
    for (let i = 0; i < 5; i++) await e2.tick();
    assert.equal(e2.active.size, 0, '새 엔진도 시작하지 않음');
    assert.equal(getSettings(w.db).queue_pause?.reason, '배포 확인');
    assert.equal(status(w, b.id).status, 'queued');
    const r = resumeQueue(w.db, { actor: 'ext-agent:cli' });
    assert.equal(r.paused, false);
    assert.ok(!status(w, b.id).status_reason.startsWith(QUEUE_PAUSED_MARK), '재개하면 사유 글의 멈춤을 뗀다');
    await e2.drain(60_000);
    assert.equal(status(w, a.id).status, 'done', '재개 뒤 이어 감');
    assert.equal(status(w, b.id).status, 'done');
  } finally {
    writeFileSync(hold, '');
    await e2?.stop();
    w.cleanup();
  }
});

test('⑨ 멈춤 · 재개 사건에 처리자가 남고, 이미 멈춘 것을 다시 멈추거나 돌고 있는 것을 재개하면 아무것도 남기지 않는다. 설정으로 직접 바꾸지 못한다', () => {
  const w = world();
  try {
    assert.equal(queueHeadLine(w.db), null, '기본은 돎');
    assert.equal(queueState(w.db).paused, false);
    const p = pauseQueue(w.db, { actor: 'ext-agent:cli', reason: '  ' });
    assert.equal(p.changed, true);
    assert.equal(p.reason, null, '빈 사유는 없음으로');
    assert.equal(p.actor_label, '에이전트');
    assert.equal(pauseQueue(w.db, { actor: 'user:cli', reason: '덮지 않음' }).changed, false);
    assert.match(queueHeadLine(w.db)!, /^큐 멈춤 — 에이전트 /);
    assert.equal(resumeQueue(w.db, { actor: 'user:web' }).changed, true);
    assert.equal(resumeQueue(w.db, { actor: 'user:web' }).changed, false);
    const evs = w.db.all("SELECT type, actor FROM events WHERE type LIKE 'queue.%' ORDER BY id").map((e) => ({ ...e }));
    assert.deepEqual(evs, [{ type: 'queue.paused', actor: 'ext-agent:cli' }, { type: 'queue.resumed', actor: 'user:web' }]);
    assert.throws(() => updateSettings(w.db, { queue_pause: null } as any, 'user:cli'), /iris queue pause/);
    assert.throws(() => pauseQueue(w.db, { actor: 'user:cli', reason: 'x'.repeat(501) }), /500자/);
  } finally { w.cleanup(); }
});

test('iris queue pause|resume|status (CLI): 에이전트도 멈추고 재개하며, status · task list · iris status 머리에 한 줄, wait는 paused로 끝난다', () => {
  const w = world();
  try {
    task(w, 'a');
    const p = cli(w.db.home, ['queue', 'pause', '--reason', '점검 중', '--as', 'agent']);
    assert.equal(p.code, 0, p.out);
    assert.match(p.out, /큐 멈춤/);
    const st = cli(w.db.home, ['queue', 'status']);
    assert.match(st.out, /큐 멈춤 — 에이전트 .*점검 중/);
    assert.match(st.out, /돌고 있는 실행 0개/);
    assert.equal(JSON.parse(cli(w.db.home, ['queue', 'status', '--json']).stdout).paused, true);
    for (const args of [['status'], ['task', 'list'], ['doctor']]) assert.match(cli(w.db.home, args).out, /큐 멈춤 — 에이전트/, args.join(' '));
    const wt = cli(w.db.home, ['wait', '--json']);
    assert.equal(wt.code, 0, wt.out);
    assert.equal(JSON.parse(wt.stdout).reason, 'paused');
    const r = cli(w.db.home, ['queue', 'resume']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /재개/);
    assert.doesNotMatch(cli(w.db.home, ['status']).out, /큐 멈춤/);
    assert.equal(cli(w.db.home, ['queue', 'nope']).code, 1);
    const evs = w.db.all("SELECT type, actor FROM events WHERE type LIKE 'queue.%' ORDER BY id").map((e) => ({ ...e }));
    assert.deepEqual(evs, [{ type: 'queue.paused', actor: 'ext-agent:cli' }, { type: 'queue.resumed', actor: 'user:cli' }]);
  } finally { w.cleanup(); }
});

test('API: GET /api/queue · POST /api/queue/pause · resume, /api/state에 queue', async () => {
  const w = world();
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  try {
    const { port } = await app.listen();
    const call = async (method: string, path: string, body?: unknown) => {
      const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, json: await r.json() as Row };
    };
    assert.equal((await call('GET', '/api/queue')).json.paused, false);
    const p = await call('POST', '/api/queue/pause', { reason: '웹에서 멈춤' });
    assert.equal(p.status, 200);
    assert.equal(p.json.paused, true);
    assert.equal(p.json.actor, 'user:web');
    assert.equal(p.json.reason, '웹에서 멈춤');
    assert.equal((await call('GET', '/api/state')).json.queue.paused, true);
    assert.equal((await call('POST', '/api/queue/pause', { reason: 3 })).status, 400);
    const r = await call('POST', '/api/queue/resume', {});
    assert.equal(r.json.paused, false);
    assert.equal(w.db.get("SELECT actor FROM events WHERE type = 'queue.resumed'")!.actor, 'user:web');
  } finally {
    await app.close();
    w.cleanup();
  }
});

test('엔진 쪽 확인: 멈춘 동안에도 transition(밖에서 다시 시도 등)은 대기열에 둘 뿐 시작되지 않는다', async () => {
  const w = world();
  try {
    pauseQueue(w.db, { actor: 'user:cli' });
    const a = task(w, 'a');
    set(w, a.id, { status: 'needs_user' });
    transition(w.db, a.id, { status: 'queued', reason: '다시 시도', actor: 'user:cli' });
    for (let i = 0; i < 5; i++) await w.engine.tick();
    assert.equal(status(w, a.id).status, 'queued');
    assert.equal(w.engine.active.size, 0);
  } finally { w.cleanup(); }
});

test('멈춤 확인과 단계 선점은 한 트랜잭션이다: 엔진이 "돎"을 읽은 뒤 선점하기 전에 멈추면 대기열 작업을 시작하지 않는다', async () => {
  const w = world();
  try {
    const a = task(w, 'a');
    const e = w.engine as any;
    const orig = e.readyToStart.bind(e);
    // 틱이 멈춤 여부를 읽은 뒤 · 선점하기 전에 다른 프로세스가 멈춘 것을 흉내 낸다.
    e.readyToStart = (id: string) => {
      pauseQueue(w.db, { actor: 'ext-agent:cli' });
      return orig(id);
    };
    for (let i = 0; i < 3; i++) await w.engine.tick();
    assert.equal(status(w, a.id).status, 'queued');
    assert.equal(w.engine.active.size, 0);
    assert.equal(w.db.get('SELECT count(*) AS n FROM runs WHERE task_id = ?', a.id)!.n, 0, '실행을 시작하지 않음');
  } finally { w.cleanup(); }
});

test('멈춤 확인과 단계 선점은 한 트랜잭션이다: 실행이 끝난 뒤 다음 단계를 선점하기 직전에 멈추면 다음 단계를 시작하지 않는다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const a = task(w, 'a');
    const e = w.engine as any;
    const orig = e.verifyWait.bind(e);
    // 작업 단계가 끝난 뒤(단계가 verify) 다음 단계 선점 직전에 다른 프로세스가 멈춘 것을 흉내 낸다.
    e.verifyWait = (id: string) => {
      if (status(w, id).stage === 'verify') pauseQueue(w.db, { actor: 'ext-agent:cli' });
      return orig(id);
    };
    await until(w.engine, () => status(w, a.id).stage === 'verify' && w.engine.active.size === 0, '작업 단계가 끝남');
    for (let i = 0; i < 3; i++) await w.engine.tick();
    const sa = status(w, a.id);
    assert.equal(sa.status, 'queued');
    assert.equal(sa.stage, 'verify', '검증 단계를 시작하지 않음');
    assert.equal(w.db.get("SELECT count(*) AS n FROM evidence WHERE task_id = ? AND kind = 'verify'", a.id)!.n, 0, '검증 명령을 돌리지 않음');
    resumeQueue(w.db, { actor: 'user:cli' });
    e.verifyWait = orig;
    await w.engine.drain(60_000);
    assert.equal(status(w, a.id).status, 'done', '재개하면 이어 간다');
  } finally { w.cleanup(); }
});

test('범위를 준 wait(idle)는 범위 안의 실행만 본다: 큐가 멈췄고 범위 안에 도는 것이 없으면 범위 밖 실행이 남아 있어도 paused로 끝난다', () => {
  const w = world();
  try {
    addProject(w.db, { name: 'other', path: w.repo, merge_policy: 'auto', default_profile: w.worker.id }, 'test');
    const a = task(w, 'a');
    const b = createTask(w.db, { project: 'other', title: 'b', body: fake({ work: [{ write: { 'b.txt': '1' } }] }) }, 'test').task;
    set(w, a.id, { status: 'running' });
    pauseQueue(w.db, { actor: 'user:cli' });
    assert.equal(judge(w, ['idle'], { project: 'other' }).now(), 'paused', '범위 안(other)에는 도는 것이 없다 — 재개 전에는 진행되지 않는다');
    assert.equal(judge(w, ['idle'], { project: 'demo' }).now(), null, '범위 안(demo)에 도는 실행이 있으면 기다린다');
    assert.equal(judge(w, ['idle']).now(), null, '범위가 전체면 도는 실행이 끝날 때까지 기다린다');
    assert.equal(status(w, b.id).status, 'queued');
  } finally { w.cleanup(); }
});

test('done: 취소된 작업이라도 이어 올린 조각이 아직 돌고 있으면 끝난 것이 아니다', () => {
  const w = world();
  try {
    const p = task(w, 'p');
    const c = task(w, 'c');
    set(w, p.id, { status: 'cancelled' });
    set(w, c.id, { chain_parent: p.id, chain_seq: 1, status: 'running' });
    assert.equal(taskSettled(w.db, p.id), false, '조각이 도는 중');
    set(w, c.id, { status: 'done' });
    assert.equal(taskSettled(w.db, p.id), true, '조각까지 끝남');
  } finally { w.cleanup(); }
});

test('멈춤 사유 붙이기는 멈춤을 다시 확인한다: 재개된 뒤에는 대기열 사유에 "큐 멈춤"을 붙이지 않는다', () => {
  const w = world();
  try {
    const a = task(w, 'a');
    markPausedQueued(w.db);
    assert.ok(!status(w, a.id).status_reason.startsWith(QUEUE_PAUSED_MARK), '돌고 있는 큐에서는 붙이지 않는다');
    pauseQueue(w.db, { actor: 'user:cli' });
    markPausedQueued(w.db);
    assert.ok(status(w, a.id).status_reason.startsWith(QUEUE_PAUSED_MARK));
  } finally { w.cleanup(); }
});

test('웹 표시 글: 멈춤일 때만 띄우고, 누가 · 언제 · 사유 · 돌고 있는 실행을 한 줄로', () => {
  const now = Date.parse('2026-12-06T05:00:00');
  assert.equal(queuePaused(null), false);
  assert.equal(queuePaused({ paused: false, since: null, actor: null, actor_label: null, reason: null, running: 0 }), false);
  const q = { paused: true, since: new Date('2026-12-06T04:05:00').toISOString(), actor: 'ext-agent:cli', actor_label: '에이전트', reason: '배포 확인', running: 2 };
  assert.equal(queuePaused(q), true);
  assert.equal(queuePauseText(q, now), '에이전트 · 04:05부터 · 사유: 배포 확인 · 돌고 있는 실행 2개는 끝까지 갑니다');
  assert.equal(queuePauseText({ ...q, reason: null, running: 0, since: new Date('2026-12-05T04:05:00').toISOString() }, now), '에이전트 · 12-05 04:05부터 · 새 단계를 시작하지 않습니다');
});
