# [대화] 웹 대화 설정 줄에 "모델" 칸 — 새 대화 · 진행 중인 대화에서 보고 바꾸기

## 무슨 일 (2026-12-04)
웹 대화 화면의 입력칸 위 설정 줄은 프로젝트 · 폴더 · 프로필 · 승인 방식 넷이고, 모델은 프로필 고르기의 글자 끝에만 보인다. 첫 메시지 뒤에는 모델을 바꿀 곳이 없다.

이 작업은 대화 화면의 모델 · 계정 작업(c1 ~ c6) 가운데 셋째다. 앞 작업 c2a가 서버 · API(`POST /api/sessions`와 `PATCH /api/sessions/:id`의 `model`, `settings.model_source` · `settings.blocked.model`)를, c2b가 입력칸 `/model`(해석기 · `iris chat` · 웹 순수 모듈 — `Draft.model` · `PatchBody.model` 포함)을 만들었다. 이 작업은 **화면에 "모델" 칸을 그린다** — 새 대화(초안)와 진행 중인 대화 둘 다.

## 사용자가 정한 것
에이전트가 사용자에게 올린 추천(원문 그대로):
> - 모델: 설정 줄에 모델 칸을 따로 두고 기본값은 프로필의 모델로 합니다. 첫 메시지 뒤에도 바꿀 수 있게 합니다.
> - 계정 · 한도: 대화 머리줄에 "계정 이름 · 5시간 창 몇 % · 초기화 시각" 한 줄을 둡니다. 남은 양을 모르는 계정은 "쓴 양만 앎"이라고 적습니다. AI 계정 화면에 시스템 화면의 한도 표를 옮겨 한곳에서 보게 합니다.
> (함께 올린다고 한 것) 머리줄 "null" 고치기 — 모델 칸이 빈 프로필로 만든 대화의 머리줄에 글자 그대로 "null"이 찍힌다.

사용자의 답(2026-12-04): "승인하고 추천 대로 작업 진행해줘"

이 작업이 맡는 것은 첫 줄의 "설정 줄에 모델 칸을 따로 두고 기본값은 프로필의 모델", "첫 메시지 뒤에도 바꿀 수 있게"의 화면 쪽이다. **고를 수 있는 모델 목록을 어디서 얻을지는 사용자가 정하지 않았다** — 아래 "[에이전트] 판단"에 적었다.

## 확인한 사실 (`planner-next` `48332b3`의 코드 — c1 · c2a · c2b가 반영되기 전)
- 진행 중인 대화의 설정 줄: `web/src/pages/Chat.tsx:548-600` `SessionSettingsRow` — `SettingRow` 안에 프로젝트(`SettingChoice`) · 폴더 · 프로필(`SettingChoice`, `:585`) · 승인 방식(`Pick` + `InfoTip`, `:586-597`). 바꾸면 `patch(body)` → `PATCH /api/sessions/:id` → `onResult(resultText(body, r))` · `onChanged()`(`:553-561`).
- 새 대화(초안)의 설정 줄: `Chat.tsx:1081-1095` — 프로젝트 · 폴더 · 프로필(`Pick`, `:1088-1090`) · 승인 방식. 초안 값은 `setDraft({...draft, …}, '')`로 화면 상태에만 든다. 보일 글은 `draftView`(`web/src/chatDraft.ts:57-75`).
- 설정 칸 부품: `SettingField`(`Chat.tsx:464-485`, 좁은 폭에서는 칸마다 한 줄 · 줄바꿈 없음), `SettingFit`(`:488-490`, 좁은 폭에서 줄어드는 값), `SettingRow`(`:493-500`), `SettingChoice`(`:515-541`). 고르기는 `Pick`(`web/src/ui.tsx:228-`), 대화상자는 `FormDialog`(`ui.tsx:138-`), 좁은 폭 판정은 `useNarrow`(`ui.tsx:72`).
- 설정 줄에 보일 글은 순수 모듈이 정한다: `web/src/chatSettings.ts:67-74` `settingsView` — 프로필 칸 글은 `profileLabel(s.profile, s.model)`(`:70`, 즉 프로필 칸에 **대화의** 모델이 붙는다). 프로필 고르기 목록은 `profileOptions`(`:95-98`, `profileLabel(p)` — 각 프로필 자신의 모델). 대화용 프로필 거르기 · 순서는 `chatProfiles`(`:91-93`).
- 대화 화면은 `/api/profiles`를 이미 읽는다(`Chat.tsx:611`, 초안은 `ctx.profiles`). 프로필 행에 `runner` · `model`이 있다(`ProfileRef`, `chatSettings.ts:10`).
- 머리줄 둘째 줄의 모델: `Chat.tsx:777`(c1이 순수 함수로 떼어 "기본 모델"을 보이게 했다 — 그 함수 이름은 c1의 보고를 본다). 값은 `d.model` = `sessions.model`이고, c2a 뒤에는 모델을 바꾸면 이 값이 바뀐다.
- 모델 이름을 손으로 적는 칸의 앞선 예: 확인함의 "작업자 바꿔서 맡기기"(`web/src/pages/Inbox.tsx:255-265`, `TextInput` · 설명 · `placeholder`), 프로필 편집의 "모델" 글칸(`web/src/pages/Profiles.tsx:70`, "비워 두면 CLI의 기본 모델을 씁니다").
- 화면 없는 시험: `test/chat-settings-row.test.ts`(`settingsView` · `profileOptions` 등), `test/chat-draft.test.ts`(`draftView` 등). `:49`가 `'클로드 · claude CLI · 기본 모델'`을 단언한다.
- **작업자가 먼저 확인할 것**: c2a · c2b가 반영된 코드에서 `settings.model_source` · `settings.blocked.model` · `Draft.model` · `PatchBody.model`의 실제 이름과 모양, c1의 머리줄 함수. 이 지시서와 다르면 코드를 따르고 보고에 적는다. c2a · c2b의 결과가 없으면 지어내지 말고 멈추고 보고한다.

