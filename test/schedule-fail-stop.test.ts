// 예약 운영 2/4: 연속 실패 세기 · 자동 멈춤 · 확인함. 시각은 인자로 넣고, 시각 값은 단언하지 않는다(다음 실행 시각은 넣어 준 시각에서 계산).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import { addSchedule, runScheduleNow, listSchedules, setScheduleEnabled, nextRun, SCHEDULE_AUTO_STOPPED_KIND } from '../src/core/schedules.ts';
import { transition, cancelTask, retryTask, askUser, resolveInbox, listInbox } from '../src/core/tasks.ts';
import { getSettings, updateSettings } from '../src/core/settings.ts';
import { inboxOwner } from '../src/core/inbox-owner.ts';
import { listEvents } from '../src/core/events.ts';
import { viewInbox } from '../src/core/inbox-view.ts';
import { AGENT_NOTE_ACTOR } from '../src/core/decisions.ts';

const T0 = new Date(2026, 11, 7, 10, 0, 0).getTime();
type W = ReturnType<typeof world>;
let clock = T0;

const mk = (w: W, name = '점검') => addSchedule(w.db, { name, project: 'demo', title: name, cron: '@every 1h' }, 't', T0);
const run = (w: W, id: string) => runScheduleNow(w.db, id, 't', ++clock).task;
const sch = (w: W, id: string) => w.db.get('SELECT * FROM schedules WHERE id = ?', id)!;
const listed = (w: W, id: string) => listSchedules(w.db).find((r) => r.id === id)!;
const flagsOf = (w: W, taskId: string) => JSON.parse(w.db.get('SELECT flags FROM tasks WHERE id = ?', taskId)!.flags || '{}');
const engineCancel = (w: W, taskId: string, reason = '엔진: 작업자 실행이 계속 실패') => transition(w.db, taskId, { status: 'cancelled', reason, actor: 'engine' });
const done = (w: W, taskId: string) => transition(w.db, taskId, { status: 'done', reason: '반영됨', actor: 'engine' });
const opts = [{ id: 'retry', label: '다시 시도', effect: '다시 돈다.' }, { id: 'cancel', label: '작업 취소', effect: '취소한다.' }];
const ask = (w: W, taskId: string, kind = 'attempts_exhausted', reason = '시도 상한에 닿음: 시험이 계속 떨어짐') =>
  askUser(w.db, w.db.get('SELECT * FROM tasks WHERE id = ?', taskId)!, { kind, title: '확인 필요', body: '본문', options: opts, reason });
const pendingOf = (w: W, taskId: string) => w.db.get("SELECT * FROM inbox WHERE task_id = ? AND status = 'pending'", taskId)!;
const stopItems = (w: W) => w.db.all('SELECT * FROM inbox WHERE kind = ?', SCHEDULE_AUTO_STOPPED_KIND);

test('설정 schedule_fail_stop: 기본 3, 0 허용, 음수 · 정수 아님 거절', () => {
  const w = world();
  try {
    assert.equal(getSettings(w.db).schedule_fail_stop, 3);
    assert.equal(updateSettings(w.db, { schedule_fail_stop: 0 }, 'user:cli').schedule_fail_stop, 0);
    assert.equal(updateSettings(w.db, { schedule_fail_stop: 5 }, 'user:cli').schedule_fail_stop, 5);
    assert.throws(() => updateSettings(w.db, { schedule_fail_stop: -1 }, 'user:cli'), (e: any) => e.code === 'bad_value');
    assert.throws(() => updateSettings(w.db, { schedule_fail_stop: 1.5 }, 'user:cli'), (e: any) => e.code === 'bad_value');
    assert.equal(getSettings(w.db).schedule_fail_stop, 5);
  } finally {
    w.cleanup();
  }
});

test('세기: 엔진 · 에이전트 취소는 +1, 같은 작업이 취소 → 다시 실행 → 취소여도 한 번, 완료는 0', () => {
  const w = world();
  try {
    updateSettings(w.db, { schedule_fail_stop: 0 }, 'user:cli');
    const s = mk(w);
    const t1 = run(w, s.id);
    engineCancel(w, t1.id, '검증 실패가 계속됨');
    assert.equal(sch(w, s.id).fail_streak, 1);
    assert.equal(sch(w, s.id).last_fail_reason, '검증 실패가 계속됨');
    assert.equal(listed(w, s.id).last_result, 'failed');
    assert.equal(flagsOf(w, t1.id).schedule_counted, true);
    assert.equal(flagsOf(w, t1.id).schedule_cancel, 'failure');

    retryTask(w.db, t1.id, undefined, 'user:cli');
    assert.equal(sch(w, s.id).fail_streak, 1, '다시 실행은 세지 않는다');
    engineCancel(w, t1.id);
    assert.equal(sch(w, s.id).fail_streak, 1, '같은 작업은 한 번만 센다');

    const t2 = run(w, s.id);
    cancelTask(w.db, t2.id, '', AGENT_NOTE_ACTOR); // 에이전트 이름표(사용자 몫 요청이 걸리지 않음)
    assert.equal(sch(w, s.id).fail_streak, 2);
    assert.equal(listed(w, s.id).last_result, 'failed');

    const t3 = run(w, s.id);
    done(w, t3.id);
    assert.equal(sch(w, s.id).fail_streak, 0);
    assert.equal(listed(w, s.id).last_result, 'done');
  } finally {
    w.cleanup();
  }
});

