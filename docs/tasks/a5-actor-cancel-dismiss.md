# 작업 t_kqn7ber5: [기능] 작업 취소 · 확인함 치우기도 누가 했는지 가려 남기기 — `iris task cancel` · `iris inbox dismiss`를 `inbox resolve`와 같은 처리자 규칙으로 (CLI)

## 무슨 일 (2026-12-04)
처리자 기록 작업(a1 ~ a3)으로 `iris inbox resolve` · `task say` · `task retry`는 처리자를 `--as` > `--on-behalf` > `IRIS_ACTOR` > 에이전트 CLI 환경 표시(Claude Code · Codex · agy) > 사용자 순으로 정해, 에이전트(사용자를 대신해 CLI로 Iris를 부리는 AI 세션 — 큐의 작업자 · 검토자, Iris 안의 대화 에이전트와 다르다)가 부르면 플래그 없이도 `ext-agent:cli`로 남는다. 그런데 `iris task cancel`과 `iris inbox dismiss`는 a1에서 범위 밖으로 뺐기 때문에 여전히 늘 `user:cli`로 남는다. 에이전트가 작업을 취소해도 기록에는 사람이 취소한 것으로 보이고, 그 작업에 걸려 있던 확인 요청도 처리자가 `사용자(CLI)`로 남는다.

이 작업은 이 둘만 같은 규칙에 맞춘다. 웹(`user:web`)과 그 밖의 CLI 명령은 건드리지 않는다.

## 사용자가 정한 것
> "추가로 승인 부분도 사용자가 한건지 에이전트가 한건지 구분이 안가는 부분도 수정 해줘. 또한 실제로 이걸 배포했을때도 문제 생기지 않게 기본 지침에 에이전트 승인일 경우 에이전트 승인이 되도록 해주고"

## 확인한 사실 (`planner-next` `d8eeb5d`)
- 처리자 정하기: `src/cli/main.ts:55-67` `noteActor(a, opts = {})`. 순서는 `--as user|agent` > `--on-behalf`(`opts.relay`일 때만, 아니면 `--on-behalf`를 주면 오류 — 59행) > `IRIS_ACTOR` > `inAgentShell()` > `user`. `user`면 `ACTOR`(`'user:cli'`, 48행), `agent`면 `AGENT_NOTE_ACTOR`(`'ext-agent:cli'`, `src/core/decisions.ts:23`). 빈 `IRIS_ACTOR=` · 그 밖의 값은 오류(옛 이름 `operator` 안내 포함). 머리 주석(50 ~ 54행)은 "작업 · 검토 지시문에 실리는 글을 남기는 명령(task say · task retry · inbox resolve)"이라고 적혀 있다.
- 에이전트 환경 표시: `src/core/decisions.ts:51` `AGENT_ENV_MARKERS`(`CLAUDECODE` · `AI_AGENT` · `CODEX_THREAD_ID` · `CODEX_SANDBOX` · `ANTIGRAVITY_CONVERSATION_ID`), `:57-60` `inAgentShell(env = process.env)` — 값이 비지 않은 이름이 하나라도 있으면 참. `IRIS_TEST === '1'`이고 `IRIS_TEST_AGENT_ENV !== '1'`이면 늘 거짓(58행).
- `noteActor`를 쓰는 곳: `task say`(704행) · `task retry`(719행) · `inbox resolve --as-advised`(769행) · `inbox resolve`(780행).
- **`task cancel`**: `src/cli/main.ts:707-710`, 708행 `tk.cancelTask(db, ref, str(a, 'reason') ?? '', ACTOR)`. 코어 `src/core/tasks.ts:301-308` `cancelTask(db, taskId, reason, actor)`:
  - `transition(...)`(177행~)에 `{ status: 'cancelled', reason: reason || '사용자가 취소함', actor }`(305행) → 이벤트 `task.status`(actor 그대로, `data.to.status = 'cancelled'`, 193 ~ 197행), 그리고 `retireCancelledTaskLessons(db, tr.actor, taskId)`(199행, 872행~)로 교훈을 끄며 같은 actor를 쓴다.
  - 그 작업의 대기 중 확인 요청을 `status='resolved', resolution='task_cancelled', resolved_by=<actor>`로 닫는다(306행, 이벤트는 따로 남기지 않음). 그래서 지금은 에이전트가 취소해도 그 요청의 처리자(`inflateInbox` → `inboxResolver`, `tasks.ts:448-450`)가 `사용자(CLI)`로 보인다.
  - 사유를 주지 않으면 사유 글이 "사용자가 취소함"으로 남는다(305행) — 에이전트가 취소해도 같다.
