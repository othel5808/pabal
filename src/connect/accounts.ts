// 연결 계정: 캘린더 · 메일 서버에 붙을 계정. Outlook 같은 메일 앱처럼 표준 규약(IMAP · SMTP · CalDAV) 하나로 여러 서버 · 여러 계정을 붙인다.
// 계정은 처음부터 여러 개다(같은 서비스의 계정 여럿 포함). 설정(서버 주소 · 로그인 방식 · 쓰기 권한)은 계정마다 따로다.
// 여기서는 저장만 한다 — 어떤 서버에도 접속하지 않는다(캘린더 접속은 caldav.ts · calendar.ts, 메일은 뒤 단계).
// 비밀값은 이 표에 없다. SecretStore(키체인)에만 있고, 여기서는 "있는지"만 본다. 돌려주는 값 · 이벤트 · 오류 글에 비밀값을 넣지 않는다.
import type { Db, Row } from '../core/db.ts';
import { IrisError, newId, now, parseJson } from '../core/util.ts';
import { emit } from '../core/events.ts';
import { checkSecret, type SecretStore } from './secrets.ts';
import { connectionAuthChanged, providerOf } from './oauth.ts';

export type Security = 'tls' | 'starttls' | 'none';
export interface Server { host: string; port: number; security: Security }
export type PresetName = 'naver' | 'gmail' | 'custom' | 'fake';
export interface Preset {
  label: string;
  imap?: Server;
  smtp?: Server;
  caldav?: Server;
  /** 이 서비스의 CalDAV가 OAuth만 받는지. */
  caldavOAuthOnly?: boolean;
  /** CalDAV 찾기의 시작 경로({user} → 아이디). 없으면 "/"(.well-known부터 찾는다). 서버 주소가 미리 설정 그대로일 때만 쓴다. */
  caldavPath?: string;
  /** 로그인 방식을 주지 않았을 때의 기본. 없으면 앱 비밀번호. */
  defaultAuth?: AuthMethod;
}

/**
 * 자주 쓰는 서비스의 서버 주소. 출처는 docs/research/connect-calendar-mail.md.
 * 출처가 "미확인"인 값은 그렇다고 적었다. 실제 서버에 붙어 확인하는 일은 뒤 단계(5 · 8)에서 한다.
 */
export const PRESETS: Record<PresetName, Preset> = {
  naver: {
    label: 'Naver',
    // 미확인(블로그 출처, 조사 문서 3.2): imap.naver.com:993 SSL, smtp.naver.com:465 SSL 또는 587 STARTTLS. naver.com 공식 도움말은 확인하지 못했다.
    imap: { host: 'imap.naver.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.naver.com', port: 465, security: 'tls' },
    // 미확인 — 실제 계정으로 확인 필요(블로그 출처, 조사 문서 3.1): 호스트 caldav.calendar.naver.com. 포트 443 · https는 조사 문서에 없고 https 기본값으로 둔 것이다.
    // 컬렉션 경로도 모른다 — CalDAV 어댑터(caldav.ts)는 https://caldav.calendar.naver.com/ 에서 /.well-known/caldav · current-user-principal로 찾아 들어간다(5단계, 실제 서버로는 확인하지 않았다).
    caldav: { host: 'caldav.calendar.naver.com', port: 443, security: 'tls' },
  },
  gmail: {
    label: 'Gmail',
    // 출처: https://developers.google.com/workspace/gmail/imap/imap-smtp (조사 문서 1.3) — imap.gmail.com:993, smtp.gmail.com:465/587.
    imap: { host: 'imap.gmail.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.gmail.com', port: 465, security: 'tls' },
    // 출처: https://developers.google.com/workspace/calendar/caldav/v2/guide (조사 문서 1.2) — https://apidata.googleusercontent.com/caldav/v2/…, OAuth 2.0만 된다.
    caldav: { host: 'apidata.googleusercontent.com', port: 443, security: 'tls' },
    // 시작 경로: 주체(principal) 주소 /caldav/v2/<캘린더 ID = 계정 주소>/user. 조사 문서에는 "caldav/v2/..."까지만 있다 — 이 꼴은 Google CalDAV 안내에 대한
    // 기억이고 이 단계에서 출처를 다시 열지 못했다(미확인). 실제 계정의 `iris connect test`로 확인한다. 안 되면 이 값 하나만 고친다.
    caldavPath: '/caldav/v2/{user}/user',
    caldavOAuthOnly: true,
    // 5b단계: Gmail은 OAuth가 기본(캘린더는 OAuth로만 된다). 앱 비밀번호로 메일만 쓰려면 --auth app-password(캘린더는 꺼진다).
    defaultAuth: 'oauth',
  },
  custom: { label: '직접 입력' },
  // 가짜 서버(src/connect/fake.ts · fake-imap.ts): 어떤 서버에도 접속하지 않는다. 테스트와 화면 확인용이다. 서버 주소가 필요 없다.
  // 기본은 캘린더만 쓰고, --mail on 이면 가짜 메일 서버(fake-imap.ts)로 메일도 읽는다.
  fake: { label: '가짜(시험용)' },
};
export const PRESET_NAMES = Object.keys(PRESETS) as PresetName[];
/** 미리 설정 이름이면 그 이름, 아니면 null. PRESETS의 자기 키만 본다(toString · constructor 같은 프로토타입 키를 받지 않는다). */
export const presetName = (raw: unknown): PresetName | null => (typeof raw === 'string' && Object.hasOwn(PRESETS, raw) ? (raw as PresetName) : null);

