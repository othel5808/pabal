// 계정 추가 첫 화면의 서비스 목록(login-02, 계획 3.1 · 3.4): Google(로그인) · 네이버(앱 비밀번호) · Microsoft(준비 중) · 직접 입력.
// 화면이 이 목록을 그대로 그린다. 비밀값 · 클라이언트 ID 등 설정 값은 싣지 않는다(있는지 · 없는지만).
import type { Db } from '../core/db.ts';
import type { SecretStore } from './secrets.ts';
import { getOAuthClient, PROVIDERS, type ScopeInfo } from './oauth.ts';

export type ServiceMethod = 'oauth' | 'app_password' | 'manual';

export interface ConnectionService {
  id: 'google' | 'naver' | 'microsoft' | 'custom';
  label: string;
  method: ServiceMethod;
  /** 지금 바로 추가할 수 있는지. google은 클라이언트(ID · secret)가 있어야, microsoft는 늘 false. */
  ready: boolean;
  /** ready가 false인 까닭(쉬운 글). */
  reason: string | null;
  /** 준비 순서(사용자가 서비스 쪽에서 미리 할 일). */
  steps: string[];
  /** 준비 순서 · 서버 주소의 출처 설명. */
  source: string | null;
  /** 출처를 공식 문서로 확인했는지(네이버는 블로그 출처 — false). */
  verified: boolean | null;
  /** 한 줄 알림(예: Google 계정이 이미 있으면 Personal 클라이언트 안내). */
  note: string | null;
  /** google만: 클라이언트가 있는지(값은 싣지 않는다). */
  client?: { has_id: boolean; has_secret: boolean };
  /** google만: 같은 공급자의 OAuth 계정 수. */
  existing_accounts?: number;
  /** 기능별 요청 범위(oauth)와 까닭. 앱 비밀번호 서비스는 범위가 없어 까닭만. */
  features?: { calendar: { scope: string | null; why: string }; mail: { scope: string | null; why: string } };
  /** oauth만: 늘 요청하는 범위(로그인한 계정 확인). */
  identity_scopes?: ScopeInfo[];
}

/**
 * 네이버 준비 순서: 조사 문서(docs/research/connect-calendar-mail.md) 3.4 · 3.3에 있는 것만. 경로는 블로그 출처(미확인)다.
 */
export const NAVER_STEPS = [
  '네이버 2단계 인증을 켭니다(휴대폰 네이버 앱 필요). 애플리케이션 비밀번호를 만들려면 먼저 켜져 있어야 합니다.',
  '애플리케이션 비밀번호를 만듭니다: nid.naver.com → 보안설정 → 2단계 인증 관리 → 애플리케이션 비밀번호 관리 → 생성. 16자리이고 다시 볼 수 없으니 바로 붙여 넣으세요.',
  '메일을 쓰려면 네이버 메일 → 환경설정 → POP3/IMAP 설정 → IMAP/SMTP 사용함을 켭니다(기본은 꺼져 있습니다).',
  'Iris에 네이버 아이디와 앱 비밀번호를 넣습니다. Iris가 먼저 접속해 보고, 통과해야 계정을 만듭니다.',
];

export function connectionServices(db: Db, store: SecretStore): ConnectionService[] {
  const g = PROVIDERS.google;
  const client = getOAuthClient(db, store, 'google');
  const hasId = Boolean(client.client_id);
  const hasSecret = Boolean(client.has_secret);
  const presets = g.presets;
  const existing = (db.get<{ n: number }>(`SELECT count(*) AS n FROM connections WHERE auth = 'oauth' AND preset IN (${presets.map(() => '?').join(', ')})`, ...presets)?.n ?? 0) as number;
  return [
    {
      id: 'google', label: g.label, method: 'oauth',
      ready: hasId && hasSecret,
      reason: hasId && hasSecret ? null : `처음 한 번 OAuth 클라이언트(${!hasId ? 'ID · secret' : 'secret'})를 넣어야 합니다(아래 준비 순서).`,
      steps: [...g.steps], source: 'docs/research/connect-calendar-mail.md 1.5', verified: null,
      note: existing > 0 ? 'Personal 클라이언트는 만든 계정 하나만 로그인됩니다. 다른 Google 계정을 더하려면 클라이언트가 External이어야 합니다.' : null,
      client: { has_id: hasId, has_secret: hasSecret },
      existing_accounts: existing,
      features: { calendar: { scope: g.scopes.calendar.scope, why: g.scopes.calendar.why }, mail: { scope: g.scopes.mail.scope, why: g.scopes.mail.why } },
      identity_scopes: g.scopes.identity.map((s) => ({ ...s })),
    },
    {
      id: 'naver', label: '네이버', method: 'app_password', ready: true, reason: null,
      steps: [...NAVER_STEPS],
      source: '준비 경로 · 서버 주소는 블로그 출처입니다(미확인 — naver.com 공식 도움말을 확인하지 못했습니다). 화면 이름이 다르면 네이버 도움말을 따르세요.',
      verified: false, note: null,
      features: {
        calendar: { scope: null, why: '캘린더 읽기 · 쓰기(CalDAV). 앱 비밀번호는 범위를 나눌 수 없어 캘린더 전체에 접근합니다 — 에이전트의 쓰기는 연결 계정의 쓰기 권한을 따릅니다.' },
        mail: { scope: null, why: '메일 읽기(IMAP) · 보내기(SMTP). 앱 비밀번호는 메일 전체에 접근합니다 — 보내기는 Iris 안에서 늘 승인을 거칩니다.' },
      },
    },
    {
      id: 'microsoft', label: 'Microsoft', method: 'oauth', ready: false,
      reason: '메일 · 캘린더를 읽는 기능이 아직 없습니다(계획 단계 10).',
      steps: [], source: null, verified: null, note: null,
    },
    {
      id: 'custom', label: '직접 입력', method: 'manual', ready: true, reason: null,
      steps: [], source: null, verified: null, note: '서버 주소 · 아이디 · 로그인 방식을 직접 넣습니다(지금의 "연결 계정 추가").',
    },
  ];
}

