# [문서] 인수인계 페이지 "문제와 개선" 탭: 낡은 줄을 갱신하고 "2026-12-04 전체 점검" 절(잰 것 · 개선 후보)을 더하기

## 왜 (2026-12-04)
사용자가 "전체 내용을 확인하고 개선점을 찾아보자, 인수인계 문서 아티팩트에 업데이트해서"라고 했다. 에이전트가 점검 넷(문서와 코드의 어긋남 · 작업 흐름과 멈춤 · 작업당 막힘 · 동시 진행)을 돌렸고, 문서를 지금 상태에 맞추고 개선 후보를 싣는 일을 여섯 작업(d1 ~ d6)으로 나눴다 [에이전트]. 이 작업은 마지막 d6이다. 앞 작업 d1 ~ d5가 `docs/working-rules.md` 4절, `README.md`, `docs/HANDOFF.md`, `docs/handoff/index.html`의 첫째 탭을 고쳤다. 이 작업은 `docs/handoff/index.html`의 **둘째 탭("문제와 개선")만** 고친다.

이 지시서에서 **에이전트**는 사용자를 대신해 CLI로 Iris를 부리는 AI 세션이다(큐의 작업자 · 검토자, Iris 안의 대화 에이전트와 다르다).

## 먼저 읽을 것
- `docs/handoff/index.html`의 둘째 탭: `<section class="tab-panel" id="issues" aria-label="문제와 개선">`부터 `<section class="tab-panel" id="claude-code"`의 앞까지(지금 361 ~ 488행 근처). 표는 줄마다 한 `<tr>…</tr>`이고 번호는 `<b>고N</b>` · `<b>남N</b>` · `<b>정N</b>`이다. 저장소로 확인할 수 없는 근거는 `<em class="issues-src">에이전트가 알려 준 것</em>`으로 표시한다(탭 머리말). 탭 안의 `id`는 `issues`로 시작한다(파일 머리의 주석).
- 이 탭의 번호 규칙(지난 갱신 지시서 `docs/tasks/h3-handoff-tab-issues-refresh.md` "번호 규칙"): 기존 번호는 다시 매기지 않는다. 새 줄은 이어지는 번호를 쓴다. 고쳐진 것으로 옮기는 남은 문제는 남은 문제 표에서 빼고 고쳐진 문제 표에 새 번호로 넣으며 문제 칸 끝에 "(예전 남N)"을 적는다. 탭 안에서 옛 번호를 가리키던 곳은 새 번호로 고친다. "한눈에"의 수는 표의 줄 수와 맞춘다.
- 앞 작업 결과: `docs/tasks/d4-handoff-9-14.md`(9 · 11절에 적은 운영 사실), `git log --oneline 9859ec4..HEAD`.

## 에이전트가 알려 준 운영 사실 (2026-12-04 에이전트가 `iris status` · `iris project list --json` · `iris inbox list --all --json`으로 읽은 것 — 작업자는 확인할 수 없다. 탭에는 `<em class="issues-src">에이전트가 알려 준 것</em>`을 붙여 옮긴다)
- 운영 서버는 저장소 본 체크아웃(브랜치 `handoff-agy-mailbox`)의 코드로 돌고, 이 지시서를 올릴 때 운영 엔진의 커밋은 `c5be4e2`이다.
- `planner` · `planner-cx`: `split` = `auto`, `common_brief` = `docs/tasks/_common.md`, 감독 프로필 없음.
- 확인함 `ibx_yk4kyqaw`(`t_ww2bc9qc`의 보호 경로)는 "승인"으로 처리됐다. 가드 후보 세 건(`ibx_2p2t4tvm` · `ibx_faam3b3q` · `ibx_y8zj30sd`)은 모두 "그대로 둠"으로 처리됐다. 처리자 기록은 모두 `user:cli`라 사람이 골랐는지 에이전트가 골랐는지 기록으로는 가를 수 없다.

## 고칠 것 ① — 낡은 줄 갱신 (탭 안에서만)

### 1. 머리
- `<blockquote>`의 기준 커밋 `e23aacd`(브랜치 `iris/t_wjecqj8k`)를 `git rev-parse --short HEAD`와 이 작업의 브랜치로, 쓴 날은 2026-12-04 그대로.
- 소개 문단(366행 근처)의 "사건 11 · 12는 아직 그 문서에 없다(사건 11은 <b>고27</b>로 고쳐졌고, 문서에 더하는 일은 <b>정1</b>)." 문장을 "사건 11 · 12도 그 문서 3절에 있다(<code>ba98e4d</code>)."로 바꾼다. 문단의 다른 글은 그대로.
- 탭 목차 `<ul>`(369 ~ 374행 근처) 끝에 `<li><a href="#issues-review-1204">2026-12-04 전체 점검</a></li>`를 더한다.

