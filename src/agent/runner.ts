// 턴 실행기: 큐에 있는 사용자 요청(턴)을 꺼내 대화 루프를 돌린다.
// 대화 창이 닫혀도, 엔진이 재시작돼도 턴은 저장소에 남아 이어진다(X7).
import { EventEmitter } from 'node:events';
import type { Db, Row } from '../core/db.ts';
import { now, parseJson } from '../core/util.ts';
import type { Attachment } from '../core/attachments.ts';
import { emit } from '../core/events.ts';
import { inflateProfile } from '../core/config.ts';
import { pickAccount, recordMove, markLimited, markAuthBlocked, clearProbes, probeAnswered, isProbing, waitText } from '../core/routing.ts';
import { busyFor, enterCall, holdProbe } from './inflight.ts';
import { claimTurn, finishTurn, getSession, setSessionStatus } from '../core/sessions.ts';
import { settleHandoff, sweepHandoffs } from '../core/handoff.ts';
import { applyNextModeUp } from '../core/turn-boundary.ts';
import { settleMail } from '../gateway/mailbox.ts';
import { providerFor } from './providers/index.ts';
import { checkBudget, recordModelCall } from '../core/usage.ts';
import { ProviderError, type ModelRequest } from './types.ts';
import { runTurn, type ApprovalChoice, type LoopEvent, type ModelCall, type TurnResult } from './loop.ts';
import { CliWait, isCliChat, runCliTurn } from './cli-turn.ts';
import type { Tool } from './tools.ts';

/** 쓸 수 있는 계정이 없어 기다려야 할 때. 실패가 아니다. */
export class WaitAccount extends Error {
  until: number | null;
  constructor(reason: string, until: number | null) {
    super(reason);
    this.until = until;
  }
}

const BACKOFF = [1000, 3000, 8000];

/**
 * 계정을 골라 모델을 부른다. 한도·인증 실패는 계정 상태로 올리고 프로필에 명시된 대체 계정으로만 옮긴다.
 * 일시 장애는 몇 번만 다시 시도한다. 주 호출·압축·위임이 모두 이 함수를 쓴다.
 */
export function routedCall(db: Db, profileId: string, ctx: { session_id: string; project_id?: string | null; task_id?: string | null }, backoff = BACKOFF): ModelCall {
  return async (req: ModelRequest, purpose) => {
    let transient = 0;
    for (;;) {
      const profile = inflateProfile(db.get('SELECT * FROM profiles WHERE id = ?', profileId)!);
      const route = pickAccount(db, profile, req.model, new Set(), busyFor(ctx.session_id));
      if ('wait' in route) throw new WaitAccount(waitText(route.wait), route.wait.until);
      recordMove(db, route, ctx);
      const account = route.account!;
      const leave = enterCall(account.id);
      const t0 = now();
      const rec = { account_id: account.id, profile_id: profileId, session_id: ctx.session_id, task_id: ctx.task_id ?? null, project_id: ctx.project_id ?? null, model: req.model, purpose };
      // 시험 호출이면 첫 글 조각(모델이 실제로 답하기 시작함)에서 바로 계정을 푼다. 응답이 끝나기를 기다리지 않는다.
      let call = req;
      if (isProbing(db, account.id)) {
        let answered = false;
        call = { ...req, onText: (delta) => {
          if (!answered && delta) {
            answered = true;
            try { probeAnswered(db, account, `세션 ${ctx.session_id}`); } catch {}
          }
          req.onText?.(delta);
        } };
      }
      try {
        const res = await providerFor(account).complete(call);
        clearProbes(db, account, `세션 ${ctx.session_id}`);
        recordModelCall(db, { ...rec, model: res.model || req.model, duration_ms: now() - t0, ok: true, usage: res.usage, limits: res.limits });
        // 하루 예산을 넘겼으면 다음 호출부터 이 계정은 "한도 대기"다(이번 응답은 그대로 쓴다).
        checkBudget(db, account);
        return { res, account, requested: route.requested };
      } catch (e) {
        if ((e as Error).name !== 'AbortError') recordModelCall(db, { ...rec, duration_ms: now() - t0, ok: false, error_class: e instanceof ProviderError ? e.cls : 'error' });
        if (!(e instanceof ProviderError)) throw e;
        const who = `세션 ${ctx.session_id}${purpose === 'compact' ? ' 요약 호출' : purpose === 'reflect' ? ' 회고 호출' : purpose === 'search' ? ' 검색 호출' : ''}`;
        if (e.cls === 'rate_limit') markLimited(db, account, req.model, e.message, e.releaseAt, who);
        else if (e.cls === 'auth') markAuthBlocked(db, account, e.message, who);
        else if ((e.cls === 'overloaded' || e.cls === 'network') && transient < backoff.length) {
          await new Promise<void>((res) => { const t = setTimeout(res, backoff[transient]); req.signal?.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true }); });
          transient++;
        } else throw e;
      } finally {
        leave();
      }
    }
  };
}

