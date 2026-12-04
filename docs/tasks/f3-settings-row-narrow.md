# [화면] 대화가 도는 동안 설정 줄의 "바꿀 수 없는 까닭"을 칸마다가 아니라 줄 아래 한 번만 — 390폭에서 글이 세로로 깨지는 것 (웹)

## 무슨 일 (2026-12-05)
웹 대화 화면(`#/chat/<id>`)에서 대화가 돌거나 승인을 기다리는 동안, 입력칸 위 설정 줄의 프로젝트 · 프로필 · 모델 칸마다 "요청이 끝난 뒤에 바꿀 수 있습니다. 지금 끝내려면 멈춤을 누르세요"가 붙는다.
- 390폭: 이 글이 고르기 오른쪽의 좁은 남은 칸에 들어가 한 줄에 한두 글자씩 세로로 길게 늘어진다(프로필 칸이 특히 심하다). 가로 넘침은 없다. 사진: `/private/tmp/claude-501/-Users-othels-github/725ea7a7-bde4-4d7b-8d7c-2c1ad374b541/scratchpad/webcheck5/wait/chat_s_tyce4ce7-390.png`.
- 1280폭: 깨지지는 않지만 같은 글이 세 번 되풀이된다. 사진: 같은 폴더 `wait/chat_s_tyce4ce7-1280.png`(승인 대기), `live-*-1280.png`(실행 중).

이 작업은 막힌 까닭을 칸 안에 찍지 않고, 설정 줄 아래에 한 번만(서로 다른 까닭이면 까닭마다 한 줄) 보이게 바꾼다. 막는 판단(서버)과 고르기가 잠기는 동작은 그대로다.

## 사용자가 정한 것
- 사용자(2026-12-05): 에이전트의 물음 "이어서 큐에 올릴 후속 작업을 골라 주세요. 모두 오늘 밤 확인에서 나온 것입니다."에 "390폭 설정 줄 깨짐"을 고름. 선택지의 설명: "휴대폰 폭에서 대화가 도는 동안 설정 줄의 안내 글이 세로로 깨지는 것을 고칩니다."

## 확인한 사실 (planner-next e3bd6fc)
- **글이 나오는 곳**: 서버 `src/core/session-settings.ts:81`(프로젝트 · 프로필, `blockedReason`) · `:95`(모델, `modelBlockedReason`)이 대화가 도는 중(`turnActive`)이면 `{ code: 'busy', message: '요청이 끝난 뒤에 바꿀 수 있습니다. 지금 끝내려면 멈춤을 누르세요' }`를 준다. 그 밖의 막힘: `not_chat`(셋 모두), `open_handoff` · `procs_running` · `discord_bound`(프로젝트 · 프로필), `started` · `profile_started`(첫 메시지 뒤 — 화면은 "이어 가기"로 보인다).
- **화면이 쓰는 값** (`web/src/chatSettings.ts`): 85 ~ 92행 `field(label, b)` — `started` · `profile_started`면 `state: 'continue'`, 그 밖의 막힘이면 `state: 'blocked'`, `reason`은 서버 글. 100 ~ 112행 `modelField` — 막혔으면 `state: 'blocked'`, `reason`. 115 ~ 123행 `settingsView(s)`가 `{ project, profile, model, folder, mode }`를 돌려준다. 막힌 까닭을 한데 모은 값은 없다.
- **화면** (`web/src/pages/Chat.tsx`)
  - 645 ~ 666행 `SettingField`: 좁은 폭(`useNarrow()`)이면 한 줄 `HStack`에 이름표 · 자식들을 `StackItem`(제 크기)으로 놓고, `SettingFit` 자식만 남은 폭을 채운다(`StackItem size="fill"`, 669 ~ 671행).
  - 695 ~ 720행 `SettingChoice`: `state === 'blocked'`면 잠긴 `Pick`(712행, `isDisabled` · `disabledMessage={view.reason}`) 옆에 713 ~ 719행 `<SettingFit><Text type="supporting" color="secondary">{view.reason}</Text></SettingFit>`. `state === 'continue'`면 까닭은 `InfoTip`(707행)으로만.
  - 728 ~ 772행 `ModelField`: 잠긴 `Pick`(742 ~ 743행 `isDisabled` · `disabledMessage={reason}`), `InfoTip` "모델 설명"(753행), 754 ~ 760행 `{reason && <SettingFit><Text …>{reason}</Text></SettingFit>}`.
  - 776 ~ 838행 `SessionSettingsRow`: `SettingRow`(674 ~ 682행 — 좁은 폭은 `VStack`, 넓은 폭은 줄바꿈하는 `HStack`) 안에 프로젝트 · 폴더 · 프로필 · 모델 · 승인 방식 칸. 부르는 곳은 1055행 하나.
  - 원인: 390폭에서 프로필 고르기(`w-claude · claude CLI · claude-opus-5-5`)가 제 크기를 지키며 줄 폭 대부분을 차지하고, 까닭 글은 남은 몇 픽셀 폭의 `SettingFit`에서 줄바꿈된다. 같은 서버 글이 세 칸에 따로 붙어 1280폭에서는 세 번 되풀이된다.
