# 작업 t_taf45yan: [화면 2/2] 웹 "AI 계정" 화면에 agy 한도 새로고침 단추 더하기 · README

## 무슨 일 (2026-12-05)
앞 작업(1/2, `u4a-agy-limits-refresh-cli.md`)으로 agy 계정의 한도를 실행 없이 읽어 오는 서버 API(`POST /api/accounts/:id/refresh-limits`)와 CLI(`iris account usage --refresh [<계정>]`)가 만들어졌다. 그런데 웹 "AI 계정" 화면(`#/accounts`)에는 아직 단추가 없어, 브라우저에서 agy를 한 번 돌리기 전의 "한도 관측 전" 상태를 새로고침할 수 없다.

이 작업(2/2)은 웹 "AI 계정" 화면의 "사용량" 표에 agy 계정 전용 **한도 새로고침** 단추와 읽는 중 · 성공 · 쿨다운 · 실패 표시를 더하고, `README.md`의 `iris account usage` 명령 설명을 맞춘다.

**실행 순서**: 1/2(`u4a-agy-limits-refresh-cli.md`)가 반영된 뒤에 시작한다.

## 사용자가 정한 것
- 사용자(2026-12-05): 에이전트의 물음 "이어서 큐에 올릴 후속 작업을 골라 주세요. 모두 오늘 밤 확인에서 나온 것입니다."에 "agy 한도 새로고침"을 고름. 그 선택지의 설명: "agy는 Iris에서 한 번 돌리기 전에는 한도가 "관측 전"으로 나옵니다. 돌리지 않아도 읽어 오는 단추를 더합니다."

## 확인한 사실 (`planner-next` `e3bd6fc`, 1/2 반영 전 기준)
- **웹 "AI 계정" 화면 (`web/src/pages/Accounts.tsx`)**:
  - `:1-15` Astryx 부품(`Badge`, `Banner`, `Button`, `EmptyState`, `Link`, `NumberInput`, `HStack`, `VStack`, `Table`, `Text`, `TextInput`)과 `api` · `useData`(`../api`), `hasCliLimits` · `runWindowKind`(`../chatSettings`), `Block` · `narrowColumns` · `useNarrow`(`../ui`)를 이미 가져와 쓰고 있다.
  - `:151-226` `AccountRunUsage`: 아래 "계정별 작업 실행 사용량" 표(`useData('/api/accounts/run-usage?since=...')`, `:153`).
  - `:228-419` `AccountsPage`:
    - `:233` `const usage = useData<Row[]>('/api/accounts/usage');`
    - `:260-272` `limitsCell(u)`: `u.limits`(native) → `hasCliLimits(u.cli_limits)`이면 `<CliLimitsView limits={u.cli_limits} />` → `u.cli_limits != null`이면 `<Text color="secondary">한도 관측 전(응답이 오면 보임)</Text>` → `native`면 `알려 주지 않음` → 그 밖(`shell` · `fake`)은 `CLI가 남은 양을 알려 주지 않음 — 쓴 양만 앎`.
    - `:279` `usageColumns`의 `'알려 준 한도'` 칸과 `:385` 좁은 폭(390px) `usageLine('알려 준 한도', limitsCell(u))`가 같은 `limitsCell`을 쓴다.
    - `:376` "사용량" `Block`의 `hint`: `"모든 모델 호출(대화·요약·회고·검색·위임·검토)을 계정별로 셉니다. 토큰은 입력·출력·캐시를 합친 값이고, 비용은 계정에 적은 단가로 셈한 추정입니다."`
    - `:391` `<AccountRunUsage isNarrow={isNarrow} />`.
- **웹 순수 뷰 모듈 · 시험 (`web/src/chatSettings.ts`, `test/chat-account-line.test.ts`)**:
  - `web/src/chatSettings.ts:455-464`에 `Accounts.tsx`용 순수 도우미 `hasCliLimits` · `runWindowKind`가 이미 있고, `test/chat-account-line.test.ts:137-146`이 Node에서 이를 직접 시험한다.
  - `test/chat-account-line.test.ts:47`은 대화 머리줄(`accountLineView`)의 `'claude-a · 한도 관측 전(응답이 오면 보임)'`을 단언한다 — `accountLineView`는 건드리지 않는다.
