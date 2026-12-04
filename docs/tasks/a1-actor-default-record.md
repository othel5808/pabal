# 작업 t_p4sv31g7: [기능] 확인 요청을 누가 처리했는지 셋으로 가려 남기기 — 에이전트 CLI 안에서는 플래그 없이도 에이전트로, 사용자 말을 옮기면 원문과 함께 (코어 · CLI)

## 무슨 일 (2026-12-04)
에이전트(사용자를 대신해 CLI로 Iris를 부리는 AI 세션 — 큐의 작업자 · 검토자, Iris 안의 대화 에이전트와 다르다)가 `iris inbox resolve`로 확인 요청을 처리하면, `--as agent`(또는 `IRIS_ACTOR=agent`)를 잊은 경우 처리자가 `user:cli`로 남아 사람이 직접 한 것과 가를 수 없다. 또 "사용자가 말로 정한 것을 에이전트가 대신 넣는" 경우를 적을 자리가 없어, 에이전트가 메모에 `사용자 결정("…인용")`이라고 손으로 적어 왔다(운영 기록으로 확인).

이 작업은 처리자 기록 작업(a1 ~ a4) 가운데 첫째다. 처리자를 정하고 저장하고 CLI에 보이는 데까지 한다. 지시문에 싣는 길(a2), 웹 표시(a3), 작업 기준 문서(a4)는 뒤 작업이다. 이 작업만 합쳐진 상태에서는 "사용자 말 옮김" 처리도 지시문에는 지금처럼 에이전트 의견으로 실린다(처리자가 `ext-agent:cli`이므로) — 사용자 결정으로 잘못 실리는 쪽이 아니라 안전하다.

## 사용자가 정한 것
> "추가로 승인 부분도 사용자가 한건지 에이전트가 한건지 구분이 안가는 부분도 수정 해줘. 또한 실제로 이걸 배포했을 때도 문제 생기지 않게 기본 지침에 에이전트 승인일 경우 에이전트 승인이 되도록 해주고"

## 확인한 사실 (`planner-next` `ad6d5cb`)
- CLI 처리자: `src/cli/main.ts:48` `const ACTOR = 'user:cli'`. `noteActor`(50 ~ 64행)가 `--as` > `IRIS_ACTOR` > `'user'` 순으로 정하고, `agent`면 `AGENT_NOTE_ACTOR`(= `'ext-agent:cli'`, `src/core/decisions.ts:23`)를 돌려준다. 빈 `IRIS_ACTOR=` · 그 밖의 값은 오류.
- `noteActor`를 쓰는 곳은 넷뿐이다: `task say`(692행) · `task retry`(707행) · `inbox resolve --as-advised`(757행, `src/core/supervise.ts:153` `resolveAsAdvised` → `resolveInbox`) · `inbox resolve`(768행). `task cancel`(696) · `inbox dismiss`(789) · `task advice`(638) 등 나머지는 `ACTOR`(`user:cli`)를 그대로 쓴다.
- 저장: `src/core/tasks.ts` `resolveInbox`(555행~)가 `inbox.resolved_by`(`src/core/db.ts:228`)에 actor를 쓰고(565행), 이벤트 `inbox.resolved`를 같은 actor로 남긴다(566행, `data: { inbox_id, kind, choice }`). 열 추가는 `db.ts`의 `ALTER TABLE inbox ADD COLUMN …` 마이그레이션 방식(932 · 980행 근처)을 따른다.
- 펼침: `inflateInbox`(`tasks.ts:443-445`)가 `note_author`(`noteAuthor(resolved_by, resolved_note)` — 메모가 있을 때만)를 붙인다. 웹 API(`src/server/server.ts:378`)도 이 행을 그대로 돌려준다.
- 웹 처리자는 늘 `user:web`(`src/server/server.ts:111`, 378행). 바꿀 것 없다.
- CLI 표시: `inbox show`의 머리줄 `처리됨: ${resolution} (${resolved_by}, …)`(738행), 메모 줄 `메모 [사용자]|[에이전트]: …`(749행, `who()` 65 ~ 66행), 대기 중 처리 안내(747행), `inbox`(목록) 아래 안내(727행). `inbox --all` 표(722 ~ 724행)에는 처리자 칸이 없다.
- 도움말: 304 ~ 309행("주지 않으면 사용자로 기록"). README: 42행(기능 표), 259 · 268행(명령 표), 468행(알려진 한계 — "에이전트가 그것을 주지 않으면 지금처럼 사용자로 기록된다").
- 에이전트 CLI가 셸에 심는 환경 변수(에이전트가 이 컴퓨터에서 이름만 봄, 값은 보지 않음):
  - Claude Code: 그 안에서 뜬 셸에 `CLAUDECODE`와 `AI_AGENT`가 있다(실제로 봄).
  - Codex(0.159.3): 실행 파일 안의 글에 `CODEX_THREAD_ID` · `CODEX_SANDBOX`가 있다. 셸에 실제로 심기는지는 확인하지 못했다.
  - Antigravity CLI `agy`(1.5.13): 실행 파일 안의 글에 `ANTIGRAVITY_CONVERSATION_ID`와 `AI_AGENT`가 있다. 셸에 실제로 심기는지는 확인하지 못했다.
