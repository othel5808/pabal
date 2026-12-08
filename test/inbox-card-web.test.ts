// 내 차례 항목 간결하게 2/3(작업 t_wn5aa738): 확인 요청 한 항목을 화면 자료로 만드는 순수 로직(web/src/inboxCard.ts).
// 물음 한 줄 · 무슨 문제 · 확인할 것 · 기준 · 선택지(추천) · 되돌리기 어려운 선택지 · 같은 글 겹침 빼기. 브라우저 · 서버를 띄우지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adviceConfirm, inboxCardView, inboxChoices, noArrows, splitQuestion, statusLine, stripTitle } from '../web/src/inboxCard.ts';
import { inboxPrimaryAction } from '../web/src/myTurn.ts';

const DECISION_OPTIONS = [
  { id: 'answer', label: '결정 답하기', effect: '답을 기록합니다.', note: '결정 내용(필수).', note_required: true },
  { id: 'cancel', label: '예정 취소', effect: '이 예정 작업을 취소합니다.' },
];
const task = { id: 't_1', title: '[겹침 줄 세우기] 같은 파일 표시 때문에 작업이 하나씩만 도는 문제', status: 'planned', stage_label: '예정', status_reason: '결정 필요: 같은 파일 표시 때문에 줄 서는 문제를 어느 쪽으로 고칠까요?' };

const decisionItem = (decision: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  id: 'inb_1', kind: 'plan_decision', status: 'pending', owner: 'user', title: `결정 필요 — ${task.title}`, body: '', options: DECISION_OPTIONS,
  origin: { task, project: { name: 'planner-cx' } }, decision: { question: '같은 파일 표시 때문에 줄 서는 문제를 어느 쪽으로 고칠까요?', why: null, check: null, criteria: null, picks: [], recommend_why: null, ...decision }, ...extra,
});

const picks = [
  { n: 1, label: '공용 파일은 줄 세우지 않기', effect: '공용 파일만 겹쳐도 같이 돈다', recommended: false },
  { n: 2, label: '영역 표시로는 줄 세우지 않기', effect: '영역 표시를 무시한다', recommended: true },
  { n: 3, label: '영역을 좁게 적기', effect: '코드는 그대로', recommended: false },
];

test('결정 요청: 물음 한 줄이 제목이고 "결정 필요 —" · 작업 제목은 되풀이하지 않는다. 문제 · 확인할 것 · 기준은 있는 것만', () => {
  const v = inboxCardView(decisionItem({ why: '작업이 하나씩만 돈다', criteria: '빨리 고칠 수 있는 쪽', picks, recommend_why: '바꾸는 곳이 가장 적다' }));
  assert.equal(v.heading, '같은 파일 표시 때문에 줄 서는 문제를 어느 쪽으로 고칠까요?');
  assert.equal(v.questionRest, null);
  assert.equal(v.problem, '작업이 하나씩만 돈다');
  assert.equal(v.check, null);
  assert.equal(v.criteria, '빨리 고칠 수 있는 쪽');
  assert.equal(v.recommendWhy, '바꾸는 곳이 가장 적다');
  assert.equal(v.otherOpen, false, '선택지가 있으면 "다르게 답하기"는 접힌다');
  const all = JSON.stringify(v);
  assert.ok(!all.includes('결정 필요'), '머리말이 남지 않는다');
  assert.ok(!all.includes(task.title), '작업 제목을 되풀이하지 않는다(한 줄 사정의 링크로만)');
});

test('결정 요청의 선택지: 선택지마다 단추 하나(결정 답하기 + 번호), 추천 표시 · 까닭. 예정 취소는 되돌리기 어려운 쪽으로 따로', () => {
  const c = inboxChoices(decisionItem({ picks, recommend: 2, recommend_why: '바꾸는 곳이 가장 적다' }));
  assert.deepEqual(c.main.map(o => [o.key, o.choice, o.pick, o.label, o.effect, o.recommended]), [
    ['pick:1', 'answer', 1, '공용 파일은 줄 세우지 않기', '공용 파일만 겹쳐도 같이 돈다', null],
    // recommends 없는 자료(예전 서버)는 추천을 붙인 쪽을 알 수 없다 — 불명(3/3 검토 지적: 올린 쪽을 에이전트로 지어내지 않는다).
    ['pick:2', 'answer', 2, '영역 표시로는 줄 세우지 않기', '영역 표시를 무시한다', 'unknown'],
    ['pick:3', 'answer', 3, '영역을 좁게 적기', '코드는 그대로', null],
  ]);
  assert.equal(c.main[1]!.why, '바꾸는 곳이 가장 적다');
  assert.deepEqual(c.hard.map(o => o.choice), ['cancel']);
  // "결정 답하기"(메모로 답하기)는 "다르게 답하기" 안에 그대로 있다 — 지금 있는 선택지를 없애지 않는다.
  assert.deepEqual(c.other.map(o => o.choice), ['answer']);
  assert.equal(inboxPrimaryAction(decisionItem({ picks: picks.map(p => ({ ...p, recommended: false })) })), null, '추천이 없으면 채운 단추를 두지 않는다');
  assert.equal(inboxPrimaryAction(decisionItem({ picks })), 'pick:2', '추천 선택지가 채운 단추');
  assert.deepEqual(inboxChoices(decisionItem({ picks: picks.map(p => ({ ...p, recommended: false })) })).main.filter(o => o.recommended), []);
});

