// 오래 조용한 실행 경고 2/3(작업 t_4ysb5gmx): 확인함 선택지 셋(계속 기다림 · 멈추고 다시 시도 · 작업 취소)의 결과와 알림(실행마다 한 번).
// 시각은 모두 넣어 주는 값이다(고정 기다림 없음). 임시 홈에서만 돈다. 밖으로 접속하지 않는다(웹훅은 fetch를 가로챈다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { world, fake, gitIn } from './helpers.ts';
import type { Db, Row } from '../src/core/db.ts';
import { createTask, startRun, finishRun, noteRunProgress, transition, getTask, resolveInbox, listInbox, addEvidence, addInbox } from '../src/core/tasks.ts';
import { updateSettings } from '../src/core/settings.ts';
import { notifiesNow } from '../src/core/inbox-owner.ts';
import { osNotifyOnce, type Notice } from '../src/core/osnotify.ts';
import { checkStaleInbox } from '../src/core/supervise.ts';
import { updateProject } from '../src/core/config.ts';
import { AGENT_NOTE_ACTOR } from '../src/core/decisions.ts';
import { quietRunTick, QUIET_KIND, type QuietRun } from '../src/core/quiet-run.ts';
import { inboxNotifiable } from '../web/src/webNotify.ts';

const m = 60_000;
const T0 = 1_800_000_000_000;

function quietItem(db: Db): Row {
  const it = db.get("SELECT * FROM inbox WHERE kind = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1", QUIET_KIND);
  assert.ok(it, '열린 조용함 항목');
  return it!;
}

/** stage 단계에서 돌고 있는 작업과, 그 실행이 조용해서 열린 항목. */
function quietWork(db: Db, stage: 'work' | 'review' = 'work'): { t: Row; runId: string; item: Row } {
  const { task } = createTask(db, { project: 'demo', title: '조용한 작업', body: 'x' }, 'test');
  transition(db, task.id, { status: 'running', stage, reason: '시험', actor: 'test' });
  const runId = startRun(db, { task_id: task.id, stage, attempt: 1 });
  noteRunProgress(db, runId, { activity: '파일 읽음', activity_at: T0, steps: 1, model: null });
  const opened = quietRunTick(db, { at: T0 + 25 * m, verify: [] }).opened;
  assert.equal(opened.length, 1);
  return { t: getTask(db, task.id), runId, item: db.get('SELECT * FROM inbox WHERE id = ?', opened[0])! };
}

function vrf(t: Row, over: Partial<QuietRun> = {}): QuietRun {
  return { key: 'vrf_aaa', stage: 'verify', task_id: t.id, project_id: t.project_id, run_id: null, mark: 'vrf_aaa', command: 'npm test', started_at: T0, last_activity: T0, stage_timeout_min: 60, ...over };
}

/** 검증 단계에서 돌고 있는 작업과, 그 검증 명령이 조용해서 열린 항목. */
function quietVerify(db: Db): { t: Row; item: Row } {
  const { task } = createTask(db, { project: 'demo', title: '검증 작업', body: 'x' }, 'test');
  transition(db, task.id, { status: 'running', stage: 'verify', reason: '시험', actor: 'test' });
  // 검증 단계에 들어온 시각을 예전으로 — 다시 대기열에 서면 새로 찍히는지 보려고.
  db.run('UPDATE tasks SET verify_since = 1 WHERE id = ?', task.id);
  const mark = `vrf_${task.id}`;
  const opened = quietRunTick(db, { at: T0 + 25 * m, verify: [vrf(getTask(db, task.id), { key: mark, mark })] }).opened;
  assert.equal(opened.length, 1);
  return { t: getTask(db, task.id), item: db.get('SELECT * FROM inbox WHERE id = ?', opened[0])! };
}

const runStatus = (db: Db, id: string) => db.get('SELECT status FROM runs WHERE id = ?', id)!.status;

// ───────────── 작업 · 검토 실행 ─────────────

test('계속 기다림: 항목만 닫히고 작업은 running · 실행은 그대로', () => {
  const w = world();
  try {
    const { t, runId, item } = quietWork(w.db);
    const r = resolveInbox(w.db, item.id, 'wait', undefined, AGENT_NOTE_ACTOR);
    assert.equal(r.status, 'resolved');
    assert.match(r.outcome, /계속 기다림/);
    const now = getTask(w.db, t.id);
    assert.equal(now.status, 'running');
    assert.equal(now.stage, 'work');
    assert.equal(runStatus(w.db, runId), 'running');
    // 같은 실행이 계속 조용해도 되풀이 간격(60분, 연 때부터) 전에는 다시 열지 않고, 지난 뒤에 다시 연다.
    assert.equal(quietRunTick(w.db, { at: T0 + 80 * m, verify: [] }).opened.length, 0);
    assert.equal(quietRunTick(w.db, { at: T0 + 85 * m, verify: [] }).opened.length, 1);
  } finally {
    w.cleanup();
  }
});

test('멈추고 다시 시도(작업 실행): 같은 단계로 대기열에 — 시도 횟수는 세지 않음, 메모는 작업자에게', () => {
  const w = world();
  try {
    const { t, item } = quietWork(w.db);
    w.db.run('UPDATE tasks SET attempt = 1 WHERE id = ?', t.id);
    const r = resolveInbox(w.db, item.id, 'restart', '테스트 출력을 줄여서 다시 해 보세요', AGENT_NOTE_ACTOR);
    const now = getTask(w.db, t.id);
    assert.equal(now.status, 'queued');
    assert.equal(now.stage, 'work');
    assert.equal(now.attempt, 1, '시도 횟수를 올리지도 되돌리지도 않는다');
    assert.match(now.feedback ?? '', /테스트 출력을 줄여서/);
    assert.match(r.outcome, /다시/);
  } finally {
    w.cleanup();
  }
});

