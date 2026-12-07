// 일정: 정해진 시각에 작업을 큐에 넣는다. 실행은 큐가 맡는다.
import type { Db, Row } from './db.ts';
import { IrisError, newId, now, parseJson } from './util.ts';
import { emit } from './events.ts';
import { resolveRef } from './config.ts';
import { createTask, assertOneLineTitle, addInbox } from './tasks.ts';
import { getSettings } from './settings.ts';
import { SCHEDULE_AUTO_STOPPED_OPTIONS, scheduleAutoStoppedTitle } from './inbox-view.ts';
import { parseDue } from './todos.ts';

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

/**
 * 마지막 실행의 결과를 말로. Iris에서 끝난 상태는 done · cancelled 둘뿐이고 needs_user는 끝이 아니라 사용자 확인 대기다
 * (다시 실행 · 되돌리기로 이어질 수 있다) — 그래서 실패로 보이지 않는다.
 * cancelled는 작업 flags의 "마지막 취소의 분류"(SCHEDULE_CANCEL_FLAG)만 보고 가른다: failure면 'failed', 그 밖(user · 표시 없음)은 'cancelled'.
 * "이미 셈" 표시(SCHEDULE_COUNTED_FLAG)는 읽지 않는다 — 엔진 취소로 세어진 뒤 다시 실행되어 사용자가 손으로 취소한 작업은 'cancelled'다.
 */
export type ScheduleLastResult = 'done' | 'failed' | 'cancelled' | 'needs_user' | 'running' | null;
export function scheduleLastResult(task: Row | null | undefined): ScheduleLastResult {
  if (!task) return null;
  switch (task.status) {
    case 'done': return 'done';
    case 'cancelled': {
      const flags = typeof task.flags === 'string' ? parseJson<Row>(task.flags, {}) : (task.flags ?? {});
      return flags[SCHEDULE_CANCEL_FLAG] === 'failure' ? 'failed' : 'cancelled';
    }
    case 'needs_user': return 'needs_user';
    default: return 'running'; // queued · running · waiting · planned
  }
}

export function listSchedules(db: Db): Row[] {
  const rows = db.all(
    `SELECT s.*, p.name AS project_name, pr.name AS profile_name FROM schedules s
     JOIN projects p ON p.id = s.project_id LEFT JOIN profiles pr ON pr.id = s.profile_id ORDER BY s.created_at`,
  );
  for (const r of rows) {
    const last = db.get('SELECT * FROM tasks WHERE schedule_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1', r.id);
    r.last_task_id = last?.id ?? null;
    r.last_task_status = last?.status ?? null;
    r.last_result = scheduleLastResult(last);
    r.auto_stopped = r.auto_stopped_at != null;
  }
  return rows;
}

interface ScheduleFields { name: string; project: string; profile: string | null; title: string; body: string; cron: string }

/** 더하기 · 고치기가 함께 지나는 검사. selfId는 이름 중복에서 뺄 자기 자신. cron이 빈 글이면(at 예약) 해석하지 않는다. */
function checkScheduleFields(db: Db, s: ScheduleFields, selfId: string | null): { name: string; projectId: string; profileId: string | null; title: string; body: string; cron: string } {
  if (!s.name?.trim()) throw new IrisError('bad_schedule', '일정 이름이 비어 있습니다.');
  if (!s.title?.trim()) throw new IrisError('bad_schedule', '만들 작업의 제목이 비어 있습니다.');
  // 발화할 때마다 createTask에서 거부되어 schedule.failed가 나지 않게, 저장하기 전에 같은 검사로 막는다.
  assertOneLineTitle(s.title, 'bad_schedule'); // trim 전의 원래 제목 — 앞뒤의 줄바꿈도 거부한다.
  if (db.get('SELECT 1 FROM schedules WHERE name = ? AND id IS NOT ?', s.name.trim(), selfId)) throw new IrisError('duplicate', `같은 이름의 일정이 이미 있습니다: ${s.name}`, 409);
  const project = resolveRef(db, 'projects', s.project, '프로젝트');
  const profileId = s.profile ? resolveRef(db, 'profiles', s.profile, '프로필').id : null;
  if (!profileId && !project.default_profile_id) throw new IrisError('no_assignee', '담당 프로필이 없습니다. --profile 을 주거나 프로젝트에 기본 프로필을 지정하세요.');
  const cron = (s.cron ?? '').trim();
  if (cron) parseCron(cron);
  return { name: s.name.trim(), projectId: project.id, profileId, title: s.title.trim(), body: s.body ?? '', cron };
}

