# 작업 t_dq0azvhe: [화면] 웹 확인함 · 작업 화면에 처리자를 "사용자 / 에이전트 / 에이전트(사용자 말 옮김)"로 보이기

## 무슨 일 (2026-12-04)
앞 작업 a1 · a2가 확인 요청의 처리자를 셋으로 가려 저장하고(a1: `resolver` · `resolver_label`, 옮긴 말 열, 이벤트 `data.by`) 지시문에 가려 실었다(a2: 옮긴 말 덩어리). 웹 화면은 아직 처리자를 actor 문자열 그대로(`ext-agent:cli`, `user:cli`) 찍는다. 사람이 화면에서 "이건 내가 했나, 에이전트가 했나"를 바로 읽게 한다.

처리자 기록 작업(a1 ~ a4)의 셋째다. **a1 · a2가 합쳐진 뒤에 시작한다.** 필드 이름은 a1 · a2 보고(그리고 `docs/tasks/a1-actor-default-record.md` · `a2-actor-relay-prompt.md`)를 따른다.

이 지시서에서 **에이전트**는 사용자를 대신해 CLI로 Iris를 부리는 AI 세션이다(큐의 작업자 · 검토자, Iris 안의 대화 에이전트와 다르다).

## 사용자가 정한 것
> "추가로 승인 부분도 사용자가 한건지 에이전트가 한건지 구분이 안가는 부분도 수정 해줘. 또한 실제로 이걸 배포했을 때도 문제 생기지 않게 기본 지침에 에이전트 승인일 경우 에이전트 승인이 되도록 해주고"

## 확인한 사실 (`planner-next` `ad6d5cb`, a1 · a2 전)
- 확인함의 처리된 요청: `web/src/pages/Inbox.tsx:386-396` `Resolved` — `처리됨: {선택 이름} · {item.resolved_by}` 뒤에 메모. 메모가 있을 때만 `AuthorBadge`(379 ~ 384행: `agent` → "에이전트", `user` → "사용자", 그 밖 → 없음)를 붙인다. 이 컴포넌트는 작업 화면 등 다른 곳에서도 쓰인다(`export`).
- 작업 화면 "기록" 탭: `web/src/pages/Tasks.tsx:537-543` `HistoryTab` — `누가` 칸에 `e.actor`를 그대로 찍는다. 행의 `data`는 이미 펼쳐져 온다(`src/core/tasks.ts:271`).
- 작업 화면 "다음 작업 실행에 실릴 …" 묶음: `Tasks.tsx:438-446` — `next_run.decisions`를 모두 `AuthorBadge author="user"` + "사용자 결정" 배지로 보인다. a2 뒤에는 이 목록에 옮긴 말도 들어온다.
- 웹 화면 코드의 순수 함수는 `web/src/*.ts`에 두고 `test/*.test.ts`가 직접 불러 시험한다(예: `test/chat-settings-row.test.ts`가 `web/src/chatSettings.ts`를 부른다).
- 웹에서 처리하면 늘 `user:web`이다(`src/server/server.ts:111`). 바꿀 것 없다.

## 고칠 것
1. `web/src/`에 작은 순수 모듈(예: `actors.ts`)을 둔다.
   - 처리자 표시: 서버가 준 `resolver_label`이 있으면 그것을, 없으면(예전 응답) actor 문자열에서 만든다 — `user:web` → `사용자(웹)`, `user:cli` → `사용자(CLI)`, `user:discord:…` → `사용자(Discord)`, `ext-agent:` · `operator:` → `에이전트`, 그 밖 → 그대로.
   - 기록 탭의 `누가` 글: 위 규칙 + `inbox.resolved` 이벤트의 `data.by === 'relay'`면 `에이전트(사용자 말 옮김)`. 원문은 기록 탭 `무엇을 · 왜` 칸의 메시지에 이미 있다(a1이 붙임).
2. `Inbox.tsx` `Resolved`: `· {item.resolved_by}` 자리에 `· 처리: <처리자 표시>`. 처리자가 에이전트 · 옮김이면 메모가 없어도 배지를 보인다 — `에이전트` 배지, 옮김이면 `에이전트가 옮김` 배지와 사용자 말 원문(따옴표). 메모 배지(`AuthorBadge`)의 지금 뜻(메모 글쓴이)은 그대로.
3. `Tasks.tsx` `HistoryTab`: `누가` 칸을 위 1의 글로. actor 원문은 칸의 `title`(마우스를 올리면 보이는 글)로 남긴다.
4. `Tasks.tsx` 다음 실행 묶음: `next_run.decisions` 가운데 옮긴 말은 "사용자 결정 · 에이전트가 옮김" 배지로 가른다(a2 보고의 가르는 법을 따른다).

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- 표시 글은 `사용자(웹)` · `사용자(CLI)` · `에이전트` · `에이전트(사용자 말 옮김: "…")` — CLI(a1)와 같은 말.
- 배지 색은 지금 쓰는 것을 따른다: 에이전트 `warning`, 사용자 `info`. 옮김은 `warning`(에이전트가 넣은 것이므로).
- actor 원문은 지우지 않고 `title`로 남긴다(문제를 쫓을 때 필요).

