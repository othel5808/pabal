// yolo 모드(작업 t_h55yz5zt — yolo 1/4): 켜 두는 동안 작업에 묶인 사용자 몫 확인함 요청을 사용자가 아닌 처리자(에이전트 · 감독 · Iris 안의 agent:*)도
// 사용자 말 옮김 없이 닫을 수 있다. 확인함 처리 규칙만 푼다 — 요청은 지금처럼 만들어지고, 엔진 단계(검증 · 검토 · 시도 상한 · 보호 경로 감지)는 그대로다.
// 풀리지 않는 종류는 분류 표 옆 YOLO_EXEMPT(src/core/inbox-owner.ts) 한곳에 둔다.
// 상태는 설정 yolo에 둔다: 꺼짐 null(기본), 켜짐 { since, until }(until이 null이면 끌 때까지). DB에 남으므로 서버를 다시 띄워도 그대로이고, until이 지났으면 꺼진 것으로 읽는다.
// 켜고 끄는 것은 사용자 이름표(user:*)만 한다 — 에이전트가 스스로 자기 권한을 넓히지 못하게(이름표만 본다, 신원 확인이 아니다).
// 켜짐 · 꺼짐 · 시간이 다 돼 꺼짐은 사건(yolo.on · yolo.off · yolo.expired)으로 남고, 지금 있는 알림 길(macOS · Discord 알림 채널 · 프로젝트 웹훅)이 그 사건을 한 번씩 알린다(yolo 3/4).
import type { Db, Row } from './db.ts';
import { IrisError, fmtTime, parseJson } from './util.ts';
import { byUser } from './decisions.ts';
import { emit } from './events.ts';
import { getSettings, writeYoloSetting } from './settings.ts';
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

/**
 * 켜고 끈다. 사용자 이름표만(아니면 forbidden 403). min: 양의 정수 분 — 주면 그만큼 뒤 스스로 꺼진다(주지 않으면 끌 때까지).
 * 이미 켜져 있을 때 다시 켜면 시간을 새로 정한다(사건 data.renewed). 사건은 여기 한곳에서 남긴다(CLI · 웹이 모두 지난다):
 * 켜기 yolo.on, 켜져 있던 것을 끄기 yolo.off. 꺼져 있을 때 끄면 아무것도 남기지 않는다. 시간이 다 된 것을 처음 보면 먼저 yolo.expired(checkYoloExpiry).
 */
export function setYolo(db: Db, o: { on: boolean; min?: number | null; actor: string; now?: number }): YoloState {
  assertUserSetsYolo(o.actor);
  const t = o.now ?? Date.now();
  if (o.on && o.min !== undefined && o.min !== null && !(typeof o.min === 'number' && Number.isInteger(o.min) && o.min > 0)) {
    throw new IrisError('bad_value', `yolo를 켤 시간(분)은 양의 정수여야 합니다: ${String(o.min)}`);
  }
  return db.tx(() => {
    checkYoloExpiry(db, t);
    const was = yoloState(db, t);
    if (!o.on) {
      if (!was.on) return was;
      writeYoloSetting(db, null);
      emit(db, { type: 'yolo.off', actor: o.actor, message: 'YOLO 꺼짐 — 대기 중인 사용자 몫 요청은 다시 사용자만 처리합니다', data: { since: was.since, until: was.until } });
      return yoloState(db, t);
    }
    const until = o.min ? new Date(t + o.min * 60_000).toISOString() : null;
    const since = new Date(t).toISOString();
    writeYoloSetting(db, { since, until });
    emit(db, { type: 'yolo.on', actor: o.actor, message: `YOLO ${was.on ? '시간을 새로 정함' : '켜짐'} — ${yoloUntilText(until)} 에이전트 · 감독이 작업에 묶인 사용자 몫 요청을 승인 없이 처리합니다`, data: { since, until, min: o.min ?? null, renewed: was.on } });
    return yoloState(db, t);
  });
}

/** "<시각>까지" 또는 "끌 때까지". */
export function yoloUntilText(until: string | null): string {
  return until ? `${fmtTime(Date.parse(until)).slice(0, 16)}까지` : '끌 때까지';
}

/** CLI 머리 한 줄(status · doctor · inbox · yolo status). 꺼져 있으면 null — 출력에 아무것도 더하지 않는다. */
export function yoloHeadLine(db: Db, now: number = Date.now()): string | null {
  const y = yoloState(db, now);
  return y.on ? `YOLO 켜짐 — ${yoloUntilText(y.until)} · 끄기: iris yolo off` : null;
}

