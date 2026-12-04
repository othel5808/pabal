# [기능 2/2] 큐 "예정" 상태와 "결정 필요" — CLI · README

원래 작업 t_t0r5bhs4(큐에 "예정" 상태와 "결정 필요" 더하기)를 나눈 둘째 단계다. **1단계가 만든 코어 함수(`createTask`의 `planned` · `note` · `needs_decision`, `editPlannedTask`, `readyTask`, `plan_decision` 확인 요청, `summary().planned_needs_decision`, `taskDetail().pending_inbox` · `plan_note`)를 먼저 읽고 그 위에 만든다.** 1단계의 결과가 없으면 지어내어 메우지 말고 멈추고 보고한다.

## 사용자가 정한 것 (원래 요청에서 그대로)
- 사용자(2026-12-05): "그리고 대기중인것도 대기열에 안보이는것같은데"
- 사용자(2026-12-05): 큐에 "예정" 상태(제목만 먼저 올려 두고, 지시서가 붙으면 대기열로 넘어감)를 더하는 작업을 올리기로 고름. 선택지 설명: "지시서 초안을 쓰게 한 뒤 큐에 올립니다. 반영되면 제가 할 일을 정하는 순간부터 대기열에 보입니다. 결정이 필요한 항목도 같은 목록에 "결정 필요"로 보이게 합니다."

## 이 단계가 맡는 범위
- 원래 요청 "고칠 것"의 **4번 전부**(`src/cli/main.ts`: `BOOL`의 `planned`, `STATUS_COLOR` · `STATUS_KO`, `statusText` · `taskNowLine`의 `예정` / `결정 필요`, `task add --planned [--note] [--needs-decision]`, `task edit`, `task ready`, `task list`의 사유 칸, `task show`의 만든 이 · 메모 · 답한 결정, `statusCmd`의 `예정 N(결정 필요 M)`, `HELP` · `noteActor` 머리 주석).
- **5번 전부**(`README.md`의 `iris task` 명령 표, 알려진 한계 문장 확인).
- 1단계가 만든 `test/planned-task.test.ts`에 원래 요청 "테스트" 가운데 **CLI로 확인하는 것**을 더한다(`test/resolver.test.ts`의 `cli()` · `AGENT_SHELL` 패턴):
  - `add --planned --needs-decision "A안 vs B안?"`을 `AGENT_SHELL`로 → `created_by === 'ext-agent:cli'`, `plan_decision` 생김, `task list`에 `결정 필요`와 `[에이전트]`.
  - `inbox resolve <ibx> answer --note "A안" --as user` → `resolver === 'user'`, 작업 `planned` 유지, `task list` 상태 글 `예정`, `task show`에 답한 결정. `AGENT_SHELL`에서 `--on-behalf "A안으로 해"` → `resolver === 'relay'` · `relayed_words`(메모 없이 통과). `AGENT_SHELL`에서 `--note "내 생각"`만 → `resolver === 'agent'`.
  - `plan_decision`을 CLI로 `cancel` → 작업 `cancelled`.
  - `task add --planned` · `task edit` · `task ready`에 `--on-behalf` → 종료 코드 ≠ 0. `--planned` 없이 `--note` · `--needs-decision` → 오류.
  - `task list` · `iris status`(`예정 2(결정 필요 1)` → 결정 해소 뒤 `예정 2`) · `task edit`(제목 · 메모 · `--note none` · `--needs-decision` 중복 거절)의 글자 그대로 단언.

## 하지 않을 것
- 1단계의 코어 동작을 다시 설계하지 않는다. CLI에 필요한 작은 손질이 코어에 꼭 필요하면 최소로 하고 보고에 적는다.
- 일반 `iris task add`(예정 아님)의 처리자(`ACTOR`)와 동작을 바꾸지 않는다.
- 원래 요청의 "이 지시서의 보관"(`docs/tasks/q1-planned-task-core.md` 저장)은 하지 않는다 — 원래 요청 전문은 이 지시서에 옮겨 적혀 있다.
- 원래 요청의 "하지 않을 것"을 모두 지킨다(엔진 · `db.ts` · `server/` · `web/` · `discord.ts` · 보호 경로 · 기존 `docs/tasks/*.md`를 고치지 않음, 새 패키지 없음, `edit`로 대기 중 결정을 지우거나 푸는 옵션 없음).

## 먼저 읽을 것
- 1단계가 바꾼 `src/core/tasks.ts` · `src/core/order.ts` · `src/core/inbox-view.ts`와 `test/planned-task.test.ts`(`git log -p`로 1단계 커밋)
- `src/cli/main.ts`(`noteActor`, `BOOL`, `STATUS_COLOR` · `STATUS_KO`, `statusText`, `taskNowLine`, `showTask`, `taskCmd`, `statusCmd`, `HELP`), `src/core/decisions.ts`(`inboxResolver`, `inAgentShell`)
- `test/resolver.test.ts`(`cli()` · `AGENT_SHELL`), `README.md`의 `iris task` · `iris inbox` 명령 표와 알려진 한계 절