test('멈추고 다시 시도(검토 실행): 검토 단계로 다시 대기열에', () => {
  const w = world();
  try {
    const { t, item } = quietWork(w.db, 'review');
    resolveInbox(w.db, item.id, 'restart', undefined, AGENT_NOTE_ACTOR);
    const now = getTask(w.db, t.id);
    assert.equal(now.status, 'queued');
    assert.equal(now.stage, 'review');
  } finally {
    w.cleanup();
  }
});

test('작업 취소: 작업이 취소됨(실행 중이어도 확인함에서 고른 것이 확인)', () => {
  const w = world();
  try {
    const { t, item } = quietWork(w.db);
    const r = resolveInbox(w.db, item.id, 'cancel', undefined, AGENT_NOTE_ACTOR);
    assert.equal(getTask(w.db, t.id).status, 'cancelled');
    assert.match(r.outcome, /취소/);
  } finally {
    w.cleanup();
  }
});

test('작업 취소: 사용자 몫 요청이 걸려 있으면 에이전트는 취소하지 못함(iris cancel과 같은 검사) — 항목은 대기로 남음', () => {
  const w = world();
  try {
    const { t, item } = quietWork(w.db);
    addInbox(w.db, { kind: 'plan_decision', task_id: t.id, project_id: t.project_id, title: '사용자가 정할 것', options: [{ id: 'answer', label: '답', effect: '시험.' }] }, 'test');
    assert.throws(() => resolveInbox(w.db, item.id, 'cancel', undefined, AGENT_NOTE_ACTOR), /사용자가 정할 요청/);
    assert.equal(getTask(w.db, t.id).status, 'running');
    assert.equal(w.db.get('SELECT status FROM inbox WHERE id = ?', item.id)!.status, 'pending');
  } finally {
    w.cleanup();
  }
});

test('낡은 항목: 실행이 끝났거나 바뀐 뒤에 고르면 실행 · 작업을 건드리지 않고 항목만 닫음(무시)', () => {
  const w = world();
  try {
    for (const choice of ['restart', 'cancel', 'wait']) {
      const { t, runId, item } = quietWork(w.db);
      // 그 실행은 끝나고 같은 작업의 새 실행이 돈다.
      finishRun(w.db, runId, { status: 'ok' });
      const next = startRun(w.db, { task_id: t.id, stage: 'work', attempt: 2 });
      const r = resolveInbox(w.db, item.id, choice, undefined, AGENT_NOTE_ACTOR);
      assert.equal(r.status, 'resolved');
      assert.match(r.outcome, /이미 끝났거나 바뀌어/);
      const now = getTask(w.db, t.id);
      assert.equal(now.status, 'running', choice);
      assert.equal(runStatus(w.db, next), 'running');
      finishRun(w.db, next, { status: 'ok' });
    }
    // 작업이 이미 다른 상태로 넘어갔어도 같다.
    const { t, item } = quietWork(w.db);
    transition(w.db, t.id, { status: 'needs_user', reason: '시험', actor: 'test' });
    resolveInbox(w.db, item.id, 'restart', undefined, AGENT_NOTE_ACTOR);
    assert.equal(getTask(w.db, t.id).status, 'needs_user');
  } finally {
    w.cleanup();
  }
});

// ───────────── 검증 단계 ─────────────

test('검증: 멈추고 다시 시도 → 작업자 없이 검증만 다시 대기열에(검증 차례를 다시 섬)', () => {
  const w = world();
  try {
    const { t, item } = quietVerify(w.db);
    const r = resolveInbox(w.db, item.id, 'restart', undefined, AGENT_NOTE_ACTOR);
    const now = getTask(w.db, t.id);
    assert.equal(now.status, 'queued');
    assert.equal(now.stage, 'verify');
    assert.ok(Number(now.verify_since) > 1, '검증 차례를 새로 선다');
    assert.match(r.outcome, /검증/);
    assert.equal(w.db.get("SELECT count(*) AS n FROM runs WHERE task_id = ? AND stage = 'work'", t.id)!.n, 0);
  } finally {
    w.cleanup();
  }
});

test('검증: 계속 기다림 · 작업 취소는 작업 실행과 같다', () => {
  const w = world();
  try {
    const a = quietVerify(w.db);
    resolveInbox(w.db, a.item.id, 'wait', undefined, AGENT_NOTE_ACTOR);
    assert.equal(getTask(w.db, a.t.id).status, 'running');
    assert.equal(getTask(w.db, a.t.id).stage, 'verify');
    transition(w.db, a.t.id, { status: 'cancelled', reason: '정리', actor: 'test' });
    const b = quietVerify(w.db);
    resolveInbox(w.db, b.item.id, 'cancel', undefined, AGENT_NOTE_ACTOR);
    assert.equal(getTask(w.db, b.t.id).status, 'cancelled');
  } finally {
    w.cleanup();
  }
});

test('검증: 그 검증 명령이 이미 끝난 뒤(뒤에 결과가 적힘)에 고르면 무시, 작업이 다른 단계로 넘어갔어도 무시', () => {
  const w = world();
  try {
    const { t, item } = quietVerify(w.db);
    const ev = addEvidence(w.db, { task_id: t.id, project_id: t.project_id, kind: 'verify', command: 'npm test', passed: true });
    w.db.run('UPDATE evidence SET created_at = ? WHERE id = ?', T0 + 26 * m, ev);
    const r = resolveInbox(w.db, item.id, 'restart', undefined, AGENT_NOTE_ACTOR);
    assert.match(r.outcome, /이미 끝났거나 바뀌어/);
    assert.equal(getTask(w.db, t.id).status, 'running');
    assert.equal(getTask(w.db, t.id).verify_since, 1);

    transition(w.db, t.id, { status: 'cancelled', reason: '정리', actor: 'test' });
    const b = quietVerify(w.db);
    transition(w.db, b.t.id, { status: 'running', stage: 'review', reason: '시험', actor: 'test' });
    resolveInbox(w.db, b.item.id, 'cancel', undefined, AGENT_NOTE_ACTOR);
    assert.equal(getTask(w.db, b.t.id).status, 'running');
  } finally {
    w.cleanup();
  }
});