test('선택지 없는 예전 결정 요청: "다르게 답하기"(메모 + 결정 답하기)가 펴진 채로, 단추는 그 안의 결정 답하기', () => {
  const item = decisionItem({});
  const v = inboxCardView(item);
  assert.equal(v.otherOpen, true);
  const c = inboxChoices(item);
  assert.deepEqual(c.main, []);
  assert.deepEqual(c.other.map(o => o.choice), ['answer']);
  assert.deepEqual(c.hard.map(o => o.choice), ['cancel']);
  assert.equal(inboxPrimaryAction(item), 'answer', '예전 꼴은 지금처럼 결정 답하기');
});

test('물음이 여러 줄이면 첫 줄이 제목, 나머지는 그 아래 글로(같은 글을 두 번 보이지 않는다)', () => {
  assert.deepEqual(splitQuestion('어느 쪽으로 고칠까요?\n1) 가\n2) 나'), { heading: '어느 쪽으로 고칠까요?', rest: '1) 가\n2) 나' });
  assert.deepEqual(splitQuestion('  한 줄  '), { heading: '한 줄', rest: null });
  const v = inboxCardView(decisionItem({ question: '어느 쪽?\n1) 가 2) 나' }));
  assert.equal(v.heading, '어느 쪽?');
  assert.equal(v.questionRest, '1) 가 2) 나');
});

test('제목 줄이기: "결정 필요 —" 같은 머리말과 끝의 작업 제목 되풀이를 뺀다. 다 빠지면 원래 제목', () => {
  assert.equal(stripTitle('앞 작업이 취소됨 — 작업 A', '작업 A'), '앞 작업이 취소됨');
  assert.equal(stripTitle('결정 필요 — 작업 A', '작업 A'), '결정 필요 — 작업 A');
  assert.equal(stripTitle('결정 필요 — 무엇을 할까', null), '무엇을 할까');
  assert.equal(stripTitle('리뷰 3회차에도 막는 결함이 남음', '작업 A'), '리뷰 3회차에도 막는 결함이 남음');
});

const reviewBody = [
  '남은 결함을 받아들일지, 한 번 더 고치게 할지 정해 주세요 — 이대로 반영 · 한 번 더 고치기 · 작업 취소',
  '',
  '앞서 한 일: 독립 리뷰를 3회 돌렸습니다.',
  '문제: 막는 결함 4건이 남아 리뷰가 수렴하지 않았습니다(목록은 아래).',
  '고르면:',
  '- 이대로 반영: 남은 결함을 받아들이고 반영 단계로 갑니다.',
  '- 한 번 더 고치기: 작업자에게 다시 맡깁니다.',
  '- 작업 취소: 작업을 취소합니다.',
  '',
  '남은 막는 결함:\n- 결함 하나\n- 결함 둘\n- 결함 셋\n- 결함 넷',
].join('\n');
const reviewOptions = [
  { id: 'approve', label: '이대로 반영', effect: '남은 결함을 받아들이고 반영 단계로 갑니다.' },
  { id: 'another_round', label: '한 번 더 고치기', effect: '작업자에게 다시 맡깁니다.', note: '정한 것을 적으세요.' },
  { id: 'cancel', label: '작업 취소', effect: '작업을 취소합니다.' },
];
const reviewItem = (extra: Record<string, unknown> = {}) => ({
  id: 'inb_2', kind: 'review_limit', status: 'pending', owner: 'user', title: '리뷰 3회차에도 막는 결함이 남음', body: reviewBody, options: reviewOptions,
  origin: { task: { ...task, status: 'needs_user', stage_label: '리뷰', status_reason: '리뷰 상한(3회) 도달 · 막는 결함 4건' }, project: { name: 'p' } }, decision: null, ...extra,
});

test('정해진 선택지를 가진 다른 종류(리뷰 상한): 본문의 용건 줄이 물음, 문제는 짧게, 남은 결함은 세 줄만 보이고 나머지는 펴서. "고르면" 글은 단추 옆과 겹쳐 뺀다', () => {
  const v = inboxCardView(reviewItem());
  assert.equal(v.heading, '남은 결함을 받아들일지, 한 번 더 고치게 할지 정해 주세요');
  assert.equal(v.problem, '막는 결함 4건이 남아 리뷰가 수렴하지 않았습니다(목록은 아래).');
  assert.equal(v.before, '독립 리뷰를 3회 돌렸습니다.');
  assert.deepEqual(v.detailShort, ['남은 막는 결함:', '- 결함 하나', '- 결함 둘']);
  assert.equal(v.detailMore, 2);
  assert.match(v.detail!, /결함 넷/);
  assert.equal(v.titleNote, '리뷰 3회차에도 막는 결함이 남음', '원래 제목은 펴면 보인다');
  assert.equal(v.extraBody, null);
  assert.ok(!JSON.stringify(v).includes('고르면:'), '"고르면" 글은 단추 옆 글과 겹치므로 뺀다');
  assert.equal(v.otherOpen, false);
  const c = inboxChoices(reviewItem());
  assert.deepEqual(c.main.map(o => o.choice), ['approve', 'another_round']);
  assert.deepEqual(c.hard.map(o => o.choice), ['cancel']);
  assert.deepEqual(c.other, []);
  assert.equal(c.memo, true, '메모가 쓰이는 선택지가 있으면 메모 칸');
});