/** 화면에 줄 서비스 미리 설정(고르면 서버 주소가 채워진다). */
export function presetList(): Row[] {
  return PRESET_NAMES.map((name) => {
    const p = PRESETS[name];
    return { name, label: p.label, imap: p.imap ?? null, smtp: p.smtp ?? null, caldav: p.caldav ?? null, caldav_oauth_only: Boolean(p.caldavOAuthOnly), default_auth: p.defaultAuth ?? 'app_password' };
  });
}

export type AuthMethod = 'app_password' | 'oauth';
export const AUTH_METHODS: readonly AuthMethod[] = ['app_password', 'oauth'];
export const AUTH_KO: Record<AuthMethod, string> = { app_password: '앱 비밀번호', oauth: 'OAuth' };

export type ConnStatus = 'ok' | 'login_required' | 'disabled';
export const STATUS_KO: Record<ConnStatus, string> = { ok: '정상', login_required: '로그인 필요', disabled: '꺼 둠' };

// ── 에이전트 쓰기 권한 ──
export type PermLevel = 'auto' | 'approve' | 'deny';
export const PERM_LEVELS: readonly PermLevel[] = ['auto', 'approve', 'deny'];
export const PERM_LEVEL_KO: Record<PermLevel, string> = { auto: '자동', approve: '승인', deny: '안 함' };
/**
 * 기본값(계획 2.4, 사용자 결정): 다른 사람에게 알림이 가지 않는 내 일정 만들기 · 고치기는 자동.
 * 초대(참석자가 있는 일정) · 일정 지우기 · 메일 보내기 · 지우기는 승인. 메일 초안 쓰기는 승인 없이 된다.
 */
export const DEFAULT_PERMISSIONS = {
  event_create: 'auto',
  event_update: 'auto',
  event_invite: 'approve',
  event_delete: 'approve',
  mail_draft: 'auto',
  mail_send: 'approve',
  mail_delete: 'approve',
} as const satisfies Record<string, PermLevel>;
export type PermAction = keyof typeof DEFAULT_PERMISSIONS;
export type Permissions = Record<PermAction, PermLevel>;
export const PERM_ACTIONS = Object.keys(DEFAULT_PERMISSIONS) as PermAction[];
export const PERM_ACTION_KO: Record<PermAction, string> = {
  event_create: '내 일정 만들기',
  event_update: '내 일정 고치기',
  event_invite: '초대 보내기(참석자가 있는 일정)',
  event_delete: '일정 지우기',
  mail_draft: '메일 초안 쓰기',
  mail_send: '메일 보내기',
  mail_delete: '메일 지우기',
};

/** 승인 없이(auto)로 둘 수 없는 동작: 다른 사람에게 알림이 가거나 되돌릴 수 없는 것. */
export const NO_AUTO: ReadonlySet<PermAction> = new Set(['event_invite', 'event_delete', 'mail_send', 'mail_delete']);

const KINDS = ['imap', 'smtp', 'caldav'] as const;
type Kind = (typeof KINDS)[number];
const KIND_LABEL: Record<Kind, string> = { imap: 'IMAP(메일 읽기)', smtp: 'SMTP(메일 보내기)', caldav: 'CalDAV(캘린더)' };

export interface ConnectionInput {
  name: string;
  preset: PresetName;
  username?: string | null;
  mail?: boolean;
  calendar?: boolean;
  auth?: AuthMethod;
  imap_host?: string | null; imap_port?: number | null; imap_security?: Security | null;
  smtp_host?: string | null; smtp_port?: number | null; smtp_security?: Security | null;
  caldav_host?: string | null; caldav_port?: number | null; caldav_security?: Security | null;
  /** 기본값에서 바꿀 것만. */
  permissions?: Partial<Permissions>;
}

export interface ConnectionPatch extends Partial<Omit<ConnectionInput, 'permissions' | 'preset'>> {
  /** 바꿀 것만, 또는 'default'(기본값으로 되돌림). */
  permissions?: Partial<Permissions> | 'default';
  /** false면 꺼 둠, true면 다시 켬. */
  enabled?: boolean;
}

/** 비밀값을 실어 보내는 실수를 거부한다(비밀값은 따로 넣는 경로로만). */
const SECRET_KEYS = ['secret', 'password', 'app_password', 'token', 'refresh_token', 'access_token'];
function noSecretFields(input: object): void {
  const k = Object.keys(input).find((x) => SECRET_KEYS.includes(x));
  if (k) throw new IrisError('secret_not_here', `비밀값(${k})은 계정 정보와 함께 받지 않습니다. 따로 넣으세요: iris connect secret <이름> 또는 PUT /api/connections/<id>/secret`);
}

