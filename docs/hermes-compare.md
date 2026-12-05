# Hermes v0.23.6과 Iris 비교 — 명령 · 기능

- **견준 버전**: Hermes Agent `v0.23.6`(목록 `docs/tasks/hermes-inventory-v0.23.6.md` 기준) · Iris는 이 작업을 시작한 커밋 `6e2bfdb`.
- **Hermes 쪽 자료**: 위 목록만 쓴다. 목록에 없는 Hermes 기능을 보태지 않았고, Hermes 쪽 설명은 목록의 글을 줄여 옮겼다.
- **Iris 쪽 근거**: 코드로 확인한 것만 적는다.
  - 명령이면 `src/cli/main.ts` 도움말(`iris help`)의 명령 글 그대로.
  - 대화 안의 명령이면 `/…` 글 그대로. 웹 입력칸 · `iris chat`이 함께 쓰는 명령은 `src/core/chat-commands.ts`의 `COMMAND_HELP`(`/project` `/profile` `/model` `/mode` `/continue` `/help`), `iris chat`만 받는 것은 `src/cli/chat.ts`의 `LOCAL_COMMANDS`(`/file` `/image` `/compact` `/exit` `/quit`). Discord 채널의 명령은 `src/gateway/discord.ts`의 `HELP`(`!new` `!stop` `!status` `!task` `!help`).
  - 화면이면 웹 화면 이름(왼쪽 메뉴 이름, `web/src/App.tsx`)과 단추 이름.
  - 대화 에이전트가 쓰는 도구면 도구 이름(`src/agent/tools.ts`, `src/agent/harness-tools.ts`).
  - 그 밖이면 파일과 함수 이름.

## 읽는 법

- 표 한 줄 = 목록의 표 한 줄(3.18은 글머리표 하나). 줄을 묶거나 빼지 않았다.
- 칸: **Hermes 항목** | **하는 일**(Hermes 쪽) | **Iris 대응**(명령 · 화면 이름 그대로, 없으면 —) | **표시** | **다른 점**(한 줄).
- 각 표 아래 한 줄에 그 절의 줄 수와 표시별 수를 적었다.
- "Hermes 쪽 미확인": 목록의 "확인하지 못한 것"에 오른 항목이다. 다른 점 칸 첫머리에 적는다.
- 권고 · 우선순위는 적지 않는다. `없음`은 사실만 적은 것이다.

## 표시의 뜻

| 표시 | 뜻 |
|---|---|
| `있음` | 같은 일을 한다. |
| `일부` | 되지만 범위가 좁거나 방식이 다르다. 다른 점 칸에 무엇이 빠졌는지 적는다. |
| `없음` | Iris에 그 일을 하는 것이 없다. |
| `해당 없음` | Iris의 짜임에서는 뜻이 없다. 다른 점 칸에 까닭을 적는다. |
| 확인하지 못함 | 코드로 있음 · 없음을 가리지 못했다(표시 칸에 이 글을 그대로 쓴다). |

## 요약

(5단계가 채운다.)

## 1. CLI 명령

