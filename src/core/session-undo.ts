// 대화 기록 되돌리기(작업 t_909pqma9, 2/4) — 마지막 주고받기 빼기(undo) · 마지막 사용자 메시지 다시 보내기(retry).
// 파일은 건드리지 않는다. 작업 폴더를 되돌리는 것은 스냅숏(src/core/checkpoints.ts)의 몫이다.
//
// 주고받기: 사용자가 보낸 요청 글(역할 user · 종류 normal · 글이 있고 도구 결과가 아니며 진행 중 보탠 말이 아닌 것)부터
//   그 뒤의 모든 메시지(답 · 도구 호출 · 도구 결과 · 보탠 말 · 하네스 글)까지.
// undo는 지우지 않고 비활성(active = 0)으로 돌린다 — 압축과 같은 방식이라 모델에게는 가지 않고, 원문은 기록에 남는다.
//   뺀 메시지에는 meta.undone(뺀 시각 · 누가)을 붙인다 — 화면이 압축된 원문과 가려 보이게(웹 단계의 몫).
//   이미 비활성인 것(설정 기록 · 이어 가기 안내 · 압축된 원문)은 건드리지 않는다. 압축 요약 앞으로는 거슬러 빼지 않는다.
//   CLI 실행기 대화는 실행기 쪽 대화(--resume · exec resume · ACP 이어 가기)에 그 주고받기가 그대로 남는다 — 안내만 낸다(undoRunnerNote).
// undo 실행은 사용자가 확인한 대상(미리 보기의 message_id · messages)이 아직 마지막 주고받기일 때만 한다 — 그 사이 다른 창의
//   요청이 끝나 대상이 바뀌었으면 409 stale로 거절한다(확인하지 않은 주고받기를 빼지 않는다).
// retry는 그 요청 글을 낸 요청(turns)의 입력 · 첨부를 그대로 새 요청으로 큐에 넣는다. 기존 주고받기는 그대로 둔다(뺄 때는 확인을 받는 undo로).
//   요청 글에는 하네스가 붙인 머리 · 꼬리(환경 · 안내 · 발췌)가 있어, 글 대신 요청 행의 input을 쓴다.
//   글과 요청은 하네스가 요청 글에 남긴 meta.turn_id로 정확히 잇는다(시각 · 글 비교로 짐작하지 않는다). 그 표시가 없는 옛 글이면 안내한다.
//   다시 보낼 글은 활성 기록이 아니라 undo로 빼지 않은 마지막 요청 글이다 — 요청 도중 압축으로 요약 뒤에 들어간(비활성) 글도 찾는다.
// 둘 다 요청이 도는 중(대기 · 실행 · 기다림, 승인 대기)이면 409 busy로 거절한다.
// 사건 기록(session.undone · session.retried)에는 요청 본문을 싣지 않는다(비밀값이 있을 수 있다 — 요청 id만).
// 에이전트 도구 · 하네스에서 부르는 길은 없다. 사용자의 웹(서버 API, 같은 출처만) · CLI에서만 부른다.
import { existsSync } from 'node:fs';
import type { Db, Row } from './db.ts';
import { IrisError, now, parseJson } from './util.ts';
import { emit } from './events.ts';
import { allMessages, enqueueTurn, getSession } from './sessions.ts';
import { originOf } from './handoff.ts';
import type { Attachment } from './attachments.ts';

export const HISTORY_BUSY_MESSAGE = '요청이 도는 중에는 대화 기록을 되돌리거나 다시 보낼 수 없습니다 — 끝나기를 기다리거나 먼저 멈추세요.';
export const RESTORE_BUSY_MESSAGE = '요청이 도는 중에는 스냅숏으로 되돌릴 수 없습니다 — 끝나기를 기다리거나 먼저 멈추세요.';
/** undo가 파일은 되돌리지 않는다는 안내(미리 보기 · 결과에 함께 싣는다). */
export const UNDO_FILES_NOTE = '대화 기록에서만 뺍니다 — 파일은 되돌리지 않습니다. 작업 폴더를 되돌리려면 /rollback(스냅숏 목록)을 쓰세요.';

/** 그 대화에 끝나지 않은 요청(대기 · 실행 · 기다림)이 있거나 승인을 기다리는 중인가. */
export function sessionBusy(db: Db, sessionId: string): boolean {
  return Boolean(db.get(
    "SELECT 1 FROM turns WHERE session_id = ? AND status IN ('queued','running','waiting') UNION ALL SELECT 1 FROM sessions WHERE id = ? AND status IN ('running','waiting_approval')",
    sessionId, sessionId,
  ));
}

