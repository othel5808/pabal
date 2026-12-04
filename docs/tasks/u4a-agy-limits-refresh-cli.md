# 작업 t_qv3vq8gd: [기능 1/2] agy 한도 실행 없이 읽어 오는 새로고침 — 조회 · 저장 · API · CLI

## 무슨 일 (2026-12-05)
Iris는 agy(Antigravity CLI) 계정의 한도 사용률을 agy 작업 실행(`agyRunner.run`)이나 agy 대화(`runCli`)가 끝난 뒤에만 `probeAgyUsage`(`agy -p "/usage"`, 모델 호출 없음 · 토큰 0 · 60초 쿨다운)로 읽어 `account_cli_limits`에 저장한다. 그래서 Iris에서 agy를 한 번 돌리기 전에는 `iris account usage` · `iris usage --accounts` · 웹 "AI 계정" 화면 · 대화 머리줄에 agy 한도가 "관측 전"으로 남는다.

이 작업(1/2)은 **사용자가 시킬 때** agy 계정의 한도를 실행 없이 읽어 `account_cli_limits`에 저장하는 공통 조회 · 저장 함수, 서버 API(`POST /api/accounts/:id/refresh-limits`), 터미널 명령(`iris account usage --refresh [<계정>]`)을 만든다. 웹 "AI 계정" 화면의 단추와 `README.md` 갱신은 다음 작업(2/2)에서 한다.

## 사용자가 정한 것
- 사용자(2026-12-05): 에이전트의 물음 "이어서 큐에 올릴 후속 작업을 골라 주세요. 모두 오늘 밤 확인에서 나온 것입니다."에 "agy 한도 새로고침"을 고름. 그 선택지의 설명: "agy는 Iris에서 한 번 돌리기 전에는 한도가 "관측 전"으로 나옵니다. 돌리지 않아도 읽어 오는 단추를 더합니다."

## 확인한 사실 (`planner-next` `e3bd6fc`)
- **기존 agy `/usage` 조회 (`src/engine/runners/agy.ts`)**:
  - `:12` `export const agyUsageProbe = { enabled: process.env.IRIS_TEST !== '1', minIntervalMs: 60_000, timeoutMs: 10_000 };`
  - `:14-20` 모듈 수준 상태 `lastProbeAt`, `inflight: Promise<RateLimitSeen[]> | null`, 초기화 함수 `resetAgyUsageCache()`.
  - `:28-31` `probeAgyUsage(env, opts?: { nowMs?: number; force?: boolean; cwd?: string; signal?: AbortSignal }): Promise<RateLimitSeen[]>`. `!agyUsageProbe.enabled || opts?.signal?.aborted`이면 즉시 `[]`.
  - `:42-61` `sharedProbe`: `inflight`가 있으면 같은 Promise 공유, `!opts?.force && lastProbeAt && Date.now() - lastProbeAt < agyUsageProbe.minIntervalMs`이면 `[]`, 아니면 `lastProbeAt = Date.now()` 뒤 `exec({ cmd: 'agy', args: ['-p', '/usage'], cwd: opts?.cwd ?? tmpdir(), env, stdin: '', timeoutMs: agyUsageProbe.timeoutMs })` 실행(`:48`). `r.code !== 0 || r.timedOut || r.aborted || r.spawnError`이거나 예외가 나면 조용히 `[]`. 성공 시 `agyUsageLimits(r.output)`(`src/engine/tokens.ts:139-166`)에 `observed_at`을 붙여 돌려준다.
  - 실행 뒤 자동 호출 자리: `src/engine/runners/agy.ts:113`(`agyRunner.run`, `req.env` 전달) · `src/agent/cli-turn.ts:383`(`runCli`, `workerEnv` 전달, 저장은 `:515` `recordRateLimits`).
- **계정의 설정 폴더 · 환경**:
  - agy는 계정별 로그인 폴더(`config_dir`)를 지원하지 않고 CLI의 기본 로그인 하나를 쓴다(`src/agent/cli-turn.ts:175-176`, `src/cli/main.ts:426`, `web/src/pages/Accounts.tsx:23`).
  - `workerEnv(home, null)`(`src/engine/guard.ts:95-97,116-130`)은 `IRIS_*` · `GIT_CONFIG_*` 환경 변수를 빼고 `${home}/shims`를 `PATH` 앞에 두며, `repo`가 `null`이면 git을 부르지 않는다.
