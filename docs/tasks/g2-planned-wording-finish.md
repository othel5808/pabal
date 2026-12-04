# 작업 t_0s5j5b9q: [결함] 예정 작업의 글 마무리 — `task show`의 "결정 필요" 두 번, 예정 작업에 `task say`를 받는 CLI와 받지 않는 웹의 어긋남

## 무슨 일 (2026-12-05)
예정 작업의 글을 다듬은 두 작업(`ec522f7` 코어 · CLI — `docs/tasks/f2-planned-wording.md`, `00b89cf` 웹 — `docs/tasks/f2b-planned-wording-web.md`)이 반영된 통합 가지 `4fd8610`을 임시 환경에서 돌려 보니 둘이 남았다.
1. 결정을 기다리는 예정 작업을 CLI `iris task show`로 보면 상태 줄이 `상태: 결정 필요  (결정 필요: 어느 쪽으로 할까?)`로 "결정 필요"가 두 번 찍힌다. 앞 작업 `f2`는 `iris inbox show`의 "작업 지금" 줄(`taskNowLine`)만 고쳤다.
2. 예정 작업에 CLI `iris task say`를 쓰면 "지시를 남겼습니다. 다음 작업 실행 때 작업자에게 전달됩니다."라고 받는다. 웹 서랍은 예정 작업에 지시 입력 칸을 두지 않고 "예정 작업에는 추가 지시를 남기지 않습니다 …"라고 한다. 두 화면의 말이 어긋난다.

## 사용자가 정한 것
- 사용자(2026-12-05): 에이전트의 물음 "이어서 큐에 올릴 후속 작업을 골라 주세요. 모두 오늘 밤 확인에서 나온 것입니다."에 "예정 화면 글 다듬기"를 고름(다른 셋과 함께).
- 사용자(2026-12-05, 입력이 깨진 글자는 읽히는 대로 옮김): "확인 필요한 내용이 있으면 일단 홀딩하고 다른 진행할 수 있는 일부터 진행해줘"

이 둘을 고치라는 말은 따로 없었다. 고치기로 한 것과 방식은 [에이전트] 판단이다(아래 절).

## 확인한 사실 (planner-next 4fd8610)
- **CLI 상태 글** (`src/cli/main.ts`)
  - 172행 `plannedText(t)`: 예정 작업의 상태 글. 대기 중 확인 요청(`pending_inbox` > 0)이 있으면 `'결정 필요'`, 없으면 `'예정'`.
  - 173 ~ 176행 `statusText(t)`: 예정이면 `plannedText(t)`에 색을 입혀 돌려준다(결정 필요는 색 `'35'`).
  - 544행 `showTask(d)`, 546행: `console.log(\`상태: ${statusText(d)}  ${dim(\`(${d.status_reason})\`)}\`)` — 사유를 언제나 괄호로 덧붙인다. 그래서 결정 필요 예정 작업은 `상태: 결정 필요  (결정 필요: <물음>)`.
  - 972 ~ 979행 `taskNowLine(t)`: `f2`가 고친 곳. 예정이면 `label = plannedText(t)`, 사유(80자로 자름)가 `label`로 시작하면 사유만, 아니면 `label · 사유`(975행 `reason.startsWith(label) ? reason : …`). 이 판정은 함수 안에 그대로 적혀 있고 따로 꺼낸 도우미는 없다.
  - 805 ~ 809행 `task say`: 빈 글이면 `bad_args`, 아니면 `tk.addComment(db, ref, extra, noteActor(a))` 뒤 "지시를 남겼습니다. 다음 작업 실행 때 작업자에게 전달됩니다." 예정인지 보지 않는다.
  - 402행: 오류는 `console.error(\`오류: ${r.message}\`)`(stderr).
  - 332행 도움말: `iris task say <id> "<추가 지시>" [--as user|agent] | …`.
- **사유를 만드는 곳** (`src/core/tasks.ts`)
  - 176행 `planDecisionReason = (q) => \`결정 필요: ${oneLineTitle(q).slice(0, 120)}\`` — 물음이 있는 예정 작업의 사유. 156행(`createTask`) · 244행(`editPlannedTask`)에서 쓴다.