test('섞인 순서: 엔진 취소 → 다시 실행 → 사용자 손 취소면 실패 수 그대로 · 결과 cancelled (cancelTask와 확인함 두 길)', () => {
  const w = world();
  try {
    updateSettings(w.db, { schedule_fail_stop: 0 }, 'user:cli');
    const s = mk(w);
    // cancelTask 사용자 이름표
    const t1 = run(w, s.id);
    engineCancel(w, t1.id);
    assert.equal(listed(w, s.id).last_result, 'failed');
    retryTask(w.db, t1.id, undefined, 'user:cli');
    cancelTask(w.db, t1.id, '', 'user:cli');
    assert.equal(sch(w, s.id).fail_streak, 1);
    assert.equal(listed(w, s.id).last_result, 'cancelled');
    assert.equal(flagsOf(w, t1.id).schedule_counted, true, '"이미 셈" 표시는 그대로');
    assert.equal(flagsOf(w, t1.id).schedule_cancel, 'user', '마지막 취소의 분류는 덮어쓴다');

    // 확인함에서 사용자가 "취소"로 닫는 길
    const t2 = run(w, s.id);
    engineCancel(w, t2.id);
    assert.equal(sch(w, s.id).fail_streak, 2);
    retryTask(w.db, t2.id, undefined, 'user:cli');
    ask(w, t2.id);
    resolveInbox(w.db, pendingOf(w, t2.id).id, 'cancel', undefined, 'user:web');
    assert.equal(sch(w, s.id).fail_streak, 2);
    assert.equal(listed(w, s.id).last_result, 'cancelled');

    // 반대 순서: 사용자 손 취소 → 다시 실행 → 엔진 취소 = 이때 처음 센다
    const t3 = run(w, s.id);
    cancelTask(w.db, t3.id, '', 'user:cli');
    assert.equal(sch(w, s.id).fail_streak, 2);
    assert.equal(listed(w, s.id).last_result, 'cancelled');
    retryTask(w.db, t3.id, undefined, 'user:cli');
    engineCancel(w, t3.id);
    assert.equal(sch(w, s.id).fail_streak, 3);
    assert.equal(listed(w, s.id).last_result, 'failed');
  } finally {
    w.cleanup();
  }
});

test('확인 대기(needs_user)로 들어가기만 한 작업은 세지 않는다 — 한도 1이어도 꺼지지 않음', () => {
  const w = world();
  try {
    updateSettings(w.db, { schedule_fail_stop: 1 }, 'user:cli');
    const s = mk(w);
    const t1 = run(w, s.id);
    ask(w, t1.id);
    assert.equal(sch(w, s.id).fail_streak, 0);
    assert.equal(sch(w, s.id).enabled, 1);
    assert.equal(stopItems(w).length, 0);
    assert.equal(listed(w, s.id).last_result, 'needs_user');
  } finally {
    w.cleanup();
  }
});

