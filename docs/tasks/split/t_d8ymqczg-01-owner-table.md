# [가르기 1/4] 확인함 요청의 몫(사용자 / 에이전트) 표를 한곳에 두고, 사용자만 바꾸는 설정으로 덮어쓰기

원래 작업 t_d8ymqczg(확인함을 사용자 몫과 에이전트 몫으로 가르기)를 나눈 첫째 단계다. 원래 요청 "할 일" 1 · 2번을 맡는다. 뒤 단계(처리 규칙 · 보이는 곳 · 알림)가 모두 이 단계가 만든 판정 함수 하나를 가져다 쓴다.

## 원래 요청 전문 (작업 t_d8ymqczg, 그대로)

> # [개선] 확인함을 "내가 정할 것"과 "에이전트가 처리할 수 있는 것"으로 가르기
>
> 확인함(결정 모으기)의 요청을 사용자가 정해야 하는 것과 에이전트가 처리해도 되는 것으로 갈라, 사용자에게는 사용자 몫만 먼저 보이게 한다. 사용자 몫은 에이전트가 사용자 말 없이 닫지 못하게 한다. 먼저 조사하고, 일이 크면 한 가지씩 나눈다(이 프로젝트의 나누기 규칙대로).
>
> ## 사용자가 한 말 (2026-12-05, 그대로)
> - "결정 모으기가 뭐가 문제인지 확인해보고, 개선방법 찾아보자"
> - 에이전트가 낸 후보 (가) 휴대폰 알림 연결 (나) 사용자 몫과 에이전트 몫 가르기 (다) 요청 글 다듬기 (라) 묶음 알림 가운데: "가르기 먼저하자"
>
> ## 무슨 일 (에이전트가 운영 기록에서 확인 — 2026-12-02 ~ 12-05, 처리된 요청 64건)
> - 사용자가 정한 것은 9건(화면에서 누른 것 2건, 채팅에서 답한 것을 에이전트가 옮긴 것 7건)이고 나머지 55건은 에이전트가 혼자 처리했다(반영 승인 14, 검토 상한 16, 보호 경로 승인 10, 기준 브랜치 실패 7, 교훈 3 등).
> - 사용자가 정할 것과 에이전트가 처리할 것이 한 목록 · 한 숫자 · 한 알림에 섞여 있어, 사용자는 확인함을 열어도 어느 것이 자기 몫인지 알 수 없다.
>
> ## 지금 상태 (planner-next에서 읽음 — 이름으로 다시 찾아 확인할 것)
> - 요청을 만드는 곳: `addInbox` · `askUser`(`src/core/tasks.ts`)를 부르는 곳들. 종류(kind)는 글자 그대로 흩어져 있다 — 큐: `plan_decision` `merge_approval` `merge_blocked` `protected_paths` `review_limit` `review_unparsable` `attempts_exhausted` `baseline_broken` `config_error` `brief_missing` `after_cancelled` `chain_empty` `flaky_test` `lesson_guard` `lesson_revert` / 계정: `account_auth` `worker_env_login` `mail_login` `calendar_login` / 대화: `user_question` `tool_approval` `skill_proposal` `task_proposal` `schedule_proposal` / 밖으로 나가는 것: `email_send` `email_unknown` `mail_send` `mail_letter` `mail_tampered` `calendar_write` / 알림: `morning_brief` `calendar_conflict`(`NOTICE_KINDS`). 빠진 종류가 있으면 조사해 채운다.
> - `review_limit`은 두 가지다: 검토 상한을 넘긴 것과, 검토자가 "정할 일"로 세운 것(`REVIEW_DECISION_TITLE`, `isReviewDecisionAsk`).
> - 처리자 구분은 이미 있다: `inboxResolver`(`src/core/decisions.ts`)가 사용자(`user:web` · `user:cli` · `user:discord:*`) / 에이전트(`ext-agent:cli`) / 사용자 말 옮김(`relayed_words`, CLI `--on-behalf`) / 그 밖(감독 `supervisor:*` · 엔진 · Iris 안의 `agent:*`)으로 가른다. CLI는 에이전트 CLI 안에서 부르면 `--as` 없이도 에이전트로 남긴다(신원 확인이 아니라 이름표다 — 이 일에서 바꾸지 않는다).
> - 요청을 닫는 다른 길: `retryTask` · `cancelTask`가 그 작업의 대기 요청을 함께 닫는다. 감독 의견 자동 적용(`src/core/supervise.ts`)도 `resolveInbox`를 부른다.
> - 알리는 곳: 오래 선 결정(`inbox.stale`), macOS 알림(`src/core/osnotify.ts`), Discord(`src/gateway/discord.ts`의 `deliverInbox` — 대기 요청을 모두 버튼과 함께 보냄), 프로젝트 웹훅(`src/engine/notify.ts`), 화면의 확인함 숫자.
>
> ## 에이전트가 낸 분류 제안 — 사용자 결정이 아니다
> 사용자에게 이 표를 보여 주고 고칠 것을 물었다. 답이 오면 표만 바꾸면 되게 만든다.
>
> **내가 정할 것(사용자 몫)** — 에이전트는 사용자 말을 옮길 때(`--on-behalf`)만 처리할 수 있다.
> - `plan_decision`(예정 작업의 "결정 필요")
> - `review_limit` 가운데 검토자가 "정할 일"로 세운 것
> - `protected_paths`(보호 경로 · 기준 문서를 바꾸는 것의 승인)
> - 밖으로 나가는 것: `email_send` `email_unknown` `mail_send` `mail_letter` `mail_tampered` `calendar_write`
> - 권한 · 제안: `tool_approval` `skill_proposal` `task_proposal` `schedule_proposal`
> - `user_question`(대화 에이전트가 사용자에게 물은 것)
> - 사용자가 직접 해야 끝나는 것: `account_auth` `worker_env_login` `mail_login` `calendar_login`
>
> **에이전트가 처리할 수 있는 것** — 에이전트 · 감독이 혼자 처리해도 된다. 사용자도 언제든 처리할 수 있다.
> - `review_limit`(검토 상한을 넘긴 것) `review_unparsable` `attempts_exhausted` `baseline_broken` `config_error` `brief_missing` `after_cancelled` `chain_empty` `flaky_test` `merge_blocked` `lesson_guard` `lesson_revert`
> - `merge_approval`(통합 브랜치로의 반영 승인) — 지금까지 에이전트가 처리해 온 것이라 이쪽에 두었다. 에이전트가 가장 자신 없는 칸이다.
>
> **알림**(`NOTICE_KINDS`)은 지금처럼 따로 둔다.
>
> ## 할 일
> 1. **분류를 한곳에.** 종류 → 몫(사용자 / 에이전트)과 "왜 사용자 몫인지" 한 줄을 코드의 표 하나에 둔다. 표에 없는 종류는 사용자 몫으로 본다(모르는 것을 에이전트가 닫지 않게). 종류 하나가 둘로 갈리는 것(`review_limit`)도 그 표가 답한다. 새 종류를 표 없이 더하면 시험이 떨어지게 한다.
> 2. **사용자가 표를 바꿀 수 있게.** 어느 종류를 에이전트에게 맡길지는 사용자가 정한다(사용자 요청의 (나)). 기존 `iris settings` 방식에 맞춘 가장 작은 설정 하나로 종류별 몫을 덮어쓸 수 있게 하고, 이 설정은 사용자만 바꾼다(에이전트 이름표로는 거절).
> 3. **사용자 몫은 에이전트가 혼자 닫지 못한다.** 처리자가 사용자가 아니고 사용자 말 옮김도 없으면(`ext-agent:cli`, 감독, Iris 안의 에이전트) 사용자 몫 요청의 `resolveInbox`를 거절하고, 어떻게 하면 되는지(사용자에게 묻고 `--on-behalf "<사용자 말>"`) 알려 준다. `retryTask` · `cancelTask` · `task done` · 감독 의견 자동 적용처럼 요청을 함께 닫는 길을 조사해, 사용자 몫 요청이 걸려 있을 때 에이전트가 그 길로 닫을 수 없게 한다(이미 "정할 일"에 있는 방식에 맞춘다). 시스템이 스스로 닫는 것(작업이 끝나 요청이 뜻을 잃은 경우 등)은 그대로다.
> 4. **보이는 곳.** 웹 확인함과 `iris inbox`가 "내가 정할 것"을 위에, "에이전트가 처리할 수 있는 것"을 그 아래 따로 보인다. 화면의 확인함 숫자(배지)와 `iris status` · `!status`의 숫자는 사용자 몫만 센다(에이전트 몫은 따로 적는다). 요청마다 누구 몫인지와 그 까닭 한 줄이 보인다. API의 요청 목록에 몫 필드를 더한다.
> 5. **알림.** 사용자 몫은 지금처럼 바로 알린다(macOS · Discord 버튼 · 웹훅). 에이전트 몫은 바로 알리지 않고, 오래 서 있을 때(`inbox.stale`)만 알린다 — 처리할 에이전트가 없으면 큐가 서 있는 것을 사용자가 알아야 한다. 오래 선 결정 알림 글에는 누구 몫인지 적는다.
> 6. README · `docs/tasks/_common.md`의 해당 설명을 맞춘다.
>
> ## 지킬 것
> - 사용자는 어느 요청이든 지금처럼 처리할 수 있다(웹 · CLI `--as user` · Discord 버튼).
> - 사용자 말 옮김(`--on-behalf`) 기록 방식, 처리자 이름표 방식은 바꾸지 않는다.
> - 지난 요청의 기록(처리자 · 결과)은 고치지 않는다. 대기 중인 요청은 새 분류를 따른다.
> - 이 일보다 앞서 도는 "보고 형식" 묶음(확인함 요청 글 다듬기)이 같은 파일을 고친다. 그 반영 뒤의 코드에서 시작한다.
> - 분류 표의 기본값을 바꾸는 것은 사용자 결정이다. 위 제안과 다르게 두어야 할 까닭을 찾으면 바꾸지 말고 보고에 적는다.
>
> ## 하지 않을 것
> - Discord 연결 · 묶음 알림(후보 (가) · (라))은 이 일이 아니다.
> - 요청 글(제목 · 본문 틀)은 고치지 않는다 — 앞 묶음의 일이다.
> - 에이전트 신원을 확인하는 장치(토큰 등)를 새로 만들지 않는다.
>
> ## 끝난 상태의 기준
> - 에이전트 이름표로 사용자 몫 요청을 `--on-behalf` 없이 처리하면 거절되고, `--on-behalf`를 주면 된다. 에이전트 몫은 그대로 된다(시험으로 확인, 종류마다).
> - 웹 확인함 · `iris inbox`에서 두 묶음이 갈려 보이고 숫자는 사용자 몫만 센다(시험 + 웹은 화면으로 확인할 것을 보고에 적는다).
> - 사용자가 설정으로 한 종류의 몫을 바꾸면 처리 규칙 · 화면 · 알림이 따라 바뀐다(시험).
> - `npm run typecheck`, `npm test`, `npm run build:web` 통과.
> - 이 일은 `src/engine/` 쪽 호출을 건드릴 수 있다. 건드렸으면 보고에 "실제 CLI로 확인 필요"를 적는다.
> - 마지막 보고는 용건부터 짧게 쓴다.
>
> ## 이 지시서도 저장한다
> 이 지시서를 `docs/tasks/i-inbox-split.md`로 저장해 같은 커밋에 넣는다(나눌 때는 나눈 지시서와 함께).

