// iris connect: 캘린더 · 메일 서버에 붙을 연결 계정(여러 개). 저장 · 고치기는 서버에 접속하지 않는다.
// `iris connect test <이름>`만 실제로 접속해 본다(사용자가 실제 계정을 붙일 때): 캘린더를 켰으면 캘린더 목록, 메일을 켰으면 IMAP 로그인 · 메일함 목록.
// 비밀값은 `iris connect secret <이름>`으로만 받는다 — 화면에 보이지 않게 입력받아 키체인에 넣는다. 명령줄 인자로는 받지 않는다.
// OAuth(5b단계 — Google): `iris connect oauth-client google`(클라이언트 ID · secret), `iris connect login <이름>`(로그인), `iris connect logout <이름>`.
// 로그인은 이 CLI 프로세스 안에서 돈다: 루프백 수신기를 열고 주소를 보여 준 뒤, 루프백으로 오거나 표준 입력에 돌아온 주소가 붙여 넣어질 때까지 기다린다.
// 코드 · 토큰 · secret · PKCE 값은 출력하지 않는다(로그인 주소에는 state · code_challenge가 들어간다 — 공개해도 되는 값).
import type { Db, Row } from '../core/db.ts';
import { IrisError, fmtTime } from '../core/util.ts';
import {
  addConnection, clearConnectionSecret, getConnection, listConnections, removeConnection, setConnectionSecret, updateConnection, serverText,
  AUTH_KO, PERM_ACTIONS, PERM_ACTION_KO, PERM_LEVEL_KO, PRESETS, STATUS_KO, type ConnectionInput, type ConnectionPatch, type AuthMethod, type ConnStatus, type PermAction, type PermLevel, type PresetName,
} from '../connect/accounts.ts';
import { defaultSecretStore, type SecretStore } from '../connect/secrets.ts';
import { testCalendarConnection, type ConnectionTestResult } from '../connect/calendar.ts';
import { testMailConnection, type MailTestResult } from '../connect/mail.ts';
import { onOff, type Cli } from './extra.ts';
import { createInterface } from 'node:readline';
import {
  getOAuthClient, setOAuthClient, clearOAuthClient, startLogin, startSignin, pasteLogin, confirmLogin, cancelLogin, waitLogin, waitLoginCheck, loginStatus, logoutConnection,
  getSigninRuntime, setSigninRuntime, setSigninServersForTest, PROVIDERS, DEFAULT_LOGIN_TIMEOUT_MS,
  type OAuthProvider, type LoginView, type LoginCheck,
} from '../connect/oauth.ts';
import { firstSyncAfterLogin } from '../connect/signin-sync.ts';
import { addAccountWithSecret, setQuickServersForTest, type QuickFeatureTest } from '../connect/quick-add.ts';
import { NAVER_STEPS } from '../connect/services.ts';

/** 여러 번 줄 수 있는 옵션(--user 등)은 마지막 값을 쓴다. */
const flag = (x: Cli, k: string): string | undefined => {
  const v = x.a.flags[k];
  return typeof v === 'string' ? v : Array.isArray(v) ? v.at(-1) : undefined;
};
const flags = (x: Cli, k: string): string[] => {
  const v = x.a.flags[k];
  return Array.isArray(v) ? v : typeof v === 'string' ? [v] : [];
};

const AUTH_FLAG: Record<string, AuthMethod> = { 'app-password': 'app_password', app_password: 'app_password', oauth: 'oauth' };
const SECRET_FLAGS = ['password', 'secret', 'token', 'app-password', 'client-secret', 'refresh-token', 'access-token', 'code'];

/** 서버 옵션: --imap <호스트>[:<포트>] · --imap-port · --imap-security (smtp · caldav도 같다). "none"이면 비운다. */
function serverFlags(x: Cli): Row {
  const out: Row = {};
  for (const k of ['imap', 'smtp', 'caldav']) {
    const v = flag(x, k);
    if (v !== undefined) {
      if (v === '' || v === 'none') {
        out[`${k}_host`] = null;
        out[`${k}_port`] = null;
        out[`${k}_security`] = null;
      } else {
        // <호스트>[:<포트>]. IPv6는 [::1]:8443처럼 대괄호로 묶어 포트를 붙이고, 대괄호 없이 콜론이 둘 이상이면(::1) 통째로 호스트다.
        const t = v.trim();
        const m = /^(\[[^\]]*\]|[^:]*)(?::(\d+))?$/.exec(t);
        out[`${k}_host`] = m ? m[1] : t;
        if (m?.[2]) out[`${k}_port`] = Number(m[2]);
      }
    }
    const port = flag(x, `${k}-port`);
    if (port !== undefined) out[`${k}_port`] = port;
    const sec = flag(x, `${k}-security`);
    if (sec !== undefined) out[`${k}_security`] = sec;
  }
  return out;
}

