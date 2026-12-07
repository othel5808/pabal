# Iris 인수인계 문서

> 기준 커밋 `913153e` (커밋 시각 2026-12-05 22:35:57 +0900, 브랜치 `iris/<작업 ID>` ← 기준 `planner-next`) · 쓴 날 2026-12-05 · 14절은 2026-12-03에 더함 · 이번 판(`11dd424..913153e`의 커밋 125개 반영)에서 머리 줄 · 처음 보는 낱말 · 1 · 4 · 5.1절(1단계), 5.2 · 5.3 · 6절(2단계), 2 · 3 · 7 ~ 14절과 15절의 낡은 사실 한 단락(3단계)을 이 기준으로 고침. 5.4 · 5.5절은 이번 판에서 고치지 않았다. 이전 판 머리 줄: 기준 `11dd424`(2026-12-04 17:36)에서 머리 줄 · 1 · 2 · 4 · 5.1 · 8절, `57f6dfa` 기준으로 9 ~ 11 · 13 · 14절을 고침. 그 판에서 고치지 않은 절(3 · 5.2 ~ 5.5 · 6 · 7 · 12절)은 더 이전 판(기준 `afcc3f3`) 그대로다. 15절(Hermes 비교)과 11절 "정식 버전 전에 되돌릴 것"은 `11dd424` 뒤의 작업(t_mtvjbdhp · t_dkjz413r)이 이미 더했다
> **2026-12-06 덧붙임**(브랜치 `improve-20261206`, `96974a1..b7bf3dc`의 커밋 9개 — 2026-12-04 점검의 개선 후보 가운데 사용자 결정이 필요 없는 아홉 개(2 · 3 · 5 · 6 · 10 · 11 · 12 · 13 · 15)): 처음 보는 낱말 · 1 · 3 · 4 · 5.1 · 5.3 · 7 · 8 · 11 · 14절에 그 기능만 더하고 낡은 줄을 고쳤다. 다른 줄의 기준 커밋 · 행 번호는 `913153e` 그대로다(다시 대조하지 않음). 이 아홉 커밋이 운영 서버에 반영됐는지는 이 갱신에서 확인하지 않았다(9절).
> 코드에서 확인한 것만 적음 · 운영 사실은 에이전트가 알려 준 것(그 부분은 "에이전트가 알려 줌"으로 표시).
> 에이전트: 사용자를 대신해 CLI로 Iris를 부리는 AI 세션. 예전 글의 '운영자'다. 큐의 작업자 · 검토자, Iris 안의 대화 에이전트와는 다르다.

이 문서는 Iris를 처음 넘겨받는 사람(또는 에이전트)이 "무엇이 어디에 있고, 어떻게 돌리고, 어디를 고치면 되는지"를 찾아가게 만든 지도다. 문장마다 근거 파일(필요하면 함수)을 괄호로 단다. 경로는 저장소 뿌리 기준이다. 코드로 확인하지 못한 것은 "확인 못 함"이라고 적었다.

<a id="glossary"></a>
## 처음 보는 낱말

| 낱말 | 뜻 | 근거 |
|---|---|---|
| 데이터 홈 | Iris가 DB · 로그 · 작업 폴더를 두는 폴더. 기본 `~/.iris`, `IRIS_HOME` 또는 `--home`으로 바꾼다 | `src/core/util.ts` `resolveHome` |
| 작업(큐 작업) | 넣으면 엔진이 작업자에게 맡겨 실행하는 일. 표 `tasks` | `src/core/tasks.ts` |
| 할 일 | 사용자가 적어 두기만 하는 목록. 실행되지 않는다. 표 `todos` | `src/core/todos.ts` |
| 예약 실행(일정) | 정해진 때에 작업을 큐에 넣는 cron. 표 `schedules`. 캘린더 일정과 다르다 | `src/core/schedules.ts` |
| 캘린더 일정 | 연결 계정(CalDAV)에서 가져온 사본. 표 `calendar_events` | `src/connect/calendar.ts` |
| 우편함 | AI 비서와 깃 저장소로 주고받는 편지(`iris mailbox`). 이메일이 아니다 | `src/gateway/mailbox.ts` |
| 메일 | 연결 계정의 IMAP 사본 · SMTP 보내기(`iris mail`) | `src/connect/mail.ts` |
| 확인함 | 사용자가 결정할 일이 모이는 곳. 만료되지 않는다. 표 `inbox` | `src/core/tasks.ts` `addInbox` · `resolveInbox` |
| 실행기(runner) | 일을 실제로 돌리는 것: `native`(Iris 자체 대화 루프) · `claude` · `codex` · `agy` · `shell` · `fake` | `src/core/config.ts` `RUNNERS` |
| AI 계정 | 실행기가 쓰는 로그인/공급자(표 `accounts`). 아래 "연결 계정"과 다르다 | `src/core/config.ts` |
| 연결 계정 | 캘린더 · 메일 서버에 붙는 계정(표 `connections`) | `src/connect/accounts.ts` |
| 프로필 | 역할. 실행기 · AI 계정 · 모델 · 승인 방식 · 지침을 묶는다(표 `profiles`) | `src/core/config.ts` |
| 프로젝트 | 저장소 하나와 "기준 브랜치 · 검증 명령 · 반영 방식 · 검토자"(표 `projects`) | `src/core/config.ts` |
| 증거 | 시스템이 직접 돌린 검증 · 리뷰 · 반영의 결과(표 `evidence`). 작업자의 자기보고와 구분한다 | `src/core/tasks.ts` `addEvidence` |
| 막는 결함 · 권고 | 독립 리뷰의 지적. 막는 결함(`blocking`)은 반영을 막고, 권고(`advisory`)는 막지 않는다(표 `findings`) | `src/engine/engine.ts` `stageReview` |
| 교훈 | 실패 · 리뷰 지적에서 만든 한 줄 지침. 다음 실행의 지시에 실린다(표 `lessons`) | `src/core/learning.ts` |
| 가드 | 문구(교훈)로 안 막히는 실패를, 프로젝트 검증 명령으로 바꿔 시스템이 직접 확인하게 하는 것 | `src/core/effects.ts` `lesson_guard` |
| 대리 스크립트(shim) | 작업자 환경의 PATH 맨 앞에 두는 `git` · `gh` · `security` 가짜 명령. 위험한 하위 명령만 막는다 | `src/engine/guard.ts` `ensureShims` |
| 진행 단계 | 대화 안에서 에이전트가 자기 진행을 적는 목록(도구 이름 `todo`). "할 일"과 다르다 | `src/agent/harness-ops.ts` |
| 모음 브랜치 | 큐 작업이 자동으로 반영되는 브랜치(`planner-next`). 운영 방식이다(코드 개념 아님) — 에이전트가 알려 줌 | 10절 |
| 작업 기준 | 작업자 · 검토자 · 지시서를 쓰는 쪽 · 에이전트 쪽이 지키는 기준(번호 V · W · B · O)과 그 문구가 왜 들어갔는지(사건 기록)를 모은 문서. 교훈(자동으로 쌓임)과 달리 사람이 쓴다 | `docs/working-rules.md`, 14절 |
| 예정 작업 | 제목 · 메모만 적어 큐에 올려 두고 엔진은 돌리지 않는 작업(상태 `planned`, 한국어 "예정"). 지시서를 붙여 대기열로 넘기거나(`task ready`) 엔진 밖에서 끝낸 일로 완료로 닫는다(`task done`) | `src/core/tasks.ts` `STATUSES` · `TASK_STATUS_KO` · `readyTask` · `finishPlannedTask` |
| 결정 필요 | 예정 작업에 붙인 "사용자가 정할 물음". 확인함 요청(종류 `plan_decision`, 선택지 "결정 답하기"(메모 필수) · "예정 취소")으로 올라가고, 답하기 전에는 그 작업을 대기열로 넘기거나 완료로 닫지 못한다 | `src/core/tasks.ts` `addPlanDecision` · `PLAN_DECISION_OPTIONS` |
| 사용자 몫 · 에이전트 몫 · 알림 | 확인함 요청을 종류별로 가른 것: "내가 정할 것"(user) · "에이전트가 처리할 수 있는 것"(agent) · 알림(notice). 표 하나(`INBOX_OWNERS`)에 두고 사용자만 설정 `inbox_owner`로 종류별 덮어쓴다. 표에 없는 종류는 사용자 몫. 사용자 몫은 사용자나 "사용자 말 옮김"으로만 닫힌다(yolo 때는 예외 — 아래) | `src/core/inbox-owner.ts`, `src/core/settings.ts` `checkInboxOwner` |
| 처리자 | 확인함 요청 · 작업 취소 등을 누가 했는지의 셋: **사용자**(`user:cli` · `user:web` · `user:discord:…` — 이름표 "사용자(CLI)" 등) · **에이전트**(`ext-agent:cli` — `--as agent`, 또는 에이전트 CLI 안에서 부르면 플래그 없이도) · **에이전트(사용자 말 옮김)**(에이전트가 `--on-behalf "<사용자 말>"`로 처리, 원문이 `inbox.relayed_words`에 남음). 감독 · 엔진 등은 그 밖(actor 그대로) | `src/core/decisions.ts` `inboxResolver` · `inAgentShell` · `AGENT_ENV_MARKERS`, `src/cli/main.ts` `noteActor` |
| yolo(큐) | 사용자가 켜 두는 동안(끌 때까지 또는 `--min N`분) 작업에 묶인 사용자 몫 확인함 요청을 에이전트 · 감독이 사용자 말 옮김 없이 닫을 수 있게 하는 전역 스위치(`iris yolo on|off|status`, 설정 `yolo`). 밖으로 나가는 것 · 사용자가 직접 해야 끝나는 것 · 대화에서 나온 요청은 풀리지 않는다. 그렇게 닫은 것은 `inbox.resolved_yolo=1`로 남고 "사용자 결정"으로 실리지 않는다. 켜고 끄기는 사용자 이름표만 | `src/core/yolo.ts`, `src/core/inbox-owner.ts` `YOLO_EXEMPT_GROUPS` |
| yolo(대화) | 큐의 yolo와 **따로** 켜는 대화 세션 하나의 스위치(`iris chat --yolo` · 대화 중 `/yolo` · 웹 설정 줄의 YOLO, 칸 `sessions.yolo`). 그 대화에서 도구 승인 물음을 건너뛴다 — Iris가 판정하는 실행기(native · Claude · Antigravity)에서는 외부 동작 · 보호 경로는 그대로 묻고, 키체인은 막는다. 개발 중에는 데이터 홈도 막지 않는다(11절 "정식 버전 전에 되돌릴 것"). **Codex 대화는 다르다**: 승인을 Iris에 물어 오는 통로가 없어 yolo가 바꾸는 것이 없다 — 읽기 전용 방식(계획 · 묻기)이면 쓰기 · 네트워크가 막힌 채이고, 수정 자동 · 자동 방식이면 작업 폴더 안 보호 경로(.env 등)도 묻지 않고 Codex 샌드박스 규칙대로 된다. 데이터 홈 읽기 · 키체인 접근에도 Iris의 거부 판정이 걸리지 않는다(yolo와 상관없이). 승인 방식(`permission_mode`)은 바꾸지 않는다. 사용자가 터미널 · 웹에서 직접 할 때만(`user:cli` · `user:web`) | `src/core/session-settings.ts` `setSessionYolo` · `SESSION_YOLO_ACTORS`, `src/agent/permissions.ts` `decide` · `YOLO_ALLOWS_DATA_HOME`, `src/agent/cli-turn.ts` `cliPermission` · `yoloRunnerNote` |
| 큐 멈춤 | 엔진이 큐 작업의 새 단계를 시작하지 않게 하는 전역 스위치(`iris queue pause\|resume\|status`, 설정 `queue_pause`). 돌던 실행은 끝까지 간다. 사용자 · 에이전트 모두 켜고 끈다. 큐 yolo와 다르다 | `src/core/queue-pause.ts` |
| 고칠 영역 | 작업이 고칠 파일 · 폴더 글롭(`--touches`, 지시서의 `touches:` 줄). 같은 저장소에서 영역이 겹치는 작업은 작업 단계를 같이 돌지 않는다 | `src/core/overlap.ts` |
| 뿌리 원인(서 있는 까닭) | 끝나지 않은 작업이 진행되지 않는 맨 끝 원인 — 앞 작업 · 조각을 따라 내려가 실제로 무언가를 기다리는 작업에서 멈춘 것 | `src/core/blockers.ts` `rootBlocker` |
| 걸음 상한 | 작업 단계 실행 한 번의 걸음(도구 호출 수) 상한. 프로젝트 설정 `max_steps`(기본 250), 넘으면 실행을 끊고 시도 하나를 쓴다 | `src/core/db.ts` `DEFAULT_MAX_STEPS`, `src/engine/engine.ts` |
| 공용 보고 형식 | 사용자에게 보이는 보고 · 요청 · 승인 물음의 형식 — 첫 줄이 용건(사용자가 정할 것이 있으면 그것과 선택지), 그 아래 짧은 보고서(앞서 한 일 → 이번에 한 일 → 문제 · 요청 → 확인하지 못한 것). 글은 상수 하나에 두고 큐 작업자 · 감독 의견 지시문, 대화 에이전트의 시스템 프롬프트 · 묻는 도구 설명에 싣는다. 엔진이 올리는 확인함 요청 본문도 이 꼴(`askBody`) | `src/core/report-format.ts` `REPORT_FORMAT`, `src/engine/ask-body.ts` `askBody` |

---

<a id="at-a-glance"></a>
## 1. 한눈에

**Iris는** 에이전트에게 일을 맡기고, 그 결과를 **시스템이 직접** 검증하고, 다른 에이전트가 독립 검토하고, 통과하면 기준 브랜치에 반영까지 굴리는 하네스다. 그 위에 대화(터미널 · 웹 · Discord), 학습(교훈), 확인함, 할 일 · 캘린더 · 메일 연결이 붙어 있다(`README.md` 첫 절, `src/engine/engine.ts` 머리 주석).

- 저장소: `~/github/iris` (원격 없음 — 에이전트가 알려 줌). 이 문서는 작업 폴더(worktree)에서 썼다.
- 기준 커밋: `913153e`, 2026-12-05 22:35:57 +0900 (`git log -1 --format=%ci 913153e`). 이전 판의 기준은 `11dd424`(2026-12-04 17:36), 그 사이 커밋은 125개(`git log --oneline 11dd424..913153e | wc -l`).
- 테스트: `npm test` 1096개 중 1095 통과 · 1 건너뜀(실제 키체인 시험, `IRIS_TEST_KEYCHAIN=1`일 때만) · 0 실패 · 0 취소(약 197초). `npm run typecheck` 통과. (2026-12-05 이 판을 쓰며 한 번 돌린 결과 — 돌린 곳은 `913153e` 위에 문서 커밋만 더한 작업 폴더라 코드는 `913153e`와 같다.)

### 지금 되는 것

| 기능 | 근거 |
|---|---|
| 큐 작업: 작업 폴더 → 작업자 → 시스템 검증 → 독립 리뷰 → 빨리감기 반영, 상한에서 확인함 | `src/engine/engine.ts` |
| 대화: native(Anthropic · OpenAI 호환 API) · Claude Code · Codex · Antigravity(agy) CLI | `src/agent/loop.ts`, `src/agent/cli-turn.ts` |
| 도구 승인(plan · ask · edit · auto)과 확인함 | `src/agent/permissions.ts`, `src/core/tasks.ts` |
| 학습: 교훈 → 지시에 실림 → 쓰임 기록 → 판정 → 되돌리기 · 가드 후보 | `src/core/learning.ts` |
| 할 일(적어 두기만) | `src/core/todos.ts` |
| 연결 계정(여러 개) · 비밀값 키체인 보관 · CalDAV 캘린더 동기화 · 내 일정 쓰기 | `src/connect/` |
| 메일 읽기(IMAP 사본) · 초안 · 승인 뒤 보내기(SMTP) | `src/connect/mail.ts`, `mail-drafts.ts`, `smtp.ts` |
| Google OAuth 로그인(5b단계) | `src/connect/oauth.ts` |
| 웹 화면(React + Vite + Astryx), 실시간 갱신(SSE) | `web/src/`, `src/server/server.ts` |
| 스킬 마켓 · 외부 도구 서버(MCP) · Discord · 우편함 · OS 알림 · launchd 자동 시작 | `src/skills/`, `src/agent/mcp.ts`, `src/gateway/`, `src/cli/more.ts` |
| 작업 순서와 묶음: 앞 작업이 반영되면 시작(`--after`), 본문을 기준 브랜치의 파일에서 읽기(`--brief`), 반영 뒤 지시문 파일들을 작업으로 이어 올리기(`--then-briefs`) | `src/core/order.ts`, 커밋 `f988733` |
| 나누기: 프로젝트 `split auto`면 큰 change 작업의 작업자가 지시서만 쓰고, 반영 뒤 그 지시서들이 차례로 작업으로 올라감 · 대화는 도구 호출 수 문턱에서 나누기 알림 · 나누기 지시서만 바뀐 커밋은 검증 명령을 건너뜀(이벤트 `verify.skipped`) · 나눌 때는 지시서 밖 파일을 바꾸지 않음 | `src/core/order.ts` `splitOutcome` · `spawnChain`, `src/agent/split-nudge.ts`, `src/engine/engine.ts` 795 ~ 801행, `src/engine/prompt.ts` 19 · 32 · 48행, 커밋 `11cd3d4` · `1081bb4` · `64f5892` · `718dffc` · `51b758b`(t_q2hw9f8z) · `2a9d964`(t_ke1dsnve) |
| 기준 브랜치에서 읽어 지시문에 싣기: 작업 기준 문서(`rules_file`)는 작업 · 검토 지시문에, 공통 지시문(`common_brief`)은 작업자 지시문에만(검토 지시문에는 싣지 않음) | `src/engine/engine.ts`(이벤트 `rules.missing` · `common.missing` 근처) · `src/engine/rules.ts` · `src/engine/prompt.ts` `buildWorkPrompt`(인자 `common`), 커밋 `3822f56` · `f988733` |
| 멈춤 감독: 작업에 묶인 확인 요청에 감독 프로필이 의견을 붙이고, `fix`면 작업 하나에 정한 횟수까지 스스로 돌려보냄 · 오래 선 결정 알림 | `src/core/supervise.ts`, 커밋 `f02d845` |
| 확인함: 고른 뒤 일어난 일(결과) 표시 · "방금 처리한 것" · 가드 만들기 작업 · 다시 도는 선택지에서 작업자 바꿔 맡기기 | `src/core/tasks.ts` `resolveInbox` · `dismissInbox`, `src/core/effects.ts`, 커밋 `10e094c` · `bcfd0fe` |
| 검증 차례(같은 저장소의 검증은 `verify_parallel`개씩) · 부하로 흔들린 검증을 그 명령만 다시 돌려 가려냄(같은 커밋에서 `verify_retry_max`번, 기본 1 — 커밋 `3bad5a3`) | `src/engine/engine.ts`, `src/core/flaky.ts`, 커밋 `8a2f177` |
| 실행마다 토큰 · 걸음 기록, 계정별 실행 사용량(`iris usage --accounts`), Claude CLI가 알려 준 5시간 · 7일 사용률, 계정 사용량 표의 7일 칸에 CLI 작업 실행 수 | `src/core/usage.ts` `runUsageByAccount` · `recordRateLimits` · `cli_runs.week`, 커밋 `45ffdfb` · `54b4658` · `c5be4e2`(t_93174hqz) |
| 작업자 · 검증이 띄운 프로세스를 실행 표식으로 찾아 실행 뒤 · 엔진 재시작 때 정리 | `src/engine/leftover.ts` `sweepMarks`, 커밋 `4a98d2d` |
| 실제 CLI 로그인 점검: 계정마다 큐 작업자 환경 그대로(`iris doctor --live`, 서버 시작 때) | `src/engine/logincheck.ts`, 커밋 `6efb8ce` |
| 메모 · 추가 지시의 글쓴이 구분(`--as user\|agent`, `IRIS_ACTOR`) — 에이전트 글은 "사용자 결정"이 아닌 "에이전트 의견"으로 실림 | `src/cli/main.ts` `noteActor`, `src/core/decisions.ts`, 커밋 `29a796c` · `a21cc4e` |
| 로그인으로 연결 계정 추가: Google 로그인 한 번 · 네이버 아이디 + 앱 비밀번호 한 번(CLI `iris connect new`, 웹 계정 추가 화면) | `src/cli/connect.ts` `newCmd`, `src/connect/services.ts`, `web/src/pages/AddAccount.tsx`, 커밋 `b53abc0` · `d639dd8` · `811571a` |
| 대화 설정을 대화 안에서: 승인 방식은 턴 경계에서, 프로젝트 · 프로필은 첫 메시지 전에 바꾸고 그 뒤는 새 대화로 이어 감(`/project` · `/profile` · `/mode` · `/continue`, 웹 설정 줄) | `src/core/session-settings.ts`, `src/core/turn-boundary.ts`, `src/core/chat-commands.ts`, 커밋 `d51c448` · `929687d` · `3e5a8eb` · `efe6d98` |
| 활용(11단계): 아침 요약 · `iris today` · 일정 충돌 알림 · 메일에서 할 일 제안 | `src/connect/brief.ts` · `conflicts.ts` · `todo-suggest.ts`, 커밋 `5d27edf` |
| 대화 복사 · 내보내기(`iris session export`, .md · .html) | `src/core/transcript-export.ts` `exportTranscript`, 커밋 `4e8570e` |
| 실행마다 넘긴 지시문을 비밀값을 가려 파일로 남김(`<실행 로그>.prompt.txt`, 소유자만 읽기) · `iris task logs <id> [--run <run id>] --prompt`로 보기. 작업자 · 검토자 실행(`runAgent`)과 감독 실행(`runSupervisor`) 모두 | `src/engine/promptlog.ts` `writePromptRecord`, `src/engine/engine.ts`(`writePromptRecord` 부르는 곳 587 · 1285행), `src/cli/main.ts` 670행 근처, 커밋 `cf2b2a5` · `5da7076` · `4ca9d6f`(t_nr7gmtp5) · `c5be4e2`(출력 끝 줄바꿈) |
| 보호 경로 승인을 보호 파일별 내용(blob)으로 기억 — 커밋만 바뀌면 다시 묻지 않음 | `src/engine/engine.ts` `stageVerify`(760 ~ 793행), `src/engine/git.ts` `blobIds` · `protectedPending`, 커밋 `a69160c` · `43780ca` · `275e0d2`(t_zhvhnqv2) |
| 예정 작업과 "결정 필요": 제목 · 메모만 올려 두기(`task add --planned [--note] [--needs-decision]`), 고치기(`task edit`), 지시서를 붙여 대기열로(`task ready`), 엔진 밖에서 끝낸 일로 닫기(`task done`). 웹 큐 화면의 "예정" 묶음 | `src/core/tasks.ts` `createTask` · `editPlannedTask` · `readyTask` · `finishPlannedTask`, `src/cli/main.ts` 348 ~ 355행, 작업 t_3mmbc9a1 · t_b6e0c9ft · t_tgx6n96x · t_nn7pepkr · t_0s5j5b9q, 커밋 `6c0037a`(`task done`) |
| `--after`가 `--then-briefs`를 건 작업(나누기 auto 포함)을 가리키면 `+` 없이도 이어 올린 작업까지 기다림 — 나뉜 작업의 조각이 반영되기 전에 뒤 작업이 시작되지 않음 | `src/core/order.ts` `followsChain` · `depView`, 작업 t_5q4dty04 · t_e0016552 |
| 확인함 요청의 몫 가르기(사용자 몫 · 에이전트 몫 · 알림)와 설정 `inbox_owner`. 사용자 몫은 에이전트가 사용자 말 옮김(`--on-behalf`) 없이 닫지 못함(오류 `user_owned`). 웹훅 알림은 사용자 몫 · 알림만 바로, 에이전트 몫은 오래 서 있을 때만 | `src/core/inbox-owner.ts`, `src/engine/engine.ts` `notifyAsk`, 작업 t_sfe1gv3m · t_cxavqgc9 · t_re9yy5pe · t_91rh3sxv |
| 처리자 셋(사용자 / 에이전트 / 에이전트(사용자 말 옮김)) — 확인함 처리 · 작업 취소 · 확인함 치우기 · `task add` · `task after`에. 에이전트 CLI 안에서는 플래그 없이도 에이전트로. 웹 · CLI의 "방금 처리한 것" 처리자 칸 | `src/core/decisions.ts` `inboxResolver` · `inAgentShell`, `src/cli/main.ts` `noteActor`, 작업 t_p4sv31g7 · t_kqn7ber5 · t_keees0p2 · t_ztxbdega · t_dq0azvhe |
| 에이전트가 옮긴 사용자 말을 작업자 · 검토자 지시문에 "사용자 결정(에이전트가 옮김)"으로 원문과 함께 실음 | `src/core/decisions.ts` `RELAYED_DECISION_HEAD` · `quoted`, 작업 t_tzb000zj |
| 큐 yolo: `iris yolo on [--min N] \| off \| status`, 웹 설정 스위치 · 모든 화면 위쪽 표시. 켜진 동안 감독 의견이 사용자 몫 요청에도 적용됨. 켜짐 · 꺼짐 · 시간 다 됨을 사건과 알림으로 남김 | `src/core/yolo.ts`, `src/core/supervise.ts` `yoloSuperviseBrief`, `src/engine/engine.ts` `yoloTick`, 작업 t_h55yz5zt · t_candsj9t · t_c0kvdvvr · t_ve6wj0rg |
| 무조건 막는 규칙: `iris deny [list] \| add '<패턴>' \| rm <번호>` · `iris deny site …` · `iris deny private [on\|off]`, 웹 시스템 화면의 "막는 규칙" 칸. 명령 규칙(글롭)에 맞는 셸 명령은 승인 방식 · yolo · 큐 작업과 상관없이 거부(native 셸 도구 · Claude · Antigravity 대화의 승인 다리 — Codex 대화 · 큐 작업의 CLI 작업자에는 닿지 않아 알림). 주소 차단: `web_fetch` · SearXNG · 미디어 생성 · HTTP MCP가 이름을 푼 주소를 판정(메타데이터 · 링크 로컬 늘, 사설망 · 루프백 기본 막음, 차단 사이트). 바꾸기는 사용자만, 사건 `deny.*`. 대화 화면의 도구 줄에 "막는 규칙 n번" | `src/core/deny-rules.ts`, `src/core/url-guard.ts`, `src/agent/permissions.ts` `decide`(`denyRule`), `src/agent/cli-approve.ts`, `web/src/denyRules.ts`, 작업 t_ftywfn55 · t_695d9bqn · t_3g0z5h19 · t_p0rp139a |
| 대화 yolo: `iris chat --yolo` · 대화 중 `/yolo` · 웹 설정 줄 YOLO — 그 대화의 도구 승인 물음을 건너뜀(Iris가 판정하는 실행기에서는 외부 동작 · 보호 경로는 묻고 키체인은 막는다. Codex 대화는 Iris 판정을 거치지 않아 yolo가 바꾸는 것이 없고, 수정 자동 · 자동 방식이면 작업 폴더 안 보호 경로도 묻지 않으며 키체인 · 데이터 홈에 Iris의 거부 판정이 없다 — 샌드박스 규칙에만 맡김). `iris session list`에 표시 | `src/core/session-settings.ts` `setSessionYolo`, `src/agent/permissions.ts` `decide`, `src/agent/cli-turn.ts` `yoloRunnerNote`, `src/cli/chat.ts`, `src/cli/main.ts` 1068행(`iris session list`의 YOLO 표시), 작업 t_316rezna · t_68me1zkx · t_pfvmscpx · t_as33v9zv · t_dkjz413r |
| 대화마다 모델 고르기(만들 때 · 첫 메시지 뒤에도, `/model`), 웹 설정 줄의 모델 칸 | `src/core/session-settings.ts`, `src/core/chat-commands.ts`, 작업 t_vzhx6p6k · t_h9zkh7cw · t_x68xatb1 |
| Codex · agy 한도 사용률 읽기 · 저장(표 `account_cli_limits`): Codex는 출력 흐름 · rollout 파일의 5시간 · 7일 창, agy는 `agy -p "/usage"`로 모델 묶음(Gemini · Claude · GPT)별 창. "AI 계정" 화면 · 웹 대화 머리줄 · `iris account usage`에 보임. agy는 실행 없이 새로고침(`iris account usage --refresh [<계정>]`, 웹 단추, `POST /api/accounts/:id/refresh-limits`, 60초 쿨다운) | `src/engine/runners/codex.ts` `readCodexRolloutLimits`, `src/engine/runners/agy.ts` `refreshAgyLimits`, `src/core/usage.ts` `accountCliLimits`, 작업 t_mawgxqpw · t_91mwfsfk · t_dws0202n · t_qv3vq8gd · t_taf45yan · t_hkwpmm7w · t_d1c8fj41 · t_4ef0h89r |
| 큐 작업 지시문의 교훈을 글자 예산(3000자) 안에서 골라 실음 — 사람이 적은 규칙 먼저, 그다음 작업 제목과 겹치는 것 · 최근 것 | `src/core/learning.ts` `selectTaskLessons` · `TASK_LESSON_BUDGET`, 커밋 `0b9c2bd` |
| 작업자가 한 실행에서 전체 시험을 두 번 이상 돌리면 실행 로그로 세어 이벤트 `run.full_test_repeat`로 남김(막지 않음) — `iris task show` 실행 줄 · `iris usage`에 보임 | `src/engine/fulltest.ts` `countFullTests`, `src/engine/engine.ts` `noteFullTestRepeat`, 작업 t_deg382nx |
| 공용 보고 형식(용건 먼저)을 큐 작업자 · 감독 의견 지시문, 대화 에이전트의 시스템 프롬프트 · 묻는 도구 설명에 싣고, 엔진 · 엔진 밖의 확인함 요청 글을 그 꼴로 씀 | `src/core/report-format.ts`, `src/engine/ask-body.ts`, `src/engine/prompt.ts`, 작업 t_8zk191hb · t_cnrg2y3g · t_fakcmzs0 · t_z8xtrvd0 |
| 검토자가 세운 "정할 일" 요청은 메모 없이 "한 번 더 고치기"로도, `task retry`(메모 없이)로도 닫지 못함 | `src/core/tasks.ts` `resolveInbox`(834행 `isReviewDecisionAsk` 검사) · `retryTask`(542 ~ 545행), 작업 t_jg89j5r0, 커밋 `6c0037a` |
| 웹 대화 기록: 잇단 도구 호출 · 추론을 한 줄로 묶어 접기, 보기 방식 셋(기본 / 추론 보기 / 자세히) | `web/src/`, 작업 t_sep4ftjr · t_054ydxx3 |
| 시간 초과뿐인 검증 실패는 작업자에게 돌려보내지 않고 검증만 다시(시도 횟수를 쓰지 않음), 같은 커밋에서 `verify_timeout_ask_at`번째(기본 2)면 확인함 `verify_timeout`(에이전트 몫) | `src/engine/engine.ts` `stageVerify`, `src/core/flaky.ts` `isTimeoutOnlyFailure`, 커밋 `6e6d1bb`(t_21jy97rg) |
| 작업 단계 실행의 걸음 상한: 프로젝트 `max_steps`(0 ~ 5000, 기본 250, 0 = 없음)를 넘으면 실행을 끊고 시도 하나를 씀(실패 분류 `step_limit`, 이벤트 `run.step_limit`) | `src/engine/engine.ts` `runAgent`, `src/core/db.ts` `DEFAULT_MAX_STEPS`, 커밋 `f0ba254`(t_5gwsg89q) |
| 실행 중인 작업의 취소는 확인을 받음: CLI `task cancel --yes`, API `confirm: true`, 웹 확인 대화상자(없으면 `needs_confirm`) | `src/core/tasks.ts` `cancelTask`, 커밋 `db2b318`(t_8b9yfswf) |
| 박혀 있던 상한을 전역 설정으로: `verify_retry_max` · `review_parse_retries` · `verify_timeout_ask_at`(기본값은 예전 값 그대로), 웹 시스템 화면에 `verify_parallel`과 이 셋의 칸 · 시도 횟수를 실패 종류별로도 셈 | `src/core/settings.ts` `INT_RANGE`, `src/core/attempt-kinds.ts`, 커밋 `3bad5a3`(t_nj7jvy2r) |
| 반영 차례를 저장소(git 공용 폴더) · 기준 브랜치마다로 — 같은 저장소를 쓰는 다른 프로젝트와도 하나씩 반영, 기다린 사이 기준이 앞서 가면 반영 막힘 대신 다시 검증 | `src/engine/engine.ts` `mergeLane` · `requeueIfBaseMoved`, `src/engine/git.ts` `repoIdentity`, 커밋 `0a068d5`(t_4kvz1ey4) |
| 상태가 바뀔 때까지 기다리는 `iris wait`, 큐 멈춤 · 재개 `iris queue pause\|resume\|status`(API `/api/queue`, 웹 위쪽 표시) | `src/core/wait.ts`, `src/core/queue-pause.ts`, 커밋 `36e4246`(t_v7mkx2dk) |
| 작업이 서 있는 뿌리 원인(`iris status`의 "서 있는 것" · `task show` · 웹 · API `blocker`)과 상태별 누적 시간(`task show`의 "시간" · `iris task times` · API `times`) | `src/core/blockers.ts`, 커밋 `bbb5ce6`(t_9kctr4fc) |
| 프로젝트 동시 수 `parallel` · 저장소 동시 수 `repo_parallel` — 닿은 작업은 건너뛰고 다음 작업을 봄 | `src/core/parallel-limit.ts`, `Engine.parallelWait`, 커밋 `d89a797`(t_w10mmrjh) |
| 고치는 파일이 겹치는 작업 떼어 놓기: 고칠 영역(`--touches` · 지시서의 `touches:` 줄)이 겹치면 작업 단계를 같이 돌지 않음, 같은 파일을 바꾼 작업은 앞선 쪽이 반영될 때까지 검증 앞에서 기다림 | `src/core/overlap.ts`, `Engine.overlapWait`, 커밋 `b7bf3dc`(t_jjq7ms8c) |

### 안 되는 것 · 확인 안 된 것

| 항목 | 근거 |
|---|---|
| 실제 Google · Naver 계정으로 캘린더 · 메일을 붙여 본 적 없음(가짜 서버로만 시험) | `docs/planner-review.md` 5 · 8 · 9단계 줄, 에이전트가 알려 줌 |
| Microsoft(10단계) 없음 — 계정 추가의 서비스 목록에 "준비 중"으로만 있다. 활용(11단계)은 반영됨(위 표) | `docs/planner-plan.md` 3절 표, `src/connect/services.ts`(`microsoft` `ready: false`), 커밋 `5d27edf` |
| Discord 실제 연결 안 함 | `README.md` "검증한 것과 못 한 것", 에이전트가 알려 줌 |
| Codex 대화의 요청별 도구 승인 없음. 그래서 대화 yolo를 켜도 Codex 대화는 지금 승인 방식의 샌드박스 그대로다(읽기 전용 방식이면 쓰기 · 네트워크가 막힌 채) | `README.md` "알려진 한계", `src/agent/cli-turn.ts` 141행 |
| 작업별 검증 명령 없음(프로젝트 단위만) | `docs/planner-review.md` 드러난 문제 4, `src/core/db.ts` `projects.verify` |
| OS 격리 아님(앱 수준 경계) | `src/engine/guard.ts` 머리 주석 |
| **반영됨**(`878d923` 뒤): 로그인으로 연결 계정 추가(`docs/tasks/plan-login.md`), 대화 안에서 설정 바꾸기(`docs/tasks/plan-chat.md`). 실제 Google · Naver 계정으로 써 본 기록은 확인 못 함(위 첫 줄) | 두 계획 지시문, 커밋 `b53abc0` · `d639dd8` · `811571a`(로그인), `d51c448` · `929687d` · `3e5a8eb` · `efe6d98`(대화 설정) |

---

<a id="run-env"></a>
## 2. 돌리는 환경

### Node

- **Node 22.18 이상**(`package.json` `engines`, `iris doctor`가 검사 — `src/cli/main.ts` `doctorCmd`).
- 이유 1: DB가 Node 내장 `node:sqlite`(`DatabaseSync`)다(`src/core/db.ts`). 외부 SQLite 패키지가 없다.
- 이유 2: TypeScript를 빌드 없이 바로 실행한다(Node의 타입 제거). `bin/iris.mjs`가 `../src/cli/main.ts`를 그대로 `import`한다. 그래서 `tsconfig.json`에 `erasableSyntaxOnly` · `allowImportingTsExtensions` · `noEmit`이 있다(enum 같은 지울 수 없는 문법을 쓰면 안 된다).
- `bin/iris.mjs`는 `ExperimentalWarning`만 숨긴다.
- 운영 컴퓨터에는 Iris 전용 Node(v22)가 `~/.iris/node`에 있고, `iris` 명령(`~/.local/bin/iris`)은 그 Node로 `bin/iris.mjs`를 부르는 감싸개다. 기본 `node`는 다른 도구(Hermes)의 것이라 쓰지 않는다 — **에이전트가 알려 줌(코드로 확인 못 함)**.

### 의존 패키지 (`package.json`)

| 패키지 | 버전(적힌 그대로) | 쓰는 곳 |
|---|---|---|
| `@anthropic-ai/sdk` | `^1.15.0` | native 실행기의 Anthropic 공급자 (`src/agent/providers/anthropic.ts`) |
| `imapflow` | `2.12.2` | IMAP 연결을 만드는 한 곳 `realImapConnect` (`src/connect/imap.ts`) |
| `nodemailer` | `10.6.3` | SMTP 보내기 (`src/connect/smtp.ts`) |
| `tsdav` | `2.5.2` | CalDAV의 HTTP · WebDAV (`src/connect/caldav.ts`) |
| `typescript` (dev) | `^5.9.3` | `npm run typecheck` |
| `@types/node` (dev) | `^22.20.5` | 타입 |

웹(`web/package.json`): `react` · `react-dom` `^19.3.1`, `@astryxdesign/core` · `@astryxdesign/cli` `^0.7.11`, `@astryxdesign/theme-neutral` `^0.7.17`, `@heroicons/react` `^2.2.0`, dev로 `vite` `^8.3.7` · `typescript` · `@types/react(-dom)`. Vite 설정: 소스 `web/src`, 빌드 결과 `web/dist`, 개발 서버 4748이 `/api`를 4747로 넘긴다(`web/vite.config.ts`). 서버는 `web/dist`를 그대로 내보낸다(`src/server/server.ts` `createApp`의 `webDir`).

운영에서는 의존 패키지 폴더(`node_modules`, `web/node_modules`)를 원본 저장소 것으로 작업 폴더에서 연결해 같이 쓴다 — **에이전트가 알려 줌**(검증 명령 앞의 `ln -sfn …`이 그 연결).

### 명령 (`package.json` scripts 그대로)

| 이름 | 명령 |
|---|---|
| `start` | `node bin/iris.mjs serve` |
| `test` | `IRIS_TEST=1 node --disable-warning=ExperimentalWarning --test --test-timeout=180000 --test-concurrency=5 test/*.test.ts` |
| `typecheck` | `tsc --noEmit` |
| `build:web` | `npm --prefix web run build` (= `tsc --noEmit -p . && vite build`) |
| `dev:web` | `npm --prefix web run dev` |

작업자는 고친 곳의 시험 파일만 직접 돌리고(예: `node --test test/<이름>.test.ts`) 전체 `npm test`는 끝내기 전에 한 번 돌린다 — 공통 지시문(`docs/tasks/_common.md`)의 시험 줄이 그렇게 이른다(커밋 `c414948`). 엔진이 막지는 않는다. 다만 작업자가 한 실행에서 전체 시험(프로젝트 검증 명령 가운데 시험 명령)을 두 번 이상 돌리면 실행 로그로 세어 이벤트 `run.full_test_repeat`로 남기고 `iris task show` · `iris usage`에 보인다(`src/engine/fulltest.ts` `countFullTests`, `src/engine/engine.ts` `noteFullTestRepeat`, 작업 t_deg382nx).

`package.json` · `web/package.json`(의존 패키지 · 스크립트)은 `11dd424..913153e`에서 바뀌지 않았다(`git diff 11dd424 913153e -- package.json web/package.json`이 비어 있음).

실행: `node bin/iris.mjs <명령>` 또는 `iris <명령>`. 모든 명령에 `--json`, `--home <폴더>`(`src/cli/main.ts` 도움말).

### 환경 변수

Iris가 읽는 것(`process.env`를 찾아 모음):

| 이름 | 뜻 | 읽는 파일 |
|---|---|---|
| `IRIS_HOME` | 데이터 홈(기본 `~/.iris`). CLI 대화의 도구 서버 자식 프로세스에도 넘긴다 | `src/core/util.ts` `resolveHome`, `src/agent/cli-turn.ts` |
| `IRIS_TEST` | `1`이면 시험 모드: 운영 홈 열기 금지, 비밀값은 메모리(또는 파일) 보관소, CalDAV · IMAP · OAuth는 루프백 주소에만 접속, 실행 뒤 agy 한도 자동 읽기 끔(`src/engine/runners/agy.ts` `agyUsageProbe`), 에이전트 CLI 표시 변수를 보지 않음 | `src/core/util.ts`, `src/connect/secrets.ts` · `oauth.ts` · `caldav.ts` · `imap.ts`, `src/agent/cli-turn.ts` |
| `IRIS_SECRETS_FILE` | 시험용 파일 보관소 경로(`IRIS_TEST=1`일 때만) | `src/connect/secrets.ts` `defaultSecretStore` |
| `IRIS_TEST_OAUTH_BASE` | 시험용 OAuth 서버 주소(루프백만) | `src/connect/oauth.ts` |
| `IRIS_PORT` | `iris serve` 포트(`--port`가 없을 때, 기본 4747) | `src/cli/main.ts` `serveCmd` |
| `IRIS_TOKEN` | 서버 접근 토큰(`--token`이 없을 때) | `src/cli/main.ts` `serveCmd`, `src/cli/more.ts` |
| `IRIS_LAUNCH_AGENTS` | launchd 설정 파일을 둘 폴더(기본 `~/Library/LaunchAgents`) | `src/cli/more.ts` `serviceCmd` |
| `IRIS_STEER_POLL_MS` | Claude Code 대화에서 도중에 보탠 말을 확인하는 간격(기본 700ms) | `src/agent/cli-turn.ts` |
| `GITHUB_TOKEN` · `GH_TOKEN` | 스킬 마켓의 GitHub API 호출 | `src/skills/hub.ts` |
| `NO_COLOR` | 터미널 색 끄기 | `src/cli/main.ts`, `src/cli/chat.ts` |
| `IRIS_ACTOR` | `user` · `agent`. CLI의 처리자 · 글쓴이 이름표를 정한다(`--as`가 없을 때. `--on-behalf` 다음 차례) | `src/cli/main.ts` `noteActor` |
| `CLAUDECODE` · `AI_AGENT` · `CODEX_THREAD_ID` · `CODEX_SANDBOX` · `ANTIGRAVITY_CONVERSATION_ID` | 값은 보지 않고 있음 / 없음만 본다. 하나라도 있으면 "에이전트 CLI 안에서 불렸다"로 보고 `--as`가 없어도 처리자를 에이전트로 적는다(시험 모드에서는 보지 않음) | `src/core/decisions.ts` `AGENT_ENV_MARKERS` · `inAgentShell` |
| `PATH` · `HOME` · `TMPDIR` | node 폴더를 맨 앞으로 · 대리 스크립트 찾기 / 붙일 파일 경로의 `~` / `iris demo` 임시 폴더 | `src/cli/main.ts`, `src/engine/guard.ts`, `src/cli/chat.ts` |
| (이름이 설정에 있는 것) AI 계정의 `key_env` | native 공급자의 API 키. 이름만 DB에 있고 값은 Iris를 띄운 셸에서 읽는다 | `src/agent/providers/anthropic.ts` · `openai.ts` |
| (이름이 설정에 있는 것) MCP 서버의 `env` · `auth_env`, Discord의 `token_env` | 외부 도구 서버 · Discord 봇에 넘길 값 | `src/agent/mcp.ts`, `src/gateway/discord.ts` |

테스트가 쓰는 것:

| 이름 | 뜻 | 파일 |
|---|---|---|
| `IRIS_TEST=1` | `npm test` 스크립트가 붙인다. 위 시험 모드 | `package.json` |
| `IRIS_TEST_KEYCHAIN=1` | 실제 macOS 키체인 시험을 켠다(서비스 `iris.connect.test`, 끝나면 지움). 없으면 그 시험 1개를 건너뛴다 | `test/connect.test.ts` |
| `IRIS_STEER_POLL_MS` | CLI 대화 시험에서 짧게 | `test/cli-chat.test.ts` |
| `IRIS_TEST_AGENT_ENV=1` | 시험 모드에서도 위 에이전트 CLI 표시 변수를 보게 한다(그 길을 확인하는 시험만) | `src/core/decisions.ts` `inAgentShell`, `test/resolver.test.ts` 등 |
| `IRIS_HOME_PROBE` · `IRIS_HOME` | 작업자 환경에 `IRIS_*`가 새지 않는지 확인 | `test/core.test.ts` |
| `TZ` | 시간대 시험 | `test/calendar.test.ts` |
| `PATH`(앞에 대역 스크립트) | 진짜 CLI 대신 대역 `claude` · `codex` · `agy` | `test/cli-chat.test.ts`, `test/runners.test.ts`, `test/handoff-agy-mail.test.ts` |
| 지어낸 키 이름(`TEST_ANTHROPIC_KEY`, `STUB_SECRET` 등) | 공급자 · MCP 시험의 가짜 값 | `test/providers.test.ts`, `test/extend.test.ts` |

`test/helpers.ts`는 바깥 Iris 작업자 환경에서 물려받은 대리 스크립트 폴더(`PATH`)와 `GIT_CONFIG_*`를 걷어 낸다 — Iris가 Iris를 검증할 때도 테스트가 같은 결과를 내게 하려는 것(`docs/planner-review.md` 드러난 문제 1).

Iris가 자식 프로세스에 넣어 주는 것(Iris 자신은 읽지 않음): 작업자 환경의 `GIT_TERMINAL_PROMPT` · `GIT_CONFIG_*`(6절), `CLAUDE_CONFIG_DIR` · `CODEX_HOME`(AI 계정의 설정 폴더), `MCP_TOOL_TIMEOUT=24h`(Claude Code 대화가 승인을 오래 기다리게), shell 실행기의 `IRIS_PROMPT_FILE` · `IRIS_MODE` · `IRIS_MODEL` · `IRIS_TASK_ID`(`src/engine/runners/shell.ts`).

---

<a id="folder-map"></a>
## 3. 폴더 지도

### 뿌리

| 경로 | 하는 일 |
|---|---|
| `bin/iris.mjs` | CLI 진입점. `src/cli/main.ts`의 `main()`을 부른다 |
| `src/` | 본체(아래) |
| `web/` | 웹 화면(React + Vite + Astryx). `web/AGENTS.md` · `web/GEMINI.md`는 화면 작업 지침, `astryx-themes.js`는 테마 |
| `test/` | `node --test` 테스트와 가짜 서버들 |
| `docs/` | 설계 · 계획 · 검토 기록 · 작업 지시문 |

### `src/` 폴더 사이의 의존 방향

`import` 문을 세어 본 결과(`from '../<폴더>/'`):

- `core`는 거의 바닥이다. 예외: `src/core/effects.ts`가 `agent/skills.ts` · `connect/agent-calendar.ts` · `connect/mail-drafts.ts` · `gateway/mailbox.ts`를 부른다(확인함 답의 효과를 나눠 주는 곳).
- `connect` → `core`만.
- `agent` → `core`, `connect`, `engine`, `gateway`.
- `engine` → `core`, `agent`(native 실행기 · 회고).
- `gateway` → `core`, `engine`.
- `skills` → `core`, `agent`.
- `server` · `cli` → 거의 모두(가장 위).

### `src/agent` — 대화 루프 · 도구 · 승인 · 공급자 (하네스 본체)

| 파일 | 하는 일 |
|---|---|
| `loop.ts` | native 대화 루프: 모델 호출 → 도구 실행 → 결과를 끝날 때까지. 승인 · 위임 · 상호 검토 · 끝날 때 검증 · 회고(`runTurn`, `reflectSession`) |
| `runner.ts` | 턴 실행기 `SessionRunner`: 큐의 턴을 꺼내 루프(또는 CLI 대화)를 돌린다. 계정 라우팅 호출 `routedCall` · `fixedCall` |
| `cli-turn.ts` | CLI 실행기(claude · codex · agy)로 하는 대화 한 턴 |
| `cli-approve.ts` | CLI 대화용 도구 서버(MCP): 도구 승인을 Iris로 가져오고, 하네스 도구(진행 단계 · 할 일 · 일정 · 메일 · 기록 찾기 …)를 내준다. `iris mcp-approve`가 띄운다 |
| `acp.ts` | Antigravity `agy acp`와 JSON-RPC로 말하는 클라이언트 |
| `permissions.ts` | 도구 승인 판정(동작 종류 × 승인 방식) |
| `tools.ts` | 기본 도구(파일 · 셸 · 웹 …)와 동작 종류 분류. 키체인 읽기 명령 판정 `keychainRead` |
| `harness-tools.ts` | 하네스 기능 도구의 스키마(진행 단계 `todo`, `user_todo`, `calendar` · `calendar_write`, `email` · `email_draft` · `email_send`, 기록 찾기, 위임, 검토, 제안, 스킬) |
| `harness-ops.ts` | 위 도구들의 실제 동작(native와 CLI가 같이 쓴다) |
| `toolset.ts` | 기본 도구 전체 목록과 "하네스 기능" 분류 |
| `system.ts` | 시스템 프롬프트(세션 시작 때 한 번 고정)와 턴마다 붙는 안내 |
| `skills.ts` | 스킬 읽기 · 저장 제안(`<홈>/skills`, `<프로젝트>/.iris/skills`) |
| `recall.ts` | 과거 대화 · 작업 글 찾기 |
| `procs.ts` | 백그라운드 프로세스(개발 서버 등) |
| `mcp.ts` | 사용자가 추가한 외부 도구 서버(MCP) 연결 |
| `media.ts` | 이 컴퓨터의 미디어 생성 서버(mlx-serve) 호출 |
| `split-nudge.ts` | 큰 일 나누기 알림: 한 요청의 도구 호출 수가 문턱(설정 `split_nudge_steps`)에 닿으면 todo · delegate로 나누라고 한 번(두 배에서 한 번 더) 알림 |
| `inflight.ts` | 대화 쪽 계정 사용 현황(계정별 나가 있는 모델 호출 수, "시험" 상태 계정의 시험을 맡은 세션) |
| `websearch.ts` | 웹 검색(SearXNG 또는 Anthropic 내장 검색) |
| `types.ts` | 공급자 중립 메시지 형식, `ProviderError` |
| `providers/anthropic.ts` · `openai.ts` · `index.ts` | Anthropic Messages API, OpenAI 호환 Chat Completions, 공급자 고르기 · 시험용 대본 공급자 |

### `src/cli` — 명령

| 파일 | 하는 일 |
|---|---|
| `main.ts` | 디스패처 `main()`, 도움말, task · inbox · account · profile · project · schedule · session · events · status · doctor · init · serve · demo |
| `chat.ts` | `iris chat` |
| `connect.ts` | `iris connect`(연결 계정 · OAuth) |
| `calendar.ts` | `iris calendar` |
| `mail.ts` | `iris mail`(메일 읽기 · 초안 · 보내기) |
| `todo.ts` | `iris todo` |
| `extra.ts` | `iris skill` · `lesson` · `usage` · `discord` |
| `more.ts` | `iris mcp` · `mailbox` · `service`(launchd) |

### `src/connect` — 연결 계정 · 캘린더 · 메일

| 파일 | 하는 일 |
|---|---|
| `accounts.ts` | 연결 계정 저장(서버 주소 · 로그인 방식 · 권한). 접속하지 않는다 |
| `secrets.ts` | 비밀값 보관소(운영: macOS 키체인, 시험: 메모리 · 파일) |
| `oauth.ts` | OAuth 로그인(지금은 Google): 클라이언트 설정 · 로그인 · 갱신 · 로그아웃 |
| `adapter.ts` | 캘린더 어댑터 규격 |
| `caldav.ts` | CalDAV 어댑터(tsdav) |
| `fake.ts` | 가짜 캘린더 서버 · 어댑터(미리 설정 `fake`) |
| `calendar.ts` | 공통 일정 모델 · 동기화 · 회차 조회 |
| `calendar-write.ts` | 화면(사용자)의 일정 만들기 · 고치기 · 지우기 |
| `agent-calendar.ts` | 에이전트의 일정 도구와 쓰기 승인 규칙(`calendarWriteRule`) |
| `ical.ts` · `icalwrite.ts` · `recur.ts` | iCalendar 읽기 · 쓰기, 되풀이 규칙 풀기(패키지 없이 직접) |
| `mail-adapter.ts` | 메일 어댑터 규격 |
| `imap.ts` | IMAP 어댑터(imapflow는 `realImapConnect` 한 곳에서만) |
| `fake-imap.ts` | 가짜 IMAP 연결(미리 설정 `fake`) |
| `mail.ts` | 메일 사본 · 동기화 |
| `mime.ts` | MIME 풀기(패키지 없이 직접) |
| `agent-mail.ts` | 에이전트의 메일 읽기 · 초안 · 보내기 요청 도구 |
| `mail-drafts.ts` | 초안 · 보내기 · 보내기 승인 |
| `smtp.ts` | SMTP 보내기(nodemailer) |
| `services.ts` | 계정 추가 첫 화면의 서비스 목록(Google · 네이버 · Microsoft(준비 중) · 직접 입력) |
| `quick-add.ts` | 아이디 + 앱 비밀번호로 한 번에 추가: 접속 시험을 통과해야 계정을 만든다 |
| `signin-sync.ts` | 로그인 직후 첫 동기화 |
| `brief.ts` · `conflicts.ts` · `todo-suggest.ts` · `planner.ts` · `assistant.ts` | 활용(11단계): 아침 요약 · `iris today`, 일정 충돌, 메일에서 할 일 제안, 이것들의 주기 실행, 도우미 프로필로 모델을 한 번 부르기 |

### `src/core` — 저장소와 규칙(DB만 다룬다)

| 파일 | 하는 일 |
|---|---|
| `db.ts` | `node:sqlite` 래퍼 `Db`, 데이터 홈 폴더 만들기, 마이그레이션 `MIGRATIONS` |
| `util.ts` | `IrisError`, ID(`newId`), 데이터 홈 결정 `resolveHome` |
| `config.ts` | AI 계정 · 프로필 · 프로젝트 저장과 검증 |
| `tasks.ts` | 작업 상태 전이 `transition`, 실행 · 증거 · 지적, 확인함(`addInbox` · `askUser` · `resolveInbox`), 교훈 저장 · 취소된 작업의 교훈, 리뷰 권고 |
| `effects.ts` | 작업에 묶이지 않은 확인함 답의 효과 `applyInboxEffect` |
| `events.ts` | 이벤트 기록 `emit` · `listEvents` |
| `sessions.ts` | 세션 · 메시지 · 턴 저장 |
| `learning.ts` | 교훈 고르기 · 쓰임 기록 · 판정 · 리뷰 지적 → 교훈 · 회고 · 일지 |
| `routing.ts` | 계정 고르기 `pickAccount`(한도 · 인증 막힘 → 대체 계정) |
| `schedules.ts` | 예약 실행(cron) |
| `settings.ts` | 전역 설정(`meta.settings`), 엔진 잠금, 실행 중 버전 |
| `todos.ts` | 할 일 |
| `handoff.ts` | 대화끼리 일 넘기기 |
| `usage.ts` | 도구 · 모델 호출 집계, 하루 예산 |
| `attachments.ts` | 붙인 파일(`uploads/<세션>/`) |
| `osnotify.ts` | macOS 알림 |
| `order.ts` | 작업 순서와 묶음: `--after` 기다리기(`followsChain` — `--then-briefs`를 건 작업은 이어 올린 것까지), `--brief`, `--then-briefs` 이어 올리기, 나누기 결과(`splitOutcome` · `spawnChain`) |
| `decisions.ts` | 사용자가 정한 것 · 에이전트 의견을 지시문 절로(`decisionsSection` · `agentNoteSection`), 글쓴이 가르기 `noteAuthor`, 처리자 셋 `inboxResolver`, 에이전트 CLI 안인지 `inAgentShell` |
| `supervise.ts` | 멈춤 감독(의견 붙이기 · `fix`면 스스로 돌려보내기), 오래 선 결정 알림 `checkStaleInbox`, yolo 때 감독 안내 `yoloSuperviseBrief` |
| `inbox-owner.ts` | 확인함 요청 종류 → 몫(사용자 · 에이전트 · 알림)과 까닭의 표 `INBOX_OWNERS`, yolo에도 풀리지 않는 종류 `YOLO_EXEMPT` · `YOLO_EXEMPT_GROUPS` |
| `inbox-view.ts` | 확인함 요청을 보일 때 붙이는 "어디서 온 것" 머리와 선택지마다 "고르면 누가 이어서 하나" |
| `yolo.ts` | 큐 yolo 상태(켜기 · 끄기 · 시간 지나면 꺼짐 `checkYoloExpiry`), 머리 한 줄 `yoloHeadLine`, 사건 알림 `takeYoloEvents`, 풀리는 요청 판정 `yoloUnlocks` |
| `report-format.ts` | 공용 보고 형식 문구 `REPORT_FORMAT` |
| `session-settings.ts` · `turn-boundary.ts` · `session-carry.ts` · `chat-commands.ts` | 대화 설정 바꾸기(프로젝트 · 프로필 · 모델 · 승인 방식 · 대화 yolo `setSessionYolo`), 턴 경계에서 걸어 둔 값 옮기기, 새 대화로 이어 가기의 발췌, 입력 줄 `/명령` 해석(웹 · `iris chat` 같이) |
| `copy-format.ts` · `transcript-export.ts` | 복사 · 내보내기 형식(원문 Markdown 구조에서), 대화 .md · .html 내보내기 |
| `flaky.ts` | 흔들린 검증의 떨어진 시험 읽기 · 기록, 시간 초과뿐인 실패 판정 `isTimeoutOnlyFailure`, 커밋별 다시 돌린 횟수 `verifyRetriesUsed` · `bumpVerifyRetry` |
| `attempt-kinds.ts` | 시도 횟수의 실패 종류별 셈(`ATTEMPT_KINDS` 다섯, 작업 flags `attempt_kinds`) — 보이기만 하고 판정은 시도 횟수 하나로 |
| `blockers.ts` | 작업이 서 있는 뿌리 원인(`rootBlocker` · `withBlockers` · `stalledGroups` · `blockerLine`)과 상태별 누적 시간(`taskTimeline` · `taskTimes`). 사건 기록에서 계산, 읽기만 |
| `overlap.ts` | 고칠 영역(`--touches` · 지시서의 `touches:` 줄) 읽기 `parseTouches` · `briefTouches`, 겹침 규칙 `globsOverlap`, 영역 대기 `touchesWait` · 같은 파일 대기 `filesWait` |
| `parallel-limit.ts` | 프로젝트 · 저장소 동시 수 판정 `limitConfig` · `limitWait`, 저장소 정체 `repoKey`(경로별로 한 번 계산해 기억) |
| `queue-pause.ts` | 큐 멈춤 · 재개 `pauseQueue` · `resumeQueue` · `queueState`, 머리 한 줄 `queueHeadLine` |
| `wait.ts` | `iris wait`의 판정(`waitSnapshot` · `waitReason` · `taskSettled`) |

### `src/engine` — 큐 운영 층

| 파일 | 하는 일 |
|---|---|
| `engine.ts` | `Engine`: 틱마다 큐를 집어 작업 → 검증 → 리뷰 → 반영, 재시작 복구. 틱이 대기열 작업을 볼 때의 차례: 앞 작업(`readyToStart`) → 겹침(`overlapWait`) → 검증 차례(`verifyWait`) → 동시 수(`parallelWait`) → 큐 멈춤 확인과 선점(`claim`, 한 쓰기 트랜잭션) |
| `guard.ts` | 작업자 환경(대리 스크립트 · 환경 변수 · push 주소 덮기) |
| `git.ts` | 시스템이 하는 git 동작(worktree · 커밋 · diff · patch-id · 빨리감기), 저장소 정체 `repoIdentity`(git 공용 폴더의 실제 경로 — 반영 차례 · 동시 수 · 겹침이 같이 씀) |
| `exec.ts` | 프로세스 실행 · 출력 기록 |
| `prompt.ts` | 작업 · 리뷰 지시문, 리뷰 판정 JSON 읽기 `parseVerdict` |
| `sandbox.ts` | 숨길 경로가 있을 때 macOS `sandbox-exec` 규칙 |
| `notify.ts` | 프로젝트별 웹훅 알림 |
| `logview.ts` | CLI JSON 로그를 읽을 수 있는 글로 |
| `rules.ts` | 작업 기준 문서(`rules_file`)를 기준 브랜치에서 읽어 묶음별 절로(`loadRules` · `parseRules` · `rulesSection`) |
| `ask-body.ts` | 엔진이 올리는 확인함 요청 본문 틀 `askBody`(용건 먼저) |
| `fulltest.ts` | 작업자 실행 로그에서 전체 시험 실행 수 세기 `countFullTests` |
| `leftover.ts` · `promptlog.ts` · `logincheck.ts` · `tokens.ts` | 실행 표식으로 남은 프로세스 쓸어 내기, 가린 지시문 기록, 작업자 환경 그대로 CLI 로그인 점검, CLI 결과 줄의 토큰 읽기 |
| `runners/` | `claude.ts` · `codex.ts` · `agy.ts` · `shell.ts` · `native.ts` · `fake.ts` · `types.ts`(실패 분류 `classifyFailure`). `codex.ts`는 한도 사용률을 출력 흐름 · rollout 파일에서 읽고(`readCodexRolloutLimits`), `agy.ts`는 `agy -p "/usage"`로 읽는다(실행 뒤 자동, 사용자 새로고침 `refreshAgyLimits`) |

### `src/gateway` · `src/server` · `src/skills`

| 파일 | 하는 일 |
|---|---|
| `gateway/discord.ts` | Discord 연동(지시 받기 · 답 · 버튼 승인) |
| `gateway/mailbox.ts` | AI 비서 우편함(깃 저장소) |
| `server/server.ts` | JSON API + SSE + 정적 파일 `createApp`, 토큰 파일 `fileToken`, `isLoopback` |
| `skills/hub.ts` | 스킬 마켓(받기 → 격리 → 검사 → 설치) |
| `skills/guard.ts` | 스킬 설치 전 정규식 검사 |

### `web/src` — 화면

| 파일 | 하는 일 |
|---|---|
| `main.tsx` | 진입: Astryx CSS와 테마(`web/astryx-themes.js`)로 감싸 `App`을 그린다 |
| `App.tsx` | 틀: 사이드 메뉴(운영만 — 접을 수 있다) · 아래쪽 톱니 단추의 설정 메뉴와 설정 모달(`#/settings/<항목>`, 목록 · 주소 로직은 `settingsNav.ts`), 해시 경로(`#/화면/…`)로 화면 고르기, 토큰이 필요하면 `Login`, 엔진 꺼짐 경고 |
| `api.ts` | `api()` 호출, 실시간 갱신(`EventSource('/api/stream')` → 250ms 모아 다시 읽기, 30초마다도), `useData` · `useSession`, 해시 경로 `readRoute` · `go` |
| `ui.tsx` | 함께 쓰는 부품(`Page`, `FormDialog`, `Block`, `Pick`)과 상태 표기 |
| `addr.ts` | 메일 주소 칸 ↔ 주소 목록(테스트에서 바로 부른다) |
| `yolo.ts` | 큐 yolo의 위쪽 표시 · 남은 시간 글 · 확인함 yolo 배지 · 켜기 확인 글 |
| `chatYolo.ts` | 대화 yolo의 대화 화면 위쪽 표시 · 켜기 확인 대화상자 · 결과 줄 글 |
| `plannedTasks.ts` | 작업 상태 표기와 큐 화면의 "예정" · "결정 필요" 묶음 |
| `blocker.ts` · `queuePause.ts` | 작업 목록 · 상세의 "서 있는 까닭" 한 줄 `blockerView`, 큐 멈춤 위쪽 표시 글 `queuePauseText` |
| `actors.ts` | 확인함 · 작업 화면의 처리자 표시(사용자 / 에이전트 / 에이전트(사용자 말 옮김)) |
| `chatSettings.ts` · `chatDraft.ts` · `settingLine.ts` | 대화 설정 줄 · 입력칸 `/명령` · 계정 한 줄 · agy 한도 새로고침 결과 글, 창 없이 새 대화 시작(초안), 기록 속 "설정 바뀜" 한 줄 |
| `transcriptGroups.ts` · `transcriptView.ts` | 대화 기록의 잇단 도구 호출 · 추론을 한 묶음으로 접기, 보기 방식 셋(기본 / 추론 보기 / 자세히)과 브라우저 저장 |
| `copy.tsx` · `sessionList.ts` · `sessionMenu.tsx` · `addAccount.ts` · `connPerms.ts` | 복사 · 내보내기 부품, 대화 목록 정리 · 줄 메뉴(이름 바꾸기 · 삭제), 계정 추가 창의 흐름, 연결 계정 쓰기 권한 규칙 |
| `index.html` | HTML 껍데기 |
| `pages/*.tsx` | 화면 하나씩(7절 표) |

이 표의 `.ts` 모듈은 화면 없이 Node 시험이 직접 부른다(각 파일 머리 주석).

### `test/` — 무엇을 지키는가

`913153e`에 시험 파일(`test/*.test.ts`)이 91개 있다. 아래 표의 묶음 · 괄호 안 테스트 수는 이전 판(기준 `afcc3f3` 무렵) 그대로이고 다시 세지 않았다 — 마지막 줄 위의 "`11dd424` 뒤 더한 것"만 이번 판에 더했다. 그 사이(`afcc3f3..11dd424`)에 더한 시험 파일은 이 표에 없을 수 있다(확인 못 함). 모두 `node --test`(`npm test`)로 돈다. 임시 데이터 홈만 쓰고(`IRIS_TEST=1`이면 운영 홈을 열 수 없다 — `resolveHome`), 실제 서버 대신 이 컴퓨터 안의 가짜 서버를 쓴다(각 파일 머리 주석).

| 묶음 | 파일(테스트 수) | 지키는 것 |
|---|---|---|
| 큐 · 운영 | `engine.test.ts`(29), `core.test.ts`(19), `runners.test.ts`(7), `server.test.ts`(8) | 단계 진행 · 재시작 복구 · 기준 브랜치 실패 묻기 · 승인 이어받기, ID/이름 · 사유 없는 전이 금지 · push · gh 차단, 실행기 출력 해석, API · 토큰 · DNS 리바인딩 |
| 학습 | `learning-queue.test.ts`(10), `features.test.ts`(13) | 리뷰 지적 → 교훈 → 지시에 실림 → 쓰임 → 판정, 취소된 작업의 교훈, 권고 보존; 회고 · 일지 · 진행 단계 · 위임 · 검토 |
| 대화 · 하네스 | `agent.test.ts`(19), `cli-chat.test.ts`(8), `providers.test.ts`(9), `handoff-agy-mail.test.ts`(13), `extend.test.ts`(12), `media-board.test.ts`(7), `hub.test.ts`(4) | 루프 · 승인 · 압축 · 재개, CLI 대화(대역 스크립트), 공급자 요청 모양, 일 넘기기 · agy · 우편함, MCP · 이미지 · 일정 제안 · OS 알림 · launchd 내용, 첨부 · 보드, 스킬 마켓 |
| Discord | `discord.test.ts`(2), `gateway.test.ts`(3) | 허용 사용자 · 버튼 승인, 접속 코드(모의 서버) |
| 할 일 | `todos.test.ts`(10) | 코어 · CLI · API · 대화 도구 `user_todo` |
| 연결 · 캘린더 | `connect.test.ts`(11), `calendar.test.ts`(17), `caldav.test.ts`(11), `calendar-write.test.ts`(9), `agent-calendar.test.ts`(18), `ical.test.ts`(7), `oauth.test.ts`(26), `cli-hidden-input.test.ts`(2) | 연결 계정 · 보관소 · 키체인 읽기 차단, 동기화 틀, CalDAV(가짜 서버), 화면 쓰기 API, 에이전트 쓰기 승인 규칙 표, iCalendar 왕복, OAuth(가짜 OAuth 서버), 붙여넣기 숨김 입력 |
| 메일 | `mail.test.ts`(19), `imap-wire.test.ts`(2), `mail-send.test.ts`(15), `mime.test.ts`(6), `mail-addr-input.test.ts`(2) | 메일 사본 · 에이전트 읽기 도구, imapflow 실제 호출(가짜 IMAP 서버), 초안 · 승인 · 보내기(가짜 SMTP), MIME, 주소 칸 |
| `11dd424` 뒤 더한 것 | `planned-task` · `planned-web`(예정 · 결정 필요), `yolo` · `yolo-cli` · `yolo-web` · `yolo-supervise`(큐 yolo), `chat-yolo` · `chat-yolo-cli` · `chat-yolo-web` · `cli-chat-yolo`(대화 yolo), `inbox-owner` · `inbox-owner-close` · `inbox-owner-notify` · `inbox-owner-view`(몫 가르기), `resolver` · `actor-label` · `task-actor-wording`(처리자), `review-decision-note`(정할 일의 메모 필수), `agy-limits` · `codex-limits` · `session-account` · `chat-account-line`(한도 · 계정 한 줄), `ask-body`(요청 글 틀), `full-test-repeat`, `transcript-groups` · `transcript-view`(대화 보기). 모두 `.test.ts`. `ask-assert.ts`는 도우미 | 같은 이름의 기능(커밋 범위 `11dd424..913153e`) |
| `96974a1` 뒤 더한 것(개선 후보 아홉) | `step-limit`(걸음 상한), `cancel-confirm`(실행 중 취소 확인), `limits-settings`(상한 설정 · 종류별 시도 수), `engine-merge-lane`(저장소 · 기준 브랜치마다 반영 차례), `queue-wait`(`iris wait` · 큐 멈춤), `blockers`(뿌리 원인 · 상태별 시간), `parallel-limit`(프로젝트 · 저장소 동시 수), `overlap`(고칠 영역 · 같은 파일 겹침). 시간 초과뿐인 검증 실패는 기존 `verify-flaky`에 더함. 모두 `.test.ts` | 같은 이름의 기능(커밋 범위 `96974a1..b7bf3dc`) |
| 도우미(테스트 아님) | `helpers.ts`, `fake-caldav.ts`, `fake-imap-server.ts`, `fake-smtp-server.ts`, `fake-oauth.ts`, `oauth-worker.ts` | 임시 홈 · 작업자 환경 걷어 내기, 가짜 서버들, "다른 Iris 프로세스" 흉내 |

### `docs/`

| 경로 | 무엇 |
|---|---|
| `docs/DESIGN.md` | 설계(Hermes 문제 → 대응) |
| `docs/planner-plan.md` | 할 일 · 일정 · 메일 통합 계획과 단계 표 |
| `docs/planner-review.md` | 단계별 검토 기록 · 드러난 문제 |
| `docs/planner-chain.log` | 모음 브랜치 자동 진행 기록 |
| `docs/research/connect-calendar-mail.md` | 연결 방식 조사(0단계) |
| `docs/tasks/` | 큐 작업 지시문과 공통 규칙 `_common.md` |
| `docs/working-rules.md` | 작업 기준과 그 까닭, 사건 기록(14절) |
| `docs/chat-settings-plan.md` · `docs/login-accounts-plan.md` | 대화 안에서 설정 바꾸기 계획, 로그인으로 연결 계정 추가 계획 |
| `docs/hermes-compare.md` | Hermes v0.23.6과 Iris의 명령 · 기능 비교 정본(15절) |
| `docs/HANDOFF.md` · `docs/handoff/index.html` | 이 문서 |

---

<a id="data"></a>
## 4. 데이터

### 데이터 홈의 짜임

데이터 홈 = `--home` → `IRIS_HOME` → `~/.iris` 순서(`src/core/util.ts` `resolveHome`). `IRIS_TEST=1`이면 `~/.iris`를 열지 못하게 막는다.

| 경로(데이터 홈 아래) | 무엇 | 만드는 곳 |
|---|---|---|
| `iris.db` (+ `-wal`, `-shm`) | SQLite DB. WAL · `busy_timeout 5000` · 외래 키 켬 | `src/core/db.ts` `Db` 생성자 |
| `logs/<작업 ID>/work-N.log` · `review-N.log` | 큐 실행 로그(CLI 원본 JSON 줄). 샌드박스 규칙 `*.sb`도 여기 | `src/engine/engine.ts` `runAgent` |
| `logs/<작업 ID>/<단계>-N.log.prompt.txt` | 그 실행에 넘긴 지시문을 비밀값으로 보이는 곳을 가려 남긴 기록(소유자만 읽기 `0600`, 가린 곳이 있으면 첫 줄에 그 수). `<단계>`는 `work` · `review`(`runAgent`의 `mode`) · `supervise`(`runSupervisor`). 실행기 종류와 상관없이 엔진이 실행기를 부르기 직전에 쓴다. `iris task logs --prompt`가 이것을 보인다 | `src/engine/promptlog.ts` `writePromptRecord`, `engine.ts` `runAgent` · `runSupervisor` |
| `logs/<작업 ID>/<단계>-N.log.input.txt` | shell 실행기에 넘기는 가리지 않은 원문(`IRIS_PROMPT_FILE`). 명령이 도는 동안만 있고 끝나면 지운다. 엔진이 강제로 꺼져 남았으면 다시 뜰 때 지운다(11절의 알려진 한계) | `promptlog.ts` `promptInputPath` · `removePromptInput`, `src/engine/runners/shell.ts`, `engine.ts` `recover` |
| `logs/<작업 ID>/<단계>-N.log.last.txt` | codex 실행기가 마지막 메시지를 쓰는 파일(`-o`). 샌드박스의 쓰기 허용 목록에 들어 있다 | `src/engine/runners/codex.ts` 9 ~ 10행, `engine.ts` 562 · 1274행의 `writable` |
| `logs/session-<세션>.log` | CLI 대화 로그 | `src/agent/cli-turn.ts` |
| `logs/procs/<id>.log` | 백그라운드 프로세스 출력 | `src/agent/procs.ts` |
| `logs/serve.log` | launchd로 띄운 서버의 출력 | `src/cli/more.ts` `servicePlist` |
| `evidence/<작업 ID>/N.log` | 검증 명령 출력(증거) | `engine.ts` `stageVerify` |
| `evidence/_baseline_<프로젝트>/…` | 기준 브랜치 검증 출력 | `engine.ts` `baseline` |
| `evidence/<세션>/…` | 대화 중 시스템 검증 출력 | `src/agent/loop.ts` |
| `worktrees/<작업 ID>` | 작업 폴더(git worktree, 브랜치 `iris/<작업 ID>`) | `engine.ts` `workspace` |
| `worktrees/_baseline_<프로젝트>` | 기준 브랜치 검증용 폴더 | `engine.ts` `baseline` |
| `worktrees/login-check-<임의 글자>` | 로그인 점검(`iris doctor --live` · 서버 시작)용 임시 worktree. 점검이 끝나면 지운다 | `src/engine/logincheck.ts` `prepareWorkdir` |
| `supervise/<작업 ID>` | 감독 실행의 작업 폴더(작업 폴더가 없거나 고쳐진 채일 때). 작업 폴더가 깨끗하면 그 폴더에서 돈다 | `engine.ts` `runSupervisor` |
| `logs/<작업 ID>/supervise-N.log` · `supervise-N.sb` | 감독 실행 로그 · 샌드박스 규칙 | `engine.ts` `runSupervisor` |
| `shims/` (`git`, `gh`, `security`) | 대리 스크립트 | `src/engine/guard.ts` `ensureShims` |
| `skills/<이름>/SKILL.md`, `skills/.pending/`, `skills/.hub/` | 스킬, 저장 제안 대기, 마켓 격리 · 기록 | `src/agent/skills.ts`, `src/skills/hub.ts` |
| `workspace/` | 프로젝트 없이 연 대화의 기본 작업 폴더 | `src/core/sessions.ts` `createSession` |
| `uploads/<세션>/` | 붙인 파일 | `src/core/attachments.ts` |
| `access-token` | 서버 접근 토큰(한 줄). **코드는 읽기만 하고 만들지 않는다** | `src/server/server.ts` `fileToken` |
| `fake-calendar/<연결 ID>.json`, `fake-mail/<연결 ID>.json` | 미리 설정 `fake` 계정의 가짜 서버 상태 | `src/connect/fake.ts`, `fake-imap.ts` |
| (로그인 폴더) | 코드가 만들지 않는다. AI 계정의 `--config-dir`로 사용자가 정한 폴더가 `CLAUDE_CONFIG_DIR` · `CODEX_HOME`으로 넘어간다 | `src/engine/runners/claude.ts` · `codex.ts` |

운영 컴퓨터의 `~/.iris/node`(전용 Node)는 코드가 만들지 않는다 — 에이전트가 알려 줌. 비밀값 파일 보관소의 위치는 5.5절.

### DB 테이블 전부

마이그레이션 32개(`src/core/db.ts` `MIGRATIONS`, 적용 판수는 `schema_version`의 `v` — 임시 데이터 홈에서 DB를 새로 열어 1 ~ 30이 적용되는 것을 `913153e`에서, 1 ~ 32가 적용되는 것을 `b7bf3dc`에서 확인함). 18 ~ 24번은 번호 주석이 있고, 25 ~ 30번은 번호 주석 없이 더해졌다(번호는 배열 차례로 센 것). `11dd424` 뒤에 더해진 것은 28 ~ 30번 셋이다: 28 `inbox.relayed_words` · 29 `inbox.resolved_yolo` · 30 `sessions.yolo`. `96974a1` 뒤(개선 후보 아홉)에 더해진 것은 31 `projects.max_steps`(기본 250) · 32 `projects.parallel`(기본 0) 둘이다. 예정 상태 · 결정 필요 · 몫 설정 · 큐 yolo · Codex · agy 한도 · 큐 멈춤 · 고칠 영역 · 종류별 시도 수는 마이그레이션 없이 기존 칸(설정 JSON · 작업 flags)에 담는다(아래 표의 각 줄).

| 테이블 | 담는 것 | 주로 읽고 쓰는 모듈 |
|---|---|---|
| `schema_version` | 적용한 마이그레이션 번호 | `db.ts` `migrate` |
| `meta` | 키-값: `settings`(전역 설정 JSON), `engine_lock` 등. `11dd424` 뒤 설정 JSON에 `inbox_owner`(확인함 몫 덮어쓰기, `{종류: user \| agent}` — 사용자만 바꿈)와 `yolo`(큐 yolo: 꺼짐 `null`, 켜짐 `{since, until}` — `until`이 지나면 꺼진 것으로 읽음. 설정 PATCH로는 바꾸지 못하고 `setYolo`로만)가 더해졌다. 큐 yolo 사건을 알림 길마다 한 번씩 넘기려고 읽은 사건 id를 키 `yolo_os_cursor`(macOS 알림) · `yolo_webhook_cursor`(프로젝트 웹훅)에 둔다. `96974a1` 뒤 설정 JSON에 `repo_parallel` · `verify_retry_max` · `review_parse_retries` · `verify_timeout_ask_at`(정수 설정)과 `queue_pause`(큐 멈춤: 돎 `null`, 멈춤 `{since, actor, reason}` — 설정 PATCH로는 바꾸지 못하고 `pauseQueue` · `resumeQueue`로만)가 더해졌다 | `core/settings.ts` `checkInboxOwner` · `writeYoloSetting` · `writeQueuePauseSetting`, `core/queue-pause.ts`, `core/yolo.ts` `setYolo` · `takeYoloEvents`(`osnotify.ts` · `engine.ts` `yoloTick`이 부름) |
| `accounts` | AI 계정(실행기 · 설정 폴더 · 공급자 · 키 **환경 변수 이름** · 단가 · 하루 예산 · 5시간 창을 환산 비용으로 얼마로 볼지 `usage_window_usd`) | `core/config.ts` |
| `account_states` | 계정×모델 상태(limited · auth_blocked · probe, 사유 · 해제 시각) | `core/routing.ts`, `config.ts` |
| `account_limits` | API 공급자가 알려 준 남은 한도(모델별 마지막 값). 아래 `account_cli_limits`와 다른 표 | `agent/runner.ts`·`core/usage.ts` |
| `account_cli_limits` | CLI 실행기가 알려 준 계정의 한도 사용률. (계정, 창)마다 마지막 관측 하나, 이력 없음. 창 이름: Claude(`rate_limit_event`) · Codex(출력 흐름 · rollout 파일)는 `five_hour` · `seven_day`, agy(`agy -p "/usage"`)는 모델 묶음을 앞에 붙인 `gemini:five_hour` · `claude_gpt:seven_day` 꼴. agy가 1970년으로 알려 준 아직 안 쓴 창은 `resets_at = 0`으로 저장하고 지나지 않은 것으로 읽는다. 보여 주기용이며 한도 판단(`account_states`)에는 쓰지 않는다 | `core/usage.ts` `recordRateLimits`(큐 실행 `engine.ts` · CLI 대화 `agent/cli-turn.ts`가 부름) · `accountCliLimits` · `CLI_LIMIT_RUNNERS`, `engine/tokens.ts` 160행(agy 창 이름), `engine/runners/codex.ts` `readCodexRolloutLimits`, `engine/runners/agy.ts` `refreshAgyLimits` |
| `profiles` | 프로필(실행기 · 계정 · 대체 계정 · 모델 · 지침 · 승인 방식 · 최대 호출 · 검토자) | `core/config.ts` |
| `projects` | 프로젝트(경로 · 종류 git/dir · 기준 브랜치 · 검증 명령 · 반영 방식 · 작업자 · 검토자 · 시도/리뷰 상한 · 보호 경로 · 웹훅 · 단계 제한 시간 · 숨길 경로 · 작업 기준 문서 `rules_file` · 공통 지시문 `common_brief` · 감독 `supervisor_profile_id` · `supervisor_auto` · `supervisor_max` · 나누기 `split` · 작업 실행의 걸음 상한 `max_steps` · 프로젝트 동시 수 `parallel`) | `core/config.ts`, `engine.ts` |
| `tasks` | 큐 작업(상태 — `11dd424` 뒤 `planned`(예정)이 더해짐, 칸 `status`에 CHECK가 없어 마이그레이션 없음 · 단계 · 사유 · 시도 · 리뷰 회차 · 브랜치 · 작업 폴더 · SHA · 피드백 · 결과 · flags · 본문 파일 `brief_path` · `brief_project_id` · 이어 올리기 `then_briefs` · `chain_state` · `chain_parent` · `chain_seq` · 검증 단계에 들어온 시각 `verify_since`). 예정 작업은 `flags.planned = true`(대기열로 넘기면 `false`)와 메모 `flags.plan_note`를 쓰고 본문은 빈 글로 저장한다. `96974a1` 뒤 flags에 더해진 것: 종류별 시도 수 `attempt_kinds`, 흔들린 검증을 커밋별로 다시 돌린 횟수 `verify_retries`(옛 `verify_retry_sha` · `verify_retry_count`도 같은 뜻으로 읽음), 시간 초과뿐인 실패 횟수 `verify_timeout_sha` · `verify_timeout_count`, 고칠 영역 `touches` · `touches_from`(user/brief), 바뀐 파일 `changed_files` · `changed_files_more`, 겹침 대기 `overlap_wait` · `overlap_waived` | `core/tasks.ts` `createTask` · `readyTask` · `inflateTask`, `engine.ts`, `core/order.ts` |
| `task_deps` | 작업 순서: 작업(`task_id`)은 앞 작업(`after_id`)이 반영될 때까지 잡히지 않는다. `chain=1`이면 앞 작업이 이어 올린 작업까지. `waived_at` · `waived_by`: 앞 작업이 취소돼 "그래도 시작"을 고른 것 | `core/order.ts` `insertDeps` · `setTaskAfter` · `waiveCancelledDeps` |
| `runs` | 작업자 · 리뷰어 · 감독(단계 `supervise`) 실행 한 번(계정 · 모델 · pid · 결과 · 실패 분류 — `96974a1` 뒤 걸음 상한으로 끊긴 `step_limit`이 더해짐 · 진행 표시 · 걸음 `steps`(도구 호출 수) · 토큰 넷 `tokens_in` · `tokens_cache_write` · `tokens_cache_read` · `tokens_out` — 실행기가 알려 줄 때만, 모르면 NULL) | `tasks.ts` `startRun` · `finishRun`, `engine.ts` |
| `evidence` | 시스템 증거(verify · baseline · review · merge · rebase · note, 그리고 그 실행에 실린 글의 기록 rules · common · decisions) | `tasks.ts` `addEvidence` |
| `findings` | 리뷰 지적(blocking · advisory, 처리 표시) | `engine.ts` `stageReview`, `tasks.ts` |
| `comments` | 작업에 더한 지시(`iris task say`) — 다음 작업자 실행에 실린다 | `tasks.ts`, `engine.ts` `stageWork` |
| `inbox` | 확인함(고른 뒤 일어난 일 `outcome` · `outcome_refs`, "방금 처리한 것"에서 치운 시각 `dismissed_at`, 감독 의견 `advice`, 오래 선 결정을 알린 시각 `stale_notified_at`, 에이전트가 옮긴 사용자 말 원문 `relayed_words`(`--on-behalf`, 2000자까지 — 그 밖은 NULL), yolo로 풀려서 닫혔는지 `resolved_yolo`(1이면 사용자 몫을 사용자 · 사용자 말 옮김이 아닌 처리자가 yolo 동안 닫음)). 예정 작업의 결정 필요는 종류 `plan_decision`. 처리자는 `resolved_by` · `relayed_words` · `resolved_yolo`로 가린다 | `tasks.ts` `resolveInbox` · `dismissInbox` · `addPlanDecision`, `effects.ts`, `core/supervise.ts`, `core/decisions.ts` `inboxResolver`, `core/yolo.ts` |
| `lessons` | 교훈(범위 · 종류 · 적용 조건 · 근거 · 기대 효과 · 판 · 판정 수) | `tasks.ts`, `learning.ts` |
| `lesson_uses` | 교훈이 어느 실행(세션 또는 작업 · 실행)에 실렸고 판정이 무엇인지 | `learning.ts` |
| `lesson_changes` | 교훈 변경 기록(add · status · edit · recur) | `tasks.ts`, `learning.ts` |
| `lesson_origins` | 교훈이 나온 작업 · 지적 | `learning.ts` `learnFromReview` |
| `journal` | 끝난 요청 · 작업의 한 줄 일지 | `learning.ts` `addJournal` |
| `schedules` | 예약 실행(cron) | `core/schedules.ts` |
| `events` | 모든 상태 변경 기록(추가만) | `core/events.ts` `emit` |
| `sessions` | 대화 세션(실행기 · 승인 방식 · 시스템 프롬프트 · 상태 · 토큰 수 · 대화 yolo `yolo`(1이면 켜짐, 기본 0 — 승인 방식과 따로 둠, 돌고 있을 때 바꾸면 `state.next_yolo`에 걸어 두고 다음 턴부터)) | `core/sessions.ts`, `core/session-settings.ts` `setSessionYolo` |
| `messages` | 대화 메시지(추가만, 압축되면 `active=0`) | `sessions.ts`, `agent/loop.ts` |
| `turns` | 사용자 요청 한 번(큐 항목, 출처 `origin`, 붙인 파일) | `sessions.ts`, `agent/runner.ts` |
| `tool_calls` | 도구 호출 집계 | `core/usage.ts` |
| `model_calls` | 모델 호출(계정 · 용도 · 토큰) | `core/usage.ts` |
| `procs` | 백그라운드 프로세스 | `agent/procs.ts` |
| `handoffs` | 대화끼리 넘긴 일 | `core/handoff.ts` |
| `mcp_servers` | 사용자가 추가한 MCP 서버(비밀값 없음 — 환경 변수 이름만) | `agent/mcp.ts` |
| `inbound` · `channel_sessions` · `deliveries` | Discord 받은 글 · 채널별 세션 · 보낸 글 | `gateway/discord.ts` |
| `mail_letters` · `mail_outbox` | 우편함 받은 편지 처리 · 보낼 편지 | `gateway/mailbox.ts` |
| `todos` | 할 일(기한 · 상태 · 누가 · 연결된 메일) | `core/todos.ts` |
| `connections` | 연결 계정(서버 주소 · 로그인 방식 · 권한 · 상태 · 캘린더/메일 동기화 상태). **비밀값 열 없음** | `connect/accounts.ts`, `calendar.ts`, `mail.ts` |
| `calendars` · `calendar_events` | 캘린더 · 일정 사본(원문 iCalendar 보관) | `connect/calendar.ts` |
| `calendar_agent_writes` | 에이전트의 일정 쓰기 기록 · 승인 대기 | `connect/agent-calendar.ts` |
| `calendar_conflicts` | 알린 일정 충돌(두 회차의 짝, 키 하나). 풀리면 `resolved_at`. 풀리기 전에는 같은 짝을 다시 알리지 않는다. 풀린 뒤 다시 생기면 `resolved_at`을 비우고 새 충돌로 다시 알린다 | `connect/conflicts.ts` `checkConflicts` |
| `mail_folders` · `mail_threads` · `mail_messages` | 메일함 · 대화 묶음 · 메일 사본(`mail_messages.bulk`: 소식지 · 광고 머리말이 있는 메일, `todo_check`: 할 일 제안 판단 상태) | `connect/mail.ts`, `connect/todo-suggest.ts` |
| `mail_drafts` · `mail_send_requests` | 초안 · 에이전트 보내기 요청 | `connect/mail-drafts.ts` |
| `mail_todo_suggestions` | 메일에서 나온 할 일 제안(계정 + Message-ID인 `mail_key`로 하나, 출처 rules · agent, 상태 open · accepted · dismissed). 닫은 제안은 같은 메일을 다시 받아도 다시 뜨지 않는다 | `connect/todo-suggest.ts` |
| `briefs` | 아침 요약, 지역 날짜마다 한 줄(상태 sending · sent · skipped, 글 · 다듬은 글 · 확인함 ID) | `connect/brief.ts` |

### 마이그레이션을 더하는 법

1. `src/core/db.ts`의 `MIGRATIONS` 배열 **맨 끝**에 SQL 글 하나를 더한다(앞의 것은 고치지 않는다 — `docs/tasks/_common.md`). 번호 주석을 단다(지금 마지막이 32 — 25 ~ 32번은 번호 주석이 빠져 있다).
2. 열 추가는 `ALTER TABLE … ADD COLUMN`. `NOT NULL`이면 `DEFAULT`를 준다. `session_id`처럼 제약을 바꿔야 하면 새 테이블로 옮긴다(12번 `lesson_uses_v11`이 예).
3. 다음에 `Db`를 열 때 `migrate()`가 `schema_version` 이후의 것을 트랜잭션으로 하나씩 적용한다.
4. 테이블 정의는 `STRICT`를 쓴다(기존 관례).

### 이벤트 기록

- 모든 상태 변경은 `emit(db, {type, actor, message, task_id?, project_id?, data?})`로 `events`에 추가만 된다(`src/core/events.ts`).
- `actor`는 호출 경로가 정한다: `user:cli`, `user:web`, `engine`, `worker:<프로필>`, `reviewer:<프로필>`, `agent:<프로필>` 등. `878d923` 뒤에 `supervisor:<프로필>`(감독 — `src/core/supervise.ts`)과 `ext-agent:cli`(CLI에서 `--as agent`로 남긴 글 — `src/core/decisions.ts` `AGENT_NOTE_ACTOR`)가 더해졌다. `11dd424` 뒤로는 `--as`가 없어도 에이전트 CLI(Claude Code · Codex · agy) 안에서 부르면 `ext-agent:cli`가 된다(`inAgentShell` — 환경 변수 `AGENT_ENV_MARKERS`가 있다 / 없다만 봄, 시험 모드에서는 보지 않음). 순서: `--as` > `--on-behalf`(에이전트) > `IRIS_ACTOR` > 에이전트 CLI 안 > `user`(`src/cli/main.ts` 57행 주석).
- 작업 상태 전이는 `transition()` 한 곳에서만, **사유 없이는 저장하지 않는다**(`src/core/tasks.ts`).
- 웹은 SSE로 새 이벤트를 받아 다시 읽는다(7절), OS 알림도 이벤트를 본다(`src/core/osnotify.ts` `startOsNotifier`). CLI: `iris events [-f]`.

`878d923` 뒤에 생긴 이벤트 종류 가운데 운영에 쓰이는 것(`git diff 878d923..HEAD -- src`에서 `type:`을 찾아 확인함. **전부가 아님** — 실패 기록용 `calendar.conflict_failed` · `mail.todo_suggest_failed` · `planner.failed` 등과 대화 목록용 `session.renamed` · `session.deleted` 등은 뺐다):

| 이벤트 | 언제 생기나 | 내는 곳 |
|---|---|---|
| `run.leftover` | 작업자 · 검증 실행이 끝난 직후, 또는 엔진 재시작 때 그 실행의 표식이 든 프로세스가 남아 있어 껐음(끈 것이 있을 때만) | `src/engine/engine.ts` `sweepLeftovers`, `src/engine/leftover.ts` |
| `run.long` | 실행이 끝났는데 걸음(도구 호출)이 150을 넘음(캐시 읽기 토큰을 함께 적음). 알리기만 한다 — 끊는 것은 `run.step_limit`(아래 `96974a1` 뒤 표) | `engine.ts`, `src/core/usage.ts` `longRunNote` |
| `turn.split_nudge` | 대화 한 요청의 도구 호출이 설정 `split_nudge_steps`(2배에서 한 번 더)에 닿아 나누기 알림을 보냄 | `src/agent/split-nudge.ts` `noteSplitNudge` |
| `lesson.guard_waiting` | 실린 교훈인데도 실패가 되풀이됐으나 걸친 작업 · 대화가 설정 `guard_min_tasks`보다 적어 가드 후보로 올리지 않음 | `src/core/learning.ts` |
| `lesson.guard_task` | 확인함에서 가드 만들기를 골라 작업을 큐에 넣음 | `src/core/effects.ts` |
| `inbox.stale` | 작업에 묶인 결정과 에이전트 몫 요청(작업에 묶이지 않았어도)이 설정 `stale_inbox_min`분 넘게 서 있음(처음 한 번, 그 뒤 한 시간에 한 번까지). 항목마다 `owner`, 글에 몫 수. OS 알림 · Discord · 프로젝트 웹훅이 이것을 본다 | `src/core/supervise.ts` `checkStaleInbox`, `src/core/osnotify.ts`, `src/gateway/discord.ts` |
| `inbox.advice` · `supervise.applied` · `supervise.reverted` | 감독 의견을 붙임 / 감독이 스스로 돌려보냄 / 감독이 작업 폴더를 바꿔 감독 전 상태로 되돌림 | `supervise.ts` `saveAdvice` · `applySupervisorAdvice`, `engine.ts` |
| `inbox.dismissed` | "방금 처리한 것"에서 치움 | `src/core/tasks.ts` `dismissInbox` |
| `verify.waiting` · `verify.retry` · `verify.flaky` · `verify.skipped` | 같은 저장소의 다른 검증을 기다림 / 흔들림 의심으로 그 명령만 다시 돌림(같은 커밋에서 설정 `verify_retry_max`번까지, 기본 1) / 흔들린 시험으로 기록 / 나누기 지시서만 바뀐 커밋이라 검증 명령을 건너뜀(`reason: split_briefs`, 증거 `note`도 남김) | `engine.ts` `stageVerify`, `src/core/flaky.ts` `recordFlaky` |
| `verify.protected_ok` | 바뀐 보호 파일이 모두 이 작업에서 승인한 내용(blob)과 같아(커밋 id만 바뀜) 다시 묻지 않고 지나감(`data: { files, head }`) | `engine.ts` `stageVerify` |
| `review.rebased` | 검토 전에 기준 브랜치가 앞으로 가 리뷰어를 띄우지 않고 검증으로 되돌림 | `engine.ts` |
| `task.after` · `task.brief` · `task.chain_spawned` · `task.chain_empty` · `task.chain_state` · `task.split` | 앞 작업 바꿈 / 본문을 파일에서 읽음 / 지시문을 작업으로 이어 올림 / 이어 올릴 지시문이 없음 / 이어 올리기 상태 바뀜 / 나누기(auto)로 이어 올림 | `src/core/order.ts` |
| `task.reassigned` | 확인함에서 작업자(프로필 · 모델)를 바꿔 맡김 | `tasks.ts` |
| `rules.missing` · `rules.truncated` · `common.missing` · `common.truncated` | 작업 기준 문서 · 공통 지시문을 읽지 못해 싣지 않음 / 잘라서 실음 | `engine.ts` |
| `account.probe_handed` | 한도가 풀렸는지 보는 시험 실행이 응답 없이 실패해 시험을 다음 작업에 넘김 | `engine.ts` |
| `session.settings` · `session.settings_failed` · `session.continued` | 대화 설정을 턴 경계에서 적용 / 적용 실패 / 새 대화로 이어 감 | `src/core/turn-boundary.ts`, `src/core/session-settings.ts` |
| `brief.sent` · `brief.skipped` · `calendar.conflict` · `calendar.conflict_resolved` · `mail.todo_suggested` | 아침 요약 보냄 / 너무 늦어 건너뜀 / 일정 충돌 새로 생김 / 풀림 / 메일에서 할 일 제안 | `src/connect/brief.ts`, `src/connect/conflicts.ts`, `src/connect/todo-suggest.ts` |
| `connect.oauth_signin_started` | 로그인으로 계정 추가를 시작함 | `src/connect/oauth.ts` |

`11dd424` 뒤에 생기거나 뜻이 넓어진 이벤트 가운데 운영에 쓰이는 것(`git diff 11dd424..913153e -- src`에서 `type:`을 찾아 확인함. **전부가 아님** — 메일 · 교훈 · 하위 대화 쪽에서 문구만 바뀐 것은 뺐다):

| 이벤트 | 언제 생기나 | 내는 곳 |
|---|---|---|
| `yolo.on` · `yolo.off` · `yolo.expired` | 큐 yolo를 켬(이미 켜져 있으면 시간을 새로 정함 — `data.renewed`) / 켜져 있던 것을 끔 / `--min`으로 정한 시간이 다 돼 꺼진 것을 처음 봄. macOS 알림 · Discord 알림 채널 · 프로젝트 웹훅이 한 번씩 알린다 | `src/core/yolo.ts` `setYolo` · `checkYoloExpiry`, `src/core/osnotify.ts`, `src/engine/engine.ts` `yoloTick` |
| `session.settings`(대화 yolo) | 대화 yolo를 켜고 끔 — 승인 방식 바꾸기와 같은 기록 한 줄(`data.changes`의 `field: 'yolo'`, `applied`: 바로 · 다음 턴부터 · 거둠). 대화 yolo만의 이벤트 종류는 따로 없다 | `src/core/session-settings.ts` `setSessionYolo`, `src/core/turn-boundary.ts` `writeSettingRecord` |
| `run.full_test_repeat` | 작업자가 한 실행에서 프로젝트 검증 명령의 전체 시험 부분을 두 번 이상 돌림(실행이 끝날 때 로그로 셈, `data: { run_id, count, command }`). 막지 않는다. `iris task show`의 실행 줄과 `iris usage`의 "전체 시험 되풀이"가 이것을 읽는다 | `src/engine/engine.ts` `noteFullTestRepeat`, `src/engine/fulltest.ts`, `src/core/tasks.ts` 455행, `src/core/usage.ts` 78행 |
| `account.limits_refreshed` | agy 한도를 실행 없이 새로 읽어 옴(CLI `--refresh` · 웹 단추) | `src/engine/runners/agy.ts` `refreshAgyLimits` |
| `account.limits_read_failed` | agy 실행 뒤 한도 자동 읽기(`agy -p "/usage"`, 제한 시간 30초)가 실패함(0이 아닌 종료 · 읽을 것 없는 출력은 곧바로 한 번 더 읽고, 그래도 실패일 때만) — 작업 사건으로, 고정 문구와 까닭(spawn · timeout · exit · empty)만(CLI 출력 없음), `data.account_ids`는 남기려던 계정들. 꺼짐 · 쿨다운 · 취소는 남기지 않는다. 프로필에 계정이 없는 agy 실행(CLI 기본 로그인)도 등록된 agy 계정이 있으면 읽어 그 계정 모두에 남긴다(`src/core/usage.ts` `limitAccountIds`) | `src/engine/engine.ts` `saveLimits` |
| `task.edited` | 예정 작업의 제목 · 메모 · 결정 필요를 고침(`task edit`) | `src/core/tasks.ts` `editPlannedTask` |
| `task.created`(예정) | 예정 작업을 올림 — 글이 "예정 작업 생성", `data.planned: true` | `src/core/tasks.ts` `createTask` |
| `inbox.resolved` | 글 끝에 "· 처리: <처리자 이름표>", `data`에 `by`(`user` · `agent` · `relay` · `other`)와 옮긴 말 `relayed_words` · yolo로 닫았으면 `yolo: true` | `src/core/tasks.ts` `resolveInbox`(838행) |

`96974a1` 뒤(개선 후보 아홉, `96974a1..b7bf3dc`)에 생긴 이벤트(`git diff 96974a1..HEAD -- src`에서 `type:`을 찾아 확인함):

| 이벤트 | 언제 생기나 | 내는 곳 |
|---|---|---|
| `run.step_limit` | 작업 단계 실행의 걸음이 프로젝트 `max_steps`를 넘어 엔진이 실행을 끊음(`data: { run_id, max_steps, steps }`) | `src/engine/engine.ts` `runAgent` |
| `verify.timeout_requeue` | 다시 돌려도 시간 초과뿐인 검증 실패라 작업자에게 보내지 않고 검증 대기열로 되돌림(`data: { command, revision, count }` — 같은 커밋에서 몇 번째인지) | `engine.ts` `stageVerify` |
| `queue.paused` · `queue.resumed` | 큐를 멈춤 / 재개함. `actor`가 처리자(사용자 · 에이전트). 이미 멈춰 있을 때 다시 멈추면 남기지 않는다 | `src/core/queue-pause.ts` `pauseQueue` · `resumeQueue` |
| `parallel.waiting` | 프로젝트 동시 수(`parallel`) · 저장소 동시 수(`repo_parallel`)에 닿아 대기열에서 건너뜀. 사유가 바뀔 때만(`data: { scope, limit, holders }`) | `engine.ts` `parallelWait`, `src/core/parallel-limit.ts` |
| `task.overlap` | 고칠 영역이 겹치는 작업을 기다림(`data.kind = touches`) / 같은 파일을 바꾼 앞선 작업의 반영을 검증 앞에서 기다림(`data.kind = files`). 사유가 바뀔 때만 | `engine.ts` `overlapWait`, `src/core/overlap.ts` |
| `task.overlap_waived` | 영역이 겹치는 앞선 작업이 확인 필요로 `stale_inbox_min`분(0이면 60분)을 넘게 서 있어 기다리지 않고 시작함 | `engine.ts` `overlapWait` |
| `task.status`(반영 차례) | 같은 저장소 · 기준 브랜치의 다른 반영을 기다린 사이 기준이 앞서 가 검증 단계로 되돌림 — 사유 글 "같은 저장소의 다른 반영을 기다린 뒤 기준 …가 앞서 감 → … 다시 검증". 따로 이벤트 종류는 없다 | `engine.ts` `stageMerge` · `requeueIfBaseMoved` |
| `task.edited`(고칠 영역) | `task edit --touches`로 고칠 영역을 바꿈(예정이 아닌 끝나지 않은 작업도) | `src/core/tasks.ts` `editPlannedTask` |

---

<a id="flows"></a>
## 5. 큰 흐름 다섯 가지

<a id="flow-queue"></a>
### 5.1 큐 작업

**상태**(`src/core/tasks.ts` `STATUSES`, 한국어 글은 `TASK_STATUS_KO`): `planned`(예정 — 엔진이 잡지 않음, 아래 "예정 작업과 결정 필요") · `queued`(대기열) · `running`(엔진이 잡음) · `waiting`(계정 한도 · 인증으로 자동 재개 대기 — 시도 횟수를 쓰지 않음) · `needs_user`(확인함 답 대기, 만료 없음) · `done`(반영됨) · `cancelled`.
**단계**(`STAGES`): `work` → `verify` → `review`(검토자가 있을 때) → `merge`. 단계가 체크포인트라 엔진이 꺼졌다 켜져도 같은 단계부터 다시 한다(`Engine.recover`).

1. **추가** — `iris task add` / `POST /api/tasks` / 확인함의 작업 제안 승인 → `createTask`(`src/core/tasks.ts`). 프로젝트 · 담당 프로필(없으면 프로젝트 기본) 확인, 검토자와 같은 프로필이면 거부, 같은 제목 · 본문의 열린 작업이나 같은 `--key`가 있으면 새로 만들지 않음. 제목에 줄바꿈(`\n` · `\r` · U+2028 · U+2029, 앞뒤에만 붙은 것도)이 있으면 `bad_task`로 거절하고(`assertOneLineTitle`), 예약 실행은 저장할 때 같은 검사로 `bad_schedule`. 대화 에이전트가 제안한 작업 · 일정은 확인함 승인 때 공백을 한 칸으로 줄여 만든다(`oneLineTitle`, `src/core/effects.ts`, 커밋 `56d198b` · `afcc3f3`). `queued/work`로 들어간다. 예약 실행도 이 함수로 넣는다(`fireDueSchedules`). 앞 작업(`--after`)과 지시서 파일(`--brief`)을 걸 수 있고, 프로젝트 `split`이 `auto`면 나누기 표시를 붙인다(아래 "큰 작업 나누기" · "작업 순서"). `--planned`면 `queued` 대신 `planned`로 들어간다(아래 "예정 작업과 결정 필요"). 상태 사유는 처리자 원문(`user:cli`) 대신 사람이 읽는 이름표로 쓴다("에이전트가 올림" · "사용자(CLI)가 올림" — `actorLabel`. 일정 · 이어 올리기 · 엔진처럼 사용자 · 에이전트가 아닌 처리자는 "생성됨 (<원문>)", 작업 t_nn7pepkr · t_keees0p2).
2. **잡기** — `Engine.tick`(1초마다, `iris serve`가 띄움)이 설정 `max_parallel`(기본 3)만큼 `queued`를 우선순위 · 생성 순으로 잡아 `running`으로 바꾼다(`claim`, CAS). 엔진은 데이터 홈마다 하나(`meta.engine_lock` + 하트비트). 잡기 전에 앞 작업이 안 끝난 작업(`readyToStart` → `orderState`), 고칠 영역 · 바뀐 파일이 겹치는 작업을 기다리는 작업(`overlapWait`), 같은 저장소 검증 자리를 기다리는 작업(`verifyWait`), 프로젝트 · 저장소 동시 수에 닿은 작업(`parallelWait`)은 이 차례로 보고 건너뛴다(뒤 작업은 막지 않는다 — 아래 "동시 수 · 겹침 · 큐 멈춤"). 큐가 멈춰 있으면 선점하지 않는다 — `claim`이 멈춤 확인과 선점을 한 쓰기 트랜잭션(`db.tx`, `BEGIN IMMEDIATE`)에서 하고, 실행이 끝나 다음 단계를 이어 갈 때도 같은 `claim`을 지난다. 틱 순서: 작업 폴더 치우기 → 계정 풀기 → 기다리던 작업 풀기 → 예약 실행 → 나눈 지시서 이어 올리기(`spawnChains`) → 멈춤 감독(`superviseTick` · `staleTick`) → 큐 yolo 시간 지남 확인 · 사건 웹훅 알림(`yoloTick`) → 잡기 → 대화 턴(`engine.ts` `tick`). 잡는 것은 `queued`뿐이라 `planned`는 잡히지 않는다(`tick`의 `SELECT … WHERE status = 'queued'`).
3. **작업 폴더** — git 프로젝트면 `worktrees/<작업 ID>`에 브랜치 `iris/<작업 ID>`를 기준 브랜치에서 만든다(`workspace`, `g.ensureWorktree`). git이 아닌 프로젝트는 그 폴더에서 바로 돈다.
4. **작업자 실행**(`stageWork`) — 지시문(`src/engine/prompt.ts` `buildWorkPrompt`)의 차례: 프로필 지침 → 제목 · 본문 → 나누기 절(`splitSection`, 첫 작업 실행에만) 또는 지시서만 고치라는 절(`splitReworkSection`, 다시 돌 때 바뀐 것이 지시서뿐이면) → 공통 지시문(`common_brief`) → 작업 규칙(끝 줄이 "마지막 메시지는 아래 보고 형식으로 쓴다") → 공용 보고 형식(`REPORT_FORMAT`, `src/core/report-format.ts`, 작업 t_8zk191hb) → 작업 기준 문서(`rules_file`)의 작업자 몫 → 교훈(바깥 CLI 작업자만. 켜진 것 전부가 아니라 `selectTaskLessons`가 글자 예산 `TASK_LESSON_BUDGET` = 3000자 안에서 고른 것 — 사람이 적은 규칙 먼저, 그다음 작업 제목과 겹치는 것 · 최근 것. 넘친 교훈은 꺼지지 않고, 실리지 않은 교훈은 쓰임 · 판정에 세지 않는다 — `src/core/learning.ts`, 커밋 `0b9c2bd`) → 앞 작업 리뷰 권고(최대 5개, `ADVISORY_LIMIT`) → 피드백 → 사용자 추가 지시 → 에이전트 의견(5.3). 계정을 고르고(`pickAccount`, 막혔으면 대체 계정 또는 `waiting`) `runs`에 적고 실행기를 부른다(`runAgent`). 실행기를 부르기 직전에 비밀값으로 보이는 곳을 가린 지시문을 `<실행 로그>.prompt.txt`로 남긴다(`writePromptRecord`, 4절). 환경은 `workerEnv`(6절). 실행마다 환경 변수 `IRIS_RUN_MARK`(값은 실행 ID)를 주고, 실행이 끝나면 그 표식을 지닌 남은 프로세스를 끈다(아래 "남은 프로세스"). 실행 중 1초마다 걸음(도구 호출) 수 · 활동을 `runs`에 적고, 끝나면 토큰(`tokens_in` · `tokens_cache_write` · `tokens_cache_read` · `tokens_out`, 실행기가 알려 줄 때만)을 적는다. 걸음이 150(`src/core/usage.ts` `LONG_RUN_STEPS`)을 넘으면 이벤트 `run.long`을 남긴다 — 알림일 뿐 실행을 멈추지 않는다(`Engine.noteLongRun`, 커밋 `2e7497b`). **걸음 상한**(커밋 `f0ba254`): 작업 단계 실행 한 번의 걸음이 프로젝트 설정 `max_steps`(0 ~ 5000, 기본 250 — 지금까지 가장 긴 실행 206걸음보다 크게 잡은 값으로 지시서를 쓴 에이전트가 정한 값, `src/core/db.ts` `DEFAULT_MAX_STEPS`, 0이면 상한 없음)를 넘으면 단계 제한 시간과 같은 길로 실행을 끊는다(실패 분류 `step_limit`, 이벤트 `run.step_limit`). native 작업자는 도구 시작 알림 바로 뒤에 중단 신호를 봐서 상한을 넘긴 호출은 실행되지 않는다(`src/agent/loop.ts` `runTool`). 끊긴 뒤는 작업자 실행 실패와 같다 — 중간 상태를 커밋하고 `failAttempt`(사유 "걸음 상한(N) 초과", 피드백에 "처음부터 다시 하지 말고 남은 일만 마무리하라"). 계정 문제로 치지 않는다. 리뷰 · 감독 실행과 대화에는 걸지 않는다. 끊는 사이 사용자 취소 · 엔진 종료가 겹치면 그쪽을 따른다. 작업자 실행이 끝나면 그 실행 로그(Claude Code · Codex · agy의 JSON 줄, native의 도구 시작 줄)에서 작업자가 돌린 셸 명령을 세어, 프로젝트 검증 명령의 전체 시험 부분(준비 명령 `ln` · `cd` 등과 타입 검사 · 빌드 · 린트를 뺀 조각 — 예: `npm test`)을 두 번 이상 돌렸으면 이벤트 `run.full_test_repeat`를 남긴다. 시험 파일 하나만 돌린 명령은 세지 않고, 막지도 않는다 — `iris task show`의 그 실행 줄과 `iris usage`에 보인다(`src/engine/fulltest.ts` `countFullTests` · `repeatTestNote`, `Engine.noteFullTestRepeat`, 작업 t_deg382nx). 공통 지시문의 "고친 곳의 시험만, 전체는 끝에 한 번" 줄(2절)을 장치로 재는 것이다. 끝나면 시스템이 모든 변경을 커밋(`g.commitAll`)하고 `queued/verify`. 실패면 `failAttempt`: 상한(`max_attempts`, 기본 3) 안이면 피드백을 붙여 다시 `work`, 넘으면 확인함 `attempts_exhausted`. 시도를 무엇이 썼는지 종류별로도 센다(커밋 `3bad5a3`, `src/core/attempt-kinds.ts` — 작업자 실행 실패 `worker_failed` · 걸음 상한 초과 `step_limit` · 기준 충돌 `base_conflict` · 변경 없음 `no_change` · 검증 실패 `verify_failed`, flags `attempt_kinds`). 상한 판정은 시도 횟수 하나로 그대로이고 종류별 상한은 없다. 종류별 수는 `attempts_exhausted` 본문 · `iris task show`의 "시도: 2 (변경 없음 1 · 검증 실패 1)" · 웹 작업 상세에 보이고, 시도 횟수를 0으로 되돌리면(`transition`에서 `attempt === 0`) 함께 지운다. 한도 · 인증 실패는 계정 상태로 올리고 다시 고른다(`accountFailure`).
5. **시스템 검증**(`stageVerify`) — 기준 브랜치가 앞서 갔으면 `git rebase`(충돌이면 실패 처리). 바뀐 파일이 없으면 `change` 작업은 실패. 보호 경로(`projects.protected`)를 바꿨으면 확인함 `protected_paths`. 승인은 보호 파일마다 그때의 내용(blob)으로 기억한다 — 다시 올리기(rebase) · 다른 파일만 고친 재작업으로 커밋 id만 바뀌면 다시 묻지 않고(이벤트 `verify.protected_ok`), 승인한 보호 파일이 다시 바뀌었거나 새 보호 파일이 더해졌으면 그 파일만 다시 묻는다(물을 때 `flags.protected_pending`에 적고, 승인하면 `flags.protected_ok`로 옮김 — `{경로: blob id, 지운 파일은 null, blob을 읽지 못한 파일은 "?<커밋>" — 그 커밋에서만 승인된 것으로 봄}`, `src/engine/git.ts` `protectedPending`). `flags.protected_ok`가 있으면 그것으로만 판정하고, `protected_ok_sha`(같은 커밋이면 묻지 않음)는 이 방식 전에 승인돼 `protected_ok`가 없는 작업에만 본다. 보호 경로를 본 뒤, 나누기가 자동으로 건 작업(`then_briefs.auto`)이고 바뀐 파일이 모두 이 작업의 지시서(`splitOutcome` = `split`)면 검증 명령을 돌리지 않고 증거(`note`)와 이벤트 `verify.skipped`(`reason: split_briefs`)를 남긴 뒤 검토자가 있으면 리뷰로, 없으면 반영으로 간다(`engine.ts` 795 ~ 801 · 890행, 커밋 `718dffc` · `51b758b`). 그다음 프로젝트 검증 명령을 **차례로 시스템이 돌려** 증거로 남긴다. 실패하면 같은 명령을 기준 브랜치에서도 돌려 보고(`baseline`, 결과 재사용), 기준에서도 실패하면 확인함 `baseline_broken`(무시 · 이 작업이 고칠 대상 · 검증만 다시 · 취소), 아니면 `failAttempt`. 다 통과하면 검토자가 있으면 `review`, 없으면 `merge`. 같은 저장소(`projects.path`)의 검증 단계는 설정 `verify_parallel`(기본 1, 1~16)개까지만 같이 돌고, 기다리는 작업은 `queued`인 채 `max_parallel` 자리를 쓰지 않는다(이벤트 `verify.waiting`). 같은 파일 겹침으로 기다리는 작업(`flags.overlap_wait`)은 앞선 검증 차례로 세지 않는다. 실패한 명령이 흔들린 것으로 보이면(같은 커밋에서 전에 통과함 · 시간 초과 · 기준에서도 실패하지만 그 기준 커밋이 통과한 기록이 있음) 같은 커밋에서 전역 설정 `verify_retry_max`번(기본 1, 0 ~ 5, 0이면 안 돌림 — 커밋별 횟수는 flags `verify_retries`, 최근 커밋 20개까지) 그 명령만 다시 돌린다(이벤트 `verify.retry`, 다시 통과하면 `verify.flaky`; 같은 테스트가 7일 안에 3번 넘게 흔들리면 확인함 `flaky_test`)(`engine.ts` `stageVerify`, `src/core/flaky.ts` `verifyRetriesUsed` · `bumpVerifyRetry`, 커밋 `8a2f177` · `3bad5a3`). **시간 초과뿐인 실패**(커밋 `6e6d1bb`): 다시 돌려도 실패했고 그 실패가 시간 초과뿐이면(`isTimeoutOnlyFailure` — 읽어 낸 실패가 모두 시간 초과이거나, 읽어 낸 실패가 없고 명령 전체가 제한 시간을 넘음), 기준 브랜치 확인(`baseline_broken`이 먼저)을 거친 뒤 `failAttempt`를 부르지 않고 `queued/verify`로 되돌린다(시도 횟수 그대로, 검증 차례를 맨 뒤로 다시 섬, 이벤트 `verify.timeout_requeue`). 같은 커밋에서 이렇게 된 것이 전역 설정 `verify_timeout_ask_at`번째(기본 2, 1 ~ 10 — 값 2는 지시서를 쓴 에이전트가 정한 값)면 확인함 `verify_timeout`(에이전트 몫, 선택지 검증만 다시 `reverify` · 작업자에게 돌려보내기 `fix` · 취소)으로 묻는다. 커밋이 바뀌면 0부터 센다(flags `verify_timeout_sha` · `verify_timeout_count`). 기준에서도 실패하고 이 작업이 그 실패를 고칠 대상이면 전처럼 작업자에게 간다. 단언 실패가 섞이면 전처럼 `failAttempt`. 검증 명령마다 · 기준 검증마다 새 `IRIS_RUN_MARK`를 주고 끝나면 남은 프로세스를 끈다.
6. **독립 리뷰**(`stageReview`) — 검토자 프로필이 작업자와 같으면 오류. 먼저 기준 브랜치 끝이 작업 브랜치의 조상인지 본다 — 아니면(검증 뒤 기준이 앞으로 감) 검토자를 부르지 않고 이벤트 `review.rebased`를 남기고 `queued/verify`로 돌려보내 기준 위로 다시 올린 뒤 검증부터 한다(리뷰 회차 · 시도 수는 그대로, 커밋 `5372cc5`). 지시문에 diff(최대 12만 자) · 검증 증거 · 열린 막는 결함, 그리고 갈라진 점(`git diff <fork>...HEAD`로 보라는 줄) · 작업 기준 문서의 검토자 몫 · 사용자가 정한 것(`decisionsSection`) · 에이전트 의견(`agentNoteSection`) · 나누기 절(`splitReviewSection`, 아래)을 싣는다(`buildReviewPrompt`). 공통 지시문(`common_brief`)은 검토 지시문에 싣지 않는다. 리뷰어는 읽기 전용(claude `--permission-mode plan`, codex `-s read-only`, agy `--mode plan`, native `plan`). 리뷰어가 파일을 건드리면 되돌린다. 출력에서 판정 JSON을 못 읽으면(또는 리뷰어 실행이 실패하면) 전역 설정 `review_parse_retries`번(기본 1, 0 ~ 5 — 커밋 `3bad5a3`) 다시 돌리고, 그래도 못 얻으면 확인함 `review_unparsable`(기본값이면 두 번째 실패에서, 0이면 첫 실패에서). 막는 결함이 남으면 피드백을 붙여 `work`로, 회차가 `max_review_rounds`(기본 3)에 닿으면 확인함 `review_limit`(이대로 반영 · 한 번 더 고치기 · 취소). 검토자가 결함 설명 앞에 `[정해야 함]`(`DECISION_MARK`)을 붙인 막는 결함이 새로 나오면 회차와 상관없이 작업자에게 돌려보내지 않고 곧바로 같은 `review_limit` 확인함("검토자가 정할 일을 표시함", `flags.review_decision`)으로 올리고 학습으로 보내지 않는다(커밋 `3822f56`). 그 밖의 막는 결함은 학습으로도 간다(5.4). 막는 결함의 범위는 14절의 검토자 기준을 따른다.
7. **반영**(`stageMerge`) — 반영 방식(`merge_policy`): `none`이면 브랜치만 남기고 `done`, `approval`이면 그 커밋에 대한 확인함 `merge_approval`, `auto`면 바로. 기준이 그 사이 앞서 갔으면 `verify`로 돌려보낸다 — 승인한 커밋이면 커밋별 `git patch-id` 지문을 들고 가서, 다시 올린 뒤에도 같으면 검증만 다시 하고 리뷰 · 승인은 이어받는다(`approved_patches`, `approval_carried_sha`). 반영은 원본 저장소에서 **빨리감기만**(`g.fastForward`). **반영 차례는 저장소 · 기준 브랜치마다다**(커밋 `0a068d5`, `Engine.mergeLane` — 열쇠는 git 공용 폴더의 실제 경로(`g.repoIdentity`) + 기준 브랜치 이름): 같은 저장소의 같은 기준 브랜치에 반영하는 작업은 프로젝트가 달라도 하나씩 반영한다. 잠금 안에서 작업 상태와 기준 끝을 다시 읽어, 기다리는 사이 취소됐으면 반영하지 않고, 기준이 앞서 갔으면 빨리감기를 시도하지 않고 잠금 밖 판정과 같은 함수(`requeueIfBaseMoved`)로 검증 단계에 되돌린다(사유 "같은 저장소의 다른 반영을 기다린 뒤 기준 …가 앞서 감"). 그 밖의 까닭으로 git이 빨리감기를 거부하면 확인함 `merge_blocked`. 잠금 안에서 다시 읽은 뒤 빨리감기 전의 짧은 사이에 엔진 밖(사람의 커밋 등)에서 기준이 바뀌면 지금처럼 `merge_blocked`이고, 데이터 홈이 다른 두 엔진이 같은 저장소에 반영하는 경우는 다루지 않는다. 성공하면 `done`, `merged_sha`. **Iris는 push하지 않는다.**
8. **끝난 뒤** — 일지 한 줄(`addJournal`), 바깥 CLI 작업자면 `judgeTaskEnd`, native 작업자면 실패가 있었을 때만 회고(`afterTask` → `reflectSession`). 웹훅 알림(`notify`). `done` · `cancelled` 작업의 작업 폴더는 다음 틱에 지운다(`cleanupWorkspaces`). 나눈 작업이면 다음 틱에 지시서를 작업으로 이어 올린다(아래).

**큰 작업 나누기**(커밋 `d624001` · `12e2470`, 지시서 `docs/tasks/x18-auto-split.md` · `x23-split-review-aware.md`): 프로젝트 설정 `split`(`off` | `auto`, 기본 `off`, git 프로젝트만 — `src/core/config.ts` `splitFor`). `auto`면 `createTask`가 `change` 작업에(`--brief` · `--then-briefs` · `--no-split`이 없고 이어 올린 작업이 아닐 때) "반영 뒤 `docs/tasks/split/<작업 ID>-*.md`를 이어 올림"을 적어 둔다(`splitGlob`, 최대 8개). 첫 작업 실행의 지시문에 크기 가늠 절이 실린다 — 작으면(한 가지 · 파일 10개쯤 이하 · 60걸음쯤 이하) 바로 하고, 크면 코드를 고치지 말고 지시서 2~6개만 써서 커밋하고 보고를 "나눔: N단계"로 시작하라(`splitSection`). 나눴는지는 보고가 아니라 바뀐 파일로 가른다(`src/core/order.ts` `splitOutcome`: 모두 이 작업의 지시서면 `split`, 섞였으면 `mixed`(다른 작업 id의 지시서도 '다른 파일'로 센다 — `src/core/order.ts` 25행 주석), 지시서가 없으면 `direct`). `split`이면 검토 지시문에 "기능 파일이 없는 것은 결함이 아니다, 지시서가 요청을 덮는지 보라"는 절이 실리고(`splitReviewSection`), 막는 결함을 학습으로 보내지 않는다(이벤트 `lesson.skipped`, `reason: split_briefs`). 반영 뒤 `Engine.spawnChains` → `spawnChain`이 지시서를 파일 이름 순으로 작업으로 올리고 앞 작업에 차례로 걸어 하나씩 돈다(같은 프로필, 모델은 원래 작업의 것; 이벤트 `task.chain_spawned` · `task.split`). 이어 올린 작업은 다시 나누지 않는다. `mixed`거나 지시서가 없으면 이어 올리지 않는다(`chain_state=direct`). 나눌 때는 지시서 말고 다른 파일을 바꾸지 않는다. 요청에 지시서를 `docs/tasks/`에 저장하라는 절이 있어도 나눌 때는 저장하지 않고, 검토자도 그것을 결함으로 보지 않는다(`src/engine/prompt.ts` 19 · 32 · 48행, 커밋 `2a9d964`). 지시서만 바뀐 커밋은 검증 명령을 건너뛴다(5단계).

**작업 순서**(커밋 `f988733`, 지시서 `x11-task-order.md`): `iris task add --after "t_a,t_b"`, 시작 전이면(예정 작업 포함) `iris task after <작업> <ID들> | --clear`. 앞 작업에 `--then-briefs`가 걸려 있으면(사람이 건 것이든 나누기 auto가 건 것이든) `+` 없이도 그 작업이 이어 올린 작업까지 모두 반영돼야 시작한다 — 그 작업의 커밋에는 지시문만 있고 구현이 없기 때문이다. `<id>+`는 예전 표기로 계속 받고 뜻이 같다. 다만 기다리는 쪽이 그 작업이 이어 올린 작업 자신이면 `+`가 없을 때 따르지 않는다(자기 자신을 기다리지 않게)(`src/core/order.ts` `followsChain`, 작업 t_5q4dty04). 나누기 auto 작업이 앞 작업이면, 반영 뒤 조각을 확인하는 동안(`chain_state=pending`)은 "나뉜 조각을 확인하는 중"으로 기다리고 조각이 모두 반영돼야 시작한다 — 조각 중 하나가 취소되면 `cancelled`, 결정 대기면 `needs_user`로 보인다. 나누지 않고 바로 했거나(`direct`) 넘어갔으면(`skipped`) 그 작업만 본다(`depView`, 작업 t_e0016552 — 전에는 `+`를 빠뜨리면 조각 반영 전에 시작했다). 앞 작업이 예정 상태면 "예정 상태(지시서 대기)"로 기다리고(결정 필요가 걸렸으면 `needs_user`), 예정에서 완료로 닫힌 앞 작업은 "끝남(엔진 밖)"으로 본다. 표 `task_deps`. 새 상태는 없고 `queued`인 채 기다리다가 앞 작업이 모두 `done`이 되면 다음 틱에 저절로 잡힌다(`orderState`). 한 번 돈 작업은 다시 막지 않는다. 앞 작업이 취소되면 시작하지도 취소하지도 않고 확인함 `after_cancelled`(그래도 시작 · 취소)로 묻는다. `--brief <파일>`은 시작할 때 기준 브랜치에서 읽어 본문에 싣고(10만 자 상한), 못 읽으면 확인함 `brief_missing`.

**남은 프로세스**(커밋 `0643ccc` · `fef0a23` · `4a98d2d`, `src/engine/leftover.ts`): 작업자 · 검토자 · 감독 실행과 검증 명령마다 환경 변수 `IRIS_RUN_MARK`에 고유 값을 주고, 끝나면 `ps`로 그 표식을 지닌 프로세스를 찾아 SIGTERM → 2초 뒤 SIGKILL(`sweepMarks`, `Engine.sweepLeftovers`). 엔진이 다시 켜질 때도 끊긴 실행의 표식으로 쓸어 낸다(`recover` → `sweepMarksSync`). 끈 것이 있으면 이벤트 `run.leftover`. 못 찾는 경우(환경을 비우고 띄운 프로세스 등)는 파일 머리 주석에 한계로 적혀 있다.

**계정 한도가 풀릴 때**(커밋 `9631165`): 한도 해제 시각이 지난 계정의 시험 실행이 첫 응답을 받으면 바로 계정을 풀어(`src/core/routing.ts` `probeAnswered`) 다음 틱에 기다리던 작업이 이어진다. 시험 실행이 응답 없이 작업 쪽 이유로 실패하면 시험을 다른 작업에 넘긴다(이벤트 `account.probe_handed`).

**동시 수 · 겹침 · 큐 멈춤**(개선 후보 11 · 12 · 5, 커밋 `d89a797` · `b7bf3dc` · `36e4246`). 모두 기다리는 작업은 상태를 새로 만들지 않고 `queued`인 채 사유 글만 바뀐다(사건은 사유가 바뀔 때만):
- **동시 수**: 전역 `max_parallel`과 따로, 프로젝트 설정 `parallel`(0 ~ 20, 기본 0 = 상한 없음)은 한 프로젝트의 작업이, 전역 설정 `repo_parallel`(0 ~ 20, 기본 0)은 같은 저장소(`repoKey` — 반영 차례와 같은 git 공용 폴더 판정)를 쓰는 프로젝트들의 작업이 동시에 차지할 단계 수다. 세는 것은 전역 슬롯과 같다(이 엔진이 돌리는 작업 · 검증 · 리뷰 · 반영, 멈춤 감독은 따로). 닿으면 그 작업은 건너뛰고 다음 작업을 본다(사유 "프로젝트 동시 수 N에 닿아 기다림" / "저장소 동시 수 N에 닿아 기다림", 이벤트 `parallel.waiting`). `verify_parallel`은 따로 건다. 둘 다 0이면 `limitConfig`가 null이라 git을 부르지 않는다(`src/core/parallel-limit.ts`). 이름 · 범위는 지시서를 쓴 에이전트가 정한 값이다.
- **겹침 — 미리 알려 준 영역**: 작업의 고칠 영역(`--touches '<글롭>,…'`, 20개까지, 저장소 안 상대 경로, `none`이면 지움 · git 프로젝트만 — 또는 `--brief` 지시서 첫 20줄 안의 `touches:` 줄을 작업이 시작될 때 `loadBrief` 자리에서 읽음, 사람이 준 것(`touches_from = user`, `none` 포함)이 먼저)이 같은 저장소 · 같은 기준 브랜치에서 아직 끝나지 않고 이미 시작한 작업의 영역과 겹치면 작업 단계를 시작하지 않는다. 겹침은 글롭의 와일드카드 앞 고정 접두가 한쪽이 다른 쪽의 접두이거나 같은 글롭이면 겹침(`globsOverlap`). 둘 다 시작 전이면 먼저 만든 쪽이 먼저(그쪽이 앞 작업에 막히지 않았을 때만). 앞선 작업이 끝나면 풀리고, 확인 필요로 `stale_inbox_min`분(0이면 60분)을 넘게 서 있으면 기다리지 않고 시작한다(`task.overlap_waived`). 나누기 지시문은 지시서마다 `touches:` 줄을 적게 한다(`src/engine/prompt.ts`).
- **겹침 — 알려 주지 않은 것**: 작업 단계가 끝나 검증에 들어갈 때, 바꾼 파일(`changed_files`, 1000개까지 — 넘으면 `changed_files_more`로 표시하고 겹치는 것으로 봄)이 같은 저장소 · 기준 브랜치에서 먼저 검증에 들어온(`verify_since`) 작업(검증 · 리뷰 · 반영에서 실행 중이거나 대기열 — 확인 필요 · 계정 대기 · 작업 단계로 돌아간 것은 빼고)의 바꾼 파일과 겹치면, 그 작업이 반영되거나 빠질 때까지 검증 대기열에서 기다렸다가 반영된 기준 위로 다시 올려 검증한다(`filesWait`). 두 갈래 모두 이벤트 `task.overlap`, 뿌리 원인 `overlap`, `iris status`의 `overlap_waiting`(`src/core/overlap.ts`, `Engine.overlapWait`).
- **큐 멈춤**: `iris queue pause [--reason <글>]`(사용자 · 에이전트 모두, 처리자는 `noteActor`)이면 엔진이 큐 작업의 새 단계(작업 · 검증 · 리뷰 · 반영)를 시작하지 않는다. 돌던 실행은 끝까지 가고 끝난 뒤 대기열에 선다. 멈춘 동안 대기열 작업의 사유 앞에 "큐 멈춤 · "이 붙고 재개하면 뗀다(`markPausedQueued`). 대화 · 예약 실행의 대화 쪽 · 멈춤 감독은 그대로다. 상태는 설정 `queue_pause`(DB)에 있어 서버를 다시 띄워도 남는다. 이미 멈춰 있을 때 다시 멈추면 처음 멈춘 처리자 · 사유를 그대로 둔다(사유 500자까지). `iris status` · `iris doctor` · `iris task list` 맨 위에 "큐 멈춤 — …" 한 줄(`queueHeadLine`), 웹 모든 화면 위쪽에 표시와 "재개" 단추(`src/core/queue-pause.ts`).

**상태가 바뀔 때까지 기다리기**(커밋 `36e4246`, `src/core/wait.ts`): `iris wait [--task <id>[,<id>…]] [--project <p>] [--until inbox,idle,done,change] [--timeout <분>] [--json]`은 서버 없이 DB를 2초(`WAIT_POLL_MS`)마다 읽어 조건 하나라도 참이면 끝난다(기본 `inbox,idle`). `inbox`는 범위 안 작업에 묶인 대기 요청(대화에서 나온 요청 · 알림은 세지 않음), `idle`은 범위 안 대기열 · 실행 중 · 계정 대기 0(예정 · 확인 필요는 세지 않음) — 큐가 멈췄고 범위 안 실행이 0이면 사유 `paused`, `done`은 `--task` 작업이 모두 완료 · 취소(조각까지), `change`는 범위 안 작업의 상태 · 단계가 시작 때와 달라짐. 끝남 코드 0, `--timeout`이 지나면 124(`WAIT_TIMEOUT_EXIT`). `--task`는 여러 번 주지 않고 쉼표로 받는다(같은 옵션을 여러 번 받게 바꾸면 `iris events --task`가 깨지기 때문 — 에이전트가 정한 것).

**서 있는 까닭 · 상태별 시간**(커밋 `bbb5ce6`, `src/core/blockers.ts`, 읽기만 — 새 DB 칸 없음): `rootBlocker`가 끝나지 않은 작업의 앞 작업(순서)과 이어 올린 묶음 · 나뉜 조각을 따라 내려가, 실제로 무엇을 기다리는 작업에서 멈춘 **맨 끝 원인**을 돌려준다. 원인 종류(`BlockerKind`): `inbox` · `needs_user` · `account_limit` · `verify_turn` · `parallel_limit` · `overlap` · `running` · `queued` · `planned` · `queue_paused` · `engine_off` · `chain_pending` · `dep_cancelled` · `cycle`. 끝나지 않은 조각이 여럿이면 확인 요청이 걸린 조각이 먼저다(`leadOf`). `iris status`의 "서 있는 것"(`stalledGroups` — 대기열 · 계정 대기 · 확인 필요 · 결정을 기다리는 예정 작업을 원인별로 묶고, 사용자 몫 요청 → 에이전트 몫 요청 → 선 작업이 많은 순, `--json`의 `stalled`), `iris task show`의 "지금 서 있는 까닭"(제 실행이 돌고 있으면 "지금 상태"), 웹 작업 목록(다른 작업 때문에 선 줄 · 순환만)과 상세, API `blocker`. 상태별 누적 시간(`taskTimeline`)은 사건 기록의 상태 전이에서 계산한다 — 시작 대기 · 작업 · 검증 대기 · 검증 · 리뷰 · 반영 · 결정 대기 · 계정 한도 대기 · 예정, 전이가 빈 구간은 "기록 없음"으로 따로. 취소 · 완료 뒤 다시 열린 작업은 닫혀 있던 사이를 빼고 이어서 센다. `iris task show`의 "시간", `iris task times [--project <p>] [--since 7d|<시각>] [--json]`(기간 안에 끝난 작업의 상태별 합계 · 비율과 가장 오래 선 작업 다섯 — 선 시간 = 시작 대기 + 검증 대기 + 결정 대기 + 계정 한도 대기), API 상세의 `times`.

**실행 중 취소는 확인을 받는다**(커밋 `db2b318`): `cancelTask`(`src/core/tasks.ts`)가 상태 읽기 · `user_owned` 거절 · 실행 중 확인 · 취소를 한 쓰기 트랜잭션에서 한다. 작업이 `running`이고 호출자가 확인했다는 표시(`confirmed`)가 없으면 오류 `needs_confirm`(409). CLI는 `iris task cancel <id> --yes`(없으면 단계 · 실행이 시작된 지 몇 분 · 걸음 수 · 작업자 프로필을 보이고 0이 아닌 코드로 끝남, 대화형 물음은 없음), API는 본문 `confirm: true`, 웹 작업 서랍의 "작업 취소" 대화상자는 실행 중이면 무엇이 도는지 한 줄을 보이고 확인 뒤 `confirm: true`를 보낸다. 대기열 · 예정 · 계정 대기 · 확인 필요 작업은 묻지 않는다. 확인함의 "작업 취소" 선택지 · 예정 취소 · 연쇄 취소는 `cancelTask`의 확인을 거치지 않는다. Discord · 대화 에이전트 도구 · 예약 실행에는 작업 취소 길이 없다.

**프로젝트 설정이 읽히는 때**: 엔진은 단계마다 `getProject()`로 프로젝트 행을 새로 읽는다(`Engine.process` 루프 시작). 그래서 기준 브랜치 · 검증 명령 · 반영 방식 · 검토자 · 상한(걸음 상한 `max_steps` · 동시 수 `parallel` 포함)을 바꾸면 **다음 단계부터** 적용된다. 전역 설정 `verify_retry_max` · `review_parse_retries` · `verify_timeout_ask_at`도 그 단계가 돌 때 읽는다(서버를 다시 띄우지 않아도 다음 판정부터). 작업자 프로필은 작업을 만들 때 정해져 `tasks.profile_id`에 남는다. 검토자는 리뷰 단계 시작 때 `projects.reviewer_profile_id`로 읽는다. 검증 명령 목록은 `stageVerify` 시작 때 그때의 것을 쓴다.

**예정 작업과 결정 필요**(작업 t_3mmbc9a1 · t_b6e0c9ft · t_nn7pepkr · t_0s5j5b9q, 커밋 `6c0037a`, `src/core/tasks.ts`의 "예정(planned)" 묶음):
- `iris task add --project <p> "<제목>" --planned [--note <글>|@파일] [--needs-decision "<물음>"]` — 제목 · 메모만 올리고 엔진은 돌리지 않는다. 본문은 늘 빈 글로 저장하고(공백뿐인 본문도), 메모는 `flags.plan_note`. 나누기 표시는 붙이지 않는다. 같은 제목의 예정 작업이 이미 있으면 메모 · 물음이 같을 때만 그것을 돌려주고, 다르면 버리지 않으려고 `duplicate_planned`(409)로 거절한다 — 붙이는 길은 `task edit` 하나다. 예정 작업과 일반 작업은 서로의 중복으로 보지 않는다(`createTask` · `plannedDuplicate`).
- `--needs-decision`이면 확인함 요청 `plan_decision`("결정 필요 — <제목>", 선택지 "결정 답하기"(메모 필수, 작업은 예정에 남음) · "예정 취소")을 함께 만들고 상태 사유를 "결정 필요: <물음>"으로 둔다(`addPlanDecision`). 사용자 몫이다(`src/core/inbox-owner.ts`).
- `iris task edit <id> [--title] [--note <글>|@파일|none] [--needs-decision "<물음>"] [--touches '<글롭>,…'|none]` — 예정 상태에서만(단 `--touches`만 주면 예정이 아닌 끝나지 않은 작업도 고칠 영역을 바꾼다). 답을 기다리는 결정이 있으면 새 물음은 `decision_pending`(409). 대기 중 결정을 지우거나 푸는 길은 확인함뿐이다(`editPlannedTask`, 이벤트 `task.edited`).
- `iris task ready <id> (--body <글>|@파일 | --brief <파일>) [--title] [--profile] [--model] [--priority] [--after]` — 지시서를 붙여 `queued/work`로 넘긴다(그 밖에 이어 올리기 `--then-briefs` 묶음 · `--fixes-baseline` · `--no-common` · `--no-split`도 받는다 — `ReadyInput`). 본문과 지시문 파일 중 하나는 있어야 하고 함께 줄 수 없다. 답을 기다리는 확인함 요청이 있으면 거절. 프로젝트가 `split auto`면 이때 나누기 표시를 붙인다(`readyTask`).
- `iris task done <id> [--note <결과>|@파일]` — 엔진 밖(에이전트 세션 · 사람)에서 끝낸 예정 작업을 취소가 아니라 `done`으로 닫는다. 검증 · 반영은 없고, 결과 메모를 주면 예정 메모를 그것으로 바꾼다. 답을 기다리는 결정이 있으면 거절. 뒤 작업의 순서 대기가 풀린다(`finishPlannedTask`).
- 예정 작업에는 `task say`(추가 지시)를 받지 않는다 — 메모는 `task edit --note`, 지시서는 `task ready`로 안내한다(`src/core/tasks.ts` 510행). 웹 API: `PATCH /api/tasks/:id`(고치기) · `POST /api/tasks/:id/ready` · `POST /api/tasks/:id/done`(`src/server/server.ts`). 큐 숫자에 `planned_needs_decision`(결정 필요가 걸린 예정 작업 수)이 있다(`src/core/tasks.ts` 1269행).

**처리자와 사용자 결정**(작업 t_p4sv31g7 · t_keees0p2 · t_kqn7ber5 · t_tzb000zj · t_cxavqgc9): `task add` · `task after` · `task cancel` · `task retry` · `inbox resolve` · `inbox dismiss`는 처리자를 사용자 / 에이전트로 가려 남긴다(`src/cli/main.ts` `noteActor` — 에이전트 CLI 안에서는 플래그 없이도 에이전트). 에이전트가 `iris inbox resolve <id> <선택> --on-behalf "<사용자 말>"`로 처리하면 원문이 `inbox.relayed_words`에 남고, 그 원문이 다음 작업 지시문의 피드백과 검토 지시문의 "사용자가 정한 것"에 "사용자 결정(에이전트가 옮김): " 머리를 달고 실린다(원문은 JSON 문자열 꼴로 한 줄 — `src/core/decisions.ts` `RELAYED_DECISION_HEAD` · `quoted`). 에이전트가 옮김 없이 남긴 메모는 지금처럼 "에이전트 의견"으로 가고, yolo로 닫은 요청의 메모는 처리자가 누구든 에이전트 의견이다. 사용자 몫 요청이 걸린 작업에 에이전트 이름표로 `task retry` · `task cancel`을 하면 `user_owned`(403)로 거절된다(`src/core/inbox-owner.ts` `assertMayCloseTaskAsks` · `assertMayResolve` — yolo가 켜져 있고 풀리는 종류면 예외, 자세한 규칙은 5.3). 검토자가 세운 "정할 일" 요청이 걸려 있으면 메모 없는 `task retry`는 거절된다(`retryTask`, 커밋 `6c0037a`).

**확인함 → 작업**: 작업에 묶인 확인함 답은 `resolveInbox`가 상태 전이로 바꾸고, 실제 실행은 엔진이 다음 틱에 한다(5.3 표). 엔진이 올리는 요청 글은 공용 보고 형식대로 첫 줄이 "무엇을 정해 주세요 — 선택지들"이고 그 아래 앞서 한 일 · 문제 · 고르면(선택지마다 효과) · 원문 순이다(`src/engine/ask-body.ts` `askBody`, 작업 t_fakcmzs0 · t_z8xtrvd0). 프로젝트 웹훅은 사용자 몫 · 알림 요청만 바로 알리고, 에이전트 몫은 오래 서 있을 때 `inbox.stale`로 알린다(`Engine.notifyAsk` · `src/core/inbox-owner.ts` `notifiesNow`, 작업 t_91rh3sxv).

<a id="flow-chat"></a>
### 5.2 대화

대화는 "세션(대화 하나) → 턴(사용자 요청 한 번, 큐 항목) → 메시지"로 저장된다. 대화 창을 닫아도 턴은 DB에 남아 이어진다(`src/agent/runner.ts` 머리 주석).

1. **세션 만들기** — `createSession`(`src/core/sessions.ts`). 웹 `POST /api/sessions`, `iris chat`(`src/cli/chat.ts`), Discord(`src/gateway/discord.ts`)가 부른다. 프로필의 실행기가 대화용(`CHAT_RUNNERS` = native · claude · codex · agy)이 아니면 거부한다 — shell · fake는 큐 작업 전용(`src/core/config.ts`). 작업 폴더는 프로젝트 경로, 없으면 `<데이터 홈>/workspace`. 승인 방식 · 모델은 프로필 값이 기본(모델은 만들 때 고를 수 있다 — 아래 "대화마다 모델"). 세션 종류: `chat` · `task`(native 큐 작업) · `review`(상호 검토, plan · 지켜보지 않음) · `sub`(위임 하위 세션).
2. **턴 넣기** — `enqueueTurn`이 `turns`에 `queued`로 넣는다(제목이 '새 대화'면 입력 앞 60자로). 출처(`origin`)는 다른 대화가 넘긴 일 · 그 보고 · 우편함 편지일 때만 채운다(`src/core/handoff.ts`).
3. **턴 집기** — `SessionRunner.tick`(`src/agent/runner.ts`). `iris serve`에서는 엔진 틱마다(`engine.ts` `tick` → `sessions.tick()`), `iris chat`에서는 그 프로세스가 따로 만든 실행기가 돈다. 둘이 같이 돌아도 `claimTurn`이 `queued|waiting`일 때만 `running`으로 바꿔 한 번만 돈다. 세션당 동시 1턴, 전체 상한 4. 계정이 없으면 턴 `waiting`, 세션 `waiting_account`.
4. **한 턴 돌리기** — `SessionRunner.run`: 프로필 실행기가 claude · codex · agy면 `runCliTurn`(`src/agent/cli-turn.ts`), native면 `runTurn`(`src/agent/loop.ts`). 진행 중에 보탠 말은 `takeSteer`가 같은 턴에 합친다.
5. **끝** — 턴 `done` · `failed` · `cancelled`, 세션 `idle` · `error`. 출처가 있는 턴이면 `settleHandoff` · 우편함 답장. 일지 한 줄. native만 회고(5.4).

**상태 값**: 턴 `queued | running | waiting | done | failed | cancelled`, 세션 `idle | running | waiting_approval | waiting_account | error`(`src/core/sessions.ts`). 루프가 멈춘 이유 `end_turn | budget | refusal | max_tokens | cancelled | denied`(`src/agent/loop.ts`).

**실행기별 차이(대화)**

| 실행기 | 루프를 누가 | 시스템 프롬프트 | Iris 도구 | 로그인 · 계정 | 그 밖 |
|---|---|---|---|---|---|
| native | Iris(`runTurn`) | `buildSystem`이 세션당 한 번 고정 + 턴마다 `turnHints`(맞는 스킬 · 관련 교훈) | 기본 도구 + 하네스 도구 + 사용자가 붙인 MCP 서버 도구 | 공급자 `anthropic` · `openai`(호환) · `fake`(대본). 키는 `key_env`가 가리키는 환경 변수 | 끝내기 전 확인 `beforeDone`(남은 진행 단계 · 시스템 검증 · 자동 검토), 회고 |
| claude | Claude Code CLI(`claude -p --input-format stream-json …`) | `--append-system-prompt` | Iris 도구 서버(`iris mcp-approve --session <id>`)를 `--mcp-config`로 | 계정의 설정 폴더 → `CLAUDE_CONFIG_DIR` | 도중에 보탠 말을 같은 입력 통로로, `--max-turns`(프로필) · `--max-budget-usd`(하루 예산 남은 금액) |
| codex | Codex CLI(`codex exec --json …`, 이어 가기 `exec resume`) | 붙이는 옵션이 없어 첫 지시 앞에 | 같은 도구 서버를 `-c mcp_servers.iris.*`로(`--tools-only`, 승인 도구 없음) | `CODEX_HOME` | 요청별 도구 승인 통로 없음 |
| agy | Antigravity `agy acp`(JSON-RPC, `src/agent/acp.ts`) | `_meta.antigravity.systemPrompt.append` | 같은 도구 서버(`--tools-only`) | 로그인 폴더를 바꾸지 않음(방법을 확인 못 했다는 주석) | 프로필 `runner_args`를 붙이지 않음 |
| shell · fake | 대화 불가(`createSession`이 막음). 큐 작업 전용 | | | | |

세 CLI 실행기 공통: 계정 고르기(`pickAccount`), 대화 기록 저장, 파일이 바뀌면 시스템 검증(`chatVerify`) 뒤 실패를 CLI에 돌려보내기(최대 3번), 일지. **회고는 하지 않는다**(`runCliTurn`에 회고 호출 없음). 사용자가 붙인 MCP 서버는 native에만 붙는다.

**승인 방식이 실행기마다 옮겨지는 모양**

판정 함수는 하나다: `decide()`(`src/agent/permissions.ts`). 도구 호출을 동작 종류(`read < write < exec < network < destructive / external`, `src/agent/tools.ts`)로 나눠 승인 방식과 맞춘다.

| 실행기 | plan | ask | edit | auto |
|---|---|---|---|---|
| native | 읽기만 | 쓰기 · 실행 · 네트워크 · 외부 · 파괴적 모두 묻기 | 쓰기 · 네트워크 자동, 실행 · 외부 · 파괴적 묻기 | 쓰기 · 네트워크 · 실행 자동, 외부 · 파괴적만 묻기 |
| claude | `--permission-mode plan`(Iris 승인 도구를 붙이지 않음 — Claude Code 자체 plan에 맡김, 세부는 확인 못 함) | `--permission-mode default --permission-prompt-tool mcp__iris__approve` → `decideCliTool` → `decide(ask)` | 같은 플래그, `decide(edit)` | 같은 플래그, `decide(auto)` |
| codex | `-c sandbox_mode="read-only"` | `read-only`(건별 승인 통로가 없어 쓰기 자체가 막힘) | `workspace-write` | `workspace-write`(edit과 같음) |
| agy | `session/set_mode plan` + 승인 요청마다 `decide(plan)` | `default` + `decide(ask)` | `default` + `decide(edit)` | `default` + `decide(auto)` |

- 다른 에이전트 · 우편함에서 온 턴(출처 있음)이면 `auto`를 `edit`으로 낮춘다(`src/core/handoff.ts` `effectiveMode`). codex는 이것을 쓰지 않고 `session.permission_mode`를 그대로 읽는다(`cli-turn.ts` `codexArgs`).
- "묻기"는 확인함 `tool_approval`로 간다(native `loop.ts` `requestApproval`, CLI `cli-approve.ts` `decideCliTool`). 선택지 허용 · 이 세션에서 계속 허용 · 거부. 거부 메모는 에이전트에게 그대로 간다. 터미널 `iris chat`에서는 그 자리에서 묻는다(`chat.ts`).
- 지켜보지 않는 세션(`unattended`, 큐 작업 · 검토)에서는 "묻기"가 "거부"가 된다.
- 승인 방식은 웹 설정 줄 · 웹 입력의 `/mode` · `iris chat`의 `/mode` · `iris chat --resume <id> --mode` · `PATCH /api/sessions/:id`로 바꾼다. 모두 `changePermissionMode`(`src/core/session-settings.ts`)로 가고, 대화가 쉬고 있으면 바로, 턴이 돌고 있으면 `state.next_mode`에 적어 두었다가 턴 경계에서 적용한다(`applyNextMode` — 턴을 잡기 전 · 턴이 끝날 때 `src/agent/runner.ts`). 이미 확인함에 올라간 승인 요청은 새 방식으로 저절로 통과시키지 않는다. 바뀔 때마다 모델에 가지 않는 기록 한 줄(`kind: 'setting'`)과 이벤트 `session.settings`를 남긴다(커밋 `d51c448`, 지시서 `docs/tasks/chat-01-mode-boundary.md`).

**대화 안에서 설정 바꾸기**(지시서 `docs/tasks/chat-01` ~ `chat-04`, 커밋 `d51c448` · `929687d` · `3e5a8eb` · `efe6d98`)

- **첫 메시지 전 프로젝트 · 프로필**: `changeSessionSettings`(`session-settings.ts`)가 모두 검사한 뒤 한꺼번에 바꾼다. 프로젝트를 바꾸면 작업 폴더를 옮기고, 프로필을 바꾸면 모델 · 시스템 글 · CLI 세션을 비운다. 사용자가 승인 방식을 직접 고른 적이 없으면(`state.mode_touched`) 새 프로필의 방식과 견줘 넓히지 않는 쪽으로 맞춘다(`lowerMode`). 턴이 하나라도 있으면(`started` · `profile_started`) · 돌고 있으면(`busy`) 등은 409로 막고 "이어 가기"를 가리킨다(`blockedReason`). 대화용이 아닌 실행기 프로필이면 409 `no_profile`.
- **이어 가기**: 첫 메시지 뒤에는 `POST /api/sessions/:id/continue`(`continueSession`)가 다른 프로젝트 · 프로필로 새 대화 `이어서: <제목>`을 만들고 앞 대화의 사람 · 에이전트 글만 발췌해(메시지당 4,000자, 모두 24,000자 — `src/core/session-carry.ts`) `<이어 온 대화>` … `</이어 온 대화>`로 감싸 첫 요청에 한 번 싣는다. 승인 방식은 넓히지 않는다. 이벤트 `session.continued`.
- **`/명령`**: 웹과 `iris chat`이 같은 해석기를 쓴다(`src/core/chat-commands.ts` `parseCommand`, `COMMAND_HELP`): `/project` · `/profile` · `/mode` · `/model [이름 | -]` · `/yolo [on|off]` · `/continue project|profile` · `/help`. `//abc`는 글자 `/abc`를 보내고, 모르는 명령은 보내지 않는다. `iris chat`에는 `/file`(`/image`) · `/compact` · `/exit`(`/quit`)가 더 있다(`src/cli/chat.ts` `LOCAL_COMMANDS`). 웹 설정 줄은 `web/src/pages/Chat.tsx` `SessionSettingsRow`.
- **창 없이 시작하기**: 웹 "새 대화"는 `#/chat/new` 초안을 열고(`web/src/chatDraft.ts`, 기본값 `GET /api/sessions/defaults`), 첫 메시지를 보낼 때 `POST /api/sessions`로 대화를 만든다. `iris chat`도 `--resume` 없이는 초안을 들고 있다가 첫 메시지에 만든다(`startDraft`) — 메시지 없이 끝내면 대화가 남지 않는다. `POST /api/sessions`에 프로필을 주지 않으면 `defaultChatProfile`(프로젝트 기본이 대화용이면 그것, 아니면 가장 오래된 대화용 프로필, native 먼저).
- `POST /api/sessions` · `PATCH /api/sessions/:id` · `POST /api/sessions/:id/continue`는 Host와 맞는 Origin 머리가 있어야 한다(`src/server/server.ts` `originRequired`, 없으면 403 `origin_required`). 에이전트 도구에는 설정을 바꾸는 길이 없다. 403 안내 글은 터미널의 `/mode` · `/model` · `/project` · `/profile` · `/continue`를 가리킨다(커밋 `32a361a`).

**대화마다 모델**(커밋 `f24b12f` · `d760197` · `9bfddba` · `4872cd6`, 지시서 `docs/tasks/c2a-session-model-api.md` · `c3-chat-model-field.md` · `c1-header-null-model.md`)

- 만들 때: `POST /api/sessions`의 `model`(없거나 빈 값이면 프로필의 모델). 첫 메시지 뒤: `PATCH /api/sessions/:id`의 `model`(`null` · 빈 값 = 프로필 기본) → `changeSessionSettings`. 프로젝트 · 프로필과 달리 첫 메시지 뒤에도 바꾼다 — 막는 것은 사용자 대화(`chat`)가 아닐 때(409 `not_chat`)와 요청이 도는 중(409 `busy`)뿐이다(`src/core/session-settings.ts` `modelBlockedReason`). 실행기 세션(`state.cli_session`)은 그대로 두고 다음 요청부터 새 모델로 이어 간다. 바뀌면 설정 기록 한 줄(`kind: 'setting'`, 칸 "모델")과 이벤트 `session.settings`(`src/core/turn-boundary.ts`).
- 이름 검사: 앞뒤 공백을 떼고 영문 · 숫자로 시작, 영문 · 숫자 · `. _ : / @ [ ] + -`만 128자까지(CLI 인자로 넘어가므로 `-`로 시작 · 공백 든 값을 받지 않음). 실제로 있는 모델인지는 보지 않는다. 어긋나면 400 `bad_value`(`checkModelName`).
- 출처: `settingsState`의 `model_source` — 대화의 모델이 프로필의 모델과 같으면(둘 다 비어도) `profile`, 아니면 `session`. 따로 저장하지 않고 견줘 낸다.
- `/model`: 이름 없이 치면 지금 모델 · 출처와 같은 실행기 프로필들의 모델 목록("목록에 없는 이름도 쓸 수 있습니다"), `/model <이름>`은 바꾸기, `/model -`는 프로필 기본(`src/cli/chat.ts` `chatCommand` · `modelInfo`). 대화를 만들기 전(초안)에는 초안에 들고 있다가 만들 때 넘긴다. 초안에서 `/profile`로 다른 프로필을 고르면 고른 모델을 버리고, 지금 프로필을 다시 고르면 그대로 둔다(`draftCommand`).
- 웹: 설정 줄의 "모델" 칸 — 새 대화(초안) · 진행 중인 대화 모두. 선택지는 프로필 기본 · 같은 실행기 프로필의 모델 · 직접 적기(`web/src/chatSettings.ts` `modelOptions` · `MODEL_NOTE`, `web/src/chatDraft.ts`, `web/src/pages/Chat.tsx` `SessionSettingsRow`). 모델이 빈 대화는 웹 머리줄과 `iris session show`에 "null" 대신 "기본 모델"로 보인다(`chatSettings.ts` `modelFieldLabel`, `src/cli/main.ts` session show).
- 요청이 도는 동안 바꿀 수 없는 까닭은 칸마다가 아니라 설정 줄 아래 한 번만 보인다(좁은 화면에서 글이 세로로 깨지던 것, 커밋 `ab5a737`, 지시서 `docs/tasks/f3-settings-row-narrow.md`).

**이 대화의 계정과 한도**(커밋 `494d2b9` · `c75a55b`, 지시서 `docs/tasks/c4-session-account-server.md`)

- `GET /api/sessions/:id`가 `account`를 싣는다(`src/core/usage.ts` `sessionAccount`). 계정: 이 대화의 모델 호출(`model_calls`) 가운데 계정이 적힌 마지막 호출의 계정(`source: 'last_call'`), 없으면 프로필의 기본 계정(`'profile'`), 둘 다 없으면 `null`. 상태는 `account_states`의 이름과 해제 시각만, 한도는 이미 있는 기록만 읽는다(`observed` CLI 창 관측 · `not_observed` · `provider` 공급자 응답 머리글 · `unknown`). agy는 대화의 모델이 속한 묶음을 `active_group`으로. 계정의 로그인 폴더 · 키 환경 변수 이름 등은 싣지 않고 이름만.
- 웹 대화 머리줄에 한 줄: "계정 이름 · 5시간 창 n% · 초기화 시각"(5시간 창이 없으면 7일 창, agy는 묶음 라벨을 붙인 한 묶음), 7일 창 · 모든 묶음 · 관측 시각은 자세히(툴팁)에. 계정이 없으면 "계정 지정 없음 · CLI 기본 로그인", 남은 양을 알려 주지 않는 실행기는 "쓴 양만 앎"(`web/src/chatSettings.ts` `accountLineView`). 한도 표 자체는 "AI 계정" 화면에 있다(7절).

**대화 화면 보기 방식**(커밋 `03dc40a` · `c46fb78`)

- 셋 가운데 고른다: 기본(도구 호출과 추론을 한 줄로 접음) · 추론 보기(도구 호출은 접고 추론 요약을 함께) · 자세히(도구 호출의 입력 · 결과와 추론을 모두 펼침). 브라우저 `localStorage`의 `iris.transcriptView`에 기억하고, 한 대화 보기와 보드의 모든 창 · 다른 탭이 같이 바뀐다(`web/src/transcriptView.ts` `TRANSCRIPT_VIEWS`, `web/src/pages/Chat.tsx` `useTranscriptView`).
- 답의 글 사이에 낀 잇단 도구 호출 · 추론은 메시지를 넘어 한 묶음으로 접힌다. 접힌 줄의 요약: 끝났으면 "도구 N번 (실패 n) · 추론 n — 읽기 n · 수정 n · 명령 n · 웹 n · 기타 n", 도는 중이면 "승인 대기 — <도구>" · "실행 중 — <도구>"(`web/src/transcriptGroups.ts` `buildTranscriptItems`).

**대화의 yolo**(커밋 `db72cc0` · `111a4e3` · `33c2fac` · `30bec30` · `913153e`, 지시서 묶음 `t_spxfytgt`, 데이터 홈은 `docs/tasks/y3-yolo-data-home.md`) — 큐의 yolo(5.3)와 따로 켠다. 낱말은 "처음 보는 낱말"의 yolo(대화).

- 켜고 끄기: `iris chat --yolo`(새 대화는 만들 때, `--resume`이면 붙는 대화) · 대화 중 `/yolo [on|off]`(이름 없이 치면 뒤집기) · 웹 설정 줄의 YOLO 스위치(켤 때 확인 대화상자) · `PATCH /api/sessions/:id`의 `yolo` · `POST /api/sessions`의 `yolo`(만든 뒤 켜기 함수로, 한 트랜잭션). 모두 `setSessionYolo`(`src/core/session-settings.ts`)로 가고, 이름표는 `user:cli` · `user:web`만(`SESSION_YOLO_ACTORS`, 아니면 403 `forbidden` — `--as agent` · 에이전트 CLI 안 · 메신저 · 우편함은 거절). 사용자 대화(`chat`)만. 승인 방식과 같이 쉬면 바로, 도는 중이면 `state.next_yolo`에 걸어 두었다가 턴 경계에서 옮긴다(`src/core/turn-boundary.ts` `applyNextMode`). 승인 방식(`permission_mode`)은 바꾸지 않아 끄면 켜기 전 방식 그대로다. 위임 하위 세션(`sub`)은 부모의 yolo를 물려받고(`src/agent/loop.ts` delegate), "이어 가기"로 만든 새 대화는 꺼짐으로 시작한다.
- 적용 조건: 켜져 있고 · 지켜보는 사용자가 있고(`unattended` 아님) · 다른 대화 · 우편함에서 온 턴이 아닐 때만(`src/core/handoff.ts` `effectiveYolo`). 판정은 `decide()`의 yolo 갈래(6절 "에이전트 도구 쪽 판정").
- 실행기별: native · Claude · Antigravity는 승인을 Iris에 물어 오므로 `decide()`가 그대로 걸린다. 계획 방식이어도 yolo가 적용되면 실행기의 계획 모드를 풀어(Claude는 `--permission-mode default --permission-prompt-tool …`, agy는 `default`) 쓰기 · 실행이 Iris 판정을 지나게 한다(`src/agent/cli-turn.ts` `cliPermission`, `handoff.ts` `planModeOf`). 실행기의 "모든 권한 건너뛰기" 인자는 어느 경우에도 쓰지 않는다. Codex는 샌드박스를 넓히지 않는다 — 넓히면 Iris 판정 없이 보호 경로까지 열리기 때문(`cliPermission` 주석). Claude는 git push · PR 만들기가 yolo여도 금지 목록으로 막힌다. 이 다른 점은 켤 때 한두 줄로 알린다(`yoloRunnerNote`, 웹은 `GET /api/sessions/yolo-notes`로 읽어 확인 대화상자에 보이고, 읽지 못하면 켜지 않는다 — `web/src/chatYolo.ts` `chatYoloConfirmView`). 계획 방식에서 켜면 "쓰기 · 실행까지 묻지 않는다"는 알림이 붙는다(`YOLO_FROM_PLAN_NOTE`).
- 시스템 프롬프트: 켜진 세션의 "지금 승인 방식" 줄에 무엇이 풀리고 무엇이 그대로인지 한 줄을 붙인다(`src/agent/system.ts` `YOLO_LINE` — 알림일 뿐 판정은 `decide()`). 켜고 끄면 시스템 글을 비워 다음 요청에서 다시 만든다.
- 보이는 곳: `iris chat` 머리 · 프롬프트 앞 `YOLO`(빨간 바탕), `iris session list`의 상태 칸, `iris session show`의 한 줄 · "다음 턴부터" 줄(`src/cli/chat.ts` `CHAT_YOLO_HEAD`, `src/cli/main.ts`), 웹 대화 화면 위쪽 표시(`web/src/pages/Chat.tsx` `ChatYoloBanner`)와 보드의 YOLO 표(`web/src/pages/Board.tsx`).
- 기록: 켜고 끌 때마다 설정 기록 한 줄(칸 "yolo", 바로 · 걸어 둠 · 걸어 둔 것 거둠 · 옮김)과 이벤트 `session.settings`(`turn-boundary.ts` `writeSettingRecord`). DB 칸 `sessions.yolo`(`src/core/db.ts`).

**보고 형식**(커밋 `780a9cc`, `src/core/report-format.ts` `REPORT_FORMAT`): 대화 에이전트의 시스템 글에 공용 보고 형식을 싣는다 — native `buildSystem`(`src/agent/system.ts`), CLI 실행기는 붙이는 시스템 글(`src/agent/cli-turn.ts`). 위임 하위 세션 · 검토 세션에는 싣지 않는다. 사용자에게 묻는 도구(`ask_user` — `src/agent/tools.ts`)와 작업 · 일정 제안 도구(`propose_task` · `propose_schedule` — `src/agent/harness-tools.ts`)의 설명에도 실어, 확인함에서 읽힐 글을 용건부터 쓰게 한다.

**`iris chat` 작은 고침**(커밋 `32a361a`, 지시서 `docs/tasks/s2-chat-cli-small-defects.md`): 표준 입력(파이프)으로 받은 글은 메시지 하나로 그대로 보내는데, 첫 줄(앞 빈 줄 건너뜀)이 `/명령`이면 실행기로 넘기지 않고 오류로 멈춘다 — 대화도 만들지 않는다(`src/cli/chat.ts` `pipedCommand`). `--resume` 첫 줄 "마지막 답"은 글 블록만 한 줄로, 120자를 넘을 때만 잘라 보인다(`lastAnswerLine`, 전에는 JSON이 그대로 보였다).

**큰 일 나누기 알림**(커밋 `8d3f8b7` · `1081bb4`, 지시서 `docs/tasks/x19-chat-auto-split.md`, `src/agent/split-nudge.ts`)

- 시스템 글에 "하네스 기능" 한 줄로 처음 크기를 가늠하고(독립된 부분 셋 이상 · 파일 10개 넘음 · 40걸음 안에 안 끝남) 크면 `todo`로 나누고 독립된 것은 `delegate`(CLI 실행기는 그 CLI의 하위 에이전트 기능)로 맡기라고 적는다(`splitGuide`). 저장된 시스템 글에 이 안내가 없는 기존 대화는 새 요청마다 안내를 붙인다(`splitGuideHint`). 위임 하위 세션(`sub`) · 검토 세션에는 싣지 않는다.
- 한 요청의 걸음(도구 호출) 수가 설정 `split_nudge_steps`(기본 40, 0이면 끔)에 닿으면 한 번, 두 배에서 한 번 더 `[하네스] 이 요청에 N걸음을 썼다 …` 알림을 넣는다(`dueSplitNudge`). 이벤트 `turn.split_nudge`. native는 모델을 부르기 전마다 확인하고(`loop.ts`), CLI는 **claude만** 같은 입력 통로로 넣는다(codex · agy는 시작 안내만, `cli-turn.ts`). 하네스가 요청을 끊거나 대신 나누지는 않는다. 보낸 수와 그 뒤 `delegate` 수는 `iris usage`에 나온다.
- 큐 작업의 나누기(프로젝트 설정 `split`, 5.1)와 다른 기능이다.

<a id="flow-inbox"></a>
### 5.3 확인함

확인함 요청은 모두 `addInbox()`로 만든다(`src/core/tasks.ts`). 선택지마다 "고르면 무엇이 일어나는지"(`effect`) 글이 붙고, 같은 `dedupe_key`의 대기 항목이 있으면 새로 만들지 않는다. 만료되지 않는다. 답은 `resolveInbox()` 한 곳(웹 `POST /api/inbox/:id/resolve`, `iris inbox resolve <id> <선택지> [--note]`, Discord 버튼)이 받는다. 처리 순서: `account_auth`는 그 자리에서 → `applyInboxEffect`(`src/core/effects.ts`, 작업에 묶이지 않은 것) → 작업에 묶인 것은 작업 상태 전이. 모든 답은 `inbox.resolution` · `resolved_note` · `resolved_by`(옮긴 사용자 말이면 `relayed_words`, yolo로 닫았으면 `resolved_yolo=1`)와 이벤트 `inbox.resolved`로 남는다. 닫기 전에 "이 처리자가 닫아도 되는가"를 본다(아래 "몫").

**요청의 몫 — 내가 정할 것 / 에이전트가 처리할 수 있는 것 / 알림**(커밋 `cbae449` · `ba99ea8` · `cf501e7` · `cf8f80c`, 작업 t_sfe1gv3m · t_cxavqgc9 · t_re9yy5pe · t_91rh3sxv, `src/core/inbox-owner.ts`)

- 종류 → 몫과 "왜 그 몫인지" 한 줄을 표 하나(`INBOX_OWNERS`)에 둔다. 처리 규칙 · 보이는 곳 · 알림이 모두 `inboxOwner()`를 쓴다. 기본값(에이전트가 낸 제안):
  - 사용자 몫: `plan_decision` · 검토자가 세운 "정할 일"(가상 종류 `review_decision` — 실제 종류는 `review_limit`, 제목 "검토자가 정할 일을 표시함"으로 가른다, `src/core/tasks.ts` `isReviewDecisionAsk`) · `protected_paths` · 밖으로 나가는 것(`email_send` · `email_unknown` · `mail_send` · `mail_letter` · `mail_tampered` · `calendar_write`) · 대화에서 나온 것(`tool_approval` · `skill_proposal` · `task_proposal` · `schedule_proposal` · `user_question`) · 직접 로그인해야 끝나는 것(`account_auth` · `worker_env_login` · `mail_login` · `calendar_login`).
  - 에이전트 몫: `review_limit` · `review_unparsable` · `attempts_exhausted` · `baseline_broken` · `config_error` · `brief_missing` · `after_cancelled` · `chain_empty` · `flaky_test` · `merge_blocked` · `lesson_guard` · `lesson_revert` · `merge_approval` · `verify_timeout`(`96974a1` 뒤, 커밋 `6e6d1bb`).
  - 알림: `morning_brief` · `calendar_conflict`(덮어쓰지 않는다).
  - 표에 없는 종류는 사용자 몫("분류되지 않은 종류라 사용자에게 남김"). 새 종류를 만들면 표에도 더한다(`test/inbox-owner.test.ts`가 잡는다).
- 덮어쓰기: 설정 `inbox_owner`(`{ 종류: 'user' | 'agent' }`, `iris settings --inbox-owner "<종류>=user|agent|default[,…]"`). **사용자 이름표만** 바꾼다 — 에이전트면 403 `forbidden`(`src/core/settings.ts` `updateSettings` · `checkInboxOwner`, `src/cli/main.ts` `inboxOwnerPatch`).
- 닫기 규칙: 사용자 몫은 사용자(`user:*`) 또는 사용자 말 옮김(`--on-behalf`)만 닫는다. 에이전트 · 감독 · Iris 안의 에이전트가 그냥 닫으면 403 `user_owned`, 오류 글은 "사용자에게 묻고 `--on-behalf`로 처리하거나 사용자가 직접"을 안내한다(`assertMayResolve`). 사용자 몫 요청이 걸린 작업을 에이전트가 `task retry` · `task cancel`로 함께 닫는 길(`assertMayCloseTaskAsks`)과, 그 요청을 함께 닫는 우편함 `trust` · `ack` · `forward`도 막힌다(`src/cli/main.ts` 도움말). 예외는 큐 yolo(아래). 이름표만 보며 신원 확인은 아니다.
- 보이는 곳: `iris inbox`는 대기 요청을 "내가 정할 것 (n)" → "에이전트가 처리할 수 있는 것 (n)" → "알림 (n)" 묶음으로 가르고 줄마다 "몫 · 까닭" 칸을 둔다(`src/cli/main.ts` inbox list). 웹은 작업 화면 맨 위 "내 차례" 칸에 사용자 몫 → 에이전트 몫을 함께 두고 알림만 접힌 칸으로 가른다. 건수는 대기 중인 것만 세고, 기다리는 것이 없으면 칸을 그리지 않는다(`web/src/myTurn.ts` `myTurnGroups`, `web/src/components/MyTurn.tsx`). `iris status`의 확인함 숫자는 사용자 몫만 세고 에이전트 몫(`inbox_agent`) · 알림(`inbox_notice`)은 따로 적는다. 웹 배지 · Discord `!status`의 "내 차례"는 사용자 몫 + 에이전트 몫이다(`src/core/tasks.ts` `inboxOwnerCounts`, `src/gateway/discord.ts`).
- 알림: 요청이 생길 때 바로 알리는 것(macOS · Discord · 프로젝트 웹훅)은 사용자 몫 · 알림뿐이다(`notifiesNow`). 에이전트 몫은 `stale_inbox_min`분 넘게 서 있을 때 `inbox.stale`로 알린다 — 작업에 묶이지 않았어도(`src/core/supervise.ts` `checkStaleInbox`, 글에 "내가 정할 것 n · 에이전트가 처리할 수 있는 것 n" — `ownerCountLine`).

**처리자 셋**(커밋 `20e9f8d` · `7d3fdef` · `d8eeb5d` · `ef42f47`, 작업 t_p4sv31g7 · t_kqn7ber5 · t_dq0azvhe · t_ztxbdega, `src/core/decisions.ts` `inboxResolver`): 처리 기록의 이름표는 **사용자**(`user:cli` · `user:web` · `user:discord:…` → "사용자(CLI)" · "사용자(웹)" · "사용자(Discord)") · **에이전트**(`ext-agent:cli` → "에이전트") · **에이전트(사용자 말 옮김)**(→ `에이전트(사용자 말 옮김: "<원문>")`) 셋이고, 감독 · 엔진 등은 그 밖(actor 그대로). yolo로 닫았으면 "에이전트(yolo)" · "감독 <이름>(yolo)" · "Iris 안의 에이전트 <이름>(yolo)"가 된다.
- 고르는 순서(`src/cli/main.ts` `noteActor`): `--as user|agent` → `--on-behalf "<사용자 말>"`(`inbox resolve`에서만, 처리자는 에이전트, 원문 2000자까지 — `--as user`와 함께 못 씀) → 환경 변수 `IRIS_ACTOR` → 에이전트 CLI 안에서 불렸으면 에이전트(`inAgentShell` — `CLAUDECODE` · `AI_AGENT` · `CODEX_THREAD_ID` · `CODEX_SANDBOX` · `ANTIGRAVITY_CONVERSATION_ID` 가운데 하나가 있으면, `AGENT_ENV_MARKERS`) → 사용자.
- 같은 규칙을 쓰는 명령: `inbox resolve` · `inbox dismiss` · `task cancel`(사유를 주지 않으면 "에이전트가 취소함" / "사용자가 취소함") · `task retry` · `task say`(5.1 "처리자와 사용자 결정").
- 웹 확인함 · 작업 화면은 처리자를 서버가 준 `resolver_label`로 보인다. `iris inbox`의 목록과 "방금 처리한 것" 표에 "처리" 칸이 있다. 작업 화면 개요의 "만든 이"도 사람이 읽는 이름이다(`web/src/actors.ts`, `web/src/pages/Tasks.tsx`).

**검토자가 세운 "정할 일"의 메모 필수**(커밋 `4fd8610` · `6c0037a`, 지시서 `docs/tasks/d1-decision-memo-required.md`): 그 요청의 "한 번 더 고치기"(`another_round`)는 메모 필수다 — 저장된 선택지 위에 얹어 예전 요청에도 붙는다(`src/core/tasks.ts` `inflateInbox`). 메모 · 옮긴 말 없이 고르면 `bad_choice`. 그 요청이 걸린 작업의 메모 없는 `task retry`(CLI · 웹 버튼)도 거절된다(`retryTask`). 에이전트 의견만으로(옮긴 말 없이) "한 번 더 고치기"를 하면 결과 줄에 "검토자는 사용자가 정한 것만 결정으로 받습니다 — 이 에이전트 의견만으로는 정할 일이 닫히지 않을 수 있습니다"가 붙는다(`resolveInbox`).

**yolo(큐)**(커밋 `dd27915` · `c817af9` · `82e24bf` · `1cc05f2`, 작업 묶음 t_xqxhdfyd, `src/core/yolo.ts`) — 대화의 yolo(5.2)와 따로다.

- 켜기 · 끄기: `iris yolo on [--min N]` · `off` · `status`, 웹 시스템 화면의 yolo 스위치(켤 때 확인 대화상자, `web/src/pages/Others.tsx`), `GET` · `POST /api/yolo`. 상태는 설정 `yolo`(`{ since, until }`, `until`이 없으면 끌 때까지)에 두어 서버를 다시 띄워도 남는다. 켜져 있을 때 다시 켜면 시간을 새로 정한다. `until`이 지나면 엔진 틱이 꺼짐으로 되돌린다(`checkYoloExpiry`). 설정 PATCH로는 바꾸지 못한다(`updateSettings`).
- **사용자 이름표만** 켜고 끈다 — 에이전트 이름표(`--as agent`, 에이전트 CLI 안)로 부르면 403 `forbidden`("에이전트는 스스로 승인을 풀 수 없습니다", `assertUserSetsYolo`). 에이전트는 `iris yolo on` · `off`를 부르지 않는다.
- 풀리는 것: 켜져 있는 동안 **작업에 묶인** 사용자 몫 요청(지금 설정으로 사용자 몫인 것 — 예정 작업의 결정 · 검토자가 세운 정할 일 · 보호 경로 승인 · 설정으로 사용자 몫에 둔 큐 종류)을 에이전트 · 감독 · Iris 안의 에이전트가 사용자 말 옮김 없이 닫을 수 있다(`yoloUnlocks`). 풀리지 않는 것: 밖으로 나가는 것 · 사용자가 직접 해야 끝나는 것 · 대화에서 나온 요청(`src/core/inbox-owner.ts` `YOLO_EXEMPT_GROUPS`), 작업에 묶이지 않은 요청, 분류 표에 없는 종류. 확인함 처리 규칙만 풀 뿐, 요청은 지금처럼 만들어지고 엔진 단계(검증 · 검토 · 시도 상한 · 보호 경로 감지)는 그대로다. 켤 때 CLI · 웹이 풀리는 종류와 감독이 처리하지 못하는 프로젝트(감독 프로필 없음 · 상한 0, `yoloSupervisorGaps`)를 보인다.
- 처리 기록: yolo로 풀려서 닫은 요청은 `inbox.resolved_yolo=1`, 이름표에 "(yolo)"가 붙고 메모는 처리자가 누구든 **에이전트 의견**으로 실린다 — 사용자 결정으로 실리지 않는다(`src/core/tasks.ts` `markYolo` · `retryTask`). `iris inbox --yolo`와 웹 확인함의 "yolo로 처리됨" 거르기로 모아 본다. 웹은 그 요청에 "yolo" 표를 단다.
- 감독 자동 적용(`src/core/supervise.ts` `yoloSupervises` · `autoDecision`): yolo를 **켠 뒤 생긴** 풀린 사용자 몫 요청은 감독이 돌고, 감독 지시문에 "네 의견대로 처리될 수 있다"는 안내(`YOLO_SUPERVISE_RULE`)가 실린다. 그 안내를 받고 낸 의견이면 `supervisor_auto=off`여도 · 가름이 정할 일이어도 · 권하는 선택지가 다시 돌리기가 아니어도 그 요청의 선택지 안이면 적용한다. 의견 없음 · 모름 · 언제나 막는 결함 표시 · 작업 상태 · 상한 `supervisor_max` · 같은 결함 되풀이 조건은 그대로다. 켜기 전부터 서 있던 요청은 새로 감독하지 않는다.
- 보이는 곳 · 알림: CLI는 `status` · `doctor` · `inbox` 맨 위에 "YOLO 켜짐 — <언제까지> · 끄기: iris yolo off"(`yoloHeadLine`), 웹은 모든 화면 위쪽 표시(`web/src/App.tsx`, 끄기는 묻지 않고 바로). 켜짐 · 꺼짐 · 시간 다 돼 꺼짐은 이벤트 `yolo.on` · `yolo.off` · `yolo.expired`로 남고 macOS 알림 · Discord 알림 채널 · 프로젝트 웹훅이 한 번씩 알린다(`takeYoloEvents` · `yoloNotice`).

**요청 글을 용건부터**(커밋 `6bca8ba` · `031dca2`, 작업 t_fakcmzs0 · t_z8xtrvd0): 엔진이 작업을 멈추며 올리는 요청(`src/engine/engine.ts`)과 엔진 밖의 요청(흔들리는 시험 `src/core/flaky.ts`, 교훈 `learning.ts`, 계정 인증 `routing.ts`, 이어 올리기 `order.ts`, 에이전트의 질문 · 제안 `src/agent/loop.ts` · `harness-ops.ts`, 메일 `src/connect/mail-drafts.ts`, 캘린더 고르기 `agent-calendar.ts`)이 같은 틀 `askBody`(`src/engine/ask-body.ts`)를 쓴다: 첫 줄 "무엇을 정해 주세요 — 선택지들", 그 아래 앞서 한 일 · 문제 · 고르면(선택지마다 "<이름>: <효과>" — 실제 선택지에서 만들어 어긋나지 않게) · 확인하지 못한 것, 긴 원문은 맨 아래. 알림 "[확인 필요]"의 첫 줄도 그 용건 줄이다(`askNotice`). 예정 작업의 결정 물음은 원문 앞에 정해 달라는 줄을 붙인다(`src/core/tasks.ts` `planDecisionBody`).

**고른 뒤 결과 보이기**(커밋 `d522fab` · `7a99680`, 지시서 `docs/tasks/x6-inbox-visible.md`): `resolveInbox`가 같은 트랜잭션에서 "무슨 일이 일어났나" 한 줄과 가리키는 곳을 `inbox.outcome` · `outcome_refs`(작업 · 프로젝트 · 교훈 ID)에 적는다(마이그레이션 18). 처리한 요청은 24시간 · 20개까지 "방금 처리한 것"으로 남고(`listInbox` `status=recent`, `RECENT_MS` · `RECENT_LIMIT`), "치우기"(`dismissInbox`, `iris inbox dismiss`, `POST /api/inbox/:id/dismiss`, 이벤트 `inbox.dismissed`)로 목록에서 뺀다. 선택지마다 메모가 무엇으로 쓰이는지(`note` · `note_required`)도 붙는다. "방금 처리한 것" 표에는 처리자 칸이 있다(CLI `iris inbox`, 웹 확인함 — 커밋 `ef42f47`).

**요청의 출처와 "누가 이어서 하나"**(커밋 `7a99680`, 지시서 `x7-inbox-context.md`, `src/core/inbox-view.ts`): 목록 · 상세를 읽을 때 `viewInbox`가 `origin`(작업 · 교훈 · 대화 · 계정 · 연결 계정 가운데 어디서 왔나, 작업이면 단계 · 시도 · 리뷰 회차 · 작업자 · 검토자)과 선택지마다 `next`(고르면 어느 단계를 누가 — 프로필 · 모델 · 계정 — 돌리나, 새 작업을 만드나)를 만들어 붙인다. 답할 때 `--profile` · `--model`(API `profile` · `model`)로 다음 작업자를 바꿀 수 있다(이벤트 `task.reassigned`).

**멈춤 감독**(커밋 `7bc7cca`, 지시서 `x12-supervisor.md`, `src/core/supervise.ts`): 프로젝트 설정 `supervisor_profile`(기본 없음 = 감독 안 함, 작업자와 다른 프로필), `supervisor_auto`(`off` 기본 | `fix`), `supervisor_max`(기본 2). 감독 프로필이 있으면 작업에 묶인 요청 여섯 종류(`SUPERVISED_KINDS`: `review_limit` · `attempts_exhausted` · `review_unparsable` · `merge_blocked` · `baseline_broken` · `config_error`)마다 읽기 전용 감독 실행을 한 번 돌려 의견(고칠 일 `fix` · 정할 일 `decide` · 모름, 권하는 선택지, 까닭)을 `inbox.advice`에 적는다(이벤트 `inbox.advice`). 사용자는 `iris inbox resolve <id> --as-advised`로 의견대로 고를 수 있다. **스스로 돌려보내기**는 `supervisor_auto=fix`일 때만 — 의견이 `fix`이고, 권한 선택지가 다시 돌리기 종류(`AUTO_CHOICES`)이고, 보낸 수가 `supervisor_max` 아래이고, 같은 결함이 돌려보낸 뒤 또 남지 않았을 때(이벤트 `supervise.applied`, 감독 메모는 사용자 결정이 아니라 "감독 메모"로 실린다). yolo가 켜져 있으면 사용자 몫 요청에도 감독 의견을 적용할 수 있다(아래 "yolo(큐)"). 따로, 전역 설정 `stale_inbox_min`(기본 30분, 0이면 끔)보다 오래 대기한 작업 요청과 에이전트 몫 요청(작업에 묶이지 않았어도)은 이벤트 `inbox.stale`(요청마다 한 시간에 한 번)로 OS 알림 · Discord · 프로젝트 웹훅에 알린다(`checkStaleInbox`, `engine.ts` `staleTick`).

**메모 · 추가 지시의 글쓴이**(커밋 `2d97ed7` · `b02a212`, 지시서 `x21-note-author.md` · `x26-rename-operator-in-code.md`, `src/core/decisions.ts`): CLI의 `iris task say` · `task retry --note` · `inbox resolve --note`는 `--as user|agent`, 없으면 환경 변수 `IRIS_ACTOR`, 그것도 없으면 에이전트 CLI 안에서 불렸을 때 `agent`, 아니면 `user`로 글쓴이를 정한다(`src/cli/main.ts` `noteActor`, 순서 전체는 위 "처리자 셋"). `user`면 `user:cli`, `agent`면 `ext-agent:cli`(`AGENT_NOTE_ACTOR` — Iris 안의 에이전트 `agent:<프로필>`과 구별), 빈 문자열 · 그 밖의 값은 거절한다. 웹은 늘 `user:web`, Discord는 `user:discord:<id>`. `noteAuthor`가 `ext-agent:`(와 이름을 바꾸기 전의 옛 글쓴이 값, 옛 꼬리표로 시작하는 `user:` 글)를 에이전트로 가른다. 실리는 곳:
- 작업 지시문(`buildWorkPrompt`): 에이전트가 확인함 답 · 다시 시도에 적은 메모는 피드백 절("이전 시도에서 돌아온 것") 안에 `에이전트 의견(사용자 결정 아님): `을 앞에 붙여(`AGENT_NOTE_HEAD`), 에이전트 코멘트(`task say --as agent`)는 "사용자 추가 지시" 뒤의 따로 된 절 `## 에이전트 의견 (사용자 결정이 아님)`(`AGENT_NOTE_WORK_HEAD`)에. 에이전트로 갈리지 않은 코멘트는 "사용자 추가 지시"에 실린다.
- 검토 지시문(`buildReviewPrompt`): 사용자 글은 작업 요청 바로 뒤 "## 사용자가 정한 것"(`decisionsSection`), 에이전트 글은 그 바로 뒤 `## 에이전트 의견 (사용자 결정이 아님)`(`agentNoteSection`). 둘 다 4,000자(`DECISIONS_LIMIT`), 넘으면 오래된 것부터 뺀다.
- 확인함에서 새 작업을 만드는 답(작업 제안 승인 · `flaky_test`의 고칠 작업 · `lesson_guard`의 가드 작업)의 메모도 글쓴이에 따라 "사용자 추가 지시" 또는 에이전트 의견 절로 간다(`noteSectionForNewTask`).
- 에이전트가 `--on-behalf`로 옮긴 사용자 말은 "사용자 결정(에이전트가 옮김): " 머리를 달고 사용자 결정 쪽에 실린다(5.1 "처리자와 사용자 결정", `RELAYED_DECISION_HEAD`). 새 작업을 만드는 답이면 "## 사용자 추가 지시 (에이전트가 옮긴 사용자 말)" 절로(`RELAYED_NOTE_TASK_HEAD`).
- 한계: 호출한 쪽이 준 꼬리표와 환경 변수를 믿을 뿐 신원 확인이 아니다 — 에이전트 CLI 밖(표시 환경 변수가 없는 셸)에서 `--as agent`를 빠뜨린 에이전트 글은 사용자 글로 실린다(`decisions.ts` `inAgentShell` 주석, `main.ts` `noteActor` 주석).

**작업에 묶인 요청**(엔진이 `askUser`로 작업을 `needs_user`로 바꾸며 만든다 — `src/engine/engine.ts`, 처리 `src/core/tasks.ts` `resolveInbox`)

| 종류 | 언제 | 선택지 | 고르면 | 결과가 남는 곳 |
|---|---|---|---|---|
| `config_error` | 단계 실행 중 예외, 기본 로그인 인증 실패 | 다시 시도 · 작업 취소 | 같은 단계로 `queued` / `cancelled` | `tasks` 상태 · 사유, `events` |
| `attempts_exhausted` | 시도 상한 도달(본문에 "시도 N번의 실패 종류별") | 다시 시도 · 취소 | 시도 0으로(종류별 횟수도 0으로), 메모를 지시로 붙여 `work` | `tasks.attempt` · `feedback` · `flags.attempt_kinds` |
| `protected_paths` | 보호 경로를 바꿈 | 변경 승인 · 다시 작업 · 취소 | `verify`(그 커밋을 `flags.protected_ok_sha`로, 물은 파일들의 내용을 `flags.protected_ok`로 — 같은 내용이면 커밋이 바뀌어도 다시 묻지 않음) / 메모를 붙여 `work` | `tasks.flags` |
| `baseline_broken` | 검증이 기준 브랜치에서도 실패 | 무시하고 진행 · 이 작업이 고칠 대상 · 검증만 다시 · 취소 | `verify`(`baseline_override`) / `work`(`baseline_expected`) / 작업자 없이 `verify`(멈춤 감독이 스스로 고를 수 있는 선택지) | `tasks.flags`, `evidence` |
| `verify_timeout` | 시간 초과뿐인 검증 실패가 같은 커밋에서 설정 `verify_timeout_ask_at`번째(기본 2)(커밋 `6e6d1bb`) | 검증만 다시 · 작업자에게 돌려보내기 · 취소 | 작업자 없이 `verify`(횟수 0부터) / 실패 내용을 붙여 `work`, 시도 횟수 하나 오름(종류별로는 검증 실패 — `resolveInbox`에서 올리므로 엔진의 `failAttempt`를 타지 않아 시도 상한은 그 자리에서 다시 보지 않음) | `tasks.flags`(`verify_timeout_count`), `tasks.attempt` |
| `review_unparsable` | 리뷰 판정 JSON을 설정 `review_parse_retries`번 다시 돌려도 못 읽음(기본 1이면 2번째 실패) | 리뷰 다시 · 리뷰 없이 진행 · 취소 | `review` / `merge`(`review_overridden`) | `tasks.flags` |
| `review_limit` | 리뷰 상한에도 막는 결함, 또는 회차와 상관없이 `[정해야 함]` 결함(`flags.review_decision`) | 이대로 반영 · 한 번 더 고치기(`[정해야 함]`이면 메모 필수) · 취소 | `merge`(`review_overridden`) / 리뷰 회차 0으로 `work`(메모는 글쓴이에 따라 사용자 결정 또는 에이전트 의견으로 지시문에) | `tasks.review_round` · `flags` |
| `after_cancelled` | 앞 작업(`--after`)이 취소됨(`engine.ts` `readyToStart`) | 그래도 시작 · 이 작업도 취소 | 취소된 앞 작업을 기다리지 않고 대기열로(`waiveCancelledDeps`) / `cancelled` | `task_deps.waived_at` |
| `brief_missing` | `--brief` 지시서를 기준 브랜치에서 못 읽음 | 다시 읽기 · 작업 취소 | 다시 읽어 시작 / `cancelled` | `tasks` |
| `merge_approval` | 반영 방식 `approval` | 반영 승인 · 다시 작업 · 취소 | `merge`(`flags.merge_approved_sha`=그 커밋) | `tasks.flags`, 반영되면 `merged_sha` · `evidence(merge)` |
| `merge_blocked` | 빨리감기 실패(반영 차례를 기다린 사이 기준이 앞서 간 경우는 묻지 않고 검증으로 되돌림 — 5.1의 7) | 다시 시도 · 취소 | `merge` | `evidence(merge)` |
| `plan_decision` | 예정 작업에 "결정 필요"를 붙임(`task add --planned --needs-decision` · `task edit`, 엔진이 아니라 `addPlanDecision`이 만든다) | 결정 답하기(메모 필수) · 예정 취소 | 작업은 예정에 남고 답이 기록된다 / `cancelled` | `inbox.resolved_note`, 상태 사유 |

`iris task cancel` · `retry`도 대기 중인 요청을 `task_cancelled` · `retry`로 닫는다(`cancelTask` · `retryTask`). 사용자 몫 요청이 걸려 있으면 에이전트 이름표로는 거절된다(yolo로 풀리는 것은 빼고 — 위 "몫"). 실행 중인 작업의 취소는 `--yes`(API `confirm: true`)가 있어야 한다(5.1 "실행 중 취소는 확인을 받는다" — `user_owned` 거절을 먼저 본다).

**작업에 묶이지 않은 요청**

| 종류 | 누가 만드나 | 선택지 | 고르면 | 결과가 남는 곳 |
|---|---|---|---|---|
| `tool_approval` | 에이전트 도구 승인(`src/agent/loop.ts` `requestApproval`, `src/agent/cli-approve.ts` `decideCliTool`) | 허용 · 계속 허용 · 거부 | 기다리던 루프 · 도구 서버가 답을 읽고 이어 간다(효과 함수 없음) | `inbox`, 메시지 · `tool_calls` |
| `user_question` | 에이전트의 질문(`loop.ts` `askUser`) | 에이전트가 준 선택지 + 직접 답하기(메모 필수) | 답이 에이전트에게 간다 | `inbox.resolved_note`, 메시지 |
| `task_proposal` | 에이전트의 작업 제안(`src/agent/harness-ops.ts` `proposeTask`) | 승인 · 거절 | `createTask`(메모는 글쓴이에 따라 "사용자 추가 지시" 또는 에이전트 의견 절로 붙음 — `noteSectionForNewTask`) | `tasks`, 이벤트 `task.proposed_approved` |
| `schedule_proposal` | 예약 실행 제안(`proposeSchedule`) | 승인 · 거절 | `addSchedule`(메모에 cron을 적으면 그것으로) | `schedules` |
| `skill_proposal` | 에이전트의 스킬 저장 제안(`loop.ts`) | 승인 · 거절 | `skills/.pending/<이름>`을 `skills/<이름>`으로 옮김 / 버림 | 스킬 폴더, 이벤트 `skill.saved` |
| `lesson_revert` | 해롭다는 판정이 쌓임(`src/core/learning.ts` `judgeUse`) | 교훈 끄기 · 그대로 둠 | `retired` | `lessons.status`, `lesson_changes` |
| `lesson_guard` | 실린 교훈인데 같은 실패가 되풀이되고 서로 다른 작업 · 대화 수가 `guard_min_tasks` 이상(`learning.ts` `recur`, 5.4) | 가드로 올리기(메모에 검증 명령 필수) · 가드 만들기를 작업으로 올리기 · 그대로 둠 · 교훈 끄기 | 프로젝트 검증 명령에 추가 / 그 실패를 잡는 시험을 만드는 작업을 큐에(`guardTask`) / 끔 | `projects.verify`, `tasks`, 이벤트 `project.guard_added` |
| `flaky_test` | 같은 시험이 7일 안에 3번 넘게 흔들림(`src/core/flaky.ts` `recordFlaky`, 시험마다 한 번) | 고치는 작업 올리기 · 알겠음 | 흔들리는 시험을 고치는 작업을 큐에 / 닫음 | `tasks`, 이벤트 `verify.flaky` |
| `chain_empty` | 나누기가 아닌 지시서 묶음(`--then-briefs`)인데 반영 뒤 맞는 파일이 없음(`src/core/order.ts` `spawnChain`) | 다시 찾기 · 넘어가기 | 기준 브랜치에서 다시 찾아 올림 / 묶음을 끝냄(`resolveChainEmpty`) | `tasks.chain_state` |
| `worker_env_login` | 서버를 켤 때 로그인 점검에서 작업자 환경만 로그인을 막음(`src/engine/logincheck.ts`) | 확인함 | 닫음(계정 상태는 그대로, `iris doctor --live`로 다시 확인) | `inbox` |
| `morning_brief` · `calendar_conflict` | 아침 요약 · 일정 겹침 알림(5.5) | 확인 | 닫음. 일정 겹침은 겹침이 모두 풀리면 저절로 닫힘 | `briefs`, `calendar_conflicts` |
| `calendar_write` | 에이전트의 일정 쓰기 중 승인이 필요한 것(`src/connect/agent-calendar.ts` `calendarWrite`) | 실행 · 거절 | `applyCalendarWriteEffect` → 승인된 쓰기를 비동기로 실행 | `calendar_agent_writes.status` · `result` · `error`, 이벤트 `calendar.agent_write*` |
| `email_send` | 에이전트의 메일 보내기 요청(`src/connect/mail-drafts.ts` `createSendRequest`) | 보내기 · 거절 | `applyMailSendEffect` → 판 · 내용 지문이 같으면 보내기, 다르면 `stale`, 거절이면 초안으로 | `mail_send_requests`, `mail_drafts.status`, 이벤트 `mail.sent` 등 |
| `email_unknown` | 보냈는지 모름(`mail-drafts.ts` `notifyUnknown`) | 확인 | 아무것도 안 함(다시 보내지 않는다) | `mail_drafts.status=unknown` |
| `calendar_login` · `mail_login` | 동기화 로그인 실패, 실패 묶음마다 한 번(`src/connect/calendar.ts` · `mail.ts` `onFailure`) | 확인 | 효과 없음. 다시 성공하면 `recovered`로 저절로 닫힘 | `connections.login_*`, `inbox` |
| `account_auth` | AI 계정 인증 실패(`src/core/routing.ts` `markAuthBlocked`) | 재로그인함 · 나중에 | 계정 막힘 상태를 풀어 기다리던 작업이 이어짐 | `account_states` |
| `mail_letter` | 비서 우편함의 편지(`src/gateway/mailbox.ts`) | 답장(메모 필수) · 보관 · 그대로 | 답장을 보낼 편지로 / 처리됨 표시 | `mail_letters`, `mail_outbox` |
| `mail_send` | 에이전트가 비서에게 쓰는 편지(`mailbox.ts` `requestMail`, 설정 `mailbox_send=ask`) | 보내기 · 보내지 않음 | `mail_outbox.status` approved/rejected | `mail_outbox` |
| `mail_tampered` | 우편함 저장소에서 편지 밖 파일이 바뀜 | 확인했음 · 우편함 끄기 · 멈춘 채로 | 처리 다시 시작 / `mailbox_repo` 끔 | 설정, 이벤트 `mail.trusted` |

주의: `applyInboxEffect`는 종류가 `mail_`로 시작하면 모두 우편함 처리기(`applyMailEffect`)로 보낸다(`src/core/effects.ts`). 그래서 메일 동기화의 `mail_login`도 그쪽으로 간다 — 거기서 아무것도 하지 않고 `false`를 돌려주고 작업에도 묶이지 않아 해는 없지만, 새 종류 이름을 `mail_`로 시작하면 우편함 처리기를 지난다는 점을 기억해야 한다.

웹 확인함(`web/src/pages/Inbox.tsx`)은 선택지를 그대로 단추로 그리고 메모 칸을 둔다. 작업 · 대화 · 메일 화면도 같은 부품(`InboxActions`)으로 그 자리에서 답한다(7절). OS 알림(`src/core/osnotify.ts`)과 Discord는 사본이고, 정본은 확인함이다.

<a id="flow-learning"></a>
### 5.4 학습

교훈(`lessons`)의 범위는 `global | profile | project | project_profile`, 종류는 `rule | fact | pitfall`, 상태는 `active | proposed(승인 대기) | retired(꺼짐)`(`src/core/tasks.ts`). 교훈은 지우지 않고 끈다. 바뀔 때마다 `lesson_changes`에 남는다(`add` · `status` · `edit` · `recur`).

**1. 만들어지는 곳**

| 길 | 함수 | 결과 |
|---|---|---|
| 큐 작업(바깥 CLI 작업자)의 리뷰 막는 결함 | `engine.ts` `stageReview` → `learnFromReview`(`src/core/learning.ts`) | ① 이번 실행에 실렸던 교훈과 비슷하면(겹침 ≥ 0.45) 그 교훈의 되풀이(새로 안 만듦) ② `condenseFinding`으로 경로 · 줄 번호를 걷어 앞 두 문장 · 200자로 줄이고, 남는 낱말이 3개 미만이면 만들지 않음(이벤트 `lesson.skipped`) ③ 비슷한 교훈(≥ 0.7, 꺼진 것 포함)이 있으면 되풀이로 셈(취소로 꺼진 것이면 되살림) ④ 아니면 `project_profile` · `pitfall` · `active`로 새로 만듦. 원문은 근거(작업 · 지적 ID)로만 연결(`lesson_origins`) |
| native 대화 · native 큐 작업의 회고 | `loop.ts` `reflectSession` → `applyReflection` → `learnFromFailure` | 실패 신호(검증 실패 · 리뷰 막힘 · 사용자 교정 · 거부, 도구 오류 4번 이상 — `hasSignal`)가 있을 때만 돈다. 설정 `learning`이 `auto`면 `active`, `propose`면 `proposed`, `off`면 회고 안 함 |
| 에이전트의 `remember` 도구 | `src/agent/harness-ops.ts` `rememberLesson` | `global`은 `proposed`, 그 밖은 프로젝트×프로필(없으면 프로필)에 `active` |
| 사람 | `iris lesson add` · 웹 학습 화면 → `addLesson` | 기본 `global` · `active` |

native 작업자는 리뷰 단계에서 새 교훈을 만들지 않고(`noteRecurrence`만), 작업이 끝난 뒤 회고에서 만든다(`engine.ts` 주석). CLI 대화(claude · codex · agy)는 회고를 돌리지 않는다.

리뷰 막는 결함 가운데 학습으로 보내지 않는 것: `[정해야 함]` 결함(커밋 `3822f56`), 지시서만 쓴 나누기 커밋의 결함(이벤트 `lesson.skipped`, `reason: split_briefs`, 커밋 `12e2470`) — 둘 다 `engine.ts` `stageReview`. `learnFromReview`가 비슷한 교훈을 찾는 범위는 이 작업에 실릴 수 있는 교훈(전역 · 이 프로필 · 이 프로젝트 · 이 프로젝트×프로필)으로 좁혀졌다(커밋 `52de8a0`).

**2. 프롬프트에 실림**

- native 대화 · 작업: `selectLessons`(규칙 → 함정 → 사실, 도움−해로움 큰 순, 6000자 예산)로 골라 시스템 프롬프트 "지침" 절에(`src/agent/system.ts` `buildSystem`). 예산을 넘친 것 중 요청과 관련 있는 것(≥ 0.34)은 턴마다 최대 4개를 요청 글에 붙인다(`turnHints`). 리뷰 세션에는 싣지 않는다.
- CLI 대화: 첫 지시문(`cli-turn.ts` `preamble`)에 `selectLessons`.
- 바깥 CLI 큐 작업자: `lessonsFor`가 켜진 교훈을 범위 순서로 **예산 없이 전부** 가져와 작업 지시문 "지침"에(`engine.ts` `stageWork` → `buildWorkPrompt`). 리뷰 지시문에는 싣지 않는다.

**3. 쓰임 기록** — `lesson_uses`. 대화 · native 작업은 세션마다 한 번(`recordApplied`), 바깥 CLI 작업자는 작업자 실행마다(`recordTaskUses`, 실행이 시작될 때 `runAgent`의 `onStart`). 쓰임마다 `lessons.applied` +1.

**4. 판정** — 쓰임 하나에 한 번(`judgeUse`).
- 회고 모델이 `helped` · `hurt` · `no_effect`(· `confounded`)를 낸다(`reflectPrompt` → `parseReflection`).
- 실렸던 교훈과 같은 실패가 또 나오면 자동으로 `no_effect` + `recurred` +1(`recur`: 대화 · native는 `noteRecurrence`, CLI 작업은 `noteTaskRecurrence`).
- 바깥 CLI 작업이 반영되고 리뷰 1회차에 막는 결함 없이 통과했으면 실렸던 교훈에 `maybe_helped`(약한 신호, `judgeTaskEnd`).

**5. 되돌리기 · 가드 후보**
- `hurt`가 2번 이상이고 `helped`보다 많으면 확인함 `lesson_revert`(끄기 · 그대로). 자동으로 끄지 않는다.
- 실린 채로 같은 실패가 되풀이 수(`RECUR_LIMIT`, 2) 이상 되풀이되고, 그 실패가 나온 서로 다른 작업 · 대화 수(`guardSpread`: 쓰임의 `no_effect` 작업 + `lesson_origins`의 작업 + 작업 없는 대화)가 설정 `guard_min_tasks`(기본 2, 1~100) 이상일 때만 확인함 `lesson_guard`(가드로 올리기 · 가드 만들기를 작업으로 올리기 · 그대로 · 끄기)에 올린다. 못 미치면 확인함에 올리지 않고 이벤트 `lesson.guard_waiting`(`recurred` · `spread` · `need`)만 남긴다(`learning.ts` `recur`, 커밋 `ce1cfc5`, 지시서 `docs/tasks/x22-guard-proposal-noise.md`). "가드로 올리기"는 메모의 명령을 프로젝트 검증 명령(`projects.verify`)에 더해 다음부터 시스템이 직접 돌리게 하고, "가드 만들기를 작업으로 올리기"는 그 실패를 잡는 시험을 만드는 작업을 큐에 올린다(`src/core/effects.ts` `guardTask`, 커밋 `d522fab`).
- 다시 켜기: `iris lesson restore`(또는 웹). 본문을 이전 판으로 되돌리는 함수는 없다 — `lesson_changes`의 before/after와 `lesson_uses.revision`만 남는다.

**6. 취소된 작업의 교훈** — 작업이 `cancelled`가 되면 그 작업에서만 나온 교훈을 끈다(`transition` → `retireCancelledTaskLessons`). 대상: 작업에서 나온 교훈(`origin_task_id` 있음)이고, 나온 작업들(`origin_task_id` + `lesson_origins`)이 모두 취소됐고, 사람이 고치거나 직접 켠 적이 없는 것. 작업을 다시 돌리거나(`retryTask`) 다른 작업에서 같은 지적이 나오면 끄기 직전 상태(`active` 또는 `proposed`)로 되돌린다. 손으로: `iris lesson cleanup [--apply]`.

`src/skills/guard.ts`는 이름만 비슷하고 학습과 무관하다(스킬 설치 전 정규식 검사).

<a id="flow-connect"></a>
### 5.5 연결 계정 · 캘린더 · 메일

**1. 연결 계정**(`src/connect/accounts.ts`, 표 `connections`) — 저장만 하고 접속하지 않는다.
- 미리 설정(`PRESETS`): `naver`(imap.naver.com:993 · smtp.naver.com:465 · caldav.calendar.naver.com:443, 코드 주석상 "미확인"), `gmail`(imap.gmail.com:993 · smtp.gmail.com:465 · CalDAV apidata.googleusercontent.com, CalDAV 경로는 "미확인", 캘린더는 OAuth만, 기본 로그인 방식 OAuth), `custom`(직접 입력), `fake`(가짜 서버, 기본 캘린더만).
- 로그인 방식: `app_password` | `oauth`. 방식을 바꾸면 보관소 값을 지우고 `login_required`로.
- 상태: `ok` | `login_required` | `disabled`. 보안 `none`은 루프백 주소에만.
- 에이전트 쓰기 권한(`permissions` JSON, `DEFAULT_PERMISSIONS`): `event_create` · `event_update` = auto, `event_invite` · `event_delete` · `mail_send` · `mail_delete` = approve(이 넷은 auto로 둘 수 없음 — `NO_AUTO`), `mail_draft` = auto(auto 또는 deny만).
- 비밀값 필드를 같이 보내면 거절한다(`noSecretFields`). 바깥에는 `has_secret`만 보인다.

**2. 비밀값 보관소**(`src/connect/secrets.ts`)
- 운영: macOS 키체인 일반 암호 항목. 서비스 이름 `iris.connect`, 계정 이름 = 항목 이름. 값은 `security -i`의 표준 입력으로 넣어 명령줄 인자에 나오지 않게 한다(`KeychainSecretStore`).
- 항목 이름: `<연결 ID>`(앱 비밀번호, OAuth 계정이면 갱신 토큰), `oauth_client_google`(OAuth client secret). 이메일 주소를 이름에 넣지 않는다(`^[a-z0-9_]{1,64}$`만).
- 시험: `IRIS_TEST=1`이면 메모리 보관소, `IRIS_SECRETS_FILE`도 있으면 평문 파일 보관소(`defaultSecretStore`).
- OAuth: 접근 토큰은 프로세스 메모리에만(DB · 보관소 · 파일에 쓰지 않는다. 갱신 자리를 쥔 프로세스가 갱신하는 동안만 로컬 유닉스 소켓을 열어, 같은 갱신을 기다리는 다른 Iris 프로세스에 결과를 건넨다 — 세대가 바뀌었으면 받은 토큰을 버린다), client ID와 갱신 세대 · 자리는 DB `meta`(`oauth_clients`, `oauth_gen:*`, `oauth_refresh:*`)(`src/connect/oauth.ts`).
- 비밀값 넣기: CLI `iris connect secret <이름>`(화면에 보이지 않게 입력, 인자로 받지 않음 — `src/cli/connect.ts`), 웹 `PUT /api/connections/:id/secret`(읽는 API는 없다).

**3. OAuth 로그인**(5b단계, Google만 — `src/connect/oauth.ts`)
1. `startLogin`: OAuth 계정 · client ID/secret 확인 → state · PKCE(S256) → `127.0.0.1` 빈 포트에 루프백 수신기 → 범위 `openid email` + (캘린더) `…/auth/calendar` + (메일) `https://mail.google.com/` → 기본 10분 제한.
2. 돌아옴: 같은 컴퓨터 브라우저면 루프백 수신기가, 다른 컴퓨터면 주소창 주소를 붙여 넣는다(`pasteLogin`).
3. `receive`: 코드를 토큰으로, 갱신 토큰이 없으면 실패, 로그인한 주소가 아이디와 다르면 확인(`confirmLogin`).
4. `save`: 갱신 토큰을 보관소에, 접근 토큰을 메모리에, 상태 `ok`.
5. 갱신: 만료 60초 전 · 401 때 한 번, 프로세스 사이에는 DB 자리로 합친다. 로그아웃(`logoutConnection`)은 보관소를 지우고 공급자에 폐기 요청.
- 부르는 곳: `iris connect oauth-client google` · `login` · `logout`, API `/api/oauth-clients`, `/api/connections/:id/oauth/login|logout`, `/api/oauth-logins/:id[/paste|/confirm]`.
- 코드 주석상 미확인: 범위 값 · `access_type`/`prompt` 관행 · Gmail CalDAV 경로. **실제 Google 계정으로 확인한 기록 없음.** 로그인으로 계정 추가는 아래 "로그인으로 계정 추가".

**로그인으로 계정 추가**(지시서 `docs/tasks/login-01-signin-core.md` ~ `login-03-web-add.md`, 커밋 `b53abc0` · `d639dd8` · `811571a`)
- Google: 계정 없이 로그인을 시작해(`src/connect/oauth.ts` `startSignin`, 고른 기능의 범위만, 기본 10분) 확인된 주소로 맞춘다(`saveSignin`) — 같은 주소의 OAuth 계정이 있으면 그것을 갱신, 없으면 `gmail` 미리 설정으로 새로 만들고(`prepareSigninConnection`), 같은 주소의 앱 비밀번호 계정이 있으면 409. 로그인 직후 첫 동기화를 그 프로세스에서 돌린다(`src/connect/signin-sync.ts`). API `POST /api/oauth-signins`, 이어서 `/api/oauth-logins/:id[/paste|/confirm]`.
- 네이버 한 번에 추가: 아이디 · 앱 비밀번호를 받아 DB · 보관소에 쓰기 전에 켠 기능마다 접속 시험을 하고, 모두 통과해야 계정을 만든다(`src/connect/quick-add.ts` `addAccountWithSecret`, `QUICK_PRESETS` = `naver` · `custom`, 같은 미리 설정 · 같은 아이디면 409). API `POST /api/connections/quick`.
- 서비스 목록: `GET /api/connection-services`(`src/connect/services.ts` — `google`(client ID · secret이 있어야 준비됨), `naver`, `microsoft`(준비 안 됨), `custom`).
- CLI: `iris connect new google [--calendar on|off] [--mail on|off]`, `iris connect new naver --user <아이디>`(앱 비밀번호는 화면에 보이지 않게 입력, 인자로 받지 않음)(`src/cli/connect.ts` `newCmd`). 웹: 연결 계정 화면의 계정 추가 대화상자 — 서비스 고르기 → Google 로그인 또는 네이버 단계 안내 → 결과(`web/src/pages/AddAccount.tsx`, `web/src/addAccount.ts`).

**활용: 아침 요약 · 일정 겹침 알림 · 메일에서 할 일 제안**(지시서 `docs/tasks/11-uses.md`, 커밋 `8bf2460` · `5d27edf`) — `iris serve`가 `startPlanner`(`src/connect/planner.ts`, 30초마다)를 건다. 설정 화면은 `web/src/pages/Others.tsx`의 "오늘 요약 · 일정 겹침 · 메일에서 할 일".
- 아침 요약(`src/connect/brief.ts`): 설정 `morning_brief`(기본 꺼짐) · `morning_brief_time`(08:00) · `morning_brief_until`(12:00). 오늘 일정 · 오늘과 지난 기한의 할 일 · 지난 요약 뒤 안 읽은 메일(보낸이 · 제목만)을 하루 한 번 확인함 `morning_brief`로(표 `briefs`, 이벤트 `brief.sent`, `until`이 지나면 그날은 건너뜀 `brief.skipped`). `morning_brief_agent`를 켜면 `assistant_profile`(native 프로필)이 도구 없이 글을 다듬는다. 보내지 않고 보기: `iris today`, `GET /api/today`.
- 일정 겹침(`src/connect/conflicts.ts`): 설정 `calendar_conflicts`(기본 켬). 캘린더 동기화마다 앞으로 7일의 겹치는 쌍을 찾아(종일 · 취소 · 거절한 일정 제외) 새 쌍을 확인함 `calendar_conflict` 하나로 묶어 알린다(표 `calendar_conflicts`, 이벤트 `calendar.conflict`). 열린 쌍은 다시 알리지 않고, 풀리면 `resolved_at`을 적으며 요청의 쌍이 모두 풀리면 요청을 저절로 닫는다(`calendar.conflict_resolved`). 풀렸던 쌍이 다시 겹치면 새로 알린다.
- 메일에서 할 일 제안(`src/connect/todo-suggest.ts`): 설정 `mail_todo_suggest`(기본 켬, 규칙으로), `mail_todo_agent`(기본 꺼짐, 비서 프로필이 20통씩 판단, 안 되면 규칙). 메일 동기화마다 새로 온 메일(내가 보낸 것 제외)을 본다. 확인함에 올리지 않고 표 `mail_todo_suggestions`에 두어 메일 화면 · `iris mail list`에 보인다. 받기 `iris mail accept <메일ID>` · 버리기 `iris mail dismiss <메일ID>`(API `POST /api/mail/:id/suggestion/accept|dismiss`), 버린 제안은 다시 오지 않는다.

**4. 어댑터**

| 쪽 | 파일 | 라이브러리 | 인증 | 언제 쓰나 |
|---|---|---|---|---|
| 캘린더 | `caldav.ts`(규격 `adapter.ts`) | tsdav | Basic(앱 비밀번호) 또는 Bearer(OAuth) | `isCalDavConnection`: fake가 아니고 캘린더 켬 · CalDAV 주소 있음 |
| 메일 읽기 | `imap.ts`(규격 `mail-adapter.ts`) | imapflow | 비밀번호 또는 XOAUTH2. 늘 읽기 전용(EXAMINE · BODY.PEEK) | `isImapConnection` |
| 메일 보내기 | `smtp.ts` | nodemailer | 비밀번호 또는 OAuth2 | `smtpSender` |
| 가짜 | `fake.ts` · `fake-imap.ts` | 없음 | — | 미리 설정 `fake`(환경 변수가 아니라 미리 설정으로 고른다). 상태 파일 `<데이터 홈>/fake-calendar/`, `fake-mail/`. 예시 채우기: 숨은 명령 `iris calendar fake-seed` · `iris mail fake-seed` |

**5. 동기화**
- `iris serve`가 거는 주기 루프(`src/cli/main.ts` `serveCmd`): 캘린더 `startCalendarSync`(`calendar.ts`, 30초마다 깨어 설정 `calendar_sync_min`(기본 10분)이 지난 계정만 `syncDue`), 메일 `startMailSync`(`mail.ts`, 같은 방식, `mail_sync_min` 기본 10분, 처음에는 `mail_recent_days` 30일 · `mail_recent_count` 500통), 승인된 일정 쓰기 실행 `startCalendarWrites`(15초), 승인된 메일 보내기 `startMailSends`(15초).
- 손으로: `iris calendar sync` · `iris mail sync` · `iris mail older`, API `POST /api/calendars/sync` · `/api/mail/sync` · `/api/mail/older`.
- 실패: 인증 실패면 `login_required` + 확인함 `calendar_login`/`mail_login`(실패 묶음마다 한 번), 일시 오류면 간격을 두 배씩(상한 4시간 또는 간격), 그 밖은 기록만. 비밀값을 새로 넣거나 다시 로그인하면 곧 다시 시도.
- 이벤트: `calendar.synced` · `calendar.sync_failed` · `calendar.login_required` · `calendar.login_ok`, `mail.synced` · `mail.sync_failed` · `mail.login_required` · `mail.login_ok`.
- 메일 사본의 읽음 · 별표는 서버 표시를 옮겨 적은 것이고 Iris는 서버에 쓰지 않는다(마이그레이션 16 주석).

**6. 에이전트 도구와 승인 규칙**
- 도구(`src/agent/harness-tools.ts`): `calendar`(읽기), `calendar_write`, `email`(찾기 · 읽기 · 대화 묶음), `email_draft`, `email_send`, `user_todo`. native 루프와 CLI 도구 서버(`src/agent/cli-approve.ts` `IRIS_CLI_TOOLS`, 이름 `mcp__iris__<도구>`)가 같은 함수를 쓴다.
- **내 일정만 자동**: `calendarWriteRule`(`src/connect/agent-calendar.ts`) — 꺼진 계정 · 로그인 필요 · 읽기 전용 캘린더 · 주최자가 내가 아닌 일정은 거부, 참석자 없는 내 일정의 만들기 · 고치기는 자동, 참석자가 있으면(초대) 승인, 지우기는 승인. 실행 직전에 규칙과 판 표식(etag)을 다시 본다(서버가 412면 "그 사이 바뀜", 덮어쓰지 않음). 참석자 넣기는 에이전트 길에서만 열려 있고 화면 · API에서는 막힌다(`calendar-write.ts`).
- **메일 보내기는 승인**: `agentMailLevel`(`src/connect/mail-drafts.ts`) — `mail_send`는 deny가 아니면 늘 approve. 초안 쓰기는 승인 없이(설정이 deny면 금지). 에이전트는 자기가 쓴 초안만 고치고 버린다.
- **메일을 읽은 실행은 초안까지만**: 메일 본문을 읽으면 세션 상태에 표시(`markMailRead`, `src/connect/agent-mail.ts`). 그 뒤로 `email_send`(와 아직 없는 `email_delete`)는 네 곳에서 막힌다 — native 도구 목록에서 뺌(`loop.ts`), 같은 요청 도중 읽었으면 호출 거절(`loop.ts`), CLI 도구 서버의 목록에서 뺌(`cli-approve.ts`), `emailSend` 자신이 `mail_read` 오류(403).
- 메일 · 일정 내용은 자료로 감싼다: `<untrusted_mail_data …>`(`wrapMailData`, 16,000자 상한을 봉투 안에서 지킴, 지시 무시 문구 `MAIL_DATA_NOTE`), `<untrusted_calendar_data>`(`wrapCalendarData`).
- 지켜보지 않는 실행은 승인을 기다리지 않고 "승인 대기로 남김"을 돌려준다. 대화를 멈추면 대기 요청을 취소한다.
- 할 일 등록 · 고치기는 자동(`user_todo` → `src/core/todos.ts`). 메일에서 할 일 만들기(`todoFromMail`)는 사람용(CLI · API)이고 에이전트 도구가 아니다.

---

<a id="safety"></a>
## 6. 안전 장치

> 코드 주석 그대로: "앱 수준 경계다: 실수를 막는 장치이지, 악의적 우회를 막는 OS 격리가 아니다."(`src/engine/guard.ts` 머리) · "이것은 앱 수준 경계일 뿐 보안 격리는 아니다."(`src/core/util.ts` `resolveHome`)

### 작업자 실행 환경 (`src/engine/guard.ts`)

큐 작업의 작업자 · 리뷰어 실행과 검증 명령(기준 브랜치 검증 포함)은 `workerEnv()`가 만든 환경으로 돈다(`engine.ts` `runAgent` · `stageVerify` · `baseline`). 엔진이 시작될 때 `ensureShims()`가 `<데이터 홈>/shims/`에 대리 스크립트 셋을 쓴다.

| 대리 스크립트 | 막는 것 | 지나가게 하는 것 | 이유 |
|---|---|---|---|
| `gh` | `pr create/merge/close/reopen/review/comment`, `repo create/delete/fork/edit`, `release create/delete/upload`, `issue create/close/comment`, `gist create`, `workflow run`, `api …` (종료 코드 97) | 그 밖의 하위 명령은 진짜 `gh`로 | 외부에 글을 쓰는 공개 동작은 사용자가 직접 한다 |
| `git` | 전역 옵션(`-C` · `-c` 등)을 건너뛴 첫 하위 명령이 `push` · `send-pack`이면 막음 | 나머지 전부 | 반영은 시스템이 검증 뒤에 하고 원격 공개는 사용자가 한다 |
| `security` | `find-internet-password`, `dump-keychain`, 대화형(`-i` · `-p`가 든 옵션), 서비스 이름(`-s`)이 없거나 하나라도 "Claude Code"로 시작하지 않는 `find-generic-password` | 서비스 이름이 모두 "Claude Code…"인 `find-generic-password`, 그 밖의 하위 명령 | 연결 계정의 비밀값이 키체인(`iris.connect`)에 있다. Claude Code CLI는 자기 로그인을 `security find-generic-password … -s "Claude Code-…"`로 읽으므로 그것만 연다(2026-12-03 실측 — 주석, `docs/planner-review.md` 드러난 문제 11) |

`workerEnv()`가 하는 일:
- `IRIS_`로 시작하는 환경 변수와 `GIT_CONFIG_`로 시작하는 것을 **넘기지 않는다**(운영 홈 경로 · 토큰이 작업자에게 가지 않게).
- `PATH` 맨 앞에 `<데이터 홈>/shims`.
- `GIT_TERMINAL_PROMPT=0`.
- **push 주소 덮기**: 저장소의 모든 원격(없으면 `origin`)에 대해 `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_i=remote.<이름>.pushurl`/`GIT_CONFIG_VALUE_i=disabled://iris-blocks-push`를 넣는다. 저장소 설정 파일은 건드리지 않는다. 대리 스크립트를 피해 진짜 git을 경로로 불러도 push 주소가 막혀 있다(`test/core.test.ts`).

겹쳐 둔 장치: Claude Code 작업자에게는 `--disallowedTools 'Bash(git push:*)' 'Bash(gh pr create:*)' …`도 준다(`src/engine/runners/claude.ts`). 작업자 기본 도구는 `--permission-mode acceptEdits` + `--allowedTools Bash Read Edit Write Glob Grep`(프로필 `runner_args`로 바꿀 수 있다).

숨길 경로(`projects.hide_paths`)가 있으면 CLI 작업자 · 리뷰어를 macOS `sandbox-exec` 안에서 돌린다 — 숨긴 경로 · 데이터 홈 · 지난 대화 기록의 읽기 · 목록 · 쓰기를 막고 네트워크는 막지 않는다. native 실행기는 넣을 수 없어 실패로 끝낸다(`src/engine/sandbox.ts`, `engine.ts` `runAgent`).

### 에이전트 도구 쪽 판정

`decide()`(`src/agent/permissions.ts`)가 native 루프와 CLI 도구 서버 양쪽의 판정을 한다. 승인 방식과 상관없이:
- 하네스 데이터 홈을 건드리면 거부. **개발 중 예외**: 대화의 yolo가 실제로 적용될 때(아래)는 막지 않는다 — `YOLO_ALLOWS_DATA_HOME = true`. 사용자 결정으로 개발 중에만 푼 것이고, 되돌리는 법은 11절 "정식 버전 전에 되돌릴 것"에 있다(커밋 `913153e`).
- 키체인을 읽는 셸 명령(`security find-generic-password` 등, `/usr/bin/security`를 경로로 부르는 모양까지)은 거부 — `keychainRead`(`src/agent/tools.ts`). 대리 스크립트를 피해 가는 모양을 여기서 막는다(`guard.ts` 주석).
- 작업 폴더 밖 읽기는 묻기, plan이 아닌 방식에서 작업 폴더 밖 쓰기는 묻기, 보호 경로(git 내부 · 셸/도구 설정 · 자격 파일)는 묻기.
- 지켜보지 않는 실행에서는 묻기 → 거부. 한 요청에서 연속 3번 또는 합계 20번 거부되면 더 묻지 않고 막는다(`noteDecision`).
- 다른 에이전트 · 우편함에서 온 턴은 `auto`를 `edit`으로 낮춘다(`effectiveMode`).
- 셸 명령의 동작 종류는 정규식 분류(`classifyCommand`)라 교묘한 명령은 "일반 실행"으로 분류될 수 있다(`README.md` "알려진 한계"). 사용자가 붙인 MCP 서버 도구의 종류는 서버가 스스로 적은 표시(`destructiveHint` · `readOnlyHint`)로 정한다(`src/agent/mcp.ts` `mcpKind`).
- 메일을 읽은 실행의 보내기 금지와 일정 쓰기 규칙은 5.5절.

**대화의 yolo가 건너뛰는 범위**(`decide()`의 yolo 갈래, 켜는 법 · 실행기별 차이는 5.2 "대화의 yolo"): 켜져 있고 · 지켜보는 사용자가 있고 · 사용자가 넣은 요청일 때만(`src/core/handoff.ts` `effectiveYolo`) 적용된다. 판정 차례는 데이터 홈(위 예외) → 키체인 읽기 · `iris connect` 추가 · 로그인 · 로그아웃 거부(yolo여도 그대로) → yolo 갈래:
- 묻지 않고 허용: 읽기(작업 폴더 밖 포함) · 쓰기 · 실행 · 네트워크 · 되돌리기 어려운 동작 · 작업 폴더 밖 쓰기. 계획 방식이어도 그렇다.
- 그대로 묻기: 외부 동작(push · PR · 배포 · 메일 보내기 · 일정 넣기 — 그 똑같은 호출을 "계속 허용"으로 기억한 것은 통과), 보호 경로(git 내부 · 셸/도구 설정 · 자격 파일 — 똑같은 호출을 기억한 것만 통과).
- 판정 차례는 읽기(허용) → **외부 동작** → 보호 경로 → 나머지 허용이다(`decide()` 72 ~ 75행). 그래서 외부 동작이면서 보호 경로를 건드리는 호출은 외부 동작으로만 묻고(묻는 글에 보호 경로가 나오지 않는다), 그 호출을 "계속 허용"으로 기억해 두었으면 보호 경로를 다시 묻지 않고 통과한다. 두 기억 열쇠가 모두 똑같은 호출(`exact:<호출>`, `allowKey`)이라 다른 호출로 넓어지지는 않는다. 코드 주석(70행)은 "보호 경로를 먼저 본다"고 적었으나 실제 차례와 다르다. 외부 동작이 아닌 되돌리기 어려운 명령 · 작업 폴더 밖 쓰기가 보호 경로를 건드리면 보호 경로로 묻는다.
- 적용되지 않는 곳: 지켜보지 않는 실행(`unattended`), 다른 대화 · 우편함에서 온 턴, 큐 작업의 작업자 실행 환경(위 대리 스크립트 · push 주소 덮기는 대화 yolo와 상관없다).
- Codex 대화는 승인을 Iris에 물어 오지 않으므로 이 판정이 걸리지 않고 승인 방식대로의 샌드박스만 남는다 — 데이터 홈 읽기 · 키체인 접근에도 Iris의 거부가 걸리지 않는다(yolo와 상관없이, `src/agent/cli-turn.ts` `yoloRunnerNote`). [에이전트] 이것은 yolo가 만든 틈이 아니라 Codex 실행기의 원래 한계다.

### 비밀값이 가지 않는 곳

- DB에 비밀값 열이 없다: `connections`(마이그레이션 11 주석: "열도 없다"), `accounts`는 키가 든 **환경 변수 이름**(`key_env`)만, `mcp_servers`는 넘길 환경 변수 **이름**만(`src/core/db.ts`).
- AI 계정(Claude Code · Codex · agy)의 로그인 토큰은 각 CLI가 관리하고 Iris는 읽지도 저장하지도 않는다(`src/engine/runners/claude.ts` · `src/agent/cli-turn.ts` 머리 주석).
- 연결 계정 비밀값은 보관소에만(5.5). 웹은 비밀값을 가려진 칸으로 받아 넣기 API로만 보내고 다시 보여 주지 않는다(`web/src/pages/Connections.tsx` 머리 주석).
- launchd 설정 파일에 토큰을 적지 않는다(`src/cli/more.ts` `servicePlist`).
- 프로젝트 웹훅 주소는 목록에서 가려 보인다(`src/core/config.ts` `inflateProject` mask).

### 서버 접근

- 기본 주소는 `127.0.0.1`(루프백), 포트 4747(`serveCmd`, `createApp`). 루프백 = `127.0.0.1` · `localhost` · `::1`(`isLoopback`).
- 토큰 = `--token` → `IRIS_TOKEN` → (루프백이 아닐 때만) `<데이터 홈>/access-token` 파일 첫 줄(`fileToken`). **루프백이 아닌 주소인데 토큰이 없으면 서버가 뜨지 않는다**(`token_required`).
- 토큰을 받는 법: `Authorization: Bearer <토큰>` 헤더 또는 `iris_token` 쿠키(`POST /api/login`이 구워 줌, HttpOnly · SameSite=Strict · 30일). 주소의 쿼리로는 받지 않는다. 비교는 `timingSafeEqual`(`authorized`).
- 인증 없이 열리는 것: `POST /api/login`과 `/api/` 밖의 정적 파일. 그 밖의 `/api/*`(SSE 포함)는 모두 인증.
- DNS 리바인딩 막기: 루프백으로 열었으면 `Host` 머리도 루프백이어야 한다(`hostAllowed`, 403 `bad_host`). 다른 사이트 막기: `Origin`이 있으면 `Host`와 같아야 한다(403 `cross_site`), GET · DELETE가 아닌 요청은 `application/json`이어야 한다(415). CORS 머리는 보내지 않는다.
- 본문 상한 2MB(메시지 보내기만 30MB). 사용자 파일은 CSP `sandbox allow-scripts`를 붙여 보내고 모르는 확장자는 404(`sendFile`).
- 운영 서버가 모든 주소에서 받는다는 것은 에이전트가 알려 준 사실이다 — 그렇다면 위 규칙상 토큰(파일)이 반드시 있어야 뜬다.

---

<a id="server-api-web"></a>
## 7. 서버 · API · 화면

**API 명세**: 경로마다 요청 · 응답 필드 · 오류 · 보기는 `docs/spec/openapi.json`(OpenAPI 3.1)에 있다. 인수인계 페이지(`docs/handoff/index.html`)의 "명세" 탭에서 묶음별로 펴 볼 수 있다. 명세를 고치면 `npm run spec:page`로 탭을 다시 만든다. 아래 표는 요약이다.

### `iris serve`가 띄우는 것 (`src/cli/main.ts` `serveCmd`)

| 것 | 함수 | 간격 · 비고 |
|---|---|---|
| PATH 맨 앞에 지금 node의 폴더 | `serveCmd` 첫 줄 | 검증 명령의 `npm` · `node`가 서버와 같은 node를 쓰게 |
| HTTP 서버(JSON API · SSE · `web/dist` 정적 파일) | `createApp`(`src/server/server.ts`), `app.listen()` | 4747 |
| 엔진(큐 작업 + 대화 턴 + 예약 실행) | `new Engine(db).start()` | 1초 틱. `--no-engine`이면 끔. 틱마다 감독 · 오래 선 결정에 이어 큐 yolo의 시간 다 됨을 보고 yolo 사건(켜짐 · 꺼짐 · 시간 다 됨)을 프로젝트 웹훅으로 알린다(`src/engine/engine.ts` `yoloTick`, 위치는 DB `meta.yolo_webhook_cursor`). OS 알림 · Discord는 각자 같은 사건을 따라간다 |
| Discord | `createDiscordBridge` | 설정이 있을 때만 |
| OS 알림 | `startOsNotifier` | 1.5초, 설정 `os_notify` |
| 비서 우편함 | `startMailbox` | 1분 |
| 캘린더 · 메일 동기화 | `startCalendarSync` · `startMailSync` | 30초마다 깨어 설정 간격(기본 10분) |
| 승인된 일정 쓰기 · 메일 보내기 실행 | `startCalendarWrites` · `startMailSends` | 15초 |
| 종료 | SIGINT · SIGTERM → 루프 정지 → Discord → 엔진 → MCP → 서버 → DB 닫고 `exit(0)` | |

### API (`src/server/server.ts` `createApp`의 `route(…)` 표)

| 묶음 | 경로 | 하는 일 | 처리 함수 |
|---|---|---|---|
| 인증 · 상태 | `POST /api/login` | 토큰 확인 → 쿠키 | `createApp` 안(라우트 표 밖) |
| | `GET /api/state` | 버전 · 홈 · 엔진 · 설정 · 요약(확인함 수는 사용자 몫 `inbox_pending`, 따로 `inbox_agent` · `inbox_notice`) · 마지막 이벤트 · 인증 여부 · 큐 yolo 상태(`yolo`, 꺼질 시각이 지났으면 꺼짐) | `appVersion` · `engineStatus` · `getSettings` · `summary` · `yoloState` |
| | `PATCH /api/settings` | 설정 바꾸기(`inbox_owner` 등 사용자만 바꾸는 설정은 처리자를 본다). `96974a1` 뒤 `repo_parallel`(0 ~ 20) · `verify_retry_max`(0 ~ 5) · `review_parse_retries`(0 ~ 5) · `verify_timeout_ask_at`(1 ~ 10) — 범위 밖이면 `bad_value`. `queue_pause`는 여기로 바꾸지 못한다(`bad_value`, 아래 큐 멈춤 경로로) | `updateSettings` |
| 큐 멈춤 | `GET /api/queue`, `POST /api/queue/pause {reason?}`, `POST /api/queue/resume` | 멈춤 상태(`paused` · `since` · `actor` · `actor_label` · `reason` · `running`) / 멈춤 / 재개. 처리자는 웹의 사용자(`user:web`). `/api/state`에도 `queue`가 실린다(커밋 `36e4246`) | `src/core/queue-pause.ts` `queueState` · `pauseQueue` · `resumeQueue` |
| 큐 yolo | `GET /api/yolo`, `POST /api/yolo {on, min}` | 상태와 켤 때 보일 풀리는 것 · 그대로인 것 · 감독이 처리하지 못하는 프로젝트 / 켜기(`min`분 또는 끌 때까지) · 끄기. 처리자는 웹의 사용자 | `src/core/yolo.ts` `yoloState` · `setYolo` · `yoloUnlockedKinds`, `supervise.ts` `yoloSupervisorGaps`, `inbox-owner.ts` `YOLO_EXEMPT_GROUPS` |
| 막는 규칙 | `GET /api/deny`, `POST /api/deny/rules {pattern}`, `DELETE /api/deny/rules/:n`, `POST /api/deny/sites {site}`, `DELETE /api/deny/sites/:n`, `POST /api/deny/private {block}` | 명령 규칙 · 차단 사이트(번호 · 값) · 사설망 막기(`block_private`) · 규칙이 닿지 않는 실행기(`gaps` · `gap_text`) / 더하기 · 빼기 · 바꾸기. 바꾼 뒤 전체를 돌려준다. 처리자는 웹의 사용자. `PATCH /api/settings`로는 `deny_commands` · `deny_sites`를 바꾸지 못한다(400). `PATCH /api/settings`의 `url_allow_private`는 Origin 없는 요청이면 403 `origin_required`(웹 화면에서만) | `src/core/deny-rules.ts` `addDenyRule` · `removeDenyRule` · `addDenySite` · `removeDenySite` · `denyGapRunners`, `settings.ts` `updateSettings`(`url_allow_private`) |
| 실시간(SSE) | `GET /api/stream` | `events`를 0.7초마다 읽어 흘림(`Last-Event-ID` · `?after=`), 실행 진행 `run.progress` | `stream` |
| | `GET /api/sessions/:id/stream` | 대화 하나의 실시간 조각 | `sessionStream` |
| | `GET /api/board/stream?ids=` | 여러 대화를 한 연결로 | `boardStream` |
| | `GET /api/events` | 이벤트 목록 | `listEvents` |
| AI 계정 | `GET/POST /api/accounts`, `PATCH/DELETE /api/accounts/:id`, `POST /api/accounts/:id/clear`, `GET /api/accounts/usage`, `GET /api/accounts/run-usage?since=` | 목록 · 추가 · 고치기 · 삭제 · 막힘 풀기 · 사용량(CLI 관측 한도 `cli_limits` 포함) · 계정별 작업 실행 사용량(기본 5시간) | `config.ts` `listAccounts` 등, `usage.ts` `accountUsage` · `runUsageByAccount` |
| | `POST /api/accounts/:id/refresh-limits` | agy 계정의 한도를 실행 없이 지금 읽음(`agy -p "/usage"`, 모델 호출 없음). 결과는 200 본문의 `status`(`ok` · `cooldown` · `error`)로 가른다. 60초 쿨다운: 성공한 관측은 DB(`account_cli_limits`)의 agy 계정 전체 가장 새 관측으로 판정해 CLI와 서버 사이에도 걸린다. 실패한 조회는 DB에 남지 않아 그 실패를 겪은 프로세스 안에서만 쿨다운이 걸린다(실패 시각은 프로세스 메모리 `lastFailureAt`) — 서버에서 실패한 뒤 CLI로 다시 부르면 쿨다운 없이 다시 조회한다. agy가 아닌 계정은 400 `unsupported_runner` | `src/engine/runners/agy.ts` `refreshAgyLimits` |
| 모델 목록 | `GET /api/models?runner=&account=&refresh=1` | 실행기 · 계정별 쓸 수 있는 모델 묶음(공급자 · CLI가 내준 것, 없으면 코드의 기본 목록 + 이미 쓴 모델, `live` · `reason` · `cached`). 목록은 1시간 캐시(`MODEL_CACHE_MS`), `refresh=1`이면 새로 읽음. 고르기를 돕기만 하고 목록에 없는 이름도 저장된다. 웹의 공용 모델 선택 창(프로필 · 대화 설정 줄 · 확인함)이 부른다. [에이전트] 기준 커밋 `913153e` 뒤에 반영된 것(작업 t_mcqvm0te · t_354gphdh)이나 지금 라우트 표에 있어 적는다 | `src/core/models.ts` `listModelGroups`, `web/src/modelPicker.ts` `modelsPath`, `web/src/components/ModelPicker.tsx` |
| 프로필 · 프로젝트 | `GET/POST /api/profiles`, `PATCH/DELETE /api/profiles/:id`, 같은 모양의 `/api/projects` | 구성. 프로젝트에 `96974a1` 뒤 `max_steps`(0 ~ 5000) · `parallel`(0 ~ 20) | `config.ts` |
| 작업 | `GET/POST /api/tasks`, `GET /api/tasks/:id`, `POST /api/tasks/:id/cancel` · `retry` · `comments`, `GET /api/tasks/:id/diff` | 큐 작업(`POST /api/tasks`의 `planned`로 예정 작업도 만든다). `96974a1` 뒤: `POST /api/tasks`의 `touches`(글 또는 목록, `null`이면 "없음"으로 지정), 목록 줄마다 `blocker`, 상세에 `blocker` · `times` · 실행 기록의 `profile_name`, `cancel`은 실행 중인 작업이면 본문 `confirm: true`가 없을 때 409 `needs_confirm` | `tasks.ts` `listTasks` · `createTask` · `taskDetail` · `cancelTask` · `retryTask` · `addComment`, `blockers.ts` `withBlockers` · `rootBlocker` · `taskTimeline`, `git.ts` |
| | `PATCH /api/tasks/:id {title, note, needs_decision, touches}`, `POST /api/tasks/:id/ready`, `POST /api/tasks/:id/done {note}` | 예정 작업 고치기(답을 기다리는 결정이 없을 때만 새 물음. `touches`만 주면 끝나지 않은 작업 무엇이든 — `null` · `none`이면 지움) / 지시서(본문 또는 `brief`)를 붙여 대기열로 / 엔진 밖에서 끝낸 일로 완료(결정 대기면 거절) | `tasks.ts` `editPlannedTask` · `readyTask` · `finishPlannedTask` |
| | `POST /api/tasks/:id/after {after}` | 아직 시작하지 않은 작업의 앞 작업 바꾸기 · 지우기 | `order.ts` `setTaskAfter` |
| | `GET /api/runs/:id/log`(`?raw`), `GET /api/evidence/:id/output` | 실행 로그 · 증거 출력 | `readableLog` |
| 확인함 | `GET /api/inbox`(`?status=` · `?yolo=1`), `POST /api/inbox/:id/resolve`(`choice` · `note` · `profile` · `model`, 또는 `as_advised`), `POST /api/inbox/:id/dismiss` | 목록(항목마다 몫 · 처리자 · yolo 표시, `yolo=1`이면 yolo로 처리된 것만) · 답 · 감독 의견대로 · "방금 처리한 것"에서 치우기. 웹의 처리자는 사용자(`user:web`) | `listInbox` · `resolveInbox` · `dismissInbox`, `supervise.ts` `resolveAsAdvised` |
| 학습 | `GET/POST /api/lessons`, `GET/PATCH/DELETE /api/lessons/:id` | 교훈 · 이력 · 상태/본문 | `tasks.ts`, `learning.ts` `lessonHistory` |
| 예약 실행 · 기록 | `GET/POST /api/schedules`, `PATCH/DELETE /api/schedules/:id`, `GET /api/journal`, `GET /api/usage` | | `schedules.ts`, `usage.ts` `usageReport` |
| 할 일 | `GET/POST /api/todos`, `GET/PATCH /api/todos/:id`, `POST /api/todos/:id/status` | | `todos.ts` |
| 대화 | `GET/POST /api/sessions`, `GET/PATCH/DELETE /api/sessions/:id`, `POST /api/sessions/:id/messages` · `stop` · `uploads`, `GET /api/sessions/:id/attachments/:file` · `files/*`, `GET /api/board` | 세션 · 턴 넣기 · 멈춤 · 파일 | `sessions.ts` `createSession` · `enqueueTurn` · `cancelTurns` · `patchSession` · `boardPanes`, `attachments.ts` |
| | `POST /api/sessions {profile, project, permission_mode, model, yolo}`, `PATCH /api/sessions/:id {project, profile, permission_mode, title, model, yolo}` | 만들 때 · 첫 메시지 뒤에도 모델 고르기(`null` · 빈 글이면 프로필 기본, 도는 중이면 409 `busy`), 대화 yolo 켜고 끄기(처리자가 `user:cli` · `user:web`가 아니면 403). 응답에 `yolo_change` · `yolo_note` · `settings` | `session-settings.ts` `changeSessionSettings` · `setSessionYolo` · `assertSessionYoloActor` |
| | `DELETE /api/sessions/:id`, `PATCH /api/sessions/:id {title}` | 대화 지우기 · 이름 바꾸기. 웹 대화 목록 줄의 "더 보기" 메뉴(이름 바꾸기 · 삭제 창)가 부른다 | `sessions.ts` `deleteSession` · `renameSession`(120자로 자름, 이벤트 `session.deleted` · `session.renamed`), `web/src/sessionMenu.tsx` `RenameDialog` · `DeleteDialog`(쓰는 곳 `web/src/pages/Chat.tsx`) |
| | `GET /api/sessions/:id` | 상세에 `settings`(바꿀 수 있는지 · 까닭)와 `account`(이 대화의 계정 · 한도 — 이미 있는 기록만 읽음) | `ss.sessionDetail`, `session-settings.ts` `settingsState`, `usage.ts` `sessionAccount` |
| | `GET /api/sessions/defaults?project=`, `GET /api/sessions/yolo-notes?mode=&profile=`, `POST /api/sessions/:id/continue` | 새 대화의 기본값(초안) / 대화 yolo를 켤 때 보일 안내(계획 방식이면 그 알림, CLI 실행기면 다른 점) / 다른 프로젝트 · 프로필의 새 대화로 이어 가기 | `defaultChatProfile`, `cli-turn.ts` `yoloRunnerNote`, `continueSession` |
| | `GET /api/sessions/:id/goal`, `POST /api/sessions/:id/goal {text?, max?}` · `goal/off` · `goal/resume`, `GET /api/sessions/:id`의 `goal` | 지속 목표(`/goal`) 읽기 · 세우기(있으면 바꾸기) · 상한만 바꾸기 · 끄기 · 같은 글로 다시 켜기. 쓰기는 웹 화면(같은 출처, `originRequired`)에서만, 처리자 `user:web`. 웹 입력칸 · 보드 창의 `/goal`과 대화 화면 위쪽 목표 표시(끄기 · 다시 이어 가기)가 부른다. 판정이 끝나면 대화 실시간 길(`/api/sessions/:id/stream`)에 `{type: 'goal'}` 한 번 | `goal.ts` `goalState` · `setGoal` · `setGoalMax` · `goalOff` · `resumeGoal`, 글은 `goal-text.ts`(iris chat과 같이), `web/src/chatGoal.ts` |
| | `GET /api/sessions/:id/context` · `GET /api/sessions/:id/agents`, `GET /api/sessions/:id`의 `context` · `context_warns` | 상태 보기 — 창 사용 내역(`/context`: 창 크기 · 쓴 양 · 퍼센트 · 자동 요약 문턱 · 범주별 어림, CLI 실행기가 값을 알려 주지 않았으면 `known: false`)과 이 대화에서 도는 것(`/agents`: 하위 대화 · 위임, 제안으로 만든 큐 작업 · 예약, 도는 백그라운드 실행 — `lines`는 iris chat과 같은 글). 읽기만 한다. 대화 상세의 `context`는 설정 줄의 "창 N%"(값을 아는 대화만), `context_warns`는 이 대화에서 난 한도 근처 경고 사건 전부(단계마다 한 번, 요약 뒤에도 남는다 — 웹은 기록 사이에 한 줄씩). `/agents`의 백그라운드 실행 명령은 명령 글을 싣지 않고 프로그램 이름만 보인다(인자가 있으면 뒤에 " …" — 인자 · 환경 변수 값의 비밀값은 무늬로 다 가릴 수 없어서, `procTitle`). 웹 입력칸 · 보드 창의 `/context` · `/agents`가 부른다 | `loop.ts` `sessionContextUsage`, `context-usage.ts` `contextUsage` · `contextLines`, `agents-view.ts` `listSessionAgents` · `sessionAgentLines`, `web/src/chatContext.ts` |
| 스킬 | `GET /api/skills`, `GET /api/skills/audit` · `search`, `POST /api/skills/inspect` · `install` · `update`, `GET/DELETE /api/skills/:name` | | `agent/skills.ts`, `skills/hub.ts` |
| 외부 도구 · 미디어 | `GET/POST /api/mcp`, `PATCH/DELETE /api/mcp/:id`, `POST /api/mcp/:id/test`, `GET /api/media`, `POST /api/media/unlock` | | `agent/mcp.ts`, `agent/media.ts` |
| Discord · 우편함 | `GET/PATCH /api/discord`, `GET /api/mailbox`, `GET /api/mailbox/letter`, `POST /api/mailbox/setup` · `off` · `pull` · `trust` · `send` · `ack` · `forward` · `outbox/:id/retry` | | `gateway/discord.ts`, `gateway/mailbox.ts` |
| 연결 계정 · OAuth | `GET/POST /api/connections`, `GET/PATCH/DELETE /api/connections/:id`, `PUT/DELETE /api/connections/:id/secret`, `POST /api/connections/:id/test` · `test-mail`, `GET /api/connection-presets`, `GET /api/connection-services`, `POST /api/connections/quick`(아이디 + 앱 비밀번호로 한 번에), `POST /api/oauth-signins`(로그인 한 번으로 추가), `GET /api/oauth-clients`, `PUT/DELETE /api/oauth-clients/:provider`, `POST /api/connections/:id/oauth/login` · `logout`, `GET/DELETE /api/oauth-logins/:id`, `POST /api/oauth-logins/:id/paste` · `confirm` | | `connect/accounts.ts`, `calendar.ts` `testCalendarConnection`, `mail.ts` `testMailConnection`, `oauth.ts` `startSignin`, `services.ts` `connectionServices`, `quick-add.ts` `addAccountWithSecret` |
| 캘린더 | `GET /api/calendars`, `PATCH /api/calendars/:id`, `POST /api/calendars/sync`, `GET/POST /api/calendar-events`, `PATCH/DELETE /api/calendar-events/:id` | 목록 · 켜고 끔 · 동기화 · 회차 조회 · 내 일정 쓰기 | `calendar.ts` `listOccurrences` 등, `calendar-write.ts` |
| 메일 | `GET /api/mail`, `GET /api/mail/threads`, `GET /api/mail-folders`, `POST /api/mail/sync` · `older`, `GET /api/mail/:id`, `POST /api/mail/:id/todo`, `POST /api/mail/:id/suggestion/accept` · `dismiss`("할 일로" 제안), `GET /api/mail/:id/attachments/:part`, `GET/POST /api/mail/drafts`, `GET/PATCH /api/mail/drafts/:id`, `POST /api/mail/drafts/:id/discard` · `copy` · `send`(`revision`이 다르면 409) | | `mail.ts`, `mail-drafts.ts`, `todo-suggest.ts` `acceptSuggestion` · `dismissSuggestion` |
| 오늘 | `GET /api/today` | 오늘 요약(알림 없이) | `connect/brief.ts` `todayView` |

서버에는 있지만 웹이 부르지 않는 경로: `GET /api/board`, `GET /api/skills/audit`, `POST /api/skills/update`, `GET /api/todos/:id`, `GET /api/connections/:id`, `DELETE /api/connections/:id/secret`(웹 검색 결과), `POST /api/tasks/:id/after`(앞 작업 바꾸기는 CLI `iris task after`로만 — `web/src`에서 이 경로를 찾지 못함).

### 화면 (`web/src/App.tsx` 메뉴, 해시 경로)

사이드바 메뉴: **운영**(대화 · 할 일 · 일정 · 메일 · 작업 · 확인함). 나머지는 사이드바 아래쪽 톱니 단추(설정)의 메뉴에서 골라 **모달**로 연다(`#/settings/<항목>`, 본문에는 열기 전 화면이 남는다): **AI**(AI 계정 · 프로필 · 스킬 · 외부 도구 · 학습) · **연결**(프로젝트 · 연결 계정 · Discord · 비서 우편함 · 예약 실행) · **기록 · 시스템**(기능 사용 · 활동 기록 · 시스템). 옛 주소(`#/profiles` 등)는 새 주소로 옮겨진다. 첫 화면은 대화, `#/board`는 메뉴에 없다. 모든 화면이 `GET /api/state`와 `/api/stream`을 쓴다. 메뉴의 확인함 숫자는 사용자 몫만 센다(`summary.inbox_pending`).

**모든 화면 위쪽의 YOLO 표시**: 큐 yolo가 켜져 있으면(`/api/state`의 `yolo`, 꺼질 시각이 지났으면 다음 읽기에서 사라짐) 모든 화면 위쪽에 빨간 배너 "YOLO — 에이전트가 승인 없이 처리 중"과 남은 시간 · "끄기" 단추가 보인다. 끄기는 묻지 않고 `POST /api/yolo {on:false}`. 켜기는 시스템 화면에서만(`web/src/App.tsx` `YoloBanner`, `web/src/yolo.ts`).

| 화면 | 파일 | 쓰는 API |
|---|---|---|
| `#/chat`, `#/chat/<세션>` | `pages/Chat.tsx` | `/api/sessions`(목록 · 만들기 · 상세 · stream · messages · uploads · stop · PATCH · continue · defaults · yolo-notes), `/api/projects`, `/api/profiles`, 확인함 답 |
| `#/board/<id>,<id>` | `pages/Board.tsx` | `/api/sessions/:id`, `/api/board/stream`, messages · stop |
| `#/todos` | `pages/Todos.tsx` | `/api/todos`(목록 · 추가 · PATCH · status) |
| `#/calendar[/<보기>/<날짜>]` | `pages/Calendar.tsx` | `/api/calendar-events`, `/api/calendars`(목록 · PATCH · sync), `/api/connections`, `/api/todos` |
| `#/mail` | `pages/Mail.tsx` | `/api/mail`(목록 · 묶음 · 열기 · todo · 첨부 · sync · older), `/api/mail-folders`, `/api/mail/drafts`(전부), `/api/connections`, `/api/inbox` |
| `#/tasks`, `#/tasks/<id>` | `pages/Tasks.tsx` | `/api/tasks`(목록 · 만들기 · 상세 · PATCH · ready · done · cancel · retry · comments · diff), `/api/runs/:id/log`, `/api/evidence/:id/output`, `/api/projects`, `/api/profiles` |
| `#/tasks` 맨 위 "내 차례" · 아래 "처리한 확인 요청"(옛 `#/inbox`는 `#/tasks`로 옮김) | `components/MyTurn.tsx`, `myTurn.ts` | `/api/inbox`(`?yolo=1` 포함), `/api/inbox/:id/resolve` · `dismiss`, `/api/profiles` |
| `#/settings/projects` | `pages/Projects.tsx` | `/api/projects`, `/api/profiles` |
| `#/settings/profiles` | `pages/Profiles.tsx` | `/api/profiles`, `/api/accounts` |
| `#/settings/connections` | `pages/Connections.tsx` | `/api/connections`(전부 · secret · test · test-mail · oauth), `/api/connection-presets`, `/api/oauth-clients`, `/api/oauth-logins` |
| `#/settings/accounts` | `pages/Accounts.tsx` | `/api/accounts`, `/api/accounts/usage`, `/api/accounts/run-usage`, clear, refresh-limits |
| `#/settings/skills` · `#/settings/mcp` · `#/settings/usage` · `#/settings/discord` | `pages/Harness.tsx`(`SkillsPage` · `McpPage` · `UsagePage` · `DiscordPage`) | `/api/skills/*` · `/api/mcp/*` · `/api/usage` · `/api/journal` · `/api/discord` |
| `#/settings/lessons` · `#/settings/schedules` · `#/settings/events` · `#/settings/system` | `pages/Others.tsx`(`LessonsPage` · `SchedulesPage` · `EventsPage` · `SystemPage`) | `/api/lessons/*` · `/api/schedules/*` · `/api/events` · `/api/media` · `/api/settings` · `/api/yolo` |
| `#/settings/mailbox` | `pages/Mailbox.tsx` | `/api/mailbox/*`, `/api/sessions`, `/api/settings` |

`11dd424` 뒤 바뀐 화면(커밋 범위 `11dd424..913153e`):

| 화면 | 바뀐 것 | 근거 |
|---|---|---|
| 작업(큐) | 목록이 "대기열 · 진행 중"과 **"예정"** 묶음으로 나뉜다(예정 안에서는 결정 필요가 앞). 상태 배지는 예정이면 "예정", 답을 기다리는 결정이 있으면 **"결정 필요"**. 새 작업 대화상자의 "예정으로 먼저 올리기" 스위치(제목 · 메모 · "결정 필요 물음"만), 작업 서랍의 "제목 · 메모 고치기" · "완료로 닫기" · "지시서 붙여 대기열로". 개요 · 목록의 "만든 이"는 사람이 읽는 이름. 검토자에게 실린 결정에 "사용자 결정 · 에이전트가 옮김" 배지 | `web/src/pages/Tasks.tsx`, `web/src/plannedTasks.ts`, 작업 t_tgx6n96x · t_a0jzdzfq · t_ztxbdega · t_tzb000zj |
| 확인함 | 대기 요청을 "내가 정할 것"(위) · "에이전트가 처리할 수 있는 것"(아래) · 알림으로 갈라 보임, 줄마다 몫 배지. "방금 처리한 것"에 처리자(사용자 / 에이전트 / 에이전트(사용자 말 옮김), 원문은 마우스를 올리면) 칸. yolo로 처리된 것은 "yolo" 배지, 거름 "yolo로 처리됨" | `web/src/pages/Inbox.tsx`, `web/src/actors.ts`, `web/src/yolo.ts`, 작업 t_re9yy5pe · t_dq0azvhe · t_ve6wj0rg |
| AI 계정 | "사용량" 표의 "알려 준 한도" 칸이 Claude · Codex · agy의 CLI 관측 창 사용률(agy는 모델 묶음별)을 보임. agy 계정 줄에 **"한도 새로고침"** 단추(누를 때만 부름, 60초 간격, 결과 배너는 그 표 바로 아래). 시스템 화면에 있던 "계정별 작업 실행 사용량" 표가 이 화면으로 옮겨 옴 | `web/src/pages/Accounts.tsx`(`refreshLimits` · `AccountRunUsage`), 작업 t_dws0202n · t_d1c8fj41 · t_taf45yan · t_hkwpmm7w |
| 시스템 | "YOLO 모드" 묶음: 스위치 · 분 입력, 켤 때 확인 대화상자(풀리는 것 · 그대로인 것 · 감독이 처리하지 못하는 프로젝트), 끄기는 바로 | `web/src/pages/Others.tsx`(`SystemPage`의 yolo 부분), 작업 t_ve6wj0rg |
| 대화 | 설정 줄에 **모델** 칸(첫 메시지 뒤에도, "직접 적기…")과 **YOLO** 스위치(켜기는 확인 대화상자, 켜져 있으면 대화 화면 위쪽에 대화 YOLO 배너). 도는 동안 바꿀 수 없는 까닭은 칸마다가 아니라 줄 아래 한 번. 머리줄 아래 "계정 이름 · 5시간 창 n% · 초기화 시각" 한 줄(누르면 AI 계정 화면), 모델이 비었으면 "기본 모델". 대화 기록의 잇단 도구 호출 · 추론을 한 줄로 묶어 접기, **보기 방식** 셋(기본 / 추론 보기 / 자세히 — 브라우저에 기억, 보드도 같이). 대화 목록에 yolo인 대화는 "YOLO" 배지 | `web/src/pages/Chat.tsx`, `web/src/chatSettings.ts`, `web/src/chatYolo.ts`, `web/src/transcriptGroups.ts`, `web/src/transcriptView.ts`, 작업 t_x68xatb1 · t_as33v9zv · t_wdetmn36 · t_4ef0h89r · t_sv9v0cs9 · t_sep4ftjr · t_054ydxx3 |

`96974a1` 뒤 바뀐 화면(개선 후보 아홉, 커밋 범위 `96974a1..b7bf3dc`):

| 화면 | 바뀐 것 | 근거 |
|---|---|---|
| 모든 화면 위쪽 | 큐가 멈춰 있으면 yolo 표시 아래에 "큐 멈춤" 표시와 "재개" 단추 | `web/src/App.tsx`, `web/src/queuePause.ts` |
| 작업(큐) | 위쪽에 "큐 멈춤" · "큐 재개" 단추(웹에서 멈출 때는 사유 없이). 목록의 순서 칸에 다른 작업 때문에 선 줄의 원인 한 줄과 링크(원인이 확인 요청이면 "확인 요청 보기" — 그 요청이 걸린 작업의 상세로). 상세에 "지금 서 있는 까닭" · "시간"(상태별 누적, "기록 없음" 포함) · "시도 · 리뷰 회차"의 종류별 시도 수 · "고칠 영역"과 서랍의 "고칠 영역 고치기", 새 작업 · 지시서 붙이기의 "고칠 영역" 칸. "작업 취소" 대화상자는 실행 중이면 "실행 중인 작업을 취소할까요?"와 무엇이 도는지 한 줄 | `web/src/pages/Tasks.tsx`, `web/src/blocker.ts`, `web/src/queuePause.ts` |
| 프로젝트 | 편집에 "걸음 상한"(기본 250) · "동시 수" 칸 | `web/src/pages/Projects.tsx` |
| 시스템 | "엔진 설정" 묶음에 "같은 저장소의 검증 동시 수" · "같은 저장소의 작업 동시 수" · "흔들린 검증 다시 돌리기(커밋당)" · "리뷰 판정을 못 얻었을 때 다시 돌리기" · "시간 초과뿐인 검증 실패에서 물을 차례" 칸 | `web/src/pages/Others.tsx`(`SystemPage`) |

웹 화면은 이 판을 쓰며 띄워 보지 않았다 — 위 표는 코드에서 읽은 것이다(확인 못 함: 실제 그려진 모양). `96974a1` 뒤 표도 코드에서 읽은 것이다(이 갱신을 쓰며 화면을 띄우지 않았다).

모르는 해시는 빈 본문이 된다(대체 화면 없음). 401이 오면 `Login` 화면으로 바뀐다(`api.ts` `authStore`).

---

<a id="commands"></a>
## 8. 명령 지도

**CLI 명세**: 명령 · 하위 명령마다 위치 인자 · 옵션(형 · 기본값 · 뜻) · 같이 못 쓰는 옵션 · 이름표 · 끝남 코드 · 보기는 `docs/spec/cli.json`에 있다. 인수인계 페이지의 "명세" 탭에서 명령별로 볼 수 있다(다시 만들기: `npm run spec:page`). 아래 표는 요약이다.

디스패처는 `src/cli/main.ts` `main()`. 도움말은 고정 글 하나(`main.ts`의 도움말 문자열)라 `iris help` · `-h` · `iris <명령> --help`가 모두 같은 전체 도움말을 낸다. 복수형(`tasks` · `profiles` 등)은 단수형과 같고, `email`은 `mail`과 같다. 모든 명령에 `--json` · `--home`. 기본 홈에 `iris.db`가 없으면 `init` · `serve` 말고는 안내만 하고 끝난다.

| 묶음 | 명령 | 하는 일 | 구현 |
|---|---|---|---|
| 시작 | `iris init` · `iris demo` · `iris version` | 데이터 홈 만들고 안내 / 임시 저장소 · 가짜 작업자로 전체 흐름 시연 / 버전 | `main.ts` `initCmd` · `demoCmd` |
| 작업 큐 | `iris task list · add · show · diff · logs <id> [--run <run id>] [-f] [--raw] [--prompt] · say · cancel · retry · after · edit · ready · done · advice [done\|drop\|open]` | 큐 작업, 리뷰 권고 처리 표시. `--prompt`: 그 실행에 넘긴 가린 지시문(`.prompt.txt`). `show`는 예정 작업이면 "만든 이"와 대기열로 넘기는 명령을 보임 | `main.ts` `taskCmd` |
| | `iris task add … [--after <앞 작업>[,…]] [--brief <파일>] [--then-briefs <glob>] [--then-project <p>] [--then-model <m>] [--then-max N] [--no-common] [--no-split]` | 앞 작업이 모두 반영된 뒤 시작 — 앞 작업이 `--then-briefs`를 건 작업(나누기 auto 포함)이면 `+` 없이도 그것이 이어 올린 작업까지 기다린다(`<id>+`는 예전 표기, `order.ts` `followsChain`, 작업 t_5q4dty04 · t_e0016552) / 본문을 기준 브랜치의 파일에서 읽음(제목을 비우면 그 파일의 첫 `# ` 줄) / 반영 뒤 맞는 지시문을 이름순으로 이어 올림 / 공통 지시문을 붙이지 않음 / 나누기 끔. 도움말에는 `--no-split`만 있다 | `main.ts` `taskCmd` → `tasks.ts` `createTask`, `core/order.ts` |
| | `iris task after <작업> <앞 작업>[,…] \| --clear [--as user\|agent]` | 아직 시작하지 않은 작업의 앞 작업을 바꾸거나 지움(`--then-briefs`를 건 작업은 `+` 없이도 이어 올린 것까지). 처리자를 남긴다 | `main.ts` `taskCmd` → `order.ts` `setTaskAfter` |
| | `iris task add · ready · edit … [--touches '<글롭>[,<글롭>…]']`(`edit`은 `\|none`도) | 고칠 영역(20개까지, 저장소 안 상대 경로, git 프로젝트만). 같은 저장소에서 영역이 겹치는 작업과 작업 단계를 같이 돌지 않는다(5.1 "동시 수 · 겹침 · 큐 멈춤"). `edit <id> --touches`만 주면 예정이 아닌 끝나지 않은 작업도 바꾼다 | `main.ts` `taskCmd` → `tasks.ts` `createTask` · `editPlannedTask`, `core/overlap.ts` `parseTouches` |
| | `iris task times [--project <p>] [--since 7d\|<시각>] [--json]` | 그 기간에 끝난 작업들의 상태별 시간 합계 · 비율과 가장 오래 선 작업 다섯. `task show`에는 "지금 서 있는 까닭" · "시간" · 종류별 시도 수 · 고칠 영역 | `main.ts` `taskTimesCmd` · `taskCmd` → `core/blockers.ts` `taskTimes` · `taskTimeline` · `rootBlocker` |
| | `iris wait [--task <id>[,<id>…]] [--project <p>] [--until inbox,idle,done,change] [--timeout <분>] [--json]` | 조건 하나라도 참이 될 때까지 기다림(서버 없이 DB를 2초마다 읽음, 기본 `inbox,idle`). 끝남 코드 0, 시간 초과 124. `--json`이면 `{reason, tasks, inbox}` | `main.ts` `waitCmd` → `core/wait.ts` |
| | `iris queue pause [--reason <글>] [--as user\|agent] \| resume [--as user\|agent] \| status` | 큐 멈춤(새 단계를 시작하지 않음, 돌던 실행은 끝까지) · 재개 · 보기. `status --json`은 `paused` · `since` · `actor` · `actor_label` · `reason` · `running`. 사용자 · 에이전트 모두 | `main.ts` `queueCmd` → `core/queue-pause.ts` |
| | `iris task add --project <p> "<제목>" --planned [--note <글>\|@파일] [--needs-decision "<물음>"] [--as user\|agent]` | 예정 작업: 제목 · 메모만 올려 둔다(엔진은 돌리지 않음). 물음을 주면 확인함에 "결정 필요"(`plan_decision`, 선택지 "결정 답하기"(메모 필수) · "예정 취소")로 올린다. `--note` · `--needs-decision`을 `--planned` 없이 쓰면 오류 | `main.ts` `plannedAdd` → `tasks.ts` `createTask` · `addPlanDecision` |
| | `iris task edit <id> [--title <글>] [--note <글>\|@파일\|none] [--needs-decision "<물음>"] [--as user\|agent]` | 예정 작업 고치기(`--note none` · 빈 글이면 메모 지움). 답을 기다리는 결정을 지우거나 푸는 옵션은 없다(확인함에서만) | `main.ts` `taskCmd` → `tasks.ts` `editPlannedTask` |
| | `iris task ready <id> (--body <글>\|@파일 \| --brief <파일>) [--title] [--profile] [--model] [--priority N] [--after <id>] [--then-briefs <glob>] [--then-project] [--then-model] [--then-max N] [--fixes-baseline] [--no-common] [--no-split] [--as user\|agent]` | 예정 작업에 지시서를 붙여 대기열로. 답을 기다리는 결정이 있으면 거절 | `main.ts` `taskCmd` → `tasks.ts` `readyTask` |
| | `iris task done <id> [--note <결과>\|@파일] [--as user\|agent]` | 예정 작업을 완료로 닫기(엔진 밖에서 끝낸 일 — 검증 · 반영 없음, 결과 메모가 예정 메모를 바꿈). 답을 기다리는 결정이 있으면 거절 | `main.ts` `taskCmd` → `tasks.ts` `finishPlannedTask`, 커밋 `6c0037a` |
| | `iris task say <id> "<글>" [--as user\|agent]` · `iris task retry <id> [--note <지시>] [--as user\|agent]` · `iris task cancel <id> [--reason <사유>] [--yes] [--as user\|agent]` | 처리자 · 글쓴이 표시. 실행 중인 작업의 `cancel`은 `--yes`가 있어야 한다(없으면 무엇이 도는지 보이고 오류 `needs_confirm`, 대화형 물음 없음). 차례: `--as` → (`inbox resolve`만) `--on-behalf` → 환경 변수 `IRIS_ACTOR`(`user` · `agent`) → 에이전트 CLI 안이면(2절 표시 변수) 에이전트 → `user`. 그 밖의 값(빈 글 포함)은 오류. 에이전트면 `ext-agent:cli`로 기록돼 작업자 · 검토자에게 "에이전트 의견"으로 실림. `--as`를 받는 것: `task say` · `retry` · `cancel` · `add`(예정 · 보통) · `after` · `edit` · `ready` · `done`, `inbox resolve` · `dismiss`, `yolo on` · `off`, `settings --inbox-owner`. 사용자 몫 요청이 걸린 작업의 `task retry` · `task cancel`은 에이전트면 거절(`user_owned`) | `main.ts` `noteActor`, `core/decisions.ts` `AGENT_NOTE_ACTOR` · `inAgentShell`, 작업 t_p4sv31g7 · t_kqn7ber5 · t_keees0p2 · t_cxavqgc9 |
| | `iris schedule list · add · on · off · rm` | 예약 실행(cron) | `main.ts` `scheduleCmd` |
| | `iris events [--task] [-f]` | 이벤트 | `main.ts` `eventsCmd` |
| 확인함 | `iris inbox [list] [--all] [--yolo] · show · resolve <id> <선택지> [--note]` | 확인함. 대기 요청을 "내가 정할 것" · "에이전트가 처리할 수 있는 것" · 알림으로 갈라 찍고, "방금 처리한 것"에 처리자. `--yolo`: yolo로 처리된 것만(처리자에 "(yolo)"). 큐 yolo가 켜져 있으면 모든 하위 명령 맨 위에 한 줄. 일정 쓰기 · 메일 보내기를 승인하면 그 프로세스가 바로 실행 | `main.ts` `inboxCmd` · `yoloHead` |
| | `iris inbox resolve <id> <선택지> [--note] [--as user\|agent \| --on-behalf "<사용자 말>"] [--profile <프로필>] [--model <모델>\|default]` | 작업이 다시 도는 선택지에서 작업자(프로필 · 모델)를 바꿔 맡김. `--on-behalf`: 사용자가 말로 정한 것을 에이전트가 대신 처리(처리자 에이전트, 원문 2000자까지 `inbox.relayed_words`에 남고 지시문에 "사용자 결정(에이전트가 옮김)"으로 실림, `--as user`와 함께 못 씀, `inbox resolve`에서만). 사용자 몫 요청을 에이전트 이름표로 그냥 처리하면 거절(`user_owned`) — 큐 yolo가 켜져 있으면 작업에 묶인 사용자 몫은 예외(밖으로 나가는 것 · 직접 로그인 · 대화에서 나온 요청 빼고). 검토자가 세운 "정할 일"(`review_decision`)의 "한 번 더 고치기"는 메모 필수 | `main.ts` `inboxCmd` · `relayedWords` → `tasks.ts` `resolveInbox`, `core/yolo.ts` `yoloUnlocks` |
| | `iris inbox resolve <id> --as-advised [--note <고친 메모>] [--as user\|agent \| --on-behalf "<사용자 말>"]` · `iris inbox dismiss <id> [--as user\|agent]` | 감독 의견대로 권하는 선택지를 적용 / "방금 처리한 것"에서 치움(처리됨 목록에는 남음) | `main.ts` `inboxCmd` → `core/supervise.ts` `resolveAsAdvised`, `tasks.ts` `dismissInbox` |
| | `iris yolo on [--min N] \| off \| status` | 큐 yolo: 켜 두는 동안 작업에 묶인 사용자 몫 요청(예정 작업의 결정 · 검토자가 세운 정할 일 · 보호 경로 승인 · 설정으로 사용자 몫에 둔 큐 종류)을 에이전트 · 감독이 사용자 말 없이 처리(기록에 "(yolo)", 사용자 결정으로 싣지 않음). 밖으로 나가는 것 · 직접 로그인 · 대화에서 나온 요청은 그대로. `--min N`(양의 정수 분)이면 N분 뒤 스스로 꺼짐, 없으면 끌 때까지, 켜진 채 다시 켜면 시간을 새로 정함. 켤 때 풀리는 것 · 그대로인 것 · 감독이 처리하지 못하는 프로젝트를 보임. 켜고 끄기는 사용자만(`--as agent` · 에이전트 CLI 안에서는 거절), `status`는 누구나. 켜져 있으면 `status` · `doctor` · `inbox` 맨 위에 한 줄 | `main.ts` `yoloCmd` · `yoloHead` → `core/yolo.ts` `setYolo` · `assertUserSetsYolo` · `yoloHeadLine`, 작업 t_h55yz5zt · t_c0kvdvvr |
| 대화 | `iris chat [--project] [--profile] [--mode] [--yolo] [--resume <id>] [--image/--file] ["메시지"]` | 터미널 대화. 안에서 `/mode` · `/model` · `/yolo` · `/file` · `/compact` · `/exit`. 파이프로 넣은 입력의 `/명령`도 실행기로 넘기지 않고 해석(작업 t_gpwwd6p1) | `chat.ts` `chatCmd` |
| | `iris chat --yolo` · 대화 중 `/yolo [on\|off]` | 대화 yolo(큐의 `iris yolo`와 따로): 이 대화의 도구 승인 물음을 건너뜀. 머리 · 상태 줄에 표시. 사용자만 — `--as agent` · 에이전트 CLI 안에서는 거절. 도는 중이면 다음 턴부터 | `chat.ts` `chatCmd`(`yoloActor`), `core/session-settings.ts` `setSessionYolo`, 작업 t_pfvmscpx |
| | `iris chat` 안의 `/model [<이름> \| -]` | 대화의 모델 바꾸기(첫 메시지 뒤에도, `-`는 프로필 기본, 인자 없으면 지금 모델 · 출처 · 같은 실행기 프로필들의 모델) | `chat.ts`, `core/chat-commands.ts`, 작업 t_h9zkh7cw |
| | `iris session list [--all] · show · stop · rm` | 세션. `list`의 상태 칸에 yolo인 대화는 `YOLO`. `show`는 모델이 비었으면 "기본 모델", 대화 yolo면 머리 한 줄 · 다음 턴부터 걸어 둔 yolo | `main.ts` `sessionCmd`, 작업 t_pfvmscpx · t_sv9v0cs9 |
| | `iris chat` 안의 `/project [<번호 · 이름 \| ->]` · `/profile [<번호 · 이름>]` · `/mode <plan\|ask\|edit\|auto>` · `/model` · `/yolo` · `/continue project\|profile <값>` · `/help` | 프로젝트 · 프로필은 첫 메시지 전에만 바꾼다(그 뒤는 `/continue`로 발췌를 들고 새 대화로 이어 감). 승인 방식은 도는 중이면 다음 턴부터. `--resume`이 없으면 첫 메시지 때 대화를 만든다 | `chat.ts` `chatCommand`, `core/chat-commands.ts` `COMMAND_HELP`, `core/session-settings.ts` |
| | `iris session export <id> [--format md\|html] [--from N] [--to N] [--out <파일>]` | 대화를 .md · .html로(번호는 `session show`의 #) | `main.ts` `sessionCmd` → `core/transcript-export.ts` `exportTranscript` |
| 구성 | `iris account list · add · rename · set · rm · clear · usage` | AI 계정, 막힘 풀기, 사용량 | `main.ts` `accountCmd` · `accountUsageCmd` |
| | `iris account usage [--refresh [<계정>]]` | 계정별 오늘 · 7일 · 30일 사용량, 하루 예산, "알려 준 한도"(native는 공급자 머리글 `account_limits`, Claude · Codex · agy는 CLI 관측 창 사용률 `account_cli_limits` — agy는 모델 묶음별, 관측 전이면 "관측 전"). CLI 계정은 대화(호출 기록)와 작업 실행(실행 기록)을 따로 보인다. `--refresh`: agy 계정의 한도를 실행 없이 지금 읽음(`agy -p "/usage"`, 모델 호출 없음). 60초 쿨다운이 CLI에도 걸린다 — 다른 프로세스와 함께 걸리는 것은 성공한 관측(DB의 가장 새 관측)뿐이고, 실패 뒤 쿨다운은 같은 프로세스 안에서만이라 CLI 한 번 실행에는 사실상 걸리지 않는다(쿨다운이면 남은 초를 알림, 실패면 끝 코드 1). 계정을 주는 것은 `--refresh`와 함께만, agy가 아닌 계정은 거절 | `main.ts` `accountUsageCmd` · `limitsText` → `core/usage.ts` `accountUsage`, `engine/runners/agy.ts` `refreshAgyLimits`, 작업 t_dws0202n · t_qv3vq8gd · t_hkwpmm7w |
| | `iris account add · set … [--usage-window-usd <$>\|none]` | 이 계정의 5시간 창을 환산 비용으로 얼마로 볼지. 있으면 `iris usage --accounts`에 "창의 약 N%" | `main.ts` `budgetInput` → `config.ts` |
| | `iris profile list · add · set · rm` | 프로필 | `main.ts` `profileCmd` |
| | `iris project list · add · set · rm` | 프로젝트 | `main.ts` `projectCmd` |
| | `iris project add · set … [--max-steps N] [--parallel N]` | 작업 단계 실행 한 번의 걸음 상한(0 ~ 5000, 기본 250, 0 = 없음) / 이 프로젝트의 작업이 동시에 차지할 단계 수(0 ~ 20, 기본 0 = 없음). `project list`에 "걸음 상한" · "동시 수" 칸 | `main.ts` `projectInput` → `config.ts` |
| | `iris project add · set … [--rules-file <경로>\|none] [--common-brief <경로>\|none] [--split off\|auto] [--supervisor <프로필>\|none] [--supervisor-auto off\|fix] [--supervisor-max N]` | 작업 기준 문서(git만) / 작업자 지시문 뒤에 붙일 공통 지시문(도움말에 없음) / 나누기(git만, 기본 off) / 멈춤 감독(작업자와 다른 프로필, fix면 작업 하나에 N번(기본 2)까지 스스로 돌려보냄) | `main.ts` `projectInput` → `config.ts` |
| | `iris settings [--max-parallel N] [--limit-wait-min N] [--learning auto\|propose\|off] [--search auto\|off] [--searxng-url <주소>\|none] [--os-notify off\|inbox\|all] [--media-url <주소>\|none] [--calendar-sync-min N] [--mail-sync-min N] [--mail-recent-days N] [--mail-recent-count N]` | 전역 설정: 동시에 돌릴 작업 수(기본 3, 1 ~ 16) / 한도 해제 시각을 모를 때 기다릴 분(기본 15) / 회고 교훈 다루기(기본 auto: 바로 적용 · propose: 사용자 승인 뒤 · off: 회고 안 함) / 웹 검색(기본 auto: 검색 서버 주소가 있으면 그것, 없으면 계정 공급자의 내장 검색 · off: 도구를 주지 않음) / 직접 띄운 검색 서버 주소(none이면 비움) / 이 컴퓨터 알림(기본 inbox: 결정이 필요할 때만 · all: 대화 · 작업이 끝났을 때도 · off) / 이 컴퓨터의 미디어 생성 서버 주소(none이면 그 도구를 주지 않음) / 캘린더 · 메일 동기화 간격 분(둘 다 기본 10) / 처음 메일 동기화에서 받을 기간 일(기본 30, 최대 3650) · 메일함마다 개수(기본 500, 최대 5000). 분 · 개수 값은 1 이상 정수(상한을 적지 않은 것은 1440) | `main.ts` `main()` 안 → `core/settings.ts` `updateSettings` · `DEFAULTS` |
| | `iris settings [--repo-parallel N] [--verify-retry-max N] [--review-parse-retries N] [--verify-timeout-ask-at N]` | 같은 저장소를 쓰는 프로젝트들의 작업 동시 수(0 ~ 20, 기본 0 = 없음) / 흔들린 검증을 같은 커밋에서 그 명령만 다시 돌리는 횟수(0 ~ 5, 기본 1) / 리뷰 판정을 못 얻었을 때 묻기 전 다시 돌리는 횟수(0 ~ 5, 기본 1) / 시간 초과뿐인 검증 실패를 같은 커밋에서 몇 번째에 물을지(1 ~ 10, 기본 2). 기본값은 이 설정이 생기기 전 코드에 박혀 있던 값이고 범위는 지시서를 쓴 에이전트가 정한 값 | `main.ts` `main()` 안 → `core/settings.ts` `updateSettings` · `INT_RANGE` |
| | `iris settings [--verify-parallel N] [--stale-inbox-min N] [--split-nudge-steps N] [--guard-min-tasks N]` | 같은 저장소에서 동시에 도는 검증 수(기본 1) / 작업에 묶인 결정과 에이전트 몫 요청의 오래 선 결정 알림 분(기본 30, 0이면 끔) / 대화 나누기 알림 걸음(기본 40, 0이면 끔) / 가드 후보에 필요한 작업 · 대화 수(기본 2, 1 ~ 100) | `main.ts` `main()` 안 → `core/settings.ts` `updateSettings` · `DEFAULTS` |
| | `iris settings --inbox-owner <종류>=user\|agent\|default[,...]` | 확인함 요청의 몫(설정 `inbox_owner`)을 종류별로 덮어씀 — `user`: 내가 정할 것, `agent`: 에이전트가 처리할 수 있는 것, `default`: 덮어쓰기를 지우고 표대로. 지금 덮어쓰기에 얹는다. 검토자가 세운 "정할 일"은 `review_decision`. 사용자만 바꾼다(에이전트 CLI 안에서는 `--as user`를 줘야 함 — 에이전트 이름표면 거절) | `main.ts` `inboxOwnerPatch` → `core/settings.ts` `updateSettings` · `checkInboxOwner`, `core/inbox-owner.ts` `OVERRIDABLE_KINDS`, 작업 t_sfe1gv3m |
| | `iris settings [--morning-brief on\|off] [--morning-brief-time HH:MM] [--morning-brief-until HH:MM] [--morning-brief-agent on\|off] [--calendar-conflicts on\|off] [--mail-todo-suggest on\|off] [--mail-todo-agent on\|off] [--assistant-profile <프로필>\|none]` | 활용(11단계): 아침 요약(기본 꺼짐, 08:00, 늦으면 12:00까지) · 일정 충돌 알림(기본 켜짐) · 메일 할 일 제안(규칙 기본 켜짐, 도우미 판단 기본 꺼짐) · 다듬기 · 판단을 돌릴 프로필 | 같음 |
| 학습 · 기능 | `iris lesson list · add · show · approve · retire · restore · rm · cleanup [--apply]` | 교훈 | `extra.ts` `lessonCmd` |
| | `iris lesson list · show`의 "가드 후보 아님 — N/M개 작업" | 되풀이됐지만 걸친 작업 · 대화가 설정 `guard_min_tasks`보다 적어 확인함에 올리지 않은 교훈을 표시 | `extra.ts` `lessonCmd`(`guardWaitingLabel`) |
| | `iris usage` | 하네스 기능 사용 집계. 끝에 "전체 시험 되풀이: 작업자 실행 N건 중 M건이 …"(이벤트 `run.full_test_repeat`) | `extra.ts` `usageCmd`, 작업 t_deg382nx |
| | `iris usage --accounts [--since 5h\|24h\|7d\|<시각>]` | 계정별 작업 실행 사용량(실행 기록 `runs` 기준, 기본 최근 5시간): 실행 수 · 환산 비용 · 토큰 넷 · 가장 많이 쓴 실행 3건, `usage_window_usd`가 있으면 "창의 약 N%", CLI가 알려 준 5시간 · 7일 사용률(`account_cli_limits` — Claude, 그리고 이번 판부터 Codex · agy도 같은 표에 쌓인다) | `extra.ts` `accountRunsCmd` → `core/usage.ts` `runUsageByAccount` · `accountCliLimits` |
| | `iris skill list · show · audit · search · inspect · install · update · rm` | 스킬 · 마켓 | `extra.ts` `skillCmd` |
| | `iris mcp list · add · test · on · off · rm` | 외부 도구 서버 | `more.ts` `mcpCmd` |
| 연결 · 캘린더 · 메일 | `iris connect list · add · show · set · rm · test · secret [--clear]` | 연결 계정. 비밀값은 인자로 받지 않음 | `connect.ts` `connectCmd` |
| | `iris connect oauth-client google [--client-id] \| --show \| --clear` · `login <이름> [--timeout]` · `logout <이름>` | OAuth | `connect.ts` `oauthClientCmd` · `loginCmd` |
| | `iris connect new google [--calendar on\|off] [--mail on\|off] [--timeout <분>]` · `iris connect new naver --user <아이디> [--calendar] [--mail]` | 로그인 한 번으로 계정 추가(로그인한 계정의 확인된 주소로, 첫 동기화 결과까지) / 앱 비밀번호를 화면에 보이지 않게 받아 접속 시험을 통과해야 계정을 만듦 | `connect.ts` `newCmd` → `newGoogleCmd` · `newNaverCmd` |
| | `iris calendar list · show · hide · sync · events · default · agent-writes` (+ 숨은 `fake-seed`) | 캘린더 | `calendar.ts` `calendarCmd` |
| | `iris mail list · show · sync · older · folders · todo · draft · drafts · send [--yes] · discard · copy` (+ 숨은 `fake-seed`) | 메일 | `mail.ts` `mailCmd` |
| | `iris mail accept <id> · dismiss <id>` | "할 일로" 제안을 받아들임(연결된 할 일) / 닫음(다시 뜨지 않음) | `mail.ts` `mailCmd` |
| 할 일 | `iris todo list · add · show · edit · done · reopen · drop` | 할 일 | `todo.ts` `todoCmd` |
| 오늘 | `iris today` | 오늘 요약(오늘 일정 · 오늘과 지난 기한의 할 일 · 지난 요약 뒤 안 읽은 메일)을 바로 보임. 알림은 보내지 않음 | `main.ts` `main()` 안 → `connect/brief.ts` `todayView` |
| 우편함 · Discord | `iris mailbox [status] · setup · set · off · pull · trust · show · send · ack · forward` | 비서 우편함 | `more.ts` `mailboxCmd` |
| | `iris discord status · setup · on · off · bind · unbind · dm` | Discord | `extra.ts` `discordCmd` |
| 서버 · 점검 | `iris serve [--port] [--host] [--token] [--no-engine]` | 서버 + 엔진 + 루프들 | `main.ts` `serveCmd` |
| | `iris status` · `iris doctor` | 상태 · 점검(9절). 큐 yolo가 켜져 있으면 맨 위에 한 줄, 큐가 멈춰 있으면 "큐 멈춤 — …" 한 줄(`task list`에도). `status`의 확인함 수는 사용자 몫만 세고 에이전트 몫 · 알림은 따로 붙인다. `96974a1` 뒤 `status`에 "서 있는 것"(뿌리 원인별 묶음, `--json`의 `stalled`), 동시 수 상한 대기 수(`parallel_waiting`), 겹침 대기 수(`overlap_waiting`) | `main.ts` `statusCmd` · `doctorCmd` · `yoloHead`, `core/queue-pause.ts` `queueHeadLine`, `core/blockers.ts` `stalledGroups` |
| | `iris doctor --live [--prompt]` | 계정마다 큐 작업자가 받는 환경 그대로 CLI 로그인 확인(모델 호출 없음). `--prompt`: 확인 명령이 없는 CLI(agy)에 짧은 요청 1건(사용량 듦) | `main.ts` `doctorLive` → `engine/logincheck.ts` `checkLogins` |
| | `iris service [status] · install [--port] [--host] · uninstall · print` | launchd 자동 시작 | `more.ts` `serviceCmd` · `servicePlist` |
| 내부 | `iris mcp-approve --session <id> [--tools-only]` | CLI 대화가 띄우는 Iris 도구 서버(사람이 직접 쓰지 않음) | `main.ts` → `cli-approve.ts` `serveApprove` |

도움말과 코드가 다른 곳은 13절.

---

<a id="operations"></a>
## 9. 운영

### 에이전트가 알려 준 사실 (코드로 확인할 수 없다)

- 저장소 `~/github/iris`. 원격 저장소 없음.
- 서버는 macOS launchd로 자동 시작한다: 이름 `dev.iris.serve`, 설정 파일 `~/Library/LaunchAgents/dev.iris.serve.plist`, 포트 4747, 모든 주소에서 받음(같은 공유기 · Tailscale로 접속).
- 다시 시작: `launchctl kickstart -k gui/$(id -u)/dev.iris.serve`. 로그: `~/.iris/logs/serve.log`.
- Iris 전용 Node가 `~/.iris/node`(v22). `iris` 명령(`~/.local/bin/iris`)은 그 Node로 `bin/iris.mjs`를 부르는 감싸개. 이 컴퓨터의 기본 `node`는 Hermes의 것이라 쓰지 않는다.
- 접근 토큰은 `~/.iris/access-token` 파일에서 읽는다(값은 여기 적지 않는다).
- 큐 프로젝트 둘이 같은 저장소를 가리킨다: `planner` · `planner-cx`, 둘 다 검토자 Codex(프로필 `codex`). 둘 다 기준 브랜치 `planner-next`, 자동 반영, 작업자 Claude Code(Opus 5.5), 검증 명령은 의존 폴더 연결 뒤 `npm run typecheck` · `npm test` · `npm run build:web`. 나누기 `split` = `auto`, `rules_file` = `docs/working-rules.md`, `common_brief` = `docs/tasks/_common.md`, 감독 프로필 없음 · `supervisor_auto` = `off`, 상한 `max_attempts` 3 · `max_review_rounds` 3 · `stage_timeout_min` 90, `protected` = `[]`(에이전트가 알려 줌, 2026-12-04).
- 의존 패키지 폴더(`node_modules`, `web/node_modules`)는 원본 저장소 것을 작업 폴더에서 연결해 같이 쓴다.
- 외부 로그인: Claude Code · Codex · Antigravity(agy) CLI는 각자의 구독 로그인을 쓴다. Iris는 그 토큰을 저장하지 않는다. Discord는 아직 실제로 연결하지 않았다. 캘린더 · 메일은 가짜 서버로만 시험했고 실제 계정은 아직 붙이지 않았다.
- 참고만 하는 저장소(읽기 전용, 고치지 않는다): `~/github/jang-teamjang`(이전 시스템의 요구사항 원문).
- 운영 서버는 저장소 본 체크아웃(브랜치 `handoff-agy-mailbox`)의 코드로 돈다. 이 판을 쓸 때 운영 엔진은 `c5be4e2`이다. 그 뒤 `planner-next`에 반영된 커밋은 운영 서버에 없다 — `git log --oneline c5be4e2..planner-next`로 본다.
- 전역 설정은 동시 실행 3개, 같은 저장소의 검증 동시 1개다. 작업자 프로필에는 대체 계정이 없다(계정 한도에 닿으면 기다린다).

### 코드에서 확인되는 부분

- **서비스 설치 명령** `iris service install [--port N] [--host H]`(`src/cli/more.ts` `serviceCmd` · `servicePlist`): 이름 `dev.iris.serve`, 파일 `~/Library/LaunchAgents/dev.iris.serve.plist`(`IRIS_LAUNCH_AGENTS`로 바꿀 수 있음). 실행 내용은 `/bin/zsh -lc "exec '<install을 실행한 node 절대 경로>' '<저장소>/bin/iris.mjs' serve --home '<데이터 홈>' [--port] [--host]"` — 그래서 **install을 어느 node로 실행했는지가 서버의 node가 된다**. `RunAtLoad` 켬, `KeepAlive`는 `SuccessfulExit=false`(비정상 종료일 때만 다시 띄움 — 서버가 SIGTERM으로 정상 종료하면 `exit(0)`이라 저절로 다시 뜨지 않는다), `ThrottleInterval` 10, 출력 · 오류 모두 `<데이터 홈>/logs/serve.log`. 등록은 `launchctl bootout` 뒤 `bootstrap gui/<uid>`. `iris service print`는 내용만 보인다. 토큰은 설정 파일에 넣지 않는다.
- 로그인 셸(`zsh -l`)로 띄우므로 `~/.zprofile` · `~/.zshenv`의 환경 변수를 읽고 `~/.zshrc`는 읽지 않는다(`servicePlist` 주석, install 안내 문구).
- **토큰 파일 읽기**: 루프백이 아닌 주소로 열 때 `--token` · `IRIS_TOKEN`이 없으면 `<데이터 홈>/access-token`의 첫 줄(`src/server/server.ts` `fileToken`, `serveCmd`). 이 파일을 만드는 코드는 없다 — install은 없을 때 "권한 600으로 한 줄 적어 두라"고 경고만 한다(`::1`은 이 경고 검사에서 루프백으로 치지 않는다).
- **서버가 자기 node 폴더를 PATH 앞에 둔다**: `serveCmd` 첫 부분(`dirname(process.execPath)`를 PATH 맨 앞으로). 검증 명령의 `npm` · `node`가 서버와 같은 node를 쓰게 하려는 것(`docs/planner-review.md` 드러난 문제 12).
- 서버 주소의 기본값은 `127.0.0.1`이다. 에이전트가 말한 "모든 주소에서 받음"은 설치 때 `--host`를 준 결과일 것으로 보이나, 운영 설정 파일을 읽지 않았으므로 **확인 못 함**.
- **운영 엔진이 어느 커밋인지**: `iris status` 둘째 줄 `엔진: 실행 중 (pid …, 버전 …)`의 버전이 엔진이 시작할 때 엔진 잠금에 적은 버전이다(`src/engine/engine.ts` 151행, `src/cli/main.ts` 973행). 첫 줄의 버전은 `iris status`를 실행한 CLI 자신의 버전이라, CLI를 서버와 다른 체크아웃에서 돌리면 엔진 버전과 다르다(`src/cli/main.ts` 969 · 972행). 두 버전 모두 `<package.json 버전>+<그 프로세스가 도는 저장소의 짧은 커밋>`이고, 그 저장소에 커밋하지 않은 변경이 있으면 끝에 `-dirty`가 붙는다. Git 정보를 읽지 못하면 `<package.json 버전>`만 나와 커밋을 알 수 없다(`src/core/settings.ts` 236 ~ 241행).
- **agy 한도 보기 · 새로고침**(작업 t_qv3vq8gd · t_taf45yan · t_hkwpmm7w): agy 계정의 한도는 agy 실행이 끝날 때 저절로 읽히고, 그 사이에는 `iris account usage --refresh [<계정>]` 또는 웹 "AI 계정" 화면의 "한도 새로고침" 단추로 실행 없이 읽는다(`agy -p "/usage"`, 모델 호출 없음 · 사용량 들지 않음). agy는 CLI 로그인 하나를 읽으므로 계정이 여럿이어도 한 번 부른다. 60초 안에 다시 부르면 쿨다운 글과 남은 초가 나온다. 성공한 관측 뒤의 쿨다운은 CLI와 서버 사이에도 걸린다(DB에 남은 agy 계정 전체의 가장 새 관측으로 판정). 실패 뒤의 쿨다운은 DB에 남지 않아 실패를 겪은 프로세스 안에서만 걸린다(프로세스 메모리 `lastFailureAt`) — 웹에서 실패한 뒤 CLI로 부르면 바로 다시 조회한다. 실패 · 쿨다운은 DB · 이벤트를 건드리지 않고, 성공하면 이벤트 `account.limits_refreshed`. 계정의 한도 대기 판단(`account_states`)은 바꾸지 않는다. Claude · Codex는 실행 뒤에만 읽힌다(`src/engine/runners/agy.ts` `refreshAgyLimits`).
- **큐 yolo는 사용자만 켜고 끈다**: `iris yolo on` · `off`를 에이전트 이름표(`--as agent`, `IRIS_ACTOR=agent`, 에이전트 CLI 안에서 `--as` 없이)로 부르면 거절된다(`src/core/yolo.ts` `assertUserSetsYolo`). 공통 지시문도 "에이전트는 `iris yolo on` · `off`를 부르지 않는다"고 이른다(`docs/tasks/_common.md`). 켜진 동안 에이전트가 닫은 사용자 몫 요청은 `inbox.resolved_yolo=1`로 남고 "사용자 결정"으로 실리지 않는다. 확인: `iris yolo status`, `iris inbox --yolo`.
- **사용자 몫 요청은 에이전트가 사용자 말 없이 닫지 못한다**: 에이전트가 사용자에게 물어 답을 받은 것은 `iris inbox resolve <id> <선택> --on-behalf "<사용자 말 원문>"`으로 처리한다(오류 `user_owned`가 나면 이 길). 어느 종류가 사용자 몫인지는 `src/core/inbox-owner.ts` 표, 바꾸는 것은 사용자만(`iris settings --inbox-owner`).
- **보고 · 요청 글의 형식**: 큐 작업자 · 감독 의견 지시문과 대화 에이전트의 시스템 프롬프트에 공용 보고 형식(용건 먼저, 아래 짧은 보고서)이 실리고, 엔진이 올리는 확인함 요청 본문도 그 꼴이다(`src/core/report-format.ts` `REPORT_FORMAT`, `src/engine/ask-body.ts` `askBody`). 처음부터 켜진 기본 동작이고 설정 항목이 없다(`README.md` "보고 · 요청 글은 용건부터").

### 순서: 다시 시작 · 로그 · 상태 점검

1. 코드를 반영한 뒤에는 서버를 다시 켜야 새 코드가 돈다(엔진도 서버 프로세스 안에 있다 — `serveCmd`가 `new Engine(db).start()`). `docs/planner-plan.md` 6절도 같은 말.
2. 다시 시작: `launchctl kickstart -k gui/$(id -u)/dev.iris.serve`(에이전트가 알려 줌). 끌 때 서버는 SIGTERM을 받아 동기화 · 엔진을 멈추고 끈다(`serveCmd` `shutdown`). 실행 중이던 단계는 다음 시작 때 같은 단계부터 이어진다(`Engine.recover`).
3. 로그 보기: `tail -f ~/.iris/logs/serve.log`(경로는 `servicePlist`의 `StandardOutPath`와 같다). 작업별 로그: `iris task logs <작업 ID> [-f] [--raw] [--prompt]`(`--prompt`는 가린 지시문, `src/cli/main.ts` 298행). 이벤트: `iris events -f`.
4. 상태: `iris status` — 버전 · 데이터 홈 · 엔진 실행 여부(pid · 버전 · 동시 수) · 작업 상태별 수 · 확인함 대기(사용자 몫만, 에이전트 몫 · 알림은 괄호로 따로) · 막힌 계정(`statusCmd`). 큐 yolo가 켜져 있으면 맨 위에 "YOLO 켜짐 — <언제까지> · 끄기: iris yolo off"(`yoloHead`). `iris service status` — launchd 등록 · pid.
5. 점검: `iris doctor` — Node 22.18 이상, git, 프로필이 쓰는 CLI(claude · codex · agy)가 있는지, 엔진, 프로젝트마다 폴더 · 검증 명령 · 기본 작업자, 웹 빌드(`web/dist/index.html`)(`doctorCmd`).
6. 엔진 · 작업자 환경을 바꾸는 변경은 반영 전에 실제 CLI 작업 한 건을 새 코드로 돌려 본다 — 가짜 작업자 테스트로는 못 잡은 회귀가 있었다(`docs/planner-review.md` 드러난 문제 11의 교훈).

---

<a id="workflow"></a>
## 10. 일하는 방식

### 브랜치 (에이전트가 알려 줌)

- `handoff-agy-mailbox`: 작업 브랜치. 사용자가 확인한 것이 모이는 곳.
- `planner-next`: 모음 브랜치. 큐 작업이 자동으로 반영되는 곳. 사용자가 한꺼번에 보고 `handoff-agy-mailbox`로 합친다.
- `main`으로의 병합은 아직 하지 않았다.
- 큐 작업은 `iris/<작업 ID>` 브랜치에서 하고 빨리감기로 기준 브랜치에 들어간다(코드: `engine.ts` `workspace` · `stageMerge`).
- 운영 서버는 `handoff-agy-mailbox` 체크아웃의 코드로 돈다(9절). `planner-next`에 반영된 것은 합치고 서버를 다시 켜야 운영에 들어간다(9절 '순서' 1).

### 문서

| 문서 | 쓰임 |
|---|---|
| `docs/tasks/*.md` | 큐 작업 하나의 지시문. 파일 이름은 단계 번호(`00-…` ~ `11-…`, `01a` · `01b` · `05b` 포함), 개선 `x1-…` ~ `x26-…`(`x8b` ~ `x8e` 포함), 대화 설정 `chat-01` ~ `04`, 로그인 `login-01` ~ `03`, 계획 `plan-…`, 인수인계 문서 `handoff-doc` · `h1` ~ `h5` · `d1` ~ `d6`, `r11-r18-chat`. `11dd424` 뒤 더한 것: 처리자 `a1` ~ `a5` · `s1`, 한도 · 계정 `u1` ~ `u4b` · `c4` ~ `c6`, 대화 모델 · 머리줄 `c1` ~ `c3`(`c1`은 `c1-header-null-model` · `c1-test-fixed-clock` 둘), 예정 작업 `q2` · `f2` · `f2b` · `g2`, 순서 `b1` · `h1-after-follows-manual-chain`, 결함 · 다듬기 `d1-decision-memo-required` · `f3` · `g1` · `g3` · `s2`, 대화 보기 `v1` · `v2`, yolo `y-yolo` · `y3`, 보고 형식 `r-report-format`, 시험 한 번 `t-npm-test-once`, 검토 기준 `v09-split-v08`, Hermes 비교 `c-hermes-compare`와 입력 자료 `hermes-inventory-v0.23.6`. 이름의 앞 글자가 겹치므로(`c1` · `d1` · `h1`) 파일 이름 전체로 가리킨다. 나누기로 생긴 지시서는 폴더 `split/`(`<작업 id>-NN-<이름>.md`) |
| `docs/tasks/_common.md` | 모든 단계에 붙는 공통 규칙("에이전트" 낱말 풀이, 작업자 기준(W-01 ~ W-06) 지키기, 사용자 몫 요청은 `--on-behalf` 없이 닫지 못하되 yolo 동안은 예외 · yolo는 사용자만 켜고 끔(`11dd424` 뒤 더함, `git diff 11dd424 913153e -- docs/tasks/_common.md`), 앞 단계 코드를 먼저 읽기, 의존 폴더 연결, 패키지 추가 방법, 고친 곳의 시험 파일만 돌리고 전체 `npm test`는 끝내기 전에 한 번 · 테스트 먼저, 밖으로 접속하지 않는 테스트, 비밀값, 마이그레이션은 끝에, 운영 홈 금지, 웹 규칙, README 고치기, 마지막 보고 형식) |
| `docs/planner-plan.md` | 할 일 · 일정 · 메일 통합 계획. 3절의 단계 표가 진행 상태 |
| `docs/planner-review.md` | 단계별 검토 표와 "드러난 문제" |
| `docs/working-rules.md` | 작업 기준(작업자 · 검토자 · 지시서를 쓰는 쪽 · 에이전트 쪽)과 그 까닭, 사건 기록. 14절 |
| `docs/planner-chain.log` | 모음 브랜치에서 "앞 단계 반영 → 다음 단계 올림"을 돌린 기록. 그 스크립트 자체는 이 저장소에 없다(확인 못 함) |

### 새 작업을 올리는 법

```bash
# 지시문을 파일로 쓰고, 본문으로 넘긴다(@파일). 프로젝트의 기본 작업자 · 검토자가 쓰인다.
iris task add --project planner "[개선] 무엇을 고친다" --body @docs/tasks/x6-무엇.md
# 다른 작업자 프로필 · 우선순위 · 같은 작업 막기 키
iris task add --project planner-cx "제목" --body @지시문.md --profile <프로필> --priority 5 --key <멱등 키>
# 기준 브랜치에서 이미 실패하는 검증을 고치는 작업이면
iris task add --project planner "제목" --body @지시문.md --fixes-baseline
iris status ; iris task list --project planner ; iris task logs <작업 ID> -f
iris inbox ; iris inbox resolve <확인함 ID> <선택지> [--note "메모"]
```

(플래그 근거: `src/cli/main.ts` `taskCmd`. 프로젝트 이름 `planner` · `planner-cx`는 에이전트가 알려 준 것.) 공통 규칙은 프로젝트 설정 `common_brief`에 적은 파일을 엔진이 기준 브랜치에서 읽어 작업자 지시문에 붙인다(`src/engine/engine.ts` 510행 근처, 못 읽으면 이벤트 `common.missing`). 작업마다 끄려면 `--no-common`. 운영 `planner` · `planner-cx`는 `docs/tasks/_common.md`로 설정돼 있다(에이전트가 알려 줌).

---

<a id="known-issues"></a>
## 11. 알려진 문제와 남은 일

`docs/planner-review.md` "드러난 문제"와 `docs/planner-plan.md` 단계 표, 그리고 `878d923` 뒤의 지시서 · 커밋 · README "알려진 한계"에서, 기준 커밋 `913153e`의 코드로 보아 지금도 유효한 것만 남겼다(이전 판은 `57f6dfa` 기준. 이번 판에서 `11dd424..913153e`의 결함 고침 커밋으로 "아직 유효" · "고쳐져서 뺀 것"을 갱신). 인수인계 페이지(`docs/handoff/index.html`)의 '문제와 개선' 탭에 자세히 적힌 것은 한 줄로 줄이고 그 탭의 번호(고N · 남N)로 가리킨다. 2026-12-06에 `96974a1..b7bf3dc`(개선 후보 아홉)로 풀린 것은 "고쳐져서 뺀 것"으로 옮기고, 그 조각들의 알려진 한계(README "알려진 한계" · 각 조각 지시서의 보고)를 "아직 유효"에 더했다.

### 아직 유효

| 문제 | 근거 | 상태 |
|---|---|---|
| **실제 계정으로 확인되지 않은 범위**: CalDAV(Naver · Google), IMAP · SMTP(실제 서버로 보내기), Google OAuth 로그인 전부. 미리 설정의 서버 주소 · Gmail CalDAV 경로 · OAuth 범위 값은 코드 주석에 "미확인"으로 적혀 있다. 로그인으로 계정 추가(Google 로그인 · 네이버 한 번에 추가)도 실제 계정으로 확인한 기록이 없다 — 서비스 목록의 네이버 안내는 `verified: false` | `docs/planner-review.md` 5 · 8 · 9단계 줄, `src/connect/accounts.ts` `PRESETS` 주석, `src/connect/oauth.ts` 주석, `src/connect/services.ts` | 남음 |
| 작업별 검증 명령이 없다(프로젝트 단위만) | 드러난 문제 4, `projects.verify`만 있음(`tasks`에 칸 없음) | 남음 |
| 검토자 비교(agy · Codex)는 결론이 없다 | 드러난 문제 8 | 운영 과제 |
| 엔진 · 작업자 환경 변경은 가짜 작업자 테스트로 못 잡는다 | 드러난 문제 11의 교훈. 진단 `iris doctor --live`와 서버 시작 때 로그인 점검(확인함 `worker_env_login`)이 생겼다(커밋 `6efb8ce` · `5670657`, `src/engine/logincheck.ts`, '문제와 개선' 탭 고17) | 점검 수단은 있음. 테스트로 못 잡는 것은 그대로(기준 W-04) |
| Codex 대화: 요청별 승인 통로가 없어 `ask`는 읽기 전용, `edit` = `auto`, 출처 있는 턴에서도 승인 방식이 낮아지지 않는다 | `src/agent/cli-turn.ts` `codexArgs` | 남음 |
| CLI 대화(claude · codex · agy)는 회고를 하지 않고 턴마다의 교훈 안내도 없다 | `cli-turn.ts` `runCliTurn` · `preamble` | 남음(설계상일 수 있음) |
| 큰 일 나누기 알림의 걸음 수 알림은 CLI 가운데 claude에만 간다(codex · agy는 시작 안내만) | `cli-turn.ts`(입력 통로가 `runner === 'claude'`일 때만), `README.md` | 남음 |
| 리뷰 지적 → 교훈(`learnFromReview`)은 설정 `learning`(off 포함)을 보지 않는다 | `engine.ts` `stageReview` | 남음 |
| `mail_login` 확인함이 우편함 처리기를 지난다(해는 없음, 이름 겹침) | `src/core/effects.ts` 첫 줄 분기 | 남음 |
| CLI 도구 서버의 `calendar` 결과를 봉투로 감싼 뒤 16,000자에서 자른다 — 메일에서 고친 "닫는 태그가 잘림"과 같은 모양. 실제로 16,000자를 넘는지는 확인 못 함 | `src/agent/cli-approve.ts` `runIrisTool`의 `calendarRead(...).slice(0, 16_000)` | 확인 필요 |
| 앞 작업 리뷰 권고 가운데 남은 둘: 보낸 기록 보기에서 승인 대기 배너 없음, 예약 실행 화면의 "일정" 문구 | `web/src/pages/Mail.tsx`, `web/src/pages/Others.tsx`(예약 실행 설명에 "캘린더 일정은 “일정” 화면"이 있음) | 확인 못 함(권고가 무엇을 바라는지 코드로 가를 수 없음) |
| 계획 단계 10(Microsoft) | `docs/planner-plan.md` 3절, `src/connect/services.ts`(`microsoft`는 준비 안 됨) | 코드 없음 |
| Discord 실제 연결 안 함, Codex · agy 실제 승인 왕복 일부 미확인 | `README.md` "검증한 것과 못 한 것", 에이전트가 알려 줌 | 남음 |
| 남은 프로세스 쓸어 내기가 못 찾는 것(환경을 비우고 띄운 프로세스, macOS 시스템 실행 파일), 엔진이 검증 명령 도중 죽으면 그 표식은 `runs`에 없어 다시 뜰 때 쓸어 내지 못함 | `src/engine/leftover.ts` 머리 주석, `README.md` "알려진 한계", '문제와 개선' 탭 남2 | 알려진 한계 |
| 사용률 퍼센트의 한계(Codex · agy는 어림값, 관측이 없으면 사람이 정한 창 크기로 셈, Iris 밖 사용은 안 셈) | `src/core/usage.ts`, '문제와 개선' 탭 남3 | 남음 |
| 실제로 돌려 보지 못한 것: 알림을 받은 모델이 실제로 `delegate`로 나누는 것, 실제 사용률(x20)을 실제 CLI로, x23 반영 뒤 실제 작업자로 나누기 다시 확인 | '문제와 개선' 탭 남4(에이전트가 알려 줌) | 남음 |
| 웹 새 대화의 첫 메시지가 실패한 뒤 설정을 바꿔 다시 보내면 빈 대화 하나가 목록에 남을 수 있다 | `web/src/chatDraft.ts` 주석, `README.md` "알려진 한계", '문제와 개선' 탭 남5 | 알려진 한계 |
| 대화 설정 API의 Origin 검사는 꾸민 요청(지어 붙인 Origin, DB 직접 열기, `iris chat --resume … --mode`)을 막지 못한다. 첫 메시지 뒤 같은 대화에서 프로젝트 · 프로필을 바꾸는 길은 없다(이어 가기로 새 대화). 이어 가기 발췌는 글에 직접 적힌 비밀값을 그대로 들고 간다 | `README.md` "알려진 한계", `src/core/session-settings.ts` `blockedReason`, `src/core/session-carry.ts` | 알려진 한계 |
| 메모 · 추가 지시의 글쓴이는 꼬리표일 뿐 신원 확인이 아니다(`--as agent`를 빠뜨리면 사용자 글로 실림) | `src/core/decisions.ts` 머리 주석, `src/cli/main.ts` `noteActor`, `README.md` "알려진 한계", '문제와 개선' 탭 남13 · 남14 | 알려진 한계 |
| 멈춤 감독의 스스로 돌려보내기는 기본 꺼짐(`supervisor_auto=off`)이고, 큐가 멈췄는지 지켜보는 일은 Iris 밖에서 해 왔다. 운영 프로젝트에는 감독 프로필 자체가 정해져 있지 않아 의견도 붙지 않는다(에이전트가 알려 줌). 감독은 감독 프로필이 있는 프로젝트의 요청만 본다 | `src/core/db.ts`(`projects.supervisor_auto` 기본 `off`), `src/core/supervise.ts` 70행(`p.supervisor_profile_id IS NOT NULL`), '문제와 개선' 탭 남6(에이전트가 알려 줌) | 켤지는 사용자가 정할 일 |
| 운영 쪽 설정 문제(검토자 프로필 지침의 좁힌 기준, 검증 명령 없는 프로젝트, 반영됐지만 운영 서버에 아직 없는 것(9절 — `c5be4e2` 뒤의 커밋)) | '문제와 개선' 탭 남10 · 남11 · 남15(에이전트가 알려 줌) | 코드로 확인 못 함 |
| shell 실행기의 원문 지시문 파일(`<실행 로그>.input.txt`, `IRIS_PROMPT_FILE`)은 명령이 도는 동안 있고, 명령이 끝나기 전에 엔진 프로세스가 죽으면 엔진이 다시 뜰 때까지 남는다(가리지 않은 지시문 — 작업 본문 · 리뷰 diff의 비밀값 포함) | `src/engine/runners/shell.ts`(쓰고 `finally`에서 `removePromptInput`), `src/engine/promptlog.ts` `promptInputPath`, `src/engine/engine.ts` `recover`(끊긴 실행의 파일을 지움), 작업 `t_nr7gmtp5` 리뷰 1 · 3회차 지적, 확인함 `ibx_s32z9s1c`, `README.md` "알려진 한계", '문제와 개선' 탭 남16 | 알려진 한계(사용자가 받아들임) |
| 작업자가 스스로 돌리는 시험은 같은 저장소 검증 차례(`verify_parallel`) 밖이라, 다른 작업의 검증과 겹쳐 돌 수 있다. 공통 지시문은 '고친 곳의 시험만, 전체는 끝에 한 번'이라고 이를 뿐이다. `96974a1` 뒤로는 저장소 동시 수 `repo_parallel`(기본 0 = 없음)로 같은 저장소의 단계 전체를 묶을 수 있다 — 켤지는 운영에서 정할 일 | `src/engine/engine.ts` `verifyWait`(927행 — 검증 단계 작업만 센다), `docs/tasks/_common.md` 시험 줄, 커밋 `c414948`, '문제와 개선' 탭 "2026-12-04 전체 점검" | 남음 |
| `verify_timeout`의 "작업자에게 돌려보내기"는 확인함 처리 코드에서 시도 횟수를 올리고 작업 단계로 보낸다 — 엔진의 `failAttempt`를 타지 않아 시도 상한에 닿았는지는 그 자리에서 다시 보지 않는다. 이 종류는 멈춤 감독의 자동 처리 대상이 아니다 | `src/core/tasks.ts` `resolveInbox`(`verify_timeout` · `fix`), `src/core/supervise.ts` `SUPERVISED_KINDS`, `docs/tasks/imp-02-verify-timeout.md` "알려진 것" | 알려진 한계(`96974a1` 뒤) |
| 걸음 상한: 실행 기록의 걸음 수는 끊을 때까지 받은 알림 수라 상한보다 조금 클 수 있다. native 작업자에서 상한 안에서 먼저 시작해 이미 돌고 있던 호출은 중단 신호로 중간에 끊기며, 그 전에 한 일은 남을 수 있다 | `docs/tasks/imp-03-step-limit.md` "구현한 쪽의 보고" · "검수 1회차 뒤", `src/agent/loop.ts` `runTool` | 알려진 한계(`96974a1` 뒤) |
| 겹침 판정은 보수적이고 늦게 알 수 있다: 글롭의 고정 접두만 견주므로 실제로는 겹치지 않는 작업도 기다릴 수 있다. 아직 지시서를 읽지 않은 시작 전 작업과의 겹침은 그 작업이 대기열 차례에 닿기 전에는 모른다. 이 기능 전에 검증에 들어간 작업은 바뀐 파일 목록이 없어 같은 파일 판정에서 빠진다. 바뀐 파일이 1,000개를 넘는 작업은 겹치는 것으로 본다. 이미 시작한 작업이 재작업으로 작업 단계에 돌아올 때는 영역으로 기다리지 않아 겹치는 작업과 같이 돌 수 있다(검수 권고를 반영하지 않고 남은 일로 둠) | `README.md` "알려진 한계" 첫 줄, `src/core/overlap.ts`, `docs/tasks/imp-12-overlap.md` | 알려진 한계(`96974a1` 뒤) |
| 저장소 정체(`repoKey`)는 경로별로 한 번 계산해 프로세스가 떠 있는 동안 기억한다 — 같은 경로가 나중에 다른 저장소가 되면 서버를 다시 띄워야 반영된다. 반영 차례는 한 엔진 프로세스 안의 것이라 데이터 홈이 다른 두 엔진이 같은 저장소에 반영하는 경우는 다루지 않고, 잠금 안에서 기준 끝을 다시 읽은 뒤 빨리감기 전의 짧은 사이에 엔진 밖에서 기준이 바뀌면 `merge_blocked`로 간다 | `src/core/parallel-limit.ts` `repoKey`, `src/engine/engine.ts` `mergeLane`, `docs/tasks/imp-11-parallel-limits.md` · `imp-13-merge-queue.md` | 알려진 한계(`96974a1` 뒤) |
| "같은 저장소"의 판정이 두 가지다: 검증 차례(`verify_parallel`)는 프로젝트 경로(`projects.path`)가 글자 그대로 같은 작업끼리, 반영 차례 · 저장소 동시 수 · 겹침은 git 공용 폴더의 실제 경로(`repoIdentity`)로 본다. 같은 저장소를 다른 경로(다른 worktree 등)로 등록한 두 프로젝트는 검증 차례를 나누지 않는다 | `src/engine/engine.ts` `verifyWait`(`p.path = ?`) · `mergeLane`, `src/core/parallel-limit.ts` `repoKey` | 남음(코드로 읽음 — `96974a1` 뒤 갈라짐) |
| 종류별 시도 수는 이 기능 전에 쓴 시도를 세지 않아 합이 시도 수보다 작을 수 있다. 웹 "내 차례" 카드에는 종류별 수를 넣지 않았다 | `README.md`(시도 횟수 줄), `docs/tasks/imp-10-limit-settings.md` | 알려진 한계(`96974a1` 뒤) |
| 이 아홉 기능(`96974a1..b7bf3dc`) 가운데 실제 CLI로 본 것(2026-12-06, 임시 데이터 홈 · 실제 작업자 Claude haiku, 작업 두 건이 작업 → 검증 → 리뷰 → 반영까지 통과): 큐 멈춤 · 재개, 고칠 영역이 겹치는 작업의 기다림, 프로젝트 동시 수 1, `iris wait`의 idle 끝남, `iris status`의 서 있는 것, `task show` · `task times`의 시간. **실제 CLI로 보지 않은 것**(자동 시험으로만): 걸음 상한 초과, 시간 초과뿐인 검증 실패, 실행 중 취소 확인, 같은 저장소 두 프로젝트의 같은 때 반영, 저장소 동시 수, 같은 파일을 바꾼 작업의 검증 앞 기다림. 웹 화면(프로젝트 · 설정의 새 칸, 작업 목록의 원인 줄, 큐 멈춤 표시)은 브라우저로 보지 않았다 | `docs/tasks/imp-*.md` 끝난 상태의 기준 | 일부 확인 · 나머지 확인 필요 |
| 처리자는 이름표일 뿐 신원 확인이 아니다. 이번 판에서 사용자 몫 요청(보호 경로 승인 · 예정 작업의 결정 등)은 에이전트 이름표로 닫지 못하게 됐고(`user_owned`), 에이전트 CLI 안에서는 `--as` 없이도 에이전트로 남는다. 그래도 에이전트가 `--as user`를 주거나, 표시 변수가 없는 셸에서 `--as`를 빼면 사용자로 남는다. 에이전트 몫 요청(반영 승인 · 검토 상한 등 — 기본 표)은 누구나 닫는다 | `src/core/inbox-owner.ts` `INBOX_OWNERS`, `src/core/decisions.ts` `inAgentShell`, `src/cli/main.ts` `noteActor`, `README.md` "알려진 한계" 첫 줄, 작업 t_cxavqgc9 · t_p4sv31g7 | 알려진 한계 |
| 앞 작업 리뷰 권고(이번 범위) 셋 — 코드에서 그대로임을 확인함: ① yolo 사건 알림의 위치(`meta.yolo_webhook_cursor` 등)를 보내기 전에 옮기므로, 보내기 직전에 꺼지거나 보내기가 실패하면 그 알림은 다시 나가지 않는다 ② `yoloUnlocks`가 분류 표(`INBOX_OWNERS`)에 없는 종류를 풀지 않는다(지시서 조건 밖. 실제 요청 경로에서 그런 종류가 생기는지는 확인 못 함) ③ 작업 · 대화의 `pending_inbox` 수가 에이전트 몫 · 알림까지 센다(삭제 확인 · 상태 판단에도 쓰임) | ① `src/core/yolo.ts` `takeYoloEvents`(트랜잭션 안에서 위치를 옮긴 뒤 돌려줌) → `src/engine/engine.ts` `yoloTick`(`void notify(…)`), 작업 t_c0kvdvvr ② `src/core/yolo.ts` `yoloUnlocks`(`!Object.hasOwn(INBOX_OWNERS, key)`), 작업 t_h55yz5zt ③ `src/core/tasks.ts` `listTasks` · `taskDetail`, `src/core/sessions.ts`(`pending_inbox`), 작업 t_re9yy5pe | 후속 검토 |
| 웹 화면을 실제로 띄워 확인하지 못한 범위: 큐 yolo 화면(t_ve6wj0rg), 몫 가르기 화면(t_re9yy5pe) 등 — 앞 작업 보고가 "웹 화면은 직접 확인하지 못했다"고 적음 | 앞 작업 리뷰 권고(t_re9yy5pe) | 확인 못 함 |
| Discord 단추의 메모 칸 목록(`needsNote`)이 코어의 메모 필수 목록(`optionNote`)보다 좁다 — `plan_decision`의 "결정 답하기"와 검토자 정할 일의 "한 번 더 고치기"는 Discord에서 메모 창 없이 바로 처리로 가므로 `resolveInbox`의 메모 검사에 걸려 거절된다(코드로 읽음, 실제 Discord로는 확인 못 함). `mail_letter`의 답장도 목록에 없다(그 뒤 동작은 확인 못 함) | `src/gateway/discord.ts` 254행 `needsNote`, `src/core/tasks.ts` `optionNote` · `inflateInbox`(697행) · `resolveInbox`(833 · 834행) | 확인 필요 |
| 대화 yolo의 판정 순서: 외부 동작과 보호 경로가 겹치는 명령은 코드가 외부 동작을 먼저 판정한다. 외부 동작의 "계속 허용"이 기억돼 있으면 보호 경로 쪽 승인 확인 없이 지나간다 | `src/agent/permissions.ts` `decide`, 지침 목록의 V-07 · V-09 지적 | 남음(문서는 이 순서대로 읽을 것) |

### 정식 버전 전에 되돌릴 것

| 무엇 | 근거 | 되돌리는 법 |
|---|---|---|
| yolo인 대화에서 Iris 데이터 홈을 막지 않는다(개발 중에만). 사용자 말(2026-12-05): "\"Iris 데이터 폴더는 yolo에서도 막는다\"는 요구를 개발 중에는 빼줘. 지금 현재는 괜찮을 것 같아. 정식버전이 되면 추가하자." | `src/agent/permissions.ts` `YOLO_ALLOWS_DATA_HOME = true`, 지시서 `docs/tasks/y3-yolo-data-home.md` | 상수를 `false`로(판정 · 시스템 프롬프트 줄 · `iris` 도움말이 따라 바뀐다). 웹 글(`web/src/chatYolo.ts` `KEEPS`, `web/src/pages/Chat.tsx` 대화 YOLO 설명)과 `README.md` 대화 yolo 칸은 손으로 되돌리고, 시험(`test/chat-yolo.test.ts` · `chat-yolo-cli.test.ts` · `chat-yolo-web.test.ts`의 개발 중 값 시험)을 고친다 |

드러난 문제 2(시간에 기대는 테스트)는 `t_c9evqva0`으로 고쳤다고 적혀 있지만, 어느 테스트를 어떻게 고쳤는지 코드로 따로 대조하지 않았다(확인 못 함).

### 고쳐져서 뺀 것 (코드로 확인)

| 문제 | 확인한 곳 |
|---|---|
| 1. 검증 단계에서 push 차단 장치 때문에 우편함 테스트 실패 | `test/helpers.ts` 머리 주석(물려받은 장치를 걷어 냄) |
| 3. 확인함에 "검증만 다시"가 없음 | `engine.ts` `baseline_broken`의 `reverify`, `tasks.ts` `resolveInbox` |
| 5 · 7. 리뷰 권고가 이어지지 않음 | `tasks.ts` `recentAdvisories`(다음 작업 지시에 최대 5개), `iris task advice` |
| 6. 승인이 연쇄로 다시 옴 | `engine.ts` `stageMerge` · `stageVerify`의 `approved_patches` · `approval_carried_sha` |
| 9. 큐 작업의 교훈 쓰임 기록이 없음 | `learning.ts` `recordTaskUses`(`engine.ts` `stageWork`) — 코드는 있다. 운영 DB에 실제로 쌓이는지는 확인 못 함(운영 홈을 읽지 않음) |
| 11. `security` 대리 스크립트가 Claude Code 로그인 읽기를 막음 | `guard.ts`의 "Claude Code" 예외 |
| 12. 자동 시작 서버의 node가 다른 것 | `main.ts` `serveCmd`가 자기 node 폴더를 PATH 맨 앞에 |
| 지침 목록의 학습 결함 세 가지(취소 정리가 작업 밖 교훈을 끔, 꺼진 교훈과 같은 글이 영구 누락, 복원이 무조건 active) | `tasks.ts` `cancelledTaskLessons`(`origin_task_id IS NOT NULL`), `learning.ts` `learnFromReview`(꺼진 교훈까지 찾음), `tasks.ts` `restoreIfCancelRetired`(`before`로 복원) |
| 10. 할 일의 여러 줄 메모가 한 줄로 보임 | 커밋 `52de8a0`: `web/src/pages/Todos.tsx`가 메모를 `Prose`(줄바꿈대로 나눠 그림, `web/src/pages/Inbox.tsx`)로 보인다 |
| 14 · 15. 요구가 서로 부딪혀 리뷰 회차를 늘려도 안 풀리는 멈춤 | `[정해야 함]` 결함은 회차와 상관없이 곧바로 확인함(`engine.ts` `DECISION_MARK`, 커밋 `3822f56`), 사용자가 정한 것을 검토 지시문에(`src/core/decisions.ts` `decisionsSection`, 커밋 `8a2f177`), 멈춤 감독(`src/core/supervise.ts`, 커밋 `7bc7cca`). 자세히는 '문제와 개선' 탭 고6 · 고7 · 고12 · 고15 |
| 앞 작업 리뷰 권고 셋: 연결 계정 화면의 "메일은 뒤 단계" 문구, `iris chat`의 일정 쓰기 승인에 "[a] 계속 허용"이 보임, CalDAV ctag 캐시 | 커밋 `52de8a0` · `7c9719d`(t_emqsj53k): `web/src/pages/Connections.tsx`에서 문구 없음, `src/cli/chat.ts` `ONE_SHOT_APPROVALS`(일정 쓰기 · 메일 보내기에는 "계속 허용"을 보이지 않음), `src/connect/caldav.ts` `ctagOf`(견주기 직전에 그 캘린더에 직접 물음) |
| 계획 단계 11(활용: 아침 요약 · 메일에서 할 일 제안 · 일정 충돌 알림) | 커밋 `8bf2460` · `5d27edf`, `src/connect/brief.ts` · `conflicts.ts` · `todo-suggest.ts` · `planner.ts`(5.5) |
| 진행 중이던 것: 로그인으로 연결 계정 추가, 대화 안에서 설정 바꾸기 | 로그인: 커밋 `b53abc0` · `d639dd8` · `811571a`(`src/connect/oauth.ts` `startSignin`, `quick-add.ts`, `web/src/pages/AddAccount.tsx`). 대화 설정: 커밋 `d51c448` · `929687d` · `3e5a8eb` · `efe6d98`(`src/core/session-settings.ts`, `src/core/chat-commands.ts`, `web/src/chatDraft.ts`)(5.2 · 5.5) |
| 바깥 CLI 큐 작업자의 교훈이 예산 없이 전부 실림 | 커밋 `0b9c2bd`: `src/core/learning.ts` `selectTaskLessons` · `TASK_LESSON_BUDGET = 3000`(규칙 먼저, 그다음 제목과 겹치는 것 · 최근 것), `src/engine/engine.ts` `stageWork`가 native가 아니면 이것으로 고름. native는 따로 `LESSON_BUDGET = 6000` |
| 확인함 요청을 누가 처리했는지 가를 수 없음(에이전트도 `user:cli`로 남음) | 처리자 셋(작업 t_p4sv31g7 · t_kqn7ber5 · t_keees0p2 · t_dq0azvhe · t_ztxbdega), 사용자 몫은 에이전트가 닫지 못함(t_cxavqgc9). 남은 한계는 위 "아직 유효"의 이름표 줄 |
| 검토자가 세운 "정할 일"을 정한 것 없이 "한 번 더 고치기" · 메모 없는 `task retry`로 넘길 수 있음 | 작업 t_jg89j5r0(커밋 `4fd8610`), 커밋 `6c0037a`: `src/core/tasks.ts` `resolveInbox`(`isReviewDecisionAsk`) · `retryTask` |
| 나뉜 작업을 `--after`로 가리킨 뒤 작업이 조각 반영 전에 시작됨 | 작업 t_e0016552(커밋 `4b43414` 등): `src/core/order.ts` `followsChain`. 손으로 건 `--then-briefs`도 `+` 없이 기다림(t_5q4dty04, 커밋 `8015951`) |
| agy 한도 새로고침: 실패 뒤 쿨다운 글이 "방금 한도를 읽었습니다", 웹 결과 배너가 단추에서 멂, CLI에서는 60초 쿨다운이 안 걸림 | 작업 t_hkwpmm7w(커밋 `6283c0b` · `8b74d1a`): `src/engine/runners/agy.ts` `cooldownMessage`(실패 뒤 글), `refreshAgyLimits`(DB의 가장 새 관측으로 프로세스 사이 쿨다운 — 성공한 관측만. 실패 뒤 쿨다운은 같은 프로세스 안에서만), `web/src/pages/Accounts.tsx`(배너를 표 바로 아래) |
| agy 한도 시험의 가짜 초기화 시각이 박혀 있어 실제 시계가 지나면 `npm test`가 떨어짐(기준 가지 실패) | 작업 t_ge7xxyry(커밋 `8648ae4`): 시험만 고침(`test/agy-limits.test.ts`) |
| 대화 CLI의 작은 결함 셋: 403 안내 글에 `/model` 빠짐, `iris chat` 파이프 입력의 `/명령`이 실행기로 넘어감, `--resume` 첫 줄 "마지막 답"이 JSON 그대로 | 작업 t_gpwwd6p1(커밋 `32a361a`): `src/cli/chat.ts`, `src/server/server.ts` |
| 모델이 빈 대화의 머리줄에 "null"이 찍힘 | 작업 t_sv9v0cs9(커밋 `4872cd6`): `src/cli/main.ts` `sessionCmd`(`d.model \|\| '기본 모델'`), `web/src/chatSettings.ts` · `web/src/pages/Chat.tsx` |
| 예정 작업 · 보통 작업의 글: 상태 사유에 처리자 원문(`user:cli`)이 보임, `task show`의 "결정 필요" 두 번 · "시도: 0", 예정 작업에 `task say`를 CLI는 받고 웹은 안 받음, 도움말에 `task after` 빠짐, 에이전트가 한 `task add` · `task after`가 사용자로 기록됨 | 작업 t_nn7pepkr(커밋 `ec522f7`) · t_0s5j5b9q(`996faf6`) · t_keees0p2(`6f25567`) · t_a0jzdzfq(`00b89cf`): `src/core/tasks.ts`, `src/cli/main.ts`, `web/src/pages/Tasks.tsx` |
| 시간 초과뿐인 검증 실패가 작업자에게 돌아가 시도 횟수를 씀 · 시도 상한 하나를 여러 실패 종류가 함께 써서 종류별로 셀 수 없음 · 흔들림 의심 재실행(커밋당 한 번)과 리뷰 판정 실패에서 멈추는 차례(두 번째)가 코드에 박혀 있음 | 커밋 `6e6d1bb`(t_21jy97rg): 검증만 다시 · 확인함 `verify_timeout`. 커밋 `3bad5a3`(t_nj7jvy2r): 설정 `verify_retry_max` · `review_parse_retries` · `verify_timeout_ask_at`, `src/core/attempt-kinds.ts`. 시도 상한 하나를 함께 쓰는 판정 자체는 그대로(종류별 상한 없음) |
| 작업 단계에 걸음 상한이 없음(150걸음을 넘으면 `run.long`만) | 커밋 `f0ba254`(t_5gwsg89q): 프로젝트 `max_steps`(기본 250), 이벤트 `run.step_limit`, 실패 분류 `step_limit`. `run.long`은 알림으로 그대로 |
| 반영 차례가 프로젝트마다라 같은 저장소 · 같은 기준 브랜치를 쓰는 두 프로젝트(`planner` · `planner-cx`)가 같은 순간 반영하면 늦은 쪽이 `merge_blocked`로 갈 수 있음 | 커밋 `0a068d5`(t_4kvz1ey4): `src/engine/engine.ts` `mergeLane`(git 공용 폴더 + 기준 브랜치), 잠금 안의 `requeueIfBaseMoved` |
| 실행 중인 작업을 `task cancel`이 묻지 않고 취소함 | 커밋 `db2b318`(t_8b9yfswf): `src/core/tasks.ts` `cancelTask`의 `needs_confirm` |
| 큐를 지켜보는 감시 루프 · 큐 멈춤이 Iris 밖에 있었음, 작업이 왜 서 있는지 앞 작업을 손으로 따라가야 했음 | 커밋 `36e4246`(t_v7mkx2dk) `iris wait` · `iris queue`, 커밋 `bbb5ce6`(t_9kctr4fc) 뿌리 원인 · 상태별 시간 |
| 동시 수 상한이 전역 하나뿐 · 같은 파일을 고치는 작업을 엔진이 떼어 놓지 않음(에이전트가 `--after`로 손으로 세움) | 커밋 `d89a797`(t_w10mmrjh) `parallel` · `repo_parallel`, 커밋 `b7bf3dc`(t_jjq7ms8c) 고칠 영역 · 같은 파일 겹침 |
| 대화가 도는 동안 설정 줄의 "바꿀 수 없는 까닭"이 칸마다 붙어 390폭에서 글이 세로로 깨짐 | 작업 t_wdetmn36(커밋 `ab5a737`): `web/src/chatSettings.ts`, `web/src/pages/Chat.tsx`(줄 아래 한 번) |

---

<a id="first-changes"></a>
## 12. 처음 고칠 때 읽는 순서

모든 경우에 공통: 먼저 테스트를 쓰고 실패를 본 뒤 고친다. 끝나면 `npm run typecheck` · `npm test`(웹을 고쳤으면 `npm run build:web`). README의 기능 · 명령 표도 고친다(`docs/tasks/_common.md`). 손으로 돌릴 때는 `IRIS_HOME=<임시 폴더>`와 4747이 아닌 포트.

### 새 CLI 명령

1. `src/cli/main.ts` — `main()`의 분기(어느 파일의 무슨 함수로 갈지)와 도움말 문자열.
2. 명령 파일(`src/cli/<묶음>.ts`): 기존 `xxxCmd(db, a)` 모양을 따른다. 출력은 `out(a, 데이터, 사람용 출력)`(`--json` 처리), 오류는 `IrisError`.
3. 실제 동작은 `src/core/`(또는 `src/connect/`)의 함수로 — CLI · API · 대화 도구가 같은 함수를 쓰게. 상태를 바꾸면 `emit()`으로 이벤트를 남긴다. 행위자 문자열은 `user:cli`(`main.ts`의 `ACTOR`). 에이전트가 부를 수 있는 처리 · 글이면 `noteActor(a)`로 처리자를 정한다(`--as` · `IRIS_ACTOR` · 에이전트 CLI 안 — 8절). 사용자만 할 수 있는 것이면 코어 함수에서 처리자를 검사한다(본보기: `src/core/yolo.ts` `assertUserSetsYolo`, `src/core/settings.ts` `checkInboxOwner`). 큐 yolo 머리 한 줄이 필요하면 `yoloHead(db)`.
4. 도움말 문자열의 줄과 README 명령 표를 함께 고친다. 도움말에 `--as`를 받는 명령 목록(확인함 묶음 아래)도 있다.
5. 테스트: 비슷한 명령의 테스트(예: `test/todos.test.ts`의 CLI 부분, 처리자는 `test/resolver.test.ts`).

### 새 API와 화면

1. 코어 함수(`src/core/` 또는 `src/connect/`).
2. `src/server/server.ts` `createApp` 안에 `route('GET', '/api/…/:id', ({ params, query, body }) => …)`를 더한다(`params`는 배열 — `params[0]`). 인증 · Origin · JSON 검사는 앞에서 저절로 된다. 행위자는 `user:web`.
3. 테스트: `test/server.test.ts`의 서버 띄우기 모양.
4. `web/src/api.ts`의 `api()` · `useData()`로 부른다. 실시간이 필요하면 서버 쪽이 `emit()`만 하면 `/api/stream`이 화면을 다시 읽게 한다.
5. `web/src/pages/<화면>.tsx` — `ui.tsx`의 `Page`와 Astryx 부품으로(기존 화면 짜임 · 부품을 따르고 날것의 `<div>` · 직접 쓴 색 · px 값을 새로 들이지 않는다 — `_common.md`, `web/AGENTS.md`).
6. `web/src/App.tsx` — 메뉴 항목(`SideNavItem`)과 `page === '…'` 분기. 설정 항목이면 `web/src/settingsNav.ts`의 `SETTINGS_GROUPS`와 `App.tsx`의 `SETTINGS_ICONS` · 모달 안 `item === '…'` 분기.

### 새 에이전트 도구

1. `src/agent/harness-tools.ts` — 도구 스키마 · 설명 · 동작 종류, `HARNESS_TOOLS` 목록.
2. 실제 동작: `src/agent/harness-ops.ts`(또는 `src/connect/agent-*.ts`). native와 CLI가 같은 함수를 쓰게 한다.
3. native 연결: `src/agent/loop.ts`의 도구 훅(맨 위 대화 · 작업 세션에만 주는 조건, 메일 읽은 실행 금지 같은 거름).
4. CLI 연결: `src/agent/cli-approve.ts`의 `IRIS_CLI_TOOLS`와 `runIrisTool` 분기(Claude Code의 `--allowedTools`는 `irisCliToolNames()`가 이 목록으로 만든다). 결과 길이 상한을 둘 때 자료 봉투가 잘리지 않게(메일의 `wrapMailData` 참고).
5. `src/agent/toolset.ts` `FEATURE_OF`(기능 사용 집계), `src/agent/system.ts`(언제 쓰는지 안내).
6. 승인: 일반 도구면 동작 종류로 `decide()`가 판정. 도메인 규칙이 있으면 `calendarWriteRule`처럼 한 함수에 모으고 표로 시험한다(`test/agent-calendar.test.ts`).
7. 테스트: `test/agent.test.ts`(대본 공급자), `test/cli-chat.test.ts`(대역 CLI).

### 새 확인함 종류

1. 만들기: `addInbox(db, {kind, title, body, options: [{id, label, effect}], dedupe_key, payload, …}, actor)`(`src/core/tasks.ts`). 작업을 멈추게 하는 것이면 `askUser()`(작업이 `needs_user`가 된다). 본문은 공용 보고 형식으로 쓴다 — 엔진이 올리는 것은 `src/engine/ask-body.ts` `askBody`(첫 줄 "무엇을 정해 주세요 — 고를 수 있는 것"), 시험은 `test/ask-body.test.ts`.
1-1. **몫 정하기**: `src/core/inbox-owner.ts` `INBOX_OWNERS`에 종류 → 몫(`U` 사용자 · `A` 에이전트 · `N` 알림)과 까닭 한 줄을 더한다. 표에 없으면 사용자 몫으로 친다(`UNCLASSIFIED`). 몫이 처리 규칙(에이전트가 닫을 수 있는지) · 확인함 갈라 보이기 · 알림(사용자 몫 · 알림만 바로)을 모두 정한다. 밖으로 나가는 것 · 사용자가 직접 해야 끝나는 것이면 `YOLO_EXEMPT_GROUPS`에도 넣는다(`YOLO_EXEMPT`는 거기서 만든다)(넣지 않은 사용자 몫은 큐 yolo 동안 에이전트가 닫을 수 있다). 사용자가 덮어써도 되는 종류인지는 `OVERRIDABLE_KINDS`.
2. 답의 효과: 작업에 묶인 것은 `resolveInbox()`의 분기에, 묶이지 않은 것은 `src/core/effects.ts` `applyInboxEffect()`의 `case`에. **이름을 `mail_`로 시작하면 우편함 처리기로 먼저 간다**(5.3절 주의). 효과 함수에서 예외를 던지면 답 자체가 취소된다(같은 트랜잭션).
3. 메모가 꼭 필요한 선택지면 `resolveInbox`의 종류별 검사(`src/core/tasks.ts` 826 ~ 834행 — `user_question` · `plan_decision` · 검토자 정할 일)에 더하고, 화면 · CLI에 "필수"로 보이게 `optionNote`에 `note_required: true`를 단다(`optionNote`는 보이는 값이고 거절은 하지 않는다). Discord의 `needsNote`(`src/gateway/discord.ts`)는 따로 적힌 목록이라 거기에도 더한다 — 지금은 `user_question/answer`와 `lesson_guard/guard`만 있고, `optionNote`의 `plan_decision/answer` · `mail_letter/reply`와 검토자 정할 일의 `another_round`는 빠져 있다(11절).
4. 웹은 선택지를 그대로 단추로 그리므로(`web/src/pages/Inbox.tsx` `InboxActions`) 보통 고칠 것이 없다.
5. 테스트: 비슷한 종류의 테스트(예: `test/learning-queue.test.ts`, `test/mail-send.test.ts`).

### DB 칸 추가

1. `src/core/db.ts` `MIGRATIONS` 맨 끝에 `ALTER TABLE … ADD COLUMN …`(4절).
2. 그 표를 쓰는 모듈의 `INSERT` · `UPDATE`. 특히 `src/core/config.ts`의 `updateAccount` · `updateProfile` · `updateProject`는 `UPDATE`의 칸 목록을 손으로 적어 두었으므로 거기에 더해야 저장된다. JSON 칸이면 `inflate…` 함수(`inflateProject` 등)도.
3. 입력 통로: CLI 플래그(`src/cli/main.ts`의 `…Input` 함수), API 본문, 웹 폼.
4. 비밀값은 DB 칸으로 두지 않는다 — 보관소(`src/connect/secrets.ts`)로.
5. 테스트: 새 홈에서 열어 마이그레이션이 적용되는지, 기존 행의 기본값.

---

<a id="doc-code-diff"></a>
## 13. 문서와 코드가 다른 곳

찾은 것만 적는다. 어느 쪽도 고치지 않았다(이 작업은 두 파일만 만든다).

| 문서(또는 화면 · 주석) | 문서가 하는 말 | 코드 |
|---|---|---|
| CLI 도움말(`src/cli/main.ts`) | `project set`에 `--description` · `--auto-review` | 이 둘은 프로필 입력(`profileInput`)에서만 읽는다. `project set`에 주면 무시된다. 프로필 도움말에는 빠져 있다 |
| CLI 도움말 | `iris mailbox`에 `set`이 없다 | `src/cli/more.ts` `mailboxCmd`에 `set [--auto] [--roster] [--send]`가 있다 |
| CLI 도움말 | `iris serve`에 `--port`만 | `--host` · `--token` · `--no-engine`, 환경 변수 `IRIS_PORT` · `IRIS_TOKEN`도 받는다(`serveCmd`) |
| `iris connect add` 오류 문구 | `--preset naver\|gmail\|custom` | 도움말 · 코드는 `fake`도 받는다(`src/cli/connect.ts`) |
| `docs/planner-plan.md` 3절 표 | 5b(OAuth) 상태 칸이 비어 있다 | 기준 브랜치에 5b 커밋들(`878d923` 등)과 `src/connect/oauth.ts`가 들어 있다. 실제 Google 계정 확인은 없다 |
| `docs/planner-plan.md` 6절 | 첫 줄 "프로젝트 `planner` … 반영은 승인" | 같은 절 뒤쪽과 에이전트 설명은 "자동 반영"(모음 브랜치). 운영 DB를 읽지 않아 지금 값은 확인 못 함 |
| `docs/DESIGN.md` 1.1 표 | "브라우저 · 이미지 분석 · MCP는 없다" | 외부 도구 서버(MCP)가 있다(`src/agent/mcp.ts`, 표 `mcp_servers`), 이미지 입력도 있다(`src/core/attachments.ts`) |
| `docs/DESIGN.md` 1절 | "Iris는 키나 토큰을 저장하지 않는다" | AI 계정에 대해서는 그대로다. 연결 계정의 앱 비밀번호 · OAuth 갱신 토큰 · client secret은 Iris가 키체인 보관소에 둔다(`src/connect/secrets.ts`). DB에는 없다 |
| `docs/DESIGN.md` 1.1 표 "메시징 게이트웨이" | "Discord만" | 비서 우편함(`src/gateway/mailbox.ts`)도 있다 |
| 웹 `web/src/pages/Connections.tsx` 메일 스위치 설명 | "메일 읽기 · 보내기는 뒤 단계에서 붙습니다" | 메일 읽기 · 보내기가 이미 있다(`src/connect/mail.ts`, `mail-drafts.ts`, `/api/mail*`) |
| 웹 `web/src/App.tsx` 로그인 안내 | "서버를 시작할 때 지정한 토큰을 넣으세요" | 토큰은 `access-token` 파일에서도 온다(`serveCmd`) |
| 웹 `web/src/pages/Others.tsx` 예약 실행 화면 | 제목은 "예약 실행", 단추 · 빈 상태는 "일정 추가" · "일정이 없습니다" | 같은 것(`schedules`)이다. "일정"은 캘린더 화면과 겹친다 |
| 코드 주석 `src/connect/accounts.ts` 머리 | "메일은 뒤 단계" | 메일이 있다 |
| 코드 주석 `src/cli/calendar.ts` · `src/connect/calendar.ts` 머리 | 동기화 대상 = "CalDAV(앱 비밀번호) 계정과 fake" | OAuth CalDAV 계정도 동기화한다(`calendar.ts` `defaultAdapters` → `oauthTokens`) |
| 코드 주석 `src/agent/permissions.ts` `decide`의 yolo 갈래 | "보호 경로를 먼저 본다" | 바로 아래 코드는 외부 동작(`external`)을 먼저 판정하고 그다음 보호 경로를 본다(11절) |
| CLI 도움말 · README | `iris settings`의 `--inbox-owner`는 "사용자만 바꾼다" | 다른 `settings` 옵션은 처리자를 보지 않고 `user:cli`로 바꾼다 — 처리자 검사는 `--inbox-owner`를 줄 때만(`src/cli/main.ts` 1506행 근처, `io === undefined ? ACTOR : noteActor(a)`) |
| 지시서(이 작업) | 확인함의 묶이지 않은 요청 = `src/core/effects.ts` | 맞다. 다만 `tool_approval` · `user_question` · `calendar_login` · `mail_login`은 `effects.ts`에 효과가 없고(앞 둘은 기다리던 루프가 답을 읽는다), `account_auth`는 `effects.ts`보다 앞에서 `resolveInbox`가 직접 처리한다 |

---

<a id="working-rules"></a>
## 14. 작업 기준과 그 까닭

> 이 절은 2026-12-03에 더했다. 기준의 번호 · 문구 · 까닭과 사건 기록은 에이전트가 쓴 `docs/working-rules.md`에서 줄이지 않고 그대로 옮겼다. 바뀌면 그 문서가 맞다. 이번 판은 `913153e`의 그 문서와 맞췄다(`11dd424` 뒤 그 문서를 고친 커밋: `a2f41c6` O-12 · 4절 한 줄, `622a409` V-08 좁히기 · V-09 · 사건 13).

### 이 문서는

- **무엇**: Iris로 개발 작업을 돌릴 때 작업자 · 검토자 · 지시서를 쓰는 쪽 · 에이전트 쪽이 지키는 기준과, 그 문구가 왜 들어갔는지를 한곳에 모은 문서(`docs/working-rules.md` 머리말). 1절은 기준, 2절은 기준을 고치는 법, 3절은 사건 기록, 4절은 개선 후보다.
- **어디에 실리나**: 그 문서는 "1절(기준)은 Iris가 작업 · 검토 지시문에 실어 보낸다", "3절(사건 기록)은 사람이 읽는 것이다. 지시문에 실리지 않는다"고 적는다. 지금 실제로 어떻게 실리는지는 아래 "지금 적용되는 방식".
- **누가 언제 고치나**(그 문서 2절): 문제가 생기면 고친다. 문서에 고치는 사람을 정해 두지는 않았다. 지금 문구는 에이전트가 썼다 — 에이전트가 알려 줌.

1. 문제가 생기면 3절에 사건을 더한다(언제, 어느 작업, 무엇을 만들다, 무슨 일, 어떻게 풀었나).
2. 같은 일이 다시 나지 않게 할 문구를 1절의 맞는 묶음에 더한다. 문구는 한두 문장, "왜"는 한 줄에 사건 번호.
3. 글로 일러도 되풀이되면 검사(테스트 · 검증 명령)로 바꾼다 — Iris 확인함의 "가드" 제안이 이 길이다.
4. 맞지 않게 된 기준은 지우지 않고 "뺌(날짜 · 까닭)"으로 남긴다.

기준 번호(V-01 등)는 바꾸지 않는다. 빼는 기준은 지우지 말고 "뺌(날짜 · 까닭)"으로 남긴다(그 문서 머리말).

### 기준 — 검토자

| 번호 | 문구 | 왜 |
|---|---|---|
| V-01 | **경계 안에서 재현되는 것만 막는다.** Iris의 경계는 앱 수준이다(실수를 막는 장치이지 OS 격리가 아니다). 실제 통로 — 사용자의 조작, API 요청, 에이전트의 도구 호출과 출력, 바깥에서 들어온 자료(메일 · 일정 · 웹 · 파일) — 로 일어나는 문제만 막는 결함이다. 같은 프로세스 안에서 내부 함수를 직접 부르거나 DB 파일을 직접 고칠 수 있는 코드를 가정한 공격은 범위 밖이고 권고로 낸다. | 그런 코드는 어떤 장치도 지어낼 수 있어서, 막으려 하면 장치만 쌓이고 검토가 끝나지 않는다(사건 5). |
| V-02 | **재현 조건을 한 문장으로 적는다.** "어떤 입력 · 조작 → 어떤 잘못된 결과"를 적지 못하면 권고다. 드문 환경 차이나 "더 정확할 수 있다"는 권고다. | 진단 도구 하나에 가정적인 실패가 회차마다 새로 나와 세 번 멈췄다(사건 4). |
| V-03 | **지시서가 요구한 범위 안에서만 막는다.** 지시서에 없는 요구를 넓혀 읽어 막지 않는다. 넓혀야 한다고 보면 권고로 내고 "지시서가 범위를 밝히지 않음"이라고 적는다. | "갱신은 한 번만"을 프로세스 사이까지 넓혀 읽은 지적이 다른 요구와 부딪혀 멈췄다(사건 2). |
| V-04 | **해결 조건을 함께 적고, 정할 일은 정할 일로 표시한다.** "무엇이 되면 해결인가"를 결함 설명에 넣는다. 지시서의 다른 요구와 부딪히는 지적이면 설명 맨 앞에 "[정해야 함]"을 붙인다. | 요구끼리 부딪힌 멈춤은 작업자가 고칠 일이 아니라 사람이 정할 일이라, 회차를 늘려도 풀리지 않는다(사건 2). |
| V-05 | **1회차에 전체를 본다.** 2회차부터 새 막는 결함은 이번 수정으로 새로 생긴 것이거나 비밀값 유출 · 데이터 손실 · 사용자 승인 없는 외부 동작 · 권한이 넓어짐일 때만 낸다. 처음부터 있던 것을 뒤늦게 찾았으면 권고로 낸다. | 회차마다 다른 결함이 하나씩 나오면 상한(3회)에 걸려 사람을 부른다. 세 작업에서 되풀이됐다(사건 2 · 4 · 5 · 8). |
| V-06 | **과한 장치도 지적한다.** 지적을 맞추려고 지시서에 없는 장치(새 통로, 증표, 프로세스 사이 통신 등)를 더했으면 권고로 적는다. 지시서나 사용자 메모가 "만들지 말라"고 한 것을 만들었으면 막는 결함이다. | 지시서에 없는 프로세스 사이 통로가 만들어졌는데 검토를 통과했다(사건 3). |
| V-07 | **문서 · 계획 작업은 코드처럼 공격 검토하지 않는다.** 막는 결함은 코드 · 사실과 다름, 지시서 요구 빠짐, 단계가 실행될 수 없음뿐이다. | 계획 문서에 공격 가정이 회차마다 깊어져 막는 결함이 9건 나왔다(사건 5). |
| V-08 | **언제나 막는 것.** 비밀값이 DB · 로그 · 명령 인자 · 에이전트에게 가는 글에 들어감, 사용자 승인 없이 밖으로 나가는 동작(메일 보내기 · 초대 · push), 데이터 손실, 테스트를 지우거나 느슨하게 함. | 기준을 좁히더라도 이것들은 좁히지 않는다는 것을 분명히 하려는 것이다. |
| V-09 | **요청과 다르게 동작하면 막는다.** 요청은 지시서와 "사용자가 정한 것"이다. 막을 때는 어긴 요구 문장을 거기서 인용해 적는다. 인용할 요구가 없으면 V-03에 따라 권고다. | 이 항목이 V-08 끝에 있어 막는 지적이 거의 다 V-08로 적혔고, 번호만 봐서는 비밀값 유출인지 기능이 지시서와 다른 것인지 알 수 없었다(사건 13). |

### 기준 — 작업자

| 번호 | 문구 | 왜 |
|---|---|---|
| W-01 | **검토 지적이 지시서의 다른 요구와 부딪히면 장치를 더해 둘 다 맞추려 하지 않는다.** 지시서 쪽을 지키고, 부딪힌다는 것과 무엇을 정해야 하는지를 보고 맨 앞에 적는다. | 두 요구를 다 맞추려다 토큰을 저장하는 길, 프로세스 사이 통로가 차례로 생겼다(사건 2 · 3). |
| W-02 | **사용자 메모가 "만들지 말라"고 한 것은 다른 모양으로도 만들지 않는다.** 만들어야 한다고 판단하면 만들지 말고 까닭을 보고에 적는다. | 메모와 다르게 만들어진 것은 사용자가 모르는 채 반영된다. 사건 3이 그 본보기로 적혀 있었으나, 그때는 메모가 작업자에게 전달되지 않았다는 것이 뒤에 확인됐다(사건 10). 기준은 그대로 둔다. |
| W-03 | **지시서에 없는 새 통로(네트워크 · 소켓 · 파일 · 프로세스 사이 통신)를 열지 않는다.** 필요하면 보고에 제안으로 적는다. | 비밀값이 지나는 길이 늘수록 지켜야 할 곳이 는다(사건 3). |
| W-04 | **엔진 · 작업자 실행 환경(`src/engine/`)을 고쳤으면 보고에 "실제 CLI로 확인 필요"를 적는다.** 가짜 작업자 테스트 통과만으로 끝났다고 쓰지 않는다. | 가짜 작업자 테스트는 통과했는데 실제 Claude Code의 로그인 읽기를 막아 모든 작업이 1초 만에 실패했다(사건 1). |
| W-05 | **시간에 기대는 테스트를 쓰지 않는다.** 고정된 기다림으로 순서를 맞추지 않고, 상태가 될 때까지 기다린다. | 여러 작업의 검증이 동시에 돌면 느려져 그런 테스트가 흔들린다(사건 7). |
| W-06 | **같은 지적이 모양을 바꿔 다시 오면 장치를 하나 더 얹지 않는다.** 지금까지 쌓은 장치 전체가 그 기능에 견줘 지나친지 먼저 보고, 지나치면 줄인 설계를 보고 맨 앞에 제안한다. | 승인 방식 하나 바꾸는 기능의 계획에 새 표 · 프로세스 목록 읽기 · 자손 찾기가 회차마다 하나씩 쌓였고, 마지막 지적은 그 장치 자체의 결함이었다(사건 8). |

### 기준 — 지시서를 쓰는 쪽

| 번호 | 문구 | 왜 |
|---|---|---|
| B-01 | **요구의 범위를 적는다.** "한 프로세스 안에서", "이 통로로는"처럼. 범위가 없으면 검토자가 넓혀 읽는다. | 사건 2. |
| B-02 | **무엇을 막고 무엇은 범위 밖인지 적는다.** 권한 · 보안이 걸린 작업이면 "지켜야 하는 통로"와 "범위 밖으로 두는 위협"을 한 절로 쓴다. | 사건 5. |
| B-03 | **"하지 않을 것" 절을 둔다.** | 작업자는 좋은 뜻으로 범위를 넓힌다(사건 3). |
| B-04 | **요구사항은 원문을 읽게 하고, 줄인 것이 있으면 무엇을 왜 뺐는지 보고하게 한다.** | 요약만 보고 만든 기능이 사용자가 말한 것과 달랐다(2026-12-02 사용자 지적). |
| B-05 | **한 작업은 한 가지 일로 자른다.** 한 번에 만들고 검토할 수 있는 크기(대략 파일 10개 안쪽). | 큰 변경은 검토 회차가 늘고 멈춘다. |
| B-06 | **사용자가 정한 것은 지시서 · 계획 문서 안에 "정한 것"으로 적는다.** 날짜와 함께, 물은 것과 사용자가 답한 말 그대로. 에이전트가 정한 범위는 "지시서를 쓴 쪽이 정한 범위"로 따로 적는다. | 정한 것이 작업자에게만 가서 검토자가 같은 지적을 되풀이했고(사건 8), 지시서 밖으로 전한 사용자 결정은 작업자도 검토자도 누구의 말인지 확인하지 못해 계획에서 지워졌다(사건 11). 2026-12-03 저녁부터 사용자의 추가 지시와 확인함 메모가 검토 지시문에도 실리지만, 그래도 지시서에 적는다. |

### 기준 — 에이전트 쪽

원문의 묶음 제목은 `### 운영하는 쪽`이다. 코드가 이 글자로 묶음을 찾아 감독 지시문에 싣는다(`src/engine/rules.ts` 27행 `GROUP_HEADINGS`) — 원문 제목을 바꾸면 그 묶음이 빠진다.

| 번호 | 문구 | 왜 |
|---|---|---|
| O-01 | **검토 상한에서 멈추면 먼저 "고칠 일"인지 "정할 일"인지 가른다.** 정할 일이면 결정을 메모에 적어 돌려보낸다. 회차만 늘리지 않는다. | 사건 2. |
| O-02 | **같은 작업이 상한에 두 번 걸리면 작업이 아니라 기준 · 지시서를 고친다.** | 사건 4 · 5. |
| O-03 | **"이대로 반영"(남은 막는 결함을 받아들임)은 사용자만 고른다.** | 검토를 넘기는 것은 사용자의 결정이다. |
| O-04 | **엔진 · 작업자 실행 환경을 바꾼 변경은 반영 전에 실제 CLI 작업 한 건을 새 코드로 돌려 본다.** | 사건 1. |
| O-05 | **멈춤을 감시한다.** 결정 대기 · 계정 한도가 생기면 바로 알 수 있게 해 둔다. | 결정 대기가 한 시간 동안 아무도 모르게 서 있었다(사건 6). |
| O-06 | **보고에는 작업 맥락을 먼저 적는다.** 어느 프로젝트 → 어느 작업 → 그 작업이 만드는 기능 → 어느 부분에서 무엇이 문제였는지. | 구현 낱말만 적힌 보고는 무슨 일인지 알 수 없다(2026-12-03 사용자 지적). |
| O-07 | **같은 지적이 모양만 바꿔 세 번째 나오면 결함을 고치게 하지 않고 설계를 줄인다.** 무엇을 만들지 않을지를 결정으로 적어 돌려보낸다. | 결함 하나씩 고치게 돌려보내는 동안 장치가 쌓였다(사건 8). |
| O-08 | **검증이 실패하면 고치게 하기 전에 같은 커밋이 통과한 기록이 있는지 본다.** 있으면 코드가 아니라 부하다 — 검증만 다시 돌린다. | 같은 커밋이 2분 전에는 모두 통과했는데, 작업 넷의 검증이 겹치자 떨어졌다(사건 9). |
| O-09 | **에이전트 쪽이 손으로 한 조치는 사건으로 적고, 되풀이될 일이면 Iris가 스스로 하도록 작업으로 올린다.** | 밖에서 지켜보며 판단하는 쪽이 늘 있어야 돌아가는 구조는 안 된다(2026-12-03 사용자 지적, 사건 6 · 8 · 9). |
| O-10 | **결정 · 지시를 보낸 뒤에는 그것이 작업 지시문에 실제로 실렸는지 확인한다.** "처리했습니다"는 전달의 증거가 아니다. 작업자가 결정과 다르게 했으면 작업자를 탓하기 전에 전달 경로부터 본다. | 하루 동안 적은 메모 일곱 건이 한 번도 작업자에게 가지 않았는데, 전달된 줄 알고 원인을 작업자 · 검토자에게서만 찾았다(사건 10). |
| O-11 | **작업이 검증 · 검토 단계에 있을 때 기준 브랜치에 손으로 커밋을 더하지 않는다.** 꼭 더해야 하면 도는 작업이 없을 때 하거나, 작업으로 올려 큐를 거치게 한다. | 검토 도중 기준에 더한 문서 커밋 때문에 검토자가 "작업이 파일 14개를 지웠다"고 잘못 막았고, 작업자는 그 파일을 자기 브랜치에 복사해 넣었다(사건 12). |
| O-12 | **에이전트의 판단을 사용자 결정으로 적지 않는다.** 사용자에게 물어 답을 받은 것만 사용자 결정이다. 에이전트는 확인 요청 처리 · 추가 지시를 에이전트로 남긴다 — `--as user`를 쓰지 않고, 에이전트 CLI 밖에서 부를 때는 `--as agent`를 붙인다. 사용자가 말로 정한 것을 대신 넣을 때는 `--on-behalf "<사용자 말 원문>"`을 붙인다. 메모 맨 앞의 "[에이전트]"도 계속 붙인다. | 에이전트가 자기 판단을 "사용자 쪽 결정"이라고 적어 보냈고, 그것이 계획 문서에 사용자 결정으로 옮겨져 검토자가 막았다(사건 11). 에이전트가 처리한 확인 요청이 사용자 처리로 남아 사람이 한 것과 가를 수 없었다(2026-12-04). |

### 사건 기록

그 문서 3절 그대로. 위 표의 "사건 N"이 이 번호다.

| 번호 | 언제 | 어느 작업(무엇을 만들다) | 무슨 일이 있었나 | 어떻게 풀었나 | 나온 기준 |
|---|---|---|---|---|---|
| 1 | 2026-12-03 09:48 | planner 3단계 "연결 계정"(캘린더 · 메일 계정과 비밀값 보관). 그 안의 "작업자가 키체인을 읽지 못하게 하는 장치" | 작업자용 `security` 대리 스크립트가 Claude Code 자신의 로그인 읽기까지 막았다. 가짜 작업자 테스트는 통과했고, 반영 뒤 첫 실제 작업이 "Not logged in"으로 1초 만에 실패했다 | 서비스 이름이 "Claude Code"로 시작하는 읽기만 지나가게 고쳤다(`02efec9`) | W-04, O-04 |
| 2 | 2026-12-03 10:33 · 10:56 | planner 5b단계 "Google 로그인으로 캘린더 · 메일 붙이기"(`t_75h5grw6`, 검토 Codex). 그 안의 "접근 토큰 자동 갱신" | 지시서의 "갱신은 한 번만"이 한 프로세스 안인지 적혀 있지 않았다. 검토자가 프로세스 사이까지 요구했고, 작업자가 접근 토큰을 보관소에 써서 맞추자 "접근 토큰은 메모리에만"이라는 다른 요구에 걸렸다. 검토 상한에 두 번 멈췄다 | 사람이 정해 메모로 적었다(접근 토큰은 메모리에만, 갱신 합치기는 한 프로세스 안에서만). 그러나 그 메모는 작업자에게 전달되지 않았다(사건 10). 작업자는 검토 지적만 보고 사건 3의 장치로 두 요구를 함께 맞췄다 | V-03, V-04, V-05, W-01, B-01, O-01 |
| 3 | 2026-12-03 12:17 | 같은 5b단계, 같은 "접근 토큰 자동 갱신" | "프로세스 사이에서 갱신을 합치는 장치는 만들지 않는다"는 메모를 적었으나 작업자에게 전달되지 않았다(사건 10). 작업자는 메모를 모르는 채, 접근 토큰을 로컬 소켓으로 다른 프로세스에 건네는 장치(약 180줄)를 만들어 검토 지적을 맞췄고 검토를 통과해 반영됐다. 버그는 아니다 | 그대로 반영돼 있다. 걷어 낼지는 사용자가 한꺼번에 볼 때 정한다 | V-06, W-01, W-03, B-03 |
| 4 | 2026-12-03 12:39 · 12:54 · 14:39 | planner 개선 "실제 CLI 점검"(`t_2a5d5va5`, 검토 Codex). 작업자 환경에서 CLI 로그인이 되는지 확인하는 진단 명령 `iris doctor --live` | 아홉 회차에 걸쳐 막는 결함 12건이 하나씩 새로 나왔고 검토 상한에 세 번 멈췄다. 앞의 두 번에 나온 9건은 샌드박스, 시간 초과, 작업 폴더, 원격 목록 조회 실패 등 드문 경우였다. 세 번째 멈춤(14:39)에 남은 2건은 "실패 출력에 비밀값이 섞여 나갈 수 있다" · "점검용 폴더를 만들 때 저장소의 git 훅이 돈다"로, 언제나 막는 것(V-08)에 해당했다 | 세 번 모두 남은 결함의 범위를 좁힌 메모와 함께 돌려보냈으나 그 메모들은 작업자에게 전달되지 않았다(사건 10). 작업자는 검토 지적만 보고 고쳤다. 세 번째 멈춤의 두 결함(실패 원문을 싣지 않는다, 훅이 돌지 않게 한다)을 고친 뒤 검토를 통과해 15:25에 반영됐다 | V-02, V-05, O-02 |
| 5 | 2026-12-03 12:47 | planner "대화를 간단히 시작하고 설정은 대화 안에서 바꾸기"의 계획 문서(`t_xh4yyjgb`, 검토 Codex). 그 안의 "에이전트가 스스로 권한을 넓히지 못하게 하는 방법" | 검토자의 공격 가정이 회차마다 깊어졌다(1회차 4건 → 2회차 2건 → 3회차 3건). 마지막은 "에이전트가 내부 함수를 직접 불러 확인 증서를 지어낸다"였다. 작업자는 증서 · 발급 함수 · 종료 확인 인자를 계속 쌓았다 | 경계를 정해 주었다: 지킬 것은 에이전트가 쓸 수 있는 통로이고, 내부 함수를 직접 부르는 코드는 범위 밖 (13:53에 추가 지시로 보냈고, 이것은 전달됐다) | V-01, V-07, B-02, O-02 |
| 6 | 2026-12-03 12:54 ~ 13:52 | 사건 4의 작업과 그 뒤에 서 있던 "로그인으로 계정 추가" 갈래 전체 | 결정 대기가 한 시간 동안 아무도 모르게 서 있었다. 14:30에는 계정 한도가 풀렸는데도, 시험 실행 하나가 끝날 때까지 나머지 작업이 기다렸다 | 멈춤 감시를 걸었다. 한도 대기 상태는 손으로 풀었다 | O-05 |
| 7 | 2026-12-02 | planner 첫 단계들(할 일 등)을 둘씩 함께 돌릴 때의 시스템 검증. 걸린 것은 기존 "역할 위임 — 여러 위임은 동시에 돈다" 테스트 | 작업 둘의 검증이 겹쳐 기계가 바쁘자 시간에 기대는 테스트 1개가 기준 브랜치에서도 실패했다. 한가할 때는 통과했다 | 그 테스트를 바쁜 기계에서도 믿을 수 있게 고쳤다(`t_c9evqva0`) | W-05 |
| 8 | 2026-12-03 12:47 · 15:02 · 15:23 | 사건 5와 같은 계획 문서(`t_xh4yyjgb`, 검토 Codex). 그 안의 2단계 "대화가 도는 중에 승인 방식 바꾸기" | 사건 5에서 경계를 정한 뒤에도 "이전 권한으로 뜬 프로세스가 남아 있을 수 있다"는 지적이 회차마다 다른 모양으로 네 번 나왔다. 작업자는 그때마다 장치를 얹어, 계획에 새 표(`agent_procs`) · 1초마다 운영체제 프로세스 목록 읽기 · 프로세스 묶음 · 자손 찾기가 들어갔다. 마지막 지적은 그 장치 자체의 결함(무관한 프로세스 때문에 변경이 영영 적용되지 않음)이었다. 사용자가 확인함 메모로 정한 것은 작업자에게만 가고 검토자에게는 가지 않았다. 검토 상한에 세 번 멈췄다 | 15:04에 설계를 줄이라는 결정을 메모로 적었으나 전달되지 않았고(사건 10), 작업자는 지적 하나만 고쳐 20분 뒤 다시 멈췄다. 15:30에 같은 결정을 추가 지시로 다시 보냈다: 승인 방식은 턴 경계에서 적용한다, 운영체제 샌드박스 · 소켓 · 프로세스 추적은 만들지 않는다, 남는 것은 알려진 한계로 적는다, 계획을 통째로 다시 쓴다. 결정을 계획 문서 안에 적게 했다 | W-06, B-06, O-07, O-09 |
| 9 | 2026-12-03 15:04 | planner 개선 "프로젝트의 작업 기준 문서를 작업 · 검토 지시문에 싣기"(`t_s618xzk8`)의 시스템 검증 | 작업 넷이 같은 시각에 시험을 돌리고 그 가운데 하나는 실제 CLI까지 띄우던 때, 엔진 시험 파일이 60초 제한에 걸리고 로그인 시험 하나가 타이밍으로 실패했다. 같은 커밋이 2분 전에는 345개 모두 통과했다. 엔진은 기준 브랜치에서도 실패하는 것을 확인하고 사람에게 물었다 | "검증만 다시"로 풀었다. 같은 저장소의 검증을 한 번에 하나만 돌리고, 통과 기록이 있는 커밋이 떨어지면 한 번 스스로 다시 보게 하는 작업을 올렸다 | O-08, O-09 |
| 10 | 2026-12-03 10:33 ~ 15:25 | planner의 세 작업(5b단계 Google 로그인, 실제 CLI 점검, 대화 설정 계획)의 확인함 "검토 상한" 요청. 그 안의 "한 번 더 고치기" 선택지 | Iris의 확인함 처리 코드가 이 선택지에서만 메모를 작업의 사유와 이벤트에만 남기고 작업 지시문에 붙이지 않았다. 화면과 CLI는 "처리했습니다"만 보였다. 에이전트가 여섯 번, 사용자가 한 번 적은 결정 · 범위 메모가 한 번도 작업자에게 가지 않았다. 에이전트는 전달된 줄 알고 "메모로 정해 주었다"고 보고했고, 사건 2 · 3 · 4 · 8의 원인을 작업자와 검토자에게서만 찾았다. 15:25에 작업자가 "설계를 줄이라"는 결정과 다르게 한 것을 보고 전달 경로를 따라가 찾았다 | 결정을 추가 지시(`iris task say` — 작업 지시문의 "사용자 추가 지시"에 실린다)로 다시 보냈다. 메모를 작업 지시문에 싣도록 고치는 작업을 올렸다(`t_2k331c69`). 이 문서의 사건 2 · 3 · 4 · 8과 기준 V-06 · W-02의 까닭을 바로잡았다 | O-10 |
| 11 | 2026-12-03 15:30 ~ 20:10 | 사건 5 · 8과 같은 계획 문서(`t_xh4yyjgb`, 검토 Codex). 그 안의 "에이전트가 다른 대화의 설정을 바꾸지 못하게 하는 범위" | 부리는 에이전트가 15:30에 보낸 추가 지시에 자기 판단(설계를 줄인다)을 "사용자 쪽 결정"이라고 적었다. 작업자는 그것을 계획에 사용자 결정으로 옮겼고, 검토자가 "사용자가 내리지 않은 결정을 사용자 결정으로 표시했다"고 막아 15:55에 검토 상한에 멈췄다. 부리는 에이전트가 사용자에게 물어 답("서버 검사만")을 받아 17:44에 추가 지시로 보냈으나, 작업자는 "저장소 어디에도 그 기록이 없다"며 그 결정까지 계획에서 지우고 지시서에 없는 장치(화면 전용 증표)를 설계해 19:53에 다시 검토 상한에 멈췄다. 추가 지시가 누구의 말인지 작업자도 검토자도 확인할 길이 없었다 | 20:01에 작업을 취소하고, 물은 것과 사용자의 답을 날짜와 함께 그대로 적고 부리는 에이전트가 정한 범위를 따로 가른 새 지시서(`docs/tasks/plan-chat2.md`)로 다시 올렸다(`t_2z95rwhv`). 검토 2회차에 통과해 20:10에 반영됐다(9분) | B-06, O-12 |
| 12 | 2026-12-03 20:23 ~ 20:25 | planner 11단계 "활용: 아침 요약 · 일정 충돌 알림 · 메일에서 할 일 제안"(`t_n4wtpdtm`, 검토 Codex)의 1회차 검토 | 이 작업이 검증을 도는 사이에 에이전트가 기준 브랜치 `planner-next`에 문서 커밋(작업 지시서 14개 추가 · 진행 기록 갱신)을 손으로 더했다. 검토자는 작업 폴더에서 기준 브랜치와 두 끝을 그대로 견줘 보고 "작업이 지시서 14개를 지우고 진행 기록을 줄였다"고 막았다. 엔진이 검토 지시문에 실은 변경 내용은 맞았으나, 엔진은 검토 전에 작업 브랜치가 지금의 기준 위에 있는지 보지 않았다. 작업자는 지적을 맞추려고 기준의 그 파일들을 자기 브랜치에 복사해 넣었다 | 검토 전에 기준이 앞으로 갔으면 검증부터 다시 하고, 검토 지시문에 갈라진 커밋과 견주는 법을 적는 작업을 올렸다(`docs/tasks/x15-review-on-moved-base.md`) | O-11 |
| 13 | 2026-12-05 | 검토 기준 자체. 이 문서 1절 검토자 묶음의 V-08 "언제나 막는 것" | V-08 끝의 "요청과 다르게 동작함"이 어떤 결함이든 담는 말이라, 검토자(Codex)의 막는 지적이 거의 다 V-08을 근거로 적혔다(2026-12-04 17:06 뒤 막는 지적 28건 가운데 23건 — 에이전트가 셈). 비밀값 유출 같은 것과 "기능이 지시서와 다름"이 번호로 구분되지 않았다. 다시 읽어 보니 그 지적 대부분은 실제 기능 결함이라 막은 것 자체는 맞았다 | 사용자가 V-08을 나누기로 정했다(2026-12-05). "요청과 다르게 동작함"을 V-08에서 떼어 새 기준 V-09로 옮기고, 어긴 요구 문장을 인용하게 했다. 막는 범위는 그대로이고 기존 번호는 바꾸지 않았다 | V-08, V-09 |

### 개선 후보 (아직 만들지 않음)

그 문서 4절 그대로. 다만 아래 "반영된 것"의 끝 아홉 줄(2026-12-06)은 이 문서에만 더했다 — **`docs/working-rules.md` 4절은 아직 옛 목록이다(보호 경로라 고치지 않음 — 사용자 승인 뒤 맞춘다).** 2026-12-04 전체 점검의 개선 후보 16개 표는 인수인계 페이지 '문제와 개선' 탭 "2026-12-04 전체 점검"에 있고, 반영된 것에 "반영됨" 표시를 했다. 남은 후보 가운데 사용자가 정할 것은 8(멈춤 감독 켜기 — 아래 첫 줄과 같은 물음) · 9(계정 넘김 켜기 또는 에이전트 세션과 작업자 계정 나누기)이고, 1 · 4 · 14 · 16은 아직 만들지 않았다.

- 멈춤 감독이 "고칠 일"을 스스로 돌려보내게 켤지 — 사용자가 정한다(지금 꺼짐).
- 5b의 프로세스 사이 소켓 건네기를 걷어 낼지(사건 3) — 사용자가 한꺼번에 볼 때 정한다.

#### 반영된 것 (처음 여덟 줄은 2026-12-03 20:23부터 운영 서버에 적용 — 에이전트가 알려 줌. 그 뒤 줄은 반영 커밋을 적음)

- 검토자가 "[정해야 함]"을 내면 작업자에게 되돌리지 않고 바로 확인함으로 간다(사건 2 · 5).
- 프로젝트의 기준 문서(이 문서)를 기준 브랜치에서 읽어 검토자 묶음은 검토 지시문에, 작업자 묶음은 작업 지시문에 싣는다. 실은 기준 수가 작업의 증거에 남는다.
- 계정 한도가 풀리면 시험 실행의 첫 응답에서 나머지 작업을 푼다(사건 6).
- 작업에 순서를 걸 수 있다 — 앞 작업이 반영되면 다음 작업이 저절로 시작한다.
- 멈춤 감독이 결정 대기에 "고칠 일 / 정할 일" 의견을 붙인다. 감독 프로필을 정한 프로젝트에서만 돈다 — 2026-12-04 `planner` · `planner-cx`에는 정해져 있지 않다(에이전트가 알려 줌). 스스로 돌려보내기는 꺼져 있다.
- 같은 저장소의 검증은 한 번에 하나만 돌고, 통과한 기록이 있는 커밋이 떨어지면 한 번 스스로 다시 돌린다(사건 9).
- 사용자의 추가 지시와 확인함 메모가 검토 지시문에도 "사용자가 정한 것"으로 실린다(사건 8).
- 검토 상한의 "한 번 더 고치기" 메모가 작업 지시문에 "사용자 결정"으로 실린다(사건 10).
- 검토 직전에 기준 브랜치가 앞으로 갔으면 검토자를 부르지 않고 기준 위로 다시 올려 검증부터 다시 한다. 검토 지시문에는 갈라진 커밋과 견주는 법이 실린다(사건 12, 커밋 `5372cc5`).
- 추가 지시 · 확인함 메모의 글쓴이(사용자 / 에이전트)를 가려 싣는다. `--as agent`(또는 `IRIS_ACTOR=agent`)로 남긴 글과 "[에이전트]"로 시작하는 글은 "에이전트 의견"으로 실린다. 이름표일 뿐 신원 확인은 아니므로 O-12의 "[에이전트]"도 계속 붙인다(사건 11, 커밋 `29a796c` · `a21cc4e`).
- 확인 요청의 처리자를 사용자 / 에이전트 / 에이전트(사용자 말 옮김)로 가려 남기고 CLI · 웹에 보인다. 에이전트 CLI(Claude Code · Codex · agy) 안에서 부르면 `--as`를 주지 않아도 에이전트로 남는다. 옮긴 사용자 말은 원문과 함께 "사용자 결정(에이전트가 옮김)"으로 실린다(커밋 `20e9f8d` · `5e1272e` · `e25b3e8`).
- (2026-12-04 점검 후보 2) 시간 초과뿐인 검증 실패는 작업자에게 돌려보내지 않고 검증만 다시 한다. 같은 커밋에서 정한 번째(기본 2)면 확인함 `verify_timeout`으로 묻는다(커밋 `6e6d1bb`, 2026-12-06 브랜치 `improve-20261206`).
- (후보 3) 작업 단계 실행의 걸음 상한 — 프로젝트 `max_steps`, 기본 250(지시서를 쓴 에이전트가 정한 값)(커밋 `f0ba254`).
- (후보 15) 실행 중인 작업을 취소할 때 확인 — CLI `--yes`, API `confirm: true`, 웹 대화상자(커밋 `db2b318`).
- (후보 10) 코드에 박힌 상한 셋을 전역 설정으로(`verify_retry_max` · `review_parse_retries` · `verify_timeout_ask_at`), 시도 횟수를 종류별로도 셈, 웹 설정 칸(커밋 `3bad5a3`).
- (후보 13) 반영 차례를 저장소 · 기준 브랜치마다로, 잠금 안에서 기준 끝을 다시 읽어 반영 막힘 대신 다시 검증(커밋 `0a068d5`).
- (후보 5) 상태가 바뀔 때까지 기다리는 `iris wait`, 큐 멈춤 · 재개 `iris queue pause|resume|status`(커밋 `36e4246`).
- (후보 6) 작업이 서 있는 뿌리 원인(`iris status` · `task show` · 웹)과 상태별 누적 시간 · `iris task times`(커밋 `bbb5ce6`).
- (후보 11) 프로젝트 동시 수 `parallel` · 저장소 동시 수 `repo_parallel`(커밋 `d89a797`).
- (후보 12) 고치는 파일이 겹치는 작업 떼어 놓기 — 고칠 영역(`--touches` · 지시서의 `touches:` 줄), 같은 파일을 바꾼 작업은 검증 앞에서 기다림(커밋 `b7bf3dc`).

새로 반영된 것은 위 목록에서 이 아래 목록으로 옮긴다.

### 지금 적용되는 방식

| 기준 | 어떻게 지시문에 실리나 | 근거 |
|---|---|---|
| 검토자 V-01 ~ V-09 | 2026-12-03 20:23부터 프로젝트 `planner` · `planner-cx`에 `rules_file`이 `docs/working-rules.md`로 설정돼 있어, 엔진이 리뷰 지시문에 "## 이 프로젝트의 검토 기준" 절로 직접 싣는다 — 에이전트가 알려 줌. 그에 따라 검토자 프로필 `codex`의 지침에 임시로 넣어 두었던 같은 내용은 20:30에 지웠다 — 에이전트가 알려 줌. 프로필 `anti-review`의 지침에는 남아 있다. 그 프로필이 검토하는 프로젝트들에는 `rules_file`이 없다 — 에이전트가 알려 줌. 리뷰 지시문은 검토자 프로필의 지침을 맨 앞에 넣는다 | `src/engine/engine.ts` `rulesFor`(검토) → `src/engine/prompt.ts` `buildReviewPrompt`의 `rules`. 지침은 `reviewer.instructions`가 있으면 `parts`의 첫 항목, 프로필의 지침 칸은 표 `profiles`(4절) |
| 작업자 W-01 ~ W-06 | 같은 설정으로 작업 지시문에도 "## 이 프로젝트의 작업 기준" 절로 직접 실린다 — 에이전트가 알려 줌. 그와 따로 `docs/tasks/_common.md` 규칙 목록의 첫 줄이 "`docs/working-rules.md`의 "작업자" 기준(W-01 ~ W-06)을 지킨다"고 이른다. `_common.md`는 작업 지시문 본문에 붙는다. 엔진에는 프로젝트 설정 `common_brief`에 적은 파일을 기준 브랜치에서 읽어 본문 바로 뒤에 붙이는 길이 있다 — 운영 `planner` · `planner-cx`에는 `docs/tasks/_common.md`로 설정돼 있다 — 에이전트가 알려 줌(2026-12-04) | `rulesFor`(작업) → `buildWorkPrompt`의 `rules`. 공통 지시문은 `src/engine/engine.ts` `commonFor` → `buildWorkPrompt`의 `common`. `docs/tasks/_common.md` |
| 지시서를 쓰는 쪽 B-01 ~ B-06 · 에이전트 쪽 O-01 ~ O-12 | 사람이 지킨다. 작업 · 리뷰 지시문에는 실리지 않는다. "운영하는 쪽" 묶음은 멈춤 감독의 지시문에 "검토자" 묶음(참고)과 함께 실린다 | `src/engine/rules.ts` `parseRules`가 네 묶음을 모두 읽지만, `src/engine/engine.ts` `rulesFor`는 "검토자" · "작업자" 묶음만 싣는다. 감독 지시문은 `supervisePrompt`가 `rulesSection`의 `ops` · `review_ref`로 만들어 `buildSupervisePrompt`의 `rules`로 넘긴다 |
| Iris가 이 문서를 직접 읽어 작업 · 검토 지시문에 싣기 | **코드에 들어와 있다.** 프로젝트 설정 `rules_file`(표 `projects`의 칸, `iris project` 의 `--rules-file <경로>`, git 프로젝트만)에 저장소 뿌리 기준 경로를 적으면, 엔진이 실행마다 기준 브랜치 끝 커밋의 그 파일을 읽어(작업 폴더의 파일은 보지 않는다) "### 검토자" 묶음은 리뷰 지시문에, "### 작업자" 묶음은 작업 지시문에 싣고, 실은 기준 수를 증거로 남긴다. 설정하지 않은 프로젝트에는 실리지 않는다 — 2026-12-03 20:23부터 프로젝트 `planner` · `planner-cx`에 `docs/working-rules.md`로 설정돼 있고, 프로필 `anti-review`가 검토하는 프로젝트들에는 설정이 없다(에이전트가 알려 줌) | `src/engine/engine.ts` `rulesFor`가 `src/engine/rules.ts` `loadRules` · `parseRules` · `rulesSection`으로 절을 만들어 `src/engine/prompt.ts` `buildWorkPrompt` · `buildReviewPrompt`의 `rules`로 넘긴다. 설정 칸은 `src/core/config.ts` · `src/core/db.ts` |
| 사용자 결정 → 검토 지시문 | 작성자가 `user:`로 시작하는(웹 · CLI · Discord) 추가 지시와, 확인함에서 처리하며 적은 메모, 그리고 에이전트가 `--on-behalf`로 옮긴 사용자 말(원문을 따옴표째, "에이전트가 옮긴 사용자 말" 표시와 함께)을 시간순으로 모아 리뷰 지시문의 작업 요청 바로 뒤에 "## 사용자가 정한 것" 절로 싣는다. 단 글이 "[운영자]" · "[에이전트]"로 시작하면(앞 공백은 무시) 작성자가 `user:`여도 에이전트 의견으로 가른다 — 작성자가 `ext-agent:`(CLI `--as agent`, 예전 `operator:`)인 글과 함께 바로 뒤 "## 에이전트 의견 (사용자 결정이 아님)" 절로 싣는다. 그래서 O-12대로 "[에이전트]"를 붙인 에이전트 글은 "사용자가 정한 것"에 실리지 않는다. 큐 yolo로 풀려서 닫은 요청의 메모는 처리자가 누구든 에이전트 의견 쪽으로 간다(`resolved_yolo`). 작업자 · 감독 · 엔진이 쓴 글은 어느 절에도 싣지 않는다(yolo로 닫은 것은 위처럼 에이전트 의견). 각 절 본문은 4000자 상한이고 넘으면 오래된 것부터 뺀다. 사용자 결정의 실은 수를 증거(`decisions`)로 남긴다 | `src/core/decisions.ts` `noteAuthor`(가르기 — `AGENT_NOTE_MARKS` · `ext-agent:` · `operator:`) · `notesBy`(`relayed_words` · `resolved_yolo`) · `userDecisions` · `decisionsSection` · `agentNoteDecisions` · `agentNoteSection` → `src/engine/engine.ts`(검토 실행) → `src/engine/prompt.ts` `buildReviewPrompt`의 `decisions` · `agentNotes` |
| "한 번 더 고치기" 메모 → 작업 지시문 | 확인함 "검토 상한"(`review_limit`)에서 "한 번 더 고치기"(`another_round`)를 고르면 메모가 "사용자 결정: "을 머리로 작업의 `feedback` 맨 앞에 붙고(감독이 적용하면 "감독 메모(프로필): ", 에이전트 글 — 작성자 `ext-agent:`이거나 메모가 "[운영자]" · "[에이전트]"로 시작 — 이면 "에이전트 의견(사용자 결정 아님): "), 다음 작업 지시문의 "## 이전 시도에서 돌아온 것" 절에 실린다. 예전에 "사용자 결정: [운영자]…"로 저장된 덩어리는 지시문에 실을 때 에이전트 머리로 바꾼다. 에이전트가 `--on-behalf`로 옮긴 말은 "사용자 결정(에이전트가 옮김): " 머리에 원문을 따옴표째 싣는다. 작업 단계로 돌려보내는 다른 선택지도 같은 길이다. 검토자가 세운 "정할 일"의 "한 번 더 고치기"는 메모(또는 `--on-behalf`)가 없으면 거절된다 | `src/core/tasks.ts` `resolveInbox`(`go` · `withDecision` · `DECISION_HEAD` · `AGENT_NOTE_HEAD` · `RELAYED_DECISION_HEAD`, 834행 `isReviewDecisionAsk` 검사) → `src/engine/prompt.ts` `buildWorkPrompt`(`task.feedback`, `src/core/decisions.ts` `feedbackForPrompt`) |

## 15. Hermes와 비교

정본은 `docs/hermes-compare.md`다(인수인계 페이지 `docs/handoff/index.html`의 "Hermes와 비교" 탭에도 같은 내용). Hermes Agent v0.23.6의 명령 · 기능 목록(`docs/tasks/hermes-inventory-v0.23.6.md`)의 줄마다 Iris 대응과 표시(`있음` · `일부` · `없음` · `해당 없음` · 확인하지 못함)를 적었다. 긴 표 · "Hermes 쪽 미확인 항목" · "Iris에만 있는 것"은 정본에만 있다. 아래는 정본의 요약 표다.

**이 기준(`913153e`)에서 낡은 것**: 정본은 커밋 `0ae48c4`(2026-12-05 19:56)에서 마무리됐고, 그 뒤 반영된 큐 yolo(`iris yolo`, 작업 t_c0kvdvvr · t_ve6wj0rg)와 대화 yolo(`iris chat --yolo` · 대화 중 `/yolo` · 웹 설정 줄 YOLO, 작업 t_pfvmscpx · t_as33v9zv)가 정본에 없다. 그래서 정본의 `hermes`(전역 옵션 `--yolo`) · 슬래시 `/yolo` · 3.2의 "YOLO 모드" · 3.14의 데스크톱 "YOLO 토글" 줄은 Iris 대응을 `/mode auto`로 적고 있다 — 지금은 대화 yolo가 더 가까운 대응이다(외부 동작 · 보호 경로는 yolo에서도 묻는다, 5.2절). 정본 · 아래 집계는 고치지 않았다(이 작업의 범위 밖). **2026-12-06 덧붙임**: 그 뒤 대화 되돌리기(`/rollback` · `/undo` · `/retry`, `iris checkpoints`)와 운영 명령(`iris backup` · `iris restore` · `iris update`)이 정본의 해당 줄 · 요약 표에 반영돼 지금 정본의 합계는 있음 15 · 일부 279 · 없음 341 · 해당 없음 53이다. 아래 표는 `913153e` 기준 그대로다 — 지금 셈은 정본의 요약 표를 본다.

| 영역 | Hermes 항목 | 있음 | 일부 | 없음 | 해당 없음 | 확인하지 못함 | 그 가운데 Hermes 쪽 미확인 |
|---|---|---|---|---|---|---|---|
| 1. CLI 명령 | 76 | 0 | 27 | 47 | 2 | 0 | 26 |
| 2. 슬래시 명령 | 98 | 2 | 43 | 48 | 5 | 0 | 16 |
| 3.1 대화 · 실행 방식 | 25 | 0 | 17 | 8 | 0 | 0 | 8 |
| 3.2 승인 · 보안 | 24 | 0 | 12 | 10 | 2 | 0 | 5 |
| 3.3 기억 · 학습 | 8 | 0 | 6 | 2 | 0 | 0 | 1 |
| 3.4 스킬 | 11 | 0 | 6 | 5 | 0 | 0 | 1 |
| 3.5 도구 · 도구 묶음 | 27 | 0 | 17 | 10 | 0 | 0 | 8 |
| 3.6 위임 · 하위 에이전트 | 11 | 0 | 7 | 4 | 0 | 0 | 1 |
| 3.7 예약 · 자동화 | 12 | 0 | 8 | 3 | 0 | 1 | 2 |
| 3.8 작업 관리(kanban) | 7 | 0 | 6 | 0 | 1 | 0 | 3 |
| 3.9 메신저 · 게이트웨이 | 99 | 3 | 28 | 67 | 1 | 0 | 43 |
| 3.10 음성 · 미디어 | 23 | 0 | 5 | 17 | 1 | 0 | 9 |
| 3.11 브라우저 · 컴퓨터 사용 · 웹 검색 | 18 | 0 | 4 | 12 | 0 | 2 | 8 |
| 3.12 모델 · 공급자 · 계정 | 67 | 1 | 23 | 25 | 4 | 14 | 12 |
| 3.13 프로필 · 설정 | 40 | 0 | 20 | 17 | 2 | 1 | 9 |
| 3.14 화면(TUI · 웹 · 대시보드 · 데스크톱) | 22 | 0 | 14 | 8 | 0 | 0 | 7 |
| 3.15 연동(MCP · ACP · IDE · API 서버) | 45 | 2 | 13 | 27 | 2 | 1 | 6 |
| 3.16 운영(로그 · 백업 · 업데이트 · 진단) | 10 | 0 | 2 | 7 | 0 | 1 | 4 |
| 3.17 그 밖(플러그인 · 훅 · 배치 실행 · Tool Gateway) | 19 | 0 | 3 | 15 | 1 | 0 | 7 |
| 3.18 없어졌거나 옮겨진 것(글머리표) | 66 | 3 | 7 | 23 | 33 | 0 | 9 |
| **합계** | **708** | **11** | **268** | **355** | **54** | **20** | **185** |
| Hermes 쪽 미확인 항목(따로) | 13 | 0 | 1 | 2 | 0 | 10 | 13 |
