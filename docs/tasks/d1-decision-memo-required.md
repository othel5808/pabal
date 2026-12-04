# [결함] 검토자가 "정할 일"로 세운 확인 요청을 정한 것 없이 "한 번 더 고치기"로 넘길 수 있음 — 메모 필수로 막고, 에이전트 의견만으로 처리하면 결과 줄에 안내

## 무슨 일 (2026-12-05)
검토자(Codex)가 막는 결함 앞에 "[정해야 함]"을 붙이면 작업이 멈추고 확인함에 "검토자가 정할 일을 표시함"(종류 `review_limit`, 선택지 `approve` 이대로 반영 / `another_round` 한 번 더 고치기 / `cancel`)이 뜬다. 작업 `t_e0016552`에서 두 가지를 겪었다.
1. 사용자가 웹 확인함에서 그 요청(`ibx_7jtxnrtm`)을 **메모 없이** "한 번 더 고치기"로 눌렀다(02:55:35, `resolved_by = user:web`, `resolved_note = null`). 정한 것이 작업자에게도 검토자에게도 실리지 않고(`iris task show`의 "다음 검토에 실릴 결정 0건") 작업만 다시 돌았다. 요청 본문은 "'한 번 더 고치기'를 고르면 적은 메모가 결정으로 작업자에게 갑니다"라고만 하고, 메모가 비어도 그대로 처리된다.
2. 그 앞서 에이전트(처리자 `ext-agent:cli`)가 같은 종류의 요청(`ibx_dbykq0hq`)을 `another_round --as agent --note …`로 처리했다. 의견은 작업자에게 "에이전트 의견"으로 갔지만 검토자는 사용자 결정만 결정으로 받으므로 같은 "[정해야 함]" 지적을 다시 열었고, 리뷰 3회차를 다 쓴 뒤 다시 멈췄다. 처리할 때 "이 의견으로는 정할 일이 닫히지 않는다"는 안내가 없었다.

## 사용자가 정한 것
- 사용자(2026-12-05, 입력이 깨진 글자는 읽히는 대로 옮김): "확인 필요한 내용이 있으면 일단 홀딩하고 다른 진행할 수 있는 일부터 진행해줘"
- 이 결함을 고치라는 말은 사용자가 따로 하지 않았다. 고치기로 한 것과 고치는 방식은 모두 [에이전트] 판단이다(아래 "[에이전트] 판단으로 정한 것").

## 확인한 사실 (planner-next 6858c85)
- **"정할 일" 요청을 만드는 곳** (`src/engine/engine.ts` `stageReview`)
  - 54행 `export const DECISION_MARK = '[정해야 함]'`. 1051행 `const decisions = added.filter((f) => f.text.trim().startsWith(DECISION_MARK))`.
  - 1069 ~ 1080행: 정할 일이 있으면 `setTaskFields(… flags: { …, review_decision: true })`(1071행) 뒤 `this.ask(t, project, { kind: 'review_limit', title: '검토자가 정할 일을 표시함', … })`(1072 ~ 1073행). 본문 1074행 `검토자가 요청의 다른 요구와 부딪힌다고 표시한 지적입니다. 작업자가 고칠 일이 아니라 정할 일이라 바로 묻습니다. "한 번 더 고치기"를 고르면 적은 메모가 결정으로 작업자에게 갑니다.\n\n정할 일:\n…`. 1077행 `another_round` 선택지의 `note: '정한 것을 적으세요. "사용자 결정"으로 작업자에게 가는 지시에 붙습니다.'` — `note_required`는 없다.
  - 1083 ~ 1090행: 리뷰 상한에 닿은 **일반** `review_limit`은 제목이 `리뷰 ${round}회차에도 막는 결함이 남음`이다. 종류(kind)는 둘 다 `review_limit`이고, 요청 행만으로 둘을 가르는 것은 **제목**뿐이다(`payload` 없음, `dedupe_key`는 둘 다 `review_limit:<작업>`). 작업 쪽 표시는 `tasks.flags.review_decision`(엔진이 1071행에서 켜고 `resolveInbox`의 `approve`(851행) · `another_round`(855행)에서 끈다).
  - 이 제목 글은 커밋 `3822f56`(2026-12-03)에서 들어온 뒤 바뀐 적이 없다(`git log -S'검토자가 정할 일을 표시함' -- src`). 그러므로 이미 DB에 있는 대기 중 "정할 일" 요청도 같은 제목이다.
