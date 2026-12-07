// "계정 추가" 창의 흐름(login-03, docs/login-accounts-plan.md 3절). React 없이 순수 TS — 시험에서 바로 불러 쓴다(바깥 의존 없음).
// 화면(pages/AddAccount.tsx)은 여기서 정한 화면만 그리고, 사용자의 동작 · 서버의 응답을 사건으로 넣는다.
//  서비스 고르기 → Google: [클라이언트 준비] → 기능 고르기 · "Google로 로그인" → 시작 중 → 기다림(자동 / 붙여넣기) → [계정 확인] → 결과
//                → 네이버: 준비 순서 · 아이디 · 앱 비밀번호 · 기능 → (실패면 같은 입력 화면) → 결과
//                → 직접 입력: 기존 "연결 계정 추가" 대화상자
// 비밀값(클라이언트 secret · 앱 비밀번호 · 돌아온 주소)은 이 흐름 상태에 들지 않는다 — 입력 칸이 보낼 때만 잠깐 든다.

export type ServiceId = 'google' | 'naver' | 'microsoft' | 'custom';
export type Feature = 'calendar' | 'mail';
export interface Features {
  calendar: boolean;
  mail: boolean;
}

/** GET /api/connection-services의 항목 하나(쓰는 것만). */
export interface ServiceLike {
  id: string;
  label: string;
  method: string;
  ready: boolean;
  reason: string | null;
}

export interface CheckErrorLike {
  kind?: string;
  kind_ko: string;
  message: string;
  next: string;
}

/** 로그인 직후 첫 동기화의 결과(서버 LoginCheck). */
export interface CheckLike {
  calendar?: { ok: boolean; calendars: { name: string; read_only: boolean }[]; skipped?: string; error?: CheckErrorLike };
  mail?: { ok: boolean; added: number; skipped?: string; error?: CheckErrorLike };
  error?: string;
}

/** GET /api/oauth-logins/:id의 응답(쓰는 것만). 코드 · 토큰은 없다. */
export interface LoginLike {
  id?: string;
  kind?: 'login' | 'signin';
  status: string;
  status_ko?: string;
  error?: string | null;
  account_email?: string | null;
  connection_id?: string | null;
  connection_name?: string | null;
  expires_at?: number;
  created?: boolean | null;
  features_changed?: { before: Features; after: Features } | null;
  check?: CheckLike | 'running' | null;
}

/** POST /api/connections/quick의 결과(쓰는 것만). */
export interface NaverResultLike {
  ok: boolean;
  created?: boolean;
  connection?: { id: string; name: string } | null;
  tests?: Partial<Record<Feature, { ok: boolean; error?: CheckErrorLike }>>;
  check?: CheckLike | null;
}

export type Screen =
  | 'closed' // 아직 열지 않음
  | 'pick' // 서비스 고르기
  | 'client' // Google: 클라이언트 준비(처음 한 번)
  | 'google' // Google: 기능 고르기 · "Google로 로그인"
  | 'starting' // 로그인 주소를 만드는 중
  | 'waiting' // 로그인을 기다림(자동 · 붙여넣기)
  | 'confirm' // 다시 로그인에서 다른 계정으로 로그인함 — 확인
  | 'result' // 결과(만든 · 바꾼 계정, 첫 동기화 / 실패 까닭)
  | 'naver' // 네이버: 안내 · 입력(실패 뒤에도 여기)
  | 'manual'; // 직접 입력(기존 대화상자)

export interface Flow {
  mode: 'add' | 'relogin';
  opened: boolean;
  service: ServiceId | null;
  services: ServiceLike[];
  /** Google OAuth 클라이언트가 준비됐는지(서비스 목록 · 넣기 성공). 한 번 참이면 이 창에서 다시 묻지 않는다. */
  clientReady: boolean;
  features: Features;
  starting: boolean;
  login: LoginLike | null;
  /** 네이버 추가의 마지막 결과(성공이면 결과 화면, 실패면 입력 화면에 까닭). */
  naver: NaverResultLike | null;
  /** 네이버: 같은 아이디의 계정이 이미 있다(409). */
  naverExists: boolean;
  /** 화면 위에 보일 오류(요청 실패). 다음 사용자 동작에서 지운다. */
  error: string | null;
}

