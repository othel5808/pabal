# 작업 t_sep4ftjr: [화면] 대화 기록의 잇단 도구 호출 · 추론을 한 줄로 묶어 접기

## 무슨 일 (2026-12-04)
웹 대화 화면(`web/src/pages/Chat.tsx`의 `Transcript`)은 답 사이에 낀 도구 호출(`tool_use`)을 하나마다 한 줄씩 늘어놓고(`ToolCall`), 추론(`thinking` 블록)은 앞 400자를 늘 펼친 글로 보여 준다. 더구나 네 실행기(`native` · `claude` · `codex` · `agy`) 모두 도구를 쓸 때마다 `assistant(tool_use)` → `user(tool_result)` 메시지가 단계마다 새로 저장되어, 도구를 수십 번 쓰는 답에서는 화면이 도구 줄과 추론 글로 뒤덮인다.

이 작업은 답의 글 사이에 낀 잇단 도구 호출과 추론을 메시지를 넘어 한 묶음으로 접어 한 줄 요약으로 보이고, 단독 추론도 한 줄로 접어(펼치면 400자 자름 없이 전문) 대화를 읽기 쉽게 만든다. 한 대화 보기와 대화 보드(`SessionBody`를 공유)에 함께 적용된다. 보기 방식 셋(기본 / 추론 보기 / 자세히) 전환과 브라우저 저장은 다음 작업(V2)에서 다룬다.

## 사용자가 정한 것
> "채팅 로그가 보이는 방식도 조금 불편한데, 클로드 코드에서 지금 보이는 것처럼 툴 사용이나 추론 등의 내용은 접기로 보여줬으면 좋겠어. claude code 인터페이스처럼. 어떤 기능을 말하는지 모르겠으면 스샷을 찾아서 참고해줘."

## 확인한 사실 (`planner-next` `ad7da7d`)
- **`ToolCall`** (`web/src/pages/Chat.tsx:56-77`): `<Collapsible defaultIsOpen={false} chevronPosition="start">` 하나에 트리거(`<HStack gap={2} vAlign="center">` 안에 `<StatusDot>` + `<Text type="code" maxLines={1}>`)와 본문(`<VStack gap={2}>` 안에 입력·결과 `<CodeBlock>`)을 그린다. `head`는 `use.name === 'bash'`만 `$ ${input.command ?? ''}`로, 그 밖은 `${use.name} ${input.path ?? input.pattern ?? input.url ?? input.title ?? input.name ?? ''}`로 만든다(58행). Claude Code의 `Bash` · `file_path` · `query`, Codex의 `edit_file({ changes })`, agy의 `AbsolutePath` · `TargetFile` · `Path`는 반영되지 않아 도구 이름만 비어 보이는 경우가 있다.
- **`Transcript`** (`web/src/pages/Chat.tsx:202-352`):
  - 203–207행: 전체 `detail.messages`에서 `b.type === 'tool_result'`를 `tool_use_id -> block` Map(`results`)으로 모은다.
  - 216–247행: `m.kind === 'setting'`은 설정 기록 한 줄(`settingLine`), `m.kind === 'handover'`는 이어 온 대화 줄과 `Collapsible` 발췌.
  - 248–323행: `m.role === 'user'`는 `userText`(내부적으로 `src/core/transcript-export.ts:35`의 `splitUserText`)로 글과 안내를 나눈 뒤, `!text && !hasImages && !files?.length`이면 `null`을 돌려준다(253행) — **`tool_result`만 든 사용자 메시지는 화면에 그려지지 않는다**. 글 없이 이미지만 있으면 "에이전트가 연 이미지"(255–263행), 그 밖에 `summary` · `RELAY_HEADS` · `split_nudge` · `[하네스]` · 일반 사용자 말풍선을 그린다.
  - 324–343행: `m.role === 'assistant'`는 `answer = blocks.filter(b => b.type === 'text' && b.text).map(b => String(b.text)).join('\n\n')`(325행)을 만든 뒤, `blocks.map`으로 `text` → `<CopyableMarkdown>`, `tool_use` → `<ToolCall>`, `thinking` → `<Text type="supporting" color="secondary">{String(b.thinking).slice(0, 400)}</Text>`(333–336행, 늘 펼침 · 400자 자름)를 늘어놓고, 뒤에 `<MediaList>`(339행), 거절 배지(340행), `<CopyMenu source={answer} label="답 복사" />`(341행)를 붙인다.
  - 345–349행: `live` 문자열이 있으면 스트리밍 `<Markdown isStreaming>`을 그린다.
