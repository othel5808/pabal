// yolo 2/4(작업 t_candsj9t): yolo가 켜져 있으면 감독 의견 자동 적용이 yolo로 풀린 사용자 몫 요청에도 적용된다.
// 프로젝트에 감독 프로필이 있을 때만, supervisor_max는 그대로. supervisor_auto=off여도 yolo로 풀린 요청에는 적용한다(에이전트 몫은 지금처럼).
// 시계는 now 인자로 넣는다(기다리지 않는다). 엔진은 돌리지 않고 코어 함수만 부른다. 임시 홈에서만 돈다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { world, makeRepo, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addProfile, addProject, updateProject } from '../src/core/config.ts';
import { REVIEW_DECISION_TITLE, addInbox, askUser, createTask, getTask, listInbox } from '../src/core/tasks.ts';
import { applySupervisorAdvice, needsSupervision, saveAdvice, yoloSupervisorGaps } from '../src/core/supervise.ts';
import { setYolo } from '../src/core/yolo.ts';
import { YOLO_EXEMPT } from '../src/core/inbox-owner.ts';
import { agentNoteDecisions, userDecisions } from '../src/core/decisions.ts';

const MIN = 60_000;
const OPTS = [{ id: 'another_round', label: '한 번 더', effect: '설명.' }, { id: 'approve', label: '승인', effect: '설명.' }, { id: 'retry', label: '다시', effect: '설명.' }, { id: 'cancel', label: '취소', effect: '설명.' }];

/** 감독 프로필(overseer)이 있는 세계. auto 기본 off. */
function supWorld(o: { auto?: 'off' | 'fix'; max?: number; supervisor?: boolean } = {}): World {
  const w = world();
  if (o.supervisor !== false) {
    const overseer = addProfile(w.db, { name: 'overseer', runner: 'fake' }, 't');
    updateProject(w.db, 'demo', { supervisor_profile: overseer.id, supervisor_auto: o.auto ?? 'off', ...(o.max !== undefined ? { supervisor_max: o.max } : {}) }, 't');
  }
  return w;
}

/** 확인 대기 작업에 요청 하나. task를 주면 그 작업에 다시 묻는다. */
function ask(w: World, kind: string, o: { title?: string; task?: Row; reason?: string } = {}): { task: Row; id: string } {
  const task = o.task ?? createTask(w.db, { project: 'demo', title: `t-${kind}-${Math.random()}`, body: '본문' }, 'test').task;
  askUser(w.db, getTask(w.db, task.id), { kind, title: o.title ?? `시험 요청 ${kind}`, body: '', reason: o.reason ?? `시험 ${Math.random()}`, options: OPTS });
  const id = w.db.get("SELECT id FROM inbox WHERE task_id = ? AND status = 'pending' ORDER BY created_at DESC", task.id)!.id;
  return { task, id };
}
function planned(w: World): { task: Row; id: string } {
  const { task } = createTask(w.db, { project: 'demo', title: `p-${Math.random()}`, planned: true, needs_decision: '무엇으로 할까?' }, 'user:cli');
  return { task, id: w.db.get("SELECT id FROM inbox WHERE task_id = ? AND kind = 'plan_decision' AND status = 'pending'", task.id)!.id };
}

/** 감독 의견을 붙이고 자동 적용을 부른다(엔진이 하는 순서). */
function advise(w: World, id: string, recommend: string, at: number, extra: Row = {}): Row {
  saveAdvice(w.db, id, { status: 'ok', class: 'decide', recommend, note: 'B로 한다. 다른 곳은 건드리지 않는다.', why: '자료로 정할 수 있다.', user_summary: '요약', always_block: false, profile: 'overseer', ...extra });
  return applySupervisorAdvice(w.db, id, at)!;
}

const item = (w: World, id: string) => listInbox(w.db, { status: 'all', limit: 5000 }).find((i) => i.id === id)!;
const yoloOn = (w: World, o: { min?: number; at?: number } = {}) => setYolo(w.db, { on: true, actor: 'user:cli', now: o.at ?? Date.now() - MIN, min: o.min });