/** --perm <동작>=auto|approve|deny (여러 번), 또는 --perm default. */
function permFlags(x: Cli): Partial<Record<PermAction, PermLevel>> | 'default' | undefined {
  const items = flags(x, 'perm');
  if (!items.length) return undefined;
  if (items.includes('default')) return 'default';
  const out: Row = {};
  for (const it of items) {
    const m = /^([a-z_]+)=([a-z]+)$/.exec(it.trim());
    if (!m) throw new IrisError('bad_args', `--perm 은 <동작>=auto|approve|deny 꼴입니다: ${it}. 동작: ${PERM_ACTIONS.join(' · ')}`);
    out[m[1]!] = m[2];
  }
  return out;
}

function commonFlags(x: Cli): Row {
  const auth = flag(x, 'auth');
  if (auth !== undefined && !AUTH_FLAG[auth]) throw new IrisError('bad_args', '--auth 는 app-password 또는 oauth 입니다.');
  const user = flag(x, 'user');
  return {
    ...serverFlags(x),
    ...(user !== undefined ? { username: user === '' || user === 'none' ? null : user } : {}),
    ...(auth !== undefined ? { auth: AUTH_FLAG[auth] } : {}),
    mail: onOff(flag(x, 'mail'), 'mail'),
    calendar: onOff(flag(x, 'calendar'), 'calendar'),
    permissions: permFlags(x),
  };
}

const drop = (o: Row): Row => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/**
 * 비밀값을 받는다. 터미널이면 글자를 화면에 보이지 않게 두 번 받아 맞춰 보고, 터미널이 아니면 표준 입력의 첫 줄을 읽는다.
 */
async function readSecret(prompt: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const c of stdin) {
      chunks.push(c as Buffer);
      if (Buffer.concat(chunks).includes(0x0a)) break;
    }
    return Buffer.concat(chunks).toString('utf8').split(/\r?\n/)[0] ?? '';
  }
  const once = (label: string) =>
    new Promise<string>((resolve, reject) => {
      process.stderr.write(label);
      let buf = '';
      stdin.setRawMode(true);
      stdin.resume();
      stdin.setEncoding('utf8');
      const done = (err: Error | null) => {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.off('data', onData);
        process.stderr.write('\n');
        if (err) reject(err);
        else resolve(buf);
      };
      const onData = (s: string) => {
        for (const ch of s) {
          if (ch === '\r' || ch === '\n') return done(null);
          if (ch === '\u0003' || ch === '\u0004') return done(new IrisError('cancelled', '입력을 그만뒀습니다.'));
          if (ch === '\u007f' || ch === '\b') buf = buf.slice(0, -1);
          else buf += ch;
        }
      };
      stdin.on('data', onData);
    });
  const first = await once(prompt);
  const again = await once('한 번 더: ');
  if (first !== again) throw new IrisError('bad_secret', '두 번 넣은 값이 다릅니다. 다시 하세요.');
  return first;
}

type LineInput = NodeJS.ReadableStream & { isTTY?: boolean; setRawMode?: (on: boolean) => unknown };

/**
 * 로그인 중 표준 입력을 줄 단위로 받는다. 터미널이면 raw 모드로 에코를 끈다 — 붙여 넣은 주소 · 인증 코드가 화면과 터미널 기록에 남지 않는다.
 * 받은 줄은 내용 없이 "받았습니다"만 알린다. raw 모드에서는 Ctrl-C가 신호로 오지 않으므로 onCancel을 부른다.
 * 터미널이 아니면(파이프) 에코가 없으므로 줄을 그대로 읽는다.
 */
