# 작업 t_e0016552: [결함] 나뉜 작업을 `--after`로 가리킨 뒤 작업이 조각 반영 전에 시작되는 결함 고치기 (코어 · 웹 안내)

## 무슨 일 (2026-12-05)
Iris 큐에서 프로젝트 나누기(`--split auto`)가 켜져 있으면, 작업자가 큰 일을 만났을 때 코드는 고치지 않고 `docs/tasks/split/<작업 id>-NN-*.md` 지시서만 써서 반영하고, 엔진이 그 지시서들을 조각 작업(`chain_parent = <원래 작업 id>`)으로 차례로 올린다. 그런데 **그 나뉜 작업을 `--after <작업 id>`(`+` 없이)로 가리킨 뒤 작업이, 나누기 지시서 커밋이 반영(`status = 'done'`)되는 것만으로 풀려 조각들이 반영되기 전에 시작된다.**

실제로 겪은 일(2026-12-05, 운영 큐 `planner-cx`): `t_t0r5bhs4`(큐 "예정" 상태 코어)가 나누기로 `t_3mmbc9a1`(1/2) · `t_b6e0c9ft`(2/2)가 됐고, 나누기 커밋 `98b7e18`이 반영되자(00:42) `--after t_t0r5bhs4`로 세워 둔 `t_4x5mx5tj`(웹 화면)가 코어 코드가 없는 채 시작됐다. 에이전트가 1분 안에 취소하고 `--after t_b6e0c9ft`로 다시 올렸다.

바라는 동작: 나누기(`--split auto`)로 나뉜 작업을 `--after <작업 id>`로 가리키면 `+`를 붙이지 않았어도 **그 묶음의 조각이 모두 반영될 때까지** 기다린다. 목록 · 상세의 순서 글도 조각 진행에 맞게 보이고, 조각이 취소되거나 확인 대기(`needs_user`)로 멈추면 지금 앞 작업이 취소 · 확인 대기일 때와 같은 규칙으로 동작한다.

## 사용자가 정한 것
- 사용자(2026-12-05): 에이전트의 물음 "이어서 큐에 올릴 후속 작업을 골라 주세요. 모두 오늘 밤 확인에서 나온 것입니다."에 "나뉜 작업 뒤 순서 결함"을 고름. 그 선택지의 설명: "큰 작업이 자동으로 나뉘면, 그 뒤에 세워 둔 작업이 나뉜 조각이 끝나기 전에 시작되는 Iris 결함을 고칩니다. 오늘 한 번 실제로 겪어 손으로 바로잡았습니다."

## 확인한 사실 (`planner-next` `e3bd6fc`)
- **앞 작업 판정과 결함 자리**: `src/core/order.ts:176-201` `depView(db, d)`
  - 177행: `SELECT id, title, status, chain_state, then_briefs FROM tasks WHERE id = ?`로 앞 작업을 읽는다(`then_briefs`는 DB 원문 JSON 글이라 `parseJson`이 필요하다 — `chainInfo` 391행과 같은 방식).
  - 190행: 앞 작업의 `status !== 'done'`이면 `waiting`.
  - **191행(결함 자리)**: `if (!chain || !a.then_briefs) return { ...base, state: 'done', note: \`앞 작업 ${r} 반영됨\` };`. `--after <id>`로 세운 줄은 `task_deps.chain = 0`이므로(`parseAfter` 52 ~ 69행, `insertDeps` 128행), 앞 작업이 나누기 지시서 커밋으로 `done`이 되자마자 `state: 'done'`이 되어 뒤 작업이 풀린다.
  - 193 ~ 200행: `chain === true`일 때는 이미 `chain_state`와 `chainProgress(db, a.id)`(168 ~ 174행: `chain_parent = parentId`인 행의 `total · done · cancelled · needs_user` 집계)로 `pending`(기다림) · `empty`(결정 대기) · `p.cancelled`(취소됨) · `p.done === p.total`(반영됨) · `p.needs_user`(결정 대기) · 그 외(기다림)를 가른다.
