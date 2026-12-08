// iris CLI. 읽기·쓰기는 저장소(DB)에 직접 하고, 실행은 엔진(iris serve)이 맡는다.
import { existsSync, mkdirSync, readFileSync, writeFileSync, watch } from 'node:fs';
import { join, dirname, delimiter } from 'node:path';
import { spawnSync } from 'node:child_process';
import { LOGO_HINT, listRunnerLogos } from '../core/runner-logos.ts';
import { randomBytes } from 'node:crypto';
import { openDb, type Db, type Row } from '../core/db.ts';
import { IrisError, fmtTime, fmtTokens, resolveHome, defaultHome } from '../core/util.ts';
import { readableLine, readableLog } from '../engine/logview.ts';
import * as cfg from '../core/config.ts';
import { resolveContextWindow } from '../core/context-window.ts';
import { assumedWindowNotice } from '../core/context-usage.ts';
import { listModelGroups } from '../core/models.ts';
import * as tk from '../core/tasks.ts';
import { attemptKindsText } from '../core/attempt-kinds.ts';
import { setTaskAfter } from '../core/order.ts';
import { resolveAsAdvised, CLASS_KO, yoloSupervisorGaps } from '../core/supervise.ts';
import { setYolo, yoloState, yoloHeadLine, yoloUntilText, yoloUnlockedKinds } from '../core/yolo.ts';
import { pauseQueue, queueHeadLine, queueState, resumeQueue } from '../core/queue-pause.ts';
import { pauseTask, resumeTask, reassignTask, taskPauseInfo, pauseLine, withPauseInfo, taskDetailView, reassignLine, type ReassignRecord } from '../core/task-pause.ts';
import { sessionActivityText } from '../core/session-activity-text.ts';
import { needsEngine, parseWaitUntil, resolveWaitScope, waitReason, waitSnapshot, waitingEntered, WAIT_POLL_MS, WAIT_REASON_KO, WAIT_TIMEOUT_EXIT, type WaitSnapshot } from '../core/wait.ts';
import { AGENT_NOTE_ACTOR, inAgentShell, checkRelayedWords, inboxResolver } from '../core/decisions.ts';
import * as sch from '../core/schedules.ts';
import { emit, listEvents } from '../core/events.ts';
import { addDenyRule, addDenySite, denyGapRunners, denyGapText, listDenyRules, listDenySites, removeDenyRule, removeDenySite } from '../core/deny-rules.ts';
import { checkpointUsage, deleteCheckpoints, listCheckpoints, pruneCheckpoints } from '../core/checkpoints.ts';
import { fmtBytes } from '../core/attachments.ts';
import { getSettings, updateSettings, engineStatus, appVersion, DEFAULT_BACKUP_KEEP } from '../core/settings.ts';
import { OVERRIDABLE_KINDS, YOLO_EXEMPT_GROUPS } from '../core/inbox-owner.ts';
import { Engine } from '../engine/engine.ts';
import { createApp, isLoopback, fileToken } from '../server/server.ts';
import { diffText, diffStat, revParse } from '../engine/git.ts';
import { loadRules, rulesSummary, readFromBase, COMMON_LIMIT } from '../engine/rules.ts';
import { CHAT_YOLO_HEAD, chatCmd } from './chat.ts';
import { listSessions, sessionDetail, cancelTurns, deleteSession } from '../core/sessions.ts';
import { exportTranscript, transcriptEntries } from '../core/transcript-export.ts';
import { applyNextMode } from '../core/turn-boundary.ts';

import { skillCmd, usageCmd, lessonCmd, discordCmd, onOff, limitsText, type Cli } from './extra.ts';
import { mcpCmd, serviceCmd, mailboxCmd } from './more.ts';
import { todoCmd } from './todo.ts';
import { backupCmd, restoreCmd, updateCmd } from './ops.ts';
import { connectCmd } from './connect.ts';
import { calendarCmd } from './calendar.ts';
import { mailCmd } from './mail.ts';
import { startCalendarSync } from '../connect/calendar.ts';
import { startMailSync } from '../connect/mail.ts';
import { startPlanner } from '../connect/planner.ts';
import { todayView } from '../connect/brief.ts';
import { runApprovedCalendarWrites, startCalendarWrites } from '../connect/agent-calendar.ts';
import { runApprovedMailSends, startMailSends } from '../connect/mail-drafts.ts';
import { defaultSecretStore } from '../connect/secrets.ts';
import { startMailbox } from '../gateway/mailbox.ts';
import { startOsNotifier } from '../core/osnotify.ts';
import { closeMcp } from '../agent/mcp.ts';
import { accountUsage, COST_NOTE, parseSince } from '../core/usage.ts';
import { blockerLine, blockerListCell, fmtDuration, stalledGroups, taskTimes, GLOBAL_KINDS, STOOD_KEYS, TIME_LABEL, type StalledGroup } from '../core/blockers.ts';
import { outsideTouchesStats, outsideTouchesText, overlapPassStats, overlapPassWhyText } from '../core/overlap.ts';
import { quietText } from '../core/quiet-run-view.ts';
import { refreshAgyLimits } from '../engine/runners/agy.ts';
import { serveApprove } from '../agent/cli-approve.ts';
import { YOLO_ALLOWS_DATA_HOME } from '../agent/permissions.ts';
import { createDiscordBridge } from '../gateway/discord.ts';
import { checkLogins, liveExitCode, projectPlace, startupLoginCheck, PROMPT_TEXT, type LoginCheck } from '../engine/logincheck.ts';
import { loginHint } from '../core/routing.ts';
import { flakyStats, FLAKY_ALERT_OVER } from '../core/flaky.ts';
import { webhookCmd } from './webhook.ts';
export const ACTOR = 'user:cli';

/**
 * 작업 · 검토 지시문에 실리는 글을 남기는 명령(task say · task retry · inbox resolve)과 task cancel · inbox dismiss,
 * 작업 명령(task add — 예정 · 보통 모두 · task after · task edit · task ready 등)의 글쓴이 · 처리자.
 * --as <user|agent> > --on-behalf(inbox resolve에서만 — 에이전트) > IRIS_ACTOR > 에이전트 CLI 안(inAgentShell — 환경 변수가 있다 / 없다만) > user.
 * agent면 ext-agent:cli(에이전트 — 사용자 결정으로 싣지 않는다). 신원 확인이 아니라 호출한 쪽이 준 이름표 · 환경을 믿는다.
 */
export function noteActor(a: Args, opts: { relay?: boolean } = {}): string {
  const flag = a.flags.as;
  if (flag !== undefined && typeof flag !== 'string') throw new IrisError('bad_args', '--as 에는 user 또는 agent를 주세요.');
  const relay = a.flags['on-behalf'] !== undefined;
  if (relay && !opts.relay) throw new IrisError('bad_args', '--on-behalf 는 확인 요청 처리(iris inbox resolve)에만 씁니다.');
  if (relay && flag === 'user') throw new IrisError('bad_args', '--on-behalf 는 에이전트가 사용자 말을 옮길 때 씁니다 — --as user와 함께 줄 수 없습니다.');
  // 환경 변수가 없을 때만 다음 순서로. 빈 문자열도 그 밖의 값으로 보고 거절한다.
  const v = flag ?? (relay ? 'agent' : undefined) ?? process.env.IRIS_ACTOR ?? (inAgentShell() ? 'agent' : 'user');
  if (v === 'user') return ACTOR;
  if (v === 'agent') return AGENT_NOTE_ACTOR;
  const hint = v === 'operator' ? ' operator는 agent로 이름이 바뀌었습니다 — agent를 쓰세요.' : '';
  throw new IrisError('bad_args', `${flag !== undefined ? '--as' : 'IRIS_ACTOR'} 는 user 또는 agent여야 합니다(받은 값: ${v}).${hint}`);
}
/**
 * settings --inbox-owner "<종류>=user|agent|default[,...]": 지금 덮어쓰기에 얹은 새 맵. default는 그 종류의 덮어쓰기를 지운다(표대로).
 * 처리자는 noteActor — 에이전트 CLI 안에서 --as 없이 부르면 에이전트 이름표가 붙어 updateSettings가 거절한다.
 */
function inboxOwnerPatch(cur: Record<string, 'user' | 'agent'>, spec: string): Record<string, 'user' | 'agent'> {
  const next = { ...cur };
  for (const part of spec.split(',').map((x) => x.trim()).filter(Boolean)) {
    const m = /^([a-z_]+)=(user|agent|default)$/.exec(part);
    if (!m) throw new IrisError('bad_args', `--inbox-owner 는 <종류>=user|agent|default 꼴로 주세요(쉼표로 여럿): ${part}`);
    // default(지우기)도 종류를 검사한다 — 잘못 친 종류가 조용히 넘어가지 않게.
    if (!OVERRIDABLE_KINDS.includes(m[1]!)) throw new IrisError('bad_value', `inbox_owner에 둘 수 없는 종류입니다: ${m[1]}. 둘 수 있는 것: ${OVERRIDABLE_KINDS.join(', ')}`);
    if (m[2] === 'default') delete next[m[1]!];
    else next[m[1]!] = m[2] as 'user' | 'agent';
  }
  return next;
}
/** inbox resolve --on-behalf "<사용자 말 원문>". 없으면 undefined. 빈 글 · 공백뿐 · 너무 긴 글은 오류. */
function relayedWords(a: Args): string | undefined {
  const v = a.flags['on-behalf'];
  if (v === undefined) return undefined;
  if (typeof v !== 'string') throw new IrisError('bad_args', '--on-behalf 에는 사용자 말 원문을 주세요.');
  return checkRelayedWords(v);
}
const WHO: Record<string, string> = { user: '[사용자]', agent: '[에이전트]' };
const who = (k: string | null | undefined) => (k && WHO[k] ? WHO[k]! : '');

interface Args {
  _: string[];
  flags: Record<string, string | boolean | string[]>;
}

const MULTI = new Set(['verify', 'protect', 'hide', 'fallback', 'arg', 'user', 'env', 'image', 'file', 'perm', 'event', 'option']);
const BOOL = new Set(['json', 'help', 'force', 'no-common', 'no-split', 'no-engine', 'open', 'all', 'follow', 'fixes-baseline', 'once', 'yes', 'apply', 'tools-only', 'raw', 'clear', 'unread', 'threads', 'sent', 'show', 'live', 'prompt', 'as-advised', 'accounts', 'planned', 'refresh', 'yolo', 'with-secrets', 'check', 'dry-run']);

/** 명세 시험(test/spec-cli.test.ts)이 옵션 값의 꼴(값 없는 옵션 · 여러 번 주는 옵션)을 읽는 내보내기. 동작에는 쓰지 않는다. */
export const CLI_FLAG_KINDS: { readonly bool: ReadonlySet<string>; readonly multi: ReadonlySet<string> } = { bool: BOOL, multi: MULTI };

function parseArgs(argv: string[]): Args {
  const out: Args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--') {
      out._.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = eq > 0 ? a.slice(2, eq) : a.slice(2);
      let val: string | boolean;
      if (eq > 0) val = a.slice(eq + 1);
      else if (BOOL.has(key)) val = true;
      else {
        val = argv[++i] ?? '';
        if (val === '' && argv[i] === undefined) throw new IrisError('bad_args', `--${key} 에 값이 필요합니다.`);
      }
      if (MULTI.has(key)) ((out.flags[key] as string[] | undefined) ?? (out.flags[key] = [])).push(String(val));
      else out.flags[key] = val;
    } else if (a === '-h') out.flags.help = true;
    else if (a === '-f') out.flags.follow = true;
    else out._.push(a);
  }
  return out;
}

const str = (a: Args, k: string): string | undefined => (typeof a.flags[k] === 'string' ? (a.flags[k] as string) : undefined);
const list = (a: Args, k: string): string[] | undefined => (Array.isArray(a.flags[k]) ? (a.flags[k] as string[]) : undefined);
const num = (a: Args, k: string): number | undefined => (str(a, k) !== undefined ? Number(str(a, k)) : undefined);
/** "" 또는 "none"은 값을 비우라는 뜻이다. */
const nullable = (a: Args, k: string): string | null | undefined => {
  const v = str(a, k);
  return v === undefined ? undefined : v === '' || v === 'none' ? null : v;
};

// ───────────────────────── 출력 ─────────────────────────

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code: string, s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const dim = (s: string) => c('2', s);
const bold = (s: string) => c('1', s);
const STATUS_COLOR: Record<string, string> = { planned: '0', queued: '36', running: '34', waiting: '33', needs_user: '35', done: '32', cancelled: '2' };
const STATUS_KO = tk.TASK_STATUS_KO;
const STAGE_KO: Record<string, string> = { work: '작업', verify: '검증', review: '리뷰', merge: '반영' };

function width(s: string): number {
  let w = 0;
  for (const ch of s.replace(/\x1b\[[0-9;]*m/g, '')) {
    const cp = ch.codePointAt(0)!;
    w += cp >= 0x1100 && (cp <= 0x115f || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6)) ? 2 : 1;
  }
  return w;
}

/** "12초 전", "4분 전". */
function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  return s < 90 ? `${s}초 전` : s < 5400 ? `${Math.round(s / 60)}분 전` : `${(s / 3600).toFixed(1)}시간 전`;
}

function clip(s: string, max: number): string {
  s = s.replace(/\s+/g, ' ');
  if (width(s) <= max) return s;
  let out = '';
  for (const ch of s) {
    if (width(out + ch) > max - 1) break;
    out += ch;
  }
  return `${out}…`;
}

function table(headers: string[], rows: string[][]): void {
  if (!rows.length) {
    console.log(dim('(없음)'));
    return;
  }
  const w = headers.map((h, i) => Math.max(width(h), ...rows.map((r) => width(r[i] ?? ''))));
  const line = (r: string[]) => r.map((cell, i) => (cell ?? '') + ' '.repeat(Math.max(0, w[i]! - width(cell ?? '')))).join('  ').trimEnd();
  console.log(dim(line(headers)));
  for (const r of rows) console.log(line(r));
}

/** 예정 작업의 상태 글: 대기 중 확인 요청이 있으면 "결정 필요", 없으면 "예정"(단계는 붙이지 않는다). */
const plannedText = (t: Row) => (Number(t.pending_inbox) > 0 ? '결정 필요' : STATUS_KO.planned!);
/** 예정 작업의 사유가 상태 글("결정 필요" 등)로 시작하는가 — 그러면 상태 글을 한 번만 찍는다. */
const plannedReasonHasLabel = (t: Row): boolean => t.status === 'planned' && typeof t.status_reason === 'string' && t.status_reason.startsWith(plannedText(t));
/** 세워 둔 작업인가(작업 행의 pause, 또는 iris wait 사진의 paused). */
const isPausedRow = (t: Row): boolean => t.paused === true || taskPauseInfo(t) !== null;
const statusText = (t: Row): string => {
  // 세워 둔 작업: "세워 둠(<지금 상태>)" — 도는 작업을 세우면 같은 단계의 대기열로 돌아가므로, 상태만 보면 세운 것을 알 수 없다.
  if (isPausedRow(t) && t.status !== 'done' && t.status !== 'cancelled') return c('33', `세워 둠(${t.status === 'planned' ? plannedText(t) : `${STATUS_KO[t.status]}·${STAGE_KO[t.stage]}`})`);
  if (t.status === 'planned') return c(Number(t.pending_inbox) > 0 ? '35' : STATUS_COLOR.planned!, plannedText(t));
  return c(STATUS_COLOR[t.status] ?? '0', t.status === 'done' || t.status === 'cancelled' ? STATUS_KO[t.status]! : `${STATUS_KO[t.status]}·${STAGE_KO[t.stage]}`);
};
/** 예정 작업을 누가 올렸는가: 에이전트면 [에이전트], 그 밖은 처리자 이름표(없으면 원문). */
const plannedBy = (t: Row): string => {
  const r = inboxResolver(t.created_by, null);
  return r?.resolver === 'agent' ? WHO.agent! : r?.label ?? String(t.created_by ?? '-');
};
/** 목록의 사유 칸(예정): [에이전트] 머리 + 메모, 없으면 결정 필요 사유, 둘 다 없으면 "지시서 대기". */
const plannedReason = (t: Row): string => {
  const head = inboxResolver(t.created_by, null)?.resolver === 'agent' ? `${WHO.agent} ` : '';
  return `${head}${t.plan_note ? t.plan_note : Number(t.pending_inbox) > 0 ? t.status_reason : '지시서 대기'}`;
};

function out(a: Args, value: unknown, human: () => void): void {
  if (a.flags.json) console.log(JSON.stringify(value, null, 2));
  else human();
}

const warn = (ws: string[]) => ws.forEach((w) => console.log(c('33', `주의: ${w}`)));

// ───────────────────────── 도움말 ─────────────────────────

