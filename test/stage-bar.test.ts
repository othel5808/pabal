// 화면 관제실 2: 작업의 네 칸 단계 막대(작업 · 검증 · 리뷰 · 반영) 값을 만드는 순수 로직(web/src/stageBar.ts). 값은 지어낸 것이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STAGE_ORDER, stageBar } from '../web/src/stageBar.ts';

test('단계 순서는 작업 · 검증 · 리뷰 · 반영 네 칸이다', () => {
  assert.deepEqual(STAGE_ORDER, ['work', 'verify', 'review', 'merge']);
});

test('실행 중이면 앞 칸은 끝남, 지금 칸은 진행(초록), 뒤 칸은 아직', () => {
  const v = stageBar({status: 'running', stage: 'review'});
  assert.deepEqual(v.cells, ['done', 'done', 'current', 'todo']);
  assert.equal(v.tone, 'good');
  assert.equal(v.label, '리뷰');
});

test('첫 단계에서 실행 중이면 첫 칸만 지금 칸이다', () => {
  const v = stageBar({status: 'running', stage: 'work'});
  assert.deepEqual(v.cells, ['current', 'todo', 'todo', 'todo']);
  assert.equal(v.label, '작업');
});

test('내 차례(확인 필요)면 지금 칸은 주황이다', () => {
  const v = stageBar({status: 'needs_user', stage: 'verify'});
  assert.deepEqual(v.cells, ['done', 'current', 'todo', 'todo']);
  assert.equal(v.tone, 'warn');
  assert.equal(v.label, '검증');
});

test('답을 기다리는 확인 요청이 있으면 실행 중이어도 주황이다', () => {
  assert.equal(stageBar({status: 'running', stage: 'merge', pending_inbox: 1}).tone, 'warn');
});

test('대기열 · 계정 대기는 지금 칸을 흐린 색으로 둔다', () => {
  for (const status of ['queued', 'waiting']) {
    const v = stageBar({status, stage: 'verify'});
    assert.deepEqual(v.cells, ['done', 'current', 'todo', 'todo'], status);
    assert.equal(v.tone, 'neutral', status);
  }
});

test('완료면 네 칸이 모두 끝남이고 이름은 상태 이름이다', () => {
  const v = stageBar({status: 'done', stage: 'merge'});
  assert.deepEqual(v.cells, ['done', 'done', 'done', 'done']);
  assert.equal(v.label, '완료');
});

test('예정이면 네 칸이 모두 아직이고 이름은 예정이다', () => {
  const v = stageBar({status: 'planned', stage: 'work'});
  assert.deepEqual(v.cells, ['todo', 'todo', 'todo', 'todo']);
  assert.equal(v.label, '예정');
});

test('취소면 멈춘 칸 앞까지만 끝남이고 멈춘 칸은 붉은색이다', () => {
  const v = stageBar({status: 'cancelled', stage: 'review'});
  assert.deepEqual(v.cells, ['done', 'done', 'current', 'todo']);
  assert.equal(v.tone, 'bad');
  assert.equal(v.label, '취소 · 리뷰');
});

test('모르는 단계면 칸을 채우지 않고 받은 이름을 그대로 보인다', () => {
  const v = stageBar({status: 'running', stage: 'deploy'});
  assert.deepEqual(v.cells, ['todo', 'todo', 'todo', 'todo']);
  assert.equal(v.label, 'deploy');
});

test('칸마다 단계 이름이 붙는다(읽기 도구의 이름표용)', () => {
  assert.deepEqual(stageBar({status: 'running', stage: 'work'}).names, ['작업', '검증', '리뷰', '반영']);
});
