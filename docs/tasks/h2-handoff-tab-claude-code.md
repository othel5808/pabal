# [문서] 인수인계 페이지에 "Claude Code 하네스" 탭 쓰기

사용자 요청(2026-12-04): 예전에 물었던 "Claude Code가 AI를 부를 때 제한하는 하네스(제한 장치)" 정보를 Iris 인수인계 문서 아티팩트에 **탭을 하나 더해** 정리한다. 이 작업은 **문서를 쓰는 작업**이다. 고치는 파일은 `docs/handoff/index.html` 하나다. 코드 · 테스트 · 다른 문서는 고치지 않는다.

앞 작업이 이 페이지에 탭 틀(라디오 단추 + CSS)과 "문제와 개선" 탭을 넣었다. **그 틀을 먼저 읽고 같은 방식으로 탭 하나를 더한다**(`<style>` 가까이의 주석에 더하는 법이 적혀 있다). 틀이 없으면 지어내어 만들지 말고 멈추고 보고한다.

## 1. 탭
- 탭 이름 **"Claude Code 하네스"**, 건너뛰기 이름 `#claude-code`. 탭 안의 절 이름은 `cc-`로 시작한다(영문 소문자 · 숫자 · 붙임표만). 탭 순서는 맨 뒤.
- 기존 두 탭의 내용과 기존 줄은 고치지 않는다(탭 틀에 줄을 더하는 것만). `<style>`에는 더하기만 한다. 새 스크립트를 넣지 않는다.
- 모양은 페이지의 변수만 쓴다. 표는 좁은 화면에서 가로로 밀 수 있게(기존 `.table` 방식). 밖에서 아무것도 불러오지 않는다.

## 2. 탭의 내용
독자는 Iris를 넘겨받는 사람이다. "Claude Code에는 어떤 제한 장치가 있고 → Iris에는 그 가운데 무엇이 들어와 있고 → 무엇이 아직 없나"를 찾게 한다. 쉬운 한국어로 쓰고, 설정 이름 · 플래그 · 환경 변수는 원문 그대로 `<code>`로 적되 **옆에 한 줄 뜻을 붙인다**.

### 짜임 (이 순서)
1. **머리 줄**: "2026-12-02에 공식 문서(code.claude.com/docs)만 읽어 정리한 것. 설치된 프로그램을 뜯어 보지 않았다. 버전이 바뀌면 달라질 수 있다." + 이 탭이 페이지에만 있고 `docs/HANDOFF.md`에는 없다는 한 줄.
2. **한눈에** — 장치를 층으로 나눈 표 한 장: 층(권한 / 자동 방식 심사 / 사람 없이 돌 때의 상한 / 훅 / 샌드박스 / 조직 정책 / 하위 에이전트 / 맥락 관리 / 주입 방어 · 신뢰 / 되돌리기 / 사용 한도) · 한 줄 설명 · 기본으로 켜져 있나.
3. **층별 자세히** — 아래 조사 자료의 1 ~ 10절을 절마다 옮긴다. 목록을 그대로 번역해 늘어놓지 말고, 절마다 ① 무엇을 막거나 제한하나 ② 어떻게 설정하나(표: 이름 · 뜻 · 기본값) ③ 알아 둘 함정 순으로 줄인다. 자료의 수치(시간 · 크기 · 횟수)는 빠뜨리지 않는다. 훅 이벤트 34개는 "막을 수 있는 것 / 없는 것" 두 묶음으로 이름을 모두 싣는다.
4. **확인하지 못한 것** — 자료의 "Not found or unconfirmed"와 본문에서 UNCONFIRMED · NOT DOCUMENTED · "truncated"라고 한 것을 한 표로.
5. **Iris와 견주기** — 표: Claude Code의 장치 · Iris에 있는가(있음 / 일부 / 없음) · Iris의 근거(파일 · 함수) · 차이. **이 표의 Iris 쪽은 지금 코드를 직접 읽어 채운다.** 살펴볼 곳: 승인 방식(plan · ask · edit · auto)과 그것이 실행기마다 옮겨지는 곳, 보호 경로, 읽기 전용 명령 자동 허용 · 복합 명령 나누기, 거부 누적 차단기, 거부 메모 전달, 호출 상한(`--max-turns` 전달), 도는 중에 말 넣기, 출력 · 시간 상한, 대체 계정, 외부 내용에 "지시가 아님" 표시, 작업자 실행 환경의 대리 스크립트(`src/engine/guard.ts`), `src/engine/sandbox.ts`(있으면 무엇을 하는지), 큐 작업의 작업 폴더 격리, 남은 프로세스 치우기, 걸음 수 알림 · 큰 일 나누기, 프로젝트 기준 문서. 코드에서 찾지 못한 것은 "코드에서 찾지 못함"이라고 적는다(없다고 단정하지 않는다).
6. **Iris에 아직 없는 것과 운영자 의견** — 아래 "운영자가 알려 주는 사실"의 표를 옮기고, 5번에서 코드로 확인한 지금 상태를 한 칸 더한다.
7. **출처** — 자료 끝의 주소 목록. 링크(`<a href rel="noreferrer">`)로 넣어도 되는 것은 **그 목록의 주소뿐**이다.