/** 도움말 글. 내보내기는 명세 시험이 "숨은 옵션" 표시를 맞춰 보는 데만 쓴다(목록은 여기서 얻지 않는다). */
export const HELP = `${bold('iris')} — 에이전트 작업 운영 도구 (${appVersion()})

${bold('시작하기')}
  iris init                         데이터 홈을 만들고 다음 할 일을 안내
  iris demo                         임시 저장소와 가짜 작업자로 전체 흐름을 바로 체험
  iris serve [--port 4747]          웹 화면 + 엔진 실행 (작업은 엔진이 돌 때만 진행)
  iris status                       엔진·큐·확인함 요약 · "서 있는 것"(진행되지 않는 작업을 뿌리 원인별로 묶음, 사용자 몫 요청이 맨 위)
  iris doctor                       실행 환경 점검
  iris doctor --live [--prompt]     계정마다 큐 작업자가 받는 환경 그대로 CLI 로그인 확인(모델 호출 없음). --prompt: 확인 명령이 없는 CLI(agy)에 짧은 요청 1건(사용량 듦)

${bold('대화')} (하네스 본체로 직접 일하기)
  iris chat [--project <p>] [--profile <p>] [--mode plan|ask|edit|auto] [--yolo] ["한 번만 보낼 메시지"]
  iris chat --resume <세션 id> [--yolo]
    --yolo · 대화 중 /yolo [on|off]: 이 대화에서 도구 승인 물음을 건너뜀(외부 동작 · 보호 경로는 그대로 묻고, ${YOLO_ALLOWS_DATA_HOME ? '키체인은 막힘 — 개발 중에는 데이터 홈도 막지 않음(정식 버전에서 다시 막음)' : '데이터 홈 · 키체인은 막힘'}). 사용자만(--as agent · 에이전트 CLI 안에서는 거절)
    iris yolo는 큐의 확인함, 대화의 yolo는 iris chat --yolo · /yolo — 따로 켠다
  iris chat --image <이미지 파일>... "이 화면에서 뭐가 잘못됐어?"     이미지를 붙여 보내기(대화 중에는 /image <파일>)
  iris chat --file <파일>... "이 녹음 내용 정리해 줘"               오디오 · 영상 · 문서 붙이기(대화 중에는 /file <파일>). 모델에는 파일 위치가 전달된다
    대화 중 /rollback [<번호> [파일]] · /undo · /retry: 작업 폴더를 스냅숏 때로 되돌리기(바뀔 파일을 보이고 y/N) · 마지막 주고받기를 기록에서 빼기(파일은 그대로) · 마지막 메시지 다시 보내기
  iris checkpoints [list] | show <세션 id>   되돌리기 스냅숏: 대화별 개수 · 크기 · 합계 / 한 대화의 목록
  iris checkpoints prune [<세션 id> | --all] --yes   정리: 대화 하나 · 모두의 스냅숏을 지움. 대화 없이 주면 지워진 대화의 남은 폴더를 치우고 한도를 적용. 사용자만(--as agent는 거절)
  iris session list [--all] | show <id> | stop <id> | rm <id>
  iris session export <id> [--format md|html] [--from <메시지 번호>] [--to <메시지 번호>] [--out <파일>]   대화를 .md · .html로(번호는 show의 #)

${bold('구성')}
  iris account add --name <이름> --runner native --provider anthropic|openai [--base-url <주소>] [--key-env <환경 변수 이름>]
  iris account add --name <이름> --runner claude|codex|agy|shell|fake [--config-dir <폴더>] [--command <셸 명령>] [--identity <실제 계정 ID>]
  iris account list | rename <계정> <새 이름> | set <계정> [...] | rm <계정> | clear <계정> [--model <m>] [--reason <사유>]
  iris profile add --name <이름> --runner <실행기> [--account <계정>] [--fallback <계정>]... [--model <모델>] [--instructions <글>|@파일] [--arg <실행기 인자>]...
                   native 전용: [--mode plan|ask|edit|auto] [--context-window <토큰>] [--effort low|medium|high|xhigh|max]
                   native · claude: [--max-turns N]   요청 하나의 모델 호출 상한(기본 native 60 · claude 200). 닿으면 정리하고 멈추며 "이어서"로 계속한다
  iris profile list | set <프로필> [...] | rm <프로필>
  iris model list [--runner <실행기>] [--account <계정>] [--refresh]   실행기 · 계정별 쓸 수 있는 모델(1시간 캐시, --refresh 로 다시 조회)
  iris project add --name <이름> --path <폴더> [--base <브랜치>] [--verify <명령>]... [--merge auto|approval|none]
                   [--profile <기본 작업자>] [--reviewer <리뷰어>] [--protect <glob>]... [--max-attempts N] [--max-review-rounds N] [--webhook <URL>] [--timeout-min N] [--chat-verify on|off]
                   --webhook <URL>: Iris가 밖으로 알리는 쪽(작업이 끝나면 POST). 밖에서 신호를 받아 작업을 만드는 들어오는 웹훅은 iris webhook
                   [--parallel N]   이 프로젝트의 작업이 동시에 차지할 단계 수(0 ~ 20, 기본 0 = 상한 없음). 닿으면 그 작업은 건너뛰고 다음 작업이 돈다
                   [--shared-files '<글롭>,…'|none]   공용 파일(저장소 안 상대 경로 글롭, 50개까지, 기본 없음). 두 작업의 고칠 영역이 이 안에서만 겹치면 줄 세우지 않고 같이 시작
                   [--max-steps N]   작업 단계 실행 한 번의 걸음(도구 호출 수) 상한(0 ~ 5000, 기본 250, 0 = 상한 없음). 넘으면 실행을 끊고 시도 하나를 쓴다. 리뷰 · 감독 · 대화에는 걸지 않는다
                   [--hide <경로>]...   큐 작업의 작업자·리뷰어가 읽지 못하게 숨길 경로(macOS 샌드박스). "!경로"는 숨긴 폴더 안에서 열어 둘 곳. 비우려면 --hide ""
                   [--rules-file <경로>]   작업 기준 문서(저장소 뿌리 기준 상대 경로, git만). 기준 브랜치의 글을 작업 · 검토 지시문에 싣는다. 지우려면 none
                   [--supervisor <프로필>|none] [--supervisor-auto off|fix] [--supervisor-max N]   멈춤 감독: 작업에 묶인 확인 요청에 의견을 붙이는 프로필(작업자와 달라야 함).
                                           fix면 "고칠 일"로 가른 것을 작업 하나에 N번(기본 2)까지 스스로 돌려보낸다
                   [--split off|auto]   나누기(git만, 기본 off). auto면 새 change 작업의 작업자가 먼저 크기를 가늠해, 크면 docs/tasks/split/<작업 id>-NN-*.md 지시서만 쓰고
                                           반영 뒤 그것들이 차례로 작업으로 올라간다. 작업마다 끄려면 task add --no-split
  iris project list | set <프로젝트> [...] | rm <프로젝트>
                   상호 검토: [--description "<다른 에이전트에게 보일 한 줄 소개>"] [--reviewer <검토 프로필>] [--auto-review on|off]
  iris account usage [--refresh [<계정>]]   계정별 사용량(오늘·7일·30일), 하루 예산, 알려 준 한도. --refresh: agy 계정의 한도를 실행 없이 지금 읽어 온다(모델 호출 없음)
                   단가·예산(account add/set): [--price-in <$/100만 토큰>] [--price-out <$>] [--daily-tokens <토큰>] [--daily-budget <$>]  (지우려면 none)
                   [--usage-window-usd <$>]   이 계정의 5시간 창을 환산 비용으로 얼마로 볼지. 있으면 iris usage --accounts 에 "창의 약 N%"를 보인다(지우려면 none)
  iris settings [--max-parallel N] [--limit-wait-min N] [--learning auto|propose|off] [--search auto|off] [--searxng-url <주소>|none] [--os-notify off|inbox|all] [--media-url <주소>|none] [--calendar-sync-min N]
                [--verify-parallel N]   같은 저장소(프로젝트 경로)에서 동시에 돌릴 검증 단계 수(기본 1 — 차례로). 작업 · 검토 단계는 같이 돈다
                [--repo-parallel N]   같은 저장소를 쓰는 프로젝트들의 작업이 동시에 차지할 단계 수(0 ~ 20, 기본 0 = 상한 없음). 닿으면 그 작업은 건너뛰고 다음 작업이 돈다
                [--verify-retry-max N]  흔들림 의심 검증을 같은 커밋에서 그 명령만 다시 돌리는 횟수(0 ~ 5, 기본 1). 0이면 다시 돌리지 않는다
                [--review-parse-retries N]   리뷰 판정을 못 얻었을 때 묻기 전에 리뷰를 다시 돌리는 횟수(0 ~ 5, 기본 1 — 두 번째 실패에서 물음)
                [--verify-timeout-ask-at N]  시간 초과뿐인 검증 실패가 같은 커밋에서 N번째(1 ~ 10, 기본 2)면 검증만 다시 하지 않고 물음
                [--stale-inbox-min N]   작업에 묶인 결정과 에이전트 몫이 N분(기본 30) 넘게 서 있으면 알림(그 뒤 한 시간에 한 번까지). 0이면 끔
                [--quiet-run-min N] [--quiet-run-repeat-min N]   큐 실행(작업 · 검증 · 검토)이 마지막 활동 뒤 N분(기본 20, 0이면 끔) 조용하면 확인함에 항목을 엶 /
                                        같은 실행이 또 조용해졌을 때 다시 열기까지의 간격(분, 기본 60). 둘 다 0 ~ 1440
                [--overlap-wait-max-min N]   고칠 영역이 겹쳐 기다리는 작업이 N분(기본 30, 0 ~ 1440, 0이면 상한 없음) 지나면 기다리지 않고 같이 시작
                [--split-nudge-steps N] 대화의 한 요청에서 도구 호출이 N번(기본 40)에 닿으면 남은 일을 todo로 나누고 delegate로 맡기라고 한 번 알림(2N에서 한 번 더). 0이면 끔
                [--delegate-stall-min N] 하위 에이전트(delegate)에서 진전(모델 응답 · 도구 호출 · 도구 결과)이 N분(기본 10) 없으면 멈추고 부모에게 오류로 돌려줌. 0이면 끔
                [--delegate-max-min N] 하위 에이전트 하나의 전체 시간 상한(분, 기본 60). 0이면 끔
                [--inbox-owner <종류>=user|agent|default[,...]]   확인함 요청의 몫을 종류별로 덮어씀(user: 내가 정할 것 · agent: 에이전트가 처리할 수 있는 것 · default: 표대로).
                                        검토자가 세운 "정할 일"은 review_decision. 사용자만 바꾼다(에이전트 CLI 안에서는 --as user)
                [--guard-min-tasks N]   교훈이 실렸는데도 되풀이된 실패가 N개(기본 2, 1~100) 이상의 작업 · 대화에 걸쳤을 때만 가드 후보를 확인함에 올림. 1이면 한 작업만으로도
                [--mail-sync-min N] [--mail-recent-days N] [--mail-recent-count N]   메일 동기화 간격(분), 처음 받을 메일의 기간(일) · 개수(메일함마다)
                [--morning-brief on|off] [--morning-brief-time HH:MM] [--morning-brief-until HH:MM] [--morning-brief-agent on|off]
                                        아침 요약(기본 꺼짐, 08:00). 서버가 꺼져 있었으면 켜진 뒤 until(기본 12:00) 전까지만 보낸다. agent: 도우미가 한 문단으로 다듬음
                [--calendar-conflicts on|off]   동기화 뒤 앞으로 7일의 새 일정 충돌 알림 · 일정 화면 표시(기본 켜짐)
                [--mail-todo-suggest on|off] [--mail-todo-agent on|off]   새 메일에 "할 일로" 제안(규칙, 기본 켜짐) · 규칙 대신 도우미가 판단(기본 꺼짐)
                [--assistant-profile <프로필>|none]   다듬기 · 판단을 돌릴 프로필(native 실행기). 없으면 에이전트 기능은 규칙으로 대신한다
                [--checkpoints on|off]   대화의 되돌리기 스냅숏(기본 꺼짐 — yolo인 대화는 이 값과 상관없이 남김). 에이전트가 작업 폴더를 바꾸기 전에 요청마다 한 번
                [--checkpoint-max-count N] [--checkpoint-max-mb N] [--checkpoint-file-mb N]   한도: 대화마다 개수(기본 50) · 모든 대화 합친 크기(기본 1000MB) · 이보다 큰 파일은 건너뜀(기본 20MB).
                                        스냅숏 설정은 사용자만 바꾼다(에이전트 CLI 안에서는 --as user)
                [--backup-keep N]   기본 백업 폴더에 남길 백업 수(1 ~ 1000, 기본 ${DEFAULT_BACKUP_KEEP}). 넘으면 오래된 것부터 지운다. 사용자만
                [--skill-curate on|off] [--skill-stale-days N] [--skill-archive-days N] [--skill-curate-every-days N]
                                        스킬 자동 정리(기본 켜짐): 에이전트가 만든 스킬이 마지막으로 쓰인 뒤 N일(기본 14, 1~3650)이면 묵힘,
                                        N일(기본 30, 묵힘보다 커야 함)이면 보관. iris serve 안에서 N일(기본 7, 1~365)마다. 사용자만

${bold('운영')} (사람이 부르는 명령 — 백업 · 복원 · 새 코드 반영)
  iris backup [create] [--out <파일>] [--with-secrets]   데이터 홈(DB · 스킬)을 서버가 도는 중에도 한 파일로(본인만 읽음). 기본 위치는 데이터 홈의 backups/ — 보관 한도를 넘으면 오래된 것부터 지움.
                                        비밀값(접근 토큰 · 작업 폴더 · 첨부 · 스킬 안 자격 파일)은 --with-secrets일 때만 넣는다. --out으로 만든 파일은 목록 · 한도에 들지 않는다
  iris backup list                      기본 위치의 백업: 시각 · 크기 · DB 구조 버전 · 비밀값 · 까닭
  iris restore <파일> [--yes]           백업으로 되돌리기. 서버가 꺼져 있을 때만, 덮어쓰기 전에 지금 상태를 먼저 백업. 터미널이면 묻고 아니면 --yes가 있어야 한다. 사용자만
  iris update --from <브랜치> --check   반영하면 무엇이 바뀌는지: 커밋 수 · DB 구조 버전 · 도는 실행 · 재시작할 수 있는지(바꾸지 않음)
  iris update --from <브랜치> --apply [--yes]   백업 → 빨리감기 병합 → 웹 빌드 → 서버 재시작(상주 실행) → iris doctor. 중간에 실패하면 병합 전 커밋으로 되돌린다.
                                        도는 실행이 있거나 상주 실행이 설치되지 않았으면 거절. 이 컴퓨터의 브랜치만(원격에서 받지 않음). 사용자만
                [--repo <폴더>]   반영할 저장소(기본: 지금 돌고 있는 Iris 코드의 저장소)

${bold('스킬')} (Hermes 스킬 마켓과 같은 형식)
  iris skill list | show <이름> | audit
  iris skill search <낱말…> [--source official|github|skills-sh|clawhub]
  iris skill inspect <식별자>            받아서 검사만 하고 본문을 보여 준다(설치하지 않음)
  iris skill install <식별자> [--force]  official/<분류>/<이름> · <owner>/<repo>/<경로> · skills-sh/… · clawhub/<slug> · hermes/<이름> · https://…/SKILL.md
  iris skill update [<이름>] [--apply] | rm <이름>
  iris skill curate status              스킬 자동 정리: 설정 · 마지막으로 돈 때 · 스킬마다 단계(쓰는 중 · 묵힘) · 고정 · 마지막으로 쓰인 때
  iris skill curate run [--dry-run]     지금 한 번 돌기(에이전트가 만든 스킬만 묵힘 · 보관으로, 지우지 않음). --dry-run은 옮기지 않고 무엇이 옮겨질지만
  iris skill pin <이름> | unpin <이름>  고정하면 자동 정리가 옮기지 않는다
  iris skill archive <이름> | restore <이름>   손으로 보관(에이전트가 만든 스킬만) · 보관된 것을 되살리기(쓰는 중으로)
  iris skill archived                   보관된 스킬 목록. 바꾸는 명령(run · pin · unpin · archive · restore)은 사용자만

${bold('외부 도구 서버')} (MCP — 브라우저, 사내 도구 등 바깥 도구를 에이전트에게 연결)
  iris mcp list | test <이름> | on|off <이름> | rm <이름>
  iris mcp add <이름> [--env <넘겨줄 환경 변수 이름>]... -- <명령> [인자…]
  iris mcp add <이름> --url <주소> [--auth-env <토큰이 든 환경 변수 이름>]
  iris mcp add browser --preset browser      브라우저 도구(Playwright MCP)

${bold('Discord')}
  iris discord setup --user <내 사용자 ID>... [--token-env DISCORD_BOT_TOKEN] [--notify-channel <채널 ID>]
  iris discord bind --channel <채널 ID> --project <프로젝트> [--profile <프로필>] | unbind --channel <채널 ID>
  iris discord dm --project <프로젝트> [--profile <프로필>] | on | off | status

${bold('우편함')} (AI 비서와 깃 저장소로 편지 주고받기 — pickle-claude-bridge 형식)
  iris mailbox setup <받아 둔 저장소 폴더> [--auto on|off] [--roster on|off] [--send ask|auto]
  iris mailbox [status] | pull | show <편지> | ack <편지> | forward <편지> <대화> | trust | off
  iris mailbox send --subject <제목> --body <글> [--reply-to <편지>]

${bold('오늘')}
  iris today                     오늘 요약을 바로 보여 준다(오늘의 일정 · 오늘과 지난 기한의 할 일 · 지난 요약 뒤에 온 안 읽은 메일). 알림은 보내지 않는다

${bold('할 일')} (내가 직접 할 일을 적어 두는 곳 — 적기만 하고 실행되지 않는다. 에이전트에게 맡길 일은 작업)
  iris todo add "<제목>" [--due <날짜|날짜 시각>] [--note <글>]     기한 예: 2026-12-03 · "2026-12-03 14:30" · 내일 · "내일 9:00"
  iris todo list [--all] [--due today|week]      기한이 가까운 순, 지난 것은 표시. today · week는 밀린 것 포함
  iris todo show <id> | edit <id> [--title <글>] [--note <글>] [--due <기한>|none] | done <id> | reopen <id> | drop <id>

${bold('연결 계정')} (캘린더 · 메일 서버에 붙을 계정, 여러 개 — IMAP · SMTP · CalDAV. 로그인은 앱 비밀번호 또는 OAuth(Google). 캘린더는 CalDAV, 메일 읽기는 IMAP, 보내기는 SMTP)
  iris connect new google [--calendar on|off] [--mail on|off] [--timeout <분>]
                                         Google 로그인 한 번으로 계정 추가(먼저 한 번: iris connect oauth-client google). 로그인한 계정의 확인된 주소로
                                         계정을 만들거나(같은 주소의 계정이 있으면 거기에 넣는다) 첫 동기화 결과까지 보인다. 다른 컴퓨터면 주소창 주소를 붙여 넣는다
  iris connect new naver --user <아이디> [--calendar on|off] [--mail on|off]
                                         네이버 아이디 + 앱 비밀번호(화면에 보이지 않게 묻는다 — 인자로는 받지 않는다)로 추가. 먼저 접속 시험을 하고
                                         통과해야 계정을 만든다(실패하면 계정 · 비밀값을 남기지 않는다). 같은 아이디의 계정이 있으면 만들지 않는다
  iris connect add --name <이름> --preset naver|gmail|custom|fake(가짜 서버, 시험용) [--user <아이디>] [--mail on|off] [--calendar on|off] [--auth app-password|oauth]
                   [--imap <호스트>[:<포트>]] [--imap-port N] [--imap-security tls|starttls|none]   (--smtp · --caldav 도 같다. caldav는 tls|none)
                   [--perm <동작>=auto|approve|deny]...   동작: event_create · event_update · event_invite · event_delete · mail_draft · mail_send · mail_delete
  iris connect list | show <이름> | rm <이름>(키체인의 비밀값도 지움)
  iris connect set <이름> [--name <새 이름>] [--enabled on|off] [--perm default] [add와 같은 옵션…]
  iris connect secret <이름> [--clear]   비밀값(앱 비밀번호)을 화면에 보이지 않게 받아 키체인에 넣는다. 인자로는 받지 않는다(터미널이 아니면 표준 입력 한 줄)
  iris connect test <이름>               그 계정으로 실제로 접속해 본다: 캘린더를 켰으면 캘린더 목록, 메일을 켰으면 IMAP 로그인 · 메일함 목록(실패하면 종류와 다음에 할 일). OAuth 계정도 된다
  iris connect oauth-client google [--client-id <ID>] | --show | --clear
                                         Google OAuth 클라이언트(데스크톱 앱). ID는 설정에, secret은 화면에 보이지 않게 받아 키체인에(인자로는 받지 않는다)
  iris connect login <이름> [--timeout <분>]
                                         OAuth 로그인(미리 설정 gmail). 주소를 보여 주고, 이 컴퓨터의 브라우저면 자동으로 끝난다.
                                         다른 컴퓨터의 브라우저면 "연결할 수 없음" 화면의 주소창 주소 전체를 복사해 붙여 넣는다
  iris connect logout <이름>             OAuth 로그아웃: Google에 토큰 폐기를 요청하고 키체인에서 지운다

${bold('캘린더')} (연결 계정의 캘린더를 한 목록으로 — CalDAV 계정(앱 비밀번호 · Google OAuth)과 미리 설정 fake인 가짜 계정이 동기화된다)
  iris calendar list [--account <계정>]        계정별 캘린더 · 켜짐 · 마지막 동기화
  iris calendar show|hide <캘린더>              켜고 끔(캘린더 ID, 이름, 또는 "계정/캘린더")
  iris calendar sync [<계정>]                   지금 동기화(계정을 안 주면 켜 둔 계정 모두). serve 중에는 설정 calendar_sync_min(기본 10분)마다 돈다
  iris calendar events [--from <날짜>] [--to <날짜>] [--account <계정>] [--calendar <캘린더>]   기본: 오늘부터 7일. 날짜는 2026-12-03 · "2026-12-03 14:30" · 오늘 · 내일
  iris calendar default [<캘린더> | none]       에이전트가 캘린더를 고르지 않고 일정을 만들 때 쓸 기본 캘린더(없으면 에이전트가 묻는다)
  iris calendar agent-writes [--all]           에이전트가 한 일정 쓰기의 기록(누가 · 어느 대화에서 · 무엇을 · 승인 대기 · 결과)

${bold('메일')} (연결 계정의 메일을 한 목록으로 — IMAP으로 읽기만 한다(읽음 표시도 바꾸지 않는다). 보내기는 초안을 거쳐 SMTP로. AI 비서와의 편지는 iris mailbox)
  iris mail list [--account <계정>] [--unread] [--from <주소>] [--q <글자>] [--threads] [--limit N]   여러 계정이 한 목록(최신 순). --threads는 대화 묶음으로
  iris mail show <id>                          본문 보기(HTML만 있는 메일은 글로 바꿔서). 본문을 아직 안 가져왔으면 이때 가져온다
  iris mail sync [<계정>]                       지금 동기화(받은편지함). 처음에는 최근 것만(설정 mail_recent_days · mail_recent_count). serve 중에는 mail_sync_min(기본 10분)마다
  iris mail older <계정> [--count N]            더 오래된 메일을 가져온다(머리말만, 본문은 열 때)
  iris mail folders [--account <계정>]          계정별 메일함 · 동기화 여부 · 메일 수
  iris mail todo <id> [--title <제목>] [--due <기한>]   그 메일과 연결된 할 일을 만든다
  iris mail accept <id> | dismiss <id>         "할 일로" 제안을 받아들인다(제안의 제목 · 기한으로 연결된 할 일) · 닫는다(다시 뜨지 않음). 목록의 "제안" 칸
  iris mail draft --account <계정> --to <주소> --subject <제목> [--body <글>|@파일] [--cc <주소>] [--bcc <주소>] [--reply-to <메일 id>]
                                               초안만 쓴다(보내지 않음). 주소 여럿은 쉼표로. 답장이면 계정 · 받는이 · 제목을 비워도 원래 메일에서 채운다(답장 머리말 포함)
  iris mail drafts [<초안 id>] [--sent | --all] [--account <계정>]   초안 목록(승인 대기인 에이전트 초안 포함) · --sent는 보낸 기록 · id를 주면 전체 내용
  iris mail send <초안 id> [--yes]              SMTP로 보낸다. 계정 · 받는이를 보여 주고 확인을 받는다(--yes로 생략). 같은 초안은 두 번 나가지 않는다
  iris mail discard <초안 id> | copy <초안 id>   초안 버리기 · 같은 내용으로 새 초안(보냈는지 모를 때 확인한 뒤 새로 보내는 길)

${bold('작업')}
  iris task add --project <프로젝트> "<제목>" [--body <글>|@파일] [--profile <프로필>] [--kind change|report] [--key <멱등키>] [--model <m>] [--priority N] [--fixes-baseline] [--no-split] [--touches '<글롭>[,<글롭>…]'] [--as user|agent]
                                    --touches: 고칠 영역(저장소 안 상대 경로 글롭, 20개까지). 같은 저장소 · 기준 브랜치에서 영역이 겹치는 작업과는 작업 단계를 같이 돌지 않는다
                                    (이미 시작한 쪽 · 둘 다 시작 전이면 먼저 만든 쪽이 먼저. 앞선 쪽이 확인 필요로 stale_inbox_min분(0이면 60분) 넘게 서면 기다리지 않음).
                                    겹침이 모두 프로젝트의 공용 파일(--shared-files) 안이면 기다리지 않고, 기다린 지 overlap_wait_max_min분(기본 30)이 지나면 같이 시작한다.
                                    순서가 꼭 필요한 작업은 --touches가 아니라 --after(앞 작업)로 건다
                                    --brief 지시서는 첫 20줄 안의 "touches: <글롭>, <글롭>" 줄을 읽는다(--touches가 먼저)
  iris task add --project <프로젝트> "<제목>" --planned [--note <글>|@파일] [--needs-decision "<물음>"] [--touches '<글롭>,…'] [--as user|agent]
                  [--why "<무슨 문제>"] [--to-check "<확인할 것>"] [--criteria "<고르는 기준>"] [--option "<이름>::<고르면>"]… [--recommend <번호>] [--recommend-why "<까닭>"]
                                    예정: 제목 · 메모만 올려 둔다(엔진은 돌리지 않음). 물음을 주면 확인함에 "결정 필요"(plan_decision)로 올린다.
                                    --why 이하는 결정 물음의 짜임(모두 선택, --needs-decision과 함께): 선택지 2 ~ 8개, 추천은 선택지 번호.
                                    선택지를 주면 내 차례에서 단추를 눌러 답한다(주지 않으면 메모로 답함). 보기:
                                      iris task add --project demo "로그인 고치기" --planned --needs-decision "어느 안으로 고칠까?" \\
                                        --why "두 안이 같은 파일을 다르게 고친다" --criteria "되돌리기 쉬운 쪽" \\
                                        --option "A안::설정 파일만 고친다" --option "B안::코드와 설정을 같이 고친다" --recommend 1 --recommend-why "되돌리기 가장 쉽다"
  iris task edit <id> [--title <글>] [--note <글>|@파일|none] [--needs-decision "<물음>" [--why …] [--to-check …] [--criteria …] [--option …]… [--recommend N] [--recommend-why …]] [--touches '<글롭>,…'|none] [--as user|agent]
                                    예정 작업 고치기(답을 기다리는 결정은 확인함에서만 푼다). --touches만 주면 끝나지 않은 작업 무엇이든 고칠 영역을 바꾼다(none: 지움)
  iris task ready <id> (--body <글>|@파일 | --brief <파일>) [--title <글>] [--profile <p>] [--model <m>] [--priority N] [--after <id>]
                  [--then-briefs <glob>] [--then-project <p>] [--then-model <m>] [--then-max N] [--fixes-baseline] [--no-common] [--no-split] [--touches '<글롭>,…'|none] [--as user|agent]
                                    지시서를 붙여 대기열로 넘긴다. 답을 기다리는 결정이 있으면 거절
  iris task done <id> [--note <결과>|@파일] [--as user|agent]     예정 작업을 완료로 닫기(엔진 밖에서 끝낸 일 — 검증 · 반영 없음). 답을 기다리는 결정이 있으면 거절
  iris task list [--project <p>] [--status <s>] [--all]
  iris task show <id> | diff <id> | logs <id> [--run <run id>] [-f] [--raw] [--prompt]
                                    task show: 끝나지 않은 작업이면 "지금 서 있는 까닭"(앞 작업을 따라 내려간 맨 끝 원인과 그 길) · "시간"(상태별 누적, 큰 것부터)
  iris task times [--project <p>] [--since 7d|<시각>] [--json]   그 기간에 끝난 작업들의 상태별 시간 합계 · 비율과 가장 오래 선 작업 다섯
  iris task pause <id> [--reason <글>] [--as user|agent]   작업 하나 세우기. 도는 작업은 실행을 멈추고(작업 폴더 · 브랜치 · 커밋 · 커밋 안 한 변경은 그대로) 같은 단계의 대기열에 세워 둔다.
                                    시작 전 작업(예정 · 대기열 · 계정 대기 · 확인 필요)은 상태 그대로 시작만 하지 않는다. 반영 중 · 끝난 작업은 거절. 동시 실행 수를 차지하지 않고 서버를 다시 띄워도 유지
  iris task resume <id> [--note <지시>] [--as user|agent]   세운 작업 이어 가기: 세운 단계부터 다시 대기열에(같은 작업 폴더 · 시도 횟수 · 리뷰 회차 그대로). --note는 다음 작업 실행에 실림
  iris task edit <id> --profile <프로필> [--model <모델>|none] [--as user|agent]   돌고 있지 않은 작업(예정 · 대기열 · 계정 대기 · 확인 필요 · 세운 것)의 작업자 · 모델 바꾸기(다음 실행부터, 앞 대화는 잇지 않음).
                                    도는 작업은 먼저 iris task pause. 다른 칸(--title 등)과 함께 주면 거절. --model만 주면 지금 프로필의 모델만 바꾼다
  iris task say <id> "<추가 지시>" [--as user|agent] | cancel <id> [--reason <사유>] [--yes] [--as user|agent] | retry <id> [--note <지시>] [--as user|agent]
    task cancel: 실행 중인 작업은 --yes가 있어야 취소한다(없으면 무엇이 도는지 — 단계 · 실행 시작 뒤 몇 분 · 도구 호출 수 · 작업자 — 를 보이고 오류 needs_confirm). 대기열 · 예정 · 확인 필요 작업은 묻지 않는다
  iris task after <id> <앞 작업>[,<앞 작업>…] | after <id> --clear [--as user|agent]     아직 시작하지 않은 작업의 앞 작업 바꾸기(--then-briefs를 건 작업은 + 없이도 그것이 이어 올린 것까지, <id>+는 예전 표기)
  iris wait [--task <id>[,<id>…]] [--project <p>] [--until inbox,idle,done,change] [--timeout <분>] [--json]
                                    상태가 바뀔 때까지 기다린다(서버 없이 DB를 2초마다 읽음). 조건 하나라도 참이면 끝(기본 inbox,idle):
                                    inbox 작업에 묶인 확인 요청 · idle 대기열 · 실행 · 계정 대기 0(큐가 멈췄고 실행 0이면 paused) · done --task 작업이 모두 끝남(조각까지) · change 상태 · 단계가 바뀜.
                                    끝난 사유와 작업 · 확인 요청 요약을 찍는다(--json: {reason, tasks, inbox}). --timeout이 지나면 끝남 코드 124
  iris queue pause [--reason <글>] [--as user|agent] | resume [--as user|agent] | status
                                    큐 멈춤: 엔진이 새 단계(작업 · 검증 · 리뷰 · 반영)를 시작하지 않는다. 돌던 실행은 끝까지 가고 다음 단계 앞에서 대기열에 선다.
                                    대화는 그대로 돈다. 서버를 다시 띄워도 유지. 사용자 · 에이전트 모두 할 수 있고 사건(queue.paused · queue.resumed)에 처리자가 남는다
  iris task advice [--project <p>] [--all] | advice done|drop|open <권고 id> [--note <메모>]     반영된 작업의 리뷰 권고(다음 작업 지시에 참고로 실림)

${bold('확인함')} (사용자가 결정할 일은 모두 여기 모입니다)
  iris inbox [--all] [--yolo]       --yolo: yolo 모드로 처리된 것만(목록 줄의 처리자에 "(yolo)")
  iris inbox show <id>
  iris inbox resolve <id> <선택> [--note <메모>] [--as user|agent | --on-behalf "<사용자 말>"] [--profile <프로필>] [--model <모델>|default]   작업이 다시 도는 선택지에서 작업자를 바꿔 맡기기
  iris inbox resolve <id> answer --pick <번호> [--note <덧붙일 메모>] [--as user|agent | --on-behalf "<사용자 말>"]   결정 요청을 선택지로 답하기(이름 · 고르면 글이 결정 내용이 됨)
  iris inbox resolve <id> --as-advised [--note <고친 메모>] [--as user|agent | --on-behalf "<사용자 말>"]   감독 의견대로: 권하는 선택지를 메모 초안(또는 고친 메모)과 함께 적용
  iris inbox recommend <id> <선택> --why "<까닭>" [--as user|agent]   추천 하나와 까닭을 붙인다(표시만 — 처리하지 않음, 사용자 몫 요청에도 붙음). --clear: 지움
  iris inbox dismiss <id> [--as user|agent]       "방금 처리한 것"에서 치우기(처리됨 목록에는 남음)
  --as agent (또는 환경 변수 IRIS_ACTOR=agent): 에이전트(사용자를 대신해 CLI로 Iris를 부리는 AI — 이 작업의 작업자 · 검토자, Iris 안의 대화 에이전트가 아니다)가 남기는 글 · 처리. 작업자 · 검토자에게 "사용자 결정"이 아니라 "에이전트 의견"으로 실림.
    task say · task retry · task cancel · task pause · task resume · task add(예정 · 보통) · task after · task edit · task ready · task done · inbox resolve · inbox dismiss에 쓰임. 에이전트 CLI(Claude Code · Codex · agy) 안에서 부르면 주지 않아도 에이전트로 남는다.
    사람이 그 안에서 직접 칠 때는 --as user. 그 밖(에이전트 CLI 밖)에서 주지 않으면 사용자로 남는다. 신원 확인이 아니라 붙이는 이름표다.
  --on-behalf "<사용자 말 원문>": 사용자가 말로 정한 것을 에이전트가 대신 처리할 때(inbox resolve에서만). 처리자는 에이전트, 원문이 함께 남는다(2000자까지).
  사용자 몫(내가 정할 것 — 기본 표는 src/core/inbox-owner.ts, 바꾸려면 iris settings --inbox-owner)인 요청은 사용자(--as user · 웹 · Discord)나 --on-behalf로만 처리된다.
    에이전트 이름표로 그냥 처리하면 거절(오류 user_owned)되고, 그런 요청이 걸린 작업의 task retry · task cancel, 그 요청을 함께 닫는 mailbox trust · ack · forward도 거절된다 — 사용자에게 묻고 inbox resolve --on-behalf로 먼저 처리한다.
  iris yolo on [--min N] | off | status   yolo 모드: 켜 두는 동안 작업에 묶인 사용자 몫 요청(예정 작업의 결정 · 검토자가 세운 정할 일 · 보호 경로 승인 · 설정으로 사용자 몫에 둔 큐 종류)을
    에이전트 · 감독이 사용자 말 없이 처리한다(기록에는 "(yolo)" — 사용자 결정으로 싣지 않는다). 밖으로 나가는 것 · 직접 로그인 · 대화에서 나온 요청은 그대로 묻는다.
    --min N: N분 뒤 스스로 꺼짐(주지 않으면 끌 때까지, 다시 켜면 시간을 새로 정함). 켜고 끄는 것은 사용자만(--as agent · 에이전트 CLI 안에서는 거절). 켜져 있으면 status · doctor · inbox 맨 위에 한 줄.
    iris yolo는 큐의 확인함, 대화의 yolo는 iris chat --yolo · /yolo — 따로 켠다

${bold('막는 규칙')} (승인 방식 · yolo · 큐 작업과 상관없이 막는다. 바꾸기는 사용자만 — --as agent · 에이전트 CLI 안에서는 거절, 보기는 누구나)
  iris deny [list]                  명령 패턴 목록(번호 · 패턴) · 규칙이 닿지 않는 실행기 한 줄
  iris deny add '<패턴>'            셸 명령 패턴을 더함(* 아무 글자 · ? 한 글자, 대소문자 가림). 이어 쓴 명령(&& ; | 등)은 조각마다 맞춤
  iris deny rm <번호>               패턴을 뺌(뒤 번호는 하나씩 당겨짐)
  iris deny site [list] | add <도메인> | rm <번호>   차단 사이트: 대화 도구(web_fetch 등)가 그 도메인과 하위 도메인에 접속하지 않음
  iris deny private [on|off]        사설망 · 루프백 주소 접속 막기(기본 on = 막음, off = 풂 — 로컬 개발 서버 읽기 등). 메타데이터 · 링크 로컬은 늘 막음
    닿지 않는 곳: 셸 명령을 Iris에 묻지 않는 실행기(대화의 Codex, 큐 작업의 native 밖 실행기). 그런 대화를 iris chat으로 열면 한 줄 알리고, 규칙이 있으면 iris status에도 한 줄

${bold('그 밖')}
  iris lesson list [--all] | show <id> | approve <id> | retire <id> | restore <id> | rm <id>
  iris lesson cleanup [--apply]     취소된 작업에서만 나온 교훈을 끈다(먼저 보여 주고, --apply로 실제로 끈다)
  iris lesson add --scope global|profile|project|project_profile [--profile p] [--project p] [--kind rule|pitfall|fact] [--expected "<기대 효과>"] "<내용>"
  iris usage [--days 30] [--project p] [--all]      하네스 기능이 실제로 얼마나 쓰였는지
  iris usage --accounts [--since 5h|24h|7d|<시각>]   계정별 작업 실행 사용량(기본 최근 5시간): 실행 수 · 환산 비용 · 토큰 넷 · 가장 많이 쓴 실행 3건
  iris schedule list | add --name <이름> --project <p> --cron "<분 시 일 월 요일>|@every 30m" [--once | --at "<때>"] "<작업 제목>" [--body <글>] [--profile p] | set <일정> [--name …] [--cron …] [--project …] [--profile …] [--body …] ["<작업 제목>"] | run|on|off|rm <일정>
  iris webhook list                 들어오는 웹훅(밖의 서비스가 보낸 서명된 POST /hooks/in/<이름>로 큐 작업을 만드는 받는 곳): 방식 · 이벤트 · 마지막으로 받은 때 · 받은 수 · 거절한 수 · 비밀값 있음/없음 · 마지막으로 바꾼 때 · 길(웹 / 터미널). 웹 화면(설정 → 들어오는 웹훅)에서도 만들고 바꾼다
  iris webhook add <이름> --project <p> --scheme generic|github|gitlab --title "<제목 틀>" [--body "<본문 틀>"|@파일] [--event <종류>]...
                   틀 자리: {{event}} {{delivery}} {{webhook}} {{payload.<점으로 이은 경로>}}. 비밀값은 Iris가 만들어 이때 한 번만 보인다(잃으면 rotate)
  iris webhook on|off|rm|rotate <이름>   rotate: 비밀값을 새로 만들어 한 번 보인다(예전 값은 바로 거절)
  iris webhook test <이름> [--event <종류>] [--payload <JSON 파일>]   그 방식대로 서명한 시험 요청을 받기 함수에 바로 넣는다(네트워크로 보내지 않음 — 만든 작업은 진짜 작업)
    관리는 사용자만(--as agent · 에이전트 CLI 안에서는 거절, list는 누구나). 서버를 거치지 않고 데이터 홈에 바로 쓴다
  iris events [--task <id>] [--limit N] [-f]
  iris service install [--port 4747] [--host <주소>] | uninstall | status | print     로그인할 때 iris serve 자동 시작(macOS)

공통: --json (기계가 읽는 출력), --home <폴더> 또는 IRIS_HOME (기본 ~/.iris)
`;

