// 돌고 있지 않은 작업의 작업자 · 모델 바꾸기(작업 t_pcrt3491을 나눈 1/4 — 코어). 임시 홈에서만 돈다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, fake, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile, updateProject } from '../src/core/config.ts';
import { createTask, transition, getTask, resolveInbox, askUser } from '../src/core/tasks.ts';
import { listModels } from '../src/core/models.ts';
import { pauseTask, resumeTask, reassignTask, takeRunHints, taskPauseInfo, taskStartBlock } from '../src/core/task-pause.ts';

const task = (w: World, title: string, extra: Row = {}) => createTask(w.db, { project: 'demo', title, body: fake({ work: [{ write: { [`${title}.txt`]: '1' } }] }), ...extra }, 'test').task;
const reassigned = (w: World, id: string) => w.db.all("SELECT * FROM events WHERE task_id = ? AND type = 'task.reassigned' ORDER BY id", id);

function other(w: World, name = 'other'): Row {
  const { account } = addAccount(w.db, { name: `acc-${name}`, runner: 'fake' }, 'test');
  return addProfile(w.db, { name, runner: 'fake', account: account.id, model: 'm-prof' }, 'test');
}

test('돌고 있지 않은 상태(예정 · 대기열 · 계정 대기 · 확인 필요 · 세운 것)에서 작업자 · 모델을 바꾸고 전 · 뒤가 사건에 남는다', () => {
  const w = world();
  try {
    const p2 = other(w);
    const planned = createTask(w.db, { project: 'demo', title: '예정', planned: true }, 'test').task;
    const queued = task(w, 'q', { model: 'm-old' });
    const waiting = task(w, 'w');
    transition(w.db, waiting.id, { status: 'waiting', reason: '한도', actor: 'test' });
    const nu = task(w, 'n');
    transition(w.db, nu.id, { status: 'needs_user', reason: '확인', actor: 'test' });
    const paused = task(w, 'p');
    transition(w.db, paused.id, { status: 'running', reason: '시험', actor: 'test' });
    pauseTask(w.db, paused.id, { actor: 'user:cli' });
    for (const t of [planned, queued, waiting, nu, paused]) {
      const before = getTask(w.db, t.id);
      const r = reassignTask(w.db, t.id, { profile: 'other', actor: 'user:cli' });
      assert.equal(r.changed, true);
      assert.equal(r.task.profile_id, p2.id);
      assert.equal(r.task.model, null, '프로필만 바꾸면 그 프로필의 모델로');
      assert.equal(r.task.status, before.status, '상태는 그대로');
      assert.equal(r.task.pause_seq, before.pause_seq + 1, '작업자 바꾸기도 세움 횟수를 늘린다');
      const ev = reassigned(w, t.id);
      assert.equal(ev.length, 1);
      const d = JSON.parse(ev[0].data);
      assert.deepEqual(d.from, { profile_id: w.worker.id, model: before.model ?? null });
      assert.deepEqual(d.to, { profile_id: p2.id, model: null });
      assert.match(ev[0].message, /worker.*→ other/);
      assert.doesNotMatch(ev[0].message, /확인 요청에서/);
      assert.equal(takeRunHints(w.db, t.id).fresh_session, true, '작업자가 바뀌면 앞 대화를 잇지 않는다');
    }
    // 모델을 고르지 않는 실행기(fake)에는 모델을 줄 수 없다 — 모델 지우기(none)만 된다.
    const seq0 = getTask(w.db, queued.id).pause_seq;
    assert.throws(() => reassignTask(w.db, queued.id, { model: 'm-new', actor: 'ext-agent:cli' }), /fake 실행기는 모델을 고르지 않습니다/);
    assert.equal(getTask(w.db, queued.id).pause_seq, seq0);
    assert.equal(reassignTask(w.db, queued.id, { model: 'none', actor: 'user:cli' }).task.model, null);
    // 바뀐 것이 없으면 사건 · 세움 횟수 그대로.
    const seq = getTask(w.db, queued.id).pause_seq;
    const same = reassignTask(w.db, queued.id, { profile: 'other', actor: 'user:cli' });
    assert.equal(same.changed, false);
    assert.equal(same.task.pause_seq, seq);
  } finally {
    w.cleanup();
  }
});

