# 작업 t_gpwwd6p1: [결함] 대화 CLI의 작은 결함 셋 — 403 안내 글에 `/model` 빠짐, `iris chat` 파이프 입력의 `/명령`이 실행기로 넘어감, `--resume` 첫 줄 "마지막 답"이 JSON 그대로

## 무슨 일 (2026-12-04)
`planner-next` 끝 커밋을 임시 환경에서 실제로 돌려 확인하다가 작은 어색한 점이 나왔다. 이 작업은 그 가운데 대화 CLI · 서버 쪽 셋을 고친다.
- (가) 웹 밖에서(`Origin` 없이) 대화를 만들거나 설정을 바꾸는 요청을 보내면 403 `origin_required`와 함께 "터미널에서는 iris chat의 /mode · /project · /profile · /continue를 쓰세요"가 나온다. 새로 생긴 `/model`이 빠져 있다.
- (나) `iris chat`에 표준 입력을 파이프로 주면 입력 전체가 메시지 하나가 된다. 그 글이 `/model …`로 시작하면 Iris는 명령으로 해석하지 않고 그대로 실행기에 넘기고, claude CLI는 그것을 자기 명령으로 읽었다(확인 때: "Model '/modelclaude-haiku-5-5/…' not found"가 답으로 남고, 제목이 명령 줄들인 대화가 생기고, `model_calls`에 모델 `<synthetic>` · 토큰 0인 행이 남았다. 실제 API 호출은 없었다). 다시 보기: `printf '/model\n/model x\n/exit\n' | IRIS_HOME=<임시 폴더> iris chat --project <p> --profile <claude 실행기 프로필>`. 사람이 터미널에서 직접 칠 때는 생기지 않는다.
- (다) `iris chat --resume <id>` 첫 줄 "(이어 가는 세션 — 마지막 답: …)"이 답의 글이 아니라 내용 자료 그대로(`[{"type":"text","text":"네"}]`) 찍힌다.

## 사용자가 정한 것
에이전트가 "실제 확인에서 작은 어색한 점 다섯이 나왔습니다. 어느 것을 고치는 작업으로 올릴까요?"라고 물었고, 사용자가 고른 것(2026-12-04) 가운데 이 작업에 해당하는 것:
> **안내 글에 /model 빠짐** — "웹 밖에서 설정 변경을 보냈을 때 나오는 거절 안내가 터미널 명령으로 /mode · /project · /profile · /continue만 들고 새로 생긴 /model이 빠져 있습니다. 한 줄 수정입니다."

> **iris chat에 입력을 파이프로 줄 때** — "표준 입력을 파이프로 주면 여러 줄이 메시지 하나가 돼 `/model` 같은 명령이 Iris를 거치지 않고 실행기로 넘어갑니다. 사람이 직접 칠 때는 생기지 않고, 스크립트로 부를 때만 생깁니다."

> **iris chat --resume 첫 줄** — "이어서 열 때 '마지막 답:'이 글이 아니라 내부 자료 모양(JSON) 그대로 찍힙니다. 오늘 생긴 것인지는 확인하지 못했습니다."

## 확인한 사실 (`planner-next` `7d3fdef`)
### (가) 403 안내 글
- 글이 나오는 곳은 서버 한 줄뿐이다: `src/server/server.ts:586` `if (originRequired(req, path) && !req.headers.origin) return send(res, 403, { error: { code: 'origin_required', message: '대화를 만들거나 설정을 바꾸는 요청은 웹 화면에서만 받습니다(Origin 없음). 터미널에서는 iris chat의 /mode · /project · /profile · /continue를 쓰세요.' } });`. 대상 경로는 `originRequired`(528행~): `POST /api/sessions`, `PATCH /api/sessions/<id>`, `POST /api/sessions/<id>/continue`. (`git grep -n "터미널에서는" planner-next -- src test web/src`의 결과는 이 줄과 웹의 관계없는 두 줄뿐이다.)
- `PATCH /api/sessions/<id> {model}`은 이 검사를 받는다(README 29행의 모델 바꾸기 API). 그런데 안내 글은 터미널의 같은 길인 `/model`을 들지 않는다. `iris chat`의 `/model`은 이미 있다(`src/core/chat-commands.ts:27-28` `COMMAND_HELP`, `src/cli/chat.ts:196` 머리줄 `/project · /profile · /model · /mode · /continue …`).
- 시험: `test/chat-mode-boundary.test.ts:242-265`(토큰 있음 · 없음 두 번)이 `origin_required` 코드만 본다(249 · 259행) — 글은 보지 않는다. `test/chat-project-profile.test.ts:695 · 719 · 756`도 코드만 본다. 웹(`web/src`)은 이 글을 따로 들고 있지 않다.

