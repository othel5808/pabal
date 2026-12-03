// OAuth 로그인(5b단계): 로그인 방식이 OAuth인 연결 계정이 공급자(지금은 Google)에 로그인하고, 그 토큰으로 CalDAV · IMAP · SMTP에 붙는다.
// Node 내장 fetch · node:crypto · node:http만 쓴다(패키지 없음). 출처: docs/research/connect-calendar-mail.md 1.1 · 1.3.
//
// 흐름(권한 부여 코드 + PKCE S256 + state):
//  1) 시작: state · code_verifier를 만들고, 127.0.0.1의 빈 포트에 이 로그인 하나만 받는 수신기(루프백)를 연다. 로그인 주소를 돌려준다.
//     범위는 그 계정이 켠 기능에 맞춰 처음에 한 번에 요청한다(설치형 앱은 범위를 나중에 더 받지 못한다 — 조사 문서 1.1).
//  2) 돌아옴: ① 같은 컴퓨터의 브라우저면 루프백 수신기가 받는다. ② 다른 컴퓨터의 브라우저면 "연결할 수 없음"이 뜨므로,
//     그 주소창의 주소 전체(또는 코드만)를 Iris에 붙여 넣는다(pasteLogin). 두 길 모두 같은 검증(state · 한 번만 · 제한 시간)을 거친다.
//  3) 교환: 코드 → 토큰. 갱신 토큰은 보관소(키체인)에 연결 ID로, 접근 토큰은 이 프로세스의 메모리에만 둔다(어디에도 저장하지 않는다).
//     로그인한 계정의 주소(id_token의 email)가 연결 계정의 아이디와 다르면 확인을 받는다(confirm). 받아들이면(또는 아이디가 비어 있으면) 아이디를 그 주소로 맞춘다.
// 진행 중인 로그인(주소 · state · PKCE 값 · 확인 전의 토큰)은 이 프로세스의 메모리(logins)에만 있다. DB · 이벤트 · 오류 글 · 돌려주는 값에
// 코드 · 토큰 · client secret · code_verifier를 넣지 않는다(돌려주는 로그인 주소에는 state와 code_challenge가 들어간다 — 공개해도 되는 값이다).
//
// 토큰(oauthTokens): 접근 토큰은 만료 60초 전부터 미리 갱신한다. 서버가 401(또는 XOAUTH2 거절)을 주면 renew(낡은 토큰)로 한 번만 갱신한다.
// 같은 계정의 갱신은 동시에 여러 요청이 일으켜도 한 번만 간다(프로세스 안: inflight, 프로세스 사이: DB의 갱신 자리 + 로컬 소켓으로 결과 건네기). 갱신이 거절되면(invalid_grant — 폐기 · 만료) 로그인 실패(auth)로,
// 공급자에 닿지 못하거나 5xx · 429면 일시적(transient)으로 가른다 → 동기화의 기존 처리(calendar.ts · mail.ts onFailure)가 상태 · 확인함을 맡는다.
import { createServer, type Server } from 'node:http';
import { createServer as createNetServer, connect as connectNet, type AddressInfo, type Server as NetServer, type Socket } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import type { Db, Row } from '../core/db.ts';
import { IrisError, now, parseJson } from '../core/util.ts';
import { emit } from '../core/events.ts';
import { CalendarError, type CalendarErrorKind } from './adapter.ts';
import { MAX_SECRET_BYTES, checkSecret, type SecretStore } from './secrets.ts';
// accounts.ts도 이 모듈을 가져온다(돌아가는 가져오기). 서로 함수 안에서만 쓰므로 괜찮다 — 모듈 맨 위에서 상대의 값을 쓰지 않는다.
import { prepareSigninConnection, type PresetName } from './accounts.ts';

export type OAuthProvider = 'google';
export const OAUTH_PROVIDERS: readonly OAuthProvider[] = ['google'];

interface Endpoints {
  authorize: string;
  token: string;
  revoke: string;
}

/**
 * 요청하는 범위. 계획(2.2)은 REST가 아니라 표준 규약(CalDAV · IMAP · SMTP)으로 붙으므로, 조사 문서 1.4의 REST 범위(calendar.events.* · gmail.*)가 아니라
 * 그 규약들의 출처 페이지가 요구하는 범위를 쓴다:
 *  - calendar: Google CalDAV 안내(https://developers.google.com/workspace/calendar/caldav/v2/guide — 조사 문서 1.2 "참고: Google CalDAV"의 출처).
 *  - mail: Gmail IMAP · SMTP 안내(https://developers.google.com/workspace/gmail/imap/imap-smtp — 조사 문서 1.3 "참고: Gmail IMAP · SMTP"의 출처).
 *    nodemailer(10.6.3)의 XOAuth2 타입 정의도 Gmail 범위의 기본값을 'https://mail.google.com/'으로 적는다.
 *  - openid · email: 로그인한 계정의 주소(id_token)를 받아 연결 계정의 아이디와 맞춰 보려고. OpenID Connect 표준 범위.
 * 주의: 이 단계의 작업 환경에서는 위 출처 페이지를 열지 못했다(웹 읽기가 막힘). 값은 그 페이지들의 내용에 대한 기억이다 — 사용자가 처음 로그인할 때
 * Google 동의 화면에 나오는 권한으로 확인한다(README "Google 로그인(OAuth) 준비" 참고). 바꿔야 하면 이 표 하나만 고치면 된다.
 */
export const GOOGLE_SCOPES = {
  identity: ['openid', 'email'],
  calendar: 'https://www.googleapis.com/auth/calendar',
  mail: 'https://mail.google.com/',
} as const;

export interface ScopeInfo {
  scope: string;
  why: string;
}

/** 쓰는 기능(연결 계정의 calendar · mail). */
export interface LoginFeatures {
  calendar: boolean;
  mail: boolean;
}

export interface ProviderInfo {
  label: string;
  /** 로그인 · 토큰 · 폐기 주소. */
  endpoints: Endpoints;
  /** 기능별 범위와 까닭. identity는 늘 요청한다. */
  scopes: { identity: ScopeInfo[]; calendar: ScopeInfo; mail: ScopeInfo };
  /** 로그인 결과(id_token의 클레임)에서 주소와 그 주소가 확인된 것인지를 읽는 법. */
  identity: (claims: Row) => { email: string | null; verified: boolean };
  /** 이 공급자로 로그인하는 연결 계정의 미리 설정. */
  presets: string[];
  /** 로그인 한 번으로 새로 만드는 계정의 미리 설정. */
  signinPreset: string;
  /** 클라이언트 준비 절차(짧게). 자세한 것은 README. 출처: 조사 문서 1.5. */
  steps: string[];
}

/**
 * 공급자 표: 공급자 하나의 정보를 한 항목에 둔다(계획 3.4). 공급자를 더하려면 OAuthProvider에 이름을 더하고 여기에 항목 하나를 넣는다.
 * 지금은 Google 하나다 — Microsoft 항목은 Graph 어댑터와 함께(계획 단계 10) 값을 확인한 뒤 넣는다.
 */
export const PROVIDERS: Record<OAuthProvider, ProviderInfo> = {
  google: {
    label: 'Google',
    /** 출처: https://developers.google.com/identity/protocols/oauth2/native-app (조사 문서 1.1 "엔드포인트"). */
    endpoints: {
      authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
      token: 'https://oauth2.googleapis.com/token',
      revoke: 'https://oauth2.googleapis.com/revoke',
    },
    scopes: {
      identity: [
        { scope: 'openid', why: '로그인한 계정을 확인하려고 — 다른 계정으로 잘못 로그인하는 일을 막습니다.' },
        { scope: 'email', why: '로그인한 계정의 메일 주소를 받아 이 연결 계정의 아이디와 맞춰 보려고.' },
      ],
      calendar: { scope: GOOGLE_SCOPES.calendar, why: '캘린더(CalDAV) 읽기 · 쓰기 — Google 캘린더의 CalDAV는 OAuth로만 됩니다. 에이전트의 쓰기는 연결 계정의 쓰기 권한(자동 · 승인 · 안 함)을 따릅니다.' },
      mail: { scope: GOOGLE_SCOPES.mail, why: '메일 읽기(IMAP) · 보내기(SMTP)를 XOAUTH2로 — Gmail의 IMAP · SMTP는 이 범위만 받습니다(메일 전체 권한). 보내기는 Iris 안에서 늘 승인을 거칩니다.' },
    },
    // OpenID Connect 표준 클레임 email · email_verified(불리언, 문자열 "true"로 오는 경우도 받는다). 조사 문서에는 없다(계획 7.2 — 미확인).
    identity: (claims) => ({
      email: typeof claims.email === 'string' && claims.email.includes('@') ? claims.email.trim().toLowerCase() : null,
      verified: claims.email_verified === true || claims.email_verified === 'true',
    }),
    presets: ['gmail'],
    signinPreset: 'gmail',
    steps: [
      'Google Cloud 콘솔에서 프로젝트를 하나 만듭니다. 혼자 쓰면 사용자 유형(Audience)을 Personal로 고릅니다(심사 없음, 7일 만료 없음, 한 번 정하면 못 바꿈).',
      'API 라이브러리에서 Google Calendar API(캘린더)와 Gmail API(메일)를 사용 설정합니다.',
      'Google Auth Platform → Branding에서 앱 이름 · 지원 이메일 · Audience · 연락처를 넣습니다. External(테스트)을 골랐다면 Audience → Test users에 자기 계정을 넣습니다(이때는 7일마다 다시 로그인).',
      'Clients → Create Client → 애플리케이션 유형 "Desktop app"(데스크톱 앱)으로 만듭니다.',
      '만들어진 클라이언트 ID와 클라이언트 secret을 Iris에 넣습니다(secret은 가려서 입력, 키체인에만 저장).',
    ],
  },
};

export function providerLabel(p: OAuthProvider): string {
  return PROVIDERS[p].label;
}

/** 연결 계정 → OAuth 공급자(미리 설정으로 정한다). 모르는 곳이면 null. */
export function providerOf(conn: Row): OAuthProvider | null {
  for (const p of OAUTH_PROVIDERS) if (PROVIDERS[p].presets.includes(String(conn.preset))) return p;
  return null;
}

// ───────────────────────── 엔드포인트(시험에서 바꿔 끼움) ─────────────────────────

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const testEndpoints = new Map<OAuthProvider, Endpoints>();

/** 시험(IRIS_TEST=1)에서만: 공급자의 주소를 이 컴퓨터 안의 가짜 서버로 바꾼다. null이면 되돌린다. */
export function setOAuthEndpointsForTest(p: OAuthProvider, e: Endpoints | null): void {
  if (process.env.IRIS_TEST !== '1') throw new IrisError('test_only', '시험(IRIS_TEST=1)에서만 OAuth 주소를 바꿀 수 있습니다.');
  if (e) testEndpoints.set(p, e);
  else testEndpoints.delete(p);
}

/** 그 공급자의 로그인 · 토큰 · 폐기 주소. 시험(IRIS_TEST=1)에서는 이 컴퓨터 안의 가짜 서버만. */
function endpointsOf(p: OAuthProvider): Endpoints {
  if (process.env.IRIS_TEST !== '1') return PROVIDERS[p].endpoints;
  const base = process.env.IRIS_TEST_OAUTH_BASE;
  const e = testEndpoints.get(p) ?? (base ? { authorize: `${base}/authorize`, token: `${base}/token`, revoke: `${base}/revoke` } : null);
  if (!e || ![e.authorize, e.token, e.revoke].every((u) => LOOPBACK_HOSTS.has(new URL(u).hostname))) {
    throw new CalendarError('other', '시험(IRIS_TEST=1) 중에는 이 컴퓨터 밖의 OAuth 서버에 접속하지 않습니다.');
  }
  return e;
}

