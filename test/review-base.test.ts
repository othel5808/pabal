import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { world, fake, gitIn } from './helpers.ts';
import { createTask, getTask, taskDetail } from '../src/core/tasks.ts';
import { addProfile, updateProject } from '../src/core/config.ts';
import { listEvents } from '../src/core/events.ts';
import { buildReviewPrompt } from '../src/engine/prompt.ts';
import type { Row } from '../src/core/db.ts';

const reviewRuns = (w: ReturnType<typeof world>, id: string) => taskDetail(w.db, id).runs.filter((r: any) => r.stage === 'review');
const reviewPrompt = (run: Row) => readFileSync(`${run.log_path}.prompt.txt`, 'utf8');
const rebasedEvents = (w: ReturnType<typeof world>, id: string) => listEvents(w.db, { task_id: id, limit: 500 }).filter((e: any) => e.type === 'review.rebased');

test('검증 뒤 검토 전에 기준이 앞으로 가면 리뷰어를 낡은 나무로 띄우지 않고 검증부터 다시 한다', async () => {
  const w = world({ verify: ['true'] });
  const marks = mkdtempSync(join(tmpdir(), 'iris-mark-'));
  try {
    const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
    // 첫 검증이 도는 사이에 기준 브랜치에 파일 하나를 더하는 커밋이 들어온다(한 번만).
    const mark = join(marks, 'moved');
    const moveBase = `test -f '${mark}' || (touch '${mark}' && cd '${w.repo}' && echo base > base-only.txt && git add base-only.txt && git -c user.name=t -c user.email=t@example.invalid commit -q -m 'base moves')`;
    updateProject(w.db, 'demo', { reviewer_profile: reviewer.id, verify: [moveBase] }, 'test');
    const oldBase = gitIn(w.repo, 'rev-parse', 'main');
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'a.txt': '1' } }], review: [{ verdict: 'pass' }] }) }, 'test');
    await w.engine.drain();

    const d = taskDetail(w.db, task.id);
    const newBase = gitIn(w.repo, 'rev-parse', `${d.merged_sha}^`);
    assert.notEqual(newBase, oldBase, '기준이 실제로 앞으로 갔다');
    assert.equal(d.status, 'done');
    const runs = reviewRuns(w, task.id);
    assert.equal(runs.length, 1, '리뷰어는 한 번만 떴다(낡은 나무로는 뜨지 않았다)');
    const reviewEv = d.evidence.find((e: any) => e.kind === 'review');
    assert.ok(reviewEv, '리뷰 증거가 있다');
    assert.equal(gitIn(w.repo, 'merge-base', '--is-ancestor', newBase, reviewEv.revision), '', '리뷰한 커밋은 새 기준 위에 있다');
    assert.equal(gitIn(w.repo, 'cat-file', '-t', `${reviewEv.revision}:base-only.txt`), 'blob', '리뷰할 때 작업 폴더에 기준에 더해진 파일이 있다');
    const rebase = d.evidence.filter((e: any) => e.kind === 'rebase' && e.passed);
    assert.equal(rebase.length, 1, '검증 단계가 기준 위로 다시 올렸다');
    assert.equal(d.attempt, 0, '시도 횟수를 쓰지 않는다');
    assert.equal(d.review_round, 1, '되돌림이 리뷰 회차를 올리지 않는다(리뷰 한 번 = 1회차)');
    const ev = rebasedEvents(w, task.id);
    assert.equal(ev.length, 1);
    assert.match(ev[0].message, new RegExp(oldBase.slice(0, 8)));
    assert.match(ev[0].message, new RegExp(newBase.slice(0, 8)));
    assert.ok(listEvents(w.db, { task_id: task.id, limit: 500 }).some((e: any) => /검토 전에 기준 브랜치가 앞으로 감 → 기준 위로 다시 올려 검증/.test(e.message ?? '')), '되돌린 사유가 남는다');
    // 검토 지시문은 새 기준에서 갈라졌다고 말한다.
    const p = reviewPrompt(runs[0]!);
    assert.match(p, new RegExp(`git diff ${newBase.slice(0, 8)}\\.\\.\\.HEAD`));
  } finally {
    w.cleanup();
    rmSync(marks, { recursive: true, force: true });
  }
});

