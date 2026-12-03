// 앱 비밀번호로 한 번에 추가(login-02): 아이디 + 앱 비밀번호만 받아, 먼저 접속 시험을 하고 통과해야 계정을 만든다(계획 3.3 · 6절 2).
//  1) 입력 검사(아이디 · 기능 하나 이상 · checkSecret). 서버 주소는 미리 설정(naver) 또는 받은 값(custom).
//  2) 저장하지 않은 계정 모양과 받은 비밀값으로, 켠 기능마다 접속 시험(캘린더 목록 · IMAP 로그인 · 메일함 목록). 시험 중에 DB · 보관소에 아무것도 쓰지 않는다.
//  3) 하나라도 실패하면 만들지 않고 기능별 결과(종류 · 쉬운 글 · 다음에 할 일 — 비밀값을 지운 글)를 돌려준다.
//  4) 통과하면 한 잠금(db.tx) 안에서: 같은 미리 설정 · 같은 아이디의 계정이 있으면 거절(409), 없으면 보관소에 넣고 행을 넣는다(보관소에 넣다 실패하면 행도 없다).
//  5) 만든 뒤 첫 동기화를 login-01의 실행 고리(oauth.ts getSigninRuntime().afterLogin)로 돌려 결과에 싣는다. 실행 고리가 없으면 check는 null.
// 비밀값은 보관소에만 둔다: 돌려주는 값 · 이벤트 · 오류 글에 넣지 않는다.
import type { Db, Row } from '../core/db.ts';
import { IrisError } from '../core/util.ts';
import { emit } from '../core/events.ts';
import { checkSecret, type SecretStore } from './secrets.ts';
import { getConnection, insertSecretConnection, PRESETS, sameUsername, secretConnectionShape, type PresetName, type SecretConnectionInput } from './accounts.ts';
import { testCalendarShape } from './calendar.ts';
import { testMailShape } from './mail.ts';
import { getSigninRuntime, type LoginCheck } from './oauth.ts';
import type { AdapterFactory, CalendarErrorKind } from './adapter.ts';
import type { MailAdapterFactory } from './mail-adapter.ts';

/** 한 번에 추가를 받는 미리 설정: 앱 비밀번호로 붙는 곳. 이번 화면 · CLI는 naver만 쓴다. */
export const QUICK_PRESETS: readonly PresetName[] = ['naver', 'custom'];

export interface QuickAddInput {
  preset: PresetName;
  username: unknown;
  calendar?: unknown;
  mail?: unknown;
  /** 앱 비밀번호. 시험 · 보관소에만 쓴다. */
  secret: unknown;
  /** custom의 서버 주소(naver는 미리 설정을 쓴다 — 주면 거절). */
  servers?: SecretConnectionInput['servers'];
}

export interface QuickTestError {
  kind: CalendarErrorKind;
  kind_ko: string;
  message: string;
  next: string;
}

/** 기능 하나의 접속 시험 결과. */
export interface QuickFeatureTest {
  ok: boolean;
  /** 접속한 서버(호스트:포트 · 주소). */
  server: string | null;
  calendars?: { name: string; read_only: boolean }[];
  mailboxes?: { path: string; name: string; special_use: string | null }[];
  error?: QuickTestError;
}

/** 한 번에 추가의 결과(API · CLI가 그대로 보인다). */
export interface QuickAddResult {
  /** 계정을 만들었는지(= 켠 기능의 접속 시험이 모두 통과했는지). */
  ok: boolean;
  created: boolean;
  /** 만든 계정(listConnections와 같은 모양, 비밀값 없음). 못 만들었으면 null. */
  connection: Row | null;
  /** 켠 기능만. */
  tests: { calendar?: QuickFeatureTest; mail?: QuickFeatureTest };
  /** 첫 동기화 결과(login-01의 LoginCheck). 못 만들었거나 실행 고리가 없으면 null. */
  check: LoginCheck | null;
}

const testServers = new Map<PresetName, NonNullable<SecretConnectionInput['servers']>>();

