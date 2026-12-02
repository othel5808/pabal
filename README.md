# Iris

Hermes 같은 에이전트를 구성하기 위한 **하네스**. 대화 루프·도구·모델 공급자·세션·승인·압축·위임·상호 검토·학습·스킬을 직접 구현하고, 그 위에 작업 큐와 증거 기반 반영 게이트를 얹었다. CLI·웹·Discord로 쓴다.

Hermes를 운영하며 겪은 문제(`agent-ops` 리포의 조사 문서)를 입력으로 삼아 처음부터 새로 만든 독립 구현이다. `jang-teamjang`과 코드·설계를 공유하지 않는다.

```
 CLI · 웹 · Discord ────────┐
 작업 큐 · 일정 ─────────────┤
                             ▼
        ┌──────────── 하네스 본체 (src/agent) ────────────┐
        │  대화 루프 ── 도구(파일·실행·웹 + 할 일·위임·검토·기록·스킬)  │
        │     │            └─ 동작 종류 분류 → 승인 판정            │
        │  모델 공급자: Anthropic API · OpenAI 호환(Ollama 등)      │
        │  세션·메시지·턴 저장 · 압축 · 재개 · 계정 라우팅           │
        └──────────────────────────────────────────────────┘
                             ▼
   운영 층 (src/engine): 작업 → 시스템 검증 → 독립 리뷰 → 반영, 확인함, 계정 상태
```

## 하네스가 하는 일

| | |
|---|---|
| **대화 루프** | 모델 호출 → 도구 실행 → 결과 반환을 반복. 메시지를 단계마다 저장하고 도구 호출과 결과를 항상 쌍으로 남긴다 |
| **도구 18종** | 파일·실행·웹: `read_file` `list_files` `search` `write_file` `edit_file` `bash` `process` `web_fetch` `web_search` · 하네스 기능: `todo` `delegate` `request_review` `recall` `propose_task` `ask_user` `remember` `load_skill` `save_skill` |
| **승인** | 명령 문자열이 아니라 **동작 종류**(읽기·쓰기·실행·네트워크·파괴적·외부)로 판정. 방식 4가지: `plan`(읽기만) · `ask` · `edit` · `auto`. 외부 공개와 되돌리기 어려운 동작은 어느 방식에서도 묻는다 |
| **승인 대기는 만료되지 않는다** | 확인함에 올라가고, 답할 때까지 기다린다. 하네스가 재시작돼도 그 자리에서 이어진다. 웹·CLI·Discord 버튼 어디서 답해도 같은 함수를 지난다 |
| **재개** | 턴이 끊기면 저장된 지점부터 이어 간다. 읽기는 다시 하고, 이미 시작했던 쓰기·실행은 "결과 불명"으로 알려 멋대로 재실행하지 않는다 |
| **호출 한도** | 한도에 닿으면 도구 없이 "끝낸 일 · 남은 일 · 불확실한 동작"을 정리하게 한 뒤 멈춘다. "이어서"라고 하면 같은 세션에서 계속 |
| **압축** | 컨텍스트 창의 75%를 넘으면 같은 계정으로 요약. 원문은 기록에 남기고, 할 일 목록과 불러 둔 스킬 본문은 요약 뒤에 다시 붙인다 |
| **위임** | `delegate`로 하위 에이전트를 돌린다(깊이 2). 다른 역할(프로필)에게 맡길 수 있고, 한 메시지의 여러 위임은 동시에 돈다. 성공·실패·중단 모두 부모에게 결과가 돌아온다 |
| **상호 검토** | `request_review`: 다른 프로필(가능하면 다른 모델)이 변경을 읽기 전용으로 한 번 보고 "막는 결함 / 권고"를 돌려준다. 대화를 주고받지 않는다 — 검토자는 작업자의 대화를 받지 않고, 요청 한 번에 2회까지만 된다 |
| **계정 라우팅** | 주 호출·압축·회고·위임·검토가 모두 한 함수를 지난다. 한도·인증 실패는 계정 상태로 올라가고, 프로필에 **명시한** 대체 계정으로만 옮긴다. 대체가 없으면 실패가 아니라 대기하다 자동 재개 |
| **사용량 미터** | 모든 모델 호출(대화·요약·회고·검색·위임·검토)을 계정별로 센다: 오늘·7일·30일의 호출과 토큰, 단가를 적으면 추정 비용, 공급자가 알려 준 남은 한도. 계정에 **하루 예산**(토큰 또는 달러)을 두면 넘는 순간 그 계정은 다음 날 0시까지 쉬고, 대체 계정이 있으면 그쪽으로 옮긴다. `iris account usage`, 웹 "계정" |
| **웹 검색** | `web_search`. 새 외부 키를 요구하지 않는 두 길만 쓴다 — 직접 띄운 검색 서버(SearXNG)의 주소를 설정했으면 그것, 아니면 Anthropic 계정의 내장 검색을 별도 호출로(검색어만 보내고 대화 기록은 보내지 않는다). 둘 다 없으면 도구를 내주지 않는다. 비밀로 보이는 검색어는 보내지 않고, 결과는 "믿을 수 없는 자료" 봉투에 싸서 돌려준다. 요청당 10회 |
| **학습** | 교훈마다 근거·기대 효과를 두고, 어느 실행에 적용됐는지 기록한 뒤 끝나면 판정(도움·해로움·효과 없음)을 쌓는다. 아래 "학습" 참고 |
| **스킬** | Hermes·agentskills.io와 같은 형식. 마켓에서 검사 후 설치한다. 프롬프트에는 이름·설명만, 본문은 필요할 때 불러온다 |
| **작업 일지** | 끝난 요청·작업이 한 줄씩 남고, 같은 프로젝트의 다음 세션이 프롬프트로 받는다. 자세한 내용은 `recall`로 찾는다 |
| **프롬프트 캐시** | 시스템 프롬프트를 세션 시작 때 한 번 조립해 고정(날짜·턴별 안내는 사용자 메시지 쪽에 붙인다) |

