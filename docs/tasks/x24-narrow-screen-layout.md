# [고침] 좁은 화면(390px)에서 깨지는 웹 화면 고치기

## 왜 (2026-12-04 Playwright로 찍어 본 결과)
웹을 390×844(휴대폰 폭)와 1280×900으로 찍어 견줬다. 1280에서는 멀쩡한데 390에서 아래가 깨진다. 스크린샷과 측정값: `/private/tmp/claude-501/-Users-othels-github/725ea7a7-bde4-4d7b-8d7c-2c1ad374b541/scratchpad/webcheck/`의 `m390-*.png` · `desk-*.png` · `result.json`(`m390.<화면>.info.wide`에 화면 오른쪽 끝을 넘은 요소와 그 오른쪽 끝 좌표). 문서 전체는 어느 화면도 가로로 넘치지 않았다(`overflowX: false`). 넘친 것은 화면 안의 줄 · 표다.

본 결함(스크린샷으로 확인함):
1. **작업**(`#/tasks`, 작업 상세 `#/tasks/<id>`도 같음 — `m390-tasks.png`): 제목 "작업"이 한 줄에 한 글자씩("작 / 업") 서고, 그 아래 요약("실행 0 · 대기열 3 · 계정 대기 0 · 확인 필요 1 · 완료 4")이 **한 줄에 한 글자씩 세로로** 길게 늘어진다. 오른쪽의 프로젝트 고르기 · 보기 전환(진행 중 · 확인 필요 · 완료 · 전체) · "새 작업" 단추 줄은 줄바꿈되지 않아 "전체"가 잘리고 "새 작업"은 화면 밖에 있어 보이지 않는다(보기 전환만 오른쪽 끝 414px, 그 줄 486px).
2. **학습**(`#/lessons` — `m390-lessons.png`): 머리의 "교훈 추가" 단추가 "교..."로 잘리고 "꺼진 것도 보기"가 세 줄로 꺾인다. 표의 "내용" 칸이 좁아져 교훈 글이 한 줄에 두세 글자씩 꺾인다. 행의 동작 단추(자세히 · 끄기 · 삭제)는 화면 밖이다(표 780px).
3. **대화 세션**(`#/chat/<id>` — `m390-chat_s_qr7sqbj5.png`, 견줄 것 `desk-chat_s_qr7sqbj5.png`): 입력칸 위 설정 줄에서
   - "폴더" 값(긴 경로)이 줄바꿈 · 줄임 없이 화면 오른쪽 밖으로 나간다(오른쪽 끝 703px).
   - 프로젝트와 프로필은 각각 "이어 가기… · 새 대화 · ⓘ"를 갖는다(1280에서도 둘이다 — 설계대로). 390에서는 프로필 쪽 묶음이 "프로필 w-claude · claude CLI · claude-opus-5-5" 줄과 떨어져 다음 줄 맨 앞에 혼자 놓여, 같은 단추가 두 번 나온 것처럼 읽힌다. 겹쳐 그려진 것은 아니다.
   - 새 대화(`#/chat/new` — `m390-chat_new.png`)의 "폴더" 값도 같은 모양으로 화면 밖으로 나간다.
4. **프로젝트 · 프로필 · AI 계정**(`m390-projects.png` · `m390-profiles.png` · `m390-accounts.png`, 견줄 것 `desk-projects.png`): 행의 "편집" · "삭제" 단추가 화면 밖이다(표 너비 1010 · 660 · 480px). 문서는 넘치지 않으므로 **표 안의 가로 스크롤로만** 닿는 것으로 보인다(Astryx `Table`은 스크롤 영역으로 감싼다 — `astryx component Table`의 `transformScrollWrapper` 설명). 스크롤할 수 있다는 표시가 없어 단추가 없는 것처럼 보인다. 고치기 전에 Playwright로 표 스크롤 영역의 `scrollWidth > clientWidth`인지 재어 보고에 적는다. 그 밖에 프로필 이름이 "w- / clau / de"로, AI 계정의 로그인 위치 경로와 "상태 — 사유 · 측정 시각 · 해제 조건" 머리가 몇 글자씩 꺾인다.