- **첫째 조각의 자기 순환 함정**: `src/core/order.ts:342-352` `spawnChain`
  - `let prev = parent.id`로 시작해 첫째 조각(`chain_seq = 1`)을 `after: parent.id, chain_parent: parent.id`로 만든다(`task_deps`에 `(task_id = c1.id, after_id = parent.id, chain = 0)`이 들어간다 — 운영 중인 기존 DB의 조각 행도 같다).
  - 따라서 `depView`가 `auto` 묶음을 따를 때 **자기 자신이 그 앞 작업의 조각(`self.chain_parent === a.id`)인 경우**까지 묶음 전체를 기다리게 하면 첫째 조각이 자기 자신을 기다려 영원히 막힌다.
- **돌고 도는 순서 검사**: `src/core/order.ts:93-119` `waitsOn(db, taskId)` · `makesCycle(db, taskId, refs)`
  - 지금은 `d.chain` · `r.chain`이 참일 때만 `chain_parent` 자식들을 펼친다(97 · 107행). 나뉜 작업의 뒤 작업 `B`(`--after P`, `chain = 0`)가 실제로는 `P`의 조각들을 기다리므로, 조각에 `setTaskAfter(db, c2.id, B.id)`를 걸어도 지금은 순환으로 잡지 못한다.
  - `createTask`(`src/core/tasks.ts:157-165`)는 `tasks` 행을 먼저 넣고(`chain_parent` 포함) `insertDeps`를 부르므로 `makesCycle` 안에서 `taskId`의 `chain_parent`를 읽을 수 있다.
- **나누기(`split = auto`)의 저장 모양과 상태 전이**:
  - `src/core/tasks.ts:127, 154, 163`(`createTask`) · `:298-302`(`readyTask`): `project.split === 'auto'`인 새 `change` 작업(예정 작업은 `readyTask` 때)에 `then_briefs = { glob, project_id, model, max, auto: true }`, `chain_state = 'pending'`을 건다.
  - **조각이 또 나누는 경우**: `createTask` 122 · 127행과 `readyTask` 294 · 298행이 `chain_parent`가 있으면 `then_briefs`와 `autoSplit`을 모두 막는다(한 단계까지만 — `test/order.test.ts:215`, `test/split.test.ts:42, 77`).
  - `chain_state` 값 전부(`src/core/order.ts:306, 311, 330, 353, 375`, `src/engine/engine.ts:248`): `pending`(미확인) → `direct`(지시서 없이 바로 함 또는 `mixed`) | `spawned`(조각 올림) | `empty`(파일 없음 · 오류 — 확인함 `chain_empty`) → `skipped`(확인함에서 넘어가기).
  - 작업 상태 집합(`src/core/tasks.ts:15`): `planned · queued · running · waiting · needs_user · done · cancelled`. 별도 `failed` 상태는 없고, 검증 · 리뷰 실패로 재시도 중이면 `queued`/`running`/`waiting`, 상한 도달 · 오류 · 승인으로 멈추면 `needs_user`가 된다.
- **엔진 틱과 뒤 작업 시작**: `src/engine/engine.ts`
  - `tick()`(185 ~ 239행, 안에 `await` 없음): 212행 `this.spawnChains()`가 `status = 'done' AND chain_state = 'pending'`을 먼저 처리해 조각을 올리고 `chain_state`를 바꾼 뒤, 218 ~ 233행이 `status = 'queued'`를 `priority DESC, created_at ASC` 순으로 돌며 `this.readyToStart(row.id)`(221행)를 부른다. 뒤 작업이 조각보다 먼저 만들어졌으므로(`created_at`이 앞선다) `max_parallel = 1`이어도 뒤 작업이 조각보다 먼저 검사된다.
  - `busy()`(141 ~ 148행): `status = 'running' OR (status = 'done' AND chain_state = 'pending')`, 그리고 `queued`마다 `orderState`의 `!st.blocked || st.cancelled.length`를 본다.
  - `readyToStart(id)`(263 ~ 295행): `orderState(this.db, id)`를 보고 `st.cancelled.length > 0`이면 `askUser`로 `after_cancelled` 확인 요청(본문에 `- ${d.note}: ${d.title} (${d.id})` 포함, 270행)을 올려 `needs_user`로 보내고, `st.blocked`면 `false`. 확인함에서 "그래도 시작"을 고르면 `resolveInbox`(`src/core/tasks.ts:864-867`)가 `waiveCancelledDeps`(`src/core/order.ts:237-241`)로 취소된 앞 작업 줄의 `waived_at`을 찍는다.
