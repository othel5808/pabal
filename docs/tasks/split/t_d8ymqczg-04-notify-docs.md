# [가르기 4/4] 알림은 사용자 몫만 바로, 에이전트 몫은 오래 서 있을 때만 — 문서 맞추기

원래 작업 t_d8ymqczg를 나눈 넷째(마지막) 단계다. 원래 요청 "할 일" 5 · 6번을 맡는다. 1단계의 판정 함수와 3단계의 API 필드를 쓴다.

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
1. **바로 알리기는 사용자 몫만.** 확인 요청이 생길 때 바로 알리는 곳에서 에이전트 몫은 건너뛴다. 알림 종류(`NOTICE_KINDS`)는 지금처럼 알린다.
   - macOS 알림(`src/core/osnotify.ts`, `inbox.added` 이벤트를 알림으로 바꾸는 곳).
   - Discord(`src/gateway/discord.ts`의 `deliverInbox` — 대기 요청을 버튼과 함께 보냄): 에이전트 몫은 보내지 않는다. 오래 서 있게 된 에이전트 몫을 그때 보낼지는 아래 2번의 알림으로 충분한지 보고 가장 작은 쪽으로 정해 보고에 적는다(새 통로를 열지 않는다).
   - 프로젝트 웹훅(`src/engine/notify.ts`, 엔진 쪽 호출): 에이전트 몫은 바로 보내지 않는다.
   - 3단계에서 `discord.ts`의 `!status`를 고쳤다. 그 위에서 고친다.
2. **오래 선 결정.** `inbox.stale`(`src/core/supervise.ts`의 `checkStaleInbox`, `src/engine/engine.ts`의 `staleTick`, `src/gateway/discord.ts`의 `inbox.stale` 처리, `src/core/osnotify.ts`)은 두 몫 모두 알린다 — 처리할 에이전트가 없으면 큐가 서 있는 것을 사용자가 알아야 한다. 알림 글에 누구 몫인지 적는다(예: "내가 정할 것 2 · 에이전트가 처리할 수 있는 것 1"처럼 한 줄).
   - **작업에 묶이지 않은 에이전트 몫도 알린다.** 지금 `checkStaleInbox`는 `i.task_id IS NOT NULL`인 요청만 본다. 그대로 두면, 사용자가 설정으로 작업에 묶이지 않은 종류(예: `account_auth` · `tool_approval` · `email_send`)를 에이전트 몫으로 바꿨을 때 1번에서 바로 알림이 빠지고 오래 서 있어도 알림이 오지 않는다 — 그 요청은 어디로도 알려지지 않는다. 그러니 오래 선 요청은 **작업에 묶였거나, 에이전트 몫이면** 알린다(작업 연결 여부와 관계없이). 몫은 1단계의 판정 함수(설정 덮어쓰기 포함)로 정하므로 SQL에서 `task_id` 조건을 빼고 읽은 뒤 코드에서 거른다. 작업에 묶이지 않은 사용자 몫은 이미 바로 알려지므로 지금처럼 오래 선 알림에 넣지 않는다(범위를 늘리지 않는다). 같은 요청은 한 시간에 한 번까지라는 규칙(`stale_notified_at`)은 그대로 적용한다.
   - 작업 · 프로젝트가 없는 항목이 알림 글을 깨뜨리지 않게 한다: Discord 줄과 macOS 글에서 `task_title ?? task_id`가 비면 빈 칸 · `null` 대신 요청 제목만 보인다. 프로젝트 웹훅(`staleTick`)은 프로젝트마다 보내므로 프로젝트 없는 항목은 웹훅에서 빠진다 — 대신 macOS 알림과 Discord 알림 채널(`notify_channel_id`)로 간다. 이것을 보고에 적는다.
3. **설정을 따라감.** 사용자가 설정으로 한 종류의 몫을 바꾸면 알림도 따라 바뀐다(판정 함수를 쓰면 저절로 — 시험으로 확인). 바로 알림에서 빠지는 요청은 반드시 오래 선 알림(2번)에는 잡혀야 한다 — 어느 쪽으로도 알려지지 않는 요청이 없게 한다.
4. **문서.** README의 알림 · 확인함 설명을 맞춘다(확인한 것만). 오래 선 결정의 대상이 바뀌었으므로 "작업에 묶인 결정"이라고 적은 설명(`src/cli/main.ts`의 `--stale-inbox-min` 도움말, `checkStaleInbox` 주석, README)을 "작업에 묶인 결정과 에이전트 몫"으로 맞춘다. `docs/tasks/_common.md`에서 확인함 처리 · 에이전트가 요청을 닫는 것에 관한 설명이 있으면 새 규칙(사용자 몫은 `--on-behalf` 없이 닫지 못함)에 맞춘다. 이 파일을 바꾸면 사용자 승인이 필요하다 — 바꾼 줄을 보고 맨 앞에 "승인 필요"로 적는다. 바꿀 곳이 없으면 바꾸지 않고 그렇게 적는다.

## 하지 않을 것 (다른 단계의 몫 · 범위 밖)
- 판정 · 설정 · 처리 규칙 · 목록 · 숫자(1 ~ 3단계).
- Discord 연결 · 묶음 알림(원래 요청의 후보 (가) · (라)), 휴대폰 알림.
- 요청 글(제목 · 본문 틀).
- `docs/working-rules.md`는 고치지 않는다.

## 먼저 읽을 것
- 1 ~ 3단계가 만든 코드와 보고.
- `src/core/osnotify.ts`, `src/gateway/discord.ts`(`deliverInbox`, `inbox.stale` 처리), `src/engine/notify.ts`, `src/engine/engine.ts`(오래 선 결정 알림), `src/core/supervise.ts`(오래 선 요청 찾기)
- 기존 시험: `test/discord.test.ts`, osnotify · notify · stale 관련 시험

## 테스트 (먼저 쓰고 실패를 본 뒤 구현)
- 사용자 몫 요청은 macOS 알림 · Discord 보내기 · 웹훅 대상이고, 에이전트 몫은 아님. 알림 종류는 그대로.
- 설정으로 한 종류를 바꾸면 알림 대상이 따라 바뀜.
- 오래 선 결정: 에이전트 몫만 서 있어도 알리고, 글에 누구 몫인지 적힘.
- 오래 선 결정 — 작업에 묶이지 않은 요청: 기본이 사용자 몫인 종류(예: `account_auth`, `task_id` 없음)를 설정으로 에이전트 몫으로 바꾸면 (가) 바로 알림(macOS · Discord 보내기)에서 빠지고 (나) `checkStaleInbox`에 시각을 넣어 부르면 `inbox.stale`에 그 요청이 들어간다. 설정을 되돌려 사용자 몫이면 오래 선 알림에는 들어가지 않고 바로 알림에 들어간다. Discord `inbox.stale` 글에 `null` · `undefined`가 찍히지 않는다.
- 시간에 기대지 않는다 — 오래 선 판정은 시각을 넣어 부르는 식으로(기존 시험 꼴을 따른다).

## 보고
`src/engine/`을 고쳤으면 보고에 "실제 CLI로 확인 필요"를 적는다. 원래 요청의 "끝난 상태의 기준" 전체(1 ~ 4단계 합친 결과)가 맞는지 이 단계에서 한 번 훑어 확인하고, 맞지 않는 것을 보고에 적는다.

## 앞 단계
1 ~ 3단계가 반영된 브랜치에서 시작한다. **앞 단계가 만든 코드를 먼저 읽고 그 위에 만든다.** 판정 함수나 API 필드가 없으면 지어내지 말고 멈추고 보고한다.
