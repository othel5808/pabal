// 기능 사용 집계: 하네스 기능이 실제로 쓰였는지 숫자로 보여 준다.
// "기능은 있는데 안 쓰였다"를 감이 아니라 기록으로 확인하기 위한 것이다.
import type { Db, Row } from './db.ts';
import { IrisError, fmtTime, fmtTokens, now, parseJson } from './util.ts';
import { setAccountState } from './config.ts';
import type { RateLimitSeen } from '../engine/tokens.ts';

export type CallOutcome = 'ok' | 'error' | 'denied';

export function recordToolCall(db: Db, c: { session_id: string; project_id?: string | null; profile_id?: string | null; tool: string; kind: string; outcome: CallOutcome; duration_ms?: number | null; detail?: string | null }): void {
  db.run('INSERT INTO tool_calls (session_id, project_id, profile_id, tool, kind, outcome, duration_ms, detail, created_at) VALUES (?,?,?,?,?,?,?,?,?)', c.session_id, c.project_id ?? null, c.profile_id ?? null, c.tool, c.kind, c.outcome, c.duration_ms ?? null, c.detail || null, now());
}

/** 스킬별로 몇 번 불렸는지. 설치만 돼 있고 한 번도 안 불린 스킬을 가려낸다. */
export function skillUsage(db: Db): Map<string, { loads: number; last: number }> {
  const out = new Map<string, { loads: number; last: number }>();
  for (const r of db.all("SELECT detail, count(*) AS n, max(created_at) AS last FROM tool_calls WHERE tool = 'load_skill' AND outcome = 'ok' AND detail IS NOT NULL GROUP BY detail")) out.set(r.detail, { loads: r.n, last: r.last });
  return out;
}

/** 하네스가 스스로 한 일(모델이 부르지 않아도 일어난 것)도 같은 표에 남긴다. tool 이름 앞에 "harness:"가 붙는다. */
export function recordHarness(db: Db, session: Row, what: string, outcome: CallOutcome = 'ok', durationMs: number | null = null): void {
  recordToolCall(db, { session_id: session.id, project_id: session.project_id, profile_id: session.profile_id, tool: `harness:${what}`, kind: 'harness', outcome, duration_ms: durationMs });
}

export interface UsageOptions {
  /** 최근 며칠(기본 30). */
  days?: number;
  project_id?: string | null;
}

/** 기능별 사용량: 호출 수, 그 기능을 한 번이라도 쓴 세션 수와 비율. 하위·리뷰 세션은 부모 대화에 속하므로 세션 수에서 뺀다. */
export function usageReport(db: Db, features: Record<string, string>, opts: UsageOptions = {}): Row {
  const since = now() - (opts.days ?? 30) * 86_400_000;
  const where = `c.created_at >= ?${opts.project_id ? ' AND c.project_id = ?' : ''}`;
  const params: unknown[] = opts.project_id ? [since, opts.project_id] : [since];
  const sessions = db.get<{ n: number }>(
    `SELECT count(*) AS n FROM sessions s WHERE s.kind IN ('chat','task') AND s.created_at >= ?${opts.project_id ? ' AND s.project_id = ?' : ''}
       AND EXISTS (SELECT 1 FROM messages m WHERE m.session_id = s.id AND m.role = 'assistant')`,
    ...params,
  )!.n;
  const tools = db.all(
    `SELECT c.tool, count(*) AS calls, sum(c.outcome = 'error') AS errors, sum(c.outcome = 'denied') AS denied,
            count(DISTINCT CASE WHEN s.kind IN ('chat','task') THEN c.session_id END) AS sessions
     FROM tool_calls c JOIN sessions s ON s.id = c.session_id WHERE ${where} GROUP BY c.tool ORDER BY calls DESC`,
    ...params,
  );
  const byFeature = new Map<string, { feature: string; calls: number; tools: string[] }>();
  for (const t of tools) {
    const f = t.tool.startsWith('harness:') ? `하네스 자동: ${t.tool.slice(8)}` : t.tool.startsWith('mcp__') ? '외부 도구(MCP)' : features[t.tool];
    if (!f) continue;
    const e = byFeature.get(f) ?? { feature: f, calls: 0, tools: [] };
    e.calls += t.calls;
    e.tools.push(t.tool);
    byFeature.set(f, e);
  }
  const featureRows = [...byFeature.values()].map((f) => {
    const n = db.get<{ n: number }>(
      `SELECT count(DISTINCT c.session_id) AS n FROM tool_calls c JOIN sessions s ON s.id = c.session_id
       WHERE ${where} AND s.kind IN ('chat','task') AND c.tool IN (${f.tools.map(() => '?').join(',')})`,
      ...params, ...f.tools,
    )!.n;
    return { feature: f.feature, calls: f.calls, sessions: n, share: sessions ? Math.round((n / sessions) * 100) : 0 };
  });
  // 한 번도 안 쓰인 기능도 0으로 보여 준다. 나누기 알림(하네스 자동)도 늘 한 줄을 둔다.
  for (const f of new Set([...Object.values(features), '하네스 자동: 나누기 알림'])) if (!featureRows.some((r) => r.feature === f)) featureRows.push({ feature: f, calls: 0, sessions: 0, share: 0 });
  // 나누기 알림: 보낸 횟수와, 알림 뒤 그 요청에서 delegate가 불린 횟수(알림 기록의 detail에 센다 — agent/split-nudge.ts).
  const nudge = db.get<{ sent: number; delegated: number | null }>(
    `SELECT count(*) AS sent, sum(CAST(COALESCE(c.detail, '0') AS INTEGER)) AS delegated FROM tool_calls c WHERE ${where} AND c.tool = 'harness:나누기 알림'`,
    ...params,
  )!;
  featureRows.sort((a, b) => b.calls - a.calls || a.feature.localeCompare(b.feature));
  // 전체 시험 되풀이: 끝난 작업자 실행 가운데 전체 시험을 두 번 이상 돌린 실행(engine noteFullTestRepeat의 이벤트) 수.
  const runWhere = `r.stage = 'work' AND r.status != 'running' AND r.started_at >= ?${opts.project_id ? ' AND t.project_id = ?' : ''}`;
  const workRuns = db.get<{ n: number }>(`SELECT count(*) AS n FROM runs r JOIN tasks t ON t.id = r.task_id WHERE ${runWhere}`, ...params)!.n;
  const repeated = db.get<{ n: number }>(
    `SELECT count(DISTINCT json_extract(e.data, '$.run_id')) AS n FROM events e JOIN runs r ON r.id = json_extract(e.data, '$.run_id') JOIN tasks t ON t.id = r.task_id
     WHERE e.type = 'run.full_test_repeat' AND ${runWhere}`,
    ...params,
  )!.n;
  const perSession = sessions ? Math.round((tools.filter((t) => !t.tool.startsWith('harness:')).reduce((a, t) => a + t.calls, 0) / sessions) * 10) / 10 : 0;
  return { days: opts.days ?? 30, sessions, calls_per_session: perSession, features: featureRows, tools, split_nudge: { sent: nudge.sent, delegated: nudge.delegated ?? 0 }, full_test_repeat: { runs: workRuns, repeated } };
}

