// 작업 하나 세우기 · 이어 가기 · 작업자 바꾸기(작업 t_pcrt3491을 나눈 2/4 — 엔진). 가짜 실행기 대본으로 엔진을 직접 돌린다.
// 틱은 시험이 직접 부르고 상태가 될 때까지 기다린다(고정 기다림으로 순서를 맞추지 않는다). 임시 홈 · 임시 저장소에서만 돈다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { world, fake, gitIn, type World } from './helpers.ts';
import { createTask, getTask, transition } from '../src/core/tasks.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { pauseTask, resumeTask, reassignTask, PAUSE_RESUME_NOTE } from '../src/core/task-pause.ts';
import { pauseQueue, resumeQueue } from '../src/core/queue-pause.ts';
import { updateSettings } from '../src/core/settings.ts';
import type { Row } from '../src/core/db.ts';
import { runHints } from '../src/engine/engine.ts';

/** 틱을 직접 부르며 조건이 될 때까지 기다린다. 매 걸음 check를 부른다(동시에 도는 실행 수 같은 불변식 확인용). */
async function tickUntil(w: World, cond: () => boolean, check: () => void = () => {}, ms = 120_000): Promise<void> {
  const end = Date.now() + ms;
  for (;;) {
    check();
    if (cond()) return;
    if (Date.now() > end) throw new Error('조건이 충족되지 않음(시간 초과)');
    await w.engine.tick();
    await new Promise((r) => setTimeout(r, 15));
  }
}

/** 틱 없이 조건이 될 때까지 기다린다. */
async function waitFor(cond: () => boolean, ms = 120_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('조건이 충족되지 않음(시간 초과)');
    await new Promise((r) => setTimeout(r, 15));
  }
}

const gateDir = () => mkdtempSync(join(tmpdir(), 'iris-gate-'));
const workRuns = (w: World, id: string): Row[] => w.db.all("SELECT * FROM runs WHERE task_id = ? AND stage = 'work' ORDER BY started_at, rowid", id);
const promptOf = (run: Row): string => readFileSync(`${run.log_path}.prompt.txt`, 'utf8');
/** 같은 작업의 실행이 동시에 둘 돌지 않는다. */
const oneAtATime = (w: World, id: string) => () => {
  const n = w.db.get<{ n: number }>("SELECT count(*) AS n FROM runs WHERE task_id = ? AND status = 'running'", id)!.n;
  assert.ok(n <= 1, `같은 작업의 실행이 ${n}개 동시에 돎`);
};
/** 엔진이 이 작업의 실행(단계 처리)을 아직 들고 있는가. */
const engineHas = (w: World, id: string): boolean => (w.engine as unknown as { active: Map<string, unknown> }).active.has(id);
const hold = (gate: string) => `while [ ! -f '${gate}' ]; do sleep 0.02; done`;

