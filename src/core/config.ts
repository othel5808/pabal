// 계정·프로필·프로젝트: 전역 한 곳에 저장하고 서로 ID로만 참조한다.
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import type { Db, Row } from './db.ts';
import { DEFAULT_MAX_STEPS } from './db.ts';
import { IrisError, newId, now, parseJson } from './util.ts';
import { emit } from './events.ts';
import { checkRulesPath, checkRepoPath } from '../engine/rules.ts';
import { parseSharedFiles } from './overlap.ts';

export const RUNNERS = ['native', 'claude', 'codex', 'agy', 'shell', 'fake'] as const;
/** 대화를 할 수 있는 실행기: 하네스 본체(native)와, 루프를 맡길 수 있는 공식 CLI. 그 밖(shell · fake)은 큐 작업 전용이다. */
export const CHAT_RUNNERS = ['native', 'claude', 'codex', 'agy'] as const;
export const CHAT_RUNNERS_SQL = CHAT_RUNNERS.map((r) => `'${r}'`).join(',');
export const PROVIDERS = ['anthropic', 'openai', 'fake'] as const;
export const PERMISSION_MODES = ['plan', 'ask', 'edit', 'auto'] as const;
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type RunnerKind = (typeof RUNNERS)[number];
export const MERGE_POLICIES = ['auto', 'approval', 'none'] as const;

function assertRunner(r: unknown): asserts r is RunnerKind {
  if (!RUNNERS.includes(r as RunnerKind)) throw new IrisError('bad_runner', `실행기는 ${RUNNERS.join(' | ')} 중 하나여야 합니다: ${String(r)}`);
}

function assertName(name: unknown, what: string): string {
  if (typeof name !== 'string' || !name.trim()) throw new IrisError('bad_name', `${what} 이름이 비어 있습니다.`);
  const n = name.trim();
  if (/^(acc|prof|proj|t|sch|ibx|les)_[0-9a-z]{8}$/.test(n)) throw new IrisError('bad_name', '이름은 내부 ID 형식과 같을 수 없습니다.');
  return n;
}

/** id 또는 이름으로 찾는다. 없으면 조용히 넘어가지 않고 바로 오류를 낸다(P-10). */
export function resolveRef(db: Db, table: 'accounts' | 'profiles' | 'projects' | 'schedules', ref: string, what: string): Row {
  const row = db.get(`SELECT * FROM ${table} WHERE id = ? OR name = ?`, ref, ref);
  if (!row) throw new IrisError('not_found', `${what}을(를) 찾을 수 없습니다: ${ref}`, 404);
  return row;
}

function diff(before: Row, after: Row): Row {
  const d: Row = {};
  for (const k of Object.keys(after)) {
    if (k === 'updated_at') continue;
    if (before[k] !== after[k]) d[k] = { from: k === 'notify_webhook' ? '(가림)' : before[k], to: k === 'notify_webhook' ? '(가림)' : after[k] };
  }
  return d;
}

// ───────────────────────── 계정 ─────────────────────────

export interface AccountInput {
  name?: string;
  runner?: string;
  config_dir?: string | null;
  command?: string | null;
  identity?: string | null;
  note?: string | null;
  /** native 실행기: 모델 공급자. anthropic | openai(OpenAI 호환 — OpenAI·Ollama·OpenRouter 등) | fake */
  provider?: string | null;
  base_url?: string | null;
  /** API 키가 든 환경 변수 이름. 키 값 자체는 저장하지 않는다. */
  key_env?: string | null;
  /** 100만 토큰당 달러(입력·출력). 비우면 비용을 추정하지 않는다. */
  price_in?: number | null;
  price_out?: number | null;
  /** 하루 예산(달러 또는 토큰). 넘으면 다음 날 0시까지 이 계정을 쓰지 않는다. */
  daily_budget_usd?: number | null;
  daily_tokens?: number | null;
  /** 이 계정의 5시간 창을 환산 비용(달러)으로 얼마로 볼지. 있으면 계정별 사용량에 "창의 약 N%"를 보인다. */
  usage_window_usd?: number | null;
}

function money(v: unknown, what: string): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new IrisError('bad_value', `${what} 값이 올바르지 않습니다: ${v}`);
  return n;
}

function checkNative(runner: string, provider: unknown, baseUrl: unknown, keyEnv: unknown): void {
  if (runner !== 'native') {
    if (provider || baseUrl || keyEnv) throw new IrisError('bad_account', '--provider / --base-url / --key-env 는 native 실행기 계정에만 씁니다.');
    return;
  }
  if (!PROVIDERS.includes(provider as any)) throw new IrisError('bad_account', `native 실행기 계정에는 공급자가 필요합니다: --provider ${PROVIDERS.join(' | ')}`);
  if (provider === 'openai' && !baseUrl) throw new IrisError('bad_account', 'openai(호환) 공급자에는 --base-url 이 필요합니다. 예: https://api.openai.com/v1, http://127.0.0.1:11434/v1 (Ollama)');
  if (baseUrl && !/^https?:\/\//.test(String(baseUrl))) throw new IrisError('bad_account', '--base-url 은 http(s) 주소여야 합니다.');
  if (keyEnv && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(keyEnv))) throw new IrisError('bad_account', '--key-env 에는 키 값이 아니라 환경 변수 **이름**을 넣습니다(예: ANTHROPIC_API_KEY).');
}

export function listAccounts(db: Db): Row[] {
  const accounts = db.all('SELECT * FROM accounts ORDER BY created_at');
  const states = db.all('SELECT * FROM account_states');
  const usedBy = db.all('SELECT id, name, account_id, fallback_account_ids FROM profiles');
  return accounts.map((a) => ({
    ...a,
    states: states.filter((s) => s.account_id === a.id),
    // 이 계정을 참조하는 곳을 그대로 보여 준다(H-05).
    used_by: usedBy
      .filter((p) => p.account_id === a.id || parseJson<string[]>(p.fallback_account_ids, []).includes(a.id))
      .map((p) => ({ id: p.id, name: p.name, as: p.account_id === a.id ? 'primary' : 'fallback' })),
  }));
}

