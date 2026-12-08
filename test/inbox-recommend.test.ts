// 내 차례 항목 간결하게 3/3(작업 t_yztwbg3r): 선택지가 정해진 확인함 항목에 에이전트가 추천 하나와 까닭을 붙인다.
// 추천은 표시일 뿐이다 — 붙여도 항목은 대기 그대로이고, 감독 자동 적용의 조건도 바뀌지 않는다.
// 화면 자료는 recommends 한 자리: 에이전트 추천 · 감독 의견 · 결정 요청의 추천을 모아 누가 붙였는지(by)와 함께 낸다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, type World } from './helpers.ts';
import { AGENT_ENV_MARKERS, AGENT_NOTE_ACTOR } from '../src/core/decisions.ts';
import { askUser, createTask, getTask, listInbox, recommendInbox } from '../src/core/tasks.ts';
import { applySupervisorAdvice, needsSupervision, saveAdvice } from '../src/core/supervise.ts';
import { createApp } from '../src/server/server.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');

const OPTIONS = [
  { id: 'approve', label: '이대로 반영', effect: '남은 결함을 두고 반영합니다.' },
  { id: 'another_round', label: '한 번 더 고치기', effect: '작업자가 한 번 더 고칩니다.' },
  { id: 'cancel', label: '작업 취소', effect: '작업을 취소합니다.' },
];

function limitItem(w: World, title = '상한 작업') {
  const { task } = createTask(w.db, { project: 'demo', title, body: 'x' }, 'test');
  w.db.run("UPDATE tasks SET status = 'running', stage = 'review' WHERE id = ?", task.id);
  askUser(w.db, getTask(w.db, task.id), { kind: 'review_limit', title: '리뷰 상한', body: '', reason: '상한', options: OPTIONS });
  const item = listInbox(w.db).find((x) => x.task_id === task.id)!;
  return { task, item };
}
const view = (w: World, id: string) => listInbox(w.db, { status: 'all' }).find((x) => x.id === id)!;

test('에이전트가 리뷰 상한 항목에 추천을 붙이면 화면 자료에 선택지 · 까닭 · 붙인 쪽(에이전트)이 나오고 항목은 대기 그대로', () => {
  const w = world();
  try {
    const { task, item } = limitItem(w);
    recommendInbox(w.db, item.id, 'another_round', '남은 결함 하나가 작고 고치는 길이 분명하다', AGENT_NOTE_ACTOR);
    const v = view(w, item.id);
    assert.equal(v.status, 'pending');
    assert.equal(getTask(w.db, task.id).status, 'needs_user');
    assert.deepEqual(v.recommends.map((r: any) => ({ by: r.by, choice: r.choice, label: r.label, why: r.why, pick: r.pick })), [
      { by: 'agent', choice: 'another_round', label: '한 번 더 고치기', why: '남은 결함 하나가 작고 고치는 길이 분명하다', pick: null },
    ]);
    // 저장 자리(payload.recommend)는 화면 자료에서 되풀이하지 않는다.
    assert.equal(v.payload?.recommend, undefined);
    // 다시 붙이면 바뀐다(하나만).
    recommendInbox(w.db, item.id, 'approve', '남은 것은 문서 표현뿐', AGENT_NOTE_ACTOR);
    assert.deepEqual(view(w, item.id).recommends.map((r: any) => r.choice), ['approve']);
  } finally {
    w.cleanup();
  }
});

test('감독 의견만 있으면 붙인 쪽이 감독으로 나온다', () => {
  const w = world();
  try {
    const { item } = limitItem(w);
    saveAdvice(w.db, item.id, { status: 'ok', class: 'decide', recommend: 'approve', recommend_label: '이대로 반영', why: '남은 것은 취향 문제', profile: 'overseer', at: 1 });
    const v = view(w, item.id);
    assert.deepEqual(v.recommends.map((r: any) => ({ by: r.by, choice: r.choice, why: r.why })), [{ by: 'advice', choice: 'approve', why: '남은 것은 취향 문제' }]);
    // 에이전트 추천을 더하면 둘 다 — 에이전트가 앞.
    recommendInbox(w.db, item.id, 'another_round', '결함이 막는 것', AGENT_NOTE_ACTOR);
    assert.deepEqual(view(w, item.id).recommends.map((r: any) => r.by), ['agent', 'advice']);
  } finally {
    w.cleanup();
  }
});

