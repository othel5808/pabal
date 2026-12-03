// 외부 도구 서버(MCP) · 상주 실행(로그인할 때 자동 시작) 명령.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import type { Db } from '../core/db.ts';
import { IrisError } from '../core/util.ts';
import { MCP_PRESETS, addMcpServer, listMcpServers, mcpHub, removeMcpServer, setMcpEnabled, closeMcp } from '../agent/mcp.ts';
import type { Cli } from './extra.ts';
import { fmtTime } from '../core/util.ts';
import { updateSettings } from '../core/settings.ts';
import { ackLetter, forwardLetter, mailboxLetter, mailboxView, pullMailbox, sendOwnerLetter, setupMailbox, trustMailbox } from '../gateway/mailbox.ts';
import { fileToken } from '../server/server.ts';

const flag = (x: Cli, k: string): string | undefined => (typeof x.a.flags[k] === 'string' ? (x.a.flags[k] as string) : undefined);
const KIND_KO: Record<string, string> = { network: '읽기(바깥)', exec: '실행', destructive: '되돌리기 어려움' };

export async function mcpCmd(db: Db, x: Cli): Promise<void> {
  const [sub, ref, ...rest] = x.a._.slice(1);
  if (!sub || sub === 'list') {
    const rows = listMcpServers(db);
    return x.out(rows, () => {
      if (!rows.length) return console.log(`연결된 도구 서버가 없습니다.\n  추가: iris mcp add <이름> -- <명령> [인자…]     또는  iris mcp add <이름> --url <주소>\n  브라우저 도구: iris mcp add browser --preset browser`);
      x.table(['이름', '방식', '상태', '실행 명령 / 주소', '넘기는 환경 변수'], rows.map((s) => [s.name, s.transport === 'http' ? 'HTTP' : '프로세스', s.enabled ? x.c('32', '켜짐') : x.dim('꺼짐'), x.clip(s.url ?? [s.command, ...s.args].join(' '), 60), [...s.env, ...(s.auth_env ? [`${s.auth_env}(인증)`] : [])].join(', ') || '-']));
      console.log(x.dim('\n도구 목록과 연결 확인: iris mcp test <이름>'));
    });
  }
  if (sub === 'add') {
    if (!ref) throw new IrisError('bad_args', '서버 이름을 주세요. 예: iris mcp add files -- npx -y @modelcontextprotocol/server-filesystem ~/Documents');
    const preset = flag(x, 'preset');
    if (preset && !MCP_PRESETS[preset]) throw new IrisError('bad_args', `그런 묶음이 없습니다: ${preset}. 쓸 수 있는 것: ${Object.keys(MCP_PRESETS).join(', ')}`);
    const p = preset ? MCP_PRESETS[preset]! : null;
    const s = addMcpServer(db, { name: ref, command: p?.command ?? rest[0] ?? null, args: p?.args ?? rest.slice(1), env: (x.a.flags.env as string[] | undefined) ?? [], url: flag(x, 'url') ?? null, auth_env: flag(x, 'auth-env') ?? null }, x.actor);
    return x.out(s, () => {
      console.log(`도구 서버를 추가했습니다: ${s.name} — ${s.url ?? [s.command, ...s.args].join(' ')}`);
      console.log(x.dim(`연결 확인: iris mcp test ${s.name}\n이 서버의 도구는 새 대화부터 mcp__${s.name}__<도구> 이름으로 보입니다. 호출은 다른 도구와 같은 승인 방식을 따릅니다.`));
    });
  }
  if (!ref) throw new IrisError('bad_args', '서버 이름을 주세요.');
  if (sub === 'rm') {
    removeMcpServer(db, ref, x.actor);
    return x.out({ ok: true }, () => console.log('삭제했습니다.'));
  }
  if (sub === 'on' || sub === 'off') {
    setMcpEnabled(db, ref, sub === 'on', x.actor);
    return x.out({ ok: true }, () => console.log(sub === 'on' ? '켰습니다.' : '껐습니다.'));
  }
  if (sub === 'test') {
    try {
      const r = await mcpHub(db.home).test(db, ref);
      return x.out(r, () => {
        console.log(`${x.c('32', '연결됨')}: ${r.name}${r.server?.name ? ` (${r.server.name}${r.server.version ? ` ${r.server.version}` : ''})` : ''} — 도구 ${r.tools.length}개`);
        if (r.tools.length) x.table(['도구', '종류', '설명'], r.tools.map((t: any) => [t.tool, KIND_KO[t.kind] ?? t.kind, x.clip(t.description.replace(/\s+/g, ' '), 70)]));
        console.log(x.dim('\n종류는 서버가 스스로 적은 표시로 정합니다: 읽기(바깥)는 "묻기" 방식에서만 묻고, 실행은 "자동" 방식이 아니면 묻고, 되돌리기 어려운 것은 늘 묻습니다.'));
      });
    } finally {
      closeMcp(db.home);
    }
  }
  throw new IrisError('bad_args', `모르는 명령: mcp ${sub}`);
}

