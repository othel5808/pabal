// "검토자가 정할 일을 표시함" 확인 요청의 "한 번 더 고치기"는 정한 것(메모 또는 옮긴 사용자 말) 없이 고를 수 없다.
// 에이전트가 사용자 말 없이 메모만으로 고르면 처리는 되고 결과 줄에 안내가 붙는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, fake, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { AGENT_ENV_MARKERS } from '../src/core/decisions.ts';
import { addProfile, updateProject } from '../src/core/config.ts';
import { askUser, createTask, getTask, listInbox, resolveInbox, retryTask } from '../src/core/tasks.ts';
import { IrisError } from '../src/core/util.ts';
import { updateSettings } from '../src/core/settings.ts';

const REJECT = '정한 것을 메모(--note)에 적어 주세요 — 검토자가 정할 일로 표시한 요청은 정한 것 없이 다시 고치게 할 수 없습니다.';
const AGENT_HINT = '검토자는 사용자가 정한 것만 결정으로 받습니다 — 이 에이전트 의견만으로는 정할 일이 닫히지 않을 수 있습니다';

function reviewWorld(maxRounds = 3): World {
  const w = world({ verify: ['true'], max_review_rounds: maxRounds });
  const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
  updateProject(w.db, 'demo', { reviewer_profile: reviewer.id }, 'test');
  return w;
}

/** 엔진으로 만든 "정할 일" 확인 요청(1회차에 "[정해야 함]"으로 막힘). */
async function decisionAsk(w: World, title: string): Promise<{ task: Row; item: Row }> {
  const body = fake({
    work: [{ write: { [`${title}.txt`]: '1' } }, { write: { [`${title}.txt`]: '2' } }],
    review: [{ verdict: 'block', blocking: ['[정해야 함] 토큰을 보관소에 쓰면 "메모리에만" 요구와 부딪힘. 해결: 어느 쪽을 지킬지 정함'] }, { verdict: 'pass' }],
  });
  const { task } = createTask(w.db, { project: 'demo', title, body }, 'test');
  await w.engine.drain();
  assert.equal(getTask(w.db, task.id).status, 'needs_user');
  const item = listInbox(w.db).find((i) => i.task_id === task.id)!;
  assert.equal(item.title, '검토자가 정할 일을 표시함');
  return { task, item };
}

/** 엔진 없이, 지금 DB에 저장된 모양(선택지에 note_required 없음)의 "정할 일" 요청. */
function storedDecisionAsk(w: World, title: string): { task: Row; item: Row } {
  const { task } = createTask(w.db, { project: 'demo', title, body: '본문' }, 'test');
  w.db.run("UPDATE tasks SET status = 'running', stage = 'review', review_round = 1, feedback = '막는 결함', flags = ? WHERE id = ?", JSON.stringify({ review_decision: true }), task.id);
  askUser(w.db, getTask(w.db, task.id), {
    kind: 'review_limit', title: '검토자가 정할 일을 표시함', body: '정할 일', reason: '정할 일',
    options: [
      { id: 'approve', label: '이대로 반영', effect: '반영 단계로 갑니다.' },
      { id: 'another_round', label: '한 번 더 고치기', effect: '작업자에게 다시 맡깁니다.', note: '정한 것을 적으세요. "사용자 결정"으로 작업자에게 가는 지시에 붙습니다.' },
      { id: 'cancel', label: '취소', effect: '작업을 취소합니다.' },
    ],
  });
  const item = listInbox(w.db).find((i) => i.task_id === task.id)!;
  return { task, item };
}

const opt = (item: Row, id: string): Row => item.options.find((o: Row) => o.id === id);
const rejects = (fn: () => unknown) => assert.throws(fn, (e: unknown) => e instanceof IrisError && e.message === REJECT);

