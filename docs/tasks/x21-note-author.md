# [개선] 메모 · 추가 지시의 글쓴이(사용자 / 운영자)를 가려 싣기

## 왜 (사건 11은 2026-12-03, 이 지시서는 2026-12-04)
Iris는 CLI로 사람 대신 Iris를 부리는 AI 세션(이하 **운영자**)에게도 쓰인다. 운영자가 확인함에서 "한 번 더 고치기" 등에 적은 메모와 `iris task say`로 남긴 글은 지금 누가 썼든 이렇게 실린다.
- 작업 지시문(`buildWorkPrompt`): 확인함 메모는 피드백 앞의 "사용자 결정: …"(`DECISION_HEAD`)으로, 코멘트는 "## 사용자 추가 지시"로.
- 검토 지시문(`buildReviewPrompt`): "## 사용자가 정한 것"(`src/core/decisions.ts`의 `DECISIONS_HEAD`) — 검토자는 이 결정과 어긋나는 지적을 막는 결함으로 내지 않는다.

CLI의 글쓴이는 언제나 `user:cli`(`src/cli/main.ts`의 `ACTOR`)라서, 운영자가 자기 판단으로 적은 글이 작업자와 검토자에게 **사용자 결정**으로 갔다. 지금은 글 앞에 "[운영자]"를 붙여 손으로 가린다.

## 먼저 읽을 것
- `src/core/decisions.ts` 전체(`byUser`, `userDecisions`, `decisionsSection`, `reviewDecisionsInfo`) — 글쓴이를 actor 문자열로 가리는 지금의 방식.
- `src/core/tasks.ts`: `addComment`, `retryTask`, `resolveInbox`(그 안의 `bySupervisor` · `supervisorHead` · `withDecision`), `DECISION_HEAD`, `SUPERVISOR_HEAD_RE`, `pendingDecisions`, `pendingSupervisorNotes`, `taskDetail`의 `next_run`.
- `src/core/supervise.ts`의 `resolveAsAdvised`.
- `src/engine/prompt.ts`의 `buildWorkPrompt`(`comments`, `task.feedback`), `buildReviewPrompt`(`decisions`). `src/engine/engine.ts`에서 두 지시문에 코멘트 · 결정을 넘기는 곳(`SELECT * FROM comments … consumed_at IS NULL`, `decisionsSection(userDecisions(...))`).
- `src/cli/main.ts`: `ACTOR`, `task say` · `task retry --note` · `inbox resolve --note` · `inbox resolve --as-advised --note`, 작업 상세의 "다음 작업 실행에 실릴 사용자 결정 · 추가 지시" 절.
- `web/src/pages/Tasks.tsx`의 같은 절과 "추가 지시" 목록(`c.author`를 이미 보인다).

## 정한 방식 [운영자]
글쓴이 종류를 **새 칸으로 만들지 않고, 이미 저장되는 actor 문자열로** 가린다. 코멘트는 `comments.author`, 확인함 메모는 `inbox.resolved_by`에 이미 actor가 들어간다(감독이 `supervisor:<프로필>`로 이미 이렇게 가려진다).
- 사용자: `user:`로 시작하는 actor(웹 `user:web`, CLI `user:cli`, 허용된 Discord 사용자 `user:discord:<id>`). 지금과 같다.
- 운영자: `operator:cli`(새 값).
- 피드백 안의 확인함 메모: 운영자가 고른 것이면 머리를 `DECISION_HEAD` 대신 운영자용 머리(예: `운영자 의견: `)로 붙인다 — 감독 메모(`supervisorHead`)와 같은 방식.
- 예전 데이터: 다시 쓰지 않는다. 보일 때 · 실을 때만, 글(코멘트 본문, `resolved_note`, 피드백의 `사용자 결정: ` 덩어리의 본문)이 `[운영자]`로 시작하면 운영자 것으로 본다.

글쓴이를 가리는 함수 하나(예: `noteAuthor(actor, text): 'user' | 'operator' | 'other'`)를 `src/core/decisions.ts`에 두고 모든 곳이 그것을 쓴다.

## 만들 것
1. **CLI에서 운영자로 쓰기**: 다음 넷에 `--as <user|operator>`를 받는다. 주지 않으면 환경 변수 `IRIS_ACTOR`(`user`|`operator`)를, 그것도 없으면 `user`. 그 밖의 값은 오류.
   - `iris task say`, `iris task retry --note`, `iris inbox resolve <id> <선택> --note`, `iris inbox resolve <id> --as-advised --note`.
   - `operator`면 그 호출의 actor를 `operator:cli`로 넘긴다. 다른 명령의 actor(`ACTOR`)는 바꾸지 않는다.
   - 이 넷 말고 "나중에 작업 · 검토 지시문에 실리는 글을 저장하는" CLI 명령이 더 있는지 `src/cli/*.ts`에서 찾아 같이 한다. 찾은 것 · 뺀 것을 보고에 적는다.
   - 웹 · Discord는 바꾸지 않는다(언제나 사용자).
