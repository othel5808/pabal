# 작업 t_ztxbdega: [개선] 확인함 "방금 처리한 것" 표에 처리자 칸, 작업 화면 개요의 "만든 이"를 사람이 읽는 이름으로 (CLI · 웹)

## 무슨 일 (2026-12-04)
`planner-next` 끝 커밋을 임시 환경에서 실제로 돌려 확인하다가 작은 어색한 점이 나왔다.
- `iris inbox list`의 대기 목록 아래 "방금 처리한 것" 표에는 누가 처리했는지(사용자 / 에이전트 / 에이전트(사용자 말 옮김))가 없다. 처리자를 보려면 `iris inbox show` · `iris events` · 웹을 열어야 한다.
- 웹 작업 화면 개요의 "만든 이"가 `user:cli` 같은 내부 값 그대로 찍힌다. 같은 화면의 기록 탭 · 확인함 카드는 이미 "사용자(CLI)" · "에이전트"처럼 사람이 읽는 이름을 쓴다.

이 작업은 이미 있는 처리자 판정 · 글 함수를 그대로 써서 이 두 자리만 맞춘다. 처리자를 정하는 규칙 자체는 바꾸지 않는다.

## 사용자가 정한 것
에이전트가 "실제 확인에서 작은 어색한 점 다섯이 나왔습니다. 어느 것을 고치는 작업으로 올릴까요?"라고 물었고, 사용자가 고른 것(2026-12-04) 가운데 이 작업에 해당하는 것:
> **확인함 목록에 처리자 칸** — "`iris inbox list`의 '방금 처리한 것' 표에 누가 처리했는지가 없어 상세를 열어야 보입니다. 작업 화면 개요의 '만든 이'가 내부 값(user:cli) 그대로 찍히는 것도 함께 고칩니다."

## 확인한 사실 (`planner-next` `7d3fdef`)
- **CLI "방금 처리한 것" 표**: `src/cli/main.ts:725~` `inboxCmd`의 `list`. 대기 목록 표(733행)에는 이미 `처리` 칸이 있어 `i.resolver_label ? clip(i.resolver_label, 30) : '-'`를 찍는다(734행 — `--all`로 처리된 요청까지 볼 때 보인다). 그 아래 "방금 처리한 것" 표(738 ~ 741행)의 칸은 `['ID', '작업 · 나온 곳', '요청', '고른 것', '결과', '작업 지금']`(739행)뿐이고 처리자 칸이 없다. 행은 `tk.listInbox(db, { status: 'recent' })`(730행)에서 오며, `--all` · `--json`이면 이 표를 그리지 않는다(730행).
- **처리자 값은 이미 행에 있다**: `src/core/tasks.ts:446-451` `inflateInbox`가 처리된 요청마다 `resolver` · `resolver_label`을 붙이고(`inboxResolver(i.resolved_by, i.relayed_words)`, 449행), `listInbox`(461행~)는 `recent`에서도 모든 행을 `inflateInbox`로 지난다. 판정 · 글은 `src/core/decisions.ts:79-88` `inboxResolver`: 옮긴 말이 있으면 `에이전트(사용자 말 옮김: "<원문>")`, `ext-agent:` · `operator:` → `에이전트`, `user:web|cli|discord:` → `사용자(웹|CLI|Discord)`, 그 밖의 `user:` → `사용자`, 나머지(감독 · 엔진 등) → actor 원문. 새 판정을 만들 필요가 없다.
- **웹 작업 화면 개요 "만든 이"**: `web/src/pages/Tasks.tsx:389` `<MetadataListItem label="만든 이">{task.created_by}</MetadataListItem>` — 원문 그대로. 같은 파일 27행이 이미 `import {decisionView, eventActorText} from '../actors';`로 처리자 모듈을 쓴다.
- **웹 처리자 이름 모듈**: `web/src/actors.ts`. `actorView(actor, relayedWords?)`(17-25행)가 `ext-agent:` · `operator:` → `에이전트`, `user:web|cli|discord:` → `사용자(웹|CLI|Discord)`, 그 밖 → `{resolver: 'other', label: actor}`(원문), actor가 없으면 `null`. `eventActorText(e)`(39행~)의 끝이 `actorView(e.actor)?.label ?? String(e.actor ?? '')`이다. 머리 주석(1 ~ 4행): 이 모듈은 `decisions.ts`를 웹 번들에 넣지 않으려고 규칙을 따로 적은 것이다. 시험은 `test/actor-label.test.ts`(화면 없이 순수 모듈만, `resolverView` · `eventActorText` · `decisionView`).
- **`created_by`에 들어가는 값**(`createTask(db, input, actor)`의 actor, `src/core/tasks.ts:82` · 137행): 웹 `user:web`(`src/server/server.ts:196`), CLI `task add` `user:cli`(`src/cli/main.ts:631`의 `ACTOR`), Discord `user:discord:…`(`src/gateway/discord.ts:363`), 일정 `schedule:<이름>`(`src/core/schedules.ts:109`), 확인함에서 올린 작업은 그 요청을 처리한 actor(`src/core/effects.ts:26` · 78 · 136 — `ext-agent:cli`일 수 있다), `iris demo`는 `demo`(`src/cli/main.ts:1188`).
- **CLI `task show`에는 "만든 이"가 없다**: `src/cli/main.ts:661-664`가 `showTask(d)`(496행~)를 부르고, `showTask`는 상태 · 프로젝트 · 작업자 · 종류 · 시도 · 리뷰 회차 · 브랜치 등을 찍지만 `created_by`는 찍지 않는다(`git grep -n created_by planner-next -- src/cli`의 결과는 `src/cli/todo.ts`뿐). `--json`에는 원문 `created_by`가 그대로 있다(자료이므로 그대로 둔다). 그래서 CLI `task show`는 이 작업에서 고칠 것이 없다.
- **시험이 처리자를 다루는 방식**: `test/resolver.test.ts`의 `cli()` 도우미(15 ~ 21행)는 `{ ...process.env, NO_COLOR: '1', IRIS_TEST: '1', IRIS_ACTOR: undefined, IRIS_TEST_AGENT_ENV: undefined }`에서 `AGENT_ENV_MARKERS` 이름을 모두 지우고 부른다. 확인 요청은 `item()`(23 ~ 25행, `addInbox`), 처리는 코어 `resolveInbox(w.db, id, 'ok', undefined, '<actor>', { relayed_words })`(`src/core/tasks.ts:562`, 시험 157행~의 꼴). 처리 actor를 코어에 직접 넘기므로 작업자가 도는 셸의 `CLAUDECODE`와 상관이 없다.
- "방금 처리한 것"을 CLI로 보는 기존 시험: `test/inbox-origin.test.ts:264-292`(286행 `assert.match(list2.out, /방금 처리한 것/)`).

