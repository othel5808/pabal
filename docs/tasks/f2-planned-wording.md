# [화면] 예정 작업의 글 다듬기 (1/2, 코어 · CLI) — 상태 사유의 처리자 원문, 확인 요청에 섞인 큐 실행용 글, 상태 원문 오류 글, `task show`의 "시도: 0", 도움말에 빠진 `task after`

## 무슨 일 (2026-12-05)
큐 "예정" 상태(지시서 `docs/tasks/split/t_t0r5bhs4-01-planned-core.md` · `docs/tasks/split/t_t0r5bhs4-02-planned-cli.md` · `docs/tasks/q2-planned-task-web.md`)를 통합 가지 `e3bd6fc`에서 실제로 돌려 보니 글이 어색한 곳이 나왔다.
- 예정 작업의 상태 사유가 `예정 (ext-agent:cli)` · `예정 (user:cli)` · `예정 (user:web)` · `예정에서 대기열로 (user:web)`처럼 처리자 원문을 담는다. 이 사유가 CLI `task show`의 "상태:" 줄, 웹 서랍 머리, 메모가 없는 예정 행의 웹 목록 둘째 줄에 그대로 보인다. 다른 화면은 같은 처리자를 "에이전트" · "사용자(CLI)" · "사용자(웹)"으로 보인다.
- 예정 작업의 확인 요청(`plan_decision`)을 `iris inbox show`로 보면 큐 실행용 글이 섞인다: "지금까지: 재시도 0/3회 · 리뷰 0/3회차", 처리 안내의 `[--profile <프로필>] [--model <모델>]`, "작업 지금: … — 결정 필요 · 결정 필요: …"(같은 말 두 번), "멈춘 단계: 예정 — …"(예정은 멈춘 것이 아니다).
- 예정이 아닌 작업에 `iris task edit`를 쓰면 오류 글에 상태 원문이 나온다("(지금: needs_user)").
- 예정 작업의 `iris task show`에 "시도: 0 · 리뷰 회차: 0"이 보인다(예정은 돈 적이 없다).
- `iris help`에 `iris task after`가 없다(명령은 `src/cli/main.ts`에 있고 README에만 적혀 있다).

이 작업은 코어 · CLI만 고친다. 웹 화면 쪽(새 작업 대화상자 설명, 서랍의 "추가 지시" 칸, 서랍 · 확인함의 시도 · 재시도 표시)은 다음 지시서 `docs/tasks/f2b-planned-wording-web.md`가 맡는다. 상태 사유의 글은 이 작업에서 코어가 바꾸므로 웹 서랍 머리 · 웹 목록 둘째 줄도 따라서 바뀐다(웹 파일은 고치지 않는다).

## 사용자가 정한 것
- 사용자(2026-12-05): 에이전트의 물음 "이어서 큐에 올릴 후속 작업을 골라 주세요. 모두 오늘 밤 확인에서 나온 것입니다."에 "예정 화면 글 다듬기"를 고름. 선택지의 설명: "예정 작업의 내부 표기(ext-agent:cli), 확인 요청에 섞인 실행용 글, 새 작업 대화상자 설명, 서랍의 "추가 지시" 칸, 도움말에 빠진 task after를 고칩니다."

## 확인한 사실 (planner-next e3bd6fc)
- **상태 사유를 만드는 곳** (`src/core/tasks.ts`)
  - 156행 `createTask`: `const reason = !input.planned ? \`생성됨 (${actor})\` : question ? planDecisionReason(question) : \`예정 (${actor})\`` — 예정이고 물음이 없으면 `예정 (<actor 원문>)`.
  - 176행 `planDecisionReason = (q) => \`결정 필요: ${…}\`` — 물음이 있을 때의 사유. 214 ~ 248행 `editPlannedTask`에서도 같은 함수로 사유를 바꾼다(239행 `set.status_reason = planDecisionReason(q)`).
  - 313행 `readyTask`: `reason: \`예정에서 대기열로 (${actor})${extra ? \` — ${extra}\` : ''}\`` (extra = `지시문 <경로>` · 이어 올림 글을 ` · `로 이은 것).
  - 774행 `resolveInbox`의 `plan_decision` 답: `결정 완료 (${by.label}): …` — 여기는 이미 `inboxResolver`의 이름표를 쓴다(`by`). 고칠 것 없음.
