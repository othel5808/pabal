# 작업 t_q911v5d5: [대화] 대화 상세 응답에 "이 대화의 계정"과 그 계정의 한도 싣기 — 이미 있는 기록만 읽어서

## 무슨 일 (2026-12-04)
대화 화면 어디에도 이 대화가 어느 AI 계정으로 돌고 그 계정이 얼마나 남았는지가 보이지 않는다. 계정 · 한도 정보는 이미 Iris 안에 있지만(계정 상태, Claude CLI가 알려 준 5시간 · 7일 창 사용률과 초기화 시각, 호출 기록) "AI 계정" 화면과 "시스템" 화면에 갈라져 있고, 대화 상세 응답(`GET /api/sessions/:id`)에는 없다.

이 작업은 대화 화면의 모델 · 계정 작업(c1 ~ c6) 가운데 넷째다. **서버만**: 대화 상세 응답에 "이 대화의 계정"과 그 계정의 상태 · 한도를 싣는다. 화면 머리줄에 그리는 것은 다음 작업(c5)이다.

## 사용자가 정한 것
에이전트가 사용자에게 올린 추천(원문 그대로):
> - 모델: 설정 줄에 모델 칸을 따로 두고 기본값은 프로필의 모델로 합니다. 첫 메시지 뒤에도 바꿀 수 있게 합니다.
> - 계정 · 한도: 대화 머리줄에 "계정 이름 · 5시간 창 몇 % · 초기화 시각" 한 줄을 둡니다. 남은 양을 모르는 계정은 "쓴 양만 앎"이라고 적습니다. AI 계정 화면에 시스템 화면의 한도 표를 옮겨 한곳에서 보게 합니다.
> (함께 올린다고 한 것) 머리줄 "null" 고치기 — 모델 칸이 빈 프로필로 만든 대화의 머리줄에 글자 그대로 "null"이 찍힌다.

사용자의 답(2026-12-04): "승인하고 추천 대로 작업 진행해줘"

이 작업이 맡는 것은 둘째 줄("계정 이름 · 5시간 창 몇 % · 초기화 시각", "남은 양을 모르는 계정")에 필요한 자료다. "이 대화의 계정"을 무엇으로 볼지, 응답의 모양은 사용자가 정하지 않았다 — 아래 "[에이전트] 판단"에 적었다.

