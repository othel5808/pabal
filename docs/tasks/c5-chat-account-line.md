# 작업 t_4ef0h89r: [대화] 웹 대화 머리줄에 "계정 이름 · 5시간 창 몇 % · 초기화 시각" 한 줄

## 무슨 일 (2026-12-04)
대화 화면(머리줄 · 옆 목록 · 입력칸 근처) 어디에도 이 대화가 쓰는 AI 계정과 그 계정의 남은 양이 보이지 않는다. 머리줄에는 토큰 수(입력/출력)만 있다.

이 작업은 대화 화면의 모델 · 계정 작업(c1 ~ c6) 가운데 다섯째다. 앞 작업 c4가 `GET /api/sessions/:id` 응답에 `account`(이 대화의 계정, 상태, 한도)를 실었다. 이 작업은 **그것을 대화 머리줄에 한 줄로 그린다.**

## 사용자가 정한 것
에이전트가 사용자에게 올린 추천(원문 그대로):
> - 모델: 설정 줄에 모델 칸을 따로 두고 기본값은 프로필의 모델로 합니다. 첫 메시지 뒤에도 바꿀 수 있게 합니다.
> - 계정 · 한도: 대화 머리줄에 "계정 이름 · 5시간 창 몇 % · 초기화 시각" 한 줄을 둡니다. 남은 양을 모르는 계정은 "쓴 양만 앎"이라고 적습니다. AI 계정 화면에 시스템 화면의 한도 표를 옮겨 한곳에서 보게 합니다.
> (함께 올린다고 한 것) 머리줄 "null" 고치기 — 모델 칸이 빈 프로필로 만든 대화의 머리줄에 글자 그대로 "null"이 찍힌다.

사용자의 답(2026-12-04): "승인하고 추천 대로 작업 진행해줘"

이 작업이 맡는 것은 둘째 줄의 앞 두 문장("대화 머리줄에 … 한 줄", "남은 양을 모르는 계정은 '쓴 양만 앎'")이다. 그 밖의 경우(관측이 아직 없음, 계정이 막힘, 계정 지정이 없음, 7일 창을 어디에 둘지 등)의 글은 사용자가 정하지 않았다 — 아래 "[에이전트] 판단"에 적었다.

## 확인한 사실 (`planner-next` `48332b3`의 코드 — c1 ~ c4가 반영되기 전)
- 머리줄: `web/src/pages/Chat.tsx:769-791` `LayoutHeader` — `HStack` 안에 `StackItem size="fill"`(제목 `Heading level={2} maxLines={1}` + 둘째 줄 `Text type="supporting" color="secondary" maxLines={1}`, `:772-779`), 상태 점과 글(`:781-786`), 내보내기 · 보드 단추(`:787-788`). 둘째 줄 글은 c1이 순수 함수로 뗐다(그 이름은 c1 보고).
- 상태 표: 대화 상태 `waiting_account`는 "계정 대기"(`Chat.tsx:47-53` `STATUS`), 본문 위 배너 "계정을 기다리는 중입니다" + `status_reason`(`:450`). 계정 상태 이름표 `ACCOUNT_STATE`(`web/src/ui.tsx:34-38`: `limited` 한도 대기 · `auth_blocked` 인증 막힘 · `probe` 시험 중, Badge 변형 포함).
- 시각 글: 시스템 화면 안의 `fmtHM(ms)`(`web/src/pages/Others.tsx:285-290` — 오늘이면 `14:32`, 아니면 `12. 05. 14:32`. 파일 안 함수, 내보내지 않음). 공통 `fmtClock`(`ui.tsx:51`).
- 창 사용률을 그리는 앞선 예: `Others.tsx:293-302` `ObservedWindow` — `Math.round(obs.utilization * 100)`%, `status`가 `allowed_warning`이면 "경고"(warning), `rejected`면 "한도"(error), 글 `CLI 관측 · <봄> · <초기화>`.
- AI 계정 화면은 `#/accounts`(`web/src/App.tsx:122` 메뉴 "AI 계정", `:145`)이고, 거기 "사용량" 표가 계정별 쓴 양(오늘 · 7일 · 30일)을 보인다(`web/src/pages/Accounts.tsx:150-157,260-274`).
- 화면 없는 시험은 순수 모듈로 한다(`test/chat-settings-row.test.ts`가 `web/src/chatSettings.ts`를 시험한다). `.tsx`(Astryx를 가져오는 파일)는 `node --test`로 가져오지 않는다.
- **작업자가 먼저 확인할 것**: c4가 반영된 코드에서 `account`의 실제 모양(키 이름, `source`, `state`, `limits.kind` 값들 — c4 보고). 이 지시서와 다르면 코드를 따르고 보고에 적는다. c4의 결과가 없으면 지어내지 말고 멈추고 보고한다.

