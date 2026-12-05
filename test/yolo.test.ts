// yolo 모드 코어(작업 t_h55yz5zt — yolo 1/4): 켜기 · 끄기 · 시간 지나면 꺼짐, 켜진 동안 작업에 묶인 사용자 몫 요청의 거절을 푼다,
// 처리 기록에 yolo 표시. 시계는 now 인자로 넣는다(기다리지 않는다). 임시 홈에서만 돈다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import { INBOX_OWNERS, REVIEW_DECISION_KIND, YOLO_EXEMPT } from '../src/core/inbox-owner.ts';
import { REVIEW_DECISION_TITLE, addInbox, askUser, cancelTask, createTask, getTask, listInbox, resolveInbox, retryTask } from '../src/core/tasks.ts';
import { getSettings, updateSettings } from '../src/core/settings.ts';
import { isYoloOn, setYolo, yoloState, yoloUnlocks } from '../src/core/yolo.ts';
import { AGENT_NOTE_HEAD, DECISION_HEAD, agentNoteDecisions, inboxResolver, userDecisions } from '../src/core/decisions.ts';
import type { Db, Row } from '../src/core/db.ts';
import { join } from 'node:path';
import { createApp } from '../src/server/server.ts';

const AGENT = 'ext-agent:cli';
const NON_USERS = ['ext-agent:cli', 'supervisor:boss', 'agent:helper'];
const isRefusal = (e: any) => e?.code === 'user_owned';
const isForbidden = (e: any) => e?.code === 'forbidden' && e?.status === 403;
const OPTS = [{ id: 'another_round', label: '한 번 더', effect: '설명.' }, { id: 'approve', label: '승인', effect: '설명.' }, { id: 'ok', label: '확인', effect: '설명.' }, { id: 'retry', label: '다시', effect: '설명.' }];

/** 확인 대기 작업과 그 요청 하나(작업에 묶임). key가 review_decision이면 "정할 일". */
function waiting(w: ReturnType<typeof world>, key: string): { task: Row; inboxId: string } {
  const kind = key === REVIEW_DECISION_KIND ? 'review_limit' : key;
  const title = key === REVIEW_DECISION_KIND ? REVIEW_DECISION_TITLE : `시험 요청 ${key}`;
  const { task } = createTask(w.db, { project: 'demo', title: `t-${key}-${Math.random()}`, body: '본문' }, 'test');
  askUser(w.db, getTask(w.db, task.id), { kind, title, body: '', reason: '시험', options: OPTS });
  const inboxId = w.db.get("SELECT id FROM inbox WHERE task_id = ? AND status = 'pending'", task.id)!.id;
  return { task, inboxId };
}

/** 예정 작업에 묶인 "결정 필요"(plan_decision). */
function planned(w: ReturnType<typeof world>): { task: Row; inboxId: string } {
  const { task } = createTask(w.db, { project: 'demo', title: `p-${Math.random()}`, planned: true, needs_decision: '무엇으로 할까?' }, 'user:cli');
  const inboxId = w.db.get("SELECT id FROM inbox WHERE task_id = ? AND kind = 'plan_decision' AND status = 'pending'", task.id)!.id;
  return { task, inboxId };
}

/** 작업에 묶인 요청을 종류 그대로 하나 만든다(선택지 효과는 보지 않는다 — 거절 여부만). */
function boundAsk(w: ReturnType<typeof world>, key: string): string {
  const kind = key === REVIEW_DECISION_KIND ? 'review_limit' : key;
  const title = key === REVIEW_DECISION_KIND ? REVIEW_DECISION_TITLE : `시험 요청 ${key}`;
  const { task } = createTask(w.db, { project: 'demo', title: `b-${key}-${Math.random()}`, body: '본문' }, 'test');
  return addInbox(w.db, { kind, task_id: task.id, project_id: task.project_id, title, options: OPTS }, 'test')!;
}

function notRefused(fn: () => unknown, what: string): void {
  try { fn(); } catch (e) { assert.ok(!isRefusal(e), `${what}: 거절되면 안 됨 — ${(e as Error).message}`); }
}