test('사용자 손 취소는 세지 않음(cancelTask · 확인함 취소), 에이전트 이름표는 지금 규칙대로(사용자 몫은 거절 · 에이전트 몫은 셈) · 감독은 셈', () => {
  const w = world();
  try {
    updateSettings(w.db, { schedule_fail_stop: 0 }, 'user:cli');
    const s = mk(w);
    const t1 = run(w, s.id);
    cancelTask(w.db, t1.id, '', 'user:cli');
    assert.equal(sch(w, s.id).fail_streak, 0);
    assert.equal(listed(w, s.id).last_result, 'cancelled');

    const t2 = run(w, s.id);
    ask(w, t2.id); // 엔진 실패 → 확인 대기 → 사용자가 확인함에서 취소
    resolveInbox(w.db, pendingOf(w, t2.id).id, 'cancel', undefined, 'user:web');
    assert.equal(sch(w, s.id).fail_streak, 0);
    assert.equal(listed(w, s.id).last_result, 'cancelled');

    // 사용자 말 옮김(--on-behalf)도 사용자 결정이다.
    const t2b = run(w, s.id);
    ask(w, t2b.id, 'protected_paths');
    resolveInbox(w.db, pendingOf(w, t2b.id).id, 'cancel', undefined, AGENT_NOTE_ACTOR, { relayed_words: '취소해' });
    assert.equal(sch(w, s.id).fail_streak, 0);
    assert.equal(listed(w, s.id).last_result, 'cancelled');

    // 사용자 몫 요청이 걸린 작업: 에이전트 이름표는 두 길 다 거절(지금 규칙).
    const t3 = run(w, s.id);
    ask(w, t3.id, 'protected_paths');
    assert.throws(() => cancelTask(w.db, t3.id, '', AGENT_NOTE_ACTOR), (e: any) => e.code === 'user_owned');
    assert.throws(() => resolveInbox(w.db, pendingOf(w, t3.id).id, 'cancel', undefined, AGENT_NOTE_ACTOR), (e: any) => e.code === 'user_owned');
    assert.equal(sch(w, s.id).fail_streak, 0);

    // 에이전트 몫 요청: 에이전트가 취소로 닫으면 센다.
    const t4 = run(w, s.id);
    ask(w, t4.id, 'attempts_exhausted');
    resolveInbox(w.db, pendingOf(w, t4.id).id, 'cancel', undefined, AGENT_NOTE_ACTOR);
    assert.equal(sch(w, s.id).fail_streak, 1);
    assert.equal(listed(w, s.id).last_result, 'failed');

    // 감독이 취소로 닫아도 센다.
    const t5 = run(w, s.id);
    ask(w, t5.id, 'attempts_exhausted');
    resolveInbox(w.db, pendingOf(w, t5.id).id, 'cancel', undefined, 'supervisor:sup');
    assert.equal(sch(w, s.id).fail_streak, 2);
    // 확인 대기에 들어갔던 까닭을 마지막 실패 까닭에 싣는다.
    assert.match(sch(w, s.id).last_fail_reason, /시도 상한에 닿음/);
  } finally {
    w.cleanup();
  }
});

test('한도 3: 세 번째 실패에 꺼지고 확인함 항목 하나(이름 · N · 까닭), 넷째는 항목이 더 생기지 않는다', () => {
  const w = world();
  try {
    const s = mk(w, '밤 점검');
    const tasks = [run(w, s.id), run(w, s.id), run(w, s.id), run(w, s.id)];
    engineCancel(w, tasks[0]!.id);
    engineCancel(w, tasks[1]!.id);
    assert.equal(sch(w, s.id).enabled, 1);
    assert.equal(stopItems(w).length, 0);
    engineCancel(w, tasks[2]!.id, '시험이 계속 떨어짐');
    const r = sch(w, s.id);
    assert.equal(r.enabled, 0);
    assert.equal(r.next_run_at, null);
    assert.notEqual(r.auto_stopped_at, null);
    assert.equal(listed(w, s.id).auto_stopped, true);
    const items = stopItems(w);
    assert.equal(items.length, 1);
    assert.match(items[0].title, /밤 점검/);
    assert.match(items[0].title, /3번 연속 실패/);
    assert.match(items[0].title, /시험이 계속 떨어짐/);
    assert.deepEqual(JSON.parse(items[0].options).map((o: any) => o.id), ['enable', 'keep_off']);
    assert.equal(listEvents(w.db, { limit: 500 }).filter((e: any) => e.type === 'schedule.auto_stopped').length, 1);
    // 넷째 실패: 실패 수는 따라가지만 항목은 더 생기지 않는다.
    engineCancel(w, tasks[3]!.id);
    assert.equal(sch(w, s.id).fail_streak, 4);
    assert.equal(stopItems(w).length, 1);
    // 몫: 에이전트(지금 에이전트가 iris schedule on을 할 수 있다).
    assert.equal(inboxOwner({ kind: SCHEDULE_AUTO_STOPPED_KIND, title: 'x' }).owner, 'agent');
    // 보기: 선택지마다 이어서 하는 일
    const v = viewInbox(w.db, listInbox(w.db, { id: items[0].id })[0]!);
    assert.match(v.options.find((o: any) => o.id === 'enable').next.text, /다시 켭니다/);
  } finally {
    w.cleanup();
  }
});