그 위의 운영 층(작업 큐 → 시스템 검증 → 독립 리뷰 → 반영, 확인함)은 [docs/DESIGN.md](docs/DESIGN.md) 참고.

## 기능이 "있기만 한" 상태를 막는 장치

Hermes 사용 기록(세션 1,419개)을 집계해 보니 도구 호출의 81%가 터미널·파일 도구였고, 위임·메모리·할 일·질문은 세션의 8~15%에서만 쓰였다. 프롬프트가 강하게 지시한 스킬만 약 50%였다. 그래서 Iris는 기능을 모델이 떠올려 주기를 기다리지 않는다.

| 언제 | 하네스가 직접 하는 일 |
|---|---|
| 턴을 시작할 때 | 요청 글에 맞는 스킬과, 프롬프트에 못 들어간 교훈 중 관련 있는 것을 찾아 요청에 붙인다 |
| 답을 끝내려 할 때 | 할 일 목록에 끝나지 않은 항목이 있으면 한 번 돌려보낸다 |
| 〃 (대화에서 파일이 바뀌었으면) | 프로젝트의 검증 명령을 **하네스가** 돌린다. 실패하면 출력을 붙여 돌려보내고(최대 2번), 결과는 에이전트의 말이 아니라 증거로 남는다 |
| 〃 (프로필에서 켰으면) | 검토자에게 한 번 검토받고, 막는 결함이 있으면 돌려보낸다 |
| 턴·작업이 끝난 뒤 | 일지를 한 줄 남기고, 실패·검토 지적·사용자의 교정이 있었던 실행만 회고한다 |
| 늘 | 도구 호출을 기록해 **기능별 사용량**을 보여 준다: `iris usage`, 웹의 "기능 사용". 한 번도 안 불린 스킬도 표시된다 |

시스템 프롬프트에도 "이럴 때 이것을 쓴다"를 기능별로 적었다(Hermes에는 위임·할 일·질문을 쓰라는 전용 지침이 없었다).

## 학습

하네스 자동 개선 논문 3편(Harness Learning 2609.35738, Harness² 2610.14224, AHE 2604.25850)의 공통 교훈을 옮겼다.

