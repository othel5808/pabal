// 도구: (스키마, 처리기) 쌍으로 등록한다. 각 도구 호출은 실행 전에 "무슨 종류의 동작인가"로 분류된다.
// 승인 판정은 명령 문자열이 아니라 이 동작 종류로 한다(H-20).
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import type { Row } from '../core/db.ts';
import { REPORT_FORMAT } from '../core/report-format.ts';
import { sh } from '../engine/exec.ts';
import { workerEnv } from '../engine/guard.ts';
import type { ToolSpec } from './types.ts';
import { untrusted } from './websearch.ts';
import { saveImageFile, toImageRef, type ImageRef } from '../core/attachments.ts';
import { guardedFetch, type UrlPolicy } from '../core/url-guard.ts';

/** 동작 종류: read(읽기) < write(작업 폴더 안 쓰기) < exec(임의 실행) < network(외부 읽기) < destructive(되돌리기 어려움) / external(외부에 쓰기·공개) */
export type ActionKind = 'read' | 'write' | 'exec' | 'network' | 'destructive' | 'external';

/**
 * 이 호출이 작업 폴더를 바꿀 수 있는가 — 되돌리기 스냅숏(src/core/checkpoints.ts)을 그 앞에 남길지를 여기 한곳에서 가른다.
 * 셸 명령(shell: bash · process start)은 분류와 상관없이 늘 바꿀 수 있다고 본다 — classifyCommand의 "읽기"는 승인을 줄이려는 글자 모양 판정이라
 * `sort -o`, `uniq 입력 출력`, `env rm …`, `git diff --output=…`처럼 읽기 명령의 옵션 · 인자로 쓰는 경우를 다 가리지 못한다(스냅숏의 보장이 거기 기대면 안 된다).
 * 그 밖의 도구는 읽기 · 외부 읽기만 빼고 모두(쓰기 · 임의 실행 · 되돌리기 어려운 동작 · 외부 동작). 새 쓰기 도구도 classify가 write · exec 등을 돌려주면 따로 손대지 않아도 이 판정에 든다.
 */
export function changesWorkspace(cls: { kind: ActionKind; shell?: boolean }): boolean {
  return Boolean(cls.shell) || (cls.kind !== 'read' && cls.kind !== 'network');
}

export interface ToolContext {
  cwd: string;
  home: string;
  /** git 저장소 경로(push 차단용). 없으면 null. */
  repo: string | null;
  /** 셸 명령의 환경에 더할 값(엔진 실행의 표식 등). */
  env?: Record<string, string>;
  signal: AbortSignal;
  session: Row;
  /** 주소 차단 정책(src/core/url-guard.ts) — web_fetch가 부를 때마다 읽는다. 없으면 가장 좁은 정책(사설망 · 루프백 막음, 차단 사이트 없음). */
  urlPolicy?: () => UrlPolicy;
  /** 도구가 이미지를 모델에게 보여 줄 때 쓴다. 이미지는 이 도구들의 결과 메시지 뒤에 붙는다. 이미지를 붙일 수 없는 실행에는 없다. */
  attach?: (img: ImageRef) => void;
  /** 하위 에이전트 실행·사용자에게 묻기·학습 저장·스킬 불러오기는 루프가 넣어 준다. */
  hooks: {
    delegate?: (task: string, title: string, profile: string | null) => Promise<string>;
    /** 이미 있는 다른 대화에 일을 한 번 넘긴다(core/handoff.ts). to가 비면 넘길 수 있는 대화 목록을 돌려준다. */
    handoff?: (to: string, task: string) => string;
    /** 사용자의 AI 비서에게 우편함으로 편지를 쓴다(gateway/mailbox.ts). 우편함이 연결돼 있을 때만 있다. */
    mail?: (subject: string, body: string) => string;
    askUser?: (question: string, options: string[]) => Promise<string>;
    remember?: (text: string, scope: string, kind: string) => string;
    loadSkill?: (name: string, file: string | null) => string;
    saveSkill?: (name: string, description: string, body: string) => string;
    todo?: (items: Row[]) => string;
    /** 사용자의 할 일(core/todos.ts)을 읽고 · 적고 · 고친다. */
    userTodo?: (input: Row) => string;
    /** 연결 계정들의 일정 읽기(connect/agent-calendar.ts의 calendarRead). */
    calendar?: (input: Row) => string;
    /** 일정 쓰기: 쓰기 승인 규칙 · 확인함 승인을 거친다(connect/agent-calendar.ts의 calendarWrite). */
    calendarWrite?: (input: Row) => Promise<string>;
    /** 연결 계정들의 메일 찾기 · 읽기(connect/agent-mail.ts의 mailRead). 결과는 자료 봉투에 든다. */
    email?: (input: Row) => Promise<string>;
    /** 메일 초안 쓰기 · 고치기 · 버리기(connect/agent-mail.ts의 emailDraft). 승인 없이 — 보내지 않는다. */
    emailDraft?: (input: Row) => Promise<string>;
    /** 메일 보내기 요청(connect/agent-mail.ts의 emailSend). 언제나 확인함의 승인을 거친다. 메일을 읽은 실행에는 없다. */
    emailSend?: (input: Row) => Promise<string>;
    recall?: (query: string, scope: string) => string;
    proc?: { start(command: string): string; status(id: string | null, lines: number): string; stop(id: string): string };
    review?: (focus: string, reviewer: string | null) => Promise<string>;
    proposeTask?: (title: string, body: string, profile: string | null) => string;
    proposeSchedule?: (i: { name: string; cron: string; title: string; body: string; profile: string | null }) => string;
    webSearch?: (query: string) => Promise<string>;
    /** 로컬 미디어 생성. 만든 파일의 위치와 결과 글을 돌려준다. 설정에서 켠 실행에만 있다. */
    media?: (input: Row) => Promise<{ path: string; text: string; image: boolean }>;
  };
}

export interface Tool {
  spec: ToolSpec;
  /** 이 호출이 어떤 종류의 동작인지, 그리고 작업 폴더 밖 경로를 건드리는지. */
  /** home: 셸 명령의 쓰기 대상이 하네스 데이터 홈이면 그 경로(decide의 touchesHome으로 넘긴다 — 셸에는 outside가 없다). */
  /** shell: 셸 명령을 돌리는 호출(되돌리기 스냅숏은 분류와 상관없이 그 앞에 남긴다 — changesWorkspace). */
  /** command: 셸 명령 원문(classifyShell이 채운다). 막는 규칙(src/core/deny-rules.ts)과 맞추는 데만 쓴다 — 사건 · 거부 글에 싣지 않는다. */
  classify(input: Row, ctx: ToolContext): { kind: ActionKind; outside?: string; summary: string; guarded?: string; blocked?: string; home?: string; shell?: boolean; command?: string };
  run(input: Row, ctx: ToolContext): Promise<string>;
}

const MAX_RESULT = 30_000;

/** 모델에게 돌려줄 결과의 상한. 넘치면 가운데를 줄이고 그 사실을 적는다. */
export function capResult(text: string, max = MAX_RESULT): string {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.6);
  const tailLen = max - head;
  return `${text.slice(0, head)}\n\n…(전체 ${text.length}자 중 ${text.length - max}자 생략. 범위를 좁혀 다시 읽으라)…\n\n${text.slice(-tailLen)}`;
}