- **웹 API · 실시간 갱신 (`web/src/api.ts`)**:
  - `:17-35` `api('POST', path, {})`는 `content-type: application/json`과 `credentials: 'same-origin'`으로 보내고, `!res.ok`이면 `ApiError`를 던진다.
  - `:69-85,195-214` `useData`는 `/api/stream` SSE 이벤트가 올 때마다 자동으로 다시 읽는다(1/2의 `account.limits_refreshed` 이벤트로 `AccountRunUsage`와 다른 탭도 갱신된다).
- **README (`README.md`)**:
  - `:271` `| \`iris account usage\` | 계정별 사용량·하루 예산·남은 한도 |`
- **작업자가 먼저 확인할 것**: 1/2가 반영된 `src/server/server.ts`와 `src/engine/runners/agy.ts`에서 `POST /api/accounts/:id/refresh-limits`의 실제 응답 키(`status`, `message`, `retry_after_sec`, `reason`, `accounts`)를 먼저 읽는다. 이 지시서와 다르면 코드를 따르고 보고에 적는다.

## 고칠 것
1. **순수 화면 판단 · 글 도우미 (`web/src/chatSettings.ts`)**:
   - 화면 글과 단추 노출 규칙을 순수 함수로 떼어 Node 시험에서 글자 그대로 잠근다(`accountLineView`는 건드리지 않는다):
     - `export const canRefreshLimits = (runner: string | null | undefined): boolean => runner === 'agy';`
     - `export const refreshButtonLabel = (busy: boolean): string => (busy ? '읽는 중…' : '한도 새로고침');`
     - `export const notObservedLimitsText = (runner: string | null | undefined): string => (runner === 'agy' ? '한도 관측 전' : '한도 관측 전(실행 뒤에만 읽힘)');`
     - `export interface RefreshBanner { status: 'success' | 'warning' | 'error'; title: string; description?: string }`
     - `export function refreshBannerView(res: { status?: string; message?: string; retry_after_sec?: number } | Error | null | undefined): RefreshBanner`:
       - `res instanceof Error` → `{ status: 'error', title: '한도를 읽지 못했습니다', description: res.message || '요청에 실패했습니다.' }`
       - `res?.status === 'ok'` → `{ status: 'success', title: res.message || 'agy 한도를 새로고침했습니다.' }`
       - `res?.status === 'cooldown'` → `{ status: 'warning', title: res.message || (res.retry_after_sec ? \`방금 한도를 읽었습니다. ${res.retry_after_sec}초 뒤에 다시 시도하세요.\` : '방금 한도를 읽었습니다. 잠시 뒤에 다시 시도하세요.') }`
       - 그 밖(`status === 'error'` 등) → `{ status: 'error', title: '한도를 읽지 못했습니다', description: res?.message || 'agy 한도 조회에 실패했습니다.' }`
2. **웹 "AI 계정" 화면 (`web/src/pages/Accounts.tsx`)**:
   - `AccountsPage`에 상태 `refreshingId: string | null`, `refreshNote: RefreshBanner | null`, `refreshSeq: number`(0에서 시작, 성공 시 +1)를 둔다.
   - `refreshLimits(u: Row)`:
     - 이미 `refreshingId`가 있으면 무시(중복 클릭 방지).
     - `setRefreshingId(u.id)`, `setRefreshNote(null)` 뒤 `api<Row>('POST', \`/api/accounts/${encodeURIComponent(u.id)}/refresh-limits\`, {})` 호출.
     - 결과로 `setRefreshNote(refreshBannerView(res))`. `res.status === 'ok'`이면 `usage.reload()`와 `setRefreshSeq((n) => n + 1)`.
     - 예외 시 `setRefreshNote(refreshBannerView(e instanceof Error ? e : new Error(String(e))))`.
     - `finally`에서 `setRefreshingId(null)`.
   - `AccountRunUsage`에 선택 인자 `refreshSeq?: number`를 받아 `useEffect`에서 `refreshSeq > 0`이면 `data.reload()`를 부른다(SSE가 잠시 끊겨 있어도 아래 표가 바로 맞춰지도록).
   - **`limitsCell(u)` (`:260-272`)**:
     - `u.limits`가 없고 `u.cli_limits != null`일 때:
       - `<VStack gap={1}>` 안에 `hasCliLimits(u.cli_limits) ? <CliLimitsView limits={u.cli_limits} /> : <Text color="secondary">{notObservedLimitsText(u.runner)}</Text>`를 두고,
       - `canRefreshLimits(u.runner)`일 때만 `<HStack gap={2} vAlign="center" wrap="wrap">` 안에 Astryx `<Button size="sm" variant="secondary" label={refreshButtonLabel(refreshingId === u.id)} isLoading={refreshingId === u.id} isDisabled={refreshingId !== null && refreshingId !== u.id} tooltip="agy -p /usage로 지금 한도를 읽어 옵니다(모델 호출 없음 · 60초 간격)" onClick={() => refreshLimits(u)} />`를 놓는다.
     - Claude · Codex 계정에는 단추를 보이지 않고, 관측 전이면 `한도 관측 전(실행 뒤에만 읽힘)`으로 밝힌다. `native` · `shell` · `fake`의 기존 글은 그대로 둔다.
   - **"사용량" `Block` (`:376-390`)**:
     - `hint` 끝에 한 문장을 더한다: `agy 계정은 “한도 새로고침”으로 실행 없이 지금 값을 읽을 수 있습니다(모델 호출 없음 · 60초 간격).`
     - `Table` 바로 위에 `{refreshNote && <Banner status={refreshNote.status} title={refreshNote.title} description={refreshNote.description} isDismissable onDismiss={() => setRefreshNote(null)} collapsible={false} />}`를 둔다.
   - Astryx 부품과 토큰만 쓴다(날 `<div>` · 직접 쓴 색 · px 금지). 좁은 폭(390px) `usageLine('알려 준 한도', limitsCell(u))`에서 단추 · 배너가 가로로 넘치지 않게 한다.
   - 화면을 열 때 자동으로 새로고침을 부르거나 주기 타이머(`setInterval`)를 걸지 않는다.
