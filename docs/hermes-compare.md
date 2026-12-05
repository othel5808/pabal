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

목록 3절의 영역 순서와 소분류(####) 그대로 옮겼다. 목록의 "켜는 법" · "출처" · "더해진 버전" 칸은 옮기지 않았다. 대화 에이전트의 도구 이름은 `src/agent/tools.ts` · `src/agent/harness-tools.ts`의 것이다.

### 3.1 대화 · 실행 방식

Hermes는 게이트웨이가 세션을 소유하고 CLI · TUI · 메신저가 붙는다. Iris의 대화는 DB의 대화(`sessions`)와 요청(`turns`)으로 남고, 웹 "대화" 화면 · `iris chat` · Discord 채널이 그것을 쓴다. 요청은 `src/agent/runner.ts`가 돌린다(`iris chat`은 자기 프로세스에서 돌린다 — `src/cli/chat.ts`의 `send`).

#### 대화 · 실행 방식

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 대화형 CLI — 게이트웨이 클라이언트 (classic CLI) | 터미널 대화 화면. 에이전트는 게이트웨이에서 돌고 CLI는 WebSocket으로 붙어, 터미널을 닫아도 받은 일은 계속된다. 이 모드의 슬래시 명령은 열 개뿐 | `iris chat [--project <p>] [--profile <p>] [--mode plan\|ask\|edit\|auto]`, `iris chat --resume <세션 id>` | 일부 | Hermes 쪽 미확인(classic CLI에서 되는 슬래시 명령 · 옵션이 문서끼리 어긋남). `iris chat`은 서버에 붙지 않고 요청을 자기 프로세스에서 돌린다. 터미널을 닫은 뒤에도 그 요청이 이어지는지는 확인하지 못했다(재시작으로 끊긴 요청은 `runner.recover`가 다시 큐에 넣는다) |
| 단발 질의 (single query) | 대화 없이 한 번 묻고 끝낸다. 파일 · stdin 입력, `oneshot` 출처로 저장하고 고르기 화면에서 숨김 | `iris chat [...] "한 번만 보낼 메시지"`, 메시지 없이 표준 입력을 넘기면 그 글을 한 번 보냄(`src/cli/chat.ts`의 `chatCmd`) | 일부 | stdin 입력은 된다(메시지 인자가 없고 입력이 터미널이 아닐 때). 파일 내용을 질의로 읽는 옵션은 없다(`--file`은 파일을 첨부로 붙인다). 단발 대화를 따로 표시해 숨기는 것도 없다 |
| 작업 중 입력 처리 · 대기열 (busy input mode, /queue) | 일하는 중에 보낸 입력을 interrupt · queue · steer 가운데 고른 방식으로 처리. 대기열 목록 · 고치기 · 옮기기, 모든 화면이 함께 봄 | 도는 중에 보낸 메시지(웹 입력칸 · `iris chat`) — "진행 중 피드백", 웹 입력칸의 멈춤 단추, `iris chat`의 Ctrl+C | 일부 | Hermes 쪽 미확인(`/steer`는 일부 문서에서 언급뿐). 방식을 고를 수 없다: 사용자의 말은 지금 실행에 합쳐지고(`src/core/sessions.ts`의 `takeSteer`), 출처가 있는 요청과 Codex · agy 실행기 대화만 다음 차례로 돈다. 대기열을 보거나 고치는 것이 없다 |
| 백그라운드 세션 · 곁가지 질문 (/bg, /btw) | `/bg`: 분리된 세션에서 돌리고 결과를 패널로. `/btw`: 대화를 끊지 않고 곁가지 질문 | `iris task add --project <프로젝트> "<제목>" ...`, Discord `!task 제목`, 대화 도구 `propose_task` | 일부 | `/bg`에 가까운 것은 큐 작업이고 결과는 작업 화면 · 확인함으로 온다. `/btw`에 맞는 것은 없다 |
| 셸 모드 (`!` Shell Mode) | `!`로 시작한 줄을 모델 없이 셸에서 바로 실행 | — | 없음 | `iris chat`의 `/` 명령에 셸 실행이 없다. Discord의 `!`는 Iris 명령(`!new` 등)이다 |
| 빠른 명령 (quick_commands) | 셸 실행이나 별칭이 되는 사용자 정의 명령 | — | 없음 | 사용자가 명령 · 별칭을 정하는 설정이 없다. `iris chat`의 `/` 명령은 정해진 것뿐이다(`src/core/chat-commands.ts`의 `COMMAND_HELP`) |
| 스킬 미리 싣기 (`-s`, `skills.auto_load`) | 고른 스킬을 첫 턴 전에 프롬프트에 싣는다. `--ignore-rules`로 규칙 · 기억 주입을 건너뜀 | `src/agent/system.ts`의 `buildSystem`(스킬 목록), `turnHints`(요청에 맞아 보이는 스킬 알림) | 일부 | 사람이 고른 스킬을 미리 싣는 옵션이 없다. 스킬은 이름 · 한 줄 설명만 늘 싣고, 요청 글에 맞으면(`matchSkills`) 그 턴에 불러 보라고 알린다. 규칙 · 교훈 주입을 끄는 옵션이 없다 |
| 격리 worktree 실행 · 정리 | 저장소의 `.worktrees/` 아래 일회용 worktree에서 실행. 깨끗하면 지우고 아니면 남김, 6시간마다 자동 정리 · 복원 | 큐 작업의 작업 폴더(`src/engine/git.ts`) | 일부 | Hermes 쪽 미확인(`-w`가 classic CLI에서 거부된다는 문서와 어긋남, `worktree:` 설정 동작 미확인). 대화에는 worktree 실행이 없다. 큐 작업은 엔진이 작업마다 worktree를 만들고 치우며, 사람이 부르는 정리 · 복원 명령은 없다 |
| 지속 목표 (/goal) | 판정 모델이 턴마다 끝났는지 보고 안 끝났으면 자동으로 이어 간다(기본 20턴) | — | 없음 | Hermes 쪽 미확인(일부 문서에서 이름만). Iris 대화는 호출 상한(`--max-turns N`)에 닿으면 정리하고 멈추며 "이어서"로 계속한다 |
| 목표 완료 계약 · 추가 기준 · 품질 게이트 | "끝"의 기준 다섯 칸, 진행 중 기준 덧붙이기, exit 0이어야 하는 셸 명령 게이트 | 프로젝트 `--verify <명령>`, `--chat-verify on\|off`(`src/agent/loop.ts`의 `chatVerify`) | 일부 | 통과해야 하는 명령만 비슷하다. 프로젝트마다 정하고(큐 작업 · 대화에서 바뀐 뒤 검증), 목표마다 계약 · 기준을 두는 것이 없다 |
| 반복 루프 (/loop) | 세션 안에서 프롬프트를 주기적으로 다시 실행(간격 · 횟수 · 멈춤 조건) | — | 없음 | Hermes 쪽 미확인(일부 문서에서 찾지 못함). `iris schedule`은 대화가 아니라 큐 작업을 만든다(3.7) |
| 컨텍스트 참조 (@ 문법) | 메시지 안에서 파일 · 줄 범위 · 폴더 · git diff · 커밋 · URL을 바로 붙인다 | `iris chat --file <파일>...`, `/file <파일>`, 웹 "파일 붙이기" | 일부 | 파일을 붙이면 모델에는 파일 위치가 간다. 줄 범위 · 폴더 · diff · URL을 글 안에서 펼치는 문법이 없다 |
| 이미지 붙여넣기 · 비전 경로 선택 | 클립보드 이미지 첨부. 비전이 없는 모델이면 보조 비전 모델의 설명문으로 바꾸고, 최근 이미지를 다시 보냄 | 웹 입력칸에 붙여 넣기, `iris chat --image <이미지 파일>...`, `/image <파일>`, 도구 `view_image` | 일부 | 이미지를 받지 못하는 모델이면 자리 표시 글로 바꿔 보낸다(`src/agent/providers/openai.ts`). 보조 비전 모델의 설명으로 바꾸기 · 다시 보낼 장수 설정이 없고, `iris chat`에는 클립보드 붙여 넣기가 없다 |
| 문서 추출 (read_file) | `read_file`이 ipynb · docx · xlsx · SQLite(선택 변환기로 PDF 등)를 Markdown으로 바꿔 읽음 | 도구 `read_file` | 일부 | 텍스트 파일만 읽고 이진 파일은 거절한다(`src/agent/tools.ts`의 `readFile`). 문서 변환이 없다 |
| 산출물 모드 (Deliverable Mode) | 메신저 응답 글의 파일 절대 경로를 찾아 그 파일을 첨부로 올린다 | — | 없음 | Discord 답에 파일을 올리는 코드를 찾지 못했다(`src/gateway/discord.ts`는 받은 첨부만 다룬다) |

목록 15줄 · 표 15줄 · 있음 0 / 일부 10 / 없음 5 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 5

#### 세션

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 세션 저장 · 목록 · 이름 | 모든 대화를 SQLite(FTS5)에 출처 태그와 함께 저장. 첫 주고받기 뒤 제목 자동 생성, 제목은 유일 | `iris session list [--all]`, 웹 "대화" 화면의 대화 목록, 웹 대화 메뉴 "이름 바꾸기" | 일부 | 대화는 Iris DB(`sessions` · `messages`)에 있다. 제목은 첫 메시지 앞 60자로 정해지고 모델이 짓지 않는다(`src/core/sessions.ts`). 출처별 거르기 · 통계 · 전문 검색 색인이 없다 |
| 세션 이어가기 (resume) | 마지막 · 제목 · ID로 이어 감. 터미널별 이어 가기, 작업 폴더 되돌림, 최근 주고받기 요약 표시 | `iris chat --resume <세션 id>`, 웹 "대화" 화면의 대화 목록 | 일부 | Hermes 쪽 미확인(`--no-restore-cwd`가 classic CLI에서 거부된다는 문서와 어긋남). ID로만 이어 가고, 이어 갈 때 마지막 답 한 줄을 보인다(`src/cli/chat.ts`의 `lastAnswerLine`). 마지막 · 제목으로 고르기가 없다 |
| 한 세션을 여러 화면에서 함께 | 같은 대화를 CLI · TUI · 데스크톱 · 메신저에서 동시에 열고 어디서 보낸 턴이든 한 기록에 합침 | 웹 "대화" 화면, `iris chat --resume <세션 id>` | 일부 | 같은 대화를 웹과 `iris chat`에서 열 수 있다(대화 · 요청이 같은 DB에 있다). Discord 채널은 채널마다 따로 된 대화다 |
| 메신저로 대화 넘기기 (/handoff) | CLI의 진행 중 대화를 메신저 홈 채널로 옮김(같은 세션) | — | 없음 | 대화 도구 `handoff`는 다른 대화에 일을 넘기는 것이지 플랫폼 이동이 아니다 |
| 세션 내보내기 | 한 세션 또는 여러 세션을 jsonl · md · html · trace로. 사용자 프롬프트만 뽑기, 비밀 가리기 | `iris session export <id> [--format md\|html] [--from <메시지 번호>] [--to <메시지 번호>] [--out <파일>]`, 웹 "대화 내보내기" 단추 | 일부 | Hermes 쪽 미확인(`/save`는 일부 문서에서 언급뿐). 한 대화씩 md · html만 된다. 여러 대화 · jsonl · 사용자 글만 · 비밀 가림 · 올리기가 없고 범위 고르기가 있다 |
| 세션 삭제 · 정리 · 보관 · 고정 | 삭제, 조건별 일괄 정리, 보관(숨김), 고정, 자동 정리 | `iris session rm <id>`, 웹 대화 메뉴 "삭제" | 일부 | 하나씩 지우기만 된다. 일괄 정리 · 보관 · 고정 · 자동 정리가 없다 |
| 다른 CLI의 대화 가져오기 (Claude Code · Codex CLI) | Claude Code · Codex CLI의 대화 기록을 새 세션으로 복사 | — | 없음 | 다른 CLI의 대화 기록을 읽어 들이는 명령이 없다(`iris session`은 list · show · stop · rm · export) |
| 지난 대화 검색 도구 (session_search) | 에이전트가 지난 세션을 FTS5로 찾고 앞뒤 메시지를 훑음(검색 · 스크롤 · 세션 읽기 · 최근 목록) | 대화 도구 `recall` | 일부 | 낱말이 모두 든 메시지를 최근 것부터 찾는다(`src/agent/recall.ts`의 `searchHistory`, 색인 없는 LIKE 검색). 범위는 이 프로젝트 또는 전체. 앞뒤 넘겨 보기 · 세션 통째 읽기가 없다 |
| 진행 중 세션의 프롬프트 새로 고침 | 첫 턴에 만든 시스템 프롬프트를 다음 턴에 다시 만들게 하는 명령 | — | 없음 | Iris도 시스템 글을 대화 시작 때 한 번 만들어 고정한다(`src/agent/loop.ts`의 `runTurn`). 다시 만드는 명령은 없고, 요청에 맞는 교훈 · 스킬은 턴마다 `turnHints`로 덧붙인다 |
| 잃은 턴 처리 · 저장소 복구 명령 | 게이트웨이가 턴 도중 멈추면 결과 불명으로 남겨 버릴 때까지 막음. 라우팅 · 저장 프롬프트 · 프로필 상태 복구, 저널 전환 | `src/agent/runner.ts`의 `recover` | 일부 | Hermes 쪽 미확인(`sessions repair` · `recover`는 언급뿐). Iris는 재시작 때 끊긴 요청을 다시 큐에 넣어 저장된 지점부터 이어 간다. 버리기 · 저장소 복구 명령이 없다 |

목록 10줄 · 표 10줄 · 있음 0 / 일부 7 / 없음 3 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 3

3.1 전체: 목록 25줄 · 표 25줄 · 있음 0 / 일부 17 / 없음 8 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 8

### 3.2 승인 · 보안

Iris의 대화 도구 승인은 `src/agent/permissions.ts`의 `decide`가 정한다. 명령 글자가 아니라 동작 종류(읽기 · 쓰기 · 실행 · 외부 읽기 · 되돌리기 어려움 · 외부 공개)로 가르고(`src/agent/tools.ts`의 `classifyCommand`), 승인 방식은 넷이다(`/mode <plan|ask|edit|auto>`, 웹 설정 줄 "승인 방식"). 물음은 "확인함" 화면 · Discord 확인 요청 단추로 온다. 큐 작업의 작업자에게는 `git push` · `gh`의 공개 명령을 막는 대리 스크립트를 앞세운다(`src/engine/guard.ts`의 `ensureShims`).

#### 승인 · 보안

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 위험 명령 승인 모드 (`approvals.mode`) | 위험 패턴과 대조. `smart`(보조 LLM이 위험도 판정) · `manual`(늘 물음) · `off`. 컨테이너 백엔드는 검사 건너뜀 | `/mode <plan\|ask\|edit\|auto>`, 프로필 `--mode plan\|ask\|edit\|auto`, `src/agent/permissions.ts`의 `decide` | 일부 | 모델이 위험도를 판정하는 방식이 없다. 동작 종류로 갈라 승인 방식에 따라 묻거나 허용한다 |
| YOLO 모드 | 그 세션의 위험 명령 물음을 전부 건너뜀(고정 차단 등은 남음). 세션에 저장 | `/mode auto` | 일부 | 자동에서도 외부 공개 · 되돌리기 어려운 동작 · 보호 경로 · 작업 폴더 밖 쓰기는 묻는다 |
| 고정 차단 목록 (Hardline Blocklist) | `rm -rf /`, 포크 폭탄, `mkfs`, `dd` 등은 어떤 설정으로도 실행 불가 | `src/agent/tools.ts`의 `shellBlocked`, `DESTRUCTIVE_RE` | 일부 | 승인 방식과 상관없이 막는 것은 키체인 읽기 · 연결 계정을 바꾸는 `iris connect`, 데이터 홈 건드리기뿐이다. `rm -rf` · `dd` · `mkfs` · 포크 폭탄은 "되돌리기 어려운 동작"으로 승인을 묻는다 |
| 게이트웨이 자기 중지/재시작 차단 | 감독되는 게이트웨이 안에서 게이트웨이를 멈추거나 재시작하는 명령을 거부 | — | 없음 | Iris 서버를 멈추는 명령을 따로 막지 않는다. `kill` · `pkill`은 "되돌리기 어려운 동작"으로 승인을 묻는다 |
| 사용자 거부 규칙 (`approvals.deny`) | glob 패턴에 맞는 터미널 명령을 무조건 차단 | — | 없음 | 사용자가 명령 패턴을 정해 막는 설정이 없다 |
| 승인 시간 제한 · 사람 없는 실행 | 답이 없으면 거부(기본 300초). 크론 · 한 번 질의 · 웹훅은 deny 또는 approve | `src/agent/permissions.ts`의 `decide`(`unattended`) | 일부 | 시간 제한이 없다(답할 때까지 기다린다). 지켜보지 않는 실행(큐 작업 · 리뷰)은 물을 것을 늘 거부한다. 자동 승인으로 바꾸는 설정은 없다 |
| 공유 채팅의 승인자 지정 | 메신저 채팅에서 누가 승인에 답할 수 있는지 정함 | `iris discord setup --user <내 사용자 ID>...` | 일부 | Hermes 쪽 미확인(`approvals.approvers`의 들어온 판). Discord는 허용 사용자 ID에 든 사람만 받는다(`src/gateway/discord.ts`의 `allowed`). 승인자를 따로 정하는 것은 없다 |
| 영구 허용 목록 · 승인 기록에서 제안 | "always" 승인을 설정에 저장, 지난 승인 기록으로 허용 목록 후보 제안 | "확인함" 화면의 "계속 허용" | 일부 | Hermes 쪽 미확인(`hermes approvals suggest`의 들어온 판). "계속 허용"은 그 대화 안에서만이고(`allowKey`) 외부 · 파괴적 동작은 똑같은 호출에만 적용된다. 영구 목록 · 제안이 없다 |
| 파괴적 슬래시 명령 · MCP 재적재 확인 | `/clear` `/new` `/undo` `/reload mcp` 전에 확인 | — | 해당 없음 | Iris에는 대화를 지우거나 되감는 슬래시 명령 · MCP 다시 읽기 명령이 없다(새 대화는 기존 대화를 남긴다) |
| `execute_code` 스크립트 통째 승인 | 스크립트 안의 하위 프로세스는 패턴 검사를 거치지 않으므로 스크립트 전체를 한 번 물음 | — | 해당 없음 | Iris에는 `execute_code` 같은 스크립트 실행 도구가 없다(3.5) |
| 파일 쓰기 안전 (보호 경로 · `HERMES_WRITE_SAFE_ROOT`) | 자격 증명 경로 쓰기를 차단, `.env`류 읽기 거부, 지정 폴더 밖 쓰기 강제 차단 | `src/agent/tools.ts`의 `protectedPath` · `commandGuard`, 작업 폴더 밖 판정 `resolvePath` | 일부 | 막지 않고 묻는다: 작업 폴더 안의 보호 경로(`.git` · `.ssh` · `.env` · 셸 설정 등)는 승인 방식과 상관없이 건별로, 작업 폴더 밖 쓰기도 묻는다. 셸 명령도 글자 모양으로 본다. 읽기는 막지 않는다 |
| 게이트웨이 사용자 인가 · DM 페어링 | 허용 목록 차례로 확인, 모르는 사용자에게 페어링 코드 | `iris discord setup --user <내 사용자 ID>...` | 일부 | 허용 사용자 ID 목록만 있다. 페어링 코드 · 전체 허용이 없다 |
| 환경 변수 · 자격 증명 파일 통과 | 자식 프로세스에서 민감한 환경 변수를 빼고, 스킬이 선언한 것만 통과. MCP 오류의 키를 가림 | `src/engine/guard.ts`의 `workerEnvFor`, `iris mcp add <이름> [--env <넘겨줄 환경 변수 이름>]... -- <명령> [인자…]` | 일부 | 셸 도구 · 작업자 환경에서 빼는 것은 `IRIS_` · `GIT_CONFIG_`로 시작하는 변수뿐이다. MCP 서버에는 고른 변수 이름만 넘긴다. 스킬 선언 · 오류 가림이 없다 |
| 웹사이트 차단 목록 · SSRF 보호 | 지정 도메인 차단, 사설망 · 루프백 · 메타데이터 주소 차단 | — | 없음 | `web_fetch`는 http(s)만 받고 주소 차단이 없다(`src/agent/tools.ts`의 `webFetch`) |
| 컨텍스트 파일 주입 검사 | AGENTS.md 등을 넣기 전에 주입 문구 · 숨은 주석 · 유출 시도 · 보이지 않는 글자 검사 | `src/agent/websearch.ts`의 `untrusted`, 메일 결과의 `<untrusted_mail_data>` 봉투, `src/skills/guard.ts`의 `scanSkill` | 일부 | 웹 · 메일 결과를 "자료이지 지시가 아님" 봉투에 넣고, 스킬은 설치 때 검사한다. 시스템 글에 넣는 글을 주입 문구로 검사하는 것은 없다 |
| 공급망 권고 검사 | 설치된 Python 패키지를 오염 버전 목록과 대조 | — | 없음 | `iris skill audit`는 설치한 스킬만 다시 검사한다 |

목록 16줄 · 표 16줄 · 있음 0 / 일부 10 / 없음 4 / 해당 없음 2 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 2

#### 체크포인트 · 되돌리기

세 줄 모두 같은 까닭으로 `없음`이다: Iris 대화에는 파일 스냅숏과 되돌리기가 없다. 큐 작업은 엔진이 만든 worktree에서 돌아 반영 전에는 원본 폴더가 바뀌지 않고, 변경은 `iris task diff <id>`로 본다 — 체크포인트 기능은 아니다.

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 체크포인트 (Checkpoints, v2) | 쓰기 · 파괴적 명령 전에 프로젝트를 그림자 git 저장소에 자동 스냅숏(기본 꺼짐) | — | 없음 | |
| 되돌리기 (`/rollback`) | 체크포인트 목록 · 복원(손 편집 보존) · 미리 보기 · 파일 하나 복원 | — | 없음 | |
| 체크포인트 저장소 관리 · 한도 | 개수 · 크기 한도, 자동 정리, 크기 보기 · 정리 · 삭제 명령 | — | 없음 | |

목록 3줄 · 표 3줄 · 있음 0 / 일부 0 / 없음 3 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 0

#### 자격 증명(볼트 · 풀)

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 자격 증명 볼트 (Passwords & Logins) | 로그인 페이지에서 아이디 · 비밀번호를 받아 암호화 저장하고 직접 채움(모델은 못 봄), TOTP | — | 없음 | Hermes 쪽 미확인(금고 키 보관 · 보장 범위). Iris의 키체인 보관은 연결 계정의 비밀값뿐이고(`iris connect secret <이름>`) 에이전트가 쓰지 않는다 |
| 1Password · Bitwarden · 실제 브라우저 로그인 연동 | `op` · `bw` CLI와 브라우저에 저장된 비밀번호도 채움 출처로 | — | 없음 | Hermes 쪽 미확인("내 프로필로 브라우징"이 들어온 판) |
| 카드 · 주소 채움 | 카드 · 주소를 저장해 결제 사이트에서만 채움(매번 승인) | — | 없음 | 카드 · 주소를 저장하거나 채우는 기능이 없다. 키체인 보관은 연결 계정의 비밀값뿐이다 |
| 자격 증명 풀 (Credential Pools) | 같은 공급자에 키 · OAuth 토큰 여럿, 429 · 402 · 401 때 다음 키로 자동 전환, 환경 변수 자동 수집 | `iris profile add ... [--fallback <계정>]...`, `src/core/routing.ts`의 `pickAccount` | 일부 | Hermes 쪽 미확인(풀의 세부 동작). 기본 계정이 한도 · 인증으로 막히면 프로필에 적은 대체 계정으로만 옮긴다. 공급자별 풀 · 키 자동 수집이 없다 |
| 풀 회전 전략 · 우선순위 | `fill_first` · `round_robin` · `least_used` · `random`, 우선순위 바꾸기 | `iris profile set <프로필> [--fallback <계정>]...` | 일부 | 순서는 기본 계정 다음 `--fallback`을 적은 차례 하나뿐이다. 전략 고르기가 없다 |

목록 5줄 · 표 5줄 · 있음 0 / 일부 2 / 없음 3 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 3

3.2 전체: 목록 24줄 · 표 24줄 · 있음 0 / 일부 12 / 없음 10 / 해당 없음 2 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 5

### 3.3 기억 · 학습

Iris의 기억은 "교훈"(DB `lessons`, 범위 전역 · 프로필 · 프로젝트 · 프로젝트×프로필)과 작업 일지다(`src/core/learning.ts`). 시스템 글에 예산 안에서 골라 싣는다(`buildSystem`의 "지침", `LESSON_BUDGET`).

#### 기억 · 학습

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 내장 기억(MEMORY.md · USER.md)과 `memory` 도구 | 에이전트 메모 · 사용자 프로필 두 파일을 세션 시작 때 고정 스냅샷으로. 도구로 add · patch · remove, 한도를 넘으면 오류 | 대화 도구 `remember`, `iris lesson add --scope ... "<내용>"`, 웹 "학습" 화면 | 일부 | `remember`는 한 문장을 교훈으로 저장한다(kind rule · fact · pitfall, scope project · global — global은 사용자 승인 뒤). 고치기 · 지우기 도구와 사용자 프로필 파일이 없다. 한도를 넘으면 오류가 아니라 예산 안에서 골라 싣고 나머지는 관련도로 턴마다 덧붙인다(`turnHints`) |
| 기억 쓰기 승인(`memory.write_approval`) | 켜면 기억 쓰기를 묻거나 대기열에 쌓아 승인 뒤 반영 | `iris settings --learning auto\|propose\|off`, `iris lesson approve <id>`, 웹 "학습" 화면의 "승인" 단추 | 일부 | propose면 회고에서 나온 교훈이 제안 상태로 남는다(`src/core/learning.ts`의 `applyReflection`). 거절 대신 `retire` · `rm`이 있다. 대화 안에서 켜고 끄는 명령이 없다 |
| 세션 검색(`session_search`) | 모든 세션을 FTS5로 저장 · 검색, 찾은 세션 안에서 앞뒤로 넘겨 봄 | 대화 도구 `recall` | 일부 | 3.1 "지난 대화 검색 도구"와 같다: 낱말이 모두 든 메시지를 LIKE로 찾고, 앞뒤 넘겨 보기가 없다. 작업 일지도 함께 보인다(`renderRecall`) |
| 학습 여정(`/journey`) | 스킬 · 기억을 시간순 타임라인으로(재생), 노드 목록 · 삭제 · 편집 | 웹 "학습" 화면, `iris lesson list [--all] \| show <id> \| ... \| rm <id>` | 일부 | Hermes 쪽 미확인(일부 문서에서 언급뿐). 교훈 목록이지 타임라인 · 재생이 아니고 스킬은 따로(`iris skill list`) |
| 백그라운드 자기개선 검토 | 턴 뒤 대화를 다시 읽어 기억 · 스킬을 저장 · 수정. 모델 · 토큰 상한 · 알림 수준 설정, 수동 `/refine` | `src/agent/loop.ts`의 `reflectSession`, `iris settings --learning auto\|propose\|off` | 일부 | 대화 요청이 끝난 뒤 회고가 교훈을 더하고 실렸던 교훈을 판정한다. 큐 작업은 리뷰 지적에서 배운다(`learnFromReview`). 스킬은 고치지 않고, 모델 · 상한 설정과 지금 돌리는 명령이 없다 |
| 외부 기억 제공자(Memory Providers) | 내장 기억과 나란히 외부 제공자 하나(Honcho · Mem0 등)를 켬 | — | 없음 | 외부 기억 제공자를 잇는 길이 없다 |
| Honcho 기억 | 대화를 추론해 사용자 모델을 쌓는 제공자, 도구 5개 | — | 없음 | 윗줄과 같다 |
| 마이크로 압축(micro-compaction) | 턴마다 가장 오래된 교환 하나를 누적 요약에 접어 넣음(기본 꺼짐) | `src/agent/loop.ts`의 `compact`, `/compact` (`iris chat`만) | 일부 | Iris는 native 실행기 대화가 창의 75%를 넘으면 한 번에 줄인다. 턴마다 조금씩 접는 방식은 없다 |

목록 8줄 · 표 8줄 · 있음 0 / 일부 6 / 없음 2 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 1

### 3.4 스킬

Iris 스킬은 Hermes 스킬과 같은 SKILL.md 형식이다. 데이터 홈의 `skills/`와 프로젝트의 `.iris/skills/`에서 읽는다(`src/agent/skills.ts`의 `listSkills`). Hermes용 스킬을 부르면 도구 이름 대응표를 덧붙인다(`readSkill`).

#### 스킬

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 스킬 불러 쓰기(점진적 공개) | SKILL.md를 필요할 때만 읽음. 설치한 스킬은 슬래시 명령이 되고 겹쳐 부를 수 있음. 바뀌면 알림 | 시스템 글의 "스킬" 목록(`buildSystem`), 대화 도구 `load_skill`(이름 · 딸린 파일) | 일부 | 스킬을 슬래시로 부르기 · 겹쳐 부르기 · 바뀜 알림 · 다시 읽기 명령이 없다 |
| 자료에서 스킬 배우기(`/learn`) | 폴더 · URL · 방금 한 작업에서 SKILL.md를 써 줌 | 대화 도구 `save_skill` | 일부 | 대화 에이전트가 절차를 스킬로 저장하는 도구다. 폴더 · URL을 주는 사용자 명령이 없다 |
| SKILL.md 선언 항목 | `platforms`, 도구 유무에 따른 조건부 노출, 필요한 환경 변수, 설정, 미디어 전달 표식 | `src/agent/skills.ts`의 `readOne` · `listSkills` | 일부 | `name` · `description` · `tags` · `platforms` · `triggers` · `metadata.hermes.tags`만 읽고, 이 컴퓨터에서 못 쓰는 `platforms`는 목록에서 뺀다. 조건부 노출 · 환경 변수 · 설정 · 전달 표식이 없다 |
| 외부 스킬 디렉터리 · 생성 위치 바꾸기 | 다른 폴더의 스킬을 함께 스캔, 새 스킬을 쓰는 곳 바꾸기 | — | 없음 | 스킬 폴더는 두 곳으로 정해져 있다(`listSkills`) |
| 프로젝트 로컬 스킬 | 저장소의 `.hermes/skills/` 등을 그 저장소 세션에만, 신뢰한 저장소만 · 매번 보안 스캔 | 프로젝트의 `.iris/skills/`(`listSkills`) | 일부 | 프로젝트 스킬이 같은 이름의 전역 스킬보다 앞선다. 신뢰 결정 · 읽을 때 검사가 없다 |
| 스킬 묶음(Skill Bundles) | 스킬 여러 개를 슬래시 명령 하나로 묶는 YAML | — | 없음 | 스킬을 묶는 형식이 없다. 스킬은 하나씩 `load_skill`로 부르고, 스킬을 슬래시로 부르는 길도 없다 |
| 에이전트가 스킬 관리(`skill_manage`)와 쓰기 승인 | 에이전트가 스킬을 만들고 고치고 지움(파일 단위 포함), 린터, 승인을 켜면 대기 | 대화 도구 `save_skill`, `src/agent/skills.ts`의 `writePendingSkill` · `approvePendingSkill` | 일부 | 만들기 · 같은 이름 고쳐 쓰기만 된다. 늘 승인 대기를 거친다(끄는 설정 없음). 지우기 · 딸린 파일 쓰기 · 린터가 없다 |
| Skills Hub(설치 · 검색 · 갱신 · tap) | 온라인 출처에서 찾아 설치, 설치마다 보안 스캔과 신뢰 등급, 직접 고친 스킬은 갱신에서 건너뜀, tap 추가, 게시 | `iris skill search <낱말…> [--source official\|github\|skills-sh\|clawhub]`, `iris skill inspect <식별자>`, `iris skill install <식별자> [--force]`, `iris skill update [<이름>] [--apply] \| rm <이름>`, `iris skill list \| show <이름> \| audit`, 웹 "스킬" 화면 | 일부 | 설치마다 검사하고 신뢰 등급(builtin · trusted · community · local)으로 정하며 dangerous는 `--force`로도 설치하지 않는다(`src/skills/guard.ts`의 `installAllowed`). 출처는 넷과 URL · `hermes/<이름>`. tap · 게시 · 스냅숏 내보내기가 없고, 직접 고친 스킬을 건너뛰는지는 확인하지 못했다 |
| 번들 스킬 동기화 · 초기화 · 빈 프로필 | 번들 스킬을 설치 · 업데이트 때 복사, 원본으로 되돌리기, 번들 없이 시작 | — | 없음 | Hermes 쪽 미확인(카탈로그 개수는 표 행 수로 센 근사치). 저장소에 함께 싣는 스킬이 없다(스킬은 `iris skill install`로만 들어온다) |
| Curator(스킬 자동 정리) | 에이전트가 만든 스킬을 사용 기록으로 stale · archived로 옮김, 통합, 보고서 | — | 없음 | 스킬을 자동으로 옮기거나 합치는 기능이 없다. 지우기는 사람이 `iris skill update [<이름>] [--apply] \| rm <이름>`의 `rm`으로 한다 |
| 스킬 보호 · 되돌리기(pin · lock · 백업 · 원장) | 보관 · 변경 막기, 스냅숏 · 롤백, 변경 원장 | — | 없음 | 스킬 고정 · 잠금 · 스냅숏 · 변경 기록이 없다. 바꾸는 길은 `save_skill`의 승인 대기와 `iris skill update`뿐이다 |

목록 11줄 · 표 11줄 · 있음 0 / 일부 6 / 없음 5 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 1

### 3.5 도구 · 도구 묶음

Iris 대화의 도구 목록은 묶음으로 켜고 끄지 않는다. 기본 도구(`BUILTIN_TOOLS`)와 하네스 도구(`HARNESS_TOOLS`)를 합친 `ALL_TOOLS`(`src/agent/toolset.ts`)에 켜 둔 MCP 서버의 도구(`mcp__…`)가 더해지고, 실행 종류에 따라 몇 가지를 뺀다(`src/agent/loop.ts`의 `runTurn` — 하위 에이전트 깊이, 사용자 대화에서만 쓰는 `handoff` · `mail`, 리뷰 세션에는 MCP 없음). 쓰기 · 실행은 승인 방식으로 막는다(3.2).

#### 내장 도구와 도구 묶음(toolset)

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| `file` 묶음 | `read_file`(쪽 나눔, 문서 변환), `write_file`, `patch`(퍼지 매칭), `search_files`(ripgrep) | 도구 `read_file` · `write_file` · `edit_file` · `search` · `list_files` | 일부 | `edit_file`은 정확히 같은 글만 바꾼다(퍼지 매칭 없음). `read_file`은 문서 변환을 하지 않는다 |
| `terminal` 묶음 | `terminal`(백그라운드 · 끝나면 알림), `process_manage`(list · poll · log · wait · kill 등) | 도구 `bash`, `process`(start · status · stop) | 일부 | 끝나면 알림 · 기다리기 · 입력 쓰기가 없다 |
| `web` · `search` 묶음 | `web_search`(건수 조절), `web_extract`(페이지 · PDF를 Markdown으로) | 도구 `web_search`, `web_fetch`, `iris settings --search auto\|off`, `--searxng-url <주소>\|none` | 일부 | Hermes 쪽 미확인(web-search 문서의 공급자별 설정 절). `web_fetch`는 HTML에서 글자만 추린다(PDF 변환 없음). 검색 건수를 정하는 인자가 없다 |
| `browser` 묶음 | `browser_exec` · `browser_cdp` · `browser_dialog` · `browser_vault`(저장한 로그인 채우기) | `iris mcp add browser --preset browser` | 일부 | Hermes 쪽 미확인(`browser_vault` 이름이 들어온 판, browser 문서 세부). 내장 도구가 아니라 브라우저 MCP 서버(Playwright MCP)를 더한다. 로그인 채우기가 없다 |
| `vision` · `video` 묶음 | `vision_analyze`(이미지 분석), `video_analyze`(영상 분석, 선택) | 도구 `view_image` | 일부 | 이미지 한 장을 모델에게 붙여 보인다. 영상 분석이 없다 |
| `image_gen` · `video_gen` 묶음 | 이미지 생성(여러 외부 공급자), 영상 생성 · 편집 · 늘이기 | 도구 `media_generate`, `iris settings --media-url <주소>\|none` | 일부 | Hermes 쪽 미확인(image-generation 문서 일부 절과 영상 생성 세부). 이 컴퓨터의 생성 서버로 이미지 · 음악만 만든다. 영상 · 외부 공급자가 없다 |
| `tts` 묶음 | `text_to_speech`(플랫폼이 음성 메시지로 전달) | — | 없음 | Hermes 쪽 미확인(tts 문서 세부) |
| `memory` · `session_search` 묶음 | `memory`(영구 기억), `session_search`(FTS5 검색) | 도구 `remember`, `recall` | 일부 | 3.3 첫 줄 · 셋째 줄과 같다 |
| `skills` 묶음 | `skills_list`, `skill_view`, `skill_manage` | 시스템 글의 스킬 목록, 도구 `load_skill`, `save_skill` | 일부 | 목록은 도구가 아니라 시스템 글에 있다. 지우기가 없다(3.4) |
| `todo` 묶음 | `todo_list`(세션 안 작업 목록, 중첩) | 도구 `todo` | 일부 | 상태(pending · doing · done · blocked)가 있는 평평한 목록이다. 중첩이 없다 |
| `clarify` 묶음 | `clarify`(질문 1–5개를 한 번에) | 도구 `ask_user` | 일부 | 한 번에 질문 하나(선택지 2~4개)이고 "확인함"에 온다 |
| `code_execution` 묶음 | `execute_code`(도구를 부르는 Python 스크립트) | — | 없음 | 아래 "코드 실행" 줄과 같다: Iris 도구를 부르는 스크립트 실행 도구가 없다 |
| `delegation` 묶음 | `delegate_task`(격리된 하위 에이전트, 목록 · 조종 · 정지) | 도구 `delegate` | 일부 | 목록 · 조종 · 정지가 없다(3.6) |
| `cronjob` 묶음 | `cronjob_manage`(create · list · update · pause · resume · run · remove) | 도구 `propose_schedule` | 일부 | 일정을 제안만 하고 확인함에서 승인해야 생긴다. 목록 · 고치기 · 멈추기가 없다 |
| `kanban` 묶음 | `kanban_*` 도구 14개(보기 · 완료 · 차단 · 검토 요청 · 만들기 · 연결 · 첨부 등) | 도구 `propose_task` | 일부 | 큐 작업을 제안만 한다(확인함에서 승인). 큐 작업의 작업자는 보드를 도구로 다루지 않는다(3.8) |
| `computer_use` 묶음 | 화면 캡처 · 클릭 · 드래그 · 입력(사용자의 커서를 뺏지 않음) | — | 없음 | Hermes 쪽 미확인(computer-use 문서 일부만 읽음) |
| `connections` 묶음 | `manage_connections`(호스팅 커넥터 계정 · 카탈로그 MCP 연결, 계정 추가 · 이름 바꾸기) | — | 없음 | Hermes 쪽 미확인(커넥터 계정 여러 개가 들어온 판). 연결 계정을 바꾸는 `iris connect`는 에이전트에게 막혀 있다(`src/agent/tools.ts`의 `connectChange`) |
| `desktop_ui` · `project` · `catalog` 묶음 | 데스크톱 앱 전용 도구(터미널 읽기 · 미리 보기 · 프로젝트 전환 · 카탈로그 설치 등) | — | 없음 | Iris에는 데스크톱 앱이 없다 |
| `x_search` 묶음 | xAI의 X 검색(읽기 전용) | — | 없음 | X 검색 도구가 없다. 검색 도구는 `web_search` 하나다 |
| `discord` · `discord_admin` 묶음 | 멤버 검색 · 메시지 읽기/보내기 · 채널 · 역할 · 추방 등 | — | 없음 | Iris의 Discord 연결은 채널의 대화를 잇는 것이고(`src/gateway/discord.ts`) 에이전트에게 Discord 도구를 주지 않는다 |
| 합성 묶음 | `coding` · `debugging` · `safe`(쓰기 · 터미널 · 코드 실행 없음) | `/mode plan` | 일부 | 묶음 고르기가 없다. 승인 방식 "계획(읽기만)"이 쓰기 · 실행을 막아 `safe`와 비슷하다 |
| 플랫폼 묶음 | 플랫폼마다 정해진 묶음(ACP · API 서버 · 웹훅은 일부 도구 제외 등) | `src/agent/loop.ts`의 `runTurn`(실행 종류별로 도구 빼기) | 일부 | 플랫폼이 아니라 실행 종류(사용자 대화 · 큐 작업 · 하위 에이전트 · 리뷰)로 뺀다. 사람이 조정하는 설정이 없다 |
| 동적 묶음 | MCP 서버마다 묶음, 플러그인 · 사용자 정의 묶음, 와일드카드 | `iris mcp add <이름> ...`, `iris mcp list \| test <이름> \| on\|off <이름> \| rm <이름>`, 웹 "외부 도구" 화면 | 일부 | 켜 둔 MCP 서버의 도구가 더해진다. 플러그인 · 사용자 정의 묶음이 없다 |

목록 23줄 · 표 23줄 · 있음 0 / 일부 16 / 없음 7 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 6

#### 코드 실행 · LSP · 도구 검색

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 코드 실행(`execute_code`) | 스크립트가 RPC로 도구를 불러 여러 단계를 한 턴에, 세션 커널 유지 | — | 없음 | `bash`로 스크립트를 돌릴 수는 있지만 그 안에서 Iris 도구를 부르는 길이 없다 |
| LSP 진단 | 쓰기 뒤 언어 서버 진단에서 그 편집이 만든 오류만 보여 줌 | — | 없음 | Hermes 쪽 미확인(작업 폴더 신뢰 조건 · 지원 언어 전체) |
| 도구 검색(Tool Search) | MCP · 플러그인 도구 스키마를 숨기고 다리 도구 셋으로 필요할 때만 불러 옴 | — | 없음 | 켜 둔 MCP 서버의 도구를 그대로 싣는다 |
| 도구 모음 · 터미널 백엔드 · 백그라운드 프로세스 | 묶음을 플랫폼별로 켜고 끔, 터미널 실행 환경 여럿(docker · ssh · modal 등), `process`로 백그라운드 관리 | 도구 `bash`, `process`(`src/agent/procs.ts`) | 일부 | Hermes 쪽 미확인(sudo · 컨테이너 자원 · 보안 절). 셸은 이 컴퓨터에서만 돈다(큐 작업은 macOS 샌드박스로 경로를 숨길 수 있다 — `--hide <경로>`). 백그라운드 관리는 start · status · stop뿐이다 |

목록 4줄 · 표 4줄 · 있음 0 / 일부 1 / 없음 3 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 2

3.5 전체: 목록 27줄 · 표 27줄 · 있음 0 / 일부 17 / 없음 10 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 8

### 3.6 위임 · 하위 에이전트

Iris의 위임은 대화 도구 `delegate`(`src/agent/loop.ts`의 `delegate`)다. 하위 에이전트는 하위 대화(`kind: 'sub'`)로 남고, 부모의 승인 방식 · 계속 허용 · 작업 폴더를 물려받는다. 기다리지 않고 넘기는 길은 `handoff`(이미 있는 대화)와 큐 작업이다.

#### 위임 · 하위 에이전트

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 하위 에이전트 위임(`delegate_task`) | 자식 에이전트를 띄워 최종 요약만 돌려받음. 단일 또는 `tasks` 배열 병렬(동시 상한 설정), 일부 도구 금지 | 대화 도구 `delegate`(title · task · profile) | 일부 | 한 메시지에서 여러 번 부르면 동시에 돈다. 배열 인자 · 동시 상한 설정이 없다 |
| 백그라운드 실행과 결과 전달 | 핸들을 바로 돌려주고 결과를 나중 메시지로, 재시작 뒤에도 전달 | 대화 도구 `handoff`, `propose_task` | 일부 | `delegate`는 끝날 때까지 기다린다. 기다리지 않는 것은 이미 있는 대화에 넘기는 `handoff`(보고가 나중에 이 대화로 온다)와 큐 작업 제안이다 |
| 구조화 출력 · 이미지 전달 | `output_schema`로 자식의 답 검증, 이미지 최대 8개 넘김 | — | 없음 | `delegate`는 title · task · profile만 받고(`src/agent/tools.ts`) 자식의 답은 글로 돌아온다. 스키마 검증 · 이미지 넘기기가 없다 |
| 하위 에이전트 모델 지정 | 모든 자식을 다른 모델 · 공급자로(전역 고정) | `delegate`의 `profile` | 일부 | 다른 native 프로필에게 맡기면 그 프로필의 모델로 돈다(호출마다 고른다). 모든 자식에 쓰는 전역 설정은 없다 |
| 위임 전략(`delegation.backend`) | 작업별 경로를 고르는 플러그인 전략(`model_map` · `profile_routes`) | — | 없음 | Iris에는 플러그인 체계가 없다. 프로필로 맡기기는 윗줄의 `profile`이다 |
| 작업물 검토(`/review`) | 최근 메시지를 근거로 독립 하위 에이전트가 검토하고 같은 세션에 돌려줌 | 대화 도구 `request_review` | 일부 | Hermes 쪽 미확인(들어온 판이 근사치). 다른 프로필의 검토자가 변경과 focus만 읽기 전용으로 본다(`peerReview`, 요청 한 번에 2번 — `REVIEW_BUDGET`). 사용자가 치는 명령이 아니다 |
| 깊이 제한 · 중첩 오케스트레이션 | 기본은 평평함, 깊이를 올리면 자식이 오케스트레이터 | `src/agent/loop.ts`의 `MAX_DEPTH`(2) | 일부 | 깊이 2로 고정이다(자식이 한 번 더 위임할 수 있다). 설정이 없다 |
| 반복 한도 · 타임아웃 · 정체 감지 | 자식당 반복 한도, 무활동 타임아웃, 멈춘 자식 중단 · 알림 | 프로필 `--max-turns N` | 일부 | 자식도 같은 루프(`runTurn`)로 돌아 그 프로필의 호출 상한을 따른다. 타임아웃 · 정체 감지가 없다 |
| 실행 중 관찰 · 조정 · 이어가기 | 자식 트리 · 실시간 로그, 부모가 list · steer · stop · continue, 멈춘 자식 재개 | 하위 대화(`kind: 'sub'`), 이벤트 `session.sub_done` | 일부 | 하위 대화와 끝남 이벤트가 남는다. 부모가 조종 · 멈추기 · 이어 가기를 하는 길이 없다 |
| 하위 에이전트 worktree 격리 | 자식마다 자기 브랜치의 worktree | — | 없음 | 자식은 부모의 작업 폴더(`cwd`)를 함께 쓴다 |
| Mixture of Agents(MoA) | 참조 모델들의 조언을 aggregator가 받아 응답 | — | 없음 | 여러 모델의 답을 모아 합치는 기능이 없다. 다른 프로필의 의견은 `request_review`(검토)로만 받는다 |

목록 11줄 · 표 11줄 · 있음 0 / 일부 7 / 없음 4 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 1

### 3.7 예약 · 자동화

Iris의 예약은 일정(`iris schedule`, 웹 "예약 실행" 화면, `src/core/schedules.ts`)이다. 정한 때가 되면 새 대화가 아니라 큐 작업을 하나 만든다(`fireDueSchedules`). 그 뒤는 큐 작업과 같다(실행 → 검증 → 리뷰 → 반영, 3.8).

#### 예약 · 자동화(cron · loop · 블루프린트)

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 예약 작업 만들기 | 한 번 또는 반복 작업을 새 에이전트 세션으로 실행, 웹훅으로도 실행, 프롬프트 주입 검사 | `iris schedule list \| add --name <이름> --project <p> --cron "<분 시 일 월 요일>\|@every 30m" "<작업 제목>" [--body <글>] [--profile p]`, 웹 "예약 실행" 화면, 대화 도구 `propose_schedule` | 일부 | 대화가 아니라 큐 작업을 만든다. 웹훅으로 돌리기 · 프롬프트 검사가 없다. 대화에서는 제안만 하고 확인함에서 승인한다 |
| 일정 형식 · 반복 횟수 | 상대 지연 · 간격 · 자연어 요일 · cron 식 · ISO 시각, `repeat` | `--cron "<분 시 일 월 요일>\|@every 30m"`(`parseCron`) | 일부 | cron 다섯 칸과 `@every`만 된다. 한 번짜리 · 자연어 · ISO · 반복 횟수가 없다 |
| 작업 생명주기 | 목록 · 멈춤 · 재개 · 수동 실행 · 실행 중 멈추기 · 삭제 · 수정, 전체 긴급 정지 | `iris schedule list`, `iris schedule on\|off\|rm <일정>` | 일부 | 지금 돌리기 · 고치기 · 멈춘 채 만들기 · 전체 정지가 없다. 만든 작업은 `iris task cancel <id>`로 멈춘다 |
| 전달 대상 | 최종 응답을 원래 채팅 · 플랫폼 홈 채널 · 특정 채팅 등으로 자동 전달 | 작업 화면 · "확인함", `iris settings --os-notify off\|inbox\|all`, `iris discord setup ... [--notify-channel <채널 ID>]`, 프로젝트 `--webhook <URL>` | 일부 | 결과는 큐 작업의 결과로 남고 알림은 정해 둔 곳으로 간다. 일정마다 전달 대상을 고르는 것이 없다 |
| 전달물에 답해 이어가기 · 응답 표식 | 전달된 결과에 답장해 이어 감, `[SILENT]` · `[CRON_FAILURE]` 표식, 머리말 감싸기 끄기 | — | 없음 | 일정의 결과는 큐 작업 결과로 남고 알림에 답장해 이어 가는 길이 없다(다시 돌리기는 `iris task retry <id> [--note <지시>]`). 응답 표식 · 머리말 설정이 없다 |
| 작업별 설정(스킬 · 작업 폴더 · 시간대 · 모델 · 도구) | 스킬 부착, 작업 폴더, 시간대, 모델 고정, 추론 강도, 도구 제한, 동시 실행 상한 | `iris schedule add ... --project <p> [--profile p]` | 일부 | 일정마다 프로젝트(작업 폴더)와 프로필(실행기 · 모델)만 정한다. 시간대는 이 컴퓨터의 것이고 스킬 · 도구 제한이 없다 |
| 스크립트 전용 작업 · 실행 전 게이트 | LLM 없이 스크립트만 돌려 출력 전달, 사전 스크립트가 에이전트 실행을 건너뛰게 함 | — | 확인하지 못함 | 일정에는 스크립트 칸이 없다. 셸 실행기(`iris account add ... --runner shell --command <셸 명령>`) 프로필을 일정에 맡겨 모델 없이 돌리는 길이 되는지는 확인하지 못했다. 실행 전 게이트는 없다 |
| 작업 잇기(`context_from` · `continuity`) | 다른 작업 · 자기 직전 출력을 프롬프트 앞에 붙임 | — | 없음 | 큐 작업의 시스템 글에 최근 작업 일지가 실리지만(`recentJournal`) 일정이 출력을 고르는 기능은 아니다 |
| 실행 이력 | 실행 시도를 claimed → completed · failed · unknown으로 기록, 재시작에 살아남게 함 | `iris task list [--project <p>] [--status <s>] [--all]`, `iris task logs <id> [--run <run id>]` | 일부 | Hermes 쪽 미확인(`cron runs` 설명 없음). 일정이 만든 작업에는 일정 id가 붙고(`schedule_id`) 작업마다 실행 기록이 남는다. 일정별 이력 명령이 없다 |
| 실패 처리 · 점검 | 실행 전 설정 검사, 닿지 못한 실패 자동 재실행, 같은 오류를 사건으로 묶어 한 번만 알림, 사용량 창이 닫히면 보류, 점검 명령 | 이벤트 `schedule.failed`, 프로젝트 `--max-attempts N`, `iris settings --limit-wait-min N` | 일부 | Hermes 쪽 미확인(`cron incidents` 설명 없음). 작업을 못 만들면 이벤트로 남고, 작업 실패는 큐 작업처럼 시도 상한 · 확인함으로 간다. 계정이 한도면 기다린다(`waiting`). 사건 묶기 · 점검 명령이 없다 |
| 놓친 실행 처리 | 꺼져 놓친 반복 작업을 한 번만 따라잡음, 창 조정 · 끄기, `missed ×N` 기록 | `src/core/schedules.ts`의 `fireDueSchedules` | 일부 | 꺼져 있던 동안 밀린 회차는 한 번만 돈다. 창 조정 · 끄기 · 놓친 횟수 기록이 없다 |
| 자동화 블루프린트(Automation Blueprints) | 미리 만든 자동화의 칸만 채워 cron 작업으로 등록 | — | 없음 | 미리 만든 일정 틀이 없다. 일정은 `iris schedule add`에 칸을 다 적어 만든다 |

목록 12줄 · 표 12줄 · 있음 0 / 일부 8 / 없음 3 / 해당 없음 0 / 확인하지 못함 1 · 그 가운데 Hermes 쪽 미확인 2

### 3.8 작업 관리(kanban)

Iris의 작업 관리는 프로젝트마다 하나인 큐다(`src/core/tasks.ts`, 웹 "작업" 화면). 엔진(`iris serve`, `src/engine/engine.ts`)이 작업마다 작업 → 검증 → 리뷰 → 반영을 돌리고, 사람이 정할 것은 "확인함"에 올린다. 작업자는 보드를 다루지 않고 엔진이 결과로 상태를 옮긴다.

#### 작업 관리(kanban)

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| Kanban 보드 · 작업 모델 | 프로필들이 함께 쓰는 작업 보드. 상태 8개, 부모 → 자식 링크, 댓글, 작업 폴더 종류, 보드 여러 개, tenant, 첨부 | `iris task add --project <프로젝트> "<제목>" [...] [--key <멱등키>] [--priority N]`, `iris task after <id> <앞 작업>...`, `iris task say <id> "<추가 지시>"`, 웹 "작업" 화면 | 일부 | Hermes 쪽 미확인(보드 관리 CLI 명령 세부). 상태는 planned · queued · running · waiting · needs_user · done · cancelled(`STATUSES`)이고 앞 작업이 끝나야 시작한다. 프로젝트마다 큐 하나이고 보드 여러 개 · tenant · 첨부가 없다 |
| 디스패처(작업 배정 루프) | 60초마다 죽은 워커를 회수하고 ready 작업을 담당 프로필로 띄움. 전체 · 프로필별 동시 상한, 시작 시각 예약 | `iris serve [--port 4747]`, `iris settings --max-parallel N`, `--verify-parallel N` | 일부 | Hermes 쪽 미확인(워커 레인 세부). 엔진이 대기 작업을 우선순위 · 만든 순으로 돌린다. 프로필별 상한 · 시작 시각 예약이 없다(예정 작업은 사람이 `iris task ready`로 넘긴다) |
| 워커용 kanban 도구 | 워커가 도구로 보드를 다룸(완료 · 검토 요청 · 차단 · 하트비트 · 댓글 · 첨부 등) | — | 해당 없음 | Iris 작업자는 끝나면 보고를 남길 뿐이고, 완료 · 되돌림은 엔진이 검증 · 리뷰 결과로 정한다 |
| 사람용 명령과 알림 | 목록 · 보기 · 배정 · 댓글 · 완료 · 차단 · 보관 · 실시간 보기 · 통계 · 로그 · 정리, 채팅이 완료 · 차단 알림 구독 | `iris task list ...`, `iris task show <id> \| diff <id> \| logs <id> [...] [-f]`, `iris task say` · `cancel` · `retry` · `done`, `iris events [--task <id>] [-f]`, Discord `!task 제목` · `!status` | 일부 | Hermes 쪽 미확인(Desktop 알림 · 보드 관리 CLI). 배정은 `--profile`로 바꾼다. 보관 · 통계 · 정리 명령과 채팅별 알림 구독이 없다(알림은 OS · Discord 알림 채널 · 웹훅) |
| 자동 분해 · 스웜 · 목표 모드 | Triage 작업을 자동 분해, 루트 · 병렬 워커 · 검증 · 종합 카드를 한 번에, 목표 모드, 작업별 스킬 · 모델 | 프로젝트 `--split off\|auto`, `iris task ready ... [--then-briefs <glob>]`, `iris task add ... [--model <m>] [--profile <프로필>]` | 일부 | `--split auto`면 작업자가 크기를 가늠해 지시서로 나누고, 반영 뒤 그것들이 차례로 작업으로 올라간다. 스웜 · 목표 모드 · 작업별 스킬이 없다 |
| 검토 흐름 · PR 완료 계약 | 검토 요청 → review → 변경 요청이면 원 구현자에게, PR 작업은 완료 계약 | 프로젝트 `--reviewer <리뷰어>`, `--max-review-rounds N`, `--merge auto\|approval\|none` | 일부 | 엔진이 늘 리뷰어 프로필에게 독립 리뷰를 맡기고, 막는 결함이면 작업자에게 되돌린다. 반영은 기준 브랜치로의 병합이고 PR 계약은 없다(원격 공개는 사용자가 한다) |
| 재시도 · 회로 차단 · 이벤트 기록 | 시도마다 실행 행, 연속 실패면 자동 차단, 같은 이유 반복 감지, 인증 · 할당량 뒤 보류, 최대 실행 시간 · 무응답 감지, 모든 전이 기록 | 프로젝트 `--max-attempts N`, `--timeout-min N`, `iris task retry <id> [--note <지시>]`, `iris events [--task <id>]` | 일부 | 시도 상한에 닿으면 확인함에 올리고(`attempts_exhausted`), 단계마다 시간 제한, 계정 한도 · 인증 막힘이면 기다린다(`src/core/routing.ts`). 같은 이유 반복 감지 · 하트비트가 없다 |

목록 7줄 · 표 7줄 · 있음 0 / 일부 6 / 없음 0 / 해당 없음 1 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 3

### 3.9 메신저 · 게이트웨이

Iris의 메신저 연결은 Discord 하나다(`src/gateway/discord.ts`의 `DiscordBridge`, `iris discord setup` · `bind` · `dm`, 웹 "Discord" 화면). `iris serve` 안에서 돌고, 이 컴퓨터가 밖으로 여는 연결(Discord Gateway)만 쓴다 — 공개 웹훅 · 중계 서버가 없다. 허용 사용자가 묶은 채널 · DM에 쓴 글이 지시가 되고, 답 · 확인 요청(버튼) · 작업 완료가 그 채널로 간다. 그 밖에 밖으로 알리는 길은 프로젝트 `--webhook <URL>`(Discord 호환, `src/engine/notify.ts`의 `notify`)과 OS 알림(`iris settings --os-notify off|inbox|all`)이다. 메일은 연결 계정(IMAP · SMTP, `iris mail`)으로 읽고 보내지만 지시를 받는 통로로 쓰지 않는다.

#### 지원 플랫폼

Discord · Email 밖의 32줄은 같은 까닭으로 `없음`이다: Iris에 그 플랫폼과 잇는 코드가 없다(`src/gateway/`에는 `discord.ts`와 깃 저장소로 AI 비서와 편지를 주고받는 `mailbox.ts`뿐이다). 그 줄에는 표시만 두고, 다른 점 칸에는 "Hermes 쪽 미확인"만 적는다.

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| Telegram | Bot API 폴링 · 웹훅 모드. 포럼 토픽, draft 스트리밍, 인라인 키보드, 음성 등 | — | 없음 | Hermes 쪽 미확인(core · plugin 구분, 세부 설정 키) |
| Discord | Gateway WebSocket. 멘션 · 자유 응답 채널, 자동 스레드, 스킬을 슬래시 명령으로, 역할 허용, 봇 핸드오프, 음성 채널, `/model` 선택 UI | `iris discord setup --user <내 사용자 ID>... [--token-env DISCORD_BOT_TOKEN] [--notify-channel <채널 ID>]`, `iris discord bind --channel <채널 ID> --project <프로젝트> [--profile <프로필>]`, `iris discord dm --project <프로젝트> [--profile <프로필>]`, 웹 "Discord" 화면 | 일부 | Hermes 쪽 미확인(core · plugin 구분, 세부 설정 키). 묶은 채널 · DM의 글을 지시로 받고 확인 요청을 버튼으로 보낸다. 자동 스레드 · 스킬 슬래시 명령 · 역할 허용 · 봇 허용 · 음성 채널 · `/model` 선택이 없다 |
| Slack | Socket Mode. 네이티브 슬래시 명령, 상태 줄, 네이티브 스트리밍 · task card, 다중 워크스페이스 | — | 없음 | Hermes 쪽 미확인(core · plugin 구분, 세부 설정 키) |
| WhatsApp (Baileys) | 내장 Baileys 브리지(WhatsApp Web 에뮬레이션). 봇 번호 / self-chat, poll, 인용 답장, 그룹 정책 | — | 없음 | Hermes 쪽 미확인(core · plugin 구분, 세부 설정 키) |
| WhatsApp Cloud | Meta 공식 Business Cloud API, 공개 HTTPS 웹훅. 네이티브 버튼, 음성 노트 | — | 없음 | |
| Signal | signal-cli 데몬(SSE 수신 · JSON-RPC 송신). 서식 · 인용 · 반응 | — | 없음 | |
| SMS | Twilio API + 수신 웹훅. 글만, 1600자 분할, 서명 검증 | — | 없음 | Hermes 쪽 미확인(core · plugin 구분) |
| Email | IMAP 폴링 + SMTP로 에이전트와 메일을 주고받음. 스레드 답장, 첨부, 모르는 발신자 무시 | `iris connect add --name <이름> --preset naver\|gmail\|custom\|fake ... [--mail on\|off]`, `iris mail list` · `show` · `draft` · `send ...`, 대화 도구 `mail` | 일부 | Hermes 쪽 미확인(core · plugin 구분). 메일을 읽고 초안을 써서 승인 뒤 SMTP로 보낸다. 받은 메일을 지시로 받아 대화를 돌리고 답장하는 통로는 없다 |
| Matrix | homeserver sync. 스레드, E2EE, 반응으로 승인, 방 단위 세션 | — | 없음 | Hermes 쪽 미확인(core · plugin 구분, 세부 설정 키) |
| Mattermost | REST API v4 + WebSocket. 답장 모드, 멘션, 채널별 prompt | — | 없음 | Hermes 쪽 미확인(core · plugin 구분) |
| Microsoft Teams | Teams가 공개 HTTPS 웹훅을 부름. 멘션, Adaptive Card 승인, 회의 요약 전달 | — | 없음 | |
| Teams Meetings | MS Graph 웹훅 → transcript 또는 녹화 + STT → 요약을 Teams로(카탈로그 plugin) | — | 없음 | Hermes 쪽 미확인(plugin으로 옮겨진 판) |
| Google Chat | Cloud Pub/Sub 수신 + Chat REST 송신. clarify 카드 | — | 없음 | Hermes 쪽 미확인(core · plugin 구분, 세부 설정 키) |
| LINE | Messaging API. 1:1 · 허용 그룹, 느린 응답 때 버튼 말풍선 | — | 없음 | |
| IRC | IRC 프로토콜 직접(TLS). 글만, NickServ | — | 없음 | Hermes 쪽 미확인(core · plugin 구분) |
| ntfy | HTTP pub-sub. 토픽 이름이 신원, 보내기 전용 설정 | — | 없음 | Hermes 쪽 미확인(core · plugin 구분) |
| SimpleX | `simplex-chat` 데몬에 WebSocket. 그룹 opt-in, 첨부 | — | 없음 | Hermes 쪽 미확인(core · plugin 구분) |
| BlueBubbles (iMessage) | Mac의 BlueBubbles Server + 웹훅. tapback · 읽음 표시, 미디어 | — | 없음 | |
| Photon (iMessage) | Photon 관리형 서비스에 gRPC 스트림(Node sidecar). 그룹 멘션 | — | 없음 | |
| Home Assistant | `state_changed` 이벤트 구독 + REST 도구 4개(카탈로그 plugin) | — | 없음 | |
| Open WebUI (API server) | Open WebUI가 Hermes의 OpenAI 호환 API 서버에 접속. 프로필마다 다른 포트 | — | 없음 | Hermes 쪽 미확인(core · plugin 구분, api-server.md 일부만 읽음) |
| Raft | 로컬 wake-channel 브리지(내용 없는 깨우기), 읽기 · 답장은 에이전트가 Raft CLI로 | — | 없음 | Hermes 쪽 미확인(core · plugin 구분) |
| Buzz | Nostr WebSocket 수신(또는 CLI 폴링), `buzz` CLI 송신. 호출될 때만 응답, 스레드 답장 | — | 없음 | |
| A2A (Agent-to-Agent) | HTTP JSON-RPC(A2A v1.0). 다른 에이전트를 도구로 부르고, 다른 에이전트가 Hermes에 task를 보냄 | — | 없음 | |
| Hermes Relay (실험적) | 게이트웨이가 connector로 나가는 인증 WebSocket 하나, 플랫폼 토큰은 connector가 가짐 | — | 없음 | Hermes 쪽 미확인(core · plugin 구분) |
| MS Graph webhook | Microsoft Graph 변경 알림을 받는 HTTP listener(수신 전용) | — | 없음 | Hermes 쪽 미확인(core · plugin 구분) |
| Webhooks | HTTP 서버가 POST를 받아 에이전트 실행(아래 "웹훅 · 외부 트리거") | — | 없음 | Hermes 쪽 미확인(core · plugin 구분) |
| Feishu / Lark | 카탈로그 plugin. 문서 댓글 도구 | — | 없음 | Hermes 쪽 미확인(기본 설치 여부가 문서끼리 어긋남) |
| DingTalk | Stream Mode 봇(Labs plugin). AI Cards, QR 설정 | — | 없음 | |
| WeCom (AI Bot) | WebSocket(Labs plugin). DM · 그룹 정책 | — | 없음 | Hermes 쪽 미확인(Labs plugin으로 옮겨진 판) |
| WeCom Callback | self-built app callback(같은 Labs plugin) | — | 없음 | Hermes 쪽 미확인(Labs plugin으로 옮겨진 판) |
| Weixin (WeChat) | Tencent iLink Bot API, QR 로그인(카탈로그 plugin) | — | 없음 | Hermes 쪽 미확인(기본 설치 여부가 문서끼리 어긋남) |
| QQ Bot | Official QQ Bot API v2(카탈로그 plugin). C2C · 그룹 · guild, 음성 전사 | — | 없음 | Hermes 쪽 미확인(기본 설치 여부가 문서끼리 어긋남) |
| Yuanbao | Labs plugin. `yb_*` 도구 | — | 없음 | Hermes 쪽 미확인(Labs plugin으로 옮겨진 판) |

목록 34줄 · 표 34줄 · 있음 0 / 일부 2 / 없음 32 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 24

#### 게이트웨이 공통 기능

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 게이트웨이 프로세스 | 백그라운드 프로세스 하나가 모든 플랫폼에 연결하고 채팅별 세션 · cron · 음성 전달을 맡음 | `iris serve [--port 4747]` | 일부 | 한 프로세스가 웹 · 엔진 · Discord 연결 · 일정(`fireDueSchedules`)을 함께 돌린다. 잇는 플랫폼은 Discord 하나이고 음성 전달이 없다 |
| 대화형 설정 마법사 | 화살표 키로 플랫폼을 골라 설정, 끝나면 시작 · 재시작 제안 | `iris discord setup ...`, 웹 "Discord" 화면 | 일부 | 마법사가 아니라 명령 인자 · 화면 칸으로 정한다. 바꾼 설정은 `iris serve`를 다시 시작하면 적용된다(`src/cli/extra.ts`의 `discordCmd`) |
| 서비스로 설치 · 시작 · 중지 · 상태 | systemd · launchd · Windows 예약 작업으로 등록, start · stop · status | `iris service install [--port 4747] [--host <주소>] \| uninstall \| status \| print` | 일부 | Hermes 쪽 미확인(index.md의 macOS launchd 절 일부만 읽음). macOS 로그인 때 자동 시작만 된다. Linux · Windows 등록과 start · stop 명령이 없다 |
| 재시작 드레인 | 진행 중인 턴이 끝날 때까지 기다렸다가 재시작 | — | 없음 | Hermes 쪽 미확인(들어온 판). 끌 때 엔진이 진행 중인 일을 중단한다(`src/engine/engine.ts`의 `Engine.stop`). 끝나기를 기다리는 재시작이 없다 |
| 재시작 알림 | 재시작 · 종료 때 홈 채널에 "shutting down" / "online" 알림 | — | 없음 | 켜짐 · 꺼짐을 채팅에 알리지 않는다(활동 기록에 이벤트 `engine.stopped`만 남는다) |
| 재시작 뒤 세션 자동 재개 | 끊긴 턴을 표시해 다음 시작 때 한 번 재개, 연속 재시작이면 자동 중단 | `src/agent/runner.ts`의 `SessionRunner.recover` | 일부 | Hermes 쪽 미확인(developer-guide 일부만 읽음). 돌던 요청을 다시 큐에 넣어 저장된 지점부터 잇는다. 신선도 한도 · 연속 재시작 중단이 없다 |
| 전달 장부(delivery ledger) | 최종 응답을 기록해 두고 전송 확인 전에 죽으면 다시 보냄(at-least-once), 백오프 재시도 | `src/gateway/discord.ts`의 `deliveries` 표(`deliverTurns`) | 일부 | 답마다 전달 상태를 남기지만, 보내다 끊기면 `unknown`으로 두고 다시 보내지 않는다(같은 답이 두 번 나가지 않는 쪽). 재시도 · 복구 머리말이 없다 |
| 사용자 허용 목록 | 허용 목록에 없고 페어링도 안 된 사용자는 기본 거부 | `iris discord setup --user <내 사용자 ID>...` | 있음 | 목록이 비면 아무도 지시하지 못한다(`DiscordBridge.allowed`). 모두 허용하는 설정은 없다 |
| DM 페어링 | 모르는 사용자에게 1회용 코드, 운영자가 승인 | — | 없음 | 허용 사용자는 CLI · 화면에서 ID로만 더한다 |
| 관리자 / 일반 사용자 구분 | 허용 사용자를 admin · user로 나눠 명령 제한 | — | 없음 | 허용된 사용자는 모두 같은 명령을 쓴다 |
| 채팅에서 위험 명령 승인 | 대기 중인 위험 명령을 채팅에서 승인 · 거부, 네이티브 버튼, 응답자 제한 | Discord 확인 요청 버튼(`deliverInbox`, 도구 승인 `tool_approval` 포함) | 일부 | Hermes 쪽 미확인(`approvals.approvers` 판). 도구 승인을 포함한 확인 요청이 버튼으로 오고 허용 사용자만 누른다. `/approve` · `/deny` 같은 채팅 명령은 없다 |
| 다른 봇 처리 · 봇 루프 방지 | 봇은 `*_ALLOW_BOTS`로만 허용, `max_hops` 뒤 교환 종료 | `DiscordBridge.allowed`(봇 · 웹훅 글은 늘 무시) | 일부 | 봇 글을 늘 무시하므로 봇끼리 주고받는 일이 없다. 봇을 골라 허용하는 설정이 없다 |
| 세션 지속(시간 기반 리셋 없음) | 무활동 · 일 경계로 리셋하지 않고 새 대화는 명시적으로만 | Discord `!new [지시]`, `channel_sessions` 표 | 있음 | Hermes 쪽 미확인(developer-guide 일부만 읽음). 채널의 대화는 `!new`로만 새로 시작한다 |
| 채팅 · 스레드 · 사용자별 세션 키 | DM은 개인, 그룹은 사용자별 격리, 스레드는 공유(설정) | `channel_sessions`(플랫폼 · 채널마다 대화 하나) | 일부 | Hermes 쪽 미확인(developer-guide 일부만 읽음). 채널(또는 DM) 하나에 대화 하나다. 사용자별 · 스레드별로 나누지 않는다 |
| 지난 세션 찾기 · 재개 | 채팅의 세션 목록, 번호 · 이름 · id로 재개, 검색 | `iris chat --resume <세션 id>`, `iris session list [--all]`, 웹 "대화" 화면 | 일부 | Hermes 쪽 미확인(`/resume search` 판). Discord 안에서 지난 대화로 돌아가는 명령은 없다. 지난 대화는 CLI · 웹에서 잇는다 |
| `/model` 세션 고정 | 채팅에서 바꾼 모델이 재시작 뒤에도 유지 | — | 없음 | Discord에서 모델을 바꾸는 명령이 없다. 채널의 모델은 묶은 프로필(아래 줄)로 정해진다 |
| 채널별 모델 · 시스템 프롬프트 | 채널 · 스레드 id별로 모델 · 공급자 · 시스템 글 · 압축을 다르게 | `iris discord bind --channel <채널 ID> --project <프로젝트> [--profile <프로필>]` | 일부 | Hermes 쪽 미확인(`channel_overrides` 판). 채널마다 프로젝트 · 프로필(모델 · `--instructions`)을 고른다. 채널에 모델 · 시스템 글을 직접 적는 칸과 압축 설정은 없다 |
| 침묵 토큰 | 답 전체가 `[SILENT]` 등이면 채팅에 아무것도 보내지 않음 | — | 없음 | 답을 보내지 않고 넘기는 표식이 없다(빈 답이면 "(답이 비어 있습니다)"를 보낸다) |
| 플랫폼 · 방별 침묵 허용 | 멘션된 경우에도 토큰만 있는 턴을 조용히 넘기게 허용 | — | 없음 | 윗줄의 표식 자체가 없다 |
| 바쁠 때 온 메시지 처리 | 기본 interrupt, `queue` · `steer` 고름, `/steer` · `/queue` · `/stop` | Discord에 새 글(`enqueueTurn`), `!stop` | 일부 | Hermes 쪽 미확인(developer-guide 일부만 읽음). 돌던 요청에 합쳐지면 "지금 하고 있는 일에 반영했습니다"로 답한다(`stop_reason` `merged`). interrupt · queue · steer를 고르는 설정이 없다 |
| Clarify 질문(다중 선택) | `clarify` 질문을 번호 목록 · 버튼으로, 다중 선택 | 대화 도구 `ask_user`(question · options 2~4개) → Discord 버튼 | 일부 | 하나만 고른다(다중 선택 없음). 직접 답하기는 버튼을 눌러 입력 창에 적는다 |
| 도구 진행 표시 | 도구 호출 상황을 채팅에 표시, 한 말풍선을 고쳐 가며 누적 | — | 없음 | Discord에는 접수 · 끝남 반응(👀 · ✅)만 단다. 도구 호출은 웹 "대화" 화면에서 본다 |
| 도구 진행 `log` 모드 | 채팅 대신 로그 파일에 기록(크기 순환, 비밀값 가림) | 대화 기록(웹 "대화" 화면, `iris session show <id>`) | 일부 | Hermes 쪽 미확인(`tool_calls.log` 판). 도구 호출은 채팅에 보내지 않고 대화 기록에 남는다. 따로 로그 파일 · 크기 순환이 없다 |
| 상태 문구 설정 | 오래 걸리는 작업의 heartbeat 문구를 사용자 파일로 | — | 없음 | Hermes 쪽 미확인(`status_phrases` 판) |
| 진행 표시 정리 · 경고 숨김 · 모바일 기본값 | 끝난 뒤 진행 말풍선 지우기, 경고 알림 숨김 | — | 없음 | Hermes 쪽 미확인(경고 숨김 세부 규칙 일부만 읽음). 진행 말풍선을 보내지 않으므로 지울 것이 없고, 경고 숨김 설정이 없다 |
| 입력 중 표시 | 처리 중 typing 표시 | 접수 반응 👀(`DiscordBridge.onMessage`) | 일부 | 처리 중 typing 표시는 없고 받았다는 반응 하나만 단다 |
| 메시지 시각을 모델 문맥에 | 사용자 메시지 앞에 보낸 시각을 붙여 모델에 전달 | — | 없음 | |
| 백그라운드 세션 | `/bg <prompt>`를 별도 세션에서 비동기 실행하고 결과를 같은 채팅으로 | Discord `!task 제목` | 일부 | 별도 대화가 아니라 큐 작업으로 넣고, 끝나면 그 채널에 "[완료]"를 알린다(`deliverTaskEvents`). 작업은 검증 · 리뷰 · 반영을 거친다 |
| 곁가지 질문 | `/btw`로 대화를 끊지 않고 질문 | — | 없음 | |
| 백그라운드 프로세스 알림 | `terminal(background=true)` 프로세스의 끝남 · 출력을 채팅으로 | — | 없음 | Hermes 쪽 미확인(developer-guide 일부만 읽음). 대화 도구 `process`로 띄운 프로세스의 끝남을 채팅에 알리지 않는다 |
| 홈 채널 | 플랫폼별 기본 전달 채팅(cron · 알림 · `hermes send`) | `iris discord setup ... [--notify-channel <채널 ID>]` | 일부 | 프로젝트에 묶이지 않은 확인 요청이 가는 곳이다(없으면 첫 허용 사용자 DM). 채팅 안 명령(`/sethome`)이 없다 |
| 플랫폼별 도구세트 | 플랫폼마다 자기 toolset | — | 없음 | 도구는 프로필 · 승인 방식으로 정해지고 메신저로 왔다고 달라지지 않는다 |
| 어댑터 일시 중지 · 재개 | 재시작 없이 어댑터를 멈추고 다시 켬 | `iris discord ... on \| off \| status` | 일부 | 켜고 끈 것은 `iris serve`를 다시 시작해야 적용된다. 재시작 없이 멈추는 길이 없다 |
| 자동 회로 차단기 | 실패가 반복되면 어댑터를 자동 일시 중지하고 다른 홈 채널로 알림 | — | 없음 | |
| 자격 증명이 남은 플랫폼 끄기 | 토큰이 있어도 어댑터를 시작하지 않음(보내기 전용 도구는 동작) | `iris discord off` | 있음 | 토큰은 환경 변수 이름만 적어 두므로 꺼도 값은 그대로다. Hermes의 보내기 전용 도구에 해당하는 것은 없다 |
| 상속된 프록시 무시 | 어댑터가 환경의 `HTTP_PROXY` 등을 따르지 않게 함 | — | 없음 | Hermes 쪽 미확인(`gateway.trust_env` 판) |
| 진단: 스택 덤프 · 이벤트 루프 워치독 | 신호로 스택 덤프, 멈춘 루프 감지 | — | 없음 | Hermes 쪽 미확인(watchdog 판 · 설정 일부만 읽음). Discord 처리 오류는 이벤트(`discord.error`)로 남는다 |
| 멀티 프로필 게이트웨이(multiplexing) | 한 프로세스가 여러 프로필을 서비스(프로필별 어댑터 · 비밀값 · 세션 · cron), 공유 봇의 채팅을 프로필로 | `iris discord bind ... [--profile <프로필>]`, `iris discord dm --project <프로젝트> [--profile <프로필>]` | 일부 | Hermes 쪽 미확인(multi-profile-gateways.md 세부, developer-guide 일부만 읽음). 봇 하나가 채널마다 다른 프로젝트 · 프로필로 보낸다. 프로필마다 다른 봇 · 비밀값을 두지 않는다 |
| 게이트웨이 소유 로컬 세션 | CLI · TUI · GUI 세션을 게이트웨이가 만들고 실행(JSON-RPC) | 웹 "대화" 화면(`iris serve`가 돌림), `iris chat`(`src/cli/chat.ts`의 `SessionRunner`) | 일부 | Hermes 쪽 미확인(들어온 판, developer-guide 일부만 읽음). 웹 대화는 서버가 돌리고 `iris chat`은 제 프로세스에서 돌리되 같은 DB를 쓴다. JSON-RPC 통로는 없다 |
| Desktop · 대시보드 메시징 상태 | 프로필의 메시징 상태 표시, Desktop이 게이트웨이를 시작 · 합류 | 웹 "Discord" 화면(`GET /api/discord`의 연결 상태), `iris discord status` | 일부 | Hermes 쪽 미확인(`hermes gateway ensure` 판). 상태를 보일 뿐 화면에서 서버를 띄우지는 않는다 |
| 스크립트에서 메시지 보내기 | 게이트웨이 · LLM 없이 플랫폼으로 글 · 파일 보내기(`hermes send`) | — | 없음 | 1절 `hermes send`와 같다 |
| 스트리밍 응답 | 응답을 진행 중에 조금씩 표시(draft · 메시지 편집) | — | 없음 | Discord에는 끝난 답을 한 번에 보낸다(웹 "대화" 화면은 글이 나오는 대로 보인다) |
| 미디어 입출력 | 이미지 · 파일 · 음성 송수신, 응답의 `MEDIA:` 태그로 파일 전송 | Discord 첨부 받기(`DiscordBridge.onMessage`: 이미지 5MB · 4장, 그 밖 25MB) | 일부 | 받은 이미지는 모델이 보고, 오디오 · 영상 · 문서는 파일 위치로 넘긴다. 답에 파일을 실어 보내는 길이 없다 |
| 음성 응답 · 음성 채널 | 음성 답장 · 음성 메시지 전사, Discord 음성 채널 참여 | — | 없음 | 음성 기능이 없다(3.10 머리) |
| 그룹에서 멘션 · 자유 응답 | 그룹은 기본 @mention 필요, 채널 · 방 단위로 멘션 없이 응답 | `iris discord bind --channel <채널 ID> ...` | 일부 | 묶은 채널에서는 허용 사용자의 글이 모두 지시다(멘션 불필요). 묶지 않은 채널은 멘션해도 안내만 한다. 멘션을 요구하는 설정이 없다 |
| 채널별 prompt · skill binding | 채널 · DM에 매 턴 prompt 주입, 세션 시작 때 skill 자동 로드 | `iris discord bind ... [--profile <프로필>]`(프로필 `--instructions <글>\|@파일`) | 일부 | 채널마다 프로필의 지시를 고르는 셈이다. 채널에 글을 붙이는 칸 · 스킬 묶기는 없다 |
| cron 결과 전달 | 게이트웨이 cron의 결과를 플랫폼으로, 대상이 없으면 홈 채널 | `iris schedule add ...` + Discord "[완료]" 알림(`deliverTaskEvents`), 프로젝트 `--webhook <URL>` | 일부 | 일정은 큐 작업을 만들고, 작업이 끝나면 프로젝트에 묶인 채널 · 웹훅으로 알린다. 일정마다 대상을 고르지 않는다 |
| 중복 수신 방지 · rate limit | delivery ID 캐시, event id 중복 제거, 페어링 rate limit, flood 재시도, route당 분당 30회 | `inbound` 표(같은 글은 한 번만), 5분 넘은 글은 실행하지 않음(`STALE_MS`) | 일부 | Hermes 쪽 미확인(게이트웨이 전역 rate limit 설정). 받는 글 수를 제한하지 않는다 |
| 채팅 안 슬래시 명령 | 초기화 · 재시도 · 되돌리기 · 상태 · 사용량 · 압축 · 추론 수준 · 체크포인트 · MCP reload · 업데이트 · 스킬 호출 | Discord `!new` `!stop` `!status` `!task` `!help` | 일부 | 재시도 · 되돌리기 · 압축 · 사용량 · 추론 수준 · 스킬 호출 명령이 없다 |
| Hermes Cloud Team Gateway | Hermes Cloud에서 공유 봇을 통해 에이전트에 닿음 | — | 해당 없음 | Iris에는 클라우드 서비스가 없다(이 컴퓨터에서만 돈다) |

목록 50줄 · 표 50줄 · 있음 3 / 일부 26 / 없음 20 / 해당 없음 1 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 19

#### 웹훅 · 외부 트리거

아래 15줄은 같은 까닭으로 `없음`이다: Iris에는 밖에서 오는 HTTP 요청(웹훅)을 받아 일을 시작하는 곳이 없다. 프로젝트 `--webhook <URL>`은 Iris가 밖으로 보고를 보내는 쪽(`src/engine/notify.ts`의 `notify`)이고, Discord도 이 컴퓨터가 밖으로 여는 연결만 쓴다(`src/gateway/discord.ts` 머리). 1절 `hermes webhook` 줄과 같다.

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| Webhook 어댑터 | HTTP 서버가 외부 POST를 받아 payload를 prompt로 바꿔 에이전트 실행 · 결과 전달 | — | 없음 | |
| 정적 route | route마다 이벤트 · prompt 템플릿 · skill · 전달 대상 | — | 없음 | |
| 동적 구독(CLI) | 재시작 없이 구독 생성 · 목록 · 삭제 · 테스트 | — | 없음 | |
| 서명 검증 | GitHub · GitLab · Standard Webhooks · Generic V2 서명, secret 필수 | — | 없음 | |
| payload 필터 · 스크립트 · coalesce | 선언형 필터, 스크립트 변환, 연속 이벤트 묶기 | — | 없음 | |
| 전달 대상 | 응답을 로그 · GitHub 댓글 · 메신저로, 세션 기록에 남기기 | — | 없음 | |
| Direct delivery(에이전트 없이 전달) | 렌더된 prompt를 그대로 메시지로, LLM 호출 없음 | — | 없음 | |
| 이벤트로 cron job 실행 | 이벤트가 오면 기존 cron job을 실행 | — | 없음 | |
| route별 toolset | 웹훅 실행의 기본 도구를 좁게, 신뢰하는 route만 넓힘 | — | 없음 | |
| route의 프로필 바인딩 | multiplex 게이트웨이에서 route · secret을 한 프로필에 묶음 | — | 없음 | |
| rate limit · idempotency · body 크기 | route당 분당 30회, delivery ID 캐시, 1 MB 초과 거부 | — | 없음 | |
| MS Graph webhook listener | Graph 변경 알림 수신, `clientState` 비교, 리소스 · CIDR 허용 목록 | — | 없음 | |
| Telegram webhook 모드 | 폴링 대신 Telegram이 push | — | 없음 | |
| Home Assistant 이벤트 트리거 | `state_changed`가 필터에 맞으면 에이전트에 메시지로 | — | 없음 | |
| A2A 인바운드 task | 다른 에이전트가 HTTP JSON-RPC로 task를 보냄 | — | 없음 | |

목록 15줄 · 표 15줄 · 있음 0 / 일부 0 / 없음 15 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 0

3.9 전체: 목록 99줄 · 표 99줄 · 있음 3 / 일부 28 / 없음 67 / 해당 없음 1 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 43

### 3.10 음성 · 미디어

Iris에는 소리를 만들거나 받아쓰는 코드가 없다(TTS · STT · 마이크 입력 · 호출어가 없다). 오디오 파일은 첨부로 받아 모델에게 파일 위치만 넘긴다(`iris chat --file <파일>...`, 대화 중 `/file <파일>`, `src/core/attachments.ts`). 이미지는 모델에게 직접 보이고(`iris chat --image <이미지 파일>...`, 대화 도구 `view_image`), 새 이미지 · 음악은 이 컴퓨터에서 도는 생성 서버로 만든다(대화 도구 `media_generate`, `src/agent/media.ts`).

#### 음성(TTS · STT · 음성 모드 · 호출어)

아래 14줄은 같은 까닭으로 `없음`이다: 위 머리의 첫 문장 그대로, Iris에 음성 기능이 없다. `media_generate`의 음악 만들기는 글을 읽어 주는 TTS가 아니다.

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 글 → 음성(TTS, `text_to_speech`) | 제공자 11개로 음성 생성, 메신저 음성 말풍선 · 파일 저장, 긴 글 분할 합성 | — | 없음 | Hermes 쪽 미확인(Piper · 명령형 제공자 세부, 일부 제공자 판) |
| ElevenLabs 음성을 에이전트가 고르기 | ElevenLabs일 때 `voice_id` · `find_voices` 인자가 더 붙음 | — | 없음 | |
| 로컬 TTS 엔진 미리 올리기 · 내리기 | Piper · KittenTTS 모델을 미리 올리고 쓰지 않으면 내림 | — | 없음 | |
| 사용자 정의 TTS · STT 제공자 | 셸 명령형 · 파이썬 플러그인형 엔진 붙이기 | — | 없음 | Hermes 쪽 미확인(명령형 제공자 세부) |
| 음성 메시지 받아쓰기(STT) | 메신저로 온 음성을 글로 바꿔 대화에 넣음, 제공자 여럿 | — | 없음 | Hermes 쪽 미확인(STT 제공자별 세부, 일부 제공자 판) |
| 말하는 동안 받아쓰기(streaming STT) | 말이 끝나기 전에 부분 글자를 입력칸에 | — | 없음 | |
| CLI · TUI 음성 모드 | 마이크로 말하고 소리로 듣기, 침묵 감지 | — | 없음 | Hermes 쪽 미확인(voice-mode.md 설치 요구 사항) |
| 스트리밍 TTS | 답을 다 만들기 전에 문장 단위로 읽어 줌 | — | 없음 | Hermes 쪽 미확인(들어온 판) |
| 끼어들기(barge-in) | 읽는 중에 말하면 끊고 다음 메시지로 | — | 없음 | |
| 데스크톱 원격: 제공자 직접 호출 음성 | 원격 게이트웨이에 붙은 데스크톱이 STT · TTS 제공자를 직접 부름 | — | 없음 | |
| GPT-Live 음성 대화 모드(데스크톱) | 한 모델이 듣고 말하는 양방향 음성 대화 | — | 없음 | |
| 음성 턴 전용 모델(`auxiliary.voice_chat`) | 말로 한 턴만 다른 모델로 | — | 없음 | |
| 메시징 음성 답장 · Discord 음성 채널 | Telegram · Discord 음성 답, Discord 음성 채널에서 듣고 답함 | — | 없음 | Hermes 쪽 미확인(voice-mode.md의 Discord 봇 설정) |
| 호출어(Wake Word) · 말로 끝내기 | 기기 안에서 호출어를 듣다가 새 세션, "stop"으로 끝냄 | — | 없음 | Hermes 쪽 미확인(wake-word.md 일부만 읽음, 들어온 판) |

목록 14줄 · 표 14줄 · 있음 0 / 일부 0 / 없음 14 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 7

#### 이미지 · 미디어 생성

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 이미지 생성(`image_generate`) | 글로 이미지 생성, FAL 모델 11개와 여러 백엔드, 화면비 셋, 업스케일 | 대화 도구 `media_generate`(kind `image`), `iris settings --media-url <주소>\|none` | 일부 | Hermes 쪽 미확인(GPT Image 절 · 업스케일 세부). 이 컴퓨터에서 도는 생성 서버(mlx-serve) 하나만 부르고 한 번에 하나만 만든다. 크기는 다섯 가지 가운데 고르고(`IMAGE_SIZES`), 클라우드 백엔드 · 업스케일이 없다. 음악도 만든다 |
| OpenRouter 이미지 카탈로그 · OpenAI 호환 이미지 엔드포인트 | OpenRouter 이미지 모델 목록에서 고름, OpenAI 호환 `/v1/images/generations`를 따로 가리킴 | — | 없음 | Hermes 쪽 미확인(OpenAI 호환 이미지 엔드포인트 설정 키). 생성 서버 주소는 이 컴퓨터 자신만 허용한다(`src/agent/media.ts` 머리) |
| Meta Muse Image | Meta Model API로 이미지 생성 | — | 없음 | 바깥 이미지 API를 부르지 않는다(윗줄과 같다) |
| Krea 3 · Nous 구독 한 줄 모델 선택 | Nous Subscription 한 줄에서 FAL · Krea · Nous Portal 이미지 모델을 고름 | — | 해당 없음 | Iris는 Nous 구독과 잇지 않는다(1절 `hermes portal`과 같다) |
| 이미지 고치기(image-to-image) | 원본 · 참고 이미지를 주면 편집 엔드포인트로 | — | 없음 | `media_generate`는 원본 이미지를 받지 않는다(`MediaRequest`에 이미지 칸이 없다) |

목록 5줄 · 표 5줄 · 있음 0 / 일부 1 / 없음 3 / 해당 없음 1 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 2

#### 비전 · 이미지 입력

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 클립보드 이미지 붙이기 | CLI에서 클립보드 이미지를 붙여 모델에 보냄, 여러 장 | `iris chat --image <이미지 파일>...`, 대화 중 `/image <파일>`, 웹 "대화" 화면에 붙여 넣기(`web/src/pages/Chat.tsx`의 `onPaste`) | 일부 | CLI는 파일로 붙이고 클립보드에서 바로 붙이지 않는다. 웹 입력칸에서는 붙여 넣을 수 있다. 한 요청에 4장 · 장마다 5MB까지 |
| 이미지 보내는 길 고르기 · `vision_analyze` | 이미지를 받는 모델은 원본으로, 글만 받는 모델은 보조 비전 모델이 설명한 글로 | 대화 도구 `view_image`, `src/agent/providers/openai.ts`의 `openaiProvider`(못 받으면 이미지를 빼고 다시 보냄) | 일부 | 원본으로 보낸다. 글만 받는 모델이면 이미지를 자리 표시 글로 바꾸고 그 사실을 남긴다 — 보조 비전 모델이 설명해 주는 길이 없다 |
| 붙은 이미지 크기 · 횟수 한도 | 한도를 넘거나 넓으면 JPEG로 줄이고, 같은 이미지를 정한 횟수 넘게 실으면 거절 | `src/core/attachments.ts`의 `MAX_IMAGE_BYTES`(5MB) · `MAX_IMAGES_PER_TURN`(4) | 일부 | 넘으면 받지 않는다. 줄여 보내기 · 같은 이미지 횟수 제한 · 설정이 없다 |
| 이어지는 턴에 최근 이미지 다시 보내기 | 세션을 되살릴 때 최근 이미지(기본 3장)를 다시 붙임 | `src/agent/providers/anthropic.ts`의 `toAnthropicMessages`(기록의 이미지 파일을 호출마다 다시 읽어 보냄) | 일부 | 대화 기록에 남은 이미지를 모두 다시 보낸다. 개수를 정하거나 끄는 설정이 없다 |

목록 4줄 · 표 4줄 · 있음 0 / 일부 4 / 없음 0 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 0

3.10 전체: 목록 23줄 · 표 23줄 · 있음 0 / 일부 5 / 없음 17 / 해당 없음 1 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 9

### 3.11 브라우저 · 컴퓨터 사용 · 웹 검색

Iris의 브라우저는 따로 만든 도구가 아니라 외부 도구 서버(MCP)다: `iris mcp add browser --preset browser`가 Playwright MCP를 더한다(`src/agent/mcp.ts`의 프리셋 `browser`). 그 서버가 주는 도구는 Iris 코드 밖에 있어서, Iris 코드로 확인할 수 있는 것은 이 연결까지다. 화면을 조종하는 도구는 없다. 웹 검색 · 읽기는 대화 도구 `web_search` · `web_fetch`다(`src/agent/tools.ts`, `src/agent/websearch.ts`).

#### 브라우저 자동화

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 브라우저 조종(`browser_exec`) | 모델이 쓴 파이썬을 CDP로 브라우저에서 실행, 탭 · 쿠키 유지 | `iris mcp add browser --preset browser`, 웹 "외부 도구" 화면 | 일부 | 모델이 코드를 쓰는 방식이 아니라 Playwright MCP의 도구를 부른다. 그 도구 목록은 Iris 코드 밖이다 |
| 로컬 Chromium(기본) · 창 보이게 | 묶어 온 Chromium을 세션마다 화면 없이, 쓰지 않으면 닫음, 창 보이게 설정 | `iris mcp add browser --preset browser` | 확인하지 못함 | 브라우저를 띄우는 방식(화면 유무 · 닫는 때)은 Playwright MCP가 정하고, Iris 설정에는 그 칸이 없다 |
| 클라우드 브라우저 · 사설 주소는 로컬로 | Browserbase 등 클라우드 백엔드, 사설 주소는 로컬로 따로 | — | 없음 | Hermes 쪽 미확인(Browserbase · Firecrawl 환경 변수 세부) |
| 내 프로필로 브라우징(real profile) | 평소 브라우저 프로필을 복사해 로그인 · 쿠키가 있는 채로 | — | 없음 | Hermes 쪽 미확인(들어온 판). 프리셋에 내 브라우저 프로필을 쓰는 칸이 없다 |
| Lightpanda 로컬 엔진 | 가벼운 화면 없는 브라우저를 로컬 엔진으로 | — | 없음 | |
| 내 브라우저에 붙기(`/browser connect`) | 돌고 있는 Chrome 계열 브라우저에 CDP로 붙음 | `iris mcp add browser --preset browser` | 일부 | 2절 `/browser`와 같다. 이미 띄운 브라우저에 붙는 명령이 아니라 브라우저 도구를 더한다 |
| CDP 직접 호출 · 대화상자 처리(`browser_cdp`, `browser_dialog`) | CDP 명령 하나를 그대로 보냄, alert · confirm 등을 받거나 닫음 | — | 확인하지 못함 | 되는지는 Playwright MCP의 도구에 달렸고 Iris 코드로는 확인하지 못했다 |
| 로그인 · 2단계 인증 넣기(`browser_vault`) | 저장한 로그인 · 카드 · 코드를 모델이 값을 보지 못한 채 입력칸에 넣음 | — | 없음 | Hermes 쪽 미확인(금고 키 보관 · 들어온 판). 연결 계정 비밀값은 키체인에 두지만(`iris connect secret <이름>`) 브라우저 입력칸에 채우는 길은 없다 |

목록 8줄 · 표 8줄 · 있음 0 / 일부 2 / 없음 4 / 해당 없음 0 / 확인하지 못함 2 · 그 가운데 Hermes 쪽 미확인 3

#### 컴퓨터 사용

아래 5줄은 같은 까닭으로 `없음`이다: Iris에는 화면을 찍고 클릭 · 입력하는 도구가 없다(`src/agent/tools.ts`, `src/agent/harness-tools.ts`).

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 컴퓨터 사용(`computer_use`) | `cua-driver`로 창을 앞으로 가져오지 않고 클릭 · 입력 · 스크롤 · 끌기, 위험 동작 승인 | — | 없음 | Hermes 쪽 미확인(computer-use.md의 한계 · 텔레메트리 절) |
| 권한 모드(standard · bounded · unrestricted) | 승인 방식을 드라이버 실행 모드에 맞춤 | — | 없음 | Hermes 쪽 미확인(bounded 능력 목록 형식) |
| 어느 기계를 조종하나(샌드박스 안 실행) | 터미널 백엔드에 따라 샌드박스 안에서 드라이버 실행 | — | 없음 | |
| 실제 화면 캡처 받기 | 찍은 화면을 달라고 하면 메신저 · 데스크톱에 첨부 | — | 없음 | |
| 봇 화면 넘겨받기(Bot Screen) | 봇의 데스크톱을 보고 사람이 넘겨받아 조종했다가 돌려줌 | — | 없음 | Hermes 쪽 미확인(요구 사항 · 샌드박스 이미지, `-desktop` 이미지 태그) |

목록 5줄 · 표 5줄 · 있음 0 / 일부 0 / 없음 5 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 3

#### 웹 검색 · 추출

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 웹 검색 · 추출(`web_search`, `web_extract`) | 검색 결과와 URL 본문, 백엔드 11개, 검색 · 추출 백엔드 따로 | 대화 도구 `web_search`, `web_fetch`, `iris settings [--search auto\|off] [--searxng-url <주소>\|none]` | 일부 | Hermes 쪽 미확인(제공자별 설정 절). 검색은 직접 띄운 SearXNG나 Anthropic 계정의 내장 검색 두 길뿐이고(둘 다 없으면 도구를 내주지 않는다), 본문은 `web_fetch`(GET, HTML은 글자만)로 읽는다 |
| 키 없이 쓰는 무료 순환(keyless ring) | 자격 증명이 없어도 무료 구간을 돌아가며 씀 | — | 없음 | Hermes 쪽 미확인(들어온 판). 일반 검색 사이트를 긁지 않는다(`src/agent/websearch.ts` 머리) |
| 긴 쪽 자르기 · 결과 캐시 | 글자 수로 자르고 전체 글 파일 경로, 검색 · 추출 캐시 | `src/agent/tools.ts`의 `capResult`(30 000자, 앞 60% · 뒤 40%) | 일부 | 넘치면 가운데를 줄이고 그 사실을 적는다. 상한 설정 · 전체 글 파일 · 캐시가 없다 |
| OpenAI Native 검색(Codex Responses) | OpenAI가 서버에서 돌리는 `web_search`를 씀 | — | 없음 | 공급자 내장 검색은 Anthropic 계정만 쓴다(`anthropicSearchTool`). openai 공급자는 내장 검색이 없다고 거절한다 |
| X 검색(`x_search`) | xAI API로 X 글 · 프로필 · 스레드를 찾음 | — | 없음 | |

목록 5줄 · 표 5줄 · 있음 0 / 일부 2 / 없음 3 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 2

3.11 전체: 목록 18줄 · 표 18줄 · 있음 0 / 일부 4 / 없음 12 / 해당 없음 0 / 확인하지 못함 2 · 그 가운데 Hermes 쪽 미확인 8

### 3.12 모델 · 공급자 · 계정

Iris가 모델에 닿는 길은 둘이다(`iris account add`, 웹 "AI 계정" 화면).
- **native 실행기**: Iris가 공급자 API를 직접 부른다(`src/agent/providers/`). `--provider anthropic`은 Anthropic Messages API(`--base-url`로 주소를 바꿀 수 있다), `--provider openai`는 OpenAI 호환 `/chat/completions`(`--base-url`을 꼭 적는다, `src/core/config.ts`). 키는 `--key-env`로 환경 변수 이름만 적는다(적은 변수가 비어 있으면 부르기 전에 실패한다). 공급자마다 `--key-env`가 없을 때가 다르다. openai는 키를 Bearer 머리글로 보내고, `--key-env`가 없으면 키를 보내지 않는다(`src/agent/providers/openai.ts`의 `openaiProvider`). anthropic은 `--key-env`가 없으면 Anthropic SDK의 기본 자격 순서(`ANTHROPIC_API_KEY` 환경 변수 → `ant auth login` 프로필 …)를 따른다(`src/agent/providers/anthropic.ts`).
- **CLI 실행기**: `--runner claude|codex|agy`가 공식 CLI(Claude Code · Codex · Antigravity)를 부리고 로그인은 그 CLI가 한다(`src/engine/runners/`). `--config-dir`로 계정마다 로그인 폴더를 나눈다(claude · codex).

공급자 목록의 표시는 이렇게 정했다. 목록이 OpenAI 호환(또는 Custom endpoint로 연결) · `/v1/chat/completions` · Anthropic Messages 엔드포인트라고 적었거나 Iris 코드가 이름을 들어 대응한다고 적은 공급자(`src/agent/providers/openai.ts` 머리 주석의 LM Studio)는 native 실행기에 주소로 붙는다고 보고 `일부`로 적었다(공급자 고유 기능 · OAuth는 없고, 실제 접속은 시험하지 않았다). 주소가 `/v1`로 끝난다는 것만으로는 OpenAI 호환이라고 보지 않았다. 그런 근거가 없는 API key 공급자는 Iris가 붙을 수 있는지 가리지 못해 "확인하지 못함"으로 적었다. OAuth · IAM처럼 키 하나로 부를 수 없는 공급자는 `없음`이다.

#### 공급자 목록

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| Nous Portal (`nous`) | OAuth(기기 코드) 구독. 300개 넘는 모델과 Tool Gateway | — | 해당 없음 | Hermes 쪽 미확인(nous-portal.md의 Tool Gateway 표 뒷부분). Iris는 Nous Portal과 잇지 않는다(1절 `hermes portal`과 같다) |
| OpenAI Codex (`openai-codex`) | ChatGPT 구독 OAuth, Responses 전송, `~/.codex` 자격 가져오기 | `iris account add --name <이름> --runner claude\|codex\|agy\|shell\|fake [--config-dir <폴더>] ...`(codex) | 일부 | Iris가 Responses를 직접 부르지 않고 Codex CLI(`codex exec`)를 그 CLI의 로그인으로 부린다 |
| OpenAI API (direct) (`openai-api`) | API key, Responses로 도구 호출, 기본 모델 있음 | `iris account add --name <이름> --runner native --provider anthropic\|openai [--base-url <주소>] [--key-env <환경 변수 이름>]`(openai) | 일부 | Responses가 아니라 `/chat/completions`로 부른다. 주소를 꼭 적어야 하고 기본 모델이 없다(모델은 프로필에) |
| Anthropic (`anthropic`; 별칭 `claude`, `claude-code`) | OAuth(Claude Max) · API key · setup-token · Claude Code 자격 자동 감지 | 같은 명령(anthropic), CLI 실행기 `claude` | 일부 | API key는 native로 바로 쓴다. 구독은 Iris가 토큰을 쓰지 않고 Claude Code CLI를 그 로그인으로 부린다. setup-token 칸은 없다 |
| OpenRouter (`openrouter`) | API key 또는 OAuth, `provider_routing`, 라우터 모델 | — | 확인하지 못함 | 목록에 호환 형식이 적혀 있지 않다. OAuth · `provider_routing`은 없다 |
| Google / Gemini (`gemini`) | API key, AI Studio 네이티브 Gemini API(OpenAI 호환 아님), 소비자 구독 경로 없음 | CLI 실행기 `agy`(Antigravity CLI, Google 구독 로그인 — `src/engine/runners/agy.ts`) | 일부 | Hermes 쪽 미확인(가이드 도입부만 읽음). Gemini 네이티브 API를 부르는 공급자는 없고, Google 쪽 모델은 Antigravity CLI를 그 로그인으로 부려 쓴다 |
| Google Vertex AI (`vertex`) | 서비스 계정 · ADC OAuth2(약 1시간 토큰 자동 갱신), OpenAI 호환 엔드포인트 | — | 없음 | Hermes 쪽 미확인(가이드 도입부만 읽음). 키는 환경 변수 하나이고 바뀌는 토큰을 받아 쓰는 길이 없다 |
| AWS Bedrock (`bedrock`) | IAM 자격 체인 또는 Bedrock 토큰, Converse · Anthropic SDK | — | 없음 | Hermes 쪽 미확인(가이드 도입부만 읽음, Guardrails 세부 키). IAM 자격을 쓰지 않는다 |
| Azure AI Foundry (`azure-foundry`) | 엔드포인트 + API key 또는 Entra ID, OpenAI식 · Anthropic식 엔드포인트 자동 판별 | `iris account add ... --runner native --provider anthropic\|openai --base-url <주소> --key-env <이름>` | 확인하지 못함 | Hermes 쪽 미확인(가이드 도입부만 읽음, Entra ID 설정 키). 주소는 가리킬 수 있지만 키를 보내는 방식이 맞는지 확인하지 못했다. Entra ID는 없다 |
| xAI (Grok) (`xai`) | API key, `codex_responses` 전송, 캐싱 헤더 자동 | — | 확인하지 못함 | 목록은 `codex_responses` 전송이라고 적는다. 캐싱 헤더는 없다 |
| xAI Grok OAuth (`xai-oauth`) | 브라우저 OAuth(SuperGrok · X Premium+), 토큰을 여러 도구가 재사용 | — | 없음 | Hermes 쪽 미확인(가이드 도입부만 읽음). 구독 OAuth 로그인이 없다 |
| MiniMax (`minimax`, `minimax-cn`) | API key, 글로벌 · 중국 엔드포인트 | — | 확인하지 못함 | |
| MiniMax OAuth (`minimax-oauth`) | 브라우저 OAuth(PKCE), `anthropic_messages` 전송 | — | 없음 | Hermes 쪽 미확인(가이드 도입부만 읽음). OAuth 로그인이 없다 |
| GitHub Copilot (`copilot`, `copilot-acp`) | 기기 코드 또는 GitHub 토큰, labs plugin | — | 없음 | 기기 코드 로그인 · Copilot 토큰을 쓰는 길이 없다 |
| Ollama Cloud (`ollama-cloud`) | API key, 모델 목록을 받아 캐시 | `iris account add ... --runner native --provider openai --base-url <주소> --key-env <이름>` | 확인하지 못함 | Hermes 쪽 미확인(OAuth 여부). 목록은 모델 목록 주소(`/v1/models`)만 적고 대화 전송 형식은 적지 않았다. Iris는 모델 목록을 받아 오지 않는다 |
| LM Studio (`lmstudio`) | 키 없음(선택), 로컬 `/v1`, 미리 올리기 생략 설정 | 같은 명령(openai, `--key-env` 없이) | 일부 | Iris의 openai 공급자가 LM Studio를 대응 대상으로 든다(`src/agent/providers/openai.ts` 머리 주석). 미리 올리기 설정은 없다 |
| 로컬 서버: Ollama · vLLM · SGLang · llama.cpp | 키 생략, Custom endpoint로 연결 | 같은 명령(openai, `--key-env` 없이) | 있음 | 키 없이 OpenAI 호환 주소로 붙는다(`src/core/config.ts`의 안내가 Ollama를 예로 든다) |
| Custom Endpoint (`custom`) · Named Custom Providers | OpenAI 호환이면 연결, `transport` 셋, `key_cmd`, `/model custom:<name>:<model>` | `--provider anthropic\|openai [--base-url <주소>] [--key-env <환경 변수 이름>]`, 계정 이름 | 일부 | 전송은 `/chat/completions`(openai)와 Anthropic Messages(anthropic) 둘이고 `codex_responses` · `key_cmd`가 없다. 이름 붙인 공급자 대신 계정마다 이름을 둔다 |
| 프록시 · 그 밖의 호환 서비스(LiteLLM Proxy, ClawRouter, Together AI, Groq 등) | 모두 Custom endpoint로 연결 | 같은 명령(openai) | 일부 | Bearer 머리글로 키를 보내는 OpenAI 호환 주소면 붙는다. 서비스마다 되는지는 시험하지 않았고, 서비스 고유 기능(결제 등)은 없다 |
| NVIDIA Build / NIM (`nvidia`) | API key, 로컬 NIM, 과금 출처 헤더 | — | 확인하지 못함 | |
| Hugging Face Inference Providers (`huggingface`) | 토큰, Hugging Face 라우터의 `/v1` 주소, 모델 이름 접미 | — | 확인하지 못함 | 목록은 `/v1` 주소만 적고 전송 형식을 적지 않았다. 모델 이름 접미를 푸는 일은 Iris에 없다 |
| DeepInfra (`deepinfra`) | API key, 실시간 목록, 최상위 `reasoning_effort` | — | 확인하지 못함 | openai 공급자는 `reasoning_effort` 필드를 보내지 않는다 |
| Alibaba: Qwen Cloud / DashScope · Coding Plan · Token Plan | API key 여럿(국제 · 중국), Coding Plan `/v1` 엔드포인트 | — | 확인하지 못함 | 목록은 Coding Plan의 `/v1` 주소만 적고 전송 형식을 적지 않았다 |
| Qwen OAuth (`qwen-oauth`) | 옛 Qwen CLI 토큰 파일, 중단됨 | — | 없음 | 토큰 파일을 읽는 길이 없다(Hermes에서도 중단됨) |
| Kimi / Moonshot · z.ai / GLM | API key, 엔드포인트 자동 탐색 | — | 확인하지 못함 | |
| Tencent TokenHub · TokenPlan | API key, TokenPlan은 Anthropic Messages 엔드포인트 | `iris account add ... --runner native --provider anthropic --base-url <주소> --key-env <이름>` | 일부 | TokenPlan(Anthropic Messages)만 붙는다고 보았다. TokenHub는 확인하지 못했다 |
| Ramp Router (`router`) | API key, Responses 네이티브 게이트웨이 | — | 확인하지 못함 | 목록은 Responses 네이티브라고 적는다 |
| Actual Computer (`actual`) | 호스티드 릴레이 키 · 로컬 데몬, `/v1/chat/completions`만 | 같은 명령(openai) | 일부 | `/chat/completions`로 붙는다. 호스티드 · 로컬을 고르는 칸은 따로 없다(주소로 정한다) |
| OpenCode Zen · OpenCode Go | API key, 대화별 세션 헤더, `/zen/v1` · `/zen/go/v1` 릴레이 | — | 확인하지 못함 | 목록은 `/zen/v1` · `/zen/go/v1` 주소만 적고 전송 형식을 적지 않았다. 대화별 세션 머리글 · 릴레이 고르기는 Iris에 없다 |
| CommandCode (`commandcode`, `commandcode-anthropic`) | API key, 요금제 조건 | — | 확인하지 못함 | |
| Meta Model API (`meta-ai`) | API key, `-contributor` 등급 확인 | — | 확인하지 못함 | 등급 확인은 없다 |
| 그 밖의 API key 공급자(Fireworks, NovitaAI, AI Gateway, Arcee, GMI, Nebius, Kilo Code, Xiaomi MiMo, DeepSeek, StepFun) | API key, OpenAI 호환, 기본 URL 바꿈 | 같은 명령(openai) | 일부 | 목록이 OpenAI 호환이라고 적는다. 기본 주소가 없어 주소를 적어야 한다 |

목록 32줄 · 표 32줄 · 있음 1 / 일부 10 / 없음 6 / 해당 없음 1 / 확인하지 못함 14 · 그 가운데 Hermes 쪽 미확인 8

#### 모델 · 계정 기능

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 공급자 · 기본 모델 설정 마법사 | 공급자 추가 · OAuth · 키 · 엔드포인트까지 하고 기본 모델 기록 | `iris account add ...`, `iris profile add ... [--model <모델>]`, 웹 "AI 계정" · "프로필" 화면 | 일부 | 마법사가 아니라 명령 인자 · 화면 칸으로 정한다(1절 `hermes model`과 같다). 모델은 프로필마다 둔다 |
| 세션 안 모델 바꾸기 | 설정된 모델 사이 전환, 기본은 세션만 · `--global`은 설정에도, 압축 경고 | `/model <이름 \| ->` | 일부 | 대화에만 적용되고(첫 메시지 뒤에도) 기본을 바꾸려면 `iris profile set <프로필> [...]`. 바꿀 때 압축 예상 경고는 없다 |
| 한 턴만 모델 바꾸기 | 다음 한 턴만 다른 모델로, 끝나면 복귀 | — | 없음 | |
| 대시보드 Models 페이지 | 주 모델 · 보조 작업별 모델을 고르는 화면 | 웹 "프로필" 화면 | 일부 | 프로필마다 모델을 고른다. 보조 작업별 모델 칸은 없다 |
| 모델 별칭 | 짧은 이름으로 `/model <alias>`, 주소 · 키도 지정 | — | 없음 | 모델 이름을 그대로 적는다. 가장 가까운 것은 모델 · 계정을 묶은 프로필 이름으로 고르는 것이다 |
| 보조 모델(작업별) | vision · compression · title 등 곁일을 작업마다 다른 모델로 | `iris settings [--assistant-profile <프로필>\|none]` | 일부 | 다듬기 · 판단(아침 요약 · 메일 할 일 제안)만 다른 프로필로 돌린다. 압축 · 회고는 대화의 모델을 낮은 강도로 부른다(`src/agent/loop.ts`) |
| 보조 작업 용량 오류 대체 | 보조 공급자가 할당량 소진이면 작업별 체인 → 주 모델 | — | 없음 | |
| 추론 강도 | 전역 · 모델별 추론 강도, 공급자 범위로 자동 조정 | 프로필 `--effort low\|medium\|high\|xhigh\|max`(native 전용) | 일부 | Hermes 쪽 미확인(Per-Model Reasoning Overrides 절은 제목만). anthropic 공급자에만 실린다(`output_config.effort`). 대화 중 명령 · 모델별 덮어쓰기 · 자동 조정이 없다 |
| 속도 등급(Fast · Ultrafast) | Priority · Ultrafast 등급 요청(`/fast`) | — | 없음 | |
| 확장 컨텍스트 선택지 | 조건이 맞는 모델에 `-900k` 선택지 | — | 없음 | 프로필 `--context-window <토큰>`은 Iris가 창 크기를 어림하는 값이고 다른 모델을 고르게 하지 않는다 |
| 주 모델 대체 체인 | 429 · 5xx · 401/403 · 404 등에서 다음 공급자:모델로 | 프로필 `--fallback <계정>`(`src/core/routing.ts`의 `pickAccount`), Anthropic 서버 쪽 대체(`src/agent/providers/anthropic.ts`의 `FALLBACK_MODELS`) | 일부 | Hermes 쪽 미확인(`fallback_providers` 공급자 목록 일부만). 같은 실행기의 계정 사이에서만 옮기고, 계정이 한도 · 인증 막힘이면 옮기거나 기다린다. 다른 공급자 · 모델로 넘기는 사슬이 없다 |
| 대체 체인 점검 | 세션 없이 항목마다 자격 확인, `--live`, 종료 코드 | `iris doctor --live [--prompt]` | 일부 | 계정마다 CLI 로그인을 확인한다(native 키는 `iris doctor`). 대체 순서대로 풀어 보이지는 않는다 |
| 곧 풀리는 한도면 전환 생략 | 재개 시각이 가까우면 대체로 넘기지 않고 기다림 | — | 없음 | 막힌 계정은 건너뛰고 모두 막히면 가장 이른 해제 시각까지 기다린다(모를 때는 `iris settings --limit-wait-min N`). 해제가 가까우면 옮기지 않는 문턱은 없다 |
| 하위 에이전트 · cron 공급자 지정 | 하위 에이전트를 다른 공급자:모델로, 대체 체인도 따로 | 대화 도구 `delegate`의 `profile`, `iris schedule add ... [--profile p]` | 일부 | 호출 · 일정마다 프로필을 고른다. 전역 위임 모델 · 따로 두는 대체 사슬은 없다 |
| OpenRouter 공급자 라우팅 | 하위 공급자 정렬 · 허용 · 제외 · 순서 | — | 없음 | |
| 모델별 라우팅 고정 | 특정 모델에만 다른 라우팅 키 | — | 없음 | |
| OpenRouter Pareto Code Router | 코딩 기준을 넘는 가장 싼 모델로 자동 | — | 없음 | |
| OAuth 로그인 | 공급자별 OAuth 자격 저장, 갱신 실패 토큰 격리 | CLI 실행기(`--config-dir <폴더>`), `iris connect login <이름> [--timeout <분>]` | 일부 | 모델 공급자의 OAuth는 각 CLI가 하고 Iris는 로그인 폴더만 가리킨다. Iris가 직접 하는 OAuth는 연결 계정(Google 캘린더 · 메일)뿐이다 |
| 빌린 CLI 로그인 통제 | Claude Code · Codex CLI 로그인을 읽거나 갱신할지 정함 | — | 해당 없음 | Iris는 CLI의 로그인 파일을 읽어 쓰지 않고 그 CLI를 실행할 뿐이다 |
| 원격 호스트에서 OAuth | 루프백 콜백이 필요한 로그인을 SSH 터널로 | `iris connect login <이름> [--timeout <분>]`(다른 컴퓨터면 주소창 주소를 붙여 넣음) | 일부 | Google 연결 계정에만 있다. 모델 공급자 · MCP OAuth에는 없다 |
| 구독 요금제 안내표 | 소비자 요금제가 쓰이는지와 무엇이 차감되는지 정리 | — | 없음 | |
| Nous Portal 명령 | 로그인 · 구독 상태, 라우팅 확인, 구독 페이지 | — | 해당 없음 | Hermes 쪽 미확인(nous-portal.md의 Tool Gateway 표 뒷부분). Iris는 Nous Portal과 잇지 않는다 |
| 구독 프록시 | 구독 자격을 붙여 주는 로컬 OpenAI 호환 통과 서버 | — | 없음 | 1절 `hermes proxy`와 같다 |
| 프롬프트 캐싱(공급자 자동) | 대화마다 캐시 헤더를 보내 캐시 유지 | `src/agent/providers/anthropic.ts`의 `anthropicProvider`(`cache_control`) | 일부 | anthropic 공급자의 요청에 캐시 표시를 단다. 다른 공급자의 캐시 머리글은 없다 |
| 컨텍스트 길이 감지 · 고정 | 설정 → 공급자 → `/models` → … → 기본 128K 순으로 창 크기 | 프로필 `--context-window <토큰>` | 일부 | 적은 값이 없으면 200 000으로 본다(`src/agent/loop.ts`). 공급자에서 알아내지 않는다 |
| 반복 출력 차단 | 반복 루프에 빠진 응답을 닫고 턴 종료 | — | 없음 | |
| 공급자별 요청 옵션 | 공급자 항목에 머리글 · 본문 · 키 명령 · 전송 | — | 없음 | 계정에는 주소와 키 환경 변수 이름만 적는다 |
| 로컬 모델 런타임 | llama.cpp를 내려받아 관리, 빌드 · 컨텍스트 자동 | — | 없음 | 이미 도는 로컬 서버에 주소로 붙을 뿐 내려받거나 띄우지 않는다 |
| 모델 카탈로그 매니페스트 | 선택 목록을 원격 JSON에서 받아 캐시 | — | 없음 | `/model`은 같은 실행기 프로필에 적힌 모델을 보일 뿐이다(`src/cli/chat.ts`의 `modelInfo`) |
| 선택기에서 공급자 숨기기 | 자격이 있어도 `/model` 선택기에 안 보이게 | — | 없음 | |
| 모델 목록 REST | 인증된 공급자와 모델 목록을 스크립트로 조회 | — | 없음 | `GET /api/accounts`는 계정 목록이고 공급자의 모델을 묻지 않는다 |
| 데이터 학습 등급 확인 | `-contributor` 모델은 고를 때 확인, 무인 실행은 승인 기록 필요 | — | 없음 | |
| 퇴역 xAI 모델 설정 고치기 | 퇴역 모델을 가리키는 설정을 찾아 바꿈 | — | 해당 없음 | Iris에는 xAI 전용 설정이 없다 |
| Mixture of Agents | 프리셋이 가상 공급자 `moa`로, 참조 모델 → aggregator | — | 없음 | 3.6의 MoA 줄과 같다 |
| Codex app-server 런타임 | `openai/*` 턴을 Codex app-server에 넘겨 Codex 도구 · 샌드박스로, Hermes 도구는 MCP 콜백 | CLI 실행기 `codex`(`src/agent/cli-turn.ts`의 `codexArgs`) | 일부 | Hermes 쪽 미확인(Trade-offs · 승인 세부). app-server가 아니라 `codex exec`로 부르고 Iris 도구는 MCP 서버(`iris`)로 붙인다. 모델 단위가 아니라 프로필 전체가 Codex로 돈다 |

목록 35줄 · 표 35줄 · 있음 0 / 일부 13 / 없음 19 / 해당 없음 3 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 4

3.12 전체: 목록 67줄 · 표 67줄 · 있음 1 / 일부 23 / 없음 25 / 해당 없음 4 / 확인하지 못함 14 · 그 가운데 Hermes 쪽 미확인 12

## Iris에만 있는 것
