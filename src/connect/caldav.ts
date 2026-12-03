// CalDAV 어댑터: 앱 비밀번호(Basic) 또는 OAuth 접근 토큰(Bearer, 5b단계 — Google)으로 로그인하는 CalDAV 서버의 캘린더를 읽고 쓴다. 어댑터 규격은 adapter.ts.
// HTTP · WebDAV XML은 tsdav(2.5.2)의 낮은 단계 함수(createAccount · fetchCalendars · syncCollection · calendarQuery · calendarMultiGet ·
// createObject · updateObject · deleteObject · propfind)를 쓰고, 일정 글(iCalendar)은 직접 읽고 쓴다(ical.ts · icalwrite.ts).
//
// - 캘린더 찾기: 서버 주소(https://<호스트>[:<포트>]/)에서 시작해 /.well-known/caldav → 주체(current-user-principal) →
//   캘린더 집(calendar-home-set) → 그 아래의 캘린더 목록. 일정(VEVENT)을 받지 않는 컬렉션(할 일만 등)은 뺀다.
//   쓰기 권한(current-user-privilege-set)에 write가 없으면 읽기 전용으로 본다.
// - 변경분: 캘린더가 sync-collection(RFC 6578)을 지원하면 동기화 표식으로("sync:<표식>"). 표식이 만료되면 처음부터 다시 견준다.
//   지원하지 않으면 컬렉션 표식(ctag)과 일정마다의 판 표식(etag)을 견준다("ctag:<표식>"). 어느 쪽이든 판 표식이 같은 일정은 다시 받지 않는다.
// - 쓰기: 만들기는 If-None-Match: *, 고치기 · 지우기는 If-Match: <판 표식>. 서버가 412로 거절하면 "서버에서 먼저 바뀜"(판 어긋남).
// - OAuth(Bearer): 요청 묶음(run) 하나를 시작할 때 접근 토큰을 받고(oauth.ts — 만료가 가까우면 갱신), 서버가 401을 주면 한 번만 갱신해 다시 한다.
//   그래도 401이면 로그인 실패. 갱신 자체가 거절되면(토큰 폐기 · 만료) 로그인 실패, 공급자에 닿지 못하면 일시적.
// - 오류 종류: 401 → 로그인 실패, 접속 거부 · 시간 초과 · 408 · 429 · 5xx → 일시적, 403 → 거절, 그 밖 → 그 밖.
//
// 비밀값: Authorization 머리말은 이 파일의 fetch 감싸기에서만 붙인다(tsdav에 자격 증명을 넘기지 않는다). 머리말 · 비밀값을 로그 · 오류 글에 넣지 않는다.
// 머리말은 처음 서버 주소와 같은 곳(규약 · 호스트 · 포트)에만 보낸다 — 찾기(.well-known)가 다른 호스트로 보내도 따라가지 않는다.
import { calendarMultiGet, calendarQuery, createAccount, createObject, deleteObject, fetchCalendars, propfind, syncCollection, updateObject, type DAVAccount, type DAVCalendar, type DAVResponse } from 'tsdav';
import type { Row } from '../core/db.ts';
import { CalendarError, type CalendarAdapter, type ChangeSet, type RemoteCalendar, type RemoteEvent } from './adapter.ts';
import { icsUid } from './ical.ts';
import { PRESETS, type PresetName } from './accounts.ts';
import { providerOf, type TokenSource } from './oauth.ts';

type Fetch = typeof globalThis.fetch;

export interface CalDavOptions {
  /** 서버 주소(찾기의 시작점). 예: https://caldav.example.com/ */
  baseUrl: string;
  /** 앱 비밀번호(Basic) 로그인. tokens를 주면 쓰지 않는다. */
  username?: string;
  password?: string;
  /** OAuth 접근 토큰(Bearer) 공급. */
  tokens?: TokenSource | null;
  /** 요청 하나의 시간 한도(ms). 기본 30초. */
  timeoutMs?: number;
}

interface Trace {
  statuses: number[];
  network: string | null;
  timeout: boolean;
}

/** XML 값 → 글(문자열 · {_cdata} · {_text}). */
const text = (v: unknown): string | undefined => {
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  const o = v as { _cdata?: unknown; _text?: unknown } | null | undefined;
  const t = o?._cdata ?? o?._text;
  return typeof t === 'string' ? t : undefined;
};

