// 확인함 · 목록 · 숫자에서 "내가 정할 것"과 "에이전트가 처리할 수 있는 것"을 갈라 보인다(작업 t_re9yy5pe — 가르기 3/4).
// API 필드(owner · owner_reason), summary의 숫자(inbox_pending · inbox_agent), iris inbox · iris status를 본다.
// 임시 홈에서만 돈다. 어떤 실제 서버에도 접속하지 않는다(서버는 127.0.0.1의 빈 포트).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world } from './helpers.ts';
import { INBOX_OWNERS, REVIEW_DECISION_KIND } from '../src/core/inbox-owner.ts';
import { REVIEW_DECISION_TITLE, addInbox, taskDetail, createTask, listInbox, resolveInbox, summary } from '../src/core/tasks.ts';
import { updateSettings } from '../src/core/settings.ts';
import { createApp } from '../src/server/server.ts';
import type { Db } from '../src/core/db.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function cli(home: string, ...args: string[]) {
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', IRIS_TEST: '1', IRIS_ACTOR: '' } });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

function ask(db: Db, key: string): string {
  const kind = key === REVIEW_DECISION_KIND ? 'review_limit' : key;
  const title = key === REVIEW_DECISION_KIND ? REVIEW_DECISION_TITLE : `시험 요청 ${key}`;
  return addInbox(db, { kind, title, options: [{ id: 'ok', label: '확인', effect: '시험.' }] }, 'test')!;
}

test('API 필드: 대기 요청마다 owner · owner_reason이 붙고 설정을 따른다', () => {
  const w = world();
  try {
    for (const key of Object.keys(INBOX_OWNERS)) ask(w.db, key);
    ask(w.db, 'something_new');
    const rows = listInbox(w.db);
    for (const r of rows) {
      const key = r.kind === 'review_limit' && r.title === REVIEW_DECISION_TITLE ? REVIEW_DECISION_KIND : r.kind;
      const want = INBOX_OWNERS[key];
      assert.equal(r.owner, want ? want.owner : 'user', `${key}의 몫`);
      assert.ok(typeof r.owner_reason === 'string' && r.owner_reason.length > 0, `${key}의 까닭`);
    }
    // 설정으로 바꾸면 대기 요청의 몫이 따라 바뀐다.
    updateSettings(w.db, { inbox_owner: { merge_approval: 'user', plan_decision: 'agent' } }, 'user:cli');
    const after = listInbox(w.db);
    assert.equal(after.find((r) => r.kind === 'merge_approval')!.owner, 'user');
    assert.match(after.find((r) => r.kind === 'merge_approval')!.owner_reason, /설정/);
    assert.equal(after.find((r) => r.kind === 'plan_decision')!.owner, 'agent');
  } finally { w.cleanup(); }
});

test('API 필드: 작업 화면의 요청과 처리된 요청에도 owner가 붙는다', () => {
  const w = world();
  try {
    const { task } = createTask(w.db, { project: 'demo', title: '예정 작업', planned: true, needs_decision: 'A안 vs B안?' }, 'user:test');
    const d = taskDetail(w.db, task.id);
    assert.equal(d.inbox[0].owner, 'user');
    const id = ask(w.db, 'merge_blocked');
    const r = resolveInbox(w.db, id, 'ok', undefined, 'user:cli');
    assert.equal(r.owner, 'agent');
  } finally { w.cleanup(); }
});

test('summary: 확인함 숫자는 사용자 몫만, 에이전트 몫은 inbox_agent로 따로 — 설정을 따른다', () => {
  const w = world();
  try {
    ask(w.db, 'plan_decision');
    ask(w.db, 'tool_approval');
    ask(w.db, 'merge_approval');
    ask(w.db, 'baseline_broken');
    ask(w.db, 'review_limit');
    let s = summary(w.db);
    assert.equal(s.inbox_pending, 2);
    assert.equal(s.inbox_agent, 3);
    updateSettings(w.db, { inbox_owner: { merge_approval: 'user' } }, 'user:cli');
    s = summary(w.db);
    assert.equal(s.inbox_pending, 3);
    assert.equal(s.inbox_agent, 2);
    // 검토자가 세운 "정할 일"은 review_limit이어도 사용자 몫.
    ask(w.db, REVIEW_DECISION_KIND);
    s = summary(w.db);
    assert.equal(s.inbox_pending, 4);
    assert.equal(s.inbox_agent, 2);
  } finally { w.cleanup(); }
});