// ───────────────────────── 명령 ─────────────────────────

function readText(v: string | undefined): string | undefined {
  if (v === undefined) return undefined;
  if (v.startsWith('@')) return readFileSync(v.slice(1), 'utf8');
  return v;
}

/** --price-in 4 처럼 숫자를 주면 그 값, none 을 주면 지움, 안 주면 그대로. */
function budgetInput(a: Args): cfg.AccountInput {
  const v = (k: string): number | null | undefined => {
    const x = str(a, k);
    return x === undefined ? undefined : x === 'none' || x === '' ? null : Number(x);
  };
  return { price_in: v('price-in'), price_out: v('price-out'), daily_budget_usd: v('daily-budget'), daily_tokens: v('daily-tokens'), usage_window_usd: v('usage-window-usd') };
}

const kTok = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

async function accountUsageCmd(db: Db, a: Args, ref?: string): Promise<void> {
  if (!a.flags.refresh) {
    if (ref) throw new IrisError('bad_args', '특정 계정을 지정하는 것은 --refresh와 함께 씁니다: iris account usage --refresh [<계정>]');
    return accountUsageTable(a, accountUsage(db));
  }
  const r = await refreshAgyLimits(db, { ref: ref ?? null, actor: ACTOR });
  const rows = accountUsage(db);
  if (r.status === 'error') process.exitCode = 1;
  if (a.flags.json) return out(a, { refresh: r, accounts: rows }, () => {});
  if (r.status === 'ok') console.log(c('32', r.message));
  else if (r.status === 'cooldown') console.log(c('33', r.message));
  else if (r.status === 'no_accounts') console.log(dim(r.message));
  else console.error(c('31', `오류: ${r.message}`));
  accountUsageTable(a, rows);
}

function accountUsageTable(a: Args, rows: Row[]): void {
  out(a, rows, () => {
    const cost = (v: number | null) => (v == null ? '' : ` ($${v.toFixed(2)})`);
    // 구독 계정(claude·codex CLI)은 대화(호출 기록)와 작업 실행(실행 기록)이 따로 쌓인다 — 둘 다 보여 준다.
    const viaCli = (p: Row, runs?: Row) => [`대화 ${p.calls}회 · ${kTok(p.tokens)}`, runs?.n ? `작업 ${runs.n}건${cost(runs.cost)}` : ''].filter(Boolean).join(' + ');
    table(['계정', '오늘', '7일', '30일', '하루 예산', '알려 준 한도', '상태'], rows.map((r) => [
      r.name,
      r.runner === 'native' ? `${r.today.calls}회 · ${kTok(r.today.tokens)}${cost(r.today.cost)}` : viaCli(r.today, r.cli_runs.today),
      r.runner === 'native' ? `${kTok(r.week.tokens)}${cost(r.week.cost)}` : viaCli(r.week, r.cli_runs.week),
      r.runner === 'native' ? `${kTok(r.month.tokens)}${cost(r.month.cost)}` : viaCli(r.month, r.cli_runs.month),
      r.daily_tokens != null ? `${kTok(r.daily_tokens)} 토큰 · ${r.budget_used}% 씀` : r.daily_budget_usd != null ? `$${r.daily_budget_usd} · ${r.budget_used}% 씀` : dim('없음'),
      limitsText(r, Date.now(), dim),
      r.states.length ? r.states.map((s: Row) => c(s.status === 'auth_blocked' ? '31' : '33', `${s.status}${s.release_at ? ` ~${fmtTime(s.release_at).slice(5, 16)}` : ''}`)).join(' ') : c('32', '정상'),
    ]));
    console.log(dim('\n토큰은 입력·출력·캐시를 합친 값입니다. 비용은 계정에 적은 단가로 셈한 추정입니다(--price-in / --price-out, 100만 토큰당 달러).\n하루 예산: iris account set <계정> --daily-tokens 2000000  또는  --daily-budget 5   (지우려면 none)'));
  });
}

async function accountCmd(db: Db, a: Args): Promise<void> {
  const [sub, ref, extra] = a._.slice(1);
  if (sub === 'usage') return accountUsageCmd(db, a, ref);
  if (!sub || sub === 'list') {
    const rows = cfg.listAccounts(db);
    return out(a, rows, () =>
      table(['ID', '이름', '실행기', '로그인 위치', '상태', '쓰는 프로필'], rows.map((r) => [
        r.id, r.name, r.runner, r.runner === 'native' ? `${r.provider}${r.base_url ? ` ${r.base_url}` : ''}${r.key_env ? ` (키: $${r.key_env})` : ''}` : r.runner === 'shell' ? clip(r.command ?? '', 30) : (r.config_dir ?? '(CLI 기본 로그인)'),
        r.states.length ? r.states.map((s: Row) => c(s.status === 'auth_blocked' ? '31' : '33', `${s.status}[${s.model}]${s.release_at ? ` ~${fmtTime(s.release_at).slice(11, 16)}` : ''}: ${clip(s.reason, 40)}`)).join(' | ') : c('32', '정상'),
        r.used_by.map((u: Row) => `${u.name}${u.as === 'fallback' ? '(대체)' : ''}`).join(', ') || '-',
      ])));
  }
  if (sub === 'add') {
    const r = cfg.addAccount(db, { name: str(a, 'name'), runner: str(a, 'runner'), config_dir: str(a, 'config-dir'), command: str(a, 'command'), identity: str(a, 'identity'), note: str(a, 'note'), provider: str(a, 'provider'), base_url: str(a, 'base-url'), key_env: str(a, 'key-env'), ...budgetInput(a) }, ACTOR);
    return out(a, r, () => {
      console.log(`계정을 추가했습니다: ${bold(r.account.name)} (${r.account.id})`);
      warn(r.warnings);
      if (r.account.runner === 'claude') console.log(dim(`로그인은 CLI에서 직접 합니다: ${r.account.config_dir ? `CLAUDE_CONFIG_DIR="${r.account.config_dir}" ` : ''}claude  →  /login`));
      if (r.account.runner === 'codex') console.log(dim(`로그인은 CLI에서 직접 합니다: ${r.account.config_dir ? `CODEX_HOME="${r.account.config_dir}" ` : ''}codex login`));
      if (r.account.runner === 'agy') console.log(dim('로그인은 CLI에서 직접 합니다: 터미널에서 agy 를 한 번 실행해 Google 계정으로 로그인. 계정별 로그인 폴더는 지원하지 않습니다(CLI의 기본 로그인 하나를 씁니다).'));
    });
  }
  if (!ref) throw new IrisError('bad_args', '계정 이름이나 ID를 주세요.');
  if (sub === 'rename') {
    if (!extra) throw new IrisError('bad_args', '새 이름을 주세요: iris account rename <계정> <새 이름>');
    const r = cfg.updateAccount(db, ref, { name: extra }, ACTOR);
    return out(a, r, () => console.log(`이름을 바꿨습니다: ${r.account.name} (ID ${r.account.id}는 그대로, 재시작 필요 없음)`));
  }
  if (sub === 'set') {
    const r = cfg.updateAccount(db, ref, { name: str(a, 'name'), config_dir: nullable(a, 'config-dir'), command: nullable(a, 'command'), identity: nullable(a, 'identity'), note: nullable(a, 'note'), base_url: nullable(a, 'base-url'), key_env: nullable(a, 'key-env'), ...budgetInput(a) }, ACTOR);
    return out(a, r, () => {
      console.log(`계정을 바꿨습니다: ${r.account.name}`);
      warn(r.warnings);
    });
  }
  if (sub === 'rm') {
    cfg.removeAccount(db, ref, ACTOR);
    return out(a, { ok: true }, () => console.log('계정을 삭제했습니다(실제 삭제).'));
  }
  if (sub === 'clear') {
    const acc = cfg.resolveRef(db, 'accounts', ref, '계정');
    const n = cfg.clearAccountState(db, acc.id, str(a, 'model') ?? null, str(a, 'reason') ?? '사용자가 직접 해제함', ACTOR);
    return out(a, { cleared: n }, () => console.log(n ? `상태 ${n}건을 정상으로 되돌렸습니다.` : '풀 상태가 없습니다(이미 정상).'));
  }
  throw new IrisError('bad_args', `모르는 명령: account ${sub}`);
}

function profileInput(a: Args): cfg.ProfileInput {
  return {
    name: str(a, 'name'), runner: str(a, 'runner'), account: nullable(a, 'account'), fallback_accounts: list(a, 'fallback'), model: nullable(a, 'model'), instructions: readText(str(a, 'instructions')), runner_args: list(a, 'arg'), permission_mode: str(a, 'mode'), max_turns: num(a, 'max-turns'), context_window: num(a, 'context-window'), effort: nullable(a, 'effort'),
    description: str(a, 'description'), reviewer: nullable(a, 'reviewer'), auto_review: onOff(str(a, 'auto-review'), 'auto-review'),
  };
}

function profileCmd(db: Db, a: Args): void {
  const [sub, ref] = a._.slice(1);
  if (!sub || sub === 'list') {
    const rows = cfg.listProfiles(db);
    const acc = new Map(cfg.listAccounts(db).map((x) => [x.id, x.name]));
    return out(a, rows, () =>
      table(['ID', '이름', '실행기', '기본 계정', '대체 계정', '모델', '지침'], rows.map((r) => [
        r.id, r.name, r.runner, r.account_id ? (acc.get(r.account_id) ?? '?') : '(CLI 기본 로그인)', r.fallback_account_ids.map((i: string) => acc.get(i) ?? '?').join(', ') || '-', r.model ?? '(기본)', clip(r.instructions || '-', 30),
      ])));
  }
  if (sub === 'add') {
    const p = cfg.addProfile(db, profileInput(a), ACTOR);
    return out(a, p, () => console.log(`프로필을 추가했습니다: ${bold(p.name)} (${p.id})`));
  }
  if (!ref) throw new IrisError('bad_args', '프로필 이름이나 ID를 주세요.');
  if (sub === 'set') {
    const p = cfg.updateProfile(db, ref, profileInput(a), ACTOR);
    return out(a, p, () => console.log(`프로필을 바꿨습니다: ${p.name}. 실행 중인 작업은 원래 계정·모델로 끝내고 다음 실행부터 적용됩니다.`));
  }
  if (sub === 'rm') {
    cfg.removeProfile(db, ref, ACTOR);
    return out(a, { ok: true }, () => console.log('프로필을 삭제했습니다.'));
  }
  throw new IrisError('bad_args', `모르는 명령: profile ${sub}`);
}

/** 실행기 · 계정별 쓸 수 있는 모델. 조회가 안 된 묶음은 기본 목록 + 이미 쓴 모델과 까닭을 보여 준다. */
async function modelCmd(db: Db, a: Args): Promise<void> {
  const [sub] = a._.slice(1);
  if (sub && sub !== 'list') throw new IrisError('bad_args', `모르는 명령: model ${sub}`);
  const groups = await listModelGroups(db, { runner: str(a, 'runner') ?? null, account: str(a, 'account') ?? null, refresh: Boolean(a.flags.refresh) });
  const SOURCE: Record<string, string> = { live: '조회', default: '기본 목록', used: '이미 씀' };
  return out(a, { groups }, () => {
    if (!groups.length) console.log(dim('보여 줄 실행기가 없습니다.'));
    groups.forEach((g, i) => {
      if (i) console.log('');
      const when = new Date(g.fetched_at).toLocaleString();
      console.log(`${bold(g.runner)}${g.account ? ` · 계정 ${g.account.name}` : ''}  ${g.live ? c('32', `실시간 조회${g.cached ? '(캐시)' : ''} · ${when}`) : c('33', '기본 목록 + 이미 쓴 모델')}`);
      if (g.reason) console.log(dim(`  ${g.reason}`));
      if (g.items.length) table(['모델', '표시 이름', '출처'], g.items.map((m) => [m.id, m.label ?? '-', SOURCE[m.source] ?? m.source]));
      else console.log(dim('  (목록 없음 — 모델 이름을 직접 적어 쓸 수 있습니다)'));
    });
    console.log(dim('\n목록에 없는 이름도 --model 로 직접 적을 수 있습니다. 다시 조회: iris model list --refresh'));
  });
}

function projectInput(a: Args): cfg.ProjectInput {
  return {
    name: str(a, 'name'), path: str(a, 'path'), base_branch: str(a, 'base'), verify: list(a, 'verify'), merge_policy: str(a, 'merge'), default_profile: nullable(a, 'profile'), reviewer_profile: nullable(a, 'reviewer'),
    protected: list(a, 'protect'), max_attempts: num(a, 'max-attempts'), max_review_rounds: num(a, 'max-review-rounds'), notify_webhook: nullable(a, 'webhook'), stage_timeout_min: num(a, 'timeout-min'), max_steps: num(a, 'max-steps'), parallel: num(a, 'parallel'),
    chat_verify: onOff(str(a, 'chat-verify'), 'chat-verify'), hide_paths: list(a, 'hide'), rules_file: nullable(a, 'rules-file'), common_brief: nullable(a, 'common-brief'),
    supervisor_profile: nullable(a, 'supervisor'), supervisor_auto: str(a, 'supervisor-auto'), supervisor_max: num(a, 'supervisor-max'),
    split: str(a, 'split'), shared_files: str(a, 'shared-files'),
  };
}

function projectCmd(db: Db, a: Args): void {
  const [sub, ref] = a._.slice(1);
  if (!sub || sub === 'list') {
    const rows = cfg.listProjects(db);
    const prof = new Map(cfg.listProfiles(db).map((x) => [x.id, x.name]));
    return out(a, rows, () =>
      table(['ID', '이름', '종류', '기준', '반영', '작업자', '리뷰어', '검증 명령', '걸음 상한', '동시 수', '경로'], rows.map((r) => [
        r.id, r.name, r.kind, r.base_branch ?? '-', r.merge_policy, prof.get(r.default_profile_id) ?? '-', prof.get(r.reviewer_profile_id) ?? '-', r.verify.length ? clip(r.verify.join(' && '), 30) : c('33', '없음'), r.max_steps ? String(r.max_steps) : '없음', r.parallel ? String(r.parallel) : '상한 없음', clip(r.path, 40),
      ])));
  }
  if (sub === 'add') {
    const p = cfg.addProject(db, projectInput(a), ACTOR);
    return out(a, cfg.inflateProject(p, true), () => {
      console.log(`프로젝트를 추가했습니다: ${bold(p.name)} (${p.kind}${p.base_branch ? `, 기준 ${p.base_branch}, 반영 ${p.merge_policy}` : ''})`);
      if (!p.verify.length) warn(['검증 명령이 없습니다. --verify "npm test" 처럼 지정해야 완료를 증거로 판정할 수 있습니다.']);
      if (!p.default_profile_id) warn(['기본 작업자 프로필이 없습니다. 작업을 만들 때마다 --profile 이 필요합니다.']);
    });
  }
  if (!ref) throw new IrisError('bad_args', '프로젝트 이름이나 ID를 주세요.');
  if (sub === 'set') {
    const p = cfg.updateProject(db, ref, projectInput(a), ACTOR);
    return out(a, cfg.inflateProject(p, true), () => console.log(`프로젝트를 바꿨습니다: ${p.name}${str(a, 'rules-file') !== undefined ? ` · 기준 문서: ${p.rules_file ?? '없음'}` : ''}${str(a, 'common-brief') !== undefined ? ` · 공통 지시문: ${p.common_brief ?? '없음'}` : ''}${[str(a, 'supervisor'), str(a, 'supervisor-auto'), str(a, 'supervisor-max')].some((v) => v !== undefined) ? ` · 감독: ${supervisorLine(db, p)}` : ''}${str(a, 'split') !== undefined ? ` · 나누기: ${p.split === 'auto' ? '자동(큰 작업은 지시서로 나눠 이어 올림)' : '끔'}` : ''}${str(a, 'shared-files') !== undefined ? ` · 공용 파일: ${p.shared_files.length ? p.shared_files.join(', ') : '없음'}` : ''}`));
  }
  if (sub === 'rm') {
    cfg.removeProject(db, ref, ACTOR);
    return out(a, { ok: true }, () => console.log('프로젝트 등록을 지웠습니다(폴더는 그대로).'));
  }
  throw new IrisError('bad_args', `모르는 명령: project ${sub}`);
}

