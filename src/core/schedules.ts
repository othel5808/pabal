// 일정: 정해진 시각에 작업을 큐에 넣는다. 실행은 큐가 맡는다.
import type { Db, Row } from './db.ts';
import { IrisError, newId, now } from './util.ts';
import { emit } from './events.ts';
import { resolveRef } from './config.ts';
import { createTask, assertOneLineTitle } from './tasks.ts';

interface CronSpec {
  every?: number;
  fields?: Set<number>[];
}

const RANGES: [number, number][] = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]];

/** 5칸 cron(분 시 일 월 요일) 또는 "@every 30m|2h|1d". 시각은 이 컴퓨터의 현지 시간이다. */
export function parseCron(expr: string): CronSpec {
  const e = expr.trim();
  const ev = /^@every\s+(\d+)\s*([mhd])$/.exec(e);
  if (ev) {
    const n = Number(ev[1]);
    if (n < 1) throw new IrisError('bad_cron', '주기는 1 이상이어야 합니다.');
    return { every: n * { m: 60_000, h: 3_600_000, d: 86_400_000 }[ev[2] as 'm' | 'h' | 'd'] };
  }
  const parts = e.split(/\s+/);
  if (parts.length !== 5) throw new IrisError('bad_cron', `cron 식은 "분 시 일 월 요일" 5칸 또는 "@every 30m" 형식이어야 합니다: ${expr}`);
  const fields = parts.map((part, i) => {
    const [lo, hi] = RANGES[i]!;
    const set = new Set<number>();
    for (const piece of part.split(',')) {
      const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(piece);
      if (!m) throw new IrisError('bad_cron', `cron 식을 읽을 수 없습니다: ${piece}`);
      const step = m[2] ? Number(m[2]) : 1;
      let a = lo;
      let b = hi;
      if (m[1] !== '*') {
        const [x, y] = m[1]!.split('-').map(Number);
        a = x!;
        b = y ?? (m[2] ? hi : x!);
      }
      if (i === 4 && a === 7) a = 0;
      if (i === 4 && b === 7) b = a === 0 ? 0 : 6;
      if (a < lo || b > hi || a > b || step < 1) throw new IrisError('bad_cron', `cron 값이 범위를 벗어났습니다: ${piece}`);
      for (let v = a; v <= b; v += step) set.add(v);
    }
    return set;
  });
  return { fields };
}

export function nextRun(expr: string, after: number): number {
  const spec = parseCron(expr);
  if (spec.every) return after + spec.every;
  const f = spec.fields!;
  const d = new Date(after);
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  for (let i = 0; i < 366 * 24 * 60; i++) {
    if (f[3]!.has(d.getMonth() + 1) && f[2]!.has(d.getDate()) && f[4]!.has(d.getDay()) && f[1]!.has(d.getHours()) && f[0]!.has(d.getMinutes())) return d.getTime();
    d.setMinutes(d.getMinutes() + 1);
  }
  throw new IrisError('bad_cron', `1년 안에 실행 시각이 없는 cron 식입니다: ${expr}`);
}

export function listSchedules(db: Db): Row[] {
  return db.all(
    `SELECT s.*, p.name AS project_name, pr.name AS profile_name FROM schedules s
     JOIN projects p ON p.id = s.project_id LEFT JOIN profiles pr ON pr.id = s.profile_id ORDER BY s.created_at`,
  );
}

export function addSchedule(db: Db, s: { name: string; project: string; profile?: string | null; title: string; body?: string; cron: string }, actor: string): Row {
  if (!s.name?.trim()) throw new IrisError('bad_schedule', '일정 이름이 비어 있습니다.');
  if (!s.title?.trim()) throw new IrisError('bad_schedule', '만들 작업의 제목이 비어 있습니다.');
  // 발화할 때마다 createTask에서 거부되어 schedule.failed가 나지 않게, 저장하기 전에 같은 검사로 막는다.
  assertOneLineTitle(s.title, 'bad_schedule'); // trim 전의 원래 제목 — 앞뒤의 줄바꿈도 거부한다.
  if (db.get('SELECT 1 FROM schedules WHERE name = ?', s.name.trim())) throw new IrisError('duplicate', `같은 이름의 일정이 이미 있습니다: ${s.name}`, 409);
  const project = resolveRef(db, 'projects', s.project, '프로젝트');
  const profileId = s.profile ? resolveRef(db, 'profiles', s.profile, '프로필').id : null;
  if (!profileId && !project.default_profile_id) throw new IrisError('no_assignee', '담당 프로필이 없습니다. --profile 을 주거나 프로젝트에 기본 프로필을 지정하세요.');
  const next = nextRun(s.cron, now());
  const id = newId('sch');
  db.run('INSERT INTO schedules (id, name, project_id, profile_id, title, body, cron, next_run_at, created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, s.name.trim(), project.id, profileId, s.title.trim(), s.body ?? '', s.cron.trim(), next, now());
  emit(db, { type: 'schedule.added', actor, project_id: project.id, message: `일정 추가: ${s.name} (${s.cron})`, data: { schedule_id: id } });
  return db.get('SELECT * FROM schedules WHERE id = ?', id)!;
}

export function setScheduleEnabled(db: Db, ref: string, enabled: boolean, actor: string): void {
  const s = resolveRef(db, 'schedules', ref, '일정');
  db.run('UPDATE schedules SET enabled = ?, next_run_at = ? WHERE id = ?', enabled ? 1 : 0, enabled ? nextRun(s.cron, now()) : null, s.id);
  emit(db, { type: 'schedule.updated', actor, project_id: s.project_id, message: `일정 ${s.name} → ${enabled ? '켜짐' : '꺼짐'}`, data: { schedule_id: s.id } });
}

export function removeSchedule(db: Db, ref: string, actor: string): void {
  const s = resolveRef(db, 'schedules', ref, '일정');
  db.run('DELETE FROM schedules WHERE id = ?', s.id);
  emit(db, { type: 'schedule.removed', actor, project_id: s.project_id, message: `일정 삭제: ${s.name}`, data: { schedule_id: s.id } });
}

/**
 * 실행 시각이 된 일정을 작업으로 만든다. 다음 실행 시각을 먼저 갱신하고(크래시 후 중복 방지),
 * 작업은 일정×시각을 멱등키로 만든다. 꺼져 있던 동안 밀린 회차는 한 번만 실행한다.
 */
export function fireDueSchedules(db: Db, at = now()): number {
  let fired = 0;
  for (const s of db.all('SELECT * FROM schedules WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?', at)) {
    const slot = s.next_run_at as number;
    db.run('UPDATE schedules SET next_run_at = ?, last_run_at = ? WHERE id = ?', nextRun(s.cron, at), at, s.id);
    try {
      const { duplicate } = createTask(db, { project: s.project_id, profile: s.profile_id, title: s.title, body: s.body, key: `sched:${s.id}:${slot}`, schedule_id: s.id }, `schedule:${s.name}`);
      if (!duplicate) fired++;
    } catch (e) {
      emit(db, { type: 'schedule.failed', actor: 'engine', project_id: s.project_id, message: `일정 ${s.name} 작업 생성 실패: ${(e as Error).message}`, data: { schedule_id: s.id } });
    }
  }
  return fired;
}
