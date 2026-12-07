/**
 * 지난 시각을 한국어 한 마디로: "방금" · "57초 전" · "1분 전" · "3시간 전" · "어제" · "12. 05." · "2025. 12. 31.".
 * 화면의 지난 시간 글은 모두 이 함수 하나에서 만든다(Time · 작업 상세의 마지막 활동 · 하위 에이전트의 마지막 진전).
 * 시각은 인자로 받는다 — 순수 함수라 시험이 시계에 기대지 않는다.
 * - 없거나 숫자가 아니면 "-". 0은 1970년의 한 시각으로 본다(없음은 null · undefined).
 * - 10초 안쪽과 미래 시각(기기 사이 시계 차이)은 "방금".
 * - 분 · 시간은 내림. 24시간이 넘으면 달력으로 어제인지 보고, 그보다 앞이면 날짜(해가 다르면 해까지).
 */
export function relTime(ms: number | null | undefined, now: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '-';
  const s = Math.floor((now - ms) / 1000);
  if (s < 10) return '방금';
  if (s < 60) return `${s}초 전`;
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  const d = new Date(ms);
  const today = new Date(now);
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (d.getFullYear() === yesterday.getFullYear() && d.getMonth() === yesterday.getMonth() && d.getDate() === yesterday.getDate()) return '어제';
  const md = `${String(d.getMonth() + 1).padStart(2, '0')}. ${String(d.getDate()).padStart(2, '0')}.`;
  return d.getFullYear() === today.getFullYear() ? md : `${d.getFullYear()}. ${md}`;
}

/**
 * 지난 시간 글을 다시 그릴 간격(ms). 글이 바뀌는 단위에 맞춘다 — 1분 안쪽은 초 단위라 1초,
 * 1시간 안쪽은 30초, 하루 안쪽은 1분, 그 밖은 5분(앞서 쓰던 Astryx Timestamp의 자동 갱신과 같은 간격).
 */
export function relTimeRefreshMs(ms: number, now: number): number {
  const s = Math.abs(now - ms) / 1000;
  if (s < 60) return 1000;
  if (s < 3600) return 30_000;
  if (s < 86400) return 60_000;
  return 300_000;
}
