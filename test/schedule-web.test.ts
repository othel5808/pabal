// 예약 운영 4/4: 웹 설정 "예약 실행" 표의 순수 로직(web/src/scheduleView.ts). 브라우저 · 서버를 띄우지 않는다. 값은 지어낸 것만.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LAST_RESULT, lastResultView, onceText, scheduleStateText, failStreakText, nextRunText } from '../web/src/scheduleView.ts';

test('마지막 결과 이름표: 없음 · 진행 중 · 확인 대기 · 완료 · 실패 · 취소 — 확인 대기는 실패가 아니다', () => {
  assert.deepEqual(lastResultView({ last_result: null }), { label: '없음', variant: null });
  assert.deepEqual(lastResultView({}), { label: '없음', variant: null });
  assert.deepEqual(lastResultView({ last_result: 'running' }), { label: '진행 중', variant: 'success' });
  assert.deepEqual(lastResultView({ last_result: 'needs_user' }), { label: '확인 대기', variant: 'warning' });
  assert.deepEqual(lastResultView({ last_result: 'done' }), { label: '완료', variant: 'success' });
  assert.deepEqual(lastResultView({ last_result: 'failed' }), { label: '실패', variant: 'error' });
  assert.deepEqual(lastResultView({ last_result: 'cancelled' }), { label: '취소', variant: 'neutral' });
  assert.notEqual(LAST_RESULT.needs_user!.variant, 'error');
  // 모르는 값은 그 글 그대로, 색 없이(색만으로 전하지 않는다 — 늘 글이 있다).
  assert.deepEqual(lastResultView({ last_result: 'weird' }), { label: 'weird', variant: 'neutral' });
});

test('켜짐 옆 글: 켜짐 · 꺼짐 · 자동 멈춤', () => {
  assert.equal(scheduleStateText({ enabled: 1, auto_stopped: false }), '켜짐');
  assert.equal(scheduleStateText({ enabled: 0, auto_stopped: false }), '꺼짐');
  assert.equal(scheduleStateText({ enabled: 0, auto_stopped: true }), '자동 멈춤');
  // 다시 켜면 서버가 auto_stopped_at을 지운다. 혹 둘 다 참이면 켜짐이 앞선다.
  assert.equal(scheduleStateText({ enabled: 1, auto_stopped: true }), '켜짐');
});

test('한 번만 표시 · 연속 실패 수 · 다음 실행', () => {
  assert.equal(onceText({ once: 1 }), '한 번만');
  assert.equal(onceText({ once: 0 }), null);
  assert.equal(onceText({}), null);
  assert.equal(failStreakText({ fail_streak: 0 }), '0');
  assert.equal(failStreakText({ fail_streak: 3 }), '3번');
  assert.equal(failStreakText({}), '0');
  const fmt = (ms: number) => `T${ms}`;
  assert.equal(nextRunText({ enabled: 1, next_run_at: 1000 }, fmt), 'T1000');
  assert.equal(nextRunText({ enabled: 0, next_run_at: null }, fmt), '없음 — 꺼짐');
  assert.equal(nextRunText({ enabled: 1, next_run_at: null }, fmt), '없음');
});

test('화면: 예약 실행 표에 지금 실행 단추(POST /api/schedules/:id/run)와 새 열이 있다', () => {
  const src = readFileSync(join(import.meta.dirname, '..', 'web', 'src', 'pages', 'Others.tsx'), 'utf8');
  const page = src.slice(src.indexOf('export function SchedulesPage'), src.indexOf('// ───────────────────────── 활동 기록'));
  // 몸통 없는 POST는 서버가 bad_content_type으로 거절하므로 {}를 보낸다(임시 서버에서 확인).
  assert.match(page, /api\('POST', `\/api\/schedules\/\$\{s\.id\}\/run`, \{\}\)/);
  assert.match(page, /지금 실행/);
  assert.match(page, /lastResultView/);
  assert.match(page, /scheduleStateText/);
  assert.match(page, /onceText/);
  assert.match(page, /failStreakText/);
  assert.match(page, /useNarrow\(\)/);
  assert.doesNotMatch(page, /<div/);
});