test('결정 요청에 1단계로 붙인 추천도 같은 자리에 에이전트로 나온다', () => {
  const w = world();
  try {
    const { task } = createTask(w.db, { project: 'demo', title: '예정', planned: true, needs_decision: '어느 안?', decision: { picks: [{ label: 'A안', effect: 'A로 간다' }, { label: 'B안', effect: 'B로 간다' }], recommend: 2, recommend_why: 'B가 작다' } } as any, AGENT_NOTE_ACTOR);
    const v = listInbox(w.db).find((x) => x.task_id === task.id)!;
    assert.deepEqual(v.recommends.map((r: any) => ({ by: r.by, choice: r.choice, pick: r.pick, label: r.label, why: r.why })), [{ by: 'agent', choice: 'answer', pick: 2, label: 'B안', why: 'B가 작다' }]);
  } finally {
    w.cleanup();
  }
});

test('없는 선택지 id · 빈 까닭 · 처리된 항목은 거절한다', () => {
  const w = world();
  try {
    const { item } = limitItem(w);
    assert.throws(() => recommendInbox(w.db, item.id, 'nope', '까닭', AGENT_NOTE_ACTOR), /선택지/);
    assert.throws(() => recommendInbox(w.db, item.id, 'approve', '  ', AGENT_NOTE_ACTOR), /까닭/);
    assert.throws(() => recommendInbox(w.db, 'ibx_none', 'approve', '까닭', AGENT_NOTE_ACTOR), /찾을 수 없/);
    w.db.run("UPDATE inbox SET status = 'resolved' WHERE id = ?", item.id);
    assert.throws(() => recommendInbox(w.db, item.id, 'approve', '까닭', AGENT_NOTE_ACTOR), /처리된/);
  } finally {
    w.cleanup();
  }
});

test('추천이 붙어도 저절로 처리되지 않고, 감독 의견을 기다리는 목록 · 자동 적용도 그대로다', () => {
  const w = world();
  try {
    const { task, item } = limitItem(w);
    w.db.run("UPDATE projects SET supervisor_profile_id = ?, supervisor_auto = 'fix' WHERE id = ?", w.worker.id, w.project.id);
    recommendInbox(w.db, item.id, 'another_round', '고칠 일', AGENT_NOTE_ACTOR);
    // 감독 의견 자리(advice)는 비어 있다 — 감독은 여전히 의견을 내러 온다.
    assert.equal(view(w, item.id).advice, null);
    assert.ok(needsSupervision(w.db).some((x) => x.id === item.id));
    assert.equal(applySupervisorAdvice(w.db, item.id), null);
    assert.equal(view(w, item.id).status, 'pending');
    assert.equal(getTask(w.db, task.id).status, 'needs_user');
  } finally {
    w.cleanup();
  }
});

test('사용자 몫 항목에도 붙일 수 있다(닫는 규칙은 그대로)', () => {
  const w = world();
  try {
    const { task } = createTask(w.db, { project: 'demo', title: '예정2', planned: true, needs_decision: '할까?' } as any, AGENT_NOTE_ACTOR);
    const item = listInbox(w.db).find((x) => x.task_id === task.id)!;
    assert.equal(item.owner, 'user');
    recommendInbox(w.db, item.id, 'cancel', '이미 다른 작업이 했다', AGENT_NOTE_ACTOR);
    const v = view(w, item.id);
    assert.equal(v.status, 'pending');
    assert.deepEqual(v.recommends.map((r: any) => [r.by, r.choice]), [['agent', 'cancel']]);
  } finally {
    w.cleanup();
  }
});

function cli(w: World, args: string[]) {
  const e: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1', IRIS_ACTOR: undefined, IRIS_TEST_AGENT_ENV: undefined };
  for (const k of AGENT_ENV_MARKERS) e[k] = undefined;
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  return spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', w.db.home], { encoding: 'utf8', env: e as NodeJS.ProcessEnv });
}

test('CLI: iris inbox recommend → inbox show에 추천 · 누가 · 까닭, --clear로 지움', () => {
  const w = world();
  try {
    const { item } = limitItem(w);
    const r = cli(w, ['inbox', 'recommend', item.id, 'another_round', '--why', '고치는 길이 분명하다', '--as', 'agent']);
    assert.equal(r.status, 0, r.stderr);
    const shown = cli(w, ['inbox', 'show', item.id]).stdout;
    assert.match(shown, /추천 · 에이전트: 한 번 더 고치기 \(another_round\) — 고치는 길이 분명하다/);
    assert.equal(view(w, item.id).status, 'pending');
    const bad = cli(w, ['inbox', 'recommend', item.id, 'nope', '--why', 'x', '--as', 'agent']);
    assert.notEqual(bad.status, 0);
    const cleared = cli(w, ['inbox', 'recommend', item.id, '--clear', '--as', 'agent']);
    assert.equal(cleared.status, 0, cleared.stderr);
    assert.deepEqual(view(w, item.id).recommends, []);
  } finally {
    w.cleanup();
  }
});

