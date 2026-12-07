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

영역마다 아래 표의 줄 수와 표시별 수다(각 표 아래 한 줄 셈을 다시 세어 맞춘 것). "Hermes 쪽 미확인"은 표시와 따로, 그 가운데 목록이 확인하지 못했다고 적은 줄의 수다. 맨 아래 "Hermes 쪽 미확인 항목"은 목록이 표에 넣지 않은 이름들이라 합계에 넣지 않았다.

| 영역 | Hermes 항목 | 있음 | 일부 | 없음 | 해당 없음 | 확인하지 못함 | 그 가운데 Hermes 쪽 미확인 |
|---|---|---|---|---|---|---|---|
| 1. CLI 명령 | 76 | 1 | 32 | 41 | 2 | 0 | 26 |
| 2. 슬래시 명령 | 98 | 6 | 48 | 39 | 5 | 0 | 16 |
| 3.1 대화 · 실행 방식 | 25 | 1 | 17 | 7 | 0 | 0 | 8 |
| 3.2 승인 · 보안 | 24 | 1 | 17 | 5 | 1 | 0 | 5 |
| 3.3 기억 · 학습 | 8 | 0 | 6 | 2 | 0 | 0 | 1 |
| 3.4 스킬 | 11 | 0 | 8 | 3 | 0 | 0 | 1 |
| 3.5 도구 · 도구 묶음 | 27 | 0 | 17 | 10 | 0 | 0 | 8 |
| 3.6 위임 · 하위 에이전트 | 11 | 0 | 7 | 4 | 0 | 0 | 1 |
| 3.7 예약 · 자동화 | 12 | 0 | 8 | 3 | 0 | 1 | 2 |
| 3.8 작업 관리(kanban) | 7 | 0 | 6 | 0 | 1 | 0 | 3 |
| 3.9 메신저 · 게이트웨이 | 99 | 5 | 32 | 61 | 1 | 0 | 43 |
| 3.10 음성 · 미디어 | 23 | 0 | 5 | 17 | 1 | 0 | 9 |
| 3.11 브라우저 · 컴퓨터 사용 · 웹 검색 | 18 | 0 | 4 | 12 | 0 | 2 | 8 |
| 3.12 모델 · 공급자 · 계정 | 67 | 1 | 23 | 25 | 4 | 14 | 12 |
| 3.13 프로필 · 설정 | 40 | 1 | 20 | 16 | 2 | 1 | 9 |
| 3.14 화면(TUI · 웹 · 대시보드 · 데스크톱) | 22 | 0 | 14 | 8 | 0 | 0 | 7 |
| 3.15 연동(MCP · ACP · IDE · API 서버) | 45 | 2 | 13 | 27 | 2 | 1 | 6 |
| 3.16 운영(로그 · 백업 · 업데이트 · 진단) | 10 | 0 | 4 | 5 | 0 | 1 | 4 |
| 3.17 그 밖(플러그인 · 훅 · 배치 실행 · Tool Gateway) | 19 | 0 | 3 | 15 | 1 | 0 | 7 |
| 3.18 없어졌거나 옮겨진 것(글머리표) | 66 | 3 | 7 | 23 | 33 | 0 | 9 |
| **합계** | **708** | **21** | **291** | **323** | **53** | **20** | **185** |
| Hermes 쪽 미확인 항목(따로) | 13 | 0 | 1 | 2 | 0 | 10 | 13 |

### Hermes에 있고 Iris에 없는 것 가운데 큰 것

- **메신저 플랫폼**: Iris가 잇는 것은 Discord와 메일뿐이다. Telegram · Slack · WhatsApp 등 나머지 31개 플랫폼과 잇는 코드가 없다(3.9 "지원 플랫폼" — "Webhooks" 줄은 들어오는 웹훅으로 `일부`).
- **음성**: 글 → 음성 · 받아쓰기 · 음성 모드 · 호출어가 모두 없다(3.10 "음성" 14줄 모두 `없음`).
- **들어오는 웹훅 · 외부 트리거**: 서명된 POST로 큐 작업을 만드는 받는 곳은 생겼다(`iris webhook`, `POST /hooks/in/<이름>`). 결과를 밖으로 전달하기 · 모델 없이 전달하기 · 스크립트 변환과 이벤트 묶기 · 받는 곳별 도구 · 프로필 · 예약 실행 부르기 · MS Graph · 메신저 웹훅 · A2A는 없다(3.9 "웹훅 · 외부 트리거" 15줄 가운데 `있음` 2 · `일부` 3 · `없음` 10).
- **컴퓨터 사용 · 봇 화면**: 화면을 보고 마우스 · 키보드를 다루는 도구와 사람이 넘겨받는 화면이 없다(3.11 "컴퓨터 사용" 5줄 모두 `없음`).
- **데스크톱 앱 · 원격 연결**: 화면은 브라우저로 여는 웹 화면뿐이고, 한 화면에서 여러 서버에 붙는 길이 없다(3.14).
- **플러그인 · 훅**: 기능을 덧붙이는 체계가 없다(3.17 "플러그인" 7줄 모두 `없음`, "훅" 6줄 가운데 5줄 `없음`).
- **컨테이너 · 원격 실행 환경**: 셸은 이 컴퓨터에서만 돈다. Docker · SSH · 클라우드 백엔드가 없다(3.13 "실행 환경").
- **Iris를 서버로 내는 연동**: ACP 서버 · OpenAI 호환 API 서버가 없다. ACP · MCP는 클라이언트로만 쓴다(1절 `hermes acp`, 3.15).
- **여러 봇이 한 방에서 논의하는 그룹 채팅**이 없다(3.14 "봇 그룹 채팅").
- **되감기**: 이전 메시지로 돌아가 고쳐 보내기 · 그 지점에서 분기하기가 없다(2절 `/rewind`). 파일 체크포인트 · `/rollback` · `/undo` · `/retry`는 있다(3.2 "체크포인트 · 되돌리기", 2절).

### Iris에 있고 Hermes에 없는 것

아래 "Iris에만 있는 것" 표에서 Hermes 목록에 가장 가까운 것조차 없는 것이다(목록에 없다는 뜻이고, Hermes를 실행해 확인한 것은 아니다).

- **멈춤 감독**: 작업에 묶인 확인 요청에 다른 프로필이 의견을 붙이고, 고칠 일이면 스스로 돌려보낸다.
- **리뷰 권고 모음**: 반영된 작업의 리뷰 권고를 모아 다음 작업 지시에 싣는다.
- **에이전트 이름표**: CLI로 Iris를 부리는 AI의 글 · 처리를 사용자 결정과 갈라 남긴다(`--as agent`).
- **오래 선 요청 알림**: 결정이 정한 시간 넘게 서 있으면 알린다.
- **일정 충돌 알림 · 메일 "할 일로" 제안 · 에이전트 일정 쓰기 기록**: 캘린더 · 메일과 할 일을 잇는 기능이다.
- **체험(`iris demo`)**: 임시 저장소와 가짜 작업자로 전체 흐름을 바로 돌려 본다.
- 가까운 것은 있으나 방식이 다른 것: 큐 작업의 검증 명령 → 다른 프로필 리뷰 → 반영 승인, 보호 경로 변경의 사람 승인, 큰 작업 나누기와 이어 올리기, 사람이 적는 할 일 · 캘린더 · 메일(아래 표).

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
| `hermes webhook` | 이벤트로 에이전트를 깨우는 동적 웹훅 구독 관리 | `iris webhook add · list · rm · on · off · rotate · test` | 일부 | 구독(받는 곳) 관리는 재시작 없이 된다. 깨우는 것은 대화 세션이 아니라 큐 작업이고, 결과 전달 · skill 묶기가 없다(3.9 "웹훅 · 외부 트리거"). 프로젝트의 `--webhook <URL>`은 Iris가 밖으로 알리는 쪽이다 |
| `hermes hooks` | `config.yaml`의 셸 훅 점검 · 동의 목록 관리 | — | 없음 | Hermes 쪽 미확인(훅별 payload 세부) |
| `hermes doctor` | 설정 · 의존성 진단(`--fix`) | `iris doctor`, `iris doctor --live [--prompt]` | 일부 | Hermes 쪽 미확인(`doctor` 플래그 목록). Iris에는 고쳐 주는 `--fix`가 없고, `--live`로 계정마다 CLI 로그인을 확인한다 |
| `hermes security audit` | venv · 플러그인 · MCP 서버의 공급망 취약점 점검(OSV.dev) | — | 없음 | `iris skill audit`는 설치한 스킬만 본다 |
| `hermes approvals` | 승인 이력을 훑어 허용 목록 제안 | — | 없음 | Hermes 쪽 미확인(들어온 판이 근사치) |
| `hermes dump` | 지원 요청용 설정 요약(평문) | — | 없음 | |
| `hermes prompt-size` | 시스템 프롬프트 + 도구 스키마의 바이트 내역 | — | 없음 | `iris task logs <id> --prompt`는 작업자에게 간 지시문을 보일 뿐 크기 내역이 아니다 |
| `hermes debug` | 디버그 보고 올리기 | — | 없음 | |
| `hermes backup` | Hermes 홈을 zip으로 백업 | `iris backup [create] [--out <파일>] [--with-secrets]`, `iris backup list` | 일부 | zip이 아니라 tar.gz 한 파일(본인만 읽음)이고 홈 전체가 아니다: DB(`VACUUM INTO` — 서버가 도는 중에도 한 시점)와 스킬만 넣고, 접근 토큰 · 프로젝트 없는 대화의 작업 폴더 · 첨부 · 스킬 안의 자격 파일은 `--with-secrets`일 때만, 큐 작업 폴더 · 로그 · 검증 출력 · 대화 스냅숏은 넣지 않는다. 키체인의 비밀값은 어느 경우에도 넣지 않는다. 기본 위치(데이터 홈의 `backups/`)의 보관 수는 `iris settings --backup-keep N`(기본 10, 사용자만) |
| `hermes import` | 백업 zip 복원 | `iris restore <파일> [--yes]` | 일부 | `iris backup`이 만든 파일만 받는다. 서버가 꺼져 있을 때만 되고, 덮어쓰기 전에 지금 상태를 먼저 백업하며, 백업의 DB 구조 버전이 지금 코드보다 새로우면 거절한다. 백업에 든 맨 위 항목(DB · `skills/` 폴더 등)은 통째로 바꾸므로 지금 `skills/` 안에만 있는 파일은 지워진다(비밀값을 빼고 만든 백업이면 그 안의 자격 파일만 지금 것을 옮겨 남긴다). 백업에 아예 없는 맨 위 항목(비밀값을 빼고 만든 백업의 접근 토큰 · `workspace/` · `uploads/`)만 지금 것을 그대로 둔다. 사용자만(에이전트 이름표면 거절) |
| `hermes snapshot` | 상태 스냅샷 목록 등 | — | 없음 | Hermes 쪽 미확인(참조 문서에 한 줄뿐) |
| `hermes checkpoints` | `/rollback`이 쓰는 그림자 저장소 점검 · 정리 | `iris checkpoints [list] \| show <대화> \| prune [<대화> \| --all] --yes` | 있음 | 그림자 저장소는 대화마다 따로다(`<데이터 홈>/checkpoints/<대화 id>/`). 목록은 대화별 개수 · 크기 · 합계, 정리는 사용자만 |
| `hermes logs` | 로그 보기 · 따라가기 · 걸러 내기 | `iris events [--task <id>] [--limit N] [-f]`, `iris task logs <id> [--run <run id>] [-f] [--raw] [--prompt]` | 일부 | Iris는 활동 기록과 작업별 실행 기록이다. 수준 · 기간 · 구성 요소로 거르는 옵션이 없다 |
| `hermes config` | 설정 보기 · 고치기(show, edit, get, set, unset, path, check) | `iris settings [--max-parallel N] [...]` | 일부 | 정해 둔 옵션만 바꾼다. 키 이름으로 읽기 · 지우기 · 편집기로 열기가 없다 |
| `hermes skin` | 표시 스킨 목록 · 전환 · 조정 | — | 없음 | Hermes 쪽 미확인(하위 명령 모름) |
| `hermes console` | "safe Hermes command console" 열기 | — | 없음 | Hermes 쪽 미확인(설명 한 줄뿐) |
| `hermes pairing` | 메신저 페어링 코드 승인 · 취소 | — | 없음 | Iris Discord는 페어링 코드 없이 허용 사용자 ID 목록만 받는다(`iris discord setup --user <내 사용자 ID>...`) |
| `hermes skills` | 스킬 찾기 · 설치 · 게시 · 점검 | `iris skill list \| show <이름> \| audit`, `iris skill search <낱말…> [--source ...]`, `iris skill inspect <식별자>`, `iris skill install <식별자> [--force]`, `iris skill update [<이름>] [--apply] \| rm <이름>` | 일부 | 게시(`publish`) · tap · opt-in/out · reset · config가 없다 |
| `hermes bundles` | 여러 스킬을 `/<name>` 하나로 묶기 | — | 없음 | |
| `hermes curator` | 에이전트가 만든 스킬의 백그라운드 정리 | `iris skill curate status \| run [--dry-run]`, `iris skill pin \| unpin \| archive \| restore <이름>`, `iris skill archived`, `iris settings --skill-curate on\|off --skill-stale-days N --skill-archive-days N --skill-curate-every-days N` | 일부 | 상태 · 돌리기(미리 보기) · 고정 · 고정 풀기 · 보관 · 되살리기 · 보관된 것 목록은 있다. 멈추기 · 다시 켜기는 설정 `--skill-curate off\|on`으로 한다. 백업 · 되돌리기(`backup` · `rollback`) · 보관 지우기(`prune`) · 잠금(`lock`) · 백그라운드 실행 옵션이 없다. 바꾸는 명령은 사용자만(에이전트 이름표면 거절) |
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
| `hermes update` | 최신 안정판(또는 고른 채널)으로 업데이트 | `iris update --from <브랜치> --check`, `iris update --from <브랜치> --apply [--yes] [--repo <폴더>]` | 일부 | Hermes 쪽 미확인(updating.md 세부). 원격에서 받지 않고 이 컴퓨터의 브랜치를 빨리감기 병합한다(채널 없음). `--check`는 커밋 수 · DB 구조 버전 · 도는 실행 · 재시작할 수 있는지만 보이고, `--apply`는 백업 → 병합 → 웹 빌드 → 상주 실행 재시작 → `iris doctor`, 병합 뒤 걸음이 실패하면 HEAD가 아직 그 병합 결과이고 작업 폴더가 깨끗할 때만 병합 전 커밋으로 되돌린다 — 아니면 되돌리지 않고 손으로 하라고 알리며, 되돌리기 · 다시 빌드 · 다시 재시작도 실패할 수 있다(그때는 실패한 것을 알린다). DB는 되돌리지 않는다. 의존성 설치 · 설정 이전 · 영수증이 없다. 사용자만 |
| `hermes uninstall` | Hermes 제거 | — | 없음 | `iris service uninstall`은 자동 시작만 지운다 |
| 플러그인이 더하는 명령 | 플러그인 설치 시 생기는 명령(`hermes honcho` 등) | — | 없음 | Hermes 쪽 미확인(이름만 모음). Iris에는 플러그인 체계가 없다 |

목록 76줄 · 표 76줄 · 있음 1 / 일부 32 / 없음 41 / 해당 없음 2 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 26

## 2. 슬래시 명령

Hermes는 세션 안에서 치는 `/명령`이다. Iris에서 대화 안의 명령은 웹 입력칸과 `iris chat`이 함께 받는 것(`/project` `/profile` `/model` `/mode` `/rollback` `/undo` `/retry` `/goal` `/context` `/agents` `/continue` `/help`), `iris chat`만 받는 것(`/file` `/image` `/compact` `/exit` `/quit`), Discord 채널의 `!` 명령(`!new` `!stop` `!status` `!task` `!help`)이다. 모르는 `/낱말`은 보내지 않고 안내한다(`parseCommand`). 대응이 CLI 명령 · 웹 단추면 다른 점에 그렇게 적는다.

