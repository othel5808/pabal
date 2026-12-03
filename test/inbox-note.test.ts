// 확인함에서 적은 메모가 작업자에게 실제로 가는지(작업 단계로 보내는 선택지), 아니면 기록에만 남는지(그 밖의 선택지).
// 선택지 설명 · 결과 줄 · 작업 상세가 그 사실과 같게 말하는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, fake, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addProfile, getProject, updateProject } from '../src/core/config.ts';
import { addComment, askUser, createTask, getTask, listInbox, resolveInbox, taskDetail } from '../src/core/tasks.ts';
import { buildWorkPrompt } from '../src/engine/prompt.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
const FORWARDED = /메모는 작업자에게 결정으로 전달됩니다/;
const RECORD_ONLY = /메모는 기록에만 남습니다/;

function promptOf(w: World, taskId: string, n: number): string {
  const runs = w.db.all("SELECT * FROM runs WHERE task_id = ? AND stage = 'work' ORDER BY started_at, attempt", taskId);
  return readFileSync(`${runs[n - 1]!.log_path}.prompt.txt`, 'utf8');
}

/** 리뷰가 두 번 막혀 리뷰 상한(일반 갈래, "[정해야 함]" 없음)까지 간 작업. 세 번째 작업 뒤 리뷰는 통과한다. */
async function reviewLimited(w: World, title: string): Promise<{ task: Row; inbox: Row }> {
  const body = fake({
    work: [{ write: { [`${title}.txt`]: '1' } }, { write: { [`${title}.txt`]: '2' } }, { write: { [`${title}.txt`]: '3' } }],
    review: [{ verdict: 'block', blocking: ['결함 A'] }, { verdict: 'block', blocking: ['결함 B'] }, { verdict: 'pass' }],
  });
  const { task } = createTask(w.db, { project: 'demo', title, body }, 'test');
  await w.engine.drain();
  assert.equal(getTask(w.db, task.id).status, 'needs_user');
  const inbox = listInbox(w.db).find((i) => i.task_id === task.id)!;
  assert.equal(inbox.kind, 'review_limit');
  return { task, inbox };
}

function reviewWorld(): World {
  const w = world({ verify: ['true'], max_review_rounds: 2 });
  const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
  updateProject(w.db, 'demo', { reviewer_profile: reviewer.id }, 'test');
  return w;
}

test('리뷰 상한 "한 번 더 고치기"의 메모가 다음 작업 지시문에 "사용자 결정"으로, 검토 피드백보다 앞에 실린다', async () => {
  const w = reviewWorld();
  try {
    const { task, inbox } = await reviewLimited(w, 'a');
    const opt = inbox.options.find((o: Row) => o.id === 'another_round');
    assert.match(opt.effect, FORWARDED, '선택지 설명이 메모가 작업자에게 간다고 말한다');
    assert.match(opt.note, /사용자 결정/);
    assert.match(inbox.options.find((o: Row) => o.id === 'approve').effect, RECORD_ONLY);
    assert.match(inbox.options.find((o: Row) => o.id === 'cancel').effect, RECORD_ONLY);

    const r = resolveInbox(w.db, inbox.id, 'another_round', '토큰은 메모리에만 둔다. 프로세스 사이 합치기는 하지 않는다', 'user:test');
    assert.match(r.outcome, /메모를 결정으로 전달/);
    assert.match(r.outcome, /리뷰 회차 0부터/);
    assert.equal(getTask(w.db, task.id).review_round, 0, '회차 되돌리기는 그대로');

    const d = taskDetail(w.db, task.id);
    assert.deepEqual(d.next_run.decisions, ['토큰은 메모리에만 둔다. 프로세스 사이 합치기는 하지 않는다'], '작업 상세에 다음 실행에 실릴 결정이 보인다');

    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).status, 'done');
    const wp = promptOf(w, task.id, 3);
    const at = wp.indexOf('사용자 결정: 토큰은 메모리에만 둔다');
    assert.ok(at > 0, '메모가 사용자 결정으로 실린다');
    assert.ok(at < wp.indexOf('독립 리뷰(2회차'), '결정이 검토 지적보다 먼저 읽힌다');
    assert.deepEqual(taskDetail(w.db, task.id).next_run.decisions, [], '실행이 가져간 뒤에는 남지 않는다');
  } finally {
    w.cleanup();
  }
});

