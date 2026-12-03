import { test } from 'node:test';
import { updateSettings } from '../src/core/settings.ts';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { world, fake, gitIn } from './helpers.ts';
import { createTask, getTask, taskDetail, listInbox, resolveInbox, cancelTask, listLessons, addComment, transition } from '../src/core/tasks.ts';
import { addAccount, addProfile, updateProfile, updateProject, listAccounts } from '../src/core/config.ts';
import { listEvents } from '../src/core/events.ts';
import type { Row } from '../src/core/db.ts';
// 엔진: 승인한 작업이 기준이 앞서 간 뒤 다시 올라갈 때(승인 이어받기). engine.test.ts에서 나눴다 — 한 파일이 시험 제한 시간(60초)에 걸리지 않게.

// ── 승인한 작업은 기준이 앞서 가도 다시 묻지 않는다 ──
// 승인 대기 둘을 만든다: 둘 다 검증 · 리뷰를 통과하고 반영 승인을 기다린다.
async function twoAwaitingApproval(verify: string[], aWrites: Row, bWrites: Row, maxAttempts = 3) {
  const w = world({ merge_policy: 'approval', verify, max_attempts: maxAttempts });
  const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
  updateProject(w.db, 'demo', { reviewer_profile: reviewer.id }, 'test');
  const a = createTask(w.db, { project: 'demo', title: 'a', body: fake({ work: [{ write: aWrites }, {}] }) }, 'test').task;
  const b = createTask(w.db, { project: 'demo', title: 'b', body: fake({ work: [{ write: bWrites }, {}] }) }, 'test').task;
  await w.engine.drain();
  const pending = (id: string) => listInbox(w.db).filter((i: any) => i.task_id === id && i.status === 'pending');
  const reviews = () => w.db.get<{ n: number }>("SELECT count(*) AS n FROM runs WHERE stage = 'review'")!.n;
  const asks = (id: string) => w.db.get<{ n: number }>("SELECT count(*) AS n FROM inbox WHERE task_id = ? AND kind = 'merge_approval'", id)!.n;
  const workRuns = (id: string) => w.db.get<{ n: number }>("SELECT count(*) AS n FROM runs WHERE task_id = ? AND stage = 'work'", id)!.n;
  assert.equal(getTask(w.db, a.id).status, 'needs_user');
  assert.equal(getTask(w.db, b.id).status, 'needs_user');
  assert.equal(pending(a.id)[0].kind, 'merge_approval');
  assert.equal(pending(b.id)[0].kind, 'merge_approval');
  assert.equal(reviews(), 2);
  // 첫째를 승인해 반영한다 → 기준이 앞서 간다.
  resolveInbox(w.db, pending(a.id)[0].id, 'approve', undefined, 'user:test');
  await w.engine.drain();
  assert.equal(getTask(w.db, a.id).status, 'done');
  return { w, a, b, pending, reviews, asks, workRuns };
}