### (나) `iris chat` 파이프 입력
- 대화형인지 정하는 곳: `src/cli/chat.ts:77` `const interactive = Boolean(o.io) || (Boolean(process.stdin.isTTY) && !o.message);` — 표준 입력이 터미널이 아니거나 메시지 인자가 있으면 대화형이 아니다(`rl`이 `null`, 78행).
- 대화형이 아닐 때: `src/cli/chat.ts:185-192`. 186행 `const text = o.message ?? (await new Promise<string>((res) => { let b = ''; process.stdin.on('data', (d) => (b += d)); process.stdin.on('end', () => res(b)); }));` — 인자가 없으면 표준 입력을 끝까지 읽어 **통째로 한 메시지**로 만든다. 187행 빈 글이면 `IrisError('bad_args', '메시지가 비어 있습니다.')`, 188행 `await send(text)`. `/명령` 해석(`parseCommand`)은 대화형 고리(206행~, 216행 `parseCommand(line, LOCAL_COMMANDS)`)에만 있어 이 길에서는 하지 않는다.
- `send`(151행~)가 `ensureSession()`(135행~)으로 대화를 만든 뒤 `enqueueTurn(db, sid, text, 'user:cli', …)`로 넣는다. 그래서 첫 줄이 명령이어도 대화가 생기고 글이 실행기로 간다.
- `parseCommand`(`src/core/chat-commands.ts:45~`)는 한 줄용이다. 정규식 `^\/([a-z]+)(?:\s+([\s\S]*))?$`가 줄바꿈도 `\s`로 받으므로, 여러 줄 글 통째를 넣으면 `/model\n/model x\n/exit`가 `{type:'model', value:'/model x\n/exit'}`처럼 잘못 해석된다 — 파이프 글을 다룰 때는 **첫 줄만** 넣어야 한다. `//…`은 글(앞 `/` 하나를 뗌), `/Users/…`처럼 낱말 뒤가 공백이 아니면 글, 모르는 낱말은 `unknown`.
- 대화형이 아닐 때는 `approve`가 없다(85행 `rl ? … : undefined`) — 승인이 필요한 동작은 확인함으로 간다. 이 길을 줄 단위 대화형으로 바꾸면 승인 물음(`rl.question`, 92행)이 파이프의 다음 줄을 답으로 읽게 된다.
- 기존 쓰임 · 문서: 도움말 `src/cli/main.ts:191` `iris chat [--project <p>] [--profile <p>] [--mode plan|ask|edit|auto] ["한 번만 보낼 메시지"]`, README 181 ~ 189행(`iris chat --project myapp "…"   # 한 번만`). 파이프로 넣는 쓰임은 도움말 · README에 적혀 있지 않다. 그러나 186행이 표준 입력 전체를 한 메시지로 받으므로 `cat 메모.md | iris chat`처럼 파일 내용을 메시지 하나로 넣는 쓰임은 지금 동작한다.
- 시험: `test/cli-chat-start.test.ts:202-210` `cli(home, args, input)`가 실제 `iris` 명령을 `IRIS_TEST: '1'`로 띄워 표준 입력에 `input`을 넣고 닫는다. 212행 시험이 이 길(빈 메시지 · 프로필 없음 · 없는 파일)을 본다. 이 파일의 시험 계정은 `provider: 'fake'`(native) — 실제 모델을 부르지 않는다.