- **네 실행기가 저장하는 메시지와 블록**:
  - `native` (`src/agent/loop.ts:410, 414, 436`, `src/agent/providers/anthropic.ts:45, 82`, `src/agent/providers/openai.ts:147-159`): 모델 호출마다 `assistant` 메시지 저장(Anthropic 공급자는 `thinking` · `text` · `tool_use`, OpenAI 호환은 `text` · `tool_use`), 도구 실행 뒤 `user` 메시지(`tool_result` + 도구로 연 `image`) 저장. 도구 단계마다 `assistant` ↔ `user(tool_result)`가 이어진다. 실행 중에는 DB에 결과 없는 `tool_use`가 먼저 저장된다.
  - `claude` (`src/agent/cli-turn.ts:230-246`): `ev.type === 'assistant'`에서 `text` · `tool_use`만 저장(`thinking`은 저장하지 않음), `ev.type === 'user'`에서 `tool_result`만 저장. 단계마다 `assistant` ↔ `user` 메시지가 이어지며, 실행 중에도 결과 없는 `tool_use`가 먼저 저장된다. 도구 이름은 대문자(`Bash`, `Read`, `Edit`, `Write`, `Grep`, `Glob`, `WebFetch`, `WebSearch`, `Agent`, `mcp__iris__*` 등 — `src/agent/cli-approve.ts:36-55`).
  - `codex` (`src/agent/cli-turn.ts:292-309`): `item.completed` 때 `bash` · `edit_file` 호출마다 `assistant([tool_use])` + `user([tool_result])` 쌍을 저장(`thinking` 없음).
  - `agy` (`src/agent/cli-turn.ts:314-356`): `tool_call` 때 `onEvent({ type: 'tool_start', id, name, summary })`만 먼저 보내고(346행), 완료·실패 시 `assistant([tool_use])` + `user([tool_result])` 쌍을 저장한다(352–354행, `thinking` 없음).
- **도는 중 실시간 이벤트**:
  - `src/server/server.ts:651-667`: `/api/sessions/:id/stream`은 `text` · `assistant`뿐 아니라 `tool_start`(`id` · `name` · `summary`) · `tool_end` · `status`도 그대로 보낸다.
  - `web/src/pages/Chat.tsx:686-701`: 현재 `Conversation`은 `text`만 `live`에 쌓고, 나머지 이벤트는 `detail.reload()`만 부른다(`tool_start`의 `summary`를 쓰지 않음).
  - `web/src/pages/Board.tsx:240-256`과 `src/server/server.ts:673-685`: 보드는 `/api/board/stream`으로 `text` 외에는 `{ type }`만 받아 `notifySession(sid)`로 다시 읽는다.
- **공유 범위**: `Transcript`는 `SessionBody`(`web/src/pages/Chat.tsx:398-458`) 안에서만 쓰이고, `SessionBody`는 한 대화 보기(`Chat.tsx:854`)와 대화 보드(`web/src/pages/Board.tsx:154`)가 같이 쓴다. 승인/질문 카드(`d.inbox`, `Chat.tsx:440-449`)는 `Transcript` 바깥의 `SessionBody`에 늘 펼친 `Banner`로 따로 있다.
- **Astryx 부품 및 순수 모듈 시험 규칙**:
  - `@astryxdesign/core/Collapsible`은 `defaultIsOpen` · `isOpen` · `onOpenChange` · `chevronPosition`을 지원하며 중첩 `Collapsible`을 공식 지원한다. `web/src/pages/Inbox.tsx:110-124`의 `Prose`는 `VStack` + `Text display="block" wordBreak="break-word"`로 줄바꿈을 그린다.
  - 웹 순수 모듈 시험: `test/chat-settings-row.test.ts:4`, `test/session-list.test.ts:5`처럼 `test/*.test.ts`에서 `../web/src/<모듈>.ts`를 직접 임포트해 `node --test`로 돌린다. 루트 `tsconfig.json`은 `"include": ["src", "test"]`, `"types": ["node"]`(DOM lib 없음), `"erasableSyntaxOnly": true`, `"verbatimModuleSyntax": true`이므로 순수 모듈에는 React나 DOM 전역 타입을 쓰지 않는다.