test('서버: /api/inbox에 owner가, /api/state의 summary에 inbox_agent가 있다', async () => {
  const w = world();
  const app = createApp(w.db, { webDir: '/nonexistent' });
  try {
    ask(w.db, 'plan_decision');
    ask(w.db, 'merge_blocked');
    const { port } = await app.listen();
    const list = await (await fetch(`http://127.0.0.1:${port}/api/inbox`)).json();
    assert.deepEqual(list.map((i: any) => i.owner).sort(), ['agent', 'user']);
    const st = await (await fetch(`http://127.0.0.1:${port}/api/state`)).json();
    assert.equal(st.summary.inbox_pending, 1);
    assert.equal(st.summary.inbox_agent, 1);
  } finally { await app.close(); w.cleanup(); }
});

test('iris inbox: "내가 정할 것"이 위, "에이전트가 처리할 수 있는 것"이 아래, 까닭이 보인다', () => {
  const w = world();
  try {
    const agentId = ask(w.db, 'merge_blocked');
    const userId = ask(w.db, 'plan_decision');
    const home = w.db.home;
    const r = cli(home, 'inbox');
    assert.equal(r.code, 0, r.out);
    const mine = r.out.indexOf('내가 정할 것');
    const theirs = r.out.indexOf('에이전트가 처리할 수 있는 것');
    assert.ok(mine >= 0 && theirs > mine, r.out);
    assert.ok(r.out.indexOf(userId) > mine && r.out.indexOf(userId) < theirs, r.out);
    assert.ok(r.out.indexOf(agentId) > theirs, r.out);
    assert.ok(r.out.includes('예정 작업에 사용자가 정할 것'), r.out);
    // 에이전트 몫이 없으면 그 묶음을 찍지 않는다.
    resolveInbox(w.db, agentId, 'ok', undefined, 'user:cli');
    const r2 = cli(home, 'inbox');
    assert.ok(!r2.out.includes('에이전트가 처리할 수 있는 것'), r2.out);
    // 기계 출력에는 필드만 더한다.
    const j = JSON.parse(cli(home, 'inbox', '--json').out);
    assert.equal(j[0].owner, 'user');
    assert.ok(j[0].owner_reason);
  } finally { w.cleanup(); }
});

test('iris status: 확인함 숫자는 사용자 몫, 에이전트 몫은 따로 적는다', () => {
  const w = world();
  try {
    ask(w.db, 'plan_decision');
    ask(w.db, 'merge_blocked');
    ask(w.db, 'baseline_broken');
    const r = cli(w.db.home, 'status');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /확인함: 1건 대기/);
    assert.match(r.out, /에이전트가 처리할 수 있는 것 2건/);
  } finally { w.cleanup(); }
});

test('알림(NOTICE_KINDS)은 사용자 몫 숫자 · "내가 정할 것"에 들지 않고 따로 센다', () => {
  const w = world();
  try {
    ask(w.db, 'plan_decision');
    ask(w.db, 'merge_blocked');
    const n1 = ask(w.db, 'morning_brief');
    ask(w.db, 'calendar_conflict');
    const s = summary(w.db);
    assert.equal(s.inbox_pending, 1);
    assert.equal(s.inbox_agent, 1);
    assert.equal(s.inbox_notice, 2);
    const r = cli(w.db.home, 'inbox');
    assert.equal(r.code, 0, r.out);
    const mine = r.out.indexOf('내가 정할 것');
    const theirs = r.out.indexOf('에이전트가 처리할 수 있는 것');
    const notes = r.out.indexOf('알림 (2)');
    assert.ok(mine >= 0 && theirs > mine && notes > mine, r.out);
    assert.match(r.out, /내가 정할 것 \(1\)/);
    // 알림은 "내가 정할 것" 묶음 안에 찍히지 않는다.
    const nIdx = r.out.indexOf(n1);
    assert.ok(nIdx > notes, r.out);
    const st = cli(w.db.home, 'status');
    assert.match(st.out, /확인함: 1건 대기/);
    assert.match(st.out, /알림 2건/);
  } finally { w.cleanup(); }
});
