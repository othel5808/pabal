# 작업 t_d1c8fj41: [대화] 한도 표를 "AI 계정" 화면으로 옮기기 — Claude 5시간 · 7일 창을 계정 화면 한곳에서

## 무슨 일 (2026-12-04)
계정의 쓴 양과 남은 양이 두 화면에 갈라져 있다. "구성 > AI 계정" 화면은 계정 상태와 사용량(오늘 · 7일 · 30일)을 보이고, Claude 계정의 5시간 · 7일 창 사용률과 초기화 시각은 "기록 > 시스템" 화면 중간의 "계정별 작업 실행 사용량" 표에만 있다. 게다가 AI 계정 화면의 "공급자가 알려 준 남은 한도" 칸은 Claude 계정에서 "알려 주지 않음"이라고 나와, 시스템 화면의 표(관측 46% 등)와 서로 어긋나 보인다.

이 작업은 대화 화면의 모델 · 계정 작업(c1 ~ c6) 가운데 마지막이다. **웹 화면만**: 시스템 화면의 그 표를 AI 계정 화면으로 옮기고, 두 칸이 어긋나 보이지 않게 한다.

## 사용자가 정한 것
에이전트가 사용자에게 올린 추천(원문 그대로):
> - 모델: 설정 줄에 모델 칸을 따로 두고 기본값은 프로필의 모델로 합니다. 첫 메시지 뒤에도 바꿀 수 있게 합니다.
> - 계정 · 한도: 대화 머리줄에 "계정 이름 · 5시간 창 몇 % · 초기화 시각" 한 줄을 둡니다. 남은 양을 모르는 계정은 "쓴 양만 앎"이라고 적습니다. AI 계정 화면에 시스템 화면의 한도 표를 옮겨 한곳에서 보게 합니다.
> (함께 올린다고 한 것) 머리줄 "null" 고치기 — 모델 칸이 빈 프로필로 만든 대화의 머리줄에 글자 그대로 "null"이 찍힌다.

사용자의 답(2026-12-04): "승인하고 추천 대로 작업 진행해줘"

이 작업이 맡는 것은 둘째 줄의 마지막 문장("AI 계정 화면에 시스템 화면의 한도 표를 옮겨 한곳에서 보게 합니다")이다. **시스템 화면에서 그 표를 뺄지 남길지, 어긋나 보이는 칸을 어떻게 맞출지는 사용자가 정하지 않았다** — 아래 "[에이전트] 판단"에 적었다.