/** 정해진 계정 하나로만 부른다(큐 작업: 계정 선택과 실패 처리는 엔진이 한다). 사용량은 같은 표에 남는다. */
export function fixedCall(db: Db, account: Row, ctx: { profile_id?: string | null; session_id?: string | null; task_id?: string | null; project_id?: string | null }, backoff = BACKOFF): ModelCall {
  return async (req, purpose) => {
    for (let transient = 0; ; transient++) {
      const t0 = now();
      const rec = { account_id: account.id, profile_id: ctx.profile_id ?? null, session_id: ctx.session_id ?? null, task_id: ctx.task_id ?? null, project_id: ctx.project_id ?? null, model: req.model, purpose };
      try {
        const res = await providerFor(account).complete(req);
        recordModelCall(db, { ...rec, model: res.model || req.model, duration_ms: now() - t0, ok: true, usage: res.usage, limits: res.limits });
        checkBudget(db, account);
        return { res, account, requested: account };
      } catch (e) {
        if ((e as Error).name !== 'AbortError') recordModelCall(db, { ...rec, duration_ms: now() - t0, ok: false, error_class: e instanceof ProviderError ? e.cls : 'error' });
        if (e instanceof ProviderError && (e.cls === 'overloaded' || e.cls === 'network') && transient < backoff.length) {
          await new Promise((res) => setTimeout(res, backoff[transient]));
          continue;
        }
        throw e;
      }
    }
  };
}

/** 세션별 실시간 이벤트(글자 조각, 도구 진행). 웹 화면이 구독한다. 저장되는 것은 메시지이고, 이것은 보여 주기용이다. */
export const sessionBus = new EventEmitter();
sessionBus.setMaxListeners(0);

export interface RunnerOptions {
  owner: string;
  maxParallel?: number;
  approve?: (sessionId: string, req: { tool: string; summary: string; reason: string; input: Row; detail?: string }) => Promise<ApprovalChoice>;
  onEvent?: (sessionId: string, ev: LoopEvent) => void;
  backoff?: number[];
  /** 내줄 도구(시험용). 없으면 기본 도구 전체. */
  tools?: Tool[];
}

export class SessionRunner {
  db: Db;
  opts: RunnerOptions;
  active = new Map<string, AbortController>();
  private promises = new Set<Promise<void>>();

  constructor(db: Db, opts: RunnerOptions) {
    this.db = db;
    this.opts = opts;
  }

  /** 재시작 복구: 실행 중이던 턴은 다시 큐로. 루프가 저장된 지점부터 이어 간다. */
  recover(): void {
    for (const t of this.db.all("SELECT id, session_id FROM turns WHERE status = 'running'")) {
      this.db.run("UPDATE turns SET status = 'queued', owner = NULL WHERE id = ?", t.id);
      setSessionStatus(this.db, t.session_id, 'idle', '하네스 재시작으로 끊김 — 이어서 실행 대기');
      emit(this.db, { type: 'turn.recovered', actor: 'engine', message: '끊긴 요청을 다시 큐에 넣음', data: { session_id: t.session_id, turn_id: t.id } });
    }
  }

