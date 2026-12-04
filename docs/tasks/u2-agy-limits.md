# 작업 t_91mwfsfk: [기능] agy 한도 사용률 읽기 · 저장과 코어 한도 조회 정리 — 모델 묶음별 창 · `1970` 초기화 · `accountUsage`/`sessionAccount`

## 무슨 일 (2026-12-04)
앞 작업(U1)에 이어 **agy(Antigravity) 계정의 한도 사용률을 읽어 `account_cli_limits`에 저장**하고, 코어 조회 함수(`accountCliLimits` · `accountUsage` · `sessionAccount`)가 Claude · Codex · agy 세 실행기를 한 꼴로 돌려주게 맞춘다. (화면 · 터미널 표시와 한도 칸 정리는 다음 작업 U3이 맡는다.)

**실행 순서**: U1이 반영된 뒤에 시작한다(U1과 `src/engine/tokens.ts` · `src/agent/cli-turn.ts`를 함께 고치므로 차례로 돌린다).

agy는 Claude · Codex와 두 가지가 다르다:
1. `agy -p "/usage"`가 "남은 %"(Remaining)를 내므로 Iris의 "쓴 %"(사용률 `0 ~ 1`)로 뒤집어야 한다.
2. 모델 묶음별(`Gemini Models` · `Claude and GPT models`)로 5시간 · 7일 창이 따로 있고, 아직 쓰지 않은 창은 초기화 시각이 `1970-01-01T00:00:00Z`(0ms)로 온다.

## 사용자가 정한 것
- 사용자(2026-12-04): "그거랑 별개로 왜 iris 기본 채팅창에서 모델을 선택하는 부분이 없고, 연결된 계정과 사용 가능량을 볼수 있는 곳이 없는것 같은데 확인해봐"
- 사용자(2026-12-04): "iris에서 각 계정 사용량 안나오던건 수정된거야?" — 에이전트가 "Codex · agy의 남은 양을 Iris가 읽어 같은 표와 대화 머리줄에 보이고, 한도 칸을 한곳으로 맞추는 작업을 올리겠다"고 답했고, 사용자의 답: "응 그래"

## 확인한 사실 (`planner-next` `32a361a`, U1 반영 전 기준)
- **agy 실행기 · 대화 코드**:
  - 큐 실행기: `src/engine/runners/agy.ts:6-63` — `agy -p <prompt> --output-format stream-json --mode auto|plan`으로 돌린다. `RunResult.rateLimits`를 채우지 않는다. agy는 계정별 로그인 폴더(`config_dir`)를 지원하지 않고 기본 로그인 하나를 쓴다(`web/src/pages/Accounts.tsx:22`, `src/agent/cli-turn.ts:172`).
  - CLI 대화: `src/agent/cli-turn.ts:309-384`가 `runAcp`(`src/agent/acp.ts:68-246`)로 `agy acp`와 JSON-RPC를 주고받는다. `if (runner === 'agy')` 분기는 `:377-383`에서 바로 반환하지만, 바깥 `runCliTurn:503`은 `recordRateLimits(db, account?.id, r.rateLimits)`를 이미 부른다.
  - 기존 agy 시험: `test/handoff-agy-mail.test.ts:170-219` `AGY_ACP_STUB`은 `agy` 호출마다 `agy.calls`에 기록하고 표준 입력을 기다린다. `package.json:11`의 `npm test`는 `IRIS_TEST=1`로 돈다. Iris에는 테스트 중 외부 CLI 부가 호출을 끄는 선례가 있다(`src/engine/logincheck.ts:544` `authCompare = { enabled: process.env.IRIS_TEST !== '1', timeoutMs: 15_000 }`).