- **`inbox dismiss`**: `src/cli/main.ts:800-803`, 801행 `tk.dismissInbox(db, ref, ACTOR)`. 코어 `src/core/tasks.ts:483-492` `dismissInbox(db, inboxId, actor)` — `inbox.dismissed_at`만 채우고 이벤트 `inbox.dismissed`를 그 actor로 남긴다(489행, `data: { inbox_id }`). `inbox` 행에 치운 이를 적는 열은 없다.
- 다른 부르는 곳: 웹 `src/server/server.ts:198`(`/api/tasks/:id/cancel`) · `:382`(`/api/inbox/:id/dismiss`)는 서버의 `ACTOR`(`user:web`)를 넘긴다 — 바꾸지 않는다. 시험은 코어를 직접 부를 때 `'user:test'` · `'test'` 등을 넘긴다(`test/engine.test.ts:546`, `test/learning-queue.test.ts` 여러 곳, `test/order.test.ts:78`, `test/run-leftover.test.ts:283`, `test/cli-chat.test.ts:668`, `test/inbox-origin.test.ts:251`). CLI로 `inbox dismiss`를 부르는 시험은 `test/inbox-origin.test.ts:287`(종료 코드와 목록만 본다, actor는 보지 않음).
- 시험이 처리자를 다루는 방식: `test/resolver.test.ts`의 `cli()` 도우미(15 ~ 21행)가 `{ ...process.env, NO_COLOR: '1', IRIS_TEST: '1', IRIS_ACTOR: undefined, IRIS_TEST_AGENT_ENV: undefined }`에서 `AGENT_ENV_MARKERS` 이름을 모두 지운 뒤 시험이 준 env를 얹는다. 에이전트 셸은 `AGENT_SHELL = { IRIS_TEST_AGENT_ENV: '1', CLAUDECODE: '1' }`(27행)로 흉내 낸다. 확인 요청은 `addInbox`로 만드는 `item()`(23 ~ 25행), 행은 `row()`(26행). 다른 시험의 CLI 도우미는 `IRIS_TEST: '1'`을 넘기므로 작업자가 도는 셸의 `CLAUDECODE`를 물려받아도 처리자가 바뀌지 않는다.
- 도움말(`src/cli/main.ts`): 309행 `task … cancel <id> [--reason <사유>]`(`--as` 없음), 317행 `iris inbox dismiss <id>`(`--as` 없음), 319행 "task say · task retry · inbox resolve에 쓰임".
- README(`planner-next`): 260행(`task` 명령 표 — `say` · `retry`의 `--as` 설명), 269행(`inbox` 명령 표 — `dismiss`는 "방금 처리한 것에서 치운다"만), 470행(알려진 한계 끝 문장 "`task cancel` · `inbox dismiss` · `task advice` · `iris chat` 터미널 승인은 여전히 `user:cli`로 남는다." — 이 작업 뒤에는 틀린 글이 된다).
- 이 작업 뒤에도 `user:cli`로 남는 CLI 자리(이번에 고치지 않는다, 아래 "하지 않을 것"):
  - `src/cli/main.ts`의 `ACTOR`: 계정 389 · 401 · 405 · 412 · 417, 프로필 441 · 446 · 450, 프로젝트 477 · 486 · 490, `task add` 631, `task advice done|drop|open` 650, `task after` 714, 일정 878 · 883 · 887, 대화 `session stop` 931 · `session rm` 936, `settings` 1288, 다른 CLI 모듈에 넘기는 `cli()`의 `actor: ACTOR` 1222(→ `src/cli/calendar.ts` · `connect.ts` · `extra.ts`(교훈 · 스킬 · Discord) · `mail.ts`의 `x.actor`).
  - 글자 그대로 `'user:cli'`: `src/cli/chat.ts:61 · 141 · 153 · 158 · 339 · 495`(`iris chat` 대화), `src/agent/loop.ts:695`(`iris chat` 터미널 승인), `src/connect/agent-calendar.ts:686` · `src/connect/agent-mail.ts:369`(터미널에서 일정 · 메일 승인).

## 고칠 것
1. **처리자 정하기** — `src/cli/main.ts` 708행과 801행의 `ACTOR`를 `noteActor(a)`로 바꾼다(`opts.relay` 없이 — 그러면 `--on-behalf`는 지금 있는 59행 오류로 막힌다). `--as` 값 검사 · `IRIS_ACTOR` 오류도 `noteActor`의 것을 그대로 쓴다. 새 우선순위 · 새 환경 판정을 만들지 않는다.
   - 효과: 에이전트 CLI 안에서(또는 `--as agent` · `IRIS_ACTOR=agent`로) `task cancel`을 부르면 `task.status` 이벤트, 교훈 끄기 기록, 그 작업의 대기 중 확인 요청 `resolved_by`가 모두 `ext-agent:cli`가 되고, 그 요청의 처리자가 `에이전트`로 보인다(`inboxResolver`는 이미 `ext-agent:`를 에이전트로 본다 — 고칠 것 없음). `inbox dismiss`는 `inbox.dismissed` 이벤트의 actor가 `ext-agent:cli`가 된다.
   - `noteActor` 머리 주석(50 ~ 54행)의 명령 목록에 `task cancel` · `inbox dismiss`를 더한다.
