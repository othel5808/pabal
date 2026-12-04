# [문서] 인수인계 페이지(index.html)의 "인수인계 문서" 탭을 갱신된 HANDOFF.md와 같게 맞추기

## 왜 (2026-12-04)
사용자가 "전체 내용을 확인하고 개선점을 찾아보자, 인수인계 문서 아티팩트에 업데이트해서"라고 했다. 에이전트가 점검 넷을 돌렸고, 문서를 지금 상태에 맞추는 일을 여섯 작업(d1 ~ d6)으로 나눴다 [에이전트]. 이 작업은 d5다. 앞 작업 d3 · d4가 `docs/HANDOFF.md`를 고쳤다. `docs/handoff/index.html`의 첫째 탭("인수인계 문서")은 HANDOFF.md와 같은 내용을 HTML로 담은 것이라(게시되는 페이지), **d3 · d4가 반영된 HANDOFF.md를 읽고 그와 같게** 맞춘다. 둘째 탭("문제와 개선")은 뒤 작업 d6이 고친다.

이 지시서에서 **에이전트**는 사용자를 대신해 CLI로 Iris를 부리는 AI 세션이다(큐의 작업자 · 검토자, Iris 안의 대화 에이전트와 다르다).

## 먼저 읽을 것
- d3 · d4가 바꾼 것: `git diff c5be4e2..HEAD -- docs/HANDOFF.md`(`c5be4e2`는 이 묶음을 시작하기 전의 `planner-next`). 다른 작업의 변경이 섞여 있으면 그것도 옮기되 보고에 적는다. `docs/tasks/d3-handoff-head-1-2-4-5-8.md` · `d4-handoff-9-14.md`(무엇을 왜 바꿨는지). d3 · d4 가운데 반영되지 않은 것이 있으면 멈추고 보고한다.
- `docs/handoff/index.html`의 첫째 탭: `<section class="tab-panel" aria-label="인수인계 문서">`부터 다음 `<section class="tab-panel" id="issues"`의 앞까지(지금 76 ~ 360행 근처). 절 제목은 `<h2 id="…">`(`at-a-glance` · `run-env` · `data` · `flows` · `commands` · `operations` · `workflow` · `known-issues` · `doc-code-diff` · `working-rules`), 5.1은 `id="flow-queue"`. 표는 `<div class="table"><table>…</table></div>`, 코드는 `<code>`, 글 속 따옴표는 `&quot;`. 이 꼴을 그대로 따른다.

## 고칠 것 — 탭 안의 절별 목록
아래는 d3 · d4 지시서대로라면 달라져야 할 곳이다. **실제로 HANDOFF.md에서 바뀐 글을 기준으로** 같은 자리에 같은 글을 넣는다(지시서 목록과 실제 diff가 다르면 diff를 따르고 보고에 적는다).

1. **머리 줄**(`<h1>` 아래 `<blockquote>`의 첫 `<p>`, 105행 근처): HANDOFF.md 3행과 같은 글로.
   - 그 `<blockquote>` 안 끝에 `<p>` 하나를 더한다(HANDOFF.md에는 넣지 않는다 — 페이지에만 있는 안내다): "이 페이지의 탭은 따로 갱신된다. 탭마다 머리 줄의 기준 커밋을 본다('문제와 개선' 탭은 그 탭 머리 줄, 'Claude Code 하네스' 탭은 그 탭 머리 줄)."
2. **1절**(`id="at-a-glance"`): 저장소 줄의 사용자 이름이 든 경로 → `~/github/iris`(HANDOFF.md와 같게), 기준 커밋 줄, 테스트 줄, "지금 되는 것" 표의 새 줄 둘과 늘린 줄 둘.
3. **2절**(`id="run-env"`): "명령" 표의 `test` 줄(`--test-timeout=180000 --test-concurrency=5`), 표 아래 새 문장(작업자는 고친 곳 시험만, 전체는 끝에 한 번).
4. **4절**(`id="data"`):
   - "데이터 홈의 짜임" 표의 새 줄 셋(`.prompt.txt` · `.input.txt` · `.last.txt`).
   - "이벤트 기록" 표의 `verify.waiting` · `verify.retry` · `verify.flaky` 줄: HANDOFF.md에는 `· verify.skipped`와 "나누기 지시서만 바뀐 커밋이라 검증 명령을 건너뜀(`reason: split_briefs`, 증거 `note`)"과 근거 `stageVerify`가 있는데 페이지에는 없다(커밋 `718dffc`가 HANDOFF.md만 고쳤다). HANDOFF.md 444행 근처 그 줄과 같게 맞춘다. 이것은 d3 · d4가 아니라 그 전부터 있던 차이다.
5. **5.1절**(`id="flow-queue"`): 4단계의 지시문 기록 문장, 5단계의 검증 건너뜀 문장, "큰 작업 나누기" 문단 끝 두 문장과 `mixed` 뒤의 괄호.
6. **8절**(`id="commands"`): "작업 큐" 줄의 `logs <id> [--run <run id>] [-f] [--raw] [--prompt]`와 설명.
7. **9절**(`id="operations"`): 저장소 줄의 사용자 이름이 든 경로 → `~/github/iris`, 큐 프로젝트 줄(검토자 둘 다 Codex 등), 새 줄 둘(운영 서버가 도는 코드 · 전역 설정), "코드에서 확인되는 부분"의 새 줄(`iris status` 버전), "순서" 3번의 `[--prompt]`.
8. **10절**(`id="workflow"`): 브랜치 목록의 새 줄, "문서" 표의 `docs/tasks/*.md` · `_common.md` 줄, "새 작업을 올리는 법" 끝 문단의 공통 지시문 문장.
9. **11절**(`id="known-issues"`): 머리 문단의 기준 커밋, "운영 쪽 설정 문제" 줄, "멈춤 감독" 줄, 표 끝의 새 줄(d4가 넣은 만큼). 이 탭의 11절 머리 문단은 "이 페이지의 '문제와 개선' 탭"이라고 적혀 있다 — 이 표현은 그대로 둔다(HANDOFF.md의 "인수인계 페이지(`docs/handoff/index.html`)의 '문제와 개선' 탭"과 뜻이 같다).
10. **13절**(`id="doc-code-diff"`): README 줄 둘(지웠거나 숫자를 고친 대로).
11. **14절**(`id="working-rules"`): "기준 — 에이전트 쪽" 아래 새 줄(`### 운영하는 쪽` 주의), "개선 후보" · "반영된 것" 목록, "지금 적용되는 방식"의 작업자 줄.