### 2. 고쳐진 문제 표에 더할 줄 (각 묶음 표의 `</tbody>` 바로 앞, 그대로 넣는다. 묶음 배정은 [에이전트]의 판단이다)
㉠ 검토 · 검증 흐름(`id="issues-fixed-review"`) 끝에 둘:
```
<tr><td><b>고38</b> 시험이 겹쳐 돌 때 시험 파일이 시간 제한(파일당 60초)에 걸려 검증이 떨어졌다</td><td>커밋 제목에 적힌 문제. 원인을 코드로 따로 대조하지 않음</td><td>시험 명령의 파일당 제한을 180초로 늘리고, 한 <code>npm test</code> 안에서 나란히 도는 시험 파일 수를 5로 묶음. 공통 지시문에 &quot;작업자는 고친 곳의 시험 파일만 돌리고 전체는 끝내기 전에 한 번&quot;을 적음. 작업자가 돌리는 시험은 여전히 검증 차례 밖이다(아래 &quot;2026-12-04 전체 점검&quot;의 후보 1)</td><td><code>c414948</code>(<code>t_4zef0v91</code>), <code>package.json</code> <code>test</code>, <code>docs/tasks/_common.md</code> 시험 줄</td><td>설정 · 글 확인. 겹친 상태에서 시간 초과가 줄었는지는 재 보지 않음</td></tr>
<tr><td><b>고39</b> 이미 승인한 보호 경로 변경을 커밋이 바뀔 때마다 다시 물었다(기준 위로 다시 올리거나 다른 파일만 고친 재작업 뒤)</td><td>커밋 제목에 적힌 문제. 원인을 코드로 따로 대조하지 않음</td><td>승인을 보호 파일마다 그때의 내용(git blob)으로 기억한다. 커밋만 바뀌었으면 다시 묻지 않고(이벤트 <code>verify.protected_ok</code>), 내용이 달라졌거나 새로 보호 파일이 된 것만 묻는다</td><td><code>a69160c</code> · <code>43780ca</code> · <code>275e0d2</code>(<code>t_zhvhnqv2</code>), <code>src/engine/engine.ts</code> <code>stageVerify</code>, <code>src/engine/git.ts</code> <code>blobIds</code> · <code>protectedPending</code>, <code>test/protected-approval.test.ts</code></td><td>코드 확인. 운영 서버에 들어갔는지는 <b>남15</b></td></tr>
```
㉡ 결정 전달 · 확인함(`id="issues-fixed-decision"`) 끝에 하나:
```
<tr><td><b>고35</b> 실제 실행기로 돈 실행에 넘긴 지시문이 남지 않아, 무엇이 실제로 실렸는지 나중에 볼 수 없었다</td><td>지시서(<code>docs/tasks/split/t_v6qrbbkb-04-prompt-record.md</code>)에 적힌 문제. 원인을 코드로 따로 대조하지 않음</td><td>엔진이 실행기를 부르기 직전에 비밀값으로 보이는 곳을 가린 지시문을 <code>&lt;실행 로그&gt;.prompt.txt</code>(소유자만 읽기)로 남기고 <code>iris task logs &lt;id&gt; --prompt</code>로 본다. shell 실행기의 가리지 않은 원문은 따로 둔다(한계는 <b>남16</b>)</td><td><code>cf2b2a5</code> · <code>5da7076</code> · <code>4ca9d6f</code>(<code>t_nr7gmtp5</code>), <code>src/engine/promptlog.ts</code> <code>writePromptRecord</code>, <code>src/engine/engine.ts</code> <code>runAgent</code> · <code>runSupervisor</code>, <code>src/cli/main.ts</code> <code>taskCmd</code>의 <code>logs</code></td><td>코드 확인</td></tr>
```
㉣ 사용량 · 큰 작업(`id="issues-fixed-usage"`) 끝에 셋:
```
<tr><td><b>고36</b> 나누기(<b>고21</b>)와 지시서의 &quot;이 지시서의 보관&quot; 절(지시서를 <code>docs/tasks/</code>에 저장하라는 절)이 부딪혔다 — 나눌 때 그 절대로 저장하면 지시서 밖 파일이 바뀌어 시스템이 나눈 것으로 보지 않는다</td><td>나누기 지시문이 지시서 밖 파일을 바꾸지 말라고 밝히지 않았다(커밋 제목). 원인을 코드로 따로 대조하지 않음</td><td>나누기 · 재작업 지시문에 &quot;지시서 말고 다른 파일을 바꾸지 않는다, 저장하라는 절이 있어도 나눌 때는 저장하지 않는다&quot;, 검토 지시문에 &quot;저장하지 않은 것은 결함이 아니다&quot;를 싣는다</td><td><code>2a9d964</code>(<code>t_ke1dsnve</code>), <code>src/engine/prompt.ts</code> <code>splitSection</code> · <code>splitReworkSection</code> · <code>splitReviewSection</code>, <code>test/split.test.ts</code></td><td>코드 확인</td></tr>
<tr><td><b>고37</b> 나누기 지시서만 바뀐 커밋에도 검증 명령(시험 전체)을 돌렸다</td><td>커밋 제목에 적힌 문제. 원인을 코드로 따로 대조하지 않음</td><td>나누기가 자동으로 건 작업이고 바뀐 파일이 모두 이 작업의 지시서면, 보호 경로를 본 뒤 검증 명령을 돌리지 않고 증거(<code>note</code>)와 이벤트 <code>verify.skipped</code>(<code>reason: split_briefs</code>)를 남긴다</td><td><code>718dffc</code> · <code>51b758b</code>(<code>t_q2hw9f8z</code>), <code>src/engine/engine.ts</code> <code>stageVerify</code>(<code>briefsOnly</code>), <code>test/split-verify.test.ts</code></td><td>코드 확인. 운영 서버에 들어갔는지는 <b>남15</b></td></tr>
<tr><td><b>고40</b> 계정 사용량 표의 7일 칸에 CLI 작업 실행 수가 빠졌고, <code>iris task logs --prompt</code> 출력 끝에 줄바꿈이 없었다</td><td>커밋 제목에 적힌 문제. 원인을 코드로 따로 대조하지 않음</td><td>7일 칸에 CLI 작업 실행 수를 보이고(CLI · 웹), <code>--prompt</code> 출력이 줄바꿈 없이 끝나면 하나 더한다(파일은 그대로)</td><td><code>c5be4e2</code>(<code>t_93174hqz</code>), <code>src/core/usage.ts</code> <code>accountUsage</code>의 <code>cli_runs.week</code>, <code>src/cli/main.ts</code>, <code>web/src/pages/Accounts.tsx</code>, <code>test/run-usage.test.ts</code> · <code>test/prompt-record.test.ts</code></td><td>코드 확인</td></tr>
```
㉤ 운영 방식(`id="issues-fixed-ops"`) 끝에 둘(남은 문제에서 옮김 — 아래 3):
```
<tr><td><b>고41</b> 프로젝트의 공통 지시문 설정(<code>common_brief</code>)을 쓰지 않고, 에이전트가 작업 본문 끝에 <code>docs/tasks/_common.md</code>를 손으로 붙였다 (예전 남8)</td><td>확인 못 함(자료에 원인이 적혀 있지 않다)</td><td>운영 <code>planner</code> · <code>planner-cx</code>에 <code>common_brief</code> = <code>docs/tasks/_common.md</code>를 설정했다. 엔진이 기준 브랜치에서 읽어 작업자 지시문에 붙인다 <em class="issues-src">에이전트가 알려 준 것</em></td><td>코드: <code>src/engine/engine.ts</code> <code>commonFor</code></td><td>설정은 <em class="issues-src">에이전트가 알려 준 것</em>. 에이전트가 아직 손으로도 붙이는지는 확인 못 함</td></tr>
<tr><td><b>고42</b> <code>docs/tasks/_common.md</code>가 작업자 기준을 &quot;W-01 ~ W-05&quot;로 적었다(W-06이 있다) (예전 남9)</td><td>확인 못 함</td><td>기준 문서 작업이 &quot;W-01 ~ W-06&quot;으로 고쳤다</td><td><code>ba98e4d</code>(<code>t_ww2bc9qc</code>), <code>docs/tasks/_common.md</code> 규칙 줄</td><td>코드 확인</td></tr>
```