/**
 * 일정 더하기. once면 한 번 발화하고 저절로 꺼진다. at(밀리초 시각)을 주면 그 시각에 한 번(once로 본다) —
 * 그때 cron은 없어도 되고(빈 글로 저장), 주면 다시 켤 때 그 시각이 지났으면 cron으로 다음 시각을 잡는다.
 */
export function addSchedule(db: Db, s: { name: string; project: string; profile?: string | null; title: string; body?: string; cron?: string; once?: boolean; at?: number | null }, actor: string, clock = now()): Row {
  const hasAt = s.at !== undefined && s.at !== null;
  if (hasAt && (!Number.isFinite(s.at) || (s.at as number) <= clock)) throw new IrisError('bad_schedule', '한 번 돌릴 시각(--at)이 이미 지났습니다.');
  const f = checkScheduleFields(db, { name: s.name, project: s.project, profile: s.profile ?? null, title: s.title, body: s.body ?? '', cron: s.cron ?? '' }, null);
  if (!hasAt && !f.cron) parseCron(''); // 주기도 시각도 없으면 기존과 같은 bad_cron 오류
  const once = hasAt || Boolean(s.once);
  const next = hasAt ? (s.at as number) : nextRun(f.cron, clock);
  const id = newId('sch');
  db.run(
    'INSERT INTO schedules (id, name, project_id, profile_id, title, body, cron, next_run_at, created_at, once, run_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    id, f.name, f.projectId, f.profileId, f.title, f.body, f.cron, next, clock, once ? 1 : 0, hasAt ? s.at : null,
  );
  const when = hasAt ? `한 번 ${new Date(s.at as number).toLocaleString()}` : once ? `한 번 ${f.cron}` : f.cron;
  emit(db, { type: 'schedule.added', actor, project_id: f.projectId, message: `일정 추가: ${f.name} (${when})`, data: { schedule_id: id } });
  return db.get('SELECT * FROM schedules WHERE id = ?', id)!;
}

export interface SchedulePatch { name?: string; cron?: string; project?: string; profile?: string | null; title?: string; body?: string }

/** 일정 고치기: 준 칸만 바꾼다. 주기를 바꾸고 켜져 있으면 다음 시각을 새 주기로 다시 잡는다(아직 오지 않은 --at 시각은 그대로). profile에 null · 빈 글을 주면 프로젝트 기본 프로필로 돌아간다. */
export function updateSchedule(db: Db, ref: string, patch: SchedulePatch, actor: string, at = now()): Row {
  const s = resolveRef(db, 'schedules', ref, '일정');
  if (patch.cron !== undefined && !String(patch.cron).trim()) parseCron(''); // 주기를 비우지 못한다(bad_cron)
  const f = checkScheduleFields(db, {
    name: patch.name ?? s.name,
    project: patch.project ?? s.project_id,
    profile: patch.profile !== undefined ? (patch.profile || null) : s.profile_id,
    title: patch.title ?? s.title,
    body: patch.body ?? s.body,
    cron: patch.cron ?? s.cron,
  }, s.id);
  const changed = (Object.keys(patch) as (keyof SchedulePatch)[]).filter((k) => patch[k] !== undefined);
  const cronChanged = f.cron !== s.cron;
  const pendingAt = s.run_at != null && s.run_at > at;
  const next = cronChanged && s.enabled && !pendingAt ? nextRun(f.cron, at) : s.next_run_at;
  db.run(
    'UPDATE schedules SET name = ?, project_id = ?, profile_id = ?, title = ?, body = ?, cron = ?, next_run_at = ? WHERE id = ?',
    f.name, f.projectId, f.profileId, f.title, f.body, f.cron, next, s.id,
  );
  emit(db, { type: 'schedule.updated', actor, project_id: f.projectId, message: `일정 ${f.name} 고침: ${changed.join(', ') || '바뀐 것 없음'}`, data: { schedule_id: s.id, fields: changed } });
  return db.get('SELECT * FROM schedules WHERE id = ?', s.id)!;
}

