import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { world, fake, gitIn } from './helpers.ts';
import { createTask, getTask, taskDetail, listInbox, resolveInbox, cancelTask, listLessons, addComment, transition, summary, accountWaitText } from '../src/core/tasks.ts';
import { addAccount, addProfile, updateProfile, updateProject, listAccounts, setAccountState } from '../src/core/config.ts';
import { listEvents } from '../src/core/events.ts';
import type { Row } from '../src/core/db.ts';

test('통과하면 사람 개입 없이 기준 브랜치에 반영되고, done은 실제 반영을 뜻한다', async () => {
  const w = world({ verify: ['test -f a.txt'] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 'a.txt 만들기', body: fake({ work: [{ write: { 'a.txt': 'ok\n' } }] }) }, 'test');
    await w.engine.drain();
    const t = getTask(w.db, task.id);
    assert.equal(t.status, 'done');
    assert.ok(t.merged_sha);
    assert.equal(gitIn(w.repo, 'rev-parse', 'main'), t.merged_sha);
    assert.equal(readFileSync(join(w.repo, 'a.txt'), 'utf8'), 'ok\n');
    const d = taskDetail(w.db, task.id);
    const kinds = d.evidence.map((e: any) => e.kind);
    assert.deepEqual(kinds, ['verify', 'merge']);
    assert.ok(d.evidence[0].output_sha256, '검증 출력 해시가 남는다');
    assert.equal(d.evidence[0].revision, t.merged_sha, '증거는 대상 커밋에 묶인다');
    await w.engine.tick();
    assert.equal(getTask(w.db, task.id).worktree, null, '끝난 작업의 worktree는 정리된다');
    assert.equal(gitIn(w.repo, 'branch', '--list', 'iris/*'), '');
  } finally {
    w.cleanup();
  }
});

test('검증이 실패하면 출력과 함께 같은 작업을 다시 맡기고, 통과하면 반영한다', async () => {
  const w = world({ verify: ['test ! -f a.txt || grep -q ok a.txt'] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'a.txt': 'bad\n' } }, { write: { 'a.txt': 'ok\n' } }] }) }, 'test');
    await w.engine.drain();
    const d = taskDetail(w.db, task.id);
    assert.equal(d.status, 'done');
    assert.equal(d.attempt, 1);
    assert.equal(d.runs.filter((r: any) => r.stage === 'work').length, 2);
    assert.deepEqual(d.evidence.filter((e: any) => e.kind === 'verify').map((e: any) => e.passed), [0, 1]);
  } finally {
    w.cleanup();
  }
});

test('시도 상한을 넘으면 자동 완료가 아니라 확인 요청으로 넘어가고, 답할 때까지 대기한다', async () => {
  const w = world({ verify: ['test ! -f a.txt || grep -q ok a.txt'], max_attempts: 2 });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'a.txt': 'bad\n' } }, { write: { 'a.txt': 'still bad\n' } }, { write: { 'a.txt': 'ok\n' } }] }) }, 'test');
    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).status, 'needs_user');
    const [item] = listInbox(w.db);
    assert.equal(item.kind, 'attempts_exhausted');
    assert.notEqual(gitIn(w.repo, 'rev-parse', 'main'), getTask(w.db, task.id).head_sha, '통과 못 한 변경은 반영되지 않는다');
    resolveInbox(w.db, item.id, 'retry', '한 번만 더', 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).status, 'done');
    assert.throws(() => resolveInbox(w.db, item.id, 'retry', undefined, 'user:test'), /이미 처리/);
  } finally {
    w.cleanup();
  }
});

test('변경이 없는데 끝났다고 하면 완료로 치지 않는다', async () => {
  const w = world({ max_attempts: 1 });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ say: '다 했습니다!' }] }) }, 'test');
    await w.engine.drain();
    const t = getTask(w.db, task.id);
    assert.equal(t.status, 'needs_user');
    assert.match(t.status_reason, /변경 사항 없음/);
  } finally {
    w.cleanup();
  }
});

