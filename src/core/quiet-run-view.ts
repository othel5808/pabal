// 오래 조용한 실행 경고의 표시 글(작업 t_nydbqa1e를 나눈 3/3 — t_k8mq9fz3). 순수 함수만 둔다 — 웹(web/src/blocker.ts)도 그대로 가져다 쓴다.
// 마지막 활동이 무엇인지는 src/core/quiet-run.ts의 머리말과 같다: 작업 · 검토 실행은 runs.activity_at ?? started_at,
// 검증 명령은 엔진 메모리에만 있으므로 다른 프로세스(CLI · 웹)는 열린 조용함 항목(run_quiet)의 since(열 때의 마지막 출력 시각)로 잰다
// (src/core/blockers.ts blockerContext). 문턱은 설정 quiet_run_min — 0이면 끔.

/** 마지막 활동 뒤 문턱(분)만큼 조용하면 조용한 분, 아니면 null(문턱 아래 · 설정 0 · 마지막 활동 모름). 시각은 넣어 주는 값. */
export function quietMinutes(o: { last_activity: number | null | undefined; at: number; quiet_min: number }): number | null {
  if (!(o.quiet_min > 0) || o.last_activity == null) return null;
  const min = Math.floor((o.at - o.last_activity) / 60_000);
  return min >= o.quiet_min ? min : null;
}

/** "N분째 조용함"(null이면 null). CLI · 웹이 같은 글을 쓴다. */
export function quietText(min: number | null | undefined): string | null {
  return min == null ? null : `${min}분째 조용함`;
}