test('API: POST /api/inbox/:id/recommend', async () => {
  const w = world();
  try {
    const { item } = limitItem(w);
    const app = createApp(w.db, { port: 0, webDir: '/nonexistent' });
    const { port } = await app.listen();
    try {
      const post = (body: unknown) => fetch(`http://127.0.0.1:${port}/api/inbox/${item.id}/recommend`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const res = await post({ choice: 'approve', why: '남은 것은 표현뿐' });
      const j = await res.json();
      assert.equal(res.status, 200, JSON.stringify(j));
      assert.equal(j.status, 'pending');
      assert.equal(j.recommends[0].choice, 'approve');
      assert.equal((await post({ choice: 'nope', why: 'x' })).status, 400);
    } finally {
      await app.close();
    }
  } finally {
    w.cleanup();
  }
});

test('API: Origin 없이(에이전트 셸의 curl 등) 붙인 추천은 에이전트, 같은 출처 Origin을 붙여 부르면 붙인 쪽을 가릴 수 없어 불명 — 사용자로 나오지 않는다', async () => {
  const w = world();
  try {
    const { item } = limitItem(w);
    const app = createApp(w.db, { port: 0, webDir: '/nonexistent' });
    const { port } = await app.listen();
    try {
      const post = (body: unknown, headers: Record<string, string> = {}) => fetch(`http://127.0.0.1:${port}/api/inbox/${item.id}/recommend`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
      const a = await (await post({ choice: 'approve', why: '남은 것은 표현뿐' })).json();
      assert.deepEqual(a.recommends.map((r: any) => r.by), ['agent']);
      const u = await post({ choice: 'another_round', why: '한 번 더' }, { origin: `http://127.0.0.1:${port}` });
      const uj = await u.json();
      assert.equal(u.status, 200, JSON.stringify(uj));
      // 웹 화면에는 추천을 붙이는 단추가 없고 Origin은 누구나 붙일 수 있다 — 에이전트가 붙여도 사용자 추천으로 보이면 안 된다.
      assert.deepEqual(uj.recommends.map((r: any) => r.by), ['unknown']);
      assert.ok(!uj.recommends.some((r: any) => String(r.actor).startsWith('user:')), JSON.stringify(uj.recommends));
    } finally {
      await app.close();
    }
  } finally {
    w.cleanup();
  }
});

const DECISION = { picks: [{ label: 'A안', effect: 'A로 간다' }, { label: 'B안', effect: 'B로 간다' }], recommend: 1, recommend_why: 'A가 쉽다' };

test('결정 요청의 추천은 실제로 올린 쪽으로 나온다 — 사용자가 올리면 사용자, 누가 올렸는지 모르는 예전 요청은 불명', () => {
  const w = world();
  try {
    const { task } = createTask(w.db, { project: 'demo', title: '사용자 예정', planned: true, needs_decision: '어느 안?', decision: DECISION } as any, 'user:cli');
    const v = listInbox(w.db).find((x) => x.task_id === task.id)!;
    assert.deepEqual(v.recommends.map((r: any) => [r.by, r.pick]), [['user', 1]]);
    assert.match(cli(w, ['inbox', 'show', v.id]).stdout, /추천 · 사용자: 1\) A안 — A가 쉽다/);
    assert.doesNotMatch(cli(w, ['inbox', 'show', v.id]).stdout, /추천 · 에이전트/);
    // 붙인 쪽을 남기기 전의 요청(payload.decision에 recommend_actor 없음)은 불명.
    const { task: t2 } = createTask(w.db, { project: 'demo', title: '예전 예정', planned: true, needs_decision: '어느 쪽?', decision: DECISION } as any, AGENT_NOTE_ACTOR);
    const old = listInbox(w.db).find((x) => x.task_id === t2.id)!;
    w.db.run('UPDATE inbox SET payload = ? WHERE id = ?', JSON.stringify({ decision: DECISION }), old.id);
    const ov = view(w, old.id);
    assert.deepEqual(ov.recommends.map((r: any) => r.by), ['unknown']);
    assert.match(cli(w, ['inbox', 'show', old.id]).stdout, /추천 · 불명: 1\) A안/);
  } finally {
    w.cleanup();
  }
});
