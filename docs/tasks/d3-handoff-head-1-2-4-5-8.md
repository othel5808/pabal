# [문서] 인수인계 문서(HANDOFF.md) 갱신 ①: 머리 줄 · 1절 · 2절 · 4절 · 5.1절 · 8절을 지금 코드에 맞추기

## 왜 (2026-12-04)
사용자가 "전체 내용을 확인하고 개선점을 찾아보자, 인수인계 문서 아티팩트에 업데이트해서"라고 했다. 에이전트가 점검 넷(문서와 코드의 어긋남 · 작업 흐름과 멈춤 · 작업당 막힘 · 동시 진행)을 돌렸고, 문서를 지금 코드에 맞추는 일을 여섯 작업(d1 ~ d6)으로 나눴다 [에이전트]. 이 작업은 d3이다. `docs/HANDOFF.md`의 머리 줄 · 1 · 2 · 4 · 5.1 · 8절만 고친다. 9 · 10 · 11 · 13 · 14절은 바로 뒤 작업(d4)이, 같은 내용의 페이지(`docs/handoff/index.html`)는 그 뒤 작업(d5 · d6)이 고친다.

이 지시서에서 **에이전트**는 사용자를 대신해 CLI로 Iris를 부리는 AI 세션이다(큐의 작업자 · 검토자, Iris 안의 대화 에이전트와 다르다).

HANDOFF.md는 커밋 `9859ec4`(2026-12-04 12:40) 무렵에 마지막으로 크게 고쳐졌다. 그 뒤 반영된 커밋 가운데 이 절들에 닿는 것이 빠져 있다(`git log --oneline 9859ec4..HEAD`로 본다).

## 고칠 것 (사실마다 근거를 적었다 — 작업자가 다시 확인하고, 다르면 코드대로 적고 보고에 남긴다)

### 1. 머리 줄 (3행 `> 기준 커밋 …`)
- 기준 커밋을 `git rev-parse --short HEAD`와 그 커밋 시각으로, 브랜치 표기는 지금 꼴(`iris/<작업 ID>` ← 기준 `planner-next`)로, 쓴 날은 2026-12-04로 바꾼다. "14절은 2026-12-03에 더함"은 그대로 둔다.
- 지금의 "머리 줄 · 1절 · 4절 · 8절은 `5d856d0` 기준으로, 5절 · 11절은 이 기준으로 갱신함"을 다음 뜻으로 바꾼다: "이번 판(2026-12-04 전체 점검 반영)에서 머리 줄 · 1 · 2 · 4 · 5.1 · 8절을 이 기준으로 고침. 9 ~ 11 · 13 · 14절은 바로 뒤 작업이 고친다. 이번 판에서 고치지 않은 절(3 · 5.2 ~ 5.5 · 6 · 7 · 12절)은 이전 판 그대로다(이전 판 머리 줄: 기준 `afcc3f3`, 머리 줄 · 1 · 4 · 8절은 `5d856d0`)." 뒤 작업(d4)이 "9 ~ 11 · 13 · 14절은 바로 뒤 작업이 고친다"를 자기 기준 커밋으로 바꾼다.

