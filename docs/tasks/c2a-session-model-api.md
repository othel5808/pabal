# [대화] 대화마다 모델 고르기 (1/2) — 서버 · API: 만들 때와 첫 메시지 뒤에 대화의 모델 바꾸기

## 무슨 일 (2026-12-04)
지금 대화의 모델은 프로필에 묶여 있다. 대화를 만들 때 프로필의 모델이 복사되고, 첫 메시지 뒤에는 프로필을 바꿀 수 없으니 모델도 바꿀 수 없다. API에도 모델만 바꾸는 길이 없다.

이 작업은 대화 화면의 모델 · 계정 작업(c1 ~ c6) 가운데 둘째의 앞 절반(c2a)이다. **코어와 웹 API만**: `POST /api/sessions` · `PATCH /api/sessions/:id`가 `model`을 받고, 바뀌면 설정 기록 한 줄을 남기고, 설정 상태에 출처 · 막힘을 싣는다. 입력칸 `/model` 명령(해석기 · `iris chat` · 웹 순수 모듈)은 다음 작업 c2b, 웹 설정 줄의 "모델" 칸은 c3이다.

**경계**: 이 작업은 `/model` 해석기(`src/core/chat-commands.ts`)의 모양을 건드리지 않는다. 그래서 그 해석 결과를 쓰는 `src/cli/chat.ts` · `web/src/chatSettings.ts` · `web/src/chatDraft.ts`는 바꾸지 않아도 타입 검사와 시험이 그대로 선다. 서버 응답에 키를 더하는 것은 웹 모듈의 타입에 닿지 않는다(웹은 서버 타입을 가져오지 않는다 — `chatSettings.ts:5`가 가져오는 것은 `chat-commands.ts`뿐).

## 사용자가 정한 것
에이전트가 사용자에게 올린 추천(원문 그대로):
> - 모델: 설정 줄에 모델 칸을 따로 두고 기본값은 프로필의 모델로 합니다. 첫 메시지 뒤에도 바꿀 수 있게 합니다.
> - 계정 · 한도: 대화 머리줄에 "계정 이름 · 5시간 창 몇 % · 초기화 시각" 한 줄을 둡니다. 남은 양을 모르는 계정은 "쓴 양만 앎"이라고 적습니다. AI 계정 화면에 시스템 화면의 한도 표를 옮겨 한곳에서 보게 합니다.
> (함께 올린다고 한 것) 머리줄 "null" 고치기 — 모델 칸이 빈 프로필로 만든 대화의 머리줄에 글자 그대로 "null"이 찍힌다.

사용자의 답(2026-12-04): "승인하고 추천 대로 작업 진행해줘"

이 작업이 맡는 것은 첫 줄의 "기본값은 프로필의 모델", "첫 메시지 뒤에도 바꿀 수 있게"의 서버 쪽이다. 그 밖의 세부(받는 값의 규칙, 도는 중에 바꾸면 어떻게 하는지 등)는 사용자가 정하지 않았다 — 아래 "[에이전트] 판단"에 따로 적었다.

