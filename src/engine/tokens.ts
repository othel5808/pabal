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

// ───────────────────────── 계정 한도 사용률(Claude · Codex · agy) ─────────────────────────

export type BaseLimitWindow = 'five_hour' | 'seven_day';
/** agy는 모델 묶음마다 창이 따로 있다. */
export type AgyLimitGroup = 'gemini' | 'claude_gpt';
/**
 * Claude · Codex는 묶음 없는 두 창, agy는 `묶음:창`.
 * Claude CLI가 그 밖의 창(모델별 주간 seven_day_opus 등, Iris가 모르는 이름)을 알려 주면 `cli:<CLI가 준 이름 그대로>`.
 */
export type LimitWindow = BaseLimitWindow | `${AgyLimitGroup}:${BaseLimitWindow}` | `cli:${string}`;
const LIMIT_WINDOWS: readonly BaseLimitWindow[] = ['five_hour', 'seven_day'];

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

/** CLI가 준 창 이름을 저장할 때 살리는 길이(넘으면 앞부분 + …). */
const CLI_WINDOW_NAME_MAX = 200;

/**
 * CLI가 준 창 이름 → 저장할 이름. 이름이 무엇이든(콜론 · 공백 · 기호 · 한글) 그대로 살린다.
 * 다만 제어 문자(터미널 이스케이프 등)는 `\uXXXX` 글로 바꾸고, 200자를 넘으면 앞 200자 + …로 줄인다. 빈 이름 · 문자열이 아니면 null.
 */
function cliWindowName(name: unknown): string | null {
  if (typeof name !== 'string' || name === '') return null;
  // eslint-disable-next-line no-control-regex
  const safe = name.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return safe.length > CLI_WINDOW_NAME_MAX ? `${safe.slice(0, CLI_WINDOW_NAME_MAX)}…` : safe;
}

/**
 * Claude Code의 `"type":"rate_limit_event"` 줄 하나 → 창별 관측. 정해진 자리만 읽고 나머지 칸(session_id · uuid 등)은 옮기지 않는다.
 * unifiedWindows가 있으면 그 안의 창 전부, 없으면 맨 위 rateLimitType의 한 창. resetsAt은 초 단위 epoch다.
 * five_hour · seven_day는 그 이름으로, 그 밖의 창(seven_day_opus · seven_day_overage_included 등 — Iris가 모르는 이름이라도)은 `cli:<이름>`으로.
 * 창 이름은 무엇이든 살린다(제어 문자만 `\uXXXX` 글로, 200자 넘으면 줄임). 창마다 utilization · resetsAt이 수가 아니거나 이름이 비면 그 창만 버린다 — 예외를 던지지 않는다(문자열이 오면 JSON으로 풀어 본다).
 */
export function claudeRateLimits(ev: unknown): RateLimitObs[] {
  try {
    const e: any = typeof ev === 'string' ? JSON.parse(ev) : ev;
    if (e?.type !== 'rate_limit_event') return [];
    const info = e.rate_limit_info;
    if (!info || typeof info !== 'object') return [];
    const one = (raw: unknown, w: any): RateLimitObs | null => {
      const name = cliWindowName(raw);
      if (name === null) return null;
      if (!w || typeof w !== 'object' || !num(w.utilization) || !num(w.resetsAt)) return null;
      const window: LimitWindow = (LIMIT_WINDOWS as readonly string[]).includes(name) ? (name as BaseLimitWindow) : `cli:${name}`;
      return { window, utilization: w.utilization, resets_at: Math.round(w.resetsAt * 1000), status: typeof w.status === 'string' ? w.status.slice(0, 40) : null };
    };
    const uw = info.unifiedWindows;
    if (uw && typeof uw === 'object' && !Array.isArray(uw)) return Object.keys(uw).map((k) => one(k, uw[k])).filter((o): o is RateLimitObs => o !== null);
    if (uw) return [];
    const o = one(info.rateLimitType, info);
    return o ? [o] : [];
  } catch {
    return [];
  }
}

const CODEX_WINDOWS: Record<number, BaseLimitWindow> = { 300: 'five_hour', 10080: 'seven_day' };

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

/**
 * `agy -p "/usage"`의 글 출력 → 묶음별 창 관측. 줄마다 탭 4칸 `[묶음, 창, 퍼센트, 초기화 시각]`을 읽는다.
 * 묶음: gemini → 'gemini', claude|gpt → 'claude_gpt'. 창: five hour → five_hour, weekly · seven day → seven_day. 모르는 묶음 · 창은 버린다.
 * 퍼센트(0~100)는 창 이름에 Remaining이면 쓴 비율(1 - 남은/100)로 뒤집고, Used면 그대로 0~1로. 둘 다 없으면 버린다.
 * 초기화 시각이 1970-01-01(0 이하)이면 아직 쓰지 않은 창 — resets_at 0으로 둔다. 읽을 수 없으면 버린다.
 * 원래 줄의 다른 글은 옮기지 않는다. 예외를 던지지 않는다.
 */
export function agyUsageLimits(text: string): RateLimitObs[] {
  try {
    if (typeof text !== 'string') return [];
    const out: RateLimitObs[] = [];
    for (const line of text.split(/\r?\n/)) {
      const cols = line.split('\t').map((c) => c.trim());
      if (cols.length < 4) continue;
      const [g, w, p, t] = cols as [string, string, string, string];
      const group: AgyLimitGroup | null = /gemini/i.test(g) ? 'gemini' : /claude|gpt/i.test(g) ? 'claude_gpt' : null;
      const win: BaseLimitWindow | null = /five\s*hour|5\s*h/i.test(w) ? 'five_hour' : /weekly|seven\s*day|7\s*d/i.test(w) ? 'seven_day' : null;
      if (!group || !win) continue;
      const m = /^(\d+(?:\.\d+)?)\s*%$/.exec(p);
      if (!m) continue;
      const val = Number(m[1]);
      if (!Number.isFinite(val) || val < 0 || val > 100) continue;
      let utilization: number;
      if (/remaining/i.test(w)) utilization = Math.round((100 - val) * 100) / 10000;
      else if (/used/i.test(w)) utilization = Math.round(val * 100) / 10000;
      else continue;
      const at = Date.parse(t);
      if (Number.isNaN(at)) continue;
      out.push({ window: `${group}:${win}`, utilization, resets_at: at <= 0 ? 0 : at, status: null });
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