- **테스트 환경 가드 선례**:
  - `src/core/util.ts:51-57` `resolveHome`: `IRIS_TEST=1`이면 운영 `~/.iris`를 열지 못하게 막는다(H-19).
  - `src/engine/logincheck.ts:544` `authCompare.enabled = process.env.IRIS_TEST !== '1'`은 자동 부가 조회만 끄고, 사용자가 명시적으로 부르는 `checkLogins` (`:492-504`, `iris doctor --live`)는 `IRIS_TEST=1`에서도 돌아 `PATH` 앞 대역 CLI로 시험한다.
- **저장 · 조회 · 이벤트 (`src/core/`)**:
  - `account_cli_limits` 표(`src/core/db.ts:1063-1071`, `PRIMARY KEY (account_id, window)`): `recordRateLimits(db, accountId, limits)`(`src/core/usage.ts:204-216`)가 `WHERE excluded.observed_at >= account_cli_limits.observed_at`로 단조 갱신한다. `account_states`는 건드리지 않는다.
  - `accountCliLimits(db, accountId, nowMs)`(`src/core/usage.ts:235-252`), `accountUsage(db, nowMs)`(`:148-173`, `cli_limits` `:168`), `sessionAccount(db, sessionId, nowMs)`(`:264-295`), `runUsageByAccount(db, since, nowMs)`(`:307-343`) 모두 `account_cli_limits`를 그대로 읽는다.
  - `resolveRef(db, 'accounts', ref, '계정')`(`src/core/config.ts:32-36`): 없으면 `IrisError('not_found', ..., 404)`.
  - `emit(db, ...)`(`src/core/events.ts:14-20`): `events` 표에 남기면 서버 SSE(`/api/stream`, `src/server/server.ts:628-658`)가 열어 둔 웹 화면의 `useData`를 자동으로 다시 읽게 한다(`web/src/api.ts:69-85,195-214`).
- **서버 (`src/server/server.ts`)**:
  - `:111` `ACTOR = 'user:web'`.
  - `:170-180` 계정 경로(`GET /api/accounts`, `GET /api/accounts/usage`, `GET /api/accounts/run-usage`, `POST /api/accounts`, `PATCH /api/accounts/:id`, `DELETE /api/accounts/:id`, `POST /api/accounts/:id/clear`).
  - 요청 보호: `hostAllowed`(`:553-557,586`), `sameSite`(`:543-551,588` — 다른 출처 `Origin`이면 403 `cross_site`), `authorized`(`:523-532,595`), non-GET/DELETE의 `application/json` 검사(`:605` — 아니면 415). `originRequired`(`:538-540,596`)는 대화 생성 · 설정 변경 · 이어 가기 세 경로만 묶는다(`POST /api/accounts/:id/clear` · `POST /api/mail/sync` 등은 일반 POST 보호를 쓴다).
- **CLI (`src/cli/main.ts`)**:
  - `:48` `ACTOR = 'user:cli'`. `account` 하위 명령(`add` · `rename` · `set` · `rm` · `clear`, `:420-450`)은 모두 `ACTOR`를 쓴다(`noteActor`는 프롬프트에 실리는 글 · 결정 · 취소 · 치우기 · 예정 작업 전용, `:50-68`).
  - `:85` `BOOL` 집합에 `'refresh'`가 아직 없다.
  - `:232` 도움말 `iris account usage`.
  - `:388-405` `accountUsageCmd(db, a)`(동기 함수), `:407-452` `accountCmd(db, a)`(동기 함수, `:409` `if (sub === 'usage') return accountUsageCmd(db, a)`), `:1337` `else if (cmd === 'account' || cmd === 'accounts') accountCmd(db, a);`(`await` 없음).
  - `:1383-1389` `IrisError`는 `--json`이면 `{ error: { code, message } }`, 아니면 `오류: …`(stderr)와 `process.exitCode = 1`.
- **기존 agy 시험 (`test/agy-limits.test.ts`)**:
  - `:20-25` `USAGE_TEXT`, `:66-108` `AGY_STUB` · `stubBin(usage, exit, hang)`(`agy.usage`, `agy.usage.exit`, `agy.usage.hang`/`release`, `agy.calls`), `:122-133` `withProbe`.