- **처리자 이름표 함수**: `src/core/decisions.ts:79-88` `inboxResolver(actor, relayedWords)` → `ext-agent:`(예전 `operator:`) = "에이전트", `user:web` = "사용자(웹)", `user:cli` = "사용자(CLI)", `user:discord:*` = "사용자(Discord)", 그 밖의 `user:*` = "사용자", 그 밖 = actor 원문. `tasks.ts` 10행에서 이미 import한다.
- **상태 원문이 나오는 오류 · 결과 글** (`src/core/tasks.ts`, 예정에 딸린 것)
  - 195행 `plannedDuplicate`: `같은 예정 작업이 이미 있습니다(${ex.id}, 지금: ${ex.status}) — …`
  - 215행 `editPlannedTask`: `예정 상태의 작업만 고칠 수 있습니다(지금: ${t.status}).`
  - 270행 `readyTask`: `예정 상태의 작업만 대기열로 넘길 수 있습니다(지금: ${t.status}).`
  - 772행 `resolveInbox`의 `plan_decision`: `작업이 예정 상태가 아니어서(지금: ${t.status}) 작업 상태는 바꾸지 않음`
  - (예정과 상관없는 787 · 788행 "확인 대기가 아니어서(지금: …)"는 이 작업 범위 밖.)
  - 코어에는 상태의 한국어 글 표가 없다. CLI에만 있다: `src/cli/main.ts:130` `STATUS_KO = { planned: '예정', queued: '대기열', running: '실행 중', waiting: '대기(계정)', needs_user: '확인 필요', done: '완료', cancelled: '취소' }`.
- **CLI 표시** (`src/cli/main.ts`)
  - 171행 `plannedText(t)` = 대기 중 확인 요청이 있으면 "결정 필요", 없으면 "예정". 172 ~ 175행 `statusText`.
  - 527행 `showTask`: 529행 `상태: ${statusText(d)}  (${d.status_reason})`, 530행(예정) "만든 이: …", 533행 `프로젝트: … 작업자: … 종류: … 시도: ${d.attempt} 리뷰 회차: ${d.review_round}` — 예정이어도 시도 · 리뷰 회차를 찍는다.
  - 834 ~ 851행 `inbox show`: 845행 대기 중이면 처리 안내 `처리: iris inbox resolve <id> <선택> [--note 메모] [--profile <프로필>] [--model <모델>] [--as agent | --on-behalf "<사용자 말>"]` — 종류와 상관없이 같은 글. 850행 `작업 지금: ${taskNowLine(i.task_now)}`.
  - 919행 `printOrigin`: 928행 `  멈춘 단계: ${t.stage_label} — ${t.status_reason ?? t.status}`(예정이면 `stage_label`이 '예정' — `src/core/inbox-view.ts:100`), 930행 `  지금까지: 재시도 …회 · 리뷰 …회차…`.
  - 952 ~ 955행 `taskNowLine`: 예정이면 `${title} (${id}) — ${plannedText(t)}${status_reason ? \` · ${clip(status_reason, 80)}\` : ''}` → 결정 필요 상태에서 "결정 필요 · 결정 필요: <물음>".
  - 도움말 작업 절 320 ~ 332행에 `task after`가 없다. 명령은 797 ~ 803행(`setTaskAfter(db, ref, a.flags.clear ? null : extra, ACTOR)`, 사용법 오류 글 799행 `사용법: iris task after <작업> <앞 작업>[,<앞 작업>…] (그 작업이 이어 올린 것까지: <id>+) | --clear`). README 214행 끝에 `iris task after <작업> <앞 작업,…>`(지우기 `--clear`)가 적혀 있다.
- **지금 시험이 단언하는 글** (`test/planned-task.test.ts`) — 이 작업으로 바뀌는 것:
  - 43행 `assert.equal(a.status_reason, '예정 (user:test)')`
  - 200행 `assert.equal(rd.outcome, '작업이 예정 상태가 아니어서(지금: queued) 작업 상태는 바꾸지 않음')`
  - 435행 `assert.match(r.status_reason, /^예정에서 대기열로 \(ext-agent:cli\)/)`
  - 바뀌지 않는 것: 44 · 229행(`결정 필요: …` 사유), 334 · 338 · 483 · 484행(목록 · edit 출력의 "결정 필요"), 372행(`작업 지금: 결정 A (…) — 예정 · 결정 완료 (사용자(CLI)): A안`).
  - 같은 파일의 `cli()` 도우미(307행) · `AGENT_SHELL`(304행)로 CLI를 부른다. `test/planned-web.test.ts:32-33`은 `plannedSummaryLine`에 사유를 넘겨 그대로 돌려받는지만 본다(사유 글이 바뀌어도 그대로 통과).
