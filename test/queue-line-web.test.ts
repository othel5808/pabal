// 화면 관제실 남은 것 2/5: 작업 화면 대기 줄의 "서 있는 까닭 한 마디"(web/src/queueLine.ts). 값은 지어낸 것이다.
// 기본은 한 줄(작업 번호 대신 앞 작업의 제목) — 앞 작업 목록 · 원래 까닭 글은 화면에서 펴 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QUEUE_TITLE_MAX, queueLine, shortTitle } from '../web/src/queueLine.ts';

const dep = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: `제목 ${id}`, chain: false, state: 'waiting', ...extra });
const blocker = (extra: Record<string, unknown> = {}) => ({ kind: 'running', task_id: 't_a', task_title: '제목 t_a', path: ['t_x', 't_a'], text: '실행 중 — 작업 0분째 · 도구 0번', ...extra });

test('앞 작업 하나를 기다리면 번호 대신 그 제목으로 "… 뒤"', () => {
  const v = queueLine({ status: 'queued', after: [dep('t_a')], blocker: blocker() });
  assert.deepEqual(v, { text: '제목 t_a 뒤', userTurn: false });
});

test('앞 작업이 여럿이면 "A 외 2개 뒤". 끝난 것 · 넘어간 것은 세지 않는다', () => {
  const v = queueLine({ status: 'queued', after: [dep('t_a'), dep('t_b'), dep('t_c'), dep('t_d', { state: 'done' }), dep('t_e', { state: 'waived' })] });
  assert.equal(v?.text, '제목 t_a 외 2개 뒤');
});

test('이어 올림(+)을 기다리면 묶음까지 기다린다는 것을 말로, 진행 수가 있으면 붙인다', () => {
  assert.equal(queueLine({ status: 'queued', after: [dep('t_a', { chain: true })] })?.text, '제목 t_a 묶음 뒤');
  assert.equal(queueLine({ status: 'queued', after: [dep('t_a', { chain: true, chain_done: 1, chain_total: 4 })] })?.text, '제목 t_a 묶음(1/4) 뒤');
});

test('앞 작업이 결정 대기면 그것을 먼저 말한다(먼저 건 것보다 앞). 좁은 칸에서 잘려도 남게 상태 말이 앞이다', () => {
  const v = queueLine({ status: 'queued', after: [dep('t_a'), dep('t_b', { state: 'needs_user' })] });
  assert.deepEqual(v, { text: '결정 대기 · 제목 t_b 외 1개', userTurn: false });
});

test('앞 작업이 취소되면 그것이 가장 먼저다 — 내 차례에서 정한다(강조)', () => {
  const v = queueLine({ status: 'queued', after: [dep('t_a', { state: 'needs_user' }), dep('t_b', { state: 'cancelled' })] });
  assert.deepEqual(v, { text: '취소됨 · 제목 t_b 외 1개', userTurn: true });
});

test('맨 끝 원인이 사용자 몫 확인 요청이면 "확인 요청 대기"를 붙이고 강조한다', () => {
  const v = queueLine({ status: 'queued', after: [dep('t_a')], blocker: blocker({ kind: 'inbox', task_id: 't_z', task_title: '깊은 작업', path: ['t_x', 't_a', 't_z'], inbox: { id: 'i_1', owner: 'user' } }) });
  assert.deepEqual(v, { text: '확인 요청 대기 · 제목 t_a 뒤', userTurn: true });
  // 에이전트 몫이면 붙이되 강조하지 않는다.
  const a = queueLine({ status: 'queued', after: [dep('t_a')], blocker: blocker({ kind: 'inbox', inbox: { id: 'i_2', owner: 'agent' } }) });
  assert.deepEqual(a, { text: '확인 요청 대기 · 제목 t_a 뒤', userTurn: false });
});

test('앞 작업의 제목을 모르면 웹이 가진 목록에서 찾고, 거기도 없으면 번호로 보인다', () => {
  const after = [dep('t_a', { title: null })];
  assert.equal(queueLine({ status: 'queued', after }, id => (id === 't_a' ? '목록의 제목' : null))?.text, '목록의 제목 뒤');
  assert.equal(queueLine({ status: 'queued', after })?.text, 't_a 뒤');
  assert.equal(queueLine({ status: 'queued', after: [dep('t_a', { title: null, chain: true })] })?.text, 't_a 묶음 뒤');
});

test('긴 제목은 줄인다', () => {
  const long = '가'.repeat(QUEUE_TITLE_MAX + 10);
  assert.equal(shortTitle(long), `${'가'.repeat(QUEUE_TITLE_MAX - 1)}…`);
  assert.equal(shortTitle('짧은 제목'), '짧은 제목');
  assert.equal(queueLine({ status: 'queued', after: [dep('t_a', { title: long })] })?.text, `${shortTitle(long)} 뒤`);
});

