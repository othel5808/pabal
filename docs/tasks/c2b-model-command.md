# [대화] 대화마다 모델 고르기 (2/2) — `/model` 명령이 실제로 바꾸게: 해석기 · `iris chat` · 웹 입력칸

## 무슨 일 (2026-12-04)
입력칸의 `/model`은 지금 "모델은 프로필로 바꿉니다: /profile" 안내만 한다. 앞 작업 c2a가 서버 · API에서 대화의 모델을 바꾸는 길(`changeSessionSettings`의 `model`, `PATCH /api/sessions/:id`의 `model`, `settings.model_source` · `settings.blocked.model`, 모델 이름 검사 함수)을 만들었다.

이 작업은 대화 화면의 모델 · 계정 작업(c1 ~ c6) 가운데 둘째의 뒤 절반(c2b)이다. **`/model` 명령**: 해석기(`src/core/chat-commands.ts`)와 그것을 쓰는 세 곳 — `iris chat`(대화 · 초안), 웹 입력칸의 순수 모듈(`web/src/chatSettings.ts` · `web/src/chatDraft.ts`), 기록 줄 낱말표(`web/src/settingLine.ts`) — 을 함께 바꾼다. 해석 결과의 모양이 바뀌면 세 곳이 같이 바뀌어야 타입 검사가 서므로 한 작업에 묶는다. 웹 설정 줄에 "모델" 칸을 그리는 것은 다음 작업 c3다.

## 사용자가 정한 것
에이전트가 사용자에게 올린 추천(원문 그대로):
> - 모델: 설정 줄에 모델 칸을 따로 두고 기본값은 프로필의 모델로 합니다. 첫 메시지 뒤에도 바꿀 수 있게 합니다.
> - 계정 · 한도: 대화 머리줄에 "계정 이름 · 5시간 창 몇 % · 초기화 시각" 한 줄을 둡니다. 남은 양을 모르는 계정은 "쓴 양만 앎"이라고 적습니다. AI 계정 화면에 시스템 화면의 한도 표를 옮겨 한곳에서 보게 합니다.
> (함께 올린다고 한 것) 머리줄 "null" 고치기 — 모델 칸이 빈 프로필로 만든 대화의 머리줄에 글자 그대로 "null"이 찍힌다.

사용자의 답(2026-12-04): "승인하고 추천 대로 작업 진행해줘"

`/model`을 실제로 바꾸는 명령으로 하는 것은 이 추천을 받아 에이전트가 나눈 일이다. 명령의 꼴(`/model -` 등)은 사용자가 정하지 않았다 — 아래 "[에이전트] 판단"에 적었다.

