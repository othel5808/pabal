# 작업 t_054ydxx3: [화면] 대화 보기 방식 셋(기본 / 추론 보기 / 자세히) 선택과 브라우저 기억

## 무슨 일 (2026-12-04)
선행 작업 V1(`docs/tasks/v1-transcript-collapse.md` — **반드시 V1이 반영된 뒤 진행**)으로 대화 화면의 도구 호출과 추론이 기본으로 접혀 보이게 된다. 하지만 작업 중 추론 요약을 계속 따라 보고 싶거나, 도구 입력·결과를 전부 펼친 채 디버깅하고 싶을 때마다 묶음과 호출을 하나씩 눌러 열어야 한다.

이 작업은 Claude Code 데스크톱 앱의 "Transcript view"와 같이 세 가지 대화 보기 방식(**기본** / **추론 보기** / **자세히**)을 제목 줄 메뉴에서 바꿀 수 있게 하고, 고른 방식을 브라우저에 저장해 사용자 전체(한 대화 보기와 대화 보드의 모든 창)에 즉시 적용한다.

## 사용자가 정한 것
> "채팅 로그가 보이는 방식도 조금 불편한데, 클로드 코드에서 지금 보이는 것처럼 툴 사용이나 추론 등의 내용은 접기로 보여줬으면 좋겠어. claude code 인터페이스처럼. 어떤 기능을 말하는지 모르겠으면 스샷을 찾아서 참고해줘."

## 확인한 사실 (`planner-next` `ad7da7d` + 선행 V1)
- **브라우저 저장 기존 방식** (`web/src/api.ts:244-260, 311-338`): `localStorage`에 `iris.*` 키(`iris.board`, `iris.chat`)로 저장하며, `try { ... } catch { ... }`로 감싸 저장소를 못 쓰는 브라우저에서도 죽지 않게 한다.
- **한 대화 보기 제목 줄** (`web/src/pages/Chat.tsx:824-849`): `LayoutHeader` 안에 제목/부제(`StackItem size="fill"`), 상태(`StatusDot` + 글자), "대화 내보내기" `IconButton`(843행), "보드에 올리기" `IconButton`(844행)이 나란히 놓인다.
- **대화 보드 제목 줄** (`web/src/pages/Board.tsx:375-386`): `BoardPage`의 `LayoutHeader` 안에 제목/요약(`StackItem size="fill"`), `나란히 보기`, 좁은 화면의 `한 대화 보기`, `비우기` 단추가 놓인다. 각 창(`Pane`, `Board.tsx:154`)은 `SessionBody`를 통해 `Transcript`를 그린다.
- **Astryx 라디오 메뉴 부품과 아이콘**:
  - `@astryxdesign/core/DropdownMenu`는 `DropdownMenu`, `DropdownMenuRadioGroup`(`value`, `onChange`, `label`), `DropdownMenuRadioItem`(`value`, `label`, `description`)을 내보낸다. `web/src/copy.tsx:83-87`과 `web/src/sessionMenu.tsx:21-40`이 `DropdownMenu` + `renderTrigger` + `alignment="end"` 패턴을 이미 쓴다.
  - `@heroicons/react/24/outline`에 `AdjustmentsHorizontalIcon`이 들어 있다.
- **선행 V1의 구조**: `web/src/transcriptGroups.ts`가 `buildTranscriptItems`로 `tool` · `thinking` · `activity` 항목을 만들고, `web/src/pages/Chat.tsx`의 `Transcript`가 `ToolCall` · `ThinkingGroup` · `ActivityGroup`(`Collapsible` 기반)으로 그린다.
- **루트 `tsconfig.json`**: `"include": ["src", "test"]`, `"types": ["node"]`(DOM lib 없음). 따라서 `test/*.test.ts`에서 임포트하는 `web/src/*.ts` 순수 모듈은 DOM의 `Storage` 전역 타입에 직접 의존하면 안 된다.

