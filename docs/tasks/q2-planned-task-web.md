# [화면] 웹 큐 화면에 "예정" 묶음과 "결정 필요" 보이기 · 예정 관리 API (웹)

## 무슨 일 (2026-12-05)
앞 작업(P1, `docs/tasks/q1-planned-task-core.md`)이 코어 · 확인함 · CLI에 **"예정"(`status = 'planned'`)** 상태와 **"결정 필요"**(예정 작업에 묶인 확인함 `plan_decision` 항목)를 더한다. **이 작업(P2)은 P1이 `planner-next`에 반영된 뒤에 시작한다(`--after <P1>`).**

지금 웹 큐 화면(`web/src/pages/Tasks.tsx`)은 모든 열린 작업을 한 표에 섞어 보이고, `StatusBadge`(`web/src/ui.tsx`)는 끝나지 않은 작업에 무조건 `· 단계`를 붙이며, 예정 작업을 고치거나 지시서를 붙여 대기열로 넘기는 API · 화면 길이 없다. 이 작업은 웹 API에 예정 편집 · 대기열 넘기기 경로를 더하고, 웹 큐 화면에서 예정 묶음을 대기열과 구분해 보이며, 확인함(`Inbox.tsx`)에서도 예정 결정 요청을 자연스럽게 읽고 답하게 만든다.

## 사용자가 정한 것
- 사용자(2026-12-05): "그리고 대기중인것도 대기열에 안보이는것같은데"
- 사용자(2026-12-05, 입력이 깨진 글자는 읽히는 대로 옮김): "음 정상적이라면 지금 밀린 작업들 대기열에 나와야되는거 아니야? 이 대기는 어디서 관리하는건데? iris로 작업을 진행하고 있는게 맞아?"
- 사용자(2026-12-05): 에이전트의 물음 "지금 Iris 큐는 지시서가 완성된 작업만 보여서, 지시서를 쓰는 중인 일이나 다음에 할 일은 대기열에 안 보입니다. 큐에 "예정" 상태(제목만 먼저 올려 두고, 지시서가 붙으면 대기열로 넘어감)를 더하는 작업을 올릴까요?"에 "올리기 (Recommended)"를 고름. 그 선택지의 설명: "지시서 초안을 쓰게 한 뒤 큐에 올립니다. 반영되면 제가 할 일을 정하는 순간부터 대기열에 보입니다. 결정이 필요한 항목도 같은 목록에 "결정 필요"로 보이게 합니다."

## 확인한 사실 (`planner-next` `c46fb78`, P1 반영 전 기준 — 시작 시 P1 커밋의 필드 · 함수 이름을 확인한다)
- **웹 API(`src/server/server.ts`)**:
  - `GET /api/state`(165 ~ 167행): `summary: { ...tk.summary(db), ...todoCounts() }`를 내려 준다(P1 뒤 `summary.tasks.planned`와 `summary.planned_needs_decision`이 실린다).
  - `GET /api/tasks`(195행), `POST /api/tasks`(196행, `body as tk.TaskInput` 그대로 전달), `GET /api/tasks/:id`(197행), `POST /api/tasks/:id/cancel`(198행), `POST /api/tasks/:id/retry`(199행), `POST /api/tasks/:id/after`(200행). 예정 편집(`PATCH /api/tasks/:id`)과 대기열 넘기기(`POST /api/tasks/:id/ready`) 경로는 아직 없다.
  - 웹 요청의 처리자는 늘 `ACTOR = 'user:web'`이다.
- **웹 공용 상태 배지(`web/src/ui.tsx`)**:
  - `STATUS`(19 ~ 26행): `queued` · `running` · `waiting` · `needs_user` · `done` · `cancelled` 여섯 값만 있다.
  - `StatusBadge`(40 ~ 44행): `done` · `cancelled`가 아니면 `${s.label} · ${STAGE[task.stage]}`로 찍는다.