function showTask(d: Row): void {
  console.log(`${bold(d.title)}  ${dim(d.id)}`);
  const paused = taskPauseInfo(d);
  if (paused) console.log(`상태: ${statusText(d)}  ${c('33', pauseLine(paused))}  ${dim(`이어 가기: iris task resume ${d.id}`)}`);
  else if (plannedReasonHasLabel(d)) console.log(`상태: ${statusText(d)}${d.status_reason.slice(plannedText(d).length)}`);
  else console.log(`상태: ${statusText(d)}  ${dim(`(${d.status_reason})`)}`);
  if (d.status === 'planned') console.log(`만든 이: ${plannedBy(d)}   ${dim(`대기열로 넘기기: iris task ready ${d.id} --body <글>|@파일 (또는 --brief <파일>)`)}`);
  const liveRun = d.runs.filter((r: Row) => r.status === 'running').at(-1);
  if (liveRun) console.log(`${c('34', '지금:')} ${liveRun.activity ?? '(아직 출력 없음)'}  ${dim(`도구 호출 ${liveRun.steps ?? 0}번 · 마지막 활동 ${ago(liveRun.activity_at ?? liveRun.started_at)}${d.blocker?.run?.quiet_min != null ? ` · ${quietText(d.blocker.run.quiet_min)}` : ''} · 따라 보기: iris task logs ${d.id} -f`)}`);
  console.log(`프로젝트: ${d.project.name}   작업자: ${d.profile?.name}   종류: ${d.kind}${d.status === 'planned' ? '' : `   시도: ${d.attempt}${attemptKindsText(d.flags) ? ` (${attemptKindsText(d.flags)})` : ''}   리뷰 회차: ${d.review_round}`}`);
  if (d.branch) console.log(`브랜치: ${d.branch}  기준: ${d.project.base_branch}  head: ${d.head_sha?.slice(0, 8) ?? '-'}  반영: ${d.merged_sha ? c('32', d.merged_sha.slice(0, 8)) : '-'}`);
  if (d.wait_until) console.log(`자동 재개: ${fmtTime(d.wait_until)}`);
  if (d.touches?.length) console.log(`고칠 영역: ${d.touches.join(', ')}${d.touches_from === 'brief' ? dim(' (지시서의 touches: 줄)') : ''}`);
  for (const p of Array.isArray(d.flags?.overlap_passed) ? d.flags.overlap_passed : []) console.log(c('33', `${p.with}와 같은 파일(${(p.globs ?? []).join(', ')})을 같이 고침 — ${overlapPassWhyText(p.why, p.max_min)}`));
  const outside: string[] = Array.isArray(d.flags?.outside_touches) ? d.flags.outside_touches : [];
  if (outside.length && d.touches?.length) console.log(c('33', `적어 둔 영역 밖을 고침: ${outsideTouchesText(outside, typeof d.flags?.outside_touches_count === 'number' ? d.flags.outside_touches_count : outside.length)}`));
  printOrder(d);
  // 끝나지 않은 작업이면 항상 보인다. 자기 실행이 돌고 있는 것은 서 있는 것이 아니므로 "지금 상태"로 적는다.
  if (d.blocker) {
    const selfRun = d.blocker.kind === 'running' && d.blocker.task_id === d.id;
    console.log(selfRun ? `지금 상태: ${blockerLine(d.blocker)}` : c('33', `지금 서 있는 까닭: ${blockerLine(d.blocker)}`));
  }
  if (d.times) console.log(`시간: ${d.times.text}`);
  const reassigns = (d.reassigns ?? []) as ReassignRecord[];
  if (reassigns.length) {
    console.log(`\n${dim('── 작업자 바꾸기')}`);
    for (const r of reassigns) console.log(`  ${fmtTime(r.at).slice(5, 16)}  ${reassignLine(r)}  ${dim(`${r.actor_label}${r.via ? ` · ${r.via}` : ''}`)}`);
  }
  if (d.plan_note) console.log(`\n${dim('── 메모')}\n${d.plan_note}`);
  const answered = d.status === 'planned' ? d.inbox.filter((i: Row) => i.kind === 'plan_decision' && i.status === 'resolved' && i.resolution === 'answer') : [];
  if (answered.length) {
    console.log(`\n${dim('── 답한 결정')}`);
    for (const i of answered) console.log(`  물음: ${String(i.decision?.question ?? tk.planDecisionQuestion(String(i.body))).replace(/\n/g, '\n    ')}\n  답: ${String(i.resolved_note?.trim() || i.relayed_words || '').replace(/\n/g, '\n    ')}  ${dim(`(${i.resolver_label ?? i.resolved_by})`)}`);
  }
  if (d.body) console.log(`\n${dim('── 요청')}\n${d.body.replace(/<fake>[\s\S]*?<\/fake>/g, '(fake 대본)').trim()}`);
  if (d.evidence.length) {
    console.log(`\n${dim('── 시스템이 수집한 증거')}`);
    table(['시각', '종류', '결과', '명령', '커밋', '비고'], d.evidence.map((e: Row) => [fmtTime(e.created_at).slice(5), e.kind, e.passed ? c('32', '통과') : c('31', `실패(${e.exit_code ?? '-'})`), clip(e.command, 44), e.revision?.slice(0, 8) ?? '-', clip(e.note ?? '', 50)]));
  }
  if (d.findings.length) {
    console.log(`\n${dim('── 리뷰 지적')}`);
    for (const f of d.findings) {
      const adv = f.severity === 'advisory' ? (f.status === 'open' ? (d.status === 'done' && f.round === d.review_round ? '(다음 작업에 참고로 실림)' : '') : `(${tk.ADVISORY_LABEL[f.status] ?? f.status}${f.handled_note ? `: ${f.handled_note}` : ''})`) : '';
      console.log(`  ${f.severity === 'blocking' ? c('31', '막는 결함') : dim('권고')} ${f.round}회차 ${f.status === 'resolved' ? c('32', `(해결 ${f.resolved_round}회차)`) : f.severity === 'blocking' ? c('33', '(열림)') : dim(adv)} ${f.text}${f.severity === 'advisory' ? dim(` [${f.id}]`) : ''}`);
    }
    if (d.findings.some((f: Row) => f.severity === 'advisory' && f.status === 'open')) console.log(dim('  권고 처리 표시: iris task advice done|drop <권고 id> [--note <메모>]'));
  }
  const rd = d.review_decisions as { loaded: number | null; next: number; dropped: number } | undefined;
  if (rd && (rd.loaded !== null || rd.next)) console.log(`\n${dim('── 검토자에게 실린 사용자 결정')}\n  ${rd.loaded !== null ? `마지막 검토에 실린 결정 ${rd.loaded}건` : '아직 검토 전'} · 다음 검토에 실릴 결정 ${rd.next}건${rd.dropped ? ` (앞선 ${rd.dropped}건은 길이 때문에 빠짐)` : ''}`);
  const flaky = (d.flaky_tests ?? []) as { name: string; count: number; this_task: boolean }[];
  if (flaky.length) {
    console.log(`\n${dim('── 최근 7일 흔들린 시험 (이 프로젝트 · 다시 돌려 통과한 검증)')}`);
    for (const f of flaky.slice(0, 10)) console.log(`  ${f.count}번  ${f.name}${f.this_task ? dim(' · 이 작업에서도') : ''}`);
  }
  const next = d.next_run as { decisions: string[]; agent_notes?: string[]; supervisor_notes?: string[]; comments: Row[] };
  const agentNotes = next.agent_notes ?? [];
  if (d.status !== 'done' && d.status !== 'cancelled' && (next.decisions.length || agentNotes.length || next.comments.length || next.supervisor_notes?.length)) {
    const anyAgentNote = agentNotes.length > 0 || next.comments.some((cm) => cm.note_author === 'agent');
    console.log(`\n${dim(`── 다음 작업 실행에 실릴 사용자 결정 · ${anyAgentNote ? '에이전트 의견 · ' : ''}추가 지시`)}`);
    for (const x of next.decisions) console.log(`  [사용자] 사용자 결정: ${x.replace(/\n/g, '\n    ')}`);
    for (const x of agentNotes) console.log(`  ${WHO.agent} ${tk.AGENT_NOTE_HEAD}${x.replace(/\n/g, '\n    ')}`);
    for (const x of next.supervisor_notes ?? []) console.log(`  ${x.replace(/\n/g, '\n    ')}`);
    for (const cm of next.comments) console.log(`  ${who(cm.note_author) ? `${who(cm.note_author)} ` : ''}추가 지시: ${cm.body.replace(/\n/g, '\n    ')}  ${dim(`(${fmtTime(cm.created_at).slice(5)} · ${cm.author})`)}`);
  }
  if (d.runs.length) {
    console.log(`\n${dim('── 실행 기록')}`);
    const tok = (v: number | null) => (v == null ? '-' : fmtTokens(v));
    table(['ID', '단계', '상태', '요청 계정', '실제 계정', '모델', '시작', '걸린 시간', '걸음', '환산 비용', '새 입력', '캐시 쓰기', '캐시 읽기', '출력'], d.runs.map((r: Row) => [
      r.id, STAGE_KO[r.stage] ?? r.stage, r.status === 'ok' ? c('32', 'ok') : r.status === 'running' ? c('34', 'running') : c('31', `${r.status}${r.failure_class ? `(${r.failure_class})` : ''}`),
      r.account_requested_name ?? '-', r.account_used_name ?? '-', r.model ?? '-', fmtTime(r.started_at).slice(5), r.ended_at ? `${Math.round((r.ended_at - r.started_at) / 1000)}s` : '-',
      r.steps ? String(r.steps) : '-', r.cost_usd != null ? `$${r.cost_usd.toFixed(2)}` : '-', tok(r.tokens_in), tok(r.tokens_cache_write), tok(r.tokens_cache_read), tok(r.tokens_out),
    ]));
    console.log(dim(`걸음: 도구 호출 수. 환산 비용: ${COST_NOTE}. 토큰은 실행기가 알려 준 실행만 보인다.`));
    for (const r of d.runs) if (r.failure_class === 'step_limit') console.log(c('33', `  ${r.id}: ${r.summary ?? '걸음 상한 초과로 끊음'}`));
    for (const r of d.runs) if (r.long_note) console.log(c('33', `  ${r.id}: ${r.long_note}`));
    for (const r of d.runs) if (r.full_test_note) console.log(c('33', `  ${r.id}: ${r.full_test_note}`));
  }
  const pending = d.inbox.filter((i: Row) => i.status === 'pending');
  if (pending.length) {
    console.log(`\n${c('35', '── 확인 필요')}`);
    for (const i of pending) console.log(`  ${i.id}  ${i.title}\n  → iris inbox show ${i.id}`);
  }
  if (d.result) console.log(`\n${dim('── 작업자 보고 (자기보고 — 완료 판정의 근거 아님)')}\n${d.result.trim().slice(0, 3000)}`);
}

/** 목록의 순서 칸: 기다리는 앞 작업 또는 묶음 진행. */
function orderCell(t: Row): string {
  if (t.order_text) return t.order_text;
  const ci = t.chain_info;
  if (ci?.role === 'child') return `묶음 ${ci.parent_id} ${ci.seq}/${ci.total}번째 · 반영 ${ci.done}/${ci.total}`;
  if (ci?.role === 'parent' && ci.split) return `나눔: ${ci.total}단계 · 반영 ${ci.done}/${ci.total}`;
  if (ci?.role === 'parent') return ci.state === 'pending' ? `반영되면 ${ci.glob} 이어 올림` : ci.state === 'empty' ? '이어 올릴 지시문 없음 — 확인 필요' : `묶음 반영 ${ci.done}/${ci.total}`;
  return t.after?.length ? `앞 ${t.after.map((x: Row) => `${x.id}${x.chain ? '+' : ''}`).join(', ')}` : '-';
}

/** 상세의 앞 · 뒤 작업과 묶음. */
function printOrder(d: Row): void {
  const st: Record<string, string> = { done: '반영됨', waiting: '기다림', needs_user: '결정 대기', cancelled: '취소됨', waived: '넘어감' };
  if (d.after?.length) console.log(`앞 작업: ${d.after.map((x: Row) => `${x.id}${x.chain ? '+' : ''} ${x.title ? clip(x.title, 24) : ''} (${st[x.state] ?? x.state}${x.chain_total != null ? ` · 묶음 ${x.chain_done}/${x.chain_total}` : ''})`).join(', ')}`);
  if (d.order_text) console.log(c('33', `순서: ${d.order_text}`));
  if (d.before?.length) console.log(`뒤 작업: ${d.before.map((x: Row) => `${x.id} ${clip(x.title, 24)} (${STATUS_KO[x.status] ?? x.status})`).join(', ')}`);
  if (d.brief_path) console.log(`본문: 기준 브랜치의 ${d.brief_path}${d.flags?.brief_sha ? `@${String(d.flags.brief_sha).slice(0, 7)}에서 읽음` : ' — 시작할 때 읽음'}`);
  if (d.flags?.no_common) console.log(dim('공통 지시문을 붙이지 않음(--no-common)'));
  const ci = d.chain_info;
  if (ci?.role === 'child') console.log(`묶음: ${ci.parent_id} ${ci.parent_title ? clip(ci.parent_title, 24) : ''}이(가) 이어 올린 ${ci.seq}/${ci.total}번째 · 반영 ${ci.done}/${ci.total}`);
  if (!ci && d.then_briefs?.auto && d.chain_state === 'pending') console.log(dim(`나누기: 작업자가 첫 실행에서 크기를 가늠함 — 크면 ${d.then_briefs.glob}로 나눠 반영 뒤 차례로 올림`));
  if (ci?.role === 'parent' && ci.split) {
    console.log(`나눔: ${ci.total}단계 · 반영 ${ci.done}/${ci.total}`);
    for (const x of d.chain ?? []) console.log(`  ${x.chain_seq}. ${x.id} ${clip(x.title, 40)} (${STATUS_KO[x.status] ?? x.status})`);
  } else if (ci?.role === 'parent') {
    const what = ci.state === 'pending' ? '반영되면 찾아 올림' : ci.state === 'empty' ? '맞는 지시문 없음 — 확인함' : ci.state === 'skipped' ? '넘어감' : `${ci.total}개 올림 · 반영 ${ci.done}/${ci.total}`;
    console.log(`이어 올림: ${ci.glob} (최대 ${ci.max}개) — ${what}`);
    for (const x of d.chain ?? []) console.log(`  ${x.chain_seq}. ${x.id} ${clip(x.title, 40)} (${STATUS_KO[x.status] ?? x.status})`);
  }
}

async function follow(path: string, readable = false): Promise<void> {
  let pos = 0;
  let rest = '';
  const pump = () => {
    if (!existsSync(path)) return;
    const buf = readFileSync(path);
    if (buf.length > pos) {
      if (!readable) process.stdout.write(buf.subarray(pos));
      else {
        // 끝나지 않은 줄은 다음에 이어 붙여 읽는다.
        const lines = (rest + buf.subarray(pos).toString('utf8')).split('\n');
        rest = lines.pop() ?? '';
        for (const l of lines) {
          const r = readableLine(l);
          if (r) console.log(r);
        }
      }
      pos = buf.length;
    }
  };
  pump();
  const w = existsSync(path) ? watch(path, pump) : null;
  const t = setInterval(pump, 500);
  await new Promise<void>((res) => process.once('SIGINT', () => res()));
  clearInterval(t);
  w?.close();
}

const decisionLine = (inboxId: string) => `결정 필요: 확인함 ${inboxId}에 올렸습니다 → iris inbox show ${inboxId}`;
/** 결정 물음의 짜임 옵션(--why · --to-check · --criteria · --option(여러 번) · --recommend · --recommend-why). 하나도 없으면 undefined. 검사는 createTask · editPlannedTask(checkDecisionAsk). */
const DECISION_FLAGS = ['why', 'to-check', 'criteria', 'option', 'recommend', 'recommend-why'];
function decisionFlags(a: Args): Row | undefined {
  const picks = list(a, 'option');
  const d = { why: str(a, 'why'), check: str(a, 'to-check'), criteria: str(a, 'criteria'), picks: picks?.map(tk.parseDecisionOption), recommend: str(a, 'recommend'), recommend_why: str(a, 'recommend-why') };
  return Object.values(d).some((v) => v !== undefined) ? d : undefined;
}
/** 물음만 주고 선택지를 주지 않은 결정 요청이면 권하는 한 줄(막지 않는다). */
function decisionHint(a: Args, inboxId: string | null | undefined): void {
  if (inboxId && !list(a, 'option')?.length) console.log(dim(`${tk.DECISION_PICKS_HINT} — --option "<이름>::<고르면>"(여러 번) --recommend <번호> --recommend-why "<까닭>"`));
}

/** iris task add --planned: 제목 · 메모만 예정으로 올린다(엔진은 돌리지 않는다). 처리자는 noteActor(--on-behalf는 막힘). */
function plannedAdd(db: Db, a: Args, title: string | undefined): void {
  const actor = noteActor(a);
  const note = str(a, 'note');
  const r = tk.createTask(db, {
    project: str(a, 'project') ?? '', title, body: readText(str(a, 'body')), brief: str(a, 'brief'), profile: str(a, 'profile'), kind: str(a, 'kind'), key: str(a, 'key'), model: str(a, 'model'), priority: num(a, 'priority'),
    force: Boolean(a.flags.force), after: str(a, 'after'), then_briefs: str(a, 'then-briefs'),
    planned: true, note: note === undefined ? undefined : readText(note), needs_decision: str(a, 'needs-decision'), decision: decisionFlags(a), touches: str(a, 'touches'),
  }, actor);
  return out(a, r, () => {
    if (r.duplicate) console.log(c('33', `같은 예정 작업이 이미 있습니다: ${r.task.id} (${STATUS_KO[r.task.status] ?? r.task.status}). 새로 만들지 않았습니다.`));
    else console.log(`예정 작업으로 올렸습니다: ${bold(r.task.id)} — 엔진은 돌리지 않습니다. 지시서가 준비되면 iris task ready ${r.task.id}`);
    if (r.inbox_id) console.log(decisionLine(r.inbox_id));
    if (!r.duplicate) decisionHint(a, r.inbox_id);
  });
}

async function taskCmd(db: Db, a: Args): Promise<void> {
  const [sub, ref, extra] = a._.slice(1);
  if (!sub || sub === 'list') {
    const rows = tk.listTasks(db, { project: str(a, 'project'), status: str(a, 'status'), open: !a.flags.all && !str(a, 'status'), limit: num(a, 'limit') }).map(withPauseInfo);
    return out(a, rows, () => {
      queueHead(db);
      table(['ID', '상태', '프로젝트', '작업자', '제목', '순서', '사유', '갱신'], rows.map((t) => [t.id, statusText(t), t.project_name, t.profile_name, clip(t.title, 34), clip(orderCell(t), 48), clip(blockerListCell(t) ?? (t.pause_info ? pauseLine(t.pause_info) : null) ?? (t.status === 'planned' ? plannedReason(t) : t.status === 'running' && t.run_activity ? `지금: ${t.run_activity} (${t.run_steps ?? 0}번째 도구 · ${ago(t.run_activity_at ?? t.updated_at)})` : t.status_reason), 60), fmtTime(t.updated_at).slice(5, 16)]));
      if (!a.flags.all && !str(a, 'status')) console.log(dim('끝난 작업까지 보려면 --all'));
    });
  }
  if (sub === 'add') {
    // 제목은 위치 인자 또는 --title. --brief를 주면 비워도 된다(그 파일의 첫 "# " 줄).
    const title = ref ?? str(a, 'title');
    if (!title && !str(a, 'brief')) throw new IrisError('bad_args', '작업 제목을 주세요: iris task add --project <p> "<제목>" (또는 --brief <저장소 안 파일>)');
    if (a.flags.planned) return plannedAdd(db, a, title);
    if (a.flags.note !== undefined || a.flags['needs-decision'] !== undefined || DECISION_FLAGS.some((k) => a.flags[k] !== undefined)) throw new IrisError('bad_args', '--note · --needs-decision(과 결정의 짜임 옵션)은 예정 작업(--planned)과 함께 씁니다.');
    const r = tk.createTask(db, {
      project: str(a, 'project') ?? '', title, body: readText(str(a, 'body')), profile: str(a, 'profile'), kind: str(a, 'kind'), key: str(a, 'key'), model: str(a, 'model'), priority: num(a, 'priority'),
      force: Boolean(a.flags.force), fixes_baseline: Boolean(a.flags['fixes-baseline']),
      after: str(a, 'after'), brief: str(a, 'brief'), then_briefs: str(a, 'then-briefs'), then_project: str(a, 'then-project'), then_model: str(a, 'then-model'), then_max: num(a, 'then-max'),
      no_common: Boolean(a.flags['no-common']), no_split: Boolean(a.flags['no-split']), touches: str(a, 'touches'),
    }, noteActor(a));
    return out(a, r, () => {
      if (r.duplicate) console.log(c('33', `같은 작업이 이미 있습니다: ${r.task.id} (${STATUS_KO[r.task.status]}). 새로 만들지 않았습니다. 그래도 만들려면 --force`));
      else {
        console.log(`작업을 큐에 넣었습니다: ${bold(r.task.id)}${r.task.title !== title ? ` — ${r.task.title}` : ''}`);
        const d = tk.taskDetail(db, r.task.id);
        if (d.after.length) console.log(`앞 작업: ${d.after.map((x: Row) => `${x.id}${x.chain ? '+' : ''}`).join(', ')} — 모두 반영되면 시작합니다.`);
        if (d.brief_path) console.log(`본문: 시작할 때 기준 브랜치의 ${d.brief_path}에서 읽습니다.`);
        if (d.touches.length) console.log(`고칠 영역: ${d.touches.join(', ')} — 같은 저장소에서 영역이 겹치는 작업과는 작업 단계를 같이 돌지 않습니다.`);
        if (d.then_briefs?.auto) console.log(`나누기: 작업자가 먼저 크기를 가늠합니다. 크면 ${d.then_briefs.glob}로 지시서만 쓰고, 반영되면 그것들이 차례로 올라갑니다(끄려면 --no-split).`);
        else if (d.then_briefs) console.log(`반영되면 기준 브랜치에서 ${d.then_briefs.glob}에 맞는 지시문을 이름순으로 최대 ${d.then_briefs.max}개 이어 올립니다.`);
      }
      if (!engineStatus(db).running) warn(['엔진이 꺼져 있습니다. `iris serve` 를 실행해야 작업이 진행됩니다.']);
    });
  }
  if (sub === 'advice') {
    // 반영된 작업의 리뷰 권고. 처리했음/버림으로 표시하면 다음 작업 지시에 실리지 않는다. 사용자의 할 일로 넣지는 않는다.
    if (ref) {
      if (!['done', 'drop', 'open'].includes(ref)) throw new IrisError('bad_args', '사용법: iris task advice done|drop|open <권고 id> [--note <메모>]');
      if (!extra) throw new IrisError('bad_args', '권고 ID를 주세요(iris task show <작업>에 [f_...]로 보입니다).');
      const f = tk.setAdvisoryStatus(db, extra, ref === 'drop' ? 'dropped' : (ref as 'done' | 'open'), str(a, 'note'), ACTOR);
      return out(a, f, () => console.log(`권고를 "${tk.ADVISORY_LABEL[f.status]}"(으)로 표시했습니다.${f.status === 'open' ? '' : ' 다음 작업 지시에 실리지 않습니다.'}`));
    }
    const rows = tk.listAdvisories(db, { project: str(a, 'project'), all: Boolean(a.flags.all) });
    return out(a, rows, () => {
      if (!rows.length) return console.log(a.flags.all ? '리뷰 권고가 없습니다.' : '처리하지 않은 권고가 없습니다(반영된 작업의 마지막 리뷰 기준). 전부 보려면 --all');
      table(['ID', '상태', '작업', '회차', '권고'], rows.map((f) => [f.id, tk.ADVISORY_LABEL[f.status] ?? f.status, `${f.task_id} ${clip(f.task_title, 20)}`, String(f.round), clip(f.text, 70)]));
      console.log(dim(`\n같은 프로젝트의 다음 작업 지시에 최근 ${tk.ADVISORY_LIMIT}건까지 참고로 실립니다. 표시: iris task advice done|drop <id> [--note <메모>]`));
    });
  }
  if (sub === 'times') return taskTimesCmd(db, a);
  if (!ref) throw new IrisError('bad_args', '작업 ID를 주세요.');
  if (sub === 'show') {
    const d = taskDetailView(db, ref);
    return out(a, d, () => showTask(d));
  }
  if (sub === 'pause') return taskPauseCmd(db, a, ref);
  if (sub === 'resume') return taskResumeCmd(db, a, ref);
  if (sub === 'diff') {
    const t = tk.getTask(db, ref);
    const p = cfg.getProject(db, t.project_id)!;
    if (p.kind !== 'git') throw new IrisError('no_diff', 'git 프로젝트가 아닙니다.');
    const head = t.merged_sha ?? t.head_sha;
    const base = t.merged_sha ? t.base_sha : revParse(p.path, `refs/heads/${p.base_branch}`);
    if (!head || !base) throw new IrisError('no_diff', '아직 커밋이 없습니다.');
    console.log(diffStat(p.path, base, head));
    console.log();
    console.log(diffText(p.path, base, head, 2_000_000));
    return;
  }
  if (sub === 'logs') {
    const runId = str(a, 'run');
    const run = runId ? db.get('SELECT * FROM runs WHERE id = ? AND task_id = ?', runId, ref) : db.get('SELECT * FROM runs WHERE task_id = ? ORDER BY started_at DESC LIMIT 1', ref);
    if (!run) throw new IrisError('not_found', '실행 기록이 없습니다.', 404);
    if (!a.flags.follow || a.flags.prompt) console.log(dim(`# ${run.id} · ${STAGE_KO[run.stage]} · ${run.status} · ${run.log_path}`));
    // --prompt: 그 실행에 넘긴 지시문(엔진이 비밀값을 가려 남긴 `${log_path}.prompt.txt`).
    if (a.flags.prompt) {
      const p = `${run.log_path}.prompt.txt`;
      if (existsSync(p)) {
        const body = readFileSync(p);
        process.stdout.write(body);
        // 파일이 줄바꿈 없이 끝나면 하나 더해, 다음 셸 프롬프트가 마지막 줄에 붙지 않게 한다(파일은 그대로).
        if (body.length && body[body.length - 1] !== 0x0a) process.stdout.write('\n');
      }
      else console.log('이 실행은 지시문을 남기지 않았습니다');
      return;
    }
    // 기본은 사람이 읽을 글. CLI가 낸 원본 줄은 --raw.
    if (a.flags.follow) return follow(run.log_path, !a.flags.raw);
    if (existsSync(run.log_path)) {
      if (a.flags.raw) process.stdout.write(readFileSync(run.log_path));
      else console.log(readableLog(readFileSync(run.log_path, 'utf8')));
    }
    return;
  }
  if (sub === 'edit') {
    // 예정 작업 고치기. --note none 또는 ""면 메모를 지운다. 답을 기다리는 결정을 지우거나 푸는 옵션은 없다(확인함에서만).
    // --profile · --model: 돌고 있지 않은 작업의 작업자 바꾸기(src/core/task-pause.ts reassignTask). 다른 칸과 섞으면 거절한다 —
    // 예정 작업 고침과 작업자 바꾸기는 적용되는 상태가 달라, 섞으면 한쪽만 되고 한쪽은 거절되는 반쪽 결과가 생긴다.
    const actor = noteActor(a);
    const profile = str(a, 'profile');
    const model = str(a, 'model');
    if (profile !== undefined || model !== undefined) {
      const given: [string, string | undefined][] = [['--title', str(a, 'title')], ['--note', str(a, 'note')], ['--needs-decision', str(a, 'needs-decision')], ['--touches', str(a, 'touches')]];
      const mixed = given.filter(([, v]) => v !== undefined).map(([k]) => k);
      if (mixed.length) throw new IrisError('bad_args', `작업자 바꾸기(--profile · --model)는 다른 칸과 함께 주지 않습니다(함께 준 것: ${mixed.join(' · ')}). 따로 부르세요.`);
      return taskReassignCmd(db, a, ref, actor, profile, model);
    }
    const note = str(a, 'note');
    const patch = {
      title: str(a, 'title'), note: note === undefined ? undefined : note === '' || note === 'none' ? null : readText(note), needs_decision: str(a, 'needs-decision'),
      decision: decisionFlags(a), touches: str(a, 'touches'),
    };
    const r = tk.editPlannedTask(db, ref, patch, actor);
    const touches: string[] = Array.isArray(r.task.flags.touches) ? r.task.flags.touches : [];
    const what = [patch.title !== undefined ? '제목' : null, patch.note !== undefined ? (patch.note?.trim() ? '메모' : '메모 지움') : null, patch.needs_decision !== undefined ? '결정 필요' : null, patch.touches !== undefined ? (touches.length ? `고칠 영역 ${touches.join(', ')}` : '고칠 영역 지움') : null].filter(Boolean).join(' · ');
    return out(a, r, () => {
      console.log(`${r.task.status === 'planned' ? '예정 작업' : '작업'}을 고쳤습니다: ${r.task.id} — ${what}`);
      if (r.inbox_id) console.log(decisionLine(r.inbox_id));
      decisionHint(a, r.inbox_id);
    });
  }
  if (sub === 'ready') {
    // 예정 작업에 지시서를 붙여 대기열로 넘긴다.
    const actor = noteActor(a);
    const t = tk.readyTask(db, ref, {
      body: readText(str(a, 'body')), brief: str(a, 'brief'), title: str(a, 'title'), profile: str(a, 'profile'), model: str(a, 'model'), priority: num(a, 'priority'),
      after: str(a, 'after'), then_briefs: str(a, 'then-briefs'), then_project: str(a, 'then-project'), then_model: str(a, 'then-model'), then_max: num(a, 'then-max'),
      fixes_baseline: Boolean(a.flags['fixes-baseline']), no_common: Boolean(a.flags['no-common']), no_split: Boolean(a.flags['no-split']), touches: str(a, 'touches'),
    }, actor);
    return out(a, t, () => {
      console.log(`대기열로 넘겼습니다: ${bold(t.id)} — ${t.title}`);
      if (t.then_briefs?.auto) console.log(`나누기: 작업자가 먼저 크기를 가늠합니다. 크면 ${t.then_briefs.glob}로 지시서만 쓰고, 반영되면 그것들이 차례로 올라갑니다(끄려면 --no-split).`);
      if (!engineStatus(db).running) warn(['엔진이 꺼져 있습니다. `iris serve` 를 실행해야 작업이 진행됩니다.']);
    });
  }
  if (sub === 'say') {
    if (!extra) throw new IrisError('bad_args', '지시 내용을 주세요: iris task say <id> "<내용>"');
    const cm = tk.addComment(db, ref, extra, noteActor(a));
    return out(a, cm, () => console.log('지시를 남겼습니다. 다음 작업 실행 때 작업자에게 전달됩니다.'));
  }
  if (sub === 'done') {
    // 예정 작업을 완료로 닫는다(엔진 밖에서 끝낸 일). --note는 결과 메모(@파일 가능).
    const t = tk.finishPlannedTask(db, ref, readText(str(a, 'note')), noteActor(a));
    return out(a, t, () => console.log(`예정 작업을 완료로 닫았습니다: ${t.id}`));
  }
  if (sub === 'cancel') {
    // 실행 중인 작업은 --yes가 있어야 취소한다(대화형 물음은 두지 않는다 — 에이전트도 같은 명령을 쓴다).
    tk.cancelTask(db, ref, str(a, 'reason') ?? '', noteActor(a), { confirmed: a.flags.yes === true, howToConfirm: `취소하려면 --yes를 붙이세요: iris task cancel ${ref} --yes` });
    return out(a, tk.getTask(db, ref), () => console.log('작업을 취소했습니다. 실행 중이던 프로세스와 작업 폴더는 엔진이 정리합니다.'));
  }
  if (sub === 'after') {
    // 아직 시작하지 않은 작업의 앞 작업을 바꾼다: iris task after <작업> <앞 작업,...> | --clear
    if (!extra && !a.flags.clear) throw new IrisError('bad_args', '사용법: iris task after <작업> <앞 작업>[,<앞 작업>…] (--then-briefs를 건 작업은 이어 올린 것까지 기다림) | --clear');
    setTaskAfter(db, ref, a.flags.clear ? null : extra, noteActor(a));
    const d = tk.taskDetail(db, ref);
    return out(a, d, () => console.log(d.after.length ? `앞 작업: ${d.after.map((x: Row) => `${x.id}${x.chain ? '+' : ''}`).join(', ')}` : '앞 작업을 지웠습니다.'));
  }
  if (sub === 'retry') {
    tk.retryTask(db, ref, str(a, 'note'), noteActor(a));
    return out(a, tk.getTask(db, ref), () => console.log('작업을 다시 큐에 넣었습니다.'));
  }
  throw new IrisError('bad_args', `모르는 명령: task ${sub}`);
}