test('승인 정책이면 반영 전에 확인 요청을 만들고, 승인한 커밋만 반영한다', async () => {
  const w = world({ merge_policy: 'approval', verify: ['true'] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'a.txt': '1' } }] }) }, 'test');
    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).status, 'needs_user');
    assert.equal(existsSync(join(w.repo, 'a.txt')), false);
    const [item] = listInbox(w.db);
    assert.equal(item.kind, 'merge_approval');
    assert.match(item.body, /통과 · true/);
    resolveInbox(w.db, item.id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    const t = getTask(w.db, task.id);
    assert.equal(t.status, 'done');
    assert.equal(t.flags.merge_approved_sha, t.merged_sha);
    assert.equal(existsSync(join(w.repo, 'a.txt')), true);
  } finally {
    w.cleanup();
  }
});

test('보호 경로(테스트)를 바꾸면 사용자 승인 없이는 넘어가지 않는다', async () => {
  const w = world({ protected: ['test/**', '*.test.js'], verify: ['true'] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'test/x.js': 'skip()', 'a.txt': '1' } }] }) }, 'test');
    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).status, 'needs_user');
    const [item] = listInbox(w.db);
    assert.equal(item.kind, 'protected_paths');
    assert.match(item.body, /test\/x\.js/);
    resolveInbox(w.db, item.id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).status, 'done');
  } finally {
    w.cleanup();
  }
});

test('기준 브랜치에서 이미 실패하는 검증은 재시도를 태우지 않고 사용자에게 묻는다', async () => {
  const w = world({ verify: ['test -f a.txt', 'test -f never.txt'] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'a.txt': '1' } }] }) }, 'test');
    await w.engine.drain();
    const t = getTask(w.db, task.id);
    assert.equal(t.status, 'needs_user');
    assert.equal(t.attempt, 0, '시도 횟수를 쓰지 않는다');
    const [item] = listInbox(w.db);
    assert.equal(item.kind, 'baseline_broken');
    resolveInbox(w.db, item.id, 'override', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).status, 'done');
    const baselines = w.db.all("SELECT * FROM evidence WHERE kind = 'baseline'");
    assert.equal(baselines.length, 1, '기준 결과는 한 번만 돌리고 다시 쓴다');

    // 그 실패를 고치는 것이 목표인 작업은 묻지 않고 통과할 때까지 다시 맡긴다.
    const fix = createTask(w.db, { project: 'demo', title: 'never.txt 만들기', fixes_baseline: true, body: fake({ work: [{ write: { 'x.txt': '1' } }, { write: { 'never.txt': '1' } }] }) }, 'test').task;
    await w.engine.drain();
    assert.equal(getTask(w.db, fix.id).status, 'done');
    assert.equal(getTask(w.db, fix.id).attempt, 1);
  } finally {
    w.cleanup();
  }
});

test('기준 실패 확인 요청에서 "검증만 다시"를 고르면 작업자 실행 없이 검증만 다시 돈다', async () => {
  const w = world({ verify: ['test -f a.txt', 'test -f never.txt'] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'a.txt': '1' } }, { write: { 'a.txt': '2' } }] }) }, 'test');
    await w.engine.drain();
    const workRuns = () => taskDetail(w.db, task.id).runs.filter((r: any) => r.stage === 'work').length;
    assert.equal(workRuns(), 1);
    const [item] = listInbox(w.db);
    assert.equal(item.kind, 'baseline_broken');
    const opt = item.options.find((o: any) => o.id === 'reverify');
    assert.ok(opt, '"검증만 다시" 선택지가 있다');
    assert.match(opt.label, /검증만 다시/);
    assert.ok(opt.effect.length > 10, '결과를 알 수 있는 설명이 있다');
    assert.deepEqual(item.options.map((o: any) => o.id).filter((id: string) => id !== 'reverify'), ['override', 'fix', 'cancel'], '기존 선택지는 그대로다');

    // 고치지 않고 다시 돌리면 같은 확인 요청이 다시 온다(끝없이 자동으로 돌지 않는다).
    resolveInbox(w.db, item.id, 'reverify', undefined, 'user:test');
    await w.engine.drain();
    let t = getTask(w.db, task.id);
    assert.equal(t.status, 'needs_user');
    assert.equal(workRuns(), 1, '작업자는 다시 돌지 않는다');
    assert.equal(t.attempt, 0);
    assert.equal(t.review_round, 0);
    const again = listInbox(w.db);
    assert.equal(again.length, 1);
    assert.equal(again[0].kind, 'baseline_broken');
    assert.notEqual(again[0].id, item.id);
    assert.ok(listEvents(w.db, { task_id: task.id, limit: 500 }).some((e: any) => /사용자 결정\(검증만 다시\)/.test(e.message ?? '')), '사건 기록에 사용자 결정이 남는다');

    // 기준 브랜치를 따로 고친 뒤 다시 돌리면 새 기준 위로 올라가 검증이 통과한다.
    writeFileSync(join(w.repo, 'never.txt'), 'fixed\n');
    gitIn(w.repo, 'add', 'never.txt');
    gitIn(w.repo, 'commit', '-q', '-m', 'fix baseline');
    const fixedBase = gitIn(w.repo, 'rev-parse', 'main');
    resolveInbox(w.db, again[0].id, 'reverify', undefined, 'user:test');
    await w.engine.drain();
    t = getTask(w.db, task.id);
    assert.equal(t.status, 'done');
    assert.equal(workRuns(), 1, '작업자 실행 수가 늘지 않는다');
    assert.equal(t.attempt, 0);
    assert.equal(t.review_round, 0);
    assert.equal(t.base_sha, fixedBase, '새 기준 위에서 검증했다');
    assert.equal(gitIn(w.repo, 'merge-base', '--is-ancestor', fixedBase, t.merged_sha), '');
    assert.equal(readFileSync(join(w.repo, 'a.txt'), 'utf8'), '1');
    assert.ok(taskDetail(w.db, task.id).evidence.some((e: any) => e.kind === 'rebase' && e.passed), '작업 브랜치를 새 기준 위로 다시 올렸다');
  } finally {
    w.cleanup();
  }
});

