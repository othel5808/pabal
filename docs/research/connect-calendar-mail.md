# 캘린더 · 메일 연결 방식 조사 (Google 우선)

2026-12-02 조사. `docs/planner-plan.md` 0단계 결과. 코드 변경 없음.

## 요약

1. **Google**: Calendar API v3(`syncToken`)와 Gmail API(`history.list`)를 OAuth "데스크톱 앱" 클라이언트 + 루프백(`http://127.0.0.1:포트`) + PKCE로 쓴다. 혼자 쓰면 Google 인증 플랫폼의 사용자 유형을 **Personal**로 두면 심사가 없고, 테스트 상태의 7일 토큰 만료도 없다. 다만 Gmail 읽기 · 초안 범위는 "restricted"다.
2. **Microsoft**: Graph(`/me/calendarView/delta`, `/me/mailFolders/{id}/messages/delta`, `/me/messages`, `/me/sendMail`)를 공개 클라이언트(PKCE 또는 기기 코드)로 쓴다. 필요한 위임 권한은 모두 관리자 동의가 필요 없다고 표시돼 있다. 다만 회사 테넌트의 정책이 사용자 동의를 막을 수 있다.
3. **Naver(개인)**: 공식 API는 일정 "추가"만 된다. 읽기 · 쓰기는 CalDAV, 메일은 IMAP · SMTP에 앱 비밀번호를 쓰는 수밖에 없다. 이 내용은 공식 문서로 확인하지 못했고 블로그로만 봤다. naver.com 도움말이 이 조사 도구에서 열리지 않았다.
4. **구현**: Google · Graph는 Node 22 내장 `fetch` + `node:crypto` + `node:http`만으로 충분하다(OAuth 흐름이 HTTP 요청 몇 개다). Naver의 IMAP · SMTP · CalDAV는 직접 구현하기에 무겁다. 이 부분만 패키지 도입을 따로 결정한다.
5. **큰 위험 한 가지**: Gmail 할당량 문서에 "2027-02-01부터 Workspace 데이터를 부르는 외부 AI 에이전트 · 비슷한 도구는 Workspace MCP 서버 또는 `gwscli`를 써야 한다"는 문구가 있다. Iris가 여기에 해당하는지는 확인하지 못했다. 그래서 Google 어댑터는 REST 호출을 한 곳에 모아 두어 교체할 수 있게 한다.

표기: 각 항목 끝의 주소가 그 사실을 확인한 출처다. "기억(미확인)"은 문서로 확인하지 않은 내용이다. "확인 못 함"에는 이유를 함께 적었다. 조사는 공식 문서를 읽기만 했다(가입 · 로그인 · 양식 제출 없음).

---

## 1. Google

### 1.1 인증 (OAuth)

**클라이언트 종류와 로그인 흐름**
- 클라이언트 종류는 **Desktop app**이다. https://developers.google.com/identity/protocols/oauth2/native-app
- 데스크톱 앱은 공개 클라이언트라서 비밀을 지킬 수 없다("Desktop apps are public clients and cannot keep secrets confidential"). 설치형 앱의 client secret은 "obviously not treated as a secret"이다. https://developers.google.com/identity/protocols/oauth2/native-app , https://developers.google.com/identity/protocols/oauth2
- 리디렉트는 루프백 `http://127.0.0.1:port` 또는 `http://[::1]:port`를 쓴다. 비어 있는 임의 포트에서 HTTP 리스너를 연다. `localhost`라고 쓰면 방화벽 문제가 생길 수 있다. https://developers.google.com/identity/protocols/oauth2/native-app
- PKCE는 항상 쓴다. S256을 권장한다. https://developers.google.com/identity/protocols/oauth2/native-app
- 쓸 수 없는 방식:
  - OOB(코드 복사 · 붙여넣기)는 "no longer supported"다.
  - 사용자 정의 URI 스킴도 "no longer supported"다.

  https://developers.google.com/identity/protocols/oauth2/native-app
- 범위를 나중에 더 받는 점진적 권한 부여는 설치형 앱에서 지원되지 않는다. 필요한 범위를 처음에 한 번에 요청한다. https://developers.google.com/identity/protocols/oauth2/native-app

**엔드포인트**
- 인가: `https://accounts.google.com/o/oauth2/v2/auth`
  - 매개변수: `client_id`, `response_type=code`, `redirect_uri`, `scope`, `code_challenge`, `code_challenge_method`, `state`
- 코드 교환: `POST https://oauth2.googleapis.com/token`
  - 매개변수: `client_id`, `client_secret`(선택), `code`, `code_verifier`, `grant_type=authorization_code`, `redirect_uri`
- 갱신: 같은 주소에 `client_id`, `client_secret`(선택), `grant_type=refresh_token`, `refresh_token`
  - (2026-12-03 보탬) `client_secret`이 데스크톱 앱 클라이언트에서 실제로 꼭 필요한지는 이 문서에서 확인하지 못했다. 구현(src/connect/oauth.ts)은 secret을 선택으로 두고, 있으면 코드 교환 · 갱신에 함께 보낸다. 실제 Google로는 확인하지 않았다.
- 폐기: `POST https://oauth2.googleapis.com/revoke`

출처: https://developers.google.com/identity/protocols/oauth2/native-app
- 설치형 앱에는 갱신 토큰이 "always returned"된다. https://developers.google.com/identity/protocols/oauth2/native-app
  - `access_type=offline`과 `prompt=consent`의 일반 동작은 이 페이지에 없다. 기억(미확인): 다시 동의할 때 갱신 토큰을 확실히 받으려고 `prompt=consent`를 붙이는 것이 관행이다.

**토큰 수명과 만료 조건**
- 접근 토큰: 수명 숫자는 문서에 없다("limited lifetimes"). 예시 응답에 `expires_in: 3920`이 있을 뿐이다. 응답의 `expires_in`을 따른다. https://developers.google.com/identity/protocols/oauth2
- 갱신 토큰이 죽는 경우: https://developers.google.com/identity/protocols/oauth2
  - 사용자가 앱 접근을 취소했다.
  - 6개월 동안 쓰지 않았다.
  - **사용자가 비밀번호를 바꿨고 토큰에 Gmail 범위가 있다.**
  - 계정당 살아 있는 갱신 토큰 수를 넘었다. 한 클라이언트 ID에 Google 계정당 100개이고, 넘으면 가장 오래된 것이 경고 없이 무효가 된다.
  - 시간 제한 접근이 끝났다.
  - Workspace 관리자가 범위를 제한했다(`admin_policy_enforced`).
  - 앱이 테스트 상태다. 범위가 이름 · 이메일 · 프로필뿐이 아니면 7일 뒤 만료된다.

