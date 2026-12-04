# 작업 t_mawgxqpw: [기능] Codex 한도 사용률 읽기 · 저장 — 출력 흐름 · rollout 파일에서 5시간 · 7일 창을 기존 `account_cli_limits` 표에

## 무슨 일 (2026-12-04)
Claude 계정은 CLI가 실행 중에 알려 주는 5시간 · 7일 창 사용률(`rate_limit_event`)을 읽어 `account_cli_limits`에 남기고 "AI 계정" 화면과 대화 머리줄에 보인다. 반면 Codex 계정은 실행기(`src/engine/runners/codex.ts`)와 CLI 대화(`src/agent/cli-turn.ts`)가 한도 관측을 읽지 않아 표와 대화 머리줄에 남은 한도가 보이지 않는다.

실제로는 Codex가 `<CODEX_HOME>/sessions/<년>/<월>/<일>/rollout-*.jsonl`에 `rate_limits`(`primary` 300분 = 5시간 창, `secondary` 10080분 = 7일 창, `used_percent`, 초 단위 `resets_at`)를 남긴다. 이 작업(U1 ~ U3 가운데 첫째)은 **Codex의 5시간 · 7일 창 사용률 읽기 · 저장만** 맡는다 — Claude와 같은 `RunResult.rateLimits` · `CliRun.rateLimits` → `recordRateLimits` → `account_cli_limits` 길을 그대로 탄다. agy 읽기 · 저장(U2)과 대화 머리줄 · 한도 칸 맞추기(U3)는 이어지는 작업에서 한다.

## 사용자가 정한 것
- 사용자(2026-12-04): "그거랑 별개로 왜 iris 기본 채팅창에서 모델을 선택하는 부분이 없고, 연결된 계정과 사용 가능량을 볼수 있는 곳이 없는것 같은데 확인해봐"
- 사용자(2026-12-04): "iris에서 각 계정 사용량 안나오던건 수정된거야?" — 에이전트가 "Codex · agy의 남은 양을 Iris가 읽어 같은 표와 대화 머리줄에 보이고, 한도 칸을 한곳으로 맞추는 작업을 올리겠다"고 답했고, 사용자의 답: "응 그래"

## 확인한 사실 (`planner-next` `32a361a`)
- **기존 Claude 관측 · 저장 길**:
  - 순수 해석 · 수집: `src/engine/tokens.ts:55-109` — `LimitWindow = 'five_hour' | 'seven_day'`(55행), `RateLimitObs { window, utilization, resets_at, status }`(59-64행), `RateLimitSeen extends RateLimitObs { observed_at }`(67-69행), `claudeRateLimits(ev)`(78-98행), `rateLimitCollector()`(101-109행).
  - 결과 타입: `src/engine/runners/types.ts:74` `RunResult.rateLimits?: RateLimitSeen[]` (73행 주석은 "Claude만 알려 준다"), `:110-121` `withoutRateLimitEvents(text)`(실패 분류 `classifyFailure`의 `RATE_RE` `:89`가 관측 줄의 이벤트 이름에 걸리지 않게 뺀다).
  - DB 표: `src/core/db.ts:1063-1071` `account_cli_limits(account_id, window, utilization, resets_at, status, observed_at, PRIMARY KEY (account_id, window))`. `window`에 SQL 제약은 없다.
  - 저장 · 조회: `src/core/usage.ts:203-215` `recordRateLimits(db, accountId, limits)`는 실행기를 가리지 않고 `(account_id, window)`마다 더 새 `observed_at`으로 덮어쓴다(`accountId`가 없으면 저장하지 않는다). `runUsageByAccount`(`usage.ts:274-310`, `:306`)는 이미 모든 계정에 `accountCliLimits(db, a.id, nowMs)`를 부른다.
  - 큐 엔진: `src/engine/engine.ts:606`(작업 · 검토 실행) · `:1303`(감독 실행)에서 이미 `recordRateLimits(this.db, ..., res.rateLimits)`를 부른다 — 엔진을 고칠 필요 없다.
  - CLI 대화: `src/agent/cli-turn.ts:503`에서 이미 `recordRateLimits(db, account?.id, r.rateLimits)`를 부른다.