// ───────────────────────── 클라이언트 설정 ─────────────────────────

const CLIENTS_KEY = 'oauth_clients';
const clientSecretKey = (p: OAuthProvider) => `oauth_client_${p}`;

function checkProvider(p: unknown): OAuthProvider {
  if (!OAUTH_PROVIDERS.includes(p as OAuthProvider)) throw new IrisError('bad_provider', `OAuth 공급자는 ${OAUTH_PROVIDERS.join(' | ')} 중 하나입니다: ${String(p)}`);
  return p as OAuthProvider;
}

function readClients(db: Db): Record<string, { client_id?: string }> {
  return parseJson(db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', CLIENTS_KEY)?.value, {});
}

function writeClients(db: Db, v: Record<string, { client_id?: string }>): void {
  db.run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', CLIENTS_KEY, JSON.stringify(v));
}

/** 클라이언트 설정 보기: ID와 secret이 있는지만(secret 값은 돌려주지 않는다). */
export function getOAuthClient(db: Db, store: SecretStore, provider: OAuthProvider): Row {
  const p = checkProvider(provider);
  return { provider: p, label: PROVIDERS[p].label, client_id: readClients(db)[p]?.client_id ?? null, has_secret: store.has(clientSecretKey(p)), steps: PROVIDERS[p].steps };
}

export function listOAuthClients(db: Db, store: SecretStore): Row[] {
  return OAUTH_PROVIDERS.map((p) => getOAuthClient(db, store, p));
}

function cleanClientId(raw: unknown): string {
  const v = typeof raw === 'string' ? raw.trim() : '';
  if (!v || v.length > 300 || !/^[\x21-\x7e]+$/.test(v)) throw new IrisError('bad_oauth_client', '클라이언트 ID는 공백 없는 영문 · 숫자 · 기호(300자까지)입니다. Google Cloud 콘솔의 Clients에서 복사해 넣으세요.');
  return v;
}

/** 클라이언트 ID(설정)와 secret(보관소)을 넣는다. secret을 주지 않으면 있던 것을 그대로 둔다. */
export function setOAuthClient(db: Db, store: SecretStore, provider: OAuthProvider, input: { client_id?: unknown; client_secret?: unknown }, actor: string): Row {
  const p = checkProvider(provider);
  const all = readClients(db);
  const id = input.client_id === undefined ? all[p]?.client_id : cleanClientId(input.client_id);
  if (!id) throw new IrisError('bad_oauth_client', '클라이언트 ID를 주세요.');
  const secret = input.client_secret === undefined || input.client_secret === null || input.client_secret === '' ? null : checkSecret(input.client_secret);
  if (secret) store.set(clientSecretKey(p), secret);
  writeClients(db, { ...all, [p]: { client_id: id } });
  forgetAllTokens(db);
  emit(db, { type: 'connect.oauth_client_set', actor, message: `OAuth 클라이언트 설정: ${PROVIDERS[p].label}${secret ? ' (secret 넣음)' : ''}`, data: { provider: p } });
  return getOAuthClient(db, store, p);
}

export function clearOAuthClient(db: Db, store: SecretStore, provider: OAuthProvider, actor: string): Row {
  const p = checkProvider(provider);
  const all = readClients(db);
  delete all[p];
  writeClients(db, all);
  store.delete(clientSecretKey(p));
  forgetAllTokens(db);
  emit(db, { type: 'connect.oauth_client_cleared', actor, message: `OAuth 클라이언트 설정 지움: ${PROVIDERS[p].label}`, data: { provider: p } });
  return getOAuthClient(db, store, p);
}

function clientOf(db: Db, store: SecretStore, p: OAuthProvider): { id: string; secret: string | null } | null {
  const id = readClients(db)[p]?.client_id;
  if (!id) return null;
  return { id, secret: store.get(clientSecretKey(p)) };
}

const noClient = (p: OAuthProvider) => `OAuth 클라이언트가 설정되지 않았습니다(클라이언트 ID · secret): iris connect oauth-client ${p} 또는 연결 계정 화면의 "${PROVIDERS[p].label} OAuth 클라이언트".`;

// ───────────────────────── 범위 ─────────────────────────

/** 고른 기능에 맞춘 범위(처음에 한 번에 요청한다 — 설치형 앱은 범위를 나중에 더 받지 못한다). */
function scopesFor(p: OAuthProvider, f: LoginFeatures): ScopeInfo[] {
  const s = PROVIDERS[p].scopes;
  return [...s.identity, ...(f.calendar ? [s.calendar] : []), ...(f.mail ? [s.mail] : [])];
}

/** 이 계정이 켠 기능에 맞춘 범위(처음에 한 번에 요청한다). */
export function oauthScopes(conn: Row): ScopeInfo[] {
  return scopesFor(providerOf(conn) ?? 'google', { calendar: Boolean(conn.calendar), mail: Boolean(conn.mail) });
}

const FEATURE_KO: Record<keyof LoginFeatures, string> = { calendar: '캘린더', mail: '메일' };

/**
 * 토큰 응답의 scope(실제로 받은 범위)에 고른 기능의 범위가 빠졌는지. 빠진 기능 이름들(없으면 빈 배열).
 * scope가 응답에 없으면 요청한 대로 받은 것으로 본다(RFC 6749 5.1 — 계획 6절 14). openid · email은 공급자가 다른 이름으로 돌려줄 수 있어 보지 않는다.
 */
function missingFeatures(p: OAuthProvider, f: LoginFeatures, granted: string | null): (keyof LoginFeatures)[] {
  if (granted === null) return [];
  const got = new Set(granted.split(/\s+/).filter(Boolean));
  const s = PROVIDERS[p].scopes;
  return (['calendar', 'mail'] as const).filter((k) => f[k] && !got.has(s[k].scope));
}

// ───────────────────────── 공급자에 보내는 요청 ─────────────────────────

const TIMEOUT_MS = 30_000;

interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token: string | null;
  id_token: string | null;
  /** 실제로 받은 범위(공백으로 나눔). 응답에 없으면 null. */
  scope: string | null;
}

/** 토큰 주소가 돌려주는 오류 코드 중 오류 글에 그대로 보여도 되는 것(정해진 낱말). */
const KNOWN_TOKEN_ERRORS = new Set(['invalid_request', 'invalid_client', 'invalid_grant', 'unauthorized_client', 'unsupported_grant_type', 'invalid_scope', 'redirect_uri_mismatch', 'access_denied', 'org_internal', 'admin_policy_enforced']);
const TOKEN_ERROR_KO: Record<string, string> = {
  invalid_client: '클라이언트 ID 또는 secret이 맞지 않습니다',
  invalid_grant: '코드 · 토큰이 맞지 않거나 이미 쓰였거나 폐기 · 만료됐습니다',
  redirect_uri_mismatch: '돌아오는 주소가 맞지 않습니다 — 클라이언트 유형이 "Desktop app"인지 확인하세요',
  unauthorized_client: '이 클라이언트로는 할 수 없는 요청입니다',
};

/** 공급자의 토큰 주소에 폼을 보낸다. 오류 글에 보낸 값(코드 · 토큰 · secret)을 넣지 않는다. */
async function tokenRequest(p: OAuthProvider, form: Record<string, string>): Promise<TokenResponse> {
  const ep = endpointsOf(p);
  let res: Response;
  try {
    res = await fetch(ep.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams(form).toString(), signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    const name = (e as Error)?.name;
    const code = (e as { cause?: { code?: string } })?.cause?.code;
    throw new CalendarError('transient', `${PROVIDERS[p].label} 로그인 서버에 닿지 못했습니다(${name === 'TimeoutError' || name === 'AbortError' ? '시간 초과' : code ?? 'fetch failed'}).`);
  }
  const text = await res.text().catch(() => '');
  const body = parseJson<Row>(text, {});
  if (res.status >= 500 || res.status === 429 || res.status === 408) throw new CalendarError('transient', `${PROVIDERS[p].label} 로그인 서버가 잠시 응답하지 못했습니다(HTTP ${res.status}).`);
  if (!res.ok) {
    // error_description · error_uri는 옮기지 않는다: 공급자가 보낸 값(코드 · 토큰 · secret)을 되돌려 줄 수 있어 오류 글 → API 응답 · 동기화 오류 · 확인함으로 샌다.
    // error도 정해진 낱말(RFC 6749 5.2 · Google이 쓰는 것)일 때만 보이고, 아니면 HTTP 상태만 보인다.
    const err = typeof body.error === 'string' && KNOWN_TOKEN_ERRORS.has(body.error) ? body.error : `HTTP ${res.status}`;
    const e = new CalendarError(err === 'invalid_grant' ? 'auth' : 'other', `${PROVIDERS[p].label}가 거절했습니다(${err}${TOKEN_ERROR_KO[err] ? ` — ${TOKEN_ERROR_KO[err]}` : ''}).`);
    (e as CalendarError & { oauthError?: string }).oauthError = err;
    throw e;
  }
  if (typeof body.access_token !== 'string' || !body.access_token) throw new CalendarError('other', `${PROVIDERS[p].label}의 응답에 접근 토큰이 없습니다.`);
  const exp = Number(body.expires_in);
  return {
    access_token: body.access_token,
    expires_in: Number.isFinite(exp) && exp > 0 ? exp : 3600,
    refresh_token: typeof body.refresh_token === 'string' && body.refresh_token ? body.refresh_token : null,
    id_token: typeof body.id_token === 'string' ? body.id_token : null,
    scope: typeof body.scope === 'string' ? body.scope : null,
  };
}

/** 토큰 폐기 요청. 됐으면 true. 실패해도 던지지 않고 까닭을 돌려준다. */
async function revokeToken(p: OAuthProvider, token: string): Promise<{ ok: boolean; message: string }> {
  try {
    const ep = endpointsOf(p);
    const res = await fetch(ep.revoke, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }).toString(), signal: AbortSignal.timeout(TIMEOUT_MS) });
    await res.text().catch(() => '');
    if (res.ok) return { ok: true, message: `${PROVIDERS[p].label}에 토큰 폐기를 요청했고 받아들여졌습니다.` };
    return { ok: false, message: `${PROVIDERS[p].label}가 폐기 요청을 받지 않았습니다(HTTP ${res.status} — 이미 폐기됐거나 만료된 토큰일 수 있습니다).` };
  } catch (e) {
    if (e instanceof CalendarError) return { ok: false, message: e.message };
    return { ok: false, message: `${PROVIDERS[p].label}에 닿지 못해 폐기를 요청하지 못했습니다. Google 계정의 보안 설정(타사 앱 접근)에서 직접 지울 수 있습니다.` };
  }
}

/**
 * id_token(JWT)의 클레임. 토큰 주소에서 TLS로 직접 받은 것이라 서명은 따로 검사하지 않는다. 없거나 읽지 못하면 null.
 * 주소와 그 주소가 확인된 것인지는 공급자 표의 identity로 읽는다.
 */
function claimsOf(idToken: string | null): Row | null {
  if (!idToken) return null;
  const part = idToken.split('.')[1];
  if (!part) return null;
  const claims = parseJson<Row | null>(Buffer.from(part, 'base64url').toString('utf8'), null);
  return claims && typeof claims === 'object' && !Array.isArray(claims) ? claims : null;
}