// ───────────── 선택지 → 다음 단계 표시 ─────────────

test('표시: 대기 중인 항목의 선택지마다 다음 단계 — running이어도 "확인 대기가 아니라"로 막지 않음', () => {
  const w = world();
  try {
    const { item } = quietWork(w.db);
    const v = listInbox(w.db).find((i) => i.id === item.id)!;
    const next = Object.fromEntries((v.options as Row[]).map((o) => [o.id, o.next]));
    assert.match(next.wait.text, /실행은 그대로/);
    assert.equal(next.wait.runs_model, false);
    assert.match(next.restart.text, /작업자 .*다시 고칩니다/);
    assert.equal(next.restart.runs_model, true);
    assert.match(next.cancel.text, /취소/);

    const vv = quietVerify(w.db);
    const v2 = listInbox(w.db).find((i) => i.id === vv.item.id)!;
    const r2 = (v2.options as Row[]).find((o) => o.id === 'restart')!.next;
    assert.match(r2.text, /^모델이 돌지 않음 — 시스템이 검증 명령을 돌립니다/);
    assert.ok(!r2.text.includes('작업자'), '작업자를 다시 돌리지 않는다');
  } finally {
    w.cleanup();
  }
});

// ───────────── 알림 ─────────────

test('알림: 조용해짐 하나에 OS 알림 하나(첫 줄이 용건), 같은 실행은 간격 안에 다시 알리지 않음, 끄면 없음', () => {
  const w = world();
  try {
    assert.equal(notifiesNow(w.db, { kind: QUIET_KIND, title: 'x' }), true, '에이전트 몫이지만 이 종류는 바로 알린다');
    const sent: Notice[] = [];
    let last = osNotifyOnce(w.db, (n) => sent.push(n), 0);
    sent.length = 0;
    const { item } = quietWork(w.db);
    last = osNotifyOnce(w.db, (n) => sent.push(n), last);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.title, 'Iris — 실행이 조용함');
    assert.match(sent[0]!.body, /^작업 조용한 작업의 작업 실행이 25분째 조용함/);
    // 다음 틱들(간격 안) — 새 알림 없음.
    quietRunTick(w.db, { at: T0 + 40 * m, verify: [] });
    resolveInbox(w.db, item.id, 'wait', undefined, AGENT_NOTE_ACTOR);
    quietRunTick(w.db, { at: T0 + 70 * m, verify: [] });
    last = osNotifyOnce(w.db, (n) => sent.push(n), last);
    assert.equal(sent.length, 1);
    // 간격이 지나 다시 열리면 한 번 더.
    quietRunTick(w.db, { at: T0 + 86 * m, verify: [] });
    last = osNotifyOnce(w.db, (n) => sent.push(n), last);
    assert.equal(sent.length, 2);
    // 사용자의 os_notify 설정을 따른다.
    updateSettings(w.db, { os_notify: 'off' }, 'test');
    resolveInbox(w.db, quietItem(w.db).id, 'wait', undefined, AGENT_NOTE_ACTOR);
    quietRunTick(w.db, { at: T0 + 150 * m, verify: [] });
    osNotifyOnce(w.db, (n) => sent.push(n), last);
    assert.equal(sent.length, 2);
  } finally {
    w.cleanup();
  }
});

test('알림: 오래 선 결정 알림(inbox.stale)은 조용함 항목을 다시 알리지 않는다 — 되풀이는 간격 뒤 다시 열 때만', () => {
  const w = world();
  try {
    const { item } = quietWork(w.db);
    assert.equal(checkStaleInbox(w.db, Number(item.created_at) + 120 * m), null);
  } finally {
    w.cleanup();
  }
});

test('알림: 프로젝트 웹훅으로 조용해짐 하나에 한 번(첫 줄이 용건)', async () => {
  const w = world();
  const posts: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    posts.push(JSON.parse(String(init?.body ?? '{}')).content);
    return new Response('', { status: 204 });
  }) as typeof fetch;
  try {
    updateProject(w.db, 'demo', { notify_webhook: 'https://example.invalid/hook' }, 'test');
    const { task } = createTask(w.db, { project: 'demo', title: '웹훅 작업', body: 'x' }, 'test');
    transition(w.db, task.id, { status: 'running', stage: 'work', reason: '시험', actor: 'test' });
    const runId = startRun(w.db, { task_id: task.id, stage: 'work', attempt: 1 });
    noteRunProgress(w.db, runId, { activity: 'x', activity_at: T0, steps: 1, model: null });
    w.engine.quietTick(T0 + 21 * m);
    w.engine.quietTick(T0 + 30 * m);
    for (let i = 0; i < 50 && w.db.get("SELECT count(*) AS n FROM events WHERE type IN ('notify.sent','notify.failed')")!.n < 1; i++) await new Promise((r) => setImmediate(r));
    assert.equal(posts.length, 1);
    assert.match(posts[0]!.split('\n')[0]!, /작업 웹훅 작업의 작업 실행이 21분째 조용함/);
  } finally {
    globalThis.fetch = real;
    w.cleanup();
  }
});

test('알림: 웹 화면 알림 — 에이전트 몫이어도 조용함 항목은 알림, 끄면 없음', () => {
  const it = { id: 'ibx_1', kind: QUIET_KIND, owner: 'agent', status: 'pending', title: 't' };
  assert.equal(inboxNotifiable(it, 'inbox'), true);
  assert.equal(inboxNotifiable(it, 'all'), true);
  assert.equal(inboxNotifiable(it, 'off'), false);
  assert.equal(inboxNotifiable({ ...it, status: 'resolved' }, 'inbox'), false);
  assert.equal(inboxNotifiable({ ...it, kind: 'merge_blocked' }, 'inbox'), false, '다른 에이전트 몫은 그대로');
});

