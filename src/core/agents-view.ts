// /agents에 보일 목록: 이 대화(와 그 아래 하위 대화)에서 나온 것을 모은다. 보기만 한다 — 멈추기 · 지우기는 없다.
// - 하위 대화 · 위임 · 검토: sessions.parent_id를 따라 손자까지(위임은 여러 겹으로 이어질 수 있다).
// - 올린 큐 작업 · 예약: 대화 에이전트는 제안만 올리고(inbox.session_id), 사용자가 승인하면 effects.ts가 만들며
//   사건 task.proposed_approved(task_id, data.session_id) · schedule.proposed_approved(data.schedule_id · data.session_id)를 남긴다.
//   승인된 것은 그 사건으로 찾아 작업 · 예약 표의 지금 상태를, 승인 전 · 거절된 제안은 확인함 항목으로 보인다.
//   본문 꼬리의 "(대화 …에서 제안됨)" 글은 보지 않는다.
// - 도는 백그라운드 실행: procs 표의 status = 'running'. 명령 글은 싣지 않고 프로그램 이름만 보인다(procTitle) — 인자에 든 비밀값을 무늬로 다 가릴 수 없다.
// 웹 입력칸과 iris chat이 같이 쓴다(줄 만들기는 sessionAgentLines).
import type { Db } from './db.ts';
import { fmtTime, SECRET_RE } from './util.ts';
import { TASK_STATUS_KO } from './tasks.ts';

export type SessionAgentKind = 'sub' | 'review' | 'task' | 'schedule' | 'task_proposal' | 'schedule_proposal' | 'proc';

export interface SessionAgentItem {
  kind: SessionAgentKind;
  id: string;
  title: string;
  /**
   * sub · review: 대화 상태(idle · running · waiting_approval · waiting_account · error).
   * task: 작업 상태(tasks.status), 지워졌으면 deleted. schedule: enabled · disabled · deleted.
   * task_proposal · schedule_proposal: pending(승인 기다림) · rejected(거절됨). proc: running.
   */
  status: string;
  startedAt: number | null;
  lastActivityAt: number | null;
  /** 이 항목을 낸 대화(이 대화 또는 그 아래 하위 대화). */
  sessionId: string;
  /** 하위 대화의 깊이(1 = 바로 아래). 다른 종류는 0. */
  depth: number;
  /** sub: 하위 에이전트 감시(src/agent/sub-watch.ts)가 멈췄으면 그 까닭(stall 진전 없음 · max 시간 상한). 그 밖은 null. */
  stopReason?: 'stall' | 'max' | null;
  /** sub: 감시가 본 마지막 진전 시각과 그 뒤 지난 시간(ms). 감시가 없던 대화는 null. */
  lastProgressAt?: number | null;
  sinceProgressMs?: number | null;
}

export const AGENTS_NONE = '이 대화에서 도는 것이 없습니다';

interface TreeNode { id: string; depth: number }

/** 이 대화와 그 아래 하위 대화 전체(앞 순서: 부모 다음에 그 자식들, 같은 부모 아래는 만든 순). */
function sessionTree(db: Db, sessionId: string): TreeNode[] {
  const out: TreeNode[] = [];
  const walk = (id: string, depth: number) => {
    out.push({ id, depth });
    if (depth > 50) return;
    for (const c of db.all('SELECT id FROM sessions WHERE parent_id = ? ORDER BY created_at, rowid', id)) walk(String(c.id), depth + 1);
  };
  walk(sessionId, 0);
  return out;
}

/** 있는 시각 가운데 가장 늦은 것. 하나도 없으면 null. */
const latest = (...ts: (number | null | undefined)[]): number | null => {
  const xs = ts.filter((t): t is number => typeof t === 'number');
  return xs.length ? Math.max(...xs) : null;
};

const marks = (n: number) => Array(n).fill('?').join(',');

/**
 * 백그라운드 실행의 보이는 이름: 명령의 프로그램 이름(앞의 `이름=값` 환경 변수 · `env`는 건너뛰고, 경로는 뺀 끝 이름)만.
 * 인자가 있으면 뒤에 " …"를 붙인다. 인자 · 환경 변수 값에는 비밀값이 무늬 없이 들 수 있어(`--password x`, 머리글, 주소 속 비밀번호) 싣지 않는다.
 * 이름은 확실히 안전하게 읽힐 때만 싣는다 — 명령에 따옴표 · 역슬래시 · $ · 백틱 · 셸 연산자가 있거나(빈칸 자르기가 셸과 달라진다),
 * 건너뛴 뒤의 첫 낱말이 '-'로 시작하거나, 이름이 짧은 [A-Za-z0-9._+-] 글이 아니거나, 비밀값처럼 보이면 «가림».
 */