## 고칠 것
1. **순수 보기 방식 모듈 추가 — `web/src/transcriptView.ts` (새 파일)**
   - React · DOM 전역 타입에 의존하지 않는 순수 TypeScript 모듈로 만든다.
   - `export type TranscriptView = 'normal' | 'thinking' | 'verbose';`
   - `export const TRANSCRIPT_VIEW_KEY = 'iris.transcriptView';`
   - `export const TRANSCRIPT_VIEWS`: 세 항목의 `value` · `label` · `description` 목록:
     - `normal`: 이름 `기본`, 설명 `도구 호출과 추론을 한 줄로 접어 봅니다`
     - `thinking`: 이름 `추론 보기`, 설명 `도구 호출은 접어 두고 추론 요약을 함께 봅니다`
     - `verbose`: 이름 `자세히`, 설명 `도구 호출의 입력 · 결과와 추론을 모두 펼쳐 봅니다`
   - `parseTranscriptView(raw: unknown): TranscriptView`: `'normal' | 'thinking' | 'verbose'`만 그대로 돌려주고 그 밖의 값(`null` · 빈 글 · 모르는 값)은 `'normal'`.
   - `export interface ViewStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }`: DOM `Storage` 대신 이 최소 인터페이스를 써서 루트 `tsc --noEmit`에서도 통과하게 한다.
   - `readTranscriptView(storage?: ViewStorage | null): TranscriptView` · `writeTranscriptView(view: TranscriptView, storage?: ViewStorage | null): void`: `try/catch`로 감싸 예외를 삼킨다.
   - **`transcriptViewRules(view: TranscriptView)`**: 각 보기 방식의 표시 규칙을 순수 객체로 돌려준다:
     - `normal`: `{ activityOpen: false, toolOpen: false, thinkingOpen: false, showThinkingSummary: false }`
     - `thinking`: `{ activityOpen: false, toolOpen: false, thinkingOpen: true, showThinkingSummary: true }`
     - `verbose`: `{ activityOpen: true, toolOpen: true, thinkingOpen: true, showThinkingSummary: false }`
   - **`activityThinkingSummary(entries)`**: `thinking` 보기에서 접힌 도구 묶음 아래 보여 줄 추론 요약 문자열을 만든다(묶음 안 `thinking` 항목들의 글을 공백 정리해 마지막(또는 이어 붙인) 요약을 돌려주며, 추론이 없으면 `null`).
2. **보기 방식 스토어 · 메뉴 · `Transcript` 연결 — `web/src/pages/Chat.tsx`**
   - 모듈 수준의 작은 구독 스토어(`useSyncExternalStore`)를 두고 `readTranscriptView` / `writeTranscriptView`(인자로 `typeof localStorage !== 'undefined' ? localStorage : null`)로 초기화·저장한다. 다른 탭에서 바뀐 경우를 위해 `window` `storage` 이벤트(`e.key === TRANSCRIPT_VIEW_KEY`)도 반영하면 더 좋다.
   - **`TranscriptViewMenu`** (export): `DropdownMenu` + `DropdownMenuRadioGroup(label="대화 보기")` + `DropdownMenuRadioItem` 3개로 구성한다. 트리거는 `<IconButton {...props} label="대화 보기" tooltip={`대화 보기: ${current.label}`} variant="ghost" icon={<Icon icon={AdjustmentsHorizontalIcon} size="sm" />} />` (`size` prop 선택 가능).
   - **`Conversation` 헤더** (`Chat.tsx:843-845` 부근): "대화 내보내기" · "보드에 올리기" `IconButton` 옆에 `<TranscriptViewMenu />`를 둔다.
   - **`Transcript` · `ActivityGroup` · `ThinkingGroup` · `ToolCall`**:
     - `Transcript`가 `useTranscriptView()`와 `transcriptViewRules(view)`를 읽어 각 `Collapsible`에 전달한다.
     - 보기 방식을 바꿀 때 이미 그려진 `Collapsible`들이 즉시 새 기본 열림/닫힘 상태로 바뀌도록 `Collapsible`의 `key`에 `view`를 포함하고(`key={`${view}:${item.key}`}`), `defaultIsOpen`에 규칙 값을 넘긴다 — 전환 뒤에는 사용자가 개별 접기를 마음대로 열고 닫을 수 있다.
     - `rules.showThinkingSummary`가 참이고 활동 묶음에 추론이 있으면(`activityThinkingSummary(item.entries)`가 비지 않음), 접힌 `ActivityGroup` 바로 아래(또는 묶음이 닫혀 있을 때만 보이게 작은 상태로 관리)에 `<Text type="supporting" color="secondary" maxLines={3}>{summary}</Text>`를 보여 주어 `thinking` 보기에서 묶음을 열지 않고도 추론 요약을 읽을 수 있게 한다(묶음을 직접 펼치면 안쪽 추론이 이미 열려 있으므로 중복 요약은 감춘다).