Hermes는 `hermes <명령>`, Iris는 `iris <명령>`이다. 목록의 1절(소분류 없음)을 그대로 옮겼다.

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| `hermes` (전역 옵션) | 인자 없이 실행하면 대화형 세션 시작(`--profile`, `--resume`, `--continue`, `--worktree`, `--yolo` 등) | `iris chat [--project <p>] [--profile <p>] [--mode plan\|ask\|edit\|auto]`, `iris chat --resume <세션 id>` | 일부 | Hermes 쪽 미확인(`-w` 등이 classic CLI에서 거부된다는 문서와 어긋남). Iris는 인자 없는 `iris`가 도움말이고, 마지막 대화 이어 가기 · worktree · TUI 선택 옵션이 없다 |
| `hermes chat` | 대화형 또는 단발 대화(`-q`, `-m`, `-t`, `--format stream-json`, `--image`, `--max-turns` 등) | `iris chat [...] ["한 번만 보낼 메시지"]`, `iris chat --image <이미지 파일>...`, `iris chat --file <파일>...` | 일부 | Hermes 쪽 미확인(`--verbose` · `--image` 등의 classic CLI 동작이 문서끼리 어긋남). 모델 · 도구 묶음 · 이벤트 JSONL 출력 옵션이 없다. 모델은 대화 안 `/model`, 호출 상한은 프로필의 `--max-turns N` |
| `hermes -z <prompt>` | 스크립트용 단발: 최종 답만 stdout, 비용 · 토큰 JSON 파일 | `iris chat [...] "한 번만 보낼 메시지"` | 일부 | 단발 보내기는 된다. 최종 답만 내는 스크립트 전용 출력 · 비용 파일 · 정해 둔 종료 코드는 없다 |
| `hermes-agent` | 옛 단일 질의 실행기(한 번 묻고 종료) | — | 없음 | 따로 된 옛 진입점이 없다. 단발은 위 줄의 `iris chat "…"` |
| `hermes model` | 기본 공급자 · 모델을 고르는 마법사(공급자 추가, API key, OAuth) | `iris account add ...`, `iris profile add ... [--model <모델>]`, `iris profile set <프로필> [...]` | 일부 | 마법사가 아니라 명령 인자로 정한다. 모델은 프로필마다 둔다 |
| `hermes moa` | Mixture of Agents 프리셋 관리 | — | 없음 | |
| `hermes fallback` | 주 모델 실패 시 차례로 쓰는 대체 공급자 사슬 관리(`check --live` 포함) | `iris profile add ... [--fallback <계정>]...` | 일부 | Hermes 쪽 미확인(`fallback_providers`가 받는 공급자 목록 일부만 확인). Iris는 프로필마다 대체 계정을 적는다(`src/core/routing.ts`). 사슬만 따로 다루는 명령 · 실시간 점검이 없다 |
| `hermes gateway` | 메신저 게이트웨이(세션을 소유하는 상주 프로세스) 실행 · 관리 | `iris serve [--port 4747]`, `iris service install [--port 4747] [--host <주소>] \| uninstall \| status \| print` | 일부 | Hermes 쪽 미확인(`gateway ensure`의 들어온 판). Iris는 웹 · 엔진 · Discord 연결이 `iris serve` 한 프로세스에 있고 자동 시작은 macOS만. attach · migrate · relay 등록 같은 하위 명령이 없다 |
| `hermes proxy` | OAuth 구독 자격을 붙여 주는 로컬 OpenAI 호환 프록시 | — | 없음 | |
| `hermes egress` | 원격 터미널 샌드박스용 자격 주입 방화벽(iron-proxy) | — | 없음 | Hermes 쪽 미확인(iron-proxy 세부). Iris의 `--hide <경로>`(작업자에게 경로 숨기기)는 자격 주입이 아니다 |
| `hermes lsp` | LSP(언어 서버 진단) 관리 | — | 없음 | |
| `hermes setup` | 설정 마법사(전체 또는 부분) | `iris init` | 일부 | 데이터 홈을 만들고 다음 할 일을 안내할 뿐, 묻고 답하는 마법사가 아니다 |
| `hermes portal` | Nous Portal 로그인 상태 · Tool Gateway 경로 · 구독 페이지 | — | 해당 없음 | Iris는 Nous Portal(Hermes 쪽 구독 서비스)과 잇지 않는다 |
| `hermes whatsapp` | WhatsApp(Baileys) 브리지 설정 · QR 페어링 | — | 없음 | Iris가 잇는 메신저는 Discord뿐(`iris discord ...`) |
| `hermes whatsapp-cloud` | Meta WhatsApp Business Cloud API 어댑터 설정 | — | 없음 | Iris가 잇는 메신저는 Discord뿐 |
| `hermes slack` | Slack 앱 매니페스트 생성 | — | 없음 | Iris가 잇는 메신저는 Discord뿐 |
| `hermes auth` | 자격 증명 풀 관리 · OAuth 로그인(Codex/Nous/Anthropic 등) | `iris account add ...`, `iris account list \| rename <계정> <새 이름> \| set <계정> [...] \| rm <계정> \| clear <계정> [...]` | 일부 | Hermes 쪽 미확인(자격 증명 풀 세부 동작). Iris는 계정을 여럿 두지만 우선순위 풀이 없고, 구독 로그인은 공식 CLI(claude · codex · agy)가 하며 Iris는 `--config-dir`로 그 폴더를 가리킨다 |
| `hermes login` / `logout` | 없어짐(deprecated) — `hermes auth` 사용 | — | 해당 없음 | Hermes에서도 없어진 명령이다 |
| `hermes send` | 에이전트 없이 메신저로 한 번 보내기(스크립트 · CI용) | — | 없음 | `iris mailbox send`는 AI 비서와의 편지(깃 저장소)이지 메신저 보내기가 아니다 |
| `hermes peer` | 다른 머신의 Hermes 게이트웨이를 peer로 등록하고 그 에이전트에 DM | `iris mailbox setup <받아 둔 저장소 폴더> ...`, `iris mailbox send --subject <제목> --body <글> [--reply-to <편지>]` | 일부 | 다른 에이전트와 글을 주고받는 길이 깃 저장소 편지다. 실행 id로 상태 보기 · 멈추기 · 멱등 키가 없다 |
| `hermes secrets` | 외부 비밀 저장소(Bitwarden Secrets Manager)에서 API key 가져오기 | — | 없음 | Iris는 연결 계정의 비밀값을 macOS 키체인에 둔다(`iris connect secret <이름>`). 외부 비밀 저장소 연동은 없다 |
| `hermes migrate` | 다른 에이전트 설정 가져오기, 퇴역 모델 · 옛 설정 고쳐 쓰기 | — | 없음 | |
| `hermes codex-runtime` | Codex app-server 런타임용 `~/.codex/config.toml` 이전 | — | 없음 | Iris는 codex 실행기로 공식 Codex CLI를 부른다(`--runner codex`). 설정 이전 명령은 없다 |
| `hermes status` | 모델 · 공급자 · 게이트웨이 · 플랫폼 · 예약 작업 요약 | `iris status` | 일부 | Iris는 엔진 · 큐 · 확인함 요약이다. 공급자 · 플랫폼별 상태는 싣지 않는다 |
| `hermes usage` | 세션 없이 계정 한도(Codex 5시간/주간, Anthropic OAuth, OpenRouter 크레딧) 보기 | `iris account usage [--refresh [<계정>]]` | 일부 | Iris는 계정별 사용량과 실행 중 관측한 한도(5시간 · 7일)를 보인다. 공급자에 바로 묻는 것은 `--refresh`의 agy 계정뿐이고 OpenRouter 크레딧은 없다 |
| `hermes cron` | 예약 작업 관리 · 스케줄러 점검(list, create, edit, pause, run, runs, doctor 등) | `iris schedule list \| add --name <이름> --project <p> --cron "<분 시 일 월 요일>\|@every 30m" "<작업 제목>" [...] \| on\|off\|rm <일정>` | 일부 | Hermes 쪽 미확인(`cron runs` · `incidents` 설명 없음). Iris 일정은 정한 때마다 큐 작업을 만든다. 고치기 · 지금 돌리기 · 실행 기록 · 점검 하위 명령이 없다 |
| `hermes pause` / `hermes resume` | 전역 비상 정지: 새 cron · kanban 배정 · 게이트웨이 턴 보류 | — | 없음 | |
| `hermes kanban` | 여러 프로필이 함께 쓰는 작업 보드(만들기 · 배정 · 연결 · 검토 요청 · dispatch 등) | `iris task add ...`, `iris task list ...`, `iris task after <id> <앞 작업>...`, `iris task say <id> "<추가 지시>"`, `iris task cancel` · `retry` · `done` · `ready` 등, 웹 "작업" 화면 | 일부 | Hermes 쪽 미확인(보드 관리 CLI 명령 세부). Iris는 프로젝트마다 큐 하나이고 엔진이 작업 · 검증 · 리뷰 · 반영을 돌린다. 보드 여러 개 · 작업 쪼개기 명령(`decompose`)이 없다(나누기는 프로젝트 설정 `--split auto`) |
| `hermes project` | 여러 폴더를 묶는 이름 있는 작업 공간. kanban 작업의 worktree · 브랜치 기준 | `iris project add --name <이름> --path <폴더> [--base <브랜치>] ...`, `iris project list \| set <프로젝트> [...] \| rm <프로젝트>` | 일부 | Iris 프로젝트는 폴더 하나(`--path`)다. 여러 폴더 묶기 · 보관 · 되살리기가 없다 |
| `hermes webhook` | 이벤트로 에이전트를 깨우는 동적 웹훅 구독 관리 | — | 없음 | Iris의 `--webhook <URL>`(프로젝트)은 Iris가 밖으로 알리는 쪽이다. 들어오는 웹훅은 없다 |
| `hermes hooks` | `config.yaml`의 셸 훅 점검 · 동의 목록 관리 | — | 없음 | Hermes 쪽 미확인(훅별 payload 세부) |
| `hermes doctor` | 설정 · 의존성 진단(`--fix`) | `iris doctor`, `iris doctor --live [--prompt]` | 일부 | Hermes 쪽 미확인(`doctor` 플래그 목록). Iris에는 고쳐 주는 `--fix`가 없고, `--live`로 계정마다 CLI 로그인을 확인한다 |
| `hermes security audit` | venv · 플러그인 · MCP 서버의 공급망 취약점 점검(OSV.dev) | — | 없음 | `iris skill audit`는 설치한 스킬만 본다 |
| `hermes approvals` | 승인 이력을 훑어 허용 목록 제안 | — | 없음 | Hermes 쪽 미확인(들어온 판이 근사치) |
| `hermes dump` | 지원 요청용 설정 요약(평문) | — | 없음 | |
| `hermes prompt-size` | 시스템 프롬프트 + 도구 스키마의 바이트 내역 | — | 없음 | `iris task logs <id> --prompt`는 작업자에게 간 지시문을 보일 뿐 크기 내역이 아니다 |
| `hermes debug` | 디버그 보고 올리기 | — | 없음 | |
| `hermes backup` | Hermes 홈을 zip으로 백업 | — | 없음 | |
| `hermes import` | 백업 zip 복원 | — | 없음 | |
| `hermes snapshot` | 상태 스냅샷 목록 등 | — | 없음 | Hermes 쪽 미확인(참조 문서에 한 줄뿐) |
| `hermes checkpoints` | `/rollback`이 쓰는 그림자 저장소 점검 · 정리 | — | 없음 | |
| `hermes logs` | 로그 보기 · 따라가기 · 걸러 내기 | `iris events [--task <id>] [--limit N] [-f]`, `iris task logs <id> [--run <run id>] [-f] [--raw] [--prompt]` | 일부 | Iris는 활동 기록과 작업별 실행 기록이다. 수준 · 기간 · 구성 요소로 거르는 옵션이 없다 |
| `hermes config` | 설정 보기 · 고치기(show, edit, get, set, unset, path, check) | `iris settings [--max-parallel N] [...]` | 일부 | 정해 둔 옵션만 바꾼다. 키 이름으로 읽기 · 지우기 · 편집기로 열기가 없다 |
| `hermes skin` | 표시 스킨 목록 · 전환 · 조정 | — | 없음 | Hermes 쪽 미확인(하위 명령 모름) |
| `hermes console` | "safe Hermes command console" 열기 | — | 없음 | Hermes 쪽 미확인(설명 한 줄뿐) |
| `hermes pairing` | 메신저 페어링 코드 승인 · 취소 | — | 없음 | Iris Discord는 페어링 코드 없이 허용 사용자 ID 목록만 받는다(`iris discord setup --user <내 사용자 ID>...`) |
| `hermes skills` | 스킬 찾기 · 설치 · 게시 · 점검 | `iris skill list \| show <이름> \| audit`, `iris skill search <낱말…> [--source ...]`, `iris skill inspect <식별자>`, `iris skill install <식별자> [--force]`, `iris skill update [<이름>] [--apply] \| rm <이름>` | 일부 | 게시(`publish`) · tap · opt-in/out · reset · config가 없다 |
| `hermes bundles` | 여러 스킬을 `/<name>` 하나로 묶기 | — | 없음 | |
| `hermes curator` | 에이전트가 만든 스킬의 백그라운드 정리 | — | 없음 | |
| `hermes journey` (별칭 `learning`, `memory-graph`) | 배운 스킬 · 기억의 타임라인 | `iris lesson list [--all] \| show <id> \| ... \| rm <id>`, 웹 "학습" 화면 | 일부 | 교훈 목록이지 타임라인이 아니다. 배운 스킬은 따로 `iris skill list` |
| `hermes memory` | 외부 기억 공급자 플러그인 설정 | — | 없음 | |
| `hermes acp` | 편집기 연동용 ACP stdio 서버로 실행 | — | 없음 | Hermes 쪽 미확인(ACP 문서 일부만 읽음). Iris는 ACP를 클라이언트로만 쓴다(`src/agent/acp.ts`, agy 실행기) |
| `hermes mcp` | MCP 서버 설정 관리(picker, catalog, install, add, login 등) | `iris mcp list \| test <이름> \| on\|off <이름> \| rm <이름>`, `iris mcp add <이름> ... -- <명령> [인자…]`, `iris mcp add <이름> --url <주소> [--auth-env ...]`, `iris mcp add browser --preset browser` | 일부 | Hermes 쪽 미확인(MCP 문서 일부만 읽음). 카탈로그 · 고르기 화면 · OAuth 로그인이 없다(토큰은 환경 변수 이름으로) |
| `hermes mcp-serve` | Hermes 자체를 MCP 서버로 실행 | — | 없음 | 내부용 `iris mcp-approve`는 Iris 대화의 CLI 실행기 전용 도구 서버다(`src/agent/cli-approve.ts`, 도움말에 없음) |
| `hermes connectors` | Nous tool gateway를 거치는 호스팅 커넥터 계정(Gmail 등) 관리 | `iris connect new google ...`, `iris connect add --name <이름> --preset naver\|gmail\|custom\|fake ...`, `iris connect list \| show <이름> \| rm <이름>`, `iris connect login <이름>`, 웹 "연결 계정" 화면 | 일부 | Hermes 쪽 미확인(여러 계정이 들어온 판). Iris는 IMAP · SMTP · CalDAV로 직접 잇는다(메일 · 캘린더만). 호스팅 게이트웨이를 거치지 않는다 |
| `hermes plugins` | 플러그인 관리(일반 · 기억 공급자 · 컨텍스트 엔진) | — | 없음 | Hermes 쪽 미확인(승인 전달 경로 등 세부). Iris에는 플러그인 체계가 없다 |
| `hermes tools` | 플랫폼별로 켤 도구 설정(대화형) | — | 없음 | Iris 대화의 도구 목록은 고정이고(`src/agent/toolset.ts`의 `ALL_TOOLS`) 승인 방식으로 막는다 |
| `hermes computer-use` | Computer Use(cua-driver) 백엔드 설치 · 점검 | — | 없음 | Hermes 쪽 미확인(computer-use 문서 일부만 읽음) |
| `hermes clipboard image` | 클립보드의 이미지를 파일로 저장 | — | 없음 | |
| `hermes pets` | petdex 애니메이션 펫 관리 | — | 없음 | |
| `hermes sessions` | 세션 탐색 · 내보내기 · 정리 · 복구 | `iris session list [--all] \| show <id> \| stop <id> \| rm <id>`, `iris session export <id> [--format md\|html] [...]` | 일부 | Hermes 쪽 미확인(`browse` · `repair` · `recover` 언급뿐). 이름 바꾸기 · 통계 · 일괄 정리 · 복구 명령이 없다(이름 바꾸기는 웹 대화 메뉴 "이름 바꾸기") |
| `hermes insights` | 토큰 · 비용 · 활동 분석 | `iris usage [--days 30] [--project p] [--all]`, `iris usage --accounts [--since 5h\|24h\|7d\|<시각>]`, 웹 "기능 사용" 화면 | 일부 | Iris는 하네스 기능 사용과 계정별 작업 실행 사용량을 따로 본다. 메신저 출처별로 거르기가 없다 |
| `hermes import-agent` | OpenClaw · Claude Code · Codex CLI · Cursor 설정 가져오기 | — | 없음 | |
| `hermes claw` | OpenClaw 이전 | — | 없음 | |
| `hermes dashboard` | 웹 대시보드 실행(설정 · API key · 세션 관리) | `iris serve [--port 4747]` | 일부 | Hermes 쪽 미확인(대시보드 REST 목록 등 제목만). Iris 웹 화면은 `iris serve`가 함께 띄운다. 대시보드만 따로 켜고 끄기 · 비밀번호 설정 명령이 없다(접근 토큰으로 들어간다) |
| `hermes serve` | 헤드리스 백엔드 서버(JSON-RPC/WebSocket) | `iris serve [--port 4747]` | 일부 | Iris는 HTTP API와 스트림을 같은 서버가 낸다. JSON-RPC/WebSocket 백엔드만 따로 띄우는 명령은 없다 |
| `hermes webapp` | 게이트웨이가 서빙하는 데스크톱 작업 공간을 브라우저로 열기 | `iris serve [--port 4747]`, 웹 "대화" 화면 | 일부 | 웹 화면은 늘 `iris serve`에 있다. 빌드 · 열기 · 로그아웃 옵션이 없다 |
| `hermes desktop` (별칭 `gui`) | Electron 데스크톱 앱 빌드 · 실행 | — | 없음 | Hermes 쪽 미확인(참조 문서에 한 줄뿐) |
| `hermes profile` | 프로필(격리된 Hermes 인스턴스) 관리 | `iris profile add --name <이름> --runner <실행기> ...`, `iris profile list \| set <프로필> [...] \| rm <프로필>`, 공통 `--home <폴더>` 또는 `IRIS_HOME` | 일부 | Hermes 쪽 미확인(`profile-commands.md` 따로 안 읽음). Iris 프로필은 실행기 · 계정 · 모델 · 지시문의 묶음이고, 격리된 인스턴스는 `--home`으로 따로 둔다. 복제 · 내보내기 · 가져오기 · 별칭이 없다 |
| `hermes worktree` | `-w`로 만든 git worktree 점검 · 정리 · 복원 | — | 없음 | 큐 작업의 worktree는 엔진이 만들고 치운다(`src/engine/git.ts`). 사람이 부르는 명령은 없다 |
| `hermes vault` | 자격 증명 볼트(로그인 · 카드 · 주소) 관리 | — | 없음 | Hermes 쪽 미확인(금고 키 보관 세부). Iris 키체인 보관은 연결 계정 비밀값만이다 |
| `hermes completion` | 셸 자동 완성 스크립트 출력 | — | 없음 | |
| `hermes pm` | 고정된 도구 · Python 의존성 환경 관리 | — | 없음 | |
| `hermes update` | 최신 안정판(또는 고른 채널)으로 업데이트 | — | 없음 | Hermes 쪽 미확인(updating.md 세부) |
| `hermes uninstall` | Hermes 제거 | — | 없음 | `iris service uninstall`은 자동 시작만 지운다 |
| 플러그인이 더하는 명령 | 플러그인 설치 시 생기는 명령(`hermes honcho` 등) | — | 없음 | Hermes 쪽 미확인(이름만 모음). Iris에는 플러그인 체계가 없다 |