- **지시 남기기** (`src/core/tasks.ts` 465 ~ 473행 `addComment`): 빈 글 거절(`bad_comment`), 끝난 작업(`done` · `cancelled`) 거절(`task_closed`, 409, "끝난 작업에는 지시를 더할 수 없습니다. 새 작업을 만드세요."), 그 밖은 `comments`에 넣고 `task.comment` 이벤트. 예정 작업도 받는다.
  - 같은 파일 91행 · 200행에 이미 CLI 명령(`task ready` · `task edit`)을 안내하는 코어 오류 글이 있다. 220 · 275행은 상태가 맞지 않으면 `IrisError('bad_state', …, 409)`.
- **`addComment`를 부르는 곳**: `src/` 안에서는 CLI `src/cli/main.ts:807`과 서버 `src/server/server.ts:214`(`POST /api/tasks/:id/comments`, actor `user:web`) 둘뿐이다(`git grep -n addComment planner-next -- src`). `comments`에 넣는 SQL도 `tasks.ts:470` 한 곳뿐이다. Discord · 에이전트 도구에서 부르는 곳은 없다.
- **지시 전달** (`src/engine/engine.ts`): 672행 작업 단계 시작 때 `consumed_at IS NULL`인 지시를 읽어 지시문에 싣고, 696행에서 `consumed_at`을 찍는다. 예정 작업은 엔진이 돌리지 않으므로 예정 중에 남은 지시는 `ready` 뒤 첫 작업 실행 때 전달된다. `taskDetail`의 `next_run.comments`(`tasks.ts:437`)가 그 대기 지시를 보인다.
- **웹** (`web/src/plannedTasks.ts` 84 ~ 94행 `commentBlockView`): 예정이면 지시가 있을 때만 목록을 보이고 `canAdd: false`, 글 "예정 작업에는 추가 지시를 남기지 않습니다. 이미 남긴 지시는 지시서를 붙여 대기열로 넘긴 뒤 첫 작업 실행 때 전달됩니다." 지시가 없으면 칸이 없다. 막는 것은 화면뿐이고 API(server.ts:214)는 예정 작업의 지시를 받는다. 시험 `test/planned-web.test.ts:138-145`.
  - `docs/tasks/f2b-planned-wording-web.md` 43행은 "(나) 서버 · 코어에서 예정 작업의 지시를 막기"를 범위 때문에 버렸고, 49행에서 `task say` 동작을 바꾸지 않았다.
- **시험** (`test/planned-task.test.ts`): 307 ~ 320행 근처 `cli()` · `ok()` · `AGENT_SHELL` · `taskByTitle` 도우미. 379행 `assert.match(shown, /상태: 예정  \(결정 완료 \(사용자\(CLI\)\): A안\)/)`(답한 결정 — 바뀌지 않아야 함), 546 ~ 547행 `taskNowLine` 단언, 484행 `task list` 줄의 `결정 필요\s.*결정 필요: 어느 안\?`. 이 파일과 `test/planned-web.test.ts` · `test/split.test.ts`에는 예정 작업에 `addComment`를 부르는 곳이 없다. 엔진으로 지시 전달을 보는 기존 시험은 `test/engine.test.ts:559-571`(일반 작업). `test/planned-web.test.ts:48-57` `withApp()`으로 API를 부른다.
- **README.md** 260행(`iris task …` 줄)의 "**예정**" 부분은 `add --planned` · `edit` · `ready`를 적고 `say`가 예정 작업에 어떻게 되는지는 적지 않는다. 472행 "(`iris task say`는 다음 실행 때 전달된다)"는 일반 작업 이야기다.

