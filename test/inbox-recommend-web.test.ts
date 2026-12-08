// 내 차례 항목 간결하게 3/3(작업 t_yztwbg3r): 화면 자료의 recommends(누가 붙였는지와 함께)를 선택지 단추에 붙이는 순수 로직.
// 브라우저 · 서버를 띄우지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adviceConfirm, inboxChoices, recommendBadge } from '../web/src/inboxCard.ts';
import { inboxPrimaryAction } from '../web/src/myTurn.ts';

const OPTIONS = [
  { id: 'approve', label: '이대로 반영', effect: '남은 결함을 두고 반영합니다.' },
  { id: 'another_round', label: '한 번 더 고치기', effect: '작업자가 한 번 더 고칩니다.', note: '작업자에게 갑니다.' },
  { id: 'cancel', label: '작업 취소', effect: '작업을 취소합니다.' },
];
const item = (extra: Record<string, unknown> = {}) => ({ id: 'inb_1', kind: 'review_limit', status: 'pending', owner: 'agent', title: '리뷰 상한', body: '', options: OPTIONS, recommends: [], ...extra });
const agent = (choice: string, why = '까닭') => ({ by: 'agent', choice, pick: null, label: choice, why, actor: 'ext-agent:cli' });
const advice = (choice: string, why = '감독 까닭') => ({ by: 'advice', choice, pick: null, label: choice, why, actor: 'supervisor:o' });

test('에이전트 추천: 그 선택지 단추에 붙은 쪽(에이전트)과 까닭이 붙고, 채운 단추가 된다', () => {
  const it = item({ recommends: [agent('another_round', '결함 하나가 작다')] });
  const c = inboxChoices(it);
  const rec = c.main.filter(o => o.recommended);
  assert.deepEqual(rec.map(o => [o.choice, o.recommended, o.why, o.by]), [['another_round', 'agent', '결함 하나가 작다', ['agent']]]);
  assert.equal(recommendBadge(rec[0]!), '추천 · 에이전트');
  assert.equal(inboxPrimaryAction(it), 'another_round');
});

test('에이전트와 감독이 같은 선택지를 권하면 단추 하나에 둘 다, 다른 선택지면 각자', () => {
  const same = inboxChoices(item({ recommends: [agent('approve', 'A'), advice('approve', 'B')], advice: { status: 'ok', recommend: 'approve', why: 'B' } }));
  const a = same.main.find(o => o.choice === 'approve')!;
  assert.deepEqual(a.by, ['agent', 'advice']);
  assert.equal(recommendBadge(a), '추천 · 에이전트 · 감독');
  assert.deepEqual(a.reasons, [{ by: 'agent', why: 'A' }, { by: 'advice', why: 'B' }]);
  const diff = inboxChoices(item({ recommends: [agent('approve'), advice('another_round')] }));
  assert.deepEqual(diff.main.filter(o => o.recommended).map(o => [o.choice, o.recommended]), [['approve', 'agent'], ['another_round', 'advice']]);
  // 감독 의견이 있으면 채운 단추는 지금처럼 감독 쪽("의견대로").
  assert.equal(inboxPrimaryAction(item({ recommends: [agent('approve'), advice('another_round')], advice: { status: 'ok', recommend: 'another_round' } })), 'advice');
});

test('에이전트가 작업 취소를 권해도 덜 눈에 띄는 자리에 두고 채우지 않는다 · 감독 확인 묻기는 감독 추천에만', () => {
  const it = item({ recommends: [agent('cancel', '요청이 틀렸다')] });
  const c = inboxChoices(it);
  assert.deepEqual(c.hard.map(o => [o.choice, o.recommended, o.why]), [['cancel', 'agent', '요청이 틀렸다']]);
  assert.deepEqual(c.main.filter(o => o.recommended), []);
  assert.equal(inboxPrimaryAction(it), 'approve');
  assert.equal(adviceConfirm(it), null);
});

test('결정 요청: recommends의 pick 번호로 선택지 단추에 에이전트 추천이 붙는다', () => {
  const it = {
    id: 'inb_2', kind: 'plan_decision', status: 'pending', title: '결정 필요 — x', body: '',
    options: [{ id: 'answer', label: '결정 답하기', effect: '기록' }, { id: 'cancel', label: '예정 취소', effect: '취소' }],
    decision: { question: '어느 안?', why: null, check: null, criteria: null, picks: [{ n: 1, label: 'A', effect: 'a', recommended: false }, { n: 2, label: 'B', effect: 'b', recommended: true }], recommend_why: 'B가 작다' },
    recommends: [{ by: 'agent', choice: 'answer', pick: 2, label: 'B', why: 'B가 작다', actor: null }],
  };
  const c = inboxChoices(it);
  assert.deepEqual(c.main.map(o => [o.key, o.recommended, o.why]), [['pick:1', null, null], ['pick:2', 'agent', 'B가 작다']]);
  assert.equal(recommendBadge(c.main[1]!), '추천 · 에이전트');
});

test('붙인 쪽을 모르는 추천은 "추천 · 불명", 사용자가 붙인 추천은 "추천 · 사용자"', () => {
  const unknown = inboxChoices(item({ recommends: [{ by: 'unknown', choice: 'approve', pick: null, why: null }] }));
  assert.equal(recommendBadge(unknown.main.find(o => o.recommended)!), '추천 · 불명');
  const user = inboxChoices(item({ recommends: [{ by: 'user', choice: 'approve', pick: null, why: null }] }));
  assert.equal(recommendBadge(user.main.find(o => o.recommended)!), '추천 · 사용자');
  // 예전 서버 자료(recommends 없음)의 결정 요청 추천: 붙인 쪽을 알 수 없어 불명.
  const old = inboxChoices(item({ kind: 'plan_decision', recommends: undefined, options: [{ id: 'answer', label: '결정 답하기', effect: '' }], decision: { question: '?', picks: [{ n: 1, label: 'A', effect: 'a', recommended: true }], recommend_why: null } }));
  assert.deepEqual(old.main.filter(o => o.recommended).map(o => o.by), [['unknown']]);
});