/** 보관소에 넣을 수 있는 갱신 토큰인지. 못 넣으면 까닭(값은 넣지 않는다). */
function refreshProblem(t: string): string | null {
  if (t.length > MAX_SECRET_BYTES) return `받은 갱신 토큰이 보관소 한도(${MAX_SECRET_BYTES}자)보다 깁니다(${t.length}자). 잘라 넣으면 쓸 수 없으므로 저장하지 않았습니다. 이 문제를 알려 주세요.`;
  if (!/^[\x21-\x7e]+$/.test(t)) return '받은 갱신 토큰에 보관소가 받지 않는 글자가 있어 저장하지 않았습니다.';
  return null;
}

// ───────────────────────── 접근 토큰(메모리) ─────────────────────────

/** 만료 이만큼 전부터는 미리 갱신한다. */
const MARGIN_MS = 60_000;
/** 접근 토큰(이 프로세스의 메모리). gen: 받았을 때의 세대 — 세대가 바뀌면(다른 프로세스의 로그아웃 포함) 쓰지 않는다. */
const cache = new Map<string, { token: string; expiresAt: number; gen: string }>();
const inflight = new Map<string, Promise<string>>();

/** 접근 토큰 공급: 어댑터(CalDAV · IMAP · SMTP)가 쓴다. */
export interface TokenSource {
  /** 쓸 수 있는 접근 토큰(만료가 가까우면 갱신한다). */
  get(): Promise<string>;
  /** 서버가 이 토큰을 받지 않았다 → 갱신한다(다른 요청이 이미 갱신했으면 그것을 준다). */
  renew(stale: string): Promise<string>;
}

/**
 * 계정별 세대. 로그아웃 · 새 로그인 저장 · 로그인 방식 바꿈 · 클라이언트 바꿈 때 올린다. DB(meta)에 둔다 — 서버 · CLI처럼 서로 다른
 * Iris 프로세스가 같은 DB를 보므로, 한 프로세스의 로그아웃을 다른 프로세스의 갱신 · 메모리의 접근 토큰이 알아챈다.
 * 갱신 요청은 보낼 때의 세대를 쥐고, 답을 받았을 때 세대가 바뀌었으면 그 답(회전된 갱신 토큰 · 접근 토큰)을 쓰지도 저장하지도 않는다.
 * 메모리의 접근 토큰도 받았을 때의 세대와 지금 세대가 다르면 버린다.
 *
 * 프로세스 사이의 순서는 DB의 쓰기 잠금(db.tx = BEGIN IMMEDIATE — 같은 DB 파일을 여는 모든 프로세스가 함께 쓰는 잠금)으로 맞춘다.
 * 세대와 보관소를 함께 읽거나 바꾸는 네 곳은 모두 이 잠금 안에서만 한다(보관소는 DB 밖이라 잠금이 없으므로 이 잠금이 그 자리를 맡는다):
 *  ① 로그아웃 · 로그인 방식 바꿈 · 계정 지움: 세대 올림 + 보관소 지움
 *  ② 갱신 시작: 세대 + 갱신 토큰 읽기 — ①의 한가운데(세대는 새것, 갱신 토큰은 아직 예전 것)를 읽지 못한다
 *  ③ 갱신 끝: 세대 · 보관소 확인 + 회전된 갱신 토큰 넣기 + 접근 토큰 받아들임
 *  ④ 로그인 저장: 로그인을 시작할 때의 세대와 같은지 확인 + 갱신 토큰 넣기 + 세대 올림 — 다른 프로세스의 로그아웃 뒤에 끝난 교환은 저장하지 않는다
 */
const GEN_ALL = 'oauth_gen:*';
const genKey = (connId: string) => `oauth_gen:${connId}`;

function genOf(db: Db, connId: string): string {
  const rows = db.all<{ key: string; value: string }>('SELECT key, value FROM meta WHERE key IN (?, ?)', GEN_ALL, genKey(connId));
  const v = (k: string) => rows.find((r) => r.key === k)?.value ?? '0';
  return `${v(GEN_ALL)}.${v(genKey(connId))}`;
}

/** 전체 세대(클라이언트 바꿈 때 올라간다)만. */
function genAllOf(db: Db): string {
  return db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', GEN_ALL)?.value ?? '0';
}

function bumpGen(db: Db, key: string): void {
  db.run(`INSERT INTO meta (key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT)`, key);
}

function forgetTokens(db: Db, connId: string): void {
  bumpGen(db, genKey(connId));
  cache.delete(connId);
  inflight.delete(connId);
}

function forgetAllTokens(db: Db): void {
  bumpGen(db, GEN_ALL);
  cache.clear();
  inflight.clear();
}

/** 메모리의 접근 토큰 중 아직 쓸 수 있는 것(만료 전이고 세대가 같다). */
function freshToken(db: Db, connId: string): string | null {
  const c = cache.get(connId);
  if (!c || c.expiresAt - MARGIN_MS <= Date.now()) return null;
  if (c.gen !== genOf(db, connId)) {
    cache.delete(connId);
    return null;
  }
  return c.token;
}

/**
 * 프로세스 사이의 갱신 합치기(서버 · CLI가 같은 계정의 갱신을 동시에 일으킬 때 공급자에 가는 갱신을 한 번으로).
 * 접근 토큰은 어디에도 저장하지 않는다(DB · 보관소 · 파일 모두 아님) — 각 프로세스의 메모리에만 있고, 다른 프로세스에는 로컬 소켓으로 건넨다:
 *  - 갱신 자리(lease): DB(meta)의 `oauth_refresh:<연결 ID>`에 "표식 기한 소켓 경로"를 쓴 프로세스만 공급자에 갱신을 보낸다. 자리를 잡고 확인하는 일은
 *    db.tx(모든 프로세스가 함께 쓰는 쓰기 잠금) 안에서 한다. 기한이 지나면(그 프로세스가 죽었으면) 다른 프로세스가 빼앗는다.
 *  - 건네기(handoff): 자리를 잡은 프로세스는 갱신하는 동안 로컬 소켓(유닉스 소켓 — 이 사용자만 들어갈 수 있는 임시 폴더 안, Windows는 이름 붙은 파이프)을 연다.
 *    자리가 차 있어 기다리는 프로세스는 그 소켓에 붙어 자리의 표식을 보내고(DB를 읽을 수 있는 같은 사용자의 프로세스만 안다), 갱신이 끝나면 결과
 *    (접근 토큰 · 만료 · 세대, 또는 오류의 종류와 글)를 받는다. 받은 세대가 지금 세대와 다르면(로그아웃 · 새 로그인) 쓰지 않는다.
 *    갱신이 끝나면 소켓을 닫고 지운다. 결과를 받지 못한 프로세스(늦게 와서 소켓이 이미 닫혔다 등)는 자리가 풀린 뒤 스스로 갱신한다 — 동시가 아니라 차례로다.
 */
const LEASE_MS = TIMEOUT_MS + 10_000;
const LEASE_POLL_MS = 50;
const leaseKey = (connId: string) => `oauth_refresh:${connId}`;

interface Lease {
  nonce: string;
  until: number;
  sock: string;
}

function parseLease(v: string | undefined): Lease | null {
  if (!v) return null;
  const [nonce, until, ...rest] = v.split(' ');
  const t = Number(until);
  if (!nonce || !Number.isFinite(t)) return null;
  return { nonce, until: t, sock: rest.join(' ') };
}

type Outcome = { ok: true; token: string; expiresAt: number; gen: string } | { ok: false; kind: CalendarErrorKind; message: string };
const KINDS: readonly CalendarErrorKind[] = ['auth', 'transient', 'rejected', 'other'];

/** 갱신하는 쪽: 기다리는 다른 프로세스에 결과를 건네는 소켓. 접근 토큰은 메모리에서 소켓으로만 간다. */
class Handoff {
  readonly sock: string;
  private dir: string | null = null;
  private server: NetServer | null = null;
  private waiters = new Set<Socket>();
  private result: string | null = null;
  private nonce: string;

  constructor(nonce: string) {
    this.nonce = nonce;
    if (process.platform === 'win32') {
      this.sock = `\\\\.\\pipe\\iris-oauth-${nonce}`;
    } else {
      try {
        // mkdtemp는 이 사용자만 들어갈 수 있는 폴더(0700)를 만든다.
        this.dir = mkdtempSync(join(tmpdir(), 'iris-oauth-'));
        this.sock = join(this.dir, 's');
      } catch {
        this.sock = '';
      }
    }
  }

  open(): void {
    if (!this.sock) return;
    const srv = createNetServer((s) => {
      let buf = '';
      s.setEncoding('utf8');
      s.on('error', () => s.destroy());
      s.on('data', (d: string) => {
        if (this.waiters.has(s)) return;
        buf += d;
        if (buf.length > 200) return void s.destroy();
        const nl = buf.indexOf('\n');
        if (nl < 0) return;
        if (buf.slice(0, nl) !== this.nonce) return void s.destroy();
        this.waiters.add(s);
        s.on('close', () => this.waiters.delete(s));
        if (this.result) s.end(this.result);
      });
    });
    srv.on('error', () => this.close());
    srv.listen(this.sock);
    srv.unref();
    this.server = srv;
  }

  finish(o: Outcome): void {
    this.result = `${JSON.stringify(o)}\n`;
    for (const s of this.waiters) s.end(this.result);
    this.close();
  }

  private close(): void {
    this.server?.close();
    this.server = null;
    if (this.dir) {
      try {
        rmSync(this.dir, { recursive: true, force: true });
      } catch {
        // 임시 폴더 — 남아도 비어 있는 소켓 자리뿐이다.
      }
      this.dir = null;
    }
  }
}

