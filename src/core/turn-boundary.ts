// 턴 경계: 대화가 "도는 중"인지 Iris의 턴 상태만으로 판정하고, 도는 중에 걸어 둔 승인 방식(state.next_mode) · 대화 yolo(state.next_yolo)를 턴이 끝난 뒤 옮긴다.
// sessions.ts는 이 파일을 가져오지 않는다(고리를 만들지 않게). cancelTurns 뒤의 적용은 부르는 쪽이 한다.
import type { Db, Row } from './db.ts';
import { emit } from './events.ts';
import { addMessage, getSession, patchSession } from './sessions.ts';

/** 승인 방식의 짧은 이름(기록 한 줄에 쓴다). */
export const MODE_SHORT: Record<string, string> = { plan: '계획', ask: '묻기', edit: '수정 자동', auto: '자동' };

export type SettingApplied = 'now' | 'requested' | 'applied' | 'withdrawn';
export interface SettingChange { field: string; from: unknown; to: unknown; from_label?: string; to_label?: string }

/** 그 대화와 parent_id로 이어진 하위 대화 전체의 id. */
function family(db: Db, id: string): string[] {
  return db
    .all('WITH RECURSIVE f(id) AS (SELECT ? UNION SELECT s.id FROM sessions s JOIN f ON s.parent_id = f.id) SELECT id FROM f', id)
    .map((r) => r.id as string);
}

/**
 * 도는 중인가: 그 대화나 하위 대화에 running 턴이 있거나, 대화 상태가 running · waiting_approval.
 * queued · waiting 턴과 백그라운드 프로세스(procs)는 넣지 않는다 — 맞물리거나 끝없이 미뤄지지 않게.
 */
export function turnActive(db: Db, id: string): boolean {
  const ids = family(db, id);
  const ph = ids.map(() => '?').join(',');
  if (db.get(`SELECT 1 FROM turns WHERE session_id IN (${ph}) AND status = 'running' LIMIT 1`, ...ids)) return true;
  return Boolean(db.get(`SELECT 1 FROM sessions WHERE id IN (${ph}) AND status IN ('running','waiting_approval') LIMIT 1`, ...ids));
}

const ACTOR_KO = (actor: string): string => (actor === 'user:web' ? '웹에서' : actor === 'user:cli' ? '터미널에서' : actor);
const FIELD_KO: Record<string, string> = { permission_mode: '승인 방식', project: '프로젝트', profile: '프로필', model: '모델', yolo: 'yolo' };
/** 대화 yolo 값의 이름(기록 한 줄에 쓴다). */
export const yoloLabel = (on: unknown): string => (on ? '켜짐' : '꺼짐');

/** 기록 본문(사람이 CLI 등에서 읽는 글). 화면은 meta로 다시 그린다. */
function recordText(changes: SettingChange[], actor: string, applied: SettingApplied): string {
  const what = changes.map((c) => `${FIELD_KO[c.field] ?? c.field} ${c.from_label ?? c.from} → ${c.to_label ?? c.to}`).join(', ');
  const tail = applied === 'requested' ? ' (다음 턴부터)' : applied === 'applied' ? ' (턴이 끝나 적용)' : applied === 'withdrawn' ? ' (바꾸려던 것을 거둠)' : '';
  return `[하네스] 설정 바뀜 — ${what} · ${ACTOR_KO(actor)}${tail}`;
}

/**
 * 설정이 바뀐(또는 바꾸기를 걸거나 거둔) 기록 한 줄. 모델에게는 가지 않는다(active = 0).
 * 이벤트 session.settings도 함께 남긴다.
 */