test('도는 작업 · 끝난 작업 · 없는 프로필 · 독립 규칙 위반 · 잘못된 모델 이름은 거절한다', () => {
  const w = world();
  try {
    other(w);
    const rv = other(w, 'rev');
    updateProject(w.db, 'demo', { reviewer_profile: rv.id }, 'test');
    const t = task(w, 'a');
    transition(w.db, t.id, { status: 'running', reason: '시험', actor: 'test' });
    assert.throws(() => reassignTask(w.db, t.id, { profile: 'other', actor: 'user:cli' }), new RegExp(`먼저 세우세요: iris task pause ${t.id}`));
    const d = task(w, 'd');
    transition(w.db, d.id, { status: 'done', reason: '끝', actor: 'test' });
    assert.throws(() => reassignTask(w.db, d.id, { profile: 'other', actor: 'user:cli' }), /끝난 작업/);
    const q = task(w, 'q');
    assert.throws(() => reassignTask(w.db, q.id, { profile: 'nobody', actor: 'user:cli' }), /프로필/);
    assert.throws(() => reassignTask(w.db, q.id, { profile: 'rev', actor: 'user:cli' }), /리뷰어라서 작업자가 될 수 없습니다/);
    assert.throws(() => reassignTask(w.db, q.id, { model: '-rf', actor: 'user:cli' }), /모델 이름/);
    assert.throws(() => reassignTask(w.db, q.id, { actor: 'user:cli' }), /바꿀 것/);
    assert.equal(reassigned(w, q.id).length, 0);
    assert.equal(getTask(w.db, q.id).profile_id, w.worker.id);
  } finally {
    w.cleanup();
  }
});

test('세움 → 작업자 바꾸기 → 이어 감: 한도가 찬 계정의 작업을 다른 계정으로 옮긴다(시도 횟수 그대로, 새 대화 + 사정 글)', () => {
  const w = world();
  try {
    const p2 = other(w);
    const t = task(w, 'a');
    transition(w.db, t.id, { status: 'running', reason: '시험', actor: 'test' });
    w.db.run('UPDATE tasks SET attempt = 1 WHERE id = ?', t.id);
    // 한도에 걸려 계정 대기로 선 작업을 세운다 — 아니면 실행 중에 세운다. 여기서는 실행 중(엔진이 아직 끊기 전)에 세운다.
    pauseTask(w.db, t.id, { actor: 'ext-agent:cli', reason: '계정 한도 — 다른 계정으로' });
    // 세운 직후(엔진이 아직 앞 실행을 끊기 전)라도 작업자 바꾸기 · 이어 가기를 받는다.
    reassignTask(w.db, t.id, { profile: 'other', actor: 'ext-agent:cli' });
    assert.equal(taskStartBlock(w.db, t.id)?.kind, 'task_paused');
    const r = resumeTask(w.db, t.id, { actor: 'ext-agent:cli' });
    assert.equal(r.status, 'queued');
    assert.equal(r.profile_id, p2.id);
    assert.equal(r.attempt, 1);
    assert.equal(r.pause_seq, 2);
    assert.equal(taskPauseInfo(r), null);
    assert.equal(taskStartBlock(w.db, t.id), null);
    assert.deepEqual(takeRunHints(w.db, t.id), { resume_note: '세웠다 이어 감 — 작업 폴더에 남은 것부터 확인', fresh_session: true });
  } finally {
    w.cleanup();
  }
});

test('확인함의 작업자 바꾸기(another_round)는 사건 글 끝이 그대로 "— 확인 요청에서"다', () => {
  const w = world();
  try {
    other(w);
    const t = task(w, 'a');
    transition(w.db, t.id, { status: 'running', reason: '시험', actor: 'test' });
    askUser(w.db, getTask(w.db, t.id), { kind: 'review_limit', title: '리뷰 한도', body: 'x', reason: '리뷰 한도', options: [{ id: 'another_round', label: '한 번 더', effect: '다시' }, { id: 'approve', label: '승인', effect: '반영' }] });
    const ibx = w.db.get("SELECT id FROM inbox WHERE task_id = ? AND status = 'pending'", t.id)!.id;
    resolveInbox(w.db, ibx, 'another_round', undefined, 'user:cli', { profile: 'other' });
    const ev = reassigned(w, t.id);
    assert.equal(ev.length, 1);
    assert.match(ev[0].message, /— 확인 요청에서$/);
    assert.equal(JSON.parse(ev[0].data).inbox_id, ibx);
  } finally {
    w.cleanup();
  }
});