## 고칠 것
1. **상세 조회 · 수동 새로고침 (`src/engine/runners/agy.ts`)**:
   - 결과 타입을 정의한다:
     - `export type AgyProbeErrorReason = 'spawn' | 'timeout' | 'aborted' | 'exit' | 'empty';`
     - `export type AgyProbeResult = { status: 'ok'; limits: RateLimitSeen[] } | { status: 'cooldown'; retryAfterSec: number; limits: [] } | { status: 'error'; reason: AgyProbeErrorReason; message: string; limits: [] };`
   - 기존 `sharedProbe`를 `AgyProbeResult`를 돌려주는 공통 내부 함수(`runSharedProbe`)로 다듬어, `inflight: Promise<AgyProbeResult> | null`과 `lastProbeAt` · `agyUsageProbe.minIntervalMs`(60초) · `agyUsageProbe.timeoutMs`(10초)를 자동 조회와 수동 새로고침이 **함께** 쓰게 한다(`resetAgyUsageCache()`도 둘 다 초기화).
     - 진행 중인 조회(`inflight`)가 있으면 같은 Promise를 공유한다(실행 뒤 자동 조회나 중복 클릭이 겹쳐도 `agy -p "/usage"`는 한 번만 뜬다).
     - `!opts?.force && lastProbeAt && Date.now() - lastProbeAt < agyUsageProbe.minIntervalMs`이면 `{ status: 'cooldown', retryAfterSec: Math.max(1, Math.ceil((agyUsageProbe.minIntervalMs - (Date.now() - lastProbeAt)) / 1000)), limits: [] }`.
     - 실행은 지금처럼 `exec({ cmd: 'agy', args: ['-p', '/usage'], cwd: opts?.cwd ?? tmpdir(), env, stdin: '', timeoutMs: agyUsageProbe.timeoutMs })` 한 가지만 쓴다.
     - 실패 분류(`r.output` · `r.spawnError` 원문을 `message`에 절대 싣지 않는다):
       - `r.spawnError` → `reason: 'spawn'`, `message: 'agy 명령을 실행하지 못했습니다. agy CLI가 설치돼 있고 PATH에 있는지 확인하세요.'`
       - `r.timedOut` → `reason: 'timeout'`, `message: \`agy 한도 조회가 제한 시간(${Math.round(agyUsageProbe.timeoutMs / 1000)}초)을 넘겼습니다.\``
       - `r.aborted` → `reason: 'aborted'`, `message: '한도 조회가 중단됐습니다.'`
       - `r.code !== 0` → `reason: 'exit'`, `message: \`agy 한도 조회가 실패했습니다(종료 코드 ${r.code ?? '?'}). 터미널에서 agy 로그인 상태를 확인하세요.\``
       - `agyUsageLimits(r.output).length === 0` → `reason: 'empty'`, `message: 'agy 출력에서 한도 정보를 읽지 못했습니다. 터미널에서 agy 로그인 상태를 확인하세요.'`
       - 예외 catch → `reason: 'spawn'`, `message: 'agy 한도 조회 중 오류가 발생했습니다.'`
   - 기존 `probeAgyUsage(env, opts)`는 겉모습과 동작을 **그대로** 유지한다(`!agyUsageProbe.enabled || opts?.signal?.aborted`이면 `[]`, 그 밖에는 `untilAborted(runSharedProbe(env, opts).then((r) => r.limits), opts?.signal)`).
   - `export function probeAgyUsageManual(env: NodeJS.ProcessEnv, opts?: { nowMs?: number; force?: boolean; cwd?: string; signal?: AbortSignal }): Promise<AgyProbeResult>`를 더한다:
     - 명시적 사용자 요청 전용이므로 `agyUsageProbe.enabled`(`IRIS_TEST=1` 자동 조회 끄기)에 막히지 않는다(단, `opts?.signal?.aborted`이면 즉시 `{ status: 'error', reason: 'aborted', ... }`).
     - `runSharedProbe`를 쓰므로 쿨다운 · `inflight` 공유를 그대로 따른다. 호출자 `signal`이 취소되면 공유 조회를 끊지 않고 호출자만 즉시 `aborted` 결과를 받는다.
   - `export async function refreshAgyLimits(db: Db, opts: { ref?: string | null; actor: string; env?: NodeJS.ProcessEnv; nowMs?: number; force?: boolean; signal?: AbortSignal }): Promise<AgyRefreshResult>`를 더한다:
     - `AgyRefreshResult`: `{ status: 'ok' | 'cooldown' | 'error' | 'no_accounts'; message: string; retry_after_sec?: number; reason?: AgyProbeErrorReason; accounts: { id: string; name: string; cli_limits: CliLimits }[] }`.
     - `opts.ref`가 있으면 `resolveRef(db, 'accounts', opts.ref, '계정')`으로 찾는다(없으면 404 `not_found`). `runner !== 'agy'`이면 `new IrisError('unsupported_runner', '한도 새로고침은 agy 계정만 지원합니다. Claude · Codex 계정은 실행 뒤에만 읽힙니다.', 400)`을 던진다.
     - `opts.ref`가 없으면 `SELECT * FROM accounts WHERE runner = 'agy' ORDER BY created_at` 전부. 하나도 없으면 `agy`를 부르지 않고 `{ status: 'no_accounts', message: '등록된 agy 계정이 없습니다.', accounts: [] }`.
     - 환경은 `opts.env ?? workerEnv(db.home, null)`로 넘겨 `probeAgyUsageManual`을 **한 번** 부른다(agy 계정이 여럿이어도 기본 로그인 하나를 쓰므로 한 번만).
     - `status === 'ok'`이면 대상 계정마다 `recordRateLimits(db, a.id, res.limits)`를 부르고, `emit(db, { type: 'account.limits_refreshed', actor: opts.actor, message: \`agy 한도 새로고침: ${targets.map((a) => a.name).join(', ')}\`, data: { account_ids: targets.map((a) => a.id), windows: res.limits.length } })`를 남긴 뒤 `{ status: 'ok', message: \`agy 한도를 새로고침했습니다(${targets.map((a) => a.name).join(', ')}).\`, accounts: ... }`를 돌려준다.
     - `status === 'cooldown'`이면 DB · 이벤트를 건드리지 않고 `{ status: 'cooldown', retry_after_sec: res.retryAfterSec, message: \`방금 한도를 읽었습니다. ${res.retryAfterSec}초 뒤에 다시 시도하세요.\`, accounts: ... }`(현재 저장된 `cli_limits`).
     - `status === 'error'`이면 DB · 이벤트를 건드리지 않고 `{ status: 'error', reason: res.reason, message: res.message, accounts: ... }`(현재 저장된 `cli_limits`).
     - 에이전트가 실행 중이어도 막지 않고 그대로 허용한다(`tmpdir()`에서 읽기 전용 `/usage`, `recordRateLimits`는 `observed_at` 기준 단조 갱신, `account_states` 미변경).