- **Codex 실행기 · 대화 코드**:
  - 큐 실행기: `src/engine/runners/codex.ts:7-54` — `codex exec --json --skip-git-repo-check -C <cwd> ... -`로 돌리고, `req.account?.config_dir`이 있으면 `env.CODEX_HOME`을 설정한다(17행). `onLine`(24-38행)은 `item.completed` · `item.started` · `codexTurnUsage(ev)`(`turn.completed`) · `error` · `turn.failed`만 읽고 `thread.started`와 `rateLimits`는 다루지 않는다. 반환(46-52행)에 `rateLimits`가 없다.
  - CLI 대화: `src/agent/cli-turn.ts:173`에서 `account?.config_dir`을 `env.CODEX_HOME`으로 설정한다. `rateLimits = rateLimitCollector()`(178행)와 `out.rateLimits = rateLimits.list()`(404행)는 이미 있지만 `onCodex`(278-306행)는 `thread.started`(`out.cliSession = ev.thread_id`, 279행) · `error` · `turn.failed` · `turn.completed` · `item.completed`만 읽는다.
  - 샌드박스: `src/engine/sandbox.ts:158-170` — 큐 작업이 샌드박스 안에서 돌아도 Codex는 자기 새 세션 파일을 `<CODEX_HOME>/sessions`에 쓸 수 있게 열어 두고(162행 주석), Iris 실행기 프로세스 자체는 샌드박스 밖에서 돈다.
- **에이전트 관측 메모(2026-12-04)**: `~/.codex/sessions/<년>/<월>/<일>/rollout-*.jsonl` 줄에 `"rate_limits":{"limit_id":"codex","primary":{"used_percent":11.0,"window_minutes":300,"resets_at":<초 단위 시각>},"secondary":{"used_percent":17.0,"window_minutes":10080,"resets_at":…},"credits":{…}}` 꼴이 남는다.
- **작업자가 먼저 확인할 것**(모델을 부르지 않고 기존 기록 · CLI 도움말로만 확인):
  1. `codex exec --json` 출력 흐름에 `rate_limits`가 오는지 확인한다(기존 Iris의 codex 실행 로그가 있으면 확인하되, 확인하려고 모델 요청을 새로 보내지 않는다).
  2. 기존 rollout 파일의 줄 한두 개에서 `rate_limits`의 실제 JSON 중첩 자리(예: `ev.payload.rate_limits` vs `ev.rate_limits`), `limit_id`가 `'codex'` 말고 다른 값으로도 오는지, 파일 이름에 `thread.started`의 `thread_id`가 들어가는지 구조(키 이름 · 자료형)만 확인한다. **실제 파일의 대화 글 · 프롬프트 · 토큰 · 메일 주소 · 식별자는 코드 · 시험 · 보고에 옮기지 않는다.**

## 고칠 것
1. **순수 해석 함수 (`src/engine/tokens.ts`)**:
   - `codexRateLimits(ev: unknown): RateLimitObs[]`를 더한다(문자열이면 `JSON.parse`, 전체 `try/catch`로 감싸 예외를 던지지 않고 꼴이 안 맞으면 `[]`).
   - 확인한 고정 경로(`ev.rate_limits` · `ev.payload?.rate_limits` 등, 위 확인 결과에 맞춰 좁게 고정)에서 `rate_limits` 객체를 읽는다.
   - `limit_id`가 비지 않은 문자열이면서 `'codex'`가 아니면 무시한다(다른 세부 버킷이 기본 창을 덮어쓰지 않게).
   - `primary` · `secondary`를 읽어 `window_minutes === 300`이면 `'five_hour'`, `10080`이면 `'seven_day'`로 바꾼다. 모르는 `window_minutes` · 숫자가 아닌 값 · 음수 · 범위 밖 `used_percent`(0 미만 또는 100 초과) · 양수가 아닌 `resets_at`은 버린다.
   - `utilization = Math.round(used_percent * 100) / 10000`(0 ~ 1 실수, 부동소수점 꼬리 방지), `resets_at = Math.round(resets_at * 1000)`(초 → 밀리초), `status = null`. `credits` · `thread_id` · 그 밖의 칸은 옮기지 않는다.
   - `rateLimitCollector(parse = claudeRateLimits)`로 해석 함수를 선택 인자로 받게 넓힌다(기본값은 기존과 같아 호출부 호환).