/** 이어 가기 · 작업자 바꾸기 안내 줄. */
const resumeHint = (id: string) => `이어 가기: iris task resume ${id} [--note <지시>] · 작업자 바꾸기: iris task edit ${id} --profile <프로필>`;

/** iris task pause <id> [--reason <글>]: 작업 하나를 세운다(src/core/task-pause.ts pauseTask). 처리자는 noteActor — 큐 멈춤과 같이 사용자 · 에이전트 모두. */
function taskPauseCmd(db: Db, a: Args, ref: string): void {
  const actor = noteActor(a);
  const before = tk.getTask(db, ref);
  const t = withPauseInfo(pauseTask(db, ref, { actor, reason: str(a, 'reason') }));
  return out(a, t, () => {
    console.log(`세웠습니다: ${t.id}  ${c('33', pauseLine(t.pause_info!))}`);
    if (before.status === 'running') {
      const stage = STAGE_KO[before.stage] ?? before.stage;
      console.log(`${stage} 실행을 멈춥니다. 작업 폴더 · 브랜치 · 커밋 · 커밋 안 한 변경은 그대로 둡니다(지우거나 되돌리지 않음). ${before.stage === 'work' ? '이어 가면 같은 작업 폴더에서 이어 합니다.' : `이어 가면 ${stage} 단계를 처음부터 다시 합니다.`}`);
    } else console.log(`${t.status === 'planned' ? STATUS_KO.planned : `${STATUS_KO[t.status]}·${STAGE_KO[t.stage]}`} 상태 그대로 — 이어 가기 전까지 시작하지 않습니다. 동시 실행 수를 차지하지 않습니다.`);
    if (queueState(db).paused) console.log(c('33', '큐도 멈춰 있습니다 — 이어 가도 큐를 재개(iris queue resume)해야 시작합니다.'));
    console.log(dim(resumeHint(t.id)));
  });
}

/** iris task resume <id> [--note <지시>]: 세운 작업을 이어 간다(src/core/task-pause.ts resumeTask). 시도 횟수 · 리뷰 회차는 늘지 않는다. */
function taskResumeCmd(db: Db, a: Args, ref: string): void {
  const note = str(a, 'note');
  const t = withPauseInfo(resumeTask(db, ref, { actor: noteActor(a), note: note ?? null }));
  return out(a, t, () => {
    console.log(`이어 갑니다: ${t.id} — ${t.status === 'queued' ? `${STAGE_KO[t.stage] ?? t.stage} 단계부터 대기열에 섭니다` : `${t.status === 'planned' ? STATUS_KO.planned : STATUS_KO[t.status]} 상태로 돌아갑니다`}(시도 횟수 · 리뷰 회차는 그대로).`);
    if (note?.trim()) console.log('추가 지시를 남겼습니다 — 다음 작업 실행에 실립니다.');
    if (queueState(db).paused) console.log(c('33', `${queueHeadLine(db)} — 큐를 재개(iris queue resume)한 뒤 시작합니다.`));
    if (!engineStatus(db).running && t.status === 'queued') warn(['엔진이 꺼져 있습니다. `iris serve` 를 실행해야 작업이 진행됩니다.']);
  });
}

/** iris task edit <id> --profile <프로필> [--model <모델>|none]: 돌고 있지 않은 작업의 작업자 · 모델 바꾸기(src/core/task-pause.ts reassignTask, 한 작업씩). */
function taskReassignCmd(db: Db, a: Args, ref: string, actor: string, profile: string | undefined, model: string | undefined): void {
  const r = reassignTask(db, ref, { actor, profile: profile ?? null, model });
  const d = taskDetailView(db, r.task.id);
  return out(a, { task: d, changed: r.changed }, () => {
    const last = (d.reassigns as ReassignRecord[]).at(-1);
    if (!r.changed) console.log(`바뀐 것이 없습니다 — 작업자 ${d.profile?.name ?? d.profile_id}${d.model ? `(${d.model})` : ''} 그대로.`);
    else console.log(`작업자를 바꿨습니다: ${d.id} — ${last ? reassignLine(last) : `${d.profile?.name}`}. 다음 실행부터 새 작업자가 맡습니다(앞 대화는 잇지 않고 같은 작업 폴더에서 새 실행).`);
    if (d.pause_info) console.log(dim(`세워 둔 작업입니다 — 이어 가기: iris task resume ${d.id}`));
  });
}

/** iris task times [--project <p>] [--since 7d]: 그 기간에 끝난 작업들의 상태별 시간 합계 · 비율과 가장 오래 선 작업. */
function taskTimesCmd(db: Db, a: Args): void {
  const project = str(a, 'project');
  const since = parseSince(str(a, 'since') ?? '7d');
  const r = taskTimes(db, { since, project_id: project ? cfg.resolveRef(db, 'projects', project, '프로젝트').id : null });
  out(a, r, () => {
    console.log(`${fmtTime(r.since).slice(0, 16)} 이후 끝난 작업 ${r.tasks}개${r.tasks ? `(완료 ${r.done} · 취소 ${r.cancelled}) · 모두 ${fmtDuration(r.total_ms)}` : ""}`);
    if (!r.tasks) return;
    table(['상태', '합계', '비율'], r.by.map((b) => [b.label, fmtDuration(b.ms), `${Math.round(b.ratio * 1000) / 10}%`]));
    if (r.longest.length) {
      console.log(`\n${bold('가장 오래 선 작업')} ${dim(`(선 시간 = ${STOOD_KEYS.map((k) => TIME_LABEL[k]).join(' · ')})`)}`);
      table(['ID', '제목', '선 시간', '모두', '가장 긴 칸'], r.longest.map((x) => [x.id, clip(x.title, 34), fmtDuration(x.stood_ms), fmtDuration(x.total_ms), x.top ? `${x.top.label} ${fmtDuration(x.top.ms)}` : '-']));
    }
    if (r.by.some((b) => b.key === 'unknown')) console.log(dim('기록 없음: 상태 전이 기록이 빈 구간(옛 작업 등) — 추측해 채우지 않음'));
  });
}

/** 확인함 요청의 몫을 사람이 읽는 말로(iris inbox). */
const OWNER_LABEL: Record<string, string> = { user: '사용자', agent: '에이전트', notice: '알림' };

async function inboxCmd(db: Db, a: Args): Promise<void> {
  const [sub, ref, choice] = a._.slice(1);
  // 맨 위 한 줄: yolo가 켜져 있으면 목록 · show · resolve 등 모든 하위 명령에(--json은 JSON 그대로).
  if (!a.flags.json) yoloHead(db);
  if (!sub || sub === 'list') {
    // --yolo: yolo 모드로 처리된 것만(처리됨 목록 — 대기 중인 것은 없다).
    const onlyYolo = Boolean(a.flags.yolo);
    const rows = tk.listInbox(db, onlyYolo ? { status: 'all', yolo: true } : { status: a.flags.all ? 'all' : 'pending' });
    // 대기 목록 아래에 "방금 처리한 것"(최근 24시간 · 치우지 않은 것)을 함께 보인다.
    const recent = a.flags.all || a.flags.json || onlyYolo ? [] : tk.listInbox(db, { status: 'recent' });
    return out(a, rows, () => {
      const where = (i: Row) => clip(i.origin?.task ? (i.origin.task.deleted ? `${i.task_id}(지워짐)` : i.origin.task.title) : i.origin?.line ?? '-', 32);
      const list = (xs: Row[]) => table(['ID', '상태', '프로젝트', '작업 · 나온 곳', '요청', '선택지', '몫 · 까닭', '처리', '생성'], xs.map((i) => [
        i.id, i.status === 'pending' ? c('35', '대기') : dim(`처리(${i.resolution})`), i.origin?.project?.name ?? i.project_name ?? '-', where(i), clip(i.title, 36), i.options.map((o: Row) => o.id).join('|'), clip(`${OWNER_LABEL[i.owner] ?? i.owner}: ${i.owner_reason ?? ''}`, 48), i.resolver_label ? clip(i.resolver_label, 30) : '-', fmtTime(i.created_at).slice(5, 16),
      ]));
      // 대기 요청은 "내가 정할 것"(사용자 몫)을 위에, "에이전트가 처리할 수 있는 것"을 아래에, 알림은 따로 갈라 찍는다. 처리된 것(--all)은 그 아래.
      const pending = rows.filter((i) => i.status === 'pending');
      const mine = pending.filter((i) => i.owner === 'user');
      const theirs = pending.filter((i) => i.owner === 'agent');
      const notices = pending.filter((i) => i.owner === 'notice');
      const done = rows.filter((i) => i.status !== 'pending');
      if (!rows.length) list([]);
      if (pending.length) { console.log(bold(`내가 정할 것 (${mine.length})`)); if (mine.length) list(mine); else console.log(dim('  없음')); }
      if (theirs.length) { console.log(`\n${bold(`에이전트가 처리할 수 있는 것 (${theirs.length})`)} ${dim('— 에이전트 · 감독이 처리해도 되는 것, 사용자도 언제든 처리할 수 있다')}`); list(theirs); }
      if (notices.length) { console.log(`\n${bold(`알림 (${notices.length})`)} ${dim('— 알리기만 하는 것, 정할 것이 아니다')}`); list(notices); }
      if (done.length) { console.log(`\n${bold(`${onlyYolo ? 'yolo로 처리됨' : '처리됨'} (${done.length})`)}`); list(done); }
      if (rows.some((r) => r.status === 'pending')) console.log(dim('자세히: iris inbox show <id>   처리: iris inbox resolve <id> <선택> [--note 메모] [--profile <프로필>] [--model <모델>] [--as agent | --on-behalf "<사용자 말>"]'));
      if (recent.length) {
        console.log(`\n${bold('방금 처리한 것')} ${dim('(최근 24시간 — 치우기: iris inbox dismiss <id>)')}`);
        table(['ID', '작업 · 나온 곳', '요청', '고른 것', '처리', '결과', '작업 지금'], recent.map((i) => [
          i.id, where(i), clip(i.title, 30), i.resolution ?? '-', i.resolver_label ? clip(i.resolver_label, 30) : '-', clip(i.outcome ?? '-', 50), i.task_now ? `${i.task_now.done ? '끝남 · ' : ''}${taskNowLine(i.task_now)}` : '-',
        ]));
      }
    });
  }
  if (!ref) throw new IrisError('bad_args', '확인 요청 ID를 주세요.');
  if (sub === 'show') {
    const i = tk.listInbox(db, { status: 'all', limit: 5000 }).find((x) => x.id === ref);
    if (!i) throw new IrisError('not_found', `확인 요청을 찾을 수 없습니다: ${ref}`, 404);
    return out(a, i, () => {
      console.log(`${bold(i.title)}  ${dim(i.id)}  ${i.status === 'pending' ? c('35', '대기 중') : dim(`처리됨: ${i.resolution} · 처리: ${i.resolver_label ?? i.resolved_by} (${fmtTime(i.resolved_at)})`)}`);
      printOrigin(i.origin);
      if (i.decision) printDecision(i);
      else console.log(`\n${i.body}\n`);
      printAdvice(i);
      printRecommends(i);
      console.log(dim('── 선택지'));
      for (const o of i.options) {
        console.log(`  ${bold(o.id)}  ${o.label} — ${o.effect}${i.status === 'pending' && o.note ? dim(`\n        메모: ${o.note}`) : ''}`);
        if (o.next) console.log(`        ${o.next.runs_model ? '→ ' : dim('→ ')}${o.next.runs_model ? o.next.text : dim(o.next.text)}${i.status === 'pending' && o.next.worker_changeable ? dim('  (작업자를 바꾸려면 --profile <프로필> [--model <모델>])') : ''}`);
      }
      if (i.status === 'pending' && i.decision?.picks.length) console.log(dim(`\n선택지로 답하기: iris inbox resolve ${i.id} answer --pick <번호> [--note 덧붙일 메모] [--as agent | --on-behalf "<사용자 말>"]`));
      if (i.status === 'pending') console.log(dim(`${i.decision?.picks.length ? '' : '\n'}처리: iris inbox resolve ${i.id} <선택> [--note 메모]${i.kind === 'plan_decision' ? '' : ' [--profile <프로필>] [--model <모델>]'} [--as agent | --on-behalf "<사용자 말>"]${i.advice?.status === 'ok' && i.advice.recommend ? `\n의견대로: iris inbox resolve ${i.id} --as-advised [--note <고친 메모>] [--as agent | --on-behalf "<사용자 말>"]` : ''}`));
      else {
        if (i.resolved_note) console.log(`\n메모${who(i.note_author) ? ` ${who(i.note_author)}` : ''}: ${i.resolved_note}`);
        if (i.outcome) console.log(`${i.resolved_note ? '' : '\n'}결과: ${i.outcome}`);
      }
      if (i.task_now) console.log(`작업 지금: ${taskNowLine(i.task_now)}`);
    });
  }
  if (sub === 'resolve' && a.flags['as-advised']) {
    if (choice) throw new IrisError('bad_args', '--as-advised에는 선택을 함께 주지 않습니다(감독이 권한 선택지를 씁니다).');
    const i = resolveAsAdvised(db, ref, noteActor(a, { relay: true }), str(a, 'note'), relayedWords(a));
    return out(a, i, () => {
      console.log(`의견대로 처리했습니다: ${i.title} → ${i.resolution}`);
      if (i.outcome) console.log(`결과: ${i.outcome}`);
      if (i.task_now) console.log(`작업 지금: ${taskNowLine(i.task_now)}`);
    });
  }
  if (sub === 'resolve') {
    if (!choice) throw new IrisError('bad_args', '선택을 주세요: iris inbox resolve <id> <선택>  (감독 의견대로면 --as-advised)');
    // --profile · --model: 작업자를 바꿔 다시 맡기기(작업이 다시 도는 선택지에서만). --model default면 프로필 기본 모델.
    const model = str(a, 'model');
    const i = tk.resolveInbox(db, ref, choice, str(a, 'note'), noteActor(a, { relay: true }), { profile: str(a, 'profile'), model: model === undefined ? undefined : model === 'default' ? null : model, relayed_words: relayedWords(a), pick: str(a, 'pick') });
    // 에이전트의 일정 쓰기를 승인했으면 이 프로세스에서 바로 실행한다(서버가 꺼져 있어도 된다. 같은 요청은 한 번만 실행된다).
    if (i.kind === 'calendar_write' && choice === 'approve') {
      await runApprovedCalendarWrites(db);
      const w = db.get('SELECT status, error FROM calendar_agent_writes WHERE id = ?', String(i.payload?.write_id ?? ''));
      return out(a, { ...i, calendar_write: w ?? null }, () => console.log(`처리했습니다: ${i.title} → ${choice} — ${w?.status === 'done' ? '실행함' : `실행 결과: ${w?.status ?? '?'}${w?.error ? ` — ${w.error}` : ''}`}${i.outcome ? `\n결과: ${i.outcome}` : ''}`));
    }
    // 에이전트의 메일 보내기를 승인했으면 이 프로세스에서 바로 보낸다(같은 초안은 한 번만 나간다).
    if (i.kind === 'email_send' && choice === 'approve') {
      const draftId = String(i.payload?.draft_id ?? '');
      await runApprovedMailSends(db, { store: defaultSecretStore(), only: draftId });
      const d = db.get('SELECT status, error FROM mail_drafts WHERE id = ?', draftId);
      return out(a, { ...i, mail_draft: d ?? null }, () => console.log(`처리했습니다: ${i.title} → ${choice} — ${d?.status === 'sent' ? '보냄' : `보내기 상태: ${d?.status ?? '?'}${d?.error ? ` — ${d.error}` : ''}`}${i.outcome ? `\n결과: ${i.outcome}` : ''}`));
    }
    return out(a, i, () => {
      console.log(`처리했습니다: ${i.title} → ${choice}`);
      if (i.outcome) console.log(`결과: ${i.outcome}`);
      if (i.task_now) console.log(`작업 지금: ${taskNowLine(i.task_now)}`);
    });
  }
  if (sub === 'recommend') {
    // 추천은 표시일 뿐 — 요청을 닫지 않는다(사용자 몫 요청에도 붙는다). --clear면 지운다.
    if (a.flags.clear ? choice : !choice) throw new IrisError('bad_args', '쓰는 법: iris inbox recommend <id> <선택> --why "<까닭>"   (지우기: iris inbox recommend <id> --clear)');
    const i = tk.recommendInbox(db, ref, a.flags.clear ? null : choice!, str(a, 'why'), noteActor(a));
    return out(a, i, () => console.log(a.flags.clear ? `추천을 지웠습니다: ${i.title}` : `추천을 붙였습니다: ${i.title} → ${choice} — 표시만 하며 처리되지 않습니다.`));
  }
  if (sub === 'dismiss') {
    const i = tk.dismissInbox(db, ref, noteActor(a));
    return out(a, i, () => console.log(`치웠습니다: ${i.title} — 처리됨 목록(iris inbox --all)에는 남습니다.`));
  }
  throw new IrisError('bad_args', `모르는 명령: inbox ${sub}`);
}

/** 감독 의견(src/core/supervise.ts). 의견이 없으면 아무것도 찍지 않는다. */
/** 결정 요청의 짜임: 물음 → 무슨 문제 · 확인할 것 · 기준 → 선택지(번호 · 이름 · 고르면, 추천 표시) → 추천 까닭. 물음은 한 번만. */
function printDecision(i: Row): void {
  const d = i.decision as { question: string; why: string | null; check: string | null; criteria: string | null; picks: { n: number; label: string; effect: string; recommended: boolean }[]; recommend_why: string | null };
  // 추천을 붙인 쪽은 recommends(viewInbox)의 결정 요청 칸(pick 있음)에서 — 모르면 불명.
  const recBy = String(((i.recommends ?? []) as Row[]).find((r) => r.pick !== null)?.by ?? 'unknown');
  const ind = (s: string) => s.replace(/\n/g, '\n    ');
  console.log(`\n${bold('물음')}  ${ind(d.question)}`);
  if (d.why) console.log(`${dim('무슨 문제')}  ${ind(d.why)}`);
  if (d.check) console.log(`${dim('확인할 것')}  ${ind(d.check)}`);
  if (d.criteria) console.log(`${dim('고르는 기준')}  ${ind(d.criteria)}`);
  if (d.picks.length) {
    console.log(dim('── 결정 선택지'));
    for (const p of d.picks) console.log(`  ${p.n}) ${p.label} — ${p.effect}${p.recommended ? `  ${c('32', '[추천]')}` : ''}`);
    const rec = d.picks.find((p) => p.recommended);
    if (rec) console.log(`  ${c('32', `추천 · ${RECOMMEND_BY[recBy] ?? recBy}`)}: ${rec.n}) ${rec.label}${d.recommend_why ? ` — ${d.recommend_why}` : ''}`);
  }
  console.log('');
}

/** 에이전트(또는 사용자)가 붙인 추천: "추천 · 에이전트: <이름> (<선택>) — <까닭>". 결정 요청의 추천과 감독 의견은 제 자리(printDecision · printAdvice)에 보인다. */
const RECOMMEND_BY: Record<string, string> = { agent: '에이전트', user: '사용자', unknown: '불명', advice: '감독' };
function printRecommends(i: Row): void {
  for (const r of ((i.recommends ?? []) as Row[]).filter((x) => x.pick === null && x.by !== 'advice')) {
    console.log(`${c('32', `추천 · ${RECOMMEND_BY[r.by] ?? r.by}`)}: ${r.label} (${r.choice})${r.why ? ` — ${r.why}` : ''}`);
  }
}

