// 무조건 막는 규칙 — 주소 차단(막는 규칙 2/4 코어).
// 주소를 받아 접속하는 대화 도구(web_fetch, 그리고 사용자가 설정에 적은 주소로 접속하는 SearXNG 검색 · 미디어 생성 · MCP HTTP 서버)는
// 여기 guardedFetch로만 접속한다. 이름을 주소로 푼 뒤 모든 주소를 판정하고, 하나라도 막을 주소면 그 접속 전체를 거부한다.
//
// 판정:
// - 무조건 막음: 클라우드 메타데이터 주소 · 링크 로컬(169.254/16, fe80::/10).
// - 기본 막음: 루프백(127/8, ::1, 0.0.0.0 · ::) · 사설망(10/8, 172.16/12, 192.168/16, 100.64/10, fc00::/7).
//   설정 url_allow_private를 켜면(사용자만) 지나간다. 설정 주소 도구는 사용자가 그 설정에 직접 적은 주소의 호스트에 한해 지나간다(trustedHost).
// - 사용자가 적은 차단 사이트(설정 deny_sites): 그 도메인과 하위 도메인. 이름 풀이 전에 본다.
// IPv4가 섞인 IPv6(::ffff:a.b.c.d, ::a.b.c.d, NAT64 64:ff9b::/96)는 안의 IPv4로 판정한다. 10진수 · 16진수 같은 이상한 표기는 URL 파서가 정규화한 뒤 본다.
//
// 검사한 주소로만 접속한다(DNS rebinding 막기): node:http · node:https의 request에 lookup을 주어
// "이름을 풀고 → 모든 주소를 판정하고 → 그 주소만 소켓에 넘긴다". 검사와 접속이 이름을 따로 풀지 않는다. 호스트가 IP 글자면 이름 풀이 없이 그 IP를 판정한다.
// 연결은 재사용하지 않는다(agent: false) — 접속마다 다시 푼다. 리다이렉트는 직접 따라가며 옮겨 간 주소마다 같은 검사를 한다.
// 프록시 환경 변수는 보지 않는다(node:http는 원래 보지 않는다). 전역 fetch는 바꾸지 않는다.
//
// 사건(deny.url)과 거부 글에는 호스트 · 걸린 규칙 · 푼 주소만 싣는다 — 경로 · 쿼리는 싣지 않는다(토큰이 섞일 수 있다).
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP, type LookupFunction } from 'node:net';
import { Readable } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import type { Db } from './db.ts';
import { IrisError } from './util.ts';
import { emit } from './events.ts';
import { getSettings } from './settings.ts';

/** 걸린 규칙. metadata · link_local은 무조건, loopback · private는 풀어 주는 설정으로 풀린다, site는 사용자가 적은 차단 사이트. */
export type UrlRule = 'metadata' | 'link_local' | 'loopback' | 'private' | 'site';
export interface UrlHit { rule: UrlRule; host: string; address?: string; site?: string }
export type LookupAll = (host: string) => Promise<{ address: string; family: number }[]>;

export interface UrlPolicy {
  /** 사설망 · 루프백을 풀어 주는 설정(url_allow_private). */
  allowPrivate: boolean;
  /** 차단 사이트(정리된 도메인). */
  sites: string[];
  /** 사용자가 설정에 직접 적은 주소의 호스트(소문자 · 괄호 없음). 이 호스트만 사설망 · 루프백을 지난다. */
  trustedHost?: string | null;
  /** 그 설정의 이름(거부 글의 "풀 곳"). */
  setting?: string | null;
  /** 이름 풀이(시험에서 바꿔 끼운다). 없으면 urlGuardHooks.lookup, 그것도 없으면 node:dns. */
  lookup?: LookupAll;
}

/** 시험에서 이름 풀이를 바꿔 끼우는 곳(밖으로 나가지 않게). 운영 코드는 건드리지 않는다. */
export const urlGuardHooks: { lookup: LookupAll | null } = { lookup: null };

const defaultLookup: LookupAll = (host) => dnsLookup(host, { all: true, verbatim: true });

/** 리다이렉트를 따라가는 횟수 상한. */
export const MAX_REDIRECTS = 10;

const RULE_KO: Record<UrlRule, string> = {
  metadata: '클라우드 메타데이터 주소', link_local: '링크 로컬 주소', loopback: '이 컴퓨터(루프백) 주소', private: '사설망 주소', site: '차단 사이트',
};
const SEVERITY: Record<UrlRule, number> = { metadata: 5, link_local: 4, site: 3, loopback: 2, private: 1 };