test('기준 실패 확인 요청: "이 작업이 고칠 대상" · "취소"를 직접 고르고, "무시하고 진행" · "검증만 다시" 뒤에는 기준 실패 피드백이 남지 않는다', async () => {
  const w = world({ verify: ['test -f a.txt', 'test -f never.txt'] });
  try {
    const ask = async (work: Row[]) => {
      const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work }) }, 'test');
      await w.engine.drain();
      const item = listInbox(w.db).find((i: any) => i.task_id === task.id && i.kind === 'baseline_broken');
      assert.ok(item, '기준 실패 확인 요청');
      assert.match(getTask(w.db, task.id).feedback ?? '', /기준 브랜치에서도 실패/);
      return { task, item };
    };
    const workRuns = (id: string) => taskDetail(w.db, id).runs.filter((r: any) => r.stage === 'work').length;

    // 취소.
    const c = await ask([{ write: { 'a.txt': '1' } }]);
    resolveInbox(w.db, c.item.id, 'cancel', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, c.task.id).status, 'cancelled');
    assert.equal(workRuns(c.task.id), 1);

    // 무시하고 진행: 이전 기준 실패 피드백이 반영 승인 화면 등에 남지 않는다.
    const o = await ask([{ write: { 'a.txt': '1' } }]);
    resolveInbox(w.db, o.item.id, 'override', undefined, 'user:test');
    assert.equal(getTask(w.db, o.task.id).feedback, null, '넘어가기로 한 뒤에는 기준 실패 피드백을 지운다');
    await w.engine.drain();
    assert.equal(getTask(w.db, o.task.id).status, 'done');

    // 검증만 다시: 다시 실패하면 같은 피드백이 다시 적히지만, 다시 보내는 순간에는 지운다.
    const r = await ask([{ write: { 'r.txt': '1' } }]);
    resolveInbox(w.db, r.item.id, 'reverify', undefined, 'user:test');
    assert.equal(getTask(w.db, r.task.id).feedback, null);
    await w.engine.drain();

    // 마지막에(이 작업이 기준을 고치므로): 고칠 대상: 작업자에게 다시 맡긴다(피드백에 기준 실패가 실려 간다) → 이번에는 never.txt를 만들어 통과.
    const f = await ask([{ write: { 'f.txt': '1' } }, { write: { 'never.txt': '1' } }]);
    resolveInbox(w.db, f.item.id, 'fix', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, f.task.id).status, 'done');
    assert.equal(workRuns(f.task.id), 2, '작업자가 한 번 더 돌았다');
  } finally {
    w.cleanup();
  }
});