## 사용자가 정한 것 (그대로 옮김)
- "가르기 먼저하자" — 네 후보 가운데 (나) 사용자 몫과 에이전트 몫 가르기를 먼저 한다.
- 원래 요청의 분류 표는 **에이전트가 낸 제안이지 사용자 결정이 아니다**. 그 표대로 기본값을 두되, 다르게 두어야 할 까닭을 찾으면 바꾸지 말고 보고에 적는다.
- 원래 요청의 "이 지시서도 저장한다" 절은 나누면서 지시서마다 전문을 옮겨 적는 것으로 대신했다. 이 단계에서 `docs/tasks/i-inbox-split.md`를 따로 만들지 않는다.

## 이 단계가 맡는 범위
1. **분류 표 하나.** 새 모듈(예: `src/core/inbox-owner.ts`)에 종류(kind) → 몫(`'user' | 'agent'`)과 "왜 그 몫인지" 한 줄을 둔 표를 만든다. 기본값은 원래 요청의 제안 표 그대로다. 알림 종류(`NOTICE_KINDS`, `src/core/osnotify.ts`)는 표에서 따로(몫 `'notice'` 또는 판정 밖) 둔다 — 지금처럼 따로 보이는 것을 바꾸지 않는다.
2. **판정 함수 하나.** 요청 행(kind · title)과 설정을 받아 `{ owner, reason }`을 돌려준다. `review_limit`은 `isReviewDecisionAsk`(`src/core/tasks.ts`)로 "정할 일"이면 사용자 몫, 아니면 표대로. 표에 없는 종류는 사용자 몫(까닭: "분류되지 않은 종류라 사용자에게 남김" 같은 한 줄).
3. **빠진 종류 채우기.** `addInbox` · `askUser`를 부르는 곳을 모두 찾아(종류가 변수로 넘어가는 곳 포함 — 예: 엔진의 `askUser` 호출, `src/connect/*`, `src/gateway/*`, `src/agent/*`) 원래 요청 목록에 없는 종류가 있으면 표에 넣는다. 어느 몫인지 분명하지 않으면 사용자 몫에 두고 보고에 적는다.
4. **시험이 새 종류를 잡게.** 소스에서 확인함 종류를 모아(글자 그대로 쓴 `kind: '...'` 를 `addInbox`/`askUser` 호출 근처에서 찾는 식, 또는 종류 상수를 한곳에 모으는 식 — 더 작은 쪽으로) 표에 없는 것이 있으면 떨어지는 시험을 둔다. 이 시험이 지금 코드에서 실제로 모든 종류를 잡는지(하나를 빼 보면 떨어지는지) 확인한다.
5. **덮어쓰기 설정 하나.** `src/core/settings.ts`의 `Settings`에 종류별 몫을 덮어쓰는 키 하나(예: `inbox_owner: Record<string, 'user' | 'agent'>`, 기본 `{}`)를 더한다. `updateSettings`에서 값을 검사한다(표에 있는 종류만, 값은 user | agent). "정할 일"(검토자가 세운 `review_limit`)을 따로 덮어쓸 수 있게 할지는 가장 작은 방법으로 정하고 보고에 적는다(예: 가상 종류 이름 하나).
6. **사용자만 바꾼다.** 이 키가 패치에 있고 처리자가 사용자(`user:*` — 기존 `byUser` 판정)가 아니면 `updateSettings`가 거절한다. 다른 설정 키의 동작은 바꾸지 않는다. `iris settings`(CLI, `src/cli/main.ts`)에서 이 키를 바꿀 수 있게 하고, 에이전트 CLI 안에서 `--as` 없이 부르면 에이전트 이름표가 붙어 거절되는지 확인한다(이름표 방식은 바꾸지 않는다). 웹 `PATCH /api/settings`는 지금 처리자(`ACTOR`)를 그대로 쓴다.
7. README의 설정 표에 새 키를 한 줄 더한다.