// ───────────────────────── 주소 판정 ─────────────────────────

const v4 = (a: number, b: number, c: number, d: number) => ((a << 24) >>> 0) + (b << 16) + (c << 8) + d;
const inV4 = (n: number, base: number, bits: number) => bits === 0 || (n >>> (32 - bits)) === (base >>> (32 - bits));

/** 클라우드 메타데이터 주소(AWS · GCP · Azure · OpenStack 169.254.169.254, AWS ECS 169.254.170.2, Alibaba 100.100.100.200, Azure 168.63.129.16). */
const META_V4 = new Set([v4(169, 254, 169, 254), v4(169, 254, 170, 2), v4(100, 100, 100, 200), v4(168, 63, 129, 16)]);

function parseV4(s: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  if (p.some((x) => x > 255)) return null;
  return v4(p[0]!, p[1]!, p[2]!, p[3]!);
}

function parseV6(s: string): number[] | null {
  let t = s;
  const tail: number[] = [];
  const dotted = /(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(t);
  if (dotted) {
    const n = parseV4(dotted[1]!);
    if (n === null) return null;
    tail.push(n >>> 16, n & 0xffff);
    t = t.slice(0, -dotted[1]!.length);
    if (t.endsWith(':') && !t.endsWith('::')) t = t.slice(0, -1);
  }
  const want = 8 - tail.length;
  const halves = t.split('::');
  if (halves.length > 2) return null;
  const part = (x: string) => (x === '' ? [] : x.split(':'));
  const head = part(halves[0]!);
  const back = halves.length === 2 ? part(halves[1]!) : [];
  const fill = halves.length === 2 ? want - head.length - back.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== want)) return null;
  const groups = [...head, ...Array(fill).fill('0'), ...back].map((g) => (/^[0-9a-f]{1,4}$/i.test(g) ? parseInt(g, 16) : NaN));
  if (groups.some((g) => Number.isNaN(g))) return null;
  return [...groups, ...tail];
}

function classifyV4(n: number): UrlRule | null {
  if (META_V4.has(n)) return 'metadata';
  if (inV4(n, v4(169, 254, 0, 0), 16)) return 'link_local';
  if (inV4(n, v4(127, 0, 0, 0), 8) || inV4(n, 0, 8)) return 'loopback';
  if (inV4(n, v4(10, 0, 0, 0), 8) || inV4(n, v4(172, 16, 0, 0), 12) || inV4(n, v4(192, 168, 0, 0), 16) || inV4(n, v4(100, 64, 0, 0), 10)) return 'private';
  return null;
}

/** 주소 하나의 종류. 막을 종류가 아니면 null. IP가 아닌 글이면 예외. */
export function classifyAddress(address: string): Exclude<UrlRule, 'site'> | null {
  const a = address.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (isIP(a) === 4) return classifyV4(parseV4(a)!) as Exclude<UrlRule, 'site'> | null;
  const g = isIP(a) === 6 ? parseV6(a) : null;
  if (!g) throw new Error(`주소로 읽을 수 없습니다: ${address}`);
  const embedded = (g[6]! << 16 >>> 0) + g[7]!;
  const zero = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);
  if (zero(0, 5) && g[5] === 0xffff) return classifyV4(embedded) as Exclude<UrlRule, 'site'> | null; // ::ffff:a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b && zero(2, 6)) return classifyV4(embedded) as Exclude<UrlRule, 'site'> | null; // NAT64
  if (zero(0, 6)) {
    if (g[6] === 0 && (g[7] === 0 || g[7] === 1)) return 'loopback'; // :: · ::1
    return classifyV4(embedded) as Exclude<UrlRule, 'site'> | null; // 옛 호환 주소 ::a.b.c.d
  }
  if (g.join(':') === [0xfd00, 0xec2, 0, 0, 0, 0, 0, 0x254].join(':')) return 'metadata'; // AWS IPv6 메타데이터
  if ((g[0]! & 0xffc0) === 0xfe80) return 'link_local';
  if ((g[0]! & 0xfe00) === 0xfc00 || (g[0]! & 0xffc0) === 0xfec0) return 'private'; // 고유 로컬 · 옛 사이트 로컬
  return null;
}

/** URL의 호스트를 견줄 모양으로: 소문자, IPv6 괄호 · 끝 점을 뗀다. */
export function bareHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
}