- **코어 한도 조회 (`src/core/usage.ts`)**:
  - `accountCliLimits(db, accountId, nowMs = now())`(`:218-224`): `WHERE account_id = ? AND resets_at > ?`로 읽고 `five_hour` · `seven_day` 두 키만 돌려준다. `resets_at = 0` 행은 걸러져 버린다.
  - `accountUsage(db)`(`:148-172`): `account_limits`(native 공급자 응답 머리글)만 `limits`에 싣고 `account_cli_limits`는 싣지 않는다.
  - `sessionAccount(db, sessionId, nowMs = now())`(`:235-262`): `:245`에서 `if (a.runner === 'claude')`만 `accountCliLimits`를 보고, `codex` · `agy`는 `{ kind: 'unknown' }`으로 떨어뜨린다. `:239`는 `profiles`에서 `account_id`만 읽고 `model`은 읽지 않는다.
  - 기존 시험 단언: `test/real-usage.test.ts:171`과 `test/session-account.test.ts:42-52`는 묶음이 없는 Claude/fake 계정의 `limits`를 `assert.deepEqual`로 비교한다. `test/session-account.test.ts:102`는 기존에 `codex`가 `{ kind: 'unknown' }`임을 단언하고 있다.
- **에이전트 관측 메모(2026-12-04)**: `agy -p "/usage"`가 탭으로 나뉜 줄을 낸다 — `Gemini Models<탭>Weekly Limit Remaining<탭>49%<탭>2026-12-08T13:36:56Z`, `Gemini Models<탭>Five Hour Limit Remaining<탭>100%<탭>…`, `Claude and GPT models<탭>Weekly Limit Remaining<탭>100%<탭>1970-01-01T00:00:00Z`.
- **작업자가 먼저 확인할 것 (필수 관문)**:
  1. U1이 반영된 `src/engine/tokens.ts` · `src/agent/cli-turn.ts`의 실제 코드와 함수 이름을 먼저 읽는다.
  2. `agy acp` 응답(`initialize` · `session/new` · `session/prompt` · `session/update`)이나 `agy -p --output-format stream-json` 출력에 한도 · 잔여량 칸이 이미 오는지 확인한다(기존 로그 · CLI 도움말로 확인, 확인하려고 모델 요청을 보내지 않는다). **실행 흐름에 값이 온다면 `/usage`를 따로 부르지 말고 흐름에서 읽는다.**
  3. 흐름에 값이 없다면 `agy -p "/usage"`가 **모델을 부르는지(한도를 쓰는지)** 먼저 확인한다(예: `agy --help`, `agy -p "/usage" --output-format stream-json` 또는 출력 · 소요 시간 · 토큰 사용 0 · 남은 % 불변 확인). **만약 `/usage`가 모델을 부른다면(한도를 쓴다면) `/usage` 호출을 구현하지 말고 즉시 멈추고 보고한다.**
  4. `/usage`가 모델을 부르지 않음을 확인했다면 실제 나오는 줄의 꼴(묶음 이름 · 창 이름 · `%` · ISO 시각, `1970` 시각)을 확인해 파서에 맞춘다(토큰 · 메일 주소 등 민감 정보는 보고 · 시험에 옮기지 않는다).

## 고칠 것
(아래 2 · 3은 ACP/실행 흐름에 한도가 없고 `agy -p "/usage"`가 모델을 부르지 않음을 확인했을 때 기준이다. 실행 흐름에 직접 온다면 `/usage` 대신 `src/agent/acp.ts` · `src/engine/runners/agy.ts` 흐름 파서로 바꾸고 보고에 적는다.)