/** 계정은 사용자가 명시적으로 추가할 때만 생긴다. 외부 로그인 정보를 가져오지 않는다(H-01). */
export function addAccount(db: Db, input: AccountInput, actor: string): { account: Row; warnings: string[] } {
  const name = assertName(input.name, '계정');
  assertRunner(input.runner);
  if (db.get('SELECT 1 FROM accounts WHERE name = ?', name)) throw new IrisError('duplicate', `같은 이름의 계정이 이미 있습니다: ${name}`, 409);
  if (input.runner === 'shell' && !input.command) throw new IrisError('bad_account', 'shell 실행기 계정에는 --command 가 필요합니다.');
  checkNative(input.runner, input.provider, input.base_url, input.key_env);
  const warnings = duplicateWarnings(db, null, input.runner, input.config_dir ?? null, input.identity ?? null);
  if (input.runner === 'native' && input.key_env && !process.env[input.key_env]) warnings.push(`환경 변수 ${input.key_env} 가 지금 이 셸에는 없습니다. iris serve / iris chat 을 실행하는 셸에 있어야 합니다.`);
  const id = newId('acc');
  const ts = now();
  db.run(
    'INSERT INTO accounts (id, name, runner, config_dir, command, identity, note, provider, base_url, key_env, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    id, name, input.runner, input.config_dir ? resolve(input.config_dir) : null, input.command ?? null, input.identity ?? null, input.note ?? null,
    input.provider ?? null, input.base_url ? String(input.base_url).replace(/\/+$/, '') : null, input.key_env ?? null, ts, ts,
  );
  emit(db, { type: 'account.added', actor, message: `계정 추가: ${name} (${input.runner})`, data: { account_id: id, warnings } });
  if ([input.price_in, input.price_out, input.daily_budget_usd, input.daily_tokens, input.usage_window_usd].some((v) => v !== undefined && v !== null)) updateAccount(db, id, { price_in: input.price_in, price_out: input.price_out, daily_budget_usd: input.daily_budget_usd, daily_tokens: input.daily_tokens, usage_window_usd: input.usage_window_usd }, actor);
  return { account: db.get('SELECT * FROM accounts WHERE id = ?', id)!, warnings };
}

/** 같은 실제 계정이 이름만 달리 두 번 들어가면 경고한다(H-03). */
function duplicateWarnings(db: Db, selfId: string | null, runner: string, configDir: string | null, identity: string | null): string[] {
  const w: string[] = [];
  const others = db.all('SELECT * FROM accounts WHERE runner = ? AND id != ?', runner, selfId ?? '');
  const dir = configDir ? resolve(configDir) : null;
  for (const o of others) {
    if (identity && o.identity === identity) w.push(`계정 "${o.name}"과(와) 실제 계정 ID가 같습니다(${identity}). 한도는 하나로 묶입니다.`);
    if ((o.config_dir ?? null) === dir && (runner === 'claude' || runner === 'codex'))
      w.push(`계정 "${o.name}"과(와) 같은 설정 폴더(${dir ?? '기본 로그인'})를 씁니다. 같은 로그인일 가능성이 높습니다.`);
  }
  return w;
}

/** 이름 변경은 한 행만 바꾼다. 재시작도, 다른 레코드 수정도 필요 없다(H-04). */
export function updateAccount(db: Db, ref: string, input: AccountInput, actor: string): { account: Row; warnings: string[] } {
  const before = resolveRef(db, 'accounts', ref, '계정');
  const next: Row = { ...before };
  if (input.name !== undefined) {
    next.name = assertName(input.name, '계정');
    if (db.get('SELECT 1 FROM accounts WHERE name = ? AND id != ?', next.name, before.id)) throw new IrisError('duplicate', `같은 이름의 계정이 이미 있습니다: ${next.name}`, 409);
  }
  if (input.config_dir !== undefined) next.config_dir = input.config_dir ? resolve(input.config_dir) : null;
  if (input.command !== undefined) next.command = input.command;
  if (input.identity !== undefined) next.identity = input.identity;
  if (input.note !== undefined) next.note = input.note;
  if (input.provider !== undefined && input.provider !== before.provider) throw new IrisError('immutable', '계정의 공급자는 바꿀 수 없습니다. 새 계정을 추가하세요.');
  if (input.base_url !== undefined) next.base_url = input.base_url ? String(input.base_url).replace(/\/+$/, '') : null;
  if (input.key_env !== undefined) next.key_env = input.key_env;
  checkNative(before.runner, next.provider, next.base_url, next.key_env);
  if (input.price_in !== undefined) next.price_in = money(input.price_in, '입력 단가');
  if (input.price_out !== undefined) next.price_out = money(input.price_out, '출력 단가');
  if (input.daily_budget_usd !== undefined) next.daily_budget_usd = money(input.daily_budget_usd, '하루 예산(달러)');
  if (input.daily_tokens !== undefined) {
    const n = money(input.daily_tokens, '하루 예산(토큰)');
    next.daily_tokens = n === null ? null : Math.round(n);
  }
  if (input.usage_window_usd !== undefined) {
    next.usage_window_usd = money(input.usage_window_usd, '5시간 창 크기(달러)');
    if (next.usage_window_usd === 0) throw new IrisError('bad_value', '5시간 창 크기는 0보다 커야 합니다. 지우려면 none.');
  }
  if (next.daily_budget_usd != null && next.price_in == null && next.price_out == null) throw new IrisError('bad_value', '달러 예산을 쓰려면 단가(--price-in / --price-out)를 먼저 적어야 합니다. 단가를 모르면 토큰 예산(--daily-tokens)을 쓰세요.');
  if (input.runner !== undefined && input.runner !== before.runner) throw new IrisError('immutable', '계정의 실행기는 바꿀 수 없습니다. 새 계정을 추가하세요.');
  const d = diff(before, next);
  if (Object.keys(d).length === 0) return { account: before, warnings: [] };
  const warnings = duplicateWarnings(db, before.id, next.runner, next.config_dir, next.identity);
  db.run('UPDATE accounts SET name=?, config_dir=?, command=?, identity=?, note=?, base_url=?, key_env=?, price_in=?, price_out=?, daily_budget_usd=?, daily_tokens=?, usage_window_usd=?, updated_at=? WHERE id=?', next.name, next.config_dir, next.command, next.identity, next.note, next.base_url, next.key_env, next.price_in, next.price_out, next.daily_budget_usd, next.daily_tokens, next.usage_window_usd ?? null, now(), before.id);
  emit(db, { type: 'account.updated', actor, message: `계정 변경: ${before.name}${d.name ? ` → ${next.name}` : ''}`, data: { account_id: before.id, changes: d, warnings } });
  return { account: db.get('SELECT * FROM accounts WHERE id = ?', before.id)!, warnings };
}

