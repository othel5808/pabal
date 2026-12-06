// 로컬 미디어 생성: 이 컴퓨터에서 도는 생성 서버(mlx-serve)로 이미지·음악을 만든다.
// 요청은 이 컴퓨터 밖으로 나가지 않는다(주소는 이 컴퓨터 자신만 허용한다). 모델이 크므로 한 번에 하나만 만든다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Db, Row } from '../core/db.ts';
import { now, parseJson } from '../core/util.ts';
import { emit } from '../core/events.ts';
import { sniffImage } from '../core/attachments.ts';
import { guardedFetcher, recordDenyUrl, UrlDeniedError } from '../core/url-guard.ts';

export const IMAGE_SIZES = ['512x512', '768x768', '1024x1024', '1024x768', '768x1024'] as const;
export const MUSIC_SECONDS = { min: 10, max: 120, default: 30 };
/** 결과를 확인하지 못한 요청 뒤에 새 생성을 받지 않는 시간. 서버가 아직 만들고 있을 수 있어서다. */
export const UNKNOWN_HOLD_MS = 10 * 60_000;
const TIMEOUT = { status: 5_000, image: 600_000, music: 1_800_000 };

export interface MediaRequest {
  kind: 'image' | 'music';
  prompt: string;
  name?: string;
  size?: string;
  duration_seconds?: number;
  lyrics?: string;
  seed?: number;
  model?: string;
}

export interface MediaResult {
  /** 만든 파일의 절대 경로. */
  path: string;
  /** 작업 폴더 기준 경로. */
  rel: string;
  bytes: number;
  model: string;
  seed: number;
  elapsed_ms: number;
  detail: string;
}

// ───────────────────────── 서버 상태 ─────────────────────────

export interface MediaStatus { ok: boolean; error: string | null; image: Row[]; music: Row[] }

/** 서버가 떠 있는지와 쓸 수 있는 모델을 본다. 모델을 올리거나 만들지 않는다. */
export async function mediaStatus(base: string, fetcher: typeof fetch = fetch): Promise<MediaStatus> {
  try {
    const res = await fetcher(`${base}/v1/models`, { signal: AbortSignal.timeout(TIMEOUT.status), headers: { accept: 'application/json' } });
    if (!res.ok) return { ok: false, error: `서버가 오류를 돌려줬습니다(HTTP ${res.status}).`, image: [], music: [] };
    const j = (await res.json()) as Row;
    const models = (Array.isArray(j.data) ? (j.data as Row[]) : []).map((m) => ({ id: String(m.id), loaded: Boolean(m.loaded), bytes: Number(m.bytes_on_disk ?? 0), caps: Array.isArray(m.capabilities) ? (m.capabilities as string[]) : [] }));
    // 작은 모델을 먼저 쓴다. 큰 모델은 올리는 데 오래 걸리고 메모리를 많이 먹는다.
    const pick = (cap: string) => models.filter((m) => m.caps.includes(cap)).sort((a, b) => Number(b.loaded) - Number(a.loaded) || a.bytes - b.bytes);
    return { ok: true, error: null, image: pick('image'), music: pick('music') };
  } catch (e) {
    // 주소 차단으로 거부된 것은 그대로 올린다(대화 루프가 사건을 남긴다).
    if (e instanceof UrlDeniedError) throw e;
    return { ok: false, error: `생성 서버에 닿지 못했습니다(${base}): ${(e as Error).message}`, image: [], music: [] };
  }
}

/**
 * 화면(GET /api/media)이 보는 생성 서버 상태. 대화 도구와 같은 주소 차단(설정에 적은 호스트만 사설망 · 루프백 허용,
 * 메타데이터 · 링크 로컬 · 차단 사이트는 거부)을 거치고, 거부되면 사건(deny.url, 도구 이름 media_status)을 남긴 뒤 오류로 돌려준다.
 */
export async function mediaServerStatus(db: Db, base: string): Promise<MediaStatus> {
  try {
    return await mediaStatus(base, guardedFetcher(db, { trustedUrl: base, setting: 'media_url' }));
  } catch (e) {
    if (!(e instanceof UrlDeniedError)) throw e;
    recordDenyUrl(db, { tool: 'media_status', hit: e.hit });
    return { ok: false, error: e.message, image: [], music: [] };
  }
}

// ───────────────────────── 한 번에 하나 ─────────────────────────

export interface MediaLock { pid: number; session_id: string; kind: string; started_at: number; state: 'running' | 'unknown'; until: number }