1. **창 타입 확장 · 순수 해석 함수 (`src/engine/tokens.ts`)**:
   - `BaseLimitWindow = 'five_hour' | 'seven_day'`, `AgyLimitGroup = 'gemini' | 'claude_gpt'`, `LimitWindow = BaseLimitWindow | `${AgyLimitGroup}:${BaseLimitWindow}``로 넓힌다(Claude · Codex는 기존 `'five_hour'` · `'seven_day'` 그대로).
   - `agyUsageLimits(text: string): RateLimitObs[]`를 더한다(`try/catch`, 예외 없음):
     - 줄바꿈(`\r?\n`)으로 나누고 탭(`\t`) 4칸 `[묶음, 창, 퍼센트, 초기화시각]`을 읽는다.
     - 묶음: `/gemini/i` → `'gemini'`, `/claude|gpt/i` → `'claude_gpt'`. 모르는 묶음은 버린다(임의 문자열 저장 금지).
     - 창: `/five\s*hour|5\s*h/i` → `'five_hour'`, `/weekly|seven\s*day|7\s*d/i` → `'seven_day'`. 모르는 창은 버린다.
     - 퍼센트: `0 ~ 100` 수 + `%`. 창 이름에 `/remaining/i`가 있으면 **사용률(쓴 비율)**로 뒤집는다(`Math.round((100 - val) * 100) / 10000` — 예: `49%` 남은 → `0.51`, `100%` 남은 → `0`, `0%` 남은 → `1`). `/used/i`면 그대로 `Math.round(val * 100) / 10000`. 둘 다 없으면 버린다.
     - 초기화 시각: `Date.parse(raw)`. `NaN`이면 버리고, `<= 0`(`1970-01-01T00:00:00Z`)이면 `resets_at: 0`("초기화 미정 / 아직 안 씀"), 양수면 그 밀리초 값.
     - `window: `${group}:${win}``, `status: null`. 원래 줄의 다른 글은 옮기지 않는다.
2. **agy `/usage` 조회 · 캐시 · 큐 실행기 (`src/engine/runners/agy.ts`)**:
   - `export const agyUsageProbe = { enabled: process.env.IRIS_TEST !== '1', minIntervalMs: 60_000, timeoutMs: 10_000 };` (`logincheck.ts:544` `authCompare`와 같은 방식 — 기본 테스트 실행에서 기존 `AGY_ACP_STUB` 시험을 건드리지 않게).
   - `export function resetAgyUsageCache(): void`와 `export async function probeAgyUsage(env: NodeJS.ProcessEnv, opts?: { nowMs?: number; force?: boolean; cwd?: string }): Promise<RateLimitSeen[]>`:
     - `!agyUsageProbe.enabled`이면 즉시 `[]`.
     - 메모리 캐시(쿨다운): 마지막 시도 시각이 `minIntervalMs` 안쪽이면(`!opts?.force`) `[]`를 돌려주어 중복 호출을 막는다. 동시에 여러 실행이 끝나면 진행 중인 Promise 하나를 공유한다.
     - `exec({ cmd: 'agy', args: ['-p', '/usage'], cwd: opts?.cwd ?? tmpdir(), env, stdin: '', timeoutMs: agyUsageProbe.timeoutMs })`로 부른다(프로젝트 폴더를 건드리지 않으므로 `cwd`는 `tmpdir()`, 작업 샌드박스는 쓰지 않는다).
     - 종료 코드가 0이 아니거나 시간 초과 · 중단 · 실행 실패면 조용히 `[]` — 실행을 실패시키지 않고 계정 상태를 바꾸지 않는다.
     - 성공하면 `agyUsageLimits(r.output)`에 `observed_at: opts?.nowMs ?? Date.now()`를 붙여 돌려준다.
   - `agyRunner.run(req)`에서 `exec` 종료 뒤 `!r.aborted && !r.timedOut && !r.spawnError && req.account`일 때 `probeAgyUsage(env)`를 불러 `RunResult.rateLimits`에 싣는다(`engine.ts:606,1303`이 이미 `recordRateLimits`를 부른다).
3. **CLI 대화 (`src/agent/cli-turn.ts`)**:
   - `if (runner === 'agy')` 분기(`:309-384`)에서 `!r.aborted && !r.timedOut && !r.spawnError && account`일 때 반환 직전에 `out.rateLimits = await probeAgyUsage(env)`를 채운다(`runCliTurn:503`이 이미 `recordRateLimits`를 부른다).