## 고칠 것
1. **순수 함수** — `web/src/chatSettings.ts`(또는 같은 성격의 새 순수 모듈)에 계정 한 줄을 만드는 함수(예: `accountLineView(account, fmt)`). 시각 글은 인자로 받은 함수(`fmt`)로 만든다 — 시험이 시간대에 기대지 않게. 돌려주는 것: 보일 글, 상태 배지(없으면 `null`, 있으면 이름표와 변형), 글의 강조(보통 / 경고 / 오류), 자세히(툴팁에 넣을 글).
   - 관측 있음(`observed`): `<계정 이름> · 5시간 창 <n>% · <초기화 시각> 초기화`. 5시간 창이 없고 7일 창만 있으면 `<계정 이름> · 7일 창 <n>% · <초기화 시각> 초기화`. 창 `status`가 `allowed_warning`이면 경고, `rejected`면 오류 강조. 자세히: 두 창의 %, 초기화 시각, "CLI 관측 · <관측 시각>에 봄(마지막 응답 때의 값)".
   - 관측 없음(`not_observed`): `<계정 이름> · 한도 관측 전(응답이 오면 보임)`.
   - 공급자 머리글(`provider`): `<계정 이름> · 남은 요청 <n>/<m> · 남은 토큰 <n>/<m>`(없는 값은 빼고).
   - 모름(`unknown`): `<계정 이름> · 쓴 양만 앎`. 자세히: "이 실행기는 남은 양을 알려 주지 않습니다. 쓴 양은 AI 계정 화면에서 봅니다."
   - 계정 없음(`account: null`): `계정 지정 없음 · CLI 기본 로그인`.
   - 상태(`state`): `limited` → 배지 "한도 대기"(+ `release_at`이 있으면 `<시각> 이후`), `auth_blocked` → 배지 "인증 막힘", `probe` → 배지 "시험 중". 이름표 · 변형은 `ACCOUNT_STATE`와 같은 말을 쓴다(순수 모듈에서 `ui.tsx`를 가져올 수 없으면 같은 낱말을 그 모듈에 두고 보고에 적는다).
   - `source: 'profile'`(아직 호출 전)이면 자세히에 "아직 이 대화로 부른 적이 없어 프로필의 기본 계정을 보입니다".
