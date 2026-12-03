// R18 대화 목록 정리 — 화면 쪽 규칙(web/src/sessionList.ts): 이름으로 찾기, 삭제 확인 글, 이름 바꾸기 판단, 지운 뒤 갈 곳.
// 화면 없이 순수 함수만 시험한다. 실제 화면은 손으로 확인했다(보고 참고).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterDelete, deleteConfirm, filterSessions, noMatchText, renameValue } from '../web/src/sessionList.ts';

const LIST = [
  { id: 's_a1', title: 'Gmail 연결 점검', pending_inbox: 0, todos: 0 },
  { id: 's_b2', title: '새 대화', pending_inbox: 2, todos: 1 },
  { id: 's_c3', title: '', pending_inbox: 0, todos: 3 },
  { id: 's_d4', title: '가격표 정리', pending_inbox: 0, todos: 0 },
];

test('찾기: 제목에 그 글자가 든 대화만(대소문자 무시 · 앞뒤 공백 무시), 빈 제목은 "새 대화"로 찾는다, 빈 칸이면 전체', () => {
  assert.deepEqual(filterSessions(LIST, 'gmail').map((s) => s.id), ['s_a1']);
  assert.deepEqual(filterSessions(LIST, '  GMAIL  ').map((s) => s.id), ['s_a1']);
  assert.deepEqual(filterSessions(LIST, '새 대화').map((s) => s.id), ['s_b2', 's_c3']);
  assert.deepEqual(filterSessions(LIST, '정리').map((s) => s.id), ['s_d4']);
  assert.equal(filterSessions(LIST, '   '), LIST, '빈 검색어는 목록 그대로');
  assert.deepEqual(filterSessions(LIST, '없는말'), []);
  assert.equal(noMatchText('  없는말 '), '‘없는말’에 맞는 대화가 없습니다');
});

test('삭제 확인 글: 되돌릴 수 없음 · 폴더 파일은 그대로, 미처리 확인 요청 수와 남는 할 일 수를 덧붙인다(0이면 뺀다)', () => {
  const plain = deleteConfirm(LIST[0]!);
  assert.equal(plain.title, '‘Gmail 연결 점검’ 대화를 지울까요?');
  assert.match(plain.description, /되돌릴 수 없습니다/);
  assert.match(plain.description, /프로젝트 폴더의 파일은 그대로입니다/);
  assert.doesNotMatch(plain.description, /확인 요청|할 일/);
  const busy = deleteConfirm(LIST[1]!);
  assert.match(busy.description, /처리하지 않은 확인 요청 2건도 함께 지워집니다/);
  assert.match(busy.description, /이 대화에서 나온 할 일 1건은 남습니다\(대화 연결만 풀립니다\)/);
  assert.equal(deleteConfirm(LIST[2]!).title, '‘새 대화’ 대화를 지울까요?');
});

test('이름 바꾸기: 앞뒤 공백을 뺀 값이 비었거나 지금 제목과 같으면 요청하지 않는다(null)', () => {
  assert.equal(renameValue('가격표', '  가격표 '), null);
  assert.equal(renameValue('가격표', '   '), null);
  assert.equal(renameValue('가격표', ' 가격 비교 '), '가격 비교');
  assert.equal(renameValue('', '새 대화'), null, '빈 제목은 "새 대화"로 보이므로 같은 값');
});

test('지운 뒤: 한 대화 보기에서 연 대화를 지웠으면 대화 없음으로, 다른 대화를 열어 둔 채면 그대로. 보드는 그 창만 내린다', () => {
  assert.deepEqual(afterDelete({ view: 'single', open: 's_a1', board: [] }, 's_a1'), { route: 'chat' });
  assert.deepEqual(afterDelete({ view: 'single', open: 's_d4', board: [] }, 's_a1'), { route: null });
  assert.deepEqual(afterDelete({ view: 'board', open: null, board: ['s_a1', 's_b2'] }, 's_a1'), { route: 'board/s_b2' });
  assert.deepEqual(afterDelete({ view: 'board', open: null, board: ['s_a1'] }, 's_a1'), { route: 'board' });
  assert.deepEqual(afterDelete({ view: 'board', open: null, board: ['s_b2'] }, 's_a1'), { route: null });
});