3. **`README.md` (`:271`)**:
   - "주요 명령" 표의 `iris account usage` 한 줄을 갱신한다: `iris account usage [--refresh [<계정>]]` — `--refresh`로 agy 계정의 한도를 실행 없이 지금 읽어 온다(`agy -p "/usage"`, 모델 호출 없음 · 60초 간격, API `POST /api/accounts/<id>/refresh-limits`, 웹 "AI 계정" 화면의 "한도 새로고침" 단추; Claude · Codex는 실행 뒤에만 읽힘). 표의 다른 줄과 문단은 건드리지 않는다.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- **단추 자리: "사용량" 표의 agy 행 "알려 준 한도" 칸 안**: 사용자가 "관측 전"을 보는 바로 그 칸에 단추를 두어, 어떤 계정이 새로고침 대상인지(agy만) 한눈에 드러나게 하고 좁은 화면(390px)에서도 같은 `usageLine` 흐름을 그대로 탄다.
- **Claude · Codex 표시**: 이번 범위는 agy뿐이므로 Claude · Codex 행에는 비활성 단추를 두지 않고, 관측 전 글만 `한도 관측 전(실행 뒤에만 읽힘)`으로 밝혀 왜 단추가 없는지 설명한다.
- **읽는 중 · 성공 · 쿨다운 · 실패 글**: 읽는 중에는 단추 글 `읽는 중…` + `isLoading`(다른 agy 단추 비활성), 완료 뒤에는 "사용량" 블록 위 닫을 수 있는 `Banner`(성공 `success` · 쿨다운 `warning` · 실패 `error`)로 알린다.
- **아래 표 동시 갱신**: SSE(`account.limits_refreshed`)에 더해 `refreshSeq`로 `AccountRunUsage`도 바로 다시 읽게 해, 새로고침 직후 위 · 아래 두 표가 어긋나지 않게 한다.

## 하지 않을 것
- 화면을 열 때 자동으로 한도를 새로고침하거나 주기 조회(`setInterval` 등)를 만들지 않는다.
- `src/`(백엔드 · CLI) · `web/src/api.ts` · `web/src/pages/Chat.tsx` · `web/src/chatSettings.ts`의 `accountLineView`를 고치지 않는다.
- 날 `<div>` · 직접 쓴 색 · px 값을 새로 들이지 않는다(Astryx 부품과 토큰만).
- 토큰 · 메일 주소 · 인증 파일 내용을 읽거나 화면 · 로그에 싣지 않는다.
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 쓰지 않는다.
- `docs/working-rules.md` · `docs/tasks/_common.md`(보호 경로)를 고치지 않는다. 새 npm 패키지를 더하지 않는다. 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다. 범위 밖 다듬기를 하지 않는다.

