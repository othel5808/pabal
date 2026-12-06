# [스킬 자동 정리 1/4] 코어 — 스킬의 출처 · 쓰임 기록
touches: src/core/db.ts, src/core/skill-records.ts, src/core/effects.ts, src/core/usage.ts, src/agent/skills.ts, src/agent/loop.ts, src/agent/cli-turn.ts, src/agent/cli-approve.ts, src/engine/engine.ts, src/skills/hub.ts, test/skill-records*.test.ts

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
- 그러나 Iris는 CLI가 쓴 도구를 **이미 받아 보고 있다**(새 통로가 필요 없다): CLI 실행기 대화는 실행기 출력의 도구 호출 · 결과를 읽어 대화 기록에 남긴다(`src/agent/cli-turn.ts` 281 · 298줄의 Claude Code `tool_use`/`tool_result`, 356줄 부근의 Codex `command_execution`, ACP 도구 호출은 `src/agent/cli-approve.ts`의 `classifyAcpTool` · `decideCliTool`). 큐 작업자는 출력이 실행 로그 파일에 남고, 엔진이 실행 끝에 그 로그를 읽어 명령을 센다(`src/engine/engine.ts`의 `noteFullTestRepeat` → `src/engine/fulltest.ts`의 `logCommands` — Claude Code `Bash`, Codex `command_execution`, Antigravity 도구 단계, native `⏺ $` 줄). native 작업자는 `runTurn`(`src/agent/loop.ts`)을 거치므로 `load_skill` 길로 잡힌다.

할 일:
1. **기록 표.** DB 마이그레이션을 맨 끝에 더해(기존 것은 고치지 않는다) 스킬마다 한 줄을 두는 표를 만든다(예: `skill_records(name PK, origin 'agent'|'market'|'user'|'unknown', created_at, content_hash, last_used_at, use_count, pinned, stage, stage_at, archived_dir)` — 단계 · 고정 칸은 2단계가 쓰지만 표는 여기서 한 번에 만든다). 이름 · 모양은 지금 짜임에 맞춰 정한다. 새 모듈(예: `src/core/skill-records.ts`)에 읽기 · 쓰기 함수를 둔다.
2. **출처 남기기 — 지금 폴더의 파일과 묶는다.** 이름만으로 출처를 정하지 않는다(에이전트 스킬을 지우고 같은 이름으로 사용자 · 마켓 스킬을 넣으면 이름만 같은 다른 스킬이 된다).
   - `skill_proposal` 승인(`src/core/effects.ts`) 때 `origin='agent'`, `created_at=승인 시각`과 함께 **옮겨 놓은 `SKILL.md`의 내용 지문(sha256)**을 남긴다(칸 예: `content_hash`). 승인이 이미 있는 market · user · unknown 스킬 폴더에 덮어쓰는 경우(`approvePendingSkill`은 같은 이름의 전역 스킬이 있으면 그 폴더에 쓴다)는 출처를 바꾸지 않는다.
   - 마켓 설치 · 갱신(`src/skills/hub.ts`)은 `origin='market'`으로 덮는다(에이전트 기록이 있던 이름이어도 마켓이 이긴다). `removeSkill`과 `iris skill rm`으로 지운 스킬은 기록도 지우거나 `origin='unknown'`으로 돌린다(단순한 쪽으로 정해 적는다).
   - **출처 판정 함수 하나**(예: `skillOrigin(db, name)` — 2단계가 대상 판정에 이것만 쓴다): 지금 폴더에 마켓 증거(`.iris-source.json` 또는 잠금 기록의 이름)가 있으면 `market`. 아니면 기록이 `agent`이고 **지금 `SKILL.md`의 지문이 기록과 같을 때만** `agent`. 지문이 다르거나 파일이 없거나 기록이 없으면 `unknown`(= 정리 대상 아님). 지문이 다른 경우 사람이 손으로 고친 것인지 다른 스킬로 바뀐 것인지 가릴 수 없으므로 대상에서 뺀다. 에이전트가 같은 이름으로 다시 승인받아 고치면 그 승인이 지문을 새로 남긴다.
