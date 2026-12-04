# [화면] 예정 작업의 글 다듬기 (2/2, 웹) — 새 작업 대화상자 설명, 서랍의 "추가 지시" 칸, 서랍 · 확인함의 시도 · 재시도 표시

## 무슨 일 (2026-12-05)
큐 "예정" 상태(지시서 `docs/tasks/q2-planned-task-web.md`)를 통합 가지 `e3bd6fc`에서 실제로 돌려 보니 웹 화면에 어색한 곳이 나왔다.
- 새 작업 대화상자에서 "예정으로 먼저 올리기"를 켜도 머리 설명이 "큐에 넣으면 엔진이 작업 → 검증 → 리뷰 → 반영 순서로 진행합니다."로 남는다 — 바로 아래 스위치 설명("엔진은 실행하지 않고 …")과 어긋난다.
- 예정 작업 서랍에도 "추가 지시 — 남기면 다음 작업 실행 때 작업자에게 전달됩니다." 칸이 보인다(지시서가 없는 예정 단계에서는 뜻이 흐리다).
- 예정 작업 서랍 개요에 "시도 · 리뷰 회차 0 · 0", 확인함의 예정 작업 출처에 "지금까지: 재시도 0/3회 · 리뷰 0/3회차"처럼 큐 실행용 수가 보인다.

이 작업은 웹만 고친다. 앞 지시서 `docs/tasks/f2-planned-wording.md`(코어 · CLI)가 상태 사유의 처리자 원문(`예정 (ext-agent:cli)` 등)을 고치므로, 웹 서랍 머리 · 목록 둘째 줄의 사유 글은 이 작업에서 손대지 않는다. 두 지시서는 같은 파일을 고치지 않는다.

## 사용자가 정한 것
- 사용자(2026-12-05): 에이전트의 물음 "이어서 큐에 올릴 후속 작업을 골라 주세요. 모두 오늘 밤 확인에서 나온 것입니다."에 "예정 화면 글 다듬기"를 고름. 선택지의 설명: "예정 작업의 내부 표기(ext-agent:cli), 확인 요청에 섞인 실행용 글, 새 작업 대화상자 설명, 서랍의 "추가 지시" 칸, 도움말에 빠진 task after를 고칩니다."

## 확인한 사실 (planner-next e3bd6fc)
- **새 작업 대화상자** (`web/src/pages/Tasks.tsx`): 71행 `subtitle="큐에 넣으면 엔진이 작업 → 검증 → 리뷰 → 반영 순서로 진행합니다."` — `planned` 상태와 상관없이 고정. 74행 `submitLabel={planned ? '예정으로 올리기' : '큐에 넣기'}`는 이미 나뉜다. 111 ~ 116행 스위치 "예정으로 먼저 올리기", 설명 "지시서 없이 제목만 먼저 큐에 올려 둡니다. 엔진은 실행하지 않고, 지시서를 붙이면 대기열로 넘어갑니다."
- **서랍 개요** (`web/src/pages/Tasks.tsx` `OverviewTab`, 390행~)
  - 394행 `const open = task.status !== 'done' && task.status !== 'cancelled'` — 예정도 `open`.
  - 412행 `<MetadataListItem label="시도 · 리뷰 회차">{\`${task.attempt} · ${task.review_round}\`}</MetadataListItem>` — 예정이어도 보인다.
  - 544 ~ 566행 "추가 지시" `Block`: hint `open ? '남기면 다음 작업 실행 때 작업자에게 전달됩니다.' : '끝난 작업에는 지시를 더할 수 없습니다. 새 작업을 만드세요.'`, 남긴 지시 목록(`task.comments`, 글쓴이 · "전달됨/전달 대기"), `open`이면 입력칸과 "남기기" 단추(`POST /api/tasks/:id/comments`).
  - 코어 `addComment`(`src/core/tasks.ts:460-468`)는 예정 작업에도 지시를 받는다(끝난 작업만 거절). 엔진은 작업 실행을 시작할 때 `consumed_at IS NULL`인 지시를 실어 보내고 표시한다(`src/engine/engine.ts:672` · `:696`). 예정 작업은 엔진이 돌리지 않으므로, 예정 중에 남긴 지시는 대기열로 넘긴 뒤 첫 작업 실행 때 전달된다. CLI `iris task say`로도 예정 작업에 지시를 남길 수 있다(이번에 바꾸지 않는다).