2. **rollout 파일 읽기 · 큐 실행기 (`src/engine/runners/codex.ts`)**:
   - `readCodexRolloutLimits(codexHome: string, opts: { threadId?: string | null; sinceMs: number; nowMs?: number }): RateLimitSeen[]`를 내보낸다.
     - 오직 `join(codexHome, 'sessions')` 아래의 `rollout-*.jsonl`만 본다(`auth.json` · `config.toml` 등 다른 파일은 열지 않는다).
     - `threadId`가 있으면 파일 이름에 `threadId`가 든 `rollout-*.jsonl`을 우선 찾는다(연/월/일 폴더, 최대 깊이 3, 최신 날짜부터). 없거나 `threadId`로 못 찾으면 `mtimeMs >= opts.sinceMs - 2000`인 가장 최근 `rollout-*.jsonl` 하나만 본다. 맞는 파일이 없으면 `[]`.
     - 줄마다 `codexRateLimits`로 읽어 창(`five_hour` · `seven_day`)별 **마지막 관측**과 `observed_at: opts.nowMs ?? Date.now()`를 돌려준다. 폴더 없음 · 권한 오류 · 파싱 오류는 모두 `try/catch`로 `[]`.
   - `codexRunner.run(req)`에서:
     - `startedAt = Date.now()`, `limits = rateLimitCollector(codexRateLimits)`, `threadId: string | null = null`.
     - `onLine`에서 `ev.type === 'thread.started' && typeof ev.thread_id === 'string'`이면 `threadId`를 잡고, 모든 JSON 줄에 `limits.see(ev)`를 부른다(출력 흐름에 값이 오면 바로 쓴다).
     - `exec`가 끝난 뒤 출력 흐름에서 얻은 관측이 비었고 `!r.spawnError`이고 `req.account`가 있으면 `readCodexRolloutLimits(req.account.config_dir || env.CODEX_HOME || join(homedir(), '.codex'), { threadId, sinceMs: startedAt })`로 보충한다.
     - `claudeRunner`와 마찬가지로 모든 반환 경로(성공 · 실패 · 한도 · 시간 초과 · 취소)에 `rateLimits`를 싣는다.
3. **CLI 대화 (`src/agent/cli-turn.ts`)**:
   - `runCli`의 `rateLimits`(178행)를 `runner === 'codex'`일 때 `rateLimitCollector(codexRateLimits)`로 만든다.
   - `onCodex`(278행~)에서 `rateLimits.see(ev)`를 부른다.
   - `exec` 종료 뒤(404행 부근) `runner === 'codex' && out.rateLimits.length === 0 && !r.spawnError && account`이면 `readCodexRolloutLimits(account.config_dir || env.CODEX_HOME || join(homedir(), '.codex'), { threadId: out.cliSession, sinceMs: startedAt })`로 채운다. `runCliTurn:503`이 이미 `recordRateLimits`를 부른다.
4. **출력 정리 (`src/engine/runners/types.ts`, 필요할 때만)**:
   - `RunResult.rateLimits`(73행) 주석의 "Claude만 알려 준다"를 사실에 맞게 고친다.
   - 만약 `codex exec --json` 출력 흐름에 실제로 `rate_limits` 줄이 온다면 `withoutRateLimitEvents`가 그 줄도 걸러 `classifyFailure`의 `RATE_RE`에 오탐되지 않게 한다(rollout 파일에서만 읽는다면 `r.output`에 섞이지 않으므로 필터 변경은 불필요 — 그래도 `codexRunner`가 출력 흐름에서 `rate_limits`를 받은 경우 실패 분류 오탐이 없는지 시험으로 확인한다).

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- **읽는 길: 출력 흐름 우선 → 없으면 이번 실행의 rollout 파일 보충** — `codex exec --json` 출력 흐름에 `rate_limits`가 오면 Claude와 똑같이 메모리에서 바로 읽고, 오지 않을 때만 방금 끝난 실행이 `<CODEX_HOME>/sessions/`에 쓴 `rollout-*.jsonl`에서 `rate_limits` 숫자만 읽는다.
- **읽는 시점: 실행 직후만(조회 API에서 파일 스캔 금지)** — `GET /api/accounts/*`나 `GET /api/sessions/:id`에서 파일 시스템을 훑지 않고 Claude와 같이 실행이 끝날 때 DB(`account_cli_limits`)에 남긴다. 페이지 로드 지연이 없고 "CLI 관측 · 마지막 실행 때의 값" 의미가 일치한다.
- **`status`는 `null`** — Codex `rate_limits`에는 Claude의 `allowed_warning` · `rejected` 상태 문자열이 없으므로 임의 문턱으로 상태를 지어내지 않는다.
- **표 · 대화 머리줄 · `sessionAccount` 변경은 U3(과 U2)로 미룸** — U1은 Codex 관측이 `account_cli_limits`에 쌓이게 하는 데까지만 맡아 변경 파일 수를 6개 안쪽으로 묶는다(단 `runUsageByAccount`는 이미 전 계정의 `accountCliLimits`를 읽으므로 `iris usage --accounts`와 웹 아래 표에는 바로 반영된다).