/**
 * HTTP(JSON)로 온 값의 형을 본다: 켜기 · 끄기는 참 · 거짓, 이름 · 아이디 · 로그인 방식 · 서버 주소 · 보안 방식은 글자(지우기는 null), 포트는 숫자 또는 숫자 글자.
 * 형이 틀린 값을 String()으로 바꿔 저장하지 않는다("[object Object]" · "yes"가 켬으로 읽히는 것 등).
 */
function checkInputTypes(input: object): void {
  const r = input as Row;
  const bad = (k: string, what: string) => new IrisError('bad_connection', `${k}의 값은 ${what}이어야 합니다.`);
  for (const k of ['mail', 'calendar', 'enabled']) if (r[k] != null && typeof r[k] !== 'boolean') throw bad(k, '참 · 거짓(true · false)');
  for (const k of ['name', 'preset', 'auth']) if (r[k] !== undefined && typeof r[k] !== 'string') throw bad(k, '글자');
  for (const k of ['username', ...KINDS.flatMap((x) => [`${x}_host`, `${x}_security`])]) if (r[k] != null && typeof r[k] !== 'string') throw bad(k, '글자 또는 null');
  for (const k of KINDS.map((x) => `${x}_port`)) if (r[k] != null && typeof r[k] !== 'number' && !(typeof r[k] === 'string' && /^\d*$/.test(r[k]))) throw bad(k, '숫자 또는 null');
}

function cleanName(raw: unknown): string {
  const name = String(raw ?? '').trim();
  if (!name) throw new IrisError('bad_connection', '연결 계정의 이름(표시 이름)을 주세요.');
  if (/[\r\n]/.test(name)) throw new IrisError('bad_connection', '이름은 한 줄이어야 합니다.');
  if (name.length > 60) throw new IrisError('bad_connection', '이름은 60자까지입니다.');
  if (/^cn_/.test(name)) throw new IrisError('bad_connection', '이름은 cn_ 로 시작할 수 없습니다(ID와 헷갈린다).');
  return name;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

function cleanHost(raw: unknown, kind: Kind): string | null {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const h = String(raw).trim().toLowerCase();
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,62})(?:\.[a-z0-9-]{1,63})*|\[?::1\]?)$/.test(h)) throw new IrisError('bad_connection', `${KIND_LABEL[kind]} 서버 주소는 호스트 이름만 적습니다(예: imap.example.com, "https://"나 경로 없이).`);
  return h === '[::1]' ? '::1' : h;
}

function cleanPort(raw: unknown, kind: Kind): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const p = Number(raw);
  if (!Number.isInteger(p) || p < 1 || p > 65535) throw new IrisError('bad_connection', `${KIND_LABEL[kind]} 포트는 1~65535 사이의 정수입니다.`);
  return p;
}

function cleanSecurity(raw: unknown, kind: Kind): Security | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const s = String(raw);
  const allowed: Security[] = kind === 'caldav' ? ['tls', 'none'] : ['tls', 'starttls', 'none'];
  if (!allowed.includes(s as Security)) throw new IrisError('bad_connection', `${KIND_LABEL[kind]} 보안 방식은 ${allowed.join(' | ')} 중 하나입니다.`);
  return s as Security;
}

function cleanPermissions(base: Permissions, p: unknown): Permissions {
  if (p === undefined || p === null) return base;
  if (p === 'default') return { ...DEFAULT_PERMISSIONS };
  if (typeof p !== 'object' || Array.isArray(p)) throw new IrisError('bad_connection', '쓰기 권한은 {동작: 수준} 꼴입니다.');
  const out = { ...base };
  for (const [k, v] of Object.entries(p as Row)) {
    if (!PERM_ACTIONS.includes(k as PermAction)) throw new IrisError('bad_connection', `모르는 권한 동작입니다: ${k} (${PERM_ACTIONS.join(' · ')})`);
    if (!PERM_LEVELS.includes(v as PermLevel)) throw new IrisError('bad_connection', `${k} 의 수준은 auto | approve | deny 중 하나입니다.`);
    // 다른 사람에게 알림이 가는 초대와 일정 지우기는 더 조일 수만 있다(7단계 사용자 결정). 쓰기 규칙(agent-calendar.ts)도 예전에 저장된 auto를 승인으로 본다.
    // 메일 보내기 · 지우기도 같다(9단계): "에이전트가 승인 없이 보냄"으로 푸는 설정은 없다. 보내기 규칙(mail-drafts.ts agentMailLevel)도 auto를 승인으로 본다.
    if (v === 'auto' && NO_AUTO.has(k as PermAction)) throw new IrisError('bad_connection', `${PERM_ACTION_KO[k as PermAction]}는 승인 없이(auto)로 둘 수 없습니다. approve(승인 후) 또는 deny(안 함) 중에서 고르세요.`);
    // 메일 초안 쓰기는 보내지 않으므로 승인이 따로 없다: auto(승인 없이) 또는 deny(안 함).
    if (v === 'approve' && k === 'mail_draft') throw new IrisError('bad_connection', `${PERM_ACTION_KO.mail_draft}는 auto(승인 없이 — 초안은 보내지 않는다) 또는 deny(안 함) 중에서 고르세요. 보내기는 따로 언제나 승인을 거칩니다.`);
    out[k as PermAction] = v as PermLevel;
  }
  return out;
}