## 확인한 사실 (`planner-next` `48332b3`의 코드)
### 대화의 모델이 정해지는 길
- 칸은 이미 있다: `sessions.model TEXT`(`src/core/db.ts:298`). **마이그레이션이 필요 없다.**
- 만들 때: `createSession`이 `input.model`을 받고(`src/core/sessions.ts:34`) `input.model ?? profile.model`을 넣는다(`sessions.ts:50`). 즉 대화의 모델은 만들 때 프로필의 모델을 **복사**한 값이다(뒤에 프로필의 모델을 고쳐도 이미 만든 대화는 따라가지 않는다 — 지금 동작).
- 프로필을 바꿀 때(첫 메시지 전에만): `model: profile!.model ?? null`로 덮는다(`src/core/session-settings.ts:152`).
- 웹 API: `POST /api/sessions`는 `profile` · `project` · `permission_mode` · `title`만 넘기고 `model`은 넘기지 않는다(`src/server/server.ts:231-238`). `PATCH /api/sessions/:id`도 `project` · `profile` · `permission_mode` · `title`만(`server.ts:285-296`). 둘 다 웹 출처(Origin) 머리글이 있어야 받는다(`server.ts:524-526` `originRequired`).
- 설정 바꾸기: `changeSessionSettings`(`session-settings.ts:118-176`) — 먼저 모두 검사하고 하나라도 막히면 아무것도 바꾸지 않는다. 막는 이유는 `blockedReason`(`:79-90`: `not_chat` · `busy`(`turnActive`) · `started` · `open_handoff` · `procs_running` · `discord_bound`).
- 설정 상태: `settingsState`(`session-settings.ts:182-202`)가 `model: s.model ?? profile?.model ?? null`(`:193`)과 `blocked: {project, profile, permission_mode: null}`(`:199`)을 준다. `GET /api/sessions/:id`가 이것을 `settings`로 싣는다(`server.ts:252-257`), PATCH 응답도(`:295`).
- 설정 기록 한 줄: `writeSettingRecord`(`src/core/turn-boundary.ts:45-56`, `kind: 'setting'` 메시지 + `session.settings` 이벤트), 기록 글의 낱말표 `FIELD_KO`(`turn-boundary.ts:32`, `permission_mode` · `project` · `profile`). 웹 화면의 같은 낱말표는 `web/src/settingLine.ts:4` `FIELD`(c2b가 고친다).
- 설정을 바꾸는 쪽은 사용자 조작뿐이고 에이전트 도구에는 없다(`session-settings.ts:1` 머리 주석).

### 턴이 실행기에 모델을 넘기는 길 — 실행기 넷 모두 있다
- claude CLI: `claudeArgs`가 `if (session.model) args.push('--model', session.model)`(`src/agent/cli-turn.ts:109`). `--resume`(`:108`)과 함께 넘긴다.
- codex CLI: `codexArgs`의 공통 인자에 `...(session.model ? ['-m', session.model] : [])`(`cli-turn.ts:137`). 첫 턴과 이어 가는 턴(`exec resume <id> …`) 모두 이 공통 인자를 쓴다(`:140`).
- agy: `runAcp({ …, model: session.model ?? null })`(`cli-turn.ts:366`) → `src/agent/acp.ts:224-230`이 대화를 열거나 이어 연 뒤 매 턴 `session/set_model`을 보낸다.
- native: `const model = session.model ?? profile.model`(`src/agent/loop.ts:190`) — 턴이 시작할 때 한 번 읽는다.
- CLI 실행기는 라운드마다 세션을 다시 읽어 넘긴다: `runCli(db, getSession(db, sessionId), …)`(`cli-turn.ts:492`).
- 기존 시험이 이미 확인한다: codex `-m`(`test/cli-chat.test.ts:220`), agy `--model`(`test/handoff-agy-mail.test.ts:686`).
- 이 컴퓨터의 CLI 도움말(2026-12-04에 에이전트가 봄): `codex exec resume --help`에 `-m, --model <MODEL>`, `claude --help`에 `--model <model>`과 `-r, --resume`이 있다. **이어 가는 대화에서 모델을 바꿨을 때 각 CLI가 실제로 새 모델로 답하는지는 확인하지 않았다**(실제 계정이 필요하다).
- 계정 고르기는 대화의 모델을 쓴다: `pickAccount(db, profile, session.model ?? profile.model, …)`(`cli-turn.ts:483`), `account_states`를 `model IN ('*', 그 모델)`로 본다(`src/core/routing.ts:32`).

### 시험 자리
- 코어 · API: `test/chat-project-profile.test.ts`(서버를 띄워 `fetch`, `:411-418`, Origin 검사 `:457-`).
- 실행기 인자: `test/cli-chat.test.ts`(대역 CLI — `h.plan` · `h.read('codex', 'args', n)`). native: `setFakeScript(...).seen`(`src/agent/providers/index.ts:12-16`, 요청의 `model`이 남는다).