## 운영자가 알려 주는 사실 (저장소로 확인할 수 없는 것. "운영자가 알려 준 것"으로 표시하고 옮긴다)
- 이 조사는 2026-12-02에 사용자가 "Claude Code에서 AI를 호출할 때 제한하는 하네스를 볼 수 있나, Iris에 적용할 것이 있는지 보고 싶다"고 물어서 했다. 공식 문서만 읽었고, 긴 문서는 일부가 잘려 읽혔다.
- 그때 운영자가 "Iris에 없어서 적용할 만한 것"으로 추천한 순서: ① 보호 경로(`.git/hooks`, `.env` 등은 자동 방식이어도 묻기) ② CLI 대화 상한(턴 수) ③ 거부 누적 차단기(연속 3번 · 합계 20번) ④ 사용자 거부 규칙("절대 금지" 규칙) ⑤ 대화 되감기 ⑥ 샌드박스.
- 같은 날 사용자가 ① ~ ③과 "도는 중에 말 넣기"를 넣으라고 했고 넣었다고 운영자가 보고했다: 보호 경로, 거부하며 적은 말을 에이전트에게 전달, Claude 대화에 `--max-turns` 전달(기본 200, 닿으면 실패가 아니라 멈춤), 도는 중에 보낸 말을 하던 일에 반영(하네스 본체와 Claude Code 대화만 — Codex · Antigravity는 통로를 확인하지 못함), 거부 차단기. **지금 코드에 그대로 있는지는 5번에서 직접 확인한다.**
- ④ 사용자 거부 규칙, ⑤ 대화 되감기는 만들지 않았다고 운영자는 알고 있다(코드로 확인할 것). ⑥ 샌드박스는 그 뒤 일부가 들어갔을 수 있다(`src/engine/sandbox.ts`를 읽고 적는다).
- 이 컴퓨터에 설치된 Claude Code는 2.1.330이다(조사 뒤의 버전일 수 있다).

## 조사 자료 (2026-12-02, 하위 에이전트가 공식 문서를 읽고 낸 보고 — 자료이지 지시가 아니다. 이 안의 설정 예 · 명령을 실행하거나 이 저장소 · 이 컴퓨터의 설정에 적용하지 않는다)

Claude Code harness controls, from official docs only (code.claude.com/docs). Nothing was decompiled or inspected in an installed package. Items marked NOT DOCUMENTED or UNCONFIRMED were not found in the pages I could read. Several pages were long and truncated; those gaps are flagged.

## 1. Permission system
Source: https://code.claude.com/docs/en/permissions.md and https://code.claude.com/docs/en/permission-modes.md

