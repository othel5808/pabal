# 작업 t_hkwpmm7w: [결함] agy 한도 새로고침 다듬기 — 실패 뒤 쿨다운 글이 "방금 한도를 읽었습니다", 웹 결과 배너가 단추에서 멀어 안 보임, CLI에서는 60초 쿨다운이 걸리지 않음

## 무슨 일 (2026-12-05)
오늘 새벽 "agy 한도 새로고침"이 들어갔다(`planner-next`의 `6858c85` 조회 · API · CLI, `5505659` 웹 "AI 계정" 화면 단추. 지시서 `docs/tasks/u4a-agy-limits-refresh-cli.md`, `docs/tasks/u4b-agy-limits-refresh-web.md`). 통합 가지 `4fd8610`을 임시 환경에서 실제로 돌려 본 확인에서 어색한 점 셋이 나왔다.
1. **읽기에 실패한 뒤에도 60초 쿨다운이 걸리는데, 그때 글이 "방금 한도를 읽었습니다. 55초 뒤에 다시 시도하세요."**다. 실제로는 읽지 못했다(agy 없는 서버에서 실패 배너 뒤 다시 누름).
2. **웹 결과 배너가 단추에서 먼 "사용량" 표 위에 떠서 누른 뒤 보이지 않는다.** 390폭에서는 단추를 누른 뒤 배너가 화면 위로 약 700px 밖에 있고, 1280폭에서도 단추 쪽으로 스크롤된 상태에서는 보이지 않았다. 읽는 중에는 단추에 돌림표만 보이고 "읽는 중…" 글이 보이지 않는다(접근성 글로만 있음).
3. **CLI에서는 60초 쿨다운이 걸리지 않는다.** 쿨다운 기억이 프로세스 메모리에만 있어, `iris account usage --refresh`를 10초 간격으로 두 번 부르면 agy를 두 번 부른다(대역 agy 호출 기록으로 봄). 서버(웹 · API) 안에서는 걸린다.

이 작업은 셋을 고친다: 실패 뒤 쿨다운 글을 성공 뒤와 가르고, 웹 결과를 누른 단추 바로 아래에 보이게 하며 읽는 중 글이 보이게 하고, CLI 프로세스 사이에서도 DB에 남은 관측 시각으로 60초 쿨다운이 걸리게 한다. 실행 뒤 자동 조회 · `agy -p "/usage"` 부르는 방식 · 스키마는 그대로다.

## 사용자가 정한 것
- 사용자(2026-12-05): 에이전트의 물음 "이어서 큐에 올릴 후속 작업을 골라 주세요. 모두 오늘 밤 확인에서 나온 것입니다."에 "agy 한도 새로고침"을 고름(다른 셋과 함께).
- 사용자(2026-12-05, 입력이 깨진 글자는 읽히는 대로 옮김): "확인 필요한 내용이 있으면 일단 홀딩하고 다른 진행할 수 있는 일부터 진행해줘"

이 셋을 고치라는 말은 따로 없었다. 고치기로 한 것 · 방식은 아래 "[에이전트] 판단으로 정한 것"이다.