test('기준이 움직이지 않았으면 되돌림 · 이벤트 없이 바로 리뷰하고, 지시문에 갈라진 커밋과 점 셋 안내가 있다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
    updateProject(w.db, 'demo', { reviewer_profile: reviewer.id }, 'test');
    const base = gitIn(w.repo, 'rev-parse', 'main');
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'a.txt': '1' } }] }) }, 'test');
    await w.engine.drain();
    const d = taskDetail(w.db, task.id);
    assert.equal(d.status, 'done');
    assert.equal(rebasedEvents(w, task.id).length, 0);
    assert.equal(d.evidence.filter((e: any) => e.kind === 'rebase').length, 0);
    assert.equal(d.evidence.filter((e: any) => e.kind === 'verify').length, 1, '검증은 한 번만 돌았다');
    const runs = reviewRuns(w, task.id);
    assert.equal(runs.length, 1);
    const p = reviewPrompt(runs[0]!);
    const short = base.slice(0, 8);
    assert.match(p, new RegExp(`기준 \`main\`의 커밋 \`${short}\`에서 갈라졌다`));
    assert.match(p, new RegExp(`git diff ${short}\\.\\.\\.HEAD`));
    assert.match(p, /점 셋/);
    assert.match(p, /`git diff main`\(점 둘\)/);
    assert.equal(getTask(w.db, task.id).review_round, 1);
  } finally {
    w.cleanup();
  }
});

test('검토 지시문: 갈라진 커밋이 없으면(git 프로젝트가 아니면) 점 셋 안내가 없다', () => {
  const base = { task: { id: 't_1', title: '제목', body: '본문' } as Row, project: { base_branch: 'main' } as Row, reviewer: {} as Row, diff: 'd', stat: 's', open: [], round: 1, evidence: [] };
  const none = buildReviewPrompt(base);
  assert.doesNotMatch(none, /점 셋/);
  assert.doesNotMatch(none, /갈라졌다/);
  const withFork = buildReviewPrompt({ ...base, fork: 'abcdef12' });
  assert.match(withFork, /이 작업은 기준 `main`의 커밋 `abcdef12`에서 갈라졌다\. 작업 폴더를 직접 견줄 때는 `git diff abcdef12\.\.\.HEAD`\(점 셋\)를 쓴다\. `git diff main`\(점 둘\)는 기준에만 있는 변경을 이 작업이 지운 것처럼 보이게 한다\./);
  assert.ok(withFork.indexOf('갈라졌다') > withFork.indexOf('## 변경 내용'), 'diff 절 머리에 있다');
  assert.ok(withFork.indexOf('갈라졌다') < withFork.indexOf('```diff'), 'diff 본문보다 앞');
});

test('검토 전에 기준이 앞으로 갔고 다시 올리기가 충돌하면 리뷰어 없이 지금의 길(작업자에게 되돌리기)로 간다', async () => {
  const w = world({ verify: ['true'], max_attempts: 1 });
  const marks = mkdtempSync(join(tmpdir(), 'iris-mark-'));
  try {
    const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
    const mark = join(marks, 'moved');
    const moveBase = `test -f '${mark}' || (touch '${mark}' && cd '${w.repo}' && echo base > a.txt && git add a.txt && git -c user.name=t -c user.email=t@example.invalid commit -q -m 'base conflicts')`;
    updateProject(w.db, 'demo', { reviewer_profile: reviewer.id, verify: [moveBase] }, 'test');
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'a.txt': 'mine\n' } }] }) }, 'test');
    await w.engine.drain();
    const d = taskDetail(w.db, task.id);
    assert.equal(d.status, 'needs_user');
    assert.match(d.status_reason, /기준 브랜치와 충돌/);
    assert.equal(reviewRuns(w, task.id).length, 0, '리뷰어는 뜨지 않았다');
    assert.ok(d.evidence.some((e: any) => e.kind === 'rebase' && !e.passed), '다시 올리기 충돌이 증거로 남는다');
    assert.equal(rebasedEvents(w, task.id).length, 1);
  } finally {
    w.cleanup();
    rmSync(marks, { recursive: true, force: true });
  }
});