/** 모델이 준 경로는 믿을 수 없는 값이다. 작업 폴더 기준으로 풀고, 밖으로 나가는지 판정한다(심볼릭 링크 포함). */
/**
 * 심볼릭 링크를 푼 실제 경로. 아직 없는 끝부분은 있는 조상까지 풀고 그대로 붙인다.
 * 끊어진 링크(링크는 있는데 가리키는 곳이 없음)는 링크가 가리키는 대상으로 이어서 푼다 — 그 링크에 쓰면 대상이 생기기 때문이다.
 */
function realPath(x: string, depth = 0): string {
  let cur = x;
  const rest: string[] = [];
  while (!existsSync(cur) && dirname(cur) !== cur) {
    let link: string | null = null;
    try {
      if (lstatSync(cur).isSymbolicLink()) link = readlinkSync(cur);
    } catch {
      /* 없는 마디 */
    }
    if (link !== null) {
      if (depth >= 40) return x; // 고리 링크
      return realPath(join(resolve(dirname(cur), link), ...rest), depth + 1);
    }
    rest.unshift(cur.slice(dirname(cur).length + 1));
    cur = dirname(cur);
  }
  try {
    return join(realpathSync(cur), ...rest);
  } catch {
    return x;
  }
}

export function resolvePath(ctx: { cwd: string }, p: string): { abs: string; outside: boolean } {
  const abs = isAbsolute(p) ? resolve(p) : resolve(ctx.cwd, p);
  const real = realPath;
  const root = real(ctx.cwd);
  const rel = relative(root, real(abs));
  return { abs, outside: rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel) };
}

/** 하네스 자신의 데이터 홈은 에이전트가 건드릴 수 없다(공유 DB 직접 쓰기 방지). 세션 작업 폴더로 준 곳은 예외. */
/** 경로와 심볼릭 링크를 푼 실제 경로를 둘 다 본다: 작업 폴더 안의 링크가 데이터 홈을 가리켜도 막는다. */
export function insideHome(ctx: { home: string; cwd: string }, abs: string): boolean {
  const within = (root: string, p: string): boolean => {
    const rel = relative(root, p);
    return !(rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel));
  };
  const homes = [resolve(ctx.home), realPath(resolve(ctx.home))];
  const cwds = [resolve(ctx.cwd), realPath(resolve(ctx.cwd))];
  const lexical = resolve(abs);
  return [lexical, realPath(lexical)].some((p) => homes.some((h) => within(h, p)) && !cwds.some((c) => within(c, p)));
}

// ───────────────────────── 보호 경로 ─────────────────────────
// 작업 폴더 안에 있어도 자동으로 바꾸지 않는 곳. 여기를 바꾸면 다음 명령 · 다음 커밋 · 다음 세션에서 코드가 실행되거나(훅 · 셸 설정 · 편집기 작업 · CI),
// 자격이 새어 나갈 수 있다(.env · .npmrc · .netrc). 읽는 것은 막지 않는다.

const PROTECTED_DIRS = new Set(['.git', '.ssh', '.claude', '.codex', '.gemini', '.vscode', '.idea', '.husky', '.devcontainer']);
const PROTECTED_FILE = /^(?:\.env(?:\..+)?|\.envrc|\.npmrc|\.yarnrc(?:\.yml)?|\.pypirc|\.netrc|\.gitconfig|\.gitmodules|\.bashrc|\.bash_profile|\.bash_login|\.zshrc|\.zprofile|\.zshenv|\.zlogin|\.profile|\.mcp\.json|\.claude\.json)$/;
/** 값이 없는 견본 파일은 보호하지 않는다. */
const ENV_SAMPLE = /^\.env\.(?:example|sample|template|dist|defaults)$/;

/** 작업 폴더 안의 보호 경로면 그 상대 경로를, 아니면 null. 작업 폴더 밖까지 보려면 guardedPath를 쓴다. */
export function protectedPath(cwd: string, abs: string): string | null {
  const rel = relative(resolve(cwd), resolve(abs));
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return protectedSegs(rel.split(sep)) ? rel : null;
}

function protectedSegs(segs: string[]): boolean {
  const base = segs.at(-1) ?? '';
  if (segs.some((x) => PROTECTED_DIRS.has(x))) return true;
  if (segs.some((x, i) => x === '.github' && segs[i + 1] === 'workflows')) return true;
  return PROTECTED_FILE.test(base) && !ENV_SAMPLE.test(base);
}

/**
 * 쓰기 대상이 보호 경로면 그 경로를, 아니면 null. 작업 폴더 안은 protectedPath 그대로(상대 경로).
 * 작업 폴더 밖(outside — resolvePath의 판정)도 본다: 경로나 심볼릭 링크를 푼 실제 경로의 어느 마디가 보호 대상이면(~/.zshrc · ~/.ssh/… ·
 * 다른 저장소의 .git/… · 도구 설정 · 자격 파일) 그 절대 경로. 밖 쓰기를 묻지 않는 yolo에서도 보호 경로는 건별로 묻게 하려는 것이다.
 */
export function guardedPath(cwd: string, abs: string, outside: boolean): string | null {
  if (!outside) {
    // 작업 폴더 안의 링크도 실제 대상을 본다: 일반 이름의 링크가 같은 작업 폴더의 .env · .git/config를 가리키면 보호 경로다.
    const own = protectedPath(cwd, abs);
    if (own) return own;
    const target = protectedPath(realPath(resolve(cwd)), realPath(resolve(abs)));
    return target ? `${relative(resolve(cwd), resolve(abs))} → ${target}` : null;
  }
  for (const p of new Set([resolve(abs), realPath(abs)])) if (protectedSegs(p.split(sep).filter(Boolean))) return p;
  return null;
}

const GUARD_TARGET = String.raw`(?:[\w./~-]*/)?(?:\.git/(?:hooks|config|info)[\w./-]*|\.ssh/[\w./-]+|\.claude/[\w./-]+|\.codex/[\w./-]+|\.husky/[\w./-]+|\.vscode/[\w./-]+|\.devcontainer/[\w./-]+|\.github/workflows/[\w./-]+|\.env(?:\.[\w-]+)?|\.envrc|\.npmrc|\.pypirc|\.netrc|\.gitconfig|\.gitmodules|\.bashrc|\.bash_profile|\.zshrc|\.zprofile|\.zshenv|\.profile|\.mcp\.json)`;
const GUARD_WRITE = new RegExp(String.raw`(?:>>?\s*|\btee\s+(?:-a\s+)?|\b(?:rm|mv|cp|ln|touch|chmod|chown|install|truncate|rsync|sed\s+-i\S*|perl\s+-\S*i\S*)\b[^|;&\n]*?[\s"'=])["']?(${GUARD_TARGET})(?=$|[\s"';|&)])`);