- **웹 작업 화면(`web/src/pages/Tasks.tsx`)**:
  - `NewTaskDialog`(32 ~ 160행): `POST /api/tasks`로 새 작업을 올린다.
  - `OverviewTab`(367 ~ 540행): `만든 이`는 `actorText(task.created_by)`(389행, 이미 `에이전트` / `사용자(CLI)` / `사용자(웹)`으로 표시), `task.body`는 `요청` 블록(411 ~ 415행).
  - `TaskDrawer`(555 ~ 654행): 대기 중 확인 요청(`pending`)은 상단에 `<Banner status="warning">` + `<InboxActions>`(582 ~ 591행)로, 답한 확인 요청(`answered`)은 접힘 목록(592 ~ 608행)으로 이미 보인다. 하단 단추(626 ~ 635행)는 `needs_user` 또는 `cancelled && !merged_sha`일 때 "처음부터 다시 실행" 단추를 보인다(629행).
  - `TASK_VIEWS`(659 ~ 664행): `open`(진행 중) · `needs_user`(확인 필요) · `done`(완료) · `all`(전체). 좁은 폭(`isNarrow`)에서는 `<Pick>`(717행), 넓은 폭에서는 `<SegmentedControl>`(719 ~ 723행)을 쓴다.
  - `TasksPage`(666 ~ 769행): 머리 설명(711행)은 `counts ? '실행 … · 대기열 … · 계정 대기 … · 확인 필요 … · 완료 …'`. 표는 `narrowColumns`(731 ~ 748행)로 390폭 대응, 1280폭 최소 폭 합은 1010px 이하(678 ~ 685행 주석).
- **웹 확인함(`web/src/pages/Inbox.tsx`)**:
  - `KIND`(22 ~ 28행): 요청 종류별 한국어 라벨(`plan_decision` 없음).
  - `Origin`(298 ~ 300행): 작업에 묶인 요청에 `${isPending ? '멈춘 단계' : '지금 단계'}: ${t.stage_label}`을 찍는다.
  - `TaskNow`(363 ~ 379행): `<StatusBadge task={task} />`를 그대로 쓴다.
- **순수 모듈 시험 방식**: `web/src/actors.ts` · `web/src/chatSettings.ts`처럼 JSX 없는 순수 `.ts` 모듈을 두고 `test/*.test.ts`가 직접 불러 시험한다.
- **같은 때 다른 작업이 고치는 파일(건드리지 말 것)**: `web/src/pages/Chat.tsx`, `web/src/pages/Board.tsx`, `web/src/transcriptGroups.ts`, `web/src/transcriptView.ts`.

## 고칠 것
1. **웹 API (`src/server/server.ts`)**:
   - `PATCH /api/tasks/:id`: `tk.editPlannedTask(db, params[0]!, { title, note, needs_decision }, ACTOR)`를 부르고 `{ task, inbox_id }`를 돌려준다(정의되지 않은 필드는 넘기지 않고, `note: null`은 메모 지움으로 전달).
   - `POST /api/tasks/:id/ready`: `tk.readyTask(db, params[0]!, body, ACTOR)`를 부르고 갱신된 `tk.getTask(db, params[0]!)`를 돌려준다.
   - `POST /api/tasks`는 이미 `body as tk.TaskInput`을 `tk.createTask`에 넘기므로 `{ planned: true, note, needs_decision }`가 그대로 통하는지 확인하고 시험한다.
2. **순수 표시 도우미 (`web/src/plannedTasks.ts`)**:
   - `taskStatusView(task)`: `task.status === 'planned'`이면 단계를 붙이지 않고, 대기 중 확인 요청(`Number(task.pending_inbox) > 0` 또는 `Array.isArray(task.inbox) && task.inbox.some(i => i.status === 'pending')`)이 있으면 `{ label: '결정 필요', variant: 'purple' }`, 없으면 `{ label: '예정', variant: 'neutral' }`. 그 밖의 상태는 기존 `STATUS` · `STAGE` 규칙과 같다.
   - `splitQueueTasks(tasks)`: `status === 'planned'`인 항목과 나머지 항목(`active`)으로 나눈다(`planned` 안에서는 `결정 필요`가 위에 오도록 하거나 기존 순서를 유지 — 결정 필요가 먼저 보이게 정렬).
   - `plannedSummaryLine(task)`: `task.plan_note`가 있으면 그 글, 없으면 `task.status_reason || '지시서 대기'`.
   - `queueSummaryText(summary)`: `TasksPage` 머리 설명 한 줄(`실행 N · 대기열 N · 예정 N · 계정 대기 N · 확인 필요 N · 완료 N`, `planned_needs_decision > 0`이면 `예정 N(결정 필요 M)`).
   - `isAgentCreated(task)`: `actorView(task.created_by)?.resolver === 'agent'`(기존 `web/src/actors.ts` 재사용).