- **확인 요청 처리 코어** (`src/core/tasks.ts`)
  - 548행 `InboxOption.note_required?: boolean` — "메모가 비어 있으면 처리되지 않는 선택지".
  - 602 ~ 617행 `optionNote(kind, id, taskBound)`: `review_limit:another_round`는 `{ note: NOTE_WORKER }`(note_required 없음). `plan_decision:answer`는 `{ note: '결정 내용(필수).', note_required: true }`(611행). 
  - 622 ~ 627행 `inflateInbox(i)`: `options = parseJson(i.options).map((o) => ({ ...optionNote(i.kind, o.id, Boolean(i.task_id)), ...o }))` — 저장된 선택지 값이 기본 안내를 덮는다. `listInbox`(637 ~ 647행) · 단건 조회(655행 `viewInbox`) · 작업 상세(418행) · Discord(`src/gateway/discord.ts:579`) · 처리 뒤 반환(`resolveInbox`의 `done`)이 모두 이 함수를 거친다.
  - 738행 `resolveInbox(db, inboxId, choice, note, actor, ro)`. 메모 필수 선례: 745행 `user_question:answer`(메모 없으면 `'답을 메모(--note)에 적어 주세요.'`), **748행** `if (item.kind === 'plan_decision' && choice === 'answer' && !note?.trim() && relayed === null) throw new IrisError('bad_choice', '결정 내용을 메모(--note)에 적어 주세요.');` — `--on-behalf`의 사용자 말(`relayed`, 747행 `checkRelayedWords`)이 있으면 메모 없이도 통과한다. 이 검사는 `workerChange`(750행) · 저장 UPDATE(751행) **앞**이라 거절되면 아무것도 남지 않는다.
  - 751행 저장: `resolved_note = note ?? null`, `resolved_by = actor`, `relayed_words = relayed`.
  - 798행 `const byAgentNote = noteAuthor(actor, note) === 'agent'`(actor가 `ext-agent:`/예전 `operator:`이거나, 사용자 글이 "[운영자]" · "[에이전트]"로 시작). 800 ~ 802행 `why`.
  - 853 ~ 856행 `review_limit` + `another_round`: `go('work', { set: { review_round: 0 }, …review_decision: null })`, `text = '작업을 작업자에게 되돌림 — 리뷰 회차 0부터'`. 제목(정할 일인지)과 상관없이 같다.
  - 881 ~ 885행 결과 줄 끝붙이기: 옮긴 말이면 ` · 옮긴 사용자 말을 결정으로 전달`, 메모가 있으면 ` · 메모를 결정으로 전달` / ` · 에이전트 의견을 작업자에게 전달` / ` · 감독 메모를 작업자에게 전달`, 작업자를 바꿨으면 그 글. 결과 줄은 `done`에서 `o.text.slice(0, 500)`로 `inbox.outcome`에 저장된다.