- **이번 묶음에서 생긴 것이 아니다 — 운영(`a2f41c6`)에 이미 있다** (코드로 확인):
  - `git blame`: 713 ~ 719행(칸 안 까닭 글)은 `bf30799`(2026-12-03, 대화 설정 ③ 웹 설정 줄, t_425tdw70)이 넣었고 716행은 `90a4b2c`(2026-12-04, 좁은 화면 390 고치기 t_v3xchtw5 — `SettingFit`의 남은 폭 채우기를 넣음)가 고쳤다. 모델 칸의 754 ~ 760행은 `9bfddba`(2026-12-04, 설정 줄 모델 칸 t_x68xatb1). 서버 글은 `1824262`(2026-12-03) · `f24b12f`(2026-12-04). 넷 모두 `git merge-base --is-ancestor <커밋> a2f41c6`로 운영에 들어 있다.
  - `a2f41c6..e3bd6fc`(이번 묶음 18커밋)의 차이: `web/src/pages/Chat.tsx`에서 `function SettingField` ~ `export const isBusy` 구간이 글자까지 같고, `web/src/chatSettings.ts`의 `STARTED` ~ `settingsView` 구간, `web/src/ui.tsx`의 `useNarrow` · `Pick`, `src/core/session-settings.ts` 전체가 같다. 이번 묶음의 `Chat.tsx` 변경(대화 기록 접기 · 보기 방식)은 이 구간 밖이다.
  - `docs/tasks/x24-narrow-screen-layout.md`(390 고치기)는 대화 설정 줄을 고쳤지만 도는 중 상태는 보지 않았다(3번 항목은 프로젝트 · 프로필의 "이어 가기" 묶음만).
- **시험**: `test/chat-settings-row.test.ts`가 `settingsView` · `inputAction` 등을 Node에서 직접 본다(4행 import, 15행 `base`). 59 ~ 70행 · 87 ~ 99행 · 268 ~ 272행이 막힌 칸의 `state === 'blocked'`와 `reason === busy.message`를 단언한다(이 작업 뒤에도 그대로 통과해야 한다). `.tsx`는 시험에서 import하지 않는다.

## 고칠 것
1. **까닭 모으기** (`web/src/chatSettings.ts`) — `SettingsView`에 `notes: string[]`를 더한다. 값: 프로젝트 · 프로필 · 모델 칸 가운데 `state === 'blocked'`인 칸의 `reason`을 이 차례로 모아 같은 글은 한 번만(처음 나온 차례). 막힌 칸이 없으면 `[]`. `continue` 상태의 까닭은 넣지 않는다(지금처럼 그 칸의 `InfoTip`). 각 칸의 `state` · `reason`은 그대로 둔다(잠긴 고르기의 `disabledMessage`가 계속 쓴다).
2. **칸 안의 까닭 글 지우기** (`web/src/pages/Chat.tsx`) — `SettingChoice`의 713 ~ 719행 블록과 `ModelField`의 754 ~ 760행 블록을 지운다. 잠긴 `Pick`의 `isDisabled` · `disabledMessage`, `continue` 상태의 `InfoTip`, "모델 설명" `InfoTip`은 그대로.
3. **줄 아래 한 번** (`web/src/pages/Chat.tsx` `SessionSettingsRow`) — `SettingRow`와 그 아래 `v.notes`의 글마다 한 줄을 세로로 쌓아 돌려준다: `VStack`(gap 1) 안에 `SettingRow`, 그 아래 `notes`의 글마다 `<Text type="supporting" color="secondary" display="block" wordBreak="break-word">`. 넓은 폭 · 좁은 폭 같은 모양(넓은 폭에서도 줄 끝에 붙이지 않고 줄 아래). 새 부품을 만들지 않는다.
- Astryx 부품과 토큰만 쓴다(날 `<div>` · 손으로 적은 색 · px 금지). 390폭에서 넘치지 않게.

