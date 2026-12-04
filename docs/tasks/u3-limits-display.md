# 작업 t_dws0202n: [기능] Codex · agy 한도를 표 · 대화 머리줄에 보이고, AI 계정 · `iris account usage`의 한도 칸 맞추기 (CLI · 웹)

## 무슨 일 (2026-12-04)
앞 작업(U1 · U2)으로 Claude · Codex · agy 세 실행기의 한도 사용률이 `account_cli_limits`에 같은 기준(사용률 `0 ~ 1`, `resets_at` 또는 미정 `null`, agy는 모델 묶음 `groups`)으로 저장되고, `accountUsage`(`cli_limits`) · `runUsageByAccount`(`limits`) · `sessionAccount`(`observed`/`not_observed` + `active_group`)에 실린다.

그런데 화면과 CLI에는 아직 옛 표시가 남아 있다:
- 웹 "AI 계정" 화면 가운데 표("사용량")의 "공급자가 알려 준 남은 한도" 칸은 Claude 계정조차 "응답 머리글로는 알려 주지 않음 — 아래 표를 보라"고 하고, Codex · agy는 "CLI가 남은 양을 알려 주지 않음 — 쓴 양만 앎"이라고 적는다.
- 터미널 `iris account usage`의 "공급자가 알려 준 한도" 칸도 Claude · Codex · agy 모두 "알려 주지 않음"으로 적는다.
- 웹 "계정별 작업 실행 사용량" 표와 `iris usage --accounts`, 웹 대화 머리줄(`accountLineView`)은 agy의 `groups`와 `resets_at: null`(1970 미정)을 아직 그리지 못하고, 안내 글에 "Codex · agy는 CLI가 알려 주지 않음"이 남아 있다.

**실행 순서**: U1과 U2가 반영된 뒤에 시작한다.

## 사용자가 정한 것
- 사용자(2026-12-04): "그거랑 별개로 왜 iris 기본 채팅창에서 모델을 선택하는 부분이 없고, 연결된 계정과 사용 가능량을 볼수 있는 곳이 없는것 같은데 확인해봐"
- 사용자(2026-12-04): "iris에서 각 계정 사용량 안나오던건 수정된거야?" — 에이전트가 "Codex · agy의 남은 양을 Iris가 읽어 같은 표와 대화 머리줄에 보이고, 한도 칸을 한곳으로 맞추는 작업을 올리겠다"고 답했고, 사용자의 답: "응 그래"

## 확인한 사실 (`planner-next` `32a361a`, U1 · U2 반영 전 기준)
- **CLI `iris account usage`**: `src/cli/main.ts:355-374` `accountUsageCmd` — 표 열 머리글 `'공급자가 알려 준 한도'`(361행), `r.limits`(native)만 출력하고 나머지는 `dim('알려 주지 않음')`(367-369행). 도움말 `:216`.
- **CLI `iris usage --accounts`**: `src/cli/extra.ts:136-172` `accountRunsCmd` · `observedLine` — `a.limits?.five_hour` · `seven_day`만 출력(147-152행), `observedLine`(168-172행)은 `l.resets_at`이 늘 숫자라고 가정, `:159`는 `!five && a.usage_window_usd == null`일 때 창 크기 안내 출력, `:163` 하단 글에 `Claude 계정은 ... 그 밖(관측이 없거나 초기화가 지난 때, Codex · agy)은 ...`.
  - 기존 단언: `test/real-usage.test.ts:176-177`은 `창 크기를 설정하면 퍼센트를 보입니다`와 `Claude 계정은 CLI가 실행 중에 알려 준 값`을 단언한다.