test('독립 리뷰: 막는 결함이 나오면 다시 작업하고, 다음 회차에 통과하면 반영한다. 적발 내용은 학습에 쌓인다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
    updateProject(w.db, 'demo', { reviewer_profile: reviewer.id }, 'test');
    const body = fake({
      work: [{ write: { 'a.txt': '1' } }, { write: { 'a.txt': '2' } }],
      review: [{ verdict: 'block', blocking: ['빈 입력을 처리하지 않음'], advisory: ['이름이 길다'] }, { verdict: 'pass' }],
    });
    const { task } = createTask(w.db, { project: 'demo', title: 't', body }, 'test');
    await w.engine.drain();
    const d = taskDetail(w.db, task.id);
    assert.equal(d.status, 'done');
    assert.equal(d.review_round, 2);
    assert.equal(readFileSync(join(w.repo, 'a.txt'), 'utf8'), '2');
    const blocking = d.findings.filter((f: any) => f.severity === 'blocking');
    assert.equal(blocking.length, 1);
    assert.equal(blocking[0].status, 'resolved');
    assert.equal(d.findings.filter((f: any) => f.severity === 'advisory').length, 1, '권고는 기록만 하고 막지 않는다');
    const lessons = listLessons(w.db);
    assert.equal(lessons.length, 1);
    assert.equal(lessons[0].scope, 'project_profile');
    assert.match(lessons[0].source, /리뷰/);
    assert.throws(() => createTask(w.db, { project: 'demo', title: 'x', profile: 'reviewer' }, 'test'), /자기 리뷰/);
  } finally {
    w.cleanup();
  }
});

test('리뷰가 수렴하지 않으면 자동 승인하지 않고 사용자 결정으로 넘긴다', async () => {
  const w = world({ verify: ['true'], max_review_rounds: 2 });
  try {
    const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
    updateProject(w.db, 'demo', { reviewer_profile: reviewer.id }, 'test');
    const body = fake({ work: [{ write: { 'a.txt': '1' } }, { write: { 'a.txt': '2' } }], review: [{ verdict: 'block', blocking: ['결함 A'] }, { verdict: 'block', blocking: ['결함 B'] }] });
    const { task } = createTask(w.db, { project: 'demo', title: 't', body }, 'test');
    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).status, 'needs_user');
    const [item] = listInbox(w.db);
    assert.equal(item.kind, 'review_limit');
    assert.match(item.body, /결함 A/);
    resolveInbox(w.db, item.id, 'approve', '감수함', 'user:test');
    await w.engine.drain();
    const t = getTask(w.db, task.id);
    assert.equal(t.status, 'done');
    assert.equal(t.flags.review_overridden, true);
  } finally {
    w.cleanup();
  }
});

test('리뷰어가 파일을 건드리면 되돌리고, 판정을 못 읽으면 추측하지 않는다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
    updateProject(w.db, 'demo', { reviewer_profile: reviewer.id }, 'test');
    const body = fake({ work: [{ write: { 'a.txt': '1' } }], review: [{ raw: '좋아 보입니다', write: { 'hack.txt': 'x' } }] });
    const { task } = createTask(w.db, { project: 'demo', title: 't', body }, 'test');
    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).status, 'needs_user');
    assert.equal(listInbox(w.db)[0].kind, 'review_unparsable');
    assert.ok(listEvents(w.db, { task_id: task.id }).some((e) => e.type === 'review.reverted'));
    assert.equal(existsSync(join(getTask(w.db, task.id).worktree, 'hack.txt')), false);
  } finally {
    w.cleanup();
  }
});

test('한도에 걸리면 계정 상태에 사유·근거·해제 시각이 남고, 작업은 실패가 아니라 대기가 된다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ exit: 'rate_limit', reset: 60_000 }, { write: { 'a.txt': '1' } }] }) }, 'test');
    await w.engine.drain();
    const t = getTask(w.db, task.id);
    assert.equal(t.status, 'waiting');
    assert.equal(t.attempt, 0, '한도 대기는 시도 횟수를 쓰지 않는다');
    assert.match(t.status_reason, /한도/);
    assert.ok(t.wait_until > Date.now());
    const acc = listAccounts(w.db)[0];
    assert.equal(acc.states[0].status, 'limited');
    assert.match(acc.states[0].reason, /한도 도달/);
    assert.match(acc.states[0].evidence, /429/);
    assert.ok(acc.states[0].release_at);

    // 해제 시각이 지나면 시험 호출 1건이 나가고, 성공하면 계정이 정상으로 돌아온다.
    w.db.run('UPDATE account_states SET release_at = ?', Date.now() - 1);
    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).status, 'done');
    assert.equal(listAccounts(w.db)[0].states.length, 0);
    const types = listEvents(w.db).filter((e) => e.type === 'account.state').map((e) => e.data.status);
    assert.deepEqual(types, ['limited', 'probe', 'ok']);
  } finally {
    w.cleanup();
  }
});