## 확인한 사실 (planner-next 4fd8610)
- **조회 공통부** (`src/engine/runners/agy.ts`)
  - 18행 `agyUsageProbe = { enabled: process.env.IRIS_TEST !== '1', minIntervalMs: 60_000, timeoutMs: 10_000 }`. 20 ~ 21행 모듈 변수 `lastProbeAt`, `inflight`. 23 ~ 26행 `resetAgyUsageCache()`가 둘을 비운다.
  - 29 ~ 32행 `AgyProbeResult`: `ok` · `cooldown`(`retryAfterSec`) · `error`(`reason`, `message`). 쿨다운 결과에는 앞 조회가 성공했는지 실패했는지가 없다.
  - 67 ~ 95행 `runSharedProbe`: `inflight`가 있으면 그것을 함께 쓰고(68행), `!opts?.force && lastProbeAt && Date.now() - lastProbeAt < minIntervalMs`이면 `cooldown`(69 ~ 72행). 그 밖이면 **실행 전에** `lastProbeAt = Date.now()`(73행)를 찍고 `exec({ cmd: 'agy', args: ['-p', '/usage'], … })`(77행). 실패는 고정 문구(78 ~ 82행, 원문 없음), 성공은 `observed_at: opts?.nowMs ?? Date.now()`를 붙인 관측(83 ~ 85행). 그래서 실패해도 60초 쿨다운이 걸린다(어색한 점 1의 원인).
  - 43 ~ 46행 `probeAgyUsage`(실행 뒤 자동 조회 — `enabled`가 꺼져 있으면 `[]`)와 52 ~ 55행 `probeAgyUsageManual`(사용자가 시킨 조회)이 같은 `runSharedProbe`를 쓴다. 자동 조회는 180행 `agyRunner.run`과 `src/agent/cli-turn.ts:382` 근처에서 부르고, 저장은 `src/engine/engine.ts:606` · `:1303`, `src/agent/cli-turn.ts:515`의 `recordRateLimits`가 한다.
  - 110 ~ 128행 `refreshAgyLimits(db, { ref, actor, env, nowMs, force, signal })`: 대상 계정을 고르고(112 ~ 119행 — 지정 계정이 agy가 아니면 400 `unsupported_runner`, agy 계정이 없으면 `no_accounts`), `probeAgyUsageManual` 한 번(120행). 123행 쿨다운 글이 하나뿐이다: `` `방금 한도를 읽었습니다. ${res.retryAfterSec}초 뒤에 다시 시도하세요.` ``. 124행 실패는 `res.message` 그대로. 125 ~ 127행 성공이면 대상마다 `recordRateLimits` · 이벤트 `account.limits_refreshed` · `agy 한도를 새로고침했습니다(${names}).`. DB에서 쿨다운을 판정하는 곳은 없다(어색한 점 3의 원인 — CLI는 프로세스마다 `lastProbeAt = 0`에서 시작).
- **관측 저장** (`src/core/usage.ts` 204 ~ 213행 `recordRateLimits`): `account_cli_limits (account_id, window, utilization, resets_at, status, observed_at)`에 넣고, 같은 `(account_id, window)`는 `observed_at`이 같거나 새로울 때만 덮어쓴다. 표 정의 `src/core/db.ts:1063-1071` — `observed_at INTEGER NOT NULL`(밀리초, `Date.now()` 단위). 실패한 조회는 이 표에 남지 않는다.
- **부르는 곳**: 서버 `src/server/server.ts:183` `route('POST', '/api/accounts/:id/refresh-limits', ({ params }) => refreshAgyLimits(db, { ref: params[0]!, actor: ACTOR }))`. CLI `src/cli/main.ts:390-404` `accountUsageCmd` — 395행 `refreshAgyLimits(db, { ref: ref ?? null, actor: ACTOR })`(`force` 없음), 쿨다운이면 노란 글로 `r.message`(400행), 실패면 stderr `오류: …`와 종료 코드 1(397 · 402행). 두 곳 모두 쿨다운 판정을 `refreshAgyLimits` 안에 맡기므로, 판정을 `refreshAgyLimits`에서 고치면 `server.ts` · `main.ts`를 고칠 필요가 없다.
- **웹** (`web/src/pages/Accounts.tsx`)
  - 241 ~ 260행 `AccountsPage`의 상태 `refreshingId`, `refreshNote: RefreshBanner | null`(어느 계정의 결과인지 없음), `refreshSeq`와 `refreshLimits(u)` — 누르면 `setRefreshNote(null)` 뒤 `POST`, 결과를 `refreshBannerView(res)`로 담는다.
  - 286 ~ 311행 `limitsCell(u)`: `u.cli_limits != null`이면 `VStack gap={1}` 안에 관측(또는 "한도 관측 전")과, agy면 296 ~ 307행 `HStack gap={2} vAlign="center" wrap="wrap"` 안의 `Button size="sm" variant="secondary" label={refreshButtonLabel(refreshingId === u.id)} isLoading={refreshingId === u.id} isDisabled={refreshingId !== null && refreshingId !== u.id} …`. Astryx `Button`의 `isLoading`은 돌림표를 보이므로 단추 글("읽는 중…")은 화면에 보이지 않는다.
  - 415 ~ 430행 "사용량" `Block`: 416행 `{refreshNote && <Banner … isDismissable onDismiss={() => setRefreshNote(null)} collapsible={false} />}`가 표 **위**에 있다. 좁은 폭에서는 418 ~ 427행 이름 칸이 `usageLine('알려 준 한도', limitsCell(u))`로 같은 `limitsCell`을 쓴다(넓은 폭은 312 ~ 319행 `usageColumns`의 '알려 준 한도' 칸).
