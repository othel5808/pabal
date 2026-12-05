# [결함] 보통 작업의 사유에 처리자 원문(`user:cli`)이 그대로 보임 · 에이전트가 `task add` · `task after`로 한 일이 사용자로 기록됨

## 무슨 일 (2026-12-05)
1. 보통(예정이 아닌) 작업을 만들면 사유가 `생성됨 (user:cli)`, 다시 실행하면 `다시 실행 (user:cli)`처럼 내부 표기가 그대로 목록 · 서랍 · `task show`에 보인다. 예정 작업 쪽은 앞 작업(`ec522f7` — `docs/tasks/f2-planned-wording.md`)에서 `사용자(CLI)가 올림`처럼 고쳤다.
2. 에이전트(사용자를 대신해 CLI로 Iris를 부리는 AI 세션)가 `iris task add`(예정 아님) · `iris task after`를 돌리면 처리자가 늘 `user:cli`로 남는다. 그래서 에이전트가 올린 작업이 목록의 "만든 이"에 "사용자(CLI)"로 보인다. `task add --planned` · `task say` · `task retry` · `task cancel` · `inbox resolve`는 이미 `noteActor`로 사용자 / 에이전트를 가른다.

## 사용자가 정한 것
- 사용자(2026-12-05, 입력이 깨진 글자는 읽히는 대로 옮김): 에이전트가 범위 밖으로 남긴 넷을 설명하자(2번 = "작업 기록에 `user:cli`가 그대로 보이는 글. … 제가 이 세션에서 올린 보통 작업도 '사용자'가 올린 것으로 기록됩니다. 추천: 고칩니다.") "2번도 고쳐주고".

고치는 방식(아래 "고칠 것"의 글 모양 · 범위)은 [에이전트] 판단이다.

## 확인한 사실 (planner-next 996faf6)
- `src/core/tasks.ts` `createTask`: 사유를 `!input.planned ? \`생성됨 (${actor})\` : …`로 만든다(156행 근처). 같은 파일 `actorLabel(actor)`(178행 근처)는 `inboxResolver(actor, null)?.label ?? actor` — 알려진 처리자면 `사용자(CLI)` · `사용자(웹)` · `사용자(Discord)` · `에이전트`, 아니면 원문.
- 같은 파일 `retryTask`(497행 근처): 사유 `다시 실행 (${actor})${note ? \`: ${note}\` : ''}`.
- `src/cli/main.ts`: `const ACTOR = 'user:cli'`(49행). `noteActor(a)`(57행 근처)가 `--as` > `IRIS_ACTOR` > 에이전트 셸 감지 > 사용자 순으로 `user:cli` 또는 `ext-agent:cli`를 준다. `task add`(예정 아님, 704 ~ 709행 근처)와 `task after`(820행 근처 `setTaskAfter(…, ACTOR)`)는 `ACTOR`를 쓴다. `task retry`는 이미 `noteActor(a)`(825행 근처).
- 작업의 `created_by`를 읽는 곳은 표시뿐이다: `src/cli/main.ts` 181 · 186행 근처(`inboxResolver(t.created_by, null)`), `web/src/pages/Tasks.tsx`의 "만든 이"(`actorText(task.created_by)`), `web/src/plannedTasks.ts`. 
- `test/` · `web/src` · `src`에서 `생성됨 (` · `다시 실행 (`를 글자 그대로 찾으면 `src/core/tasks.ts`의 위 두 줄뿐이다(`git grep -n -E "생성됨 \(|다시 실행 \(" planner-next -- test web/src src`).
- README.md 260행(`iris task …` 줄)에 "일반 `add`는 늘 `user:cli`다."가 있다.

## 고칠 것
1. **사유 글** (`src/core/tasks.ts`)
   - 처리자가 `inboxResolver(actor, null)`로 알려진 것(사용자 경로 · 에이전트)일 때만 글을 바꾼다. 만들 때: `${actorLabel(actor)}가 올림`(예정 작업과 같은 글 — 예: `사용자(CLI)가 올림`, `에이전트가 올림`). 다시 실행: `${actorLabel(actor)}가 다시 실행${note ? \`: ${note}\` : ''}`.
   - 그 밖의 처리자(일정 · 이어 올리기 · 엔진 · 시험의 `test` 등 `inboxResolver`가 `null`을 주는 것)는 지금 글 그대로(`생성됨 (<원문>)`, `다시 실행 (<원문>)…`).
2. **CLI 처리자** (`src/cli/main.ts`)
   - 예정이 아닌 `task add`와 `task after`의 처리자를 `ACTOR` 대신 `noteActor(a)`로 한다(`--as user|agent` 허용, `--on-behalf`는 지금처럼 `noteActor`가 거절).
   - `noteActor` 위 주석의 "일반 task add는 이것을 쓰지 않는다(늘 user:cli)"와 도움말의 `task add` · `task after` 줄을 새 동작에 맞게 고친다(`[--as user|agent]`).