test('엔진: 도는 작업을 세우면 실행이 끊기고(시도 횟수 그대로 · 작업 폴더 그대로) 슬롯이 비어 다른 작업이 돌며, 이어 가면 같은 폴더에서 끝까지 반영된다', async () => {
  const w = world({ verify: [] }, { 'README.md': 'hello\n', '.gitignore': 'ignored.log\n' });
  const never = join(gateDir(), 'never');
  try {
    updateSettings(w.db, { max_parallel: 1 }, 'test');
    // 첫 실행: 시작하자마자 파일을 남기고 문을 기다린다(문은 열리지 않는다 — 끊기지 않으면 끝나지 않는 대신, 끊기를 놓치면 문이 열린 둘째 단계가 없다).
    const a = createTask(w.db, { project: 'demo', title: 'A', body: fake({ work: [{ early: { 'early.txt': 'early' }, hold: never, write: { 'old.txt': 'old' } }, { write: { 'a.txt': 'A' } }] }) }, 'test').task;
    await tickUntil(w, () => workRuns(w, a.id).length === 1 && existsSync(join(getTask(w.db, a.id).worktree ?? '/nope', 'early.txt')));
    const wt = getTask(w.db, a.id).worktree as string;
    // 실행 중 사용자가 만든 파일(커밋 안 함)도 그대로 남아야 한다.
    writeFileSync(join(wt, 'mine.txt'), 'mine\n');
    writeFileSync(join(wt, 'README.md'), 'edited\n');
    writeFileSync(join(wt, 'ignored.log'), 'ignored\n');
    // 슬롯을 기다리는 뒤 작업.
    const b = createTask(w.db, { project: 'demo', title: 'B', body: fake({ work: [{ write: { 'b.txt': 'B' } }] }) }, 'test').task;
    await w.engine.tick();
    assert.equal(getTask(w.db, b.id).status, 'queued', '동시 실행 수 1이라 B는 기다린다');

    pauseTask(w.db, a.id, { actor: 'user:cli', reason: '계정 한도' });
    await tickUntil(w, () => workRuns(w, a.id)[0]!.status !== 'running');
    const cut = workRuns(w, a.id)[0]!;
    assert.equal(cut.status, 'cancelled', '끊긴 실행은 실패가 아니다');
    const ta = getTask(w.db, a.id);
    assert.equal(ta.status, 'queued');
    assert.equal(ta.stage, 'work');
    assert.equal(ta.attempt, 0, '시도 횟수가 늘지 않는다');
    assert.ok(ta.pause, '세움은 그대로');
    // 작업 폴더의 파일은 아무것도 지우거나 되돌리지 않는다.
    assert.equal(readFileSync(join(wt, 'early.txt'), 'utf8'), 'early');
    assert.equal(readFileSync(join(wt, 'mine.txt'), 'utf8'), 'mine\n');
    assert.equal(readFileSync(join(wt, 'README.md'), 'utf8'), 'edited\n');
    assert.equal(readFileSync(join(wt, 'ignored.log'), 'utf8'), 'ignored\n', '무시 대상 파일도 세울 때 지우지 않는다');
    assert.ok(!existsSync(join(wt, 'old.txt')), '끊긴 실행은 문 뒤의 쓰기를 하지 않았다');

    // 세운 작업은 슬롯을 차지하지 않는다 — B가 시작해 끝까지 간다. A는 세워 둔 동안 시작하지 않는다.
    await tickUntil(w, () => getTask(w.db, b.id).status === 'done');
    assert.equal(workRuns(w, a.id).length, 1, '세운 동안 A는 새 실행을 시작하지 않는다');
    // 세운 작업만 남은 큐는 할 일이 없다(drain이 끝난다).
    await w.engine.drain(30_000);
    assert.equal(getTask(w.db, a.id).status, 'queued');
    assert.equal(workRuns(w, a.id).length, 1);

    resumeTask(w.db, a.id, { actor: 'user:cli', note: '이어서 해라' });
    // 이어 가는 순간과 이어 간 실행이 시작된 뒤에도 무시 대상 파일이 그대로다.
    assert.equal(readFileSync(join(wt, 'ignored.log'), 'utf8'), 'ignored\n', '이어 갈 때 무시 대상 파일을 지우지 않는다');
    await tickUntil(w, () => workRuns(w, a.id).length === 2, oneAtATime(w, a.id));
    assert.equal(readFileSync(join(wt, 'ignored.log'), 'utf8'), 'ignored\n', '이어 간 실행이 시작돼도 무시 대상 파일이 남는다');
    await tickUntil(w, () => getTask(w.db, a.id).status === 'done', oneAtATime(w, a.id));
    const runs = workRuns(w, a.id);
    assert.equal(runs.length, 2);
    assert.equal(runs[1]!.status, 'ok');
    const p = promptOf(runs[1]!);
    assert.ok(p.startsWith(PAUSE_RESUME_NOTE), `앞 대화를 잇지 못하는 실행기라 사정 글이 지시 맨 앞에 붙는다: ${p.slice(0, 80)}`);
    assert.match(p, /이어서 해라/, '이어 갈 때 준 지시가 실린다');
    assert.equal(getTask(w.db, a.id).attempt, 0, '세우고 이어 간 것은 재시도로 세지 않는다');
    assert.equal(getTask(w.db, a.id).flags.pause_resumed, undefined, '사정 글 표시는 한 번 쓰고 지운다');
    // 같은 폴더에서 이어 갔다 — 끊기 전 파일 · 사용자가 만든 파일 · 새 실행의 파일이 모두 반영됐다.
    assert.equal(gitIn(w.repo, 'show', 'main:early.txt'), 'early');
    assert.equal(gitIn(w.repo, 'show', 'main:mine.txt'), 'mine');
    assert.equal(gitIn(w.repo, 'show', 'main:README.md'), 'edited');
    assert.equal(gitIn(w.repo, 'show', 'main:a.txt'), 'A');
    // 완료 뒤 작업 폴더 정리를 지나도 세운 작업의 폴더에 남은 무시 대상 파일을 지우지 않는다.
    for (let i = 0; i < 3; i++) await w.engine.tick();
    assert.equal(readFileSync(join(wt, 'ignored.log'), 'utf8'), 'ignored\n', '완료 뒤에도 무시 대상 파일이 남는다');
  } finally {
    writeFileSync(never, '');
    await w.engine.stop();
    w.cleanup();
  }
});