목록 2절의 "어디서" 칸(CLI · 메신저)은 이 표에 옮기지 않았다. 목록의 "확인하지 못한 것"에 그 칸이 문서끼리 어긋난다는 항목이 있다(classic CLI에서 되는 명령의 범위) — 5단계의 "Hermes 쪽 미확인 항목" 절이 다룬다.

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| `/new [name]` (별칭 `/reset`) | 새 세션 시작(새 ID · 빈 기록) | 웹 "새 대화" 단추, Discord `!new [지시]` | 일부 | `iris chat` 안에는 새 대화 명령이 없다(다시 실행한다) |
| `/clear` | 화면을 지우고 새 세션 | — | 없음 | |
| `/history` | 대화 기록 보기 | `iris session show <id>`, 웹 "대화" 화면 | 일부 | 슬래시가 아니라 CLI · 웹 |
| `/save <json\|md\|html> [filename] [redact]` | 현재 세션을 JSON · Markdown · HTML로 내보내기 | `iris session export <id> [--format md\|html] [--from <메시지 번호>] [--to <메시지 번호>] [--out <파일>]`, 웹 "대화 내보내기" 단추 | 일부 | Hermes 쪽 미확인(일부 문서에서 언급뿐). 슬래시가 아니라 CLI · 웹. JSON과 비밀값 가림 옵션이 없고 범위 고르기가 있다 |
| `/prompt` (별칭 `/compose`) | 다음 프롬프트를 `$EDITOR`에서 작성 | — | 없음 | |
| `/retry` | 마지막 메시지 다시 보내기 | `/retry` (`iris chat` · 웹 입력칸) | 있음 | 같은 글 · 첨부로 새 요청을 보내고 앞 주고받기는 기록에 남긴다(빼려면 `/undo`). 요청이 도는 중에는 거절한다. `iris task retry <id>`는 큐 작업용이다 |
| `/undo` | 마지막 주고받기 한 쌍 지우기 | `/undo` (`iris chat` · 웹 입력칸) | 일부 | 확인을 받고 대화 기록에서 뺀다(지우지 않고 모델에게 가지 않게 — 원문은 기록에 남는다. 파일은 되돌리지 않는다). CLI 실행기(Claude · Codex · Antigravity) 대화는 실행기 쪽 대화에 그 주고받기가 남아 에이전트가 기억할 수 있다. 압축 요약 앞으로는 빼지 못한다 |
| `/rewind [N \| fork N]` | 이전 메시지를 골라 고쳐 다시 보내거나 그 지점에서 분기 | — | 없음 | Hermes 쪽 미확인(TUI `--tui-native` 모드 이름만) |
| `/title [name]` | 세션 제목 설정 · 보기 | 웹 대화 메뉴 "이름 바꾸기" | 일부 | 웹만. 명령이 없다 |
| `/compress [here [N] \| focus topic]` | 수동 컨텍스트 압축 | `/compact` (`iris chat`만) | 일부 | native 실행기만 Iris가 줄인다(claude · codex · agy는 그 CLI가 스스로). `here N` · `focus`가 없고 웹 입력칸에는 없다 |
| `/rollback [number]` | 파일 시스템 체크포인트 목록 · 복원 | `/rollback [번호 [파일]]` (`iris chat` · 웹 입력칸) | 있음 | 번호를 주면 바뀔 파일 · 손으로 고친 것으로 보이는 파일을 먼저 보이고 확인 뒤 되돌린다. 되돌리기 직전 상태도 스냅숏으로 남긴다. 스냅숏의 단위는 3.2 "체크포인트 · 되돌리기" |
| `/diff [staged\|all\|session] [--stat] [path…]` | 작업 폴더의 git 변경 보기 | `iris task diff <id>` | 일부 | 슬래시가 아니라 CLI이고 큐 작업의 변경만 본다. 대화의 변경은 없다 |
| `/backup [snapshot\|export\|import]` | 상태 스냅샷과 프로필 보관 파일 | `iris backup [create] [--out <파일>] [--with-secrets]`, `iris backup list`, `iris restore <파일> [--yes]` | 일부 | 슬래시가 아니라 CLI다. 프로필 하나만 내보내기 · 가져오기가 없고 데이터 홈 단위다(1절 `hermes backup` · `hermes import`) |
| `/stop` | 진행 중인 턴을 끊고 백그라운드 프로세스 · 하위 에이전트 종료 | `iris chat`에서 Ctrl+C, 웹 입력칸의 멈춤 단추, Discord `!stop`, `iris session stop <id>` | 일부 | 슬래시가 아니다. 그 대화의 `process` 도구로 띄운 프로세스까지 끝내는지는 확인하지 못했다 |
| `/pause [reason \| off]` | 전역 비상 정지(세션 안 형태) | — | 없음 | |
| `/discard [admission_id]` | 게이트웨이 재시작으로 잃은 턴을 버려 대기 중인 프롬프트가 진행되게 함 | — | 없음 | |
| `/queue <prompt>` (별칭 `/q`) | 다음 턴으로 프롬프트 대기(목록 · 고치기 · 지우기 · 옮기기) | 다른 대화 · 우편함에서 온 요청, Codex · agy 실행기로 도는 대화에 보낸 메시지 | 일부 | 슬래시가 없다. 사용자가 도는 중에 보낸 말은 대기하지 않고 지금 실행에 합쳐진다(`/steer` 줄). 따로 차례를 기다리는 것은 출처가 있는 요청(`src/core/sessions.ts`의 `takeSteer`가 `origin`이 있는 것은 합치지 않음)과 Codex · agy 실행기 대화(`src/agent/cli-turn.ts`가 `steer`를 Claude Code 실행기에서만 부름)뿐이다. 대기 목록을 보거나 고치거나 순서를 바꾸는 명령이 없다 |
| `/steer <prompt>` | 다음 도구 호출 뒤에 끼워 넣는 중간 지시 | 도는 중에 보낸 메시지(웹 입력칸 · `iris chat`) — "진행 중 피드백" | 일부 | Hermes 쪽 미확인(일부 문서에서 언급뿐). 슬래시가 아니라 도는 중에 보내면 늘 이렇게 된다: `src/core/sessions.ts`의 `takeSteer`가 꺼내 본체 루프는 다음 모델 호출 앞에(`src/agent/loop.ts`의 `absorb`), Claude Code 실행기는 다음 단계 사이에(`src/agent/cli-turn.ts`의 `steer`) 끼워 넣는다. Codex · agy 실행기 대화는 합치지 않고 다음 차례로 돈다 |
| `/goal <text>` | 지속 목표: 판정 모델이 완료 여부를 보고 자동 계속 | `/goal <글>`, `/goal`, `/goal off`, `/goal --max <N> [글]` (`iris chat` · 웹 입력칸) | 있음 | Hermes 쪽 미확인(일부 문서에서 이름만). 답이 끝날 때마다 도구 없는 짧은 호출로 끝남 · 안 끝남 · 물어야 함을 판정하고, 안 끝났으면 남은 일을 붙여 스스로 이어 보낸다(상한 기본 20번). 사용자와 하는 대화에서만 세운다(하위 · 검토 대화 · 큐 작업 · Discord에는 없다). 웹 대화 화면에 목표 표시와 끄기 단추가 있다(3.1 "지속 목표") |
| `/loop [interval] <prompt> [--times N] [--forever] [--later] [--until <cond>]` | 이 세션에서 프롬프트를 주기적으로 다시 실행 | — | 없음 | Hermes 쪽 미확인(일부 문서에서 찾지 못함). `iris schedule`은 대화가 아니라 큐 작업을 만든다 |
| `/refine [focus]` | 기억 · 스킬 자기 개선 검토를 지금 실행 | — | 없음 | Iris 회고 학습은 설정(`iris settings --learning auto\|propose\|off`)대로 돌 뿐, 지금 돌리는 명령이 없다 |
| `/review [instructions]` | 방금 다룬 작업을 독립 검토 하위 에이전트에게 맡김 | 대화 도구 `request_review` | 일부 | Hermes 쪽 미확인(들어온 판이 근사치). 사용자가 치는 명령이 아니라 대화 에이전트가 부르는 도구다 |
| `/moa <prompt>` | 기본 Mixture of Agents 프리셋으로 한 번 실행 | — | 없음 | |
| `/resume [all] [full] [search <q> \| number\|name\|id]` | 이전 대화로 돌아가기 | `iris chat --resume <세션 id>`, 웹 "대화" 화면의 대화 목록 · "대화 찾기" | 일부 | Hermes 쪽 미확인(`/resume search`의 들어온 판). 대화 안에서 전환하는 명령이 없다 |
| `/redraw` | 화면 전체 다시 그리기 | — | 해당 없음 | `iris chat`은 전체 화면 TUI가 아니라 줄 단위 입력(readline)이다 |
| `/status` | 세션 정보(모델 · 프로필 · ID · 토큰 등)와 세션 요약 | Discord `!status`, `iris status`, 웹 "대화" 화면의 설정 줄 | 일부 | 대화 안의 명령이 아니다. `!status`는 작업 · 확인함 현황과 채널의 대화 상태이고 토큰은 싣지 않는다 |
| `/context [all]` (별칭 `/ctx`) | 컨텍스트 창 사용 내역(범주별) | `/context` (`iris chat` · 웹 입력칸 · 보드 창), 웹 대화 화면 설정 줄의 "창 N%" | 일부 | 별칭 `/ctx` · `all`이 없다(늘 다 보인다). 창 크기 · 쓴 양(마지막 모델 요청의 입력과 그 답)과 퍼센트 · 자동 요약 문턱을 보인다. 범주별(시스템 프롬프트 · 도구 정의 · 기억과 스킬 · 대화 글 · 도구 결과 · 붙인 파일)은 native 실행기 대화만이고 글자 수로 어림한 값이라고 밝힌다. claude · codex · agy 대화는 그 CLI가 마지막 요청의 크기를 알려 줄 때만 그 값을 출처와 함께 보이고, 아니면 "알 수 없음"이다 |
| `/agents` (별칭 `/tasks`) | 이 세션의 활성 에이전트 · 실행 중 작업 | `/agents` (`iris chat` · 웹 입력칸 · 보드 창) | 있음 | 별칭 `/tasks`가 없다. 이 대화(와 그 아래 하위 대화)가 만든 하위 대화 · 위임 · 검토 대화, 제안이 승인되어 만들어진 큐 작업 · 예약(승인 전 · 거절된 제안도), 도는 백그라운드 실행을 상태 · 시작 · 마지막 활동과 함께 한 줄씩 보인다. 보기만 한다 — 멈추기 · 지우기는 각 화면 · 명령에서 한다 |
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
| `/curator [status\|run\|pin\|archive]` | 스킬 백그라운드 정리 제어 | `iris skill curate status \| run`, `iris skill pin \| archive <이름>`, 웹 "스킬" 화면의 "정리" · "보관된 스킬" 칸과 줄마다 고정 · 보관 단추 | 일부 | 슬래시 · 메신저 명령이 아니라 CLI · 웹이다. 대화 에이전트에게는 이 길이 없다(사용자만 바꾼다) |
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
| `/update` | Hermes 업데이트 | `iris update --from <브랜치> --check`, `iris update --from <브랜치> --apply [--yes] [--repo <폴더>]` | 일부 | 슬래시가 아니라 CLI다 — 사람이 부르는 명령이라 대화 · 메신저 안에서는 부르지 못한다(1절 `hermes update`) |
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

목록 98줄 · 표 98줄 · 있음 6 / 일부 48 / 없음 39 / 해당 없음 5 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 16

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
| 지속 목표 (/goal) | 판정 모델이 턴마다 끝났는지 보고 안 끝났으면 자동으로 이어 간다(기본 20턴) | `/goal <글>` · `/goal` · `/goal off` · `/goal --max <N>` (`iris chat` · 웹 입력칸), 웹 대화 화면 위쪽의 목표 표시(끄기 · 다시 이어 가기), `src/core/goal.ts` | 있음 | Hermes 쪽 미확인(일부 문서에서 이름만). 판정은 도구 없는 짧은 호출 한 번이고(native 대화는 그 대화의 프로필 · 모델, CLI 실행기 대화는 설정의 도우미 프로필 — 없으면 판정하지 못해 멈춘다), 끝남 · 물어야 함 · 상한(기본 20번, 1 ~ 100) · 같은 남은 일 세 번 내리 · 판정 출력을 읽지 못함 · 사용자가 멈춤이면 멈추고 알린다. 사용자가 보낸 메시지가 먼저이고, 승인 방식은 바뀌지 않는다. 웹 대화는 서버가 돌리므로 브라우저를 닫아도 · 서버를 다시 띄워도 이어 가고, `iris chat`은 그 프로세스가 살아 있는 동안이다. 세우고 바꾸는 것은 사용자(터미널 · 웹)뿐이다 — 에이전트 도구 · 큐 작업 · 하위 대화 · Discord에는 없다 |
| 목표 완료 계약 · 추가 기준 · 품질 게이트 | "끝"의 기준 다섯 칸, 진행 중 기준 덧붙이기, exit 0이어야 하는 셸 명령 게이트 | 프로젝트 `--verify <명령>`, `--chat-verify on\|off`(`src/agent/loop.ts`의 `chatVerify`) | 일부 | 통과해야 하는 명령만 비슷하다. 프로젝트마다 정하고(큐 작업 · 대화에서 바뀐 뒤 검증), 목표마다 계약 · 기준을 두는 것이 없다 |
| 반복 루프 (/loop) | 세션 안에서 프롬프트를 주기적으로 다시 실행(간격 · 횟수 · 멈춤 조건) | — | 없음 | Hermes 쪽 미확인(일부 문서에서 찾지 못함). `iris schedule`은 대화가 아니라 큐 작업을 만든다(3.7) |
| 컨텍스트 참조 (@ 문법) | 메시지 안에서 파일 · 줄 범위 · 폴더 · git diff · 커밋 · URL을 바로 붙인다 | `iris chat --file <파일>...`, `/file <파일>`, 웹 "파일 붙이기" | 일부 | 파일을 붙이면 모델에는 파일 위치가 간다. 줄 범위 · 폴더 · diff · URL을 글 안에서 펼치는 문법이 없다 |
| 이미지 붙여넣기 · 비전 경로 선택 | 클립보드 이미지 첨부. 비전이 없는 모델이면 보조 비전 모델의 설명문으로 바꾸고, 최근 이미지를 다시 보냄 | 웹 입력칸에 붙여 넣기, `iris chat --image <이미지 파일>...`, `/image <파일>`, 도구 `view_image` | 일부 | 이미지를 받지 못하는 모델이면 자리 표시 글로 바꿔 보낸다(`src/agent/providers/openai.ts`). 보조 비전 모델의 설명으로 바꾸기 · 다시 보낼 장수 설정이 없고, `iris chat`에는 클립보드 붙여 넣기가 없다 |
| 문서 추출 (read_file) | `read_file`이 ipynb · docx · xlsx · SQLite(선택 변환기로 PDF 등)를 Markdown으로 바꿔 읽음 | 도구 `read_file` | 일부 | 텍스트 파일만 읽고 이진 파일은 거절한다(`src/agent/tools.ts`의 `readFile`). 문서 변환이 없다 |
| 산출물 모드 (Deliverable Mode) | 메신저 응답 글의 파일 절대 경로를 찾아 그 파일을 첨부로 올린다 | — | 없음 | Discord 답에 파일을 올리는 코드를 찾지 못했다(`src/gateway/discord.ts`는 받은 첨부만 다룬다) |

목록 15줄 · 표 15줄 · 있음 1 / 일부 10 / 없음 4 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 5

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

3.1 전체: 목록 25줄 · 표 25줄 · 있음 1 / 일부 17 / 없음 7 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 8

### 3.2 승인 · 보안

Iris의 대화 도구 승인은 `src/agent/permissions.ts`의 `decide`가 정한다. 명령 글자가 아니라 동작 종류(읽기 · 쓰기 · 실행 · 외부 읽기 · 되돌리기 어려움 · 외부 공개)로 가르고(`src/agent/tools.ts`의 `classifyCommand`), 승인 방식은 넷이다(`/mode <plan|ask|edit|auto>`, 웹 설정 줄 "승인 방식"). 물음은 "확인함" 화면 · Discord 확인 요청 단추로 온다. 큐 작업의 작업자에게는 `git push` · `gh`의 공개 명령을 막는 대리 스크립트를 앞세운다(`src/engine/guard.ts`의 `ensureShims`).

#### 승인 · 보안

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 위험 명령 승인 모드 (`approvals.mode`) | 위험 패턴과 대조. `smart`(보조 LLM이 위험도 판정) · `manual`(늘 물음) · `off`. 컨테이너 백엔드는 검사 건너뜀 | `/mode <plan\|ask\|edit\|auto>`, 프로필 `--mode plan\|ask\|edit\|auto`, `src/agent/permissions.ts`의 `decide` | 일부 | 모델이 위험도를 판정하는 방식이 없다. 동작 종류로 갈라 승인 방식에 따라 묻거나 허용한다 |
| YOLO 모드 | 그 세션의 위험 명령 물음을 전부 건너뜀(고정 차단 등은 남음). 세션에 저장 | `/mode auto` | 일부 | 자동에서도 외부 공개 · 되돌리기 어려운 동작 · 보호 경로 · 작업 폴더 밖 쓰기는 묻는다 |
| 고정 차단 목록 (Hardline Blocklist) | `rm -rf /`, 포크 폭탄, `mkfs`, `dd` 등은 어떤 설정으로도 실행 불가 | `src/agent/tools.ts`의 `shellBlocked`, `DESTRUCTIVE_RE` | 일부 | 승인 방식과 상관없이 막는 것은 키체인 읽기 · 연결 계정을 바꾸는 `iris connect`, 데이터 홈 건드리기뿐이다. `rm -rf` · `dd` · `mkfs` · 포크 폭탄은 "되돌리기 어려운 동작"으로 승인을 묻는다 |
| 게이트웨이 자기 중지/재시작 차단 | 감독되는 게이트웨이 안에서 게이트웨이를 멈추거나 재시작하는 명령을 거부 | — | 없음 | Iris 서버를 멈추는 명령을 따로 막지 않는다. `kill` · `pkill`은 "되돌리기 어려운 동작"으로 승인을 묻는다 |
| 사용자 거부 규칙 (`approvals.deny`) | glob 패턴에 맞는 터미널 명령을 무조건 차단 | `iris deny [list] \| add '<패턴>' \| rm <번호>`, 웹 시스템 화면의 "막는 규칙" 칸, `src/core/deny-rules.ts`의 `matchDenyRule` | 일부 | 명령 전체와 이어 쓴 조각(`&&` `;` `\|` 등)마다 글롭으로 맞추고, 승인 방식 · yolo · 큐 작업보다 먼저 거부한다(에이전트에 걸린 규칙 번호 · 패턴). 대소문자를 가린다. Iris에 셸 명령을 묻지 않는 실행기(Codex 대화, 큐 작업의 Claude · Codex · Antigravity · shell 작업자)에는 닿지 않는다 — 그럴 때 알린다. 바꾸기는 사용자만, 사건 `deny.command` |
| 승인 시간 제한 · 사람 없는 실행 | 답이 없으면 거부(기본 300초). 크론 · 한 번 질의 · 웹훅은 deny 또는 approve | `src/agent/permissions.ts`의 `decide`(`unattended`) | 일부 | 시간 제한이 없다(답할 때까지 기다린다). 지켜보지 않는 실행(큐 작업 · 리뷰)은 물을 것을 늘 거부한다. 자동 승인으로 바꾸는 설정은 없다 |
| 공유 채팅의 승인자 지정 | 메신저 채팅에서 누가 승인에 답할 수 있는지 정함 | `iris discord setup --user <내 사용자 ID>...` | 일부 | Hermes 쪽 미확인(`approvals.approvers`의 들어온 판). Discord는 허용 사용자 ID에 든 사람만 받는다(`src/gateway/discord.ts`의 `allowed`). 승인자를 따로 정하는 것은 없다 |
| 영구 허용 목록 · 승인 기록에서 제안 | "always" 승인을 설정에 저장, 지난 승인 기록으로 허용 목록 후보 제안 | "확인함" 화면의 "계속 허용" | 일부 | Hermes 쪽 미확인(`hermes approvals suggest`의 들어온 판). "계속 허용"은 그 대화 안에서만이고(`allowKey`) 외부 · 파괴적 동작은 똑같은 호출에만 적용된다. 영구 목록 · 제안이 없다 |
| 파괴적 슬래시 명령 · MCP 재적재 확인 | `/clear` `/new` `/undo` `/reload mcp` 전에 확인 | `/undo`의 확인(`iris chat` · 웹 확인 대화상자) | 일부 | `/undo`는 뺄 주고받기를 보이고 확인을 받는다. `/clear` · MCP 다시 읽기 명령은 없고, 새 대화는 기존 대화를 남긴다 |
| `execute_code` 스크립트 통째 승인 | 스크립트 안의 하위 프로세스는 패턴 검사를 거치지 않으므로 스크립트 전체를 한 번 물음 | — | 해당 없음 | Iris에는 `execute_code` 같은 스크립트 실행 도구가 없다(3.5) |
| 파일 쓰기 안전 (보호 경로 · `HERMES_WRITE_SAFE_ROOT`) | 자격 증명 경로 쓰기를 차단, `.env`류 읽기 거부, 지정 폴더 밖 쓰기 강제 차단 | `src/agent/tools.ts`의 `protectedPath` · `commandGuard`, 작업 폴더 밖 판정 `resolvePath` | 일부 | 막지 않고 묻는다: 작업 폴더 안의 보호 경로(`.git` · `.ssh` · `.env` · 셸 설정 등)는 승인 방식과 상관없이 건별로, 작업 폴더 밖 쓰기도 묻는다. 셸 명령도 글자 모양으로 본다. 읽기는 막지 않는다 |
| 게이트웨이 사용자 인가 · DM 페어링 | 허용 목록 차례로 확인, 모르는 사용자에게 페어링 코드 | `iris discord setup --user <내 사용자 ID>...` | 일부 | 허용 사용자 ID 목록만 있다. 페어링 코드 · 전체 허용이 없다 |
| 환경 변수 · 자격 증명 파일 통과 | 자식 프로세스에서 민감한 환경 변수를 빼고, 스킬이 선언한 것만 통과. MCP 오류의 키를 가림 | `src/engine/guard.ts`의 `workerEnvFor`, `iris mcp add <이름> [--env <넘겨줄 환경 변수 이름>]... -- <명령> [인자…]` | 일부 | 셸 도구 · 작업자 환경에서 빼는 것은 `IRIS_` · `GIT_CONFIG_`로 시작하는 변수뿐이다. MCP 서버에는 고른 변수 이름만 넘긴다. 스킬 선언 · 오류 가림이 없다 |
| 웹사이트 차단 목록 · SSRF 보호 | 지정 도메인 차단, 사설망 · 루프백 · 메타데이터 주소 차단 | `iris deny site [list] \| add <도메인> \| rm <번호>`, `iris deny private [on\|off]`, 웹 시스템 화면의 "막는 규칙" 칸, `src/core/url-guard.ts`의 `guardedFetch` | 일부 | 차단 사이트와 주소 판정(메타데이터 · 링크 로컬은 늘, 루프백 · 사설망 · CGNAT는 기본으로 막음)이 `web_fetch` · SearXNG 검색 · 미디어 생성 · HTTP MCP 서버에 걸린다(리다이렉트도). 사설망 · 루프백은 사용자가 풀 수 있고, 검색 · 미디어 · MCP는 설정에 적은 호스트면 지나간다. 브라우저 · 이미지 분석 도구는 없고, 스킬 마켓 내려받기 · CLI 실행기의 자체 웹 읽기 · 셸 명령 안의 접속에는 걸리지 않는다 |
| 컨텍스트 파일 주입 검사 | AGENTS.md 등을 넣기 전에 주입 문구 · 숨은 주석 · 유출 시도 · 보이지 않는 글자 검사 | `src/agent/websearch.ts`의 `untrusted`, 메일 결과의 `<untrusted_mail_data>` 봉투, `src/skills/guard.ts`의 `scanSkill` | 일부 | 웹 · 메일 결과를 "자료이지 지시가 아님" 봉투에 넣고, 스킬은 설치 때 검사한다. 시스템 글에 넣는 글을 주입 문구로 검사하는 것은 없다 |
| 공급망 권고 검사 | 설치된 Python 패키지를 오염 버전 목록과 대조 | — | 없음 | `iris skill audit`는 설치한 스킬만 다시 검사한다 |