/** 도는 중이면 409 busy. */
export function assertIdle(db: Db, sessionId: string, message = HISTORY_BUSY_MESSAGE): void {
  if (sessionBusy(db, sessionId)) throw new IrisError('busy', message, 409);
}

/** 사용자가 보낸 요청 글인가(주고받기의 시작). */
function isRequest(m: Row): boolean {
  if (m.role !== 'user' || m.kind !== 'normal' || m.meta?.steer) return false;
  const blocks = (m.content ?? []) as Row[];
  return blocks.some((b) => b.type === 'text') && !blocks.some((b) => b.type === 'tool_result');
}

const textOf = (m: Row): string => ((m.content ?? []) as Row[]).filter((b) => b.type === 'text').map((b) => String(b.text ?? '')).join('\n');

/** 마지막 활성 주고받기: 시작 메시지와, 그 뒤의 활성 메시지 전부. 없으면 null(요약 뒤인지 함께). */
function lastExchange(db: Db, sessionId: string): { start: Row; ids: number[] } | { start: null; summary: boolean } {
  const active = allMessages(db, sessionId).filter((m) => Number(m.active) === 1);
  let i = active.length - 1;
  while (i >= 0 && !isRequest(active[i]!)) i--;
  if (i < 0) return { start: null, summary: active.some((m) => m.kind === 'summary') };
  return { start: active[i]!, ids: active.slice(i).map((m) => Number(m.id)) };
}

/** 그 요청 글을 낸 요청(turns 행) — 하네스가 글에 남긴 meta.turn_id로만 잇는다. 표시가 없거나 그 요청이 없으면 null. */
function turnOf(db: Db, sessionId: string, m: Row): Row | null {
  const id = typeof m.meta?.turn_id === 'string' ? m.meta.turn_id : '';
  return id ? db.get('SELECT * FROM turns WHERE id = ? AND session_id = ?', id, sessionId) ?? null : null;
}

/** undo로 빼지 않은 마지막 요청 글(압축으로 비활성이 된 것 포함 — 설정 기록 · 이어 가기 안내는 종류가 달라 들지 않는다). */
function lastRequest(db: Db, sessionId: string): Row | null {
  return allMessages(db, sessionId).filter((m) => isRequest(m) && !m.meta?.undone).at(-1) ?? null;
}

/** CLI 실행기 대화에서 undo가 하네스 본체와 무엇이 다른지(한 줄). 하네스 본체는 빈 값. */
export function undoRunnerNote(runner: string): string {
  const name = runner === 'claude' ? 'Claude' : runner === 'codex' ? 'Codex' : runner === 'agy' ? 'Antigravity' : '';
  if (!name) return '';
  return `${name} 실행기 대화는 실행기 쪽 대화(이어 가기)에 이 주고받기가 그대로 남아, 다음 요청에서도 에이전트가 그 내용을 기억할 수 있습니다 — Iris 기록에서만 빠집니다.`;
}

function runnerOf(db: Db, s: Row): string {
  return db.get<{ runner: string }>('SELECT runner FROM profiles WHERE id = ?', s.profile_id)?.runner ?? 'native';
}

export interface UndoPreview {
  /** 뺄 주고받기의 첫 메시지(사용자 요청 글) id. */
  message_id: number;
  /** 뺄 메시지 수(요청 글 포함). */
  messages: number;
  /** 사용자가 쓴 요청 글(찾은 요청 행의 입력, 없으면 메시지 글). 사용자에게만 보인다 — 사건 기록에는 싣지 않는다. */
  text: string;
  turn_id: string | null;
  files_note: string;
  /** CLI 실행기 대화의 다른 점(하네스 본체는 ''). */
  runner_note: string;
}

function nothingToUndo(summary: boolean): IrisError {
  return new IrisError('nothing_to_undo', summary ? '뺄 주고받기가 없습니다 — 대화가 길어져 앞부분이 요약으로 바뀌어, 요약 앞의 주고받기는 뺄 수 없습니다.' : '뺄 주고받기가 없습니다(대화에 사용자 메시지가 없습니다).', 409);
}

/** 사용자가 미리 보기에서 확인한 대상. 실행 때 이것이 아직 마지막 주고받기인지 본다. */
export interface UndoExpect {
  message_id: number;
  /** 확인한 메시지 수. 주면 같은 주고받기에 메시지가 더 붙었을 때도 거절한다. */
  messages?: number;
}

/** undo 미리 보기: 무엇이 빠질지. 바꾸지 않는다. */
export function previewUndo(db: Db, sessionId: string): UndoPreview {
  const s = getSession(db, sessionId);
  const ex = lastExchange(db, s.id);
  if (!ex.start) throw nothingToUndo(ex.summary);
  const turn = turnOf(db, s.id, ex.start);
  return { message_id: Number(ex.start.id), messages: ex.ids.length, text: turn ? String(turn.input) : textOf(ex.start), turn_id: turn?.id ?? null, files_note: UNDO_FILES_NOTE, runner_note: undoRunnerNote(runnerOf(db, s)) };
}