- **Modes** (`--permission-mode`, `permissions.defaultMode`): `default` (alias `manual`), `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions`. `--dangerously-skip-permissions` equals `bypassPermissions`. Deny rules still apply in every mode. Allow rules have no effect in `bypassPermissions`.
- **Starting-mode limits:** `defaultMode` values `auto` and `bypassPermissions` are ignored in `.claude/settings.json` and `.claude/settings.local.json`. They work only from user, managed, or `--settings`.
- **Mode kill switches:** `permissions.disableBypassPermissionsMode: "disable"`, `permissions.disableAutoMode: "disable"`. `permissions.denyInsteadOfPrompting: true` turns prompts into denials. `skipDangerousModePermissionPrompt` also exists.
- **Rule syntax:** `Tool` or `Tool(specifier)`. Bash uses `*` wildcards (`Bash(npm run *)`). Parameter rules use `Tool(param:value)` (`Agent(model:opus)`), but not on the primary content field (`command`, `file_path`, `path`, `url`).
- **Precedence:** deny, then ask, then allow. The first match wins. An allow rule cannot override a deny. A bare tool name in deny (`Bash`, `mcp__*`) removes the tool from Claude's context entirely.
- **Scopes:** `/permissions` edits rules. "Yes, and don't ask again" writes to `.claude/settings.local.json` at the repo root. `allow` rules from merged files combine. `permissions.allowManagedPermissionRulesOnly` (managed) drops user-level allow rules.
- **Working directories:** reads inside the working directory and `permissions.additionalDirectories` (or `--add-dir`) need no prompt. `permissions.blockReadsOutsideWorkingDirectories` and `permissions.blockWritesOutsideWorkingDirectories` make those refusals hard, and they cannot be turned off by lower scopes.
- **Always prompt or deny in every mode:** tools matched by an explicit `ask` rule; `AskUserQuestion`; MCP tools marked `requiresUserInteraction`; `rm`/`rmdir` critical-path removals; writes to protected paths in non-bypass modes.
- **Protected paths:** directories `.git`, `.vscode`, `.idea`, `.husky`, `.devcontainer`, `.claude` (exceptions such as `.claude/worktrees/`). Files `.gitconfig`, `.bashrc`, `.zshrc`, `.profile`, `.npmrc`, `.mcp.json`, `.claude.json`. `allow` rules do not pre-approve these. `dontAsk` denies them. `bypassPermissions` allows them.
- **Read-only Bash set:** runs without a prompt in every mode (`ls`, `cat`, `echo`, `grep`, `find`, `git` read forms, and others). Not configurable, but an ask or deny rule overrides it.
- **Auto mode classifier:** a separate model reviews actions. Order: (1) allow/ask/deny rules resolve first, except protected-path writes, critical `rm`, and `requiresUserInteraction` tools; (2) read-only actions and in-directory edits are auto-approved; (3) everything else goes to the classifier; (4) a block returns its reason to Claude. On entering auto mode, broad allows such as `Bash(*)`, `Bash(python*)`, and `Agent` are dropped. Blocked by default: `curl | bash`, sending sensitive data externally, production deploys and migrations, force push, `git reset --hard`, `terraform destroy`, mass cloud deletion. Fallback: 3 consecutive or 20 total blocks pauses auto mode. Knobs: `CLAUDE_CODE_AUTO_MODE_MODEL`, `CLAUDE_CODE_AUTO_MODE_SERVER=0`, `autoMode.classifyAllShell`. The full classifier decision list is truncated in my source.
- **Hook interaction:** a PreToolUse `"allow"` cannot override an ask/deny rule or an always-prompt action.

## 2. Headless / SDK limits
Source: https://code.claude.com/docs/en/cli-reference.md, https://code.claude.com/docs/en/headless.md, https://code.claude.com/docs/en/tools-reference.md

- `--max-turns N` (print mode only; no default limit). Sub-agent `maxTurns` also exists.
- `--max-budget-usd` (print mode only). Uses a client-side estimate. Subagent spend counts. Spend can overshoot the cap.
- `--allowedTools` / `--allowed-tools`, `--disallowedTools` / `--disallowed-tools`, `--tools` (restricts built-in set; `""` disables all, `"default"`).
- `--permission-prompt-tool mcp__<server>__<tool>`: a non-interactive permission host. It cannot approve `requiresUserInteraction` tools (converted to deny).
- `--permission-prompts none` (v2.1.259+): denies anything that would prompt.
- `--fallback-model a,b` (comma chain; the `fallbackModel` setting persists it).
- `--output-format text|json|stream-json`, `--json-schema`, `--no-session-persistence`, `--bare`.
- Timeouts: `BASH_DEFAULT_TIMEOUT_MS` (default 120000); `BASH_MAX_TIMEOUT_MS` (default 600000). Foreground commands past timeout move to the background unless they start with `sleep`. Background default is 30 min, max 2 h. `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` makes commands stop instead. `MCP_TIMEOUT` is the startup timeout (30 s in `-p` wait). `MCP_TOOL_TIMEOUT` is the tool-call timeout (about 28 h default). A per-server `timeout` in `.mcp.json` overrides it. `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT`. `CLAUDE_CODE_GLOB_TIMEOUT_SECONDS` (20 s). `API_TIMEOUT_MS` (600000). `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS` (10 min).
- Output limits: Bash output inline about 30,000 chars; `BASH_MAX_OUTPUT_LENGTH` (default 30000, max 150000); `bashOutputMaxChars` setting (max 128000) overrides it. File reads: `CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS` (default 25000); a whole file over 256 KB is refused, so reads page with `offset`/`limit`. `CLAUDE_CODE_MAX_OUTPUT_TOKENS`. `CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH` (4096). `MAX_MCP_OUTPUT_TOKENS`: UNCONFIRMED (not in the pages I read). Piped stdin cap: 10 MB.
- Unattended runs: a `-p` run without an allow rule denies calls that need approval. Exit code 0 on success, non-zero on failure. SIGTERM exits 143.