목록 16줄 · 표 16줄 · 있음 0 / 일부 13 / 없음 2 / 해당 없음 1 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 2

#### 체크포인트 · 되돌리기

Iris 대화의 되돌리기 안전망(`src/core/checkpoints.ts`)이다. 대화 에이전트가 작업 폴더를 바꾸기 전에 `<데이터 홈>/checkpoints/<대화 id>/`의 그림자 git 저장소에 스냅숏을 남긴다 — 사용자 저장소의 `.git` · 브랜치는 건드리지 않고 git 저장소가 아닌 폴더에서도 된다. 켜고 끄기는 `iris settings --checkpoints on|off` · 웹 시스템 화면의 스위치(기본 꺼짐, 대화 YOLO인 대화는 늘 남김, 사용자만 바꿈). 큐 작업은 대상이 아니다 — 엔진이 만든 worktree에서 돌아 반영 전에는 원본 폴더가 바뀌지 않고, 변경은 `iris task diff <id>`로 본다.

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 체크포인트 (Checkpoints, v2) | 쓰기 · 파괴적 명령 전에 프로젝트를 그림자 git 저장소에 자동 스냅숏(기본 꺼짐) | 설정 `checkpoints`(`iris settings --checkpoints on\|off`, 웹 시스템 화면 "대화 되돌리기 스냅숏") | 일부 | 요청마다 한 번이다: 하네스 본체는 작업 폴더를 바꾸는 도구를 처음 쓰기 직전, CLI 실행기 대화는 요청을 시작할 때(도구 호출을 낱낱이 보지 못한다 — 한 요청 안의 여러 변경은 한 시점으로만 되돌아가고 작업 폴더 밖 쓰기는 되돌리지 못한다). 저장소는 대화마다 따로다. `.gitignore`를 따르고 큰 파일(기본 20MB 넘음)은 건너뛴다. 대화 YOLO인 대화는 설정과 상관없이 남긴다 |
| 되돌리기 (`/rollback`) | 체크포인트 목록 · 복원(손 편집 보존) · 미리 보기 · 파일 하나 복원 | `/rollback [번호 [파일]]` (`iris chat` · 웹 입력칸) | 일부 | 목록 · 미리 보기 · 파일 하나 복원은 같다. 손으로 고친 파일은 보존하지 않고 미리 보기에 "손으로 고침"으로 드러낸 뒤(파일 시각으로 가른 추정), 되돌리기 직전 상태를 스냅숏으로 남겨 그 번호로 다시 꺼내게 한다 |
| 체크포인트 저장소 관리 · 한도 | 개수 · 크기 한도, 자동 정리, 크기 보기 · 정리 · 삭제 명령 | `iris settings --checkpoint-max-count N --checkpoint-max-mb N --checkpoint-file-mb N`, `iris checkpoints [list] \| show \| prune` | 있음 | 대화마다 개수(기본 50), 모든 대화 합친 크기(기본 1000MB) — 넘으면 오래된 것부터 지운다. 대화를 지우면 그 스냅숏도 지운다 |

목록 3줄 · 표 3줄 · 있음 1 / 일부 2 / 없음 0 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 0

#### 자격 증명(볼트 · 풀)

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 자격 증명 볼트 (Passwords & Logins) | 로그인 페이지에서 아이디 · 비밀번호를 받아 암호화 저장하고 직접 채움(모델은 못 봄), TOTP | — | 없음 | Hermes 쪽 미확인(금고 키 보관 · 보장 범위). Iris의 키체인 보관은 연결 계정의 비밀값뿐이고(`iris connect secret <이름>`) 에이전트가 쓰지 않는다 |
| 1Password · Bitwarden · 실제 브라우저 로그인 연동 | `op` · `bw` CLI와 브라우저에 저장된 비밀번호도 채움 출처로 | — | 없음 | Hermes 쪽 미확인("내 프로필로 브라우징"이 들어온 판) |
| 카드 · 주소 채움 | 카드 · 주소를 저장해 결제 사이트에서만 채움(매번 승인) | — | 없음 | 카드 · 주소를 저장하거나 채우는 기능이 없다. 키체인 보관은 연결 계정의 비밀값뿐이다 |
| 자격 증명 풀 (Credential Pools) | 같은 공급자에 키 · OAuth 토큰 여럿, 429 · 402 · 401 때 다음 키로 자동 전환, 환경 변수 자동 수집 | `iris profile add ... [--fallback <계정>]...`, `src/core/routing.ts`의 `pickAccount` | 일부 | Hermes 쪽 미확인(풀의 세부 동작). 기본 계정이 한도 · 인증으로 막히면 프로필에 적은 대체 계정으로만 옮긴다. 공급자별 풀 · 키 자동 수집이 없다 |
| 풀 회전 전략 · 우선순위 | `fill_first` · `round_robin` · `least_used` · `random`, 우선순위 바꾸기 | `iris profile set <프로필> [--fallback <계정>]...` | 일부 | 순서는 기본 계정 다음 `--fallback`을 적은 차례 하나뿐이다. 전략 고르기가 없다 |

목록 5줄 · 표 5줄 · 있음 0 / 일부 2 / 없음 3 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 3

3.2 전체: 목록 24줄 · 표 24줄 · 있음 1 / 일부 15 / 없음 7 / 해당 없음 1 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 5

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
| Curator(스킬 자동 정리) | 에이전트가 만든 스킬을 사용 기록으로 stale · archived로 옮김, 통합, 보고서 | `src/core/skill-curator.ts`의 `curate`(`iris serve` 안의 주기 실행 · `iris skill curate run`), 쓰임 기록 `src/core/skill-records.ts`, 웹 "스킬" 화면 | 일부 | 에이전트가 만든 스킬(승인한 `save_skill`, 지금 파일이 승인 때와 같은 것)만 마지막으로 쓰인 뒤(없으면 만든 뒤) 14일이면 묵힘, 30일이면 보관으로 옮긴다(날수는 설정, 기본 켜짐, 7일마다 · 돌고 있는 실행이 없을 때, 처음에는 주기 하나를 기다린다). 보관은 `<홈>/skills/.archive`로 옮길 뿐 지우지 않는다. 마켓 · 손으로 넣은 · 이 기능 전에 만든 스킬은 대상이 아니다. 보고는 파일이 아니라 사건(`skill.curated` · `skill.curate_run`)과 마지막 실행 기록이다. 비슷한 스킬 합치기(통합) · 통합 전 스냅숏과 되돌리기 · 변경 원장 · 잠금 · 보관 지우기 · 기본 스킬 보관이 없다 |
| 스킬 보호 · 되돌리기(pin · lock · 백업 · 원장) | 보관 · 변경 막기, 스냅숏 · 롤백, 변경 원장 | `iris skill pin \| unpin <이름>`, 웹 "스킬" 화면의 고정 단추 | 일부 | 고정하면 자동 정리가 옮기지 않는다(보관만 막는다 — 지우기 `iris skill rm`은 막지 않는다). 잠금 · 스냅숏 · 롤백 · 변경 원장 · 보관 TTL 지우기가 없다. 바꾸는 길은 `save_skill`의 승인 대기와 `iris skill update`뿐이다 |

목록 11줄 · 표 11줄 · 있음 0 / 일부 8 / 없음 3 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 1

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
| 예약 작업 만들기 | 한 번 또는 반복 작업을 새 에이전트 세션으로 실행, 웹훅으로도 실행, 프롬프트 주입 검사 | `iris schedule list \| add --name <이름> --project <p> --cron "<분 시 일 월 요일>\|@every 30m" "<작업 제목>" [--body <글>] [--profile p]`, 웹 "예약 실행" 화면, 대화 도구 `propose_schedule` | 일부 | 대화가 아니라 큐 작업을 만든다. 웹훅으로 예약 실행을 돌리기 · 프롬프트 검사가 없다(들어오는 웹훅은 예약 실행을 부르지 않고 작업을 직접 만든다 — 3.9). 대화에서는 제안만 하고 확인함에서 승인한다 |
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
| Webhooks | HTTP 서버가 POST를 받아 에이전트 실행(아래 "웹훅 · 외부 트리거") | 들어오는 웹훅 `POST /hooks/in/<이름>`(아래 "웹훅 · 외부 트리거") | 일부 | Hermes 쪽 미확인(core · plugin 구분). 받아서 큐 작업을 만들 뿐 결과를 전달하지 않는다 |
| Feishu / Lark | 카탈로그 plugin. 문서 댓글 도구 | — | 없음 | Hermes 쪽 미확인(기본 설치 여부가 문서끼리 어긋남) |
| DingTalk | Stream Mode 봇(Labs plugin). AI Cards, QR 설정 | — | 없음 | |
| WeCom (AI Bot) | WebSocket(Labs plugin). DM · 그룹 정책 | — | 없음 | Hermes 쪽 미확인(Labs plugin으로 옮겨진 판) |
| WeCom Callback | self-built app callback(같은 Labs plugin) | — | 없음 | Hermes 쪽 미확인(Labs plugin으로 옮겨진 판) |
| Weixin (WeChat) | Tencent iLink Bot API, QR 로그인(카탈로그 plugin) | — | 없음 | Hermes 쪽 미확인(기본 설치 여부가 문서끼리 어긋남) |
| QQ Bot | Official QQ Bot API v2(카탈로그 plugin). C2C · 그룹 · guild, 음성 전사 | — | 없음 | Hermes 쪽 미확인(기본 설치 여부가 문서끼리 어긋남) |
| Yuanbao | Labs plugin. `yb_*` 도구 | — | 없음 | Hermes 쪽 미확인(Labs plugin으로 옮겨진 판) |

목록 34줄 · 표 34줄 · 있음 0 / 일부 3 / 없음 31 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 24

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

들어오는 웹훅(`src/core/inbound-webhooks.ts`, 작업 t_1s04j3fr를 넷으로 나눠 만듦): 사용자가 `iris webhook add`로 이름 붙인 받는 곳을 만들면, 지금 서버의 `POST /hooks/in/<이름>`에 서명이 맞는 POST가 올 때 그 프로젝트에 큐 작업 하나가 생긴다. 이 경로는 `/api` 밖이라 접근 토큰 대신 서명만 보고, 받는 곳의 관리는 사용자만 한다 — 터미널의 `iris webhook`과 웹 설정 "들어오는 웹훅"(서버의 `/api/webhooks` 쓰기 API는 `Origin`이 있는 요청만 받는다, 작업 t_effzhn5d). 에이전트 이름표 · 대화 도구 · 큐 작업자에는 길이 없다. 알려진 한계: 같은 컴퓨터에서 사용자 권한으로 도는 프로세스가 접근 토큰을 읽고 같은 Host의 `Origin`을 지어 붙이면 지난다 — 그래서 목록 · 사건에 바꾼 때 · 길(웹 / 터미널)을 남긴다. 프로젝트 `--webhook <URL>`은 Iris가 밖으로 보고를 보내는 쪽(`src/engine/notify.ts`의 `notify`)으로 다른 기능이다. 아래 `없음` 가운데 "이번에 뺐다"는 이 기능을 만들 때 범위에서 뺀 것이다. 1절 `hermes webhook` 줄과 같다.

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| Webhook 어댑터 | HTTP 서버가 외부 POST를 받아 payload를 prompt로 바꿔 에이전트 실행 · 결과 전달 | `iris webhook add <이름> --project <p> --scheme generic\|github\|gitlab --title "<제목 틀>" [--body …] [--event <종류>]…` · `list` · `rm` · `on` · `off` · `rotate` · `test`, 받는 주소 `POST /hooks/in/<이름>`(`src/core/inbound-webhooks.ts`의 `receiveInboundWebhook`) | 일부 | 지금 서버의 경로 하나로 받아 그 받는 곳의 프로젝트에 큐 작업 하나를 만든다(에이전트는 큐 작업자). 받은 내용은 작업 본문 맨 아래 "밖에서 온 자료" 구획에 따로 싣고 지시가 아니라고 밝힌다. 결과를 밖으로 전달하지 않는다 — 작업 결과와 지금 있는 알림으로 본다 |
| 정적 route | route마다 이벤트 · prompt 템플릿 · skill · 전달 대상 | 받는 곳마다 프로젝트 · 제목 · 본문 틀(`{{event}}` · `{{delivery}}` · `{{webhook}}` · `{{payload.<경로>}}`) · 받을 이벤트 종류 · 서명 방식(`inbound_webhooks` 표) | 일부 | 설정 파일이 아니라 CLI나 웹 화면으로 만든다(DB). skill · 전달 대상을 묶지 않는다 |
| 동적 구독(CLI) | 재시작 없이 구독 생성 · 목록 · 삭제 · 테스트 | `iris webhook add` · `list` · `rm` · `on` · `off` · `rotate` · `test`, 웹 설정 "들어오는 웹훅"(만들기 · 고치기 · 켜고 끄기 · 지우기 · 비밀값 다시 만들기 · 시험 보내기) | 있음 | 재시작 없이 바로 받는다. 관리는 사용자만 — 터미널과 웹 화면(`Origin` 있는 요청만). 에이전트 이름표 · 대화 도구 · 큐 작업자에는 길이 없다. 목록에 마지막으로 바꾼 때 · 길(웹 / 터미널) |
| 서명 검증 | GitHub · GitLab · Standard Webhooks · Generic V2 서명, secret 필수 | 받는 곳마다 `generic`(HMAC-SHA256 + 시각 ±300초, `X-Iris-Signature`) · `github`(`X-Hub-Signature-256`) · `gitlab`(`X-Gitlab-Token`), 비밀값 없는 받는 곳은 만들 수 없다 | 일부 | Standard Webhooks 서명이 없다. Iris의 범용 서명은 Iris 고유의 머리글 꼴이다(Hermes Generic V2와 같다고 확인하지 않았다). 비밀값은 Iris가 만들어 한 번만 보이고 키체인에만 둔다 |
| payload 필터 · 스크립트 · coalesce | 선언형 필터, 스크립트 변환, 연속 이벤트 묶기 | 받을 이벤트 종류 고르기만(`--event`) | 없음 | 이번에 뺐다: 선언형 거르개 · 스크립트로 거르기 · 바꾸기 · 이어 온 이벤트 묶기. 이벤트 종류로 고르는 것만 있다 |
| 전달 대상 | 응답을 로그 · GitHub 댓글 · 메신저로, 세션 기록에 남기기 | — | 없음 | 이번에 뺐다: 결과를 밖으로 전달하기. 결과는 큐 작업의 결과와 지금 있는 알림(프로젝트 웹훅 · Discord · 이 컴퓨터의 알림)으로 본다 |
| Direct delivery(에이전트 없이 전달) | 렌더된 prompt를 그대로 메시지로, LLM 호출 없음 | — | 없음 | 이번에 뺐다: 모델 없이 그대로 전달하기 |
| 이벤트로 cron job 실행 | 이벤트가 오면 기존 cron job을 실행 | — | 없음 | 이번에 뺐다: 받는 곳에서 예약 실행 부르기. 받는 곳은 작업을 직접 만든다 |
| route별 toolset | 웹훅 실행의 기본 도구를 좁게, 신뢰하는 route만 넓힘 | — | 없음 | 이번에 뺐다: 받는 곳마다 도구 묶음. 작업은 프로젝트의 기본 프로필이 맡는다 |
| route의 프로필 바인딩 | multiplex 게이트웨이에서 route · secret을 한 프로필에 묶음 | — | 없음 | 이번에 뺐다: 받는 곳마다 프로필 묶기 |
| rate limit · idempotency · body 크기 | route당 분당 30회, delivery ID 캐시, 1 MB 초과 거부 | 설정 `webhook_rate_per_min`(기본 30, 넘으면 429) · `webhook_dedupe_min`(기본 60분, 같은 배달 번호는 한 번만) · `webhook_max_body_bytes`(기본 1048576, 넘으면 413) | 있음 | 분당 횟수는 서버 메모리에서 센다(다시 띄우면 처음부터). 중복은 DB의 배달 기록으로 본다. 거절은 까닭과 함께 사건 `webhook.rejected`에 남는다 |
| MS Graph webhook listener | Graph 변경 알림 수신, `clientState` 비교, 리소스 · CIDR 허용 목록 | — | 없음 | 이번에 뺐다: MS Graph 받기 |
| Telegram webhook 모드 | 폴링 대신 Telegram이 push | — | 없음 | Telegram과 잇는 코드가 없다(위 "지원 플랫폼"). 메신저의 웹훅은 이번에 뺐다 |
| Home Assistant 이벤트 트리거 | `state_changed`가 필터에 맞으면 에이전트에 메시지로 | — | 없음 | Home Assistant와 잇는 코드가 없다. 범용 서명으로 보내면 받는 곳에 큐 작업을 만들 수는 있으나 Home Assistant 쪽 설정은 확인하지 않았다 |
| A2A 인바운드 task | 다른 에이전트가 HTTP JSON-RPC로 task를 보냄 | — | 없음 | A2A가 없다(3.15). 들어오는 웹훅은 JSON-RPC가 아니다 |

목록 15줄 · 표 15줄 · 있음 2 / 일부 3 / 없음 10 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 0

3.9 전체: 목록 99줄 · 표 99줄 · 있음 5 / 일부 32 / 없음 61 / 해당 없음 1 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 43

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

### 3.13 프로필 · 설정

Iris의 프로필은 실행기 · 계정 · 모델 · 지시문을 묶은 것이다(`iris profile add`, 웹 "프로필" 화면). 기억 · 대화 · 스킬 · 일정은 데이터 홈 하나(기본 `~/.iris`)를 모든 프로필이 같이 쓰고, 따로 떨어진 인스턴스는 공통 옵션 `--home <폴더>` 또는 `IRIS_HOME`으로 데이터 홈을 따로 두어 만든다. 설정은 설정 파일이 아니라 데이터 홈의 DB에 두고 `iris settings`와 웹 "시스템" 화면의 "엔진 설정"으로 바꾼다(`src/core/settings.ts`).

#### 프로필

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 프로필 (Profiles) | 프로필마다 따로 된 홈(설정 · `.env` · `SOUL.md` · 기억 · 세션 · 스킬 · 크론 · 상태 DB). 이름이 곧 명령 별칭, `-p`로 지정 · `profile use`로 기본 고정, 목록 · 상세 · 이름 바꾸기 · 삭제 | `iris profile add --name <이름> --runner <실행기> ...`, `iris profile list \| set <프로필> [...] \| rm <프로필>`, 웹 "프로필" 화면, 공통 `--home <폴더>` 또는 `IRIS_HOME` | 일부 | 1절 `hermes profile`과 같다. 프로필은 실행기 · 계정 · 모델 · 지시문의 묶음이고 기억 · 대화는 데이터 홈에서 같이 쓴다. 이름 별칭 명령 · 기본 프로필 고정 명령이 없다(기본 작업자는 프로젝트의 `--profile`) |
| 프로필 복제 옵션 | `--clone`(설정 · 스킬 · 기억 일부), `--clone-all`(전부). 메신저 채널은 복사하지 않고 따로 고름 | — | 없음 | 프로필을 복제하는 명령 · 단추가 없다 |
| 프로필 내보내기 · 가져오기 (파일) | 프로필을 `.tar.gz` 하나로 묶고(자격 증명 빼고) 다른 곳에서 새 프로필로 풂 | — | 없음 | |
| 프로필 배포판 (Profile Distributions) | git 저장소로 에이전트 전체(SOUL · 설정 · 스킬 · 크론 · MCP)를 배포 · 설치 · 갱신, 기억 · 세션 · 설정은 보존 | — | 없음 | 가장 가까운 것은 스킬 하나를 받는 `iris skill install <식별자> [--force]`이고 프로필 전체를 받지는 않는다 |
| 프로필별 게이트웨이 서비스 · 토큰 잠금 | 프로필마다 자체 서비스로 게이트웨이를 띄움, 두 프로필이 같은 봇 토큰을 쓰면 두 번째를 거부 | `iris service install [--port 4747] [--host <주소>] \| uninstall \| status \| print` | 일부 | Hermes 쪽 미확인(multi-profile-gateways.md 일부만 읽음). 자동 시작 서비스는 데이터 홈에 하나(macOS)이고 그 서버가 모든 프로필을 돌린다. 프로필마다 서비스를 따로 띄우지 않는다 |
| 게이트웨이 다중화 (multiplexing) · 프로필 라우팅 | 게이트웨이 하나가 모든 프로필 메시지를 받음, 봇 토큰 · 주소 접두 `/p/<profile>/` · 길드 · 채널 · 사용자별로 프로필을 고름 | `iris serve [--port 4747]`, `iris discord bind --channel <채널 ID> --project <프로젝트> [--profile <프로필>]` | 일부 | Hermes 쪽 미확인(multi-profile-gateways.md 일부만 읽음). 서버 하나가 처음부터 모든 프로필을 돌린다. Discord는 채널마다 프로젝트 · 프로필을 고르고, 주소 접두로 프로필을 고르는 길은 없다 |

