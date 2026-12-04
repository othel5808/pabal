# [고침] 나누기: 지시서만 쓴 커밋을 검토자가 "구현이 없다"고 막지 않게 하기

## 왜 (2026-12-04 격리된 임시 홈에서 실제로 돌려 본 결과)
`split auto` 프로젝트에 "서로 독립된 네 가지 작은 기능 추가"(작은 파일 넷)를 올렸다. 작업 `t_8wjd9ryn`에서 일어난 일:
1. 첫 작업 실행은 나누기 절대로 지시서 넷(`docs/tasks/split/t_8wjd9ryn-01..04-*.md`)만 쓰고 "나눔: 4단계"로 끝냈다. 여기까지는 맞다.
2. 독립 리뷰(Codex) 1회차가 막는 결함 4건으로 막았다. 예: "V-08: greet/hello.txt를 열려고 하면 파일이 없다. … 별도로 검토 가능하게 제출해야 한다." 검토 지시문(`src/engine/prompt.ts`의 `buildReviewPrompt`)에는 나누기 이야기가 없어서, 검토자가 지시서만 있는 커밋을 원래 요청에 비춰 "구현이 없다"고 판정했다.
3. 같은 리뷰에서 학습이 교훈 하나를 만들고(`lesson.added` "V-08: 를 열려고 하면 파일이 없다. …") 나머지 셋은 그 교훈의 되풀이로 셌다(`lesson.recurred` 3번). 이런 교훈은 다음 작업자가 나누지 않고 바로 하도록 민다.
4. 재작업 실행에는 나누기 절이 없다(`src/engine/engine.ts`의 `stageWork`가 `split`을 첫 작업 실행에만 켠다). 작업자는 네 파일을 직접 만들었고, 리뷰 2회차 통과, 반영됐다. 반영된 커밋에는 지시서 넷과 구현이 함께 들어 있다.
5. 그래도 엔진은 지시서 넷을 작업으로 이어 올렸다(`task.chain_spawned`, `task.split`). 첫째(`t_2qyxwp5g`)는 할 일이 없어 "변경 사항 없음"으로 세 번 돌고 확인함에 섰고, 나머지는 손으로 취소해야 했다.

근거: 임시 홈 `/private/tmp/claude-501/-Users-othels-github/725ea7a7-bde4-4d7b-8d7c-2c1ad374b541/scratchpad/verify-home/`의 `logs/t_8wjd9ryn/`(work-1 · review-1 · work-2 · review-2), `logs/t_2qyxwp5g/`, `iris.db`의 `events` · `findings` · `lessons`. 읽기만 한다.

## 먼저 읽을 것
- `src/engine/prompt.ts`: `splitSection`, `buildWorkPrompt`(`split` 옵션, `task.feedback`의 "이전 시도에서 돌아온 것" 절), `buildReviewPrompt`(절 순서: 작업 요청 → 사용자 결정 → 검증 결과 → 변경 요약 → 변경 내용 → 이전 회차 결함 → 기준 문서 → 판정 기준 · 출력).
- `src/engine/engine.ts`: `stageWork`(`split` 계산 — `t.then_briefs?.auto` · git · 작업 단계 `runs`가 아직 없음), `stageVerify`(`g.changedFiles(cwd, baseTip, head)`, "변경 사항 없음"), `stageReview`(`buildReviewPrompt` 호출, 지적마다 `noteRecurrence` / `learnFromReview`를 부르는 곳, `DECISION_MARK` 처리), `stageMerge`, `spawnChains`, `afterTask`.
- `src/core/order.ts`: `ThenBriefs`(`auto`), `spawnChain`(`auto`이고 맞는 파일이 없으면 `chain_state = 'direct'`로 조용히 끝냄, 있으면 `task.chain_spawned` · `task.split`), `chainInfo`, `depView`(`+` 묶음이 `chain_state`를 어떻게 읽는지 — `direct`는 이어 올린 작업 0개로 "반영됨"이 된다).
- `src/core/tasks.ts`: `SPLIT_DIR`, `splitGlob`, `createTask`의 `autoSplit`.
- `src/engine/git.ts`: `changedFiles(cwd, base, head)` — 점 셋(`base...head`) 비교다.
- `src/core/learning.ts`: `learnFromReview`(교훈 만들기 · 되풀이 세기), `noteTaskRecurrence`, `noteRecurrence`.
- `src/engine/runners/fake.ts`(대본: `work[]`의 `write` · `say`, `review[]`의 `verdict` · `blocking`, 받은 지시문을 `<log_path>.prompt.txt`로 남김), `test/split.test.ts`(`setScript`로 만든 뒤에 아는 작업 id를 대본에 넣는 법, `promptOf`), `test/engine.test.ts`의 리뷰어 프로필 붙이는 법(`addProfile` + `updateProject(..., { reviewer_profile })`).