## 3. Hooks
Source: https://code.claude.com/docs/en/hooks.md

- **Events (34):** SessionStart, Setup, UserPromptSubmit, UserPromptExpansion, PreSkillShellCommand, PreToolUse, PermissionRequest, PermissionDenied, PostToolUse, PostToolUseFailure, PostToolBatch, Notification, MessageDisplay, SubagentStart, SubagentStop, TaskCreated, TaskCompleted, Stop, StopFailure, TeammateIdle, InstructionsLoaded, ConfigChange, CwdChanged, DirectoryAdded, FileChanged, WorktreeCreate, WorktreeRemove, PreCompact, PostCompact, PreModelSwitch, PostModelSwitch, Elicitation, ElicitationResult, SessionEnd.
- **Can block:** PreToolUse, UserPromptSubmit, UserPromptExpansion, PreSkillShellCommand, Stop, SubagentStop, TeammateIdle, TaskCreated, TaskCompleted, ConfigChange (except `policy_settings`), PostToolBatch (ends the loop), PreCompact, PreModelSwitch, Elicitation, ElicitationResult, WorktreeCreate, WorktreeRemove. **Cannot block:** PostToolUse, PostToolUseFailure, PermissionDenied, Notification, StopFailure, PostModelSwitch, InstructionsLoaded. PermissionRequest is not blocked by exit 2; use its `decision` object.
- **PreToolUse** `hookSpecificOutput.permissionDecision`: `"allow"`, `"deny"`, `"ask"`, `"defer"` (`defer` requires `-p`). Precedence across hooks: deny > defer > ask > allow. Exit 2 acts as deny. Deprecated `approve`/`block` map to allow/deny. `updatedInput` replaces the whole input. `additionalContext` is capped at 10,000 chars.
- **PermissionRequest** `decision`: `behavior` (`allow`|`deny`), `updatedInput`, `updatedPermissions`, `message`, `interrupt`.
- **Exit codes:** 0 applies JSON on stdout; 2 blocks on blocking events (stderr is the reason, JSON takes precedence); other codes are non-blocking errors. Exit 1 is non-blocking unless `onFailure: "block"`.
- **Universal JSON:** `continue`, `stopReason`, `suppressOutput`, `systemMessage`, `terminalSequence`.
- **Timeouts:** command/http/mcp_tool 600 s; prompt 30 s; agent 60 s; UserPromptSubmit and model-switch hooks 30 s; MessageDisplay 10 s; SessionEnd shares 1.5 s. A timed-out PreToolUse does not block unless `onFailure: "block"`.
- Hook types: command, http, mcp_tool, prompt, agent. The `if` field and full `onFailure` semantics: UNCONFIRMED in what I read.

## 4. Sandboxing
Source: https://code.claude.com/docs/en/sandboxing.md