- **목록 · 상세의 순서 글 표시 자리**:
  - `withOrder`(`src/core/order.ts:401-414`) · `orderDetail`(`:417-427`): `orderState`의 `st.text`(223행: `lead.note` + 취소 시 ` — 확인함에서 정해 주세요` + 여러 개면 ` (외 N개)`)를 `queued` 작업의 `order_text`로 실어 준다.
  - CLI `src/cli/main.ts`: `orderCell`(593 ~ 600행, `task list` 674행에서 40자 잘라 표시)은 `t.order_text`를 그대로 쓰고, `printOrder`(603 ~ 607행, `task show`)는 605행에서 `x.chain_total != null`이면 ` · 묶음 ${x.chain_done}/${x.chain_total}`을, 606행에서 `순서: ${d.order_text}`를 찍는다.
  - 웹 `web/src/pages/Tasks.tsx`: `OrderCell`(311 ~ 333행)은 326 ~ 330행에서 `t.order_text`를, `OrderBlock`(336 ~ 352행)은 345행 `<Banner status="info" title={task.order_text} />`와 350행 `· ${DEP_STATE[d.state]} · 묶음 ${d.chain_done}/${d.chain_total}`을 그대로 보인다. 안내 문구는 `NewTaskDialog`(153행)와 `OrderBlock`(343행)에 있다.
- **DB 스키마**: `src/core/db.ts:951-967`에 `task_deps`와 `tasks.then_briefs · chain_state · chain_parent · chain_seq`가 이미 있다. 스키마 변경이 필요 없다.
- **README**: `README.md:214`(`--after` · `<id>+` 설명) · `:217`(`--split auto` 설명).
- **기존 시험**: `test/order.test.ts` · `test/split.test.ts` · `test/planned-task.test.ts`.

## 고칠 것
1. **자동 나누기 묶음 따라가기 판정 (공통 도우미)** — `src/core/order.ts`에 작은 판정 도우미(`isAutoSplit`, `followsChain`)를 둔다.
   - `isAutoSplit(thenBriefs)`: `then_briefs`가 문자열이면 `parseJson<ThenBriefs | null>(thenBriefs, null)`로 읽어 `Boolean(spec?.auto)`를 돌려준다.
   - `followsChain(depChain, selfChainParent, targetId, targetThenBriefs)`:
     - `targetThenBriefs`가 없으면 `false`.
     - `depChain`이 참(`<id>+`)이면 `true`(기존 규칙 그대로).
     - `depChain`이 거짓이면 `isAutoSplit(targetThenBriefs) && selfChainParent !== targetId`(나누기가 자동으로 건 작업이고, 기다리는 쪽이 그 작업의 조각 자신이 아닐 때만 `true`).