코드에서 확인한 것: 작업자 보고의 "나눔:" · "바로 함"을 읽는 코드는 없다(나누기 절이 쓰라고만 한다). 나눴는지는 지금도 기준 브랜치의 파일로만 가린다(`spawnChain`).

## [에이전트] 정한 방식
**나눴는지는 보고 글이 아니라 바뀐 파일로 가린다.** 보고는 자기보고라서 쓰지 않는다.

함수 하나(예: `splitOutcome(taskId, files): 'split' | 'mixed' | 'direct'`)를 `src/core/order.ts`에 둔다(이 파일은 이미 `../engine/rules.ts`를 부른다 — `src/core/tasks.ts`에는 두지 않는다).
- `split`: 바뀐 파일이 하나 이상이고 **모두** `splitGlob(taskId)`에 맞는다(`docs/tasks/split/<작업 id>-`로 시작하고 `.md`로 끝남. 글롭과 같은 규칙).
- `mixed`: 맞는 파일과 안 맞는 파일이 함께 있다.
- `direct`: 맞는 파일이 없다(빈 목록 포함).

이것을 네 곳에서 쓴다. 모두 `then_briefs.auto`가 있는(나누기가 자동으로 건) 작업에만 해당한다. 사람이 손으로 건 `--then-briefs` 작업의 동작은 바꾸지 않는다.

1. **검토**: `stageReview`에서 `g.changedFiles(cwd, baseTip, 'HEAD')`가 `split`이면 `buildReviewPrompt`에 새 옵션(예: `split: { taskId, files }`)을 넘겨 "지시서 검토" 절을 싣는다. `mixed` · `direct`이면 지금 그대로(구현으로 검토).
2. **재작업**: `stageWork`에서 첫 실행이 아니고(지금의 `split`이 거짓) 작업 브랜치의 지금 변경이 `split`이면 `buildWorkPrompt`에 새 옵션(예: `splitRework: files`)을 넘겨 "지시서만 고친다" 절을 싣는다. 브랜치 변경은 실행 전에 `g.changedFiles(cwd, <기준 브랜치 끝>, 'HEAD')`로 본다(기준 끝은 `stageReview`처럼 `g.revParse(project.path, refs/heads/<base>)`).
3. **반영 뒤 이어 올리기**: `spawnChain`에서 `spec.auto`이고 맞는 지시서가 있을 때, 이 작업이 반영한 파일(`changedFiles(src.path, parent.base_sha, parent.merged_sha ?? parent.head_sha)`)이 `mixed`이면 **이어 올리지 않고** `chain_state = 'direct'`로 끝낸다. 확인함에는 묻지 않는다.
   - 까닭: `mixed`인 커밋은 1번에 따라 구현으로 검토받고 통과했다 — 검토자가 그 구현이 요청을 채운다고 본 것이다. 이어 올리면 같은 일을 또 시키게 되고, 실제로 그렇게 해서 할 일 없는 작업이 "변경 사항 없음"으로 세 번 돌고 섰다. 물어도 답은 거의 언제나 "넘어가기"이고, 사용자 결정을 하나 더 늘린다. 지시서 파일은 기준 브랜치에 남으므로 필요하면 `iris task add --project <p> --brief <경로>`로 손으로 올릴 수 있다.
   - 보이기: 이벤트 `task.chain_state`(지금 `direct`에 쓰는 것과 같은 종류) 한 줄. 메시지 예: "작업자가 지시서와 함께 구현도 반영함 — 지시서 N개를 이어 올리지 않음". 데이터에 `chain_state: 'direct'`, `reason: 'mixed'`, 지시서 파일 목록. `task.chain_spawned` · `task.split`은 남기지 않는다.
   - `base_sha`나 반영 커밋을 몰라 파일을 셀 수 없으면 지금처럼 이어 올린다(추측해서 막지 않는다).