### 3. 아직 남은 문제 표
- **남8 · 남9 줄을 지운다**(위 고41 · 고42로 옮겼다).
- **남6**: "지금 어떻게 비켜 가나" 칸 끝에 "운영 프로젝트에는 감독 프로필 자체가 정해져 있지 않아 의견도 붙지 않는다 <em class="issues-src">에이전트가 알려 준 것</em>"을, 근거 칸에 "<code>src/core/supervise.ts</code>(감독 프로필이 있는 프로젝트의 요청만 본다)"를 더한다.
- **남12**: 문제 칸의 "할 일의 여러 줄 메모, "를 지운다(첫째 탭 11절 "고쳐져서 뺀 것"에 있다 — <code>52de8a0</code>). 근거 칸의 "11절(커밋 <code>878d923</code> 기준으로 쓴 것)"을 "11절"로.
- **남15**: 문제 칸을 이 뜻으로 바꾼다: "반영됐지만 운영 서버에 아직 적용되지 않은 것: 운영 서버는 저장소 본 체크아웃(<code>handoff-agy-mailbox</code>)의 코드로 돈다. 이 판을 쓸 때 운영 엔진은 <code>c5be4e2</code>이다 <em class="issues-src">에이전트가 알려 준 것</em>. 그 뒤 <code>planner-next</code>에 반영된 N개 커밋은 운영 서버에 없다." N은 `git rev-list --count c5be4e2..HEAD`로 센다(이 작업 자신의 커밋 전). N이 0이면 "그 뒤 반영된 커밋은 없다"로. 근거 칸의 "<code>git log 1081bb4..e23aacd</code>로 확인"을 "<code>git log c5be4e2..planner-next</code>로 확인, 첫째 탭 9절"로. "합칠지는 <b>정11</b>"은 그대로.

