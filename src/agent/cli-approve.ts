// CLI 대화와 Iris를 잇는 도구 서버(MCP). 두 가지를 한다.
//  1) 도구 승인을 Iris로 가져온다(approve).
//  2) 하네스 기능 — 진행 단계 목록·사용자의 할 일·사용자의 일정·사용자의 메일 읽기 · 초안 · 보내기 요청·과거 기록 찾기·기억·상호 검토·큐/일정 제안 — 을 CLI 안의 모델이 쓸 수 있게 내준다.
//
// 승인 다리:
// Claude Code는 사람에게 물을 수 없는 실행에서 승인이 필요한 도구 호출을 `--permission-prompt-tool`로 지정한 MCP 도구에 묻는다(공식 기능).
// 그 MCP 도구가 이 파일이다: 호출을 Iris의 동작 종류로 분류하고, 하네스 본체와 **같은 판정 함수**(decide)에 넣는다.
// 묻는 경우에는 확인함에 올리고 답을 기다린다 — 웹·CLI·Discord 버튼 어디서 답해도 같다.
//
// 이 프로세스는 Claude Code가 띄운다(표준 입출력으로 JSON-RPC를 주고받는다). 같은 데이터 홈의 DB를 직접 연다.
import { createInterface } from 'node:readline';
import type { Db, Row } from '../core/db.ts';
import { now } from '../core/util.ts';
import { emit } from '../core/events.ts';
import { getSession, patchSession, setSessionStatus } from '../core/sessions.ts';
import { addInbox } from '../core/tasks.ts';
import { recordToolCall } from '../core/usage.ts';
import { appVersion } from '../core/settings.ts';
import { denyRuleFor, recordDenyCommand } from '../core/deny-rules.ts';
import { allowKey, breakerText, breakerTripped, decide, noteDecision } from './permissions.ts';
import { classifyShell, insideHome, guardedPath, resolvePath, type ActionKind } from './tools.ts';
import { ALL_TOOLS } from './toolset.ts';
import { effectiveMode, effectiveYolo, planModeOf, requestHandoff } from '../core/handoff.ts';
import { requestMail } from '../gateway/mailbox.ts';
import { insideUploads } from '../core/attachments.ts';
import { proposeSchedule, proposeTask, recallHistory, rememberLesson, saveTodo, userTodoOp, TOOL_APPROVAL_OPTIONS, toolApprovalBody } from './harness-ops.ts';
import { fmtTime } from '../core/util.ts';
import { calendarRead, calendarWrite } from '../connect/agent-calendar.ts';
import { mailRead, emailDraft, emailSend, sessionReadMail, MAIL_WRITE_TOOLS, DRAFT_RESULT_MAX } from '../connect/agent-mail.ts';

export const APPROVE_TOOL = 'mcp__iris__approve';
/** CLI 안의 모델에게 내주는 하네스 도구(이름은 하네스 본체와 같다). CLI에서는 `mcp__iris__<이름>`으로 보인다. */
export const IRIS_CLI_TOOLS = ['todo', 'user_todo', 'calendar', 'calendar_write', 'email', 'email_draft', 'email_send', 'recall', 'remember', 'request_review', 'propose_task', 'propose_schedule', 'handoff', 'mail'] as const;
export const irisCliToolNames = (): string[] => IRIS_CLI_TOOLS.map((n) => `mcp__iris__${n}`);
const PROPOSAL_BUDGET = 3;

const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead', 'TodoWrite', 'TodoRead', 'Task', 'Agent', 'ExitPlanMode', 'Skill', 'ToolSearch']);
const NET_TOOLS = new Set(['WebFetch', 'WebSearch']);

/** Claude Code의 도구 호출을 Iris의 동작 종류로 옮긴다. 모르는 도구는 "실행"으로 본다(조심스러운 쪽). */
export interface CliToolClass {
  kind: ActionKind; outside?: string; summary: string; guarded?: string; blocked?: string;
  /** 셸 명령의 쓰기 대상이 데이터 홈이면 그 경로(tools.ts classifyShell). */ home?: string;
  /** 셸 명령 원문(classifyShell — Claude Bash · ACP 실행). 막는 규칙과 맞추는 데만 쓴다. */ command?: string;
}