- **검토자가 받는 결정** (`src/core/decisions.ts`): 155행 `userDecisions` = `notesBy(db, taskId, 'user')`, 160행 `agentNoteDecisions` = `notesBy(…, 'agent')`. 164 ~ 178행 `notesBy`: 확인함 메모는 `noteAuthor(resolved_by, resolved_note)`로 나뉘고, `relayed_words`(에이전트가 옮긴 사용자 말)는 **사용자 쪽**에 실린다. 엔진 `src/engine/engine.ts:983 ~ 985`에서 사용자 결정은 `decisionsSection`, 에이전트 글은 `agentNoteSection`("에이전트 의견")으로 검토 지시문에 따로 실린다. 그러므로 `--on-behalf`로 처리하면 검토자에게 결정으로 가고, `--as agent --note`만으로 처리하면 에이전트 의견으로만 간다.
- **부르는 곳 — 모두 같은 `resolveInbox`를 탄다**
  - CLI `src/cli/main.ts:883` `tk.resolveInbox(db, ref, choice, str(a, 'note'), noteActor(a, { relay: true }), { profile, model, relayed_words: relayedWords(a) })`. 결과는 897 ~ 900행 `처리했습니다: ${i.title} → ${choice}` · `결과: ${i.outcome}`(잘리지 않음) · `작업 지금: …`. `--as-advised`(870 ~ 877행)는 `resolveAsAdvised`(`src/core/supervise.ts:154 ~ 161`, 메모 = 고친 메모 또는 감독 메모 초안)를 거쳐 같은 함수를 부른다. 목록 `iris inbox`(843행)는 결과 줄을 `clip(i.outcome ?? '-', 50)`으로 **50칸에서 자른다**.
  - 웹 API `src/server/server.ts:391` `POST /api/inbox/:id/resolve` → `tk.resolveInbox(db, id, body.choice, body.note || undefined, ACTOR, { profile, model })`(웹은 `relayed_words`를 넘기지 않는다). 목록 `GET /api/inbox`(388행) → `tk.listInbox`.
  - Discord `src/gateway/discord.ts:594` `resolveInbox(db, inboxId, choice, note, \`user:discord:${user.id}\`)`. 메모 입력창(모달)은 251행 `needsNote(kind, option)` = `user_question:answer` · `lesson_guard:guard`일 때만 띄운다 — `plan_decision:answer`도 모달이 없어서, Discord에서 누르면 코어가 거절하고 596행 `반영하지 못했습니다: <오류 글>`로 답한다. 처리 뒤 응답(599행 근처)은 결과 줄을 `slice(0, 300)`.
  - 그 밖의 호출(`src/connect/agent-calendar.ts:686`, `src/connect/agent-mail.ts:369`, `src/cli/main.ts:1321` 데모, `src/core/supervise.ts:138` 감독 스스로 적용)은 `review_limit` "정할 일"을 `another_round`로 처리하지 않는다(감독은 `supervise.ts:99`에서 가름이 `decide`면 스스로 적용하지 않는다).