const status = (db: Db, id: string) => db.get('SELECT status FROM inbox WHERE id = ?', id)!.status;

test('기본은 꺼짐: 설정 yolo는 null, 상태는 꺼짐', () => {
  const w = world();
  try {
    assert.equal(getSettings(w.db).yolo, null);
    assert.deepEqual(yoloState(w.db), { on: false, since: null, until: null });
    assert.equal(isYoloOn(w.db), false);
  } finally { w.cleanup(); }
});

test('켜기 · 끄기는 사용자만: 에이전트 · 감독 · Iris 안의 에이전트 이름표로는 setYolo · updateSettings({ yolo }) 모두 거절', () => {
  const w = world();
  try {
    for (const actor of [...NON_USERS, 'operator:cli', 'engine']) {
      assert.throws(() => setYolo(w.db, { on: true, actor }), isForbidden, `setYolo on · ${actor}`);
      assert.throws(() => setYolo(w.db, { on: false, actor }), isForbidden, `setYolo off · ${actor}`);
      assert.throws(() => updateSettings(w.db, { yolo: { since: new Date().toISOString(), until: null } }, actor), isForbidden, `updateSettings · ${actor}`);
      assert.equal(isYoloOn(w.db), false, actor);
    }
    const s = setYolo(w.db, { on: true, actor: 'user:cli' });
    assert.equal(s.on, true);
    assert.equal(s.until, null);
    // 켜진 것을 에이전트가 끄지도 못한다.
    assert.throws(() => setYolo(w.db, { on: false, actor: AGENT }), isForbidden);
    assert.throws(() => updateSettings(w.db, { yolo: null }, AGENT), isForbidden);
    assert.equal(isYoloOn(w.db), true);
    setYolo(w.db, { on: false, actor: 'user:web' });
    assert.equal(isYoloOn(w.db), false);
    assert.equal(getSettings(w.db).yolo, null);
  } finally { w.cleanup(); }
});

test('min은 양의 정수만, 시간이 지나면 꺼짐으로 읽힌다(시계를 넣어)', () => {
  const w = world();
  try {
    for (const bad of [0, -1, 1.5, Number.NaN, '3' as any]) assert.throws(() => setYolo(w.db, { on: true, min: bad, actor: 'user:cli' }), (e: any) => e?.code === 'bad_value', String(bad));
    assert.throws(() => updateSettings(w.db, { yolo: { since: 'x', until: null } as any }, 'user:cli'), (e: any) => e?.code === 'bad_value');
    const t0 = Date.parse('2026-12-05T00:00:00.000Z');
    const s = setYolo(w.db, { on: true, min: 30, actor: 'user:cli', now: t0 });
    assert.deepEqual(s, { on: true, since: '2026-12-05T00:00:00.000Z', until: '2026-12-05T00:30:00.000Z' });
    assert.equal(isYoloOn(w.db, t0 + 29 * 60_000), true);
    assert.equal(isYoloOn(w.db, t0 + 30 * 60_000), false);
    assert.equal(yoloState(w.db, t0 + 31 * 60_000).on, false);
  } finally { w.cleanup(); }
});

test('꺼져 있으면 가르기의 거절이 그대로다(작업에 묶인 대표 종류)', () => {
  const w = world();
  try {
    for (const key of ['plan_decision', REVIEW_DECISION_KIND, 'protected_paths']) {
      for (const actor of NON_USERS) {
        const id = boundAsk(w, key);
        assert.throws(() => resolveInbox(w.db, id, 'ok', '메모', actor), (e: any) => isRefusal(e) && /--on-behalf/.test(e.message), `${key} · ${actor}`);
      }
    }
  } finally { w.cleanup(); }
});