## 고칠 것
1. **순수 묶기 모듈 추가 — `web/src/transcriptGroups.ts` (새 파일)**
   - React · DOM 타입에 의존하지 않는 순수 TypeScript 모듈로, `src/core/transcript-export.ts`의 `splitUserText`를 재사용해 "화면에 보이지 않는 `tool_result` 전용 사용자 메시지"를 `Chat.tsx`와 같은 기준으로 판정한다.
   - **`toolCallHead(use)`**: 도구 호출 한 줄 제목을 만든다. `bash` · `Bash`는 `$ ${command}`, 그 밖은 `${name} ${file_path ?? path ?? AbsolutePath ?? TargetFile ?? Path ?? pattern ?? query ?? url ?? title ?? name ?? changes요약}`(공백 정리 · 160자 제한). 기존 `Chat.tsx:58` 동작을 포괄한다.
   - **`toolCategory(name)`**: 도구 이름을 `읽기` · `수정` · `명령` · `웹` · `기타` 다섯 갈래로 나눈다(네 실행기의 도구 이름 모두 대응: 예 `read_file`/`Read`/`Grep`/`Glob`/`list_files`/`search`/`view_image`/`recall`/`load_skill`/`LS`/`NotebookRead`/`view_file*`/`find_by_name`/`grep_search`/`list_dir` → `읽기`, `write_file`/`edit_file`/`Write`/`Edit`/`MultiEdit`/`NotebookEdit`/`write_to_file`/`replace_file_content`/`multi_replace_file_content` → `수정`, `bash`/`Bash`/`process`/`run_command` → `명령`, `web_fetch`/`web_search`/`WebFetch`/`WebSearch`/`read_url_content`/`search_web` → `웹`, 나머지 → `기타`).
   - **`thinkingPreview(text, max = 120)`**: 추론 글의 공백을 한 줄로 정리해 앞 `max`자(잘리면 `…`)를 돌려준다.
   - **`buildTranscriptItems(messages, results, opts)`**:
     - `opts`: `{ carry?: { from_session?: unknown } | null; sessionStatus?: string }`
     - `messages`를 순서대로 훑어 화면 항목 배열을 만든다:
       - `setting` · `handover` · 화면에 보이는 `user` 메시지(말풍선 · "에이전트가 연 이미지" · `summary` · `RELAY_HEADS` · `split_nudge` · `[하네스]`)는 진행 중인 활동 버퍼를 닫고 `{ kind: 'message', key, message }`로 내보낸다.
       - **`tool_result`만 든(화면에 보이지 않는) `user` 메시지는 건너뛰되, 진행 중인 활동 버퍼를 끊지 않는다.**
       - `assistant` 메시지는 블록을 순서대로 훑는다:
         - `tool_use` → 활동 버퍼에 `{ kind: 'tool_use', key, use, result }` 추가.
         - `thinking`(공백 빼고 비지 않은 문자열) → 활동 버퍼에 `{ kind: 'thinking', key, text }` 추가.
         - `text`(비지 않은 문자열) → 활동 버퍼를 닫고 `{ kind: 'text', key, text, copySource? }` 내보낸다. 그 메시지의 `answer`가 공백 빼고 비지 않으면, 해당 메시지의 **마지막 비지 않은 `text` 블록**에 `copySource: answer`를 붙여 답 복사 원문과 위치가 유지되면서 뒤따르는 도구 묶음이 끊기지 않게 한다.
         - 메시지에 `m.media?.length`나 `m.meta?.stop === 'refusal'`이 있으면 메시지 끝에서 활동 버퍼를 닫고 `{ kind: 'assistant_tail', key, message }`를 내보낸다(미디어 미리보기 · 거절 배지가 접힌 묶음에 묻히지 않게).
     - 활동 버퍼를 닫을 때의 규칙(안정적인 `key`는 버퍼의 첫 항목 메시지 ID + 블록 인덱스로 만들어, 도는 중에 뒤에 호출이 더 붙어도 사용자가 펼쳐 둔 묶음이 다시 접히지 않게 한다):
       - **도구 1개뿐이고 추론 0개**: `{ kind: 'tool', key, use, result }` — 겉접기를 한 겹 더 씌우지 않고 바로 `ToolCall` 한 줄로 그린다.
       - **도구 0개이고 추론 1개 이상**: `{ kind: 'thinking', key, blocks: string[] }` — 요약 줄은 `추론`(1건) 또는 `추론 N건`.
       - **그 밖(도구 2개 이상, 또는 도구와 추론이 섞임)**: `{ kind: 'activity', key, entries, toolCount, thinkingCount, errorCount, pendingTool, status, summary }`:
         - `pendingTool`: 버퍼 안에서 `!result`인 마지막 `tool_use`(있으면 그 `toolCallHead`).
         - `status`: `pendingTool`이 있고 `sessionStatus === 'waiting_approval'`이면 `'waiting_approval'`, `pendingTool`이 있고 `sessionStatus === 'running'`이면 `'running'`, 그 밖에 `errorCount > 0`이면 `'error'`, 아니면 `pendingTool`이 남아 있으면 `'pending'`, 모두 완료됐으면 `'done'`.
         - `summary` 문자열 규칙(좁은 390폭에서 잘려도 핵심 상태가 앞에 오게):
           - `status === 'waiting_approval'`: `승인 대기${toolCount > 1 ? ` (${toolCount}번째)` : ''} — ${pendingTool}`
           - `status === 'running'`: `실행 중${toolCount > 1 ? ` (${toolCount}번째)` : ''} — ${pendingTool}`
           - 그 밖(완료/실패): `도구 ${toolCount}번${errorCount > 0 ? ` (실패 ${errorCount})` : ''}${thinkingCount > 0 ? ` · 추론 ${thinkingCount}` : ''} — ${카테고리별 건수(' · '로 연결, 0인 갈래는 생략)}` (예: `도구 7번 (실패 1) — 읽기 4 · 명령 2 · 기타 1`).