// ───────────── 엔진과 함께(가짜 작업자) ─────────────

async function tickUntil(w: ReturnType<typeof world>, cond: () => boolean, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('조건이 충족되지 않음(시간 초과)');
    await w.engine.tick();
    await new Promise((r) => setTimeout(r, 15));
  }
}

test('엔진: 멈추고 다시 시도를 고르면 엔진이 그 실행을 멈추고(cancelled) 같은 단계를 새 실행으로 다시 돌린다', async () => {
  const w = world();
  // 첫 실행은 열리지 않는 파일을 기다린다(멈춘 작업자), 둘째 실행은 바로 끝난다.
  const never = join(mkdtempSync(join(tmpdir(), 'iris-gate-')), 'never');
  try {
    const { task } = createTask(w.db, { project: 'demo', title: '멈춘 작업', body: fake({ work: [{ hold: never }, { write: { 'a.txt': '2' } }] }) }, 'test');
    const workRuns = () => w.db.all("SELECT * FROM runs WHERE task_id = ? AND stage = 'work' ORDER BY started_at", task.id);
    await tickUntil(w, () => workRuns().length === 1);
    const first = workRuns()[0]!;
    // 마지막 활동 뒤 25분이 지난 것으로 점검한다(시각은 넣어 준다).
    w.engine.quietTick(Number(first.activity_at ?? first.started_at) + 25 * m);
    const item = w.db.get("SELECT * FROM inbox WHERE kind = ? AND task_id = ? AND status = 'pending'", QUIET_KIND, task.id)!;
    assert.ok(item);
    resolveInbox(w.db, item.id, 'restart', undefined, AGENT_NOTE_ACTOR);
    await tickUntil(w, () => getTask(w.db, task.id).status === 'done');
    const runs = workRuns();
    assert.equal(runs.length, 2);
    assert.equal(runs[0]!.status, 'cancelled');
    assert.equal(runs[1]!.status, 'ok');
    assert.equal(getTask(w.db, task.id).attempt, 0);
  } finally {
    w.cleanup();
  }
});

// ───────────── 엔진과 함께 — 리뷰 1회차 지적(낡은 검증 표식 · 다시 시도 뒤 스스로 끝난 실행) ─────────────

/** 틱 없이(엔진이 실행을 멈추기 전) 상태가 될 때까지 기다린다. */
async function waitFor(cond: () => boolean, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('조건이 충족되지 않음(시간 초과)');
    await new Promise((r) => setTimeout(r, 15));
  }
}

const hold = (gate: string) => `while [ ! -f '${gate}' ]; do sleep 0.02; done`;

test('엔진: 기준 브랜치 검증 명령이 끝나면 그 항목은 바로 닫혀, 다음 검증 명령이 도는 동안 고른 것이 새 명령에 닿지 않는다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'iris-gate-'));
  const g1 = join(dir, 'g1');
  const g2 = join(dir, 'g2');
  // 첫 명령: 작업 폴더에서는 바로 실패, 기준 브랜치에서는 g1까지 조용히 서 있다가 실패. 둘째 명령: g2까지 서 있다가 통과.
  const w = world({ verify: [`case "$PWD" in *_baseline_*) ${hold(g1)}; exit 1;; esac; exit 1`, `${hold(g2)}; exit 0`] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: '기준 검증', body: fake({ work: [{ write: { 'a.txt': '1' } }] }) }, 'test');
    // 기준에서도 실패하는 명령은 넘어간다(사용자가 앞서 고른 것) — 그래야 같은 검증 단계에서 다음 명령이 돈다.
    w.db.run("UPDATE tasks SET flags = json_set(coalesce(flags, '{}'), '$.baseline_override', json('true')) WHERE id = ?", task.id);
    // 기준 브랜치 명령의 항목만 본다(앞서 다른 실행에 열린 것은 그 실행이 끝나면 닫힌다).
    const quietOpen = () => w.db.all("SELECT * FROM inbox WHERE kind = ? AND task_id = ? AND status = 'pending'", QUIET_KIND, task.id).find((i) => /기준 브랜치/.test(String(JSON.parse(i.payload).command)));
    await tickUntil(w, () => {
      if (getTask(w.db, task.id).stage === 'verify') w.engine.quietTick(Date.now() + 25 * m);
      return Boolean(quietOpen());
    });
    const item = quietOpen()!;
    writeFileSync(g1, '');
    // 기준 명령이 끝나고 다음 명령이 시작될 때까지(틱 없이).
    await waitFor(() => Boolean(w.db.get("SELECT 1 FROM events WHERE type = 'verify.baseline' AND task_id = ?", task.id)));
    const after = w.db.get('SELECT status, resolution FROM inbox WHERE id = ?', item.id)!;
    assert.equal(after.status, 'resolved', '명령이 끝날 때 바로 닫는다(엔진 틱을 기다리지 않음)');
    assert.equal(after.resolution, 'run_ended');
    assert.throws(() => resolveInbox(w.db, item.id, 'restart', undefined, AGENT_NOTE_ACTOR), /이미 처리된/);
    assert.equal(getTask(w.db, task.id).status, 'running');
    assert.equal(getTask(w.db, task.id).stage, 'verify');
    writeFileSync(g2, '');
    await tickUntil(w, () => getTask(w.db, task.id).status === 'done');
  } finally {
    // 실패해도 서 있는 명령이 남지 않게 문을 모두 열고 엔진을 멈춘다.
    for (const f of [g1, g2]) writeFileSync(f, '');
    await w.engine.stop();
    w.cleanup();
  }
});