const slash = (u: string) => (u.endsWith('/') ? u : `${u}/`);
const MULTIGET_CHUNK = 100;
const WRITE_PRIVS = ['write', 'writeContent', 'all', 'bind'];
const VEVENT_FILTER = { 'comp-filter': { _attributes: { name: 'VCALENDAR' }, 'comp-filter': { _attributes: { name: 'VEVENT' } } } };

function shortMessage(e: unknown): string {
  return String((e as Error)?.message ?? e).replace(/\s+/g, ' ').slice(0, 200);
}

export class CalDavAdapter implements CalendarAdapter {
  private readonly baseUrl: string;
  private readonly authorization: string;
  private readonly tokens: TokenSource | null;
  private readonly timeoutMs: number;
  private account: DAVAccount | null = null;
  private cals = new Map<string, DAVCalendar>();

  constructor(opts: CalDavOptions) {
    this.baseUrl = slash(opts.baseUrl);
    this.tokens = opts.tokens ?? null;
    this.authorization = this.tokens ? '' : `Basic ${Buffer.from(`${opts.username ?? ''}:${opts.password ?? ''}`, 'utf8').toString('base64')}`;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
  }

  /** 요청마다 로그인 머리말을 붙이고, 응답 상태 · 네트워크 오류를 적어 두는 fetch. 적은 것으로 오류 종류를 가른다. */
  private traced(authorization: string): { f: Fetch; trace: Trace } {
    const trace: Trace = { statuses: [], network: null, timeout: false };
    const timeoutMs = this.timeoutMs;
    const base = new URL(this.baseUrl);
    const f: Fetch = async (input, init) => {
      // 로그인 머리말은 처음 주소와 같은 곳(규약 · 호스트 · 포트)에만 보낸다. 찾기가 다른 호스트로 보내면 따라가지 않는다(비밀값이 새지 않게).
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (url.protocol !== base.protocol || url.host !== base.host) {
        throw new CalendarError('rejected', `서버가 다른 주소(${url.protocol}//${url.host})로 보냈습니다. 비밀값을 그곳에 보내지 않습니다. 그 주소가 맞으면 CalDAV 서버로 직접 적으세요(iris connect set <이름> --caldav ${url.host}).`);
      }
      // 한 번 시간 초과됐으면 이 작업의 나머지 요청은 기다리지 않고 바로 실패한다. tsdav의 찾기(.well-known → 주체 → 캘린더 집)는
      // 앞 요청의 오류를 삼키고 다음으로 가서, 응답 없는 서버에서는 시간 초과가 여러 번 쌓인다.
      if (trace.timeout) throw Object.assign(new Error('앞 요청이 시간 초과되어 더 묻지 않음'), { name: 'TimeoutError' });
      const headers = new Headers(init?.headers);
      headers.set('authorization', authorization);
      try {
        const res = await globalThis.fetch(input, { ...init, headers, signal: init?.signal ?? AbortSignal.timeout(timeoutMs) });
        trace.statuses.push(res.status);
        return res;
      } catch (e) {
        const name = (e as Error)?.name;
        if (name === 'TimeoutError' || name === 'AbortError') trace.timeout = true;
        else trace.network = String((e as { cause?: { code?: string } })?.cause?.code ?? (e as NodeJS.ErrnoException)?.code ?? 'fetch failed');
        throw e;
      }
    };
    return { f, trace };
  }

  private classify(what: string, e: unknown, t: Trace): CalendarError {
    if (e instanceof CalendarError) return e;
    if (t.statuses.includes(401)) return new CalendarError('auth', this.authFail());
    if (t.timeout) return new CalendarError('transient', `${what}: 서버가 제때 응답하지 않았습니다(시간 초과).`);
    if (t.network) return new CalendarError('transient', `${what}: 서버에 접속하지 못했습니다(${t.network}).`);
    const busy = t.statuses.find((s) => s >= 500 || s === 429 || s === 408);
    if (busy) return new CalendarError('transient', `${what}: 서버가 잠시 응답하지 못했습니다(HTTP ${busy}).`);
    if (t.statuses.includes(403)) return new CalendarError('rejected', `${what}: 서버가 거절했습니다(HTTP 403, 권한 없음).`);
    return new CalendarError('other', `${what} 실패: ${shortMessage(e)}`);
  }