## 하지 않을 것
- AI 공급자의 키 · 토큰을 저장하거나, Codex · Claude · agy의 자격 증명 파일(`auth.json` · 로그인 토큰 파일 · 키체인)을 읽거나 가져오지 않는다. `rollout-*.jsonl`에서도 사용률(`used_percent`) · 창 길이(`window_minutes`) · 초기화 시각(`resets_at`)만 꺼내고 대화 내용 · `credits` · `thread_id` · 메일 주소 · 계정 식별자를 DB · 로그 · 응답에 싣지 않는다.
- 사용량을 읽으려고 모델을 부르지 않는다(한도를 쓰는 요청 금지).
- 사용자의 전역 codex · agy · claude 설정을 바꾸지 않는다. 로그인 명령을 실행하지 않는다.
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 쓰지 않는다.
- `src/core/db.ts` · `src/core/usage.ts` · `src/engine/engine.ts` · `src/server/server.ts` · `src/cli/` · `web/` · `README.md`를 고치지 않는다(U2 · U3 범위).
- `docs/working-rules.md` · `docs/tasks/_common.md`(보호 경로)를 고치지 않는다.
- 지나간 rollout 파일이나 지난 실행 로그를 거슬러 일괄 채우기(backfill)를 만들지 않는다. 지나간 DB 기록을 고쳐 쓰지 않는다.
- 새 npm 패키지를 더하지 않는다. 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다. 범위 밖 다듬기를 하지 않는다.

## 테스트 (먼저 실패를 본다)
새 시험 파일 `test/codex-limits.test.ts`에 작성한다. 실제 `codex` CLI · 실제 `~/.codex` · 실제 모델을 부르지 않는다(임시 폴더 `CODEX_HOME`과 `PATH` 앞의 가짜 `codex` 스크립트 · 지어낸 값만 사용).
- **순수 해석 (`codexRateLimits`, 먼저 실패)**:
  - `primary`(300분, `used_percent: 11.0`, 초 단위 `resets_at`) + `secondary`(10080분, `used_percent: 17.0`) → `five_hour`(0.11, ms), `seven_day`(0.17, ms), `status: null`. 결과 키가 `['window','utilization','resets_at','status']`뿐(`credits` 등 미포함).
  - `limit_id`가 `'other_bucket'`이면 무시(`[]`). `window_minutes`가 300 · 10080이 아니면 무시.
  - `used_percent`가 문자열이거나 음수/100 초과, `resets_at` 누락, 깨진 JSON 문자열, `null` → 예외 없이 `[]`.
- **rollout 파일 읽기 (`readCodexRolloutLimits`)**:
  - 임시 `CODEX_HOME/sessions/2026/12/04/rollout-2026-12-04-th-1.jsonl`에 `rate_limits` 줄 두 개(창별 마지막 것이 남음) + 대화 텍스트(옮겨지지 않음) → 마지막 관측 반환.
  - 다른 파일(`th-other`)이 더 새로워도 `threadId: 'th-1'`이 일치하는 파일을 고른다.
  - `threadId`가 없을 때는 `mtimeMs >= sinceMs - 2000`인 최신 파일만 읽고, `sinceMs`보다 오래된 파일은 무시한다.
  - `sessions/` 폴더가 없거나 비어 있으면 `[]`. `CODEX_HOME/auth.json`이 없거나 읽기 불가여도 영향 없음.