## 확인한 사실 (`planner-next` `48332b3`의 코드 — c2a가 반영되기 전)
- 해석기: `src/core/chat-commands.ts:15` `{ type: 'model'; message: string }`, `:32-33` `KNOWN`에 `model`, `MODEL_TEXT = '모델은 프로필로 바꿉니다: /profile'`, `:67-68` 기본 갈래가 그 안내를 돌려준다. `COMMAND_HELP`(`:21-30`)에 `/model`이 없다. `"-"`를 "없음"으로 쓰는 앞선 예: `/project -`(`:9-10` 주석).
- 웹 입력칸(대화): `web/src/chatSettings.ts:132-176` `inputAction` — `case 'model'`이 안내를 그대로(`:167-168`). `PatchBody`(`:102`)에 `model`이 없다. 결과 한 줄 `resultText`(`:185-199`). `SettingsState`(`:14-28`)의 `blocked`는 `{project, profile, permission_mode}`. 화면 `web/src/pages/Chat.tsx`의 입력칸은 `inputAction`이 `patch`를 돌려주면 그 본문 그대로 `PATCH`를 보낸다(`Chat.tsx:735-747` 근처).
- 웹 입력칸(초안): `web/src/chatDraft.ts` — `Draft { project, profile, mode }`(`:10-14`), `newDraft`(`:33`), `draftView`(`:57-75`), 첫 메시지 본문 `createBody`(`:78-80`), 다시 쓸지 판단 `retryTarget`(`:95-101`), `draftInput`의 `case 'model'`(`:182-183`), `/profile`(`:168-176`).
- 기록 줄 낱말표: `web/src/settingLine.ts:4` `FIELD`(`permission_mode` · `project` · `profile`). 이름표(`from_label` · `to_label`)가 있으면 그것을 보인다(`:12-13`).
- `iris chat`: 대화가 있을 때 `chatCommand`(`src/cli/chat.ts:323-`)의 `case 'model': return { text: cmd.message }`(`:329-330`). 초안 `ChatDraft { project, profile, mode }`(`:390`), `draftCommand`(`:424-`)는 `/model`을 `chatCommand`로 넘긴다(`:447-450`), `createFromDraft`(`:458-461`)는 모델을 넘기지 않는다. 머리줄 `:195` · `:276`은 `head.model ?? '<실행기> 기본 모델'`. 대화용 프로필 목록 `listChatProfiles`(`:308`).
- README: `README.md:30`(웹 설정 줄 · `/명령` 줄의 `/model`)과 `README.md:187`(`iris chat` 안의 명령 — "`/model`(안내만 — 모델은 프로필로 바꾼다)").
- 시험 자리: `test/chat-project-profile.test.ts`(`parseCommand` · `chatCommand` · 초안 명령), `test/chat-settings-row.test.ts`(`inputAction` · `resultText`), `test/chat-draft.test.ts`(`draftInput` · `createBody` · `retryTarget`), `test/chat-mode-boundary.test.ts`(`settingLine`), `test/cli-chat-start.test.ts`(CLI 초안).
- **작업자가 먼저 확인할 것**: c2a가 반영된 코드에서 `changeSessionSettings`의 `model` 뜻(`null`/`''` = 프로필 기본), 모델 이름 검사 함수의 이름 · 자리, `settings.model_source` · `settings.blocked.model`의 실제 모양, `POST /api/sessions`가 `model`을 받는지. 이 지시서와 다르면 코드를 따르고 보고에 적는다. c2a의 결과가 없으면 지어내지 말고 멈추고 보고한다.

## 고칠 것
1. **해석기** `src/core/chat-commands.ts`: `/model` → `{ type: 'model'; value: string | null }`(값은 `unquote`, 없으면 `null`). `COMMAND_HELP`에 `/model`(지금 모델과 고를 수 있는 것) · `/model <이름 | ->`(모델 바꾸기 — 첫 메시지 뒤에도. "-"는 프로필 기본)를 더한다. `MODEL_TEXT`는 쓰는 곳이 없어지면 지운다.
2. **`iris chat`** `src/cli/chat.ts`
   - 대화가 있을 때 `/model`: 지금 모델(`기본 모델`이면 그렇게)과 출처(프로필 기본 / 이 대화에서 고름 — `settingsState().model_source`), 같은 실행기를 쓰는 대화용 프로필들에 적힌 모델(빈 값 빼고 중복 없이), `바꾸려면: /model <이름 | ->`를 보인다. `/model <값>`은 `changeSessionSettings(…, { model: 값 === '-' ? null : 값 }, 'user:cli')`. 막히면(409 · 400) 그 메시지를 오류로.
   - 초안: `ChatDraft`에 `model: string | null`. `/model`은 들고 있는 값만 바꾸고(c2a의 검사 함수로 검사), `/profile`로 프로필을 바꾸면 `model`을 `null`로 되돌린다. `createFromDraft`가 `model`을 넘긴다.
   - 모델을 바꾼 뒤 머리줄(`:195` · `:276` 근처)이 새 모델을 보이게 한다.
