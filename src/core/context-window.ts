// native 대화의 문맥 창 크기를 정한다. 순서: (가) 프로필에 사용자가 적은 값 → (나) 모델 서버에서 읽은 값 → (다) Iris 모델 표 → (라) 가정(DEFAULT_CONTEXT_WINDOW).
// 출처 이름과 화면 글은 src/core/context-usage.ts(웹도 가져다 쓴다 — Node 모듈 없음)에 있고, 네트워크 · DB는 여기에만 둔다.
//
// 서버에서 읽기(나)는 정보 길만 쓴다 — 모델을 부르는 길(/chat/completions · /messages · /api/chat · /api/generate)은 쓰지 않아 요금이 들지 않는다.
// 주소 · 키는 지금 공급자 요청(src/agent/providers/openai.ts)과 목록 조회(src/core/models.ts)처럼 계정의 base_url · key_env로 바로 묻는다
// (url-guard를 끼우지 않는다 — 같은 계정으로 이미 모델을 부르는 길과 같은 주소다). 키는 결과 · 기억 · 오류 글에 싣지 않는다.
// 어떤 실패도 던지지 않는다: 읽지 못하면 다음 순서로 넘어간다(대화를 막지 않는다).
//
// OpenAI 호환 서버가 모델 항목 맨 위에 창 크기를 싣는 이름(2026-12-07 기준 알려진 것 — 이 작업에서 실제 서버에 물어 확인하지는 못했다):
//   context_length      OpenRouter `/api/v1/models`, Together `/v1/models`, Fireworks · DeepInfra
//   context_window      Groq `/openai/v1/models`
//   max_model_len       vLLM `/v1/models`
//   max_context_length  Mistral `/v1/models`, LM Studio `/api/v0/models`
// OpenAI 본사 · Ollama의 `/v1/models`에는 창 크기 자리가 없다. 경유 서비스의 경로 · 공급처별 값(OpenRouter의 `top_provider.context_length`,
// `endpoints[].context_length`, `per_request_limits`, 입력 · 출력 상한)은 모델의 창 크기가 아니라 그 경로의 상한이라 보지 않는다 — 맨 위 자리만 본다.
//
// Ollama: base에서 끝의 `/v1`을 뗀 뿌리의 `GET /api/version`이 `{version}`을 주면 Ollama로 본다. Ollama의 모델 최대 길이(`/api/show`의
// `model_info.*.context_length`)는 서버가 실제로 쓰는 길이와 다를 수 있고(기본은 훨씬 작다), 최대 길이를 쓰면 서버가 말없이 자르는 지금 문제가 그대로다.
// 그래서 실제로 쓰는 길이만 쓴다: 올라 있는 모델(`GET /api/ps`의 `context_length` — 최근 판에만 있다) → 모델 설정(`POST /api/show`의 `parameters` 안 `num_ctx`).
// 둘 다 없으면 읽지 못한 것으로 친다(최대 길이로 넘어가지 않는다).
//
// Anthropic: 목록 조회와 같은 SDK · 자격증명 길로 `models.retrieve`를 불러 `max_input_tokens`를 쓴다.
import Anthropic from '@anthropic-ai/sdk';
import type { Db, Row } from './db.ts';
import { now as clockNow, parseJson } from './util.ts';
import { DEFAULT_CONTEXT_WINDOW, type WindowSource } from './context-usage.ts';

export type { WindowSource } from './context-usage.ts';

export interface ResolvedWindow { window: number; source: WindowSource }

/** 묻는 것: 프로필(실행기 · 창 크기), 계정 행, 모델 이름. */
export interface WindowQuery {
  profile: { runner: string; context_window?: number | null } | null | undefined;
  account: Row | null | undefined;
  model: string | null | undefined;
}

/** 조회 길. 시험에서는 대역을 넣는다(실제 네트워크를 쓰지 않는다). */
export interface WindowDeps {
  fetch: typeof fetch;
  env: NodeJS.ProcessEnv;
  now: () => number;
  /** 서버에서 읽기 전체에 주는 시간(ms). 대화 차례의 앞을 오래 막지 않게 짧게 둔다. */
  timeoutMs: number;
  /** 모델 표(다). 기본은 MODEL_CONTEXT_WINDOWS. */
  table: Readonly<Record<string, number>>;
}

/** 서버에서 읽은 값(읽지 못한 결과도)을 기억하는 기간. 지나면 다시 읽는다. */
export const CONTEXT_WINDOW_CACHE_MS = 24 * 3600_000;
/** 서버에서 읽기 전체의 시간 제한. 하루 한 번 대화 차례 앞에서 기다릴 수 있는 최대. */
export const CONTEXT_WINDOW_TIMEOUT_MS = 5_000;

/**
 * Iris가 아는 모델 표(다). 지금은 비어 있다: 이 컴퓨터에서 근거를 댈 수 있는 창 크기 값이 없고, 지어내지 않는다.
 * Anthropic 모델은 서버(max_input_tokens)에서 읽으므로 표가 없어도 된다. 넣을 때는 근거(문서 · 확인 날짜)를 옆에 적는다.
 */