- **웹 대화 머리줄**: `web/src/pages/Chat.tsx:1462-1491` `AccountLine`은 `accountLineView(account, fmtHM)`(`web/src/chatSettings.ts:390-434`)의 결과를 그대로 그린다 — `Chat.tsx`는 고칠 필요 없다. `chatSettings.ts:336-355`의 `WindowObs`는 `resets_at: number`, `status: string`이고 `observed`에 `groups` · `active_group`이 없다.
- **웹 AI 계정 화면**: `web/src/pages/Accounts.tsx`:
  - `NO_LIMITS`(117-121행): `native` · `claude`("아래 표를 보라") · `NO_LIMITS_CLI`("CLI가 남은 양을 알려 주지 않음 — 쓴 양만 앎").
  - `ObservedWindow`(132-141행): `obs.resets_at`을 그대로 `fmtHM`에 넘긴다.
  - `AccountRunUsage`(144-223행): `windowCell`(159-175행)이 `a.limits?.five_hour` · `seven_day`만 그린다. `hint`(201행)에 `(Codex · agy는 CLI가 알려 주지 않음)`.
  - 가운데 "사용량" 표(`usageColumns` 264-271행, 좁은 폭 `usageLine` 376행): `limitsCell`(257-263행)이 `u.limits`(native) 없으면 `NO_LIMITS[u.runner] ?? NO_LIMITS_CLI`를 보인다.
- **서버 API**: `src/server/server.ts:172-173,258`이 이미 `accountUsage` · `runUsageByAccount` · `sessionAccount` 결과를 그대로 내보내므로 서버 파일은 고칠 필요 없다.
- **작업자가 먼저 확인할 것**: U2가 반영된 `src/core/usage.ts`에서 `accountCliLimits` · `accountUsage`(`cli_limits`) · `sessionAccount`(`groups` · `active_group` · `resets_at: null`)의 실제 키 이름을 확인한다. 이 지시서와 다르면 코드를 따르고 보고에 적는다.

## 고칠 것
1. **CLI `iris account usage` (`src/cli/main.ts`)**:
   - 열 머리글(361행)을 `'알려 준 한도'`로, 도움말(216행)을 `'계정별 사용량(오늘·7일·30일), 하루 예산, 알려 준 한도'`로 맞춘다.
   - 한도 칸 표시(작은 도우미 함수로 정리):
     - `r.limits`가 있으면(native): 지금과 같다(`요청 … · 토큰 … · 리셋 …`).
     - `r.cli_limits`에 유효한 창(`five_hour` · `seven_day` · `groups`)이 있으면 그 사용률을 한 줄로 직접 보인다(예: `5시간 11% · 7일 17%`, 경고/한도면 `· 경고`/`· 한도`; agy `groups`는 `Gemini 5시간 0% · 7일 51% / Claude · GPT 7일 0%`).
     - `r.cli_limits`가 객체이지만 유효한 창이 없으면(Claude · Codex · agy 관측 전): `dim('관측 전')`.
     - 그 밖(`native` 머리글 없음 · `shell` · `fake`): `dim('알려 주지 않음')`.
2. **CLI `iris usage --accounts` (`src/cli/extra.ts`)**:
   - `observedLine`(168-172행): `l.resets_at != null`이면 지금처럼 `· <시각>에 초기화`, `null`이면 `· 초기화 미정`으로 적는다(`1970`이 나오지 않게).
   - `accountRunsCmd`(147-160행): `a.limits?.groups`가 있으면 각 묶음의 `five_hour` · `seven_day`를 `observedLine(`${g.label} 5시간 창`, ...)` · `observedLine(`${g.label} 7일 창`, ...)`으로 출력한다.
   - `:159` 창 크기 안내는 `!five && !a.limits?.groups?.length && a.usage_window_usd == null`일 때만 낸다(관측이 있는 agy 계정에 "창 크기를 설정하면"이 뜨지 않게).
   - `:163` 하단 설명을 `'창의 퍼센트: Claude · Codex · agy 계정은 CLI가 알려 준 값(CLI 관측 — 마지막 실행 때의 값)을 보인다. 그 밖(관측이 없거나 초기화가 지난 때)은 사용자가 정한 창 크기로 셈한 어림값이다.'`로 고친다.