- 운영(`a2f41c6`)에는 예정 상태가 없다(확인 보고: 옛 코드는 예정 행을 `undefined·작업`으로 찍음). 그러므로 운영 DB에 옛 형식(`예정 (user:cli)`)의 사유가 남아 있을 일은 없다. 확인용 임시 홈의 옛 행은 그대로 둔다.

## 고칠 것
1. **예정 사유의 처리자를 이름표로** (`src/core/tasks.ts`) — `inboxResolver(actor, null)?.label ?? actor`를 쓰는 작은 함수 하나(예: `actorLabel(actor)`, 이 파일 안에)를 두고:
   - 156행: 예정이고 물음이 없으면 `${actorLabel(actor)}가 올림` (예: "에이전트가 올림", "사용자(CLI)가 올림", "사용자(웹)가 올림"). 물음이 있으면 지금처럼 `planDecisionReason(question)`. 예정이 아닌 작업의 `생성됨 (${actor})`는 바꾸지 않는다.
   - 313행: `예정에서 대기열로 — ${actorLabel(actor)}가 넘김${extra ? \` · ${extra}\` : ''}` (예: "예정에서 대기열로 — 사용자(웹)가 넘김 · 지시문 docs/x.md").
   - `inboxResolver`의 규칙을 바꾸거나 새 처리자 판정을 만들지 않는다.
2. **상태 원문 대신 한국어 상태 글** — `src/core/tasks.ts`에 상태 글 표를 하나 둔다(예: `export const TASK_STATUS_KO`, 값은 지금 `src/cli/main.ts:130` `STATUS_KO`와 같게). 195 · 215 · 270 · 772행의 `지금: ${…status}`를 `지금: ${TASK_STATUS_KO[status] ?? status}`로. CLI의 `STATUS_KO`는 이 표를 가져다 쓰게 바꿔 두 벌을 두지 않는다(값은 그대로).
3. **`inbox show`의 예정 확인 요청** (`src/cli/main.ts`)
   - 845행 처리 안내: 확인 요청 종류가 `plan_decision`이면 `[--profile <프로필>] [--model <모델>]`를 빼고 찍는다(나머지 글 · 다른 종류는 그대로).
   - `printOrigin` 928 · 930행: 작업이 예정(`t.status === 'planned'`)이면 928행 대신 `  상태: 예정 — ${t.status_reason}`(사유가 없으면 `  상태: 예정`), 930행 "지금까지: …" 줄은 찍지 않는다. 예정이 아닌 작업은 그대로.
   - `taskNowLine` 953행: 예정이고 사유가 `plannedText(t)`로 시작하면(예: "결정 필요: <물음>") ` — ${clip(사유, 80)}`만, 아니면 지금처럼 ` — ${plannedText(t)} · ${clip(사유, 80)}`. 결과: "작업 지금: T (t_…) — 결정 필요: <물음>", "작업 지금: T (t_…) — 예정 · 사용자(CLI)가 올림", "… — 예정 · 결정 완료 (사용자(CLI)): A안"(372행 단언 그대로).
4. **`task show`의 시도 · 리뷰 회차** — 533행: 예정이면 `시도: …   리뷰 회차: …` 두 조각을 빼고 `프로젝트: …   작업자: …   종류: …`만. 예정이 아니면 그대로.
5. **도움말에 `task after`** — 작업 절(331행 `task say …` 줄 아래)에 한 줄을 더한다:
   `  iris task after <id> <앞 작업>[,<앞 작업>…] | after <id> --clear     아직 시작하지 않은 작업의 앞 작업 바꾸기(<id>+는 그 작업이 이어 올린 것까지)`
   그 밖의 도움말 글은 고치지 않는다.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- **사유를 저장할 때 고친다(코어 한 곳)**, 보일 때 바꾸지 않는다 — 같은 사유가 CLI `task show` · `taskNowLine` · 웹 서랍 머리 · 웹 목록 · 확인함 출처 줄에 쓰이므로 한 곳에서 고치면 모두 맞는다. 버린 대안: 화면마다(CLI · 웹 셋) `(…)` 안의 actor를 찾아 바꾸기 — 고칠 곳이 넷 이상이고 글 모양을 정규식으로 짐작해야 한다. 대신 이미 저장된 옛 사유는 그대로 남는다(운영에는 예정 행이 없어 실제로는 확인용 임시 홈만 해당).