- **실행기 · 저장 통합**:
  - 가짜 `codex` 스크립트(`PATH` 앞) + 임시 `config_dir`로 `codexRunner.run` 실행: (a) 스크립트가 임시 `CODEX_HOME/sessions/.../rollout-...-th1.jsonl`을 쓰고 정상 종료 → `res.rateLimits`에 5시간 · 7일 창이 실림; (b) 실패(exit 1, 일반 오류)로 끝나도 `res.rateLimits`가 실리고 `failureClass === 'error'`(`rate_limit` 오탐 없음); (c) 출력 흐름에 `rate_limits`가 직접 오면 rollout 없이도 실림.
  - `cli-turn`(`enqueueTurn`, `test/cli-chat.test.ts`와 같은 가짜 `codex` 방식)으로 계정이 있는 Codex 대화 1턴 → `account_cli_limits`에 2행 저장되고 `runUsageByAccount`의 `limits`에 잡힌다. 계정 없는 Codex 대화 → 저장되지 않는다.
- 돌리기: `node --test test/codex-limits.test.ts test/real-usage.test.ts test/runners.test.ts test/cli-chat.test.ts`, `npm run typecheck`. 끝내기 전에 전체 `npm test`와 `CLAUDECODE=1 npm test`를 각각 한 번 돌려 모두 통과시킨다.

## 끝난 상태 (작업자가 스스로 확인)
- 위 새 시험이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `npm test`, `CLAUDECODE=1 npm test`가 모두 통과한다.
- `git diff --stat`에 `src/engine/tokens.ts`, `src/engine/runners/codex.ts`, `src/agent/cli-turn.ts`, (필요 시) `src/engine/runners/types.ts`, `test/codex-limits.test.ts`, 이 지시서 사본만 있다(코드 · 시험 4 ~ 5개, `db.ts` · `web/` · 보호 경로 없음).

## 보고에 적을 것
- "작업자가 먼저 확인할 것" 결과: `codex exec --json` 출력 흐름에 `rate_limits`가 오는지, rollout 줄의 실제 JSON 중첩 자리와 `limit_id` · 파일명 규칙(대화 내용 · 비밀값 없이 키 이름만).
- 먼저 떨어진 시험 이름, 돌린 명령과 결과 수(`npm test` · `CLAUDECODE=1 npm test` 각각).
- 뒤 작업(U2 · U3)이 알아야 할 함수 이름 · 시그니처(`codexRateLimits`, `rateLimitCollector`, `readCodexRolloutLimits`).

## 덧붙임 — 에이전트(주 세션)가 직접 확인한 사실 (2026-12-04, 초안 뒤에 더함)
위 "작업자가 먼저 확인할 것"을 주 세션이 대신 확인했다. 작업자는 이 확인을 하려고 사용자의 `rollout-*.jsonl`을 열지 않는다(이 관측을 따르고, 시험은 아래 짜임대로 지어낸 가짜 줄로 쓴다).
- rollout 파일에서 `rate_limits`는 `type: "event_msg"`이고 `payload.type: "token_count"`인 줄의 **`payload.rate_limits`**에 있다(줄의 최상위 키: `timestamp, ordinal, type, payload`). 본 파일 하나(26줄)에 그런 줄이 2개였다.
- `payload.rate_limits`의 키: `limit_id, limit_name, primary, secondary, credits, individual_limit, spend_control_reached, plan_type, rate_limit_reached_type`. 본 값의 `limit_id`는 `"codex"`. `primary` · `secondary`의 키: `used_percent, window_minutes, resets_at`(`resets_at`은 초 단위).
- 파일 이름(`rollout-<날짜시각>-<uuid>.jsonl`)의 uuid는 그 파일 `session_meta` 줄의 `payload.id`와 같았다. 이것이 `codex exec --json`의 `thread.started.thread_id`와 같은 값인지는 확인하지 않았다.
- Iris 운영 홈의 로그 · 증거 폴더에는 `rate_limits`라는 글이 없었다(codex 출력이 거기에 통째로 남는지는 확인하지 않았다). 즉 `codex exec --json` 출력 흐름에 값이 오는지는 여전히 **모른다** — 흐름 우선 · rollout 보충이라는 위 설계를 그대로 따른다.
