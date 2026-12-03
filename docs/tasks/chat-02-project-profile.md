# 대화 설정 ②: 첫 메시지 전 프로젝트 · 프로필 바꾸기, `/명령`, 새 대화로 이어 가기

`docs/chat-settings-plan.md`의 2단계다. 계획 문서 2 · 4 · 5.2 ~ 5.4절과 1단계가 만든 `src/core/turn-boundary.ts` · `src/core/session-settings.ts`를 먼저 읽는다. 1단계 결과가 없으면 멈추고 보고한다.

## 사용자가 직접 정한 것 (2026-12-03 오후, 운영자가 선택지로 물었고 사용자가 골랐다)
- 물음: "대화 설정 계획에서, '자동' 승인으로 도는 에이전트의 셸이 Iris API를 불러 다른 대화의 승인 방식 · 프로젝트를 몰래 바꿀 수 있는 길을 어디까지 막을까요? (지금도 있는 구멍이고, 이 결정에 따라 계획의 단계 수가 달라집니다)"
- 선택지: (가) 서버 검사만 (나) 샌드박스까지 (다) 이번엔 안 막음
- **사용자의 답: (가) 서버 검사만.** 사용자가 본 설명 그대로: "설정을 바꾸는 API는 웹 화면에서 온 요청만 받고, 바뀔 때마다 누가 · 언제 바꿨는지 대화 기록에 한 줄 남깁니다. 단순한 호출은 막히지만 에이전트가 일부러 요청을 꾸미면 뚫립니다 — 그것은 알려진 한계로 적습니다. 계획은 작은 단계 넷."

**검토자에게**: 이 결정과 아래 "범위 밖"에 어긋나는 지적(예: "꾸민 요청으로 뚫린다", "운영체제 수준에서 막아야 한다", "열쇠 · 증표로 막아야 한다")은 이 작업에서 막는 결함이 아니다 — 권고로만 낸다.

## 범위 밖 — 만들지 않는다
- 운영체제 샌드박스로 에이전트 프로세스를 감싸기, Iris 포트 막기, 샌드박스 없는 컴퓨터에서 "자동" 막기.
- 설정 API용 열쇠 · 증표 · 확인 인자 · 새 쿠키 · `iris token` 명령 · 로그인 화면 바꾸기 · 접근 토큰이 받는 값 넓히기.
- 프로세스 추적(프로세스 표 읽기 · 자손 찾기 · 프로세스 묶음 · 새 표), 소켓 · 포트 파일 같은 새 통로.
- 에이전트 셸의 명령 글자 모양으로 Iris 접근 막기를 넓히기.
- 대화에서 프로젝트 새로 만들기, 에이전트의 "바꿀까요?" 제안 단추, Discord의 설정 명령, "마지막에 쓴 것 기억".
- 알려진 한계로 적고 "따로 다룰 일"에 한 줄씩 올린다: ⓐ 꾸민 `Origin` 요청 · 접근 토큰 파일이나 DB를 직접 읽는 에이전트 셸(운영체제 수준에서 닫는 일) ⓑ 설정 말고 다른 API(확인함 처리 · 프로필 · 프로젝트 · 메일 등)도 같은 길이 열려 있다는 것 ⓒ 이전 턴의 셸 명령이 띄워 둔 프로세스는 그때 권한으로 계속 돈다.

## 왜
대화 중간에 프로젝트 · 프로필을 바꾸면 앞에서 읽은 경로 · 실행기 세션 · 시스템 프롬프트가 옛 것 기준이라 어긋난다. 그래서 첫 메시지 전에만 바꾸고, 뒤에는 발췌를 들고 새 대화로 이어 간다.

## 먼저 읽을 것
1단계 코드, `src/core/sessions.ts`(`createSession` · `allMessages`), `src/agent/loop.ts`(시스템 프롬프트 고정 · `attachmentNote` · 압축), `src/agent/cli-turn.ts`(`state.cli_session`), `src/core/learning.ts`(`selectLessons`), `src/gateway/discord.ts`(`channel_sessions`), `src/core/handoff.ts`, `src/cli/chat.ts`.

