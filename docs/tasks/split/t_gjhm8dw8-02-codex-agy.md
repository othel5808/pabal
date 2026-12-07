# [계정 사용량 2/4] Codex · agy 한도가 웹에 안 보이는 원인 찾아 고치기, agy는 실행 뒤 자동으로 읽히게
touches: src/engine/runners/agy.ts, src/engine/runners/codex.ts, src/engine/engine.ts, src/core/usage.ts, src/server/server.ts, web/src/pages/Accounts.tsx, web/src/sidebarAccounts.ts, web/src/components/SidebarAccounts.tsx, test/agy-limits.test.ts, test/codex-limits.test.ts, test/account-summary.test.ts, test/web-*.test.ts

원래 작업 t_gjhm8dw8을 나눈 둘째 단계다. 원래 요청 범위 3번(Codex · agy)을 맡는다. 1단계(Claude 모델별 주간 한도)가 반영된 브랜치 위에서 시작한다 — 1단계가 바꾼 `src/core/usage.ts`를 먼저 읽는다.

## 이 단계가 맡는 범위
- **Codex:** 운영 터미널에는 codex `5시간 · 7일`이 보이는데 사용자는 웹에 안 보인다고 했다. 지은이가 훑어본 바로는 `accountSummary`(`src/core/usage.ts`)가 codex에도 `cli_observed` 항목을 만드는 것으로 보인다 — 그러니 원인이 다른 곳(예: 웹 `Accounts.tsx`가 runner를 claude로만 걸러 보이기, 사이드바 접힌 줄 고르기, 초기화 시각이 지나 null이 됨, 단위(초 · ms) 차이 등)일 수 있다. 임시 데이터 홈에서 codex 계정과 지어낸 관측을 넣고 `/api/accounts/summary` · `/api/accounts/usage` 응답과 웹 두 곳(사이드바 "AI 계정" · "AI 계정" 화면)을 직접 보고 실제 원인을 찾아 고친다. 원인이 "관측 뒤 초기화 시각이 지나 비었다"이면 여기서는 원인만 보고하고 표시는 3단계에 넘긴다(보고에 적는다).
- **agy:** `src/engine/runners/agy.ts`에는 실행 뒤 `agy -p "/usage"`로 읽는 자동 조회(`agyUsageProbe`, 테스트에서만 꺼짐)와 손으로 하는 새로고침(`refreshAgyLimits`, `POST /api/accounts/:id/refresh-limits`)이 이미 있는데 운영 표에 agy 줄이 하나도 없다. 큐 실행 뒤 자동 조회가 실제로 불리는지, 불리면 왜 저장되지 않는지(계정 id가 없음 · 조회 실패 · 샌드박스 · 간격 제한 · 출력 꼴이 바뀜 등)를 가짜 `agy`(테스트용 실행 파일)로 재현해 찾고 고친다. 모델 호출 없이 지금 읽는 방식 그대로 쓴다. 실제 agy CLI로 확인할 수 있으면 임시 홈에서 한 번 해 보고, 못 하면 보고에 적는다.
- 웹에서 Codex · agy 계정의 줄이 저장값대로 나오게 한다(웹 결함이면 웹을 고친다).

## 하지 않을 것 (다른 단계의 몫)
- "N시간 전에 본 값" 글 · 초기화 지난 값의 표시 · 웹의 새로고침 단추 — 3단계.
- Claude 모델별 주간 — 1단계(이미 됨).
- README · 웹/터미널 일치 시험 — 4단계.
- 계정 고르기 · 막힘 처리 규칙.

## 먼저 읽을 것
1단계의 보고와 바뀐 코드, `src/engine/runners/agy.ts`(agyUsageProbe · refreshAgyLimits · 실행 뒤 조회를 부르는 곳), `src/engine/runners/codex.ts`(rollout 파일 읽기), `src/engine/engine.ts`에서 `rateLimits`를 `recordRateLimits`로 넘기는 곳, `src/core/usage.ts`, `src/server/server.ts`의 accounts 경로, `web/src/pages/Accounts.tsx`, `web/src/sidebarAccounts.ts`, `web/src/components/SidebarAccounts.tsx`, `test/agy-limits.test.ts`, `test/codex-limits.test.ts`.

## 테스트 (먼저 쓰고 실패를 본 뒤 구현)
- 요약 API: Codex 계정의 저장값(5시간 · 7일)이 항목으로 나오고 관측 시각이 있다. agy 계정의 묶음별 저장값이 항목으로 나온다.
- agy: 큐 실행(가짜 agy) 뒤 자동 조회가 계정에 저장된다 — 찾은 원인을 되살리는 시험이 먼저 실패해야 한다. 기다림은 상태가 될 때까지(고정 시간 기다림 금지).
- 웹을 고쳤으면 그 순수 로직의 시험(Codex · agy 줄).
- 웹을 고쳤으면 `npm run build:web`과 `astryx doctor`.