## 하지 않을 것
- **고치는 곳은 `docs/handoff/index.html`의 첫째 탭("인수인계 문서") 안의 위 목록뿐이다. 그 밖은 한 글자도 바꾸지 않는다.** "문제와 개선" 탭(`id="issues"`), "Claude Code 하네스" 탭(`id="claude-code"`), 탭 틀(`<input class="tab-radio">` 줄들 · `.tabbar`), `<head>` · `<style>` · 주석, 목차(`<nav>`), 스크립트는 건드리지 않는다.
- 파일이 크다(약 368KB). **파일 전체를 다시 쓰지 않는다.** 바꿀 줄만 찾아 고친다(편집 도구의 문자열 바꾸기). 한 줄이 아주 긴 표(`<tbody>` 전체가 한 줄)도 그 안의 `<tr>…</tr>` 하나만 바꾼다.
- `docs/HANDOFF.md`, `README.md`, `docs/working-rules.md`, 코드 · 시험을 고치지 않는다. HANDOFF.md에 없는 내용을 페이지에 보태지 않는다(위 1의 안내 한 줄만 예외).
- "운영자"라는 낱말을 새로 쓰지 않는다. `### 운영하는 쪽`은 인용할 때 글자 그대로 둔다.
- 메일 주소 · IP 주소(`127.0.0.1` 말고) · 호스트 이름 · 토큰 · 비밀값 · 사용자 이름이 든 경로(`/Users/…`)를 새로 넣지 않는다. 밖 링크를 더하지 않는다. 운영 중인 `~/.iris`를 읽지 않는다.
- 에이전트의 판단을 사용자 결정으로 적지 않는다.

## 테스트
- 문서 작업이라 "테스트를 먼저 쓰고 실패를 본다"는 해당 없다. 새 시험을 쓰지 않는다. 페이지를 읽는 저장소 시험은 없다.
- `npm run typecheck`.
- 끝내기 전에 전체 `npm test`를 한 번. 시간 초과로 떨어진 파일이 있으면 그 파일만 다시 돌려 결과를 적는다.

## 끝난 상태 (작업자가 스스로 확인)
- `git diff --stat`에 `docs/handoff/index.html`과 이 지시서 사본(`docs/tasks/d5-handoff-page-body.md`)만 있다.
- 바뀐 줄이 모두 첫째 탭 안이다: `git diff -U0 docs/handoff/index.html | grep '^@@'`의 덩어리가 모두 `<section class="tab-panel" id="issues"` 줄보다 앞, `<section class="tab-panel" aria-label="인수인계 문서">` 줄보다 뒤다.
- `grep -c "/Users/" docs/handoff/index.html` = 0 (전 2).
- `grep -c "verify.skipped" docs/handoff/index.html` ≥ 2 (전 0 — 4절 이벤트 표 · 5.1절).
- `grep -c "test-timeout=60000" docs/handoff/index.html` = 0, `grep -c "검토자 agy" docs/handoff/index.html` = 0, `grep -c "붙이는 도구는 이 저장소에 없다" docs/handoff/index.html` = 0, `grep -c "운영 중인 프로젝트에 설정됐는지는 확인 못 함" docs/handoff/index.html` = 0, `grep -c "697개" docs/handoff/index.html` = 0.
- 표가 깨지지 않았다: `grep -o "<tr>" docs/handoff/index.html | wc -l`과 `grep -o "</tr>" … | wc -l`이 서로 같다(고치기 전 798 · 798).
- 내용이 HANDOFF.md와 같다: 첫째 탭을 태그를 벗겨 글로 뽑고(`&quot;` 등은 되돌림), `git diff c5be4e2..HEAD -- docs/HANDOFF.md`에서 더해진 줄(`+`로 시작, 마크다운 표시 `|` · `` ` `` · `**` · `#`를 벗긴 것)이 그 글 안에 있는지 하나씩 본다. 찾지 못한 줄의 수를 보고에 적는다(0이어야 한다. 0이 아니면 그 줄과 까닭).
- 더한 줄에 "운영자"가 없다: `git diff docs/handoff/index.html | grep '^+' | grep -c 운영자` = 0.
- `grep -c "https\?://" docs/handoff/index.html`이 고치기 전과 같다.
- 페이지를 브라우저로 열어 볼 수 있으면(이 환경에 Playwright와 Chromium이 있으면) 첫째 탭의 목차 링크 `#data` · `#operations` · `#working-rules`가 되고 콘솔 오류가 없는지 본다. 못 했으면 못 했다고 적는다.

## 보고에 적을 것
- 절별로 고친 곳, 위 grep 전후 값, `<tr>` · `</tr>` 수, HANDOFF.md와 견준 결과(찾지 못한 줄 수).
- d3 · d4 지시서 목록과 실제 HANDOFF.md diff가 다른 곳.
- `npm run typecheck` · `npm test` 결과 수, 브라우저로 본 결과.
- 첫째 탭에서 본, 고치지 않은 어긋남.