- 시험이 CLI를 부르는 도우미는 `{ ...process.env, NO_COLOR: '1', IRIS_TEST: '1' }`를 넘긴다(예: `test/note-author.test.ts:17-21`, `test/supervisor.test.ts`, `test/inbox-outcome.test.ts:17`). 큐의 작업자 · 검증은 Claude Code · Codex 안에서 돌 수 있으므로, 기본값을 바꾸면 이 도우미들이 `CLAUDECODE`를 물려받아 `user:cli`를 단언하는 시험(예: `test/supervisor.test.ts:133`, `test/note-author.test.ts` 47행의 "주지 않으면 user:cli")이 환경에 따라 떨어질 수 있다.

## 고칠 것
1. **처리자 정하기** — `noteActor`의 우선순위를 `--as user|agent` > `--on-behalf`(아래 2) > `IRIS_ACTOR` > 에이전트 환경 표시 > `user`로 바꾼다.
   - 에이전트 환경 표시: 이름 목록을 상수 하나로 둔다(예: `AGENT_ENV_MARKERS = ['CLAUDECODE', 'AI_AGENT', 'CODEX_THREAD_ID', 'CODEX_SANDBOX', 'ANTIGRAVITY_CONVERSATION_ID']`, 자리는 `src/core/decisions.ts` 또는 작은 새 모듈). 값이 비지 않은 것이 하나라도 있으면 에이전트. **값은 읽어 비교하지 않고 "있다 / 없다"만 본다.** 어느 이름으로 정해졌는지도 기록 · 화면 · 로그에 싣지 않는다.
   - 시험 모드(`IRIS_TEST=1`)에서는 에이전트 환경 표시를 보지 않는다. 단 `IRIS_TEST_AGENT_ENV=1`이면 본다(새 시험이 이 길을 켜서 확인한다). — 시험 결과가 작업자가 도는 셸(Claude Code · Codex)에 따라 달라지지 않게 하려는 것이다.
   - 기존 오류(빈 `IRIS_ACTOR=` · 그 밖의 값 · 옛 이름 `operator` 안내)는 그대로.
2. **사용자 말 옮김** — `iris inbox resolve <id> <선택> --on-behalf "<사용자 말 원문>"`과 `iris inbox resolve <id> --as-advised --on-behalf "…"`를 받는다.
   - 처리자는 `ext-agent:cli`(새 actor 값을 만들지 않는다). 사용자 말 원문은 `inbox`의 새 열 하나(예: `relayed_words TEXT`, 없으면 NULL)에 저장한다.
   - `--on-behalf`와 `--as user`를 함께 주면 오류. 빈 글 · 공백뿐이면 오류. 길이 상한을 둔다(예: 2000자, 넘으면 오류).
   - `resolveInbox`(와 `resolveAsAdvised`)는 `ResolveOptions`(`tasks.ts:490`)에 새 칸으로 원문을 받는다. 서버 API는 받지 않는다(웹은 늘 사용자).