3. **이미 있는 스킬.** 마이그레이션(또는 첫 읽기) 때 채운다: 마켓 증거가 있으면 `market`, 나머지는 **모두 `unknown`**. 예전 사건 `skill.saved`는 이름과 폴더만 담고 내용 지문이 없어 지금 폴더의 파일이 그때 저장된 것인지 확인할 수 없으므로 `agent`의 근거로 쓰지 않는다(승인 요청의 내용도 이름만 담는다 — `src/agent/loop.ts` 304줄). 결과적으로 이 기능이 들어오기 전에 에이전트가 만든 스킬은 자동 정리 대상이 아니다 — 이 판단과 까닭을 보고 첫머리에 적는다(뒤 단계의 문서에도 실린다). 기존 `tool_calls`의 `load_skill` 기록으로 `last_used_at` · `use_count`를 채운다(쓰임 수는 출처와 상관없이 채운다).
4. **쓰임 기록 — 대화 · 큐 작업 모두.** 본문이 실제로 모델에게 간 곳마다 한 함수(예: `noteSkillUsed(db, name, at)`)를 부른다. 읽기가 실패한 호출은 세지 않는다. 한 대화 턴 · 한 실행 안에서 같은 스킬을 여러 번 읽어도 한 번으로 셀지 정해 적는다(한 번을 권한다). 새 통로를 열지 않고 **Iris가 이미 받는 출력만** 읽는다(W-03).
   - native 대화: `load_skill` 성공, 하네스가 본문을 붙이는 길.
   - CLI 실행기 대화(`src/agent/cli-turn.ts`, ACP는 `src/agent/cli-approve.ts`): 실행기의 도구 호출이 `<홈>/skills/<이름>/SKILL.md`(또는 그 폴더의 딸린 파일)를 **읽었다고 확인되고** 성공했으면 그 스킬의 쓰임으로 센다. 성공은 짝이 되는 `tool_result`가 오류가 아님 · Codex는 끝난 항목의 종료 코드 0으로 본다. 경로는 홈 경로를 정규화해(실제 경로 · `~`) 맞추고, 스킬 이름은 `listSkills`에 지금 있는 전역 스킬만 받는다. "읽었다고 확인됨"은 아래 둘뿐이다:
     - **파일 읽기 도구**: Claude Code `Read`(ACP의 읽기 종류 도구 포함)의 `file_path`가 그 경로.
     - **셸 명령**(Claude Code `Bash`, Codex `command_execution`, ACP 셸): 명령 글에 경로가 **들어 있기만 해서는 세지 않는다**(`echo <경로>`, `ls <경로>`, `test -f <경로>`는 성공해도 본문을 읽지 않는다). 명령을 `&&` · `||` · `;`로 나눈 한 토막이 **본문을 출력하는 읽기 명령**(`cat` · `head` · `tail` · `sed -n …p` · `nl` · `less` · `more` · `bat` — 이 목록만)이고, 그 인자 가운데 하나가 **글자 그대로의 스킬 파일 경로**(따옴표를 벗긴 절대 경로, 또는 `~/` · `$HOME/` · `${HOME}/`로 시작하는 경로 — 이 셋 말고는 변수 풀이를 하지 않는다)이며, 그 토막의 출력이 `>` · `>>` · `|`로 다른 곳에 가지 않을 때만 센다. Codex처럼 `bash -lc '…'` · `zsh -lc '…'`로 감싼 명령은 안쪽 글을 꺼내 같은 규칙으로 본다. 판정 함수는 하나(예: `skillReadsFromCommand(cmd, home)`)로 두고 CLI 대화 · 큐 작업자 · ACP가 함께 쓴다.
   - **요구 조정(확인할 수 없는 읽기는 세지 않는다).** 원래 요구는 "스킬 본문이 실제로 불려 쓰인 때와 횟수"다. 셸이 경로를 변수 · 명령 치환 · 글로브로 만들어 읽는 경우(`D=~/.iris/skills/x; cat "$D/SKILL.md"`, `cat $(ls …)`, `cat ~/.iris/skills/*/SKILL.md`), 파이프로 넘긴 경우(`cat <경로> | head`), 위 목록 밖의 명령(`grep` · `awk` · `python` 등)은 Iris가 실제로 읽혔는지 또는 무엇이 읽혔는지 확인할 수 없으므로 **세지 않는다**(지어내어 세면 쓰이지 않은 스킬이 쓰는 중으로 남는다). 그래서 이 기록은 "실제 쓰임 전부"가 아니라 "Iris가 확인한 쓰임"이고, 그런 길로만 쓰인 스킬은 덜 세어져 묵힘 · 보관으로 갈 수 있다. 이 조정을 보고 첫머리에 "지시서와 다르게 한 것"으로 적는다(4단계 문서의 "기록되지 않는 곳"에도 실린다).
   - 큐 작업자(`src/engine/engine.ts`): 실행이 끝날 때 실행 로그를 읽어(`noteFullTestRepeat`가 로그를 읽는 자리와 같은 방식, 같은 로그 해석) 위와 같은 규칙으로 스킬 파일 읽기를 찾아 센다. 해석 함수는 `src/core/skill-records.ts`에 두고(예: `skillReadsFromLog(text, home)` · `skillReadFromTool(tool, input, home)`) CLI 대화와 함께 쓴다. 실패해도 실행을 멈추지 않는다(`noteFullTestRepeat`처럼 감싼다). native 작업자는 `load_skill`로 이미 잡히니 두 번 세지 않게 한다.
   - 매칭 안내(파일 위치를 알려 준 것)만으로는 세지 않는다(본문이 읽혔는지 모른다).
   - 그래도 잡히지 않는 길(위 요구 조정에 든 셸 꼴, 출력 꼴이 위와 다른 실행기)은 보고에 "기록되지 않는 곳"으로 적는다. 그런 길로만 쓰인 스킬은 묵힐 수 있다 — 묵힘은 표시뿐이고 보관은 지우지 않으므로 되살릴 수 있다는 것도 함께 적는다.
   - 프로젝트 스킬(`<프로젝트>/.iris/skills`)은 출처 · 쓰임 기록 대상이 아니다(전역 `<홈>/skills`만).