function printAdvice(i: Row): void {
  const a: Row | null = i.advice;
  if (!a) return;
  const who = `${a.profile ?? '?'}${a.runner ? ` · ${a.runner}` : ''}${a.model ? ` · ${a.model}` : ''}`;
  console.log(dim(`── 감독 의견 (${who})`));
  if (a.status !== 'ok') console.log(`  의견 없음 — ${a.why ?? a.status}`);
  else {
    if (a.user_summary) console.log(`  ${String(a.user_summary).replace(/\n/g, '\n  ')}`);
    console.log(`  가름: ${CLASS_KO[a.class as keyof typeof CLASS_KO] ?? a.class}${a.always_block ? ' · 언제나 막는 것에 해당' : ''}`);
    console.log(`  권함: ${a.recommend ? `${a.recommend_label ?? a.recommend} (${a.recommend})` : `없음${a.recommend_dropped ? ` — 선택지에 없는 "${a.recommend_dropped}"를 버림` : ''}`}`);
    if (a.why) console.log(`  까닭: ${a.why}`);
    if (a.note) console.log(`  메모 초안: ${String(a.note).replace(/\n/g, '\n    ')}`);
  }
  if (a.auto) console.log(dim(`  스스로 적용: ${a.auto.applied ? '함' : '안 함'} — ${a.auto.reason}`));
  console.log('');
}

/** 프로젝트의 감독 설정 한 줄. */
function supervisorLine(db: Db, p: Row): string {
  if (!p.supervisor_profile_id) return '없음';
  const name = db.get('SELECT name FROM profiles WHERE id = ?', p.supervisor_profile_id)?.name ?? p.supervisor_profile_id;
  return `${name} · ${p.supervisor_auto === 'fix' ? `고칠 일은 스스로 돌려보냄(작업 하나에 ${p.supervisor_max}번까지)` : '의견만'}`;
}

/** 확인 요청의 "어디서 온 것인가" 머리(inbox-view.ts의 origin). */
function printOrigin(o: Row | undefined): void {
  if (!o) return;
  if (o.project) console.log(`프로젝트: ${o.project.name}${o.project.deleted ? ' (지워짐)' : ''}`);
  const t = o.task;
  if (t) {
    if (t.deleted) console.log(`작업: ${t.id} (지워짐)`);
    else {
      console.log(`작업: ${t.title} (${t.id})`);
      if (t.summary) console.log(`  하는 일: ${t.summary}`);
      if (t.status === 'planned') console.log(`  상태: 예정${t.status_reason ? ` — ${t.status_reason}` : ''}`);
      else {
        console.log(`  멈춘 단계: ${t.stage_label} — ${t.status_reason ?? t.status}`);
        const rounds = (t.rounds as Row[]).map((r) => `${r.round}회차 막는 결함 ${r.blocking}개`).join(', ');
        console.log(`  지금까지: 재시도 ${t.attempt}${t.max_attempts ? `/${t.max_attempts}` : ''}회 · 리뷰 ${t.review_round}${t.max_review_rounds ? `/${t.max_review_rounds}` : ''}회차${rounds ? ` (${rounds})` : ''}`);
      }
      if (t.worker) console.log(`  작업자 ${actorText(t.worker)}`);
      if (t.reviewer) console.log(`  검토자 ${actorText(t.reviewer)}${t.review_skipped ? ' (이 작업은 리뷰를 건너뜀)' : ''}`);
    }
  }
  const l = o.lesson;
  if (l) {
    console.log(`교훈: ${l.deleted ? `${l.id} (지워짐)` : `${l.text} (${l.id}, 되풀이 ${l.recurred ?? 0}번)`}`);
    for (const x of (l.origins ?? []) as Row[]) console.log(`  ${x.first ? '처음 나온 작업' : '되풀이된 작업'}: ${x.deleted ? `${x.task_id} (지워짐)` : `${x.title} (${x.task_id})`}${x.finding ? ` — ${x.round ? `${x.round}회차 ` : ''}지적 "${clip(x.finding, 80)}"` : ''}`);
    if (l.session) console.log(`  나온 대화: ${l.session.title} (${l.session.id})`);
  }
  const s = o.session;
  if (s && !t) console.log(`대화: ${s.deleted ? `${s.id} (지워짐)` : `${s.title} (${s.id})${s.actor ? ` · ${actorText(s.actor)}` : ''}`}`);
  if (o.account) console.log(`계정: ${o.account.name}`);
  if (o.connection || o.target) console.log(`대상: ${[o.connection ? `연결 계정 ${o.connection.name}` : '', o.target ?? ''].filter(Boolean).join(' · ')}`);
}

function actorText(x: Row): string {
  return `${x.profile} · ${x.runner_label} · ${x.model ? `${x.model}${x.model_source === 'task' ? '(작업에 지정)' : ''}` : '실행기 기본 모델'}${x.account ? ` · 계정 ${x.account}` : ''}${x.fallbacks?.length ? `(막혀 있으면 대체 계정 ${x.fallbacks.join(', ')})` : ''}`;
}

/** 확인 요청에 묶인(또는 고른 결과로 만들어진) 작업의 지금 상태 한 줄. */
function taskNowLine(t: Row): string {
  if (t.status === 'planned') {
    const label = plannedText(t);
    const reason = t.status_reason ? clip(t.status_reason, 80) : '';
    return `${t.title} (${t.id}) — ${plannedReasonHasLabel(t) ? reason : `${label}${reason ? ` · ${reason}` : ''}`}`;
  }
  return `${t.title} (${t.id}) — ${STATUS_KO[t.status] ?? t.status}${t.status === 'done' || t.status === 'cancelled' ? '' : ` · ${STAGE_KO[t.stage] ?? t.stage} 단계`}${t.status_reason ? ` · ${clip(t.status_reason, 80)}` : ''}`;
}

function scheduleCmd(db: Db, a: Args): void {
  const [sub, ref] = a._.slice(1);
  if (!sub || sub === 'list') {
    const rows = sch.listSchedules(db);
    // 마지막 결과는 코어의 last_result 값을 글로(색은 덧붙이기만). 확인 대기는 실패가 아니다.
    const LAST: Record<string, [string, string]> = { done: ['완료', '32'], failed: ['실패', '31'], cancelled: ['취소', '2'], needs_user: ['확인 대기', '35'], running: ['진행 중', '34'] };
    const last = (r: string | null) => (r && LAST[r] ? c(LAST[r]![1], LAST[r]![0]) : dim('없음'));
    const state = (s: Row) => (s.enabled ? c('32', '켜짐') : s.auto_stopped ? c('31', '꺼짐 · 자동 멈춤') : dim('꺼짐'));
    return out(a, rows, () => table(['ID', '이름', '프로젝트', '주기', '한 번', '상태', '마지막 결과', '연속 실패', '다음 실행', '작업 제목'], rows.map((s) => [
      s.id, s.name, s.project_name, s.cron || '-', s.once ? '한 번' : '', state(s), last(s.last_result), String(s.fail_streak ?? 0), fmtTime(s.next_run_at), clip(s.title, 40),
    ])));
  }
  if (sub === 'add') {
    if (!ref) throw new IrisError('bad_args', '만들 작업의 제목을 주세요.');
    const at = str(a, 'at');
    const s = sch.addSchedule(db, { name: str(a, 'name') ?? '', project: str(a, 'project') ?? '', profile: str(a, 'profile'), title: ref, body: readText(str(a, 'body')), cron: str(a, 'cron') ?? '', once: Boolean(a.flags.once), at: at === undefined ? undefined : sch.parseScheduleAt(at) }, ACTOR);
    return out(a, s, () => console.log(`일정을 추가했습니다: ${s.name}${s.once ? '(한 번만)' : ''} — 다음 실행 ${fmtTime(s.next_run_at)}`));
  }
  if (!ref) throw new IrisError('bad_args', '일정 이름이나 ID를 주세요.');
  if (sub === 'run') {
    const r = sch.runScheduleNow(db, ref, ACTOR);
    return out(a, r, () => console.log(r.duplicate ? `이미 만든 작업이 있습니다: ${r.task.id}` : `작업을 만들었습니다: ${r.task.id} — ${r.task.title}`));
  }
  if (sub === 'set') {
    // 준 플래그만 patch에 넣는다 — 빈 값("")은 그 값으로, 안 준 것은 그대로.
    const patch: sch.SchedulePatch = {};
    for (const k of ['name', 'cron', 'project', 'profile'] as const) if (str(a, k) !== undefined) patch[k] = str(a, k);
    if (str(a, 'body') !== undefined) patch.body = readText(str(a, 'body'));
    if (a._[3] !== undefined) patch.title = a._[3];
    if (!Object.keys(patch).length) throw new IrisError('bad_args', '바꿀 것을 주세요: --name · --cron · --project · --profile · --body · "<작업 제목>"');
    const s = sch.updateSchedule(db, ref, patch, ACTOR);
    return out(a, s, () => console.log(`고쳤습니다: ${s.name} — 다음 실행 ${fmtTime(s.next_run_at)}`));
  }
  if (sub === 'on' || sub === 'off') {
    sch.setScheduleEnabled(db, ref, sub === 'on', ACTOR);
    return out(a, { ok: true }, () => console.log(sub === 'on' ? '켰습니다.' : '껐습니다.'));
  }
  if (sub === 'rm') {
    sch.removeSchedule(db, ref, ACTOR);
    return out(a, { ok: true }, () => console.log('삭제했습니다.'));
  }
  throw new IrisError('bad_args', `모르는 명령: schedule ${sub}`);
}