test('엔진: 검증 중에 세우면 검증 실행이 끊기고, 이어 가면 검증을 처음부터 다시 한다(시도 횟수 그대로)', async () => {
  const dir = gateDir();
  const once = join(dir, 'once');
  const never = join(dir, 'never');
  // 첫 검증: 표시를 남기고 문을 기다리다가(열리지 않음) 실패로 끝날 명령. 다음 검증: 표시가 있으면 통과.
  const w = world({ verify: [`if [ -f '${once}' ]; then exit 0; fi; touch '${once}'; ${hold(never)}; exit 1`] });
  try {
    const t = createTask(w.db, { project: 'demo', title: 'V', body: fake({ work: [{ write: { 'v.txt': '1' } }] }) }, 'test').task;
    await tickUntil(w, () => existsSync(once) && getTask(w.db, t.id).stage === 'verify' && getTask(w.db, t.id).status === 'running');
    pauseTask(w.db, t.id, { actor: 'ext-agent:cli' });
    const verifyEvents = () => w.db.all("SELECT * FROM events WHERE task_id = ? AND type = 'verify.result'", t.id);
    // 엔진이 검증 명령을 끊는다(끊긴 명령은 결과를 남기지 않는다). 세운 동안은 다시 시작하지 않는다.
    await tickUntil(w, () => !engineHas(w, t.id));
    await w.engine.drain(30_000);
    assert.equal(verifyEvents().length, 0, '끊긴 검증은 결과(통과 · 실패)를 남기지 않는다');
    assert.equal(getTask(w.db, t.id).stage, 'verify');
    assert.equal(getTask(w.db, t.id).attempt, 0);
    resumeTask(w.db, t.id, { actor: 'ext-agent:cli' });
    await tickUntil(w, () => getTask(w.db, t.id).status === 'done');
    const ev = verifyEvents();
    assert.equal(ev.length, 1, '검증을 처음부터 한 번 돌려 통과');
    assert.equal(JSON.parse(ev[0].data).passed, true);
    assert.equal(workRuns(w, t.id).length, 1, '검증 단계부터 이어 간다 — 작업자를 다시 돌리지 않는다');
    assert.equal(getTask(w.db, t.id).attempt, 0);
  } finally {
    writeFileSync(never, '');
    await w.engine.stop();
    w.cleanup();
  }
});

