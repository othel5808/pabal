# 네이버 한 번에 추가 · 서비스 목록 · CLI connect new

`docs/login-accounts-plan.md`의 login-02단계다. 그 문서의 3.1 · 3.3 · 3.4 · 6 · 7절과, login-01이 만든 것(계정 없이 시작하는 Google 로그인 — 함수 · API 이름은 login-01의 보고와 코드에서 확인한다)을 먼저 읽는다. 만들 것: ① **네이버 계정을 아이디 + 앱 비밀번호만으로, 접속 시험을 통과한 뒤에 한 번에 추가**하는 서버 쪽과 API, ② 화면이 쓸 **서비스 목록** API, ③ CLI **`iris connect new google|naver`**, ④ 에이전트 셸에서 `iris connect`로 계정을 바꾸는 명령 막기. 웹 화면은 login-03이다. npm 패키지를 더하지 않는다.

login-01의 결과(계정 없이 시작하는 로그인)가 브랜치에 없으면 지어내지 말고 멈추고 보고한다.

## 먼저 읽을 것
- `src/connect/accounts.ts`(`PRESETS.naver` — 주소가 블로그 출처 · 미확인이라는 주석, `addConnection`, `setConnectionSecret`, `cleanName`), `src/connect/secrets.ts`(`checkSecret`, 보관소).
- `src/connect/calendar.ts`의 `testCalendarConnection` · 어댑터 만들기(`defaultAdapters(db).create({connection, secret, store})`), `src/connect/mail.ts`의 `testMailConnection` · `defaultMailAdapters`. 앱 비밀번호 계정은 어댑터가 받은 `secret`으로 붙는다는 것을 확인한다.
- `src/cli/connect.ts`(`readSecret` — 터미널이면 가려 두 번, 아니면 표준 입력 한 줄; `SECRET_FLAGS`; `login` 명령의 루프백 · 붙여넣기 기다림), `src/cli/main.ts`의 도움말.
- `src/agent/tools.ts`의 `keychainRead`와 그것을 부르는 곳(Iris 대화의 `bash` · `process`, 바깥 CLI 대화의 명령 실행 판정), `test/connect.test.ts`의 차단 시험.
- `docs/research/connect-calendar-mail.md` 3절(네이버) 전체.

## 만들 것
1. **앱 비밀번호로 한 번에 추가** `addAccountWithSecret(db, store, { preset: 'naver', username, calendar, mail, secret }, actor, opts?)`(이름은 코드에 맞춰):
   - 입력 검사(아이디 필수 · 기능 하나 이상 · `checkSecret`), 비밀값을 받는 경로를 이것과 기존 `PUT …/secret` 말고 늘리지 않는다.
   - **먼저 접속 시험**: 저장하지 않은 계정 모양(미리 설정의 서버 주소)과 받은 비밀값으로, 켠 기능마다 어댑터를 만들어 시험한다(캘린더 목록, IMAP 로그인 · 메일함 목록). 시험 중에 DB · 보관소에 아무것도 쓰지 않는다. 시험 함수가 저장된 계정만 받으면, 저장하지 않은 계정 모양을 받는 작은 함수로 나눈다(기존 `test…Connection` 동작은 그대로).
   - 하나라도 실패하면 만들지 않는다. 돌려주는 결과에 기능별 성공 · 실패와 오류의 종류 · 쉬운 글 · 다음에 할 일(비밀값을 지운 글)을 싣는다.
   - 통과하면 한 잠금 안에서: 같은 미리 설정 · 같은 아이디(대소문자 무시)의 계정이 있으면 만들지 않고 "그 계정의 앱 비밀번호 바꾸기" 안내로 거절(409), 없으면 계정 행을 만들고(표시 이름 "네이버 <아이디>", 겹치면 " (2)") 보관소에 넣는다. 보관소에 넣다 실패하면 계정 행도 남기지 않는다.
   - 만든 뒤 첫 동기화를 login-01의 실행 고리로 돌리고 결과를 돌려준다(또는 상태로 읽게 한다 — login-01이 정한 모양을 따른다).
   - 아이디의 꼴(`@naver.com`)은 바꾸지 않는다(계획 6절 13).
   - 이 함수는 `custom` 미리 설정에도 쓸 수 있게 만들되 이번 화면 · CLI는 네이버에만 쓴다.