2. **화면** `web/src/pages/Chat.tsx`의 머리줄: 둘째 줄 아래에 셋째 줄로 계정 한 줄을 둔다. 줄 전체는 `#/accounts`로 가는 `Link`(쓴 양 · 창 표가 거기 있다)이고 한 줄을 넘지 않는다(`maxLines={1}` 같은 기존 방식 — 잘리면 툴팁). 상태 배지가 있으면 그 줄 앞에 `Badge`. 자세히는 `InfoTip` 하나. 대화에 `account` 키가 없으면(옛 응답) 줄을 그리지 않는다.
3. **시각 글**: `Others.tsx`의 `fmtHM`을 `web/src/ui.tsx`로 옮겨 내보내고(본문 그대로), `Others.tsx`는 그것을 가져다 쓴다. 머리줄은 같은 함수를 순수 함수에 넘긴다. (다음 작업 c6가 시스템 화면의 표를 옮길 때도 이것을 쓴다.)

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- **7일 창은 줄에 넣지 않고 자세히(툴팁)에 둔다.** 추천 원문의 한 줄은 "계정 이름 · 5시간 창 몇 % · 초기화 시각"이다. 390px에서 한 줄을 지키려면 짧아야 한다. 5시간 창 관측이 없을 때만 7일 창을 줄에 쓴다.
- **"쓴 양만 앎"에는 숫자를 붙이지 않는다.** 줄 전체를 AI 계정 화면으로 가는 링크로 해서, 쓴 양은 거기서 본다(c4가 응답에 쓴 양을 싣지 않았다).
- **관측 없음 · 계정 없음 · 공급자 머리글 · 상태의 글**은 위와 같이 정한다. "관측 전"과 "모름"을 나눈 까닭: Claude 계정은 응답이 오면 퍼센트가 보이게 되는 계정이고, Codex · agy는 영영 안 보인다 — 둘을 같은 말로 쓰면 사용자가 기다려야 할지 알 수 없다.
- **자리**: 머리줄 셋째 줄. 설정 줄(입력칸 위)에 두지 않는 까닭: 설정 줄은 "바꿀 수 있는 것"의 줄이고, 계정은 바꾸는 칸이 아니다. 추천 원문도 "대화 머리줄".
- **`fmtHM`을 `ui.tsx`로 옮기기**: 같은 시각 글을 두 화면이 쓰게 되므로 한곳에 둔다(본문은 고치지 않는다). 범위 밖 파일(`Others.tsx`)은 가져오는 줄만 바뀐다.

## 하지 않을 것
- 서버 · API를 바꾸지 않는다(c4의 몫). 바꿔야 할 까닭을 찾으면 멈추고 보고한다.
- 새로 재지 않는다: 화면이 계정 상태 · 한도를 다른 API로 더 읽지 않는다(`account` 하나로 그린다).
- 머리줄의 다른 조각(제목, 둘째 줄, 상태 점, 단추)의 글 · 순서를 바꾸지 않는다. "계정 대기" 배너를 바꾸지 않는다. 설정 줄을 바꾸지 않는다.
- AI 계정 · 시스템 화면의 표를 옮기거나 고치지 않는다(c6의 몫). `Others.tsx`는 `fmtHM`을 가져오는 줄만.
- 계정의 실제 ID(메일 주소일 수 있는 `identity`) · 로그인 폴더 · 키 이름 · 토큰을 화면에 싣지 않는다. 계정은 Iris 안의 이름으로만.
- 날 `<div>` · 직접 쓴 색 · px 값을 새로 들이지 않는다. Astryx 부품(`Text` · `Link` · `Badge` · `InfoTip` · `HStack` · `StackItem`)과 기존 머리줄의 짜임을 따른다.
- 새 npm 패키지를 더하지 않는다(Playwright를 저장소에 넣지 않는다).
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 쓰지 않는다. AI 공급자의 키 · 토큰을 Iris가 저장하거나 다른 도구의 자격 증명을 가져오는 코드를 쓰지 않는다.
- 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다. 범위 밖 화면 · 파일을 다듬지 않는다.

## 테스트 (먼저 실패를 본다)
- **순수 함수(먼저 실패)** `test/chat-settings-row.test.ts`(또는 새 모듈의 시험 파일)에, 고정한 시각과 시험용 `fmt`(예: `ms => 'T' + ms`)로:
  - `observed` 5시간 46%(`utilization: 0.46`) → 글이 `claude-a · 5시간 창 46% · T<초기화> 초기화`, 자세히에 7일 창 %. 5시간 없음 · 7일만 → 7일 창 글. `status: 'rejected'` → 오류 강조, `'allowed_warning'` → 경고.
  - `not_observed` → `… · 한도 관측 전(응답이 오면 보임)`. `unknown` → `codex · 쓴 양만 앎`. `provider` → 남은 요청 · 토큰(없는 값은 빠짐). `null` → `계정 지정 없음 · CLI 기본 로그인`.
  - `state: limited`(`release_at` 있음) → 배지 "한도 대기"와 `T<해제> 이후`. `auth_blocked` → "인증 막힘".
  - 계정 이름 말고 다른 계정 값(예: 지어낸 메일 주소를 `identity`에 넣은 객체를 주어도)이 글에 나오지 않는다.