## [에이전트] 판단으로 정한 것 (사용자가 정하지 않음)
- **"한 번만 보이기"를 고른다**(설정 줄 아래 한 줄) — 1280의 세 번 되풀이와 390의 세로 깨짐이 한 번에 풀린다. 버린 대안: (가) 좁은 폭에서만 칸 아래로 내리기 — 390에서 같은 글이 세 줄씩 되풀이되고 1280의 되풀이는 남는다, (나) 툴팁(`InfoTip`)만 — 도는 동안 왜 못 고르는지가 눈에 안 보이고, 휴대폰에서는 누르기 전에는 모른다(잠긴 고르기의 `disabledMessage`는 지금처럼 남으므로 칸에서 확인하는 길은 그대로다).
- 모으는 범위를 `busy`만이 아니라 `state === 'blocked'`인 까닭 전부로 — `procs_running` · `open_handoff` · `discord_bound` · `not_chat`도 프로젝트 · 프로필(과 모델)에 같은 글로 붙어 같은 방식으로 되풀이 · 깨짐이 생기기 때문이다. 서로 다른 까닭(예: 프로젝트는 요청 중, 프로필은 백그라운드 프로세스)은 줄마다 하나씩 보인다.
- "이어 가기"(`continue`) 칸의 `InfoTip`은 바꾸지 않는다 — 이번 결함과 상관없고, 칸마다 다른 글(프로젝트 / 프로필)이다.
- 까닭 글에 "프로젝트 · 프로필 · 모델:" 같은 머리를 붙이지 않는다 — 서버 글 그대로 보인다(어느 칸이 잠겼는지는 잠긴 고르기가 보여 준다).
- 서버 글(`session-settings.ts`)은 고치지 않는다 — 글 자체는 맞고, `/model` · `/continue` 명령의 오류 글(시험 203 ~ 214행 · 268 ~ 272행)과 같이 쓰인다.

## 하지 않을 것
- 서버 · 코어(`src/`)를 고치지 않는다. 막는 판단 · 409 응답 · `/명령`의 오류 글을 바꾸지 않는다.
- 설정 줄의 다른 칸(폴더 · 승인 방식 · "이어 가기" · "새 대화" · 되돌리기)과 새 대화 초안 화면(`chatDraft`)을 바꾸지 않는다. 대화 머리줄 · 기록 화면을 바꾸지 않는다.
- 이 일과 상관없는 기존 동작 · 상태 전이를 바꾸지 않는다. 범위 밖 다듬기를 하지 않는다.
- 웹 화면은 Astryx 부품과 토큰만 쓴다(날 `<div>` · 손으로 적은 색 · px 금지). 390폭에서 넘치지 않게.
- 새 npm 패키지를 더하지 않는다. `docs/working-rules.md` · `docs/tasks/_common.md`(보호 경로)를 고치지 않는다. 이미 있는 `docs/` 문서(`docs/chat-settings-plan.md` · `docs/tasks/` 지시서)도 고치지 않는다.
- 기존 시험을 지우거나 단언을 느슨하게 고치지 않는다.
- 실행기가 Iris를 공식 Claude Code 클라이언트인 것처럼 꾸며 구독 토큰을 쓰게 하는 코드를 만들지 않는다. 토큰 · 메일 주소 · 인증 파일 내용을 읽거나 화면 · 로그에 싣지 않는다.
- 시험에서 사용자의 `~/.iris`에 자료를 만들지 않는다(이 작업의 시험은 순수 함수만 본다).