test('모델은 그 실행기에서 쓸 수 있는 것만 받는다 — 다른 실행기의 모델 · 아는 목록에 없는 이름 · 프로필에 적힌 이력뿐인 이름은 거절', async () => {
  const w = world();
  try {
    const ca = addAccount(w.db, { name: 'acc-cl', runner: 'claude' }, 'test').account;
    addProfile(w.db, { name: 'cl', runner: 'claude', account: ca.id }, 'test');
    const aa = addAccount(w.db, { name: 'acc-agy', runner: 'agy' }, 'test').account;
    addProfile(w.db, { name: 'ag', runner: 'agy', account: aa.id }, 'test');
    const q = task(w, 'q');
    // Claude Code에 Codex 모델 — 거절, 아무것도 바뀌지 않는다.
    assert.throws(() => reassignTask(w.db, q.id, { profile: 'cl', model: 'gpt-6.1-sol', actor: 'user:cli' }), /쓸 수 있는 목록에 없습니다.*iris model list --runner claude/);
    assert.equal(getTask(w.db, q.id).profile_id, w.worker.id);
    assert.equal(reassigned(w, q.id).length, 0);
    // Claude Code 목록의 이름은 받는다.
    assert.equal(reassignTask(w.db, q.id, { profile: 'cl', model: 'opus', actor: 'user:cli' }).task.model, 'opus');
    // 모델만 바꾸기(같은 프로필).
    const r2 = reassignTask(w.db, q.id, { model: 'sonnet', actor: 'ext-agent:cli' });
    assert.equal(r2.task.model, 'sonnet');
    // Claude Code: 프로필에 적어 둔 이름이라도 목록에 없으면 거절 — 이력만으로 쓸 수 있다고 보지 않는다.
    addProfile(w.db, { name: 'cl2', runner: 'claude', account: ca.id, model: 'claude-made-up-9' }, 'test');
    assert.throws(() => reassignTask(w.db, q.id, { profile: 'cl', model: 'claude-made-up-9', actor: 'user:cli' }), /쓸 수 있는 목록에 없습니다/);
    // agy: 조회해 둔 목록이 없으면 거절, 같은 실행기의 프로필에 적힌 모델이어도 거절.
    assert.throws(() => reassignTask(w.db, q.id, { profile: 'ag', model: 'agy-x', actor: 'user:cli' }), /쓸 수 있는 목록에 없습니다.*--refresh/);
    addProfile(w.db, { name: 'ag2', runner: 'agy', account: aa.id, model: 'agy-x' }, 'test');
    assert.throws(() => reassignTask(w.db, q.id, { profile: 'ag', model: 'agy-x', actor: 'user:cli' }), /쓸 수 있는 목록에 없습니다/);
    assert.equal(getTask(w.db, q.id).model, 'sonnet', '거절되면 아무것도 바뀌지 않는다');
    // 실행기에서 조회해 둔 목록(iris model list)에 있는 이름은 받는다. 계정 없이 조회해 둔 목록도 본다(agy 목록은 계정에 따라 달라지지 않는다).
    await listModels(w.db, { runner: 'agy' }, { agyModels: async () => 'Fetching available models...\nagy-live\tAgy Live\n' });
    assert.equal(reassignTask(w.db, q.id, { profile: 'ag', model: 'agy-live', actor: 'user:cli' }).task.model, 'agy-live');
    assert.throws(() => reassignTask(w.db, q.id, { model: 'agy-x', actor: 'user:cli' }), /쓸 수 있는 목록에 없습니다/);
    // 모델 지우기(none)는 실행기와 관계없이 된다.
    assert.equal(reassignTask(w.db, q.id, { model: 'none', actor: 'user:cli' }).task.model, null);
  } finally {
    w.cleanup();
  }
});