2. **서버 API (`src/server/server.ts`)**:
   - `// ── 계정 ──` 묶음(`POST /api/accounts/:id/clear` 바로 뒤, `:180` 부근)에 경로 하나를 더한다:
     - `route('POST', '/api/accounts/:id/refresh-limits', ({ params }) => refreshAgyLimits(db, { ref: params[0]!, actor: ACTOR }));`
   - 기존 서버 보호(`hostAllowed`, `sameSite`, `authorized`, `application/json` Content-Type 검사)를 그대로 탄다. `GET` 요청이나 `GET /api/accounts/usage` · `GET /api/accounts/run-usage`에서는 절대 조회하지 않는다.
3. **CLI (`src/cli/main.ts`)**:
   - `BOOL`(`:85`)에 `'refresh'`를 더한다.
   - `accountCmd`(`:407`)와 `accountUsageCmd`(`:388`)를 `async`로 바꾸고 `main()`(`:1337`)에서 `await accountCmd(db, a)` 한다. `accountCmd`에서 `if (sub === 'usage') return accountUsageCmd(db, a, ref);`.
   - `accountUsageCmd(db, a, ref)`:
     - `--refresh`가 없으면: `ref`가 같이 왔을 때 `new IrisError('bad_args', '특정 계정을 지정하는 것은 --refresh와 함께 씁니다: iris account usage --refresh [<계정>]')`를 던지고, `ref`가 없으면 기존 표 · `--json`(`accountUsage(db)` 배열) 출력을 한 글자도 바꾸지 않는다.
     - `--refresh`가 있으면: `const r = await refreshAgyLimits(db, { ref: ref ?? null, actor: ACTOR });`, `const rows = accountUsage(db);`. `r.status === 'error'`이면 `process.exitCode = 1`.
     - `--json` 출력: `{ refresh: r, accounts: rows }`.
     - 사람용 출력: `r.status === 'ok'`이면 초록색 `r.message`, `'cooldown'`이면 노란색 `r.message`, `'no_accounts'`이면 흐린 `r.message`, `'error'`이면 stderr에 빨간색 `오류: ${r.message}`를 먼저 찍고, 이어서 기존 사용량 표(새로고침된 또는 유지된 `알려 준 한도` 포함)를 그대로 출력한다.
   - 도움말 `:232` 줄을 갱신한다:
     - `  iris account usage [--refresh [<계정>]]   계정별 사용량(오늘·7일·30일), 하루 예산, 알려 준 한도. --refresh: agy 계정의 한도를 실행 없이 지금 읽어 온다(모델 호출 없음)`

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- **지시서 1/2 · 2/2 분할**: 엔진 · 서버 API · CLI(4개 파일)와 웹 화면 · `README.md`(4개 파일)로 나누어 지시서마다 고칠 파일을 시험 포함 6개 안쪽으로 유지한다.
- **수동 새로고침에도 60초 쿨다운 · `inflight` 공유 적용**: `agy -p "/usage"`가 6초쯤 걸리므로 연타나 중복 요청으로 프로세스가 쌓이지 않게 실행 뒤 조회와 같은 60초 쿨다운 · 진행 중 Promise를 공유하고, 쿨다운 중에는 실패가 아니라 안내(`cooldown`, `retry_after_sec`)로 돌려준다.
- **수동 조회의 `IRIS_TEST=1` 처리**: 자동 실행 뒤 조회(`probeAgyUsage`)는 기존처럼 `agyUsageProbe.enabled`(`IRIS_TEST !== '1'`)로 꺼 두어 기존 시험을 건드리지 않고, 사용자가 명시적으로 부르는 `probeAgyUsageManual` / `refreshAgyLimits`는 `logincheck.ts`의 `checkLogins`처럼 `IRIS_TEST=1`에서도 동작하게 하여 CLI 하위 프로세스 시험이 운영 `~/.iris` 보호(`IRIS_TEST=1`)를 유지한 채 대역 `agy`로 검증할 수 있게 한다.
- **API 응답 코드**: 대상 계정 없음(404) · `agy` 외 실행기(400 `unsupported_runner`)만 오류 응답으로, `agy` 실행 결과의 `ok` · `cooldown` · `error`는 `POST /api/mail/sync`와 같이 HTTP 200의 구조화된 본문으로 돌려주어 웹(2/2)이 성공 · 쿨다운(경고) · 실패(오류)를 구분해 표시하게 한다.
- **API 보안 경계**: `originRequired`(대화 생성 · 설정 변경 전용)에는 넣지 않고, `POST /api/accounts/:id/clear` · `POST /api/mail/sync`와 같은 기존 POST 보호(`hostAllowed` · `sameSite` · `authorized` · `application/json`)를 쓴다.
- **에이전트 실행 중 허용**: `/usage`는 임시 폴더에서 도는 읽기 전용 조회이고 `recordRateLimits`는 `observed_at`으로 단조 갱신되므로, agy 작업 · 대화가 도는 중에도 새로고침을 막지 않는다.
- **처리자와 이벤트**: `account.limits_refreshed` 이벤트를 기존 `account` 명령과 같은 `ACTOR`(`user:cli` · `user:web`)로 남긴다(프롬프트에 실리는 결정이 아니므로 `noteActor` · `--as`는 붙이지 않는다). 이 이벤트 덕분에 CLI나 한 탭에서 새로고침하면 SSE로 열려 있는 웹 "AI 계정" 화면 두 표가 바로 갱신된다.
- **오류 글에 CLI 원문 미포함**: `r.output` · `r.spawnError` 원문을 응답 · 화면 · 이벤트에 싣지 않고 고정 문구와 종료 코드만 남겨, CLI 출력에 섞일 수 있는 토큰 · 메일 주소 유출을 원천 차단한다.