/** 계정을 한도 상태로 두고 작업들을 대기(계정)로 만든 뒤, 해제 시각을 지나게 한다. */
async function limitedThenDue(w: ReturnType<typeof world>, tasks: { title: string; body: string }[]): Promise<string[]> {
  const release = new Date(2030, 0, 1, 9, 5).getTime();
  setAccountState(w.db, w.account.id, '*', { status: 'limited', reason: '한도 도달 (시험)', release_at: release }, 'test');
  const ids = tasks.map((x) => createTask(w.db, { project: 'demo', ...x }, 'test').task.id);
  await w.engine.drain();
  for (const id of ids) assert.equal(getTask(w.db, id).status, 'waiting');
  // iris status · 웹 작업 목록 머리에 보이는 요약
  assert.deepEqual(summary(w.db).account_wait, { tasks: ids.length, release_at: release, probing: false });
  assert.equal(accountWaitText(summary(w.db).account_wait), `계정 한도로 기다리는 작업 ${ids.length}건 · 해제 예정 09:05`);
  w.db.run('UPDATE account_states SET release_at = ?', Date.now() - 1);
  return ids;
}

async function tickUntil(w: ReturnType<typeof world>, cond: () => boolean, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('조건이 충족되지 않음(시간 초과)');
    await w.engine.tick();
    await new Promise((r) => setTimeout(r, 15));
  }
}

const workRuns = (w: ReturnType<typeof world>, id: string): Row[] => w.db.all("SELECT * FROM runs WHERE task_id = ? AND stage = 'work' ORDER BY started_at", id);

test('한도 해제 뒤 시험 실행에서 모델 응답이 오면 바로 계정을 풀어, 시험 실행이 끝나기 전에 기다리던 작업이 시작된다', async () => {
  const w = world({ verify: ['true'] });
  // 시험 실행(A)은 이 파일이 생길 때까지 끝나지 않는다 — 시간에 기대지 않고 "A가 끝나기 전"을 보장한다.
  const gate = join(mkdtempSync(join(tmpdir(), 'iris-gate-')), 'release');
  try {
    const [a, b, c] = await limitedThenDue(w, [
      { title: 'A', body: fake({ work: [{ pre: 600, progress: '파일을 읽는 중', hold: gate, write: { 'a.txt': '1' } }] }) },
      { title: 'B', body: fake({ work: [{ write: { 'b.txt': '1' } }] }) },
      { title: 'C', body: fake({ work: [{ write: { 'c.txt': '1' } }] }) },
    ]);
    // 시험 실행이 떠 있지만 아직 응답이 없는 동안에는 시험 1건만 돈다(프로세스가 떴다는 것만으로는 풀지 않는다).
    await tickUntil(w, () => workRuns(w, a!).length === 1);
    const wait = summary(w.db).account_wait;
    assert.deepEqual({ tasks: wait.tasks, probing: wait.probing }, { tasks: 2, probing: true });
    assert.equal(accountWaitText(wait), '계정 한도로 기다리는 작업 2건 · 지금 시험 중');
    await w.engine.tick();
    assert.equal(workRuns(w, b!).length + workRuns(w, c!).length, 0, '응답이 오기 전에는 다른 작업을 던지지 않는다');
    assert.equal(listAccounts(w.db)[0].states[0].status, 'probe');

    await tickUntil(w, () => getTask(w.db, b!).status === 'done' && getTask(w.db, c!).status === 'done');
    const runA = workRuns(w, a!)[0]!;
    assert.equal(runA.status, 'running', '기다리던 작업들이 시험 실행이 끝나기 전에 시작돼 끝났다');
    assert.ok(workRuns(w, b!)[0]!.started_at < Date.now());
    assert.equal(listAccounts(w.db)[0].states.length, 0, '첫 응답에서 계정 상태가 풀렸다');
    const cleared = listEvents(w.db).filter((e) => e.type === 'account.state' && e.data.status === 'ok');
    assert.equal(cleared.length, 1);
    assert.match(cleared[0]!.message, /응답/);
    writeFileSync(gate, '');
    await w.engine.drain();
    assert.equal(getTask(w.db, a!).status, 'done');
  } finally {
    writeFileSync(gate, '');
    w.cleanup();
  }
});