## 고칠 것
1. **코어** `src/core/session-settings.ts`
   - `SettingsPatch`에 `model?: string | null`. `changeSessionSettings`가 받는다: `undefined` = 바꾸지 않음, `null` · `''` = 프로필 기본(그때 프로필의 `model`을 넣는다 — `null`일 수 있다), 글 = 그 모델.
   - 모델 이름 검사 함수 하나(내보낸다 — c2b의 `iris chat` 초안이 같은 함수를 쓴다). 규칙은 아래 [에이전트] 판단. 어긋나면 `IrisError('bad_value', …)`(400).
   - 막는 경우(지금처럼 먼저 모두 검사): 사용자 대화가 아니면 `not_chat`, 요청이 도는 중이면(`turnActive`) `busy` — 둘 다 409, 메시지는 프로젝트 · 프로필과 같은 말. **첫 메시지 뒤(`started`)에는 막지 않는다.** 실행기 세션(`state.cli_session`)은 지우지 않는다 — 같은 대화를 이어 간다.
   - 프로필과 모델을 한 번에 받으면 프로필을 먼저 바꾸고(지금처럼 모델을 그 프로필 것으로 덮음) 그다음 모델을 적용한다.
   - 바뀌면 기록 한 줄(`writeSettingRecord`, `field: 'model'`, `from_label` · `to_label`에 모델 이름, 비면 `기본 모델`). 같은 값이면 기록하지 않는다. `FIELD_KO`에 `model: '모델'`.
   - `settingsState`에 `model_source: 'profile' | 'session'`(대화의 모델이 프로필의 모델과 같으면 — 둘 다 비어 있어도 — `profile`)과 `blocked.model`(위 막는 경우, 없으면 `null`)을 더한다. 기존 키는 그대로.
2. **API** `src/server/server.ts`
   - `POST /api/sessions`: 본문의 `model`(글이면 검사 뒤 `createSession`에 넘김, 없거나 `null` · `''`면 지금처럼 프로필 것).
   - `PATCH /api/sessions/:id`: 본문의 `model`을 위 뜻대로 넘긴다(`undefined`면 넘기지 않는다). Origin 검사는 지금 길 그대로 걸린다.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- **"비워 두면 프로필의 모델"의 저장 방식**: `sessions.model`은 지금처럼 "이 대화가 실행기에 넘길 모델" 하나로 둔다. "프로필 기본"을 고르면 그때의 프로필 모델을 다시 복사한다. 새 칸 · 마이그레이션을 만들지 않고, 실행기 넷이 이미 `session.model`을 읽으므로 턴 쪽 코드를 바꾸지 않는다. 출처(`model_source`)는 저장하지 않고 프로필의 모델과 견줘 낸다 — 이 대화에서 프로필과 같은 모델을 일부러 골라도 "프로필 기본"으로 보인다(작은 어긋남, 받아들임). 만든 뒤 프로필의 모델을 고쳐도 이미 만든 대화는 따라가지 않는 지금 동작도 그대로다.