test('켜면: 작업에 묶인 사용자 몫(plan_decision · 정할 일 · protected_paths · 설정으로 사용자 몫에 둔 merge_approval)을 에이전트 · 감독 · agent:*가 사용자 말 없이 닫는다', () => {
  const w = world();
  try {
    updateSettings(w.db, { inbox_owner: { merge_approval: 'user' } }, 'user:cli');
    setYolo(w.db, { on: true, actor: 'user:cli' });
    for (const actor of NON_USERS) {
      const p = planned(w);
      resolveInbox(w.db, p.inboxId, 'answer', 'A로 한다', actor);
      assert.equal(status(w.db, p.inboxId), 'resolved', `plan_decision · ${actor}`);
      for (const key of [REVIEW_DECISION_KIND, 'protected_paths', 'merge_approval']) {
        const { inboxId } = waiting(w, key);
        resolveInbox(w.db, inboxId, key === 'protected_paths' || key === 'merge_approval' ? 'approve' : 'another_round', '이렇게 한다', actor);
        assert.equal(status(w.db, inboxId), 'resolved', `${key} · ${actor}`);
      }
    }
  } finally { w.cleanup(); }
});

test('켜도 풀리지 않는 것: YOLO_EXEMPT 15종은 종류마다 거절, 작업에 묶이지 않은 사용자 몫도 거절', () => {
  const w = world();
  try {
    setYolo(w.db, { on: true, actor: 'user:cli' });
    assert.equal(YOLO_EXEMPT.length, 15);
    for (const key of YOLO_EXEMPT) {
      for (const actor of NON_USERS) {
        const id = boundAsk(w, key);
        assert.equal(yoloUnlocks(w.db, w.db.get('SELECT * FROM inbox WHERE id = ?', id)!), false, `${key}`);
        assert.throws(() => resolveInbox(w.db, id, 'ok', '메모', actor), isRefusal, `${key} · ${actor}`);
        assert.equal(status(w.db, id), 'pending');
      }
    }
    // 설정으로 사용자 몫에 둔 종류도 작업에 묶여 있지 않으면 거절.
    for (const key of ['plan_decision', 'protected_paths']) {
      const id = addInbox(w.db, { kind: key, title: `묶이지 않음 ${key}`, options: OPTS }, 'test')!;
      assert.throws(() => resolveInbox(w.db, id, 'ok', undefined, AGENT), isRefusal, key);
    }
    // 표에 없는 종류(분류 모름)는 작업에 묶여 있어도 풀지 않는다.
    assert.throws(() => resolveInbox(w.db, boundAsk(w, 'something_new'), 'ok', undefined, AGENT), isRefusal);
  } finally { w.cleanup(); }
});

test('YOLO_EXEMPT의 모든 종류는 분류 표의 고유 속성이고 사용자 몫이다', () => {
  for (const k of YOLO_EXEMPT) {
    assert.ok(Object.hasOwn(INBOX_OWNERS, k), k);
    assert.equal(INBOX_OWNERS[k]!.owner, 'user', k);
  }
  assert.deepEqual([...YOLO_EXEMPT].sort(), [
    'account_auth', 'calendar_login', 'calendar_write', 'email_send', 'email_unknown', 'mail_letter', 'mail_login', 'mail_send', 'mail_tampered',
    'schedule_proposal', 'skill_proposal', 'task_proposal', 'tool_approval', 'user_question', 'worker_env_login',
  ]);
});

test('시간이 다 되면 다시 거절된다(시계를 넣어 지난 시각에 켬)', () => {
  const w = world();
  try {
    setYolo(w.db, { on: true, min: 60, actor: 'user:cli', now: Date.now() - 2 * 3600_000 });
    assert.equal(isYoloOn(w.db), false);
    const { inboxId } = waiting(w, 'protected_paths');
    assert.throws(() => resolveInbox(w.db, inboxId, 'approve', undefined, AGENT), isRefusal);
    // 끄는 순간 대기 중인 요청은 다시 사용자만 닫는다.
    setYolo(w.db, { on: true, actor: 'user:cli' });
    const b = waiting(w, 'protected_paths');
    setYolo(w.db, { on: false, actor: 'user:cli' });
    assert.throws(() => resolveInbox(w.db, b.inboxId, 'approve', undefined, AGENT), isRefusal);
  } finally { w.cleanup(); }
});