4. **학습**: `stageReview`에서 1번의 "지시서 검토" 회차(`split`)이면, 그 회차의 막는 지적을 `learnFromReview`에도 `noteRecurrence`에도 보내지 않는다. 대신 이벤트 한 줄(`lesson.skipped`, 데이터에 `reason: 'split_briefs'`와 지적 id들)을 남긴다. 막는 결함 자체(`findings`)와 재작업 · 리뷰 상한 · "[정해야 함]" 처리는 그대로다.
   - 까닭: 지시서를 두고 나온 지적(빠진 범위, 순서 등)을 지금 학습이 "작업자가 다음에 피할 실수"로 줄이면, 위 사건처럼 "파일이 없다 → 직접 만들어 내라"는 교훈이 되어 나누기를 막는다. 범위는 **지시서만 바뀐 검토 회차**로 좁힌다 — 나누지 않은 작업 · `mixed` 회차의 학습은 그대로다.

## 만들 것
1. `splitOutcome`(위). 순수 함수, 단위 시험.
2. **검토 지시문의 "지시서 검토" 절**(`buildReviewPrompt`, "## 작업 요청" · 사용자 결정 절 바로 뒤). 뜻이 같으면 문구는 다듬어도 된다:
   ```
   ## 이 변경은 작업을 나눈 지시서다 — 지시서를 검토한다
   이 작업은 나누기로 진행됐다. 작업자는 코드를 고치지 않고 아래 지시서만 썼다. 반영되면 이 지시서들이 이름순으로 하나씩 작업으로 올라가 구현된다.
   그러므로 요청한 기능이 아직 없다는 것은 결함이 아니다. 지시서가 뒤 작업을 맞게 이끄는지를 본다.
   - 지시서들을 합치면 원래 요청 전체를 덮는가(빠진 요구가 없는가). 요청에 없는 일을 시키지 않는가.
   - 지시서 하나가 한 가지 일만 맡는가. 같은 파일을 고치는 단계, 앞 단계의 결과가 필요한 단계가 앞뒤로 놓였는가.
   - 지시서마다 원래 요청 전문, 이 단계의 범위, 하지 않을 것, 테스트가 있는가. 요청에 사용자가 정한 것이 있으면 옮겨 적었는가.
   - 지시서가 아닌 파일이 바뀌지 않았는가.
   막는 결함은 "이 지시서대로 하면 요청과 다르게 된다 · 요청의 일부가 빠진다 · 범위 밖을 고치게 된다"에 해당할 때만 낸다.
   지시서: <파일 목록>
   ```
   판정 기준 · 출력 절은 그대로 맨 뒤에 둔다.
3. **작업 지시문의 "지시서만 고친다" 절**(`buildWorkPrompt`, 요청 바로 뒤 — 지금 `splitSection`이 들어가는 자리. 첫 실행의 `splitSection`과 함께 싣지 않는다):
   ```
   ## 이 작업은 지시서로 나눴다 — 이번에도 지시서만 고친다
   앞 실행에서 이 작업을 지시서로 나눴다(<파일 목록>). 코드는 고치지 않는다 — 지시서만 고친다.
   아래 "이전 시도에서 돌아온 것"의 지적은 지시서에 반영한다(빠진 범위는 지시서에 더하거나 새 지시서 `docs/tasks/split/<작업 id>-NN-<짧은 이름>.md`로 더한다). 구현은 반영 뒤 이어 올려지는 작업이 한다.
   보고 맨 앞에 "나눔: N단계 — <제목들>"을 적는다.
   ```
4. **반영 뒤**: 위 3번(`mixed`면 이어 올리지 않음 · 이벤트). `chainInfo`가 `auto`이고 `direct`인 작업에 묶음 표시를 하지 않는 지금 동작은 그대로 둔다.
5. **학습**: 위 4번.
6. README의 나누기 설명(프로젝트 설정 표 · "순서와 묶음")에 한두 줄: 지시서만 바뀐 커밋은 검토자가 지시서로 검토함, 재작업에도 지시서만 고침, 구현이 섞여 반영되면 이어 올리지 않음.

## 지킬 것
- 나눴는지는 파일로만 가린다. 작업자 보고를 읽어 가르지 않는다.
- 모든 새 동작은 `then_briefs.auto`가 있는 작업에만. 사람이 건 `--then-briefs`, 나누기가 꺼진 프로젝트, 이어 올려진 작업(`chain_parent`)은 지금과 같다.
- 첫 실행의 `splitSection`이 붙는 조건은 바꾸지 않는다.
- `then_briefs`의 상한 · 순서 · 멱등 키 · 확인함 `chain_empty` 흐름은 바꾸지 않는다.