- **웹 순수 모듈** (`web/src/chatSettings.ts`): 475행 `canRefreshLimits`, 478행 `refreshButtonLabel(busy)` → `'읽는 중…'` / `'한도 새로고침'`, 483행 `RefreshBanner`, 486 ~ 493행 `refreshBannerView(res)` — `cooldown`이면 `res.message`를 그대로 제목으로 쓴다(서버 글이 바뀌면 배너 글도 따라 바뀐다).
- **시험** (`test/agy-limits.test.ts`)
  - 19행 `NOW = Date.parse('2026-12-04T12:00:00Z')`(고정, 이미 지난 시각). 22 ~ 24행 `T_WEEK` · `T_FIVE`는 파일을 읽는 때의 실제 시각 기준. 118 ~ 127행 `stubBin(usage, exit, hang)` 대역 agy(호출 기록 `calls()`), 137행 `usageCalls`, 371 ~ 373행 `stubEnv` · `limitRows` · `refreshEvents`, 376 ~ 386행 `fresh(fn)`(자동 조회 끔 · 쿨다운 비움).
  - 388 ~ 421행: 성공 뒤 곧바로 다시 부르면 `cooldown`, 409 ~ 412행 `message`가 `/^방금 한도를 읽었습니다\. \d+초 뒤에 다시 시도하세요\.$/`, 호출 1번.
  - 448 ~ 487행 실패 4종: 452행 `observed_at: NOW`(고정 과거)인 관측을 미리 넣고, 단계마다 `fresh`로 메모리 쿨다운을 비운 뒤 실패를 본다.
  - 526 ~ 582행 API: 성공 뒤 `cooldown`(570 ~ 575행).
  - 587 ~ 630행 CLI(`irisCli` 584 ~ 585행 — 자식 프로세스, `IRIS_TEST=1`, 임시 `--home`): 599행 `--refresh` 성공 → **606 ~ 611행 곧바로 `--refresh google --json`이 `j.refresh.status === 'ok'`(609행)** → 613행 `claude-a` → 617행 지정만 → **621 ~ 627행 실패 대역(`bad`)으로 `--refresh`가 종료 1 · 호출 1번**.
- **시험** (`test/chat-account-line.test.ts`): 148 ~ 157행 단추 노출 · 단추 글, 159 ~ 165행 `refreshBannerView`(쿨다운 제목은 받은 `message` 그대로 — 162행). `.tsx`는 시험에서 import하지 않는다.
- **README** `README.md:271`: "`--refresh`로 agy 계정의 한도를 실행 없이 지금 읽어 온다(`agy -p "/usage"`, 모델 호출 없음 · 60초 간격, …)". 고친 뒤의 동작(CLI에서도 60초 간격)과 맞는다.

## 고칠 것
1. **실패 뒤 쿨다운 글 가르기** (`src/engine/runners/agy.ts`)
   - 모듈 변수 `lastProbeFailed`(불리언)를 둔다. 공유 조회가 끝날 때 결과가 `ok`가 아니면 참, `ok`면 거짓. `resetAgyUsageCache()`가 거짓으로 되돌린다.
   - `AgyProbeResult`의 `cooldown`에 `afterFailure: boolean`을 더하고, 69 ~ 72행 쿨다운 결과에 `afterFailure: lastProbeFailed`를 싣는다.
   - `refreshAgyLimits`의 쿨다운 글: `afterFailure`면 `` `방금 한도 읽기에 실패했습니다. ${n}초 뒤에 다시 시도하세요.` ``, 아니면 지금 글 `` `방금 한도를 읽었습니다. ${n}초 뒤에 다시 시도하세요.` `` 그대로.
   - 쿨다운 자체(실패 뒤에도 60초)는 그대로 둔다. `lastProbeAt`을 실행 전에 찍는 것도 그대로.