export type FlowEvent =
  // 사용자 걸음
  | { type: 'open' } // "계정 추가"
  | { type: 'pick'; service: ServiceId }
  | { type: 'client_id' }
  | { type: 'client_secret' }
  | { type: 'client_submit' }
  | { type: 'feature'; key: Feature; on: boolean }
  | { type: 'signin' } // "Google로 로그인"
  | { type: 'provider_login' } // 공급자 화면의 로그인 · 동의(Iris 밖, 1걸음)
  | { type: 'paste_input' }
  | { type: 'paste_submit' }
  | { type: 'confirm'; accept: boolean }
  | { type: 'retry' }
  | { type: 'back' }
  | { type: 'naver_id' }
  | { type: 'naver_secret' }
  | { type: 'naver_submit' }
  // 서버 응답
  | { type: 'services'; services: ServiceLike[] }
  | { type: 'client_saved' }
  | { type: 'login'; login: LoginLike }
  | { type: 'naver_result'; result: NaverResultLike }
  | { type: 'naver_error'; message: string; exists: boolean }
  | { type: 'error'; message: string };

const USER = new Set<FlowEvent['type']>([
  'open', 'pick', 'client_id', 'client_secret', 'client_submit', 'feature', 'signin', 'provider_login', 'paste_input', 'paste_submit', 'confirm', 'retry', 'back',
  'naver_id', 'naver_secret', 'naver_submit',
]);

/** 사용자가 하는 걸음인지(누르기 · 입력 하나, 공급자 화면의 로그인 · 동의 하나). 걸음 수는 이것만 센다. */
export function isUserStep(e: FlowEvent): boolean {
  return USER.has(e.type);
}

/** 사용자 걸음마다 그 걸음을 할 수 있는 화면. */
const ALLOWED: Partial<Record<FlowEvent['type'], Screen[]>> = {
  open: ['closed'],
  pick: ['pick'],
  client_id: ['client'],
  client_secret: ['client'],
  client_submit: ['client'],
  feature: ['google', 'naver'],
  signin: ['google'],
  provider_login: ['waiting'],
  paste_input: ['waiting'],
  paste_submit: ['waiting'],
  confirm: ['confirm'],
  retry: ['result'],
  back: ['client', 'google', 'naver', 'result', 'manual'],
  naver_id: ['naver'],
  naver_secret: ['naver'],
  naver_submit: ['naver'],
};

const ACTIVE = new Set(['waiting', 'exchanging']);
const FINISHED = new Set(['done', 'failed', 'expired', 'cancelled']);

/** 서비스를 고를 수 있는지: 준비됐거나, Google(클라이언트는 같은 창에서 넣는다). Microsoft는 준비 중이라 못 고른다. */
export function pickable(s: ServiceLike): boolean {
  return s.ready || s.id === 'google';
}

const BASE: Omit<Flow, 'mode' | 'services' | 'clientReady'> = {
  opened: false, service: null, features: { calendar: true, mail: true }, starting: false, login: null, naver: null, naverExists: false, error: null,
};

/** 계정 추가 흐름(닫힌 상태). "계정 추가"를 누르면 'open'. */
export function initialFlow(services: ServiceLike[] = []): Flow {
  return { ...BASE, mode: 'add', services, clientReady: googleReady(services) };
}

/** 기존 OAuth 계정의 "로그인" · "다시 로그인": 창을 열자마자 로그인을 시작한다(같은 기다림 · 결과 화면). */
export function reloginFlow(): Flow {
  return { ...BASE, mode: 'relogin', opened: true, service: 'google', services: [], clientReady: true, starting: true };
}

function googleReady(services: ServiceLike[]): boolean {
  return Boolean(services.find((s) => s.id === 'google')?.ready);
}