### 2. 1절 "한눈에"
- 43행 "저장소: `/Users/<사용자 이름>/github/iris`" → `~/github/iris`로. 줄의 나머지는 그대로.
- 기준 커밋 줄(44행): 위 1과 같은 커밋 · 시각으로, "이전 판의 기준은 …"은 "이전 판의 기준은 `5d856d0`(2026-12-04 12:02), 그 사이 커밋은 N개(`git log --oneline 5d856d0..HEAD | wc -l`)"로.
- 테스트 줄(45행 "`npm test` 697개 중 696 통과 …"): 이 작업에서 끝내기 전에 돌린 전체 `npm test` 결과(통과 · 건너뜀 · 실패 수)와 `npm run typecheck` 결과로 바꾼다. 하나라도 실패 · 시간 초과면 그대로 적는다(지우거나 숨기지 않는다).
- "지금 되는 것" 표에 줄을 더하거나 늘린다(표의 꼴 — `| 기능 | 근거 |` — 그대로):
  - **새 줄** "실행마다 넘긴 지시문을 비밀값을 가려 파일로 남김(`<실행 로그>.prompt.txt`, 소유자만 읽기) · `iris task logs <id> [--run <run id>] --prompt`로 보기. 작업자 · 검토자 실행(`runAgent`)과 감독 실행(`runSupervisor`) 모두" — 근거 `src/engine/promptlog.ts` `writePromptRecord`, `src/engine/engine.ts`(`writePromptRecord` 부르는 곳 587 · 1285행), `src/cli/main.ts` 670행 근처, 커밋 `cf2b2a5` · `5da7076` · `4ca9d6f`(t_nr7gmtp5) · `c5be4e2`(출력 끝 줄바꿈).
  - **새 줄** "보호 경로 승인을 보호 파일별 내용(blob)으로 기억 — 커밋만 바뀌면 다시 묻지 않음" — 근거 `src/engine/engine.ts` `stageVerify`(760 ~ 793행), `src/engine/git.ts` `blobIds` · `protectedPending`, 커밋 `a69160c` · `43780ca` · `275e0d2`(t_zhvhnqv2).
  - **"나누기" 줄을 늘림**: 끝에 "나누기 지시서만 바뀐 커밋은 검증 명령을 건너뜀(이벤트 `verify.skipped`) · 나눌 때는 지시서 밖 파일을 바꾸지 않음" — 근거에 `src/engine/engine.ts` 795 ~ 801행, `src/engine/prompt.ts` 19 · 32 · 48행, 커밋 `718dffc` · `51b758b`(t_q2hw9f8z) · `2a9d964`(t_ke1dsnve)를 더한다.
  - **"실행마다 토큰 · 걸음 기록 …" 줄을 늘림**: "계정 사용량 표의 7일 칸에 CLI 작업 실행 수" — 근거 `src/core/usage.ts`(`cli_runs.week`), 커밋 `c5be4e2`(t_93174hqz).
- "안 되는 것 · 확인 안 된 것" 표는 고치지 않는다(이번 점검에서 바뀐 줄이 없다).

### 3. 2절 "돌리는 환경" → "명령 (`package.json` scripts 그대로)" 표
- `test` 줄을 `package.json` 15행 그대로 바꾼다: `IRIS_TEST=1 node --disable-warning=ExperimentalWarning --test --test-timeout=180000 --test-concurrency=5 test/*.test.ts`(커밋 `c414948`, t_4zef0v91).
- 표 바로 아래 "실행: …" 문단 앞에 한 줄을 더한다: "작업자는 고친 곳의 시험 파일만 직접 돌리고(예: `node --test test/<이름>.test.ts`) 전체 `npm test`는 끝내기 전에 한 번 돌린다 — 공통 지시문(`docs/tasks/_common.md`)의 시험 줄이 그렇게 이른다(커밋 `c414948`). 글로 이르는 것이고 엔진이 막지는 않는다." 작업자가 먼저 `docs/tasks/_common.md`의 그 줄을 읽고 뜻이 맞는지 확인한다.
- 그 밖의 줄(Node · 의존 패키지 · 환경 변수 표)은 고치지 않는다.