/** 삭제는 실제 삭제다. 숨김 상태를 두지 않는다. 참조가 있으면 영향 범위를 보여 주고 거부한다(H-01·H-02). */
export function removeAccount(db: Db, ref: string, actor: string): void {
  const acc = resolveRef(db, 'accounts', ref, '계정');
  const users = db.all('SELECT name, account_id, fallback_account_ids FROM profiles').filter(
    (p) => p.account_id === acc.id || parseJson<string[]>(p.fallback_account_ids, []).includes(acc.id),
  );
  if (users.length) throw new IrisError('in_use', `이 계정을 쓰는 프로필이 있습니다: ${users.map((u) => u.name).join(', ')}. 먼저 프로필의 계정을 바꾸세요.`, 409);
  db.tx(() => {
    db.run("UPDATE inbox SET status='resolved', resolution='account_removed', resolved_by=?, resolved_at=? WHERE account_id=? AND status='pending'", actor, now(), acc.id);
    db.run('DELETE FROM accounts WHERE id = ?', acc.id);
    emit(db, { type: 'account.removed', actor, message: `계정 삭제: ${acc.name}`, data: { account_id: acc.id } });
  });
}

export interface AccountStateInput {
  status: 'limited' | 'auth_blocked' | 'probe';
  reason: string;
  evidence?: string | null;
  release_at?: number | null;
}

/** 상태 변경은 반드시 사유와 함께 저장한다. 이유 없는 전이는 저장하지 않는다(H-10). */
export function setAccountState(db: Db, accountId: string, model: string, input: AccountStateInput, actor: string): void {
  if (!input.reason?.trim()) throw new IrisError('reason_required', '계정 상태를 바꾸려면 사유가 필요합니다.');
  const acc = db.get('SELECT name FROM accounts WHERE id = ?', accountId);
  if (!acc) return;
  db.run(
    `INSERT INTO account_states (account_id, model, status, reason, evidence, set_by, measured_at, release_at) VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(account_id, model) DO UPDATE SET status=excluded.status, reason=excluded.reason, evidence=excluded.evidence, set_by=excluded.set_by, measured_at=excluded.measured_at, release_at=excluded.release_at`,
    accountId, model, input.status, input.reason, input.evidence ?? null, actor, now(), input.release_at ?? null,
  );
  emit(db, {
    type: 'account.state', actor,
    message: `계정 ${acc.name} [${model}] → ${input.status}: ${input.reason}`,
    data: { account_id: accountId, model, status: input.status, reason: input.reason, release_at: input.release_at ?? null, evidence: input.evidence ?? null },
  });
}

export function clearAccountState(db: Db, accountId: string, model: string | null, reason: string, actor: string): number {
  if (!reason?.trim()) throw new IrisError('reason_required', '계정 상태를 해제하려면 사유가 필요합니다.');
  const acc = db.get('SELECT name FROM accounts WHERE id = ?', accountId);
  if (!acc) return 0;
  const r = model === null ? db.run('DELETE FROM account_states WHERE account_id = ?', accountId) : db.run('DELETE FROM account_states WHERE account_id = ? AND model = ?', accountId, model);
  if (r.changes) emit(db, { type: 'account.state', actor, message: `계정 ${acc.name} [${model ?? '전체'}] → 정상: ${reason}`, data: { account_id: accountId, model, status: 'ok', reason } });
  return r.changes;
}

// ───────────────────────── 프로필 ─────────────────────────

export interface ProfileInput {
  name?: string;
  runner?: string;
  account?: string | null;
  fallback_accounts?: string[];
  model?: string | null;
  instructions?: string;
  runner_args?: string[];
  /** native: 도구 승인 방식. plan(읽기만) | ask(쓰기·실행마다 묻기) | edit(파일 수정은 자동) | auto(실행까지 자동, 외부·파괴적 동작만 묻기) */
  permission_mode?: string;
  /** native: 사용자 요청 한 번에 허용하는 모델 호출 수. */
  max_turns?: number;
  /** native: 모델의 컨텍스트 창(토큰). 이 값의 75%를 넘으면 압축한다. */
  context_window?: number | null;
  /** native(anthropic): 생각 깊이. */
  effort?: string | null;
  /** 다른 에이전트에게 보이는 한 줄 소개(무엇을 맡기면 좋은 역할인지). */
  description?: string;
  /** 이 프로필의 작업을 검토할 프로필(상호 검토). 자기 자신은 될 수 없다. */
  reviewer?: string | null;
  /** 대화에서 파일을 바꾸고 끝낼 때 검토자에게 자동으로 한 번 검토받을지(기본 꺼짐 — 토큰을 쓴다). */
  auto_review?: boolean;
}

/** 모델 이름의 모양. 값이 CLI 인자(--model · -m)로 넘어가므로 `-`로 시작하거나 공백 · 줄바꿈이 든 값을 받지 않는다. */
export const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/@[\]+-]{0,127}$/;

