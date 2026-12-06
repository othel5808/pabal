# [스킬 자동 정리 1/4] 코어 — 스킬의 출처 · 쓰임 기록
touches: src/core/db.ts, src/core/skill-records.ts, src/core/effects.ts, src/core/usage.ts, src/agent/skills.ts, src/agent/loop.ts, src/agent/cli-turn.ts, src/skills/hub.ts, test/skill-records*.test.ts

원래 작업 t_gmhxqadr(스킬 자동 정리)를 나눈 첫째 단계다. 범위 1번(출처)과 2번(쓰임 기록)의 바탕을 만든다. 뒤 단계가 이 기록을 읽어 단계를 판정한다.

## 원래 요청 전문 (작업 t_gmhxqadr, 그대로)

> # [기능] 스킬 자동 정리 — 에이전트가 만든 스킬을 쓰임에 따라 묵힘 · 보관으로 옮기기, 고정, 되살리기
>
> 에이전트가 스스로 만든 스킬이 쌓이기만 하고 정리되지 않는다. 오래 쓰이지 않은 것을 자동으로 뒤로 물리고(지우지는 않는다), 무엇을 왜 옮겼는지 보이게 한다.
>
> ## 사용자가 한 말 (그대로)
> - (2026-12-06) "헤르메스와 비교에서 없는게 꽤 많은데 이것들은 왜 진행 안한거지 알수 있어? 그리고 그중에 우선순위로 반영할만한게 뭐가있는지도."
> - (에이전트가 "큰 것" 다섯 — TUI · 훅 · 들어오는 웹훅 · 스킬 자동 정리 · 다른 CLI 대화 가져오기 — 가운데 무엇을 만들지 묻자, 2026-12-07) "스킬 자동정리와 들어오는 웹훅"
>
> 사용자가 정한 것은 "스킬 자동 정리와 들어오는 웹훅을 만든다"까지다. 아래 범위 · 기본값은 지시서를 쓴 쪽(에이전트)이 정한 것이다.
>
> ## 받은 자료
> - `docs/hermes-compare.md`의 "Curator(스킬 자동 정리)" 줄, 명령 표의 `hermes curator` · `/curator` 줄(모두 Iris "없음").
> - `docs/tasks/hermes-inventory-v0.23.6.md`의 "Curator(스킬 자동 정리)" · "스킬 보호 · 되돌리기(pin · lock · 백업 · 원장)" 줄, 명령 표의 `hermes curator` 줄.
> - Iris 지금(다시 확인할 것): 스킬 읽기는 `src/agent/skills.ts`, 마켓 · 설치 전 검사는 `src/skills/`, 명령은 `iris skill list · search · inspect · install · update · audit · rm`. 스킬이 어디서 왔는지(에이전트가 만든 것 · 마켓에서 받은 것 · 사용자가 넣은 것)와 언제 쓰였는지를 지금 기록하는지 먼저 조사한다.
>
> ## 지시서를 쓴 쪽(에이전트)이 정한 범위 — 사용자 결정이 아니다
> 1. **대상.** 에이전트가 만든 스킬만. 마켓에서 설치한 스킬 · 사용자가 직접 넣은 스킬은 건드리지 않는다. 출처를 가릴 기록이 없으면 그 기록부터 만든다(이미 있는 스킬을 어느 쪽으로 볼지는 조사해 정하고 — 모르면 "대상 아님"으로 — 보고 첫머리에 적는다).
> 2. **쓰임 기록.** 스킬 본문이 실제로 불려 쓰인 때와 횟수를 남긴다(대화 · 큐 작업 모두).
> 3. **단계.** 쓰는 중 → 묵힘 → 보관. 마지막으로 쓰인 뒤(한 번도 안 쓰였으면 만든 뒤) 14일이 지나면 묵힘, 30일이 지나면 보관(날수는 설정으로 바꿀 수 있게). 묵힘은 표시만 하고 그대로 쓸 수 있다. 보관은 프롬프트의 스킬 목록에서 빠지고 따로 둔 곳으로 옮긴다. **지우지 않는다.** 묵힘 · 보관인 스킬이 다시 쓰이거나 사용자가 되살리면 쓰는 중으로 돌아온다.
> 4. **고정.** 사용자가 고정한 스킬은 옮기지 않는다.
> 5. **언제 도나.** `iris serve` 안에서 주기적으로(기본 7일마다, 돌고 있는 실행이 없을 때) 한 번, 그리고 사람이 부르는 명령으로. 미리 보기(옮기지 않고 무엇이 옮겨질지만)를 둔다.
> 6. **보이게.** 돌 때마다 무엇을 어느 단계로 왜(마지막으로 쓰인 날 · 지난 날수) 옮겼는지 보고를 남기고 사건 기록에도 남긴다. `iris skill list`와 웹의 스킬 화면에 단계 · 고정 · 마지막으로 쓰인 때를 보인다.
> 7. **명령 · 설정(이름은 정한다).** 상태 보기, 지금 돌리기(미리 보기 포함), 고정 · 고정 풀기, 보관 · 되살리기, 보관된 것 목록, 켜고 끄기와 날수. 기본은 켜짐으로 하되(사용자가 고른 기능이 "자동" 정리이므로 — 에이전트 판단), 이 기본값을 보고 첫머리에 적는다.
> 8. **누가 바꾸나.** 켜고 끄기 · 날수 · 고정 · 보관 · 되살리기는 사용자의 CLI · 웹에서만. 에이전트 이름표(`--as agent`) · 대화 도구 · 큐 작업자에게는 이 길을 만들지 않는다.
>
> ## 하지 않을 것 (Hermes에는 있으나 이번에 빼는 것 — 보고에 그대로 적는다)
> - 비슷한 스킬을 모델로 합치기(통합), 통합 전 묶음 스냅숏과 되돌리기, 변경 원장과 한 건 되돌리기.
> - 잠금(lock — 에이전트의 모든 변경을 막기).
> - 보관된 스킬을 기한이 지나면 지우기.
> - 기본으로 딸려 온 스킬 · 마켓 스킬의 보관.
>
> ## 지킬 것
> - 먼저 조사하고(지금 코드가 어떻게 되어 있는지), 일이 크면 한 가지씩 나눈다(코어 → CLI → 웹 · 문서 순).
> - Hermes 쪽 사실은 `docs/tasks/hermes-inventory-v0.23.6.md`와 `docs/hermes-compare.md`에 적힌 것만 쓴다. Hermes 저장소 · `~/.hermes`를 읽지 않고, 목록에 없는 Hermes 동작을 기억으로 보태지 않는다. Hermes와 똑같이 만드는 것이 목표가 아니다 — Iris의 짜임에 맞는 가장 단순한 모양으로.
> - 지금 있는 스킬의 설치 · 검사 · 읽기 동작과 저장 꼴은 깨지 않는다(옮김이 필요하면 DB 구조 버전을 올리고 옛 데이터가 그대로 읽히는지 시험한다). 운영 데이터 홈의 스킬을 시험에 쓰지 않는다.
> - 문서: README의 기능 · 명령 표, `docs/hermes-compare.md`의 해당 줄(표시와 "다른 점", 요약 표의 수)을 고친다. 그 내용을 옮겨 둔 파생 문서(인수인계 페이지의 탭 · 명세)는 저장소의 방법과 시험이 요구하는 만큼만 맞춘다. `docs/working-rules.md` · `docs/tasks/_common.md`는 건드리지 않는다.
>
> ## 끝난 상태의 기준
> - `npm run typecheck`, `npm test`, `npm run build:web`(웹을 고쳤으면 `astryx doctor`도) 통과.
> - 임시 데이터 홈(`IRIS_HOME=<임시 폴더>`, 4747이 아닌 포트)에서 실제로 써 본 범위와 써 보지 못한 범위를 보고에 적는다.
> - 지시서와 다르게 한 것, 정한 기본값과 그 까닭을 보고 첫머리에 적는다.