**앱의 사용자 유형과 게시 상태 (가장 중요한 선택)**
- 사용자 유형은 세 가지다. https://support.google.com/cloud/answer/15549945
  - External: 모든 Google 계정.
  - Internal: 그 Cloud 조직의 구성원.
  - **Personal**: 앱을 만든 Google 계정 하나만.
- Personal의 성질: https://support.google.com/cloud/answer/15549945 , https://support.google.com/cloud/answer/13464323
  - 심사가 필요 없다.
  - 사용자 수 상한과 7일 테스트 토큰 만료가 적용되지 않는다.
  - 한 번 정하면 External · Internal로 바꿀 수 없다.
  - 설정은 별도 시작 화면(https://console.cloud.google.com/auth/overview/personal)에서 한다. 이 화면은 열어 보지 않았다(로그인 필요).
- External + Testing: https://support.google.com/cloud/answer/15549945
  - 테스트 사용자는 최대 100명이다.
  - 동의는 7일 뒤 만료되고, 오프라인 갱신 토큰도 함께 만료된다.
  - 그래서 Iris에 쓰면 **매주 다시 로그인해야 한다.**
- External + In production(미심사): 민감 · 제한 범위를 쓰면 "확인되지 않은 앱" 화면이 뜬다. 사용자는 누적 100명까지다. https://support.google.com/cloud/answer/15549945
  - (2026-12-03 보탬) 7일 만료는 위 출처에서 테스트 상태(Testing)의 조건으로만 적혀 있다. 미심사 운영 상태에도 7일 만료가 걸리는지는 출처에 없어 확인하지 못했다(미확인).
- 심사 면제: 혼자 쓰는 앱은 Personal로 만들 수 있다. 100명 미만, 개발 · 테스트용, Internal 전용도 면제다. https://support.google.com/cloud/answer/13464323 , https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification
- 심사를 받는다면:
  - restricted 범위 데이터를 서버에 저장 · 전송하면 보안 평가가 필요하고 매년 다시 받는다. 몇 주가 걸린다. https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification
  - sensitive 범위 심사는 최대 10일이 걸린다. 데모 영상과 개인정보처리방침이 필요하다. https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification
  - Iris는 개인용이므로 해당하지 않는다.

**Workspace(회사) 계정이면**
- 관리자가 Gmail · Calendar 같은 서비스를 "Restricted"로 두면 신뢰하지 않은 앱은 막힌다. 이미 받은 토큰도 폐기된다. https://knowledge.workspace.google.com/admin/apps/control-which-apps-access-google-workspace-data (support.google.com/a/answer/7281227에서 넘어감)
- 이 페이지의 고위험 Gmail 범위 목록에 gmail.readonly · compose · send · modify가 모두 들어 있다. 같은 출처.
- Personal 유형은 만든 계정 하나만 쓸 수 있다. 개인 Gmail 계정이 둘 이상이어도 Personal 프로젝트 하나를 함께 쓸 수 없다(계정마다 자기 프로젝트가 필요하다). 개인 gmail.com 계정의 프로젝트로 회사 계정을 연결할 수는 없다. 회사 계정은 External(테스트 또는 미심사 운영)이나 회사 조직의 Internal 앱이 필요하다. 이 결론은 위 사용자 유형 정의에서 추론했다.

### 1.2 캘린더 (Calendar API v3)

**읽기 · 쓰기**
- 기본 주소: `https://www.googleapis.com/calendar/v3`. https://developers.google.com/workspace/calendar/api/v3/reference/events/list
- 캘린더 목록: `GET /users/me/calendarList`. https://developers.google.com/workspace/calendar/api/v3/reference/calendarList/list
  - `syncToken`을 지원한다.
  - `maxResults`는 기본 100, 최대 250이다.
- 일정 목록: `GET /calendars/{calendarId}/events`. 기본 캘린더는 `primary`다. https://developers.google.com/workspace/calendar/api/v3/reference/events/list
  - `maxResults`는 기본 250, 최대 2500이다.
  - `singleEvents=true`면 반복 일정을 하나씩 펼친다. `orderBy=startTime`은 이때만 쓸 수 있다.
- 만들기: `POST /calendars/{id}/events`. 고치기: `PATCH /calendars/{id}/events/{eventId}`. https://developers.google.com/workspace/calendar/api/v3/reference/events/insert , https://developers.google.com/workspace/calendar/api/v3/reference/events/patch
  - `start`와 `end`는 필수다.
  - 반복 일정은 `start.timeZone`과 `end.timeZone`이 필수다.
  - `recurrence`에 DTSTART · DTEND를 넣지 않는다.
  - PATCH에서 배열 필드를 보내면 기존 배열을 통째로 덮어쓴다. 참석자 목록을 고칠 때 주의한다.
- `sendUpdates`의 값은 `all` / `externalOnly` / `none`이다. 문서의 기본값 표기("false")가 타입과 맞지 않아 기본값은 확인 못 함. https://developers.google.com/workspace/calendar/api/v3/reference/events/insert
  - Iris 권고: 계획의 정책은 "알림이 가지 않는 내 일정은 자동"이다. 그러니 자동 쓰기에는 항상 `sendUpdates=none`을 **명시**한다. 참석자가 있는 일정은 승인을 거친 뒤 `all`로 보낸다.
- 동시 수정 충돌: `If-Match` etag가 맞지 않으면 412 `conditionNotMet`이 난다. 다시 읽고 다시 적용한다. https://developers.google.com/workspace/calendar/api/guides/errors
- 참석자 관련 공유 속성(`guestsCanModify` 등)은 주최자만 바꿀 수 있다(403 `forbiddenForNonOrganizer`). 같은 출처.

**증분 동기화**
- 처음에 전체 목록을 받는다. `nextSyncToken`은 마지막 페이지에만 있으니 이것을 저장한다. 다음부터는 `syncToken`을 보내면 바뀐 것만 온다. https://developers.google.com/workspace/calendar/api/guides/sync
  - 삭제된 일정은 `status: "cancelled"`로 항상 포함된다.
  - 결과가 여러 페이지면 같은 `syncToken`에 `pageToken`을 붙여 마지막 페이지까지 받는다.
- `syncToken`과 함께 쓸 수 없는 매개변수: `iCalUID`, `orderBy`, `q`, `timeMin`, `timeMax`, `updatedMin`, `privateExtendedProperty`, `sharedExtendedProperty`. https://developers.google.com/workspace/calendar/api/v3/reference/events/list
  - 함정: 첫 전체 동기화에 `timeMin`을 쓰면(공식 예시는 1년 전) 이후 증분은 기간 제한 없이 모든 변경을 준다. 오래된 일정 변경도 들어오므로 저장소에서 걸러야 한다. 기간 제한을 걸 수 없다는 부분은 위 비호환 목록에서 추론했다.
- 토큰이 만료되면 410 Gone(`fullSyncRequired`)이 온다. 저장한 사본을 지우고 전체 동기화를 다시 한다. https://developers.google.com/workspace/calendar/api/guides/errors
- 푸시 알림은 HTTPS 웹훅이 필요하다. 유효한 인증서가 있어야 하고 Google 서버가 그 주소에 닿아야 한다. 알림은 100% 믿을 수 없다. https://developers.google.com/workspace/calendar/api/guides/push
  - 맥에서 도는 Iris는 받을 수 없다. **주기적 폴링 + syncToken**으로 한다.

**한도**
- 프로젝트당 분당 10,000 요청, 사용자당 분당 600 요청이다. 초과하면 403 `usageLimits` 또는 429가 온다. 지수 백오프로 다시 시도한다(`min(2^n + 무작위 ms, 32~64초)`). https://developers.google.com/workspace/calendar/api/guides/quota
- 한 캘린더에 짧은 시간에 몰아 쓰면 운영 한도(403 `quotaExceeded`, "Calendar usage limits exceeded")에 걸릴 수 있다. 숫자는 공개돼 있지 않다. https://developers.google.com/workspace/calendar/api/guides/quota , https://developers.google.com/workspace/calendar/api/guides/errors
- 동기화 시각을 정각에 두지 말고 ±25% 흔들라고 권한다. https://developers.google.com/workspace/calendar/api/guides/quota
- PATCH는 3 할당 단위다. https://developers.google.com/workspace/calendar/api/v3/reference/events/patch

**참고: Google CalDAV**
- OAuth 2.0만 된다. Basic 인증은 401이다. 엔드포인트는 `https://apidata.googleusercontent.com/caldav/v2/...`다. https://developers.google.com/workspace/calendar/caldav/v2/guide
- REST보다 나을 것이 없으므로 쓰지 않는다.

### 1.3 메일 (Gmail API)

**읽기**
- 기본 주소: `https://gmail.googleapis.com/gmail/v1/users/me/...`. 업로드는 `https://gmail.googleapis.com/upload/gmail/v1/...`다. https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.drafts/create
- `messages.list`: https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list
  - `q`는 Gmail 검색창 문법이다. `gmail.metadata` 범위로는 `q`를 쓸 수 없다.
  - `maxResults`는 기본 100, 최대 500이다.
  - 결과는 `id`와 `threadId`뿐이다.
- `messages.get`: `format`은 full / raw / minimal / metadata다. https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get , https://developers.google.com/workspace/gmail/api/guides/sync
  - 처음 한 번은 full이나 raw로 받아 보관한다.
  - 그 뒤에는 minimal로 라벨 변화만 본다.

**초안 · 발송**
- 초안: RFC 2822 메시지를 base64url로 인코딩한다. `POST /users/me/drafts`에 `{"message":{"raw":"..."}}`를 보낸다. https://developers.google.com/workspace/gmail/api/guides/drafts , https://developers.google.com/workspace/gmail/api/guides/sending
  - 초안 메시지는 고칠 수 없고 통째로 바꾼다.
  - 보내면 초안은 지워지고, 새 ID의 SENT 메시지가 생긴다.
- 발송: `POST /users/me/messages/send`(raw) 또는 `POST /users/me/drafts/send`(기존 초안). https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send , https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.drafts/send
- 답장을 같은 스레드에 붙이는 조건:
  - `Subject`가 일치한다.
  - `References`와 `In-Reply-To` 헤더가 RFC 2822를 따른다.

  https://developers.google.com/workspace/gmail/api/guides/sending
  - 요청 본문의 `threadId` 지정은 읽은 문서에 없어 확인 못 함. 기억(미확인): `message.threadId`도 함께 넣는다.
- 메시지 하나의 수신자는 API로 500명까지다. https://developers.google.com/workspace/gmail/api/reference/quota
- 사용자 발송 한도: https://support.google.com/mail/answer/22839 , https://knowledge.workspace.google.com/admin/gmail/gmail-sending-limits-in-google-workspace
  - 개인 Gmail은 하루 500통 또는 한 통 500명을 넘으면 막힌다.
  - Workspace는 하루 2,000통이다. 이 숫자는 페이지 요약으로 봤다.

**증분 동기화**
- 전체 동기화 때 가장 최근 메시지의 `historyId`를 저장한다. 그 뒤 `GET /users/me/history?startHistoryId=...`로 변경을 받는다. https://developers.google.com/workspace/gmail/api/guides/sync
  - 변경 종류는 `messageAdded` / `messageDeleted` / `labelAdded` / `labelRemoved`다.
  - `maxResults`는 최대 500이다.
- 이력은 "보통 최소 1주" 남지만 드물게 몇 시간뿐일 수 있다. 범위를 벗어나면 **404**가 오고 전체 동기화를 다시 한다. https://developers.google.com/workspace/gmail/api/guides/sync , https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.history/list
  - 캘린더(410)와 오류 코드가 다르다.
- 푸시는 Cloud Pub/Sub가 필요하다. pull 구독이면 공개 주소는 없어도 되지만 7일마다 `watch`를 갱신해야 한다. 사용자 기기에 설치된 앱에는 **폴링을 권장**한다. https://developers.google.com/workspace/gmail/api/guides/push

**한도**
- 프로젝트 분당 1,200,000 단위, 사용자 분당 6,000 단위다. https://developers.google.com/workspace/gmail/api/reference/quota
- 메서드별 단위:

  | 메서드 | 단위 |
  |---|---|
  | `messages.send`, `drafts.send` | 100 |
  | `drafts.create` | 10 |
  | `messages.list` | 5 |
  | `messages.get` | 20 (full · raw · html이면 60) |
  | `history.list` | 2 |

  같은 출처.
- 배치 요청은 100개까지지만 50개 이하를 권한다. n개짜리 배치는 n개 요청으로 센다. https://developers.google.com/workspace/gmail/api/guides/batch
- **2027 정책 위험**: 같은 할당량 페이지에 다음 문구가 있다. https://developers.google.com/workspace/gmail/api/reference/quota
  - "MCP requirement enforcement starts February 1, 2027. External AI agents or similar access tools calling Google Workspace data must use Google Workspace MCP servers or `gwscli`."
  - 2026-05-01자 메모: Standard Tier의 하루 5,000 요청은 MCP 서버에 적용된다. Scaled Tier 과금은 2027-04-01에 시작한다.
  - 개인이 자기 계정에 쓰는 로컬 도구가 "similar access tools"에 들어가는지 확인 못 함. 판단 기준이 문서에 없다.
  - 관련이 있을 수 있는 것: 데스크톱 클라이언트를 만드는 화면에 "Use this client for an AI-powered agent" 체크박스가 있다. 만든 뒤에는 바꿀 수 없다. https://developers.google.com/workspace/guides/create-credentials

**참고: Gmail IMAP · SMTP**
- `imap.gmail.com:993`, `smtp.gmail.com:465/587`이다. XOAUTH2를 지원한다. https://developers.google.com/workspace/gmail/imap/imap-smtp
- 앱 비밀번호는 "aren't recommended"다. 회사 · 학교 계정에서는 쓸 수 없고, 비밀번호를 바꾸면 폐기된다. https://support.google.com/accounts/answer/185833
- Google은 REST를 쓴다. IMAP은 MCP 정책 때문에 REST가 막힐 때의 대안으로만 남긴다.

### 1.4 최소 권한 범위 (Google)

표의 범위는 접두사를 뗀 이름이다. 실제로 요청할 때는 `https://www.googleapis.com/auth/`를 앞에 붙인다(예: `https://www.googleapis.com/auth/calendar.events.owned`).

Gmail 분류의 출처는 https://developers.google.com/workspace/gmail/api/auth/scopes 다. Calendar 범위 설명의 출처는 https://developers.google.com/workspace/calendar/api/auth 다. 메서드별 허용 범위의 출처는 각 레퍼런스 페이지다.

| 필요 | 범위 | 분류 · 비고 |
|---|---|---|
| 캘린더 목록 | `calendar.calendarlist.readonly` | calendarList.list가 허용한다. 분류는 Calendar 문서에 없다(콘솔 Data Access 화면에 표시된다고 함) |
| 일정 읽기 | `calendar.events.readonly` | 내 캘린더 + 구독한 캘린더 전체. 기억(미확인): sensitive |
| 내 일정 만들기 · 고치기 | `calendar.events.owned` | "내가 소유한 캘린더의 일정을 보고 · 만들고 · 바꾸고 · 지우기". events.insert와 patch가 허용한다. 공유받은 남의 캘린더에는 못 쓰므로 계획의 "내 일정" 정책과 맞는다 |
| 메일 읽기 | `gmail.readonly` | **restricted** |
| 메일 초안 | `gmail.compose` | **restricted**. 초안 관리와 **발송까지 포함**한다(drafts.send 허용) |
| 메일 보내기 | `gmail.send` | sensitive. 단 `drafts.send`는 `gmail.send`로 안 된다(messages.send만 된다) |

- 결론적 최소 집합: `calendar.calendarlist.readonly`, `calendar.events.readonly`, `calendar.events.owned`, `gmail.readonly`, `gmail.compose`.
  - `gmail.compose`가 이미 발송을 포함하므로 `gmail.send`는 따로 필요 없다.
  - **발송 승인은 범위로 막을 수 없다.** Iris 안의 도구 · 승인 단계로 막는다.
- `events.list`가 `calendar.events.owned`(또는 `.owned.readonly`)만으로 되는지는 확인 못 함. 레퍼런스가 "그 밖의 좁은 범위"라고만 적었다. 된다면 읽기도 `owned` 하나로 줄일 수 있지만, 구독 캘린더는 읽지 못한다.
- `gmail.modify`(읽기 + 초안 + 발송 + 라벨)는 범위가 더 넓으므로 쓰지 않는다. 읽음 표시 같은 라벨 변경이 필요해지면 그때 바꾼다.

### 1.5 사용자가 미리 할 일 (Google)

1. Google Cloud 콘솔에서 프로젝트를 하나 만든다. 혼자 쓴다면 Personal 사용자 유형으로 시작한다(https://console.cloud.google.com/auth/overview/personal). 이 화면 자체는 로그인이 필요해 열어 보지 못했다. https://support.google.com/cloud/answer/15549945
2. API 라이브러리에서 **Google Calendar API**와 **Gmail API**를 사용 설정한다. https://developers.google.com/identity/protocols/oauth2/native-app
3. 메뉴 → Google Auth Platform → **Branding**에서 "Get Started"를 누른다. 앱 이름, 지원 이메일, Audience(사용자 유형), 연락처를 넣고 사용자 데이터 정책에 동의한다. https://developers.google.com/workspace/guides/configure-oauth-consent
4. (External을 골랐다면) **Audience** → Test users에 자기 계정을 추가한다. 이 경우 7일마다 다시 로그인해야 한다. 같은 출처.
5. **Data Access** → Add or Remove Scopes에서 1.4의 범위를 추가한다. 같은 출처.
6. **Clients** → Create Client → Application type **Desktop app**을 고르고 이름을 넣어 만든다. "Use this client for an AI-powered agent" 체크박스는 나중에 바꿀 수 없으니 미리 정한다. https://developers.google.com/workspace/guides/create-credentials
7. 만들어진 **Client ID**와 **Client secret**을 Iris 연결 화면에 넣는다. secret은 비밀이 아니라고 문서에 적혀 있지만, 키체인에 함께 둔다.
8. Iris가 브라우저를 열면 로그인하고 동의한다. 미심사 앱이면 "확인되지 않은 앱" 경고가 뜰 수 있다.

**사용자가 넣는 비밀값**: Client ID, Client secret. 갱신 토큰은 Iris가 받아 키체인에 저장한다. 사용자가 다루지 않는다.

### 1.6 흔한 함정 (Google)

- 테스트 상태로 두면 7일 뒤 `invalid_grant`가 난다. https://support.google.com/cloud/answer/15549945
- 같은 클라이언트로 반복 로그인 테스트를 하면 계정당 갱신 토큰 100개 한도에 걸린다. 그러면 가장 오래된 토큰이 조용히 무효가 된다. https://developers.google.com/identity/protocols/oauth2
- 비밀번호를 바꾸면 Gmail 범위 토큰이 무효가 된다. 다시 로그인하라는 안내 흐름이 필요하다. 같은 출처.
- 프로젝트 단위로 토큰을 폐기하면 그 프로젝트의 모든 클라이언트 토큰이 무효가 된다. https://developers.google.com/identity/protocols/oauth2/native-app
- 동기화 실패 코드가 다르다. 캘린더는 410, Gmail은 404다.
- 캘린더 `sendUpdates`를 빠뜨리지 않는다(1.2).

---

## 2. Microsoft (Outlook · Microsoft 365, Graph)

### 2.1 인증
- 앱 등록의 지원 계정 유형에 "Any Entra ID Tenant + Personal Microsoft accounts"와 "Personal accounts only"가 있다. https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app
  - 이 페이지는 전제 조건으로 "An Azure account that has an active subscription"과 "A workforce or external tenant"를 적는다.
  - **개인 outlook.com 계정만으로 등록할 수 있는지는 확인 못 함.** 명시가 없다. 기억(미확인): 개인 계정은 디렉터리 없이 앱을 등록하는 것이 막혀 있어 무료 Azure 계정이나 개발자 테넌트가 필요하다.
- 공개 클라이언트용 흐름은 두 가지다.
  - **권한 부여 코드 + PKCE**: 공개 클라이언트는 secret을 쓰지 않는다. 데스크톱 리디렉트는 `http://localhost`다. 코드는 약 1분 안에 교환한다. https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow
  - **기기 코드**: `POST https://login.microsoftonline.com/{tenant}/oauth2/v2.0/devicecode`. https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-device-code
    - tenant는 `common` / `consumers` / `organizations`다.
    - 15분 안에 로그인해야 한다.
    - `interval` 초마다 토큰 엔드포인트를 폴링한다.
    - 개인 계정은 로그인을 한 번 더 요구받는다.
- 갱신 토큰은 `offline_access` 범위를 요청해야만 온다. https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow
- 수명:
  - 접근 토큰은 60~90분(평균 75분) 사이 무작위다. https://learn.microsoft.com/en-us/entra/identity-platform/access-tokens
  - 갱신 토큰은 SPA가 아니면 기본 90일이다. https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens
  - 쓸 때마다 새 갱신 토큰으로 바뀐다. **응답의 새 토큰을 매번 키체인에 다시 저장해야 한다.** 같은 출처.
  - 비밀번호를 바꾸거나 사용자 · 관리자가 토큰을 폐기하면 무효가 된다. 같은 출처.
- 관리자 동의: https://learn.microsoft.com/en-us/graph/permissions-reference
  - Calendars.Read, Calendars.ReadWrite, Mail.Read, Mail.ReadWrite, Mail.Send, offline_access, User.Read는 위임 권한 기준 "AdminConsentRequired: No"다.
  - 개인 계정에서도 동의할 수 있다고 표시돼 있다. offline_access의 개인 계정 표기만 없다.
  - 회사 테넌트는 기본적으로 관리자 동의가 필요 없는 권한에 사용자가 동의할 수 있다. 하지만 "검증된 게시자 앱만 사용자 동의 허용" 정책(`microsoft-user-default-low`)을 권장한다. https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/configure-user-consent
  - **개인이 만든 미검증 앱은 회사 테넌트에서 막힐 수 있다.** 그때는 관리자 동의가 필요하다.
  - 게시자 검증 문서(publisher-verification)는 404라 확인 못 함.

### 2.2 캘린더
- 증분: `GET /me/calendarView/delta?startDateTime=...&endDateTime=...`. https://learn.microsoft.com/en-us/graph/delta-query-events , https://learn.microsoft.com/en-us/graph/api/event-delta
  - 기간은 상태 토큰 안에 들어 있다. 이후에는 `@odata.nextLink`와 `@odata.deltaLink`만 따라간다.
  - `$select`는 지원되지 않는다. 캘린더마다 따로 추적한다.
  - 지운 일정은 `@removed`로 온다. 기간 밖 것도 올 수 있으니 직접 거른다.
  - 기간 없는 캘린더 delta는 beta뿐이다.
  - 토큰 만료 시의 동작(410 등)은 문서에 없어 확인 못 함.
- 만들기: `POST /me/events`(Calendars.ReadWrite). https://learn.microsoft.com/en-us/graph/api/user-post-events
  - **참석자가 있으면 초대가 자동으로 나간다.** 이것은 "can't be configured"다.
  - Iris 정책상 참석자가 있는 일정은 반드시 승인 뒤에만 만든다. Google처럼 `sendUpdates=none` 같은 도피구가 없다.
- 읽기 최소 권한: Calendars.Read. https://learn.microsoft.com/en-us/graph/api/event-delta
- (2026-12-03 보탬, 기억 · 미확인 — 10단계 전에 문서로 확인한다) 고치기: `PATCH /me/events/{id}`. 캘린더별 증분: `GET /me/calendars/{id}/calendarView/delta?startDateTime=...&endDateTime=...`(여러 캘린더를 따로 추적할 때).
- 범위를 "내 일정"으로만 좁히는 권한은 없다. Calendars.ReadWrite는 사용자 캘린더 전체에 쓴다. https://learn.microsoft.com/en-us/graph/permissions-reference

### 2.3 메일
- 증분은 폴더 단위다: `GET /me/mailFolders/{id}/messages/delta`. https://learn.microsoft.com/en-us/graph/delta-query-messages
  - `$filter`는 `receivedDateTime ge/gt`만 된다. 이때 최대 5,000통이다.
  - 지우거나 다른 폴더로 옮긴 메일은 `@removed`로 온다. https://learn.microsoft.com/en-us/graph/api/message-delta
  - 최소 권한은 Mail.ReadBasic이다. 본문이 필요하면 Mail.Read다. https://learn.microsoft.com/en-us/graph/api/message-delta , https://learn.microsoft.com/en-us/graph/permissions-reference
- 초안: `POST /me/messages`(Mail.ReadWrite). 초안함에 저장된다. https://learn.microsoft.com/en-us/graph/api/user-post-messages
- (2026-12-03 보탬, 기억 · 미확인 — 10단계 전에 문서로 확인한다) 메일 폴더 목록: `GET /me/mailFolders`(증분할 폴더 ID를 얻는다). 초안 고치기: `PATCH /me/messages/{id}`.
- 초안 보내기: `POST /me/messages/{id}/send`(Mail.Send). 202를 받고 보낸편지함에 저장된다. https://learn.microsoft.com/en-us/graph/api/message-send
- 바로 보내기: `POST /me/sendMail`(Mail.Send). https://learn.microsoft.com/en-us/graph/api/user-sendmail
  - 202는 처리 완료가 아니다.
  - `saveToSentItems`의 기본값은 true다.

### 2.4 최소 권한 범위 (Microsoft)
출처: 각 API 페이지와 https://learn.microsoft.com/en-us/graph/permissions-reference

| 필요 | 권한 |
|---|---|
| 일정 읽기 | Calendars.Read |
| 내 일정 만들기 · 고치기 | Calendars.ReadWrite (읽기 포함) |
| 메일 읽기 | Mail.Read |
| 메일 초안 | Mail.ReadWrite (읽기 포함) |
| 메일 보내기 | Mail.Send |
| 갱신 토큰 | offline_access |

최소 집합: `Calendars.ReadWrite Mail.ReadWrite Mail.Send offline_access` (+ 계정 식별용 `User.Read`)

### 2.5 사용자가 미리 할 일 (Microsoft)
1. Microsoft Entra 관리 센터 → 앱 등록 → 새 등록. https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app
   - 계정 유형: 개인과 회사를 모두 쓰면 "Any Entra ID Tenant + Personal Microsoft accounts"를 고른다.
   - 개인 계정만으로 테넌트 없이 등록되는지는 확인 못 함(2.1).
2. 인증 설정에서 모바일 · 데스크톱 플랫폼에 리디렉트 `http://localhost`를 추가한다. 기기 코드 흐름을 쓰려면 "공개 클라이언트 흐름 허용"을 켠다. 이 설정 메뉴 이름은 등록 빠른 시작 페이지에 없어 확인 못 함. 기억(미확인).
3. API 권한에 2.4의 위임 권한을 추가한다.
4. **애플리케이션(클라이언트) ID**를 Iris에 넣는다. 공개 클라이언트라 secret은 없다.

**비밀값**: 클라이언트 ID뿐이다. 이것은 비밀이 아니다. 갱신 토큰은 Iris가 키체인에 둔다.

### 2.6 한도 · 함정 (Microsoft)
- Outlook 한도는 앱 ID × 사서함마다 다음과 같다. https://learn.microsoft.com/en-us/graph/throttling-limits
  - 10분에 10,000 요청
  - 동시 요청 4개
  - 5분에 쓰기 업로드 150MB

  이 숫자는 페이지 요약으로 봤다. 문서도 한도가 바뀔 수 있다고 적는다.
- 429를 받으면 `Retry-After`를 따른다. Outlook 절에 명시는 없다(요약 기준). 기억(미확인): Graph 전반의 관행이다.
- 갱신 토큰이 매번 바뀌므로 저장에 실패하면 다음 갱신이 꼬일 수 있다. 다만 옛 토큰이 사용 즉시 폐기되지는 않는다. https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens

---

## 3. Naver (개인 naver.com)

**먼저 알아둘 것**: 이 조사 환경의 가져오기 도구가 help.naver.com, developers.naver.com, nid.naver.com을 열지 못했다(도구가 그 도메인을 막음). 검색 도구도 naver.com 도메인을 검색하지 않았다. 그래서 아래에서 "공식"은 Naver가 GitHub에 올린 개발자 문서 사본뿐이다. 나머지는 블로그 출처이고, 모두 **미확인**으로 다룬다. 실제 서버에 붙어 확인하는 일은 Naver 단계에서 한다.

### 3.1 캘린더
- **공식(GitHub 사본)**: 네이버 로그인 기반 캘린더 오픈 API는 **일정 추가만** 된다. https://raw.githubusercontent.com/naver/naver-openapi-guide/master/ko/login/calendar-api/calendar-api.md
  - 엔드포인트: `POST https://openapi.naver.com/calendar/createSchedule.json`
  - 본문: `calendarId`(`defaultCalendarId` 가능)와 `scheduleIcalString`(iCalendar 문자열)
  - 인증: `Authorization: Bearer {네이버 로그인 접근 토큰}`
  - 앱의 "API 권한관리"에서 캘린더를 켜지 않으면 403이 난다.
  - 읽기 · 고치기 · 지우기는 문서에 없다.
  - live 사이트(developers.naver.com)와 같은지는 확인 못 함(사이트가 열리지 않음).
- **미확인(블로그)**: CalDAV 서버는 `caldav.calendar.naver.com`이다. 아이디는 네이버 ID, 비밀번호는 **애플리케이션 비밀번호**다. 아이폰 캘린더에서 추가 · 삭제가 된다. https://extrememanual.net/41175
- 확인 못 함: 컬렉션 전체 경로, RFC 6578 sync-token 지원, ctag · etag 동작. 문서가 없다. 증분 동기화는 연결해 보고 정한다. sync-token이 없으면 ctag · etag를 비교한다.

### 3.2 메일
- **공식(GitHub 사본)**: 네이버 오픈 API 목록에 메일 API는 없다. https://raw.githubusercontent.com/naver/naver-openapi-guide/master/ko/apilist.md
- **미확인(블로그)**: https://extrememanual.net/60679 , https://smtpedia.com/naver-com-email-settings-pop3-imap-smtp/
  - IMAP `imap.naver.com:993`(SSL), SMTP `smtp.naver.com:465`(SSL) 또는 587(STARTTLS)이다.
  - 네이버 메일 → 환경설정 → POP3/IMAP 설정 → IMAP/SMTP 사용함을 켜야 한다. 기본은 꺼져 있다.
- 메일 OAuth(XOAUTH2)는 찾지 못했다. 앱 비밀번호 방식뿐인 것으로 보인다(미확인).
- 확인 못 함:
  - 초안함의 서버 폴더 이름. `\Drafts` 특수 폴더 표시로 찾는다.
  - IDLE · CONDSTORE · QRESYNC 지원. 서버의 CAPABILITY 응답으로 확인한다.
  - 공식 발송 한도. smtpedia는 하루 약 500명이라고 하나 출처가 없다.
- 증분 동기화(일반 IMAP 규약, 기억(미확인)): 폴더마다 UIDVALIDITY와 마지막 UID를 저장하고 새 UID만 가져온다. 서버가 CONDSTORE를 지원하면 MODSEQ로 플래그 변화도 받는다.

### 3.3 인증 (앱 비밀번호)
- **미확인(블로그)**: https://extrememanual.net/60679 , https://extrememanual.net/39613
  - 만드는 곳: nid.naver.com → 보안설정 → 2단계 인증 관리 → 애플리케이션 비밀번호 관리 → 생성.
  - 2단계 인증이 먼저 켜져 있어야 한다.
  - 16자리이고, 다시 볼 수 없다.
  - 2단계 인증이 켜져 있으면 일반 비밀번호로는 IMAP · SMTP가 안 된다.
- 2025-06-24부터 IMAP · SMTP에 2단계 인증과 앱 비밀번호가 의무라는 주장이 있다(wikidocs.net/344488). 그 페이지가 403이라 확인 못 함.
- 수명 · 갱신 개념은 없다. 사용자가 지우거나 2단계 인증을 끌 때까지 유효한 것으로 보인다(미확인).
- **최소 권한 범위**: 앱 비밀번호는 범위를 나눌 수 없다. 메일 전체와 캘린더 전체에 접근한다. 읽기 · 초안 · 발송의 구분은 전부 Iris 안에서 해야 한다.

### 3.4 사용자가 미리 할 일 (Naver, 미확인 경로)
1. 네이버 2단계 인증을 켠다(휴대폰 네이버 앱 필요).
2. 애플리케이션 비밀번호를 만든다. 메일용과 캘린더용을 따로 만들면 하나만 폐기할 수 있다.
3. 네이버 메일 환경설정에서 IMAP/SMTP를 켠다.
4. Iris에 **네이버 ID**와 **앱 비밀번호**를 넣는다.

### 3.5 참고: NAVER WORKS(업무용)는 다른 제품이다
- 캘린더 API(읽기 · 쓰기 · 삭제, 범위 `calendar` / `calendar.read`)와 메일 API(발송 · 목록 · 읽기 · 이동 · 삭제, 범위 `mail` / `mail.read`, 사용자 계정 토큰 필요)가 있다. https://developers.worksmobile.com/en/docs/calendar , https://developers.worksmobile.com/en/docs/mail
- 개인 naver.com 계정에는 적용되지 않는다.

---

## 4. Iris 구현 권고

### 4.1 패키지 없이 `fetch`로 충분한가
- **Google · Microsoft: 충분하다.**
  - OAuth는 다음으로 끝난다.
    1. 브라우저로 인가 URL을 연다.
    2. 루프백 HTTP 서버 한 번(`node:http`)으로 코드를 받는다.
    3. 토큰 엔드포인트에 form POST 두 종류(교환 · 갱신)를 보낸다.
  - PKCE는 `node:crypto`의 `randomBytes`와 `createHash('sha256')`이면 된다.
  - API는 JSON REST이고, 증분 동기화도 토큰 하나를 저장하는 일이다.
  - Gmail 초안 · 발송에는 RFC 2822 메시지를 직접 만들어야 한다. 텍스트 본문 + 기본 헤더(To/Cc/Subject/In-Reply-To/References, 한글 제목은 RFC 2047 인코딩)는 직접 만들 수 있다. 첨부 · HTML 다중 파트가 필요해지면 그때 다시 정한다.
  - Google 빠른 시작은 `googleapis`와 `@google-cloud/local-auth`를 쓴다. MS는 `@azure/msal-node`를 제공한다. 이 두 패키지는 위 몇 줄을 감싸는 것이라 런타임 의존 하나 원칙과 맞지 않는다. 4.3의 조사 결과도 참고한다.
- **Naver: fetch로는 부족하다.**
  - IMAP · SMTP는 TCP + TLS 소켓 프로토콜이다. `node:tls`로 직접 짤 수는 있지만 IMAP 응답 파서가 크다.
  - CalDAV는 HTTP(fetch)로 되지만 WebDAV XML과 iCalendar 파싱이 필요하다.
  - 이 단계에서 패키지를 쓸지 정한다. 후보는 4.3에 있다.
- 공통 권고:
  - 공급자 어댑터 안에 요청 함수 하나를 두고, 그 안에서 백오프 · 토큰 갱신 · 401 재시도를 처리한다. Google은 403/429, Graph는 429 + `Retry-After`다.
  - 동기화 토큰이 죽으면(Google 캘린더 410, Gmail 404) 전체 재동기화로 간다. 이 상태를 공급자와 무관한 모양으로 다룬다.
  - Gmail 2027 MCP 정책(1.3)에 대비해 Google 호출을 한 모듈에 모아 둔다.

### 4.2 macOS 키체인에 비밀값을 둘 때

**`security` 명령으로 다루는 방법**: 출처는 Apple man page 사본 https://keith.github.io/xcode-man-pages/security.1.html 이다.
- 저장: `security add-generic-password -a <계정> -s <서비스> -U -w`
  - `-U`는 있으면 갱신한다.
  - `-w`를 **맨 끝에 값 없이** 두면 비밀번호를 묻는다. man page가 이 방식을 "recommended"라고 적는다.
- 읽기: `security find-generic-password -a … -s … -w`. 비밀번호만 출력한다.
- 지우기: `security delete-generic-password -a … -s …`

**주의할 점**
- **비밀값을 `-w <값>` 인자로 넘기지 않는다.** 명령줄 인자는 같은 기기의 다른 프로세스가 `ps`로 볼 수 있다. 이것은 일반적인 OS 동작이고 man page에 경고는 없다. 기억(미확인).
  - `-w`를 끝에 둘 때 나오는 프롬프트가 파이프로 넘긴 stdin을 읽는지, 터미널을 직접 읽는지는 확인 못 함. man page에 없다.
  - 구현 단계에서 맨 먼저 실험으로 확인한다. 안 되면 아래 다른 방법을 쓴다.
- **접근 제어**: man page에 따르면 기본으로 "항목을 만든 애플리케이션"이 경고 없이 접근한다.
  - `security` CLI로 만들면 신뢰받는 앱이 `node`가 아니라 `/usr/bin/security`가 된다(man page 규칙에서 추론). 그러면 같은 사용자의 아무 프로세스나 `security find-generic-password -w`로 프롬프트 없이 읽을 수 있을 가능성이 크다. 확인 못 함.
  - Iris의 위협 모델이 "같은 사용자의 다른 프로세스는 믿는다"면 받아들일 수 있다. 하지만 **에이전트가 셸 도구로 같은 명령을 돌릴 수 있다**는 점은 Iris에 특유한 위험이다. 에이전트 셸 도구에서 `security find-generic-password`(특히 `-w`, `-g`)를 차단 목록에 넣는다.
  - `-A`(모든 앱 허용)는 man page가 "insecure"라 하니 쓰지 않는다.
- 크기 제한은 문서에 없다. 갱신 토큰(수백 바이트)과 앱 비밀번호는 문제없을 것으로 본다. 기억(미확인).
- 항목 이름 규칙 제안:
  - 서비스는 `iris.<공급자>`, 계정은 `<연결 ID>`로 한다. 계정 이메일을 넣지 않으면 키체인 목록에서 개인정보가 덜 드러난다.
  - 값에는 갱신 토큰 하나만 둔다. 접근 토큰은 메모리에만 둔다.
  - Google client secret은 별도 항목으로 둔다.
- Microsoft는 갱신할 때마다 새 갱신 토큰이 오므로 매번 키체인에 덮어쓴다(2.1). Google도 응답에 새 갱신 토큰이 있으면 덮어쓴다.
- 로그 · DB · 에이전트 지시에 토큰이 새지 않도록 다음을 지킨다.
  - 요청 함수의 오류 메시지에서 `Authorization` 헤더와 form 본문(`refresh_token`, `code`, `code_verifier`)을 지운다.
  - 메일 원문을 DB에 사본으로 둘 때도 헤더에 토큰이 들어가는 일은 없지만, 오류 덤프는 조심한다.

### 4.3 패키지 후보 (도입할 때의 근거)

| 용도 | 후보 | 사실 | 판단 |
|---|---|---|---|
| Google 전체 | `googleapis` (+ `@google-cloud/local-auth`) | Google 빠른 시작이 쓴다. 풀었을 때 약 246MB, 파일 2,225개다. https://developers.google.com/workspace/calendar/api/quickstart/nodejs , https://registry.npmjs.org/googleapis/latest | 쓰지 않는다. fetch로 충분하다 |
| MS 인증 | `@azure/msal-node` | v7.2.4, MIT, 의존성은 `@azure/msal-common`과 `jsonwebtoken`. https://raw.githubusercontent.com/AzureAD/microsoft-authentication-library-for-js/dev/lib/msal-node/package.json | MS는 raw HTTP를 "권장하지 않는다". https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow 그래도 흐름은 표준 OAuth라 fetch로 시작한다. 문제가 생기면 다시 본다 |
| MS 토큰 캐시 | `@azure/msal-node-extensions` | macOS에서 키체인을 쓴다. 미리 컴파일된 네이티브 바이너리가 들어 있다. https://github.com/AzureAD/microsoft-authentication-library-for-js/tree/dev/extensions/msal-node-extensions | 쓰지 않는다(네이티브) |
| 키체인 | `keytar` | 2022-12-15에 보관(archived)됐다. https://github.com/atom/node-keytar | 쓰지 않는다 |
| 키체인 | `@napi-rs/keyring` | v2.1.2, MIT. 의존성은 없고 플랫폼별 네이티브 바이너리가 optionalDependencies로 온다. keyring-rs 바인딩이다. https://github.com/Brooooooklyn/keyring-node | `security` CLI의 stdin · 접근 제어 문제가 풀리지 않을 때의 대안이다. 만든 앱이 `node`가 되는 효과가 있을 수 있다(미확인) |
| IMAP (Naver) | `imapflow` | v2.12.2, MIT(2021년에 AGPL에서 MIT로 바뀜). 의존성 8개. IDLE · CONDSTORE · QRESYNC를 지원한다. https://github.com/postalsys/imapflow , https://raw.githubusercontent.com/postalsys/imapflow/master/CHANGELOG.md | Naver 메일을 하게 되면 1순위다 |
| SMTP · 메시지 작성 | `nodemailer` | v10.6.3, MIT-0, **런타임 의존성 없음**. 같은 패키지 안의 MailComposer가 RFC 822 원문(Buffer)을 만든다. https://nodemailer.com/ , https://nodemailer.com/extras/mailcomposer | Naver SMTP에 쓴다. Gmail 원문 작성(첨부 · 다중 파트)에도 쓸 수 있다. 의존성이 없어 부담이 가장 적다 |
| CalDAV (Naver) | `tsdav` | v2.5.2, MIT, 의존성 2개(`debug`, `xml-js`). sync-collection REPORT(RFC 6578)를 지원하고, 안 되면 ctag 방식으로 자동 전환한다. 사용자 정의 fetch도 받는다. https://github.com/natelindev/tsdav , https://raw.githubusercontent.com/natelindev/tsdav/main/src/collection.ts | Naver 캘린더를 하게 되면 1순위다 |

- Node 22 내장 기능:
  - `fetch`는 v21부터 실험 기능이 아니다. https://nodejs.org/docs/latest-v22.x/api/globals.html
  - `crypto.randomBytes`와 `createHash`는 Stable이다. https://nodejs.org/docs/latest-v22.x/api/crypto.html
  - Buffer의 `'base64url'` 인코딩은 패딩이 없다(PKCE와 Gmail raw에 그대로 쓴다). https://nodejs.org/docs/latest-v22.x/api/buffer.html
  - `http.createServer().listen(port, '127.0.0.1')`. https://nodejs.org/docs/latest-v22.x/api/http.html
- **결론**:
  - Google 단계(5 · 8 · 9)는 **추가 패키지 0개**로 간다.
  - Naver 단계에서는 `nodemailer`(의존 0) · `imapflow` · `tsdav` 도입을 그때 결정한다. 지금 규칙(런타임 의존 하나)을 바꾸는 일이므로 사용자 결정이 필요하다.

---

## 5. 확인하지 못한 것 (모음)

| 항목 | 이유 |
|---|---|
| Iris가 Gmail "2027-02-01 MCP 요구"의 대상인지 | 문서에 판단 기준이 없다 |
| Google Personal 사용자 유형 시작 화면의 실제 절차 | 콘솔 로그인이 필요하다 |
| Calendar 범위별 sensitive/restricted 분류 | Calendar 범위 문서에 분류가 없다 |
| `events.list`가 `calendar.events.owned`만으로 되는지 | 레퍼런스가 "좁은 범위들"이라고만 적었다 |
| Calendar `sendUpdates` 기본값 | 문서 표기("false")가 타입과 맞지 않는다 |
| Gmail 답장 시 `threadId` 지정 방법 | 읽은 페이지에 없다(리소스 페이지는 열지 않았다) |
| 개인 MS 계정만으로 앱 등록이 되는지 | 문서가 테넌트 · 구독을 전제로 적고, 개인 계정 경우는 명시가 없다 |
| Graph delta 토큰 만료 동작, Outlook 429 대응 문구 | 문서에 없다. 한도 숫자는 요약으로 봤다 |
| MS 게시자 검증 | 문서가 404였다 |
| Naver의 모든 공식 도움말(IMAP · SMTP · 앱 비밀번호 · CalDAV) | 조사 도구가 naver.com을 열거나 검색하지 못했다 |
| Naver CalDAV sync-token, IMAP 확장 지원, 초안함 이름, 발송 한도 | 문서를 찾지 못했다. 서버 응답으로 확인해야 한다 |
| `security add-generic-password -w`(끝)이 stdin 파이프를 읽는지, CLI로 만든 항목을 누가 프롬프트 없이 읽는지 | man page에 없다. 구현 때 실험한다 |
| 키체인 항목 크기 제한 | 문서에 없다 |
