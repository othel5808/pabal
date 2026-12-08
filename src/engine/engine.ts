// 엔진: 큐에서 작업을 꺼내 작업 → 검증 → 리뷰 → 반영 단계를 돌린다.
// 진행은 대화 턴이 아니라 저장된 단계(체크포인트)에 묶인다(X7). 완료는 시스템이 모은 증거로만 판정한다(X6).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readSync, readFileSync, closeSync, fstatSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Db, Row } from '../core/db.ts';
import { IrisError, matchAny, now, tail, fmtTime, parseJson } from '../core/util.ts';
import { emit } from '../core/events.ts';
import { checkYoloExpiry, takeYoloEvents, yoloNotice } from '../core/yolo.ts';
import { getProject, inflateProfile, setAccountState } from '../core/config.ts';
import { busyFor } from '../agent/inflight.ts';
import { pickAccount, recordMove, markLimited, markAuthBlocked, clearProbes, probeAnswered, isProbing, waitText, type Route } from '../core/routing.ts';
import {
  getTask, transition, REVIEW_DECISION_TITLE, setTaskFields, startRun, finishRun, noteRunProgress, addEvidence, openBlockingFindings, askUser, addInbox, recentAdvisories, inflateInbox,
  type Stage, type TaskStatus, type InboxOption,
} from '../core/tasks.ts';
import { needsSupervision, saveAdvice, applySupervisorAdvice, parseAdvice, checkStaleInbox, staleLine, yoloSuperviseBrief } from '../core/supervise.ts';
import { notifiesNow, ownerCountLine, type InboxOwner } from '../core/inbox-owner.ts';
import { fireDueSchedules } from '../core/schedules.ts';
import { limitAccountIds, longRunNote, recordRateLimits } from '../core/usage.ts';
import { getSettings, readEngineLock, writeEngineLock, appVersion, LOCK_STALE_MS, DEFAULT_VERIFY_TIMEOUT_ASK_AT } from '../core/settings.ts';
import { isQueuePaused, markPausedQueued } from '../core/queue-pause.ts';
import { taskStartBlock, takeRunHints, PAUSE_RESUME_NOTE } from '../core/task-pause.ts';
import { limitConfig, limitWait, limitReason, type LimitConfig, type LimitHolder } from '../core/parallel-limit.ts';
import { overlapContext, overlapWait as overlapCheck, overlapReason, noteClaimed, refreshOverlapTask, changedFilesFlags, outsideTouchesNote, outsideTouchesText, overlapPassNotice, overlapPassWhyText, type OverlapContext, type OverlapPass } from '../core/overlap.ts';
import { bumpAttemptKind, attemptKindsText, type AttemptKind } from '../core/attempt-kinds.ts';
import { newId } from '../core/util.ts';
import { sh, pidAlive, type ExecResult as ShResult } from './exec.ts';
import * as g from './git.ts';
import { ensureShims, workerEnv } from './guard.ts';
import { countFullTests, repeatTestNote } from './fulltest.ts';
import { noteSkillsUsed, skillReadsFromLog } from '../core/skill-records.ts';
import { curate, lastCurateRun, CURATOR_ACTOR, DAY_MS } from '../core/skill-curator.ts';
import { notify } from './notify.ts';
import { askBody, askNotice } from './ask-body.ts';
import { buildWorkPrompt, buildReviewPrompt, buildSupervisePrompt, parseVerdict } from './prompt.ts';
import { loadRules, rulesSection, rulesSummary, droppedNote, readFromBase, commonSection, commonCutNote } from './rules.ts';
import { orderState, loadBrief, peekBriefTouches, spawnChain, splitOutcome, splitBriefs } from '../core/order.ts';
import { sandboxRequirement, writeProfile } from './sandbox.ts';
import type { Runner, RunRequest, RunResult } from './runners/types.ts';
import { claudeRunner } from './runners/claude.ts';
import { codexRunner } from './runners/codex.ts';
import { agyRunner } from './runners/agy.ts';
import { shellRunner } from './runners/shell.ts';
import { fakeRunner } from './runners/fake.ts';
import { nativeRunner } from './runners/native.ts';
import { SessionRunner, routedCall } from '../agent/runner.ts';
import { reflectSession } from '../agent/loop.ts';
import { recoverProcs, stopProcs } from '../agent/procs.ts';
import { RUN_MARK, sweepMarks, sweepMarksSync, leftoverMessage } from './leftover.ts';
import { addJournal, hasSignal, judgeTaskEnd, learnFromReview, noteRecurrence, recordTaskUses, selectTaskLessons, type Signals } from '../core/learning.ts';
import { getSession } from '../core/sessions.ts';
import { parseTestFailures, isTimeoutFailure, isTimeoutOnlyFailure, failureHeadline, recordFlaky, FLAKY_NAMES_MAX, type TestFailure } from '../core/flaky.ts';
import { userDecisions, decisionsSection, agentNoteDecisions, agentNoteSection } from '../core/decisions.ts';
import { promptInputPath, removePromptInput, writePromptRecord } from './promptlog.ts';
import { quietRunTick, endQuietRun, type QuietRun } from '../core/quiet-run.ts';

export interface EngineOptions {
  tickMs?: number;
  runners?: Record<string, Runner>;
}

const OPT_CANCEL: InboxOption = { id: 'cancel', label: '작업 취소', effect: '작업을 취소하고 작업 폴더와 브랜치를 지웁니다.' };
/** 검토자가 "사람이 정할 일"로 표시한 막는 결함의 머리. */
export const DECISION_MARK = '[정해야 함]';
const OPT_REWORK: InboxOption = { id: 'rework', label: '다시 작업', effect: '작업자에게 다시 맡깁니다.' };
/**
 * 같은 커밋에서 시간 초과로만 떨어진 검증이 이 횟수째가 되면 검증만 다시 하지 않고 확인 요청(verify_timeout)을 만든다 — 그 기본값.
 * 실제 값은 전역 설정 verify_timeout_ask_at이고 검증 단계가 돌 때 읽는다. 값 2는 지시서를 쓴 에이전트가 정한 값이다(사용자 결정 아님).
 */
export const VERIFY_TIMEOUT_ASK_AT = DEFAULT_VERIFY_TIMEOUT_ASK_AT;

/** 커밋별 다시 돌리기 횟수 표(flags.verify_retries)에 남기는 커밋 수 — 가장 최근에 쓴 것부터. 값은 지시서를 쓴 에이전트가 정한 값이다(사용자 결정 아님). */
export const VERIFY_RETRY_KEEP = 20;

/** 커밋 → 다시 돌린 횟수 표. 옛 모양(verify_retry_sha [+ verify_retry_count])도 같은 뜻으로 읽어 합친다 — count가 없으면 그 커밋에서 한 번. */
function verifyRetryTable(flags: Row): Record<string, number> {
  const table: Record<string, number> = {};
  if (flags.verify_retry_sha) {
    const c = flags.verify_retry_count;
    table[String(flags.verify_retry_sha)] = c === undefined || c === null ? 1 : Number(c) || 0;
  }
  for (const [k, v] of Object.entries<unknown>(flags.verify_retries ?? {})) {
    delete table[k];
    table[k] = Number(v) || 0;
  }
  return table;
}

/** 이 커밋(key)에서 흔들린 검증을 다시 돌린 횟수. 다른 커밋을 거쳐 이 커밋으로 돌아와도 쓴 횟수가 남아 있다. */
export function verifyRetriesUsed(flags: Row, key: string): number {
  return verifyRetryTable(flags)[key] ?? 0;
}

/** 이 커밋의 횟수를 하나 올린 flags 조각. 옛 칸은 표로 옮기고 지운다. 표는 최근 VERIFY_RETRY_KEEP개 커밋만 남긴다. */
export function bumpVerifyRetry(flags: Row, key: string): Row {
  const table = verifyRetryTable(flags);
  const used = (table[key] ?? 0) + 1;
  delete table[key];
  table[key] = used;
  const keys = Object.keys(table);
  for (const k of keys.slice(0, Math.max(0, keys.length - VERIFY_RETRY_KEEP))) delete table[k];
  return { verify_retries: table, verify_retry_sha: null, verify_retry_count: null };
}
/**
 * 작업 실행을 시작할 때 세움 · 작업자 바꿈 표시(src/core/task-pause.ts — flags.pause_resumed · flags.worker_changed)를 어떻게 쓸지(순수 함수).
 * fresh: 앞 대화를 잇지 않는다(작업자가 바뀜). continues: 앞 대화를 잇는다 — 같은 작업자의 native 실행만(작업마다 세션 하나를 이어 씀).
 * note: 못 잇는 새 실행의 지시 맨 앞에 붙일 사정 글 — 도는 실행을 끊고 세웠다 이어 갔거나, 작업자가 바뀌었는데 앞서 돈 작업 실행이 있으면.
 * marked: 지울 표시가 있는가.
 */
export function runHints(task: Row, profile: Row, ranBefore: boolean): { fresh: boolean; continues: boolean; note: string | null; marked: boolean } {
  const resumed = task.flags?.pause_resumed === true;
  const fresh = task.flags?.worker_changed === true;
  const continues = profile.runner === 'native' && !fresh;
  const note = !continues && (resumed || (fresh && ranBefore)) ? PAUSE_RESUME_NOTE : null;
  return { fresh, continues, note, marked: resumed || fresh };
}

/** 스킬 자동 정리 주기의 기준 시각(돈 적이 없을 때 처음 켜진 것을 본 때)을 두는 meta 열쇠. */
const CURATE_SINCE_KEY = 'skill_curate_since';
/** 주기 정리가 실패하면 다시 해 볼 때까지 기다리는 시간. */
const CURATE_RETRY_MS = 3_600_000;

/**
 * 스킬 자동 정리의 주기 실행 판정(순수 함수 — 시각은 인자로).
 * off: 꺼짐 · anchor: 돈 적도 기준 시각도 없음(기준 시각만 남기고 주기 하나를 기다린다) · wait: 마지막으로 돈 때(없으면 기준 시각)부터 주기가 안 지남 ·
 * busy: 돌 때지만 돌고 있는 실행이 있어 미룸 · run: 돈다.
 */
export function curateTickDecision(o: { enabled: boolean; lastAt: number | null; since: number | null; everyDays: number; busy: boolean; at: number }): 'off' | 'anchor' | 'wait' | 'busy' | 'run' {
  if (!o.enabled) return 'off';
  const from = o.lastAt ?? o.since;
  if (from === null) return 'anchor';
  if (o.at - from < o.everyDays * DAY_MS) return 'wait';
  return o.busy ? 'busy' : 'run';
}

// 선택지 설명 끝의 메모 안내("메모는 작업자에게 결정으로 전달됩니다" / "메모는 기록에만 남습니다")는 askUser가 처리 코드와 같은 판단으로 붙인다.


export class Engine {
  db: Db;
  home: string;
  owner = `${process.pid}:${randomBytes(4).toString('hex')}`;
  active = new Map<string, AbortController>();
  /**
   * 작업 id → 이 실행을 집을 때의 세움 횟수(tasks.pause_seq, src/core/task-pause.ts). active와 같이 들고 같이 뺀다.
   * 세우거나 작업자를 바꾸면 값이 늘어난다 — 틱 사이에 세웠다 바로 이어 가 상태가 다시 대기열이어도 값이 달라 이 실행을 끊는다(cutOff).
   */
  private runSeq = new Map<string, number>();
  private promises = new Set<Promise<void>>();
  /** 계정 → 시험 실행이 응답 없이 작업 탓으로 실패한 작업. 그 작업은 다른 작업이 먼저 시험할 때까지 기다린다. */
  private probeYield = new Map<string, string>();
  private runners: Record<string, Runner>;
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private stopping = false;
  private started = 0;
  private tickMs: number;
  private chains = new Map<string, Promise<unknown>>();
  /** 확인 요청 id → 돌고 있는 감독 실행. 작업 슬롯(max_parallel)과 따로 센다 — 작업이 선 동안에만 도는 짧은 읽기 전용 실행이다. */
  private supervising = new Map<string, AbortController>();
  /** 감독 실행이 돌고 있는 작업 id → 그 수. 감독은 작업 폴더에서 돌고 끝나며 폴더를 감독 전으로 되돌리므로, 그동안 같은 작업의 작업자를 시작하지 않는다(claim). */
  private supervisedTasks = new Map<string, number>();
  /** 주기 스킬 정리가 마지막으로 실패한 때(메모리 — 실패한 정리를 틱마다 되풀이하지 않게). */
  private curateFailedAt: number | null = null;
  /** 돌고 있는 검증 명령(표식 → 조용함 감시 항목). 검증 명령은 runs에 적히지 않으므로 메모리에만 든다 — 엔진이 다시 켜지면 명령도 끊기므로 사라져도 된다(src/core/quiet-run.ts). */
  private verifyRuns = new Map<string, QuietRun>();
  /** 대화 세션의 턴을 돌리는 실행기. 큐 작업과 같은 엔진 틱에서 움직인다. */
  sessions: SessionRunner;

  constructor(db: Db, opts: EngineOptions = {}) {
    this.db = db;
    this.home = db.home;
    this.tickMs = opts.tickMs ?? 1000;
    this.runners = { native: nativeRunner(db), claude: claudeRunner, codex: codexRunner, agy: agyRunner, shell: shellRunner, fake: fakeRunner, ...(opts.runners ?? {}) };
    this.sessions = new SessionRunner(db, { owner: this.owner });
  }

  // ───────────────────────── 수명 ─────────────────────────

  /** 엔진은 데이터 홈마다 하나만 돈다. 여러 디스패처가 같은 큐를 집으면 중복 실행이 난다. */
  start(): void {
    this.db.tx(() => {
      const lock = readEngineLock(this.db);
      if (lock && lock.owner !== this.owner && now() - lock.heartbeat < LOCK_STALE_MS && pidAlive(lock.pid))
        throw new IrisError('engine_running', `이미 다른 엔진이 돌고 있습니다(pid ${lock.pid}). 하나만 실행하세요.`, 409);
      this.started = now();
      this.heartbeat();
    });
    ensureShims(this.home);
    this.recover();
    this.sessions.recover();
    recoverProcs(this.db);
    emit(this.db, { type: 'engine.started', actor: 'engine', message: `엔진 시작 (pid ${process.pid}, 버전 ${appVersion()})`, data: {} });
    this.stopping = false;
    const loop = async () => {
      await this.tick();
      if (!this.stopping) this.timer = setTimeout(loop, this.tickMs);
    };
    this.timer = setTimeout(loop, 0);
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    for (const ac of this.active.values()) ac.abort();
    for (const ac of this.supervising.values()) ac.abort();
    await Promise.allSettled([...this.promises]);
    await this.sessions.stop();
    stopProcs(this.db, null);
    const lock = readEngineLock(this.db);
    if (lock?.owner === this.owner) writeEngineLock(this.db, null);
    emit(this.db, { type: 'engine.stopped', actor: 'engine', message: '엔진 종료', data: {} });
  }

  /** 큐가 빌 때까지 기다린다(시험·일회 실행용). */
  async drain(timeoutMs = 60_000): Promise<void> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      await this.tick();
      if (!this.busy() && this.active.size === 0 && this.supervising.size === 0 && this.sessions.idle()) return;
      if (Date.now() > end) throw new Error('drain 시간 초과');
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  /**
   * 엔진이 할 일이 남았는가: 실행 중 · 잡을 수 있는 대기열 작업 · 이어 올릴 묶음.
   * 앞 작업을 기다리는 대기열 작업은 세지 않는다(앞 작업이 결정 대기면 언제 풀릴지 모른다). 앞 작업이 취소된 것은 확인함에 물어야 하니 센다.
   */
  private busy(): boolean {
    if (this.db.get("SELECT 1 FROM tasks WHERE status = 'running' OR (status = 'done' AND chain_state = 'pending') LIMIT 1")) return true;
    // 큐가 멈춰 있으면 대기열 작업은 잡지 않으므로 할 일로 치지 않는다(drain이 멈춘 큐에서 끝나도록).
    if (isQueuePaused(this.db)) return false;
    // 세워 둔 작업(src/core/task-pause.ts)은 이어 가기 전까지 잡지 않으므로 할 일로 치지 않는다.
    for (const r of this.db.all("SELECT id FROM tasks WHERE status = 'queued' AND pause IS NULL")) {
      const st = orderState(this.db, r.id);
      if (!st.blocked || st.cancelled.length) return true;
    }
    return false;
  }

  private heartbeat(): void {
    writeEngineLock(this.db, { owner: this.owner, pid: process.pid, heartbeat: now(), started_at: this.started, version: appVersion(), active: [...this.active.keys()] });
  }

  /** 재시작 복구: 끊긴 실행은 "중단됨"으로 적고, 작업은 같은 단계부터 다시 큐에 넣는다(H-14). */
  private recover(): void {
    const dead = this.db.all("SELECT r.*, t.project_id FROM runs r LEFT JOIN tasks t ON t.id = r.task_id WHERE r.status = 'running'");
    for (const run of dead) {
      if (run.pid && run.pid !== process.pid && pidAlive(run.pid) && sameProcess(run.pid, run.started_at)) {
        try {
          process.kill(-run.pid, 'SIGTERM');
        } catch {}
      }
    }
    // 끊긴 실행이 남긴 프로세스(새 세션으로 떠서 묶음 신호가 닿지 않은 것)를 그 실행들의 표식으로 쓸어 낸 **뒤에** "끊김"으로 적는다.
    // 그 사이 엔진이 또 죽어도 실행은 "돌던 중"으로 남아 다음 시작에서 다시 쓸어 낸다.
    if (dead.length) {
      const found = sweepMarksSync(dead.map((r) => r.id));
      for (const r of dead) {
        const procs = found.get(r.id);
        if (procs?.length) emit(this.db, { type: 'run.leftover', actor: 'engine', task_id: r.task_id ?? null, project_id: r.project_id ?? null, message: leftoverMessage(procs, '엔진 재시작: 끊긴 실행이 남긴'), data: { run_id: r.id, mark: r.id, procs } });
      }
    }
    for (const run of dead) {
      // 강제로 꺼진 실행이 남긴 원문 지시문(shell 실행기의 입력 파일)을 지운다. 가린 기록(.prompt.txt)은 둔다.
      if (run.log_path) removePromptInput(run.log_path);
      finishRun(this.db, run.id, { status: 'interrupted', summary: '엔진이 꺼지면서 끊김. 결과를 알 수 없음' });
    }
    for (const t of this.db.all("SELECT id, stage FROM tasks WHERE status = 'running'")) {
      transition(this.db, t.id, { status: 'queued', reason: `엔진 재시작: ${t.stage} 단계가 끊겨 같은 단계부터 다시 실행`, actor: 'engine' });
    }
  }

  // ───────────────────────── 틱 ─────────────────────────

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const lock = readEngineLock(this.db);
      if (lock && lock.owner !== this.owner && this.started) {
        // 다른 엔진이 잠금을 가져갔다. 겹쳐 돌지 않도록 멈춘다.
        this.stopping = true;
        for (const ac of this.active.values()) ac.abort();
        return;
      }
      if (!this.started) this.started = now();
      this.heartbeat();

      // 밖에서(CLI·웹) 취소 · 세운 작업의 프로세스를 멈춘다. DB가 정본이다.
      // 상태만 보지 않는다 — 틱 사이에 세웠다 바로 이어 가면 상태가 다시 대기열이라도 세움 횟수가 집을 때와 달라 끊는다(cutOff).
      for (const [id, ac] of this.active) if (this.cutOff(id)) ac.abort();
      // 감독이 보던 요청이 그 사이 처리됐으면(사용자가 먼저 고름 · 작업 취소) 감독 실행을 멈춘다.
      for (const [id, ac] of this.supervising) {
        if (this.db.get<{ status: string }>('SELECT status FROM inbox WHERE id = ?', id)?.status !== 'pending') ac.abort();
      }
      this.cleanupWorkspaces();
      this.releaseAccounts();
      this.releaseWaiting();
      fireDueSchedules(this.db);
      this.spawnChains();
      this.superviseTick();
      this.staleTick();
      this.quietTick();
      this.yoloTick();
      this.curateTick();