목록 6줄 · 표 6줄 · 있음 0 / 일부 3 / 없음 3 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 2

#### 설정(config.yaml 주요 영역)

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 설정 관리 명령 · 우선순위 | CLI 인자 > `config.yaml` > `.env` > 기본값, 비밀은 `.env`, `${VAR_NAME}` 참조, `config` 하위 명령(edit · get · set · unset · check · migrate) | `iris settings [--max-parallel N] [...]`, 웹 "시스템" 화면의 "엔진 설정" | 일부 | 1절 `hermes config`와 같다. 설정은 DB에 두고 정해 둔 옵션만 바꾼다. 설정 파일 · 키 이름으로 읽기 · 지우기 · 환경 변수 참조가 없다. 비밀은 환경 변수 이름(`--key-env` 등)이나 키체인(`iris connect secret`)으로만 둔다 |
| 관리 범위 (Managed Scope) | 관리자가 고정한 키가 사용자 설정보다 우선, 고정 키는 `config set`이 거부 | — | 없음 | |
| 원격 설정 (Remote Config) | 설정 평면에서 층별로 설정을 받아 합치고 상위 잠금, 못 받으면 종료 | — | 없음 | |
| 보조 모델 (Auxiliary Models) | 이미지 분석 · 제목 · 압축 같은 곁일 모델을 작업별로, 기본은 주 모델, 대체 사슬 · 동시 제한 | `iris settings [--assistant-profile <프로필>\|none]` | 일부 | 3.12 "보조 모델(작업별)" 줄과 같은 내용 |
| 추론 강도 · 답 길이 · 빠른 모드 | 추론 강도 여덟 단계, 답 길이(Responses 계열), 우선 처리 등급 | 프로필 `--effort low\|medium\|high\|xhigh\|max`(native 전용) | 일부 | Hermes 쪽 미확인(Per-Model Reasoning Overrides 절은 제목만). 강도는 다섯 단계이고 anthropic 공급자에만 실린다(3.12 "추론 강도"). 답 길이 · 서비스 등급이 없다 |
| 표시 · 스트리밍 옵션 | 도구 진행 표시 단계, 포커스 보기, 플랫폼별 덮어쓰기, 중간 메시지, 스킨, 압축 출력, 토큰 · 추론 스트리밍 | 웹 "대화 보기" 메뉴 | 일부 | 2절 `/verbose`와 같다. 웹에서 보기 방식을 고를 뿐 설정 키 · 플랫폼별 덮어쓰기 · 스킨이 없다 |
| 빠른 명령 (Quick Commands) | LLM 없이 셸 명령을 돌리는 사용자 정의 명령 · 슬래시 별칭, 메신저에서도 | — | 없음 | 모르는 `/낱말`은 보내지 않고 안내한다(`parseCommand`). 사용자가 명령을 더하는 길이 없다 |
| 도구 출력 · 파일 읽기 한도 | `read_file` 글자 · 줄 한도, 터미널 출력 한도(앞 40% · 뒤 60%), 큰 결과는 디스크에 두고 미리 보기, 설정 키 | `src/agent/tools.ts`의 `capResult`(30 000자, 앞 60% · 뒤 40%), 도구 `read_file`(한 번 기본 2 000줄, 최대 5 000줄) | 일부 | 한도가 코드에 고정되어 설정이 없다. 큰 결과를 디스크에 두지 않고 가운데를 줄인다(3.11 "긴 쪽 자르기") |
| 프롬프트 캐싱 | 지원 공급자면 자동, Claude에 `cache_control` 지점, TTL 고르기 · 끄기 · 공급자별 상한 | `src/agent/providers/anthropic.ts`의 `anthropicProvider`(`cache_control`) | 일부 | 3.12 "프롬프트 캐싱(공급자 자동)" 줄과 같은 내용. TTL 고르기 · 끄기 설정이 없다 |
| 도구 사용 강제 · 도구 루프 가드 | 말로만 하는 모델에 지침, 같은 호출 반복 실패 · 같은 결과 반복이면 경고 · 턴 멈춤 | `src/agent/loop.ts`의 거부 누적 차단기(`breakerTripped`, 연속 3번 · 합계 20번), `iris settings [--split-nudge-steps N]` | 일부 | 승인 거부가 이어질 때만 도구를 거두고 보고를 받는다. 같은 결과 반복 감지 · 도구를 안 부르는 모델용 지침이 없다. `--split-nudge-steps`는 도구 호출이 많으면 나누라고 알릴 뿐이다 |
| 끝내기 전 검증 (Verify-on-Stop) | 코드를 고쳤는데 테스트 · 빌드 · 린트 증거가 없으면 최종 답을 받지 않고 이어 하게 함(기본 꺼짐, 턴당 3번) | 프로젝트 `--verify <명령>`, `--chat-verify on\|off`(`src/agent/loop.ts`의 `chatVerify`) | 일부 | 증거를 묻는 대신 파일이 바뀌었으면 하네스가 프로젝트의 검증 명령을 직접 돌리고 실패를 모델에게 돌려준다. git 프로젝트에 검증 명령이 있을 때만 돈다 |
| 그 밖의 설정 영역(묶음) | 실행 한도, DB 저널, 업데이트, 기억 한도 · 쓰기 승인, 도구셋 끄기, PII · 비밀 가리기, human delay, 코드 실행, 위임, 되묻기 제한 시간, 목표 턴, IPv4 강제, 웹앱 · 대시보드, 게이트웨이 운영 | `iris settings [--max-parallel N] [--learning auto\|propose\|off] [...]` | 일부 | Hermes 쪽 미확인(Human Delay 세부 등 제목만 읽은 영역). 대응하는 것은 동시 실행 수 · 기억 쓰기 승인에 가까운 학습 방식 정도다. 실행 한도 · DB 저널 · PII 가리기 · IPv4 강제 같은 키는 없다 |

목록 12줄 · 표 12줄 · 있음 0 / 일부 9 / 없음 3 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 2

#### 실행 환경(터미널 백엔드 · Docker · 워크트리 · OS)

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 터미널 백엔드 (`terminal.backend`) | 셸이 도는 곳: local · docker · ssh · modal · daytona · vercel_sandbox · 플러그인 백엔드, 명령당 제한 시간 | 도구 `bash`(`src/agent/tools.ts`, 기본 120초 · 최대 600초) | 일부 | 3.5 "도구 모음 · 터미널 백엔드" 줄과 같다. 셸은 이 컴퓨터에서만 돈다. 컨테이너 · 원격 · 클라우드 백엔드가 없다 |
| Docker 백엔드 옵션 · 강화 | 프로필마다 지속 컨테이너, capability 제거 · PID 제한 · tmpfs, 마운트 · 자격은 명시해야만 | — | 없음 | 컨테이너를 쓰지 않는다. 큐 작업은 macOS 샌드박스로 경로를 숨길 수 있다(프로젝트 `--hide <경로>`, `src/engine/sandbox.ts`) |
| 원격 상태 되돌려 받기 | SSH · Modal · Daytona 세션 끝에 바뀐 상태 파일을 호스트로 돌려받음 | — | 해당 없음 | 원격 터미널 백엔드가 없어 되돌려 받을 상태가 없다 |
| 셸 상태 유지 · HOME 정책 · 임시 디렉터리 | 명령 사이에 작업 폴더 · `export` 변수 유지, 하위 프로세스 HOME 고르기, 임시 · 스크래치 폴더 | — | 없음 | 도구 `bash`는 명령마다 새로 돈다(`sh`). 작업 폴더 · 변수를 잇는 설정과 HOME · 임시 폴더 설정이 없다 |
| Git 워크트리 격리 | `-w`로 일회용 워크트리 · 가지에서 세션, `/worktree new`, 끝낼 때 유지 · 보관 · 버림, 낡은 트리 정리, 복원 | 큐 작업(`iris task add --project <프로젝트> "<제목>" ...`)의 worktree(`src/engine/git.ts`) | 일부 | Hermes 쪽 미확인(cli.md의 `-w` 거부 설명과 어긋남, `worktree:` 설정 키 동작). 1절 `hermes worktree`와 같다: 큐 작업마다 엔진이 worktree를 만들고 치운다. 대화를 worktree에서 여는 옵션 · `/worktree` · 복원 명령이 없다 |
| Hermes를 Docker 안에서 실행 | 에이전트 자체를 컨테이너로, 상태 볼륨, 이미지 태그, 대시보드 · 게이트웨이 슬롯 | — | 없음 | Hermes 쪽 미확인(docker.md의 슬롯 · 자원 세부). 컨테이너 이미지가 없다 |
| 이그레스 자격 증명 주입 프록시 (iron-proxy) | 샌드박스에는 프록시 토큰만, 호스트 프록시가 나가는 요청에서 실제 키로 바꿈 | — | 없음 | Hermes 쪽 미확인(iron-proxy 세부). 1절 `hermes egress`와 같다 |
| Docker 네트워크 이그레스 격리(구성 안내) | 격리된 Docker 네트워크와 허용 목록 프록시를 두는 Compose 구성 안내(Hermes 기능 아님) | — | 해당 없음 | Hermes를 Docker로 배포할 때의 안내다. Iris는 Docker로 돌리지 않는다 |
| Windows 네이티브 · WSL2 | 네이티브 Windows에서 CLI · 게이트웨이 · 크론 등, 터미널은 Git Bash, 자동 시작은 예약 작업, MSIX | — | 확인하지 못함 | 자동 시작(`iris service install`)과 큐 작업 샌드박스는 macOS만이다. Windows에서 나머지가 도는지는 코드로 가리지 못했다 |

목록 9줄 · 표 9줄 · 있음 0 / 일부 2 / 없음 4 / 해당 없음 2 / 확인하지 못함 1 · 그 가운데 Hermes 쪽 미확인 3

#### 컨텍스트 압축 · 예산

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 컨텍스트 압축 (`compression`) | 한도의 50%에서 별도 LLM 호출로 오래된 부분 요약, 처음 · 최근 메시지 보존, 제자리 압축, 수동 `/compress` | `src/agent/loop.ts`의 `compact`, `/compact`(`iris chat`만) | 일부 | native 실행기 대화가 창의 75%를 넘거나 공급자가 초과를 알리면 한 번 요약한다. 문턱 · 보존 개수 설정이 없다(claude · codex · agy는 그 CLI가 스스로) |
| 압축 부가 옵션 | 꼬리 보존 방식, 유휴 시 압축, 다음 요약 미리 준비, LLM 없는 가지치기, 진행 알림, 게이트웨이 안전 한도 | — | 없음 | |
| 컨텍스트 엔진 선택 | 한도 근처의 대화를 다루는 엔진 고르기(기본 요약기, 플러그인 엔진) | — | 없음 | 요약 방식 하나뿐이다 |
| 반복 예산 · 재시도 | 턴당 도구 반복 상한(기본 무제한), 소진 시 마무리 요청 · 유예 호출, 경고 비율, 공급자 재시도 뒤 대체 · 복구 | 프로필 `--max-turns N`(native 60 · claude 200), 프로필 `--fallback <계정>` | 일부 | Hermes 쪽 미확인(본문 "기본 500턴"과 설정 예시 무제한이 어긋남). 상한에 닿으면 정리하고 멈추며 "이어서"로 계속한다. 경고 비율 · 재시도 횟수 설정이 없고, 대체는 같은 실행기의 계정 사이에서만 한다 |
| 벽시계 실행 예산 | 대화 실행마다 시간 예산, 80%에 마무리 알림, 무응답 제한 시간을 줄임 | 프로젝트 `--timeout-min N` | 일부 | Hermes 쪽 미확인(cli.md가 `--run-budget`을 거부한다고도 적음). 큐 작업 단계 · 검증 명령의 제한 시간이고 넘으면 끊는다. 대화의 시간 예산 · 마무리 알림이 없다 |
| 컨텍스트 압박 경고 | 압축 문턱까지 60% · 85%에 안내 · 경고(모델에는 넣지 않음) | 사건 `session.context_warn`, `iris chat`과 웹 대화 화면의 경고 한 줄 | 있음 | native 실행기 대화가 자동 요약 문턱(창의 75%)의 60% · 85%에 처음 닿으면 단계마다 한 번 알린다(요약하면 다시 처음부터). 모델에게 가는 글에는 넣지 않는다. claude · codex · agy 대화는 그 CLI가 스스로 줄이고 Iris가 문턱을 모르므로 경고가 없다. 웹은 경고가 난 시각에 대화 기록 사이에 한 줄씩 끼운다(한 응답에서 두 단계를 함께 넘으면 두 줄, 요약 뒤에도 남는다) |

목록 6줄 · 표 6줄 · 있음 1 / 일부 3 / 없음 2 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 2

#### 개인화(성격 · 스킨 · 언어 · 펫) · 컨텍스트 파일

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 정체성 파일 (SOUL.md) | 기본 성격 · 말투 파일을 시스템 프롬프트 첫 자리에, 없으면 기본 파일 생성, 홈에서만 읽음 | 프로필 `--instructions <글>\|@파일` | 일부 | 프로필마다 시스템 글 끝에 "역할 지침"으로 붙는다(`src/agent/system.ts`). 첫 자리가 아니고 데이터 홈의 파일 · 기본 파일이 없다 |
| 성격 프리셋 (/personality) | 세션에 덧씌우는 말투 프리셋(내장 14종), 직접 정의 | `/profile <번호 · 이름>`(첫 메시지 전), 프로필 `--instructions` | 일부 | 2절 `/personality`와 같다. 내장 프리셋이 없다 |
| CLI 스킨 (skins) | 배너 색 · 스피너 · 라벨 · 이름 등을 바꿈(내장 9종), 사용자 스킨 | — | 없음 | |
| 데스크톱 테마 · 글꼴 · 화면 언어 | 내장 · VS Code 테마, 채팅 · 터미널 글꼴, 앱 화면 언어 6종 | — | 없음 | 웹 화면의 테마는 하나(`web/src/main.tsx`의 `defaultThemeSlug`)이고 화면 글은 한국어뿐이다 |
| 펫 (Petdex 마스코트) | 에이전트 상태에 반응하는 스프라이트, 설명으로 새 펫 생성 | — | 없음 | 2절 `/pet`과 같다 |
| 언어 팩 (language packs) | 고정 문구(승인 · 게이트웨이 응답 · 팁)의 언어 17종, 플러그인 · 덮어쓰기 파일 | — | 없음 | 화면 · 안내 글이 코드에 한국어로 적혀 있다 |
| 프로젝트 컨텍스트 파일 | 작업 폴더의 `.hermes.md` · `AGENTS.md` · `CLAUDE.md` 등을 시스템 프롬프트에, 하위 폴더 파일은 도구 결과에 덧붙임, 주입 패턴 차단 | 프로젝트 `--rules-file <경로>` | 일부 | 큐 작업의 작업 · 검토 지시문에 기준 브랜치의 작업 기준 문서를 싣는다. native 대화가 작업 폴더의 `AGENTS.md` · `CLAUDE.md`를 읽는 코드는 없다(`src`에 그 이름이 없다) |

목록 7줄 · 표 7줄 · 있음 0 / 일부 3 / 없음 4 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 0

3.13 전체: 목록 40줄 · 표 40줄 · 있음 1 / 일부 20 / 없음 16 / 해당 없음 2 / 확인하지 못함 1 · 그 가운데 Hermes 쪽 미확인 9

### 3.14 화면(TUI · 웹 · 대시보드 · 데스크톱)

Iris의 화면은 둘이다. 터미널의 `iris chat`(줄 단위 대화)과 `iris serve`가 띄우는 웹 화면(왼쪽 메뉴: 대화 · 할 일 · 일정 · 메일 · 작업 · 확인함 · 프로젝트 · 프로필 · 연결 계정 · AI 계정 · 스킬 · 외부 도구 · 학습 · 예약 실행 · Discord · 비서 우편함 · 기능 사용 · 활동 기록 · 시스템, `web/src/App.tsx`). 데스크톱 앱 · TUI · 봇 모드 화면은 없다.

#### 화면 — CLI · TUI

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| CLI 화면 배치 · 상태 표시줄 | modern · classic 배치, 상태 표시줄(모델 · 컨텍스트 사용률 · 비용 · 압축 횟수 · 백그라운드 수 · 경과 시간 · YOLO 경고), `/usage` · `/context` | `iris chat [...]`, 웹 "대화" 화면의 설정 줄(창 사용률 "창 N%"), `/context` · `/agents` | 일부 | `iris chat`의 배치는 하나이고 늘 보이는 상태 표시줄은 만들지 않았다 — 창 사용 내역은 `/context`, 도는 것은 `/agents`로 그때그때 보고, 한도 근처에는 경고 한 줄이 나온다. 웹은 설정 줄에 창 사용률을 작게 보인다(값을 아는 대화만). 비용 · 사용량은 `iris account usage` · 웹 "계정 · 한도 자세히"로 따로 본다 |
| TUI (모달 · 마우스 지원 터미널 UI) | 같은 런타임 위의 새 터미널 화면, 모델 · 세션 고르기와 승인이 모달로, 끊기면 다시 붙음 | — | 없음 | `iris chat`은 줄 단위다. 승인은 웹 · CLI · Discord 어디서 답해도 같다(`src/agent/cli-approve.ts` 머리) |
| TUI 라이브 세션 전환기 | 한 터미널에서 여러 세션을 띄워 오가고 새 세션에 프롬프트를 보내 둠 | 웹 "대화" 화면의 대화 목록과 대화 보드(`web/src/pages/Board.tsx`, 주소 `#/board/<id>,<id>`) | 일부 | 웹에서 여러 대화를 나란히 놓고 각 창에서 바로 일한다. 터미널 안의 전환기는 없다 |
| 작업 모니터 · 라이브 독 | 하위 에이전트 · 백그라운드 프로세스 · `/goal` · `/queue`를 입력창 위에, 전체 모니터에서 로그 · 방향 지시 · 중지 | 웹 "작업" 화면, `iris task logs <id> [...] [-f]`, `iris task say <id> "<추가 지시>"`, `iris task cancel <id>` | 일부 | 큐 작업은 웹 · CLI에서 기록을 보고 지시 · 취소한다. 입력창 위의 독 · 단축키가 없다 |
| 표시 상세 조절 | 도구 진행 단계, 구역별 접기, 미리보기 길이, 인라인 이미지, 마우스 추적, 밝은 테마 감지, LaTeX 표시 | 웹 "대화 보기" 메뉴 | 일부 | 2절 `/verbose`와 같다. 명령 · 설정 키가 없다 |
| 단축키 — CLI | 보내기 · 줄바꿈 · 이미지 붙여넣기 · 음성 녹음 · 외부 편집기 · 초안 보관 · 중단 · 되감기 · 모니터 · 종료 등 | `iris chat`에서 Ctrl+C | 일부 | 멈추기(Ctrl+C) 말고는 단축키를 코드에서 확인하지 않았다. 이미지는 `/image <파일>`로 붙인다 |
| 단축키 — TUI (CLI와 다른 것) | 작업 목록 · 독 접기 · 붙여넣기 펼치기 · 세션 전환기 · 기록 훑기 · 마우스 선택 | — | 없음 | TUI가 없다 |