## 고칠 것
1. **`task show` 상태 줄의 겹침** (`src/cli/main.ts`)
   - `plannedText` 곁에 작은 도우미 하나를 둔다(예: `const plannedReasonHasLabel = (t: Row): boolean => t.status === 'planned' && typeof t.status_reason === 'string' && t.status_reason.startsWith(plannedText(t));`).
   - `taskNowLine`의 975행 판정을 이 도우미로 바꾼다(결과 글은 그대로 — 80자로 자르는 것은 뒤에 두어 시작 글자가 같으므로 판정이 같다).
   - `showTask` 546행: 도우미가 참이면 `상태: ${statusText(d)}${d.status_reason.slice(plannedText(d).length)}`로 찍는다(색 없이 보면 `상태: 결정 필요: <물음>`, 사유는 자르지 않는다 — 지금도 자르지 않는다). 거짓이면 지금 그대로 `상태: ${statusText(d)}  (${사유})`.
   - 결과: 결정을 기다리는 예정 작업 `상태: 결정 필요: 어느 쪽?`, 물음 없는 예정 작업 `상태: 예정  (사용자(CLI)가 올림)`(그대로), 답한 결정 `상태: 예정  (결정 완료 (사용자(CLI)): A안)`(그대로), 예정이 아닌 작업 그대로.
2. **예정 작업에는 새 지시를 받지 않는다** (`src/core/tasks.ts` `addComment`)
   - 끝난 작업 검사(468행) 다음에: `if (t.status === 'planned') throw new IrisError('bad_state', \`예정 작업에는 추가 지시를 남기지 않습니다. 메모를 고치려면 iris task edit ${t.id} --note <글>, 지시서를 붙여 대기열로 넘기려면 iris task ready ${t.id} --body <글>|@파일 (또는 --brief <파일>).\`, 409);`
   - 빈 글 · 끝난 작업의 검사와 글, 예정이 아닌 작업의 동작은 그대로. 엔진 672 · 696행(이미 남아 있는 지시의 전달)은 고치지 않는다.
   - CLI `task say`(805 ~ 809행)는 고치지 않아도 이 오류가 `오류: …`로 찍히고 종료 코드가 0이 아니게 된다. 성공 글 "지시를 남겼습니다. 다음 작업 실행 때 작업자에게 전달됩니다."는 그대로(예정이 아닌 작업에만 나온다).
3. **README.md** 260행의 "**예정**" 부분, "이 셋의 처리자는 … 일반 `add`는 늘 `user:cli`다." 뒤에 한 문장을 더한다: `예정 작업에는 \`say\`(웹 · API의 추가 지시도)를 받지 않는다 — 메모는 \`edit --note\`, 지시서는 \`ready\`로 붙이고, 이미 남아 있던 지시는 \`ready\` 뒤 첫 작업 실행에 전달된다.` 그 밖의 README 글은 고치지 않는다.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- **1은 `taskNowLine`과 같은 판정을 도우미로 꺼내 `showTask`에도 쓴다** — 앞 작업 `f2`가 "작업 지금" 줄에서 쓴 "사유가 상태 글로 시작하면 상태 글을 한 번만" 규칙을 그대로 따른다. 결과 모양 `결정 필요: <물음>`은 `inbox show`의 `  상태: 예정 — 결정 필요: <물음>` · `작업 지금: … — 결정 필요: <물음>`과 같다. 버린 대안: 저장되는 사유 글(`planDecisionReason`)을 "물음: …"으로 바꾸기 — 이미 저장된 행은 그대로 남고, 기존 단언 여러 곳(planned-task.test.ts 44 · 229 · 334 · 338 · 483 · 484행 근처)과 `task list` 사유 칸 · 웹 서랍 머리까지 바뀐다.
- **2는 웹 쪽으로 맞추고, 코어 `addComment`에서 막는다** — 웹 화면은 이미 받지 않는데 API(server.ts:214)는 받으므로 CLI에서만 막으면 CLI · 웹 화면 · API 셋 가운데 API만 다르게 남는다. `addComment`를 부르는 곳이 CLI · 서버 둘뿐이라 코어 한 곳으로 둘 다 맞는다. 오류 글에 CLI 명령을 적는 것은 같은 파일 91 · 200행의 선례를 따른다(웹 화면은 예정 작업에 이 API를 부르지 않으므로 이 글을 보지 않는다). 상태 코드는 같은 파일의 상태 오류와 같은 `bad_state` · 409.
  - 버린 대안 (가) **웹을 CLI 쪽으로**(예정 서랍에 입력 칸을 두고 받기): 예정 작업에는 아직 지시서도 실행도 없어 "다음 작업 실행 때 작업자에게 전달"의 뜻이 흐리고, 메모(`edit --note`) · 지시서(`ready`)와 셋째 통로가 생긴다. `f2b`가 같은 까닭으로 칸을 숨겼다(f2b 43행). 웹 파일 · 시험(planned-web.test.ts 138 ~ 145행)도 되돌려야 한다.
  - 버린 대안 (나) **CLI에서만 막기**: API가 여전히 받아 어긋남이 남는다.
  - `f2b`(43 · 49행)는 범위를 줄이려고 코어에서 막지 않았다 — 이 작업은 그 남은 어긋남을 메우는 것이라 코어를 고친다.