test('다시 실행 · 취소도 같은 규칙: 켜면 풀리고 기록에 yolo, 끄면 거절', () => {
  const w = world();
  try {
    for (const [name, call] of [
      ['retry', (db: Db, id: string, actor: string) => retryTask(db, id, '메모', actor)],
      ['cancel', (db: Db, id: string, actor: string) => cancelTask(db, id, '', actor)],
    ] as const) {
      const off = waiting(w, 'protected_paths');
      assert.throws(() => call(w.db, off.task.id, AGENT), isRefusal, `${name} · 꺼짐`);
      setYolo(w.db, { on: true, actor: 'user:cli' });
      for (const actor of NON_USERS) {
        const u = waiting(w, 'protected_paths');
        call(w.db, u.task.id, actor);
        const row = w.db.get('SELECT status, resolved_yolo FROM inbox WHERE id = ?', u.inboxId)!;
        assert.deepEqual({ ...row }, { status: 'resolved', resolved_yolo: 1 }, `${name} · ${actor}`);
      }
      // 사용자가 하면 yolo 표시는 없다.
      const byUser = waiting(w, 'protected_paths');
      call(w.db, byUser.task.id, 'user:cli');
      assert.equal(w.db.get('SELECT resolved_yolo FROM inbox WHERE id = ?', byUser.inboxId)!.resolved_yolo, 0);
      setYolo(w.db, { on: false, actor: 'user:cli' });
      const again = waiting(w, 'protected_paths');
      assert.throws(() => call(w.db, again.task.id, AGENT), isRefusal, `${name} · 다시 꺼짐`);
    }
  } finally { w.cleanup(); }
});

test('처리 기록: resolved_yolo · 이름표 "(yolo)" · 사용자 처리 · 사용자 말 옮김 · 에이전트 몫은 표시 없음', () => {
  const w = world();
  try {
    setYolo(w.db, { on: true, actor: 'user:cli' });
    const labels: Record<string, string> = {};
    for (const actor of NON_USERS) {
      const { inboxId } = waiting(w, 'protected_paths');
      const r = resolveInbox(w.db, inboxId, 'approve', undefined, actor);
      assert.equal(r.resolved_yolo, true, actor);
      assert.match(r.resolver_label, /\(yolo\)/, actor);
      labels[actor] = r.resolver_label;
      const ev = w.db.get("SELECT data FROM events WHERE type = 'inbox.resolved' ORDER BY rowid DESC LIMIT 1")!;
      assert.equal(JSON.parse(ev.data).yolo, true);
    }
    assert.equal(labels[AGENT], '에이전트(yolo)');
    assert.match(labels['supervisor:boss']!, /^감독/);
    assert.notEqual(labels['supervisor:boss'], labels[AGENT]);
    assert.notEqual(labels['agent:helper'], labels[AGENT]);
    assert.equal(inboxResolver(AGENT, null)!.label, '에이전트'); // yolo가 아니면 그대로

    const u = waiting(w, 'protected_paths');
    assert.equal(resolveInbox(w.db, u.inboxId, 'approve', undefined, 'user:web').resolved_yolo, false);
    const rel = waiting(w, 'protected_paths');
    assert.equal(resolveInbox(w.db, rel.inboxId, 'approve', undefined, AGENT, { relayed_words: '승인해' }).resolved_yolo, false);
    const ag = waiting(w, 'merge_blocked');
    const ra = resolveInbox(w.db, ag.inboxId, 'retry', undefined, AGENT);
    assert.equal(ra.resolved_yolo, false);
    assert.equal(ra.resolver_label, '에이전트');
  } finally { w.cleanup(); }
});