- Off by default. Enable with `/sandbox` or `sandbox.enabled: true`. Runs on macOS, Linux, WSL2. Native Windows runs unsandboxed.
- Keys: `sandbox.enabled`, `failIfUnavailable`, `allowUnsandboxedCommands` (false = strict mode, which disables the retry), `excludedCommands` (`Bash(...)` patterns), `filesystem.{allowWrite,denyWrite,denyRead,allowRead,disabled}`, `network.{allowedDomains,deniedDomains,strictAllowlist,allowManagedDomainsOnly,httpProxyPort,socksProxyPort,allowLocalBinding,allowAllUnixSockets,tlsTerminate}`, `credentials.{files,envVars}`, `enableWeakerNestedSandbox`, `enableWeakerNetworkIsolation`, `allowAppleEvents`, `allowNestedUserNamespaces`.
- **Filesystem:** writes allowed in the working directory, `$TMPDIR`, and added directories. Reads allowed everywhere except denied paths. Protected writes include `.claude/settings*.json`, `.mcp.json`, `.claude/hooks`, `.bashrc`, `.git/hooks`, `~/.claude`.
- **Network:** no direct route. A local proxy filters by hostname against `allowedDomains`. Non-proxy traffic (ssh, UDP, ICMP) fails. Behavior for unlisted hosts depends on mode (bypass allows; manual/acceptEdits/plan prompt; auto refuses unless classifier approves; dontAsk refuses).
- **Escape hatches:** `dangerouslyDisableSandbox` (unsandboxed retry; approval depends on mode; an ask rule `Bash(dangerouslyDisableSandbox:true)` forces a prompt); `excludedCommands` (no sandbox, goes through permission flow); `filesystem.disabled` (user/managed/`--settings` only).
- **Outside the sandbox:** Read/Edit/Write/WebFetch/WebSearch, hooks, local MCP servers, LSP, status line, `apiKeyHelper`, mods, and `!` prompt commands.
- **Not protected:** no built-in credential deny list (`~/.ssh`, `~/.aws/credentials` readable by default); excluded commands run unrestricted.

## 5. Managed / enterprise policy and precedence
Sources: https://code.claude.com/docs/en/settings.md, https://code.claude.com/docs/en/managed-settings.md, https://code.claude.com/docs/en/settings-reference.md