- **도는 중에는 바꾸지 않는다**(409 `busy`). 승인 방식처럼 "다음 턴부터"로 걸어 두는 장치는 만들지 않는다.
- **실행기별 거절**: 확인한 대로 실행기 넷(claude · codex · agy · native) 모두 모델을 넘기는 길이 있어, 첫 메시지 뒤 바꾸기를 거절할 실행기는 없다. 작업자가 "먼저 확인할 것"에서 어느 CLI가 이어 가는 대화에 모델 인자를 받지 않는다는 것을 찾으면, 그 실행기에 한해 첫 메시지 뒤 바꾸기를 409(`model_started`, 까닭: "이 실행기는 이어 가는 대화의 모델을 바꾸지 못합니다. 이어 가기(/continue profile …)로 새 대화를 여세요")로 막고 보고한다.
- **모델 이름 규칙**: 앞뒤 공백을 떼고, 영문 · 숫자로 시작하고 영문 · 숫자 · `. _ : / @ [ ] + -`만, 128자까지. 까닭: 이 값은 CLI 인자로 넘어간다(`--model <값>`, `-m <값>`) — `-`로 시작하는 값이 CLI의 다른 옵션으로 읽히지 않게 하고, 줄바꿈 · 공백이 기록 한 줄을 깨지 않게 한다. 보기: `claude-opus-5-5`, `claude-opus-5-5[1m]`, `gpt-5.1-codex`, `qwen2.5:7b`, `anthropic/claude-x`. 모델이 그 실행기 · 공급자에 실제로 있는지는 검사하지 않는다(실행기가 실패를 알린다).
- **이어 가기**(`continueSession`)는 고른 모델을 들고 가지 않는다 — 새 대화는 새 프로필의 모델로 시작한다(지금 동작 그대로).
- **과도기**: 이 작업과 c2b 사이에는 웹 대화 기록의 설정 줄이 모델 바뀜을 `model a → b`(낱말표에 `model`이 아직 없어 그대로)로 보인다. c2b가 `web/src/settingLine.ts`에 `모델`을 더한다. 웹 화면에서 모델을 바꾸는 길은 c3 전에는 없으므로 실제로 보일 일은 API를 직접 부를 때뿐이다.

## 작업자가 먼저 확인할 것
- 이 컴퓨터에서 `claude --help`, `codex exec resume --help`를 보고, 이어 가는 턴에도 모델 인자를 받는지 적는다. agy는 코드(`acp.ts:224-230`)로 본다. **실제 계정으로 모델을 부르지 않는다.**
- `sessions.model`을 읽는 다른 곳(`git grep -n "session.model\|s.model" -- src`)이 "만들 때 복사한 값"을 전제로 하는지 본다(예: 하위 대화 `loop.ts:735`, 검토 `:801`). 이 작업으로 뜻이 바뀌는 곳이 있으면 보고한다.

## 하지 않을 것
- **`src/core/chat-commands.ts`(해석기), `src/cli/chat.ts`, `web/src/` 아래 파일을 바꾸지 않는다** — c2b · c3의 몫. 이 경계를 넘어야 타입 검사나 시험이 선다면 멈추고 보고한다.
- README의 `/model` 설명을 고치지 않는다(c2b가 명령과 함께 고친다). API 본문의 `model`은 README에 API 표가 있으면 그 줄만 더한다.
- 계정 · 한도 표시를 만들지 않는다(c4 · c5).
- 에이전트 도구(대화 에이전트가 부르는 도구 · MCP 도구)로 모델을 바꾸는 길을 만들지 않는다. Origin 검사를 바꾸지 않는다.
- 실행기의 인자 조립(`claudeArgs` · `codexArgs` · `runAcp`)과 native 루프의 모델 읽기를 바꾸지 않는다(이미 `session.model`을 넘긴다). 바꿔야 할 까닭을 찾으면 멈추고 보고한다.
- DB 표 · 칸을 더하지 않는다. 프로필 바꾸기 · 이어 가기 · 승인 방식의 동작을 바꾸지 않는다.
- `docs/HANDOFF.md`, `docs/chat-settings-plan.md`, `docs/working-rules.md`를 고치지 않는다.
- 새 npm 패키지를 더하지 않는다.
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 쓰지 않는다. AI 공급자의 키 · 토큰을 Iris가 저장하거나 다른 도구의 자격 증명을 가져오는 코드를 쓰지 않는다. 토큰 · 메일 주소를 화면 · 로그 · 응답 · 기록 줄에 싣지 않는다(계정은 Iris 안의 이름으로만).
- 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다. 범위 밖 파일을 다듬지 않는다.