## 고칠 것
1. **CLI "방금 처리한 것" 표에 처리자 칸** — `src/cli/main.ts:739-741`의 칸 목록에 `처리`를 `고른 것` 바로 뒤에 넣고, 값은 대기 목록 표(734행)와 같게 `i.resolver_label ? clip(i.resolver_label, 30) : '-'`. 새 판정 · 새 글을 만들지 않는다(`inflateInbox`가 붙인 `resolver_label`을 그대로).
2. **웹 작업 화면 개요 "만든 이"** — `web/src/actors.ts`에 작은 함수 하나를 더한다: `actorText(actor: unknown): string` = `actorView(actor)?.label ?? (actor ? String(actor) : '-')` (이름은 작업자가 정해도 된다 — 모듈 안 다른 이름과 겹치지 않게). `web/src/pages/Tasks.tsx:389`에서 `{task.created_by}` 대신 이 함수를 쓴다. 결과: `user:cli` → `사용자(CLI)`, `user:web` → `사용자(웹)`, `ext-agent:cli` → `에이전트`, `schedule:주간` · `demo` 등 → 원문 그대로.
   - `eventActorText`를 이 함수로 바꿔 쓰는 정리는 하지 않는다(범위 밖).
3. **CLI `task show`** — 위 "확인한 사실"대로 "만든 이"를 찍지 않으므로 고치지 않는다. 작업자가 다시 보고 찍히는 자리를 찾았으면 고치지 말고 보고에 적는다.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- 칸 이름을 `처리`로, 글자 수를 `clip(…, 30)`으로 — 같은 명령의 대기 목록 표(733 · 734행)와 맞춘다. 옮긴 말 원문은 30자에서 잘린다(전문은 `inbox show`).
- 칸 자리는 `고른 것` 바로 뒤 — "무엇을 · 누가" 순으로 읽히게.
- "만든 이"는 `actorView`의 규칙을 그대로 따른다. 그래서 `schedule:<이름>` · `demo` · `test` 같은 값은 원문 그대로 남는다(기록 탭의 "누가"와 같은 규칙). 일정이 만든 작업을 "일정(<이름>)"처럼 바꾸는 것은 하지 않는다 — 사용자가 고른 설명은 `user:cli` 원문이 찍히는 것만 들었다.
- 웹 모듈에 함수를 하나 더해 거기서 시험한다 — 화면 없이 먼저 실패하는 시험을 쓰기 위해서다.
- README는 고치지 않는다. `README.md:269`의 "`inbox --all` 표에는 `처리` 칸이 있다"는 이 작업 뒤에도 틀리지 않는다(같이 고치는 다른 작업 s2가 README를 고치므로 겹치지 않게 뺀다).