/** 포트를 안 적었을 때의 표준 포트(규약 기본값: IMAP 993/143, SMTP 465/587, HTTPS 443 · HTTP 80). */
const STD_PORT: Record<Kind, Partial<Record<Security, number>>> = {
  imap: { tls: 993, starttls: 143, none: 143 },
  smtp: { tls: 465, starttls: 587, none: 587 },
  caldav: { tls: 443, none: 80 },
};

type Fields = Record<`${Kind}_${'host' | 'port' | 'security'}`, any> & { mail: boolean; calendar: boolean; auth: AuthMethod; preset: PresetName };

/** 켠 기능에 필요한 서버가 다 있는지, 보안 방식이 맞는지. */
function validate(f: Fields): void {
  if (!f.mail && !f.calendar) throw new IrisError('bad_connection', '메일과 캘린더 중 하나는 켜야 합니다(--mail on 또는 --calendar on).');
  const need: Kind[] = f.preset === 'fake' ? [] : [...(f.mail ? (['imap', 'smtp'] as Kind[]) : []), ...(f.calendar ? (['caldav'] as Kind[]) : [])];
  for (const k of need) {
    if (!f[`${k}_host`]) throw new IrisError('bad_connection', `${KIND_LABEL[k]} 서버 주소가 필요합니다(--${k} <호스트>[:<포트>]).`);
    if (!f[`${k}_port`]) throw new IrisError('bad_connection', `${KIND_LABEL[k]} 포트가 필요합니다(--${k}-port <포트>).`);
    if (!f[`${k}_security`]) throw new IrisError('bad_connection', `${KIND_LABEL[k]} 보안 방식이 필요합니다(--${k}-security tls|starttls|none).`);
  }
  for (const k of KINDS) {
    if (f[`${k}_security`] === 'none' && f[`${k}_host`] && !LOOPBACK.has(f[`${k}_host`]))
      throw new IrisError('bad_connection', `${KIND_LABEL[k]}: 암호화하지 않는 연결(none)은 이 컴퓨터 안의 서버(127.0.0.1 · localhost)에만 쓸 수 있습니다. 비밀번호가 그대로 흘러갑니다.`);
  }
  if (!AUTH_METHODS.includes(f.auth)) throw new IrisError('bad_connection', `로그인 방식은 ${AUTH_METHODS.join(' | ')} 중 하나입니다.`);
  if (f.calendar && f.auth !== 'oauth' && PRESETS[f.preset]?.caldavOAuthOnly)
    throw new IrisError('bad_connection', `${PRESETS[f.preset].label} 캘린더(CalDAV)는 OAuth로만 로그인됩니다. --auth oauth 로 하거나(로그인: iris connect login <이름>) --calendar off 로 두세요.`);
}

/** DB 행 → 밖에 보일 모양. 비밀값은 없고, 있는지(has_secret)만 붙는다. */
function view(r: Row, store: SecretStore): Row {
  return {
    id: r.id, name: r.name, preset: r.preset,
    mail: Boolean(r.mail), calendar: Boolean(r.calendar),
    imap_host: r.imap_host, imap_port: r.imap_port, imap_security: r.imap_security,
    smtp_host: r.smtp_host, smtp_port: r.smtp_port, smtp_security: r.smtp_security,
    caldav_host: r.caldav_host, caldav_port: r.caldav_port, caldav_security: r.caldav_security,
    username: r.username, auth: r.auth,
    permissions: { ...DEFAULT_PERMISSIONS, ...parseJson<Row>(r.permissions, {}) },
    status: r.status, has_secret: store.has(r.id),
    // 캘린더 동기화의 마지막 때와 오류(화면의 "마지막 동기화" · 실패 표시). 오류 글에는 비밀값이 없다(calendar.ts가 지운다).
    last_sync_at: r.last_sync_at ?? null, last_sync_error: r.last_sync_error ?? null,
    // 메일 동기화의 마지막 때와 오류(mail.ts). 캘린더의 것과 따로다.
    mail_last_sync_at: r.mail_last_sync_at ?? null, mail_last_sync_error: r.mail_last_sync_error ?? null,
    created_at: r.created_at, updated_at: r.updated_at,
  };
}

function rowOf(db: Db, ref: string): Row {
  const r = db.get('SELECT * FROM connections WHERE id = ?', ref) ?? db.get('SELECT * FROM connections WHERE name = ?', String(ref).trim());
  if (!r) throw new IrisError('not_found', `연결 계정을 찾을 수 없습니다: ${ref}`, 404);
  return r;
}