test('엔진: 다시 시도를 고른 뒤 엔진이 멈추기 전에 옛 작업 실행이 스스로 끝나도 그 결과 · 후속 처리는 버리고 같은 단계를 새로 돈다', async () => {
  const w = world({ verify: [] });
  const gate = join(mkdtempSync(join(tmpdir(), 'iris-gate-')), 'gate');
  try {
    const { task } = createTask(w.db, { project: 'demo', title: '늦게 끝난 작업', body: fake({ work: [{ hold: gate, write: { 'old.txt': 'old' }, say: '옛 실행' }, { write: { 'a.txt': '2' } }] }) }, 'test');
    const workRuns = () => w.db.all("SELECT * FROM runs WHERE task_id = ? AND stage = 'work' ORDER BY started_at", task.id);
    await tickUntil(w, () => workRuns().length === 1);
    const first = workRuns()[0]!;
    w.engine.quietTick(Number(first.activity_at ?? first.started_at) + 25 * m);
    const item = w.db.get("SELECT * FROM inbox WHERE kind = ? AND task_id = ? AND status = 'pending'", QUIET_KIND, task.id)!;
    resolveInbox(w.db, item.id, 'restart', undefined, AGENT_NOTE_ACTOR);
    // 엔진 틱이 멈추기 전에 옛 실행이 스스로 끝난다.
    writeFileSync(gate, '');
    await waitFor(() => workRuns()[0]!.status !== 'running');
    await tickUntil(w, () => getTask(w.db, task.id).status === 'done');
    const runs = workRuns();
    assert.equal(runs.length, 2, '같은 단계를 새 실행으로 다시 돈다');
    assert.equal(runs[0]!.status, 'cancelled', '옛 실행의 결과는 버린다');
    assert.equal(runs[1]!.status, 'ok');
    assert.ok(w.db.get("SELECT 1 FROM events WHERE type = 'run.superseded' AND task_id = ?", task.id), '버린 것을 사건으로 남긴다');
    // 옛 실행의 후속 처리(커밋)가 없다 — 이 작업의 커밋은 새 실행의 것 하나.
    const commits = gitIn(w.repo, 'log', '--format=%s', 'main').split('\n').filter((l) => l.includes(task.id));
    assert.equal(commits.length, 1, commits.join(' | '));
    // 옛 실행이 작업 폴더에 남긴 변경은 정리한 뒤 새로 돈다 — 반영된 결과에 섞이지 않는다.
    const files = gitIn(w.repo, 'show', '--name-only', '--format=', 'main').split('\n').filter(Boolean);
    assert.ok(files.includes('a.txt'), files.join(' | '));
    assert.ok(!files.includes('old.txt'), `옛 실행의 파일이 섞임: ${files.join(' | ')}`);
    assert.equal(getTask(w.db, task.id).attempt, 0);
  } finally {
    writeFileSync(gate, '');
    await w.engine.stop();
    w.cleanup();
  }
});

test('엔진: 실행 시작 전부터 작업 폴더에 있던 수정 · 추적 안 된 파일은 "멈추고 다시 시도" 뒤에도 남고, 버린 실행이 만든 것만 사라진다', async () => {
  const w = world({ verify: [] }, { 'README.md': 'hello\n', 'gone.txt': 'g\n' });
  const gate = join(mkdtempSync(join(tmpdir(), 'iris-gate-')), 'gate');
  try {
    const { task } = createTask(w.db, { project: 'demo', title: '앞 시도가 남긴 변경', body: fake({ work: [{ hold: gate, write: { 'old.txt': 'old', 'keep.txt': 'clobbered', 'README.md': 'clobbered\n' }, say: '옛 실행' }, { write: { 'a.txt': '2' } }] }) }, 'test');
    // 앞 시도가 남긴 것처럼: 작업 폴더를 미리 만들고 커밋 안 된 수정 · 지움 · 추적 안 된 파일을 둔다.
    const wt = join(mkdtempSync(join(tmpdir(), 'iris-wt-')), 'wt');
    gitIn(w.repo, 'worktree', 'add', '-q', '-b', `iris/${task.id}`, wt, 'main');
    w.db.run('UPDATE tasks SET worktree = ?, branch = ? WHERE id = ?', wt, `iris/${task.id}`, task.id);
    writeFileSync(join(wt, 'README.md'), 'pre-edit\n');
    rmSync(join(wt, 'gone.txt'));
    writeFileSync(join(wt, 'keep.txt'), 'pre\n');
    const workRuns = () => w.db.all("SELECT * FROM runs WHERE task_id = ? AND stage = 'work' ORDER BY started_at", task.id);
    await tickUntil(w, () => workRuns().length === 1);
    const first = workRuns()[0]!;
    w.engine.quietTick(Number(first.activity_at ?? first.started_at) + 25 * m);
    const item = w.db.get("SELECT * FROM inbox WHERE kind = ? AND task_id = ? AND status = 'pending'", QUIET_KIND, task.id)!;
    resolveInbox(w.db, item.id, 'restart', undefined, AGENT_NOTE_ACTOR);
    writeFileSync(gate, '');
    await waitFor(() => workRuns()[0]!.status !== 'running');
    await tickUntil(w, () => getTask(w.db, task.id).status === 'done');
    assert.ok(w.db.get("SELECT 1 FROM events WHERE type = 'run.superseded_reverted' AND task_id = ?", task.id), '버린 실행의 변경을 되돌렸다');
    // 반영된 결과: 시작 전 상태(수정 · 지움 · 새 파일) + 새 실행의 것. 버린 실행의 것은 없다.
    const files = gitIn(w.repo, 'show', '--name-only', '--format=', 'main').split('\n').filter(Boolean);
    assert.ok(files.includes('a.txt'), files.join(' | '));
    assert.ok(!files.includes('old.txt'), `버린 실행의 파일이 섞임: ${files.join(' | ')}`);
    assert.equal(gitIn(w.repo, 'show', 'main:keep.txt'), 'pre', '시작 전 추적 안 된 파일이 남는다(버린 실행이 덮어쓴 것은 되돌림)');
    assert.equal(gitIn(w.repo, 'show', 'main:README.md'), 'pre-edit', '시작 전 수정이 남는다(버린 실행이 덮어쓴 것은 되돌림)');
    assert.ok(!gitIn(w.repo, 'ls-tree', '--name-only', 'main').split('\n').includes('gone.txt'), '시작 전 지운 파일은 지운 채로');
  } finally {
    writeFileSync(gate, '');
    await w.engine.stop();
    w.cleanup();
  }
});