## 먼저 읽을 것
- `web/src/ui.tsx`의 `Page`: 머리가 `HStack`(제목 · 설명은 `StackItem size="fill"`, 동작은 줄바꿈 없는 `HStack`)이다. 동작 묶음이 줄어들지 않아 제목 칸이 한 글자 폭까지 눌린다 — 결함 1 · 2(머리)의 원인으로 보인다. 모든 화면이 이 틀을 쓴다.
- `web/src/pages/Tasks.tsx`의 `TasksPage`(`Page`의 `description`에 요약, `actions`에 `Pick` · `SegmentedControl` 네 칸 · "새 작업").
- `web/src/pages/Others.tsx`의 `LessonsPage`(동작에 `CheckboxInput` "꺼진 것도 보기" · "교훈 추가", 표 칸 너비 `pixel(170)` · `pixel(70)` · `pixel(190)` · `pixel(100)` · `pixel(190)`).
- `web/src/pages/Chat.tsx`의 `SettingField`(`HStack wrap="wrap"`, 이름표 `textWrap="nowrap"`), `SettingChoice`(이어 가기 상태: 값 `Text maxLines={1}` · `Pick` · "새 대화" · `InfoTip`), `SessionSettingsRow`(프로젝트 · 폴더 · 프로필 · 승인 방식), 새 대화 화면의 같은 줄(파일 아래쪽, "폴더" `SettingField`가 두 번째로 나오는 곳). 폴더 값 `Text maxLines={1}`이 `HStack` 안에서 줄어들지 못해 넘치는 것으로 보인다 — 코드에서 확인할 것.
- `web/src/pages/Projects.tsx` · `Profiles.tsx` · `Accounts.tsx`의 `columns`(마지막 칸 `key: 'id'`, `pixel(150)`, "편집" · "삭제").
- `web/src/App.tsx`의 `AppShell`(390에서 이미 햄버거 메뉴로 바뀐다 — 그 경계 폭이 무엇인지 확인할 것).
- Astryx 문서: `astryx docs layout/responsive`(좁은 폭에서 영역을 나누기 · 드러내기 · 바꾸기, `useMediaQuery`), `astryx component HStack`(`wrap`), `StackItem`, `Text`(`maxLines` · `wordBreak` · `textWrap`), `SegmentedControl`(`size` · `layout`), `Table`(`columns`의 `proportional(n, {minWidth})`, `textOverflow`), `astryx hook useMediaQuery`, `astryx hook useTableStickyColumns`. 지금 저장소에는 `useMediaQuery`를 쓰는 곳이 없다.

## 만들 것 (범위는 아래 화면뿐)
1. **공통 머리(`Page`)** — 결함 1 · 2의 머리: 좁은 폭에서 동작 묶음이 제목 · 설명 아래로 내려가고, 동작 묶음 안에서도 줄바꿈된다. 제목과 설명은 읽을 수 있는 폭을 지킨다(한두 글자 폭으로 눌리지 않는다). 넓은 폭(1280)의 머리는 지금과 픽셀 단위로 같다.
2. **작업 화면 보기 전환**: 390에서 네 칸(진행 중 · 확인 필요 · 완료 · 전체)과 "새 작업"이 모두 화면 안에 보이고 누를 수 있다. 방법은 Astryx 안에서 고른다(예: 줄바꿈, `SegmentedControl`의 작은 크기, 좁은 폭에서만 고르기(`Pick`)로 바꾸기). [에이전트] 1280에서는 지금의 `SegmentedControl` 그대로.
3. **대화 설정 줄**(세션 · 새 대화 둘 다): 폴더 경로가 화면 안에서 줄어들어(한 줄 줄임 또는 줄바꿈) 오른쪽 밖으로 나가지 않고, 전체 경로는 지금처럼 읽을 수 있다(줄이면 툴팁 등으로). 좁은 폭에서 각 칸(프로젝트 · 폴더 · 프로필 · 승인 방식)은 이름표와 그 단추들이 한 덩어리로 붙어 있다 — "이어 가기… · 새 대화"가 어느 칸의 것인지 이름표 옆에서 보인다.
4. **표 넷(프로젝트 · 프로필 · AI 계정의 계정 표 · 학습)**: [에이전트] 좁은 폭에서는 덜 중요한 칸을 숨겨, 표 안의 가로 스크롤 없이 이름 칸과 동작 칸(편집 · 삭제, 학습은 자세히 · 승인 · 끄기 · 다시 켜기 · 삭제)이 화면 안에 들어오게 한다. 숨긴 칸의 내용은 이미 있는 편집 대화상자 · 자세히 화면에서 볼 수 있어야 한다(없는 내용을 숨기지 않는다 — 숨길 칸을 정하면 그 내용을 어디서 보는지 보고에 표로 적는다). 이름 칸의 글은 몇 글자씩 꺾이지 않는다. 1280에서는 칸 · 순서 · 너비가 지금과 같다.
   - 좁은 폭의 경계는 하나로 정해 한곳(예: `web/src/ui.tsx`)에 두고 모든 화면이 그것을 쓴다. `AppShell`이 메뉴를 바꾸는 경계와 맞추는 것을 먼저 검토한다.

## 지킬 것
- Astryx 컴포넌트 · 훅 · 간격 단계만 쓴다. 날것의 `<div>`, 직접 쓴 색, 새 px 값(`style={{width: …}}` 등)을 들이지 않는다. 표 칸 너비는 지금처럼 `pixel()` · `proportional()` 도우미로만.
- 1280에서의 모습을 바꾸지 않는다. 고친 화면마다 1280 전후 스크린샷을 견줘 같은지 본다.
- 데이터 · API · 서버 코드는 고치지 않는다(웹 화면만).

