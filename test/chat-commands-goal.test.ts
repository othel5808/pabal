// 지속 목표 1/3: 입력 줄 해석(/goal). 웹 입력칸과 iris chat이 같이 쓰는 해석기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMAND_HELP, GOAL_DEFAULT_MAX, GOAL_MAX_LIMIT, parseCommand } from '../src/core/chat-commands.ts';

test('/goal 해석: 보기 · 끄기 · 세우기 · 상한과 함께 세우기 · 상한만 바꾸기', () => {
  assert.deepEqual(parseCommand('/goal'), { type: 'goal', action: 'show', text: null, max: null });
  assert.deepEqual(parseCommand('/goal  '), { type: 'goal', action: 'show', text: null, max: null });
  assert.deepEqual(parseCommand('/goal off'), { type: 'goal', action: 'off', text: null, max: null });
  assert.deepEqual(parseCommand('/goal 테스트를 모두 통과시키기'), { type: 'goal', action: 'set', text: '테스트를 모두 통과시키기', max: null });
  assert.deepEqual(parseCommand('/goal --max 5 문서 고치기\n둘째 줄'), { type: 'goal', action: 'set', text: '문서 고치기\n둘째 줄', max: 5 });
  assert.deepEqual(parseCommand('/goal --max 30'), { type: 'goal', action: 'max', text: null, max: 30 });
  assert.deepEqual(parseCommand(`/goal --max ${GOAL_MAX_LIMIT}`), { type: 'goal', action: 'max', text: null, max: GOAL_MAX_LIMIT });
  // "off" 뒤에 글이 더 있으면 목표 글이다.
  assert.deepEqual(parseCommand('/goal off 상태 정리'), { type: 'goal', action: 'set', text: 'off 상태 정리', max: null });
  assert.equal(GOAL_DEFAULT_MAX, 20);
});

test('/goal 상한은 1 ~ 100의 정수만 받는다. 아니면 쓰는 법을 알린다. 본문 속 · // · 대문자는 글', () => {
  for (const bad of ['/goal --max', '/goal --max 0', `/goal --max ${GOAL_MAX_LIMIT + 1}`, '/goal --max -3 일', '/goal --max 2.5', '/goal --max abc 일']) {
    const r = parseCommand(bad);
    assert.equal(r.type, 'error', bad);
    assert.match((r as { message: string }).message, /1 ~ 100/, bad);
  }
  assert.deepEqual(parseCommand('//goal 끝내기'), { type: 'text', text: '/goal 끝내기' });
  assert.deepEqual(parseCommand('/GOAL 끝내기'), { type: 'text', text: '/GOAL 끝내기' });
  assert.deepEqual(parseCommand('목표는 /goal 로 세워'), { type: 'text', text: '목표는 /goal 로 세워' });
});

test('/help 목록에 /goal 줄들이 있다(보기 · 세우기 · 상한 · 끄기)', () => {
  const keys = COMMAND_HELP.map(([k]) => k);
  for (const k of ['/goal', '/goal <글>', '/goal --max <N> [글]', '/goal off']) assert.ok(keys.includes(k), k);
  const set = COMMAND_HELP.find(([k]) => k === '/goal <글>')![1];
  assert.match(set, /판정/);
  assert.match(COMMAND_HELP.find(([k]) => k === '/goal --max <N> [글]')![1], /20/);
});