## 확인한 사실 (`planner-next` `48332b3`의 코드 — c1 ~ c5가 반영되기 전)
- 시스템 화면의 표: `web/src/pages/Others.tsx:304-362` `AccountRunUsage` — `Block title="계정별 작업 실행 사용량"`(설명 `hint` `:356`, 기간 고르기 `Pick` 5h · 24h · 7d `:357`), `GET /api/accounts/run-usage?since=…`(`:306`), 칸 다섯: 계정(이름 · 실행기 · 실행 수) · 환산 비용 · 창 사용률(Claude 관측은 `ObservedWindow`, 없으면 어림값 · 안내) · 토큰 · 가장 많이 쓴 실행. 같은 파일의 `fmtHM`(`:285-290`)과 `ObservedWindow`(`:293-302`)를 쓴다. 놓인 자리: `SystemPage`의 "실행 중인 버전" 다음(`:421`). 이 표는 좁은 폭 처리(`narrowColumns`)를 하지 않는다 — 칸 다섯을 그대로 쓴다(`:359`).
- 서버 쪽: `GET /api/accounts/run-usage` → `src/core/usage.ts:236-272` `runUsageByAccount`(`limits`는 `accountCliLimits` — 초기화 전 관측만, `:268`). 이 작업에서 바꿀 것이 없다.
- AI 계정 화면: `web/src/pages/Accounts.tsx:111-302` `AccountsPage` — 계정 표(좁은 폭은 `narrowColumns`, `:240-259`), 그 아래 `Block title="사용량"`(`:260-274`, `GET /api/accounts/usage`). 사용량 표의 마지막 칸 "공급자가 알려 준 남은 한도"(`:156`)는 `limitsCell`(`:143-149`) — `u.limits`(native OpenAI 호환 공급자의 응답 머리글로 쌓인 `account_limits`, `src/core/usage.ts:160,167`)가 없으면 **실행기와 상관없이** `알려 주지 않음`. Claude CLI 계정에는 이 값이 생기지 않으므로 늘 "알려 주지 않음"이다. 좁은 폭에서는 계정 칸 하나에 다른 칸을 머리글과 함께 줄로 붙인다(`usageLine`, `:159-164,261-272`).
- 화면 부품 · 도구: `Block` · `Pick` · `narrowColumns` · `useNarrow` · `COST_NOTE` · `fmtTokens`(`web/src/ui.tsx`). c5가 `fmtHM`을 `ui.tsx`로 옮겼다(그 보고를 본다).
- 메뉴: "구성 > AI 계정"(`web/src/App.tsx:122`, `#/accounts`), "기록 > 시스템"(`App.tsx:133`, `#/system`).
- 웹 화면의 시험 틀은 없다. 이 작업에는 순수 함수로 뗄 판단이 거의 없다(아래 "테스트").
- **작업자가 먼저 확인할 것**: c5가 반영된 코드에서 `fmtHM`의 자리. `ObservedWindow`를 다른 곳에서 쓰는지(`git grep -n ObservedWindow -- web/src`). 이 지시서와 다르면 코드를 따르고 보고에 적는다.

## 고칠 것
1. **옮기기**: `AccountRunUsage`와 `ObservedWindow`를 `Others.tsx`에서 `Accounts.tsx`로 옮긴다(글 · 칸 · 기간 고르기 · 설명은 그대로). AI 계정 화면에서 놓는 자리: "사용량" 블록 바로 아래.
2. **좁은 폭**: 옮긴 표에 같은 화면의 "사용량" 표와 같은 방식(`narrowColumns` + 이미 있는 `isNarrow`, 숨긴 칸의 내용은 남는 칸 안에 머리글과 함께 줄로)으로 390px 처리를 한다 — AI 계정 화면은 좁은 폭을 처리하는 화면이므로, 옮긴 표만 넘치면 안 된다. 1280에서는 칸 · 순서가 옮기기 전과 같다.
3. **시스템 화면**: 표가 있던 자리(`SystemPage`의 "실행 중인 버전" 다음)에 안내 한 줄 — "계정별 작업 실행 사용량과 한도 창 사용률은 AI 계정 화면으로 옮겼습니다"와 `#/accounts`로 가는 `Link`. 같은 화면의 다른 블록은 그대로.
4. **어긋나 보이는 칸 맞추기**: 사용량 표의 "공급자가 알려 준 남은 한도" 칸에서, 값이 없는 계정의 글을 실행기에 따라 나눈다.
   - native: 지금처럼 `알려 주지 않음`.
   - claude: `응답 머리글로는 알려 주지 않음 — 5시간 · 7일 창은 아래 "계정별 작업 실행 사용량"의 창 사용률`.
   - codex · agy (그 밖의 CLI 실행기): `CLI가 남은 양을 알려 주지 않음 — 쓴 양만 앎`.
   값이 있는 계정(native + 머리글)의 표시는 바꾸지 않는다. 좁은 폭의 같은 칸(`usageLine`)도 같은 글을 쓴다.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- **시스템 화면에서 표를 빼고 그 자리에 안내 한 줄.** 두 화면에 같은 표를 두면 고칠 곳이 둘이 되고 다시 갈라진다. 빼기만 하면 그 화면에서 찾던 사람이 잃은 줄 안다 — 안내 한 줄로 어디로 갔는지 보인다. 가장 덜 놀라운 쪽으로 본다.