3. **펼침** — `inflateInbox`가 처리된 요청에 두 칸을 더 붙인다: `resolver`(`'user' | 'agent' | 'relay' | 'other'`, 대기 중이면 null)와 `resolver_label`(사람이 읽는 글). 규칙: `relayed_words`가 있으면 `relay` → `에이전트(사용자 말 옮김: "…")`. 아니면 `ext-agent:`(예전 `operator:`) → `agent` → `에이전트`. `user:` → `user` → `사용자(웹)` · `사용자(CLI)` · `사용자(Discord)`. 그 밖(감독 `supervisor:` · `engine` · Iris 안의 `agent:`)은 `other` → actor 그대로. 이 판단 함수는 순수 함수로 `decisions.ts`에 둔다(뒤 작업 a2 · a3이 쓴다). 기존 `note_author`는 그대로 둔다.
   - 메모의 "[에이전트]" 꼬리표로 `user:`를 에이전트로 보는 기존 규칙(`noteAuthor`)은 메모 글쓴이에만 쓰고, 처리자 `resolver`에는 쓰지 않는다(처리자는 actor와 `relayed_words`로만 정한다).
4. **이벤트** — `inbox.resolved`의 `data`에 `by`(위 `resolver` 값)를 더하고, `relay`면 `relayed_words`도 넣는다. 메시지 끝에 ` · 처리: <resolver_label>`을 붙인다.
5. **CLI 표시**
   - `inbox show`: 처리된 요청 머리줄을 `처리됨: <선택> · 처리: <resolver_label> (<시각>)`으로. 원래 actor 문자열은 `--json`에 그대로 남는다.
   - `inbox --all`(목록): 표에 `처리` 칸을 더한다(대기 중이면 `-`).
   - 처리 안내(727 · 747행)에 `[--as agent | --on-behalf "<사용자 말>"]`를 더한다.
6. **도움말 · README** — 304 ~ 309행 도움말과 README 42 · 259 · 268 · 468행을 새 규칙에 맞춘다: 에이전트 CLI(Claude Code · Codex · agy) 안에서 부르면 주지 않아도 에이전트로 남는다, 사람이 그 안에서 직접 칠 때는 `--as user`, 사용자 말을 옮길 때는 `--on-behalf`. 468행의 "알려진 한계"는 "이름표일 뿐 신원 확인이 아니다 — 에이전트 CLI가 심는 환경 변수가 없는 곳에서 `--as`를 빼면 사용자로 남는다"로 고친다.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- 우선순위와 에이전트 환경 변수 목록(위 1). 목록의 Codex · agy 이름은 실행 파일 글로만 확인했다 — 셋 중 하나만 맞아도 그 CLI는 잡힌다. `AI_AGENT`는 Claude Code 셸에 실제로 있고 agy 실행 파일에도 있는 공통 이름이라 넣었다.
- 새 actor 값을 만들지 않고 `ext-agent:cli` + 새 열 하나로 "옮김"을 가른다 — 이미 `ext-agent:`를 에이전트로 보는 곳(`noteAuthor`, 지시문 절)이 그대로 맞게 돈다. 원문은 어디엔가 저장해야 하므로 열 하나는 꼭 필요하다.
- `--on-behalf`는 확인 요청 처리(`inbox resolve` 두 꼴)에만 둔다. 사용자 요청이 "승인 부분"이고, 지금까지 손으로 적어 온 곳도 확인함 메모다.
- 시험 모드에서 환경 표시를 끄는 장치(위 1) — 시험이 도는 셸에 따라 결과가 달라지지 않게.
- 표시 글: `사용자(웹)` · `사용자(CLI)` · `에이전트` · `에이전트(사용자 말 옮김: "…")`.