2. **CLI 프로세스 사이의 쿨다운** (`src/engine/runners/agy.ts` `refreshAgyLimits`)
   - 대상을 고른 뒤, `probeAgyUsageManual`을 부르기 **전에**, `opts.force`가 아니면 DB에서 agy 계정 전체의 가장 새로운 관측 시각을 읽는다: `SELECT MAX(l.observed_at) AS t FROM account_cli_limits l JOIN accounts a ON a.id = l.account_id WHERE a.runner = 'agy'`.
   - `now = opts.nowMs ?? Date.now()`라 할 때 `t`가 있고 `now - agyUsageProbe.minIntervalMs < t <= now`이면 agy를 부르지 않고 `{ status: 'cooldown', retry_after_sec: n, message: `방금 한도를 읽었습니다. ${n}초 뒤에 다시 시도하세요.`, accounts: accounts() }`를 돌려준다. `n = Math.max(1, Math.ceil((agyUsageProbe.minIntervalMs - (now - t)) / 1000))`. 이벤트 · DB는 건드리지 않는다(지금 쿨다운과 같다).
   - `t > now`(시계가 어긋난 미래 관측)는 최근으로 치지 않는다 — 영영 막히지 않게.
   - 실행 뒤 자동 조회(`probeAgyUsage`)에는 이 DB 판정을 넣지 않는다(`runSharedProbe`가 아니라 `refreshAgyLimits`에만).
   - `src/server/server.ts` · `src/cli/main.ts`는 고치지 않는다(둘 다 `refreshAgyLimits`의 결과를 그대로 쓴다 — 위 "확인한 사실").
3. **웹 결과를 누른 단추 바로 아래에, 읽는 중 글이 보이게** (`web/src/pages/Accounts.tsx`)
   - `refreshNote` 상태에 어느 계정의 결과인지를 함께 담는다(예: `{id: string; banner: RefreshBanner} | null`). `refreshLimits(u)`는 결과를 `u.id`와 함께 담는다.
   - 416행의 표 위 `Banner`를 지우고, `limitsCell(u)`의 단추 `HStack`(296 ~ 307행) **바로 아래**, 같은 `VStack gap={1}` 안에 `refreshNote?.id === u.id`일 때만 같은 `Banner`(`status` · `title` · `description` · `isDismissable` · `onDismiss={() => setRefreshNote(null)}` · `collapsible={false}`)를 둔다. 넓은 폭('알려 준 한도' 칸)과 좁은 폭(`usageLine('알려 준 한도', limitsCell(u))`)이 같은 `limitsCell`을 쓰므로 한 곳만 고치면 둘 다 바뀐다.
   - 읽는 중: 단추의 `isLoading` · `isDisabled`는 그대로 두고, 같은 `HStack` 안 단추 옆에 `refreshingId === u.id`일 때 `<Text type="supporting" color="secondary">{refreshButtonLabel(true)}</Text>`를 보인다.
   - "사용량" `Block`의 `hint` 글은 바꾸지 않는다.
   - Astryx 부품과 토큰만(날 `<div>` · 손으로 적은 색 · px 금지). 390폭에서 넘치지 않게.
4. **README** (`README.md:271`): 고친 뒤 동작과 맞는지 읽어 본다. 지금 글("60초 간격")이 맞으므로 어긋난 곳이 없으면 고치지 않는다. 고쳤으면 까닭을 보고에 적는다.