## 테스트
- 시험을 먼저 쓰고 떨어지는 것을 본다. 그다음 구현한다.
- `IRIS_TEST=1 node --disable-warning=ExperimentalWarning --test test/planned-task.test.ts test/order.test.ts test/resolver.test.ts test/inbox-origin.test.ts`, `npm run typecheck`.
- 끝내기 전에 전체 `npm test`와 `CLAUDECODE=1 npm test`를 각각 한 번 돌려 둘 다 통과시킨다. 시간에 기대는 시험을 쓰지 않는다(W-05).
- 손으로 돌려 볼 때는 임시 `IRIS_HOME`만 쓴다(`~/.iris` 금지).

## 끝난 상태
- 바뀐 파일은 `src/cli/main.ts`, `README.md`, `test/planned-task.test.ts`뿐이다(코어를 손봤다면 그 까닭을 보고에).
- 보고에 원래 요청 "보고에 적을 것"을 적는다: 먼저 떨어진 시험, `npm test` · `CLAUDECODE=1 npm test` 결과 수, `iris task list` · `iris status` · `iris task show`의 실제 출력 예시(토큰 · 메일 주소 없음), 1단계 함수 이름과 줄 번호, 고친 `README.md` 줄.

## 공통
- 작업 폴더에는 의존 패키지 폴더가 없다. 먼저 `ln -sfn /Users/othels/github/iris/node_modules node_modules && ln -sfn /Users/othels/github/iris/web/node_modules web/node_modules`를 한다.
- 이 지시서의 이름 · 행 번호가 실제 코드와 다르면 코드를 따르고 보고에 적는다.

## 원래 요청 전문 (그대로 인용)