/** 셸 명령이 보호 경로에 쓰는 모양이면 그 경로를, 아니면 null. 글자 모양으로만 보므로 놓칠 수 있다 — 막는 장치가 아니라 한 번 더 묻는 장치다. */
export function commandGuard(command: string): string | null {
  const c = command.trim();
  if (/\bgit\s+(?:-\S+\s+\S+\s+)*config\s+(?:--global|--system)\b/.test(c) && !/\s--(?:get|get-all|list)\b|\s-l\b/.test(c)) return 'git 전역 설정';
  const m = GUARD_WRITE.exec(c);
  if (!m) return null;
  return ENV_SAMPLE.test(m[1]!.split('/').at(-1)!) ? null : m[1]!;
}

// ───────────────────────── 셸 명령의 쓰기 대상 ─────────────────────────
// commandGuard는 글자 모양만 본다. 여기서는 쓰기 대상(리다이렉트 · tee · 파일을 바꾸는 명령의 인자 · dd of=)을 뽑아 작업 폴더 기준으로 풀고,
// 심볼릭 링크를 푼 실제 경로로 보호 경로(guardedPath)와 데이터 홈(insideHome)을 판정한다.
// 글자 모양으로 뽑는 약한 장치다: 변수 · eval · 다른 언어(python -c 등)로 쓰는 것은 놓친다. 조심스러운 쪽으로 넓게 뽑는다(원본 인자도 넣는다).

const WRITE_CMDS = new Set(['cp', 'mv', 'ln', 'touch', 'rm', 'rmdir', 'mkdir', 'install', 'truncate', 'rsync', 'chmod', 'chown', 'tee', 'unlink', 'shred']);
const SHELL_WORD = /"((?:[^"\\]|\\.)*)"|'([^']*)'|((?:[^\s"'\\]|\\.)+)/g;

function shellPath(p: string): string {
  return p.replace(/^~(?=$|\/)/, homedir()).replace(/^\$\{?HOME\}?(?=$|\/)/, homedir());
}

/** 셸 명령이 쓸 수 있는 경로들(글자 그대로, ~ · $HOME만 푼다). */
export function shellWriteTargets(command: string): string[] {
  const out: string[] = [];
  const unq = (m: RegExpMatchArray): string => (m[1] ?? m[2] ?? m[3] ?? '').replace(/\\(.)/g, '$1');
  // 리다이렉트: > >> >| &> &>> 2> … (뒤가 &n이면 파일이 아니다)
  for (const m of command.matchAll(/(?:&>>?|\d*>>?\|?)\s*(?!&)("(?:[^"\\]|\\.)*"|'[^']*'|(?:[^\s;&|()<>"'\\]|\\.)+)/g)) {
    const t = [...m[1]!.matchAll(SHELL_WORD)][0];
    if (t) out.push(shellPath(unq(t)));
  }
  for (const seg of command.split(/&&|\|\||[;|&\n()`]|\$\(/)) {
    const words = [...seg.replace(/(?:&>>?|\d*>>?\|?)\s*(?!&)("(?:[^"\\]|\\.)*"|'[^']*'|\S+)/g, ' ').matchAll(SHELL_WORD)].map(unq);
    while (words.length && /^[A-Za-z_]\w*=/.test(words[0]!)) words.shift();
    while (words.length && /^(?:sudo|command|nohup|time|exec|env|xargs)$/.test(words[0]!)) words.shift();
    if (!words.length) continue;
    const cmd = words[0]!.split('/').at(-1)!;
    const args = words.slice(1);
    const inPlace = (cmd === 'sed' && args.some((a) => /^-[^-]*i/.test(a) || a.startsWith('--in-place'))) || (cmd === 'perl' && args.some((a) => /^-[^-]*i/.test(a)));
    if (WRITE_CMDS.has(cmd) || inPlace) for (const a of args) if (a && !a.startsWith('-')) out.push(shellPath(a));
    if (cmd === 'dd') for (const a of args) if (a.startsWith('of=')) out.push(shellPath(a.slice(3)));
  }
  return [...new Set(out)].filter((p) => p && p !== '/dev/null' && !p.startsWith('/dev/fd/'));
}

/**
 * 셸 명령 하나의 분류: 동작 종류, 보호 경로(글자 모양 + 쓰기 대상의 실제 경로), 막는 명령, 데이터 홈 쓰기.
 * 하네스 본체의 bash · process와 CLI 실행기의 Bash · ACP 실행이 같이 쓴다.
 */
export function classifyShell(command: string, ctx: { cwd: string; home?: string }): { kind: ActionKind; guarded?: string; blocked?: string; home?: string; command: string } {
  let guarded = commandGuard(command) ?? undefined;
  let home: string | undefined;
  for (const t of shellWriteTargets(command)) {
    const r = resolvePath(ctx, t);
    if (!home && ctx.home && insideHome({ cwd: ctx.cwd, home: ctx.home }, r.abs)) home = r.abs;
    if (!guarded) guarded = guardedPath(ctx.cwd, r.abs, r.outside) ?? undefined;
  }
  // command: 막는 규칙과 맞추려고 원문을 함께 돌려준다(loop.ts · cli-approve.ts가 denyRuleFor에 넣는다).
  return { kind: classifyCommand(command), guarded, blocked: shellBlocked(command) ?? undefined, home, command };
}

// ───────────────────────── 키체인 읽기 차단 ─────────────────────────
// 연결 계정의 비밀값은 macOS 키체인(서비스 iris.connect)에 있다(src/connect/secrets.ts). security CLI로 만든 항목은 같은 사용자의
// 프로세스가 security로 묻지 않고 읽을 수 있어서, 에이전트 셸에서 키체인을 읽는 security 명령은 승인 방식과 상관없이 거부한다.
// 글자 모양으로만 알아보는 약한 장치다: 따옴표로 쪼개 쓰기, 변수 · eval, 다른 언어로 키체인 API 부르기 등은 놓친다.

const KEYCHAIN_SUBS = new Set(['find-generic-password', 'find-internet-password', 'dump-keychain']);
const SECURITY_WORD = /(?:^|[\s;&|(`'"=])(?:[\w.~-]*\/)*security(?=$|[\s"'`)])/g;

/** 키체인을 읽는 security 명령 모양이면 그 모양(예: "security find-generic-password")을, 아니면 null. /usr/bin/security 경로로 부르는 것도 본다. */
export function keychainRead(command: string): string | null {
  for (const m of command.matchAll(SECURITY_WORD)) {
    const rest = command.slice(m.index! + m[0].length).split(/[;&|\n)]/)[0]!;
    // 리다이렉션(<, >)도 낱말 경계로 본다: "security -i<cmds.txt"의 옵션은 "-i"다.
    for (const tok of rest.split(/[\s"'`<>]+/).filter(Boolean)) {
      if (tok.startsWith('-')) {
        // security의 전역 옵션은 getopt 꼴(-hilqv, -p <프롬프트>)이고 값을 받는 것은 -p뿐이다(-l은 값을 받지 않는다 — man security).
        // -i: 대화형(표준 입력으로 아무 명령이나 받는다), -p: 프롬프트를 정하며 -i를 뜻한다. 묶어 쓴 것(-qi)과 값을 붙인 것(-p1)도 본다.
        if (/^-[hlqv]*[ip]/.test(tok)) return 'security -i(대화형)';
        continue;
      }
      if (KEYCHAIN_SUBS.has(tok)) return `security ${tok}`;
      break;
    }
  }
  return null;
}