test('yolo 꺼짐: 사용자 몫 요청에는 지금처럼 의견만 붙인다(supervisor_auto=fix여도)', () => {
  const w = supWorld({ auto: 'fix' });
  try {
    const { id } = ask(w, 'protected_paths');
    const r = advise(w, id, 'approve', Date.now(), { class: 'fix' });
    assert.equal(r.status, 'pending');
    assert.equal(r.advice.auto.applied, false);
    assert.match(r.advice.auto.reason, /사용자 몫/);
    assert.equal(r.advice.auto.mode, 'fix');
  } finally { w.cleanup(); }
});

test('yolo 켜짐: plan_decision · 정할 일 · protected_paths에 감독이 적용하고, 처리자 이름표에 (yolo) · resolved_yolo, 사용자 결정에 실리지 않는다 (supervisor_auto=off)', () => {
  const w = supWorld({ auto: 'off', max: 5 });
  try {
    yoloOn(w);
    const cases = [
      { what: 'protected_paths', make: () => ask(w, 'protected_paths'), choice: 'approve' },
      { what: '정할 일', make: () => ask(w, 'review_limit', { title: REVIEW_DECISION_TITLE }), choice: 'another_round' },
      { what: 'plan_decision', make: () => planned(w), choice: 'answer' },
    ];
    for (const c of cases) {
      const { task, id } = c.make();
      const r = advise(w, id, c.choice, Date.now());
      assert.equal(r.status, 'resolved', `${c.what}: 적용됨 — ${r.advice?.auto?.reason}`);
      assert.equal(r.resolution, c.choice, c.what);
      assert.equal(r.resolved_by, 'supervisor:overseer', c.what);
      assert.equal(r.resolved_yolo, true, c.what);
      assert.equal(r.resolver_label, '감독 overseer(yolo)', c.what);
      assert.equal(r.advice.auto.applied, true, c.what);
      assert.equal(r.advice.auto.mode, 'yolo', c.what);
      assert.match(r.advice.auto.reason, /yolo/, `${c.what}: 까닭에 yolo`);
      assert.match(r.outcome, /yolo/, `${c.what}: 결과 글에 yolo`);
      assert.equal(userDecisions(w.db, task.id).length, 0, `${c.what}: 사용자 결정에 없음`);
      assert.ok(agentNoteDecisions(w.db, task.id).some((d) => d.text.includes('B로 한다')), `${c.what}: 에이전트 의견에 있음`);
      const ev = w.db.get("SELECT * FROM events WHERE type = 'supervise.applied' AND task_id = ? ORDER BY id DESC", task.id)!;
      assert.match(ev.message, /yolo/, `${c.what}: 사건 기록에 yolo`);
      assert.equal(JSON.parse(ev.data).mode, 'yolo', c.what);
    }
    assert.equal(getTask(w.db, w.db.get("SELECT task_id FROM inbox WHERE kind = 'protected_paths'")!.task_id).status, 'queued');
  } finally { w.cleanup(); }
});

test('yolo 켜짐: unclear · always_block · 선택지 밖 권함은 그대로 사용자에게 남긴다', () => {
  const w = supWorld({ auto: 'off' });
  try {
    yoloOn(w);
    assert.equal(advise(w, ask(w, 'protected_paths').id, 'approve', Date.now(), { class: 'unclear' }).status, 'pending');
    assert.equal(advise(w, ask(w, 'protected_paths').id, 'approve', Date.now(), { always_block: true }).status, 'pending');
    assert.equal(advise(w, ask(w, 'protected_paths').id, '', Date.now(), { recommend: null }).status, 'pending');
    assert.equal(advise(w, ask(w, 'protected_paths').id, 'approve', Date.now(), { status: 'unparsable' }).status, 'pending');
  } finally { w.cleanup(); }
});