2. **대화 화면에 연결 — `web/src/pages/Chat.tsx`**
   - `ToolCall`: `head` 계산을 `toolCallHead(use)`로 바꾼다. 입력 `CodeBlock`은 `use.name !== 'bash' && use.name !== 'Bash'`일 때 보이되, `bash`/`Bash` 명령이 160자를 넘거나 여러 줄이면 명령 원문도 펼쳤을 때 보이게 해 잃는 정보가 없게 한다.
   - `ThinkingBody`(내부 작은 부품): `Prose`와 같은 방식으로 `VStack` + `<Text type="supporting" color="secondary" display="block" wordBreak="break-word">`로 **전문**(400자 자름 제거)을 그린다.
   - `ThinkingGroup`(단독 추론 항목): `<Collapsible defaultIsOpen={false} chevronPosition="start">` — 트리거는 `<Text type="supporting" color="secondary" maxLines={1}>{label}</Text>`, 펼치면 각 추론 블록의 전문을 `ThinkingBody`로 그린다.
   - `ActivityGroup`(도구·추론 묶음 항목): `<Collapsible defaultIsOpen={false} chevronPosition="start">` — 트리거는 `<HStack gap={2} vAlign="center">` 안에 `<StatusDot>`(`waiting_approval` → `warning`, `running` → `accent` + `isPulsing`, `error` → `error`, `pending` → `neutral`, `done` → `success`) + `<Text type="supporting" color={status === 'error' ? 'error' : 'secondary'} maxLines={1}>{item.summary}</Text>`. 펼치면 `VStack gap={1}` 안에 `item.entries`를 원래 순서대로 그린다(`tool_use`는 `<ToolCall>`, `thinking`은 중첩 `<Collapsible defaultIsOpen={false} chevronPosition="start" trigger={<Text type="supporting" color="secondary" maxLines={1}>{`추론 — ${thinkingPreview(e.text)}`}</Text>}>`로 전문 표시).
   - `Transcript`: `buildTranscriptItems(messages, results, { carry: detail.state?.carry, sessionStatus: detail.status })` 결과를 순회해 `message`(기존 분기 그대로), `text`(`CopyableMarkdown` + `copySource`가 있으면 `CopyMenu`), `assistant_tail`(`MediaList` + `refusal` 배지), `tool`(`ToolCall`), `thinking`(`ThinkingGroup`), `activity`(`ActivityGroup`)를 그린다.
   - **도는 중 보조 한 줄(`liveTool`, `Conversation` SSE)**: `Chat.tsx`의 `Conversation`에서 `/api/sessions/${id}/stream`의 `tool_start`(`id`, `summary`)를 `liveTool` 상태에 담고 `tool_end` · `assistant` · `text` · `d.status !== 'running'`에서 비운다. `SessionBody` → `Transcript`에 선택 prop `liveTool`로 넘겨, DB `messages`에 같은 `id`의 `tool_use`가 아직 없을 때(`agy` 등)만 `live` 마크다운 위에 `<HStack gap={2} vAlign="center"><StatusDot variant="accent" label="실행 중" isPulsing /><Text type="code" maxLines={1}>{liveTool.summary}</Text></HStack>` 한 줄을 그린다.
   - Astryx 부품과 토큰만 쓴다(날 `<div>` · 손으로 적은 색 · px 금지). 모든 트리거 줄은 `maxLines={1}`로 390폭에서 가로 넘침이 없게 한다.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- **메시지를 넘어 묶기**: 네 실행기 모두 도구 단계마다 `assistant(tool_use)` + `user(tool_result)` 메시지가 새로 쌓이므로, 메시지 안 블록만 묶으면 여전히 도구 줄이 수십 줄 남는다. 화면 출력이 없는 `tool_result` 전용 `user` 메시지를 넘어 잇단 도구·추론을 한 묶음으로 합친다.