3. **대화 보드 헤더에 메뉴 배치 — `web/src/pages/Board.tsx`**
   - `Chat.tsx`에서 `TranscriptViewMenu`를 가져와 `BoardPage`의 `LayoutHeader`(`Board.tsx:382-386`의 동작 단추 줄)에 하나만 둔다(각 `Pane`마다 되풀이하지 않는다). 같은 스토어를 쓰므로 보드의 모든 창이 즉시 같이 바뀐다.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- **보기 방식 이름과 키**: Claude Code의 `normal` · `thinking` · `verbose`를 코드 값으로 그대로 쓰고, 화면 이름은 Iris 말투에 맞춰 `기본` · `추론 보기` · `자세히`로 한다. 저장 키는 기존 `iris.board` · `iris.chat` 규칙을 따라 `iris.transcriptView`로 한다.
- **저장 자리와 범위**: 서버 DB 설정이 아니라 브라우저 `localStorage`에 사용자 전체(대화마다가 아님)로 저장한다 — 기기·화면 크기마다 원하는 밀도가 다를 수 있고 서버 API를 바꿀 필요가 없다.
- **메뉴 자리**: 한 대화 보기에서는 제목 줄 오른쪽 아이콘 단추 줄(내보내기 · 보드에 올리기 옆)에, 대화 보드에서는 보드 전체 헤더에 하나만 둔다. 아이콘 단추 하나라 390폭에서도 넘치지 않는다.
- **`thinking` 보기의 동작**: 도구 묶음은 접힌 채 유지해 도구 줄로 화면이 덮이는 것을 막으면서, 단독 추론은 펼치고 도구 묶음 안 추론은 접힌 묶음 아래 3줄 요약으로 드러낸다(묶음을 펼치면 중복 요약을 숨기고 안쪽 추론 전문을 펼쳐 보인다).
- **전환 시 개별 조작 유지**: `Collapsible`을 완전 제어로 묶지 않고 `key`에 `view`를 실어 `defaultIsOpen`만 다시 맞추므로, 보기 방식을 바꾼 뒤에도 사용자가 원하는 묶음·호출 하나만 따로 열거나 접을 수 있다.

## 하지 않을 것
- V1이 반영되기 전에 이 작업을 진행하지 않는다(V1과 `web/src/pages/Chat.tsx`를 함께 고친다).
- 저장된 메시지 · 블록 모양, DB, 서버(`src/server/`), 코어(`src/core/`), 실행기(`src/agent/`), CLI(`src/cli/`), `web/src/api.ts`를 바꾸지 않는다.
- 답 복사 · 내보내기(`iris session export`, `src/core/transcript-export.ts`, `web/src/copy.tsx`) 결과를 바꾸지 않는다.
- 사용자 말풍선 · 설정 기록 줄 · 이어 온 대화 줄 · 승인 물음(`d.inbox`)을 바꾸지 않는다.
- 같은 때 큐에서 도는 다른 작업의 파일(`web/src/chatSettings.ts` · `web/src/pages/Accounts.tsx` · `src/cli/main.ts` · `src/cli/extra.ts`)을 고치지 않는다.
- `docs/working-rules.md` · `docs/tasks/_common.md`(보호 경로)를 고치지 않는다.
- 새 npm 패키지를 더하지 않는다. 날 `<div>` · 손으로 적은 색 · px를 새로 넣지 않는다.
- 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다. 범위 밖 다듬기를 하지 않는다.
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 넣지 않으며, 토큰 · 메일 주소를 화면 · 로그에 싣지 않는다.

