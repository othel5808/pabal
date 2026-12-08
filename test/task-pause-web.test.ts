// 작업 세우기 · 작업자 바꾸기 4/4(웹): 작업 화면에 보일 글 · 단추 판정(web/src/taskPause.ts). 화면 없이, 시각은 인자로 준다(W-05).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pauseControl, pauseDialogText, reassignBody, reassignControl, reassignText, taskPausedLine } from '../web/src/taskPause.ts';
import { blockerView } from '../web/src/blocker.ts';

const NOW = new Date(2026, 11, 8, 15, 0, 0).getTime();
const pause = (o: Record<string, unknown> = {}) => ({ since: NOW - 3 * 60_000, actor: 'user:web', actor_label: '사용자(웹)', reason: '한도 참', status: 'running', stage: 'work', ...o });

test('세워 둔 작업: "세워 둠 — 누가 · 언제 · 까닭" 한 줄, 세워 두지 않았거나 끝났으면 없음', () => {
  assert.equal(taskPausedLine({ id: 't_a', status: 'queued', stage: 'work', pause_info: pause() }, NOW), '세워 둠 — 사용자(웹) · 3분 전 · 까닭: 한도 참');
  assert.equal(taskPausedLine({ id: 't_a', status: 'planned', stage: 'work', pause_info: pause({ reason: null }) }, NOW), '세워 둠 — 사용자(웹) · 3분 전');
  assert.equal(taskPausedLine({ id: 't_a', status: 'queued', stage: 'work', pause_info: null }, NOW), null);
  assert.equal(taskPausedLine({ id: 't_a', status: 'queued', stage: 'work' }, NOW), null);
  assert.equal(taskPausedLine({ id: 't_a', status: 'cancelled', stage: 'work', pause_info: pause() }, NOW), null);
});

test('세우기 · 이어 가기 단추: 세운 것은 이어 가기, 반영 중은 세우기를 막고 까닭을 보임, 끝난 작업은 없음', () => {
  assert.deepEqual(pauseControl({ id: 't_a', status: 'running', stage: 'work' }), { kind: 'pause', disabled: null });
  assert.deepEqual(pauseControl({ id: 't_a', status: 'waiting', stage: 'work' }), { kind: 'pause', disabled: null });
  assert.deepEqual(pauseControl({ id: 't_a', status: 'planned', stage: 'work' }), { kind: 'pause', disabled: null });
  assert.deepEqual(pauseControl({ id: 't_a', status: 'queued', stage: 'work', pause_info: pause() }), { kind: 'resume', disabled: null });
  const merging = pauseControl({ id: 't_a', status: 'running', stage: 'merge' });
  assert.equal(merging?.kind, 'pause');
  assert.match(merging!.disabled ?? '', /반영 중/);
  assert.equal(pauseControl({ id: 't_a', status: 'done', stage: 'merge' }), null);
  assert.equal(pauseControl({ id: 't_a', status: 'cancelled', stage: 'work', pause_info: pause() }), null);
});

test('세우기 확인 글: 도는 작업은 실행을 멈추되 작업 폴더를 그대로 둔다고, 검증 · 리뷰는 처음부터 다시 한다고 말한다', () => {
  const work = pauseDialogText({ id: 't_a', status: 'running', stage: 'work' });
  assert.match(work, /작업 실행을 멈춥니다/);
  assert.match(work, /지우거나 되돌리지 않습니다/);
  assert.match(work, /같은 작업 폴더에서 이어/);
  assert.match(pauseDialogText({ id: 't_a', status: 'running', stage: 'review' }), /리뷰 단계를 처음부터/);
  assert.match(pauseDialogText({ id: 't_a', status: 'queued', stage: 'work' }), /상태 그대로 — 이어 가기 전까지 시작하지 않습니다/);
});

test('작업자 바꾸기: 돌고 있지 않을 때만, 도는 중이면 "먼저 세우세요", 끝난 작업은 없음', () => {
  assert.deepEqual(reassignControl({ id: 't_a', status: 'queued', stage: 'work' }), { allowed: true, hint: null });
  assert.deepEqual(reassignControl({ id: 't_a', status: 'needs_user', stage: 'review' }), { allowed: true, hint: null });
  const running = reassignControl({ id: 't_a', status: 'running', stage: 'work' });
  assert.equal(running?.allowed, false);
  assert.match(running!.hint ?? '', /먼저 세우세요/);
  assert.equal(reassignControl({ id: 't_a', status: 'done', stage: 'merge' }), null);
});

test('작업자 바꾸기 보낼 값: 모델을 건드리지 않으면 빼고, 기본 줄을 고르면 null(지움)', () => {
  assert.deepEqual(reassignBody('p_b', undefined), { profile: 'p_b' });
  assert.deepEqual(reassignBody('p_b', null), { profile: 'p_b', model: null });
  assert.deepEqual(reassignBody('p_b', 'opus'), { profile: 'p_b', model: 'opus' });
});

test('작업자 바꾸기 기록 한 줄: 전 → 뒤(모델) · 누가 · 어디서', () => {
  const r = { at: NOW, actor: 'user:web', actor_label: '사용자(웹)', via: '작업 고침에서', inbox_id: null, from: { profile_id: 'p_a', profile_name: 'claude-a', model: null }, to: { profile_id: 'p_b', profile_name: 'claude-b', model: 'opus' } };
  assert.equal(reassignText(r), 'claude-a → claude-b(opus) · 사용자(웹) · 작업 고침에서');
  assert.equal(reassignText({ ...r, via: null, to: { profile_id: 'p_x', profile_name: null, model: null } }), 'claude-a → p_x · 사용자(웹)');
});

test('뒤 작업의 서 있는 까닭: 세운 앞 작업이 원인이면 그 작업으로 가는 링크와 세움 글', () => {
  const v = blockerView({ status: 'queued', blocker: { kind: 'task_paused', task_id: 't_a', task_title: '앞', path: ['t_b', 't_a'], text: '세워 둠 — 사용자(웹) 12-08 14:57 · 한도 참 · 이어 가기: iris task resume t_a' } });
  assert.equal(v?.href, '#/tasks/t_a');
  assert.match(v!.text, /^서 있는 까닭: t_a 세워 둠 — 사용자\(웹\)/);
});