test('엔진: 작업자가 파일을 바꾼 뒤 조용해져 "멈추고 다시 시도"를 고르고 엔진 틱이 실행을 멈추면(abort) 버린 실행의 변경은 지우고 시작 전 변경은 남긴다', async () => {
  const w = world({ verify: [] }, { 'README.md': 'hello\n' });
  const never = join(mkdtempSync(join(tmpdir(), 'iris-gate-')), 'never');
  try {
    // 첫 실행: 시작하자마자 파일을 바꾸고 멈춘다(문이 열리지 않음 — 엔진 틱이 멈춰야 끝남). 둘째 실행: a.txt만 쓴다.
    const { task } = createTask(w.db, { project: 'demo', title: '바꾸고 멈춘 작업', body: fake({ work: [{ early: { 'old.txt': 'old', 'keep.txt': 'clobbered', 'README.md': 'clobbered\n' }, hold: never }, { write: { 'a.txt': '2' } }] }) }, 'test');
    // 앞 시도가 남긴 것처럼 작업 폴더에 커밋 안 된 수정 · 추적 안 된 파일을 둔다.
    const wt = join(mkdtempSync(join(tmpdir(), 'iris-wt-')), 'wt');
    gitIn(w.repo, 'worktree', 'add', '-q', '-b', `iris/${task.id}`, wt, 'main');
    w.db.run('UPDATE tasks SET worktree = ?, branch = ? WHERE id = ?', wt, `iris/${task.id}`, task.id);
    writeFileSync(join(wt, 'README.md'), 'pre-edit\n');
    writeFileSync(join(wt, 'keep.txt'), 'pre\n');
    const workRuns = () => w.db.all("SELECT * FROM runs WHERE task_id = ? AND stage = 'work' ORDER BY started_at", task.id);
    await tickUntil(w, () => workRuns().length === 1 && existsSync(join(wt, 'old.txt')));
    // 실행 중에 사용자가 작업 폴더에 새 파일을 만든다 — 실행이 만든 것과 구별할 수 없으니 지우지 말고 따로 보관해야 한다.
    writeFileSync(join(wt, 'mine.txt'), 'user wrote this\n');
    const first = workRuns()[0]!;
    w.engine.quietTick(Number(first.activity_at ?? first.started_at) + 25 * m);
    const item = w.db.get("SELECT * FROM inbox WHERE kind = ? AND task_id = ? AND status = 'pending'", QUIET_KIND, task.id)!;
    resolveInbox(w.db, item.id, 'restart', undefined, AGENT_NOTE_ACTOR);
    await tickUntil(w, () => getTask(w.db, task.id).status === 'done');
    const runs = workRuns();
    assert.equal(runs.length, 2);
    assert.equal(runs[0]!.status, 'cancelled', '엔진 틱이 멈춘 실행');
    const ev = w.db.get("SELECT * FROM events WHERE type = 'run.superseded_reverted' AND task_id = ?", task.id);
    assert.ok(ev, '멈춘 실행의 변경을 되돌렸다');
    const kept = JSON.parse(ev.data);
    assert.ok(kept.kept_dir && kept.kept.includes('mine.txt'), `보관 목록: ${ev.data}`);
    assert.equal(readFileSync(join(kept.kept_dir, 'mine.txt'), 'utf8'), 'user wrote this\n', '실행 중 사용자가 만든 파일은 보관된다');
    assert.match(ev.message, /mine\.txt|보관/);
    const files = gitIn(w.repo, 'show', '--name-only', '--format=', 'main').split('\n').filter(Boolean);
    assert.ok(files.includes('a.txt'), files.join(' | '));
    assert.ok(!files.includes('old.txt'), `버린 실행의 파일이 섞임: ${files.join(' | ')}`);
    assert.equal(gitIn(w.repo, 'show', 'main:keep.txt'), 'pre', '시작 전 추적 안 된 파일이 남는다(버린 실행이 덮어쓴 것은 되돌림)');
    assert.equal(gitIn(w.repo, 'show', 'main:README.md'), 'pre-edit', '시작 전 수정이 남는다(버린 실행이 덮어쓴 것은 되돌림)');
  } finally {
    writeFileSync(never, '');
    await w.engine.stop();
    w.cleanup();
  }
});

test('엔진: 검증에서 다시 시도를 고른 뒤 옛 검증 명령이 스스로 끝나도 그 결과(실패)는 적지 않고 검증만 새로 돈다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'iris-gate-'));
  const gate = join(dir, 'gate');
  const once = join(dir, 'once');
  // 처음 한 번은 gate까지 조용히 서 있다가 실패, 그 뒤로는 바로 통과.
  const w = world({ verify: [`if [ -f '${once}' ]; then exit 0; fi; touch '${once}'; ${hold(gate)}; exit 1`] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: '늦게 끝난 검증', body: fake({ work: [{ write: { 'a.txt': '1' } }] }) }, 'test');
    const quietOpen = () => w.db.all("SELECT * FROM inbox WHERE kind = ? AND task_id = ? AND status = 'pending'", QUIET_KIND, task.id).find((i) => JSON.parse(i.payload).stage === 'verify');
    await tickUntil(w, () => {
      // 명령이 실제로 돌기 시작한 뒤(once가 생김)에만 점검한다.
      if (getTask(w.db, task.id).stage === 'verify' && existsSync(once)) w.engine.quietTick(Date.now() + 25 * m);
      return Boolean(quietOpen());
    });
    resolveInbox(w.db, quietOpen()!.id, 'restart', undefined, AGENT_NOTE_ACTOR);
    writeFileSync(gate, '');
    // 틱 없이(엔진이 멈추기 전) 옛 명령이 스스로 끝나기를 기다린다.
    await waitFor(() => Boolean(w.db.get("SELECT 1 FROM events WHERE type = 'run.superseded' AND task_id = ?", task.id)));
    await tickUntil(w, () => getTask(w.db, task.id).status === 'done');
    assert.equal(w.db.get("SELECT count(*) AS n FROM evidence WHERE task_id = ? AND kind = 'verify' AND passed = 0", task.id)!.n, 0, '옛 명령의 실패는 적지 않는다');
    assert.ok(w.db.get("SELECT 1 FROM events WHERE type = 'run.superseded' AND task_id = ?", task.id));
    assert.equal(w.db.get("SELECT count(*) AS n FROM runs WHERE task_id = ? AND stage = 'work'", task.id)!.n, 1, '작업자를 다시 돌리지 않는다');
    assert.equal(getTask(w.db, task.id).attempt, 0);
  } finally {
    writeFileSync(gate, '');
    await w.engine.stop();
    w.cleanup();
  }
});