2. **저장**: `addComment` · `resolveInbox` · `resolveAsAdvised`는 받은 actor를 그대로 저장한다(지금과 같다). `resolveInbox`에서 actor가 운영자면 메모를 운영자 머리로 피드백에 붙이고, 상태 사유(`why`)도 "사용자 결정" 대신 "운영자 의견"으로 적는다. `retryTask`의 메모도 운영자면 운영자 머리를 붙여 피드백에 넣는다.
3. **작업 지시문(`buildWorkPrompt`)**:
   - "## 사용자 추가 지시"에는 사용자가 쓴 코멘트만.
   - 운영자 코멘트는 새 절 **"## 운영자 의견 (사용자 결정이 아님)"** 에. 절 머리의 고정 글: "아래는 Iris를 대신 부리는 운영자(AI)가 적은 의견이다. 사용자가 정한 것이 아니다. 참고해 따져 보고, 지시서 · 사용자 결정과 어긋나면 지시서 · 사용자 결정을 따르고 마지막 메시지에 그렇게 했다고 적는다."
   - 피드백 안의 운영자 머리 덩어리는 피드백 절에 그대로 두되, 머리 자체가 "사용자 결정이 아님"을 드러내게 한다(예: `운영자 의견(사용자 결정 아님): `). 예전 `사용자 결정: [운영자]…` 덩어리도 실을 때 이 머리로 바꿔 싣는다.
4. **검토 지시문(`buildReviewPrompt`)**:
   - "## 사용자가 정한 것"에는 지금처럼 사용자 것만(`userDecisions`). 예전 `[운영자]`로 시작하는 글은 여기서 뺀다.
   - 운영자 코멘트 · 운영자 확인함 메모는 새 절 **"## 운영자 의견 (사용자 결정이 아님)"** 에, "사용자가 정한 것" 바로 뒤에. 고정 글: "아래는 운영자(AI)의 의견이다. 사용자 결정이 아니므로, 이 의견과 어긋난다는 이유로 지적을 거두지 않는다. 막는 결함의 기준은 그대로다." 길이 상한과 오래된 것부터 빼는 규칙은 `decisionsSection`과 같게 한다(같은 함수를 머리만 바꿔 써도 된다).
   - 출력 형식 절은 지금처럼 맨 뒤.
5. **보이기**: 작업 상세(CLI `iris task show`, 웹 `Tasks.tsx`)의 "다음 작업 실행에 실릴 …" 절과 "추가 지시" 목록에서 줄마다 글쓴이를 **사용자 / 운영자**로 보인다(웹은 기존 `Badge` 꼴). 확인함 처리 기록의 메모에도 같은 표시. 운영자 것이 있으면 절 이름을 "다음 작업 실행에 실릴 사용자 결정 · 운영자 의견 · 추가 지시"처럼 사실에 맞게.
6. README의 명령 표(`--as operator`, `IRIS_ACTOR`)와 기능 표. 그리고 알려진 한계 한 줄(아래).

## 알려진 한계 (README · 보고에 그대로 적는다)
이 기능은 **글쓴이를 붙이는 것**이지 신원을 확인하는 것이 아니다. CLI는 호출한 쪽이 준 `--as` · `IRIS_ACTOR`를 믿는다. 운영자가 그것을 주지 않으면 지금처럼 사용자로 기록된다.

## 하지 않을 것
- 인증 · 신원 확인 · 서명 장치를 만들지 않는다. CLI를 누가 부르는지 프로세스나 터미널로 추측하지 않는다.
- 저장된 예전 데이터를 고쳐 쓰지 않는다(마이그레이션으로 actor를 바꾸지 않는다). 새 DB 칸도 더하지 않는다.
- 감독(`supervisor:`) · 에이전트(`agent:`)의 글 처리를 바꾸지 않는다.
- 확인함 선택지 id · 선택지가 하는 일 · 메모를 넘기는 선택지의 범위(`forwardsNote`)를 바꾸지 않는다.
- 작업 본문(`iris task add`의 요청 글)의 글쓴이는 이번 범위가 아니다.

## 테스트 (필수 — 먼저 실패를 본다)
- `iris task say <id> "…" --as operator`(그리고 `IRIS_ACTOR=operator`) → `comments.author`가 `operator:cli`. `--as` 없음 → `user:cli`. `--as foo` → 오류.
- 다음 작업 지시문(`buildWorkPrompt` 결과): 사용자 코멘트는 "사용자 추가 지시"에, 운영자 코멘트는 "운영자 의견 (사용자 결정이 아님)"에만 있다. 본문이 `[운영자]`로 시작하는 `user:cli` 코멘트도 운영자 절에 간다.
- 확인함: 검토 상한에서 `another_round`를 운영자로 메모와 함께 고름 → 피드백에 운영자 머리로 붙고 `사용자 결정: `으로는 붙지 않는다. 사용자로 고르면 지금과 같다(기존 테스트 그대로 통과). `retry --note`도 같은 두 갈래.
- 검토 지시문: 운영자 메모 · 코멘트는 "사용자가 정한 것"에 없고 "운영자 의견" 절에 있다. 운영자 것이 없으면 그 절이 없다. 둘 다 없으면 두 절 모두 없다.
- 작업 상세 API(`taskDetail`)와 `iris task show`에 글쓴이 표시가 있다.
- 웹을 고쳤으면 `npm run build:web`.