test('리뷰 상한 "한 번 더 고치기"를 메모 없이 고르면 지시문은 지금과 같다(검토 피드백만)', async () => {
  const w = reviewWorld();
  try {
    const { task, inbox } = await reviewLimited(w, 'b');
    const r = resolveInbox(w.db, inbox.id, 'another_round', undefined, 'user:test');
    assert.doesNotMatch(r.outcome, /메모/);
    await w.engine.drain();
    const wp = promptOf(w, task.id, 3);
    assert.doesNotMatch(wp, /사용자 결정/);
    assert.match(wp, /## 이전 시도에서 돌아온 것[\s\S]*\n\n독립 리뷰\(2회차/, '피드백 절이 검토 피드백으로 바로 시작한다');
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── 확인함 선택지 표 ─────────────────────────

/** 엔진이 작업에 묶어 여는 확인 요청의 종류와 선택지 id 전부(엔진 소스에서 읽는다 — 새로 생기면 표에 저절로 들어온다). */
function engineChoices(): { kinds: string[]; choices: string[] } {
  const src = readFileSync(join(import.meta.dirname, '..', 'src', 'engine', 'engine.ts'), 'utf8');
  const uniq = (re: RegExp) => [...new Set([...src.matchAll(re)].map((m) => m[1]!))];
  return { kinds: uniq(/kind: '([a-z_]+)'/g), choices: uniq(/\bid: '([a-z_]+)'/g) };
}

test('확인함 선택지 표: 작업 단계로 보내는 모든 (종류, 선택지)는 메모를 다음 작업 지시문에 싣고, 그 밖은 기록에만 남긴다', () => {
  const w = world();
  try {
    const project = getProject(w.db, w.project.id)!;
    const { kinds, choices } = engineChoices();
    assert.ok(kinds.includes('review_limit') && choices.includes('another_round'), '엔진 소스에서 표를 읽었다');
    const toWork: string[] = [];
    const elsewhere: string[] = [];
    let n = 0;
    for (const kind of kinds) {
      for (const choice of choices) {
        const variants: { stage: string; flags: Row }[] = kind === 'config_error'
          ? ['work', 'verify', 'review', 'merge'].map((stage) => ({ stage, flags: {} }))
          : kind === 'review_limit' ? [{ stage: 'review', flags: {} }, { stage: 'review', flags: { review_decision: true } }] : [{ stage: 'review', flags: {} }];
        for (const v of variants) {
          const label = `${kind}:${choice}@${v.stage}${v.flags.review_decision ? '(정해야 함)' : ''}`;
          const { task } = createTask(w.db, { project: 'demo', title: `표 ${++n}`, body: '본문' }, 'test');
          w.db.run("UPDATE tasks SET status = 'running', stage = ?, feedback = ?, flags = ? WHERE id = ?", v.stage, `검토 피드백 ${n}`, JSON.stringify(v.flags), task.id);
          askUser(w.db, getTask(w.db, task.id), { kind, title: label, body: '', reason: '표', options: [{ id: choice, label: choice, effect: '설명.' }] });
          const item = listInbox(w.db).find((i) => i.task_id === task.id)!;
          const memo = `메모 ${n}번 — 이렇게 정함`;
          let r: Row;
          try {
            r = resolveInbox(w.db, item.id, choice, memo, 'user:test');
          } catch (e) {
            assert.match((e as Error).message, /처리할 수 없는 선택/, label);
            continue;
          }
          const effect = String(item.options[0].effect);
          const t = getTask(w.db, task.id);
          if (t.status === 'queued' && t.stage === 'work') {
            toWork.push(label);
            const wp = buildWorkPrompt({ task: t, project, profile: w.worker, lessons: [], comments: [], isGit: true });
            const at = wp.indexOf(`사용자 결정: ${memo}`);
            assert.ok(at > 0, `${label}: 메모가 다음 작업 지시문에 사용자 결정으로 실린다`);
            assert.ok(at < wp.indexOf(`검토 피드백 ${n}`), `${label}: 결정이 기존 피드백보다 앞`);
            assert.equal(wp.split(memo).length - 1, 1, `${label}: 한 번만 실린다`);
            assert.match(effect, FORWARDED, `${label}: 선택지 설명`);
            assert.match(String(item.options[0].note), /결정으로 전달/, `${label}: 메모 안내`);
            assert.match(r.outcome, /메모를 결정으로 전달/, `${label}: 결과 줄`);
            assert.deepEqual(taskDetail(w.db, task.id).next_run.decisions, [memo], `${label}: 작업 상세`);
          } else {
            elsewhere.push(label);
            assert.doesNotMatch(String(t.feedback ?? ''), /메모 \d+번/, `${label}: 작업자에게 가는 피드백에 싣지 않는다`);
            assert.match(effect, RECORD_ONLY, `${label}: 선택지 설명`);
            assert.match(r.outcome, /메모는 기록에만/, `${label}: 결과 줄`);
          }
          assert.equal(w.db.all('SELECT * FROM comments WHERE task_id = ?', task.id).length, 0, `${label}: 코멘트로 중복 저장하지 않는다`);
        }
      }
    }
    for (const must of ['review_limit:another_round@review', 'review_limit:another_round@review(정해야 함)', 'protected_paths:rework@review', 'merge_approval:rework@review', 'attempts_exhausted:retry@review', 'baseline_broken:fix@review', 'config_error:retry@work']) {
      assert.ok(toWork.includes(must), `작업 단계로 가는 조합에 ${must}가 있다`);
    }
    for (const must of ['config_error:retry@verify', 'baseline_broken:reverify@review', 'review_limit:approve@review', 'merge_approval:cancel@review']) {
      assert.ok(elsewhere.includes(must), `작업자를 돌리지 않는 조합에 ${must}가 있다`);
    }
  } finally {
    w.cleanup();
  }
});

test('작업 상세(CLI iris task show · API)에 다음 작업 실행에 실릴 사용자 결정 · 추가 지시가 보인다', () => {
  const w = world();
  try {
    const { task } = createTask(w.db, { project: 'demo', title: '상세', body: '본문' }, 'test');
    w.db.run("UPDATE tasks SET status = 'running', stage = 'review', feedback = '독립 리뷰(1회차)에서 막는 결함' WHERE id = ?", task.id);
    askUser(w.db, getTask(w.db, task.id), { kind: 'review_limit', title: '상한', body: '', reason: '상한', options: [{ id: 'another_round', label: '한 번 더 고치기', effect: '설명.' }] });
    const item = listInbox(w.db).find((i) => i.task_id === task.id)!;
    assert.deepEqual(taskDetail(w.db, task.id).next_run.decisions, [], '고르기 전에는 결정이 없다');
    resolveInbox(w.db, item.id, 'another_round', '범위는 이 프로세스 안까지만\n\n나머지는 하지 않는다', 'user:test');
    addComment(w.db, task.id, '변수 이름은 기존 규칙대로', 'user:test');
    const d = taskDetail(w.db, task.id);
    assert.deepEqual(d.next_run.decisions, ['범위는 이 프로세스 안까지만\n나머지는 하지 않는다'], '빈 줄이 있는 메모도 한 덩어리 결정으로 보인다');
    assert.deepEqual(d.next_run.comments.map((c: Row) => c.body), ['변수 이름은 기존 규칙대로']);

    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, 'task', 'show', task.id, '--home', w.db.home], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /다음 작업 실행에 실릴 사용자 결정 · 추가 지시/);
    assert.match(r.stdout, /사용자 결정: 범위는 이 프로세스 안까지만/);
    assert.match(r.stdout, /추가 지시: 변수 이름은 기존 규칙대로/);
  } finally {
    w.cleanup();
  }
});