2. **취소 사유 기본 글** — `src/core/tasks.ts:305`에서 사유를 주지 않았고 actor가 에이전트(`decisions.ts`의 기존 판정 — 예: `inboxResolver(actor, null)?.resolver === 'agent'`, 또는 이미 있는 앞머리 목록을 쓰는 작은 함수 하나 — 새 판정 규칙을 따로 만들지 않는다)면 "에이전트가 취소함", 아니면 지금처럼 "사용자가 취소함".
3. **도움말** — 309행 `cancel <id> [--reason <사유>]` 뒤에 `[--as user|agent]`, 317행 `iris inbox dismiss <id>` 뒤에 `[--as user|agent]`를 더하고, 319행 "task say · task retry · inbox resolve에 쓰임"에 `task cancel` · `inbox dismiss`를 더한다. 그 밖의 도움말 글은 고치지 않는다.
4. **README** — 470행 끝 문장에서 `task cancel` · `inbox dismiss`를 빼고(남는 것: `task advice` · `iris chat` 터미널 승인 — 위 "확인한 사실"의 남는 자리 가운데 사용자가 고르는 승인 · 처리에 가까운 것만 지금처럼 적는다), 260행의 `say` · `retry` `--as` 설명에 `cancel`을 같은 규칙으로 넣고, 269행 `dismiss` 설명에 "`--as`는 `resolve`와 같다"를 몇 낱말로 더한다. 각 한두 줄 안에서 고치고 문단을 새로 쓰지 않는다.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- `task cancel` · `inbox dismiss`까지 넓히는 것 자체 — 에이전트가 사용자에게 "넷이 끝난 뒤 같은 방식으로 맞추는 작은 작업을 하나 더 올리겠습니다"라고 알린 것이고, 사용자가 따로 정한 것이 아니다.
- 이 둘에 `--on-behalf`(사용자 말 옮김)는 붙이지 않는다 — a1이 `inbox resolve`에만 두었고, 원문을 저장할 자리(`inbox.relayed_words`)도 확인 요청에만 있다.
- 취소 사유 기본 글을 처리자에 맞추는 것(위 2) — 처리자를 에이전트로 바꿔도 사유 글이 "사용자가 취소함"이면 기록이 서로 어긋나기 때문이다.
- `task cancel`이 닫는 확인 요청의 `resolved_by`도 같은 actor를 따르게 그대로 둔다(코어가 이미 그렇게 함) — 따로 `user:cli`로 묶어 두지 않는다.
- 범위를 이 둘로 한정 — 나머지 `user:cli` 자리(위 목록)는 구성 변경 · 대화처럼 "승인"과 거리가 있거나(계정 · 프로필 · 설정 등), 다른 경로(`iris chat` 터미널 승인)라 따로 볼 일이다.

## 하지 않을 것
- 위 "확인한 사실"의 남는 `user:cli` 자리(`ACTOR`를 쓰는 다른 명령, `cli()`의 `actor`, `src/cli/chat.ts`, `src/agent/loop.ts:695`, `src/connect/agent-calendar.ts:686`, `src/connect/agent-mail.ts:369`, `task advice`)를 바꾸지 않는다 — 더 찾았으면 보고에만.
- `task cancel` · `inbox dismiss`에 `--on-behalf`를 붙이지 않는다. 새 actor 값 · 새 DB 열 · 새 이벤트 종류를 만들지 않는다(`inbox`에 "치운 이" 열을 더하지 않는다).
- 웹(`web/`)과 서버(`src/server/server.ts` — `user:web`)를 고치지 않는다.
- `docs/working-rules.md` · `docs/tasks/_common.md`(보호 경로)를 고치지 않는다. 이미 있는 `docs/tasks/a1-*.md` ~ `a3-*.md`도 고치지 않는다.
- 지나간 기록(이미 `user:cli`로 남은 이벤트 · `resolved_by` · 사유 글)을 고쳐 쓰지 않는다.
- 환경 변수의 값, 토큰, 메일 주소를 기록 · 화면 · 로그 · 이벤트에 싣지 않는다. 환경 변수는 지금처럼 "있다 / 없다"만 본다(`inAgentShell`을 그대로 쓴다).
- 새 npm 패키지를 더하지 않는다.
- 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다.
- "운영자"라는 낱말을 새로 쓰지 않는다.

