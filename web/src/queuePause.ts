// 웹의 큐 멈춤 표시(개선 후보 5 — B): 위쪽 표시를 띄울지와 그 글. 화면 없이 시험한다(test/queue-wait.test.ts).
// 서버 쪽 정본은 src/core/queue-pause.ts이고, 여기는 서버가 준 값(GET /api/queue · /api/state의 queue)을 글로 옮기기만 한다.

export interface QueueView {
  paused: boolean;
  since: string | null;
  actor: string | null;
  actor_label: string | null;
  reason: string | null;
  running: number;
}

/** 위쪽 표시를 띄울지: 서버가 멈춤으로 줬으면. */
export function queuePaused(q: QueueView | null | undefined): boolean {
  return Boolean(q?.paused);
}

/** 멈춘 시각 글: 오늘이면 "14:05", 아니면 "12-05 14:05". */
function sinceText(since: string, now: number): string {
  const d = new Date(since);
  const pad = (n: number) => String(n).padStart(2, '0');
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return new Date(now).toDateString() === d.toDateString() ? hm : `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`;
}

/** 위쪽 표시의 설명: "<누가> · <언제>부터 · 사유: <글> · 돌고 있는 실행 N개는 끝까지 갑니다". */
export function queuePauseText(q: QueueView, now: number): string {
  return [
    q.actor_label ?? q.actor ?? '알 수 없음',
    q.since ? `${sinceText(q.since, now)}부터` : null,
    q.reason ? `사유: ${q.reason}` : null,
    q.running ? `돌고 있는 실행 ${q.running}개는 끝까지 갑니다` : '새 단계를 시작하지 않습니다',
  ].filter(Boolean).join(' · ');
}