## 고칠 것
1. **순수 모듈** `web/src/chatSettings.ts`
   - 모델 고르기 목록 함수(예: `modelOptions(runner, profiles, current, profileModel)`): 맨 앞 "프로필 기본"(글: `프로필 기본 · <프로필의 모델 또는 기본 모델>`), 그다음 같은 실행기를 쓰는 대화용 프로필들에 적힌 모델(빈 값 빼고 중복 없이, 프로필 목록 순서), 지금 대화의 모델이 목록에 없으면 그것도, 맨 끝 "직접 적기…". "프로필 기본"과 "직접 적기…"의 값은 모델 이름과 겹치지 않는 표시값(예: `__profile__` · `__custom__` — 모델 이름 규칙상 `_`로 시작할 수 없다)으로.
   - `settingsView`에 모델 칸(글 · 지금 고른 값 · 막힘 까닭)을 더한다. 글: 출처가 프로필이면 `<모델 또는 기본 모델> (프로필 기본)`, 이 대화에서 고른 것이면 모델 이름.
   - 프로필 칸 글은 **프로필 자신의 모델**(`profileLabel(s.profile)`)로 바꾼다 — 모델 칸이 따로 생겨 대화의 모델은 거기서 보이므로. (지금 시험 데이터에서는 두 값이 같아 기존 단언이 그대로일 것으로 본다. 바뀌어야 하면 무엇을 왜 바꿨는지 보고에 적는다.)
   - `chatDraft.ts`의 `draftView`도 모델 칸 글 · 값을 준다(c2b가 이미 더했으면 그것을 쓴다).
2. **화면** `web/src/pages/Chat.tsx`
   - `SessionSettingsRow`: 프로필 칸 바로 뒤에 `SettingField label="모델"`. `Pick`(ghost · sm — 이웃 칸과 같게)으로 위 목록을 고른다. "프로필 기본" → `patch({model: null})`, 모델 → `patch({model: 그 값})`, "직접 적기…" → 대화상자(아래). `settings.blocked.model`이 있으면 프로필 · 프로젝트 칸처럼 잠그고 까닭을 보인다. 첫 메시지 뒤에도 고를 수 있다("이어 가기…"로 바뀌지 않는다).
   - 초안 줄(`:1088-1090` 뒤): 같은 "모델" 칸. 값은 `draft.model`(없으면 "프로필 기본"), 목록의 실행기는 초안이 보이는 프로필(고른 것, 없으면 기본 프로필)의 실행기. 프로필을 바꾸면 `model`을 `null`로 되돌린다(c2b의 `/profile`과 같은 규칙).
   - "직접 적기…" 대화상자: `FormDialog` + `TextInput` 하나(설명: "실행기에 그대로 넘깁니다. 비우면 프로필 기본", `placeholder`는 프로필의 모델 또는 `예: claude-opus-5-5`). 저장하면 대화면 `patch({model})`, 초안이면 초안 값만. 서버가 `bad_value`로 거절하면 그 메시지를 지금처럼 결과 줄에 보인다(검사를 화면에 다시 만들지 않는다).
   - 고르기의 설명(`InfoTip` 하나): "첫 메시지 뒤에도 바꿀 수 있습니다. 바꾸면 다음 요청부터 그 모델로 보냅니다. 요청이 도는 중에는 바꿀 수 없습니다."
