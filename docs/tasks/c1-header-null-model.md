# [결함] 모델이 빈 대화의 머리줄에 "null"이 찍힘 — 웹 대화 머리줄과 `iris session show`에 "기본 모델"로 보이기

## 무슨 일 (2026-12-04)
대화 화면을 점검하다 보인 작은 결함이다. 프로필의 모델 칸이 비어 있는(실행기의 기본 모델을 쓰는) 프로필로 대화를 만들면, 웹 대화 화면의 머리줄 둘째 줄에 글자 그대로 "null"이 찍힌다(예: "r-codex · null · 기본 작업 공간 · …"). 같은 대화의 설정 줄(프로필 칸)은 "기본 모델"로 맞게 보인다. 터미널의 `iris session show <id>`도 같은 자리에 "null"을 찍는다.

이 작업은 대화 화면의 모델 · 계정 작업(c1 ~ c6) 가운데 첫째다. 뒤 작업(c3)이 머리줄의 모델 표시를 다시 쓰므로, 이 작업에서 머리줄 글을 만드는 곳을 순수 함수 하나로 떼어 두면 뒤 작업이 그 위에 만든다.

## 사용자가 정한 것
에이전트가 사용자에게 올린 추천(원문 그대로):
> - 모델: 설정 줄에 모델 칸을 따로 두고 기본값은 프로필의 모델로 합니다. 첫 메시지 뒤에도 바꿀 수 있게 합니다.
> - 계정 · 한도: 대화 머리줄에 "계정 이름 · 5시간 창 몇 % · 초기화 시각" 한 줄을 둡니다. 남은 양을 모르는 계정은 "쓴 양만 앎"이라고 적습니다. AI 계정 화면에 시스템 화면의 한도 표를 옮겨 한곳에서 보게 합니다.
> (함께 올린다고 한 것) 머리줄 "null" 고치기 — 모델 칸이 빈 프로필로 만든 대화의 머리줄에 글자 그대로 "null"이 찍힌다.

사용자의 답(2026-12-04): "승인하고 추천 대로 작업 진행해줘"

이 작업은 위의 "(함께 올린다고 한 것)"이다. 무엇으로 바꿔 보일지(아래 "기본 모델")는 사용자가 정하지 않았다 — 아래 "[에이전트] 판단"에 적었다.

## 확인한 사실 (`planner-next` `48332b3`의 코드)
- 웹 머리줄: `web/src/pages/Chat.tsx:776-778` — `{`${d.profile?.name} · ${d.model} · ${d.project?.name ?? '기본 작업 공간'} · ${d.cwd} · 토큰 …`}`. `d`는 `GET /api/sessions/:id`의 응답(`src/server/server.ts:252-257`)이고 `d.model`은 `sessions.model` 칸 그대로다(`src/core/sessions.ts:264-276` `sessionDetail`이 세션 행을 펼친다).
- `sessions.model`이 비는 길: 대화를 만들 때 `input.model ?? profile.model`(`src/core/sessions.ts:50`), 프로필을 바꿀 때 `model: profile!.model ?? null`(`src/core/session-settings.ts:152`). 프로필의 모델이 비어 있으면 둘 다 `null`이다.
- 설정 줄은 이미 "기본 모델"로 보인다: `web/src/chatSettings.ts:40` `profileLabel(p, model)` = `${p.name} · ${runnerText(p.runner)} · ${model ?? p.model ?? '기본 모델'}`. 시험 `test/chat-settings-row.test.ts:49`가 `'클로드 · claude CLI · 기본 모델'`을 단언한다.
- 웹에서 대화의 모델을 찍는 곳은 `Chat.tsx:777` 한 곳이다(`git grep -n "\.model" planner-next -- web/src`로 봄. 다른 곳 — `Inbox.tsx:244,278`, `Tasks.tsx:237` — 은 작업의 모델이고 이미 빈 값을 글로 바꾼다).
- 터미널: `src/cli/main.ts:897`(`sessionCmd`의 `show`) — `dim(`${d.profile?.name} · ${d.model} · 승인 …`)`. 같은 결함이다. (`iris chat`의 머리줄 `src/cli/chat.ts:195`는 `head.model ?? `${cliRunner ?? 'native'} 기본 모델``로 이미 바꾼다.)
- 관찰(고치지 않음): 사람에게 보이는 화면이 아닌 곳에도 빈 모델이 그대로 찍힐 수 있다 — `src/agent/loop.ts:813,821`(상호 검토 증거 · 기록 글의 `${profile.model}` · `${reviewer.model}`), `src/agent/system.ts:96`(다른 에이전트 목록의 `${p.model}`).

## 고칠 것
1. `web/src/chatSettings.ts`에 대화 머리줄 둘째 줄 글을 만드는 순수 함수를 둔다(이름은 작업자가 — 예: `sessionHeadText(d)`). 모델이 `null`(또는 빈 글)이면 `'기본 모델'`. 나머지 조각(프로필 이름 · 프로젝트 · 폴더 · 토큰)은 지금과 같은 글 · 같은 순서다.
2. `Chat.tsx:777`이 그 함수를 쓴다.
3. `src/cli/main.ts:897`도 모델이 비면 `기본 모델`을 찍는다.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- 바꿔 보일 말은 `기본 모델` — 프로필 고르기 목록 · 설정 줄이 이미 쓰는 말(`chatSettings.ts:40`)과 맞춘다. 터미널 `session show`도 같은 말(실행기 이름을 앞에 붙이지 않는다).
- 서버 응답(`sessions.model` = `null`)은 그대로 둔다. 화면 · CLI가 보일 때만 바꾼다 — 고치는 곳이 가장 작고, 뒤 작업(c2)이 `null`의 뜻("프로필 · 실행기 기본")을 그대로 쓴다.