/**
 * 켜기 · 끄기. 한 번만(once) 예약을 다시 켜면: 아직 오지 않은 --at 시각이 있으면 그 시각, 아니면 cron의 다음 시각에 한 번 더.
 * cron이 없는(--at만 준) 예약이 그 시각이 지난 뒤면 거절한다.
 */
export function setScheduleEnabled(db: Db, ref: string, enabled: boolean, actor: string, at = now()): void {
  const s = resolveRef(db, 'schedules', ref, '일정');
  let next: number | null = null;
  if (enabled) {
    if (s.run_at != null && s.run_at > at) next = s.run_at;
    else if (s.cron) next = nextRun(s.cron, at);
    else throw new IrisError('bad_schedule', `일정 ${s.name}은(는) 한 번 돌릴 시각이 이미 지났고 주기(cron)가 없어 다시 켤 수 없습니다. 주기를 주거나(schedule set --cron) 새로 더하세요.`);
  }
  db.tx(() => {
    if (!enabled) db.run('UPDATE schedules SET enabled = 0, next_run_at = NULL WHERE id = ?', s.id);
    else {
      // 다시 켜면 0부터: 연속 실패 수 · 자동 멈춤 표시를 지우고, 열린 자동 멈춤 확인함 항목을 켠 사람 이름으로 닫는다.
      db.run('UPDATE schedules SET enabled = 1, next_run_at = ?, fail_streak = 0, auto_stopped_at = NULL WHERE id = ?', next, s.id);
      db.run(
        "UPDATE inbox SET status = 'resolved', resolution = 'enable', resolved_by = ?, resolved_at = ?, outcome = ? WHERE dedupe_key = ? AND status = 'pending'",
        actor, now(), '예약을 다시 켬(확인함 밖에서) — 연속 실패 수 0부터', autoStopKey(s.id),
      );
    }
    const reset = enabled && (s.fail_streak > 0 || s.auto_stopped_at != null) ? ' · 연속 실패 수 0부터' : '';
    emit(db, { type: 'schedule.updated', actor, project_id: s.project_id, message: `일정 ${s.name} → ${enabled ? '켜짐' : '꺼짐'}${reset}`, data: { schedule_id: s.id } });
  });
}

// ───────────────────────── 연속 실패 세기 · 자동 멈춤 ─────────────────────────

/** 확인함 종류: 예약이 연속 실패로 자동으로 멈춤(몫 표 inbox-owner.ts, 글 · 선택지 inbox-view.ts, 처리 effects.ts). */
export const SCHEDULE_AUTO_STOPPED_KIND = 'schedule_auto_stopped';
/** 작업 flags — "이미 셈": 이 작업의 실패를 예약의 연속 실패 수에 이미 넣었다(두 번 세지 않기 위한 것뿐, 한 번 붙으면 그대로). */
export const SCHEDULE_COUNTED_FLAG = 'schedule_counted';
/** 작업 flags — "마지막 취소의 분류": 'failure'(실패로 셈) | 'user'(사용자 손 취소). 취소로 끝날 때마다 덮어쓴다. 목록의 결과는 이것만 본다. */
export const SCHEDULE_CANCEL_FLAG = 'schedule_cancel';