## 하지 않을 것
- 위 범위 밖 화면은 손대지 않는다: 할 일, 일정, 메일, 확인함, 연결 계정, 스킬, 외부 도구, 예약 실행, Discord, 비서 우편함, 기능 사용, 활동 기록, 시스템, 대화 보드, 작업 상세의 본문 표(증거 · 실행 · 사건), AI 계정 화면 아래의 "사용량" 표. 이 가운데 스킬 · 외부 도구 · 예약 실행 · 기능 사용 · 활동 기록의 표도 390에서 넓다(`result.json`) — 보고에 "다음에 같은 방식으로 고칠 곳"으로만 적는다.
  - 단, 1번(공통 머리)은 모든 화면에 걸린다. 다른 화면의 머리가 좁은 폭에서 나아지는 것은 괜찮고, 1280에서 바뀌면 안 된다.
- 사이드 메뉴 · 모바일 메뉴(`AppShell` · `SideNav`)를 바꾸지 않는다.
- 새 npm 패키지를 더하지 않는다(Playwright를 저장소에 넣지 않는다).

## 확인 (필수 — 먼저 깨진 것을 본다)
웹 화면은 저장소에 시험 틀이 없다. 대신 Playwright로 고치기 전과 뒤를 찍어 견준다.
- **Playwright**: 저장소에 없다. 깔린 것이 `/private/tmp/claude-501/-Users-othels-github/725ea7a7-bde4-4d7b-8d7c-2c1ad374b541/scratchpad/webcheck/node_modules/playwright`(1.59)에 있다. 그 폴더의 `check.js` · `check5.js`를 읽고 띄우는 방식을 그대로 따른다: `chromium.launch({ executablePath: process.env.EXE })`, `EXE=/Users/othels/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell`, 뷰포트 `{width: 390, height: 844}` · `{width: 1280, height: 900}`, `deviceScaleFactor: 1`, 첫 화면에 비밀번호 칸이 있으면 `<IRIS_HOME>/access-token`의 값을 넣고 Enter. 스크립트는 네 임시 폴더에 두고 `NODE_PATH=<위 webcheck 폴더>/node_modules node <스크립트>`로 돌린다. 그 폴더의 파일과 스크린샷은 고치거나 지우지 않는다.
- **서버**: 운영 중인 `~/.iris`와 4747 포트는 쓰지 않는다. 새 임시 폴더를 `IRIS_HOME`으로 하고, 화면에 보일 자료는 다음 둘 중 하나로 채운다.
  - 결함을 찍은 임시 홈의 DB를 복사: `sqlite3 /private/tmp/claude-501/-Users-othels-github/725ea7a7-bde4-4d7b-8d7c-2c1ad374b541/scratchpad/verify-home/iris.db ".backup <새 IRIS_HOME>/iris.db"`(원본은 읽기만). 대화 세션 `s_qr7sqbj5`, 작업 `t_8wjd9ryn`, 프로젝트 · 프로필 · 계정 · 교훈이 들어 있다.
  - 또는 CLI로 지어낸 자료를 만든다(가짜 실행기 계정 · 프로필 · 임시 git 저장소 프로젝트 · 작업 · 교훈). 이어 가기 상태의 대화 세션은 이 길로 만들기 어렵다 — 그러면 첫째 길을 쓴다.
  - 빌드(`npm run build:web`) 뒤 `IRIS_HOME=<임시> node bin/iris.mjs serve --port <4747이 아니고 비어 있는 포트> --no-engine`. 끝나면 반드시 끈다.
- **찍을 것**(고치기 전 · 뒤, 390과 1280 둘 다): `#/tasks`, `#/tasks/t_8wjd9ryn`, `#/lessons`, `#/chat/s_qr7sqbj5`, `#/chat/new`, `#/projects`, `#/profiles`, `#/accounts`. 그리고 1번이 다른 화면을 1280에서 바꾸지 않았는지 보려고 `#/inbox` · `#/system`도 1280에서 전후를 찍는다.
- **잴 것**(고치기 전에 먼저 실패를 보고, 고친 뒤 통과를 본다. 390에서):
  - 위 화면에서 화면 오른쪽 끝(390)을 넘는 단추 · 링크 · 탭(`button, a, [role=tab]`)이 없다(`check5.js`의 `clipped` 재기와 같은 방식). 표 스크롤 영역 안의 것도 넘으면 안 된다.
  - `#/tasks`의 `h1` 높이가 한 줄 높이 정도다(고치기 전에는 두 줄 — "작 / 업").
  - 범위 표 넷의 스크롤 영역에서 `scrollWidth <= clientWidth`.
  - 대화 두 화면에서 "폴더" 값 요소의 오른쪽 끝이 390 안쪽이다.
- 1280: 고친 화면들의 전후 스크린샷이 같다(눈으로 견주고, 다르면 무엇이 왜 다른지 적는다).
- `npm run typecheck`, `npm test`, `npm run build:web`.

## 보고에
- 화면마다 고치기 전 · 뒤에 본 것(위 잰 값과 스크린샷 파일 경로). 표 넷에 대해: 고치기 전에 단추가 표 안 가로 스크롤로 닿았는지(잰 `scrollWidth` · `clientWidth`).
- 좁은 폭에서 숨긴 칸과 그 내용을 볼 수 있는 곳의 표.
- 고른 경계 폭과 까닭.
- 범위 밖이지만 390에서 넓었던 화면 목록.