/** 시험(IRIS_TEST=1)에서만: 그 미리 설정의 서버 주소를 이 값(이 컴퓨터 안의 가짜 서버)으로. null이면 되돌린다. */
export function setQuickServersForTest(preset: PresetName, servers: SecretConnectionInput['servers'] | null): void {
  if (process.env.IRIS_TEST !== '1') throw new IrisError('test_only', '시험(IRIS_TEST=1)에서만 바꿀 수 있습니다.');
  if (servers) testServers.set(preset, servers);
  else testServers.delete(preset);
}

function featureFlag(v: unknown, name: string): boolean {
  if (v === undefined || v === null) return true;
  if (typeof v === 'boolean') return v;
  throw new IrisError('bad_connection', `${name}은(는) true 또는 false입니다.`);
}

/** 한 번에 추가의 실패에서 다음에 할 일(아직 계정이 없으므로 기존 계정 명령 대신 다시 추가하는 길을 적는다). */
function nextStep(kind: CalendarErrorKind, feature: 'calendar' | 'mail', preset: PresetName): string {
  const naver = preset === 'naver';
  if (kind === 'auth') {
    if (feature === 'mail') {
      return naver
        ? '아이디와 앱 비밀번호를 확인하고, 네이버 메일 → 환경설정 → POP3/IMAP 설정 → IMAP/SMTP 사용함을 켰는지 보세요(기본은 꺼져 있습니다). 메일을 쓰지 않으려면 메일을 끄고 다시 추가하세요.'
        : '아이디와 앱 비밀번호를 확인하고, 서비스의 메일 설정에서 IMAP 사용을 켰는지 보세요. 메일을 쓰지 않으려면 메일을 끄고 다시 추가하세요.';
    }
    return naver
      ? '아이디와 앱 비밀번호를 확인하세요. 네이버 2단계 인증이 켜져 있어야 하고, 일반 비밀번호가 아니라 애플리케이션 비밀번호를 넣어야 합니다. 캘린더를 쓰지 않으려면 캘린더를 끄고 다시 추가하세요.'
      : '아이디와 앱 비밀번호를 확인하세요. 캘린더를 쓰지 않으려면 캘린더를 끄고 다시 추가하세요.';
  }
  if (kind === 'transient') return '서버에 닿지 못했습니다. 네트워크를 확인하고 잠시 뒤 다시 추가하세요.';
  if (kind === 'rejected') return feature === 'mail' ? '서버가 거절했습니다. 서비스 설정에서 IMAP 접근을 켰는지 확인하세요.' : '서버가 거절했습니다. 이 계정에 캘린더(CalDAV) 권한이 있는지 확인하세요.';
  return feature === 'mail' ? '위 오류 글을 확인하세요. 메일을 끄고 캘린더만 추가할 수도 있습니다.' : '위 오류 글을 확인하세요. 캘린더를 끄고 메일만 추가할 수도 있습니다.';
}

/**
 * 앱 비밀번호로 한 번에 추가한다. 입력이 틀리면 던지고(400), 같은 아이디의 계정이 있으면 던진다(409).
 * 접속 시험이 실패하면 던지지 않고 ok: false 결과를 돌려준다(계정 · 보관소 항목 없음).
 */