목록 7줄 · 표 7줄 · 있음 0 / 일부 5 / 없음 2 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 0

#### 화면 — 데스크톱 · 웹앱 · 대시보드

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 데스크톱 앱 (Hermes Desktop) | CLI와 같은 설정 · 세션 · 스킬을 쓰는 네이티브 앱, 공급자 · 도구 · MCP · 스킬 · cron · 프로필 · 메신저 관리 화면 | — | 없음 | 1절 `hermes desktop`과 같다. Iris 화면은 브라우저로 여는 웹 화면뿐이다 |
| 데스크톱 채팅 화면 | 도구 활동 스트리밍, 끌어다 놓기, 미리보기 레일, 브라우저 주석, 대기 메시지 편집, 타임라인, 찾기, 생성물 모음, YOLO 토글 · 컨텍스트 미터, 모델 · 추론 강도 선택 | 웹 "대화" 화면 | 일부 | 입력칸 설정 줄에서 프로필 · 모델 · 승인 방식을 고른다. 미리보기 레일 · 브라우저 주석 · 타임라인 · 생성물 모음 · 컨텍스트 미터가 없다 |
| 창 · 탭 · 패널 · 터미널 · Git 검토 · HUD | 세션 탭 · 여러 창 · 배치 저장 · 트레이, 내장 터미널, Git 검토 패널(스테이지 · 커밋 · PR), worktree 만들기, HUD, Quick Entry, 명령 팔레트 | `iris task diff <id>`, 웹 "작업" 화면, 웹 "확인함" | 일부 | 큐 작업의 변경을 보고 반영을 승인하는 것만 있다(반영은 프로젝트 `--merge auto\|approval\|none`). 탭 · 창 · 내장 터미널 · HUD · 명령 팔레트 · 단축키 재지정이 없다 |
| 웹앱 — 브라우저에서 쓰는 데스크톱 작업공간 (Webapp) | 게이트웨이가 작업공간(세션 · 프로필 · 파일 · Git 검토 · 터미널)을 브라우저에, 일회용 로그인 링크, 업로드 한도 | `iris serve [--port 4747]`, 웹 "대화" 화면 | 일부 | 1절 `hermes webapp`과 같다. 들어갈 때는 접근 토큰을 쓴다. 파일 · 터미널 화면이 없다 |
| 원격 백엔드 · 여러 게이트웨이 연결 | 한 앱에 로컬 · 원격 · SSH · Cloud 게이트웨이를 등록해 늘 연결, 모두 한 번에 업데이트 | — | 없음 | Hermes 쪽 미확인(Hermes Cloud 연결은 "sign-in/discovery flow"라고만 적힘). 웹 화면은 그 화면을 낸 서버 하나에만 붙는다 |
| 데스크톱 플러그인 | 패널 · 페이지 · 상태줄 · 명령 · 단축키 · 테마를 더하는 ESM 파일 | — | 없음 | Iris에는 플러그인 체계가 없다 |
| 웹 대시보드 (관리 화면) | 브라우저 관리 패널(Status · Chat · Config · API Keys · Sessions · Logs · Analytics · Cron · Profiles · Skills · MCP · Webhooks · Pairing · Channels · System), 모든 프로필 관리, REST API | 웹 화면(위 왼쪽 메뉴), HTTP `/api/*`(`src/server/server.ts`) | 일부 | Hermes 쪽 미확인(web-dashboard.md의 REST API 목록은 제목만). 같은 서버가 화면과 HTTP API를 낸다. 데이터 홈 하나만 다루고, 화면 안 터미널 채팅 · 로그 파일 · API 키 값 편집이 없고, 들어오는 웹훅은 화면과 `iris webhook`에서 관리한다 |
| 대시보드 · 웹앱 로그인 게이트 | loopback이 아니면 로그인 필수 · 없으면 시작 거부, 사용자명 · 비밀번호 · Nous OAuth · OIDC · 세션 토큰, 데스크톱은 시스템 브라우저 + PKCE | `iris serve`의 접근 토큰(`--token` 또는 `IRIS_TOKEN`, 데이터 홈의 `access-token` 파일), `src/server/server.ts`의 `createApp` | 일부 | 루프백이 아닌 주소에 토큰 없이 열면 시작을 거부한다(같다). 로그인 방식은 접근 토큰 하나뿐이다 |
| 대시보드 테마 · 플러그인 | YAML 테마(내장 8종), 탭 추가 · 페이지 교체 · 슬롯 · 백엔드 경로 플러그인 | — | 없음 | Hermes 쪽 미확인(extending-the-dashboard.md는 훑어보기만). 테마는 하나이고 플러그인 체계가 없다 |

목록 9줄 · 표 9줄 · 있음 0 / 일부 5 / 없음 4 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 3

#### 봇 모드 · 그룹 채팅

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 봇 모드 로스터 · 루틴 (Bot Mode) | 프로필 하나를 봇 하나로 보이는 화면, 봇마다 영구 대화 · 아바타 · 섹션, New Agent로 만들기, 루틴은 cron 작업 | 웹 "프로필" 화면, `iris schedule add ... [--profile p]` | 일부 | 프로필이 역할(실행기 · 모델 · 지시문)의 묶음이고 일정마다 프로필을 고른다. 봇마다 영구 대화 · 아바타 · 로스터 화면은 없다 |
| 봇 그룹 채팅 | 봇 2~6개가 한 방에서 논의, `@name` 지목, 사람에게 넘기기, 누가 답할지 자동 선택, 게이트웨이 소유 방 | — | 없음 | Hermes 쪽 미확인(게이트웨이 간 참여 설정은 일부만 읽음). 여러 에이전트가 한 방에서 논의하는 기능이 없다. 다른 프로필의 의견은 `request_review`(한 번 검토)로만 받는다 |
| 봇끼리 메시지 (message_agent) | `@researcher …`로 상대 봇의 Bot Chat에 전달하고 답을 돌려받음(보내고 잊기), 사용자 메시지당 4회까지 | 대화 도구 `handoff`, `delegate`의 `profile` | 일부 | Hermes 쪽 미확인(봇이 대화 중일 때 끼어드는 전달은 앞으로의 일). `handoff`는 다른 대화에 한 번 넘기고 보고가 나중에 이 대화로 돌아온다. `@이름`으로 부르기 · 주고받기 횟수 설정이 없다 |
| 기기 사이 봇 메시지 (Desktop relay, hermes peer) | 데스크톱이 연결들 사이에서 중계, 상대 API 서버를 peer로 등록해 `peer dm` · `peer run` | `iris mailbox setup <받아 둔 저장소 폴더> ...`, `iris mailbox send --subject <제목> --body <글> [--reply-to <편지>]` | 일부 | 1절 `hermes peer`와 같다. 다른 에이전트와 글을 주고받는 길이 깃 저장소 편지다 |
| 봇 화면 (Bot Screen) | 화면 없는 Linux 호스트에서 봇마다 데스크톱, 사람이 넘겨받았다 돌려줌 | — | 없음 | Hermes 쪽 미확인(요구 사항 · 샌드박스 이미지, `-desktop` 이미지 태그). 3.11 "봇 화면 넘겨받기" 줄과 같은 내용 |
| 메신저 그룹의 세션 나누기 | 그룹 · 채널에서 참가자마다 세션(끌 수 있음), 스레드는 공유, `/stop`은 그 채팅만 | `iris discord bind --channel <채널 ID> --project <프로젝트> [--profile <프로필>]`, Discord `!stop` | 일부 | Hermes 쪽 미확인(Group Chat Session Isolation 절은 제목만). 채널 하나가 대화 하나를 쓴다(`src/gateway/discord.ts`의 `currentSession`). 참가자마다 나누는 설정이 없다 |

목록 6줄 · 표 6줄 · 있음 0 / 일부 4 / 없음 2 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 4

3.14 전체: 목록 22줄 · 표 22줄 · 있음 0 / 일부 14 / 없음 8 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 7

### 3.15 연동(MCP · ACP · IDE · API 서버)

Iris는 MCP 클라이언트다: 사용자가 더한 외부 도구 서버(표준 입출력 · Streamable HTTP)의 도구를 대화 에이전트에게 준다(`src/agent/mcp.ts`, `iris mcp ...`, 웹 "외부 도구" 화면). 에이전트는 서버를 더할 수 없고, 비밀은 넘겨줄 환경 변수의 이름만 적는다. ACP도 클라이언트로만 쓴다(agy 실행기, `src/agent/acp.ts`). Iris의 HTTP API는 `iris serve`가 내는 고유 경로(`/api/*`, `src/server/server.ts`)이고 OpenAI 호환 경로는 없다.

#### 연동 — MCP

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| stdio MCP 서버 | 하위 프로세스로 띄워 표준 입출력으로, 도구 이름 `mcp_<server>_<tool>` | `iris mcp add <이름> [--env <넘겨줄 환경 변수 이름>]... -- <명령> [인자…]`, 웹 "외부 도구" 화면 | 있음 | 도구 이름은 `mcp__<서버>__<도구>`(`mcpToolName`). 환경 변수는 이름만 적고 값은 Iris를 띄운 셸에서 넘긴다 |
| HTTP MCP 서버 | Streamable HTTP(선택 SSE), 머리글 · 인증서 검증 · 제한 시간 설정 | `iris mcp add <이름> --url <주소> [--auth-env <토큰이 든 환경 변수 이름>]` | 일부 | 응답이 SSE여도 읽는다. 머리글은 Bearer 토큰 하나이고 SSE 전송 고르기 · 인증서 검증 끄기 · 제한 시간 설정이 없다(연결 30초 · 호출 5분 고정) |
| MCP OAuth 2.1 | 메타데이터 탐색 · PKCE · 토큰 갱신 · 저장, CIMD · DCR, 기기 코드 로그인 | — | 없음 | 토큰은 환경 변수 이름으로만 받는다(1절 `hermes mcp`와 같다) |
| mTLS 클라이언트 인증서 | 상호 TLS 서버에 인증서를 넘김 | — | 없음 | |
| 사용자별 신원 헤더 | 원격 서버 요청마다 호출자 신원 머리글 | — | 없음 | |
| 도구 걸러내기 | 서버별 허용 · 제외 목록(글롭), 서버 끄기 | `iris mcp on\|off <이름>` | 일부 | 서버를 통째로 켜고 끈다. 도구별 허용 · 제외 목록이 없다 |
| 리소스 · 프롬프트 도구 | `list_resources` · `read_resource` · `list_prompts` · `get_prompt` 등록 | — | 없음 | `tools/list`의 도구만 쓴다 |
| 도구 목록 동적 갱신 · 다시 읽기 | `tools/list_changed`에 다시 가져옴, 실패 서버는 5분 뒤 재시도, `/reload mcp` | `src/agent/mcp.ts`의 `McpHub`(실패한 서버는 60초 뒤 다시 연결, 서버 설정이 바뀌면 다시 연결) | 일부 | `list_changed` 알림을 따르지 않고 다시 읽는 명령이 없다(`iris mcp test <이름>`은 지금 연결해 도구 목록을 보인다) |
| Sampling | 서버가 `sampling/createMessage`로 LLM 추론을 요청 | — | 없음 | |
| Elicitation | 서버가 도구 호출 중 사용자 입력 양식을 물음 | — | 없음 | |
| 유료 도구 비용 · 지출 한도 | 도구별 비용 선언, 승인 물음에 비용 표시, 누계 · 한도 | — | 없음 | |
| 서버 신뢰 등급 | `untrusted` 서버는 `readOnlyHint`가 없는 모든 호출에 승인 | `src/agent/mcp.ts`의 `mcpKind` | 일부 | 서버마다 등급을 두지 않고 모든 서버의 도구를 표시로 가른다: `readOnlyHint`면 외부 읽기, 표시가 없으면 실행으로 보아 승인 방식에 따라 묻는다 |
| MCP Events(실험) | 서버가 웹훅으로 이벤트를 보내면 실행 시작 | — | 없음 | MCP 서버의 이벤트를 받는 곳이 없다. 들어오는 웹훅(3.9 웹훅 머리)은 사용자가 만든 받는 곳에 서명된 POST로 큐 작업을 만들 뿐 MCP 이벤트와 잇지 않는다 |
| 병렬 도구 호출 | 기본 순차, 서버 단위로 동시 실행 허용 | — | 확인하지 못함 | 한 응답의 여러 MCP 호출을 서버에 동시에 보내는지 코드로 가리지 못했다. 서버 단위 설정은 없다 |
| 늦은 시작 · 재활용 | 스키마 캐시로 도구만 등록하고 첫 호출 때 연결, 유휴 · 수명 한도 뒤 다시 띄움 | — | 없음 | 도구를 모을 때 연결해 두고 설정이 바뀌거나 프로세스가 끝날 때까지 둔다(`McpHub`). 스키마 캐시 · 재활용이 없다 |
| 프로토콜 세대 협상 | 옛 `initialize`를 먼저, 거부되면 `server/discover` 무상태 탐색 | — | 없음 | `initialize`(프로토콜 `2025-06-18`)만 쓴다(`McpClient.connect`) |
| MCP 카탈로그 | 검토된 서버를 한 번에 설치, 대화에서 "add the Linear MCP"로 설정 카드 | `iris mcp add browser --preset browser` | 일부 | Hermes 쪽 미확인(mcp.md의 카탈로그 세부). 미리 설정은 browser(Playwright MCP) 하나다. 대화로 더하는 길은 없다(에이전트는 서버를 더할 수 없다) |
| `hermes mcp` 관리 명령 | 추가 · 제거 · 연결 시험 · 도구 선택 변경, codex 미리 설정 | `iris mcp list \| test <이름> \| on\|off <이름> \| rm <이름>`, `iris mcp add ...`, 웹 "외부 도구" 화면 | 일부 | 1절 `hermes mcp`와 같다. 도구 선택 변경 · codex 미리 설정이 없다 |
| Add to Hermes 링크 | 데스크톱이 설정을 미리 채운 확인 창을 여는 딥링크 | — | 없음 | |
| Hermes를 MCP 서버로 | MCP 클라이언트가 메시징 대화를 나열 · 읽고 기다리고 보냄 | — | 없음 | 1절 `hermes mcp-serve`와 같다 |
| Nous Portal MCP로 Hermes Cloud 관리 | 로컬 에이전트가 Cloud 인스턴스를 나열 · 시작 · 정지 · 생성 · 삭제 | — | 해당 없음 | Iris는 Nous Portal · Hermes Cloud와 잇지 않는다 |
| 편집기가 넘긴 MCP 서버 | ACP 게이트웨이에서 편집기의 `mcpServers`가 세션에 귀속 | — | 없음 | ACP 서버가 없어 받는 쪽이 없다. 반대로 agy 실행기에 Iris 도구 서버를 넘긴다(`src/agent/acp.ts`의 `mcpServers`) |

목록 22줄 · 표 22줄 · 있음 1 / 일부 6 / 없음 13 / 해당 없음 1 / 확인하지 못함 1 · 그 가운데 Hermes 쪽 미확인 1

#### 연동 — ACP · 편집기 · API 서버 · 라이브러리 · A2A · 추적

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| ACP 서버 | stdio ACP JSON-RPC 서버, 편집기가 메시지 · 도구 · diff · 터미널 · 승인을 그림 | — | 없음 | 1절 `hermes acp`와 같다. Iris는 ACP를 클라이언트로만 쓴다 |
| ACP 편집기 연결 | VS Code · Zed · JetBrains에서 `hermes acp` 지정 | — | 없음 | Hermes 쪽 미확인(acp.md의 호스트별 설정 절차). ACP 서버가 없다 |
| Buzz 연결 | Buzz 채널을 `buzz-acp`로 잇기, Buzz Desktop 프리셋 런타임 | — | 없음 | |
| ACP 승인 | 위험한 명령을 편집기 승인 물음으로(한 번 · 늘 · 거부 · 세션 한정), 제한 시간 뒤 거부 | — | 없음 | ACP 서버가 없다. 반대로 agy가 ACP로 물어 온 승인을 Iris 판정 · 확인함으로 받는다(`src/agent/acp.ts` 머리) |
| ACP 서비스 등급 고르기 | 편집기의 Service tier 선택기 | — | 없음 | |
| API 서버 | 에이전트를 OpenAI 호환 HTTP로 노출, Bearer 인증 | `iris serve [--port 4747]`의 HTTP API(`/api/*`, `src/server/server.ts`) | 일부 | 대화 · 작업 · 확인함 · 설정을 HTTP로 다룬다(접근 토큰은 Bearer 머리글 또는 쿠키). OpenAI 호환 형식이 아니라 Iris 고유 경로다 |
| OpenAI 호환 엔드포인트 | `/v1/chat/completions` · `/v1/responses` · `/v1/models` · `/health` 등 | — | 없음 | `/v1/*` 경로가 없다 |
| Runs API | 긴 실행용, 진행 이벤트 구독 · 멈춤 · 승인 · 되묻기 경로 | `POST /api/sessions/:id/messages`, `POST /api/sessions/:id/stop`, `/api/stream`, `POST /api/inbox/:id/resolve` | 일부 | 대화에 글을 보내고 실시간 알림 스트림으로 진행을 받으며, 승인 · 물음은 확인함 경로로 답한다. 실행 id 단위 경로는 없다 |
| Jobs API | 예약 · 백그라운드 작업 CRUD, 멈춤 · 재개 · 지금 실행 | `GET` · `POST /api/schedules`, `PATCH` · `DELETE /api/schedules/:id` | 일부 | 지금 한 번 돌리는 경로가 없다(3.7 "작업 생명주기") |
| Sessions API | REST로 세션 나열 · 생성 · 제어 | `GET` · `POST /api/sessions`, `GET` · `PATCH` · `DELETE /api/sessions/:id`, `POST /api/sessions/:id/messages` · `/stop` · `/continue` | 있음 | 웹 화면이 쓰는 경로 그대로다 |
| 스킬 · 도구 묶음 조회 | `GET /v1/skills`, `GET /v1/toolsets` 읽기 전용 | `GET /api/skills`, `GET /api/mcp` | 일부 | 스킬 · 외부 도구 서버 목록은 있고 내장 도구 묶음을 묻는 경로는 없다 |
| 멱등 키 | `Idempotency-Key` 머리글로 중복 요청 막기 | `iris task add ... [--key <멱등키>]`(`POST /api/tasks`의 `key`) | 일부 | 작업 만들기에만 있다(같은 키의 작업이 있으면 새로 만들지 않는다, `src/core/tasks.ts`). 대화 메시지에는 없다 |
| 요청별 모델 지정 | 요청마다 `provider` / `model_options`로 기본 모델을 덮어씀 | `iris task add ... [--model <m>]`, `/model <이름 \| ->` | 일부 | Hermes 쪽 미확인(정확한 머리글 · 필드 이름). 작업 · 대화마다 모델을 고른다. 공급자는 프로필의 계정으로 정해진다 |
| 장기 기억 범위 헤더 | 여러 사용자 프런트엔드에서 장기 기억용 식별자를 넘김 | — | 없음 | |
| 프로필별 경로 | 한 리스너가 `/p/<profile>/`로 모든 프로필, 인증도 프로필에 | — | 없음 | 서버 하나가 데이터 홈 하나를 다루고 경로로 프로필을 나누지 않는다 |
| 동시 실행 한도 · 저장 이력 크기 | 동시 에이전트 실행 수, 저장 응답 이력의 도구 출력 크기 | `iris settings [--max-parallel N]` | 일부 | 큐 작업의 동시 실행 수다. 대화 실행 수 · 이력 크기 한도가 없다 |
| 게이트웨이 프록시 모드 | 다른 게이트웨이가 이 API 서버로 메시지를 넘김 | — | 없음 | |
| Open WebUI 연결 | Open WebUI 등 OpenAI 호환 프런트엔드가 API 서버를 씀 | — | 없음 | Hermes 쪽 미확인(Open WebUI/API server 페이지의 core · plugin 구분). OpenAI 호환 경로가 없다 |
| Python 라이브러리 | `AIAgent`를 import해 스크립트 · 웹앱에서 사용 | — | 없음 | Iris는 CLI(`package.json`의 `bin`)와 서버로만 쓴다 |
| A2A(Agent-to-Agent) | A2A v1.0 양방향(카드 · JSON-RPC · SSE · 서명 푸시), 발신 도구 묶음 | — | 없음 | 가장 가까운 것은 깃 저장소 편지(`iris mailbox ...`)이고 A2A 프로토콜이 아니다 |
| NeMo Relay 추적 | 모델 요청 · 도구 · 재시도 · 하위 에이전트를 ATOF · ATIF · OTLP로 내보냄 | — | 없음 | Hermes 쪽 미확인(nemo-relay.md의 내보내기 절차). 활동 기록은 DB에 남고(`iris events`) 밖의 추적 형식으로 내보내지 않는다 |
| 긴 게이트웨이 세션 추적 나누기 | 며칠 열린 세션의 span · trajectory를 주기적으로 닫음 | — | 없음 | |
| 옛 Relay 설정 옮기기 | 옛 Relay 환경 변수를 새 설정 파일로 옮김 | — | 해당 없음 | Hermes 쪽 미확인(built-in-plugins.md의 NeMo Relay 이전 안내). Hermes 옛 설정을 옮기는 일이다 |