### 4. 사용자가 정해야 하는 것 표 (번호 · 줄은 그대로 두고 "지금" 칸만 고친다)
- **정1**: "(지금: 승인 대기 — … 확인함 요청 <code>ibx_yk4kyqaw</code> …)" → "(지금: 끝남 — 확인함 <code>ibx_yk4kyqaw</code>를 승인으로 처리했고 <code>ba98e4d</code> · <code>5a76673</code>으로 반영됐다 <em class="issues-src">에이전트가 알려 준 것</em>)".
- **정2**: "(지금: 대기)" → "(지금: 끝남 — 세 건 모두 &quot;그대로 둠&quot;으로 처리됐다. 처리자 기록으로는 누가 골랐는지 가를 수 없다 <em class="issues-src">에이전트가 알려 준 것</em>)". 에이전트 의견 칸은 그대로.
- **정5**: "(지금: 꺼짐 — <code>supervisor_auto</code> 기본 <code>off</code>)" 끝에 " · 운영 프로젝트에는 감독 프로필도 없다"를 더한다.
- **정10**: "운영 프로젝트의 <code>split</code>은 다시 꺼져 있다" → "운영 프로젝트 <code>planner</code> · <code>planner-cx</code>의 <code>split</code>은 <code>auto</code>다".
- **정11**: "(지금: 합치지 않음 — 운영 서버에는 <code>1081bb4</code>까지 적용돼 있다 …)" → "(지금: 운영 서버에는 <code>c5be4e2</code>까지 적용돼 있다 <em class="issues-src">에이전트가 알려 준 것</em>. 그 뒤 반영분은 <b>남15</b>)".
- 그 밖의 정 줄은 고치지 않는다.

### 5. 다른 줄의 낡은 구절
- **고21** 고친 방법 칸: "그 뒤 나누기 결함(<b>고30</b>)이 드러나 운영 프로젝트의 <code>split</code>을 다시 껐다" 뒤에 "— 이 판을 쓸 때는 다시 <code>auto</code>다"를 더하고 같은 `<em class="issues-src">` 표시를 붙인다.
- **고26** 고친 방법 칸의 "기준(O-11)으로 적는 것은 <b>정1</b>"(또는 같은 뜻의 구절)을 "기준 O-11로 <code>docs/working-rules.md</code>에 들어갔다(<code>ba98e4d</code>)"로.
- **되풀이된 원인** 5번 줄의 "<b>남8</b>"을 "<b>고41</b>"로.
- 탭 안에서 남8 · 남9를 가리키는 곳이 더 있으면 고41 · 고42로 고친다(`grep -n "남8\|남9"`).

### 6. 한눈에
- `<strong>34</strong>고쳐진 문제` → 42, `<strong>14</strong>아직 남은 문제` → 12, `<strong>13</strong>사용자가 정할 것`은 13 그대로.
- 그 아래 문장의 "고쳐진 문제는 ㉠ 10 · ㉡ 7 · ㉢ 4 · ㉣ 6 · ㉤ 7." → "㉠ 12 · ㉡ 8 · ㉢ 4 · ㉣ 9 · ㉤ 9."로, 문장 끝에 "사용자가 정할 것 13줄 가운데 정1 · 정2는 끝났다(번호를 지키려고 줄을 남겨 둠)."를 더한다. 표를 고친 뒤 실제 줄 수를 세어 다르면 실제 수를 쓰고 보고에 적는다.