- 기존 시험이 그대로 통과한다(`chat-settings-row`, `chat-draft`).
- 고친 곳의 시험 파일만 직접 돌린다. `npm run typecheck`, `npm run build:web`. 끝내기 전에 전체 `npm test` 한 번.

### 화면 확인 (웹 화면은 저장소에 화면 시험 틀이 없다 — `docs/tasks/x24-narrow-screen-layout.md`의 "확인"과 같은 방식)
- Playwright는 저장소에 없다. `/private/tmp/claude-501/-Users-othels-github/725ea7a7-bde4-4d7b-8d7c-2c1ad374b541/scratchpad/webcheck/node_modules/playwright`를 `NODE_PATH`로 쓰고, 그 폴더의 `check5.js`(넘침 재기) · `chatmodel.js`(대화 화면 찍기)의 방식을 따른다(`EXE=/Users/othels/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell`, 첫 화면에 비밀번호 칸이 있으면 `<IRIS_HOME>/access-token` 값을 넣고 Enter). 스크립트는 네 임시 폴더에 둔다. 그 폴더의 파일은 고치거나 지우지 않는다.
- 서버: 새 임시 `IRIS_HOME`에 `sqlite3 /private/tmp/claude-501/-Users-othels-github/725ea7a7-bde4-4d7b-8d7c-2c1ad374b541/scratchpad/verify-home/iris.db ".backup <새 IRIS_HOME>/iris.db"`(원본은 읽기만). 그 DB의 claude 계정 `claude-a`(대화 `s_qr7sqbj5`의 프로필 `w-claude`가 쓴다)와 codex 계정 `codex`(프로필 `r-codex`)를 쓴다. 여러 경우를 보이려고 **임시 홈의 DB에만** 자료를 넣는다: `account_cli_limits`에 초기화가 앞으로인 관측(5시간 · 7일), `account_states`에 `limited` 한 줄(보고 나서 지운다), `r-codex` 대화 하나(메시지 없이). 넣은 방법(SQL 또는 `node -e`로 `recordRateLimits` · `setAccountState` 부르기)을 보고에 적는다. `npm run build:web` 뒤 `IRIS_HOME=<임시> node bin/iris.mjs serve --port <4747이 아닌 빈 포트> --no-engine`. **메시지는 보내지 않는다.** 끝나면 서버를 반드시 끈다.
- 고치기 전에 `#/chat/s_qr7sqbj5` 머리줄에 계정 줄이 없음을 먼저 본다(1280 · 390 스크린샷).
- 고친 뒤 1280×900과 390×844 둘 다에서 찍는다: claude 대화(관측 있음), 같은 대화의 관측을 지운 모습(관측 전), 한도 대기 상태, codex 대화("쓴 양만 앎"). 계정 줄을 누르면 `#/accounts`로 간다.
- 390에서: 화면 오른쪽 끝(390)을 넘는 단추 · 링크(`button, a`)가 없고(`check5.js`의 `clipped` 재기 방식), 계정 줄이 한 줄 높이다. 1280에서: 머리줄의 다른 조각이 전후로 같다.

## 끝난 상태 (작업자가 스스로 확인)
- 순수 함수 시험이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `npm run build:web`, `npm test`가 통과한다.
- 위 네 경우의 스크린샷(390 · 1280)이 있고, 390에서 넘치는 요소 0개, 계정 줄이 한 줄이다(잰 높이를 보고에).
- `git diff --stat`에 `src/` 아래 파일이 없다. `Others.tsx`의 바뀐 줄은 `fmtHM`을 옮긴 것과 가져오는 줄뿐이다.
- 화면에 계정의 실제 ID · 로그인 폴더가 보이지 않는다(`document.body.innerText`에 임시 DB 계정의 `identity` · `config_dir` 값이 없음 — 그 값이 비어 있으면 그렇다고 적는다).

## 보고에 적을 것
- 순수 함수 이름 · 자리, 경우별 글(표로).
- 임시 홈에 넣은 자료와 방법, 스크린샷 경로, 390 잰 값.
- "작업자가 먼저 확인할 것"(c4의 실제 응답 모양)과 이 지시서와 다르게 한 것.
- 다음 일 후보(만들지 않음): `iris chat` 머리줄에 같은 줄.