/** home: 하네스 데이터 홈(셸 명령의 쓰기 대상을 데이터 홈과 견준다). 주지 않으면 그 판정만 뺀다. */
export function classifyCliTool(tool: string, input: Row, cwd: string, home?: string): CliToolClass {
  const path = String(input.file_path ?? input.notebook_path ?? input.path ?? '');
  const where = path ? resolvePath({ cwd }, path) : null;
  const outside = where?.outside ? where.abs : undefined;
  const guarded = where ? guardedPath(cwd, where.abs, where.outside) ?? undefined : undefined;
  // 하네스 자신의 도구(할 일 목록 등)는 파일이나 바깥을 건드리지 않는다.
  if (tool.startsWith('mcp__iris__')) return { kind: 'read', summary: tool.slice('mcp__iris__'.length) };
  if (tool === 'Bash') return { ...classifyShell(String(input.command ?? ''), { cwd, home }), summary: `$ ${String(input.command ?? '').replace(/\s+/g, ' ').slice(0, 200)}` };
  if (WRITE_TOOLS.has(tool)) return { kind: 'write', outside, guarded, summary: `${tool === 'Write' ? '쓰기' : '고치기'} ${path}` };
  if (READ_TOOLS.has(tool)) return { kind: 'read', outside, summary: `${tool} ${path}`.trim() };
  if (NET_TOOLS.has(tool)) return { kind: 'network', summary: `${tool} ${String(input.url ?? input.query ?? '').slice(0, 200)}` };
  return { kind: 'exec', outside, summary: `${tool} ${JSON.stringify(input).slice(0, 160)}` };
}

/** Antigravity(ACP)가 붙여 준 Iris 도구 서버의 도구 이름 앞머리. */
export const ACP_IRIS = 'mcp_iris_';

/**
 * Antigravity(ACP)의 승인 요청에 실려 오는 도구 호출을 Iris의 동작 종류로 옮긴다.
 * ACP는 호출마다 종류(kind: read · edit · delete · move · search · execute · fetch · think · other)와 대상 경로(locations)를 알려 준다.
 * 모르는 종류는 "실행"으로 본다(조심스러운 쪽).
 */
/** ACP 도구 호출이 가리키는 파일 경로(없으면 ''). 승인 판정과 스킬 쓰임 기록(src/core/skill-records.ts)이 같이 쓴다. */
export function acpToolPath(call: Row): string {
  const input = (call.rawInput ?? call.args ?? {}) as Row;
  const loc = Array.isArray(call.locations) ? call.locations[0]?.path : undefined;
  return String(loc ?? input.Path ?? input.path ?? input.AbsolutePath ?? input.TargetFile ?? '');
}

/** ACP 실행 종류 도구의 명령 글. */
export function acpToolCommand(call: Row): string {
  const input = (call.rawInput ?? call.args ?? {}) as Row;
  return String(input.CommandLine ?? input.command ?? call.title ?? '');
}

export function classifyAcpTool(call: Row, cwd: string, home?: string): CliToolClass & { tool: string; input: Row } {
  const tool = String(call.name ?? call.title ?? '도구');
  const input = (call.rawInput ?? call.args ?? {}) as Row;
  const kind = String(call.kind ?? 'other');
  const path = acpToolPath(call);
  const where = path ? resolvePath({ cwd }, path) : null;
  const outside = where?.outside ? where.abs : undefined;
  if (tool.startsWith(ACP_IRIS)) return { tool, input, kind: 'read', summary: tool.slice(ACP_IRIS.length) };
  if (kind === 'execute') {
    const cmd = acpToolCommand(call);
    return { tool, input, ...classifyShell(cmd, { cwd, home }), summary: `$ ${cmd.replace(/\s+/g, ' ').slice(0, 200)}` };
  }
  if (kind === 'edit' || kind === 'delete' || kind === 'move') return { tool, input, kind: 'write', outside, guarded: where ? guardedPath(cwd, where.abs, where.outside) ?? undefined : undefined, summary: `${kind === 'edit' ? '쓰기' : kind === 'delete' ? '지우기' : '옮기기'} ${path}` };
  if (kind === 'read' || kind === 'search' || kind === 'think') return { tool, input, kind: 'read', outside, summary: `${tool} ${path}`.trim() };
  if (kind === 'fetch') return { tool, input, kind: 'network', summary: `${tool} ${String(input.Url ?? input.url ?? input.Query ?? input.query ?? '').slice(0, 200)}` };
  return { tool, input, kind: 'exec', outside, summary: `${tool} ${JSON.stringify(input).slice(0, 160)}` };
}