2. **서비스 목록** `GET /api/connection-services`: 계정 추가 첫 화면이 그대로 그릴 수 있는 목록.
   - `google`: 방식 `oauth`, 클라이언트가 준비됐는지(ID · secret 있음/없음만), 준비 절차(login-01 공급자 표의 것), 같은 공급자의 OAuth 계정이 이미 있는지(있으면 "Personal 클라이언트는 만든 계정 하나만 로그인됩니다" 한 줄 — 계획 2절), 기능별 범위와 까닭.
   - `naver`: 방식 `app_password`, 준비 순서(**조사 문서 3.4 · 3.3에 있는 것만**: 2단계 인증 켜기, 애플리케이션 비밀번호 만들기 — 경로 nid.naver.com → 보안설정 → 2단계 인증 관리 → 애플리케이션 비밀번호 관리 → 생성, 16자리 · 다시 볼 수 없음, 메일을 쓰면 네이버 메일 환경설정 → POP3/IMAP 설정 → IMAP/SMTP 사용함), 출처가 블로그 · 미확인이라는 표시.
   - `microsoft`: `ready: false`, 까닭 "메일 · 캘린더를 읽는 기능이 아직 없습니다(계획 단계 10)". 공급자 항목은 만들지 않는다.
   - `custom`: 방식 `manual`(지금의 추가 대화상자).
   - 비밀값 · 클라이언트 ID 외의 설정 값은 싣지 않는다.
3. **API** `POST /api/connections/quick` `{preset:'naver', username, calendar, mail, secret}` → 결과(만들었으면 계정 + 시험 · 동기화 결과, 못 만들었으면 기능별 실패). 응답 · 이벤트 · 오류 글에 비밀값이 없다. 기존 경로의 인증을 따른다.
4. **CLI `iris connect new`**:
   - `iris connect new google [--calendar on|off] [--mail on|off] [--timeout <분>]`: login-01의 로그인을 시작해 범위와 까닭, 로그인 주소, 두 길(같은 컴퓨터면 자동, 다른 컴퓨터면 주소창 주소를 붙여 넣기) 안내를 보인다. 루프백으로 오거나 표준 입력에 붙여 넣어지면 이어서, 만든 계정(또는 "기존 계정 OOO에 넣음")과 첫 동기화 결과를 보인다. 클라이언트가 없으면 `iris connect oauth-client google`을 먼저 하라고 알리고 종료 코드 1. 실패면 종료 코드 1.
   - `iris connect new naver --user <아이디> [--calendar on|off] [--mail on|off]`: 준비 순서를 짧게 보이고, 앱 비밀번호를 `readSecret`으로 받는다(터미널이면 가려서, 아니면 표준 입력 한 줄). **`--password` · `--secret` 같은 비밀값 인자는 거절한다**(`SECRET_FLAGS`). 시험 결과를 기능별로 보이고, 만들었으면 계정과 첫 동기화 결과. 실패면 종료 코드 1.
   - 출력에 코드 · 토큰 · secret · 앱 비밀번호가 없다. `iris connect` 도움말 · `src/cli/main.ts` 도움말에 넣는다.
5. **에이전트 셸에서 막기**: `keychainRead` 곁에 같은 방식(글자 모양)의 판정을 두고, 같은 자리에서 승인 방식과 상관없이 거부한다: `iris connect`의 `new` · `add` · `login` · `logout` · `secret` · `oauth-client` · `rm` · `set`. `list` · `show` · `test`는 막지 않는다. 거부 글은 "연결 계정의 추가 · 로그인 · 로그아웃은 사용자가 화면이나 터미널에서 직접 합니다". README에 이것도 약한 장치라고 적는다. 큐 작업자 환경(`src/engine/guard.ts`)은 고치지 않는다(계획 7.1).
6. README: 기능 표의 연결 계정 행(네이버 한 번에 추가, 서비스 목록), 명령 표에 `iris connect new`, API 목록. 확인한 것만.