/**
 * 사용자가 확인한 마지막 주고받기 한 쌍을 대화에서 뺀다(비활성 + meta.undone).
 * 도는 중이면 409 busy, 없으면 409 nothing_to_undo, 확인한 대상이 더는 마지막 주고받기가 아니면 409 stale.
 */
export function undoLastExchange(db: Db, sessionId: string, actor: string, expect: UndoExpect): { message_id: number; removed: number; turn_id: string | null; files_note: string; runner_note: string } {
  return db.tx(() => {
    const s = getSession(db, sessionId);
    assertIdle(db, s.id);
    const p = previewUndo(db, s.id);
    const ex = lastExchange(db, s.id);
    if (!ex.start) throw nothingToUndo(ex.summary);
    if (Number(expect.message_id) !== p.message_id || (expect.messages !== undefined && Number(expect.messages) !== p.messages)) {
      throw new IrisError('stale', '확인한 뒤 대화가 바뀌었습니다(다른 창에서 요청이 끝났거나 메시지가 더해졌습니다) — 빼지 않았습니다. 미리 보기를 다시 보고 확인해 주세요.', 409);
    }
    const at = now();
    const marks = ex.ids.map(() => '?').join(',');
    db.run(`UPDATE messages SET active = 0, meta = json_set(meta, '$.undone', json(?)) WHERE session_id = ? AND active = 1 AND id IN (${marks})`, JSON.stringify({ at, by: actor }), s.id, ...ex.ids);
    db.run('UPDATE sessions SET updated_at = ? WHERE id = ?', at, s.id);
    emit(db, {
      type: 'session.undone', actor, project_id: s.project_id, task_id: s.task_id,
      message: `대화 기록에서 마지막 주고받기를 뺌 — 메시지 ${ex.ids.length}개${p.turn_id ? `(${p.turn_id})` : ''} · 파일은 그대로`,
      data: { session_id: s.id, message_id: p.message_id, removed: ex.ids.length, message_ids: ex.ids, turn_id: p.turn_id },
    });
    return { message_id: p.message_id, removed: ex.ids.length, turn_id: p.turn_id, files_note: p.files_note, runner_note: p.runner_note };
  });
}

/**
 * 마지막 사용자 메시지(undo로 빼지 않은 것 — 압축으로 요약 뒤에 들어간 것도)를 같은 글 · 같은 첨부로 새 요청으로 큐에 넣는다. 기존 주고받기는 그대로.
 * 도는 중이면 409 busy, 다시 보낼 메시지가 없으면 409 nothing_to_retry, 붙인 파일이 없어졌으면 400 bad_turn.
 */
export function retryLastMessage(db: Db, sessionId: string, actor: string): { turn: Row; from_turn: string } {
  return db.tx(() => {
    const s = getSession(db, sessionId);
    assertIdle(db, s.id);
    const last = lastRequest(db, s.id);
    if (!last) throw new IrisError('nothing_to_retry', '다시 보낼 사용자 메시지가 없습니다.', 409);
    const from = turnOf(db, s.id, last);
    if (!from) throw new IrisError('nothing_to_retry', '마지막 사용자 메시지를 낸 요청을 찾지 못해 다시 보낼 수 없습니다 — 입력칸에 직접 보내 주세요.', 409);
    const origin = originOf(from);
    if (origin) throw new IrisError('nothing_to_retry', '마지막 요청은 사용자가 보낸 것이 아니라 다른 곳(다른 대화의 에이전트 · 우편함)에서 온 것이라 다시 보내지 않습니다.', 409);
    const attachments = parseJson<Attachment[]>(from.attachments, []);
    const gone = attachments.filter((a) => !a.path || !existsSync(a.path));
    if (gone.length) throw new IrisError('bad_turn', `붙였던 파일이 없어져 다시 보낼 수 없습니다: ${gone.map((a) => a.name || '이름 없는 파일').join(', ')}`);
    const turn = enqueueTurn(db, s.id, String(from.input), actor, attachments);
    emit(db, {
      type: 'session.retried', actor, project_id: s.project_id, task_id: s.task_id,
      message: `마지막 사용자 메시지를 다시 보냄 — 새 요청 ${turn.id}(앞 요청 ${from.id})`,
      data: { session_id: s.id, turn_id: turn.id, from_turn: from.id, attachments: attachments.length },
    });
    return { turn, from_turn: String(from.id) };
  });
}
