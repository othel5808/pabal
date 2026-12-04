# [문서] 인수인계 문서 본문 갱신 ①: 머리 · 1절 · 4절 데이터 · 8절 명령 지도

## 왜 (2026-12-04)
인수인계 문서 본문(`docs/HANDOFF.md`, 그리고 같은 내용을 담은 `docs/handoff/index.html`의 "인수인계 문서" 탭)은 커밋 `878d923`(2026-12-03) 기준으로 쓰였다. 그 뒤 `planner-next`에 70여 커밋이 반영돼 본문과 코드가 달라졌다. 본문 갱신은 크기 때문에 **둘로 나눈다** [에이전트]. 이 작업(①)은 머리 줄 · 1절 · 4절 · 8절만 고친다. 5절 큰 흐름과 11절은 바로 뒤 작업(②, `docs/tasks/h5-handoff-body-flows.md`)이 고친다.

이 작업은 **문서를 쓰는 작업**이다. 고치는 파일은 `docs/HANDOFF.md`와 `docs/handoff/index.html` 둘(과 이 지시서 사본)이다. **두 파일에 같은 내용**을 적는다(HTML 쪽은 그 파일의 기존 꼴 — 표는 `<div class="table"><table>…`, 코드는 `<code>` — 을 따른다).

이 지시서에서 **에이전트**는 사용자를 대신해 CLI로 Iris를 부리는 AI 세션이다. Iris 안의 대화 에이전트, 큐의 작업자 · 검토자와 다르다(2026-12-04 사용자가 "운영자" 대신 이 낱말로 부르기로 정함 — `docs/tasks/x26-rename-operator-in-code.md`).

## 먼저 읽을 것
- `docs/HANDOFF.md` 머리 줄 · 1절 · 4절 · 8절, 그리고 `docs/handoff/index.html`에서 같은 부분(`<section class="tab-panel"` 가운데 첫째 탭 안의 `id="at-a-glance"`, `id="data"`, `id="commands"`).
- `git log --oneline 878d923..HEAD`와 `docs/tasks/`의 지시서들(이 범위에 반영된 작업: login-*, chat-*, 11-uses, r11-r18-chat, x5 ~ x22, x26, 반영돼 있으면 x23 · x24).
- 코드: `src/cli/main.ts`(`main()`의 디스패치, 도움말 문자열, `taskCmd` · 설정 · 계정 · 사용량 명령), `src/cli/extra.ts`, `src/core/db.ts`의 `MIGRATIONS`(878d923 뒤에 더해진 항목), `src/core/settings.ts`(`Settings` · `DEFAULTS`), `src/core/config.ts`(프로젝트 설정: `split` · `rules_file` · `common_brief` 등).

## 고칠 것
### 1. 머리 줄과 1절 "한눈에"
- 기준 커밋을 `git rev-parse --short HEAD`와 그 커밋 시각으로, 쓴 날을 2026-12-04로. "14절은 2026-12-03에 더함"은 그대로 둔다. 머리 줄에 "5절 · 11절은 뒤 작업(②)이 갱신한다"를 이 작업에서 적고, ②가 지운다(②의 지시서에 적혀 있다).
- 테스트 수: `npm test`를 **한 번** 돌린 결과(통과 · 건너뜀 · 실패 수)로 바꾼다. `npm run typecheck` 결과도.
- "안 되는 것 · 확인 안 된 것" 표: 878d923 뒤에 반영돼 사실이 바뀐 줄만 고친다(예: "Microsoft(10단계) · 활용(11단계: 아침 요약 등) 없음" — 11 활용이 반영됐으면 그 부분, "진행 중: 로그인으로 연결 계정 추가, 대화 안에서 설정 바꾸기" — 반영됐으면 "반영됨"으로). 코드 · 커밋으로 확인한 것만.
- "지금 되는 것"에 878d923 뒤에 생긴 큰 기능이 빠졌으면 한 줄씩 더한다(근거 파일 · 커밋을 단다).

### 2. 4절 "데이터"
- "DB 테이블 전부" 표: 878d923 뒤 `MIGRATIONS`에 더해진 표와 칸을 모두 더한다(예: `task_deps`, `briefs`, `calendar_conflicts`, `mail_todo_suggestions`, `account_cli_limits`, 실행 기록의 토큰 · 걸음 칸 등 — 이름은 코드에서 확인하고 코드대로 적는다). 표마다 무엇을 담는지 한 줄, 만드는 곳(파일 · 함수).
- `account_limits`(API 공급자가 알려 준 남은 한도)와 `account_cli_limits`(Claude CLI가 실행 중에 알려 준 5시간 · 7일 창 사용률)가 다른 표임을 적는다(`src/core/db.ts`의 주석).
- "이벤트 기록"에 878d923 뒤 생긴 이벤트 종류 가운데 운영에 쓰이는 것(예: `run.leftover`, `run.long`, `turn.split_nudge`, `lesson.guard_waiting`, `inbox.stale`)을 코드에서 확인해 더한다. 다 찾지 못했으면 찾은 것만 적고 "전부가 아님"을 적는다.