export const MODEL_CONTEXT_WINDOWS: Readonly<Record<string, number>> = {};

/** 아는 이름(위 주석의 서버별 목록). 이 순서는 뜻이 없다 — 값이 서로 다르면 읽지 못한 것으로 친다. */
export const WINDOW_FIELDS = ['context_length', 'context_window', 'max_model_len', 'max_context_length'] as const;

const defaultDeps = (): WindowDeps => ({ fetch, env: process.env, now: clockNow, timeoutMs: CONTEXT_WINDOW_TIMEOUT_MS, table: MODEL_CONTEXT_WINDOWS });

/** 양의 정수만 창 크기로 받는다. 작다고 버리지 않는다. */
const positiveInt = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);

/**
 * 모델 항목 맨 위의 아는 이름에서 창 크기를 꺼낸다. 없거나(null 포함), 양의 정수가 아닌 값이 있거나, 서로 다른 값이 둘 이상이면 null.
 * 중첩된 자리(top_provider · endpoints 따위)는 보지 않는다.
 */
export function windowFromModelEntry(entry: unknown): number | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const e = entry as Row;
  const values = new Set<number>();
  for (const f of WINDOW_FIELDS) {
    if (e[f] === undefined || e[f] === null) continue;
    const n = positiveInt(e[f]);
    if (n == null) return null;
    values.add(n);
  }
  return values.size === 1 ? [...values][0]! : null;
}

/** Ollama `/api/show`의 parameters 글(`num_ctx 8192` 줄)에서 실제로 쓰는 길이. */
export function numCtxFromParameters(parameters: unknown): number | null {
  if (typeof parameters !== 'string') return null;
  const m = /^\s*num_ctx\s+(\S+)\s*$/m.exec(parameters);
  return m ? positiveInt(Number(m[1])) : null;
}

const cacheKey = (account: Row, model: string): string => `context_window:${account.id}:${model}`;
interface Stored { window: number | null; fetched_at: number; stamp: number | null }

function readStored(db: Db, account: Row, model: string): Stored | null {
  try {
    const row = db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', cacheKey(account, model));
    const c = row ? parseJson<Stored | null>(row.value, null) : null;
    if (!c || typeof c.fetched_at !== 'number' || (c.window !== null && positiveInt(c.window) == null)) return null;
    // 계정을 고쳤으면(주소 · 키 이름이 바뀌었을 수 있다) 옛 기억은 그 계정의 것이 아니다.
    if (c.stamp !== (account.updated_at ?? null)) return null;
    return c;
  } catch {
    return null;
  }
}

function writeStored(db: Db, account: Row, model: string, window: number | null, at: number): void {
  try {
    db.run(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      cacheKey(account, model), JSON.stringify({ window, fetched_at: at, stamp: account.updated_at ?? null } satisfies Stored),
    );
  } catch {}
}

/** 서버에서 읽을 수 있는 계정인지: native 실행기 · 실제 공급자(fake는 시험용이라 묻지 않는다) · 모델 이름이 있음. */
function readable(q: WindowQuery): q is WindowQuery & { account: Row; model: string } {
  return q.profile?.runner === 'native' && Boolean(q.account) && Boolean(q.model) && (q.account!.provider === 'openai' || q.account!.provider === 'anthropic');
}

const fromProfile = (q: WindowQuery): ResolvedWindow | null => {
  const w = positiveInt(q.profile?.context_window);
  return w != null ? { window: w, source: 'profile' } : null;
};

const fromTable = (model: string | null | undefined, table: Readonly<Record<string, number>>): ResolvedWindow | null => {
  const w = model && Object.hasOwn(table, model) ? positiveInt(table[model]) : null;
  return w != null ? { window: w, source: 'table' } : null;
};

const assumed = (): ResolvedWindow => ({ window: DEFAULT_CONTEXT_WINDOW, source: 'assumed' });

/**
 * 네트워크 없이 동기로: 프로필 → 기억된 서버 값(하루가 지났어도 있으면 씀) → 모델 표 → 가정. 서버 API 응답 · /context 같은 동기 자리에서 쓴다.
 * at은 지금은 쓰지 않지만(지난 기억도 쓴다) 호출 꼴을 resolveContextWindow와 맞춰 둔다.
 */
export function cachedContextWindow(db: Db, q: WindowQuery, _at: number, table: Readonly<Record<string, number>> = MODEL_CONTEXT_WINDOWS): ResolvedWindow {
  const p = fromProfile(q);
  if (p) return p;
  if (readable(q)) {
    const c = readStored(db, q.account, q.model);
    if (c?.window != null) return { window: c.window, source: 'server' };
  }
  return fromTable(q.model, table) ?? assumed();
}

/**
 * 창 크기를 정한다: 프로필 → 서버(기억이 살아 있으면 그것, 없거나 하루가 지났거나 계정이 바뀌었으면 다시 읽어 기억) → 모델 표 → 가정.
 * 던지지 않는다.
 */