  tick(): void {
    try { sweepHandoffs(this.db); } catch {}
    // 밖에서 멈춘 턴은 실행을 중단한다. DB가 정본이다.
    for (const [turnId, ac] of this.active) {
      const st = this.db.get<{ status: string }>('SELECT status FROM turns WHERE id = ?', turnId)?.status;
      if (st !== 'running') ac.abort();
    }
    const busy = new Set(this.db.all("SELECT DISTINCT session_id FROM turns WHERE status = 'running'").map((r) => r.session_id));
    const slots = (this.opts.maxParallel ?? 4) - this.active.size;
    if (slots <= 0) return;
    // 기다리는 턴은 예정 시각이 아니라 계정이 실제로 풀렸는지로 깨운다(사용자가 먼저 풀어 줄 수도 있다).
    const due = this.db.all("SELECT * FROM turns WHERE status IN ('queued','waiting') ORDER BY created_at LIMIT 50");
    let started = 0;
    for (const turn of due) {
      if (started >= slots) break;
      let release = () => {};
      if (busy.has(turn.session_id)) continue;
      const s = this.db.get('SELECT profile_id, kind FROM sessions WHERE id = ?', turn.session_id);
      if (!s) continue;
      if (turn.status === 'waiting') {
        // 계정이 아직 막혀 있으면 깨우지 않는다.
        const profile = inflateProfile(this.db.get('SELECT * FROM profiles WHERE id = ?', s.profile_id)!);
        const route = pickAccount(this.db, profile, profile.model, new Set(), busyFor(turn.session_id));
        if ('wait' in route) {
          if (route.wait.until !== turn.wait_until) this.db.run('UPDATE turns SET wait_until = ? WHERE id = ?', route.wait.until, turn.id);
          continue;
        }
        // 시험 상태의 계정이면 이 턴이 시험을 맡는다. 모델 응답이 와서 계정이 풀릴 때까지 다른 턴은 깨우지 않는다.
        if (route.account && isProbing(this.db, route.account.id)) release = holdProbe(route.account.id, turn.session_id);
      }
      busy.add(turn.session_id);
      started++;
      const p: Promise<void> = this.run(turn).then(() => undefined).finally(() => { release(); this.promises.delete(p); });
      this.promises.add(p);
    }
  }