// ───────────────────────── 상주 실행 (macOS launchd) ─────────────────────────

export const SERVICE_LABEL = 'dev.iris.serve';

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * 로그인할 때 `iris serve`를 띄우는 launchd 설정.
 * 키·토큰을 여기에 적지 않는다: 로그인 셸(zsh -l)을 거쳐 띄워서, 사용자가 ~/.zprofile 이나 ~/.zshenv 에 둔 환경 변수를 그대로 읽게 한다.
 */
export function servicePlist(o: { home: string; port?: number; host?: string; logDir: string }): string {
  const bin = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'iris.mjs');
  const cmd = ['exec', shq(process.execPath), shq(bin), 'serve', '--home', shq(o.home), ...(o.port ? ['--port', String(o.port)] : []), ...(o.host ? ['--host', shq(o.host)] : [])].join(' ');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${SERVICE_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/zsh</string>
    <string>-lc</string>
    <string>${xml(cmd)}</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>WorkingDirectory</key><string>${xml(homedir())}</string>
  <key>StandardOutPath</key><string>${xml(join(o.logDir, 'serve.log'))}</string>
  <key>StandardErrorPath</key><string>${xml(join(o.logDir, 'serve.log'))}</string>
</dict>
</plist>
`;
}

export function serviceCmd(db: Db, x: Cli): void {
  const sub = x.a._[1] ?? 'status';
  const agents = process.env.IRIS_LAUNCH_AGENTS ?? join(homedir(), 'Library', 'LaunchAgents');
  const path = join(agents, `${SERVICE_LABEL}.plist`);
  const port = flag(x, 'port') ? Number(flag(x, 'port')) : undefined;
  const host = flag(x, 'host');
  const plist = servicePlist({ home: db.home, port, host, logDir: join(db.home, 'logs') });
  const domain = `gui/${process.getuid?.() ?? 501}`;
  const ctl = (...args: string[]) => spawnSync('launchctl', args, { encoding: 'utf8' });
  if (sub === 'print') return x.out({ path, plist }, () => console.log(plist));
  if (process.platform !== 'darwin') throw new IrisError('unsupported', '상주 실행 설정은 macOS(launchd)만 지원합니다. 다른 OS에서는 `iris service print`의 내용을 참고해 직접 등록하세요.');
  if (sub === 'status') {
    const r = ctl('print', `${domain}/${SERVICE_LABEL}`);
    const installed = existsSync(path);
    const loaded = r.status === 0;
    const pid = /\bpid = (\d+)/.exec(r.stdout ?? '')?.[1] ?? null;
    return x.out({ installed, loaded, pid, path }, () => console.log(!installed ? '설치돼 있지 않습니다. 설치: iris service install [--port 4747]' : `설치됨: ${path}\n상태: ${loaded ? (pid ? `실행 중 (pid ${pid})` : '등록됨(실행 중 아님 — 로그: ' + join(db.home, 'logs', 'serve.log') + ')') : '등록 안 됨 — iris service install 을 다시 실행하세요'}`));
  }
  if (sub === 'install') {
    if (host && host !== '127.0.0.1' && host !== 'localhost' && !process.env.IRIS_TOKEN && !fileToken(db.home)) console.log(x.c('33', `주의: 루프백이 아닌 주소로 열려면 접근 토큰이 필요합니다. ${join(db.home, 'access-token')} 파일에 토큰 한 줄을 적어 두세요(권한 600). 설정 파일에는 적지 않습니다.`));
    mkdirSync(agents, { recursive: true });
    ctl('bootout', `${domain}/${SERVICE_LABEL}`);
    writeFileSync(path, plist);
    const r = ctl('bootstrap', domain, path);
    if (r.status !== 0) throw new IrisError('launchd_failed', `launchd에 등록하지 못했습니다: ${(r.stderr || r.stdout).trim().slice(0, 300)}\n설정 파일은 만들었습니다: ${path}`);
    return x.out({ ok: true, path }, () => {
      console.log(`설치했습니다. 지금부터, 그리고 로그인할 때마다 iris serve가 떠 있습니다.\n  설정 파일: ${path}\n  로그: ${join(db.home, 'logs', 'serve.log')}`);
      console.log(x.dim('키·토큰(API 키, DISCORD_BOT_TOKEN, IRIS_TOKEN)은 ~/.zprofile 또는 ~/.zshenv 에 export 해 두세요. ~/.zshrc 는 읽지 않습니다.\n끄기: iris service uninstall'));
    });
  }
  if (sub === 'uninstall') {
    ctl('bootout', `${domain}/${SERVICE_LABEL}`);
    rmSync(path, { force: true });
    return x.out({ ok: true }, () => console.log('상주 실행을 껐고 설정 파일을 지웠습니다.'));
  }
  throw new IrisError('bad_args', `모르는 명령: service ${sub}. install | uninstall | status | print`);
}

// ───────────────────────── 우편함(AI 비서와 편지) ─────────────────────────

const LETTER_KO: Record<string, string> = { new: '새 편지', inbox: '확인함에 있음', forwarded: '대화에서 처리 중', done: '보관 대기', archived: '보관됨', failed: '처리 실패' };

export async function mailboxCmd(db: Db, x: Cli): Promise<void> {
  const [sub, ref, ref2] = x.a._.slice(1);
  const show = (v: Record<string, any>): void => x.out(v, () => {
    if (!v.enabled) {
      console.log('우편함이 연결돼 있지 않습니다.');
      console.log(x.dim('  1) AI 비서와 같이 쓰는 우편함 저장소(pickle-claude-bridge 형식)를 이 컴퓨터에 받습니다: git clone <주소> <폴더>'));
      console.log(x.dim('  2) iris mailbox setup <폴더>   — 그 뒤 iris serve 가 1분마다 편지를 확인합니다.'));
      return;
    }
    console.log(`우편함: ${x.bold(v.repo)}`);
    console.log(`받는 대화가 적힌 편지 자동 전달 ${v.auto ? x.c('32', '켬') : '끔'} · 대화 명단 올리기 ${v.roster ? x.c('32', '켬') : '끔'} · 에이전트가 먼저 쓰는 편지 ${v.send === 'auto' ? '바로 보냄' : '확인함 승인 뒤 보냄'}`);
    console.log(`마지막 확인: ${v.last_pull ? fmtTime(v.last_pull) : x.dim('아직 없음 — iris serve 가 돌고 있어야 합니다(또는 iris mailbox pull)')}`);
    if (v.error) console.log(`${x.c('31', '문제')}: ${v.error}`);
    if (v.tampered.length) console.log(`${x.c('31', '자동 처리 멈춤')}: 편지 폴더 밖 파일이 바뀌었습니다 — ${v.tampered.slice(0, 5).join(', ')}\n  확인했다면: iris mailbox trust`);
    const inbox = v.letters.filter((l: any) => l.box === 'to-claude');
    console.log(`\n${x.bold('받은 편지')} ${inbox.length ? '' : x.dim('없음')}`);
    if (inbox.length) x.table(['편지', '제목', '상태', '대화'], inbox.map((l: any) => [l.path, x.clip(l.subject, 40), `${LETTER_KO[l.status] ?? l.status}${l.error ? ` — ${x.clip(l.error, 50)}` : ''}`, l.session_title ?? (l.to_session || '사용자')]));
    if (v.outbox.length) {
      console.log(`\n${x.bold('보내는 중 · 승인 대기')}`);
      x.table(['id', '제목', '상태', '보낸 이'], v.outbox.map((o: any) => [o.id, x.clip(o.subject, 40), `${o.status === 'pending' ? '확인함 승인 대기' : o.status === 'failed' ? '실패' : '올리는 중'}${o.error ? ` — ${x.clip(o.error, 50)}` : ''}`, o.from_name]));
    }
    console.log(x.dim('\n읽기: iris mailbox show <편지>   답장: iris mailbox send --subject <제목> --body <글> [--reply-to <편지>]   보관: iris mailbox ack <편지>   대화에 넘기기: iris mailbox forward <편지> <대화>'));
  });
  if (!sub || sub === 'status' || sub === 'list') return show(mailboxView(db));
  if (sub === 'setup') {
    if (!ref) throw new IrisError('bad_args', 'iris mailbox setup <우편함 저장소 폴더> [--auto on|off] [--roster on|off] [--send ask|auto]');
    const tf = (k: string): boolean | undefined => (flag(x, k) === undefined ? undefined : flag(x, k) === 'on' || flag(x, k) === 'true');
    const send = flag(x, 'send');
    if (send && send !== 'ask' && send !== 'auto') throw new IrisError('bad_args', '--send 는 ask 또는 auto 여야 합니다.');
    const v = setupMailbox(db, ref.startsWith('~/') ? join(homedir(), ref.slice(2)) : ref, { auto: tf('auto'), roster: tf('roster'), send: send as 'ask' | 'auto' | undefined }, x.actor);
    show(v);
    if (!x.a.flags.json) console.log(x.dim('\n이제 이 저장소로 나가는 것: 대화 명단(이름 · id · 프로젝트, --roster off 로 끔), 보내는 편지, 편지를 받은 대화의 답장.\niris serve 가 돌고 있으면 1분 안에 편지를 확인하기 시작합니다(지금 바로: iris mailbox pull).'));
    return;
  }
  if (sub === 'off') {
    updateSettings(db, { mailbox_repo: null }, x.actor);
    return show(mailboxView(db));
  }
  if (sub === 'set') {
    const tf = (k: string): boolean | undefined => (flag(x, k) === undefined ? undefined : flag(x, k) === 'on' || flag(x, k) === 'true');
    updateSettings(db, { mailbox_auto: tf('auto'), mailbox_roster: tf('roster'), mailbox_send: flag(x, 'send') as 'ask' | 'auto' | undefined }, x.actor);
    return show(mailboxView(db));
  }
  if (sub === 'pull') return show(await pullMailbox(db));
  if (sub === 'trust') {
    trustMailbox(db, x.actor);
    return show(mailboxView(db));
  }
  if (sub === 'show') {
    if (!ref) throw new IrisError('bad_args', 'iris mailbox show <편지 경로(예: to-claude/2026…md)>');
    const l = mailboxLetter(db, ref);
    return x.out(l, () => {
      console.log(`${x.bold(l.subject)}\n${x.dim(`${l.path} · ${l.meta.from ?? ''} · ${l.meta.created ?? ''}${l.meta.to_session ? ` · 받는 대화 ${l.meta.to_session}` : ''}${l.meta.reply_to ? ` · 답장 대상 ${l.meta.reply_to}` : ''}`)}\n\n${l.body}`);
    });
  }
  if (sub === 'send') {
    const body = flag(x, 'body');
    if (!body) throw new IrisError('bad_args', 'iris mailbox send --subject <제목> --body <글> [--reply-to <편지 경로>]');
    const o = await sendOwnerLetter(db, { subject: flag(x, 'subject') ?? '', body, reply_to: flag(x, 'reply-to') }, x.actor);
    return x.out(o, () => console.log(o.status === 'sent' ? `보냈습니다: ${o.file}` : `${x.c('33', '아직 올리지 못했습니다')}: ${o.error ?? ''}\n  iris serve 가 다음 확인 때 다시 시도합니다.`));
  }
  if (sub === 'ack') {
    if (!ref) throw new IrisError('bad_args', 'iris mailbox ack <편지 경로>');
    const r = await ackLetter(db, ref, x.actor);
    return x.out(r, () => console.log(r.status === 'archived' ? '보관함으로 옮겼습니다.' : `${x.c('33', '아직 옮기지 못했습니다')}: ${r.error ?? ''}`));
  }
  if (sub === 'forward') {
    if (!ref || !ref2) throw new IrisError('bad_args', 'iris mailbox forward <편지 경로> <대화 id 또는 정확한 제목>');
    const r = forwardLetter(db, ref, ref2, x.actor);
    return x.out(r, () => console.log(`「${r.title}」에 넘겼습니다. 그 대화의 답이 답장으로 가고, 끝나면 편지가 보관됩니다.`));
  }
  throw new IrisError('bad_args', 'iris mailbox [status] | setup <폴더> | set [--auto on|off] [--roster on|off] [--send ask|auto] | off | pull | trust | show <편지> | send … | ack <편지> | forward <편지> <대화>');
}