사용자가 정한 것: "스킬 자동 정리와 들어오는 웹훅을 만든다"까지다(위 범위 · 기본값은 에이전트가 정한 것). 이 작업은 그 가운데 스킬 자동 정리만이다.

## 나눈 단계 (원래 작업 t_gmhxqadr)
1. 코어 ① — 스킬의 출처 · 쓰임 기록(DB 표, 옛 데이터 옮김)
2. 코어 ② — 정리 판정 · 보관 · 되살리기 · 고정 · 설정 · 보고와 사건
3. CLI · 주기 실행 — `iris skill curate …` 명령, `iris skill list` 표시, `iris serve` 안의 주기 실행
4. 웹 · 서버 API · 문서 — 스킬 화면, API, README · `docs/hermes-compare.md` · 파생 문서

## 이 단계가 맡는 범위
조사해 둔 지금 상태(다시 확인할 것):
- 출처: 마켓 스킬은 스킬 폴더의 `.iris-source.json`과 잠금 기록(`src/skills/hub.ts`의 `readLock`)으로 알 수 있다. 에이전트가 `save_skill`로 만든 스킬은 확인함 승인 때 `approvePendingSkill`(`src/agent/skills.ts`)로 `<홈>/skills/<이름>`에 옮겨지고 사건 `skill.saved`(`src/core/effects.ts`)가 남는다 — 그 밖에 출처 기록은 없다. 사용자가 손으로 넣은 스킬은 아무 기록이 없다.
- 쓰임: native 대화의 `load_skill`은 `tool_calls` 표에 `tool='load_skill'`, `detail=<이름>`으로 남고 `skillUsage`(`src/core/usage.ts`)가 집계한다. 하네스가 본문을 바로 붙이는 길(`src/agent/loop.ts` 926줄 부근)과 CLI 실행기 대화(`src/agent/cli-turn.ts` 521줄 — 파일 위치만 알려 주고 CLI가 파일을 직접 읽는다), 큐 작업자(`src/engine/` — 샌드박스가 `skills/` 읽기를 허락할 뿐)는 기록이 없다.