test('엔진(틱 사이 경합): 세우고 틱 전에 바로 이어 가도 다음 틱에서 앞 실행이 끊기고, 앞 실행이 빠진 뒤에야 새 실행 하나가 시작된다', async () => {
  const w = world({ verify: [] });
  const never = join(gateDir(), 'never');
  try {
    // 첫 실행은 끊기지 않으면 문이 열릴 때 old.txt를 쓰고 성공으로 끝난다(문은 열지 않는다 — 끊기를 놓치면 시험이 시간 초과로 떨어진다).
    const t = createTask(w.db, { project: 'demo', title: 'R', body: fake({ work: [{ hold: never, write: { 'old.txt': 'old' } }, { write: { 'new.txt': 'new' } }] }) }, 'test').task;
    await tickUntil(w, () => workRuns(w, t.id).length === 1);
    pauseTask(w.db, t.id, { actor: 'user:cli' });
    resumeTask(w.db, t.id, { actor: 'user:cli' });
    assert.equal(getTask(w.db, t.id).status, 'queued');
    assert.equal(getTask(w.db, t.id).pause, null, '틱이 볼 때는 세움 칸이 비어 있다');
    await tickUntil(w, () => getTask(w.db, t.id).status === 'done', oneAtATime(w, t.id));
    const runs = workRuns(w, t.id);
    assert.equal(runs.length, 2, '새 실행은 하나만');
    assert.equal(runs[0]!.status, 'cancelled');
    assert.ok(Number(runs[1]!.started_at) >= Number(runs[0]!.ended_at), '앞 실행이 끝난 뒤에 새 실행이 시작된다');
    assert.equal(getTask(w.db, t.id).attempt, 0);
    assert.ok(promptOf(runs[1]!).startsWith(PAUSE_RESUME_NOTE));
    assert.equal(gitIn(w.repo, 'show', 'main:new.txt'), 'new');
    assert.throws(() => gitIn(w.repo, 'show', 'main:old.txt'), '앞 실행의 결과는 쓰이지 않는다');
  } finally {
    writeFileSync(never, '');
    await w.engine.stop();
    w.cleanup();
  }
});

test('엔진(틱 사이 경합): 세우고 바로 이어 간 뒤 틱 전에 앞 실행이 스스로 끝나도 결과 · 상태 옮김 · 다음 단계를 쓰지 않고 물러난다', async () => {
  const w = world({ verify: [] });
  const gate = join(gateDir(), 'gate');
  try {
    const t = createTask(w.db, { project: 'demo', title: 'S', body: fake({ work: [{ hold: gate, write: { 'old.txt': 'old' } }, { write: { 'new.txt': 'new' } }] }) }, 'test').task;
    await tickUntil(w, () => workRuns(w, t.id).length === 1);
    pauseTask(w.db, t.id, { actor: 'user:cli' });
    resumeTask(w.db, t.id, { actor: 'user:cli' });
    // 엔진 틱이 끊기 전에 앞 실행이 스스로 성공으로 끝난다.
    writeFileSync(gate, '');
    await waitFor(() => workRuns(w, t.id)[0]!.status !== 'running');
    // 앞 실행의 단계 처리가 다 물러날 때까지(틱 없이) — 그동안 새 실행이 시작되거나 다음 단계로 넘어가지 않는다.
    await waitFor(() => Boolean(w.db.get("SELECT 1 FROM events WHERE task_id = ? AND type = 'run.superseded'", t.id)));
    const mid = getTask(w.db, t.id);
    assert.equal(mid.status, 'queued');
    assert.equal(mid.stage, 'work', '앞 실행은 다음 단계(검증)로 대기열에 세우지 않는다');
    assert.equal(mid.result ?? null, null, '앞 실행의 결과를 쓰지 않는다');
    assert.equal(workRuns(w, t.id)[0]!.status, 'cancelled');
    await tickUntil(w, () => getTask(w.db, t.id).status === 'done', oneAtATime(w, t.id));
    const runs = workRuns(w, t.id);
    assert.equal(runs.length, 2);
    assert.ok(Number(runs[1]!.started_at) >= Number(runs[0]!.ended_at));
    assert.equal(getTask(w.db, t.id).attempt, 0);
    // 앞 실행의 커밋은 없다(작업 폴더는 지우지 않으므로 앞 실행이 쓴 파일은 새 실행의 결과와 함께 남는다).
    const commits = gitIn(w.repo, 'log', '--format=%s', 'main').split('\n').filter((l) => l.includes(t.id));
    assert.equal(commits.length, 1, commits.join(' | '));
  } finally {
    writeFileSync(gate, '');
    await w.engine.stop();
    w.cleanup();
  }
});