/** 모델 이름의 모양만 본다(실제로 있는 모델인지는 보지 않는다 — 목록에 없는 새 이름도 적을 수 있어야 한다). 어긋나면 400 bad_value. 공백 뗀 이름을 돌려준다. */
export function checkModelName(v: unknown): string {
  const name = typeof v === 'string' ? v.trim() : '';
  if (!MODEL_NAME.test(name)) throw new IrisError('bad_value', '모델 이름은 영문 · 숫자로 시작하고 영문 · 숫자 · . _ : / @ [ ] + - 만 128자까지 쓸 수 있습니다.');
  return name;
}

function checkProfileNative(p: Row): void {
  if (!PERMISSION_MODES.includes(p.permission_mode)) throw new IrisError('bad_value', `승인 방식은 ${PERMISSION_MODES.join(' | ')} 중 하나여야 합니다.`);
  if (!Number.isInteger(p.max_turns) || p.max_turns < 1 || p.max_turns > 1000) throw new IrisError('bad_value', '최대 호출 수는 1~1000 사이의 정수여야 합니다.');
  if (p.context_window != null && (!Number.isInteger(p.context_window) || p.context_window < 2000)) throw new IrisError('bad_value', '컨텍스트 창은 2000 이상의 정수여야 합니다.');
  if (p.effort != null && !EFFORTS.includes(p.effort)) throw new IrisError('bad_value', `effort는 ${EFFORTS.join(' | ')} 중 하나여야 합니다.`);
}

export function listProfiles(db: Db): Row[] {
  return db.all('SELECT * FROM profiles ORDER BY created_at').map(inflateProfile);
}

export function inflateProfile(p: Row): Row {
  return { ...p, fallback_account_ids: parseJson<string[]>(p.fallback_account_ids, []), runner_args: parseJson<string[]>(p.runner_args, []) };
}

/** 계정·실행기 호환은 저장할 때와 호출 전에 모두 검증한다(H-12). */
function checkProfileAccounts(db: Db, runner: string, accountRef: string | null | undefined, fallbackRefs: string[]): { accountId: string | null; fallbackIds: string[] } {
  let accountId: string | null = null;
  if (accountRef) {
    const a = resolveRef(db, 'accounts', accountRef, '계정');
    if (a.runner !== runner) throw new IrisError('incompatible', `계정 "${a.name}"은(는) ${a.runner} 실행기용이라 ${runner} 프로필에 쓸 수 없습니다.`);
    accountId = a.id;
  }
  const fallbackIds: string[] = [];
  for (const ref of fallbackRefs) {
    const a = resolveRef(db, 'accounts', ref, '계정');
    if (a.runner !== runner) throw new IrisError('incompatible', `대체 계정 "${a.name}"은(는) ${a.runner} 실행기용이라 ${runner} 프로필에 쓸 수 없습니다.`);
    if (a.id !== accountId && !fallbackIds.includes(a.id)) fallbackIds.push(a.id);
  }
  return { accountId, fallbackIds };
}

export function addProfile(db: Db, input: ProfileInput, actor: string): Row {
  const name = assertName(input.name, '프로필');
  assertRunner(input.runner);
  if (db.get('SELECT 1 FROM profiles WHERE name = ?', name)) throw new IrisError('duplicate', `같은 이름의 프로필이 이미 있습니다: ${name}`, 409);
  const { accountId, fallbackIds } = checkProfileAccounts(db, input.runner, input.account, input.fallback_accounts ?? []);
  if ((input.runner === 'shell' || input.runner === 'native') && !accountId) throw new IrisError('bad_profile', `${input.runner} 실행기 프로필에는 계정(--account)이 필요합니다.`);
  if (input.runner === 'native' && !input.model) throw new IrisError('bad_profile', 'native 실행기 프로필에는 모델(--model)이 필요합니다. 예: claude-opus-5-5, qwen3.6:35b-a3b');
  const model = input.model ? checkModelName(input.model) : null;
  const extra = { permission_mode: input.permission_mode ?? 'ask', max_turns: input.max_turns ?? (input.runner === 'claude' ? 200 : 60), context_window: input.context_window ?? null, effort: input.effort ?? null };
  checkProfileNative(extra);
  const id = newId('prof');
  const ts = now();
  db.run(
    'INSERT INTO profiles (id, name, runner, account_id, fallback_account_ids, model, instructions, runner_args, permission_mode, max_turns, context_window, effort, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id, name, input.runner, accountId, JSON.stringify(fallbackIds), model, input.instructions ?? '', JSON.stringify(input.runner_args ?? []),
    extra.permission_mode, extra.max_turns, extra.context_window, extra.effort, ts, ts,
  );
  emit(db, { type: 'profile.added', actor, message: `프로필 추가: ${name} (${input.runner})`, data: { profile_id: id } });
  if (input.description !== undefined || input.reviewer !== undefined || input.auto_review !== undefined) return updateProfile(db, id, { description: input.description, reviewer: input.reviewer, auto_review: input.auto_review }, actor);
  return inflateProfile(db.get('SELECT * FROM profiles WHERE id = ?', id)!);
}