- **표 전체(환산 비용 · 토큰 · 가장 많이 쓴 실행 포함)를 옮긴다.** "한도 표"의 창 사용률 칸만 떼어 옮기면 한 표가 두 화면으로 쪼개진다. 표 하나가 계정별 작업 실행의 쓴 양과 창 사용률을 함께 보이므로 통째로 옮긴다. 제목 · 설명 글은 고치지 않는다.
- **어긋남은 글로만 맞춘다.** "공급자가 알려 준 남은 한도" 칸에 Claude 관측 %를 직접 넣으려면 `/api/accounts/usage`(서버)를 바꿔야 한다. 같은 화면 바로 아래 표에 그 값이 있으므로, 칸 글이 그리로 가리키게만 한다. 서버를 바꾸지 않는다.
- **놓는 자리는 "사용량" 블록 바로 아래.** 계정 표 → 사용량 → 창 사용률 순으로, 위에서 아래로 "어떤 계정 → 얼마 썼나 → 얼마 남았나".

## 하지 않을 것
- 서버 · API(`/api/accounts/usage`, `/api/accounts/run-usage`)를 바꾸지 않는다.
- 옮긴 표의 칸 · 글 · 셈(어림값 · 관측 · 기간)을 바꾸지 않는다(좁은 폭 처리와 위치만). 사용량 표의 다른 칸, 계정 표, 계정 편집 대화상자를 바꾸지 않는다.
- 시스템 화면의 다른 블록(실행 중인 버전 · 엔진 설정 등)을 바꾸지 않는다.
- 대화 화면(c3 · c5의 몫)을 손대지 않는다. CLI(`iris usage --accounts`, `iris account usage`)를 바꾸지 않는다.
- 계정의 실제 ID(메일 주소일 수 있다) · 토큰을 새로 싣지 않는다(옮기는 표는 지금처럼 계정 이름만 보인다).
- 날 `<div>` · 직접 쓴 색 · px 값을 새로 들이지 않는다(칸 너비는 `pixel()` · `proportional()`만). Astryx 부품과 기존 화면의 짜임을 따른다.
- 새 npm 패키지를 더하지 않는다(Playwright를 저장소에 넣지 않는다).
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 쓰지 않는다. AI 공급자의 키 · 토큰을 Iris가 저장하거나 다른 도구의 자격 증명을 가져오는 코드를 쓰지 않는다.
- 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다. 범위 밖 화면 · 파일을 다듬지 않는다.

## 테스트 (먼저 실패를 본다)
- 이 작업은 화면 옮기기와 글 바꾸기라 순수 함수 시험을 새로 쓸 판단이 거의 없다. "남은 한도" 칸의 실행기별 글을 순수 함수로 떼었으면(예: 실행기와 값으로 글을 고르는 함수) 그 함수의 시험을 먼저 쓰고 실패를 본다 — 떼지 않았으면 쓰지 않아도 된다(보고에 적는다).
- `npm run typecheck`, `npm run build:web`. 끝내기 전에 전체 `npm test` 한 번(웹만 고쳐도 시험이 웹 순수 모듈을 가져온다).