- **이미 남아 있는 지시는 그대로 둔다** — 예정 작업에 이미 남은 지시(이 변경 전에 CLI · API로 남긴 것)는 지우거나 고치지 않고, 엔진이 `ready` 뒤 첫 작업 실행에 지금처럼 싣는다. 웹은 그런 지시가 있을 때만 목록과 안내를 보인다(바꾸지 않음).
- **웹 파일은 고치지 않는다** — `commentBlockView`의 글이 이미 새 동작과 맞는다. 그러므로 `npm run build:web`은 필요 없다(웹 파일을 고쳤다면 돌린다).
- 도움말 332행(`task say` 줄)은 고치지 않는다 — 예정 작업에서 막히는 것은 오류 글이 안내한다.

## 하지 않을 것
- 예정이 아닌 작업의 `task show` · `task say` 동작과 글(성공 글 "지시를 남겼습니다. …", 끝난 작업 오류 글)을 바꾸지 않는다. `taskNowLine`의 결과 글을 바꾸지 않는다.
- 사유를 만드는 코드(`planDecisionReason` · `createTask` · `editPlannedTask` · `readyTask`)와 이미 저장된 사유 · 지시를 고치지 않는다. 엔진의 지시 전달(engine.ts 672 · 696행)을 바꾸지 않는다.
- 스키마 · 마이그레이션 · 새 이벤트 종류를 만들지 않는다. 운영 DB가 고침 없이 그대로 열려야 한다.
- 처리자 규칙(`--as` · `--on-behalf` · `IRIS_ACTOR` · 에이전트 셸 감지, `noteActor`)을 바꾸지 않는다.
- 웹(`web/`)을 고치지 않는다. 서버 라우트(`src/server/server.ts`)도 고치지 않는다(코어 오류가 그대로 409로 나간다).
- 새 npm 패키지를 더하지 않는다. `docs/working-rules.md` · `docs/tasks/_common.md`를 고치지 않는다. 이미 있는 `docs/tasks/` 지시서를 고치지 않는다.
- 기존 시험을 지우거나 단언을 느슨하게 하지 않는다. 이 작업으로 동작이 바뀌어 떨어지는 기존 단언이 있으면(예정 작업에 `addComment`를 부르던 시험 — 확인한 범위에는 없다) 무엇을 왜 바꿨는지 보고에 적고 새 글자 그대로 고친다.
- 범위 밖 다듬기(다른 도움말 · README 줄, 다른 명령의 글)를 하지 않는다.
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 만들지 않는다. 토큰 · 메일 주소 · 인증 파일 내용을 읽거나 화면 · 로그에 싣지 않는다.
- 시험은 임시 `IRIS_HOME`(`world()`)에서만 — 사용자의 `~/.iris`에 시험 자료를 만들지 않는다. 시험에 실제 시계와 견줄 고정 날짜를 넣지 않는다.

