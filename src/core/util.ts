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

// 비밀값으로 보이는 글의 무늬. 웹 검색(`src/agent/websearch.ts`의 looksSecret)과 실행 지시문 기록(redactSecrets)이 함께 쓴다.
/** 공급자 접두어가 붙은 키 · 개인 키 머리. 거의 틀리지 않는다. */
const SECRET_PREFIXED = /sk-ant-[\w-]{20,}|sk-[A-Za-z0-9]{32,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|xox[baprs]-[\w-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/;
/** 64자 넘는 긴 글자열. 넓다 — diff의 해시 · 잠금 파일의 integrity도 걸린다. */
const SECRET_LONG = /\b[A-Za-z0-9+/_-]{64,}={0,2}\b/;
/** `password: …` · `token=…`처럼 이름 뒤에 붙은 값. 셋째 묶음이 값이다. */
const SECRET_ASSIGN = /(password|passwd|secret|token|api[_-]?key)(\s*[:=]\s*)(\S{6,})/;

/** 비밀값으로 보이는 글 전체 무늬(넓은 무늬 포함). 보내기 전에 막을 때 쓴다 — 웹 검색어. */
export const SECRET_RE = new RegExp(`(${SECRET_PREFIXED.source}|${SECRET_LONG.source}|${SECRET_ASSIGN.source.replace(/\((?!\?)/g, '(?:')})`, 'i');

/**
 * 개인 키 블록. 머리만 가리면 본문이 남으므로 본문까지 통째로 가린다.
 * - 끝 줄이 있으면 머리부터 같은 종류의 끝 줄까지(사이의 꼴은 묻지 않는다 — diff 접두어 · 들여쓰기 · JSON 문자열의 `\n` 글자 모두).
 * - 끝 줄이 없으면(잘린 diff · 글) 머리 뒤에 이어지는 키 본문 줄(base64 · `Proc-Type:` 같은 머리글 · 본문 앞 빈 줄)까지만.
 *   줄 나눔은 실제 줄바꿈과 `\n` 글자 둘 다, 줄 앞의 diff 접두어(`+`/`-`/` `)와 들여쓰기를 허용한다. 줄은 통째로 맞아야 한다.
 */
const PEM_FULL = /-----BEGIN ([A-Z ]*)PRIVATE KEY-----[\s\S]{0,20000}?-----END \1PRIVATE KEY-----/g;
const PEM_SEP = String.raw`(?:\r?\n|\\r\\n|\\n)[+\- ]?[ \t]*`;
const PEM_CUT = new RegExp(String.raw`-----BEGIN [A-Z ]*PRIVATE KEY-----(?:${PEM_SEP}(?:[A-Za-z0-9+/=]+|[A-Za-z-]+: [^\r\n\\"]*|(?=${PEM_SEP}[A-Za-z0-9+/=]))(?![^\r\n\\"]))*`, 'g');

/**
 * 기록으로 남길 글에서 비밀값으로 보이는 부분을 «가림»으로 바꾼다. 개인 키 블록 · 접두어가 붙은 키는 통째로, 이름=값은 값만 가린다.
 * 64자 넘는 긴 글자열 무늬는 쓰지 않는다 — 리뷰 지시문의 diff에 든 해시 · 잠금 파일 integrity를 모두 가려 기록을 읽을 수 없게 하고,
 * 실제 키는 대개 위 접두어 무늬나 이름=값 무늬에 걸린다.
 */
export function redactSecrets(text: string): { text: string; count: number } {
  let count = 0;
  const out = text
    .replace(PEM_FULL, () => (count++, '«가림»'))
    .replace(PEM_CUT, () => (count++, '«가림»'))
    .replace(new RegExp(SECRET_PREFIXED.source, 'gi'), () => (count++, '«가림»'))
    .replace(new RegExp(SECRET_ASSIGN.source, 'gi'), (_m, name: string, sep: string, value: string) => (value.startsWith('«가림»') ? `${name}${sep}${value}` : (count++, `${name}${sep}«가림»`)));
  return { text: out, count };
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
