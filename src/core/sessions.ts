// 세션·메시지·턴 저장소. 대화는 창구일 뿐이고, 상태는 여기 남는다(H-15·H-16).
import type { Db, Row } from './db.ts';
import { IrisError, newId, now, parseJson } from './util.ts';
import { emit } from './events.ts';
import { resolveRef } from './config.ts';

export type SessionKind = 'chat' | 'task' | 'review' | 'sub';
export type SessionStatus = 'idle' | 'running' | 'waiting_approval' | 'waiting_account' | 'error';
export type TurnStatus = 'queued' | 'running' | 'waiting' | 'done' | 'failed' | 'cancelled';

export function inflateSession(s: Row): Row {
  return { ...s, state: parseJson<Row>(s.state, {}) };
}

export function getSession(db: Db, id: string): Row {
  const s = db.get('SELECT * FROM sessions WHERE id = ?', id);
  if (!s) throw new IrisError('not_found', `세션을 찾을 수 없습니다: ${id}`, 404);
  return inflateSession(s);
}

export interface SessionInput {
  profile: string;
  project?: string | null;
  title?: string;
  kind?: SessionKind;
  cwd?: string;
  task_id?: string | null;
  parent_id?: string | null;
  permission_mode?: string;
  unattended?: boolean;
  model?: string | null;
  system?: string;
}

export function createSession(db: Db, input: SessionInput, actor: string): Row {
  const profile = resolveRef(db, 'profiles', input.profile, '프로필');
  if (profile.runner !== 'native') throw new IrisError('bad_session', `대화 세션은 native 실행기 프로필로만 만들 수 있습니다("${profile.name}"은 ${profile.runner}).`);
  const project = input.project ? resolveRef(db, 'projects', input.project, '프로젝트') : null;
  const cwd = input.cwd ?? project?.path ?? `${db.home}/workspace`;
  const id = newId('s');
  const ts = now();
  db.run(
    `INSERT INTO sessions (id, title, kind, project_id, profile_id, task_id, parent_id, cwd, permission_mode, unattended, model, system, created_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, input.title?.trim() || '새 대화', input.kind ?? 'chat', project?.id ?? null, profile.id, input.task_id ?? null, input.parent_id ?? null, cwd,
    input.permission_mode ?? profile.permission_mode, input.unattended ? 1 : 0, input.model ?? profile.model, input.system ?? '', actor, ts, ts,
  );
  emit(db, { type: 'session.created', actor, project_id: project?.id ?? null, task_id: input.task_id ?? null, message: `세션 시작: ${input.title?.trim() || '새 대화'} (${profile.name})`, data: { session_id: id, kind: input.kind ?? 'chat' } });
  return getSession(db, id);
}

export function listSessions(db: Db, opts: { kind?: string; limit?: number } = {}): Row[] {
  return db
    .all(
      `SELECT s.id, s.title, s.kind, s.status, s.status_reason, s.permission_mode, s.model, s.cwd, s.project_id, s.profile_id, s.task_id, s.parent_id,
              s.input_tokens, s.output_tokens, s.created_at, s.updated_at, p.name AS project_name, pr.name AS profile_name,
              (SELECT count(*) FROM inbox i WHERE i.session_id = s.id AND i.status = 'pending') AS pending_inbox
       FROM sessions s LEFT JOIN projects p ON p.id = s.project_id JOIN profiles pr ON pr.id = s.profile_id
       ${opts.kind ? 'WHERE s.kind = ?' : ''} ORDER BY s.updated_at DESC LIMIT ?`,
      ...(opts.kind ? [opts.kind] : []), opts.limit ?? 100,
    );
}

/** 세션 상태 변경. 사유와 함께 남긴다. */
export function setSessionStatus(db: Db, id: string, status: SessionStatus, reason: string): void {
  db.run('UPDATE sessions SET status = ?, status_reason = ?, updated_at = ? WHERE id = ?', status, reason, now(), id);
}

export function patchSession(db: Db, id: string, set: Row): void {
  const keys = Object.keys(set);
  if (!keys.length) return;
  db.run(`UPDATE sessions SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...keys.map((k) => (k === 'state' ? JSON.stringify(set[k]) : set[k])), now(), id);
}

export function deleteSession(db: Db, id: string, actor: string): void {
  const s = getSession(db, id);
  if (s.status === 'running') throw new IrisError('bad_state', '실행 중인 세션은 지울 수 없습니다. 먼저 멈추세요.', 409);
  // 이 세션이 돌려 둔 백그라운드 프로세스도 같이 멈춘다.
  for (const p of db.all("SELECT id, pid FROM procs WHERE session_id = ? AND status = 'running'", id)) {
    try {
      if (p.pid) process.kill(-p.pid, 'SIGTERM');
    } catch {}
    db.run("UPDATE procs SET status = 'stopped', ended_at = ? WHERE id = ?", now(), p.id);
  }
  db.tx(() => {
    db.run("UPDATE inbox SET status='resolved', resolution='session_deleted', resolved_by=?, resolved_at=? WHERE session_id=? AND status='pending'", actor, now(), id);
    db.run('DELETE FROM sessions WHERE id = ?', id);
    emit(db, { type: 'session.deleted', actor, project_id: s.project_id, message: `세션 삭제: ${s.title}`, data: { session_id: id } });
  });
}