test('엔진: 세움 → 작업자 바꾸기 → 이어 감을 틱 없이 잇달아 하면 앞 실행이 끊기고 새 실행은 새 프로필 · 계정으로, 사정 글을 붙여 시작한다', async () => {
  const w = world({ verify: [] });
  const never = join(gateDir(), 'never');
  try {
    const { account: acc2 } = addAccount(w.db, { name: 'acc-other', runner: 'fake' }, 'test');
    const other = addProfile(w.db, { name: 'worker-other', runner: 'fake', account: acc2.id }, 'test');
    const t = createTask(w.db, { project: 'demo', title: 'M', body: fake({ work: [{ hold: never, write: { 'old.txt': 'old' } }, { write: { 'm.txt': 'm' } }] }) }, 'test').task;
    await tickUntil(w, () => workRuns(w, t.id).length === 1);
    assert.equal(workRuns(w, t.id)[0]!.account_used, w.account.id);
    pauseTask(w.db, t.id, { actor: 'ext-agent:cli', reason: '한도 찬 계정' });
    const r = reassignTask(w.db, t.id, { actor: 'ext-agent:cli', profile: 'worker-other' });
    assert.ok(r.changed);
    resumeTask(w.db, t.id, { actor: 'ext-agent:cli' });
    await tickUntil(w, () => getTask(w.db, t.id).status === 'done', oneAtATime(w, t.id));
    const runs = workRuns(w, t.id);
    assert.equal(runs.length, 2);
    assert.equal(runs[0]!.status, 'cancelled');
    assert.equal(runs[1]!.profile_id, other.id, '새 실행은 바뀐 작업자로');
    assert.equal(runs[1]!.account_used, acc2.id, '앞 실행의 계정이 넘어가지 않는다');
    assert.ok(promptOf(runs[1]!).startsWith(PAUSE_RESUME_NOTE), '작업자가 바뀌면 앞 대화를 잇지 않고 사정 글을 붙인다');
    const flags = getTask(w.db, t.id).flags;
    assert.equal(flags.worker_changed, undefined, '작업자 바뀜 표시는 새 실행이 시작될 때 지운다');
    assert.equal(getTask(w.db, t.id).attempt, 0);
    assert.equal(gitIn(w.repo, 'show', 'main:m.txt'), 'm');
  } finally {
    writeFileSync(never, '');
    await w.engine.stop();
    w.cleanup();
  }
});

test('엔진: 세운 대기 작업 · 계정 대기 작업은 시작하지 않고, 이어 가도 큐가 멈춰 있으면 큐를 재개할 때까지 시작하지 않는다', async () => {
  const w = world({ verify: [] });
  try {
    const q = createTask(w.db, { project: 'demo', title: 'Q', body: fake({ work: [{ write: { 'q.txt': 'q' } }] }) }, 'test').task;
    const wt = createTask(w.db, { project: 'demo', title: 'W', body: fake({ work: [{ write: { 'w.txt': 'w' } }] }) }, 'test').task;
    transition(w.db, wt.id, { status: 'waiting', reason: '한도', actor: 'test', set: { wait_until: 1 } });
    pauseTask(w.db, q.id, { actor: 'user:cli' });
    pauseTask(w.db, wt.id, { actor: 'user:cli' });
    await w.engine.drain(30_000);
    assert.equal(workRuns(w, q.id).length, 0, '세운 대기열 작업은 시작하지 않는다');
    assert.equal(workRuns(w, wt.id).length, 0, '세운 계정 대기 작업은 시작하지 않는다');
    assert.equal(getTask(w.db, q.id).flags.pause_resumed, undefined, '시작 전 작업을 세웠다 이어 가는 것은 사정 글 표시를 남기지 않는다');

    pauseQueue(w.db, { actor: 'user:cli', reason: '배포' });
    resumeTask(w.db, q.id, { actor: 'user:cli' });
    resumeTask(w.db, wt.id, { actor: 'user:cli' });
    for (let i = 0; i < 5; i++) await w.engine.tick();
    assert.equal(workRuns(w, q.id).length, 0, '큐가 멈춰 있으면 이어 가도 시작하지 않는다');
    resumeQueue(w.db, { actor: 'user:cli' });
    await tickUntil(w, () => getTask(w.db, q.id).status === 'done' && getTask(w.db, wt.id).status === 'done');
    assert.ok(!promptOf(workRuns(w, q.id)[0]!).startsWith(PAUSE_RESUME_NOTE), '돌기 전에 세웠던 작업의 첫 실행에는 사정 글이 없다');
  } finally {
    await w.engine.stop();
    w.cleanup();
  }
});

