# [개선] 한 작업에서만 나온 가드 후보는 확인함에 올리지 않기

## 왜 (2026-12-04)
학습 기능은 교훈이 실린 실행에서 같은 실패가 되풀이되면 "문구로 안 막히는 실패 — 가드 후보: …" 요청(`lesson_guard`, 선택지 `guard` · `guard_task` · `keep` · `retire`)을 확인함에 올린다. 지금 서 있는 이런 요청 셋은 모두 **한 작업 안의 검토 회차들**에서 나왔다. 한 작업에서 같은 지적이 회차마다 되풀이된 것은 그 작업의 사정일 때가 많아, 사용자에게는 잡음이다.

지금 요청이 생기는 곳과 조건(코드에서 확인함):
- `src/core/learning.ts`의 `recur()`. `noteRecurrence`(대화 세션)와 `noteTaskRecurrence`(큐 작업 — `learnFromReview`가 검토 지적마다 부른다)가 이것을 부른다.
- 이 실행에 실렸던 교훈과 새 실패가 비슷하면(`similarity(...) >= 0.45`) 그 쓰임을 `no_effect`로 판정하고(`judgeUse`) `lessons.recurred`를 1 올린다. `recurred >= RECUR_LIMIT`(지금 2)이면 `addInbox`로 `lesson_guard`를 올린다(`dedupe_key: lesson_guard:<교훈 id>` — 같은 키가 **대기 중**이면 새로 만들지 않는다).
- 작업이 몇 개인지는 보지 않는다. 그래서 한 작업의 2 · 3회차 검토만으로 올라간다.

## 먼저 읽을 것
- `src/core/learning.ts`: `recur`, `noteRecurrence`, `noteTaskRecurrence`, `judgeUse`, `learnFromReview`(그 안의 `origin` · `duplicate`), `RECUR_LIMIT`.
- 표: `lesson_uses`(`task_id` · `session_id` · `verdict`), `lesson_origins`(`lesson_id` · `task_id`), `lessons.recurred` — `src/core/db.ts`.
- `src/core/tasks.ts`의 `addInbox`(중복 막기), `listLessons`, `cancelledTaskLessons`(교훈이 나온 작업을 `lesson_origins`로 세는 본보기).
- 설정: `src/core/settings.ts`의 `Settings` · `DEFAULTS` · `updateSettings`(예: `split_nudge_steps`의 검사), `src/cli/main.ts`의 `iris settings`(옵션 받기와 결과 한 줄), 웹 설정 화면이 있으면 그곳(어디인지 코드에서 확인할 것).
- 교훈 목록: `src/cli/extra.ts`의 `lessonCmd`(`list` · `show`), `web/src/pages/Others.tsx`의 교훈 표와 `LessonDetail`, `GET /api/lessons`.

## 만들 것
1. **설정** `guard_min_tasks`(기본 2, 1~100 정수, `iris settings --guard-min-tasks N`). 1이면 지금과 같다. 기존 설정과 같은 꼴로 검사 · 결과 줄 · README에 더한다. 웹 설정 화면이 기존 설정을 모두 보이는 꼴이면 거기에도.
2. **센다 — 교훈의 실패가 걸친 곳의 수**: 함수 하나(예: `guardSpread(db, lessonId)`)로 센다. [운영자]
   - 작업: `lesson_uses`에서 `verdict = 'no_effect'`인 줄의 `task_id`와 `lesson_origins`의 `task_id`를 합쳐 서로 다른 것의 수.
   - 대화: `lesson_uses`에서 `verdict = 'no_effect'`이고 `task_id`가 없는 줄의 서로 다른 `session_id` 하나하나를 한 곳으로 센다.
   - `recur()` 안에서는 이번 실패의 `judgeUse`가 먼저 돌아 이번 작업 · 대화가 이미 세어진다(`learnFromReview`의 `origin`은 `recur` 뒤에 쓰이므로 그것에 기대지 않는다). 이 순서를 테스트로 묶는다.
