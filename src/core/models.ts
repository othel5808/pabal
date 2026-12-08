// 실행기 · 계정별 "쓸 수 있는 모델" 목록. 사용자가 모델 이름을 손으로 치지 않고 목록에서 고르게 하려는 것이다.
// 목록은 고르는 것을 돕기만 한다 — 목록에 없는 이름도 저장 · 실행할 수 있다(새 모델을 바로 적을 수 있어야 한다).
//
// 실행기마다 목록을 얻는 길(2026-12-05 이 컴퓨터에서 확인):
//   native  계정의 base_url · key_env로 공급자의 모델 목록 API를 조회한다(OpenAI 호환 `<base_url>/models`, Anthropic `/v1/models`).
//           Anthropic은 실행 경로(src/agent/providers/anthropic.ts)와 같은 SDK로 묻는다 — key_env가 없을 때의 기본 자격증명과
//           여러 쪽으로 나뉜 목록을 SDK가 실행 때와 똑같이 다룬다. 한 쪽이라도 실패하면 조회 전체를 실패로 본다.
//   agy     `agy models`가 `id<탭>표시 이름` 줄을 내준다(대화를 열지 않는다).
//   codex   목록 명령은 없고, 로그인 폴더의 models_cache.json(fetched_at, models[].slug)에 CLI가 받아 둔 목록이 있다.
//   claude  목록 명령이 없다. 로그인 토큰을 꺼내 서버에 묻지도 않는다 — 아래에 적어 둔 목록만 쓴다.
// 조회가 안 되면 기본 목록 + 이미 쓴 모델로 돌아가고 live:false와 까닭을 준다. 조회 실패가 화면 · 명령을 막지 않는다.
import { existsSync, readFileSync } from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Db, Row } from './db.ts';
import { IrisError, now, parseJson } from './util.ts';
import { CHAT_RUNNERS, MODEL_NAME, RUNNERS, resolveRef } from './config.ts';
import { exec } from '../engine/exec.ts';

/** live: 공급자 · CLI가 내준 것, default: 코드에 적어 둔 것, used: 같은 실행기의 프로필 · 대화에 이미 적혀 있는 것. */
export type ModelSource = 'live' | 'default' | 'used';
export interface ModelItem { id: string; label?: string; source: ModelSource }
export interface ModelList {
  runner: string;
  account: { id: string; name: string } | null;
  items: ModelItem[];
  /** 목록을 얻은 시각(ms). 캐시에서 왔으면 조회한 그때, codex는 CLI가 캐시 파일에 적은 시각. */
  fetched_at: number;
  /** 공급자 · CLI에서 목록을 얻었는지. false면 기본 목록 + 이미 쓴 모델이다. */
  live: boolean;
  /** live가 false인 까닭(쉬운 말). live면 null. */
  reason: string | null;
  /** 1시간 캐시에서 왔는지. */
  cached: boolean;
}

/** 조회 길. 시험에서는 대역을 넣는다(실제 네트워크 · CLI · 로그인 폴더를 쓰지 않는다). */
export interface ModelDeps {
  fetch: typeof fetch;
  /** `agy models`의 출력. 실패하면 던진다. */
  agyModels: () => Promise<string>;
  /** 파일 내용. 없거나 못 읽으면 null. */
  readFile: (path: string) => string | null;
  env: NodeJS.ProcessEnv;
  now: () => number;
}

export const MODEL_CACHE_MS = 3600_000;
const TIMEOUT_MS = 15_000;

/**
 * Claude Code가 받는 이름. 별칭을 앞에, 전체 이름을 뒤에 둔다.
 * 넣은 이름은 모두 2026-12-05에 `claude --model <이름> -p "hi"`(Claude Code 2.1.330)로 받는 것을 확인했다. 확인하지 않은 이름은 넣지 않는다.
 */