- **확인함 출처** (`web/src/pages/Inbox.tsx` `InboxOrigin`, 285행~): 299 ~ 301행 상태 줄은 이미 예정을 가린다(`상태: 예정 — <사유>`). 302 ~ 304행 작업자 · 검토자 줄. 305 ~ 321행 `Collapsible` — 트리거 글 `지금까지: 재시도 ${t.attempt}…회 · 리뷰 ${t.review_round}…회차`(310행), 펼치면 회차별 막는 결함(`t.rounds`)과 작업 본문(`t.body`). 예정 작업은 회차가 없고 본문이 빈 글이다(`src/core/tasks.ts:130` 근처 "예정 작업의 본문은 늘 빈 글").
- **순수 모듈 · 시험**: 화면 글 중 시험하는 것은 `web/src/plannedTasks.ts`(`taskStatusView` · `splitQueueTasks` · `plannedSummaryLine` · `queueSummaryText` · `isAgentCreated`)에 두고 `test/planned-web.test.ts`가 Node에서 직접 import해 본다(7행). `.tsx`는 시험에서 import하지 않는다.
- 화면 사진(확인 보고): `scratchpad/webcheck5/q2-newtask-planned-1280.png` · `-390.png`(대화상자), `q2-drawer-P1/P3-1280.png` · `-390.png`(서랍 — "시도 · 리뷰 회차 0 · 0", "추가 지시" 칸), `q2-inbox-1280.png` · `-390.png`.

## 고칠 것
1. **순수 함수 셋** (`web/src/plannedTasks.ts`에 더한다)
   - `newTaskSubtitle(planned: boolean): string` — `false`면 지금 글 그대로 `'큐에 넣으면 엔진이 작업 → 검증 → 리뷰 → 반영 순서로 진행합니다.'`, `true`면 `'예정으로 올리면 엔진은 실행하지 않습니다. 지시서를 붙여 대기열로 넘기면 작업 → 검증 → 리뷰 → 반영 순서로 진행합니다.'`
   - `showsRunCounts(task): boolean` — 예정(`status === 'planned'`)이면 `false`, 그 밖은 `true`.
   - `commentBlockView(task): {show: boolean; canAdd: boolean; hint: string}` —
     - 예정이고 남긴 지시가 없으면 `{show: false, canAdd: false, hint: ''}`.
     - 예정이고 남긴 지시가 있으면 `{show: true, canAdd: false, hint: '예정 작업에는 추가 지시를 남기지 않습니다. 이미 남긴 지시는 지시서를 붙여 대기열로 넘긴 뒤 첫 작업 실행 때 전달됩니다.'}`.
     - 끝난 작업(`done` · `cancelled`)은 `{show: true, canAdd: false, hint: '끝난 작업에는 지시를 더할 수 없습니다. 새 작업을 만드세요.'}`(지금 글).
     - 그 밖은 `{show: true, canAdd: true, hint: '남기면 다음 작업 실행 때 작업자에게 전달됩니다.'}`(지금 글).
2. **새 작업 대화상자** (`web/src/pages/Tasks.tsx` 71행) — `subtitle={newTaskSubtitle(planned)}`.
3. **서랍 개요** (`web/src/pages/Tasks.tsx`)
   - 412행 "시도 · 리뷰 회차" 항목을 `showsRunCounts(task)`일 때만 그린다.
   - 544 ~ 566행 "추가 지시" `Block`을 `commentBlockView(task)`로: `show`가 거짓이면 그리지 않고, hint는 그 값, 입력칸 · "남기기"는 `canAdd`일 때만(지금의 `open` 대신). 남긴 지시 목록 · 오류 배너는 그대로.
4. **확인함 출처** (`web/src/pages/Inbox.tsx` 305 ~ 321행) — `Collapsible`(지금까지: 재시도 … · 회차 · 본문)을 `showsRunCounts(t)`일 때만 그린다. 상태 줄 · 작업자 · 검토자 줄은 그대로.
- 부품은 지금 쓰는 Astryx 부품(`Block` · `MetadataListItem` · `Collapsible` · `Text` · `FormDialog`)을 그대로 쓴다. 새 부품 · 날 `<div>` · 손으로 적은 색 · px를 쓰지 않는다.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- 웹을 코어 · CLI와 나눈 것 — 한 지시서로 묶으면 고칠 파일이 시험 포함 7개(코어 · CLI · 시험 3, 웹 · 시험 4)라 6개 상한을 넘는다. 이 작업은 `f2`와 같은 파일을 고치지 않으므로 따로 반영돼도 된다(차례는 `f2` 다음을 권하나 의존은 없다).
- "추가 지시" 칸을 예정에서 **숨긴다**(이미 남긴 지시가 있으면 목록만 보이고 입력은 없다) — 버린 대안: (가) 칸을 두고 설명만 바꾸기 — 예정에는 지시서가 없어 "작업자에게 전달"의 뜻이 여전히 흐리다, (나) 서버 · 코어에서 예정 작업의 지시를 막기 — CLI `task say`의 기존 동작이 바뀌고 범위가 커진다. 이미 남긴 지시를 감추지 않는 것은 그 지시가 대기열로 넘긴 뒤 실제로 실리기 때문이다(엔진 672행).
- 시도 · 재시도 수를 예정에서 감추는 규칙을 함수 하나(`showsRunCounts`)로 서랍과 확인함에 같이 쓴다. 확인함의 `Collapsible` 속(회차 · 본문)은 예정에서 늘 비어 있으므로 통째로 감춘다.
- 확인함 "작업 지금" 줄의 배지 "결정 필요" 옆 사유 "결정 필요: <물음>" 겹침은 이번에 고치지 않는다 — 확인 보고는 CLI(`inbox show`)의 겹침만 적었고(그것은 `f2`가 고친다), 웹은 배지와 글이 나뉘어 보인다.
- 대화상자 설명 글 · 지시 칸 설명 글은 에이전트가 지은 것이다(위 "고칠 것" 1의 글자 그대로 쓴다).