test('"정할 일" 요청의 "한 번 더 고치기"에 메모 필수 표시가 붙고, 일반 리뷰 상한에는 붙지 않는다', async () => {
  const w = reviewWorld(2);
  try {
    const { item } = await decisionAsk(w, 'd');
    assert.equal(opt(item, 'another_round').note_required, true);
    assert.notEqual(opt(item, 'approve').note_required, true);
    assert.notEqual(opt(item, 'cancel').note_required, true);
    // 일반 리뷰 상한: 두 번 막혀 상한에 닿음.
    const body = fake({
      work: [{ write: { 'g.txt': '1' } }, { write: { 'g.txt': '2' } }, { write: { 'g.txt': '3' } }],
      review: [{ verdict: 'block', blocking: ['결함 A'] }, { verdict: 'block', blocking: ['결함 B'] }, { verdict: 'pass' }],
    });
    const { task } = createTask(w.db, { project: 'demo', title: 'g', body }, 'test');
    await w.engine.drain();
    const limit = listInbox(w.db).find((i) => i.task_id === task.id)!;
    assert.equal(limit.kind, 'review_limit');
    assert.notEqual(limit.title, '검토자가 정할 일을 표시함');
    assert.notEqual(opt(limit, 'another_round').note_required, true);
  } finally {
    w.cleanup();
  }
});

test('새 "정할 일" 요청의 본문 · 선택지 안내가 메모가 필수라고 말한다', async () => {
  const w = reviewWorld();
  try {
    const { item } = await decisionAsk(w, 'd');
    assert.ok(item.body.includes('"한 번 더 고치기"는 정한 것을 메모에 적어야 고를 수 있고, 적은 메모가 결정으로 작업자에게 갑니다.'), item.body);
    assert.equal(opt(item, 'another_round').note, '정한 것(필수). "사용자 결정"으로 작업자에게 가는 지시에 붙습니다.');
  } finally {
    w.cleanup();
  }
});

test('메모 없이(또는 공백뿐) "한 번 더 고치기"를 고르면 거절하고 아무것도 바뀌지 않는다', async () => {
  const w = reviewWorld();
  try {
    const { task, item } = await decisionAsk(w, 'd');
    const before = getTask(w.db, task.id);
    rejects(() => resolveInbox(w.db, item.id, 'another_round', undefined, 'user:web'));
    rejects(() => resolveInbox(w.db, item.id, 'another_round', '   ', 'user:web'));
    // 에이전트는 "정할 일"(사용자 몫)을 사용자 말 없이 처리하지 못한다 — 메모 필수보다 먼저 그 까닭으로 거절된다.
    assert.throws(() => resolveInbox(w.db, item.id, 'another_round', undefined, 'ext-agent:cli'), (e: unknown) => e instanceof IrisError && e.code === 'user_owned');
    const after = getTask(w.db, task.id);
    assert.equal(w.db.get('SELECT status FROM inbox WHERE id = ?', item.id)!.status, 'pending');
    assert.equal(after.status, 'needs_user');
    assert.equal(after.review_round, before.review_round);
  } finally {
    w.cleanup();
  }
});

test('사용자 메모 · 옮긴 사용자 말이 있으면 처리되고 안내가 붙지 않는다; approve · cancel은 메모 없이 처리된다', async () => {
  const w = reviewWorld();
  try {
    const a = await decisionAsk(w, 'a');
    const ra = resolveInbox(w.db, a.item.id, 'another_round', '토큰은 메모리에만', 'user:web');
    assert.match(ra.outcome, /메모를 결정으로 전달/);
    assert.ok(!ra.outcome.includes('검토자는 사용자가 정한 것만'), ra.outcome);
    let t = getTask(w.db, a.task.id);
    assert.equal(t.status, 'queued');
    assert.equal(t.stage, 'work');

    const b = await decisionAsk(w, 'b');
    const rb = resolveInbox(w.db, b.item.id, 'another_round', undefined, 'ext-agent:cli', { relayed_words: '메모리에만 두기로 함' });
    assert.equal(rb.status, 'resolved');
    assert.ok(!rb.outcome.includes('검토자는 사용자가 정한 것만'), rb.outcome);
    t = getTask(w.db, b.task.id);
    assert.equal(t.status, 'queued');

    const c = await decisionAsk(w, 'c');
    assert.equal(resolveInbox(w.db, c.item.id, 'approve', undefined, 'user:web').status, 'resolved');
    const d = await decisionAsk(w, 'e');
    assert.equal(resolveInbox(w.db, d.item.id, 'cancel', undefined, 'user:web').status, 'resolved');
    assert.equal(getTask(w.db, d.task.id).status, 'cancelled');
  } finally {
    w.cleanup();
  }
});