/** 기다리는 쪽: 갱신하는 프로세스의 소켓에 붙어 결과를 받는다. 붙지 못하거나 결과 없이 끊기면 null. */
function fromHolder(lease: Lease): Promise<Outcome | null> {
  if (!lease.sock) return Promise.resolve(null);
  return new Promise((resolve) => {
    let buf = '';
    let done = false;
    const end = (v: Outcome | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      s.destroy();
      resolve(v);
    };
    const timer = setTimeout(() => end(null), Math.max(0, lease.until - Date.now()) + 1000);
    timer.unref();
    const s = connectNet(lease.sock);
    s.setEncoding('utf8');
    s.on('connect', () => s.write(`${lease.nonce}\n`));
    s.on('error', () => end(null));
    s.on('close', () => end(null));
    s.on('data', (d: string) => {
      buf += d;
      if (buf.length > 64 * 1024) return end(null);
      const nl = buf.indexOf('\n');
      if (nl < 0) return;
      const o = parseJson<Outcome | null>(buf.slice(0, nl), null);
      if (o && o.ok === true && typeof o.token === 'string' && typeof o.gen === 'string' && Number.isFinite(o.expiresAt)) return end(o);
      if (o && o.ok === false && KINDS.includes(o.kind) && typeof o.message === 'string') return end(o);
      end(null);
    });
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function refreshNow(db: Db, store: SecretStore, conn: Row, stale: string | null): Promise<string> {
  const p = providerOf(conn);
  if (!p) throw new CalendarError('other', 'OAuth 로그인은 지금 Google(미리 설정 gmail) 계정만 됩니다.');
  const giveUp = Date.now() + LEASE_MS * 2;
  for (;;) {
    // ② 세대 · 갱신 자리 · 갱신 토큰을 한 잠금 안에서 읽는다: 다른 프로세스의 로그아웃(①)이 세대만 올리고 아직 보관소를 지우지 않은 순간을 읽지 않게.
    const step = db.tx((): { kind: 'wait'; lease: Lease } | { kind: 'none' } | { kind: 'go'; gen: string; rt: string; handoff: Handoff; lease: string } => {
      const g = genOf(db, conn.id);
      const r = store.get(conn.id);
      if (!r) return { kind: 'none' };
      const held = parseLease(db.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', leaseKey(conn.id))?.value);
      if (held && held.until > Date.now()) return { kind: 'wait', lease: held };
      const nonce = randomBytes(18).toString('hex');
      const handoff = new Handoff(nonce);
      const lease = `${nonce} ${Date.now() + LEASE_MS} ${handoff.sock}`;
      db.run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', leaseKey(conn.id), lease);
      return { kind: 'go', gen: g, rt: r, handoff, lease };
    });
    if (step.kind === 'go') {
      const { handoff } = step;
      handoff.open();
      try {
        const token = await refreshHolding(db, store, conn, p, step.gen, step.rt, step.lease);
        const c = cache.get(conn.id);
        handoff.finish(c && c.token === token ? { ok: true, token, expiresAt: c.expiresAt, gen: c.gen } : { ok: false, kind: 'transient', message: '다른 Iris 프로세스의 토큰 갱신 결과를 받지 못했습니다. 다시 하면 됩니다.' });
        return token;
      } catch (e) {
        const kind = e instanceof CalendarError ? e.kind : 'other';
        handoff.finish({ ok: false, kind, message: e instanceof CalendarError ? e.message : '토큰 갱신이 실패했습니다.' });
        throw e;
      }
    }
    if (step.kind === 'none') throw new CalendarError('auth', `로그인하지 않았습니다(갱신 토큰 없음): iris connect login "${conn.name}"`);
    // 다른 프로세스가 갱신하는 중이다 → 그 소켓에서 결과를 받는다.
    const o = await fromHolder(step.lease);
    if (o && !o.ok) throw new CalendarError(o.kind, o.message);
    if (o && o.ok) {
      const took = db.tx(() => {
        if (o.token === stale || o.expiresAt - MARGIN_MS <= Date.now() || genOf(db, conn.id) !== o.gen || !store.get(conn.id)) return null;
        cache.set(conn.id, { token: o.token, expiresAt: o.expiresAt, gen: o.gen });
        return o.token;
      });
      if (took) return took;
    }
    if (Date.now() > giveUp) throw new CalendarError('transient', '다른 Iris 프로세스의 토큰 갱신이 끝나지 않아 이 요청을 그만뒀습니다. 다시 하면 됩니다.');
    await sleep(LEASE_POLL_MS);
  }
}

/** 갱신 자리를 쥔 채 공급자에 갱신을 보내고 결과를 반영한다(끝나면 자리를 푼다). */
async function refreshHolding(db: Db, store: SecretStore, conn: Row, p: OAuthProvider, gen: string, rt: string, lease: string): Promise<string> {
  const release = () => db.run('DELETE FROM meta WHERE key = ? AND value = ?', leaseKey(conn.id), lease);
  let r: TokenResponse;
  try {
    const client = clientOf(db, store, p);
    if (!client) throw new CalendarError('other', noClient(p));
    const form: Record<string, string> = { grant_type: 'refresh_token', refresh_token: rt, client_id: client.id };
    if (client.secret) form.client_secret = client.secret;
    r = await tokenRequest(p, form);
  } catch (e) {
    db.tx(release);
    if (e instanceof CalendarError && e.kind === 'auth') throw new CalendarError('auth', `토큰 갱신이 거절됐습니다(폐기됐거나 만료됨). 다시 로그인하세요: iris connect login "${conn.name}" — ${e.message}`);
    throw e;
  }
  // 공급자가 새 갱신 토큰을 줬다(회전) — 예전 것은 이미 무효일 수 있다.
  const rotated = r.refresh_token && r.refresh_token !== rt ? r.refresh_token : null;
  const problem = rotated ? refreshProblem(rotated) : null;
  // ③ 확인과 넣기를 한 잠금 안에서: 그 사이에 다른 프로세스가 로그아웃(세대 올림 + 지움)하거나 새로 로그인할 수 없다.
  // 잠금 안에서 던지면 되돌려지므로(자리 풀기 · 세대 올림 · 보관소 지움까지) 결과만 돌려주고 오류는 잠금 밖에서 던진다.
  const out = db.tx((): { token: string } | { error: CalendarError } => {
    release();
    const current = store.get(conn.id);
    if (genOf(db, conn.id) !== gen || !current) {
      // 그사이 (이 프로세스든 다른 프로세스든) 로그아웃했거나 새로 로그인했다 → 이 답(접근 토큰 · 회전된 갱신 토큰)은 쓰지도 저장하지도 않는다.
      // 회전된 갱신 토큰은 폐기 요청한다 — 단, 새 로그인의 토큰이 보관소에 있으면 하지 않는다(같은 승인을 함께 폐기할 수 있다).
      if (rotated && !current) void revokeToken(p, rotated);
      const c = freshToken(db, conn.id);
      if (c) return { token: c };
      if (!current) return { error: new CalendarError('auth', `로그아웃해 로그인 정보가 없습니다. 다시 로그인하세요: iris connect login "${conn.name}"`) };
      return { error: new CalendarError('transient', '그사이 로그인 정보가 바뀌어 이 요청을 그만뒀습니다. 다시 하면 됩니다.') };
    }
    // 공급자가 새 갱신 토큰을 주면(회전) 바꿔 둔다 — 보관소가 아직 보낸 갱신 토큰을 들고 있을 때만(다른 프로세스가 이미 바꿨으면 그것을 둔다).
    if (rotated && current === rt) {
      if (problem) {
        // 새 갱신 토큰을 보관소에 넣을 수 없다(한도 초과 등 — 잘라 넣지 않는다). 예전 것은 공급자가 이미 무효로 했을 수 있으므로 남겨 두지 않고,
        // 이 갱신의 접근 토큰도 쓰지 않는다 → 로그아웃과 같이 정리하고(세대 올림 + 보관소 지움) 받은 새 갱신 토큰은 폐기 요청한다.
        // 'auth'로 돌려 기존 로그인 실패 길(로그인 필요 + 확인함 한 번)로 간다. 글에는 까닭만 있고 토큰 값은 없다.
        store.delete(conn.id);
        forgetTokens(db, conn.id);
        void revokeToken(p, rotated);
        return { error: new CalendarError('auth', `토큰 갱신에서 ${problem} 이 연결은 더 쓸 수 없어 로그인 정보를 지웠습니다. 다시 로그인하세요: iris connect login "${conn.name}"`) };
      }
      store.set(conn.id, rotated);
    }
    const expiresAt = Date.now() + r.expires_in * 1000;
    cache.set(conn.id, { token: r.access_token, expiresAt, gen });
    return { token: r.access_token };
  });
  if ('error' in out) throw out.error;
  return out.token;
}

/** 연결 계정의 접근 토큰 공급. 같은 계정의 갱신은 동시에 하나만 간다. */
export function oauthTokens(db: Db, store: SecretStore, conn: Row): TokenSource {
  const id = String(conn.id);
  const refresh = (stale: string | null = null): Promise<string> => {
    let pr = inflight.get(id);
    if (!pr) {
      const mine: Promise<string> = refreshNow(db, store, conn, stale).finally(() => {
        if (inflight.get(id) === mine) inflight.delete(id);
      });
      pr = mine;
      inflight.set(id, pr);
    }
    return pr;
  };
  const fresh = () => freshToken(db, id);
  return {
    async get() {
      return fresh() ?? refresh();
    },
    async renew(stale: string) {
      if (inflight.has(id)) return refresh();
      const c = fresh();
      if (c && c !== stale) return c;
      if (cache.get(id)?.token === stale) cache.delete(id);
      return refresh(stale);
    },
  };
}

// ───────────────────────── 로그인 ─────────────────────────

export type LoginStatus = 'waiting' | 'exchanging' | 'confirm' | 'done' | 'failed' | 'expired' | 'cancelled';
export const LOGIN_STATUS_KO: Record<LoginStatus, string> = {
  waiting: '로그인을 기다리는 중',
  exchanging: '토큰을 받는 중',
  confirm: '계정 확인 필요',
  done: '로그인 끝',
  failed: '실패',
  expired: '제한 시간 지남',
  cancelled: '그만둠',
};

interface Held {
  refresh: string;
  access: string;
  expiresIn: number;
}

/** 계정 없이 시작한 로그인(startSignin)의 대상: 공급자 · 고른 기능과, 시작할 때 쥔 세대. */
interface SigninTarget {
  features: LoginFeatures;
  /** 시작할 때의 전체 세대(oauth_gen:*). 저장할 때 다르면(그사이 클라이언트를 바꿨다) 계정을 만들지 않는다. */
  allGen: string;
  /** 시작할 때 있던 그 공급자의 연결 계정마다의 세대. 저장할 때 같은 주소의 계정이 여기 없거나 세대가 다르면 저장하지 않는다. */
  gens: Map<string, string>;
}

/** 로그인 직후 첫 동기화의 결과 하나(오류는 종류 · 쉬운 글 · 다음에 할 일만 — 비밀값 없음). */
export interface LoginCheckError {
  kind: CalendarErrorKind;
  kind_ko: string;
  message: string;
  next: string;
}

/** 로그인 직후 첫 동기화의 결과(켠 기능만). */
export interface LoginCheck {
  calendar?: { ok: boolean; calendars: { name: string; read_only: boolean }[]; skipped?: string; error?: LoginCheckError };
  mail?: { ok: boolean; added: number; skipped?: string; error?: LoginCheckError };
  /** 첫 동기화 자체를 돌리지 못했을 때(계정을 그사이 지웠다 등). */
  error?: string;
}

/**
 * 실행 고리: 서버(createApp) · CLI가 시작할 때 넣어 둔다. 로그인을 저장한 뒤 그 프로세스에서 첫 동기화를 돌린다(signin-sync.ts).
 * oauth.ts가 동기화 모듈을 직접 가져오면 가져오기가 돌기 때문에(calendar.ts · mail.ts → oauth.ts) 이렇게 끼운다. 없으면 첫 동기화를 하지 않는다(check = null).
 */
export interface SigninRuntime {
  afterLogin: (o: { db: Db; store: SecretStore; connectionId: string; features: LoginFeatures; actor: string }) => Promise<LoginCheck>;
}
let signinRuntime: SigninRuntime | null = null;

/** 실행 고리를 넣는다(null이면 뺀다). 넣었던 것을 돌려준다(되돌리기용). */
export function setSigninRuntime(r: SigninRuntime | null): SigninRuntime | null {
  const before = signinRuntime;
  signinRuntime = r;
  return before;
}

/** 지금 넣혀 있는 실행 고리(서버가 닫을 때 자기 것인지 보려고). */
export function getSigninRuntime(): SigninRuntime | null {
  return signinRuntime;
}

type ServerFields = Partial<Record<`${'imap' | 'smtp' | 'caldav'}_${'host' | 'port' | 'security'}`, unknown>>;
const testServers = new Map<OAuthProvider, ServerFields>();

/** 시험(IRIS_TEST=1)에서만: 로그인 한 번으로 만드는 계정의 서버 주소를 미리 설정 대신 이 값(이 컴퓨터 안의 가짜 서버)으로. null이면 되돌린다. */
export function setSigninServersForTest(p: OAuthProvider, servers: ServerFields | null): void {
  if (process.env.IRIS_TEST !== '1') throw new IrisError('test_only', '시험(IRIS_TEST=1)에서만 바꿀 수 있습니다.');
  if (servers) testServers.set(p, servers);
  else testServers.delete(p);
}

interface Pending {
  id: string;
  db: Db;
  store: SecretStore;
  actor: string;
  /** 기존 계정의 로그인이면 그 계정. 계정 없이 시작한 로그인이면 저장(계정을 만들거나 찾음)할 때까지 null. */
  connectionId: string | null;
  connectionName: string | null;
  provider: OAuthProvider;
  /** 기존 계정의 로그인: 시작할 때의 세대. 저장할 때 다르면(그사이 어느 프로세스에서든 로그아웃 · 방식 바꿈 · 다른 로그인 저장) 저장하지 않는다. */
  gen: string;
  /** 계정 없이 시작한 로그인이면 그 대상. 기존 계정의 로그인이면 null. */
  signin: SigninTarget | null;
  /** 이 로그인의 기능(계정 없이: 고른 것, 기존 계정: 저장할 때 그 계정의 것). */
  features: LoginFeatures;
  state: string;
  verifier: string;
  redirectUri: string;
  authUrl: string;
  scopes: ScopeInfo[];
  expiresAt: number;
  status: LoginStatus;
  error: string | null;
  accountEmail: string | null;
  expectedEmail: string | null;
  /** 계정 없이 시작한 로그인이 끝났을 때: 새로 만들었으면 true, 이미 있던 계정에 넣었으면 false. */
  created: boolean | null;
  /** 이미 있던 계정의 쓰는 기능을 이번에 고른 것으로 바꿨으면 그 전후. */
  featuresChanged: { before: LoginFeatures; after: LoginFeatures } | null;
  /** 첫 동기화: 아직 아님(null) → 도는 중('running') → 결과. */
  check: LoginCheck | 'running' | null;
  server: Server | null;
  timer: NodeJS.Timeout | null;
  held: Held | null;
  waiters: (() => void)[];
}

export interface LoginView {
  id: string;
  /** login: 기존 계정의 로그인, signin: 계정 없이 시작한 로그인. */
  kind: 'login' | 'signin';
  /** 계정 없이 시작한 로그인은 끝날 때까지 null. */
  connection_id: string | null;
  connection_name: string | null;
  provider: OAuthProvider;
  provider_label: string;
  status: LoginStatus;
  status_ko: string;
  auth_url: string;
  redirect_uri: string;
  scopes: ScopeInfo[];
  expires_at: number;
  error: string | null;
  account_email: string | null;
  expected_email: string | null;
  features: LoginFeatures;
  /** 계정 없이 시작한 로그인이 끝났을 때: 새로 만들었으면 true, 이미 있던 계정에 넣었으면 false. 그 밖은 null. */
  created: boolean | null;
  features_changed: { before: LoginFeatures; after: LoginFeatures } | null;
  /** 첫 동기화: null(아직 아님 · 실행 고리 없음) → 'running' → 결과. */
  check: LoginCheck | 'running' | null;
}

/** 기존 계정의 로그인(startLogin)의 상태: 계정이 처음부터 있다. */
export type ConnectionLoginView = LoginView & { connection_id: string; connection_name: string };

const logins = new Map<string, Pending>();
/** 아직 끝나지 않은 로그인 상태(그만둘 수 있는 것). */
const ACTIVE: LoginStatus[] = ['waiting', 'exchanging', 'confirm'];
/** 끝난 로그인의 상태를 이만큼 더 보여 준다(화면이 결과를 읽게). */
const KEEP_MS = 30 * 60_000;
export const DEFAULT_LOGIN_TIMEOUT_MS = 10 * 60_000;

function view(p: Pending): LoginView {
  return {
    id: p.id, kind: p.signin ? 'signin' : 'login', connection_id: p.connectionId, connection_name: p.connectionName, provider: p.provider, provider_label: PROVIDERS[p.provider].label,
    status: p.status, status_ko: LOGIN_STATUS_KO[p.status], auth_url: p.authUrl, redirect_uri: p.redirectUri, scopes: p.scopes,
    expires_at: p.expiresAt, error: p.error, account_email: p.accountEmail, expected_email: p.expectedEmail,
    features: { ...p.features }, created: p.created, features_changed: p.featuresChanged, check: p.check,
  };
}

function pendingOf(id: string): Pending {
  const p = logins.get(String(id));
  if (!p) throw new IrisError('not_found', `진행 중인 로그인이 없습니다(끝난 지 오래됐거나 Iris를 다시 켰습니다): ${id}. 로그인을 새로 시작하세요.`, 404);
  return p;
}

function closeServer(p: Pending): void {
  const s = p.server;
  p.server = null;
  if (!s) return;
  s.close();
  s.closeIdleConnections?.();
}

/** 상태를 끝으로 바꾸고, 기다리는 쪽을 깨우고, 수신기 · 타이머를 정리한다. */
function finish(p: Pending, status: LoginStatus, error: string | null = null): void {
  p.status = status;
  p.error = error;
  closeServer(p);
  if (p.timer) clearTimeout(p.timer);
  p.timer = null;
  if (status !== 'confirm') {
    p.held = null;
    setTimeout(() => {
      if (logins.get(p.id) === p) logins.delete(p.id);
    }, KEEP_MS).unref();
  }
  wake(p);
}

function wake(p: Pending): void {
  const w = p.waiters.splice(0);
  for (const f of w) f();
}

function connOf(db: Db, ref: string): Row {
  const r = db.get('SELECT * FROM connections WHERE id = ?', ref) ?? db.get('SELECT * FROM connections WHERE name = ?', String(ref).trim());
  if (!r) throw new IrisError('not_found', `연결 계정을 찾을 수 없습니다: ${ref}`, 404);
  return r;
}

/** 그 공급자의 미리 설정을 쓰는 계정 중 아이디가 이 주소인 것(대소문자 무시). OAuth 계정이 먼저. */
function sameAddress(db: Db, p: OAuthProvider, email: string, exceptId: string | null = null): Row[] {
  const presets = PROVIDERS[p].presets;
  return db.all(
    `SELECT * FROM connections WHERE preset IN (${presets.map(() => '?').join(', ')}) AND lower(trim(username)) = ? AND id IS NOT ?
     ORDER BY CASE WHEN auth = 'oauth' THEN 0 ELSE 1 END, created_at`,
    ...presets, email.trim().toLowerCase(), exceptId,
  );
}

const b64url = (b: Buffer) => b.toString('base64url');

const PAGE = (title: string, body: string) =>
  `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Iris — ${title}</title></head><body style="font-family:system-ui,sans-serif;max-width:36rem;margin:3rem auto;padding:0 1rem;line-height:1.6"><h1 style="font-size:1.25rem">${title}</h1><p>${body}</p></body></html>`;

/** 클라이언트 · 주소를 확인한다(로그인 시작 공통). */
function readyClient(db: Db, store: SecretStore, provider: OAuthProvider): { client: { id: string; secret: string | null }; ep: Endpoints } {
  const client = clientOf(db, store, provider);
  if (!client) throw new IrisError('oauth_no_client', noClient(provider));
  if (!client.secret) throw new IrisError('oauth_no_client', `OAuth 클라이언트 secret이 없습니다: iris connect oauth-client ${provider}`);
  try {
    return { client, ep: endpointsOf(provider) };
  } catch (e) {
    throw new IrisError('oauth_unavailable', (e as Error).message);
  }
}

/**
 * 진행 중인 로그인을 연다(기존 계정 · 계정 없이 공통): 루프백 수신기를 열고 로그인 주소를 만들고, 제한 시간 타이머를 건다.
 * 돌아온 응답은 receive가 같은 검증(state · 한 번만 · 제한 시간)을 거쳐 교환한다.
 */
async function openPending(
  base: Pick<Pending, 'db' | 'store' | 'actor' | 'connectionId' | 'connectionName' | 'provider' | 'gen' | 'signin' | 'features' | 'expectedEmail'>,
  client: { id: string },
  ep: Endpoints,
  o: { timeoutMs: number; loginHint: string | null },
): Promise<Pending> {
  const state = b64url(randomBytes(24));
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const scopes = scopesFor(base.provider, base.features);
  const id = `ol_${randomBytes(9).toString('hex')}`;
  const p: Pending = {
    ...base, id, state, verifier, redirectUri: '', authUrl: '', scopes,
    expiresAt: now() + o.timeoutMs, status: 'waiting', error: null, accountEmail: null,
    created: null, featuresChanged: null, check: null,
    server: null, timer: null, held: null, waiters: [],
  };
  // 루프백 수신기: 127.0.0.1의 빈 포트. 이 로그인의 응답 하나만 받는다(state가 다르면 버리고 계속 기다린다).
  const server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1');
    const q = u.searchParams;
    const send = (status: number, title: string, body: string) => {
      // connection: close — 한 번 받고 닫는 수신기라 연결을 남겨 두지 않는다.
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', connection: 'close' });
      res.end(PAGE(title, body));
    };
    if (req.method !== 'GET' || (!q.has('code') && !q.has('error'))) return send(404, '찾을 수 없음', '이 주소는 Iris 로그인의 돌아오는 주소입니다.');
    if (q.get('state') !== p.state) return send(400, '맞지 않는 응답', '이 로그인과 맞지 않는 응답이라 버렸습니다(state가 다름). Iris에서 연 로그인 주소로 다시 로그인하세요.');
    if (p.status !== 'waiting') return send(409, '이미 끝난 로그인', '이 로그인은 이미 끝났습니다. 이 창을 닫으세요.');
    receive(p, { code: q.get('code'), error: q.get('error'), state: q.get('state') }).then(
      (v) => send(200, v.status === 'confirm' ? '계정 확인이 필요합니다' : '로그인 정보를 받았습니다', v.status === 'confirm' ? 'Iris로 돌아가 로그인한 계정이 맞는지 확인해 주세요. 이 창은 닫아도 됩니다.' : '이 창을 닫고 Iris로 돌아가세요.'),
      (e) => send(400, '로그인 실패', `Iris로 돌아가 다시 시작하세요. (${String((e as Error).message).replace(/[<>&]/g, '')})`),
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  server.unref();
  p.server = server;
  p.redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const params = new URLSearchParams({
    client_id: client.id,
    redirect_uri: p.redirectUri,
    response_type: 'code',
    scope: scopes.map((s) => s.scope).join(' '),
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    // 갱신 토큰을 확실히 받으려는 관행(조사 문서 1.1: 설치형 앱은 늘 받는다고 하나, 다시 동의할 때를 위해 붙인다 — 기억, 미확인).
    access_type: 'offline',
    prompt: 'consent',
  });
  if (o.loginHint) params.set('login_hint', o.loginHint);
  p.authUrl = `${ep.authorize}?${params.toString()}`;
  // 교환 중(exchanging)이어도 끝낸다: 그 교환이 늦게 끝나면 receive가 상태(expired)를 보고 받은 토큰을 버리고 폐기 요청한다.
  p.timer = setTimeout(() => {
    if (ACTIVE.includes(p.status)) void expire(p);
  }, o.timeoutMs);
  p.timer.unref();
  logins.set(id, p);
  return p;
}

/**
 * 로그인을 시작한다: 루프백 수신기를 열고 로그인 주소를 돌려준다. 같은 계정의 진행 중인 로그인은 그만둔다.
 * timeoutMs(기본 10분)가 지나면 수신기를 닫고 "제한 시간 지남"이 된다.
 */
export async function startLogin(db: Db, store: SecretStore, ref: string, actor: string, opts: { timeoutMs?: number } = {}): Promise<ConnectionLoginView> {
  const conn = connOf(db, ref);
  if (conn.auth !== 'oauth') throw new IrisError('not_oauth', `이 계정의 로그인 방식은 앱 비밀번호입니다. OAuth로 바꾸려면: iris connect set "${conn.name}" --auth oauth`);
  const provider = providerOf(conn);
  if (!provider) throw new IrisError('oauth_unsupported', 'OAuth 로그인은 지금 Google(미리 설정 gmail) 계정만 됩니다.');
  const { client, ep } = readyClient(db, store, provider);
  // 교환 중(exchanging)인 것도 그만둔다 — 그 교환이 늦게 끝나도 receive가 상태를 보고 토큰을 버린다.
  for (const old of logins.values()) if (old.connectionId === conn.id && ACTIVE.includes(old.status)) await cancelPending(old, '같은 계정의 로그인을 새로 시작해 그만뒀습니다.');
  const expectedEmail = String(conn.username ?? '').trim().toLowerCase() || null;
  const p = await openPending(
    { db, store, actor, connectionId: conn.id, connectionName: conn.name, provider, gen: genOf(db, conn.id), signin: null, features: { calendar: Boolean(conn.calendar), mail: Boolean(conn.mail) }, expectedEmail },
    client, ep, { timeoutMs: opts.timeoutMs ?? DEFAULT_LOGIN_TIMEOUT_MS, loginHint: expectedEmail },
  );
  emit(db, { type: 'connect.oauth_login_started', actor, message: `OAuth 로그인 시작: ${conn.name} (${PROVIDERS[provider].label})`, data: { connection_id: conn.id } });
  return view(p) as ConnectionLoginView;
}

function featureFlag(v: unknown, name: string): boolean {
  if (v === undefined || v === null) return true;
  if (typeof v === 'boolean') return v;
  throw new IrisError('bad_signin', `${name}은(는) true 또는 false입니다.`);
}

/**
 * 계정 없이 로그인을 시작한다(로그인 한 번으로 계정 만들기): 고른 기능의 범위만 요청하고, login_hint는 붙이지 않는다.
 * 로그인 결과의 확인된 주소로 계정을 만들거나(없으면) 이미 있는 그 주소의 계정에 넣는다(있으면) — saveSignin.
 * 시작할 때 전체 세대와 그 공급자의 지금 있는 연결 계정마다의 세대를 쥔다(저장할 때 겹침을 가른다).
 * 기능(calendar · mail)은 주지 않으면 켠 것으로 본다(계획 6절 1). 하나 이상 켜야 한다.
 */
export async function startSignin(db: Db, store: SecretStore, input: { provider: unknown; calendar?: unknown; mail?: unknown }, actor: string, opts: { timeoutMs?: number } = {}): Promise<LoginView> {
  const provider = checkProvider(input.provider);
  const features: LoginFeatures = { calendar: featureFlag(input.calendar, 'calendar'), mail: featureFlag(input.mail, 'mail') };
  if (!features.calendar && !features.mail) throw new IrisError('bad_signin', '캘린더와 메일 중 하나 이상을 골라야 합니다.');
  const { client, ep } = readyClient(db, store, provider);
  // 세대는 한 잠금 안에서 함께 읽는다(그 사이 다른 프로세스의 로그아웃 · 계정 만들기가 끼어 어긋난 짝을 쥐지 않게).
  const snap = db.tx(() => {
    const presets = PROVIDERS[provider].presets;
    const ids = db.all<{ id: string }>(`SELECT id FROM connections WHERE preset IN (${presets.map(() => '?').join(', ')})`, ...presets).map((r) => r.id);
    return { allGen: genAllOf(db), gens: new Map(ids.map((id) => [id, genOf(db, id)] as const)) };
  });
  const p = await openPending(
    { db, store, actor, connectionId: null, connectionName: null, provider, gen: '', signin: { features, ...snap }, features, expectedEmail: null },
    client, ep, { timeoutMs: opts.timeoutMs ?? DEFAULT_LOGIN_TIMEOUT_MS, loginHint: null },
  );
  emit(db, { type: 'connect.oauth_signin_started', actor, message: `${PROVIDERS[provider].label} 로그인으로 계정 추가 시작(${(['calendar', 'mail'] as const).filter((k) => features[k]).map((k) => FEATURE_KO[k]).join(' · ')})`, data: { provider } });
  return view(p);
}

async function expire(p: Pending): Promise<void> {
  const held = p.held;
  finish(p, 'expired', '로그인 제한 시간이 지났습니다. 다시 시작하세요.');
  if (held) await revokeToken(p.provider, held.refresh);
}

async function cancelPending(p: Pending, why: string): Promise<void> {
  const held = p.held;
  finish(p, 'cancelled', why);
  if (held) await revokeToken(p.provider, held.refresh);
}

/** 붙여 넣은 글(돌아온 주소 전체, "?code=…&state=…", 또는 코드만) → 매개변수. */
function parsePaste(text: unknown): { code: string | null; error: string | null; state: string | null | undefined } {
  const t = String(text ?? '').trim();
  if (!t) throw new IrisError('oauth_paste', '붙여 넣은 글이 비어 있습니다. 브라우저 주소창의 주소 전체를 복사해 넣으세요.');
  if (t.length > 8000) throw new IrisError('oauth_paste', '붙여 넣은 글이 너무 깁니다.');
  let q: URLSearchParams | null = null;
  if (/^https?:\/\//i.test(t)) {
    try {
      q = new URL(t).searchParams;
    } catch {
      throw new IrisError('oauth_paste', '주소를 읽을 수 없습니다. 주소창의 주소 전체를 그대로 복사해 넣으세요.');
    }
  } else if (/(^|[?&])(code|error)=/.test(t)) q = new URLSearchParams(t.slice(t.indexOf('?') + 1));
  if (q) {
    if (!q.has('code') && !q.has('error')) throw new IrisError('oauth_paste', '주소에 코드(code=)가 없습니다. 로그인을 마친 뒤 "연결할 수 없음" 화면의 주소창 주소를 넣으세요.');
    return { code: q.get('code'), error: q.get('error'), state: q.get('state') };
  }
  if (/\s/.test(t) || !/^[\x21-\x7e]+$/.test(t)) throw new IrisError('oauth_paste', '코드로 볼 수 없는 글입니다. 주소창의 주소 전체를 넣으세요.');
  return { code: t, error: null, state: undefined };
}

/** 돌아온 응답 하나를 받아 검증하고 교환한다(루프백 · 붙여넣기 공통). */
async function receive(p: Pending, q: { code: string | null; error: string | null; state: string | null | undefined }): Promise<LoginView> {
  if (p.status === 'expired') throw new IrisError('oauth_expired', '로그인 제한 시간이 지났습니다. 로그인을 다시 시작하세요.', 409);
  if (p.status !== 'waiting') throw new IrisError('oauth_finished', `이미 끝난 로그인입니다(${LOGIN_STATUS_KO[p.status]}). 같은 코드는 한 번만 쓸 수 있습니다. 다시 하려면 로그인을 새로 시작하세요.`, 409);
  // 코드만 넣었으면(state 없음) state는 볼 수 없다 — 그 코드는 이 로그인의 code_verifier로만 바꿀 수 있다(PKCE).
  if (q.state !== undefined && q.state !== p.state) throw new IrisError('oauth_state', '이 로그인과 맞지 않는 주소입니다(state가 다름 — 다른 로그인의 주소이거나 주소가 바뀌었습니다). 이번에 연 로그인 주소로 로그인한 뒤 돌아온 주소를 넣으세요.');
  if (q.error) {
    const err = q.error.replace(/[^\w.-]/g, '').slice(0, 60);
    finish(p, 'failed', err === 'access_denied' ? '로그인 화면에서 동의하지 않았습니다(access_denied).' : `${PROVIDERS[p.provider].label}가 로그인을 거절했습니다(${err}).`);
    throw new IrisError('oauth_denied', p.error!);
  }
  if (!q.code) throw new IrisError('oauth_paste', '코드가 없습니다.');
  p.status = 'exchanging';
  closeServer(p);
  wake(p);
  try {
    const client = clientOf(p.db, p.store, p.provider);
    if (!client) throw new CalendarError('other', noClient(p.provider));
    const form: Record<string, string> = { grant_type: 'authorization_code', code: q.code, code_verifier: p.verifier, redirect_uri: p.redirectUri, client_id: client.id };
    if (client.secret) form.client_secret = client.secret;
    const r = await tokenRequest(p.provider, form);
    if ((p.status as LoginStatus) !== 'exchanging') {
      // 교환하는 사이 로그아웃 · 새 로그인 · 그만둠이 있었다 → 받은 토큰을 저장하지 않고 공급자에 폐기 요청.
      if (r.refresh_token) void revokeToken(p.provider, r.refresh_token);
      else void revokeToken(p.provider, r.access_token);
      throw new IrisError('oauth_finished', `토큰을 받는 사이 이 로그인이 끝났습니다(${LOGIN_STATUS_KO[p.status]}${p.error ? ` — ${p.error}` : ''}). 받은 토큰은 저장하지 않았습니다.`, 409);
    }
    if (!r.refresh_token) throw new CalendarError('other', `${PROVIDERS[p.provider].label}가 갱신 토큰을 주지 않았습니다. Google 계정의 "타사 앱 접근"에서 이 앱을 지운 뒤 다시 로그인하세요.`);
    const problem = refreshProblem(r.refresh_token);
    if (problem) {
      await revokeToken(p.provider, r.refresh_token);
      throw new CalendarError('other', problem);
    }
    // 로그인 결과 검증(저장 전): 어긋나면 받은 토큰을 폐기 요청하고 실패로 끝낸다(계정 · 보관소 항목을 만들지 않는다).
    const claims = claimsOf(r.id_token);
    const who = claims ? PROVIDERS[p.provider].identity(claims) : { email: null, verified: false };
    const reject = (why: string): never => {
      void revokeToken(p.provider, r.refresh_token!);
      throw new CalendarError('other', why);
    };
    if (p.signin) {
      if (!who.email) reject(`로그인 결과에 메일 주소가 없습니다(${claims ? 'email 없음' : 'id_token 없음'}). 계정을 만들지 않았습니다.`);
      if (!who.verified) reject(`확인되지 않은 주소입니다(${who.email} — ${PROVIDERS[p.provider].label}가 이 주소를 확인된 것으로 알려 주지 않았습니다). 다른 사람의 주소로 계정이 만들어지지 않게 만들지 않았습니다.`);
    }
    const missing = missingFeatures(p.provider, p.features, r.scope);
    if (missing.length) {
      const names = missing.map((k) => FEATURE_KO[k]).join(' · ');
      reject(`${names} 권한이 빠졌습니다(로그인 화면에서 ${names} 권한을 풀었습니다). ${p.signin ? '계정을 만들지 않았습니다. ' : ''}다시 로그인하면서 ${names} 권한에 동의하거나, ${names}을(를) 끄고 다시 하세요.`);
    }
    p.held = { refresh: r.refresh_token, access: r.access_token, expiresIn: r.expires_in };
    // 확인되지 않은 주소는 "주소를 확인하지 못함"으로 본다(기존 계정이면 확인 길로 간다).
    p.accountEmail = who.verified ? who.email : null;
    if (p.signin) {
      saveSignin(p);
      return view(p);
    }
    const conn = connOf(p.db, p.connectionId!);
    const expected = String(conn.username ?? '').trim().toLowerCase() || null;
    p.expectedEmail = expected;
    if (expected && p.accountEmail !== expected) {
      // 다른 계정으로 로그인했을 수 있다 → 사용자에게 확인을 받는다(그때까지 저장하지 않는다).
      p.status = 'confirm';
      p.error = p.accountEmail
        ? `로그인한 계정(${p.accountEmail})이 이 연결 계정의 아이디(${expected})와 다릅니다. 계속하면 이 연결 계정의 아이디를 ${p.accountEmail}(으)로 바꾸고 그 계정의 캘린더 · 메일에 붙습니다.`
        : `로그인한 계정의 주소를 확인하지 못했습니다(이 연결 계정의 아이디: ${expected}). 맞는 계정으로 로그인했는지 정하세요.`;
      wake(p);
      return view(p);
    }
    save(p);
    return view(p);
  } catch (e) {
    if ((p.status as LoginStatus) !== 'exchanging' && (p.status as LoginStatus) !== 'confirm') throw e;
    const msg = e instanceof CalendarError || e instanceof IrisError ? e.message : `토큰을 받지 못했습니다: ${String((e as Error)?.message ?? e).slice(0, 200)}`;
    finish(p, 'failed', `로그인 실패: ${msg}`);
    throw new IrisError('oauth_failed', p.error!, 400);
  }
}

type SaveOut<T> = ({ ok: true } & T) | { ok: false; why: string; code: number; status: 'failed' | 'cancelled'; revoke: boolean };

/** 저장이 거절됐을 때(잠금 밖): 받은 토큰 폐기 요청 · 상태 끝내기 · 던지기. */
function refuse(p: Pending, out: { why: string; code: number; status: 'failed' | 'cancelled'; revoke: boolean }, refresh: string): never {
  if (out.revoke) void revokeToken(p.provider, refresh);
  finish(p, out.status, out.why);
  throw new IrisError(out.status === 'failed' ? 'oauth_failed' : 'oauth_finished', p.error!, out.code);
}

/** 받은 토큰을 저장한다: 갱신 토큰은 보관소에, 접근 토큰은 메모리에만. 계정 상태는 정상으로. */
function save(p: Pending): void {
  const h = p.held!;
  const db = p.db;
  // 끝난(그만둔 · 로그아웃한) 로그인은 저장하지 않는다.
  if (p.status !== 'exchanging' && p.status !== 'confirm') throw new IrisError('oauth_finished', `이미 끝난 로그인입니다(${LOGIN_STATUS_KO[p.status]}).`, 409);
  // 제한 시간이 지났으면(타이머가 아직 돌지 않았어도) 저장하지 않는다.
  if (now() >= p.expiresAt) {
    void expire(p);
    throw new IrisError('oauth_expired', '로그인 제한 시간이 지나 받은 토큰을 저장하지 않았습니다. 로그인을 다시 시작하세요.', 409);
  }
  // ④ 확인 · 넣기 · 세대 올림 · 상태 바꿈을 한 잠금 안에서(다른 프로세스의 로그아웃 · 방식 바꿈과 겹치지 않게).
  const out = db.tx((): SaveOut<{ conn: Row; fill: string | null; before: string }> => {
    let conn: Row | undefined;
    try {
      conn = connOf(db, p.connectionId!);
    } catch {
      conn = undefined;
    }
    // 로그인하는 사이 계정을 지웠거나 로그인 방식(앱 비밀번호)을 바꿨다 → 저장하지 않는다(보관소의 앱 비밀번호를 덮지 않게).
    if (!conn || conn.auth !== 'oauth' || providerOf(conn) !== p.provider) {
      return { ok: false, code: 409, status: 'cancelled', revoke: true, why: conn ? '로그인하는 사이 이 계정의 로그인 방식이 OAuth가 아니게 바뀌어 받은 토큰을 저장하지 않았습니다.' : '로그인하는 사이 이 연결 계정이 지워졌습니다.' };
    }
    // 로그인하는 사이 (다른 프로세스에서도) 로그아웃했거나, 다른 로그인이 먼저 저장됐거나, 클라이언트를 바꿨다 → 저장하지 않는다.
    // 받은 토큰은 보관소가 비어 있을 때만 폐기 요청한다(다른 로그인의 토큰이 있으면 같은 승인을 함께 폐기할 수 있다).
    if (genOf(db, conn.id) !== p.gen) {
      return { ok: false, code: 409, status: 'cancelled', revoke: !p.store.has(conn.id), why: '로그인하는 사이 이 계정에서 로그아웃했거나 다른 곳(서버 · CLI)에서 로그인 정보가 바뀌어 받은 토큰을 저장하지 않았습니다. 다시 로그인하세요.' };
    }
    // 아이디는 로그인한 계정의 주소로 맞춘다: 비어 있으면 채우고, 다른 계정을 사용자가 받아들였으면 바꾼다.
    // CalDAV 주체 경로와 IMAP · SMTP의 XOAUTH2 user가 토큰의 계정과 같아야 붙는다. 주소를 모르면(id_token 없음 · 확인되지 않은 주소) 그대로 둔다.
    const before = String(conn.username ?? '').trim();
    const fill = p.accountEmail && p.accountEmail !== before.toLowerCase() ? p.accountEmail : null;
    // 그 주소가 같은 공급자의 다른 계정 아이디면 받아들이지 않는다(같은 주소의 계정이 둘이 되지 않게). 받은 토큰은 그 계정에 토큰이 없을 때만 폐기 요청한다
    // (같은 사람 · 같은 클라이언트의 승인이라 그 계정의 토큰까지 함께 폐기될 수 있다).
    const dup = fill ? sameAddress(db, p.provider, fill, conn.id)[0] : undefined;
    if (dup) {
      return { ok: false, code: 409, status: 'failed', revoke: !p.store.has(dup.id), why: `로그인한 계정(${fill})은 다른 연결 계정("${dup.name}")의 아이디입니다. 같은 주소의 계정이 둘이 되지 않게 저장하지 않았습니다. 이 계정에는 ${before || '원래 계정'}(으)로 다시 로그인하세요.` };
    }
    try {
      p.store.set(conn.id, h.refresh);
    } catch (e) {
      return { ok: false, code: 500, status: 'failed', revoke: true, why: `로그인 실패: 갱신 토큰을 보관소에 넣지 못했습니다 — ${(e as Error).message}` };
    }
    forgetTokens(db, conn.id);
    const expiresAt = Date.now() + h.expiresIn * 1000;
    cache.set(conn.id, { token: h.access, expiresAt, gen: genOf(db, conn.id) });
    // 새로 로그인했으면 새 실패 묶음이다(accounts.ts setConnectionSecret과 같다): 알림 표시 · 일시적 오류의 대기를 되돌린다.
    db.run(
      `UPDATE connections SET status = ?, username = COALESCE(?, username), login_notified = 0, sync_failures = 0, sync_next_at = NULL, mail_login_notified = 0, mail_sync_failures = 0, mail_sync_next_at = NULL, updated_at = ? WHERE id = ?`,
      conn.status === 'disabled' ? 'disabled' : 'ok', fill, now(), conn.id,
    );
    return { ok: true, conn, fill, before };
  });
  if (!out.ok) refuse(p, out, h.refresh);
  const { conn, fill, before } = out;
  p.connectionName = conn.name;
  p.features = { calendar: Boolean(conn.calendar), mail: Boolean(conn.mail) };
  const changed = fill && before ? ` — 아이디를 ${before}에서 ${fill}(으)로 바꿈` : fill ? ` — 아이디: ${fill}` : '';
  emit(db, { type: 'connect.oauth_login', actor: p.actor, message: `OAuth 로그인 됨: ${conn.name} (${PROVIDERS[p.provider].label})${changed}`, data: { connection_id: conn.id } });
  done(p);
}

/**
 * 계정 없이 시작한 로그인의 저장: 같은 공급자 미리 설정의 계정 중 아이디가 로그인한(확인된) 주소인 것을 찾아,
 * OAuth 계정이면 그 계정에 넣고, 앱 비밀번호 계정이면 만들지 않고, 없으면 새로 만든다. 확인 · 만들기 · 보관소 넣기 · 세대 올림을 모두 한 잠금(db.tx) 안에서.
 * 잠금 안에서는 던지지 않고 결과를 돌려준다(잠금 밖에서 폐기 요청 · 상태 끝내기). 보관소에 넣다 실패하면 계정 행도 남지 않는다.
 */
function saveSignin(p: Pending): void {
  const h = p.held!;
  const s = p.signin!;
  const db = p.db;
  const email = p.accountEmail!;
  if (p.status !== 'exchanging') throw new IrisError('oauth_finished', `이미 끝난 로그인입니다(${LOGIN_STATUS_KO[p.status]}).`, 409);
  if (now() >= p.expiresAt) {
    void expire(p);
    throw new IrisError('oauth_expired', '로그인 제한 시간이 지나 받은 토큰을 저장하지 않았습니다. 로그인을 다시 시작하세요.', 409);
  }
  const label = PROVIDERS[p.provider].label;
  const box: { created: string | null } = { created: null };
  type Ok = { id: string; name: string; created: boolean; changed: { before: LoginFeatures; after: LoginFeatures } | null };
  let out: SaveOut<Ok>;
  try {
    out = db.tx((): SaveOut<Ok> => {
      const conn = sameAddress(db, p.provider, email)[0];
      if (conn && conn.auth !== 'oauth') {
        return { ok: false, code: 409, status: 'failed', revoke: true, why: `같은 주소(${email})의 앱 비밀번호 계정이 있습니다("${conn.name}") — 그 계정의 로그인 방식을 OAuth로 바꾸거나 지운 뒤 다시 로그인하세요. 계정을 만들지 않았습니다.` };
      }
      if (conn) {
        // 이미 있는 OAuth 계정: 시작할 때 쥔 그 계정의 세대와 같아야 한다. 시작할 때 없던 계정이면 그사이 다른 로그인이 만들었다.
        const g0 = s.gens.get(conn.id);
        if (g0 === undefined || genOf(db, conn.id) !== g0) {
          return {
            ok: false, code: 409, status: 'cancelled', revoke: !p.store.has(conn.id),
            why: g0 === undefined
              ? `로그인하는 사이 다른 로그인이 같은 주소(${email})의 계정("${conn.name}")을 먼저 만들어 받은 토큰을 저장하지 않았습니다.`
              : `로그인하는 사이 같은 주소의 계정("${conn.name}")에서 로그아웃했거나 다른 곳(서버 · CLI)에서 로그인 정보가 바뀌어 받은 토큰을 저장하지 않았습니다. 다시 로그인하세요.`,
          };
        }
        try {
          p.store.set(conn.id, h.refresh);
        } catch (e) {
          return { ok: false, code: 500, status: 'failed', revoke: true, why: `로그인 실패: 갱신 토큰을 보관소에 넣지 못했습니다 — ${(e as Error).message}` };
        }
        forgetTokens(db, conn.id);
        const before: LoginFeatures = { calendar: Boolean(conn.calendar), mail: Boolean(conn.mail) };
        const after = s.features;
        const changed = before.calendar !== after.calendar || before.mail !== after.mail ? { before, after: { ...after } } : null;
        db.run(
          `UPDATE connections SET status = ?, mail = ?, calendar = ?, login_notified = 0, sync_failures = 0, sync_next_at = NULL, mail_login_notified = 0, mail_sync_failures = 0, mail_sync_next_at = NULL, updated_at = ? WHERE id = ?`,
          conn.status === 'disabled' ? 'disabled' : 'ok', after.mail ? 1 : 0, after.calendar ? 1 : 0, now(), conn.id,
        );
        cache.set(conn.id, { token: h.access, expiresAt: Date.now() + h.expiresIn * 1000, gen: genOf(db, conn.id) });
        return { ok: true, id: conn.id, name: conn.name, created: false, changed };
      }
      // 새 계정: 그사이 클라이언트를 바꿨으면 만들지 않는다.
      if (genAllOf(db) !== s.allGen) {
        return { ok: false, code: 409, status: 'cancelled', revoke: true, why: '로그인하는 사이 OAuth 클라이언트 설정이 바뀌어 받은 토큰을 저장하지 않았습니다(계정을 만들지 않았습니다). 다시 로그인하세요.' };
      }
      let made: ReturnType<typeof prepareSigninConnection>;
      try {
        made = prepareSigninConnection(db, { preset: PROVIDERS[p.provider].signinPreset as PresetName, email, calendar: s.features.calendar, mail: s.features.mail, servers: testServers.get(p.provider) ?? null });
      } catch (e) {
        return { ok: false, code: 400, status: 'failed', revoke: true, why: `로그인 실패: 계정을 만들지 못했습니다 — ${(e as Error).message}` };
      }
      try {
        p.store.set(made.id, h.refresh);
      } catch (e) {
        return { ok: false, code: 500, status: 'failed', revoke: true, why: `로그인 실패: 갱신 토큰을 보관소에 넣지 못했습니다(계정을 만들지 않았습니다) — ${(e as Error).message}` };
      }
      box.created = made.id;
      made.insert();
      forgetTokens(db, made.id);
      cache.set(made.id, { token: h.access, expiresAt: Date.now() + h.expiresIn * 1000, gen: genOf(db, made.id) });
      return { ok: true, id: made.id, name: made.name, created: true, changed: null };
    });
  } catch (e) {
    // 잠금 안에서 예상하지 못한 오류(행 넣기 실패 등): 잠금이 되돌렸으므로 계정 행은 없다. 넣은 보관소 항목 · 메모리 토큰도 지운다.
    if (box.created) {
      cache.delete(box.created);
      try {
        p.store.delete(box.created);
      } catch {
        // 지우지 못하면 남는다 — 계정 행이 없어 쓰이지 않는다.
      }
    }
    out = { ok: false, code: 500, status: 'failed', revoke: true, why: `로그인 실패: 계정을 만들지 못했습니다 — ${String((e as Error)?.message ?? e).slice(0, 200)}` };
  }
  if (!out.ok) refuse(p, out, h.refresh);
  p.connectionId = out.id;
  p.connectionName = out.name;
  p.created = out.created;
  p.featuresChanged = out.changed;
  if (out.created) {
    emit(db, { type: 'connect.added', actor: p.actor, message: `연결 계정 추가: ${out.name} (${label} 로그인)`, data: { connection_id: out.id } });
  } else {
    const ch = out.changed ? ` — 쓰는 기능을 ${(['calendar', 'mail'] as const).filter((k) => out.changed!.after[k]).map((k) => FEATURE_KO[k]).join(' · ')}(으)로 바꿈` : '';
    emit(db, { type: 'connect.oauth_login', actor: p.actor, message: `OAuth 로그인 됨: ${out.name} (${label})${ch}`, data: { connection_id: out.id } });
  }
  done(p);
}

/** 저장이 끝났다: 상태를 "로그인 끝"으로 바꾸고, 실행 고리가 있으면 이 프로세스에서 첫 동기화를 돌려 check에 싣는다. */
function done(p: Pending): void {
  const rt = signinRuntime;
  const connectionId = p.connectionId!;
  // 기다리는 쪽(waitLoginCheck)이 "끝 + check 없음"을 보고 먼저 깨지 않게, 끝내기 전에 'running'으로.
  p.check = rt ? 'running' : null;
  finish(p, 'done');
  if (!rt) return;
  void rt.afterLogin({ db: p.db, store: p.store, connectionId, features: { ...p.features }, actor: p.actor })
    .catch((e): LoginCheck => ({ error: `첫 동기화를 돌리지 못했습니다: ${String((e as Error)?.message ?? e).slice(0, 200)}` }))
    .then((c) => {
      p.check = c;
      wake(p);
    });
}

/** 진행 중인 로그인의 상태. */
export function loginStatus(id: string): LoginView {
  return view(pendingOf(id));
}

/** 다른 컴퓨터의 브라우저에서 로그인했을 때: 주소창의 주소 전체(또는 코드만)를 넣는다. */
export async function pasteLogin(id: string, text: unknown): Promise<LoginView> {
  const p = pendingOf(id);
  if (p.status === 'expired') throw new IrisError('oauth_expired', '로그인 제한 시간이 지났습니다. 로그인을 다시 시작하세요.', 409);
  return receive(p, parsePaste(text));
}

/** 로그인한 계정이 아이디와 다를 때: accept면 저장하고 아이디를 로그인한 계정으로 바꾼다. 아니면 버리고 공급자에 폐기 요청. */
export async function confirmLogin(id: string, accept: boolean): Promise<LoginView> {
  const p = pendingOf(id);
  if (p.status !== 'confirm' || !p.held) throw new IrisError('oauth_finished', `확인할 로그인이 아닙니다(${LOGIN_STATUS_KO[p.status]}).`, 409);
  if (accept) save(p);
  else await cancelPending(p, '다른 계정이라 저장하지 않았습니다. 맞는 계정으로 다시 로그인하세요.');
  return view(p);
}

export async function cancelLogin(id: string): Promise<LoginView> {
  const p = pendingOf(id);
  if (ACTIVE.includes(p.status)) await cancelPending(p, '로그인을 그만뒀습니다.');
  return view(p);
}

/**
 * 상태가 기다림(waiting · exchanging)을 벗어나고, 첫 동기화(check)가 끝날 때까지 기다린다(CLI가 결과를 보여 주려고 쓴다).
 * 확인(confirm)에서도 돌려준다(부르는 쪽이 확인을 받는다). 실행 고리가 없으면 check는 null이고 waitLogin과 같다.
 */
export function waitLoginCheck(id: string): Promise<LoginView> {
  const p = pendingOf(id);
  return new Promise((resolve) => {
    const check = () => {
      if (p.status === 'waiting' || p.status === 'exchanging' || p.check === 'running') p.waiters.push(check);
      else resolve(view(p));
    };
    check();
  });
}

/** 상태가 기다림(waiting · exchanging)을 벗어날 때까지 기다린다. */
export function waitLogin(id: string): Promise<LoginView> {
  const p = pendingOf(id);
  return new Promise((resolve) => {
    const check = () => {
      if (p.status === 'waiting' || p.status === 'exchanging') p.waiters.push(check);
      else resolve(view(p));
    };
    check();
  });
}

/**
 * 계정의 진행 중인 로그인을 모두 그만두고 메모리의 접근 토큰을 버린다(동기 — 기다리는 일 없이 끝난다).
 * 확인 대기 중에 들고 있던 갱신 토큰은 돌려준다(부르는 쪽이 공급자에 폐기 요청).
 */
function dropLogins(db: Db, connId: string, why: string): string[] {
  forgetTokens(db, connId);
  const held: string[] = [];
  for (const l of logins.values()) {
    if (l.connectionId !== connId || !ACTIVE.includes(l.status)) continue;
    if (l.held) held.push(l.held.refresh);
    finish(l, 'cancelled', why);
  }
  return held;
}

/**
 * 연결 계정의 로그인 방식이 바뀌었거나 계정을 지웠을 때(accounts.ts가 부른다): 진행 중인 OAuth 로그인을 그만두고
 * 접근 토큰을 버린다. 그 로그인의 교환이 늦게 끝나도 저장하지 않는다(receive · save가 상태를 본다).
 */
export function connectionAuthChanged(db: Db, connId: string, provider: OAuthProvider | null, why: string): void {
  const held = dropLogins(db, connId, why);
  if (provider) for (const t of held) void revokeToken(provider, t);
}

/**
 * 로그아웃: 보관소에서 지우고 계정을 "로그인 필요"로 바꾼 다음, 공급자에 폐기를 요청한다(실패해도).
 * 지우기 · 상태 바꾸기는 기다리는 일 없이 먼저 끝낸다 — 폐기 요청을 기다리는 사이 새 로그인이 끝나도
 * 이 로그아웃이 그 새 갱신 토큰을 지우거나 상태를 되돌리지 않게.
 */
export async function logoutConnection(db: Db, store: SecretStore, ref: string, actor: string): Promise<{ revoked: boolean; message: string; connection_id: string; status: string }> {
  const conn = connOf(db, ref);
  if (conn.auth !== 'oauth') throw new IrisError('not_oauth', `OAuth 계정이 아닙니다. 앱 비밀번호를 지우려면: iris connect secret "${conn.name}" --clear`);
  const p = providerOf(conn);
  const status = conn.status === 'disabled' ? 'disabled' : 'login_required';
  // ① 세대 올림 · 진행 중인 로그인 그만둠 · 보관소 지움 · 상태 바꿈을 한 잠금 안에서: 다른 프로세스의 갱신 · 로그인 저장이
  // 이 한가운데(세대는 새것, 갱신 토큰은 아직 예전 것)를 읽거나 그 사이에 토큰을 다시 넣지 못한다.
  const { held, rt } = db.tx(() => {
    const held = dropLogins(db, conn.id, '로그아웃해 그만뒀습니다.');
    oauthTestHooks.logoutCritical?.();
    const rt = store.get(conn.id);
    store.delete(conn.id);
    db.run('UPDATE connections SET status = ?, updated_at = ? WHERE id = ?', status, now(), conn.id);
    return { held, rt };
  });
  // 여기부터는 공급자에 폐기 요청만 한다(보관소 · DB는 다시 건드리지 않는다).
  if (p) for (const t of held) void revokeToken(p, t);
  const r = rt && p ? await revokeToken(p, rt) : { ok: false, message: '로그인돼 있지 않았습니다(갱신 토큰 없음).' };
  emit(db, { type: 'connect.oauth_logout', actor, message: `OAuth 로그아웃: ${conn.name}${r.ok ? ' (공급자에 폐기 요청됨)' : ''}`, data: { connection_id: conn.id, revoked: r.ok } });
  return { revoked: r.ok, message: r.message, connection_id: conn.id, status };
}

/** 시험용 끼워 넣기: 로그아웃이 세대를 올린 뒤 · 보관소를 지우기 전(다른 프로세스와 겹치는 순간을 시험에서 만든다). 운영에서는 비어 있다. */
export const oauthTestHooks: { logoutCritical?: () => void } = {};

/** 시험용: 이 프로세스의 메모리 상태(접근 토큰 · 진행 중인 로그인)를 비운다(DB의 세대는 그대로 — 다른 프로세스가 새로 뜬 것과 같다). */
export function resetOAuthState(): void {
  cache.clear();
  inflight.clear();
  for (const p of logins.values()) {
    closeServer(p);
    if (p.timer) clearTimeout(p.timer);
  }
  logins.clear();
}