// ───────────────────────── 사용량 미터 ─────────────────────────

export interface ModelCallRecord {
  account_id?: string | null; profile_id?: string | null; session_id?: string | null; task_id?: string | null; project_id?: string | null;
  model: string; purpose: string; duration_ms?: number | null; ok: boolean; error_class?: string | null;
  usage?: { input: number; output: number; cacheRead: number; cacheWrite: number } | null;
  limits?: Row | null;
}

/** 모델 호출 한 건을 남긴다. 주 호출·요약·회고·검색·위임·검토가 모두 여기로 온다 — 계정이 실제로 쓴 양은 이 표가 정본이다. */
export function recordModelCall(db: Db, c: ModelCallRecord): void {
  const u = c.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  db.run(
    'INSERT INTO model_calls (account_id, profile_id, session_id, task_id, project_id, model, purpose, input, output, cache_read, cache_write, duration_ms, ok, error_class, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    c.account_id ?? null, c.profile_id ?? null, c.session_id ?? null, c.task_id ?? null, c.project_id ?? null, c.model, c.purpose, u.input, u.output, u.cacheRead, u.cacheWrite, c.duration_ms ?? null, c.ok ? 1 : 0, c.error_class ?? null, now(),
  );
  if (c.account_id && c.limits) {
    db.run('INSERT INTO account_limits (account_id, model, data, measured_at) VALUES (?,?,?,?) ON CONFLICT(account_id, model) DO UPDATE SET data = excluded.data, measured_at = excluded.measured_at', c.account_id, c.model, JSON.stringify(c.limits), now());
  }
}

const startOfDay = (t = now()): number => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** 추정 비용(달러). 캐시에서 읽은 입력은 입력 단가의 10%, 캐시에 쓴 입력은 125%로 셈한다 — 공급자마다 다를 수 있어 "추정"이다. */
export function estimateCost(account: Row, t: { input: number; output: number; cache_read: number; cache_write: number }): number | null {
  if (account.price_in == null && account.price_out == null) return null;
  const pin = account.price_in ?? 0;
  const pout = account.price_out ?? 0;
  return (t.input * pin + t.cache_read * pin * 0.1 + t.cache_write * pin * 1.25 + t.output * pout) / 1_000_000;
}

function totals(db: Db, accountId: string, since: number): { calls: number; input: number; output: number; cache_read: number; cache_write: number; tokens: number } {
  const r = db.get(
    'SELECT count(*) AS calls, coalesce(sum(input),0) AS input, coalesce(sum(output),0) AS output, coalesce(sum(cache_read),0) AS cache_read, coalesce(sum(cache_write),0) AS cache_write FROM model_calls WHERE account_id = ? AND created_at >= ? AND ok = 1',
    accountId, since,
  )!;
  return { calls: r.calls, input: r.input, output: r.output, cache_read: r.cache_read, cache_write: r.cache_write, tokens: r.input + r.output + r.cache_read + r.cache_write };
}

/**
 * 하루 예산을 넘었으면 이 계정을 다음 날 0시까지 "한도 대기"로 둔다. 공급자의 한도와 같은 길을 탄다:
 * 프로필에 대체 계정이 있으면 그쪽으로 옮기고, 없으면 기다렸다가 자동으로 이어 간다.
 */
/** 오늘 하루 예산(달러)에서 남은 금액. 예산이나 단가가 없으면 null. CLI에 요청당 비용 상한으로 넘긴다. */
export function remainingBudgetUsd(db: Db, account: Row): number | null {
  if (account.daily_budget_usd == null) return null;
  const cost = estimateCost(account, totals(db, account.id, startOfDay()));
  return cost == null ? null : Math.max(0, account.daily_budget_usd - cost);
}

export function checkBudget(db: Db, account: Row): string | null {
  if (account.daily_tokens == null && account.daily_budget_usd == null) return null;
  const t = totals(db, account.id, startOfDay());
  const cost = estimateCost(account, t);
  const over = account.daily_tokens != null && t.tokens >= account.daily_tokens
    ? `오늘 ${t.tokens.toLocaleString()}토큰 사용 — 하루 예산 ${Number(account.daily_tokens).toLocaleString()}토큰 도달`
    : account.daily_budget_usd != null && cost != null && cost >= account.daily_budget_usd
      ? `오늘 추정 비용 $${cost.toFixed(2)} — 하루 예산 $${Number(account.daily_budget_usd).toFixed(2)} 도달`
      : null;
  if (!over) return null;
  if (db.get("SELECT 1 FROM account_states WHERE account_id = ? AND model = '*' AND status = 'limited'", account.id)) return over;
  const release = startOfDay() + 86_400_000;
  setAccountState(db, account.id, '*', { status: 'limited', reason: `${over}. ${fmtTime(release).slice(0, 16)} 에 다시 열림(계정 화면에서 먼저 풀 수 있음)`, evidence: `호출 ${t.calls}건 · 입력 ${t.input} · 출력 ${t.output} · 캐시 읽기 ${t.cache_read} · 캐시 쓰기 ${t.cache_write}`, release_at: release }, 'engine');
  return over;
}