export function readMediaLock(db: Db): MediaLock | null {
  const row = db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'media_lock'");
  const l = row ? parseJson<MediaLock | null>(row.value, null) : null;
  if (!l) return null;
  if (l.state === 'unknown') return now() < l.until ? l : null;
  try {
    process.kill(l.pid, 0);
    return l;
  } catch (e) {
    // 만들던 프로세스가 사라졌다. 서버가 아직 만들고 있을 수 있으니 결과를 모르는 것으로 본다.
    return (e as NodeJS.ErrnoException).code === 'EPERM' ? l : now() < l.started_at + UNKNOWN_HOLD_MS ? { ...l, state: 'unknown', until: l.started_at + UNKNOWN_HOLD_MS } : null;
  }
}

const writeLock = (db: Db, l: MediaLock | null) => (l ? db.run("INSERT INTO meta (key, value) VALUES ('media_lock', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(l)) : db.run("DELETE FROM meta WHERE key = 'media_lock'"));

/** 사용자가 직접 푼다(결과를 모르는 요청이 끝난 것을 확인했을 때). */
export function clearMediaLock(db: Db, actor: string): void {
  if (!readMediaLock(db)) return;
  writeLock(db, null);
  emit(db, { type: 'media.unlocked', actor, message: '미디어 생성 잠금을 풀었습니다.' });
}

// ───────────────────────── 생성 ─────────────────────────

const clock = (ms: number) => new Date(ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9가-힣]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'untitled';
const stamp = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().replace(/[-:T]/g, '').slice(0, 14);
const isWav = (b: Buffer) => b.length > 44 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WAVE';

/** 요청을 고친다(범위를 벗어난 값은 예외). */
export function normalizeMedia(r: Row): MediaRequest {
  const kind = r.kind === 'music' ? 'music' : r.kind === 'image' ? 'image' : null;
  if (!kind) throw new Error('kind는 image | music 중 하나여야 합니다.');
  const prompt = String(r.prompt ?? '').trim();
  if (!prompt || prompt.length > 2000) throw new Error('prompt는 1~2000자여야 합니다.');
  const out: MediaRequest = { kind, prompt };
  if (r.name) out.name = String(r.name);
  if (r.model) out.model = String(r.model);
  if (r.seed !== undefined && r.seed !== null && r.seed !== '') {
    const s = Number(r.seed);
    if (!Number.isInteger(s) || s < 0 || s > 2 ** 31 - 1) throw new Error('seed는 0 이상의 정수여야 합니다.');
    out.seed = s;
  }
  if (kind === 'image') {
    const size = String(r.size ?? '1024x1024');
    if (!(IMAGE_SIZES as readonly string[]).includes(size)) throw new Error(`size는 ${IMAGE_SIZES.join(' | ')} 중 하나여야 합니다.`);
    out.size = size;
  } else {
    const d = r.duration_seconds === undefined || r.duration_seconds === null ? MUSIC_SECONDS.default : Number(r.duration_seconds);
    if (!Number.isFinite(d) || d < MUSIC_SECONDS.min || d > MUSIC_SECONDS.max) throw new Error(`duration_seconds는 ${MUSIC_SECONDS.min}~${MUSIC_SECONDS.max} 사이여야 합니다.`);
    out.duration_seconds = Math.round(d);
    if (r.lyrics) out.lyrics = String(r.lyrics).slice(0, 4000);
  }
  return out;
}

/**
 * 하나를 만들어 작업 폴더의 generated/<종류>/ 에 저장한다. 요청값과 실제 값은 옆의 .json 에 남긴다.
 * 서버가 거절하면(메모리 부족 등) 다시 시도하지 않고 그대로 알린다. 결과를 확인하지 못하면 잠금을 남겨 겹쳐 만들지 않게 한다.
 */
export async function generateMedia(db: Db, base: string, input: Row, ctx: { cwd: string; session_id: string; signal: AbortSignal }, fetcher: typeof fetch = fetch): Promise<MediaResult> {
  const req = normalizeMedia(input);
  const held = readMediaLock(db);
  if (held) throw new Error(held.state === 'running' ? `다른 생성이 진행 중입니다(${held.kind}, ${clock(held.started_at)} 시작). 한 번에 하나만 만듭니다. 끝난 뒤 다시 하거나 다른 일을 먼저 하세요.` : `앞선 생성(${held.kind})의 결과를 확인하지 못해 ${clock(held.until)}까지 새로 만들지 않습니다(서버가 아직 만들고 있을 수 있습니다). 기다리지 말고 사용자에게 알리세요. 사용자는 시스템 화면에서 잠금을 풀 수 있습니다.`);

  const st = await mediaStatus(base, fetcher);
  if (!st.ok) throw new Error(`${st.error} 재시도하거나 다른 방법으로 돌아가지 말고 사용자에게 알리세요.`);
  const models = req.kind === 'image' ? st.image : st.music;
  const model = req.model ? models.find((m) => m.id === req.model)?.id : models[0]?.id;
  if (!model) throw new Error(req.model ? `그 모델은 생성 서버에 없습니다: ${req.model}. 쓸 수 있는 모델: ${models.map((m) => m.id).join(', ') || '없음'}` : `생성 서버에 ${req.kind === 'image' ? '이미지' : '음악'} 모델이 없습니다. 사용자에게 알리세요.`);
  const seed = req.seed ?? Math.floor(Math.random() * 2 ** 31);
  const body = req.kind === 'image' ? { model, prompt: req.prompt, size: req.size, seed } : { model, prompt: req.prompt, duration_seconds: req.duration_seconds, seed, ...(req.lyrics ? { lyrics: req.lyrics } : {}) };

  const started = now();
  writeLock(db, { pid: process.pid, session_id: ctx.session_id, kind: req.kind, started_at: started, state: 'running', until: 0 });
  emit(db, { type: 'media.started', actor: 'engine', message: `미디어 생성 시작: ${req.kind} — ${req.prompt.slice(0, 80)}`, data: { session_id: ctx.session_id, kind: req.kind, model } });
  let data: Buffer;
  try {
    const res = await fetcher(`${base}${req.kind === 'image' ? '/v1/images/generations' : '/v1/audio/music-generations'}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(req.kind === 'image' ? TIMEOUT.image : TIMEOUT.music)]),
    });
    if (!res.ok) {
      // 서버가 답을 줬다. 만들지 않은 것이 확실하므로 잠금을 푼다.
      const why = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
      writeLock(db, null);
      throw new Error(`생성 서버가 거절했습니다(HTTP ${res.status}): ${why || '사유 없음'}. 재시도하거나, 다른 모델을 내리거나, 다른 방법으로 돌아가지 말고 사용자에게 그대로 알리세요.`);
    }
    if (req.kind === 'image') {
      const b64 = ((await res.json()) as Row)?.data?.[0]?.b64_json;
      if (typeof b64 !== 'string' || !b64) {
        writeLock(db, null);
        throw new Error('생성 서버의 응답에 이미지가 없습니다. 사용자에게 알리세요.');
      }
      data = Buffer.from(b64, 'base64');
    } else data = Buffer.from(await res.arrayBuffer());
  } catch (e) {
    // 주소 차단으로 거부됐으면 접속 자체를 하지 않았다 — 잠금을 풀고 그대로 올린다.
    if (e instanceof UrlDeniedError) {
      writeLock(db, null);
      throw e;
    }
    if (readMediaLock(db)?.state === 'running') {
      // 끊겼거나 시간이 넘었다. 서버가 아직 만들고 있을 수 있어 잠금을 남긴다.
      writeLock(db, { pid: process.pid, session_id: ctx.session_id, kind: req.kind, started_at: started, state: 'unknown', until: now() + UNKNOWN_HOLD_MS });
      emit(db, { type: 'media.unknown', actor: 'engine', message: `미디어 생성 결과를 확인하지 못했습니다: ${(e as Error).message.slice(0, 160)}`, data: { session_id: ctx.session_id } });
      throw new Error(`생성 결과를 확인하지 못했습니다(${ctx.signal.aborted ? '멈춤' : (e as Error).message}). 서버가 아직 만들고 있을 수 있어 ${clock(now() + UNKNOWN_HOLD_MS)}까지 새로 만들지 않습니다. 다시 시도하지 말고 사용자에게 알리세요.`);
    }
    throw e;
  }
  writeLock(db, null);

  // 저장하기 전에 파일 머리를 본다(열어 보거나 들어 본 것은 아니다).
  if (req.kind === 'image' ? sniffImage(data) !== 'image/png' : !isWav(data)) throw new Error(`생성 서버가 돌려준 것이 ${req.kind === 'image' ? 'PNG 이미지' : 'WAV 소리'}가 아닙니다(${data.length}바이트). 저장하지 않았습니다. 사용자에게 알리세요.`);
  const dir = join(ctx.cwd, 'generated', req.kind);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${slug(req.name ?? req.prompt)}-${stamp(started)}.${req.kind === 'image' ? 'png' : 'wav'}`);
  const elapsed = now() - started;
  writeFileSync(file, data);
  writeFileSync(`${file}.json`, JSON.stringify({ ...req, model, seed, bytes: data.length, elapsed_ms: elapsed, created_at: new Date(started).toISOString(), server: base }, null, 2));
  const rel = relative(ctx.cwd, file);
  const detail = `${req.kind === 'image' ? req.size : `${req.duration_seconds}초`}, ${Math.max(1, Math.round(data.length / 1024))}KB, 모델 ${model}, seed ${seed}, ${Math.round(elapsed / 1000)}초 걸림`;
  emit(db, { type: 'media.done', actor: 'engine', message: `미디어 생성 완료: ${rel} (${detail})`, data: { session_id: ctx.session_id, path: file } });
  return { path: file, rel, bytes: data.length, model, seed, elapsed_ms: elapsed, detail };
}