  private authFail(): string {
    return this.tokens ? '로그인 실패: 서버가 접근 토큰을 받지 않았습니다(HTTP 401). 다시 로그인하세요(iris connect login).' : '로그인 실패: 서버가 아이디 · 앱 비밀번호를 받지 않았습니다(HTTP 401).';
  }

  private async run<T>(what: string, fn: (f: Fetch) => Promise<T>): Promise<T> {
    if (!this.tokens) {
      const { f, trace } = this.traced(this.authorization);
      try {
        return await fn(f);
      } catch (e) {
        throw this.classify(what, e, trace);
      }
    }
    // OAuth: 토큰을 받는 데서 난 오류(CalendarError — 갱신 거절은 auth, 닿지 못함은 transient)는 그대로 올린다.
    let token = await this.tokens.get();
    for (let attempt = 0; ; attempt++) {
      const { f, trace } = this.traced(`Bearer ${token}`);
      try {
        const out = await fn(f);
        // tsdav가 401을 결과로 삼키고 돌아온 경우도 로그인 실패로 본다.
        if (!trace.statuses.includes(401)) return out;
        if (attempt > 0) throw new CalendarError('auth', this.authFail());
      } catch (e) {
        const ce = this.classify(what, e, trace);
        if (ce.kind !== 'auth' || !trace.statuses.includes(401)) throw ce;
        if (attempt > 0) throw new CalendarError('auth', this.authFail());
      }
      // 서버가 이 접근 토큰을 받지 않았다(만료 등) → 한 번만 갱신해 다시.
      token = await this.tokens.renew(token);
    }
  }

  /** 쓰기 응답(PUT · DELETE)의 상태 → 오류. 본문은 비운다(연결을 놓아 준다). */
  private async check(res: Response, op: 'create' | 'update' | 'delete'): Promise<void> {
    await res.text().catch(() => '');
    if (res.ok) return;
    const s = res.status;
    if (s === 412) {
      if (op === 'create') throw new CalendarError('rejected', '같은 주소(UID)의 일정이 서버에 이미 있습니다.', { conflict: true });
      throw new CalendarError('rejected', `서버에서 먼저 바뀜: 판 표식이 다릅니다. 다시 가져온 뒤 ${op === 'delete' ? '지우세요' : '고치세요'}.`, { conflict: true });
    }
    if (s === 404 && op !== 'create') throw new CalendarError('rejected', '서버에 없는 일정입니다(서버에서 먼저 지워졌을 수 있음).', { conflict: true });
    if (s === 401) throw new CalendarError('auth', this.authFail());
    if (s === 403) throw new CalendarError('rejected', '서버가 거절했습니다(HTTP 403 — 읽기 전용 캘린더이거나 권한이 없음).');
    if (s >= 500 || s === 429 || s === 408) throw new CalendarError('transient', `서버가 잠시 응답하지 못했습니다(HTTP ${s}).`);
    throw new CalendarError('rejected', `서버가 거절했습니다(HTTP ${s}).`);
  }

  private async discover(f: Fetch): Promise<DAVAccount> {
    this.account ??= await createAccount({ account: { accountType: 'caldav', serverUrl: this.baseUrl }, fetch: f });
    return this.account;
  }

  private async loadCalendars(f: Fetch): Promise<RemoteCalendar[]> {
    const account = await this.discover(f);
    const raw = await fetchCalendars({
      account,
      props: {
        'c:calendar-description': {}, 'd:displayname': {}, 'ca:calendar-color': {}, 'cs:getctag': {}, 'd:resourcetype': {},
        'c:supported-calendar-component-set': {}, 'd:sync-token': {}, 'd:current-user-privilege-set': {},
      },
      projectedProps: { currentUserPrivilegeSet: true },
      fetch: f,
    });
    this.cals.clear();
    const out: RemoteCalendar[] = [];
    for (const c of raw) {
      if (c.components?.length && !c.components.includes('VEVENT')) continue;
      this.cals.set(c.url, c);
      const priv = (c.projectedProps?.currentUserPrivilegeSet as { privilege?: unknown } | undefined)?.privilege;
      const privs = (Array.isArray(priv) ? priv : priv ? [priv] : []).flatMap((p) => Object.keys((p as object) ?? {}));
      const color = c.calendarColor && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(c.calendarColor) ? c.calendarColor.slice(0, 7) : null;
      const name = typeof c.displayName === 'string' && c.displayName.trim() ? c.displayName.trim() : decodeURIComponent(new URL(c.url).pathname.split('/').filter(Boolean).at(-1) ?? c.url);
      out.push({ href: c.url, name, color, readOnly: privs.length > 0 && !privs.some((p) => WRITE_PRIVS.includes(p)) });
    }
    return out;
  }