## 테스트 (먼저 실패를 본다)
고치기 전에 새 시험을 돌려 떨어지는 것을 본 뒤 고친다. 글은 글자 그대로 단언한다.
`test/planned-task.test.ts`(그 파일의 `world()` · `cli()` · `ok()` · `taskByTitle` · `fk()`를 그대로 쓴다):
- **`task show` 겹침**: `cli(w, ['task', 'add', '--project', 'demo', '겹침 보기', '--planned', '--needs-decision', '어느 쪽?'])` 뒤 `task show <id>` 출력의 줄 가운데 `상태: 결정 필요: 어느 쪽?`이 있고, 출력에 `(결정 필요:`가 없다. 같은 시험에서 물음 없는 예정 작업(`--planned`만, CLI는 `user:cli`)의 `task show`에 `상태: 예정  (사용자(CLI)가 올림)` 줄이 그대로 있다. 379행의 답한 결정 단언은 그대로 통과해야 한다.
- **CLI `task say` 거절**: 예정 작업에 `cli(w, ['task', 'say', id, '하나'])` — 종료 코드가 0이 아니고, stderr에 `예정 작업에는 추가 지시를 남기지 않습니다. 메모를 고치려면 iris task edit ${id} --note <글>, 지시서를 붙여 대기열로 넘기려면 iris task ready ${id} --body <글>|@파일 (또는 --brief <파일>).`가 들어 있고, stdout에 `지시를 남겼습니다`가 없고, 그 작업의 `comments` 행이 0개다. 같은 시험에서 대기열 작업(`createTask(…, { body: 'b' }, 'user:test')`)에 `task say`는 지금처럼 종료 0, 출력 `지시를 남겼습니다. 다음 작업 실행 때 작업자에게 전달됩니다.`, 행 1개.
- **코어**: 예정 작업에 `addComment(w.db, id, 'x', 'user:test')`가 `bad_state` · 409로 던진다(파일의 `code()` 도우미).
- **이미 남은 지시의 전달**: 예정 작업을 만들고 `comments`에 행을 직접 넣는다(`w.db.run('INSERT INTO comments (id, task_id, author, body, created_at) VALUES (?,?,?,?,?)', …)` — 이 변경 전에 남은 지시를 흉내 낸다. 시각은 `Date.now()` 같은 지금 값). `readyTask(…, { body: fk({ work: [{ write: { 'a.txt': '1' } }] }) }, 'user:test')` 뒤 `taskDetail(...).next_run.comments`에 그 지시가 있고, `await w.engine.drain()` 뒤 작업이 `done`이고 그 행의 `consumed_at`이 찍혀 있다(`test/engine.test.ts:559-571`의 모양).
`test/planned-web.test.ts`(`withApp()`):
- 웹 API로 만든 예정 작업에 `POST /api/tasks/<id>/comments {body: 'x'}`가 409이고 지시가 남지 않는다. 대기열 작업에는 200(지금처럼).
돌리기: 고친 곳의 시험 파일만 먼저(`node --test test/planned-task.test.ts test/planned-web.test.ts`, 그리고 `addComment`를 쓰는 `test/engine.test.ts` · `test/note-author.test.ts` · `test/inbox-note.test.ts`), `npm run typecheck`. 끝내기 전에 전체를 한 번 — `CLAUDECODE=1 npm test`. 통과해야 한다.

## 끝난 상태 (작업자가 스스로 확인)
- 위 새 시험이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `CLAUDECODE=1 npm test`가 통과한다.
- `addComment`가 예정 작업을 거절하고, 예정이 아닌 작업에서는 전과 같다. 이미 남은 지시가 `ready` 뒤 첫 실행에 실리는 것을 시험으로 보았다.
- `web/` · `src/server/` · `docs/working-rules.md` · `docs/tasks/_common.md`는 바뀌지 않았다. README는 260행의 한 문장만 더했다.

## 보고에 적을 것
- 먼저 떨어진 시험 이름, 돌린 명령과 결과 수.
- 결정 필요 예정 작업의 `task show` 상태 줄 실제 글(고치기 전 · 뒤).
- 예정 작업에 `task say`를 했을 때의 실제 오류 글과 종료 코드, API의 상태 코드.
- 고친 기존 단언이 있으면 줄과 바뀐 글, 그 까닭.
- `addComment`를 부르는 곳을 이 지시서가 적은 둘(CLI · 서버) 말고 더 찾았으면 그 목록.
