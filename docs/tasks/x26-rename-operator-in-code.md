# [개선] 글쓴이 이름 "운영자"를 "에이전트"로 바꾸기 (코드 · 화면 · README)

## 왜 (사용자가 정한 것, 2026-12-04)
사용자가 정했다: "운영자"라는 낱말이 모호하므로 **"에이전트"** 로 부른다. 바로 앞 작업(`docs/tasks/x21-note-author.md`, 커밋 `29a796c`)이 메모 · 추가 지시의 글쓴이를 "사용자 / 운영자"로 가려 싣게 만들었다. 이 작업은 **그 기능의 이름만** 바꾼다. 동작은 바꾸지 않는다.

여기서 에이전트는 **사용자를 대신해 CLI로 Iris를 부리는 AI**다. 이 작업의 작업자 · 검토자, Iris 안의 대화 에이전트가 아니다.

## 먼저 읽을 것
- `git show 29a796c --stat`과 그 변경 전체. `git grep -n -i "operator\|운영자" -- src web/src README.md test`로 바꿀 곳을 모두 찾는다(지금 약 170곳: `src/core/decisions.ts`, `src/core/tasks.ts`, `src/cli/main.ts`, `src/engine/prompt.ts`, `src/engine/engine.ts`, `web/src/pages/Tasks.tsx`, `web/src/pages/Inbox.tsx`, `README.md`, `test/note-author.test.ts`).
- `agent:`로 시작하는 기존 글쓴이 값이 쓰이는 곳(`src/agent/loop.ts`, `src/agent/harness-ops.ts`, `src/core/handoff.ts`, `src/connect/agent-mail.ts`) — 이것은 Iris 안의 에이전트이고 이 작업이 건드리지 않는 것이다.

## 바꿀 것
1. **보이는 글**(지시문의 절 제목 · 고정 글 · 피드백 머리, CLI 출력 · 도움말, 웹의 꼬리표, README, 오류 글): "운영자" → "에이전트". 예: `## 에이전트 의견 (사용자 결정이 아님)`, `에이전트 의견(사용자 결정 아님): `, `[에이전트]`.
   - 지시문의 고정 글과 README · CLI 도움말에는 뜻을 한 번 붙인다: "에이전트(사용자를 대신해 CLI로 Iris를 부리는 AI — 이 작업의 작업자 · 검토자, Iris 안의 대화 에이전트가 아니다)". 작업자 · 검토자가 자기 자신을 가리키는 말로 읽지 않게 하려는 것이다.
2. **명령**: `--as <user|agent>`, `IRIS_ACTOR=user|agent`. `operator`는 받지 않는다(오류 글에 `agent`를 쓰라고 적는다). 이 기능은 오늘 반영됐고 아직 쓰인 적이 없다.
3. **저장하는 글쓴이 값**: `operator:cli` → `ext-agent:cli`. **`agent:`로 시작하게 만들지 않는다** — `agent:<프로필>`은 Iris 안의 에이전트가 쓰는 값이고, 그 글은 지금처럼 "에이전트 의견" 절에도 "사용자 추가 지시"에도 "사용자가 정한 것"에도 실리지 않아야 한다.
   - 글쓴이를 가리는 함수(`noteAuthor`)는 `ext-agent:`로 시작하면 에이전트로 본다. 혹시 저장돼 있을 `operator:`로 시작하는 값도 에이전트로 본다(데이터를 고쳐 쓰지 않는다).
4. **예전 글의 머리표**: 글이 `[운영자]` 또는 `[에이전트]`로 시작하면 에이전트 글로 본다(지금은 `[운영자]`만 본다). 저장된 글은 고치지 않는다.
5. **코드 안의 이름**(상수 · 함수 · 타입 · API 칸): `OPERATOR_*` → `AGENT_NOTE_*`, `operatorDecisions` → `agentNoteDecisions`, `operatorChunk` → `agentNoteChunk`, `NoteAuthor`의 `'operator'` → `'agent'`, 작업 상세 API의 `operator_notes` → `agent_notes`처럼 한 가지 규칙으로 바꾼다. 이름은 정해도 되지만 `agent`만 덩그러니 쓰지 말고 "메모의 글쓴이"임이 드러나게 한다(이미 있는 에이전트 관련 이름과 헷갈리지 않게). 바꾼 이름 표를 보고에 적는다.
6. `test/note-author.test.ts`를 새 이름 · 새 값으로 고친다. 단언의 뜻은 바꾸지 않는다.

## 지킬 것
- 동작을 바꾸지 않는다: 어떤 글이 어느 절에 실리는지, 검토자가 사용자 결정만 존중하는 것, 감독(`supervisor:`) 글 처리, 확인함 선택지.
- 이 기능 밖의 "에이전트" · `agent` 이름은 건드리지 않는다.
- 문서(`docs/working-rules.md`, `docs/HANDOFF.md`, `docs/handoff/index.html`, `docs/tasks/`)는 고치지 않는다. 문서의 낱말은 다른 작업이 바꾼다.
- DB 마이그레이션을 더하지 않는다.

## 하지 않을 것
- `operator`를 받는 옛 이름을 호환용으로 남기지 않는다(3번의 저장된 값 읽기만 빼고).
- 글쓴이 확인(인증) 장치를 만들지 않는다 — 꼬리표라는 알려진 한계는 그대로 README에 둔다(낱말만 바꾼다).

## 테스트 (필수 — 먼저 실패를 본다)
- `iris task say <id> "…" --as agent`(그리고 `IRIS_ACTOR=agent`) → `comments.author`가 `ext-agent:cli`. `--as operator` → 오류.
- `agent:<프로필>`이 쓴 코멘트는 "에이전트 의견" · "사용자 추가 지시" · "사용자가 정한 것" 어디에도 실리지 않는다(새 테스트 — 이름이 같아져서 섞이면 떨어지게).
- 저장된 `operator:cli` 글과 `[운영자]` · `[에이전트]`로 시작하는 `user:cli` 글 → 모두 "에이전트 의견" 절로.
- 기존 `test/note-author.test.ts`의 모든 경우가 새 이름으로 통과한다.
- `git grep -n -i "운영자" -- src web/src README.md`의 결과가 4번의 `[운영자]` 머리표를 읽는 곳뿐이다. `git grep -n "operator" -- src web/src README.md`는 3번의 옛 값 읽기와 2번의 오류 글뿐이다. 남은 줄을 보고에 그대로 적는다.
- 웹을 고쳤으므로 `npm run build:web`.