- **웹 확인함** (`web/src/pages/Inbox.tsx` `InboxActions`, 128행 ~): 136행 `const required = options.filter(o => o.note_required)`, 137행 `blocked = empty ? required : []`, 176행 메모 칸 `isOptional={required.length === 0}`와 설명 `「…」을(를) 고르려면 메모가 있어야 합니다.`, 191 ~ 192행 단추 `isDisabled={blocked.includes(o)}` · `tooltip='메모를 먼저 적어 주세요'`, 197 ~ 201행 `「…」은(는) 메모를 적어야 누를 수 있습니다.` — **선택지의 `note_required`만 보고 그린다**. `plan_decision`도 이 길로 막힌다(웹에 `plan_decision` 전용 코드는 없다). `InboxActions`는 `Tasks.tsx:686`(작업 서랍) · `Chat.tsx:627` · `Mail.tsx:408`에서도 같은 것을 쓴다. 웹 처리 결과는 `Inbox.tsx:409 ~ 411` `결과: ${item.outcome}`, 457행 "방금 처리했습니다" 배너의 설명으로 잘리지 않고 보인다.
- **CLI `inbox show`** (`src/cli/main.ts:849 ~ 868`): 선택지마다 `메모: ${o.note}`를 찍는다(`note_required` 표시는 없다). 이 작업에서 고칠 필요 없음.
- **README** `README.md:222` 끝 문장: `"한 번 더 고치기"에 적은 메모는 "[정해야 함]" 표시가 있든 없든(리뷰 상한에서도) "사용자 결정"으로 작업자 지시문의 검토 피드백 앞에 붙는다.` README 39행에는 이미 "메모가 필수인 단추는 메모를 적기 전에는 눌리지 않는다"가 있다.
- **지금 시험**
  - `test/rules.test.ts:282 ~ 310` 엔진으로 "[정해야 함]" 요청을 만들고 `item.title === '검토자가 정할 일을 표시함'`(299행), 본문(300행), 선택지 id(301행), `item.options[1].note`가 `/사용자 결정/`(302행)인지 본 뒤 **메모를 주어** `another_round`로 처리한다(303행).
  - `test/inbox-note.test.ts:74` "리뷰 상한 '한 번 더 고치기'를 메모 없이 고르면 지시문은 지금과 같다" — **일반** 리뷰 상한(제목 `리뷰 N회차에도 …`)을 메모 없이 처리한다. 이 작업 뒤에도 그대로 통과해야 한다.
  - `test/inbox-note.test.ts:98 ~ 158` 선택지 표 시험: `askUser`로 제목 = 표 이름표(예: `review_limit:another_round@review(정해야 함)`), 작업 `flags.review_decision: true`인 요청을 만들고 **늘 메모를 주어** 처리한다 — 제목이 "검토자가 정할 일을 표시함"이 아니므로 이 작업의 판정에 걸리지 않고, 걸려도 메모가 있어 통과한다.
  - `test/verify-flaky.test.ts:316` `another_round`를 메모와 함께 처리.
  - 엔진을 거쳐 "[정해야 함]" 요청을 만드는 법: `test/rules.test.ts:282 ~ 300`(fake 실행기 `review: [{ verdict: 'block', blocking: ['[정해야 함] …'] }, { verdict: 'pass' }]`, 검토자 프로필 `addProfile` + `updateProject(… reviewer_profile)`). 에이전트 셸로 CLI를 부르는 법: `test/planned-task.test.ts:304 ~ 316`(`AGENT_SHELL`, `cli()`, `ok()`).

## 고칠 것
1. **"정할 일" 요청 판정을 한 곳에** (`src/core/tasks.ts`)
   - `export const REVIEW_DECISION_TITLE = '검토자가 정할 일을 표시함'`과 `export function isReviewDecisionAsk(item: Row): boolean`(= `item.kind === 'review_limit' && item.title === REVIEW_DECISION_TITLE`)을 둔다.
   - `src/engine/engine.ts` 1073행의 제목 글자를 이 상수로 바꾼다(엔진은 이미 `../core/tasks.ts`에서 가져온다 — 13 ~ 16행 import에 더한다). 제목 글 자체는 바꾸지 않는다.
2. **선택지에 "메모 필수" 표시** (`src/core/tasks.ts` `inflateInbox`) — `isReviewDecisionAsk(i)`이면 `another_round` 선택지에 `note_required: true`를 얹는다(저장된 선택지 값을 펼친 **뒤에** 얹어 덮이지 않게). `approve` · `cancel`과 다른 요청에는 손대지 않는다. 저장된 요청 행(`inbox.options`)은 고치지 않는다 — 읽을 때 붙이므로 이미 DB에 있는 대기 중 요청에도 붙는다. 웹 `InboxActions`는 이 값만 보고 단추를 막고 까닭을 보이므로 **웹 파일은 고치지 않는다**.
3. **코어에서 거절** (`src/core/tasks.ts` `resolveInbox`) — 748행(`plan_decision`) 바로 아래, 같은 모양으로:
   `if (isReviewDecisionAsk(item) && choice === 'another_round' && !note?.trim() && relayed === null) throw new IrisError('bad_choice', '정한 것을 메모(--note)에 적어 주세요 — 검토자가 정할 일로 표시한 요청은 정한 것 없이 다시 고치게 할 수 없습니다.');`
   (`relayed`가 쓰이므로 747행 `relayed` 계산 뒤에 둔다.) CLI · 웹 API · Discord · `--as-advised`가 모두 이 함수를 타므로 다른 곳에 검사를 더하지 않는다.