고칠 파일(예상): `src/engine/runners/agy.ts`, `web/src/pages/Accounts.tsx`, `test/agy-limits.test.ts`, 이 지시서 사본 `docs/tasks/g1-agy-refresh-polish.md`. 이 밖의 파일을 고쳤으면 까닭을 보고에 적는다.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- **실패 뒤에도 쿨다운은 남기고 글만 가른다.** agy가 없거나 로그인이 풀린 상태에서 연타해도 프로세스가 쌓이지 않게 하는 지금 목적은 맞다. 글이 사실과 다른 것만 고친다. 버린 대안: 실패하면 쿨다운을 풀기 — 연타 · 겹친 요청이 실패한 agy를 계속 띄운다.
- **실패 여부는 모듈 변수 하나(`lastProbeFailed`)로 기억한다.** 쿨다운 판정 때는 `inflight`가 없으니 앞 조회가 이미 끝나 값이 정해져 있다. 자동 조회의 실패도 같은 공유 조회라 같은 글("방금 한도 읽기에 실패했습니다")이 나오는데, 실제로 그 조회가 실패했으므로 사실과 맞다.
- **CLI 쿨다운은 이미 DB에 남는 `account_cli_limits.observed_at`으로 판정한다(스키마 그대로).** 버린 대안: 쿨다운 시각을 파일 · 새 표에 적기 — 스키마 · 저장 위치가 늘어난다. 성공한 조회(수동이든 실행 뒤 자동이든)는 모두 이 표에 남으므로, "60초 안에 읽은 적이 있으면 부르지 않음"을 프로세스와 상관없이 판정할 수 있다.
- **실패한 조회는 DB에 남지 않으므로 실패 뒤 쿨다운은 프로세스 안에서만 걸린다(CLI에서는 실패 뒤 곧바로 다시 부를 수 있다).** CLI는 사람이 한 번씩 부르는 것이라 연타로 프로세스가 쌓일 일이 적고, 실패 기록을 남기려면 스키마가 바뀐다.
- **DB 판정은 대상 계정만이 아니라 agy 계정 전체의 가장 새로운 관측으로 한다.** agy는 계정별 로그인 폴더가 없어 CLI의 기본 로그인 하나를 읽으므로(`Accounts.tsx` 23행 `RUNNER_HINT.agy`), 지금 메모리 쿨다운도 계정과 상관없이 하나다. 이와 같게 둔다. 그래서 agy 계정이 둘일 때 한쪽을 방금 읽었으면 다른 쪽 지정 새로고침도 60초 쿨다운이 된다(서버의 지금 동작과 같다).
- **DB 판정은 `refreshAgyLimits`에만 둔다.** 실행 뒤 자동 조회의 동작은 바꾸지 않는다.
- **웹 결과는 누른 단추 바로 아래(같은 칸 안)에 둔다.** 버린 대안: (가) 표 바로 위에 두기 — 390폭에서는 행이 길어 여전히 단추와 멀다, (나) 단추 옆 짧은 글만 — 실패 설명(고정 문구가 길다)이 들어갈 자리가 좁고 상태 색 · 아이콘이 없다. 같은 `limitsCell`을 넓은 폭 · 좁은 폭이 함께 써서 한 곳만 고치면 된다.
- **읽는 중 글은 단추 옆 `Text`로 더한다.** 버린 대안: `isLoading`을 빼고 `isDisabled`만 두어 단추 글을 보이기 — 돌림표가 사라지고, 눌린 단추가 실제로 비활성이 되어 초점을 잃는다.

## 하지 않을 것
- 실행 뒤 자동 조회(`probeAgyUsage`)의 동작, `agy -p "/usage"`를 부르는 방식(인자 · 작업 폴더 · 제한 시간), 60초 값, `inflight` 공유를 바꾸지 않는다. DB 스키마를 바꾸지 않는다.
- `src/server/server.ts` · `src/cli/main.ts`를 고치지 않는다. API 응답 키 · HTTP 상태 · CLI 종료 코드를 바꾸지 않는다(쿨다운은 지금처럼 종료 0, 실패는 1).
- 실패한 조회를 DB에 기록하지 않는다. `account_states`(한도 판단)를 바꾸지 않는다.
- 실패 시 CLI 출력 원문(메일 주소 · 토큰이 섞일 수 있음)을 응답 · 화면 · 로그 · 이벤트에 싣지 않는다(지금의 고정 문구 그대로).
- 웹 "사용량" `Block`의 설명 글, Claude · Codex 행, "계정별 작업 실행 사용량" 표, 대화 머리줄(`accountLineView`)을 바꾸지 않는다. 화면을 열 때 자동 새로고침 · 주기 조회를 만들지 않는다.
- 웹은 Astryx 부품과 토큰만 쓴다(날 `<div>` · 손으로 적은 색 · px 금지). 390폭에서 넘치지 않게.
- 새 npm 패키지를 더하지 않는다. `docs/working-rules.md` · `docs/tasks/_common.md`(보호 경로)를 고치지 않는다. 이미 있는 `docs/tasks/` 지시서(u4a · u4b)를 고치지 않는다.
- 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다. 동작이 바뀌어 고쳐야 하는 기존 단언은 아래 "테스트"에 적은 것뿐이고, 무엇을 왜 바꿨는지 보고에 적는다. 범위 밖 다듬기를 하지 않는다.
- 시험에서 실제 agy를 부르지 않는다(대역 `stubBin`만). 시험 자료는 임시 `IRIS_HOME`(`world()` · `irisCli`의 `--home`)에만 만든다. 사용자의 `~/.iris`를 건드리지 않는다.
- 시험에 실제 시계와 견줘질 고정 날짜를 새로 박지 않는다. "최근 관측"은 `Date.now()` 기준으로 만든다(아래).