      let slots = getSettings(this.db).max_parallel - this.active.size;
      // 큐 멈춤(src/core/queue-pause.ts): 새 단계를 시작하지 않는다. 돌고 있는 실행은 그대로 끝까지 가고, 대화 턴(아래)은 그대로 돈다.
      const paused = isQueuePaused(this.db);
      if (paused) markPausedQueued(this.db);
      if (!this.stopping) {
        // 프로젝트 · 저장소 동시 수(src/core/parallel-limit.ts): 상한에 닿은 작업은 건너뛰고 다음 작업을 본다(대기열 순서는 그대로). 상한이 없으면 null — 지금과 같다.
        const limits = slots > 0 && !paused ? limitConfig(this.db, getSettings(this.db).repo_parallel) : null;
        const holders = limits ? this.activeHolders() : [];
        // 겹침 대기(src/core/overlap.ts)에 쓰는 것은 이 틱에서 처음 필요할 때 한 번 읽고, 집은 작업은 그 위에 고쳐 둔다.
        let overlap: OverlapContext | null = null;
        const overlapCtx = () => (overlap ??= overlapContext(this.db));
        // 세워 둔 작업(src/core/task-pause.ts)은 고르지 않는다. 같은 작업의 앞 실행이 아직 물러나지 않았으면(active) 다시 집지 않는다 — 앞 실행이 빠진 다음 틱에 새 실행이 시작된다.
        for (const row of this.db.all("SELECT id, project_id FROM tasks WHERE status = 'queued' AND pause IS NULL ORDER BY priority DESC, created_at ASC")) {
          if (this.active.has(row.id)) continue;
          // 실행 슬롯이 다 찼거나(이 틱에서 찬 것도) 큐가 멈췄으면 시작하지 않고 영역 기다림이 시작된 때만 적어 둔다 — 자리가 난 뒤에 이미 기다린 시간이 상한에 들게.
          if (slots <= 0 || paused) {
            this.overlapProbe(row.id, overlapCtx(), !paused);
            continue;
          }
          const ready = this.readyToStart(row.id);
          if (!ready) continue;
          // 겹침 대기는 앞 작업 대기(readyToStart — 아직 읽지 않은 지시서의 touches: 줄은 여기서 임시로 읽는다) 다음, 검증 차례 · 동시 수 앞이다:
          // 차례 · 자리가 나도 시작하면 안 되는 대기라 그것부터 보고, 겹침으로 기다리는 검증 작업은 다른 작업의 검증 차례를 막지 않는다(verifyWait).
          let ov = this.overlapWait(row.id, overlapCtx(), false, ready.peekTouches);
          if (ov.wait) continue;
          if (this.verifyWait(row.id)) continue;
          if (limits && this.parallelWait(row as LimitHolder, limits, holders)) continue;
          // 지시문 파일(--brief)의 본문 · 영역은 실제로 시작하기 직전에 그때의 최신 지시서로 확정한다(기다리는 사이 고친 것도 들게).
          if (ready.brief) {
            const before = JSON.stringify(ready.peekTouches ?? null);
            if (!this.loadBriefOrAsk(row.id)) continue;
            const after = getTask(this.db, row.id).flags;
            // 임시로 읽은 영역과 확정한 영역이 다르면(그 사이 지시서가 바뀜) 확정한 것으로 다시 따진다.
            if (JSON.stringify(after.touches_from === 'brief' ? after.touches : null) !== before) {
              ov = this.overlapWait(row.id, overlapCtx());
              if (ov.wait) continue;
            }
          }
          const seq = this.claim(row.id, ov.passed);
          if (seq === null) continue;
          if (overlap) noteClaimed(overlap, row.id);
          if (limits) holders.push({ id: row.id, project_id: row.project_id });
          slots--;
          const ac = new AbortController();
          this.active.set(row.id, ac);
          this.runSeq.set(row.id, seq);
          const p = this.process(row.id, ac).finally(() => {
            this.active.delete(row.id);
            this.runSeq.delete(row.id);
            this.promises.delete(p);
          });
          this.promises.add(p);
        }
      }
      // 대화 턴은 큐 작업을 집은 뒤에 돌린다. 집힌 작업은 이 자리까지 실행(runs)을 기록해 두므로, 시험 상태 계정에 턴이 같이 나가지 않는다(H-11).
      if (!this.stopping) this.sessions.tick();
    } finally {
      this.ticking = false;
    }
  }

  /** 반영된 작업의 지시문을 이어 올린다(--then-briefs). DB의 chain_state로 이어지므로 엔진이 다시 켜져도 빠지지 않는다. */
  private spawnChains(): void {
    for (const p of this.db.all("SELECT id FROM tasks WHERE status = 'done' AND chain_state = 'pending' ORDER BY finished_at")) {
      try {
        spawnChain(this.db, p.id);
      } catch (e) {
        // 이어 올리다 실패하면(예: 이어 올릴 프로젝트가 지워짐) 확인함에 묻고 넘어간다 — 다음 틱마다 되풀이하지 않게 상태를 바꾼다.
        this.db.run("UPDATE tasks SET chain_state = 'empty' WHERE id = ?", p.id);
        const t = getTask(this.db, p.id);
        const options: InboxOption[] = [{ id: 'rescan', label: '다시 찾기', effect: '기준 브랜치에서 다시 찾아 맞는 지시문을 작업으로 올립니다.' }, { id: 'skip', label: '넘어가기', effect: '이어 올릴 작업 없이 묶음을 끝난 것으로 둡니다.' }];
        addInbox(this.db, {
          kind: 'chain_empty', task_id: t.id, project_id: t.project_id, dedupe_key: `chain_empty:${t.id}`, title: `지시문을 이어 올리지 못함 — ${t.title}`,
          body: askBody({
            ask: '지시문을 다시 찾을지 넘어갈지 정해 주세요',
            before: `작업 "${t.title}"(${t.id})이 반영되어, 그 작업이 만든 지시문을 다음 작업으로 이어 올리려 했습니다.`,
            problem: '이어 올리다 오류가 나 올리지 못했습니다(오류 원문은 아래). 원인을 고친 뒤 "다시 찾기"를 고르세요.',
            detail: (e as Error).message,
          }, options),
          options,
        }, 'engine');
      }
    }
  }

  /**
   * 대기열 작업을 지금 잡아도 되는가. 앞 작업이 반영되지 않았으면 기다린다(상태는 대기열 그대로).
   * 앞 작업이 취소됐으면 저절로 시작하지도 취소하지도 않고 확인함에 묻는다.
   * 아직 읽지 않은 지시문 파일(--brief)은 영역만 임시로 읽어 돌려준다(brief: true) — 본문은 실제로 시작하기 직전에 확정한다.
   */
  private readyToStart(id: string): false | { brief: boolean; peekTouches?: string[] } {
    const st = orderState(this.db, id);
    if (st.cancelled.length) {
      const t = getTask(this.db, id);
      const project = getProject(this.db, t.project_id)!;
      const options: InboxOption[] = [
        { id: 'start', label: '그래도 시작', effect: '취소된 앞 작업은 기다리지 않고 이 작업을 대기열에 올립니다. 다른 앞 작업이 남아 있으면 그것은 계속 기다립니다.' },
        { id: 'cancel', label: '이 작업도 취소', effect: '이 작업도 취소합니다.' },
      ];
      const body = askBody({
        ask: '앞 작업이 취소됐는데 이 작업을 그래도 시작할지 정해 주세요',
        before: '이 작업은 앞 작업이 반영되기를 기다리며 대기열에 있었습니다.',
        problem: '기다리던 앞 작업이 취소됐습니다(아래 목록). 저절로 시작하지도 취소하지도 않고 묻습니다.',
        detail: st.cancelled.map((d) => `- ${d.note}: ${d.title ?? ''} (${d.id})`).join('\n'),
      }, options);
      askUser(this.db, t, {
        kind: 'after_cancelled', title: `앞 작업이 취소됨 — ${t.title}`, reason: `앞 작업 ${st.cancelled.map((d) => d.id).join(', ')}이(가) 취소되어 시작 전 확인 대기`,
        body, options,
      });
      this.notifyAsk(project, t, 'after_cancelled', `앞 작업이 취소됨 — ${t.title}`, askNotice(project, t, body, '앞 작업이 취소됨'));
      return false;
    }
    if (st.blocked) return false;
    const t = getTask(this.db, id);
    if (t.stage === 'work' && t.brief_path && !t.flags.brief_sha) {
      // 여기서는 영역(touches: 줄)만 임시로 읽는다 — 본문은 시작 직전(loadBriefOrAsk)에 확정한다. 못 읽으면 지금 확인함에 묻는다.
      const peek = peekBriefTouches(this.db, id);
      if (peek.ok) return { brief: true, peekTouches: peek.touches ?? undefined };
      return this.loadBriefOrAsk(id) ? { brief: false } : false;
    }
    return { brief: false };
  }

  /** 지시문 파일(--brief)을 본문으로 확정한다(loadBrief). 못 읽으면 확인함에 묻고 false. */
  private loadBriefOrAsk(id: string): boolean {
    const r = loadBrief(this.db, id);
    if (!r.ok) {
      const t = getTask(this.db, id);
      const project = getProject(this.db, t.project_id)!;
      const options: InboxOption[] = [{ id: 'retry', label: '다시 읽기', effect: '기준 브랜치에서 지시문 파일을 다시 읽어 시작합니다.' }, { id: 'cancel', label: '작업 취소', effect: '작업을 취소합니다.' }];
      const body = askBody({
        ask: '지시문 파일을 다시 읽을지 작업을 취소할지 정해 주세요',
        before: `이 작업의 본문은 기준 브랜치의 ${t.brief_path}에서 읽습니다. 시작하려고 그 파일을 읽었습니다.`,
        problem: '파일을 읽지 못해 시작하지 않았습니다(까닭은 아래). 파일을 기준 브랜치에 넣은 뒤 "다시 읽기"를 고르세요.',
        detail: r.reason,
      }, options);
      askUser(this.db, t, {
        kind: 'brief_missing', title: `지시문 파일을 읽지 못함 — ${t.title}`, reason: `지시문 ${t.brief_path}를 읽지 못해 시작하지 않음: ${r.reason}`,
        body, options,
      });
      this.notifyAsk(project, t, 'brief_missing', `지시문 파일을 읽지 못함 — ${t.title}`, askNotice(project, t, body, '지시문 파일을 읽지 못함'));
      return false;
    }
    return true;
  }

  /** 대기열 작업을 실행 중으로 선점한다. 잡았으면 그때의 세움 횟수(pause_seq), 못 잡았으면 null. */
  private claim(id: string, passed: OverlapPass[] = []): number | null {
    // 감독이 아직 이 작업의 폴더에서 돌고 있으면(사용자가 먼저 골라 취소 중이어도) 끝나 정리될 때까지 기다린다 — 정리가 새 작업자의 변경을 지우지 않게.
    if (this.supervisedTasks.has(id)) return null;
    // 큐 멈춤 · 작업 세움 확인과 선점을 한 쓰기 트랜잭션에서 한다 — 틱이 "돎"을 읽은 뒤 다른 프로세스의 iris queue pause · task pause가 끝나도 새 단계를 시작하지 않는다.
    return this.db.tx(() => {
      if (taskStartBlock(this.db, id)) return null;
      const t = getTask(this.db, id);
      if (!transition(this.db, id, { status: 'running', reason: `${STAGE_LABEL[t.stage as Stage]} 단계 시작`, actor: 'engine', from: ['queued'] })) return null;
      // 겹침 넘김은 실제로 시작할 때 확정한다(src/core/overlap.ts — 작업 단계를 처음 시작할 때만 생긴다).
      if (t.stage === 'work') this.commitOverlapPass(id, passed);
      return Number(t.pause_seq ?? 0);
    });
  }

  /**
   * 이 엔진이 돌리는 작업의 실행이 더는 이어 가면 안 되는가: 상태가 실행 중이 아니거나(취소 · 세움 · 확인함에서 다시 시도), 세움 횟수가 집을 때와 다르다(세웠다 바로 이어 감 · 작업자 바꿈).
   * 끊긴 실행은 결과 · 상태 옮김 · 다음 단계 · 리뷰 회차 · 시도 횟수를 쓰지 않고 물러난다. 이 엔진이 집지 않은 작업이면 상태만 본다.
   */
  private cutOff(id: string): boolean {
    const row = this.db.get<{ status: string; pause_seq: number }>('SELECT status, pause_seq FROM tasks WHERE id = ?', id);
    if (!row || row.status !== 'running') return true;
    const seq = this.runSeq.get(id);
    return seq !== undefined && Number(row.pause_seq ?? 0) !== seq;
  }

  /** 한도 해제 시각이 지난 계정은 "시험" 상태가 된다. 시험 호출은 한 번에 하나만 나간다(H-11). */
  private releaseAccounts(): void {
    for (const s of this.db.all("SELECT * FROM account_states WHERE status = 'limited' AND release_at IS NOT NULL AND release_at <= ?", now())) {
      setAccountState(this.db, s.account_id, s.model, { status: 'probe', reason: `해제 시각(${fmtTime(s.release_at)})이 지나 시험 호출 1건을 허용. 이전 사유: ${s.reason}`, evidence: s.evidence }, 'engine');
    }
  }

  private releaseWaiting(): void {
    const probed = new Set<string>();
    // 시험을 넘긴 작업은 다른 작업이 먼저 시험하게 맨 뒤로 미룬다. 다른 작업이 그 계정을 쓰지 않으면 그대로 다시 시험한다.
    const yielded = new Set(this.probeYield.values());
    const later: Row[] = [];
    // 세워 둔 계정 대기 작업은 깨우지 않는다(시험 호출 자리를 차지하지 않게). 이어 가면 다음 틱부터 깨운다.
    for (const t of this.db.all("SELECT * FROM tasks WHERE status = 'waiting' AND pause IS NULL ORDER BY priority DESC, created_at ASC")) {
      if (yielded.has(t.id)) later.push(t);
      else this.wake(t, probed);
    }
    for (const t of later) this.wake(t, probed);
  }

  private wake(t: Row, probed: Set<string>): void {
    const profileId = t.stage === 'review' ? this.db.get('SELECT reviewer_profile_id AS id FROM projects WHERE id = ?', t.project_id)?.id : t.profile_id;
    const profile = profileId ? this.profile(profileId) : null;
    if (!profile) {
      transition(this.db, t.id, { status: 'queued', reason: '프로필 구성이 바뀌어 다시 확인', actor: 'engine', from: ['waiting'] });
      return;
    }
    const route = this.route(profile, t.model ?? profile.model, probed);
    if ('wait' in route) {
      if (route.wait.until !== t.wait_until) setTaskFields(this.db, t.id, { wait_until: route.wait.until });
      return;
    }
    if (route.account) {
      probed.add(route.account.id);
      if (this.probeYield.get(route.account.id) === t.id) this.probeYield.delete(route.account.id);
    }
    transition(this.db, t.id, { status: 'queued', reason: `계정 ${route.account?.name ?? '기본 로그인'} 사용 가능 → 이어서 실행`, actor: 'engine', from: ['waiting'] });
  }

  private cleanupWorkspaces(): void {
    for (const t of this.db.all("SELECT t.id, t.project_id, t.worktree, t.branch, t.status, t.merged_sha, t.pause_seq, t.flags, p.path, p.merge_policy FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.status IN ('done','cancelled') AND t.worktree IS NOT NULL")) {
      if (this.active.has(t.id)) continue;
      // 세우거나 작업자를 바꾼 적 있는 작업(src/core/task-pause.ts — pause_seq > 0)이 끝났는데 작업 폴더에 무엇이든(커밋 안 한 변경 · 비추적 · 무시 대상) 남아 있으면 지우지 않는다.
      // 세워 끊긴 실행 · 세운 동안 생긴 파일은 반영(커밋된 것만)에 실리지 않으므로, 지우면 세우기 · 이어 가기가 파일을 지운 것이 된다(사용자 결정 "정리기능 빼줘").
      // 취소는 사용자가 버린 것이라 원래대로 지운다. 남긴 폴더는 작업에 적힌 그대로 두고 사건으로 한 번 알린다.
      if (t.status === 'done' && Number(t.pause_seq ?? 0) > 0) {
        const flags = parseJson<Row>(t.flags, {});
        if (flags.worktree_kept) continue;
        if (existsSync(t.worktree) && g.hasLeftovers(t.worktree)) {
          this.db.tx(() => setTaskFields(this.db, t.id, { flags: JSON.stringify({ ...getTask(this.db, t.id).flags, worktree_kept: true }) }));
          emit(this.db, { type: 'workspace.kept', actor: 'engine', task_id: t.id, project_id: t.project_id, message: `세웠던 작업의 작업 폴더에 반영되지 않은 파일이 남아 있어 지우지 않음 — ${t.worktree} (확인한 뒤 직접 지운다)`, data: { worktree: t.worktree, branch: t.branch } });
          continue;
        }
      }
      // 반영된 브랜치와 취소된 브랜치는 지운다. 정책이 none이라 남긴 브랜치는 둔다.
      const dropBranch = t.status === 'cancelled' || Boolean(t.merged_sha) || t.merge_policy !== 'none';
      g.removeWorktree(t.path, t.worktree, dropBranch ? t.branch : null);
      setTaskFields(this.db, t.id, { worktree: null });
    }
  }

  // ───────────────────────── 작업 진행 ─────────────────────────

  private async process(id: string, ac: AbortController): Promise<void> {
    for (;;) {
      const t = getTask(this.db, id);
      if (t.status !== 'running') return;
      const project = getProject(this.db, t.project_id)!;
      // 검증 · 리뷰 단계에서 세웠다 이어 간 것이면 그 단계를 처음부터 하므로 사정 글 표시는 쓸 데가 없다 — 지운다(뒤의 재작업 실행에 엉뚱하게 붙지 않게).
      // 작업자 바뀜 표시(worker_changed)는 다음 작업 실행까지 둔다.
      if (t.stage !== 'work' && t.flags?.pause_resumed) {
        const { pause_resumed: _r, ...rest } = t.flags;
        t.flags = rest;
        setTaskFields(this.db, id, { flags: JSON.stringify(rest) });
      }
      try {
        if (t.stage === 'work') await this.stageWork(t, project, ac.signal);
        else if (t.stage === 'verify') await this.stageVerify(t, project, ac.signal);
        else if (t.stage === 'review') await this.stageReview(t, project, ac.signal);
        else await this.stageMerge(t, project);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const options = [{ id: 'retry', label: '다시 시도', effect: '같은 단계를 다시 실행합니다.' }, OPT_CANCEL];
        this.ask(getTask(this.db, id), project, {
          kind: 'config_error', title: `${STAGE_LABEL[t.stage as Stage]} 단계에서 오류`, reason: `오류로 멈춤: ${msg.slice(0, 200)}`,
          body: askBody({
            ask: '원인을 고친 뒤 다시 시도할지 작업을 취소할지 정해 주세요',
            before: `${STAGE_LABEL[t.stage as Stage]} 단계를 실행하고 있었습니다.`,
            problem: '오류로 멈췄습니다(오류 원문은 아래). 원인을 고친 뒤 "다시 시도"를 고르세요.',
            detail: msg,
          }, options),
          options,
        });
        return;
      }
      const after = getTask(this.db, id);
      if (after.status === 'running') {
        // 단계가 상태를 정하지 않고 끝났다. 취소·종료로 끊긴 경우다.
        if (this.stopping) transition(this.db, id, { status: 'queued', reason: '엔진 종료로 중단됨. 다음 시작 때 같은 단계부터 실행', actor: 'engine', from: ['running'] });
        else transition(this.db, id, { status: 'queued', reason: '단계가 끊겨 다시 실행', actor: 'engine', from: ['running'] });
        return;
      }
      // 세웠다 바로 이어 갔거나 작업자를 바꿨으면(세움 횟수가 다름) 상태가 대기열이어도 이 실행은 이어 가지 않는다 — 물러나면 다음 틱이 새 실행으로 집는다.
      if (after.status !== 'queued' || this.stopping || ac.signal.aborted || this.seqMoved(id)) return;
      // 큐가 멈췄으면 다음 단계로 넘어가지 않고 대기열에 선다(재개하면 틱이 다시 집는다). 사유 글에만 멈춤을 붙인다 — 상태 값은 그대로.
      if (isQueuePaused(this.db)) {
        markPausedQueued(this.db);
        return;
      }
      // 같은 파일을 바꾼 작업이 먼저 검증 · 리뷰 · 반영에 들어가 있으면 슬롯을 놓고 그 작업이 반영되기를 기다린다(틱이 다시 집는다).
      const ov = this.overlapWait(id, overlapContext(this.db));
      if (ov.wait) return;
      // 같은 저장소의 다른 검증이 돌고 있으면 슬롯을 놓고 대기열에서 차례를 기다린다(틱이 다시 집는다).
      if (this.verifyWait(id)) return;
      // 그사이 프로젝트 · 저장소 동시 수를 줄여 상한을 넘었으면 슬롯을 놓고 기다린다(자신은 빼고 센다 — 상한이 그대로면 이어 간다).
      const limits = limitConfig(this.db, getSettings(this.db).repo_parallel);
      if (limits && this.parallelWait({ id, project_id: after.project_id }, limits, this.activeHolders())) return;
      if (this.claim(id, ov.passed) === null) return;
    }
  }

  /** 세움 횟수가 이 실행을 집을 때와 다른가(상태와 관계없이). */
  private seqMoved(id: string): boolean {
    const seq = this.runSeq.get(id);
    if (seq === undefined) return false;
    return Number(this.db.get<{ pause_seq: number }>('SELECT pause_seq FROM tasks WHERE id = ?', id)?.pause_seq ?? 0) !== seq;
  }

  private profile(id: string): Row | null {
    const p = this.db.get('SELECT * FROM profiles WHERE id = ?', id);
    return p ? inflateProfile(p) : null;
  }

  private to(t: Row, status: TaskStatus, stage: Stage, reason: string, set?: Row, flags?: Row): boolean {
    return transition(this.db, t.id, { status, stage, reason, actor: 'engine', from: ['running'], set, flags });
  }

  private ask(t: Row, project: Row, a: { kind: string; title: string; body: string; options: InboxOption[]; reason: string }): void {
    if (this.cutOff(t.id)) return;
    askUser(this.db, t, a);
    // 알림도 첫 줄이 용건(본문 첫 줄)이다. 프로젝트 · 작업, 제목 · 사유는 그 아래.
    this.notifyAsk(project, t, a.kind, a.title, askNotice(project, t, a.body, a.title, a.reason));
  }

  /** 확인 요청을 프로젝트 웹훅으로 바로 알린다 — 사용자 몫 · 알림만. 에이전트 몫은 오래 서 있을 때 staleTick이 알린다. */
  private notifyAsk(project: Row, t: Row, kind: string, title: string, text: string): void {
    if (!notifiesNow(this.db, { kind, title })) return;
    void notify(this.db, project, t, text);
  }

  /** 시도 실패: 상한 안이면 피드백을 붙여 다시 작업, 넘으면 사용자 결정으로 넘긴다. 자동 완료는 없다. */
  private failAttempt(t: Row, project: Row, kind: AttemptKind, reason: string, feedback: string): void {
    // 끊긴 실행(세움 · 취소 · 다시 시도)은 시도 횟수를 쓰지 않는다.
    if (this.cutOff(t.id)) return;
    const attempt = t.attempt + 1;
    // 시도 상한과 판정은 attempt 하나로 한다. 종류별 셈(attempt_kinds)은 보이기만 한다.
    // 셈은 DB의 지금 flags에서 올린다(엔진이 들고 있는 t.flags가 그사이 다른 쓰기보다 낡았어도 덮어쓰지 않게).
    const kinds = { attempt_kinds: bumpAttemptKind(getTask(this.db, t.id).flags, kind) };
    if (attempt >= project.max_attempts) {
      this.db.tx(() => {
        t.flags = { ...getTask(this.db, t.id).flags, ...kinds };
        setTaskFields(this.db, t.id, { attempt, feedback, flags: JSON.stringify(t.flags) });
      });
      const byKind = attemptKindsText(t.flags);
      const options = [{ id: 'retry', label: '다시 시도', effect: `시도 횟수를 0으로 되돌리고 다시 맡깁니다(최대 ${project.max_attempts}번).` }, OPT_CANCEL];
      this.ask(t, project, {
        kind: 'attempts_exhausted', title: `${attempt}번 시도했지만 통과하지 못함`, reason: `시도 상한(${project.max_attempts}) 도달: ${reason}`,
        body: askBody({
          ask: '다시 맡길지 작업을 취소할지 정해 주세요',
          before: `작업자에게 ${attempt}번 맡겼지만 통과하지 못했습니다(시도 상한 ${project.max_attempts}번).`,
          problem: `마지막 실패는 "${reason}"입니다(원문은 아래). 자동으로 끝내지 않고 결정을 기다립니다.`,
          detail: `${byKind ? `시도 ${attempt}번의 실패 종류별: ${byKind}\n\n` : ''}마지막 실패:\n\n${feedback}`,
        }, options),
        options,
      });
    } else {
      this.to(t, 'queued', 'work', `${reason} → 다시 작업 (${attempt + 1}/${project.max_attempts}번째 시도)`, { attempt, feedback }, kinds);
    }
  }

  // ───────────────────────── 계정 선택 ─────────────────────────

  /**
   * 이 실행이 쓸 계정을 정한다. 모든 호출 경로(작업·리뷰)가 이 한 곳을 지난다(H-07).
   * 기본 계정이 막혔으면 프로필에 명시된 대체 계정으로만 옮기고, 옮긴 사실을 기록한다.
   */
  private route(profile: Row, model: string | null, reserved = new Set<string>(), busy?: (accountId: string) => boolean | string): Route {
    // 대화 쪽에서 이 계정으로 호출이 나가 있거나 대화 턴이 시험을 맡고 있으면, 시험 상태 계정에 큐 작업을 같이 내보내지 않는다.
    const chat = busyFor(null);
    return pickAccount(this.db, profile, model, reserved, (id) => busy?.(id) || (chat(id) ? '대화 턴의 시험 호출이 진행 중이라 결과를 기다림' : false));
  }

  private acquire(t: Row, profile: Row, model: string | null): { account: Row | null; requested: Row | null } | null {
    // 시험을 넘긴 작업은 곧바로 다시 시험하지 않고 기다린다(다음 틱에 다른 작업이 먼저 시험한다).
    const route = this.route(profile, model, new Set(), (id) => (this.probeYield.get(id) === t.id ? '시험 실행이 응답 없이 실패해 시험을 다음 작업에 넘김' : false));
    if ('wait' in route) {
      this.to(t, 'waiting', t.stage, waitText(route.wait), { wait_until: route.wait.until });
      return null;
    }
    recordMove(this.db, route, { task_id: t.id, project_id: t.project_id });
    if (route.account && this.probeYield.has(route.account.id) && this.probeYield.get(route.account.id) !== t.id) this.probeYield.delete(route.account.id);
    return { account: route.account, requested: route.requested };
  }

  /** 한도·인증 실패를 계정 단위 공유 상태로 올린다. 이 계정을 쓰는 모든 작업이 같은 판단을 따른다(X5). */
  private accountFailure(t: Row, account: Row | null, model: string | null, res: RunResult): void {
    const detail = res.failureDetail ?? '';
    const who = `작업 ${t.id} 실행 중`;
    if (res.failureClass === 'rate_limit') {
      if (account) {
        markLimited(this.db, account, model, detail, res.releaseAt, who);
        this.to(t, 'queued', t.stage, `계정 ${account.name} 한도 도달 → 계정 다시 고름`);
      } else {
        const until = res.releaseAt && res.releaseAt > now() ? res.releaseAt : now() + getSettings(this.db).limit_wait_min * 60_000;
        this.to(t, 'waiting', t.stage, `대기(한도): 기본 로그인이 한도에 도달 · ${fmtTime(until)} 이후 자동 재개`, { wait_until: until });
      }
    } else if (account) {
      markAuthBlocked(this.db, account, detail, who);
      this.to(t, 'queued', t.stage, `계정 ${account.name} 인증 실패 → 계정 다시 고름`);
    } else {
      const options = [{ id: 'retry', label: '다시 시도', effect: '같은 단계를 다시 실행합니다.' }, OPT_CANCEL];
      this.ask(t, getProject(this.db, t.project_id)!, {
        kind: 'config_error', title: '기본 로그인 인증 실패', reason: '인증 실패로 멈춤',
        body: askBody({
          ask: 'CLI에 다시 로그인한 뒤 다시 시도할지 작업을 취소할지 정해 주세요',
          before: `${STAGE_LABEL[t.stage as Stage]} 단계를 계정을 정하지 않은 프로필(CLI의 기본 로그인)로 실행했습니다.`,
          problem: 'CLI가 인증 실패를 돌려줬습니다(원문은 아래). CLI에 다시 로그인한 뒤 "다시 시도"를 고르세요.',
          detail: detail.slice(0, 500),
        }, options),
        options,
      });
    }
  }

  // ───────────────────────── 단계: 작업 ─────────────────────────

  private workspace(t: Row, project: Row): string {
    if (project.kind !== 'git') return project.path;
    const branch = t.branch ?? `iris/${t.id}`;
    const path = t.worktree ?? join(this.home, 'worktrees', t.id);
    const baseTip = g.revParse(project.path, `refs/heads/${project.base_branch}`);
    if (!baseTip) throw new Error(`기준 브랜치 ${project.base_branch}를 찾을 수 없습니다(${project.path}).`);
    const r = g.ensureWorktree(project.path, path, branch, project.base_branch);
    if (!r.ok) throw new Error(`작업 폴더(worktree)를 만들지 못했습니다: ${r.err}`);
    if (t.branch !== branch || t.worktree !== path || !t.base_sha) setTaskFields(this.db, t.id, { branch, worktree: path, base_sha: t.base_sha ?? baseTip });
    t.branch = branch;
    t.worktree = path;
    return path;
  }

  /**
   * 프로젝트 기준 문서에서 이번 실행에 실을 절을 만든다. 기준 브랜치의 글만 읽는다(작업 폴더의 파일은 보지 않는다).
   * 실행이 실제로 시작될 때(onStart) 무엇을 실었는지 증거로, 못 읽었거나 줄였으면 이벤트로 남긴다.
   */
  private rulesFor(t: Row, project: Row, mode: 'work' | 'review'): { text: string | null; onStart: (runId: string) => void } {
    const l = loadRules(project);
    if (!l) return { text: null, onStart: () => {} };
    const role = mode === 'review' ? '리뷰어' : '작업자';
    if (!l.ok) {
      return {
        text: null,
        onStart: () => emit(this.db, { type: 'rules.missing', actor: 'engine', task_id: t.id, project_id: project.id, message: `기준 문서 ${l.path}를 읽지 못해 이번 ${role} 실행에 싣지 않음: ${l.reason}`, data: { path: l.path } }),
      };
    }
    const label = mode === 'review' ? '검토자' : '작업자';
    const sec = rulesSection(mode, mode === 'review' ? l.parsed.groups.reviewer : l.parsed.groups.worker);
    return {
      text: sec.text,
      onStart: (runId) => {
        const extra = [sec.dropped ? droppedNote(sec.dropped) : null, l.parsed.skipped ? `형식이 깨져 건너뛴 항목 ${l.parsed.skipped}개` : null].filter(Boolean).join(' · ');
        addEvidence(this.db, {
          task_id: t.id, project_id: project.id, kind: 'rules', command: `이 실행에 실린 기준 — ${role}`, revision: l.sha, passed: true,
          note: `${rulesSummary(l)} · 이번 ${role} 실행에 ${label} 기준 ${sec.count}개를 실음${extra ? ` · ${extra}` : ''}`,
        });
        if (sec.dropped) emit(this.db, { type: 'rules.truncated', actor: 'engine', task_id: t.id, project_id: project.id, message: `기준 문서 ${l.path}의 ${label} 기준: ${droppedNote(sec.dropped)}`, data: { path: l.path, dropped: sec.dropped, run_id: runId } });
      },
    };
  }

  /**
   * 프로젝트 공통 지시문(common_brief)을 기준 브랜치에서 읽는다(rules_file과 같은 방식). 작업이 끄면(--no-common) 싣지 않는다.
   * 실행이 시작될 때 무엇을 실었는지 증거로, 못 읽었거나 줄였으면 이벤트로 남긴다.
   */
  private commonFor(t: Row, project: Row): { text: string | null; onStart: (runId: string) => void } {
    const path: string | null = project.common_brief ?? null;
    if (!path || t.flags.no_common) return { text: null, onStart: () => {} };
    const f = readFromBase(project, path);
    if (!f.ok) {
      return { text: null, onStart: () => emit(this.db, { type: 'common.missing', actor: 'engine', task_id: t.id, project_id: project.id, message: `공통 지시문 ${path}를 읽지 못해 이번 작업자 실행에 싣지 않음: ${f.reason}`, data: { path } }) };
    }
    const sec = commonSection(f.text);
    return {
      text: sec.text,
      onStart: (runId) => {
        const cut = sec.kept < sec.total;
        addEvidence(this.db, { task_id: t.id, project_id: project.id, kind: 'common', command: '이 실행에 실린 공통 지시문 — 작업자', revision: f.sha, passed: true, note: `${path}@${f.sha.slice(0, 7)} · ${sec.kept.toLocaleString()}자를 본문 뒤에 실음${cut ? ` · ${commonCutNote(sec.total, sec.kept)}` : ''}` });
        if (cut) emit(this.db, { type: 'common.truncated', actor: 'engine', task_id: t.id, project_id: project.id, message: `공통 지시문 ${path}: ${commonCutNote(sec.total, sec.kept)}`, data: { path, total: sec.total, kept: sec.kept, run_id: runId } });
      },
    };
  }

  /**
   * 실행이 알려 준 계정 한도를 남긴다. 실행 뒤 한도를 따로 읽는 실행기(agy)가 그 읽기에 실패했으면 작업 사건으로 한 줄 남긴다 —
   * 그러지 않으면 한도 표가 왜 비었는지 알 길이 없다. 글은 실행기가 준 고정 문구뿐이다(CLI 출력 원문 없음). 계정 상태는 바꾸지 않는다.
   */
  private saveLimits(t: Row, profile: Row, account: Row | null, res: RunResult, runId: string): void {
    const ids = limitAccountIds(this.db, profile.runner, account);
    for (const id of ids) recordRateLimits(this.db, id, res.rateLimits);
    if (!ids.length || !res.limitsReadError) return;
    const who = account ? `계정 ${account.name}` : 'agy CLI 기본 로그인';
    emit(this.db, { type: 'account.limits_read_failed', actor: 'engine', task_id: t.id, project_id: t.project_id, message: `${who} 한도를 실행 뒤에 읽지 못함: ${res.limitsReadError.message}`, data: { account_id: account?.id ?? null, account_ids: ids, run_id: runId, reason: res.limitsReadError.reason } });
  }

  /** 실행이 끝난 직후: 그 실행의 표식이 든 프로세스를 끄고, 끈 것이 있을 때만 이벤트 한 줄을 남긴다. */
  private async sweepLeftovers(mark: string, ctx: { task_id: string | null; project_id: string | null; run_id: string | null; command?: string }): Promise<void> {
    const procs = (await sweepMarks([mark])).get(mark);
    if (!procs?.length) return;
    const lead = ctx.command !== undefined ? `검증 \`${ctx.command.slice(0, 80)}\`이(가) 끝난 뒤 남은` : undefined;
    emit(this.db, { type: 'run.leftover', actor: 'engine', task_id: ctx.task_id, project_id: ctx.project_id, message: leftoverMessage(procs, lead), data: { run_id: ctx.run_id, mark, procs } });
  }

  private async runAgent(t: Row, project: Row, profile: Row, mode: 'work' | 'review', cwd: string, prompt: string, signal: AbortSignal, onStart?: (runId: string) => void, freshSession = false): Promise<{ res: RunResult; account: Row | null } | null> {
    // 실행을 열기 전에 그 사이 세웠거나 취소됐으면(틱이 끊기 전) 실행기를 부르지 않고 물러난다.
    if (signal.aborted || this.cutOff(t.id)) return null;
    const model = (mode === 'work' ? t.model : null) ?? profile.model ?? null;
    const got = this.acquire(t, profile, model);
    if (!got) return null;
    const runner = this.runners[profile.runner];
    if (!runner) throw new Error(`알 수 없는 실행기: ${profile.runner}`);
    const seq = this.db.get<{ n: number }>('SELECT count(*) AS n FROM runs WHERE task_id = ? AND stage = ?', t.id, mode)!.n + 1;
    const logDir = join(this.home, 'logs', t.id);
    mkdirSync(logDir, { recursive: true });
    const logPath = join(logDir, `${mode}-${seq}.log`);
    const runId = startRun(this.db, { task_id: t.id, stage: mode, attempt: seq, profile_id: profile.id, account_requested: got.requested?.id ?? null, account_used: got.account?.id ?? null, model, log_path: logPath });
    // 프로젝트에 숨길 경로가 있으면 CLI를 샌드박스 안에서 돌린다. 못 돌리는 경우에는 숨기지 않고 돌리는 대신 실패로 끝낸다.
    const hide: string[] = (project.hide_paths as string[] | undefined) ?? [];
    let sandbox: string | undefined;
    let sandboxError: string | null = null;
    const need = sandboxRequirement(hide, profile.runner);
    if (need.sandbox) {
      if (need.error) sandboxError = need.error;
      else {
        try {
          sandbox = writeProfile(join(logDir, `${mode}-${seq}.sb`), { hide, irisHome: this.home, cwd, taskId: t.id, runner: profile.runner, configDir: got.account?.config_dir ?? null,
            confineWrites: profile.runner === 'codex' ? (mode === 'review' ? 'readonly' : 'workspace') : undefined,
            // 작업자가 git을 쓸 수 있게 저장소의 .git도 연다(작업 폴더의 git 정보가 거기에 있다).
            writable: [`${logPath}.last.txt`, promptInputPath(logPath), ...(mode === 'work' && project.kind === 'git' ? [join(project.path, '.git')] : [])],
          });
        } catch (e) {
          sandboxError = `샌드박스 규칙을 만들지 못했습니다: ${(e as Error).message}`;
        }
      }
    }
    emit(this.db, { type: 'run.started', actor: 'engine', task_id: t.id, project_id: t.project_id, message: `${mode === 'work' ? '작업자' : '리뷰어'} ${profile.name} 실행 (${profile.runner}${model ? ` · ${model}` : ''}${got.account ? ` · 계정 ${got.account.name}` : ''}${sandbox ? ` · 샌드박스: 숨긴 경로 ${hide.filter((h) => !h.trim().startsWith('!')).length}곳 + Iris 데이터 · 지난 대화 기록` : ''})`, data: { run_id: runId, sandbox: sandbox ?? null } });
    // 해제 시각이 지나 "시험"으로 나간 실행이면, 모델의 첫 응답이 오는 즉시 계정을 풀어 기다리던 작업이 다음 틱에 이어지게 한다.
    const probing = isProbing(this.db, got.account?.id);
    let replied = false;
    // 걸음 상한: 작업 단계 실행에만 건다(리뷰 · 감독 · 대화는 아니다). 넘으면 이 실행만의 신호로 끊는다 — 실행기는 취소 · 제한 시간과 같은 길(프로세스 묶음 종료)로 멈춘다.
    const stepLimit = mode === 'work' && project.max_steps > 0 ? Number(project.max_steps) : 0;
    const cut = new AbortController();
    let stepLimitHit = false;
    const runSignal = stepLimit ? AbortSignal.any([signal, cut.signal]) : signal;
    const prog = this.runProgress(runId, () => {
      if (replied) return;
      replied = true;
      if (probing && got.account) {
        try {
          if (probeAnswered(this.db, got.account, `작업 ${t.id}`)) this.probeYield.delete(got.account.id);
        } catch {}
      }
    }, stepLimit ? {
      max: stepLimit,
      onExceed: () => {
        // 사용자 취소 · 엔진 종료로 이미 끊기는 중이면 그쪽을 따른다.
        if (stepLimitHit || signal.aborted) return;
        stepLimitHit = true;
        cut.abort();
      },
    } : undefined);
    let res: RunResult;
    try {
      if (sandboxError) throw new Error(sandboxError);
      // 실행기를 실제로 부를 때만 "실행이 시작됨"으로 친다(교훈의 쓰임 · 실은 기준 문서의 기록). 샌드박스를 못 만들어 부르지도 못한 시도는 세지 않는다.
      onStart?.(runId);
      writePromptRecord(logPath, prompt);
      res = await runner.run({
        mode, cwd, prompt, model, account: got.account, ...(freshSession ? { freshSession } : {}), readLimits: !got.account && limitAccountIds(this.db, profile.runner, null).length > 0, profile, task: t, logPath, signal: runSignal, seq, sandbox,
        onProgress: prog.onProgress,
        env: workerEnv(this.home, project.kind === 'git' ? project.path : null, { [RUN_MARK]: runId }),
        timeoutMs: project.stage_timeout_min * 60_000,
        onSpawn: (pid) => this.db.run('UPDATE runs SET pid = ? WHERE id = ?', pid, runId),
      });
    } catch (e) {
      res = { ok: false, exitCode: null, finalText: '', failureClass: 'error', failureDetail: `실행기 오류: ${(e as Error).message}` };
    }
    await this.sweepLeftovers(runId, { task_id: t.id, project_id: t.project_id, run_id: runId });
    prog.finish();
    // 걸음 상한으로 끊었으면 실행기가 낸 분류(취소 · 한도 · 인증 등 — 끊긴 출력에서 읽은 것)를 쓰지 않는다. 계정 문제로 치지 않게 한다.
    // 끊는 사이 사용자 취소 · 엔진 종료가 겹쳤으면 그쪽(cancelled · interrupted)을 따른다.
    const stepLimited = stepLimitHit && !signal.aborted;
    if (stepLimited) res = { ...res, ok: false, failureClass: 'step_limit', failureDetail: stepLimitDetail(stepLimit), releaseAt: null };
    const interrupted = res.failureClass === 'cancelled' && this.stopping;
    // 실행이 스스로 끝났지만 그 사이 작업이 실행 중이 아니게 됐으면(확인함에서 다시 시도 · 취소를 골라 엔진이 멈추기 전에 끝남)
    // 결과와 후속 처리(커밋 · 시도 셈 · 피드백 · 의견 소비 등)를 버린다 — 실행은 멈춘 것(cancelled)으로 적고 단계는 고른 대로 새로 시작한다.
    // 판정과 실행 기록 닫기는 한 트랜잭션으로 한다 — 그 사이에 다른 프로세스(CLI · 웹)가 고른 것이 끼지 못하게(닫힌 뒤 고르면 quietRunGone이 무시한다).
    const superseded = this.db.tx(() => {
      const gone = res.failureClass !== 'cancelled' && !signal.aborted && this.superseded(t, mode, { run_id: runId });
      finishRun(this.db, runId, {
        model: res.model ?? prog.model(),
        status: gone ? 'cancelled' : res.ok ? 'ok' : interrupted ? 'interrupted' : res.failureClass === 'cancelled' ? 'cancelled' : 'failed',
        exit_code: res.exitCode, failure_class: gone ? 'cancelled' : res.failureClass ?? null,
        summary: (gone ? `실행이 스스로 끝났지만(${res.ok ? '성공' : res.failureClass}) 그 사이 작업 상태가 바뀌어 결과를 버림` : res.ok ? res.finalText : res.failureDetail ?? '').slice(0, 2000), cost_usd: res.costUsd ?? null, usage: res.usage ?? null,
      });
      return gone;
    });
    // 작업 폴더는 정리하지 않는다(사용자 결정 — 버린 실행이 남긴 파일 · 실행 중 사용자가 만든 파일 모두 그대로 남는다).
    this.saveLimits(t, profile, got.account, res, runId);
    if (stepLimited) {
      const steps = this.db.get<{ steps: number }>('SELECT steps FROM runs WHERE id = ?', runId)?.steps ?? null;
      emit(this.db, { type: 'run.step_limit', actor: 'engine', task_id: t.id, project_id: t.project_id, message: `작업자 실행을 끊음: ${stepLimitDetail(stepLimit)}`, data: { run_id: runId, max_steps: stepLimit, steps } });
    }
    this.noteLongRun(t, runId);
    if (mode === 'work') this.noteFullTestRepeat(t, project, runId, logPath);
    this.noteSkillReads(profile, runId, logPath);
    if (res.ok) clearProbes(this.db, got.account, `작업 ${t.id}`);
    else if (probing && !replied && got.account && res.failureClass !== 'cancelled' && res.failureClass !== 'rate_limit' && res.failureClass !== 'auth' && isProbing(this.db, got.account.id)) {
      // 응답 없이 작업 탓으로 실패했다: 한도가 풀렸는지 아직 모른다. 이 작업이 곧바로 다시 시험하지 않고 다음 작업에 시험을 넘긴다.
      this.probeYield.set(got.account.id, t.id);
      emit(this.db, { type: 'account.probe_handed', actor: 'engine', task_id: t.id, project_id: t.project_id, message: `계정 ${got.account.name} 시험 실행이 응답 없이 실패(${res.failureClass}) → 시험을 다음 작업에 넘김`, data: { account_id: got.account.id, run_id: runId } });
    }
    if (res.failureClass === 'cancelled') return null;
    if (res.failureClass === 'rate_limit' || res.failureClass === 'auth') {
      this.accountFailure(t, got.account, model, res);
      return null;
    }
    if (superseded) return null;
    return { res, account: got.account };
  }

  /**
   * 실행 중에 무엇을 하는지(활동 · 걸음 수 · 모델) runs에 남긴다. 줄마다 쓰면 잦으니 1초에 한 번으로 모으고, 조용해지기 전 마지막 것은 늦게라도 쓴다.
   * 작업자 · 리뷰어 · 감독 실행이 같이 쓴다. finish()는 실행이 끝난 뒤 finishRun 전에 부른다.
   */
  private runProgress(runId: string, onReply?: () => void, limit?: { max: number; onExceed: () => void }): { onProgress: NonNullable<RunRequest['onProgress']>; finish: () => void; model: () => string | null } {
    const prog = { activity: null as string | null, at: now(), steps: 0, model: null as string | null, wrote: 0, timer: null as ReturnType<typeof setTimeout> | null, done: false };
    const write = () => {
      try {
        noteRunProgress(this.db, runId, { activity: prog.activity, activity_at: prog.at, steps: prog.steps, model: prog.model });
      } catch {}
    };
    const flush = () => {
      if (prog.timer) clearTimeout(prog.timer);
      prog.timer = null;
      prog.wrote = now();
      write();
    };
    return {
      onProgress: (p) => {
        // 실행이 끝난 뒤(finish) 늦게 온 알림은 버린다 — 끝난 실행의 기록을 고치거나 상한 처리를 다시 부르지 않게.
        if (prog.done) return;
        if (p.reply) onReply?.();
        if (p.model) prog.model = p.model;
        if (p.step) {
          prog.steps++;
          if (limit && prog.steps > limit.max) limit.onExceed();
        }
        if (p.activity) prog.activity = p.activity.slice(0, 200);
        prog.at = now();
        const wait = 1000 - (prog.at - prog.wrote);
        if (wait <= 0) flush();
        else if (!prog.timer) (prog.timer = setTimeout(flush, wait)).unref();
      },
      finish: () => {
        prog.done = true;
        if (prog.timer) clearTimeout(prog.timer);
        prog.timer = null;
        if (prog.wrote || prog.steps || prog.activity) write();
      },
      model: () => prog.model,
    };
  }

  /** 걸음 수가 많은 실행을 알린다(끊지 않는다). 실행이 끝날 때 한 번 부른다. */
  private noteLongRun(t: Row, runId: string): void {
    try {
      const run = this.db.get('SELECT id, stage, steps, tokens_cache_read FROM runs WHERE id = ?', runId);
      const note = run ? longRunNote(run) : null;
      if (note) emit(this.db, { type: 'run.long', actor: 'engine', task_id: t.id, project_id: t.project_id, message: note, data: { run_id: runId, stage: run!.stage, steps: run!.steps, cache_read: run!.tokens_cache_read ?? null } });
    } catch {}
  }

  /**
   * 작업자가 이 실행에서 전체 검증 시험(프로젝트 검증 명령의 시험 부분)을 두 번 이상 돌렸으면 알린다(막지 않는다). 실행이 끝날 때 로그를 세어 한 번 부른다.
   * 시스템 검증은 작업자 로그에 없어 세지 않는다. 작업 상세 · iris usage가 이 이벤트를 읽는다.
   */
  private noteFullTestRepeat(t: Row, project: Row, runId: string, logPath: string): void {
    try {
      const verify = (project.verify as string[] | undefined) ?? [];
      if (!verify.length || !existsSync(logPath)) return;
      const { count, command } = countFullTests(readFileSync(logPath, 'utf8'), verify);
      const note = repeatTestNote(count, command);
      if (note) emit(this.db, { type: 'run.full_test_repeat', actor: 'engine', task_id: t.id, project_id: t.project_id, message: note, data: { run_id: runId, count, command } });
    } catch {}
  }

  /**
   * 스킬 쓰임(src/core/skill-records.ts): 실행이 끝나면 실행 로그에서 전역 스킬 파일 읽기(Claude Code Read · Bash, Codex 명령 실행 — 성공한 것만)를 찾아 센다.
   * 한 실행 안의 되풀이는 한 번. native 작업자는 load_skill로 이미 세므로 보지 않는다. 실패해도 실행을 멈추지 않는다.
   */
  private noteSkillReads(profile: Row, runId: string, logPath: string): void {
    try {
      if (profile.runner === 'native' || !existsSync(logPath)) return;
      noteSkillsUsed(this.db, skillReadsFromLog(readFileSync(logPath, 'utf8'), this.home), `run:${runId}`);
    } catch {}
  }

  private async stageWork(t: Row, project: Row, signal: AbortSignal): Promise<void> {
    const profile = this.profile(t.profile_id);
    if (!profile) throw new Error('담당 프로필이 삭제됐습니다.');
    const cwd = this.workspace(t, project);
    const comments = this.db.all('SELECT * FROM comments WHERE task_id = ? AND consumed_at IS NULL ORDER BY created_at', t.id);
    // native 작업자는 교훈을 시스템 프롬프트로 받는다(적용 기록도 거기서 남는다). 바깥 CLI 작업자에게는 지시문에 붙이고, 실행이 시작되면 쓰임을 남긴다.
    // 켜진 교훈을 전부 싣지 않는다: 글자 예산 안에서 규칙 먼저, 그다음 이 작업의 제목과 겹치는 것 · 최근 것부터(selectTaskLessons).
    const lessons = profile.runner === 'native' ? [] : selectTaskLessons(this.db, project.id, profile.id, t.title);
    const advisories = recentAdvisories(this.db, project.id, t.id);
    const rules = this.rulesFor(t, project, 'work');
    const common = this.commonFor(t, project);
    // 나누기(split=auto가 건 then_briefs): 작업 단계 실행이 아직 하나도 없을 때(실제 첫 실행)만 크기 가늠 절을 싣는다.
    // 재작업 · 실패하거나 끊긴 첫 실행 뒤의 재시도에는 없다(이번 실행의 runs 행은 아래 runAgent에서 생긴다).
    const split = Boolean(t.then_briefs?.auto) && project.kind === 'git' && !this.db.get("SELECT 1 FROM runs WHERE task_id = ? AND stage = 'work' LIMIT 1", t.id);
    // 재작업인데 작업 브랜치의 지금 변경이 이 작업의 지시서뿐이면(나눈 뒤 막힘) 이번에도 지시서만 고치라고 싣는다. 나눴는지는 보고가 아니라 바뀐 파일로 가린다.
    let splitRework: string[] | null = null;
    if (!split && t.then_briefs?.auto && project.kind === 'git') {
      const tip = g.revParse(project.path, `refs/heads/${project.base_branch}`);
      const files = tip ? g.changedFiles(cwd, tip, 'HEAD') : [];
      if (splitOutcome(t.id, files) === 'split') splitRework = splitBriefs(t.id, files);
    }
    // 세웠다 이어 감 · 작업자 바꿈(src/core/task-pause.ts의 표시). 앞 대화를 이을 수 있는 것은 같은 작업자의 native 실행뿐이다(작업마다 세션 하나를 이어 씀).
    // 바깥 CLI 실행기(claude · codex · agy · shell)는 실행마다 새 대화라 잇지 못한다. 작업자가 바뀌었으면 native도 새 세션으로 시작한다.
    // 못 잇는 새 실행이면 지시 맨 앞에 사정 글을 붙인다. 표시는 여기서 읽기만 하고, 실행기를 실제로 부를 때(onStart) 지운다 — 계정 대기로 미뤄져도 다음 실제 실행에 실리게.
    const hadWork = Boolean(this.db.get("SELECT 1 FROM runs WHERE task_id = ? AND stage = 'work' LIMIT 1", t.id));
    const hints = runHints(t, profile, hadWork);
    // 고칠 영역이 겹치는 작업을 넘겨 같이 시작했으면(공용 파일 · 기다림 상한 — src/core/overlap.ts) 첫 작업 실행의 지시 앞에 사정을 알린다.
    const passed: OverlapPass[] = Array.isArray(t.flags?.overlap_passed) ? t.flags.overlap_passed : [];
    const notice = passed.length && !hadWork ? `${overlapPassNotice(passed)}\n\n` : '';
    const body = buildWorkPrompt({ task: t, project, profile, lessons, advisories, comments, isGit: project.kind === 'git', rules: rules.text, common: common.text, split, splitRework });
    const prompt = (hints.note ? `${hints.note}\n\n` : '') + notice + body;
    const out = await this.runAgent(t, project, profile, 'work', cwd, prompt, signal, (runId) => {
      rules.onStart(runId);
      common.onStart(runId);
      if (lessons.length) recordTaskUses(this.db, t.id, runId, lessons);
      // 이 실행을 집은 뒤 또 세웠으면(세움 횟수가 다름) 표시는 다음 실행 몫으로 남긴다.
      if (hints.marked) this.db.tx(() => { if (!this.seqMoved(t.id)) takeRunHints(this.db, t.id); });
    }, hints.fresh);
    if (!out) return;
    const { res } = out;
    if (comments.length) this.db.run(`UPDATE comments SET consumed_at = ? WHERE id IN (${comments.map(() => '?').join(',')})`, now(), ...comments.map((c) => c.id));
    if (!res.ok) {
      if (project.kind === 'git') g.commitAll(cwd, `iris: ${t.title} (${t.id}, 실패한 시도의 중간 상태)`);
      if (res.failureClass === 'step_limit') this.failAttempt(t, project, 'step_limit', `걸음 상한(${project.max_steps}) 초과`, stepLimitFeedback(project.max_steps));
      else this.failAttempt(t, project, 'worker_failed', `작업자 실행 실패(${res.failureClass})`, `작업자 실행이 실패했습니다: ${res.failureDetail ?? ''}`);
      return;
    }
    const set: Row = { result: res.finalText.slice(0, 20_000), feedback: null };
    let changed: Row | undefined;
    if (project.kind === 'git') {
      g.commitAll(cwd, `iris: ${t.title} (${t.id})`);
      set.head_sha = g.revParse(cwd, 'HEAD');
      // 바뀐 파일(기준과의 갈림점 기준)을 기억해 둔다 — 검증 앞에서 같은 파일을 바꾼 다른 작업과 견준다(src/core/overlap.ts). 틱마다 git을 띄우지 않으려고.
      const tip = g.revParse(project.path, `refs/heads/${project.base_branch}`);
      if (tip) {
        const files = g.changedFiles(cwd, tip, 'HEAD');
        changed = { ...changedFilesFlags(files), ...(this.noteOutsideTouches(t, project, files) ?? {}) };
      }
    }
    this.to(t, 'queued', 'verify', '작업자 실행 끝 → 시스템 검증', set, changed);
  }

  // ───────────────────────── 단계: 검증 ─────────────────────────

  private async stageVerify(t: Row, project: Row, signal: AbortSignal): Promise<void> {
    const isGit = project.kind === 'git';
    const cwd = this.workspace(t, project);
    let head: string | null = null;
    let baseTip: string | null = null;
    // 승인한 커밋을 다시 올리러 온 경우: 승인 당시의 커밋별 패치 지문. 한 번만 쓰고 지운다(실패 · 재작업으로 새지 않게).
    const approvedPatches: string[] | null = Array.isArray(t.flags.approved_patches) ? t.flags.approved_patches : null;
    const approvedFrom: string | null = t.flags.approved_from ?? null;
    if (approvedPatches || approvedFrom) {
      t.flags = { ...t.flags, approved_patches: null, approved_from: null };
      setTaskFields(this.db, t.id, { flags: JSON.stringify(t.flags) });
    }
    let carried = false;
    // 나누기가 건 작업의 변경이 이 작업의 지시서(.md)뿐이면 검증 명령은 결과를 바꿀 수 없다 — 건너뛴다(보호 경로 확인 뒤에 정한다).
    let briefsOnly: string[] | null = null;
    if (isGit) {
      g.commitAll(cwd, `iris: ${t.title} (${t.id})`);
      baseTip = g.revParse(project.path, `refs/heads/${project.base_branch}`)!;
      head = g.revParse(cwd, 'HEAD')!;
      if (!g.isAncestor(cwd, baseTip, head)) {
        // 기준 브랜치가 앞서 갔다. 최신 기준 위로 다시 올린 뒤에 검증한다.
        const r = g.git(cwd, ['rebase', project.base_branch]);
        if (!r.ok) {
          const conflicts = g.git(cwd, ['diff', '--name-only', '--diff-filter=U']).out;
          g.git(cwd, ['rebase', '--abort']);
          addEvidence(this.db, { task_id: t.id, project_id: project.id, kind: 'rebase', command: `git rebase ${project.base_branch}`, cwd, revision: head, exit_code: r.code, passed: false, note: `충돌: ${conflicts || r.err.slice(0, 300)}` });
          this.failAttempt(t, project, 'base_conflict', '기준 브랜치와 충돌', `최신 ${project.base_branch} 위로 올리다가 충돌이 났습니다. \`git rebase ${project.base_branch}\`를 직접 실행해 충돌을 풀어라.\n충돌 파일:\n${conflicts || r.err}`);
          return;
        }
        head = g.revParse(cwd, 'HEAD')!;
        addEvidence(this.db, { task_id: t.id, project_id: project.id, kind: 'rebase', command: `git rebase ${project.base_branch}`, cwd, revision: head, exit_code: 0, passed: true, note: `기준 ${baseTip.slice(0, 8)} 위로 다시 올림` });
      }
      setTaskFields(this.db, t.id, { head_sha: head, base_sha: baseTip });
      t.head_sha = head;
      if (approvedPatches) {
        // 다시 올린 뒤의 커밋별 패치가 승인한 것과 같은지 본다. 같으면 검증만 다시 돌리고 리뷰 · 승인은 이어받는다.
        const now_ = g.patchIds(cwd, baseTip, head);
        carried = Boolean(now_ && now_.length === approvedPatches.length && now_.every((id, i) => id === approvedPatches[i]));
        emit(this.db, {
          type: 'merge.approval_carry', actor: 'engine', task_id: t.id, project_id: project.id,
          message: carried
            ? `승인한 ${approvedFrom?.slice(0, 8) ?? '커밋'}을 기준 ${baseTip.slice(0, 8)} 위로 다시 올림 · 변경 내용 같음 → 검증을 통과하면 리뷰 · 승인을 다시 거치지 않고 반영`
            : `승인한 ${approvedFrom?.slice(0, 8) ?? '커밋'}을 다시 올린 뒤 변경 내용이 달라짐 → 리뷰 · 승인을 다시 거침`,
          data: { carried, approved_from: approvedFrom, head },
        });
      }
      const files = g.changedFiles(cwd, baseTip, head);
      // 다시 올린 뒤의 바뀐 파일로 고쳐 둔다(겹침 판정 — src/core/overlap.ts).
      const clipped = changedFilesFlags(files);
      // 적어 둔 고칠 영역 밖을 고쳤는지도 다시 올린 뒤의 바뀐 파일로 견준다(기록만 — 막지 않는다).
      const outside = this.noteOutsideTouches(t, project, files);
      if (outside || JSON.stringify(t.flags.changed_files ?? null) !== JSON.stringify(clipped.changed_files) || (t.flags.changed_files_more === true) !== clipped.changed_files_more) {
        t.flags = { ...t.flags, ...clipped, ...(outside ?? {}) };
        setTaskFields(this.db, t.id, { flags: JSON.stringify(t.flags) });
      }
      if (!files.length) {
        if (t.kind === 'change') this.failAttempt(t, project, 'no_change', '변경 사항 없음', '작업을 마쳤다고 했지만 기준 브랜치와 달라진 파일이 없습니다. 요청한 변경을 실제로 만들어라.');
        else this.to(t, 'queued', 'merge', '변경 없음(보고 작업) → 마무리');
        return;
      }
      // 보호 경로(테스트 등)를 바꿨으면 사용자 승인 없이는 넘어가지 않는다(H-17).
      // 프로젝트의 기준 문서(rules_file)도 같다 — projects.protected에 적혀 있지 않아도 사람이 본다.
      const rulesFile: string | null = project.rules_file ?? null;
      const commonFile: string | null = project.common_brief ?? null;
      const hits = files.filter((f) => matchAny(project.protected, f) || f === rulesFile || f === commonFile);
      // 승인은 보호 파일마다 그때의 내용(blob id, 지운 파일은 null)으로 기억한다(flags.protected_ok).
      // 커밋 id만 바뀐 경우(다시 올리기 · 다른 파일만 고친 재작업)에는 다시 묻지 않고, 내용이 달라졌거나 새로 보호 파일이 된 것만 묻는다.
      const blobs = hits.length ? g.blobIds(cwd, head, hits) : {};
      const { pending: pendingBlobs, same } = g.protectedPending(hits, blobs, t.flags.protected_ok ?? {}, head);
      const pending = Object.keys(pendingBlobs);
      // 승인한 변경을 내용 그대로 다시 올린 것이면 보호 경로 변경도 이미 사용자가 본 그대로다.
      // protected_ok_sha는 이 방식 전의 승인(커밋 id만 기억함, protected_ok 없음)이 같은 커밋으로 돌아온 경우에만 본다.
      // 파일별 기록이 있으면 그것으로만 판정한다 — 같은 커밋이라도 승인 뒤 새로 보호 파일이 된 것은 묻는다.
      const legacyOk = !t.flags.protected_ok && t.flags.protected_ok_sha === head;
      if (pending.length && !legacyOk && !carried) {
        t.flags = { ...t.flags, protected_pending: pendingBlobs };
        setTaskFields(this.db, t.id, { flags: JSON.stringify(t.flags) });
        const options = [{ id: 'approve', label: '변경 승인', effect: '이 파일들의 지금 내용을 받아들이고 검증을 이어갑니다. 승인 뒤 이 파일들이 다시 바뀌면 다시 묻습니다.' }, OPT_REWORK, OPT_CANCEL];
        this.ask(t, project, {
          kind: 'protected_paths', title: `보호 경로 ${pending.length}개를 바꿈`, reason: `보호 경로 변경 승인 대기: ${pending.slice(0, 3).join(', ')}${pending.length > 3 ? ' 외' : ''}`,
          body: askBody({
            ask: '보호 경로(사람이 봐야 하는 파일) 변경을 승인할지 정해 주세요',
            before: '작업자가 작업을 마쳐, 검증 전에 바뀐 파일을 살폈습니다.',
            problem: `작업자가 보호 경로의 파일 ${pending.length}개를 바꿨습니다(목록은 아래). 검증을 통과시키려고 테스트를 고친 것은 아닌지 확인하세요.${rulesFile && pending.includes(rulesFile) ? `\n${rulesFile}는 이 프로젝트의 기준 문서입니다(작업 · 검토 지시문에 실림). 반영되면 다음 작업부터 기준이 바뀝니다.` : ''}${commonFile && pending.includes(commonFile) ? `\n${commonFile}는 이 프로젝트의 공통 지시문입니다(모든 작업자 지시문에 붙음). 반영되면 다음 작업부터 지시가 바뀝니다.` : ''}`,
            detail: `${pending.map((h) => `- ${h}${h === rulesFile ? ' (기준 문서)' : h === commonFile ? ' (공통 지시문)' : ''}`).join('\n')}${same.length ? `\n\n이미 승인한 내용과 같은 보호 파일: ${same.join(', ')}` : ''}\n\n변경 요약:\n${g.diffStat(cwd, baseTip, head)}`,
          }, options),
          options,
        });
        return;
      }
      if (hits.length && !pending.length && !carried && !legacyOk && t.flags.protected_ok_sha !== head) {
        emit(this.db, {
          type: 'verify.protected_ok', actor: 'engine', task_id: t.id, project_id: project.id,
          message: `보호 경로 ${hits.length}개 — 승인한 내용과 같음(커밋 id만 바뀜) → 다시 묻지 않음`,
          data: { files: hits, head },
        });
      }
      if (t.then_briefs?.auto && splitOutcome(t.id, files) === 'split') briefsOnly = files;
    }

    const verify = project.verify as string[];
    if (briefsOnly) {
      addEvidence(this.db, { task_id: t.id, project_id: project.id, kind: 'note', command: '(검증 건너뜀 — 나누기 지시서만 바뀜)', cwd, revision: head, passed: true, note: `바뀐 파일이 모두 이 작업의 지시서(docs/tasks/split/${t.id}-*.md)라 검증 명령 ${verify.length}개를 돌리지 않음: ${briefsOnly.join(', ')}` });
      emit(this.db, { type: 'verify.skipped', actor: 'engine', task_id: t.id, project_id: project.id, message: `검증 건너뜀: 나누기 지시서 ${briefsOnly.length}개만 바뀜`, data: { reason: 'split_briefs', files: briefsOnly, commands: verify, revision: head } });
    }

    const env = workerEnv(this.home, isGit ? project.path : null);
    const dir = join(this.home, 'evidence', t.id);
    let n = this.db.get<{ n: number }>('SELECT count(*) AS n FROM evidence WHERE task_id = ?', t.id)!.n;
    // 흔들린 검증을 다시 돌리는 것은 작업당 · 커밋당 설정 verify_retry_max번까지다(통과할 때까지 되풀이하지 않는다). 두 설정은 이 단계가 돌 때 읽는다.
    const retryKey = head ?? '-';
    const { verify_retry_max: retryMax, verify_timeout_ask_at: askAt } = getSettings(this.db);
    for (const cmd of briefsOnly ? [] : verify) {
      const run = async (note?: (r: ShResult, passed: boolean) => string | null) => {
        const outPath = join(dir, `${++n}.log`);
        // 검증 명령은 runs에 적히지 않는다. 명령을 돌릴 때마다 새 표식을 쓴다.
        const mark = newId('vrf');
        const r = await this.verifySh(t, project, mark, cmd, { cwd, env: { ...env, [RUN_MARK]: mark }, outPath, timeoutMs: project.stage_timeout_min * 60_000, signal });
        await this.sweepLeftovers(mark, { task_id: t.id, project_id: project.id, run_id: null, command: cmd });
        if (r.aborted) return null;
        const passed = r.code === 0 && !r.timedOut;
        const extra = note?.(r, passed) ?? null;
        addEvidence(this.db, { task_id: t.id, project_id: project.id, kind: 'verify', command: cmd, cwd, revision: head, exit_code: r.code, passed, output_sha256: r.sha256, output_path: outPath, duration_ms: r.durationMs, note: [r.timedOut ? '제한 시간 초과' : (r.spawnError ?? null), extra].filter(Boolean).join(' · ') || null });
        emit(this.db, { type: 'verify.result', actor: 'engine', task_id: t.id, project_id: project.id, message: `검증 \`${cmd}\` → ${passed ? '통과' : `실패(종료 코드 ${r.code})`}${extra ? ` · ${extra}` : ''}`, data: { passed, exit_code: r.code } });
        return { r, passed, failures: passed ? [] : parseTestFailures(fullOutput(outPath, r.output)) };
      };
      let cur = await run();
      if (!cur) return;
      if (cur.passed) continue;
      let base: Row | null | undefined;
      if (verifyRetriesUsed(t.flags, retryKey) < retryMax) {
        // 부하로 흔들린 실패인지 본다: 같은 커밋이 이 명령을 통과한 적이 있거나, 제한 시간 초과이거나,
        // 기준 브랜치에서도 실패하는데 그 기준 커밋이 이 명령을 통과한 기록이 있으면 사람에게 묻기 전에 그 명령만 다시 돌린다(설정 verify_retry_max번까지).
        let why = this.flakyReason(t, project, cmd, head, cur.r.timedOut, cur.failures);
        if (!why && isGit) {
          base = await this.baseline(t, project, baseTip!, cmd, signal);
          if (signal.aborted || this.cutOff(t.id)) return;
          if (base && !base.passed && this.passedOn(project, baseTip!, cmd)) why = `기준에서도 실패했지만 기준 커밋 ${baseTip!.slice(0, 8)}이(가) 이 명령을 통과한 기록이 있음`;
        }
        const first = cur.failures;
        const names = first.slice(0, FLAKY_NAMES_MAX).map((f) => f.name);
        let passedAgain = false;
        // 이 커밋에서 쓸 수 있는 만큼 그 명령만 다시 돌린다. 통과하면 멈춘다.
        while (why && verifyRetriesUsed(t.flags, retryKey) < retryMax) {
          // DB의 지금 flags에서 올린다(엔진이 들고 있는 t.flags가 낡았어도 다른 쓰기를 덮지 않게).
          const used = this.db.tx(() => {
            const fresh = getTask(this.db, t.id).flags;
            t.flags = { ...fresh, ...bumpVerifyRetry(fresh, retryKey) };
            setTaskFields(this.db, t.id, { flags: JSON.stringify(t.flags) });
            return verifyRetriesUsed(t.flags, retryKey);
          });
          const nth = retryMax > 1 ? ` (이 커밋에서 ${used}/${retryMax}번째)` : '';
          emit(this.db, { type: 'verify.retry', actor: 'engine', task_id: t.id, project_id: project.id, message: `검증 \`${cmd}\` 실패 → 흔들림 의심(${why}) · 그 명령만 한 번 다시 돌림${nth}`, data: { command: cmd, revision: head, why, count: used, max: retryMax } });
          const reason = why;
          const again = await run((_r, ok) => ok ? `첫 번째 실패 → 다시 돌려 통과 (${reason})${names.length ? ` · 첫 번째에 떨어진 시험: ${names.join(', ')}` : ''}` : `다시 돌려도 실패 (${reason})${nth}`);
          if (!again) return;
          if (again.passed) {
            recordFlaky(this.db, { task_id: t.id, project_id: project.id, command: cmd, revision: head, why, failures: first });
            passedAgain = true;
            break;
          }
          cur = again;
        }
        if (passedAgain) continue;
      }
      const r = cur.r;
      if (isGit) {
        // 기준 브랜치에서도 실패하는지 본다. 원래 깨져 있던 것을 작업자 탓으로 돌려 재시도를 태우지 않는다(N-08).
        if (base === undefined) base = await this.baseline(t, project, baseTip!, cmd, signal);
        if (signal.aborted || this.cutOff(t.id)) return;
        if (base && !base.passed) {
          if (t.flags.baseline_override) {
            emit(this.db, { type: 'verify.baseline', actor: 'engine', task_id: t.id, project_id: project.id, message: `\`${cmd}\`는 기준 브랜치에서도 실패 — 사용자 승인으로 넘어감`, data: {} });
            continue;
          }
          if (!t.flags.baseline_expected) {
            setTaskFields(this.db, t.id, { feedback: `시스템이 돌린 검증 명령이 실패했습니다(기준 브랜치에서도 실패하던 명령).\n명령: ${cmd}\n종료 코드: ${r.code}\n출력(끝부분):\n${tail(r.output, 4000)}` });
            const options = [
              { id: 'override', label: '무시하고 진행', effect: '기준에서도 실패하는 명령은 넘어간 것으로 기록하고 다음 단계로 갑니다.' },
              { id: 'fix', label: '이 작업이 고칠 대상', effect: '이 실패를 고치는 것이 작업 목표라고 보고, 통과할 때까지 작업자에게 다시 맡깁니다.' },
              { id: 'reverify', label: '검증만 다시', effect: '작업자를 다시 돌리지 않고 검증만 다시 합니다. 기준 브랜치를 따로 고쳤다면 작업 브랜치를 그 위로 다시 올린 뒤 검증합니다. 또 기준에서도 실패하면 이 확인 요청이 다시 옵니다.' },
              OPT_CANCEL,
            ];
            this.ask(t, project, {
              kind: 'baseline_broken', title: '기준 브랜치에서 이미 실패하는 검증', reason: `검증 \`${cmd}\`가 기준 ${project.base_branch}(${baseTip!.slice(0, 8)})에서도 실패`,
              body: askBody({
                ask: '기준 브랜치에서도 실패하는 검증을 어떻게 할지 정해 주세요',
                before: `작업자가 작업을 마쳐 검증 명령을 돌렸고, 실패해서 기준 브랜치(${project.base_branch})에서도 같은 명령을 돌려 봤습니다.`,
                problem: '이 작업의 변경과 무관하게 기준 브랜치가 이미 이 검증에 실패합니다. 작업자에게 재시도를 시켜도 풀리지 않을 수 있어 먼저 묻습니다.',
                detail: `${failureHeadline(cur.failures, r)}\n\n명령: ${cmd}\n작업 브랜치 출력(끝부분):\n${tail(r.output, 1500)}`,
              }, options),
              options,
            });
            return;
          }
        }
      }
      const feedback = `시스템이 돌린 검증 명령이 실패했습니다.\n명령: ${cmd}\n종료 코드: ${r.code}${r.timedOut ? ' (제한 시간 초과)' : ''}\n출력(끝부분):\n${tail(r.output, 4000)}`;
      // 시간 초과뿐인 실패(기계가 바쁠 때 흔함)는 작업자가 고칠 것이 아니다 — 시도 횟수를 쓰지 않고 검증만 다시 한다.
      // 명령 전체가 제한 시간을 넘었어도 단언 실패가 하나라도 찍혔으면 시간 초과뿐이 아니다(isTimeoutOnlyFailure) — 작업자에게 간다.
      // 기준에서도 실패한 경우(이 작업이 고칠 대상으로 표시됨)는 작업자 몫이라 여기서 빼고 지금 길로 간다.
      if (isTimeoutOnlyFailure(r.timedOut, cur.failures) && !(base && !base.passed)) {
        const count = (t.flags.verify_timeout_sha === retryKey ? Number(t.flags.verify_timeout_count) || 0 : 0) + 1;
        const flags = { verify_timeout_sha: retryKey, verify_timeout_count: count };
        const kindKo = r.timedOut ? '명령이 제한 시간을 넘음' : '떨어진 시험이 모두 시간 초과';
        if (count < askAt) {
          addEvidence(this.db, { task_id: t.id, project_id: project.id, kind: 'note', command: cmd, cwd, revision: head, passed: false, note: `시간 초과뿐인 실패(${kindKo}) — 작업자에게 돌려보내지 않고 검증만 다시 (같은 커밋에서 ${count}번째, ${askAt}번째에 확인 요청)` });
          emit(this.db, { type: 'verify.timeout_requeue', actor: 'engine', task_id: t.id, project_id: project.id, message: `검증 \`${cmd}\` 시간 초과로만 실패(${kindKo}) → 검증만 다시 (${count}번째)`, data: { command: cmd, revision: head, count } });
          // 검증 차례를 맨 뒤로 다시 선다(verify_since) — 같은 저장소의 다른 검증이 끝난 뒤에 돈다.
          this.to(t, 'queued', 'verify', `검증 \`${cmd}\`가 시간 초과로만 실패 → 시도 횟수를 쓰지 않고 검증만 다시 (${count}번째)`, { verify_since: now() }, flags);
          return;
        }
        t.flags = { ...t.flags, ...flags };
        setTaskFields(this.db, t.id, { flags: JSON.stringify(t.flags), feedback });
        const options = [
          { id: 'reverify', label: '검증만 다시', effect: '작업자를 다시 돌리지 않고 검증만 다시 합니다. 시간 초과 횟수는 0부터 다시 셉니다.' },
          { id: 'fix', label: '작업자에게 돌려보내기', effect: '작업자의 변경이 멈춤을 만든 것으로 보고, 실패 내용을 붙여 작업자에게 다시 맡깁니다. 시도 횟수가 하나 오릅니다.' },
          OPT_CANCEL,
        ];
        this.ask(t, project, {
          kind: 'verify_timeout', title: '검증이 시간 초과로만 계속 떨어짐', reason: `검증 \`${cmd}\`가 같은 커밋에서 ${count}번 시간 초과로만 실패`,
          body: askBody({
            ask: '시간 초과로만 떨어지는 검증을 어떻게 할지 정해 주세요',
            before: `작업자가 작업을 마쳐 검증 명령을 돌렸고, 시간 초과로만 떨어져 작업자에게 돌려보내지 않고 검증만 다시 했습니다(같은 커밋에서 ${count}번).`,
            problem: `검증이 시간 초과로만 계속 떨어집니다(${kindKo}). 기계가 바빠서일 수도, 작업자의 변경이 멈춤을 만들었을 수도 있습니다.`,
            detail: `${failureHeadline(cur.failures, r)}\n\n명령: ${cmd}\n출력(끝부분):\n${tail(r.output, 1500)}`,
          }, options),
          options,
        });
        return;
      }
      this.failAttempt(t, project, 'verify_failed', `검증 실패: ${cmd}`, feedback);
      return;
    }
    if (!briefsOnly && !verify.length) {
      addEvidence(this.db, { task_id: t.id, project_id: project.id, kind: 'note', command: '(검증 명령 없음)', cwd, revision: head, passed: true, note: '프로젝트에 검증 명령이 없어 실행 증거 없이 넘어갑니다. 프로젝트 설정에서 검증 명령을 지정하세요.' });
    }
    if (carried) {
      const msg = `승인 뒤 기준이 앞서 가 다시 올림 · 변경 내용 같음 · 검증 통과 → 반영`;
      addEvidence(this.db, { task_id: t.id, project_id: project.id, kind: 'note', command: '반영 승인 이어받기', cwd, revision: head, passed: true, note: `${msg} (승인한 커밋 ${approvedFrom?.slice(0, 8)} → 다시 올린 커밋 ${head!.slice(0, 8)}, 커밋별 패치 지문 ${approvedPatches!.length}개 같음)` });
      this.to(t, 'queued', 'merge', `${msg} (리뷰 · 승인을 다시 거치지 않음)`, undefined, { approval_carried_sha: head });
      return;
    }
    const review = project.reviewer_profile_id && !t.flags.review_overridden;
    this.to(t, 'queued', review ? 'review' : 'merge', `${briefsOnly ? '검증 건너뜀(나누기 지시서만 바뀜)' : `검증 통과 (${verify.length}개 명령)`} → ${review ? '독립 리뷰' : '반영'}`);
  }

  /**
   * 검증 명령 하나를 돌리며 조용함 감시 표(verifyRuns)에 올려 둔다 — 표식이 실행 id 대신, 마지막 출력 시각이 마지막 활동. 끝나면 뺀다.
   * label은 확인함 · 사건에 보일 명령 글, cmd는 실제로 돌릴 명령(주지 않으면 label).
   */
  private async verifySh(t: Row, project: Row, mark: string, label: string, opts: Parameters<typeof sh>[1], cmd: string = label): Promise<ShResult> {
    const at = now();
    const entry: QuietRun = { key: mark, stage: 'verify', task_id: t.id, project_id: project.id, run_id: null, mark, command: label, started_at: at, last_activity: at, stage_timeout_min: project.stage_timeout_min };
    this.verifyRuns.set(mark, entry);
    let r: ShResult;
    try {
      r = await sh(cmd, { ...opts, onOutput: () => { entry.last_activity = now(); } });
    } finally {
      this.verifyRuns.delete(mark);
      // 이 명령의 조용함 항목을 지금 닫는다 — 다음 명령이 시작된 뒤 낡은 항목에서 고른 것이 새 명령에 닿지 않게(src/core/quiet-run.ts endQuietRun).
      try {
        endQuietRun(this.db, mark, now());
      } catch {}
    }
    // 명령이 스스로 끝났지만 그 사이 작업이 실행 중이 아니게 됐으면(확인함에서 다시 시도 · 취소를 골라 엔진이 멈추기 전에 끝남) 결과를 버린다 — 멈춘 것과 같게.
    if (!r.aborted && this.superseded(t, 'verify', { command: label })) return { ...r, aborted: true };
    return r;
  }

  /**
   * 실행(작업 · 검토 실행, 검증 명령)이 끝났을 때 작업이 더는 실행 중이 아닌가 — 확인함에서 다시 시도 · 취소를 골라 상태가 바뀌었는데
   * 엔진 틱이 멈추기 전에 실행이 스스로 끝난 경우다. 그렇다면 결과를 버린다고 사건(run.superseded)으로 남기고 true.
   */
  private superseded(t: Row, stage: string, data: Row): boolean {
    // 세움 횟수도 본다(cutOff) — 틱 사이에 세웠다 바로 이어 간 경우 상태는 대기열이고, 작업자를 바꿨으면 그 뒤로도 값이 다르다.
    if (!this.cutOff(t.id)) return false;
    const status = this.db.get<{ status: string }>('SELECT status FROM tasks WHERE id = ?', t.id)?.status;
    const moved = status === 'running' || this.seqMoved(t.id);
    emit(this.db, { type: 'run.superseded', actor: 'engine', task_id: t.id, project_id: t.project_id, message: `${STAGE_LABEL[stage as Stage] ?? stage} 실행이 스스로 끝났지만 그 사이 작업이 ${moved ? '세워졌거나 작업자가 바뀜' : status === 'queued' ? '다시 대기열에 섬' : `실행 중이 아님(${status})`} → 이 실행의 결과와 후속 처리를 버림`, data: { stage, status: status ?? null, ...(moved ? { paused: true } : {}), ...data } });
    return true;
  }

  /** 프로젝트·커밋·명령별 기준 결과. 한 번 돌린 결과를 다시 쓴다. */
  private baseline(t: Row, project: Row, sha: string, cmd: string, signal: AbortSignal): Promise<Row | null> {
    return this.serial(`baseline:${project.id}`, async () => {
      const cached = this.db.get("SELECT * FROM evidence WHERE project_id = ? AND kind = 'baseline' AND revision = ? AND command = ?", project.id, sha, cmd);
      if (cached) return cached;
      const path = join(this.home, 'worktrees', `_baseline_${project.id}`);
      const r0 = existsSync(path) ? g.git(path, ['checkout', '--detach', '-f', sha]) : g.git(project.path, ['worktree', 'add', '--detach', path, sha]);
      if (!r0.ok) return null;
      const outPath = join(this.home, 'evidence', `_baseline_${project.id}`, `${sha.slice(0, 12)}-${newId('b')}.log`);
      const mark = newId('vrf');
      const r = await this.verifySh(t, project, mark, `${cmd} (기준 브랜치)`, { cwd: path, env: workerEnv(this.home, project.path, { [RUN_MARK]: mark }), outPath, timeoutMs: project.stage_timeout_min * 60_000, signal }, cmd);
      await this.sweepLeftovers(mark, { task_id: null, project_id: project.id, run_id: null, command: cmd });
      if (r.aborted) return null;
      const id = addEvidence(this.db, { task_id: null, project_id: project.id, kind: 'baseline', command: cmd, cwd: path, revision: sha, exit_code: r.code, passed: r.code === 0 && !r.timedOut, output_sha256: r.sha256, output_path: outPath, duration_ms: r.durationMs });
      return this.db.get('SELECT * FROM evidence WHERE id = ?', id)!;
    });
  }

  /** 다시 돌려 볼 까닭(없으면 null): 같은 작업의 같은 커밋이 이 명령을 통과한 기록이 있음 · 제한 시간 초과. */
  private flakyReason(t: Row, project: Row, cmd: string, head: string | null, timedOut: boolean, failures: TestFailure[]): string | null {
    if (head && this.db.get("SELECT 1 FROM evidence WHERE task_id = ? AND kind = 'verify' AND revision = ? AND command = ? AND passed = 1", t.id, head, cmd)) return `같은 커밋 ${head.slice(0, 8)}이(가) 이 명령을 통과한 기록이 있음`;
    if (isTimeoutFailure(timedOut, failures)) return timedOut ? '명령이 제한 시간을 넘음' : '떨어진 시험이 모두 시간 초과';
    return null;
  }

  /** 이 커밋 위에서 이 명령이 통과한 기록(다른 작업의 검증 · 기준 결과 포함)이 있는가. */
  private passedOn(project: Row, sha: string, cmd: string): boolean {
    return Boolean(this.db.get("SELECT 1 FROM evidence WHERE project_id = ? AND revision = ? AND command = ? AND passed = 1 AND kind IN ('verify','baseline')", project.id, sha, cmd));
  }

  /**
   * 같은 저장소(projects.path)의 검증은 설정 verify_parallel개까지만 같이 돈다. 먼저 검증 단계에 들어온 작업(verify_since)이 먼저 돈다.
   * 기다려야 하면 사유를 적고 true. 기다리는 동안 작업은 대기열에 그대로 있고 실행 슬롯을 잡지 않는다.
   */
  private verifyWait(id: string): boolean {
    const t = this.db.get('SELECT t.id, t.stage, t.status_reason, t.verify_since, t.created_at, p.path FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = ?', id);
    if (!t || t.stage !== 'verify') return false;
    const limit = getSettings(this.db).verify_parallel;
    const others = this.db.all("SELECT t.id, t.status, t.verify_since, t.created_at, t.flags FROM tasks t JOIN projects p ON p.id = t.project_id WHERE p.path = ? AND t.stage = 'verify' AND t.status IN ('running','queued') AND t.id != ?", t.path, id);
    const since = (r: Row) => r.verify_since ?? r.created_at;
    const running = others.filter((o) => o.status === 'running');
    // 같은 파일 겹침으로 기다리는 작업(flags.overlap_wait — overlapWait)은 앞선 검증 차례로 세지 않는다: 그 작업이 다른 작업의 검증까지 막지 않게.
    const ahead = others.filter((o) => o.status === 'queued' && !parseJson<Row>(o.flags, {}).overlap_wait && (since(o) < since(t) || (since(o) === since(t) && o.id < t.id))).sort((a, b) => since(a) - since(b));
    if (running.length + ahead.length < limit) return false;
    const reason = `다른 작업의 검증이 끝나기를 기다림(${[...running, ...ahead].map((o) => o.id).join(', ')})`;
    if (t.status_reason !== reason) {
      setTaskFields(this.db, id, { status_reason: reason });
      emit(this.db, { type: 'verify.waiting', actor: 'engine', task_id: id, message: reason, data: { running: running.map((o) => o.id), ahead: ahead.map((o) => o.id), limit } });
    }
    return true;
  }

  /**
   * 고치는 파일이 겹치는 작업을 기다려야 하면 사유를 적고 true(src/core/overlap.ts — 작업 단계는 고칠 영역, 검증 단계는 바뀐 파일).
   * 작업은 대기열에 그대로 있고 실행 슬롯을 잡지 않는다. 사유 · 사건(task.overlap)은 사유가 바뀔 때만 쓴다(verifyWait · parallelWait와 같다).
   * 확인 필요로 오래 선 앞선 작업을 건너뛰었으면 그 작업마다 한 번 task.overlap_waived를 남긴다(flags.overlap_waived).
   * 기다리는 동안 flags.overlap_wait에 상대를 적어 둔다 — verifyWait가 이 작업을 앞선 검증 차례로 세지 않게. 풀리면 지운다.
   * 영역으로 기다리기 시작한 때는 flags.overlap_wait_since에 적는다(상한 overlap_wait_max_min을 서버를 다시 띄워도 이어 세게). 풀리면 지운다.
   * 공용 파일뿐이라서 · 상한이 지나서 넘긴 앞선 작업은 상대마다 한 번 task.overlap_passed를 남기고 flags.overlap_passed에 적는다
   * — 작업 단계의 첫 실행 지시 앞에 사정 문단(overlapPassNotice)을 붙이고 iris task show · status가 보인다.
   */
  private overlapWait(id: string, ctx: OverlapContext, probe = false, peekTouches?: string[]): { wait: true } | { wait: false; passed: OverlapPass[] } {
    // 짧은 칸만 읽는다(틱마다 대기열 작업마다 부른다 — 본문 · 결과 글은 읽지 않는다).
    const row = this.db.get('SELECT id, project_id, status_reason, flags FROM tasks WHERE id = ?', id);
    if (!row) return { wait: false, passed: [] };
    const t: Row = { ...row, flags: parseJson<Row>(row.flags, {}) };
    // 이 틱에서 임시로 읽은 · 방금 확정한 지시서의 touches: 줄까지 보게 이 작업의 칸은 지금 값으로 고쳐 둔다.
    // peekTouches(기다리는 동안 임시로 읽은 지시서의 영역)는 판정에만 쓰고 flags에는 싣지 않는다.
    refreshOverlapTask(ctx, peekTouches ? { ...t, flags: { ...t.flags, touches: peekTouches } } : t);
    const r = overlapCheck(ctx, id, (other) => {
      const st = orderState(this.db, other);
      return !st.blocked && !st.cancelled.length;
    });
    let flags: Row = t.flags;
    // 넘김(공용 파일 · 상한)은 여기서 적지 않는다 — 실제로 시작할 때(claim) 확정한다. 검증 차례 · 동시 수에 막혀 시작하지 못한 작업이 "같이 시작"으로 세지지 않게.
    const passedKnown: OverlapPass[] = Array.isArray(flags.overlap_passed) ? flags.overlap_passed : [];
    const passed = (r.passed ?? []).filter((p) => !passedKnown.some((k) => k.with === p.with)).map((p) => ({ ...p, ...(p.why === 'cap' ? { max_min: ctx.waitMaxMin } : {}) }));
    if (!r.wait) {
      if (probe) {
        // 자리가 없어도 영역 겹침이 풀렸으면(넘길 것도 없으면) 지난 기다림 시각을 지운다 — 뒤에 다른 겹침이 생기면 처음부터 센다.
        if (!passed.length && !(r.passed ?? []).length && flags.overlap_wait_since != null) setTaskFields(this.db, id, { flags: JSON.stringify({ ...flags, overlap_wait_since: null }) });
        return { wait: false, passed };
      }
      const known: string[] = Array.isArray(flags.overlap_waived) ? flags.overlap_waived : [];
      const fresh = r.waived.filter((w) => !known.includes(w));
      for (const w of fresh) {
        emit(this.db, {
          type: 'task.overlap_waived', actor: 'engine', task_id: id, project_id: t.project_id,
          message: `겹치는 영역을 고치는 ${w}가 확인 필요로 ${ctx.staleMin}분 넘게 서 있어 기다리지 않고 시작`,
          data: { with: w, stale_min: ctx.staleMin },
        });
      }
      if (fresh.length) flags = { ...flags, overlap_waived: [...known, ...fresh] };
      // 기다림 표시는 지운다(검증 차례를 막지 않게). 기다리기 시작한 때는 넘김이 남아 있으면 시작할 때까지 둔다 — 시작하지 못하고 다시 기다려도 상한을 처음부터 세지 않게.
      const keepSince = passed.length > 0 || (r.passed ?? []).length > 0;
      const clearSince = !keepSince && flags.overlap_wait_since != null;
      if (fresh.length || flags.overlap_wait || clearSince) setTaskFields(this.db, id, { flags: JSON.stringify({ ...flags, overlap_wait: null, ...(clearSince ? { overlap_wait_since: null } : {}) }) });
      return { wait: false, passed };
    }
    const w = r.wait;
    if (probe) {
      // 자리가 없거나 큐가 멈춘 동안은 기다리기 시작한 때만 적는다 — 사유 글(큐 멈춤 등)과 사건은 시작을 따지는 틱이 쓴다.
      if (w.kind === 'touches' && typeof flags.overlap_wait_since !== 'number') setTaskFields(this.db, id, { flags: JSON.stringify({ ...flags, overlap_wait_since: ctx.at }) });
      return { wait: true };
    }
    const reason = overlapReason(w, undefined, ctx.waitMaxMin);
    const mark = { kind: w.kind, with: w.with };
    const markChanged = JSON.stringify(flags.overlap_wait ?? null) !== JSON.stringify(mark);
    // 영역으로 기다리기 시작한 때(처음 한 번). 같은 파일(B) 기다림은 상한이 없다.
    const sinceNew = w.kind === 'touches' && typeof flags.overlap_wait_since !== 'number';
    if (sinceNew) flags = { ...flags, overlap_wait_since: ctx.at };
    const knownWaived: string[] = Array.isArray(flags.overlap_waived) ? flags.overlap_waived : [];
    const freshWaived = r.waived.filter((x) => !knownWaived.includes(x));
    for (const x of freshWaived) {
      emit(this.db, {
        type: 'task.overlap_waived', actor: 'engine', task_id: id, project_id: t.project_id,
        message: `겹치는 영역을 고치는 ${x}가 확인 필요로 ${ctx.staleMin}분 넘게 서 있어 기다리지 않고 시작`,
        data: { with: x, stale_min: ctx.staleMin },
      });
    }
    if (freshWaived.length) flags = { ...flags, overlap_waived: [...knownWaived, ...freshWaived] };
    if (t.status_reason !== reason || markChanged || freshWaived.length || sinceNew) {
      setTaskFields(this.db, id, { ...(t.status_reason !== reason ? { status_reason: reason } : {}), flags: JSON.stringify({ ...flags, overlap_wait: mark }) });
    }
    if (t.status_reason !== reason) {
      emit(this.db, {
        type: 'task.overlap', actor: 'engine', task_id: id, project_id: t.project_id, message: reason,
        data: w.kind === 'touches' ? { kind: 'touches', with: w.with, globs: w.globs } : { kind: 'files', with: w.with, files: w.files.slice(0, 50) },
      });
    }
    return { wait: true };
  }

  /**
   * 시작할 수 없는 동안(실행 슬롯이 다 참 · 큐 멈춤) 작업 단계 작업의 영역 기다림이 시작된 때만 적는다 — 시작 · 넘김 확정 · 사유 글 · 확인함 묻기는 하지 않는다.
   * 슬롯만 찬 동안에는 지시문 파일(--brief)의 touches: 줄을 임시로 읽어(peekBriefTouches — 저장하지 않는다) 영역으로 본다.
   * 본문 · 영역은 실제로 시작하기 직전 loadBriefOrAsk(loadBrief)가 그때의 최신 지시서로 확정한다 — 기다리는 사이 지시서를 고쳐도 새 것으로 돈다.
   * 못 읽으면 조용히 넘어간다(시작을 따지는 틱이 확인함에 묻는다). 큐가 멈춘 동안에는 지시문을 읽지 않는다.
   */
  private overlapProbe(id: string, ctx: OverlapContext, readBriefFile: boolean): void {
    const row = this.db.get<{ stage: string; brief_path: string | null; flags: string | null }>('SELECT stage, brief_path, flags FROM tasks WHERE id = ?', id);
    if (!row || row.stage !== 'work') return;
    const st = orderState(this.db, id);
    if (st.blocked || st.cancelled.length) return;
    let touches: string[] | undefined;
    if (row.brief_path && !parseJson<Row>(row.flags, {}).brief_sha) {
      if (!readBriefFile) return;
      const peek = peekBriefTouches(this.db, id);
      if (!peek.ok) return;
      if (peek.touches) touches = peek.touches;
    }
    this.overlapWait(id, ctx, true, touches);
  }

  /**
   * 실제로 시작한 작업의 겹침 넘김을 확정한다(claim의 같은 트랜잭션 안에서 부른다): 상대마다 한 번 task.overlap_passed를 남기고
   * flags.overlap_passed에 적는다. 넘긴 것이 있든 없든 시작했으니 영역 기다림 표시 · 시작한 때는 지운다.
   */
  private commitOverlapPass(id: string, passed: OverlapPass[]): void {
    const row = this.db.get('SELECT project_id, flags FROM tasks WHERE id = ?', id);
    if (!row) return;
    const flags = parseJson<Row>(row.flags, {});
    const known: OverlapPass[] = Array.isArray(flags.overlap_passed) ? flags.overlap_passed : [];
    const fresh = passed.filter((p) => !known.some((k) => k.with === p.with));
    for (const p of fresh) {
      emit(this.db, {
        type: 'task.overlap_passed', actor: 'engine', task_id: id, project_id: row.project_id,
        message: `${p.with}와 고칠 영역(${p.globs.join(', ')})이 겹치지만 ${overlapPassWhyText(p.why, p.max_min)} — 기다리지 않고 같이 시작`,
        data: { with: p.with, why: p.why, globs: p.globs, ...(p.why === 'cap' ? { max_min: p.max_min } : {}) },
      });
    }
    if (!fresh.length && flags.overlap_wait == null && flags.overlap_wait_since == null) return;
    setTaskFields(this.db, id, { flags: JSON.stringify({ ...flags, ...(fresh.length ? { overlap_passed: [...known, ...fresh] } : {}), overlap_wait: null, overlap_wait_since: null }) });
  }

  /**
   * 바뀐 파일이 작업에 적어 둔 고칠 영역(flags.touches) 밖인지 견준다(src/core/overlap.ts의 outsideTouchesNote — 공용 파일은 밖으로 치지 않는다).
   * 밖의 목록이 지난번과 달라졌으면 flags에 실을 값을 돌려주고, 비지 않았으면 사건 task.outside_touches를 남긴다. 같으면 null.
   * 기록만 한다 — 작업을 막거나 되돌리거나 차례 판정을 바꾸지 않는다. 영역을 적지 않은 작업은 대상이 아니다.
   */
  private noteOutsideTouches(t: Row, project: Row, files: string[]): Row | null {
    const flags = getTask(this.db, t.id).flags ?? {};
    const shared: string[] = Array.isArray(project.shared_files) ? project.shared_files : parseJson<string[]>(project.shared_files, []);
    const n = outsideTouchesNote(flags, files, shared);
    if (!n || !n.changed) return null;
    if (n.outside.length) {
      emit(this.db, {
        type: 'task.outside_touches', actor: 'engine', task_id: t.id, project_id: project.id,
        message: `적어 둔 고칠 영역(${(flags.touches as string[]).join(', ')}) 밖을 고침: ${outsideTouchesText(n.outside)} — 기록만 함`,
        data: { files: n.outside.slice(0, 10), count: n.outside.length, touches: flags.touches },
      });
    }
    return n.flags;
  }

  /** 이 엔진이 돌리고 있는 작업들(전역 슬롯이 세는 것과 같다)과 그 프로젝트. */
  private activeHolders(): LimitHolder[] {
    const ids = [...this.active.keys()];
    if (!ids.length) return [];
    return this.db.all<LimitHolder>(`SELECT id, project_id FROM tasks WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids);
  }

  /**
   * 프로젝트 · 저장소 동시 수에 닿았으면 사유를 적고 true. 작업은 대기열에 그대로 있고 실행 슬롯을 잡지 않는다.
   * 사유 · 사건은 사유가 바뀔 때만 쓴다(verifyWait와 같다) — 틱마다 쌓지 않는다.
   */
  private parallelWait(task: LimitHolder, limits: LimitConfig, holders: LimitHolder[]): boolean {
    const w = limitWait(limits, task, holders);
    if (!w) return false;
    const reason = limitReason(w);
    if (this.db.get<{ status_reason: string }>('SELECT status_reason FROM tasks WHERE id = ?', task.id)?.status_reason !== reason) {
      setTaskFields(this.db, task.id, { status_reason: reason });
      emit(this.db, { type: 'parallel.waiting', actor: 'engine', task_id: task.id, project_id: task.project_id, message: `${reason}(도는 작업: ${w.holders.join(', ')})`, data: { scope: w.scope, limit: w.limit, holders: w.holders } });
    }
    return true;
  }

  private serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.chains.set(key, next.catch(() => {}));
    return next;
  }

  // ───────────────────────── 단계: 독립 리뷰 ─────────────────────────

  private async stageReview(t: Row, project: Row, signal: AbortSignal): Promise<void> {
    const reviewer = project.reviewer_profile_id ? this.profile(project.reviewer_profile_id) : null;
    if (!reviewer) {
      this.to(t, 'queued', 'merge', '리뷰어가 지정돼 있지 않아 리뷰를 건너뜀');
      return;
    }
    if (reviewer.id === t.profile_id) throw new Error('리뷰어가 작업자와 같은 프로필입니다. 자기 리뷰는 인정하지 않습니다.');
    const worker = this.profile(t.profile_id);
    const cwd = this.workspace(t, project);
    const isGit = project.kind === 'git';
    const baseTip = isGit ? g.revParse(project.path, `refs/heads/${project.base_branch}`)! : null;
    // 검증 뒤에 기준 브랜치가 앞으로 갔으면 낡은 기준에서 갈라진 나무를 보이지 않는다.
    // 리뷰어를 띄우지 않고 검증으로 되돌린다 — 검증 단계가 기준 위로 다시 올리고(충돌이면 작업자에게) 검증한 뒤 다시 리뷰로 온다.
    // 회차 · 시도 횟수는 그대로 둔다.
    if (isGit && !g.isAncestor(cwd, baseTip!, 'HEAD')) {
      const oldBase = (t.base_sha as string | null) ?? g.mergeBase(cwd, baseTip!, 'HEAD');
      emit(this.db, {
        type: 'review.rebased', actor: 'engine', task_id: t.id, project_id: project.id,
        message: `검토 전에 기준 ${project.base_branch}가 ${oldBase?.slice(0, 8) ?? '?'} → ${baseTip!.slice(0, 8)}로 앞으로 감 → 리뷰어를 띄우지 않고 검증으로 되돌림`,
        data: { old_base: oldBase, new_base: baseTip },
      });
      this.to(t, 'queued', 'verify', '검토 전에 기준 브랜치가 앞으로 감 → 기준 위로 다시 올려 검증');
      return;
    }
    const fork = isGit ? (g.mergeBase(cwd, baseTip!, 'HEAD') ?? baseTip!) : null;
    const round = t.review_round + 1;
    const open = openBlockingFindings(this.db, t.id);
    const evidence = this.db.all("SELECT * FROM evidence WHERE task_id = ? AND kind = 'verify' AND revision IS ?", t.id, t.head_sha);
    const rules = this.rulesFor(t, project, 'review');
    // 사용자가 이 작업에 대해 정한 것(사용자가 쓴 추가 지시 · 확인함 메모만). 검토자가 결정과 어긋나는 지적을 되풀이하지 않게 싣는다.
    const userSec = decisionsSection(userDecisions(this.db, t.id));
    // 에이전트(사용자를 대신해 CLI로 Iris를 부리는 AI)가 적은 코멘트 · 확인함 메모는 사용자 결정이 아니다 — 따로 "에이전트 의견" 절로 싣는다.
    const agentNoteSec = agentNoteSection(agentNoteDecisions(this.db, t.id));
    // 나누기가 건 작업의 변경이 지시서뿐이면(split) 지시서로 검토하게 한다. 구현이 섞였거나(mixed) 바로 했으면(direct) 지금처럼 구현으로 검토한다.
    const changed = isGit && t.then_briefs?.auto ? g.changedFiles(cwd, baseTip!, 'HEAD') : [];
    const splitReview = isGit && t.then_briefs?.auto && splitOutcome(t.id, changed) === 'split' ? { taskId: t.id, files: splitBriefs(t.id, changed) } : null;
    const prompt = buildReviewPrompt({
      task: t, project, reviewer, round, open, evidence, rules: rules.text, decisions: userSec.text, agentNotes: agentNoteSec.text, split: splitReview,
      diff: isGit ? g.diffText(cwd, baseTip!, 'HEAD', 120_000) : '(git 프로젝트가 아니라 diff가 없습니다. 작업 폴더를 직접 읽어라.)',
      stat: isGit ? g.diffStat(cwd, baseTip!) : '',
      fork: fork?.slice(0, 8) ?? null,
    });
    // 리뷰를 시작할 때 이미 작업 폴더에 커밋 안 한 변경이 있거나 HEAD가 다르면(리뷰 중에 세웠다 이어 간 경우 등) 끝난 뒤 되돌리지 않는다.
    // 되돌리면 세우기 전부터 있던 변경까지 지운다 — 세우기 · 이어 가기는 작업 폴더의 파일을 아무것도 지우거나 되돌리지 않는다(사용자 결정 "정리기능 빼줘").
    const keepWorkspace = isGit && Boolean(t.head_sha) && existsSync(cwd) && (g.revParse(cwd, 'HEAD') !== t.head_sha || g.isDirty(cwd));
    const out = await this.runAgent(t, project, reviewer, 'review', cwd, prompt, signal, (runId) => {
      rules.onStart(runId);
      if (userSec.text) {
        addEvidence(this.db, {
          task_id: t.id, project_id: project.id, kind: 'decisions', command: '이 실행에 실린 사용자 결정 — 검토자', revision: t.head_sha ?? null, passed: true,
          note: `사용자 결정 ${userSec.kept}건을 실음${userSec.dropped ? ` · 앞선 ${userSec.dropped}건은 길이 때문에 뺌` : ''}`,
        });
      }
    });
    // 리뷰어가 파일을 건드렸으면 되돌린다. 리뷰는 읽기 전용이다.
    // 다만 리뷰 중에 세워 끊긴 실행이면(세움 횟수가 다름) 되돌리지 않는다 — 세우기는 작업 폴더의 파일을 아무것도 지우거나 되돌리지 않는다(사용자 결정 "정리기능 빼줘").
    // 이어 가면 리뷰를 처음부터 하고, 그 리뷰를 시작할 때 이미 변경이 있었으면(keepWorkspace) 끝난 뒤에도 되돌리지 않는다.
    const changedNow = isGit && t.head_sha && existsSync(cwd) && !this.seqMoved(t.id) && (g.revParse(cwd, 'HEAD') !== t.head_sha || g.isDirty(cwd));
    if (changedNow && keepWorkspace) {
      emit(this.db, { type: 'review.revert_skipped', actor: 'engine', task_id: t.id, project_id: project.id, message: '리뷰를 시작할 때 이미 작업 폴더에 변경이 있어(세웠다 이어 간 경우 등) 리뷰 뒤에 되돌리지 않음 — 그 변경을 지우지 않는다', data: {} });
    } else if (changedNow) {
      g.git(cwd, ['reset', '--hard', t.head_sha]);
      g.git(cwd, ['clean', '-fd']);
      emit(this.db, { type: 'review.reverted', actor: 'engine', task_id: t.id, project_id: project.id, message: '리뷰어가 작업 폴더를 바꿔서 리뷰 전 상태로 되돌림', data: {} });
    }
    if (!out) return;
    const verdict = out.res.ok ? parseVerdict(out.res.finalText) : null;
    if (!verdict) {
      const fails = (t.flags.review_parse_failures ?? 0) + 1;
      const why = out.res.ok ? '리뷰어 출력에서 판정(JSON)을 읽을 수 없음' : `리뷰어 실행 실패: ${out.res.failureDetail ?? ''}`;
      // 묻기 전에 리뷰를 다시 돌리는 횟수(전역 설정, 이 단계가 돌 때 읽는다). 1이면 두 번째 실패에서 묻는다.
      if (fails > getSettings(this.db).review_parse_retries) {
        setTaskFields(this.db, t.id, { flags: JSON.stringify({ ...t.flags, review_parse_failures: fails }) });
        const options = [{ id: 'retry', label: '리뷰 다시', effect: '리뷰를 다시 실행합니다.' }, { id: 'skip', label: '리뷰 없이 진행', effect: '독립 리뷰를 건너뛴 것으로 기록하고 반영 단계로 갑니다.' }, OPT_CANCEL];
        this.ask(t, project, {
          kind: 'review_unparsable', title: '리뷰 판정을 얻지 못함', reason: `${why} (${fails}회)`,
          body: askBody({
            ask: '리뷰를 다시 할지, 리뷰 없이 진행할지 정해 주세요',
            before: `작업이 검증을 통과해 독립 리뷰를 ${fails}번 돌렸습니다.`,
            problem: `${why}. 판정을 추측해서 넘기지 않고 묻습니다(리뷰어 출력은 아래).`,
            detail: `리뷰어 출력(끝부분):\n${tail(out.res.finalText, 1500)}`,
          }, options),
          options,
        });
      } else this.to(t, 'queued', 'review', `${why} → 리뷰 다시 실행`, undefined, { review_parse_failures: fails });
      return;
    }

    const added: { id: string; text: string }[] = [];
    this.db.tx(() => {
      for (const id of verdict.resolved) this.db.run("UPDATE findings SET status = 'resolved', resolved_round = ? WHERE id = ? AND task_id = ? AND status = 'open'", round, id, t.id);
      if (verdict.verdict === 'pass') this.db.run("UPDATE findings SET status = 'resolved', resolved_round = ? WHERE task_id = ? AND severity = 'blocking' AND status = 'open'", round, t.id);
      else for (const text of verdict.blocking) {
        const id = newId('f');
        this.db.run('INSERT INTO findings (id, task_id, round, severity, text, created_at) VALUES (?,?,?,?,?,?)', id, t.id, round, 'blocking', text, now());
        added.push({ id, text });
      }
      for (const text of verdict.advisory) this.db.run('INSERT INTO findings (id, task_id, round, severity, text, created_at) VALUES (?,?,?,?,?,?)', newId('f'), t.id, round, 'advisory', text, now());
    });
    const remaining = openBlockingFindings(this.db, t.id);
    const sameAccount = out.account && worker?.account_id === out.account.id;
    addEvidence(this.db, {
      task_id: t.id, project_id: project.id, kind: 'review', command: `독립 리뷰 ${round}회차 — ${reviewer.name}`, cwd, revision: t.head_sha, passed: remaining.length === 0,
      note: `판정 ${verdict.verdict} · 막는 결함 ${remaining.length}건 열림 · 권고 ${verdict.advisory.length}건 · 작업자 ${worker?.name}(${worker?.runner}) ↔ 리뷰어 ${reviewer.name}(${reviewer.runner})${sameAccount ? ' · 주의: 작업자와 같은 계정' : ''}`,
    });
    if (!remaining.length) {
      this.to(t, 'queued', 'merge', `독립 리뷰 통과 (${round}회차, ${reviewer.name})`, { review_round: round }, { review_parse_failures: 0 });
      return;
    }
    // 리뷰에서 적발된 실수(N-10). native 작업자는 작업이 끝난 뒤 회고에서 되풀이될 만한 것만 교훈으로 만든다 —
    // 여기서는 "이미 교훈이 있었는데 또 나왔는지"만 본다. 회고를 돌릴 수 없는 바깥 CLI 작업자는 지적을 줄인 모양으로 교훈을 만들거나
    // 실렸던 교훈의 되풀이로 센다(learnFromReview).
    // 검토자가 "[정해야 함]"으로 표시한 것은 작업자가 고칠 일이 아니라 사람이 정할 일이다. 학습으로 보내지 않고, 회차와 상관없이 확인함으로 보낸다.
    const decisions = added.filter((f) => f.text.trim().startsWith(DECISION_MARK));
    const ws = this.workerSession(t);
    // 지시서만 바뀐 검토 회차의 지적(빠진 범위 · 순서 등)은 "작업자가 다음에 피할 실수"가 아니다 — 교훈으로 줄이면 나누기를 막는 교훈이 된다.
    // 학습(교훈 만들기 · 되풀이 세기)으로 보내지 않고 이벤트만 남긴다. 막는 결함 · 재작업 · 리뷰 상한 · [정해야 함] 처리는 그대로다.
    const learnable = added.filter((f) => !decisions.includes(f));
    if (splitReview && learnable.length) {
      emit(this.db, {
        type: 'lesson.skipped', actor: 'engine', task_id: t.id, project_id: project.id,
        message: `리뷰 ${round}회차는 나누기 지시서를 검토한 것이라 막는 지적 ${learnable.length}건을 학습하지 않음`,
        data: { reason: 'split_briefs', round, findings: learnable.map((f) => f.id) },
      });
    }
    for (const f of added) {
      if (decisions.includes(f) || splitReview) continue;
      if (ws) noteRecurrence(this.db, ws.id, f.text, `reviewer:${reviewer.name}`);
      else learnFromReview(this.db, { task: t, projectId: project.id, round, reviewer: reviewer.name, findingId: f.id, text: f.text }, `reviewer:${reviewer.name}`);
    }
    const feedback = `독립 리뷰(${round}회차, ${reviewer.name})에서 반영을 막는 결함이 나왔습니다. 모두 고쳐라.\n${remaining.map((f) => `- ${f.text}`).join('\n')}`;
    if (decisions.length) {
      const others = remaining.filter((f) => !decisions.some((d) => d.id === f.id));
      setTaskFields(this.db, t.id, { review_round: round, feedback, flags: JSON.stringify({ ...t.flags, review_parse_failures: 0, review_decision: true }) });
      const options = [
        { id: 'approve', label: '이대로 반영', effect: '남은 결함을 받아들이고 반영 단계로 갑니다(리뷰를 넘겼다고 기록됩니다).' },
        { id: 'another_round', label: '한 번 더 고치기', effect: `작업자에게 다시 맡기고 리뷰 회차를 0으로 되돌립니다(최대 ${project.max_review_rounds}회).`, note: '정한 것(필수). "사용자 결정"으로 작업자에게 가는 지시에 붙습니다.' },
        OPT_CANCEL,
      ];
      this.ask(t, project, {
        kind: 'review_limit', title: REVIEW_DECISION_TITLE, reason: `리뷰 ${round}회차: 검토자가 정할 일 ${decisions.length}건을 표시함 → 작업자에게 되돌리지 않고 결정을 기다림`,
        body: askBody({
          ask: '검토자가 표시한 "정할 일"을 정해 주세요',
          before: `독립 리뷰 ${round}회차에서 검토자가 지적 ${decisions.length}건을 사람이 정할 일로 표시했습니다(목록은 아래).`,
          problem: '요청의 다른 요구와 부딪힌다는 지적이라 작업자가 고칠 일이 아니라 정할 일입니다. "한 번 더 고치기"는 정한 것을 메모에 적어야 고를 수 있고, 적은 메모가 결정으로 작업자에게 갑니다.',
          detail: `정할 일:\n${decisions.map((f) => `- ${f.text}`).join('\n')}${others.length ? `\n\n함께 남은 막는 결함:\n${others.map((f) => `- ${f.text}`).join('\n')}` : ''}`,
        }, options),
        options,
      });
      return;
    }
    if (round >= project.max_review_rounds) {
      setTaskFields(this.db, t.id, { review_round: round, feedback });
      const options = [
        { id: 'approve', label: '이대로 반영', effect: '남은 결함을 받아들이고 반영 단계로 갑니다(리뷰를 넘겼다고 기록됩니다).' },
        { id: 'another_round', label: '한 번 더 고치기', effect: `작업자에게 다시 맡기고 리뷰 회차를 0으로 되돌립니다(최대 ${project.max_review_rounds}회).`, note: '정한 것 · 범위가 있으면 적으세요. "사용자 결정"으로 작업자에게 가는 지시의 맨 앞에 붙습니다.' },
        OPT_CANCEL,
      ];
      this.ask(t, project, {
        kind: 'review_limit', title: `리뷰 ${round}회차에도 막는 결함이 남음`, reason: `리뷰 상한(${project.max_review_rounds}회) 도달 · 막는 결함 ${remaining.length}건`,
        body: askBody({
          ask: '남은 결함을 받아들일지, 한 번 더 고치게 할지 정해 주세요',
          before: `독립 리뷰를 ${round}회 돌렸고 막는 결함이 나올 때마다 작업자에게 되돌렸습니다(리뷰 상한 ${project.max_review_rounds}회).`,
          problem: `막는 결함 ${remaining.length}건이 남아 리뷰가 수렴하지 않았습니다(목록은 아래). 자동으로 승인하지 않고 결정을 기다립니다.`,
          detail: `남은 막는 결함:\n${remaining.map((f) => `- ${f.text}`).join('\n')}`,
        }, options),
        options,
      });
    } else {
      this.to(t, 'queued', 'work', `리뷰 ${round}회차: 막는 결함 ${remaining.length}건 → 다시 작업`, { review_round: round, feedback }, { review_parse_failures: 0 });
    }
  }

  // ───────────────────────── 단계: 반영 ─────────────────────────

  private async stageMerge(t: Row, project: Row): Promise<void> {
    const finish = (reason: string, set?: Row) => {
      if (!this.to(t, 'done', 'merge', reason, set)) return;
      void notify(this.db, project, t, `**[완료]** ${project.name} · ${t.title} (${t.id})\n${reason}`);
      this.afterTask(t, project, reason);
    };
    if (project.kind !== 'git') return finish('완료 (git 프로젝트가 아니라 반영 단계 없음)');
    const cwd = this.workspace(t, project);
    const base = project.base_branch as string;
    const baseTip = g.revParse(project.path, `refs/heads/${base}`)!;
    const head = g.revParse(cwd, 'HEAD')!;
    if (!g.changedFiles(cwd, baseTip, head).length) return finish('완료 — 파일 변경 없음(작업자 보고만 기록)');
    if (project.merge_policy === 'none') return finish(`검증 완료. 머지 정책이 none이라 브랜치 ${t.branch}에 남김 (${head.slice(0, 8)})`);
    if (this.requeueIfBaseMoved(t, project, cwd, baseTip, head)) return;
    if (project.merge_policy === 'approval' && t.flags.merge_approved_sha !== head && t.flags.approval_carried_sha !== head) {
      const ev = this.db.all("SELECT * FROM evidence WHERE task_id = ? AND revision = ? AND kind IN ('verify','review','note')", t.id, head);
      const options = [{ id: 'approve', label: '반영 승인', effect: `이 커밋(${head.slice(0, 8)})을 ${base}에 빨리감기로 반영합니다. 그 사이 기준이 바뀌면 다시 검증합니다.` }, OPT_REWORK, OPT_CANCEL];
      this.ask(t, project, {
        kind: 'merge_approval', title: `${base}에 반영 승인`, reason: `반영 승인 대기 (${head.slice(0, 8)})`,
        body: askBody({
          ask: `${base}에 반영할지 정해 주세요`,
          before: '작업자가 작업을 마쳤고 검증을 통과했습니다(시스템이 수집한 증거는 아래).',
          problem: `이 프로젝트는 반영 전에 사용자 승인을 받습니다. 승인하지 않으면 ${base}에 들어가지 않습니다.`,
          detail: `시스템이 수집한 증거:\n${ev.map((e) => `- ${e.passed ? '통과' : '실패'} · ${e.command}${e.note ? ` (${e.note})` : ''}`).join('\n') || '- 없음'}\n\n변경 요약:\n${g.diffStat(cwd, baseTip, head)}\n\n작업자 보고(자기보고):\n${tail(t.result ?? '', 1200)}`,
        }, options),
        options,
      });
      return;
    }
    // 반영 차례는 저장소 · 기준 브랜치마다다(mergeLane). 같은 저장소를 쓰는 다른 프로젝트의 반영과도 하나씩 한다.
    await this.serial(this.mergeLane(project), async () => {
      // 잠금을 기다리는 사이 바뀐 것을 잠금 안에서 다시 읽는다: 작업 상태(취소 등)와 기준 끝.
      const cur = getTask(this.db, t.id);
      if (cur.status !== 'running') return;
      const tip = g.revParse(project.path, `refs/heads/${base}`);
      if (!tip) throw new Error(`기준 브랜치 ${base}를 찾을 수 없습니다(${project.path}).`);
      if (tip !== baseTip && this.requeueIfBaseMoved(cur, project, cwd, tip, head, `같은 저장소의 다른 반영을 기다린 뒤 기준 ${base}가 앞서 감(${baseTip.slice(0, 8)} → ${tip.slice(0, 8)})`)) return;
      const r = g.fastForward(project.path, base, head, tip);
      if (!r.ok || !g.isAncestor(project.path, head, `refs/heads/${base}`)) {
        addEvidence(this.db, { task_id: t.id, project_id: project.id, kind: 'merge', command: `git merge --ff-only (${base} ← ${t.branch})`, cwd: project.path, revision: head, exit_code: r.code, passed: false, note: r.err.slice(0, 500) });
        const options = [{ id: 'retry', label: '다시 시도', effect: '반영을 다시 시도합니다.' }, OPT_CANCEL];
        this.ask(t, project, {
          kind: 'merge_blocked', title: `${base}에 반영하지 못함`, reason: `반영 실패: ${r.err.split('\n')[0]?.slice(0, 160)}`,
          body: askBody({
            ask: '원인을 정리한 뒤 반영을 다시 시도할지 작업을 취소할지 정해 주세요',
            before: `작업이 검증까지 통과해 ${base}에 빨리감기로 반영하려 했습니다.`,
            problem: 'git이 반영을 거부했습니다(원문은 아래). 기준 브랜치가 체크아웃된 폴더에 커밋하지 않은 변경이 겹치는 경우가 많습니다. 원인을 정리한 뒤 "다시 시도"를 고르세요.',
            detail: r.err,
          }, options),
          options,
        });
        return;
      }
      addEvidence(this.db, { task_id: t.id, project_id: project.id, kind: 'merge', command: `git merge --ff-only (${base} ← ${t.branch})`, cwd: project.path, revision: head, exit_code: 0, passed: true, note: `${base}: ${tip.slice(0, 8)} → ${head.slice(0, 8)}` });
      // done은 기준 브랜치에 실제로 들어갔다는 뜻이다(P-01).
      finish(`${base}에 반영됨 (${head.slice(0, 8)})`, { merged_sha: head });
    });
  }

  /**
   * 반영 차례 열쇠: 저장소의 정체(git 공용 폴더의 실제 경로 — g.repoIdentity) + 기준 브랜치.
   * 같은 저장소 · 같은 기준 브랜치를 쓰는 프로젝트끼리는 반영을 하나씩 하고, 기준 브랜치가 다르면 서로 기다리지 않는다.
   * 이 차례는 이 엔진 프로세스 안의 것이다(엔진은 DB의 엔진 잠금으로 하나만 돈다).
   */
  private mergeLane(project: Row): string {
    return `merge:${g.repoIdentity(project.path)}\0${project.base_branch}`;
  }

  /**
   * 기준이 앞서 갔으면(head가 기준 끝의 자손이 아니거나, 검증한 커밋이 아니면) 빨리감기를 하지 않고 검증 단계로 되돌려
   * 새 기준 위로 다시 올리게 한다. 반영 단계의 잠금 밖 판정과 잠금 안 재확인이 같이 쓴다. 되돌렸으면 true.
   * why: 잠금 안에서 다시 읽고 판정한 경우의 사유(예: "같은 저장소의 다른 반영을 기다린 뒤 기준 main가 앞서 감(… → …)").
   */
  private requeueIfBaseMoved(t: Row, project: Row, cwd: string, baseTip: string, head: string, why?: string): boolean {
    if (g.isAncestor(cwd, baseTip, head) && head === t.head_sha) return false;
    const base = project.base_branch as string;
    // 사용자가 승인한 커밋이면 그 커밋별 패치 지문을 들고 간다. 다시 올린 뒤에도 같으면 리뷰 · 승인을 다시 묻지 않는다.
    // 승인을 이어받아 다시 올린 커밋(approval_carried_sha)도 승인한 것과 내용이 같다고 확인된 커밋이므로 똑같이 들고 간다
    // — 다시 검증한 뒤 반영 전에 기준이 또 앞서 가는 경우(승인 대기 여럿을 연달아 승인할 때 · 같은 저장소의 다른 프로젝트가 먼저 반영할 때).
    const approved = project.merge_policy === 'approval' && head === t.head_sha
      && (t.flags.merge_approved_sha === head || t.flags.approval_carried_sha === head);
    const from = approved ? g.mergeBase(cwd, baseTip, head) : null;
    const ids = from ? g.patchIds(cwd, from, head) : null;
    if (ids?.length) {
      this.to(t, 'queued', 'verify', why
        ? `${why} → 승인한 ${head.slice(0, 8)}을 새 기준 위로 다시 올려 다시 검증(변경 내용이 같으면 다시 묻지 않음)`
        : `승인한 ${head.slice(0, 8)} 뒤 기준 ${base}가 앞서 감 → 새 기준 위로 다시 올려 검증(변경 내용이 같으면 다시 묻지 않음)`, undefined, { approved_patches: ids, approved_from: head });
    } else {
      this.to(t, 'queued', 'verify', why ? `${why} → 최신 기준에 맞춰 다시 검증` : `기준 ${base}가 그 사이에 바뀜 → 최신 기준에 맞춰 다시 검증`);
    }
    return true;
  }

  // ───────────────────────── 멈춤 감독 ─────────────────────────

  /** 감독 의견이 필요한 확인 요청마다 감독 실행을 하나씩 띄운다(src/core/supervise.ts의 needsSupervision). */
  private superviseTick(): void {
    if (this.stopping) return;
    for (const item of needsSupervision(this.db)) {
      if (this.supervising.has(item.id)) continue;
      const ac = new AbortController();
      const taskId = String(item.task_id);
      this.supervising.set(item.id, ac);
      this.supervisedTasks.set(taskId, (this.supervisedTasks.get(taskId) ?? 0) + 1);
      const p: Promise<void> = this.supervise(item.id, ac.signal).finally(() => {
        this.supervising.delete(item.id);
        const n = (this.supervisedTasks.get(taskId) ?? 1) - 1;
        if (n > 0) this.supervisedTasks.set(taskId, n);
        else this.supervisedTasks.delete(taskId);
        this.promises.delete(p);
      });
      this.promises.add(p);
    }
  }

  /** 오래 선 결정을 알린다(이벤트 inbox.stale → OS 알림 · Discord). 프로젝트 웹훅에도 보낸다 — 프로젝트가 없는 요청은 웹훅에서 빠지고 OS 알림 · Discord 알림 채널로만 간다. */
  private staleTick(): void {
    const ev = checkStaleInbox(this.db);
    if (!ev) return;
    const byProject = new Map<string, Row[]>();
    for (const it of ev.data.items as Row[]) if (it.project_id) byProject.set(it.project_id, [...(byProject.get(it.project_id) ?? []), it]);
    for (const [pid, items] of byProject) {
      const project = getProject(this.db, pid);
      if (!project) continue;
      void notify(this.db, project, null, `**[결정 대기]** ${project.name} — ${ev.data.stale_min}분 넘게 서 있는 결정 ${items.length}건(${ownerCountLine(items as { owner: InboxOwner }[])})\n${items.map((i) => staleLine(i, false)).join('\n')}`);
    }
  }

  /**
   * 오래 조용한 실행 경고(src/core/quiet-run.ts): 돌고 있는 작업 · 검토 실행(runs)과 검증 명령(verifyRuns)이 설정 quiet_run_min분 조용하면 확인함 항목(run_quiet)을 열고,
   * 다시 움직이거나 끝나면 저절로 닫는다. 작업 상태는 바꾸지 않고 실행을 멈추지도 않는다. 실패해도 틱은 이어 간다.
   */
  quietTick(at: number = Date.now()): void {
    try {
      const { opened } = quietRunTick(this.db, { at, verify: [...this.verifyRuns.values()] });
      // 연 항목마다 프로젝트 웹훅으로 한 번(실행마다 한 번 — 되풀이는 간격 뒤 다시 열 때만). 첫 줄이 용건이다.
      for (const id of opened) {
        const it = this.db.get('SELECT kind, title, task_id FROM inbox WHERE id = ?', id);
        const t = it?.task_id ? this.db.get('SELECT * FROM tasks WHERE id = ?', it.task_id) : null;
        const project = t ? getProject(this.db, t.project_id) : null;
        if (!it || !t || !project) continue;
        this.notifyAsk(project, t, it.kind, it.title, `**[실행 조용함]** ${it.title}\n${project.name} · ${t.title} (${t.id})\n고를 것: 계속 기다림 · 이 실행을 멈추고 다시 시도 · 작업 취소 — 작업 화면의 내 차례(CLI: iris inbox)`);
      }
    } catch (e) {
      console.error('조용한 실행 점검 실패:', (e as Error).message);
    }
  }

  /**
   * yolo: 시간이 다 된 것을 끄고(checkYoloExpiry — 처음 본 때 한 번 yolo.expired), 아직 알리지 않은 yolo 사건을 프로젝트 웹훅으로 한 번씩 알린다.
   * 켜고 끄는 사건은 CLI · 웹(다른 프로세스일 수 있고, 서버가 꺼진 동안일 수도 있다)에서 생기므로 DB에 둔 위치로 따라간다(takeYoloEvents).
   * 같은 웹훅 주소를 쓰는 프로젝트가 여럿이면 한 번만.
   * macOS 알림 · Discord는 각자 사건을 따라가 알린다(src/core/osnotify.ts · src/gateway/discord.ts).
   */
  private yoloTick(at: number = Date.now()): void {
    checkYoloExpiry(this.db, at);
    const evs = takeYoloEvents(this.db, 'yolo_webhook_cursor');
    if (!evs.length) return;
    const hooks = new Map<string, Row>();
    for (const p of this.db.all('SELECT * FROM projects WHERE notify_webhook IS NOT NULL ORDER BY name')) if (p.notify_webhook && !hooks.has(p.notify_webhook)) hooks.set(p.notify_webhook, p);
    for (const ev of evs) {
      const n = yoloNotice(ev);
      if (!n) continue;
      for (const project of hooks.values()) void notify(this.db, project, null, `**[${n.title.replace(/^Iris — /, '')}]** ${n.body}`);
    }
  }

  /**
   * 스킬 자동 정리의 주기 실행(src/core/skill-curator.ts의 curate를 auto로 — 처리자 CURATOR_ACTOR). 판정은 curateTickDecision.
   * 처음(돈 적도, 기준 시각도 없을 때)은 기준 시각만 남기고 주기 하나를 기다린다 — 기본 켜짐이라 기존 스킬이 서버를 켜자마자 한꺼번에 보관되지 않게.
   * 끄면 기준 시각을 지운다(다시 켜면 그때부터 주기 하나를 기다린다). 실패해도 엔진은 멈추지 않고 사건(skill.curate_failed)으로 남기며, 한 시간 뒤에 다시 해 본다.
   */
  curateTick(at: number = Date.now()): void {
    try {
      const s = getSettings(this.db);
      const since = this.db.get<{ value: string }>("SELECT value FROM meta WHERE key = ?", CURATE_SINCE_KEY);
      if (!s.skill_curate) {
        if (since) this.db.run('DELETE FROM meta WHERE key = ?', CURATE_SINCE_KEY);
        return;
      }
      if (this.curateFailedAt !== null && at - this.curateFailedAt < CURATE_RETRY_MS) return;
      const decision = curateTickDecision({
        enabled: true, lastAt: lastCurateRun(this.db)?.at ?? null, since: since ? Number(since.value) : null,
        everyDays: s.skill_curate_every_days, busy: this.curateBusy(), at,
      });
      if (decision === 'anchor') this.db.run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', CURATE_SINCE_KEY, String(at));
      if (decision !== 'run') return;
      curate(this.db, { auto: true, now: at });
      this.curateFailedAt = null;
    } catch (e) {
      this.curateFailedAt = at;
      try {
        emit(this.db, { type: 'skill.curate_failed', actor: CURATOR_ACTOR, message: `스킬 자동 정리 실패: ${(e as Error).message} — 한 시간 뒤에 다시 해 봅니다`, data: { error: (e as Error).message } });
      } catch {}
    }
  }

  /**
   * 돌고 있는 실행이 있는가(큐 작업 · 감독 · 대화 턴). 주기 정리는 이때 미룬다.
   * 계정 · 실행 조건을 기다리며 queued로 선 턴은 도는 실행이 아니다 — 그것만 있으면 정리한다(sessions.idle()은 queued도 세므로 쓰지 않는다).
   */
  private curateBusy(): boolean {
    if (this.active.size || this.supervising.size || this.sessions.running()) return true;
    return Boolean(this.db.get("SELECT 1 FROM tasks WHERE status = 'running' UNION ALL SELECT 1 FROM runs WHERE status = 'running' UNION ALL SELECT 1 FROM turns WHERE status = 'running' LIMIT 1"));
  }

  /**
   * 확인 요청 하나에 감독 의견을 붙인다. 어떤 경우든(한도 · 실패 · 읽지 못함) 의견 행을 남겨 같은 요청을 되풀이해 돌리지 않는다.
   * 엔진이 꺼지며 끊긴 것만 남기지 않는다(다음 시작 때 다시 본다).
   */
  private async supervise(inboxId: string, signal: AbortSignal): Promise<void> {
    const raw = this.db.get('SELECT * FROM inbox WHERE id = ?', inboxId);
    if (!raw || raw.status !== 'pending' || raw.advice || !raw.task_id) return;
    const item = inflateInbox(raw);
    const t = getTask(this.db, item.task_id);
    const project = getProject(this.db, t.project_id)!;
    const profile = project.supervisor_profile_id ? this.profile(project.supervisor_profile_id) : null;
    // yolo로 감독하는 요청(켠 뒤 생긴 사용자 몫)이면 지시문에 yolo 안내를 싣고, 실었다는 것을 의견에 남긴다(yolo_brief — 이것이 있어야 yolo로 적용한다).
    const yoloBrief = yoloSuperviseBrief(this.db, item);
    const base: Row = { at: now(), profile_id: profile?.id ?? null, profile: profile?.name ?? null, runner: profile?.runner ?? null, model: profile?.model ?? null, ...(yoloBrief ? { yolo_brief: true } : {}) };
    const finish = (a: Row) => {
      saveAdvice(this.db, inboxId, { ...base, ...a });
      applySupervisorAdvice(this.db, inboxId);
    };
    if (!profile) return finish({ status: 'failed', why: '감독 프로필을 찾을 수 없음' });
    if (profile.id === t.profile_id) return finish({ status: 'skipped', why: '감독 프로필이 이 작업의 작업자와 같아 의견을 내지 않음' });
    try {
      const out = await this.runSupervisor(t, project, profile, item, signal, yoloBrief);
      if (out) finish(out);
    } catch (e) {
      finish({ status: 'failed', why: `감독 실행 오류: ${(e as Error).message.slice(0, 300)}` });
    }
  }

  /** 감독 지시문의 자료: 회차별 막는 결함 · 지금까지의 메모(처리된 요청 · 추가 지시) · 검증 기록 · 기준 문서의 운영하는 쪽과 검토자 묶음. */
  private supervisePrompt(t: Row, project: Row, profile: Row, item: Row, yoloBrief: string | null = null): string {
    const findings = this.db.all("SELECT * FROM findings WHERE task_id = ? AND severity = 'blocking' ORDER BY round, created_at", t.id);
    const notes: string[] = [];
    for (const r of this.db.all("SELECT * FROM inbox WHERE task_id = ? AND status = 'resolved' ORDER BY resolved_at", t.id)) {
      const i = inflateInbox(r);
      const label = (i.options as Row[]).find((o) => o.id === i.resolution)?.label ?? i.resolution;
      notes.push(`${i.title} → ${label} (처리: ${i.resolver_label ?? i.resolved_by})${i.resolved_note ? `: ${i.resolved_note}` : ''}${i.advice?.status === 'ok' ? ` · 그때 감독 의견: ${i.advice.class}${i.advice.recommend ? `/${i.advice.recommend}` : ''}` : ''}`);
    }
    for (const c of this.db.all('SELECT * FROM comments WHERE task_id = ? ORDER BY created_at', t.id)) notes.push(`추가 지시(${c.author}): ${c.body}`);
    const evidence = this.db.all("SELECT * FROM evidence WHERE task_id = ? AND kind IN ('verify','review','rebase','merge') ORDER BY created_at DESC LIMIT 15", t.id).reverse();
    const rules: string[] = [];
    const l = loadRules(project);
    if (l?.ok) {
      for (const [kind, items] of [['ops', l.parsed.groups.ops], ['review_ref', l.parsed.groups.reviewer]] as const) {
        const sec = rulesSection(kind, items);
        if (sec.text) rules.push(sec.text);
      }
    }
    if (yoloBrief) rules.push(yoloBrief);
    return buildSupervisePrompt({ task: t, project, supervisor: profile, item, findings, notes, evidence, rules });
  }

  /**
   * 감독 실행: 리뷰와 같은 제한(읽기 전용 · 지켜보지 않음)으로 한 번 돈다. 실행 · 비용 · 계정은 다른 실행처럼 runs에 남는다(단계 supervise).
   * 계정을 쓸 수 없으면 작업을 대기로 보내지 않고 의견 없이(limited) 돌아온다. 엔진이 꺼지며 끊기면 null.
   * 작업 폴더가 깨끗하면 그 폴더에서 돌리고, 끝난 뒤 바뀐 것이 있으면 되돌린다. 깨끗하지 않으면(되돌릴 기준이 없으면) 빈 폴더에서 돌린다.
   */
  private async runSupervisor(t: Row, project: Row, profile: Row, item: Row, signal: AbortSignal, yoloBrief: string | null = null): Promise<Row | null> {
    const model = profile.model ?? null;
    const route = this.route(profile, model);
    if ('wait' in route) return { status: 'limited', why: `감독 계정을 지금 쓸 수 없어 의견 없이 남김 — ${waitText(route.wait)}` };
    recordMove(this.db, route, { task_id: t.id, project_id: t.project_id });
    const account = route.account;
    const runner = this.runners[profile.runner];
    if (!runner) throw new Error(`알 수 없는 실행기: ${profile.runner}`);
    let cwd: string;
    let revertTo: string | null = null;
    if (project.kind === 'git' && t.worktree && existsSync(t.worktree) && !g.isDirty(t.worktree)) {
      cwd = t.worktree;
      revertTo = g.revParse(cwd, 'HEAD');
    } else {
      cwd = join(this.home, 'supervise', t.id);
      mkdirSync(cwd, { recursive: true });
    }
    const seq = this.db.get<{ n: number }>("SELECT count(*) AS n FROM runs WHERE task_id = ? AND stage = 'supervise'", t.id)!.n + 1;
    const logDir = join(this.home, 'logs', t.id);
    mkdirSync(logDir, { recursive: true });
    const logPath = join(logDir, `supervise-${seq}.log`);
    const prompt = this.supervisePrompt(t, project, profile, item, yoloBrief);
    const runId = startRun(this.db, { task_id: t.id, stage: 'supervise', attempt: seq, profile_id: profile.id, account_requested: route.requested?.id ?? null, account_used: account?.id ?? null, model, log_path: logPath });
    const hide: string[] = (project.hide_paths as string[] | undefined) ?? [];
    let sandbox: string | undefined;
    let sandboxError: string | null = null;
    const need = sandboxRequirement(hide, profile.runner);
    if (need.sandbox) {
      if (need.error) sandboxError = need.error;
      else {
        try {
          sandbox = writeProfile(join(logDir, `supervise-${seq}.sb`), { hide, irisHome: this.home, cwd, taskId: t.id, runner: profile.runner, configDir: account?.config_dir ?? null, confineWrites: profile.runner === 'codex' ? 'readonly' : undefined, writable: [`${logPath}.last.txt`, promptInputPath(logPath)] });
        } catch (e) {
          sandboxError = `샌드박스 규칙을 만들지 못했습니다: ${(e as Error).message}`;
        }
      }
    }
    emit(this.db, { type: 'run.started', actor: 'engine', task_id: t.id, project_id: t.project_id, message: `감독 ${profile.name} 실행 — 확인 요청 "${item.title}"에 의견 (${profile.runner}${model ? ` · ${model}` : ''}${account ? ` · 계정 ${account.name}` : ''}, 읽기 전용)`, data: { run_id: runId, inbox_id: item.id, sandbox: sandbox ?? null } });
    const prog = this.runProgress(runId);
    let res: RunResult;
    try {
      if (sandboxError) throw new Error(sandboxError);
      writePromptRecord(logPath, prompt);
      res = await runner.run({
        mode: 'review', purpose: 'supervise', cwd, prompt, model, account, readLimits: !account && limitAccountIds(this.db, profile.runner, null).length > 0, profile, task: t, logPath, signal, seq, sandbox,
        onProgress: prog.onProgress,
        env: workerEnv(this.home, project.kind === 'git' ? project.path : null, { [RUN_MARK]: runId }),
        timeoutMs: project.stage_timeout_min * 60_000,
        onSpawn: (pid) => this.db.run('UPDATE runs SET pid = ? WHERE id = ?', pid, runId),
      });
    } catch (e) {
      res = { ok: false, exitCode: null, finalText: '', failureClass: 'error', failureDetail: `실행기 오류: ${(e as Error).message}` };
    }
    await this.sweepLeftovers(runId, { task_id: t.id, project_id: t.project_id, run_id: runId });
    prog.finish();
    const interrupted = res.failureClass === 'cancelled' && this.stopping;
    finishRun(this.db, runId, {
      model: res.model ?? prog.model(), status: res.ok ? 'ok' : interrupted ? 'interrupted' : res.failureClass === 'cancelled' ? 'cancelled' : 'failed',
      exit_code: res.exitCode, failure_class: res.failureClass ?? null, summary: (res.ok ? res.finalText : res.failureDetail ?? '').slice(0, 2000), cost_usd: res.costUsd ?? null, usage: res.usage ?? null,
    });
    this.saveLimits(t, profile, account, res, runId);
    this.noteLongRun(t, runId);
    // 감독은 읽기 전용이다. 작업 폴더를 건드렸으면 되돌린다. 감독이 도는 동안 같은 작업의 작업자는 시작하지 않으므로(claim) 여기서 지우는 것은 감독이 바꾼 것뿐이다.
    // 그래도 작업자가 이 작업을 잡고 있으면 되돌리지 않는다(작업자의 변경을 지우지 않는 쪽을 고른다).
    if (revertTo && !this.active.has(t.id) && existsSync(cwd) && (g.revParse(cwd, 'HEAD') !== revertTo || g.isDirty(cwd))) {
      g.git(cwd, ['reset', '--hard', revertTo]);
      g.git(cwd, ['clean', '-fd']);
      emit(this.db, { type: 'supervise.reverted', actor: 'engine', task_id: t.id, project_id: project.id, message: `감독 ${profile.name}이(가) 작업 폴더를 바꿔서 감독 전 상태(${revertTo.slice(0, 8)})로 되돌림`, data: { run_id: runId } });
    }
    if (res.ok) clearProbes(this.db, account, `작업 ${t.id} 감독`);
    if (res.failureClass === 'cancelled') return null;
    const used = { run_id: runId, account: account?.name ?? null, model: res.model ?? model };
    if (res.failureClass === 'rate_limit') {
      if (account) markLimited(this.db, account, model, res.failureDetail ?? '', res.releaseAt, `작업 ${t.id} 감독 중`);
      return { ...used, status: 'limited', why: `감독 계정이 한도에 걸려 의견 없이 남김 — ${(res.failureDetail ?? '').slice(0, 200)}` };
    }
    if (res.failureClass === 'auth') {
      if (account) markAuthBlocked(this.db, account, res.failureDetail ?? '', `작업 ${t.id} 감독 중`);
      return { ...used, status: 'failed', why: '감독 계정 인증 실패로 의견 없이 남김' };
    }
    if (!res.ok) return { ...used, status: 'failed', why: `감독 실행 실패(${res.failureClass}): ${(res.failureDetail ?? '').slice(0, 300)}` };
    const a = parseAdvice(res.finalText, item.options as { id: string; label?: string }[]);
    if (!a) return { ...used, status: 'unparsable', why: '감독 출력에서 의견(JSON)을 읽지 못함', raw_tail: tail(res.finalText, 600) };
    const label = a.recommend ? (item.options as Row[]).find((o) => o.id === a.recommend)?.label ?? a.recommend : null;
    return { ...used, status: 'ok', ...a, recommend_label: label };
  }

  /** native 작업자의 세션(작업마다 하나를 이어 쓴다). 바깥 CLI 작업자는 세션이 없다. */
  private workerSession(t: Row): Row | null {
    const r = this.db.get("SELECT id FROM sessions WHERE task_id = ? AND kind = 'task' AND profile_id = ? ORDER BY created_at LIMIT 1", t.id, t.profile_id);
    return r ? getSession(this.db, r.id) : null;
  }

  /**
   * 작업이 끝난 뒤: 일지를 한 줄 남기고, 도중에 실패(검증 실패·리뷰 지적)가 있었던 작업만 회고한다.
   * 한 번에 통과한 작업은 회고하지 않는다 — 배울 근거가 없다.
   */
  private afterTask(t: Row, project: Row, reason: string): void {
    const db = this.db;
    const task = getTask(db, t.id);
    const verifyFailed = db.get<{ n: number }>("SELECT count(*) AS n FROM evidence WHERE task_id = ? AND kind = 'verify' AND passed = 0", t.id)!.n;
    const blocked = db.get<{ n: number }>("SELECT count(*) AS n FROM findings WHERE task_id = ? AND severity = 'blocking'", t.id)!.n;
    const files = task.base_sha && task.head_sha && project.kind === 'git' ? g.changedFiles(project.path, task.base_sha, task.merged_sha ?? task.head_sha) : [];
    const ws = this.workerSession(task);
    addJournal(db, {
      project_id: project.id, session_id: ws?.id ?? null, task_id: t.id, profile_id: t.profile_id, title: `[작업] ${t.title}`,
      outcome: `${reason.split(' (')[0]}${verifyFailed || blocked ? ` · 도중 검증 실패 ${verifyFailed}번·리뷰 지적 ${blocked}건` : ''}`, summary: task.result ?? '', files,
    });
    if (!ws) judgeTaskEnd(db, t.id);
    if (!ws || getSettings(db).learning === 'off') return;
    const signals: Signals = { ...(ws.state.turn?.signals ?? {}), verify_failed: verifyFailed, review_blocked: blocked };
    if (!hasSignal(signals)) return;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 120_000);
    const p: Promise<void> = reflectSession({ db, call: routedCall(db, t.profile_id, { session_id: ws.id, project_id: project.id, task_id: t.id }), signal: ac.signal }, ws.id, signals, `작업 완료 — ${reason}`)
      .then(() => undefined)
      .catch((e) => { emit(db, { type: 'learning.failed', actor: 'engine', task_id: t.id, project_id: project.id, message: `회고 실패: ${(e as Error).message.slice(0, 200)}`, data: {} }); })
      .finally(() => { clearTimeout(timer); this.promises.delete(p); });
    this.promises.add(p);
  }
}

const STAGE_LABEL: Record<Stage, string> = { work: '작업', verify: '검증', review: '리뷰', merge: '반영' };
/** pid 재사용에 속지 않도록, 프로세스 시작 시각이 실행 기록과 맞을 때만 같은 프로세스로 본다. */
function sameProcess(pid: number, startedAt: number): boolean {
  const r = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' });
  if (r.status !== 0) return false;
  const t = Date.parse(r.stdout.trim());
  return !Number.isNaN(t) && Math.abs(t - startedAt) < 15_000;
}

/** 검증 출력 전체(파일)에서 떨어진 시험을 읽는다. 아주 크면 끝 4MB만. 파일을 못 읽으면 메모리에 남은 끝부분. */
function fullOutput(path: string, fallback: string): string {
  try {
    const fd = openSync(path, 'r');
    try {
      const size = fstatSync(fd).size;
      const len = Math.min(size, 4 * 1024 * 1024);
      const buf = Buffer.alloc(len);
      readSync(fd, buf, 0, len, size - len);
      return buf.toString('utf8');
    } finally {
      closeSync(fd);
    }
  } catch {
    return fallback;
  }
}

/** 걸음 상한으로 끊은 실행의 요약(runs.summary · 사건 글). "걸음 상한(N)"으로 시작한다 — iris task show가 이 줄을 그대로 보인다. */
export function stepLimitDetail(max: number): string {
  return `걸음 상한(${max}) 초과: 도구 호출이 ${max}번을 넘어 실행을 끊었습니다.`;
}

/** 걸음 상한으로 끊긴 뒤 작업자에게 가는 피드백. */
export function stepLimitFeedback(max: number): string {
  return `걸음 상한 ${max}에 닿아 실행을 끊었다(도구 호출 ${max}번). 지금까지의 변경은 작업 브랜치에 남아 있다(중간 상태로 커밋됨). `
    + '처음부터 다시 하지 말고 남은 일만 마무리하라. 일이 크면 범위를 줄여 끝낼 수 있는 만큼만 끝내고 남은 것을 보고에 적어라.';
}