## 만들 것
1. `session-settings.ts`에 `defaultChatProfile` · `sessionStarted`(턴이 하나라도 있음) · `changeSessionSettings` · `settingsState` · `continueSession`. 막는 조건과 코드: `busy`(turnActive) · `started` · `profile_started` · `open_handoff` · `procs_running` · `discord_bound` · `not_chat` · `no_profile`(계획 5.2). 프로젝트를 바꾸면 `project_id` · `cwd` · `system` 비움 · `state.allow` 비움. 프로필을 바꾸면 `profile_id` · `model` · `system` · `state.cli_session`, 승인 방식은 `mode_touched`가 아니면 새 프로필 것이되 지금보다 높으면 지금 값(plan < ask < edit < auto). 바뀐 것마다 1단계 `writeSettingRecord`.
2. `src/core/session-carry.ts`: `buildCarry` · `carryPrefix`(계획 5.2의 발췌 규칙 그대로). `continueSession`은 새 대화를 만들고 `state.carry`와 `kind = 'handover'` 메시지를 넣는다. 승인 방식은 옛 값과 새 프로필 기본값 중 낮은 쪽. 허용 기억 · 실행기 세션 · 넘긴 일은 옮기지 않는다. 발췌는 새 대화의 첫 턴(native · CLI 실행기 모두)에 한 번만, 참고 자료 문구와 함께 가고 `delivered_at`을 남긴다.
3. `src/core/chat-commands.ts`: `parseCommand`(Node 모듈 없이). 계획 5.4의 명령과 규칙.
4. API: `PATCH /api/sessions/:id {project?, profile?, permission_mode?, title?}`, `GET /api/sessions/:id`에 `settings`, `POST /api/sessions/:id/continue`(1단계의 `Origin` 검사 대상에 넣는다), `GET /api/sessions/defaults?project=`(읽기 전용).
5. `POST /api/sessions`의 `profile` 생략 허용: 지금은 `body.profile ?? ''`를 `createSession`에 넘겨 프로필이 꼭 있어야 한다(`src/server/server.ts`). 생략하면 `defaultChatProfile(db, project)`로 고르고 승인 방식은(주지 않았으면) 그 프로필 것. 고를 프로필이 없으면 409 `no_profile`("대화에 쓸 수 있는 프로필이 없습니다. 계정과 프로필을 먼저 만드세요"). 4단계의 웹 초안이 이것에 기댄다.
6. CLI `iris chat`: `/project` · `/profile` · `/mode` · `/continue project|profile` · `/help` · `/model`(안내만)을 `parseCommand`로. 기록 actor `user:cli`. 기존 `/file` · `/image` · `/compact` · `/exit`는 그대로.
7. README 명령 표 · 대화 부분.

## 만들지 말 것
위 "범위 밖" 전부. 웹 화면(3 · 4단계). 첫 메시지 뒤 같은 대화의 프로젝트 · 프로필 바꾸기. 메시지 API가 본문의 `/명령`을 해석하는 것. 표 · 마이그레이션 추가.

## 필수 테스트 (먼저 쓰고 실패를 본다)
- 첫 메시지 전 프로젝트 바꾸기: `project_id` · `cwd` · `system` · `state.allow`, 기록 한 줄. `-`로 기본 작업 공간. 턴이 생긴 뒤 → 409 `started`, 프로필 → `profile_started`. 막는 조건 각각 409와 코드.
- 프로필 바꾸기의 승인 방식 규칙(높아지지 않음, `mode_touched`면 그대로).
- `buildCarry`: 도구 결과 · 사고 · 요약 · `setting` · `harness` · `[하네스]` 글이 빠지고, 압축으로 `active = 0`인 원문은 들어가고, 길이 제한 · 생략 표시. 비밀값을 넣은 도구 결과(지어낸 값)가 발췌에 없음.
- `continueSession`: 새 대화, 옛 대화 그대로, 승인 방식이 넓어지지 않음, 발췌가 첫 턴에만 감.
- `parseCommand`: `/mode auto`, `/Users/x`(명령 아님), `//abc`(글 `/abc`), 모르는 낱말, 대문자.
- 서버: `profile`을 생략한 `POST /api/sessions`가 `defaultChatProfile`로 만들고 승인 방식은 그 프로필 것(주면 준 값). 대화용 프로필이 없는 DB에서는 409 `no_profile`. `continue` · 확장된 PATCH가 `Origin` 없으면 403. CLI 명령은 `test/cli-chat.test.ts` 방식으로.

## 보고에 적을 것
바꾼 파일, 먼저 실패를 본 테스트, `npm run typecheck` · `npm test` · `npm run build:web` 결과 수, 임시 `IRIS_HOME`으로 `iris chat`에서 직접 써 본 범위, 계획과 다르게 한 것, 3단계가 쓸 API 응답 모양(`settings`의 필드), 4단계가 쓸 `POST /api/sessions`의 `profile` 생략 · `no_profile` 동작.