/**
 * 이름과 푼 주소들을 판정한다. 하나라도 막을 주소면 가장 무거운 규칙을 돌려준다. 다 지나가면 null.
 * 차단 사이트도 여기서 본다(이름으로).
 */
export function judgeHost(host: string, addresses: { address: string }[], policy: UrlPolicy): UrlHit | null {
  const h = bareHost(host);
  const site = siteHit(h, policy.sites);
  if (site) return { rule: 'site', host: h, site };
  const trusted = policy.allowPrivate || (policy.trustedHost != null && bareHost(policy.trustedHost) === h);
  let worst: UrlHit | null = null;
  for (const { address } of addresses) {
    const rule = classifyAddress(address);
    if (!rule) continue;
    if ((rule === 'loopback' || rule === 'private') && trusted) continue;
    if (!worst || SEVERITY[rule] > SEVERITY[worst.rule]) worst = { rule, host: h, address };
  }
  return worst;
}

// ───────────────────────── 차단 사이트 ─────────────────────────

/** 사용자가 적은 차단 사이트를 정리한다: 주소째 적어도 호스트만, 소문자 · 퓨니코드, 앞의 *. 과 앞뒤 점을 뗀다. */
export function normalizeSite(input: string): string {
  let s = String(input ?? '').trim();
  const bad = () => new IrisError('bad_value', `차단 사이트로 읽을 수 없습니다: "${String(input ?? '')}". example.com 같은 도메인을 적으세요(하위 도메인도 함께 막힙니다).`);
  if (!s) throw bad();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    try {
      s = new URL(s).hostname;
    } catch {
      throw bad();
    }
  }
  s = s.replace(/^\*\./, '').replace(/^\.+|\.+$/g, '');
  if (!s || /[\s/\\?#@*]/.test(s)) throw bad();
  let host: string;
  try {
    host = bareHost(new URL(`http://${s}/`).hostname);
  } catch {
    throw bad();
  }
  if (!host || host.length > 253) throw bad();
  return host;
}

/** 호스트가 차단 사이트(그 도메인 또는 하위 도메인)에 들면 그 사이트, 아니면 null. */
export function siteHit(host: string, sites: string[]): string | null {
  const h = bareHost(host);
  for (const s of sites) if (h === s || h.endsWith(`.${s}`)) return s;
  return null;
}

// ───────────────────────── 정책 · 거부 ─────────────────────────

/** 설정에서 정책을 만든다. trustedUrl: 사용자가 설정에 적은 주소(그 호스트만 사설망 · 루프백을 지난다). */
export function urlPolicy(db: Db, o: { trustedUrl?: string | null; setting?: string | null } = {}): UrlPolicy {
  const st = getSettings(db);
  let trustedHost: string | null = null;
  if (o.trustedUrl) {
    try {
      trustedHost = bareHost(new URL(o.trustedUrl).hostname);
    } catch {}
  }
  return { allowPrivate: st.url_allow_private, sites: [...st.deny_sites], trustedHost, setting: o.setting ?? null };
}

/** 주소 차단으로 거부된 접속. 대화 루프가 잡아 사건(deny.url)을 남긴다. */
export class UrlDeniedError extends Error {
  hit: UrlHit;
  constructor(hit: UrlHit, policy: Pick<UrlPolicy, 'setting'>) {
    super(urlDenyReason(hit, policy));
    this.name = 'UrlDeniedError';
    this.hit = hit;
  }
}

/** 거부 글(에이전트에게 간다). 호스트 · 규칙 · 푼 주소와 풀 곳만 — 경로 · 쿼리는 넣지 않는다. */
export function urlDenyReason(hit: UrlHit, policy: Pick<UrlPolicy, 'setting'> = {}): string {
  const at = hit.address && hit.address !== hit.host ? `(${hit.address})` : '';
  const tail = '다른 주소 · 도구 · 셸 명령으로 우회하지 마세요 — 꼭 필요하면 사용자에게 알리고 지시를 기다리세요.';
  if (hit.rule === 'site') return `${hit.host}는 사용자가 정한 차단 사이트(${hit.site})에 들어 있어 접속하지 않았습니다. 풀려면 사용자가 차단 사이트 목록에서 빼야 합니다(iris deny site). ${tail}`;
  if (hit.rule === 'metadata' || hit.rule === 'link_local') return `${hit.host}${at}는 ${RULE_KO[hit.rule]}라 접속하지 않았습니다. 이 주소는 설정과 상관없이 늘 막습니다. ${tail}`;
  const where = policy.setting ? `사용자가 설정에서 사설망 · 루프백 접속을 풀거나(url_allow_private) 그 도구의 설정(${policy.setting})에 이 호스트를 직접 적어야 합니다` : '사용자가 설정에서 사설망 · 루프백 접속을 풀어야 합니다(url_allow_private)';
  return `${hit.host}${at}는 ${RULE_KO[hit.rule]}라 기본으로 막았습니다. 풀려면 ${where}. ${tail}`;
}

/** 주소 차단으로 거부된 접속의 사건. 세션 · 도구 · 걸린 규칙 · 호스트(· 푼 주소 · 걸린 사이트)만 싣는다. */
export function recordDenyUrl(db: Db, o: { session_id?: string | null; project_id?: string | null; task_id?: string | null; tool: string; hit: UrlHit }): number {
  return emit(db, {
    type: 'deny.url', actor: 'engine', project_id: o.project_id ?? null, task_id: o.task_id ?? null,
    message: `주소 차단(${RULE_KO[o.hit.rule]})으로 ${o.tool} 접속을 거부함 — ${o.hit.host}`,
    data: { session_id: o.session_id ?? null, tool: o.tool, rule: o.hit.rule, host: o.hit.host, ...(o.hit.address ? { address: o.hit.address } : {}), ...(o.hit.site ? { site: o.hit.site } : {}) },
  });
}

// ───────────────────────── 접속 ─────────────────────────

export interface GuardInit {
  method?: string;
  headers?: HeadersInit;
  body?: string | Uint8Array | ArrayBuffer | null;
  signal?: AbortSignal | null;
  /** follow(기본): 옮겨 간 주소마다 검사하며 따라간다 | manual: 3xx를 그대로 돌려준다 | error: 3xx면 예외. */
  redirect?: 'follow' | 'manual' | 'error';
}

const abortReason = (signal: AbortSignal): Error => (signal.reason instanceof Error ? signal.reason : Object.assign(new Error('aborted'), { name: 'AbortError' }));

function bodyBytes(b: GuardInit['body']): Buffer | null {
  if (b == null) return null;
  if (typeof b === 'string') return Buffer.from(b);
  if (b instanceof Uint8Array) return Buffer.from(b);
  if (b instanceof ArrayBuffer) return Buffer.from(new Uint8Array(b));
  throw new TypeError('guardedFetch: 본문은 글 · 바이트만 받습니다.');
}

/** 한 번 접속한다(리다이렉트를 따르지 않는다). 이름 풀이 · 판정 · 접속을 한 번에. */
function requestOnce(url: URL, method: string, headers: Headers, body: Buffer | null, signal: AbortSignal | null | undefined, policy: UrlPolicy): Promise<IncomingMessage> {
  const host = bareHost(url.hostname);
  const site = siteHit(host, policy.sites);
  if (site) return Promise.reject(new UrlDeniedError({ rule: 'site', host, site }, policy));
  if (isIP(host)) {
    const hit = judgeHost(host, [{ address: host }], policy);
    if (hit) return Promise.reject(new UrlDeniedError(hit, policy));
  }
  const resolve = policy.lookup ?? urlGuardHooks.lookup ?? defaultLookup;
  return new Promise((done, fail) => {
    if (signal?.aborted) return fail(abortReason(signal));
    let denied: Error | null = null;
    const lookup = ((hostname: string, opts: { family?: number | string; all?: boolean }, cb: (err: Error | null, address?: unknown, family?: number) => void) => {
      resolve(hostname).then((found) => {
        if (!found.length) return cb(Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname} — 이름을 찾지 못했습니다`), { code: 'ENOTFOUND' }));
        const hit = judgeHost(host, found, policy);
        if (hit) {
          denied = new UrlDeniedError(hit, policy);
          return cb(denied);
        }
        const fam = opts.family === 4 || opts.family === 'IPv4' ? 4 : opts.family === 6 || opts.family === 'IPv6' ? 6 : 0;
        const list = fam ? found.filter((a) => a.family === fam) : found;
        if (!list.length) return cb(Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' }));
        if (opts.all) cb(null, list);
        else cb(null, list[0]!.address, list[0]!.family);
      }, (e: Error) => cb(e));
    }) as unknown as LookupFunction;
    const h: Record<string, string> = {};
    headers.forEach((v, k) => { h[k] = v; });
    if (!h['accept-encoding']) h['accept-encoding'] = 'gzip, deflate, br';
    if (body && !h['content-length']) h['content-length'] = String(body.length);
    const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, { method, headers: h, lookup, agent: false });
    const onAbort = () => req.destroy(abortReason(signal!));
    signal?.addEventListener('abort', onAbort, { once: true });
    req.on('response', (res) => {
      // 응답을 받은 뒤의 멈춤은 본문을 끊는다.
      signal?.removeEventListener('abort', onAbort);
      if (signal) {
        const stop = () => res.destroy(abortReason(signal));
        signal.addEventListener('abort', stop, { once: true });
        res.on('close', () => signal.removeEventListener('abort', stop));
      }
      done(res);
    });
    req.on('error', (e) => {
      signal?.removeEventListener('abort', onAbort);
      fail(denied ?? (signal?.aborted ? abortReason(signal) : e));
    });
    req.end(body ?? undefined);
  });
}

function toResponse(res: IncomingMessage, method: string): Response {
  const status = res.statusCode ?? 0;
  const headers = new Headers();
  for (const [k, v] of Object.entries(res.headers)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) for (const x of v) headers.append(k, x);
    else headers.set(k, v);
  }
  if (method === 'HEAD' || [204, 205, 304].includes(status)) {
    res.resume();
    return new Response(null, { status, statusText: res.statusMessage, headers });
  }
  const enc = String(res.headers['content-encoding'] ?? '').trim().toLowerCase();
  const unzip = enc === 'gzip' || enc === 'x-gzip' ? createGunzip() : enc === 'deflate' ? createInflate() : enc === 'br' ? createBrotliDecompress() : null;
  let stream: Readable = res;
  if (unzip) {
    res.on('error', (e) => unzip.destroy(e));
    stream = res.pipe(unzip);
  }
  return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status, statusText: res.statusMessage, headers });
}

/**
 * fetch와 같은 모양의 접속. 응답은 표준 Response. 접속할 때마다 이름을 풀고 판정한 그 주소로만 연다.
 * 리다이렉트(follow)는 직접 따라가며(최대 MAX_REDIRECTS번) 옮겨 간 주소마다 같은 검사를 한다. 다른 출처로 옮겨 가면 인증 헤더를 넘기지 않는다.
 */
export async function guardedFetch(input: string | URL, init: GuardInit = {}, policy: UrlPolicy): Promise<Response> {
  let url = new URL(String(input));
  let method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers ?? undefined);
  let body = bodyBytes(init.body);
  const mode = init.redirect ?? 'follow';
  for (let hop = 0; ; hop++) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`http(s) 주소만 접속합니다(${url.protocol}).`);
    const res = await requestOnce(url, method, headers, body, init.signal, policy);
    const loc = res.headers.location;
    if (mode === 'manual' || ![301, 302, 303, 307, 308].includes(res.statusCode ?? 0) || !loc) return toResponse(res, method);
    res.resume();
    if (mode === 'error') throw new TypeError('리다이렉트를 받았습니다(따르지 않음).');
    if (hop >= MAX_REDIRECTS) throw new Error(`리다이렉트가 ${MAX_REDIRECTS}번을 넘어 멈췄습니다.`);
    let next: URL;
    try {
      next = new URL(loc, url);
    } catch {
      throw new Error('리다이렉트 주소를 읽을 수 없습니다.');
    }
    if ((res.statusCode === 303 && method !== 'HEAD') || ((res.statusCode === 301 || res.statusCode === 302) && method === 'POST')) {
      method = 'GET';
      body = null;
      for (const k of ['content-type', 'content-length', 'content-encoding', 'content-language', 'content-location']) headers.delete(k);
    }
    if (next.origin !== url.origin) for (const k of ['authorization', 'proxy-authorization', 'cookie']) headers.delete(k);
    url = next;
  }
}

/** 설정 정책으로 접속하는 fetch 모양 함수. 정책은 부를 때마다 설정에서 다시 읽는다(규칙을 바꾸면 바로 걸린다). */
export function guardedFetcher(db: Db, o: { trustedUrl?: string | null; setting?: string | null } = {}): typeof fetch {
  return ((input: string | URL | Request, init?: RequestInit) => {
    const u = input instanceof Request ? input.url : input;
    return guardedFetch(u, { method: init?.method, headers: init?.headers, body: init?.body as GuardInit['body'], signal: init?.signal, redirect: init?.redirect }, urlPolicy(db, o));
  }) as typeof fetch;
}