test('yolo 켜짐: YOLO_EXEMPT 종류는 작업에 묶여 있어도 적용하지 않는다', () => {
  const w = supWorld({ auto: 'fix' });
  try {
    yoloOn(w);
    for (const kind of YOLO_EXEMPT) {
      const { id } = ask(w, kind);
      const r = advise(w, id, 'approve', Date.now());
      assert.equal(r.status, 'pending', kind);
      assert.equal(r.advice.auto.applied, false, kind);
    }
  } finally { w.cleanup(); }
});

test('supervisor_auto=off · 상한 1: yolo로 첫 번째는 적용, 같은 작업의 두 번째는 상한으로 사용자에게 남는다', () => {
  const w = supWorld({ auto: 'off', max: 1 });
  try {
    yoloOn(w);
    const first = ask(w, 'protected_paths', { reason: '첫 번째' });
    assert.equal(advise(w, first.id, 'approve', Date.now()).status, 'resolved');
    assert.equal(getTask(w.db, first.task.id).flags.supervisor_sends, 1);
    const second = ask(w, 'protected_paths', { task: first.task, reason: '두 번째' });
    const r = advise(w, second.id, 'approve', Date.now());
    assert.equal(r.status, 'pending');
    assert.match(r.advice.auto.reason, /상한\(1번\)/);
  } finally { w.cleanup(); }
});

test('supervisor_max=0이면 yolo가 켜져 있어도 적용하지 않는다', () => {
  const w = supWorld({ auto: 'off', max: 0 });
  try {
    yoloOn(w);
    const r = advise(w, ask(w, 'protected_paths').id, 'approve', Date.now());
    assert.equal(r.status, 'pending');
    assert.match(r.advice.auto.reason, /상한\(0번\)/);
  } finally { w.cleanup(); }
});

test('supervisor_auto=off: yolo가 꺼져 있으면 사용자 몫에 적용하지 않고, 켜져 있어도 에이전트 몫은 지금처럼 의견만', () => {
  const w = supWorld({ auto: 'off' });
  try {
    const off = advise(w, ask(w, 'protected_paths').id, 'approve', Date.now());
    assert.equal(off.status, 'pending');
    assert.equal(off.advice.auto.mode, 'off');
    yoloOn(w);
    const agentOwned = advise(w, ask(w, 'review_limit').id, 'another_round', Date.now(), { class: 'fix' });
    assert.equal(agentOwned.status, 'pending');
    assert.equal(agentOwned.advice.auto.mode, 'off');
    assert.match(agentOwned.advice.auto.reason, /supervisor_auto=off/);
  } finally { w.cleanup(); }
});

test('supervisor_auto=fix · yolo 켜짐: 에이전트 몫은 지금처럼(fix만 · 다시 돌리는 선택지만) — yolo는 사용자 몫만 넓힌다', () => {
  const w = supWorld({ auto: 'fix' });
  try {
    yoloOn(w);
    const decide = advise(w, ask(w, 'review_limit').id, 'another_round', Date.now(), { class: 'decide' });
    assert.equal(decide.status, 'pending');
    assert.equal(decide.advice.auto.mode, 'fix');
    const fix = advise(w, ask(w, 'review_limit').id, 'another_round', Date.now(), { class: 'fix' });
    assert.equal(fix.status, 'resolved');
    assert.equal(fix.resolved_yolo, false);
    assert.equal(fix.advice.auto.mode, 'fix');
  } finally { w.cleanup(); }
});

test('감독 프로필이 없는 프로젝트는 yolo가 켜져 있어도 감독 대상이 아니다', () => {
  const w = supWorld({ supervisor: false });
  try {
    yoloOn(w);
    ask(w, 'protected_paths');
    planned(w);
    assert.equal(needsSupervision(w.db, 20, Date.now()).length, 0);
  } finally { w.cleanup(); }
});