export function procTitle(command: string): string {
  const tokens = command.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return '';
  let i = 0;
  while (i < tokens.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i]!) || tokens[i] === 'env')) i++;
  const more = i < tokens.length - 1 ? ' …' : '';
  const hidden = `«가림»${tokens.length > 1 ? ' …' : ''}`;
  if (i >= tokens.length) return '«가림»';
  if (/['"\\$`;&|()<>]/.test(command)) return hidden;
  const raw = tokens[i]!;
  if (raw.startsWith('-')) return hidden;
  const name = raw.slice(raw.lastIndexOf('/') + 1);
  if (!/^[A-Za-z0-9._+-]{1,40}$/.test(name) || SECRET_RE.test(name)) return hidden;
  return name + more;
}

const STOP_STATUS = { stall: 'stalled', max: 'timed_out' } as const;

export function listSessionAgents(db: Db, sessionId: string, at: number = Date.now()): SessionAgentItem[] {
  const tree = sessionTree(db, sessionId);
  const ids = tree.map((t) => t.id);
  const q = marks(ids.length);
  const items: SessionAgentItem[] = [];

  // 하위 대화 · 위임 · 검토
  for (const node of tree.slice(1)) {
    const s = db.get('SELECT id, title, kind, status, parent_id, created_at, state FROM sessions WHERE id = ?', node.id)!;
    // 마지막 활동: 메시지와 그 대화의 사건(끝남 알림 · 요약 · 다시 하기 등) 가운데 가장 늦은 것. 만든 사건은 시작이므로 뺀다.
    const last = latest(
      db.get<{ t: number | null }>('SELECT max(created_at) AS t FROM messages WHERE session_id = ?', node.id)?.t,
      db.get<{ t: number | null }>(
        `SELECT max(ts) AS t FROM events WHERE type <> 'session.created'
         AND (json_extract(data, '$.session_id') = ?1 OR json_extract(data, '$.child_id') = ?1)`, node.id)?.t,
    );
    if (s.kind === 'review') {
      items.push({ kind: 'review', id: s.id, title: s.title, status: s.status, startedAt: s.created_at, lastActivityAt: last, sessionId: s.parent_id, depth: node.depth });
      continue;
    }
    // 감시가 남긴 값(state.sub_watch): 멈춘 까닭 · 마지막 진전. 다시 도는 중이면 옛 멈춤 표시는 쓰지 않는다.
    let watch: { stop?: string; last_progress_at?: number } = {};
    try { watch = (JSON.parse(s.state ?? '{}') ?? {}).sub_watch ?? {}; } catch {}
    const stopReason = s.status !== 'running' && (watch.stop === 'stall' || watch.stop === 'max') ? watch.stop : null;
    const lastProgressAt = typeof watch.last_progress_at === 'number' ? watch.last_progress_at : null;
    items.push({
      kind: 'sub', id: s.id, title: s.title, status: stopReason ? STOP_STATUS[stopReason] : s.status, startedAt: s.created_at, lastActivityAt: last, sessionId: s.parent_id, depth: node.depth,
      stopReason, lastProgressAt, sinceProgressMs: lastProgressAt === null ? null : Math.max(0, at - lastProgressAt),
    });
  }

  // 승인되어 만들어진 큐 작업
  const taskEvents = db.all(
    `SELECT task_id, json_extract(data, '$.session_id') AS sid, min(ts) AS ts FROM events
     WHERE type = 'task.proposed_approved' AND task_id IS NOT NULL AND json_extract(data, '$.session_id') IN (${q})
     GROUP BY task_id ORDER BY min(id)`, ...ids);
  for (const e of taskEvents) {
    const t = db.get('SELECT id, title, status, created_at FROM tasks WHERE id = ?', e.task_id);
    const last = db.get<{ t: number | null }>('SELECT max(ts) AS t FROM events WHERE task_id = ?', e.task_id)?.t ?? null;
    items.push({ kind: 'task', id: String(e.task_id), title: t?.title ?? '', status: t ? t.status : 'deleted', startedAt: t?.created_at ?? e.ts, lastActivityAt: last, sessionId: String(e.sid), depth: 0 });
  }

  // 승인되어 만들어진 예약
  const schedEvents = db.all(
    `SELECT json_extract(data, '$.schedule_id') AS schedule_id, json_extract(data, '$.session_id') AS sid, min(ts) AS ts FROM events
     WHERE type = 'schedule.proposed_approved' AND json_extract(data, '$.schedule_id') IS NOT NULL AND json_extract(data, '$.session_id') IN (${q})
     GROUP BY json_extract(data, '$.schedule_id') ORDER BY min(id)`, ...ids);
  for (const e of schedEvents) {
    const s = db.get('SELECT id, name, enabled, created_at, last_run_at FROM schedules WHERE id = ?', e.schedule_id);
    // 마지막 활동: 마지막 실행과 그 예약의 사건(승인 · 켜고 끄기 · 실행 실패 · 지움) 가운데 가장 늦은 것.
    const last = latest(
      s?.last_run_at,
      db.get<{ t: number | null }>("SELECT max(ts) AS t FROM events WHERE type LIKE 'schedule.%' AND json_extract(data, '$.schedule_id') = ?", e.schedule_id)?.t,
    );
    items.push({ kind: 'schedule', id: String(e.schedule_id), title: s?.name ?? '', status: s ? (s.enabled ? 'enabled' : 'disabled') : 'deleted', startedAt: s?.created_at ?? e.ts, lastActivityAt: last, sessionId: String(e.sid), depth: 0 });
  }

  // 아직 승인을 기다리거나 거절된 제안(승인된 것은 위의 작업 · 예약으로 보인다)
  const props = db.all(
    `SELECT id, kind, session_id, payload, title, status, resolution, created_at, resolved_at FROM inbox
     WHERE kind IN ('task_proposal','schedule_proposal') AND session_id IN (${q}) AND (status = 'pending' OR resolution IS NOT 'approve')
     ORDER BY created_at, rowid`, ...ids);
  for (const p of props) {
    let payload: Record<string, unknown> = {};
    try { payload = JSON.parse(p.payload ?? '{}') ?? {}; } catch {}
    const title = String((p.kind === 'schedule_proposal' ? payload.name : payload.title) ?? p.title);
    items.push({ kind: p.kind, id: p.id, title, status: p.status === 'pending' ? 'pending' : 'rejected', startedAt: p.created_at, lastActivityAt: p.resolved_at ?? p.created_at, sessionId: p.session_id, depth: 0 });
  }

  // 도는 백그라운드 실행. 웹 API 응답 · iris chat 줄에는 명령 글 대신 프로그램 이름만 싣는다(procTitle).
  for (const r of db.all(`SELECT id, session_id, command, status, started_at FROM procs WHERE status = 'running' AND session_id IN (${q}) ORDER BY started_at, rowid`, ...ids)) {
    items.push({ kind: 'proc', id: r.id, title: procTitle(String(r.command)), status: r.status, startedAt: r.started_at, lastActivityAt: null, sessionId: r.session_id, depth: 0 });
  }
  return items;
}

const KIND_KO: Record<SessionAgentKind, string> = {
  sub: '하위 대화', review: '검토 대화', task: '큐 작업', schedule: '예약', task_proposal: '작업 제안', schedule_proposal: '예약 제안', proc: '백그라운드 실행',
};

const SESSION_STATUS_KO: Record<string, string> = { idle: '끝남', running: '도는 중', waiting_approval: '승인 기다림', waiting_account: '계정 기다림', error: '실패', stalled: '진전 없음으로 멈춤', timed_out: '시간 상한으로 멈춤' };

/** 항목의 상태를 사람이 읽는 말로. */
export function agentStatusKo(i: SessionAgentItem): string {
  switch (i.kind) {
    case 'sub':
    case 'review':
      return SESSION_STATUS_KO[i.status] ?? i.status;
    case 'task':
      return i.status === 'deleted' ? '지워짐' : TASK_STATUS_KO[i.status] ?? i.status;
    case 'schedule':
      return ({ enabled: '켜짐', disabled: '꺼짐', deleted: '지워짐' } as Record<string, string>)[i.status] ?? i.status;
    case 'task_proposal':
    case 'schedule_proposal':
      return i.status === 'pending' ? '제안 — 승인 기다림' : '거절됨';
    case 'proc':
      return i.status === 'running' ? '도는 중' : i.status;
  }
}

const clip = (s: string, n: number) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};
const hm = (ms: number | null) => (ms ? fmtTime(ms).slice(5, 16) : '-');

/** 한 항목에 한 줄. 없으면 AGENTS_NONE 한 줄. 하위 대화는 깊이만큼 들여 쓴다. */
export function sessionAgentLines(items: SessionAgentItem[], at: number = Date.now()): string[] {
  if (!items.length) return [AGENTS_NONE];
  return items.map((i) => {
    const indent = i.depth > 1 ? '  '.repeat(i.depth - 1) : '';
    // 하위 에이전트 감시가 본 마지막 진전: 도는 중이거나 감시가 멈춘 것만(정상으로 끝난 것은 뺀다).
    const progress = i.kind === 'sub' && i.lastProgressAt != null && (i.status === 'running' || i.stopReason) ? ` · 마지막 진전 ${Math.floor(Math.max(0, at - i.lastProgressAt) / 60_000)}분 전` : '';
    return `${indent}${KIND_KO[i.kind]} · ${agentStatusKo(i)} · ${clip(i.title, 60) || '(제목 없음)'} (${i.id}) · 시작 ${hm(i.startedAt)} · 마지막 활동 ${hm(i.lastActivityAt)}${progress}`;
  });
}