// ───────────────────────── 메시지 ─────────────────────────

export function addMessage(db: Db, sessionId: string, role: 'user' | 'assistant', content: unknown[], opts: { kind?: string; meta?: Row } = {}): number {
  const r = db.run('INSERT INTO messages (session_id, role, content, kind, meta, created_at) VALUES (?,?,?,?,?,?)', sessionId, role, JSON.stringify(content), opts.kind ?? 'normal', JSON.stringify(opts.meta ?? {}), now());
  db.run('UPDATE sessions SET updated_at = ? WHERE id = ?', now(), sessionId);
  return r.lastInsertRowid;
}

function inflateMessage(m: Row): Row {
  return { ...m, content: parseJson<unknown[]>(m.content, []), meta: parseJson<Row>(m.meta, {}) };
}

/** 모델에 보낼 메시지(압축으로 대체된 것은 빠진다). */
export function activeMessages(db: Db, sessionId: string): Row[] {
  return db.all('SELECT * FROM messages WHERE session_id = ? AND active = 1 ORDER BY id', sessionId).map(inflateMessage);
}

/** 화면·기록용 전체 메시지. 압축돼도 원문은 남아 있다. */
export function allMessages(db: Db, sessionId: string, afterId = 0): Row[] {
  return db.all('SELECT * FROM messages WHERE session_id = ? AND id > ? ORDER BY id', sessionId, afterId).map(inflateMessage);
}

// ───────────────────────── 턴 ─────────────────────────

/** 사용자의 요청을 큐에 넣는다. 실행은 엔진(또는 iris chat)이 맡는다. */
export function enqueueTurn(db: Db, sessionId: string, input: string, actor: string): Row {
  const s = getSession(db, sessionId);
  if (!input?.trim()) throw new IrisError('bad_turn', '메시지가 비어 있습니다.');
  const id = newId('turn');
  db.run('INSERT INTO turns (id, session_id, status, input, created_by, created_at) VALUES (?,?,?,?,?,?)', id, sessionId, 'queued', input, actor, now());
  if (s.title === '새 대화') db.run('UPDATE sessions SET title = ? WHERE id = ?', input.trim().replace(/\s+/g, ' ').slice(0, 60), sessionId);
  emit(db, { type: 'turn.queued', actor, project_id: s.project_id, task_id: s.task_id, message: `요청: ${input.trim().replace(/\s+/g, ' ').slice(0, 80)}`, data: { session_id: sessionId, turn_id: id } });
  return db.get('SELECT * FROM turns WHERE id = ?', id)!;
}

export function claimTurn(db: Db, turnId: string, owner: string): boolean {
  return db.run("UPDATE turns SET status = 'running', owner = ?, started_at = coalesce(started_at, ?), wait_until = NULL WHERE id = ? AND status IN ('queued','waiting')", owner, now(), turnId).changes === 1;
}

export function finishTurn(db: Db, turnId: string, status: TurnStatus, r: { stop_reason?: string | null; error?: string | null; wait_until?: number | null } = {}): void {
  const done = status === 'done' || status === 'failed' || status === 'cancelled';
  db.run('UPDATE turns SET status = ?, stop_reason = ?, error = ?, wait_until = ?, ended_at = ? WHERE id = ?', status, r.stop_reason ?? null, r.error ?? null, r.wait_until ?? null, done ? now() : null, turnId);
}

/** 실행 중이거나 기다리는 턴을 멈춘다. 실행 중인 프로세스는 이 상태를 보고 스스로 멈춘다(DB가 정본). */
export function cancelTurns(db: Db, sessionId: string, actor: string): number {
  const n = db.run("UPDATE turns SET status = 'cancelled', ended_at = ? WHERE session_id = ? AND status IN ('queued','running','waiting')", now(), sessionId).changes;
  if (n) {
    db.run("UPDATE inbox SET status='resolved', resolution='deny', resolved_note='세션을 멈춤', resolved_by=?, resolved_at=? WHERE session_id=? AND status='pending' AND kind='tool_approval'", actor, now(), sessionId);
    const s = getSession(db, sessionId);
    emit(db, { type: 'turn.cancelled', actor, project_id: s.project_id, task_id: s.task_id, message: `세션 멈춤: ${s.title}`, data: { session_id: sessionId } });
  }
  return n;
}

export function sessionDetail(db: Db, id: string): Row {
  const s = getSession(db, id);
  return {
    ...s,
    system: undefined,
    profile: db.get('SELECT id, name, runner, model FROM profiles WHERE id = ?', s.profile_id),
    project: s.project_id ? db.get('SELECT id, name, path FROM projects WHERE id = ?', s.project_id) : null,
    messages: allMessages(db, id),
    turns: db.all('SELECT * FROM turns WHERE session_id = ? ORDER BY created_at', id),
    children: db.all('SELECT id, title, status, status_reason FROM sessions WHERE parent_id = ? ORDER BY created_at', id),
    inbox: db.all("SELECT * FROM inbox WHERE session_id = ? AND status = 'pending' ORDER BY created_at", id).map((i) => ({ ...i, options: parseJson(i.options, []), payload: parseJson(i.payload, {}) })),
  };
}