4. **코어 한도 조회 정리 (`src/core/usage.ts`)**:
   - `export const CLI_LIMIT_RUNNERS = new Set(['claude', 'codex', 'agy']);`
   - `accountCliLimits(db, accountId, nowMs = now())`(`:218-224`):
     - 조회 조건을 `WHERE account_id = ? AND (resets_at > ? OR resets_at = 0)`로 바꾼다.
     - 각 행의 `resets_at`은 `r.resets_at > 0 ? r.resets_at : null`로 정규화해 돌려준다(`1970`이 시각으로 보이지 않게).
     - `five_hour` · `seven_day`는 그대로 최상위에 두고, `gemini:*` · `claude_gpt:*` 행이 있으면 고정 순서(`gemini` → 라벨 `'Gemini'`, `claude_gpt` → 라벨 `'Claude · GPT'`)로 `groups: [{ id, label, five_hour, seven_day }, ...]` 배열(유효한 창이 하나 이상 있는 묶음만)을 만든다.
     - `groups`가 비어 있으면 `groups` 키를 **싣지 않는다**(`{ five_hour, seven_day }`) — 기존 Claude · fake `assert.deepEqual` 시험과 100% 호환.
   - `accountUsage(db, nowMs = now())`(`:148-172`):
     - 각 계정 행에 `cli_limits: CLI_LIMIT_RUNNERS.has(a.runner) ? accountCliLimits(db, a.id, nowMs) : null`을 더한다(기존 `limits` 키는 그대로 둔다).
   - `sessionAccount(db, sessionId, nowMs = now())`(`:235-262`):
     - `:239`에서 `profiles`의 `account_id, model`을 함께 읽어 `effectiveModel = s.model ?? prof?.model ?? null`을 구한다.
     - `:245`를 `if (CLI_LIMIT_RUNNERS.has(a.runner))`로 넓힌다.
     - `cli.five_hour || cli.seven_day || cli.groups?.length`이면 `{ kind: 'observed', ...cli, ...(activeGroup ? { active_group: activeGroup } : {}) }`, 아니면 `{ kind: 'not_observed' }`.
     - `activeGroup`: `cli.groups?.length`이고 `effectiveModel`이 `/claude|gpt/i`면 `'claude_gpt'`, `/gemini/i`면 `'gemini'`(그 묶음이 `cli.groups`에 있을 때만, 아니면 생략).

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- **퍼센트 방향 통일: "사용률(쓴 %)"로 일원화** — 기존 `account_cli_limits.utilization`과 Claude · Codex · 모든 표/머리줄이 "쓴 %" 기준이므로, agy의 `Remaining %`를 저장 시점에 `1 - remaining/100`으로 변환해 세 실행기가 같은 뜻의 숫자를 보이게 한다.
- **DB 마이그레이션 없이 복합 창 키 사용** — `account_cli_limits.window`가 이미 `TEXT NOT NULL`이므로 `'gemini:five_hour'` · `'claude_gpt:seven_day'` 같은 고정 키로 저장하고, 미사용 창의 `1970-01-01T00:00:00Z`는 `resets_at = 0`(조회 시 `null`)으로 다루어 스키마 변경을 피한다.
- **`/usage` 호출 시점: agy 실행 직후 + 60초 쿨다운 + 10초 제한 시간** — 화면을 열 때(`GET`)마다 CLI를 띄우면 응답이 느려지고 폴링 시 폭주할 수 있으므로, Claude · Codex와 같이 실행이 끝난 직후에만 갱신한다. 실패 시 조용히 `[]`를 돌려 이전 유효 관측을 유지하거나 `관측 전`으로 남긴다(실행 실패나 한도 대기로 바꾸지 않는다).
- **수동 새로고침 단추 / API는 이번 범위에서 뺌** — 가장 작은 고침으로 기존 파이프라인을 재사용한다. 실행 전 미리 조회가 필요하면 별도 작업으로 떼기 쉽다.
- **코어 조회(`accountCliLimits` · `accountUsage` · `sessionAccount`)를 U2에 함께 둠** — U3의 파일 수를 6개 안쪽으로 유지하고, U2 시점에 코어 · API 응답 모양을 확정해 시험으로 잠근다.