- **도구 1개뿐인 구간은 겉묶음 생략**: 추론 없이 `tool_use` 1개만 있으면 `ToolCall` 자체가 이미 한 줄 접기이므로 두 번 클릭하지 않도록 `ToolCall`을 바로 그린다.
- **단독 추론과 묶음 안 추론의 기본 표시**: "접어도 잃는 정보가 없어야 한다"에 따라 추론을 숨겨 버리지 않고, 단독 추론은 `추론`(또는 `추론 N건`) 한 줄 접기, 도구 사이에 낀 추론은 활동 묶음 안의 한 줄 접기로 두고 펼치면 400자 자름 없이 전문을 보인다.
- **요약 줄 모양**: 390폭에서 잘려도 핵심이 보이도록 `실행 중` · `승인 대기` · `(실패 N)`을 요약 줄 앞쪽에 둔다. 도구 갈래는 네 실행기 이름 차이를 흡수하는 다섯 갈래(`읽기` · `수정` · `명령` · `웹` · `기타`)로 센다.
- **작업 나누기**: 묶어 접기 + 추론 접기를 이 작업(V1)으로 끝내고, 보기 방식 셋(기본 / 추론 보기 / 자세히) 메뉴와 브라우저 저장은 다음 작업(V2)으로 나눈다.
- **`agy` 등 DB 저장 전 도는 중 한 줄**: 서버를 바꾸지 않고 이미 `/api/sessions/:id/stream`으로 오는 `tool_start` 이벤트를 `Conversation`에서 활용한다(중복 `id`는 생략).

## 하지 않을 것
- 저장된 메시지 · 블록 모양, DB, 서버(`src/server/`), 코어(`src/core/`), 실행기(`src/agent/`), CLI(`src/cli/`)를 바꾸지 않는다.
- 답 복사(`CopyMenu` 원문) · 내보내기(`src/core/transcript-export.ts`, `web/src/copy.tsx`, `iris session export`) 결과를 바꾸지 않는다.
- 사용자 말풍선 · 설정 기록 줄 · 이어 온 대화 줄 · 승인 물음(`d.inbox`)을 바꾸거나 접지 않는다.
- 보기 방식 전환 메뉴(기본 / 추론 보기 / 자세히) · `localStorage` 저장 · `web/src/pages/Board.tsx`는 이번 작업에서 손대지 않는다(V2 범위).
- 같은 때 큐에서 도는 다른 작업의 파일(`web/src/chatSettings.ts` · `web/src/pages/Accounts.tsx` · `src/cli/main.ts` · `src/cli/extra.ts`)을 고치지 않는다.
- `docs/working-rules.md` · `docs/tasks/_common.md`(보호 경로)를 고치지 않는다.
- 새 npm 패키지를 더하지 않는다. 날 `<div>` · 손으로 적은 색 · px를 새로 넣지 않는다.
- 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다. 범위 밖 다듬기를 하지 않는다.
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 넣지 않으며, 토큰 · 메일 주소를 화면 · 로그에 싣지 않는다.