### 3. 8절 "명령 지도"
- 878d923 뒤에 생기거나 바뀐 명령 · 옵션을 지금 표의 꼴로 더한다. 적어도 다음을 코드에서 확인해 적는다(이름 · 뜻이 다르면 코드대로):
  - `iris usage --accounts`(계정별 실행 사용량 · 실제 사용률), `iris account usage`, 계정 설정 `--usage-window-usd`.
  - `--as <user|agent>`와 환경 변수 `IRIS_ACTOR`(어느 명령들이 받는지 — `task say`, `task retry --note`, `inbox resolve … --note` 등).
  - `iris settings`의 새 옵션(예: `--verify-parallel`, `--split-nudge-steps`, `--guard-min-tasks` 등 — `main.ts`의 `iris settings`가 받는 것 전부를 지금 표와 견줘 빠진 것).
  - 프로젝트 설정 `split`(`off|auto`) · `rules_file` · `common_brief`, `iris task add --no-split` · `--no-common` · `--after`.
  - `iris task advice`, `iris doctor --live`, `iris lesson list · show`의 가드 후보 표시, 그 밖에 이 범위에 생긴 명령(로그인으로 계정 추가, 대화 설정 등 — `main()` 디스패치와 도움말에서 찾는다).
- 줄마다 "구현" 칸에 파일 · 함수.

## 지킬 것
- 적는 것은 코드 · 커밋 · 저장소 문서에서 **직접 확인한 것뿐**이다. 확인하지 못했으면 "확인 못 함"이라고 적는다. 지시서에 적힌 이름이 코드와 다르면 코드대로 적고 보고에 남긴다.
- 고치는 곳은 두 파일의 머리 줄 · 1절 · 4절 · 8절뿐이다. **14절은 고치지 않는다**(승인을 기다리는 다른 작업이 고친다). 5절 · 11절은 뒤 작업(②)이 고친다. 그 밖의 절에서 코드와 달라진 곳을 보면 고치지 말고 보고에 적는다.
- `docs/handoff/index.html`에서는 "인수인계 문서" 탭 안만 고친다. "문제와 개선" · "Claude Code 하네스" 탭, 탭 틀, `<style>`, 스크립트는 글자 하나 바꾸지 않는다.
- **"운영자"라는 낱말을 새로 쓰지 않는다.** 새 글은 "에이전트"(뜻은 위)로 쓴다. 기존 글의 "운영자"는 그대로 둔다(다른 작업이 바꾼다).
- 에이전트의 판단은 `[에이전트]`로 표시하고 사용자 결정으로 적지 않는다.
- 비밀값 · 토큰 · 메일 주소 · IP · 호스트 이름 · 사용자 이름이 든 경로(`/Users/…`)를 새로 적지 않는다. 밖 주소(링크)를 더하지 않는다. 운영 중인 `~/.iris`는 읽지 않는다. 모델 이름을 새로 적지 않는다.

## 하지 않을 것
- 코드 · 테스트를 고치지 않는다. `docs/working-rules.md`, `docs/tasks/_common.md`, README를 고치지 않는다.
- 본문을 처음부터 다시 쓰지 않는다. 달라진 줄만 고치고 더한다.

## 확인
- `git diff --stat`에 두 문서와 이 지시서 사본만 있다.
- 두 파일의 바뀐 내용이 같다: 이 작업이 더한 표 줄의 수를 절마다 두 파일에서 세어 보고에 적는다(같아야 한다).
- `docs/handoff/index.html`의 바뀐 줄이 모두 첫째 탭 안, 14절(`id="working-rules"`) 앞이다. `docs/HANDOFF.md`의 바뀐 줄이 모두 `## 14.` 앞이다.
- diff의 더한 줄에 "운영자"가 없다. `grep -n "https\?://"` 결과가 두 파일 모두 작업 전과 같다.
- 페이지를 실제 브라우저로 열어 본다(이 환경에 Playwright와 Chromium이 있으면 그것으로, 없으면 못 했다고 적는다): 첫 탭의 목차 링크 `#data` · `#commands`가 그대로 되고, 새 표가 깨지지 않고, 콘솔 오류가 없다.
- 보고에: 절별로 더하거나 고친 줄, 코드에서 확인한 것과 확인 못 한 것, 지시서와 코드가 다른 곳, 다른 절에서 본 어긋남(고치지 않음), 지시와 다르게 한 것(없어야 한다).