3. **README.md** 260행의 "일반 `add`는 늘 `user:cli`다."를 새 동작으로 고친다(`add` · `after`도 같은 순서로 처리자를 정한다는 한 문장). 그 밖의 README 글은 고치지 않는다.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- 글 모양은 예정 작업의 `…가 올림`을 그대로 따른다(같은 뜻에 두 글을 두지 않으려고).
- 알려지지 않은 처리자의 글은 그대로 둔다 — 일정 · 이어 올리기 등의 원문 표기를 사람이 읽는 글로 바꾸는 것은 이 작업 범위 밖이다.
- `task after`를 함께 넣었다 — 같은 "에이전트가 한 일이 사용자로 남는" 자리이고 한 줄이다. 계정 · 프로필 · 프로젝트 · 일정 등 다른 명령의 `ACTOR`는 건드리지 않는다.

## 하지 않을 것
- 이미 저장된 사유 · `created_by` · 이벤트를 고치지 않는다(스키마 · 마이그레이션 없음). 운영 DB가 고침 없이 열려야 한다.
- `noteActor`의 규칙(`--as` · `--on-behalf` · `IRIS_ACTOR` · 에이전트 셸 감지)과 `inboxResolver` · `actorView`의 글을 바꾸지 않는다.
- 작업자 · 검토자 지시문에 작업 본문을 싣는 방식(누구의 요청으로 싣는지)을 바꾸지 않는다. 처리자에 따라 엔진 동작이 갈리게 하지 않는다.
- `task add` · `task after` 말고 다른 명령의 처리자를 바꾸지 않는다. 웹 API의 처리자(`user:web`)를 바꾸지 않는다.
- 새 npm 패키지를 더하지 않는다. `docs/working-rules.md` · `docs/tasks/_common.md` · 이미 있는 `docs/tasks/` 지시서를 고치지 않는다.
- 시험은 임시 `IRIS_HOME`에서만. 실제 시계와 견줄 고정 날짜를 넣지 않는다. 토큰 · 메일 주소 · 인증 파일 내용을 읽거나 싣지 않는다.

## 테스트 (먼저 실패를 본다)
새 시험을 먼저 써서 떨어지는 것을 본 뒤 고친다. 글은 글자 그대로 단언한다. 기존 도우미(`test/planned-task.test.ts`의 `world()` · `cli()` · `AGENT_SHELL` 등)를 쓴다 — 새 시험 파일을 둘지 기존 파일에 더할지는 작업자가 정한다.
- 코어: `createTask(db, {…}, 'user:cli')`의 `status_reason`이 `사용자(CLI)가 올림`, `'user:web'`이면 `사용자(웹)가 올림`, `'ext-agent:cli'`면 `에이전트가 올림`, `'test'`면 `생성됨 (test)`(그대로).
- 코어: `retryTask`(다시 실행할 수 있는 상태의 작업에) `'user:cli'` · 메모 `한 번 더` → 사유 `사용자(CLI)가 다시 실행: 한 번 더`, 메모 없이 `'ext-agent:cli'` → `에이전트가 다시 실행`, `'test'` → `다시 실행 (test)`.
- CLI: 에이전트 환경 표시가 있는 셸(`AGENT_SHELL`)에서 `task add`(예정 아님) → 그 작업의 `created_by`가 `ext-agent:cli`, `task list` 출력의 그 줄 사유에 `에이전트가 올림`. 환경 표시가 없으면 `user:cli` · `사용자(CLI)가 올림`. 에이전트 셸에서 `--as user`면 `user:cli`. `task add … --on-behalf "x"`는 거절(종료 코드 0 아님).
- CLI: 에이전트 셸에서 `task after <id> <앞>` → 그 변경을 기록한 이벤트의 actor가 `ext-agent:cli`(`setTaskAfter`가 남기는 이벤트를 코드에서 찾아 그 종류로 단언한다. 이벤트를 남기지 않으면 보고에 적고 이 단언은 뺀다).
- 이 변경으로 떨어지는 기존 단언(에이전트 셸의 일반 `task add`가 `user:cli`라고 보던 것 등)은 새 동작 글자로 고치고, 어느 줄을 왜 고쳤는지 보고에 적는다. 그 밖의 기존 단언은 지우거나 느슨하게 하지 않는다.
돌리기: 고친 시험 파일만 먼저, `npm run typecheck`, 끝내기 전에 `CLAUDECODE=1 npm test` 전체 한 번. 통과해야 한다.

## 끝난 상태 (작업자가 스스로 확인)
- 새 시험이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `CLAUDECODE=1 npm test` 통과.
- `web/`은 바뀌지 않았다(웹은 서버가 준 사유 글을 그대로 보인다 — 아니라면 보고에 적는다).

## 보고에 적을 것
- 먼저 떨어진 시험 이름, 돌린 명령과 결과 수.
- 고친 기존 단언의 줄 · 바뀐 글 · 까닭.
- 작업의 `created_by`나 생성 이벤트의 actor를 표시 말고 다른 판단에 쓰는 곳을 찾았으면 그 목록(찾지 못했으면 "없음").
- 이 지시서 안의 두 요구가 부딪히는 곳을 만나면 한쪽을 골라 고치지 말고 무엇이 부딪히는지.