3. **올리기 조건을 바꾼다**: `recur()`에서 `recurred >= RECUR_LIMIT` **이고** 센 수가 `guard_min_tasks` 이상일 때만 지금과 같은 `lesson_guard` 요청을 올린다(제목 · 본문 · 선택지 · `dedupe_key` 그대로). 본문에 "N개 작업 · 대화에서 되풀이됨" 한 줄을 더한다.
4. **못 미치면**: 요청을 올리지 않고 이벤트 한 줄(`lesson.guard_waiting`, 데이터에 교훈 id · 되풀이 수 · 센 수 · 필요한 수)을 남긴다.
5. **나중에 닿으면**: 다른 작업에서 같은 되풀이가 생겨 `recur()`가 다시 돌 때 위 조건을 다시 본다. 닿으면 그때 한 번 올린다. 같은 교훈의 요청이 대기 중이면 새로 만들지 않는다(`addInbox`의 지금 중복 막기를 그대로 쓴다 — 새 장치를 더하지 않는다).
6. **보이기**: 교훈 목록(`iris lesson list`, `iris lesson show`, 웹 교훈 표와 상세)에서 "되풀이는 됐으나 아직 가드 후보가 아닌" 교훈에 `가드 후보 아님 — 1/2개 작업` 꼴의 표시. 조건: `recurred >= RECUR_LIMIT`, 센 수 < 설정값, 꺼지지 않음. `GET /api/lessons`의 행에 센 수와 필요한 수를 싣는다(예: `guard_spread`, `guard_need`).
7. README의 학습 설명과 명령 표.

## 지킬 것
- 바꾸는 것은 **`recur()`에서 `lesson_guard`를 올리는 조건 하나**다. `recurred`를 세는 법, `no_effect` 판정, `lesson_revert`(해로움 판정) 요청은 그대로.
- 대화 세션에서 올라오는 길(`noteRecurrence`)도 같은 조건을 쓴다.

## 하지 않을 것
- 이미 대기 중인 `lesson_guard` 요청을 닫거나 고치거나 다시 셈하지 않는다.
- 선택지(`guard` · `guard_task` · `keep` · `retire`)와 그것들이 하는 일(`src/core/effects.ts`, `src/core/inbox-view.ts`, `src/gateway/discord.ts`)을 바꾸지 않는다.
- `learnFromReview`의 `duplicate` 길(교훈이 실리지 않은 실행에서 같은 내용이 또 나옴)에서 새로 요청을 올리게 하지 않는다. 그 길은 지금처럼 `recurred`와 `lesson_origins`만 남긴다 — 그것이 나중의 셈에 들어갈 뿐이다. [운영자]
- 처리된(`keep` 등) 요청 뒤에 다시 올라오는 지금의 동작은 바꾸지 않는다(이번 범위 밖).
- 지난 데이터를 다시 훑어 요청을 만드는 일괄 작업을 만들지 않는다.

## 테스트 (필수 — 먼저 실패를 본다)
- 한 작업의 검토 회차들에서만 되풀이(교훈이 실린 실행 → 같은 지적 두 번) → `lesson_guard` 요청 없음, `lesson.guard_waiting` 이벤트 있음, 교훈 목록 API에 `guard_spread 1 · guard_need 2`.
- 이어서 다른 작업에서 같은 되풀이 → 요청이 정확히 하나 생긴다. 그 뒤 세 번째 작업에서 또 되풀이 → 대기 중이므로 둘째가 생기지 않는다.
- `guard_min_tasks 1` → 지금과 같이 한 작업만으로 올라온다.
- 기존 테스트(`test/features.test.ts`, `test/inbox-outcome.test.ts`, `test/inbox-origin.test.ts`에 `lesson_guard`가 나온다) 가운데 한 작업만으로 요청이 생기기를 기대하는 것은 기본값이 바뀌어 떨어질 수 있다. 그런 테스트에는 단언을 느슨하게 하지 말고 `guard_min_tasks 1`을 주어 원래 뜻대로 돌게 하고, 어느 테스트를 그렇게 했는지 보고에 적는다.
- 대화 세션 둘에서의 되풀이 → 둘로 센다.
- 설정 검사: 0 · 101 · 글 → 오류. `iris settings` 결과 줄에 값이 보인다.
- 웹을 고쳤으면 `npm run build:web`.