  /** 턴 하나를 끝까지 돌린다. 이미 다른 곳에서 집었으면 아무것도 하지 않는다. */
  async run(turn: Row): Promise<TurnResult | null> {
    // 도는 중에 걸어 둔 승인 방식은 턴을 집기 직전에 옮긴다 — 기다리던 턴이 새 값으로 돈다(하위 대화의 턴이면 위쪽 대화에도).
    applyNextModeUp(this.db, turn.session_id);
    if (!claimTurn(this.db, turn.id, this.opts.owner)) return null;
    const ac = new AbortController();
    this.active.set(turn.id, ac);
    const s = getSession(this.db, turn.session_id);
    const publish = (ev: LoopEvent) => {
      sessionBus.emit(s.id, ev);
      this.opts.onEvent?.(s.id, ev);
    };
    // 이어 가는 턴이면(이미 입력이 기록돼 있으면) 입력을 다시 넣지 않는다.
    const resumed = Boolean(turn.started_at);
    const attachments = parseJson<Attachment[]>(turn.attachments, []);
    try {
      // CLI 실행기 프로필이면 공식 CLI가 루프를 돌린다(구독 요금제로 대화하는 길).
      const runnerKind = this.db.get<{ runner: string }>('SELECT runner FROM profiles WHERE id = ?', s.profile_id)?.runner ?? 'native';
      const r = isCliChat(runnerKind)
        ? await runCliTurn(this.db, s.id, resumed ? null : turn.input, { signal: ac.signal, onEvent: publish, busy: busyFor(s.id), attachments, turnId: turn.id })
        : await runTurn(
        {
          db: this.db, signal: ac.signal, onEvent: publish, turnId: turn.id, approve: this.opts.approve ? (req) => this.opts.approve!(s.id, req) : undefined, tools: this.opts.tools,
          call: routedCall(this.db, s.profile_id, { session_id: s.id, project_id: s.project_id, task_id: s.task_id }, this.opts.backoff),
          // 다른 역할(위임 대상·검토자)은 그 프로필의 계정 정책으로 부른다.
          callFor: (profileId, sessionId) => routedCall(this.db, profileId, { session_id: sessionId, project_id: s.project_id, task_id: s.task_id }, this.opts.backoff),
        },
        s.id, resumed ? null : turn.input, attachments,
      );
      const cancelled = r.stop === 'cancelled';
      if (this.db.get<{ status: string }>('SELECT status FROM turns WHERE id = ?', turn.id)?.status === 'running') finishTurn(this.db, turn.id, cancelled ? 'cancelled' : 'done', { stop_reason: r.stop });
      // 다른 대화가 넘긴 일이었으면 마지막 답을 보고로 돌려준다. 우편함 편지였으면 답장으로 보낸다.
      this.settle(turn.id, cancelled ? 'cancelled' : 'done', r.text ?? '', null);
      emit(this.db, { type: 'turn.done', actor: 'engine', project_id: s.project_id, task_id: s.task_id, message: cancelled ? '요청 멈춤' : `응답 완료${r.stop !== 'end_turn' ? ` (${r.stop})` : ''}`, data: { session_id: s.id, turn_id: turn.id, stop: r.stop } });
      return r;
    } catch (e) {
      if (e instanceof WaitAccount || e instanceof CliWait) {
        finishTurn(this.db, turn.id, 'waiting', { wait_until: e.until, error: e.message });
        this.db.run('UPDATE turns SET started_at = coalesce(started_at, ?) WHERE id = ?', now(), turn.id);
        setSessionStatus(this.db, s.id, 'waiting_account', e.message);
        emit(this.db, { type: 'turn.waiting', actor: 'engine', project_id: s.project_id, task_id: s.task_id, message: e.message, data: { session_id: s.id, turn_id: turn.id } });
        publish({ type: 'status', text: e.message });
        return null;
      }
      const msg = e instanceof Error ? e.message : String(e);
      finishTurn(this.db, turn.id, 'failed', { error: msg });
      this.settle(turn.id, 'failed', '', msg);
      setSessionStatus(this.db, s.id, 'error', msg.slice(0, 500));
      emit(this.db, { type: 'turn.failed', actor: 'engine', project_id: s.project_id, task_id: s.task_id, message: `요청 실패: ${msg.slice(0, 200)}`, data: { session_id: s.id, turn_id: turn.id } });
      publish({ type: 'status', text: `오류: ${msg}` });
      return null;
    } finally {
      this.active.delete(turn.id);
      // 턴이 끝난 직후: 도는 동안 걸어 둔 승인 방식을 옮긴다.
      applyNextModeUp(this.db, turn.session_id);
    }
  }

  /** 사용자가 아닌 곳에서 온 요청이 끝났을 때의 뒷일. 여기서 난 오류가 턴의 결과를 바꾸지 않게 삼킨다(다음 tick의 sweep이 다시 본다). */
  private settle(turnId: string, status: 'done' | 'failed' | 'cancelled', text: string, error: string | null): void {
    try {
      const turn = this.db.get('SELECT * FROM turns WHERE id = ?', turnId);
      if (!turn?.origin) return;
      settleHandoff(this.db, turn, { status, text, error });
      settleMail(this.db, turn, { status, text, error });
    } catch (e) {
      emit(this.db, { type: 'turn.settle_failed', actor: 'engine', message: `요청 뒷일 실패: ${(e as Error).message.slice(0, 200)}`, data: { turn_id: turnId } });
    }
  }

  async stop(): Promise<void> {
    for (const ac of this.active.values()) ac.abort();
    await Promise.allSettled([...this.promises]);
    // 종료로 끊긴 턴은 취소가 아니라 다시 큐로 돌린다.
    this.db.run("UPDATE turns SET status = 'queued', owner = NULL, ended_at = NULL, stop_reason = NULL WHERE owner = ? AND status = 'cancelled' AND stop_reason = 'cancelled'", this.opts.owner);
  }

  idle(): boolean {
    return this.active.size === 0 && this.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status = 'queued'")!.n === 0;
  }
}