function nameTaken(db: Db, name: string, except: string | null): boolean {
  return Boolean(db.get('SELECT 1 FROM connections WHERE name = ? AND id IS NOT ?', name, except));
}

export function getConnection(db: Db, store: SecretStore, ref: string): Row {
  return view(rowOf(db, ref), store);
}

export function listConnections(db: Db, store: SecretStore): Row[] {
  return db.all('SELECT * FROM connections ORDER BY name COLLATE NOCASE, created_at').map((r) => view(r, store));
}

export function addConnection(db: Db, store: SecretStore, input: ConnectionInput, actor: string, at = now()): Row {
  noSecretFields(input);
  checkInputTypes(input);
  const name = cleanName(input.name);
  const preset = presetName(input.preset);
  if (!preset) throw new IrisError('bad_connection', `서비스 미리 설정은 ${PRESET_NAMES.join(' | ')} 중 하나입니다: ${input.preset}`);
  if (nameTaken(db, name, null)) throw new IrisError('name_taken', `이미 있는 이름입니다: ${name}`, 409);
  const p = PRESETS[preset];
  const auth = (input.auth ?? p.defaultAuth ?? 'app_password') as AuthMethod;
  // Gmail처럼 CalDAV가 OAuth만 받는 곳은, 앱 비밀번호로 만들 때 캘린더를 기본으로 끈다.
  const calendar = input.calendar ?? !(p.caldavOAuthOnly && auth !== 'oauth');
  const f = { preset, auth, mail: input.mail ?? preset !== 'fake', calendar } as Fields;
  for (const k of KINDS) {
    const r = input as Row;
    // 서버를 명시적으로 비웠으면(null · "" — CLI의 --caldav none) 미리 설정 주소로 채우지 않는다.
    const cleared = r[`${k}_host`] === null || r[`${k}_host`] === '';
    const host = cleanHost(r[`${k}_host`], k);
    const sec = cleanSecurity(r[`${k}_security`], k);
    const port = cleanPort(r[`${k}_port`], k);
    const pre = cleared || host ? null : p[k] ?? null;
    f[`${k}_host`] = host ?? pre?.host ?? null;
    f[`${k}_security`] = sec ?? pre?.security ?? (f[`${k}_host`] ? 'tls' : null);
    // 미리 설정의 포트는 그 보안 방식의 것이다. 보안 방식만 바꿨으면 바꾼 방식의 표준 포트를 쓴다(starttls에 465가 남지 않게).
    f[`${k}_port`] = port ?? (pre && (!sec || sec === pre.security) ? pre.port : null);
    if (f[`${k}_host`] && !f[`${k}_port`]) f[`${k}_port`] = STD_PORT[k][f[`${k}_security`] as Security] ?? null;
  }
  validate(f);
  const perms = cleanPermissions({ ...DEFAULT_PERMISSIONS }, input.permissions);
  const username = input.username == null ? null : String(input.username).trim() || null;
  const id = newId('cn');
  db.run(
    `INSERT INTO connections (id, name, preset, mail, calendar, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security, caldav_host, caldav_port, caldav_security, username, auth, permissions, status, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, name, preset, f.mail ? 1 : 0, f.calendar ? 1 : 0,
    f.imap_host, f.imap_port, f.imap_security, f.smtp_host, f.smtp_port, f.smtp_security, f.caldav_host, f.caldav_port, f.caldav_security,
    username, auth, JSON.stringify(perms), store.has(id) ? 'ok' : 'login_required', at, at,
  );
  emit(db, { type: 'connect.added', actor, message: `연결 계정 추가: ${name} (${p.label})`, data: { connection_id: id } });
  return getConnection(db, store, id);
}

/** 로그인 한 번으로 만드는 계정(oauth.ts의 계정 없이 시작한 로그인)의 값. */
export interface SigninConnectionInput {
  preset: PresetName;
  /** 로그인 결과의 확인된 주소: 아이디이자 표시 이름의 바탕. */
  email: string;
  mail: boolean;
  calendar: boolean;
  /** 시험에서만: 미리 설정 대신 쓸 서버 주소(이 컴퓨터 안의 가짜 서버). 운영에서는 null. */
  servers?: Partial<Record<`${Kind}_${'host' | 'port' | 'security'}`, unknown>> | null;
}

/** 겹치지 않는 표시 이름: 바탕 그대로, 겹치면 " (2)", " (3)" … (60자를 넘지 않게). */
function freeName(db: Db, raw: string, label: string): string {
  const base = (/^cn_/.test(raw) ? `${label} ${raw}` : raw).replace(/[\r\n]/g, ' ').trim();
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '' : ` (${n})`;
    const name = `${base.slice(0, 60 - suffix.length).trim()}${suffix}`;
    if (!nameTaken(db, name, null)) return name;
  }
}

/**
 * 로그인 한 번으로 만드는 계정을 준비한다(oauth.ts가 로그인 저장의 잠금 안에서 부른다): 값을 검사하고 ID · 표시 이름을 정한다.
 * 행은 아직 넣지 않는다 — 부르는 쪽이 보관소에 갱신 토큰을 넣은 뒤 insert()로 넣는다(보관소에 넣지 못하면 행도 남지 않게).
 * 로그인 방식은 OAuth, 서버 주소는 미리 설정, 쓰기 권한은 기본값, 상태는 정상(갱신 토큰이 함께 들어간다). 이벤트는 부르는 쪽이 남긴다.
 */
export function prepareSigninConnection(db: Db, input: SigninConnectionInput, at = now()): { id: string; name: string; insert: () => void } {
  const preset = presetName(input.preset);
  if (!preset) throw new IrisError('bad_connection', `서비스 미리 설정은 ${PRESET_NAMES.join(' | ')} 중 하나입니다: ${String(input.preset)}`);
  const p = PRESETS[preset];
  const f = { preset, auth: 'oauth', mail: input.mail, calendar: input.calendar } as Fields;
  const s = (input.servers ?? {}) as Row;
  for (const k of KINDS) {
    f[`${k}_host`] = s[`${k}_host`] !== undefined ? cleanHost(s[`${k}_host`], k) : p[k]?.host ?? null;
    f[`${k}_port`] = s[`${k}_port`] !== undefined ? cleanPort(s[`${k}_port`], k) : p[k]?.port ?? null;
    f[`${k}_security`] = s[`${k}_security`] !== undefined ? cleanSecurity(s[`${k}_security`], k) : p[k]?.security ?? null;
  }
  validate(f);
  const username = String(input.email).trim();
  if (!username) throw new IrisError('bad_connection', '아이디(메일 주소)가 비어 있습니다.');
  const name = cleanName(freeName(db, username, p.label));
  const id = newId('cn');
  const insert = () => {
    db.run(
      `INSERT INTO connections (id, name, preset, mail, calendar, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security, caldav_host, caldav_port, caldav_security, username, auth, permissions, status, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, name, preset, f.mail ? 1 : 0, f.calendar ? 1 : 0,
      f.imap_host, f.imap_port, f.imap_security, f.smtp_host, f.smtp_port, f.smtp_security, f.caldav_host, f.caldav_port, f.caldav_security,
      username, 'oauth', JSON.stringify({ ...DEFAULT_PERMISSIONS }), 'ok', at, at,
    );
  };
  return { id, name, insert };
}