3. **웹 대화 머리줄 순수 함수 (`web/src/chatSettings.ts`)**:
   - `WindowObs`를 `{ utilization: number; resets_at: number | null; status: string | null; observed_at: number }`로, `WindowGroup`을 `{ id: string; label: string; five_hour: WindowObs | null; seven_day: WindowObs | null }`로 두고 `SessionAccount['limits']`의 `observed`에 `groups?: WindowGroup[]; active_group?: string | null`을 더한다.
   - `accountLineView(account, fmt)`(`:390-434`):
     - 초기화 글 도우미: `w.resets_at != null ? ` · ${fmt(w.resets_at)} 초기화` : ''`(머리줄 한 줄에서는 `null`이면 생략하고, `detail`에는 `초기화 미정`을 붙인다).
     - `lim.kind === 'observed'`에서 `lim.groups?.length`가 있으면:
       - 머리줄에 보일 묶음 고르기: `lim.active_group`과 `id`가 같은 묶음이 있으면 그것, 없으면 창 가운데 `utilization`이 가장 높은 묶음(동률이면 앞 묶음).
       - 그 묶음의 `five_hour ?? seven_day`를 `<계정 이름> · <묶음 라벨> 5시간 창 <n>%<초기화 글>`(5시간 창 없으면 `7일 창`)으로 보인다.
       - 강조(`tone` · `toneBadge`)는 기존과 같은 규칙(보이는 창의 상태, 줄에 없는 같은 묶음의 7일 창이 `rejected`면 오류 배지).
       - `detail`(툴팁)에는 **모든 묶음**의 창(`<묶음 라벨> 5시간 창 …`, `<묶음 라벨> 7일 창 …`)과 마지막 `CLI 관측 · <관측 시각>에 봄(마지막 응답 때의 값)`을 싣는다.
     - `groups`가 없는 Claude · Codex는 기존 글 꼴 그대로(`resets_at: null`일 때도 안전하게).
     - 계정 이름 말고 다른 계정 값(`identity` · `config_dir` 등)은 계속 절대 싣지 않는다.
4. **웹 AI 계정 화면 (`web/src/pages/Accounts.tsx`)**:
   - `ObservedWindow`(132-141행): `obs.resets_at != null ? ` · ${fmtHM(obs.resets_at)}에 초기화` : ' · 초기화 미정'`.
   - 같은 파일 안에 `hasCliLimits(l)`와 `CliLimitsView({limits})`를 두어 `five_hour` · `seven_day`와 `groups` 각각의 `${g.label} 5시간 창` · `${g.label} 7일 창`을 `ObservedWindow`로 그린다.
   - **가운데 "사용량" 표의 한도 칸 맞추기**:
     - 열 머리글(270행)과 좁은 폭 `usageLine`(376행)을 `'알려 준 한도'`로 바꾼다.
     - `limitsCell(u)`(257-263행):
       - `u.limits`(native) 있으면 기존대로 남은 요청 · 토큰.
       - 아니면 `hasCliLimits(u.cli_limits)`이면 `<CliLimitsView limits={u.cli_limits} />`를 이 칸에 직접 그린다(더 이상 "아래 표를 보라"고 하지 않는다).
       - 아니면 `u.cli_limits != null`(Claude · Codex · agy 관측 전)이면 `<Text color="secondary">한도 관측 전(응답이 오면 보임)</Text>`.
       - 아니면 `u.runner === 'native'`면 `<Text color="secondary">알려 주지 않음</Text>`, 그 밖(`shell` · `fake`)은 `<Text color="secondary">CLI가 남은 양을 알려 주지 않음 — 쓴 양만 앎</Text>`.
     - 쓸모없어진 `NO_LIMITS.claude` 문구(119행)는 정리한다.
   - **아래 "계정별 작업 실행 사용량" 표 (`AccountRunUsage`)**:
     - `windowCell(a)`(159-175행)에서 `hasCliLimits(a.limits)`이면 `<CliLimitsView limits={a.limits} />`를 보인다(`five_hour`도 `groups`도 없을 때만 기존 `usage_window_usd` 어림값 / 안내로 내려간다).
     - `hint`(201행)에서 `(Codex · agy는 CLI가 알려 주지 않음)`을 빼고 Claude · Codex · agy가 모두 CLI 관측값을 보인다고 적는다.
   - Astryx 부품만 쓰고 날것의 `<div>` · 직접 쓴 색 · px 값을 새로 들이지 않는다. 좁은 화면(390px)에서 넘치지 않게 기존 `HStack wrap="wrap"` · `usageLine` 구조를 유지한다.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- **한도 칸 통합 방식: 가운데 "사용량" 표 · `iris account usage`에 CLI 관측을 직접 표시** — 아래 "계정별 작업 실행 사용량" 표는 작업 실행 기준의 5시간 어림값(`usage_window_usd`) 폴백과 기간별 실행 집계를 함께 보여 주므로 그대로 유지하되, 가운데 표와 `iris account usage`가 "알려 주지 않음 / 아래 표를 보라"로 엇갈리던 문제를 없애고 같은 `ObservedWindow` / 사용률 숫자를 직접 보이게 맞춘다.
