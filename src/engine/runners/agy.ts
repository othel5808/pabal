// Antigravity CLI(agy)를 헤드리스로 부린다. 로그인은 CLI가 맡는다(Google 구독).
// 작업 큐의 실행은 전용 작업 폴더에서 사람 없이 돌므로 작업은 auto, 리뷰는 plan(읽기와 계획만)으로 돌린다.
import { tmpdir } from 'node:os';
import { exec } from '../exec.ts';
import { agyUsageLimits, type RateLimitSeen } from '../tokens.ts';
import type { Db, Row } from '../../core/db.ts';
import { IrisError } from '../../core/util.ts';
import { resolveRef } from '../../core/config.ts';
import { emit } from '../../core/events.ts';
import { accountCliLimits, recordRateLimits, type CliLimits } from '../../core/usage.ts';
import { workerEnv } from '../guard.ts';
import { classifyFailure, looksLikeAccountNotice, sayBrief, toolBrief, type Runner, type RunRequest, type RunResult } from './types.ts';

/**
 * 실행 뒤 `agy -p "/usage"`로 계정의 모델 묶음별 남은 양을 읽는다(모델을 부르지 않는다 — num_turns 0 · 토큰 0, 2026-12-04 실측).
 * 기본 시험 실행(IRIS_TEST=1)에서는 끈다(대역 agy를 부르는 기존 시험을 건드리지 않게). minIntervalMs 안의 재호출은 부르지 않는다.
 */
// 제한 시간: 실제 agy 1.5.13의 `/usage`는 쉬는 컴퓨터에서도 6 ~ 7초 걸린다(2026-12-07 실측) — 10초로는 다른 실행이 함께 돌 때 넘겨 아무것도 남지 않는다.
export const agyUsageProbe = { enabled: process.env.IRIS_TEST !== '1', minIntervalMs: 60_000, timeoutMs: 30_000 };

let lastProbeAt = 0;
let inflight: Promise<AgyProbeResult> | null = null;
/** 마지막 공유 조회가 실패했는지 — 쿨다운 글을 성공 뒤와 가른다. */
let lastProbeFailed = false;
/** 마지막으로 끝난 공유 조회가 실패였다면 그 조회를 시작한 시각(쿨다운을 세는 기준과 같다), 아니면 0. 이 프로세스 안에서만 기억한다. */
let lastFailureAt = 0;

export function resetAgyUsageCache(): void {
  lastProbeAt = 0;
  inflight = null;
  lastProbeFailed = false;
  lastFailureAt = 0;
}

export type AgyProbeErrorReason = 'spawn' | 'timeout' | 'aborted' | 'exit' | 'empty';
export type AgyProbeResult =
  | { status: 'ok'; limits: RateLimitSeen[] }
  | { status: 'cooldown'; retryAfterSec: number; afterFailure: boolean; limits: [] }
  | { status: 'error'; reason: AgyProbeErrorReason; message: string; limits: [] };
type ProbeOpts = { nowMs?: number; force?: boolean; cwd?: string; signal?: AbortSignal };

const ABORTED: AgyProbeResult = { status: 'error', reason: 'aborted', message: '한도 조회가 중단됐습니다.', limits: [] };

/**
 * agy 계정의 한도 관측(실행 뒤 자동 조회). 꺼져 있거나 쿨다운 안이면 [], 동시에 부르면 진행 중인 조회 하나를 함께 쓴다.
 * 0이 아닌 종료 · 읽을 것 없는 출력은 한 번 더 읽는다. 그래도 실패하거나 시간 초과 · 중단 · 실행 실패면 조용히 [] — 실행을 실패시키지 않고 계정 상태를 바꾸지 않는다.
 * 작업 폴더를 건드리지 않게 임시 폴더에서 부른다(작업 샌드박스는 쓰지 않는다).
 * signal은 부른 쪽 하나의 기다림만 끊는다(취소되면 곧바로 []) — 함께 쓰는 조회 자체는 다른 실행을 위해 제한 시간까지 둔다.
 */
