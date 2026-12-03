// 테스트 도우미: 이 컴퓨터 안(127.0.0.1의 빈 포트)에서 도는 가짜 CalDAV 서버. node:http만 쓴다.
// CalDAV 어댑터(src/connect/caldav.ts → tsdav)가 실제로 보내는 요청에 답한다 — 어댑터 안쪽을 대역으로 바꾸지 않는다.
// 어댑터가 쓰는 만큼만: 캘린더 찾기(.well-known → 주체 → 캘린더 집 → 목록), 지원 보고 목록, ctag, 변경분 보고(sync-collection),
// 판 표식 목록(calendar-query), 여러 개 가져오기(calendar-multiget), 올리기(PUT, If-Match · If-None-Match), 지우기(DELETE, If-Match), Basic 로그인.
// 받은 요청은 requests에 적는다. Authorization 머리말은 적지 않고 맞았는지(auth)만 남긴다.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

interface Ev { etag: string; ics: string; seq: number }
export interface FakeCal {
  name: string;
  color: string | null;
  readOnly: boolean;
  /** 받는 묶음 종류(VEVENT · VTODO). */
  components: string[];
  events: Map<string, Ev>;
  tombstones: Map<string, number>;
}

export interface Logged {
  method: string;
  url: string;
  /** Authorization을 뺀 머리말. */
  headers: Record<string, string>;
  body: string;
  auth: 'ok' | 'bad' | 'none';
  status: number;
}

export interface FakeCalDavOptions {
  username: string;
  password: string;
  /** sync-collection(RFC 6578)을 지원하는지. false면 어댑터는 판 표식을 견주는 방식으로 간다. */
  syncCollection?: boolean;
  /** PUT 응답에 ETag를 주는지(주지 않으면 어댑터가 따로 묻는다). */
  etagOnPut?: boolean;
  /** /.well-known/caldav가 보낼 곳(기본 /dav/). 다른 호스트로 보내는 서버를 흉내 낼 때. */
  wellKnownTo?: string;
  /** 주면 Bearer 접근 토큰으로 로그인한다(OAuth 흉내): 이 함수가 true를 주는 토큰만 받는다. Basic은 받지 않는다. */
  bearer?: ((token: string) => boolean) | null;
}

const xmlEsc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const NS = 'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:ca="http://apple.com/ns/ical/"';

export class FakeCalDavServer {
  opts: Required<FakeCalDavOptions>;
  calendars = new Map<string, FakeCal>();
  requests: Logged[] = [];
  /** 다음 요청 몇 개에 이 상태로 답한다(예: 503). */
  private failNext: { status: number; times: number } | null = null;
  private seq = 0;
  private minToken = 0;
  private server: Server | null = null;
  port = 0;
  readonly principal = '/principals/u1/';
  readonly home = '/cal/u1/';

  constructor(opts: FakeCalDavOptions) {
    this.opts = { ...opts, syncCollection: opts.syncCollection ?? true, etagOnPut: opts.etagOnPut ?? true, wellKnownTo: opts.wellKnownTo ?? '/dav/', bearer: opts.bearer ?? null };
  }

  get baseUrl(): string {
    return `http://127.0.0.1:${this.port}/`;
  }

