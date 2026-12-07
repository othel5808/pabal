// 예약 운영 1/4: 지금 실행 · 고치기 · 한 번만 · 목록 값 (코어). 시각은 모두 인자로 넣는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import { addProfile } from '../src/core/config.ts';
import {
  addSchedule, updateSchedule, runScheduleNow, listSchedules, fireDueSchedules, setScheduleEnabled,
  nextRun, parseScheduleAt, scheduleLastResult,
} from '../src/core/schedules.ts';
import { listEvents } from '../src/core/events.ts';

const T0 = new Date(2026, 11, 7, 10, 0, 0).getTime();
const H = 3_600_000;

const tasksOf = (w: ReturnType<typeof world>, id: string) => w.db.all('SELECT * FROM tasks WHERE schedule_id = ? ORDER BY created_at, rowid', id);
const row = (w: ReturnType<typeof world>, id: string) => w.db.get('SELECT * FROM schedules WHERE id = ?', id)!;
const eventsOf = (w: ReturnType<typeof world>, type: string) => listEvents(w.db, { limit: 500 }).filter((e: any) => e.type === type);

test('지금 실행: 작업이 생기고 다음 시각 · 주기는 그대로, 꺼진 예약도 되고, 같은 시각이면 멱등', () => {
  const w = world();
  try {
    const s = addSchedule(w.db, { name: '점검', project: 'demo', title: '점검', body: '본문', cron: '@every 1h' }, 't', T0);
    const r1 = runScheduleNow(w.db, '점검', 'user:test', T0 + 10);
    assert.equal(r1.duplicate, false);
    assert.equal(r1.task.schedule_id, s.id);
    assert.equal(r1.task.title, '점검');
    assert.equal(r1.task.body, '본문');
    const after = row(w, s.id);
    assert.equal(after.next_run_at, s.next_run_at);
    assert.equal(after.cron, '@every 1h');
    assert.equal(after.last_run_at, T0 + 10, '목록의 마지막 실행이 이 작업을 가리킨다');
    assert.equal(runScheduleNow(w.db, '점검', 'user:test', T0 + 10).duplicate, true);
    assert.equal(tasksOf(w, s.id).length, 1);
    assert.equal(eventsOf(w, 'schedule.run_now').length, 1);

    setScheduleEnabled(w.db, '점검', false, 't', T0 + 20);
    const r2 = runScheduleNow(w.db, s.id, 'user:test', T0 + 30);
    assert.equal(r2.duplicate, false);
    assert.equal(row(w, s.id).enabled, 0);
    assert.equal(row(w, s.id).next_run_at, null);
    assert.equal(tasksOf(w, s.id).length, 2);
    // 지금 실행의 멱등키는 정시 발화의 것과 겹치지 않는다.
    assert.notEqual(r1.task.idem_key, `sched:${s.id}:${s.next_run_at}`);
  } finally {
    w.cleanup();
  }
});

test('고치기: 준 칸만 바뀌고, 주기를 바꾸면 새 주기로 다시 잡고, 더하기와 같은 검사를 지난다', () => {
  const w = world();
  try {
    const s = addSchedule(w.db, { name: '점검', project: 'demo', title: '점검', body: '본문', cron: '@every 1h' }, 't', T0);
    addSchedule(w.db, { name: '다른 것', project: 'demo', title: '다른 것', cron: '@every 1h' }, 't', T0);
    const u1 = updateSchedule(w.db, '점검', { title: '새 제목' }, 'user:test', T0 + 5);
    assert.equal(u1.title, '새 제목');
    assert.equal(u1.body, '본문');
    assert.equal(u1.name, '점검');
    assert.equal(u1.cron, '@every 1h');
    assert.equal(u1.next_run_at, s.next_run_at, '주기를 안 바꾸면 다음 시각 그대로');

    const u2 = updateSchedule(w.db, s.id, { cron: '@every 2h' }, 'user:test', T0 + 7);
    assert.equal(u2.cron, '@every 2h');
    assert.equal(u2.next_run_at, nextRun('@every 2h', T0 + 7));

    assert.throws(() => updateSchedule(w.db, s.id, { cron: '61 * * * *' }, 't', T0), /범위/);
    assert.throws(() => updateSchedule(w.db, s.id, { name: '다른 것' }, 't', T0), /같은 이름/);
    assert.throws(() => updateSchedule(w.db, s.id, { title: '한 줄\n두 줄' }, 't', T0), (e: any) => e.code === 'bad_schedule');
    assert.throws(() => updateSchedule(w.db, s.id, { name: '  ' }, 't', T0), /이름이 비어/);
    assert.throws(() => updateSchedule(w.db, s.id, { project: '없는 것' }, 't', T0));
    const same = updateSchedule(w.db, s.id, { name: '점검', body: '바뀐 본문' }, 't', T0);
    assert.equal(same.name, '점검');
    assert.equal(same.body, '바뀐 본문');

    const p2 = addProfile(w.db, { name: 'worker2', runner: 'fake', account: w.account.id }, 'test');
    assert.equal(updateSchedule(w.db, s.id, { profile: 'worker2' }, 't', T0).profile_id, p2.id);

    // 꺼진 예약은 주기를 바꿔도 다음 시각을 잡지 않는다.
    setScheduleEnabled(w.db, s.id, false, 't', T0);
    assert.equal(updateSchedule(w.db, s.id, { cron: '@every 3h' }, 't', T0).next_run_at, null);
    assert.ok(eventsOf(w, 'schedule.updated').length >= 4);
  } finally {
    w.cleanup();
  }
});

