// 작업 하나 세우기 · 이어 가기 · 돌고 있지 않은 작업의 작업자 바꾸기(작업 t_pcrt3491을 나눈 1/4 — 코어). 여기 함수는 DB만 다룬다.
// 실제로 도는 실행을 끊는 것, 이어 가는 실행에 사정 글을 붙이는 것, 작업자가 바뀌면 앞 대화를 잇지 않는 것은 엔진(2/4)이 이 모듈의 표시를 읽어 한다.
//
// 담는 곳(src/core/db.ts 마지막 마이그레이션): tasks.pause(JSON, 세운 동안만) · tasks.pause_seq(세움 횟수, 늘기만 함).
// 상태 값(STATUSES)은 새로 만들지 않는다 — 큐 전체 멈춤(src/core/queue-pause.ts)과 같은 방식이다.
//   - 도는 작업을 세우면 같은 단계의 대기열(queued)로 돌린다(검증 · 리뷰 중이면 이어 갈 때 그 단계를 처음부터). 반영(merge)이 도는 중이면 거절한다.
//   - 시작 전 작업(예정 · 대기열 · 계정 대기 · 확인 필요)은 상태를 그대로 두고 세움 칸만 채운다.
//   - 작업 폴더 · 브랜치 · 커밋 · 시도 횟수 · 리뷰 회차는 건드리지 않는다. 파일을 지우거나 되돌리는 일은 하지 않는다.
// 세운 동안: 시작하지 않는다(taskStartBlock), running이 아니라 동시 실행 수를 차지하지 않는다, 겹침 상대 · 검증 차례로 세지 않는다(overlap.ts · blockers.ts),
//   iris wait의 idle에서 "돌 것"으로 치지 않는다(wait.ts), 조용한 실행 경고를 열지 않는다(quiet-run.ts). 취소는 그대로 된다(끝나면 세움 칸을 비운다 — tasks.ts transition).
// 권한은 큐 전체 멈춤과 같다(사용자 · 에이전트 모두). 누가 했는지는 사건(task.paused · task.resumed · task.reassigned)의 처리자로 남는다.
import type { Db, Row } from './db.ts';
import { IrisError, fmtTime, now, parseJson } from './util.ts';
import { emit } from './events.ts';
import { inboxResolver } from './decisions.ts';
import { resolveRef } from './config.ts';
import { assertRunnerModel } from './models.ts';
import { getTask, transition, setTaskFields, addComment, assertWorkerProfile, reassignWorker, taskDetail, TASK_STATUS_KO } from './tasks.ts';
import { queueState, QUEUE_PAUSED_MARK } from './queue-pause.ts';
import { QUIET_KIND } from './quiet-run.ts';

/** 세우는 까닭 글의 상한(글자). 큐 멈춤 사유와 같은 값. */
export const PAUSE_REASON_MAX = 500;
/** 상태 사유 · 서 있는 까닭의 머리. */
export const TASK_PAUSED_MARK = '세워 둠';
/** 도는 실행을 끊고 세웠다 이어 갈 때, 앞 대화를 잇지 못하는 새 실행의 지시 앞에 붙일 사정 글(엔진 2/4가 takeRunHints로 꺼낸다). */
export const PAUSE_RESUME_NOTE = '세웠다 이어 감 — 작업 폴더에 남은 것부터 확인';

export interface TaskPauseInfo {
  /** 세운 시각(ms). */
  since: number;
  /** 처리자 이름표(user:cli · ext-agent:cli 등). */
  actor: string;
  /** 사람이 읽는 처리자(사용자(CLI) · 에이전트 등). */
  actor_label: string;
  reason: string | null;
  /** 세울 때의 상태 · 단계(도는 작업이었으면 running). */
  status: string;
  stage: string;
}

const actorLabel = (actor: string): string => inboxResolver(actor, null)?.label ?? actor;
const STAGE_KO: Record<string, string> = { work: '작업', verify: '검증', review: '리뷰', merge: '반영' };

/** 작업 행(getTask의 객체 또는 DB의 JSON 글)에서 세움 정보를 읽는다. 세워 두지 않았으면 null. CLI · 웹 · 서 있는 까닭이 쓴다. */
export function taskPauseInfo(task: { pause?: unknown }): TaskPauseInfo | null {
  const p = typeof task.pause === 'string' ? parseJson<Row | null>(task.pause, null) : (task.pause as Row | null | undefined) ?? null;
  if (!p || typeof p !== 'object') return null;
  const actor = String(p.actor ?? '');
  return { since: Number(p.since ?? 0), actor, actor_label: actorLabel(actor), reason: typeof p.reason === 'string' && p.reason ? p.reason : null, status: String(p.status ?? ''), stage: String(p.stage ?? '') };
}