목록 23줄 · 표 23줄 · 있음 1 / 일부 7 / 없음 14 / 해당 없음 1 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 5

3.15 전체: 목록 45줄 · 표 45줄 · 있음 2 / 일부 13 / 없음 27 / 해당 없음 2 / 확인하지 못함 1 · 그 가운데 Hermes 쪽 미확인 6

### 3.16 운영(로그 · 백업 · 업데이트 · 진단)

#### 운영(설치 · 업데이트 · 백업 · 가져오기 · 진단)

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 설치 | 데스크톱 패키지 또는 명령줄 소스 설치, 설치 방식이 업데이트 주체를 정함, 공식 출처 목록 | `package.json`의 `bin`(`iris` → `bin/iris.mjs`), `iris init` | 일부 | Hermes 쪽 미확인(switching-to-source.md는 도입부만). 명령 이름과 데이터 홈 만들기만 있다. 설치 스크립트 · 데스크톱 패키지가 없다 |
| 플랫폼 지원 등급 | Tier 1(macOS · Windows · Linux/WSL2 · Docker), Tier 2(Nix · Termux), 미지원 경로 | — | 확인하지 못함 | Hermes 쪽 미확인(nix-setup.md는 제목만). 자동 시작 · 큐 작업 샌드박스는 macOS만이고(`iris service install` 도움말, `src/engine/sandbox.ts`) 다른 OS의 지원 범위는 코드로 가리지 못했다 |
| 업데이트 (`hermes update`) | 최신 정식판으로, 스냅숏 · 검증 · 되돌리기 · 의존성 · 설정 이전 · 재시작, 미리 보기 · 영수증 · 백업 | `iris update --from <브랜치> --check`, `iris update --from <브랜치> --apply [--yes] [--repo <폴더>]` | 일부 | Hermes 쪽 미확인(updating.md 세부). 1절 `hermes update`와 같다: 미리 보기 · 백업 · 재시작 · 진단 · 실패하면 코드 되돌리기(조건이 맞을 때만 — 1절)는 있고, 의존성 설치 · 설정 이전 · 영수증 · 채널은 없다. 재시작은 macOS 상주 실행(`iris service install`)이 있어야 하고, 없으면 반영을 거절한다. 웹 "시스템" 화면은 실행 중인 버전을 보일 뿐이다 |
| 제거 (`hermes uninstall`) | 설정 · 데이터 남기기 · 함께 지우기, 안전 확인 | — | 없음 | 1절 `hermes uninstall`과 같다(`iris service uninstall`은 자동 시작만 지운다) |
| 백업 · Hermes Cloud로 옮기기 | 홈 전체를 zip으로, Cloud 에이전트로 옮기기 | `iris backup [create] [--out <파일>] [--with-secrets]`, `iris backup list`, `iris restore <파일> [--yes]` | 일부 | 1절 `hermes backup` · `hermes import`와 같다. 클라우드로 옮기기는 없다 |
| 세션 저장소 복구 | 여러 프로세스가 쓰는 `state.db`의 옛 로그 문제 복구 절차, 정리 명령 | — | 없음 | 저장소 복구 · 정리 명령이 없다 |
| 다른 에이전트에서 가져오기 (`hermes import-agent`) | OpenClaw · Claude Code · Codex CLI 등의 기억 · MCP · 스킬 · 허용 목록을 가져옴, 플러그인으로 | — | 없음 | 1절 `hermes import-agent`와 같다. 가장 가까운 것은 Hermes 형식 스킬을 받는 `iris skill install <식별자>`(`hermes/<이름>`)다 |
| 패키지 관리 (`hermes pm`) | 도구 바이너리 · Python 의존성을 고정 버전 · 해시로 관리 | — | 없음 | 1절 `hermes pm`과 같다 |
| 진단 (`hermes doctor`) | 설치 출처, 관리 범위, 원격 설정, DB 잡은 프로세스, 공급망 권고 | `iris doctor`, `iris doctor --live [--prompt]` | 일부 | Hermes 쪽 미확인(`doctor` 플래그 목록). 1절 `hermes doctor`와 같다: 실행 환경을 점검하고 `--live`로 계정마다 CLI 로그인을 확인한다. 고쳐 주는 옵션이 없다 |
| 에이전트 품질 진단 안내 | "덜 똑똑해졌다" 증상별 확인 순서(모델 · 컨텍스트 · 기억 · 스킬 · 압축) | — | 없음 | 증상별 안내 문서가 없다. 안내가 쓰는 확인 가운데 모델(`/model`) · 사용량(`iris account usage`)은 따로 있다 |

목록 10줄 · 표 10줄 · 있음 0 / 일부 4 / 없음 5 / 해당 없음 0 / 확인하지 못함 1 · 그 가운데 Hermes 쪽 미확인 4

3.16 전체: 목록 10줄 · 표 10줄 · 있음 0 / 일부 4 / 없음 5 / 해당 없음 0 / 확인하지 못함 1 · 그 가운데 Hermes 쪽 미확인 4

### 3.17 그 밖(플러그인 · 훅 · 배치 실행 · Tool Gateway)

#### 플러그인

일곱 줄 모두 같은 까닭으로 `없음`이다: Iris에는 플러그인 체계가 없다(1절 `hermes plugins`와 같다). 기능을 더하는 길은 스킬(`iris skill ...`)과 외부 도구 서버(`iris mcp ...`)뿐이다. 가까운 것이 있으면 다른 점에 적는다.

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 플러그인 구조와 발견 | `plugin.yaml` + `register(ctx)`로 도구 · 훅 · 명령, 번들 · 사용자 · pip · Nix, 종류(기억 · 컨텍스트 엔진 · 모델 제공자 등) | — | 없음 | |
| 켜고 끄기(opt-in) | 허용 목록에 넣어야 로드, 차단 목록 우선, 로드 · 훅 제한 시간 | — | 없음 | |
| 설치 · 갱신 · 제거 | Git · 카탈로그 이름으로 설치, 커밋 고정, 갱신 · 제거 · 설정 · 갱신 확인 | — | 없음 | 가장 가까운 것은 스킬의 `iris skill install <식별자> [--force]` · `iris skill update [<이름>] [--apply] \| rm <이름>`이다 |
| 플러그인 카탈로그 · 팩 · 설치 링크 | 검토된 커밋에 고정된 카탈로그 검색 · 설치, 팩, 설치 링크 | — | 없음 | Hermes 쪽 미확인(plugin-catalog.md의 신뢰 모델 · 제출 절차). 가장 가까운 것은 스킬 검색 `iris skill search <낱말…> [--source ...]`이다 |
| 보안 스캔 · 권한 · 프로세스 격리 | 설치 · 갱신 때 정적 스캔, 특권 선언 · 부여, 별도 프로세스 실행, MCP 허용 목록 | — | 없음 | 가장 가까운 것은 스킬 검사 `iris skill audit` · `iris skill inspect <식별자>`다 |
| 플러그인이 쓸 수 있는 API | 도구 · 훅 · 명령 · 메시지 주입 · 카드 · 스킬 · 플랫폼 · 위임 · 승인 전달 경로 · LLM 호출 · MCP 호출 등 | — | 없음 | Hermes 쪽 미확인(승인 전달 경로 · 플랫폼 동작 · 카드의 세부 계약) |
| 번들 플러그인 | 기본 꺼진 채 포함: 디스크 정리, 보안 안내, 이미지 생성, 업적 배지, kanban 보드 UI | — | 없음 | |

목록 7줄 · 표 7줄 · 있음 0 / 일부 0 / 없음 7 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 2

#### 훅 · 미들웨어

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 게이트웨이 이벤트 훅 | 홈의 `HOOK.yaml` + `handler.py`를 프로세스 안에서 로드, 시작 · 세션 · 에이전트 · 반응 · 명령 이벤트 | — | 없음 | 상태 변화는 활동 기록(`iris events [-f]`, `/api/stream`)에 남아 밖에서 읽을 수 있지만, 사용자 코드를 불러 실행하는 곳은 없다 |
| 플러그인 훅 — 도구 · LLM · API · 스트리밍 | 도구 호출 전 차단 · 승인 · 수정, LLM 호출 전 주입, 결과 변환, 관찰형 훅 | — | 없음 | Hermes 쪽 미확인(훅별 payload · 반환 규칙). 도구 호출 전 판정은 Iris 안의 `decide`(`src/agent/permissions.ts`)이고 사용자가 끼워 넣을 수 없다 |
| 플러그인 훅 — 세션 · 게이트웨이 · 승인 · 하위 에이전트 · kanban | 세션 · 압축 · 게이트웨이 · 승인 · 사람 입력 · kanban 이벤트 훅, 시스템 프롬프트 구역 등록 | — | 없음 | Hermes 쪽 미확인(캐시에 안전한 시스템 프롬프트 구역의 등록 API 이름) |
| 셸 훅(Shell Hooks) | 설정에 적은 스크립트를 훅 이벤트마다 실행(JSON 입출력), 종료 코드 2면 차단, 첫 사용 동의 | — | 없음 | 1절 `hermes hooks`와 같다 |
| 나가는 웹훅(Outbound Webhooks) | 훅 이벤트를 HMAC 서명해 외부 HTTP로, 한 번 재시도, 알리기만 | 프로젝트 `--webhook <URL>`(`src/engine/notify.ts`의 `notify`) | 일부 | 프로젝트의 작업 보고를 Discord 호환 웹훅으로 보낸다(전달 성공 · 실패는 활동 기록에). 이벤트 고르기 · 서명 · 재시도가 없다 |
| 미들웨어(Middleware) | LLM 요청 · 도구 인자 재작성, LLM · 도구 실행 감싸기 | — | 없음 | |

목록 6줄 · 표 6줄 · 있음 0 / 일부 1 / 없음 5 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 2

#### 배치 실행

두 줄 모두 같은 까닭으로 `없음`이다: Iris에는 프롬프트 데이터셋을 병렬로 돌려 궤적을 만드는 배치 실행이 없다. 가장 가까운 것은 지시서 여러 개를 차례로 큐 작업으로 올리는 `iris task ready <id> ... [--then-briefs <glob>]`이고 데이터셋 실행은 아니다.

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 배치 러너(`batch_runner.py`) | JSONL 프롬프트를 독립 세션으로 병렬 실행해 궤적 생성, 도구 모음 분포 · 컨테이너 지정 | — | 없음 | |
| 체크포인트 · 재개 · 품질 필터 | 배치마다 체크포인트, 남은 것만 재개, 품질 필터, 통계 | — | 없음 | |

목록 2줄 · 표 2줄 · 있음 0 / 일부 0 / 없음 2 / 해당 없음 0 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 0

#### Nous Tool Gateway · 기타

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| Nous Tool Gateway | 유료 Nous Portal 구독으로 웹 검색 · 이미지 생성 · TTS · 클라우드 브라우저를 키 없이 | — | 해당 없음 | Hermes 쪽 미확인(nous-portal.md의 Tool Gateway 표 뒷부분). Iris는 Nous Portal과 잇지 않는다 |
| 커넥터 계정 여러 개 | 게이트웨이로 닿는 호스팅 앱(Gmail 등)에 계정 여럿을 이름 붙여 연결, 도구에 `connector_alias` | `iris connect new google ...`, `iris connect add --name <이름> ...`, 웹 "연결 계정" 화면, 대화 도구 `calendar` · `email` | 일부 | Hermes 쪽 미확인(v0.22.0 판은 노트 문구로만 확인). 캘린더 · 메일 계정을 이름 붙여 여럿 두고 도구가 여러 계정을 한 번에 본다. 호스팅 게이트웨이가 아니라 CalDAV · IMAP · SMTP로 직접 붙는다 |
| Spotify 플러그인 | 재생 · 대기열 · 검색 · 재생목록 · 보관함, 도구 7개 | — | 없음 | Hermes 쪽 미확인(spotify.md의 도구 동작 표) |
| Google Workspace 스킬 | Gmail · Calendar · Drive · Contacts · Sheets · Docs를 OAuth2로 | `iris connect new google [--calendar on\|off] [--mail on\|off] [--timeout <분>]`, 대화 도구 `calendar` · `calendar_write` · `email` · `email_draft` · `email_send` | 일부 | 메일 · 캘린더만 있다(Google OAuth 로그인, CalDAV · IMAP · SMTP). Drive · Contacts · Sheets · Docs가 없다 |

목록 4줄 · 표 4줄 · 있음 0 / 일부 2 / 없음 1 / 해당 없음 1 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 3

3.17 전체: 목록 19줄 · 표 19줄 · 있음 0 / 일부 3 / 없음 15 / 해당 없음 1 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 7

### 3.18 없어졌거나 옮겨진 것(v0.23.6 문서 · 릴리스 노트가 밝힌 것)

목록의 이 절은 표가 아니라 글머리표다. 글머리표 하나를 표 한 줄로 옮겼고, 굵은 글씨 소분류 여섯 개를 소절 머리로 두었다. 하는 일 칸에는 Hermes에서 무엇이 없어지거나 옮겨졌는지를 목록 글대로 적었다. 표시는 Iris 쪽 기준이다: 그 줄이 가리키는 기능(옮겨 간 뒤의 기능)이 Iris에 있는지로 `있음` · `일부` · `없음`을 적었고, Hermes 안의 옛 설정 키 · 저장 위치 · 화면 배치 · 배포 경로 · 업그레이드 동작처럼 Iris에 견줄 기능이 없는 Hermes 자체의 변경은 `해당 없음`으로 적었다.

#### 대화 · 화면 · 봇 모드 · 개인화

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| `/heartbeat`(별칭 `/hb`), `/proactive` | `/loop`로 흡수(`/heartbeat every 10m X` = `/loop 10m X --later --forever`), 저장된 heartbeat는 계속 돈다 | `iris schedule add --name <이름> --project <p> --cron "<분 시 일 월 요일>\|@every 30m" "<작업 제목>" ...`, 대화 도구 `propose_schedule` | 일부 | Hermes 쪽 미확인(목록의 그 범위 문서에서 `/loop`를 찾지 못함). 되풀이는 큐 작업 일정으로 만든다. 대화 안의 반복 명령은 없다 |
| 시간 기반 세션 초기화(`session_reset`의 idle · daily · both) | 코어가 무시, 유지하려면 플러그인 `hermes-session-reset-policy` | — | 없음 | 메신저 · 게이트웨이 소분류의 `session_reset` 줄과 같은 내용. 시간으로 대화를 새로 여는 설정이 없다(Discord는 `!new`로 새로 연다) |
| classic CLI의 프로세스 내 에이전트 | 없어지고 게이트웨이 클라이언트가 됨, `--image` · `-w` · `--run-budget` 등은 거부되고 대신 쓸 곳을 안내 | — | 해당 없음 | Hermes 쪽 미확인(cli.md 안에서 `-w` · `--verbose` 사용법과 거부 설명이 어긋남). Hermes CLI 짜임의 변경이다. 거부된다는 옵션 가운데 이미지 붙이기는 Iris `iris chat --image <이미지 파일>...`에 있다 |
| `hermes dashboard --insecure` | deprecated, 효과 없음. loopback이 아니면 늘 로그인 필요 | `src/server/server.ts`의 `createApp`(루프백이 아니면 접근 토큰 필수) | 있음 | 토큰 없이 바깥 주소에 여는 길이 없다(같다) |
| `hermes dashboard` / `hermes serve` 백엔드 → Webapp | 게이트웨이의 Webapp으로 옮기는 경로(`gateway migrate --backends`, "Move to a single Hermes") | — | 해당 없음 | Hermes 안의 서버 합치기다. Iris는 처음부터 `iris serve` 하나가 화면 · API를 낸다 |
| 데스크톱 설정의 Gateway / Connections 페이지 | Settings → Gateways 하나로, 프로필별 게이트웨이 덮어쓰기 없어짐, Plugins 메뉴 이름 바뀜 | — | 해당 없음 | 데스크톱 앱 화면 정리다 |
| 연결 · 토큰 저장 위치 | 앱 user-data의 파일들 → Hermes 홈의 `gateway-connections.json` · `gateway-connection-tokens.json`(키체인 암호화 안 됨) | — | 해당 없음 | Hermes 데스크톱의 저장 위치 변경이다. Iris는 연결 계정 비밀값을 키체인에 둔다(`iris connect secret <이름> [--clear]`) |
| 데스크톱의 "classic group chat" | 더 만들지 않음, 새 그룹 채팅은 모두 게이트웨이 소유 | — | 없음 | 3.14 "봇 그룹 채팅" 줄과 같은 까닭: 여러 에이전트의 그룹 채팅이 없다 |
| 봇 모드의 세로 배치 | 사이드바 Sessions \| Bots 탭으로 | — | 해당 없음 | 데스크톱 화면 배치 변경이다 |
| 작업 폴더의 `SOUL.md` | 더 읽지 않음, `HERMES_HOME`에서만 | — | 해당 없음 | Iris에는 SOUL.md가 없다. 대화 에이전트의 지침은 프로필 `--instructions`(3.13 "정체성 파일" 줄), 큐 작업 · 검토 지시문에는 프로젝트 `--rules-file <경로>`의 기준 문서와 공통 지시문(`common_brief`)도 실린다 — 둘 다 작업 폴더가 아니라 기준 브랜치의 글을 읽는다(`src/engine/rules.ts` `loadRules`, `src/engine/engine.ts`) |
| 성격 설정 | 업그레이드 뒤 첫 실행에 저장된 선택이 한 번 `none`으로, 성격이 `agent.system_prompt`를 건드리지 않음 | — | 해당 없음 | Hermes 업그레이드 때의 동작이다 |
| 내장 webview 로그인 | 구형 게이트웨이용 대체로 밀려남, 기본은 시스템 브라우저 + PKCE | — | 해당 없음 | 데스크톱 앱의 로그인 방식 변경이다 |
| `~/.hermes/sessions/`의 JSONL 대화 기록 | 더 쓰지도 읽지도 않음, `sessions.json`은 호환용 사본(끌 수 있음) | — | 해당 없음 | Hermes 저장 형식 변경이다. Iris 대화는 DB에 둔다(`src/core/sessions.ts`) |
| `dashboard.ws_orphan_reap_grace_s`, `dashboard.startup_orphan_sweep` | 구 설정, 새 키는 `sessions.orphan_end_grace_s` | — | 해당 없음 | Hermes 설정 키 이름 바꾸기다 |
| Docker 샌드박스 기본 이미지 | 기본 이미지가 `nousresearch/hermes-sandbox:desktop`으로, 있던 컨테이너는 고를 때까지 유지 | — | 해당 없음 | Hermes 쪽 미확인(bot-screen.md의 샌드박스 이미지). Iris에는 Docker 샌드박스가 없다 |