const autoStopKey = (scheduleId: string) => `${SCHEDULE_AUTO_STOPPED_KIND}:${scheduleId}`;
const oneLine = (s: unknown, n: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/**
 * 예약이 만든 작업이 끝났을 때(done · cancelled로 들어갈 때만 — tasks.ts transition이 같은 트랜잭션에서 부른다).
 * before는 전이 전의 작업(inflateTask를 거친 것). needs_user(확인 대기)는 끝이 아니라 여기로 오지 않는다.
 * - done → 연속 실패 수 0.
 * - cancelled: 사용자 손 취소(userCancel)면 분류만 'user'로 남기고 세지 않는다. 아니면 분류 'failure', 아직 세지 않은 작업이면 +1 하고 "이미 셈"을 붙인다.
 *   마지막 실패 까닭은 확인 대기에서 취소됐으면 확인 대기에 들어간 까닭(+ 취소 까닭), 아니면 취소 까닭.
 * - 세기는 설정과 상관없이 늘 한다. 설정 schedule_fail_stop(N > 0)에 닿고 예약이 켜져 있으면 끄고, 사건 schedule.auto_stopped와 확인함 항목을 남긴다.
 */
export function noteScheduleTaskOutcome(db: Db, before: Row, to: 'done' | 'cancelled', actor: string, reason: string, opts: { userCancel?: boolean } = {}, at = now()): void {
  if (!before.schedule_id) return;
  const s = db.get('SELECT * FROM schedules WHERE id = ?', before.schedule_id);
  if (!s) return;
  if (to === 'done') {
    if (s.fail_streak) db.run('UPDATE schedules SET fail_streak = 0 WHERE id = ?', s.id);
    return;
  }
  const flags = parseJson<Row>(db.get('SELECT flags FROM tasks WHERE id = ?', before.id)?.flags, {});
  const userCancel = Boolean(opts.userCancel);
  const counted = Boolean(flags[SCHEDULE_COUNTED_FLAG]);
  db.run('UPDATE tasks SET flags = ? WHERE id = ?', JSON.stringify({ ...flags, [SCHEDULE_CANCEL_FLAG]: userCancel ? 'user' : 'failure', ...(userCancel ? {} : { [SCHEDULE_COUNTED_FLAG]: true }) }), before.id);
  if (userCancel || counted) return;
  const why = oneLine(before.status === 'needs_user' && before.status_reason ? `${before.status_reason} (취소: ${reason})` : reason, 300);
  const streak = Number(s.fail_streak ?? 0) + 1;
  db.run('UPDATE schedules SET fail_streak = ?, last_fail_reason = ? WHERE id = ?', streak, why, s.id);
  const limit = getSettings(db).schedule_fail_stop;
  if (!(limit > 0 && streak >= limit && s.enabled)) return;
  db.run('UPDATE schedules SET enabled = 0, next_run_at = NULL, auto_stopped_at = ? WHERE id = ?', at, s.id);
  emit(db, {
    type: 'schedule.auto_stopped', actor: 'engine', project_id: s.project_id, task_id: before.id,
    message: `일정 ${s.name} 자동 멈춤: ${streak}번 연속 실패(한도 ${limit}) — 마지막 실패 까닭 ${oneLine(why, 120)}`,
    data: { schedule_id: s.id, fail_streak: streak, limit, task_id: before.id, cancelled_by: actor },
  });
  addInbox(db, {
    kind: 'schedule_auto_stopped', project_id: s.project_id,
    payload: { schedule_id: s.id, name: s.name, fail_streak: streak, limit, reason: why, task_id: before.id },
    title: scheduleAutoStoppedTitle(s.name, streak, why),
    body: [
      `예약 ${s.name}(${s.id})이 만든 작업이 ${streak}번 연속 실패로 끝나 예약을 껐습니다(설정 schedule_fail_stop = ${limit}, 0이면 멈추지 않음).`,
      `마지막으로 실패한 작업: ${before.id} — ${oneLine(before.title, 80)}`,
      `마지막 실패 까닭: ${why || '(기록 없음)'}`,
      '사용자가 손으로 취소한 작업은 실패로 세지 않습니다. 다시 켜면 연속 실패 수를 0부터 셉니다.',
    ].join('\n'),
    options: SCHEDULE_AUTO_STOPPED_OPTIONS,
    dedupe_key: autoStopKey(s.id),
  }, 'engine');
}

export function removeSchedule(db: Db, ref: string, actor: string): void {
  const s = resolveRef(db, 'schedules', ref, '일정');
  db.run('DELETE FROM schedules WHERE id = ?', s.id);
  emit(db, { type: 'schedule.removed', actor, project_id: s.project_id, message: `일정 삭제: ${s.name}`, data: { schedule_id: s.id } });
}

/**
 * 지금 실행: 그 일정의 내용으로 작업 하나를 지금 만든다. 다음 실행 시각 · 주기 · 켜짐은 건드리지 않는다(한 번만 예약도 소모하지 않는다).
 * 꺼진 일정도 된다. last_run_at은 이 시각으로 — 목록의 마지막 실행이 이 작업을 가리키게. 멱등키 sched:<id>:now:<at>.
 */
export function runScheduleNow(db: Db, ref: string, actor: string, at = now()): { task: Row; duplicate: boolean } {
  const s = resolveRef(db, 'schedules', ref, '일정');
  const { task, duplicate } = createTask(db, { project: s.project_id, profile: s.profile_id, title: s.title, body: s.body, key: `sched:${s.id}:now:${at}`, schedule_id: s.id }, `schedule:${s.name}`);
  if (!duplicate) {
    db.run('UPDATE schedules SET last_run_at = ? WHERE id = ?', at, s.id);
    emit(db, { type: 'schedule.run_now', actor, project_id: s.project_id, task_id: task.id, message: `일정 ${s.name} 지금 실행 → ${task.id}`, data: { schedule_id: s.id, task_id: task.id } });
  }
  return { task, duplicate };
}

/** "--at <때>" 글 → 밀리초 시각(현지 시간). 할 일의 기한 해석(parseDue)을 그대로 쓰되 시각(HH:MM)을 꼭 받는다. */
export function parseScheduleAt(text: string, at = now()): number {
  const bad = () => new IrisError('bad_at', `시각을 알아볼 수 없습니다: ${text}. "2026-12-08 09:30"(또는 "오늘" · "내일" 뒤에 시각) 꼴로 적으세요.`);
  let due;
  try {
    due = parseDue(text, at);
  } catch {
    throw bad();
  }
  if (!due || !due.time) throw bad();
  const [y, mo, d] = due.date.split('-').map(Number);
  const [h, mi] = due.time.split(':').map(Number);
  return new Date(y!, mo! - 1, d!, h!, mi!, 0, 0).getTime();
}

/**
 * 실행 시각이 된 일정을 작업으로 만든다. 다음 실행 시각을 먼저 갱신하고(크래시 후 중복 방지),
 * 작업은 일정×시각을 멱등키로 만든다. 꺼져 있던 동안 밀린 회차는 한 번만 실행한다.
 * 앞 작업이 아직 끝나지 않았어도 회차마다 새 작업을 만든다(겹쳐 만들기 — 지금 동작).
 * 한 번만(once) 일정은 발화하면 끈다(지우지 않는다). 같은 회차의 작업이 이미 있으면 건너뛰고 schedule.skipped를 남긴다.
 */
export function fireDueSchedules(db: Db, at = now()): number {
  let fired = 0;
  for (const s of db.all('SELECT * FROM schedules WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?', at)) {
    const slot = s.next_run_at as number;
    if (s.once) db.run('UPDATE schedules SET enabled = 0, next_run_at = NULL, last_run_at = ? WHERE id = ?', at, s.id);
    else db.run('UPDATE schedules SET next_run_at = ?, last_run_at = ? WHERE id = ?', nextRun(s.cron, at), at, s.id);
    try {
      const { task, duplicate } = createTask(db, { project: s.project_id, profile: s.profile_id, title: s.title, body: s.body, key: `sched:${s.id}:${slot}`, schedule_id: s.id }, `schedule:${s.name}`);
      if (!duplicate) fired++;
      else emit(db, { type: 'schedule.skipped', actor: 'engine', project_id: s.project_id, task_id: task.id, message: `일정 ${s.name} 이번 회차 건너뜀: 같은 회차의 작업이 이미 있음(${task.id})`, data: { schedule_id: s.id, slot, task_id: task.id } });
    } catch (e) {
      emit(db, { type: 'schedule.failed', actor: 'engine', project_id: s.project_id, message: `일정 ${s.name} 작업 생성 실패: ${(e as Error).message}`, data: { schedule_id: s.id } });
    }
  }
  return fired;
}