  async listCalendars(): Promise<RemoteCalendar[]> {
    return this.run('캘린더 찾기', (f) => this.loadCalendars(f));
  }

  async fetchChanges(calendarHref: string, syncToken: string | null, known?: ReadonlyMap<string, string>): Promise<ChangeSet> {
    return this.run('변경분 가져오기', async (f) => {
      if (!this.cals.has(calendarHref)) await this.loadCalendars(f);
      const cal = this.cals.get(calendarHref);
      if (!cal) throw new CalendarError('rejected', '서버에 그 캘린더가 없습니다(지워졌거나 주소가 바뀜).');
      if (cal.reports?.includes('syncCollection')) return this.viaSyncCollection(f, cal, syncToken?.startsWith('sync:') ? syncToken.slice(5) : null, known);
      // 컬렉션 표식(ctag)은 목록에 따라온 값(앞서 받은 것일 수 있음)을 쓰지 않고, 견주기 직전에 그 캘린더에 직접 물어 받는다.
      // 같은 어댑터로 여러 캘린더를 차례로 동기화하면 목록을 받은 뒤 바뀐 캘린더가 있을 수 있다.
      return this.viaEtags(f, cal, await this.ctagOf(f, cal.url), syncToken, known);
    });
  }

  /** 일정 주소(절대) 목록 → 내용. 도중에 지워진 것(멀티스테이터스 안의 404)이 있으면 tsdav(collectionQuery)가 오류를 던져 이번 동기화는 실패하고,
   *  다음 동기화가 새 목록으로 다시 견줘 회복한다. 아래의 !r.ok 거르기는 그 밖의 실패 항목만 건너뛴다. */
  private async multiget(f: Fetch, cal: DAVCalendar, urls: string[]): Promise<RemoteEvent[]> {
    const out: RemoteEvent[] = [];
    for (let i = 0; i < urls.length; i += MULTIGET_CHUNK) {
      const chunk = urls.slice(i, i + MULTIGET_CHUNK).map((u) => new URL(u).pathname);
      const res = await calendarMultiGet({ url: cal.url, props: { 'd:getetag': {}, 'c:calendar-data': {} }, objectUrls: chunk, depth: '1', fetch: f });
      for (const r of res) {
        const ics = text(r.props?.calendarData);
        if (!r.href || !r.ok || ics === undefined) continue;
        out.push({ href: new URL(r.href, slash(cal.url)).href, etag: text(r.props?.getetag) ?? '', ics });
      }
    }
    return out;
  }

  private isMember(cal: DAVCalendar, r: DAVResponse): boolean {
    if (!r.href) return false;
    const abs = new URL(r.href, slash(cal.url)).href;
    return slash(abs) !== slash(cal.url) && !abs.endsWith('/');
  }

  private async viaSyncCollection(f: Fetch, cal: DAVCalendar, token: string | null, known?: ReadonlyMap<string, string>): Promise<ChangeSet> {
    const ask = (t: string | null) => syncCollection({ url: cal.url, props: { 'd:getetag': {} }, syncLevel: 1, ...(t ? { syncToken: t } : {}), fetch: f });
    let tok = token;
    let res = await ask(tok);
    // 표식이 만료됐거나 받지 않음(403 valid-sync-token · 409 · 412 등) → 처음부터 다시 견준다.
    if (tok && res.length === 1 && !res[0]!.ok && res[0]!.status >= 400 && res[0]!.status < 500 && res[0]!.status !== 401) {
      tok = null;
      res = await ask(null);
    }
    const bad = res.find((r) => !r.ok && !(r.status === 404 && this.isMember(cal, r) && !r.propStats?.length));
    if (bad) throw new Error(`sync-collection HTTP ${bad.status} ${bad.statusText}`);
    const members = res.filter((r) => this.isMember(cal, r));
    const gone = members.filter((r) => r.status === 404 && !r.propStats?.length).map((r) => new URL(r.href!, slash(cal.url)).href);
    const present = members.filter((r) => r.ok).map((r) => ({ href: new URL(r.href!, slash(cal.url)).href, etag: text(r.props?.getetag) ?? '' }));
    const need = present.filter((p) => !known || !p.etag || known.get(p.href) !== p.etag).map((p) => p.href);
    const events = await this.multiget(f, cal, need);
    const next = text((res[0]?.raw as { multistatus?: { syncToken?: unknown } } | undefined)?.multistatus?.syncToken);
    const syncToken = next ? `sync:${next}` : null;
    if (tok) return { full: false, events, deleted: gone, syncToken };
    // 처음(또는 표식 만료): 지금 있는 것이 전체다.
    if (!known) return { full: true, events, deleted: [], syncToken };
    const seen = new Set(present.map((p) => p.href));
    return { full: false, events, deleted: [...known.keys()].filter((h) => !seen.has(h)), syncToken };
  }

