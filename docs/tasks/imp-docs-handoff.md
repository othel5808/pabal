# 조각: 개선 후보 아홉 개가 반영된 뒤의 인수인계 문서 갱신

## 배경
2026-12-04 점검에서 나온 개선 후보 16개 가운데 사용자 결정이 필요 없는 아홉 개(2 · 3 · 15 · 10 · 13 · 5 · 6 · 11 · 12)를 2026-12-06에 구현해 브랜치 `improve-20261206`에 커밋했다. 조각마다 README · 명세(`docs/spec/*.json`과 `docs/handoff/index.html`의 "명세" 탭)는 맞췄지만, **`docs/HANDOFF.md`와 `docs/handoff/index.html`의 나머지 탭은 일부러 건드리지 않았다.** 이 조각이 그것을 한 번에 맞춘다.

## 무엇이 반영됐는가 (원문은 아래 파일 — 요약만 보지 말고 읽는다)
각 조각의 지시서와 "구현한 쪽의 보고" · "검수 뒤 고친 것"이 `docs/tasks/imp-*.md`에 있다. 코드와 README가 최종 사실이다.
- `imp-02-verify-timeout.md` — 시간 초과뿐인 검증 실패를 따로 다룸(확인 요청 종류 `verify_timeout`, 사건 `verify.timeout_requeue`).
- `imp-03-step-limit.md` — 프로젝트의 작업 걸음 상한 `max_steps`(사건 `run.step_limit`, 실패 분류 `step_limit`).
- `imp-15-cancel-confirm.md` — 실행 중 취소는 확인을 받는다(`iris task cancel --yes`, API `confirm: true`, 오류 `needs_confirm`).
- `imp-10-limit-settings.md` — 코드에 박혀 있던 상한을 설정으로(`verify_retry_max` · `review_parse_retries` · `verify_timeout_ask_at`), 시도 횟수를 종류별로도 셈.
- `imp-13-merge-queue.md` — 반영 차례를 저장소 · 기준 브랜치마다로.
- `imp-05-wait-queue-pause.md` — `iris wait`, `iris queue pause|resume|status`(사건 `queue.paused` · `queue.resumed`, API `/api/queue…`).
- `imp-06-blockers-times.md` — 작업이 서 있는 뿌리 원인(`iris status`의 "서 있는 것", `task show`), 상태별 누적 시간 · `iris task times`.
- `imp-11-parallel-limits.md` — 프로젝트 동시 수 `parallel`, 저장소 동시 수 `repo_parallel`(사건 `parallel.waiting`).
- `imp-12-overlap.md` — 고치는 파일이 겹치는 작업 떼어 놓기(`--touches`, 지시서의 `touches:` 줄, 사건 `task.overlap` · `task.overlap_waived`).

## 할 일
1. **`docs/HANDOFF.md`를 코드 · README와 맞춘다.** 문서의 기존 짜임(절 · 표)을 그대로 따라, 새 기능이 들어갈 자리마다 줄을 더하고 낡은 줄을 고친다. 적어도:
   - 기능 · 명령 · 설정(전역 · 프로젝트) · API · 사건(이벤트) 종류 · 확인 요청 종류 · 작업 flags 설명 표에 위 아홉 조각이 더한 것.
   - 낡은 줄: 사건 표에 `run.step_limit`이 없음, "작업 단계에 걸음 상한이 없다"는 문장(1198줄 근처), 반영 차례가 "프로젝트마다"라고 적은 곳, 실행 중 취소 설명, "알려진 한계"에서 이제 풀린 것 · 새로 생긴 것(각 조각 README의 "알려진 한계" 줄과 같게).
   - "개선 후보" 절: 이번에 반영한 아홉 개를 "반영된 것"으로 옮기고 반영 커밋(`git log --oneline 96974a1..HEAD`로 확인)을 적는다. 남은 후보(사용자 결정이 필요한 8 · 9번 등)는 그대로 둔다. 후보 목록의 원문이 `docs/working-rules.md` 4절에 있으면 **그 파일은 보호 경로라 고치지 않는다** — HANDOFF.md 쪽에만 "working-rules.md 4절은 아직 옛 목록 — 사용자 승인 뒤 맞춘다"고 적고 보고에도 적는다.
   - 값 · 이름을 지시서를 쓴 에이전트가 정한 것(기본 걸음 상한 250, 시간 초과를 몇 번째에 물을지 2 등)은 문서에도 "에이전트가 정한 값"으로 적는다. 사용자 결정이라고 적지 않는다.
2. **`docs/handoff/index.html`의 "인수인계 문서" 탭과 "문제와 개선" 탭을 같은 내용으로 맞춘다.** 이 파일이 어떻게 만들어지는지 먼저 확인한다(생성 스크립트가 있으면 그것으로, 손으로 고치는 파일이면 기존 마크업을 따라 손으로). "명세" 탭은 `npm run spec:page`가 만든 것이니 **건드리지 않는다**(`test/spec-page.test.ts`가 글자 그대로 견준다 — 고친 뒤 이 시험을 돌린다). "문제와 개선" 탭의 개선 후보 표에서 아홉 개에 "반영됨(2026-12-06)" 표시를 한다.
3. 접속 주소 · 호스트 이름 · IP · 토큰 · 이메일은 저장소 문서에 쓰지 않는다.

## 지킬 것
- 작업 폴더: `/private/tmp/claude-501/s/015545745804/scratchpad/imp`(git worktree, 브랜치 `improve-20261206`). 셸마다 `cd` 뒤 `export PATH=~/.iris/node/bin:$PATH`.
- **문서만 고친다** — `src/` · `web/` · `test/` · `docs/spec/` · README는 고치지 않는다(README에서 틀린 줄을 보면 고치지 말고 보고에 적는다).
- 커밋하지 않는다. 브랜치를 바꾸지 않는다. `git stash` · `git reset` · `git checkout --`를 쓰지 않는다.
- 보호 경로(`docs/working-rules.md`, `docs/tasks/_common.md`)는 고치지 않는다.
- 운영 데이터 `~/.iris`는 읽지도 쓰지도 않는다.
- 추측으로 쓰지 않는다. 문서에 적는 명령 · 옵션 · 사건 이름 · 기본값은 코드(`src/`)나 명세 파일에서 확인한 것만 쓴다.
- 글투는 그 문서의 기존 글투(쉬운 말, 용건부터).

## 끝난 상태의 기준
- `docs/HANDOFF.md`와 `docs/handoff/index.html`(명세 탭 제외)에 아홉 조각의 기능 · 명령 · 설정 · 사건이 빠짐없이 있고, 위에 적은 낡은 줄이 고쳐졌다.
- `IRIS_TEST=1 node --disable-warning=ExperimentalWarning --test --test-timeout=180000 test/spec-page.test.ts`와, 문서를 견주는 다른 시험이 있으면(`grep -rl "HANDOFF\|handoff/index.html" test/`) 그것도 통과.
- 마지막 보고(용건부터 짧게): ① 고친 절 · 탭 ② 돌린 시험 ③ 고치지 못했거나 고치지 않은 것(보호 경로 등)과 까닭 ④ README · 명세에서 본 틀린 줄 ⑤ 주 세션이 정할 것.