- **칸 이름**: `"공급자가 알려 준 남은 한도"` / `"공급자가 알려 준 한도"` → `"알려 준 한도"` — native의 "남은 요청/토큰"과 CLI의 "창 사용률(쓴 %)"을 둘 다 자연스럽게 포괄한다.
- **agy 대화 머리줄 묶음 고르기**: 대화의 현재 모델(`active_group`)에 맞는 묶음을 한 줄에 보이고, 모델을 모를 때는 사용률이 더 높은(한도에 더 가까운) 묶음을 우선 보인다. 나머지 묶음은 툴팁(`detail`)에 모두 보인다.
- **미사용 창(`resets_at: null`) 표기**: 머리줄 한 줄에서는 초기화 시각 조각을 생략해 간결하게 두고, 표 · CLI · 툴팁에서는 `초기화 미정`으로 밝혀 `1970`이 절대 보이지 않게 한다.
- **`README.md`는 이번 작업에서 건드리지 않음** — 이 작업의 변경 파일 수를 시험 포함 6개로 묶기 위해서다(문서 갱신은 별도 작은 정리로 남긴다).

## 하지 않을 것
- AI 공급자의 키 · 토큰을 저장하거나 다른 도구의 자격 증명을 읽지 않는다. 토큰 · 메일 주소(`identity`) · 로그인 폴더(`config_dir`) · 계정 ID를 대화 머리줄 · 로그 · 새 문구에 싣지 않는다.
- 사용량을 읽으려고 모델을 부르지 않는다. 사용자의 전역 CLI 설정을 바꾸거나 로그인 명령을 실행하지 않는다.
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 쓰지 않는다.
- `src/core/` · `src/engine/` · `src/agent/` · `src/server/server.ts` · `web/src/pages/Chat.tsx` · `web/src/pages/Others.tsx` · `README.md`를 고치지 않는다.
- `docs/working-rules.md` · `docs/tasks/_common.md`(보호 경로)를 고치지 않는다.
- 지나간 DB 기록을 고쳐 쓰지 않는다. 새 npm 패키지를 더하지 않는다. 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다(단 `test/real-usage.test.ts:177`은 `Claude · Codex · agy`로 넓힌 하단 설명에 맞춰 더 엄격하게 갱신한다). 범위 밖 다듬기를 하지 않는다.