export function updateProfile(db: Db, ref: string, input: ProfileInput, actor: string): Row {
  const before = resolveRef(db, 'profiles', ref, '프로필');
  const next: Row = { ...before };
  if (input.runner !== undefined && input.runner !== before.runner) throw new IrisError('immutable', '프로필의 실행기는 바꿀 수 없습니다. 새 프로필을 추가하세요.');
  if (input.name !== undefined) {
    next.name = assertName(input.name, '프로필');
    if (db.get('SELECT 1 FROM profiles WHERE name = ? AND id != ?', next.name, before.id)) throw new IrisError('duplicate', `같은 이름의 프로필이 이미 있습니다: ${next.name}`, 409);
  }
  if (input.account !== undefined || input.fallback_accounts !== undefined) {
    const { accountId, fallbackIds } = checkProfileAccounts(
      db, before.runner,
      input.account !== undefined ? input.account : before.account_id,
      input.fallback_accounts !== undefined ? input.fallback_accounts : parseJson<string[]>(before.fallback_account_ids, []),
    );
    next.account_id = accountId;
    next.fallback_account_ids = JSON.stringify(fallbackIds);
  }
  if (input.model !== undefined) next.model = input.model ? checkModelName(input.model) : null;
  if (input.instructions !== undefined) next.instructions = input.instructions;
  if (input.runner_args !== undefined) next.runner_args = JSON.stringify(input.runner_args);
  if (input.permission_mode !== undefined) next.permission_mode = input.permission_mode;
  if (input.max_turns !== undefined) next.max_turns = input.max_turns;
  if (input.context_window !== undefined) next.context_window = input.context_window;
  if (input.effort !== undefined) next.effort = input.effort || null;
  if (input.description !== undefined) next.description = input.description.replace(/\s+/g, ' ').trim().slice(0, 300);
  if (input.auto_review !== undefined) next.auto_review = input.auto_review ? 1 : 0;
  if (input.reviewer !== undefined) {
    const r = input.reviewer ? resolveRef(db, 'profiles', input.reviewer, '프로필') : null;
    if (r && r.id === before.id) throw new IrisError('not_independent', '자기 자신을 검토자로 둘 수 없습니다.');
    if (r && r.runner !== 'native') throw new IrisError('incompatible', `대화 중 상호 검토는 native 프로필만 맡을 수 있습니다("${r.name}"은 ${r.runner}).`);
    next.reviewer_profile_id = r?.id ?? null;
  }
  checkProfileNative(next);
  if (before.runner === 'native' && !next.model) throw new IrisError('bad_profile', 'native 실행기 프로필에는 모델이 필요합니다.');
  if ((before.runner === 'native' || before.runner === 'shell') && !next.account_id) throw new IrisError('bad_profile', `${before.runner} 실행기 프로필에는 계정이 필요합니다.`);
  const d = diff(before, next);
  if (Object.keys(d).length === 0) return inflateProfile(before);
  db.run(
    'UPDATE profiles SET name=?, account_id=?, fallback_account_ids=?, model=?, instructions=?, runner_args=?, permission_mode=?, max_turns=?, context_window=?, effort=?, description=?, reviewer_profile_id=?, auto_review=?, updated_at=? WHERE id=?',
    next.name, next.account_id, next.fallback_account_ids, next.model, next.instructions, next.runner_args, next.permission_mode, next.max_turns, next.context_window, next.effort, next.description, next.reviewer_profile_id, next.auto_review, now(), before.id,
  );
  // 계정·모델 전환 기록: 누가·언제·무엇에서 무엇으로. 실행 중인 작업은 원래 계정으로 끝내고 다음 실행부터 적용된다.
  emit(db, { type: 'profile.updated', actor, message: `프로필 변경: ${before.name} (${Object.keys(d).join(', ')})`, data: { profile_id: before.id, changes: d } });
  return inflateProfile(db.get('SELECT * FROM profiles WHERE id = ?', before.id)!);
}

export function removeProfile(db: Db, ref: string, actor: string): void {
  const p = resolveRef(db, 'profiles', ref, '프로필');
  const open = db.get<{ n: number }>("SELECT count(*) AS n FROM tasks WHERE profile_id = ?", p.id)!.n + db.get<{ n: number }>('SELECT count(*) AS n FROM sessions WHERE profile_id = ?', p.id)!.n;
  const projs = db.all('SELECT name FROM projects WHERE default_profile_id = ? OR reviewer_profile_id = ?', p.id, p.id);
  if (open || projs.length)
    throw new IrisError('in_use', `프로필 "${p.name}"을(를) 쓰는 곳이 있습니다: 작업·세션 ${open}건${projs.length ? `, 프로젝트 ${projs.map((x) => x.name).join(', ')}` : ''}.`, 409);
  db.run('DELETE FROM profiles WHERE id = ?', p.id);
  emit(db, { type: 'profile.removed', actor, message: `프로필 삭제: ${p.name}`, data: { profile_id: p.id } });
}

// ───────────────────────── 프로젝트 ─────────────────────────

export interface ProjectInput {
  name?: string;
  path?: string;
  base_branch?: string | null;
  verify?: string[];
  merge_policy?: string;
  default_profile?: string | null;
  reviewer_profile?: string | null;
  max_attempts?: number;
  max_review_rounds?: number;
  protected?: string[];
  notify_webhook?: string | null;
  stage_timeout_min?: number;
  /** 작업 단계 실행 한 번의 걸음(도구 호출 수) 상한. 0이면 상한 없음. 범위 0 ~ MAX_STEPS_LIMIT, 기본 DEFAULT_MAX_STEPS. */
  max_steps?: number;
  /** 이 프로젝트의 작업이 동시에 차지할 수 있는 단계 수. 0이면 프로젝트 상한 없음(기본). 범위 0 ~ PROJECT_PARALLEL_LIMIT. */
  parallel?: number;
  /** 공용 파일 글롭(쉼표로 이은 글 · 목록 · 'none' · null — 비우기). 고칠 영역이 이 안에서만 겹치면 줄 세우지 않는다(src/core/overlap.ts). */
  shared_files?: string | string[] | null;
  /** 대화에서 파일을 바꾸고 끝낼 때 시스템이 검증 명령을 직접 돌릴지(기본 켜짐). */
  chat_verify?: boolean;
  /** 큐 작업의 작업자·리뷰어가 읽지 못하게 숨길 경로. "!경로"는 숨긴 폴더 안에서 열어 둘 곳. */
  hide_paths?: string[];
  /** 작업 기준 문서(저장소 뿌리 기준 상대 경로). 기준 브랜치의 글을 작업 · 검토 지시문에 싣는다. null · "none"이면 지움. git 프로젝트만. */
  rules_file?: string | null;
  /** 공통 지시문(저장소 뿌리 기준 상대 경로). 기준 브랜치의 글을 작업자 지시문 본문 뒤에 붙인다. null · "none"이면 지움. git 프로젝트만. */
  common_brief?: string | null;
  /** 멈춤 감독 프로필(이름 또는 id). 작업에 묶인 확인 요청에 의견을 붙인다. null이면 끔(지금과 같다). 작업자 프로필과 달라야 한다. */
  supervisor_profile?: string | null;
  /** off(의견만, 기본) | fix(가름이 "고칠 일"이고 다시 돌리는 선택지를 권하면 상한 안에서 스스로 적용). */
  supervisor_auto?: string;
  /** 작업 하나에 감독이 스스로 돌려보내는 횟수 상한(기본 2). */
  supervisor_max?: number;
  /** off(기본) | auto(새 change 작업이 크면 작업자가 지시서로 나눠 이어 올리게). git 프로젝트만. */
  split?: string;
}