3. **웹 순수 모듈**(화면 그리기는 c3)
   - `web/src/chatSettings.ts`: `SettingsState`에 `model_source` · `blocked.model`(없을 수 있게 — 옛 응답). `PatchBody`에 `model?: string | null`. `inputAction`의 `/model`: 값이 없으면 `info`(지금 모델 · 출처 · 같은 실행기 프로필들의 모델 · 바꾸는 법), 값이 있으면 `patch {model: 값 === '-' ? null : 값}`. `blocked.model`이 있으면 그 까닭을 `error`로. `resultText`에 모델 결과(`모델 → <이름>`, 프로필 기본이면 `모델 → 프로필 기본 (<이름 또는 기본 모델>)`).
   - `web/src/chatDraft.ts`: `Draft`에 `model: string | null`(`newDraft`는 `null`). `createBody`가 `model`을 넣고(고르지 않았으면 빼고), `retryTarget`이 `model`도 견준다. `draftView`에 지금 모델 글(고른 값, 없으면 고른 프로필 · 기본 프로필의 모델, 그것도 없으면 `기본 모델`)을 더한다. `draftInput`의 `/model`: 값이 없으면 `info`, 있으면 `draft`(`-`면 `null`). `/profile`로 프로필을 바꾸면 `model`을 `null`로.
   - `web/src/settingLine.ts:4` `FIELD`에 `model: '모델'`.
4. **README**: `README.md:30`과 `:187`의 `/model` 설명을 바뀐 동작으로 고친다(확인한 것만).

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- **`/model -`** 이 프로필 기본이다(`/project -`와 같은 꼴). API로는 `null`을 보낸다.
- **`/model`만 치면 보일 후보**는 "같은 실행기를 쓰는 대화용 프로필들에 적힌 모델"이다. Iris에 실행기별 모델 목록이 없고(프로필의 모델은 손으로 적는 글칸), 사용자가 이미 프로필에 적어 둔 모델이 가장 믿을 만하다. 목록에 없는 이름도 그대로 받는다(서버가 이름 꼴만 검사).
- **초안에서 프로필을 바꾸면 고른 모델을 버린다.** 다른 실행기의 모델이 남아 엉뚱한 실행기로 넘어가는 일을 막는다.
- **`iris chat --model` 플래그는 만들지 않는다** — `/model`로 같은 일을 한다.
- 웹 초안에서 고른 모델은 첫 메시지 때 `POST /api/sessions`의 `model`로 간다(c2a가 받는다). 웹 화면에서 이것을 고르는 칸은 c3가 그린다 — 그 전에는 초안 입력칸의 `/model`로만 고른다.

## 하지 않을 것
- 서버 · API · 코어의 설정 바꾸기(`src/core/session-settings.ts`, `src/server/server.ts`)를 바꾸지 않는다(c2a의 몫). 바꿔야 할 까닭을 찾으면 멈추고 보고한다.
- 웹 화면(`web/src/pages/`)을 바꾸지 않는다 — 설정 줄의 "모델" 칸은 c3의 몫. 이 작업의 웹 변경은 위 순수 모듈 셋뿐이다.
- 계정 · 한도 표시를 만들지 않는다(c4 · c5).
- `/project` · `/profile` · `/mode` · `/continue` · `/help`의 동작과 글을 바꾸지 않는다(`/help` 목록에 `/model` 줄이 더해지는 것 말고).
- `docs/HANDOFF.md`, `docs/chat-settings-plan.md`(둘 다 "`/model`은 안내만"이라고 적혀 있다)는 고치지 않는다 — 보고에 "낡은 곳"으로만 적는다. `docs/working-rules.md`를 건드리지 않는다.
- 새 npm 패키지를 더하지 않는다.
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 쓰지 않는다. AI 공급자의 키 · 토큰을 Iris가 저장하거나 다른 도구의 자격 증명을 가져오는 코드를 쓰지 않는다. 토큰 · 메일 주소를 화면 · 로그 · 응답 · 기록 줄에 싣지 않는다(계정은 Iris 안의 이름으로만).
- 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다. 기존 단언이 바뀌어야 한다면(예: `/model` 안내 글이나 `/help` 목록을 단언하는 시험) 무엇을 왜 바꿨는지 보고에 적는다. 범위 밖 파일을 다듬지 않는다.