export async function addAccountWithSecret(
  db: Db,
  store: SecretStore,
  input: QuickAddInput,
  actor: string,
  opts: { adapters?: AdapterFactory; mailAdapters?: MailAdapterFactory } = {},
): Promise<QuickAddResult> {
  const preset = input.preset;
  if (!QUICK_PRESETS.includes(preset)) throw new IrisError('bad_connection', `한 번에 추가는 앱 비밀번호 서비스(${QUICK_PRESETS.join(' | ')})만 됩니다: ${String(preset)}. Google은 로그인으로 추가하세요.`);
  if (preset !== 'custom' && input.servers) throw new IrisError('bad_connection', `${PRESETS[preset].label}의 서버 주소는 미리 설정을 씁니다(직접 입력은 custom).`);
  const features = { calendar: featureFlag(input.calendar, 'calendar'), mail: featureFlag(input.mail, 'mail') };
  if (!features.calendar && !features.mail) throw new IrisError('bad_connection', '캘린더와 메일 중 하나 이상을 골라야 합니다.');
  const username = typeof input.username === 'string' ? input.username : '';
  const servers = preset === 'custom' ? input.servers ?? null : testServers.get(preset) ?? null;
  // 모양(서버 주소 · 아이디 검사)을 먼저: 아이디가 없으면 비밀값을 보기 전에 거절한다.
  const shape = secretConnectionShape({ preset, username, mail: features.mail, calendar: features.calendar, servers });
  const secret = checkSecret(input.secret);
  const dupMessage = (c: Row) =>
    `같은 아이디(${c.username})의 계정이 이미 있습니다("${c.name}"). 새로 만들지 않았습니다 — 앱 비밀번호를 바꾸려면 그 계정의 "앱 비밀번호 바꾸기"(iris connect secret "${c.name}")를 쓰세요.`;
  // 시험 전에도 한 번 본다(쓸데없이 서버에 붙지 않게). 잠금 안에서 다시 본다.
  const before = sameUsername(db, preset, shape.username);
  if (before) throw new IrisError('connection_exists', dupMessage(before), 409);

  // ── 접속 시험(저장하지 않은 모양 + 받은 비밀값). DB · 보관소에 쓰지 않는다. ──
  const tests: QuickAddResult['tests'] = {};
  const errorOf = (e: { kind: CalendarErrorKind; kind_ko: string; message: string } | undefined, f: 'calendar' | 'mail'): QuickTestError | undefined =>
    e ? { kind: e.kind, kind_ko: e.kind_ko, message: e.message, next: nextStep(e.kind, f, preset) } : undefined;
  if (features.calendar) {
    const r = await testCalendarShape(db, shape, () => secret, { adapters: opts.adapters });
    tests.calendar = r.ok
      ? { ok: true, server: r.server, calendars: r.calendars.map((c) => ({ name: c.name, read_only: c.read_only })) }
      : { ok: false, server: r.server, error: errorOf(r.error, 'calendar') };
  }
  if (features.mail) {
    const r = await testMailShape(db, shape, () => secret, { adapters: opts.mailAdapters });
    tests.mail = r.ok ? { ok: true, server: r.server, mailboxes: r.mailboxes } : { ok: false, server: r.server, error: errorOf(r.error, 'mail') };
  }
  if ((tests.calendar && !tests.calendar.ok) || (tests.mail && !tests.mail.ok)) return { ok: false, created: false, connection: null, tests, check: null };

  // ── 만들기: 겹침 확인 · 보관소 넣기 · 행 넣기를 한 잠금 안에서. ──
  let putInStore = false;
  let name: string;
  try {
    name = db.tx(() => {
      const dup = sameUsername(db, preset, shape.username);
      if (dup) throw new IrisError('connection_exists', dupMessage(dup), 409);
      try {
        store.set(shape.id, secret);
      } catch (e) {
        throw new IrisError('secret_store_failed', `앱 비밀번호를 보관소에 넣지 못해 계정을 만들지 않았습니다 — ${String((e as Error)?.message ?? e).split(secret).join('***').slice(0, 200)}`, 500);
      }
      putInStore = true;
      return insertSecretConnection(db, shape);
    });
  } catch (e) {
    // 잠금이 행을 되돌렸다. 넣은 보관소 항목도 지운다(남지 않게).
    if (putInStore) {
      try {
        store.delete(shape.id);
      } catch {
        // 지우지 못하면 남는다 — 계정 행이 없어 쓰이지 않는다.
      }
    }
    throw e;
  }
  const label = preset === 'naver' ? '네이버' : PRESETS[preset].label;
  emit(db, { type: 'connect.added', actor, message: `연결 계정 추가: ${name} (${label} — 앱 비밀번호, 접속 시험 통과)`, data: { connection_id: shape.id } });

  // ── 첫 동기화(login-01의 실행 고리). 실패는 기존 처리(상태 · 확인함 · 대기)를 탄다. 계정은 지우지 않는다(계획 6절 2). ──
  const rt = getSigninRuntime();
  let check: LoginCheck | null = null;
  if (rt) {
    check = await rt.afterLogin({ db, store, connectionId: shape.id, features, actor })
      .catch((e): LoginCheck => ({ error: `첫 동기화를 돌리지 못했습니다: ${String((e as Error)?.message ?? e).split(secret).join('***').slice(0, 200)}` }));
  }
  return { ok: true, created: true, connection: getConnection(db, store, shape.id), tests, check };
}
