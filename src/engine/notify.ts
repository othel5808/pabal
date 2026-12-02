// 프로젝트별 웹훅(Discord 호환)으로 보고를 보낸다. 전달 성공·실패를 모두 기록한다(H-13·H-32).
import type { Db, Row } from '../core/db.ts';
import { emit } from '../core/events.ts';

const LIMIT = 1900;

/** 플랫폼 길이 한계에 맞춰 줄 단위로 나눈다. 본문이 잘려 사라지지 않게 한다. */
export function chunk(text: string, limit = LIMIT): string[] {
  const out: string[] = [];
  let cur = '';
  for (const line of text.split('\n')) {
    let l = line;
    while (l.length > limit) {
      if (cur) { out.push(cur); cur = ''; }
      out.push(l.slice(0, limit));
      l = l.slice(limit);
    }
    if (cur.length + l.length + 1 > limit) { out.push(cur); cur = l; }
    else cur = cur ? `${cur}\n${l}` : l;
  }
  if (cur) out.push(cur);
  return out;
}

export async function notify(db: Db, project: Row, task: Row | null, text: string): Promise<void> {
  const url = project.notify_webhook;
  if (!url) return;
  const parts = chunk(text);
  try {
    for (const content of parts) {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content }), signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    }
    emit(db, { type: 'notify.sent', actor: 'engine', task_id: task?.id ?? null, project_id: project.id, message: `알림 전달됨 (${parts.length}건)`, data: {} });
  } catch (e) {
    emit(db, { type: 'notify.failed', actor: 'engine', task_id: task?.id ?? null, project_id: project.id, message: `알림 전달 실패: ${(e as Error).message}`, data: { text: text.slice(0, 500) } });
  }
}