- 사유 글을 `예정 (에이전트)`가 아니라 "에이전트가 올림"으로 — `task show`가 "상태: 예정  (…)"로 찍으므로 `예정 (예정 (에이전트))`처럼 "예정"이 겹치지 않게. 조사 "가"는 알려진 이름표(에이전트 · 사용자(…) · 사용자)에 모두 맞는다. 그 밖 actor 원문(엔진 등)이 예정 작업을 만들 일은 지금 없다.
- `결정 필요: <물음>` 사유는 그대로 두고 `taskNowLine`에서만 겹침을 없앤다 — 사유를 "물음: …"으로 바꾸면 기존 시험 단언 다섯 곳(44 · 229 · 338 · 484 · 483행 근처)을 고쳐야 하고, CLI 목록은 상태 칸과 사유 칸이 나뉘어 있어 겹쳐 보이지 않는다.
- 772행(확인 요청 결과 글)의 상태 원문도 같이 고친다 — 같은 예정 기능의 사용자에게 보이는 글이라서. 787 · 788행(예정과 무관한 needs_user 결과 글)은 고치지 않는다.
- 처리 안내에서 `--profile` · `--model`을 빼는 조건을 "종류가 `plan_decision`"으로 좁힌다 — "작업자를 바꿀 수 있는 선택지가 없으면 뺀다"처럼 넓히면 다른 종류의 안내도 바뀐다.
- 기존 시험 세 단언(43 · 200 · 435행)은 바뀐 동작에 맞춰 **새 글자 그대로** 고친다(느슨하게 하지 않는다): 43행 `'사용자가 올림'`(actor `user:test` → 이름표 "사용자"), 200행 `'작업이 예정 상태가 아니어서(지금: 대기열) 작업 상태는 바꾸지 않음'`, 435행 `/^예정에서 대기열로 — 에이전트가 넘김/`.
- "옛 코드에서의 표시(`undefined·작업`)"는 고칠 수 없으므로 범위 밖.

## 하지 않을 것
- 웹(`web/`)과 서버(`src/server/`)를 고치지 않는다 — 다음 지시서(`f2b`)의 일이다.
- 예정이 아닌 작업의 사유(`생성됨 (${actor})` 등)와 787 · 788행 글, `inboxResolver` 규칙을 바꾸지 않는다.
- 상태 · 상태 전이 · 확인 요청의 선택지 · 처리 결과(무엇이 바뀌는지)를 바꾸지 않는다. 글만 바꾼다. 새 DB 열 · 마이그레이션 · 새 이벤트 종류를 만들지 않는다. 이미 저장된 사유를 고쳐 쓰지 않는다. 운영 DB가 고침 없이 그대로 열려야 한다.
- 이 일과 상관없는 기존 동작을 바꾸지 않는다. 범위 밖 다듬기(다른 도움말 줄, README, 다른 명령의 글)를 하지 않는다.
- 새 npm 패키지를 더하지 않는다. `docs/working-rules.md` · `docs/tasks/_common.md`(보호 경로)를 고치지 않는다. 이미 있는 `docs/tasks/` 지시서도 고치지 않는다.
- 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다(위 세 단언은 새 글자 그대로 바꾸는 것만 허용).
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 만들지 않는다. 토큰 · 메일 주소 · 인증 파일 내용을 읽거나 화면 · 로그에 싣지 않는다.
- 시험은 임시 `IRIS_HOME`(시험 도우미 `world()`)에서만 — 사용자의 `~/.iris`에 시험 자료를 만들지 않는다.