3. **머리줄**: 머리줄 둘째 줄의 모델(c1의 함수)이 바꾼 뒤의 모델을 보인다 — `patch` 뒤 `onChanged()`(상세 다시 읽기)로 새 `d.model`이 온다. 이것이 실제로 되는지 화면으로 확인한다(따로 고칠 것이 없으면 고치지 않는다).

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- **고를 수 있는 목록의 출처**: "같은 실행기를 쓰는 프로필들에 적힌 모델 + 지금 모델 + 직접 적기". 까닭: Iris에는 실행기별 모델 목록이 없다(프로필의 모델은 손으로 적는 글칸 — `Profiles.tsx:70`). CLI에 모델 목록을 묻는 길을 새로 만들면 실행기마다 다르고(agy만 ACP로 목록을 준다 — `src/agent/acp.ts:228`) 이 작업이 커진다. 사용자가 이미 프로필에 적어 둔 모델이 가장 믿을 만한 후보다. 목록에 없으면 "직접 적기…"로 적는다.
- **"직접 적기"를 대화상자로**: 390px 설정 줄에 글칸을 늘 펼쳐 두면 넘치기 쉽다. 고르기 하나 + 필요할 때 여는 대화상자로 둔다. Astryx에 "고르기 + 직접 적기"를 한 부품으로 하는 것(예: 만들 수 있는 콤보 상자)이 있으면 그것을 써도 된다 — `astryx` 명령으로 찾아보고, 쓴 부품과 까닭을 보고에 적는다.
- **프로필 칸 글을 프로필 자신의 모델로**: 모델 칸과 프로필 칸이 서로 다른 모델을 보이는 혼란(이 대화에서 모델을 바꿨는데 프로필 칸도 그 모델을 보임)을 없앤다.
- **실제로 CLI가 고른 모델**(머리줄이 "기본 모델"일 때 claude가 실제로 쓴 모델 이름)은 이 작업에서 보이지 않는다 — 서버에 새 자료가 필요하다(`model_calls.model`에 남는다 — `src/agent/cli-turn.ts:508`). 다음 일로 보고에만.

## 하지 않을 것
- 서버 · API · `/model` 해석(c2a · c2b의 몫)을 바꾸지 않는다. 바꿔야 할 까닭을 찾으면 멈추고 보고한다.
- 계정 · 한도 표시(c4 · c5), AI 계정 · 시스템 화면(c6)을 손대지 않는다.
- 설정 줄의 다른 칸(프로젝트 · 폴더 · 승인 방식)의 동작 · 배치를 바꾸지 않는다. `SettingField` · `SettingFit` · `SettingRow` · `useNarrow`의 규칙을 바꾸지 않는다.
- 모델 이름 검사를 화면에 따로 만들지 않는다(서버가 정본).
- 날 `<div>` · 직접 쓴 색 · px 값을 새로 들이지 않는다. Astryx 부품과 기존 화면의 짜임을 따른다.
- 새 npm 패키지를 더하지 않는다(Playwright를 저장소에 넣지 않는다).
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 쓰지 않는다. AI 공급자의 키 · 토큰을 Iris가 저장하거나 다른 도구의 자격 증명을 가져오는 코드를 쓰지 않는다. 토큰 · 메일 주소를 화면 · 로그 · 응답에 싣지 않는다(계정은 Iris 안의 이름으로만).
- 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다. 범위 밖 화면 · 파일을 다듬지 않는다.

## 테스트 (먼저 실패를 본다)
- **목록 함수(먼저 실패)** `test/chat-settings-row.test.ts`: 프로필 셋(claude 실행기 둘 — 모델 `claude-opus-5-5` · `claude-sonnet-5`, codex 하나 — `gpt-x`, 모델 없는 claude 하나)으로 claude 대화의 목록 = [프로필 기본 · …, `claude-opus-5-5`, `claude-sonnet-5`, 직접 적기…] — codex 모델은 없고, 빈 모델은 빠지고, 중복이 없다. 지금 모델이 목록 밖(`claude-x`)이면 그것도 들어 있다. 프로필 모델이 없으면 첫 항목 글이 `프로필 기본 · 기본 모델`.
- **설정 줄 글(먼저 실패)**: `settingsView`의 모델 칸 — `model_source: 'profile'`이면 `… (프로필 기본)`, `'session'`이면 모델 이름, `blocked.model`이 있으면 막힘 상태와 까닭. 프로필 칸 글이 프로필 자신의 모델이다(대화의 모델이 달라도).
- **초안** `test/chat-draft.test.ts`: `draftView`의 모델 칸 글 · 값(고른 값 / 프로필 기본). 프로필을 바꾸는 규칙(모델 `null`)을 순수 함수로 두었으면 그 시험.
- 기존 시험이 그대로 통과한다(`chat-settings-row`, `chat-draft`, `chat-project-profile`).
- 고친 곳의 시험 파일만 직접 돌린다. `npm run typecheck`, `npm run build:web`. 끝내기 전에 전체 `npm test` 한 번.

