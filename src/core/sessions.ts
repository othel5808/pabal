// 세션·메시지·턴 저장소. 대화는 창구일 뿐이고, 상태는 여기 남는다(H-15·H-16).
import type { Db, Row } from './db.ts';
import { IrisError, newId, now, parseJson } from './util.ts';
import { emit } from './events.ts';
import { inflateInbox } from './tasks.ts';
import { getSettings } from './settings.ts';
import { CHAT_RUNNERS, resolveRef } from './config.ts';
import { rmSync } from 'node:fs';
import { deleteCheckpoints } from './checkpoints.ts';
import { pauseGoalOnStop } from './goal.ts';
import { sessionActivities } from './session-activity.ts';
import { MAX_FILES_PER_TURN, MAX_IMAGES_PER_TURN, findMediaRefs, kindOf, mediaKindOf, uploadsDir, type Attachment, type MediaRef } from './attachments.ts';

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
  /** 대화의 yolo(기본 꺼짐). 사용자가 켠 길(iris chat --yolo · /yolo · 웹)과 하위 대화의 물려받기에서만 준다. */
  yolo?: boolean;
  model?: string | null;
  system?: string;
}

export function createSession(db: Db, input: SessionInput, actor: string): Row {
  const profile = resolveRef(db, 'profiles', input.profile, '프로필');
  // 대화는 하네스 본체(native)로 하거나, 공식 CLI(claude·codex)에게 루프를 맡겨서 한다. 그 밖의 실행기(shell·fake)는 큐 작업 전용이다.
  if (!(CHAT_RUNNERS as readonly string[]).includes(profile.runner)) throw new IrisError('bad_session', `대화 세션은 native · claude · codex · agy 실행기 프로필로만 만들 수 있습니다("${profile.name}"은 ${profile.runner}).`);
  const project = input.project ? resolveRef(db, 'projects', input.project, '프로젝트') : null;
  const cwd = input.cwd ?? project?.path ?? `${db.home}/workspace`;
  const id = newId('s');
  const ts = now();
  db.run(
    `INSERT INTO sessions (id, title, kind, project_id, profile_id, task_id, parent_id, cwd, permission_mode, unattended, yolo, model, system, created_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, input.title?.trim() || '새 대화', input.kind ?? 'chat', project?.id ?? null, profile.id, input.task_id ?? null, input.parent_id ?? null, cwd,
    input.permission_mode ?? profile.permission_mode, input.unattended ? 1 : 0, input.yolo ? 1 : 0, input.model ?? profile.model, input.system ?? '', actor, ts, ts,
  );
  emit(db, { type: 'session.created', actor, project_id: project?.id ?? null, task_id: input.task_id ?? null, message: `세션 시작: ${input.title?.trim() || '새 대화'} (${profile.name})`, data: { session_id: id, kind: input.kind ?? 'chat' } });
  return getSession(db, id);
}

/** 대화 목록. id를 주면 그 대화만 고른다(웹 화면의 알림이 최근 목록 밖으로 밀린 대화를 찾을 때 — web/src/webNotify.ts sessionLookupPath). */
/** 줄마다 activity: 목록의 상태 값 하나(src/core/session-activity.ts) · seen_at: 마지막으로 본 때. */
export function listSessions(db: Db, opts: { kind?: string; limit?: number; id?: string } = {}): Row[] {
  const where = [...(opts.kind ? ['s.kind = ?'] : []), ...(opts.id ? ['s.id = ?'] : [])];
  const rows = db
    .all(
      `SELECT s.id, s.title, s.kind, s.status, s.status_reason, s.permission_mode, s.yolo, s.model, s.cwd, s.project_id, s.profile_id, s.task_id, s.parent_id,
              s.input_tokens, s.output_tokens, s.created_at, s.updated_at, s.seen_at, p.name AS project_name, pr.name AS profile_name,
              (SELECT count(*) FROM inbox i WHERE i.session_id = s.id AND i.status = 'pending') AS pending_inbox,
              (SELECT count(*) FROM todos t WHERE t.session_id = s.id) AS todos
       FROM sessions s LEFT JOIN projects p ON p.id = s.project_id JOIN profiles pr ON pr.id = s.profile_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY s.updated_at DESC LIMIT ?`,
      ...(opts.kind ? [opts.kind] : []), ...(opts.id ? [opts.id] : []), opts.limit ?? 100,
    );
  const activity = sessionActivities(db, rows.map((r) => String(r.id)));
  return rows.map((r) => ({ ...r, activity: activity.get(String(r.id)) ?? 'none' }));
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

export const DELETE_BUSY_MESSAGE = '실행 중인 대화는 지울 수 없습니다 — 먼저 실행을 멈추세요.';

/** 그 대화와 parent_id로 이어진 하위 대화(하위 에이전트 · 검토) 전체의 id. */
function sessionTree(db: Db, id: string): string[] {
  return db.all('WITH RECURSIVE f(id) AS (SELECT ? UNION SELECT s.id FROM sessions s JOIN f ON s.parent_id = f.id) SELECT id FROM f', id).map((r) => String(r.id));
}

export interface DeleteResult { ok: true; open_inbox: number; todos_unlinked: number }

/**
 * 대화 삭제(R18-2). 끝나지 않은 요청(대기 · 실행 · 계정 대기 · 승인 대기)이 그 대화나 하위 대화에 있으면 409 — 대신 멈추지 않는다.
 * 지우는 것(한 트랜잭션, 검사도 그 안): 대화와 하위 대화의 행, 메시지 · 턴 · 도구 기록 · 교훈 적용 기록 · 메신저 채널 연결 · 넘긴 일(외래 키로 함께),
 * 확인함 항목(처리 여부와 무관 — 지운 미처리 수를 돌려준다). 할 일은 남기고 대화 연결만 푼다.
 * 남기는 것: 활동 기록(events) · 호출 기록(model_calls) · 작업 일지 · 교훈 · 증거 · 프로젝트와 그 폴더.
 * 첨부 폴더(앱 홈/uploads/<대화>)와 되돌리기 스냅숏(앱 홈/checkpoints/<대화>)은 트랜잭션 뒤에 지운다. 실패해도 삭제는 성공이고 기록 한 줄을 남긴다.
 */
export function deleteSession(db: Db, id: string, actor: string): DeleteResult {
  const s = getSession(db, id);
  let procs: Row[] = [];
  let ids: string[] = [];
  const r = db.tx((): DeleteResult => {
    ids = sessionTree(db, id);
    const marks = ids.map(() => '?').join(',');
    const busy = db.get(
      `SELECT 1 FROM turns WHERE session_id IN (${marks}) AND status IN ('queued','running','waiting')
       UNION ALL SELECT 1 FROM sessions WHERE id IN (${marks}) AND status IN ('running','waiting_approval')`,
      ...ids, ...ids,
    );
    if (busy) throw new IrisError('busy', DELETE_BUSY_MESSAGE, 409);
    const n = (sql: string) => db.get<{ n: number }>(sql, ...ids)!.n;
    const counts = {
      turns: n(`SELECT count(*) AS n FROM turns WHERE session_id IN (${marks})`),
      messages: n(`SELECT count(*) AS n FROM messages WHERE session_id IN (${marks})`),
      open_inbox: n(`SELECT count(*) AS n FROM inbox WHERE session_id IN (${marks}) AND status = 'pending'`),
      todos_unlinked: n(`SELECT count(*) AS n FROM todos WHERE session_id IN (${marks})`),
    };
    procs = db.all(`SELECT id, pid FROM procs WHERE session_id IN (${marks}) AND status = 'running'`, ...ids);
    db.run(`DELETE FROM inbox WHERE session_id IN (${marks})`, ...ids);
    db.run(`UPDATE todos SET session_id = NULL WHERE session_id IN (${marks})`, ...ids);
    db.run('DELETE FROM sessions WHERE id = ?', id);
    emit(db, { type: 'session.deleted', actor, project_id: s.project_id, message: `대화 삭제: 요청 ${counts.turns}건 · 메시지 ${counts.messages}개 · 미처리 확인 ${counts.open_inbox}건`, data: { session_id: id, title: s.title, ...counts, children: ids.length - 1 } });
    return { ok: true, open_inbox: counts.open_inbox, todos_unlinked: counts.todos_unlinked };
  });
  // 이 대화가 돌려 둔 백그라운드 프로세스도 멈춘다(행은 외래 키로 대화 연결이 풀린 채 남는다).
  for (const p of procs) {
    try {
      if (p.pid) process.kill(-p.pid, 'SIGTERM');
    } catch {}
    db.run("UPDATE procs SET status = 'stopped', ended_at = ? WHERE id = ?", now(), p.id);
  }
  const left: string[] = [];
  for (const sid of ids) {
    try {
      rmSync(uploadsDir(db.home, sid), { recursive: true, force: true });
      // 되돌리기 스냅숏(앱 홈/checkpoints/<대화>)도 함께 지운다(src/core/checkpoints.ts).
      deleteCheckpoints(db.home, sid);
    } catch (e) {
      left.push(`${sid}: ${(e as NodeJS.ErrnoException).code ?? 'error'}`);
    }
  }
  if (left.length) emit(db, { type: 'session.files_left', actor, project_id: s.project_id, message: `지운 대화의 첨부 파일 · 스냅숏을 지우지 못함(${left.length}곳) — 앱 홈의 uploads · checkpoints 폴더에 남아 있습니다`, data: { session_id: id, failed: left } });
  return r;
}

/** 이름 바꾸기(R18-4): 앞뒤 공백을 빼고 120자로 자른 값이 지금과 다를 때만 바꾸고 기록 한 건을 남긴다. 빈 값은 바꾸지 않는다. 바뀌었는지 돌려준다. */
export function renameSession(db: Db, id: string, title: string, actor: string): boolean {
  const s = getSession(db, id);
  const to = title.trim().slice(0, 120);
  if (!to || to === s.title) return false;
  patchSession(db, id, { title: to });
  emit(db, { type: 'session.renamed', actor, project_id: s.project_id, message: `대화 이름 바꿈 (${to.length}자)`, data: { session_id: id, from: s.title, to } });
  return true;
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
export function enqueueTurn(db: Db, sessionId: string, input: string, actor: string, attachments: Attachment[] = [], origin: Row | null = null): Row {
  const s = getSession(db, sessionId);
  if (attachments.filter((a) => kindOf(a) === 'image').length > MAX_IMAGES_PER_TURN) throw new IrisError('bad_turn', `이미지는 한 번에 ${MAX_IMAGES_PER_TURN}장까지 붙일 수 있습니다.`);
  if (attachments.length > MAX_FILES_PER_TURN) throw new IrisError('bad_turn', `파일은 한 번에 ${MAX_FILES_PER_TURN}개까지 붙일 수 있습니다.`);
  // 파일만 보낸 요청에는 글이 없다. 기록과 제목에 쓸 한 줄을 넣는다.
  if (!input?.trim() && attachments.length) input = attachments.every((a) => kindOf(a) === 'image') ? '(이미지를 봐 주세요)' : '(붙인 파일을 봐 주세요)';
  if (!input?.trim()) throw new IrisError('bad_turn', '메시지가 비어 있습니다.');
  const id = newId('turn');
  // origin: 사용자가 아닌 곳(다른 대화의 에이전트, 우편함)에서 온 요청이면 그 출처. 승인 방식과 다시 넘기기 제한이 이것을 본다(core/handoff.ts).
  db.run('INSERT INTO turns (id, session_id, status, input, attachments, created_by, created_at, origin) VALUES (?,?,?,?,?,?,?,?)', id, sessionId, 'queued', input, JSON.stringify(attachments), actor, now(), origin ? JSON.stringify(origin) : null);
  if (s.title === '새 대화') db.run('UPDATE sessions SET title = ? WHERE id = ?', input.trim().replace(/\s+/g, ' ').slice(0, 60), sessionId);
  emit(db, { type: 'turn.queued', actor, project_id: s.project_id, task_id: s.task_id, message: `요청: ${input.trim().replace(/\s+/g, ' ').slice(0, 80)}`, data: { session_id: sessionId, turn_id: id } });
  return db.get('SELECT * FROM turns WHERE id = ?', id)!;
}

/**
 * 진행 중 피드백: 요청 하나가 돌고 있는 동안 사용자가 보낸 말을 꺼낸다. 꺼낸 요청은 따로 실행되지 않고 "지금 하던 일에 합침"으로 끝난다.
 * 돌고 있는 쪽(하네스 본체의 루프, Claude Code 대화)이 다음 단계 사이에 불러 지금 대화에 끼워 넣는다.
 * 다른 대화나 우편함에서 온 요청(origin)은 합치지 않는다 — 승인 방식이 달라서 제 차례에 따로 돈다.
 */
export function takeSteer(db: Db, sessionId: string): { turn_id: string; text: string; attachments: Attachment[] }[] {
  const rows = db.all("SELECT * FROM turns WHERE session_id = ? AND status = 'queued' AND origin IS NULL AND started_at IS NULL ORDER BY created_at", sessionId);
  const out: { turn_id: string; text: string; attachments: Attachment[] }[] = [];
  for (const r of rows) {
    const t = now();
    if (db.run("UPDATE turns SET status = 'done', stop_reason = 'merged', started_at = ?, ended_at = ? WHERE id = ? AND status = 'queued'", t, t, r.id).changes !== 1) continue;
    out.push({ turn_id: r.id, text: String(r.input ?? ''), attachments: parseJson<Attachment[]>(r.attachments, []) });
  }
  if (out.length) {
    const s = getSession(db, sessionId);
    emit(db, { type: 'turn.merged', actor: 'engine', project_id: s.project_id, task_id: s.task_id, message: `진행 중인 요청에 보탠 말 반영: ${out.map((o) => o.text.trim().replace(/\s+/g, ' ').slice(0, 60)).join(' / ')}`, data: { session_id: sessionId, turn_ids: out.map((o) => o.turn_id) } });
  }
  return out;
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
  // 지속 목표(core/goal.ts)의 자동 이어 가기도 멈춘다 — 도는 요청이 없어도(판정 중 · 쉬는 중) 멈춤은 멈춤이다.
  pauseGoalOnStop(db, sessionId, actor);
  // 계정을 기다리던 요청은 실행기가 잡고 있지 않아, 멈춘 뒤 상태를 돌려놓을 곳이 여기뿐이다.
  db.run("UPDATE sessions SET status = 'idle', status_reason = '' WHERE id = ? AND status = 'waiting_account' AND NOT EXISTS (SELECT 1 FROM turns WHERE session_id = ? AND status IN ('queued','running','waiting'))", sessionId, sessionId);
  return n;
}

/**
 * 에이전트가 만들거나 가리킨 미디어(이미지 · 오디오 · 영상 · HTML · PDF)를 메시지마다 찾아 붙인다.
 * 화면이 경로 글자만 보여 주고 끝내지 않고 그 자리에서 보고 재생하게 하려는 것이다. 지금 실제로 있는 파일만 싣는다.
 */
function withMedia(cwd: string, messages: Row[]): Row[] {
  const PREVIEW_TOOLS = new Set(['write_file', 'edit_file', 'media_generate']);
  // 도구 결과는 다음 메시지에 있다. 결과에서 찾은 파일은 그 도구를 부른 답 쪽에 붙인다.
  const owner = new Map<string, number>();
  const found = new Map<number, MediaRef[]>();
  const add = (idx: number, refs: MediaRef[]) => {
    if (!refs.length) return;
    const cur = found.get(idx) ?? [];
    for (const r of refs) if (!cur.some((c) => c.rel === r.rel) && cur.length < 8) cur.push(r);
    found.set(idx, cur);
  };
  const from = Math.max(0, messages.length - 300);
  for (let i = from; i < messages.length; i++) {
    const m = messages[i]!;
    for (const b of m.content as Row[]) {
      if (m.role === 'assistant' && b.type === 'text') add(i, findMediaRefs(cwd, String(b.text ?? '')));
      else if (m.role === 'assistant' && b.type === 'tool_use' && PREVIEW_TOOLS.has(b.name)) {
        owner.set(b.id, i);
        const p = typeof b.input?.path === 'string' ? b.input.path : '';
        if (p && mediaKindOf(p)) add(i, findMediaRefs(cwd, ` ${p} `));
      } else if (b.type === 'tool_result' && owner.has(b.tool_use_id) && !b.is_error) add(owner.get(b.tool_use_id)!, findMediaRefs(cwd, typeof b.content === 'string' ? b.content : ''));
    }
  }
  return found.size ? messages.map((m, i) => (found.has(i) ? { ...m, media: found.get(i) } : m)) : messages;
}

export function sessionDetail(db: Db, id: string): Row {
  const s = getSession(db, id);
  return {
    ...s,
    activity: sessionActivities(db, [id]).get(s.id) ?? 'none',
    system: undefined,
    profile: db.get('SELECT id, name, runner, model FROM profiles WHERE id = ?', s.profile_id),
    project: s.project_id ? db.get('SELECT id, name, path FROM projects WHERE id = ?', s.project_id) : null,
    messages: withMedia(s.cwd, allMessages(db, id)),
    turns: db.all('SELECT * FROM turns WHERE session_id = ? ORDER BY created_at', id),
    // stop · last_progress_at: 하위 에이전트 감시(src/agent/sub-watch.ts)가 남긴 멈춘 까닭 · 마지막 진전.
    children: db.all("SELECT id, title, status, status_reason, json_extract(state, '$.sub_watch.stop') AS stop, json_extract(state, '$.sub_watch.last_progress_at') AS last_progress_at FROM sessions WHERE parent_id = ? ORDER BY created_at", id),
    inbox: db.all("SELECT * FROM inbox WHERE session_id = ? AND status = 'pending' ORDER BY created_at", id).map((i) => ({ ...inflateInbox(i, getSettings(db).inbox_owner), payload: parseJson(i.payload, {}) })),
  };
}

/** 보드에 올릴 세션 수(한 화면에서 한눈에 볼 수 있는 만큼). */
export const BOARD_MAX = 9;

/**
 * 여러 대화를 한 화면에 나란히 볼 때 쓰는 요약: 상태 · 할 일 · 마지막 요청과 답 · 걸려 있는 확인 요청.
 * 전체 기록은 싣지 않는다. 지워진 세션은 missing으로 돌려줘 화면이 빼라고 안내하게 한다.
 */
export function boardPanes(db: Db, ids: string[]): Row[] {
  const text = (m: Row | undefined) => (m ? (parseJson<Row[]>(m.content, []) as Row[]).filter((b) => b.type === 'text').map((b) => String(b.text ?? '')).join('\n') : '');
  return [...new Set(ids)].slice(0, BOARD_MAX).map((id) => {
    const row = db.get('SELECT * FROM sessions WHERE id = ?', id);
    if (!row) return { id, missing: true };
    const s = inflateSession(row);
    // undo로 뺀 주고받기(meta.undone, src/core/session-undo.ts)는 마지막 요청 · 답으로 보이지 않는다.
    const recent = db.all("SELECT id, role, content, created_at FROM messages WHERE session_id = ? AND json_extract(meta, '$.undone') IS NULL ORDER BY id DESC LIMIT 40", id);
    const answer = recent.find((m) => m.role === 'assistant' && text(m).trim());
    // 하네스가 붙인 안내와 환경 설명은 빼고, 사람이 쓴 말만 보여 준다.
    const request = recent.map((m) => (m.role === 'user' ? text(m).replace(/^<환경>[\s\S]*?<\/환경>\s*/, '').replace(/\s*<하네스 안내>[\s\S]*?<\/하네스 안내>\s*/, '').trim() : '')).find((t) => t && !t.startsWith('[하네스]'));
    return {
      id, title: s.title, kind: s.kind, status: s.status, status_reason: s.status_reason, permission_mode: s.permission_mode, yolo: s.yolo, model: s.model, updated_at: s.updated_at,
      profile_name: db.get<{ name: string }>('SELECT name FROM profiles WHERE id = ?', s.profile_id)?.name ?? null,
      project_name: s.project_id ? db.get<{ name: string }>('SELECT name FROM projects WHERE id = ?', s.project_id)?.name ?? null : null,
      todo: s.state?.todo ?? [],
      last_request: (request ?? '').slice(0, 600),
      // 답은 결론이 앞에 오므로 앞부분을 싣는다. 전체는 대화 화면에서 본다.
      last_answer: answer ? text(answer).trim().slice(0, 1500) : '',
      last_answer_cut: answer ? text(answer).trim().length > 1500 : false,
      last_answer_at: answer?.created_at ?? null,
      queued: db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE session_id = ? AND status IN ('queued','running')", id)!.n,
      inbox: db.all("SELECT * FROM inbox WHERE session_id = ? AND status = 'pending' ORDER BY created_at", id).map((i) => ({ ...inflateInbox(i, getSettings(db).inbox_owner), payload: parseJson(i.payload, {}) })),
    };
  });
}