## 하지 않을 것
- 코어 · CLI · 서버(`src/`)를 고치지 않는다 — 상태 사유 글은 `f2`의 일이다. `addComment` · `task say`의 동작(예정 작업에 지시를 받는 것)을 바꾸지 않는다.
- 예정이 아닌 작업의 화면(서랍 개요 · 추가 지시 · 확인함 출처)이 보이는 글과 동작을 바꾸지 않는다.
- 이 일과 상관없는 기존 동작 · 상태 전이를 바꾸지 않는다. 범위 밖 다듬기(다른 화면 글, 배치 바꾸기)를 하지 않는다.
- 웹 화면은 Astryx 부품과 토큰만 쓴다(날 `<div>` · 손으로 적은 색 · px 금지). 390폭에서 넘치지 않게.
- 새 npm 패키지를 더하지 않는다. `docs/working-rules.md` · `docs/tasks/_common.md`(보호 경로)를 고치지 않는다. 이미 있는 `docs/tasks/` 지시서도 고치지 않는다.
- 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다.
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 만들지 않는다. 토큰 · 메일 주소 · 인증 파일 내용을 읽거나 화면 · 로그에 싣지 않는다.
- 시험은 임시 `IRIS_HOME`(시험 도우미 `world()`)에서만 — 사용자의 `~/.iris`에 시험 자료를 만들지 않는다.

## 테스트 (먼저 실패를 본다)
`test/planned-web.test.ts`에 더한다(같은 파일의 import 줄에 새 함수를 더한다). 고치기 전에는 함수가 없어 떨어지는 것을 본 뒤 만든다. 글은 글자 그대로 단언한다.
- `newTaskSubtitle(false)` · `newTaskSubtitle(true)`가 "고칠 것" 1의 두 글과 같다.
- `showsRunCounts({ status: 'planned' })`는 `false`, `queued` · `running` · `needs_user` · `done` · `cancelled`는 `true`.
- `commentBlockView`:
  - `{ status: 'planned', comments: [] }` → `{ show: false, canAdd: false, hint: '' }`
  - `{ status: 'planned', comments: [{ id: 'c1' }] }` → `{ show: true, canAdd: false, hint: '예정 작업에는 추가 지시를 남기지 않습니다. 이미 남긴 지시는 지시서를 붙여 대기열로 넘긴 뒤 첫 작업 실행 때 전달됩니다.' }`
  - `{ status: 'queued', comments: [] }` → `{ show: true, canAdd: true, hint: '남기면 다음 작업 실행 때 작업자에게 전달됩니다.' }`
  - `{ status: 'done', comments: [] }` · `cancelled` → `{ show: true, canAdd: false, hint: '끝난 작업에는 지시를 더할 수 없습니다. 새 작업을 만드세요.' }`
  - `comments`가 없는 행(옛 응답)도 받는다(빈 것으로 본다).
- 화면이 이 함수를 쓰는지(`Tasks.tsx` · `Inbox.tsx`)는 시험으로 보지 않으므로, `npm run build:web`이 통과하고 `git grep -n "newTaskSubtitle\|showsRunCounts\|commentBlockView" -- web/src/pages`로 위 "고칠 것" 2 ~ 4의 자리마다 쓰인 것을 확인한다.
- 돌리기: `node --test test/planned-web.test.ts`, `npm run typecheck`, `npm run build:web`. 끝내기 전에 전체 `npm test`를 두 번 — 그냥 한 번, `CLAUDECODE=1 npm test` 한 번. 둘 다 통과해야 한다.

## 끝난 상태 (작업자가 스스로 확인)
- 위 새 시험이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `npm run build:web`, `npm test`, `CLAUDECODE=1 npm test`가 통과한다.
- `git grep -nF '큐에 넣으면 엔진이 작업 → 검증 → 리뷰 → 반영 순서로 진행합니다.' -- web/src/pages/Tasks.tsx`가 아무것도 찾지 않는다(글은 `plannedTasks.ts`로 옮겨졌다).
- 바뀐 파일은 `web/src/plannedTasks.ts`, `web/src/pages/Tasks.tsx`, `web/src/pages/Inbox.tsx`, `test/planned-web.test.ts`, 이 지시서 사본뿐이다. `src/` · `README.md` · `docs/working-rules.md` · `docs/tasks/_common.md`는 바뀌지 않았다.

## 보고에 적을 것
- 먼저 떨어진 시험 이름, 돌린 명령과 결과 수(`npm test` · `CLAUDECODE=1 npm test` 각각), `build:web` 결과.
- 세 함수를 화면의 어느 줄에서 쓰는지(파일 · 줄).
- 예정 화면에 큐 실행용 글이 더 남아 있는 곳을 찾았으면 그 목록(고치지 않고 — 예: 서랍 개요의 "main 반영 · 아직 반영 안 됨").