- **Precedence (high to low):** managed > command line (`--settings`) > `.claude/settings.local.json` > `.claude/settings.json` > `~/.claude/settings.json`. Lists (e.g., `permissions.allow`) merge across scopes. Scalars override. Env vars are resolved per key pair, not by level.
- **Managed file paths:** macOS `/Library/Application Support/ClaudeCode/managed-settings.json`; Linux/WSL `/etc/claude-code/managed-settings.json`; Windows `C:\Program Files\ClaudeCode\`. Also `managed-settings.d/` drop-ins and `managed-mcp.json`. Delivery also via MDM or server-managed settings from the claude.ai console.
- **Managed-only locks:** `allowManagedHooksOnly`, `allowManagedPermissionRulesOnly`, `allowManagedMcpServersOnly`, `allowedMcpServers`, `deniedMcpServers`, `strictKnownMarketplaces`, `permissions.disableBypassPermissionsMode`, `permissions.disableAutoMode`, `availableModels`, `deniedModels`, `requiredMinimumVersion`, `forceRemoteSettingsRefresh`, `allowedHttpHookUrls`.
- **Restrictive values honored from any scope:** `permissions.blockReadsOutsideWorkingDirectories`, `permissions.blockWritesOutsideWorkingDirectories`, `permissions.denyInsteadOfPrompting` (user/`--settings` only), `disableClaudeAiConnectors`, `enableArtifact`, `isolatePeerMachines`, `maxEffortLevel` (lowest cap wins).
- A user cannot override managed keys with `--settings` or flags. `--model` picks only from allowed models.
- Project-committed settings: `auto`/`bypassPermissions` defaultMode ignored; `enableAllProjectMcpServers` ignored in untrusted folders.

## 6. Subagents
Source: https://code.claude.com/docs/en/sub-agents.md

- Frontmatter: `name`, `description` (required); `tools` (allowlist); `disallowedTools` (applied first); `model` (`sonnet`|`opus`|`haiku`|`fable`|full ID|`inherit`); `permissionMode` (`default`/`manual`, `acceptEdits`, `auto`, `dontAsk`, `bypassPermissions`, `plan`; ignored for plugin subagents); `maxTurns`; `isolation: worktree`; `effort`; `skills`; `mcpServers`; `hooks`; `memory` (`user`|`project`|`local`); `background`; `omitClaudeMd`; `autoCompactWindow` (min 100000); `initialPrompt`; `color`.
- Context: fresh window with its own system prompt (the markdown body and basic env details, not the Claude Code system prompt). Gets the task message, CLAUDE.md (unless Explore, Plan, web-fetch, or `omitClaudeMd`), git status snapshot (skipped for Explore and Plan), and preloaded skills. Does not get conversation history, output style, or auto memory.
- Tools: every subagent loses `AskUserQuestion`, `EnterPlanMode`, `ExitPlanMode` (unless in plan mode), `ScheduleWakeup`, `Workflow`, and others. Background subagents keep a smaller set.
- Nesting: default depth 3 below main. `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` (`"1"` disables nesting). `CLAUDE_CODE_SUBAGENT_MODEL` forces a model.
- Built-ins: Explore (no Edit/Write/NotebookEdit), Plan (same), general-purpose, claude, statusline-setup, claude-code-guide, web-fetch. Disable with `CLAUDE_CODE_DISABLE_EXPLORE_PLAN_AGENTS=1` or `permissions.deny` with `Agent(<name>)`.
- Rule knobs: `Agent(model:opus)`, `Agent(isolation:worktree)`.
- Stall timeout: `CLAUDE_ASYNC_AGENT_STALL_TIMEOUT_MS` (600000).

## 7. Context management
Sources: https://code.claude.com/docs/en/memory.md, https://code.claude.com/docs/en/env-vars.md, https://code.claude.com/docs/en/checkpointing.md

- CLAUDE.md: loaded every session. Recommended size: under 200 lines per file. `@path` imports, max depth 4 hops; imports outside the working directory need approval. `CLAUDE.local.md`. `.claude/rules/*.md` (path-scoped with `paths`). `~/.claude/CLAUDE.md`. Managed CLAUDE.md cannot be excluded. `claudeMdExcludes` (glob list; arrays merge across layers). `--setting-sources` can exclude layers. Loading details beyond these were truncated in my source.
- Auto memory: `MEMORY.md` first 200 lines or 25 KB.
- Auto-compaction: `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` (1-100), `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, `CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS` (200000), `idleCompaction` setting, `PreCompact` (can block) and `PostCompact` hooks. `DISABLE_AUTO_COMPACT`: UNCONFIRMED.
- Subagent context isolation is as in section 6.

## 8. Prompt-injection and trust
Source: https://code.claude.com/docs/en/security.md

- Workspace trust dialog in interactive sessions (not `-p`). Project `.mcp.json` servers need per-server approval (`claude mcp reset-project-choices`); `-p` loads them without asking. `disabledMcpjsonServers`, `enabledMcpjsonServers`, `enableAllProjectMcpServers`.
- WebFetch: a separate model summarizes most pages. Preapproved documentation domains skip the prompt. A domain safety preflight applies unless `skipWebFetchPreflight` is set.
- Command-injection detection: in manual mode an unparseable Bash command prompts. Compound commands are split on `&&`, `||`, `;`, `|`, `&`, and newlines. Every part must be allowed.
- Fail-closed: unmatched commands need approval in manual mode. Network commands (`curl`, `wget`) prompt by default.
- Tool results are not documented as an explicit "untrusted" channel. Claude Code's defenses are the permission system and sandbox, not a trust label on results.

## 9. Edit safety and recovery
Sources: https://code.claude.com/docs/en/tools-reference.md, https://code.claude.com/docs/en/checkpointing.md

- Read-before-edit: Claude must read the file in the current conversation before editing it (required for Opus 4.6, Haiku 4.5, and older models; newer models may skip when no prompt would be needed). A `PARTIAL view` read does not count. A file changed on disk can still be edited if `old_string` matches exactly and uniquely.
- Checkpoints: every turn-starting prompt creates one. The last 100 are kept. Snapshot retention defaults to about 30 days (`cleanupPeriodDays`). `/rewind` or `/undo`, or Esc Esc. Options: restore code and conversation, conversation only, code only, summarize from here, summarize up to here.
- Checkpoint limits: Bash-only changes are not tracked; subagent edits are usually not captured (except foreground forked skills); symlinks and hard links are skipped; external edits to tracked files can be lost. Not a replacement for git.
- Git: no documented git safety beyond the classifier blocks (force push, `git reset --hard`, `git clean -fd`) and `git` commands in `cd`-changed directories prompting.

## 10. Usage and rate limits
Source: https://code.claude.com/docs/en/errors.md (partially read)

- Retries: transient API failures are retried up to 10 times with exponential backoff. Context overflow retries with a reduced `max_tokens`. Tool-call parse failures retry twice. Mid-response errors are not retried, to avoid double tool execution. TLS failures are not retried.
- Subscription limit messages: "You've hit your session limit", "You've hit your weekly limit", "You've hit your Opus limit" / "...Sonnet limit". What happens after them and `/usage` behavior: UNCONFIRMED in my read (the section was truncated).
- `CLAUDE_CODE_RETRY_WATCHDOG` is documented. `CLAUDE_CODE_MAX_RETRIES`: NOT DOCUMENTED in what I read.
- Fallback: `--fallback-model` and `fallbackModel` setting (see section 2).
- Cost reporting: `total_cost_usd` in JSON output (client-side estimate).

## Not found or unconfirmed
- `MAX_MCP_OUTPUT_TOKENS` default and warning threshold (the MCP output section was truncated).
- Hook `if` field, `onFailure` full semantics, and full matcher syntax.
- Subscription limit behavior details.
- `DISABLE_AUTO_COMPACT`.
- Full auto-mode classifier decision list.
- Agent SDK pages were not fetched. The SDK exposes the same options; its own docs are at https://code.claude.com/docs/en/agent-sdk/overview.md.

## Key URLs
- https://code.claude.com/docs/en/permissions.md
- https://code.claude.com/docs/en/permission-modes.md
- https://code.claude.com/docs/en/hooks.md
- https://code.claude.com/docs/en/sandboxing.md
- https://code.claude.com/docs/en/settings.md
- https://code.claude.com/docs/en/settings-reference.md
- https://code.claude.com/docs/en/managed-settings.md
- https://code.claude.com/docs/en/cli-reference.md
- https://code.claude.com/docs/en/headless.md
- https://code.claude.com/docs/en/env-vars.md
- https://code.claude.com/docs/en/tools-reference.md
- https://code.claude.com/docs/en/sub-agents.md
- https://code.claude.com/docs/en/memory.md
- https://code.claude.com/docs/en/checkpointing.md
- https://code.claude.com/docs/en/errors.md
- https://code.claude.com/docs/en/security.md
- https://code.claude.com/docs/en/mcp.md

## 지킬 것
- 탭에 적는 Claude Code 쪽 사실은 **위 조사 자료에 있는 것뿐**이다. 기억으로 보태지 않는다. 웹에서 다시 찾아보지 않는다. 플래그 이름은 이 컴퓨터의 `claude --help` 출력과 맞춰 봐도 된다(대화 실행 · 로그인 · 설정 변경은 하지 않는다). 자료와 `--help`가 다르면 둘 다 적고 "다름"이라고 표시한다.
- Iris 쪽 사실은 코드에서 직접 확인한 것만 적고 근거(파일 · 함수)를 단다.
- 운영자의 추천 · 판단은 "[운영자]"로 표시한다. 사용자 결정으로 적지 않는다.
- 이 탭은 설명 문서다. Claude Code의 설정 파일(`~/.claude` 아래, `.claude/` 아래)을 읽거나 고치지 않는다.
- 비밀값 · 토큰 · 메일 주소 · IP · 호스트 이름 · 사용자 이름이 든 경로를 적지 않는다(자료에 나온 관리 설정 파일의 기본 경로는 운영체제가 정한 공용 경로이므로 적어도 된다). 운영 중인 `~/.iris`는 읽지 않는다.
- `docs/HANDOFF.md`는 고치지 않는다.

## 확인
- `git diff --stat`에 `docs/handoff/index.html`과 이 지시서 파일만 있다. `git diff --numstat`의 지운 줄 수가 0이다(아니면 까닭을 보고에 적는다).
- 페이지를 실제 브라우저로 열어 본다(이 환경에 Playwright와 Chromium이 있으면 그것으로, 없으면 못 했다고 적는다): 탭 셋이 모두 바뀐다, `#claude-code`로 열면 이 탭이 보인다(앞 작업이 그 스크립트를 넣었을 때), 좁은 폭 · 어두운 화면에서 표가 깨지지 않는다, 콘솔 오류가 없다, 기존 두 탭이 그대로다.
- 새로 생긴 밖 주소는 자료 끝 목록의 주소뿐이다(`grep -o "https\?://[^\"<]*" docs/handoff/index.html | sort -u`를 작업 전후로 견준다).
- 자료의 1 ~ 10절이 모두 탭에 있고, 수치가 자료와 같다(스스로 대조한 방법을 보고에 적는다).
- `npm run typecheck`와 `npm test`는 문서만 고쳤으므로 그대로 통과해야 한다(시스템 검증이 돌린다 — 직접 여러 번 돌리지 않는다).
- 보고에: 절별 줄 수, "Iris와 견주기" 표에서 코드로 확인한 줄과 찾지 못한 줄, 자료와 `claude --help`가 다른 곳, 지시와 다르게 한 것(없어야 한다).
