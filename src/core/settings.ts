import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db, Row } from './db.ts';
import { IrisError, now, parseJson } from './util.ts';
import { emit } from './events.ts';

export interface Settings {
  /** 동시에 돌릴 작업 수. */
  max_parallel: number;
  /** 한도 해제 시각을 알 수 없을 때 기다리는 시간(분). */
  limit_wait_min: number;
  /** 회고로 생긴 교훈을 어떻게 다룰지. auto: 프로젝트 범위에 바로 적용(근거·판정·되돌리기로 관리) | propose: 사용자 승인 뒤 적용 | off: 회고하지 않음 */
  learning: 'auto' | 'propose' | 'off';
  /** 웹 검색. auto: 검색 서버 주소가 있으면 그것을, 없으면 계정 공급자의 내장 검색을 쓴다 | off: 도구를 내주지 않는다 */
  search: 'auto' | 'off';
  /** 직접 띄운 SearXNG의 주소(예: http://127.0.0.1:8888). 비우면 공급자 내장 검색만 쓴다. */
  searxng_url: string | null;
}

export const LEARNING_MODES = ['auto', 'propose', 'off'] as const;
const DEFAULTS: Settings = { max_parallel: 3, limit_wait_min: 15, learning: 'auto', search: 'auto', searxng_url: null };

export function getSettings(db: Db): Settings {
  const row = db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'settings'");
  return { ...DEFAULTS, ...parseJson<Partial<Settings>>(row?.value, {}) };
}

export function updateSettings(db: Db, patch: Partial<Settings>, actor: string): Settings {
  const before = getSettings(db);
  const next = { ...before };
  for (const k of ['max_parallel', 'limit_wait_min'] as const) {
    if (patch[k] === undefined) continue;
    const n = Number(patch[k]);
    if (!Number.isInteger(n) || n < 1 || n > (k === 'max_parallel' ? 16 : 1440)) throw new IrisError('bad_value', `${k} 값이 올바르지 않습니다: ${patch[k]}`);
    next[k] = n;
  }
  if (patch.learning !== undefined) {
    if (!LEARNING_MODES.includes(patch.learning)) throw new IrisError('bad_value', `learning 값은 ${LEARNING_MODES.join(' | ')} 중 하나여야 합니다.`);
    next.learning = patch.learning;
  }
  if (patch.search !== undefined) {
    if (patch.search !== 'auto' && patch.search !== 'off') throw new IrisError('bad_value', 'search 값은 auto | off 중 하나여야 합니다.');
    next.search = patch.search;
  }
  if (patch.searxng_url !== undefined) {
    const u = patch.searxng_url ? String(patch.searxng_url).trim().replace(/\/+$/, '') : null;
    if (u && !/^https?:\/\//.test(u)) throw new IrisError('bad_value', '검색 서버 주소는 http(s) 주소여야 합니다.');
    next.searxng_url = u;
  }
  if (JSON.stringify(before) === JSON.stringify(next)) return before;
  db.run("INSERT INTO meta (key, value) VALUES ('settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(next));
  emit(db, { type: 'settings.updated', actor, message: `설정 변경: ${JSON.stringify(patch)}`, data: { from: before, to: next } });
  return next;
}

// ───────────────────────── 엔진 단일 실행 잠금 ─────────────────────────

export interface EngineLock {
  owner: string;
  pid: number;
  heartbeat: number;
  started_at: number;
  version: string;
  active: string[];
}

export const LOCK_STALE_MS = 15_000;

export function readEngineLock(db: Db): EngineLock | null {
  const row = db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'engine_lock'");
  return row ? parseJson<EngineLock | null>(row.value, null) : null;
}

export function writeEngineLock(db: Db, lock: EngineLock | null): void {
  if (lock === null) db.run("DELETE FROM meta WHERE key = 'engine_lock'");
  else db.run("INSERT INTO meta (key, value) VALUES ('engine_lock', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(lock));
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** 엔진이 지금 실제로 돌고 있는지. 잠금 기록이 남아 있어도 프로세스가 없으면 꺼진 것으로 본다. */
export function engineStatus(db: Db): Row {
  const lock = readEngineLock(db);
  const alive = lock !== null && now() - lock.heartbeat < LOCK_STALE_MS && pidAlive(lock.pid);
  return { running: alive, pid: alive ? lock!.pid : null, started_at: alive ? lock!.started_at : null, heartbeat: lock?.heartbeat ?? null, active: alive ? lock!.active : [], version: alive ? lock!.version : null };
}

// ───────────────────────── 실행 중 버전 ─────────────────────────

let cachedVersion: string | null = null;

/** 프로세스가 시작될 때 읽은 버전(패키지 버전+커밋). 화면에 그대로 보여 준다(H-29). */
export function appVersion(): string {
  if (cachedVersion) return cachedVersion;
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  let v = '0.0.0';
  try {
    v = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  } catch {}
  const r = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' });
  const dirty = spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' });
  cachedVersion = r.status === 0 ? `${v}+${r.stdout.trim()}${dirty.stdout?.trim() ? '-dirty' : ''}` : v;
  return cachedVersion;
}
