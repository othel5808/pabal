// 시도 횟수의 실패 종류별 셈(작업 flags.attempt_kinds). 시도 상한(max_attempts)과 판정은 attempt 하나로 그대로 하고, 이것은 보이기만 한다.
// 웹도 이 파일을 그대로 가져다 쓴다(web/src/pages/Tasks.tsx) — node 모듈을 들이지 않는다.

/** 시도 하나를 쓰는 실패 종류. 표시 순서가 곧 이 순서다. */
export const ATTEMPT_KINDS = {
  worker_failed: '작업자 실행 실패',
  step_limit: '걸음 상한 초과',
  base_conflict: '기준 충돌',
  no_change: '변경 없음',
  verify_failed: '검증 실패',
} as const;
export type AttemptKind = keyof typeof ATTEMPT_KINDS;

type Flags = { attempt_kinds?: Record<string, number> | null } & Record<string, unknown>;

/** 종류 하나를 하나 올린 attempt_kinds를 돌려준다(flags 자체는 바꾸지 않는다). */
export function bumpAttemptKind(flags: Flags | null | undefined, kind: AttemptKind): Record<string, number> {
  const cur = { ...(flags?.attempt_kinds ?? {}) };
  cur[kind] = (Number(cur[kind]) || 0) + 1;
  return cur;
}

/** "작업자 실행 실패 1 · 검증 실패 2" — 0인 종류는 빼고, 하나도 없으면 빈 글. */
export function attemptKindsText(flags: Flags | null | undefined): string {
  const k = flags?.attempt_kinds ?? {};
  const known = Object.keys(ATTEMPT_KINDS) as AttemptKind[];
  const keys = [...known, ...Object.keys(k).filter((x) => !(known as string[]).includes(x))];
  return keys
    .filter((x) => Number(k[x]) > 0)
    .map((x) => `${(ATTEMPT_KINDS as Record<string, string>)[x] ?? x} ${Number(k[x])}`)
    .join(' · ');
}
