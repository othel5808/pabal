import { randomBytes, createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/** 사용자에게 그대로 보여 줄 수 있는 오류. status는 HTTP 응답 코드로 쓴다. */
export class IrisError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

/** 바뀌지 않는 내부 ID. 표시 이름과 분리한다(X1). */
export function newId(prefix: string): string {
  const bytes = randomBytes(8);
  let s = '';
  for (const b of bytes) s += ALPHABET[b % 32];
  return `${prefix}_${s}`;
}

export function now(): number {
  return Date.now();
}

export function sha256(text: string | Buffer): string {
  return createHash('sha256').update(text).digest('hex');
}

export function parseJson<T>(text: unknown, fallback: T): T {
  if (typeof text !== 'string' || text === '') return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export function defaultHome(): string {
  return join(homedir(), '.iris');
}

/**
 * 데이터 홈 경로를 정한다. 시험 실행(IRIS_TEST=1)에서는 운영 홈을 열 수 없다(H-19).
 * 이것은 앱 수준 경계일 뿐 보안 격리는 아니다.
 */
export function resolveHome(explicit?: string): string {
  const h = resolve(explicit ?? process.env.IRIS_HOME ?? defaultHome());
  if (process.env.IRIS_TEST === '1' && h === resolve(defaultHome())) {
    throw new IrisError('test_home_guard', '시험 실행에서는 운영 홈(~/.iris)을 열 수 없습니다. IRIS_HOME을 임시 경로로 지정하세요.');
  }
  return h;
}

/** 간단한 glob(**, *, ?) → 정규식. 보호 경로 판정에 쓴다. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') {
          i++;
          re += '(?:.*/)?';
        } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

export function matchAny(globs: string[], path: string): boolean {
  return globs.some((g) => globToRegExp(g).test(path));
}

export function tail(text: string, max: number): string {
  if (text.length <= max) return text;
  return `…(앞부분 ${text.length - max}자 생략)\n${text.slice(-max)}`;
}

/** 토큰 수를 짧게: 1.2M · 340k · 999. */
export function fmtTokens(n: number): string {
  if (n >= 999_500) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(Math.round(n));
}

export function fmtTime(ms: number | null | undefined): string {
  if (!ms) return '-';
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function maskSecret(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return `${u.origin}/…${url.slice(-4)}`;
  } catch {
    return '…';
  }
}