## 하지 않을 것
- **`agy -p "/usage"`가 모델을 부르는 것으로 확인되면 그 길을 쓰지 않는다**(사용량을 읽으려고 한도를 쓰는 요청 금지).
- AI 공급자의 키 · 토큰을 저장하거나, 다른 도구의 자격 증명(로그인 파일 · 토큰 파일)을 읽거나 가져오지 않는다. 토큰 · 메일 주소 · 계정 식별자를 화면 · 로그 · 응답에 싣지 않는다.
- 사용자의 전역 agy · codex · claude 설정을 바꾸지 않는다. 로그인 명령을 실행하지 않는다.
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 쓰지 않는다.
- `src/core/db.ts`(마이그레이션 추가 금지) · `src/engine/engine.ts` · `src/server/server.ts` · `src/cli/` · `web/` · `README.md`를 고치지 않는다(표시 변경은 U3).
- `docs/working-rules.md` · `docs/tasks/_common.md`(보호 경로)를 고치지 않는다.
- 지나간 DB 기록을 고쳐 쓰지 않는다. 새 npm 패키지를 더하지 않는다. 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다(단 `test/session-account.test.ts:102`의 `codex` 기대값은 `unknown` → `not_observed`로 바뀐 사양에 맞추고 `shell` 계정으로 `unknown` 단언을 유지한다). 범위 밖 다듬기를 하지 않는다.

## 테스트 (먼저 실패를 본다)
실제 `agy` CLI · 실제 모델을 부르지 않는다(`PATH` 앞의 가짜 `agy` 스크립트와 순수 함수 시험만).
1. **새 시험 파일 `test/agy-limits.test.ts`**:
   - **순수 해석 (`agyUsageLimits`, 먼저 실패)**:
     - 실제 관측 꼴의 탭 구분 4줄(`Gemini Models` 5시간 100% / 주간 49%, `Claude and GPT models` 5시간 100% / 주간 100% `1970-01-01T00:00:00Z`) → `gemini:five_hour`(0), `gemini:seven_day`(0.51), `claude_gpt:five_hour`(0), `claude_gpt:seven_day`(0, `resets_at: 0`), 모두 `status: null`.
     - 모르는 묶음 · 모르는 창 · 범위 밖 % · 잘못된 날짜 · 빈 줄 · 탭 부족 줄 → 예외 없이 무시.
   - **`probeAgyUsage` 캐시 · 실패 · 테스트 가드**:
     - 기본(`IRIS_TEST=1`, `agyUsageProbe.enabled === false`)에는 가짜 `agy`를 부르지 않고 `[]`.
     - `agyUsageProbe.enabled = true`(finally에서 원복 + `resetAgyUsageCache()`)로 두고 가짜 `agy`가 탭 줄을 내면 4개 관측 반환; `minIntervalMs` 안에 다시 부르면 스크립트를 두 번 부르지 않고 `[]`; 가짜 `agy`가 exit 1을 내면 예외 없이 `[]`.
   - **저장 · 조회 (`accountCliLimits` · `accountUsage`)**:
     - `recordRateLimits`로 `resets_at: 0` 행과 미래 시각 행, 만료된 양수 `resets_at` 행을 함께 넣으면 `accountCliLimits`가 만료된 양수 행만 빼고 `resets_at: 0` 행은 `resets_at: null`로 유지하며 `groups`를 `[gemini, claude_gpt]` 순으로 돌려준다.
     - `accountUsage(db, NOW)`에서 `claude` · `codex` · `agy`는 `cli_limits`가 실리고, `native` · `shell`은 `cli_limits: null`.
   - **실행기 · 대화 통합**:
     - `agyUsageProbe.enabled = true` + 가짜 `agy` 스크립트로 `agyRunner.run`(계정 있음)과 `cli-turn` agy 대화 1턴 → `account_cli_limits`에 4행 저장. 계정 없는 실행은 저장하지 않는다.
