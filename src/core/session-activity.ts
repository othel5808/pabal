// 대화 목록의 상태 값(작업 t_6jdyv6xb 1단계): 대화마다 하나, 급한 순서로. 터미널(iris session list)과 웹이 같은 값을 쓴다.
//  나를 기다림 > 마지막 턴 실패 > 멈춤(사용자가 멈춤) > 실행 중 > 하위 작업을 기다림 > 새 답 > 없음.
// 순수 함수(sessionActivity)가 순서를 정하고, sessionActivities가 DB에서 재료를 모은다(대화 수와 무관하게 질의 네 번).
import type { Db } from './db.ts';
import { IrisError, now } from './util.ts';
import { getSettings } from './settings.ts';
import { inboxOwner } from './inbox-owner.ts';

export const SESSION_ACTIVITIES = ['waiting_me', 'failed', 'stopped', 'running', 'waiting_children', 'new_reply', 'none'] as const;
export type SessionActivity = (typeof SESSION_ACTIVITIES)[number];

export interface ActivityFacts {
  /** 이 대화에 직접 연결된(inbox.session_id) 사용자 몫 확인 요청이 열려 있다. 하위 대화의 요청은 세지 않는다. */
  waitingMe: boolean;
  /**
   * 가장 최근 턴: active(대기 · 실행 · 계정 대기 — 하나라도 있으면), failed(오류로 끝남), stopped(사용자가 멈춤 — cancelled), done, 턴 없음은 null.
   * 한 자리에서 정해지므로 실패 · 멈춤 · 실행 중은 함께 참일 수 없다.
   */
  lastTurn: 'active' | 'failed' | 'stopped' | 'done' | null;
  /** 하위 대화에 도는 턴이 있거나, 이 대화 · 하위 대화의 백그라운드 프로세스가 돈다. */
  childrenBusy: boolean;
  /** 마지막으로 본 때 뒤에 온 답(assistant 메시지)이 있다. */
  newReply: boolean;
}

export function sessionActivity(f: ActivityFacts): SessionActivity {
  if (f.waitingMe) return 'waiting_me';
  if (f.lastTurn === 'failed') return 'failed';
  if (f.lastTurn === 'stopped') return 'stopped';
  if (f.lastTurn === 'active') return 'running';
  if (f.childrenBusy) return 'waiting_children';
  if (f.newReply) return 'new_reply';
  return 'none';
}

/**
 * 장부 정리로 끝난 턴: 진행 중에 합친 말(merged — sessions.ts takeSteer), 목표 자동 요청 빼기(superseded · goal_off — goal.ts).
 * 사용자가 멈춘 것도 오류도 아니라 "가장 최근 턴"으로 치지 않는다.
 */
const BOOKKEEPING_STOPS = ['merged', 'superseded', 'goal_off'];
const ACTIVE = "('queued','running','waiting')";

/** 대화들의 상태 값. 없는 id는 빠진다. */
export function sessionActivities(db: Db, ids: string[]): Map<string, SessionActivity> {
  const out = new Map<string, SessionActivity>();
  if (!ids.length) return out;
  const idsJson = JSON.stringify([...new Set(ids)]);
  // 각 대화와 parent_id로 이어진 하위 대화 전체(root = 목록의 대화).
  const TREE = `WITH RECURSIVE ids(id) AS (SELECT value FROM json_each(?)),
    tree(root, id) AS (SELECT s.id, s.id FROM sessions s JOIN ids ON ids.id = s.id UNION SELECT tree.root, s.id FROM sessions s JOIN tree ON s.parent_id = tree.id)`;

  const overrides = getSettings(db).inbox_owner;
  const waiting = new Set<string>();
  // 나를 기다림은 이 대화에 직접 연결된 요청만 센다(하위 대화의 요청은 그 하위 대화의 몫 — 지시서 기준).
  for (const r of db.all(`SELECT i.session_id, i.kind, i.title FROM inbox i WHERE i.status = 'pending' AND i.session_id IN (SELECT value FROM json_each(?))`, idsJson))
    if (inboxOwner({ kind: r.kind, title: r.title }, overrides).owner === 'user') waiting.add(String(r.session_id));

  const busy = new Set<string>(
    db.all(
      `${TREE} SELECT DISTINCT tree.root FROM tree
       WHERE (tree.id <> tree.root AND EXISTS (SELECT 1 FROM turns t WHERE t.session_id = tree.id AND t.status IN ${ACTIVE}))
          OR EXISTS (SELECT 1 FROM procs p WHERE p.session_id = tree.id AND p.status = 'running')`,
      idsJson,
    ).map((r) => String(r.root)),
  );

  const marks = BOOKKEEPING_STOPS.map(() => '?').join(',');
  const rows = db.all(
    `SELECT s.id,
       EXISTS (SELECT 1 FROM turns t WHERE t.session_id = s.id AND t.status IN ${ACTIVE}) AS active,
       (SELECT t.status FROM turns t WHERE t.session_id = s.id AND coalesce(t.stop_reason, '') NOT IN (${marks}) ORDER BY t.created_at DESC, t.rowid DESC LIMIT 1) AS last,
       EXISTS (SELECT 1 FROM messages m WHERE m.session_id = s.id AND m.role = 'assistant' AND m.created_at > coalesce(s.seen_at, 0) AND json_extract(m.meta, '$.undone') IS NULL) AS fresh
     FROM sessions s WHERE s.id IN (SELECT value FROM json_each(?))`,
    ...BOOKKEEPING_STOPS, idsJson,
  );
  for (const r of rows) {
    const id = String(r.id);
    const lastTurn: ActivityFacts['lastTurn'] = r.active ? 'active' : r.last === 'failed' ? 'failed' : r.last === 'cancelled' ? 'stopped' : r.last ? 'done' : null;
    out.set(id, sessionActivity({ waitingMe: waiting.has(id), lastTurn, childrenBusy: busy.has(id), newReply: Boolean(r.fresh) }));
  }
  return out;
}

/**
 * 본 것으로 치기: 마지막으로 본 때(sessions.seen_at)만 바꾼다. updated_at은 건드리지 않는다(목록 순서가 바뀌지 않게). 사건을 남기지 않는다.
 * 웹에서 대화를 열 때 부른다(POST /api/sessions/:id/seen). 에이전트 도구 · 대화 도구에는 이 길이 없다.
 */
export function markSessionSeen(db: Db, id: string, at: number = now()): { id: string; seen_at: number; activity: SessionActivity } {
  if (db.run('UPDATE sessions SET seen_at = ? WHERE id = ?', at, id).changes !== 1) throw new IrisError('not_found', `세션을 찾을 수 없습니다: ${id}`, 404);
  return { id, seen_at: at, activity: sessionActivities(db, [id]).get(id) ?? 'none' };
}