## 하지 않을 것 (다른 단계의 몫)
- `resolveInbox` · `retryTask` · `cancelTask` · 감독 자동 적용의 거절 규칙 — 2단계.
- API 필드 · `iris inbox` · `iris status` · 웹 확인함 · 배지 숫자 — 3단계.
- 알림(macOS · Discord · 웹훅 · `inbox.stale`) · `docs/tasks/_common.md` — 4단계.
- 요청 글(제목 · 본문 틀)은 고치지 않는다. 에이전트 신원 확인 장치를 만들지 않는다.
- 웹 설정 화면에 이 키의 편집기를 새로 만들지 않는다(필요하면 보고에 제안).

## 먼저 읽을 것
- `src/core/tasks.ts`: `addInbox`, `askUser`, `isReviewDecisionAsk`, `REVIEW_DECISION_TITLE`, `inflateInbox`
- `src/core/decisions.ts`: `inboxResolver`, `byUser`(또는 같은 일을 하는 함수)
- `src/core/settings.ts`: `Settings`, `DEFAULTS`, `updateSettings`
- `src/cli/main.ts`: `settings` 명령, `noteActor`
- `src/core/osnotify.ts`: `NOTICE_KINDS`

## 테스트 (먼저 쓰고 실패를 본 뒤 구현)
- 판정 함수: 제안 표의 종류마다 기대 몫, `review_limit` 두 갈래, 표에 없는 종류 → 사용자 몫.
- 소스의 모든 확인함 종류가 표에 있음(새 종류를 표 없이 더하면 떨어짐).
- 설정: 덮어쓴 종류의 몫이 바뀜, 잘못된 종류 · 값은 거절, `ext-agent:cli` · `supervisor:x` · `agent:x` 처리자로 바꾸면 거절, `user:web` · `user:cli`면 됨.

## 앞 단계
이 단계가 첫째다. 앞 묶음("보고 형식", 확인함 요청 글 다듬기)이 반영된 코드에서 시작한다 — 그 코드를 먼저 읽고 그 위에 만든다.

## 뒤 단계가 알아야 할 것 (보고에 적는다)
판정 함수 · 모듈 · 설정 키의 실제 이름, 알림 종류를 어떻게 다뤘는지, 덮어쓰기에서 "정할 일"을 어떻게 가리키는지.