test('시험 실행이 응답 뒤 한도 오류로 실패하면 다시 한도 상태가 되고 새 해제 시각을 쓴다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const [a] = await limitedThenDue(w, [{ title: 'A', body: fake({ work: [{ progress: '시작합니다', sleep: 200, exit: 'rate_limit', reset: 3_600_000 }, { write: { 'a.txt': '1' } }] }) }]);
    await tickUntil(w, () => getTask(w.db, a!).status === 'waiting' && workRuns(w, a!).length === 1);
    const st = listAccounts(w.db)[0].states[0];
    assert.equal(st.status, 'limited');
    assert.ok(st.release_at > Date.now() + 3_000_000, '새 해제 시각(공급자 응답)을 쓴다');
    assert.deepEqual(listEvents(w.db).filter((e) => e.type === 'account.state').map((e) => e.data.status), ['limited', 'probe', 'ok', 'limited']);
    assert.equal(getTask(w.db, a!).attempt, 0, '한도 실패는 시도 횟수를 쓰지 않는다');
  } finally {
    w.cleanup();
  }
});

test('시험 실행이 응답 없이 다른 까닭으로 실패하면 시험을 다음 작업으로 넘긴다(계정이 시험 상태에 갇히지 않는다)', async () => {
  const w = world({ verify: ['true'], max_attempts: 3 });
  try {
    const [a, b] = await limitedThenDue(w, [
      { title: 'A', body: fake({ work: [{ exit: 'error', say: '작업 탓 실패' }, { write: { 'a.txt': '1' } }] }) },
      { title: 'B', body: fake({ work: [{ write: { 'b.txt': '1' } }] }) },
    ]);
    await w.engine.drain();
    assert.equal(getTask(w.db, a!).status, 'done');
    assert.equal(getTask(w.db, b!).status, 'done');
    const order = w.db.all("SELECT task_id, status FROM runs WHERE stage = 'work' ORDER BY started_at, rowid").map((r) => `${r.task_id === a ? 'A' : 'B'}:${r.status}`);
    assert.deepEqual(order, ['A:failed', 'B:ok', 'A:ok'], '실패한 시험 작업이 바로 다시 시험하지 않고 다음 작업이 시험으로 돈다');
    assert.equal(listAccounts(w.db)[0].states.length, 0);
    assert.ok(listEvents(w.db).some((e) => e.type === 'account.probe_handed' && e.task_id === a), '시험을 넘긴 사실을 남긴다');
  } finally {
    w.cleanup();
  }
});

test('대체 계정은 프로필에 명시된 것만 쓰고, 옮긴 사실과 요청·실제 계정을 기록한다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const { account: second } = addAccount(w.db, { name: 'acc-second', runner: 'fake' }, 'test');
    updateProfile(w.db, 'worker', { fallback_accounts: [second.id] }, 'test');
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ exit: 'rate_limit', reset: 3_600_000 }, { write: { 'a.txt': '1' } }] }) }, 'test');
    await w.engine.drain();
    const d = taskDetail(w.db, task.id);
    assert.equal(d.status, 'done');
    const runs = d.runs.filter((r: any) => r.stage === 'work');
    assert.equal(runs[0].account_used, w.account.id);
    assert.equal(runs[1].account_requested, w.account.id);
    assert.equal(runs[1].account_used, second.id);
    const moved = d.events.find((e: any) => e.type === 'account.moved');
    assert.match(moved.message, /acc-main → acc-second/);
    assert.match(moved.message, /한도/);
  } finally {
    w.cleanup();
  }
});