## 테스트 (먼저 실패를 본다)
`test/planned-task.test.ts`에 더한다(그 파일의 `world()` · `cli()` · `ok()` · `AGENT_SHELL`을 그대로 쓴다). 고치기 전에 돌려 떨어지는 것을 본 뒤 고친다. 글은 글자 그대로 단언한다.
- **사유**: `createTask(w.db, { project: 'demo', title: '예정 웹', planned: true }, 'user:web')`의 `status_reason`이 `'사용자(웹)가 올림'`, `'ext-agent:cli'`면 `'에이전트가 올림'`, `'user:cli'`면 `'사용자(CLI)가 올림'`. `readyTask(…, { body: '본문' }, 'user:web')` 뒤 `status_reason`이 `'예정에서 대기열로 — 사용자(웹)가 넘김'`.
- **상태 글**: 대기열 작업(일반 `createTask`)에 `editPlannedTask`를 부르면 오류 글이 `'예정 상태의 작업만 고칠 수 있습니다(지금: 대기열).'`, `readyTask`는 `'예정 상태의 작업만 대기열로 넘길 수 있습니다(지금: 대기열).'`. CLI `task edit <대기열 작업> --title x`의 종료 코드가 0이 아니고 출력에 `(지금: 대기열)`이 있고 `queued`가 없다.
- **`inbox show`**: `--needs-decision "어느 쪽?"`로 올린 예정 작업의 확인 요청을 CLI `inbox show <id>`로 보면 출력에 `  상태: 예정 — 결정 필요: 어느 쪽?` 줄이 있고, `지금까지:` · `멈춘 단계:` · `[--profile` 이 없고, `작업 지금: <제목> (<id>) — 결정 필요: 어느 쪽?` 줄이 있다(`결정 필요 · 결정 필요`가 없다). 일반 작업에 걸린 확인 요청(예: 기존 시험이 만드는 `needs_user` 요청 — 같은 파일이나 `test/inbox-origin.test.ts`의 만드는 법을 따른다)의 `inbox show`에는 여전히 `[--profile <프로필>] [--model <모델>]`와 `지금까지:`가 있다.
- **`task show`**: 예정 작업의 출력에 `시도:` · `리뷰 회차:`가 없고 `프로젝트: demo   작업자: <프로필>   종류: <kind>` 줄이 그 끝에서 끝난다(뒤에 `시도:`가 붙지 않는다). 대기열 작업의 출력에는 `시도: 0   리뷰 회차: 0`이 그대로 있다.
- **도움말**: CLI `help` 출력에 위 "고칠 것" 5의 줄이 글자 그대로 있다.
- 기존 단언 세 곳(43 · 200 · 435행)을 위 "판단" 절의 새 글로 바꾼다.
- 돌리기: 고친 곳의 시험 파일만 직접(`node --test test/planned-task.test.ts`, 상태 글 표를 옮겼으니 `test/resolver.test.ts` · `test/inbox-origin.test.ts` · `test/planned-web.test.ts`도), `npm run typecheck`. 끝내기 전에 전체 `npm test`를 두 번 — 그냥 한 번, `CLAUDECODE=1 npm test` 한 번. 둘 다 통과해야 한다.

## 끝난 상태 (작업자가 스스로 확인)
- 위 새 시험이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `npm test`, `CLAUDECODE=1 npm test`가 통과한다.
- `git grep -nF '예정 (${actor})' -- src` · `git grep -nF '대기열로 (${actor})' -- src`가 아무것도 찾지 않는다. `git grep -nF '지금: ${t.status}) 작업 상태는 바꾸지 않음' -- src/core/tasks.ts`에는 787 · 788행 근처(확인 대기 글)만 남는다.
- 바뀐 파일은 `src/core/tasks.ts`, `src/cli/main.ts`, `test/planned-task.test.ts`, 이 지시서 사본뿐이다. `web/` · `src/server/` · `README.md` · `docs/working-rules.md` · `docs/tasks/_common.md`는 바뀌지 않았다.

## 보고에 적을 것
- 먼저 떨어진 시험 이름, 돌린 명령과 결과 수(`npm test` · `CLAUDECODE=1 npm test` 각각).
- 바뀐 사유 글 세 가지(만들 때 · 대기열로 넘길 때 · 물음 있을 때)의 실제 예.
- 상태 글 표를 둔 자리(파일 · 이름)와 CLI가 그것을 쓰게 바꾼 줄.
- 고친 기존 단언(줄과 바뀐 글).
- 예정 말고도 상태 원문(`지금: <영문 상태>`)이 사용자에게 보이는 곳을 더 찾았으면 그 목록(고치지 않고).