## 테스트 (먼저 실패를 본다)
- **해석기(먼저 실패)**: `parseCommand('/model')` → `{type: 'model', value: null}`, `'/model gpt-y'` → `value: 'gpt-y'`, `'/model "gpt y"'` → 따옴표를 뗀 값, `'/model -'` → `'-'`. `COMMAND_HELP`에 `/model` 두 줄.
- **`iris chat`(먼저 실패)** `test/chat-project-profile.test.ts`: 시작한 대화에 `chatCommand(db, s.id, parseCommand('/model gpt-y'))` → `sessions.model = 'gpt-y'`, 글에 새 모델, 기록 한 줄. `/model -` → 프로필 모델로. `/model` → 지금 모델 · 출처 · 같은 실행기 프로필들의 모델(다른 실행기 프로필의 모델은 없음). 도는 중이면 오류 글. 초안 `draftCommand`의 `/model gpt-y` → 초안 `model`, `/profile` → `model`이 `null`, `/model -x` → 오류이고 초안 그대로, `createFromDraft` → 만든 대화의 모델.
- **웹 순수 모듈(먼저 실패)**: `test/chat-settings-row.test.ts` — `inputAction('/model gpt-y')` → `{kind: 'patch', body: {model: 'gpt-y'}}`, `'/model -'` → `{model: null}`, `'/model'` → `info`, `blocked.model`이 있으면 `error`. `resultText({model: …}, …)`. `test/chat-draft.test.ts` — `draftInput('/model gpt-y')` → 초안 `model`, `/profile` 뒤 `model: null`, `createBody`에 `model`(고르지 않으면 키 없음), `retryTarget`이 모델이 다르면 `create`. `test/chat-mode-boundary.test.ts` — `settingLine`이 모델 기록을 "모델 claude-opus-5-5 → claude-sonnet-5" 꼴로.
- **API와 이어짐**: 서버를 띄워(`test/chat-draft.test.ts`가 이미 하는 방식) `createBody`가 만든 본문(모델 포함)을 `POST /api/sessions`에 보내면 만든 대화의 `model`이 그 값이다.
- 기존 시험이 그대로 통과한다(`chat-project-profile`, `chat-settings-row`, `chat-draft`, `chat-mode-boundary`, `cli-chat`, `cli-chat-start`).
- 고친 곳의 시험 파일만 직접 돌린다. `npm run typecheck`, `npm run build:web`(웹 순수 모듈을 고쳤으므로). 끝내기 전에 전체 `npm test` 한 번.

## 끝난 상태 (작업자가 스스로 확인)
- 위 "먼저 실패" 시험들이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `npm run build:web`, `npm test`가 통과한다.
- `git grep -n "모델은 프로필로 바꿉니다" -- src web/src README.md` 결과가 0줄이다.
- `git diff --stat`에 `src/core/session-settings.ts`, `src/server/server.ts`, `src/core/db.ts`, `web/src/pages/` 아래 파일이 없다.
- 임시 `IRIS_HOME`에서 `iris chat`(fake 계정의 native 프로필 등 — 실제 모델을 부르지 않는 것)으로 초안과 대화 각각에서 `/model`, `/model <값>`, `/model -`를 쳐 보고 글이 맞는지 본다. 못 했으면 못 했다고 적는다.

## 보고에 적을 것
- 바뀐 `ChatCommand`의 `model` 모양, `Draft` · `ChatDraft` · `PatchBody`에 더한 키 — 뒤 작업 c3가 이것을 쓴다.
- 먼저 떨어진 시험 이름, 돌린 명령과 결과 수, 바꾼 기존 단언과 까닭.
- "작업자가 먼저 확인할 것"(c2a 결과의 이름)과 이 지시서와 다르게 한 것.
- 낡은 문서(`docs/HANDOFF.md:532`, `docs/chat-settings-plan.md:59,79`의 `/model` 줄 — 고치지 않음).