// ───────────────────────── 연결 계정을 바꾸는 iris connect 차단 ─────────────────────────
// 연결 계정의 추가 · 로그인 · 로그아웃 · 비밀값 · 지우기 · 고치기는 사용자가 화면이나 터미널에서 직접 한다(계획 6절 15).
// 에이전트 셸에서 `iris connect`의 바꾸는 하위 명령은 키체인 읽기와 같은 자리에서 승인 방식과 상관없이 거부한다. 보기(list · show)와 접속 시험(test)은 막지 않는다.
// 키체인 읽기 차단과 같은 약한 장치다(글자 모양으로만 본다): 변수 · eval · 따옴표로 쪼갠 이름 · 다른 이름의 실행 파일 · 직접 API 호출(curl)은 놓친다.

const CONNECT_CHANGE_SUBS = new Set(['new', 'add', 'login', 'logout', 'secret', 'oauth-client', 'rm', 'set']);
// 명령 자리의 iris만 본다: 맨 앞 · 명령 구분(; & | ( ` 줄바꿈) · 따옴표(sh -c "…") · = 뒤, 또는 실행기(node · npx · env · exec …) 뒤.
// 명령 앞 · 실행기 뒤의 환경 변수 대입(IRIS_HOME=/tmp/h iris …, env FOO=1 iris …)은 건너뛴다.
// "echo iris connect add"처럼 다른 명령의 인자인 낱말은 보지 않는다.
const IRIS_WORD = /(?:^|[;&|(`'"=\n])\s*(?:(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s;&|()`'"])*|(?:node|npx|bun|exec|env|command|nohup|time|xargs)(?:\s+-\S+)*)\s+)*(?:[\w.~-]*\/)*iris(?:\.mjs)?(?=$|[\s"'`)])/g;
// 값을 받지 않는 옵션(src/cli/main.ts의 BOOL과 -h · -f). 이 밖의 --옵션은 = 없이 쓰면 다음 낱말을 값으로 먹는다(main.ts parseArgs와 같게).
const IRIS_BOOL_FLAGS = new Set(['json', 'help', 'force', 'no-common', 'no-engine', 'open', 'all', 'follow', 'fixes-baseline', 'once', 'yes', 'apply', 'tools-only', 'raw', 'clear', 'unread', 'threads', 'sent', 'show', 'live', 'prompt']);

/** `iris connect <바꾸는 하위 명령>` 모양이면 그 모양(예: "iris connect logout")을, 아니면 null.
 *  경로로 부르는 것(bin/iris.mjs 등), 앞의 환경 변수 대입, connect 앞뒤의 옵션(--json · --home <폴더> · --user <아이디> 등)도 본다. */
export function connectChange(command: string): string | null {
  for (const m of command.matchAll(IRIS_WORD)) {
    const rest = command.slice(m.index! + m[0].length).split(/[;&|\n)]/)[0]!;
    const toks = rest.split(/[\s"'`]+/).filter(Boolean);
    // main.ts parseArgs처럼 위치 인자만 모은다: --x=값 · 값을 받지 않는 옵션은 그 낱말만, 다른 --옵션은 다음 낱말까지 건너뛴다.
    const pos: string[] = [];
    for (let i = 0; i < toks.length && pos.length < 2; i++) {
      const t = toks[i]!;
      if (t === '--') {
        pos.push(...toks.slice(i + 1, i + 3));
        break;
      }
      if (t.startsWith('--')) {
        if (!t.includes('=') && !IRIS_BOOL_FLAGS.has(t.slice(2))) i++;
        continue;
      }
      if (t.startsWith('-')) continue;
      pos.push(t);
    }
    if (pos[0] !== 'connect') continue;
    const sub = pos[1];
    if (sub && CONNECT_CHANGE_SUBS.has(sub)) return `iris connect ${sub}`;
  }
  return null;
}

/** 에이전트 셸에서 승인 방식과 상관없이 막는 명령: 키체인 읽기, 연결 계정을 바꾸는 iris connect. 거부 글은 permissions.ts decide가 정한다. */
export function shellBlocked(command: string): string | null {
  return keychainRead(command) ?? connectChange(command);
}

// ───────────────────────── 셸 명령 분류 ─────────────────────────