2. **`test/session-account.test.ts` 갱신 · 추가**:
   - 기존 `codex` 케이스(`:97-102`)를 `not_observed` 및 관측 저장 뒤 `observed`로 갱신하고, `shell` 계정을 더해 `{ kind: 'unknown' }` 검증이 줄어들지 않게 유지한다.
   - `agy` 계정: 관측 전 → `not_observed`, `groups` 저장 뒤 모델 `gemini-x` → `active_group: 'gemini'`, 모델 `claude-x` 또는 `gpt-x` → `active_group: 'claude_gpt'`, 모델 없음 → `active_group` 없음.
- 돌리기: `node --test test/agy-limits.test.ts test/session-account.test.ts test/handoff-agy-mail.test.ts test/real-usage.test.ts`, `npm run typecheck`. 끝내기 전에 전체 `npm test`와 `CLAUDECODE=1 npm test`를 각각 한 번 돌려 모두 통과시킨다.

## 끝난 상태 (작업자가 스스로 확인)
- 위 새 시험이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `npm test`, `CLAUDECODE=1 npm test`가 모두 통과한다(`test/handoff-agy-mail.test.ts` 포함).
- `git diff --stat`에 `src/engine/tokens.ts`, `src/engine/runners/agy.ts`(또는 ACP 경로 시 `src/agent/acp.ts`), `src/agent/cli-turn.ts`, `src/core/usage.ts`, `test/agy-limits.test.ts`, `test/session-account.test.ts`, 이 지시서 사본만 있다(코드 · 시험 6개, `db.ts` · `web/` · `src/cli/` · 보호 경로 없음).

## 보고에 적을 것
- "작업자가 먼저 확인할 것" 결과: ACP / `agy -p --output-format stream-json`에 한도가 오는지, `agy -p "/usage"`가 모델을 부르지 않음을 확인한 근거, 실제 출력 줄의 꼴(비밀값 제외).
- 먼저 떨어진 시험 이름, 돌린 명령과 결과 수(`npm test` · `CLAUDECODE=1 npm test` 각각).
- 뒤 작업(U3)이 쓸 정확한 응답 모양(`accountCliLimits`의 `groups` · `resets_at: null`, `accountUsage`의 `cli_limits`, `sessionAccount`의 `active_group`).

## 덧붙임 — 에이전트(주 세션)가 직접 확인한 사실 (2026-12-04, 초안 뒤에 더함)
위 "작업자가 먼저 확인할 것" 3 · 4를 주 세션이 대신 확인했다. 작업자는 이것을 다시 확인하려고 `agy`를 부르지 않아도 된다(부를 수 없는 환경이면 이 관측을 따르고, 시험은 아래 꼴의 가짜 출력으로 쓴다).
- `agy -p "/usage" --output-format stream-json`은 이벤트 2개(`command_result`, `result`)를 내고, `result`의 `num_turns`는 0, `usage`의 `input_tokens · output_tokens · thinking_tokens · cache_read_tokens · total_tokens`는 모두 0이었다. 벽시계로 6초쯤 걸렸다. → **모델을 부르지 않는다**(관문 3 통과).
- 글 출력(`agy -p "/usage"`)은 탭으로 나뉜 4칸 줄이다: `Gemini Models<탭>Weekly Limit Remaining<탭>46%<탭>2026-12-08T13:36:56Z`, `Gemini Models<탭>Five Hour Limit Remaining<탭>88%<탭>2026-12-04T17:47:44Z`, `Claude and GPT models<탭>Weekly Limit Remaining<탭>100%<탭>1970-01-01T00:00:00Z`, `Claude and GPT models<탭>Five Hour Limit Remaining<탭>100%<탭>1970-01-01T00:00:00Z`. 잇달아 불렀을 때 같은 창의 값이 1%p 오르내렸다(45 ↔ 46).
- 화면 없이 부를 때 `/usage`는 권한 설정 없이 돌았다(파일을 읽는 요청과 달리 자동 거절되지 않았다).
- `agy acp`의 응답이나 `stream-json` 실행 흐름에 한도 값이 오는지는 확인하지 않았다(관문 2는 작업자 몫 — 기존 코드 · 로그로만).