- **근거 없는 교훈은 만들지 않는다.** 교훈은 종류(규칙·함정·사실), 적용 조건, 근거(어느 실행의 무슨 일), 기대 효과를 갖는다. 근거가 비면 화면에 "근거 없음"으로 보인다.
- **신호가 있을 때만 회고한다.** 시스템 검증 실패, 검토에서 막힘, 사용자의 교정·거부가 있었던 실행이 끝나면 같은 계정으로 기록을 한 번 돌아본다. 아무 일 없이 끝난 실행은 회고하지 않는다 — "학습 안 함"이 기본이다.
- **적용을 기록하고 사후에 판정한다.** 어느 실행에 어느 교훈(몇 번째 판)이 들어갔는지 남기고, 끝나면 도움·해로움·효과 없음을 쌓는다.
- **자동으로 지우지 않는다.** 해롭다는 판정이 쌓이면 확인함에 되돌리기를 제안한다.
- **문구로 안 막히면 가드로 올린다.** 교훈이 적용돼 있었는데도 같은 실패가 두 번 되풀이되면, 그 교훈을 프로젝트의 검증 명령(시스템이 직접 돌리는 확인)으로 올리자고 제안한다.
- **자동으로 생기는 교훈은 프로젝트 범위까지.** 공통 범위는 사람이 올린다. `iris settings --learning auto|propose|off` 로 바로 적용 / 승인 뒤 적용 / 끄기를 고른다.

## 스킬 마켓

```bash
iris skill search code review                       # Hermes Skills Hub 색인(약 10만 건)에서 찾기
iris skill inspect anthropics/skills/skill-creator   # 받아서 검사만 — 본문과 검사 결과를 보여 준다
iris skill install official/devops/docker-management
iris skill install hermes/systematic-debugging       # 이 컴퓨터의 Hermes에 설치돼 있는 스킬 가져오기
iris skill list ; iris skill update --apply ; iris skill audit ; iris skill rm <이름>
```

설치는 항상 **격리 폴더에 받기 → 검사 → 신뢰 등급 판정 → 통과한 것만 옮기고 기록** 순서다. 검사는 구조(파일 수·크기·심볼릭 링크·실행 파일)와 내용(비밀 유출, 프롬프트 주입, 원격 코드 실행, 리버스 셸, 지속성, 보이지 않는 글자 등)을 본다. 공식 스킬은 그대로, 신뢰 저장소(openai·anthropics·huggingface·NVIDIA)는 "위험" 판정만 막고, 그 밖의 커뮤니티 스킬은 "주의"도 막는다(`--force`로만 넘어가고, "위험"은 강제로도 안 된다). 설치는 사용자가 직접 한다 — 에이전트에게는 설치 도구가 없다. 에이전트가 `save_skill`로 만든 스킬은 확인함에서 승인해야 목록에 들어간다.

## Discord

```bash
export DISCORD_BOT_TOKEN=…                # iris serve 를 띄우는 셸에. Iris는 토큰을 저장하지 않고 변수 이름만 적는다
iris discord setup --user <내 사용자 ID>
iris discord bind --channel <채널 ID> --project myapp
iris discord dm --project myapp           # (선택) DM 지시를 받을 프로젝트
iris serve
```

- 연결한 채널이나 DM에 쓴 글이 지시가 되고(채널마다 대화 하나, `!new`로 새 대화), 답이 그 채널로 온다. `!task 제목`은 큐에 바로 넣는다. `!stop` `!status` `!help`.
- 확인 요청(도구 승인, 반영 승인, 에이전트의 질문…)이 버튼과 함께 온다. 누르면 웹·CLI와 같은 함수로 반영되고, 다른 곳에서 먼저 답했으면 버튼이 닫힌다. 내용이 길어 다 보내지 못한 요청에는 버튼을 붙이지 않는다.
- **등록한 사용자 ID만** 지시하고 버튼을 누를 수 있다. 목록이 비면 아무도 못 한다. 봇·웹훅의 글은 항상 무시한다.
- 공개 웹훅이나 중계 서버가 없다. 이 컴퓨터가 밖으로 여는 연결(Gateway)만 쓴다. 꺼져 있던 동안 쌓인 글은 실행하지 않는다.
- 봇 준비: Discord 개발자 포털에서 앱을 만들고 Bot의 **Message Content Intent**를 켠 뒤, `bot` 범위와 메시지 보기·보내기·반응 달기 권한으로 서버에 초대한다.

