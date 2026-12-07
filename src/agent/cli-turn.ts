// CLI 실행기로 하는 대화: 공식 CLI(Claude Code · Codex · Antigravity)가 대화 루프와 도구를 돌리고, Iris는 그 바깥을 맡는다.
// 구독 요금제(Claude Max · ChatGPT · Google)로 대화하는 길이다. 로그인과 토큰은 각 CLI가 단독으로 관리하고, Iris는 토큰을 읽지도 저장하지도 않는다.
// Iris가 공식 클라이언트인 척 구독 토큰으로 API를 직접 부르지 않는다 — 그 대신 공식 클라이언트 자체를 부린다.
//
// Iris가 맡는 것: 계정 고르기(한도·인증 상태, 대체 계정), 교훈·작업 일지·맞는 스킬을 지시에 붙이기, 대화 기록 저장,
//                끝난 뒤 시스템 검증(실패하면 CLI에게 돌려보냄), 작업 일지, 사용량 기록, push 통로 차단,
//                요청당 호출 상한 · 남은 하루 예산(Claude Code), 진행 중에 사용자가 보탠 말 전달(Claude Code).
// CLI가 맡는 것: 모델 호출, 도구 실행.
// 도구 승인: Claude Code는 승인이 필요한 호출을 Iris에게 묻는다(cli-approve.ts) — 하네스 본체와 같은 판정·확인함·Discord 버튼.
//            Codex는 그런 통로가 없어 Iris의 승인 방식을 샌드박스(읽기 전용 / 작업 폴더 쓰기)로 번역해 넘긴다.
//            Antigravity(agy)는 ACP 통로(`agy acp`, acp.ts)로 부린다 — 승인이 필요한 동작을 건별로 물어 오므로 Claude Code와 같은 판정을 지나고,
//            하네스 도구도 대화마다 붙는다(CLI의 전역 설정은 건드리지 않는다).
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { planModeOf } from '../core/handoff.ts';
import { checkpointsWanted, ensureTurnCheckpoint, noteCheckpointFailure, runningTurnId } from '../core/checkpoints.ts';
import { getSettings } from '../core/settings.ts';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db, Row } from '../core/db.ts';
import { ACP_IRIS, APPROVE_TOOL, acpToolCommand, acpToolPath, classifyAcpTool, decideCliTool, irisCliToolNames } from './cli-approve.ts';
import { noteSkillsUsed, skillReadFromTool, skillReadTracker } from '../core/skill-records.ts';
import { runAcp } from './acp.ts';
import { attachmentNote, kindOf, toFileMeta, toImageRef, type Attachment } from '../core/attachments.ts';
import { now } from '../core/util.ts';
import { REPORT_FORMAT } from '../core/report-format.ts';
import { emit } from '../core/events.ts';
import { inflateProfile } from '../core/config.ts';
import { pickAccount, recordMove, markLimited, markAuthBlocked, clearProbes, probeAnswered, isProbing, waitText } from '../core/routing.ts';
import { holdProbe } from './inflight.ts';
import { markCarryDelivered, pendingCarry } from '../core/session-settings.ts';
import { activeMessages, addMessage, getSession, patchSession, setSessionStatus, takeSteer } from '../core/sessions.ts';
import { addJournal, recentJournal, recordApplied, selectLessons } from '../core/learning.ts';
import { checkBudget, recordHarness, recordModelCall, limitAccountIds, recordRateLimits, remainingBudgetUsd } from '../core/usage.ts';
import { codexRateLimits, rateLimitCollector, type RateLimitSeen } from '../engine/tokens.ts';
import { readCodexRolloutLimits } from '../engine/runners/codex.ts';
import { probeAgyUsage } from '../engine/runners/agy.ts';
import { homedir } from 'node:os';
import { breakerTripped } from './permissions.ts';
import { fmtTime } from '../core/util.ts';
import { exec } from '../engine/exec.ts';
import { workerEnv } from '../engine/guard.ts';
import { classifyFailure, looksLikeAccountNotice, unrecognizedModel, withoutRateLimitEvents } from '../engine/runners/types.ts';
import type { Block } from './types.ts';
import { changedFiles, chatVerify, patchTurn, treeHash, turnState, type LoopEvent, type TurnResult } from './loop.ts';
import { dueSplitNudge, noteSplitNudge, splitGuide, splitGuideHint, splitNudgeLine, splitNudgeText } from './split-nudge.ts';
import { listSkills, matchSkills } from './skills.ts';

export const CLI_CHAT_RUNNERS = ['claude', 'codex', 'agy'] as const;
export const isCliChat = (runner: string): boolean => (CLI_CHAT_RUNNERS as readonly string[]).includes(runner);

/** 쓸 수 있는 계정이 없어 기다려야 할 때(runner.ts의 WaitAccount와 같은 뜻 — 순환 참조를 피하려 여기 따로 둔다). */
export class CliWait extends Error {
  until: number | null;
  constructor(reason: string, until: number | null) {
    super(reason);
    this.until = until;
  }
}

const KIND: Record<string, string> = { rule: '규칙', pitfall: '함정', fact: '사실' };
const TIMEOUT_MS = 60 * 60_000;

