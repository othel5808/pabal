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

## Iris에만 있는 것