## 설치

Node.js 22.18 이상, git.

```bash
cd ~/github/iris
npm install
npm --prefix web install
npm run build:web
npm link        # 또는 ln -s "$PWD/bin/iris.mjs" ~/.local/bin/iris
```

## 시작하기

```bash
iris init

# 1. 모델 계정 — 키 값은 저장하지 않는다. 키가 든 환경 변수의 "이름"만 적는다.
iris account add --name claude --runner native --provider anthropic                  # ANTHROPIC_API_KEY 또는 `ant auth login`
iris account add --name ollama --runner native --provider openai --base-url http://127.0.0.1:11434/v1
iris account add --name openai --runner native --provider openai --base-url https://api.openai.com/v1 --key-env OPENAI_API_KEY

# 2. 프로필 — 역할. 계정·모델·승인 방식을 정한다.
iris profile add --name dev   --runner native --account claude --model claude-opus-5-5 --mode edit --effort high
iris profile add --name local --runner native --account ollama --model qwen3.6:35b-a3b --mode auto --context-window 32000
#    다른 모델을 쓰는 역할을 검토자로 두면 상호 검토가 된다(자동 검토는 기본 꺼짐: --auto-review on)
iris profile add --name critic --runner native --account ollama --model qwen3.6:35b-a3b --mode plan --description "변경을 독립적으로 검토하는 역할"
iris profile set dev --reviewer critic

# 3. 프로젝트
iris project add --name myapp --path ~/code/myapp --verify "npm test" --profile dev --protect "test/**"

# 4. 대화
iris chat --project myapp                       # 터미널에서
iris chat --project myapp "실패하는 테스트를 고쳐줘"   # 한 번만
iris serve                                      # 웹: http://127.0.0.1:4747  (대화 · 작업 · 확인함 …)
```

`iris chat` 안에서: `/mode <plan|ask|edit|auto>` · `/compact` · `/exit`. 실행 중 Ctrl+C는 그 요청만 멈춘다.
같은 세션을 터미널과 웹에서 번갈아 이어 갈 수 있다(`iris chat --resume <id>`).

### 큐에 맡기기 (지켜보지 않는 실행)

```bash
iris task add --project myapp "로그인 실패 시 오류 문구 보여 주기"
iris status ; iris inbox ; iris inbox resolve <id> approve
```

엔진(`iris serve`)이 작업마다 전용 worktree를 만들고 하네스로 실행한 뒤, **시스템이 직접** 검증 명령을 돌려 증거를 남기고, 독립 리뷰(읽기 전용 세션)를 거쳐 기준 브랜치에 빨리감기로 반영한다. 재시도는 같은 세션에서 이어 가므로 앞선 맥락을 잃지 않는다. `done`은 기준 브랜치에 실제로 들어갔다는 뜻이다. Iris는 push하지 않는다.

### 주요 명령

| | |
|---|---|
| `iris chat` / `iris session list · show · stop · rm` | 대화와 세션 |
| `iris task add · list · show · diff · logs -f · say · cancel · retry` | 큐 작업 |
| `iris inbox · inbox show · inbox resolve` | 확인함(도구 승인, 에이전트의 질문, 반영 승인 …) |
| `iris account · profile · project · schedule · settings` | 구성 |
| `iris account usage` | 계정별 사용량·하루 예산·남은 한도 |
| `iris skill list · search · inspect · install · update · audit · rm` | 스킬과 스킬 마켓 |
| `iris lesson list · show · add · approve · retire · restore · rm` | 학습(교훈, 근거, 판정 기록) |
| `iris discord setup · bind · unbind · dm · on · off · status` | Discord 연동 |
| `iris usage` | 하네스 기능이 실제로 얼마나 쓰였는지 |
| `iris events -f` · `iris status` · `iris doctor` | 기록·상태·점검 |

모든 명령에 `--json`, `--home <폴더>`(또는 `IRIS_HOME`). 전체는 `iris help`.

## 모델 공급자와 실행기