### 4. 4절 "데이터" → "데이터 홈의 짜임" 표
- `logs/<작업 ID>/work-N.log` · `review-N.log` 줄 바로 뒤에 줄을 더한다(꼴: `| 경로 | 무엇 | 만드는 곳 |`):
  - `logs/<작업 ID>/<단계>-N.log.prompt.txt` — 그 실행에 넘긴 지시문을 비밀값으로 보이는 곳을 가려 남긴 기록(소유자만 읽기 `0600`, 가린 곳이 있으면 첫 줄에 그 수). 실행기 종류와 상관없이 엔진이 실행기를 부르기 직전에 쓴다. `iris task logs --prompt`가 이것을 보인다 — `src/engine/promptlog.ts` `writePromptRecord`, `engine.ts` `runAgent` · `runSupervisor`.
  - `logs/<작업 ID>/<단계>-N.log.input.txt` — shell 실행기에 넘기는 가리지 않은 원문(`IRIS_PROMPT_FILE`). 명령이 도는 동안만 있고 끝나면 지운다. 엔진이 강제로 꺼져 남았으면 다시 뜰 때 지운다(11절의 알려진 한계) — `promptlog.ts` `promptInputPath` · `removePromptInput`, `src/engine/runners/shell.ts`, `engine.ts` `recover`.
  - `logs/<작업 ID>/<단계>-N.log.last.txt` — codex 실행기가 마지막 메시지를 쓰는 파일(`-o`). 샌드박스의 쓰기 허용 목록에 들어 있다 — `src/engine/runners/codex.ts` 9 ~ 10행, `engine.ts` 562 · 1274행의 `writable`.
  - 파일 이름의 `<단계>`가 코드에서 정확히 무엇인지(`work` · `review` · `supervise` 등) 작업자가 `runAgent` · `runSupervisor`에서 확인해 맞춘다.
- "이벤트 기록" 표는 이미 `verify.skipped` · `verify.protected_ok`가 있으므로 고치지 않는다.

### 5. 5.1절 "큐 작업"
- 4단계(작업자 실행) 문단: "계정을 고르고 … `runs`에 적고 실행기를 부른다(`runAgent`)." 뒤에 한 문장 — "실행기를 부르기 직전에 비밀값으로 보이는 곳을 가린 지시문을 `<실행 로그>.prompt.txt`로 남긴다(`writePromptRecord`, 4절)."
- 5단계(시스템 검증) 문단: 보호 경로 설명 뒤에 한 문장 — "보호 경로를 본 뒤, 나누기가 자동으로 건 작업(`then_briefs.auto`)이고 바뀐 파일이 모두 이 작업의 지시서(`splitOutcome` = `split`)면 검증 명령을 돌리지 않고 증거(`note`)와 이벤트 `verify.skipped`(`reason: split_briefs`)를 남긴 뒤 리뷰로 간다(`engine.ts` 795 ~ 801행, 커밋 `718dffc` · `51b758b`)." 작업자가 795 ~ 801행 근처를 읽어 "리뷰로 간다"가 맞는지 확인하고 다르면 코드대로.
- "큰 작업 나누기" 문단(475행): 끝에 두 문장 — "나눌 때는 지시서 말고 다른 파일을 바꾸지 않는다. 요청에 지시서를 `docs/tasks/`에 저장하라는 절이 있어도 나눌 때는 저장하지 않고, 검토자도 그것을 결함으로 보지 않는다(`src/engine/prompt.ts` 19 · 32 · 48행, 커밋 `2a9d964`). 지시서만 바뀐 커밋은 검증 명령을 건너뛴다(5단계)." 그리고 `splitOutcome` 설명의 "섞였으면 `mixed`" 뒤에 "(다른 작업 id의 지시서도 '다른 파일'로 센다 — `src/core/order.ts` 25행 주석)"을 더한다.
- 1 · 2 · 3 · 6 · 7 · 8단계와 "작업 순서" · "남은 프로세스" · "계정 한도가 풀릴 때" · "프로젝트 설정이 읽히는 때" · "확인함 → 작업" 문단은 고치지 않는다.

### 6. 8절 "명령 지도"
- "작업 큐" 줄(843행 근처, `iris task list · add · show · diff · logs [-f] [--raw] · …`)의 `logs [-f] [--raw]`를 도움말대로 `logs <id> [--run <run id>] [-f] [--raw] [--prompt]`로 바꾸고(`src/cli/main.ts` 298행), 설명 칸에 "`--prompt`: 그 실행에 넘긴 가린 지시문(`.prompt.txt`)"을 더한다. 줄의 다른 글은 그대로.
- 8절의 다른 줄은 고치지 않는다.

