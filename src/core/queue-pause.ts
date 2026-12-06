// 큐 멈춤 · 재개(개선 후보 5 — B): 멈춘 동안 엔진은 큐 작업의 새 단계(작업 · 검증 · 리뷰 · 반영)를 시작하지 않는다.
// 이미 돌고 있는 실행은 끊지 않고 끝까지 가며, 끝난 뒤 다음 단계로 넘어가지 않고 대기열에 선다(작업 상태 값은 새로 만들지 않는다).
// 대화(chat) · 예약 실행의 대화 쪽 · 멈춤 감독 실행은 그대로 돈다 — 멈추는 것은 큐 작업 단계뿐이다.
// 상태는 yolo(src/core/yolo.ts)와 같은 방식으로 설정 queue_pause에 둔다: 돎 null(기본), 멈춤 { since, actor, reason }. DB에 남으므로 서버를 다시 띄워도 그대로다.
// 멈추고 재개하는 것은 사용자 · 에이전트 모두 한다(권한을 넓히는 것이 아니라 줄이는 쪽이다). 누가 했는지는 사건(queue.paused · queue.resumed)의 처리자로 남는다.
import type { Db } from './db.ts';
import { IrisError, fmtTime } from './util.ts';
import { emit } from './events.ts';
import { inboxResolver } from './decisions.ts';
import { getSettings, writeQueuePauseSetting } from './settings.ts';

/** 멈춤 사유 글의 상한(글자). 에이전트가 정한 값. */
export const QUEUE_PAUSE_REASON_MAX = 500;
/** 멈춘 동안 대기열에 선 작업의 사유 글 머리. */
export const QUEUE_PAUSED_MARK = '큐 멈춤';

export interface QueueState {
  /** 지금 멈춰 있는가. */
  paused: boolean;
  /** 멈춘 시각(ISO). 돌고 있으면 null. */
  since: string | null;
  /** 멈춘 처리자 이름표(user:cli · ext-agent:cli 등). 돌고 있으면 null. */
  actor: string | null;
  /** 사람이 읽는 처리자(사용자(CLI) · 에이전트 등). 돌고 있으면 null. */
  actor_label: string | null;
  /** 멈춘 사유. 없으면 null. */
  reason: string | null;
  /** 지금 돌고 있는 큐 작업 실행 수(상태 running). 멈춘 뒤에도 이것들은 끝까지 간다. */
  running: number;
}

export function isQueuePaused(db: Db): boolean {
  return getSettings(db).queue_pause !== null;
}

const actorLabel = (actor: string): string => inboxResolver(actor, null)?.label ?? actor;

export function queueState(db: Db): QueueState {
  const p = getSettings(db).queue_pause;
  const running = db.get<{ n: number }>("SELECT count(*) AS n FROM tasks WHERE status = 'running'")!.n;
  if (!p) return { paused: false, since: null, actor: null, actor_label: null, reason: null, running };
  return { paused: true, since: p.since, actor: p.actor, actor_label: actorLabel(p.actor), reason: p.reason, running };
}

function checkReason(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw new IrisError('bad_value', '멈춤 사유(reason)는 글이어야 합니다.');
  const t = v.trim();
  if (!t) return null;
  if (t.length > QUEUE_PAUSE_REASON_MAX) throw new IrisError('bad_value', `멈춤 사유는 ${QUEUE_PAUSE_REASON_MAX}자까지입니다(받은 글 ${t.length}자).`);
  return t;
}

/**
 * 큐를 멈춘다. 이미 멈춰 있으면 바꾸지 않고(처음 멈춘 사람 · 사유를 덮지 않는다) 사건도 남기지 않는다 — changed: false.
 * 사건 queue.paused는 여기 한곳에서 남긴다(CLI · 웹이 모두 지난다).
 */
export function pauseQueue(db: Db, o: { actor: string; reason?: unknown; now?: number }): QueueState & { changed: boolean } {
  const reason = checkReason(o.reason);
  return db.tx(() => {
    if (isQueuePaused(db)) return { ...queueState(db), changed: false };
    const since = new Date(o.now ?? Date.now()).toISOString();
    writeQueuePauseSetting(db, { since, actor: o.actor, reason });
    const running = queueState(db).running;
    emit(db, {
      type: 'queue.paused', actor: o.actor,
      message: `큐 멈춤 — ${actorLabel(o.actor)}${reason ? ` · 사유: ${reason}` : ''}. 새 단계를 시작하지 않습니다${running ? `(돌고 있는 실행 ${running}개는 끝까지 갑니다)` : ''}`,
      data: { since, reason, running },
    });
    return { ...queueState(db), changed: true };
  });
}

/** 큐를 다시 돌린다. 멈춰 있지 않으면 아무것도 바꾸지 않고 사건도 남기지 않는다 — changed: false. */
export function resumeQueue(db: Db, o: { actor: string }): QueueState & { changed: boolean } {
  return db.tx(() => {
    const was = getSettings(db).queue_pause;
    if (!was) return { ...queueState(db), changed: false };
    writeQueuePauseSetting(db, null);
    db.run('UPDATE tasks SET status_reason = substr(status_reason, ?) WHERE status_reason LIKE ?', MARK_PREFIX.length + 1, `${MARK_PREFIX}%`);
    emit(db, {
      type: 'queue.resumed', actor: o.actor,
      message: `큐 재개 — ${actorLabel(o.actor)}. 대기열의 작업이 다시 시작됩니다(${fmtTime(Date.parse(was.since)).slice(5, 16)}부터 멈춰 있었음)`,
      data: { since: was.since, paused_by: was.actor, reason: was.reason },
    });
    return { ...queueState(db), changed: true };
  });
}

const MARK_PREFIX = `${QUEUE_PAUSED_MARK} · `;

/**
 * 멈춘 동안 대기열에 선 작업의 사유 글 앞에 "큐 멈춤 · "을 붙인다(상태 값은 그대로 — 대기열). 엔진 틱이 부른다.
 * 붙일 것이 없으면 쓰기 잠금을 잡지 않는다. 재개하면 resumeQueue가 떼어 낸다.
 */
export function markPausedQueued(db: Db): void {
  const like = `${MARK_PREFIX}%`;
  if (!db.get("SELECT 1 FROM tasks WHERE status = 'queued' AND status_reason NOT LIKE ? LIMIT 1", like)) return;
  // 멈춤 확인과 사유 갱신을 한 쓰기 트랜잭션에서 한다 — 부른 쪽이 "멈춤"을 읽은 뒤 다른 프로세스가 재개했으면 붙이지 않는다.
  db.tx(() => {
    if (!isQueuePaused(db)) return;
    db.run("UPDATE tasks SET status_reason = ? || status_reason WHERE status = 'queued' AND status_reason NOT LIKE ?", MARK_PREFIX, like);
  });
}

/** "큐 멈춤 — <누가> <언제> <사유>" 한 줄. 돌고 있으면 null — 출력에 아무것도 더하지 않는다(status · doctor · task list · queue status). */
export function queueHeadLine(db: Db): string | null {
  const q = queueState(db);
  if (!q.paused) return null;
  return `${QUEUE_PAUSED_MARK} — ${q.actor_label} ${fmtTime(Date.parse(q.since!)).slice(5, 16)}${q.reason ? ` · ${q.reason}` : ''} · 돌고 있는 실행 ${q.running}개 · 재개: iris queue resume`;
}