## 하지 않을 것
- API 응답 · DB 값을 바꾸지 않는다(`null`을 글로 저장하지 않는다).
- 머리줄의 다른 조각 · 배치 · 줄 수를 바꾸지 않는다. 모델 고르기 · 계정 표시는 뒤 작업(c2 ~ c6)의 몫이다.
- 위 "관찰"의 `loop.ts` · `system.ts`는 고치지 않는다(보고에만).
- 새 npm 패키지를 더하지 않는다(Playwright를 저장소에 넣지 않는다).
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 쓰지 않는다. AI 공급자의 키 · 토큰을 Iris가 저장하거나 다른 도구의 자격 증명을 가져오는 코드를 쓰지 않는다. 토큰 · 메일 주소를 화면 · 로그 · 응답에 싣지 않는다(계정은 Iris 안의 이름으로만).
- 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다. 범위 밖 화면 · 파일을 다듬지 않는다. 날 `<div>` · 색 · px 값을 새로 들이지 않는다.

## 테스트 (먼저 실패를 본다)
- `test/chat-settings-row.test.ts`에: 모델이 `null`인 상세(`profile` 이름 · `project: null` · `cwd` · 토큰 있음)로 새 함수를 부르면 글에 `'null'`이 없고 `' · 기본 모델 · '`가 있다. 모델이 있으면 그 이름이 같은 자리에 있다. (새 함수가 없어 먼저 떨어진다 — 함수 이름만 먼저 만들고 지금의 글 만들기를 그대로 옮겨 `null`이 찍히는 것으로 실패를 본 뒤 고쳐도 된다.)
- `iris session show`: `test/session-export-cli.test.ts`의 CLI 부르는 방식(`iris(home, 'session', 'show', id)`)으로, 모델이 빈 프로필(예: `runner: 'claude'`, 모델 없음)의 대화를 만들고 둘째 줄에 `null`이 없고 `기본 모델`이 있음을 단언한다. 고치기 전에 떨어지는 것을 먼저 본다.
- 고친 곳의 시험 파일만 직접 돌린다(`node --test test/chat-settings-row.test.ts test/session-export-cli.test.ts`). `npm run typecheck`, `npm run build:web`. 끝내기 전에 전체 `npm test` 한 번.

### 화면 확인 (웹 화면은 저장소에 화면 시험 틀이 없다 — 앞선 웹 작업 `docs/tasks/x24-narrow-screen-layout.md`의 "확인"과 같은 방식)
- Playwright는 저장소에 없다. `/private/tmp/claude-501/-Users-othels-github/725ea7a7-bde4-4d7b-8d7c-2c1ad374b541/scratchpad/webcheck/node_modules/playwright`를 `NODE_PATH`로 쓰고, 그 폴더의 `check5.js` · `chatmodel.js`가 띄우는 방식을 따른다(`chromium.launch({ executablePath: process.env.EXE })`, `EXE=/Users/othels/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell`, 첫 화면에 비밀번호 칸이 있으면 `<IRIS_HOME>/access-token` 값을 넣고 Enter). 스크립트는 네 임시 폴더에 둔다. 그 폴더의 파일은 고치거나 지우지 않는다.
- 서버: 새 임시 폴더를 `IRIS_HOME`으로 하고 `sqlite3 /private/tmp/claude-501/-Users-othels-github/725ea7a7-bde4-4d7b-8d7c-2c1ad374b541/scratchpad/verify-home/iris.db ".backup <새 IRIS_HOME>/iris.db"`로 자료를 복사한다(원본은 읽기만). 그 DB에는 모델이 빈 프로필 `r-codex`(codex)와 `w-claude`(claude, `claude-opus-5-5`), 대화 `s_qr7sqbj5`가 있다. `npm run build:web` 뒤 `IRIS_HOME=<임시> node bin/iris.mjs serve --port <4747이 아닌 빈 포트> --no-engine`. `r-codex` 대화는 웹 화면에서 새 대화를 열어 프로필을 `r-codex`로 고르고 만들거나 `POST /api/sessions`(웹 출처 머리글 필요)로 만든다 — **메시지는 보내지 않는다**(실제 모델을 부르지 않는다). 끝나면 서버를 반드시 끈다.
- 고치기 전 · 뒤, 1280×900과 390×844에서 `r-codex` 대화와 `s_qr7sqbj5`의 머리줄을 찍는다. 고치기 전 `r-codex` 머리줄의 글에 "null"이 있음을 먼저 보고, 고친 뒤 "기본 모델"이 있고 "null"이 없음을 본다(`document.body.innerText`). `s_qr7sqbj5`의 머리줄은 전후가 같다.

## 끝난 상태 (작업자가 스스로 확인)
- `git grep -n '\${d.model}' -- web/src src/cli` 결과가 0줄이다.
- 위 두 시험이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `npm run build:web`, `npm test`가 통과한다.
- 390 · 1280 스크린샷에서 `r-codex` 대화의 머리줄에 "기본 모델"이 보이고, 모델이 있는 대화의 머리줄은 전과 같다.
- 바뀐 파일은 `web/src/chatSettings.ts`, `web/src/pages/Chat.tsx`, `src/cli/main.ts`, 시험 파일, 이 지시서 사본뿐이다.

## 보고에 적을 것
- 새 함수 이름과 자리(뒤 작업 c3 · c5가 이 함수를 고친다).
- 먼저 떨어진 시험 이름, 돌린 명령과 결과 수.
- 스크린샷 경로(전후 · 390 · 1280).
- 위 "관찰"의 `loop.ts` · `system.ts` 말고도 빈 모델이 그대로 찍히는 곳을 찾았으면 그 목록(고치지 않음).
