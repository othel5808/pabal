// iris connect: 캘린더 · 메일 서버에 붙을 연결 계정(여러 개). 저장 · 고치기는 서버에 접속하지 않는다.
// `iris connect test <이름>`만 실제로 접속해 본다(사용자가 실제 계정을 붙일 때): 캘린더를 켰으면 캘린더 목록, 메일을 켰으면 IMAP 로그인 · 메일함 목록.
// 비밀값은 `iris connect secret <이름>`으로만 받는다 — 화면에 보이지 않게 입력받아 키체인에 넣는다. 명령줄 인자로는 받지 않는다.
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
const SECRET_FLAGS = ['password', 'secret', 'token', 'app-password'];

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
        const m = /^(.*?)(?::(\d+))?$/.exec(v.trim())!;
        out[`${k}_host`] = m[1];
        if (m[2]) out[`${k}_port`] = Number(m[2]);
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

function permLine(c: Row): string {
  return PERM_ACTIONS.map((a) => `${PERM_ACTION_KO[a]} ${PERM_LEVEL_KO[c.permissions[a] as PermLevel]}`).join(' · ');
}

export async function connectCmd(db: Db, x: Cli, store: SecretStore = defaultSecretStore()): Promise<void> {
  const [sub, ref] = x.a._.slice(1);
  const secretFlag = SECRET_FLAGS.find((k) => x.a.flags[k] !== undefined);
  if (secretFlag) throw new IrisError('bad_args', `비밀값은 명령줄 인자(--${secretFlag})로 받지 않습니다(다른 프로세스가 볼 수 있다). 계정을 만든 뒤 iris connect secret <이름> 으로 넣으세요.`);
  const status = (c: Row) => (c.status === 'ok' ? x.c('32', STATUS_KO.ok) : c.status === 'disabled' ? x.dim(STATUS_KO.disabled) : x.c('33', STATUS_KO[c.status as ConnStatus]));
  const uses = (c: Row) => [c.mail ? '메일' : '', c.calendar ? '캘린더' : ''].filter(Boolean).join(' · ');

  if (!sub || sub === 'list' || sub === 'ls') {
    const rows = listConnections(db, store);
    return x.out(rows, () => {
      if (!rows.length) return console.log(`연결 계정이 없습니다. 추가: iris connect add --name <이름> --preset naver|gmail|custom [--user <아이디>]`);
      x.table(['이름', '서비스', '쓰는 기능', '아이디', '로그인', '비밀값', '상태'], rows.map((c) => [c.name, PRESETS[c.preset as PresetName]?.label ?? c.preset, uses(c), c.username ?? x.dim('-'), AUTH_KO[c.auth as AuthMethod], c.has_secret ? '있음' : x.c('33', '없음'), status(c)]));
    });
  }
  if (sub === 'add') {
    const input = drop({ ...commonFlags(x), name: flag(x, 'name') ?? '', preset: flag(x, 'preset') ?? '' }) as unknown as ConnectionInput;
    if (!flag(x, 'preset')) throw new IrisError('bad_args', '--preset naver|gmail|custom 을 주세요.');
    const c = addConnection(db, store, input, x.actor);
    return x.out(c, () => {
      console.log(`연결 계정을 추가했습니다: ${c.name}  ${x.dim(c.id)}`);
      console.log(x.dim(`비밀값(앱 비밀번호)을 넣으려면: iris connect secret "${c.name}"   접속 확인: iris connect test "${c.name}"`));
    });
  }
  if (!ref) throw new IrisError('bad_args', '연결 계정의 이름이나 ID를 주세요. 목록: iris connect list');
  if (sub === 'show') {
    const c = getConnection(db, store, ref);
    return x.out(c, () => {
      console.log(`${x.bold(c.name)}  ${x.dim(c.id)}  ${status(c)}`);
      console.log(`서비스: ${PRESETS[c.preset as PresetName]?.label ?? c.preset} · 쓰는 기능: ${uses(c)}`);
      console.log(`아이디: ${c.username ?? '없음'} · 로그인 방식: ${AUTH_KO[c.auth as AuthMethod]} · 비밀값: ${c.has_secret ? '있음' : '없음'}`);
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