  /** 캘린더 하나의 지금 컬렉션 표식(ctag). 없으면 null(그때는 매번 일정 목록을 견준다). */
  private async ctagOf(f: Fetch, url: string): Promise<string | null> {
    const r = await propfind({ url, props: { 'cs:getctag': {} }, depth: '0', fetch: f });
    return text(r.find((x) => x.ok)?.props?.getctag) ?? null;
  }

  private async viaEtags(f: Fetch, cal: DAVCalendar, ctag: string | null, token: string | null, known?: ReadonlyMap<string, string>): Promise<ChangeSet> {
    if (known && ctag && token === `ctag:${ctag}`) return { full: false, events: [], deleted: [], syncToken: token };
    const res = await calendarQuery({ url: cal.url, props: { 'd:getetag': {} }, filters: VEVENT_FILTER, depth: '1', fetch: f });
    const remote = new Map<string, string>();
    for (const r of res) if (this.isMember(cal, r) && r.ok) remote.set(new URL(r.href!, slash(cal.url)).href, text(r.props?.getetag) ?? '');
    const need = [...remote].filter(([h, e]) => !known || !e || known.get(h) !== e).map(([h]) => h);
    const events = await this.multiget(f, cal, need);
    const syncToken = ctag ? `ctag:${ctag}` : null;
    if (!known) return { full: true, events, deleted: [], syncToken };
    return { full: false, events, deleted: [...known.keys()].filter((h) => !remote.has(h)), syncToken };
  }

  private async etagOf(f: Fetch, url: string): Promise<string> {
    const r = await propfind({ url, props: { 'd:getetag': {} }, depth: '0', fetch: f });
    return text(r.find((x) => x.ok)?.props?.getetag) ?? '';
  }

  async createEvent(calendarHref: string, ics: string): Promise<{ href: string; etag: string }> {
    return this.run('일정 만들기', async (f) => {
      const uid = icsUid(ics);
      if (!uid) throw new CalendarError('rejected', 'UID가 없는 일정은 만들 수 없습니다.');
      const file = `${uid.replace(/[^A-Za-z0-9._@-]/g, '_').slice(0, 120) || 'event'}.ics`;
      const url = new URL(file, slash(calendarHref)).href;
      const res = await createObject({ url, data: ics, headers: { 'content-type': 'text/calendar; charset=utf-8', 'If-None-Match': '*' }, fetch: f });
      const etag = res.headers.get('etag');
      await this.check(res, 'create');
      return { href: url, etag: etag ?? (await this.etagOf(f, url)) };
    });
  }

  async updateEvent(href: string, ics: string, etag: string): Promise<{ etag: string }> {
    if (!etag) throw new CalendarError('rejected', '판 표식이 없어 고칠 수 없습니다(조건 없이 덮어쓰지 않는다). 다시 가져온 뒤 고치세요.', { conflict: true });
    return this.run('일정 고치기', async (f) => {
      const res = await updateObject({ url: href, data: ics, etag, headers: { 'content-type': 'text/calendar; charset=utf-8' }, fetch: f });
      const next = res.headers.get('etag');
      await this.check(res, 'update');
      return { etag: next ?? (await this.etagOf(f, href)) };
    });
  }

  async deleteEvent(href: string, etag: string): Promise<void> {
    if (!etag) throw new CalendarError('rejected', '판 표식이 없어 지울 수 없습니다(조건 없이 지우지 않는다). 다시 가져온 뒤 지우세요.', { conflict: true });
    return this.run('일정 지우기', async (f) => {
      const res = await deleteObject({ url: href, etag, fetch: f });
      await this.check(res, 'delete');
    });
  }
}

