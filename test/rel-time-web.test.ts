// 화면 관제실 남은 것 1: 지난 시간 글("방금" · "57초 전" · "1분 전" · "3시간 전" · "어제" · "12. 05.")을 만드는 순수 함수(web/src/relTime.ts).
// 시각은 모두 인자로 준다 — 지금 시계에 기대지 않는다. 날짜는 실행 환경의 시간대와 무관하도록 지역 시각으로 만든다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relTime, relTimeRefreshMs } from '../web/src/relTime.ts';
import { childAgentStatus } from '../web/src/chatContext.ts';

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const now = new Date(2026, 11, 8, 14, 30, 0).getTime();

test('시각이 없으면 "-"', () => {
  assert.equal(relTime(null, now), '-');
  assert.equal(relTime(undefined, now), '-');
  assert.equal(relTime(Number.NaN, now), '-');
});

test('10초 안쪽은 "방금"(0초 · 9초)', () => {
  assert.equal(relTime(now, now), '방금');
  assert.equal(relTime(now - 9 * SEC, now), '방금');
});

test('미래 시각(시계 차이)은 "방금"', () => {
  assert.equal(relTime(now + 5 * SEC, now), '방금');
  assert.equal(relTime(now + 2 * HOUR, now), '방금');
});

test('10초 ~ 59초는 "N초 전"', () => {
  assert.equal(relTime(now - 10 * SEC, now), '10초 전');
  assert.equal(relTime(now - 57 * SEC, now), '57초 전');
  assert.equal(relTime(now - 59 * SEC - 999, now), '59초 전');
});

test('60초 ~ 59분은 내림한 "N분 전"', () => {
  assert.equal(relTime(now - 60 * SEC, now), '1분 전');
  assert.equal(relTime(now - 119 * SEC, now), '1분 전');
  assert.equal(relTime(now - 59 * MIN - 59 * SEC, now), '59분 전');
});

test('1시간 ~ 24시간 안쪽은 내림한 "N시간 전"', () => {
  assert.equal(relTime(now - 60 * MIN, now), '1시간 전');
  assert.equal(relTime(now - 3 * HOUR - 59 * MIN, now), '3시간 전');
  assert.equal(relTime(now - 24 * HOUR + 1, now), '23시간 전');
});

test('24시간이 지나고 달력으로 어제면 "어제"', () => {
  assert.equal(relTime(now - 24 * HOUR, now), '어제');
  assert.equal(relTime(new Date(2026, 11, 7, 0, 0).getTime(), now), '어제');
});

test('그보다 앞이면 날짜 "MM. DD.", 해가 다르면 "YYYY. MM. DD."', () => {
  assert.equal(relTime(new Date(2026, 11, 6, 23, 59).getTime(), now), '12. 06.');
  assert.equal(relTime(new Date(2026, 0, 5, 9, 0).getTime(), now), '01. 05.');
  assert.equal(relTime(new Date(2025, 11, 31, 9, 0).getTime(), now), '2025. 12. 31.');
});

test('0은 시각이 없음이 아니라 1970년의 한 시각이다(하위 에이전트 시험이 0을 시각으로 쓴다)', () => {
  assert.equal(relTime(0, 5 * MIN), '5분 전');
});

test('하위 에이전트의 "마지막 진전" 글은 relTime과 같은 글이다', () => {
  for (const ago of [0, 9 * SEC, 30 * SEC, 61 * SEC, 5 * MIN + 1, 3 * HOUR, 30 * HOUR]) {
    const last = now - ago;
    assert.equal(childAgentStatus({ status: 'running', last_progress_at: last }, '도는 중', now), `도는 중 · 마지막 진전 ${relTime(last, now)}`);
    assert.equal(childAgentStatus({ status: 'error', stop: 'stall', last_progress_at: last }, '실패', now), `진전 없음으로 멈춤 · 마지막 진전 ${relTime(last, now)}`);
  }
});

test('다시 그리는 간격: 1분 안쪽 1초 · 1시간 안쪽 30초 · 하루 안쪽 1분 · 그 밖 5분(Astryx Timestamp와 같음)', () => {
  assert.equal(relTimeRefreshMs(now, now), SEC);
  assert.equal(relTimeRefreshMs(now - 59 * SEC, now), SEC);
  assert.equal(relTimeRefreshMs(now - 60 * SEC, now), 30 * SEC);
  assert.equal(relTimeRefreshMs(now - 59 * MIN, now), 30 * SEC);
  assert.equal(relTimeRefreshMs(now - HOUR, now), MIN);
  assert.equal(relTimeRefreshMs(now - 23 * HOUR, now), MIN);
  assert.equal(relTimeRefreshMs(now - 24 * HOUR, now), 5 * MIN);
  assert.equal(relTimeRefreshMs(now + 30 * SEC, now), SEC); // 미래 시각(시계 차이)도 곧 "방금"에서 벗어나도록 자주
});