4. **에이전트 의견만으로 처리할 때의 안내** (`src/core/tasks.ts` `resolveInbox` 결과 줄) — 883행(`if (decision) text += …`) 뒤, 884행(작업자 바꿈) 앞에:
   `if (isReviewDecisionAsk(item) && choice === 'another_round' && byAgentNote && relayed === null) text += ' · 검토자는 사용자가 정한 것만 결정으로 받습니다 — 이 에이전트 의견만으로는 정할 일이 닫히지 않을 수 있습니다';`
   막지 않는다(처리는 지금처럼 된다). 결과 줄은 코어가 저장하므로 CLI `inbox resolve`(`결과: …`) · `inbox show` · 웹 결과 · Discord 응답에 같은 글이 보인다.
5. **새 요청의 안내 글** (`src/engine/engine.ts` 1074 · 1077행)
   - 본문의 `"한 번 더 고치기"를 고르면 적은 메모가 결정으로 작업자에게 갑니다.` → `"한 번 더 고치기"는 정한 것을 메모에 적어야 고를 수 있고, 적은 메모가 결정으로 작업자에게 갑니다.`
   - `another_round` 선택지 `note` → `'정한 것(필수). "사용자 결정"으로 작업자에게 가는 지시에 붙습니다.'` (`test/rules.test.ts:302`의 `/사용자 결정/`은 그대로 맞는다.) 이 선택지에 `note_required`를 저장하지는 않는다(2의 읽을 때 판정 한 곳으로 충분하다).
6. **README** (`README.md:222` 끝 문장 뒤에 한 문장): `"검토자가 정할 일을 표시함"에서 "한 번 더 고치기"는 정한 것(메모, 또는 에이전트가 옮긴 사용자 말 \`--on-behalf\`)이 있어야 고를 수 있다 — 비어 있으면 거절하고 웹 단추는 메모를 적기 전에는 눌리지 않는다. 에이전트가 사용자 말 없이 메모만으로 고르면 결과 줄에 "검토자는 사용자가 정한 것만 결정으로 받습니다"라는 안내가 붙는다(처리는 된다).` README의 다른 곳은 고치지 않는다.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- **이 결함을 고치기로 한 것 자체**와 아래 방식은 모두 [에이전트] 판단이다.
- **막는 범위**: "정할 일" 요청(제목 `검토자가 정할 일을 표시함`)의 `another_round`만. 리뷰 상한의 일반 `review_limit`(메모 없이 "한 번 더 고치기"가 지금도 쓰이고 `test/inbox-note.test.ts:74`가 그것을 본다), `approve` · `cancel`, 다른 종류는 그대로 둔다.
- **판정 기준을 제목(요청 행)으로**: 웹 · Discord · 목록이 쓰는 `inflateInbox`는 요청 행만 받고 작업을 읽지 않는다. 코어 거절과 웹 단추 막기가 같은 판정을 쓰게 하려고 요청 행에 있는 값(종류 + 제목)으로 정하고, 엔진이 같은 상수로 제목을 쓰게 해 글자가 어긋나지 않게 한다. 버린 대안: (a) 작업 `flags.review_decision`으로 판정 — 코어에서는 더 정확하지만 `inflateInbox`가 작업을 읽어야 하고(DB 인자 추가 → 부르는 곳 여럿을 고침), 웹과 코어가 다른 값을 볼 수 있다. (b) 엔진이 새 요청의 선택지에 `note_required: true`를 저장 — 이미 DB에 있는 대기 중 요청에는 붙지 않는다. (c) 스키마에 열 추가 — 금지.
- **"정한 것"의 기준은 `plan_decision` 선례와 같게**: 메모(공백뿐이면 빈 것) 또는 `--on-behalf`의 사용자 말 중 하나. 에이전트가 메모만 적은 것도 막지는 않는다(안내만) — 막으면 사용자가 "정하지 않고 에이전트에게 맡긴다"고 한 경우에 처리할 길이 없어진다.
- **안내를 결과 줄(outcome)에 붙인다**: 코어 한 곳에서 붙여 CLI · 웹 · Discord가 같은 글을 보이게. 버린 대안: CLI 출력에만 따로 한 줄 — 웹 · Discord에 안 보이고 CLI 표시 코드를 고쳐야 한다. 결과 줄은 저장 때 500자, Discord 응답에서 300자로 잘리지만 이 경우의 결과 줄은 그보다 짧다(약 130자). CLI 목록 `iris inbox`는 결과 줄을 50칸에서 자르므로 **목록에서는 안내 전체가 보이지 않는다** — 시험은 목록이 아니라 `resolveInbox`의 반환값 · `inbox resolve`의 `결과:` 줄 · `inbox show`에서 본다.
- **Discord는 고치지 않는다**: `plan_decision`과 같이 메모 입력창 없이 누르면 코어가 거절하고 "반영하지 못했습니다: <오류 글>"로 답한다. 정할 일은 웹 · CLI에서 메모와 함께 처리한다. 버린 대안: `needsNote`에 더해 모달을 띄우기 — `plan_decision`과 동작이 갈리고 범위가 넓어진다(뒤에 따로 할 수 있다).
- 요청 본문 · 선택지 안내 글(고칠 것 5)은 새로 만드는 요청에만 바뀐다. 이미 있는 대기 요청의 글은 그대로이지만 단추 막기 · 거절은 2 · 3으로 똑같이 걸린다.