2. **`depView` · `depsOf` 고치기** — `src/core/order.ts:176-205`
   - `depsOf(db, taskId)`가 `SELECT chain_parent FROM tasks WHERE id = ?`로 `taskId`의 `chain_parent`를 읽어 `depView(db, d, selfChainParent)`에 넘긴다.
   - `depView`에서 앞 작업 `a`의 `status === 'done'`을 지난 뒤(191행):
     - `const spec = a.then_briefs ? parseJson<ThenBriefs | null>(a.then_briefs, null) : null;`
     - `const autoSplit = Boolean(spec?.auto);`
     - `const follow = followsChain(chain, selfChainParent, a.id, spec);`
     - `!follow`이거나 `a.chain_state === 'direct'`이거나 `(autoSplit && a.chain_state === 'skipped')`이면 `{ ...base, state: 'done', note: \`앞 작업 ${r} 반영됨\` }`으로 돌려준다("바로 함" · `mixed`에서 엉뚱한 `묶음 0/0` 표시가 나지 않게).
     - `a.chain_state === 'pending'`: `state: 'waiting'`, `chain_done: null`, `chain_total: null`, `note`는 `autoSplit`이면 `` `앞 작업 ${r}: 나뉜 조각을 확인하는 중` ``, 아니면 기존 그대로 `` `앞 작업 ${r}: 지시문을 이어 올리는 중` ``.
     - `a.chain_state === 'empty'`: 기존 그대로 `state: 'needs_user'`, `chain_done: null`, `chain_total: null`, `` `앞 작업 ${r}: 이어 올릴 지시문이 없어 결정 대기 중` ``.
     - `p = chainProgress(db, a.id)`, `prog = { chain_done: p.done, chain_total: p.total }`:
       - `autoSplit`일 때 `note`:
         - `p.cancelled`: `` `앞 작업 ${r}의 조각 중 ${p.cancelled}개가 취소됨` `` (`state: 'cancelled'`)
         - `p.done === p.total`: `` `앞 작업 ${r}의 조각 ${p.total}개 반영됨` `` (`state: 'done'`)
         - `p.needs_user`: `` `앞 작업 ${r}의 조각(${p.done}/${p.total})이 결정 대기 중` `` (`state: 'needs_user'`)
         - 그 외: `` `앞 작업 ${r}의 조각(${p.done}/${p.total}) 반영을 기다림` `` (`state: 'waiting'`)
       - `!autoSplit`(사람이 건 `--then-briefs` + `<id>+`)일 때는 기존 `note` 네 줄을 글자 하나 바꾸지 않고 그대로 둔다.
   - 이 변경만으로 엔진(`tick` · `busy` · `readyToStart` · `after_cancelled` · `waiveCancelledDeps`), API(`GET /api/tasks` · `GET /api/tasks/:id`), CLI(`iris task list` · `iris task show`), 웹(`OrderCell` · `OrderBlock`)이 모두 같은 규칙과 순서 글을 따르게 된다.
3. **돌고 도는 순서 검사 맞추기** — `src/core/order.ts:93-119` `waitsOn` · `makesCycle`
   - `waitsOn(db, taskId)`와 `makesCycle(db, taskId, refs)` 모두 `taskId`의 `chain_parent`와 앞 작업의 `then_briefs`를 읽어 `followsChain`이 참일 때 `chain_parent = <앞 작업 id>` 조각들을 펼친다.
   - 효과: `B`가 `--after P`(나뉜 작업)로 기다릴 때 조각 `C2`에 `setTaskAfter(C2, B)`를 걸면 순환으로 거절되고, `spawnChain`이 첫째 조각 `C1`(`chain_parent = P`, `after = P`)을 만들 때는 `followsChain`이 거짓이라 정상 생성된다. 조각에 `setTaskAfter(C1, `${P}+`)`를 주면 `depChain === true`라 순환으로 거절된다.