## 테스트 (먼저 실패를 본다)
`test/transcript-view.test.ts`(새 파일)에서 `../web/src/transcriptView.ts`를 직접 임포트해 시험한다(먼저 실패를 확인한 뒤 구현).
- **`parseTranscriptView`**: `'normal'` · `'thinking'` · `'verbose'`는 그대로, `null` · `undefined` · `''` · `'all'` · 숫자는 `'normal'`.
- **`readTranscriptView` / `writeTranscriptView`**:
  - 가짜 `ViewStorage`(메모리 Map)에 쓰고 읽으면 같은 값이 돌아온다.
  - 저장소가 `null`이거나 `getItem`/`setItem`이 예외를 던져도 죽지 않고 `'normal'`을 돌려준다.
  - 저장소에 깨진 값이 들어 있으면 `'normal'`.
- **`transcriptViewRules`**:
  - `normal`: 모두 `false`.
  - `thinking`: `activityOpen: false`, `toolOpen: false`, `thinkingOpen: true`, `showThinkingSummary: true`.
  - `verbose`: `activityOpen: true`, `toolOpen: true`, `thinkingOpen: true`, `showThinkingSummary: false`.
- **`activityThinkingSummary`**: 추론 항목이 없으면 `null`, 추론이 하나 이상이면 공백이 정리된 요약 글(마지막 추론 우선 또는 합친 글)을 돌려준다.
- **`TRANSCRIPT_VIEWS`**: 세 항목(`normal` · `thinking` · `verbose`) 모두 비지 않은 `label`과 `description`을 가진다.
- **돌리기**: 먼저 `node --test test/transcript-view.test.ts`로 실패를 확인하고, 구현 뒤 `node --test test/transcript-view.test.ts test/transcript-groups.test.ts`, `npm run typecheck`, `npm run build:web`. 끝내기 전에 `npm test`와 `CLAUDECODE=1 npm test`를 각 한 번씩 모두 통과시킨다.

## 끝난 상태 (작업자가 스스로 확인)
- `test/transcript-view.test.ts`가 고치기 전에 떨어졌고 지금 통과한다.
- `npm run typecheck`, `npm run build:web`, `npm test`, `CLAUDECODE=1 npm test`가 모두 통과한다.
- 바뀐 파일은 `web/src/transcriptView.ts`, `web/src/pages/Chat.tsx`, `web/src/pages/Board.tsx`, `test/transcript-view.test.ts`, 이 지시서 사본(`docs/tasks/v2-transcript-view-modes.md`) 5개뿐이다. 서버 · 코어 · CLI · `web/src/api.ts` · 보호 경로 · 충돌 금지 파일은 바뀌지 않았다.
- 한 대화 보기 헤더와 대화 보드 헤더에 "대화 보기" 메뉴가 있고, 날 `<div>` · 인라인 색 · px를 새로 넣지 않았다.

## 보고에 적을 것
- 먼저 떨어진 시험 이름, 돌린 명령과 통과 수(`npm run typecheck` · `npm run build:web` · `npm test` · `CLAUDECODE=1 npm test`).
- 바뀐 파일 목록과 세 보기 방식의 동작 확인 결과(전환 즉시 반영 · 새로고침 뒤 유지 · 개별 접기 조작 가능).
- 390폭에서 제목 줄(한 대화 보기 · 대화 보드)이 넘치지 않는지 확인한 근거.