### (다) `--resume` 첫 줄
- `src/cli/chat.ts:202-203`: `const prior = session ? allMessages(db, session.id).filter((m) => m.active && m.role === 'assistant').at(-1) : undefined;` / `if (prior) say(dim(\`(이어 가는 세션 — 마지막 답: ${JSON.stringify(prior.content).slice(0, 120)}…)\`));`. `allMessages`(`src/core/sessions.ts:170`)는 `inflateMessage`(160행)로 `content`를 블록 배열로 푼다 — 그래서 `JSON.stringify`가 블록 배열을 그대로 찍는다.
- **언제부터**: `git log -L '/마지막 답:/,+1:src/cli/chat.ts' planner-next` — 첫 커밋 `92d740d`(2026-12-02, "Iris 0.0.1 — 에이전트 하네스 첫 커밋")부터 `console.log(dim(\`… ${JSON.stringify(prior.content).slice(0, 120)}…\`))`였다. `248a9e9`(2026-12-03, "대화 설정 ④: 창 없이 대화 시작하기")는 `console.log`를 `say`로 바꾸기만 했다. **오늘 생긴 것이 아니다.**
- 블록 배열에서 글만 뽑는 함수가 이미 있다: `src/agent/types.ts:80` `textOf(content: Block[]): string` — `type === 'text'` 블록의 글을 줄바꿈으로 잇고 앞뒤 공백을 뗀다. `src/cli/chat.ts`는 이미 `../agent/…` 모듈을 가져온다(13 ~ 18행).
- 시험: `test/cli-chat-start.test.ts:108-149` `typing(db, o)`가 `chatCmd`를 `io`(PassThrough)로 대화형으로 돌린다 — `typing(h.db, { resume: <id> })`로 첫 줄을 볼 수 있다. 메시지는 `addMessage(db, sid, 'assistant', [...])`(`src/core/sessions.ts:154`, `test/chat-project-profile.test.ts:303`과 같은 꼴)로 넣는다.

## 고칠 것
1. **(가)** `src/server/server.ts:586`의 글에서 `/mode · /project · /profile · /continue`를 `/mode · /model · /project · /profile · /continue`로 바꾼다. 코드 · 상태 · 다른 글은 그대로.
2. **(나)** `src/cli/chat.ts`의 대화형이 아닌 길(185행~)에서, **메시지 인자 없이 표준 입력에서 읽은 글**의 첫 줄(앞의 빈 줄 · 공백을 건너뛴 첫 줄)을 `parseCommand(첫 줄, LOCAL_COMMANDS)`에 넣어 `type`이 `'text'`가 아니면(알려진 명령 · `/file` · `/exit` 같은 CLI 낱말 · 모르는 `/낱말` · 쓰는 법 오류 모두) **보내지 않고** `IrisError('bad_args', …)`로 멈춘다. 대화를 만들지 않고(`send` 전에 멈추므로 `ensureSession`이 돌지 않는다) 종료 코드는 0이 아니다. 글 예: `표준 입력(파이프)으로 받은 글은 메시지 하나로 그대로 보냅니다. 첫 줄 "/model"이 명령이라 보내지 않았습니다 — /명령은 터미널에서 iris chat을 열고 치거나 --project · --profile · --mode 옵션을 쓰세요.`(첫 줄은 앞 몇십 자만 — 낱말 이름만 보여도 된다).
   - 첫 줄이 명령이 아니면 지금과 똑같이 입력 전체를 한 메시지로 보낸다(줄 단위로 나누지 않는다, `//`도 지금처럼 그대로 둔다).
   - 메시지 인자(`iris chat "…"`, `o.message`)의 길은 바꾸지 않는다.
   - 작은 순수 함수(예: `pipedCommand(text: string): string | null` — 첫 줄이 명령이면 그 명령 낱말, 아니면 `null`)로 떼어 `export`하면 시험하기 쉽다. 이름은 작업자가 정한다.