test('인증 실패는 계정을 막고 재로그인 확인 요청을 한 번만 만든다. 확인하면 기다리던 작업이 이어진다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const a = createTask(w.db, { project: 'demo', title: 'a', body: fake({ work: [{ exit: 'auth' }, { write: { 'a.txt': '1' } }] }) }, 'test').task;
    const b = createTask(w.db, { project: 'demo', title: 'b', body: fake({ work: [{ write: { 'b.txt': '1' } }] }) }, 'test').task;
    w.db.run('UPDATE tasks SET priority = 1 WHERE id = ?', a.id);
    await w.engine.drain();
    assert.equal(getTask(w.db, a.id).status, 'waiting');
    assert.match(getTask(w.db, a.id).status_reason, /인증 막힘/);
    const items = listInbox(w.db).filter((i) => i.kind === 'account_auth');
    assert.equal(items.length, 1);
    assert.match(items[0].body, /해결 방법/);
    resolveInbox(w.db, items[0].id, 'relogged', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, a.id).status, 'done');
    assert.equal(getTask(w.db, b.id).status, 'done');
  } finally {
    w.cleanup();
  }
});

test('두 작업이 동시에 돌면 늦게 끝난 쪽은 최신 기준 위로 다시 올려 재검증한 뒤 반영한다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const a = createTask(w.db, { project: 'demo', title: 'a', body: fake({ work: [{ write: { 'a.txt': '1' } }] }) }, 'test').task;
    const b = createTask(w.db, { project: 'demo', title: 'b', body: fake({ work: [{ write: { 'b.txt': '1' }, sleep: 150 }] }) }, 'test').task;
    await w.engine.drain();
    assert.equal(getTask(w.db, a.id).status, 'done');
    const db = taskDetail(w.db, b.id);
    assert.equal(db.status, 'done');
    assert.ok(db.evidence.some((e: any) => e.kind === 'rebase' && e.passed === 1));
    const verify = db.evidence.filter((e: any) => e.kind === 'verify');
    assert.equal(verify.at(-1).revision, db.merged_sha, '검증한 커밋과 반영한 커밋이 같다(다시 올린 뒤의 커밋)');
    assert.ok(existsSync(join(w.repo, 'a.txt')) && existsSync(join(w.repo, 'b.txt')));
    assert.equal(gitIn(w.repo, 'rev-list', '--merges', '--count', 'main'), '0', '빨리감기로만 반영한다');
  } finally {
    w.cleanup();
  }
});

test('충돌이 나면 충돌 파일을 알려 다시 맡기고, 못 풀면 사용자에게 넘긴다', async () => {
  const w = world({ verify: ['true'], max_attempts: 2 });
  try {
    const a = createTask(w.db, { project: 'demo', title: 'a', body: fake({ work: [{ write: { 'README.md': 'A\n' } }] }) }, 'test').task;
    const b = createTask(w.db, { project: 'demo', title: 'b', body: fake({ work: [{ write: { 'README.md': 'B\n' }, sleep: 150 }, { sleep: 1 }] }) }, 'test').task;
    await w.engine.drain();
    assert.equal(getTask(w.db, a.id).status, 'done');
    const t = taskDetail(w.db, b.id);
    assert.equal(t.status, 'needs_user');
    assert.match(t.feedback, /충돌/);
    assert.match(t.feedback, /README\.md/);
    assert.equal(readFileSync(join(w.repo, 'README.md'), 'utf8'), 'A\n');
  } finally {
    w.cleanup();
  }
});

test('엔진이 죽었다 살아나면 끊긴 단계부터 이어서 실행한다', async () => {
  const w = world({ verify: ['test -f a.txt'] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'a.txt': '1' } }] }) }, 'test');
    // 작업 단계가 돌던 중 프로세스가 죽은 상황을 만든다.
    w.db.run("UPDATE tasks SET status = 'running' WHERE id = ?", task.id);
    w.db.run("INSERT INTO runs (id, task_id, stage, attempt, status, started_at, pid) VALUES ('run_dead', ?, 'work', 1, 'running', ?, 999999)", task.id, Date.now());
    w.engine.start();
    await w.engine.drain();
    await w.engine.stop();
    const d = taskDetail(w.db, task.id);
    assert.equal(d.status, 'done');
    assert.equal(d.runs.find((r: any) => r.id === 'run_dead').status, 'interrupted');
    assert.ok(d.events.some((e: any) => /엔진 재시작/.test(e.message)));
  } finally {
    w.cleanup();
  }
});