test('에이전트가 사용자 말 없이 메모만으로 고르면 거절된다; 사용자가 설정으로 "정할 일"을 에이전트에게 맡겼으면 처리되고 결과 줄에 안내가 붙는다', async () => {
  const w = reviewWorld();
  try {
    const { task, item } = await decisionAsk(w, 'd');
    assert.throws(() => resolveInbox(w.db, item.id, 'another_round', '메모리에만 두는 쪽으로 봄', 'ext-agent:cli'), (e: unknown) => e instanceof IrisError && e.code === 'user_owned' && /--on-behalf/.test(e.message));
    assert.equal(w.db.get('SELECT status FROM inbox WHERE id = ?', item.id)!.status, 'pending');
    assert.equal(getTask(w.db, task.id).status, 'needs_user');
    updateSettings(w.db, { inbox_owner: { review_decision: 'agent' } }, 'user:cli');
    const r = resolveInbox(w.db, item.id, 'another_round', '메모리에만 두는 쪽으로 봄', 'ext-agent:cli');
    assert.equal(r.outcome, `작업을 작업자에게 되돌림 — 리뷰 회차 0부터 · 에이전트 의견을 작업자에게 전달 · ${AGENT_HINT}`);
    const t = getTask(w.db, task.id);
    assert.equal(t.status, 'queued');
    assert.equal(t.stage, 'work');
  } finally {
    w.cleanup();
  }
});