4. **안내 문구 두 줄과 README 한 문장**
   - `web/src/pages/Tasks.tsx:153`(새 작업 앞 작업 `description`) · `:343`(`OrderBlock` `hint`): 기존 Astryx 부품 · 속성만 유지한 채, 나뉜 작업은 `+` 없이도 모든 조각이 반영될 때까지 기다린다는 짧은 문장을 덧붙인다(레이아웃 · DOM 구조 변경 없음, 390폭에서 넘치지 않게 짧게).
   - `README.md:214`: `<id>+` 설명 바로 뒤에 `(단, 큰 요청 나누기(\`--split auto\`)로 나뉜 작업은 \`+\` 없이 \`<id>\`만 적어 두어도 모든 조각이 반영될 때까지 기다린다.)` 한 문장만 더한다.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- **손으로 건 `--then-briefs`는 기존 규칙(`<id>` vs `<id>+`)을 그대로 둔다**: 사람이 직접 `--then-briefs`를 건 작업은 계획 커밋 자체만 필요해 뒤 작업을 병렬로 붙이거나 구현과 지시서를 함께 반영하는 경우(`test/split.test.ts:401`)가 있어, `<id>`(그 작업만)와 `<id>+`(이어 올린 묶음까지)의 구분이 README · CLI · 웹에 이미 문서화돼 있다. 반면 `--split auto`는 프로젝트 설정에 따라 작업자가 실행 중에 나누는 것이라 뒤 작업을 올리는 쪽이 나뉠지 알 수 없고, 나누기 커밋에는 구현 코드가 전혀 없으므로 `+` 없이도 조각 전체를 기다리는 것이 맞다.
- **동적 판정(`depView` · `waitsOn` · `makesCycle`)으로 고치고 `task_deps` 스키마 · 저장값은 건드리지 않는다**: 작업 생성 시점에 `task_deps.chain = 1`을 찍어 버리면 ① 예정(`planned`) 작업이 나중에 `readyTask`로 `autoSplit`을 받을 때 빠지고, ② 이미 운영 DB에 `chain = 0`으로 들어 있는 기존 작업에 적용되지 않으며, ③ 사용자가 쓰지 않은 `+`가 화면에 나타난다. 동적 판정은 DB 마이그레이션 없이 운영 DB가 그대로 열리고 예정 작업과 기존 작업 모두에 바로 적용된다.
- **조각이 자기 부모를 가리키는 줄(`selfChainParent === a.id && !chain`)만 묶음 따라가기에서 뺀다**: `spawnChain`이 첫째 조각에 `after: parent.id`를 넣고 기존 DB에도 그 행이 있으므로, 이 조건이 없으면 첫째 조각이 자기 자신을 기다려 교착된다.
- **순서 글 모양**: `autoSplit`일 때만 `조각` 낱말을 써서 `앞 작업 <id>: 나뉜 조각을 확인하는 중` · `앞 작업 <id>의 조각(0/2) 반영을 기다림` · `앞 작업 <id>의 조각(0/2)이 결정 대기 중` · `앞 작업 <id>의 조각 중 1개가 취소됨` · `앞 작업 <id>의 조각 2개 반영됨`으로 통일한다(CLI 40자 칸 안에 잘리지 않고, 0개 반영 상태에서도 `0/2`가 "반영 수/전체 수"로 자연스럽게 읽힌다). `chain_state === 'direct'`(바로 함 · `mixed`)와 `autoSplit && skipped`는 `앞 작업 <id> 반영됨`으로 두고 `chain_done`/`chain_total`을 붙이지 않아 `묶음 0/0`이 보이지 않게 한다.
- **웹 `OrderCell` · `OrderBlock`과 CLI `orderCell` · `printOrder`의 표시 코드는 건드리지 않는다**: 이미 `order_text`와 `chain_done`/`chain_total`을 그대로 그리므로 코어 수정만으로 목록 · 상세가 함께 맞는다. 웹은 `+` 안내 문구 두 곳(`Tasks.tsx:153, 343`)만 맞춘다.