## 하지 않을 것
- 사용자의 결정을 에이전트가 대신 적는 길을 만들지 않는다. 처리자 규칙(`--as` · `--on-behalf` · 에이전트 셸 감지, `noteActor` · `noteAuthor` · `inboxResolver`)을 바꾸지 않는다.
- `approve` · `cancel`, 일반 리뷰 상한(`리뷰 N회차에도 막는 결함이 남음`)의 `another_round`, 그 밖의 확인 요청 종류(막는 결함이 남음, 보호 경로, 계획 결정 등)의 동작과 글을 바꾸지 않는다. 메모를 준 "정할 일" 처리의 동작(작업자에게 결정 · 의견 전달, 리뷰 회차 0, `review_decision` 끄기)도 바꾸지 않는다.
- 이미 DB에 있는 확인 요청이 처리되지 못하게 하지 않는다 — 메모(또는 `--on-behalf`)를 주면 처리되어야 한다. 저장된 요청 행을 고쳐 쓰지 않는다. 스키마 · 마이그레이션 · 새 이벤트 종류를 만들지 않는다.
- 웹(`web/`) · 서버(`src/server/`) · Discord(`src/gateway/`) · CLI(`src/cli/main.ts`) 파일은 고치지 않는다 — 위 "고칠 것"은 그 파일들을 고치지 않고 이루어진다. 고쳐야 할 까닭이 생기면 고치고 보고에 까닭을 적는다.
- 새 npm 패키지를 더하지 않는다. `docs/working-rules.md` · `docs/tasks/_common.md`(보호 경로)를 고치지 않는다. 이미 있는 `docs/tasks/` 지시서 · `docs/HANDOFF.md`도 고치지 않는다.
- 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다. 바뀐 동작 때문에 기존 단언을 고쳐야 하면 무엇을 왜 바꿨는지 보고에 적는다(지금 읽은 바로는 고칠 단언이 없다).
- 범위 밖 다듬기(다른 안내 글, README의 다른 곳, 다른 오류 글)를 하지 않는다.
- 토큰 · 메일 주소 · 인증 파일 내용을 읽거나 화면 · 로그에 싣지 않는다. 시험은 임시 `IRIS_HOME`(시험 도우미 `world()`)에서만 — 사용자의 `~/.iris`에 시험 자료를 만들지 않는다.