## 테스트 (먼저 실패를 본다)
실제 CLI · 실제 모델을 부르지 않는다(DB 픽스처 · 순수 함수 · CLI 프로세스만).
1. **`test/real-usage.test.ts` 갱신 · 추가 (먼저 실패)**:
   - `iris usage --accounts`: agy 계정에 `gemini:five_hour`(0, `resets_at: 0`), `gemini:seven_day`(0.51, 미래 시각), `claude_gpt:seven_day`(0, `resets_at: 0`)를 `recordRateLimits`로 넣고 돌리면 `Gemini 5시간 창 0% (CLI 관측 · … · 초기화 미정)`, `Gemini 7일 창 51%`, `Claude · GPT 7일 창 0%`가 나오고, `1970`과 `창 크기를 설정하면`이 나오지 않는다. 하단 문구 단언(177행)을 `Claude · Codex · agy 계정은 CLI가 알려 준 값`으로 갱신한다.
   - `iris account usage`: Claude(관측 있음) · Codex(관측 있음) · agy(묶음 관측 있음) · Codex2(관측 전) · `shell`(알려 주지 않음) 계정을 함께 두고 돌리면 열 머리글 `'알려 준 한도'` 아래에 각 계정의 사용률(`5시간 …% · 7일 …%`, `Gemini … / Claude · GPT …`, `관측 전`, `알려 주지 않음`)이 나온다.
2. **`test/chat-account-line.test.ts` 추가 (먼저 실패)**:
   - Codex `observed`(`status: null`) → `codex · 5시간 창 11% · T<시각> 초기화`, `tone: 'normal'`, `toneBadge: null`, `detail`에 7일 창.
   - agy `observed`(`groups`: Gemini 5h 0%/7d 51%, Claude · GPT 7d 0% `resets_at: null`):
     - `active_group: 'claude_gpt'` → 머리줄 `agy-a · Claude · GPT 7일 창 0%`(초기화 시각 생략, `1970` · `Tnull` 없음), `detail`에 두 묶음 모두 + `초기화 미정`.
     - `active_group: 'gemini'` → 머리줄 `agy-a · Gemini 5시간 창 0%`.
     - `active_group` 없음 → 사용률이 더 높은 `Gemini` 선택.
   - 기존 Claude · provider · unknown · null · 비밀값 미노출 시험은 그대로 통과.
- 돌리기: `node --test test/real-usage.test.ts test/chat-account-line.test.ts test/run-usage.test.ts`, `npm run typecheck`, `npm run build:web`. 끝내기 전에 전체 `npm test`와 `CLAUDECODE=1 npm test`를 각각 한 번 돌려 모두 통과시킨다.
- (선택 화면 확인) 로컬에 Playwright가 있다면 `docs/tasks/c6-accounts-limit-table.md`와 같은 방식으로 임시 `IRIS_HOME` 서버(4747 외 포트, `--no-engine`, 메시지 전송 금지, 종료 필수)에서 `#/accounts`와 `#/chat/<id>`를 1280 · 390으로 확인해 보고에 적는다.

## 끝난 상태 (작업자가 스스로 확인)
- 위 새 시험이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `npm run build:web`, `npm test`, `CLAUDECODE=1 npm test`가 모두 통과한다.
- `git diff --stat`에 `src/cli/main.ts`, `src/cli/extra.ts`, `web/src/chatSettings.ts`, `web/src/pages/Accounts.tsx`, `test/real-usage.test.ts`, `test/chat-account-line.test.ts`, 이 지시서 사본만 있다(코드 · 시험 6개, `src/core/` · `web/src/pages/Chat.tsx` · 보호 경로 없음).

## 보고에 적을 것
- 먼저 떨어진 시험 이름, 돌린 명령과 결과 수(`npm test` · `CLAUDECODE=1 npm test` 각각, `npm run build:web` 결과).
- `iris account usage` · `iris usage --accounts` · 웹 AI 계정 두 표 · 대화 머리줄의 경우별(Claude · Codex · agy · 관측 전 · native · shell) 표시 글 요약.
- 화면 확인을 했으면 임시 홈 구성과 1280 · 390 확인 결과(하지 않았으면 사유).
- 다음 일 후보(만들지 않음): `README.md` 기능 표 · 명령 표에서 Codex · agy 한도 설명 갱신, agy 실행 전 수동 새로고침 단추 여부.