const READONLY_CMDS = new Set(['ls', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'pwd', 'echo', 'which', 'file', 'stat', 'du', 'df', 'date', 'whoami', 'uname', 'tree', 'diff', 'sort', 'uniq', 'cut', 'true', 'test', '[', 'basename', 'dirname', 'realpath', 'printf', 'jq', 'env', 'printenv', 'cd']);
const GIT_READONLY = new Set(['status', 'diff', 'log', 'show', 'rev-parse', 'ls-files', 'blame', 'describe', 'shortlog', 'reflog', 'merge-base', 'cat-file', 'ls-tree', 'grep']);
const EXTERNAL_RE = [
  /\bgit\s+(?:-\S+\s+\S+\s+)*push\b/, /\bgh\s+(?!(?:pr|issue|run|repo|release|workflow)\s+(?:view|list|status|diff|checks)\b|auth\s+status\b|--version\b)\S/,
  // 짧은 옵션은 묶어 쓰거나 값을 붙여 쓸 수 있다(-dsecret · -sd x · -Ffile=@a · -Tup.txt). -X/--request는 대소문자를 가리지 않고 본다.
  /\b(?:curl|wget)\b[^|;&]*\s(?:-[A-Za-z]*X\s*|--request[\s=]+|--method[\s=]+)(?:POST|PUT|PATCH|DELETE)/i,
  /\b(?:curl|wget)\b[^|;&]*\s(?:-(?!-)[A-Za-z0-9#:]*[dFT]|--data\S*|--json\b|--form\S*|--upload-file\b|--post-(?:data|file)\b)/,
  /\b(?:ssh|scp|sftp|rsync\s+\S*\s*\S+@\S+:)\b/, /\b(?:npm|pnpm|yarn)\s+publish\b/, /\bdocker\s+push\b/, /\b(?:kubectl|helm|terraform|aws|gcloud|az|vercel|netlify|fly|heroku)\b/,
  /\bgit\s+remote\s+(?:add|set-url)\b/, /\bmail\b|\bsendmail\b|\bosascript\b|\bopen\s+(?:-a\s+)?\S*(?:https?:|mailto:)/,
];
const DESTRUCTIVE_RE = [
  /\brm\s+(?:-\S*[rRf]\S*\s+)+/, /\bgit\s+reset\s+--hard\b/, /\bgit\s+clean\s+-\S*[fdx]/, /\bgit\s+checkout\s+(?:--\s+)?\.(?:\s|$)/, /\bgit\s+branch\s+-D\b/, /\bgit\s+(?:rebase|filter-branch|update-ref|gc\s+--prune)/,
  /\bgit\s+stash\s+(?:drop|clear)\b/, /\bsudo\b/, /\bdd\s+/, /\bmkfs\b/, /\bchmod\s+-R\b/, /\bchown\s+-R\b/, /\b(?:kill|pkill|killall)\b/, /\bshutdown\b|\breboot\b/, /\btruncate\b/, /\bfind\b[^|;&]*\s-delete\b/,
  /\bdrop\s+(?:table|database)\b/i, /\bdelete\s+from\b/i, /:\(\)\s*\{/,
];

/** 셸 명령을 읽기 전용 / 일반 실행 / 파괴적 / 외부 동작으로 나눈다. 애매하면 더 조심스러운 쪽으로 본다. */
export function classifyCommand(command: string): ActionKind {
  const c = command.trim();
  if (EXTERNAL_RE.some((re) => re.test(c))) return 'external';
  if (DESTRUCTIVE_RE.some((re) => re.test(c))) return 'destructive';
  // 치환·리다이렉트(파일로 쓰기)가 있으면 읽기 전용이 아니다. 2>&1, >/dev/null 은 허용.
  const stripped = c.replace(/\d?>&\d/g, '').replace(/\d?>\s*\/dev\/null/g, '');
  if (/[`]|\$\(|>|<\(/.test(stripped)) return 'exec';
  for (const seg of stripped.split(/&&|\|\||;|\||\n/)) {
    const words = seg.trim().split(/\s+/).filter(Boolean);
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!)) words.shift();
    if (!words.length) continue;
    const cmd = words[0]!;
    if (cmd === 'git') {
      let i = 1;
      while (i < words.length && words[i]!.startsWith('-')) i += words[i] === '-C' || words[i] === '-c' ? 2 : 1;
      const sub = words[i] ?? '';
      if (GIT_READONLY.has(sub)) continue;
      if ((sub === 'branch' || sub === 'remote' || sub === 'tag' || sub === 'stash') && (words.length === i + 1 || /^(-v|-a|-vv|--list|list|-l|show)$/.test(words[i + 1] ?? ''))) continue;
      return 'exec';
    }
    if (cmd === 'find') {
      if (/\s-(exec|execdir|ok|delete|fprint)\b/.test(seg)) return 'exec';
      continue;
    }
    if (cmd === 'sed' && !/\s-i\b/.test(seg)) continue;
    if ((cmd === 'node' || cmd === 'python3' || cmd === 'python' || cmd === 'npm' || cmd === 'go' || cmd === 'cargo') && /^(--version|-v|-V|version)$/.test(words[1] ?? '')) continue;
    if (!READONLY_CMDS.has(cmd)) return 'exec';
  }
  return 'read';
}

// ───────────────────────── 기본 도구 ─────────────────────────

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

const readFile: Tool = {
  spec: {
    name: 'read_file',
    description: '텍스트 파일을 읽는다. 줄 번호를 붙여 돌려준다. 큰 파일은 offset(시작 줄, 1부터)과 limit(줄 수)로 필요한 부분만 읽는다.',
    input_schema: { type: 'object', properties: { path: { type: 'string', description: '작업 폴더 기준 상대 경로 또는 절대 경로' }, offset: { type: 'integer' }, limit: { type: 'integer' } }, required: ['path'] },
  },
  classify(input, ctx) {
    const r = resolvePath(ctx, str(input.path));
    return { kind: 'read', outside: r.outside ? r.abs : undefined, summary: `읽기 ${input.path}` };
  },
  async run(input, ctx) {
    const { abs } = resolvePath(ctx, str(input.path));
    if (!existsSync(abs)) throw new Error(`파일이 없습니다: ${input.path}`);
    if (statSync(abs).isDirectory()) throw new Error(`폴더입니다. list_files를 쓰세요: ${input.path}`);
    const buf = readFileSync(abs);
    if (buf.subarray(0, 8000).includes(0)) throw new Error(`텍스트 파일이 아닙니다(이진 파일): ${input.path}`);
    const lines = buf.toString('utf8').split('\n');
    const start = Math.max(1, Number(input.offset) || 1);
    const limit = Math.min(Math.max(1, Number(input.limit) || 2000), 5000);
    const slice = lines.slice(start - 1, start - 1 + limit);
    const body = slice.map((l, i) => `${String(start + i).padStart(5)}\t${l}`).join('\n');
    const more = start - 1 + limit < lines.length ? `\n…(${lines.length}줄 중 ${start}~${start + slice.length - 1}줄. offset으로 이어서 읽으라)` : '';
    return capResult(body + more);
  },
};

const viewImage: Tool = {
  spec: {
    name: 'view_image',
    description: '이미지 파일(PNG · JPEG · GIF · WebP)을 직접 본다. 화면 갈무리, 도표, 디자인 시안, 만든 그림처럼 글로는 확인할 수 없는 것을 볼 때 쓴다. 이미지는 이 결과 바로 뒤에 붙는다. 한 번에 한 장.',
    input_schema: { type: 'object', properties: { path: { type: 'string', description: '작업 폴더 기준 상대 경로 또는 절대 경로' } }, required: ['path'] },
  },
  classify(input, ctx) {
    const r = resolvePath(ctx, str(input.path));
    return { kind: 'read', outside: r.outside ? r.abs : undefined, summary: `이미지 보기 ${input.path}` };
  },
  async run(input, ctx) {
    if (!ctx.attach) throw new Error('이 실행에서는 이미지를 볼 수 없습니다.');
    const { abs } = resolvePath(ctx, str(input.path));
    const a = saveImageFile(ctx.home, ctx.session.id, abs);
    ctx.attach(toImageRef(a));
    return `이미지를 붙였다: ${a.name} (${a.media_type}, ${Math.max(1, Math.round(a.bytes / 1024))}KB). 이 결과 바로 뒤에서 볼 수 있다. 이 모델이 이미지를 받지 못하면 자리 표시 글만 보인다 — 그때는 보지 못했다고 보고하라.`;
  },
};

const mediaGenerate: Tool = {
  spec: {
    name: 'media_generate',
    description: '이 컴퓨터에서 도는 생성 서버로 이미지나 음악을 만든다(밖으로 나가는 것은 없다). 사용자가 그림·삽화·배경 음악처럼 새로 만든 미디어를 원할 때 쓴다. 한 번에 하나만 만들 수 있고, 이미지는 수십 초~몇 분, 음악은 더 걸린다. 만든 파일은 작업 폴더의 generated/ 아래에 저장된다. 셸의 curl·python으로 생성 서버를 직접 부르지 않는다.',
    input_schema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['image', 'music'] },
        prompt: { type: 'string', description: '무엇을 만들지. 이미지는 장면·구도·화풍을, 음악은 장르·분위기·악기를 적는다. 영어로 적으면 대체로 더 잘 나온다.' },
        name: { type: 'string', description: '파일 이름에 쓸 짧은 이름(선택)' },
        size: { type: 'string', enum: ['512x512', '768x768', '1024x1024', '1024x768', '768x1024'], description: '이미지 크기(기본 1024x1024)' },
        duration_seconds: { type: 'number', description: '음악 길이(10~120초, 기본 30초)' },
        lyrics: { type: 'string', description: '음악의 가사(선택). 비우면 연주곡.' },
        seed: { type: 'number', description: '같은 결과를 다시 얻고 싶을 때(선택)' },
      },
      required: ['kind', 'prompt'],
    },
  },
  classify(input) {
    return { kind: 'write', summary: `${input.kind === 'music' ? '음악' : '이미지'} 생성: ${str(input.prompt).replace(/\s+/g, ' ').slice(0, 120)}` };
  },
  async run(input, ctx) {
    if (!ctx.hooks.media) throw new Error('이 실행에서는 미디어 생성을 쓸 수 없습니다(설정에서 꺼져 있습니다).');
    const r = await ctx.hooks.media(input);
    if (!r.image) return `${r.text}\n들어 보지 않았으니 품질은 사용자가 판단해야 한다. 그 사실과 파일 위치를 사용자에게 알려라.`;
    // 만든 그림은 직접 보고 요청과 맞는지 확인하게 한다.
    try {
      if (!ctx.attach) throw new Error('이 실행에서는 이미지를 붙일 수 없다');
      ctx.attach(toImageRef(saveImageFile(ctx.home, ctx.session.id, r.path)));
      return `${r.text}\n만든 이미지를 이 결과 바로 뒤에 붙였다. 직접 보고 요청과 맞는지 확인한 뒤 사용자에게 파일 위치와 함께 알려라. 이미지가 보이지 않으면 보지 못했다고 적는다.`;
    } catch (e) {
      return `${r.text}\n이미지를 붙이지 못했다(${(e as Error).message}). 보지 않았으니 품질은 사용자가 판단해야 한다고 알려라.`;
    }
  },
};

const listFiles: Tool = {
  spec: {
    name: 'list_files',
    description: '폴더의 파일 목록을 본다. git 저장소면 추적 중인 파일과 새 파일을(.gitignore 반영), 아니면 폴더를 훑는다. pattern으로 경로에 들어 있어야 할 글자를 줄 수 있다.',
    input_schema: { type: 'object', properties: { path: { type: 'string', description: '폴더 경로(기본: 작업 폴더)' }, pattern: { type: 'string', description: '경로에 포함돼야 하는 문자열 또는 정규식' } } },
  },
  classify(input, ctx) {
    const r = resolvePath(ctx, str(input.path) || '.');
    return { kind: 'read', outside: r.outside ? r.abs : undefined, summary: `목록 ${input.path ?? '.'}` };
  },
  async run(input, ctx) {
    const { abs } = resolvePath(ctx, str(input.path) || '.');
    if (!existsSync(abs)) throw new Error(`폴더가 없습니다: ${input.path}`);
    let files: string[];
    const git = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: abs, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    if (git.status === 0) files = git.stdout.split('\n').filter(Boolean);
    else {
      files = [];
      const walk = (dir: string, depth: number) => {
        if (files.length > 5000 || depth > 8) return;
        for (const e of readdirSync(dir, { withFileTypes: true })) {
          if (e.name === 'node_modules' || e.name === '.git') continue;
          const p = join(dir, e.name);
          if (e.isDirectory()) walk(p, depth + 1);
          else files.push(relative(abs, p));
        }
      };
      walk(abs, 0);
    }
    if (input.pattern) {
      let re: RegExp;
      try {
        re = new RegExp(str(input.pattern));
      } catch {
        re = new RegExp(str(input.pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      }
      files = files.filter((f) => re.test(f));
    }
    files.sort();
    return files.length ? capResult(`${files.slice(0, 1500).join('\n')}${files.length > 1500 ? `\n…(${files.length}개 중 1500개. pattern으로 좁히라)` : ''}`) : '(파일 없음)';
  },
};

const search: Tool = {
  spec: {
    name: 'search',
    description: '파일 내용을 정규식으로 찾는다(파일:줄:내용). path로 폴더나 파일을, glob으로 파일 이름 패턴(예: "*.ts")을 좁힐 수 있다.',
    input_schema: { type: 'object', properties: { pattern: { type: 'string', description: '정규식' }, path: { type: 'string' }, glob: { type: 'string' } }, required: ['pattern'] },
  },
  classify(input, ctx) {
    const r = resolvePath(ctx, str(input.path) || '.');
    return { kind: 'read', outside: r.outside ? r.abs : undefined, summary: `찾기 /${input.pattern}/` };
  },
  async run(input, ctx) {
    const { abs } = resolvePath(ctx, str(input.path) || '.');
    const hasRg = spawnSync('rg', ['--version'], { encoding: 'utf8' }).status === 0;
    const args = hasRg
      ? ['-n', '--no-heading', '--max-columns', '300', '-e', str(input.pattern), ...(input.glob ? ['-g', str(input.glob)] : []), abs]
      : ['-rnE', '--exclude-dir=.git', '--exclude-dir=node_modules', ...(input.glob ? [`--include=${str(input.glob)}`] : []), '-e', str(input.pattern), abs];
    const r = spawnSync(hasRg ? 'rg' : 'grep', args, { cwd: ctx.cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    if (r.status === 1) return '(일치하는 줄 없음)';
    if (r.status !== 0) throw new Error((r.stderr || '검색 실패').slice(0, 500));
    const lines = r.stdout.split('\n').filter(Boolean).map((l) => (l.startsWith(`${abs}/`) ? l.slice(abs.length + 1) : l));
    return capResult(`${lines.slice(0, 400).join('\n')}${lines.length > 400 ? `\n…(${lines.length}줄 중 400줄. 패턴을 좁히라)` : ''}`);
  },
};

const writeFile: Tool = {
  spec: {
    name: 'write_file',
    description: '파일을 새로 만들거나 통째로 덮어쓴다. 기존 파일의 일부만 바꿀 때는 edit_file을 쓴다.',
    input_schema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
  },
  classify(input, ctx) {
    const r = resolvePath(ctx, str(input.path));
    return { kind: 'write', outside: r.outside ? r.abs : undefined, guarded: guardedPath(ctx.cwd, r.abs, r.outside) ?? undefined, summary: `쓰기 ${input.path} (${str(input.content).length}자)` };
  },
  async run(input, ctx) {
    const { abs } = resolvePath(ctx, str(input.path));
    const existed = existsSync(abs);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, str(input.content));
    return `${existed ? '덮어썼습니다' : '만들었습니다'}: ${input.path} (${str(input.content).split('\n').length}줄)`;
  },
};

const editFile: Tool = {
  spec: {
    name: 'edit_file',
    description: '파일에서 old_string을 new_string으로 바꾼다. old_string은 파일에 정확히 한 번 나와야 한다(공백·들여쓰기 포함). 여러 곳을 모두 바꾸려면 replace_all을 true로 준다.',
    input_schema: { type: 'object', properties: { path: { type: 'string' }, old_string: { type: 'string' }, new_string: { type: 'string' }, replace_all: { type: 'boolean' } }, required: ['path', 'old_string', 'new_string'] },
  },
  classify(input, ctx) {
    const r = resolvePath(ctx, str(input.path));
    return { kind: 'write', outside: r.outside ? r.abs : undefined, guarded: guardedPath(ctx.cwd, r.abs, r.outside) ?? undefined, summary: `고치기 ${input.path}` };
  },
  async run(input, ctx) {
    const { abs } = resolvePath(ctx, str(input.path));
    if (!existsSync(abs)) throw new Error(`파일이 없습니다: ${input.path}`);
    const text = readFileSync(abs, 'utf8');
    const old = str(input.old_string);
    if (!old) throw new Error('old_string이 비어 있습니다.');
    const count = text.split(old).length - 1;
    if (count === 0) throw new Error('old_string을 파일에서 찾지 못했습니다. read_file로 지금 내용을 확인하세요(공백·들여쓰기까지 같아야 합니다).');
    if (count > 1 && !input.replace_all) throw new Error(`old_string이 ${count}번 나옵니다. 앞뒤 줄을 더 넣어 한 곳만 가리키거나 replace_all을 true로 주세요.`);
    writeFileSync(abs, input.replace_all ? text.split(old).join(str(input.new_string)) : text.replace(old, () => str(input.new_string)));
    return `고쳤습니다: ${input.path} (${count}곳)`;
  },
};

const bash: Tool = {
  spec: {
    name: 'bash',
    description: '작업 폴더에서 셸 명령을 실행하고 출력과 종료 코드를 돌려준다. 테스트·빌드·git 조회 등에 쓴다. git push·PR 생성 같은 외부 공개 동작은 막혀 있다. 오래 걸리면 timeout_sec을 준다(기본 120, 최대 600).',
    input_schema: { type: 'object', properties: { command: { type: 'string' }, timeout_sec: { type: 'integer' } }, required: ['command'] },
  },
  classify(input, ctx) {
    return { ...classifyShell(str(input.command), ctx), shell: true, summary: `$ ${str(input.command).replace(/\s+/g, ' ').slice(0, 200)}` };
  },
  async run(input, ctx) {
    const timeoutMs = Math.min(Math.max(Number(input.timeout_sec) || 120, 1), 600) * 1000;
    const r = await sh(str(input.command), { cwd: ctx.cwd, env: workerEnv(ctx.home, ctx.repo, ctx.env), timeoutMs, signal: ctx.signal, keep: 200_000 });
    const out = r.output.trimEnd();
    const status = r.timedOut ? `제한 시간(${timeoutMs / 1000}초) 초과로 중단` : r.spawnError ? `실행 실패: ${r.spawnError}` : `종료 코드 ${r.code}`;
    return capResult(`${out || '(출력 없음)'}\n[${status}]`);
  },
};

const webFetch: Tool = {
  spec: {
    name: 'web_fetch',
    description: '웹 주소의 내용을 읽어 온다(GET만). HTML은 글자만 추려 돌려준다. 클라우드 메타데이터 · 링크 로컬 주소와 사용자가 막은 사이트는 읽지 않고, 이 컴퓨터(localhost) · 사설망 주소는 사용자가 풀어 두지 않았으면 읽지 않는다.',
    input_schema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  },
  classify(input) {
    return { kind: 'network', summary: `웹 읽기 ${str(input.url).slice(0, 200)}` };
  },
  async run(input, ctx) {
    const url = new URL(str(input.url));
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('http(s) 주소만 읽을 수 있습니다.');
    // 주소 차단: 이름을 푼 주소를 판정하고 그 주소로만 접속한다. 리다이렉트는 옮겨 간 주소마다 같은 검사를 하며 따라간다(src/core/url-guard.ts).
    const res = await guardedFetch(url, { signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(30_000)]), headers: { 'user-agent': 'iris-agent' } }, ctx.urlPolicy?.() ?? { allowPrivate: false, sites: [] });
    const type = res.headers.get('content-type') ?? '';
    let text = await res.text();
    if (type.includes('html')) text = text.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n');
    return untrusted('web_fetch', capResult(`[HTTP ${res.status} · ${type || '종류 모름'}]\n${text.trim()}`), `url="${url.href.replace(/"/g, '%22').slice(0, 300)}"`);
  },
};

const webSearch: Tool = {
  spec: {
    name: 'web_search',
    description: '웹에서 찾는다. 최신 정보, 이 컴퓨터에 없는 문서·오류 메시지의 원인, 라이브러리 사용법처럼 기억만으로 답하면 틀릴 수 있는 것을 확인할 때 쓴다. 결과의 주소를 더 읽으려면 web_fetch를 쓴다. 검색어에 비밀번호·키·개인 정보를 넣지 않는다.',
    input_schema: { type: 'object', properties: { query: { type: 'string', description: '찾을 말. 짧고 구체적으로.' } }, required: ['query'] },
  },
  classify(input) {
    return { kind: 'network', summary: `웹 검색: ${str(input.query).slice(0, 160)}` };
  },
  async run(input, ctx) {
    if (!ctx.hooks.webSearch) throw new Error('이 세션에서는 웹 검색을 쓸 수 없습니다.');
    if (!str(input.query).trim()) throw new Error('query가 비어 있습니다.');
    return capResult(await ctx.hooks.webSearch(str(input.query).trim()), 16_000);
  },
};

const handoff: Tool = {
  spec: {
    name: 'handoff',
    description: '이미 있는 다른 대화(예: 다른 프로젝트를 맡은 대화)에 일을 한 번 넘긴다. 그 대화는 자기 맥락과 작업 폴더에서 처리하고, 끝나면 보고가 이 대화에 한 번 들어온다 — 이 호출은 접수만 하고 바로 돌아오니 기다리지 않는다. 받는 대화는 이 대화를 모르므로 task에 목표 · 관련 파일 · 끝난 상태의 기준을 완결되게 적는다. to는 대화 id나 정확한 제목이다. to를 비우면 넘길 수 있는 대화 목록을 돌려준다. 맥락이 필요 없는 새 일은 delegate를 쓴다. 넘겨받은 요청이나 보고를 처리하는 중에는 쓸 수 없다.',
    input_schema: { type: 'object', properties: { to: { type: 'string', description: '받는 대화의 id 또는 정확한 제목. 비우면 목록을 돌려준다.' }, task: { type: 'string', description: '받는 대화에 줄 완결된 지시' } }, required: ['to'] },
  },
  classify(input) {
    return { kind: 'read', summary: str(input.to).trim() ? `일 넘기기 → ${str(input.to).slice(0, 60)}` : '넘길 수 있는 대화 목록' };
  },
  async run(input, ctx) {
    if (!ctx.hooks.handoff) throw new Error('이 세션에서는 일을 넘길 수 없습니다(사용자와 하는 대화에서만 됩니다).');
    return capResult(ctx.hooks.handoff(str(input.to), str(input.task)));
  },
};

const delegate: Tool = {
  spec: {
    name: 'delegate',
    description: '독립적으로 처리할 수 있는 하위 작업을 다른 에이전트에게 맡기고 결과를 받는다. 하위 에이전트는 이 대화를 모르므로, task에 목표·관련 파일·끝난 상태의 기준을 스스로 완결되게 적는다. 넓게 찾아 읽어야 하는 조사(결과만 필요하고 읽은 내용이 이 대화를 채우면 안 될 때), 서로 겹치지 않는 부분 작업에 쓴다. 한 메시지에서 여러 번 호출하면 동시에 돌아간다. profile을 주면 그 역할(시스템 프롬프트의 "다른 에이전트" 목록)에게 맡긴다.',
    input_schema: { type: 'object', properties: { title: { type: 'string', description: '짧은 이름' }, task: { type: 'string', description: '하위 에이전트에게 줄 완결된 지시' }, profile: { type: 'string', description: '맡길 프로필 이름(선택). 비우면 나와 같은 프로필.' } }, required: ['title', 'task'] },
  },
  classify(input) {
    return { kind: 'read', summary: `위임${input.profile ? ` → ${str(input.profile)}` : ''}: ${str(input.title)}` };
  },
  async run(input, ctx) {
    if (!ctx.hooks.delegate) throw new Error('이 세션에서는 위임할 수 없습니다(위임 깊이 한도).');
    return capResult(await ctx.hooks.delegate(str(input.task), str(input.title), str(input.profile) || null));
  },
};

const askUser: Tool = {
  spec: {
    name: 'ask_user',
    description: `question에 쓴 글이 곧 사용자가 확인함에서 읽는 글이다 — 아래 보고 형식대로 쓴다(용건, 곧 정해 달라는 것이 첫 줄). 진행하려면 사용자의 결정이 꼭 필요할 때 묻는다. 답이 올 때까지 기다린다. 스스로 정할 수 있는 것은 묻지 말고 정한 뒤 알린다.\n\n${REPORT_FORMAT}`,
    input_schema: { type: 'object', properties: { question: { type: 'string' }, options: { type: 'array', items: { type: 'string' }, description: '고를 수 있는 답(2~4개). 비우면 자유 답변.' } }, required: ['question'] },
  },
  classify(input) {
    return { kind: 'read', summary: `질문: ${str(input.question).slice(0, 120)}` };
  },
  async run(input, ctx) {
    if (!ctx.hooks.askUser) throw new Error('이 세션은 사용자가 지켜보지 않는 실행이라 물을 수 없습니다. 가장 안전한 쪽으로 정하고, 정한 내용과 이유를 보고에 적으세요.');
    return ctx.hooks.askUser(str(input.question), Array.isArray(input.options) ? input.options.map(String) : []);
  },
};

const remember: Tool = {
  spec: {
    name: 'remember',
    description: '다음 세션에도 적용돼야 하는 것을 저장한다. 한 문장으로, 언제 적용되는지가 드러나게 적는다("~할 때는 ~한다"). kind: rule(사용자의 교정·이 프로젝트의 규칙, 기본) | fact(환경·구조에 대한 사실) | pitfall(겪은 실패와 피하는 법). scope: project(이 프로젝트, 기본) | global(모든 프로젝트 — 사용자 승인 뒤 적용).',
    input_schema: { type: 'object', properties: { text: { type: 'string' }, kind: { type: 'string', enum: ['rule', 'fact', 'pitfall'] }, scope: { type: 'string', enum: ['project', 'global'] } }, required: ['text'] },
  },
  classify(input) {
    return { kind: 'read', summary: `기억: ${str(input.text).slice(0, 120)}` };
  },
  async run(input, ctx) {
    if (!ctx.hooks.remember) throw new Error('이 세션에서는 저장할 수 없습니다.');
    return ctx.hooks.remember(str(input.text), str(input.scope) || 'project', str(input.kind) || 'rule');
  },
};

const loadSkill: Tool = {
  spec: {
    name: 'load_skill',
    description: '시스템 프롬프트의 "스킬" 목록에 있는 스킬의 전체 지침을 불러온다. 해당하는 일을 시작하기 전에 불러서 따른다. 스킬 본문이 딸린 파일(references/…, templates/…, scripts/…)을 가리키면 file에 그 상대 경로를 줘서 읽는다.',
    input_schema: { type: 'object', properties: { name: { type: 'string' }, file: { type: 'string', description: '스킬 폴더 안의 딸린 파일 경로(선택)' } }, required: ['name'] },
  },
  classify(input) {
    return { kind: 'read', summary: `스킬 ${str(input.name)}` };
  },
  async run(input, ctx) {
    if (!ctx.hooks.loadSkill) throw new Error('스킬이 없습니다.');
    return capResult(ctx.hooks.loadSkill(str(input.name), str(input.file) || null), 60_000);
  },
};

const mail: Tool = {
  spec: {
    name: 'mail',
    description: '사용자의 AI 비서(우편함으로 연결된 다른 에이전트)에게 편지를 한 통 쓴다. 실시간 대화가 아니라 몇 분 단위로 오가는 편지다 — 이 호출은 접수만 하고 바로 돌아오며, 답장은 나중에 이 대화에 요청으로 들어온다. 사용자가 비서에게 전하거나 물어보라고 했을 때만 쓴다. 비서는 이 대화를 모르므로 body를 완결되게 적고, 비밀번호 · 토큰 같은 값은 적지 않는다. 설정에 따라 사용자 승인을 거친 뒤에 간다.',
    input_schema: { type: 'object', properties: { subject: { type: 'string', description: '편지 제목(한 줄)' }, body: { type: 'string', description: '편지 본문' } }, required: ['subject', 'body'] },
  },
  classify(input) {
    return { kind: 'read', summary: `비서에게 편지: ${str(input.subject).slice(0, 80)}` };
  },
  async run(input, ctx) {
    if (!ctx.hooks.mail) throw new Error('이 세션에서는 편지를 쓸 수 없습니다(우편함이 연결된 사용자 대화에서만 됩니다).');
    return capResult(ctx.hooks.mail(str(input.subject), str(input.body)));
  },
};

export const BUILTIN_TOOLS: Tool[] = [readFile, listFiles, search, writeFile, editFile, bash, viewImage, mediaGenerate, webFetch, webSearch, delegate, handoff, mail, askUser, remember, loadSkill];

/** 도구 입력이 스키마의 필수 항목과 기본 타입을 지키는지 본다. 깨진 입력으로 도구를 돌리지 않는다. */
export function validateInput(spec: ToolSpec, input: unknown): string | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return '입력이 객체가 아닙니다.';
  const obj = input as Row;
  if ('__invalid_json' in obj) return `도구 입력 JSON을 읽을 수 없습니다: ${String(obj.__invalid_json).slice(0, 200)}`;
  for (const k of spec.input_schema.required ?? []) if (obj[k] === undefined || obj[k] === null) return `필수 항목이 없습니다: ${k}`;
  for (const [k, def] of Object.entries(spec.input_schema.properties)) {
    const v = obj[k];
    if (v === undefined || v === null) continue;
    const t = (def as Row).type;
    if (t === 'string' && typeof v !== 'string') return `${k}은(는) 문자열이어야 합니다.`;
    if (t === 'integer' && !(typeof v === 'number' && Number.isFinite(v))) return `${k}은(는) 숫자여야 합니다.`;
    if (t === 'boolean' && typeof v !== 'boolean') return `${k}은(는) true/false여야 합니다.`;
    if (t === 'array' && !Array.isArray(v)) return `${k}은(는) 배열이어야 합니다.`;
  }
  return null;
}
