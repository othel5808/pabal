// yolo 모드(작업 t_h55yz5zt — yolo 1/4): 켜 두는 동안 작업에 묶인 사용자 몫 확인함 요청을 사용자가 아닌 처리자(에이전트 · 감독 · Iris 안의 agent:*)도
// 사용자 말 옮김 없이 닫을 수 있다. 확인함 처리 규칙만 푼다 — 요청은 지금처럼 만들어지고, 엔진 단계(검증 · 검토 · 시도 상한 · 보호 경로 감지)는 그대로다.
// 풀리지 않는 종류는 분류 표 옆 YOLO_EXEMPT(src/core/inbox-owner.ts) 한곳에 둔다.
// 상태는 설정 yolo에 둔다: 꺼짐 null(기본), 켜짐 { since, until }(until이 null이면 끌 때까지). DB에 남으므로 서버를 다시 띄워도 그대로이고, until이 지났으면 꺼진 것으로 읽는다.
// 켜고 끄는 것은 사용자 이름표(user:*)만 한다 — 에이전트가 스스로 자기 권한을 넓히지 못하게(이름표만 본다, 신원 확인이 아니다).
import type { Db, Row } from './db.ts';
import { IrisError } from './util.ts';
import { byUser } from './decisions.ts';
import { getSettings, updateSettings } from './settings.ts';
import { INBOX_OWNERS, YOLO_EXEMPT, inboxOwnerIn, ownerKey } from './inbox-owner.ts';

export interface YoloState {
  /** 지금 켜져 있는가(until이 지났으면 false). */
  on: boolean;
  /** 저장된 켠 시각(ISO). 꺼짐(null)이면 null. 시간이 다 돼 꺼진 것으로 읽힐 때도 저장된 값을 그대로 준다. */
  since: string | null;
  /** 저장된 꺼질 시각(ISO). null이면 끌 때까지(또는 꺼짐). */
  until: string | null;
}

/** 지금 yolo 상태. now는 시계(ms) — 시험에서 넣는다. on이 false인데 until이 있으면 시간이 다 돼 꺼진 것이다. */
export function yoloState(db: Db, now: number = Date.now()): YoloState {
  const y = getSettings(db).yolo;
  if (!y) return { on: false, since: null, until: null };
  const until = y.until ? Date.parse(y.until) : null;
  return { on: until === null || now < until, since: y.since, until: y.until };
}

export function isYoloOn(db: Db, now?: number): boolean {
  return yoloState(db, now).on;
}

/** 켜고 끈다. 사용자 이름표만(아니면 forbidden 403). min: 양의 정수 분 — 주면 그만큼 뒤 스스로 꺼진다(주지 않으면 끌 때까지). */
export function setYolo(db: Db, o: { on: boolean; min?: number | null; actor: string; now?: number }): YoloState {
  assertUserSetsYolo(o.actor);
  const t = o.now ?? Date.now();
  if (!o.on) {
    updateSettings(db, { yolo: null }, o.actor);
    return yoloState(db, t);
  }
  if (o.min !== undefined && o.min !== null && !(typeof o.min === 'number' && Number.isInteger(o.min) && o.min > 0)) {
    throw new IrisError('bad_value', `yolo를 켤 시간(분)은 양의 정수여야 합니다: ${String(o.min)}`);
  }
  const until = o.min ? new Date(t + o.min * 60_000).toISOString() : null;
  updateSettings(db, { yolo: { since: new Date(t).toISOString(), until } }, o.actor);
  return yoloState(db, t);
}

/** yolo를 켜고 끄는 처리자 검사 — setYolo와 updateSettings({ yolo })가 같이 쓴다. */
export function assertUserSetsYolo(actor: string): void {
  if (byUser(actor)) return;
  throw new IrisError('forbidden', `yolo 모드는 사용자만 켜고 끕니다(처리자: ${actor}). 에이전트는 스스로 승인을 풀 수 없습니다 — 사용자에게 켜 달라고 하세요.`, 403);
}

/**
 * 이 요청을 yolo가 풀어 주는가: yolo가 켜져 있고, 작업에 묶여 있고(task_id), 분류 표에 있는 종류이고(모르는 종류는 풀지 않는다),
 * YOLO_EXEMPT에 없고, 지금 몫(설정 덮어쓰기 포함)이 사용자 몫이면 참. 처리자는 보지 않는다(사용자 · 사용자 말 옮김은 원래 닫을 수 있다 — closesForUser).
 */
export function yoloUnlocks(db: Db, item: Row, now?: number): boolean {
  if (!item.task_id) return false;
  const key = ownerKey(item as Pick<Row, 'kind' | 'title'>);
  if (!Object.hasOwn(INBOX_OWNERS, key) || YOLO_EXEMPT.includes(key)) return false;
  if (inboxOwnerIn(db, item as Pick<Row, 'kind' | 'title'>).owner !== 'user') return false;
  return isYoloOn(db, now);
}