## 고칠 것 ② — 새 절 "2026-12-04 전체 점검"
"되풀이된 원인" 절의 `</ol>` 바로 뒤, 탭을 닫는 `</div>` 앞에 아래를 **그대로** 넣는다. 다듬거나 보태지 않는다. 코드 위치(파일 · 행)는 작업자가 다시 확인하고, 행이 다르면 행만 고치고 보고에 적는다. 숫자는 운영 기록이라 작업자가 확인할 수 없다 — 고치지 않는다.

```
<h2 id="issues-review-1204">2026-12-04 전체 점검</h2>
<p>2026-12-04에 큐가 빈 틈에 한 점검이다. 숫자는 운영 기록(planner · planner-cx, 12-02 이후)에서 잰 것이고, 후보와 순서는 에이전트의 의견이다. 사용자가 아직 정하지 않았다.</p>
<p>이 절의 숫자는 모두 <em class="issues-src">에이전트가 알려 준 것</em>이다(에이전트가 운영 DB를 읽기 전용으로 열어 잰 것 — 저장소로 확인할 수 없다). 코드 위치는 이 탭의 기준 커밋으로 확인한 것이다.</p>

<h3 id="issues-review-1204-measured">잰 것</h3>
<ul>
<li><strong>작업당 막힘</strong>: 반영된 69개가 평균 1.45번 · 중앙값 1번 막혔다(0번 18 / 1번 36 / 2번 8 / 3번 이상 7). 2026-12-04에 반영된 26개는 평균 1.04번.</li>
<li><strong>막힘 116건의 종류</strong>(반영 · 취소된 작업): 검토자가 돌려보냄 87(75%), 검증 실패 14(그중 시간 초과뿐 7), 보호 경로 승인 8, 기준 브랜치와 충돌 6, 그 밖 1(앞 작업 취소). 막힘이 많은 다섯 작업이 54건(47%)이다.</li>
<li><strong>반영까지 걸린 시간</strong>(만든 때 → 반영): 중앙값 약 31분, 평균 약 62분.</li>
<li><strong>작업 생애 시간의 쓰임</strong>(반영된 70개, 합 72.3시간 — 작업마다 더한 것이라 벽시계 시간이 아니다): 결정 대기 34%(그중 18.7시간이 한 작업 <code>t_ww2bc9qc</code>의 보호 경로 승인 대기 — 그 작업을 빼면 약 6시간, 전체의 약 8%), 작업 23%, 시작 대기 21%(대부분 앞 작업을 기다린 것), 계정 한도 대기 12%, 리뷰 5%, 검증 4%.</li>
<li><strong>상한</strong>: 리뷰 회차 · 재시도(시도 상한) · 단계 제한 시간은 프로젝트 설정으로 바꾼다 — <code>iris project set &lt;p&gt; --max-review-rounds N</code> · <code>--max-attempts N</code> · <code>--timeout-min N</code>(<code>src/cli/main.ts</code> 447행, API · 웹 프로젝트 화면에도 있다). 운영 <code>planner</code> · <code>planner-cx</code>의 지금 값은 3 / 3 / 90분. 같은 저장소의 검증 동시 수 <code>verify_parallel</code>(기본 1, <code>src/core/settings.ts</code>)은 전역 설정으로, CLI(<code>iris settings --verify-parallel N</code>)와 API(<code>PATCH /api/settings</code>)에는 있으나 웹 설정 화면에는 칸이 없다(<code>web/src/pages/Others.tsx</code> 490행). 코드에 박힌 것 셋: 시간 초과 · 흔들림 의심 검증을 다시 돌리는 것은 작업 · 커밋마다 한 번(<code>src/engine/engine.ts</code> 827행), 리뷰 판정을 못 얻으면 두 번째에 멈춤(1015행), 시도 상한 하나를 작업자 실행 실패 · 기준 충돌 · 변경 없음 · 검증 실패가 함께 써 실패 종류별로 따로 셀 수 없음(<code>failAttempt</code>, 403행).</li>
<li><strong>동시 진행</strong>: 시스템은 전체 3개까지 나란히 돌린다(설정 <code>max_parallel</code> — 작업 · 검증 · 리뷰 · 반영 단계를 모두 센다, <code>engine.ts</code> 216행). 같은 프로젝트의 두 작업, 같은 저장소를 쓰는 두 프로젝트, 다른 저장소의 프로젝트 모두 나란히 돌 수 있다. 차례로 도는 것은 시스템 검증(저장소 경로마다 <code>verify_parallel</code>개 — <code>verifyWait</code>, 927행), 반영(프로젝트마다 하나 — 1138행), 나누기 사슬(앞 단계가 반영돼야 다음이 시작 — <code>src/core/order.ts</code> <code>spawnChain</code>)이다. 막아 주지 않는 것: 작업자가 스스로 돌리는 시험, 같은 파일을 고치는 작업끼리, 먼저 반영된 쪽 때문에 검증 · 리뷰를 다시 타는 것. 검증 차례가 생긴 뒤(2026-12-03 저녁 운영 서버 재시작 뒤) <code>npm test</code> 검증 85건에서, 다른 작업 단계가 같이 돌지 않을 때는 59건 중 시간 초과 1건, 하나가 같이 돌 때는 23건 중 8건이었다(시간 초과 9건 중 7건이 한 작업 <code>t_ww2bc9qc</code>라 표본이 치우침). <code>c414948</code>(<b>고38</b>) 뒤의 겹친 상태는 아직 재 보지 않았다.</li>
<li><strong>쓰이지 않는 기능</strong>: 멈춤 감독(감독 프로필을 정한 프로젝트가 없어 0번), 계정 넘김(꺼짐 — 작업자 · 검토자 프로필에 대체 계정이 없다), 웹훅 · Discord 알림(0번). 나누기는 <code>auto</code>로 켠 뒤 만든 작업 13개 중 1번 일어났다. 교훈은 127개가 6,052번 지시문에 실렸으나 &quot;도왔다&quot; 판정은 0번이다.</li>
</ul>

<h3 id="issues-review-1204-candidates">개선 후보</h3>
<p>점검에서 나온 후보다(에이전트 의견, 사용자가 아직 정하지 않음). 순서도 에이전트의 의견이다. 크기: 작음 = 작업 하나, 중간 = 두세 작업, 큼 = 그 이상. &quot;닿는 바람&quot;은 끊기지 않는 진행 · 결정이 한곳에 · 보이는 상태 · 기능이 실제로 쓰임 가운데 어디에 닿는지다([에이전트]의 판단).</p>
<div class="table"><table><thead><tr><th>후보</th><th>무엇</th><th>왜(근거)</th><th>크기</th><th>닿는 바람</th><th>사용자가 정할 것인지</th></tr></thead><tbody>
<tr><td>1</td><td>작업자가 돌리는 시험을 저장소 검증 차례에 세우기</td><td>위 &quot;동시 진행&quot;: 시간 초과 9건 중 8건이 다른 작업 실행과 겹친 때였다. 공통 지시문의 시험 줄(<b>고38</b>)은 글로 이를 뿐이다</td><td>중간</td><td>끊기지 않는 진행</td><td>—</td></tr>
<tr><td>2</td><td>시간 초과뿐인 검증 실패는 작업자에게 돌려보내지 않고 다시 검증</td><td>검증 실패 14건 중 7건이 시간 초과뿐이었다. 지금은 작업자에게 돌아가 시도 횟수를 쓴다(<code>failAttempt</code>)</td><td>작음</td><td>끊기지 않는 진행</td><td>—</td></tr>
<tr><td>3</td><td>작업 단계의 걸음 상한</td><td>200걸음 안팎 실행 3건(206 · 201 · 197걸음), 각 약 $10 ~ 15(API 단가 환산 추정 — 구독은 과금되지 않음). 작업자 실행 인자에 걸음 상한이 없고(<code>src/engine/runners/claude.ts</code>), 150걸음을 넘으면 이벤트 <code>run.long</code>만 남는다</td><td>작음</td><td>끊기지 않는 진행</td><td>—</td></tr>
<tr><td>4</td><td>리뷰가 수렴하게 하는 장치</td><td>막는 결함 140건 중 V-08이 50건, 2회차 뒤 새로 나온 막는 결함 37건</td><td>중간</td><td>끊기지 않는 진행</td><td>—</td></tr>
<tr><td>5</td><td>상태가 바뀔 때까지 기다리는 명령과 큐 멈춤 · 재개</td><td>에이전트가 감시 루프를 손으로 짰고 거짓 울림을 겪었다(<b>고32</b>). 작업 명령에 기다리기 · 멈춤이 없다(<code>src/cli/main.ts</code> 도움말)</td><td>중간</td><td>보이는 상태</td><td>—</td></tr>
<tr><td>6</td><td>한 화면 상태 보기(사슬이 선 뿌리 원인)와 상태별 누적 시간</td><td>앞 작업의 승인 대기로 289분 선 작업이 있었다(<code>t_xh87yqcr</code>). 위 &quot;작업 생애 시간&quot;은 이벤트를 손으로 쪼개 셌다</td><td>중간</td><td>보이는 상태</td><td>—</td></tr>
<tr><td>7</td><td>확인 요청 종류별 처리 권한과 처리자 기록</td><td>에이전트가 푼 보호 경로 승인 8건이 사용자 처리(<code>user:cli</code>)로 남아 가를 수 없다. 처리 함수는 처리자를 적기만 한다(<code>src/core/tasks.ts</code> <code>resolveInbox</code>)</td><td>작음</td><td>결정이 한곳에</td><td>무엇을 사람에게 남길지는 사용자가 정함</td></tr>
<tr><td>8</td><td>멈춤 감독 켜기</td><td>리뷰 상한 14건 중 12건이 &quot;한 번 더 고치기&quot;로 풀렸다. 감독 기능은 있으나 0번 쓰였다</td><td>작음</td><td>기능이 실제로 쓰임</td><td>사용자가 정함(<b>정5</b>)</td></tr>
<tr><td>9</td><td>계정 넘김 켜기 또는 에이전트 세션과 작업자 계정 나누기</td><td>계정 한도 대기 8.7시간. 작업자 프로필에 대체 계정이 없다</td><td>작음</td><td>끊기지 않는 진행</td><td>사용자가 정함(<b>정4</b>)</td></tr>
<tr><td>10</td><td>코드에 박힌 상한 셋을 설정으로, <code>verify_parallel</code>을 웹 설정 칸에</td><td>위 &quot;상한&quot;</td><td>작음</td><td>결정이 한곳에</td><td>—</td></tr>
<tr><td>11</td><td>프로젝트별 · 저장소별 동시 수 설정</td><td>지금은 전체 3개 하나뿐이다</td><td>중간</td><td>끊기지 않는 진행</td><td>—</td></tr>
<tr><td>12</td><td>고치는 파일이 겹치는 작업을 떼어 놓기</td><td>다시 올리기(rebase) 61건 중 충돌 7, 충돌로 작업자에게 돌아간 것 6. 지금은 에이전트가 앞 작업(<code>--after</code>)으로 한 줄로 세워 피한다</td><td>큼</td><td>끊기지 않는 진행</td><td>—</td></tr>
<tr><td>13</td><td>같은 저장소를 쓰는 두 프로젝트의 반영 줄 묶기</td><td>반영 차례가 프로젝트마다라 같은 순간 반영하면 늦은 쪽이 확인함(<code>merge_blocked</code>)으로 간다(<code>engine.ts</code> 1138 · 1143행). 운영에서 난 적 0건이라 마지막</td><td>작음</td><td>끊기지 않는 진행</td><td>—</td></tr>
<tr><td>14</td><td>교훈의 &quot;도왔다&quot; 판정 정리</td><td>판정 없는 쓰임 5,316건, &quot;도왔다&quot; 0</td><td>중간</td><td>기능이 실제로 쓰임</td><td>—</td></tr>
<tr><td>15</td><td>실행 중인 작업을 취소할 때 확인</td><td><code>iris task cancel</code>은 실행 중이어도 묻지 않고 취소한다(<code>src/cli/main.ts</code> 695 ~ 697행)</td><td>작음</td><td>끊기지 않는 진행 · 보이는 상태</td><td>—</td></tr>
<tr><td>16</td><td>큰 문서 작업은 절별로 나눠 올리기(일하는 방식 — 코드 변경 아님)</td><td>문서 작업 하나가 197걸음을 돌아 한도를 크게 썼다</td><td>작음</td><td>끊기지 않는 진행 · 기능이 실제로 쓰임</td><td>—</td></tr>
</tbody></table></div>
```

