# [결함 4/4] 실제 실행기로 돈 실행의 지시문을 가려서 파일로 남기고 `iris task logs --prompt`로 보기

원래 작업 t_v6qrbbkb(서로 독립된 작은 결함 넷)를 나눈 넷째 단계다. 앞 단계들이 반영된 브랜치 위에서 시작하지만 그 결과에 기대지 않는다. 3단계가 README와 `src/cli/main.ts`를 고쳤을 수 있으니 먼저 읽고 그 위에 더한다.

## 이 단계가 맡는 범위
- 원래 요청의 **4번 항목 전부**:
  1. `src/engine/engine.ts`의 `runAgent`와 감독 실행에서 `runner.run(...)` 직전에 `${logPath}.prompt.txt`를 엔진이 쓴다(실행기 종류와 무관, 소유자만 읽는 권한). fake · shell의 같은 쓰기와 어긋나지 않게.
  2. 쓰기 전에 비밀값 무늬를 `«가림»` 같은 표시로 바꾼다. 무늬는 `src/agent/websearch.ts`의 `SECRET_RE` 또는 `src/skills/guard.ts` 무늬를 한곳(예: `src/core/util.ts`)으로 옮겨 함께 쓰고, 원래 쓰던 곳도 그것을 쓰게 한다. 실행기에 넘기는 지시문은 가리지 않는다. 가린 곳이 있으면 첫 줄에 "비밀값으로 보이는 N곳을 가림". 64자 넘는 긴 글자열 같은 넓은 무늬를 쓸지 판단해 적는다.
  3. `src/cli/main.ts`의 `taskCmd` `logs`에 `--prompt`(파일이 없으면 "이 실행은 지시문을 남기지 않았습니다" 한 줄, 머리 꼴은 지금과 같게).
  4. README의 `iris task logs` 설명에 `--prompt`.
- 보고에 "실제 CLI로 확인 필요"를 적는다(W-04).

## 하지 않을 것 (다른 단계의 몫)
- 웹 표 두 개 — 1 · 2단계. 줄바꿈 제목 — 3단계(이미 반영됨, 손대지 않는다).
- 원래 요청 4번의 "하지 않을 것"(DB에 넣기 · 웹/`GET /api/runs/:id/log` · 대화 세션 로그 · 정리 장치 · `prompt.ts` 변경).

## 먼저 읽을 것
- `src/engine/engine.ts`(`runAgent`, 감독 실행 1230줄 근처, `writeProfile`의 `writable`), `src/engine/exec.ts`, `src/engine/runners/{fake,shell,claude,codex,agy,native}.ts`
- `src/agent/websearch.ts`(`SECRET_RE`), `src/skills/guard.ts`, `src/core/util.ts`
- `src/cli/main.ts`(`taskCmd` logs), `test/runners.test.ts`(대역 CLI 방식), `test/order.test.ts`의 `promptOf`

## 테스트
- 원래 요청 4번의 "테스트"를 그대로: 대역 claude · codex로 작업 · 리뷰 지시문 파일, 사용자 추가 지시, 비밀값 가림(대역이 받은 입력과 견줌), `iris task logs --prompt` 두 경우, 기존 시험 통과. `npm run typecheck`, `npm test`.

## 이 단계에 공통으로 지킬 것
- 원래 요청의 "모든 항목에 공통으로 하지 않을 것"을 그대로 지킨다: 새 npm 패키지를 더하지 않는다(Playwright를 저장소에 넣지 않는다), 엔진의 단계 흐름(작업 → 검증 → 리뷰 → 반영)을 바꾸지 않는다, `docs/working-rules.md`를 건드리지 않는다, 운영 중인 `~/.iris`와 4747 포트를 쓰지 않는다(웹 확인은 임시 `IRIS_HOME`과 다른 포트로, 끝나면 끈다).
- 원래 요청에 "확인 못 함"으로 적힌 전제는 먼저 확인하고, 전제가 틀리면 고치지 말고 무엇이 달랐는지 보고한다(사용자가 정한 것).
  - **예외 — 이 단계의 "확인 못 함" 하나는 결과와 무관하게 진행한다.** "claude의 `stream-json --verbose` 출력에 처음 받은 지시문이 다시 찍히는지"는 원래 요청이 "찍히지 않는다고 보고 진행해도 된다 — 아래 방법은 그와 무관하다"고 적었다. 그러므로 찍히든 찍히지 않든(또는 실제 claude CLI가 없어 확인할 수 없든) 이 단계를 멈추지 않고 위 1 ~ 4를 모두 고친다. 보고에는 실제로 어땠는지(찍힘 · 안 찍힘 · 확인 못 함과 그 까닭)만 적는다. 찍힌다고 확인되어도 실행 로그 쪽을 가리거나 고치지 않는다(범위 밖 — 필요하면 보고에 다음 일로 적는다).
  - 이 단계에는 그 밖에 "확인 못 함"으로 적힌 전제가 없다. 일괄 중단 규칙은 이 예외 말고는 그대로다.