> # 작업 t_t0r5bhs4: [기능] 큐에 "예정" 상태와 "결정 필요" 더하기 — 코어 · 확인함 연동 · CLI
>
> ## 무슨 일 (2026-12-05)
> 지금 Iris 큐는 지시서(본문)가 완성된 작업(`status = 'queued'`)만 받아 바로 엔진이 돌린다. 그래서 에이전트가 다음에 할 일로 정해 둔 것, 지시서를 쓰는 중인 것, 사용자의 결정을 기다리는 것은 큐 어디에도 보이지 않고 에이전트 대화 안에서만 관리된다. 사용자는 `iris task list` · `iris status` · 웹 큐 화면에서 **밀린 일 전체**를 보고 싶어 한다.
>
> 이 작업(P1)은 코어 · 확인함 연동 · CLI · README에 **"예정"(`planned`)** 상태와 그 위의 **"결정 필요"**(확인함 `plan_decision` 항목 연동)를 더한다. 제목과 짧은 메모만으로 먼저 예정에 올려 두고, 결정이 필요하면 확인함으로 모아 답을 받은 뒤, 지시서가 준비되면 대기열(`queued`)로 넘겨 평소 흐름을 타게 한다. 웹 화면과 웹 API 확장은 이 작업이 반영된 뒤 이어지는 P2에서 한다.
>
> ## 사용자가 정한 것
> - 사용자(2026-12-05): "그리고 대기중인것도 대기열에 안보이는것같은데"
> - 사용자(2026-12-05, 입력이 깨진 글자는 읽히는 대로 옮김): "음 정상적이라면 지금 밀린 작업들 대기열에 나와야되는거 아니야? 이 대기는 어디서 관리하는건데? iris로 작업을 진행하고 있는게 맞아?"
> - 사용자(2026-12-05): 에이전트의 물음 "지금 Iris 큐는 지시서가 완성된 작업만 보여서, 지시서를 쓰는 중인 일이나 다음에 할 일은 대기열에 안 보입니다. 큐에 "예정" 상태(제목만 먼저 올려 두고, 지시서가 붙으면 대기열로 넘어감)를 더하는 작업을 올릴까요?"에 "올리기 (Recommended)"를 고름. 그 선택지의 설명: "지시서 초안을 쓰게 한 뒤 큐에 올립니다. 반영되면 제가 할 일을 정하는 순간부터 대기열에 보입니다. 결정이 필요한 항목도 같은 목록에 "결정 필요"로 보이게 합니다."
>
> ## 확인한 사실 (`planner-next` `c46fb78`)
> - **DB 스키마 · 마이그레이션**: `src/core/db.ts:121-151` `tasks` 표의 `status`는 `TEXT NOT NULL`(128행)이며 `CHECK` 제약이 없다. `flags TEXT NOT NULL DEFAULT '{}'`(143행)가 이미 있다. `inbox` 표(215 ~ 232행)에는 `CREATE UNIQUE INDEX inbox_dedupe ON inbox(dedupe_key) WHERE status = 'pending' AND dedupe_key IS NOT NULL`(232행)가 있다. `migrate(db)`(1080 ~ 1089행)는 `cur < MIGRATIONS.length`일 때만 돌므로 스키마를 바꾸지 않으면 운영 DB도 그대로 열리고 옛 코드로 되돌려 열어도 깨지지 않는다.
> - **작업 상태와 코어 함수(`src/core/tasks.ts`)**:
>   - `STATUSES = ['queued', 'running', 'waiting', 'needs_user', 'done', 'cancelled'] as const`(15행), `inflateTask`(20 ~ 22행).
>   - `createTask`(82 ~ 149행): `autoSplit`(113행, 133행)이 `project.split === 'auto'`인 `change` 작업에 자동으로 `then_briefs`와 `chain_state = 'pending'`을 건다. 중복 검사(126 ~ 130행)는 `project_id · title · body · brief_path`와 `status NOT IN ('done','cancelled')`를 본다.
>   - `listTasks`(216 ~ 240행): `f.open`이면 `t.status NOT IN ('done','cancelled')`(223행). 이미 각 행에 `(SELECT count(*) FROM inbox i WHERE i.task_id = t.id AND i.status = 'pending') AS pending_inbox`(230행)를 실어 돌려준다.
>   - `taskDetail`(242 ~ 274행): `inbox` 배열(270행)은 싣지만 `pending_inbox` 수는 아직 싣지 않는다.
>   - `cancelTask`(301 ~ 308행): `done` · `cancelled`만 막으므로 다른 열린 상태도 취소할 수 있고, 대기 중 확인 요청을 `resolution='task_cancelled'`로 함께 닫는다(306행). 사유 기본 글은 `inboxResolver(actor, null)?.resolver === 'agent'`로 가른다(305행).
>   - `retryTask`(311 ~ 323행): `needs_user` · `cancelled` 상태면 무조건 `queued`/`work`로 넘긴다(313 ~ 321행) — 예정 상태에서 취소된 작업이 지시서 없이 `queued`로 넘어가지 않게 막아야 한다.
>   - `optionNote`(427 ~ 442행), `addInbox`(528 ~ 537행), `resolveInbox`(562 ~ 695행): `user_question:answer`는 메모 필수 검사(569행), `chain_empty`는 작업이 `needs_user`가 아니어도 먼저 처리(589 ~ 593행), 그 뒤 작업 묶인 요청은 `t.status !== 'needs_user'`면 작업 상태를 바꾸지 않는다(599 ~ 602행).
>   - `decisionsWaiting`(975 ~ 978행): `inbox WHERE status = 'pending' AND task_id IS NOT NULL`을 센다. `summary`(985 ~ 999행): `STATUSES`의 각 값을 0으로 초기화한 뒤 `GROUP BY status`로 채운다.
> - **엔진(`src/engine/engine.ts`)**:
>   - 큐에서 집는 곳은 `tick()`의 `WHERE status = 'queued'`(218행)와 `claim()`의 `from: ['queued']`(301행)뿐이다. `busy()`(141 ~ 148행)도 `running` · `done && chain_state='pending'` · `queued`만 본다. `recover()`(178행)는 `running`, `releaseWaiting()`(316행)는 `waiting`, `spawnChains()`(243행)는 `done && chain_state='pending'`, `cleanupWorkspaces()`(343행)는 `done` · `cancelled`, `verifyWait()`(931행)는 `running` · `queued`만 본다. 즉 `status = 'planned'`이고 `chain_state = NULL`인 행은 엔진을 고치지 않아도 절대 잡히지 않는다(옛 코드로 되돌려도 마찬가지).
> - **순서(`src/core/order.ts`)**:
>   - `setTaskAfter`(132 ~ 148행): `if (!['queued', 'needs_user'].includes(t.status) || started)`(137행) — `'planned'`가 빠져 있다.
>   - `depView`(176 ~ 196행): `cancelled`(183행), `needs_user`(184행), 그 밖의 `a.status !== 'done'`은 모두 `'waiting'`("앞 작업 <r>의 반영을 기다림", 185행). `withOrder`(405행) · `orderDetail`(417행)은 `t.status === 'queued'`일 때만 `order_text`를 붙인다.
> - **확인함 표시 · 감독 · 알림 · 결정**:
>   - `src/core/inbox-view.ts`: `taskBlock`(89 ~ 107행)은 `taskSummary(t.body, t.title)`(98행)와 `stage_label: STAGE_KO[t.stage] ?? t.stage`(100행)를 만든다. `rerunStage`(211 ~ 222행)는 `choice === 'cancel'`이면 `'cancel'`(212행), `nextForTask`(240행)는 `'cancel'`이면 `NONE('작업을 취소합니다')`를 돌려준다. `optionNext`(286 ~ 311행)에 새 `kind` 안내를 넣을 수 있다. `viewInbox`(319행)의 `task_now`는 `pending_inbox`를 아직 조회하지 않는다.
>   - `src/core/decisions.ts`: `AGENT_NOTE_ACTOR = 'ext-agent:cli'`(23행), `inAgentShell`(57 ~ 60행), `inboxResolver`(79 ~ 88행), `notesBy`(164 ~ 180행 — 작업에 묶여 처리된 확인 요청의 `resolved_note` · `relayed_words`를 `userDecisions` · `agentNoteDecisions`로 싣는다).
>   - `src/core/supervise.ts`: `SUPERVISED_KINDS`(12행)에 없는 `kind`와 `task.status !== 'needs_user'`(106행)는 감독이 돌지 않는다. `checkStaleInbox`(171 ~ 189행)는 `status = 'pending' AND task_id IS NOT NULL`을 본다.
>   - `src/core/osnotify.ts`: `inbox.added`(36행) · `inbox.stale`(41행)를 그대로 알린다.
>   - `src/core/config.ts`: `checkSupervisor`(402행) · `removeProject`(557행)는 `status NOT IN ('done','cancelled')`를 열린 작업으로 본다.
>   - `src/gateway/discord.ts`: `needsNote`(251행)와 `!status`(352행)는 이번 작업 범위 밖이다.
> - **CLI(`src/cli/main.ts`)**:
>   - `noteActor(a, opts = {})`(55 ~ 67행): `--as` > `--on-behalf`(`opts.relay`일 때만) > `IRIS_ACTOR` > `inAgentShell()` > `user`.
>   - `BOOL` 집합(84행), `STATUS_COLOR`(128행), `STATUS_KO`(129행), `statusText`(169행), `taskNowLine`(875 ~ 877행).
>   - `showTask`(505 ~ 561행), `orderCell`(564 ~ 571행), `taskCmd`(622 ~ 732행: `list` · `add` · `advice` · `show` · `diff` · `logs` · `say` · `cancel` · `after` · `retry`), `statusCmd`(989 ~ 1003행), `HELP`(305 ~ 321행).
>   - `task add`(631 ~ 653행)는 현재 `ACTOR`(`user:cli`)를 쓴다.
> - **README(`README.md`)**: 260행(`iris task` 명령 표), 269행(`iris inbox` 명령 표), 470행(알려진 한계 처리자 문장).
>
> ## 고칠 것
> 1. **코어 상태 · 예정 생성 · 편집 · 대기열 넘기기 (`src/core/tasks.ts`)**:
>    - `STATUSES`에 `'planned'`를 더한다(`['planned', 'queued', 'running', 'waiting', 'needs_user', 'done', 'cancelled']`). DB 스키마 마이그레이션은 더하지 않는다.
>    - `inflateTask`: `plan_note: typeof flags.plan_note === 'string' && flags.plan_note ? flags.plan_note : null`을 함께 돌려준다. `taskDetail`에도 `pending_inbox: inbox.filter((i: Row) => i.status === 'pending').length`를 싣는다.
>    - `TaskInput`에 `planned?: boolean`, `note?: string | null`, `needs_decision?: string | null`을 더한다.
>    - `createTask`:
>      - `input.planned`가 참이면:
>        - `input.body?.trim()` 또는 `input.brief`가 있으면 오류(`bad_task`, 예정 작업에는 본문/지시문 파일을 넣지 않고 `--note` · `ready`를 쓰라고 안내). `input.then_briefs`도 거절(`ready`에서 지정).
>        - `autoSplit`을 걸지 않는다(`then_briefs = null`, `chain_state = null`).
>        - `flags`에 `planned: true`와(비어 있지 않은 `note`가 있으면) `plan_note: note.trim()`을 넣는다. `body`는 `''`, `status`는 `'planned'`, `stage`는 `'work'`.
>        - `needs_decision`이 주어지면 공백뿐인 글은 오류(`bad_task`). 같은 트랜잭션 안에서 아래 `plan_decision` 확인 요청을 만들고, `status_reason`을 `결정 필요: ${oneLineTitle(q).slice(0, 120)}`으로 적는다. 없으면 `status_reason`은 `예정 (${actor})`.
>        - 반환값은 기존 모양을 유지하되 확인 요청을 만들었으면 `inbox_id`를 함께 돌려준다(`{ task, duplicate, inbox_id?: string | null }`).
>      - `input.planned`가 거짓(생략)일 때 `input.note`나 `input.needs_decision`이 들어오면 오류(`bad_task`, 예정 작업과 함께 쓰라고 안내). 그 밖의 일반 작업 생성 동작은 바꾸지 않는다.
>    - **`editPlannedTask(db, taskId, patch, actor)`** 추가(`patch: { title?: string; note?: string | null; needs_decision?: string }`):
>      - `t.status !== 'planned'`면 `409 bad_state` 오류. 바꿀 항목이 하나도 없으면 `bad_args` 오류.
>      - `title`은 `assertOneLineTitle` + 비어 있지 않음 검사. `note`는 `null` · 빈 글이면 `flags.plan_note`를 지우고, 글이면 `trim()`해 저장.
>      - `needs_decision`이 주어지면 빈 글은 `bad_task`, 이미 `status = 'pending'`인 `plan_decision`이 있으면 `409 decision_pending` 오류(기존 요청 ID 안내). 없으면 `plan_decision` 확인 요청을 만들고 `status_reason`을 `결정 필요: ...`로 갱신.
>      - `task.edited` 이벤트를 `actor`로 남기고 `{ task: getTask(db, taskId), inbox_id }`를 돌려준다.
>    - **`readyTask(db, taskId, input, actor)`** 추가(`input`: `body?`, `brief?`, `title?`, `profile?`, `model?`, `priority?`, `after?`, `then_briefs?`, `then_project?`, `then_model?`, `then_max?`, `fixes_baseline?`, `no_common?`, `no_split?`):
>      - `t.status !== 'planned'`면 `409 bad_state` 오류.
>      - 이 작업에 `status = 'pending'`인 확인 요청이 남아 있으면 `409 decision_pending` 오류(확인함에서 먼저 결정한 뒤 넘기라고 안내 — 에이전트가 미해결 결정을 건너뛰지 못하게).
>      - `body?.trim()`과 `brief` 둘 다 없으면 `bad_task` 오류(지시서 본문 또는 지시문 파일이 필요함). 둘 다 있어도 `bad_task` 오류(기존 `createTask`와 같은 규칙).
>      - `brief` · `then_briefs` · `profile`(`assertWorkerProfile`) · `title`(`assertOneLineTitle`) 검사는 `createTask`와 같은 규칙을 그대로 쓴다. `after !== undefined`면 트랜잭션 안에서 `task_deps`를 교체한다(`setTaskAfter`와 같은 자기/순환 검사).
>      - `project.split === 'auto'`이고 `kind === 'change'` · `!briefPath` · `!thenBriefs` · `!t.chain_parent` · `!input.no_split`이면 여기서 `then_briefs`(auto)와 `chain_state = 'pending'`을 건다.
>      - `transition(db, taskId, { status: 'queued', stage: 'work', reason: ..., actor, from: ['planned'], set: { ... }, flags: { planned: false, ... } })`로 대기열에 올린다(`flags.plan_note`는 기록으로 남긴다).
>    - **`retryTask` 보호**: `t.status === 'cancelled' && t.flags?.planned`이면 `409 bad_state` 오류(예정 상태에서 취소된 작업은 지시서가 없어 바로 다시 실행할 수 없음).
>    - **확인함 `plan_decision` 연동 (`src/core/tasks.ts`)**:
>      - `addPlanDecision` 도우미로 `kind: 'plan_decision'`, `task_id: task.id`, `project_id: task.project_id`, `title: \`결정 필요 — ${task.title}\``, `body: q`, `dedupe_key: \`plan_decision:${task.id}\``, 선택지 둘:
>        1. `{ id: 'answer', label: '결정 답하기', effect: '답을 기록합니다(작업은 예정 상태로 남으며, 지시서가 준비되면 대기열로 넘어갑니다). 메모는 기록에만 남습니다.', note: '결정 내용(필수).', note_required: true }`
>        2. `{ id: 'cancel', label: '예정 취소', effect: '이 예정 작업을 취소합니다. 메모는 기록에만 남습니다.' }`
>      - `optionNote`: `case 'plan_decision:answer': return { note: '결정 내용(필수).', note_required: true };`
>      - `resolveInbox`:
>        - `item.kind === 'plan_decision' && choice === 'answer'`일 때 `note?.trim()`과 `relayed`(옮긴 사용자 말)가 둘 다 비었으면 `bad_choice` 오류("결정 내용을 메모(--note)에 적어 주세요.").
>        - `t.status !== 'needs_user'` 검사(599행) 앞에 `item.kind === 'plan_decision' && item.task_id` 분기를 둔다:
>          - `t.status !== 'planned'`면 작업 상태는 바꾸지 않고 `작업이 예정 상태가 아니어서(지금: ${t.status}) 작업 상태는 바꾸지 않음` 결과 줄.
>          - `choice === 'answer'`: 작업 상태는 `'planned'` 그대로 두고 `status_reason`을 `결정 완료 (${by.label}): ${clipOneLine(note?.trim() || relayed || '', 80)}`로 갱신, 결과 줄은 `결정을 기록함 — 작업은 예정 상태로 남음(지시서가 준비되면 대기열로 올림)`.
>          - `choice === 'cancel'`: `transition(db, t.id, { status: 'cancelled', reason: why, actor })`(기존 `why` 규칙 그대로 — 사용자/에이전트/옮긴 말 구분), 결과 줄은 `예정 작업을 취소함`.
>    - **`summary(db)`**: `planned_needs_decision` 수를 더한다(`SELECT count(DISTINCT t.id) AS n FROM tasks t JOIN inbox i ON i.task_id = t.id WHERE t.status = 'planned' AND i.status = 'pending'`). `tasks.planned`는 `STATUSES`에 따라 자동으로 0 이상이 채워진다.
> 2. **확인함 보기 (`src/core/inbox-view.ts`)**:
>    - `taskBlock`(98 ~ 100행): `taskSummary(t.body || String(flags.plan_note ?? ''), t.title)`, `stage_label: t.status === 'planned' ? '예정' : (STAGE_KO[t.stage] ?? t.stage)`.
>    - `optionNext`: `case 'plan_decision:answer': return NONE('결정을 기록합니다 — 작업은 예정 상태로 남고, 지시서가 준비되면 대기열로 넘어갑니다');` (`plan_decision:cancel`은 기존 `rerunStage` → `nextForTask`가 이미 `NONE('작업을 취소합니다')`를 돌려준다).
>    - `viewInbox`(319행): `task_now` 조회에 `(SELECT count(*) FROM inbox i2 WHERE i2.task_id = tasks.id AND i2.status = 'pending') AS pending_inbox`를 더한다.
> 3. **순서 (`src/core/order.ts`)**:
>    - `setTaskAfter`(137행): `['planned', 'queued', 'needs_user'].includes(t.status)`로 넓혀 예정 작업의 앞 작업도 나중에 바꿀 수 있게 한다.
>    - `depView`(184 ~ 185행): `a.status === 'planned'`일 때 그 작업에 대기 중 확인 요청이 있으면 `{ ...base, state: 'needs_user', note: \`앞 작업 ${r}이(가) 결정 필요(예정)\` }`, 없으면 `{ ...base, state: 'waiting', note: \`앞 작업 ${r}이(가) 예정 상태(지시서 대기)\` }`를 돌려준다.
> 4. **CLI (`src/cli/main.ts`)**:
>    - `BOOL`에 `'planned'`를 더한다.
>    - `STATUS_COLOR`에 `planned: '0'`, `STATUS_KO`에 `planned: '예정'`.
>    - `statusText(t)`와 `taskNowLine(t)`: `t.status === 'planned'`이면 단계(`·작업`)를 붙이지 않고, `Number(t.pending_inbox) > 0`이면 `결정 필요`(색 `'35'`), 아니면 `예정`(색 `'0'`)을 돌려준다.
>    - `task add`: `--planned`가 있으면 `noteActor(a)`로 처리자를 정해(`--as` · `IRIS_ACTOR` · `inAgentShell()` — `--on-behalf`는 막힘) `createTask(..., { ..., planned: true, note: readText(str(a, 'note')), needs_decision: str(a, 'needs-decision') }, actor)`를 부른다. `--planned`가 없으면 기존처럼 `ACTOR`를 쓰고, `--note` · `--needs-decision`이 들어왔으면 오류. 성공 출력에 예정 ID와(결정 요청이 함께 생겼으면) 확인함 ID를 보이고, 엔진 꺼짐 경고는 예정 작업에는 띄우지 않는다.
>    - `task edit <id>`: `[--title <글>] [--note <글>|@파일|none] [--needs-decision "<물음>"] [--as user|agent]` — `noteActor(a)`로 `tk.editPlannedTask`를 부른다(`--note none` 또는 `--note ""`면 메모 지움).
>    - `task ready <id>`: `(--body <글>|@파일 | --brief <파일>) [--title <글>] [--profile <p>] [--model <m>] [--priority N] [--after <id>] [--then-briefs <glob>] [--then-project <p>] [--then-model <m>] [--then-max N] [--fixes-baseline] [--no-common] [--no-split] [--as user|agent]` — `noteActor(a)`로 `tk.readyTask`를 부른다.
>    - `task list`: `t.status === 'planned'`인 줄의 `사유` 칸은 에이전트가 올렸으면(`inboxResolver(t.created_by, null)?.resolver === 'agent'`) 앞에 `[에이전트] `를 붙이고, `t.plan_note`가 있으면 그 한 줄, 없고 `pending_inbox > 0`이면 `t.status_reason`, 둘 다 없으면 `지시서 대기`를 보인다.
>    - `task show`: `d.status === 'planned'`이면 `만든 이: <표시>`(에이전트면 `[에이전트]`, 그 밖은 `inboxResolver`의 label 또는 원문)를 보이고, `d.plan_note`가 있으면 `── 메모` 절을, `d.status === 'planned'`이고 답한 `plan_decision` 확인 요청이 있으면 `── 답한 결정` 절(답 · 처리자)을 보인다.
>    - `statusCmd`(995행): `작업:` 줄에 `예정 ${s.tasks.planned}`(결정 필요가 1건 이상이면 `예정 ${s.tasks.planned}(결정 필요 ${s.planned_needs_decision})`)을 `대기열` 뒤에 보인다.
>    - `HELP`(305 ~ 321행)와 `noteActor` 머리 주석(50 ~ 54행)에 `task add --planned` · `task edit` · `task ready`를 맞춘다.
> 5. **README (`README.md`)**:
>    - 260행(`iris task` 명령 표)에 `add --planned [--note] [--needs-decision]` · `edit` · `ready`와 처리자 규칙을 간결하게 더한다. 470행의 알려진 한계 문장은 사실과 어긋나지 않으면 유지하거나 필요한 한 구절만 맞춘다.
>
> ## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
> - **"예정"을 새 상태 값 `'planned'`로 둔다**(기존 `'queued'` + 플래그 대신): `engine.ts`가 모든 곳에서 `status = 'queued'`만 잡으므로 엔진이 실수로 돌릴 틈이 없고, 옛 코드로 DB를 열어도 예정 작업을 실행하지 않는다. DB `tasks.status`에 `CHECK` 제약이 없어 스키마 마이그레이션도 필요 없다.
> - **짧은 메모는 `tasks.flags.plan_note`에 두고 `body`는 비워 둔다**: `body`는 완성된 지시서 전용으로 남겨 예정 메모가 실행 지시서로 섞이는 일을 막고, 스키마 변경도 피한다.
> - **"결정 필요"는 예정 작업에 묶인 확인함 항목(`kind: 'plan_decision'`)으로 통일한다**: 사용자의 결정이 확인함 한곳에 모이는 기존 구조(`iris inbox`, `decisionsWaiting`, `checkStaleInbox`, OS 알림, `userDecisions`)를 그대로 쓰고, 결정 처리의 처리자 규칙(`--as` · `--on-behalf`)도 `inbox resolve`의 것을 재사용한다. 예정 작업의 DB `status`는 `'planned'`를 유지하고, 대기 중 확인 요청(`pending_inbox > 0`)이 있을 때 화면 · CLI 상태 글을 **"결정 필요"**로 보인다.
> - **미해결 결정이 남은 예정 작업은 `ready`를 거절(`409 decision_pending`)한다**: 확인함 결정을 건너뛰고 대기열로 밀어 넣지 못하게 한다.
> - **명령 이름**: 올리기 `iris task add --planned`, 고치기/물음 붙이기 `iris task edit <id>`, 대기열로 넘기기 `iris task ready <id>`. 일반 `iris task add`(예정 아님)의 처리자(`ACTOR`)는 기존 동작을 유지하고, 예정 관련 명령(`add --planned` · `edit` · `ready`)만 `noteActor(a)`를 쓴다.
> - **범위 나누기**: 웹 API(`PATCH /api/tasks/:id`, `POST /api/tasks/:id/ready`)와 웹 큐 화면은 P2로 나눈다. `src/gateway/discord.ts`(`needsNote` · `!status`)는 파일 수를 6개 안쪽으로 묶기 위해 이번에 건드리지 않는다.
>
> ## 하지 않을 것
> - **예정 작업은 엔진이 절대 돌리지 않는다**(작업자 · 검토자 실행, 나누기, 재시도, 자동 반영 모두 없음). `src/engine/engine.ts`는 고치지 않는다(이미 `status = 'queued'`만 잡으며, 시험으로 못 박는다).
> - 기존 상태(`queued` · `running` · `waiting` · `needs_user` · `done` · `cancelled`)의 전이 · 동작과 일반 `iris task add`의 동작을 바꾸지 않는다.
> - DB 스키마 마이그레이션(`src/core/db.ts`)을 더하지 않는다(운영 DB 그대로 열림 · 옛 코드 하위 호환 유지).
> - 사용자의 결정을 에이전트가 대신 적는 길을 만들지 않는다(`edit`로 대기 중 결정을 지우거나 푸는 옵션 금지, 결정 해제는 `inbox resolve`와 기존 `--as` · `--on-behalf` 규칙으로만).
> - `src/server/server.ts`, `web/`, `src/gateway/discord.ts`를 고치지 않는다(웹 API · 화면은 P2).
> - `docs/working-rules.md` · `docs/tasks/_common.md`(보호 경로)와 기존 `docs/tasks/*.md`를 고치지 않는다.
> - 새 npm 패키지를 더하지 않는다. 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다. 범위 밖 다듬기를 하지 않는다.
> - 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 넣지 않으며, 토큰 · 메일 주소 · 환경 변수 값을 화면 · 로그에 싣지 않는다.
>
> ## 테스트 (먼저 실패를 본다)
> 새 시험 파일 `test/planned-task.test.ts`를 만든다(`test/resolver.test.ts`의 `cli()` 도우미 · `AGENT_SHELL` 패턴과 `test/helpers.ts`의 `world()` · `fake()`를 그대로 쓴다).
> - **엔진 절대 미실행 + `ready` 뒤 정상 실행**: `project.split = 'auto'`인 프로젝트에 `createTask(..., { planned: true, note: '메모' })`와 `needs_decision`이 붙은 예정 작업을 만들고 `w.engine.drain()`을 돌렸을 때 두 작업 모두 `status === 'planned'`, `runs` 0건, `then_briefs === null`, `chain_state === null`임을 단언. 이후 결정 없는 예정 작업에 `readyTask(..., { body: fake(...) })`를 부르면 `status === 'queued'`가 되고 `then_briefs.auto === true`, `w.engine.drain()` 뒤 정상 완료됨을 단언.
> - **유효성 · 상태 보호**: `planned: true`에 `body` · `brief` · `then_briefs` 거절, 일반 `createTask`에 `note` · `needs_decision` 거절, `readyTask`에 `body` · `brief` 모두 없으면 거절, `planned` 상태에서 `cancelTask` 뒤 `retryTask` 거절(`409 bad_state`), 대기 중 `plan_decision`이 남아 있으면 `readyTask` 거절(`409 decision_pending`).
> - **앞 작업(`--after`) 연동**: 일반 작업 B가 예정 작업 A를 `--after`로 가리키면 `w.engine.drain()`에서 B가 잡히지 않고 `orderState`에 `앞 작업 <A>이(가) 예정 상태(지시서 대기)`(A에 결정이 걸리면 `앞 작업 <A>이(가) 결정 필요(예정)`). A를 `ready`해 반영(`done`)하면 B가 실행됨. 예정 작업에 `setTaskAfter`도 동작.
> - **확인함(`plan_decision`) 연동 · 처리자 규칙**:
>   - `add --planned --needs-decision "A안 vs B안?"`을 `AGENT_SHELL`로 부르면 `created_by === 'ext-agent:cli'`, `inbox`에 `kind === 'plan_decision'`이 생기고, `iris task list` 출력에 상태 글 `결정 필요`와 `[에이전트]`가 그대로 보인다.
>   - `iris inbox resolve <ibx> answer --note "A안"`을 `--as user`로 처리하면 `resolver === 'user'`, 작업은 여전히 `status === 'planned'`이고 `iris task list`의 상태 글이 `예정`으로 바뀌며 `iris task show`에 답한 결정이 보인다. `AGENT_SHELL`에서 `--on-behalf "A안으로 해"`로 처리하면 `resolver === 'relay'` · `relayed_words === 'A안으로 해'`로 남고(`--note` 없이도 통과), `--as user` 없이 `AGENT_SHELL`에서 `--note "내 생각"`만 주면 `resolver === 'agent'`로 남는다.
>   - `plan_decision`을 `cancel`로 처리하면 예정 작업이 `cancelled`가 된다.
>   - `task add --planned` · `task edit` · `task ready`에 `--on-behalf`를 주면 오류(종료 코드 ≠ 0).
> - **요약 · 목록 글자 그대로 단언**:
>   - `iris task list`: 상태 글 `예정` · `결정 필요`, 에이전트가 올린 예정의 `[에이전트] <메모>`, 일반 사용자의 메모 한 줄을 글자 그대로 단언.
>   - `iris status`: `예정 2(결정 필요 1)` 및 결정 해소 뒤 `예정 2` 문자열을 글자 그대로 단언.
>   - `iris task edit`: 제목 · 메모 고치기, `--note none`으로 메모 지우기, `--needs-decision` 붙이기(중복 시 거절).
> - **돌리기**: 고친 곳의 시험 파일만 먼저(`IRIS_TEST=1 node --disable-warning=ExperimentalWarning --test test/planned-task.test.ts test/order.test.ts test/resolver.test.ts test/inbox-origin.test.ts`), `npm run typecheck`. 끝내기 전에 전체 `npm test`와 `CLAUDECODE=1 npm test`를 각각 한 번씩 돌려 둘 다 통과해야 한다.
>
> ## 끝난 상태 (작업자가 스스로 확인)
> - 위 새 시험이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `npm test`, `CLAUDECODE=1 npm test`가 모두 통과한다.
> - `git diff --name-only`의 바뀐 파일은 `src/core/tasks.ts`, `src/core/inbox-view.ts`, `src/core/order.ts`, `src/cli/main.ts`, `README.md`, `test/planned-task.test.ts`, 이 지시서 사본뿐이다. `src/core/db.ts` · `src/engine/engine.ts` · `src/server/` · `web/` · `docs/working-rules.md` · `docs/tasks/_common.md`는 바뀌지 않았다.
>
> ## 보고에 적을 것
> - 먼저 떨어진 시험 이름과 돌린 명령 · 결과 수(`npm test`, `CLAUDECODE=1 npm test` 각각).
> - `iris task list` · `iris status` · `iris task show`의 실제 출력 예시(토큰 · 메일 주소 없음 확인).
> - `editPlannedTask` · `readyTask` · `plan_decision` 처리의 함수 이름과 줄 번호.
> - 고친 `README.md` 줄.
>
> ## 이 지시서의 보관
> - 이 지시서(위 글 전체, 이 절은 빼고)를 `docs/tasks/q1-planned-task-core.md`로 저장해 같은 커밋에 넣는다. 글을 고치지 않는다.
>
> ## 덧붙임 — [에이전트](주 세션)가 직접 확인한 것
> - **대조한 사실** (`planner-next` `c46fb78`): `src/core/tasks.ts` 15행(`STATUSES`) · 311–323행(`retryTask`) · 599–602행(`resolveInbox`의 `needs_user` 검사) · 985–999행(`summary`), `src/engine/engine.ts` 143행 · 218행(`WHERE status = 'queued'`만 집음), `src/core/db.ts`의 `tasks.status`에 `CHECK` 제약이 없고 `flags` 열이 있는 것, `src/core/order.ts` 132–138행(`setTaskAfter`의 `['queued', 'needs_user']`), `src/cli/main.ts` 720행(`task after`가 이미 있음) · `task add`가 `ACTOR`를 쓰는 것을 읽어 맞는 것을 보았다. 이 작업 앞에 반영되는 작업이 같은 파일을 고쳤다면 행 번호는 밀릴 수 있으니 이름으로 찾는다.
> - **지금 운영 서버는 옛 코드(`a2f41c6`)로 돈다**: 이 작업이 반영된 뒤에도 운영 서버에 합치기 전까지는 `planned` 행이 운영 DB에 생기지 않는다. 시험은 임시 `IRIS_HOME`에서만 한다(사용자의 `~/.iris`에 시험 자료를 만들지 않는다).