export function isTaskPaused(task: { pause?: unknown }): boolean {
  return taskPauseInfo(task) !== null;
}

/** "세워 둠 — <누가> <언제> · <까닭>" 한 줄(작업 id는 넣지 않는다). */
export function pauseLine(p: TaskPauseInfo): string {
  return `${TASK_PAUSED_MARK} — ${p.actor_label} ${fmtTime(p.since).slice(5, 16)}${p.reason ? ` · ${p.reason}` : ''}`;
}

function checkReason(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw new IrisError('bad_value', '세우는 까닭(reason)은 글이어야 합니다.');
  const t = v.replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (t.length > PAUSE_REASON_MAX) throw new IrisError('bad_value', `세우는 까닭은 ${PAUSE_REASON_MAX}자까지입니다(받은 글 ${t.length}자).`);
  return t;
}

function assertOpen(t: Row, what: string): void {
  if (t.status === 'done' || t.status === 'cancelled') throw new IrisError('task_closed', `이미 끝난 작업이라 ${what}(${TASK_STATUS_KO[t.status]}).`, 409);
}

/**
 * 작업 하나를 세운다. 끝남 · 취소 · 이미 세움은 거절한다. 반영(merge) 실행이 도는 중이면 거절한다 — 반영은 짧고, 중간에 끊으면 기준 브랜치가 어중간하게 남을 수 있다.
 * 도는 작업은 같은 단계의 대기열로 돌리고(엔진이 다음 틱에 그 실행을 끊는다), 시작 전 작업은 상태를 그대로 둔다. 열려 있던 조용한 실행 경고는 닫는다.
 */
export function pauseTask(db: Db, id: string, o: { actor: string; reason?: unknown; now?: number }): Row {
  const reason = checkReason(o.reason);
  return db.tx(() => {
    const t = getTask(db, id);
    assertOpen(t, '세우지 않습니다');
    const was = taskPauseInfo(t);
    if (was) throw new IrisError('already_paused', `이미 세워 둔 작업입니다 — ${pauseLine(was)}. 이어 가기: iris task resume ${id}`, 409);
    if (t.status === 'running' && t.stage === 'merge') throw new IrisError('merging', '반영 중이라 세우지 않습니다 — 끝난 뒤 다시 하세요.', 409);
    const since = o.now ?? now();
    const pause = { since, actor: o.actor, reason, status: t.status, stage: t.stage };
    const label = `${TASK_PAUSED_MARK} — ${actorLabel(o.actor)}${reason ? ` · ${reason}` : ''}`;
    const set = { pause: JSON.stringify(pause), pause_seq: (t.pause_seq ?? 0) + 1 };
    if (t.status === 'running') {
      // 같은 단계의 대기열로 — 이어 가면 그 단계를 처음부터 한다. 시도 횟수 · 리뷰 회차 · 작업 폴더는 그대로.
      transition(db, id, { status: 'queued', stage: t.stage, reason: label, actor: o.actor, from: ['running'], set });
    } else setTaskFields(db, id, set);
    const quiet = db.run("UPDATE inbox SET status = 'resolved', resolution = 'task_paused', resolved_by = ?, resolved_at = ?, outcome = '작업을 세워 저절로 닫음' WHERE task_id = ? AND kind = ? AND status = 'pending'", o.actor, now(), id, QUIET_KIND).changes;
    emit(db, {
      type: 'task.paused', actor: o.actor, task_id: id, project_id: t.project_id,
      message: `작업 세움 — ${actorLabel(o.actor)}${reason ? ` · 까닭: ${reason}` : ''}. ${t.status === 'running' ? `${STAGE_KO[t.stage] ?? t.stage} 실행을 멈추고 대기열에 세워 둡니다(이어 가면 이 단계를 처음부터)` : `${TASK_STATUS_KO[t.status] ?? t.status} 상태 그대로, 이어 가기 전까지 시작하지 않습니다`}`,
      data: { since, reason, from: { status: t.status, stage: t.stage }, pause_seq: set.pause_seq, ...(quiet ? { quiet_closed: quiet } : {}) },
    });
    return getTask(db, id);
  });
}

/**
 * 세운 작업을 이어 간다: 세움 칸을 비워 세운 단계부터 다시 대기열에 선다. 시도 횟수 · 리뷰 회차 · 세움 횟수는 그대로다.
 * 앞 실행이 아직 끝나지 않았어도(엔진이 끊기 전) 받는다 — 끊고 끝난 뒤 새 실행을 시작하는 순서는 엔진이 지킨다.
 * note는 task say와 같은 길(코멘트)로 다음 작업 실행에 실린다. 도는 실행을 끊고 세웠던 것이면 사정 글 표시(flags.pause_resumed)를 남긴다.
 */