5. 기존 `skillUsage`와 그것을 쓰는 화면 · 명령(`src/cli/extra.ts`, `src/server/server.ts`)의 결과는 바꾸지 않는다.

## 하지 않을 것 (다른 단계의 몫)
- 단계 판정 · 보관 · 되살리기 · 고정 · 설정은 2단계. CLI 명령 · 주기 실행은 3단계. 웹 · API · 문서는 4단계.
- 스킬 파일의 저장 꼴(`SKILL.md`, `.iris-source.json`, `.pending`)과 설치 · 검사 · 읽기 동작은 바꾸지 않는다. `src/engine/`은 실행 끝의 로그 읽기에 쓰임 기록 부르기를 더하는 것만 고친다(샌드박스 · 작업자 실행 방식은 고치지 않는다). 고쳤으므로 보고에 "실제 CLI로 확인 필요"를 적는다(W-04).
- 실행기 · 작업자에 새 훅 · 소켓 · 파일 감시 같은 새 통로를 만들지 않는다(W-03).
- 에이전트 · 대화 도구가 출처를 바꾸는 길을 만들지 않는다.

## 먼저 읽을 것
`src/agent/skills.ts`, `src/core/effects.ts`의 `skill_proposal`, `src/skills/hub.ts`(설치 · `readLock` · `removeSkill`), `src/core/usage.ts`의 `skillUsage` · `recordToolCall`, `src/agent/loop.ts`의 `load_skill` 처리, `src/agent/cli-turn.ts`의 실행기 출력 읽기(Claude Code · Codex), `src/agent/cli-approve.ts`의 ACP 도구 처리, `src/engine/engine.ts`의 `noteFullTestRepeat`와 `src/engine/fulltest.ts`의 `logCommands`(로그 해석의 본보기), `src/core/db.ts`의 마이그레이션 목록, `src/core/backup.ts`(백업 · 복원이 DB와 `skills/`를 함께 다룬다 — 새 표가 따라가는지 확인).

## 테스트 (먼저 쓰고 실패를 본다)
- 새 `test/skill-records.test.ts`:
  - 출처: 승인으로 agent 기록(지문 포함), 마켓 설치로 market 기록(밖으로 접속하지 않게 기존 hub 시험의 가짜 출처 방식을 따른다).
  - 옛 DB(새 표 없음 + `skill.saved` 사건 + `load_skill` 호출 기록)를 올렸을 때 `skill.saved`에 이름이 있는 스킬도 `unknown`, 마켓 증거가 있으면 `market`, 쓰임 수가 맞게 채워지고 옛 데이터가 그대로 읽힘.
  - 이름 재사용: 에이전트 스킬 승인 → 폴더를 손으로 지우고 같은 이름으로 사용자 스킬을 넣음 → 출처 판정이 `unknown`. 같은 이름으로 마켓 설치가 들어옴 → `market`. 기록은 agent인데 `SKILL.md`가 바뀜 → `unknown`. 에이전트가 같은 이름을 다시 승인받음 → 다시 `agent`.
  - 쓰임(대화): native `load_skill` 성공 · 실패에서 성공만 늘어남. CLI 실행기 대화의 가짜 출력(Claude Code `Read` 성공 · 오류 결과, Codex `command_execution` 종료 코드 0 · 1)으로 성공만 늘어남 — 기존 CLI 턴 시험의 가짜 실행기 방식을 따른다. 매칭 안내만 한 턴은 늘지 않음.
  - 셸 판정 — 양쪽을 다 시험한다(판정 함수 단위 시험 + CLI 대화 · 큐 작업 로그 시험에 각 한 건 이상):
    - **센다**: `cat <경로>`, `sed -n '1,80p' <경로>`, `head -n 50 ~/…/SKILL.md`, `cat "$HOME/…/SKILL.md"`, `cd /tmp && cat <경로>`, Codex 꼴 `bash -lc 'cat <경로>'`(종료 코드 0).
    - **세지 않는다(성공해도)**: `echo <경로>`, `printf '%s' <경로>`, `ls <경로>`, `test -f <경로>`, `cat <경로> > /tmp/x`, `cat <경로> | head`, `grep foo <경로>`.
    - **세지 않는다(확인할 수 없는 경로 — 요구 조정)**: `D=<스킬 폴더>; cat "$D/SKILL.md"`, `cat $(echo <경로>)`, `cat <홈>/skills/*/SKILL.md`. 이 시험은 "실제로 읽혔어도 세지 않는다"는 정한 동작을 굳히는 것임을 시험 이름에 드러낸다.
    - 읽기 명령이라도 실패(종료 코드 1 · 오류 결과)면 세지 않는다.
  - 쓰임(큐 작업): 가짜 작업자가 남긴 실행 로그(Claude Code · Codex 꼴)에 스킬 파일 읽기가 있으면 실행 끝에 쓰임이 늘어남 — 기존 엔진 시험의 가짜 작업자 방식을 따른다. 프로젝트 스킬 경로 · 없는 스킬 이름은 세지 않음.
- 임시 홈만 쓴다. 운영 `~/.iris`의 스킬을 쓰지 않는다.