## 테스트 (먼저 실패를 본다)
- **코어 · 첫 메시지 뒤 바꾸기(먼저 실패)** `test/chat-project-profile.test.ts`: 턴이 있는(시작한) 대화에 `changeSessionSettings(…, {model: 'model-y'}, 'user:web')` → `sessions.model = 'model-y'`, 기록 한 줄(`kind = 'setting'`, `meta.changes[0].field = 'model'`, 기록 글에 "모델"), `settingsState().model_source = 'session'`. `{model: null}` → 프로필의 모델로 돌아가고 `model_source = 'profile'`. 같은 값이면 기록이 늘지 않는다. 도는 중(running 턴을 DB에 직접 만듦 — 이 파일의 방식)이면 409 `busy`이고 값이 그대로, `settingsState().blocked.model.code = 'busy'`. `'-x'` · `'a b'` · `'a\nb'` · 129자 → `bad_value`. 프로필 바꾸기와 함께 주면 모델은 준 값이다. 실행기 세션(`state.cli_session`)이 남아 있다.
- **API(먼저 실패)**: `POST /api/sessions {profile, model: 'model-y'}`(웹 출처) → 만든 대화의 `model`. 틀린 이름 → 400 `bad_value`이고 대화가 생기지 않는다. `PATCH {model}` — 웹 출처면 바뀌고 응답 `settings.model` · `settings.model_source`가 맞다, Origin이 없으면 403 `origin_required`(이미 있는 시험 방식). `GET /api/sessions/:id`의 `settings.blocked.model`.
- **실행기에 넘어감(먼저 실패)** `test/cli-chat.test.ts`: codex 대화 — 첫 턴 인자 `-m gpt-x`, 그 뒤 `changeSessionSettings(…, {model: 'gpt-y'})`, 둘째 턴(이어 가는 `exec resume`) 인자에 `-m gpt-y`. claude 대화도 같은 방식으로 `--resume`과 함께 `--model <새 값>`. native: `setFakeScript(account.id, …).seen`에서 둘째 턴 요청의 `model`이 새 값. (고치기 전에는 코어가 `model`을 받지 않아 떨어진다.)
- 기존 시험이 그대로 통과한다(`chat-project-profile`, `chat-settings-row`, `chat-draft`, `chat-mode-boundary`, `cli-chat`, `cli-chat-start`, `handoff-agy-mail`).
- 고친 곳의 시험 파일만 직접 돌린다. `npm run typecheck`. 끝내기 전에 전체 `npm test` 한 번.

## 끝난 상태 (작업자가 스스로 확인)
- 위 "먼저 실패" 시험들이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `npm test`가 통과한다.
- `git diff --stat`에 `src/core/chat-commands.ts`, `src/cli/chat.ts`, `web/` 아래 파일, `src/core/db.ts`가 없다.
- 임시 `IRIS_HOME`에서 `serve --no-engine --port <4747이 아닌 포트>`로 띄워 `PATCH /api/sessions/:id`(웹 출처 머리글 포함)로 모델을 바꾸고 `GET`의 `settings`를 한 번 보고 보고에 붙인다(실제 모델을 부르지 않는다). 끝나면 서버를 끈다. 못 했으면 못 했다고 적는다.

## 보고에 적을 것
- 바뀐 API 본문 · 응답 키(`model`, `settings.model_source`, `settings.blocked.model`)와 그 뜻 — 뒤 작업 c2b · c3가 이것을 쓴다.
- 모델 이름 검사 함수의 이름 · 자리와 규칙(c2b가 가져다 쓴다).
- "작업자가 먼저 확인할 것"의 결과: CLI별로 이어 가는 대화에 모델 인자를 받는지(도움말로 본 것), `sessions.model`을 읽는 다른 곳.
- 먼저 떨어진 시험 이름, 돌린 명령과 결과 수.
- 실제 확인 필요(에이전트 쪽): 실제 claude · codex · agy 계정으로, 첫 메시지 뒤 모델을 바꾼 이어 가는 턴이 새 모델로 답하는지(`model_calls.model` · claude 응답의 모델 이름으로 확인).
