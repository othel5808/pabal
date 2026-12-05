# [문서] 인수인계 문서를 지금 코드 기준으로 갱신 — `docs/HANDOFF.md`와 `docs/handoff/index.html`

인수인계 문서가 기준 커밋 `11dd424`(2026-12-04 17:36)에 멈춰 있다. 그 뒤 통합 가지 `planner-next`에 반영된 것을 문서에 넣어 지금 코드와 맞춘다. 일이 크면 이 프로젝트의 나누기 규칙대로 나눈다.

## 사용자가 한 말 (2026-12-05, 그대로)
"아티팩트에 업데이트 안된 내용있으면 해주고"
(아티팩트는 `docs/handoff/index.html`을 그대로 올린 것이다. 올리는 일은 에이전트가 한다 — 이 작업은 저장소의 문서만 고친다.)

## 지시서를 쓴 쪽(에이전트)이 정한 범위 — 사용자 결정이 아니다
- 대상: `docs/HANDOFF.md`와, 그것을 옮긴 `docs/handoff/index.html`의 "인수인계 문서" 탭. "문제와 개선" 탭은 이 작업이 시작할 때의 사실로 낡은 줄만 고친다.
- 넣을 것: `git log 11dd424..HEAD`(이 작업의 기준)에서 사용자가 쓰는 기능 · 명령 · 화면 · 운영 방법이 바뀐 것. 예: 예정 작업과 "결정 필요"(`task add --planned` · `task edit` · `task ready` · `task done`), 검토자가 정할 일의 메모 필수(확인함 · 다시 실행), agy 한도 새로고침, `--after`가 이어 올린 작업까지 기다리기, 큐 작업 지시문의 교훈 고르기(3000자 예산), 검토 기준 V-09, 공용 보고 형식과 확인함 요청 글. 커밋 목록을 직접 읽어 빠진 것이 없게 한다.
- 문서의 방식은 그대로: 코드에서 확인한 것만 적고 근거 파일을 괄호로 단다. 확인하지 못한 것은 "확인 못 함". 머리 줄의 기준 커밋 · 날짜를 고친다.
- 본보기 지시서: `docs/tasks/d3-handoff-head-1-2-4-5-8.md`, `docs/tasks/d4-handoff-9-14.md`, `docs/tasks/d5-handoff-page-body.md`, `docs/tasks/h4-handoff-body-refresh.md`.

## 하지 않을 것
- 코드(`src/` · `web/`) · README · `docs/working-rules.md`를 고치지 않는다.
- 접속 주소 · 호스트 이름 · 토큰을 문서에 적지 않는다.
- 페이지의 짜임 · 모양을 바꾸지 않고, 밖의 자원을 더하지 않는다.

## 끝난 상태의 기준
- `docs/HANDOFF.md`와 `docs/handoff/index.html`의 같은 절이 같은 내용이다.
- 머리 줄의 기준 커밋이 이 작업의 기준 커밋이다.
- `npm run typecheck`, `npm test` 통과.
- 보고에: 더한 항목 목록, 확인하지 못해 적지 않은 것.

## 이 지시서도 저장한다
이 지시서를 `docs/tasks/h6-handoff-refresh.md`로 저장해 같은 커밋에 넣는다.