/** CLI에게 붙여 줄 지침: 역할, 이 프로젝트의 교훈, 최근 작업 일지, 검증이 어떻게 되는지. 세션을 시작할 때 한 번 만들어 고정한다. */
function preamble(db: Db, session: Row, profile: Row, project: Row | null): { text: string; lessons: Row[] } {
  const parts: string[] = ['[Iris 하네스의 지침 — 이 대화 내내 지킨다]'];
  if (profile.instructions?.trim()) parts.push(profile.instructions.trim());
  // 하네스 기능은 도구 서버(iris)로 내준다. 언제 쓰는지 알려 주지 않으면 쓰이지 않는다.
  const t = (n: string) => (profile.runner === 'claude' ? `mcp__iris__${n}` : `iris 서버의 ${n}`);
  parts.push([
    '하네스 도구 — 이럴 때 쓴다:',
    `- 세 단계 이상 걸리는 일 → 시작할 때 ${t('todo')}로 목록을 만들고 한 항목을 끝낼 때마다 갱신한다(사용자 화면에 보인다).`,
    // 큰 일은 처음부터 나눠 맡기게 가늠시킨다(x19). CLI에는 Iris의 delegate가 붙지 않으니 그 CLI의 하위 에이전트 기능을 가리킨다.
    splitGuide({ todo: t('todo'), cli: true }),
    `- 사용자가 "할 일에 넣어 줘 / 할 일에 있는 것 해 줘"라고 한다 → ${t('user_todo')}(사용자가 직접 할 일 목록. 적기만 하고 실행되지 않는다 — ${t('todo')}는 내가 이번 요청에서 밟는 단계).`,
    session.kind === 'chat' ? `- 다른 프로젝트나 다른 대화가 맡고 있는 일이 필요하다 → ${t('handoff')}로 그 대화에 한 번 넘긴다(to를 비우면 목록). 보고는 나중에 이 대화로 한 번 들어오니 기다리지 않는다.` : '',
    session.kind === 'chat' && getSettings(db).mailbox_repo ? `- 사용자가 자기 AI 비서에게 전하거나 물어보라고 했다 → ${t('mail')}로 편지를 쓴다. 답장은 몇 분 뒤 이 대화에 요청으로 들어온다. 사용자가 시키지 않은 편지는 쓰지 않는다.` : '',
    `- 전에 한 일, 사용자가 전에 정한 것이 관련 있어 보인다 → 추측하지 말고 ${t('recall')}로 찾는다.`,
    `- 사용자의 교정, 겪은 실패와 피하는 법 → ${t('remember')}(다음 세션에도 적용된다).`,
    `- 되돌리기 어려운 변경, 설계 판단, 확신이 없는 결과물 → 끝내기 전에 ${t('request_review')}로 다른 에이전트의 독립 검토를 한 번 받는다. 막는 결함은 고치고, 동의하지 않는 지적은 이유를 보고에 적는다.`,
    project ? `- 이 대화에서 끝낼 수 없는 별개의 일 → ${t('propose_task')}. 되풀이해 달라는 일("매일 확인해 줘") → ${t('propose_schedule')}. 사용자가 승인하면 큐에서 진행된다.` : '',
  ].filter(Boolean).join('\n'));
  const rules = [
    '요청받은 범위만 한다. 보고는 결론을 맨 앞에, 사실만 적는다: 무엇을 바꿨고 어떤 명령으로 확인했는지, 남은 일과 확실하지 않은 점.',
    'git push, PR·이슈 생성, 배포 같은 외부 공개 동작은 하지 않는다(막혀 있다). 필요하면 준비까지만 하고 알린다.',
  ];
  if (project) {
    const verify: string[] = Array.isArray(project.verify) ? project.verify : JSON.parse(project.verify ?? '[]');
    if (verify.length && project.chat_verify) rules.push(`파일을 바꾸고 답을 끝내면 하네스가 검증 명령(${verify.map((v) => `\`${v}\``).join(', ')})을 직접 돌린다. 실패하면 그 결과가 다음 메시지로 온다.`);
  }
  parts.push(rules.map((r) => `- ${r}`).join('\n'));
  // 사용자에게 보이는 답 · 보고 · 물음의 형식(공용 문구, 하네스 본체의 시스템 프롬프트와 같은 글).
  if (session.kind !== 'sub' && session.kind !== 'review') parts.push(REPORT_FORMAT);
  const { picked } = selectLessons(db, project?.id ?? null, profile.id);
  if (picked.length) parts.push(`이전 실행에서 배운 것(반드시 지킨다):\n${picked.map((l) => `- [${KIND[l.kind] ?? l.kind}] ${l.text}`).join('\n')}`);
  const journal = recentJournal(db, project?.id ?? null, session.id);
  if (journal.length) parts.push(`이 프로젝트에서 앞서 끝난 일:\n${journal.map((j) => `- ${fmtTime(j.created_at).slice(5, 16)} [${j.outcome}] ${j.title}`).join('\n')}`);
  return { text: parts.join('\n\n'), lessons: picked };
}

/** CLI가 띄울 Iris 도구 서버의 실행 정보. */
function irisServer(db: Db, session: Row, approve: boolean): { command: string; args: string[]; env: Record<string, string> } {
  const bin = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'iris.mjs');
  return { command: process.execPath, args: [bin, 'mcp-approve', '--session', session.id, ...(approve ? [] : ['--tools-only'])], env: { IRIS_HOME: db.home, ...(process.env.IRIS_TEST ? { IRIS_TEST: process.env.IRIS_TEST } : {}) } };
}

/**
 * Claude Code: 승인이 필요한 도구 호출을 Iris에게 묻게 한다(`--permission-prompt-tool`, 공식 기능).
 * CLI의 권한 방식은 "기본"으로 두고 미리 허용하는 도구 목록을 주지 않는다 — 그래야 쓰기·실행이 전부 Iris의 판정(cli-approve.ts)을 지난다.
 * 그 판정은 하네스 본체와 같은 함수라서, 승인 방식(묻기·수정 자동·자동)과 확인함·Discord 버튼이 그대로 적용된다.
 *
 * 입력도 한 줄에 메시지 하나(stream-json)로 준다 — 요청이 도는 동안 사용자가 보탠 말을 같은 입력 통로에 써 넣으면
 * CLI가 다음 단계 사이에 받아 지금 하던 일에 반영한다(2026-12-02 실측, claude 2.1.330).
 */
/**
 * 실행기에 넘기는 권한 인자 · 샌드박스. 판정은 decide(permissions.ts) 한곳에서 한다 — 여기서는 그 판정이 닿을 수 있게만 연다.
 * - Claude · Antigravity: 승인이 필요한 호출을 Iris에 물어 온다. 계획 방식이면 실행기 자체의 계획 모드로 두고,
 *   대화의 yolo가 적용되면(planModeOf · effectiveYolo) 계획 모드를 풀어 모든 쓰기 · 실행이 Iris 판정을 지나게 한다(yolo 판정은 decide가 한다).
 * - Codex: 승인을 물어 오는 통로가 없어 승인 방식을 샌드박스로 번역한다. yolo로 샌드박스를 넓히지 않는다 —
 *   넓히면 Iris 판정을 거치지 않고 보호 경로까지 열리기 때문이다. 다른 점은 yoloRunnerNote로 알린다.
 * 실행기의 "모든 권한 건너뛰기" 인자(--dangerously-skip-permissions · danger-full-access 등)는 어느 경우에도 쓰지 않는다.
 * 인자는 실행기를 띄울 때마다(요청 하나 · 검증 뒤 되돌림 · 재시작) 지금 세션 값으로 새로 만든다.
 */
export function cliPermission(db: Db, session: Row): { claude: string[]; codexSandbox: 'read-only' | 'workspace-write'; acpMode: 'plan' | 'default' } {
  const plan = planModeOf(db, session);
  return {
    claude: plan ? ['--permission-mode', 'plan'] : ['--permission-mode', 'default', '--permission-prompt-tool', APPROVE_TOOL],
    codexSandbox: session.permission_mode === 'plan' || session.permission_mode === 'ask' ? 'read-only' : 'workspace-write',
    acpMode: plan ? 'plan' : 'default',
  };
}

/**
 * 대화의 yolo를 켤 때 보여 줄 "이 실행기에서는 yolo여도 이것은 다르다"(한두 줄). 다른 점이 없으면(native · Antigravity) 빈 값.
 * 세션의 지금 yolo 값과 상관없이, yolo가 적용된다면 무엇이 다른지를 적는다.
 */
export function yoloRunnerNote(db: Db, session: Row): string {
  const profile = db.get('SELECT runner FROM profiles WHERE id = ?', session.profile_id);
  const runner = String(profile?.runner ?? '');
  if (runner === 'claude') return 'Claude 실행기에서는 git push · PR 만들기 같은 명령이 yolo여도 묻지 않고 막힌다(실행기에 넘기는 금지 목록).';
  if (runner !== 'codex') return '';
  // Codex는 Iris 승인 다리(cli-approve.ts)를 거치지 않는다 — 샌드박스가 허용하는 것은 decide 없이 실행된다.
  const judge = '또 Iris의 판정을 거치지 않아 데이터 홈 읽기 · 키체인 접근에 Iris의 거부 판정이 걸리지 않고 Codex 샌드박스 규칙에만 맡겨진다(yolo와 상관없이 같다).';
  if (cliPermission(db, session).codexSandbox === 'read-only') return `Codex 실행기는 승인을 Iris에 물어 오는 통로가 없어 yolo여도 지금 승인 방식의 읽기 전용 샌드박스 그대로다 — 명령은 돌지만 파일 쓰기와 네트워크는 막힌다. 쓰게 하려면 승인 방식을 수정 자동 · 자동으로 바꾼다.\n${judge}`;
  return `Codex 실행기는 승인을 Iris에 물어 오는 통로가 없어 yolo가 바꾸는 것이 없다 — 작업 폴더 밖 쓰기와 네트워크는 Codex 샌드박스가 막고, 작업 폴더 안 보호 경로(.env 등)는 묻지 않고 샌드박스 규칙대로 된다.\n${judge}`;
}

/** 이 실행기가 지금 권한으로 작업 폴더를 바꿀 수 있는가(스냅숏을 남길지). Claude · Antigravity는 계획 모드가 아니면, Codex는 읽기 전용 샌드박스가 아니면. */
export function cliCanWrite(db: Db, session: Row, runner: string): boolean {
  const p = cliPermission(db, session);
  return runner === 'codex' ? p.codexSandbox !== 'read-only' : p.acpMode !== 'plan';
}

/** @internal 시험에서 인자를 직접 보려고 내보낸다. */
export function claudeArgs(db: Db, session: Row, profile: Row, account: Row | null, system: string, resume: string | null): string[] {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'];
  if (resume) args.push('--resume', resume);
  if (session.model) args.push('--model', session.model);
  // Iris의 도구 서버: 승인 판정(approve)과 하네스 도구(할 일 목록·과거 기록·기억·검토·제안)를 내준다.
  const mcp = { mcpServers: { iris: irisServer(db, session, true) } };
  args.push('--mcp-config', JSON.stringify(mcp));
  args.push(...cliPermission(db, session).claude);
  // 하네스 자신의 도구는 묻지 않고 쓰게 한다(파일도 바깥도 건드리지 않는다). 그 밖의 도구는 미리 허용하지 않는다.
  args.push('--allowedTools', ...irisCliToolNames());
  args.push('--disallowedTools', 'Bash(git push:*)', 'Bash(gh pr create:*)', 'Bash(gh pr merge:*)', 'Bash(gh repo create:*)', 'Bash(gh release create:*)');
  args.push('--append-system-prompt', system);
  const extra = (profile.runner_args as string[]) ?? [];
  // 요청 하나가 끝없이 돌지 않게 상한을 넘긴다: 모델 호출 수(프로필의 최대 호출 수)와, 계정에 하루 예산이 있으면 오늘 남은 금액.
  if (!extra.includes('--max-turns')) args.push('--max-turns', String(profile.max_turns ?? 200));
  const left = account ? remainingBudgetUsd(db, account) : null;
  if (left !== null && !extra.includes('--max-budget-usd')) args.push('--max-budget-usd', Math.max(0.01, left).toFixed(2));
  args.push(...extra);
  return args;
}

/**
 * Codex CLI: 승인을 밖에 묻는 공식 통로가 없어 승인 방식을 샌드박스로 번역한다.
 * 하네스 도구(할 일 목록·과거 기록·기억·검토·제안)는 설정 덮어쓰기(-c mcp_servers.iris.*)로 붙이고, 이미지는 -i 로 넘긴다.
 */
/** @internal 시험에서 인자를 직접 보려고 내보낸다. */
export function codexArgs(db: Db, session: Row, profile: Row, resume: string | null, lastMsg: string, images: string[]): string[] {
  const sandbox = cliPermission(db, session).codexSandbox;
  const srv = irisServer(db, session, false);
  // -c 의 값은 TOML로 읽힌다. 문자열·배열은 JSON 표기가 그대로 TOML이다.
  const mcp = ['-c', `mcp_servers.iris.command=${JSON.stringify(srv.command)}`, '-c', `mcp_servers.iris.args=${JSON.stringify(srv.args)}`, '-c', `mcp_servers.iris.env={${Object.entries(srv.env).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ')}}`];
  const common = ['--json', '--skip-git-repo-check', '-c', `sandbox_mode="${sandbox}"`, ...mcp, '-o', lastMsg, ...(session.model ? ['-m', session.model] : []), ...((profile.runner_args as string[]) ?? [])];
  // -i 는 여러 파일을 받으므로 하나씩 따로 적고, 지시(-)와 붙어 있지 않게 앞에 둔다.
  const imgs = images.flatMap((p) => ['-i', p]);
  return resume ? ['exec', 'resume', resume, ...imgs, ...common, '-'] : ['exec', ...imgs, '-C', session.cwd, ...common, '-'];
}

/** ACP 도구 호출 알림에서 결과 글을 꺼낸다(명령 출력 · 글 · 파일 변경). */
function acpToolText(u: Row): string {
  const raw = u.rawOutput as Row | undefined;
  if (typeof raw?.output === 'string' && raw.output) return raw.output;
  const parts = (Array.isArray(u.content) ? (u.content as Row[]) : []).map((c) => (c.type === 'content' ? String(c.content?.text ?? '') : c.type === 'diff' ? `파일 변경: ${c.path ?? ''}` : '')).filter(Boolean);
  if (parts.length) return parts.join('\n');
  return typeof raw?.error === 'string' ? raw.error : '';
}

interface CliRun {
  ok: boolean;
  text: string;
  cliSession: string | null;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
  /**
   * 마지막 모델 요청 하나의 입력(input + cacheRead + cacheWrite)과 그 답(창 사용 내역 — src/core/context-usage.ts).
   * 알 수 있는 실행기만 채운다: claude는 이 대화의 assistant 줄마다 실린 요청별 사용량(하위 에이전트 줄은 뺀다).
   * codex(turn.completed)와 agy(session/prompt 응답)는 차례 전체의 합계만 알려 줘 채우지 않는다.
   */
  last: { prompt: number; output: number } | null;
  model: string | null;
  costUsd: number | null;
  cancelled: boolean;
  failure: { cls: string; detail: string; releaseAt: number | null } | null;
  /** CLI가 상한에 닿아 스스로 멈췄으면 무엇에 닿았는지. 실패가 아니다 — 이어서 하라고 하면 계속된다. */
  limit?: 'turns' | 'budget';
  /** CLI가 알려 준 계정 한도 사용률(창마다 마지막 관측). Claude: 출력 흐름, Codex: 출력 흐름 또는 이번 실행의 rollout 파일. */
  rateLimits?: RateLimitSeen[];
}

/** CLI를 한 번 돌리고, 나오는 이벤트를 Iris의 메시지(블록)로 저장한다. */
async function runCli(db: Db, session: Row, profile: Row, account: Row | null, project: Row | null, prompt: string, system: string, signal: AbortSignal, onEvent?: (ev: LoopEvent) => void, images: string[] = []): Promise<CliRun> {
  const runner = profile.runner as 'claude' | 'codex' | 'agy';
  const resume: string | null = session.state.cli_session?.runner === runner ? session.state.cli_session.id : null;
  const env = workerEnv(db.home, project?.kind === 'git' ? project.path : null);
  // agy는 로그인 폴더를 바꾸는 공식 방법을 확인하지 못했다 — 계정별 로그인 폴더는 claude · codex에만 적용한다.
  if (account?.config_dir && runner !== 'agy') env[runner === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME'] = account.config_dir;
  const logPath = join(db.home, 'logs', `session-${session.id}.log`);
  const lastMsg = join(db.home, 'logs', `session-${session.id}.last.txt`);
  const out: CliRun = { ok: false, text: '', cliSession: resume, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, model: session.model ?? null, costUsd: null, cancelled: false, failure: null, last: null };
  const errors: string[] = [];
  const rateLimits = runner === 'codex' ? rateLimitCollector(codexRateLimits) : rateLimitCollector();
  const startedAt = Date.now();
  let resultSeen = false;
  let isError = false;
  let limit: CliRun['limit'];
  /** Claude Code의 입력 통로. 결과가 나오면 닫는다. */
  let stdin: { write: (s: string) => void; end: () => void } | null = null;
  const userLine = (text: string): string => `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } })}\n`;
  const save = (role: 'user' | 'assistant', content: Block[]) => { if (content.length) addMessage(db, session.id, role, content, { meta: { via: runner } }); };
  // 시험 상태의 계정이면, 모델이 실제로 답한 첫 증거(모델의 글 · 도구 호출)에서 바로 계정을 푼다. 실행이 끝나기를 기다리지 않는다.
  // CLI가 띄워졌다는 알림이나, 한도에 닿았을 때 CLI가 스스로 만든 안내 글은 증거가 아니다.
  let answered = !account || !isProbing(db, account.id);
  const replied = (text?: string) => {
    if (answered || (text !== undefined && (!text.trim() || looksLikeAccountNotice(text)))) return;
    answered = true;
    try { probeAnswered(db, account, `세션 ${session.id}`); } catch {}
  };
  const say = (text: string) => {
    replied(text);
    out.text = text;
    onEvent?.({ type: 'text', delta: text });
    save('assistant', [{ type: 'text', text }]);
  };

  /**
   * 나누기 알림(Claude Code): 이 요청의 도구 호출 수가 문턱에 닿으면 진행 중 피드백과 같은 입력 통로로 한 번 알린다(두 배에서 한 번 더).
   * 새 통로를 만들지 않는다 — 입력 통로가 열려 있을 때만 보낸다. 하위 · 검토 대화에는 알리지 않는다.
   */
  const splitNudge = (calls: number) => {
    if (!calls || !stdin || session.kind === 'sub' || session.kind === 'review') return;
    const t = patchTurn(db, session.id, (x) => { x.steps = (x.steps ?? 0) + calls; });
    const steps = t.steps ?? 0;
    // 한 응답의 호출 묶음이 두 문턱을 함께 넘었으면 두 알림을 모두 보낸다.
    for (let sent = t.split_nudges ?? 0; ; sent++) {
      const due = dueSplitNudge(getSettings(db).split_nudge_steps, steps, sent);
      if (!due) return;
      patchTurn(db, session.id, (x) => { x.split_nudges = sent + 1; });
      const text = splitNudgeText(steps, due.second, true);
      addMessage(db, session.id, 'user', [{ type: 'text', text }], { kind: 'harness', meta: { via: runner, split_nudge: steps } });
      stdin.write(userLine(text));
      noteSplitNudge(db, getSession(db, session.id), steps, due.second);
      onEvent?.({ type: 'status', text: splitNudgeLine(steps) });
    }
  };

  // 스킬 쓰임(src/core/skill-records.ts): 실행기가 내 준 도구 호출 · 결과에서 스킬 파일 읽기가 확인되면 센다. 같은 요청(턴) 안의 되풀이는 한 번.
  const skillReads = skillReadTracker(db.home);
  const skillScope = `turn:${runningTurnId(db, session) ?? `${session.id}:${startedAt}`}`;
  const noteSkills = (names: string[]) => { if (names.length) noteSkillsUsed(db, names, skillScope); };
  const seeSkills = (ev: Row) => { try { noteSkills(skillReads.event(ev)); } catch {} };

  const onClaude = (ev: Row) => {
    seeSkills(ev);
    if (typeof ev.error === 'string') errors.push(ev.error);
    if (ev.session_id) out.cliSession = ev.session_id;
    if (ev.type === 'rate_limit_event') rateLimits.see(ev);
    else if (ev.type === 'assistant') {
      const blocks = ((ev.message?.content ?? []) as Row[]).filter((b) => b.type === 'text' || b.type === 'tool_use');
      if (ev.message?.model !== '<synthetic>' && typeof ev.error !== 'string') for (const b of blocks) replied(b.type === 'text' ? String(b.text ?? '') : undefined);
      for (const b of blocks) {
        if (b.type === 'text' && b.text) { out.text = b.text; onEvent?.({ type: 'text', delta: b.text }); }
        else if (b.type === 'tool_use') onEvent?.({ type: 'tool_start', id: b.id, name: b.name, summary: `${b.name} ${JSON.stringify(b.input ?? {}).slice(0, 160)}` });
      }
      save('assistant', blocks as Block[]);
      // 창 사용 내역: 이 대화(하위 에이전트가 아닌) 요청의 사용량. 한 요청의 블록이 여러 줄로 오면 뒤 줄이 앞 줄을 덮는다.
      const mu = ev.message?.usage;
      if (mu && ev.message?.model !== '<synthetic>' && !ev.parent_tool_use_id) {
        out.last = { prompt: Number(mu.input_tokens ?? 0) + Number(mu.cache_read_input_tokens ?? 0) + Number(mu.cache_creation_input_tokens ?? 0), output: Number(mu.output_tokens ?? 0) };
      }
      if (ev.message?.model !== '<synthetic>') splitNudge(blocks.filter((b) => b.type === 'tool_use').length);
      if (ev.message?.model) out.model = ev.message.model;
    } else if (ev.type === 'user') {
      const results = (Array.isArray(ev.message?.content) ? (ev.message.content as Row[]) : []).filter((b) => b.type === 'tool_result').map((b) => {
        const text = typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((c: Row) => c.text ?? '').join('\n') : '';
        onEvent?.({ type: 'tool_end', id: b.tool_use_id, name: '', summary: '', is_error: Boolean(b.is_error), result: text.slice(0, 2000) });
        return { type: 'tool_result', tool_use_id: b.tool_use_id, content: text.slice(0, 30_000) || '(결과 없음)', ...(b.is_error ? { is_error: true } : {}) };
      });
      save('user', results as Block[]);
    } else if (ev.type === 'result') {
      isError = Boolean(ev.is_error);
      if (ev.subtype === 'error_max_turns') limit = 'turns';
      else if (ev.subtype === 'error_max_budget_usd') limit = 'budget';
      else if (ev.is_error && Array.isArray(ev.errors)) errors.push(...ev.errors.map(String));
      if (typeof ev.result === 'string' && ev.result) out.text = ev.result;
      if (typeof ev.total_cost_usd === 'number') out.costUsd = ev.total_cost_usd;
      const u = ev.usage ?? {};
      // 보탠 말이 결과 직전에 들어가면 CLI가 한 번 더 돌아 결과가 둘 나온다. 사용량은 더한다.
      const add = { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 };
      out.usage = resultSeen ? { input: out.usage.input + add.input, output: out.usage.output + add.output, cacheRead: out.usage.cacheRead + add.cacheRead, cacheWrite: out.usage.cacheWrite + add.cacheWrite } : add;
      resultSeen = true;
      // 더 받을 말이 없다고 알린다. 이미 써 넣은 말이 남아 있으면 CLI가 그것까지 처리하고 끝난다.
      stdin?.end();
      stdin = null;
    }
  };

  // 진행 중 피드백(Claude Code): 이 요청이 도는 동안 사용자가 보낸 말을 입력 통로에 써 넣는다. CLI가 다음 단계 사이에 받아 반영한다.
  const steer = () => {
    if (!stdin) return;
    for (const m of takeSteer(db, session.id)) {
      const images = m.attachments.filter((a) => kindOf(a) === 'image');
      const files = m.attachments.filter((a) => kindOf(a) !== 'image');
      let text = m.text;
      if (files.length) text = `${text}\n\n${attachmentNote(files)}`;
      if (images.length) text = `${text}\n\n[Iris 하네스] 사용자가 이미지 ${images.length}장을 붙였다. 아래 파일을 Read 도구로 직접 열어 보고 반영하라:\n${images.map((a) => `- ${a.path}`).join('\n')}`;
      addMessage(db, session.id, 'user', [{ type: 'text', text: m.text }, ...images.map(toImageRef)], { meta: { via: runner, steer: true, ...(files.length ? { files: files.map(toFileMeta) } : {}) } });
      stdin.write(userLine(text));
      recordHarness(db, session, '진행 중 피드백 반영');
      onEvent?.({ type: 'status', text: '보탠 말을 전했습니다 — 다음 단계에서 반영됩니다' });
    }
  };

  let n = 0;
  const onCodex = (ev: Row) => {
    seeSkills(ev);
    rateLimits.see(ev);
    if (ev.type === 'thread.started' && ev.thread_id) out.cliSession = ev.thread_id;
    else if (ev.type === 'error' && ev.message && !/^Reconnecting/.test(String(ev.message))) errors.push(String(ev.message));
    else if (ev.type === 'turn.failed') errors.push(String(ev.error?.message ?? 'turn failed'));
    else if (ev.type === 'turn.completed') {
      resultSeen = true;
      const u = ev.usage ?? {};
      const cached = u.cached_input_tokens ?? 0;
      out.usage = { input: Math.max(0, (u.input_tokens ?? 0) - cached), output: u.output_tokens ?? 0, cacheRead: cached, cacheWrite: 0 };
    } else if (ev.type === 'item.completed' && ev.item) {
      const it = ev.item as Row;
      const id = `cli_${session.id}_${now()}_${n++}`;
      if (it.type === 'agent_message' && it.text) say(String(it.text));
      else if (it.type === 'command_execution') {
        replied();
        const failed = it.exit_code != null && it.exit_code !== 0;
        onEvent?.({ type: 'tool_start', id, name: 'bash', summary: `$ ${String(it.command ?? '').slice(0, 200)}` });
        onEvent?.({ type: 'tool_end', id, name: 'bash', summary: '', is_error: failed, result: String(it.aggregated_output ?? '').slice(0, 2000) });
        save('assistant', [{ type: 'tool_use', id, name: 'bash', input: { command: String(it.command ?? '') } }]);
        save('user', [{ type: 'tool_result', tool_use_id: id, content: `${String(it.aggregated_output ?? '').slice(0, 30_000) || '(출력 없음)'}\n[종료 코드 ${it.exit_code ?? '?'}]`, ...(failed ? { is_error: true } : {}) }]);
      } else if (it.type === 'file_change') {
        replied();
        const changes = (Array.isArray(it.changes) ? it.changes : []).map((c: Row) => `${c.kind ?? '변경'} ${c.path ?? ''}`).join(', ');
        onEvent?.({ type: 'tool_start', id, name: 'edit_file', summary: `파일 변경: ${changes.slice(0, 200)}` });
        save('assistant', [{ type: 'tool_use', id, name: 'edit_file', input: { changes: it.changes ?? [] } }]);
        save('user', [{ type: 'tool_result', tool_use_id: id, content: changes || '파일을 바꿨습니다.' }]);
      }
    }
  };

  // Antigravity: ACP 통로로 부린다. 승인 요청은 Iris의 판정(하네스 본체 · Claude Code와 같은 함수)을 지나고, 하네스 도구 서버가 대화에 붙는다.
  if (runner === 'agy') {
    let buf = '';
    const flush = () => {
      const t = buf.trim();
      buf = '';
      if (!t) return;
      replied(t);
      out.text = t;
      save('assistant', [{ type: 'text', text: t }]);
    };
    const tools = new Map<string, { id: string; name: string; input: Row; saved: boolean; skills: string[] }>();
    const denied: string[] = [];
    const onUpdate = (u: Row) => {
      const kind = String(u.sessionUpdate ?? '');
      if (kind === 'agent_message_chunk') {
        const t = String(u.content?.text ?? '');
        buf += t;
        if (t) onEvent?.({ type: 'text', delta: t });
        // 조각만으로는 한도 안내인지 알 수 없어, 한 줄 이상 모인 글로 판단한다.
        if (buf.length >= 80 || buf.includes('\n')) replied(buf);
        return;
      }
      if ((kind !== 'tool_call' && kind !== 'tool_call_update') || !u.toolCallId) return;
      let t = tools.get(String(u.toolCallId));
      if (!t) {
        replied();
        flush(); // 도구를 부르기 전에 한 말을 먼저 남긴다
        const raw = (u.rawInput ?? u.args ?? {}) as Row;
        const isBash = u.kind === 'execute' && typeof raw.CommandLine === 'string';
        const name = isBash ? 'bash' : String(u.name ?? u.title ?? '도구');
        // 스킬 읽기 후보: 읽기 종류 도구의 경로, 실행 종류 도구의 명령(같은 규칙). 완료(completed)로 끝날 때만 센다.
        let skills: string[] = [];
        try {
          skills = u.kind === 'read' ? skillReadFromTool('read', { path: acpToolPath(u) }, db.home) : u.kind === 'execute' ? skillReadFromTool('bash', { command: acpToolCommand(u) }, db.home) : [];
        } catch {}
        t = { id: `cli_agy_${u.toolCallId}`, name, input: isBash ? { command: raw.CommandLine } : raw, saved: false, skills };
        tools.set(String(u.toolCallId), t);
        onEvent?.({ type: 'tool_start', id: t.id, name, summary: isBash ? `$ ${String(raw.CommandLine).slice(0, 200)}` : `${name} ${JSON.stringify(raw).slice(0, 160)}` });
      }
      if ((u.status === 'completed' || u.status === 'failed') && !t.saved) {
        t.saved = true;
        const failed = u.status === 'failed';
        if (!failed) noteSkills(t.skills);
        const result = acpToolText(u) || (failed ? '실행되지 않았습니다(거부됐거나 실패).' : '완료');
        onEvent?.({ type: 'tool_end', id: t.id, name: t.name, summary: '', is_error: failed, result: result.slice(0, 2000) });
        save('assistant', [{ type: 'tool_use', id: t.id, name: t.name, input: t.input }]);
        save('user', [{ type: 'tool_result', tool_use_id: t.id, content: result.slice(0, 30_000), ...(failed ? { is_error: true } : {}) }]);
      }
    };
    const onPermission = async (call: Row, aborted: () => boolean): Promise<boolean> => {
      const c = classifyAcpTool(call, session.cwd, db.home);
      // 하네스 자신의 도구는 묻지 않는다(파일도 바깥도 건드리지 않는다).
      if (c.tool.startsWith(ACP_IRIS)) return true;
      const d = await decideCliTool(db, session.id, c.tool, c.input, String(call.toolCallId ?? '') || null, { aborted, classified: c });
      if (d.behavior === 'deny') denied.push(`${c.summary.slice(0, 160)} — ${d.message}`);
      return d.behavior === 'allow';
    };
    const uploads = join(db.home, 'uploads', session.id);
    const srv = irisServer(db, session, false);
    // 프로필의 추가 인자는 `agy -p`(큐 작업)용이라 여기에는 붙이지 않는다 — `agy acp`는 받는 인자가 다르다.
    // CLI의 방식은 계획이 아니면(yolo가 적용되면 계획이어도) "기본"(수정 · 명령마다 묻는다)으로 둔다 — 그래야 전부 Iris의 판정을 지난다.
    const r = await runAcp({
      cmd: 'agy', args: ['acp', ...(existsSync(uploads) ? ['--add-dir', uploads] : [])], cwd: session.cwd, env, logPath, signal, timeoutMs: TIMEOUT_MS,
      resume, system, prompt, model: session.model ?? null, mode: cliPermission(db, session).acpMode,
      mcpServers: [{ name: 'iris', command: srv.command, args: srv.args, env: Object.entries(srv.env).map(([name, value]) => ({ name, value })) }],
      onUpdate, onPermission,
    });
    if (resume && !r.resumed && r.ok) buf += '\n\n[Iris] 앞선 Antigravity 대화를 잇지 못해 새 대화로 시작했습니다. 앞에서 나눈 내용이 이 답에 반영되지 않았을 수 있습니다.';
    // 승인이 나지 않으면 Antigravity는 이유를 듣지 못하고 그 자리에서 요청을 끝낸다(말없이 끝나기도 한다 — 2026-12-02 실측). 무슨 일이 있었는지 적어 준다.
    if (denied.length && !r.aborted) buf += `\n\n[Iris] 승인되지 않아 실행하지 않은 동작이 있습니다:\n${denied.map((x) => `- ${x}`).join('\n')}\nAntigravity는 거부되면 그 요청을 거기서 끝냅니다. 다른 방법으로 하게 하려면 다시 지시하세요.`;
    flush();
    out.cliSession = r.sessionId;
    out.usage = r.usage;
    if (r.model) out.model = r.model;
    // 계정의 모델 묶음별 남은 양(`agy -p "/usage"`, 모델을 부르지 않는다). 저장은 runCliTurn이 recordRateLimits로 한다.
    // 프로필에 계정이 없어도(CLI 기본 로그인) 등록된 agy 계정이 있으면 읽는다 — agy는 로그인이 하나라 그 계정들의 값이다(limitAccountIds).
    if (!r.aborted && !r.timedOut && !r.spawnError && limitAccountIds(db, 'agy', account).length) out.rateLimits = await probeAgyUsage(env, { signal });
    // 한도를 읽는 사이에 취소돼도 취소로 끝낸다.
    if (r.aborted || signal.aborted) return { ...out, cancelled: true };
    if (r.spawnError) return { ...out, failure: { cls: 'error', detail: `agy 명령을 실행하지 못했습니다: ${r.spawnError}. CLI가 설치돼 있고 PATH에 있는지 확인하세요.`, releaseAt: null } };
    if (r.timedOut) return { ...out, failure: { cls: 'error', detail: `제한 시간(${TIMEOUT_MS / 60_000}분) 초과`, releaseAt: null } };
    if (r.ok) return { ...out, ok: true };
    if (r.authRequired) return { ...out, failure: { cls: 'auth', detail: r.error ?? '로그인이 필요합니다.', releaseAt: null } };
    const { cls, releaseAt } = classifyFailure(r.error ?? r.tail);
    return { ...out, failure: { cls, detail: (r.error || r.tail.slice(-600)).trim().slice(0, 800), releaseAt } };
  }

  // 사용자가 승인하러 올 때까지 기다릴 수 있게, 승인 도구 호출의 제한 시간을 길게 둔다.
  if (runner === 'claude') env.MCP_TOOL_TIMEOUT = String(24 * 3600_000);
  // Codex에는 시스템 프롬프트를 붙이는 옵션이 없다. 대화를 처음 시작할 때 지시 앞에 한 번 붙인다.
  const first = runner === 'codex' && !resume ? `${system}\n\n---\n\n${prompt}` : prompt;
  const args = runner === 'claude' ? claudeArgs(db, session, profile, account, system, resume) : codexArgs(db, session, profile, resume, lastMsg, images);
  const poll = runner === 'claude' ? setInterval(() => { try { steer(); } catch {} }, Number(process.env.IRIS_STEER_POLL_MS ?? 700)) : null;
  const r = await exec({
    cmd: runner, args, cwd: session.cwd, env, stdin: runner === 'claude' ? userLine(first) : first, outPath: logPath, timeoutMs: TIMEOUT_MS, signal,
    ...(runner === 'claude' ? { onStdin: (w: { write: (s: string) => void; end: () => void }) => { stdin = w; } } : {}),
    onLine: (line) => {
      if (!line.startsWith('{')) return;
      try {
        (runner === 'claude' ? onClaude : onCodex)(JSON.parse(line));
      } catch {}
    },
  });
  if (poll) clearInterval(poll);
  stdin = null;
  out.rateLimits = rateLimits.list();
  // Codex가 출력 흐름에 한도를 알려 주지 않았으면 이번 실행이 남긴 rollout 파일에서 숫자만 보충한다(계정이 있을 때만 — 저장도 계정이 있을 때만 한다).
  if (runner === 'codex' && out.rateLimits.length === 0 && !r.spawnError && account) {
    out.rateLimits = readCodexRolloutLimits(account.config_dir || env.CODEX_HOME || join(homedir(), '.codex'), { threadId: out.cliSession, sinceMs: startedAt });
  }
  if (runner === 'codex' && existsSync(lastMsg)) {
    const t = readFileSync(lastMsg, 'utf8').trim();
    if (t && !out.text) say(t);
    rmSync(lastMsg, { force: true });
  }
  if (r.aborted) return { ...out, cancelled: true };
  if (r.spawnError) return { ...out, failure: { cls: 'error', detail: `${runner} 명령을 실행하지 못했습니다: ${r.spawnError}. CLI가 설치돼 있고 PATH에 있는지 확인하세요.`, releaseAt: null } };
  if (r.timedOut) return { ...out, failure: { cls: 'error', detail: `제한 시간(${TIMEOUT_MS / 60_000}분) 초과`, releaseAt: null } };
  // 상한에 닿아 멈춘 것은 실패가 아니다(CLI는 이때 오류로 끝난다). 어디까지 했는지는 CLI의 대화에 남아 있어 이어 갈 수 있다.
  if (resultSeen && limit) return { ...out, ok: true, limit };
  if (r.code === 0 && resultSeen && !isError && !errors.length) return { ...out, ok: true };
  // Claude CLI의 관측 줄(rate_limit_event)은 실패의 근거가 아니다 — 빼고 나서 꼬리를 자르고 분류한다.
  const output = withoutRateLimitEvents(r.output);
  const blob = `${errors.join('\n')}\n${out.text}\n${output.slice(-4000)}`;
  // Claude가 모델 이름을 못 알아본 것은 계정 한도 · 로그인 문제가 아니다 — 먼저 가려 쉬운 말로 알린다.
  const badModel = runner === 'claude' ? unrecognizedModel(blob, session.model) : null;
  if (badModel) return { ...out, failure: { cls: 'error', detail: badModel, releaseAt: null } };
  const { cls, releaseAt } = classifyFailure(blob);
  return { ...out, failure: { cls, detail: (errors.join('\n') || out.text || output.slice(-600)).trim().slice(0, 800), releaseAt } };
}

const loginHelp = (runner: string, account: Row | null): string =>
  runner === 'agy' ? 'agy  (터미널에서 한 번 실행해 Google 계정으로 로그인)' : runner === 'claude' ? `${account?.config_dir ? `CLAUDE_CONFIG_DIR="${account.config_dir}" ` : ''}claude  →  /login` : `${account?.config_dir ? `CODEX_HOME="${account.config_dir}" ` : ''}codex login`;

/**
 * CLI 실행기 프로필의 대화 턴 하나. 하네스 본체의 runTurn과 같은 결과 모양을 돌려준다.
 */
export async function runCliTurn(db: Db, sessionId: string, input: string | null, opts: { signal: AbortSignal; onEvent?: (ev: LoopEvent) => void; busy?: (accountId: string) => boolean; attachments?: Attachment[]; turnId?: string }): Promise<TurnResult> {
  let session = getSession(db, sessionId);
  const profile = inflateProfile(db.get('SELECT * FROM profiles WHERE id = ?', session.profile_id)!);
  const project = (session.project_id ? db.get('SELECT * FROM projects WHERE id = ?', session.project_id) : null) ?? null;
  const runner = profile.runner as string;
  if (!session.system) {
    const p = preamble(db, session, profile, project);
    patchSession(db, sessionId, { system: p.text });
    recordApplied(db, session, p.lessons);
    session = getSession(db, sessionId);
  } else if (runner === 'agy' && session.system.includes('도구는 붙어 있지 않다')) {
    // 예전 방식(agy -p)으로 시작한 대화의 지침에는 하네스 도구가 없다고 적혀 있다. 지금 방식에 맞게 다시 만든다.
    patchSession(db, sessionId, { system: preamble(db, session, profile, project).text });
    session = getSession(db, sessionId);
  }

  let prompt: string;
  /** 아직 건네지 않은 이어 온 대화의 발췌(첫 실제 요청이 끝나기 전까지는 끊긴 턴을 다시 보낼 때도 붙인다). */
  const carried = pendingCarry(db, sessionId);
  /** Codex에 -i 로 넘길 이미지. 이 턴의 첫 실행에만 붙인다. */
  let turnImages: string[] = [];
  if (input !== null) {
    // 맞는 스킬은 파일 위치로 알려 준다(CLI에는 load_skill이 없지만 파일은 읽을 수 있다).
    const skills = matchSkills(listSkills(db.home, project?.path ?? null), input);
    prompt = skills.length ? `${input}\n\n[Iris 하네스 안내] 이 요청에 맞아 보이는 절차 문서가 있다. 해당하면 먼저 읽고 따르라: ${skills.map((s) => `${s.name} — ${s.path}`).join(' , ')}` : input;
    if (skills.length) recordHarness(db, session, '스킬 안내');
    // 큰 일 가늠 안내가 없는 지침으로 시작한 기존 대화면 이 요청에 붙인다(지침은 도중에 다시 만들지 않는다 — Codex는 첫 실행에만 받는다).
    const guide = session.kind === 'sub' || session.kind === 'review' ? '' : splitGuideHint(session.system, { todo: runner === 'claude' ? 'mcp__iris__todo' : 'iris 서버의 todo', cli: true });
    if (guide) prompt = `${prompt}\n\n[Iris 하네스 안내] ${guide}`;
    // 붙인 이미지는 파일 위치로 알려 준다. CLI가 자기 도구로 그 파일을 열어 본다.
    const images = (opts.attachments ?? []).filter((a) => kindOf(a) === 'image');
    // 이미지가 아닌 첨부(오디오 · 영상 · 문서)는 위치를 적어 준다. CLI가 자기 도구로 연다.
    const files = (opts.attachments ?? []).filter((a) => kindOf(a) !== 'image');
    if (files.length) prompt = `${prompt}\n\n${attachmentNote(files)}`;
    // 이어 온 대화면 옛 대화의 발췌를 첫 요청 앞에 붙인다. 기록에는 사용자가 쓴 글만 남는다.
    // 건넸다는 표시는 실행기가 실제로 요청을 받아 끝낸 뒤에 남긴다(아래 루프) — 계정 대기로 미뤄지면 이어 갈 때 다시 붙는다.
    if (carried) prompt = `${carried}\n\n${prompt}`;
    // Claude Code에는 파일 위치로 알려 주고(Read 도구로 연다), Codex에는 -i 로 직접 붙인다.
    if (images.length && runner !== 'codex') prompt = `${prompt}\n\n[Iris 하네스] 사용자가 이미지 ${images.length}장을 붙였다. 아래 파일을 ${runner === 'claude' ? 'Read 도구로' : '파일 보기 도구로'} 직접 열어 보고 답하라:\n${images.map((a) => `- ${a.path}`).join('\n')}`;
    if (runner === 'codex') turnImages = images.map((a) => a.path);
    patchSession(db, sessionId, { state: { ...session.state, turn: { ...turnState({ state: {} }), tree: project ? treeHash(session.cwd) : null, input: input.slice(0, 400) } } });
    // 요청(turns) id를 남겨 undo · retry가 글과 요청을 정확히 잇는다(src/core/session-undo.ts).
    addMessage(db, sessionId, 'user', [{ type: 'text', text: input }, ...images.map(toImageRef)], { meta: { ...(opts.turnId ? { turn_id: opts.turnId } : {}), ...(files.length ? { files: files.map(toFileMeta) } : {}) } });
  } else {
    // 끊긴 턴: 마지막 사용자 메시지를 다시 보낸다. CLI 쪽 대화는 --resume으로 이어진다.
    const last = activeMessages(db, sessionId).filter((m) => m.role === 'user' && (m.content as Row[]).some((b) => b.type === 'text')).at(-1);
    prompt = `[Iris 하네스] 앞선 요청을 처리하던 중 하네스가 재시작돼 끊겼다. 지금 상태를 확인하고 이어서 끝내라.\n\n${String(((last?.content ?? []) as Row[])[0]?.text ?? '')}`;
    if (carried) prompt = `${carried}\n\n${prompt}`;
  }
  // 되돌리기 스냅숏(src/core/checkpoints.ts): 실행기는 도구 호출을 낱낱이 막을 수 없으므로 요청을 시작할 때(실행기를 부르기 직전) 한 번 남긴다.
  // 남겨야 하는데 못 남기면 실행기를 부르지 않고 이 요청을 오류로 끝낸다. 읽기만 하는 권한(계획 방식 · Codex 읽기 전용 샌드박스)이면 남기지 않는다.
  // 같은 요청을 이어 갈 때(계정 대기 · 재시작)는 그 요청의 스냅숏을 다시 쓴다(ensureTurnCheckpoint가 요청 id로 가른다).
  if (cliCanWrite(db, session, runner) && checkpointsWanted(db, session)) {
    try {
      ensureTurnCheckpoint(db, session, runningTurnId(db, session));
    } catch (e) {
      noteCheckpointFailure(db, session, e, `${runner} 실행기를 부르지 않음`);
      throw new Error(`되돌리기용 스냅숏을 남기지 못해 ${runner} 실행기를 부르지 않았습니다 — 이 요청은 파일을 바꾸지 않았습니다. 활동 기록(checkpoint.failed)에서 까닭을 보고 다시 보내세요.`);
    }
  }
  setSessionStatus(db, sessionId, 'running', `${runner} CLI가 응답을 만드는 중`);

  let verify: TurnResult['verify'] = null;
  let text = '';
  let stop: TurnResult['stop'] = 'end_turn';
  for (let round = 0; ; round++) {
    // 계정: 프로필의 기본 계정이 막혔으면 명시된 대체 계정으로만 옮기고, 없으면 기다린다. 계정이 없는 프로필은 CLI의 기본 로그인을 쓴다.
    const route = pickAccount(db, profile, session.model ?? profile.model, new Set(), opts.busy ?? (() => false));
    if ('wait' in route) throw new CliWait(waitText(route.wait), route.wait.until);
    recordMove(db, route, { session_id: sessionId, project_id: session.project_id });
    const account = route.account;
    const t0 = now();
    // 시험 상태의 계정이면 이 턴이 시험을 맡는다(응답이 와서 풀릴 때까지 다른 턴은 이 계정을 쓰지 않는다).
    const release = account && isProbing(db, account.id) ? holdProbe(account.id, sessionId) : () => {};
    let r: CliRun;
    try {
      r = await runCli(db, getSession(db, sessionId), profile, account, project, prompt, session.system, opts.signal, opts.onEvent, round === 0 ? turnImages : []);
    } finally {
      release();
    }
    // 발췌를 붙인 요청을 실행기가 받아 끝냈으면 그때(요청을 보낸 시각) 건넸다고 남긴다. 한도 · 로그인 실패는 치지 않는다.
    if (carried && r.ok) markCarryDelivered(db, sessionId, t0);
    if (r.cliSession) {
      const st = getSession(db, sessionId);
      patchSession(db, sessionId, { state: { ...st.state, cli_session: { runner, id: r.cliSession } }, input_tokens: st.input_tokens + r.usage.input + r.usage.cacheRead + r.usage.cacheWrite, output_tokens: st.output_tokens + r.usage.output });
    }
    // 창 사용 내역: 마지막 요청 하나의 값을 알면 남기고, 모르는 채로 답을 받았으면 지운다(옛 값을 지금 값처럼 보이지 않게).
    if (r.last || r.ok) {
      const st = getSession(db, sessionId);
      patchSession(db, sessionId, { state: { ...st.state, context_source: r.last ? runner : null, last_prompt_tokens: r.last?.prompt ?? null, last_output_tokens: r.last?.output ?? null } });
    }
    // CLI가 알려 준 한도 사용률: 계정이 있을 때만 남긴다(계정 없이 돈 대화는 어느 계정인지 모른다 — agy는 로그인이 하나라 등록된 agy 계정 모두). 보여 주기용 — 한도 판단에는 쓰지 않는다.
    for (const id of limitAccountIds(db, runner, account)) recordRateLimits(db, id, r.rateLimits);
    if (r.cancelled) {
      setSessionStatus(db, sessionId, 'idle', '멈춤');
      return { stop: 'cancelled', text: '' };
    }
    recordModelCall(db, { account_id: account?.id ?? null, profile_id: profile.id, session_id: sessionId, project_id: session.project_id, model: r.model ?? `${runner} (기본 모델)`, purpose: 'main', duration_ms: now() - t0, ok: r.ok, error_class: r.failure?.cls ?? null, usage: r.usage });
    if (!r.ok) {
      const f = r.failure!;
      if (account && f.cls === 'rate_limit') {
        markLimited(db, account, session.model ?? profile.model, f.detail, f.releaseAt, `세션 ${sessionId}`);
        continue; // 대체 계정이 있으면 그쪽으로, 없으면 위에서 기다림으로 넘어간다
      }
      if (account && f.cls === 'auth') {
        markAuthBlocked(db, account, f.detail, `세션 ${sessionId}`);
        continue;
      }
      throw new Error(f.cls === 'auth' ? `${runner} CLI가 로그인돼 있지 않습니다. 터미널에서 다시 로그인하세요: ${loginHelp(runner, account)}\n\n${f.detail}` : f.cls === 'rate_limit' ? `${runner} 구독의 사용 한도에 닿았습니다.${f.releaseAt ? ` ${fmtTime(f.releaseAt).slice(0, 16)} 이후에 다시 됩니다.` : ''}\n\n${f.detail}` : `${runner} CLI 실행이 실패했습니다: ${f.detail}`);
    }
    if (account) {
      clearProbes(db, account, `세션 ${sessionId}`);
      checkBudget(db, account);
    }
    text = r.text;
    // 상한에 닿아 멈췄거나 거부가 이어져 차단기가 올라갔으면, 하다 만 상태를 검증해 돌려보내지 않고 여기서 사용자에게 넘긴다.
    if (r.limit || breakerTripped(db, sessionId)) {
      const note = r.limit === 'turns' ? `[Iris] 이번 요청의 호출 상한(${profile.max_turns}회)에 닿아 멈췄습니다. 하던 일은 대화에 남아 있습니다 — "이어서"라고 하면 계속합니다.`
        : r.limit === 'budget' ? '[Iris] 이 계정의 오늘 남은 예산에 닿아 멈췄습니다. 계정 화면에서 예산을 바꾸거나 내일 "이어서"라고 하면 계속합니다.'
        : '[Iris] 승인되지 않은 동작이 이어져 이번 요청에서는 더 묻지 않고 멈췄습니다. 어떻게 할지 알려 주세요.';
      addMessage(db, sessionId, 'assistant', [{ type: 'text', text: note }], { meta: { via: runner } });
      opts.onEvent?.({ type: 'text', delta: `\n\n${note}` });
      text = text ? `${text}\n\n${note}` : note;
      stop = r.limit ? 'budget' : 'denied';
      if (stop === 'denied') recordHarness(db, getSession(db, sessionId), '거부 누적 차단');
      break;
    }

    // 끝난 뒤: 파일이 바뀌었으면 하네스가 검증 명령을 직접 돌리고, 실패하면 CLI에게 돌려보낸다.
    if (project && session.kind === 'chat') {
      const v = await chatVerify(db, sessionId, project, opts.signal, opts.onEvent);
      if (v.ran) verify = { passed: v.passed, commands: Array.isArray(project.verify) ? project.verify : JSON.parse(project.verify ?? '[]') };
      if (v.back && round < 3) {
        addMessage(db, sessionId, 'user', [{ type: 'text', text: v.back }], { kind: 'harness' });
        prompt = v.back;
        setSessionStatus(db, sessionId, 'running', `${runner} CLI가 응답을 만드는 중`);
        continue;
      }
    }
    break;
  }

  const s = getSession(db, sessionId);
  const t = turnState(s);
  const tree = project ? treeHash(s.cwd) : null;
  const changed = tree !== null && tree !== t.tree;
  if (changed) addJournal(db, { project_id: s.project_id, session_id: s.id, profile_id: s.profile_id, title: t.input || s.title, outcome: verify ? (verify.passed ? '완료·검증 통과' : '완료·검증 실패') : '완료·미검증', summary: text, files: changedFiles(s.cwd) });
  setSessionStatus(db, sessionId, 'idle', stop === 'budget' ? '상한에 닿아 멈춤' : stop === 'denied' ? '승인되지 않은 동작이 이어져 멈춤 — 지시를 기다림' : '');
  emit(db, { type: 'cli.turn', actor: 'engine', project_id: s.project_id, message: `${runner} CLI 응답 완료${stop !== 'end_turn' ? ` (${stop})` : ''}`, data: { session_id: sessionId } });
  return { stop, text, verify };
}