## 지켜야 할 규칙 (이 단계의 범위)
- 앱 비밀번호는 보관소에만 둔다. DB · 로그 · 이벤트 · 오류 글 · API 응답 · **명령 인자** · 에이전트에게 가는 글에 넣지 않는다. 시험 중 오류 글에서 비밀값을 지운다(`redact`).
- 계정은 접속 시험을 통과한 뒤에만 만들어진다. 실패 · 중단 뒤에는 계정 행도 보관소 항목도 남지 않는다.
- Google 쪽 규칙(state · 확인된 주소 · 겹침 · 세대 · 제한 시간)은 login-01의 것을 그대로 쓰고 CLI에서 다시 만들지 않는다. CLI 프로세스의 로그인도 login-01의 잠금 · 세대로 서버 프로세스와의 겹침을 가른다 — 새 통로를 열지 않는다(작업 기준 W-03).
- 접근 토큰을 프로세스끼리 나누려고 보관소에 쓰지 않는다.
- 막는 범위: 사람의 화면 · CLI 조작, API 요청, 에이전트의 셸 명령(글자 모양). 변수 · `eval` · 쪼갠 이름 · 직접 API 호출(`curl`)로 돌아가는 것은 이 장치가 놓친다 — 범위 밖으로 적는다.

## 테스트 (필수, 먼저 쓴다)
가짜 CalDAV · 가짜 IMAP 서버(앱 비밀번호를 확인하게), 가짜 OAuth 서버, 메모리 보관소 · 시험용 파일 보관소만 쓴다.
- 네이버 한 번에 추가: 맞는 아이디 · 비밀번호 → 계정 하나 + 보관소에 비밀값 + 첫 동기화 결과. **비밀번호가 틀림 · 메일만 실패 · 서버에 닿지 못함 → 계정 0개, 보관소 비어 있음**, 기능별 실패가 결과에 있다.
- 같은 아이디로 다시 추가 → 409, 계정이 늘지 않고 기존 비밀값은 그대로.
- 비밀값이 DB 파일 · 이벤트 · API 응답 · CLI 출력 · 오류 글에 없다(알아볼 수 있는 가짜 값으로 찾는다).
- 서비스 목록: 클라이언트 없음/있음에 따라 `google`의 준비 상태가 바뀐다, `microsoft`는 `ready: false`, 비밀값 없음.
- CLI(`test/oauth.test.ts`의 CLI 시험 짜임을 따른다): `iris connect new google`이 붙여넣기 길 · 루프백 길로 계정을 만들고 동기화 결과를 보인다. 같은 주소로 다시 하면 계정이 늘지 않는다. `iris connect new naver --user …`가 표준 입력의 비밀번호로 만든다. `--password x`는 거절된다. 실패면 종료 코드 1.
- 에이전트 셸 판정: 위 바꾸는 하위 명령은 거부, `iris connect list` · `show` · `test`와 무관한 명령은 그대로.
- 기존 시험은 고치지 않고 그대로 통과한다.

## 하지 않을 것
- 웹 화면을 고치지 않는다(login-03).
- 네이버 OAuth(네이버 아이디로 로그인)를 만들지 않는다 — 메일 API가 없다(계획 2절).
- 조사 문서에 없는 네이버 경로 · 설정 이름을 지어내지 않는다. 서버 주소 미리 설정을 바꾸지 않는다.
- Microsoft 항목 · Graph 코드를 만들지 않는다. `src/engine/`을 고치지 않는다.
- 실제 네이버 · Google 서버에 접속하지 않는다.

## 보고에 적을 것 (공통 규칙의 것과 함께)
- 사용자가 실제로 할 순서: 네이버(2단계 인증 → 앱 비밀번호 만들기 → IMAP/SMTP 켜기 → `iris connect new naver --user <아이디>`), Google(클라이언트가 없으면 `iris connect oauth-client google` → `iris connect new google`).
- 뒤 단계(login-03)가 쓸 이름: 서비스 목록 응답 모양, 한 번에 추가 API의 결과 모양.