3. **(다)** `src/cli/chat.ts:203`에서 `JSON.stringify(prior.content)` 대신 `textOf(prior.content)`(`src/agent/types.ts`)를 쓰고, 줄바꿈은 공백 하나로 바꿔 한 줄로, 120자를 넘을 때만 잘라 `…`를 붙인다. 글이 없으면(도구 호출만 있는 답 등) `(이어 가는 세션 — 마지막 답에 글이 없습니다)`처럼 짧게. 이 한 줄을 만드는 순수 함수(예: `lastAnswerLine(content)`)로 떼어 `export`해도 된다.
4. **README 한 줄** — `README.md:188`(`iris chat` 안에서: … 문단) 끝에 한 문장: 표준 입력을 파이프로 주면 입력 전체를 메시지 하나로 보내고, 첫 줄이 `/명령`이면 보내지 않고 멈춘다. 그 밖의 README 줄은 고치지 않는다.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- (가) `/model`을 `/mode` 바로 뒤에 넣는다 — `iris chat` 머리줄(`chat.ts:196`)의 순서(`/project · /profile · /model · /mode · /continue`)와는 다르지만 지금 글의 순서를 덜 흔든다.
- (나) **고른 것: 파이프 입력의 첫 줄이 `/명령`이면 보내지 않고 오류로 알린다.** 그 밖의 파이프 입력은 지금처럼 메시지 하나.
  - 버린 대안 1 — 표준 입력이 터미널이 아니면 언제나 줄 단위로 읽어 각 줄을 대화형 입력처럼 다루기: `cat 메모.md | iris chat`처럼 파일 내용을 메시지 하나로 넣는 지금 쓰임이 줄마다 다른 메시지로 쪼개진다(186행이 지금 그렇게 받는다). 또 대화형 길의 승인 물음이 파이프의 다음 줄을 승인 답으로 읽게 된다(92행). 기존 동작을 크게 바꾼다.
  - 버린 대안 2 — 첫 줄이 알려진 명령일 때만 줄 단위 대화형으로 돌리기: 스크립트로 `/model x` 뒤 메시지를 보내는 쓰임은 살지만, 대화형 고리를 파이프로 돌리는 새 길(승인 물음이 다음 줄을 읽는 문제, `rl` 닫힘 · `process.exit` 처리)을 만들어야 해 고침이 커진다. 지금 스크립트로 같은 일을 하려면 `--project` · `--profile` · `--mode` 옵션이 있다(모델은 옵션이 없다 — 보고에 적는다).
  - 고른 고침은 명령이 Iris를 거치지 않고 실행기로 넘어가는 것만 막고, 첫 줄이 명령이 아닌 파이프 입력 · 메시지 인자의 동작은 바꾸지 않는다. 판단이 갈릴 때 기존 동작을 덜 바꾸는 쪽을 골랐다.
  - 첫 줄만 본다 — 실행기 CLI가 명령으로 읽는 것은 글의 맨 앞뿐이라고 보았고(확인 때 본 것도 맨 앞이었다), 둘째 줄부터의 `/…`는 글 속 내용일 수 있다.
  - 모르는 `/낱말`도 막는다 — 대화형 길이 "모르는 명령은 보내지 않고 안내"하는 것(README 188행)과 맞춘다. `/Users/…`처럼 낱말 뒤가 공백이 아닌 글은 `parseCommand`가 글로 보므로 막히지 않는다.
  - 메시지 인자(`iris chat "/model x"`)에도 같은 일이 생길 수 있지만 사용자가 고른 설명은 파이프만 들었으므로 이번에는 바꾸지 않는다.
- (다) 글 블록만 이어 한 줄로, 글이 없으면 짧은 안내 — 기존 `textOf`를 그대로 쓴다.
- README는 188행 한 문장만 — 같은 때 도는 다른 작업 s1은 README를 고치지 않는다.

## 하지 않을 것
- `iris chat`의 대화형 길(206행~ 고리, 승인 물음), 메시지 인자 길, `parseCommand`(`src/core/chat-commands.ts`)의 규칙을 바꾸지 않는다. `iris chat`에 `--model` 같은 새 옵션을 더하지 않는다.
- 파이프 입력을 줄 단위로 나눠 보내는 동작을 만들지 않는다.
- 403의 코드 · 상태 · 검사 조건(`originRequired`)과 그 밖의 서버 글을 바꾸지 않는다. README 258행(명령 표의 `iris chat` 줄에 `/model`이 없는 것) 등 다른 안내 글은 고치지 않는다 — 보았으면 보고에만.
- `src/cli/main.ts`, `web/`, `test/resolver.test.ts`, `test/actor-label.test.ts`를 고치지 않는다(같은 때 도는 s1 작업이 고친다).
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 쓰지 않는다. AI 공급자 키 · 토큰을 저장하지 않는다. 토큰 · 메일 주소 · 환경 변수 값을 화면 · 로그 · 오류 글에 싣지 않는다.
- `docs/working-rules.md` · `docs/tasks/_common.md`(보호 경로)와 이미 있는 `docs/tasks/*.md`를 고치지 않는다. 지나간 기록(이미 만들어진 대화 · 메시지 · `model_calls` 행)을 고치지 않는다.
- 새 npm 패키지를 더하지 않는다. 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다. 범위 밖 다듬기를 하지 않는다.