  async start(): Promise<number> {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        let status = 500;
        try {
          status = this.handle(req, body, res);
        } catch (e) {
          res.writeHead(500, { 'content-type': 'text/plain' });
          res.end(String((e as Error).message));
        }
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(req.headers)) if (k !== 'authorization') headers[k] = String(v);
        this.requests.push({ method: req.method ?? '', url: req.url ?? '', headers, body, auth: this.authOf(req), status });
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
    this.port = (this.server.address() as AddressInfo).port;
    return this.port;
  }

  async stop(): Promise<void> {
    const s = this.server;
    this.server = null;
    if (!s) return;
    s.closeAllConnections();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }

  // ── 서버 쪽 변화 흉내 ──
  addCalendar(id: string, o: { name: string; color?: string | null; readOnly?: boolean; components?: string[] }): string {
    const path = `${this.home}${id}/`;
    this.calendars.set(path, { name: o.name, color: o.color ?? null, readOnly: o.readOnly ?? false, components: o.components ?? ['VEVENT'], events: new Map(), tombstones: new Map() });
    this.seq++;
    return path;
  }

  /** 서버 쪽에서 일정을 넣거나 고친다. 돌려주는 값: 일정 주소. */
  putEvent(calPath: string, file: string, ics: string): string {
    const cal = this.calendars.get(calPath)!;
    const path = `${calPath}${file}`;
    const seq = ++this.seq;
    cal.events.set(path, { etag: `"t${seq}"`, ics, seq });
    cal.tombstones.delete(path);
    return path;
  }

  deleteEvent(path: string): void {
    for (const cal of this.calendars.values()) {
      if (cal.events.delete(path)) {
        cal.tombstones.set(path, ++this.seq);
        return;
      }
    }
    throw new Error(`없는 일정: ${path}`);
  }

  event(path: string): Ev | null {
    for (const cal of this.calendars.values()) {
      const e = cal.events.get(path);
      if (e) return e;
    }
    return null;
  }

  expireTokens(): void {
    this.minToken = this.seq + 1;
  }

  fail(status: number, times = 1): void {
    this.failNext = { status, times };
  }

  // ── 요청 처리 ──
  private authOf(req: IncomingMessage): 'ok' | 'bad' | 'none' {
    const h = req.headers.authorization;
    if (!h) return 'none';
    if (this.opts.bearer) {
      const b = /^Bearer (.+)$/.exec(h);
      return b && this.opts.bearer(b[1]!) ? 'ok' : 'bad';
    }
    const m = /^Basic (.+)$/.exec(h);
    if (!m) return 'bad';
    return Buffer.from(m[1]!, 'base64').toString('utf8') === `${this.opts.username}:${this.opts.password}` ? 'ok' : 'bad';
  }

  private send(res: ServerResponse, status: number, body = '', headers: Record<string, string> = {}): number {
    res.writeHead(status, { ...(body ? { 'content-type': 'application/xml; charset=utf-8' } : {}), ...headers });
    res.end(body);
    return status;
  }

  private ms(res: ServerResponse, inner: string): number {
    return this.send(res, 207, `<?xml version="1.0" encoding="utf-8"?>\n<d:multistatus ${NS}>${inner}</d:multistatus>`);
  }

  private resp(href: string, props: string, missing = ''): string {
    return `<d:response><d:href>${xmlEsc(href)}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>${
      missing ? `<d:propstat><d:prop>${missing}</d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat>` : ''
    }</d:response>`;
  }

  private ctag(cal: FakeCal): string {
    return `ctag-${Math.max(0, ...[...cal.events.values()].map((e) => e.seq), ...[...cal.tombstones.values()])}`;
  }

  private findEvent(path: string): { cal: FakeCal; calPath: string; ev: Ev | undefined } | null {
    for (const [calPath, cal] of this.calendars) if (path.startsWith(calPath) && path.length > calPath.length) return { cal, calPath, ev: cal.events.get(path) };
    return null;
  }

  private handle(req: IncomingMessage, body: string, res: ServerResponse): number {
    if (this.failNext) {
      const f = this.failNext;
      if (--f.times <= 0) this.failNext = null;
      return this.send(res, f.status, '', { 'content-type': 'text/plain' });
    }
    if (this.authOf(req) !== 'ok') return this.send(res, 401, '', { 'www-authenticate': this.opts.bearer ? 'Bearer realm="fake caldav"' : 'Basic realm="fake caldav"' });
    const url = new URL(req.url ?? '/', 'http://x');
    const path = decodeURIComponent(url.pathname);
    const method = req.method ?? '';
    const depth = String(req.headers.depth ?? '0');

    if (path === '/.well-known/caldav') return this.send(res, 301, '', { location: this.opts.wellKnownTo.replace('{port}', String(this.port)) });

    if (method === 'PROPFIND') {
      if (path === '/dav/' || path === '/') return this.ms(res, this.resp(path, `<d:current-user-principal><d:href>${this.principal}</d:href></d:current-user-principal><d:resourcetype><d:collection/></d:resourcetype>`));
      if (path === this.principal) return this.ms(res, this.resp(path, `<c:calendar-home-set><d:href>${this.home}</d:href></c:calendar-home-set><d:resourcetype><d:principal/></d:resourcetype>`));
      if (path === this.home) {
        let out = this.resp(this.home, '<d:resourcetype><d:collection/></d:resourcetype>');
        if (depth === '1') {
          for (const [p, c] of this.calendars) {
            const priv = c.readOnly ? '<d:privilege><d:read/></d:privilege>' : '<d:privilege><d:read/></d:privilege><d:privilege><d:write/></d:privilege>';
            out += this.resp(
              p,
              `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>${xmlEsc(c.name)}</d:displayname>${c.color ? `<ca:calendar-color>${c.color}FF</ca:calendar-color>` : ''}` +
                `<cs:getctag>${this.ctag(c)}</cs:getctag>${this.opts.syncCollection ? `<d:sync-token>http://fake/sync/${this.seq}</d:sync-token>` : ''}` +
                `<c:supported-calendar-component-set>${c.components.map((n) => `<c:comp name="${n}"/>`).join('')}</c:supported-calendar-component-set>` +
                `<d:current-user-privilege-set>${priv}</d:current-user-privilege-set>`,
              c.color ? '' : '<ca:calendar-color/>',
            );
          }
        }
        return this.ms(res, out);
      }
      const cal = this.calendars.get(path);
      if (cal) {
        const reports = ['calendar-multiget', 'calendar-query', ...(this.opts.syncCollection ? ['sync-collection'] : [])];
        return this.ms(res, this.resp(path, `<d:supported-report-set>${reports.map((r) => `<d:supported-report><d:report><${r.startsWith('sync') ? 'd' : 'c'}:${r}/></d:report></d:supported-report>`).join('')}</d:supported-report-set><cs:getctag>${this.ctag(cal)}</cs:getctag><d:resourcetype><d:collection/><c:calendar/></d:resourcetype>`));
      }
      const f = this.findEvent(path);
      if (f?.ev) return this.ms(res, this.resp(path, `<d:getetag>${xmlEsc(f.ev.etag)}</d:getetag>`));
      return this.send(res, 404);
    }

    if (method === 'REPORT') {
      const cal = this.calendars.get(path);
      if (!cal) return this.send(res, 404);
      const wantData = /calendar-data/.test(body);
      const evResp = (p: string, e: Ev) => this.resp(p, `<d:getetag>${xmlEsc(e.etag)}</d:getetag>${wantData ? `<c:calendar-data>${xmlEsc(e.ics)}</c:calendar-data>` : ''}`);
      if (/<[a-z]*:?sync-collection/.test(body)) {
        if (!this.opts.syncCollection) return this.send(res, 501);
        const tok = /<[a-z]*:?sync-token>([^<]*)</.exec(body)?.[1]?.trim() ?? '';
        let since = 0;
        if (tok) {
          const m = /^http:\/\/fake\/sync\/(\d+)$/.exec(tok);
          if (!m || Number(m[1]) < this.minToken) return this.send(res, 403, `<?xml version="1.0"?><d:error xmlns:d="DAV:"><d:valid-sync-token/></d:error>`);
          since = Number(m[1]);
        }
        let out = '';
        for (const [p, e] of cal.events) if (e.seq > since) out += this.resp(p, `<d:getetag>${xmlEsc(e.etag)}</d:getetag>`);
        if (tok) for (const [p, s] of cal.tombstones) if (s > since) out += `<d:response><d:href>${p}</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>`;
        return this.ms(res, `${out}<d:sync-token>http://fake/sync/${this.seq}</d:sync-token>`);
      }
      if (/<[a-z]*:?calendar-multiget/.test(body)) {
        const hrefs = [...body.matchAll(/<[a-z]*:?href>([^<]*)</g)].map((m) => decodeURIComponent(new URL(m[1]!.trim(), 'http://x').pathname));
        let out = '';
        for (const h of hrefs) {
          const e = cal.events.get(h);
          out += e ? evResp(h, e) : `<d:response><d:href>${h}</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>`;
        }
        return this.ms(res, out);
      }
      if (/<[a-z]*:?calendar-query/.test(body)) {
        let out = '';
        for (const [p, e] of cal.events) out += evResp(p, e);
        return this.ms(res, out);
      }
      return this.send(res, 400);
    }

    if (method === 'PUT') {
      const f = this.findEvent(path);
      if (!f) return this.send(res, 409);
      if (f.cal.readOnly) return this.send(res, 403);
      const ifMatch = req.headers['if-match'];
      const ifNone = req.headers['if-none-match'];
      if (ifNone === '*' && f.ev) return this.send(res, 412);
      if (ifMatch !== undefined && (!f.ev || f.ev.etag !== ifMatch)) return this.send(res, 412);
      const existed = Boolean(f.ev);
      const seq = ++this.seq;
      const e = { etag: `"t${seq}"`, ics: body, seq };
      f.cal.events.set(path, e);
      f.cal.tombstones.delete(path);
      return this.send(res, existed ? 204 : 201, '', this.opts.etagOnPut ? { etag: e.etag } : {});
    }

    if (method === 'DELETE') {
      const f = this.findEvent(path);
      if (!f?.ev) return this.send(res, 404);
      if (f.cal.readOnly) return this.send(res, 403);
      const ifMatch = req.headers['if-match'];
      if (ifMatch !== undefined && f.ev.etag !== ifMatch) return this.send(res, 412);
      this.deleteEvent(path);
      return this.send(res, 204);
    }
    return this.send(res, 405);
  }
}