## 하지 않을 것
- 자동 주기 조회(`setInterval` · 스케줄러 · `GET` 요청 중 자동 호출)를 만들지 않는다.
- `agy -p "/usage"` 외의 명령이나 모델을 부르는 요청을 보내지 않는다. agy의 전역 설정을 바꾸거나 로그인 명령을 실행하지 않는다.
- 인증 파일 · 키체인 · 토큰 · 메일 주소 · CLI 출력 원문을 읽거나 응답 · 화면 · 로그 · 이벤트에 싣지 않는다.
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 쓰지 않는다.
- Claude · Codex 계정의 한도 새로고침을 만들지 않는다(이번 범위는 agy만).
- DB 스키마 · 마이그레이션(`src/core/db.ts`), `account_states` 상태 전이, 기존 `probeAgyUsage`의 실행 뒤 자동 조회 동작을 바꾸지 않는다. 운영 중인 DB가 고침 없이 그대로 열려야 한다.
- `web/` · `README.md`를 고치지 않는다(2/2의 몫). `docs/working-rules.md` · `docs/tasks/_common.md`(보호 경로)를 고치지 않는다.
- 새 npm 패키지를 더하지 않는다. 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다. 범위 밖 다듬기를 하지 않는다.

## 테스트 (먼저 실패를 본다)
`test/agy-limits.test.ts`에 더한다(기존 `AGY_STUB` · `stubBin` · `USAGE_TEXT` · `world`를 그대로 쓰고 실제 `agy` CLI · 실제 모델 · `~/.iris`는 쓰지 않는다).
1. **코어 `refreshAgyLimits` · `probeAgyUsageManual` (먼저 실패)**:
   - `agy` 계정이 관측 전일 때 `refreshAgyLimits(w.db, { ref: 'google', actor: 'user:test', env })` 호출 → `status: 'ok'`, `message`가 `'agy 한도를 새로고침했습니다(google).'`, `account_cli_limits`에 4행 저장(`gemini` · `claude_gpt`), `events`에 `type = 'account.limits_refreshed'`, `actor = 'user:test'` 1건, `account_states`는 빈 채로 유지.
   - 쿨다운(60초 안) 재호출 → 대역 `agy`를 두 번 부르지 않고 `status: 'cooldown'`, `retry_after_sec >= 1`, `message`가 `/^방금 한도를 읽었습니다\. \d+초 뒤에 다시 시도하세요\.$/`, 기존 `account_cli_limits` 값 유지, 새 이벤트 없음.
   - 진행 중(`hang = true`) 동시 호출 2건 → 대역 `agy` 호출 1번, 두 호출 모두 `status: 'ok'`.
   - 실패 4종(기존 관측을 미리 넣어 두고 호출해도 기존 관측과 `account_states`가 그대로 유지되는지 함께 확인):
     - `exit 1`(출력에 가짜 비밀 문자열 `'SECRET_TOKEN_12345 secret@example.test'` 포함) → `status: 'error'`, `reason: 'exit'`, `message`가 `'agy 한도 조회가 실패했습니다(종료 코드 1). 터미널에서 agy 로그인 상태를 확인하세요.'`, 응답 · 이벤트 어디에도 가짜 비밀 문자열 없음.
     - 출력이 탭 표가 아님(`'hello secret@example.test'`, exit 0) → `status: 'error'`, `reason: 'empty'`, `message`가 `'agy 출력에서 한도 정보를 읽지 못했습니다. 터미널에서 agy 로그인 상태를 확인하세요.'`, 가짜 메일 없음.
     - 시간 초과(`hang = true`, 짧은 `timeoutMs`) → `status: 'error'`, `reason: 'timeout'`, `message`에 `'제한 시간'` 포함.
     - 실행 파일 없음(빈 `PATH`) → `status: 'error'`, `reason: 'spawn'`, `message`가 `'agy 명령을 실행하지 못했습니다. agy CLI가 설치돼 있고 PATH에 있는지 확인하세요.'`.
   - `ref`가 없는 계정 → `IrisError` (`code: 'not_found'`, `status: 404`).
   - `ref`가 `claude` 또는 `codex` 계정 → `IrisError` (`code: 'unsupported_runner'`, `status: 400`, 메시지가 `'한도 새로고침은 agy 계정만 지원합니다. Claude · Codex 계정은 실행 뒤에만 읽힙니다.'`), `agy` 미호출.
   - `ref` 없이 호출했는데 `agy` 계정이 없음 → `status: 'no_accounts'`, `message`가 `'등록된 agy 계정이 없습니다.'`, `agy` 미호출.
   - `agy` 계정이 2개일 때 `ref` 없이 호출 → `agy`를 1번만 부르고 두 계정 모두에 4행 저장.
