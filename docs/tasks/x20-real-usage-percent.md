# [개선] 계정의 실제 사용률을 Claude CLI가 알려 주는 값으로 보이기

## 왜 (2026-12-04)
`iris usage --accounts`와 웹 시스템 화면의 계정 표는 "창의 약 N%"를 보인다. 이 값은 사람이 손으로 정한 창 크기(`iris account set <계정> --usage-window-usd N`)로 나눈 어림값이다. 실제 한도와 다를 수 있다.

그런데 Claude Code CLI는 `--output-format stream-json` 출력에 계정의 한도 정보를 이미 싣는다. 실행 로그에서 확인한 줄의 꼴(값은 예시):

```json
{"type":"rate_limit_event","rate_limit_info":{"status":"allowed_warning","resetsAt":1764900000,"rateLimitType":"seven_day","utilization":0.76,"overageStatus":"rejected","isUsingOverage":false,
  "unifiedWindows":{"five_hour":{"utilization":0.06,"resetsAt":1764830000,"status":"allowed"},"seven_day":{"utilization":0.76,"resetsAt":1764900000,"status":"allowed_warning"}}},"session_id":"…","uuid":"…"}
```

운영 로그 약 740줄에서 본 변형(모두 이 작업이 견뎌야 한다):
- `rate_limit_info.utilization`(맨 위)은 빠질 때가 있다(`status`가 `allowed`일 때 등). `unifiedWindows` 안의 창마다에는 `utilization` · `resetsAt` · `status`가 있었다.
- `unifiedWindows`에 `five_hour` · `seven_day` 말고 `seven_day_overage_included` 같은 다른 창이 더 올 때가 있다.
- `surpassedThreshold` 같은 칸이 맨 위나 창 안에 더 올 때가 있다.
- `status`는 `allowed` · `allowed_warning` · `rejected`를 보았다.
- `resetsAt`은 초 단위 epoch 정수다(밀리초가 아니다).

Codex 실행 로그(`turn.completed` 줄의 `usage`)에는 이런 한도 정보가 없다. Codex · agy 계정은 지금처럼 "알려 주지 않음"이다.

## 먼저 읽을 것
- `src/engine/runners/claude.ts` — 큐 실행(작업 · 검토 · 감독)이 Claude CLI의 줄을 읽는 `onLine`.
- `src/agent/cli-turn.ts` — CLI 실행기로 하는 대화가 Claude CLI의 줄을 읽는 `onClaude`(같은 파일의 `runCli`, 계정은 `account` 인자. 계정 없이 도는 대화도 있다).
- `src/engine/tokens.ts`(`claudeResultUsage` — 줄을 JSON으로 풀어 정해진 자리만 읽는 본보기), `src/engine/runners/types.ts`(`RunResult`).
- `src/engine/engine.ts`의 `runAgent`와 감독 실행(`runs`에 결과를 쓰는 두 곳 — `usage: res.usage ?? null`을 넘기는 곳).
- `src/core/usage.ts`의 `runUsageByAccount` · `WINDOW_MS`, `src/cli/extra.ts`의 `accountRunsCmd`, `src/server/server.ts`의 `GET /api/accounts/run-usage`, `web/src/pages/Others.tsx`의 `AccountRunUsage`.
- `src/core/db.ts`의 `MIGRATIONS`(맨 끝 항목 뒤에 더한다).
- `docs/tasks/x17-run-token-usage.md` — 지금의 어림 퍼센트를 만든 지시서. 그 "하지 않을 것"의 "CLI가 알려 주지 않는다"는 Claude에 대해서는 사실이 아니었다. 이 작업이 그 부분을 바꾼다.

## 만들 것
1. **읽기(순수 함수)**: `src/engine/tokens.ts`에 `rate_limit_event` 줄 하나 → 창별 관측 목록을 돌려주는 함수를 더한다(이름은 정해도 된다. 예: `claudeRateLimits(ev)`). 돌려주는 것: `[{ window: 'five_hour' | 'seven_day', utilization, resets_at(ms), status }]`.
   - `unifiedWindows`가 있으면 그 안의 `five_hour` · `seven_day`만 읽는다. 다른 창 이름은 버린다.
   - `unifiedWindows`가 없으면 맨 위의 `rateLimitType`이 `five_hour` · `seven_day`이고 `utilization`이 수일 때만 그 한 창을 읽는다.
   - `utilization`이 수가 아니거나 `resetsAt`이 수가 아닌 창은 버린다. 모르는 칸은 무시한다. 무엇이든 예외를 던지지 않는다(빈 목록).
2. **실어 보내기**: `RunResult`에 선택 칸(예: `rateLimits`)을 더한다. `claudeRunner`는 실행 중에 본 것 가운데 창마다 **마지막 관측**과 그 관측을 본 시각을 싣는다. 성공 · 실패 · 한도 · 시간 초과 · 취소 어느 끝이든 싣는다.
3. **저장**: 새 표(예: `account_limits`)에 `account_id`, `window`(`five_hour`|`seven_day`), `utilization`(0~1 실수), `resets_at`, `status`, `observed_at`. (계정, 창)마다 한 줄 — 더 새 관측이 오면 덮어쓴다(더 오래된 관측으로 덮어쓰지 않는다). 마이그레이션은 `MIGRATIONS` 맨 끝에 더한다. 기록 함수는 `src/core/usage.ts`에 둔다.
   - 큐 실행: 엔진이 `runs`에 결과를 쓸 때 `account_used`가 있으면 저장한다(작업 · 검토 · 감독 실행 모두).
   - 대화: `cli-turn.ts`에서 계정(`account`)이 있을 때만 저장한다. 계정 없이 돈 대화는 어느 계정인지 모르므로 저장하지 않는다. [운영자]