export async function resolveContextWindow(db: Db, q: WindowQuery, depsIn?: Partial<WindowDeps>): Promise<ResolvedWindow> {
  const deps: WindowDeps = { ...defaultDeps(), ...depsIn };
  const p = fromProfile(q);
  if (p) return p;
  if (readable(q)) {
    const at = deps.now();
    const c = readStored(db, q.account, q.model);
    let window: number | null;
    if (c && at >= c.fetched_at && at - c.fetched_at < CONTEXT_WINDOW_CACHE_MS) window = c.window;
    else {
      window = await readFromServer(q.account, q.model, deps).catch(() => null);
      writeStored(db, q.account, q.model, window, at);
    }
    if (window != null) return { window, source: 'server' };
  }
  return fromTable(q.model, deps.table) ?? assumed();
}

// ───────────── 서버에서 읽기 ─────────────

/** 서버에서 창 크기를 읽는다. 읽지 못하면 null, 실패는 던질 수 있다(부르는 쪽이 삼킨다). 키는 머리에만 쓴다. */
async function readFromServer(account: Row, model: string, deps: WindowDeps): Promise<number | null> {
  const key = account.key_env ? deps.env[account.key_env] : undefined;
  if (account.key_env && !key) return null;
  // 읽기 전체에 하나의 시간 제한. AbortSignal.timeout과 달리 타이머가 끝날 때까지 프로세스를 붙든다(기다리는 동안 빠져나가지 않게).
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new DOMException('창 크기 읽기 시간 초과', 'TimeoutError')), deps.timeoutMs);
  try {
    return await readWith(account, model, key, deps, ctl.signal);
  } finally {
    clearTimeout(timer);
  }
}

async function readWith(account: Row, model: string, key: string | undefined, deps: WindowDeps, signal: AbortSignal): Promise<number | null> {
  if (account.provider === 'anthropic') return readAnthropic(account, model, key, deps, signal);
  const base = String(account.base_url ?? '').replace(/\/+$/, '');
  if (!base) return null;
  const auth: Record<string, string> = key ? { authorization: `Bearer ${key}` } : {};
  const get = async (url: string, init: RequestInit = {}): Promise<Row | null> => {
    const res = await deps.fetch(url, { ...init, signal, headers: { accept: 'application/json', ...auth, ...(init.headers as Record<string, string> | undefined) } });
    if (!res.ok) return null;
    const j = (await res.json()) as unknown;
    return j && typeof j === 'object' ? (j as Row) : null;
  };

  // Ollama면 Ollama 길로만 읽는다(OpenAI 호환 길에서 최대 길이를 받아 쓰지 않게).
  const root = base.replace(/\/v1$/, '');
  const version = await get(`${root}/api/version`).catch((e) => (signal.aborted ? Promise.reject(e) : null));
  if (version && typeof version.version === 'string') return readOllama(root, model, get);

  const one = await get(`${base}/models/${encodeURIComponent(model)}`).catch((e) => (signal.aborted ? Promise.reject(e) : null));
  if (one && (one.id === undefined || one.id === model)) {
    // 이 항목에 아는 이름이 하나라도 있으면 여기서 정한다 — 값이 서로 다르거나 틀려 null이어도 목록으로 넘어가 다른 값을 고르지 않는다.
    if (WINDOW_FIELDS.some((f) => one[f] !== undefined && one[f] !== null)) return windowFromModelEntry(one);
  }
  const list = await get(`${base}/models`);
  const rows: unknown[] = Array.isArray(list?.data) ? list!.data : Array.isArray(list?.models) ? list!.models : [];
  const entry = rows.find((m) => m && typeof m === 'object' && (m as Row).id === model);
  return windowFromModelEntry(entry);
}

async function readOllama(root: string, model: string, get: (url: string, init?: RequestInit) => Promise<Row | null>): Promise<number | null> {
  // 이름에 태그가 없으면 Ollama는 `:latest`로 읽는다.
  const names = new Set([model, model.includes(':') ? model : `${model}:latest`]);
  const ps = await get(`${root}/api/ps`).catch(() => null);
  const loaded = (Array.isArray(ps?.models) ? (ps!.models as Row[]) : []).find((m) => m && (names.has(m.name) || names.has(m.model)));
  const live = positiveInt(loaded?.context_length);
  if (live != null) return live;
  const show = await get(`${root}/api/show`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model }) });
  return numCtxFromParameters(show?.parameters);
}

async function readAnthropic(account: Row, model: string, key: string | undefined, deps: WindowDeps, signal: AbortSignal): Promise<number | null> {
  const client = new Anthropic({
    ...(key ? { apiKey: key } : {}),
    ...(account.base_url ? { baseURL: account.base_url } : {}),
    maxRetries: 0,
    timeout: deps.timeoutMs,
    fetch: deps.fetch as never,
  });
  const info = await client.models.retrieve(model, {}, { signal });
  return positiveInt((info as unknown as Row).max_input_tokens);
}
