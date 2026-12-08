// 결정 요청(plan_decision)의 짜임: 무슨 문제인가 · 확인할 것 · 고르는 기준 · 선택지(이름 + 고르면) · 추천.
// 값 검사(순수 함수), 화면 자료(viewInbox의 decision), 선택지로 답하기(resolveInbox의 pick)를 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import { createTask, editPlannedTask, listInbox, resolveInbox, getTask, parseDecisionOption, checkDecisionAsk } from '../src/core/tasks.ts';
import { userDecisions } from '../src/core/decisions.ts';

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e: any) {
    return e.code;
  }
  assert.fail('오류가 나야 한다');
}

const ASK = {
  why: 'A안과 B안이 같은 파일을 다르게 고친다.',
  check: '두 안의 시험 결과',
  criteria: '되돌리기 쉬운 쪽',
  picks: [
    { label: 'A안', effect: '설정 파일만 고친다' },
    { label: 'B안', effect: '코드와 설정을 같이 고친다' },
    { label: '미룸', effect: '이번에는 고치지 않는다' },
  ],
  recommend: 1,
  recommend_why: '되돌리기 가장 쉽다',
};

test('--option 풀기: "<이름>::<고르면>"을 나누고 앞뒤 공백을 걷는다. 꼴이 틀리거나 비면 bad_task', () => {
  assert.deepEqual(parseDecisionOption(' A안 :: 설정만 고친다 '), { label: 'A안', effect: '설정만 고친다' });
  // 고르면 글 안의 "::"는 그대로 둔다(첫 "::"에서만 나눈다).
  assert.deepEqual(parseDecisionOption('B안::a::b'), { label: 'B안', effect: 'a::b' });
  assert.equal(code(() => parseDecisionOption('A안')), 'bad_task');
  assert.equal(code(() => parseDecisionOption('::고르면')), 'bad_task');
  assert.equal(code(() => parseDecisionOption('A안::  ')), 'bad_task');
});

test('값 검사: 빈 이름 · 추천 번호 범위 밖 · 선택지 없이 추천 · 까닭만 · 선택지 하나 · 같은 이름 · 줄바꿈 이름은 bad_task', () => {
  assert.equal(checkDecisionAsk(undefined), null);
  assert.equal(checkDecisionAsk({}), null);
  assert.equal(checkDecisionAsk({ why: '  ' }), null);
  assert.deepEqual(checkDecisionAsk({ ...ASK, why: `  ${ASK.why}  ` }), ASK);
  assert.deepEqual(checkDecisionAsk({ criteria: '빠른 쪽' }), { criteria: '빠른 쪽' });
  const bad = [
    { picks: [{ label: ' ', effect: 'x' }, { label: 'B', effect: 'y' }] },
    { picks: [{ label: 'A', effect: '' }, { label: 'B', effect: 'y' }] },
    { picks: ASK.picks, recommend: 4 },
    { picks: ASK.picks, recommend: 0 },
    { picks: ASK.picks, recommend: 1.5 },
    { recommend: 1 },
    { picks: ASK.picks, recommend_why: '까닭만' },
    { picks: [{ label: 'A', effect: 'x' }] },
    { picks: [{ label: 'A', effect: 'x' }, { label: 'A', effect: 'y' }] },
    { picks: [{ label: 'A\nB', effect: 'x' }, { label: 'C', effect: 'y' }] },
    { picks: Array.from({ length: 9 }, (_, n) => ({ label: `안${n}`, effect: 'x' })) },
    { picks: [{ label: 'A'.repeat(61), effect: 'x' }, { label: 'B', effect: 'y' }] },
    { why: 'x'.repeat(1001) },
    { picks: 'A::B' },
  ];
  for (const b of bad) assert.equal(code(() => checkDecisionAsk(b)), 'bad_task', JSON.stringify(b).slice(0, 80));
});

test('짜임을 준 결정 요청: viewInbox가 decision을 내보내고, 물음 · 제목 · 앞줄이 겹치지 않는다', () => {
  const w = world();
  try {
    const r = createTask(w.db, { project: 'demo', title: '설정 고치기', planned: true, needs_decision: '어느 안으로 할까?', decision: ASK }, 'user:test');
    const item = listInbox(w.db).find((i) => i.id === r.inbox_id)!;
    assert.deepEqual(item.decision, {
      question: '어느 안으로 할까?',
      why: ASK.why, check: ASK.check, criteria: ASK.criteria,
      picks: [
        { n: 1, label: 'A안', effect: '설정 파일만 고친다', recommended: true },
        { n: 2, label: 'B안', effect: '코드와 설정을 같이 고친다', recommended: false },
        { n: 3, label: '미룸', effect: '이번에는 고치지 않는다', recommended: false },
      ],
      recommend_why: '되돌리기 가장 쉽다',
    });
    // 물음에는 앞줄 · 작업 제목이 들어가지 않는다. 짜임은 decision 한 자리에만(payload · 본문에 되풀이하지 않는다).
    assert.ok(!item.decision.question.includes('결정해 주세요'));
    assert.ok(!item.decision.question.includes('설정 고치기'));
    assert.equal(item.payload, null);
    // 물음도 decision.question 한 자리에만 — 화면 자료의 본문에는 되풀이하지 않는다(저장된 본문은 그대로).
    assert.equal(item.body, '');
    assert.ok(!JSON.stringify({ ...item, decision: undefined, origin: undefined, task_now: undefined }).includes('어느 안으로 할까?'));
    assert.ok(String(w.db.get('SELECT body FROM inbox WHERE id = ?', r.inbox_id)?.body).includes('어느 안으로 할까?'));
    assert.ok(!item.body.includes(ASK.why));
    assert.ok(!item.body.includes('설정 파일만 고친다'));
    // 처리 선택지(결정 답하기 · 예정 취소)는 그대로다.
    assert.deepEqual(item.options.map((o: any) => o.id), ['answer', 'cancel']);
  } finally {
    w.cleanup();
  }
});