test('승인한 작업은 기준이 앞서 가도 변경 내용이 같으면 리뷰 · 승인을 다시 거치지 않고 새 기준 위에 반영한다', async () => {
  const { w, a, b, pending, reviews, asks } = await twoAwaitingApproval(['true'], { 'a.txt': 'A\n' }, { 'b.txt': 'B\n' });
  try {
    const aSha = getTask(w.db, a.id).merged_sha;
    assert.equal(gitIn(w.repo, 'rev-parse', 'main'), aSha);
    const approvedB = getTask(w.db, b.id).head_sha;
    resolveInbox(w.db, pending(b.id)[0].id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    const t = taskDetail(w.db, b.id);
    assert.equal(t.status, 'done');
    assert.equal(reviews(), 2, '리뷰어 실행 수가 늘지 않는다');
    assert.equal(asks(b.id), 1, '승인 요청이 다시 오지 않는다');
    assert.equal(pending(b.id).length, 0);
    assert.notEqual(t.merged_sha, approvedB, '다시 올린 커밋을 반영했다');
    assert.equal(gitIn(w.repo, 'rev-parse', 'main'), t.merged_sha);
    assert.equal(gitIn(w.repo, 'merge-base', '--is-ancestor', aSha, t.merged_sha), '', '새 기준 위에 반영됐다');
    assert.equal(readFileSync(join(w.repo, 'a.txt'), 'utf8'), 'A\n');
    assert.equal(readFileSync(join(w.repo, 'b.txt'), 'utf8'), 'B\n');
    assert.equal(gitIn(w.repo, 'rev-list', '--merges', '--count', 'main'), '0');
    const verify = t.evidence.filter((e: any) => e.kind === 'verify');
    assert.equal(verify.at(-1).revision, t.merged_sha, '다시 올린 커밋에서 검증을 다시 돌렸다');
    assert.ok(t.evidence.some((e: any) => e.kind === 'rebase' && e.passed === 1));
    const carried = t.evidence.find((e: any) => /승인 뒤 기준이 앞서 가 다시 올림/.test(e.note ?? ''));
    assert.ok(carried, '증거에 승인 이어받기가 남는다');
    assert.equal(carried.revision, t.merged_sha);
    assert.match(carried.note, /변경 내용 같음/);
    const events = listEvents(w.db, { task_id: b.id, limit: 500 }).map((e: any) => e.message ?? '');
    assert.ok(events.some((m: string) => /승인 뒤 기준이 앞서 가 다시 올림 · 변경 내용 같음 · 검증 통과 → 반영/.test(m)), '사건 기록에 남는다');
  } finally {
    w.cleanup();
  }
});

test('승인한 작업이라도 새 기준 위로 올리다 충돌하면 자동으로 반영하지 않고 다시 작업으로 간다', async () => {
  const { w, b, pending, workRuns } = await twoAwaitingApproval(['true'], { 'README.md': 'A\n' }, { 'README.md': 'B\n' }, 2);
  try {
    resolveInbox(w.db, pending(b.id)[0].id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    const t = taskDetail(w.db, b.id);
    assert.notEqual(t.status, 'done');
    assert.equal(t.merged_sha, null);
    assert.ok(workRuns(b.id) >= 2, '다시 작업으로 갔다');
    assert.match(t.feedback, /충돌/);
    assert.equal(readFileSync(join(w.repo, 'README.md'), 'utf8'), 'A\n');
    assert.ok(!t.evidence.some((e: any) => /변경 내용 같음/.test(e.note ?? '')));
  } finally {
    w.cleanup();
  }
});

test('승인한 작업이라도 다시 올린 뒤 검증이 실패하면 반영하지 않는다', async () => {
  // 둘 각각은 통과하지만 합쳐지면 깨지는 검증.
  const { w, b, pending, workRuns } = await twoAwaitingApproval(['! (test -f a.txt && test -f b.txt)'], { 'a.txt': 'A\n' }, { 'b.txt': 'B\n' }, 2);
  try {
    resolveInbox(w.db, pending(b.id)[0].id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    const t = taskDetail(w.db, b.id);
    assert.notEqual(t.status, 'done');
    assert.equal(t.merged_sha, null);
    assert.equal(existsSync(join(w.repo, 'b.txt')), false, '기준에 들어가지 않았다');
    assert.ok(t.evidence.some((e: any) => e.kind === 'verify' && e.passed === 0));
    assert.ok(workRuns(b.id) >= 2, '지금의 검증 실패 처리(다시 작업)로 갔다');
  } finally {
    w.cleanup();
  }
});

test('승인하지 않은 작업은 기준이 앞서 가도 승인 없이 반영되지 않는다', async () => {
  const { w, b, pending, reviews, asks } = await twoAwaitingApproval(['true'], { 'a.txt': 'A\n' }, { 'b.txt': 'B\n' });
  try {
    assert.equal(getTask(w.db, b.id).status, 'needs_user', '승인 전에는 그대로 기다린다');
    assert.equal(existsSync(join(w.repo, 'b.txt')), false);
    // 승인 없이 반영 단계가 다시 돌게 만든다(예: 오류 뒤 다시 시도). 기준이 앞서 갔으니 다시 올려 검증 · 리뷰를 거쳐 다시 묻는다.
    transition(w.db, b.id, { status: 'queued', stage: 'merge', reason: '시험: 승인 없이 반영 단계 다시', actor: 'test' });
    await w.engine.drain();
    const t = taskDetail(w.db, b.id);
    assert.equal(t.status, 'needs_user');
    assert.equal(t.merged_sha, null);
    assert.equal(existsSync(join(w.repo, 'b.txt')), false, '승인 없이 반영되지 않는다');
    assert.equal(reviews(), 3, '승인 전 작업은 지금처럼 리뷰를 다시 받는다');
    assert.equal(pending(b.id)[0]?.kind, 'merge_approval', '다시 승인을 묻는다');
    assert.ok(asks(b.id) >= 1);
    assert.ok(!t.evidence.some((e: any) => /변경 내용 같음/.test(e.note ?? '')));
  } finally {
    w.cleanup();
  }
});

test('승인한 작업이라도 다시 올린 뒤 변경 내용이 달라지면 리뷰 · 승인을 다시 거친다', async () => {
  // 둘째의 커밋에 첫째와 같은 변경(a.txt)이 섞여 있다. 다시 올리면 그 부분이 빠져 커밋의 패치가 달라진다(충돌은 없음).
  const { w, b, pending, reviews, asks } = await twoAwaitingApproval(['true'], { 'a.txt': 'A\n' }, { 'a.txt': 'A\n', 'b.txt': 'B\n' });
  try {
    resolveInbox(w.db, pending(b.id)[0].id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    const t = taskDetail(w.db, b.id);
    assert.equal(t.status, 'needs_user');
    assert.equal(existsSync(join(w.repo, 'b.txt')), false, '다시 승인하기 전에는 반영되지 않는다');
    assert.equal(reviews(), 3, '리뷰를 다시 받는다');
    assert.equal(pending(b.id)[0]?.kind, 'merge_approval', '승인을 다시 묻는다');
    assert.equal(asks(b.id), 2);
    assert.ok(listEvents(w.db, { task_id: b.id, limit: 500 }).some((e: any) => /변경 내용이 달라짐/.test(e.message ?? '')));
    resolveInbox(w.db, pending(b.id)[0].id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, b.id).status, 'done');
    assert.equal(readFileSync(join(w.repo, 'b.txt'), 'utf8'), 'B\n');
  } finally {
    w.cleanup();
  }
});

test('승인을 이어받아 다시 검증한 뒤 반영 전에 기준이 또 앞서 가도, 변경 내용이 같으면 리뷰 · 승인을 다시 거치지 않는다', async () => {
  // 셋이 승인 대기 → 첫째 반영 → 둘째 · 셋째를 함께 승인. 둘 다 첫째 위로 다시 올려 검증한 뒤, 먼저 반영된 쪽 때문에
  // 나중 쪽은 이어받은 승인(approval_carried_sha)으로 반영 단계에 와서 기준이 또 앞서 간 것을 본다.
  const w = world({ merge_policy: 'approval', verify: ['true'] });
  try {
    // 둘째 · 셋째의 다시 검증이 같이 돌아야 "검증 뒤 기준이 또 앞서 감"이 생긴다. 같은 저장소의 검증은 기본으로 하나씩 돌므로 이 시험에서는 같이 돌게 한다.
    updateSettings(w.db, { verify_parallel: 3 }, 'test');
    const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
    updateProject(w.db, 'demo', { reviewer_profile: reviewer.id }, 'test');
    const mk = (title: string, file: string) => createTask(w.db, { project: 'demo', title, body: fake({ work: [{ write: { [file]: `${title}\n` } }, {}] }) }, 'test').task;
    const a = mk('a', 'a.txt'); const b = mk('b', 'b.txt'); const c = mk('c', 'c.txt');
    await w.engine.drain();
    const pending = (id: string) => listInbox(w.db).filter((i: any) => i.task_id === id && i.status === 'pending');
    const reviews = () => w.db.get<{ n: number }>("SELECT count(*) AS n FROM runs WHERE stage = 'review'")!.n;
    const asks = (id: string) => w.db.get<{ n: number }>("SELECT count(*) AS n FROM inbox WHERE task_id = ? AND kind = 'merge_approval'", id)!.n;
    for (const x of [a, b, c]) assert.equal(pending(x.id)[0]?.kind, 'merge_approval');
    assert.equal(reviews(), 3);
    resolveInbox(w.db, pending(a.id)[0].id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, a.id).status, 'done');
    resolveInbox(w.db, pending(b.id)[0].id, 'approve', undefined, 'user:test');
    resolveInbox(w.db, pending(c.id)[0].id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, b.id).status, 'done');
    assert.equal(getTask(w.db, c.id).status, 'done');
    assert.equal(reviews(), 3, '리뷰어 실행 수가 늘지 않는다');
    assert.equal(asks(b.id), 1, '둘째에 승인 요청이 다시 오지 않는다');
    assert.equal(asks(c.id), 1, '셋째에 승인 요청이 다시 오지 않는다');
    for (const f of ['a.txt', 'b.txt', 'c.txt']) assert.ok(existsSync(join(w.repo, f)), `${f}가 반영됐다`);
    assert.equal(gitIn(w.repo, 'rev-list', '--merges', '--count', 'main'), '0');
    // 나중에 반영된 쪽은 이어받은 승인으로 두 번 다시 올렸다(같은 변경 내용 확인도 두 번).
    const carries = (id: string) => listEvents(w.db, { task_id: id, limit: 500 }).filter((e: any) => e.type === 'merge.approval_carry' && e.data?.carried !== false && /변경 내용 같음/.test(e.message ?? '')).length;
    assert.equal(Math.max(carries(b.id), carries(c.id)), 2, '기준이 또 앞서 간 경우를 실제로 거쳤다');
  } finally {
    w.cleanup();
  }
});

test('승인한 브랜치에 머지 커밋이 있으면 다시 올린 뒤 변경 내용이 같다고 보지 않고 리뷰 · 승인을 다시 거친다', async () => {
  // 머지 커밋에만 담긴 변경(충돌 해결 등)은 다시 올리면(rebase) 사라진다. 그 경우를 "같은 변경"으로 보면 승인한 내용이 빠진 채 반영된다.
  const w = world({ merge_policy: 'approval', verify: ['true'] });
  try {
    const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
    updateProject(w.db, 'demo', { reviewer_profile: reviewer.id }, 'test');
    const a = createTask(w.db, { project: 'demo', title: 'a', body: fake({ work: [{ write: { 'a.txt': 'A\n' } }, {}] }) }, 'test').task;
    const b = createTask(w.db, { project: 'demo', title: 'b', body: fake({ work: [{ write: { 'b.txt': 'B\n' } }, {}] }) }, 'test').task;
    await w.engine.drain();
    const pending = (id: string) => listInbox(w.db).filter((i: any) => i.task_id === id && i.status === 'pending');
    const reviews = () => w.db.get<{ n: number }>("SELECT count(*) AS n FROM runs WHERE stage = 'review'")!.n;
    assert.equal(pending(b.id)[0]?.kind, 'merge_approval');
    // b의 브랜치에 머지 커밋을 만든다. 머지 커밋에만 m.txt가 들어 있다(곁가지는 빈 커밋).
    const wt = getTask(w.db, b.id).worktree;
    const tip = gitIn(wt, 'rev-parse', 'HEAD');
    gitIn(wt, 'checkout', '-q', '-b', 'side', 'HEAD~1');
    gitIn(wt, 'commit', '-q', '--allow-empty', '-m', 'side');
    gitIn(wt, 'checkout', '-q', '--detach', tip);
    gitIn(wt, 'merge', '-q', '--no-ff', '--no-commit', 'side');
    writeFileSync(join(wt, 'm.txt'), 'M\n');
    gitIn(wt, 'add', 'm.txt');
    gitIn(wt, 'commit', '-q', '-m', 'merge side');
    const merged = gitIn(wt, 'rev-parse', 'HEAD');
    gitIn(wt, 'checkout', '-q', '-B', getTask(w.db, b.id).branch, merged);
    transition(w.db, b.id, { status: 'queued', stage: 'verify', reason: '시험: 머지 커밋을 더한 뒤 다시 검증', actor: 'test' });
    await w.engine.drain();
    assert.equal(getTask(w.db, b.id).head_sha, merged);
    const ask = pending(b.id).find((i: any) => i.kind === 'merge_approval' && /merge|반영/.test(i.title ?? ''));
    assert.ok(ask, '머지 커밋이 든 head로 승인을 묻는다');
    // 첫째 반영 → 둘째(머지 커밋 포함) 승인.
    resolveInbox(w.db, pending(a.id)[0].id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, a.id).status, 'done');
    const before = reviews();
    resolveInbox(w.db, pending(b.id).at(-1)!.id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    const t = taskDetail(w.db, b.id);
    assert.equal(t.status, 'needs_user', '자동으로 반영하지 않는다');
    assert.equal(existsSync(join(w.repo, 'b.txt')), false);
    assert.equal(reviews(), before + 1, '리뷰를 다시 받는다');
    assert.equal(pending(b.id).at(-1)?.kind, 'merge_approval', '승인을 다시 묻는다');
    assert.ok(!t.evidence.some((e: any) => /변경 내용 같음/.test(e.note ?? '')));
  } finally {
    w.cleanup();
  }
});