test('앞 작업이 모두 끝났고 다른 작업 때문에 서 있지 않으면 없음(사유는 제목 아래 줄에 이미 보인다)', () => {
  assert.equal(queueLine({ status: 'queued', after: [dep('t_a', { state: 'done' })] }), null);
  assert.equal(queueLine({ status: 'queued' }), null);
  assert.equal(queueLine({ status: 'queued', blocker: blocker({ kind: 'queued', path: ['t_x'], task_id: 't_x' }) }), null);
});

test('앞 작업 줄이 없이 다른 작업 때문에 서 있으면 그 원인 작업의 제목으로', () => {
  assert.deepEqual(queueLine({ status: 'queued', blocker: blocker() }), { text: '제목 t_a 뒤', userTurn: false });
  assert.deepEqual(queueLine({ status: 'queued', blocker: blocker({ kind: 'cycle', path: ['t_x', 't_a', 't_x'] }) }), { text: '돌고 도는 순서', userTurn: false });
  assert.deepEqual(queueLine({ status: 'queued', blocker: blocker({ kind: 'error', path: ['t_x'], task_id: 't_x' }) }), { text: '까닭을 찾지 못함', userTurn: false });
});

test('기다리는 것이 없으면 묶음 자리를 한 마디로(진행 중 줄에서도 순서 · 묶음을 본다)', () => {
  assert.deepEqual(queueLine({ status: 'running', chain_info: { role: 'child', parent_id: 't_p', parent_title: '큰 일', seq: 2, total: 4, done: 1 } }), { text: '큰 일 묶음 2/4번째', userTurn: false });
  assert.deepEqual(queueLine({ status: 'running', chain_info: { role: 'child', parent_id: 't_p', parent_title: null, seq: 2, total: 4, done: 1 } }), { text: 't_p 묶음 2/4번째', userTurn: false });
  assert.deepEqual(queueLine({ status: 'running', chain_info: { role: 'parent', split: true, total: 3, done: 1 } }), { text: '나눔 3단계 · 진행 1/3', userTurn: false });
  assert.deepEqual(queueLine({ status: 'running', chain_info: { role: 'parent', state: 'pending', glob: 'docs/x-*.md', total: 0, done: 0 } }), { text: '반영되면 이어 올림', userTurn: false });
  assert.deepEqual(queueLine({ status: 'running', chain_info: { role: 'parent', state: 'spawned', total: 3, done: 3 } }), { text: '이어 올린 묶음 3개 · 진행 3/3', userTurn: false });
  assert.deepEqual(queueLine({ status: 'running', chain_info: { role: 'parent', state: 'empty', total: 0, done: 0 } }), { text: '이어 올릴 지시문 없음', userTurn: false });
});

test('끝난 · 취소된 작업은 없음', () => {
  assert.equal(queueLine({ status: 'done', after: [dep('t_a')] }), null);
  assert.equal(queueLine({ status: 'cancelled', after: [dep('t_a')] }), null);
});

test('펴 본 앞 작업 목록은 묶음 자식이어도 앞 작업 전부를 각각의 상태 · 링크와 함께 준다', async () => {
  const { queueDeps } = await import('../web/src/queueLine.ts');
  const t = {
    status: 'queued',
    chain_info: { role: 'child', parent_id: 't_p', seq: 2, total: 3, done: 1 },
    after: [dep('t_a', { state: 'done' }), dep('t_b', { title: undefined, chain: true, chain_done: 1, chain_total: 4 }), dep('t_c', { title: undefined, state: 'needs_user' })],
  };
  const v = queueDeps(t, id => (id === 't_b' ? '찾은 제목 B' : null));
  assert.deepEqual(v, [
    { id: 't_a', href: '#/tasks/t_a', title: '제목 t_a', ref: 't_a', state: '반영됨' },
    { id: 't_b', href: '#/tasks/t_b', title: '찾은 제목 B', ref: 't_b+', state: '기다림 · 묶음 1/4' },
    { id: 't_c', href: '#/tasks/t_c', title: 't_c', ref: 't_c', state: '결정 대기' },
  ]);
  assert.deepEqual(queueDeps({ status: 'queued' }), []);
});

test('고칠 영역이 겹치는 작업을 기다리면(원인 작업은 자기 자신) 번호 대신 겹치는 작업의 제목으로', () => {
  const overlap = blocker({ kind: 'overlap', path: ['t_x'], task_id: 't_x', task_title: '제목 t_x', text: '겹치는 영역(src/**)을 고치는 t_a가 끝나기를 기다림', overlap: { kind: 'touches', with: 't_a', globs: ['src/**'] } });
  assert.deepEqual(queueLine({ status: 'queued', blocker: overlap }, id => (id === 't_a' ? '로그인 화면 문구 정리' : null)), { text: '로그인 화면 문구 정리 뒤 · 영역 겹침', userTurn: false });
  // 웹 목록에도 없으면 번호로 보인다(앞 작업 줄과 같은 규칙).
  assert.equal(queueLine({ status: 'queued', blocker: overlap })?.text, 't_a 뒤 · 영역 겹침');
});