/** 지금 보일 화면. */
export function screenOf(f: Flow): Screen {
  if (!f.opened) return 'closed';
  if (!f.service) return 'pick';
  if (f.service === 'custom') return 'manual';
  if (f.service === 'naver') return f.naver?.ok ? 'result' : 'naver';
  if (f.service !== 'google') return 'pick';
  if (!f.clientReady) return 'client';
  if (f.login) {
    if (ACTIVE.has(f.login.status)) return 'waiting';
    if (f.login.status === 'confirm') return 'confirm';
    return 'result';
  }
  return f.starting ? 'starting' : 'google';
}

/** 사건 하나를 넣어 다음 흐름을 돌려준다. 그 화면에서 할 수 없는 사용자 걸음이면 던진다. */
export function run(f: Flow, e: FlowEvent): Flow {
  const at = screenOf(f);
  const allowed = ALLOWED[e.type];
  if (allowed && !allowed.includes(at)) throw new Error(`이 화면(${at})에서는 할 수 없습니다: ${e.type}`);
  const g: Flow = isUserStep(e) ? { ...f, error: null } : { ...f };
  switch (e.type) {
    case 'open':
      return { ...g, opened: true };
    case 'pick': {
      const s = f.services.find((x) => x.id === e.service);
      if (!s || !pickable(s)) throw new Error(`이 서비스는 지금 고를 수 없습니다: ${e.service}${s?.reason ? ` — ${s.reason}` : ''}`);
      return { ...g, service: e.service, login: null, naver: null, naverExists: false, starting: false };
    }
    case 'feature': {
      return { ...g, features: { ...f.features, [e.key]: e.on } };
    }
    case 'signin':
      if (!f.features.calendar && !f.features.mail) throw new Error('캘린더와 메일 중 하나 이상을 골라야 합니다.');
      return { ...g, starting: true, login: null };
    case 'retry':
      // 결과(실패)에서 다시: Google은 기능 고르기로, 다시 로그인은 바로 새로 시작.
      return f.mode === 'relogin' ? { ...g, login: null, starting: true } : { ...g, login: null, starting: false };
    case 'back':
      if (f.mode === 'relogin') return g;
      return { ...g, service: null, login: null, naver: null, naverExists: false, starting: false };
    case 'naver_submit':
      return { ...g, naverExists: false };
    case 'services':
      return { ...g, services: e.services, clientReady: f.clientReady || googleReady(e.services) };
    case 'client_saved':
      return { ...g, clientReady: true };
    case 'login':
      // 그만둔 뒤(창을 닫음 · 다시 시작) 늦게 온 응답은 버린다.
      if (f.service !== 'google') return f;
      if (f.login?.id && e.login.id && f.login.id !== e.login.id) return f;
      if (!f.login && !f.starting) return f;
      return { ...g, starting: false, login: e.login };
    case 'naver_result':
      return { ...g, naver: e.result, naverExists: false };
    case 'naver_error':
      return { ...g, naver: null, naverExists: e.exists, error: e.message };
    case 'error':
      return { ...g, starting: false, error: e.message };
    default:
      // 입력 · 클라이언트 넣기 누름 · 공급자 로그인 · 붙여넣기 · 확인: 화면은 그대로(서버 응답이 바꾼다).
      return g;
  }
}

/** 상태를 계속 읽어야 하는지: 기다리는 중이거나, 끝났지만 첫 동기화가 도는 중. */
export function shouldPoll(l: LoginLike | null): boolean {
  if (!l) return false;
  if (!FINISHED.has(l.status)) return true;
  return l.status === 'done' && l.check === 'running';
}

/** 그만두기(DELETE)가 필요한 로그인인지(창을 닫을 때). */
export function cancellable(l: LoginLike | null): boolean {
  return Boolean(l && (ACTIVE.has(l.status) || l.status === 'confirm'));
}

const FEATURE_KO: Record<Feature, string> = { calendar: '캘린더', mail: '메일' };
const featureText = (x: Features) => (['calendar', 'mail'] as const).filter((k) => x[k]).map((k) => FEATURE_KO[k]).join(' · ') || '없음';

export interface Outcome {
  tone: 'success' | 'error';
  title: string;
  detail?: string;
}

