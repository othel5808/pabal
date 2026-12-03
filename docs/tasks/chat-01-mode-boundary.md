# 대화 설정 ①: 승인 방식을 턴 경계에서 바꾸기 + 서버 검사 + 설정 기록 한 줄

`docs/chat-settings-plan.md`의 1단계다. 계획 문서 2 · 3 · 5.1 · 5.2 · 7절을 먼저 읽는다.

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
지금 `PATCH /api/sessions/:id`는 도는 중에도 승인 방식을 바로 바꾸고 기록을 남기지 않는다. CLI 실행기는 띄울 때 권한이 정해져 화면 값과 실제 권한이 어긋난다. 또 토큰 없는 루프백 서버에서는 에이전트 셸의 `curl` 한 줄로 다른 대화의 승인 방식을 올릴 수 있다.

## 먼저 읽을 것
`src/server/server.ts`(`authorized` · `sameSite` · `/api/sessions` 경로), `src/core/sessions.ts`(`patchSession` · `claimTurn` · `finishTurn` · `cancelTurns` · `sessionDetail`), `src/agent/runner.ts`(`run` · 턴 고르기), `src/cli/chat.ts`(`/mode` · `--resume --mode`), `src/cli/main.ts`(`session stop`), `src/gateway/discord.ts`(`!stop`), `src/agent/tools.ts`(도구 목록), `web/src/pages/Chat.tsx`(기록 그리기 · 승인 방식 `Pick`).

## 만들 것
1. `src/core/turn-boundary.ts`: `turnActive(db, id)`(그 대화와 `parent_id`로 이어진 하위 대화에 `running` 턴, 또는 대화 상태 `running` · `waiting_approval`. `queued` · `waiting` 턴과 `procs`는 넣지 않는다), `applyNextMode(db, id)`, `writeSettingRecord`(계획 5.1의 `kind = 'setting'`, `active = 0` 메시지 + 이벤트 `session.settings`).
2. `src/core/session-settings.ts`의 `changePermissionMode(db, id, mode, actor)`: 쉬면 바로(`now`), 돌면 `state.next_mode`에만(`requested`, `permission_mode`는 그대로), 지금 값을 다시 고르면 `withdrawn`. `state.mode_touched = true`. 이미 걸린 승인 요청은 건드리지 않는다.
3. `applyNextMode` 부르는 곳: `SessionRunner`의 턴 끝 직후와 `claimTurn` 직전(하위 대화의 턴이면 맨 위 대화에도), `cancelTurns`를 부르는 네 곳(서버 멈춤 · `iris chat` · `iris session stop` · Discord `!stop`)의 직후, `GET /api/sessions/:id`. `sessions.ts`가 `turn-boundary.ts`를 가져오지 않게 한다.
4. 서버: `PATCH /api/sessions/:id`의 승인 방식은 `changePermissionMode`(`user:web`). `POST /api/sessions` · `PATCH /api/sessions/:id`는 `Origin`이 없으면 403 `origin_required`, `Host`와 다르면 403 `cross_site`. 다른 경로 · GET은 그대로. 응답에 `next_mode`를 싣는다.
5. CLI: `/mode` · `--resume … --mode`를 `changePermissionMode`(`user:cli`)로.
6. 웹: `kind = 'setting'` 메시지를 사람 말풍선이 아닌 한 줄("설정 바뀜 · 시각 · 웹에서/터미널에서 · 승인 방식 자동 → 묻기", 미룸 · 적용 · 취소 구분)로 그린다. 승인 방식 옆에 `next_mode`면 "다음 턴부터 △△". 그리는 글은 순수 함수로 떼어 시험한다.
7. README의 대화 · 승인 방식 부분, 계획 7절의 한계를 README에 한 줄.

## 만들지 말 것
위 "범위 밖" 전부. 프로젝트 · 프로필 바꾸기와 `/project` 등 명령(2단계), 설정 줄(3단계). 표 · 마이그레이션 추가. `shellBlocked` 넓히기.

## 필수 테스트 (먼저 쓰고 실패를 본다)
- 쉬는 대화: 바로 바뀌고 기록 한 줄(`now`, actor). 도는 대화(`running` 턴): `permission_mode` 그대로, `next_mode`, 기록 `requested` → 턴 끝(`finishTurn` 뒤 러너 경로)에 적용 + `applied`. 다시 지금 값 → `withdrawn`. 하위 대화가 `running`이면 부모도 미룬다. `queued` · `waiting` 턴, `procs` `running`만 있으면 바로 적용.
- `cancelTurns` 경로(서버 멈춤)에서 적용됨. 걸린 `tool_approval`은 자동 통과되지 않음.
- 서버: `Origin` 없는 `POST /api/sessions` · `PATCH` → 403 `origin_required`, 다른 `Origin` → 403 `cross_site`, 같은 `Origin` → 통과. `GET /api/sessions/:id`는 `Origin` 없이 통과. 토큰이 있는 서버에서도 같은 규칙.
- native 도구 목록 · CLI 실행기용 Iris MCP 도구 목록에 승인 방식 · 프로젝트 · 프로필을 바꾸는 도구가 없음.
- 기록이 모델에게 가지 않음(`activeMessages`에 없음). 웹 한 줄 글 함수 시험.
- 시간에 기대지 않는다(W-05): 턴 상태를 DB에서 직접 만들어 시험한다.

## 보고에 적을 것
바꾼 파일, 먼저 실패를 본 테스트, `npm run typecheck` · `npm test` · `npm run build:web` 결과 수, 실제 브라우저(임시 `IRIS_HOME`, 4747 아닌 포트)로 같은 출처 PATCH에 `Origin`이 붙어 통과하는지와 `npm run dev:web`(있으면) 경유도 통과하는지 — 못 봤으면 못 봤다고. 뒤 단계가 쓸 함수 이름. 계획과 다르게 한 것과 이유.