test('yolo로 닫은 결정은 "사용자가 정한 것"에 실리지 않고 에이전트 의견으로 실린다', () => {
  const w = world();
  try {
    setYolo(w.db, { on: true, actor: 'user:cli' });
    for (const actor of NON_USERS) {
      const { task, inboxId } = waiting(w, REVIEW_DECISION_KIND);
      resolveInbox(w.db, inboxId, 'another_round', `결정 X — ${actor}`, actor);
      assert.equal(userDecisions(w.db, task.id).length, 0, `${actor}: 사용자 결정에 없음`);
      assert.ok(agentNoteDecisions(w.db, task.id).some((d) => d.text.includes(`결정 X — ${actor}`)), `${actor}: 에이전트 의견에 있음`);
      const t = getTask(w.db, task.id);
      assert.ok(!String(t.feedback).includes(DECISION_HEAD + `결정 X`), `${actor}: 피드백이 사용자 결정 머리로 실리지 않음`);
      if (actor !== 'supervisor:boss') assert.ok(String(t.feedback).startsWith(AGENT_NOTE_HEAD), `${actor}: 피드백이 에이전트 의견 머리`);
      assert.doesNotMatch(String(t.status_reason ?? ''), /사용자 결정/, `${actor}: 상태 사유`);
    }
    // 예정 작업의 결정(plan_decision)도.
    const p = planned(w);
    resolveInbox(w.db, p.inboxId, 'answer', 'B로 한다', 'agent:helper');
    assert.equal(userDecisions(w.db, p.task.id).length, 0);
    assert.ok(agentNoteDecisions(w.db, p.task.id).some((d) => d.text.includes('B로 한다')));
    // 다시 실행의 메모도 에이전트 의견 머리.
    const r = waiting(w, 'protected_paths');
    retryTask(w.db, r.task.id, '다시 해 본다', 'agent:helper');
    assert.ok(String(getTask(w.db, r.task.id).feedback).startsWith(AGENT_NOTE_HEAD));
  } finally { w.cleanup(); }
});

test('목록 거름 yolo: yolo로 처리된 것만 나오고, 방금 처리한 것에도 resolved_yolo가 실린다', () => {
  const w = world();
  try {
    setYolo(w.db, { on: true, actor: 'user:cli' });
    const a = waiting(w, 'protected_paths');
    resolveInbox(w.db, a.inboxId, 'approve', undefined, AGENT);
    const b = waiting(w, 'protected_paths');
    resolveInbox(w.db, b.inboxId, 'approve', undefined, 'user:cli');
    const c = waiting(w, 'merge_blocked');
    resolveInbox(w.db, c.inboxId, 'retry', undefined, AGENT);
    for (const st of ['resolved', 'all', 'recent']) {
      const only = listInbox(w.db, { status: st, yolo: true });
      assert.deepEqual(only.map((i) => i.id), [a.inboxId], st);
    }
    const recent = listInbox(w.db, { status: 'recent' });
    assert.equal(recent.find((i) => i.id === a.inboxId)!.resolved_yolo, true);
    assert.equal(recent.find((i) => i.id === b.inboxId)!.resolved_yolo, false);
  } finally { w.cleanup(); }
});

test('서버 API GET /api/inbox?yolo=1: yolo로 처리된 것만, 응답에 resolved_yolo', async () => {
  const w = world();
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  try {
    const { port } = await app.listen();
    setYolo(w.db, { on: true, actor: 'user:cli' });
    const a = waiting(w, 'protected_paths');
    resolveInbox(w.db, a.inboxId, 'approve', undefined, AGENT);
    const b = waiting(w, 'protected_paths');
    resolveInbox(w.db, b.inboxId, 'approve', undefined, 'user:cli');
    const get = async (q: string) => (await (await fetch(`http://127.0.0.1:${port}/api/inbox?${q}`)).json()) as Row[];
    assert.deepEqual((await get('status=resolved&yolo=1')).map((i) => i.id), [a.inboxId]);
    const recent = await get('status=recent');
    assert.equal(recent.find((i) => i.id === a.inboxId)!.resolved_yolo, true);
    assert.equal(recent.find((i) => i.id === a.inboxId)!.resolver_label, '에이전트(yolo)');
    assert.equal(recent.length, 2);
  } finally { await app.close(); w.cleanup(); }
});