function sessionCmd(db: Db, a: Args): void {
  const [sub, ref] = a._.slice(1);
  const SK: Record<string, string> = { chat: '대화', task: '작업', review: '리뷰', sub: '하위' };
  const SS: Record<string, string> = { idle: '대기', running: '실행 중', waiting_approval: '승인 대기', waiting_account: '계정 대기', error: '오류' };
  if (!sub || sub === 'list') {
    const rows = listSessions(db, { kind: a.flags.all ? undefined : 'chat', limit: num(a, 'limit') });
    // 현황: 목록 상태 값(listSessions의 activity — 1단계가 계산) 그대로. 글은 웹과 같은 표, 색은 덧붙임(글만으로 읽힌다).
    const AC: Record<string, string> = { waiting_me: '33', failed: '31', stopped: '2', running: '32', waiting_children: '36', new_reply: '1' };
    return out(a, rows, () => {
      table(['ID', '종류', '상태', '현황', '프로필', '프로젝트', '제목', '토큰(입력/출력)', '갱신'], rows.map((s) => [s.id, SK[s.kind] ?? s.kind, `${s.status === 'idle' ? SS.idle! : c(s.status === 'error' ? '31' : '33', SS[s.status] ?? s.status)}${s.yolo ? ` ${c('41;97', 'YOLO')}` : ''}`, AC[s.activity] ? c(AC[s.activity]!, sessionActivityText(s.activity)) : sessionActivityText(s.activity), s.profile_name, s.project_name ?? '-', clip(s.title, 40), `${s.input_tokens}/${s.output_tokens}`, fmtTime(s.updated_at).slice(5, 16)]));
      if (!a.flags.all) console.log(dim('작업·리뷰·하위 세션까지 보려면 --all   이어 가기: iris chat --resume <id>'));
    });
  }
  if (!ref) throw new IrisError('bad_args', '세션 ID를 주세요.');
  if (sub === 'show') {
    const d = sessionDetail(db, ref);
    return out(a, d, () => {
      console.log(`${bold(d.title)}  ${dim(d.id)}  ${SS[d.status] ?? d.status}${d.status_reason ? dim(` (${d.status_reason})`) : ''}`);
      console.log(dim(`${d.profile?.name} · ${d.model || '기본 모델'} · 승인 ${d.permission_mode}${d.state?.next_mode ? ` (다음 턴부터 ${d.state.next_mode.mode})` : ''} · ${d.cwd} · 토큰 ${d.input_tokens}/${d.output_tokens}`));
      // 대화 yolo: 큐 yolo의 머리 표시와 같은 모양으로 한 줄(다음 턴부터 걸어 둔 것도).
      if (d.yolo) console.log(c('41;97', CHAT_YOLO_HEAD));
      if (d.state?.next_yolo) console.log(dim(`다음 턴부터 대화 YOLO ${d.state.next_yolo.on ? '켜짐' : '꺼짐'}`));
      for (const m of d.messages) {
        // 설정 기록은 사람의 말이 아니다 — 흐린 한 줄로.
        if (m.kind === 'setting') {
          console.log(dim(`\n  ${String((m.content as Row[])[0]?.text ?? '').replace(/^\[하네스\] /, '')} · ${fmtTime(m.created_at).slice(5, 16)}`));
          continue;
        }
        // 나누기 알림은 하네스가 보낸 것이다 — 흐린 한 줄로.
        if (m.meta?.split_nudge) {
          console.log(dim(`\n  [하네스] 일이 커져 나눠 맡기도록 알림(${m.meta.split_nudge}걸음)`));
          continue;
        }
        for (const b of m.content as Row[]) {
          if (b.type === 'text') console.log(`\n${m.role === 'user' ? c('36', m.kind === 'summary' ? '› (요약)' : '›') : c('32', '●')} ${dim(`#${m.id}`)} ${b.text}`);
          else if (b.type === 'tool_use') console.log(dim(`  ⏺ ${b.name} ${clip(JSON.stringify(b.input), 120)}`));
          else if (b.type === 'tool_result') console.log(dim(`  ${b.is_error ? c('31', '✗') : '✓'} ${clip(String(b.content), 140)}`));
        }
      }
      for (const i of d.inbox) console.log(c('35', `\n확인 필요: ${i.title}  → iris inbox show ${i.id}`));
    });
  }
  if (sub === 'stop') {
    const n = cancelTurns(db, ref, ACTOR);
    applyNextMode(db, ref);
    return out(a, { stopped: n }, () => console.log(n ? '멈췄습니다.' : '실행 중인 요청이 없습니다.'));
  }
  if (sub === 'rm') {
    const r = deleteSession(db, ref, ACTOR);
    return out(a, r, () => console.log(`대화를 지웠습니다${r.open_inbox ? ` · 처리하지 않은 확인 요청 ${r.open_inbox}건도 함께 지움` : ''}${r.todos_unlinked ? ` · 할 일 ${r.todos_unlinked}건은 남김(대화 연결만 풂)` : ''}.`));
  }
  if (sub === 'export') {
    const file = str(a, 'out');
    const format = str(a, 'format') ?? (file && /\.html?$/i.test(file) ? 'html' : 'md');
    if (format !== 'md' && format !== 'html') throw new IrisError('bad_args', '--format은 md 또는 html입니다.');
    const msgNo = (k: string) => {
      const v = str(a, k);
      if (v === undefined) return null;
      if (!/^\d+$/.test(v)) throw new IrisError('bad_args', `--${k}에는 메시지 번호(iris session show의 #)를 주세요.`);
      return Number(v);
    };
    const d = sessionDetail(db, ref);
    let r: ReturnType<typeof exportTranscript>;
    try {
      r = exportTranscript({ id: d.id, title: d.title, profile: d.profile?.name ?? null, project: d.project?.name ?? null }, transcriptEntries(d.messages, d.state?.carry), { format, from: msgNo('from'), to: msgNo('to'), now: Date.now() });
    } catch (e) {
      throw new IrisError('bad_args', (e as Error).message);
    }
    if (!file) return void process.stdout.write(r.content);
    writeFileSync(file, r.content);
    return out(a, { file, count: r.count, format }, () => console.log(`내보냈습니다: ${file} (메시지 ${r.count}개)`));
  }
  throw new IrisError('bad_args', `모르는 명령: session ${sub}`);
}

async function eventsCmd(db: Db, a: Args): Promise<void> {
  const print = (e: Row) => console.log(`${dim(fmtTime(e.ts).slice(5))} ${dim(e.actor.padEnd(10))} ${e.task_id ? dim(`${e.task_id} `) : ''}${e.message}`);
  const rows = listEvents(db, { task_id: str(a, 'task'), limit: num(a, 'limit') ?? 40, newestFirst: true }).reverse();
  if (a.flags.json) return console.log(JSON.stringify(rows, null, 2));
  rows.forEach(print);
  if (!a.flags.follow) return;
  let last = rows.at(-1)?.id ?? 0;
  const t = setInterval(() => {
    for (const e of listEvents(db, { after: last, task_id: str(a, 'task') })) {
      print(e);
      last = e.id;
    }
  }, 500);
  await new Promise<void>((res) => process.once('SIGINT', () => res()));
  clearInterval(t);
}

/** status · doctor · inbox 맨 위 한 줄: yolo가 켜져 있으면 "YOLO 켜짐 — <언제까지> · 끄기: iris yolo off". 꺼져 있으면 아무것도 찍지 않는다. */
function yoloHead(db: Db): void {
  const line = yoloHeadLine(db);
  if (line) console.log(c('41;97', line));
}

/** iris yolo on [--min N] | off | status. 켜기 · 끄기의 처리자는 noteActor — 에이전트 이름표면 setYolo가 거절한다. status는 누구나. */
function yoloCmd(db: Db, a: Args): void {
  const sub = a._[1] ?? 'status';
  if (sub === 'status') {
    const y = yoloState(db);
    return out(a, y, () => console.log(yoloHeadLine(db) ?? 'YOLO 꺼짐 — 확인함의 사용자 몫 요청은 사용자만 처리합니다. 켜기: iris yolo on [--min N]'));
  }
  if (sub === 'off') {
    const actor = noteActor(a);
    const was = yoloState(db).on;
    const y = setYolo(db, { on: false, actor });
    return out(a, y, () => console.log(was ? 'YOLO 꺼짐 — 대기 중인 사용자 몫 요청은 다시 사용자만 처리합니다.' : 'YOLO는 이미 꺼져 있습니다.'));
  }
  if (sub !== 'on') throw new IrisError('bad_args', `iris yolo on [--min N] | off | status — 모르는 하위 명령: ${sub}`);
  const raw = a.flags.min;
  let min: number | null = null;
  if (raw !== undefined) {
    if (typeof raw !== 'string' || !/^[1-9]\d*$/.test(raw)) throw new IrisError('bad_value', `--min 은 양의 정수(분)여야 합니다: ${typeof raw === 'string' ? JSON.stringify(raw) : '값 없음'}`);
    min = Number(raw);
  }
  const actor = noteActor(a);
  const renewed = yoloState(db).on;
  const y = setYolo(db, { on: true, min, actor });
  const unlocked = yoloUnlockedKinds(db);
  const gaps = yoloSupervisorGaps(db);
  out(a, { ...y, renewed, unlocked, exempt: YOLO_EXEMPT_GROUPS, supervisor_gaps: gaps }, () => {
    console.log(c('41;97', `YOLO ${renewed ? '시간을 새로 정함' : '켜짐'} — ${yoloUntilText(y.until)}${min ? `(${min}분)` : ''} · 끄기: iris yolo off`));
    console.log(`풀림 — 작업에 묶인 사용자 몫 요청을 에이전트 · 감독이 승인 없이 처리(기록에 "(yolo)"): ${unlocked.map((u) => `${u.reason}(${u.kind})`).join(' · ') || '없음'}`);
    console.log(`그대로 — 계속 사용자에게 묻는다: ${YOLO_EXEMPT_GROUPS.map((g) => `${g.label}(${g.kinds.join(', ')})`).join(' · ')}`);
    if (gaps.length) console.log(c('33', `감독이 처리하지 못하는 프로젝트 — 밖의 에이전트가 처리해야 함: ${gaps.map((g) => `${g.project}(${g.label})`).join(' · ')}`));
  });
}

/** 막는 규칙의 요약(iris status · iris deny list --json): 규칙 · 차단 사이트 수, 사설망 막기, 규칙이 닿지 않는 실행기. */
function denySummary(db: Db): { rules: number; sites: number; block_private: boolean; gaps: { chat: string[]; queue: string[] } } {
  const st = getSettings(db);
  return { rules: st.deny_commands.length, sites: st.deny_sites.length, block_private: !st.url_allow_private, gaps: denyGapRunners(db) };
}

/** iris deny rm · deny site rm의 번호: 1 이상의 정수 글자만. 그 밖은 코어가 "없는 번호"로 거절하게 NaN. */
const denyNumber = (v: string | undefined): number => (v !== undefined && /^\d+$/.test(v) ? Number(v) : Number.NaN);

/**
 * iris deny [list] | add <패턴> | rm <번호> | site [list] | add <도메인> | rm <번호> | private [on|off] — 무조건 막는 규칙(src/core/deny-rules.ts · url-guard.ts).
 * 바꾸기는 처리자 noteActor로 — 에이전트 이름표면 코어(assertUserSetsDenyRules · updateSettings)가 거절한다. 보기는 누구나.
 */
function denyCmd(db: Db, a: Args): void {
  const [sub, arg, ...rest] = a._.slice(1);
  if (!sub || sub === 'list') {
    const rules = listDenyRules(db).map((pattern, i) => ({ n: i + 1, pattern }));
    const gaps = denyGapRunners(db);
    return out(a, { rules, gaps }, () => {
      if (!rules.length) console.log('막는 규칙 없음 — 더하기: iris deny add \'<패턴>\'');
      else table(['번호', '패턴'], rules.map((r) => [String(r.n), r.pattern]));
      console.log(c('33', denyGapText(gaps)));
    });
  }
  if (sub === 'add') {
    const actor = noteActor(a);
    const hit = addDenyRule(db, [arg, ...rest].filter((v) => v !== undefined).join(' '), actor);
    return out(a, hit, () => console.log(`막는 규칙을 더했습니다(${hit.n}번): ${hit.pattern}`));
  }
  if (sub === 'rm') {
    const actor = noteActor(a);
    if (arg === undefined) throw new IrisError('bad_args', '뺄 규칙 번호를 주세요: iris deny rm <번호> (목록: iris deny list)');
    const hit = removeDenyRule(db, denyNumber(arg), actor);
    return out(a, hit, () => console.log(`막는 규칙을 뺐습니다(${hit.n}번): ${hit.pattern}`));
  }
  if (sub === 'site') {
    const act = arg ?? 'list';
    if (act === 'list') {
      const sites = listDenySites(db).map((site, i) => ({ n: i + 1, site }));
      return out(a, { sites }, () => {
        if (!sites.length) console.log('차단 사이트 없음 — 더하기: iris deny site add <도메인>');
        else table(['번호', '도메인'], sites.map((x) => [String(x.n), x.site]));
      });
    }
    if (act === 'add') {
      const actor = noteActor(a);
      const hit = addDenySite(db, rest.join(' '), actor);
      return out(a, hit, () => console.log(`차단 사이트를 더했습니다(${hit.n}번): ${hit.site} — 하위 도메인도 막힙니다`));
    }
    if (act === 'rm') {
      const actor = noteActor(a);
      if (rest[0] === undefined) throw new IrisError('bad_args', '뺄 차단 사이트 번호를 주세요: iris deny site rm <번호> (목록: iris deny site)');
      const hit = removeDenySite(db, denyNumber(rest[0]), actor);
      return out(a, hit, () => console.log(`차단 사이트를 뺐습니다(${hit.n}번): ${hit.site}`));
    }
    throw new IrisError('bad_args', `iris deny site [list] | add <도메인> | rm <번호> — 모르는 하위 명령: ${act}`);
  }
  if (sub === 'private') {
    const line = (block: boolean) => (block
      ? '사설망 · 루프백 막음(기본) — 대화 도구가 사설망 · 루프백 주소에 접속하지 않습니다. 풀기: iris deny private off'
      : '사설망 · 루프백 풀림 — 대화 도구가 사설망 · 루프백 주소(로컬 개발 서버 등)에 접속할 수 있습니다. 메타데이터 · 링크 로컬 주소는 그대로 막습니다. 다시 막기: iris deny private on');
    if (arg === undefined) {
      const block = !getSettings(db).url_allow_private;
      return out(a, { block_private: block }, () => console.log(line(block)));
    }
    if (arg !== 'on' && arg !== 'off') throw new IrisError('bad_args', `iris deny private [on | off] — on은 막기, off는 풀기입니다(받은 값: ${arg})`);
    const s = updateSettings(db, { url_allow_private: arg === 'off' }, noteActor(a));
    return out(a, { block_private: !s.url_allow_private }, () => console.log(line(!s.url_allow_private)));
  }
  throw new IrisError('bad_args', `iris deny [list] | add '<패턴>' | rm <번호> | site … | private [on|off] — 모르는 하위 명령: ${sub}`);
}

/** 되돌리기 스냅숏 설정 한 줄(iris checkpoints · iris settings). */
function checkpointSettingsLine(db: Db): string {
  const s = getSettings(db);
  return `되돌리기 스냅숏 ${s.checkpoints ? '켜짐' : '꺼짐(yolo인 대화는 설정과 상관없이 남김)'} — 대화마다 ${s.checkpoint_max_count}개 · 전체 ${s.checkpoint_max_mb}MB · 파일 하나 ${s.checkpoint_file_mb}MB까지`;
}

/**
 * iris checkpoints [list] | show <대화> | prune [<대화> | --all] --yes — 대화의 되돌리기 스냅숏(src/core/checkpoints.ts) 보기 · 정리.
 * 정리는 사용자만(처리자 noteActor — 에이전트 이름표면 거절): 지우면 그 시점으로 되돌릴 수 없어, 에이전트가 안전망을 스스로 걷지 못하게.
 * 되돌리기 자체는 iris chat의 /rollback(대화 안 — 미리 보기 · 확인)으로 한다. 켜고 끄기 · 한도는 iris settings --checkpoints ….
 */
function checkpointsCmd(db: Db, a: Args): void {
  const [sub, ref] = a._.slice(1);
  const st = getSettings(db);
  const settings = { checkpoints: st.checkpoints, checkpoint_max_count: st.checkpoint_max_count, checkpoint_max_mb: st.checkpoint_max_mb, checkpoint_file_mb: st.checkpoint_file_mb };
  const title = (id: string): string => db.get<{ title: string }>('SELECT title FROM sessions WHERE id = ?', id)?.title ?? '(지워진 대화)';
  if (!sub || sub === 'list') {
    const items = checkpointUsage(db).sort((x, y) => (y.last_ts ?? 0) - (x.last_ts ?? 0));
    const total_bytes = items.reduce((n, u) => n + u.bytes, 0);
    return out(a, { items, total_bytes, settings }, () => {
      console.log(checkpointSettingsLine(db));
      if (!st.checkpoints) console.log(dim('켜기: iris settings --checkpoints on   한도: --checkpoint-max-count N · --checkpoint-max-mb N · --checkpoint-file-mb N'));
      if (!items.length) return console.log('\n남아 있는 스냅숏이 없습니다.');
      console.log();
      table(['대화', '제목', '개수', '크기', '마지막'], items.map((u) => [u.session_id, clip(title(u.session_id), 30), `${u.count}개`, fmtBytes(u.bytes), u.orphan ? c('33', '대화가 지워짐') : fmtTime(u.last_ts)]));
      console.log(`합계 ${fmtBytes(total_bytes)} (전체 상한 ${st.checkpoint_max_mb}MB — 넘으면 오래된 것부터 지운다)`);
      console.log(dim('한 대화의 목록: iris checkpoints show <대화> · 정리: iris checkpoints prune [<대화> | --all] --yes · 되돌리기: iris chat --resume <대화> 에서 /rollback'));
    });
  }
  if (sub === 'show') {
    if (!ref) throw new IrisError('bad_args', '대화 id를 주세요: iris checkpoints show <대화>');
    const exists = db.get('SELECT 1 FROM sessions WHERE id = ?', ref);
    const items = listCheckpoints(db, ref);
    if (!exists && !items.length) throw new IrisError('not_found', `대화를 찾을 수 없습니다: ${ref}`, 404);
    return out(a, { session_id: ref, items }, () => {
      if (!items.length) return console.log(`이 대화에는 스냅숏이 없습니다. ${checkpointSettingsLine(db)}`);
      table(['번호', '시각', '무엇', '바뀐 파일', '건너뛴 큰 파일'], items.map((cp) => [`#${cp.n}`, fmtTime(cp.ts), cp.reason === 'restore' ? cp.label : `요청 앞${cp.turn_id ? `(${cp.turn_id})` : ''}`, `${cp.changed}개`, cp.skipped.length ? `${cp.skipped.length}개` : '-']));
      console.log(dim(`작업 폴더 ${items.at(-1)!.cwd} · 되돌리기: iris chat --resume ${ref} 에서 /rollback <번호> [파일]`));
    });
  }
  if (sub === 'prune') {
    const actor = noteActor(a);
    if (actor !== ACTOR) throw new IrisError('forbidden', `스냅숏 정리는 사용자만 합니다(처리자: ${actor}) — 지우면 그 시점으로 되돌릴 수 없습니다. 사용자에게 부탁하세요.`, 403);
    const all = a.flags.all === true;
    const yes = a.flags.yes === true;
    if (all && ref) throw new IrisError('bad_args', '대화 하나(iris checkpoints prune <대화>)와 --all은 함께 주지 않습니다.');
    const usage = checkpointUsage(db);
    if (all || ref) {
      const targets = all ? usage : usage.filter((u) => u.session_id === ref);
      if (!targets.length) throw new IrisError('not_found', all ? '남아 있는 스냅숏이 없습니다.' : `이 대화에는 스냅숏이 없습니다: ${ref}`, 404);
      const count = targets.reduce((n, u) => n + u.count, 0);
      const bytes = targets.reduce((n, u) => n + u.bytes, 0);
      const what = all ? `모든 대화(${targets.length}개)` : `대화 ${ref}`;
      if (!yes) throw new IrisError('needs_confirm', `${what}의 스냅숏 ${count}개(${fmtBytes(bytes)})를 지웁니다 — 지우면 그 시점으로 되돌릴 수 없습니다. 확인 없이 지우지 않았습니다. 지우려면 --yes를 붙이세요: iris checkpoints prune ${all ? '--all' : ref} --yes`, 409);
      for (const u of targets) {
        deleteCheckpoints(db.home, u.session_id);
        const pid = db.get<{ project_id: string | null }>('SELECT project_id FROM sessions WHERE id = ?', u.session_id)?.project_id ?? null;
        emit(db, { type: 'checkpoint.pruned', actor, project_id: pid, message: `스냅숏 ${u.count}개를 모두 지움(사용자 정리 — iris checkpoints prune)`, data: { session_id: u.session_id, removed: 'all', count: u.count, bytes: u.bytes } });
      }
      return out(a, { removed_sessions: targets.map((u) => u.session_id), count, bytes }, () => console.log(`${what}의 스냅숏 ${count}개(${fmtBytes(bytes)})를 지웠습니다.`));
    }
    const orphans = usage.filter((u) => u.orphan).length;
    if (!yes) throw new IrisError('needs_confirm', `대화가 지워진 남은 폴더 ${orphans}개를 치우고, 한도(대화마다 ${st.checkpoint_max_count}개 · 전체 ${st.checkpoint_max_mb}MB)를 넘는 오래된 스냅숏을 지웁니다(대화마다 가장 최근 하나는 남긴다). 확인 없이 하지 않았습니다. 하려면: iris checkpoints prune --yes  (대화 하나를 모두: iris checkpoints prune <대화> --yes · 모두: --all --yes)`, 409);
    const r = pruneCheckpoints(db);
    const n = Object.values(r.removed).reduce((k, ns) => k + ns.length, 0);
    return out(a, r, () => console.log(`남은 폴더 ${r.removed_sessions.length}개를 치우고 한도를 넘은 스냅숏 ${n}개를 지웠습니다.`));
  }
  throw new IrisError('bad_args', `iris checkpoints [list] | show <대화> | prune [<대화> | --all] --yes — 모르는 하위 명령: ${sub}`);
}

/** status · doctor · task list 맨 위 한 줄: 큐가 멈춰 있으면 "큐 멈춤 — <누가> <언제> <사유>". 돌고 있으면 아무것도 찍지 않는다. */
function queueHead(db: Db): void {
  const line = queueHeadLine(db);
  if (line) console.log(c('43;30', line));
}

/** iris queue pause [--reason <글>] | resume | status. 처리자는 noteActor — 사용자 · 에이전트 모두 된다(멈춤은 권한을 줄이는 쪽). */
function queueCmd(db: Db, a: Args): void {
  const sub = a._[1] ?? 'status';
  if (sub === 'status') {
    const q = queueState(db);
    return out(a, q, () => console.log(queueHeadLine(db) ?? `큐 돎 — 돌고 있는 실행 ${q.running}개. 멈추기: iris queue pause [--reason <글>]`));
  }
  if (sub === 'pause') {
    const r = pauseQueue(db, { actor: noteActor(a), reason: str(a, 'reason') });
    return out(a, r, () => {
      if (!r.changed) console.log(c('33', '큐는 이미 멈춰 있습니다(처음 멈춘 처리자 · 사유를 그대로 둡니다).'));
      console.log(c('43;30', queueHeadLine(db)!));
      console.log(r.running ? `돌고 있는 실행 ${r.running}개는 끝까지 가고, 끝난 뒤 다음 단계로 넘어가지 않고 대기열에 섭니다.` : '새 단계(작업 · 검증 · 리뷰 · 반영)를 시작하지 않습니다. 대화는 그대로 돕니다.');
    });
  }
  if (sub === 'resume') {
    const r = resumeQueue(db, { actor: noteActor(a) });
    return out(a, r, () => console.log(r.changed ? '큐 재개 — 대기열의 작업이 다시 시작됩니다.' : '큐는 멈춰 있지 않습니다.'));
  }
  throw new IrisError('bad_args', `iris queue pause [--reason <글>] | resume | status — 모르는 하위 명령: ${sub}`);
}

/**
 * iris wait [--task <id>[,<id>…]] [--project <p>] [--until inbox,idle,done,change] [--timeout <분>] [--json]
 * DB를 WAIT_POLL_MS마다 다시 읽어 판정(src/core/wait.ts)에 넘긴다. 서버 없이도 돈다. 조건이 참이 되면 0, --timeout이 지나면 124.
 */
async function waitCmd(db: Db, a: Args): Promise<void> {
  const conds = parseWaitUntil(str(a, 'until'));
  const raw = a.flags.timeout;
  let timeoutMin: number | null = null;
  if (raw !== undefined) {
    const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
    if (!Number.isFinite(n) || n <= 0) throw new IrisError('bad_args', `--timeout 은 0보다 큰 분(소수도 됨)이어야 합니다: ${typeof raw === 'string' ? JSON.stringify(raw) : '값 없음'}`);
    timeoutMin = n;
  }
  const scope = resolveWaitScope(db, { tasks: str(a, 'task') ? [str(a, 'task')!] : [], project: str(a, 'project'), conds });
  const end = timeoutMin === null ? Infinity : Date.now() + timeoutMin * 60_000;
  const start = waitSnapshot(db, scope);
  let prev = start;
  let warned = false;
  const report = (reason: string, snap: WaitSnapshot, head: string) =>
    out(a, { reason, tasks: snap.tasks, inbox: snap.inbox }, () => {
      console.log(head);
      const q = queueHeadLine(db);
      if (q) console.log(c('43;30', q));
      console.log(bold(`작업 ${snap.tasks.length}개`));
      for (const t of snap.tasks) console.log(`  ${t.id}  ${statusText(t)}  ${clip(t.title, 40)}  ${dim(`${t.project} · ${clip(t.status_reason, 60)}`)}`);
      if (!snap.tasks.length) console.log(dim('  (열린 작업 없음)'));
      console.log(bold(`대기 중 확인 요청 ${snap.inbox.length}건`));
      for (const i of snap.inbox) console.log(`  ${i.id}  ${clip(i.title, 50)}  ${dim(`작업 ${i.task_id} · ${i.owner === 'user' ? '사용자 몫' : '에이전트 몫'}`)}`);
    });
  for (;;) {
    const cur = waitSnapshot(db, scope);
    const reason = waitReason(start, cur, conds);
    if (reason) return report(reason, cur, `끝남: ${WAIT_REASON_KO[reason]} (${reason})`);
    if (!warned && needsEngine(conds) && !engineStatus(db).running) {
      console.error(c('33', '주의: 엔진이 꺼져 있어 작업이 진행되지 않습니다(`iris serve`). 그래도 계속 기다립니다.'));
      warned = true;
    }
    for (const t of waitingEntered(prev, cur)) console.error(dim(`계정 한도 대기: ${t.id} ${clip(t.title, 40)} — ${t.wait_until ? `${fmtTime(t.wait_until).slice(5, 16)}쯤 풀릴 예정` : '풀릴 시각 모름'}. Iris가 스스로 이어 가므로 계속 기다립니다.`));
    prev = cur;
    const left = end - Date.now();
    if (left <= 0) {
      report('timeout', cur, c('33', `시간이 지남: ${timeoutMin}분 동안 조건(${conds.join(',')})이 참이 되지 않았습니다.`));
      process.exitCode = WAIT_TIMEOUT_EXIT;
      return;
    }
    await new Promise((r) => setTimeout(r, Math.min(WAIT_POLL_MS, left)));
  }
}

/** 세워 둔 작업 수(끝나지 않은 것 — 끝나면 세움 칸이 비워진다). 위 상태별 수와 겹쳐 센다(세운 대기열 작업은 대기열에도 든다). */
const pausedCount = (db: Db): number => Number(db.get("SELECT COUNT(*) AS n FROM tasks WHERE pause IS NOT NULL AND status NOT IN ('done','cancelled')")?.n ?? 0);

function statusCmd(db: Db, a: Args): void {
  const stalled = stalledGroups(db);
  // 동시 수 상한(프로젝트 · 저장소)에 닿아 기다리는 작업 수 — "서 있는 것"의 같은 계산에서 센다(두 숫자가 어긋나지 않게). 원인 작업 하나가 한 묶음이다.
  const parallelWaiting = stalled.filter((g) => g.blocker.kind === 'parallel_limit');
  // 고치는 파일이 겹치는 작업을 기다리는 작업 수(src/core/overlap.ts) — 같은 계산에서 센다.
  const overlapWaiting = stalled.filter((g) => g.blocker.kind === 'overlap');
  const state = { version: appVersion(), home: db.home, engine: engineStatus(db), settings: getSettings(db), summary: tk.summary(db), summary_paused: pausedCount(db), stalled, parallel_waiting: parallelWaiting.length, overlap_waiting: overlapWaiting.length, overlap_passed: overlapPassStats(db), overlap_outside: outsideTouchesStats(db), deny: denySummary(db) };
  out(a, state, () => {
    const s = state.summary;
    yoloHead(db);
    queueHead(db);
    console.log(`${bold('iris')} ${state.version}   홈: ${state.home}`);
    console.log(`엔진: ${state.engine.running ? c('32', `실행 중 (pid ${state.engine.pid}, 버전 ${state.engine.version}, 동시 ${state.settings.max_parallel}개)`) : c('33', '꺼짐 — `iris serve` 로 시작')}`);
    console.log(`작업: ${c('34', `실행 ${s.tasks.running}`)} · 대기열 ${s.tasks.queued} · 예정 ${s.tasks.planned}${s.planned_needs_decision ? c('35', `(결정 필요 ${s.planned_needs_decision})`) : ''} · ${c('33', `계정 대기 ${s.tasks.waiting}`)} · ${c('35', `확인 필요 ${s.tasks.needs_user}`)}${state.summary_paused ? ` · ${c('33', `세워 둠 ${state.summary_paused}`)}` : ''} · ${c('32', `완료 ${s.tasks.done}`)} · 취소 ${s.tasks.cancelled}`);
    console.log(`확인함: ${s.inbox_pending ? c('35', `${s.inbox_pending}건 대기 — iris inbox`) : '비어 있음'}${s.inbox_agent ? dim(` (에이전트가 처리할 수 있는 것 ${s.inbox_agent}건 따로)`) : ''}${s.inbox_notice ? dim(` (알림 ${s.inbox_notice}건 따로)`) : ''}   막힌 계정: ${s.accounts_blocked ? c('31', String(s.accounts_blocked)) : '0'}`);
    const waiting = tk.decisionsWaitingText(s.decisions_waiting);
    if (waiting) console.log(c('35', waiting));
    const wait = tk.accountWaitText(s.account_wait);
    if (wait) console.log(c('33', wait));
    if (parallelWaiting.length) {
      const by = (scope: string) => parallelWaiting.filter((g) => g.blocker.limit?.scope === scope).length;
      console.log(c('33', `동시 수 상한에 닿아 기다리는 작업 ${parallelWaiting.length}개(프로젝트 ${by('project')} · 저장소 ${by('repo')}) — 앞 작업이 끝나면 차례대로 돈다. 상한: iris project set <p> --parallel N · iris settings --repo-parallel N`));
    }
    if (overlapWaiting.length) {
      const by = (kind: string) => overlapWaiting.filter((g) => g.blocker.overlap?.kind === kind).length;
      console.log(c('33', `고치는 파일이 겹치는 작업을 기다리는 작업 ${overlapWaiting.length}개(영역 ${by('touches')} · 같은 파일 ${by('files')}) — 앞선 작업이 끝나거나 반영되면 돈다`));
    }
    const op = state.overlap_passed;
    const overlapWeek = [
      op.total ? `고칠 영역 표시를 넘겨 같이 돌린 작업 ${op.total}개(공용 파일 ${op.shared} · 상한 ${op.cap}) — 그 가운데 반영 때 어긋나 다시 작업 ${op.reworked}개` : '',
      state.overlap_outside ? `영역 밖을 고친 작업 ${state.overlap_outside}개` : '',
    ].filter(Boolean);
    if (overlapWeek.length) console.log(dim(`최근 7일 ${overlapWeek.join(' · ')}`));
    printStalled(state.stalled);
    if (state.deny.rules || state.deny.sites) console.log(c('33', `막는 규칙 ${state.deny.rules}개 · 차단 사이트 ${state.deny.sites}개 — ${denyGapText(state.deny.gaps)}`));
    console.log(dim(`프로젝트 ${s.projects} · 프로필 ${s.profiles} · 계정 ${s.accounts}`));
  });
}

/** 한 묶음에 보일 서 있는 작업 id 수. 넘으면 "외 N개". 에이전트가 정한 값. */
const STALLED_IDS_SHOWN = 8;

/** iris status의 "서 있는 것": 진행되지 않는 작업을 뿌리 원인별로(사용자 몫 요청이 맨 위). */
function printStalled(groups: StalledGroup[]): void {
  if (!groups.length) return;
  console.log(bold('서 있는 것') + dim(' (뿌리 원인별 — 앞 작업을 따라 내려간 맨 끝 원인)'));
  for (const g of groups) {
    const b = g.blocker;
    const color = b.inbox?.owner === 'user' ? '35' : b.inbox ? '33' : b.run?.quiet_min != null ? '33' : b.kind === 'running' || b.kind === 'queued' ? '2' : '33';
    const ids = g.tasks.slice(0, STALLED_IDS_SHOWN).join(', ') + (g.tasks.length > STALLED_IDS_SHOWN ? ` 외 ${g.tasks.length - STALLED_IDS_SHOWN}개` : '');
    console.log(`  ${c(color, GLOBAL_KINDS.has(b.kind) ? b.text : `${b.task_id} ${clip(b.task_title ?? '', 24)}: ${b.text}`)}`);
    console.log(dim(`    → 이 때문에 서 있는 작업 ${g.tasks.length}개: ${ids}`));
  }
}

const LIVE_LABEL: Record<string, [string, string]> = {
  ok: ['32', '정상'], env_blocks: ['31', '작업자 환경이 막음'], not_logged_in: ['31', '로그인 안 됨'], missing: ['33', '실행 파일 없음'], no_check: ['2', '확인 방법 없음'], error: ['33', '확인 실패'],
};

/** iris doctor --live: 등록된 CLI 계정마다, 큐 작업자가 받는 환경 그대로 로그인 상태를 확인한다. */
async function doctorLive(db: Db, a: Args): Promise<void> {
  const prompt = Boolean(a.flags.prompt);
  if (!a.flags.json) {
    console.log(dim(`큐 작업자가 받는 환경(대리 스크립트가 앞에 선 PATH · 계정의 로그인 폴더 · 프로젝트마다 실제 작업 폴더와 그 저장소의 환경 · 숨길 경로가 있으면 그 샌드박스)과, 그 환경 밖에서 각각 확인합니다. ${prompt ? '확인 명령이 있는 CLI(claude · codex)에는 ' : ''}모델을 부르지 않습니다.`));
    if (prompt) console.log(c('33', `--prompt: 확인 명령이 없는 CLI(agy)에는 짧은 요청("${PROMPT_TEXT}")을 보냅니다 — 사용량이 듭니다. 요청은 계정당 하나만, 작업자가 받는 환경 가운데 가장 엄한 곳(숨길 경로가 있는 프로젝트의 샌드박스 > 프로젝트 작업 폴더 > 작업자 환경)에서 보냅니다. 실패해도 밖에서 다시 보내지 않으므로 작업자 환경 탓인지는 가리지 못합니다.`));
  }
  const res: LoginCheck[] = await checkLogins(db, { prompt });
  out(a, res, () => {
    if (!res.length) console.log('점검할 CLI 계정이 없습니다(native · fake 계정은 대상이 아닙니다 — native는 iris doctor 의 키 확인을 보세요).');
    for (const r of res) {
      const [color, label] = LIVE_LABEL[r.verdict] ?? ['0', r.verdict];
      console.log(`${c(color, r.verdict === 'ok' ? '✓' : r.verdict === 'no_check' ? '·' : '!')} ${bold(r.account.name)} (${r.account.runner}${r.account.config_dir ? ` · ${r.account.config_dir}` : r.account.runner === 'shell' ? '' : ' · 기본 로그인 폴더'})  ${c(color, label)}`);
      if (r.method) console.log(dim(`    확인 명령: ${r.method}`));
      if (r.verdict !== 'no_check' || r.prompt) {
        console.log(`    작업자 환경 안: ${r.inside.detail}`);
        for (const s of r.projects) console.log(`    ${projectPlace(s)} 안: ${s.result.detail}`);
        console.log(`    작업자 환경 밖: ${r.outside.detail}`);
      }
      if (r.prompt) console.log(dim('    (짧은 요청을 보내 확인함 — 사용량이 들었습니다)'));
      if (r.verdict !== 'ok') console.log(`    ${r.message}`);
      if (r.verdict === 'not_logged_in') console.log(`    재로그인: ${loginHint(r.account)}`);
    }
  });
  // 정상 · 확인 방법 없음 말고는(확인 실패 포함) 1 — 자동 점검이 실패를 놓치지 않게.
  if (liveExitCode(res)) process.exitCode = 1;
}

async function doctorCmd(db: Db, a: Args): Promise<void> {
  if (!a.flags.json) {
    yoloHead(db);
    queueHead(db);
  }
  if (a.flags.live) return doctorLive(db, a);
  const checks: { name: string; ok: boolean; warn?: boolean; detail: string }[] = [];
  const ver = (cmd: string, args: string[]) => {
    const r = spawnSync(cmd, args, { encoding: 'utf8' });
    return r.status === 0 ? (r.stdout || r.stderr).trim().split('\n')[0]! : null;
  };
  const major = Number(process.versions.node.split('.')[0]);
  const minor = Number(process.versions.node.split('.')[1]);
  checks.push({ name: 'Node.js', ok: major > 22 || (major === 22 && minor >= 18), detail: `${process.version} (22.18 이상 필요)` });
  const git = ver('git', ['--version']);
  checks.push({ name: 'git', ok: Boolean(git), detail: git ?? '없음 — git 프로젝트를 쓸 수 없습니다' });
  const need = new Set(cfg.listProfiles(db).map((p) => p.runner));
  for (const [cmd, label] of [['claude', 'Claude Code CLI'], ['codex', 'Codex CLI'], ['agy', 'Antigravity CLI']] as const) {
    const v = ver(cmd, ['--version']);
    checks.push({ name: label, ok: Boolean(v) || !need.has(cmd), detail: v ?? (need.has(cmd) ? '없음 — 이 실행기를 쓰는 프로필이 있습니다' : '없음 (이 실행기를 쓰는 프로필 없음)') });
  }
  const eng = engineStatus(db);
  checks.push({ name: '엔진', ok: eng.running, detail: eng.running ? `실행 중 (pid ${eng.pid})` : '꺼짐 — `iris serve`' });
  for (const p of cfg.listProjects(db)) {
    checks.push({ name: `프로젝트 ${p.name}`, ok: existsSync(p.path) && p.verify.length > 0 && Boolean(p.default_profile_id), detail: !existsSync(p.path) ? `폴더 없음: ${p.path}` : !p.verify.length ? '검증 명령 없음 — 완료를 증거로 판정할 수 없음' : !p.default_profile_id ? '기본 작업자 없음' : '정상' });
  }
  // 기준 문서: 설정됐는데 기준 브랜치에 없거나 묶음(검토자 · 작업자)을 하나도 못 읽으면 알린다.
  for (const p of cfg.listProjects(db)) {
    if (!p.rules_file) continue;
    const l = loadRules(p);
    if (!l) continue;
    if (!l.ok) checks.push({ name: `기준 문서 ${p.name}`, ok: false, detail: `${l.reason} — 작업 · 검토 지시문에 싣지 못함` });
    else {
      const empty = !l.parsed.groups.reviewer.length && !l.parsed.groups.worker.length;
      checks.push({ name: `기준 문서 ${p.name}`, ok: !empty, detail: empty ? `${l.path}@${l.sha.slice(0, 7)}에서 "### 검토자" · "### 작업자" 묶음의 기준을 하나도 못 읽음 — 문서 형식을 확인하세요` : `${rulesSummary(l)}${l.parsed.skipped ? ` · 형식이 깨져 건너뛴 항목 ${l.parsed.skipped}개` : ''}` });
    }
  }
  // 공통 지시문: 설정됐는데 기준 브랜치에 없으면 알린다(작업자 지시문에 붙지 못함).
  for (const p of cfg.listProjects(db)) {
    if (!p.common_brief) continue;
    const f = readFromBase(p, p.common_brief);
    checks.push({ name: `공통 지시문 ${p.name}`, ok: f.ok, detail: f.ok ? `${f.path}@${f.sha.slice(0, 7)} · ${f.text.length.toLocaleString()}자${f.text.length > COMMON_LIMIT ? ` — 상한 ${COMMON_LIMIT.toLocaleString()}자를 넘어 앞부분만 실림` : ''}` : `${f.reason} — 작업자 지시문에 붙이지 못함` });
  }
  // 흔들린 시험: 최근 7일 첫 번째 실행에서 떨어지고 다시 돌려 통과한 시험(이벤트 verify.flaky).
  const projName = new Map(cfg.listProjects(db).map((p) => [p.id, p.name]));
  const flaky = flakyStats(db);
  checks.push({
    name: '흔들린 시험(7일)', ok: !flaky.some((f) => f.count > FLAKY_ALERT_OVER),
    detail: flaky.length ? flaky.slice(0, 10).map((f) => `${f.name} ${f.count}번${projName.get(f.project_id) ? ` (${projName.get(f.project_id)})` : ''}`).join(' · ') + (flaky.length > 10 ? ` · 외 ${flaky.length - 10}개` : '') : '없음',
  });
  const web = existsSync(new URL('../../web/dist/index.html', import.meta.url));
  checks.push({ name: '웹 화면', ok: web, detail: web ? '빌드됨' : '빌드 안 됨 — npm run build:web' });
  // 실행기 로고(웹 맨 아래 사용량 줄): 없어도 글자 표시로 보이므로 늘 통과.
  const logos = listRunnerLogos(db.home);
  checks.push({ name: '실행기 로고', ok: true, detail: `${logos.length ? `있음: ${logos.join(' · ')}` : '없음(글자 표시)'} — ${LOGO_HINT}` });
  // 창 크기를 가정하는 native 프로필: 경고 항목(ok는 true · warn true — 실패가 아니므로 종료 코드 · 업데이트의 진단 걸음을 바꾸지 않는다). --json에도 실린다.
  // 서버에서 읽어 본다(정보 길만 — 모델 호출 없음, 짧은 시간 제한). 프로필 이름 · 모델만 싣는다.
  for (const p of cfg.listProfiles(db).filter((x) => x.runner === 'native')) {
    const account = p.account_id ? (db.get('SELECT * FROM accounts WHERE id = ?', p.account_id) ?? null) : null;
    const w = await resolveContextWindow(db, { profile: { runner: 'native', context_window: p.context_window ?? null }, account, model: p.model }, { timeoutMs: 3_000 });
    if (w.source === 'assumed') checks.push({ name: `창 크기 ${p.name}`, ok: true, warn: true, detail: `${p.name}${p.model ? ` (${p.model})` : ''}: ${assumedWindowNotice(w.window)}` });
  }
  out(a, checks, () => {
    for (const ch of checks) console.log(`${ch.ok && !ch.warn ? c('32', '✓') : c('33', '!')} ${ch.name.padEnd(18)} ${ch.detail}`);
  });
}

function initCmd(db: Db, a: Args): void {
  out(a, { home: db.home }, () => {
    console.log(`데이터 홈: ${bold(db.home)}\n`);
    console.log('다음 순서로 구성하세요 (계정은 직접 추가한 것만 쓰입니다):\n');
    console.log('  1. 계정     iris account add --name main --runner claude');
    console.log('  2. 프로필   iris profile add --name dev --runner claude --account main');
    console.log('  3. 프로젝트 iris project add --name myapp --path ~/code/myapp --verify "npm test" --profile dev');
    console.log('  4. 실행     iris serve              (웹 화면 http://127.0.0.1:4747)');
    console.log('  5. 작업     iris task add --project myapp "로그인 버튼 색 바꾸기"\n');
    console.log(dim('바로 흐름만 보고 싶다면: iris demo'));
  });
}

let discordRef: ReturnType<typeof createDiscordBridge>['bridge'] = null;

async function serveCmd(db: Db, a: Args): Promise<void> {
  // 서버가 부리는 명령(검증 명령의 npm · node 등)이 이 서버를 돌리는 것과 같은 node를 쓰게, 그 폴더를 PATH 맨 앞에 둔다.
  // (자동 시작으로 뜨면 PATH의 node가 다른 프로그램에 딸린 것일 수 있다.)
  const nodeBin = dirname(process.execPath);
  const paths = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  if (paths[0] !== nodeBin) process.env.PATH = [nodeBin, ...paths.filter((d) => d !== nodeBin)].join(delimiter);
  const host = str(a, 'host') ?? '127.0.0.1';
  const port = num(a, 'port') ?? Number(process.env.IRIS_PORT ?? 4747);
  // 루프백이 아닌 주소로 열 때 토큰을 따로 주지 않았으면 데이터 홈의 access-token 파일을 쓴다(자동 시작은 환경 변수를 받지 못한다).
  const token = str(a, 'token') ?? process.env.IRIS_TOKEN ?? (isLoopback(host) ? null : fileToken(db.home));
  const app = createApp(db, { host, port, token, discordStatus: () => discordRef?.t.status() ?? null });
  let engine: Engine | null = null;
  if (!a.flags['no-engine']) {
    engine = new Engine(db);
    engine.start();
  }
  const discord = createDiscordBridge(db);
  discordRef = discord.bridge;
  if (discord.bridge) await discord.bridge.start();
  // 이 컴퓨터의 알림: 내 결정이 필요한 일이 생기면 띄운다(설정 os_notify).
  const stopNotifier = startOsNotifier(db);
  // AI 비서와 주고받는 우편함: 연결돼 있으면 1분마다 확인한다. 나중에 연결해도 다시 시작 없이 잡힌다.
  const stopMailbox = startMailbox(db);
  // 연결 계정의 캘린더: 켜 둔 계정을 설정 calendar_sync_min(기본 10분) 간격으로 동기화한다.
  const stopCalendar = startCalendarSync(db, defaultSecretStore());
  // 연결 계정의 메일(IMAP): 메일을 켠 계정을 설정 mail_sync_min(기본 10분) 간격으로 동기화한다(읽기만).
  const stopMail = startMailSync(db, defaultSecretStore());
  // 아침 요약(설정 morning_brief) · 할 일 제안의 에이전트 판단(설정 mail_todo_agent)을 때가 되면 돌린다.
  const stopPlanner = startPlanner(db);
  // 에이전트의 일정 쓰기 중 확인함에서 승인된 것(지켜보지 않는 실행이 남긴 것 등)을 실행한다.
  const stopCalendarWrites = startCalendarWrites(db, defaultSecretStore());
  // 에이전트의 메일 보내기 중 확인함에서 승인된 것을 보내고, 보내는 도중 멈춘 것은 "보냈는지 모름"으로 적는다(다시 보내지 않는다).
  const stopMailSends = startMailSends(db, defaultSecretStore());
  const addr = await app.listen();
  // 계정마다 큐 작업자 환경에서 CLI 로그인을 한 번 확인한다(모델 호출 없음). 기다리지 않는다 — 시작을 막지 않는다.
  // 작업자 환경 안에서만 안 되는 계정이 있으면 확인함에 한 번 알리고 여기 로그에 남긴다.
  void startupLoginCheck(db, { log: (line) => console.log(c('33', line)) });
  console.log(`${bold('iris')} ${appVersion()}`);
  console.log(`웹 화면: ${bold(`http://${isLoopback(addr.host) ? '127.0.0.1' : addr.host}:${addr.port}`)}${token ? '  (접근 토큰 필요)' : ''}`);
  console.log(`데이터 홈: ${db.home}`);
  console.log(engine ? `엔진: 실행 중 (동시 ${getSettings(db).max_parallel}개)` : c('33', '엔진: 끔(--no-engine) — 작업은 진행되지 않습니다'));
  if (getSettings(db).mailbox_repo) console.log(`우편함: ${getSettings(db).mailbox_repo} (1분마다 확인)`);
  console.log(`Discord: ${discord.bridge ? '연결 중 — 연결 상태는 웹의 시스템 화면에서' : discord.reason}`);
  console.log(dim('멈추려면 Ctrl+C. 실행 중이던 단계는 다음 시작 때 이어집니다.'));
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    console.log('\n종료하는 중…');
    stopNotifier();
    stopMailbox();
    stopCalendar();
    stopMail();
    stopPlanner();
    stopCalendarWrites();
    stopMailSends();
    await discord.bridge?.stop();
    await engine?.stop();
    closeMcp(db.home);
    await app.close();
    db.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  await new Promise(() => {});
}

/** 임시 저장소와 가짜 작업자로 전체 흐름을 한 번 돌려 보인다. 운영 홈과 외부 서비스는 건드리지 않는다. */
async function demoCmd(a: Args): Promise<void> {
  const base = join(process.env.TMPDIR ?? '/tmp', `iris-demo-${randomBytes(3).toString('hex')}`);
  const repo = join(base, 'repo');
  mkdirSync(repo, { recursive: true });
  const git = (...args: string[]) => spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=demo', '-c', 'user.email=demo@localhost', ...args], { cwd: repo, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'sum.js'), 'export const sum = (a, b) => a + b;\n');
  writeFileSync(join(repo, 'check.sh'), '#!/bin/sh\n# 검증: sum.js에 mul 함수가 있으면 올바르게 구현돼 있어야 한다\nif grep -q "mul" sum.js; then grep -q "a \\* b" sum.js || { echo "FAIL: mul 구현이 틀렸습니다"; exit 1; }; fi\necho "OK"\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  const db = openDb(join(base, 'home'));
  cfg.addAccount(db, { name: 'demo-계정', runner: 'fake' }, 'demo');
  cfg.addProfile(db, { name: '작업자', runner: 'fake', account: 'demo-계정' }, 'demo');
  cfg.addProfile(db, { name: '리뷰어', runner: 'fake' }, 'demo');
  cfg.addProject(db, { name: 'demo', path: repo, verify: ['sh check.sh'], merge_policy: 'approval', default_profile: '작업자', reviewer_profile: '리뷰어' }, 'demo');
  const script = {
    work: [
      { write: { 'sum.js': 'export const sum = (a, b) => a + b;\nexport const mul = (a, b) => a + b;\n' }, say: 'mul 함수를 추가했고 테스트도 통과했습니다!', sleep: 600 },
      { write: { 'sum.js': 'export const sum = (a, b) => a + b;\nexport const mul = (a, b) => a * b;\n' }, say: 'mul 구현을 고쳤습니다.', sleep: 600 },
      { write: { 'sum.js': 'export const sum = (a, b) => a + b;\n\n/** 두 수를 곱한다. */\nexport const mul = (a, b) => a * b;\n' }, say: '설명 주석을 달았습니다.', sleep: 600 },
    ],
    review: [{ verdict: 'block', blocking: ['mul에 설명 주석이 없음(요청 사항)'], advisory: ['파일 이름을 math.js로 바꾸면 좋겠음'] }, { verdict: 'pass', advisory: [] }],
  };
  const { task } = tk.createTask(db, { project: 'demo', title: 'sum.js에 곱셈 함수 mul 추가 (설명 주석 포함)', body: `mul(a, b)를 추가하고 설명 주석을 단다.\n<fake>${JSON.stringify(script)}</fake>` }, 'demo');
  console.log(`${bold('iris demo')} — 임시 폴더: ${base}\n`);
  console.log(dim('가짜 작업자가 ①틀린 구현을 내고 "통과했다"고 보고 → ②시스템 검증이 잡아냄 → ③고침 → ④독립 리뷰가 막음 → ⑤고침 → ⑥반영 승인 대기\n'));
  const engine = new Engine(db, { tickMs: 100 });
  let last = 0;
  const pump = () => {
    for (const e of listEvents(db, { after: last, limit: 500 })) {
      last = e.id;
      if (['task.status', 'verify.result', 'run.started', 'inbox.added', 'lesson.added', 'inbox.resolved'].includes(e.type)) console.log(`${dim(fmtTime(e.ts).slice(11))} ${dim(e.actor.padEnd(12))} ${e.message}`);
    }
  };
  const drain = async () => {
    const t = setInterval(pump, 100);
    await engine.drain(60_000);
    clearInterval(t);
    pump();
  };
  await drain();
  const item = tk.listInbox(db)[0];
  if (item) {
    console.log(`\n${c('35', '확인함에 올라온 요청')}: ${item.title}\n${dim(item.body.split('\n').slice(0, 12).join('\n'))}\n`);
    console.log(dim('데모에서는 사용자를 대신해 "반영 승인"을 고릅니다.\n'));
    tk.resolveInbox(db, item.id, 'approve', '데모 자동 승인', 'user:demo');
    await drain();
  }
  const d = tk.taskDetail(db, task.id);
  console.log();
  showTask(d);
  console.log(`\nmain 브랜치의 sum.js:\n${dim(readFileSync(join(repo, 'sum.js'), 'utf8'))}`);
  console.log(`이 데모 데이터를 웹 화면으로 보려면:  ${bold(`IRIS_HOME="${join(base, 'home')}" iris serve`)}`);
  await engine.stop();
  db.close();
}

const cli = (a: Args): Cli => ({ a, out: (value, human) => out(a, value, human), table, c, bold, dim, clip, actor: ACTOR });

export async function main(argv: string[]): Promise<void> {
  let a: Args;
  try {
    a = parseArgs(argv);
    const cmd = a._[0];
    if (!cmd || cmd === 'help' || a.flags.help) {
      console.log(HELP);
      return;
    }
    if (cmd === 'version' || cmd === '--version') {
      console.log(appVersion());
      return;
    }
    if (cmd === 'demo') return await demoCmd(a);
    const home = resolveHome(str(a, 'home'));
    if (cmd !== 'init' && cmd !== 'serve' && !existsSync(join(home, 'iris.db')) && home === defaultHome()) {
      console.log(`아직 데이터 홈이 없습니다(${home}). 먼저 ${bold('iris init')} 을 실행하세요. 흐름만 보려면 ${bold('iris demo')}.`);
      process.exitCode = 1;
      return;
    }
    const db = openDb(home);
    try {
      if (cmd === 'init') initCmd(db, a);
      else if (cmd === 'serve') await serveCmd(db, a);
      else if (cmd === 'status') statusCmd(db, a);
      else if (cmd === 'doctor') await doctorCmd(db, a);
      else if (cmd === 'account' || cmd === 'accounts') await accountCmd(db, a);
      else if (cmd === 'profile' || cmd === 'profiles') profileCmd(db, a);
      else if (cmd === 'model' || cmd === 'models') await modelCmd(db, a);
      else if (cmd === 'project' || cmd === 'projects') projectCmd(db, a);
      else if (cmd === 'task' || cmd === 'tasks') await taskCmd(db, a);
      else if (cmd === 'inbox') await inboxCmd(db, a);
      else if (cmd === 'yolo') yoloCmd(db, a);
      else if (cmd === 'deny') denyCmd(db, a);
      else if (cmd === 'checkpoints' || cmd === 'checkpoint') checkpointsCmd(db, a);
      else if (cmd === 'queue') queueCmd(db, a);
      else if (cmd === 'wait') await waitCmd(db, a);
      else if (cmd === 'todo' || cmd === 'todos') todoCmd(db, cli(a));
      else if (cmd === 'connect') await connectCmd(db, cli(a));
      else if (cmd === 'calendar' || cmd === 'calendars') await calendarCmd(db, cli(a));
      else if (cmd === 'chat') await chatCmd(db, { profile: str(a, 'profile'), project: str(a, 'project'), resume: str(a, 'resume'), mode: str(a, 'mode'), yolo: Boolean(a.flags.yolo), yoloActor: () => noteActor(a), message: a._.slice(1).join(' ') || undefined, images: [...(list(a, 'image') ?? []), ...(list(a, 'file') ?? [])] });
      else if (cmd === 'mcp') await mcpCmd(db, cli(a));
      else if (cmd === 'service') serviceCmd(db, cli(a));
      else if (cmd === 'backup' || cmd === 'backups') backupCmd(db, cli(a));
      else if (cmd === 'restore') await restoreCmd(db, cli(a));
      else if (cmd === 'update') await updateCmd(db, cli(a));
      else if (cmd === 'session' || cmd === 'sessions') sessionCmd(db, a);
      else if (cmd === 'lesson' || cmd === 'lessons') lessonCmd(db, cli(a));
      else if (cmd === 'skill' || cmd === 'skills') await skillCmd(db, cli(a));
      else if (cmd === 'usage') usageCmd(db, cli(a));
      else if (cmd === 'discord') discordCmd(db, cli(a));
      else if (cmd === 'mailbox') {
        // 확인함 요청을 함께 닫는 명령(trust · ack · forward)은 처리자를 noteActor로 — 에이전트 CLI 안에서는 에이전트 이름표가 붙어 사용자 몫을 닫지 못한다.
        const closes = ['trust', 'ack', 'forward'].includes(String(a._[1] ?? ''));
        await mailboxCmd(db, closes ? { ...cli(a), actor: noteActor(a) } : cli(a));
      }
      else if (cmd === 'mail' || cmd === 'email') await mailCmd(db, cli(a));
      else if (cmd === 'mcp-approve') {
        // 내부용: Claude Code가 띄우는 승인 도구 서버. 사람이 직접 실행하는 명령이 아니다.
        const sid = str(a, 'session');
        if (!sid) throw new IrisError('bad_args', 'mcp-approve --session <세션 id>');
        await serveApprove(db, sid, { input: process.stdin, write: (l) => process.stdout.write(l), approve: !a.flags['tools-only'] });
      }
      else if (cmd === 'schedule' || cmd === 'schedules') scheduleCmd(db, a);
      else if (cmd === 'webhook' || cmd === 'webhooks') webhookCmd(db, cli(a));
      else if (cmd === 'events') await eventsCmd(db, a);
      else if (cmd === 'today') {
        const v = todayView(db);
        out(a, v, () => {
          console.log(v.text);
          if (v.sent?.polished) console.log(`\n${dim(`오늘 보낸 요약(${new Date(v.sent.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })}, 도우미가 다듬음):`)}\n${v.sent.polished}`);
          else if (v.sent) console.log(dim(`\n오늘 요약은 ${new Date(v.sent.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })}에 확인함으로 보냈습니다.`));
          if (!v.settings.morning_brief) console.log(dim('\n아침 요약 알림은 꺼져 있습니다. 켜기: iris settings --morning-brief on [--morning-brief-time 08:00]'));
        });
      }
      else if (cmd === 'settings') {
        const io = str(a, 'inbox-owner');
        const su = str(a, 'searxng-url');
        const mu = str(a, 'media-url');
        // 스냅숏 설정 · 확인함 몫 · 백업 보관 개수는 사용자만 바꾼다 — 그 옵션이 있을 때만 이름표를 읽는다(에이전트 이름표면 updateSettings가 거절).
        const cp = { checkpoints: onOff(str(a, 'checkpoints'), 'checkpoints'), checkpoint_max_count: num(a, 'checkpoint-max-count'), checkpoint_max_mb: num(a, 'checkpoint-max-mb'), checkpoint_file_mb: num(a, 'checkpoint-file-mb') };
        const bk = num(a, 'backup-keep');
        // 스킬 자동 정리 설정도 사용자만(코어 updateSettings가 사용자 이름표가 아니면 거절).
        const sc = { skill_curate: onOff(str(a, 'skill-curate'), 'skill-curate'), skill_stale_days: num(a, 'skill-stale-days'), skill_archive_days: num(a, 'skill-archive-days'), skill_curate_every_days: num(a, 'skill-curate-every-days') };
        const userOnly = io !== undefined || bk !== undefined || Object.values(cp).some((v) => v !== undefined) || Object.values(sc).some((v) => v !== undefined);
        const s = updateSettings(db, { max_parallel: num(a, 'max-parallel'), verify_parallel: num(a, 'verify-parallel'), repo_parallel: num(a, 'repo-parallel'), verify_retry_max: num(a, 'verify-retry-max'), review_parse_retries: num(a, 'review-parse-retries'), verify_timeout_ask_at: num(a, 'verify-timeout-ask-at'), limit_wait_min: num(a, 'limit-wait-min'), learning: str(a, 'learning') as any, search: str(a, 'search') as any, searxng_url: su === undefined ? undefined : su === 'none' ? null : su, os_notify: str(a, 'os-notify') as any, media_url: mu === undefined ? undefined : mu === 'none' ? null : mu, calendar_sync_min: num(a, 'calendar-sync-min'), mail_sync_min: num(a, 'mail-sync-min'), mail_recent_days: num(a, 'mail-recent-days'), mail_recent_count: num(a, 'mail-recent-count'), stale_inbox_min: num(a, 'stale-inbox-min'), quiet_run_min: num(a, 'quiet-run-min'), quiet_run_repeat_min: num(a, 'quiet-run-repeat-min'), overlap_wait_max_min: num(a, 'overlap-wait-max-min'), morning_brief: onOff(str(a, 'morning-brief'), 'morning-brief'), morning_brief_time: str(a, 'morning-brief-time'), morning_brief_until: str(a, 'morning-brief-until'), morning_brief_agent: onOff(str(a, 'morning-brief-agent'), 'morning-brief-agent'), calendar_conflicts: onOff(str(a, 'calendar-conflicts'), 'calendar-conflicts'), mail_todo_suggest: onOff(str(a, 'mail-todo-suggest'), 'mail-todo-suggest'), mail_todo_agent: onOff(str(a, 'mail-todo-agent'), 'mail-todo-agent'), assistant_profile: str(a, 'assistant-profile') === undefined ? undefined : str(a, 'assistant-profile') === 'none' ? null : str(a, 'assistant-profile'), split_nudge_steps: num(a, 'split-nudge-steps'), delegate_stall_min: num(a, 'delegate-stall-min'), delegate_max_min: num(a, 'delegate-max-min'), guard_min_tasks: num(a, 'guard-min-tasks'), inbox_owner: io === undefined ? undefined : inboxOwnerPatch(getSettings(db).inbox_owner, io), backup_keep: bk, ...cp, ...sc }, userOnly ? noteActor(a) : ACTOR);
        out(a, s, () => console.log(`동시 실행 ${s.max_parallel}개 · 같은 저장소의 검증 동시 ${s.verify_parallel}개 · 같은 저장소의 작업 동시 ${s.repo_parallel ? `${s.repo_parallel}개` : '상한 없음'} · 흔들린 검증 다시 돌리기 커밋당 ${s.verify_retry_max}번 · 시간 초과뿐인 검증 실패는 ${s.verify_timeout_ask_at}번째에 물음 · 리뷰 판정 못 얻으면 ${s.review_parse_retries}번 다시 돌린 뒤 물음 · 한도 해제 시각을 모를 때 대기 ${s.limit_wait_min}분 · 회고 학습 ${s.learning} · 웹 검색 ${s.search === 'off' ? '끔' : s.searxng_url ? `검색 서버 ${s.searxng_url}` : '계정 공급자의 내장 검색(Anthropic 계정일 때만)'} · OS 알림 ${s.os_notify === 'off' ? '끔' : s.os_notify === 'inbox' ? '확인이 필요할 때만' : '확인 필요 + 끝났을 때'} · 미디어 생성 ${s.media_url ? `켬(${s.media_url})` : '끔'} · 캘린더 동기화 ${s.calendar_sync_min}분마다 · 메일 동기화 ${s.mail_sync_min}분마다(처음에는 최근 ${s.mail_recent_days}일 · ${s.mail_recent_count}통까지) · 오래 선 결정 알림 ${s.stale_inbox_min ? `${s.stale_inbox_min}분` : '끔'} · 조용한 실행 경고 ${s.quiet_run_min ? `${s.quiet_run_min}분(다시 열기 간격 ${s.quiet_run_repeat_min}분)` : '끔'} · 고칠 영역 기다림 상한 ${s.overlap_wait_max_min ? `${s.overlap_wait_max_min}분` : '없음'} · 아침 요약 ${s.morning_brief ? `${s.morning_brief_time}(늦으면 ${s.morning_brief_until}까지)${s.morning_brief_agent ? ' · 도우미가 다듬음' : ''}` : '끔'} · 일정 충돌 알림 ${s.calendar_conflicts ? '켬' : '끔'} · 메일 할 일 제안 ${s.mail_todo_suggest ? (s.mail_todo_agent ? '켬(도우미 판단)' : '켬(규칙)') : '끔'} · 도우미 프로필 ${s.assistant_profile ?? '없음'} · 나누기 알림 ${s.split_nudge_steps ? `${s.split_nudge_steps}걸음` : '끔'} · 하위 에이전트 진전 없음 ${s.delegate_stall_min ? `${s.delegate_stall_min}분` : '끔'} · 시간 상한 ${s.delegate_max_min ? `${s.delegate_max_min}분` : '끔'} · 가드 후보는 ${s.guard_min_tasks}개 작업 · 대화부터 · 확인함 몫 덮어쓰기 ${Object.entries(s.inbox_owner).map(([k, v]) => `${k}=${v}`).join(',') || '없음(기본 표대로)'} · ${checkpointSettingsLine(db)} · 백업 보관 ${s.backup_keep}개 · 스킬 자동 정리 ${s.skill_curate ? `켬(묵힘 ${s.skill_stale_days}일 · 보관 ${s.skill_archive_days}일 · ${s.skill_curate_every_days}일마다)` : '끔'}`));
      } else throw new IrisError('bad_args', `모르는 명령: ${cmd}. iris help 를 보세요.`);
    } finally {
      try {
        db.close();
      } catch {}
    }
  } catch (e) {
    if (e instanceof IrisError) {
      if (argv.includes('--json')) console.log(JSON.stringify({ error: { code: e.code, message: e.message } }));
      else console.error(`${c('31', '오류')}: ${e.message}`);
      process.exitCode = 1;
      return;
    }
    throw e;
  }
}