test('"다시 켜기" → 켜짐 · 0부터 · 다음 시각 다시, "꺼 둔 채로" → 그대로', () => {
  const w = world();
  try {
    updateSettings(w.db, { schedule_fail_stop: 1 }, 'user:cli');
    const s = mk(w);
    engineCancel(w, run(w, s.id).id);
    assert.equal(sch(w, s.id).enabled, 0);
    const keep = stopItems(w)[0];
    const r1 = resolveInbox(w.db, keep.id, 'keep_off', undefined, AGENT_NOTE_ACTOR);
    assert.match(r1.outcome, /꺼 둔/);
    assert.equal(sch(w, s.id).enabled, 0);
    assert.equal(sch(w, s.id).fail_streak, 1);

    // 다시 멈춤을 만들기 위해 손으로 켰다가 또 실패
    setScheduleEnabled(w.db, s.id, true, 'user:cli', T0);
    engineCancel(w, run(w, s.id).id);
    const item = w.db.get("SELECT * FROM inbox WHERE kind = ? AND status = 'pending'", SCHEDULE_AUTO_STOPPED_KIND)!;
    const r2 = resolveInbox(w.db, item.id, 'enable', undefined, 'user:web');
    assert.match(r2.outcome, /다시 켬/);
    const after = sch(w, s.id);
    assert.equal(after.enabled, 1);
    assert.equal(after.fail_streak, 0);
    assert.equal(after.auto_stopped_at, null);
    assert.notEqual(after.next_run_at, null);
  } finally {
    w.cleanup();
  }
});

test('손으로 켜면 0부터 · 자동 멈춤 표시를 지우고 열린 자동 멈춤 항목을 닫는다(해결자는 켠 사람)', () => {
  const w = world();
  try {
    updateSettings(w.db, { schedule_fail_stop: 2 }, 'user:cli');
    const s = mk(w);
    engineCancel(w, run(w, s.id).id);
    engineCancel(w, run(w, s.id).id);
    assert.equal(sch(w, s.id).enabled, 0);
    setScheduleEnabled(w.db, s.id, true, 'user:cli', T0 + 5);
    const r = sch(w, s.id);
    assert.equal(r.enabled, 1);
    assert.equal(r.fail_streak, 0);
    assert.equal(r.auto_stopped_at, null);
    assert.equal(r.next_run_at, nextRun('@every 1h', T0 + 5));
    const item = stopItems(w)[0];
    assert.equal(item.status, 'resolved');
    assert.equal(item.resolved_by, 'user:cli');
    assert.equal(item.resolution, 'enable');
  } finally {
    w.cleanup();
  }
});

test('schedule_fail_stop = 0: 세기는 그대로, 멈추지 않음 — 네 번 뒤 4, 켜진 채, 항목 없음, 완료 한 번이면 0', () => {
  const w = world();
  try {
    updateSettings(w.db, { schedule_fail_stop: 0 }, 'user:cli');
    const s = mk(w);
    for (let i = 0; i < 4; i++) engineCancel(w, run(w, s.id).id);
    assert.equal(sch(w, s.id).fail_streak, 4);
    assert.equal(sch(w, s.id).enabled, 1);
    assert.equal(stopItems(w).length, 0);
    done(w, run(w, s.id).id);
    assert.equal(sch(w, s.id).fail_streak, 0);
  } finally {
    w.cleanup();
  }
});

test('예약이 없는 작업 · 지워진 예약의 작업은 아무 일 없이 끝난다', () => {
  const w = world();
  try {
    const s = mk(w);
    const t = run(w, s.id);
    w.db.run('PRAGMA foreign_keys = OFF');
    w.db.run('DELETE FROM schedules WHERE id = ?', s.id);
    engineCancel(w, t.id);
    assert.equal(w.db.get('SELECT status FROM tasks WHERE id = ?', t.id)!.status, 'cancelled');
  } finally {
    w.cleanup();
  }
});

test('사용자 이름표의 취소는 사유 · 메모가 "[에이전트]"로 시작해도 사용자 손 취소 — 세지 않고 멈추지 않음(cancelTask · 확인함 두 길)', () => {
  const w = world();
  try {
    updateSettings(w.db, { schedule_fail_stop: 1 }, 'user:cli');
    const s = mk(w);
    const t1 = run(w, s.id);
    cancelTask(w.db, t1.id, '[에이전트] 필요 없어짐', 'user:cli');
    assert.equal(sch(w, s.id).fail_streak, 0);
    assert.equal(sch(w, s.id).enabled, 1);
    assert.equal(flagsOf(w, t1.id).schedule_cancel, 'user');
    assert.equal(listed(w, s.id).last_result, 'cancelled');

    const t2 = run(w, s.id);
    ask(w, t2.id);
    resolveInbox(w.db, pendingOf(w, t2.id).id, 'cancel', '[에이전트] 그만 돌려도 됨', 'user:web');
    assert.equal(sch(w, s.id).fail_streak, 0);
    assert.equal(sch(w, s.id).enabled, 1);
    assert.equal(flagsOf(w, t2.id).schedule_cancel, 'user');
    assert.equal(stopItems(w).length, 0);
  } finally {
    w.cleanup();
  }
});