export function resumeTask(db: Db, id: string, o: { actor: string; note?: string | null }): Row {
  return db.tx(() => {
    const t = getTask(db, id);
    assertOpen(t, '이어 갈 것이 없습니다');
    const p = taskPauseInfo(t);
    if (!p) throw new IrisError('not_paused', `세워 둔 작업이 아닙니다(지금: ${TASK_STATUS_KO[t.status] ?? t.status}). 세우기: iris task pause ${id}`, 409);
    if (o.note?.trim()) addComment(db, id, o.note, o.actor);
    const set: Row = { pause: null };
    if (p.status === 'running') set.flags = JSON.stringify({ ...t.flags, pause_resumed: true });
    if (t.status === 'queued') set.status_reason = `이어 감 — ${actorLabel(o.actor)}${t.stage !== 'work' ? ` · ${STAGE_KO[t.stage] ?? t.stage} 단계부터` : ''}`;
    setTaskFields(db, id, set);
    const q = queueState(db);
    emit(db, {
      type: 'task.resumed', actor: o.actor, task_id: id, project_id: t.project_id,
      message: `작업 이어 감 — ${actorLabel(o.actor)}${o.note?.trim() ? ' · 추가 지시 있음' : ''}. ${TASK_STATUS_KO[t.status] ?? t.status}(${STAGE_KO[t.stage] ?? t.stage})부터${q.paused ? ` · ${QUEUE_PAUSED_MARK} 중이라 큐를 재개한 뒤 시작합니다` : ''}`,
      data: { paused: { since: p.since, actor: p.actor, reason: p.reason, status: p.status, stage: p.stage }, note: Boolean(o.note?.trim()), queue_paused: q.paused },
    });
    return getTask(db, id);
  });
}

/**
 * 돌고 있지 않은 작업(예정 · 대기열 · 계정 대기 · 확인 필요 · 세운 것)의 작업자 · 모델을 바꾼다(다음 실행부터, 한 작업씩).
 * profile을 주지 않으면 지금 프로필. model: undefined면 같은 프로필일 때 지금 모델 · 다른 프로필이면 그 프로필의 모델, 'none' · 빈 값이면 지움.
 * 검사는 기존 것을 탄다: 프로필이 있는지(resolveRef), 검토자 · 감독과의 독립(assertWorkerProfile), 모델을 그 실행기에서 쓸 수 있는지(assertRunnerModel — 모양 · 실행기에서 확인된 목록, 프로필에 적힌 이력은 근거로 보지 않음).
 * 바뀌면 세움 횟수를 늘리고(엔진이 혹시 도는 앞 실행을 끊게) 앞 대화를 잇지 않는다는 표시(flags.worker_changed)를 남긴다.
 */
export function reassignTask(db: Db, id: string, o: { actor: string; profile?: string | null; model?: string | null }): { task: Row; changed: boolean } {
  const hasProfile = typeof o.profile === 'string' && o.profile.trim() !== '';
  if (!hasProfile && o.model === undefined) throw new IrisError('bad_args', '바꿀 것이 없습니다 — 프로필(--profile) 또는 모델(--model)을 주세요.');
  return db.tx(() => {
    const t = getTask(db, id);
    if (t.status === 'done' || t.status === 'cancelled') throw new IrisError('task_closed', `이미 끝난 작업이라 작업자를 바꾸지 않습니다(${TASK_STATUS_KO[t.status]}).`, 409);
    if (t.status === 'running') throw new IrisError('task_running', `실행 중인 작업이라 작업자를 바꾸지 않습니다 — 먼저 세우세요: iris task pause ${id}`, 409);
    const project = db.get('SELECT * FROM projects WHERE id = ?', t.project_id);
    if (!project) throw new IrisError('not_found', '프로젝트를 찾을 수 없습니다.', 404);
    const profile = hasProfile ? resolveRef(db, 'profiles', String(o.profile).trim(), '프로필') : resolveRef(db, 'profiles', t.profile_id, '프로필');
    assertWorkerProfile(project, profile);
    let model: string | null;
    if (o.model === undefined) model = profile.id === t.profile_id ? (t.model ?? null) : null;
    else {
      const m = String(o.model ?? '').trim();
      model = !m || m === 'none' ? null : assertRunnerModel(db, profile, m);
    }
    const what = reassignWorker(db, t, profile, model, o.actor, {
      via: '작업 고침에서',
      set: { pause_seq: (t.pause_seq ?? 0) + 1, flags: JSON.stringify({ ...t.flags, worker_changed: true }) },
    });
    return { task: getTask(db, id), changed: what !== '' };
  });
}