3. **공용 상태 배지 (`web/src/ui.tsx`)**:
   - `STATUS`에 `planned: {label: '예정', variant: 'neutral'}`를 더한다.
   - `StatusBadge`가 `taskStatusView(task)`를 쓰게 해 목록 · 서랍 · 확인함(`TaskNow`) 어디서나 `예정` / `결정 필요`(단계 꼬리표 없음)로 일치시킨다.
4. **웹 큐 화면 (`web/src/pages/Tasks.tsx`)**:
   - 머리 설명(711행)을 `queueSummaryText(summary)`로 바꾼다.
   - `TASK_VIEWS`에 `{value: 'planned', label: '예정'}`을 `open` 바로 뒤에 더한다.
   - 기본 `진행 중`(`view === 'open'`) 보기에서 `splitQueueTasks`로 **대기열 · 진행 중**과 **예정** 묶음을 구분해 보인다:
     - 둘 다 비면 기존 `EmptyState`.
     - `active`가 비고 `planned`만 있으면 위에 간결한 안내(`<EmptyState title="지금 실행 중이거나 대기열에 올라간 작업이 없습니다" description="아래 예정 작업에 지시서를 붙이면 대기열로 넘어갑니다." isCompact />`), 그 아래 `<Block title={`예정 (${planned.length})`} hint="지시서가 붙기 전의 예정 작업입니다. 엔진은 실행하지 않습니다.">` 안에 예정 `<Table>`을 둔다.
     - `active`와 `planned`가 모두 있으면 `<VStack gap={5}>` 안에서 위는 진행 중 표, 아래는 `예정 (N)` 블록 표로 구분한다.
     - 예정 표의 제목 칸에는 `<Link>` 옆에 `isAgentCreated(t)`일 때 `<Badge variant="warning" label="에이전트" />`를 붙이고, 둘째 줄에 `plannedSummaryLine(t)` 한 줄을 보인다. 열 폭 합은 1280폭에서 넘치지 않게 기존 표 규칙(`proportional(2, {minWidth: 280})` · `proportional(1, {minWidth: 140})` + 고정 칸)을 따르고, 390폭에서는 `narrowColumns`로 제목 칸 하나에 `[에이전트]` · `<StatusBadge>` · `<Time>` · 메모 한 줄을 모아 넘치지 않게 한다.
   - `view === 'planned'` 보기에서는 예정 표만 보이고 비었을 때 "예정된 작업이 없습니다" `EmptyState`를 보인다.
   - `NewTaskDialog`: `<Switch label="예정으로 먼저 올리기" ... />`를 더한다. 켜면 "요청 내용" 대신 짧은 "메모 (선택)" `TextArea`와 "결정 필요 물음 (선택)" `TextInput`을 보이고(지시문 파일 · 이어 올리기 · 나누기 옵션은 숨김), 단추 글을 "예정으로 올리기"로 해 `POST /api/tasks`에 `{ planned: true, note, needs_decision }`로 보낸다.
   - `TaskDrawer` · `OverviewTab`:
     - `task.plan_note`가 있으면 개요 탭에 `<Block title="메모"><Prose text={task.plan_note} /></Block>`를 보인다.
     - `task.status === 'planned'`일 때 서랍 하단에 "지시서 붙여 대기열로"(대기 중 확인 요청이 있으면 비활성 + 안내 tooltip → 누르면 본문/지시문 파일을 입력해 `POST /api/tasks/:id/ready`를 부르는 `FormDialog`), "제목 · 메모 고치기"(`PATCH /api/tasks/:id` `FormDialog`, 대기 중 결정이 없을 때만 새 결정 물음 칸 표시), "작업 취소" 단추를 둔다.
     - "처음부터 다시 실행" 단추(629행)는 예정 상태에서 취소된 작업(`task.status === 'cancelled' && task.flags?.planned`)에는 보이지 않는다.