## 하지 않을 것
- **고치는 곳은 `docs/handoff/index.html`의 둘째 탭("문제와 개선", `id="issues"`) 안의 위 목록뿐이다. 그 밖은 한 글자도 바꾸지 않는다.** 첫째 탭("인수인계 문서" — d5가 이미 맞췄다), 셋째 탭("Claude Code 하네스", `id="claude-code"`), 탭 틀(`<input class="tab-radio">` 줄들 · `.tabbar`), `<head>` · `<style>` · 주석, 스크립트는 건드리지 않는다. 새 CSS 클래스를 만들지 않는다.
- 파일이 크다(약 368KB). **파일 전체를 다시 쓰지 않는다.** 바꿀 줄만 찾아 고친다(편집 도구의 문자열 바꾸기).
- 기존 번호를 다시 매기지 않는다. 위에 없는 고 · 남 · 정 줄의 내용은 고치지 않는다. "되풀이된 원인"에는 위 5의 번호 바꿈 말고 새 번호 · 새 원인을 더하지 않는다.
- 새 절의 글을 다듬거나 보태지 않는다. 후보의 순서를 바꾸지 않는다. 후보를 "사용자 결정"이나 "할 일로 정해짐"으로 적지 않는다.
- `docs/HANDOFF.md`, `README.md`, `docs/working-rules.md`, 코드 · 시험을 고치지 않는다.
- "운영자"라는 낱말을 새로 쓰지 않는다. `docs/working-rules.md`의 `### 운영하는 쪽`처럼 코드가 찾는 제목을 인용할 때는 글자 그대로 둔다.
- 메일 주소 · IP 주소(`127.0.0.1` 말고) · 호스트 이름 · 토큰 · 비밀값 · 사용자 이름이 든 경로(`/Users/…`) · AI 계정 이름을 새로 넣지 않는다. 밖 링크를 더하지 않는다. 운영 중인 `~/.iris`를 읽지 않는다.
- 운영 커밋 자리에는 이 지시서 "운영 사실"에 적힌 커밋만 쓴다. 그 자리가 커밋이 아니라 중괄호 표시로 남아 있으면 지어 넣지 말고 멈추고 보고한다.