## 원래 요청 전문 (그대로 인용)

> # [결함] 웹의 AI 계정 사용량 — Fable 한도가 안 보이고, 값이 낡고, Codex · agy 한도가 안 보인다
>
> 사용자가 운영 서버의 웹 화면을 직접 보고 알린 문제다. 웹에서 계정마다 남은 사용량(5시간 창 · 주간 · 모델별 주간)을 믿고 볼 수 있어야 한다.
>
> ## 사용자가 한 말 (2026-12-07, 그대로)
> - "브라우저 확인해봤는데, 일단 claude-a는 fable의 사용량이 나오지 않고, 저장된 내용이 꽤 오래전 내용으로 보이고 업데이트도 안되고 있어.codex나 agy 모두 사용량 제한이 나오지 않아."
>
> 사용자가 말한 것은 위 증상 셋이다. 아래 원인 짐작 · 범위 · 기본값은 지시서를 쓴 쪽(주 세션, 에이전트)이 정한 것이며 사용자 결정이 아니다.
>
> ## 주 세션이 확인한 사실 (2026-12-07 10:40쯤, 운영 데이터를 읽기만 함 — 다시 확인할 것)
> - 터미널의 `iris account usage`는 "알려 준 한도"에 claude-a `7일 38%`, codex `5시간 6% · 7일 49%`, google(agy) `관측 전`을 보였다.
> - 한도 관측값 표(`account_cli_limits`)에는 claude-a · codex · claude-b의 `five_hour` · `seven_day` 두 줄씩만 있다. 모델별 주간 한도(Fable 등) 줄은 없고 google(agy) 줄도 없다. claude-a · codex의 관측 시각은 그 계정의 마지막 큐 실행이 끝난 때(본 때부터 약 3.8시간 전), claude-b는 약 14시간 전이었다. 즉 값은 그 계정으로 실행이 돌 때만 바뀐다.
> - 웹 사이드바 "AI 계정" 칸의 순수 모듈 `web/src/sidebarAccounts.ts`에는 `fable` 항목이 있으나 글이 "Claude의 모델별 주간 한도는 Iris가 아직 읽어 두지 않습니다"다(만들다 만 자리).
> - 주 세션은 운영 웹 화면을 직접 열지 않았다(접근 토큰이 필요해서). Codex 한도가 터미널에는 보이는데 웹에는 안 보인다는 것은 사용자의 말이고, 웹의 어느 칸(사이드바 "AI 계정" · "AI 계정" 화면)인지는 확인하지 못했다 — 두 곳 모두 본다.
>
> ## 지시서를 쓴 쪽(에이전트)이 정한 범위 — 사용자 결정이 아니다
> 먼저 조사한다: 한도 값이 어디서 읽혀(`src/core/usage.ts`, `src/engine/runners/` 의 claude · codex · agy, `account_cli_limits` · `account_limits`) 어느 API(`GET /api/accounts/summary` · `/api/accounts/usage`)로 나가 웹의 어디(`web/src/sidebarAccounts.ts`, `web/src/components/SidebarAccounts.tsx`, `web/src/pages/Accounts.tsx`)에 보이는지. 증상마다 실제 원인을 임시 데이터 홈에서 재현해 확인한 뒤 고친다.
>
> 1. **Claude 계정의 모델별 주간 한도(Fable 등).** Claude Code CLI가 실행 중에 알려 주는 한도 사건에 5시간 · 7일 말고 다른 종류(모델별 주간 등)가 오는지, 지금 실행기가 그것을 버리는지 실제 기록(`~/.iris/logs` 는 읽지 말 것 — 임시 홈에서 실제 `claude` 실행 한 번, 또는 저장소의 시험 자료)으로 확인한다. 오면 버리지 말고 저장해 웹 · `iris account usage`에 보인다. CLI가 알려 주지 않으면 **지어내지 않는다** — 화면에 "CLI가 알려 주지 않아 알 수 없음"으로 두고, 읽을 다른 길이 무엇인지와 그 길의 위험을 보고에 적는다(아래 "하지 않을 것" 참고).
> 2. **값이 낡는 것.** 값마다 "언제 본 값인지"(예: "3시간 전에 본 값")를 사이드바와 계정 화면에 항상 보인다. 초기화 시각(`resets_at`)이 지난 값은 지난 창의 값이므로 그렇게 표시하거나 빼고, 왜 비었는지 한 줄로 알린다(지금 화면이 낡은 값을 지금 값처럼 보이는지 확인한다). 모델을 부르지 않고 한도를 다시 읽는 길이 실행기에 이미 있으면(agy의 "한도 새로고침"처럼) 웹에서 계정마다 "새로고침"으로 쓸 수 있게 하고, 없는 실행기는 "그 계정으로 실행이 돌 때 바뀐다"고 적는다.
> 3. **Codex · agy 한도가 웹에 안 보이는 것.** Codex는 관측값이 저장돼 있는데 웹에 안 보인다면 웹 · 요약 API의 결함이다 — 원인을 찾아 고친다. agy는 관측값이 한 줄도 없다 — 큐 실행 뒤에 읽히는지, 손으로 "한도 새로고침"을 눌러야만 읽히는지 확인하고, 실행 뒤 자동으로 읽을 수 있으면 그렇게 한다(모델 호출 없이, 지금 읽는 방식 그대로).
> 4. **웹과 터미널이 같은 값을 보이게.** 사이드바 · 계정 화면 · `iris account usage`가 같은 저장값에서 같은 규칙으로 셈한다는 시험을 남긴다.
>
> ## 하지 않을 것 (보고에 그대로 적는다)
> - 한도를 읽으려고 모델을 부르는 것(사용량이 든다).
> - 로그인 폴더 · 키체인의 로그인 토큰을 Iris가 꺼내 문서에 없는 주소로 직접 요청하는 것. 그 길밖에 없다는 결론이면 **만들지 말고** 무엇을 어디로 보내게 되는지 적어 보고한다(사용자가 정할 일).
> - 값이 없을 때 어림값을 실제 한도처럼 보이는 것. 근거(basis) 표시는 지금대로 둔다.
> - 계정 고르기(대체 계정 · 막힘 처리) 규칙 바꾸기.
> - `docs/working-rules.md` · `docs/tasks/_common.md`는 건드리지 않는다.
>
> ## 테스트 (먼저 쓰고 실패를 본 뒤 구현)
> - 실행기별: CLI가 준 한도 사건(5시간 · 7일 · 그 밖의 종류)이 저장되고 요약 API · `iris account usage`에 나온다. 모르는 종류가 와도 떨어지지 않는다.
> - 요약 API: Codex · agy 계정의 저장값이 항목으로 나온다. 초기화 시각이 지난 값의 처리. 관측 시각이 응답에 있다.
> - 웹 순수 로직(`sidebarAccounts.ts` 등): "N시간 전에 본 값" 글, Fable 항목이 값이 있을 때 · 없을 때, Codex · agy 줄.
> - 시간에 기대는 시험을 쓰지 않는다 — 시계는 넣어 준다.
> - `npm run typecheck`, `npm test`, `npm run build:web`(웹을 고쳤으면 `astryx doctor`도) 통과.
>
> ## 지킬 것
> - 작업 폴더에서 먼저 `ln -sfn /Users/othels/github/iris/node_modules node_modules && ln -sfn /Users/othels/github/iris/web/node_modules web/node_modules`. 새 npm 패키지는 쓰지 않는다.
> - 운영 중인 `~/.iris`는 읽지도 쓰지도 않는다. 실제 확인은 임시 데이터 홈(`IRIS_HOME=<임시 폴더>`, 4747이 아닌 포트)에서.
> - 시험 · 문서에 실제 계정 식별자 · 이메일 · 토큰을 넣지 않는다(지어낸 값만). 한도 사건의 날것 기록을 저장소에 넣을 때는 식별자를 지운다.
> - DB 마이그레이션은 기존 것을 고치지 말고 맨 끝에 더한다.
> - README의 해당 설명(계정 사용량 · 사이드바 "AI 계정")을 사실에 맞게 고친다.
> - 마지막 보고는 용건부터 짧게. 첫머리에 증상 셋 각각의 **실제 원인**과 고친 것 · 못 고친 것(까닭), 정한 기본값을 적는다. 직접 써 본 범위와 못 써 본 범위(실제 Claude · Codex · agy 계정으로 확인했는지)를 적는다.

## 모든 단계 공통
- 앞 단계가 만든 코드를 먼저 읽고 그 위에 만든다. 이 지시서의 이름 · 구조가 실제 코드와 다르면 코드를 따르고 다르게 한 것을 보고에 적는다. 필요한 앞 단계의 결과가 없으면 지어내어 메우지 말고 멈추고 보고한다.
- 위 "하지 않을 것"과 "지킬 것"을 그대로 지킨다. 시계는 인자로 넣어 주고 시간에 기대는 시험을 쓰지 않는다.
- `src/engine/`을 고쳤으면 보고에 "실제 CLI로 확인 필요"를 적는다.
- 이 단계의 보고 첫머리에 이 단계가 맡은 증상의 **실제 원인**, 고친 것 · 못 고친 것(까닭), 정한 기본값, 실제 계정으로 써 봤는지를 적는다.