## 테스트 (먼저 실패를 본다)
1. **`test/chat-account-line.test.ts` 추가 (먼저 실패)**:
   - `canRefreshLimits`: `'agy'` → `true`, `'claude'` · `'codex'` · `'native'` · `'shell'` · `'fake'` · `null` → `false`.
   - `refreshButtonLabel`: `false` → `'한도 새로고침'`, `true` → `'읽는 중…'`.
   - `notObservedLimitsText`: `'agy'` → `'한도 관측 전'`, `'claude'` · `'codex'` → `'한도 관측 전(실행 뒤에만 읽힘)'`.
   - `refreshBannerView`:
     - `{ status: 'ok', message: 'agy 한도를 새로고침했습니다(google).' }` → `{ status: 'success', title: 'agy 한도를 새로고침했습니다(google).' }`.
     - `{ status: 'cooldown', retry_after_sec: 42, message: '방금 한도를 읽었습니다. 42초 뒤에 다시 시도하세요.' }` → `{ status: 'warning', title: '방금 한도를 읽었습니다. 42초 뒤에 다시 시도하세요.' }`.
     - `{ status: 'cooldown', retry_after_sec: 15 }`(message 생략 폴백) → `{ status: 'warning', title: '방금 한도를 읽었습니다. 15초 뒤에 다시 시도하세요.' }`.
     - `{ status: 'error', message: 'agy 한도 조회가 실패했습니다(종료 코드 1). 터미널에서 agy 로그인 상태를 확인하세요.' }` → `{ status: 'error', title: '한도를 읽지 못했습니다', description: 'agy 한도 조회가 실패했습니다(종료 코드 1). 터미널에서 agy 로그인 상태를 확인하세요.' }`.
     - `new Error('네트워크 오류')` → `{ status: 'error', title: '한도를 읽지 못했습니다', description: '네트워크 오류' }`.
   - 기존 `accountLineView` · `runWindowKind` · `hasCliLimits` 시험은 그대로 통과해야 한다.
2. **명령 확인**:
   - `node --test test/chat-account-line.test.ts`, `npm run typecheck`, `npm run build:web`.
   - 끝내기 전에 전체 `npm test`와 `CLAUDECODE=1 npm test`를 각각 한 번 돌려 모두 통과시킨다.
3. **(선택 화면 확인 — 로컬에 Playwright가 있을 때)**:
   - `docs/tasks/c6-accounts-limit-table.md`와 같은 방식으로 임시 `IRIS_HOME`(운영 `~/.iris` 금지, 4747 외 포트, `--no-engine`, `PATH` 앞에 대역 `agy` 스크립트, 끝나면 서버 종료)에 `agy` · `claude` · `codex` 계정을 두고 `#/accounts`를 1280 · 390에서 확인한다:
     - `agy` 행에만 "한도 새로고침" 단추가 있고 `claude` · `codex`에는 "한도 관측 전(실행 뒤에만 읽힘)"만 보임.
     - 단추를 누르면 성공 배너와 함께 위 "사용량" 표와 아래 "계정별 작업 실행 사용량" 표에 `Gemini` · `Claude · GPT` 창이 채워짐.
     - 곧바로 다시 누르면 경고 배너("방금 한도를 읽었습니다…")가 뜨고 표 값은 유지됨.
     - 390폭에서 가로 넘침(`scrollWidth <= clientWidth`, 오른쪽 끝 넘는 단추 0개) 없음.

## 끝난 상태 (작업자가 스스로 확인)
- 위 새 시험이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `npm run build:web`, `npm test`, `CLAUDECODE=1 npm test`가 모두 통과한다.
- `git diff --stat`에 `web/src/chatSettings.ts`, `web/src/pages/Accounts.tsx`, `test/chat-account-line.test.ts`, `README.md`, 이 지시서 사본만 있다(코드 · 문서 · 시험 4개, `src/` · 보호 경로 없음).
- `web/src/pages/Accounts.tsx`에 날 `<div>` · 직접 쓴 색 · px · 자동 주기 조회(`setInterval`)가 없다.

## 보고에 적을 것
- 먼저 떨어진 시험 이름, 돌린 명령과 결과 수(`npm test` · `CLAUDECODE=1 npm test` · `npm run build:web`).
- 화면의 계정 종류별 표시 글(`agy` · `claude` · `codex` · `native` · `shell`)과 단추 · 배너 상태(읽는 중 · 성공 · 쿨다운 · 실패).
- 화면 확인을 했으면 임시 홈 구성과 1280 · 390 결과(하지 않았으면 사유).