목록 글머리표 15개 · 표 15줄 · 있음 1 / 일부 1 / 없음 2 / 해당 없음 11 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 3

#### 보안 · 프로필 · 설정 · 운영

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| `hermes import-agent` · `hermes claw` | 코어에서 빠져 공식 `agent-importers` 플러그인으로 | — | 없음 | 3.16 "다른 에이전트에서 가져오기" 줄과 같은 까닭 |
| `singularity` · `sprites` 터미널 백엔드 | 플러그인으로 제공 | — | 없음 | "기억 · 스킬 · 위임 …" 소분류의 "번들 → 카탈로그 플러그인" 줄과 같은 내용(터미널 백엔드 부분). 컨테이너 · 원격 터미널 백엔드가 없다(3.13 "터미널 백엔드") |
| 체크포인트 v1(작업 디렉터리마다 그림자 저장소) | v2 단일 저장소로, 옛 것은 `legacy-<timestamp>`로, v2부터 기본 꺼짐 | — | 없음 | 옮길 옛 판이 없다 — Iris의 스냅숏은 처음부터 대화마다 따로 된 그림자 저장소이고 기본 꺼짐이다(3.2 "체크포인트 · 되돌리기") |
| 반복 예산 70% · 90% 중간 경고 | 없어짐, `agent.max_turns` 기본이 무제한으로 | 프로필 `--max-turns N` | 일부 | Hermes 쪽 미확인(본문 "기본 500턴"과 설정 예시 무제한이 어긋남). Iris는 상한이 기본으로 있고(native 60 · claude 200) 중간 경고가 없다 |
| `gateway.multiplex_profiles: false` | "retired and ignored", 다중화로 이전 중, `gateway.standalone: true`는 임시 호환 | — | 해당 없음 | Hermes 설정 키 폐기다 |
| `HERMES_CA_BUNDLE`과 옛 CA 환경 변수 | 공급자 TLS 신뢰 선택에 더 쓰지 않음(`truststore`) | — | 해당 없음 | Hermes 환경 변수 폐기다. Iris에는 CA 묶음 설정이 없다 |
| 보조 모델 `auto` | 예전에는 집계 공급자 사용자에게 싼 기본 모델, 이제 주 모델 | `iris settings [--assistant-profile <프로필>\|none]` | 일부 | 도우미 프로필이 없으면 주 모델이 아니라 규칙으로 대신한다(도움말 글). 압축 · 회고는 대화의 모델을 쓴다(3.12 "보조 모델(작업별)") |
| 보조 모델용 환경 변수 | "Environment Variables (legacy)" 절로 남음 | — | 해당 없음 | Hermes 옛 설정이다 |
| `verify_on_stop: "auto"`, `display.personality` | 각각 "legacy" 동작 · "Legacy cosmetic field"로 표시 | — | 해당 없음 | Hermes 옛 설정 값이다 |
| Docker 백엔드의 Desktop 폴더별 샌드박스(`*_ws_*`) | 디렉터리는 남지만 더 쓰지 않음 | — | 해당 없음 | Iris에는 Docker 샌드박스가 없다 |
| 미지원 설치 경로 | pypi · `uv tool install` · `brew` · AUR · Intel macOS 데스크톱 번들 · Windows 10 MSIX | — | 해당 없음 | Hermes 배포 경로 목록이다 |
| Termux | 문서가 "currently broken", `stable` 채널 미발행 | — | 해당 없음 | Hermes 배포 경로 상태다 |
| Windows NSIS/MSI 설치 프로그램 | 없어지고 MSIX만(릴리스 노트 v0.22.0) | — | 해당 없음 | Hermes 배포 경로 변경이다 |

목록 글머리표 13개 · 표 13줄 · 있음 0 / 일부 2 / 없음 3 / 해당 없음 8 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 1

#### 기억 · 스킬 · 위임 · 예약 · kanban · 플러그인 · 훅

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 기억 제공자 Honcho · Hindsight · Supermemory · Mem0 · OpenViking · Holographic | Hermes 트리에서 빠져 플러그인 카탈로그로(자동 설치, 설정 · 데이터 그대로), pip extra 필요 없음 | — | 없음 | 3.3 "외부 기억 제공자" 줄과 같은 까닭: 외부 기억 제공자를 잇는 길이 없다 |
| ByteRover · RetainDB | 유지 관리자를 못 찾아 Hermes Labs 플러그인(미지원)으로 | — | 없음 | 윗줄과 같다 |
| `memory` 도구의 `replace` 액션 | 없어짐(`patch`를 쓰라는 오류) | — | 해당 없음 | Hermes 도구의 액션 하나가 없어진 일이다. Iris의 `remember`는 한 문장을 저장할 뿐 고치기 액션이 없다(3.3) |
| `hermes honcho setup` | `hermes memory setup`으로, 업데이트가 Honcho peer를 채우지 않음 | — | 해당 없음 | Honcho 연동 명령의 이름 바꾸기다 |
| MoA | `moa` 도구 모음이 가상 모델 공급자로, `/moa`는 인자를 프리셋 이름으로 해석하지 않음, 프리셋 · 슬롯 상한 중단, 기본 `fanout` 바뀜 | — | 없음 | 모델 · 공급자 · 연동 소분류의 `/moa <이름>` 줄과 `/moa` 인자 해석이 같은 내용. 3.6 MoA 줄과 같은 까닭: 여러 모델의 답을 모아 합치는 기능이 없다 |
| 위임 | `delegate_task`의 `toolsets` 파라미터 없음, `role`은 무시, 고정 벽시계 타임아웃 없어지고 기본 무제한 | 대화 도구 `delegate`(title · task · profile) | 일부 | Iris `delegate`도 도구 묶음 인자 · 벽시계 타임아웃이 없고 맡을 프로필을 고른다. 위임 자체의 차이는 3.6과 같다 |
| Curator | `curator.auxiliary.{provider,model}` 폐기 예정 → `auxiliary.curator`, `plan` 스킬이 내장 `/plan` 명령으로 | `/mode <plan\|ask\|edit\|auto>` | 일부 | Iris의 스킬 자동 정리는 모델을 쓰지 않아 보조 모델 설정이 없다(3.4). 계획은 명령이 아니라 승인 방식 `plan`으로 둔다 |
| cron | 모델 고정 작업은 전역 대체로 넘어가지 않음, 최종 응답이 자동 전달, `fallback_model`은 옛 이름 | `iris schedule add ... [--profile p]`, 프로필 `--fallback <계정>` | 일부 | 일정의 결과는 큐 작업 결과로 남고 알림은 정해 둔 곳으로 간다(3.7 "전달 대상"). 대체는 프로필의 계정 사이에서만 한다 |
| kanban | `hermes kanban daemon`은 DEPRECATED(게이트웨이 내장 디스패처) | `iris serve [--port 4747]`(엔진 내장) | 있음 | Hermes 쪽 미확인(kanban 보드 관리 명령 · 워커 레인 세부). 엔진이 `iris serve` 안에서 돈다(`--no-engine`으로 끌 수 있다). 따로 된 데몬이 없다 |
| 번들 → 카탈로그 플러그인 | Langfuse · Google Meet · Teams 회의 파이프라인, cron 전달 대상 `homeassistant` · `qqbot`, 터미널 백엔드 `singularity` · `sprites`는 플러그인 필요 | — | 없음 | Teams 회의 파이프라인은 "메신저 · 게이트웨이" 소분류의 "Teams meeting pipeline" 줄, `singularity` · `sprites`는 "보안 · 프로필 · 설정 · 운영" 소분류의 터미널 백엔드 줄과 같은 내용. Iris에는 플러그인 체계가 없고 이 연동들도 없다 |
| 프로젝트 로컬 플러그인(`./.hermes/plugins/`) | 게이트웨이가 로드하지 않음(문서끼리 설명이 다름) | — | 없음 | Iris에는 플러그인 체계가 없다 |
| `code_execution.kernel_mode` | 더 이상 별도 스위치가 아님 | — | 해당 없음 | Hermes 설정 키 폐기다 |
| `plugins.entries.<id>.allow_platform_actions` | 옛 키(`gateway.platform_actions` 권한으로 대체) | — | 해당 없음 | Hermes 설정 키 바꾸기다 |

목록 글머리표 13개 · 표 13줄 · 있음 1 / 일부 3 / 없음 5 / 해당 없음 4 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 1

#### 메신저 · 게이트웨이

Iris가 잇는 메신저는 Discord뿐이다(3.9 머리). 플랫폼이 옮겨진 줄(Feishu ~ WhatsApp Cloud, 다섯 줄)은 그 까닭으로 `없음`이다.

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 시간 기반 세션 리셋(`session_reset` idle / daily / both) | core가 무시하고 경고만(v0.22.0), 유지하려면 `hermes-session-reset-policy` 플러그인 | — | 없음 | 대화 · 화면 · 봇 모드 · 개인화 소분류의 `session_reset` 줄과 같은 내용 |
| Feishu / Lark, QQ Bot, DingTalk, Weixin | core → plugin(v0.23.6), Weixin · QQ Bot은 기본 설치, DingTalk은 Hermes Labs | — | 없음 | Hermes 쪽 미확인(Feishu 기본 설치 여부가 릴리스 노트와 문서에서 다름) |
| WeCom(AI Bot · Callback), Yuanbao | Hermes Labs plugin(지원 없음) | — | 없음 | Hermes 쪽 미확인(옮겨진 판이 지정된 릴리스 노트에 없음) |
| Home Assistant | 공식 카탈로그 plugin `homeassistant`(v0.22.0) | — | 없음 | |
| Teams meeting pipeline | 번들 `teams_pipeline` → 카탈로그 `teams-pipeline`(opt-in) | — | 없음 | Hermes 쪽 미확인(옮겨진 판이 지정된 릴리스 노트에 없음). "기억 · 스킬 · 위임 …" 소분류의 "번들 → 카탈로그 플러그인" 줄과 같은 내용(Teams 회의 파이프라인 부분) |
| Signal, Weixin, BlueBubbles, QQ Bot, Yuanbao, WhatsApp Cloud | 번들 platform plugin으로(v0.23.0 릴리스 노트) | — | 없음 | Hermes 쪽 미확인("Every messaging adapter is now a plugin"을 페이지별로 확인하지 못함) |
| Webhook Generic V1 서명 | 거부됨(404), V2 서명으로 옮겨야 함 | — | 없음 | Hermes의 Generic 서명(V1 · V2)을 받지 않는다. 들어오는 웹훅의 범용 서명은 Iris 고유의 머리글 꼴이다(3.9 "웹훅 · 외부 트리거") |
| A2A의 fallback `hermes chat` 프로세스 | 없어짐, 그 프로필의 게이트웨이로 제출 | — | 해당 없음 | Hermes A2A 안의 전달 경로 변경이다. Iris에는 A2A가 없다(3.15) |
| Hermes Cloud Team Gateway가 켜진 인스턴스 | 자기 봇 직접 연결(Telegram · Discord · Slack)이 시작 때마다 꺼짐 | — | 해당 없음 | Iris는 Hermes Cloud와 잇지 않는다 |
| `tool_progress_grouping: separate` | "pre-v0.9 style"(기본은 `accumulate`) | — | 해당 없음 | Hermes 옛 표시 설정이다 |

목록 글머리표 10개 · 표 10줄 · 있음 0 / 일부 0 / 없음 7 / 해당 없음 3 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 4

#### 음성 · 미디어 · 브라우저 · 웹 검색

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| 옛 브라우저 도구 10개(`browser_navigate`, `browser_click` 등)와 agent-browser | 없어지고 `browser_exec` 하나로(v0.23.0 노트) | `iris mcp add browser --preset browser`(Playwright MCP) | 일부 | 3.11 "브라우저 조종(`browser_exec`)" 줄과 같다. 그 도구 목록은 Iris 코드 밖이다 |
| Camofox | 코어에서 빠져 플러그인으로, 쓰던 프로필은 업데이트 때 플러그인이 깔리고 코어 `browser` 묶음이 꺼짐 | — | 없음 | |
| `computer_use.grant_existing_profile` | 없어짐, 로그인된 프로필의 브라우저 일은 `browser_exec`로, 남은 키는 무시 | — | 해당 없음 | Hermes 설정 키 폐기다 |
| Spotify | 번들에서 카탈로그 플러그인으로(v0.22.0 노트), 쓰던 프로필은 업데이트 때 자동 설치 | — | 없음 | 3.17 "Spotify 플러그인" 줄과 같은 까닭 |
| `use_gateway: true`(도구별 게이트웨이 스위치) | 더 쓰지 않음, 읽을 때 `nous`로 해석 | — | 해당 없음 | Hermes 옛 설정이다. Iris는 Nous Tool Gateway와 잇지 않는다 |
| 브라우저를 끄는 설정 스위치 | 없다, `browser` 도구 묶음을 꺼야 한다(`hermes tools disable browser`) | `iris mcp on\|off <이름>`(browser 서버) | 있음 | 브라우저는 외부 도구 서버라 그 서버를 끄면 된다 |

목록 글머리표 6개 · 표 6줄 · 있음 1 / 일부 1 / 없음 2 / 해당 없음 2 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 0

#### 모델 · 공급자 · 연동

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| GitHub Copilot 공급자(`copilot`, `copilot-acp`) | 코어에서 빠져 `github-copilot` labs plugin으로, `gh` · Copilot CLI 로그인은 더 읽지 않음 | — | 없음 | 3.12 "GitHub Copilot" 줄과 같은 까닭 |
| `hermes mcp serve` | 내장에서 `mcp-serve` plugin으로, `hermes mcp-serve`가 됨 | — | 없음 | 1절 `hermes mcp-serve`와 같다 |
| Qwen OAuth(`qwen-oauth`) | 무료 등급 종료로 새 로그인 불가, 기존 토큰만 동작 | — | 없음 | 3.12 "Qwen OAuth" 줄과 같다 |
| `.env`의 `LLM_MODEL` | 제거됨, `OPENAI_BASE_URL`은 `openai-api` 공급자에서만 | — | 해당 없음 | Hermes 환경 변수 정리다. Iris는 주소 · 모델을 계정 · 프로필에 적는다(`--base-url`, `--model`) |
| 출력 상한 설정 `model.max_tokens` 등 | 더 이상 읽지 않음 | — | 해당 없음 | Hermes 옛 설정 키다 |
| 브라우저 확장 제어 프로토콜(`/v1/browser-control/*`, `/v1/artifacts/*`) | 제거됨, 대신 `browser.cdp_url` / `/browser connect` | — | 해당 없음 | Hermes API 서버의 경로 제거다 |
| `observability/nemo_relay` 플러그인과 옛 Relay 변수 | 설정 경로가 아님, `relay-plugins.toml` + `hermes migrate relay`로, `nemo_guardrails` deprecated | — | 해당 없음 | Hermes 옛 설정이다. Iris에는 추적 내보내기가 없다(3.15 "NeMo Relay 추적") |
| `/moa <이름>` | 인자를 프리셋 이름으로 해석하지 않고 전체를 프롬프트로 | — | 없음 | 기억 · 스킬 · 위임 · 예약 · kanban · 플러그인 · 훅 소분류의 MoA 줄(`/moa` 인자 해석)과 같은 내용 |
| xAI 퇴역 모델 | `grok-4*` 등 퇴역 모델 설정을 `hermes migrate xai`로 교체 | — | 해당 없음 | 3.12 "퇴역 xAI 모델 설정 고치기" 줄과 같다 |

목록 글머리표 9개 · 표 9줄 · 있음 0 / 일부 0 / 없음 4 / 해당 없음 5 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 0

3.18 전체: 목록 글머리표 66개 · 표 66줄 · 있음 3 / 일부 7 / 없음 23 / 해당 없음 33 / 확인하지 못함 0 · 그 가운데 Hermes 쪽 미확인 9

## Hermes 쪽 미확인 항목

목록 "확인하지 못한 것"(글머리표 71개, 굵은 글씨 소분류 7개)을 하나씩 셋으로 갈랐다.

- **(가) 앞 표에 줄이 있는 것 — 46개.** 그 줄의 다른 점 칸 첫머리에 "Hermes 쪽 미확인"이 있는지 보았다. 46개는 앞 단계가 이미 적었고, 하나(대화 · 화면 소분류의 "Hermes Cloud 연결")는 3.14 "원격 백엔드 · 여러 게이트웨이 연결" 줄에 이번에 적었다.
- **(나) 앞 표에 줄이 없는 Hermes 명령 · 기능을 이름으로 든 것 — 9개.** 아래 표에 이름마다 한 줄(13줄)로 넣었다. 한 글머리표가 앞 표에 있는 이름과 없는 이름을 함께 들면 (나)로 셌다. 예: "`/branch [title]`, `/steer`, … `/journey`" 글머리표는 여덟 이름 가운데 여섯이 2절에 있고(표시 있음) `/compact` · `/recap`만 새 줄이다. "`hermes sessions browse`, … `hermes console`" 글머리표는 다섯 이름 가운데 넷이 앞 표에 있고(`browse` · `repair` · `recover`는 1절 `hermes sessions` 줄 · 3.1 "잃은 턴 처리" 줄, `console`은 1절 `hermes console` 줄 — 표시 있음) `hermes sessions adopt`만 새 줄이다. `/attach`는 두 글머리표(전체에 걸친 것 · 대화 · 화면)에 나오지만 한 줄로 두었다.
- **(다) 기능을 들지 않고 조사 방법 · 판 추정 · 읽지 않은 문서 · 문서끼리 어긋남만 적은 것 — 16개.** 표 아래 "표로 옮기지 않은 것"에 적었다.

이 표의 줄은 요약 표에서 영역 수에 섞지 않고 "Hermes 쪽 미확인 항목" 한 줄로 따로 센다. 이 표의 "하는 일"은 목록 글대로이고, 목록에 이름뿐이면 "목록에 이름만 있음"이라 적었다. 하는 일을 모르는 항목은 Iris 쪽에 같은 일이 있는지 가릴 수 없어 표시를 "확인하지 못함"으로 두고, Iris에 무엇이 있는지만 다른 점 칸에 적었다.