5. **웹 확인함 (`web/src/pages/Inbox.tsx`)**:
   - `KIND`에 `plan_decision: '계획 결정'`을 더한다.
   - `Origin`(299행)에서 `t.status === 'planned'`이면 `멈춘 단계:` 대신 `상태: 예정`(+ `status_reason`)으로 보인다.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- 기본 `진행 중` 화면에서 예정 항목을 한 표에 섞지 않고 아래 `예정 (N)` 블록 표로 분리하고, 보기 탭에도 `예정`을 하나 더한다 — 대기열(엔진이 곧 돌릴 일)과 예정(아직 지시서 전)을 한눈에 가르기 위해서다.
- 예정 묶음 안에서는 `결정 필요` 항목을 위로 정렬한다 — 사용자 결정을 기다리는 일이 먼저 눈에 띄게.
- 순수 표시 로직을 `web/src/plannedTasks.ts`에 분리한다 — `web/src/actors.ts`와 같은 패턴으로, Node 시험에서 상태 글 · 요약 글 · 분리를 글자 그대로 단언하기 위해서다.
- 예정 작업에서 "지시서 붙여 대기열로" 단추는 대기 중 결정 요청이 있으면 비활성화한다 — 서랍 위쪽의 확인함 배너에서 먼저 답하게 유도한다(서버 `readyTask`도 409로 막는다).

## 하지 않을 것
- **`web/src/pages/Chat.tsx`, `web/src/pages/Board.tsx`, `web/src/transcriptGroups.ts`, `web/src/transcriptView.ts`를 절대 고치지 않는다**(같은 때 다른 작업이 고치고 있다).
- `src/core/` · `src/engine/` · `src/cli/` · `README.md`를 고치지 않는다(P1 몫; 모자란 필드가 있으면 고치지 말고 보고에 적는다).
- 예정 작업을 엔진이 돌게 만들거나, 웹에서 처리자를 에이전트로 꾸며 보내는 옵션을 만들지 않는다(웹은 늘 `user:web`).
- Astryx 부품과 토큰만 쓴다: 날 `<div>` · `<span>`, 손으로 적은 `#hex` 색 · `px` 스타일, 새 `.css`를 들이지 않는다.
- 새 npm 패키지를 더하지 않는다(Playwright를 저장소에 넣지 않는다).
- `docs/working-rules.md` · `docs/tasks/_common.md`(보호 경로)와 기존 `docs/tasks/*.md`를 고치지 않는다.
- 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다. 범위 밖 화면을 다듬지 않는다.
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 넣지 않으며, 토큰 · 메일 주소 · 환경 변수 값을 화면 · 로그에 싣지 않는다.

## 테스트 (먼저 실패를 본다)
새 시험 파일 `test/planned-web.test.ts`를 만든다(`test/server.test.ts`의 `withApp` 패턴과 `test/actor-label.test.ts` 패턴을 따른다).
- **순수 웹 모듈(`web/src/plannedTasks.ts`)**:
  - `taskStatusView`: `planned`(pending 0) → `{ label: '예정', variant: 'neutral' }`, `planned`(pending 1 또는 `inbox: [{ status: 'pending' }]`) → `{ label: '결정 필요', variant: 'purple' }`, `queued`/`work` → `{ label: '대기열 · 작업', variant: 'neutral' }`, `done` → `{ label: '완료', variant: 'success' }`.
  - `splitQueueTasks`: `queued` · `running` · `planned`(일반) · `planned`(결정 필요)가 섞인 배열을 `active`와 `planned`(결정 필요가 앞)로 나누는지 단언.
  - `queueSummaryText`: `실행 1 · 대기열 2 · 예정 3(결정 필요 1) · 계정 대기 0 · 확인 필요 0 · 완료 4`와 결정 필요 0일 때 `예정 2`를 글자 그대로 단언.
  - `isAgentCreated`: `ext-agent:cli` → `true`, `user:cli` · `user:web` → `false`.