## 테스트 (먼저 실패를 본다)
새 파일 `test/review-decision-note.test.ts`에 쓴다(이름은 바꿔도 된다). 고치기 전에 돌려 떨어지는 것을 본 뒤 고친다. 요청은 엔진으로 만든다 — `test/rules.test.ts:282 ~ 300`처럼 검토자 프로필을 두고 fake 검토가 `['[정해야 함] …']`로 막게 한 뒤 `await w.engine.drain()`. CLI는 `test/planned-task.test.ts:304 ~ 316`의 `cli()` · `ok()` · `AGENT_SHELL`을 이 파일로 옮겨 쓴다. 글은 글자 그대로 단언한다.
- **선택지 표시**: `listInbox(w.db)`의 그 요청에서 `another_round` 선택지의 `note_required === true`, `approve` · `cancel`은 `note_required`가 참이 아니다. 같은 시험에서 일반 리뷰 상한 요청(`test/inbox-note.test.ts` `reviewLimited`처럼 `max_review_rounds: 2`로 두 번 막힘)의 `another_round`는 `note_required`가 참이 아니다.
- **이미 있는 요청**: 엔진 없이 `askUser`로 제목 `'검토자가 정할 일을 표시함'`, 선택지 `[{ id: 'approve', … }, { id: 'another_round', label: '한 번 더 고치기', effect: '…', note: '정한 것을 적으세요. "사용자 결정"으로 작업자에게 가는 지시에 붙습니다.' }, { id: 'cancel', … }]`(지금 저장된 모양, `note_required` 없음)로 만든 요청도 `listInbox`에서 `another_round.note_required === true`이고, 메모 없이 처리하면 거절, 메모를 주면 처리된다.
- **거절**: 메모 없이 `resolveInbox(w.db, id, 'another_round', undefined, 'user:web')`와 `'   '`(공백뿐) 모두 `IrisError`, 글은 `'정한 것을 메모(--note)에 적어 주세요 — 검토자가 정할 일로 표시한 요청은 정한 것 없이 다시 고치게 할 수 없습니다.'`. 거절 뒤 요청은 여전히 `pending`, 작업은 `needs_user`, `review_round`는 그대로다.
- **통과**: (a) 사용자 메모 `resolveInbox(…, 'another_round', '토큰은 메모리에만', 'user:web')` → 작업이 `queued`/`work`, 결과 줄에 `메모를 결정으로 전달`, 안내 글(`검토자는 사용자가 정한 것만`)이 **없다**. (b) `resolveInbox(…, 'another_round', undefined, 'ext-agent:cli', { relayed_words: '메모리에만 두기로 함' })` → 처리됨, 안내 글이 없다. (c) `approve`와 `cancel`은 메모 없이 지금처럼 처리된다.
- **에이전트 안내**: `resolveInbox(…, 'another_round', '메모리에만 두는 쪽으로 봄', 'ext-agent:cli')`의 `outcome`이 `'작업을 작업자에게 되돌림 — 리뷰 회차 0부터 · 에이전트 의견을 작업자에게 전달 · 검토자는 사용자가 정한 것만 결정으로 받습니다 — 이 에이전트 의견만으로는 정할 일이 닫히지 않을 수 있습니다'`와 같다(작업자 바꿈 없이). 작업은 `queued`/`work`로 간다(막지 않음).
- **CLI**: 에이전트 셸(`AGENT_SHELL`)에서 `inbox resolve <id> another_round`(메모 없음)는 종료 코드가 0이 아니고 출력(stdout+stderr)에 `정한 것을 메모(--note)에 적어 주세요`가 있다. 새 요청을 하나 더 만들어 `inbox resolve <id> another_round --note "메모리에만"`(에이전트 셸)은 종료 코드 0이고 `결과: ` 줄에 `검토자는 사용자가 정한 것만 결정으로 받습니다`가 있다(목록 `iris inbox`가 아니라 이 출력에서 본다 — 목록은 50칸에서 자른다). 또 하나를 `inbox resolve <id> another_round --on-behalf "메모리에만 두기로 함"`(에이전트 셸, 메모 없음)으로 처리하면 종료 코드 0이고 그 글이 없다.
- **새 요청의 글**: 엔진으로 만든 요청의 `body`에 `"한 번 더 고치기"는 정한 것을 메모에 적어야 고를 수 있고, 적은 메모가 결정으로 작업자에게 갑니다.`가 있고 `another_round`의 `note`가 `'정한 것(필수). "사용자 결정"으로 작업자에게 가는 지시에 붙습니다.'`이다.
- 돌리기: 새 시험 파일과 바뀐 곳의 기존 시험 파일만 직접(`node --test test/review-decision-note.test.ts test/rules.test.ts test/inbox-note.test.ts test/planned-task.test.ts test/verify-flaky.test.ts`), `npm run typecheck`. 끝내기 전에 전체 `npm test`를 두 번 — 그냥 한 번, `CLAUDECODE=1 npm test` 한 번. 둘 다 통과해야 한다. 웹 파일을 고쳤다면 `npm run build:web`도.