// ───────────────────────── 연결 계정 → 어댑터 ─────────────────────────

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

/**
 * 연결 계정의 CalDAV 서버 주소(찾기의 시작점). 보안 none은 http, 그 밖은 https. 표준 포트는 적지 않는다.
 * 미리 설정에 시작 경로가 있고(Gmail) 서버 주소가 미리 설정 그대로면 그 경로를 붙인다({user} → 아이디).
 */
export function caldavBaseUrl(c: Row): string {
  const scheme = c.caldav_security === 'none' ? 'http' : 'https';
  const host = String(c.caldav_host).includes(':') ? `[${c.caldav_host}]` : String(c.caldav_host);
  const std = scheme === 'https' ? 443 : 80;
  const preset = PRESETS[c.preset as PresetName];
  const user = String(c.username ?? '').trim();
  const path = preset?.caldavPath && preset.caldav?.host === c.caldav_host && user ? preset.caldavPath.replace('{user}', encodeURIComponent(user)) : '/';
  return `${scheme}://${host}${c.caldav_port && Number(c.caldav_port) !== std ? `:${c.caldav_port}` : ''}${path}`;
}

/** 이 계정의 캘린더를 CalDAV 어댑터로 돌릴 수 있는지(주기 동기화 대상): 아이디가 있는 앱 비밀번호 계정, 또는 공급자를 아는 OAuth 계정(Google). */
export function isCalDavConnection(c: Row): boolean {
  if (c.preset === 'fake' || !c.calendar || !c.caldav_host) return false;
  if (c.auth === 'oauth') return providerOf(c) !== null;
  return c.auth === 'app_password' && Boolean(String(c.username ?? '').trim());
}

/**
 * 연결 계정 + 보관소의 비밀값 → CalDAV 어댑터. 접속할 수 없는 설정이면 접속하기 전에 분명한 오류를 낸다.
 * OAuth 계정은 secret이 갱신 토큰(있는지만 본다)이고, 접근 토큰은 tokens(oauth.ts)가 준다.
 */
export function caldavAdapterFor(conn: Row, secret: string | null, tokens: TokenSource | null = null): CalDavAdapter {
  if (!conn.caldav_host) throw new CalendarError('other', `CalDAV 서버 주소가 없습니다: iris connect set "${conn.name}" --caldav <호스트>[:<포트>]`);
  if (conn.auth === 'oauth') {
    if (!providerOf(conn)) throw new CalendarError('other', 'OAuth 로그인은 지금 Google(미리 설정 gmail) 계정만 됩니다. 이 서버는 앱 비밀번호로 연결하세요(iris connect set --auth app-password).');
    if (!secret) throw new CalendarError('auth', `로그인하지 않았습니다: iris connect login "${conn.name}" (또는 연결 계정 화면의 "로그인")`);
    if (!tokens) throw new CalendarError('other', 'OAuth 계정의 접근 토큰을 받을 곳이 없습니다(내부 오류: 보관소 없이 어댑터를 만들었다).');
    if (process.env.IRIS_TEST === '1' && !LOOPBACK.has(String(conn.caldav_host))) {
      throw new CalendarError('other', `시험(IRIS_TEST=1) 중에는 이 컴퓨터 밖의 서버(${conn.caldav_host})에 접속하지 않습니다.`);
    }
    return new CalDavAdapter({ baseUrl: caldavBaseUrl(conn), tokens });
  }
  const username = String(conn.username ?? '').trim();
  if (!username) throw new CalendarError('other', `아이디가 없어 CalDAV에 로그인할 수 없습니다: iris connect set "${conn.name}" --user <아이디>`);
  if (!secret) throw new CalendarError('auth', `비밀값(앱 비밀번호)이 없습니다: iris connect secret "${conn.name}"`);
  if (process.env.IRIS_TEST === '1' && !LOOPBACK.has(String(conn.caldav_host))) {
    throw new CalendarError('other', `시험(IRIS_TEST=1) 중에는 이 컴퓨터 밖의 서버(${conn.caldav_host})에 접속하지 않습니다.`);
  }
  return new CalDavAdapter({ baseUrl: caldavBaseUrl(conn), username, password: secret });
}