test('엔진: 리뷰 중에 세우면 리뷰 실행이 끊기고 작업 폴더를 되돌리지 않으며(리뷰 회차 그대로), 이어 가 자동 반영 · 완료 뒤 정리까지 가도 그 변경(추적 · 비추적 · 무시 대상)이 남는다', async () => {
  const w = world({ verify: [] }, { 'README.md': 'hello\n', '.gitignore': 'ignored.log\n' });
  const never = join(gateDir(), 'never');
  try {
    const { account: racc } = addAccount(w.db, { name: 'acc-review', runner: 'fake' }, 'test');
    const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake', account: racc.id }, 'test');
    w.db.run('UPDATE projects SET reviewer_profile_id = ? WHERE id = ?', reviewer.id, w.project.id);
    // 첫 리뷰는 문을 기다린다(열리지 않음), 둘째 리뷰는 통과.
    const t = createTask(w.db, { project: 'demo', title: 'RV', body: fake({ work: [{ write: { 'r.txt': '1' } }], review: [{ hold: never }, { verdict: 'pass' }] }) }, 'test').task;
    const reviewRuns = () => w.db.all("SELECT * FROM runs WHERE task_id = ? AND stage = 'review' ORDER BY started_at, rowid", t.id);
    await tickUntil(w, () => reviewRuns().length === 1 && reviewRuns()[0]!.status === 'running');
    const wt = getTask(w.db, t.id).worktree as string;
    // 리뷰가 도는 동안 작업 폴더에 생긴 커밋 안 한 파일 — 세워도 지우지 않는다.
    writeFileSync(join(wt, 'note.txt'), 'keep\n');
    writeFileSync(join(wt, 'r.txt'), 'changed\n');
    writeFileSync(join(wt, 'ignored.log'), 'ignored\n');
    pauseTask(w.db, t.id, { actor: 'user:cli' });
    await tickUntil(w, () => !engineHas(w, t.id));
    assert.equal(reviewRuns()[0]!.status, 'cancelled');
    assert.equal(readFileSync(join(wt, 'ignored.log'), 'utf8'), 'ignored\n', '세워 끊긴 리뷰 뒤에 무시 대상 파일을 지우지 않는다');
    assert.equal(readFileSync(join(wt, 'note.txt'), 'utf8'), 'keep\n', '세워 끊긴 리뷰 뒤에 작업 폴더를 되돌리지 않는다');
    assert.ok(!w.db.get("SELECT 1 FROM events WHERE task_id = ? AND type = 'review.reverted'", t.id));
    const mid = getTask(w.db, t.id);
    assert.equal(mid.stage, 'review');
    assert.equal(mid.review_round, 0, '리뷰 회차가 늘지 않는다');
    assert.equal(mid.attempt, 0);
    resumeTask(w.db, t.id, { actor: 'user:cli' });
    await tickUntil(w, () => getTask(w.db, t.id).status === 'done');
    assert.equal(reviewRuns().length, 2, '리뷰를 처음부터 다시 한다');
    assert.equal(workRuns(w, t.id).length, 1);
    assert.equal(getTask(w.db, t.id).review_round, 1);
    assert.equal(gitIn(w.repo, 'show', 'main:r.txt'), '1', '반영은 커밋된 것만');
    // 완료 뒤 작업 폴더 정리(틱마다 돈다)를 몇 번 지나도 세우기 전부터 있던 변경(비추적 · 추적 · 무시 대상)을 지우거나 되돌리지 않는다.
    for (let i = 0; i < 3; i++) await w.engine.tick();
    assert.equal(readFileSync(join(wt, 'note.txt'), 'utf8'), 'keep\n', '완료 뒤에도 비추적 파일이 남는다');
    assert.equal(readFileSync(join(wt, 'r.txt'), 'utf8'), 'changed\n', '완료 뒤에도 추적 파일의 변경이 남는다');
    assert.equal(readFileSync(join(wt, 'ignored.log'), 'utf8'), 'ignored\n', '완료 뒤에도 무시 대상 파일이 남는다');
    assert.ok(!w.db.get("SELECT 1 FROM events WHERE task_id = ? AND type = 'review.reverted'", t.id));
    assert.equal(getTask(w.db, t.id).worktree, wt, '남긴 작업 폴더는 작업에 그대로 적혀 있다');
    const kept = w.db.all("SELECT * FROM events WHERE task_id = ? AND type = 'workspace.kept'", t.id);
    assert.equal(kept.length, 1, '남겼다는 사건은 한 번만');
    assert.ok(String(kept[0].message).includes(wt), '사건에 남긴 폴더가 적힌다');
  } finally {
    writeFileSync(never, '');
    await w.engine.stop();
    w.cleanup();
  }
});