## 확인한 사실 (`planner-next` `48332b3`의 코드)
- 대화 상세: `GET /api/sessions/:id`(`src/server/server.ts:252-257`)가 `sessionDetail`(`src/core/sessions.ts:264-276`) + `next_mode` · `handoffs` · `settings`를 돌려준다. 계정 관련 키는 없다. `sessionDetail`의 `profile`은 `id, name, runner, model`만(`:269`).
- 계정은 프로필에 묶인다: `profiles.account_id` + `fallback_account_ids`(`src/core/db.ts:93`). 턴마다 `pickAccount`(`src/core/routing.ts:22-59`)가 고른다 — 기본 계정이 막혔으면 프로필에 적힌 대체 계정으로만 옮긴다. 계정이 없는 프로필은 `account: null`(CLI의 기본 로그인, `:23`).
- 대화가 실제로 쓴 계정은 호출 기록에만 남는다: `model_calls(account_id, session_id, model, purpose, ok, created_at, …)`(`db.ts:468-486`). 대화 턴이 남긴다 — CLI 실행기 `recordModelCall(db, { account_id: account?.id ?? null, …, session_id: sessionId, … })`(`src/agent/cli-turn.ts:508`). `turns` 표에는 계정이 없다.
- 계정 상태(막힘): `account_states(account_id, model, status, reason, evidence, set_by, measured_at, release_at)`(`db.ts:76-86`). `status`는 `limited`(한도 대기) · `auth_blocked`(인증 막힘) · `probe`(시험 중). `pickAccount`는 `model IN ('*', 대화의 모델)` 가운데 가장 무거운 것(`auth_blocked` > `limited` > `probe`)을 본다(`routing.ts:14,32`).
- Claude CLI가 알려 준 창 사용률: `account_cli_limits(account_id, window, utilization, resets_at, status, observed_at)`(`db.ts:1063-1071`), 창은 `five_hour` · `seven_day`, `utilization`은 0 ~ 1. 큐 작업과 대화 턴 둘 다 적는다(대화는 `cli-turn.ts` `recordRateLimits(db, account?.id, r.rateLimits)` — 계정이 있을 때만). 읽는 함수 `accountCliLimits(db, accountId, nowMs = now())`(`src/core/usage.ts:218-224`)는 초기화 시각이 지난 관측을 빼고 `{ five_hour, seven_day }`(없으면 `null`)를 준다. 보여 주기용이고 한도 판단에는 쓰지 않는다(`usage.ts:200-201` 주석).
- 공급자 응답 머리글의 남은 한도(native, OpenAI 호환): `account_limits(account_id, model, data, measured_at)`(`db.ts:496-502`), `data`에 `requests_remaining` · `requests_limit` · `tokens_remaining` · `tokens_limit` · `tokens_reset`(웹 `web/src/pages/Accounts.tsx:143-149`가 이 이름으로 읽는다). `accountUsage`가 계정마다 가장 최근 행을 싣는다(`usage.ts:160,167`).
- 남은 양을 알려 주지 않는 계정: codex · agy CLI(시스템 화면 문구 "Codex · agy는 CLI가 알려 주지 않음", `web/src/pages/Others.tsx:356`), native의 Anthropic 공급자(`src/agent/providers/anthropic.ts:105`는 `retry-after`만 읽는다. 남은 한도 머리글을 읽는 것은 OpenAI 호환 공급자뿐 — `openai.ts:86-87`). 이런 계정은 쓴 양(호출 · 토큰 · 실행 수)만 안다.
- 계정 행에는 사람이 알아볼 수 있는 값이 있다: `accounts.identity`(웹 "실제 ID", `Accounts.tsx:174` — 메일 주소일 수 있다), `config_dir`(로그인 폴더 경로), `key_env`(키가 든 환경 변수 이름), `base_url`. 상태의 `reason` · `evidence`는 실행기 출력에서 온 글일 수 있다(`routing.ts` `markLimited` · `markAuthBlocked`).
- 시험 자리: `test/real-usage.test.ts`(창 사용률 · `createApp`), `test/run-usage.test.ts`, `test/chat-project-profile.test.ts:411-418`(서버를 띄워 `fetch`하는 방식).

## 고칠 것
1. `src/core/usage.ts`에 함수 하나(예: `sessionAccount(db, sessionId, nowMs = now())`). 새로 재지 않고 위 표들을 읽기만 한다.
   - **계정 고르기**: 이 대화의 `model_calls` 가운데 `account_id`가 있는 마지막 행(`id` 내림차순)의 계정 → `source: 'last_call'`, `last_call_at`. 그런 행이 없으면 프로필의 기본 계정(`profiles.account_id`) → `source: 'profile'`, `last_call_at: null`. 둘 다 없거나 계정이 지워졌으면 `null`.
   - **상태**: 그 계정의 `account_states` 가운데 `model IN ('*', 대화의 모델 ?? '*')`에서 가장 무거운 것 → `{ status, release_at }`. 없으면 `null`. **`reason` · `evidence`는 싣지 않는다.**
   - **한도** `limits`(아래 넷 중 하나):
     - `{ kind: 'observed', five_hour, seven_day }` — `accountCliLimits(db, id, nowMs)`에 초기화 전 관측이 하나라도 있으면(없는 창은 `null`). 창마다 `{ utilization, resets_at, status, observed_at }` 그대로.
     - `{ kind: 'not_observed' }` — claude 계정인데 초기화 전 관측이 없다(아직 응답이 없었거나 초기화가 지났다).
     - `{ kind: 'provider', requests_remaining, requests_limit, tokens_remaining, tokens_limit, measured_at }` — native 계정에 `account_limits` 행이 있으면 가장 최근 것(없는 값은 `null`).
     - `{ kind: 'unknown' }` — 그 밖(codex · agy, 머리글 없는 native). **"남은 양을 모른다"는 것을 값으로 드러낸다.**
   - 돌려줄 모양: `{ id, name, runner, source, last_call_at, state, limits }`. 이 밖의 계정 칸(`identity` · `config_dir` · `key_env` · `base_url` · `command` · `note` · 단가 · 예산)은 싣지 않는다.