| 실행기 | 무엇이 루프를 돌리나 | 자격증명 |
|---|---|---|
| **`native`** + `anthropic` | Iris 하네스 → Anthropic Messages API (공식 SDK, 스트리밍, 적응형 생각, 캐시) | `--key-env`의 환경 변수, 없으면 `ANTHROPIC_API_KEY` / `ant auth login` |
| **`native`** + `openai` | Iris 하네스 → OpenAI 호환 `/chat/completions` (OpenAI · Ollama · LM Studio · OpenRouter …) | `--key-env`의 환경 변수(로컬 모델은 없음) |
| `claude` · `codex` | 그 CLI 자체(Iris는 바깥에서 실행·검증만) — 큐 작업 전용 | CLI의 로그인(구독 포함), `CLAUDE_CONFIG_DIR` / `CODEX_HOME` |
| `shell` · `fake` | 직접 지정한 명령 / 시험용 대본 | — |

대화(`iris chat`, 웹 대화)는 `native` 프로필로만 된다.

## 개발

```bash
npm test          # 97개 — 하네스·기능·학습·스킬 마켓·Discord(처리 로직과 접속 코드)·웹 검색·사용량 미터·공급자·엔진·코어·서버·실행기. 임시 홈과 임시 저장소만 쓴다
npm run typecheck
npm run dev:web
```

```
src/agent/      하네스 본체: loop(루프·승인·위임·상호 검토·끝날 때 확인·회고) · tools · harness-tools · permissions · system(프롬프트·턴 안내) · skills · recall · procs · websearch · runner(계정 라우팅·사용량 기록) · providers/
src/core/       저장소(SQLite): 계정·프로필·프로젝트·세션·메시지·턴·작업·확인함·학습(learning)·일지·기능 사용(usage)·일정·이벤트·라우팅
src/engine/     운영 층: 큐 디스패처, 검증·리뷰·반영, git, 차단 장치, 알림, 실행기 어댑터
src/skills/     스킬 마켓(hub)과 설치 전 검사(guard)       src/gateway/  Discord 연동
src/server/     JSON API + SSE + 정적 파일      src/cli/   명령      web/   React + Vite + Astryx
```

## 검증한 것과 못 한 것 (2026-12-02)

- **실제 모델로 확인**: 로컬 Ollama(`qwen3.6:35b-a3b`)로 ① 터미널 대화(파일 읽기 → 수정 → 테스트 → 보고) ② 큐 작업 전체(작업 → 시스템 검증 → 독립 리뷰 → 반영) ③ 웹 대화 ④ **하네스 기능**: 한 요청에서 에이전트가 할 일 목록을 만들고, 다른 프로필에게 검토를 받고, 남은 할 일이 있을 때 하네스가 돌려보내고, 끝날 때 하네스가 `npm test`를 직접 돌려 통과를 기록했다.
- **스킬 마켓은 실제 출처로 확인**: 실제 색인(2026-12-01 생성, 약 10만 건) 내려받기·검색, 공식 스킬·`anthropics/skills`(GitHub)·이 컴퓨터의 Hermes 스킬 설치. **ClawHub(zip) 내려받기는 실호출하지 않았다** — 압축 해제는 시험했지만 주소와 응답 모양은 Hermes 소스 기준이다.
- **Discord는 실제 서버에 연결해 보지 못했다.** 이 기기에 쓸 수 있는 봇 토큰이 없다. 대신 두 층으로 나눠 시험했다 — ① 받은 글 처리·답 전달·버튼 승인·권한 판정은 가짜 전송 계층으로, ② 실제 접속 코드(신원 확인·심장박동·끊긴 뒤 이어 붙기·죽은 연결 감지·치명적 종료·REST 호출과 속도 제한 재시도)는 Discord Gateway 문서의 순서를 따르는 로컬 모의 서버로. 실제 Discord가 모의 서버와 다르게 움직이는 부분이 있으면 첫 실연결에서 드러난다.
- **웹 검색**: 검색 서버(SearXNG) 경로와 Anthropic 내장 검색 경로를 각각 모의 서버로 시험했다. 이 기기에는 SearXNG도 Anthropic 키도 없어 실제 검색은 해 보지 못했다. 일반 검색 사이트(DuckDuckGo)는 자동 요청을 차단 화면으로 막아서 쓰지 않기로 했다.
- **사용량 미터는 실모델로 확인**: 로컬 Ollama 대화 한 번(호출 2회, 13k 토큰)이 계정 사용량에 잡혔다. 하루 예산 초과 → 계정 대기 → 대체 계정으로 이동은 대본 모델 시험으로 확인했다. 공급자가 알려 주는 남은 한도는 OpenAI 호환 머리말(`x-ratelimit-*`)만 읽는다 — Ollama는 보내지 않고, Anthropic 쪽은 아직 읽지 않는다.
- **회고(학습)**: 실모델 대화에서는 실패가 없어 회고가 돌지 않았다(의도한 동작). 회고 호출 자체는 그 세션 기록에 사용자의 교정 한 줄("오류 문구는 한국어로")을 손으로 더한 뒤 실모델로 한 번 돌려, 근거·적용 조건·기대 효과가 채워진 교훈 1건이 읽을 수 있는 형식으로 저장되는 것을 확인했다(73초). 실패 → 회고 → 다음 실행에서 판정까지 이어지는 전체 흐름은 대본 모델 시험으로만 확인했고, 교훈의 질은 써 보며 봐야 한다.
- **Anthropic 공급자는 실호출을 못 했다.** API 키가 없어 같은 규격의 로컬 서버로 요청 모양·스트림 해석·오류 분류만 확인했다. `claude`·`codex` CLI 실행기는 인증 실패 경로만 실측했다.