export const SUPERVISOR_AUTO = ['off', 'fix'] as const;
/** 걸음 상한(max_steps)으로 받는 가장 큰 값. */
export const MAX_STEPS_LIMIT = 5000;
const maxSteps = (v: unknown) => intIn(v, 0, MAX_STEPS_LIMIT, '걸음 상한(max_steps, 0 = 상한 없음)');
/** 프로젝트 동시 수(parallel)로 받는 가장 큰 값. 지시서를 쓴 에이전트가 정한 값. */
export const PROJECT_PARALLEL_LIMIT = 20;
// null · 빈 글 · 참거짓이 Number()로 0 · 1이 되어 지나가지 않게 숫자와 숫자 글만 받는다.
const projectParallel = (v: unknown) =>
  intIn(typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? v : NaN, 0, PROJECT_PARALLEL_LIMIT, '프로젝트 동시 수(parallel, 0 = 상한 없음)');
export const SPLIT_MODES = ['off', 'auto'] as const;

function splitFor(kind: string, v: unknown): string {
  if (!SPLIT_MODES.includes(v as any)) throw new IrisError('bad_value', `나누기(split)는 ${SPLIT_MODES.join(' | ')} 중 하나여야 합니다: ${String(v)}`);
  if (v === 'auto' && kind !== 'git') throw new IrisError('bad_project', '나누기(--split auto)는 git 프로젝트에서만 씁니다 — 나눈 지시서를 기준 브랜치에서 찾기 때문입니다.');
  return String(v);
}

/** 감독 프로필은 작업자와 달라야 한다(자기 일을 자기가 돌려보내지 않게). 기본 작업자 · 끝나지 않은 작업의 작업자와 견준다. */
function checkSupervisor(db: Db, projectId: string | null, defaultId: string | null, supervisorId: string | null): void {
  if (!supervisorId) return;
  if (defaultId && supervisorId === defaultId) throw new IrisError('not_independent', '감독 프로필은 기본 작업자 프로필과 달라야 합니다(작업자가 자기 일을 감독하지 않게).');
  if (projectId && db.get("SELECT 1 FROM tasks WHERE project_id = ? AND profile_id = ? AND status NOT IN ('done','cancelled')", projectId, supervisorId))
    throw new IrisError('not_independent', '감독 프로필이 이 프로젝트의 끝나지 않은 작업의 작업자입니다. 작업자와 다른 프로필을 고르세요.');
}

function supervisorAuto(v: unknown): string {
  if (!SUPERVISOR_AUTO.includes(v as any)) throw new IrisError('bad_value', `감독의 스스로 돌려보내기(supervisor_auto)는 ${SUPERVISOR_AUTO.join(' | ')} 중 하나여야 합니다: ${String(v)}`);
  return String(v);
}

function rulesFileFor(kind: string, v: unknown): string | null {
  const p = checkRulesPath(v);
  if (p && kind !== 'git') throw new IrisError('bad_project', '기준 문서(--rules-file)는 git 프로젝트에서만 씁니다 — 기준 브랜치의 글을 읽기 때문입니다.');
  return p;
}

function commonBriefFor(kind: string, v: unknown): string | null {
  const p = checkRepoPath(v, '공통 지시문');
  if (p && kind !== 'git') throw new IrisError('bad_project', '공통 지시문(--common-brief)은 git 프로젝트에서만 씁니다 — 기준 브랜치의 글을 읽기 때문입니다.');
  return p;
}

export function inflateProject(p: Row, mask = false): Row {
  return {
    ...p,
    verify: parseJson<string[]>(p.verify, []),
    protected: parseJson<string[]>(p.protected, []),
    hide_paths: parseJson<string[]>(p.hide_paths, []),
    shared_files: parseJson<string[]>(p.shared_files, []),
    notify_webhook: mask ? (p.notify_webhook ? '(설정됨)' : null) : p.notify_webhook,
  };
}

export function listProjects(db: Db, mask = true): Row[] {
  return db.all('SELECT * FROM projects ORDER BY created_at').map((p) => inflateProject(p, mask));
}

export function getProject(db: Db, id: string): Row | undefined {
  const p = db.get('SELECT * FROM projects WHERE id = ?', id);
  return p ? inflateProject(p) : undefined;
}