export function writeSettingRecord(db: Db, id: string, r: { changes: SettingChange[]; actor: string; applied: SettingApplied; requested_at?: number }): number {
  const s = getSession(db, id);
  const changes = r.changes.map((c) =>
    c.field === 'permission_mode' ? { ...c, from_label: MODE_SHORT[String(c.from)] ?? String(c.from), to_label: MODE_SHORT[String(c.to)] ?? String(c.to) }
    : c.field === 'yolo' ? { ...c, from_label: yoloLabel(c.from), to_label: yoloLabel(c.to) }
    : c,
  );
  const text = recordText(changes, r.actor, r.applied);
  const meta: Row = { changes, actor: r.actor, applied: r.applied, ...(r.requested_at ? { requested_at: r.requested_at } : {}) };
  const mid = addMessage(db, id, 'user', [{ type: 'text', text }], { kind: 'setting', meta });
  db.run('UPDATE messages SET active = 0 WHERE id = ?', mid);
  emit(db, { type: 'session.settings', actor: r.actor, project_id: s.project_id, task_id: s.task_id, message: `${s.title}: ${text.replace(/^\[하네스\] /, '')}`, data: { session_id: id, message_id: mid, ...meta } });
  return mid;
}

/**
 * 걸어 둔 승인 방식(state.next_mode)이 있고 지금 돌지 않으면 옮긴다. 옮겼으면 true.
 * 턴 끝 · 턴을 집기 직전 · 멈춤 직후 · 화면이 대화를 다시 읽을 때 부른다. 여러 번 불러도 한 번만 옮긴다.
 */
export function applyNextMode(db: Db, id: string): boolean {
  return db.tx(() => {
    const row = db.get('SELECT id FROM sessions WHERE id = ?', id);
    if (!row) return false;
    let s = getSession(db, id);
    if (!s.state?.next_mode && !s.state?.next_yolo) return false;
    if (turnActive(db, id)) return false;
    let moved = false;
    const next = s.state?.next_mode as Row | undefined;
    if (next) {
      const { next_mode: _drop, ...rest } = s.state as Row;
      if (next.mode === s.permission_mode) patchSession(db, id, { state: rest });
      else {
        patchSession(db, id, { permission_mode: next.mode, state: rest });
        writeSettingRecord(db, id, { changes: [{ field: 'permission_mode', from: s.permission_mode, to: next.mode }], actor: String(next.actor ?? 'user'), applied: 'applied', requested_at: next.requested_at ?? undefined });
        moved = true;
      }
      s = getSession(db, id);
    }
    // 걸어 둔 대화 yolo(session-settings.ts setSessionYolo). 옮기면 시스템 글을 비워 다음 요청이 새 승인 방식 줄로 다시 만든다.
    const ny = s.state?.next_yolo as Row | undefined;
    if (ny) {
      const { next_yolo: _drop, ...rest } = s.state as Row;
      const to = ny.on ? 1 : 0;
      if (to === (s.yolo ? 1 : 0)) patchSession(db, id, { state: rest });
      else {
        patchSession(db, id, { yolo: to, system: '', state: rest });
        writeSettingRecord(db, id, { changes: [{ field: 'yolo', from: Boolean(s.yolo), to: Boolean(to) }], actor: String(ny.actor ?? 'user'), applied: 'applied', requested_at: ny.requested_at ?? undefined });
        moved = true;
      }
    }
    return moved;
  });
}

/** 그 대화와 위쪽 대화(parent_id를 따라 맨 위까지)에 걸린 것을 옮긴다. 하위 대화의 턴이 끝나거나 시작할 때 쓴다. 오류는 턴의 결과를 바꾸지 않게 삼킨다. */
export function applyNextModeUp(db: Db, id: string): void {
  const seen = new Set<string>();
  for (let cur: string | null = id; cur && !seen.has(cur); ) {
    seen.add(cur);
    try {
      applyNextMode(db, cur);
    } catch (e) {
      emit(db, { type: 'session.settings_failed', actor: 'engine', message: `걸어 둔 승인 방식을 옮기지 못함: ${(e as Error).message.slice(0, 200)}`, data: { session_id: cur } });
    }
    cur = (db.get<{ parent_id: string | null }>('SELECT parent_id FROM sessions WHERE id = ?', cur)?.parent_id ?? null) as string | null;
  }
}