## 하지 않을 것
- 손으로 건 `--then-briefs`의 `--after <id>` / `--after <id>+` 동작 · 순서 글을 바꾸지 않는다.
- 작업 상태 집합(`STATUSES`), 상태 전이(`transition`), `Engine`의 틱 · 반영 · 나누기 판정(`splitOutcome`), `spawnChain`의 조각 생성 방식, `orderState`의 "한 번 시작한 작업은 다시 막지 않음" 규칙을 바꾸지 않는다.
- DB 스키마를 바꾸거나 마이그레이션을 추가하지 않는다(운영 중인 DB가 고침 없이 그대로 열려야 한다).
- `web/src/pages/Tasks.tsx`에서 153 · 343행의 안내 문구 외에 다른 줄 · 레이아웃 · 부품을 바꾸지 않는다. 날 `<div>` · 손으로 적은 색 · px 값을 쓰지 않고 390폭에서 넘치지 않게 한다.
- `src/cli/main.ts` · `src/engine/engine.ts` · `src/core/tasks.ts` · `src/server/server.ts`를 범위 밖으로 다듬지 않는다.
- 새 npm 패키지를 더하지 않는다. `docs/working-rules.md` · `docs/tasks/_common.md`(보호 경로)를 고치지 않는다. 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다.
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 쓰지 않는다. 토큰 · 메일 주소 · 인증 파일 내용을 읽거나 화면 · 로그에 싣지 않는다.

## 테스트 (먼저 실패를 본다)
`test/split.test.ts`에 더한다(모두 임시 `IRIS_HOME`을 쓰는 `world()`만 사용 — `~/.iris`를 건드리지 않는다). **먼저 아래 첫 시험을 넣어 고치기 전에 떨어지는 것을 확인한다.**

1. **사건 재현 — `--after <id>`(`+` 없이) + `split: 'auto'` 나누기 → 조각 1/2 · 2/2 모두 반영된 뒤에야 뒤 작업 시작**:
   - `split: 'auto'` 프로젝트에 큰 작업 `P`(지시서 2개 작성)와 뒤 작업 `B`(`after: P.id`, `no_split: true`)를 올린다(`merge_policy: 'approval'`로 단계마다 멈춰 확인).
   - `P`의 지시서 커밋을 승인 · 반영하고 `drain()`:
     - `P.status === 'done'`, `P.chain_state === 'spawned'`, 조각 `C1` · `C2` 생성.
     - `C1`은 첫 실행을 돌아 승인 대기(`needs_user`)까지 가고(첫째 조각 교착 없음), **`B`는 아직 실행 기록 0건(`queued`)** — 고치기 전에는 여기서 `B`가 시작돼 먼저 떨어진다.
     - `orderState(w.db, B.id)`: `blocked === true`, `text === \`앞 작업 ${P.id}의 조각(0/2)이 결정 대기 중\``.
     - CLI `iris task list` 출력에 `앞 작업 ${P.id}의 조각(0/2)이 결정 대기 중`, `iris task show ${B.id}` 출력에 `순서: 앞 작업 ${P.id}의 조각(0/2)이 결정 대기 중`과 `묶음 0/2`가 글자 그대로 들어 있는지 단언.
     - API `GET /api/tasks` · `GET /api/tasks/${B.id}`의 `order_text`도 같은 글로 단언.
   - `C1` 승인 · 반영 뒤 `C2`가 실행 전(또는 작업 중 `queued`/`running`)인 상태를 만들어 확인:
     - `orderState(w.db, B.id).text === \`앞 작업 ${P.id}의 조각(1/2) 반영을 기다림\``(예: `C2`를 잠시 `queued` 상태로 두거나 `C1` 반영 직후 `C2`가 `needs_user`가 되기 전 `orderState` 확인 — `C1`이 `done`이고 `C2`가 `queued`일 때 정확히 `앞 작업 ${P.id}의 조각(1/2) 반영을 기다림`을 단언).
   - `C2` 승인 · 반영 뒤 `drain()`:
     - 그제서야 `B`가 시작(`workRuns(w, B.id)[0].started_at >= getTask(w.db, C2.id).finished_at`)하고, `B`의 `after[0].note === \`앞 작업 ${P.id}의 조각 2개 반영됨\``.