test('시간이 지나 꺼진 뒤: 그 뒤 생긴 요청은 감독 대상이 아니고 적용하지 않는다(시계를 넣어서)', () => {
  const w = supWorld({ auto: 'off' });
  try {
    yoloOn(w, { at: Date.now() - 10 * MIN, min: 1 });
    const { id } = ask(w, 'protected_paths');
    assert.ok(!needsSupervision(w.db, 20, Date.now()).some((i) => i.id === id));
    assert.equal(advise(w, id, 'approve', Date.now()).status, 'pending');
    // 켜져 있는 동안 생겼어도 적용 시각에 꺼져 있으면 적용하지 않는다.
    yoloOn(w, { at: Date.now() - 1000, min: 1 });
    const later = ask(w, 'protected_paths');
    assert.ok(needsSupervision(w.db, 20, Date.now()).some((i) => i.id === later.id));
    assert.equal(advise(w, later.id, 'approve', Date.now() + 2 * MIN).status, 'pending');
  } finally { w.cleanup(); }
});

test('needsSupervision: yolo 켜진 뒤 생긴 사용자 몫(plan_decision · protected_paths)이 들어가고, 켜기 전부터 대기 중이던 것 · YOLO_EXEMPT는 들어가지 않는다', () => {
  const w = supWorld({ auto: 'off' });
  try {
    const before = ask(w, 'protected_paths');
    assert.ok(!needsSupervision(w.db, 20, Date.now()).some((i) => i.id === before.id), 'yolo 꺼짐');
    // 켜기 전부터 대기 중: 생긴 시각을 10분 전으로 두고 5분 전에 켠다(기다리지 않는다).
    w.db.run('UPDATE inbox SET created_at = ? WHERE id = ?', Date.now() - 10 * MIN, before.id);
    yoloOn(w, { at: Date.now() - 5 * MIN });
    const p = planned(w);
    const pp = ask(w, 'protected_paths');
    const exempt = ask(w, 'email_send');
    const ids = needsSupervision(w.db, 20, Date.now() + 10).map((i) => i.id);
    assert.ok(ids.includes(p.id), 'plan_decision');
    assert.ok(ids.includes(pp.id), 'protected_paths');
    assert.ok(!ids.includes(before.id), '켜기 전부터 대기 중이던 것은 새로 감독하지 않는다');
    assert.ok(!ids.includes(exempt.id), 'YOLO_EXEMPT');
    // 켜기 전 요청에 의견이 붙어도(예: 원래 감독하는 종류) yolo로 적용하지 않는다.
    const r = advise(w, before.id, 'approve', Date.now() + 10);
    assert.equal(r.status, 'pending');
  } finally { w.cleanup(); }
});

test('yoloSupervisorGaps: 감독이 없는 프로젝트 · supervisor_max=0 프로젝트가 나오고, 감독이 있고 supervisor_auto=off인 프로젝트는 나오지 않는다', () => {
  const w = supWorld({ auto: 'off' });
  const repos: string[] = [];
  try {
    const sup = w.db.get("SELECT supervisor_profile_id FROM projects WHERE name = 'demo'")!.supervisor_profile_id;
    const mk = (name: string, extra: Row) => {
      const path = makeRepo();
      repos.push(path);
      addProject(w.db, { name, path, default_profile: w.worker.id, ...extra }, 't');
    };
    mk('nosup', {});
    mk('zero', { supervisor_profile: sup, supervisor_max: 0 });
    const gaps = yoloSupervisorGaps(w.db);
    const names = gaps.map((g) => g.project);
    assert.deepEqual(names.sort(), ['nosup', 'zero']);
    assert.equal(gaps.find((g) => g.project === 'nosup')!.reason, 'no_supervisor');
    assert.equal(gaps.find((g) => g.project === 'zero')!.reason, 'max_zero');
    assert.ok(gaps.every((g) => typeof g.label === 'string' && g.label.length > 0));
  } finally {
    w.cleanup();
    for (const r of repos) rmSync(r, { recursive: true, force: true });
  }
});