/** 작업 응답(CLI --json · API)에 붙일 세움 정보: pause_info = 사람이 읽는 처리자까지 든 TaskPauseInfo, 세워 두지 않았으면 null(3/4 — CLI · API). */
export function withPauseInfo<T extends { pause?: unknown }>(t: T): T & { pause_info: TaskPauseInfo | null } {
  return { ...t, pause_info: taskPauseInfo(t) };
}

export interface ReassignRecord {
  at: number;
  actor: string;
  actor_label: string;
  /** 부른 곳(작업 고침에서 · 확인 요청에서). */
  via: string | null;
  inbox_id: string | null;
  from: { profile_id: string; profile_name: string | null; model: string | null };
  to: { profile_id: string; profile_name: string | null; model: string | null };
}

/** 작업자 바꾸기 전 · 뒤의 기록(사건 task.reassigned에서, 오래된 것부터). task show · 웹 작업 상세가 쓴다. */
export function reassignHistory(db: Db, taskId: string): ReassignRecord[] {
  const names = new Map(db.all<{ id: string; name: string }>('SELECT id, name FROM profiles').map((p) => [p.id, p.name]));
  const side = (x: unknown) => {
    const r = (x && typeof x === 'object' ? x : {}) as Row;
    const id = String(r.profile_id ?? '');
    return { profile_id: id, profile_name: names.get(id) ?? null, model: typeof r.model === 'string' ? r.model : null };
  };
  return db.all("SELECT ts, actor, data FROM events WHERE task_id = ? AND type = 'task.reassigned' ORDER BY id", taskId).map((e) => {
    const d = parseJson<Row>(e.data, {});
    return {
      at: Number(e.ts), actor: String(e.actor), actor_label: actorLabel(String(e.actor)),
      via: typeof d.via === 'string' ? d.via : d.inbox_id ? '확인 요청에서' : null, inbox_id: typeof d.inbox_id === 'string' ? d.inbox_id : null,
      from: side(d.from), to: side(d.to),
    };
  });
}

/** 작업 상세(taskDetail) + 세움 정보(pause_info) + 작업자 바꾸기 기록(reassigns). iris task show --json · GET /api/tasks/:id가 같은 꼴을 쓴다. */
export function taskDetailView(db: Db, id: string): Row {
  const d = taskDetail(db, id);
  return { ...withPauseInfo(d), reassigns: reassignHistory(db, d.id) };
}

/** 작업자 바꾸기 한 줄: "<전>(<모델>) → <뒤>(<모델>)". */
export function reassignLine(r: ReassignRecord): string {
  const one = (s: ReassignRecord['from']) => `${s.profile_name ?? s.profile_id}${s.model ? `(${s.model})` : ''}`;
  return `${one(r.from)} → ${one(r.to)}`;
}

/**
 * 엔진이 대기열 작업을 시작해도 되는가(세움 · 큐 멈춤만 본다 — 앞 작업 · 겹침 · 차례 · 동시 수는 엔진의 기존 판정).
 * 둘 다 걸려 있으면 세움을 먼저 돌려준다(이어 가도 큐 멈춤이 남는다). 걸린 것이 없으면 null.
 */
export function taskStartBlock(db: Db, id: string): { kind: 'task_paused' | 'queue_paused'; text: string } | null {
  const row = db.get<{ pause: string | null }>('SELECT pause FROM tasks WHERE id = ?', id);
  const p = row ? taskPauseInfo(row) : null;
  if (p) return { kind: 'task_paused', text: `${pauseLine(p)} · 이어 가기: iris task resume ${id}` };
  const q = queueState(db);
  if (q.paused) return { kind: 'queue_paused', text: `${QUEUE_PAUSED_MARK} — ${q.actor_label ?? '?'}${q.reason ? ` · ${q.reason}` : ''}` };
  return null;
}

/**
 * 엔진이 새 실행을 시작할 때 한 번 꺼내 쓰는 표시(꺼내면 지운다).
 * resume_note: 도는 실행을 끊고 세웠다 이어 간 것 — 앞 대화를 잇지 못하면 지시 앞에 붙일 사정 글. fresh_session: 작업자가 바뀌어 앞 대화를 잇지 않는다.
 */
export function takeRunHints(db: Db, id: string): { resume_note: string | null; fresh_session: boolean } {
  return db.tx(() => {
    const t = getTask(db, id);
    const resumed = t.flags?.pause_resumed === true;
    const fresh = t.flags?.worker_changed === true;
    if (resumed || fresh) {
      const { pause_resumed: _a, worker_changed: _b, ...rest } = t.flags ?? {};
      setTaskFields(db, id, { flags: JSON.stringify(rest) });
    }
    return { resume_note: resumed ? PAUSE_RESUME_NOTE : null, fresh_session: fresh };
  });
}
