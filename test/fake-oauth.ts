// 테스트 도우미: 이 컴퓨터 안(127.0.0.1의 빈 포트)에서 도는 가짜 OAuth 서버. node:http만 쓴다.
// 인가 주소(GET /authorize → redirect_uri로 302), 코드 교환 · 갱신(POST /token), 폐기(POST /revoke)를 흉내 낸다.
// PKCE(S256)를 실제로 검사하고, 코드는 한 번만 바꿔 준다. 값은 모두 지어낸 것이다.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHash, randomBytes } from 'node:crypto';

interface Issued {
  challenge: string;
  method: string;
  redirectUri: string;
  scope: string;
  clientId: string;
  used: boolean;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export class FakeOAuthServer {
  clientId: string;
  clientSecret: string;
  /** 로그인한 계정의 주소(id_token에 넣는다). null이면 id_token을 주지 않는다. */
  email: string | null;
  /** 접근 토큰 수명(초). */
  expiresIn = 3600;
  /** 갱신 토큰 길이(지정하면 그 길이로 만든다 — 보관소 한도 시험). */
  refreshTokenLength: number | null = null;
  /** 갱신 때 새 갱신 토큰을 줄지(회전). */
  rotateRefresh = false;
  codes = new Map<string, Issued>();
  refreshTokens = new Set<string>();
  accessTokens = new Set<string>();
  /** 마지막으로 내준 접근 토큰. */
  lastAccess: string | null = null;
  lastRefresh: string | null = null;
  revoked: string[] = [];
  authorizeParams: URLSearchParams[] = [];
  /** 받은 요청 본문(시험이 code_verifier 등을 볼 수 있게). */
  tokenRequests: URLSearchParams[] = [];
  counts = { authorize: 0, exchange: 0, refresh: 0, revoke: 0 };
  /** 다음 토큰 요청 몇 개에 이 상태로 답한다(예: 503). */
  failNext: { status: number; times: number } | null = null;
  /** 갱신 응답을 늦춘다(ms) — 동시 요청 시험. */
  refreshDelayMs = 0;
  /** 있으면 갱신 응답을 다 만든 뒤(토큰을 이미 내준 뒤) 이것이 풀릴 때까지 보내지 않는다 — 다른 프로세스의 로그아웃과 겹치는 시험. */
  refreshGate: Promise<void> | null = null;
  /** 코드 교환 응답을 늦춘다(ms) — 교환 중 로그아웃 · 새 로그인 시험. */
  exchangeDelayMs = 0;
  /** 폐기 요청 응답을 늦춘다(ms) — 로그아웃의 폐기 요청 중 새 로그인 시험. */
  revokeDelayMs = 0;
  /** id_token의 email_verified: true(기본) · false · 'true'(문자열) · 'omit'(빼기). */
  emailVerified: boolean | 'true' | 'omit' = true;
  /** 코드 교환 응답에서 id_token을 뺀다. */
  omitIdToken = false;
  /** 코드 교환 응답의 scope에서 이 범위들을 뺀다(동의 화면에서 일부 권한을 풀었을 때 흉내). */
  dropScopes: string[] = [];
  /** 코드 교환 응답에서 scope를 아예 뺀다(RFC 6749 5.1: 요청과 같으면 생략할 수 있다). */
  omitScope = false;
  /** 내준 갱신 · 접근 토큰 전부(시험이 "어디에도 남지 않는다"를 볼 수 있게). */
  issuedRefresh: string[] = [];
  issuedAccess: string[] = [];
  private server: Server | null = null;
  port = 0;

  constructor(o: { clientId: string; clientSecret: string; email: string | null }) {
    this.clientId = o.clientId;
    this.clientSecret = o.clientSecret;
    this.email = o.email;
  }

  get base(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  endpoints() {
    return { authorize: `${this.base}/authorize`, token: `${this.base}/token`, revoke: `${this.base}/revoke` };
  }

  async start(): Promise<number> {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        void this.handle(req.method ?? 'GET', req.url ?? '/', Buffer.concat(chunks).toString('utf8'), req.headers['content-type'] ?? '').then(
          (r) => {
            res.writeHead(r.status, r.headers);
            res.end(r.body);
          },
          (e) => {
            res.writeHead(500);
            res.end(String(e));
          },
        );
      });
    });
    await new Promise<void>((r) => this.server!.listen(0, '127.0.0.1', r));
    this.port = (this.server.address() as AddressInfo).port;
    return this.port;
  }

  async stop(): Promise<void> {
    const s = this.server;
    this.server = null;
    if (!s) return;
    s.closeAllConnections();
    await new Promise<void>((r) => s.close(() => r()));
  }

  /** 서버 쪽에서 접근 토큰을 모두 무효로(만료 흉내). */
  expireAccess(): void {
    this.accessTokens.clear();
  }

  /** 사용자가 앱 접근을 취소한 것처럼 갱신 토큰을 모두 무효로. */
  revokeAll(): void {
    this.refreshTokens.clear();
    this.accessTokens.clear();
  }

  /** 브라우저 흉내: 인가 주소를 열면 돌아갈 주소(코드 · state가 붙은 redirect_uri)를 돌려준다. */
  async authorize(authUrl: string, o: { challenge?: string } = {}): Promise<string> {
    const u = new URL(authUrl);
    if (o.challenge) u.searchParams.set('code_challenge', o.challenge);
    const res = await fetch(u, { redirect: 'manual' });
    const loc = res.headers.get('location');
    if (res.status !== 302 || !loc) throw new Error(`가짜 인가 실패: ${res.status} ${await res.text()}`);
    return loc;
  }

  private json(status: number, body: unknown) {
    return { status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
  }

  private issueAccess(scope: string, withId: boolean) {
    const access = `fake-at-${randomBytes(12).toString('hex')}`;
    this.accessTokens.add(access);
    this.issuedAccess.push(access);
    this.lastAccess = access;
    const out: Record<string, unknown> = { access_token: access, token_type: 'Bearer', expires_in: this.expiresIn, scope };
    if (withId) {
      if (this.omitScope) delete out.scope;
      else if (this.dropScopes.length) out.scope = scope.split(' ').filter((s) => s && !this.dropScopes.includes(s)).join(' ');
    }
    if (withId && this.email && !this.omitIdToken) {
      const head = b64url(JSON.stringify({ alg: 'none', typ: 'JWT' }));
      const claims: Record<string, unknown> = { iss: this.base, aud: this.clientId, email: this.email, email_verified: true, sub: '1234567890' };
      if (this.emailVerified === 'omit') delete claims.email_verified;
      else claims.email_verified = this.emailVerified;
      const body = b64url(JSON.stringify(claims));
      out.id_token = `${head}.${body}.fakesig`;
    }
    return out;
  }

  private newRefresh(): string {
    const len = this.refreshTokenLength;
    const t = len ? `1//fake-rt-${'x'.repeat(Math.max(0, len - 11))}`.slice(0, len) : `1//fake-rt-${randomBytes(16).toString('hex')}`;
    this.refreshTokens.add(t);
    this.issuedRefresh.push(t);
    this.lastRefresh = t;
    return t;
  }

  private async handle(method: string, rawUrl: string, body: string, _type: string) {
    const url = new URL(rawUrl, this.base);
    if (method === 'GET' && url.pathname === '/authorize') {
      this.counts.authorize++;
      const p = url.searchParams;
      this.authorizeParams.push(p);
      if (p.get('client_id') !== this.clientId) return this.json(400, { error: 'invalid_client' });
      if (p.get('response_type') !== 'code') return this.json(400, { error: 'unsupported_response_type' });
      const redirect = p.get('redirect_uri') ?? '';
      if (!/^http:\/\/127\.0\.0\.1:\d+(\/.*)?$/.test(redirect)) return this.json(400, { error: 'redirect_uri_mismatch' });
      const code = `4/fake-code-${randomBytes(10).toString('hex')}`;
      this.codes.set(code, { challenge: p.get('code_challenge') ?? '', method: p.get('code_challenge_method') ?? '', redirectUri: redirect, scope: p.get('scope') ?? '', clientId: p.get('client_id') ?? '', used: false });
      const back = new URL(redirect);
      back.searchParams.set('code', code);
      back.searchParams.set('state', p.get('state') ?? '');
      back.searchParams.set('scope', p.get('scope') ?? '');
      return { status: 302, headers: { location: back.href }, body: '' };
    }
    if (method === 'POST' && url.pathname === '/token') {
      const p = new URLSearchParams(body);
      this.tokenRequests.push(p);
      if (this.failNext && this.failNext.times > 0) {
        this.failNext.times--;
        return { status: this.failNext.status, headers: { 'content-type': 'text/plain' }, body: 'busy' };
      }
      if (p.get('client_id') !== this.clientId || p.get('client_secret') !== this.clientSecret) return this.json(401, { error: 'invalid_client', error_description: `The OAuth client was not found (${p.get('client_secret')} ${p.get('code') ?? p.get('refresh_token')}).` });
      const grant = p.get('grant_type');
      if (grant === 'authorization_code') {
        this.counts.exchange++;
        if (this.exchangeDelayMs) await new Promise((r) => setTimeout(r, this.exchangeDelayMs));
        const c = this.codes.get(p.get('code') ?? '');
        if (!c || c.used) return this.json(400, { error: 'invalid_grant', error_description: `Malformed auth code ${p.get('code')} (secret ${p.get('client_secret')}).` });
        c.used = true;
        if (c.redirectUri !== p.get('redirect_uri')) return this.json(400, { error: 'redirect_uri_mismatch' });
        const verifier = p.get('code_verifier') ?? '';
        const ok = c.method === 'S256' && b64url(createHash('sha256').update(verifier).digest()) === c.challenge;
        if (!ok) return this.json(400, { error: 'invalid_grant', error_description: `Invalid code verifier ${p.get('code_verifier')} for ${p.get('code')}.` });
        return this.json(200, { ...this.issueAccess(c.scope, true), refresh_token: this.newRefresh() });
      }
      if (grant === 'refresh_token') {
        this.counts.refresh++;
        if (this.refreshDelayMs) await new Promise((r) => setTimeout(r, this.refreshDelayMs));
        const rt = p.get('refresh_token') ?? '';
        if (!this.refreshTokens.has(rt)) return this.json(400, { error: 'invalid_grant', error_description: `Token ${rt} has been expired or revoked (secret ${p.get('client_secret')}).` });
        const out: Record<string, unknown> = this.issueAccess('', false);
        if (this.rotateRefresh) {
          this.refreshTokens.delete(rt);
          out.refresh_token = this.newRefresh();
        }
        if (this.refreshGate) await this.refreshGate;
        return this.json(200, out);
      }
      return this.json(400, { error: 'unsupported_grant_type' });
    }
    if (method === 'POST' && url.pathname === '/revoke') {
      this.counts.revoke++;
      if (this.revokeDelayMs) await new Promise((r) => setTimeout(r, this.revokeDelayMs));
      const t = new URLSearchParams(body).get('token') ?? '';
      this.revoked.push(t);
      const known = this.refreshTokens.delete(t) || this.accessTokens.delete(t);
      if (known) this.accessTokens.clear();
      return known ? { status: 200, headers: {}, body: '' } : this.json(400, { error: 'invalid_token' });
    }
    return { status: 404, headers: {}, body: 'not found' };
  }
}