## 테스트 (먼저 실패를 본다)
`test/transcript-groups.test.ts`(새 파일)에서 `../web/src/transcriptGroups.ts`를 직접 임포트해 시험한다(먼저 실패를 확인한 뒤 구현).
- **메시지를 넘어 묶기**: `assistant(tool_use)` → `user(tool_result)` → `assistant(tool_use)` → `user(tool_result)` → `assistant(text)`가 `[activity(toolCount=2), text]`로 합쳐진다.
- **경계에서 끊기**: 사이에 사용자 말풍선 · "에이전트가 연 이미지"(`!text && image`) · `setting` · `handover` · `summary` · `split_nudge` · `[하네스]` · `assistant` 글 블록 · `m.media` · `refusal`이 오면 묶음이 끊긴다.
- **도구 1개 + 추론 없음**: 겉묶음 없이 `{ kind: 'tool' }` 1건으로 나온다.
- **단독 추론**: `assistant([thinking, text])`는 `[thinking(blocks.length=1), text]`가 되고 전문(400자 넘어도 잘리지 않음)을 그대로 들고 있다. 공백뿐인 `thinking`은 무시한다.
- **도구와 추론 섞임**: `[thinking, tool_use]` → `user(tool_result)` → `[thinking, tool_use, text]`가 `[activity(toolCount=2, thinkingCount=2, entries 순서 유지), text(copySource 포함)]`로 합쳐진다.
- **답 복사 원문 유지**: `assistant([text1, tool_use, text2])`에서 `text2`에 붙는 `copySource`가 `text1 + '\n\n' + text2`로 기존과 같다. `assistant([text1, tool_use])` 뒤 이어지는 `assistant([tool_use])`는 `text1`에 `copySource`가 붙고 뒤의 두 `tool_use`가 한 `activity`로 합쳐진다.
- **요약 줄 · 상태**:
  - 네 실행기 도구 이름(`read_file` · `Read` · `Grep` · `write_file` · `Edit` · `edit_file` · `bash` · `Bash` · `run_command` · `WebSearch` · `delegate` 등)의 `toolCategory`와 `toolCallHead` 확인.
  - 실패 포함 시 `status === 'error'`, `errorCount === 1`, `summary`에 `(실패 1)`과 갈래별 건수가 들어간다.
  - 결과 없는 `tool_use`가 있고 `sessionStatus === 'running'`이면 `status === 'running'`, `summary`에 `실행 중`과 진행 중 도구 제목이 들어간다. `sessionStatus === 'waiting_approval'`이면 `status === 'waiting_approval'`, `summary`에 `승인 대기`가 들어간다.
  - 도는 중 묶음 뒤에 호출이 늘어나도 묶음의 `key`가 바뀌지 않는다.
- **돌리기**: 먼저 `node --test test/transcript-groups.test.ts`로 실패를 확인하고, 구현 뒤 `node --test test/transcript-groups.test.ts test/transcript-export.test.ts test/copy-format.test.ts`, `npm run typecheck`, `npm run build:web`. 끝내기 전에 `npm test`와 `CLAUDECODE=1 npm test`를 각 한 번씩 모두 통과시킨다.

## 끝난 상태 (작업자가 스스로 확인)
- `test/transcript-groups.test.ts`가 고치기 전에 떨어졌고 지금 통과한다.
- `npm run typecheck`, `npm run build:web`, `npm test`, `CLAUDECODE=1 npm test`가 모두 통과한다.
- 바뀐 파일은 `web/src/transcriptGroups.ts`, `web/src/pages/Chat.tsx`, `test/transcript-groups.test.ts`, 이 지시서 사본(`docs/tasks/v1-transcript-collapse.md`) 4개뿐이다. 서버 · 코어 · CLI · 보호 경로 · 충돌 금지 파일은 바뀌지 않았다.
- `web/src/pages/Chat.tsx`에서 `String(b.thinking).slice(0, 400)`이 사라졌고, 날 `<div>` · 인라인 색 · px를 새로 넣지 않았다.

## 보고에 적을 것
- 먼저 떨어진 시험 이름, 돌린 명령과 통과 수(`npm run typecheck` · `npm run build:web` · `npm test` · `CLAUDECODE=1 npm test`).
- 바뀐 파일 목록과 요약 줄 예시(완료 · 실패 · 실행 중 · 승인 대기 · 단독 추론).
- 390폭에서 넘침이 없는지 확인한 근거(부품 · `maxLines` 구성 또는 직접 확인 결과).