2. `GET /api/sessions/:id` 응답에 `account: sessionAccount(db, id)`를 더한다. 기존 키는 그대로.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- **"이 대화의 계정" = 이 대화가 마지막으로 쓴 계정, 아직 없으면 프로필의 기본 계정.** 까닭: 대체 계정으로 옮겨 돈 대화에서 사람이 궁금한 것은 "지금 어느 계정을 쓰고 있나"이고, 실제로 쓴 기록(`model_calls`)이 가장 정확하다. 한도에 걸려 기다리는 대화도 막힌 호출이 그 계정으로 남으므로 막힌 계정과 그 상태가 보인다. 알려진 어긋남: 대체 계정으로 옮긴 뒤 기본 계정이 풀리면 다음 턴은 기본 계정으로 가지만, 그 턴이 돌기 전까지는 대체 계정이 보인다 — 받아들인다(다음 턴을 미리 고르는 `pickAccount`를 화면용으로 부르지 않는다).
- **상태의 사유 글을 싣지 않는다.** 이유 글은 실행기 출력에서 온 것이라 무엇이 들었는지 보장할 수 없다. 이미 AI 계정 화면과 대화의 "계정 대기" 배너(`web/src/pages/Chat.tsx:450`, `status_reason`)가 보인다. 머리줄에는 상태 이름과 해제 시각이면 된다.
- **native의 공급자 머리글 한도도 싣는다**(`kind: 'provider'`). 이미 저장된 값이라 새로 재는 것이 아니고, 남은 양을 아는 계정을 "모름"으로 보이지 않게 한다.
- **쓴 양 숫자는 싣지 않는다.** 머리줄의 "쓴 양만 앎"은 그 계정이 남은 양을 알려 주지 않는다는 뜻이고, 쓴 양은 AI 계정 화면(사용량 표)에서 본다(c5가 그리로 잇는다). 응답을 작게 둔다.
- 응답 이름(`account`, `source`, `limits.kind` 값)은 위로 정한다. 작업자가 코드를 보고 더 맞는 이름이 있으면 바꾸고 보고에 적는다(뒤 작업 c5가 보고를 보고 쓴다).

## 하지 않을 것
- 새로 재지 않는다: 실행기를 부르거나 공급자에 묻는 코드, 로그인 확인을 부르지 않는다. 표 · 칸 · 마이그레이션을 더하지 않는다.
- 한도 판단 · 계정 고르기(`pickAccount` · `markLimited` 등)를 바꾸지 않는다. 이 값으로 작업 · 대화를 멈추거나 계정을 바꾸는 장치를 만들지 않는다.
- `accountUsage` · `runUsageByAccount` · `GET /api/accounts/*`의 응답을 바꾸지 않는다.
- 웹 화면을 바꾸지 않는다(c5 · c6). `iris chat` · `iris session show`에 계정 줄을 더하지 않는다(보고에 다음 일로만).
- 토큰 · 메일 주소(`identity`) · 로그인 폴더 경로(`config_dir`) · 키 환경 변수 이름(`key_env`) · 공급자 주소를 응답 · 로그 · 이벤트에 싣지 않는다. 계정은 Iris 안의 이름(`accounts.name`)으로만.
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 쓰지 않는다. AI 공급자의 키 · 토큰을 Iris가 저장하거나 다른 도구(Claude Code · Codex · agy)의 자격 증명 파일을 읽어 가져오는 코드를 쓰지 않는다.
- 새 npm 패키지를 더하지 않는다. 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다. 범위 밖 파일을 다듬지 않는다.