### 화면 확인 (먼저 실패를 본다 — `docs/tasks/x24-narrow-screen-layout.md`의 "확인"과 같은 방식)
- Playwright는 저장소에 없다. `/private/tmp/claude-501/-Users-othels-github/725ea7a7-bde4-4d7b-8d7c-2c1ad374b541/scratchpad/webcheck/node_modules/playwright`를 `NODE_PATH`로 쓰고, 그 폴더의 `check5.js`(넘침 · `scrollWidth` 재기) · `chatmodel.js`(AI 계정 · 시스템 화면 찍기)의 방식을 따른다(`EXE=/Users/othels/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell`, 첫 화면에 비밀번호 칸이 있으면 `<IRIS_HOME>/access-token` 값을 넣고 Enter). 스크립트는 네 임시 폴더에 둔다. 그 폴더의 파일은 고치거나 지우지 않는다.
- 서버: 새 임시 `IRIS_HOME`에 `sqlite3 /private/tmp/claude-501/-Users-othels-github/725ea7a7-bde4-4d7b-8d7c-2c1ad374b541/scratchpad/verify-home/iris.db ".backup <새 IRIS_HOME>/iris.db"`(원본은 읽기만). 그 DB에 claude 계정 `claude-a`(창 관측 행 있음 — 초기화가 지났으면 임시 DB에만 초기화가 앞으로인 관측을 넣는다)와 codex 계정 `codex`가 있다. 표가 비면 넘침을 볼 수 없으니, 작업 실행 기록이 없으면 임시 DB에만 `runs` 행 몇 개를 넣거나 가짜 실행기로 작업 하나를 돌린다(어떻게 채웠는지 보고에). `npm run build:web` 뒤 `IRIS_HOME=<임시> node bin/iris.mjs serve --port <4747이 아닌 빈 포트> --no-engine`. 끝나면 서버를 반드시 끈다.
- **고치기 전**(1280 · 390): `#/accounts`에 "계정별 작업 실행 사용량"이 없고 Claude 계정의 "공급자가 알려 준 남은 한도"가 `알려 주지 않음`, `#/system`에 표가 있음을 먼저 본다. 390에서 `#/system`의 그 표 스크롤 영역의 `scrollWidth` · `clientWidth`를 잰다(옮긴 뒤와 견주려고).
- **고친 뒤**:
  - 1280: `#/accounts`에 표가 "사용량" 아래에 있고, 칸 · 글이 옮기기 전 시스템 화면의 표와 같다(스크린샷 견주기). 기간 고르기(5h · 24h · 7d)가 된다. Claude 계정의 "남은 한도" 칸이 아래 표를 가리키는 글, codex는 "쓴 양만 앎" 글.
  - 390: `#/accounts`에서 옮긴 표의 스크롤 영역 `scrollWidth <= clientWidth`, 화면 오른쪽 끝(390)을 넘는 단추 · 링크 · 고르기가 없다(`check5.js`의 `clipped` 방식). 1280에서 보이던 정보가 390에서도 모두 보인다.
  - `#/system`: 표가 없고 그 자리에 안내 한 줄과 링크, 링크를 누르면 `#/accounts`. 다른 블록은 전후 같다.

## 끝난 상태 (작업자가 스스로 확인)
- `git grep -n "function AccountRunUsage\|function ObservedWindow" -- web/src`가 `web/src/pages/Accounts.tsx`만 가리킨다.
- `npm run typecheck`, `npm run build:web`, `npm test`가 통과한다.
- 390에서 `#/accounts` 넘치는 요소 0개, 옮긴 표 `scrollWidth <= clientWidth`(잰 값을 보고에). 1280 전후 스크린샷에서 옮긴 표의 내용이 같다.
- `git diff --stat`에 `src/` 아래 파일이 없다(`web/src/pages/Accounts.tsx`, `web/src/pages/Others.tsx`, 필요하면 `web/src/ui.tsx`, 이 지시서 사본).

## 보고에 적을 것
- 옮긴 것(함수 · 자리)과 시스템 화면에 남긴 안내 글.
- 좁은 폭에서 숨긴 칸과 그 내용을 붙인 곳의 표.
- "남은 한도" 칸의 실행기별 글(표로).
- 고치기 전 · 뒤 잰 값(`scrollWidth` · `clientWidth`, 넘친 요소 수)과 스크린샷 경로(390 · 1280, `#/accounts` · `#/system`).
- 임시 홈에 채운 자료와 방법.
- 다음 일 후보(만들지 않음): CLI `iris account usage`와 `iris usage --accounts`도 한 명령으로 모을지.