## 하지 않을 것
- 어느 종류의 요청을 에이전트가 혼자 처리해도 되는지 막는 장치(권한)를 만들지 않는다 — 사용자가 아직 정하지 않았다.
- 지나간 기록(`resolved_by`가 `user:cli`인 예전 행 등)을 고쳐 쓰지 않는다.
- 지시문에 싣는 길(`decisions.ts`의 `notesBy` · 절 머리, `tasks.ts`의 `why` · 피드백 머리)은 바꾸지 않는다(a2). 웹(`web/`)은 고치지 않는다(a3). `docs/working-rules.md`는 고치지 않는다(a4).
- `task cancel` · `inbox dismiss` · `task advice` · `src/agent/loop.ts:695`(`iris chat` 터미널 승인이 `user:cli`로 적음)의 처리자는 바꾸지 않는다 — 보고에만.
- 환경 변수의 값, 토큰, 메일 주소를 기록 · 화면 · 로그 · 이벤트에 싣지 않는다. 환경 변수는 "있다 / 없다"만 본다.
- 새 npm 패키지를 더하지 않는다.
- 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다(시험 도우미가 환경을 정리하는 것은 된다 — 단언은 그대로).
- "운영자"라는 낱말을 새로 쓰지 않는다(옛 값 `operator:` · "[운영자]"를 가리키는 기존 코드 주석은 그대로).

## 테스트 (먼저 실패를 본다)
`test/note-author.test.ts`(또는 새 `test/resolver.test.ts`)에:
- CLI `inbox resolve`를 `IRIS_TEST_AGENT_ENV: '1', CLAUDECODE: '1'`로, `--as` · `IRIS_ACTOR` 없이 부르면 `resolved_by`가 `ext-agent:cli`. (고치기 전에는 `user:cli` — 먼저 떨어진다.) 같은 조건에 `--as user`면 `user:cli`, `IRIS_ACTOR=user`면 `user:cli`.
- 같은 조건에서 `IRIS_TEST_AGENT_ENV` 없이(시험 모드) 부르면 `user:cli`.
- `--on-behalf "사용자 말"`: `resolved_by` = `ext-agent:cli`, `relayed_words` = 그 글, `inbox show --json`의 `resolver` = `relay`, 사람용 출력에 `에이전트(사용자 말 옮김: "사용자 말")`. `--as user`와 함께면 오류, 빈 글이면 오류. `--as-advised`와 함께도 된다.
- `inbox.resolved` 이벤트의 `data.by`, 메시지 끝의 ` · 처리: …`.
- `resolver` 판단 함수의 순수 시험: `user:web` · `user:cli` · `user:discord:<id>` · `ext-agent:cli` · `operator:cli` · `supervisor:x` · `engine` · 옮김.
- 기존 `test/note-author.test.ts`의 "주지 않으면 user:cli" 시험은 그대로 통과해야 한다.
- 돌리기: 고친 시험 파일만 직접(`node --test test/note-author.test.ts …`), `npm run typecheck`. 끝내기 전에 전체 `npm test`를 두 번 — 그냥 한 번, `CLAUDECODE=1 npm test` 한 번. 둘 다 통과해야 한다.

## 끝난 상태 (작업자가 스스로 확인)
- 위 시험이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `npm test`, `CLAUDECODE=1 npm test`가 통과한다.
- `git grep -n "process.env\[" -- src/cli/main.ts src/core/decisions.ts`로 본 에이전트 환경 표시 코드가 값을 비교 · 출력하지 않는다(있다 / 없다만).
- 바뀐 파일은 `src/cli/main.ts`, `src/core/decisions.ts`(또는 새 작은 모듈), `src/core/tasks.ts`, `src/core/db.ts`, `src/core/supervise.ts`(필요하면), `README.md`, 시험 파일, 이 지시서 사본뿐이다. `web/` · `docs/working-rules.md`는 바뀌지 않았다.

## 보고에 적을 것
- 새 열 이름, `resolver` 판단 함수 이름과 자리, 환경 변수 목록 상수 이름(뒤 작업 a2 · a3이 쓴다).
- 먼저 떨어진 시험 이름, 돌린 명령과 결과 수(`npm test` · `CLAUDECODE=1 npm test` 각각).
- 작업자 자신의 셸에 위 환경 변수 이름 가운데 무엇이 있었는지(이름만, 값 없이) — Codex로 도는 작업자면 Codex 이름이 실제로 있는지 확인이 된다.
- `noteActor`를 쓰지 않아 여전히 `user:cli`로 남는 곳 목록(위 "하지 않을 것"의 것 말고 더 찾았으면).