## 테스트 (먼저 실패를 본다)
`test/agy-limits.test.ts`에 더한다(그 파일의 `world` · `addAccount` · `stubBin` · `stubEnv` · `usageCalls` · `fresh` · `irisCli` · `recordRateLimits` · `agyUsageLimits`를 그대로 쓴다). 고치기 전에 새 시험이 떨어지는 것을 본 뒤 고친다. 글은 글자 그대로(쿨다운 초는 정규식 `\d+`) 단언한다.
1. **실패 뒤 쿨다운 글** (코어): 관측이 없는 agy 계정 하나, `fresh` 안에서 `stubBin(USAGE_TEXT, 1)`로 `refreshAgyLimits` → `status: 'error'`, 곧바로 같은 대역으로 다시 → `status: 'cooldown'`, `message`가 `/^방금 한도 읽기에 실패했습니다\. \d+초 뒤에 다시 시도하세요\.$/`, `retry_after_sec >= 1`, `usageCalls` 1번. 고치기 전에는 글이 "방금 한도를 읽었습니다"라 떨어진다.
   - 기존 388 ~ 421행(성공 뒤 쿨다운 글 "방금 한도를 읽었습니다")은 그대로 통과해야 한다.
2. **DB 관측으로 쿨다운** (코어, 같은 프로세스지만 `fresh`로 메모리 쿨다운을 비운 상태 = 새 CLI 프로세스와 같은 조건):
   - agy 계정에 `recordRateLimits(…, agyUsageLimits(USAGE_TEXT).map((o) => ({ ...o, observed_at: Date.now() - 10_000 })))` → `refreshAgyLimits` → `status: 'cooldown'`, `message`가 `/^방금 한도를 읽었습니다\. \d+초 뒤에 다시 시도하세요\.$/`, `1 <= retry_after_sec <= 50`, `usageCalls` 0번, 이벤트 없음. 고치기 전에는 agy를 불러 `ok`라 떨어진다.
   - 같은 꼴로 `observed_at: Date.now() - 61_000` → agy를 1번 부르고 `ok`.
   - `observed_at: Date.now() - 10_000`이어도 `force: true`면 agy를 부르고 `ok`.
   - `observed_at: Date.now() + 3_600_000`(미래) → 최근으로 치지 않아 agy를 부르고 `ok`.
   - claude 계정에만 `observed_at: Date.now() - 10_000` 관측이 있으면 agy 새로고침을 막지 않는다(`ok`, 호출 1번).
   - 지정한 agy 계정(google)은 관측이 없고 다른 agy 계정(google-2)에 10초 전 관측이 있으면 `cooldown`(agy 전체 판정 — 위 판단).
3. **CLI 두 번** (자식 프로세스, 임시 `--home`): `--refresh` 두 번을 잇달아 → 첫째 종료 0 · "agy 한도를 새로고침했습니다(google).", 둘째 종료 0 · stdout에 `/방금 한도를 읽었습니다\. \d+초 뒤에 다시 시도하세요\./`, 대역 호출 합계 1번. 고치기 전에는 호출 2번이라 떨어진다.
4. **동작이 바뀌어 고쳐야 하는 기존 단언** (587 ~ 630행 CLI 시험 — 바꾸는 것은 이것뿐):
   - 606 ~ 611행 곧바로 부른 `--refresh google --json`: 609행 `j.refresh.status`를 `'ok'` → `'cooldown'`으로 바꾸고, 그 뒤 `usageCalls(s.calls())`가 여전히 1인 것을 단언에 더한다(어색한 점 3을 고친 결과 — 60초 안의 두 번째 CLI 호출은 agy를 부르지 않는다). `Array.isArray(j.accounts)` · `google`의 `groups.length === 2` 단언은 그대로.
   - 621 ~ 627행 실패 대역(`bad`) 블록: 이제 앞선 성공 관측(DB, 60초 안) 때문에 쿨다운이 되어 실패를 볼 수 없다. 이 블록을 **첫 `--refresh` 성공(599행) 앞**, `--refresh` 없는 호출(594 ~ 597행) 뒤로 옮긴다(단언은 글자 그대로 둔다). 실패는 DB에 남지 않고 메모리 쿨다운은 프로세스마다 따로라, 뒤의 첫 성공 호출은 그대로 agy를 부른다. 옮긴 뒤 `assert.match(r.stdout, /google.*관측 전/)` 등 앞쪽 단언의 순서 의존이 없는지 확인한다.
   - 다른 기존 시험(388 · 423 · 448 · 489 · 510 · 526행)은 고치지 않고 통과해야 한다. 448행 시험은 `observed_at: NOW`(2026-12-04 고정, 이미 60초보다 오래 지남)라 DB 판정에 걸리지 않는다.