## 테스트
- 문서 작업이라 "테스트를 먼저 쓰고 실패를 본다"는 해당 없다. 새 시험을 쓰지 않는다. 페이지를 읽는 저장소 시험은 없다.
- `npm run typecheck`.
- 끝내기 전에 전체 `npm test`를 한 번. 시간 초과로 떨어진 파일이 있으면 그 파일만 다시 돌려 결과를 적는다.

## 끝난 상태 (작업자가 스스로 확인)
- `git diff --stat`에 `docs/handoff/index.html`과 이 지시서 사본(`docs/tasks/d6-handoff-page-review-section.md`)만 있다.
- 바뀐 줄이 모두 둘째 탭 안이다: `git diff -U0 docs/handoff/index.html | grep '^@@'`의 덩어리가 모두 `<section class="tab-panel" id="issues"` 줄 뒤, `<section class="tab-panel" id="claude-code"` 줄 앞이다.
- 줄 수: `grep -o "<td><b>고[0-9]*</b>" docs/handoff/index.html | wc -l` = 42 (전 34), `grep -o "<td><b>남[0-9]*</b>" … | wc -l` = 12 (전 14), `grep -o "<td><b>정[0-9]*</b>" … | wc -l` = 13. "한눈에"의 수와 같다.
- `grep -c "<strong>42</strong>고쳐진 문제" docs/handoff/index.html` = 1, `grep -c "<strong>12</strong>아직 남은 문제" …` = 1.
- 낡은 구절이 없다(각 0): "아직 그 문서에 없다", "운영 서버에는 <code>1081bb4</code>", "1081bb4..e23aacd", "다시 꺼져 있다", "지금: 승인 대기", "지금: 대기", "878d923</code> 기준으로 쓴 것".
- `grep -o "남8" docs/handoff/index.html | wc -l` = 1, `grep -o "남9" … | wc -l` = 1 (둘 다 "(예전 남N)"뿐).
- 새 절: `grep -c 'id="issues-review-1204"' …` = 1, `grep -c 'href="#issues-review-1204"' …` = 1, 후보 표의 `<tr><td>[0-9]*</td>` 줄이 16.
- 표가 깨지지 않았다: `grep -o "<tr>" … | wc -l`과 `grep -o "</tr>" … | wc -l`이 같고, 고치기 전보다 각각 23 늘었다(고 8줄 − 남 2줄 + 후보 표 머리 1줄 + 후보 16줄). 실제로 센 값을 보고에 적는다.
- 더한 줄에 "운영자"가 없다: `git diff docs/handoff/index.html | grep '^+' | grep -c 운영자` = 0.
- `grep -c "https\?://" docs/handoff/index.html`이 고치기 전과 같다.
- 페이지를 브라우저로 열어 볼 수 있으면(이 환경에 Playwright와 Chromium이 있으면) "문제와 개선" 탭을 눌러 목차의 `#issues-review-1204` 링크가 되고, 새 표가 깨지지 않고, 콘솔 오류가 없는지 본다. 못 했으면 못 했다고 적는다.

## 보고에 적을 것
- 고친 줄(번호별), 새로 넣은 줄, 위 grep 전후 값, `<tr>` · `</tr>` 수.
- 코드 위치(행)를 고친 곳, 지시서와 코드가 다른 곳.
- `npm run typecheck` · `npm test` 결과 수, 브라우저로 본 결과.
- 탭 안에서 본, 고치지 않은 어긋남.