export function probeAgyUsage(env: NodeJS.ProcessEnv, opts?: ProbeOpts): Promise<RateLimitSeen[]> {
  return probeAgyUsageResult(env, opts).then((r) => r?.limits ?? []);
}

/** probeAgyUsage와 같되 조회 결과(ok · cooldown · error)를 그대로 준다. 꺼져 있거나 부른 쪽이 취소했으면 null. */
export function probeAgyUsageResult(env: NodeJS.ProcessEnv, opts?: ProbeOpts): Promise<AgyProbeResult | null> {
  if (!agyUsageProbe.enabled || opts?.signal?.aborted) return Promise.resolve(null);
  return untilAborted<AgyProbeResult | null>(runSharedProbe(env, opts, true), null, opts?.signal);
}

/**
 * 사용자가 시킨 한도 조회(실행 없이). 자동 조회 끄기(agyUsageProbe.enabled, IRIS_TEST=1)에 막히지 않는다 —
 * 쿨다운 · 진행 중 조회 공유는 자동 조회와 함께 쓴다. signal은 부른 쪽의 기다림만 끊는다(공유 조회는 그대로 둔다).
 */
export function probeAgyUsageManual(env: NodeJS.ProcessEnv, opts?: ProbeOpts): Promise<AgyProbeResult> {
  if (opts?.signal?.aborted) return Promise.resolve(ABORTED);
  return untilAborted(runSharedProbe(env, opts), ABORTED, opts?.signal);
}