test('감독 의견이 권하는 선택지에 "추천 · 감독" 표시와 까닭. 표시일 뿐 고르지 않는다', () => {
  const item = reviewItem({ advice: { status: 'ok', recommend: 'another_round', why: '결함이 작다' } });
  const c = inboxChoices(item);
  const rec = c.main.filter(o => o.recommended);
  assert.deepEqual(rec.map(o => [o.choice, o.recommended, o.why]), [['another_round', 'advice', '결함이 작다']]);
  assert.equal(item.status, 'pending');
  assert.equal(inboxPrimaryAction(item), 'advice');
  // 감독 의견이 실패했거나 권한 것이 선택지에 없으면 표시하지 않는다.
  assert.deepEqual(inboxChoices(reviewItem({ advice: { status: 'failed', recommend: 'approve' } })).main.filter(o => o.recommended), []);
  assert.deepEqual(inboxChoices(reviewItem({ advice: { status: 'ok', recommend: 'nope' } })).main.filter(o => o.recommended), []);
});

test('감독이 되돌리기 어려운 선택지(작업 취소)를 권하면: 그 단추에 "추천 · 감독"과 까닭, "의견대로"도 한 번 더 묻는다', () => {
  const item = reviewItem({ advice: { status: 'ok', recommend: 'cancel', why: '요청 자체가 틀렸다' } });
  const c = inboxChoices(item);
  assert.deepEqual(c.hard.map(o => [o.choice, o.recommended, o.why]), [['cancel', 'advice', '요청 자체가 틀렸다']]);
  assert.deepEqual(c.main.filter(o => o.recommended), [], '되돌리기 어려운 것은 늘 보이는 단추로 올리지 않는다');
  const confirm = adviceConfirm(item);
  assert.equal(confirm?.choice, 'cancel', '의견대로 적용도 확인을 거친다');
  // 되돌릴 수 있는 선택지를 권했거나 감독 의견이 없으면 묻지 않는다.
  assert.equal(adviceConfirm(reviewItem({ advice: { status: 'ok', recommend: 'another_round', why: 'x' } })), null);
  assert.equal(adviceConfirm(reviewItem()), null);
});

test('본문이 정해진 꼴이 아니면(대화의 질문 등) 본문을 그대로 보이고, 제목과 같으면 한 번만', () => {
  const q = { id: 'inb_3', kind: 'user_question', status: 'pending', owner: 'user', title: '어느 DB를 쓸까요?', body: '어느 DB를 쓸까요?', options: [{ id: 'opt1', label: 'SQLite', effect: 'SQLite로 답합니다' }, { id: 'answer', label: '직접 답하기', effect: '메모로 답합니다', note: '답(필수)', note_required: true }], decision: null };
  const v = inboxCardView(q);
  assert.equal(v.heading, '어느 DB를 쓸까요?');
  assert.equal(v.extraBody, null);
  assert.equal(v.titleNote, null);
  const v2 = inboxCardView({ ...q, body: '프로젝트에 DB가 없습니다.\n어느 것을 쓸까요?' });
  assert.equal(v2.extraBody, '프로젝트에 DB가 없습니다.\n어느 것을 쓸까요?');
  const c = inboxChoices(q);
  assert.deepEqual(c.main.map(o => o.choice), ['opt1', 'answer']);
  assert.equal(c.memo, true);
});

test('펴 보는 상태 줄: 물음과 같은 글(“결정 필요: <물음>”)은 다시 보이지 않는다', () => {
  assert.equal(statusLine(task, '같은 파일 표시 때문에 줄 서는 문제를 어느 쪽으로 고칠까요?', true), '상태: 예정');
  assert.equal(statusLine({ ...task, status: 'needs_user', stage_label: '리뷰', status_reason: '리뷰 상한 도달' }, '무엇', true), '멈춘 단계: 리뷰 — 리뷰 상한 도달');
  assert.equal(statusLine({ ...task, status: 'running', stage_label: '작업', status_reason: null }, '무엇', false), '지금 단계: 작업');
});

test('선택지 동작 설명(서버의 "이어서 하는 쪽" 글)은 화살표 없이 쉼표로 잇는다', () => {
  assert.equal(noArrows('작업자 a이(가) 다시 고칩니다 → 시스템이 검증 명령을 돌립니다 → 시스템이 반영합니다'), '작업자 a이(가) 다시 고칩니다, 다음에 시스템이 검증 명령을 돌립니다, 다음에 시스템이 반영합니다');
  assert.equal(noArrows('모델이 돌지 않음 — 작업을 취소합니다'), '모델이 돌지 않음 — 작업을 취소합니다');
});