목록 76줄 · 표 76줄 · 있음 0 / 일부 27 / 없음 47 / 해당 없음 2 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 26

## 2. 슬래시 명령

Hermes는 세션 안에서 치는 `/명령`이다. Iris에서 대화 안의 명령은 웹 입력칸과 `iris chat`이 함께 받는 것(`/project` `/profile` `/model` `/mode` `/continue` `/help`), `iris chat`만 받는 것(`/file` `/image` `/compact` `/exit` `/quit`), Discord 채널의 `!` 명령(`!new` `!stop` `!status` `!task` `!help`)이다. 모르는 `/낱말`은 보내지 않고 안내한다(`parseCommand`). 대응이 CLI 명령 · 웹 단추면 다른 점에 그렇게 적는다.

목록 2절의 "어디서" 칸(CLI · 메신저)은 이 표에 옮기지 않았다. 목록의 "확인하지 못한 것"에 그 칸이 문서끼리 어긋난다는 항목이 있다(classic CLI에서 되는 명령의 범위) — 5단계의 "Hermes 쪽 미확인 항목" 절이 다룬다.

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| `/new [name]` (별칭 `/reset`) | 새 세션 시작(새 ID · 빈 기록) | 웹 "새 대화" 단추, Discord `!new [지시]` | 일부 | `iris chat` 안에는 새 대화 명령이 없다(다시 실행한다) |
| `/clear` | 화면을 지우고 새 세션 | — | 없음 | |
| `/history` | 대화 기록 보기 | `iris session show <id>`, 웹 "대화" 화면 | 일부 | 슬래시가 아니라 CLI · 웹 |
| `/save <json\|md\|html> [filename] [redact]` | 현재 세션을 JSON · Markdown · HTML로 내보내기 | `iris session export <id> [--format md\|html] [--from <메시지 번호>] [--to <메시지 번호>] [--out <파일>]`, 웹 "대화 내보내기" 단추 | 일부 | Hermes 쪽 미확인(일부 문서에서 언급뿐). 슬래시가 아니라 CLI · 웹. JSON과 비밀값 가림 옵션이 없고 범위 고르기가 있다 |
| `/prompt` (별칭 `/compose`) | 다음 프롬프트를 `$EDITOR`에서 작성 | — | 없음 | |
| `/retry` | 마지막 메시지 다시 보내기 | — | 없음 | `iris task retry <id>`는 큐 작업용이다 |
| `/undo` | 마지막 주고받기 한 쌍 지우기 | — | 없음 | |
| `/rewind [N \| fork N]` | 이전 메시지를 골라 고쳐 다시 보내거나 그 지점에서 분기 | — | 없음 | Hermes 쪽 미확인(TUI `--tui-native` 모드 이름만) |
| `/title [name]` | 세션 제목 설정 · 보기 | 웹 대화 메뉴 "이름 바꾸기" | 일부 | 웹만. 명령이 없다 |
| `/compress [here [N] \| focus topic]` | 수동 컨텍스트 압축 | `/compact` (`iris chat`만) | 일부 | native 실행기만 Iris가 줄인다(claude · codex · agy는 그 CLI가 스스로). `here N` · `focus`가 없고 웹 입력칸에는 없다 |
| `/rollback [number]` | 파일 시스템 체크포인트 목록 · 복원 | — | 없음 | |
| `/diff [staged\|all\|session] [--stat] [path…]` | 작업 폴더의 git 변경 보기 | `iris task diff <id>` | 일부 | 슬래시가 아니라 CLI이고 큐 작업의 변경만 본다. 대화의 변경은 없다 |
| `/backup [snapshot\|export\|import]` | 상태 스냅샷과 프로필 보관 파일 | — | 없음 | |
| `/stop` | 진행 중인 턴을 끊고 백그라운드 프로세스 · 하위 에이전트 종료 | `iris chat`에서 Ctrl+C, 웹 입력칸의 멈춤 단추, Discord `!stop`, `iris session stop <id>` | 일부 | 슬래시가 아니다. 그 대화의 `process` 도구로 띄운 프로세스까지 끝내는지는 확인하지 못했다 |
| `/pause [reason \| off]` | 전역 비상 정지(세션 안 형태) | — | 없음 | |
| `/discard [admission_id]` | 게이트웨이 재시작으로 잃은 턴을 버려 대기 중인 프롬프트가 진행되게 함 | — | 없음 | |
| `/queue <prompt>` (별칭 `/q`) | 다음 턴으로 프롬프트 대기(목록 · 고치기 · 지우기 · 옮기기) | 다른 대화 · 우편함에서 온 요청, Codex · agy 실행기로 도는 대화에 보낸 메시지 | 일부 | 슬래시가 없다. 사용자가 도는 중에 보낸 말은 대기하지 않고 지금 실행에 합쳐진다(`/steer` 줄). 따로 차례를 기다리는 것은 출처가 있는 요청(`src/core/sessions.ts`의 `takeSteer`가 `origin`이 있는 것은 합치지 않음)과 Codex · agy 실행기 대화(`src/agent/cli-turn.ts`가 `steer`를 Claude Code 실행기에서만 부름)뿐이다. 대기 목록을 보거나 고치거나 순서를 바꾸는 명령이 없다 |
| `/steer <prompt>` | 다음 도구 호출 뒤에 끼워 넣는 중간 지시 | 도는 중에 보낸 메시지(웹 입력칸 · `iris chat`) — "진행 중 피드백" | 일부 | Hermes 쪽 미확인(일부 문서에서 언급뿐). 슬래시가 아니라 도는 중에 보내면 늘 이렇게 된다: `src/core/sessions.ts`의 `takeSteer`가 꺼내 본체 루프는 다음 모델 호출 앞에(`src/agent/loop.ts`의 `absorb`), Claude Code 실행기는 다음 단계 사이에(`src/agent/cli-turn.ts`의 `steer`) 끼워 넣는다. Codex · agy 실행기 대화는 합치지 않고 다음 차례로 돈다 |
| `/goal <text>` | 지속 목표: 판정 모델이 완료 여부를 보고 자동 계속 | — | 없음 | Hermes 쪽 미확인(일부 문서에서 이름만) |
| `/loop [interval] <prompt> [--times N] [--forever] [--later] [--until <cond>]` | 이 세션에서 프롬프트를 주기적으로 다시 실행 | — | 없음 | Hermes 쪽 미확인(일부 문서에서 찾지 못함). `iris schedule`은 대화가 아니라 큐 작업을 만든다 |
| `/refine [focus]` | 기억 · 스킬 자기 개선 검토를 지금 실행 | — | 없음 | Iris 회고 학습은 설정(`iris settings --learning auto\|propose\|off`)대로 돌 뿐, 지금 돌리는 명령이 없다 |
| `/review [instructions]` | 방금 다룬 작업을 독립 검토 하위 에이전트에게 맡김 | 대화 도구 `request_review` | 일부 | Hermes 쪽 미확인(들어온 판이 근사치). 사용자가 치는 명령이 아니라 대화 에이전트가 부르는 도구다 |
| `/moa <prompt>` | 기본 Mixture of Agents 프리셋으로 한 번 실행 | — | 없음 | |
| `/resume [all] [full] [search <q> \| number\|name\|id]` | 이전 대화로 돌아가기 | `iris chat --resume <세션 id>`, 웹 "대화" 화면의 대화 목록 · "대화 찾기" | 일부 | Hermes 쪽 미확인(`/resume search`의 들어온 판). 대화 안에서 전환하는 명령이 없다 |
| `/redraw` | 화면 전체 다시 그리기 | — | 해당 없음 | `iris chat`은 전체 화면 TUI가 아니라 줄 단위 입력(readline)이다 |
| `/status` | 세션 정보(모델 · 프로필 · ID · 토큰 등)와 세션 요약 | Discord `!status`, `iris status`, 웹 "대화" 화면의 설정 줄 | 일부 | 대화 안의 명령이 아니다. `!status`는 작업 · 확인함 현황과 채널의 대화 상태이고 토큰은 싣지 않는다 |
| `/context [all]` (별칭 `/ctx`) | 컨텍스트 창 사용 내역(범주별) | — | 없음 | |
| `/agents` (별칭 `/tasks`) | 이 세션의 활성 에이전트 · 실행 중 작업 | — | 없음 | |
| `/bg <prompt>` | 별도 백그라운드 세션에서 실행, 끝나면 결과 전달 | `iris task add --project <프로젝트> "<제목>" ...`, Discord `!task 제목` | 일부 | 슬래시가 아니다. 큐 작업으로 돌고 결과는 같은 대화가 아니라 작업 화면 · 확인함 · 알림으로 온다 |
| `/btw <question>` | 대화를 끊지 않고 곁가지 질문 | — | 없음 | |
| `/branch [--here] [name]` (별칭 `/fork`) | 세션을 독립 사본으로 분기 | `/continue project <번호 · 이름 \| ->`, `/continue profile <번호 · 이름>` | 일부 | Hermes 쪽 미확인(일부 문서에서 언급뿐). 프로젝트나 프로필을 바꿀 때만 되고, 사본이 아니라 발췌를 들고 새 대화로 간다 |
| `/worktree [new [name]\|list]` | 세션 도중 격리 git worktree 확인 · 생성 | — | 없음 | 큐 작업만 엔진이 worktree를 만든다 |
| `/handoff <platform>` | 현재 세션을 메신저 플랫폼으로 넘김 | — | 없음 | 대화 도구 `handoff`는 다른 대화에 일을 넘기는 것이지 플랫폼 이동이 아니다 |
| `/journey [list\|delete <id>\|edit <id>]` (별칭 `/learning`, `/memory-graph`) | 배운 스킬 · 기억 타임라인 | 웹 "학습" 화면, `iris lesson list` | 일부 | Hermes 쪽 미확인(일부 문서에서 언급뿐). 슬래시가 아니라 웹 · CLI이고 타임라인이 아니라 목록이다 |
| `/config` | 현재 설정 보기 | `iris settings` | 일부 | 슬래시가 아니라 CLI |
| `/model [model \| provider:model \| custom:name:model \| @preset/<slug>]` | 모델 보기 · 전환(`--global`, `--once`, `--reasoning`, `reset` 등) | `/model`, `/model <이름 \| ->` | 일부 | 이 대화에만 바뀐다. "-"가 프로필 기본으로 돌아가기다. 저장 · 다음 턴만 · 공급자 · 추론 강도 플래그가 없다 |
| `/personality [name]` | 성격 오버레이 설정 | `/profile <번호 · 이름>`(첫 메시지 전), 프로필의 `--instructions <글>\|@파일` | 일부 | 지시문은 프로필에 붙어 있어 첫 메시지 뒤에는 못 바꾼다(그 뒤는 `/continue profile`) |
| `/verbose [off\|new\|all\|verbose\|log]` | 도구 진행 표시 수준 | 웹 "대화 보기" 메뉴 | 일부 | 웹만. 명령이 없다 |
| `/fast [normal\|fast\|auto\|cold\|status]` | Fast mode | — | 없음 | |
| `/reasoning [level\|show\|hide\|full\|clamp] [--global]` | 추론 강도와 표시 방식 | 프로필의 `--effort low\|medium\|high\|xhigh\|max`(native 전용) | 일부 | 슬래시가 아니라 프로필 설정. 대화 중 바꾸기 · 표시 방식이 없다 |
| `/skin` | 스킨 · 테마 보기 · 바꾸기 | — | 없음 | |
| `/statusbar` (별칭 `/sb`) | 상태 막대 켜고 끄기 | — | 없음 | |
| `/voice [on\|off\|tts\|status]` (+ `join\|channel\|leave`) | 음성 모드 · 음성 답변 | — | 없음 | Hermes 쪽 미확인(voice-mode 문서 일부만 읽음) |
| `/yolo` | YOLO 모드 토글(위험 명령 승인 생략) | `/mode auto` | 일부 | 자동에서도 외부 공개 · 되돌리기 어려운 동작은 승인을 받는다 |
| `/approvals [manual\|smart\|off]` | 위험 명령 승인 모드 보기 · 설정 | `/mode <plan\|ask\|edit\|auto>`, 웹 설정 줄 "승인 방식" | 일부 | 단계가 넷(계획 · 묻기 · 수정 자동 · 자동)이고 대화마다 둔다. 도는 중이면 다음 턴부터 |
| `/footer [on\|off\|status]` | 최종 답 아래 런타임 정보 표시 | — | 없음 | |
| `/busy [queue\|steer\|interrupt\|status]` | 작업 중에 온 메시지 처리 방식 | — | 없음 | 처리 방식을 고르는 설정이 없다. 사용자의 말은 늘 지금 실행에 합쳐지고(`/steer` 줄), 출처가 있는 요청과 Codex · agy 실행기 대화는 늘 다음 차례로 돈다(`/queue` 줄) |
| `/autoprune [on\|off\|later\|status]` | 끝난 옛 세션 자동 정리 여부 | — | 없음 | |
| `/timestamps [on\|off\|status]` | 메시지에 `[HH:MM]` 표시 | — | 없음 | |
| `/wake [on\|off\|status]` | "Hey Hermes" 호출어 듣기 토글 | — | 없음 | Hermes 쪽 미확인(호출어 판 · wake-word 문서 일부) |
| `/tools [list\|disable\|enable] [name…]` | 세션의 도구 켜고 끄기 | — | 없음 | |
| `/toolsets` | 도구 묶음 목록 | — | 없음 | |
| `/browser [connect\|disconnect\|status]` | 실행 중인 Chromium 계열 브라우저에 CDP 연결 | `iris mcp add browser --preset browser` | 일부 | Hermes 쪽 미확인(browser 문서 세부). 슬래시가 아니라 CLI이고, 띄운 브라우저에 붙는 것이 아니라 브라우저 도구(Playwright MCP)를 더한다 |
| `/skills …` | 스킬 검색 · 설치 · 관리, 쓰기 승인 검토 | `iris skill ...`, 웹 "스킬" 화면 | 일부 | 슬래시가 아니라 CLI · 웹 |
| `/memory [pending\|approve\|reject\|approval]` | 기억 쓰기 승인 대기분 검토 · 승인 게이트 토글 | `iris lesson approve <id>`, 웹 "학습" 화면의 "승인" 단추 | 일부 | 슬래시가 아니라 CLI · 웹. 승인 게이트를 끄고 켜는 것이 없다 |
| `/bundles` | 스킬 묶음 목록 | — | 없음 | |
| `/learn <source>` | 폴더 · URL · 방금 한 작업에서 재사용 스킬을 뽑아 만듦 | 대화 도구 `save_skill` | 일부 | 대화 에이전트가 부르는 도구다. 폴더 · URL을 주는 사용자 명령이 없다 |
| `/plan [task]` | 실행 없이 구현 계획을 Markdown 파일로 작성 | `/mode plan` | 일부 | 읽기만 하고 계획을 대화로 설명한다. 파일로 저장하지 않는다 |
| `/init [notes]` | 저장소를 훑어 `AGENTS.md` 생성 · 갱신 | — | 없음 | `iris init`은 Iris 데이터 홈을 만든다 |
| `/cron` | 예약 작업 관리 | `iris schedule ...`, 웹 "예약 실행" 화면, 대화 도구 `propose_schedule` | 일부 | 슬래시가 아니라 CLI · 웹. 대화에서는 에이전트가 제안하고 확인함에서 승인한다 |
| `/suggestions [accept\|dismiss N\|catalog\|clear]` (별칭 `/suggest`) | 제안된 자동화 검토 · 수락 | "확인함" 화면, `iris inbox resolve <id> <선택>` | 일부 | 대화 도구 `propose_task` · `propose_schedule`의 제안이 확인함에 온다. 카탈로그가 없다 |
| `/blueprint [name] [slot=value …]` (별칭 `/bp`) | 블루프린트 템플릿으로 자동화 만들기 | — | 없음 | |
| `/curator [status\|run\|pin\|archive]` | 스킬 백그라운드 정리 제어 | — | 없음 | |
| `/kanban <action>` | 대화 안에서 kanban 보드 조작 | 대화 도구 `propose_task`, Discord `!task 제목` | 일부 | Hermes 쪽 미확인(kanban 세부). 대화에서는 큐 작업 제안 · 넣기만 된다. 배정 · 완료 등은 `iris task ...` |
| `/connectors` | 커넥터 계정 목록(이름 바꾸기 · 추가 · 해제) | 웹 "연결 계정" 화면, `iris connect ...` | 일부 | Hermes 쪽 미확인(일부 문서에서 언급뿐). 슬래시가 아니라 웹 · CLI |
| `/reload [mcp\|skills]` | `.env` · MCP 서버 · 스킬 폴더 다시 읽기 | — | 없음 | |
| `/plugins [update\|auto-update [on\|off]]` | 플러그인 상태 · 업데이트 | — | 없음 | Iris에는 플러그인 체계가 없다 |
| `/pet [list\|hatch <description>\|<slug>]` | petdex 마스코트 | — | 없음 | |
| `/help [page \| text]` | 명령 도움말 | `/help`, Discord `!help` | 있음 | 범주 · 필터 · 쪽 나누기는 없다(명령이 적다) |
| `/palette` | 퍼지 명령 팔레트(`Ctrl+P`) | — | 없음 | |
| `/version` | 버전 · 빌드 · 환경 정보 | `iris version`, 웹 "시스템" 화면의 "실행 중인 버전" | 일부 | 슬래시가 아니라 CLI · 웹 |
| `/whoami` | 내 슬래시 명령 권한 수준(admin/user) | — | 해당 없음 | Iris에는 명령 권한 단계가 없다(Discord는 허용 사용자 ID만 받는다) |
| `/usage` | 토큰 · 비용 · 세션 시간, 공급자 계정 한도 | `iris account usage`, `iris usage --accounts ...`, 웹 대화 화면의 "계정 · 한도 자세히" | 일부 | Hermes 쪽 미확인(사용량 · 비용 표시 설명을 일부 문서에서 못 찾음). 슬래시가 아니라 CLI · 웹 |
| `/billing [topup\|upgrade]` | Nous 잔액 · 요금제 | — | 해당 없음 | Nous 요금제(Hermes 쪽 서비스)와 잇지 않는다 |
| `/login` | Nous 계정 로그인 | — | 해당 없음 | Nous 계정(Hermes 쪽 서비스)과 잇지 않는다 |
| `/insights [days]` | 사용 분석(기본 최근 30일) | `iris usage [--days 30] ...`, 웹 "기능 사용" 화면 | 일부 | Hermes 쪽 미확인(일부 문서에서 언급뿐). 슬래시가 아니라 CLI · 웹 |
| `/update` | Hermes 업데이트 | — | 없음 | |
| `/platforms [list\|pause <name>\|resume <name>]` | 메신저 어댑터 상태, 재연결 멈춤 · 재개 | `iris discord ... on \| off \| status`, 웹 "Discord" 화면 | 일부 | 플랫폼은 Discord 하나. 슬래시가 아니라 CLI · 웹 |
| `/paste` | 클립보드 이미지 첨부 | 웹 입력칸에 붙여 넣기 | 일부 | 웹만(붙여 넣은 파일을 첨부한다). `iris chat`에는 없다 |
| `/copy [number]` | 마지막(또는 N번째 전) 답을 클립보드로 | 웹 "답 복사" | 일부 | 웹만, 답마다 단추다 |
| `/image <path>` | 다음 프롬프트에 로컬 이미지 첨부 | `/image <파일>` (`iris chat`), `/file <파일>`, 웹 "파일 붙이기" | 있음 | |
| `/debug [upload\|nous upload\|local]` | 디버그 보고 | — | 없음 | |
| `/profile` | 활성 프로필 이름 · 홈 폴더 | `/profile` | 일부 | 지금 프로필과 고를 수 있는 프로필을 보인다. Iris 프로필은 실행기 · 계정 · 모델 묶음이라 홈 폴더가 없다 |
| `/quit` (별칭 `/exit`) | CLI 종료(`--delete`는 기록까지 삭제) | `/exit`, `/quit` (`iris chat`) | 일부 | 기록 지우기는 따로 `iris session rm <id>` |
| `/<skill-name>` | 설치된 스킬을 명령으로 불러오기 | — | 없음 | 스킬은 대화 에이전트가 `load_skill` 도구로 부른다. 모르는 `/낱말`은 보내지 않는다 |
| `/<bundle-name>` | 스킬 묶음 한 번에 싣기 | — | 없음 | |
| 빠른 명령(`quick_commands`) | 사용자 정의 명령(셸 실행 또는 별칭) | — | 없음 | |
| `/terminal-setup` | 터미널 키 바인딩 설치 | — | 없음 | |
| `/answer ID TEXT` | classic CLI에서 에이전트의 질문(clarify)에 답 | "확인함" 화면, `iris inbox resolve <id> <선택> [--note <메모>]` | 일부 | 대화 도구 `ask_user`의 물음은 확인함에 온다. 슬래시가 아니라 웹 · CLI |
| `/delegation [default \| …]` | 하위 에이전트 위임 방식 전환(플러그인) | — | 없음 | 위임은 대화 도구 `delegate` 하나다 |
| `/thread` | Discord에서 격리된 대화 스레드 만들기 | — | 없음 | Iris는 채널마다 대화 하나다(`iris discord bind --channel <채널 ID> ...`, 새로 시작은 `!new`) |
| `/start` | 플랫폼이 자동으로 보내는 첫 인사 명령 | — | 해당 없음 | 그런 첫 인사를 보내는 플랫폼과 잇지 않는다(Iris는 Discord만) |
| `/sethome` | 현재 채팅을 home channel(전달 대상)로 지정 | `iris discord setup ... [--notify-channel <채널 ID>]` | 일부 | 채팅 안 명령이 아니라 CLI 설정이다 |
| `/topic [off\|help\|session-id]` | 사용자 주도 다중 세션 토픽 모드 | — | 없음 | |
| `/mute [duration]` | 이 채팅 음소거 토글 | — | 없음 | |
| `/approve [session\|always]` | 대기 중인 위험 명령 승인 실행 | "확인함" 화면의 승인(한 번 허용 · 계속 허용), Discord 확인 요청 단추, `iris inbox resolve <id> <선택>` | 일부 | 슬래시가 아니다. "계속 허용"은 그 대화 안에서만이고 영구 허용 목록은 없다(`src/core/tasks.ts`의 `sessionOutcome`) |
| `/deny` | 대기 중인 위험 명령 거부 | "확인함" 화면의 거부, `iris inbox resolve <id> deny [--note <메모>]` | 일부 | 거부는 같다. 슬래시가 아니라 확인함 · CLI에서 한다 |
| `/restart` | 진행 중인 실행을 비운 뒤 게이트웨이 재시작 | — | 없음 | |

목록 98줄 · 표 98줄 · 있음 2 / 일부 43 / 없음 48 / 해당 없음 5 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 16

## 3. 기능

## Iris에만 있는 것
