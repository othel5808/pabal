// 실행의 토큰 사용량을 CLI 결과 줄에서 읽는다. 줄을 JSON으로 풀어 정해진 자리만 본다(정규식으로 세지 않는다 —
// 같은 블록이 한 줄에 여러 번 실릴 수 있다). 알려 주지 않으면 null(0으로 채우지 않는다).
import type { RunUsage } from './runners/types.ts';

const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function addUsage(a: RunUsage | null, b: RunUsage | null): RunUsage | null {
  if (!a) return b;
  if (!b) return a;
  return { input: a.input + b.input, cacheWrite: a.cacheWrite + b.cacheWrite, cacheRead: a.cacheRead + b.cacheRead, output: a.output + b.output };
}

/** Claude Code의 `"type":"result"` 줄. 최상위 modelUsage만 보고, 모델이 여럿이면 더한다. */
export function claudeResultUsage(ev: any): RunUsage | null {
  if (ev?.type !== 'result') return null;
  const mu = ev.modelUsage;
  if (!mu || typeof mu !== 'object') return null;
  let out: RunUsage | null = null;
  for (const m of Object.values(mu) as any[]) {
    if (!m || typeof m !== 'object') continue;
    out = addUsage(out, { input: n(m.inputTokens), cacheWrite: n(m.cacheCreationInputTokens), cacheRead: n(m.cacheReadInputTokens), output: n(m.outputTokens) });
  }
  return out;
}

/** Codex의 `"type":"turn.completed"` 줄. input_tokens는 캐시된 것을 포함하므로 새 입력은 그 차이다. */
export function codexTurnUsage(ev: any): RunUsage | null {
  if (ev?.type !== 'turn.completed') return null;
  const u = ev.usage;
  if (!u || typeof u !== 'object') return null;
  const cached = n(u.cached_input_tokens);
  return { input: Math.max(0, n(u.input_tokens) - cached), cacheWrite: n(u.cache_write_input_tokens), cacheRead: cached, output: n(u.output_tokens) };
}

/** 실행 로그 글 전체에서 사용량을 모은다. Claude의 결과 줄은 마지막 것, Codex의 턴 줄은 모두 더한다. */
export function usageFromLog(text: string): RunUsage | null {
  let claude: RunUsage | null = null;
  let codex: RunUsage | null = null;
  for (const line of text.split('\n')) {
    if (!line.startsWith('{')) continue;
    let ev: any;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    claude = claudeResultUsage(ev) ?? claude;
    codex = addUsage(codex, codexTurnUsage(ev));
  }
  return claude ?? codex;
}

// ───────────────────────── 계정 한도 사용률(Claude · Codex) ─────────────────────────

export type LimitWindow = 'five_hour' | 'seven_day';
const LIMIT_WINDOWS: readonly LimitWindow[] = ['five_hour', 'seven_day'];

/** 창 하나의 관측: 사용률(0~1) · 초기화 시각(ms) · 상태(allowed | allowed_warning | rejected 등, 모르면 null). */
export interface RateLimitObs {
  window: LimitWindow;
  utilization: number;
  resets_at: number;
  status: string | null;
}

/** 실행이 실어 보내는 관측: 창마다 마지막 하나와 그것을 본 시각. */
export interface RateLimitSeen extends RateLimitObs {
  observed_at: number;
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Claude Code의 `"type":"rate_limit_event"` 줄 하나 → 창별 관측. 정해진 자리만 읽고 나머지 칸(session_id · uuid 등)은 옮기지 않는다.
 * unifiedWindows가 있으면 그 안의 five_hour · seven_day만, 없으면 맨 위 rateLimitType의 한 창만. resetsAt은 초 단위 epoch다.
 * 꼴이 다르면 버린다 — 예외를 던지지 않는다(문자열이 오면 JSON으로 풀어 본다).
 */
export function claudeRateLimits(ev: unknown): RateLimitObs[] {
  try {
    const e: any = typeof ev === 'string' ? JSON.parse(ev) : ev;
    if (e?.type !== 'rate_limit_event') return [];
    const info = e.rate_limit_info;
    if (!info || typeof info !== 'object') return [];
    const one = (window: LimitWindow, w: any): RateLimitObs | null => {
      if (!w || typeof w !== 'object' || !num(w.utilization) || !num(w.resetsAt)) return null;
      return { window, utilization: w.utilization, resets_at: Math.round(w.resetsAt * 1000), status: typeof w.status === 'string' ? w.status.slice(0, 40) : null };
    };
    const uw = info.unifiedWindows;
    if (uw && typeof uw === 'object') return LIMIT_WINDOWS.map((k) => one(k, uw[k])).filter((o): o is RateLimitObs => o !== null);
    if (LIMIT_WINDOWS.includes(info.rateLimitType)) {
      const o = one(info.rateLimitType, info);
      return o ? [o] : [];
    }
    return [];
  } catch {
    return [];
  }
}

const CODEX_WINDOWS: Record<number, LimitWindow> = { 300: 'five_hour', 10080: 'seven_day' };

/**
 * Codex의 `rate_limits` 객체(rollout 줄의 `payload.rate_limits`, 또는 줄 맨 위의 `rate_limits`) → 창별 관측.
 * primary · secondary의 window_minutes가 300이면 5시간 창, 10080이면 7일 창. used_percent(0~100) → 0~1, resets_at(초) → ms.
 * limit_id가 'codex'가 아닌 버킷은 무시한다(기본 창을 덮어쓰지 않게). 상태 문자열은 오지 않으므로 status는 null.
 * credits · plan_type 등 나머지 칸은 옮기지 않는다. 꼴이 다르면 버린다 — 예외를 던지지 않는다.
 */
export function codexRateLimits(ev: unknown): RateLimitObs[] {
  try {
    const e: any = typeof ev === 'string' ? JSON.parse(ev) : ev;
    if (!e || typeof e !== 'object') return [];
    const rl = e.rate_limits ?? e.payload?.rate_limits;
    if (!rl || typeof rl !== 'object') return [];
    if (typeof rl.limit_id === 'string' && rl.limit_id !== '' && rl.limit_id !== 'codex') return [];
    const out: RateLimitObs[] = [];
    for (const w of [rl.primary, rl.secondary]) {
      if (!w || typeof w !== 'object') continue;
      const window = num(w.window_minutes) ? CODEX_WINDOWS[w.window_minutes] : undefined;
      if (!window || !num(w.used_percent) || w.used_percent < 0 || w.used_percent > 100 || !num(w.resets_at) || w.resets_at <= 0) continue;
      out.push({ window, utilization: Math.round(w.used_percent * 100) / 10000, resets_at: Math.round(w.resets_at * 1000), status: null });
    }
    return out;
  } catch {
    return [];
  }
}

/** 한 실행에서 본 관측을 창마다 마지막 하나로 모은다. parse: 줄 하나 → 관측(기본은 Claude의 rate_limit_event). */
export function rateLimitCollector(parse: (ev: unknown) => RateLimitObs[] = claudeRateLimits): { see: (ev: unknown, at?: number) => void; list: () => RateLimitSeen[] } {
  const last = new Map<LimitWindow, RateLimitSeen>();
  return {
    see(ev, at = Date.now()) {
      for (const o of parse(ev)) last.set(o.window, { ...o, observed_at: at });
    },
    list: () => [...last.values()],
  };
}