test('더하기: 기존 검사 그대로(빈 이름 · 여러 줄 제목 · 중복 · 잘못된 cron)', () => {
  const w = world();
  try {
    addSchedule(w.db, { name: '점검', project: 'demo', title: '점검', cron: '@every 1h' }, 't', T0);
    assert.throws(() => addSchedule(w.db, { name: '', project: 'demo', title: 'x', cron: '@every 1h' }, 't', T0), /이름이 비어/);
    assert.throws(() => addSchedule(w.db, { name: 'a', project: 'demo', title: 'x\ny', cron: '@every 1h' }, 't', T0), (e: any) => e.code === 'bad_schedule');
    assert.throws(() => addSchedule(w.db, { name: '점검', project: 'demo', title: 'x', cron: '@every 1h' }, 't', T0), /같은 이름/);
    assert.throws(() => addSchedule(w.db, { name: 'b', project: 'demo', title: 'x', cron: 'nope' }, 't', T0), (e: any) => e.code === 'bad_cron');
  } finally {
    w.cleanup();
  }
});

test('한 번만(once): 한 번 발화한 뒤 꺼지고 줄은 남으며, 다음 발화에서 작업이 더 생기지 않는다', () => {
  const w = world();
  try {
    const s = addSchedule(w.db, { name: '한 번', project: 'demo', title: '한 번', cron: '@every 1h', once: true }, 't', T0);
    assert.equal(s.once, 1);
    assert.equal(s.next_run_at, T0 + H);
    assert.equal(fireDueSchedules(w.db, T0 + H), 1);
    const r = row(w, s.id);
    assert.equal(r.enabled, 0);
    assert.equal(r.next_run_at, null);
    assert.equal(r.last_run_at, T0 + H);
    assert.equal(fireDueSchedules(w.db, T0 + 5 * H), 0);
    assert.equal(tasksOf(w, s.id).length, 1);
    // 다시 켜면 cron으로 다음 한 번을 잡는다.
    setScheduleEnabled(w.db, s.id, true, 't', T0 + 6 * H);
    assert.equal(row(w, s.id).next_run_at, T0 + 7 * H);
  } finally {
    w.cleanup();
  }
});

test('한 번만(at): 그 시각에 한 번 돌고 꺼지며, 지난 시각은 거절하고, 다시 켤 때 cron이 없으면 거절한다', () => {
  const w = world();
  try {
    assert.throws(() => addSchedule(w.db, { name: '지난', project: 'demo', title: 'x', at: T0 - 1 }, 't', T0), (e: any) => e.code === 'bad_schedule');
    const at = T0 + 2 * H + 123;
    const s = addSchedule(w.db, { name: '그때', project: 'demo', title: '그때', at }, 't', T0);
    assert.equal(s.once, 1);
    assert.equal(s.next_run_at, at);
    assert.equal(s.run_at, at);
    assert.equal(s.cron, '');
    // 시각 전에 켜기를 다시 해도 그 시각이 그대로다.
    setScheduleEnabled(w.db, s.id, true, 't', T0 + H);
    assert.equal(row(w, s.id).next_run_at, at);
    assert.equal(fireDueSchedules(w.db, at - 1), 0);
    assert.equal(fireDueSchedules(w.db, at), 1);
    assert.equal(row(w, s.id).enabled, 0);
    assert.equal(row(w, s.id).next_run_at, null);
    assert.equal(fireDueSchedules(w.db, at + 10 * H), 0);
    assert.equal(tasksOf(w, s.id).length, 1);
    assert.throws(() => setScheduleEnabled(w.db, s.id, true, 't', at + H), (e: any) => e.code === 'bad_schedule');
    assert.equal(row(w, s.id).enabled, 0);
    // 끄기는 언제든 된다.
    setScheduleEnabled(w.db, s.id, false, 't', at + H);
    // 지금 실행은 꺼진 at 예약에도 된다.
    assert.equal(runScheduleNow(w.db, s.id, 't', at + 2 * H).duplicate, false);

    // at과 cron을 같이 주면: 그 시각에 한 번, 지난 뒤 다시 켜면 cron의 다음 시각.
    const s2 = addSchedule(w.db, { name: '그때2', project: 'demo', title: 'x', at, cron: '@every 1h' }, 't', T0);
    assert.equal(s2.next_run_at, at);
    fireDueSchedules(w.db, at);
    setScheduleEnabled(w.db, s2.id, true, 't', at + 5 * H);
    assert.equal(row(w, s2.id).next_run_at, at + 6 * H);
  } finally {
    w.cleanup();
  }
});