export type CliDecision = { behavior: 'allow'; updatedInput?: Row } | { behavior: 'deny'; message: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 도구 호출 하나를 판정한다. 하네스 본체의 대화와 같은 규칙이다:
 * 계획은 읽기만, 묻기는 쓰기·실행마다, 수정 자동은 실행만, 자동은 외부·파괴적 동작만 묻는다. 작업 폴더 밖과 하네스 데이터 폴더도 같다.
 */
export async function decideCliTool(db: Db, sessionId: string, tool: string, input: Row, toolUseId: string | null, opts: { pollMs?: number; aborted?: () => boolean; classified?: CliToolClass } = {}): Promise<CliDecision> {
  const s = getSession(db, sessionId);
  const cls = opts.classified ?? classifyCliTool(tool, input, s.cwd, db.home);
  // 이 대화에 붙인 이미지는 데이터 홈 안에 있지만 읽게 둔다(사용자가 보라고 준 파일이다).
  if (cls.kind === 'read' && cls.outside && insideUploads(db.home, sessionId, cls.outside)) cls.outside = undefined;
  const exact = `${tool}:${JSON.stringify(input)}`;
  const started = now();
  // 큰 입력은 되돌려 보내지 않는다(되돌려 보낸 값이 한도를 넘으면 CLI가 결과를 버린다).
  const allow = (): CliDecision => (JSON.stringify(input).length < 20_000 ? { behavior: 'allow', updatedInput: input } : { behavior: 'allow' });
  const record = (outcome: 'ok' | 'denied') => recordToolCall(db, { session_id: sessionId, project_id: s.project_id, profile_id: s.profile_id, tool: `cli:${tool}`, kind: cls.kind, outcome, duration_ms: now() - started });
  // 셸 호출(Claude Bash · ACP 실행)이면 사용자가 정한 막는 규칙과 맞춘다 — 걸리면 decide가 맨 앞에서 거부한다.
  const denyRule = cls.command !== undefined ? denyRuleFor(db, cls.command) ?? undefined : undefined;
  const d = decide({ mode: effectiveMode(db, s), yolo: effectiveYolo(db, s), unattended: Boolean(s.unattended), tool, kind: cls.kind, outside: cls.outside, touchesHome: Boolean(cls.home || (cls.outside && insideHome({ home: db.home, cwd: s.cwd }, cls.outside))), allow: s.state.allow ?? [], exact, guarded: cls.guarded, blocked: cls.blocked, denyRule });
  if (d.action === 'allow') {
    record('ok');
    noteDecision(db, sessionId, false);
    return allow();
  }
  // 거부가 이어지면 차단기가 올라간다. 올라간 뒤에는 이 요청이 끝날 때까지 승인이 필요한 동작을 묻지 않고 돌려보낸다(읽기는 그대로 된다).
  const refuse = (message: string): CliDecision => {
    record('denied');
    const n = noteDecision(db, sessionId, true);
    if (n.tripped) emit(db, { type: 'tool.breaker', actor: 'engine', project_id: s.project_id, message: `거부가 이어져 도구 쓰기를 멈춤 (연속 ${n.streak} · 합계 ${n.total})`, data: { session_id: sessionId } });
    return { behavior: 'deny', message: n.tripped ? `${message}\n\n[Iris 하네스] ${breakerText(n.streak, n.total)}` : message };
  };
  if (d.action === 'deny' && denyRule) {
    // 막는 규칙으로 거부: 사건은 deny.command 하나만 — tool.denied는 요약(명령 원문)을 실어서 남기지 않는다.
    const runner = String(db.get<{ runner: string }>('SELECT runner FROM profiles WHERE id = ?', s.profile_id)?.runner ?? '');
    recordDenyCommand(db, { session_id: sessionId, project_id: s.project_id, task_id: s.task_id, runner, tool, hit: denyRule });
    return refuse(`실행하지 않았습니다: ${d.reason}`);
  }
  if (d.action === 'deny') {
    emit(db, { type: 'tool.denied', actor: 'engine', project_id: s.project_id, message: `도구 거부: ${cls.summary} — ${d.reason}`, data: { session_id: sessionId, tool } });
    return refuse(`실행하지 않았습니다: ${d.reason}`);
  }
  if (breakerTripped(db, sessionId)) return refuse(`실행하지 않았습니다: ${d.reason} — 앞선 거부가 이어져 이번 요청에서는 더 묻지 않습니다.`);
  const key = `tool:${toolUseId ?? `${sessionId}:${now()}`}`;
  addInbox(db, {
    kind: 'tool_approval', session_id: sessionId, project_id: s.project_id, title: `도구 승인: ${cls.summary.slice(0, 80)}`, dedupe_key: key, payload: { tool, input, reason: d.reason, via: 'cli' },
    body: toolApprovalBody(cls.summary, d.reason, input),
    options: TOOL_APPROVAL_OPTIONS,
  }, 'engine');
  setSessionStatus(db, sessionId, 'waiting_approval', `승인 대기: ${cls.summary.slice(0, 120)}`);
  // 답할 때까지 기다린다. 만료시키지 않는다.
  for (;;) {
    const item = db.get('SELECT * FROM inbox WHERE dedupe_key = ? ORDER BY created_at DESC LIMIT 1', key);
    if (item?.status === 'resolved') {
      setSessionStatus(db, sessionId, 'running', '응답을 만드는 중');
      if (item.resolution === 'allow' || item.resolution === 'allow_always') {
        if (item.resolution === 'allow_always') {
          const st = getSession(db, sessionId).state;
          const k = cls.kind === 'read' ? 'kind:outside-read' : allowKey(tool, cls.kind, exact, Boolean(cls.guarded));
          patchSession(db, sessionId, { state: { ...st, allow: [...new Set([...(st.allow ?? []), k])] } });
        }
        record('ok');
        noteDecision(db, sessionId, false);
        return allow();
      }
      // 거부하면서 적은 메모는 에이전트에게 그대로 전한다 — "그건 말고 이렇게 해"를 한 번에 말할 수 있다.
      return refuse(item.resolved_note ? `사용자가 거부하고 이렇게 말했습니다: "${item.resolved_note}". 이 말을 따르세요.` : '사용자가 거부했습니다. 다른 방법을 찾거나, 왜 필요한지 설명하고 사용자의 지시를 기다리세요.');
    }
    if (opts.aborted?.()) return { behavior: 'deny', message: '승인을 기다리던 중 실행이 끝났습니다.' };
    await sleep(opts.pollMs ?? 300);
  }
}

/** CLI 안의 모델이 부른 하네스 도구 하나를 실행한다. 하네스 본체의 대화와 같은 함수·같은 한도를 쓴다. */
export async function runIrisTool(db: Db, sessionId: string, name: string, a: Row, signal: AbortSignal): Promise<string> {
  const s = getSession(db, sessionId);
  const profile = db.get('SELECT * FROM profiles WHERE id = ?', s.profile_id)!;
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  const started = now();
  const done = (outcome: 'ok' | 'error', detail: string | null = null) => recordToolCall(db, { session_id: sessionId, project_id: s.project_id, profile_id: s.profile_id, tool: name, kind: 'read', outcome, duration_ms: now() - started, detail });
  const { turnState, patchTurn, peerReview } = await import('./loop.ts');
  try {
    let out: string;
    if (name === 'todo') {
      const r = saveTodo(db, sessionId, Array.isArray(a.items) ? a.items : []);
      // 다른 프로세스(웹 화면을 가진 쪽)가 알 수 있게 기록으로 남긴다.
      emit(db, { type: 'session.todo', actor: `agent:${profile.name}`, project_id: s.project_id, message: `할 일 목록 갱신 (${r.items.filter((i) => i.status === 'done').length}/${r.items.length})`, data: { session_id: sessionId } });
      out = r.text;
    } else if (name === 'user_todo') {
      out = userTodoOp(db, s, profile.name, a).slice(0, 12_000);
    } else if (name === 'calendar') {
      out = calendarRead(db, a).slice(0, 16_000);
    } else if (name === 'calendar_write') {
      // 바깥 CLI에는 도구 호출 ID가 오지 않아 같은 호출 막기는 없다(매번 새 요청). 승인 규칙 · 확인함 승인은 같다.
      out = (await calendarWrite({ db, session: s, profileName: profile.name, toolUseId: null, unattended: Boolean(s.unattended), planMode: planModeOf(db, s), signal }, a)).slice(0, 12_000);
    } else if (name === 'email') {
      // 메일 읽기: 결과는 자료 봉투에 들고, 이 실행에 "메일 본문을 읽음" 표시가 남는다(connect/agent-mail.ts).
      // 상한은 wrapMailData가 봉투 안에서 지킨다 — 여기서 자르면 닫는 글 · 지시 무시 문구가 떨어진다.
      out = await mailRead(db, s, a, { actor: `agent:${profile.name}` });
    } else if (name === 'email_draft') {
      out = (await emailDraft(db, s, profile.name, a)).slice(0, DRAFT_RESULT_MAX);
    } else if (name === 'email_send') {
      // 메일 본문을 읽은 실행에서는 거절한다(emailSend가 스스로 본다). 바깥 CLI에는 도구 호출 ID가 오지 않아 같은 호출 막기는 없다 — 승인은 같다.
      out = (await emailSend({ db, session: s, profileName: profile.name, toolUseId: null, unattended: Boolean(s.unattended), planMode: planModeOf(db, s), signal }, a)).slice(0, 12_000);
    } else if (name === 'recall') {
      if (!str(a.query).trim()) throw new Error('query가 비어 있습니다.');
      out = recallHistory(db, s, str(a.query), str(a.scope) || 'project').slice(0, 12_000);
    } else if (name === 'handoff') {
      out = requestHandoff(db, s, str(a.to), str(a.task));
    } else if (name === 'mail') {
      out = requestMail(db, s, str(a.subject), str(a.body));
    } else if (name === 'remember') {
      if (!str(a.text).trim()) throw new Error('text가 비어 있습니다.');
      out = rememberLesson(db, s, profile.name, str(a.text), str(a.scope) || 'project', str(a.kind) || 'rule');
    } else if (name === 'propose_task' || name === 'propose_schedule') {
      if (turnState(s).proposals >= PROPOSAL_BUDGET) throw new Error(`한 요청에서 제안할 수 있는 작업·일정은 ${PROPOSAL_BUDGET}건까지입니다. 나머지는 보고에 적으세요.`);
      if (name === 'propose_task') {
        const added = proposeTask(db, s, profile.name, str(a.title), str(a.body), str(a.profile) || null);
        out = added ? '확인함에 제안을 올렸습니다. 사용자가 승인하면 큐에서 진행됩니다. 승인을 기다리지 말고 지금 대화의 일을 계속하세요.' : '같은 제안이 이미 확인함에 올라가 있습니다.';
      } else {
        const r = proposeSchedule(db, s, profile.name, { name: str(a.name), cron: str(a.cron), title: str(a.title), body: str(a.body), profile: str(a.profile) || null });
        out = r.added ? `확인함에 일정 제안을 올렸습니다(주기 ${str(a.cron)}, 승인되면 첫 실행 ${fmtTime(r.first).slice(0, 16)}). 승인을 기다리지 말고 지금 대화의 일을 계속하세요.` : '같은 이름의 일정 제안이 이미 확인함에 올라가 있습니다.';
      }
      patchTurn(db, sessionId, (t) => { t.proposals++; });
    } else if (name === 'request_review') {
      if (!str(a.focus).trim()) throw new Error('focus가 비어 있습니다.');
      // 검토자는 하네스 본체의 프로필이다. 그 프로필의 계정 정책으로 이 프로세스에서 돌린다.
      const { routedCall } = await import('./runner.ts');
      const callFor = (profileId: string, sid: string) => routedCall(db, profileId, { session_id: sid, project_id: s.project_id, task_id: s.task_id });
      const r = await peerReview({ db, signal, call: async () => { throw new Error('이 실행에서는 쓸 수 없는 호출입니다.'); }, callFor }, s, str(a.focus), str(a.reviewer) || null, false);
      out = r.text.slice(0, 12_000);
      done('ok', str(a.reviewer) || null);
      return out;
    } else throw new Error(`없는 도구: ${name}`);
    done('ok');
    return out;
  } catch (e) {
    if ((e as Error).name !== 'AbortError') done('error');
    throw e;
  }
}

/**
 * CLI가 띄우는 MCP 서버(표준 입출력, 한 줄에 JSON-RPC 메시지 하나).
 * approve=false면 승인 도구 없이 하네스 도구만 내준다(승인을 넘겨받을 통로가 없는 CLI용).
 */

export async function serveApprove(db: Db, sessionId: string, io: { input: NodeJS.ReadableStream; write: (line: string) => void; approve?: boolean } = { input: process.stdin, write: (l) => process.stdout.write(l) }): Promise<void> {
  getSession(db, sessionId);
  let closed = false;
  const stop = new AbortController();
  const withApprove = io.approve !== false;
  const send = (msg: Row) => io.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
  const pending = new Set<Promise<void>>();
  const handle = async (m: Row): Promise<void> => {
    if (m.id === undefined || m.id === null) return; // 알림에는 답하지 않는다
    if (m.method === 'initialize') return send({ id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'iris', version: appVersion() } } });
    if (m.method === 'ping') return send({ id: m.id, result: {} });
    if (m.method === 'tools/list') {
      // 메일 본문을 읽은 실행에는 메일 보내기 요청 도구를 내주지 않는다(계획 2.4). 부르면 runIrisTool에서도 거절된다.
      const readMail = sessionReadMail(db, sessionId);
      const harness = IRIS_CLI_TOOLS.filter((n) => !(readMail && MAIL_WRITE_TOOLS.has(n))).map((n) => ALL_TOOLS.find((t) => t.spec.name === n)!.spec).map((sp) => ({ name: sp.name, description: sp.description, inputSchema: sp.input_schema }));
      return send({ id: m.id, result: { tools: [
        ...(withApprove ? [{
          name: 'approve',
          description: 'Iris 하네스가 도구 호출의 승인 여부를 정한다. 사용자의 결정이 필요하면 확인함에 올리고 답을 기다린다. (모델이 직접 부르는 도구가 아니다.)',
          inputSchema: { type: 'object', properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } } },
        }] : []),
        ...harness,
      ] } });
    }
    if (m.method === 'tools/call') {
      const name = String(m.params?.name ?? '');
      const a: Row = m.params?.arguments ?? {};
      if ((IRIS_CLI_TOOLS as readonly string[]).includes(name)) {
        try {
          const text = await runIrisTool(db, sessionId, name, a, stop.signal);
          return send({ id: m.id, result: { content: [{ type: 'text', text }] } });
        } catch (e) {
          return send({ id: m.id, result: { content: [{ type: 'text', text: (e as Error).message }], isError: true } });
        }
      }
      if (name !== 'approve' || !withApprove) return send({ id: m.id, error: { code: -32602, message: `없는 도구: ${name}` } });
      let decision: CliDecision;
      try {
        decision = await decideCliTool(db, sessionId, String(a.tool_name ?? a.toolName ?? ''), (a.input ?? a.tool_input ?? {}) as Row, a.tool_use_id ?? a.toolUseId ?? null, { aborted: () => closed });
      } catch (e) {
        // 판정하지 못하면 허용하지 않는다.
        decision = { behavior: 'deny', message: `Iris가 승인 여부를 판정하지 못했습니다: ${(e as Error).message}` };
      }
      // 결과는 글 블록 하나에 JSON 문자열로 담는다(구조화 결과를 따로 붙이지 않는다).
      return send({ id: m.id, result: { content: [{ type: 'text', text: JSON.stringify(decision) }] } });
    }
    return send({ id: m.id, error: { code: -32601, message: `지원하지 않는 요청: ${m.method}` } });
  };
  const rl = createInterface({ input: io.input });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let m: Row;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    const p: Promise<void> = handle(m).catch(() => {}).finally(() => pending.delete(p));
    pending.add(p);
  });
  await new Promise<void>((res) => rl.once('close', () => res()));
  closed = true;
  stop.abort();
  await Promise.allSettled([...pending]);
}