/**
 * 시간이 다 돼 꺼짐: 저장된 until이 지났으면 설정을 꺼짐(null)으로 되돌리고 yolo.expired를 한 번 남긴다. 아니면 null.
 * 엔진 틱이 부르고(서버가 꺼져 있던 동안 지났으면 다음 틱에 한 번), setYolo도 먼저 부른다(다시 켜거나 끌 때 만료 기록이 덮이지 않게).
 * 한 트랜잭션 안에서 읽고 지우므로 두 프로세스(서버 · CLI)가 함께 불러도 사건은 한 번이다. 저장된 값만 바꾸는 시스템 처리라 사용자 이름표 검사를 거치지 않는다.
 */
export function checkYoloExpiry(db: Db, now: number = Date.now()): Row | null {
  // 엔진 틱마다 불리므로 지난 것이 없으면 쓰기 잠금을 잡지 않고 돌아간다. 지났으면 트랜잭션 안에서 다시 읽어 확인한다.
  const cur = getSettings(db).yolo;
  if (!cur?.until || now < Date.parse(cur.until)) return null;
  return db.tx(() => {
    const y = getSettings(db).yolo;
    if (!y?.until || now < Date.parse(y.until)) return null;
    writeYoloSetting(db, null);
    const ev = { type: 'yolo.expired', actor: 'engine', message: `YOLO 꺼짐 — 정한 시간이 다 돼 스스로 꺼졌습니다(${yoloUntilText(y.until)}). 대기 중인 사용자 몫 요청은 다시 사용자만 처리합니다`, data: { since: y.since, until: y.until } };
    const id = emit(db, ev);
    return { id, ...ev };
  });
}

export const YOLO_EVENT_TYPES = ['yolo.on', 'yolo.off', 'yolo.expired'] as const;
export const isYoloEvent = (ev: Row): boolean => (YOLO_EVENT_TYPES as readonly string[]).includes(String(ev.type));

/**
 * 아직 알리지 않은 yolo 사건을 꺼내고 그 알림 길의 위치(meta key)를 옮긴다 — 알림 길마다 사건 하나를 한 번만 꺼낸다.
 * 위치를 DB에 두므로 서버가 꺼진 동안 CLI가 켜고 끈 것도 다시 띄운 뒤 한 번 나가고, 다시 띄워도 두 번 나가지 않는다.
 * 엔진 틱마다 불리므로 새 사건이 없으면 쓰기 잠금을 잡지 않는다.
 */
export function takeYoloEvents(db: Db, key: 'yolo_os_cursor' | 'yolo_webhook_cursor'): Row[] {
  const types = `type IN (${YOLO_EVENT_TYPES.map(() => '?').join(', ')})`;
  const cursor = () => Number(db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', key)?.value ?? 0);
  if (!db.get(`SELECT 1 FROM events WHERE id > ? AND ${types}`, cursor(), ...YOLO_EVENT_TYPES)) return [];
  return db.tx(() => {
    const evs = db.all(`SELECT * FROM events WHERE id > ? AND ${types} ORDER BY id LIMIT 200`, cursor(), ...YOLO_EVENT_TYPES).map((e): Row => ({ ...e, data: parseJson<Row>(e.data, {}) }));
    if (evs.length) db.run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(evs.at(-1)!.id));
    return evs;
  });
}

/** yolo 사건(yolo.on · yolo.off · yolo.expired)의 알림 글 — macOS 알림 · Discord 알림 채널 · 프로젝트 웹훅이 같이 쓴다. 다른 사건이면 null. */
export function yoloNotice(ev: Row): { title: string; body: string } | null {
  if (ev.type === 'yolo.on') return { title: 'Iris — YOLO 켜짐', body: String(ev.message) };
  if (ev.type === 'yolo.off' || ev.type === 'yolo.expired') return { title: 'Iris — YOLO 꺼짐', body: String(ev.message) };
  return null;
}

/** yolo를 켜고 끄는 처리자 검사 — setYolo와 updateSettings({ yolo })(사용자여도 거절하지만 에이전트에게는 이 거절을 먼저 보인다)가 같이 쓴다. */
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

/**
 * 지금 설정으로 yolo가 풀어 주는 종류(분류 표 순서): 지금 몫이 사용자 몫이고(설정 덮어쓰기 포함) YOLO_EXEMPT에 없는 표 이름과 그 까닭.
 * 작업에 묶인 요청만 풀린다(yoloUnlocks) — 켤 때 보여 줄 글(3단계 CLI · 4단계 웹)에 쓴다.
 */
export function yoloUnlockedKinds(db: Db): { kind: string; reason: string }[] {
  const ov = getSettings(db).inbox_owner;
  const out: { kind: string; reason: string }[] = [];
  for (const [k, base] of Object.entries(INBOX_OWNERS)) {
    if (base.owner === 'notice' || YOLO_EXEMPT.includes(k)) continue;
    const o = ov[k] ?? base.owner;
    if (o !== 'user') continue;
    out.push({ kind: k, reason: base.owner === 'user' ? base.reason : `설정으로 사용자 몫에 둠 — ${base.reason}` });
  }
  return out;
}