## 끝난 상태 (작업자가 스스로 확인)
- 위 새 시험이 고치기 전에 떨어졌고 지금 통과한다. `test/inbox-note.test.ts`(메모 없는 일반 리뷰 상한 시험 포함) · `test/rules.test.ts`가 고침 없이 통과한다. `npm run typecheck`, `npm test`, `CLAUDECODE=1 npm test`가 통과한다.
- `git grep -nF "'검토자가 정할 일을 표시함'" -- src`가 `src/core/tasks.ts`의 상수 한 곳만 찾는다.
- 바뀐 파일은 `src/core/tasks.ts`, `src/engine/engine.ts`, `README.md`, 새 시험 파일, 이 지시서 사본이다. 이 밖의 파일을 고쳤으면 까닭을 보고에 적는다. `web/` · `src/server/` · `src/gateway/` · `src/cli/` · `docs/working-rules.md` · `docs/tasks/_common.md`는 바뀌지 않았다.

## 보고에 적을 것
- 먼저 떨어진 시험 이름, 돌린 명령과 결과 수(`npm test` · `CLAUDECODE=1 npm test` 각각).
- 거절 글 · 안내 글의 실제 글(코어 반환값과 CLI 출력에서 하나씩).
- 이미 있는 모양(저장된 선택지에 `note_required` 없음)의 요청에 대한 시험 결과.
- 웹 화면을 직접 보았는지(보았으면 390폭에서 단추가 막히고 "「한 번 더 고치기」은(는) 메모를 적어야 누를 수 있습니다."가 보이는지), 보지 못했으면 못 했다고.
- 고친 기존 단언이 있으면 줄과 바뀐 글, 까닭.

## 덧붙임 — [에이전트](주 세션)가 직접 확인한 것
- 위 "확인한 사실" 가운데 핵심 자리를 `planner-next`(`6858c85`)에서 읽어 맞는 것을 보았다: `src/core/tasks.ts`의 `plan_decision` 메모 검사(748행) · `optionNote`의 `note_required`(602 ~ 613행) · `inflateInbox`(622행) · `resolveInbox`(738행), `src/engine/engine.ts` 1073행의 제목 글, `web/src/pages/Inbox.tsx` 136행의 `note_required` 읽기. 이 작업 앞에 반영되는 작업 때문에 행 번호는 밀릴 수 있으니 이름으로 찾는다.
- 이 지시서 안의 두 요구가 부딪히는 곳을 만나면 한쪽을 골라 고치지 말고, 무엇이 부딪히는지 보고에 적는다.
