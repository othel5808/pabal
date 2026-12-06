# 조각: [개선 후보 10] 코드에 박힌 상한을 설정으로, verify_parallel을 웹 설정 칸에

## 배경 (2026-12-04 점검의 "상한")
리뷰 회차 · 시도 상한 · 단계 제한 시간은 프로젝트 설정으로 바꿀 수 있다. 같은 저장소의 검증 동시 수 `verify_parallel`은 전역 설정으로 CLI(`iris settings --verify-parallel N`)와 API(`PATCH /api/settings`)에는 있으나 웹 설정 화면에는 칸이 없다. 코드에 박힌 것 셋:
- (가) 시간 초과 · 흔들림 의심 검증을 그 명령만 다시 돌리는 것은 작업 · 커밋마다 한 번(`src/engine/engine.ts`의 `verify_retry_sha`).
- (나) 리뷰 판정을 못 얻으면 두 번째 실패에서 멈춰 확인 요청(`review_unparsable`)을 만든다(`review_parse_failures`).
- (다) 시도 상한 하나를 작업자 실행 실패 · 기준 충돌 · 변경 없음 · 검증 실패(그리고 앞 조각이 더한 걸음 상한 초과)가 함께 써서, 어떤 종류로 몇 번 썼는지 따로 셀 수 없다(`failAttempt`).
앞 조각들이 더한 박힌 값도 있다: 시간 초과뿐인 검증 실패가 같은 커밋에서 몇 번째일 때 묻는지(`VERIFY_TIMEOUT_ASK_AT` = 2).

## 할 일 (값 · 이름 · 설계는 지시서를 쓴 에이전트가 정한 것 — 사용자 결정이 아니다)
1. 전역 설정(`src/core/settings.ts`의 `Settings` · 기본값 · 검사, `iris settings` CLI, `PATCH /api/settings`, 웹 설정 화면)에 셋을 더한다. 기본값은 **지금 동작과 같게** 둔다.
   - `verify_retry_max`(정수 0 ~ 5, 기본 1): 흔들림 의심 검증을 같은 커밋에서 그 명령만 다시 돌리는 횟수. 0이면 다시 돌리지 않는다. 지금의 `verify_retry_sha`(커밋당 한 번)를 커밋별 횟수로 바꾼다 — 옛 DB의 `verify_retry_sha`만 있는 작업은 "한 번 썼다"로 읽는다.
   - `review_parse_retries`(정수 0 ~ 5, 기본 1): 리뷰 판정을 못 얻었을 때 묻기 전에 리뷰를 다시 돌리는 횟수(1이면 지금처럼 두 번째 실패에서 묻는다).
   - `verify_timeout_ask_at`(정수 1 ~ 10, 기본 2): `VERIFY_TIMEOUT_ASK_AT` 상수를 이 설정으로 바꾼다(상수는 기본값의 이름으로 남긴다).
2. (다) 시도 횟수를 **종류별로도 센다**: `failAttempt`가 실패 종류(작업자 실행 실패 / 걸음 상한 초과 / 기준 충돌 / 변경 없음 / 검증 실패 — 앞 조각의 `verify_timeout`에서 "작업자에게 돌려보내기"를 고른 것도 검증 실패로)를 받아 작업 flags에 종류별 횟수를 쌓는다. 시도 상한 자체(`max_attempts`)와 판정은 그대로다(종류별 상한은 만들지 않는다 — 값을 정할 사람이 없다). 종류별 횟수는 ① `attempts_exhausted` 확인 요청 글의 상세 ② `iris task show`(시도 줄 옆) ③ 웹 작업 상세에 보인다. 사용자가 "다시 시도"로 시도 횟수를 0으로 되돌리면 종류별 횟수도 0으로 한다.
3. 웹 설정 화면(`web/src/pages/Others.tsx`의 설정 칸들)에 `verify_parallel`과 위 셋의 칸을 더한다(기존 칸과 같은 컴포넌트 · 같은 저장 방식. 한 줄 설명 포함).
4. `iris settings` 출력 줄, README의 설정 표, `docs/spec/openapi.json` · `docs/spec/cli.json`을 맞춘다.

## 지킬 것
- 기본값에서의 동작은 지금과 완전히 같아야 한다(기존 시험이 그대로 통과).
- 프로젝트별 설정으로 만들지 않는다(전역만).
- 설정 값은 엔진이 그 단계가 돌 때 읽는다(서버를 다시 띄우지 않아도 다음 판정부터 적용).

## 끝난 상태의 기준
- 시험: ① `verify_retry_max` = 0이면 흔들림 의심이어도 다시 돌리지 않고, 2면 같은 커밋에서 두 번까지 다시 돌린다(1은 지금과 같다) ② `review_parse_retries` = 0이면 첫 실패에서 바로 묻고, 2면 세 번째 실패에서 묻는다 ③ `verify_timeout_ask_at`을 3으로 하면 세 번째에 묻는다 ④ 범위 밖 값은 CLI · API 모두 거절한다 ⑤ 종류별 횟수: 검증 실패 한 번 + 변경 없음 한 번 뒤 flags와 `task show`에 종류별로 보이고, `attempts_exhausted` 글에 실리며, "다시 시도" 뒤 0이 된다 ⑥ 옛 flags(`verify_retry_sha`만 있음)를 가진 작업이 한 번 쓴 것으로 읽힌다.
- `npm run typecheck`, 관련 시험, 명세 어긋남 시험, `npm run build:web` 통과.
- 이 일은 엔진을 건드린다. 보고에 "실제 CLI로 확인 필요"를 적는다.

## 구현한 쪽의 보고에서 (검수자가 알 것)
- 종류는 `src/core/attempt-kinds.ts`의 다섯(`worker_failed` · `step_limit` · `base_conflict` · `no_change` · `verify_failed`), flags 칸 `attempt_kinds`.
- 종류별 횟수를 0으로 되돌리는 일은 `transition`(`src/core/tasks.ts`) 한곳에서 한다: `set.attempt === 0`이면 지운다(시도 상한의 "다시 시도", 확인함의 "다시 작업", `retryTask`, 감독의 자동 다시 시도가 모두 여기를 지난다).
- `verify_retry_max`가 2 이상일 때 두 번째 다시 돌리기도 첫 실패에서 판단한 흔들림 사유를 그대로 쓴다.
- 이 기능이 생기기 전에 쓴 시도는 종류별로 세지 않았으므로 합이 시도 수보다 작을 수 있다(README에 적음). 웹 "내 차례" 카드에는 종류별 횟수를 넣지 않았다(지시는 작업 상세만 요구).
- `docs/HANDOFF.md`는 이 조각에서 고치지 않는다(묶음이 끝난 뒤 한 번에 맞춘다) — 결함으로 보지 않는다.

## 검수 1회차 뒤 고친 것
- 흔들린 검증을 다시 돌린 횟수를 커밋 → 횟수 표(`flags.verify_retries`)로 보존한다(가장 최근에 쓴 커밋부터 `VERIFY_RETRY_KEEP` = 20개까지). 옛 모양(`verify_retry_sha`만 있음 = 그 커밋에서 1번, `verify_retry_sha` + `verify_retry_count` = 그 수)도 같은 뜻으로 읽고, 한 번 올리면 표로 옮긴다. 읽기 `verifyRetriesUsed` · 올리기 `bumpVerifyRetry`(트랜잭션 안에서 DB의 최신 flags 위에 씀). A → B → A 순서는 이 두 함수의 시험으로 확인했다(엔진 시험에서는 브랜치를 예전 커밋으로 되돌리기 어렵다).