/** 결과 화면의 제목: 새 계정 · 기존 계정 · 다시 로그인 · 실패. 실패면 계정을 만들었다고 하지 않는다. */
export function loginOutcome(l: LoginLike): Outcome {
  const name = l.connection_name ?? l.account_email ?? '';
  if (l.status === 'done') {
    if (l.kind === 'signin' && l.created === true) return { tone: 'success', title: `새 계정 “${name}”을(를) 만들었습니다` };
    if (l.kind === 'signin' && l.created === false) {
      const ch = l.features_changed;
      return {
        tone: 'success',
        title: `기존 계정 “${name}”의 로그인을 바꿨습니다`,
        detail: ch ? `쓰는 기능을 바꿨습니다 — 전: ${featureText(ch.before)}, 지금: ${featureText(ch.after)}` : undefined,
      };
    }
    return { tone: 'success', title: `“${name}”에 로그인했습니다${l.account_email && l.account_email !== name ? ` (${l.account_email})` : ''}` };
  }
  const label = l.status_ko ?? l.status;
  return {
    tone: 'error',
    title: l.kind === 'signin' ? `${label} — 계정을 만들지 않았습니다` : `${label} — 로그인하지 못했습니다`,
    detail: l.error ?? undefined,
  };
}

export interface CheckLine {
  /** null: 아직 도는 중. */
  ok: boolean | null;
  title: string;
  detail?: string;
  next?: string;
}

/** 첫 동기화 결과 → 줄들(캘린더 n개 · 메일 n통, 또는 실패 종류 · 까닭 · 다음에 할 일). */
export function checkSummary(c: CheckLike | 'running' | null | undefined): CheckLine[] {
  if (c === 'running') return [{ ok: null, title: '첫 동기화를 하는 중…' }];
  if (!c) return [];
  const out: CheckLine[] = [];
  if (c.error) out.push({ ok: false, title: '첫 동기화를 돌리지 못했습니다', detail: c.error });
  const fail = (what: string, r: { skipped?: string; error?: CheckErrorLike }): CheckLine =>
    r.error ? { ok: false, title: `${what}: ${r.error.kind_ko}`, detail: r.error.message, next: r.error.next } : { ok: false, title: `${what}: 건너뜀`, detail: r.skipped };
  if (c.calendar) {
    const r = c.calendar;
    if (r.ok) {
      const names = r.calendars.map((x) => `${x.name}${x.read_only ? '(읽기 전용)' : ''}`).join(', ');
      out.push(names ? { ok: true, title: `캘린더 ${r.calendars.length}개`, detail: names } : { ok: true, title: '캘린더 0개 — 보이는 캘린더가 없습니다' });
    } else out.push(fail('캘린더', r));
  }
  if (c.mail) out.push(c.mail.ok ? { ok: true, title: `메일 ${c.mail.added}통을 가져왔습니다` } : fail('메일', c.mail));
  return out;
}

/** 첫 동기화가 하나라도 실패했는지("이 계정 지우기"를 보일지). */
export function checkFailed(c: CheckLike | 'running' | null | undefined): boolean {
  return checkSummary(c).some((x) => x.ok === false);
}

/** 네이버 추가 실패의 기능별 까닭과 다음에 할 일. */
export function naverFailures(r: NaverResultLike): { feature: string; title: string; detail: string; next: string }[] {
  const out: { feature: string; title: string; detail: string; next: string }[] = [];
  for (const k of ['calendar', 'mail'] as const) {
    const t = r.tests?.[k];
    if (t && !t.ok) out.push({ feature: FEATURE_KO[k], title: t.error?.kind_ko ?? '접속 실패', detail: t.error?.message ?? '', next: t.error?.next ?? '' });
  }
  return out;
}

/** 같은 미리 설정 · 같은 아이디의 계정(대소문자 · 앞뒤 빈칸 무시). 없으면 null. */
export function existingAccount<T extends { preset?: string; username?: string | null }>(conns: T[], preset: string, username: string): T | null {
  const u = username.trim().toLowerCase();
  if (!u) return null;
  return conns.find((c) => c.preset === preset && String(c.username ?? '').trim().toLowerCase() === u) ?? null;
}

/** 남은 시간("2분 5초"). */
export function remainingText(expiresAt: number, now: number): string {
  const s = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}분 ${s % 60}초` : `${s}초`;
}