## 테스트 (먼저 실패를 본다)
`test/resolver.test.ts`에 더한다(그 파일의 `cli()` 도우미 · `AGENT_SHELL` · `item()` · `row()`를 그대로 쓴다 — 환경 감지는 a1과 같이 `IRIS_TEST=1`이면 꺼지고 `IRIS_TEST_AGENT_ENV=1`이면 켜진다). 작업은 `createTask(w.db, { project: 'demo', title: '…' }, 'test')`로 만든다(`test/core.test.ts:87`과 같은 꼴).
- **`task cancel`**: 작업 하나와 그 작업에 묶인 대기 중 확인 요청 하나(`addInbox`에 `task_id`)를 만들고 CLI `task cancel <id>`를 `AGENT_SHELL`로, `--as` · `IRIS_ACTOR` 없이 부르면
  - `type = 'task.status'`이고 `json_extract(data, '$.to.status') = 'cancelled'`인 이벤트의 actor가 `ext-agent:cli`(고치기 전에는 `user:cli` — 먼저 떨어진다),
  - 그 확인 요청의 `resolved_by`가 `ext-agent:cli`, `inbox show --json`의 `resolver`가 `agent`,
  - 사유를 주지 않았으면 작업의 `status_reason`이 "에이전트가 취소함".
  - 같은 조건에 `--as user` → 이벤트 actor `user:cli`, 사유 "사용자가 취소함". `IRIS_ACTOR=user` → `user:cli`. `AGENT_SHELL` 없이 `{ CLAUDECODE: '1' }`만(시험 모드) → `user:cli`. `--reason "그만"`을 주면 처리자와 상관없이 사유는 "그만".
  - `--on-behalf "말"`을 주면 오류(종료 코드 0이 아님, 출력에 `--on-behalf`), 작업 상태는 그대로.
- **`inbox dismiss`**: `item()`으로 만든 요청을 코어 `resolveInbox(w.db, id, 'ok', undefined, 'user:web')`로 처리한 뒤 CLI `inbox dismiss <id>`를 `AGENT_SHELL`로 부르면 `type = 'inbox.dismissed'`이고 `json_extract(data, '$.inbox_id') = id`인 이벤트의 actor가 `ext-agent:cli`(먼저 떨어진다). `--as user` → `user:cli`, 시험 모드(`{ CLAUDECODE: '1' }`만) → `user:cli`. `--on-behalf`를 주면 오류이고 `dismissed_at`은 NULL 그대로.
- 기존 `test/resolver.test.ts` · `test/inbox-origin.test.ts`(287행 `inbox dismiss`) · 취소를 다루는 시험(`test/engine.test.ts` · `test/learning-queue.test.ts` · `test/order.test.ts` · `test/run-leftover.test.ts`)은 그대로 통과해야 한다.
- 돌리기: 고친 곳의 시험 파일만 직접(`node --test test/resolver.test.ts test/inbox-origin.test.ts` — 사유 기본 글을 고쳤으면 `test/learning-queue.test.ts`도), `npm run typecheck`. 끝내기 전에 전체 `npm test`를 두 번 — 그냥 한 번, `CLAUDECODE=1 npm test` 한 번. 둘 다 통과해야 한다.

## 끝난 상태 (작업자가 스스로 확인)
- 위 새 시험이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `npm test`, `CLAUDECODE=1 npm test`가 통과한다.
- `git grep -n "cancelTask(db, ref\|dismissInbox(db, ref" -- src/cli/main.ts`로 본 두 줄이 `noteActor(a)`를 넘긴다.
- 바뀐 파일은 `src/cli/main.ts`, `src/core/tasks.ts`(사유 기본 글 — 필요하면 `src/core/decisions.ts`에 작은 판정 함수 하나), `README.md`, `test/resolver.test.ts`, 이 지시서 사본뿐이다. `web/` · `src/server/` · `docs/working-rules.md` · `docs/tasks/_common.md`는 바뀌지 않았다.

## 보고에 적을 것
- 먼저 떨어진 시험 이름, 돌린 명령과 결과 수(`npm test` · `CLAUDECODE=1 npm test` 각각).
- 사유 기본 글을 어디서 어떤 판정으로 정했는지(함수 이름 · 자리).
- 고친 도움말 · README 줄.
- 위 목록 말고 여전히 `user:cli`로 남는 곳을 더 찾았으면 그 목록(고치지 않고).