export function readInputLines(input: LineInput, h: { write: (s: string) => void; onLine: (line: string) => void; onCancel: () => void }): { close: () => void } {
  if (!input.isTTY || typeof input.setRawMode !== 'function') {
    const rl = createInterface({ input, terminal: false });
    rl.on('line', (l) => h.onLine(l));
    return { close: () => rl.close() };
  }
  const setRaw = input.setRawMode.bind(input);
  setRaw(true);
  input.setEncoding('utf8');
  input.resume();
  let buf = '';
  let closed = false;
  const onData = (chunk: string | Buffer) => {
    // 괄호 붙여넣기 표시(ESC[200~ · ESC[201~)는 버린다.
    const s = String(chunk).replace(/\u001b\[20[01]~/g, '');
    for (const ch of s) {
      if (closed) return;
      if (ch === '\r' || ch === '\n') {
        const line = buf;
        buf = '';
        if (line.trim()) h.write(`(입력을 받았습니다 — ${line.trim().length}자, 화면에는 보이지 않음)\n`);
        h.onLine(line);
      } else if (ch === '\u0003' || ch === '\u0004') h.onCancel();
      else if (ch === '\u007f' || ch === '\b') buf = buf.slice(0, -1);
      else if (ch >= ' ') buf += ch;
    }
  };
  input.on('data', onData);
  return {
    close: () => {
      if (closed) return;
      closed = true;
      input.off('data', onData);
      setRaw(false);
      input.pause();
    },
  };
}

const secretText = (c: Row) => (c.auth === 'oauth' ? (c.has_secret ? '로그인됨' : '로그인 안 됨') : c.has_secret ? '있음' : '없음');

function permLine(c: Row): string {
  return PERM_ACTIONS.map((a) => `${PERM_ACTION_KO[a]} ${PERM_LEVEL_KO[c.permissions[a] as PermLevel]}`).join(' · ');
}

export async function connectCmd(db: Db, x: Cli, store: SecretStore = defaultSecretStore()): Promise<void> {
  const [sub, ref] = x.a._.slice(1);
  const secretFlag = SECRET_FLAGS.find((k) => x.a.flags[k] !== undefined);
  if (secretFlag) {
    throw new IrisError('bad_args', sub === 'new'
      ? `비밀값은 명령줄 인자(--${secretFlag})로 받지 않습니다(다른 프로세스가 볼 수 있다). --${secretFlag} 없이 다시 하면 화면에 보이지 않게 묻습니다(터미널이 아니면 표준 입력 한 줄).`
      : `비밀값은 명령줄 인자(--${secretFlag})로 받지 않습니다(다른 프로세스가 볼 수 있다). 계정을 만든 뒤 iris connect secret <이름> 으로 넣으세요.`);
  }
  const status = (c: Row) => (c.status === 'ok' ? x.c('32', STATUS_KO.ok) : c.status === 'disabled' ? x.dim(STATUS_KO.disabled) : x.c('33', STATUS_KO[c.status as ConnStatus]));
  const uses = (c: Row) => [c.mail ? '메일' : '', c.calendar ? '캘린더' : ''].filter(Boolean).join(' · ');

  if (!sub || sub === 'list' || sub === 'ls') {
    const rows = listConnections(db, store);
    return x.out(rows, () => {
      if (!rows.length) return console.log(`연결 계정이 없습니다. 추가: iris connect new google | iris connect new naver --user <아이디> (직접 입력: iris connect add --name <이름> --preset custom …)`);
      x.table(['이름', '서비스', '쓰는 기능', '아이디', '로그인', '비밀값', '상태'], rows.map((c) => [c.name, PRESETS[c.preset as PresetName]?.label ?? c.preset, uses(c), c.username ?? x.dim('-'), AUTH_KO[c.auth as AuthMethod], secretText(c), status(c)]));
    });
  }
  if (sub === 'add') {
    const input = drop({ ...commonFlags(x), name: flag(x, 'name') ?? '', preset: flag(x, 'preset') ?? '' }) as unknown as ConnectionInput;
    if (!flag(x, 'preset')) throw new IrisError('bad_args', '--preset naver|gmail|custom|fake 를 주세요(fake는 어디에도 접속하지 않는 가짜 서버 — 시험 · 화면 확인용).');
    const c = addConnection(db, store, input, x.actor);
    return x.out(c, () => {
      console.log(`연결 계정을 추가했습니다: ${c.name}  ${x.dim(c.id)}`);
      if (c.auth === 'oauth') console.log(x.dim(`로그인하려면: iris connect login "${c.name}" (먼저 OAuth 클라이언트: iris connect oauth-client google)   접속 확인: iris connect test "${c.name}"`));
      else console.log(x.dim(`비밀값(앱 비밀번호)을 넣으려면: iris connect secret "${c.name}"   접속 확인: iris connect test "${c.name}"`));
    });
  }
  if (sub === 'oauth-client') return oauthClientCmd(db, x, store, ref);
  if (sub === 'new') return newCmd(db, x, store, ref);
  if (!ref) throw new IrisError('bad_args', '연결 계정의 이름이나 ID를 주세요. 목록: iris connect list');
  if (sub === 'login') return loginCmd(db, x, store, ref);
  if (sub === 'logout') {
    const r = await logoutConnection(db, store, ref, x.actor);
    const c = getConnection(db, store, r.connection_id);
    return x.out(r, () => {
      console.log(`로그아웃했습니다: ${c.name} — ${store.kind === 'keychain' ? '키체인' : '보관소'}에서 갱신 토큰을 지웠습니다(${STATUS_KO[c.status as ConnStatus]}).`);
      console.log(r.revoked ? r.message : x.c('33', `폐기 요청은 되지 않았습니다: ${r.message}`));
    });
  }
  if (sub === 'show') {
    const c = getConnection(db, store, ref);
    return x.out(c, () => {
      console.log(`${x.bold(c.name)}  ${x.dim(c.id)}  ${status(c)}`);
      console.log(`서비스: ${PRESETS[c.preset as PresetName]?.label ?? c.preset} · 쓰는 기능: ${uses(c)}`);
      console.log(`아이디: ${c.username ?? '없음'} · 로그인 방식: ${AUTH_KO[c.auth as AuthMethod]} · ${c.auth === 'oauth' ? `로그인: ${c.has_secret ? '됨(갱신 토큰 있음)' : '안 됨'}` : `비밀값: ${c.has_secret ? '있음' : '없음'}`}`);
      for (const [k, label] of [['imap', 'IMAP'], ['smtp', 'SMTP'], ['caldav', 'CalDAV']] as const) {
        const t = serverText(c, k);
        if (t) console.log(`${label}: ${t}`);
      }
      console.log(`에이전트 쓰기 권한: ${permLine(c)}`);
      console.log(x.dim(`만든 때 ${fmtTime(c.created_at)} · 고친 때 ${fmtTime(c.updated_at)}`));
    });
  }
  if (sub === 'set') {
    const enabled = onOff(flag(x, 'enabled'), 'enabled');
    const patch = drop({ ...commonFlags(x), name: flag(x, 'name'), enabled }) as ConnectionPatch;
    const c = updateConnection(db, store, ref, patch, x.actor);
    return x.out(c, () => console.log(`고쳤습니다: ${c.name} (${STATUS_KO[c.status as ConnStatus]})`));
  }
  if (sub === 'rm') {
    const c = getConnection(db, store, ref);
    removeConnection(db, store, c.id, x.actor);
    return x.out({ ok: true, id: c.id }, () => console.log(`지웠습니다: ${c.name}${c.has_secret ? ' (키체인의 비밀값도 지움)' : ''}`));
  }
  if (sub === 'test') {
    const c0 = getConnection(db, store, ref);
    // 캘린더를 켰으면 캘린더 접속, 메일을 켰으면 메일(IMAP) 접속을 해 본다. 둘 다 켰으면 둘 다.
    const cal: ConnectionTestResult | null = c0.calendar || !c0.mail ? await testCalendarConnection(db, store, c0.id) : null;
    const mail: MailTestResult | null = c0.mail ? await testMailConnection(db, store, c0.id) : null;
    const ok = (cal?.ok ?? true) && (mail?.ok ?? true);
    if (!ok) process.exitCode = 1;
    const result: Row = cal ? { ...cal, ok, mail } : { ...mail!, ok };
    const failLines = (label: string, r: { name: string; server: string | null; error?: { kind_ko: string; message: string; next: string } }) => {
      const e = r.error!;
      console.log(`${x.c('31', `${label}접속 실패`)}: ${r.name}${r.server ? x.dim(` (${r.server})`) : ''} — ${e.kind_ko}`);
      console.log(`  ${e.message}`);
      console.log(`  다음에 할 일: ${e.next}`);
    };
    return x.out(result, () => {
      if (cal) {
        if (cal.ok) {
          console.log(`${x.c('32', '접속 성공')}: ${cal.name}${cal.server ? x.dim(` (${cal.server})`) : ''} — 캘린더 ${cal.calendars.length}개`);
          for (const k of cal.calendars) console.log(`  · ${k.name}${k.read_only ? x.dim(' (읽기 전용)') : ''}`);
          if (!cal.calendars.length) console.log(x.dim('  일정을 받는 캘린더가 없습니다.'));
        } else failLines('', cal);
      }
      if (mail) {
        if (mail.ok) {
          console.log(`${x.c('32', '메일 접속 성공')}: ${mail.name}${mail.server ? x.dim(` (IMAP ${mail.server})`) : ''} — 메일함 ${mail.mailboxes.length}개`);
          for (const b of mail.mailboxes.slice(0, 20)) console.log(`  · ${b.name}${b.special_use ? x.dim(` ${b.special_use}`) : ''}`);
        } else failLines('메일 ', mail);
      }
    });
  }
  if (sub === 'secret') {
    // 이름 뒤에 낱말이 더 오면 비밀값을 명령줄에 넣은 실수일 수 있다 — 기다리지 않고 거부한다(값은 다시 보이지 않는다).
    if (x.a._.length > 3) throw new IrisError('bad_args', '비밀값은 명령줄 인자로 받지 않습니다(다른 프로세스 · 셸 기록에 남는다). 이름에 띄어쓰기가 있으면 따옴표로 묶고, 값 없이 iris connect secret "<이름>" 으로 다시 하면 화면에 보이지 않게 묻습니다. 명령줄에 넣은 값은 이미 셸 기록에 남았을 수 있으니 바꾸는 것이 안전합니다.');
    const c0 = getConnection(db, store, ref);
    if (x.a.flags.clear) {
      const c = clearConnectionSecret(db, store, c0.id, x.actor);
      return x.out(c, () => console.log(`비밀값을 지웠습니다: ${c.name} (${STATUS_KO[c.status as ConnStatus]})`));
    }
    const value = await readSecret(`${c0.name}의 비밀값(${AUTH_KO[c0.auth as AuthMethod]}, 화면에 보이지 않음): `);
    const c = setConnectionSecret(db, store, c0.id, value, x.actor);
    return x.out(c, () => console.log(`비밀값을 ${store.kind === 'keychain' ? '키체인에' : '보관소에'} 넣었습니다: ${c.name} (${STATUS_KO[c.status as ConnStatus]})`));
  }
  throw new IrisError('bad_args', `모르는 명령: connect ${sub}`);
}

/** iris connect oauth-client <공급자> [--client-id <ID>] | --show | --clear */
async function oauthClientCmd(db: Db, x: Cli, store: SecretStore, provider: string | undefined): Promise<void> {
  if (!provider) throw new IrisError('bad_args', '공급자를 주세요: iris connect oauth-client google [--client-id <ID>] | --show | --clear');
  const p = provider as OAuthProvider;
  const line = (c: Row) => `${c.label} OAuth 클라이언트: ID ${c.client_id ?? '없음'} · secret ${c.has_secret ? '있음' : '없음'}`;
  if (x.a.flags.show) {
    const c = getOAuthClient(db, store, p);
    return x.out(c, () => console.log(line(c)));
  }
  if (x.a.flags.clear) {
    const c = clearOAuthClient(db, store, p, x.actor);
    return x.out(c, () => console.log(`지웠습니다. ${line(c)}`));
  }
  const cur = getOAuthClient(db, store, p);
  const id = flag(x, 'client-id');
  if (!id && !cur.client_id) throw new IrisError('bad_args', `클라이언트 ID를 주세요: iris connect oauth-client ${p} --client-id <ID> (secret은 그다음에 가려서 묻는다)`);
  if (!x.a.flags.json) {
    console.log(`${PROVIDERS[p].label} OAuth 클라이언트 준비(자세한 것은 README "Google 로그인(OAuth) 준비"):`);
    PROVIDERS[p].steps.forEach((s, i) => console.log(x.dim(`  ${i + 1}. ${s}`)));
  }
  const secret = (await readSecret(`클라이언트 secret(화면에 보이지 않음${cur.has_secret ? ', 비우면 그대로' : ''}): `)).trim();
  if (!secret && !cur.has_secret) throw new IrisError('bad_secret', '클라이언트 secret이 비어 있습니다. Google Cloud 콘솔의 Clients에서 복사해 넣으세요.');
  const c = setOAuthClient(db, store, p, { client_id: id ?? undefined, client_secret: secret || undefined }, x.actor);
  return x.out(c, () => console.log(`넣었습니다. ${line(c)}${secret ? ` — secret은 ${store.kind === 'keychain' ? '키체인' : '보관소'}에만 둡니다.` : ''}`));
}

/** iris connect login <이름>: 주소를 보여 주고 루프백 또는 붙여넣기를 기다린다. */
async function loginCmd(db: Db, x: Cli, store: SecretStore, ref: string): Promise<void> {
  const tm = flag(x, 'timeout');
  const minutes = tm === undefined ? null : Number(tm);
  if (minutes !== null && (!Number.isFinite(minutes) || minutes <= 0 || minutes > 60)) throw new IrisError('bad_args', '--timeout 은 1~60(분)입니다.');
  const v = await startLogin(db, store, ref, x.actor, { timeoutMs: minutes ? minutes * 60_000 : DEFAULT_LOGIN_TIMEOUT_MS });
  const say = (s: string) => (x.a.flags.json ? process.stderr.write(`${s}\n`) : console.log(s));
  say(`${x.bold(v.connection_name)} — ${v.provider_label} 로그인. 처음에 한 번에 요청하는 권한:`);
  for (const s of v.scopes) say(x.dim(`  · ${s.scope} — ${s.why}`));
  say('');
  say('아래 주소를 브라우저에서 여세요:');
  say(v.auth_url);
  say('');
  say('· 이 컴퓨터의 브라우저라면: 로그인 · 동의를 마치면 자동으로 이어집니다.');
  say('· 다른 컴퓨터의 브라우저라면: 로그인 · 동의 뒤 "사이트에 연결할 수 없음" 화면이 뜹니다(정상입니다). 그 화면의 주소창 주소 전체를 복사해 여기에 붙여 넣고 Enter를 누르세요.');
  say(x.dim(`(제한 시간 ${Math.round((v.expires_at - Date.now()) / 60_000)}분. 그만두려면 Ctrl-C)`));
  if (process.stdin.isTTY) say(x.dim('(붙여 넣은 주소는 화면에 보이지 않습니다 — 붙여 넣고 Enter만 누르면 됩니다.)'));
  let asking = false;
  const ask = (status: LoginView) => {
    asking = true;
    say(x.c('33', status.error ?? '계정 확인이 필요합니다.'));
    process.stderr.write('이 계정으로 계속할까요? [y/N] ');
  };
  const rl = readInputLines(process.stdin, {
    write: (s) => process.stderr.write(s),
    onCancel: () => void cancelLogin(v.id).catch(() => {}),
    onLine: (raw) => {
      const line = raw.trim();
      if (!line) return;
      if (asking) {
        asking = false;
        void confirmLogin(v.id, /^(y|yes|예|네)$/i.test(line)).catch((e) => say(x.c('31', (e as Error).message)));
        return;
      }
      if (loginStatus(v.id).status !== 'waiting') return;
      pasteLogin(v.id, line).catch((e) => {
        if (loginStatus(v.id).status === 'waiting') say(x.c('33', `${(e as Error).message} — 다시 붙여 넣으세요.`));
      });
    },
  });
  let end: LoginView;
  try {
    for (;;) {
      end = await waitLogin(v.id);
      if (end.status !== 'confirm') break;
      ask(end);
      await new Promise<void>((resolve) => {
        const t = setInterval(() => {
          if (loginStatus(v.id).status !== 'confirm') {
            clearInterval(t);
            resolve();
          }
        }, 100);
      });
    }
  } finally {
    rl.close();
    process.stdin.destroy();
  }
  const c = getConnection(db, store, v.connection_id);
  if (end!.status !== 'done') process.exitCode = 1;
  return x.out(end!, () => {
    if (end.status === 'done') console.log(`${x.c('32', '로그인했습니다')}: ${c.name}${end.account_email ? ` (${end.account_email})` : ''} — ${STATUS_KO[c.status as ConnStatus]}. 접속 확인: iris connect test "${c.name}"`);
    else console.log(`${x.c('31', '로그인하지 못했습니다')}: ${c.name} — ${end.error ?? end.status_ko}`);
  });
}

// ───────────────────────── iris connect new google | naver ─────────────────────────

/** 시험(IRIS_TEST=1)에서만: IRIS_TEST_SERVERS(JSON {미리 설정: 서버 주소})로 새로 만드는 계정의 서버를 이 컴퓨터 안의 가짜 서버로. */
function testServersFromEnv(): void {
  if (process.env.IRIS_TEST !== '1' || !process.env.IRIS_TEST_SERVERS) return;
  const m = JSON.parse(process.env.IRIS_TEST_SERVERS) as Record<string, Row>;
  if (m.gmail) setSigninServersForTest('google', m.gmail);
  if (m.naver) setQuickServersForTest('naver', m.naver);
}

/** 첫 동기화 결과(login-01의 LoginCheck)를 줄로. 비밀값은 결과에 없다(오류 글은 지운 것). */
function checkLines(x: Cli, check: LoginCheck | 'running' | null): string[] {
  if (check === null) return [x.dim('첫 동기화는 돌리지 않았습니다. 지금 하려면: iris calendar sync · iris mail sync')];
  if (check === 'running') return [x.dim('첫 동기화가 아직 도는 중입니다.')];
  const out: string[] = [];
  if (check.error) out.push(x.c('33', check.error));
  if (check.calendar) {
    const c = check.calendar;
    if (c.ok) out.push(`${x.c('32', '캘린더 동기화')}: 캘린더 ${c.calendars.length}개${c.calendars.length ? ` — ${c.calendars.map((k) => k.name + (k.read_only ? '(읽기 전용)' : '')).join(' · ')}` : ''}`);
    else if (c.error) out.push(`${x.c('31', '캘린더 동기화 실패')} — ${c.error.kind_ko}: ${c.error.message}`, `  다음에 할 일: ${c.error.next}`);
    else out.push(`캘린더 동기화: ${c.skipped ?? '돌지 않음'}`);
  }
  if (check.mail) {
    const m = check.mail;
    if (m.ok) out.push(`${x.c('32', '메일 동기화')}: 받은편지함에서 메일 ${m.added}통`);
    else if (m.error) out.push(`${x.c('31', '메일 동기화 실패')} — ${m.error.kind_ko}: ${m.error.message}`, `  다음에 할 일: ${m.error.next}`);
    else out.push(`메일 동기화: ${m.skipped ?? '돌지 않음'}`);
  }
  return out;
}

/** 기능 플래그(--calendar · --mail on|off). 주지 않으면 켠 것(계획 6절 1). */
function newFeatures(x: Cli): { calendar: boolean; mail: boolean } {
  const f = { calendar: onOff(flag(x, 'calendar'), 'calendar') ?? true, mail: onOff(flag(x, 'mail'), 'mail') ?? true };
  if (!f.calendar && !f.mail) throw new IrisError('bad_args', '캘린더와 메일 중 하나 이상을 켜야 합니다(--calendar on 또는 --mail on).');
  return f;
}

/** 첫 동기화의 실행 고리(login-01)를 이 CLI 프로세스에 끼우고 fn을 돌린 뒤 되돌린다. */
async function withFirstSync<T>(fn: () => Promise<T>): Promise<T> {
  const before = getSigninRuntime();
  setSigninRuntime(before ?? { afterLogin: firstSyncAfterLogin });
  try {
    return await fn();
  } finally {
    setSigninRuntime(before);
  }
}

/** iris connect new google|naver: 계정 하나를 명령 한 줄로 추가한다. */
async function newCmd(db: Db, x: Cli, store: SecretStore, service: string | undefined): Promise<void> {
  testServersFromEnv();
  if (service === 'google') return newGoogleCmd(db, x, store);
  if (service === 'naver') return newNaverCmd(db, x, store);
  if (service === 'microsoft') throw new IrisError('bad_args', 'Microsoft는 아직 추가할 수 없습니다: 메일 · 캘린더를 읽는 기능이 아직 없습니다(계획 단계 10).');
  throw new IrisError('bad_args', '서비스를 주세요: iris connect new google | iris connect new naver --user <아이디>   (그 밖의 메일 서버: iris connect add --preset custom …)');
}

/** iris connect new google: 계정 없이 로그인을 시작(login-01 startSignin)하고, 루프백 또는 붙여넣기로 이어서 계정을 만들거나 기존 계정에 넣는다. */
async function newGoogleCmd(db: Db, x: Cli, store: SecretStore): Promise<void> {
  const features = newFeatures(x);
  const tm = flag(x, 'timeout');
  const minutes = tm === undefined ? null : Number(tm);
  if (minutes !== null && (!Number.isFinite(minutes) || minutes <= 0 || minutes > 60)) throw new IrisError('bad_args', '--timeout 은 1~60(분)입니다.');
  const client = getOAuthClient(db, store, 'google');
  if (!client.client_id || !client.has_secret) {
    throw new IrisError('oauth_no_client', `Google OAuth 클라이언트가 아직 없습니다(${client.client_id ? 'secret 없음' : 'ID · secret 없음'}). 먼저 한 번 넣으세요: iris connect oauth-client google --client-id <ID> (준비 순서도 그때 보입니다)`);
  }
  await withFirstSync(async () => {
    const v = await startSignin(db, store, { provider: 'google', calendar: features.calendar, mail: features.mail }, x.actor, { timeoutMs: minutes ? minutes * 60_000 : DEFAULT_LOGIN_TIMEOUT_MS });
    const say = (s: string) => (x.a.flags.json ? process.stderr.write(`${s}\n`) : console.log(s));
    say(`${x.bold('Google 계정 추가')} — 로그인한 Google 계정의 (확인된) 주소로 연결 계정을 만듭니다. 처음에 한 번에 요청하는 권한:`);
    for (const sc of v.scopes) say(x.dim(`  · ${sc.scope} — ${sc.why}`));
    say('');
    say('아래 주소를 브라우저에서 여세요:');
    say(v.auth_url);
    say('');
    say('· 이 컴퓨터의 브라우저라면: 로그인 · 동의를 마치면 자동으로 이어집니다.');
    say('· 다른 컴퓨터의 브라우저라면: 로그인 · 동의 뒤 "사이트에 연결할 수 없음" 화면이 뜹니다(정상입니다). 그 화면의 주소창 주소 전체를 복사해 여기에 붙여 넣고 Enter를 누르세요.');
    say(x.dim(`(제한 시간 ${Math.round((v.expires_at - Date.now()) / 60_000)}분. 그만두려면 Ctrl-C)`));
    if (process.stdin.isTTY) say(x.dim('(붙여 넣은 주소는 화면에 보이지 않습니다 — 붙여 넣고 Enter만 누르면 됩니다.)'));
    const rl = readInputLines(process.stdin, {
      write: (s) => process.stderr.write(s),
      onCancel: () => void cancelLogin(v.id).catch(() => {}),
      onLine: (raw) => {
        const line = raw.trim();
        if (!line || loginStatus(v.id).status !== 'waiting') return;
        pasteLogin(v.id, line).catch((e) => {
          if (loginStatus(v.id).status === 'waiting') say(x.c('33', `${(e as Error).message} — 다시 붙여 넣으세요.`));
        });
      },
    });
    let end: LoginView;
    try {
      // 끝(또는 실패)과 첫 동기화를 함께 기다린다.
      end = await waitLoginCheck(v.id);
    } finally {
      rl.close();
      process.stdin.destroy();
    }
    if (end.status !== 'done') process.exitCode = 1;
    return x.out(end, () => {
      if (end.status !== 'done') return console.log(`${x.c('31', '계정을 추가하지 못했습니다')} — ${end.error ?? end.status_ko}`);
      if (end.created) console.log(`${x.c('32', '새 계정을 만들었습니다')}: ${end.connection_name}${end.account_email ? ` (${end.account_email})` : ''}  ${x.dim(end.connection_id ?? '')}`);
      else console.log(`${x.c('32', '기존 계정')} "${end.connection_name}"에 로그인을 넣었습니다${end.account_email ? ` (${end.account_email})` : ''} — 새 계정은 만들지 않았습니다.`);
      if (end.features_changed) {
        const ko = (f: { calendar: boolean; mail: boolean }) => [f.calendar ? '캘린더' : '', f.mail ? '메일' : ''].filter(Boolean).join(' · ') || '없음';
        console.log(x.dim(`쓰는 기능을 ${ko(end.features_changed.before)} → ${ko(end.features_changed.after)}(으)로 바꿨습니다.`));
      }
      for (const l of checkLines(x, end.check)) console.log(l);
    });
  });
}

/** 접속 시험 결과 한 줄(기능 하나). */
function testLines(x: Cli, label: string, t: QuickFeatureTest): string[] {
  if (t.ok) {
    const what = t.calendars ? `캘린더 ${t.calendars.length}개` : t.mailboxes ? `메일함 ${t.mailboxes.length}개` : '';
    return [`${x.c('32', `${label} 접속 성공`)}${t.server ? x.dim(` (${t.server})`) : ''}${what ? ` — ${what}` : ''}`];
  }
  const e = t.error;
  return [`${x.c('31', `${label} 접속 실패`)}${t.server ? x.dim(` (${t.server})`) : ''}${e ? ` — ${e.kind_ko}` : ''}`, ...(e ? [`  ${e.message}`, `  다음에 할 일: ${e.next}`] : [])];
}

/** iris connect new naver --user <아이디>: 앱 비밀번호를 가려 받아 먼저 접속 시험, 통과하면 계정을 만들고 첫 동기화. */
async function newNaverCmd(db: Db, x: Cli, store: SecretStore): Promise<void> {
  const user = flag(x, 'user');
  if (!user || !user.trim()) throw new IrisError('bad_args', '네이버 아이디를 주세요: iris connect new naver --user <아이디> (앱 비밀번호는 그다음에 화면에 보이지 않게 묻습니다)');
  const features = newFeatures(x);
  const say = (s: string) => (x.a.flags.json ? process.stderr.write(`${s}\n`) : console.log(s));
  say(`${x.bold('네이버 계정 추가')} — 준비(경로는 블로그 출처, 미확인):`);
  NAVER_STEPS.slice(0, 3).forEach((st, i) => say(x.dim(`  ${i + 1}. ${st}`)));
  const secret = await readSecret('네이버 앱 비밀번호(화면에 보이지 않음): ');
  const r = await withFirstSync(() => addAccountWithSecret(db, store, { preset: 'naver', username: user, calendar: features.calendar, mail: features.mail, secret }, x.actor));
  if (!r.ok) process.exitCode = 1;
  return x.out(r, () => {
    if (r.tests.calendar) for (const l of testLines(x, '캘린더', r.tests.calendar)) console.log(l);
    if (r.tests.mail) for (const l of testLines(x, '메일', r.tests.mail)) console.log(l);
    if (!r.ok || !r.connection) return console.log(`${x.c('31', '계정을 만들지 않았습니다')} — 접속 시험이 통과하지 않았습니다(앱 비밀번호도 저장하지 않았습니다). 위 "다음에 할 일"을 하고 다시 하세요.`);
    console.log(`${x.c('32', '새 계정을 만들었습니다')}: ${r.connection.name}  ${x.dim(r.connection.id)} — 앱 비밀번호는 ${store.kind === 'keychain' ? '키체인' : '보관소'}에만 둡니다.`);
    for (const l of checkLines(x, r.check)) console.log(l);
  });
}