test('선택지 없는 예전 꼴의 결정 요청: picks: []이고 지금처럼 메모로 답한다. 다른 종류는 decision: null', () => {
  const w = world();
  try {
    const r = createTask(w.db, { project: 'demo', title: '예전 꼴', planned: true, needs_decision: 'A안 vs B안?' }, 'user:test');
    const item = listInbox(w.db).find((i) => i.id === r.inbox_id)!;
    assert.deepEqual(item.decision, { question: 'A안 vs B안?', why: null, check: null, criteria: null, picks: [], recommend_why: null });
    assert.equal(item.body, '');
    assert.equal(code(() => resolveInbox(w.db, r.inbox_id!, 'answer', undefined, 'user:test', { pick: 1 })), 'bad_choice');
    const done = resolveInbox(w.db, r.inbox_id!, 'answer', 'A안', 'user:test');
    assert.equal(done.resolved_note, 'A안');
    const other = w.db.get("SELECT * FROM inbox WHERE kind != 'plan_decision' LIMIT 1");
    if (other) assert.equal(listInbox(w.db, { status: 'all' }).find((i) => i.id === other.id)!.decision, null);
  } finally {
    w.cleanup();
  }
});

test('선택지 번호로 답하기: 메모는 이름 + 고르면 글(+ 덧붙인 메모), 사용자가 정한 것에 실린다. 에이전트가 사용자 말 없이 고르면 거절', () => {
  const w = world();
  try {
    const a = createTask(w.db, { project: 'demo', title: '고르기 A', planned: true, needs_decision: '어느 안?', decision: ASK }, 'user:test');
    // 에이전트(사용자 말 옮김 없음)는 사용자 몫을 닫지 못한다 — 지금 규칙 그대로.
    assert.equal(code(() => resolveInbox(w.db, a.inbox_id!, 'answer', undefined, 'ext-agent:cli', { pick: 1 })), 'user_owned');
    // 범위 밖 번호 · 다른 처리 선택지와 함께 준 번호는 거절.
    assert.equal(code(() => resolveInbox(w.db, a.inbox_id!, 'answer', undefined, 'user:test', { pick: 4 })), 'bad_choice');
    assert.equal(code(() => resolveInbox(w.db, a.inbox_id!, 'cancel', undefined, 'user:test', { pick: 1 })), 'bad_choice');
    const r = resolveInbox(w.db, a.inbox_id!, 'answer', undefined, 'user:test', { pick: 2 });
    assert.equal(r.resolved_note, 'B안 — 코드와 설정을 같이 고친다');
    assert.equal(r.resolution, 'answer');
    assert.match(getTask(w.db, a.task.id).status_reason, /^결정 완료 \(.+\): B안 — /);
    // 지시서의 "사용자가 정한 것"에 고른 선택지 이름이 남는다.
    assert.ok(userDecisions(w.db, a.task.id).some((l) => l.text.includes('B안 — 코드와 설정을 같이 고친다')), JSON.stringify(userDecisions(w.db, a.task.id)));

    const b = createTask(w.db, { project: 'demo', title: '고르기 B', planned: true, needs_decision: '어느 안?', decision: ASK }, 'user:test');
    const rb = resolveInbox(w.db, b.inbox_id!, 'answer', '  다만 다음 주에  ', 'user:test', { pick: 1 });
    assert.equal(rb.resolved_note, 'A안 — 설정 파일만 고친다\n다만 다음 주에');

    // 사용자 말을 옮긴 에이전트는 골라 답할 수 있다(옮긴 말이 따로 남는다).
    const c = createTask(w.db, { project: 'demo', title: '고르기 C', planned: true, needs_decision: '어느 안?', decision: ASK }, 'user:test');
    const rc = resolveInbox(w.db, c.inbox_id!, 'answer', undefined, 'ext-agent:cli', { pick: 3, relayed_words: '미뤄' });
    assert.equal(rc.resolved_note, '미룸 — 이번에는 고치지 않는다');
    assert.equal(rc.relayed_words, '미뤄');
  } finally {
    w.cleanup();
  }
});

test('짜임은 예정 작업의 결정 물음과 함께만: 물음 없이 · 예정 아닌 작업에 주면 bad_task. task edit로 물음과 함께 붙인다', () => {
  const w = world();
  try {
    assert.equal(code(() => createTask(w.db, { project: 'demo', title: '물음 없음', planned: true, decision: ASK }, 'user:test')), 'bad_task');
    assert.equal(code(() => createTask(w.db, { project: 'demo', title: '일반', body: 'x', decision: ASK }, 'user:test')), 'bad_task');
    const t = createTask(w.db, { project: 'demo', title: '나중에 붙임', planned: true }, 'user:test').task;
    assert.equal(code(() => editPlannedTask(w.db, t.id, { decision: ASK }, 'user:test')), 'bad_task');
    const r = editPlannedTask(w.db, t.id, { needs_decision: '어느 안?', decision: ASK }, 'user:test');
    const item = listInbox(w.db).find((i) => i.id === r.inbox_id)!;
    assert.equal(item.decision.picks.length, 3);
    assert.equal(item.decision.question, '어느 안?');
  } finally {
    w.cleanup();
  }
});
