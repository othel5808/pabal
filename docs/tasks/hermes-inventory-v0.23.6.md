# Hermes Agent v0.23.6 — 명령 · 기능 목록

- **대상**: NousResearch/hermes-agent `v0.23.6`(최신 릴리스, 2026-12-02 게시, 릴리스 노트의 날짜는 2026-12-01, 태그 커밋 `a6d60eda2aa6`).
- **쓴 자료**
  - v0.23.6 태그의 문서 트리 `website/docs`(스킬별 페이지를 뺀 260개 파일)를 GitHub API로 읽음. 명령 표(1 · 2절)는 `reference/cli-commands.md`, `reference/slash-commands.md`, `reference/tools-reference.md`, `reference/toolsets-reference.md`를 기준으로 함.
  - 릴리스 노트: v0.19.1(2026-07-30)부터 v0.23.6까지 정식 릴리스 30개. canary(사전 릴리스)는 쓰지 않음.
  - 로컬 `~/.hermes/hermes-agent/website/docs`(v0.19.0 기준)는 "더해진 버전"을 가릴 때 대조용으로만 읽음.
- **로컬 문서와의 거리**: 로컬 체크아웃은 `pyproject.toml`이 0.19.0이고 upstream과 갈라진 지점이 2026-07-27이다(v0.19.0 = 릴리스 태그 `v2026.7.20`). 스킬 페이지를 뺀 문서 260개 가운데 내용이 같은 것은 11개뿐(187개 바뀜, 62개 새로 생김)이라, 이 목록은 로컬 문서가 아니라 v0.23.6 문서로 썼다.
- **표 읽는 법**: 출처는 `website/docs` 아래 경로 또는 릴리스 태그. "더해진 버전"이 비어 있으면 v0.19.0 문서에도 있는 것. 값은 그 기능의 대표 식별자가 v0.19.0 문서에 없을 때 릴리스 노트에서 처음 보이는 판이며(글자 일치로 찾은 것이라 근사치), 노트에서 못 찾으면 `v0.19.0 뒤(판 미확인)`.
- **분량**: 요청한 300–500줄보다 길다(빠짐없이 싣는 쪽을 택함). 줄이려면 3절의 플랫폼 · 공급자 표부터 묶으면 된다.

## 목차(줄 번호 — 필요한 절만 읽을 때)

- v0.19.0 뒤에 더해진 것(릴리스 노트 기준 요약) — 38줄
- 1. CLI 명령 — 58줄
- 2. 슬래시 명령 — 141줄
- 3. 기능 — 249줄
  - 3.1 대화 · 실행 방식 — 253줄
  - 3.2 승인 · 보안 — 290줄
  - 3.3 기억 · 학습 — 331줄
  - 3.4 스킬 — 346줄
  - 3.5 도구 · 도구 묶음 — 364줄
  - 3.6 위임 · 하위 에이전트 — 405줄
  - 3.7 예약 · 자동화 — 423줄
  - 3.8 작업 관리(kanban) — 442줄
  - 3.9 메신저 · 게이트웨이 — 456줄
  - 3.10 음성 · 미디어 — 572줄
  - 3.11 브라우저 · 컴퓨터 사용 · 웹 검색 — 612줄
  - 3.12 모델 · 공급자 · 계정 — 647줄
  - 3.13 프로필 · 설정 — 726줄
  - 3.14 화면(TUI · 웹 · 대시보드 · 데스크톱) — 793줄
  - 3.15 연동(MCP · ACP · IDE · API 서버) — 832줄
  - 3.16 운영(로그 · 백업 · 업데이트 · 진단) — 889줄
  - 3.17 그 밖(플러그인 · 훅 · 배치 실행 · Tool Gateway) — 906줄
  - 3.18 없어졌거나 옮겨진 것(v0.23.6 문서 · 릴리스 노트가 밝힌 것) — 947줄
- 확인하지 못한 것 — 1033줄

## v0.19.0 뒤에 더해진 것(릴리스 노트 기준 요약)

| 판 (게시일) | 더해지거나 바뀐 것 |
|---|---|
| v0.20.0 (2026-08-03) | 스트리밍 음성 대화(말 끊기 가능), 호출어("Hey Hermes"), 모든 플랫폼의 음성 노트 받아쓰기, `grounded-citations` 스킬, 나가는 웹훅(서명된 수명 주기 이벤트), 데스크톱 artifacts · 플러그인 SDK · quick entry, A2A v1.0 플러그인, `!command` 셸 모드 · `/init`, 턴 도중 방향 수정, 압축 개편(턴별 micro-compaction, 도구 결과 가지치기), `hermes approvals suggest`, Buzz 플랫폼 |
| v0.20.1–v0.20.6 (08-13~08-27) | `/loop`(v0.20.2), `/worktree`(v0.20.3), `hermes worktree` 정리 명령(v0.20.5) 등 패치 묶음 |
| v0.21.0 (2026-08-31) | Bot Mode 기본 포함, `hermes peer`(머신 사이 봇 DM), cron이 기억을 읽고 쓰기 · `continuity=true`, 실행 중인 하위 에이전트 목록 · 조종 · 정지, 데스크톱 MCP 관리 화면, `Ctrl+P` 명령 팔레트, 에이전트가 데스크톱 내장 브라우저 조작, 새 공급자 6개(Meta Model API, CommandCode, Tencent TokenPlan, Nebius Token Factory 등), 지시 파일(AGENTS.md · 스킬 · 기억) 쓰기 승인 |
| v0.21.1–v0.21.7 (09-07~10-12) | 세션 저장소(state.db) 안정화(v0.21.2), 플러그인 카탈로그 · 자격 증명 볼트 · `browser_exec` · `/login`(v0.21.2 노트), 말하는 동안 실시간 받아쓰기(`stt.streaming`, v0.21.6), 업데이트가 태그된 안정판을 따름(v0.21.7) |
| v0.22.0 (2026-10-14) | 첫 실행 설정 채팅과 무료 체험 모델, Connectors(Linear · Notion 등 호스팅 앱), 로컬 모델 원클릭(llama.cpp), SemVer 안정판 채널, 서명된 데스크톱 패키지 · Microsoft Store · `hermes pm`, 플러그인 카탈로그 600개, 비밀번호 관리자(1Password · Bitwarden · 자체 볼트) 로그인, Bot Screen, 머신당 게이트웨이 · 백엔드 하나로 모든 프로필 서빙, 하위 에이전트 실시간 보기(F6 / Ctrl+T), 요금제를 아는 모델 선택기, 전면 다국어. 바뀐 것: Python 3.14, Windows는 MSIX만, `session_reset` idle/daily 폐지, `sessions.auto_prune` 기본 켜짐(90일), 기억 공급자 · Home Assistant · Spotify · Langfuse가 카탈로그 플러그인으로, `hermes sync` 제거 |
| v0.22.1–v0.22.7 (10-14~11-03) | 패치 묶음. `hermes webapp`(v0.22.6), 그룹 채팅 lead 라우팅 · cron이 그룹 채팅에 게시(v0.22.7) |
| v0.23.0 (2026-11-05) | Webapp(브라우저에서 데스크톱 작업 공간), 한 게이트웨이가 모든 세션을 소유(CLI · TUI · 데스크톱 · ACP · 봇 · cron이 클라이언트), 터미널 인라인 이미지, `/rewind`, 데스크톱의 다중 게이트웨이 동시 연결, 그룹 채팅 자동 라우팅, 플러그인 일괄 · 자동 업데이트(카탈로그 1,050개+), 유료 MCP 도구의 가격 표시 · 지출 한도, 위임 방식 플러그인화(`advanced-delegation`, `/delegation`), `hermes curator lock`, 실행 중인 cron 취소, `/model reset`, `/refine`, `/review`. 바뀐 것: 옛 `browser_*` 도구 10개 제거(`browser_exec`만), `hermes mcp serve` → `hermes mcp-serve`(플러그인), Camofox · agent importers · Singularity · GitHub Copilot 공급자가 플러그인으로, 내장 스킬 58 → 44(Office 스킬 통합) |
| v0.23.1 (11-10) | Esc 두 번 되감기, 데스크톱 없이 도는 그룹 채팅, `hermes gateway attach`, `hermes clipboard image`, 새 플러그인 API(`on_session_open` 등) |
| v0.23.2 (11-16) | 게이트웨이 재시작 · 충돌에도 남는 하위 에이전트(durable subagents), `hermes fallback check`, `hermes update --force`, cron 작업별 옵션(`wrap_response`, 실행마다 새 스레드) |
| v0.23.3 (11-20) | 프롬프트 캐시 수명 관리(`prompt_caching.cache_ttl` 기본 `auto`), 버린 도구 결과를 보관하는 압축, 질문 하나짜리 첫 실행 CLI 설정 |
| v0.23.4 (11-24) | `hermes gateway migrate --backends`, `hermes plugins config`, `hermes dashboard password`, `skills.index_desc_limit` |
| v0.23.5 (11-28) | 쉬는 채팅의 백그라운드 압축, `read_file` 음수 offset · 폴더 목록, OSC 7577 재개 프로토콜 |
| v0.23.6 (12-02) | Feishu/Lark · QQ Bot · DingTalk · Weixin이 코어에서 플러그인으로, ByteRover · RetainDB 기억 공급자 제거, 데스크톱 · 웹의 cron Inbox, `/loop --forever` · `--later`, `/mute`, 상태 막대와 `/usage`의 프롬프트 캐시 live/cold 표시, 슬래시 명령 통합(`/verbose` 하나로 등) |

(v0.23.1–v0.23.6 노트는 "자세한 정리는 v0.24.0에 싣는다"고 적고 요약 한 문단만 준다. 위 줄은 그 문단에서 옮긴 것이다.)

## 1. CLI 명령

`hermes [전역 옵션] <명령> [하위 명령/옵션]`. 출처 칸의 `CLI` = `reference/cli-commands.md`(v0.23.6). `★vX` = v0.19.0 로컬 CLI 참조에 없고 릴리스 노트 vX에 처음 보임, `★` = v0.19.0 참조에 없음(들어온 판 미확인).

| 명령 | 하는 일 | 주요 옵션 · 하위 명령 | 출처 |
|---|---|---|---|
| `hermes` (전역 옵션) | 인자 없이 실행하면 대화형 세션 시작 | `--version/-V`, `--profile/-p <name>`, `--resume/-r <id\|title\|latest>`, `--continue/-c [name]`, `--in <dir>`(★), `--worktree/-w`, `--yolo`, `--pass-session-id`, `--ignore-user-config`, `--ignore-rules`, `--tui`, `--cli`, `--dev` | CLI |
| `hermes chat` | 대화형 또는 단발 대화 | `-q/--query`, `--query-file PATH`(★), `--oneshot`(★), `-m/--model`, `-t/--toolsets`, `--provider`, `-s/--skills`, `-v`, `-Q/--quiet`, `--format stream-json`(★ JSONL 이벤트: system/text/tool_use/tool_result/result), `--image`, `--resume`/`--continue`, `--worktree`, `--checkpoints`, `--yolo`, `--safe-mode`, `--base-url`/`--api-key`, `--source <tag>`, `--max-turns N`. 단발 종료 코드 0/1/130(kanban 워커는 75) | CLI |
| `hermes -z <prompt>` | 스크립트용 단발: 최종 답만 stdout | `-m/--model`(`HERMES_INFERENCE_MODEL`), `--provider`, `--usage-file <path>`(★ 비용 · 토큰 JSON). 종료 코드 0/1/2/130 | CLI |
| `hermes-agent` | 옛 단일 질의 실행기(한 번 묻고 종료) | `--query`, `--model`, `--base-url`, `--max-turns`, `--enabled-toolsets`, `--disabled-toolsets`, `--list-tools`, `--save-trajectories` | CLI |
| `hermes model` | 기본 공급자 · 모델을 고르는 마법사(공급자 추가, API key, OAuth). 세션 밖에서 실행 | (대화형) | CLI |
| `hermes moa` | Mixture of Agents 프리셋 관리 | `list`, `configure [name]`, `delete <name>` | CLI |
| `hermes fallback` | 주 모델 실패 시 차례로 쓰는 대체 공급자 사슬 관리 | `list/ls`, `add`, `remove/rm`, `clear`, `check [--live] [--json]`(★v0.23.2) | CLI |
| `hermes gateway` | 메신저 게이트웨이(세션을 소유하는 상주 프로세스) 실행 · 관리 | `run`, `start`, `stop`, `restart`, `status`, `list`, `install`, `uninstall`, `setup`, `ensure [--json]`(★), `attach [--start] [--recover]`(★v0.23.1), `tickets (--probe\|--serve)`(★), `migrate [--dry-run] [--backends …]`(`--backends`는 ★v0.23.4), `migrate-legacy`, `enroll`(relay 등록, 실험). 옵션 `--all`, `-y/--yes`, `--detach`, `--no-supervise`, `--external-supervisor` | CLI |
| `hermes proxy` | OAuth 구독 자격을 붙여 주는 로컬 OpenAI 호환 프록시 | `start [--provider nous\|xai] [--host] [--port 8645]`, `status`, `providers` | CLI |
| `hermes egress` | 원격 터미널 샌드박스용 자격 주입 방화벽(iron-proxy). 기본 꺼짐 | `install [--force]`, `setup [--tunnel-port N] [--from-bitwarden\|--no-bitwarden] [--rotate-tokens]`, `start`, `status` | CLI |
| `hermes lsp` | LSP(언어 서버 진단) 관리 | `status`, `list [--installed-only]`, `install <id>`, `install-all`, `restart`, `which <id>` | CLI |
| `hermes setup` | 설정 마법사(전체 또는 부분) | `[model\|tts\|terminal\|gateway\|tools\|agent]`, `--quick`, `--non-interactive`, `--reset`, `--reconfigure`, `--portal` | CLI |
| `hermes portal` | Nous Portal 로그인 상태 · Tool Gateway 경로 · 구독 페이지 | `status`(기본), `open`, `tools` | CLI |
| `hermes whatsapp` | WhatsApp(Baileys) 브리지 설정 · QR 페어링 | (대화형) | CLI |
| `hermes whatsapp-cloud` | Meta WhatsApp Business Cloud API 어댑터 설정 | (마법사) | CLI |
| `hermes slack` | Slack 앱 매니페스트 생성(모든 명령을 네이티브 슬래시로) | `manifest [--write [PATH]] [--name] [--description] [--long-description(-file)] [--slashes-only]` | CLI |
| `hermes auth` | 자격 증명 풀 관리 · OAuth 로그인(Codex/Nous/Anthropic 등) | `list [provider]`, `add <provider> [--api-key\|--type oauth\|--browser] [--priority N]`, `remove <provider> <n>`, `priority`, `reset`, `status`, `logout` | CLI |
| `hermes login` / `logout` | 없어짐(deprecated) — `hermes auth` 사용 | — | CLI |
| `hermes send` | 에이전트 없이 메신저로 한 번 보내기(스크립트 · CI용) | `-t/--to <platform[:chat_id[:thread_id]]\|platform:#channel>`, `-f/--file`, `-s/--subject`, `-l/--list [platform]`, `-q`, `--json`; 본문에 `MEDIA:<path>`, `[[as_document]]` | CLI |
| `hermes peer` | 다른 머신의 Hermes 게이트웨이를 peer로 등록하고 그 에이전트의 Bot Chat에 DM | `add <name> --url --key [--note]`, `list`, `dm <peer>[/<agent>] "…" [--json]`, `run … --idempotency-key`, `status <run_id>`, `stop <run_id>`, `remove` | CLI (★v0.21.0) |
| `hermes secrets` | 외부 비밀 저장소(Bitwarden Secrets Manager)에서 API key를 시작 시 가져오기 | `bitwarden\|bw` → `setup`, `status`, `token`, `sync [--apply]`, `install [--force]`, `disable` | CLI |
| `hermes migrate` | 다른 에이전트 설정 가져오기, 또는 퇴역 모델 · 옛 설정 고쳐 쓰기 | 인자 없음(감지), `openclaw\|claude-code\|codex\|cursor\|grok-bot\|openbot`, `xai`, `relay`; `--apply`, `--no-backup` | CLI |
| `hermes codex-runtime` | Codex app-server 런타임용 `~/.codex/config.toml` 이전(`/model --runtime`의 비대화형) | `migrate [--dry-run] [--json]` | CLI (★) |
| `hermes status` | 모델 · 공급자 · 게이트웨이 · 플랫폼 · 예약 작업 요약 | `--full`(`--all`), `--deep` | CLI |
| `hermes usage` | 세션 없이 계정 한도(Codex 5시간/주간, Anthropic OAuth, OpenRouter 크레딧) 보기 | `--provider NAME`, `--json` | CLI (★v0.22.0) |
| `hermes cron` | 예약 작업 관리 · 스케줄러 점검 | `list`, `create/add [--skill …] [--reasoning-effort …]`, `edit [--clear-skills\|--add-skill\|--remove-skill]`, `pause`, `resume`, `run`, `remove`, `status`, `runs`, `incidents`(★), `doctor`, `tick`, `cancel <job>`(★v0.23.0, `user-guide/features/cron.md`) | CLI |
| `hermes pause` / `hermes resume` | 전역 비상 정지: 새 cron · kanban 배정 · 게이트웨이 턴(CLI/TUI/데스크톱 포함)을 재개 전까지 보류. 진행 중인 턴은 끝까지 감 | (reason 인자) | CLI (★) |
| `hermes kanban` | 여러 프로필이 함께 쓰는 작업 보드 | `--board <slug>`; `init`, `boards list\|create\|switch\|show\|rename\|rm`, `create "<title>" [--body --assignee --parent --workspace scratch\|worktree\|dir:<path> --project]`, `list`, `show`, `assign`, `link`/`unlink`, `claim`, `comment`, `complete`, `block`, `request-review`(★), `request-changes`(★), `reopen-review`(★), `schedule`, `unblock`, `archive`, `tail`, `dispatch [--dry-run --max N]`, `context`, `specify [--all]`, `decompose [--all]`, `gc`; `daemon`은 deprecated(`user-guide/features/kanban.md`) | CLI |
| `hermes project` | 여러 폴더를 묶는 이름 있는 작업 공간(프로젝트). kanban 작업의 worktree · 브랜치 기준 | `create`, `list/ls`, `show`, `add-folder`, `remove-folder`, `rename`, `set-primary`, `use`, `archive`, `restore`, `bind-board` | CLI |
| `hermes webhook` | 이벤트로 에이전트를 깨우는 동적 웹훅 구독 관리 | `subscribe/add <name> [--prompt --events --description --skills --deliver --deliver-chat-id --secret --signature generic\|github\|gitlab\|linear --deliver-only --mirror-to-session --script --route-profile]`, `list/ls`, `remove/rm`, `test` | CLI |
| `hermes hooks` | `config.yaml`의 셸 훅 점검 · 동의 목록 관리 | `list/ls`, `test <event>`, `revoke/remove/rm`, `doctor` | CLI |
| `hermes doctor` | 설정 · 의존성 진단(문제 남으면 종료 코드 1) | `--fix` | CLI |
| `hermes security audit` | venv · 플러그인 요구사항 · 고정된 MCP 서버의 공급망 취약점 점검(OSV.dev) | `--json`, `--fail-on <low\|moderate\|high\|critical>`, `--skip-venv`, `--skip-plugins`, `--skip-mcp` | CLI |
| `hermes approvals` | 승인 이력을 훑어 허용 목록 제안 | `suggest [--json] [--apply]` | CLI, `user-guide/security.md` (★v0.20.0) |
| `hermes dump` | 지원 요청용 설정 요약(붙여 넣기용 평문) | `--show-keys` | CLI |
| `hermes prompt-size` | 시스템 프롬프트 + 도구 스키마의 바이트 내역(오프라인) | `--platform <name>`, `--json` | CLI |
| `hermes debug` | 디버그 보고 올리기 | `share [--lines N] [--expire days] [--nous] [--local] [--no-redact] [--yes]` | CLI |
| `hermes backup` | Hermes 홈을 zip으로 백업 | `-o/--output`, `-q/--quick`, `-l/--label`, `-k/--keep N` | CLI |
| `hermes import` | 백업 zip 복원 | `<zipfile>`, `-f/--force`, `--keep-host`(★), `--messaging-off` | CLI |
| `hermes snapshot` | 상태 스냅샷 목록 등(참조 문서에는 `hermes snapshot list` 한 줄만 나옴) | `list` | CLI(import 절) — 세부 미확인 |
| `hermes checkpoints` | `/rollback`이 쓰는 그림자 저장소 점검 · 정리 | `status`(기본)/`list [--limit N]`, `prune [--retention-days N] [--max-size-mb N] [--keep-orphans]`, `clear [-f]`, `clear-legacy [-f]` | CLI |
| `hermes logs` | 로그 보기 · 따라가기 · 걸러 내기 | `[agent\|errors\|gateway\|gui\|desktop\|mcp\|update\|handoff\|list]`, `-n`, `-f`, `--level`, `--session`, `--since`, `--component` | CLI |
| `hermes config` | 설정 보기 · 고치기 | `show`, `edit`, `get <key> [--json] [--raw]`, `set <key> <value> [--force]`, `unset <key>`, `path`, `env-path`, `check`, `migrate` | CLI |
| `hermes skin` | 표시 스킨 목록 · 전환 · 조정 | (참조 문서에 하위 명령 표 없음) | CLI (★) |
| `hermes console` | "safe Hermes command console" 열기 | (참조 문서에 설명 한 줄뿐) | CLI (★) — 세부 미확인 |
| `hermes pairing` | 메신저 페어링 코드 승인 · 취소 | `list`, `approve <platform> <code>`, `revoke <platform> <user-id>`, `clear-pending` | CLI |
| `hermes skills` | 스킬 찾기 · 설치 · 게시 · 점검 | `browse`, `search`, `install`, `inspect`, `list`, `check`, `update`, `audit`, `uninstall`, `reset [--restore]`, `opt-out`, `opt-in [--sync]`, `publish`, `snapshot`, `tap`, `config` | CLI |
| `hermes bundles` | 여러 스킬을 `/<name>` 하나로 묶기 | `list`, `show <name>`, `create <name> [--skill … --description --instruction --force]`, `delete`, `reload` | CLI |
| `hermes curator` | 에이전트가 만든 스킬의 백그라운드 정리 | `status`, `run [--background\|--dry-run]`, `backup`, `rollback [--list\|--id <ts>\|-y]`, `pause`, `resume`, `pin`/`unpin <skill>`, `restore`, `archive`, `prune`, `list-archived`; `lock`(★v0.23.0, `user-guide/features/curator.md`) | CLI |
| `hermes journey` (별칭 `learning`, `memory-graph`) | 배운 스킬 · 기억의 타임라인 | `list`, `edit`, `delete` | CLI (★) |
| `hermes memory` | 외부 기억 공급자 플러그인 설정 | `setup`, `status`, `off`; 공급자별 명령(예: `hermes honcho …`)은 플러그인이 등록 | CLI |
| `hermes acp` | 편집기 연동용 ACP stdio 서버로 실행 | (별도 진입점 `hermes-acp`, `python -m acp_adapter`) | CLI |
| `hermes mcp` | MCP 서버 설정 관리 | (없음)/`picker`, `catalog`, `install <name>`, `add <name> [--url\|--command] [--auth oauth\|header] [--args …]`, `remove/rm`, `list/ls`, `test`, `configure/config`, `login` | CLI |
| `hermes mcp-serve` | Hermes 자체를 MCP 서버로 실행(`mcp-serve` 플러그인 설치 뒤). 옛 `hermes mcp serve` | — | CLI, 릴리스 v0.23.0 |
| `hermes connectors` | Nous tool gateway를 거치는 호스팅 커넥터 계정(Gmail 등) 관리 | `list`, `accounts [app] [--all]`, `connect <app> [--alias] [--reconnect [--force]]`, `rename`, `disconnect <app> [--alias] [--yes]` | CLI (★v0.22.0) |
| `hermes plugins` | 플러그인 관리(일반 · 기억 공급자 · 컨텍스트 엔진) | (없음: 대화형), `install <id> [--force] [--ref SHA] [--allow-removed]`, `search [term] [--json]`, `update [name] [--yes]`, `remove/rm/uninstall`, `enable`, `disable`, `config <name>`(★v0.23.4), `list/ls`, `idle-tasks [--pause\|--resume]`(★), `doctor [--ci]`, `pack install\|export\|show`(★v0.23.0) | CLI |
| `hermes tools` | 플랫폼별로 켤 도구 설정(대화형) | `--summary` | CLI |
| `hermes computer-use` | Computer Use(cua-driver) 백엔드 설치 · 점검 | `install [--upgrade]`, `status`, `doctor [--include --skip --json]`, `permissions status [--json]`, `permissions grant` | CLI |
| `hermes clipboard image` | 이 머신 클립보드의 이미지를 파일로 저장 | `--out PATH`, `--json` (종료 코드 0/1/3/4) | CLI (★v0.23.1) |
| `hermes pets` | petdex 애니메이션 펫 관리 | `list`, `install`, `select`, `show`, `off`, `scale`, `remove`, `doctor` | CLI |
| `hermes sessions` | 세션 탐색 · 내보내기 · 정리 · 복구 | (없음)/`browse`, `list`, `export <out> [--session-id]`, `delete`, `prune`(필터: `--older-than` 등), `archive`, `stats`, `rename`, `optimize`, `optimize-storage`, `repair`, `repair-routing`, `repair-prompts`, `refresh-prompts`, `repair-profiles`, `recover`, `retitle-skills` (`optimize-storage` 이하 대부분 ★) | CLI |
| `hermes insights` | 토큰 · 비용 · 활동 분석 | `--days N`, `--source <platform>` | CLI |
| `hermes import-agent` | OpenClaw · Claude Code · Codex CLI · Cursor 설정 가져오기(`agent-importers` 플러그인) | `[openclaw\|claude-code\|codex\|cursor]`, `--dry-run`, `--preset full\|user-data`, `--overwrite`, `--migrate-secrets`, `--no-backup`, `--source`, `--workspace-target`, `--skill-conflict`, `--yes` | CLI |
| `hermes claw` | OpenClaw 이전(같은 플러그인) | `migrate`(= `import-agent openclaw`), `cleanup [--source --dry-run --yes]` | CLI |
| `hermes dashboard` | 웹 대시보드 실행(설정 · API key · 세션 관리) | `--port 9119`, `--host`, `--no-open`, `--insecure`(효과 없음), `--skip-build`, `--isolated`, `--stop`, `--status`; `password [--username] [--password-stdin]`(★v0.23.4), `register [--name --redirect-uri --portal-url]` | CLI |
| `hermes serve` | 헤드리스 백엔드 서버(JSON-RPC/WebSocket; 데스크톱 · 원격 클라이언트용) | (옵션은 dashboard와 같은 서버) | CLI |
| `hermes webapp` | 게이트웨이가 서빙하는 데스크톱 작업 공간을 브라우저로 열기 | `--no-open`, `--skip-build`, `--force-build`, `--build-only`, `--status`, `--sign-out`; `webapp.enabled: true` 필요 | CLI (★v0.22.6) |
| `hermes desktop` (별칭 `gui`) | Electron 데스크톱 앱 빌드 · 실행 | `--cwd <path>` | CLI, `user-guide/desktop.md` |
| `hermes profile` | 프로필(격리된 Hermes 인스턴스) 관리 | `list`, `use`, `create <name> [--clone\|--clone-all\|--clone-from] [--no-alias] [--isolated-auth] [--no-credentials]`, `delete [-y]`, `show`, `alias [--remove] [--name]`, `rename`, `export [-o]`, `import [--name]`, `install <source>`, `update <name> [--force-config]`, `info` | CLI, `reference/profile-commands.md` |
| `hermes worktree` | `-w`로 만든 git worktree 점검 · 정리 · 복원 | `list [--json]`, `prune [--dry-run --older-than --trees-only --branches-only]`, `restore <name>` | `user-guide/cli.md` (★v0.20.5) |
| `hermes vault` | 자격 증명 볼트(로그인 · 카드 · 주소) 관리 | `list`, `add`, `rm`, `key`, `sources [--disable <manager>]` | `user-guide/features/credential-vault.md` (★v0.21.2) |
| `hermes completion` | 셸 자동 완성 스크립트 출력 | `bash\|zsh\|fish` | CLI |
| `hermes pm` | 고정된 도구 · Python 의존성 환경 관리(앱 자체 업데이트는 아님) | `doctor`, `status`, `repair`, `install [chromium]` | CLI, `reference/package-management.md` (★v0.22.0) |
| `hermes update` | 최신 안정판(또는 고른 채널)으로 업데이트 | `--check`, `--plan`(★), `--backup`, `--no-backup`, `--yes/-y`, `--force`(★v0.23.2), `--set-channel stable\|main`(★, 안정판 채널은 v0.21.7 노트), `--channel`, `--branch`, `--install-id`, `--gateway`(내부용) | CLI |
| `hermes uninstall` | Hermes 제거 | `--full`, `--gui`, `--data`, `--dry-run`, `--yes` | CLI |
| 플러그인이 더하는 명령 | 플러그인 설치 시 생기는 명령 | `hermes honcho …`(setup · sync · status · peers 등), `hermes spotify login\|logout\|status`, `hermes photon setup\|install-sidecar\|status\|telemetry`, `hermes teams-pipeline …`, `hermes meet …` | 각 기능 문서(`features/honcho.md`, `features/spotify.md`, `messaging/photon.md`, `messaging/teams-meetings.md`, `features/built-in-plugins.md`) |

## 2. 슬래시 명령

세션 안에서 치는 명령. 출처 칸의 `SL` = `reference/slash-commands.md`(v0.23.6). "어디서" 칸: `CLI` = 대화형 CLI(classic/TUI), `메신저` = 게이트웨이 채팅. 문서의 Notes 절 구분을 따랐고, 두 표에 모두 있으면 `CLI · 메신저`. `★vX` = v0.19.0 참조 표에 없고 릴리스 노트 vX에 처음 보임, `★` = v0.19.0 표에 없음(판 미확인).
메신저에서는 관리자/일반 사용자 두 단계로 명령을 나눌 수 있다(`allow_admin_from`, `user_allowed_commands`; 항상 허용: `/help`, `/whoami`). TUI · 데스크톱은 자기가 실행할 수 있는 명령만 보여 준다.

| 명령 | 하는 일 | 어디서 | 출처 |
|---|---|---|---|
| `/new [name]` (별칭 `/reset`) | 새 세션 시작(새 ID · 빈 기록). 메신저는 확인을 묻고 `now`/`--yes`로 건너뜀 | CLI · 메신저 | SL |
| `/clear` | 화면을 지우고 새 세션 | CLI만 | SL |
| `/history` | 대화 기록 보기 | CLI만 | SL |
| `/save <json\|md\|html> [filename] [redact]` | 현재 세션을 JSON · Markdown · HTML로 내보내기(메신저는 파일로 전송). `redact`는 비밀 값 가림 | CLI · 메신저 | SL |
| `/prompt` (별칭 `/compose`) | 다음 프롬프트를 `$EDITOR`에서 작성 | CLI만 | SL |
| `/retry` | 마지막 메시지 다시 보내기 | CLI · 메신저 | SL |
| `/undo` | 마지막 주고받기 한 쌍 지우기 | CLI · 메신저 | SL |
| `/rewind [N \| fork N]` | 되감기: 이전 메시지를 골라 고쳐 다시 보내거나 그 지점에서 새 세션으로 분기. `Esc` 두 번과 같음. 원래 세션은 그대로 | CLI(classic · TUI) | SL (★v0.23.0) |
| `/title [name]` | 세션 제목 설정 · 보기 | CLI · 메신저 | SL |
| `/compress [here [N] \| focus topic]` | 수동 컨텍스트 압축. `here N`은 최근 N개 주고받기만 원문 유지 | CLI · 메신저 | SL |
| `/rollback [number]` | 파일 시스템 체크포인트 목록 · 복원 | CLI · 메신저 | SL |
| `/diff [staged\|all\|session] [--stat] [path…]` | 작업 폴더의 git 변경 보기. `session`은 Hermes가 바꾼 누적분 | CLI · 메신저 | SL |
| `/backup [snapshot\|export\|import]` | 상태 스냅샷(`snapshot create\|restore <id>\|prune`)과 프로필 보관 파일(`export [profile] [-o]`, `import <archive> [--name]`). 옛 `/snapshot` `/export` `/import` | CLI만 | SL (★ 통합 명령) |
| `/stop` | 진행 중인 턴을 끊고 이 세션의 백그라운드 프로세스 · 하위 에이전트 종료 | CLI · 메신저 | SL |
| `/pause [reason \| off]` | 전역 비상 정지(`hermes pause`의 세션 안 형태). 새 cron · kanban · 게이트웨이 턴 보류 | CLI · 메신저 | SL (★) |
| `/discard [admission_id]` | 게이트웨이 재시작으로 잃은 턴을 다시 돌리지 않고 버려, 대기 중인 프롬프트가 진행되게 함 | CLI(`<admission_id>`) · 메신저(인자 없이) | SL (★) |
| `/queue <prompt>` (별칭 `/q`) | 다음 턴으로 프롬프트 대기(끊지 않음). CLI는 `list`, `edit N <prompt>`, `rm N`, `move A B`, `clear`, `add <prompt>` 지원 | CLI · 메신저 | SL |
| `/steer <prompt>` | 다음 도구 호출 뒤에 끼워 넣는 중간 지시(끊지 않음, 새 턴 아님) | CLI · 메신저 | SL |
| `/goal <text>` | 지속 목표: 턴마다 판정 모델이 완료 여부를 보고 미완이면 자동 계속(기본 예산 20턴, `goals.max_turns`). 하위: `status`, `pause`, `resume`, `clear`, `add <criterion>`, `subgoals`, `remove <N\|all>` | CLI · 메신저 | SL |
| `/loop [interval] <prompt> [--times N] [--forever] [--later] [--until <cond>]` | 이 세션에서 프롬프트(또는 슬래시 명령)를 주기적으로 다시 실행(간격 없으면 자율 속도, 기본 상한 100회 `loops.max_ticks`). 하위: `status`, `pause`, `resume`, `stop`. 옛 `/heartbeat`, `/proactive` 흡수 | CLI · 메신저 | SL (★v0.20.2; `--forever`/`--later`는 v0.23.6) |
| `/refine [focus]` | 기억 · 스킬 자기 개선 검토를 지금 실행 | CLI · 메신저 | SL (★v0.23.0) |
| `/review [instructions]` | 방금 다룬 작업(PR · 코드 · 문서)을 독립 검토 하위 에이전트에게 맡김. 결과는 대화로 돌아옴 | CLI · 메신저 | SL (★v0.23.0) |
| `/moa <prompt>` | 기본 Mixture of Agents 프리셋으로 한 번 실행 뒤 원래 모델 복귀 | CLI · 메신저 | SL |
| `/resume [all] [full] [search <q> \| number\|name\|id]` | 이전 대화로 돌아가기. 옛 `/sessions` `/session` `/switch` 흡수 | CLI · 메신저(TUI는 세션 전환 오버레이) | SL |
| `/redraw` | 화면 전체 다시 그리기 | CLI만 | SL |
| `/status` | 세션 정보(모델 · 프로필 · ID · 토큰 등)와 세션 요약. egress 프록시 상태 포함 | CLI · 메신저 | SL |
| `/context [all]` (별칭 `/ctx`) | 컨텍스트 창 사용 내역(범주별). 프롬프트 캐시 유효 시각 표시 | CLI · 메신저 | SL |
| `/agents` (별칭 `/tasks`) | 이 세션의 활성 에이전트 · 실행 중 작업 | CLI · 메신저 | SL |
| `/bg <prompt>` | 별도 백그라운드 세션에서 프롬프트 실행, 끝나면 결과 전달 | CLI · 메신저 | SL |
| `/btw <question>` | 진행 중인 대화를 끊지 않고 그 대화에 대한 곁가지 질문(읽기 전용 스냅샷으로 답) | CLI · 메신저 | SL |
| `/branch [--here] [name]` (별칭 `/fork`) | 세션을 독립 사본으로 분기. Discord · Telegram · Slack · Matrix는 새 형제 스레드로 | CLI · 메신저 | SL |
| `/worktree [new [name]\|list]` | 세션 도중 격리 git worktree 확인 · 생성 | classic CLI만 | SL (★v0.20.3) |
| `/handoff <platform>` | 현재 세션을 메신저 플랫폼으로 넘김 | classic CLI만 | SL |
| `/journey [list\|delete <id>\|edit <id>]` (별칭 `/learning`, `/memory-graph`) | 배운 스킬 · 기억 타임라인 | CLI만(TUI 오버레이 · 데스크톱 Star Map) | SL (★) |
| `/config` | 현재 설정 보기 | CLI만 | SL |
| `/model [model \| provider:model \| custom:name:model \| @preset/<slug>]` | 모델 보기 · 전환(기본 세션 한정). 플래그 `--global`(저장), `--session`, `--once`(다음 턴만), `--refresh`, `--provider <name>`, `--reasoning <level>`, `--runtime [auto\|codex_app_server\|on\|off]`; 사용자 별칭 지원. `/model reset`(릴리스 v0.23.0)으로 기본 모델 복귀 | CLI · 메신저 | SL |
| `/personality [name]` | 성격 오버레이 설정(`none`으로 해제) | CLI · 메신저 | SL |
| `/verbose [off\|new\|all\|verbose\|log]` | 도구 진행 표시 수준. `/verbose focus`, `details`, `density` 포함. 메신저는 `display.tool_progress_command: true`일 때만 | CLI(기본) · 메신저(설정 시) | SL |
| `/fast [normal\|fast\|auto\|cold\|status]` | Fast mode(OpenAI Priority Processing / Anthropic Fast Mode) | CLI · 메신저 | SL |
| `/reasoning [level\|show\|hide\|full\|clamp] [--global]` | 추론 강도(`none`~`ultra`)와 표시 방식 | CLI · 메신저 | SL |
| `/skin` | 스킨 · 테마 보기 · 바꾸기 | CLI만 | SL |
| `/statusbar` (별칭 `/sb`) | 상태 막대 켜고 끄기. `battery`, `indicator` 하위 | CLI만 | SL |
| `/voice [on\|off\|tts\|status]` (+ `join\|channel\|leave`) | 음성 모드 · 음성 답변. `join/channel/leave`는 Discord 음성 채널 | CLI · 메신저 | SL |
| `/yolo` | YOLO 모드 토글(위험 명령 승인 생략) | CLI · 메신저 | SL |
| `/approvals [manual\|smart\|off]` | 위험 명령 승인 모드 보기 · 설정(저장됨) | CLI · 메신저 | SL (★) |
| `/footer [on\|off\|status]` | 최종 답 아래 런타임 정보(모델 · 컨텍스트 % · cwd) 표시 | CLI · 메신저 | SL |
| `/busy [queue\|steer\|interrupt\|status]` | 작업 중에 온 메시지 처리 방식 | CLI · 메신저 | SL |
| `/autoprune [on\|off\|later\|status]` | 끝난 옛 세션 자동 정리 여부(`sessions.auto_prune`) | CLI(메신저 표에는 없음) | SL (★) |
| `/timestamps [on\|off\|status]` | 메시지 · `/history`에 `[HH:MM]` 표시 | CLI만 | SL |
| `/wake [on\|off\|status]` | "Hey Hermes" 호출어 듣기 토글 | CLI만 | SL (★v0.21.0) |
| `/tools [list\|disable\|enable] [name…]` | 세션의 도구 켜고 끄기(끄면 세션 재설정) | CLI만 | SL |
| `/toolsets` | 도구 묶음 목록 | CLI만 | SL |
| `/browser [connect\|disconnect\|status]` | 실행 중인 Chromium 계열 브라우저에 CDP 연결(기본 `http://127.0.0.1:9222`) | CLI만 | SL |
| `/skills …` | 스킬 검색 · 설치 · 관리(CLI). 쓰기 승인 검토 `pending\|diff\|approve\|reject\|approval`은 메신저에서도 | CLI(검색 · 설치) · 메신저(승인 검토) | SL |
| `/memory [pending\|approve\|reject\|approval]` | 기억 쓰기 승인 대기분 검토 · 승인 게이트 토글 | CLI · 메신저 | SL |
| `/bundles` | 스킬 묶음 목록 | CLI · 메신저 | SL |
| `/learn <source>` | 폴더 · URL · 방금 한 작업 등에서 재사용 스킬을 뽑아 만듦 | CLI · 메신저 | SL |
| `/plan [task]` | 실행 없이 구현 계획을 `.hermes/plans/`에 Markdown으로 작성(옛 `plan` 스킬이 내장 명령으로) | CLI · 메신저 | SL (★ 내장화) |
| `/init [notes]` | 저장소를 훑어 `AGENTS.md` 생성 · 갱신 | CLI · 메신저 | SL |
| `/cron` | 예약 작업 관리(list, add/create, edit, pause, resume, run, remove) | CLI만 | SL |
| `/suggestions [accept\|dismiss N\|catalog\|clear]` (별칭 `/suggest`) | 제안된 자동화 검토 · 수락 | CLI · 메신저 | SL |
| `/blueprint [name] [slot=value …]` (별칭 `/bp`) | 블루프린트 템플릿으로 자동화(cron) 만들기 | CLI · 메신저 | SL |
| `/curator [status\|run\|pin\|archive]` | 스킬 백그라운드 정리 제어 | CLI · 메신저 | SL |
| `/kanban <action>` | 대화 안에서 kanban 보드 조작(`hermes kanban`과 같은 인자) | CLI · 메신저 | SL |
| `/connectors` | 커넥터 계정 목록(이름 바꾸기 · 추가 · 해제) | TUI만 | SL (★v0.22.0) |
| `/reload [mcp\|skills]` | 인자 없음: `.env` 다시 읽기(CLI만). `mcp`: MCP 서버 다시 읽기. `skills`: 스킬 폴더 다시 훑기 | CLI · 메신저(`mcp`, `skills`) | SL |
| `/plugins [update\|auto-update [on\|off]]` | 설치된 플러그인 상태, 일괄 업데이트, 자동 업데이트 설정 | CLI만 | SL |
| `/pet [list\|hatch <description>\|<slug>]` | petdex 마스코트 토글 · 입양 · 생성 | CLI만(`hatch`는 classic CLI) | SL |
| `/help [page \| text]` | 명령 도움말(범주별, 필터, 메신저는 쪽 단위) | CLI · 메신저 | SL |
| `/palette` | 퍼지 명령 팔레트(`Ctrl+P`) | classic CLI만 | SL (★v0.21.0) |
| `/version` | 버전 · 빌드 · 환경 정보 | CLI · 메신저 | SL |
| `/whoami` | 내 슬래시 명령 권한 수준(admin/user) | CLI · 메신저 | SL (★) |
| `/usage` | 토큰 · 비용 · 세션 시간, 공급자 계정 한도(잔여 할당 · 크레딧) | CLI · 메신저 | SL |
| `/billing [topup\|upgrade]` | Nous 잔액 · 요금제(포털로 연결). 옛 `/topup` `/subscription` `/upgrade` | CLI · 메신저 | SL |
| `/login` | Nous 계정 로그인(메신저는 페어링된 DM에서만) | CLI · 메신저 | SL (★v0.21.2) |
| `/insights [days]` | 사용 분석(기본 최근 30일) | CLI · 메신저 | SL |
| `/update` | Hermes 업데이트 | CLI · 메신저 | SL |
| `/platforms [list\|pause <name>\|resume <name>]` | 메신저 어댑터 상태, 실패 중인 어댑터의 재연결 멈춤 · 재개. 옛 `/platform` `/gateway` | CLI · 메신저 | SL |
| `/paste` | 클립보드 이미지 첨부 | CLI만 | SL |
| `/copy [number]` | 마지막(또는 N번째 전) 답을 클립보드로 | CLI만 | SL |
| `/image <path>` | 다음 프롬프트에 로컬 이미지 첨부 | CLI만 | SL |
| `/debug [upload\|nous upload\|local]` | 디버그 보고(인자 없으면 안내만, 올리지 않음) | CLI · 메신저(`upload`) | SL |
| `/profile` | 활성 프로필 이름 · 홈 폴더 | CLI | SL |
| `/quit` (별칭 `/exit`) | CLI 종료. `--delete`는 세션 기록까지 영구 삭제 | CLI만 | SL |
| `/<skill-name>` | 설치된 스킬을 명령으로 불러오기(내장 명령과 이름이 겹치면 내장이 이김) | CLI · 메신저 | SL |
| `/<bundle-name>` | 스킬 묶음 한 번에 싣기 | CLI · 메신저 | SL, `user-guide/features/skills.md` |
| 빠른 명령(`quick_commands`) | 사용자 정의 명령: 셸 실행(`type: exec`) 또는 다른 명령의 별칭(`type: alias`) | CLI · 메신저 | SL(Quick Commands 절) |
| `/terminal-setup` | VS Code · Cursor · Windsurf 터미널 키 바인딩 설치(macOS `Cmd+Enter` 등) | TUI | `user-guide/tui.md`, `user-guide/features/vision.md` |
| `/answer ID TEXT` | classic CLI(게이트웨이 클라이언트)에서 에이전트의 질문(clarify)에 답 | classic CLI | `user-guide/cli.md`, `developer-guide/gateway-classic-cli.md` |
| `/delegation [default \| …]` | 하위 에이전트 위임 방식 전환(`advanced-delegation` 플러그인이 더함) | 플러그인 설치 시 | `user-guide/features/delegation.md`, 릴리스 v0.23.0 |
| `/thread` | Discord에서 격리된 대화 스레드 만들기 | 메신저(Discord) | `user-guide/messaging/discord.md` |
| `/start` | 플랫폼이 자동으로 보내는 첫 인사 명령. 답 없이 조용히 받음 | 메신저만 | SL |
| `/sethome` | 현재 채팅을 그 플랫폼의 home channel(전달 대상)로 지정. 옛 `/set-home` | 메신저만 | SL |
| `/topic [off\|help\|session-id]` | 사용자 주도 다중 세션 토픽 모드 | 메신저만(Telegram DM) | SL |
| `/mute [duration]` | 이 채팅 음소거 토글: 들어오는 메시지를 버림(턴 · 토큰 · 답 없음) | 메신저만 | SL (★v0.23.6) |
| `/approve [session\|always]` | 대기 중인 위험 명령 승인 실행(`session` 이번 세션만, `always` 영구 허용 목록) | 메신저(+TUI · 데스크톱의 대기 승인) | SL |
| `/deny` | 대기 중인 위험 명령 거부 | 메신저(+TUI · 데스크톱) | SL |
| `/restart` | 진행 중인 실행을 비운 뒤 게이트웨이 재시작, 돌아오면 요청한 채팅에 알림 | 메신저만 | SL |

이름이 바뀐 명령(옛 → 새, `SL`의 Renamed commands 절): `/set-home`→`/sethome`, `/platform` · `/gateway`→`/platforms`, `/snapshot` · `/snap`→`/backup snapshot`, `/export`→`/backup export`, `/import`→`/backup import`, `/sessions` · `/session` · `/switch`→`/resume`, `/reload-mcp`→`/reload mcp`, `/reload-skills`→`/reload skills`, `/focus`→`/verbose focus`, `/battery` · `/indicator`→`/statusbar …`, `/egress`→`/status`, `/codex-runtime`→`/model --runtime`, `/hatch` · `/generate-pet`→`/pet hatch`, `/subgoal`→`/goal add\|subgoals\|remove`, `/commands`→`/help`, `/topup`→`/billing topup`, `/subscription` · `/upgrade`→`/billing upgrade`, `/details` · `/density`(TUI)→`/verbose …`, `/heartbeat` · `/hb` · `/proactive`→`/loop`. v0.19.0 표에 있던 `/background`는 `/bg`로, `/credits`는 표에서 빠짐.

## 3. 기능

열: 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전. 플랫폼 · 공급자 표는 열 이름이 조금 다르다(표 머리 참조).

### 3.1 대화 · 실행 방식

#### 대화 · 실행 방식

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 대화형 CLI — 게이트웨이 클라이언트 (classic CLI) | 터미널 대화 화면. 에이전트는 터미널 안이 아니라 프로필의 게이트웨이에서 돌고 CLI는 로컬 WebSocket으로 붙는다. 터미널을 닫으면 떼어질 뿐 받은 일은 계속된다. `--model` · `--toolsets` 등 실행 옵션은 세션을 만들 때 고정. 이 모드의 슬래시 명령은 `/stop` `/approve` `/answer` `/discard` `/branch` `/model` `/compress` `/yolo` `/help` `/quit`뿐이고 나머지는 TUI에서 쓴다 | `hermes`, `hermes chat` (`display.interface: cli`) | user-guide/cli.md | v0.19.0 뒤(판 미확인) — 게이트웨이에 붙는 방식 기준. classic CLI 자체는 v0.19.0에 있음 |
| 단발 질의 (single query) | 대화 없이 한 번 묻고 끝낸다. 파일 · stdin 입력은 셸 해석 없이 그대로 전달. 이런 실행은 `oneshot` 출처로 저장되고 세션 고르기 화면에는 숨는다 | `hermes chat -q "Hello"`, `hermes chat --query-file prompt.txt`, `hermes chat --query-file - < prompt.txt`, `hermes -z "…"` | user-guide/cli.md, user-guide/sessions.md | `--query-file`만 v0.19.0 뒤(판 미확인) |
| 작업 중 입력 처리 · 대기열 (busy input mode, /queue) | 에이전트가 일하는 중에 Enter를 누르면: `interrupt`(기본, 진행 중 턴의 방향을 바꿈 · 실행 중인 터미널 명령은 죽이지 않고 백그라운드로) / `queue`(다음 턴으로 대기, 게이트웨이에 저장돼 재시작에도 남음 · TUI 기본) / `steer`(다음 도구 호출 뒤 끼워 넣음). 대기열은 붙어 있는 모든 화면이 함께 본다 | `display.busy_input_mode`, `/busy queue`, `/busy steer`, `/busy interrupt`, `/busy status`, `/queue <prompt>`, `/queue list`, `/queue rm N`, `/queue edit N …`, `/queue move A B`, `/stop` | user-guide/cli.md, user-guide/tui.md |  |
| 백그라운드 세션 · 곁가지 질문 (/bg, /btw) | `/bg`: 프롬프트를 완전히 분리된 세션에서 돌리고 결과를 패널로 돌려준다(현재 대화 내용은 모름, 모델 · 도구 설정은 물려받음, 여러 개 동시 가능). `/btw`: 진행 중인 대화를 끊지 않고 곁가지 질문 | `/bg <prompt>`, `/btw <question>`, 끝날 때 벨 `display.bell_on_complete` | user-guide/cli.md |  |
| 셸 모드 (`!` Shell Mode) | 줄을 `!`로 시작하면 모델을 거치지 않고 셸 명령을 직접 실행. 대화 기록에 남지 않음. 항상 Hermes가 도는 호스트에서 실행(원격 · 샌드박스 backend 아님). 위험 명령 승인은 그대로 적용. CLI 전용 | `!<command>` (예: `!git status`) | user-guide/cli.md | v0.20.0 |
| 빠른 명령 (quick_commands) | 모델 호출 없이 셸 명령을 바로 실행하거나 다른 슬래시 명령의 별칭이 되는 사용자 정의 명령. CLI와 메신저 양쪽에서 동작 | `config.yaml`의 `quick_commands:` (`type: exec` + `command`, `type: alias` + `target`) | user-guide/cli.md |  |
| 스킬 미리 싣기 (`-s`, `skills.auto_load`) | 첫 턴 전에 지정한 스킬을 세션 프롬프트에 싣는다. `skills.auto_load`는 CLI · TUI · 게이트웨이 · cron · API 모든 새 세션에 적용. `--ignore-rules`는 auto-load와 AGENTS.md · SOUL.md · 메모리 주입을 함께 건너뜀 | `hermes -s a,b`, `hermes chat -s <skill>`, `skills.auto_load`, `--ignore-rules` / `HERMES_IGNORE_RULES=1` | user-guide/cli.md | `skills.auto_load`만 v0.22.0 |
| 격리 worktree 실행 · 정리 | 저장소의 `.worktrees/` 아래 일회용 git worktree에서 실행(여러 에이전트 병렬용). 종료 시 깨끗하면 지우고, 바뀐 것 · 밀지 않은 커밋 · 진행 중인 `/loop` · `/goal` · cron이 있으면 남긴다. 시작할 때와 6시간마다 자동 정리(바뀐 것은 보관 후 삭제, 복원 가능) | `hermes -w`, `hermes -w -z "…"`, `hermes --tui -w`, `hermes worktree list`, `hermes worktree prune [--dry-run]`, `hermes worktree restore <name>`, `/worktree prune`, `worktrees.archive_dirty` | user-guide/cli.md | `hermes worktree` 정리 명령만 v0.22.0 |
| 지속 목표 (/goal) | 목표를 세워 두면 턴마다 판정 모델이 done · continue · blocked · wait를 판정하고, 안 끝났으면 이어가기 프롬프트를 자동으로 넣는다. 기본 20턴 한도(넘으면 자동 일시정지). 백그라운드 프로세스를 기다릴 때는 자동으로 멈춰 있다가 재개. 상태는 세션에 저장. ACP에서는 지원 안 함 | `/goal <text>`, `/goal status`, `/goal pause`, `/goal resume`, `/goal clear`, `/goal wait <pid>`, `/goal unwait`, `goals.max_turns`, `auxiliary.goal_judge` | user-guide/features/goals.md |  |
| 목표 완료 계약 · 추가 기준 · 품질 게이트 | 계약: outcome · verification · constraints · boundaries · stop_when 다섯 칸으로 "끝"의 기준을 정함(초안은 보조 모델이 작성 가능). 추가 기준: 진행 중에 기준을 덧붙임. 품질 게이트: 셸 명령이 exit 0이어야 판정으로 넘어감(게이트당 재시도 3회 · 5분 제한, 소진하면 자동 일시정지) | `/goal draft <text>`, 본문에 `verify:` `constraints:` `boundaries:` `stop when:` 줄, `/goal show`, `/goal add <text>`, `/goal subgoals`, `/goal remove <N>`, `/goal gate add <command>`, `/goal gate list`, `/goal gate remove <N>`, `/goal gate clear` | user-guide/features/goals.md | 품질 게이트(`/goal gate`)만 v0.22.0 |
| 반복 루프 (/loop) | 현재 세션 안에서 프롬프트나 슬래시 명령을 주기적으로 다시 실행. 간격을 주면 고정 주기, 안 주면 스스로 조절(1분에서 시작해 응답이 안 바뀌면 15분까지 늘림). 멈춤 조건: `LOOP_COMPLETE` 응답, `--times N`, `--until <조건>`(판정 모델), 한도 `loops.max_ticks`(기본 100). 세션당 하나. 목표가 도는 동안은 양보 | `/loop [interval] <prompt> [--times N] [--forever] [--later] [--until <cond>]`, `/loop status`, `/loop pause`, `/loop resume`, `/loop stop`, `loops.min_interval_seconds`, `loops.max_ticks` | user-guide/features/loops.md | v0.23.0 |
| 컨텍스트 참조 (@ 문법) | 메시지 안에서 파일 · 줄 범위 · 폴더 목록 · git diff · 최근 커밋 · URL 내용을 바로 붙인다. 컨텍스트의 25%를 넘으면 경고, 50%를 넘으면 거부. 인증 파일 · 작업 폴더 밖 경로는 차단. CLI에서만 펼쳐지고 메신저에서는 그대로 전달 | `@file:path`, `@file:path:10-25`, `@folder:path`, `@diff`, `@staged`, `@git:5`, `@url:https://…` | user-guide/features/context-references.md |  |
| 이미지 붙여넣기 · 비전 경로 선택 | 클립보드 이미지를 메시지에 첨부(`~/.hermes/images/`에 저장). 모델이 비전을 지원하면 픽셀 그대로, 아니면 보조 비전 모델의 설명문으로 바꿔 넣는다. 최근 이미지는 이어지는 턴에 다시 보냄(기본 3장). SSH 너머에서는 클립보드 이미지 불가 | `/paste`, `Ctrl+V` / `Cmd+V`, `Alt+V`, `agent.image_input_mode`(auto · native · text), `auxiliary.vision`, `vision.replay_recent_images`, `vision.embed_target_bytes`, `vision.max_calls_per_image` | user-guide/features/vision.md, user-guide/cli.md |  |
| 문서 추출 (read_file) | `read_file`이 문서를 Markdown 텍스트로 바꿔 읽는다. 내장: `.ipynb` `.docx` `.xlsx` SQLite. 선택 변환기(`firecrawl-anydoc`, 첫 사용 때 설치): PDF · 구형 Office · OpenDocument · rtf · epub. 50 MB 초과는 거부. 스캔 PDF는 글자 없는 쪽 범위를 경고로 알려 줌 | 자동(도구 `read_file`). 선택 변환기 설치 허용은 `security.allow_lazy_installs` | user-guide/features/document-extraction.md | v0.19.0 뒤(판 미확인) |
| 산출물 모드 (Deliverable Mode) | 메신저 게이트웨이가 응답 글에서 파일 절대 경로를 찾아 본문에서 빼고 파일을 첨부로 올린다(이미지 · 영상은 인라인, 음성, 문서 · 데이터는 파일). 코드 블록 안 경로와 `.py` `.log`는 제외 | 자동 — 응답에 절대 경로를 적으면 됨. kanban은 `kanban_complete(artifacts=[…])` | user-guide/features/deliverable-mode.md |  |

#### 세션

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 세션 저장 · 목록 · 이름 | 모든 대화(CLI · 메신저 · cron 등)를 `~/.hermes/state.db`(SQLite, FTS5 전문 검색)에 저장하고 출처 태그를 붙인다. 첫 주고받기 뒤 3~7단어 제목을 자동 생성. 제목은 유일 · 최대 100자, 압축으로 이어지면 `#2` `#3`이 붙음 | `hermes sessions`, `hermes sessions list [--source telegram] [--limit 50] [--all] [--workspace <needle>]`, `hermes sessions stats`, `/title <name>`, `hermes sessions rename <id> <title>`, `/new <name>` | user-guide/sessions.md |  |
| 세션 이어가기 (resume) | 마지막 세션 · 제목 · ID로 이어간다. 인자 없는 `-c`는 터미널(tty · tmux pane 등)별로 그 터미널의 세션을 이어감. 작업 폴더도 되돌림. 이어갈 때 최근 10회 주고받기 요약 패널 표시 | `hermes -c` / `--continue`, `hermes -c "my project" [--create-if-missing]`, `hermes --resume <id 또는 제목>` / `-r`, `hermes --resume latest [--in ./dir]`, `--no-restore-cwd`, `/resume`, `session.terminal_continue: false`, `display.resume_display: minimal` | user-guide/sessions.md, user-guide/cli.md |  |
| 한 세션을 여러 화면에서 함께 | 세션의 주인은 게이트웨이라서 같은 대화를 classic CLI · TUI · 데스크톱 · 메신저 토픽에서 동시에 열 수 있고 어디서 보낸 턴이든 한 기록에 합쳐진다. `/new`는 실행한 화면만 새 세션으로 옮긴다. 게이트웨이가 죽으면 진행 중이던 턴은 재실행되지 않고 `unknown`이 된다 | 자동 | user-guide/sessions.md | v0.23.0 |
| 메신저로 대화 넘기기 (/handoff) | CLI의 진행 중 대화를 메신저 홈 채널로 옮긴다(같은 세션 ID, 전체 기록). Telegram · Discord · Slack · Matrix는 새 스레드를 만들고, 스레드가 없는 플랫폼은 홈 채널로. 게이트웨이가 없으면 60초 뒤 시간 초과 | `/handoff <platform>` (먼저 대상 채팅에서 `/sethome`), 되돌아올 때 `/resume <title>` | user-guide/sessions.md |  |
| 세션 내보내기 | 한 세션 또는 조건에 맞는 여러 세션을 내보낸다. 형식: jsonl(전체 백업) · md / qmd(세션당 파일 + manifest) · html(단일 파일) · trace(HF Agent Trace Viewer용, 업로드 가능). 사용자 프롬프트만 뽑기, 비밀 값 가리기 지원 | `hermes sessions export [파일] [--session-id <id>] [--format …] [--only user-prompts] [--redact] [--upload] [--dry-run]`, 대화 안에서 `/save json`, `/save md`, `/save html` | user-guide/sessions.md |  |
| 세션 삭제 · 정리 · 보관 · 고정 | 삭제, 조건별 일괄 정리(끝난 세션만, 인자 없으면 90일), 지우지 않고 목록에서 숨기는 보관, 자동 정리에서 빼는 고정. 자동 정리는 기본 꺼짐이고 디스크가 부족하면 한 번 물어본다 | `hermes sessions delete <id>`, `hermes sessions prune [--older-than …] [--source …] [--dry-run]`, `hermes sessions archive --newer-than 5h`, `hermes sessions pin` / `unpin` / `pinned`, `hermes sessions optimize`, `sessions.auto_prune`, `sessions.retention_days`, `/autoprune on` / `off` / `later` | user-guide/sessions.md |  |
| 다른 CLI의 대화 가져오기 (Claude Code · Codex CLI) | Claude Code(`~/.claude/projects/`)와 Codex CLI(`~/.codex/sessions/`)의 대화 기록을 읽어 새 Hermes 세션으로 복사. 사용자 · 어시스턴트 대화만 옮기고 도구 활동은 짧은 메모로 줄임. 원본은 건드리지 않음 | `hermes sessions import [--from claude 또는 codex] [파일]`, `hermes --resume @claude`, `hermes --resume @codex`, 데스크톱 명령 팔레트 **Import session** | user-guide/sessions.md | v0.19.0 뒤(판 미확인) |
| 지난 대화 검색 도구 (session_search) | 에이전트가 지난 세션을 FTS5로 찾고 앞뒤 메시지를 훑는다. 네 가지 호출(검색 · 스크롤 · 세션 읽기 · 최근 목록). LLM 호출 없음. 한 프로필 안에서는 모든 사용자의 대화가 검색 대상 | 에이전트 도구(자동). 인자 `query`, `session_id`, `around_message_id`, `sort`, `detail`, `role_filter`, `profile` | user-guide/sessions.md |  |
| 진행 중 세션의 프롬프트 새로 고침 | 세션은 첫 턴에 만든 시스템 프롬프트를 그대로 재사용하므로 SOUL.md · 스킬 · AGENTS.md를 바꿔도 반영되지 않는다. 이 명령을 내리면 다음 턴에 대화 기록은 둔 채 프롬프트만 다시 만든다(캐시 미스 한 번) | `hermes sessions refresh-prompts [--session SESSION_ID]` | user-guide/sessions.md, user-guide/which-file-does-what.md | v0.23.0 |
| 잃은 턴 처리 · 저장소 복구 명령 | 게이트웨이가 턴 도중 멈추면 그 턴은 결과 불명으로 남아 확인(discard)할 때까지 세션을 막는다(스크립트 실행은 종료 코드 3). 그 밖에 라우팅을 잃은 세션, 손상된 저장 프롬프트, 프로필 사이에 섞인 상태를 찾아 고치는 명령과 WAL / DELETE 저널 전환 | `/discard <admission_id>`, `hermes sessions discard <id> --yes`, `hermes sessions repair-routing [--apply]`, `hermes sessions repair-prompts [--apply]`, `hermes sessions repair-profiles [--apply]`, `hermes sessions set-journal-mode delete` | user-guide/sessions.md | v0.19.0 뒤(판 미확인) |

### 3.2 승인 · 보안

#### 승인 · 보안

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 위험 명령 승인 모드 (`approvals.mode`) | 명령 실행 전 위험 패턴과 대조. `smart`(기본): 보조 LLM이 위험도를 판정해 낮으면 그 명령만 자동 승인, 위험하면 자동 거부, 애매하면 사람에게 물음. `manual`: 위험 명령마다 항상 물음. `off`: 승인 검사 전부 끔(`--yolo`와 같음). `docker` · `modal` 등 컨테이너 백엔드에서는 위험 명령 검사를 건너뜀(컨테이너가 경계). | `approvals.mode: smart \| manual \| off` | user-guide/security.md | |
| YOLO 모드 | 그 세션의 위험 명령 승인 물음을 전부 건너뜀(고정 차단 목록 · 사용자 거부 규칙 · MCP 지출 한도 · 카드 채움 물음은 남음). `/yolo`는 토글이고 세션에 저장되어 재시작 뒤에도 유지. 배너와 상태줄에 경고 표시. | `hermes --yolo`, `hermes chat --yolo`, `/yolo`, `HERMES_YOLO_MODE=1` | user-guide/security.md | |
| 고정 차단 목록 (Hardline Blocklist) | `rm -rf /`, 포크 폭탄, 루트 장치 `mkfs`, `dd`로 디스크 지우기, `format C:`, `Restart-Computer`, URL을 `sh`로 파이프 등은 YOLO · `approvals.mode: off` · 크론 `approve` · "항상 허용"으로도 실행 불가. 따옴표를 해석할 수 없는 명령도 거부. 덮어쓰는 플래그 없음. | 항상 켜짐(설정 없음) | user-guide/security.md | |
| 게이트웨이 자기 중지/재시작 차단 | 감독되는 게이트웨이 안에서 터미널 도구로 게이트웨이를 멈추거나 재시작하는 명령, `python` 프로세스를 이름으로 죽이는 명령, macOS `launchctl submit`/`bootstrap`을 거부. 승인 · YOLO · `force=True`로도 우회 불가. | 자동(생성된 실행기가 내보내는 `HERMES_SUPERVISED_CHILD` 표지) | user-guide/security.md | v0.19.0 뒤(판 미확인) |
| 사용자 거부 규칙 (`approvals.deny`) | glob 패턴(fnmatch, 대소문자 무시) 목록. 맞는 터미널 명령은 YOLO · `off`보다 먼저 무조건 차단되고 에이전트에 BLOCKED 오류. 모든 터미널 백엔드에 적용, 설정 변경은 재시작 없이 반영. | `approvals.deny: ["git push --force*", …]` | user-guide/security.md | |
| 승인 시간 제한 · 사람 없는 실행 | 답이 없으면 거부(fail-closed), 기본 300초, 만료된 물음은 다시 열 수 없음. 크론 · 한 번 질의(`-q`) · 웹훅/API 세션은 위험 명령을 만나면 `deny`(기본, 즉시 차단) 또는 `approve`(전부 자동 승인). | `approvals.timeout: 300`, `approvals.cron_mode`, `approvals.single_query_mode`, `approvals.unattended_mode` | user-guide/security.md | `single_query_mode` · `unattended_mode`: v0.19.0 뒤(판 미확인) |
| 공유 채팅의 승인자 지정 | 메시징 채팅에서 누가 승인에 답할 수 있는지. 기본 `["*"]`(입장한 누구나). 목록을 주면 요청자 · 그 id · 플랫폼 관리자만. `approvers_only: true`면 요청자도 자동 신뢰하지 않음(독립 승인, 거부는 누구나 가능). | `approvals.approvers`, `approvals.approvers_only` | user-guide/security.md | v0.19.0 뒤(판 미확인) |
| 영구 허용 목록 · 승인 기록에서 제안 | "always"로 승인한 명령 패턴을 config.yaml에 저장. `hermes approvals suggest`는 세션 DB(`state.db`)의 지난 90일 승인 기록을 패턴으로 묶어 허용 목록 후보를 빈도순으로 내놓음. | `command_allowlist`(config.yaml), `hermes approvals suggest`, `--apply 1,3`, `--json` | user-guide/security.md | |
| 파괴적 슬래시 명령 · MCP 재적재 확인 | `/clear`, `/new`, `/reset`, `/undo` 전에 한 번 승인 / 항상 승인 / 취소를 물음. `/reload mcp`도 프롬프트 캐시가 무효화되므로 물음. "항상 승인"을 누르면 키가 `false`로 바뀜. | `approvals.destructive_slash_confirm: true`, `approvals.mcp_reload_confirm: true` | user-guide/security.md | |
| `execute_code` 스크립트 통째 승인 | 스크립트 안의 `subprocess` 등은 명령 패턴 검사를 거치지 않으므로, 메시징 · API 등 게이트웨이 세션은 시작 전에 스크립트 전체에 대해 한 번 물음. 로컬 세션(CLI · TUI · Desktop · ACP)에서 사용자가 친 턴은 스크립트의 `terminal()` 호출만 물음. | 승인 모드에 따름(별도 키는 문서에 없음) | user-guide/security.md | v0.19.0 뒤(판 미확인) |
| 파일 쓰기 안전 (보호 경로 · `HERMES_WRITE_SAFE_ROOT`) | `write_file` · `patch`가 `~/.ssh/`, `~/.aws/`, `.env`, `vault/` 등 자격 증명 경로에 쓰는 것을 물음 없이 차단. 프로젝트 `.env`류는 읽기 거부. `~/.ssh/config`만 승인 물음. 변수를 설정하면 지정 디렉터리(`:`로 여럿) 밖 쓰기를 강제 차단. 공식 Docker 이미지는 `/opt/data`로 자동 설정. `terminal` 도구에는 적용되지 않음. | 보호 경로는 항상 켜짐; `export HERMES_WRITE_SAFE_ROOT=/path/to/project:/home/you/.hermes` | user-guide/security.md | |
| 게이트웨이 사용자 인가 · DM 페어링 | 확인 순서: 플랫폼별 allow-all → 페어링 승인 목록 → 플랫폼 허용 목록 → 전역 허용 목록 → 전역 allow-all → 기본 거부. 모르는 사용자는 8자 페어링 코드를 받고 소유자가 CLI로 승인. | `TELEGRAM_ALLOWED_USERS`, `GATEWAY_ALLOWED_USERS`, `GATEWAY_ALLOW_ALL_USERS`, `unauthorized_dm_behavior: pair`, `hermes pairing approve <platform> <code>` | user-guide/security.md | |
| 환경 변수 · 자격 증명 파일 통과 | `execute_code` · `terminal`은 자식 프로세스에서 민감한 환경 변수를 뺌. 스킬이 선언한 변수 · 파일만 샌드박스로 통과. MCP stdio 하위 프로세스도 걸러진 환경만 받고 MCP 오류 메시지의 키 · 토큰은 `[REDACTED]`로 바뀜. | 스킬 frontmatter `required_environment_variables`, `required_credential_files`; `terminal.env_passthrough` | user-guide/security.md | |
| 웹사이트 차단 목록 · SSRF 보호 | 지정 도메인을 `web_extract` · 브라우저 이동 · 이미지/영상 분석 URL · 스킬 허브 내려받기에서 차단. 별도로 모든 URL 도구가 사설망 · 루프백 · 링크로컬 · CGNAT · 클라우드 메타데이터 주소를 막음. | `security.website_blocklist.enabled: true` + `domains`, `shared_files` (SSRF는 항상 켜짐) | user-guide/security.md | |
| 컨텍스트 파일 주입 검사 | AGENTS.md · .cursorrules · SOUL.md를 시스템 프롬프트에 넣기 전에 "이전 지시 무시" 문구, 숨은 HTML 주석, 비밀 읽기 · `curl` 유출 시도, 보이지 않는 유니코드를 검사. 위험 명령 탐지기는 비밀을 실어 보내는 `curl`/`wget` 본문도 잡음. | 항상 켜짐 | user-guide/security.md | |
| 공급망 권고 검사 | 활성 venv의 Python 패키지를 알려진 오염 버전 목록과 대조. CLI 시작 배너 · `hermes doctor` · 게이트웨이 시작 로그에 표시, 권고별 id로 해제. | 자동, `hermes doctor` | user-guide/security.md | |

#### 체크포인트 · 되돌리기

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 체크포인트 (Checkpoints, v2) | `write_file` · `patch` · 파괴적 터미널 명령(`rm`, `mv`, `sed -i`, `git reset` 등) 전에 프로젝트를 자동 스냅숏. 기본 꺼짐(opt-in). 디렉터리당 턴당 최대 1개. 모든 프로젝트가 `~/.hermes/checkpoints/store/`의 그림자 git 저장소 하나를 공유(실제 `.git`은 건드리지 않음). 컨테이너 백엔드 경로, `/` · `$HOME`은 찍지 않음. | `hermes chat --checkpoints`, `checkpoints.enabled: true` | user-guide/checkpoints-and-rollback.md | |
| 되돌리기 (`/rollback`) | 목록 보기, N번으로 복원(에이전트가 바꾼 파일만 되돌리고 사용자가 손으로 고친 파일은 보존, 마지막 대화 턴도 되돌림), `--all`은 손 편집까지 덮어씀, `diff`로 미리 보기, 파일 하나만 복원. `/undo`는 대화만 되감고, 체크포인트가 켜져 있으면 바뀐 파일을 알려 주며 `/rollback`을 안내. | `/rollback`, `/rollback <N>`, `/rollback <N> --all`, `/rollback diff <N>`, `/rollback <N> <file>` | user-guide/checkpoints-and-rollback.md | 손 편집 보존(agent-write ledger): v0.19.0 뒤(판 미확인) |
| 체크포인트 저장소 관리 · 한도 | 프로젝트당 최대 20개, 저장소 총 500MB, 10MB 넘는 파일은 건너뜀. 게이트웨이가 7일 지난 항목을 24시간에 한 번 자동 정리(CLI는 하지 않음). CLI로 크기 보기 · 강제 정리 · 전체 삭제. | `checkpoints.max_snapshots`, `max_total_size_mb`, `max_file_size_mb`, `auto_prune`, `retention_days`, `min_interval_hours`; `hermes checkpoints`, `hermes checkpoints prune`, `hermes checkpoints clear`, `hermes checkpoints clear-legacy` | user-guide/checkpoints-and-rollback.md | |

#### 자격 증명(볼트 · 풀)

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 자격 증명 볼트 (Passwords & Logins) | 에이전트가 로그인 페이지에 닿으면 가려진 입력으로 아이디 · 비밀번호를 물어 이 기기에 암호화 저장(사이트에 묶임)하고 이후 페이지에 직접 채움. 모델은 비밀번호를 보지 못함. 인증기 키(TOTP)를 함께 저장하면 2단계 코드도 입력. 프로필별 `~/.hermes/vault/`. 키는 기본 `vault.key`(0600), OS 키체인으로 옮길 수 있음. | 설정 불필요; `hermes vault list`, `hermes vault add`, `hermes vault rm <handle>`, `hermes vault sources`, `hermes vault key` | user-guide/features/credential-vault.md | v0.21.2 |
| 1Password · Bitwarden · 실제 브라우저 로그인 연동 | `op` · `bw` CLI가 설치 · 로그인되어 있으면 그 로그인도 채울 수 있음(세션당 한 번 마스터 비밀번호로 잠금 해제, 30분 유휴). 실제 프로필 브라우징을 켜면 Chrome/Brave/Edge에 저장된 비밀번호도 출처가 됨. 헤드리스 세션은 잠긴 관리자를 쓸 수 없음. | 자동 감지; `browser.use_real_profile: true`; 헤드리스는 `OP_SERVICE_ACCOUNT_TOKEN` | user-guide/features/credential-vault.md | v0.21.2 |
| 카드 · 주소 채움 | 카드와 주소를 저장해 결제 사이트에서만 채움. 카드 채움은 매번 위험 명령과 같은 승인 물음을 거치고(YOLO로도 생략 안 됨), 헤드리스 세션(크론 · 웹훅 · API)은 거부. | `hermes vault add`, Desktop Settings → Passwords & Logins → Add | user-guide/features/credential-vault.md | v0.21.2 |
| 자격 증명 풀 (Credential Pools) | 같은 제공자에 API 키 · OAuth 토큰을 여러 개 등록해 429/402/401 때 다음 키로 자동 전환. 풀이 다 떨어지면 `fallback_model`로. 대기 시간: 429 · 402는 1시간, 401은 5분. 환경 변수 · 번호 붙은 형제 변수(`OPENROUTER_API_KEY_2` …) · auth.json OAuth · Claude Code 자격 증명을 시작할 때 자동으로 풀에 넣음. 하위 에이전트와 풀 공유. | `hermes auth`, `hermes auth add <provider>`, `--type api-key --api-key <key>`, `--type oauth`, `hermes auth list`, `hermes auth remove <provider> <index>`, `hermes auth reset <provider>`, `hermes auth refresh <provider> [target]` | user-guide/features/credential-pools.md | 번호 붙은 환경 변수: v0.19.0 뒤(판 미확인) |
| 풀 회전 전략 · 우선순위 | `fill_first`(기본, 우선순위 순으로 소진될 때까지), `round_robin`, `least_used`, `random`. 우선순위(0이 먼저)는 명령으로 바꿈. | `credential_pool_strategies: {openrouter: round_robin}`, `hermes auth priority <provider> <target> <n>`, `hermes auth add <provider> --priority 0` | user-guide/features/credential-pools.md | `hermes auth priority`: v0.19.0 뒤(판 미확인) |

### 3.3 기억 · 학습

#### 기억 · 학습

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 내장 기억(MEMORY.md · USER.md)과 `memory` 도구 | 에이전트 메모(2,200자)와 사용자 프로필(1,375자) 두 파일을 `~/.hermes/memories/`에 두고 세션 시작 때 시스템 프롬프트에 고정 스냅샷으로 넣음. 도구 액션은 `add` · `patch` · `remove`(부분 문자열 일치), `target`은 `memory` 또는 `user`, 여러 건은 `operations` 배치. 자동 압축 없음 — 한도를 넘으면 오류를 돌려주고 에이전트가 정리 후 재시도. 정확히 같은 항목은 거부, 주입 · 유출 패턴은 차단. 프로필별로 분리 | 기본 켜짐. `memory.memory_enabled`, `memory.user_profile_enabled`, `memory.memory_char_limit`, `memory.user_char_limit` | user-guide/features/memory.md | |
| 기억 쓰기 승인(`memory.write_approval`) | 켜면 CLI 전면 쓰기는 그 자리에서 묻고, 메신저 · 스크립트 · 백그라운드 검토의 쓰기는 대기열에 쌓여 승인 후 반영. `memory` 도구 쓰기만 막고 파일 도구 직접 편집은 막지 않음 | `memory.write_approval: true`, `/memory pending`, `/memory approve <id>`, `/memory reject <id>`, `/memory approval on` | user-guide/features/memory.md | |
| 세션 검색(`session_search`) | 모든 CLI · 메신저 세션을 SQLite(`~/.hermes/state.db`) FTS5로 저장하고 검색. LLM 요약 없이 실제 메시지를 돌려주며 찾은 세션 안에서 앞뒤로 넘겨 볼 수 있음 | 도구 `session_search`, `hermes sessions list` | user-guide/features/memory.md | |
| 학습 여정(`/journey`) | 저장된 스킬과 기억 항목을 시간순 타임라인으로 보여 주고(재생 가능), 노드를 목록 · 삭제(스킬은 보관, 기억은 제거) · 편집 | `hermes journey`(별칭 `hermes learning`, `hermes memory-graph`; `--play`, `--fps`, `--json`), `/journey`, `hermes journey list`, `hermes journey delete <node> [-y]`, `hermes journey edit <node>` | user-guide/features/memory.md | v0.19.0 뒤(판 미확인) |
| 백그라운드 자기개선 검토 | 턴이 끝난 뒤 대화를 다시 읽어 기억 · 스킬을 저장 · 수정하는 포크. 기본은 주 모델, 다른 모델로 돌리면 요약본(digest)을 재생. 입력 토큰 상한(미설정 시 창의 75%, 최대 600,000), 허용 도구 추가, 로컬 GPU 유휴 때로 미루기, 채팅 알림(`💾 Memory updated`) 수준 조절. 수동 실행은 `/refine` | `auxiliary.background_review.provider` · `model` · `enabled` · `max_input_tokens` · `extra_tools` · `defer` · `defer_max_age_s`, `memory.nudge_interval`, `skills.creation_nudge_interval`, `display.memory_notifications`(`off` · `on` · `verbose`), `/refine` | user-guide/features/memory.md | |
| 외부 기억 제공자(Memory Providers) | 내장 기억과 나란히 동작하는 외부 제공자 하나를 활성화(동시에 하나만). 제공자 컨텍스트 주입, 턴 전 미리 불러오기, 턴 동기화, 세션 끝 추출, 내장 기억 쓰기 미러링, 제공자 전용 도구 추가. 넘겨지는 내용은 비밀 가림을 거침. 종류: Honcho, OpenViking, Mem0, Hindsight, Holographic, Supermemory, ByteRover, RetainDB(둘은 Hermes Labs · 미지원), Memori. 큰 회상 결과를 미리보기+파일로 바꾸는 옵션 있음 | `hermes plugins install <name>` 후 `hermes memory setup`, `hermes memory status`, `hermes memory off`, `memory.provider: <name>`, `memory.prefetch_spill_enabled` | user-guide/features/memory-providers.md, user-guide/features/memory.md | 카탈로그로 옮긴 것은 v0.22.0 노트에 처음 나옴. `prefetch_spill_enabled`는 판 미확인 |
| Honcho 기억 | 턴 뒤 대화를 추론해 사용자 모델을 쌓는 제공자. 기본 컨텍스트(세션 요약 · 사용자 표현 · peer card)와 dialectic 보충을 주입, 프로필마다 AI peer 분리, 관찰 모드 `directional` · `unified`, 게이트웨이 사용자 ID 매핑. 도구 5개: `honcho_profile`, `honcho_search`, `honcho_context`, `honcho_reasoning`, `honcho_conclude` | `hermes plugins install honcho`, `hermes memory setup honcho`, `HONCHO_API_KEY`, `hermes honcho status` · `sync` · `mode` · `strategy` 등, 설정 `contextCadence` · `dialecticCadence` · `dialecticDepth` | user-guide/features/honcho.md, user-guide/features/memory-providers.md | |
| 마이크로 압축(micro-compaction) | 턴이 끝날 때마다 가장 오래된 교환 하나를 누적 요약에 접어 넣어 압축 비용을 나눠 냄. 기본 꺼짐. 매 턴 프롬프트 캐시 접두부가 깨지는 비용이 있음. 사용자 메시지는 압축하지 않음 | `compression.micro_compact: true`, `compression.micro_compact_every_n_turns`, `compression.micro_compact_defrag_threshold_tokens` | developer-guide/micro-compaction.md | v0.20.0 |

### 3.4 스킬

#### 스킬

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 스킬 불러 쓰기(점진적 공개) | `~/.hermes/skills/`의 SKILL.md 문서를 필요할 때만 읽음: `skills_list()` → `skill_view(name)` → `skill_view(name, path)`. 설치된 스킬은 모두 슬래시 명령이 되고, 앞쪽 `/skill` 토큰을 최대 5개까지 한 번에 겹쳐 부를 수 있음. 대화 중 스킬이 더해지거나 빠지면 다음 메시지에 한 번 알림 | `/<skill-name> [지시]`, `hermes chat --toolsets skills`, `/reload skills` | user-guide/features/skills.md | |
| 자료에서 스킬 배우기(`/learn`) | 로컬 디렉터리, URL, 방금 한 작업, 붙여 넣은 절차를 읽어 SKILL.md를 써 줌. 큰 자료는 `references/`에 주제별 파일을 둔 지식 기반 스킬이 됨. 결과는 `skill_manage`로 저장(쓰기 승인 적용) | `/learn <대상 설명>`, 대시보드 Skills 페이지의 Learn a skill 버튼 | user-guide/features/skills.md | |
| SKILL.md 선언 항목 | OS 제한(`platforms`), 도구 유무에 따른 조건부 노출(`fallback_for_toolsets`, `requires_toolsets`, `fallback_for_tools`, `requires_tools`), 필요한 환경 변수(`required_environment_variables` — 로컬 CLI에서 로드할 때만 안전하게 물음), 비밀이 아닌 설정(`metadata.hermes.config` → `skills.config`). 응답에 `[[as_document]]`를 넣으면 미디어를 문서 첨부로, `[[audio_as_voice]]`는 음성 메시지로 전달 | SKILL.md frontmatter, `hermes config migrate`, `hermes config show` | user-guide/features/skills.md | |
| 외부 스킬 디렉터리 · 생성 위치 바꾸기 | 다른 폴더의 스킬을 함께 스캔(쓰기 보호 경계는 아님). 에이전트가 새 스킬을 쓰는 위치를 다른 디렉터리로 돌릴 수 있음. 이름이 겹치면 `project → local → skills.create_dir → external_dirs` 순으로 우선 | `skills.external_dirs`, `skills.create_dir` | user-guide/features/skills.md | `skills.create_dir`만 v0.22.0 |
| 프로젝트 로컬 스킬 | git 저장소의 `.hermes/skills/` · `.agents/skills/` 스킬을 그 저장소에서 연 세션에만 적용. 신뢰한 저장소만 로드하고, 매번 보안 스캔해 `dangerous` 판정은 격리. cron 등 비대화형은 기존 신뢰 결정을 따름 | `hermes skills trust [path]`, `hermes skills untrust`, `skills.trusted_project_dirs`, `skills.project_discovery: false` | user-guide/features/skills.md | v0.19.0 뒤(판 미확인) |
| 스킬 묶음(Skill Bundles) | 스킬 여러 개를 하나의 슬래시 명령으로 묶는 YAML(`~/.hermes/skill-bundles/<slug>.yaml`, 필드 `name` · `description` · `skills` · `instruction`). 이름이 겹치면 묶음이 우선, 없는 스킬은 건너뜀 | `hermes bundles create <name> --skill <s> ...`, `hermes bundles list` · `show` · `delete` · `reload`, `/bundles`, `/<bundle-name>` | user-guide/features/skills.md | |
| 에이전트가 스킬 관리(`skill_manage`)와 쓰기 승인 | 에이전트가 스킬을 만들고 고치고 지움. 액션 `create` · `patch` · `delete` · `write_file` · `remove_file`(`edit`은 옛 별칭). 권고 린터(`incident-log-shape`, `references-sprawl`, `oversized-body`)는 경고만. 승인을 켜면 모든 쓰기가 `~/.hermes/pending/skills/`에 대기 | 도구 `skill_manage`, `skills.write_approval: true`, `/skills pending`, `/skills diff <id>`, `/skills approve <id>`, `/skills reject <id>`, `/skills approval on`, `skills.guard_agent_created` | user-guide/features/skills.md, user-guide/features/memory.md | |
| Skills Hub(설치 · 검색 · 갱신 · tap) | 온라인 출처에서 스킬을 찾아 설치. 출처 `official`, `skills-sh`, `well-known`, `github`, `clawhub`, `lobehub`, `browse-sh`, `url`. 설치마다 보안 스캔, 신뢰 등급 `builtin` · `official` · `trusted` · `community`, `--force`는 `dangerous` 판정을 못 넘김. 직접 고친 스킬은 갱신에서 건너뜀. GitHub 저장소를 tap으로 추가 가능. NVIDIA SkillEvaluator 권고 스캔(선택), Desktop 설치 링크 | `hermes skills browse` · `search` · `inspect` · `install` · `check` · `update` · `audit` · `uninstall` · `publish` · `snapshot export`, `hermes skills tap add` · `list` · `remove`, `/skills ...`, `skills.tier1_advisory`, `hermes://skill/install?identifier=...`, `GITHUB_TOKEN` | user-guide/features/skills.md | `skills.tier1_advisory` · 설치 링크는 v0.19.0 뒤(판 미확인) |
| 번들 스킬 동기화 · 초기화 · 빈 프로필 | 설치 · `hermes update` 때 번들 스킬을 `~/.hermes/skills/`로 복사하고, 사용자가 고친 것은 건너뜀. `reset`으로 "사용자 수정" 표시를 풀거나 원본으로 되돌림. 번들 스킬 없이 시작하는 옵션(`.no-bundled-skills` 표시). 번들 카탈로그는 12개 분류 약 32개, 선택 설치 카탈로그는 22개 분류 약 119개(표 행 수로 센 값) | `hermes skills reset <name> [--restore] [--yes]`, `hermes skills opt-out [--remove]`, `hermes skills opt-in --sync`, `hermes profile create <name> --no-skills`, `hermes skills install official/<category>/<skill>` | user-guide/features/skills.md, reference/skills-catalog.md, reference/optional-skills-catalog.md | |
| Curator(스킬 자동 정리) | 에이전트가 만든 스킬의 사용 기록을 보고 `active → stale → archived`로 옮김(14일 · 30일, 삭제는 안 함). 7일 간격 · 2시간 유휴일 때 실행. LLM 통합(비슷한 스킬 합치기)은 기본 꺼짐. 실행마다 `~/.hermes/logs/curator/`에 보고서. 번들 스킬 보관은 선택, hub 스킬은 대상 아님 | `curator.enabled`, `curator.interval_hours`, `curator.min_idle_hours`, `curator.stale_after_days`, `curator.archive_after_days`, `curator.consolidate`, `curator.prune_builtins`, `auxiliary.curator`, `hermes curator status` · `run [--consolidate] [--dry-run] [--background]` · `pause` · `resume` · `adopt` · `archive` · `restore` · `prune`, `/curator` | user-guide/features/curator.md | |
| 스킬 보호 · 되돌리기(pin · lock · 백업 · 원장) | pin은 보관 · 삭제를 막고, lock은 에이전트의 모든 변경(`skill_manage`, `write_file`, `patch`, `terminal`)을 막음(사용자 편집은 가능, 샌드박스는 아님). 통합 전 tar.gz 스냅샷(기본 2개 유지)과 롤백, 변경마다 한 줄 남기는 원장과 한 건 되돌리기, 보관 스킬 TTL 삭제(명시 실행만) | `hermes curator pin` · `unpin` · `lock` · `unlock` · `backup` · `rollback [--list] [--id <ts>]` · `ledger` · `rollback <entry-id>` · `purge [--days N] [--dry-run]`, `curator.backup.keep`, `skills.ledger`, `skills.ledger_max_bytes`, `curator.archive_ttl_days` | user-guide/features/curator.md | `lock` v0.23.0. 원장 · purge는 판 미확인 |

### 3.5 도구 · 도구 묶음

#### 내장 도구와 도구 묶음(toolset)

출처: `reference/toolsets-reference.md`, `reference/tools-reference.md`. 도구 묶음은 `hermes chat -t <csv>`(세션), `hermes tools`(플랫폼별, 대화형), `config.yaml`의 플랫폼별 toolset 설정으로 켠다. 세션 안에서는 `/tools`, `/toolsets`.

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| `file` 묶음 | `read_file`(줄 번호 · 쪽 나눔, PDF · Office · 노트북 변환), `write_file`, `patch`(퍼지 매칭 9가지 전략의 찾아 바꾸기), `search_files`(ripgrep 기반 내용 · 이름 검색) | 기본 포함(`hermes-cli`) | `reference/tools-reference.md` |  |
| `terminal` 묶음 | `terminal`(셸 실행, `background=true`, `notify_on_complete=true`), `process_manage`(백그라운드 프로세스 list · poll · log · wait · kill 등) | 기본 포함; 백엔드는 `terminal.backend` | `reference/tools-reference.md` |  |
| `web` · `search` 묶음 | `web_search`(기본 5건, `limit` 1–100), `web_extract`(페이지 · PDF URL을 Markdown으로). `search`는 검색만 | 기본 포함 | `reference/tools-reference.md` |  |
| `browser` 묶음 | `browser_exec`(미리 불러온 도우미로 Python을 돌려 브라우저 조작; `terminal`도 있는 세션에만), `browser_cdp`(원시 CDP 명령), `browser_dialog`(JS 대화 상자 응답), `browser_vault`(저장된 로그인 · 카드 · 주소 · 일회용 코드 채우기) | 기본 포함; 끄기 `hermes tools disable browser` | `reference/toolsets-reference.md` | `browser_exec` v0.21.2, 옛 `browser_*` 10개 제거 v0.23.0 |
| `vision` · `video` 묶음 | `vision_analyze`(이미지 분석; 비전 모델이면 원본 픽셀을 그대로 전달), `video_analyze`(영상 분석, 기본 묶음 아님 — `--toolsets`로 추가) | `vision` 기본 포함, `video`는 선택 | `reference/tools-reference.md` |  |
| `image_gen` · `video_gen` 묶음 | `image_generate`(텍스트→이미지, 이미지→이미지; FAL.ai · OpenAI · Codex 인증 · xAI · Krea), `video_generate`(텍스트/이미지→영상; xAI Grok-Imagine, FAL.ai Veo 3.1 · Pixverse v6 · Kling 3.0/O3), `xai_video_edit`, `xai_video_extend` | `hermes tools` | `reference/toolsets-reference.md` |  |
| `tts` 묶음 | `text_to_speech`(`MEDIA:` 경로를 돌려주고 플랫폼이 음성 메시지로 전달) | 기본 포함 | `reference/tools-reference.md` |  |
| `memory` · `session_search` 묶음 | `memory`(세션을 넘는 영구 기억 저장), `session_search`(로컬 세션 DB의 FTS5 검색, LLM 호출 없음) | 기본 포함 | `reference/tools-reference.md` |  |
| `skills` 묶음 | `skills_list`, `skill_view`(스킬 본문 · 딸린 파일 읽기), `skill_manage`(만들기 · 고치기 · 지우기) | 기본 포함 | `reference/tools-reference.md` |  |
| `todo` 묶음 | `todo_list`(세션 안 작업 목록, 중첩 가능) | 기본 포함 | `reference/tools-reference.md` |  |
| `clarify` 묶음 | `clarify`(사용자에게 질문 1–5개를 한 번에 묻기) | 기본 포함(ACP · API 서버에서는 빠짐) | `reference/tools-reference.md` |  |
| `code_execution` 묶음 | `execute_code`(Hermes 도구를 프로그램으로 부르는 Python 스크립트 실행) | 기본 포함 | `reference/tools-reference.md` |  |
| `delegation` 묶음 | `delegate_task`(격리된 하위 에이전트 생성; `tasks`에 하위 에이전트당 한 항목, `action`으로 목록 · 조종 · 정지) | 기본 포함 | `reference/tools-reference.md` |  |
| `cronjob` 묶음 | `cronjob_manage`(`action`: create · list · update · pause · resume · run · remove) | 기본 포함(ACP에서는 빠짐) | `reference/tools-reference.md` |  |
| `kanban` 묶음 | `kanban_show`, `kanban_list`, `kanban_complete`, `kanban_block`, `kanban_unblock`, `kanban_request_review`, `kanban_request_changes`, `kanban_heartbeat`, `kanban_comment`, `kanban_create`, `kanban_link`, `kanban_attach`, `kanban_attach_url`, `kanban_attachments`(첨부 25MB 상한) | `HERMES_KANBAN_TASK` 환경 또는 `kanban` 묶음 | `reference/tools-reference.md` |  |
| `computer_use` 묶음 | `computer_use`(cua-driver로 화면 캡처 · 클릭 · 드래그 · 입력; 사용자의 커서 · 포커스를 뺏지 않음) | `hermes computer-use install`; `cua-driver`가 `$PATH`에 | `reference/toolsets-reference.md` |  |
| `connections` 묶음 | `manage_connections`(Nous gateway의 호스팅 커넥터 계정과 카탈로그의 로컬 MCP 서버 연결; 같은 앱의 두 번째 계정 추가 · 이름 바꾸기) | Nous Portal 로그인 | `reference/toolsets-reference.md` | v0.22.0(Connectors) |
| `desktop_ui` · `project` · `catalog` 묶음 | 데스크톱 앱 전용: `read_terminal`, `close_terminal`, `desktop_preview`, `drive_preview`, `annotate_preview`, `read_window_below`, `focus_pane`, `react_to_message`, `gui_tour`, `show_tip`, `set_theme`; `desktop_project`(프로젝트 create · switch · list); `manage_catalog`(플러그인 카탈로그 · 스킬 허브 검색 · 설치) | 데스크톱 세션에서만 | `reference/tools-reference.md` | v0.19.0 뒤(판 미확인) |
| `x_search` 묶음 | `x_search`(xAI Responses의 내장 X 검색, 읽기 전용) | 기본 꺼짐; `hermes tools`, xAI 자격 필요 | `reference/toolsets-reference.md` |  |
| `discord` · `discord_admin` 묶음 | `discord`(멤버 검색 · 메시지 읽기/보내기 · 반응 · 채널), `discord_admin`(채널 · 역할 · 타임아웃 · 추방 · 차단) | `hermes-discord` 플랫폼 묶음에서만 | `reference/tools-reference.md` |  |
| 합성 묶음 | `coding`(file+terminal+search+web+skills+browser+todo+memory+session_search+clarify+code_execution+delegation+vision), `debugging`(file+terminal+web), `safe`(web_search · web_extract · vision_analyze · image_generate만: 파일 쓰기 · 터미널 · 코드 실행 없음) | `-t coding` 등 | `reference/toolsets-reference.md` |  |
| 플랫폼 묶음 | `hermes-cli`(전체), `hermes-acp`(clarify · cronjob · image_generate · TTS · computer_use · kanban 제외), `hermes-api-server`(clarify · TTS · computer_use · kanban 제외), `hermes-cron` · `hermes-telegram` · `hermes-slack` 등(= cli), `hermes-discord`(+discord 도구), `hermes-webhook`(web_search · web_extract · vision_analyze · clarify만), `hermes-gateway`(모든 플랫폼 합집합) | 플랫폼별 자동; `hermes tools`로 조정 | `reference/toolsets-reference.md` |  |
| 동적 묶음 | MCP 서버마다 묶음 하나, 플러그인이 등록하는 묶음, `config.yaml`의 사용자 정의 묶음, 와일드카드, `context_engine`(컨텍스트 엔진 플러그인이 채움) | `mcp_servers`, 플러그인, 사용자 정의 toolset 설정 | `reference/toolsets-reference.md` |  |

#### 코드 실행 · LSP · 도구 검색

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 코드 실행(`execute_code`) | 에이전트가 쓴 파이썬 스크립트가 RPC로 도구를 불러 여러 단계를 한 턴에 처리하고 `print()` 출력만 돌려줌. 스크립트에서 쓸 수 있는 도구 7개: `web_search`, `web_extract`, `read_file`, `write_file`, `search_files`, `patch`, `terminal`. 한도: 300초, stdout 50 KB, 도구 호출 50회. 모드 `project`(기본, 세션 작업 폴더 · 활성 venv) · `strict`(임시 폴더). 세션마다 파이썬 커널이 유지되어 변수가 남음(`reset: true`로 비움, 유휴 1800초 뒤 종료). 자식 환경에서 키 · 토큰 변수는 제거 | 도구 `execute_code`, `code_execution.mode`, `code_execution.timeout`, `code_execution.max_tool_calls`, `code_execution.kernel_idle_timeout` | user-guide/features/code-execution.md | 세션 커널(`kernel_idle_timeout`)은 v0.19.0 뒤(판 미확인) |
| LSP 진단 | `write_file` · `patch` 뒤 언어 서버(pyright, gopls, rust-analyzer, typescript-language-server, clangd 등 약 25개)의 진단을 받아 그 편집이 만든 오류만 보여 줌. git 작업 폴더에서만 동작, 신뢰하지 않은 작업 폴더는 제한, 실패하면 문법 검사만으로 되돌아감. 사용자 정의 서버 추가 가능 | 기본 켜짐. `lsp.enabled`, `lsp.wait_mode`, `lsp.wait_timeout`, `lsp.warmup_timeout`, `lsp.servers.<id>.disabled`, `hermes lsp status` · `list` · `install <id>` · `install-all` · `restart` · `which <id>` | user-guide/features/lsp.md | |
| 도구 검색(Tool Search) | MCP · 플러그인 도구의 스키마를 숨기고 다리 도구 3개(`tool_search`, `tool_describe`, `tool_call`)로 필요할 때만 불러 옴. 목록 예산은 컨텍스트의 `threshold_pct`%와 `listing_max_tokens` 중 작은 값. 일부 내장 도구도 `defer` 목록으로 미룸. 원격 커넥터(`connectors__<connector>__<tool>`)도 같은 검색으로 닿음 | `tools.tool_search.enabled`(`auto` · `on` · `off`), `threshold_pct`, `listing`, `listing_max_tokens`, `search_default_limit`, `max_search_limit`, `defer` | user-guide/features/tool-search.md | 커넥터 연동은 v0.19.0 뒤(판 미확인) |
| 도구 모음 · 터미널 백엔드 · 백그라운드 프로세스 | 내장 도구를 도구 모음(`web`, `terminal`, `file`, `browser`, `skills`, `memory`, `cronjob` 등)으로 묶어 플랫폼별로 켜고 끔. 터미널 실행 환경: `local`, `docker`, `ssh`, `singularity`(플러그인), `sprites`(플러그인), `modal`, `daytona`, `vercel_sandbox`. 백그라운드 프로세스를 `process` 도구(`list` · `poll` · `wait` · `log` · `kill` · `write`)로 관리 | `hermes chat --toolsets "web,terminal"`, `hermes tools`, `terminal(command=..., background=true)` | user-guide/features/tools.md | `vercel_sandbox`는 v0.20.0 |

### 3.6 위임 · 하위 에이전트

#### 위임 · 하위 에이전트

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 하위 에이전트 위임(`delegate_task`) | 새 대화 · 자기 터미널 세션을 가진 자식 에이전트를 띄우고 최종 요약만 부모에 돌려줌. 단일(`goal`, `context`) 또는 `tasks` 배열 병렬(기본 동시 10개, 하한 1 · 상한 없음, 넘으면 도구 오류). 자식은 부모의 도구 모음을 물려받고 `clarify` · `memory` · `send_message` · `cronjob_manage`는 못 씀 | 도구 `delegate_task`, `delegation.max_concurrent_children` | user-guide/features/delegation.md, guides/delegation-patterns.md | |
| 백그라운드 실행과 결과 전달 | 나중 메시지를 받을 수 있는 세션에서는 핸들을 바로 돌려주고 결과를 새 메시지로 넣음. 완료 이벤트는 `state.db`에 저장돼 재시작 뒤에도 전달(실행 재개는 아님). 그룹별로 따로 받기, 메신저에서 한 턴 안에 기다리기 선택 가능. 자식의 백그라운드 프로세스는 자식이 끝나면 종료되며 부모에게 인계 가능(자식당 최대 3개) | 기본 동작. `delegation.independent_completions`, `delegation.gateway_mode`(`auto` · `inline` · `background`), `delegation.surface_child_process_notifications`, `process_manage(action="handoff", ...)` | user-guide/features/delegation.md | `independent_completions`는 v0.19.0 뒤(판 미확인) |
| 구조화 출력 · 이미지 전달 | 작업마다 `output_schema`(JSON Schema)를 주면 자식의 최종 답을 검증하고 실패 시 한 번 고쳐 달라고 함(그래도 틀리면 `schema_valid: false`로 원문 유지). `images`로 최대 8개 이미지를 넘김. 작업 디렉터리의 프로젝트 컨텍스트 파일은 자식 프롬프트에 포함 | `delegate_task`의 `output_schema`, `images` | user-guide/features/delegation.md | v0.19.0 뒤(판 미확인) |
| 하위 에이전트 모델 지정 | 모든 자식을 다른 모델 · 제공자 · 엔드포인트로 돌림(전역 고정, 작업별 지정은 없음). 요청 설정 덮어쓰기 가능 | `delegation.model`, `delegation.provider`, `delegation.base_url`, `delegation.api_key`, `delegation.api_mode`, `delegation.request_overrides`, `delegation.compression_threshold_tokens` | user-guide/features/delegation.md | `request_overrides`는 판 미확인 |
| 위임 전략(`delegation.backend`) | 작업별로 경로를 고르게 하는 플러그인 전략. `model_map`(이름 붙인 모델 선택지)과 `profile_routes`(프로필로 실행)는 공식 `advanced-delegation` 플러그인 제공. 선택한 backend가 없으면 조용히 기본으로 바꾸지 않고 도구 오류 | `delegation.backend`, `delegation.backends.<name>`, `hermes delegation config`, `/delegation [default]`, 플러그인 API `ctx.register_delegation_provider()` | user-guide/features/delegation.md, developer-guide/delegation-provider-plugin.md | v0.22.0 |
| 작업물 검토(`/review`) | 최근 10개 메시지를 근거로 독립 하위 에이전트가 PR · diff · 문서를 검토하고 결과를 같은 세션에 돌려줌. 주 에이전트가 쓰던 스킬 최대 8개를 이어받음 | `/review [추가 지시]`, `auxiliary.review.provider` · `model` | user-guide/features/delegation.md | v0.23.0 |
| 깊이 제한 · 중첩 오케스트레이션 | 기본은 평평함(자식은 다시 위임 못 함). 깊이를 올리면 자식이 오케스트레이터가 됨. 한 번 실행(one-shot)은 자식 총 2개로 따로 제한 | `delegation.max_spawn_depth`(기본 1), `delegation.orchestrator_enabled`, `delegation.oneshot_max_children`(기본 2, 0=무제한) | user-guide/features/delegation.md | |
| 반복 한도 · 타임아웃 · 정체 감지 | 자식당 반복 한도 기본 250. 벽시계 타임아웃은 기본 없음(선택 시 무활동 기준). 진행이 멈춘 자식은 450초(도구 안에서는 1200초) 뒤 중단하고 120초 유예 후 `stalled`로 마감. 실패는 CLI · 메신저에 한 줄로 알림 | `delegation.max_iterations`, `delegation.child_timeout_seconds`(기본 0) | user-guide/features/delegation.md | |
| 실행 중 관찰 · 조정 · 이어가기 | `/agents`(별칭 `/tasks`) 트리, Ctrl+T 실시간 명단, 작업별 실시간 로그 파일. 부모가 같은 도구로 `list` · `steer` · `stop` · `continue`. 멈춘 자식은 기록이 남아 재시작 뒤에도 이어갈 수 있고(기본 48시간, 프로필당 32개), 켜면 게이트웨이가 한도 · 재시작으로 멈춘 자식을 스스로 재개(최대 2회, 360분 기한) | `/agents`, `delegate_task`의 `action` · `subagent_id` · `message`, `delegation.resumable_ttl_hours`, `delegation.max_resumable`, `delegation.auto_resume`, `delegation.auto_resume_deadline_minutes`, `tail -f ~/.hermes/cache/delegation/live/<delegation_id>/task-<n>.log` | user-guide/features/delegation.md | `continue` · `auto_resume`은 v0.19.0 뒤(판 미확인) |
| 하위 에이전트 worktree 격리 | 자식마다 `<repo>/.worktrees/subagent-<id>`에 자기 브랜치로 작업. 커밋 없고 깨끗하면 자동 정리, 아니면 보관 ref로 남김. git · 로컬 터미널에서만 동작, 아니면 조용히 공유 작업 폴더로 | `delegation.worktree_isolation: true` | user-guide/features/delegation.md | v0.19.0 뒤(판 미확인) |
| Mixture of Agents(MoA) | 가상 모델 제공자 `moa`. 참조 모델들이 먼저 조언하고 aggregator가 실제 응답 · 도구 호출을 함(비용 대부분은 aggregator). 조언 주기 `fanout`: `user_turn`(기본) · `per_iteration` · `every_n:N`. 조언 출력 개인정보 가림(`display` · `full`), 슬롯별 `reasoning_effort`. 프리셋의 aggregator는 다른 MoA 프리셋일 수 없음 | `/model <preset> --provider moa`, `/moa <prompt>`(한 번만), `hermes moa list` · `configure [name]` · `delete`, `moa.presets`, `moa.default_preset`, `moa.privacy_filter` | user-guide/features/mixture-of-agents.md | |

### 3.7 예약 · 자동화

#### 예약 · 자동화(cron · loop · 블루프린트)

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 예약 작업 만들기 | 한 번 또는 반복 작업을 새 에이전트 세션으로 실행. 게이트웨이가 60초마다 스케줄러를 돌림. 작업은 `~/.hermes/cron/jobs.json`, 출력은 `~/.hermes/cron/output/{job_id}/`. 웹훅 경로에 `cron_job`을 두면 외부 이벤트로도 실행. 프롬프트는 생성 · 수정 때 주입 · 유출 패턴 검사 | `/cron add "<일정>" "<프롬프트>"`, `hermes cron create "<일정>" "<프롬프트>" [--skill ...] [--name ...]`, 도구 `cronjob_manage`(문서 예시는 `cronjob(action="create", ...)`), 자연어 요청, `hermes gateway install` | user-guide/features/cron.md | 도구 이름 `cronjob_manage`는 v0.22.0 노트에 처음 나옴 |
| 일정 형식 · 반복 횟수 | 상대 지연(`in 30m`, 한 번), 간격(`every 2h`, `30m`), 자연어 요일 · 시각(`weekdays at 9am`, `every monday 9am`), cron 식(`0 9 * * 1-5`), ISO 시각. 한 번짜리는 1회, 나머지는 계속(`repeat`로 제한) | 일정 문자열, `repeat=N` | user-guide/features/cron.md | 자연어 요일 · 시각 형식은 v0.19.0 뒤(판 미확인) |
| 작업 생명주기 | 목록 · 일시정지 · 재개 · 수동 실행(비동기, 일회성 `prompt` 추가 가능) · 실행 중인 한 번만 멈추기 · 삭제 · 수정 · 한 번 tick. 멈춘 상태로 만들기, 전체 긴급 정지. 이름으로도 지정 가능. cron이 띄운 에이전트는 기본적으로 cron을 못 고침(선택으로 허용) | `/cron list` · `pause` · `resume` · `run` · `remove` · `edit`, `hermes cron list` · `pause` · `resume` · `run` · `cancel [--reason]` · `remove` · `edit` · `status` · `tick`, `hermes cron create ... --paused [--paused-reason]`, `hermes pause [--reason]` / `hermes resume`, `cron.allow_agent_scheduling: true` | user-guide/features/cron.md | `cancel` v0.23.0, `--paused` v0.22.0. `hermes pause` · `allow_agent_scheduling`은 판 미확인 |
| 전달 대상 | 최종 응답을 자동 전달: `origin`, `local`, 플랫폼 홈 채널(`telegram`, `discord`, `slack`, `whatsapp`, `signal`, `matrix`, `mattermost`, `email`, `sms`, `homeassistant`, `dingtalk`, `feishu`, `wecom`, `weixin`, `bluebubbles`, `qqbot`), 특정 채팅 · 토픽(`telegram:-100123:17585`), `inbox`, `bot-chat[:<profile>]`, `all`, 쉼표로 여러 곳. 나가는 내용은 비밀 가림. 전달 실패는 `delivery_failed`, 증거 없는 전달은 `UNVERIFIED`로 따로 기록 | `--deliver <target>` / `deliver=`, `TELEGRAM_CRON_THREAD_ID`, `cron.delivery.notify` | user-guide/features/cron.md | `bot-chat`은 v0.19.0 뒤(판 미확인) |
| 전달물에 답해 이어가기 · 응답 표식 | 전달된 결과를 대화로 만들어 답장으로 이어감(스레드 우선, 기본 꺼짐). `[SILENT]`면 전달 생략, 첫 줄 `[CRON_FAILURE]`면 실패로 기록. 머리말 · 꼬리말 감싸기를 전역 · 작업별로 끔 | `cron.mirror_delivery: true`, `attach_to_session`, `slack.cron_continuable_surface: in_channel`, `cron.wrap_response: false`, `--no-wrap-response` / `--wrap-response` / `--inherit-wrap-response` | user-guide/features/cron.md | `[CRON_FAILURE]` v0.22.0 |
| 작업별 설정(스킬 · 작업 폴더 · 시간대 · 모델 · 도구) | 스킬 여러 개 부착, 프로젝트 디렉터리에서 실행(컨텍스트 파일 로드), 작업별 시간대, 모델 고정(고정한 작업은 전역 fallback을 안 씀) 또는 cron 전용 기본 모델, 작업별 reasoning effort, 도구 모음 제한 | `--skill` / `--add-skill` / `--remove-skill` / `--clear-skills`, `--workdir <abs path>`, `--timezone <zone>`, `--model` · `--provider` · `--pin` · `--unpin`, `cron.model`, `cron.model_provider`, `enabled_toolsets=[...]`, `hermes tools`의 cron 플랫폼, `cron.max_parallel_jobs` | user-guide/features/cron.md | `--timezone` · `cron.model`은 v0.19.0 뒤(판 미확인) |
| 스크립트 전용 작업 · 실행 전 게이트 | LLM 없이 스크립트만 주기 실행하고 stdout을 그대로 전달(빈 출력은 조용히 넘어감, 0 아닌 종료는 경보). 일반 작업에서도 사전 스크립트가 마지막 줄에 `{"wakeAgent": false}`를 내면 에이전트 실행을 건너뜀. 스크립트 타임아웃 기본 3600초 | `hermes cron create "every 5m" --no-agent --script <file> --deliver <target>`, `no_agent=True`, `script=`, `cron.script_timeout_seconds`, `HERMES_CRON_SCRIPT_TIMEOUT`, `terminal.env_passthrough` | user-guide/features/cron.md, guides/cron-script-only.md | |
| 작업 잇기(`context_from` · `continuity`) | 다른 작업의 최근 출력을 프롬프트 앞에 붙임(여러 개 가능). `continuity`는 자기 직전 출력을 넣어 중복 보고를 줄임 | `context_from="<job_id>"` 또는 목록, `continuity=True`, `hermes cron create ... --continuity`, `hermes cron edit <job> --continuity` / `--no-continuity` | user-guide/features/cron.md | |
| 실행 이력 | 실행 시도를 `~/.hermes/cron/executions.db`에 `claimed` · `running` → `completed` · `failed` · `unknown`으로 기록. `unknown`은 자동 재실행하지 않음. systemd에서는 작업을 별도 scope 프로세스로 띄워 게이트웨이 재시작에 살아남게 함 | `hermes cron runs [job-id] --limit 20`(별칭 `history`), `cron.require_restart_safe_scope` | user-guide/features/cron.md | |
| 실패 처리 · 점검 | 실행 전 설정 검사(키 · 스킬 · 전달 대상 · MCP)로 막히면 `blocked_config`로 한 번만 알리고 LLM 호출 없음. 모델에 닿지 못한 실패는 5 · 15 · 30분 뒤 자동 재실행. 같은 오류는 사건(incident)으로 묶어 한 번만 알림(문서 예시 값 6시간 뒤 한 번 더, 0이면 매번 알림). 연속 실패 3회면 검토 권유. 제공자 사용량 창이 닫히면 작업 보류. 전체 작업 읽기 전용 점검 | `cron.preflight`, `cron.retry_unreachable`, `cron.failure_repeat_alert_hours`, `cron.failure_nudge_threshold`, `hermes cron incidents [--state ...]`, `hermes cron incidents ack <id>`, `hermes cron doctor` | user-guide/features/cron.md | v0.19.0 뒤(판 미확인) |
| 놓친 실행 처리 | 게이트웨이가 꺼져 놓친 반복 작업은 돌아왔을 때 한 번만 따라잡음. 따라잡기 창은 주기의 절반(2분~2시간), 작업별로 조정 · 끄기. 건너뛴 칸은 `missed ×N`으로 이력에 남음. 호스팅(관리형 cron) 환경에서는 `last_fire_error`와 따라잡기 sweep | `cron.catch_up_missed`, `--catch-up on` / `off`, `--grace-minutes N`, `cron.misfire_grace_minutes` | user-guide/features/cron.md | v0.23.0(`--catch-up` · `--grace-minutes` 기준). `misfire_grace_minutes`는 판 미확인 |
| 자동화 블루프린트(Automation Blueprints) | 미리 만든 자동화를 고르고 몇 칸만 채우면 cron 작업으로 등록(항상 확인 후 생성). 플러그인이 자기 블루프린트를 더할 수 있음(이름 앞에 플러그인 이름). 블루프린트는 `metadata.hermes.blueprint` 블록이 있는 스킬. 가이드에는 복사해 쓰는 예시(스케줄 · GitHub 이벤트 · API 호출 세 가지 트리거) | `/blueprint <name> [key=value]`, 대시보드 · Desktop Cron 페이지의 Blueprints 탭, `ctx.register_automation_blueprint()` | reference/automation-blueprints-catalog.mdx, guides/automation-blueprints.md | |

### 3.8 작업 관리(kanban)

#### 작업 관리(kanban)

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| Kanban 보드 · 작업 모델 | 프로필들이 함께 쓰는 SQLite 작업 보드. 작업 상태 `triage` · `todo` · `ready` · `running` · `blocked` · `review` · `done` · `archived`. 부모 → 자식 링크(부모가 모두 `done`이면 `todo → ready`), 댓글 스레드, 작업 폴더 종류 `scratch` · `dir:<path>` · `worktree`, 보드 여러 개(보드마다 DB 분리), tenant 네임스페이스, 파일 첨부(건당 25 MB). 한 호스트 전용 | `hermes kanban init`, `hermes kanban create "<title>" --assignee <profile> [--parent <id>] [--workspace ...] [--tenant ...] [--priority N] [--idempotency-key KEY]` | user-guide/features/kanban.md | |
| 디스패처(작업 배정 루프) | 게이트웨이 안에서 60초마다 돌며 만료된 claim · 죽은 워커를 회수하고 `ready` 작업을 담당 프로필(`hermes -p <assignee> chat -q ...`)로 띄움. 동시 실행 상한(전체 · 프로필별), 시작 시각 예약(`scheduled_at`), 게이트웨이가 여럿이면 하나만 디스패처를 가짐 | `hermes gateway start`, `kanban.dispatch_in_gateway`, `kanban.dispatch_interval_seconds`, `kanban.max_in_progress`, `kanban.max_in_progress_per_profile`, `kanban.max_spawn`, `kanban.dispatch_profiles`, `kanban.default_workdir`, `HERMES_KANBAN_DISPATCH_IN_GATEWAY=false`, `hermes kanban dispatch [--dry-run]`, `--scheduled-at` | user-guide/features/kanban.md, user-guide/features/kanban-multi-gateway.md, user-guide/features/kanban-worker-lanes.md | `kanban.dispatch_profiles`는 v0.19.0 뒤(판 미확인) |
| 워커용 kanban 도구 | 워커는 CLI가 아니라 도구로 보드를 다룸: `kanban_show`, `kanban_list`, `kanban_complete`, `kanban_request_review`, `kanban_request_changes`, `kanban_block`, `kanban_heartbeat`, `kanban_comment`, `kanban_attach`, `kanban_attach_url`, `kanban_attachments`, `kanban_create`, `kanban_link`. 반복 한도 90% 근처에서 마감 알림 한 번 | 디스패처가 띄운 워커는 자동. 채팅 프로필은 `hermes -p <profile> tools enable kanban [--platform <name>]` | user-guide/features/kanban.md | `kanban_request_review`는 v0.21.2 노트에 처음 나옴 |
| 사람용 명령과 알림 | CLI와 같은 동사를 채팅 · 메신저에서도 사용. 목록 · 보기 · 배정 · 댓글 · 완료 · 차단 · 해제 · 보관 · 실시간 보기 · 통계 · 실행 이력 · 로그 · 정리. 메신저에서 만든 작업은 그 채팅이 완료 · 차단 알림을 자동 구독(전달 방식 `notify` · `notify+wake` · `wake`) | `hermes kanban list` · `show` · `assign` · `comment` · `complete` · `block` · `unblock` · `archive` · `watch` · `tail` · `stats` · `runs` · `log` · `gc` · `diagnostics`, `/kanban <action>`, `hermes kanban notify-subscribe` · `notify-list` · `notify-unsubscribe` | user-guide/features/kanban.md, user-guide/features/kanban-multi-gateway.md | |
| 자동 분해 · 스웜 · 목표 모드 | Triage 칸에 넣은 작업을 디스패처가 자동 분해(tick당 기본 3개)하거나 수동으로 명세화. 루트 · 병렬 워커 · 검증 · 종합 카드 그래프를 한 번에 생성. 카드를 목표 모드로 돌려 여러 턴 반복(기본 20턴). 작업별 스킬 · 모델 지정 | `kanban.auto_decompose`, `kanban.auto_decompose_per_tick`, `kanban.auto_promote_children`, `hermes kanban specify [<id> / --all]`, `hermes kanban swarm "<goal>" --workers a,b --verifier r --synthesizer w`, `--goal [--goal-max-turns N]`, `--skill <name>`, `--model` · `--provider` | user-guide/features/kanban.md | |
| 검토 흐름 · PR 완료 계약 | 같은 카드에서 검토 요청 → `review` 상태 → 검토자가 변경 요청하면 원 구현자에게 돌아감. 기본은 담당 프로필을 번들 `sdlc-review` 스킬로 띄워 검토. PR 작업은 생성 때 완료 계약을 선언하고 완료 시 `metadata.published_pr`을 넘김 | `hermes kanban request-review <id>`, `hermes kanban request-changes <id> "<변경>"`, `hermes kanban reopen-review <id>`, `kanban.review_dispatch`, `--completion-contract OWNER/REPO` | user-guide/features/kanban.md | |
| 재시도 · 회로 차단 · 이벤트 기록 | 시도마다 실행 행 하나. 연속 실패 N회면 `gave_up`으로 자동 차단, 같은 이유로 반복 차단되면 `block_loop_detected`, 인증 · 할당량 오류 뒤에는 재실행 보류(`respawn_guarded`), 최대 실행 시간 초과 · 4시간 무응답 감지. 모든 전이는 `task_events`에 남음(`created`, `claimed`, `completed`, `blocked`, `spawned`, `crashed`, `timed_out`, `stale` 등). 플러그인 훅으로도 관찰 | `--max-retries N`, `--max-runtime 30m`, `hermes kanban heartbeat <id>`, `hermes kanban promote <id>`, `kanban.dispatch_stale_timeout_seconds`, `hermes kanban watch --kinds ...` | user-guide/features/kanban.md | |

### 3.9 메신저 · 게이트웨이

#### 지원 플랫폼

| 플랫폼 | 연결 방식 | 플랫폼 고유 기능 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|---|
| Telegram | Bot API long polling(기본) 또는 webhook 모드 · 번들※ | 대시보드/데스크톱 "Create with QR"로 봇 생성, 포럼 토픽, DM 토픽(`dm_topics`), 사용자 주도 다중 세션 DM(`/topic`), 그룹 토픽별 skill binding(`group_topics`), 네이티브 draft 스트리밍, Rich Messages(`sendRichMessage`), 인라인 명령 검색(`@봇이름 검색어`), 앨범 묶음, 연락처 · 위치 · 스티커 수신, 음성 STT/TTS, 20MB 초과 파일(로컬 Bot API 서버), `guest_mode`, 처리 상태 반응 이모지, 턴 동안 메시지 고정, 인라인 키보드 clarify · `/model` 선택, DoH fallback IP(`TELEGRAM_FALLBACK_IPS`), cold-boot 대기 큐, 그룹 관찰만 하기 | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ALLOWED_USERS`; webhook 모드는 `TELEGRAM_WEBHOOK_URL` + `TELEGRAM_WEBHOOK_SECRET` | user-guide/messaging/telegram.md | (플랫폼은 v0.19.0에 있음. Create with QR · 인라인 명령 검색 · cold-boot 큐는 v0.19.0 뒤(판 미확인)) |
| Discord | Discord Gateway WebSocket(discord.py) · 번들※ | 서버 채널은 @mention 필요 · 자유 응답 채널, 자동 스레드(`DISCORD_AUTO_THREAD`), 포럼 채널에 자동 스레드 글, skill을 네이티브 슬래시 명령으로 등록(`DISCORD_COMMAND_SYNC_POLICY`), 역할 기반 허용(`DISCORD_ALLOWED_ROLES`), `@everyone`/`@here` 멘션 차단, 봇 간 핸드오프(`DISCORD_ALLOW_BOTS`), 음성 채널 · ambient 효과, 모든 파일 형식 수신, 반응(`DISCORD_REACTIONS`), `/model` 선택 UI | `DISCORD_BOT_TOKEN`, `DISCORD_ALLOWED_USERS`; `DISCORD_REQUIRE_MENTION`, `DISCORD_FREE_RESPONSE_CHANNELS` | user-guide/messaging/discord.md | |
| Slack | Socket Mode WebSocket(`slack-bolt` / `slack_sdk`), 공개 URL 불필요 · 번들※ | 모든 명령이 네이티브 슬래시 명령, 스레드 안에서는 `!cmd` 접두사, 슬래시 응답은 ephemeral, 상태 줄("is thinking..." · 도구별 live status), 네이티브 스트리밍(`chat.startStream`), 네이티브 task card(`platforms.slack.extra.native_task_cards`), `allow_bots`, `slack.reaction_triggers`, 다중 워크스페이스(`SLACK_BOT_TOKEN` 쉼표 목록), 채널별 prompt · skill binding, clarify 버튼 | `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`, `SLACK_ALLOWED_USERS` | user-guide/messaging/slack.md | (플랫폼은 v0.19.0에 있음. 네이티브 스트리밍 · task card는 v0.21.0) |
| WhatsApp (Baileys) | 내장 Baileys 브리지(WhatsApp Web 세션 에뮬레이션, 공식 API 아님) · 번들※ | 두 모드(별도 봇 번호 / 개인 self-chat), 프로필별 페어링(`hermes -p work whatsapp`), 네이티브 poll · clarify-as-poll · 위치(bot 모드), 메시지 묶음(debounce), 인용 답장, 그룹 정책(`whatsapp.group_policy`, `whatsapp.group_allow_from`), 음성 메시지, customer-facing bot 설정 | `hermes gateway setup`에서 WhatsApp 선택; `WHATSAPP_ENABLED`, `WHATSAPP_MODE`, `WHATSAPP_ALLOWED_USERS` | user-guide/messaging/whatsapp.md | |
| WhatsApp Cloud | Meta 공식 WhatsApp Business Cloud API, 공개 HTTPS webhook으로 수신 · 번들 plugin | 네이티브 버튼(clarify는 1–3개 quick-reply / 4개 이상 목록, 위험 명령 승인, 슬래시 확인), 음성 노트 STT · ffmpeg로 네이티브 voice-note 전송, 작은 텍스트 문서 인라인(100KB까지), 답장 문맥, 읽음 표시 · typing | `hermes whatsapp-cloud`(마법사); `WHATSAPP_CLOUD_ACCESS_TOKEN`, `WHATSAPP_CLOUD_PHONE_NUMBER_ID`, `WHATSAPP_CLOUD_APP_SECRET`, `WHATSAPP_CLOUD_VERIFY_TOKEN`, `WHATSAPP_CLOUD_ALLOWED_USERS` | user-guide/messaging/whatsapp-cloud.md | plugin으로 옮김 v0.23.0(번들 plugin) |
| Signal | signal-cli 데몬 HTTP 모드: SSE로 수신, JSON-RPC로 송신(`httpx`) · 번들 plugin | 네이티브 서식 · 인용 답장 · 반응, Note to Self(단일 번호), 전화번호 가림, SSE 자동 재연결, 그룹 허용(`SIGNAL_GROUP_ALLOWED_USERS`) | `SIGNAL_HTTP_URL`, `SIGNAL_ACCOUNT`, `SIGNAL_ALLOWED_USERS` | user-guide/messaging/signal.md | plugin으로 옮김 v0.23.0(번들 plugin) |
| SMS | Twilio API + 수신 webhook · 번들※ | plain text만(markdown 제거), 1600자 분할, 자기 번호 echo 방지, `X-Twilio-Signature`(HMAC-SHA1) 검증, 전화번호 가림 | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `SMS_ALLOWED_USERS`, `SMS_WEBHOOK_URL`, `SMS_WEBHOOK_PORT` | user-guide/messaging/sms.md | |
| Email | IMAP 폴링(기본 15초) + SMTP, Python 표준 라이브러리 · 번들※ | 스레드로 답장, 제목을 문맥에 포함, 첨부 수신 · 건너뛰기, 모르는 발신자는 무시(페어링은 명시적으로 켜야 함), `EMAIL_AUTHSERV_ID` | `EMAIL_ADDRESS`, `EMAIL_PASSWORD`, `EMAIL_IMAP_HOST`, `EMAIL_SMTP_HOST`, `EMAIL_ALLOWED_USERS`, `EMAIL_POLL_INTERVAL` | user-guide/messaging/email.md | |
| Matrix | Matrix homeserver sync · 번들※ (`matrix` extra는 Linux 전용, macOS/Windows는 Proxy Mode) | 초대 자동 수락, MSC3440 스레드 · 자동 스레드(`MATRIX_AUTO_THREAD`, `MATRIX_DM_AUTO_THREAD`), E2EE(`MATRIX_E2EE_MODE`) · cross-signing, 반응으로 승인 · `/model` 선택(`MATRIX_APPROVAL_REQUIRE_SENDER`), `!command` 별칭, 스레드형 thinking/tool pane, LaTeX(`data-mx-maths`), 방 단위 세션(`MATRIX_SESSION_SCOPE`), `MATRIX_ALLOWED_ROOMS`, 오프라인 중 메시지 처리 opt-in | `MATRIX_HOMESERVER`, `MATRIX_USER_ID`, `MATRIX_PASSWORD`(또는 access token), `MATRIX_ALLOWED_USERS`; `MATRIX_REQUIRE_MENTION`, `MATRIX_FREE_RESPONSE_ROOMS`; `matrix:` 블록 | user-guide/messaging/matrix.md | (플랫폼은 v0.19.0에 있음. LaTeX는 v0.21.2) |
| Mattermost | REST API v4 + WebSocket(`aiohttp`) · 번들※ | 답장 모드(`MATTERMOST_REPLY_MODE`, thread), 채널은 @mention 필요(`MATTERMOST_REQUIRE_MENTION`, `MATTERMOST_FREE_RESPONSE_CHANNELS`), `allowed_channels`, 채널별 prompt | `MATTERMOST_URL`, `MATTERMOST_TOKEN`, `MATTERMOST_ALLOWED_USERS` | user-guide/messaging/mattermost.md | |
| Microsoft Teams | Teams가 공개 HTTPS webhook을 호출(dev tunnel 또는 도메인 필요) · plugin(페이지가 "bundled adapter" · "existing Teams plugin"이라고 적음) | DM은 항상 응답, 그룹 채팅 · 채널은 @mention, 위험 명령 승인을 Adaptive Card 버튼 4개로, 회의 요약 전달 | `TEAMS_CLIENT_ID`, `TEAMS_CLIENT_SECRET`, `TEAMS_TENANT_ID`, `TEAMS_ALLOWED_USERS` | user-guide/messaging/teams.md | |
| Teams Meetings | MS Graph webhook 이벤트 수신 → transcript 우선, 없으면 녹화 + STT → 요약을 Teams로 · 카탈로그 plugin `teams-pipeline`(opt-in) | 전달 모드 `incoming_webhook` / `graph`, `hermes teams-pipeline run <job-id>`로 재요약, `notion` · `linear` 설정은 읽지만 아직 전달하지 않음 | `hermes plugins install teams-pipeline --enable`; `MSGRAPH_TENANT_ID`, `MSGRAPH_CLIENT_ID`, `MSGRAPH_CLIENT_SECRET`, `MSGRAPH_WEBHOOK_ENABLED`; `platforms.teams.extra.delivery_mode` | user-guide/messaging/teams-meetings.md | plugin으로 옮김(번들 `teams_pipeline` → 카탈로그 `teams-pipeline`) v0.19.0 뒤(판 미확인) |
| Google Chat | Cloud Pub/Sub pull 구독으로 수신 + Chat REST API로 송신, 공개 URL 불필요 · 번들※ | clarify 질문을 인터랙티브 카드로, working-state marker 설정, 파일 업로드용 사용자별 인증 절차(서비스 계정은 `media.upload` 불가) | `GOOGLE_CHAT_PROJECT_ID`, `GOOGLE_CHAT_SUBSCRIPTION_NAME`, `GOOGLE_CHAT_SERVICE_ACCOUNT_JSON`, `GOOGLE_CHAT_ALLOWED_USERS` | user-guide/messaging/google_chat.md | |
| LINE | LINE Messaging API(`LINE_PUBLIC_URL`) · 번들 plugin(`plugins/platforms/line/`) | 1:1은 항상 응답, 그룹 · 룸은 allowlist에 있을 때만, 느린 응답 시 reply token으로 Template Buttons 말풍선(`LINE_SLOW_RESPONSE_THRESHOLD`, 기본 `45`) | `LINE_CHANNEL_ACCESS_TOKEN`, `LINE_CHANNEL_SECRET`, `LINE_ALLOWED_USERS`, `LINE_ALLOWED_GROUPS`, `LINE_ALLOWED_ROOMS` | user-guide/messaging/line.md | |
| IRC | IRC 프로토콜 직접(stdlib `asyncio`, TLS) · 번들※ | plain text만(`PRIVMSG`, 긴 메시지 분할), NickServ IDENTIFY(`IRC_NICKSERV_PASSWORD`), 채널 = 그룹 · PM = DM | `IRC_SERVER`, `IRC_CHANNEL`, `IRC_NICKNAME` 또는 `gateway.platforms.irc.enabled: true` + `extra` | user-guide/messaging/irc.md | |
| ntfy | HTTP pub-sub(`httpx`), `ntfy.sh` 또는 self-host · 번들※ | 토픽 이름이 곧 신원(`title`은 인증에 쓰지 않음), 보내기 전용 설정(`NTFY_PUBLISH_TOPIC`), `NTFY_MARKDOWN`, 4096자 제한, 스레드 · 첨부 · typing 없음 | `NTFY_TOPIC`, `NTFY_ALLOWED_USERS`, `NTFY_SERVER_URL`, `NTFY_TOKEN` | user-guide/messaging/ntfy.md | |
| SimpleX | `simplex-chat` CLI 데몬에 WebSocket(`ws://127.0.0.1:5225`) · 번들※ | 영구 사용자 ID 없음(연결별 opaque ID), 그룹은 기본 무시(opt-in `SIMPLEX_GROUP_ALLOWED`), 첨부, `hermes send` 대상 | `SIMPLEX_WS_URL`, `SIMPLEX_ALLOWED_USERS`, `SIMPLEX_HOME_CHANNEL` | user-guide/messaging/simplex.md | |
| BlueBubbles (iMessage) | 항상 켜진 Mac의 BlueBubbles Server + webhook · 번들 plugin | tapback 반응 · typing · 읽음 표시(Private API helper 필요), 이메일/전화번호로 채팅 지정, 이미지 · 음성 · 영상 · 문서 | `BLUEBUBBLES_SERVER_URL`, `BLUEBUBBLES_PASSWORD`, `BLUEBUBBLES_ALLOWED_USERS` | user-guide/messaging/bluebubbles.md | plugin으로 옮김 v0.23.0(번들 plugin) |
| Photon (iMessage) | Photon 관리형 서비스에 gRPC 스트림(`spectrum-ts` SDK를 Node sidecar로 실행, loopback), webhook · 공개 URL 없음 · plugin | 무료 공유 회선 / Business 전용 번호, 발신 첨부 지원 · 수신 첨부는 메타데이터만, 그룹 멘션(`PHOTON_REQUIRE_MENTION`, `PHOTON_MENTION_PATTERNS`) | `hermes photon setup --phone +15551234567` 또는 `hermes gateway setup`; `PHOTON_ALLOWED_USERS` | user-guide/messaging/photon.md | |
| Home Assistant | WebSocket으로 `state_changed` 이벤트 구독 + REST API 도구 · 카탈로그 plugin `homeassistant` | 이벤트 필터(`watch_domains`, `watch_entities`), 도구 4개(`ha_list_entities`, `ha_get_state`, `ha_list_services`, `ha_call_service`), cron · webhook 전달 대상 | `hermes plugins install homeassistant`; `HASS_TOKEN`, `HASS_URL`, `HASS_HOME_CHANNEL` | user-guide/messaging/homeassistant.md | plugin으로 옮김 v0.22.0 |
| Open WebUI (API server) | Open WebUI가 Hermes의 OpenAI 호환 API 서버(Chat Completions 또는 Responses)에 접속 · 번들※ | 프로필마다 다른 포트의 API 서버로 다중 사용자 구성 | `hermes config set API_SERVER_ENABLED true`, `hermes config set API_SERVER_KEY <key>`, `API_SERVER_PORT` | user-guide/messaging/open-webui.md | |
| Raft | 로컬 wake-channel 브리지 → loopback `POST /wake`(내용 없는 wake hint), 메시지 읽기 · 답장은 에이전트가 Raft CLI로 · 번들※ | 어댑터는 Raft 자격 증명을 갖지 않음(세션별 브리지 토큰만), 내용이 담긴 payload는 거부 | `RAFT_PROFILE` (설정하면 자동으로 켜짐) | user-guide/messaging/raft.md | |
| Buzz | 수신은 NIP-42 인증 Nostr WebSocket(안 되면 CLI 폴링), 송신은 `buzz` CLI · 번들 plugin | 채널에서는 호출(`@name`, npub, hex pubkey)될 때만 응답, 스레드 답장(NIP-10, `reply_in_thread`), 수신 첨부를 인증된 신원으로 받아 캐시, event id 중복 제거, transport `auto` / `websocket` / `poll`. 다른 연결 방식 둘: Buzz Desktop managed runtime, `buzz-acp` ACP 브리지 | `hermes gateway setup`에서 Buzz 선택; `BUZZ_PRIVATE_KEY`, `BUZZ_RELAY_URL`, `BUZZ_TRANSPORT` | user-guide/messaging/buzz.md, integrations/buzz.md | v0.20.0 |
| A2A (Agent-to-Agent) | HTTP JSON-RPC 2.0(A2A v1.0), Agent Card `GET /.well-known/agent-card.json` · plugin | 양방향: 다른 A2A 에이전트를 도구로 호출(`a2a` toolset, 기본 꺼짐) + 다른 에이전트가 Hermes에 task 전송. 토큰이 없으면 `127.0.0.1`만 바인드(`A2A_HOST`, `A2A_BEARER_TOKEN`) | `hermes gateway setup`에서 A2A 선택 또는 `gateway.platforms.a2a.enabled: true`(`extra.port: 9900`); `hermes tools enable a2a --platform cli` | user-guide/messaging/a2a.md | v0.20.0 |
| Hermes Relay (실험적) | 게이트웨이가 connector로 나가는 인증 WebSocket 하나(인바운드 포트 없음) · 번들※ | 플랫폼 봇 토큰은 connector가 보유, 가능한 동작을 handshake에서 협상(`supported_ops`), 미디어 양방향. Discord · Telegram · Slack · WhatsApp 등을 앞단에 둠 | `hermes gateway enroll --token <enrollment-token> --connector-url wss://connector.example.com/relay`; `GATEWAY_RELAY_URL` | user-guide/messaging/relay.md | |
| MS Graph webhook | Microsoft Graph change notification을 받는 HTTP listener(기본 포트 `8646`, `/msgraph/webhook`) · 번들※ | 수신 전용(채팅 봇 아님), 주 사용처는 Teams 회의 요약 pipeline | `platforms.msgraph_webhook.enabled: true` + `extra.client_state`; `MSGRAPH_WEBHOOK_ENABLED` | user-guide/messaging/msgraph-webhook.md | |
| Webhooks | HTTP 서버(기본 포트 `8644`)가 POST 수신 → 에이전트 실행 · 번들※ | 아래 "웹훅 · 외부 트리거" 표 참고 | `WEBHOOK_ENABLED=true` | user-guide/messaging/webhooks.md | |
| Feishu / Lark | 공식 카탈로그 plugin `feishu`(`FEISHU_CONNECTION_MODE`) — 설정 안내는 plugin 저장소 | 문서 댓글 도구(`feishu_doc_read`, `feishu_drive_list_comments`, `feishu_drive_reply_comment`, `feishu_drive_add_comment` 등) | `hermes plugins install feishu` 또는 `hermes gateway setup`에서 선택; `FEISHU_APP_ID`, `FEISHU_APP_SECRET` | user-guide/messaging/feishu.md | plugin으로 옮김 v0.23.6 |
| DingTalk | Stream Mode 봇 · Hermes Labs plugin `dingtalk`(지원 없음) | AI Cards, QR-code 설정 | `hermes plugins install dingtalk`(`--enable`); `DINGTALK_CLIENT_ID`, `DINGTALK_CLIENT_SECRET` | user-guide/messaging/dingtalk.md | plugin으로 옮김 v0.23.6 |
| WeCom (AI Bot) | WebSocket(`WECOM_WEBSOCKET_URL`) · Hermes Labs plugin `wecom`(지원 없음) | `WECOM_DM_POLICY`, `WECOM_GROUP_POLICY` | `hermes plugins install wecom`(`--enable`); `WECOM_BOT_ID`, `WECOM_SECRET` | user-guide/messaging/wecom.md | plugin으로 옮김 v0.19.0 뒤(판 미확인) |
| WeCom Callback | self-built app callback(`WECOM_CALLBACK_HOST`, `WECOM_CALLBACK_PORT`), 플랫폼 이름 `wecom_callback` · 같은 `wecom` Labs plugin | 문서에 없음(plugin 저장소로 안내) | `hermes plugins install wecom`; `WECOM_CALLBACK_CORP_ID`, `WECOM_CALLBACK_CORP_SECRET`, `WECOM_CALLBACK_AGENT_ID`, `WECOM_CALLBACK_TOKEN`, `WECOM_CALLBACK_ENCODING_AES_KEY` | user-guide/messaging/wecom-callback.md | plugin으로 옮김 v0.19.0 뒤(판 미확인) |
| Weixin (WeChat) | Tencent iLink Bot API, QR 로그인 · 공식 카탈로그 plugin `weixin`(기본 설치) | 개인 WeChat 계정 연결(WeCom과 다름) | `hermes gateway setup`에서 Weixin 선택 후 QR 스캔; 재설치는 `hermes plugins install weixin` | user-guide/messaging/weixin.md | plugin으로 옮김 v0.23.0(번들 plugin), v0.23.6(core 밖 카탈로그 plugin) |
| QQ Bot | Official QQ Bot API v2 · 공식 카탈로그 plugin `qqbot`(기본 설치) | C2C, 그룹 @-mention, guild · DM, 음성 전사 | `QQ_APP_ID`, `QQ_CLIENT_SECRET`(설정 전에는 idle); 재설치는 `hermes plugins install qqbot` | user-guide/messaging/qqbot.md | plugin으로 옮김 v0.23.0(번들 plugin), v0.23.6(core 밖 카탈로그 plugin) |
| Yuanbao | Hermes Labs plugin `yuanbao`(지원 없음) — 연결 방식은 문서에 없음 | `yb_*` 도구(`yb_query_group_info`, `yb_query_group_members`, `yb_send_dm`, `yb_search_sticker`, `yb_send_sticker`) | `hermes plugins install yuanbao`; `YUANBAO_APP_ID`, `YUANBAO_APP_SECRET` | user-guide/messaging/yuanbao.md | plugin으로 옮김 v0.23.0(번들 plugin); Labs plugin으로 옮긴 판은 v0.19.0 뒤(판 미확인) |

#### 게이트웨이 공통 기능

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 게이트웨이 프로세스 | 한 개의 백그라운드 프로세스가 설정된 모든 플랫폼에 연결하고, 채팅별 세션 저장소 · cron 스케줄러(60초마다 tick) · 음성 메시지 전달을 맡는다 | `hermes gateway` (포그라운드 실행) | user-guide/messaging/index.md |  |
| 대화형 설정 마법사 | 화살표 키로 플랫폼을 골라 설정하고, 이미 설정된 플랫폼을 보여 주며, 끝나면 게이트웨이 시작/재시작을 제안한다 | `hermes gateway setup` | user-guide/messaging/index.md |  |
| 서비스로 설치 · 시작 · 중지 · 상태 | Linux systemd 사용자 서비스(또는 부팅 시 시스템 서비스), macOS launchd, Windows 예약 작업(`Hermes_Gateway`, 로그온 시 실행)으로 등록 | `hermes gateway install` / `sudo hermes gateway install --system` / `hermes gateway start` / `hermes gateway stop` / `hermes gateway status` / `hermes gateway status --system` | user-guide/messaging/index.md |  |
| 재시작 드레인 | 진행 중인 턴이 끝날 때까지 기다렸다가 재시작(SIGUSR1). `systemctl reload hermes-gateway`도 같은 드레인 재시작으로 매핑. 직접 `systemctl restart`/`stop`은 계획된 중지로 기록되어 exit 0 | `hermes gateway restart`; `agent.restart_after_turn_timeout`, `agent.restart_drain_timeout` (기본 `0`) | user-guide/messaging/index.md | v0.19.0 뒤(판 미확인) |
| 재시작 알림 | 재시작 · 종료 때 각 플랫폼 홈 채널에 "shutting down"/"online" 알림을 한 쌍으로 보낸다. `--replace` 인수인계는 보내지 않음 | `gateway.platforms.<name>.gateway_restart_notification` (기본 `true`) + `home_channel` | user-guide/messaging/index.md |  |
| 재시작 뒤 세션 자동 재개 | 종료 때 진행 중이던 턴만 `restart_interrupted`로 표시해 다음 시작 때 한 번 재개. 3회 이상 연속 재시작에 걸친 세션은 자동 중단(stuck-loop) | 설정 없음(기본 켜짐). 신선도는 `agent.gateway_auto_continue_freshness` (기본 `3600`) | user-guide/messaging/index.md, developer-guide/gateway-session-lifecycle.md |  |
| 전달 장부(delivery ledger) | 최종 응답을 `state.db`에 기록해 두고, 전송 확인 전에 죽으면 다음 부팅 때 다시 보낸다(at-least-once). 전송 도중이었으면 "♻️ Recovered reply" 머리말. flood control · 5xx는 백오프 후 재시도, 3회 · 24시간 한도 | 기본 켜짐. 끄기: `gateway.delivery_ledger: false` | user-guide/messaging/index.md |  |
| 사용자 허용 목록 | 허용 목록에 없고 페어링도 안 된 사용자는 기본 거부 | `TELEGRAM_ALLOWED_USERS` 등 `<PLATFORM>_ALLOWED_USERS`, `GATEWAY_ALLOWED_USERS`, `GATEWAY_ALLOW_ALL_USERS=true` | user-guide/messaging/index.md |  |
| DM 페어링 | 모르는 사용자가 DM을 보내면 1회용 코드(1시간 만료, rate limit)를 받고, 운영자가 승인. Email은 명시적으로 켜야 함 | `hermes pairing approve telegram <code>` / `hermes pairing list` / `hermes pairing revoke telegram <id>` | user-guide/messaging/index.md |  |
| 관리자 / 일반 사용자 구분 | 허용된 사용자를 scope(DM, 그룹/채널)별로 admin과 user로 나눠 슬래시 명령을 제한. 승인 프롬프트 응답도 `/approve` 실행으로 취급 | `gateway.platforms.<p>.extra.allow_admin_from`, `user_allowed_commands`, `group_allow_admin_from`, `group_user_allowed_commands`; 확인은 `/whoami` | user-guide/messaging/index.md |  |
| 채팅에서 위험 명령 승인 | 대기 중인 위험 명령을 채팅에서 승인/거부. 지원 플랫폼(Telegram, Discord, Slack, Matrix, Feishu, Teams, WhatsApp Cloud, QQ Bot, relay)은 네이티브 버튼 | `/approve`, `/deny`; 응답자 제한은 `approvals.approvers` | user-guide/messaging/index.md | v0.19.0 뒤(판 미확인) |
| 다른 봇 처리 · 봇 루프 방지 | 봇 발신자는 `*_ALLOW_BOTS`로만 허용, 런타임 알림은 보내지 않음. 사람의 마지막 메시지 뒤 `max_hops`(기본 4)개 봇 메시지에서 교환 종료 | `<platform>.bot_users`, `*_ALLOW_BOTS`, `gateway.bot_loop_guard` (`max_hops`, `bot_replies_expect_reply`, `enabled: false`) | user-guide/messaging/index.md | v0.23.0 |
| 세션 지속(시간 기반 리셋 없음) | 게이트웨이 대화는 무활동 · 일 경계로 리셋되지 않음. 새 대화는 명시적으로만. 레거시 `session_reset` 설정은 core가 무시하고 경고 | `/new` 또는 `/reset`. 시간 기반 리셋은 `hermes plugins install hermes-session-reset-policy` | user-guide/messaging/index.md, developer-guide/gateway-session-lifecycle.md | v0.22.0 |
| 채팅 · 스레드 · 사용자별 세션 키 | 세션 키 `agent:main:{platform}:{chat_type}[:{chat_id}][:{thread_id}][:{participant_id}]`. DM은 항상 개인, 그룹/채널은 사용자별 격리(기본), 스레드는 공유(기본) | `group_sessions_per_user` (기본 `true`), `thread_sessions_per_user` (기본 `false`); 정리 주기 `session_store_max_age_days` (기본 `90`) | developer-guide/gateway-session-lifecycle.md |  |
| 지난 세션 찾기 · 재개 | 현재 채팅의 이름 붙은 세션 목록, 번호/이름/id로 재개, 검색. `/resume all`은 admin 전용 | `/resume`, `/resume full`, `/resume search <query>`, `/resume all`, `/title [name]` | user-guide/messaging/index.md | v0.19.0 뒤(판 미확인) |
| `/model` 세션 고정 | 채팅에서 바꾼 모델이 세션 저장소에 남아 게이트웨이 재시작 뒤에도 유지 | `/model [provider:model]`, `/model reset`, `/model <name> --global`, `/model <name> --once` | user-guide/messaging/index.md | v0.23.0 |
| 채널별 모델 · 시스템 프롬프트 | 한 게이트웨이에서 채널/스레드 id별로 모델 · provider · system prompt · idle compaction을 다르게. 스레드는 부모 채널 설정 상속 | `platforms.<platform>.channel_overrides.<id>` (`model`, `provider`, `system_prompt`, `allow_silence`, `idle_compact_after_seconds`) | user-guide/messaging/index.md | v0.19.0 뒤(판 미확인) |
| 침묵 토큰 | 최종 응답 전체가 지원 토큰이면 채팅으로 아무것도 보내지 않음(기록에는 남음). 사람 메시지에는 기본적으로 짧은 안내로 대체 | 에이전트가 `[SILENT]` / `SILENT` / `NO_REPLY` / `NO REPLY` 출력 | user-guide/messaging/index.md |  |
| 플랫폼 · 방별 침묵 허용 | 멘션 · 직접 호출된 경우에도 토큰만 있는 턴을 조용히 넘기도록 플랫폼 또는 방 단위로 허용 | `platforms.<platform>.allow_silence: true`, `channel_overrides.<id>.allow_silence` | user-guide/messaging/index.md | v0.23.0 |
| 바쁠 때 온 메시지 처리 | 기본은 진행 중인 턴을 방향 전환(interrupt, 도구는 다음 결과 경계까지 실행). `queue`는 다음 턴으로 대기, `steer`는 다음 도구 호출 뒤 현재 실행에 주입 | `display.busy_input_mode: interrupt\|queue\|steer`, `display.busy_ack_enabled`, `display.busy_text_debounce_seconds`, `display.busy_text_hard_cap_seconds`; `/steer`, `/queue`, `/stop` | user-guide/messaging/index.md, developer-guide/gateway-session-lifecycle.md |  |
| Clarify 질문(다중 선택) | `clarify` 도구 질문을 번호 목록 또는 네이티브 버튼으로 표시. 다중 선택은 번호를 쉼표/공백으로 답 | 설정 없음(에이전트가 `clarify` 도구 사용 시) | user-guide/messaging/index.md | v0.20.0 |
| 도구 진행 표시 | 도구 호출 상황을 채팅에 표시. 편집 가능한 플랫폼은 한 말풍선을 고쳐 가며 누적 | `display.tool_progress: off\|new\|all\|verbose\|log`, `display.tool_progress_command`, `display.tool_progress_grouping: accumulate\|separate` | user-guide/messaging/index.md |  |
| 도구 진행 `log` 모드 | 채팅에는 보내지 않고 `~/.hermes/logs/tool_calls.log`(5 MB × 3, 비밀값 가림)에 기록 | `display.tool_progress: log` | user-guide/messaging/index.md | v0.19.0 뒤(판 미확인) |
| 상태 문구 설정 | 오래 걸리는 작업의 heartbeat 문구를 사용자 파일로 추가/교체 | `~/.hermes/status_phrases.yaml`, `~/.hermes/status_phrases/*.yaml`, `display.status_phrases.path` / `mode: append\|replace` | user-guide/messaging/index.md | v0.19.0 뒤(판 미확인) |
| 진행 표시 정리 · 경고 숨김 · 모바일 기본값 | 최종 응답 뒤 진행 말풍선 자동 삭제(Telegram, Discord), 경고/오류 알림 숨김, Telegram은 `tool_progress` 기본 `off` | `display.platforms.<platform>.cleanup_progress`, `display.suppress_warning_notifications`, `display.busy_ack_detail`, `display.interim_assistant_messages`, `display.long_running_notifications` | user-guide/messaging/index.md |  |
| 입력 중 표시 | 처리 중 typing 표시(Slack은 "is thinking…") | `gateway.platforms.<name>.typing_indicator` (기본 `true`) | user-guide/messaging/index.md |  |
| 메시지 시각을 모델 문맥에 | 사용자 메시지 앞에 보낸 시각을 붙여 모델에 전달(저장 기록은 그대로) | `gateway.message_timestamps.enabled: true` (기본 꺼짐) | user-guide/messaging/index.md |  |
| 백그라운드 세션 | 프롬프트를 별도 세션의 에이전트로 비동기 실행하고 결과를 같은 채팅으로 돌려준다 | `/bg <prompt>` | user-guide/messaging/index.md |  |
| 곁가지 질문 | 진행 중인 대화를 끊지 않고 현재 대화에 대해 질문 | `/btw <question>` | user-guide/messaging/index.md |  |
| 백그라운드 프로세스 알림 | `terminal(background=true)` 프로세스의 완료 · 출력을 채팅으로 알림. 이미 끝난 완료 여러 건은 한 알림 턴으로 묶음 | `display.background_process_notifications: concise\|all\|result\|error\|off`, `HERMES_BACKGROUND_NOTIFICATIONS` | user-guide/messaging/index.md, developer-guide/completion-backlog-delivery.md |  |
| 홈 채널 | 플랫폼별 기본 전달 채팅. cron · 알림 · `hermes send`의 기본 대상 | `/sethome`, `gateway.platforms.<p>.home_channel` (`platform`, `chat_id`), `<PLATFORM>_HOME_CHANNEL` | user-guide/messaging/index.md |  |
| 플랫폼별 도구세트 | 플랫폼마다 자기 toolset을 가진다 | `hermes-telegram`, `hermes-discord`, `hermes-slack` 등 | user-guide/messaging/index.md |  |
| 어댑터 일시 중지 · 재개 | 게이트웨이를 재시작하지 않고 개별 어댑터를 멈추거나 다시 켠다(연결은 유지) | `/platform list`, `/platform pause <name>`, `/platform resume <name>`, `/platforms` | user-guide/messaging/index.md |  |
| 자동 회로 차단기 | 재시도 가능한 실패가 반복되면 어댑터를 자동 일시 중지(`paused-by-breaker`)하고 다른 플랫폼 홈 채널로 알림. 자동 재개 없음 | 설정 없음. 재개: `/platform resume <name>` | user-guide/messaging/index.md |  |
| 자격 증명이 남은 플랫폼 끄기 | `.env`에 토큰이 있어도 어댑터를 시작하지 않음(보내기 전용 도구는 계속 동작) | `platforms.<name>.enabled: false` | user-guide/messaging/index.md |  |
| 상속된 프록시 무시 | 모든 어댑터가 환경의 `HTTP_PROXY` 등을 따르지 않게 함 | `gateway.trust_env: false` | user-guide/messaging/index.md | v0.19.0 뒤(판 미확인) |
| 진단: 스택 덤프 · 이벤트 루프 워치독 | `kill -USR2 <pid>`로 `~/.hermes/logs/gateway_faulthandler.log`에 스택 덤프. 루프가 멈추면 감시 스레드가 감지 | `kill -USR2 <gateway pid>`; `gateway.loop_watchdog_probe_interval_s`, `gateway.loop_watchdog_max_strikes` | user-guide/messaging/index.md | v0.19.0 뒤(판 미확인) |
| 멀티 프로필 게이트웨이(multiplexing) | 한 프로세스가 기본 프로필과 이름 붙은 프로필을 모두 서비스(프로필별 어댑터 · 비밀값 · 세션 · cron). 공유 봇의 채팅을 프로필로 라우팅 | `gateway.multiplex_profiles` (기본 `true`), `GATEWAY_MULTIPLEX_PROFILES`, `gateway.profile_routes`, `hermes gateway migrate` | developer-guide/multiplexing-gateway.md |  |
| 게이트웨이 소유 로컬 세션 | CLI/TUI/GUI 세션을 별도 런타임 없이 게이트웨이가 만들고 실행(JSON-RPC `session.create`, `session:create` 권한 필요) | 문서에 없음(개발자 문서, 프로토콜 설명만) | developer-guide/gateway-local-sessions.md | v0.19.0 뒤(판 미확인) |
| Desktop · 대시보드 메시징 상태 | 선택한 프로필의 메시징 상태 표시. Desktop은 로컬에서 프로필 게이트웨이를 시작하거나 합류 | `hermes gateway ensure` | user-guide/messaging/index.md | v0.19.0 뒤(판 미확인) |
| 스크립트에서 메시지 보내기 | 게이트웨이 · LLM 없이 설정된 플랫폼으로 텍스트/파일을 보낸다. stdin 파이프, 스레드 대상, 대상 목록, 종료 코드 0/1/2 | `hermes send --to <platform[:chat_id[:thread_id]]> "msg"`, `--file`, `--subject`, `--list`, `--quiet`, `--json` | guides/pipe-script-output.md |  |
| 스트리밍 응답 | 응답을 진행 중에 조금씩 표시. Telegram DM은 네이티브 draft, 그 밖은 메시지 편집 방식. 플랫폼별 지원 여부는 Platform Comparison 표의 Streaming 열 | `gateway.streaming.enabled: true`, `gateway.streaming.transport: auto\|draft\|edit\|off` | user-guide/messaging/telegram.md, user-guide/messaging/index.md | |
| 미디어 입출력 | 이미지 · 파일 · 음성 송수신(플랫폼별 지원은 Platform Comparison 표). 에이전트 응답의 `MEDIA:` 태그로 파일 전송 | 응답 안 `MEDIA:` 태그(Telegram · Discord 페이지). 전역 켜는 설정은 문서에 없음 | user-guide/messaging/index.md, user-guide/messaging/telegram.md, user-guide/messaging/discord.md | |
| 음성 응답 · 음성 채널 | 메시징에서 음성 답장(TTS) · 음성 메시지 전사, Discord 음성 채널 참여 | `/voice [on\|off\|tts\|join\|leave\|status]` | user-guide/messaging/index.md | |
| 그룹에서 멘션 · 자유 응답 | DM은 항상 응답, 그룹/채널은 기본적으로 @mention 필요. 채널 · 방 단위로 멘션 없이 응답하게 설정 | `DISCORD_REQUIRE_MENTION`, `DISCORD_FREE_RESPONSE_CHANNELS`, `MATRIX_REQUIRE_MENTION`, `MATRIX_FREE_RESPONSE_ROOMS`, `MATTERMOST_REQUIRE_MENTION`, `telegram.require_mention`, `mention_patterns` | user-guide/messaging/discord.md, matrix.md, mattermost.md, telegram.md | |
| 채널별 prompt · skill binding | 특정 채널/DM에 매 턴 prompt를 주입하거나 세션 시작 때 skill을 자동 로드 | `channel_prompts`(Telegram · Discord · Slack · Mattermost), `channel_skill_bindings`(Slack) | user-guide/messaging/slack.md, telegram.md, discord.md, mattermost.md | |
| cron 결과 전달 | 게이트웨이 안의 cron 스케줄러(60초 tick)가 실행한 job 결과를 플랫폼으로 전달. 대상 미지정 시 홈 채널 | `deliver=<platform>`(예: `deliver=buzz`), `<PLATFORM>_HOME_CHANNEL` | user-guide/messaging/index.md, integrations/buzz.md, user-guide/messaging/irc.md, slack.md | |
| 중복 수신 방지 · rate limit | webhook delivery ID 1시간 캐시, Buzz event id 중복 제거, MS Graph `max_seen_receipts`; 페어링 코드 rate limit, flood control 뒤 자동 재시도, webhook route당 분당 30회 | `platforms.webhook.extra.rate_limit`, `platforms.msgraph_webhook.extra.max_seen_receipts`, `A2A_RATE_LIMIT`. 게이트웨이 전역 rate limit 설정은 문서에 없음 | user-guide/messaging/webhooks.md, buzz.md, msgraph-webhook.md, index.md | |
| 채팅 안 슬래시 명령 | 메시징에서 쓰는 명령: 대화 초기화, 재시도 · 되돌리기, 상태 · 사용량, 압축, 추론 수준, 체크포인트 복원, MCP reload, 업데이트, skill 호출 | `/new`, `/reset`, `/retry`, `/undo`, `/status`, `/personality [name]`, `/compress`, `/usage`, `/insights [days]`, `/reasoning [level\|show\|hide]`, `/rollback [number]`, `/reload mcp`, `/update`, `/help`, `/<skill-name>` | user-guide/messaging/index.md | |
| Hermes Cloud Team Gateway | Hermes Cloud 인스턴스에서 Telegram · Discord · Slack이 공유 Hermes 봇을 통해 에이전트에 도달(자기 봇 직접 연결은 꺼짐) | 문서에 없음(Hermes Cloud 쪽 설정) | user-guide/messaging/telegram.md | v0.19.0 뒤(판 미확인) |

#### 웹훅 · 외부 트리거

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| Webhook 어댑터 | HTTP 서버가 외부 서비스의 POST를 받아 payload를 prompt로 바꿔 에이전트를 실행하고 결과를 전달. URL은 `http://your-server:8644/webhooks/<route-name>` | `hermes gateway setup` 또는 `WEBHOOK_ENABLED=true`, `WEBHOOK_PORT`(기본 `8644`), `WEBHOOK_SECRET` | user-guide/messaging/webhooks.md | |
| 정적 route | 이름 붙은 route마다 받을 이벤트, prompt 템플릿(`{pull_request.title}`, `{__raw__}`), 로드할 skill, 전달 대상을 지정 | `platforms.webhook.extra.routes.<name>` (`events`, `secret`, `prompt`, `skills`, `deliver`, `deliver_extra`) | user-guide/messaging/webhooks.md | |
| 동적 구독(CLI) | 재시작 없이 구독 생성 · 목록 · 삭제 · 테스트. `~/.hermes/webhook_subscriptions.json`에 저장되고 요청마다 hot-reload. 같은 이름이면 정적 route 우선. 대시보드 폼 · `POST /api/webhooks`, 에이전트는 `webhook-subscriptions` skill로 생성 | `hermes webhook subscribe <name> --events … --prompt … --deliver telegram --deliver-chat-id …`, `hermes webhook list`, `hermes webhook remove <name>`, `hermes webhook test <name>` | user-guide/messaging/webhooks.md | |
| 서명 검증 | GitHub `X-Hub-Signature-256`, GitLab `X-Gitlab-Token`, Standard Webhooks(`webhook-id`/`webhook-timestamp`/`webhook-signature`), Generic V2(`X-Webhook-Signature-V2` + `X-Webhook-Timestamp`, ±300초). secret 필수, V1(`X-Webhook-Signature`)은 404로 거부. `INSECURE_NO_AUTH`는 loopback 바인드에서만 | route `secret`(없으면 전역 `secret`), `signature: generic\|github\|gitlab\|linear`, `--signature` | user-guide/messaging/webhooks.md | Standard Webhooks는 v0.22.0; `signature` 고정은 v0.19.0 뒤(판 미확인) |
| payload 필터 · 스크립트 · coalesce | 선언형 `filters`로 불필요한 이벤트 무시, `~/.hermes/scripts/` 스크립트로 필터/변환, 같은 대상의 연속 이벤트를 한 번의 실행으로 묶음(기본 quiet window 30초, 최대 300초) | route `filters`, `script`, `coalesce` (`key`, `window_seconds`, `max_wait_seconds`) | user-guide/messaging/webhooks.md | |
| 전달 대상 | 응답을 로그, GitHub PR/issue 댓글(`gh` CLI), 또는 메시징 플랫폼(홈 채널이나 지정 chat, Telegram 포럼 토픽)으로. 전달한 글을 그 채팅 세션 기록에 남길 수도 있음 | `deliver: log\|github_comment\|telegram\|discord\|slack\|signal\|sms\|whatsapp\|matrix\|mattermost\|homeassistant\|email\|dingtalk\|feishu\|wecom\|weixin\|bluebubbles\|qqbot`, `deliver_extra` (`chat_id`, `repo`, `pr_number`, `message_thread_id`), `mirror_to_session: true` / `--mirror-to-session` | user-guide/messaging/webhooks.md | `mirror_to_session`은 v0.22.0 |
| Direct delivery(에이전트 없이 전달) | 렌더된 `prompt`를 그대로 메시지로 전달. LLM 호출 없음 | route `deliver_only: true` (`deliver`가 `log`가 아니어야 함) | user-guide/messaging/webhooks.md | |
| 이벤트로 cron job 실행 | 이벤트가 오면 새 세션 대신 기존 cron job을 실행. 렌더된 prompt는 그 실행에만 쓰는 문맥. `deliver_only`와 함께 못 씀 | route `cron_job`, `hermes webhook subscribe … --cron-job "<job>"` | user-guide/messaging/webhooks.md | v0.22.0 |
| route별 toolset | webhook 실행의 기본 toolset은 제한적(`web_search`, `web_extract`, `vision_analyze`, `clarify`). 신뢰하는 route에만 넓힘. CLI 구독으로는 설정 불가 | route `toolsets` (config 직접 편집) | user-guide/messaging/webhooks.md | v0.19.0 뒤(판 미확인) |
| route의 프로필 바인딩 | multiplex 게이트웨이에서 route와 secret을 한 프로필에 묶음(`/p/<profile>/webhooks/<route>`). 재바인딩하면 secret 자동 교체 | route `profile`, `hermes webhook subscribe <name> --route-profile <profile>` | user-guide/messaging/webhooks.md | v0.19.0 뒤(판 미확인) |
| rate limit · idempotency · body 크기 | route당 분당 30회(초과 시 429), delivery ID 1시간 캐시로 중복 무시, 1 MB 초과 payload 거부 | `platforms.webhook.extra.rate_limit`, `platforms.webhook.extra.max_body_bytes` | user-guide/messaging/webhooks.md | |
| MS Graph webhook listener | Microsoft Graph change notification 수신. `clientState` 비교(timing-safe), 리소스 allowlist, 비-loopback 바인드는 source CIDR allowlist 필수, notification ID 중복 제거 | `platforms.msgraph_webhook.enabled: true`, `extra` (`host`, `port`, `client_state`, `accepted_resources`, `allowed_source_cidrs`, `max_seen_receipts`), `MSGRAPH_WEBHOOK_*` | user-guide/messaging/msgraph-webhook.md | |
| Telegram webhook 모드 | long polling 대신 Telegram이 Hermes로 push(유휴 시 잠드는 클라우드 배포용) | `TELEGRAM_WEBHOOK_URL`, `TELEGRAM_WEBHOOK_SECRET` | user-guide/messaging/telegram.md | |
| Home Assistant 이벤트 트리거 | `state_changed` 이벤트가 필터에 맞으면 에이전트에 메시지로 전달 | `watch_domains`, `watch_entities` (`homeassistant` plugin) | user-guide/messaging/homeassistant.md | |
| A2A 인바운드 task | 다른 에이전트가 HTTP JSON-RPC(`SendMessage`, `SendStreamingMessage`, `GetTask` 등)로 task를 보냄 | `gateway.platforms.a2a.enabled: true` | user-guide/messaging/a2a.md | v0.20.0 |

### 3.10 음성 · 미디어

#### 음성(TTS · STT · 음성 모드 · 호출어)

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 글 → 음성(TTS, `text_to_speech`) | 에이전트 도구 `text_to_speech`로 음성을 만든다. 제공자 11개: Edge TTS(기본 · 키 없음), ElevenLabs, OpenAI TTS, MiniMax, Mistral(Voxtral), Google Gemini, xAI, DeepInfra, NeuTTS · KittenTTS · Piper(셋은 로컬). 전달: Telegram · Discord 음성 말풍선(Opus/OGG), WhatsApp MP3 첨부, CLI는 `~/.hermes/audio_cache/`에 저장. 제공자별 글자 한도(Edge 5000, OpenAI 4096 등)를 넘으면 문장 단위로 잘라 차례로 합성. Gemini 연기 지시 파일, Gemini · xAI 오디오 태그(`[whispers]` 등)를 숨은 재작성으로 넣기, xAI 복제 음성(`tts.xai.voice_id`)도 지원 | `tts.provider` (`edge`, `elevenlabs`, `openai`, `minimax`, `mistral`, `gemini`, `xai`, `deepinfra`, `neutts`, `kittentts`, `piper`, `nous`) · `hermes tools` · 키는 `ELEVENLABS_API_KEY`, `VOICE_TOOLS_OPENAI_KEY` 등 · 한도 `tts.<provider>.max_text_length` · `tts.gemini.persona_prompt_file`, `tts.gemini.audio_tags`, `tts.xai.auto_speech_tags` | user-guide/features/tts.md | |
| ElevenLabs 음성을 에이전트가 고르기 | ElevenLabs일 때만 `text_to_speech`에 `voice_id`(이번 호출의 음성)와 `find_voices`(음성 검색, 한 쪽 20개 · 최대 100개, `source: library` 또는 `account`, `gender` · `age` · `accent` · `language` 등 거름)가 더 붙는다. 설정 파일은 고쳐 쓰지 않는다 | `tts.provider: elevenlabs` + `ELEVENLABS_API_KEY`(권한: Text to Speech, Voices: Read) | user-guide/features/tts.md | v0.23.0 |
| 로컬 TTS 엔진 미리 올리기 · 내리기 | Piper · KittenTTS 모델을 음성 출력 토글에 맞춰 미리 올리고, 마지막 사용이 풀린 뒤 `tts.keep_warm_seconds`(기본 `60`)초 지나 내린다. 사용자 정의 제공자에도 `warm_command` / `release_command`, `warm()` / `release()`로 전달 | `/voice tts`, `/voice on`(`voice.auto_tts` 켜져 있을 때), 데스크톱 "Read replies aloud" · `POST /api/audio/tts-lease` · `tts.keep_warm_seconds` | user-guide/features/tts.md | v0.19.0 뒤(판 미확인) |
| 사용자 정의 TTS · STT 제공자 | 기본 지원이 없는 엔진을 붙인다. 명령형: 글을 임시 파일로 쓰고 셸 명령을 돌려 나온 소리 파일을 읽음(STT는 반대 방향). 파이썬 플러그인형: SDK · 스트리밍 · OAuth가 필요한 엔진용 | `tts.providers.<name>` + `tts.provider: <name>` · `stt.providers.<name>` + `stt.provider: <name>` · `ctx.register_tts_provider()` · `ctx.register_transcription_provider()` | user-guide/features/tts.md | |
| 음성 메시지 받아쓰기(STT) | Telegram · Discord · WhatsApp · Slack · Signal로 온 음성 메시지를 글로 바꿔 대화에 넣는다. 제공자: `local`(faster-whisper, 기본 · 키 없음), `local_command`, `groq`, `openai`, `mistral`, `xai`, `elevenlabs`, `deepinfra`. 고른 제공자가 못 돌면 다른 것으로 넘어가지 않고 오류. 한 번도 고르지 않았으면 local > groq > openai 순으로 자동 선택 | `stt.provider` · `stt.language` · `stt.local.model`(`tiny`~`large-v3`, `turbo`) · `GROQ_API_KEY`, `VOICE_TOOLS_OPENAI_KEY` 또는 `OPENAI_API_KEY` · `HERMES_LOCAL_STT_COMMAND` · `hermes tools` | user-guide/features/tts.md, user-guide/features/voice-mode.md | |
| 말하는 동안 받아쓰기(streaming STT) | 말이 끝나기 전에 부분 글자가 입력칸(CLI · TUI)과 데스크톱 받아쓰기 표시에 뜬다. 지원: `openai`(Realtime), `xai`, `elevenlabs`(Scribe v2 realtime), 플러그인. 실시간 연결이 실패하면 녹음 파일을 평소대로 받아쓴다 | `stt.streaming: true` · `stt.openai.streaming_model: gpt-live-transcribe` | user-guide/features/voice-mode.md | v0.22.0 |
| CLI · TUI 음성 모드 | 마이크로 말하고 소리로 답을 듣는다. Ctrl+B로 녹음, 침묵 감지(음량 200 위 0.3초 뒤 침묵 3.0초면 끝, 15초 동안 말이 없으면 멈춤), Whisper 헛소리 문구 26개 거름 | `/voice`, `/voice on`, `/voice off`, `/voice tts`, `/voice status` · `config.yaml`의 `silence_threshold`, `silence_duration` · `voice.beep_enabled: false` | user-guide/features/voice-mode.md | |
| 스트리밍 TTS | 답을 다 만들기 전에 문장 단위(20자 이상)로 읽어 준다. 조각 PCM을 주는 제공자(elevenlabs, openai, gemini, xai)는 원음 스트림, 나머지는 문장마다 합성. CLI · TUI · 데스크톱 공통이고, 게이트웨이 어댑터는 `supports_streaming_tts` 등을 구현해 참여 | TTS가 켜진 음성 모드에서 자동(`/voice tts`) · 따로 켜는 키는 문서에 없음 | user-guide/features/voice-mode.md, developer-guide/streaming-tts.md | |
| 끼어들기(barge-in) | 답을 만들거나 읽는 중에 말하면 끊고 그 말을 다음 메시지로 보낸다. 다음 메시지에 "끊겼다"는 메모가 붙는다 | 기본 켜짐 · `voice.barge_in: false`로 끔 · `voice.barge_in_threshold_multiplier`(기본 `3.0`) · `voice.barge_in_grace_seconds`(기본 `0.5`) | user-guide/features/voice-mode.md | |
| 데스크톱 원격: 제공자 직접 호출 음성(client-direct) | 데스크톱이 원격 게이트웨이에 붙어 있을 때 소리를 게이트웨이로 보내지 않고, 프로필의 STT · TTS 설정과 키를 `GET /api/audio/voice-config`로 받아 제공자를 직접 부른다. 키는 메모리에만 둔다. 로컬 whisper · `edge` · 명령형 · 플러그인 제공자는 중계 경로로 돌아간다 | 따로 설정 없음(기본) · `voice.client_direct: false`로 끔 | user-guide/features/voice-mode.md | v0.19.0 뒤(판 미확인) |
| GPT-Live 음성 대화 모드(데스크톱) | STT → 답 → TTS 사슬 대신 OpenAI `gpt-live-1` 한 모델이 듣고 말한다(동시 양방향, WebRTC). 도구는 없고 실제 일은 Hermes 턴으로 넘긴다. 분당 $0.05. CLI/TUI와 Nous 관리 오디오에서는 안 됨 | `voice.voice_chat_mode: gpt-live`(기본 `chained`) · `voice.gpt_live.voice` · `OPENAI_API_KEY`, `VOICE_TOOLS_OPENAI_KEY` 또는 `voice.gpt_live.api_key` | user-guide/features/voice-mode.md | v0.22.0 |
| 음성 턴 전용 모델(`auxiliary.voice_chat`) | 말로 한 턴만 다른(빠른) 모델로 돌린다. 도구는 전부 그대로, 음성 턴에서는 추론이 기본으로 꺼짐. 글로 치면 세션 모델로 돌아간다 | `auxiliary.voice_chat.provider` / `.model` / `.reasoning_effort` · `hermes model` → Auxiliary models | user-guide/features/voice-mode.md | v0.22.0 |
| 메시징 음성 답장 · Discord 음성 채널 | Telegram · Discord에서 글 답과 함께 음성 답을 보낸다(모드 `off` · `voice_only` · `all`, 재시작해도 유지). Discord에서는 봇이 음성 채널에 들어가 사람마다 듣고(말 0.5초 뒤 침묵 1.5초) 받아써서 처리한 뒤 소리로 답하고, 글 채널에도 남긴다 | `/voice on`, `/voice tts`, `/voice off`, `/voice status` · `/voice join`, `/voice channel`, `/voice leave` · 허용 사용자 `DISCORD_ALLOWED_USERS`, `DISCORD_ALLOWED_ROLES` | user-guide/features/voice-mode.md | |
| 호출어(Wake Word, "hey hermes") · 말로 끝내기 | 기기 안에서 호출어만 듣다가 들리면 새 세션을 열고 한 마디를 녹음해 보낸다. 엔진: openWakeWord, sherpa(아무 구절이나 글로 지정), Porcupine(기본 키워드 "jarvis"). 듣는 곳은 CLI · TUI · 데스크톱 가운데 하나. sherpa에서는 프로필마다 다른 구절로 그 프로필을 깨운다. 원격 데스크톱은 마이크 소리를 `wake.feed`로 보낸다. 음성 대화는 "stop"만 말하면 끝난다 | `/wake on`, `/wake status`, `/wake off` · `wake_word.enabled: true` · `wake_word.provider`(`auto`, `openwakeword`, `sherpa`, `porcupine`) · `wake_word.phrase` · `wake_word.surface` · `wake_word.capture`(`auto`, `local`, `client`) · `wake_word.profile_routing: false` · `PORCUPINE_ACCESS_KEY` · `voice.stop_phrases` | user-guide/features/wake-word.md, user-guide/features/voice-mode.md | v0.20.0 |

#### 이미지 · 미디어 생성

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 이미지 생성(`image_generate`) | 글로 이미지를 만든다. FAL 모델 11개: `fal-ai/flux-2/klein/9b`(기본), `flux-2-pro`, `z-image/turbo`, `nano-banana-pro`, `gpt-image-1.5`, `gpt-image-2`, `ideogram/v3`, `recraft/v4/pro/text-to-image`, `qwen-image`, `krea/v2/medium`, `krea/v2/large`. 다른 백엔드: Nous Subscription, OpenAI(API 키 · Codex 로그인), xAI(Grok Imagine), Krea. 화면비는 `landscape` · `square` · `portrait` 셋. 도구에 모델 인자는 없고 저장된 모델을 쓴다. 업스케일은 호출마다 `upscale: true`일 때만 | `hermes tools` → Image Generation · `image_gen.provider`, `image_gen.model` · `FAL_KEY`, `OPENAI_API_KEY`, `KREA_API_KEY` | user-guide/features/image-generation.md | |
| OpenRouter 이미지 카탈로그 · OpenAI 호환 이미지 엔드포인트 | OpenRouter의 이미지 모델 목록(40개 넘음)을 `GET /images/models`, `GET /models`에서 받아 고르게 한다. OpenAI 제공자는 채팅 제공자와 따로 OpenAI 호환 `/v1/images/generations` 엔드포인트를 가리킬 수 있다 | `image_gen.provider: openrouter` + `image_gen.openrouter.resolution` / `.quality` / `.output_format`(또는 `OPENROUTER_IMAGE_API_*`) · `image_gen.provider: openai` + `image_gen.openai.model` | user-guide/features/image-generation.md | v0.19.0 뒤(판 미확인) |
| Meta Muse Image | Meta Model API(`https://api.meta.ai/v1`)로 이미지를 만든다. 모델 `muse-image-1.0`, 글 → 이미지만. 결과는 `$HERMES_HOME/cache/images/`에 저장 | `image_gen.provider: meta-ai` · `image_gen.model: muse-image-1.0` · `MODEL_API_KEY`(별칭 `META_API_KEY`, `META_MODEL_API_KEY`) | user-guide/features/image-generation.md | v0.22.0 |
| Krea 3 · Nous 구독 한 줄 모델 선택 | Nous Subscription 한 줄에서 FAL 목록, Krea 3(`krea-3`), Krea 2(`krea-2-medium`, `krea-2-large`, `krea-2-medium-turbo`), Nous Portal 이미지 모델을 한 번에 고른다. 고른 모델 이름에 따라 보낼 게이트웨이가 정해진다. 안 고르면 유료 구독은 Krea 3, 무료 도구 한도는 FLUX 2 Klein 9B | `hermes tools` → Image Generation → Nous Subscription · `image_gen.provider: nous` + `image_gen.model` | user-guide/features/image-generation.md, user-guide/features/tool-gateway.md | v0.23.0 |
| 이미지 고치기(image-to-image) | 같은 `image_generate`에 원본을 주면 편집 엔드포인트로 보낸다. 입력 `image_url`(원본), `reference_image_urls`(참고, 모델마다 한도). 지원: FAL 편집 모델(최대 16장), OpenAI(16), xAI(1), Krea 3(4), Krea 2(10), OpenAI Codex 로그인(16), OpenRouter(14~16). 편집 못 하는 모델은 오류로 알린다 | 편집 되는 모델을 고른 뒤 `image_url` / `reference_image_urls`를 준다 | user-guide/features/image-generation.md | |

#### 비전 · 이미지 입력

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 클립보드 이미지 붙이기 | CLI에서 클립보드 이미지를 붙여 모델에 보낸다. `[📎 Image #1]` 표시, 여러 장 가능, `~/.hermes/images/`에 PNG로 저장. SSH 너머에서는 클립보드 이미지가 안 된다 | `/paste` · Ctrl+V / Cmd+V · (VS Code 계열 터미널 키 설정) `/terminal-setup` | user-guide/features/vision.md | |
| 이미지 보내는 길 고르기 · `vision_analyze` | 모델이 이미지를 받으면 원본 픽셀로, 글만 받는 모델이면 보조 비전 모델이 `vision_analyze`로 설명한 글을 넣는다. `vision_analyze` 도구도 같은 판단을 하고, 브라우저 화면 · `computer_use` 캡처 · MCP 이미지 결과에도 같이 적용된다 | 자동 · `agent.image_input_mode`(`auto`, `native`, `text`) · 보조 모델 `auxiliary.vision` | user-guide/features/vision.md | |
| 붙은 이미지 크기 · 횟수 한도 | 도구 결과에 실린 이미지가 턴마다 다시 보내지는 비용을 묶는다. 한도를 넘거나 1568px보다 넓으면 JPEG로 줄이고, 같은 이미지를 정한 횟수 넘게 실으면 거절한다 | `vision.embed_target_bytes`(기본 256 KB, 64 KiB~4 MiB) · `vision.max_calls_per_image`(안 정하면 하위 에이전트 3, 주 에이전트 무제한) | user-guide/features/vision.md | v0.19.0 뒤(판 미확인) |
| 이어지는 턴에 최근 이미지 다시 보내기 | 세션을 DB에서 되살릴 때 `[screenshot]` 자리 대신 최근 이미지를 원래 메시지에 다시 붙인다(기본 3장, 묶음으로 밀려남). 게이트웨이에서 붙인 이미지는 24시간 뒤 사본이 지워진다 | `vision.replay_recent_images: 3`(`0`이면 끔) | user-guide/features/vision.md | v0.19.0 뒤(판 미확인) |

### 3.11 브라우저 · 컴퓨터 사용 · 웹 검색

#### 브라우저 자동화

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 브라우저 조종(`browser_exec`) | 모델이 쓴 파이썬을 CDP로 브라우저에 돌린다. 도우미: `new_tab`, `goto_url`, `wait_for_load`, `page_info`, `js`, `fill_input`, `click_at_xy`, `capture_screenshot`, `cdp`, `ensure_real_tab`. 탭 · 쿠키는 호출 사이에 남고 파이썬 변수는 안 남는다. 세션 작업 폴더 `$BH_AGENT_WORKSPACE`. `terminal` 도구 묶음이 없는 세션에는 안 나온다 | `browser` 도구 묶음(`hermes tools` → Browser Automation) · 끄기 `hermes tools disable browser`, `hermes tools disable browser --platform telegram` | user-guide/features/browser.md | v0.21.2 |
| 로컬 Chromium(기본) · 창 보이게 | Hermes가 묶어 온 Chromium을 세션마다 하나, 빈 일회용 프로필로 화면 없이 띄운다. 쓰지 않으면 `browser.inactivity_timeout`(기본 120초) 뒤 닫는다. 창을 보이게 하면 턴 사이에도 브라우저를 닫지 않는다 | 설정 없이 기본 · `browser.headed: true` · `browser.inactivity_timeout` | user-guide/features/browser.md | |
| 클라우드 브라우저 · 사설 주소는 로컬로 | 백엔드: Nous 구독, Browserbase, Browser Use, Firecrawl, 브라우저 제공자 플러그인. 클라우드를 쓰더라도 `localhost` · 사설 IP · `*.local` 주소는 로컬 Chromium으로 따로 연다(기본 켜짐) | `hermes tools` → Browser Automation · `browser.cloud_provider` · `BROWSERBASE_API_KEY`, `BROWSER_USE_API_KEY` · 끄기 `browser.auto_local_for_private_urls: false` | user-guide/features/browser.md | |
| 내 프로필로 브라우징(real profile) | 평소 쓰는 브라우저의 활성 프로필을 따로 복사해 로그인 · 쿠키가 있는 채로 화면 없이 돌린다. 원래 프로필은 직접 열지 않고, 새 세션마다 인증 파일을 다시 맞춘다. 크론 작업에서도 쓸 수 있다 | `browser.use_real_profile: true` · `browser.real_profile_pin: "Profile 2"` | user-guide/features/browser.md | v0.19.0 뒤(판 미확인) |
| Lightpanda 로컬 엔진 | 가벼운 화면 없는 브라우저를 로컬 엔진으로 쓴다. 화면 캡처가 없고 세션에 한 쪽만 열 수 있다. 클라우드 제공자 · CDP 연결 · 내 프로필 설정이 있으면 무시된다 | `browser.cloud_provider: local` + `browser.engine: lightpanda` · `hermes tools` → Browser Automation → Lightpanda | user-guide/features/browser.md | v0.19.0 뒤(판 미확인) |
| 내 브라우저에 붙기(`/browser connect`) | 돌고 있는 Chrome · Brave · Chromium · Edge에 CDP로 붙는다. 없으면 `--remote-debugging-port=9222`로 띄우려 한다. 대화형 CLI에서만 되고 게이트웨이 채팅에서는 안 된다 | `/browser connect`, `/browser connect ws://host:port`, `/browser status`, `/browser disconnect` · `BROWSER_CDP_URL`, `browser.cdp_url` | user-guide/features/browser.md | |
| CDP 직접 호출 · 대화상자 처리(`browser_cdp`, `browser_dialog`) | `browser_cdp`는 CDP 명령 하나를 그대로 보낸다(쿠키, 네트워크, 다른 출처 iframe 안 실행). `browser_dialog`는 `alert` / `confirm` / `prompt` / `beforeunload`를 받거나 닫는다. 둘 다 CDP 엔드포인트가 설정됐을 때만 나온다 | `/browser connect`, `BROWSER_CDP_URL` 또는 `browser.cdp_url` · `browser.dialog_policy`(`must_respond` 기본, `auto_dismiss`, `auto_accept`) · `browser.dialog_timeout_s`(기본 300초) | user-guide/features/browser.md | |
| 로그인 · 2단계 인증 넣기(`browser_vault`) | 저장한 로그인 · 카드 · 주소 · 일회용 코드를 모델이 값을 보지 못한 채로 쪽에 넣는다. 동작: `list`, `fill`, `save_login`, `enter_code`, `unlock`. 처음 만난 로그인 쪽에서는 가린 입력창으로 사용자에게 묻고, 저장한 사이트와 출처가 같을 때만 채운다. 1Password(`op`) · Bitwarden(`bw`)과 내 프로필 브라우저에 저장된 로그인도 원본으로 쓴다. 카드는 넣을 때마다 승인을 묻고 사람 없는 실행에서는 거절 | 설정 없음(자동) · `hermes vault add` · `hermes vault sources --disable bitwarden` · `OP_SERVICE_ACCOUNT_TOKEN` · `vault.onepassword.enabled`, `vault.bitwarden.enabled` | user-guide/features/credential-vault.md, user-guide/features/browser.md | v0.21.2 |

#### 컴퓨터 사용

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 컴퓨터 사용(`computer_use`) | macOS · Windows · Linux에서 `cua-driver`(MCP stdio)로 창을 앞으로 가져오지 않고 클릭 · 입력 · 스크롤 · 끌기를 한다. 동작: `capture`(`mode="som"`, `mode="ax"`), `click`, `type`, `key`, `drag`, `scroll`, `focus_app`. 도구 호출을 할 줄 아는 모델이면 된다. 위험 동작은 셸 명령과 같은 승인 문을 거치고, 휴지통 비우기 · 로그아웃 같은 키 조합과 `curl \| bash` 같은 입력은 막혀 있다. 진단 `hermes computer-use doctor` | `hermes -t computer_use chat` · `hermes tools` → Computer Use · `hermes computer-use install`, `hermes computer-use status` · 빼기 `--skip-computer-use`, `hermes pm install --without cua-driver` · `HERMES_CUA_DRIVER_CMD` | user-guide/features/computer-use.md | |
| 권한 모드(standard · bounded · unrestricted) | 승인 방식을 cua-driver 실행 모드에 맞춘다. `standard`(기본, 평소 승인), `bounded`(능력 목록 파일을 시작할 때 한 번 검토 · 승인, 반복 자동화용), `unrestricted`(위험 수락 한 번, 실행 중 묻지 않음). 실행 뒤에는 못 바꾼다 | `computer_use.permission_mode`(`standard`, `bounded`) + `computer_use.capability_manifest` · `--yolo`, `/yolo`, `approvals.mode: off` | user-guide/features/computer-use.md | v0.19.0 뒤(판 미확인) |
| 어느 기계를 조종하나(샌드박스 안 실행) | 봇 화면이 있는 기계를 조종한다. 터미널이 `docker` · `ssh` · 스트림 지원 플러그인 백엔드면 드라이버가 샌드박스 안에서 돈다. Modal · Daytona · Vercel에서는 거절하고, 설정으로 호스트를 조종하게 할 수 있다 | `terminal.backend` 에 따름 · `bot_desktop.placement: gateway` | user-guide/features/computer-use.md | v0.19.0 뒤(판 미확인) |
| 실제 화면 캡처 받기 | 조종 중 찍은 화면의 사본을 이미지 캐시에 두고(최근 20개만), 사용자가 달라고 하면 Telegram · Discord · 데스크톱에 첨부로 보낸다. CLI에서는 파일 경로를 알려 준다. 자동으로 보내지는 않는다 | 말로 요청("Send me a screenshot of my screen.") · 설정 키는 문서에 없음 | user-guide/features/computer-use.md | v0.19.0 뒤(판 미확인) |
| 봇 화면 넘겨받기(Bot Screen) | 화면 없는 Linux 게이트웨이에서 봇마다 Xfce 데스크톱을 두고 Hermes Desktop으로 실시간으로 본다. 로그인 · 2단계 인증 · CAPTCHA · 결제에서 사람이 "Take over"로 조종하고 "Hand back"으로 돌려준다. 사람이 쥔 동안 봇의 `computer_use` · 브라우저 도구는 `human_has_control`로 거절된다. 봇 브라우저는 봇마다 프로필 하나를 계속 써서 사람이 한 로그인이 남는다 | `hermes computer-use screen start` / `status` / `stop` / `stop --force` / `install [-y]` · `bot_desktop.auto_start: true` · 화면에 브라우저를 보이게 `browser.headed: true` · `browser.user_data_dir`, `browser.executable_path` | user-guide/features/bot-screen.md, user-guide/features/browser.md | v0.22.0 |

#### 웹 검색 · 추출

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 웹 검색 · 추출(`web_search`, `web_extract`) | 검색 결과 목록과 URL 본문을 가져온다. 백엔드: `firecrawl`(기본), `searxng`, `brave-free`, `ddgs`, `exa`, `parallel`, `tavily`, `perplexity`, `keenable`, `xai`, `openai-native`. Brave · DDGS · xAI · OpenAI Native · SearXNG는 검색만 된다. 검색과 추출에 서로 다른 백엔드를 쓸 수 있다. (Keenable은 v0.23.0 노트에 처음 나온다) | `hermes tools` · `web.backend` · `web.search_backend`, `web.extract_backend` · `FIRECRAWL_API_KEY`, `SEARXNG_URL`, `BRAVE_SEARCH_API_KEY`, `EXA_API_KEY`, `PARALLEL_API_KEY`, `TAVILY_API_KEY`, `PERPLEXITY_API_KEY`, `KEENABLE_API_KEY`, `XAI_API_KEY` | user-guide/features/web-search.md | |
| 키 없이 쓰는 무료 순환(keyless ring) | 웹 자격 증명이 하나도 없어도 Exa · Parallel · Firecrawl · Keenable의 무료 구간을 돌아가며 쓴다. 한도에 걸리면 다음 업체로 넘어간다. 키가 있는 백엔드나 Nous 게이트웨이가 한 번 실패하면 그 호출만 무료 순환으로 다시 한다 | 설정 없음(자격 증명이 없을 때 자동) · `hermes tools`에서 Free (keyless) / Paid (API key) 줄 고르기 | user-guide/features/web-search.md | v0.22.0 |
| 긴 쪽 자르기 · 결과 캐시 | `web_extract`는 요약 없이 글자 수로 자른다(기본 15 000자, 앞 75% · 뒤 25%, `[TRUNCATED]` 꼬리와 전체 글 파일 경로). 같은 검색은 프로세스 안 메모리, 같은 URL 추출은 `~/.hermes/cache/web/`에 캐시하고 동시에 온 같은 검색은 하나로 합친다. 로컬 개발 주소는 캐시하지 않는다 | `web.extract_char_limit`(2 000~500 000), 도구 인자 `char_limit` · `web.extract_timeout`(기본 `120`) · `web.cache_enabled`, `web.cache_ttl_minutes`(기본 `20`), `web.cache_exempt_hosts` | user-guide/features/web-search.md | v0.19.0 뒤(판 미확인) |
| OpenAI Native 검색(Codex Responses) | 클라이언트 쪽 `web_search` 함수 대신 OpenAI가 서버에서 돌리는 `web_search`를 쓴다. Codex Responses 엔드포인트에서만 되고 검색만 된다 | `web.search_backend: "openai-native"` · `hermes auth add openai-codex` | user-guide/features/web-search.md | v0.19.0 뒤(판 미확인) |
| X 검색(`x_search`) | xAI Responses API의 `x_search`로 X 글 · 프로필 · 스레드를 읽기 전용으로 찾고 인용과 함께 답을 받는다. 인자: `query`, `allowed_x_handles` / `excluded_x_handles`(각 최대 10), `from_date`, `to_date`, `enable_image_understanding`, `enable_video_understanding`. 글 쓰기 · 답글 같은 일은 `xurl` 스킬 몫 | xAI 자격 증명이 있으면 자동 · `hermes auth add xai-oauth` 또는 `XAI_API_KEY` · `hermes tools` → X (Twitter) Search · `x_search.model`(`grok-4.5`), `x_search.timeout_seconds`(`180`), `x_search.retries`(`2`) | user-guide/features/x-search.md | |

### 3.12 모델 · 공급자 · 계정

#### 공급자 목록

| 공급자 | 인증 방식 | 비고 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| Nous Portal (`nous`) | OAuth(기기 코드) · 구독 | 300개 넘는 모델과 Tool Gateway를 한 구독으로. 요청마다 `inference:invoke` JWT를 발급. `hermes setup --portal` / `hermes model` / `hermes portal info` | integrations/providers.md, integrations/nous-portal.md |  |
| OpenAI Codex (`openai-codex`) | ChatGPT 구독 OAuth(기본 기기 코드, `hermes auth add openai-codex --browser` 또는 `auth.codex_login_flow: browser`로 PKCE, `http://localhost:1455/auth/callback`) | Responses 전송. `~/.codex/auth.json` 자격 가져오기. 자격은 `~/.hermes/auth.json` | integrations/providers.md |  |
| OpenAI API (direct) (`openai-api`) | API key `OPENAI_API_KEY` (선택 `OPENAI_BASE_URL`) | 모델 미지정 시 기본 `gpt-6.2-sol`. Responses로 도구 호출 | integrations/providers.md |  |
| Anthropic (`anthropic`; 별칭 `claude`, `claude-code`) | OAuth(Claude Max + 추가 사용 크레딧 필요, `hermes auth add anthropic --type oauth`) · API key `ANTHROPIC_API_KEY` · setup-token `ANTHROPIC_TOKEN` · Claude Code 자격 저장소 자동 감지 | Claude Pro는 OAuth 경로 불가. `auth.adopt_external_logins: false`면 Claude Code 자격을 읽지 않음 | integrations/providers.md |  |
| OpenRouter (`openrouter`) | API key `OPENROUTER_API_KEY` 또는 OAuth(PKCE) `hermes auth add openrouter --type oauth` | `provider_routing`, `:nitro` / `:floor`, `openrouter/pareto-code` 라우터 | integrations/providers.md |  |
| Google / Gemini (`gemini`) | API key `GOOGLE_API_KEY` 또는 `GEMINI_API_KEY` | Google AI Studio 네이티브 Gemini API(OpenAI 호환 엔드포인트 아님). 소비자 구독 로그인 경로 없음 | integrations/providers.md, guides/google-gemini.md |  |
| Google Vertex AI (`vertex`) | OAuth2 — 서비스 계정 JSON 또는 ADC(약 1시간 토큰 자동 갱신), GCP 과금 | Vertex의 OpenAI 호환 엔드포인트. `vertex.project_id`, `vertex.region`, `VERTEX_PROJECT_ID` / `VERTEX_REGION`. 모델 id에 `google/` 접두 필요 | integrations/providers.md, guides/google-vertex.md |  |
| AWS Bedrock (`bedrock`) | IAM — boto3 자격 체인(`AWS_PROFILE`, `AWS_ACCESS_KEY_ID`, IAM role, SSO), 또는 `AWS_BEARER_TOKEN_BEDROCK` | Claude는 Anthropic SDK(`AnthropicBedrock`), bare `openai.*` id는 Bedrock Mantle Responses, 그 밖은 Converse API. `bedrock.region`, `bedrock.guardrail` | integrations/providers.md, guides/aws-bedrock.md |  |
| Azure AI Foundry / Microsoft Foundry (`azure-foundry`) | 엔드포인트 + API key, 또는 Microsoft Entra ID(키 없음, RBAC) | OpenAI식(`/v1/chat/completions`)과 Anthropic식(`/v1/messages`) 엔드포인트를 마법사가 자동 판별. 대안: `provider: anthropic` + Azure base URL | integrations/providers.md, guides/azure-foundry.md |  |
| xAI (Grok) (`xai`) | API key `XAI_API_KEY` | `codex_responses` 전송. `x-grok-conv-id` 헤더로 프롬프트 캐싱 자동. `hermes migrate xai`로 퇴역 모델 설정 고침 | integrations/providers.md |  |
| xAI Grok OAuth (`xai-oauth`) | 브라우저 OAuth(기기 코드) — SuperGrok 또는 X Premium+ 구독, `hermes auth add xai-oauth` | 기본 모델 `grok-4.6`. 같은 토큰을 TTS · 이미지 · 영상 · 받아쓰기 · X Search 도구가 재사용 | guides/xai-grok-oauth.md, integrations/providers.md |  |
| MiniMax (`minimax`, `minimax-cn`) | API key `MINIMAX_API_KEY` / `MINIMAX_CN_API_KEY` | 글로벌 · 중국 엔드포인트 분리. `MINIMAX_BASE_URL`, `MINIMAX_CN_BASE_URL` | integrations/providers.md |  |
| MiniMax OAuth (`minimax-oauth`) | 브라우저 OAuth(PKCE) — `hermes model` → "MiniMax (OAuth)" | `anthropic_messages` 전송, `https://api.minimax.io/anthropic`. 모델 `MiniMax-M2.7`, `MiniMax-M2.7-highspeed` | guides/minimax-oauth.md, integrations/providers.md |  |
| GitHub Copilot (`copilot`, `copilot-acp`) | 기기 코드 `hermes auth add copilot`, 또는 `COPILOT_GITHUB_TOKEN` / `GH_TOKEN` / `GITHUB_TOKEN` | plugin — 코어에서 빠져 `github-copilot` labs plugin으로 제공(`hermes plugins install github-copilot`). `gh` CLI · Copilot CLI 로그인은 더 이상 읽지 않음 | integrations/providers.md | v0.23.0 |
| Ollama Cloud (`ollama-cloud`) | API key `OLLAMA_API_KEY` (제목에는 "OAuth + API Key"라 적혀 있으나 본문은 API key 절차만 설명) | 모델 목록을 `ollama.com/v1/models`에서 받아 1시간 캐시 | integrations/providers.md |  |
| LM Studio (`lmstudio`) | 없음(선택 `LM_API_KEY`) | 기본 `http://localhost:1234/v1`. `model.lmstudio_load_mode jit`로 미리 올리기 생략 | integrations/providers.md |  |
| 로컬 서버: Ollama · vLLM · SGLang · llama.cpp(`llama-server`) | 없음(키 생략 가능) | `hermes model` → "Custom endpoint (self-hosted / VLLM / etc.)". 예: `http://localhost:11434/v1`, `:8000/v1`, `:30000/v1`, `:8080/v1` | integrations/providers.md |  |
| Custom Endpoint (`custom`) · Named Custom Providers(`providers:`) | `api_key` / `key_env` / `key_cmd` 또는 키 없음 | OpenAI 호환 `/v1/chat/completions`이면 연결. `transport`: `chat_completions` / `anthropic_messages` / `codex_responses`. `/model custom:<name>:<model>` | integrations/providers.md | v0.19.0 뒤(판 미확인) |
| 프록시 · 그 밖의 호환 서비스: LiteLLM Proxy, ClawRouter, Together AI, Groq, Perplexity, Cerebras, Mistral AI, Azure OpenAI, LocalAI, Jan | 각 서비스 키(ClawRouter는 USDC 결제) | 모두 Custom endpoint로 연결 | integrations/providers.md |  |
| NVIDIA Build / NIM (`nvidia`) | API key `NVIDIA_API_KEY` | 로컬 NIM은 `NVIDIA_BASE_URL` + `local-no-auth`. NIM 과금 출처 헤더 자동 | integrations/providers.md |  |
| Hugging Face Inference Providers (`huggingface`; 별칭 `hf`) | 토큰 `HF_TOKEN` | `router.huggingface.co/v1`. 모델 이름 접미 `:fastest` / `:cheapest` / `:provider_name` | integrations/providers.md |  |
| DeepInfra (`deepinfra`) | API key `DEEPINFRA_API_KEY` | 목록을 실시간 조회. 최상위 `reasoning_effort` 필드로 추론 켜고 끔 | integrations/providers.md | v0.19.0 뒤(판 미확인) |
| Alibaba: Qwen Cloud / DashScope (`alibaba`, `alibaba-cn`), Coding Plan (`alibaba-coding-plan`, 별칭 `alibaba_coding`, `alibaba-coding-plan-cn`), Token Plan (`alibaba-token-plan`, `alibaba-token-plan-cn`) | API key `DASHSCOPE_API_KEY`, `ALIBABA_CODING_PLAN_API_KEY`, `ALIBABA_TOKEN_PLAN_API_KEY` (CN용 `..._CN_API_KEY`) | Coding Plan 엔드포인트 `https://coding-intl.dashscope.aliyuncs.com/v1` | integrations/providers.md | v0.19.0 뒤(판 미확인) |
| Qwen OAuth (`qwen-oauth`) | 옛 Qwen CLI 토큰 파일 `~/.qwen/oauth_creds.json` | 중단됨(2026-04-15 무료 등급 종료). 기존 토큰이 살아 있는 동안만 동작 | integrations/providers.md |  |
| Kimi / Moonshot (`kimi-coding`, `kimi-coding-cn`) · z.ai / GLM (`zai`) | API key `KIMI_API_KEY`, `KIMI_CN_API_KEY`, `GLM_API_KEY` | Z.AI는 글로벌 · 중국 · 코딩 엔드포인트를 자동 탐색해 캐시 | integrations/providers.md |  |
| Tencent TokenHub (`tencent-tokenhub`) · Tencent TokenPlan (`tencent-tokenplan`) | API key `TOKENHUB_API_KEY`, `TOKENPLAN_API_KEY` | TokenPlan은 Anthropic Messages 엔드포인트 | integrations/providers.md | v0.21.0 |
| Ramp Router (`router`; 별칭 `ramp-router`, `ramp`, `router.com`) | API key `RAMP_ROUTER_API_KEY` | Responses 네이티브 게이트웨이, 계정별 실시간 목록 | integrations/providers.md | v0.21.0 |
| Actual Computer (`actual`; 별칭 `actual-computer`, `actualcomputer`, `aci`) | 호스티드 릴레이 `ACTUAL_API_KEY`, 로컬 데몬은 키 없음 | `https://api.actual.inc` 또는 `http://127.0.0.1:8080`. `/v1/chat/completions`만 사용 | integrations/providers.md | v0.21.0 |
| OpenCode Zen (`opencode-zen`) · OpenCode Go (`opencode-go`) | API key `OPENCODE_ZEN_API_KEY`, `OPENCODE_GO_API_KEY` | 대화별 `x-opencode-session` 헤더. 모델에 따라 `/zen/v1` · `/zen/go/v1` 릴레이 선택 | integrations/providers.md | v0.19.0 뒤(판 미확인) |
| CommandCode (`commandcode`, `commandcode-anthropic`) | API key `COMMANDCODE_API_KEY` | GOAT/Pro/Max/Provider 요금제에서 동작($1 Go 요금제는 API 없음) | integrations/providers.md | v0.21.0 |
| Meta Model API (`meta-ai`) | API key `MODEL_API_KEY` | Muse Spark 계열. `-contributor` 등급은 고를 때 확인을 물음. `META_BASE_URL` | integrations/providers.md | v0.21.0 |
| 그 밖의 API key 공급자: Fireworks AI (`fireworks`), NovitaAI (`novita`), AI Gateway (`ai-gateway`), Arcee AI (`arcee`), GMI Cloud (`gmi`), Nebius Token Factory (`nebius-token-factory`), Kilo Code (`kilocode`), Xiaomi MiMo (`xiaomi`), DeepSeek (`deepseek`), StepFun (`stepfun`) | API key `FIREWORKS_API_KEY`, `NOVITA_API_KEY`, `AI_GATEWAY_API_KEY`, `ARCEEAI_API_KEY`, `GMI_API_KEY`, `NEBIUS_API_KEY`, `KILOCODE_API_KEY`, `XIAOMI_API_KEY`, `DEEPSEEK_API_KEY`, `STEPFUN_API_KEY` | OpenAI 호환. 기본 URL은 `NOVITA_BASE_URL`, `GMI_BASE_URL`, `XIAOMI_BASE_URL`, `STEPFUN_BASE_URL` 등으로 바꿈 | integrations/providers.md | v0.21.0 |

#### 모델 · 계정 기능

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 공급자 · 기본 모델 설정 마법사 | 공급자 추가, OAuth, API key 입력, 엔드포인트 설정까지 하고 `model.provider` / `model.default`에 기록. 새 세션부터 적용 | `hermes model` | integrations/providers.md, user-guide/configuring-models.md |  |
| 세션 안 모델 바꾸기 | 이미 설정된 공급자 · 모델 사이만 전환. 기본은 그 세션만, `--global`은 `config.yaml`에도 기록. 전환 시 다음 메시지가 사전 압축될지 추정해 경고하고 프롬프트 캐시는 초기화됨 | `/model <model> --provider <provider>`, `/model ... --global`, `/model custom:<name>:<model>` | user-guide/configuring-models.md, integrations/providers.md |  |
| 한 턴만 모델 바꾸기 | 다음 한 턴만 다른 모델로 돌리고 성공 · 오류 · 중단 뒤 원래 모델로 복귀. 저장 안 함 | `/model claude-opus-4.6 --once` | user-guide/configuring-models.md |  |
| 대시보드 Models 페이지 | 주 모델과 보조 작업별 모델을 고르는 화면. 모델 카드의 **Use as**로 주 모델 · 보조 작업에 바로 지정 | 대시보드 Models 페이지의 **Change**, **Show auxiliary**, **Use as** | user-guide/configuring-models.md |  |
| 모델 별칭 | 자주 쓰는 모델에 짧은 이름을 붙여 `/model <alias>` · `hermes chat --model <alias>`로 사용. 별칭에 `base_url`, `api_key` / `key_env`도 지정 가능 | `model_aliases:` (config.yaml) | user-guide/configuring-models.md |  |
| 보조 모델(작업별) | vision · compression · MCP · approval · title_generation · review · triage_specifier 등 곁일을 작업마다 다른 공급자 · 모델로. 기본 `auto`는 주 모델 사용 | `auxiliary.<task>.provider` / `.model`, `hermes model` → **Configure auxiliary models...** | user-guide/configuring-models.md, user-guide/features/fallback-providers.md |  |
| 보조 작업 용량 오류 대체 | 지정한 보조 공급자가 HTTP 402 · 할당량 소진 등으로 못 받으면 작업별 체인 → 주 모델 순으로 넘어감. 일시적 429는 넘어가지 않음 | `auxiliary.<task>.fallback_chain` | user-guide/features/fallback-providers.md |  |
| 추론 강도 | 전역 · 모델별 추론 강도. 공급자가 받는 범위로 자동 조정(예: GPT-6.2는 `none`/`minimal`을 `low`로) | `/reasoning <level>`, `--reasoning`, `agent.reasoning_effort`, `agent.reasoning_overrides`, `auxiliary.<task>.reasoning_effort` | integrations/providers.md, user-guide/configuring-models.md |  |
| 속도 등급(Fast · Ultrafast) | 지원하는 구독 모델에서 Priority · Ultrafast 등급을 요청. 모델별로 기억 | `/fast` | user-guide/configuring-models.md, integrations/providers.md | v0.22.0 |
| 확장 컨텍스트 선택지 | 조건이 맞는 GPT-6.1 Sol에서 **GPT-6.1 Sol-900k** 선택지를 만들어 줌. `-900k` 접미는 로컬 선택일 뿐 OpenAI로 보내는 모델 id에서는 빠짐 | 모델 선택기에서 고름 | user-guide/configuring-models.md | v0.21.0 |
| 주 모델 대체 체인 | 429 · 500/502/503 · 401/403 · 404 · 잘못된 응답 때 대화를 잃지 않고 다음 공급자:모델로 전환. CLI · 게이트웨이 · 데스크톱 · 하위 에이전트 · cron에서 동작 | `fallback_providers:` 목록(옛 `fallback_model:`도 허용), `hermes fallback` | user-guide/features/fallback-providers.md, integrations/providers.md |  |
| 대체 체인 점검 | 세션을 열지 않고 항목마다 자격 · 해석 결과를 확인. `--live`는 항목마다 최소 요청 1건. 하나라도 준비 안 되면 종료 코드 1 | `hermes fallback check`, `--live`, `--json` | user-guide/features/fallback-providers.md | v0.23.2 |
| 곧 풀리는 한도면 전환 생략 | 한도 재개 시각이 이 초보다 가까우면 대체로 넘기지 않고 기다림. 기본 `0`(항상 전환) | `fallback.min_switch_reset_seconds` | user-guide/features/fallback-providers.md | v0.19.0 뒤(판 미확인) |
| 하위 에이전트 · cron 공급자 지정 | 하위 에이전트를 다른 공급자:모델로 보내고 대체 체인도 따로. 고정되지 않은 cron 작업은 주 체인을 물려받음 | `delegation.provider`, `delegation.model`, `delegation.fallback_providers` | user-guide/features/fallback-providers.md | v0.22.0 |
| OpenRouter 공급자 라우팅 | OpenRouter 뒤의 하위 공급자를 정렬 · 허용 · 제외 · 순서 지정. `extra_body.provider`로 전달 | `provider_routing:` 의 `sort`, `only`, `ignore`, `order`, `require_parameters`, `data_collection`; 모델 이름 접미 `:nitro`, `:floor` | user-guide/features/provider-routing.md, integrations/providers.md |  |
| 모델별 라우팅 고정 | 특정 모델에만 다른 라우팅 키를 적용(안 적은 키는 전역 값) | `provider_routing.models` | user-guide/features/provider-routing.md |  |
| OpenRouter Pareto Code Router | 코딩 품질 기준을 넘는 가장 싼 모델로 자동 라우팅. 기준 0.0–1.0, 기본 0.65 | `model.model: openrouter/pareto-code`, `openrouter.min_coding_score` | integrations/providers.md |  |
| OAuth 로그인 | 공급자별 OAuth 자격을 `~/.hermes/auth.json`과 자격 풀에 저장. 갱신 실패 토큰은 격리해 재시도하지 않음. Nous 기기 코드 로그인은 승인 후 30일 | `hermes auth add <provider> --type oauth`, `hermes auth add openai-codex --browser`, `/login`, `auth.codex_login_flow: browser` | integrations/providers.md, integrations/nous-portal.md | v0.19.0 뒤(판 미확인) |
| 빌린 CLI 로그인 통제 | Claude Code · Codex CLI의 로그인을 Hermes가 읽거나 갱신할지 정함 | `auth.adopt_external_logins: false` | integrations/providers.md | v0.22.0 |
| 원격 호스트에서 OAuth | 루프백 콜백이 필요한 로그인(Spotify `43827`, MCP `auth: oauth`, Codex `1455`)을 SSH 터널로 완료. 기기 코드 방식 공급자는 터널 불필요 | `ssh -N -L <port>:127.0.0.1:<port> user@remote-host`, `--no-browser` | guides/oauth-over-ssh.md |  |
| 구독 요금제 안내표 | Claude Max · Pro, ChatGPT, SuperGrok / X Premium+, Gemini 소비자 요금제가 Hermes에서 쓰이는지와 무엇이 차감되는지 정리 | 문서에 없음(안내 표) | integrations/providers.md | v0.19.0 뒤(판 미확인) |
| Nous Portal 명령 | 로그인 · 구독 상태, 모델 · Tool Gateway 라우팅 확인, 구독 관리 페이지 열기. 갱신 토큰은 프로필끼리 공유 | `hermes portal`, `hermes portal info`, `hermes portal status`, `hermes portal tools`, `hermes portal open`, `nous.keepalive_interval_seconds` | integrations/nous-portal.md |  |
| 구독 프록시 | 구독 자격을 붙여 주는 로컬 OpenAI 호환 통과 서버(`http://127.0.0.1:8645/v1`). 도구 없음. 허용 경로 `/v1/chat/completions`, `/v1/completions`, `/v1/embeddings`, `/v1/models`. 제공 어댑터 `nous`, `xai` | `hermes proxy start` (`--host 0.0.0.0 --port 8645`), `hermes proxy providers`, `hermes proxy status` | user-guide/features/subscription-proxy.md |  |
| 프롬프트 캐싱(공급자 자동) | xAI는 `x-grok-conv-id`, OpenCode는 `x-opencode-session` 헤더를 대화마다 보내 캐시를 유지. 세션 도중 모델 전환 · 대체는 캐시를 초기화 | 설정 없음(자동) | integrations/providers.md, user-guide/configuring-models.md |  |
| 컨텍스트 길이 감지 · 고정 | config → 공급자별 모델 설정 → 캐시 → 엔드포인트 `/models` → Anthropic `/v1/models` → OpenRouter → Nous Portal → models.dev → 기본 128K 순으로 창 크기를 정함 | `model.context_length`, `providers.<name>.models.<id>.context_length` | integrations/providers.md |  |
| 반복 출력 차단 | 응답이 반복 루프에 빠지면 약 130,000자 안에 스트림을 닫고 "Repetition Detected" 안내로 턴 종료 | 설정 없음(자동) | integrations/providers.md | v0.22.0 |
| 공급자별 요청 옵션 | 이름 붙인 공급자 항목에 추가 HTTP 헤더 · 요청 본문 · 키 명령을 지정 | `providers.<name>.extra_headers`, `extra_body`, `key_cmd`, `transport` | user-guide/configuring-models.md, integrations/providers.md | v0.19.0 뒤(판 미확인) |
| 로컬 모델 런타임 | llama.cpp를 내려받아 관리하고 하드웨어에 맞는 빌드 · 컨텍스트 크기를 자동으로 정함. 이미 도는 llama-server가 있으면 그것을 사용(기본 탐색 `:8080`) | 데스크톱 **Settings → Providers → Local Models**, `--local`, `local_runtime.enabled`, `local_runtime.backend`, `local_runtime.detect_ports` | user-guide/local-models.md | v0.22.0 |
| 모델 카탈로그 매니페스트 | OpenRouter · Nous Portal 선택 목록을 원격 JSON에서 받아 `~/.hermes/cache/model_catalog.json`에 캐시(기본 20분). 실패 시 내장 스냅숏 | `model_catalog.enabled`, `model_catalog.url`, `model_catalog.ttl_minutes`, `model_catalog.providers.<p>.url` | reference/model-catalog.md |  |
| 선택기에서 공급자 숨기기 | 자격이 있어도 `/model` 선택기에 안 보이게 함 | `model_catalog.excluded_providers` | reference/model-catalog.md |  |
| 모델 목록 REST | 인증된 공급자와 선별 모델 목록을 스크립트로 조회 | `GET /api/model/options` + 헤더 `X-Hermes-Session-Token` | user-guide/configuring-models.md, user-guide/features/api-server.md |  |
| 데이터 학습 등급 확인 | `-contributor` 접미 모델은 고를 때 확인을 묻고, 무인 실행은 승인 기록이 있어야 진행 | `hermes config set security.allow_data_training_tiers_noninteractive true` | user-guide/configuring-models.md | v0.19.0 뒤(판 미확인) |
| 퇴역 xAI 모델 설정 고치기 | 퇴역한 `grok-4*`, `grok-3` 등을 가리키는 설정을 찾아 대체 모델로 바꿈(기본은 미리 보기) | `hermes migrate xai`, `hermes migrate xai --apply` | integrations/providers.md |  |
| Mixture of Agents | 이름 붙인 프리셋이 가상 공급자 `moa`의 모델로 나타남. 참조 모델들이 먼저 분석하고 aggregator가 응답 · 도구 호출을 함 | `/model <preset> --provider moa`, `/moa <prompt>`(한 턴), `hermes moa list` / `configure` / `delete` | user-guide/features/mixture-of-agents.md |  |
| Codex app-server 런타임 | `openai/*` · `openai-codex/*` 턴을 Codex CLI app-server에 넘겨 Codex의 도구 · 샌드박스로 실행. Hermes 도구는 MCP 콜백으로 제공하고 `delegate_task`, `memory`, `session_search`, `todo`는 못 씀 | `/model --runtime codex_app_server` (되돌리기 `/model --runtime auto`), `model.openai_runtime`, `model.codex_bin` | user-guide/features/codex-app-server-runtime.md |  |

### 3.13 프로필 · 설정

#### 프로필

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 프로필 (Profiles) | 프로필마다 별도 Hermes 홈(자체 `config.yaml`, `.env`, `SOUL.md`, 기억, 세션, 스킬, 크론, 상태 DB). 만들면 이름이 곧 명령 별칭(`coder chat`). `-p`로 지정하거나 `profile use`로 기본값 고정. 프롬프트 · 배너에 활성 프로필 표시. 목록 · 상세 · 이름 바꾸기 · 삭제, 기본 프로필은 표시 이름만 바꿈. | `hermes profile create <name>`, `hermes -p <name> …`, `hermes profile use <name>`, `hermes profile list`, `show`, `rename`, `delete <name> [--yes]` | user-guide/profiles.md | |
| 프로필 복제 옵션 | `--clone`: 설정 · `.env` · `SOUL.md` · 스킬 · `MEMORY.md`/`USER.md` 복사. `--clone-all`: 전부 복사. 어떤 복제도 메시징 채널(봇 토큰 · 허용 목록 · `platforms:` 설정)은 복사하지 않으며 따로 선택해야 함. | `hermes profile create <name> --clone`, `--clone-all`, `--clone-from`, `--clone-channels` | user-guide/profiles.md | `--clone-channels`: v0.22.0 |
| 프로필 내보내기 · 가져오기 (파일) | 프로필을 `.tar.gz` 하나로 묶고(자격 증명은 빠짐) 다른 곳에서 새 프로필로 풂. 버전 관리 없음. | `/export [name] [-o path]`, `/import <file> [--name <name>]`, `hermes profile export <name>`, `hermes profile import <file>` | user-guide/profile-distributions.md | |
| 프로필 배포판 (Profile Distributions) | git 저장소로 에이전트 전체(SOUL, 설정, 스킬, 크론, MCP)를 배포 · 설치 · 갱신. 갱신 때 배포판 소유 파일만 바꾸고 기억 · 세션 · `.env` · `config.yaml`은 보존. 배포판의 새 크론 작업은 멈춘 상태로 설치. 서명 없음. | `distribution.yaml`(프로필 루트), `hermes profile install <repo> [--alias] [-y]`, `hermes profile update <name> [--force-config]` | user-guide/profile-distributions.md | |
| 프로필별 게이트웨이 서비스 · 토큰 잠금 | 프로필마다 자체 systemd/launchd 서비스로 게이트웨이를 띄움. 두 프로필이 같은 봇 토큰(Telegram · Discord · Slack · WhatsApp · Signal)을 쓰면 두 번째가 충돌 프로필 이름과 함께 거부됨. Docker 이미지에서는 s6 서비스 슬롯으로 등록. | `<name> gateway install`, `<name> gateway start` | user-guide/profiles.md, user-guide/multi-profile-gateways.md | |
| 게이트웨이 다중화 (multiplexing) · 프로필 라우팅 | 게이트웨이 프로세스 하나가 기기의 모든 프로필 메시지를 받음. 프로필은 자격 증명(봇 토큰) 또는 URL 접두사 `/p/<profile>/`로 고름. 봇 하나를 여러 커뮤니티가 쓰면 길드 · 채널 · 사용자별로 프로필에 연결. `hermes update`가 프로필별 게이트웨이를 다중화로 옮김. | `hermes config set gateway.multiplex_profiles true` + `hermes gateway restart`, `gateway.profile_routes`, `hermes gateway migrate --multiplex`, 임시 되돌리기 `gateway.standalone: true` | user-guide/multi-profile-gateways.md | `gateway.standalone`: v0.22.0 |

#### 설정(config.yaml 주요 영역)

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 설정 관리 명령 · 우선순위 | 우선순위: CLI 인자 > `~/.hermes/config.yaml` > `~/.hermes/.env` > 내장 기본값. 비밀은 `.env`, 나머지는 `config.yaml`. `config.yaml`에서 `${VAR_NAME}`로 환경 변수 참조. Hermes가 쓰는 자격 증명은 `.env`에 저장하고 설정에는 참조만 둠. | `hermes config`, `hermes config edit`, `get KEY`, `set KEY VAL`, `unset KEY`, `check`, `migrate` | user-guide/configuration.md | |
| 관리 범위 (Managed Scope) | 관리자가 `/etc/hermes/config.yaml` · `/etc/hermes/.env`에 고정한 키는 사용자 설정 · `.env` · 셸 환경보다 우선. 키 단위(leaf) 병합. 고정된 키는 `hermes config set`이 거부. 강제 수단은 파일 권한뿐(root 소유), Linux/POSIX 우선. | `/etc/hermes/`에 파일 배치, 위치 변경은 `HERMES_MANAGED_DIR`(실행 환경에서만) | user-guide/managed-scope.md | |
| 원격 설정 (Remote Config) | `config.yaml` 대신 설정 평면(config plane)에서 프로필 설정을 받아 옴. 전역 · 테넌트 · 그룹 · 소유자 · 에이전트 층을 합치고 상위에서 잠근 키는 에이전트가 못 바꿈. 시작 때 받아 오지 못하면 종료(fail closed). `hermes config edit`, 프로필 복제, `hermes backup`/`import` 등은 거부. | `HERMES_CONFIG_BACKEND=remote`, `HERMES_CONFIG_INSTANCE_ID`, `HERMES_CONFIG_REMOTE_URL` | user-guide/remote-config.md | v0.23.0 |
| 보조 모델 (Auxiliary Models) | 이미지 분석 · 세션 제목 · 컨텍스트 압축 같은 곁일에 쓰는 모델을 작업별로 지정. 기본 `auto`는 주 모델을 씀. 작업별 대체 사슬 · 동시 실행 제한 항목 있음. | `auxiliary.*.provider: "auto"`(작업별 블록), `hermes model` → "Configure auxiliary models" | user-guide/configuration.md | |
| 추론 강도 · 답 길이 · 빠른 모드 | 추론 강도: `none, minimal, low, medium, high, xhigh, max, ultra`(비우면 medium). Responses API 계열은 답 길이 `low/medium/high`. 빠른 모드는 제공자에 우선 처리 등급을 요청(`fast`, `priority`, `ultrafast`, `auto`, `cold`). | `agent.reasoning_effort`, `agent.text_verbosity`, `agent.service_tier`, `agent.fast_auto_seconds: 60` | user-guide/configuration.md | `text_verbosity`: v0.22.0 |
| 표시 · 스트리밍 옵션 | 도구 진행 표시 `off \| new \| all \| verbose`, 포커스 보기, 플랫폼별 덮어쓰기, 중간 메시지, 스킨, 압축 출력. 토큰 스트리밍과 추론 토큰 표시. | `display.tool_progress`, `display.focus_view`, `display.platforms`, `display.interim_assistant_messages`, `display.skin`, `display.compact`, `display.streaming: true`, `display.show_reasoning: true` | user-guide/configuration.md | |
| 빠른 명령 (Quick Commands) | LLM을 부르지 않고 셸 명령을 실행하는(토큰 0) 사용자 정의 명령, 또는 슬래시 명령의 별칭. 메시징 플랫폼에서도 사용. | `quick_commands.<name>.type: exec` + `command: …` | user-guide/configuration.md | |
| 도구 출력 · 파일 읽기 한도 | `read_file` 한 번 최대 100,000자(넘으면 거부, 같은 구간 재읽기는 중복 제거). 터미널 출력 50,000자(앞 40% + 뒤 60% 유지), `read_file` 2,000줄 · 줄당 2,000자. 너무 큰 도구 결과는 디스크에 저장하고 미리 보기만 남김(MCP 결과는 50,000자부터). 컨텍스트 파일은 모델 창에 맞춘 동적 상한. | `file_read_max_chars`, `tool_output.max_bytes` / `max_lines` / `max_line_length`, `tool_budget.mcp_result_size_chars`, `context_file_max_chars` | user-guide/configuration.md | `tool_budget.mcp_result_size_chars`: v0.19.0 뒤(판 미확인) |
| 프롬프트 캐싱 | 제공자가 지원하면 자동으로 켜짐. Claude(Anthropic · OpenRouter · Nous Portal)는 시스템 프롬프트와 스킬 블록에 `cache_control` 지점을 붙임. TTL 등급을 고르거나 끌 수 있고 제공자별 상한을 둘 수 있음. | `prompt_caching.cache_ttl: "auto" \| "5m" \| "1h" \| "off"`, `prompt_caching.route_ttl_ceilings` | user-guide/configuration.md | `route_ttl_ceilings`: v0.19.0 뒤(판 미확인) |
| 도구 사용 강제 · 도구 루프 가드 | 행동을 말로만 하고 도구를 부르지 않는 모델에 시스템 프롬프트 지침을 넣음. 같은 도구 호출이 반복 실패하거나 같은 결과만 돌아오면 경고를 넣고, 설정에 따라 턴을 멈춤(게이트웨이 · 크론은 기본 멈춤). | `agent.tool_use_enforcement: "auto" \| true \| false \| [..]`, `tool_loop_guardrails.warnings_enabled`, `hard_stop_enabled`, `non_interactive_hard_stop_enabled`, `warn_after.*` | user-guide/configuration.md | |
| 끝내기 전 검증 (Verify-on-Stop) | 코드를 고쳤는데 테스트 · 빌드 · 린트 증거가 없으면 최종 답을 받지 않고 이어서 하라는 메시지를 넣음. 기본 꺼짐, 턴당 최대 3번. 증거 기록은 `~/.hermes/verification_evidence.db`. | `agent.verify_on_stop: true \| false \| "auto"`, `agent.max_verify_nudges: 3`, `agent.verify_guidance`, `agent.coding_instructions` | user-guide/configuration.md | v0.19.0 뒤(판 미확인) |
| 그 밖의 설정 영역(묶음) | 실행 한도(`runtime.nofile_soft_limit: 4096`, `runtime.malloc_arena_max: 4`), `database:`(state.db 저널 모드), `updates:`, `memory:`(글자 한도 · `write_approval`), `skills.config`, `agent.disabled_toolsets`(전역 도구셋 끄기), `privacy.redact_pii`, `security.redact_secrets`, `human_delay.mode`, `code_execution`(`mode`, `timeout: 300`, `max_tool_calls: 50`), `delegation:`, `agent.clarify_timeout: 90`, `goals.max_turns: 20`, `network.force_ipv4`, `onboarding:`, `webapp:`, `dashboard:`, 게이트웨이 운영(`agent.restart_drain_timeout`, `agent.session_stall_timeout: 300`). | 각 키를 `config.yaml`에 | user-guide/configuration.md | `runtime.malloc_arena_max` · `webapp:`: v0.23.0, `agent.session_stall_timeout`(stall watchdog): v0.20.0, `runtime.nofile_soft_limit`: v0.19.0 뒤(판 미확인) |

#### 실행 환경(터미널 백엔드 · Docker · 워크트리 · OS)

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 터미널 백엔드 (`terminal.backend`) | 셸 명령이 실제로 도는 곳. `local`(호스트, 격리 없음), `docker`(지속 컨테이너 하나), `ssh`(원격 서버, ControlMaster 재사용), `modal`(작업별 클라우드 VM, 스냅숏), `daytona`(중지/재개되는 작업 공간), `vercel_sandbox`(클라우드 microVM, 스냅숏), 플러그인 백엔드 `singularity` · `sprites`. 명령당 제한 시간 기본 180초. | `terminal.backend: local \| docker \| ssh \| modal \| daytona \| vercel_sandbox \| <plugin backend>`, `terminal.timeout`; SSH는 `TERMINAL_SSH_HOST`, `TERMINAL_SSH_USER`, `TERMINAL_SSH_KEY` | user-guide/configuration.md | `vercel_sandbox`: v0.20.0 |
| Docker 백엔드 옵션 · 강화 | 프로필마다 지속 컨테이너 하나를 세션 · `/new` · 하위 에이전트 · 크론이 공유. 모든 capability 제거 후 최소만 추가, `no-new-privileges`, PID 256개 제한, 크기 제한 tmpfs. 호스트 작업 디렉터리 · 자격 증명은 명시해야만 들어감. | `terminal.docker_image`, `docker_volumes`, `docker_forward_env`, `docker_env`, `docker_mount_cwd_to_workspace: false`, `docker_run_as_host_user: false`, `container_persistent: true` | user-guide/configuration.md, user-guide/security.md | 기본 이미지 `nousresearch/hermes-sandbox:desktop`: v0.22.0 |
| 원격 상태 되돌려 받기 | SSH · Modal · Daytona 백엔드는 세션 중 `~/.hermes/` 상태를 원격에 밀어 넣고 끝날 때 바뀐 상태 파일을 호스트로 되돌려 받음(3번 재시도, 2GiB 넘는 보관 파일은 거부). 작업 트리 파일은 대상 아님. | 자동; 상한은 `terminal.sync_back_max_bytes` | user-guide/configuration.md | v0.19.0 뒤(판 미확인) |
| 셸 상태 유지 · HOME 정책 · 임시 디렉터리 | 로컬 · SSH 백엔드는 명령마다 새 `bash`지만 작업 디렉터리와 `export`한 변수는 이어짐. 하위 프로세스 HOME을 실제 사용자 홈으로 할지 프로필 홈으로 할지 고름. 세션 임시 파일은 `/tmp` 대신 `~/.hermes/cache/terminal`, 스크래치는 `~/.hermes/cache/scratch`. | `terminal.persistent_shell: true`, `terminal.home_mode: auto \| real \| profile`, `terminal.temp_dir` | user-guide/configuration.md | `terminal.temp_dir`: v0.19.0 뒤(판 미확인) |
| Git 워크트리 격리 | `-w`는 저장소 안 `.worktrees/`에 일회용 워크트리와 `hermes/…` 가지를 만들어 그 안에서 세션을 돌림(병렬 에이전트용). 세션 중에는 `/worktree new`로 만들고 도구를 그쪽으로 돌림. 끝낼 때 미커밋 · 미푸시가 있으면 유지 / 보관 후 제거 / 버림을 물음. 6시간마다 낡은 트리(임시 24시간, 이름 붙은 것 72시간)를 정리하고 변경이 있으면 보관 후 제거. | `hermes -w`, `hermes -w -z "…"`, `/worktree new <name>`, `/worktree`, `/worktree list`, `worktree_sync: false`, `hermes worktree restore` | user-guide/git-worktrees.md | `hermes worktree`: v0.22.0, `/worktree new`: v0.19.0 뒤(판 미확인) |
| Hermes를 Docker 안에서 실행 | 에이전트 자체를 컨테이너로 실행. 모든 상태는 `/opt/data`(호스트 `~/.hermes/`) 볼륨, 설치 트리 `/opt/hermes`는 읽기 전용. 이미지 태그 `latest`/`stable`, `main`, `X.Y.Z`(amd64 · arm64). 대시보드는 같은 컨테이너의 s6 서비스. 프로필마다 s6 게이트웨이 슬롯과 자동 재시작. 업그레이드는 이미지 pull 후 컨테이너 재생성. | `docker run … nousresearch/hermes-agent`, `HERMES_DASHBOARD=1`, 컨테이너 안에서 `hermes profile create <name>` | user-guide/docker.md | |
| 이그레스 자격 증명 주입 프록시 (iron-proxy) | Docker 샌드박스에는 실제 API 키 대신 불투명한 프록시 토큰만 주고, 호스트의 iron-proxy가 허용된 상위 호스트로 나가는 요청에서 토큰을 실제 키로 바꿈. 로컬 CA를 샌드박스에 마운트. Docker 백엔드에만 연결됨. Bitwarden에서 키를 가져올 수 있음. | `hermes egress install`, `hermes egress setup [--from-bitwarden] [--rotate-tokens]`, `hermes egress start \| stop \| restart \| reload \| status \| disable \| config` | user-guide/egress/iron-proxy.md | |
| Docker 네트워크 이그레스 격리(구성 안내) | Hermes를 Docker로 돌릴 때 `network_mode: host` 대신 격리된 Docker 네트워크와 허용 목록 이그레스 프록시를 두는 Compose 구성 안내. Hermes 기능이 아니라 배포 구성. | Compose 파일 덮어쓰기(문서의 예시) | user-guide/egress/network-isolation.md | v0.19.0 뒤(판 미확인) |
| Windows 네이티브 · WSL2 | 네이티브 Windows 10/11에서 CLI · TUI · 게이트웨이 · 크론 · 브라우저 · MCP · 대시보드 동작. 터미널 도구는 Git Bash로 명령 실행. 게이트웨이 자동 시작은 예약 작업(실패 시 시작 폴더). 데스크톱 MSIX는 Windows 11 22H2 이상. WSL2는 systemd 서비스 경로. | `iex (irm https://hermes-agent.nousresearch.com/install.ps1)`, `hermes gateway install` | user-guide/windows-native.md, user-guide/windows-wsl-quickstart.md | MSIX: v0.22.0 |

#### 컨텍스트 압축 · 예산

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 컨텍스트 압축 (`compression`) | 대화가 컨텍스트 한도의 50%(기본)에 이르면 별도 LLM 호출로 오래된 부분을 요약. 최근 20개 메시지와 처음 3개(시스템 제외)는 보존, 같은 세션 id에서 제자리 압축. 요약 모델은 `auxiliary:` 아래에서 지정. | `compression.enabled: true`, `threshold: 0.50`, `threshold_tokens`, `target_ratio: 0.20`, `protect_last_n: 20`, `protect_first_n: 3`, `in_place: true`; 수동은 `/compress` | user-guide/configuration.md, guides/troubleshooting-agent-quality.md | `in_place`: v0.19.0 뒤(판 미확인) |
| 압축 부가 옵션 | 꼬리 보존 방식(`lean` 기본), 유휴 시 압축, 다음 요약을 미리 준비, LLM 없이 큰 도구 결과만 줄이는 가지치기, 채팅 플랫폼에 진행 알림, 게이트웨이 안전 한도와 대기 시간 상한. | `compression.tail_mode: lean`, `idle_compact_after_seconds: 0`, `prepare_ahead: false`, `proactive_prune_tokens: 0`, `progress_notices: false`, `hygiene_hard_message_limit: 5000`, `context_timeout_seconds: 120` | user-guide/configuration.md | `tail_mode`: v0.21.0, `prepare_ahead`: v0.23.0 |
| 컨텍스트 엔진 선택 | 토큰 한도에 가까울 때 대화를 다루는 엔진을 고름. 기본 `compressor`(손실 요약). 플러그인 엔진(예: `lcm`)은 자동으로 켜지지 않고 이름을 명시해야 함. | `context.engine: "compressor"`, `hermes plugins` → Provider Plugins → Context Engine | user-guide/configuration.md | |
| 반복 예산 · 재시도 | 대화 턴당 도구 반복 수 상한. 기본 무제한. 상한을 두면 소진 시 마무리 요청 메시지 한 번과 유예 호출(grace call) 한 번. 선택적 일회성 경고 비율. 제공자 호출 재시도 3번 뒤 대체 제공자, 그 뒤 장애면 기다렸다 다시 시도 5회. | `agent.max_turns: none`, `agent.budget_warning_ratio`, `agent.api_max_retries: 3`, `agent.auto_recovery_cycles: 5` | user-guide/configuration.md | `auto_recovery_cycles`: v0.22.0, `budget_warning_ratio`: v0.19.0 뒤(판 미확인) |
| 벽시계 실행 예산 | 대화 실행마다 시간 예산(초). 80% 지나면 마무리하라는 알림을 한 번 넣고, 남은 시간에 맞춰 무응답 제한 시간을 줄임. 기본 꺼짐, 사용자 메시지마다 초기화. | `agent.run_budget_seconds`, `hermes chat --run-budget 850 -q "..."` | user-guide/configuration.md | v0.19.0 뒤(판 미확인) |
| 컨텍스트 압박 경고 | 압축 임계값까지의 진행률이 60%면 안내, 85%면 경고를 CLI 진행 막대와 메시징 알림으로 표시. 모델 컨텍스트에는 아무것도 넣지 않음. | 자동(설정 없음) | user-guide/configuration.md | |

#### 개인화(성격 · 스킨 · 언어 · 펫) · 컨텍스트 파일

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 정체성 파일 (SOUL.md) | 에이전트의 기본 성격 · 말투를 정하는 파일. 시스템 프롬프트 첫 자리에 그대로 들어간다. 없으면 기본 파일을 자동 생성하고, 있는 파일은 덮어쓰지 않는다. `HERMES_HOME`에서만 읽고 작업 폴더는 보지 않는다. 주입 패턴이 걸려도 차단하지 않고 경고만 한다 | `~/.hermes/SOUL.md` 또는 `$HERMES_HOME/SOUL.md` 편집 | user-guide/features/personality.md, guides/use-soul-with-hermes.md, user-guide/which-file-does-what.md |  |
| 성격 프리셋 (/personality) | 세션에 덧씌우는 말투 프리셋. 내장 14종(helpful · concise · technical · creative · teacher · kawaii · catgirl · pirate · shakespeare · surfer · noir · uwu · philosopher · hype). 직접 정의하거나 내장 이름을 덮어쓸 수 있다. 선택은 `display.personality`에 이름으로 저장 | `/personality <name>`, 해제 `/personality none`(`default` · `neutral`도 같음), 사용자 정의 `agent.personalities`(최상위 `personalities:`도 가능) | user-guide/features/personality.md, user-guide/cli.md |  |
| CLI 스킨 (skins) | 배너 색 · 스피너 얼굴과 동사 · 응답 상자 라벨 · 에이전트 이름 · 도구 접두 문자를 바꾼다. 내장 9종(default · ares · mono · slate · daylight · warm-lightmode · poseidon · sisyphus · charizard). 사용자 스킨은 빠진 값을 default에서 물려받음. `customCSS`(32 KiB 이하)는 데스크톱 · 대시보드에만 적용. `/skin` 전환은 그 세션만 | `/skin`, `/skin <name>`, `display.skin`, `~/.hermes/skins/<name>.yaml` | user-guide/features/skins.md |  |
| 데스크톱 테마 · 글꼴 · 화면 언어 | 내장 테마와 VS Code Marketplace 테마 가져오기, 채팅 글꼴 · 터미널 글꼴(프로필별), 앱 화면 언어 전환(영어 · 중국어 간체 / 번체 · 일본어 · 아랍어 · 러시아어). 표시 설정은 기기마다 `ui-preferences.json` 하나에 저장돼 앱과 웹앱이 같이 쓴다 | Settings → Appearance, 명령 팔레트 *Install theme*, `desktop.font_family`, `terminal.font_family` | user-guide/desktop.md | v0.19.0 뒤(판 미확인) |
| 펫 (Petdex 마스코트) | 에이전트 상태(idle · run · review · wave · jump · failed · waiting)에 반응하는 스프라이트를 CLI · TUI · 데스크톱에 표시. 꾸밈일 뿐 토큰 · 동작에 영향 없음. 기본 꺼짐. 글 설명으로 새 펫을 생성할 수도 있다(참조 이미지를 받는 이미지 생성 backend 필요) | `hermes pets list`, `hermes pets install <slug> --select`, `hermes pets select`, `hermes pets scale <factor>`, `hermes pets off`, `hermes pets doctor`, `/pet`, `/pet <slug>`, `/pet hatch <description>`, `display.pet.enabled`, `display.pet.slug`, `display.pet.render_mode`, `HERMES_PET_IMAGE_PROVIDER` | user-guide/features/pets.md | `/pet hatch`만 v0.19.0 뒤(판 미확인) |
| 언어 팩 (language packs) | 화면 고정 문구(승인 프롬프트 · 게이트웨이 응답 · 팁)의 언어. 17개 내장. 플러그인이나 프로필별 덮어쓰기 파일로 언어를 더하거나 문구를 고친다. 에이전트 응답 · 도구 출력 · 슬래시 명령 이름은 번역 대상이 아님 | `hermes config set display.language <id>`, `HERMES_LANGUAGE`, 플러그인 `plugin.yaml`의 `provides_locales` + `locales/<lang>.yaml`(`.tui.yaml`, `.desktop.yaml`), 개인 덮어쓰기 `<HERMES_HOME>/locales/<lang>.yaml`, 검사 `hermes plugins validate <dir>` | user-guide/features/language-packs.md | v0.22.0 |
| 프로젝트 컨텍스트 파일 | 작업 폴더의 지침 파일을 시스템 프롬프트에 자동으로 싣는다. 한 세션에 한 종류만: `.hermes.md` → `AGENTS.override.md` → `AGENTS.md` → `CLAUDE.md` → `.cursorrules`. git 저장소 안이면 루트부터 작업 폴더까지의 `AGENTS.md`를 이어 붙이고, 하위 폴더 파일은 에이전트가 그 폴더를 건드릴 때 도구 결과에 덧붙인다(파일당 32,000자). 주입 패턴이 걸리면 그 파일은 차단. 길이 한도를 넘으면 앞 70% · 뒤 20%만 남김 | 파일을 두면 자동. `context_file_max_chars`, `context_file_read_timeout`, 건너뛰기 `--ignore-rules` / `HERMES_IGNORE_RULES=1` | user-guide/features/context-files.md, user-guide/which-file-does-what.md, guides/tips.md | `AGENTS.override.md`만 v0.19.0 뒤(판 미확인) |

### 3.14 화면(TUI · 웹 · 대시보드 · 데스크톱)

#### 화면 — CLI · TUI

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| CLI 화면 배치 · 상태 표시줄 | `modern`(기본): 스크롤백에 줄 단위로 찍어 창 크기를 바꿔도 깨지지 않음. `classic`: 상자형 패널. 상태 표시줄에 모델 · 컨텍스트 사용률 · 비용 · 압축 횟수 · 백그라운드 작업 수 · 경과 시간 · YOLO 경고. 사용량 · 컨텍스트 분해 명령 포함 | `display.cli_layout`(modern · classic), `display.status_bar.fields`, `/usage`, `/context [all]`, `/status` | user-guide/cli.md | v0.23.0 |
| TUI (모달 · 마우스 지원 터미널 UI) | 같은 런타임 위의 새 터미널 화면. 모델 · 세션 고르기와 승인 · 되묻기가 모달로 뜨고, 세션 준비 전에도 입력 가능. 프로필의 공용 게이트웨이에 붙고 끊기면 같은 세션으로 다시 붙는다. Node.js 20 이상 필요. 승인 창에서 "거절하고 대신 할 일 지시" 선택 가능 | `hermes --tui`, `HERMES_TUI=1`, `display.interface: tui`, 한 번만 classic으로 `hermes --cli`, 자동 이어가기 `HERMES_TUI_RESUME=1` | user-guide/tui.md |  |
| TUI 라이브 세션 전환기 | 한 터미널에서 여러 TUI 세션을 띄워 두고 오가며, 새 세션에 프롬프트를 보내 놓을 수 있다(세션별 모델 선택 가능) | `Ctrl+X`, `/resume`, `/resume new`, 상태줄의 `N live sessions` 클릭 | user-guide/tui.md |  |
| 작업 모니터 · 라이브 독 | 하위 에이전트와 백그라운드 프로세스, 서 있는 `/goal`, `/queue` 대기 프롬프트를 입력창 위에 보여 주고, 전체 화면 모니터에서 로그 보기 · 방향 지시(steer) · 중지 | `Ctrl+T` / `F6`(전체 모니터), `Ctrl+R` / `F7`(독 접기), TUI `/agents`(별칭 `/tasks`) | user-guide/cli.md, user-guide/tui.md |  |
| 표시 상세 조절 | 도구 진행 표시 단계(off → new → all → verbose), TUI의 구역별 접기(thinking · tools · subagents · activity), 도구 미리보기 길이, 인라인 이미지 방식, 마우스 추적, 밝은 터미널 테마 감지, 바쁨 표시 모양. TUI는 LaTeX 수식을 유니코드로 표시 | `/verbose`, `/verbose details …`, `display.details_mode`, `display.sections`, `display.tool_preview_length`, `display.inline_images`, `display.mouse_tracking` / `/mouse`, `HERMES_TUI_THEME`, `display.tui_status_indicator` / `/statusbar indicator` | user-guide/tui.md, user-guide/cli.md |  |
| 단축키 — CLI | `Enter` 보내기 · `Alt+Enter` / `Ctrl+J` / `Shift+Enter` 줄바꿈(줄 끝 `\`도 가능) · `Alt+V` 이미지 붙여넣기 · `Ctrl+V` 붙여넣기 · `Ctrl+B` 음성 녹음 · `Ctrl+G` 또는 `Ctrl+X Ctrl+E` 외부 편집기 · `Ctrl+S` 초안 보관 / 복원 · `Ctrl+C` 초안 지움 → 중단(2초 안에 두 번이면 강제 종료) · `Esc Esc` 이전 프롬프트로 되감기 / 분기(`/rewind`) · `Ctrl+T` / `F6` 작업 모니터 · `Ctrl+R` / `F7` 독 접기 · `Ctrl+D` 종료(턴은 계속) · `Ctrl+Z` 일시 중지(Unix) · `Tab` 자동 완성 / 대기열 넣기 | 기본. 줄바꿈 단축키 끄기 `display.cli_multiline_shortcuts: false`, 녹음 키 `voice.record_key` | user-guide/cli.md |  |
| 단축키 — TUI (CLI와 다른 것) | `Ctrl+T` `/agents` 전체 목록(`Enter` / `t` 기록, `d` 상세, `e` 방향 지시, `x` 중지) · `Ctrl+R` / `F7` 독 접기 · `Ctrl+P` 접힌 붙여넣기 펼치기 · `Cmd+V` / `Ctrl+V` 글 → 이미지 순 붙여넣기 · `Ctrl+X` 세션 전환기 / 대기 메시지 삭제 · `Esc Esc` 기록 훑기(`←→` 프롬프트 선택, `Enter` 고쳐 다시 보내기, `f` 분기) · 전환기 안 `Ctrl+D` 닫기, `Ctrl+N` 새 세션 · 마우스 끌기 선택 | 기본. VS Code 계열 터미널 키 설정은 `/terminal-setup` | user-guide/tui.md |  |

#### 화면 — 데스크톱 · 웹앱 · 대시보드

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 데스크톱 앱 (Hermes Desktop) | CLI와 같은 설정 · 세션 · 스킬을 쓰는 네이티브 앱(macOS · Windows · Linux). 프로필의 게이트웨이에 붙고 앱을 꺼도 게이트웨이는 계속 돈다. 공급자 · 모델 · 도구 · MCP 설정과 스킬 · cron · 프로필 · 메신저 관리 화면 포함. 프로필이 둘 이상이면 설정이 어느 프로필에 적용될지 **Applies to**로 고른다 | `hermes desktop` (`--skip-build`, `--force-build`, `--build-only`, `--source`, `--cwd PATH`, `--ignore-existing`), `HERMES_DESKTOP_CWD` | user-guide/desktop.md |  |
| 데스크톱 채팅 화면 | 도구 활동 스트리밍, 파일 끌어다 놓기, 오른쪽 미리보기 레일(웹 · 파일 · 도구 출력), 내장 브라우저에서 요소에 주석 달아 보내기(Annotate), 대기 중 메시지 편집, 긴 대화용 타임라인 레일, 찾기, 생성물 모음(Artifacts), 상태줄의 세션별 YOLO 토글 · 컨텍스트 사용 미터, 입력창의 모델 · 추론 강도 선택 | 앱 기본. 찾기 `Cmd/Ctrl+F`, 상태줄 표시 `Cmd/Ctrl+Shift+S` | user-guide/desktop.md |  |
| 창 · 탭 · 패널 · 터미널 · Git 검토 · HUD | 세션 탭과 여러 창, Simple / Advanced 인터페이스 모드와 저장 배치, 트레이로 최소화, 게이트웨이별 내장 터미널, Git 검토 패널(스테이지 · 커밋 · PR 생성)과 worktree 만들기, 항상 위에 뜨는 HUD 모드, 전역 단축키 Quick Entry, 명령 팔레트, 단축키 재지정 | `Cmd/Ctrl+T` 탭, `Cmd/Ctrl+Shift+N` 창, Ctrl+백틱 터미널, `Cmd/Ctrl+G` 검토, `Cmd/Ctrl+Shift+B` worktree, `⌘/Ctrl+Shift+H` HUD, `Ctrl/Cmd+Shift+Space` Quick Entry(Settings → Advanced → Quick Entry), `Cmd+K` 팔레트, Settings → Keyboard Shortcuts | user-guide/desktop.md | HUD 모드 v0.21.2 · Quick Entry v0.20.0 · Interface mode는 v0.19.0 뒤(판 미확인) · Git 검토 패널은 v0.19.0에 있음 |
| 웹앱 — 브라우저에서 쓰는 데스크톱 작업공간 (Webapp) | 게이트웨이가 데스크톱 작업공간(세션 · 프로필 · 파일 · Git 검토 · 터미널)을 브라우저에 제공. 웹 대시보드와는 다른 것. 기본 `http://127.0.0.1:9120`, 60초짜리 일회용 로그인 링크. 다른 기기에서 열려면 로그인 게이트 필요. 업로드 파일당 16 MiB | `hermes config set webapp.enabled true` → `hermes gateway restart` → `hermes webapp` (`--no-open`, `--status`, `--sign-out`), `webapp.host`, `webapp.port`, `webapp.public_url`, 앱의 Settings → Web Access | user-guide/desktop.md | v0.23.0 |
| 원격 백엔드 · 여러 게이트웨이 연결 | 한 앱에 로컬 · 원격(HTTP) · SSH · Hermes Cloud 게이트웨이를 이름 붙여 등록하고 모두 상시 연결. 사이드바에서 게이트웨이 → 프로필 → 세션 순으로 고름. 이름이 겹치는 프로필은 `@name-device`로 구분. 모든 인스턴스 한 번에 업데이트. 연결 목록과 토큰은 Hermes 홈의 `gateway-connections.json`(평문, 소유자 전용) | Settings → Gateways → Saved connections → Add connection; 원격 쪽 `hermes serve --host 0.0.0.0 --port 9119`; 비대화형 `HERMES_DESKTOP_REMOTE_URL` + `HERMES_DESKTOP_REMOTE_TOKEN`; **Update all instances** | user-guide/desktop.md, user-guide/multi-connection-desktop.md | v0.19.0 뒤(판 미확인) |
| 데스크톱 플러그인 | 패널 · 페이지 · 상태줄 항목 · 팔레트 명령 · 단축키 · 테마를 더하는 단일 ESM 파일. 저장하면 바로 다시 읽음. 격리되지 않고 앱 권한으로 실행. 웹앱도 호스트에 설치된 것을 읽는다. 관리 화면에서 플러그인마다 Desktop / Agent 두 스위치 | `$HERMES_HOME/desktop-plugins/<id>/plugin.js`, Capabilities → Plugins(Install from Git, Pin to commit), `⌘K → Reload desktop plugins` | user-guide/desktop.md |  |
| 웹 대시보드 (관리 화면) | 브라우저 관리 패널(기본 `http://127.0.0.1:9119`). 페이지: Status · Chat(TUI를 PTY로 내장) · Config · API Keys · Sessions · Logs · Analytics · Cron · Profiles · Skills · MCP · Webhooks · Pairing · Channels · System. 한 서버가 기기의 모든 프로필을 관리(`?profile=<name>`). 같은 기능의 REST API 제공 | `hermes dashboard [--port 9119] [--host 127.0.0.1] [--no-open] [--isolated]` | user-guide/features/web-dashboard.md |  |
| 대시보드 · 웹앱 로그인 게이트 | loopback이 아닌 주소에 묶으면 로그인이 필수이고 공급자가 없으면 시작을 거부한다. 공급자: 사용자명 / 비밀번호(신뢰 네트워크 전용), Nous OAuth, 자체 OIDC, 배포용 세션 토큰. 데스크톱은 게이트웨이가 지원하면 시스템 브라우저 + PKCE(RFC 8252)로 로그인 | `HERMES_DASHBOARD_BASIC_AUTH_USERNAME` / `HERMES_DASHBOARD_BASIC_AUTH_PASSWORD` / `HERMES_DASHBOARD_BASIC_AUTH_SECRET`, `hermes dashboard password`, `hermes dashboard register`(`HERMES_DASHBOARD_OAUTH_CLIENT_ID`), `HERMES_DASHBOARD_SESSION_TOKEN`, `dashboard.public_url` | user-guide/features/web-dashboard.md, user-guide/desktop.md, guides/desktop-native-signin.md |  |
| 대시보드 테마 · 플러그인 | 테마: YAML 한 파일로 색 · 글꼴 · 배치를 바꿈(내장 8종, 헤더에서 전환). 플러그인: 탭 추가, 내장 페이지 교체(`tab.override`), 슬롯 주입, FastAPI 백엔드 경로(`/api/plugins/<name>/`). 사용자 플러그인은 켜야 제공됨 | `~/.hermes/dashboard-themes/<name>.yaml`, `dashboard.theme`, `dashboard.font`, `~/.hermes/plugins/<name>/dashboard/manifest.json` + `dist/index.js` + `plugin_api.py`, `hermes plugins enable <directory name>` | user-guide/features/extending-the-dashboard.md, user-guide/features/web-dashboard.md |  |

#### 봇 모드 · 그룹 채팅

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 봇 모드 로스터 · 루틴 (Bot Mode) | 프로필 하나를 봇 하나로 보여 주는 데스크톱 화면. 봇마다 영구 대화(**Bot Chat**, 여기서 `/new`는 `/compact`로 바뀜), 아바타, 섹션 정리, 숨기기. **New Agent**로 생성(Name · Title · Description, Advanced에서 복제 · 모델 · SOUL.md · 스킬 · 도구 · MCP), 연결이 여럿이면 **Create on**으로 만들 기기 선택. 루틴은 `[bot:<name>] <routine>` 이름의 cron 작업 | 데스크톱에 기본 켜짐. 끄기: Capabilities → Plugins → Bots의 Desktop 스위치. 셸에서 `hermes -p <bot> chat`, `hermes cron list` | user-guide/bot-mode.md, user-guide/desktop.md | v0.21.0 (릴리스 노트의 `Bot Chat` 첫 언급 기준. v0.19.0 문서에는 봇 모드 페이지 없음) |
| 봇 그룹 채팅 | 봇 2~6개가 한 방에서 논의. 메시지 하나에 최대 3라운드 · 10메시지, `@name`으로 지목, `@all` / `@everyone` 전체, 봇이 사람에게 넘길 때 `@user`(needs you 배지). 지목이 없을 때 누가 답할지: Everyone · lead · 자동 선택. 새 방은 게이트웨이가 소유해 데스크톱을 닫아도 계속 돈다. 다른 기기의 봇에게는 글만 전달 | Bots → **New Group Chat**, Group settings, 자동 선택 모델 `auxiliary.group_router` | user-guide/bot-mode.md | v0.19.0 뒤(판 미확인) |
| 봇끼리 메시지 (message_agent) | 아무 대화에서 `@researcher …`라고 쓰면 현재 봇이 자기 말로 메시지를 써서 상대 봇의 Bot Chat에 전달하고 답을 돌려받는다. 보내고 잊는 방식(완료 알림으로 결과 도착). 도구는 정식 Bot Chat 세션에만 있음. 봇끼리 주고받기는 사용자 메시지당 4회까지 | 대화에서 `@<bot>`, 도구 `message_agent(target=…, message=…)`, `agent.bot_mode_protocol`(기본 켜짐), `gateway.bot_loop_guard.max_hops`, 데스크톱 없는 설치는 `hermes -p <bot> chat -c "Bot Chat" --create-if-missing` + `profile.yaml`의 `ui_meta: { hermes-bots: {} }` | user-guide/bot-mode.md | v0.23.0 |
| 기기 사이 봇 메시지 (Desktop relay, hermes peer) | 데스크톱이 등록된 연결들 사이에서 봇 메시지를 중계(데스크톱이 켜져 있을 때만). 데스크톱 없이 상시로 하려면 상대 게이트웨이의 API 서버를 peer로 등록. `peer dm`은 한 턴을 돌리고 답을 출력, `peer run`은 `run_id`를 바로 돌려줌 | 자동(Settings → Connections에 등록된 연결). `hermes peer add <name> --url … --key <API_SERVER_KEY>`, `hermes peer list`, `hermes peer dm <name>`, `hermes peer run <name> --idempotency-key …`, `hermes peer status`, `hermes peer stop`, `bot_peers`, `HERMES_PEER_<NAME>_KEY` | user-guide/bot-mode.md | v0.21.0 |
| 봇 화면 (Bot Screen) | 화면 없는 Linux 게이트웨이 호스트에서 봇마다 자기 데스크톱(Xfce + TigerVNC)을 갖고 `computer_use`와 브라우저가 그 위에서 동작, 데스크톱 앱으로 실시간 중계. 로그인 · 2FA · CAPTCHA · 결제 때 사람이 **Take over** 했다가 **Hand back**. 사람이 잡고 있는 동안 봇 도구는 `human_has_control`로 거부. 기본 꺼짐, 30분 안 쓰면 정지. 터미널이 샌드박스면 화면도 그 안에서 실행 | Bots → 봇 우클릭 → Open Screen → **Start screen**, `hermes computer-use screen status` / `start` / `stop [--force]` / `install`, `bot_desktop.auto_start`, `bot_desktop.placement`(auto · terminal · gateway), `bot_desktop.idle_stop_minutes`, `bot_desktop.min_free_memory_mb` | user-guide/features/bot-screen.md | v0.22.0 |
| 메신저 그룹의 세션 나누기 | 그룹 · 채널에서 기본은 참가자마다 세션을 따로 둔다. 끄면 방 하나가 한 세션을 공유. 스레드 · 토픽은 기본 공유. `/stop`은 그 채팅에서 돌고 있는 턴을 멈춘다(다른 방 · 프로필은 불가) | `group_sessions_per_user: true`(기본) / `false`, `thread_sessions_per_user: true` | user-guide/sessions.md |  |

### 3.15 연동(MCP · ACP · IDE · API 서버)

#### 연동 — MCP

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| stdio MCP 서버 | 로컬 하위 프로세스로 띄워 stdin/stdout으로 통신. 도구는 `mcp_<server>_<tool>` 이름으로 등록 | `mcp_servers.<name>.command`, `args`, `env` | user-guide/features/mcp.md, reference/mcp-config-reference.md |  |
| HTTP MCP 서버 | 원격 엔드포인트에 직접 연결(Streamable HTTP, 선택 SSE). 도구 호출 제한 시간 기본 300초, 연결 60초 | `mcp_servers.<name>.url`, `headers`, `transport: sse`, `ssl_verify`, `timeout`, `connect_timeout` | user-guide/features/mcp.md, reference/mcp-config-reference.md |  |
| MCP OAuth 2.1 | 메타데이터 탐색 · PKCE · 토큰 갱신을 처리하고 토큰을 `~/.hermes/mcp-tokens/<server>.json`에 저장. 클라이언트 식별은 CIMD, 안 되면 DCR. 기기 코드(RFC 8628) 로그인도 지원 | `auth: oauth`, `hermes mcp login <server>`, `hermes mcp reauth` | user-guide/features/mcp.md, reference/mcp-config-reference.md |  |
| mTLS 클라이언트 인증서 | 상호 TLS를 요구하는 원격 서버에 인증서를 넘김 | `client_cert`, `client_key` | user-guide/features/mcp.md, reference/mcp-config-reference.md |  |
| 사용자별 신원 헤더 | 원격 HTTP/SSE 서버로 가는 요청마다 호출자 신원 헤더를 붙임 | `identity_header` | user-guide/features/mcp.md | v0.19.0 뒤(판 미확인) |
| 도구 걸러내기 | 서버별로 도구를 허용 목록 · 제외 목록(정확한 이름 또는 fnmatch 글롭)으로 걸러 내거나 서버를 통째로 끔 | `tools.include`, `tools.exclude`, `enabled: false` | user-guide/features/mcp.md, reference/mcp-config-reference.md |  |
| 리소스 · 프롬프트 도구 | 서버가 지원하면 `list_resources`, `read_resource`, `list_prompts`, `get_prompt`를 서버별로 등록 | 자동; 끄려면 `tools.resources`, `tools.prompts` | user-guide/features/mcp.md, reference/mcp-config-reference.md |  |
| 도구 목록 동적 갱신 · 다시 읽기 | `notifications/tools/list_changed`를 받으면 도구 목록을 다시 가져옴. 계속 실패하는 서버는 세워 두고 5분 뒤부터 재시도 | 자동; 수동은 `/reload mcp` | user-guide/features/mcp.md |  |
| Sampling | MCP 서버가 `sampling/createMessage`로 Hermes에 LLM 추론을 요청. 기본 켜짐, 응답당 기본 4096 토큰 | `sampling.enabled`, `sampling.model`, `sampling.max_tokens_cap` | user-guide/features/mcp.md |  |
| Elicitation | 서버가 도구 호출 도중 `elicitation/create`로 사용자 입력 양식을 물음. 기본 켜짐, 제한 시간 300초 | `elicitation.enabled`, `elicitation.timeout` | user-guide/features/mcp.md | v0.19.0 뒤(판 미확인) |
| 유료 도구 비용 · 지출 한도 | 도구별 비용을 선언하면 승인 물음에 비용이 표시되고 대화 · 서버별 누계를 셈. 한도를 넘길 호출은 `trust: full` 서버에서도 먼저 물음 | `tool_costs`, `spend_limit`, `cost_unit` | user-guide/features/mcp.md, reference/mcp-config-reference.md | v0.23.0 |
| 서버 신뢰 등급 | `untrusted` 서버는 `readOnlyHint: true`가 없는 모든 도구 호출에 승인을 요구 | `trust: untrusted` (기본 `full`) | reference/mcp-config-reference.md | v0.23.0 |
| MCP Events(실험) | 서버가 웹훅으로 이벤트를 보내면 에이전트 실행이 시작됨. `list_event_types`, `subscribe_event`, `unsubscribe_event` 등록 | `events: true` + 웹훅 리스너의 공개 HTTPS 주소 | user-guide/features/mcp.md, reference/mcp-config-reference.md | v0.23.0 |
| 병렬 도구 호출 | 기본은 순차 실행. 서버 단위로 동시 실행 허용 | `supports_parallel_tool_calls: true` | user-guide/features/mcp.md |  |
| 늦은 시작 · 재활용 | 스키마 캐시로 도구만 등록하고 첫 호출 때 연결. 메모리를 많이 쓰는 stdio 서버는 유휴 · 수명 한도 뒤 내렸다 다시 띄움 | `lazy`, `idle_timeout_seconds`, `max_lifetime_seconds` | user-guide/features/mcp.md, reference/mcp-config-reference.md |  |
| 프로토콜 세대 협상 | 옛 `initialize` 핸드셰이크를 먼저 시도하고 거부되면 2026-07-28 `server/discover` 무상태 탐색으로 넘어감 | `protocol: auto` (기본) | reference/mcp-config-reference.md | v0.19.0 뒤(판 미확인) |
| MCP 카탈로그 | Nous가 검토한 MCP 서버를 한 번에 설치. 대화에서 "add the Linear MCP"라 하면 `manage_connections`가 설정 카드를 띄움 | `hermes mcp catalog`, `hermes mcp install <name>` | user-guide/features/mcp.md |  |
| `hermes mcp` 관리 명령 | 서버 추가 · 제거 · 연결 시험 · 도구 선택 변경. `--preset codex`는 `codex mcp-server`를 stdio로 등록 | `hermes mcp add`, `hermes mcp remove`, `hermes mcp test`, `hermes mcp configure`, `hermes mcp add codex --preset codex` | user-guide/features/mcp.md |  |
| Add to Hermes 링크 | 데스크톱 앱이 서버 설정을 미리 채운 확인 창을 여는 딥링크. 링크만으로는 설치되지 않음 | `hermes://mcp/install?name=NAME&config=BASE64` | reference/mcp-config-reference.md | v0.19.0 뒤(판 미확인) |
| Hermes를 MCP 서버로 | Claude Code · Cursor · Codex 등 MCP 클라이언트가 메시징 대화를 나열 · 읽고 새 메시지를 기다리고 보냄 | `hermes plugins install mcp-serve` 뒤 클라이언트에 `"command": "hermes", "args": ["mcp-serve"]` (plugin) | user-guide/features/mcp.md |  |
| Nous Portal MCP로 Hermes Cloud 관리 | 로컬 에이전트가 Hermes Cloud 인스턴스를 나열 · 시작 · 정지 · 생성 · 삭제. 도구 `agents`(읽기), `agent`(변경) | `hermes mcp add --url https://portal.nousresearch.com/mcp --auth oauth hermes-cloud` | guides/manage-hermes-cloud-with-mcp.md | v0.19.0 뒤(판 미확인) |
| 편집기가 넘긴 MCP 서버 | `acp-session-mcp-v1`을 알리는 게이트웨이에서 편집기의 `mcpServers`가 세션에 귀속되고 이름이 같아도 네임스페이스가 분리됨 | 편집기 쪽 `mcpServers` 설정 | user-guide/features/acp.md | v0.19.0 뒤(판 미확인) |

#### 연동 — ACP · 편집기 · API 서버 · 라이브러리 · A2A · 추적

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| ACP 서버 | stdio로 ACP JSON-RPC를 말하는 서버로 실행. 편집기가 메시지 · 도구 활동 · 파일 diff · 터미널 명령 · 승인 물음을 그림. 도구 묶음 `hermes-acp` | `hermes acp`, `hermes-acp`, `python -m acp_adapter`; 점검 `hermes acp --check`, `hermes acp --version` | user-guide/features/acp.md |  |
| ACP 편집기 연결 | VS Code(ACP Client 확장), Zed(사용자 지정 에이전트 서버), JetBrains(ACP 호환 플러그인) | 각 편집기에서 `hermes acp` 또는 `hermes-acp`를 지정 | user-guide/features/acp.md |  |
| Buzz 연결 | Nostr 기반 협업 플랫폼 Buzz의 채널을 `buzz-acp`로 Hermes에 잇고, Buzz Desktop은 Hermes를 프리셋 런타임으로 자동 인식 | `buzz-acp` 하네스 | user-guide/features/acp.md | v0.20.0 |
| ACP 승인 | 위험한 터미널 명령을 편집기 승인 물음으로 보냄(allow once / allow always / deny, 세션 한정 **Allow for session**). 제한 시간 `approvals.timeout` 기본 300초, 초과 시 거부 | 자동; `approvals.timeout` | user-guide/features/acp.md |  |
| ACP 서비스 등급 고르기 | `configOptions`를 그리는 클라이언트에서 Normal · Fast · Auto · Cold · Ultrafast 선택 | 편집기의 Service tier 선택기 | user-guide/features/acp.md | v0.19.0 뒤(판 미확인) |
| API 서버 | 에이전트(도구 · 메모리 · 스킬 포함)를 OpenAI 호환 HTTP로 노출. 기본 `127.0.0.1:8642`, Bearer 인증 | `API_SERVER_ENABLED=true`, `API_SERVER_KEY`, `API_SERVER_PORT`, `API_SERVER_HOST`, `API_SERVER_CORS_ORIGINS`, 또는 `gateway.api_server:` | user-guide/features/api-server.md |  |
| OpenAI 호환 엔드포인트 | `POST /v1/chat/completions`, `POST /v1/responses`, `GET` · `DELETE /v1/responses/{id}`, `GET /v1/models`, `GET /v1/capabilities`, `GET /health`, `GET /health/detailed`. 저장 응답 최대 100개 | API 서버를 켜면 제공 | user-guide/features/api-server.md |  |
| Runs API | 진행 이벤트를 구독하는 긴 실행용. `POST /v1/runs`, `GET /v1/runs/{run_id}`, `/events`, `/stop`, `/approval`, `/clarify`, `/resolve-unknown` | API 서버를 켜면 제공 | user-guide/features/api-server.md |  |
| Jobs API | 예약 · 백그라운드 작업 CRUD. `GET` · `POST /api/jobs`, `/api/jobs/{job_id}` 의 `PATCH` · `DELETE`, `/pause`, `/resume`, `/run` | API 서버를 켜면 제공 | user-guide/features/api-server.md |  |
| Sessions API | 대시보드 없이 REST로 세션 나열 · 생성 · 제어. `/api/sessions/*` | API 서버를 켜면 제공 | user-guide/features/api-server.md |  |
| 스킬 · 도구 묶음 조회 | `GET /v1/skills`, `GET /v1/toolsets`로 에이전트 능력을 읽기 전용 조회 | API 서버를 켜면 제공 | user-guide/features/api-server.md |  |
| 멱등 키 | `POST /v1/chat/completions` · `POST /v1/responses`가 `Idempotency-Key` 헤더를 받아 중복 요청을 막음 | 요청 헤더 `Idempotency-Key` | user-guide/features/api-server.md |  |
| 요청별 모델 지정 | 인증된 클라이언트가 요청마다 `provider` / `model_options`로 기본 모델 선택을 덮어씀. `/v1/models`에는 고정 별칭(`hermes-agent` 또는 프로필 이름)만 보임 | 요청 본문의 `provider`, `model_options`; `API_SERVER_MODEL_NAME` | user-guide/features/api-server.md |  |
| 장기 기억 범위 헤더 | 여러 사용자가 쓰는 프런트엔드에서 대화 기록 id와 별개로 장기 기억용 안정된 식별자를 넘김 | 요청 헤더 `X-Hermes-Session-Key` | user-guide/features/api-server.md |  |
| 프로필별 경로 | 한 리스너가 `/p/<profile>/` 접두로 모든 프로필을 서빙하고 인증은 그 프로필에 묶임 | `gateway.multiplex_profiles` | user-guide/features/api-server.md |  |
| 동시 실행 한도 · 저장 이력 크기 | 한꺼번에 도는 에이전트 실행 수 제한(예시 값 10, `0`은 무제한)과 저장되는 `/v1/responses` 이력의 도구 출력 크기 제한 | `gateway.api_server.max_concurrent_runs`, `history_tool_output_max_chars` | user-guide/features/api-server.md | v0.19.0 뒤(판 미확인) |
| 게이트웨이 프록시 모드 | 다른 Hermes 게이트웨이가 이 API 서버로 메시지를 넘김 | `GATEWAY_PROXY_URL` | user-guide/features/api-server.md |  |
| Open WebUI 연결 | Open WebUI가 API 서버를 OpenAI 연결로 사용. 그 밖에 LobeChat, LibreChat, AnythingLLM, NextChat, ChatBox, Jan, HF Chat-UI, big-AGI, OpenAI Python SDK도 같은 방식 | `hermes config set API_SERVER_ENABLED true`, `hermes config set API_SERVER_KEY <key>`, Open WebUI에 `OPENAI_API_BASE_URL=http://host.docker.internal:8642/v1` | user-guide/messaging/open-webui.md, user-guide/features/api-server.md |  |
| Python 라이브러리 | `AIAgent`를 직접 import해 스크립트 · 웹앱에서 사용. 주요 인자 `model`, `enabled_toolsets`, `disabled_toolsets`, `save_trajectories`, `ephemeral_system_prompt`, `max_iterations`(기본 500), `skip_context_files`, `skip_memory`. 지원되는 wheel 배포는 없음 | 저장소를 받아 `source ./activate` 뒤 `AIAgent` import | guides/python-library.md |  |
| A2A(Agent-to-Agent) | A2A v1.0 양방향. 수신: `GET /.well-known/agent-card.json`, `POST /` JSON-RPC, SSE, HMAC 서명 푸시 알림. 기본 `127.0.0.1:9900`, 분당 60건. 발신 도구는 `a2a` 도구 묶음(기본 꺼짐) | `hermes gateway setup`에서 A2A 선택 또는 `gateway.platforms.a2a.enabled: true`; `hermes tools enable a2a --platform cli`; `A2A_PEER_TOKENS`, `A2A_BEARER_TOKEN`, `A2A_PORT` | user-guide/messaging/a2a.md | v0.20.0 |
| NeMo Relay 추적 | 모델 요청 · 도구 호출 · 재시도 · 대체 · 하위 에이전트를 기록해 ATOF(JSONL), ATIF(JSON), OpenTelemetry/OTLP로 내보냄. Relay 플러그인 `observability`, `pii_redaction`, `pricing`, `resource_metrics`, `adaptive` | `relay-plugins.toml` 작성 뒤 `HERMES_NEMO_RELAY_PLUGINS_TOML=<path>` | integrations/nemo-relay.md | v0.20.0 |
| 긴 게이트웨이 세션 추적 나누기 | 며칠씩 열린 세션의 span · trajectory를 주기적으로 닫음 | `gateway.telemetry.session_segments` | integrations/nemo-relay.md | v0.19.0 뒤(판 미확인) |
| 옛 Relay 설정 옮기기 | 옛 `HERMES_NEMO_RELAY_ATOF_*` / `HERMES_NEMO_RELAY_ATIF_*` 변수를 새 `relay-plugins.toml` 설정으로 옮김 | `hermes migrate relay`, `hermes migrate relay --all-profiles` | integrations/nemo-relay.md | v0.19.0 뒤(판 미확인) |

### 3.16 운영(로그 · 백업 · 업데이트 · 진단)

#### 운영(설치 · 업데이트 · 백업 · 가져오기 · 진단)

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 설치 | 데스크톱 패키지(macOS, Windows) 또는 명령줄 전용 소스 설치. 설치 방식에 따라 업데이트 주체가 정해짐(소스 체크아웃은 `hermes update`, 번들 · Docker · Nix · Termux는 각 패키지 관리). 공식 출처 목록은 official-domains.md. 패키지 앱에서 소스 설치로 옮기는 절차는 switching-to-source.md. | `curl -fsSL https://hermes-agent.nousresearch.com/install.sh \| bash`, `iex (irm https://hermes-agent.nousresearch.com/install.ps1)`, `hermes desktop` | getting-started/installation.md, getting-started/official-domains.md, user-guide/switching-to-source.md | official-domains · switching-to-source 페이지: v0.19.0 뒤(판 미확인) |
| 플랫폼 지원 등급 | Tier 1: macOS(Apple Silicon), Windows 10/11, Linux/WSL2, Docker 컨테이너. Tier 2(최선 노력): Nix(flake · NixOS 모듈 · Home Manager; 모듈 모드에서는 `hermes setup` · `hermes config set` 차단), Android/Termux(aarch64, 현재 canary 채널뿐이고 문서가 "고장" 표시). 미지원: pypi, brew, AUR 설치 등. | `nix run` / NixOS 모듈, `pkg install hermes-agent` | getting-started/platform-support.md, getting-started/nix-setup.md, getting-started/termux.md | Home Manager 모듈: v0.19.0 뒤(판 미확인) |
| 업데이트 (`hermes update`) | 소스 설치는 최신 정식 릴리스(stable 채널)로만 이동. 단계: 프로필별 상태 스냅숏 → 코드 갱신 → 문법 검증과 자동 되돌리기 → 의존성 준비 → 설정 이전 → 데스크톱 재빌드 → 게이트웨이 자동 재시작 → 다중화 이전. 미리 보기, 전체 서비스 계획, 실행 영수증(`~/.hermes/logs/update_receipts/`, 최근 20개), 전체 백업, 메시징에서 업데이트. 게이트웨이 런타임이 쓴 `state.db`가 있으면 옛 릴리스로 내리는 것을 거부. | `hermes update`, `--check`, `--plan`, `--branch NAME`, `--backup`, `--no-gateway-restart`, `/update`, `hermes config set updates.check false` | getting-started/updating.md | `--plan` · 영수증 · `--no-gateway-restart` · `updates.check`: v0.19.0 뒤(판 미확인) |
| 제거 (`hermes uninstall`) | 기본은 설정 · 데이터를 남길 수 있음. `--full`은 데이터까지, `--data`는 사용자 데이터만 제거. 지우기 전에 `HERMES_HOME`이 루트 · 홈 · 설치 디렉터리가 아닌지, Hermes 상태가 있는지 확인하고 아니면 중단. | `hermes uninstall`, `--dry-run`, `--full`, `--data` | getting-started/updating.md | `--dry-run`: v0.19.0 뒤(판 미확인) |
| 백업 · Hermes Cloud로 옮기기 | 백업은 Hermes 홈 전체(모든 프로필)를 zip 하나로 저장. 옮기기는 이 에이전트로 Hermes Cloud 에이전트 하나를 대체하고 되돌릴 수 있음. 메시징 봇은 꺼진 채로 넘어감. | Desktop/Webapp Settings ▸ Backup & Transfer, `hermes backup -o my-agent.zip`, `hermes import my-agent.zip --keep-host` | user-guide/backup-and-transfer.md | Cloud 옮기기 · `--keep-host`: v0.19.0 뒤(판 미확인) |
| 세션 저장소 복구 | 프로필당 `state.db` 하나를 여러 프로세스가 공유. 다른 프로세스가 쓰는 중에 저장소를 다시 쓰면 옛 로그를 쥔 프로세스들이 쓰기를 멈추고 안내 메시지를 냄. 복구: 그 프로필의 모든 Hermes 프로세스 종료 → `hermes doctor`로 잡고 있는 PID 확인 → 재시작. 정리 명령은 다른 프로세스가 DB를 쓰는 동안 거부. | `hermes gateway stop`, `hermes doctor`, `hermes sessions optimize`, `hermes sessions optimize-storage`, `hermes sessions prune` | user-guide/session-storage-recovery.md | v0.19.0 뒤(판 미확인); `optimize-storage`는 v0.23.0 노트에 처음 |
| 다른 에이전트에서 가져오기 (`hermes import-agent`) | OpenClaw, Claude Code, Codex CLI, Cursor, Grok Bot, OpenBot 설정(기억, MCP 서버, 스킬, 허용 목록 등)을 가져옴. 항상 미리 보기 먼저, 병합 · 중복 제거, 충돌은 건너뜀. API 키는 가져오지 않음. `--sync`는 바뀐 출처만 다시 가져옴(크론에 걸 수 있음). 이제 공식 플러그인이 제공. | `hermes plugins install agent-importers`, `hermes import-agent [openclaw\|claude-code\|codex\|cursor]`, `--dry-run`, `--source`, `--overwrite --yes`, `--sync`; `hermes setup`이 자동 감지 | user-guide/import-from-other-agents.md | `--sync`: v0.22.0, `agent-importers` 플러그인: v0.23.0 |
| 패키지 관리 (`hermes pm`) | Hermes의 도구 바이너리와 Python 의존성 환경을 고정 버전 · SHA-256으로 관리. 앱 업데이터가 아님. 점검, 재구성, 정리, 선택 패키지(`chromium`, `cua-driver`) 설치. 필요할 때 설치(lazy install)는 설정으로 끔. | `hermes pm install [names...]`, `pm install --without NAME`, `--tools-only`, `pm doctor [--repair]`, `pm repair`, `pm status`, `pm env`, `pm gc`; `hermes config set security.allow_lazy_installs false` | reference/package-management.md | v0.22.0 |
| 진단 (`hermes doctor`) | 설치 출처(provenance), 관리 범위 디렉터리와 고정 키 수, 원격 설정 백엔드 상태, 세션 DB의 옛 로그를 쥔 프로세스, 공급망 권고를 보고. | `hermes doctor` (`-p <profile>`) | getting-started/installation.md, user-guide/managed-scope.md, user-guide/remote-config.md, user-guide/session-storage-recovery.md, user-guide/security.md | |
| 에이전트 품질 진단 안내 | "덜 똑똑해졌다"는 증상별 확인 순서: 실제 쓰는 모델(`/model`, `/status`), 컨텍스트 사용량(`/usage`, `/context`), 잘못 감지된 컨텍스트 길이, 세션 중 고정된 기억 스냅숏, 스킬 · 도구 적재 여부, 압축 부작용. | `/model`, `/status`, `/usage`, `/compress`, `/skills`, `/tools list`, `model.context_length: 131072` | guides/troubleshooting-agent-quality.md | 안내 페이지: v0.19.0 뒤(판 미확인) |

### 3.17 그 밖(플러그인 · 훅 · 배치 실행 · Tool Gateway)

#### 플러그인

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 플러그인 구조와 발견 | `plugin.yaml` + `register(ctx)` 파이썬 코드로 도구 · 훅 · 명령을 더함. 출처: 번들(`<repo>/plugins/`), 사용자(`~/.hermes/plugins/`), pip entry point(`hermes_agent.plugins`), Nix. 종류: 일반, 기억 제공자(하나만), 컨텍스트 엔진(하나만), 모델 제공자. 하위 분류 `platforms/`, `image_gen/`, `delegation/`, `memory/`, `context_engine/`, `model-providers/` | `~/.hermes/plugins/<name>/`에 두기 | user-guide/features/plugins.md, user-guide/features/built-in-plugins.md | |
| 켜고 끄기(opt-in) | 일반 플러그인은 발견만 되고 허용 목록에 넣어야 로드됨. 차단 목록이 우선. 로드 제한 시간 10초, 훅 콜백 제한 30초(넘긴 `pre_tool_call`은 차단으로 처리) | `hermes plugins`(대화형), `hermes plugins enable <name>`, `hermes plugins disable <name>`, `plugins.enabled`, `plugins.disabled`, `plugins.load_timeout_seconds`, `plugins.hook_callback_timeout`, `/plugins` | user-guide/features/plugins.md | 두 제한 시간 키는 v0.22.0 |
| 설치 · 갱신 · 제거 | Git 저장소나 카탈로그 이름으로 설치, 정확한 커밋(40자 SHA)에 고정, 갱신(로컬 수정은 보존 · 백업), 제거, 설정 편집, 갱신 확인, 유휴 작업 보기 | `hermes plugins install <name / user/repo> [--enable / --no-enable] [--ref <sha>] [--force]`, `hermes plugins update [name] [--yes]`, `hermes plugins remove`, `hermes plugins list`, `hermes plugins config <name>`, `hermes plugins check-updates`, `hermes plugins adopt`, `hermes plugins idle-tasks`, `plugins.clone_timeout_seconds` | user-guide/features/plugins.md | `--ref` 고정은 v0.22.0. `check-updates`는 판 미확인 |
| 플러그인 카탈로그 · 팩 · 설치 링크 | hermes-agent 저장소가 관리하는, 검토된 커밋 SHA에 고정된 카탈로그를 검색 · 설치. 여러 플러그인을 고정해 묶은 `hermes-pack.yaml`. Desktop용 설치 링크 | `hermes plugins search <term>`, `hermes plugins browse`, `hermes plugins info <name>`, `hermes plugins install <catalog-name>`, `hermes://plugin/install?catalog=NAME` | user-guide/features/plugins.md, user-guide/features/plugin-catalog.md | 카탈로그 v0.21.2, 팩 v0.23.0. 설치 링크는 판 미확인 |
| 보안 스캔 · 권한 · 프로세스 격리 | 설치 · 갱신 때 정적 보안 스캔. 플러그인이 `plugin.yaml`에 요청한 특권(`tools.override`, `llm.model_override` 등)은 선언 · 부여를 따로 관리. 서드파티 플러그인을 별도 프로세스(plugin host)에서 실행 가능. MCP 호출은 서버별 허용 목록이 있어야 함 | 자동 스캔, `hermes plugins capabilities [name]`, `plugins.isolation: host`, `plugins.host.launcher`, `plugins.entries.<name>.mcp_allowlist` | user-guide/features/plugins.md | 격리 v0.22.0. 나머지는 판 미확인 |
| 플러그인이 쓸 수 있는 API | 도구(`ctx.register_tool`), 훅(`ctx.register_hook`), 슬래시 명령(`ctx.register_command`), CLI 명령(`ctx.register_cli_command`), 메시지 주입(`ctx.inject_message`), 수정 가능한 상태 메시지(`ctx.post_message`), 카드(`ctx.post_card`, 실험적), 스킬 번들(`ctx.register_skill`), 플랫폼 어댑터(`ctx.register_platform`), 이미지 · 영상 생성, 위임 전략, 컨텍스트 엔진, 터미널 환경, computer-use, 승인 전달 경로(`ctx.register_approval_transport`), 호스트 LLM 호출(`ctx.llm.complete`), MCP 호출(`ctx.call_mcp`), 플랫폼 동작(`ctx.platform_actions`) | 플러그인의 `register(ctx)` 안에서 호출 | user-guide/features/plugins.md | `ctx.post_message` v0.23.0. `post_card` · `call_mcp` · 승인 전달 경로 · `platform_actions`는 판 미확인 |
| 번들 플러그인 | 기본 꺼진 채로 포함: `disk-cleanup`(임시 파일 추적 · 세션 끝 정리, `/disk-cleanup status` · `dry-run` · `quick` · `deep`), `security-guidance`(위험 코드 패턴 25개 규칙으로 경고 또는 차단), `image_gen/openai`, `image_gen/openai-codex`, `image_gen/xai`, `hermes-achievements`(대시보드 배지), `kanban/dashboard`(보드 UI) | `hermes plugins enable <name>`, `SECURITY_GUIDANCE_BLOCK=1`, `SECURITY_GUIDANCE_DISABLE=1` | user-guide/features/built-in-plugins.md | |

#### 훅 · 미들웨어

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 게이트웨이 이벤트 훅 | 게이트웨이 시작 때 `~/.hermes/hooks/<name>/`의 `HOOK.yaml` + `handler.py`를 프로세스 안에서 로드(파일을 두는 것이 곧 동의). 이벤트: `gateway:startup`, `session:start`, `session:end`, `session:reset`, `session:compress`, `agent:start`, `agent:step`, `agent:end`, `reaction:added`, `reaction:removed`, `command:*`(와일드카드). 도구 호출 차단 · 컨텍스트 주입은 못 함 | `~/.hermes/hooks/<name>/HOOK.yaml`, `handler.py` | user-guide/features/hooks.md | `session:compress`는 v0.19.0 뒤(판 미확인) |
| 플러그인 훅 — 도구 · LLM · API · 스트리밍 | 지시형: `pre_tool_call`(차단 · 승인 · 수정), `pre_llm_call`(컨텍스트 주입), `pre_verify`. 변환형: `transform_tool_result`, `transform_terminal_output`, `transform_llm_output`, `transform_api_error_classification`, `pre_transcription`. 관찰형: `post_tool_call`, `post_llm_call`, `pre_api_request`, `post_api_request`, `api_request_error`, `pre_auxiliary_call`, `post_auxiliary_call`, `on_stream_start`, `on_stream_delta`, `on_stream_end`, `on_interim_message` | `ctx.register_hook("<event>", callback)` | user-guide/features/hooks.md, developer-guide/observer-hooks.md | 스트리밍 훅(`on_stream_*`)은 v0.19.0 뒤(판 미확인) |
| 플러그인 훅 — 세션 · 게이트웨이 · 승인 · 하위 에이전트 · kanban | `on_session_start`, `on_session_open`, `on_session_end`, `on_session_finalize`, `on_session_reset`, `on_session_delete`, `post_compaction`, `post_curator_run`, `agent_loop_stopped`, `on_skill_lifecycle`, `subagent_start`, `subagent_stop`, `pre_gateway_dispatch`, `post_gateway_admission`, `gateway_platform_event`, `pre_command`, `pre_approval_request`, `post_approval_response`, `on_human_input_request`, `on_human_input_resolved`, `on_session_prompt`, `on_session_prompt_settled`, `on_room_member_activity`, `kanban_task_claimed`, `kanban_task_completed`, `kanban_task_blocked`, `on_kanban_worker_spawned`, `on_kanban_worker_exited`, `on_kanban_worker_stale_claim`, `on_kanban_task_updated`, `on_kanban_dispatch_tick`. 플러그인은 캐시에 안전한 시스템 프롬프트 구역도 등록 가능 | `ctx.register_hook("<event>", callback)` | user-guide/features/hooks.md | `post_gateway_admission` v0.22.0, `post_compaction` · `pre_command` v0.23.0, `on_session_open` v0.23.1. `on_kanban_*` · `on_human_input_*` · `on_room_member_activity`는 판 미확인 |
| 셸 훅(Shell Hooks) | `config.yaml`에 적은 스크립트를 플러그인 훅 이벤트마다 하위 프로세스로 실행(JSON 입출력). `pre_tool_call`에서 종료 코드 2면 차단, 기본은 실패해도 진행(fail-open). `(event, command)` 쌍마다 첫 사용 때 동의를 물어 `~/.hermes/shell-hooks-allowlist.json`에 저장. 제한 시간 기본 60초(최대 300) | `hooks.<event_name>: [{matcher, command, timeout, fail_closed}]`, `hooks_auto_accept: true`, `--accept-hooks`, `HERMES_ACCEPT_HOOKS=1`, `hermes hooks list` · `test <event>` · `revoke <command>` · `doctor` | user-guide/features/hooks.md | |
| 나가는 웹훅(Outbound Webhooks) | 플러그인 훅 이벤트를 서명(HMAC)해 외부 HTTP 엔드포인트로 보냄. 알리기만 하고 차단 · 주입은 못 함. 5xx · 연결 오류는 한 번 재시도, 리다이렉트는 따르지 않음, 대기열이 차면 버림 | `hooks.outbound: [{name, url, events, secret_env, timeout, matcher}]` | user-guide/features/hooks.md | v0.20.0 |
| 미들웨어(Middleware) | 관찰만 하는 훅과 달리 요청을 고치거나 실행을 감쌈: LLM 요청 kwargs 재작성, 도구 인자 재작성, LLM 실행 콜백 감싸기, 도구 실행 콜백 감싸기. 켜진 플러그인에서만 동작 | `ctx.register_middleware("llm_request" / "llm_execution" / "tool_request" / "tool_execution", fn)`, `hermes plugins enable <plugin-name>` | developer-guide/middleware.md | v0.19.0 뒤(판 미확인) |

#### 배치 실행

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| 배치 러너(`batch_runner.py`) | JSONL 프롬프트 데이터셋을 프롬프트마다 독립된 에이전트 세션으로 병렬 실행해 궤적(trajectory)을 만듦. 기본 워커 4개, 프롬프트당 최대 10턴. 프롬프트마다 도구 모음을 분포에서 무작위로 뽑음. 프롬프트별 컨테이너 이미지 지정 가능 | `python batch_runner.py --dataset_file=... --batch_size=... --run_name=... [--model] [--num_workers] [--max_turns] [--distribution] [--max_samples]`, `--list_distributions`, `--providers_allowed` · `--providers_order` · `--provider_sort`, `--reasoning_effort`, `--ephemeral_system_prompt` | user-guide/features/batch-processing.md | |
| 체크포인트 · 재개 · 품질 필터 | 배치마다 체크포인트를 남기고, 재개 때 프롬프트 내용으로 끝난 것을 가려 남은 것만 실행한 뒤 `trajectories.jsonl`로 합침. 추론이 전혀 없는 샘플과 없는 도구 이름을 쓴 항목은 버림. 통계는 `statistics.json` | `python batch_runner.py ... --resume` | user-guide/features/batch-processing.md | |

#### Nous Tool Gateway · 기타

| 기능 이름 | 무엇을 하나 | 켜는 법 | 출처 | 더해진 버전 |
|---|---|---|---|---|
| Nous Tool Gateway | 유료 Nous Portal 구독으로 웹 검색 · 추출, 이미지 생성, TTS(OpenAI 음성), 클라우드 브라우저(Browser Use)를 따로 키 없이 쓴다. 도구 종류마다 고르고, 고른 값이 있으면 `.env`의 키로 길이 바뀌지 않는다. 무료 도구 한도가 있는 계정도 있다. 옛 `use_gateway: true`는 `nous`로 읽는다. 자체 게이트웨이 주소도 지정할 수 있다 | `hermes setup --portal` · `hermes model` · `hermes tools` → Nous Subscription · `web.backend: nous`, `image_gen.provider: nous`, `tts.provider: nous`, `stt.provider: nous`, `browser.cloud_provider: nous` · `TOOL_GATEWAY_DOMAIN`, `TOOL_GATEWAY_SCHEME`, `TOOL_GATEWAY_USER_TOKEN`, `FIRECRAWL_GATEWAY_URL` | user-guide/features/tool-gateway.md | |
| 커넥터 계정 여러 개 | 게이트웨이로 닿는 호스팅 앱(Gmail 등)에 계정을 둘 넘게 이름 붙여 연결한다. 기본 계정은 없고, 계정이 둘 넘으면 그 커넥터의 모든 도구에 `connector_alias` 칸이 생긴다. 지우기는 사용자만 한다 | `/connectors` · `hermes connectors` · 데스크톱 Connectors 쪽 | user-guide/features/tool-gateway.md | v0.22.0 |
| Spotify 플러그인 | 재생 · 대기열 · 검색 · 재생목록 · 저장한 곡과 앨범을 다룬다. 도구 7개: `spotify_playback`, `spotify_devices`, `spotify_queue`, `spotify_search`, `spotify_playlists`, `spotify_albums`, `spotify_library`. 재생 조종은 Premium과 켜진 Spotify Connect 기기가 필요 | `hermes plugins install spotify` → `hermes tools enable spotify` → `hermes spotify login` · `HERMES_SPOTIFY_CLIENT_ID` | user-guide/features/spotify.md | |
| Google Workspace 스킬 | Gmail · Calendar · Drive · Contacts · Sheets · Docs를 OAuth2로 다룬다. `gws` CLI가 있으면 그것을, 없으면 구글 파이썬 라이브러리를 쓴다 | 스킬 `skills/productivity/google-workspace/` · 에이전트에게 Google Workspace 설정을 시키면 단계별로 안내(명령은 문서에 없음) | user-guide/skills/google-workspace.md | |

### 3.18 없어졌거나 옮겨진 것(v0.23.6 문서 · 릴리스 노트가 밝힌 것)

**대화 · 화면 · 봇 모드 · 개인화**

- `/heartbeat`(별칭 `/hb`), `/proactive` → `/loop`로 흡수. `/heartbeat every 10m X`는 `/loop 10m X --later --forever`. 예전에 저장된 heartbeat는 계속 돈다 (heartbeat.md, loops.md).
- 시간 기반 세션 초기화(`session_reset`의 idle · daily · both) — 코어가 무시함. 유지하려면 플러그인 `hermes plugins install hermes-session-reset-policy` (sessions.md).
- classic CLI의 프로세스 내 에이전트 — 없어지고 게이트웨이 클라이언트가 됨. `--image`, `--worktree`/`-w`, `--no-restore-cwd`, `--run-budget`, `--verbose`/`-v`, `--compact`는 `Unsupported gateway CLI options`로 거부되고 대신 쓸 곳을 안내함 (cli.md).
- `hermes dashboard --insecure` — deprecated, 아무 효과 없음. loopback이 아니면 항상 로그인 필요 (web-dashboard.md).
- `hermes dashboard` / `hermes serve` 백엔드 → 게이트웨이의 Webapp으로 이전하는 경로 제공: `hermes gateway migrate --backends --apply`(되돌리기 `--restore`), 대시보드 System의 "Move to a single Hermes" (web-dashboard.md).
- 데스크톱 설정의 **Gateway** / **Connections** 두 페이지 → **Settings → Gateways** 하나로 통합. 설정 화면의 프로필별 게이트웨이 덮어쓰기는 없어짐. `Settings → Plugins` → **Capabilities → Plugins** (desktop.md, multi-connection-desktop.md).
- 연결 · 토큰 저장 위치 — 앱 user-data의 `connections.json` · `connection.json` · `native-oauth-tokens.json` → Hermes 홈의 `gateway-connections.json` · `gateway-connection-tokens.json`(한 번 자동 복사, OS 키체인 암호화는 적용 안 됨) (multi-connection-desktop.md).
- 데스크톱이 돌리던 "classic group chat" — 더 만들지 않음. 새 그룹 채팅은 모두 게이트웨이 소유 (bot-mode.md).
- 봇 모드의 세로로 쌓인 옛 배치 → 사이드바 **Sessions | Bots** 탭 (desktop.md).
- 작업 폴더의 `SOUL.md` — 더 읽지 않음. `HERMES_HOME`에서만 (personality.md, context-files.md).
- 성격 설정 — 업그레이드 뒤 첫 실행에서 저장된 선택이 한 번 `none`으로 초기화됨. 성격은 더 이상 `agent.system_prompt`를 건드리지 않음 (personality.md).
- 내장 webview 로그인 — 구형 게이트웨이용 대체 수단으로 밀려남. 기본은 시스템 브라우저 + PKCE (desktop-native-signin.md).
- `~/.hermes/sessions/`의 JSONL 대화 기록 — 더 쓰지도 읽지도 않음. `sessions.json`은 구버전 호환용 사본(`gateway.write_sessions_json: false`로 끔) (sessions.md).
- `dashboard.ws_orphan_reap_grace_s`, `dashboard.startup_orphan_sweep` — 구 설정. 새 키는 `sessions.orphan_end_grace_s` (sessions.md).
- Docker 샌드박스 기본 이미지 — `nikolaik/python-nodejs:python3.11-nodejs20` → `nousresearch/hermes-sandbox:desktop`. 이미 있는 컨테이너는 사용자가 고를 때까지 유지 (bot-screen.md).

**보안 · 프로필 · 설정 · 운영**

- `hermes import-agent` · `hermes claw`: 코어에서 빠져 공식 `agent-importers` 플러그인으로 옮겨짐(user-guide/import-from-other-agents.md).
- `singularity` · `sprites` 터미널 백엔드: 플러그인으로 제공(user-guide/configuration.md, user-guide/security.md).
- 체크포인트 v1(작업 디렉터리마다 그림자 저장소): v2 단일 저장소로 바뀌고 옛 것은 `legacy-<timestamp>`로 옮겨짐. 체크포인트는 v2부터 기본 꺼짐(user-guide/checkpoints-and-rollback.md).
- 반복 예산 70% · 90% 중간 경고: 없어짐. `agent.max_turns` 기본이 무제한으로 바뀜(user-guide/configuration.md).
- `gateway.multiplex_profiles: false`: "retired and ignored". 프로필별 게이트웨이는 다중화로 이전 중이고 `gateway.standalone: true`는 임시 호환(user-guide/multi-profile-gateways.md).
- `HERMES_CA_BUNDLE`과 옛 CA 환경 변수 사다리: 제공자 TLS 신뢰 선택에 더는 쓰이지 않음(`truststore` 사용)(user-guide/security.md).
- 보조 모델 `auto`: 예전에는 집계 제공자 사용자에게 싼 기본 모델을 썼으나 이제 주 모델을 씀(user-guide/configuration.md).
- 보조 모델용 환경 변수: "Environment Variables (legacy)" 절로 남음(user-guide/configuration.md, 제목만 확인).
- `verify_on_stop: "auto"`: "legacy" 동작으로 표시. `display.personality`: "Legacy cosmetic field"(user-guide/configuration.md).
- Docker 백엔드의 Desktop 폴더별 샌드박스(`*_ws_*`): 디렉터리는 남지만 더는 쓰이지 않음(user-guide/configuration.md).
- 미지원 설치 경로: pypi(`pip install hermes-agent`, `uv tool install`), `brew`, AUR, Intel macOS 데스크톱 번들, Windows 10의 MSIX(getting-started/platform-support.md).
- Termux: 문서가 "currently broken"으로 표시, `stable` 채널 미발행(getting-started/termux.md).
- Windows NSIS/MSI 설치 프로그램: 없어지고 MSIX만 남음(릴리스 노트 v0.22.0에서 확인, 문서 본문 아님).

**기억 · 스킬 · 위임 · 예약 · kanban · 플러그인 · 훅**

- 기억 제공자 Honcho · Hindsight · Supermemory · Mem0 · OpenViking · Holographic: Hermes 트리에서 빠져 플러그인 카탈로그로 옮김(`hermes update`나 첫 실행 때 자동 설치, 설정 · 데이터는 그대로). pip extra `hermes-agent[mem0]` · `[hindsight]` · `[supermemory]`는 더 필요 없음.
- ByteRover · RetainDB: 유지 관리자를 못 찾아 Hermes Labs 플러그인(미지원)으로 옮김.
- `memory` 도구의 `replace` 액션: 없어짐(`patch`를 쓰라는 오류 반환).
- `hermes honcho setup`: `hermes memory setup`으로 넘김. `hermes update`는 더 이상 Honcho peer를 채워 주지 않음(`hermes honcho sync`를 직접 실행).
- MoA: `moa` 도구 모음이 없어지고 가상 모델 제공자가 됨. `/moa`는 인자를 프리셋 이름으로 해석하지 않음. 프리셋 · 슬롯별 출력 토큰 상한 설정은 지원 중단. 기본 `fanout`이 `per_iteration`에서 `user_turn`으로 바뀜(2026년 7월).
- 위임: `delegate_task`의 `toolsets` 파라미터 없음, `role`은 받아도 무시. 예전 고정 벽시계 타임아웃(300초, 뒤에 600초)은 없어지고 기본 무제한.
- Curator: `curator.auxiliary.{provider,model}`은 폐기 예정 → `auxiliary.curator`. `plan` 스킬은 내장 `/plan` 명령이 됨.
- cron: 모델을 고정한 작업은 더 이상 전역 `fallback_providers`로 넘어가지 않음. 에이전트가 직접 메시지를 보내지 않고 최종 응답이 자동 전달됨. `fallback_model`은 옛 이름.
- kanban: `hermes kanban daemon`은 DEPRECATED(게이트웨이 내장 디스패처 사용).
- 번들에서 카탈로그 플러그인으로: Langfuse(`langfuse`), Google Meet(`google-meet`), Teams 회의 파이프라인(`teams-pipeline`). cron 전달 대상 `homeassistant` · `qqbot`과 터미널 백엔드 `singularity` · `sprites`는 플러그인 필요로 표시됨.
- 프로젝트 로컬 플러그인(`./.hermes/plugins/`): plugins.md는 세션을 돌리는 게이트웨이가 로드하지 않는다고 함(built-in-plugins.md에는 `HERMES_ENABLE_PROJECT_PLUGINS=1`이 필요하다는 옛 설명이 남아 서로 다름).
- `code_execution.kernel_mode`: 더 이상 별도 스위치가 아님.
- 플러그인 설정 `plugins.entries.<id>.allow_platform_actions`: 옛 키(`gateway.platform_actions` 권한으로 대체).

**메신저 · 게이트웨이**

- 시간 기반 세션 리셋(`session_reset` idle / daily / both): core가 무시하고 경고만 냄(v0.22.0). 유지하려면 `hermes plugins install hermes-session-reset-policy`.
- Feishu / Lark, QQ Bot, DingTalk, Weixin: core → plugin(v0.23.6). Weixin · QQ Bot은 기본 설치, DingTalk은 Hermes Labs(지원 없음, 직접 설치 · enable).
- WeCom(AI Bot · Callback), Yuanbao: Hermes Labs plugin(지원 없음, "likely not maintained going forward").
- Home Assistant: 공식 카탈로그 plugin `homeassistant`(v0.22.0).
- Teams meeting pipeline: 번들 `teams_pipeline` → 카탈로그 `teams-pipeline`(opt-in).
- Signal, Weixin, BlueBubbles, QQ Bot, Yuanbao, WhatsApp Cloud: 번들 platform plugin으로 옮김(v0.23.0 릴리스 노트).
- Webhook Generic V1 서명(`X-Webhook-Signature`, body만 서명): 거부됨(404). V2(`X-Webhook-Signature-V2` + `X-Webhook-Timestamp`)로 옮겨야 함.
- A2A: 다른 로컬 프로필로 전달할 때 쓰던 fallback `hermes chat` 프로세스 없음(그 프로필의 게이트웨이로 제출).
- Hermes Cloud Team Gateway가 켜진 인스턴스: 자기 봇 직접 연결(Telegram · Discord · Slack)이 시작 때마다 꺼짐.
- 도구 진행 표시 `tool_progress_grouping: separate`는 "pre-v0.9 style"(기본은 `accumulate`).

**음성 · 미디어 · 브라우저 · 웹 검색**

- 옛 브라우저 도구 10개(`browser_navigate`, `browser_click` 등)와 agent-browser: 없어지고 `browser_exec` 하나로 바뀜(v0.23.0 노트). v0.19.0 browser.md에는 `browser_navigate`가 있다.
- Camofox: 코어에서 빠져 플러그인으로 옮김(`hermes plugins install camofox`). `CAMOFOX_URL`이나 `browser.cloud_provider: camofox`가 있던 프로필은 업데이트 때 플러그인이 깔리고 코어 `browser` 도구 묶음이 꺼진다(v0.23.0 노트).
- `computer_use.grant_existing_profile`: 없어짐. 로그인된 프로필의 브라우저 일은 `computer_use`가 아니라 `browser_exec`로 한다. 남은 키는 무시된다.
- Spotify: 번들에서 카탈로그 플러그인으로 옮김(v0.22.0 노트). 쓰던 프로필은 `hermes update` 때 자동으로 깔린다.
- `use_gateway: true`(도구별 게이트웨이 스위치): 더는 쓰지 않음. 읽을 때 `nous` 선택으로 해석하고 `hermes tools`가 지운다.
- 브라우저를 끄는 설정 스위치는 없다. `browser` 도구 묶음을 꺼야 한다(`hermes tools disable browser`).

**모델 · 공급자 · 연동**

- GitHub Copilot 공급자(`copilot`, `copilot-acp`): 코어에서 빠져 `github-copilot` labs plugin으로 옮겨짐. `gh` CLI · Copilot CLI 로그인은 더 이상 읽지 않음 (integrations/providers.md).
- `hermes mcp serve`: 내장에서 `mcp-serve` plugin으로 옮겨져 `hermes mcp-serve`가 됨 (user-guide/features/mcp.md).
- Qwen OAuth(`qwen-oauth`): 2026-04-15 무료 등급 종료로 새 로그인 불가, 기존 토큰만 동작 (integrations/providers.md).
- `.env`의 `LLM_MODEL`: 제거됨. `OPENAI_BASE_URL`은 `openai-api` 공급자에서만 유효 (integrations/providers.md).
- 출력 상한 설정 `model.max_tokens`, `HERMES_MAX_TOKENS`, `model_overrides.*.*.max_output_tokens`: 더 이상 읽지 않음 (integrations/providers.md).
- 브라우저 확장 제어 프로토콜(`POST /v1/browser-control/register`, `GET /v1/browser-control/ws`, `/v1/artifacts/*`, `browser.extension_control`): 제거됨. 대신 `browser.cdp_url` / `/browser connect` (user-guide/features/api-server.md).
- Hermes의 `observability/nemo_relay` 플러그인과 `HERMES_NEMO_RELAY_ATOF_*` / `HERMES_NEMO_RELAY_ATIF_*` 변수: 설정 경로가 아님. `relay-plugins.toml` + `hermes migrate relay`로 옮김. Relay 플러그인 `nemo_guardrails`는 deprecated (integrations/nemo-relay.md).
- `/moa <이름>`: 인자를 프리셋 이름으로 해석하지 않고 전체를 프롬프트로 취급 (user-guide/features/mixture-of-agents.md).
- xAI 퇴역 모델 `grok-4*`, `grok-3`, `grok-code-fast-1`, `grok-imagine-image-pro`(2026-05-15): `hermes migrate xai`로 설정 교체 (integrations/providers.md).

## 확인하지 못한 것

**전체에 걸친 것**

- 문서와 릴리스 노트만 읽었다. Hermes를 실행하거나 소스 코드를 읽어 확인하지 않았으므로(지시대로) 문서와 실제 동작이 다른 곳은 잡지 못한다.
- 3절은 구역 여섯으로 나눠 문서를 훑어 쓴 것이고, 큰 페이지는 제목 · 도입부 · 설정 절 위주로 읽었다. 다시 대조한 것은 하나다: 표의 "켜는 법"에 적힌 식별자 1,702개가 v0.23.6 문서에 실제로 나오는지 기계 검사했고 모두 나온다(12개는 적힌 출처 페이지가 아니라 다른 페이지에 있음). 설명 문장의 기본값 · 한도 숫자는 한 줄씩 다시 대조하지 않았다.
- "더해진 버전"은 글자 일치 검색 결과라 근사치다. 로컬 문서는 v0.19.0 태그보다 일주일쯤 뒤의 main이어서, v0.20.0 노트에 실린 기능 일부가 빈칸(v0.19.0 문서에 있음)으로 잡혔을 수 있다(예: `hermes approvals suggest`).
- v0.23.1–v0.23.6 사이에 들어온 것은 릴리스 노트가 요약 한 문단뿐이라 판을 가리지 못한 것이 많다. canary 노트는 쓰지 않았다.
- CLI: `hermes console`, `hermes skin`, `hermes snapshot`, `hermes desktop`은 참조 문서에 한 줄뿐이라 하위 명령을 모른다. `hermes cron runs` · `incidents`는 사용법 줄에만 있고 설명이 없다. 플러그인이 더하는 명령(`hermes honcho` · `spotify` · `photon` · `teams-pipeline` · `meet`)은 이름만 모았다. `reference/profile-commands.md`(590줄)는 따로 읽지 않고 CLI 참조의 `hermes profile` 표만 옮겼다.
- 슬래시: `/edit`(`user-guide/windows-native.md`에만 언급)와 `/attach`("planned for a future release")는 표에 넣지 않았다.
- 문서끼리 어긋나는 곳: `user-guide/cli.md`는 classic CLI(게이트웨이 클라이언트)에서 쓸 수 있는 슬래시 명령이 `/stop` `/approve` `/answer` `/discard` `/branch` `/model` `/compress` `/yolo` `/help` `/quit`뿐이고 나머지는 TUI에서 쓴다고 적는데, 슬래시 참조는 여러 명령을 "CLI-only"로 적는다. 2절의 "어디서" 칸은 슬래시 참조를 따랐고, 어느 쪽이 실제 동작인지는 가리지 못했다.
- 읽지 않은 문서: `developer-guide/` 62개 대부분(플러그인 API · 내부 구조), 스킬별 페이지 약 185개(bundled · optional), `reference/environment-variables.md`(제목만), `reference/faq.md`, `getting-started/nix-setup.md`(제목만), 튜토리얼 성격의 guides 다수.
- 문서와 릴리스 노트 안에서 AI 에이전트를 향한 지시문은 읽은 범위에서 발견하지 못했다. 예시로 실린 문구(프롬프트 주입 패턴 목록, 에이전트용 경고문 샘플)는 지시로 다루지 않았다.

아래는 구역별로 남은 것이다.

**대화 · 화면 · 봇 모드 · 개인화**

- `/attach <filepath>` — vision.md에 "planned for a future release"로만 적힘(아직 없는 기능).
- `/branch [title]`, `/steer`, `/save`, `/compact`, `/recap`, `/insights`, `/connectors`, `/journey`(Memory Graph) — 이 범위 문서에서는 이름과 한 줄 언급뿐. 동작 설명은 다른 페이지(슬래시 명령 참조 등)에 있음.
- `hermes sessions browse`, `hermes sessions repair`, `hermes sessions recover`, `hermes sessions adopt`, `hermes console` — 지나가는 언급만 있음.
- TUI `--tui-native` 모드 — 되감기 설명 속에 이름만 나옴. 켜는 법 설명 없음.
- 음성 모드 · wake word · Memory Graph · 프로필 내보내기 / 가져오기 — desktop.md가 다른 페이지로 넘김. 여기서는 행으로 만들지 않음.
- Hermes Cloud 연결 — "sign-in/discovery flow"라고만 하고 절차는 없음.
- 데스크톱의 **Agents**, **Command Center** 패널 — "orchestration surfaces"라는 이름만.
- 그룹 채팅의 게이트웨이 간 참여 설정(JSON-RPC, `gateway.room_link_url`, `groups.promote` / `groups.demote` 권한 이전) — bot-mode.md 330~455줄은 제목과 일부만 읽음.
- web-dashboard.md의 REST API 엔드포인트 목록과 게이트웨이 이전 절차 상세(560~778줄) — 제목만 확인.
- extending-the-dashboard.md — 훑어보기만 함(테마 YAML 전체 스키마, SDK, 슬롯 목록은 확인 안 함).
- Bot Screen의 `-desktop` 이미지 태그 — 문서가 "Nothing in the provisioner selects `-desktop` yet"이라고 적음(호스팅 배포에서 자동 선택은 아직 아님).
- "Live interrupt of a Bot mid-conversation is future work" — 봇이 대화 중일 때 끼어드는 전달은 아직 없음(bot-mode.md).
- cli.md 안의 어긋남: 같은 페이지가 `hermes -w`, `hermes chat --verbose`를 사용법으로 보여 주면서, 게이트웨이 클라이언트 설명에서는 `--worktree`/`-w`, `--verbose`/`-v`, `--image`, `--no-restore-cwd`, `--run-budget`, `--compact`가 classic CLI에서 거부된다고 적음. 어느 쪽이 실제 동작인지 문서만으로는 확인 못 함.

**보안 · 프로필 · 설정 · 운영**

- configuration.md에서 제목만 보고 키 · 동작을 읽지 않은 영역: Gateway Turn Lease Timeout, Gateway SessionDB Loop Guard, Reconnect Attention Escalation, Gateway Agent Cache, Execution-Discipline Guidance, OpenAI Daybreak(`daybreak`), Per-Model Reasoning Overrides, Human Delay 세부 모드, Web Search Backends, Browser, TTS/STT/Voice, Group Chat Session Isolation, Native Hosted-Room Discussion Limits, Discord, Timezone, File-mutation verifier 등 `display` 하위 항목.
- 반복 예산: 본문 첫 문단은 "기본 500턴"이라 하고 설정 예시는 `agent.max_turns: none`(무제한 기본)이라 함. 표에는 설정 예시 쪽을 적음.
- `worktree:` 설정 키와 `.worktreeinclude`: configuration.md의 제목 · 주석 줄만 봄(동작 미확인).
- 자격 증명 풀: "Demoting a healthy credential", Custom Endpoint Pools, Agent-CLI providers의 세부 동작.
- multi-profile-gateways.md: 프로필 하나만 멈추기(parking), 플러그인이 다른 곳에서 돌리는 프로필, 이전 실패 처리 · 재개, 호스트 깨어 있게 하기.
- docker.md: Webapp · `dashboard` 슬롯 세부, Linux 오디오 브리지, 로컬 추론 서버 연결, 리소스 제한 값.
- egress/iron-proxy.md: Bitwarden 회전 의미, PID · nonce 방어, 실패 모드.
- updating.md: Bundled desktop updates, Python 3.14 관련, Docker provenance marker, 중단된 게이트웨이 재시작 처리.
- switching-to-source.md: 단계별 절차는 읽지 않음(도입부만).
- nix-setup.md, reference/environment-variables.md: 제목만 봄(지시대로).
- `hermes doctor`의 플래그: `--fix`가 지나가며 언급될 뿐 목록은 못 봄.
- 더해진 버전: 릴리스 노트에 식별자가 그대로 나오지 않아 `v0.19.0 뒤(판 미확인)`으로 둔 항목이 많음(풀어 쓴 표현으로 실렸을 수 있음). `unattended`, `receipt`, `journal` 같은 느슨한 낱말 일치는 다른 기능이어서 쓰지 않음.

**기억 · 스킬 · 위임 · 예약 · kanban · 플러그인 · 훅**

- 본문을 읽지 못하고 제목만 본 문서: `user-guide/features/kanban-tutorial.md`, `guides/work-with-skills.md`, `guides/daily-briefing-bot.md`, `guides/agent-email-address.md`, `guides/cron-troubleshooting.md`, `guides/automate-with-cron.md`, `developer-guide/chronos-managed-cron-contract.md`(제목에 `POST /api/agent-cron/provision` · `cancel` · `relay`, `POST /api/cron/fire`가 보임), `user-guide/features/plugin-catalog.md`(신뢰 모델 · 제출 절차). 여기서만 설명되는 기능은 표에 없음.
- cron의 모니터 작업(`monitor_script` / `monitor_url`): cron.md와 cron-script-only.md에 지나가는 언급만 있고 동작 설명을 찾지 못함.
- "loop": 내 범위 문서에서 `/loop` 같은 반복 명령은 찾지 못함. `/goal`은 MoA 문서에 이름만 나옴.
- kanban: 보드 관리 CLI 명령, Desktop 알림, 대시보드 REST · 보안 모델, 외부 CLI 워커 레인(문서가 "아직 닦인 길이 아님"이라고 함)의 세부.
- hooks.md의 훅별 payload · 반환 규칙 세부, 캐시에 안전한 시스템 프롬프트 구역의 등록 API 이름.
- built-in-plugins.md의 NeMo Relay 이전 안내 내용, plugins.md의 승인 전달 경로 · 플랫폼 동작 · 카드의 세부 계약.
- tools.md의 sudo 지원 · 컨테이너 자원 · 보안 절, lsp.md의 작업 폴더 신뢰 조건과 지원 언어 전체 목록.
- 스킬 카탈로그 개수(약 32 · 약 119)는 표 행 수로 센 근사치.
- `더해진 버전`은 식별자 글자 검색 결과임. v0.19.0 문서에 같은 글자가 다른 뜻으로 있으면 빈칸이 되고, 릴리스 노트가 다른 말로 썼으면 "판 미확인"이 됨. 특히 `/review`는 v0.19.0 문서에도 글자가 일치하지만 `auxiliary.review`는 없고 v0.23.0 노트에 나와 v0.23.0으로 적음.

**메신저 · 게이트웨이**

- `번들※` 표기: 해당 플랫폼 페이지가 core인지 plugin인지 적지 않음(Telegram, Discord, Slack, WhatsApp(Baileys), SMS, Email, Matrix, Mattermost, Google Chat, IRC, ntfy, SimpleX, Raft, Open WebUI/API server, Relay, MS Graph webhook, Webhooks). v0.23.0 릴리스 노트는 "Every messaging adapter is now a plugin"(번들 platform plugin)이라고 적지만 페이지별로 확인하지 못함.
- WeCom · WeCom Callback · Yuanbao가 Hermes Labs plugin으로, Teams meeting pipeline이 카탈로그 `teams-pipeline`으로 옮겨진 판: 지정된 릴리스 노트에 없음.
- v0.23.6 릴리스 노트는 "Feishu is installed by default"라고 적는데, feishu.md는 기존 사용 프로필만 자동 설치(그 밖은 직접 설치)라고 적고 weixin.md · qqbot.md가 기본 설치라고 적음 — 어느 쪽이 맞는지 확인하지 못함.
- "v0.19.0 뒤(판 미확인)"으로 적은 것은 v0.19.0 문서에 식별자가 없고 지정된 릴리스 노트에서도 찾지 못한 것(재시작 드레인 키 `agent.restart_after_turn_timeout`, `approvals.approvers`, `channel_overrides`, `tool_calls.log`, `status_phrases`, `gateway.trust_env`, loop watchdog, `/resume search`, `hermes gateway ensure`, 게이트웨이 소유 로컬 세션 등).
- 큰 페이지(telegram, discord, slack, matrix, whatsapp, google_chat)는 절 제목과 각 절 첫 몇 줄만 읽음. 세부 설정 키(Telegram 반응 · 알림 모드 · 메시지 고정, Slack thread/reply 옵션, Discord `config.yaml` 표, Matrix access token env 이름, Telegram · Discord의 skill binding 키)는 확인하지 못함.
- index.md의 macOS launchd 절, "Optional Linux event-loop watchdog" 설정, 경고 숨김 세부 규칙은 일부만 읽음.
- 게이트웨이 전역 rate limit 설정은 찾지 못함(webhook, 페어링 코드, flood control 재시도, `A2A_RATE_LIMIT`만 확인).
- developer-guide 4개 페이지는 머리말과 일부 절만 읽음(내부 설계 설명 위주).
- 플랫폼 행의 "더해진 버전"은 플랫폼의 대표 식별자 기준. 하위 기능별 판은 일부만 확인(표 안에 적은 것).

**음성 · 미디어 · 브라우저 · 웹 검색**

- 읽지 않은 부분: tts.md의 Piper · 명령형 제공자 세부, STT 제공자별 세부 / voice-mode.md의 설치 요구 사항 · Discord 봇 설정 / wake-word.md의 오탐 줄이기 · openWakeWord · Porcupine 맞춤 구절 / image-generation.md의 "FAL: GPT Image 2.6", "FAL: GPT Image 2.5", "OpenAI API: GPT Image 2.5" 절과 업스케일 세부 / browser.md의 Browserbase · Firecrawl 환경 변수 세부 / computer-use.md의 bounded 능력 목록 형식, 토큰 절약, 한계, 텔레메트리, Windows 자동 시작 / web-search.md의 제공자별 설정 절 / spotify.md의 도구 5개 동작 표 / credential-vault.md의 금고 키 보관 · 보장 범위 / bot-screen.md의 요구 사항 · 샌드박스 이미지.
- OpenAI 호환 이미지 엔드포인트의 주소 · 키 변수 설정 키 이름은 읽지 않았다(`image_gen.openai.model`까지만 확인).
- "내 프로필로 브라우징": v0.19.0 문서에 없음. 지정된 순서의 노트에서는 v0.23.0의 수정 항목에만 "real-profile"이 나오고, 지정 목록 밖의 `2026-08-27_v2026.8.27.md` 노트에 먼저 나온다. 처음 들어온 판은 못 정했다.
- "키 없이 쓰는 무료 순환": v0.19.0의 web-search.md에는 "keyless"가 없다(다른 문서에는 있음). v0.22.0 노트는 "무료 업체 사이로 넘어간다"만 말해서, 순환 자체가 그 판에서 처음인지는 불확실.
- 호출어: `wake_word` 키와 wake-word.md는 v0.19.0 문서에 없고 v0.20.0 노트에 나온다. 다만 원격 캡처(`wake_word.capture`, `wake.feed`)와 `sherpa` · `openwakeword` · `porcupine` 이름은 어느 노트에도 없어 따로 판을 못 정했다.
- 스트리밍 TTS: v0.19.0 voice-mode.md에 이미 있다. developer-guide/streaming-tts.md 쪽과 `StreamingTTSProvider`, gemini · xai 스트리밍은 v0.19.0 문서에도 노트에도 없다(판 미확인).
- `tts.xai.auto_speech_tags`, DeepInfra TTS, `stt.provider`의 `elevenlabs` · `deepinfra` · `nous` 값은 v0.19.0 tts.md / tool-gateway.md에서 확인하지 못했다(판 미확인).
- SVG를 PNG로 바꿔 보내기(Responses 백엔드)는 v0.19.0 vision.md에 없다. 노트에서 어느 판인지 가리지 못해 표에 넣지 않았다.
- `browser_vault`라는 도구 이름 자체는 v0.23.0 노트에 처음 나오고, 자격 증명 금고("Password-blind credential vault")는 v0.21.2 노트에 나온다. 표에는 v0.21.2로 적었다.
- 커넥터 계정 여러 개의 v0.22.0은 노트의 "accounts of one app" 문구가 맞은 것으로만 확인했다.
- 영상 생성(`video_generate`)은 image-generation.md에 이름만 나와서 넣지 않았다(이 조각의 문서가 아님).

**모델 · 공급자 · 연동**

- 사용량 · 비용 표시, 사용 창(usage-window) 요금제, 무료 등급, agent-CLI 공급자: 이 조각의 페이지에서는 해당 설명을 찾지 못함(`/usage`, usage window, free tier 검색 결과 없음). 다른 조각의 페이지에 있을 수 있음.
- Ollama Cloud의 OAuth: 절 제목에만 "OAuth + API Key"라 적혀 있고 읽은 본문에는 API key 절차만 있음.
- `fallback_providers`가 받는 공급자 전체 목록: 줄이 길어 앞부분만 확인함.
- 요청별 모델 지정의 정확한 헤더 · 필드 이름: api-server.md "Per-request model selection" 절 본문은 읽지 않고 Limitations 절의 `provider` / `model_options` 언급만 확인함.
- 부분만 읽은 페이지: user-guide/features/mcp.md(카탈로그 세부, 보안 모델, 예시), user-guide/features/acp.md(호스트별 설정 절차), user-guide/features/api-server.md(엔드포인트별 요청 · 응답 형식), user-guide/features/codex-app-server-runtime.md(Trade-offs, 승인, 마이그레이션 세부), integrations/nemo-relay.md(내보내기 절차), integrations/nous-portal.md(Tool Gateway 표 뒷부분), 공급자 가이드 6종(도입부와 제목만).
- Azure Foundry의 Entra ID를 켜는 정확한 설정 키, Bedrock Guardrails 세부 키는 제목 · 예시 수준만 확인함.
- "더해진 버전" 칸: 식별자 하나를 v0.19.0 문서와 지정된 릴리스 노트(v0.20.0, v0.21.0, v0.21.2, v0.22.0, v0.23.0–v0.23.6)에서 찾은 결과임. 릴리스 노트는 식별자 대신 풀어 쓴 이름으로 찾은 것이 있음(A2A, NeMo Relay, Buzz, Local Models, 반복 루프 차단, `-900k`, untrusted servers, spend limits, MCP events, 새 공급자 6종). `v0.19.0 뒤(판 미확인)`은 지정된 노트에서 언급을 찾지 못한 것으로, 중간 릴리스(v2026.8.13 등)는 찾아보지 않음.
- 빈 칸(= v0.19.0 문서에 식별자가 있음) 가운데 `Use as`, `JetBrains`, `ClawRouter`, `SGLang`처럼 일반적인 낱말로 확인한 행은 기능 세부가 v0.19.0과 같은지까지는 대조하지 않음.