## 하지 않을 것
- 서버 · 코어(`src/`)를 고치지 않는다. 필드가 모자라면 고치지 말고 보고에 적는다.
- 웹에서 처리할 때 처리자를 고르는 칸을 만들지 않는다(웹은 늘 사용자).
- 처리 권한을 막는 장치를 만들지 않는다. 지나간 기록을 고쳐 쓰지 않는다.
- 토큰 · 메일 주소 · 환경 변수 값을 화면에 싣지 않는다.
- 새 npm 패키지를 더하지 않는다(Playwright를 저장소에 넣지 않는다). 날 `<div>` · 색 · px 값을 새로 들이지 않는다. 범위 밖 화면을 다듬지 않는다.
- 기존 시험을 지우거나 느슨하게 고치지 않는다. "운영자"라는 낱말을 새로 쓰지 않는다.

## 테스트 (먼저 실패를 본다)
- 새 `test/actor-label.test.ts`(이름은 작업자가): 위 1의 두 함수를 `user:web` · `user:cli` · `user:discord:1` · `ext-agent:cli` · `operator:cli` · `supervisor:sup` · `engine` · `resolver_label`이 있는 행 · `data.by === 'relay'` 이벤트로 부른다. (모듈이 없어 먼저 떨어진다.)
- 돌리기: 그 시험 파일만 직접, `npm run typecheck`, `npm run build:web`. 끝내기 전에 전체 `npm test` 한 번.

### 화면 확인 (저장소에 화면 시험 틀이 없다 — `docs/tasks/x24-narrow-screen-layout.md`의 "확인"과 같은 방식)
- Playwright는 저장소에 없다. `/private/tmp/claude-501/-Users-othels-github/725ea7a7-bde4-4d7b-8d7c-2c1ad374b541/scratchpad/webcheck/node_modules/playwright`를 `NODE_PATH`로 쓰고, 그 폴더의 `check5.js`가 띄우는 방식을 따른다(`chromium.launch({ executablePath: process.env.EXE })`, `EXE=/Users/othels/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell`, 첫 화면에 비밀번호 칸이 있으면 `<IRIS_HOME>/access-token` 값을 넣고 Enter). 스크립트는 네 임시 폴더에 둔다. 그 폴더의 파일은 고치거나 지우지 않는다.
- 서버: 새 임시 폴더를 `IRIS_HOME`으로(운영 중인 `~/.iris`는 읽지도 쓰지도 않는다), `npm run build:web` 뒤 `IRIS_HOME=<임시> node bin/iris.mjs serve --port <4747이 아닌 빈 포트> --no-engine`. 같은 `IRIS_HOME`으로 CLI를 써서 확인 요청 셋을 처리해 둔다 — `--as user`, `--as agent`, `--on-behalf "시험용 사용자 말"`(요청은 `iris demo` 또는 시험의 `askUser`와 같은 방식으로 만든다. 실제 모델을 부르지 않는다). 끝나면 서버를 반드시 끈다.
- 1280×900과 390×844에서 확인함의 처리된 목록과 그 작업의 "기록" 탭을 찍는다. `document.body.innerText`에 `처리: 사용자(CLI)` · `처리: 에이전트` · `에이전트(사용자 말 옮김: "시험용 사용자 말")`이 있고 `ext-agent:cli`가 본문 글로는 없음을 본다.

## 끝난 상태 (작업자가 스스로 확인)
- 새 시험이 먼저 떨어졌고 지금 통과한다. `npm run typecheck`, `npm run build:web`, `npm test`가 통과한다.
- 390 · 1280 스크린샷에서 위 세 표시가 보인다.
- 바뀐 파일은 `web/src/` 새 모듈, `web/src/pages/Inbox.tsx`, `web/src/pages/Tasks.tsx`, 시험 파일, 이 지시서 사본뿐이다.

## 보고에 적을 것
- 새 모듈 · 함수 이름.
- 먼저 떨어진 시험 이름, 돌린 명령과 결과 수.
- 스크린샷 경로(390 · 1280, 확인함 · 기록 탭).
- 서버가 주는 필드가 모자라 화면에서 짐작한 곳이 있으면 그 목록.