## 하지 않을 것
- 처리자를 정하는 규칙(`noteActor` · `inAgentShell` · `inboxResolver` · `actorView`의 판정)을 바꾸지 않는다. 새 actor 값 · 새 DB 열 · 새 API 필드를 만들지 않는다.
- `--json` 출력의 원문 값(`created_by` · `resolved_by`)을 바꾸지 않는다.
- 다른 화면 · 명령의 actor 표시(예: `iris events`의 actor 칸, 할 일의 "적은 이")를 고치지 않는다 — 보았으면 보고에만.
- `README.md`, `src/cli/chat.ts`, `src/server/server.ts`를 고치지 않는다(같은 때 도는 s2 작업이 고친다).
- `docs/working-rules.md` · `docs/tasks/_common.md`(보호 경로)를 고치지 않는다. 이미 있는 `docs/tasks/*.md`도 고치지 않는다.
- 지나간 기록(이미 남은 이벤트 · `created_by` · `resolved_by`)을 고쳐 쓰지 않는다.
- 토큰 · 메일 주소 · 환경 변수 값을 화면 · 로그에 싣지 않는다.
- 새 npm 패키지를 더하지 않는다. 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다. 범위 밖 다듬기를 하지 않는다.

## 테스트 (먼저 실패를 본다)
- **CLI** — `test/resolver.test.ts`에 시험 하나를 더한다(그 파일의 `cli()` · `item()`을 그대로 쓴다). 요청 셋을 만들어 코어로 처리한다: `resolveInbox(w.db, a, 'ok', undefined, 'user:web')`, `resolveInbox(w.db, b, 'ok', undefined, 'ext-agent:cli')`, `resolveInbox(w.db, c, 'ok', undefined, 'ext-agent:cli', { relayed_words: '그렇게 해' })`. 그다음 `cli(w, ['inbox'])`의 출력에서
  - "방금 처리한 것" 뒤에 `처리` 칸 머리가 있고,
  - `a`가 있는 줄에 `사용자(웹)`, `b`가 있는 줄에 `에이전트`, `c`가 있는 줄에 `에이전트(사용자 말 옮김` 이 보인다(줄은 요청 ID로 찾는다 — 대기 목록은 비어 있으므로 ID가 나오는 줄은 "방금 처리한 것" 표의 줄이다).
  - 고치기 전에는 칸이 없어 떨어진다.
  - 같은 시험을 `cli(w, ['inbox'], { IRIS_TEST_AGENT_ENV: '1', CLAUDECODE: '1' })`로도 한 번 불러 같은 글이 나오는지 본다(목록은 읽기만 하므로 부르는 셸과 상관없어야 한다).
- **웹 모듈** — `test/actor-label.test.ts`에 시험 하나: 새 함수가 `'user:cli'` → `'사용자(CLI)'`, `'user:web'` → `'사용자(웹)'`, `'ext-agent:cli'` → `'에이전트'`, `'schedule:주간'` → `'schedule:주간'`, `'demo'` → `'demo'`, `null` · `undefined` · `''` → `'-'`. 고치기 전에는 함수가 없어 떨어진다.
- 기존 `test/resolver.test.ts` · `test/actor-label.test.ts` · `test/inbox-origin.test.ts`(286행 "방금 처리한 것")는 그대로 통과해야 한다.
- 실제 모델을 부르지 않는다(코어 함수 · CLI 목록 · 순수 함수뿐).
- 돌리기: 고친 곳의 시험 파일만 직접 — `IRIS_TEST=1 node --disable-warning=ExperimentalWarning --test test/resolver.test.ts test/actor-label.test.ts test/inbox-origin.test.ts`, `npm run typecheck`, `npm run build:web`. 끝내기 전에 전체 `npm test`를 두 번 — 그냥 한 번, `CLAUDECODE=1 npm test` 한 번. 둘 다 통과해야 한다.

## 끝난 상태 (작업자가 스스로 확인)
- 위 새 시험 둘이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `npm run build:web`, `npm test`, `CLAUDECODE=1 npm test`가 통과한다.
- `git grep -n "label=\"만든 이\"" -- web/src/pages/Tasks.tsx`로 본 줄이 `task.created_by`를 그대로 찍지 않는다.
- 바뀐 파일은 `src/cli/main.ts`, `web/src/actors.ts`, `web/src/pages/Tasks.tsx`, `test/resolver.test.ts`, `test/actor-label.test.ts`, 이 지시서 사본뿐이다. `README.md` · `src/cli/chat.ts` · `src/server/` · `docs/working-rules.md` · `docs/tasks/_common.md`는 바뀌지 않았다.

## 보고에 적을 것
- 먼저 떨어진 시험 이름과 떨어진 까닭, 돌린 명령과 결과 수(`npm test` · `CLAUDECODE=1 npm test` 각각).
- "방금 처리한 것" 표의 칸 머리 줄(고친 뒤 실제 출력 한 줄 — 토큰 · 메일 주소가 없는지 보고).
- 새 웹 함수 이름과 자리.
- CLI `task show`에 "만든 이"가 정말 없는지 다시 본 결과. 그 밖에 actor 원문이 화면에 그대로 찍히는 자리를 보았으면 그 목록(고치지 않고).