## 테스트 (먼저 실패를 본다)
새 시험 파일(예: `test/session-account.test.ts`)에. 시간은 고정한 `nowMs`를 넘겨 시험한다(W-05 — 시간에 기대지 않는다). 계정 · 프로필 · 대화는 `test/helpers.ts`의 `world`와 `addAccount` · `addProfile` · `createSession`으로, 호출 기록은 `recordModelCall`, 창 관측은 `recordRateLimits`, 상태는 `setAccountState`(`src/core/config.ts`)로 만든다. 계정 이름 · 값은 지어낸 것만 쓴다.
- **프로필 계정 · 관측 없음(먼저 실패)**: claude 계정을 쓰는 프로필의 새 대화 → `{ name, runner: 'claude', source: 'profile', last_call_at: null, state: null, limits: { kind: 'not_observed' } }`. (함수가 없어 먼저 떨어진다.)
- **관측 있음**: `recordRateLimits`로 `five_hour`(초기화 = `nowMs + 2h`) · `seven_day`(초기화 = `nowMs + 3d`)를 남기면 `kind: 'observed'`와 두 창의 값. 초기화가 `nowMs`보다 앞인 관측만 있으면 `not_observed`.
- **마지막으로 쓴 계정**: 기본 계정 A · 대체 계정 B인 프로필의 대화에 B로 `recordModelCall`(session_id 맞춤) → `source: 'last_call'`, 계정 B, `last_call_at`.
- **상태**: A에 `limited`(`model: '*'`, `release_at`) → `state: { status: 'limited', release_at }`, 응답 JSON에 그 상태의 `reason` 글이 없다. 다른 모델 이름의 상태만 있으면 `state: null`.
- **codex** → `limits: { kind: 'unknown' }`. **native + `account_limits` 행** → `kind: 'provider'`와 남은 값. **계정 없는 프로필**(`addProfile(…, { runner: 'claude' })`, 계정 없음) → `null`.
- **API**: 서버를 띄워(`test/chat-project-profile.test.ts:411-418` 방식) `GET /api/sessions/:id`의 `account`가 위와 같다. 계정에 `identity: 'someone@example.test'` · `config_dir: '/tmp/example/claude-a'`를 넣고, 응답 JSON 글 전체에 그 두 값이 없음을 단언한다.
- 기존 시험이 그대로 통과한다(`real-usage`, `run-usage`, `chat-project-profile`, `cli-chat`).
- 고친 곳의 시험 파일만 직접 돌린다. `npm run typecheck`. 끝내기 전에 전체 `npm test` 한 번.

## 끝난 상태 (작업자가 스스로 확인)
- 새 시험이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `npm test`가 통과한다.
- `git diff --stat`에 `src/core/usage.ts`, `src/server/server.ts`, 시험 파일, 이 지시서 사본만 있다(`db.ts` · `web/` 없음).
- 임시 `IRIS_HOME`(예: `sqlite3 /private/tmp/claude-501/-Users-othels-github/725ea7a7-bde4-4d7b-8d7c-2c1ad374b541/scratchpad/verify-home/iris.db ".backup <임시>/iris.db"` — claude 계정 `claude-a`의 창 관측 행이 있다. 초기화 시각이 지났으면 `not_observed`가 맞다)에서 `serve --no-engine --port <4747이 아닌 포트>`로 띄워 `GET /api/sessions/s_qr7sqbj5`의 `account`를 한 번 보고 보고에 붙인다(웹 화면 쿠키 · 접근 토큰이 필요하면 그 홈의 `access-token`으로). 끝나면 서버를 끈다.

## 보고에 적을 것
- 함수 이름 · 자리, 응답의 실제 모양(키 이름과 `limits.kind` 값들) — 뒤 작업 c5가 이것을 쓴다.
- 위 임시 홈에서 본 `account` 응답(값에 메일 주소 · 경로가 없음을 확인한 것 포함).
- 먼저 떨어진 시험 이름, 돌린 명령과 결과 수.
- 다음 일 후보(만들지 않음): `iris chat` 머리줄 · `iris session show`에 같은 계정 줄.