test('--at 글 해석: "YYYY-MM-DD HH:MM"(현지), 오늘 · 내일, 시각 없으면 거절', () => {
  assert.equal(parseScheduleAt('2026-12-08 09:30', T0), new Date(2026, 11, 8, 9, 30, 0).getTime());
  assert.equal(parseScheduleAt('2026-12-08T09:30', T0), new Date(2026, 11, 8, 9, 30, 0).getTime());
  assert.equal(parseScheduleAt('내일 7:05', T0), new Date(2026, 11, 8, 7, 5, 0).getTime());
  assert.throws(() => parseScheduleAt('2026-12-08', T0), (e: any) => e.code === 'bad_at');
  assert.throws(() => parseScheduleAt('아무때나', T0), (e: any) => e.code === 'bad_at');
  assert.throws(() => parseScheduleAt('2026-12-08 25:00', T0), (e: any) => e.code === 'bad_at');
});

test('목록: 마지막 결과(없음 · 진행 중 · 확인 대기 · 완료 · 취소)와 새 칸 값 — 확인 대기는 실패가 아니다', () => {
  const w = world();
  try {
    const s = addSchedule(w.db, { name: '점검', project: 'demo', title: '점검', cron: '@every 1h' }, 't', T0);
    const get = () => listSchedules(w.db).find((r) => r.id === s.id)!;
    let r = get();
    assert.equal(r.last_task_id, null);
    assert.equal(r.last_task_status, null);
    assert.equal(r.last_result, null);
    assert.equal(r.fail_streak, 0);
    assert.equal(r.auto_stopped, false);
    assert.equal(r.auto_stopped_at, null);
    assert.equal(r.next_run_at, T0 + H);
    assert.equal(r.project_name, 'demo', '기존 칸은 그대로');

    const t1 = runScheduleNow(w.db, s.id, 't', T0 + 1).task;
    r = get();
    assert.equal(r.last_task_id, t1.id);
    assert.equal(r.last_task_status, 'queued');
    assert.equal(r.last_result, 'running');

    const set = (st: string) => w.db.run('UPDATE tasks SET status = ? WHERE id = ?', st, t1.id);
    for (const [st, want] of [['running', 'running'], ['waiting', 'running'], ['needs_user', 'needs_user'], ['done', 'done'], ['cancelled', 'cancelled']] as const) {
      set(st);
      assert.equal(get().last_result, want, st);
    }
    set('needs_user');
    assert.notEqual(get().last_result, 'failed', '확인 대기(needs_user)는 실패로 보이지 않는다');

    // 더 나중 작업이 마지막이 된다(같은 시각에 만들어져도).
    const t2 = runScheduleNow(w.db, s.id, 't', T0 + 2).task;
    assert.equal(get().last_task_id, t2.id);
    assert.equal(get().last_result, 'running');

    assert.equal(scheduleLastResult(null), null);
    assert.equal(scheduleLastResult({ status: 'planned' }), 'running');
  } finally {
    w.cleanup();
  }
});

test('앞 실행이 안 끝났을 때(지금 동작): 다음 시각에 새 작업을 겹쳐 만든다', () => {
  const w = world();
  try {
    const s = addSchedule(w.db, { name: '점검', project: 'demo', title: '점검', cron: '@every 1h' }, 't', T0);
    assert.equal(fireDueSchedules(w.db, T0 + H), 1);
    const first = tasksOf(w, s.id)[0]!;
    w.db.run("UPDATE tasks SET status = 'running' WHERE id = ?", first.id);
    assert.equal(fireDueSchedules(w.db, T0 + 2 * H), 1);
    const all = tasksOf(w, s.id);
    assert.equal(all.length, 2);
    assert.equal(all[0]!.status, 'running');
    assert.equal(all[1]!.status, 'queued');
    assert.equal(eventsOf(w, 'schedule.skipped').length, 0);
  } finally {
    w.cleanup();
  }
});

test('같은 회차의 작업이 이미 있어 말없이 건너뛰던 길은 schedule.skipped 사건을 남긴다', () => {
  const w = world();
  try {
    const s = addSchedule(w.db, { name: '점검', project: 'demo', title: '점검', cron: '@every 1h' }, 't', T0);
    // 크래시로 작업은 만들어졌는데 다음 시각 갱신이 남지 않은 경우를 흉내낸다.
    runScheduleNow(w.db, s.id, 't', T0);
    w.db.run('UPDATE tasks SET idem_key = ? WHERE schedule_id = ?', `sched:${s.id}:${s.next_run_at}`, s.id);
    assert.equal(fireDueSchedules(w.db, T0 + H), 0);
    const ev = eventsOf(w, 'schedule.skipped');
    assert.equal(ev.length, 1);
    assert.match(ev[0].message, /점검/);
    assert.equal(tasksOf(w, s.id).length, 1);
  } finally {
    w.cleanup();
  }
});