## 하지 않을 것
- **고치는 곳은 `docs/HANDOFF.md`의 머리 줄(3행), 1절, 2절, 4절, 5.1절, 8절 안의 위 목록뿐이다. 그 밖은 한 글자도 바꾸지 않는다.** 특히 "처음 보는 낱말", 3절, 5.2 ~ 5.5절, 6 · 7절, 9절 이후는 그대로 둔다(9 · 10 · 11 · 13 · 14절은 d4가 고친다). 다른 절에서 코드와 다른 곳을 보면 고치지 말고 보고에 적는다.
- `docs/handoff/index.html`, `README.md`, `docs/working-rules.md`, `docs/tasks/_common.md`, 코드 · 시험을 고치지 않는다.
- 본문을 처음부터 다시 쓰지 않는다. 위 줄만 고치고 더한다.
- "운영자"라는 낱말을 새로 쓰지 않는다. `docs/working-rules.md`의 묶음 제목 `### 운영하는 쪽`은 코드(`src/engine/rules.ts` 27행)가 글자 그대로 찾으므로, 이 문서에서 그 제목을 인용할 때도 글자를 바꾸지 않는다.
- 메일 주소 · IP 주소(`127.0.0.1` 말고) · 호스트 이름 · 토큰 · 비밀값 · 사용자 이름이 든 경로(`/Users/…`)를 새로 넣지 않는다. 밖 링크를 더하지 않는다. 운영 중인 `~/.iris`를 읽지 않는다.
- 에이전트의 판단을 사용자 결정으로 적지 않는다. 판단이면 `[에이전트]`를 붙인다.

## 테스트
- 문서 작업이라 "테스트를 먼저 쓰고 실패를 본다"는 해당 없다. 새 시험을 쓰지 않는다. HANDOFF.md를 읽는 저장소 시험은 없다.
- `npm run typecheck`.
- 끝내기 전에 전체 `npm test`를 한 번(1절 테스트 줄의 수를 여기서 얻는다). 시간 초과로 떨어진 파일이 있으면 그 파일만 다시 돌려 결과를 적는다.

## 끝난 상태 (작업자가 스스로 확인)
- `git diff --stat`에 `docs/HANDOFF.md`와 이 지시서 사본(`docs/tasks/d3-handoff-head-1-2-4-5-8.md`)만 있다.
- `git diff -U0 docs/HANDOFF.md | grep '^@@'`의 모든 덩어리가 `## 9. 운영` 줄보다 앞이고, `## 3.` ~ `## 4.` 사이(3절)와 `### 5.2` ~ `## 8.` 사이(5.2 ~ 7절)에 덩어리가 없다.
- `grep -c "test-timeout=60000" docs/HANDOFF.md` = 0 (전 1), `grep -c "test-timeout=180000 --test-concurrency=5" docs/HANDOFF.md` = 1.
- `grep -c "/Users/" docs/HANDOFF.md` = 1 (전 2 — 남은 1은 9절, d4가 고친다).
- `grep -c "prompt.txt" docs/HANDOFF.md` ≥ 3 (전 0), `grep -c "input.txt" docs/HANDOFF.md` ≥ 2, `grep -c "last.txt" docs/HANDOFF.md` = 1.
- `grep -c "\[--prompt\]" docs/HANDOFF.md` = 2 (전 1 — `doctor --live`와 `task logs`).
- `grep -c "697개" docs/HANDOFF.md` = 0.
- 더한 줄에 "운영자"가 없다: `git diff docs/HANDOFF.md | grep '^+' | grep -c 운영자` = 0.
- `grep -c "https\?://" docs/HANDOFF.md`가 고치기 전과 같다.

## 보고에 적을 것
- 절별로 고치거나 더한 줄(행), 위 grep 전후 값.
- 전체 `npm test`의 통과 · 건너뜀 · 실패 수와 걸린 시간, `npm run typecheck` 결과.
- 지시서와 코드가 다른 곳(이름 · 행 번호 · 동작)과 코드대로 적은 것.
- 이 절들 밖에서 본 어긋남(고치지 않음) — d4 · d5가 참고한다.