/** 앱 비밀번호로 한 번에 추가(quick-add.ts)하는 계정의 값. 비밀값은 여기 없다(따로 받아 시험 · 보관소에만). */
export interface SecretConnectionInput {
  /** naver(서버 주소는 미리 설정) 또는 custom(servers로 준다). */
  preset: PresetName;
  username: string;
  mail: boolean;
  calendar: boolean;
  /** custom의 서버 주소. 시험에서는 미리 설정 대신 이 컴퓨터 안의 가짜 서버. */
  servers?: Partial<Record<`${Kind}_${'host' | 'port' | 'security'}`, unknown>> | null;
}

/** 한 번에 추가하는 계정의 표시 이름 바탕: 네이버는 "네이버 <아이디>", 그 밖은 아이디. */
function secretNameBase(preset: PresetName, username: string): string {
  return preset === 'naver' ? `네이버 ${username}` : username;
}

/**
 * 앱 비밀번호로 한 번에 추가할 계정의 모양을 만든다(저장하지 않는다 — DB · 보관소에 아무것도 쓰지 않는다).
 * 접속 시험(calendar.ts testCalendarShape · mail.ts testMailShape)이 이 모양으로 어댑터를 만든다. 로그인 방식은 앱 비밀번호, 쓰기 권한은 기본값.
 * 아이디는 넣은 그대로 쓴다(계획 6절 13 — "@naver.com"을 붙이거나 떼지 않는다). name은 바탕 이름이고, 넣을 때 겹치지 않게 다시 정한다(insertSecretConnection).
 */