- 작업 폴더에는 의존 패키지 폴더가 없다. 먼저 `ln -sfn /Users/othels/github/iris/node_modules node_modules && ln -sfn /Users/othels/github/iris/web/node_modules web/node_modules`를 한다.
- 테스트를 먼저 쓰고 실패를 본 뒤 구현한다. 기존 테스트를 지우거나 느슨하게 고치지 않는다. 시간에 기대는 테스트를 쓰지 않는다(W-05).
- 앞 단계가 반영된 브랜치 위에서 시작한다. **앞 단계가 만든 코드를 먼저 읽고 그 위에 만든다.** 이 지시서의 이름 · 구조가 실제 코드와 다르면 코드를 따르고 보고에 적는다.
- 보고에는 원래 요청의 "확인 (모든 항목을 마친 뒤)" 가운데 이 항목에 해당하는 것을 적는다.

## 원래 요청 전문 (그대로 인용)

> # 작업 t_v6qrbbkb: [결함] 작은 결함 넷: 사용량 표 · 작업 표 넘침, 여러 줄 제목, 실제 실행의 지시문 기록
>
> # [결함] 사용량 표 · 작업 목록 표의 넘침, 여러 줄 작업 제목, 실제 실행의 지시문이 남지 않음 — 서로 독립된 결함 넷
>
> ## 무슨 일 (2026-12-04)
> 따로 발견된 작은 결함 넷을 한 건에 모았다. **네 항목은 서로 독립이다** — 고칠 파일이 거의 겹치지 않고(1은 `web/src/pages/Accounts.tsx`, 2는 `web/src/pages/Tasks.tsx`, 3은 `src/core/tasks.ts` 근처, 4는 `src/engine/` · `src/cli/main.ts`의 `task logs`), 어느 하나가 다른 것의 결과에 기대지 않으며, 각각 따로 반영되어도 된다. README에 적을 것도 항목마다 따로다.
>
> 아래 "지금 동작"은 2026-12-04 `handoff-agy-mailbox`(e23aacd)의 코드를 읽어 확인한 것이다. "확인 못 함"이라고 적힌 것은 작업자가 먼저 확인하고, 전제가 틀리면 그 항목은 고치지 말고 무엇이 달랐는지 보고한다.
>
> ## 모든 항목에 공통으로 하지 않을 것
> - 새 npm 패키지를 더하지 않는다(Playwright를 저장소에 넣지 않는다).
> - 엔진의 단계 흐름(작업 → 검증 → 리뷰 → 반영)을 바꾸지 않는다.
> - `docs/working-rules.md`를 건드리지 않는다.
> - 운영 중인 `~/.iris`와 4747 포트를 쓰지 않는다(웹 확인은 임시 `IRIS_HOME`과 다른 포트로, 끝나면 끈다).
>
> ---
>
> ## 1. AI 계정 화면의 "사용량" 표가 390px에서 넘친다
>
> ### 지금 동작 (파일 · 함수 이름)
> - 표는 `web/src/pages/Accounts.tsx`의 `AccountsPage` 아래쪽 `<Block title="사용량" …>` 안의 `<Table data={usage.data} columns={usageColumns} …>`다(`Others.tsx`가 아니다. `Others.tsx`의 "계정별 작업 실행 사용량"은 시스템 화면의 다른 카드다 — 이번 범위 밖).
> - `usageColumns`는 여섯 칸: 계정(`name`) · 오늘(`today`, 실패한 호출 수를 둘째 줄로) · 7일(`week`) · 30일(`month`, 용도별 토큰을 둘째 줄로) · 하루 예산(`budget_used`, `pixel(170)`) · 공급자가 알려 준 남은 한도(`limits`). 너비가 정해진 것은 하루 예산 하나다.
> - 같은 화면 위쪽의 계정 표는 좁은 화면 고침(작업 t_v3xchtw5, 커밋 90a4b2c와 그 리뷰 수정 e23aacd)에서 이미 `narrowColumns(columns, isNarrow, {...})`로 바뀌었다. `AccountsPage` 안에 `const isNarrow = useNarrow();`가 이미 있다. 사용량 표는 그때 범위 밖이어서(`docs/tasks/x24-narrow-screen-layout.md`의 "하지 않을 것") `usageColumns`를 그대로 쓴다.
> - 공통 도구(`web/src/ui.tsx`): `useNarrow()`(경계는 `AppShell`이 햄버거 메뉴로 바뀌는 폭 하나 — `useAppShellMobile().isMobile`), `narrowColumns(columns, isNarrow, keep)`(넓은 폭이면 columns를 그대로 돌려줌, 좁으면 `keep`의 키만 남기고 그 값으로 칸 속성을 덮어씀).
> - 표 너비가 390에서 약 470px라는 수치: **확인 못 함 — 작업자가 먼저 잰다.** 결함을 찍은 기록(`/private/tmp/claude-501/-Users-othels-github/725ea7a7-bde4-4d7b-8d7c-2c1ad374b541/scratchpad/webcheck/result.json`)의 `m390.accounts`에는 넓은 표가 하나(480px)만 적혀 있고 그것이 위쪽 계정 표인지 사용량 표인지 그 기록만으로는 가릴 수 없다. 그 DB에 사용 기록이 없으면 사용량 표는 빈 표(`EmptyState`)로 그려졌을 수 있다.
>
> ### 고칠 것
> - 사용량 표에도 위쪽 계정 표와 같은 방식(`narrowColumns` + 이미 있는 `isNarrow`)을 쓴다. 따를 본보기: `git show 90a4b2c -- web/src/pages/Accounts.tsx web/src/ui.tsx`와 `git show e23aacd`(좁은 폭에서 숨긴 칸의 정보를 이름 칸에 붙이는 방식).
> - **사용량 표에는 자세히 화면 · 편집 대화상자가 없다.** 그러므로 칸을 숨기기만 하면 내용이 사라진다. 좁은 폭에서 숨기는 칸의 내용은 남는 칸(예: 계정 칸이나 오늘 칸) 안에 줄로 붙여, 1280에서 보이던 정보가 390에서도 모두 보이게 한다. 어느 칸을 숨기고 그 내용을 어디에 붙였는지 보고에 표로 적는다.
> - 1280에서는 칸 · 순서 · 너비가 지금과 같다.
>
> ### 하지 않을 것
> - `/api/accounts/usage`의 응답과 서버 코드를 바꾸지 않는다.
> - 위쪽 계정 표, 시스템 화면의 "계정별 작업 실행 사용량"(`Others.tsx`), 그 밖의 화면을 손대지 않는다.
> - `useNarrow`의 경계 폭을 바꾸지 않는다. 날것의 `<div>`, 직접 쓴 px 값을 들이지 않는다(칸 너비는 `pixel()` · `proportional()`만).
>
> ### 테스트 (먼저 실패를 본다)
> 웹 화면은 저장소에 시험 틀이 없다. `docs/tasks/x24-narrow-screen-layout.md`의 "확인"에 적힌 Playwright 방식(같은 webcheck 폴더의 `node_modules/playwright`, `check5.js`의 재는 방식, 임시 `IRIS_HOME` · 결함을 찍은 임시 홈 DB의 사본, `--no-engine`, 4747이 아닌 포트)을 그대로 따른다. 그 폴더의 파일은 고치지 않는다.
> - 사용량 표가 비어 있으면 넘침을 볼 수 없다. 임시 홈 DB에 사용 기록이 없으면 사용 기록이 생기게 한 뒤(예: 가짜 실행기로 작업 하나를 돌리거나 대화 하나를 보내 기록이 쌓이게) 잰다. 어떻게 채웠는지 보고에 적는다.
> - 고치기 전 390에서: 사용량 표 스크롤 영역의 `scrollWidth`와 `clientWidth`를 재어 `scrollWidth > clientWidth`를 먼저 본다. **넘치지 않으면 고치지 않고 잰 값을 보고한다.**
> - 고친 뒤 390에서 `scrollWidth <= clientWidth`, 1280 전후 스크린샷이 같다.
> - `npm run typecheck`, `npm run build:web`.
>
> ---
>
> ## 2. 작업 목록 표가 1280px에서 넘친다(재 보고 판단)
>
> ### 지금 동작 (파일 · 함수 이름)
> - `web/src/pages/Tasks.tsx`의 `TasksPage` 안 `columns`(`useMemo`): 작업(`proportional(1, {minWidth: 280})`) · 상태(`pixel(150)`) · 순서(`proportional(1, {minWidth: 160})`) · 프로젝트(`pixel(140)`) · 작업자(`pixel(120)`) · 재시도(`pixel(70)`) · 갱신(`pixel(110)`). 최소 폭만 더해도 1030px이고 칸 안쪽 여백이 더해진다.
> - 좁은 폭(`useNarrow()`가 참)에서는 이미 `narrowColumns`로 제목 칸 하나만 남긴다(t_v3xchtw5에서 고침). 넓은 폭에서는 위 일곱 칸을 그대로 쓴다.
> - 1280 창에서 사이드 메뉴를 뺀 본문 폭이 얼마인지, 그래서 표가 실제로 넘치는지: **확인 못 함 — 작업자가 먼저 잰다.** 코드만으로는 단정할 수 없다(사이드 메뉴 폭 · 칸 여백 · `Page`의 `width` 등).
>
> ### 고칠 것
> - 먼저 1280×900에서 `#/tasks`를 띄우고 작업 목록 표 스크롤 영역의 `scrollWidth`와 `clientWidth`를 잰다(작업이 몇 개 있고 제목이 긴 것이 섞인 자료로).
> - **넘치지 않으면 고치지 않는다.** 잰 값과 스크린샷 경로를 보고하고 이 항목을 끝낸다.
> - 넘치면: 1280에서 표 안의 가로 스크롤 없이 일곱 칸이 다 보이게 한다. 방법은 Astryx 안에서 고르고(예: 고정 폭 칸의 너비 줄이기, `proportional`의 `minWidth` 조정, 덜 중요한 칸을 중간 폭에서 숨기고 그 내용을 작업 상세에서 보게 하기) 고른 까닭을 적는다. 칸을 숨긴다면 그 내용을 어디서 보는지 표로 적는다.
>
> ### 하지 않을 것
> - 390(좁은 폭)의 작업 목록 모습을 바꾸지 않는다(`narrowColumns`의 `title` 덮어쓰기 그대로).
> - `useNarrow`의 경계를 바꾸지 않는다. 새 경계(중간 폭)가 꼭 필요하면 `web/src/ui.tsx`에 하나만 두고 까닭을 적는다.
> - 작업 상세의 본문 표(증거 · 실행 · 사건), `/api/tasks`의 응답을 바꾸지 않는다.
>
> ### 테스트 (먼저 실패를 본다)
> - 1번과 같은 Playwright 방식. 고치기 전 1280에서 `scrollWidth > clientWidth`를 본다(넘치지 않으면 여기서 끝).
> - 고친 뒤 1280에서 `scrollWidth <= clientWidth`, 390 전후 스크린샷이 같다. 1440 같은 더 넓은 폭에서도 한 번 찍어 이상이 없는지 본다.
> - `npm run typecheck`, `npm run build:web`.
>
> ---
>
> ## 3. 줄바꿈이 든 작업 제목을 그대로 받는다
>
> ### 지금 동작 (파일 · 함수 이름)
> - **CLI** `src/cli/main.ts`의 `taskCmd`, `sub === 'add'`: 제목은 위치 인자 또는 `--title`(`const title = ref ?? str(a, 'title')`). 비었는지만 보고 그대로 `tk.createTask`에 넘긴다.
> - **웹 · API** `src/server/server.ts`: `route('POST', '/api/tasks', ({ body }) => tk.createTask(db, body as tk.TaskInput, ACTOR))` — 본문을 그대로 넘긴다. 웹의 새 작업 대화상자(`web/src/pages/Tasks.tsx`, 제목은 한 줄 `TextInput`)로는 줄바꿈을 넣기 어렵지만, API는 무엇이든 받는다.
> - **공통** `src/core/tasks.ts`의 `createTask`: `let title = input.title?.trim() ?? ''` — 앞뒤 공백만 떼고 안쪽 줄바꿈(`\n`, `\r`)은 그대로 `tasks.title`에 들어간다.
> - `createTask`를 부르는 곳은 위 둘 말고도 있다: `src/core/schedules.ts`의 `fireDueSchedules`(일정에 저장된 제목 — `addSchedule`도 `trim()`만 함), `src/gateway/discord.ts`의 `!task`(이미 첫 줄만 제목으로 씀), `src/core/order.ts`의 `spawnChain`(`briefTitle` → `firstHeading`, 한 줄), `src/core/effects.ts`(제안된 작업 `p.title` 그대로 · 가드 작업과 흔들리는 시험 작업은 `replace(/\s+/g, ' ')`로 한 줄). `src/core/order.ts`의 `loadBrief`는 `flags.brief_title_auto`일 때 `firstHeading`으로 제목을 다시 쓴다(한 줄).
> - 깨지는 곳(코드에서 확인함):
>   - `src/cli/extra.ts`의 `accountRunsCmd`(`iris usage --accounts`)의 "가장 많이 쓴 실행" 줄이 `t.title`을 그대로 찍는다.
>   - `src/cli/main.ts`의 `iris task show` 첫 줄(`bold(d.title)`)이 그대로 찍는다.
>   - 웹 `web/src/pages/Others.tsx`의 계정별 작업 실행 사용량 카드가 제목을 `Text` 안에 그대로 넣는다.
> - `iris task list`는 깨지지 않을 수 있다: 표에 넣을 때 `clip(t.title, 34)`를 쓰고, `clip`(`src/cli/main.ts`)은 먼저 `s.replace(/\s+/g, ' ')`로 공백을 한 칸으로 줄인다. 웹 작업 목록(`Link`)에서 줄바꿈이 실제로 줄을 꺾는지는 **확인 못 함 — 작업자가 먼저 확인**(HTML은 보통 줄바꿈을 공백으로 그리지만 Astryx `Link`의 `white-space`를 보지 않았다).
> - 운영 DB(`~/.iris/iris.db`, 읽기만 함)에는 지금 줄바꿈이 든 작업 제목 · 일정 제목이 0건이다.
>
> ### 고칠 것 — 제안 (작업자가 코드를 다시 보고 다르게 판단하면 근거와 함께 보고)
> - **막는 곳은 `createTask` 한 곳**을 제안한다. CLI · API · Discord · 일정 · 이어 올리기 · 확인함 효과가 모두 이 함수를 지나므로, 여기서 막으면 새 입구가 생겨도 빠지지 않는다. CLI나 서버에서만 막으면 `effects.ts`의 제안된 작업 · 일정 같은 다른 입구가 남는다.
> - **거부를 추천한다**(첫 줄만 쓰기보다). 까닭:
>   - 첫 줄만 쓰면 둘째 줄부터의 글이 소리 없이 사라진다. 그 글이 사실 본문이었을 수 있는데 사용자는 알 길이 없다.
>   - 거부하면 CLI · API를 쓰는 쪽(사람 · 에이전트)이 그 자리에서 오류(`IrisError('bad_task', …)`, 고칠 방법 — "본문은 --body로" — 을 담은 문장)를 받아 고친다. 기존 오류 처리 길을 그대로 쓴다.
>   - 안쪽에서 제목을 만드는 입구(Discord · 이어 올리기 · 가드 · 흔들리는 시험)는 이미 한 줄을 만들므로 거부에 걸리지 않는다.
>   - 걸릴 수 있는 입구 둘은 따로 막는다: `addSchedule`도 같은 검사로 거부한다(일정이 저장된 뒤 발화할 때마다 `schedule.failed`가 나는 일을 막으려고). 확인함 효과의 제안된 작업(`effects.ts`, 대화 에이전트가 쓴 `p.title`)은 사람이 앞에 없으므로 거부 대신 그 자리에서 공백을 한 칸으로 줄여 넘긴다(이미 같은 파일의 다른 두 곳이 그렇게 한다).
> - 무엇을 줄바꿈으로 볼지: `\n` · `\r`(그리고 작업자 판단으로 유니코드 줄 구분자 U+2028 · U+2029). 탭은 이번 범위 밖.
>
> ### 하지 않을 것
> - 이미 저장된 작업 · 일정의 제목을 고치는 일괄 작업을 만들지 않는다(운영 DB에는 0건).
> - 제목 길이 상한을 새로 두지 않는다.
> - 제목을 찍는 곳들(`iris usage --accounts`, `task show`, 웹 카드)을 따로 고치지 않는다 — 입구에서 막는 것으로 끝낸다. 깨질 수 있는 곳을 더 찾으면 보고에만 적는다.
> - `loadBrief` · `firstHeading`의 동작을 바꾸지 않는다.
>
> ### 테스트 (먼저 실패를 본다)
> - `createTask`에 `"제목\n둘째 줄"` · `"제목\r\n둘째"`를 주면 `bad_task` 오류, 작업이 생기지 않는다.
> - `iris task add --project <p> "$(printf '제목\n둘째')"`(CLI) · `POST /api/tasks`(서버, `test/server.test.ts`의 방식)가 오류를 낸다.
> - `addSchedule`에 줄바꿈 제목 → 오류.
> - 확인함 효과로 제안된 작업의 제목에 줄바꿈이 있으면 한 줄로 줄어 만들어진다.
> - 한 줄 제목, `--brief`로 제목을 비운 경우, Discord `!task`, 이어 올리기는 지금과 같다(기존 테스트가 그대로 통과).
> - `npm run typecheck`, `npm test`.
>
> ---
>
> ## 4. 실제 실행기(claude · codex)로 돈 실행의 지시문 원문이 남지 않는다
>
> ### 지금 동작 (파일 · 함수 이름)
> - 실행 하나의 기록 자리: `src/engine/engine.ts`의 `runAgent`가 `logDir = <IRIS_HOME>/logs/<작업 id>`, `logPath = <logDir>/<work|review>-<회차>.log`를 정하고 `startRun`으로 `runs.log_path`에 적는다. 감독 실행(`supervise`, 같은 파일 1230줄 근처)도 `supervise-<회차>.log`로 같다.
> - 로그 파일에는 실행기 CLI의 표준 출력이 쌓인다(`src/engine/exec.ts`의 `outPath`). 지시문은 표준 입력으로 넘어간다(`claude.ts` · `codex.ts` 모두 `stdin: req.prompt`). `exec.ts`는 표준 입력을 로그에 쓰지 않는다.
> - 지시문을 파일로 남기는 것은 두 실행기뿐이다: `src/engine/runners/fake.ts`와 `src/engine/runners/shell.ts`가 `writeFileSync(\`${req.logPath}.prompt.txt\`, req.prompt)`. 시험들은 이 파일을 읽어 실린 구역을 확인한다(`test/order.test.ts`의 `promptOf`, `test/inbox-note.test.ts`, `test/learning-queue.test.ts`, `test/note-author.test.ts`, `test/review-base.test.ts`).
> - `src/engine/runners/claude.ts` · `codex.ts` · `agy.ts` · `native.ts`는 지시문을 남기지 않는다. 운영 홈의 `~/.iris/logs` 아래에도 `*.prompt.txt`가 하나도 없다(읽기만 해서 확인, 로그 파일은 300개 남짓).
> - 샌드박스 규칙(`writeProfile`, `runAgent` 안)은 이미 `${logPath}.prompt.txt`를 쓸 수 있는 자리로 열어 둔다.
> - `agy.ts`는 리뷰일 때 지시문 앞에 안내 한 단락을 더 붙여 넘긴다 — 엔진이 만든 지시문과 실제로 넘어간 글이 이 실행기에서는 다르다.
> - `iris task logs <작업> [--run <실행 id>] [--raw] [--follow]`(`src/cli/main.ts`의 `taskCmd`, `sub === 'logs'`)와 `GET /api/runs/:id/log`(`src/server/server.ts`)는 `runs.log_path`만 읽는다.
> - claude의 `stream-json --verbose` 출력에 처음 받은 지시문이 다시 찍히는지: **확인 못 함 — 작업자가 먼저 확인**(코드상 `logview.ts`는 `user` 사건을 도구 결과로만 읽는다). 찍히지 않는다고 보고 진행해도 된다 — 아래 방법은 그와 무관하다.
>
> ### 지시문에 비밀값이 들어갈 수 있는 길 (코드에서 확인함)
> 엔진이 지시문에 직접 넣는 것은 DB · 저장소의 글뿐이다(`src/engine/prompt.ts`의 `buildWorkPrompt` · `buildReviewPrompt` · `buildSupervisePrompt`). 계정 설정 · 환경 변수 · 프로젝트의 알림 웹훅(`notify_webhook`)은 지시문에 들어가지 않는다. 그러나 다음 글은 사람 · 에이전트 · 작업자가 쓴 것을 그대로 싣는다:
> - 작업 본문, 사용자 추가 지시 · 에이전트 의견(작업 코멘트), 사용자가 정한 것(확인함 메모), 이전 시도에서 돌아온 것, 교훈, 리뷰 권고.
> - 프로젝트 공통 지시문 · 작업 기준 문서(기준 브랜치의 파일).
> - 리뷰 지시문의 diff(`g.diffText(cwd, baseTip, 'HEAD', 120_000)`) — 작업자가 비밀값이 든 파일을 커밋하면 그대로 실린다.
> - 감독 지시문의 작업자 마지막 보고 · 확인 요청 본문.
> 즉 누군가 이런 글에 키를 적으면 지시문 파일에도 남는다. 같은 글은 지금도 DB와 실행 로그(도구 결과로 파일 내용이 찍힘)에 남을 수 있으므로 새 노출은 아니지만, 파일로 남기는 이상 가린다.
> - 이미 있는 비밀값 무늬: `src/agent/websearch.ts`의 `SECRET_RE`(모듈 안 상수, 내보내지 않음), `src/skills/guard.ts`의 "하드코딩된 비밀" 무늬. `src/core/util.ts`의 `maskSecret`은 URL용이라 이 일에 맞지 않는다.
>
> ### 고칠 것 — 가장 작은 방법
> 1. **엔진 한 곳에서 남긴다**: `runAgent`와 감독 실행에서 `runner.run(...)`을 부르기 직전에 `${logPath}.prompt.txt`에 지시문을 쓴다(실행기 종류와 무관). 이름과 자리를 fake · shell과 같게 하므로 기존 시험이 읽는 자리가 그대로다. fake · shell 안의 같은 쓰기는 빼거나 그대로 두되(덮어써도 같은 글), 둘이 어긋나지 않게 한다.
>    - `agy`처럼 실행기가 앞에 글을 더 붙이는 경우는 엔진이 만든 지시문을 남기는 것으로 충분하다(그 차이는 보고에 적는다). 실행기마다 따로 쓰게 하지 않는다.
>    - 파일 권한은 소유자만 읽게(예: `0o600`) 쓴다 — 작업자가 판단해 근거를 적는다.
> 2. **가린다**: 파일에 쓰기 전에 비밀값 무늬에 맞는 부분을 `«가림»` 같은 표시로 바꾼다. 무늬는 새로 만들지 말고 `SECRET_RE` 또는 guard 무늬를 한곳(예: `src/core/util.ts`)으로 옮겨 함께 쓴다(옮기면 원래 쓰던 곳도 그것을 쓰게 한다). **실행기에 넘기는 지시문 자체는 가리지 않는다** — 기록용 파일만 가린다. 가린 곳이 있으면 파일 첫 줄에 "비밀값으로 보이는 N곳을 가림"을 적는다. 너무 넓게 잡는 무늬(예: 64자 넘는 긴 글자열)는 diff의 해시 · 잠금 파일을 가릴 수 있으니, 그대로 쓸지 뺄지 판단해 적는다.
> 3. **CLI로 본다**: `iris task logs <작업> [--run <실행 id>] --prompt`가 그 실행의 `${log_path}.prompt.txt`를 그대로 찍는다. 파일이 없으면(이 고침 전의 실행) "이 실행은 지시문을 남기지 않았습니다"를 한 줄로 알린다. 첫 줄의 `# <실행 id> · 단계 · 상태 · 경로` 머리는 지금과 같은 꼴로.
> 4. README의 `iris task logs` 설명에 `--prompt`를 더한다.
>
> ### 하지 않을 것
> - DB에 지시문을 넣지 않는다(표 · 열을 더하지 않는다). 파일 하나로 끝낸다.
> - 웹 화면 · `GET /api/runs/:id/log`에 지시문 보기를 더하지 않는다(이번 범위 밖 — 필요하면 보고에 다음 일로만 적는다).
> - 대화 세션(`src/agent/cli-turn.ts`의 `session-<id>.log`)의 지시문은 손대지 않는다.
> - 오래된 지시문 파일을 지우는 정리 장치를 만들지 않는다.
> - 지시문을 만드는 법(`prompt.ts`)과 실린 구역의 순서를 바꾸지 않는다.
>
> ### 테스트 (먼저 실패를 본다)
> - `test/runners.test.ts`의 대역 `claude` · `codex` 스크립트(PATH 앞에 두는 방식)로 작업 하나를 돌린 뒤, 작업 · 리뷰 실행마다 `${run.log_path}.prompt.txt`가 있고 안에 "## 작업 규칙"(작업) · "## 변경 내용"(리뷰)이 든다. 고치기 전에는 파일이 없어 떨어지는 것을 먼저 본다.
> - 사용자 추가 지시(`iris task say` 또는 `addComment`)를 단 작업을 대역 claude로 돌리면 지시문 파일에 "## 사용자 추가 지시"와 그 글이 있다.
> - 작업 본문에 비밀값 무늬(예: `sk-ant-` 뒤 긴 글자)를 넣고 돌리면 지시문 파일에는 가린 표시가 있고 원래 값은 없다. 대역 CLI가 받은 표준 입력에는 원래 값이 그대로 있다(대역이 받은 입력을 파일로 남기게 해서 견준다).
> - `iris task logs <작업> --prompt`가 파일 내용을 찍고, 파일이 없는 실행에는 안내 한 줄을 찍는다.
> - 기존 시험(`order` · `inbox-note` · `learning-queue` · `note-author` · `review-base`)이 그대로 통과한다.
> - `npm run typecheck`, `npm test`.
>
> ---
>
> ## 확인 (모든 항목을 마친 뒤)
> - `npm run typecheck`, `npm test`, 웹을 고쳤으면 `npm run build:web`.
> - 항목마다 따로: 고치기 전에 본 실패(잰 값 · 떨어진 테스트 이름), 고친 뒤 통과, 고치지 않았으면 그 까닭(예: 2번에서 1280에서 넘치지 않음).
> - 1 · 2번은 390과 1280 전후 스크린샷 경로, 숨기거나 옮긴 칸과 그 내용을 볼 수 있는 곳의 표.
> - 3번은 막은 곳과 거부 · 줄임을 고른 까닭, 따로 처리한 입구(일정 · 확인함 효과).
> - 4번은 지시문 파일 하나의 예(가린 부분 포함, 비밀값 없이), 실행기별로 남는지(claude · codex · agy · native · shell · fake), 가리는 무늬를 어디에 두었는지.
> - "확인 못 함"으로 적힌 전제마다 실제로 어땠는지.