## 알려진 한계

- **구독(Claude Max·ChatGPT 요금제) 로그인으로 하네스가 직접 모델을 부르는 것은 구현하지 않았다.** `native`는 API 키(또는 `ant auth login`)와 OpenAI 호환 주소만 쓴다. 구독은 `claude`·`codex` CLI 실행기를 통해 큐 작업에서만 쓸 수 있다.
- **아직 없는 것**: 이미지 입력·브라우저 도구, MCP 서버 연결, 에이전트가 예약을 제안하는 도구, OS 알림, 대화 화면 여러 개 나란히 보기, 구독 요금제의 창별 사용률(구독은 CLI 실행기로만 쓰고, 그쪽은 실행별 비용만 알려 준다).
- 로컬 모델만 쓸 때 웹 검색을 쓰려면 SearXNG를 직접 띄워 주소를 설정해야 한다(`iris settings --searxng-url http://127.0.0.1:8888`, JSON 응답 형식을 켜 둘 것).
- 하루 예산은 호출이 끝난 뒤에 셈하므로 마지막 호출만큼은 넘을 수 있다. 큐 작업은 한 작업이 끝날 때까지 같은 계정으로 가고, 다음 작업부터 막힌다. 예산을 올려도 이미 걸린 "한도 대기"는 계정 화면에서 직접 풀어야 한다.
- 대화 중 상호 검토는 `native` 프로필끼리만 된다. 같은 모델을 쓰는 검토자는 독립성이 약하다(증거에 "같은 모델"로 적힌다).
- 교훈이 되풀이됐는지는 글자 겹침으로 판단한다. 표현이 많이 다르면 같은 실패를 놓칠 수 있다.
- 스킬 설치 전 검사는 정규식이다. 악의적인 스킬을 다 잡지 못한다 — 출처를 모르는 스킬은 `inspect`로 본문을 읽고 설치한다. Hermes용 스킬이 부르는 도구 중 Iris에 없는 것(브라우저·이미지 분석 등)이 필요한 단계는 따를 수 없다.
- 차단은 앱 수준 경계다. `git push`·`gh` 차단과 경로 제한은 실수를 막는 장치이지 OS 격리가 아니다. 셸 명령 분류는 정규식 기반이라 교묘한 명령은 "일반 실행"으로 분류될 수 있다(그래도 push 통로는 따로 막혀 있다).
- Ollama는 서버 쪽 컨텍스트 길이 설정이 작으면 긴 대화를 조용히 자른다. 프로필의 `--context-window`를 서버 설정 이하로 맞춘다.
- cron의 일·요일 칸은 둘 다 맞아야 실행된다.