export function secretConnectionShape(input: SecretConnectionInput, at = now()): Row {
  const preset = presetName(input.preset);
  if (!preset) throw new IrisError('bad_connection', `서비스 미리 설정은 ${PRESET_NAMES.join(' | ')} 중 하나입니다: ${String(input.preset)}`);
  const p = PRESETS[preset];
  const f = { preset, auth: 'app_password', mail: Boolean(input.mail), calendar: Boolean(input.calendar) } as Fields;
  const s = (input.servers ?? {}) as Row;
  for (const k of KINDS) {
    f[`${k}_host`] = s[`${k}_host`] !== undefined ? cleanHost(s[`${k}_host`], k) : p[k]?.host ?? null;
    f[`${k}_port`] = s[`${k}_port`] !== undefined ? cleanPort(s[`${k}_port`], k) : p[k]?.port ?? null;
    f[`${k}_security`] = s[`${k}_security`] !== undefined ? cleanSecurity(s[`${k}_security`], k) : p[k]?.security ?? (f[`${k}_host`] ? 'tls' : null);
    if (f[`${k}_host`] && !f[`${k}_port`]) f[`${k}_port`] = STD_PORT[k][f[`${k}_security`] as Security] ?? null;
  }
  validate(f);
  const username = typeof input.username === 'string' ? input.username.trim() : '';
  if (!username) throw new IrisError('bad_connection', '아이디를 주세요.');
  if (/[\r\n]/.test(username) || username.length > 254) throw new IrisError('bad_connection', '아이디는 한 줄, 254자까지입니다.');
  return {
    id: newId('cn'), name: secretNameBase(preset, username).slice(0, 60), preset, mail: f.mail ? 1 : 0, calendar: f.calendar ? 1 : 0,
    imap_host: f.imap_host, imap_port: f.imap_port, imap_security: f.imap_security,
    smtp_host: f.smtp_host, smtp_port: f.smtp_port, smtp_security: f.smtp_security,
    caldav_host: f.caldav_host, caldav_port: f.caldav_port, caldav_security: f.caldav_security,
    username, auth: 'app_password', permissions: JSON.stringify({ ...DEFAULT_PERMISSIONS }), status: 'ok', created_at: at, updated_at: at,
  };
}

/** 같은 미리 설정 · 같은 아이디(앞뒤 공백 · 대소문자 무시)의 계정. 없으면 undefined. */
export function sameUsername(db: Db, preset: string, username: string): Row | undefined {
  return db.get('SELECT * FROM connections WHERE preset = ? AND lower(trim(username)) = ? ORDER BY created_at', preset, String(username).trim().toLowerCase());
}