test('이미 저장된 모양(note_required 없음)의 "정할 일" 요청에도 표시 · 거절이 같게 걸리고, 메모를 주면 처리된다', () => {
  const w = reviewWorld();
  try {
    const { task, item } = storedDecisionAsk(w, 'old');
    assert.doesNotMatch(w.db.get('SELECT options FROM inbox WHERE id = ?', item.id)!.options as string, /note_required/, '저장된 행은 그대로');
    assert.equal(opt(item, 'another_round').note_required, true);
    rejects(() => resolveInbox(w.db, item.id, 'another_round', undefined, 'user:web'));
    assert.equal(getTask(w.db, task.id).status, 'needs_user');
    const r = resolveInbox(w.db, item.id, 'another_round', '메모리에만', 'user:web');
    assert.equal(r.status, 'resolved');
    assert.equal(getTask(w.db, task.id).status, 'queued');
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── CLI ─────────────────────────

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
const AGENT_SHELL = { IRIS_TEST_AGENT_ENV: '1', CLAUDECODE: '1' };

/** test/planned-task.test.ts의 cli()와 같다. */
function cli(w: World, args: string[], env: Record<string, string | undefined> = {}) {
  const e: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1', IRIS_ACTOR: undefined, IRIS_TEST_AGENT_ENV: undefined };
  for (const k of AGENT_ENV_MARKERS) e[k] = undefined;
  Object.assign(e, env);
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  return spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', w.db.home], { encoding: 'utf8', env: e as NodeJS.ProcessEnv });
}
function ok(r: ReturnType<typeof cli>): string {
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test('CLI: 에이전트 셸에서 사용자 말 없이는(메모만이어도) 거절, --on-behalf면 처리되고 안내 없음', async () => {
  const w = reviewWorld();
  try {
    const a = await decisionAsk(w, 'a');
    // "정할 일"은 사용자 몫 — 에이전트 셸에서는 메모가 있든 없든 사용자 말 없이 거절되고, 어떻게 하면 되는지(--on-behalf) 알려 준다.
    for (const extra of [[], ['--note', '메모리에만']]) {
      const bad = cli(w, ['inbox', 'resolve', a.item.id, 'another_round', ...extra], AGENT_SHELL);
      assert.notEqual(bad.status, 0);
      assert.match(bad.stdout + bad.stderr, /사용자가 정할 것이라[\s\S]*--on-behalf/);
      assert.equal(getTask(w.db, a.task.id).status, 'needs_user');
    }
    // 사용자는 메모 없이는 지금처럼 거절된다.
    const bad = cli(w, ['inbox', 'resolve', a.item.id, 'another_round', '--as', 'user'], AGENT_SHELL);
    assert.match(bad.stdout + bad.stderr, /정한 것을 메모\(--note\)에 적어 주세요/);

    const b = await decisionAsk(w, 'b');
    const out2 = ok(cli(w, ['inbox', 'resolve', b.item.id, 'another_round', '--on-behalf', '메모리에만 두기로 함'], AGENT_SHELL));
    assert.ok(!out2.includes('검토자는 사용자가 정한 것만'), out2);
    assert.equal(getTask(w.db, b.task.id).status, 'queued');
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── 처음부터 다시 실행(task retry) ─────────────────────────

test('"정할 일" 요청이 걸린 작업은 메모 없이 처음부터 다시 실행할 수 없고, 메모를 주면 다시 돈다; 일반 리뷰 상한은 지금처럼 메모 없이 된다', async () => {
  const w = reviewWorld(2);
  try {
    const { task, item } = await decisionAsk(w, 'r');
    for (const note of [undefined, '   ']) {
      assert.throws(
        () => retryTask(w.db, task.id, note, 'user:web'),
        (e: unknown) => e instanceof IrisError && e.code === 'bad_choice' && e.message.includes(item.id) && e.message.includes('정한 것 없이 처음부터 다시 실행할 수 없습니다'),
      );
    }
    assert.equal(getTask(w.db, task.id).status, 'needs_user');
    assert.equal(w.db.get('SELECT status FROM inbox WHERE id = ?', item.id)!.status, 'pending', '거절하면 확인 요청도 그대로');

    retryTask(w.db, task.id, '메모리에만 둔다', 'user:web');
    const t = getTask(w.db, task.id);
    assert.equal(t.status, 'queued');
    assert.equal(t.stage, 'work');
    assert.equal(t.feedback, '메모리에만 둔다');
    assert.equal(w.db.get('SELECT resolution FROM inbox WHERE id = ?', item.id)!.resolution, 'retry');

    // 일반 리뷰 상한(정할 일이 아님): 메모 없이 다시 실행된다.
    const body = fake({
      work: [{ write: { 'g.txt': '1' } }, { write: { 'g.txt': '2' } }, { write: { 'g.txt': '3' } }],
      review: [{ verdict: 'block', blocking: ['결함 A'] }, { verdict: 'block', blocking: ['결함 B'] }, { verdict: 'pass' }],
    });
    const { task: g } = createTask(w.db, { project: 'demo', title: 'g', body }, 'test');
    w.db.run("UPDATE tasks SET status = 'cancelled' WHERE id = ?", task.id); // 앞 작업은 더 돌리지 않는다
    await w.engine.drain();
    assert.equal(getTask(w.db, g.id).status, 'needs_user');
    retryTask(w.db, g.id, undefined, 'user:web');
    assert.equal(getTask(w.db, g.id).status, 'queued');
  } finally {
    w.cleanup();
  }
});

test('CLI task retry: "정할 일"이 걸려 있으면 메모 없이는 거절하고, --note를 주면 다시 큐에 넣는다', async () => {
  const w = reviewWorld();
  try {
    const { task } = await decisionAsk(w, 'c');
    const bad = cli(w, ['task', 'retry', task.id]);
    assert.notEqual(bad.status, 0);
    assert.match(bad.stdout + bad.stderr, /정한 것 없이 처음부터 다시 실행할 수 없습니다/);
    assert.equal(getTask(w.db, task.id).status, 'needs_user');
    ok(cli(w, ['task', 'retry', task.id, '--note', '보관소에 쓴다']));
    assert.equal(getTask(w.db, task.id).status, 'queued');
  } finally {
    w.cleanup();
  }
});