export const CLAUDE_MODELS: readonly { id: string; label: string }[] = [
  { id: 'default', label: '별칭 — 계정의 기본 모델' },
  { id: 'fable', label: '별칭 — 최신 Fable' },
  { id: 'opus', label: '별칭 — 최신 Opus' },
  { id: 'sonnet', label: '별칭 — 최신 Sonnet' },
  { id: 'haiku', label: '별칭 — 최신 Haiku' },
  { id: 'opusplan', label: '별칭 — 계획은 Opus, 실행은 Sonnet' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
];

/** Codex의 models_cache.json을 못 읽을 때 쓰는 목록. 2026-12-05에 `codex exec -m <이름> "hi"`(Codex 0.159.3, ChatGPT 계정)로 받는 것을 확인한 것만. */
export const CODEX_MODELS: readonly { id: string; label: string }[] = [
  { id: 'gpt-6.1-sol', label: 'GPT-6.1-Sol' },
  { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
  { id: 'gpt-6-sol', label: 'GPT-6-Sol' },
];

function assertRunner(r: string): void {
  if (!(RUNNERS as readonly string[]).includes(r)) throw new IrisError('bad_runner', `실행기는 ${RUNNERS.join(' | ')} 중 하나여야 합니다: ${r}`);
}

const defaultDeps = (): ModelDeps => ({
  fetch,
  agyModels: async () => {
    const r = await exec({ cmd: 'agy', args: ['models'], cwd: tmpdir(), env: process.env, timeoutMs: TIMEOUT_MS, keep: 64_000 });
    if (r.spawnError) throw new Error(`agy 명령을 실행하지 못했습니다(${r.spawnError}).`);
    if (r.timedOut) throw new Error('agy models가 제때 끝나지 않았습니다.');
    if (r.code !== 0) throw new Error(`agy models가 실패했습니다(종료 코드 ${r.code}).`);
    return r.output;
  },
  readFile: (p) => {
    try {
      return existsSync(p) ? readFileSync(p, 'utf8') : null;
    } catch {
      return null;
    }
  },
  env: process.env,
  now,
});

const item = (id: unknown, label: unknown, source: ModelSource): ModelItem | null => {
  const name = typeof id === 'string' ? id.trim() : '';
  if (!MODEL_NAME.test(name)) return null;
  const l = typeof label === 'string' ? label.trim() : '';
  return l && l !== name ? { id: name, label: l, source } : { id: name, source };
};

/** 앞에 온 것을 남기고 같은 id는 뺀다. */
function dedupe(items: (ModelItem | null)[]): ModelItem[] {
  const seen = new Set<string>();
  const out: ModelItem[] = [];
  for (const i of items) {
    if (!i || seen.has(i.id)) continue;
    seen.add(i.id);
    out.push(i);
  }
  return out;
}

/** 같은 실행기의 프로필 · 대화에 이미 적혀 있는 모델(이름순). */
export function usedModels(db: Db, runner: string): string[] {
  return db
    .all<{ model: string }>(
      `SELECT model FROM profiles WHERE runner = ? AND model IS NOT NULL AND model != ''
       UNION
       SELECT s.model FROM sessions s JOIN profiles p ON p.id = s.profile_id WHERE p.runner = ? AND s.model IS NOT NULL AND s.model != ''
       ORDER BY 1`,
      runner, runner,
    )
    .map((r) => r.model);
}

/** 실패 글에 키가 섞여 나오지 않게 가린다. 길이도 줄인다. */
function safeReason(e: unknown, secret: string | undefined): string {
  let s = String((e as Error)?.message ?? e).replace(/\s+/g, ' ').trim();
  if (secret) s = s.split(secret).join('***');
  return s.slice(0, 200);
}

interface Fetched { items: ModelItem[]; fetched_at: number }

async function fetchJson(deps: ModelDeps, url: string, headers: Record<string, string>): Promise<Row> {
  const res = await deps.fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json', ...headers } });
  if (!res.ok) throw new Error(`공급자가 오류를 돌려줬습니다(HTTP ${res.status}).`);
  return (await res.json()) as Row;
}

/** 실행 경로와 같게 만든 SDK 클라이언트로 모든 쪽을 모은다. 중간 쪽이 실패하면 던진다(일부만 성공으로 내지 않는다). */
async function fetchAnthropic(account: Row, key: string | undefined, deps: ModelDeps): Promise<Row[]> {
  const client = new Anthropic({
    ...(key ? { apiKey: key } : {}),
    ...(account.base_url ? { baseURL: account.base_url } : {}),
    maxRetries: 0,
    timeout: TIMEOUT_MS,
    fetch: deps.fetch as never,
  });
  const rows: Row[] = [];
  try {
    for await (const m of client.models.list({ limit: 1000 })) rows.push(m as unknown as Row);
  } catch (e) {
    if (e instanceof Anthropic.APIError && e.status) throw new Error(`공급자가 오류를 돌려줬습니다(HTTP ${e.status}).`);
    if (e instanceof Error && /Could not resolve authentication method/i.test(e.message)) {
      throw new Error('Anthropic 자격증명이 없어 목록을 조회하지 못했습니다. ANTHROPIC_API_KEY를 설정하거나 `ant auth login`으로 로그인하세요.');
    }
    throw e;
  }
  return rows;
}

async function fetchNative(account: Row, deps: ModelDeps): Promise<Fetched> {
  const key = account.key_env ? deps.env[account.key_env] : undefined;
  if (account.key_env && !key) throw new Error(`환경 변수 ${account.key_env} 가 비어 있어 목록을 조회하지 못했습니다.`);
  try {
    let rows: Row[];
    if (account.provider === 'anthropic') {
      rows = await fetchAnthropic(account, key, deps);
    } else if (account.provider === 'openai') {
      const base = String(account.base_url ?? '').replace(/\/+$/, '');
      const j = await fetchJson(deps, `${base}/models`, key ? { authorization: `Bearer ${key}` } : {});
      rows = Array.isArray(j.data) ? j.data : Array.isArray(j.models) ? j.models : [];
    } else throw new Error(`공급자 "${account.provider}"는 모델 목록을 내주지 않습니다.`);
    const items = dedupe(rows.map((m) => item(m?.id ?? m?.name, m?.display_name, 'live')));
    if (!items.length) throw new Error('공급자가 빈 목록을 돌려줬습니다.');
    return { items, fetched_at: deps.now() };
  } catch (e) {
    throw new Error(safeReason(e, key));
  }
}

async function fetchAgy(deps: ModelDeps): Promise<Fetched> {
  const text = await deps.agyModels();
  // `id<탭>표시 이름` 줄만 쓴다. 안내 줄("Fetching available models...")에는 탭이 없다.
  const items = dedupe(text.split('\n').filter((l) => l.includes('\t')).map((l) => item(l.split('\t')[0], l.split('\t')[1], 'live')));
  if (!items.length) throw new Error('agy models가 목록을 내주지 않았습니다(로그인이 필요할 수 있습니다).');
  return { items, fetched_at: deps.now() };
}

function readCodex(account: Row | null, deps: ModelDeps): Fetched {
  const path = join(account?.config_dir || deps.env.CODEX_HOME || join(homedir(), '.codex'), 'models_cache.json');
  const miss = new Error('Codex가 받아 둔 목록(로그인 폴더의 models_cache.json)을 읽지 못해 코드에 둔 목록을 씁니다. Codex를 한 번 실행하면 생깁니다.');
  const raw = deps.readFile(path);
  if (raw == null) throw miss;
  const j = parseJson<Row | null>(raw, null);
  const rows: Row[] = Array.isArray(j?.models) ? j!.models : [];
  // visibility가 hide인 것은 CLI도 고르는 목록에 보이지 않는다.
  const items = dedupe(rows.filter((m) => m?.visibility !== 'hide').map((m) => item(m?.slug, m?.display_name, 'live')));
  if (!items.length) throw miss;
  const at = Date.parse(String(j?.fetched_at ?? ''));
  return { items, fetched_at: Number.isNaN(at) ? deps.now() : at };
}

const cacheKey = (runner: string, account: Row | null): string => `models:${runner}:${account?.id ?? '-'}`;

/** 조회 결과만 캐시에 둔다(모델 이름과 표시 이름 — 비밀값이 아니다). 계정을 고치면 버린다. */
function readCache(db: Db, runner: string, account: Row | null, at: number): Fetched | null {
  const row = db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', cacheKey(runner, account));
  const c = row ? parseJson<(Fetched & { stamp: number | null }) | null>(row.value, null) : null;
  if (!c || !Array.isArray(c.items) || c.stamp !== (account?.updated_at ?? null)) return null;
  if (at - c.fetched_at >= MODEL_CACHE_MS || at < c.fetched_at) return null;
  return { items: c.items, fetched_at: c.fetched_at };
}

function dropCache(db: Db, runner: string, account: Row | null): void {
  db.run('DELETE FROM meta WHERE key = ?', cacheKey(runner, account));
}

function writeCache(db: Db, runner: string, account: Row | null, f: Fetched): void {
  db.run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', cacheKey(runner, account), JSON.stringify({ ...f, stamp: account?.updated_at ?? null }));
}

function resolveAccount(db: Db, runner: string, ref: string | null | undefined): Row | null {
  if (!ref) return null;
  const a = resolveRef(db, 'accounts', ref, '계정');
  if (a.runner !== runner) throw new IrisError('incompatible', `계정 "${a.name}"은(는) ${a.runner} 실행기용이라 ${runner} 실행기의 모델 목록에 쓸 수 없습니다.`);
  return a;
}

/** 한 실행기(· 계정)의 모델 목록. 조회가 안 돼도 던지지 않는다 — 던지는 것은 틀린 실행기 · 계정뿐이다. */
export async function listModels(db: Db, q: { runner: string; account?: string | null; refresh?: boolean }, depsIn?: Partial<ModelDeps>): Promise<ModelList> {
  assertRunner(q.runner);
  const deps = { ...defaultDeps(), ...depsIn };
  const runner = q.runner;
  const account = resolveAccount(db, runner, q.account);
  const at = deps.now();
  let got: Fetched | null = null;
  let cached = false;
  let reason: string | null = null;
  let defaults: readonly { id: string; label: string }[] = [];

  if (runner === 'claude') {
    defaults = CLAUDE_MODELS;
    reason = 'Claude Code는 모델 목록을 내주지 않아 코드에 적어 둔 목록을 씁니다.';
  } else if (runner === 'codex') {
    defaults = CODEX_MODELS;
    try {
      got = readCodex(account, deps);
    } catch (e) {
      reason = safeReason(e, undefined);
    }
  } else if (runner === 'native' || runner === 'agy') {
    if (runner === 'native' && !account) reason = 'native 실행기는 계정을 골라야 목록을 조회할 수 있습니다.';
    else {
      // 캐시가 어긋나거나 못 써도 목록은 내준다.
      // refresh면 앞서 캐시한 것을 먼저 지운다 — 다시 조회가 실패해도 다음 요청이 낡은 목록을 실시간처럼 내주지 않게.
      if (q.refresh) try { dropCache(db, runner, account); } catch {}
      else try { got = readCache(db, runner, account, at); cached = Boolean(got); } catch {}
      if (!got) {
        try {
          got = runner === 'native' ? await fetchNative(account!, deps) : await fetchAgy(deps);
          try { writeCache(db, runner, account, got); } catch {}
        } catch (e) {
          reason = safeReason(e, undefined);
        }
      }
    }
  } else reason = `${runner} 실행기는 모델을 고르지 않습니다.`;

  const head = got ? got.items : defaults.map((m) => item(m.id, m.label, 'default'));
  const items = dedupe([...head, ...usedModels(db, runner).map((m) => item(m, null, 'used'))]);
  return { runner, account: account ? { id: account.id, name: account.name } : null, items, fetched_at: got ? got.fetched_at : at, live: Boolean(got), reason: got ? null : reason, cached };
}

/**
 * 실행기 · 계정별 묶음. 실행기를 주지 않으면 대화에 쓰는 실행기 전부(계정을 주면 그 계정의 실행기).
 * native · codex는 계정마다 목록이 달라 계정별로 나눈다. claude · agy는 계정에 따라 달라지지 않아 실행기당 하나다(계정을 주면 그 계정 이름을 단다).
 */
export async function listModelGroups(db: Db, q: { runner?: string | null; account?: string | null; refresh?: boolean } = {}, depsIn?: Partial<ModelDeps>): Promise<ModelList[]> {
  if (q.runner) assertRunner(q.runner);
  const given = q.account ? resolveRef(db, 'accounts', q.account, '계정') : null;
  const runners: string[] = q.runner ? [q.runner] : given ? [given.runner] : [...CHAT_RUNNERS];
  const jobs: Promise<ModelList>[] = [];
  for (const runner of runners) {
    let accounts: (string | null)[] = [given?.id ?? null];
    if (!given && (runner === 'native' || runner === 'codex')) {
      const rows = db.all<{ id: string }>('SELECT id FROM accounts WHERE runner = ? ORDER BY created_at, name', runner);
      // 계정이 없는 native는 조회할 데가 없어 묶음을 만들지 않는다. codex는 CLI의 기본 로그인으로 한 묶음.
      accounts = rows.length ? rows.map((r) => r.id) : runner === 'codex' || q.runner ? [null] : [];
    }
    for (const account of accounts) jobs.push(listModels(db, { runner, account, refresh: q.refresh }, depsIn));
  }
  return Promise.all(jobs);
}

/**
 * 작업자 바꾸기(src/core/task-pause.ts reassignTask)가 쓰는 동기 검사: 이 모델을 그 프로필의 실행기에서 쓸 수 있는가.
 * 네트워크 · CLI를 부르지 않고 실행기에서 확인된 목록만 본다 — 코드에 적어 둔 목록(claude · codex, 실제 CLI로 받는 것을 확인한 이름),
 * 실행기에서 조회해 둔 목록(codex의 models_cache.json, native · agy는 `iris model list`가 남긴 캐시). 어느 목록에도 없으면 거절한다.
 * 프로필 · 대화에 적힌 이력(usedModels)은 쓸 수 있다는 근거로 보지 않는다 — 아무 이름이나 프로필에 적어 검사를 지나갈 수 있어서다.
 * shell · fake처럼 모델을 고르지 않는 실행기(listModels가 빈 목록을 내는 것)에는 모델을 줄 수 없다. 공백 뗀 이름을 돌려준다.
 */
export function assertRunnerModel(db: Db, profile: Row, model: string, depsIn?: Partial<ModelDeps>): string {
  const name = typeof model === 'string' ? model.trim() : '';
  if (!MODEL_NAME.test(name)) throw new IrisError('bad_value', '모델 이름은 영문 · 숫자로 시작하고 영문 · 숫자 · . _ : / @ [ ] + - 만 128자까지 쓸 수 있습니다.');
  const runner = String(profile.runner ?? '');
  if (!(CHAT_RUNNERS as readonly string[]).includes(runner)) {
    throw new IrisError('model_unavailable', `${runner} 실행기는 모델을 고르지 않습니다 — 프로필 "${profile.name}"에는 모델을 줄 수 없습니다(지우려면 --model none).`);
  }
  const deps = { ...defaultDeps(), ...depsIn };
  const account = profile.account_id ? db.get('SELECT * FROM accounts WHERE id = ?', profile.account_id) ?? null : null;
  const known = new Set<string>();
  if (runner === 'claude') for (const m of CLAUDE_MODELS) known.add(m.id);
  if (runner === 'codex') {
    for (const m of CODEX_MODELS) known.add(m.id);
    try { for (const m of readCodex(account, deps).items) known.add(m.id); } catch {}
  }
  if (runner === 'native' || runner === 'agy') {
    // agy 목록은 계정에 따라 달라지지 않아 계정 없이 조회해 둔 것도 본다(listModelGroups가 계정 없이 조회한다).
    const accounts = runner === 'agy' && account ? [account, null] : [account];
    for (const a of accounts) try { for (const m of readCache(db, runner, a, deps.now())?.items ?? []) known.add(m.id); } catch {}
  }
  if (known.has(name)) return name;
  throw new IrisError('model_unavailable', `모델 "${name}"은(는) ${runner} 실행기(프로필 "${profile.name}")에서 쓸 수 있는 목록에 없습니다. 고를 수 있는 모델: iris model list --runner ${runner}${account ? ` --account ${account.name}` : ''}${runner === 'native' || runner === 'agy' ? ' --refresh' : ''}.`);
}