- **웹 API(`src/server/server.ts`)**:
  - `POST /api/tasks` `{ planned: true, note: '메모', needs_decision: 'A안 vs B안?' }` → 200, `task.status === 'planned'`, `task.plan_note === '메모'`, `GET /api/inbox`에 `kind === 'plan_decision'` 1건, `GET /api/state`의 `summary.tasks.planned === 1` · `summary.planned_needs_decision === 1`.
  - 결정 전 `POST /api/tasks/:id/ready` → 409(`decision_pending`).
  - `PATCH /api/tasks/:id` `{ title: '새 제목', note: '고친 메모' }` → 200, 갱신 확인; `note: null`로 메모 지움 확인.
  - `POST /api/inbox/:ibx/resolve` `{ choice: 'answer', note: 'A안으로' }` → 200, `task_now.status === 'planned'`, `summary.planned_needs_decision === 0`, 처리자 `user:web`.
  - `POST /api/tasks/:id/ready` `{ body: '본문' }` → 200, `status === 'queued'`, `body === '본문'`.
  - 이미 `queued`인 작업에 `PATCH /api/tasks/:id` 또는 `POST /api/tasks/:id/ready` → 409.
- **돌리기**: 고친 곳의 시험 파일만 먼저(`IRIS_TEST=1 node --disable-warning=ExperimentalWarning --test test/planned-web.test.ts test/server.test.ts test/actor-label.test.ts`), `npm run typecheck`, `npm run build:web`. 끝내기 전에 전체 `npm test`와 `CLAUDECODE=1 npm test`를 각각 한 번씩 돌려 둘 다 통과해야 한다.

### 화면 확인 (`docs/tasks/a3-actor-web-label.md`와 같은 방식)
- 저장소 밖 Playwright(`/private/tmp/claude-501/-Users-othels-github/725ea7a7-bde4-4d7b-8d7c-2c1ad374b541/scratchpad/webcheck/node_modules/playwright`, `EXE=/Users/othels/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell`)로 새 임시 `IRIS_HOME`에 `npm run build:web` 뒤 `node bin/iris.mjs serve --port <4747이 아닌 빈 포트> --no-engine`를 띄워 확인한다(운영 `~/.iris` 건드리지 않음, 끝나면 서버 종료).
- 대기열 작업 1건, 에이전트가 올린 예정 작업 1건(메모 포함), 결정 필요 예정 작업 1건을 만든 뒤 1280×900과 390×844에서 작업 화면(`#/tasks`) · 예정 작업 서랍 · 확인함(`#/inbox`)을 찍는다.
- 1280 · 390 모두에서 본문에 `예정 (2)` · `결정 필요` · `에이전트`가 보이고, 390폭에서 가로 넘침(`document.documentElement.scrollWidth <= window.innerWidth`)이 없음을 확인한다.

## 끝난 상태 (작업자가 스스로 확인)
- 위 새 시험이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `npm run build:web`, `npm test`, `CLAUDECODE=1 npm test`가 모두 통과한다.
- 1280 · 390 스크린샷에서 예정 묶음 분리, `예정` · `결정 필요` · `에이전트` 표시, 390폭 가로 넘침 없음을 확인했다.
- `git diff --name-only`의 바뀐 파일은 `src/server/server.ts`, `web/src/plannedTasks.ts`, `web/src/ui.tsx`, `web/src/pages/Tasks.tsx`, `web/src/pages/Inbox.tsx`, `test/planned-web.test.ts`, 이 지시서 사본뿐이다. `Chat.tsx` · `Board.tsx` · `transcriptGroups.ts` · `transcriptView.ts` · `src/core/` · `src/engine/` · `docs/working-rules.md` · `docs/tasks/_common.md`는 바뀌지 않았다.

## 보고에 적을 것
- 먼저 떨어진 시험 이름, 돌린 명령과 결과 수(`npm test`, `CLAUDECODE=1 npm test` 각각).
- 스크린샷 경로(1280 · 390, 작업 목록 · 예정 서랍 · 확인함)와 390폭 `scrollWidth`/`innerWidth` 값.
- P1이 내려 주는 필드 가운데 모자랐거나 화면에서 보완한 부분이 있으면 그 목록.
