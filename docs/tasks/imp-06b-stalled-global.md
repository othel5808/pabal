# 조각: [개선 후보 6 뒤 손질] "서 있는 것"에서 큐 멈춤 · 엔진 꺼짐을 한 묶음으로

## 배경
실제 CLI 확인(2026-12-06) 때, 큐를 멈춘 채 대기열 작업 둘을 올리자 `iris status`의 "서 있는 것"이 같은 원인(큐 멈춤)을 작업마다 따로 묶어 두 줄로 보였다. 묶음의 열쇠가 "원인 종류 + 원인 작업 id"라, 작업 하나의 것이 아닌 원인도 작업마다 갈렸다.

## 한 일 (지시서를 쓴 에이전트가 정한 것 — 사용자 결정이 아니다)
- `src/core/blockers.ts` `stalledGroups`: 큐 멈춤(`queue_paused`) · 엔진 꺼짐(`engine_off`)은 원인 종류만으로 묶는다(`GLOBAL_KINDS`).
- `src/cli/main.ts` `printStalled`: 그 두 원인은 작업 id · 제목 없이 원인 글만 찍는다.
- `test/blockers.test.ts`: 두 작업이 한 묶음으로 나오는지(큐 멈춤 · 엔진 꺼짐), `iris status`에 "큐 멈춤" 줄이 하나인지.

## 끝난 상태의 기준
- 위 시험, `npm run typecheck`, 전체 `npm test` 통과.

## 검수자가 알 것
- 작업 폴더에는 인수인계 문서 갱신(`docs/HANDOFF.md`, `docs/handoff/index.html`)도 커밋되지 않은 채 있다. 그것은 이 검수의 대상이 아니다 — `src/core/blockers.ts`, `src/cli/main.ts`, `test/blockers.test.ts`의 변경만 본다.