/** 모양(secretConnectionShape)을 행으로 넣는다. 표시 이름은 겹치지 않게(" (2)" …) 여기서 정한다. 부르는 쪽의 잠금(db.tx) 안에서 부른다. 넣은 이름을 돌려준다. */
export function insertSecretConnection(db: Db, shape: Row): string {
  const name = cleanName(freeName(db, secretNameBase(shape.preset as PresetName, String(shape.username)), PRESETS[shape.preset as PresetName].label));
  db.run(
    `INSERT INTO connections (id, name, preset, mail, calendar, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security, caldav_host, caldav_port, caldav_security, username, auth, permissions, status, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    shape.id, name, shape.preset, shape.mail, shape.calendar,
    shape.imap_host, shape.imap_port, shape.imap_security, shape.smtp_host, shape.smtp_port, shape.smtp_security, shape.caldav_host, shape.caldav_port, shape.caldav_security,
    shape.username, 'app_password', shape.permissions, 'ok', shape.created_at, shape.updated_at,
  );
  return name;
}

export function updateConnection(db: Db, store: SecretStore, ref: string, patch: ConnectionPatch, actor: string, at = now()): Row {
  noSecretFields(patch);
  checkInputTypes(patch);
  const r = rowOf(db, ref);
  const f = { preset: r.preset, auth: patch.auth ?? r.auth, mail: patch.mail ?? Boolean(r.mail), calendar: patch.calendar ?? Boolean(r.calendar) } as Fields;
  for (const k of KINDS) {
    const pr = patch as Row;
    f[`${k}_host`] = pr[`${k}_host`] !== undefined ? cleanHost(pr[`${k}_host`], k) : r[`${k}_host`];
    f[`${k}_port`] = pr[`${k}_port`] !== undefined ? cleanPort(pr[`${k}_port`], k) : r[`${k}_port`];
    f[`${k}_security`] = pr[`${k}_security`] !== undefined ? cleanSecurity(pr[`${k}_security`], k) : r[`${k}_security`];
    // 새로 적은 호스트에 보안 방식이 없으면 tls.
    if (f[`${k}_host`] && !f[`${k}_security`]) f[`${k}_security`] = 'tls';
    if (f[`${k}_host`] && !f[`${k}_port`]) f[`${k}_port`] = STD_PORT[k][f[`${k}_security`] as Security] ?? null;
  }
  validate(f);
  const name = patch.name !== undefined ? cleanName(patch.name) : r.name;
  if (name !== r.name && nameTaken(db, name, r.id)) throw new IrisError('name_taken', `이미 있는 이름입니다: ${name}`, 409);
  const perms = cleanPermissions({ ...DEFAULT_PERMISSIONS, ...parseJson<Row>(r.permissions, {}) } as Permissions, patch.permissions);
  const username = patch.username === undefined ? r.username : patch.username === null ? null : String(patch.username).trim() || null;
  let status: ConnStatus = r.status;
  // 로그인 방식을 바꾸면 예전 비밀값(앱 비밀번호 ↔ 갱신 토큰)은 새 방식에 쓸 수 없다 → 지우고 "로그인 필요".
  const authChanged = f.auth !== r.auth;
  if (authChanged) {
    // 진행 중인 OAuth 로그인을 먼저 그만둔다: 늦게 끝난 교환이 새 방식의 비밀값(앱 비밀번호) 자리에 갱신 토큰을 넣지 않게.
    // 세대 올림과 지움을 한 잠금(db.tx) 안에서: 다른 프로세스의 갱신이 그 사이를 읽지 못하게(oauth.ts 세대 설명 ①).
    db.tx(() => {
      if (r.auth === 'oauth') connectionAuthChanged(db, r.id, providerOf(r), `로그인 방식을 ${AUTH_KO[f.auth]}(으)로 바꿔 그만뒀습니다.`);
      store.delete(r.id);
    });
    if (status !== 'disabled') status = 'login_required';
  }
  if (patch.enabled === false) status = 'disabled';
  else if (patch.enabled === true && status === 'disabled') status = store.has(r.id) ? 'ok' : 'login_required';
  db.run(
    `UPDATE connections SET name = ?, mail = ?, calendar = ?, imap_host = ?, imap_port = ?, imap_security = ?, smtp_host = ?, smtp_port = ?, smtp_security = ?,
       caldav_host = ?, caldav_port = ?, caldav_security = ?, username = ?, auth = ?, permissions = ?, status = ?, updated_at = ? WHERE id = ?`,
    name, f.mail ? 1 : 0, f.calendar ? 1 : 0, f.imap_host, f.imap_port, f.imap_security, f.smtp_host, f.smtp_port, f.smtp_security,
    f.caldav_host, f.caldav_port, f.caldav_security, username, f.auth, JSON.stringify(perms), status, at, r.id,
  );
  emit(db, { type: 'connect.updated', actor, message: `연결 계정 고침: ${name}${name !== r.name ? ` (이전 이름 ${r.name})` : ''}`, data: { connection_id: r.id } });
  return getConnection(db, store, r.id);
}

/** 계정을 지운다. 보관소(키체인)의 비밀값을 먼저 지우고, 그게 실패하면 계정도 남겨 둔다(고아 항목이 남지 않게). */
export function removeConnection(db: Db, store: SecretStore, ref: string, actor: string): void {
  const r = rowOf(db, ref);
  db.tx(() => {
    if (r.auth === 'oauth') connectionAuthChanged(db, r.id, providerOf(r), '연결 계정을 지워 그만뒀습니다.');
    store.delete(r.id);
    db.run('DELETE FROM connections WHERE id = ?', r.id);
  });
  emit(db, { type: 'connect.removed', actor, message: `연결 계정 지움: ${r.name}`, data: { connection_id: r.id } });
}

/** 비밀값을 보관소에 넣는다. 꺼 두지 않았으면 상태가 "정상"이 된다(실제 로그인 확인은 접속하는 뒤 단계의 일). */
export function setConnectionSecret(db: Db, store: SecretStore, ref: string, secret: unknown, actor: string, at = now()): Row {
  const r = rowOf(db, ref);
  // OAuth 계정의 보관소 항목은 로그인이 받은 갱신 토큰이다. 손으로 넣지 않는다(로그인: oauth.ts).
  if (r.auth === 'oauth') throw new IrisError('oauth_login', `OAuth 계정은 비밀값을 손으로 넣지 않습니다. 로그인하세요: iris connect login "${r.name}" (또는 연결 계정 화면의 "로그인")`);
  store.set(r.id, checkSecret(secret));
  // 새 비밀값이면 새 실패 묶음이다: 로그인 실패 알림 표시와 일시적 오류의 대기를 되돌려 주기 동기화가 다시 돌고, 또 실패하면 다시 알린다.
  // (login_failed는 남겨 다음 성공 때 "로그인이 다시 됨"을 남긴다.)
  db.run(
    'UPDATE connections SET status = ?, login_notified = 0, sync_failures = 0, sync_next_at = NULL, mail_login_notified = 0, mail_sync_failures = 0, mail_sync_next_at = NULL, updated_at = ? WHERE id = ?',
    r.status === 'disabled' ? 'disabled' : 'ok', at, r.id,
  );
  emit(db, { type: 'connect.secret_set', actor, message: `연결 계정 비밀값 넣음: ${r.name}`, data: { connection_id: r.id } });
  return getConnection(db, store, r.id);
}

export function clearConnectionSecret(db: Db, store: SecretStore, ref: string, actor: string, at = now()): Row {
  const r = rowOf(db, ref);
  const had = store.delete(r.id);
  db.run('UPDATE connections SET status = ?, updated_at = ? WHERE id = ?', r.status === 'disabled' ? 'disabled' : 'login_required', at, r.id);
  if (had) emit(db, { type: 'connect.secret_removed', actor, message: `연결 계정 비밀값 지움: ${r.name}`, data: { connection_id: r.id } });
  return getConnection(db, store, r.id);
}

export const serverText = (c: Row, k: Kind): string | null => (c[`${k}_host`] ? `${c[`${k}_host`]}:${c[`${k}_port`]} (${c[`${k}_security`]})` : null);