## 테스트 (먼저 실패를 본다)
`test/chat-settings-row.test.ts`에 더한다(그 파일의 `base`를 그대로 쓴다). 고치기 전에는 `notes`가 없어 떨어지는 것을 본 뒤 만든다. 글은 글자 그대로 단언한다.
- `busy = { code: 'busy', message: '요청이 끝난 뒤에 바꿀 수 있습니다. 지금 끝내려면 멈춤을 누르세요' }`를 프로젝트 · 프로필 · 모델 모두에 준 `settingsView(…).notes`가 `['요청이 끝난 뒤에 바꿀 수 있습니다. 지금 끝내려면 멈춤을 누르세요']`(한 번). 세 칸의 `state`는 모두 `'blocked'`, `reason`은 모두 그 글(지금 단언과 같음).
- 프로젝트 `busy`, 프로필 `{ code: 'procs_running', message: '이 대화가 띄운 백그라운드 프로세스가 돌고 있습니다.' }`, 모델 없음(`null`) → `notes`가 `[busy 글, '이 대화가 띄운 백그라운드 프로세스가 돌고 있습니다.']`(이 차례).
- 첫 메시지 뒤(`started` · `profile_started`, 모델 `null`) → `notes`가 `[]`(이어 가기 칸의 까닭은 모으지 않는다).
- 막힘 없음(`base`) → `[]`. 옛 응답(`blocked.model` 없음, 프로젝트 · 프로필만 `busy`) → `[busy 글]`.
- 화면이 칸 안 글을 지우고 `notes`를 쓰는지는 시험으로 보지 않으므로, `npm run build:web`이 통과하고 `git grep -n "notes" -- web/src/pages/Chat.tsx`로 `SessionSettingsRow`에서 쓰인 것, 칸 안 글로 쓰던 줄(`{view.reason}` · `{reason}`만 있는 줄)이 없어진 것(`git grep -nE "^\s*\{(view\.)?reason\}$" -- web/src/pages/Chat.tsx`가 아무것도 찾지 않음 — `InfoTip`의 `content={view.reason}`와 `disabledMessage`는 남는다)을 확인한다.
- 돌리기: `node --test test/chat-settings-row.test.ts`, `npm run typecheck`, `npm run build:web`. 끝내기 전에 전체 `npm test`를 두 번 — 그냥 한 번, `CLAUDECODE=1 npm test` 한 번. 둘 다 통과해야 한다.

## 끝난 상태 (작업자가 스스로 확인)
- 위 새 시험이 고치기 전에 떨어졌고 지금 통과한다. 기존 `test/chat-settings-row.test.ts` 단언이 그대로 통과한다. `npm run typecheck`, `npm run build:web`, `npm test`, `CLAUDECODE=1 npm test`가 통과한다.
- 바뀐 파일은 `web/src/chatSettings.ts`, `web/src/pages/Chat.tsx`, `test/chat-settings-row.test.ts`, 이 지시서 사본뿐이다. `src/` · `web/src/ui.tsx` · `docs/working-rules.md` · `docs/tasks/_common.md`는 바뀌지 않았다.

## 보고에 적을 것
- 먼저 떨어진 시험 이름, 돌린 명령과 결과 수(`npm test` · `CLAUDECODE=1 npm test` 각각), `build:web` 결과.
- 지운 칸 안 글의 자리와 `notes`를 그리는 자리(파일 · 줄).
- 도는 중 화면을 390 · 1280으로 직접 보지 못했으면 그렇다고 적는다(도는 대화를 만들려면 실제 실행기 호출이 필요하다 — 이 작업에서 실제 실행기를 부르지 않는다).

## 덧붙임 — [에이전트](주 세션)가 직접 확인한 것
- 위 "확인한 사실" 가운데 핵심 자리(파일 · 함수 · 글)를 운영 체크아웃(`e3bd6fc`)에서 읽어 맞는 것을 보았다. 이 작업 앞에 반영되는 작업이 같은 파일을 고쳤다면 행 번호는 밀릴 수 있으니 이름으로 찾는다.
- 시험은 임시 `IRIS_HOME`에서만 한다(사용자의 `~/.iris`에 시험 자료를 만들지 않는다). 화면을 직접 보지 못했으면 못 했다고 보고에 적는다.