## 테스트 (먼저 실패를 본다)
실제 모델을 부르지 않는다 — 서버 시험의 기존 짜임, `provider: 'fake'` 계정, 순수 함수만 쓴다.
- **(가)** `test/chat-mode-boundary.test.ts:242-265`의 시험에서 `origin_required`를 본 두 자리(249 · 259행) 뒤에 `assert.match(<응답>.json.error.message, /\/model/)`를 더한다(기존 단언은 그대로). 고치기 전에는 떨어진다.
- **(나)** `test/cli-chat-start.test.ts`에 시험 하나(212행 시험처럼 `tmp('home')` · `openDb` · `addAccount(… provider: 'fake')` · `addProfile`로 준비하고 `cli(home, ['chat'], input)`로 부른다):
  - `'/model x\n안녕\n'` → 종료 코드 0이 아니고, 출력에 `/model`과 "보내지 않았습니다"(정한 글의 일부)가 있고, 대화가 하나도 생기지 않는다(`count(db) === 0`). 고치기 전에는 대화가 생겨 떨어진다.
  - `'\n  /help\n'`(앞 빈 줄 · 공백), `'/exit\n'`, `'/nosuch\n'` → 같은 꼴로 멈추고 대화 없음.
  - `'고쳐 줘\n/model x\n'` → 종료 코드 0, 대화 하나, 그 대화의 사용자 메시지 글에 두 줄이 모두 들어 있다(지금처럼 통째로 한 메시지).
  - `'/Users/me/a.txt 봐 줘\n'` → 종료 코드 0, 대화 하나(명령이 아니므로 그대로 보낸다).
  - 순수 함수로 뗐으면 그 함수의 단위 시험도 함께(여러 줄 글에서 첫 줄만 보는지 — `'/model\n/model x'` → `'model'`).
- **(다)** `test/cli-chat-start.test.ts`에 시험 하나: `createSession` 또는 기존 `setup()` · 대화형 `typing`으로 대화를 만들고 `addMessage(h.db, sid, 'assistant', [{ type: 'text', text: '네' }])`를 넣은 뒤 `typing(h.db, { resume: sid })` → `exit()`. 출력에 `마지막 답: 네`가 있고 `"type"` · `[{`가 없다. 글 블록이 없는 답(`[{ type: 'tool_use', id: 't1', name: 'read_file', input: {} }]`)이면 정한 "글이 없습니다" 글. 120자를 넘는 글이면 잘리고 `…`, 짧으면 `…`가 없다. 고치기 전에는 JSON이 찍혀 떨어진다.
- 기존 `test/cli-chat-start.test.ts` · `test/chat-mode-boundary.test.ts` · `test/chat-project-profile.test.ts` · `test/cli-chat.test.ts`는 그대로 통과해야 한다.
- 돌리기: 고친 곳의 시험 파일만 직접 — `IRIS_TEST=1 node --disable-warning=ExperimentalWarning --test test/cli-chat-start.test.ts test/chat-mode-boundary.test.ts test/chat-project-profile.test.ts`, `npm run typecheck`. 웹은 고치지 않으므로 `npm run build:web`은 돌리지 않아도 된다. 끝내기 전에 전체 `npm test`를 두 번 — 그냥 한 번, `CLAUDECODE=1 npm test` 한 번. 둘 다 통과해야 한다.

## 끝난 상태 (작업자가 스스로 확인)
- 위 새 시험 · 새 단언이 고치기 전에 떨어졌고 지금 통과한다. `npm run typecheck`, `npm test`, `CLAUDECODE=1 npm test`가 통과한다.
- `git grep -n "origin_required" -- src/server/server.ts`로 본 글에 `/model`이 있다. `git grep -n "JSON.stringify(prior" -- src/cli/chat.ts`가 아무것도 내지 않는다.
- 바뀐 파일은 `src/server/server.ts`, `src/cli/chat.ts`, `test/chat-mode-boundary.test.ts`, `test/cli-chat-start.test.ts`, `README.md`(188행 한 문장), 이 지시서 사본뿐이다. `src/cli/main.ts` · `web/` · `docs/working-rules.md` · `docs/tasks/_common.md`는 바뀌지 않았다.

## 보고에 적을 것
- 먼저 떨어진 시험 이름과 떨어진 까닭, 돌린 명령과 결과 수(`npm test` · `CLAUDECODE=1 npm test` 각각).
- (나)에서 정한 오류 글 원문과, 떼어 낸 함수 이름 · 자리. 메시지 인자(`iris chat "/model x"`)에서 같은 일이 생기는지 코드로 본 결과(고치지 않고).
- (다)의 고친 뒤 첫 줄 실제 출력 한 줄.
- README에 더한 문장.
- 범위 밖이라 고치지 않았지만 `/model`이 빠진 다른 안내 글을 보았으면 그 자리.