2. **나누기 직후 `chain_state === 'pending'` 창**:
   - `P`가 `status = 'done', chain_state = 'pending'`인 상태에서 `spawnChain`이 돌기 전에 `orderState(w.db, B.id)`가 `blocked === true`, `text === \`앞 작업 ${P.id}: 나뉜 조각을 확인하는 중\``인지 단언.
3. **조각이 취소됐을 때**:
   - `P`가 `C1`, `C2`로 나뉜 뒤 `C1`을 `cancelTask`로 취소하고 `drain()`:
     - `B`와 `C3`(둘 다 `--after P`)가 실행되지 않고 `needs_user`로 멈추며 `kind === 'after_cancelled'` 확인 요청이 생긴다.
     - 확인 요청 본문에 `앞 작업 ${P.id}의 조각 중 1개가 취소됨`이 글자 그대로 들어 있다.
     - `B`는 `start`("그래도 시작") → 실행됨(`workRuns === 1`), `C3`는 `cancel`("이 작업도 취소") → `cancelled`(실행 0건).
4. **바로 함(`direct`) · 섞임(`mixed`) · 예정(`planned`) 작업**:
   - `split: 'auto'`에서 `P`가 바로 구현(`chain_state = 'direct'`)하면 `--after P`인 `B`가 바로 시작하고, `after[0].note === \`앞 작업 ${P.id} 반영됨\``(`chain_total` 없음 — `묶음 0/0`이 안 붙음).
   - `P`를 `--planned`로 올리고 `B`를 `--after P`로 세운 뒤, `readyTask`로 `P`를 대기열에 넘겨 나누게 해도 `B`가 조각 모두 반영될 때까지 기다린다.
5. **순환 검사**:
   - `P`가 `C1`, `C2`로 나뉘고 `B`가 `--after P`일 때 `setTaskAfter(w.db, C2.id, B.id, 'test')`는 `/돌고 도는/` 오류로 거절된다.
   - `setTaskAfter(w.db, C1.id, \`${P.id}+\`, 'test')`도 `/돌고 도는/` 오류로 거절된다.
6. **손으로 건 `--then-briefs` 회귀 확인**:
   - `split: 'auto'` 프로젝트에서도 사람이 직접 `--then-briefs 'docs/plan/*.md'`를 건 작업 `M`을 `--after M`(`+` 없이)으로 가리킨 작업은 기존 규칙대로 `M` 반영 직후 시작하고, `--after M+`로 가리킨 작업은 묶음이 모두 반영된 뒤 시작한다.
7. **돌리기**:
   - 작업 중: `IRIS_TEST=1 node --disable-warning=ExperimentalWarning --test test/split.test.ts test/order.test.ts test/planned-task.test.ts`
   - 타입 · 웹 빌드: `npm run typecheck`, `npm run build:web`
   - 끝내기 전 전체 시험 두 번: `npm test`, `CLAUDECODE=1 npm test` 모두 통과.

## 끝난 상태 (작업자가 스스로 확인)
- 새 시험이 고치기 전에 떨어졌고 지금 통과한다.
- `npm run typecheck`, `npm run build:web`, `npm test`, `CLAUDECODE=1 npm test`가 모두 통과한다.
- 바뀐 파일은 `src/core/order.ts`, `web/src/pages/Tasks.tsx`(153 · 343행 안내 문구만), `README.md`(214행), `test/split.test.ts`, 이 지시서 사본(`docs/tasks/b1-split-after-order.md`) 5개뿐이다. `docs/working-rules.md` · `docs/tasks/_common.md`는 바뀌지 않았다.

## 보고에 적을 것
- 고치기 전에 먼저 떨어진 시험 이름과 실패 내용.
- 돌린 명령(`node --test ...`, `npm run typecheck`, `npm run build:web`, `npm test`, `CLAUDECODE=1 npm test`)과 통과/실패 수.
- `depView` · `waitsOn` · `makesCycle`에서 첫째 조각(`chain_parent === after_id`) 교착과 순환을 어떻게 가렸는지.
- 바뀐 파일 목록.