| Hermes 항목 | 하는 일 | Iris 대응 | 표시 | 다른 점 |
|---|---|---|---|---|
| `hermes sessions adopt` | 목록에 이름만 있음(지나가는 언급) | — | 확인하지 못함 | Hermes 쪽 미확인(지나가는 언급뿐). Iris의 대화 명령(`iris session list [--all] \| show <id> \| stop <id> \| rm <id>`, `iris session export <id> ...`)에 adopt가 없다. 하는 일이 목록에 없어 같은 일이 있는지 가리지 못했다 |
| `/edit` | 목록에 이름만 있음(`user-guide/windows-native.md`에만 언급) | — | 확인하지 못함 | Hermes 쪽 미확인(목록이 표에 넣지 않음). Iris의 대화 안 명령(`COMMAND_HELP` · `LOCAL_COMMANDS`)에 `/edit`는 없다 |
| `/attach <filepath>` | 파일 붙이기. 목록에는 "planned for a future release"(아직 없는 기능)로만 적힘 | `/file <파일>`, `/image <파일>` (`iris chat`만), `iris chat --file <파일>...`, `iris chat --image <이미지 파일>...` | 일부 | Hermes 쪽 미확인(앞으로 낼 기능으로만 적힘). Iris는 `iris chat` 안에서 다음 메시지에 파일을 붙인다. 웹 입력칸에는 이 명령이 없고 이미지 붙여 넣기만 된다(3.10 "클립보드 이미지 붙이기" 줄) |
| `/compact` | 목록에 이름만 있음(봇 모드의 Bot Chat에서 `/new`가 `/compact`로 바뀐다는 언급) | `/compact` (`iris chat`만) | 확인하지 못함 | Hermes 쪽 미확인(이름과 한 줄 언급뿐). Iris `/compact`는 대화를 요약으로 줄인다(`src/cli/chat.ts`). Hermes 쪽 하는 일이 목록에 없어 같은지 가리지 못했다 |
| `/recap` | 목록에 이름만 있음 | — | 확인하지 못함 | Hermes 쪽 미확인(이름과 한 줄 언급뿐). Iris의 대화 안 명령에 `/recap`은 없다 |
| 데스크톱 Agents 패널 | 목록에 이름만 있음("orchestration surfaces") | — | 확인하지 못함 | Hermes 쪽 미확인(이름만). Iris에는 데스크톱 앱이 없다(3.14). 하는 일이 목록에 없어 웹 화면과도 견주지 못했다 |
| 데스크톱 Command Center 패널 | 목록에 이름만 있음("orchestration surfaces") | — | 확인하지 못함 | Hermes 쪽 미확인(이름만). 윗줄과 같다 |
| cron 모니터 작업(`monitor_script` / `monitor_url`) | 목록에 이름만 있음(cron 문서에 지나가는 언급) | — | 확인하지 못함 | Hermes 쪽 미확인(동작 설명을 찾지 못함). Iris 일정(`iris schedule list \| add --name <이름> --project <p> --cron "<분 시 일 월 요일>\|@every 30m" "<작업 제목>" ...`)은 정한 때에 큐 작업을 만들고, 스크립트 · 주소를 지정하는 칸이 없다 |
| SVG를 PNG로 바꿔 보내기(Responses 백엔드) | SVG 이미지를 PNG로 바꿔 Responses 백엔드에 보냄 | — | 없음 | Hermes 쪽 미확인(들어온 판을 가리지 못해 목록이 표에 넣지 않음). 모델에 이미지로 싣는 것은 파일 머리로 판정한 png · jpeg · gif · webp뿐이다(`src/core/attachments.ts`의 `sniffImage`). SVG를 바꾸지 않는다 |
| 영상 생성(`video_generate`) | 글 · 이미지로 영상 생성(목록 3.5 "`image_gen` · `video_gen` 묶음" 줄의 글) | — | 없음 | Hermes 쪽 미확인(image-generation.md에 이름만). 대화 도구 `media_generate`는 kind `image` · `music`만 받는다(`src/agent/media.ts`). 3.5 "`image_gen` · `video_gen` 묶음" 줄과 같은 사실 |
| 사용 창(usage-window) 요금제 | 목록에 이름만 있음(설명을 찾지 못함) | `iris account usage [--refresh [<계정>]]`, `[--usage-window-usd <$>]` | 확인하지 못함 | Hermes 쪽 미확인(설명을 찾지 못함). Iris는 계정마다 5시간 창을 환산 비용으로 얼마로 볼지 정해 `iris usage --accounts`에 창의 비율을 보인다. 같은 일인지는 가리지 못했다 |
| 무료 등급 | 목록에 이름만 있음(설명을 찾지 못함) | — | 확인하지 못함 | Hermes 쪽 미확인(설명을 찾지 못함). 무엇의 무료 등급인지 목록에 없다(목록의 다른 곳에는 Qwen OAuth의 무료 등급 종료만 있다 — 3.12 · 3.18 "Qwen OAuth" 줄) |
| agent-CLI 공급자 | 목록에 이름만 있음(설명을 찾지 못함, 자격 증명 풀 쪽에도 "Agent-CLI providers의 세부 동작"이 미확인으로 적힘) | `iris account add --name <이름> --runner claude\|codex\|agy\|shell\|fake ...` | 확인하지 못함 | Hermes 쪽 미확인(설명을 찾지 못함). Iris는 에이전트 CLI(Claude Code · Codex · agy)를 실행기로 부른다. 같은 뜻인지 목록만으로 가리지 못했다 |

목록 "확인하지 못한 것" 글머리표 71개(가 46 · 나 9 · 다 16) · 표 13줄 · 있음 0 / 일부 1 / 없음 2 / 해당 없음 0 / 확인하지 못함 10 · 그 가운데 Hermes 쪽 미확인 13

### (가)로 가른 것 — 이미 표시가 있는 줄

소분류마다 글머리표 첫 구절과 그 줄의 자리만 적는다.

- **전체에 걸친 것**: "더해진 버전은 근사치"(예로 든 `hermes approvals suggest` — 3.2 "영구 허용 목록" 줄), "CLI: `hermes console` …"(1절 `hermes console` · `skin` · `snapshot` · `desktop` · `cron` · `profile` · "플러그인이 더하는 명령" 줄).
- **대화 · 화면 · 봇 모드 · 개인화**: TUI `--tui-native`(2절 `/rewind`), Hermes Cloud 연결(3.14 "원격 백엔드" — 이번에 적음), 그룹 채팅의 게이트웨이 간 참여(3.14 "봇 그룹 채팅"), web-dashboard.md의 REST 목록(1절 `hermes dashboard`, 3.14 "웹 대시보드"), extending-the-dashboard.md(3.14 "대시보드 테마 · 플러그인"), Bot Screen의 `-desktop` 태그(3.11 · 3.14 "봇 화면"), 봇 대화 중 끼어들기(3.14 "봇끼리 메시지"), cli.md 안의 어긋남(1절 `hermes` · `hermes chat`, 3.1 "격리 worktree", 3.13 "Git 워크트리 격리").
- **보안 · 프로필 · 설정 · 운영**: configuration.md 제목만 본 영역(3.13 "그 밖의 설정 영역", "추론 강도 · 답 길이", 3.12 "추론 강도", 3.14 "메신저 그룹의 세션 나누기"), 반복 예산(3.13 "반복 예산 · 재시도", 3.18 "반복 예산 70% · 90%"), `worktree:` 설정 키(3.1 · 3.13 워크트리 줄), 자격 증명 풀(3.2 "자격 증명 풀"), multi-profile-gateways.md(3.9 "멀티 프로필 게이트웨이", 3.13 프로필 두 줄), docker.md(3.13 "Hermes를 Docker 안에서 실행"), iron-proxy(1절 `hermes egress`), updating.md(1절 `hermes update`, 3.16 "업데이트"), switching-to-source.md(3.16 "설치"), `hermes doctor` 플래그(1절 · 3.16 진단).
- **기억 · 스킬 · 위임 · 예약 · kanban · 플러그인 · 훅**: "loop"(2절 `/loop` · `/goal`, 3.1 "반복 루프" · "지속 목표"), kanban 세부(1절 `hermes kanban`, 2절 `/kanban`, 3.8 "사람용 명령과 알림" · "디스패처"), hooks.md(1절 `hermes hooks`, 3.17 훅 줄), NeMo Relay 이전 · 플러그인 승인 전달(1절 `hermes plugins`, 3.15 "옛 Relay 설정 옮기기", 3.17 "플러그인이 쓸 수 있는 API"), tools.md · lsp.md(3.5 "도구 모음 · 터미널 백엔드", "LSP 진단"), 스킬 카탈로그 개수(3.4 "번들 스킬 동기화"), `/review`의 판(2절 `/review`, 3.6 "작업물 검토").
- **메신저 · 게이트웨이**: `번들※` 표기(3.9 지원 플랫폼의 열일곱 줄), WeCom · Yuanbao · Teams meeting pipeline이 옮겨진 판(3.9 해당 줄, 3.18 두 줄), Feishu 기본 설치(3.9 · 3.18 Feishu 줄), 큰 페이지의 세부 설정 키(3.9 Telegram · Discord · Slack · Matrix · WhatsApp · Google Chat 줄), launchd · 워치독 · 경고 숨김(3.9 "서비스로 설치", "진단", "진행 표시 정리").
- **음성 · 미디어 · 브라우저 · 웹 검색**: 읽지 않은 부분(3.10 TTS · STT · 음성 모드 · 호출어 · 이미지 생성, 3.11 브라우저 · 컴퓨터 사용 · 웹 검색 · 봇 화면, 3.17 Spotify, 3.2 자격 증명 볼트의 해당 줄), OpenAI 호환 이미지 엔드포인트(3.10 "OpenRouter 이미지 카탈로그"), "내 프로필로 브라우징"(3.2 "1Password · Bitwarden · 실제 브라우저 로그인"), 키 없이 쓰는 무료 순환(3.11), 호출어의 판(2절 `/wake`, 3.10 "호출어"), 스트리밍 TTS(3.10), `tts.xai…` 등(3.10 TTS · STT 줄), `browser_vault`(3.5 `browser` 묶음, 3.11 "로그인 · 2단계 인증 넣기"), 커넥터 계정 여러 개의 판(3.5 `connections` 묶음).
- **모델 · 공급자 · 연동**: Ollama Cloud의 OAuth(3.12), `fallback_providers`(1절 `hermes fallback`, 3.12 "주 모델 대체 체인"), 요청별 모델 지정(3.15), 부분만 읽은 페이지(1절 `hermes mcp` · `hermes acp`, 3.9 Open WebUI, 3.12 "Codex app-server 런타임", 3.15 "NeMo Relay 추적" · "Open WebUI 연결", 3.17 "Nous Tool Gateway", 3.12 공급자 가이드 줄), Azure Foundry · Bedrock(3.12).

### 표로 옮기지 않은 것 — (다) 16개

| 소분류 | 글머리표 첫 구절 | 까닭 |
|---|---|---|
| 전체에 걸친 것 | 문서와 릴리스 노트만 읽었다 | 조사 방법이다 |
| 전체에 걸친 것 | 3절은 구역 여섯으로 나눠 문서를 훑어 쓴 것 | 조사 방법이다 |
| 전체에 걸친 것 | v0.23.1–v0.23.6 사이에 들어온 것은 | 판 추정이다 |
| 전체에 걸친 것 | 문서끼리 어긋나는 곳: `user-guide/cli.md`는 classic CLI | 2절의 "어디서" 칸끼리의 어긋남이다. 이 비교는 그 칸을 옮기지 않았다(2절 머리) |
| 전체에 걸친 것 | 읽지 않은 문서: `developer-guide/` 62개 | 읽지 않은 문서다. 그 문서에만 있는 기능은 목록에 없다 |
| 전체에 걸친 것 | 문서와 릴리스 노트 안에서 AI 에이전트를 향한 지시문은 | 조사 중 확인한 것이다(기능이 아니다) |
| 대화 · 화면 · 봇 모드 · 개인화 | 음성 모드 · wake word · Memory Graph · 프로필 내보내기 / 가져오기 — desktop.md가 다른 페이지로 넘김 | 어느 문서에서 다뤘는지만 적은 것이다. 그 기능들은 3.10 · 2절 `/journey` · 3.13 줄에 있다 |
| 보안 · 프로필 · 설정 · 운영 | nix-setup.md, reference/environment-variables.md: 제목만 봄 | 읽지 않은 문서다 |
| 보안 · 프로필 · 설정 · 운영 | 더해진 버전: 릴리스 노트에 식별자가 그대로 나오지 않아 | 판 추정이다 |
| 기억 · 스킬 · 위임 · 예약 · kanban · 플러그인 · 훅 | 본문을 읽지 못하고 제목만 본 문서 | 읽지 않은 문서다. 목록이 "여기서만 설명되는 기능은 표에 없음"이라 적었다 |
| 메신저 · 게이트웨이 | "v0.19.0 뒤(판 미확인)"으로 적은 것은 | 판 추정이다(예로 든 식별자는 각 표의 줄에 있다) |
| 메신저 · 게이트웨이 | 게이트웨이 전역 rate limit 설정은 찾지 못함 | 찾지 못한 것을 적었다. Hermes에 그런 설정이 있다는 근거가 목록에 없다 |
| 메신저 · 게이트웨이 | developer-guide 4개 페이지는 머리말과 일부 절만 읽음 | 읽지 않은 문서다(내부 설계) |
| 메신저 · 게이트웨이 | 플랫폼 행의 "더해진 버전"은 | 판 추정이다 |
| 모델 · 공급자 · 연동 | "더해진 버전" 칸: 식별자 하나를 | 판 추정이다 |
| 모델 · 공급자 · 연동 | 빈 칸(= v0.19.0 문서에 식별자가 있음) 가운데 `Use as` | 판 추정이다(이 비교는 "더해진 버전" 칸을 옮기지 않았다) |

## Iris에만 있는 것

Hermes 목록에 같은 일을 하는 줄이 없거나, 앞 표에서 Iris 대응으로 쓰이지 않은 Iris 기능이다. Iris 쪽은 명령 글(`iris help`) · 웹 화면 이름 · 파일과 함수 이름으로 확인한 것만 적었다. "Hermes에서 가장 가까운 것"은 목록에 있는 것만 들고, 없으면 "없음"이다.

| Iris 기능 | 하는 일 | Hermes에서 가장 가까운 것 |
|---|---|---|
| 할 일 — `iris todo add "<제목>" [--due <날짜\|날짜 시각>] [--note <글>]`, `iris todo list [--all] [--due today\|week]`, 웹 "할 일" | 사람이 직접 할 일을 적어 두는 목록(실행되지 않는다). 기한이 가까운 순 | 3.5 `todo` 묶음의 `todo_list`(에이전트가 쓰는 세션 안 작업 목록) |
| 캘린더 — `iris calendar list \| show \| hide \| sync \| events \| default \| agent-writes`, 웹 "일정" | 연결 계정(CalDAV · Google OAuth)의 캘린더를 한 목록으로 동기화. 에이전트의 일정 쓰기는 계정의 권한대로 승인을 거친다 | 3.17 "Google Workspace 스킬"(Gmail · Calendar 등을 OAuth2로) |
| 메일 — `iris mail list \| show \| sync \| draft \| send ...`, 웹 "메일" | 여러 계정의 메일을 IMAP으로 읽기만 하고, 초안을 거쳐 SMTP로 보낸다(같은 초안은 두 번 나가지 않는다) | 3.9 "Email"(받은 메일을 지시로 받는 메신저 통로), 3.17 "Google Workspace 스킬" |
| 연결 계정의 동작별 권한 — `iris connect add ... [--perm <동작>=auto\|approve\|deny]...` | 일정 만들기 · 고치기 · 초대 · 지우기, 메일 초안 · 보내기 · 지우기마다 자동 · 승인 · 거부 | 3.17 "커넥터 계정 여러 개"(동작별 권한은 목록에 없다) |
| 오늘 요약 · 아침 요약 — `iris today`, `iris settings [--morning-brief on\|off] [--morning-brief-time HH:MM] ...` | 오늘 일정 · 기한 된 할 일 · 안 읽은 메일을 모아 보이고, 켜면 아침에 알린다 | 3.7 cron 예약 작업(목록에는 `guides/daily-briefing-bot.md`의 제목만 있다) |
| 일정 충돌 알림 — `iris settings [--calendar-conflicts on\|off]` | 동기화 뒤 앞으로 7일의 새 일정 충돌을 알리고 일정 화면에 보인다 | 없음 |
| 메일 "할 일로" 제안 — `iris mail todo <id>`, `iris mail accept <id> \| dismiss <id>`, `iris settings [--mail-todo-suggest on\|off] [--mail-todo-agent on\|off]` | 새 메일에서 할 일 후보를 제안하고, 받아들이면 메일과 연결된 할 일을 만든다 | 없음 |
| 에이전트 일정 쓰기 기록 — `iris calendar agent-writes [--all]` | 에이전트가 한 일정 쓰기의 누가 · 어느 대화에서 · 무엇을 · 결과 | 없음 |
| 큐 작업의 검증 · 리뷰 · 반영 — `iris project add ... [--verify <명령>]... [--merge auto\|approval\|none] [--reviewer <리뷰어>] [--max-attempts N] [--max-review-rounds N]`, 웹 "작업" | 작업자가 고친 것을 검증 명령 → 다른 프로필의 리뷰 → 반영(자동 · 승인 · 안 함)으로 넘긴다 | 3.8 "Kanban 보드 · 작업 모델"(`review` 상태), 2절 `/review` |
| 보호 경로 — `[--protect <glob>]...` | 그 경로나 작업 기준 문서를 바꾼 작업은 반영 전에 사람이 승인한다(승인은 파일 내용마다 기억, `src/engine/engine.ts`) | 3.2 "위험 명령 승인 모드"(명령을 기준으로 묻는다) |
| 작업 기준 문서 — `[--rules-file <경로>]` | 기준 브랜치의 기준 문서를 작업 · 검토 지시문에 싣는다 | 2절 `/init`이 만드는 `AGENTS.md`(컨텍스트 파일) |
| 멈춤 감독 — `[--supervisor <프로필>\|none] [--supervisor-auto off\|fix] [--supervisor-max N]` | 작업에 묶인 확인 요청에 다른 프로필이 의견을 붙이고, fix면 "고칠 일"을 작업에 N번까지 돌려보낸다 | 없음 |
| 나누기 · 이어 올리기 — `[--split off\|auto]`, `iris task ready <id> ... [--then-briefs <glob>]`, `iris task after <id> <앞 작업>[,<앞 작업>…]` | 큰 작업을 지시서 여러 개로 나눠 차례로 올리고, 앞 작업이 끝나야 다음이 시작한다 | 3.8 "Kanban 보드 · 작업 모델"의 부모 → 자식 링크 |
| 예정 작업과 결정 필요 — `iris task add --project <프로젝트> "<제목>" --planned [--note <글>\|@파일] [--needs-decision "<물음>"]`, `iris task edit`, `iris task done` | 제목 · 메모만 올려 두고(엔진은 돌리지 않음) 정할 것을 확인함에 올린다 | 3.8 "Kanban 보드 · 작업 모델"의 `triage` 상태 |
| 리뷰 권고 모음 — `iris task advice [--project <p>] [--all] \| advice done\|drop\|open <권고 id>` | 반영된 작업의 리뷰 권고를 모아 다음 작업 지시에 참고로 싣는다 | 없음 |
| 확인함 몫 · 대신 처리 — `iris settings [--inbox-owner <종류>=user\|agent\|default[,...]]`, `iris inbox resolve <id> <선택> [... --on-behalf "<사용자 말>"]`, 웹 "확인함" | 요청마다 사용자 몫 · 에이전트 몫을 나누고, 사용자 몫은 사용자나 사용자 말 원문을 붙인 대신 처리로만 닫는다 | 3.2 "공유 채팅의 승인자 지정"(`approvals.approvers`) |
| 에이전트 이름표 — `--as agent (또는 환경 변수 IRIS_ACTOR=agent)` | CLI로 Iris를 부리는 AI가 남긴 글 · 처리를 사용자 결정과 갈라 작업자에게 "에이전트 의견"으로 싣는다 | 없음 |
| 오래 선 요청 알림 — `[--stale-inbox-min N]` | 작업에 묶인 결정 · 에이전트 몫이 N분(기본 30) 넘게 서 있으면 알린다 | 없음 |
| 교훈 가드 후보 — `[--guard-min-tasks N]`, `iris lesson ...` | 교훈이 실렸는데도 되풀이된 실패가 여러 작업 · 대화에 걸치면 가드 후보를 확인함에 올린다 | 3.3 "백그라운드 자기개선 검토"(턴 뒤 기억 · 스킬 저장) |
| 계정 단가 · 하루 예산 — `단가·예산(account add/set): [--price-in <$/100만 토큰>] [--price-out <$>] [--daily-tokens <토큰>] [--daily-budget <$>]` | 계정마다 토큰 단가와 하루 토큰 · 비용 예산을 둔다 | 3.15 "유료 도구 비용 · 지출 한도"(MCP 도구 비용) |
| 자동 상호 검토 — `상호 검토: [--description "<다른 에이전트에게 보일 한 줄 소개>"] [--reviewer <검토 프로필>] [--auto-review on\|off]` | 대화에서 파일이 바뀌면 검토 프로필이 한 번 자동으로 검토한다(`src/agent/loop.ts`) | 2절 `/review`(사용자가 부르는 독립 검토) |
| 큐 작업 경로 숨기기 — `[--hide <경로>]...` | 큐 작업의 작업자 · 리뷰어가 정한 경로를 읽지 못하게 한다(macOS 샌드박스, `src/engine/sandbox.ts`) | 3.13 "Docker 백엔드 옵션 · 강화"(컨테이너 격리) |
| 체험 — `iris demo` | 임시 저장소와 가짜 작업자로 전체 흐름을 바로 체험 | 없음 |

표 23줄 · 그 가운데 Hermes에서 가장 가까운 것이 "없음"인 줄 8