/** 계정별 사용량: 오늘·7일·30일의 호출과 토큰, 추정 비용, 예산 대비, 공급자가 알려 준 남은 한도, 지금 막혀 있는 이유. */
export function accountUsage(db: Db, nowMs = now()): Row[] {
  const t0 = startOfDay();
  const states = db.all('SELECT * FROM account_states');
  const limits = db.all('SELECT * FROM account_limits');
  return db.all('SELECT * FROM accounts ORDER BY created_at').map((a) => {
    const period = (since: number) => {
      const t = totals(db, a.id, since);
      return { ...t, cost: estimateCost(a, t) };
    };
    const today = period(t0);
    // CLI 실행기(claude·codex)는 토큰을 알려 주지 않고 실행별 비용만 알려 준다.
    const cli = (since: number) => db.get<{ n: number; cost: number | null }>('SELECT count(*) AS n, sum(cost_usd) AS cost FROM runs WHERE account_used = ? AND started_at >= ?', a.id, since)!;
    const lim = limits.filter((l) => l.account_id === a.id).sort((x, y) => y.measured_at - x.measured_at)[0];
    const failed = db.get<{ n: number }>('SELECT count(*) AS n FROM model_calls WHERE account_id = ? AND created_at >= ? AND ok = 0', a.id, t0)!.n;
    return {
      id: a.id, name: a.name, runner: a.runner, provider: a.provider, price_in: a.price_in, price_out: a.price_out, daily_tokens: a.daily_tokens, daily_budget_usd: a.daily_budget_usd,
      today, week: period(t0 - 6 * 86_400_000), month: period(t0 - 29 * 86_400_000), failed_today: failed,
      cli_runs: { today: cli(t0), week: cli(t0 - 6 * 86_400_000), month: cli(t0 - 29 * 86_400_000) },
      budget_used: a.daily_tokens != null ? Math.min(100, Math.round((today.tokens / a.daily_tokens) * 100)) : a.daily_budget_usd != null && today.cost != null ? Math.min(100, Math.round((today.cost / a.daily_budget_usd) * 100)) : null,
      limits: lim ? { ...parseJson<Row>(lim.data, {}), model: lim.model, measured_at: lim.measured_at } : null,
      cli_limits: CLI_LIMIT_RUNNERS.has(a.runner) ? accountCliLimits(db, a.id, nowMs, { withExpired: true }) : null,
      states: states.filter((s) => s.account_id === a.id),
      by_purpose: db.all('SELECT purpose, count(*) AS calls, sum(input + output + cache_read + cache_write) AS tokens FROM model_calls WHERE account_id = ? AND created_at >= ? AND ok = 1 GROUP BY purpose ORDER BY tokens DESC', a.id, t0 - 29 * 86_400_000),
    };
  });
}

// ───────────────────────── 실행별 토큰 · 계정별 요약 ─────────────────────────

/** 이만큼을 넘긴 실행은 "큰 실행"으로 알린다(끊지 않는다). 걸음마다 그때까지의 대화를 다시 읽어 캐시 읽기가 걸음 수의 제곱으로 는다. */
export const LONG_RUN_STEPS = 150;
/** 환산 비용 옆에 늘 붙이는 꼬리표. */
export const COST_NOTE = 'API 환산 추정 — 구독은 과금되지 않음';
/** 계정의 사용량 창(5시간). usage_window_usd는 이 창을 기준으로 한다. */
export const WINDOW_MS = 5 * 3_600_000;

/** 큰 실행의 안내 한 줄. 150걸음 이하면 null. */
export function longRunNote(run: Row): string | null {
  if (!(run.steps > LONG_RUN_STEPS)) return null;
  return `이 실행은 ${run.steps}걸음${run.tokens_cache_read != null ? ` · 캐시 읽기 ${fmtTokens(run.tokens_cache_read)}` : ''} — 작업을 나누면 줄어듭니다`;
}