4. **보이기 — `iris usage --accounts`**: 계정마다
   - 관측이 있고 그 창의 `resets_at`이 아직 지나지 않았으면: `5시간 창 6% (CLI 관측 · 14:32에 봄 · 19:00에 초기화)`, `7일 창 76% · 경고 (…)` 꼴. `status`가 `allowed_warning`이면 "경고", `rejected`면 "한도"를 붙인다.
   - 5시간 창의 관측이 없거나 초기화 시각이 지났으면 지금의 어림 퍼센트를 보이되 **"어림값"** 임을 붙인다(예: `5시간 창 약 40% (어림값 — 최근 5시간 $… / 창 $…)`). 창 크기도 없으면 지금처럼 안내 한 줄.
   - 7일 창은 어림값이 없다. 관측이 없거나 지났으면 보이지 않는다.
   - 환산 비용 · 토큰 넷 · 퍼센트는 지금처럼 함께 보인다(하나만 남기지 않는다).
   - 끝의 설명 줄 "구독 한도의 실제 퍼센트는 CLI가 알려 주지 않아…"를 사실에 맞게 고친다: Claude 계정은 CLI가 실행 중에 알려 준 값을 보이고, 그 밖은 어림값.
5. **보이기 — API · 웹**: `runUsageByAccount`의 계정 행에 관측을 더해(예: `limits: { five_hour: {...} | null, seven_day: {...} | null }`, 지난 관측은 null) `GET /api/accounts/run-usage`가 그대로 내보낸다. `web/src/pages/Others.tsx`의 `AccountRunUsage` 표에 같은 내용을 보인다(관측값이 있으면 그것을 앞에, 어림값에는 "어림값" 꼬리표). 다른 화면은 고치지 않는다.
6. README의 명령 표 · 기능 표에서 `iris usage --accounts`의 퍼센트 설명을 고친다.

## 지킬 것
- 이 작업의 범위는 **Iris가 이미 띄우는 Claude CLI 실행의 출력을 읽는 것**이다. 쓰임새를 알아내려고 CLI를 새로 띄우거나, 네트워크로 묻거나, CLI의 로그인 · 자격 파일(`CLAUDE_CONFIG_DIR` 안 등)을 읽지 않는다.
- 줄의 꼴이 바뀌어도 실행이 실패하면 안 된다. 읽기는 `try` 안에서, 못 읽으면 버린다.
- 관측은 보여 주기용이다. 계정의 한도 상태(`markLimited` · 한도 대기 · 해제 시험)를 이 값으로 바꾸지 않는다. 그 판단은 지금처럼 실패 출력으로 한다.
- 이벤트 · 로그 · API에 `session_id` · `uuid` 같은 원래 줄의 다른 칸을 옮기지 않는다. 창별 네 값만 저장한다.

## 하지 않을 것
- Codex · agy의 사용률을 지어내거나 다른 데서 읽어 오지 않는다. 그 계정들은 "알려 주지 않음".
- 지난 실행 로그를 거슬러 읽어 표를 채우는 일괄 작업을 만들지 않는다. 새 실행부터 기록한다.
- 사용률이 높을 때 작업을 멈추거나 계정을 바꾸는 장치를 만들지 않는다(이번 범위 밖).
- 관측의 이력(시간에 따른 그래프)을 남기지 않는다. 창마다 마지막 하나만.
- `usage_window_usd`와 `iris account set --usage-window-usd`를 지우지 않는다(어림값으로 계속 쓴다).

## 테스트 (필수 — 먼저 실패를 본다)
- 읽기 함수: 위 예시 꼴 → 두 창. `unifiedWindows`가 없고 맨 위에 `rateLimitType`·`utilization`만 있는 꼴 → 한 창. 맨 위 `utilization`이 없는 꼴 → `unifiedWindows`에서 읽힘. 모르는 창 이름(`seven_day_overage_included`) · 모르는 칸 → 무시. `utilization`이 글이거나 JSON이 깨진 꼴 → 빈 목록, 예외 없음. `resetsAt`이 초 → 밀리초로 바뀜.
- 가짜 작업자(`src/engine/runners/fake.ts`)로는 Claude 줄이 나오지 않는다. `claudeRunner`의 줄 처리는 가짜 `claude` 실행 파일(줄을 내고 끝나는 스크립트를 `PATH` 앞에 둔다)로 시험하거나, 줄 처리를 떼어 낸 함수로 시험한다 — 둘 중 쉬운 것. 한 실행에서 같은 창이 두 번 오면 마지막 것이 실린다.
- 저장: 같은 (계정, 창)에 새 관측 → 덮어씀. 더 오래된 `observed_at` → 덮어쓰지 않음. 계정 없는 실행 → 저장 없음.
- `iris usage --accounts`(`--json`과 사람이 읽는 글 둘 다): 관측이 있으면 관측 퍼센트와 초기화 · 관측 시각, 초기화가 지난 관측이면 어림값(꼬리표 "어림값")으로 돌아감, 관측도 창 크기도 없으면 안내 줄. 환산 비용의 꼬리표는 그대로.
- `GET /api/accounts/run-usage` 응답에 `limits`가 실린다.
- 웹을 고쳤으면 `npm run build:web`.

## 보고에
- 엔진 · 대화의 CLI 출력 처리를 고치는 작업이다. "실제 CLI로 확인 필요: Claude 계정으로 작업 한 건을 돌린 뒤 `iris usage --accounts`에 관측 퍼센트가 보이는지"를 적는다.