### 화면 확인 (웹 화면은 저장소에 화면 시험 틀이 없다 — `docs/tasks/x24-narrow-screen-layout.md`의 "확인"과 같은 방식)
- Playwright는 저장소에 없다. `/private/tmp/claude-501/-Users-othels-github/725ea7a7-bde4-4d7b-8d7c-2c1ad374b541/scratchpad/webcheck/node_modules/playwright`를 `NODE_PATH`로 쓰고, 그 폴더의 `check5.js`(넘침 재기) · `chatmodel.js`(대화 화면 찍기)의 방식을 따른다(`EXE=/Users/othels/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell`, 첫 화면에 비밀번호 칸이 있으면 `<IRIS_HOME>/access-token` 값을 넣고 Enter). 스크립트는 네 임시 폴더에 둔다. 그 폴더의 파일은 고치거나 지우지 않는다.
- 서버: 새 임시 `IRIS_HOME`에 `sqlite3 /private/tmp/claude-501/-Users-othels-github/725ea7a7-bde4-4d7b-8d7c-2c1ad374b541/scratchpad/verify-home/iris.db ".backup <새 IRIS_HOME>/iris.db"`(원본은 읽기만). 그 DB에 claude 프로필 `w-claude`(`claude-opus-5-5`), codex 프로필 `r-codex`(모델 없음), 시작한 claude 대화 `s_qr7sqbj5`가 있다. 목록이 둘 이상이 되게 임시 홈에 claude 프로필 하나를 더 만들어도 된다(`iris profile add --home <임시> …`, 모델 이름은 지어낸 것). `npm run build:web` 뒤 `IRIS_HOME=<임시> node bin/iris.mjs serve --port <4747이 아닌 빈 포트> --no-engine`. **메시지는 보내지 않는다**(엔진이 꺼져 있어도 실제 모델을 부를 일을 만들지 않는다). 끝나면 서버를 반드시 끈다.
- 고치기 전에 `#/chat/s_qr7sqbj5` · `#/chat/new`에 "모델" 칸이 없음을 먼저 본다(1280 · 390 스크린샷).
- 고친 뒤 1280×900과 390×844 둘 다에서:
  - `#/chat/s_qr7sqbj5`(첫 메시지 뒤): "모델" 칸이 보이고 `claude-opus-5-5 (프로필 기본)`. 다른 모델을 고르면 결과 줄에 바뀜이 보이고, 머리줄 둘째 줄의 모델이 새 이름으로 바뀌고, 기록에 "설정 바뀜 · … · 모델 … → …" 한 줄이 생긴다. "프로필 기본"으로 되돌리기, "직접 적기…"로 지어낸 이름 적기, `-x` 같은 틀린 이름이 서버 오류로 결과 줄에 보이는 것.
  - `#/chat/new`: 모델 칸이 "프로필 기본"으로 보이고, 프로필을 `r-codex`로 바꾸면 목록이 codex 쪽으로 바뀌고 고른 모델이 되돌아간다.
  - 390: 화면 오른쪽 끝(390)을 넘는 단추 · 링크 · 고르기(`button, a, [role=tab], [role=combobox]`)가 없다(`check5.js`의 `clipped` 재기 방식). 모델 칸과 그 고르기가 390 안쪽이다. 펼친 목록 · 대화상자도 화면 안이다.
  - 1280: 설정 줄의 다른 칸 모습이 전후로 같다(모델 칸이 하나 더 붙은 것 말고).

## 끝난 상태 (작업자가 스스로 확인)
- 위 "먼저 실패" 시험들이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `npm run build:web`, `npm test`가 통과한다.
- 390에서 넘치는 요소 0개(진행 중인 대화 · 새 대화 둘 다, 목록을 연 모습 포함). 잰 값을 보고에 적는다.
- 진행 중인 대화에서 모델을 바꾸면 머리줄 · 설정 줄 · 기록 한 줄이 모두 새 모델을 보인다(스크린샷).
- `git diff --stat`에 `src/` 아래 파일이 없다(웹과 시험, 이 지시서 사본뿐).

## 보고에 적을 것
- 모델 목록 함수 이름과 규칙, 쓴 Astryx 부품(콤보 상자를 찾아봤는지 포함).
- 바꾼 기존 단언이 있으면 무엇을 왜.
- 스크린샷 경로(전후 · 390 · 1280, 목록을 연 모습 · 대화상자), 390 넘침 잰 값.
- "작업자가 먼저 확인할 것"(c1 · c2a · c2b 결과의 이름)과 이 지시서와 다르게 한 것.
- 다음 일 후보: "기본 모델"일 때 실제 쓴 모델 이름 보이기(`model_calls.model`).