/** --since 값: 5h · 24h · 7d · 30m 같은 길이, 또는 시각(2026-12-04T09:00 등). 시작 시각(ms)을 돌려준다. */
export function parseSince(v: string | undefined | null, nowMs = now()): number {
  const s = (v ?? '5h').trim();
  const rel = /^(\d+(?:\.\d+)?)\s*(m|h|d)$/i.exec(s);
  if (rel) return nowMs - Number(rel[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[rel[2]!.toLowerCase() as 'm']!;
  const t = /^\d{4}-\d{2}-\d{2}/.test(s) ? Date.parse(s) : NaN;
  if (Number.isNaN(t)) throw new IrisError('bad_args', `--since 값을 읽을 수 없습니다: ${s} (예: 5h, 24h, 7d, 2026-12-04T09:00)`);
  return t;
}

/**
 * CLI가 실행 중에 알려 준 계정 한도 사용률을 (계정, 창)마다 마지막 관측 하나로 남긴다. 더 오래된 관측으로는 덮어쓰지 않는다.
 * 계정이 없으면(어느 계정인지 모르면) 남기지 않는다. 창별 네 값만 저장한다. 실패해도 던지지 않는다 — 보여 주기용이다.
 */
export function recordRateLimits(db: Db, accountId: string | null | undefined, limits: RateLimitSeen[] | null | undefined): void {
  if (!accountId || !limits?.length) return;
  for (const l of limits) {
    try {
      db.run(
        `INSERT INTO account_cli_limits (account_id, window, utilization, resets_at, status, observed_at) VALUES (?,?,?,?,?,?)
         ON CONFLICT(account_id, window) DO UPDATE SET utilization = excluded.utilization, resets_at = excluded.resets_at, status = excluded.status, observed_at = excluded.observed_at
         WHERE excluded.observed_at >= account_cli_limits.observed_at`,
        accountId, l.window, l.utilization, l.resets_at, l.status ?? null, l.observed_at,
      );
    } catch {}
  }
}

/**
 * 한 실행이 알려 준 한도 관측을 남길 계정 id들. 계정이 정해진 실행은 그 계정 하나.
 * agy는 계정마다 로그인 폴더가 없고 CLI의 로그인 하나를 쓰므로, 계정 없이(프로필에 계정을 잇지 않고) 돈 agy 실행의 관측은
 * 등록된 agy 계정 모두의 것으로 본다 — 한도 새로고침(refreshAgyLimits, 계정 지정 없음)과 같은 규칙. 그 밖의 실행기는 계정 없으면 어느 계정인지 몰라 빈 목록.
 */
export function limitAccountIds(db: Db, runner: string, account: Row | null | undefined): string[] {
  if (account?.id) return [account.id as string];
  if (runner !== 'agy') return [];
  return db.all<{ id: string }>("SELECT id FROM accounts WHERE runner = 'agy' ORDER BY created_at").map((r) => r.id);
}

/** 실행 중에 한도 사용률을 알려 주는 CLI 실행기. */
export const CLI_LIMIT_RUNNERS = new Set(['claude', 'codex', 'agy']);

/** agy의 모델 묶음(보이는 순서 고정). */
const AGY_GROUPS = [
  { id: 'gemini', label: 'Gemini' },
  { id: 'claude_gpt', label: 'Claude · GPT' },
] as const;

export interface CliLimitGroup { id: string; label: string; five_hour: CliWindowObs | null; seven_day: CliWindowObs | null }
/** CLI가 알려 준 그 밖의 창 하나: window는 CLI가 준 이름 그대로, model은 모델별 주간 창(seven_day_<모델>)일 때 그 모델 이름. remaining_pct: 아래 CliWindowObs와 같다. */
export interface CliOtherWindow { window: string; model: string | null; utilization: number; remaining_pct: number; resets_at: number | null; status: string | null; observed_at: number }
/**
 * 지금 창 하나의 관측. remaining_pct: 남은 퍼센트(0 ~ 100 정수) — 서버가 한 번 정해 내보내고, 사이드바 · AI 계정 화면 · iris account usage는
 * 다시 셈하지 않고 이 값(쓴 양을 보이는 곳은 100 − 이 값)을 글로 바꾸기만 한다(같은 값이 반올림 차이로 1%씩 어긋나지 않게).
 */
export interface CliWindowObs { utilization: number; remaining_pct: number; resets_at: number | null; status: string | null; observed_at: number }
/**
 * 초기화 시각이 지난 관측 하나(지난 창). 사용률은 싣지 않는다 — 지난 창의 값을 지금 남은 양처럼 보이지 않게.
 * window: five_hour · seven_day, 또는 CLI가 준 그 밖의 창 이름 그대로. group: agy 묶음의 이름표(Gemini 등), 그 밖은 null. model: 모델별 주간 창이면 그 모델.
 */
export interface CliExpiredWindow { window: string; group: string | null; model: string | null; resets_at: number; observed_at: number }
/** expired: withExpired로 물었고 지난 관측이 있을 때만 싣는다(저장된 창 이름 순). */
export interface CliLimits { five_hour: CliWindowObs | null; seven_day: CliWindowObs | null; groups?: CliLimitGroup[]; others?: CliOtherWindow[]; expired?: CliExpiredWindow[] }

/** 쓴 퍼센트 → 남은 퍼센트(0 ~ 100 정수). 남은 양을 셈하는 곳은 이 하나다. */
const left = (usedPct: number): number => Math.max(0, Math.min(100, Math.round(100 - usedPct)));

/** 모델별 주간 창으로 보는 이름: `seven_day_<모델>`. 모델 이름은 Claude의 모델 이름만 — 그 밖(overage_included · oauth_apps 등)은 모델이 아니다. */
const MODEL_WEEKLY = /^seven_day_(opus|sonnet|haiku|fable)$/;
export const modelOfWindow = (window: string): string | null => MODEL_WEEKLY.exec(window)?.[1] ?? null;

/**
 * 계정의 창별 관측. 초기화 시각이 지난 관측은 null(지금의 사용률이 아니다).
 * resets_at 0(agy가 1970-01-01로 알려 준 아직 쓰지 않은 창)은 지나지 않은 것으로 보고 resets_at: null로 돌려준다.
 * agy의 `묶음:창` 관측은 groups에 고정 순서(Gemini → Claude · GPT)로 모은다 — 관측이 하나도 없으면 groups 키를 싣지 않는다.
 * CLI가 알려 준 그 밖의 창(`cli:<이름>` — 모델별 주간 · Iris가 모르는 종류)은 others에 창 이름 순으로 — 없으면 others 키를 싣지 않는다.
 * withExpired: 지난 관측을 지금 값 자리에 넣지 않고 expired 목록(사용률 없이)으로 따로 싣는다 — 화면이 "지난 창의 값"이라고 알리게.
 * 묻지 않으면(대화 상세 sessionAccount 등) 지금처럼 뺀다.
 */
export function accountCliLimits(db: Db, accountId: string, nowMs = now(), opts: { withExpired?: boolean } = {}): CliLimits {
  const out: CliLimits = { five_hour: null, seven_day: null };
  const grouped = new Map<string, { five_hour: CliWindowObs | null; seven_day: CliWindowObs | null }>();
  const others: CliOtherWindow[] = [];
  const expired: CliExpiredWindow[] = [];
  for (const r of db.all('SELECT window, utilization, resets_at, status, observed_at FROM account_cli_limits WHERE account_id = ? ORDER BY window', accountId)) {
    const isOther = String(r.window).startsWith('cli:');
    const name = isOther ? String(r.window).slice(4) : null;
    const [g, w] = isOther ? [null, name!] : String(r.window).includes(':') ? String(r.window).split(':', 2) : [null, String(r.window)];
    if (!w || (!isOther && w !== 'five_hour' && w !== 'seven_day')) continue;
    const group = g === null ? null : AGY_GROUPS.find((x) => x.id === g) ?? undefined;
    if (group === undefined) continue;
    if (!(r.resets_at > nowMs || r.resets_at === 0)) {
      if (opts.withExpired) expired.push({ window: w, group: group?.label ?? null, model: isOther ? modelOfWindow(w) : null, resets_at: r.resets_at, observed_at: r.observed_at });
      continue;
    }
    const v: CliWindowObs = { utilization: r.utilization, remaining_pct: left(r.utilization * 100), resets_at: r.resets_at > 0 ? r.resets_at : null, status: r.status, observed_at: r.observed_at };
    if (isOther) others.push({ window: w, model: modelOfWindow(w), ...v });
    else if (group === null) out[w as 'five_hour' | 'seven_day'] = v;
    else {
      const slot = grouped.get(group.id) ?? { five_hour: null, seven_day: null };
      slot[w as 'five_hour' | 'seven_day'] = v;
      grouped.set(group.id, slot);
    }
  }
  const groups = AGY_GROUPS.filter((x) => grouped.has(x.id)).map((x) => ({ id: x.id, label: x.label, ...grouped.get(x.id)! }));
  if (groups.length) out.groups = groups;
  if (others.length) out.others = others;
  if (expired.length) out.expired = expired;
  return out;
}

const STATE_WEIGHT: Record<string, number> = { auth_blocked: 3, limited: 2, probe: 1 };

/**
 * 대화 상세에 싣는 "이 대화의 계정"과 그 계정의 상태 · 한도. 이미 있는 기록만 읽는다(새로 재지 않는다 · 한도 판단에 쓰지 않는다).
 * 계정: 이 대화의 model_calls 가운데 계정이 적힌 마지막 호출의 계정(source 'last_call'), 없으면 프로필의 기본 계정(source 'profile'). 둘 다 없거나 지워졌으면 null.
 * 상태: model IN ('*', 대화의 모델) 가운데 가장 무거운 것의 이름과 해제 시각만 — 사유 · 증거 글은 싣지 않는다.
 * 한도 kind: observed(CLI 창 관측, 초기화 전) · not_observed(claude · codex · agy인데 초기화 전 관측 없음) · provider(native 공급자 머리글) · unknown(남은 양을 알려 주지 않는 계정).
 * agy의 묶음 관측(groups)이 있으면, 대화의 모델(없으면 프로필의 모델)이 속한 묶음을 active_group('gemini' | 'claude_gpt')으로 싣는다 — 그 묶음이 관측됐을 때만.
 * 계정의 identity · config_dir · key_env · base_url 등은 싣지 않는다 — 이름으로만.
 */
export function sessionAccount(db: Db, sessionId: string, nowMs = now()): Row | null {
  const s = db.get('SELECT profile_id, model FROM sessions WHERE id = ?', sessionId);
  if (!s) return null;
  const call = db.get('SELECT account_id, created_at FROM model_calls WHERE session_id = ? AND account_id IS NOT NULL ORDER BY id DESC LIMIT 1', sessionId);
  const prof = db.get('SELECT account_id, model FROM profiles WHERE id = ?', s.profile_id);
  const accountId: string | null = call?.account_id ?? prof?.account_id ?? null;
  const effectiveModel: string | null = s.model ?? prof?.model ?? null;
  if (!accountId) return null;
  const a = db.get('SELECT id, name, runner FROM accounts WHERE id = ?', accountId);
  if (!a) return null;
  const st = db.all("SELECT status, release_at FROM account_states WHERE account_id = ? AND model IN ('*', ?)", a.id, s.model ?? '*').sort((x, y) => (STATE_WEIGHT[y.status] ?? 0) - (STATE_WEIGHT[x.status] ?? 0))[0];
  let limits: Row = { kind: 'unknown' };
  if (CLI_LIMIT_RUNNERS.has(a.runner)) {
    const cli = accountCliLimits(db, a.id, nowMs);
    const want = cli.groups?.length && effectiveModel ? (/claude|gpt/i.test(effectiveModel) ? 'claude_gpt' : /gemini/i.test(effectiveModel) ? 'gemini' : null) : null;
    const activeGroup = want && cli.groups!.some((g) => g.id === want) ? want : null;
    limits = cli.five_hour || cli.seven_day || cli.groups?.length || cli.others?.length ? { kind: 'observed', ...cli, ...(activeGroup ? { active_group: activeGroup } : {}) } : { kind: 'not_observed' };
  } else if (a.runner === 'native') {
    const lim = db.get('SELECT data, measured_at FROM account_limits WHERE account_id = ? ORDER BY measured_at DESC LIMIT 1', a.id);
    if (lim) {
      const d = parseJson<Row>(lim.data, {});
      const n = (v: unknown) => (typeof v === 'number' ? v : null);
      limits = { kind: 'provider', requests_remaining: n(d.requests_remaining), requests_limit: n(d.requests_limit), tokens_remaining: n(d.tokens_remaining), tokens_limit: n(d.tokens_limit), measured_at: lim.measured_at };
    }
  }
  return {
    id: a.id, name: a.name, runner: a.runner,
    source: call ? 'last_call' : 'profile', last_call_at: call?.created_at ?? null,
    state: st ? { status: st.status, release_at: st.release_at ?? null } : null,
    limits,
  };
}

/**
 * 5시간 창의 어림값: usage_window_usd가 있을 때만, 최근 5시간 실행의 환산 비용으로 셈한다.
 * 그 창 안에 환산 비용을 알려 주지 않은 끝난 실행이 있으면 퍼센트를 셈하지 않는다(pct null, unknown에 그 수).
 */
function windowEstimate(db: Db, a: Row, nowMs: number): { cost: number | null; pct: number | null; unknown: number } {
  if (!a.usage_window_usd) return { cost: null, pct: null, unknown: 0 };
  const wnd = db.get<{ c: number | null; unknown: number | null }>(
    "SELECT sum(cost_usd) AS c, sum(CASE WHEN cost_usd IS NULL AND status <> 'running' THEN 1 ELSE 0 END) AS unknown FROM runs WHERE account_used = ? AND started_at >= ?",
    a.id, nowMs - WINDOW_MS,
  )!;
  const unknown = wnd.unknown ?? 0;
  const cost = wnd.c ?? (unknown ? null : 0);
  return { cost, pct: unknown ? null : Math.round((cost! / a.usage_window_usd) * 100), unknown };
}

type Tokens = { input: number; cache_write: number; cache_read: number; output: number };

/**
 * 계정별 작업 실행 사용량: 실행 수, 환산 비용 합, 토큰 넷의 합, 가장 많이 쓴 실행 3건.
 * 토큰 · 비용을 알려 주지 않은 실행은 합에서 빠진다(0으로 세지 않는다 — 아무 실행도 알려 주지 않았으면 null).
 * 퍼센트는 usage_window_usd가 있을 때만, 최근 5시간의 환산 비용으로 셈한다. 그 창 안에 환산 비용을 알려 주지 않은 끝난 실행이 있으면
 * (Codex 같은) 퍼센트를 셈하지 않고 window_pct=null, window_cost_unknown_runs에 그 수를 둔다 — 모르는 비용을 0으로 보아 "약 0%"로 보이지 않는다.
 * 가장 많이 쓴 실행: 토큰 합 → 환산 비용 → 걸음 순. 걸음만 기록된 실행도 든다(모르는 값은 null).
 * limits: Claude CLI가 실행 중에 알려 준 창별 사용률(five_hour · seven_day · 그 밖의 창은 others). 초기화가 지난 관측은 null — 그때 5시간 창은 위의 어림값을 쓴다.
 */
export function runUsageByAccount(db: Db, since: number, nowMs = now()): { since: number; window_ms: number; cost_note: string; accounts: Row[] } {
  const accounts = db.all('SELECT id, name, runner, usage_window_usd FROM accounts ORDER BY created_at').map((a) => {
    const t = db.get(
      `SELECT count(*) AS runs, sum(cost_usd) AS cost, sum(CASE WHEN cost_usd IS NULL AND status <> 'running' THEN 1 ELSE 0 END) AS cost_unknown, count(tokens_in) AS reported,
              sum(tokens_in) AS input, sum(tokens_cache_write) AS cache_write, sum(tokens_cache_read) AS cache_read, sum(tokens_out) AS output
       FROM runs WHERE account_used = ? AND started_at >= ?`,
      a.id, since,
    )!;
    const tokens: Tokens | null = t.reported ? { input: t.input, cache_write: t.cache_write, cache_read: t.cache_read, output: t.output } : null;
    const top = db.all(
      `SELECT r.id AS run_id, r.task_id, t.title, r.stage, r.steps, r.cost_usd, r.tokens_cache_read AS cache_read
       FROM runs r JOIN tasks t ON t.id = r.task_id
       WHERE r.account_used = ? AND r.started_at >= ? AND (r.tokens_in IS NOT NULL OR r.cost_usd IS NOT NULL OR r.steps > 0)
       ORDER BY coalesce(r.tokens_in + r.tokens_cache_write + r.tokens_cache_read + r.tokens_out, 0) DESC, coalesce(r.cost_usd, 0) DESC, r.steps DESC
       LIMIT 3`,
      a.id, since,
    );
    const { cost: windowCost, pct, unknown } = windowEstimate(db, a, nowMs);
    return {
      id: a.id, name: a.name, runner: a.runner, runs: t.runs, cost_usd: t.cost ?? null, cost_unknown_runs: t.cost_unknown ?? 0, tokens, top,
      usage_window_usd: a.usage_window_usd ?? null, window_cost_usd: windowCost, window_pct: pct, window_cost_unknown_runs: unknown,
      limits: accountCliLimits(db, a.id, nowMs),
    };
  });
  return { since, window_ms: WINDOW_MS, cost_note: COST_NOTE, accounts };
}

// ───────────────────────── 사이드바용 요약 ─────────────────────────

/** 남은 양의 근거. null이면 Iris가 아는 한도 값이 없다(남은 양을 지어내지 않는다). */
export type RemainingBasis = 'cli_observed' | 'agy_read' | 'window_estimate' | 'daily_tokens' | 'daily_budget';
/**
 * quota: 5시간 창(없으면 하루 예산) · weekly: 7일 창 · fable: Claude의 모델별 주간 한도(모델마다 하나).
 * fable 항목에만 model(opus 등) · window(CLI가 준 창 이름, 예: seven_day_opus)가 있고, 관측이 없으면 둘 다 null에 unknown_reason 'not_observed'
 * (CLI가 알려 주지 않았거나 초기화가 지나 지금 쓸 관측이 없음 — 값을 지어내지 않는다).
 */
export interface SummaryItem { key: 'quota' | 'weekly' | 'fable'; group: string | null; remaining_pct: number | null; basis: RemainingBasis | null; resets_at: number | null; observed_at: number | null; model?: string | null; window?: string | null; unknown_reason?: 'not_observed' | 'expired'; expired_window?: ExpiredWindowNote }
/** 쿼터가 대체 근거(창 환산 · 하루 한도)를 보일 때, 그 자리의 5시간 창 관측이 초기화가 지난 것이었다면 그 관측 시각과 지난 초기화 시각(사용률은 싣지 않는다). */
export interface ExpiredWindowNote { resets_at: number; observed_at: number }
/**
 * CLI가 알려 준 그 밖의 창(모델별 주간이 아닌 것 — 예: seven_day_overage_included, Iris가 모르는 이름) 하나. window는 CLI가 준 이름 그대로.
 * 초기화가 지난 관측은 expired: true에 remaining_pct · basis null(지난 창의 사용률을 남은 양으로 보이지 않는다).
 */
export interface SummaryOther { window: string; remaining_pct: number | null; basis: 'cli_observed' | null; status: string | null; resets_at: number | null; observed_at: number; expired?: true }
/** others: 그 밖의 창 관측이 있을 때만 싣는다. */
export interface AccountSummary { id: string; name: string; runner: string; unlimited: boolean; state: { status: string; model: string; release_at: number | null } | null; items: SummaryItem[]; others?: SummaryOther[] }

const LOCAL_URL = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i;

/**
 * 사이드바의 "AI 계정" 칸에 쓰는 가벼운 요약: 계정마다 남은 양 항목과 막힘. 이미 있는 기록만 읽는다(모델을 부르지 않는다).
 * 쓴 양(달러 · 토큰) · 사유 · 증거 글 · 계정의 내부 값(config_dir · key_env · identity · base_url)은 싣지 않는다.
 * 쿼터(quota): 창의 값(CLI 관측 — agy는 읽어 온 묶음별 한도 — 이 없으면 5시간 창 환산 usage_window_usd)과 하루 토큰 · 하루 예산 가운데
 * 가장 적게 남은 것과 그 근거. 아는 것이 없으면 null.
 * 주간(weekly)은 CLI 관측만. Fable(claude 계정의 모델별 주간 한도)은 CLI가 알려 준 seven_day_<모델> 창 — 모델마다 한 항목, 없으면 값 null인 한 항목.
 * 그 밖의 창(CLI가 알려 준 모르는 종류)은 others에 창 이름 그대로.
 * 초기화 시각이 지난 관측(지난 창)은 남은 양으로 쓰지 않는다 — 그 항목은 remaining_pct · basis null에 unknown_reason 'expired', 관측 시각 · 지난 초기화 시각을 싣는다.
 * 다만 쿼터는 지난 5시간 창 대신 쓸 수 있는 근거(창 환산 · 하루 한도)가 있으면 그것을 보이고, 지난 관측은 expired_window(관측 시각 · 지난 초기화 시각)로 따로 싣는다.
 * 쿼터가 5시간 창 관측이 아닌 근거(하루 한도 · 창 환산)를 보일 때 그 창의 관측(지금 값 또는 지난 창)이 있으면, 바로 뒤에 window 'five_hour'인 쿼터 항목으로
 * 그 관측을 더 싣는다(쿼터의 가장 적게 남은 값은 그대로 — 사이드바도 AI 계정 화면 · iris account usage와 같은 창 목록을 보이게).
 * unlimited: 이 컴퓨터에서 도는 모델 서버(base_url이 127.0.0.1 · localhost)이고 하루 예산 · 토큰 · 5시간 창 크기를 정하지 않은 계정 — 항목을 싣지 않는다.
 * state: limited · auth_blocked만(probe는 막힘이 아니다). 계정 전체('*')가 먼저, 다음은 무거운 것.
 */
export function accountSummary(db: Db, nowMs = now()): { accounts: AccountSummary[] } {
  const states = db.all("SELECT account_id, model, status, release_at FROM account_states WHERE status != 'probe'");
  const accounts = db.all('SELECT * FROM accounts ORDER BY created_at').map((a): AccountSummary => {
    const st = states.filter((s) => s.account_id === a.id)
      .sort((x, y) => Number(y.model === '*') - Number(x.model === '*') || (STATE_WEIGHT[y.status] ?? 0) - (STATE_WEIGHT[x.status] ?? 0))[0];
    const base = { id: a.id as string, name: a.name as string, runner: a.runner as string, state: st ? { status: st.status as string, model: st.model as string, release_at: (st.release_at as number | null) ?? null } : null };
    const limited = a.daily_tokens != null || a.daily_budget_usd != null || !!a.usage_window_usd;
    if (a.runner === 'native' && !limited && LOCAL_URL.test(String(a.base_url ?? ''))) return { ...base, unlimited: true, items: [] };

    const unknown = (key: SummaryItem['key'], group: string | null = null): SummaryItem => ({ key, group, remaining_pct: null, basis: null, resets_at: null, observed_at: null });
    const cli = CLI_LIMIT_RUNNERS.has(a.runner) ? accountCliLimits(db, a.id, nowMs, { withExpired: true }) : null;
    const expired = cli?.expired ?? [];
    const expiredOf = (window: string, group: string | null): CliExpiredWindow | null => expired.find((e) => e.window === window && e.group === group) ?? null;
    /** 지금 관측이 있으면 남은 양, 없고 지난 관측이 있으면 지난 창 표시, 둘 다 없으면 모름. */
    const observed = (key: SummaryItem['key'], obs: CliWindowObs | null, basis: RemainingBasis, group: string | null = null, old: CliExpiredWindow | null = null): SummaryItem =>
      obs ? { key, group, remaining_pct: obs.remaining_pct, basis, resets_at: obs.resets_at ?? null, observed_at: obs.observed_at ?? null }
        : old ? { ...unknown(key, group), resets_at: old.resets_at, observed_at: old.observed_at, unknown_reason: 'expired' } : unknown(key, group);
    // Iris가 거는 하루 한도(토큰 · 예산). 창의 한도와 따로 걸리므로, 더 적게 남은 쪽이 실제로 쓸 수 있는 양이다.
    const daily: SummaryItem[] = [];
    if (a.daily_tokens != null || a.daily_budget_usd != null) {
      const t = totals(db, a.id, startOfDay(nowMs));
      const cost = estimateCost(a, t);
      if (a.daily_tokens > 0) daily.push({ ...unknown('quota'), remaining_pct: left((t.tokens / a.daily_tokens) * 100), basis: 'daily_tokens' });
      if (cost != null && a.daily_budget_usd > 0) daily.push({ ...unknown('quota'), remaining_pct: left((cost / a.daily_budget_usd) * 100), basis: 'daily_budget' });
    }
    /** 창의 값(관측 · 환산)과 하루 한도 가운데 가장 적게 남은 것. 같으면 앞의 것(창 → 토큰 → 예산). */
    const tightest = (windowItem: SummaryItem): SummaryItem =>
      [windowItem, ...daily].reduce((x, y) => (y.remaining_pct != null && (x.remaining_pct == null || y.remaining_pct < x.remaining_pct) ? { ...y, group: windowItem.group } : x));
    /** 쿼터가 대체 근거로 채워졌는데 그 자리의 5시간 창 관측이 지난 것이었으면, 그 지난 관측을 따로 싣는다(사이드바가 지난 창과 관측 시각을 알리게). */
    const withExpired = (q: SummaryItem, old: CliExpiredWindow | null): SummaryItem =>
      old && q.unknown_reason !== 'expired' && q.basis !== 'cli_observed' && q.basis !== 'agy_read' ? { ...q, expired_window: { resets_at: old.resets_at, observed_at: old.observed_at } } : q;
    /**
     * 쿼터가 5시간 창 관측이 아닌 근거(하루 한도 · 창 환산)를 보이는데 그 창의 관측(지금 값 또는 지난 창)이 있으면, 그 관측을 window 'five_hour'인
     * 쿼터 항목으로 바로 뒤에 더 싣는다 — 쿼터(가장 적게 남은 것)는 그대로 두고, 사이드바도 AI 계정 화면 · 터미널과 같은 창 목록을 보이게.
     */
    const withWindow = (q: SummaryItem, win: SummaryItem): SummaryItem[] => {
      const fromWindow = (i: SummaryItem) => i.unknown_reason === 'expired' || i.basis === 'cli_observed' || i.basis === 'agy_read';
      return !fromWindow(q) && fromWindow(win) ? [q, { ...win, window: 'five_hour' }] : [q];
    };
    const items: SummaryItem[] = [];
    // agy 묶음: 지금 관측이 있거나 지난 관측만 남은 묶음 모두(고정 순서) — 한 묶음이 다 지나도 그 줄은 "지난 창"으로 남는다.
    const groupLabels = AGY_GROUPS.map((x) => x.label).filter((l) => cli?.groups?.some((g) => g.label === l) || expired.some((e) => e.group === l));
    if (groupLabels.length) {
      for (const label of groupLabels) {
        const g = cli?.groups?.find((x) => x.label === label);
        const old = expiredOf('five_hour', label);
        const win = observed('quota', g?.five_hour ?? null, 'agy_read', label, old);
        items.push(...withWindow(withExpired(tightest(win), old), win), observed('weekly', g?.seven_day ?? null, 'agy_read', label, expiredOf('seven_day', label)));
      }
    } else {
      const basis: RemainingBasis = a.runner === 'agy' ? 'agy_read' : 'cli_observed';
      const old = expiredOf('five_hour', null);
      const win = observed('quota', cli?.five_hour ?? null, basis, null, old);
      let quota = win;
      if (quota.basis === null) {
        const est = windowEstimate(db, a, nowMs);
        if (est.pct != null) quota = { ...unknown('quota'), remaining_pct: left(est.pct), basis: 'window_estimate' };
      }
      // 하루 한도가 있으면 tightest가 그 항목을 고르고, 지난 5시간 관측은 expired_window로 남는다.
      items.push(...withWindow(withExpired(tightest(quota), old), win), observed('weekly', cli?.seven_day ?? null, basis, null, expiredOf('seven_day', null)));
    }
    const models: Array<{ model: string; window: string; obs: CliWindowObs | null; old: CliExpiredWindow | null }> = [
      ...(cli?.others ?? []).filter((o) => o.model).map((o) => ({ model: o.model!, window: o.window, obs: o, old: null })),
      ...expired.filter((e) => e.model).map((e) => ({ model: e.model!, window: e.window, obs: null, old: e })),
    ].sort((x, y) => x.window.localeCompare(y.window));
    if (a.runner === 'claude' || models.length) {
      if (models.length) for (const m of models) items.push({ ...observed('fable', m.obs, 'cli_observed', null, m.old), model: m.model, window: m.window });
      else items.push({ ...unknown('fable'), model: null, window: null, unknown_reason: 'not_observed' });
    }
    const others: SummaryOther[] = [
      ...(cli?.others ?? []).filter((o) => !o.model)
        .map((o): SummaryOther => ({ window: o.window, remaining_pct: o.remaining_pct, basis: 'cli_observed', status: o.status, resets_at: o.resets_at, observed_at: o.observed_at })),
      ...expired.filter((e) => !e.model && e.group === null && e.window !== 'five_hour' && e.window !== 'seven_day')
        .map((e): SummaryOther => ({ window: e.window, remaining_pct: null, basis: null, status: null, resets_at: e.resets_at, observed_at: e.observed_at, expired: true })),
    ];
    return { ...base, unlimited: false, items, ...(others.length ? { others } : {}) };
  });
  return { accounts };
}
