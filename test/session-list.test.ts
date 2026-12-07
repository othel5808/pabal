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

// ── 대화 목록 상태(작업 t_6jdyv6xb 3단계): 줄 표시 · 나를 기다리는 대화만 추려 보기 · 본 것으로 치기 대상 ──
import { activityMark, waitingFilter, visibleSessions, waitingMeCount, waitingButtonText, seenTargets, leftSessions } from '../web/src/sessionList.ts';
import { SESSION_ACTIVITIES } from '../src/core/session-activity.ts';
import { sessionActivityText } from '../src/core/session-activity-text.ts';

test('줄 표시: 상태 값마다 표시 변형과 글이 늘 함께 있고(색만이 아님), 글은 터미널과 같다. 없음 · 모르는 값 · 값 없음은 표시 없음', () => {
  const want = {
    waiting_me: ['warning', '내 답을 기다림'],
    failed: ['error', '실패'],
    stopped: ['neutral', '멈춤'],
    running: ['success', '도는 중'],
    waiting_children: ['accent', '하위 작업 도는 중'],
    new_reply: ['accent', '새 답'],
  } as const;
  for (const a of SESSION_ACTIVITIES) {
    const m = activityMark(a);
    if (a === 'none') {
      assert.equal(m, null);
      continue;
    }
    assert.ok(m, a);
    assert.equal(m.variant, want[a][0], a);
    assert.equal(m.text, want[a][1], a);
    assert.equal(m.text, sessionActivityText(a), `${a}: 터미널과 같은 글`);
    assert.ok(m.text.trim().length > 0);
  }
  assert.equal(activityMark(undefined), null);
  assert.equal(activityMark(null), null);
  assert.equal(activityMark('뭔가'), null);
  assert.notEqual(activityMark('stopped')!.variant, activityMark('failed')!.variant, '멈춤은 실패의 붉은 표시를 쓰지 않는다');
  assert.equal(activityMark('running')!.pulsing, true);
  assert.equal(activityMark('failed')!.pulsing, false);
});

const ROWS = [
  { id: 's_1', title: 'Gmail 연결 점검', activity: 'waiting_me' },
  { id: 's_2', title: '가격표 정리', activity: 'failed' },
  { id: 's_3', title: 'Gmail 답장', activity: 'running' },
  { id: 's_4', title: '가격 비교', activity: 'waiting_me' },
  { id: 's_5', title: '옛 서버 줄' },
];

test('추려 보기: 나를 기다리는 대화만 · 그 수 · 이름 찾기와 함께 걸기', () => {
  assert.equal(waitingMeCount(ROWS), 2);
  assert.equal(waitingMeCount([]), 0);
  assert.deepEqual(visibleSessions(ROWS, '', false).map((s) => s.id), ['s_1', 's_2', 's_3', 's_4', 's_5']);
  assert.deepEqual(visibleSessions(ROWS, '', true).map((s) => s.id), ['s_1', 's_4']);
  assert.deepEqual(visibleSessions(ROWS, 'gmail', true).map((s) => s.id), ['s_1'], '찾기 + 추리기');
  assert.deepEqual(visibleSessions(ROWS, 'gmail', false).map((s) => s.id), ['s_1', 's_3']);
  assert.deepEqual(visibleSessions(ROWS, '없는말', true), []);
  assert.equal(waitingButtonText(2), '나를 기다리는 대화 2개');
});

test('추려 보기 단추: 꺼져 있고 수가 0이면 숨김, 수가 있으면 보임, 켜져 있으면 보이고 눌린 상태', () => {
  assert.deepEqual(waitingFilter(false, 0), { on: false, showButton: false });
  assert.deepEqual(waitingFilter(false, 3), { on: false, showButton: true });
  assert.deepEqual(waitingFilter(true, 3), { on: true, showButton: true });
});

test('추려 보기: 켜진 채 수가 0이 되면 필터가 저절로 풀리고 단추가 숨는다 — 전체 목록이 보이고 풀 길 없는 빈 목록에 갇히지 않는다', () => {
  const f = waitingFilter(true, 0);
  assert.deepEqual(f, { on: false, showButton: false });
  const resolved = ROWS.map((s) => (s.activity === 'waiting_me' ? { ...s, activity: 'none' } : s));
  assert.equal(waitingMeCount(resolved), 0);
  assert.deepEqual(visibleSessions(resolved, '', f.on).map((s) => s.id), ['s_1', 's_2', 's_3', 's_4', 's_5']);
  // 어떤 (켜짐, 수) 조합에서도 "켜짐인데 단추 없음"은 나오지 않는다.
  for (const on of [true, false]) for (const n of [0, 1, 5]) {
    const r = waitingFilter(on, n);
    assert.ok(!(r.on && !r.showButton), `on=${on} n=${n}`);
  }
});

test('본 것으로 치기 대상: 열려 있는(한 대화 · 보드 창) 대화 가운데 새 답이 있거나 한 번도 본 적 없는 것만, 목록에 없는 id는 뺀다', () => {
  const list = [
    { id: 's_1', activity: 'new_reply', seen_at: 100 },
    { id: 's_2', activity: 'none', seen_at: 100 },
    { id: 's_3', activity: 'running', seen_at: null },
    { id: 's_4', activity: 'new_reply', seen_at: 5 },
    { id: 's_5', activity: 'none' },
  ];
  assert.deepEqual(seenTargets(['s_1', 's_2', 's_3', 's_x'], list), ['s_1', 's_3']);
  assert.deepEqual(seenTargets([], list), []);
  assert.deepEqual(seenTargets(['s_5'], list), [], '칸이 없는 옛 서버 줄은 부르지 않는다');
  assert.deepEqual(seenTargets(['s_4', 's_2'], list), ['s_4']);
});

test('본 것으로 치기 대상: 더 급한 상태(나를 기다림 · 실패 · 도는 중 등)에 가려진 새 답도 — 마지막으로 본 뒤 바뀐(updated_at > seen_at) 열린 대화는 부른다', () => {
  const list = [
    { id: 'w', activity: 'waiting_me', seen_at: 100, updated_at: 200 },
    { id: 'f', activity: 'failed', seen_at: 100, updated_at: 150 },
    { id: 'r', activity: 'running', seen_at: 100, updated_at: 101 },
    { id: 'same', activity: 'waiting_me', seen_at: 200, updated_at: 200 },
    { id: 'old', activity: 'none', seen_at: 300, updated_at: 200 },
  ];
  assert.deepEqual(seenTargets(['w', 'f', 'r', 'same', 'old'], list), ['w', 'f', 'r']);
  assert.deepEqual(seenTargets(['same', 'old'], list), [], '본 뒤 바뀐 것이 없으면 다시 부르지 않는다(되풀이 없음)');
});

test('본 것으로 치기: 대화를 닫거나 다른 대화로 옮길 때 떠난 대화도 부른다(열려 있던 동안 보인 답을 본 것으로)', () => {
  assert.deepEqual(leftSessions(['a', 'b'], ['b', 'c']), ['a']);
  assert.deepEqual(leftSessions(['a'], []), ['a']);
  assert.deepEqual(leftSessions([], ['a']), []);
  assert.deepEqual(leftSessions(['a', 'b'], ['b', 'a']), [], '순서만 바뀌면 부르지 않는다');
});
