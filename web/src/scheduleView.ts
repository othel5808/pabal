// 설정 "예약 실행" 표(pages/Others.tsx SchedulesPage)의 줄 값을 글로 바꾸는 순수 로직. JSX가 없어 Node 시험이 직접 부른다(test/schedule-web.test.ts).
// 값은 GET /api/schedules 행(src/core/schedules.ts listSchedules): last_result · fail_streak · auto_stopped · once · enabled · next_run_at.
import type {BadgeVariant} from './plannedTasks.ts';

type Sched = Record<string, any>;

/** 마지막 결과(코어 scheduleLastResult)의 글과 배지 색. 확인 대기는 실패가 아니다(보라). 색은 글에 덧붙일 뿐이다. */
export const LAST_RESULT: Record<string, {label: string; variant: BadgeVariant}> = {
  done: {label: '완료', variant: 'success'},
  failed: {label: '실패', variant: 'error'},
  cancelled: {label: '취소', variant: 'neutral'},
  needs_user: {label: '확인 대기', variant: 'warning'},
  running: {label: '진행 중', variant: 'success'},
};

/** variant가 null이면 배지 없이 흐린 글("없음")로 그린다. */
export function lastResultView(s: Sched): {label: string; variant: BadgeVariant | null} {
  const r = s.last_result;
  if (r == null) return {label: '없음', variant: null};
  return LAST_RESULT[r] ?? {label: String(r), variant: 'neutral'};
}

/** 켜짐 스위치 옆 글. 연속 실패로 꺼진 것은 "자동 멈춤". */
export function scheduleStateText(s: Sched): string {
  if (s.enabled) return '켜짐';
  return s.auto_stopped ? '자동 멈춤' : '꺼짐';
}

/** 한 번만(--once · --at) 예약이면 그 표시, 아니면 null. */
export function onceText(s: Sched): string | null {
  return s.once ? '한 번만' : null;
}

/** 연속 실패 수. 0은 그냥 "0". */
export function failStreakText(s: Sched): string {
  const n = Number(s.fail_streak ?? 0) || 0;
  return n > 0 ? `${n}번` : '0';
}

/** 다음 실행 시각. 없으면 꺼져 있는지 덧붙인다. 시각 글은 넣어 준 fmt로(시험이 시간에 기대지 않게). */
export function nextRunText(s: Sched, fmt: (ms: number) => string): string {
  if (s.next_run_at) return fmt(s.next_run_at);
  return s.enabled ? '없음' : '없음 — 꺼짐';
}