function untilAborted<T>(p: Promise<T>, onAborted: T, signal?: AbortSignal): Promise<T> {
  if (!signal) return p;
  return new Promise((resolve) => {
    const onAbort = () => resolve(onAborted);
    signal.addEventListener('abort', onAbort, { once: true });
    void p.then(resolve, () => resolve(onAborted)).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** 자동 조회와 수동 새로고침이 함께 쓰는 `agy -p "/usage"` 한 번. 오류 글에는 CLI 출력 원문을 싣지 않는다(고정 문구와 종료 코드만). */
function runSharedProbe(env: NodeJS.ProcessEnv, opts?: ProbeOpts, retry = false): Promise<AgyProbeResult> {
  if (inflight) return inflight;
  if (!opts?.force && lastProbeAt && Date.now() - lastProbeAt < agyUsageProbe.minIntervalMs) {
    const retryAfterSec = Math.max(1, Math.ceil((agyUsageProbe.minIntervalMs - (Date.now() - lastProbeAt)) / 1000));
    return Promise.resolve({ status: 'cooldown', retryAfterSec, afterFailure: lastProbeFailed, limits: [] });
  }
  const startedAt = Date.now();
  lastProbeAt = startedAt;
  const fail = (reason: AgyProbeErrorReason, message: string): AgyProbeResult => ({ status: 'error', reason, message, limits: [] });
  // 실행 뒤 자동 조회(retry)는 0이 아닌 종료 · 읽을 것 없는 출력이면 한 번만 곧바로 다시 읽는다(같은 명령, 모델 호출 없음) —
  // 실행이 끝난 뒤 한 번뿐인 기회라 잠깐의 실패 하나로 관측이 통째로 비지 않게. 사용자가 시킨 새로고침은 다시 누를 수 있어 한 번만 읽는다.
  // 실행 실패 · 시간 초과 · 중단은 다시 읽지 않는다(되풀이해도 같거나 기다림만 길어진다).
  const once = async (): Promise<AgyProbeResult> => {
    try {
      const r = await exec({ cmd: 'agy', args: ['-p', '/usage'], cwd: opts?.cwd ?? tmpdir(), env, stdin: '', timeoutMs: agyUsageProbe.timeoutMs });
      if (r.spawnError) return fail('spawn', 'agy 명령을 실행하지 못했습니다. agy CLI가 설치돼 있고 PATH에 있는지 확인하세요.');
      if (r.timedOut) return fail('timeout', `agy 한도 조회가 제한 시간(${Math.round(agyUsageProbe.timeoutMs / 1000)}초)을 넘겼습니다.`);
      if (r.aborted) return fail('aborted', '한도 조회가 중단됐습니다.');
      if (r.code !== 0) return fail('exit', `agy 한도 조회가 실패했습니다(종료 코드 ${r.code ?? '?'}). 터미널에서 agy 로그인 상태를 확인하세요.`);
      const limits = agyUsageLimits(r.output);
      if (!limits.length) return fail('empty', 'agy 출력에서 한도 정보를 읽지 못했습니다. 터미널에서 agy 로그인 상태를 확인하세요.');
      const at = opts?.nowMs ?? Date.now();
      return { status: 'ok', limits: limits.map((o) => ({ ...o, observed_at: at })) };
    } catch {
      return fail('spawn', 'agy 한도 조회 중 오류가 발생했습니다.');
    }
  };
  const p = (async (): Promise<AgyProbeResult> => {
    const first = await once();
    return retry && first.status === 'error' && (first.reason === 'exit' || first.reason === 'empty') ? once() : first;
  })();
  inflight = p;
  void p.then((r) => {
    lastProbeFailed = r.status !== 'ok';
    lastFailureAt = lastProbeFailed ? startedAt : 0;
  });
  void p.finally(() => {
    if (inflight === p) inflight = null;
  });
  return p;
}

function cooldownMessage(afterFailure: boolean, sec: number): string {
  return afterFailure ? `방금 한도 읽기에 실패했습니다. ${sec}초 뒤에 다시 시도하세요.` : `방금 한도를 읽었습니다. ${sec}초 뒤에 다시 시도하세요.`;
}

export interface AgyRefreshResult {
  status: 'ok' | 'cooldown' | 'error' | 'no_accounts';
  message: string;
  retry_after_sec?: number;
  reason?: AgyProbeErrorReason;
  accounts: { id: string; name: string; cli_limits: CliLimits }[];
}

/**
 * 사용자가 시킨 agy 한도 새로고침: 모델을 부르지 않는 `agy -p "/usage"`를 한 번 읽어 대상 agy 계정마다 account_cli_limits에 남긴다.
 * agy는 CLI의 기본 로그인 하나를 쓰므로 계정이 여럿이어도 한 번만 부른다. 실패 · 쿨다운에는 DB · 이벤트를 건드리지 않는다.
 * account_states(한도 판단)는 바꾸지 않는다.
 */
export async function refreshAgyLimits(db: Db, opts: { ref?: string | null; actor: string; env?: NodeJS.ProcessEnv; nowMs?: number; force?: boolean; signal?: AbortSignal }): Promise<AgyRefreshResult> {
  let targets: Row[];
  if (opts.ref) {
    const a = resolveRef(db, 'accounts', opts.ref, '계정');
    if (a.runner !== 'agy') throw new IrisError('unsupported_runner', '한도 새로고침은 agy 계정만 지원합니다. Claude · Codex 계정은 실행 뒤에만 읽힙니다.', 400);
    targets = [a];
  } else {
    targets = db.all("SELECT * FROM accounts WHERE runner = 'agy' ORDER BY created_at");
    if (!targets.length) return { status: 'no_accounts', message: '등록된 agy 계정이 없습니다.', accounts: [] };
  }
  const names = targets.map((a) => a.name).join(', ');
  const accounts = () => targets.map((a) => ({ id: a.id as string, name: a.name as string, cli_limits: accountCliLimits(db, a.id) }));
  if (!opts.force) {
    // 프로세스 사이(CLI)의 쿨다운: agy는 CLI 로그인 하나를 읽으므로 agy 계정 전체의 가장 새로운 관측으로 판정한다. 미래 관측(시계 어긋남)은 치지 않는다.
    // 이 프로세스가 기억하는 조회 실패가 그 관측보다 나중이면 실패 글을 보인다 — 더 나중 것의 글과, 그 시각부터 센 남은 초(사용자 결정 2026-12-05).
    const now = opts.nowMs ?? Date.now();
    const recent = (at: number, nowAt: number) => at > nowAt - agyUsageProbe.minIntervalMs && at <= nowAt;
    const t = db.get("SELECT MAX(l.observed_at) AS t FROM account_cli_limits l JOIN accounts a ON a.id = l.account_id WHERE a.runner = 'agy'")?.t as number | null | undefined;
    const seenAt = t != null && recent(t, now) ? t : 0;
    const failedAt = !inflight && lastFailureAt && recent(lastFailureAt, Date.now()) ? lastFailureAt : 0;
    if (seenAt || failedAt) {
      const afterFailure = failedAt > seenAt;
      const n = afterFailure
        ? Math.max(1, Math.ceil((agyUsageProbe.minIntervalMs - (Date.now() - failedAt)) / 1000))
        : Math.max(1, Math.ceil((agyUsageProbe.minIntervalMs - (now - seenAt)) / 1000));
      return { status: 'cooldown', retry_after_sec: n, message: cooldownMessage(afterFailure, n), accounts: accounts() };
    }
  }
  const res = await probeAgyUsageManual(opts.env ?? workerEnv(db.home, null), { nowMs: opts.nowMs, force: opts.force, signal: opts.signal });
  if (res.status === 'cooldown') {
    return { status: 'cooldown', retry_after_sec: res.retryAfterSec, message: cooldownMessage(res.afterFailure, res.retryAfterSec), accounts: accounts() };
  }
  if (res.status === 'error') return { status: 'error', reason: res.reason, message: res.message, accounts: accounts() };
  for (const a of targets) recordRateLimits(db, a.id, res.limits);
  emit(db, { type: 'account.limits_refreshed', actor: opts.actor, message: `agy 한도 새로고침: ${names}`, data: { account_ids: targets.map((a) => a.id), windows: res.limits.length } });
  return { status: 'ok', message: `agy 한도를 새로고침했습니다(${names}).`, accounts: accounts() };
}

export const agyRunner: Runner = {
  async run(req: RunRequest): Promise<RunResult> {
    // 지시는 인자로 넘긴다(표준 입력을 읽지 않는다). "-"로 시작하면 옵션으로 읽힐 수 있어 빈칸을 둔다.
    // 리뷰(plan 방식)에서는 사람 없이 돌 때 셸 명령이 자동으로 거부되고, 그러면 CLI가 답 없이 끝난다(실측). 미리 알려 준다.
    const prompt = req.mode === 'review' ? `이 리뷰에서는 셸 명령을 쓸 수 없다(시도하면 거부되고 답 없이 끝난다). 파일 읽기 · 찾기 도구만 써라. 작업 폴더 밖의 자료는 파일 읽기(read_file)로만 볼 수 있다. 변경 내용은 아래에 모두 들어 있다.\n\n${req.prompt}` : req.prompt;
    const args = ['-p', prompt.startsWith('-') ? ` ${prompt}` : prompt, '--output-format', 'stream-json', '--mode', req.mode === 'review' ? 'plan' : 'auto'];
    // 리뷰어는 작업 지시가 가리키는 참고 자료(작업 폴더 밖)를 읽으려 한다. plan 방식은 그 읽기를 물어보는데 물어볼 사람이 없어 거부되고,
    // 하나라도 거부되면 CLI가 답 없이 끝난다(실측 2026-12-02). 이번 실행에만 파일 읽기를 허용한다(사용자 설정은 건드리지 않는다).
    if (req.mode === 'review') args.push('--settings', JSON.stringify({ permissions: { allow: ['read_file(*)'] } }));
    if (req.model) args.push('--model', req.model);
    if (req.mode !== 'review') args.push(...((req.profile.runner_args as string[]) ?? []));

    const texts = new Map<number, string>();
    const said: string[] = [];
    const errors: string[] = [];
    let response = '';
    let resultSeen = false;
    const r = await exec({
      cmd: 'agy', args, sandbox: req.sandbox, cwd: req.cwd, env: { ...req.env }, stdin: '', outPath: req.logPath, timeoutMs: req.timeoutMs, signal: req.signal, onSpawn: req.onSpawn,
      onLine: (line) => {
        if (!line.startsWith('{')) return;
        try {
          const ev = JSON.parse(line);
          const su = ev.step_update;
          if (su?.step_type === 'agent_response') {
            const i = Number(su.step_index ?? 0);
            texts.set(i, (texts.get(i) ?? '') + String(su.text_delta ?? ''));
            if (su.state === 'DONE') {
              const t = (texts.get(i) ?? '').trim();
              texts.delete(i);
              if (t) {
                said.push(t);
                req.onProgress?.({ activity: sayBrief(t), reply: !looksLikeAccountNotice(t) });
              }
            }
          } else if (su?.step_type === 'tool' && su.state === 'ACTIVE') {
            req.onProgress?.({ activity: toolBrief(String(su.tool_name ?? '도구'), su.tool_info?.parameters), step: true, reply: true });
          } else if (ev.event === 'result') {
            resultSeen = true;
            const res = ev.result ?? {};
            if (res.status && res.status !== 'SUCCESS') errors.push(String(res.error ?? res.status));
            if (typeof res.response === 'string') response = res.response.trim();
            const denied = Array.isArray(res.denied_actions) ? res.denied_actions.map((d: { display_name?: string; action?: string }) => d.display_name ?? d.action ?? '동작') : [];
            if (denied.length) errors.push(`허용되지 않은 동작이 거부됐습니다: ${[...new Set(denied)].join(', ')}`);
          }
        } catch {}
      },
    });
    const finalText = said.at(-1) ?? response;
    // 남길 계정이 있는 실행만 한도를 읽는다 — 계정이 정해졌거나, 계정 없이(CLI 기본 로그인) 돌아도 엔진이 readLimits로 남길 agy 계정이 있다고 알렸을 때.
    // 저장은 엔진이 한다. 실행의 성패와는 따로다.
    // 읽기에 실패하면(종료 코드 · 시간 초과 · 출력 꼴) 실행은 그대로 두고 까닭만 싣는다 — 엔진이 작업 사건으로 남긴다(조용히 비지 않게).
    const probe = !r.aborted && !r.timedOut && !r.spawnError && (req.account || req.readLimits) ? await probeAgyUsageResult(req.env, { signal: req.signal }) : null;
    const rateLimits = probe?.status === 'ok' ? probe.limits : [];
    const rl = {
      ...(rateLimits.length ? { rateLimits } : {}),
      ...(probe?.status === 'error' && probe.reason !== 'aborted' ? { limitsReadError: { reason: probe.reason, message: probe.message } } : {}),
    };
    // 본 실행이 끝난 뒤 한도를 읽는 사이에 취소돼도 취소로 끝낸다.
    if (r.aborted || req.signal.aborted) return { ok: false, exitCode: r.code, finalText, failureClass: 'cancelled', failureDetail: '취소됨' };
    if (r.timedOut) return { ok: false, exitCode: r.code, finalText, failureClass: 'timeout', failureDetail: `제한 시간(${Math.round(req.timeoutMs / 60000)}분) 초과` };
    if (r.spawnError) return { ok: false, exitCode: null, finalText, failureClass: 'error', failureDetail: `agy 실행 실패: ${r.spawnError}` };
    if (r.code === 0 && resultSeen && errors.length === 0) return { ok: true, exitCode: 0, finalText, ...rl };
    const blob = `${errors.join('\n')}\n${r.output.slice(-4000)}`;
    const { cls, releaseAt } = classifyFailure(blob);
    return { ok: false, exitCode: r.code, finalText, failureClass: cls, failureDetail: (errors.join('\n') || r.output.slice(-600)).trim().slice(0, 800), releaseAt, ...rl };
  },
};