test('엔진은 한 홈에 하나만 돈다', async () => {
  const w = world();
  try {
    w.engine.start();
    const { Engine } = await import('../src/engine/engine.ts');
    const second = new Engine(w.db);
    assert.throws(() => second.start(), /이미 다른 엔진/);
    await w.engine.stop();
  } finally {
    w.cleanup();
  }
});

test('실행 중인 작업을 밖에서 취소하면 프로세스를 멈추고 작업 폴더·브랜치를 지운다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'a.txt': '1' }, sleep: 5000 }] }) }, 'test');
    await w.engine.tick();
    assert.equal(getTask(w.db, task.id).status, 'running');
    cancelTask(w.db, task.id, '그만', 'user:test', { confirmed: true }); // 실행 중 — 확인을 받은 취소(웹 대화상자 · CLI --yes)
    await w.engine.drain(3000);
    await w.engine.tick();
    const t = getTask(w.db, task.id);
    assert.equal(t.status, 'cancelled');
    assert.equal(t.worktree, null);
    assert.equal(gitIn(w.repo, 'branch', '--list', 'iris/*'), '');
    assert.equal(existsSync(join(w.repo, 'a.txt')), false);
  } finally {
    w.cleanup();
  }
});

test('사용자 코멘트는 다음 작업 실행의 지시로 한 번 전달된다', async () => {
  const w = world({ verify: ['test ! -f a.txt || grep -q ok a.txt'] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'a.txt': 'bad' } }, { write: { 'a.txt': 'ok' } }] }) }, 'test');
    addComment(w.db, task.id, '파일 끝에 줄바꿈 넣어줘', 'user:test');
    await w.engine.drain();
    const d = taskDetail(w.db, task.id);
    assert.equal(d.status, 'done');
    assert.ok(d.comments[0].consumed_at);
    assert.throws(() => addComment(w.db, task.id, '하나 더', 'user:test'), /끝난 작업/);
  } finally {
    w.cleanup();
  }
});

test('git이 아닌 폴더 프로젝트는 보고 작업으로 돌고 반영 단계가 없다', async () => {
  const w = world();
  try {
    const { tmp } = await import('./helpers.ts');
    const dir = tmp('dir');
    const { addProject } = await import('../src/core/config.ts');
    addProject(w.db, { name: 'notes', path: dir, default_profile: 'worker', verify: ['test -f out.md'] }, 'test');
    const { task } = createTask(w.db, { project: 'notes', title: '조사', body: fake({ work: [{ write: { 'out.md': '# 결과' }, say: '조사 끝' }] }) }, 'test');
    await w.engine.drain();
    const t = getTask(w.db, task.id);
    assert.equal(t.status, 'done');
    assert.equal(t.kind, 'report');
    assert.equal(t.result, '조사 끝');
    assert.equal(readFileSync(join(dir, 'out.md'), 'utf8'), '# 결과');
  } finally {
    w.cleanup();
  }
});

test('기준 브랜치가 체크아웃된 폴더에 겹치는 미커밋 변경이 있으면 덮어쓰지 않고 묻는다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'README.md': 'from worker\n' }, sleep: 100 }] }) }, 'test');
    await w.engine.tick();
    writeFileSync(join(w.repo, 'README.md'), 'my local edit\n');
    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).status, 'needs_user');
    assert.equal(listInbox(w.db)[0].kind, 'merge_blocked');
    assert.equal(readFileSync(join(w.repo, 'README.md'), 'utf8'), 'my local edit\n');
  } finally {
    w.cleanup();
  }
});

test('인증 막힘으로 기다리는 작업은 "계정 한도로 기다리는 작업" 요약에 세지 않는다', async () => {
  const w = world({ verify: ['true'] });
  try {
    setAccountState(w.db, w.account.id, '*', { status: 'auth_blocked', reason: '인증 실패 (시험)' }, 'test');
    const { task } = createTask(w.db, { project: 'demo', title: 'A', body: fake({ work: [{ write: { 'a.txt': '1' } }] }) }, 'test');
    await w.engine.drain();
    const t = getTask(w.db, task.id);
    assert.equal(t.status, 'waiting');
    assert.equal(t.wait_until, null);
    assert.deepEqual(summary(w.db).account_wait, { tasks: 0, release_at: null, probing: false });
    assert.equal(accountWaitText(summary(w.db).account_wait), null);
  } finally {
    w.cleanup();
  }
});