test('작업 폴더 되돌리기: 시작 때의 색인(staged)과 작업 폴더 내용을 각각 보존하고, 그 뒤 생긴 것만 지운다', async () => {
  const g = await import('../src/engine/git.ts');
  const dir = mkdtempSync(join(tmpdir(), 'iris-snap-test-'));
  try {
    gitIn(dir, 'init', '-q', '-b', 'main');
    writeFileSync(join(dir, 'a.txt'), 'base\n');
    writeFileSync(join(dir, 'b.txt'), 'base\n');
    writeFileSync(join(dir, 'c.txt'), 'base\n');
    gitIn(dir, 'add', '-A');
    gitIn(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'base');
    const head = g.revParse(dir, 'HEAD')!;
    // 색인에만 있는 변경: a는 staged 뒤 작업 폴더에서 다시 고침, s는 새 파일을 staged, c는 staged 지움.
    writeFileSync(join(dir, 'a.txt'), 'staged\n');
    writeFileSync(join(dir, 's.txt'), 'staged-new\n');
    gitIn(dir, 'add', 'a.txt', 's.txt');
    gitIn(dir, 'rm', '-q', 'c.txt');
    writeFileSync(join(dir, 'a.txt'), 'worktree\n');
    // 작업 폴더에만 있는 변경: b 수정, u 추적 안 됨.
    writeFileSync(join(dir, 'b.txt'), 'unstaged\n');
    writeFileSync(join(dir, 'u.txt'), 'untracked\n');
    const before = { cached: gitIn(dir, 'diff', '--cached'), diff: gitIn(dir, 'diff'), status: gitIn(dir, 'status', '--porcelain') };
    const snap = g.snapshotWorktree(dir);
    assert.ok(snap, '시작 때 상태를 잡는다');
    // 잡는 것은 실제 색인을 바꾸지 않는다.
    assert.equal(gitIn(dir, 'diff', '--cached'), before.cached);
    // 버릴 실행이 한 일: 덮어쓰고 · 새로 만들고 · staged하고 · 커밋까지.
    writeFileSync(join(dir, 'a.txt'), 'run\n');
    writeFileSync(join(dir, 'u.txt'), 'run\n');
    writeFileSync(join(dir, 'r.txt'), 'run\n');
    gitIn(dir, 'add', '-A');
    gitIn(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'run');
    writeFileSync(join(dir, 'r2.txt'), 'run\n');
    assert.ok(!g.sameSnapshot(g.snapshotWorktree(dir), snap));
    g.restoreWorktree(dir, head, snap, join(dir, '..', 'kept-' + Date.now().toString(36)));
    assert.equal(g.revParse(dir, 'HEAD'), head);
    assert.equal(gitIn(dir, 'diff', '--cached'), before.cached, '시작 때 색인이 그대로');
    assert.equal(gitIn(dir, 'diff'), before.diff, '시작 때 작업 폴더 변경이 그대로');
    assert.equal(gitIn(dir, 'status', '--porcelain'), before.status);
    assert.ok(g.sameSnapshot(g.snapshotWorktree(dir), snap), '되돌린 뒤 다시 잡으면 같다');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('작업 폴더 되돌리기: 시작 때 고친 .gitignore가 무시하던 추적 안 된 파일도 지우지 않는다', async () => {
  const g = await import('../src/engine/git.ts');
  const dir = mkdtempSync(join(tmpdir(), 'iris-snap-test-'));
  try {
    gitIn(dir, 'init', '-q', '-b', 'main');
    writeFileSync(join(dir, '.gitignore'), 'node_modules\n');
    writeFileSync(join(dir, 'a.txt'), 'base\n');
    gitIn(dir, 'add', '-A');
    gitIn(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'base');
    const head = g.revParse(dir, 'HEAD')!;
    // 시작 전: .gitignore를 고쳐(커밋 안 함) 추적 안 된 파일 keep.local을 무시하게 했다 — 스냅샷에는 안 잡힌다.
    writeFileSync(join(dir, '.gitignore'), 'node_modules\n*.local\n');
    writeFileSync(join(dir, 'keep.local'), 'precious\n');
    const before = gitIn(dir, 'status', '--porcelain');
    const snap = g.snapshotWorktree(dir);
    assert.ok(snap);
    // 버릴 실행이 한 일: .gitignore를 되돌려 커밋하고 새 파일을 남김.
    writeFileSync(join(dir, '.gitignore'), 'node_modules\n');
    writeFileSync(join(dir, 'r.txt'), 'run\n');
    gitIn(dir, 'add', '-A', '--', '.gitignore', 'r.txt');
    gitIn(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'run');
    writeFileSync(join(dir, 'r2.txt'), 'run\n');
    g.restoreWorktree(dir, head, snap, join(dir, '..', 'kept-' + Date.now().toString(36)));
    assert.equal(g.revParse(dir, 'HEAD'), head);
    assert.ok(existsSync(join(dir, 'keep.local')), '시작 전부터 있던 무시된 파일이 남는다');
    assert.equal(readFileSync(join(dir, 'keep.local'), 'utf8'), 'precious\n');
    assert.equal(readFileSync(join(dir, '.gitignore'), 'utf8'), 'node_modules\n*.local\n');
    assert.ok(!existsSync(join(dir, 'r.txt')) && !existsSync(join(dir, 'r2.txt')), '실행이 만든 것은 지운다');
    assert.equal(gitIn(dir, 'status', '--porcelain'), before);
    assert.ok(g.sameSnapshot(g.snapshotWorktree(dir), snap));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const dirtyStart of [false, true]) {
  test(`작업 폴더 되돌리기: 시작 전 무시된 파일을 버린 실행이 add -f로 커밋해도 지우지 않고 추적하지 않는다(시작 때 ${dirtyStart ? '변경 있음' : '깨끗함'})`, async () => {
    const g = await import('../src/engine/git.ts');
    const dir = mkdtempSync(join(tmpdir(), 'iris-snap-test-'));
    try {
      gitIn(dir, 'init', '-q', '-b', 'main');
      writeFileSync(join(dir, '.gitignore'), '*.local\n');
      writeFileSync(join(dir, 'a.txt'), 'base\n');
      gitIn(dir, 'add', '-A');
      gitIn(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'base');
      const head = g.revParse(dir, 'HEAD')!;
      writeFileSync(join(dir, 'keep.local'), 'precious\n');
      if (dirtyStart) {
        writeFileSync(join(dir, 'a.txt'), 'pre-edit\n');
        writeFileSync(join(dir, 'u.txt'), 'pre-untracked\n');
      }
      const before = gitIn(dir, 'status', '--porcelain');
      const snap = dirtyStart ? g.snapshotWorktree(dir) : null;
      if (dirtyStart) assert.ok(snap);
      // 버릴 실행: 무시된 파일을 add -f로 추적해 커밋하고, 추적 파일을 고치고, 새 파일을 남긴다.
      gitIn(dir, 'add', '-f', 'keep.local');
      writeFileSync(join(dir, 'a.txt'), 'run\n');
      writeFileSync(join(dir, 'r.txt'), 'run\n');
      gitIn(dir, 'add', '-A');
      gitIn(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'run');
      writeFileSync(join(dir, 'r2.txt'), 'run\n');
      g.restoreWorktree(dir, head, snap, join(dir, '..', 'kept-' + Date.now().toString(36)));
      assert.equal(g.revParse(dir, 'HEAD'), head);
      assert.ok(existsSync(join(dir, 'keep.local')), '시작 전부터 있던 무시된 파일이 남는다');
      assert.equal(readFileSync(join(dir, 'keep.local'), 'utf8'), 'precious\n');
      assert.equal(gitIn(dir, 'ls-files', 'keep.local'), '', '추적되지 않는다');
      assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), dirtyStart ? 'pre-edit\n' : 'base\n');
      assert.ok(!existsSync(join(dir, 'r.txt')) && !existsSync(join(dir, 'r2.txt')), '실행이 만든 것은 지운다');
      assert.equal(gitIn(dir, 'status', '--porcelain'), before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test('작업 폴더 되돌리기: 지우거나 덮어쓸 파일(실행 중 사용자가 만든 · 고친 것 포함)은 먼저 보관 폴더로 옮겨 둔다', async () => {
  const g = await import('../src/engine/git.ts');
  const dir = mkdtempSync(join(tmpdir(), 'iris-snap-test-'));
  const keep = join(mkdtempSync(join(tmpdir(), 'iris-keep-')), 'kept');
  try {
    gitIn(dir, 'init', '-q', '-b', 'main');
    writeFileSync(join(dir, '.gitignore'), '*.local\n');
    writeFileSync(join(dir, 'a.txt'), 'base\n');
    gitIn(dir, 'add', '-A');
    gitIn(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'base');
    const head = g.revParse(dir, 'HEAD')!;
    writeFileSync(join(dir, 'keep.local'), 'ignored\n');
    // 실행 중: 새 파일(하위 폴더 안 포함), 추적 파일 고침 — 누가 했는지 구별할 수 없다.
    rmSync(join(dir, 'sub'), { recursive: true, force: true });
    (await import('node:fs')).mkdirSync(join(dir, 'sub'));
    writeFileSync(join(dir, 'sub', 'note.md'), 'user note\n');
    writeFileSync(join(dir, 'mine.txt'), 'user file\n');
    writeFileSync(join(dir, 'a.txt'), 'user edit\n');
    const kept = g.restoreWorktree(dir, head, null, keep);
    assert.deepEqual([...kept].sort(), ['a.txt', 'mine.txt', 'sub/note.md']);
    assert.equal(readFileSync(join(keep, 'mine.txt'), 'utf8'), 'user file\n');
    assert.equal(readFileSync(join(keep, 'sub', 'note.md'), 'utf8'), 'user note\n');
    assert.equal(readFileSync(join(keep, 'a.txt'), 'utf8'), 'user edit\n', '덮어쓴 파일의 그때 내용');
    assert.ok(!existsSync(join(dir, 'mine.txt')) && !existsSync(join(dir, 'sub', 'note.md')), '작업 폴더에서는 빠진다(다음 실행에 섞이지 않게)');
    assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), 'base\n');
    assert.equal(readFileSync(join(dir, 'keep.local'), 'utf8'), 'ignored\n', '무시된 파일은 건드리지 않는다(보관도 안 함)');
    assert.ok(!existsSync(join(keep, 'keep.local')));
    // 보관할 것이 없으면 보관 폴더를 만들지 않는다.
    const keep2 = join(mkdtempSync(join(tmpdir(), 'iris-keep-')), 'kept');
    assert.deepEqual(g.restoreWorktree(dir, head, null, keep2), []);
    assert.ok(!existsSync(keep2));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