function gitOut(cwd: string, args: string[]): string | null {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

function intIn(v: unknown, min: number, max: number, what: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new IrisError('bad_value', `${what}은(는) ${min}~${max} 사이의 정수여야 합니다.`);
  return n;
}

function strList(v: unknown, what: string): string[] {
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw new IrisError('bad_value', `${what}은(는) 문자열 목록이어야 합니다.`);
  return (v as string[]).map((s) => s.trim()).filter(Boolean);
}

function checkReviewer(db: Db, defaultId: string | null, reviewerId: string | null): void {
  if (reviewerId && defaultId && reviewerId === defaultId) throw new IrisError('not_independent', '리뷰어 프로필은 기본 작업자 프로필과 달라야 합니다(자기 리뷰 금지).');
}

export function addProject(db: Db, input: ProjectInput, actor: string): Row {
  const name = assertName(input.name, '프로젝트');
  if (db.get('SELECT 1 FROM projects WHERE name = ?', name)) throw new IrisError('duplicate', `같은 이름의 프로젝트가 이미 있습니다: ${name}`, 409);
  if (!input.path) throw new IrisError('bad_project', '프로젝트 경로(--path)가 필요합니다.');
  const path = resolve(input.path);
  if (!existsSync(path) || !statSync(path).isDirectory()) throw new IrisError('bad_project', `폴더가 없습니다: ${path}`);
  const top = gitOut(path, ['rev-parse', '--show-toplevel']);
  const kind = top !== null ? 'git' : 'dir';
  let base: string | null = null;
  if (kind === 'git') {
    base = input.base_branch || gitOut(path, ['symbolic-ref', '--short', 'HEAD']);
    if (!base) throw new IrisError('bad_project', '기준 브랜치를 알 수 없습니다. --base 로 지정하세요.');
    if (gitOut(path, ['rev-parse', '--verify', '--quiet', `refs/heads/${base}`]) === null) throw new IrisError('bad_project', `기준 브랜치가 없습니다: ${base} (커밋이 하나 이상 있어야 합니다)`);
  }
  const rulesFile = input.rules_file !== undefined ? rulesFileFor(kind, input.rules_file) : null;
  const commonBrief = input.common_brief !== undefined ? commonBriefFor(kind, input.common_brief) : null;
  const policy = input.merge_policy ?? (kind === 'git' ? 'approval' : 'none');
  if (!MERGE_POLICIES.includes(policy as any)) throw new IrisError('bad_value', `머지 정책은 ${MERGE_POLICIES.join(' | ')} 중 하나여야 합니다.`);
  const defId = input.default_profile ? resolveRef(db, 'profiles', input.default_profile, '프로필').id : null;
  const revId = input.reviewer_profile ? resolveRef(db, 'profiles', input.reviewer_profile, '프로필').id : null;
  checkReviewer(db, defId, revId);
  const supId = input.supervisor_profile ? resolveRef(db, 'profiles', input.supervisor_profile, '프로필').id : null;
  checkSupervisor(db, null, defId, supId);
  if (input.supervisor_auto !== undefined) supervisorAuto(input.supervisor_auto);
  const split = input.split !== undefined ? splitFor(kind, input.split) : 'off';
  const parallel = input.parallel !== undefined ? projectParallel(input.parallel) : 0;
  // 값 검사는 프로젝트를 넣기 전에 한다 — 잘못된 값이면 프로젝트가 남지 않게.
  const sharedFiles = input.shared_files !== undefined ? parseSharedFiles(input.shared_files) : [];
  const id = newId('proj');
  const ts = now();
  db.run(
    `INSERT INTO projects (id, name, path, kind, base_branch, verify, merge_policy, default_profile_id, reviewer_profile_id, max_attempts, max_review_rounds, protected, notify_webhook, stage_timeout_min, max_steps, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, name, kind === 'git' ? top! : path, kind, base, JSON.stringify(input.verify ? strList(input.verify, '검증 명령') : []), policy, defId, revId,
    input.max_attempts !== undefined ? intIn(input.max_attempts, 1, 20, '최대 시도 횟수') : 3,
    input.max_review_rounds !== undefined ? intIn(input.max_review_rounds, 1, 20, '최대 리뷰 회차') : 3,
    JSON.stringify(input.protected ? strList(input.protected, '보호 경로') : []), input.notify_webhook ?? null,
    input.stage_timeout_min !== undefined ? intIn(input.stage_timeout_min, 1, 1440, '단계 제한 시간(분)') : 60,
    input.max_steps !== undefined ? maxSteps(input.max_steps) : DEFAULT_MAX_STEPS, ts, ts,
  );
  if (input.hide_paths?.length) db.run('UPDATE projects SET hide_paths = ? WHERE id = ?', JSON.stringify(strList(input.hide_paths, '숨길 경로')), id);
  if (rulesFile) db.run('UPDATE projects SET rules_file = ? WHERE id = ?', rulesFile, id);
  if (commonBrief) db.run('UPDATE projects SET common_brief = ? WHERE id = ?', commonBrief, id);
  if (split !== 'off') db.run('UPDATE projects SET split = ? WHERE id = ?', split, id);
  if (parallel) db.run('UPDATE projects SET parallel = ? WHERE id = ?', parallel, id);
  if (sharedFiles.length) db.run('UPDATE projects SET shared_files = ? WHERE id = ?', JSON.stringify(sharedFiles), id);
  if (supId || input.supervisor_auto !== undefined || input.supervisor_max !== undefined)
    db.run('UPDATE projects SET supervisor_profile_id = ?, supervisor_auto = ?, supervisor_max = ? WHERE id = ?', supId, input.supervisor_auto !== undefined ? supervisorAuto(input.supervisor_auto) : 'off', input.supervisor_max !== undefined ? intIn(input.supervisor_max, 0, 20, '감독이 스스로 돌려보내는 횟수(supervisor_max)') : 2, id);
  emit(db, { type: 'project.added', actor, project_id: id, message: `프로젝트 추가: ${name} (${kind}${base ? `, 기준 ${base}` : ''})`, data: {} });
  return getProject(db, id)!;
}

export function updateProject(db: Db, ref: string, input: ProjectInput, actor: string): Row {
  const before = resolveRef(db, 'projects', ref, '프로젝트');
  const next: Row = { ...before };
  if (input.path !== undefined && resolve(input.path) !== before.path) throw new IrisError('immutable', '프로젝트 경로는 바꿀 수 없습니다. 새 프로젝트를 추가하세요.');
  if (input.name !== undefined) {
    next.name = assertName(input.name, '프로젝트');
    if (db.get('SELECT 1 FROM projects WHERE name = ? AND id != ?', next.name, before.id)) throw new IrisError('duplicate', `같은 이름의 프로젝트가 이미 있습니다: ${next.name}`, 409);
  }
  if (input.base_branch !== undefined && before.kind === 'git') {
    if (!input.base_branch || gitOut(before.path, ['rev-parse', '--verify', '--quiet', `refs/heads/${input.base_branch}`]) === null) throw new IrisError('bad_project', `기준 브랜치가 없습니다: ${input.base_branch}`);
    next.base_branch = input.base_branch;
  }
  if (input.verify !== undefined) next.verify = JSON.stringify(strList(input.verify, '검증 명령'));
  if (input.protected !== undefined) next.protected = JSON.stringify(strList(input.protected, '보호 경로'));
  if (input.merge_policy !== undefined) {
    if (!MERGE_POLICIES.includes(input.merge_policy as any)) throw new IrisError('bad_value', `머지 정책은 ${MERGE_POLICIES.join(' | ')} 중 하나여야 합니다.`);
    next.merge_policy = input.merge_policy;
  }
  if (input.default_profile !== undefined) next.default_profile_id = input.default_profile ? resolveRef(db, 'profiles', input.default_profile, '프로필').id : null;
  if (input.reviewer_profile !== undefined) next.reviewer_profile_id = input.reviewer_profile ? resolveRef(db, 'profiles', input.reviewer_profile, '프로필').id : null;
  checkReviewer(db, next.default_profile_id, next.reviewer_profile_id);
  if (input.supervisor_profile !== undefined) next.supervisor_profile_id = input.supervisor_profile ? resolveRef(db, 'profiles', input.supervisor_profile, '프로필').id : null;
  if (input.supervisor_profile !== undefined || input.default_profile !== undefined) checkSupervisor(db, before.id, next.default_profile_id, next.supervisor_profile_id);
  if (input.supervisor_auto !== undefined) next.supervisor_auto = supervisorAuto(input.supervisor_auto);
  if (input.supervisor_max !== undefined) next.supervisor_max = intIn(input.supervisor_max, 0, 20, '감독이 스스로 돌려보내는 횟수(supervisor_max)');
  if (input.max_attempts !== undefined) next.max_attempts = intIn(input.max_attempts, 1, 20, '최대 시도 횟수');
  if (input.max_review_rounds !== undefined) next.max_review_rounds = intIn(input.max_review_rounds, 1, 20, '최대 리뷰 회차');
  if (input.stage_timeout_min !== undefined) next.stage_timeout_min = intIn(input.stage_timeout_min, 1, 1440, '단계 제한 시간(분)');
  if (input.max_steps !== undefined) next.max_steps = maxSteps(input.max_steps);
  if (input.parallel !== undefined) next.parallel = projectParallel(input.parallel);
  if (input.notify_webhook !== undefined) {
    if (input.notify_webhook && !/^https?:\/\//.test(input.notify_webhook)) throw new IrisError('bad_value', '알림 웹훅은 http(s) URL이어야 합니다.');
    next.notify_webhook = input.notify_webhook || null;
  }
  if (input.chat_verify !== undefined) next.chat_verify = input.chat_verify ? 1 : 0;
  if (input.hide_paths !== undefined) next.hide_paths = JSON.stringify(strList(input.hide_paths, '숨길 경로'));
  if (input.rules_file !== undefined) next.rules_file = rulesFileFor(before.kind, input.rules_file);
  if (input.common_brief !== undefined) next.common_brief = commonBriefFor(before.kind, input.common_brief);
  if (input.split !== undefined) next.split = splitFor(before.kind, input.split);
  if (input.shared_files !== undefined) next.shared_files = JSON.stringify(parseSharedFiles(input.shared_files));
  const d = diff(before, next);
  if (Object.keys(d).length === 0) return inflateProject(before);
  db.run(
    `UPDATE projects SET name=?, base_branch=?, verify=?, merge_policy=?, default_profile_id=?, reviewer_profile_id=?, max_attempts=?, max_review_rounds=?, protected=?, notify_webhook=?, stage_timeout_min=?, max_steps=?, chat_verify=?, hide_paths=?, rules_file=?, common_brief=?, supervisor_profile_id=?, supervisor_auto=?, supervisor_max=?, split=?, parallel=?, shared_files=?, updated_at=? WHERE id=?`,
    next.name, next.base_branch, next.verify, next.merge_policy, next.default_profile_id, next.reviewer_profile_id, next.max_attempts, next.max_review_rounds, next.protected, next.notify_webhook, next.stage_timeout_min, next.max_steps, next.chat_verify, next.hide_paths, next.rules_file ?? null, next.common_brief ?? null, next.supervisor_profile_id ?? null, next.supervisor_auto ?? 'off', next.supervisor_max ?? 2, next.split ?? 'off', next.parallel ?? 0, next.shared_files ?? '[]', now(), before.id,
  );
  emit(db, { type: 'project.updated', actor, project_id: before.id, message: `프로젝트 변경: ${before.name} (${Object.keys(d).join(', ')})`, data: { changes: d } });
  return getProject(db, before.id)!;
}

export function removeProject(db: Db, ref: string, actor: string): void {
  const p = resolveRef(db, 'projects', ref, '프로젝트');
  const open = db.get<{ n: number }>("SELECT count(*) AS n FROM tasks WHERE project_id = ? AND status NOT IN ('done','cancelled')", p.id)!.n;
  if (open) throw new IrisError('in_use', `끝나지 않은 작업이 ${open}건 있습니다. 먼저 취소하거나 끝내세요.`, 409);
  db.tx(() => {
    db.run('DELETE FROM tasks WHERE project_id = ?', p.id);
    db.run('DELETE FROM evidence WHERE project_id = ?', p.id);
    db.run('DELETE FROM projects WHERE id = ?', p.id);
    emit(db, { type: 'project.removed', actor, message: `프로젝트 삭제: ${p.name} (폴더는 건드리지 않음)`, data: { project_id: p.id } });
  });
}