## 하지 않을 것
- 확인함에 새 요청 종류를 만들지 않는다(`mixed`는 이벤트로만 알린다).
- 이미 생긴 교훈(운영 중인 것이든 임시 홈의 것이든)을 지우거나 고치지 않는다.
- `afterTask`의 회고 신호(`review_blocked` 수)와 `judgeTaskEnd`는 바꾸지 않는다. native 작업자의 작업 뒤 회고는 이번 범위 밖이다(보고에 남는 틈으로 적는다).
- 이어 올려진 작업이 할 일이 없을 때 "변경 사항 없음"으로 도는 일반 동작은 바꾸지 않는다(이번 고침으로 이 사건의 원인만 없앤다).
- 크기 가늠 절(`splitSection`)의 문구 · 기준은 바꾸지 않는다.

## 테스트 (필수 — 먼저 실패를 본다)
모두 `test/split.test.ts`에 더한다. 가짜 작업자 · 가짜 리뷰어(`world({ verify: ['true'] })` + 리뷰어 프로필 + `updateProject(…, { split: 'auto', reviewer_profile })`)로 한다. 지시문은 `<log_path>.prompt.txt`로 본다(작업 · 리뷰 실행 모두).
- **사건 그대로**: 작업 1회차 = 지시서 넷 쓰기 + `say: "나눔: 4단계 — …"`. 리뷰 1회차 = `block`, 막는 결함 넷(사건의 "V-08: … 파일이 없다 …" 글을 그대로). 작업 2회차 = 지시서는 두고 구현 파일 넷을 씀(지시를 어긴 작업자를 흉내 냄). 리뷰 2회차 = `pass`. 확인할 것:
  - 리뷰 1회차 지시문에 "지시서 검토" 절과 지시서 네 경로가 있다. 리뷰 2회차 지시문에는 없다(`mixed`).
  - 리뷰 1회차 뒤 교훈이 하나도 없다(`listLessons`), `lesson.skipped` 이벤트(`reason: 'split_briefs'`)가 있다. 막는 결함 넷은 `findings`에 있다.
  - 작업 2회차 지시문에 "지시서만 고친다" 절이 있고 첫 실행의 "## 먼저 크기를 가늠한다"는 없다.
  - 반영 뒤: 원래 작업 `done`, `chain_state = 'direct'`, 이어 올려진 작업 0개, `task.chain_state` 이벤트의 `reason: 'mixed'`, `task.chain_spawned` · `task.split` 없음, 확인함 비어 있음. `--after <id>+`로 기다리던 작업이 있으면 바로 시작된다.
- **고친 뒤 바라는 흐름**: 작업 1회차 지시서 넷 → 리뷰 1회차 `block`("02 지시서에 테스트가 없다") → 작업 2회차는 지시서만 고침 → 리뷰 2회차 `pass` → 반영 뒤 넷이 차례로 올라감(`task.split`). 두 리뷰 지시문 모두 "지시서 검토" 절이 있다. 교훈 없음.
- 리뷰 1회차에 바로 `pass` → 넷이 올라간다(기존 x18 시험과 같은 결과).
- 나누기 작업이 바로 구현한 경우(`direct`)와 나누기가 꺼진 작업: 리뷰 지시문에 새 절이 없고, 막는 지적이 지금처럼 학습으로 간다(기존 `test/engine.test.ts`의 "적발 내용은 학습에 쌓인다"가 그대로 통과).
- 사람이 건 `--then-briefs` 작업이 지시서와 구현을 함께 반영 → 지금처럼 이어 올린다(`mixed` 규칙은 `auto`에만).
- `splitOutcome` 단위: 빈 목록 → `direct`, 다른 작업 id의 지시서(`docs/tasks/split/t_other-01-x.md`)만 → `direct`, `.md`가 아닌 파일이 `docs/tasks/split/<id>-` 아래에 있음 → `mixed`.

## 보고에
- 엔진을 고치는 작업이다. "실제 CLI로 확인 필요: 실제 Claude 작업자 · Codex 검토자로 같은 요청(서로 독립된 작은 파일 넷)을 임시 홈에서 돌려, 검토자가 지시서를 검토해 통과시키고 넷이 차례로 반영되는지"를 적는다.
- 남는 틈: native 작업자의 작업 뒤 회고(`afterTask`의 `review_blocked`)는 지시서 검토 회차의 막힘도 센다.
