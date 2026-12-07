// OS 알림: 다른 앱에서 일하는 동안 "내 결정이 필요한 일"과 "끝난 일"을 이 컴퓨터의 알림으로 띄운다.
// 확인함이 정본이고, 이것은 그 사본이다. 놓쳐도 확인함에는 남아 있다.
import { spawn } from 'node:child_process';
import type { Db, Row } from './db.ts';
import { lastEventId, listEvents } from './events.ts';
import { getSettings } from './settings.ts';
import { notifiesNow } from './inbox-owner.ts';
import { isYoloEvent, takeYoloEvents, yoloNotice } from './yolo.ts';

export type OsNotifyMode = 'off' | 'inbox' | 'all';
export const OS_NOTIFY_MODES = ['off', 'inbox', 'all'] as const;

export interface Notice { title: string; body: string }

/** 답이 필요 없는 확인함 알림의 종류(선택지 "확인" 하나): 아침 요약 · 일정 겹침(src/connect/brief.ts · conflicts.ts). */
export const NOTICE_KINDS: Record<string, string> = { morning_brief: '오늘 요약', calendar_conflict: '일정 겹침' };

const clean = (s: string, max: number) => s.replace(/\s+/g, ' ').trim().slice(0, max);

/** 이 컴퓨터의 알림으로 띄운다. macOS만 지원한다(다른 OS에서는 아무것도 하지 않고 false). */
export function sendOsNotice(n: Notice): boolean {
  if (process.platform !== 'darwin') return false;
  // AppleScript 문자열 안에 넣으므로 따옴표와 역슬래시를 막는다. 명령은 셸을 거치지 않고 인자로 넘긴다.
  const q = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  try {
    const child = spawn('osascript', ['-e', `display notification ${q(clean(n.body, 180))} with title ${q(clean(n.title, 60))}`], { stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/** 기록(이벤트) 하나가 알림 대상이면 알림 내용을 만든다. 하위 실행·검토자의 일은 알리지 않는다. */
export function noticeFor(db: Db, ev: Row, mode: OsNotifyMode): Notice | null {
  if (mode === 'off') return null;
  if (ev.type === 'inbox.added') {
    const notice = NOTICE_KINDS[String(ev.data?.kind ?? '')];
    // 에이전트 몫은 바로 알리지 않는다 — 오래 서 있으면 inbox.stale로 알린다. 몫은 지금 설정으로 정한다.
    const item = ev.data?.inbox_id ? db.get('SELECT kind, title FROM inbox WHERE id = ?', ev.data.inbox_id) : null;
    if (!notice && !notifiesNow(db, (item as Pick<Row, 'kind' | 'title'> | null) ?? { kind: ev.data?.kind ?? '', title: String(ev.message).replace(/^확인 요청:\s*/, '') })) return null;
    // 오래 조용한 실행(src/core/quiet-run.ts)은 본문 첫머리가 용건("작업 ○○의 … 실행이 N분째 조용함")이다.
    const quiet = (item?.kind ?? ev.data?.kind) === 'run_quiet';
    return { title: notice ? `Iris — ${notice}` : quiet ? 'Iris — 실행이 조용함' : 'Iris — 확인 필요', body: String(ev.message).replace(/^확인 요청:\s*/, '') };
  }
  // 오래 선 결정(src/core/supervise.ts checkStaleInbox): 처음 한 번, 그 뒤 한 시간에 한 번까지만 생긴다.
  if (ev.type === 'inbox.stale') return { title: 'Iris — 결정 대기 중', body: String(ev.message) };
  // yolo 켜짐 · 꺼짐 · 시간이 다 돼 꺼짐(src/core/yolo.ts): 승인 없이 처리되는 동안을 알아야 하므로 inbox 모드에서도 알린다.
  const yolo = yoloNotice(ev);
  if (yolo) return yolo;
  if (mode !== 'all') return null;
  if (ev.type === 'turn.done' || ev.type === 'turn.failed') {
    const s = ev.data?.session_id ? db.get('SELECT title, kind, parent_id FROM sessions WHERE id = ?', ev.data.session_id) : null;
    if (!s || s.kind !== 'chat' || s.parent_id || ev.data?.stop === 'cancelled') return null;
    // 지속 목표가 켜진 대화의 응답 완료는 따로 알리지 않는다 — 목표가 멈출 때(goal.stopped) 한 번 알린다.
    if (ev.type === 'turn.done' && ev.data?.goal === true) return null;
    return { title: ev.type === 'turn.failed' ? 'Iris — 대화 실패' : 'Iris — 응답 완료', body: s.title };
  }
  // 지속 목표가 멈춤(끝남 · 물어야 함 · 상한 · 되풀이 등, src/core/goal.ts). 사용자가 직접 멈춘 것은 알리지 않는다.
  // 요청이 실패해 멈춘 것(code failed)은 그 요청의 실패 알림(turn.failed)이 이미 한 번 알린다.
  if (ev.type === 'goal.stopped' && ev.data?.code !== 'cancelled' && ev.data?.code !== 'failed') {
    const s = ev.data?.session_id ? db.get('SELECT title, kind, parent_id FROM sessions WHERE id = ?', ev.data.session_id) : null;
    if (!s || s.kind !== 'chat' || s.parent_id) return null;
    return { title: ev.data?.code === 'done' ? 'Iris — 목표 끝남' : 'Iris — 목표 멈춤', body: `${s.title}: ${String(ev.data?.reason ?? '')}` };
  }
  // 확인이 필요해진 작업은 확인 요청 알림이 따로 나간다. 여기서는 끝난 것만 알린다.
  if (ev.type === 'task.status' && ev.data?.to?.status === 'done' && ev.data?.from?.status !== 'done') {
    const t = ev.task_id ? db.get('SELECT title FROM tasks WHERE id = ?', ev.task_id) : null;
    return t ? { title: 'Iris — 작업 완료', body: t.title } : null;
  }
  return null;
}

/**
 * 기록을 한 번 훑어 알림을 띄우고 새 위치를 돌려준다. last 뒤의 사건만 본다(꺼져 있던 동안의 일을 몰아서 띄우지 않는다).
 * yolo 켜짐 · 꺼짐 · 만료만은 예외다: CLI가 서버가 꺼진 동안 켜고 끌 수 있으므로 DB에 둔 따로 위치(takeYoloEvents)로 한 번씩 띄운다.
 */
export function osNotifyOnce(db: Db, send: (n: Notice) => unknown, last: number): number {
  const mode = getSettings(db).os_notify;
  for (const ev of listEvents(db, { after: last, limit: 200 })) {
    last = ev.id;
    if (isYoloEvent(ev)) continue;
    const n = noticeFor(db, ev, mode);
    if (n) send(n);
  }
  for (const ev of takeYoloEvents(db, 'yolo_os_cursor')) {
    const n = noticeFor(db, ev, mode);
    if (n) send(n);
  }
  return last;
}

/**
 * 기록을 따라가며 알림을 띄운다. 시작한 뒤에 생긴 일만 알린다(yolo 사건은 osNotifyOnce 참고).
 * 돌려주는 함수를 부르면 멈춘다.
 */
export function startOsNotifier(db: Db, send: (n: Notice) => unknown = sendOsNotice, intervalMs = 1500): () => void {
  let last = lastEventId(db);
  const timer = setInterval(() => {
    try {
      last = osNotifyOnce(db, send, last);
    } catch {}
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