2. **서버 API (`createApp`, 먼저 실패)**:
   - `POST /api/accounts/:id/refresh-limits` (`content-type: application/json`, `{}`):
     - 성공 시 200, `status: 'ok'`, `accounts[0].cli_limits.groups`에 `gemini` · `claude_gpt`, 이어진 `GET /api/accounts/usage`에도 반영.
     - 쿨다운 중 재요청 시 200, `status: 'cooldown'`, `retry_after_sec >= 1`.
     - 없는 계정 → 404 `not_found`, `claude` 계정 → 400 `unsupported_runner`.
     - 다른 출처 `Origin: http://evil.example` → 403 `cross_site`(대역 `agy` 미호출).
     - `GET /api/accounts/:id/refresh-limits` → 404, `GET /api/accounts/usage`는 대역 `agy`를 부르지 않음.
     - `content-type` 없이 POST → 415 `bad_content_type`.
3. **CLI `iris account usage --refresh` (임시 `IRIS_HOME`, `IRIS_TEST=1`, `PATH` 앞 대역 `agy`, 먼저 실패)**:
   - `iris account usage`(--refresh 없음): `agy` 계정이 `'관측 전'`이고 대역 `agy`를 부르지 않음.
   - `iris account usage --refresh`: 종료 코드 0, 출력에 `'agy 한도를 새로고침했습니다(google).'`와 `'Gemini 5시간 0% · 7일 51% / Claude · GPT 5시간 0% · 7일 0%'`가 글자 그대로 나오고 `'관측 전'`이 사라짐.
   - `iris account usage --refresh google --json`: 종료 코드 0, JSON에 `refresh.status === 'ok'`와 `accounts` 배열.
   - `iris account usage --refresh claude-a`: 종료 코드 1, stderr에 `'한도 새로고침은 agy 계정만 지원합니다. Claude · Codex 계정은 실행 뒤에만 읽힙니다.'`.
   - `iris account usage --refresh`에서 대역 `agy`가 exit 1(가짜 비밀 문자열 출력): 종료 코드 1, stderr에 `'agy 한도 조회가 실패했습니다(종료 코드 1). 터미널에서 agy 로그인 상태를 확인하세요.'`, stdout/stderr 어디에도 가짜 비밀 문자열 없음.
   - `iris account usage google`(--refresh 없이 계정만): 종료 코드 1, stderr에 `'특정 계정을 지정하는 것은 --refresh와 함께 씁니다'`.