5. **웹**: `.tsx`는 Node 시험에서 import하지 않으므로 시험 대신 확인한다.
   - `npm run build:web` 통과.
   - `git grep -n "refreshNote" -- web/src/pages/Accounts.tsx`로 `Banner`가 `limitsCell` 안에서 `refreshNote?.id === u.id`(또는 같은 뜻의 비교)로만 그려지고, "사용량" `Block`의 표 위에는 없는 것.
   - `git grep -n "refreshButtonLabel(true)" -- web/src/pages/Accounts.tsx`로 읽는 중 글이 단추 옆 `Text`로 있는 것.
   - 할 수 있으면 임시 `IRIS_HOME` · 대역 agy를 PATH 앞에 둔 서버에서 "AI 계정" 화면을 1280 · 390으로 열어 단추를 누르고, 결과(성공 · 곧바로 다시 눌러 쿨다운 · agy를 PATH에서 뺀 서버에서 실패 → 다시 눌러 "방금 한도 읽기에 실패했습니다")가 단추 바로 아래에 보이는지, 읽는 중 "읽는 중…"이 보이는지, 가로 넘침이 없는지 본다. 못 했으면 못 했다고 보고에 적는다.
- 돌리기: 먼저 `IRIS_TEST=1 node --test test/agy-limits.test.ts`(고친 곳의 시험 파일만), `node --test test/chat-account-line.test.ts`, `npm run typecheck`, `npm run build:web`. 끝내기 전에 전체를 한 번씩 — `npm test`, `CLAUDECODE=1 npm test`. 둘 다 통과해야 한다.

## 끝난 상태 (작업자가 스스로 확인)
- 위 새 시험 1 ~ 3이 고치기 전에 떨어졌고 지금 통과한다. 고친 기존 단언(4)이 통과하고, 그 밖의 기존 시험은 고치지 않고 통과한다.
- `npm run typecheck`, `npm run build:web`, `npm test`, `CLAUDECODE=1 npm test`가 통과한다.
- `src/server/server.ts` · `src/cli/main.ts` · `src/core/db.ts` · `web/src/chatSettings.ts` · `docs/working-rules.md` · `docs/tasks/_common.md`가 바뀌지 않았다(`git diff --stat`).
- 실패 · 쿨다운 응답 · 이벤트 · CLI 출력 어디에도 대역의 가짜 비밀 문자열이 없다(기존 448 · 587행 시험의 단언 그대로).

## 보고에 적을 것
- 먼저 떨어진 시험 이름과 떨어진 까닭(한 줄씩), 돌린 명령과 결과 수(`npm test` · `CLAUDECODE=1 npm test` 각각), `build:web` 결과.
- 고친 기존 단언(609행 · 실패 블록 옮김)과 그 까닭.
- DB 쿨다운 판정을 넣은 자리(파일 · 함수 · 줄)와 실패 기억(`lastProbeFailed`)을 정하는 자리.
- 웹 결과 `Banner` · 읽는 중 글을 그리는 자리(파일 · 줄). 화면을 1280 · 390으로 직접 봤는지, 못 봤으면 그렇다고.
- README를 고쳤는지, 안 고쳤으면 지금 글이 맞다고 본 근거 한 줄.
- 바뀐 파일 목록. 예상 목록 밖의 파일이 있으면 까닭.
