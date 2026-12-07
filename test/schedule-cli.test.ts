// 예약 운영 3/4 CLI: iris schedule run · set · add --once/--at · list의 새 열.
// 서버를 띄우지 않는다(CLI는 데이터 홈의 DB에 바로 쓴다). 임시 데이터 홈, 밖으로 접속하지 않는다.
// 시각: 코어에 넣는 값은 인자로, CLI의 --at은 "내일 09:30"(늘 앞날)로 준다 — 시계를 기다리지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, type World } from './helpers.ts';
import { addSchedule, setScheduleEnabled, runScheduleNow } from '../src/core/schedules.ts';
import { transition } from '../src/core/tasks.ts';
import { listEvents } from '../src/core/events.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
const T0 = new Date(2026, 11, 7, 10, 0, 0).getTime();

function cli(w: World, args: string[]) {
  const env: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete env.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', w.db.home], { encoding: 'utf8', env, input: '' });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}
const sched = (w: World, name: string) => w.db.get('SELECT * FROM schedules WHERE name = ?', name)!;
const tasksOf = (w: World, id: string) => w.db.all('SELECT * FROM tasks WHERE schedule_id = ? ORDER BY created_at, rowid', id);

test('schedule run: 작업 하나를 지금 만들고 그 id를 보인다. 다음 시각 · 꺼짐은 그대로, 꺼진 예약도 된다', () => {
  const w = world();
  try {
    const s = addSchedule(w.db, { name: '점검', project: 'demo', title: '점검하기', cron: '@every 1h' }, 't', T0);
    const r = cli(w, ['schedule', 'run', '점검']);
    assert.equal(r.code, 0, r.out);
    const ts = tasksOf(w, s.id);
    assert.equal(ts.length, 1);
    assert.ok(r.out.includes(ts[0]!.id), `작업 id가 보여야 함\n${r.out}`);
    assert.equal(sched(w, '점검').next_run_at, s.next_run_at);
    assert.equal(listEvents(w.db, { limit: 50 }).find((e: any) => e.type === 'schedule.run_now')?.actor, 'user:cli');

    setScheduleEnabled(w.db, '점검', false, 't', T0);
    const j = cli(w, ['schedule', 'run', s.id, '--json']);
    assert.equal(j.code, 0, j.out);
    const body = JSON.parse(j.stdout);
    assert.equal(body.task.schedule_id, s.id);
    assert.equal(sched(w, '점검').enabled, 0);
    assert.equal(tasksOf(w, s.id).length, 2);

    const miss = cli(w, ['schedule', 'run']);
    assert.notEqual(miss.code, 0);
  } finally {
    w.cleanup();
  }
});

test('schedule set: 준 플래그만 바꾸고(빈 --body는 비우기), 제목은 자리 인자, 아무것도 안 주면 거절', () => {
  const w = world();
  try {
    const s = addSchedule(w.db, { name: '점검', project: 'demo', title: '점검하기', body: '본문', cron: '@every 1h' }, 't', T0);
    let r = cli(w, ['schedule', 'set', '점검', '새 제목']);
    assert.equal(r.code, 0, r.out);
    let row = sched(w, '점검');
    assert.equal(row.title, '새 제목');
    assert.equal(row.body, '본문', '안 준 본문은 그대로');
    assert.equal(row.cron, '@every 1h');
    assert.equal(row.next_run_at, s.next_run_at, '주기를 안 바꾸면 다음 시각 그대로');

    r = cli(w, ['schedule', 'set', '점검', '--body', '']);
    assert.equal(r.code, 0, r.out);
    row = sched(w, '점검');
    assert.equal(row.body, '', '빈 값을 주면 비운다');
    assert.equal(row.title, '새 제목');

    r = cli(w, ['schedule', 'set', '점검', '--cron', '0 3 * * *', '--name', '밤 점검', '--json']);
    assert.equal(r.code, 0, r.out);
    row = sched(w, '밤 점검');
    assert.equal(row.id, s.id);
    assert.equal(row.cron, '0 3 * * *');
    assert.equal(new Date(row.next_run_at).getHours(), 3, '새 주기로 다음 시각을 다시 잡는다');
    assert.equal(JSON.parse(r.stdout).cron, '0 3 * * *');

    const ev = listEvents(w.db, { limit: 50 }).filter((e: any) => e.type === 'schedule.updated');
    assert.equal(ev[0]!.actor, 'user:cli');

    assert.notEqual(cli(w, ['schedule', 'set', '밤 점검']).code, 0, '바꿀 것이 없으면 거절');
    const bad = cli(w, ['schedule', 'set', '밤 점검', '--cron', 'nope']);
    assert.notEqual(bad.code, 0);
    assert.equal(sched(w, '밤 점검').cron, '0 3 * * *', '검사에 걸리면 그대로');
  } finally {
    w.cleanup();
  }
});

test('schedule add --once · --at: 한 번만 예약을 만든다. --at은 해석한 시각을 다음 실행으로, 못 읽으면 거절', () => {
  const w = world();
  try {
    let r = cli(w, ['schedule', 'add', '--name', '한번', '--project', 'demo', '--cron', '@every 1h', '--once', '한 번 점검']);
    assert.equal(r.code, 0, r.out);
    assert.equal(sched(w, '한번').once, 1);
    assert.equal(sched(w, '한번').run_at, null);

    r = cli(w, ['schedule', 'add', '--name', '때', '--project', 'demo', '--at', '내일 09:30', '때 점검']);
    assert.equal(r.code, 0, r.out);
    const at = sched(w, '때');
    assert.equal(at.once, 1);
    assert.equal(at.cron, '');
    assert.ok(at.run_at > Date.now());
    assert.equal(at.next_run_at, at.run_at);
    const d = new Date(at.run_at);
    assert.deepEqual([d.getHours(), d.getMinutes()], [9, 30]);

    const bad = cli(w, ['schedule', 'add', '--name', '나쁨', '--project', 'demo', '--at', '언젠가', '점검']);
    assert.notEqual(bad.code, 0);
    assert.match(bad.out, /시각을 알아볼 수 없습니다/);
    assert.equal(w.db.get('SELECT 1 FROM schedules WHERE name = ?', '나쁨'), undefined);
  } finally {
    w.cleanup();
  }
});

test('schedule list: 마지막 결과 · 연속 실패 · 자동 멈춤 · 한 번만 · 다음 실행 열, --json은 코어 줄 그대로', () => {
  const w = world();
  try {
    addSchedule(w.db, { name: '없음', project: 'demo', title: '아직', cron: '@every 1h' }, 't', T0);
    addSchedule(w.db, { name: '완료', project: 'demo', title: '완료될 것', cron: '@every 1h' }, 't', T0);
    addSchedule(w.db, { name: '확인', project: 'demo', title: '확인 대기될 것', cron: '@every 1h', once: true }, 't', T0);
    const stop = addSchedule(w.db, { name: '멈춤', project: 'demo', title: '실패할 것', cron: '@every 1h' }, 't', T0);
    const t1 = runScheduleNow(w.db, '완료', 't', T0 + 1).task;
    transition(w.db, t1.id, { status: 'done', reason: '반영됨', actor: 'engine' });
    const t2 = runScheduleNow(w.db, '확인', 't', T0 + 2).task;
    transition(w.db, t2.id, { status: 'needs_user', reason: '검토 필요', actor: 'engine' });
    // 자동 멈춤 상태를 코어가 남기는 칸 그대로 만든다(세는 길은 2단계 시험이 본다).
    w.db.run('UPDATE schedules SET enabled = 0, next_run_at = NULL, fail_streak = 3, auto_stopped_at = ? WHERE id = ?', T0, stop.id);

    const r = cli(w, ['schedule', 'list']);
    assert.equal(r.code, 0, r.out);
    const header = r.out.split('\n')[0]!;
    for (const h of ['마지막 결과', '연속 실패', '다음 실행', '한 번']) assert.ok(header.includes(h), `머리에 ${h}\n${header}`);
    const line = (name: string) => r.out.split('\n').find((l) => l.includes(` ${name} `))!;
    assert.match(line('없음'), /없음.*\b0\b/);
    assert.match(line('완료'), /완료/);
    assert.match(line('확인'), /확인 대기/);
    assert.doesNotMatch(line('확인'), /실패\s/, '확인 대기를 실패로 보이지 않는다');
    assert.match(line('확인'), /한 번/);
    assert.match(line('멈춤'), /꺼짐 · 자동 멈춤/);
    assert.match(line('멈춤'), /\b3\b/);

    const j = cli(w, ['schedule', 'list', '--json']);
    const rows = JSON.parse(j.stdout);
    const m = rows.find((x: any) => x.name === '멈춤');
    assert.equal(m.auto_stopped, true);
    assert.equal(m.fail_streak, 3);
    assert.equal(rows.find((x: any) => x.name === '확인').last_result, 'needs_user');
    assert.equal(rows.find((x: any) => x.name === '완료').last_result, 'done');
  } finally {
    w.cleanup();
  }
});