- 돌리기: 먼저 `node --test test/agy-limits.test.ts test/real-usage.test.ts test/run-usage.test.ts`, `npm run typecheck`. 끝내기 전에 전체 `npm test`와 `CLAUDECODE=1 npm test`를 각각 한 번 돌려 모두 통과시킨다.

## 끝난 상태 (작업자가 스스로 확인)
- 위 새 시험이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `npm test`, `CLAUDECODE=1 npm test`가 모두 통과한다.
- `git diff --stat`에 `src/engine/runners/agy.ts`, `src/server/server.ts`, `src/cli/main.ts`, `test/agy-limits.test.ts`, 이 지시서 사본만 있다(코드 · 시험 4개, `src/core/db.ts` · `web/` · `README.md` · 보호 경로 없음).

## 보고에 적을 것
- 먼저 떨어진 시험 이름, 돌린 명령과 결과 수(`npm test` · `CLAUDECODE=1 npm test` 각각).
- 2/2 작업이 쓸 정확한 API 경로 · 요청 · 응답 모양(`POST /api/accounts/:id/refresh-limits`의 200 `ok`/`cooldown`/`error`, 400 `unsupported_runner`, 404 `not_found`)과 고정 문구 목록.
- 실패 · 쿨다운 시 기존 관측 · `account_states`가 유지되고 CLI 원문이 노출되지 않음을 확인한 근거.