할 일:
1. **기록 표.** DB 마이그레이션을 맨 끝에 더해(기존 것은 고치지 않는다) 스킬마다 한 줄을 두는 표를 만든다(예: `skill_records(name PK, origin 'agent'|'market'|'user'|'unknown', created_at, last_used_at, use_count, pinned, stage, stage_at, archived_dir)` — 단계 · 고정 칸은 2단계가 쓰지만 표는 여기서 한 번에 만든다). 이름 · 모양은 지금 짜임에 맞춰 정한다. 새 모듈(예: `src/core/skill-records.ts`)에 읽기 · 쓰기 함수를 둔다.
2. **출처 남기기.** `skill_proposal` 승인(`src/core/effects.ts`) 때 `origin='agent'`, `created_at=승인 시각`으로 남긴다. 마켓 설치(`src/skills/hub.ts`의 설치)는 `origin='market'`. 같은 이름을 에이전트가 고쳐 쓴 경우의 규칙을 정한다(이미 market/user이면 바꾸지 않기를 권한다).
3. **이미 있는 스킬.** 마이그레이션(또는 첫 읽기) 때 채운다: 사건 `skill.saved`에 이름이 있으면 `agent`(만든 때 = 그 사건 시각), `.iris-source.json`/잠금 기록이 있으면 `market`, 둘 다 없으면 `unknown`(= 정리 대상 아님). 판단 근거를 보고 첫머리에 적는다. 기존 `tool_calls`의 `load_skill` 기록으로 `last_used_at` · `use_count`를 채운다.
4. **쓰임 기록.** 본문이 실제로 모델에게 간 곳마다 한 함수(예: `noteSkillUsed(db, name, at)`)를 부른다: native `load_skill` 성공, 하네스가 본문을 붙이는 길. CLI 실행기 대화 · 큐 작업자는 Iris가 파일 읽기를 볼 수 없으면 억지로 길을 만들지 말고(W-03) "기록되지 않는 곳"으로 보고에 적는다 — 그 대신 매칭 안내를 했다는 것을 쓰임으로 볼지는 보지 않는 쪽을 권한다(본문이 읽혔는지 모른다). 프로젝트 스킬(`<프로젝트>/.iris/skills`)은 출처 기록 대상이 아니다(전역 `<홈>/skills`만).
5. 기존 `skillUsage`와 그것을 쓰는 화면 · 명령(`src/cli/extra.ts`, `src/server/server.ts`)의 결과는 바꾸지 않는다.

## 하지 않을 것 (다른 단계의 몫)
- 단계 판정 · 보관 · 되살리기 · 고정 · 설정은 2단계. CLI 명령 · 주기 실행은 3단계. 웹 · API · 문서는 4단계.
- 스킬 파일의 저장 꼴(`SKILL.md`, `.iris-source.json`, `.pending`)과 설치 · 검사 · 읽기 동작은 바꾸지 않는다. `src/engine/`은 고치지 않는다.
- 에이전트 · 대화 도구가 출처를 바꾸는 길을 만들지 않는다.

## 먼저 읽을 것
`src/agent/skills.ts`, `src/core/effects.ts`의 `skill_proposal`, `src/skills/hub.ts`(설치 · `readLock` · `removeSkill`), `src/core/usage.ts`의 `skillUsage` · `recordToolCall`, `src/agent/loop.ts`의 `load_skill` 처리, `src/core/db.ts`의 마이그레이션 목록, `src/core/backup.ts`(백업 · 복원이 DB와 `skills/`를 함께 다룬다 — 새 표가 따라가는지 확인).

## 테스트 (먼저 쓰고 실패를 본다)
- 새 `test/skill-records.test.ts`: 승인으로 agent 기록, 마켓 설치로 market 기록(밖으로 접속하지 않게 기존 hub 시험의 가짜 출처 방식을 따른다), 옛 DB(새 표 없음 + `skill.saved` 사건 + `load_skill` 호출 기록)를 올렸을 때 agent/market/unknown과 쓰임 수가 맞게 채워지고 옛 데이터가 그대로 읽힘, `load_skill` 성공 · 실패에서 쓰임 수가 성공만 늘어남.
- 임시 홈만 쓴다. 운영 `~/.iris`의 스킬을 쓰지 않는다.