test('엔진: 세운 적 없는 작업은 완료 뒤 작업 폴더를 원래대로 지우고, 세웠던 작업도 남은 것이 없으면 지운다', async () => {
  const w = world({ verify: [] }, { 'README.md': 'hello\n', '.gitignore': 'ignored.log\n' });
  try {
    const plain = createTask(w.db, { project: 'demo', title: 'P', body: fake({ work: [{ write: { 'p.txt': 'p' } }] }) }, 'test').task;
    const paused = createTask(w.db, { project: 'demo', title: 'Z', body: fake({ work: [{ write: { 'z.txt': 'z' } }] }) }, 'test').task;
    pauseTask(w.db, paused.id, { actor: 'user:cli' });
    resumeTask(w.db, paused.id, { actor: 'user:cli' });
    await tickUntil(w, () => getTask(w.db, plain.id).status === 'done' && getTask(w.db, paused.id).status === 'done');
    await tickUntil(w, () => getTask(w.db, plain.id).worktree === null && getTask(w.db, paused.id).worktree === null);
    assert.ok(!w.db.get("SELECT 1 FROM events WHERE type = 'workspace.kept'"));
  } finally {
    await w.engine.stop();
    w.cleanup();
  }
});

test('runHints: 앞 대화를 잇는 것은 같은 작업자의 native뿐이고, 못 잇는 새 실행에만 사정 글을 붙인다', () => {
  const t = (flags: Row) => ({ flags });
  const native = { runner: 'native' };
  const cli = { runner: 'claude' };
  // 도는 실행을 끊고 세웠다 이어 감.
  assert.deepEqual(runHints(t({ pause_resumed: true }), cli, true), { fresh: false, continues: false, note: PAUSE_RESUME_NOTE, marked: true });
  assert.deepEqual(runHints(t({ pause_resumed: true }), native, true), { fresh: false, continues: true, note: null, marked: true });
  // 작업자를 바꿈 — native도 잇지 않는다. 앞서 돈 실행이 없으면 사정 글도 없다.
  assert.deepEqual(runHints(t({ worker_changed: true }), native, true), { fresh: true, continues: false, note: PAUSE_RESUME_NOTE, marked: true });
  assert.deepEqual(runHints(t({ worker_changed: true }), cli, false), { fresh: true, continues: false, note: null, marked: true });
  // 표시 없음.
  assert.deepEqual(runHints(t({}), cli, true), { fresh: false, continues: false, note: null, marked: false });
});
