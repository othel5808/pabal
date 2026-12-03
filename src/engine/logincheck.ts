// 실제 CLI 점검: 큐 작업자가 받는 환경 그대로(workerEnv — 대리 스크립트가 앞에 선 PATH · 계정의 로그인 폴더 · 숨길 경로가 있으면 그 샌드박스)
// 각 계정의 CLI가 로그인돼 있는지 본다. 같은 확인을 작업자 환경 밖에서도 해서, "밖에서는 되는데 안에서만 안 되는" 경우를 따로 가린다.
// 테스트는 가짜 작업자로 돌아 이런 회귀를 못 잡는다(docs/planner-review.md 드러난 문제 11: security 대리 스크립트가 Claude Code의 로그인 읽기를 막았다).
//
// 모델을 부르지 않는 확인만 기본으로 쓴다(각 CLI 도움말에서 확인, 2026-12-03):
//   claude auth status --json   로그인돼 있으면 종료 코드 0, {"loggedIn": true, …}. 아니면 1, {"loggedIn": false, …}
//   codex login status          로그인돼 있으면 0. 아니면 1, "Not logged in"
// agy에는 그런 명령이 없다(agy --help). --prompt를 줬을 때만 아주 짧은 요청 하나를 보낸다(사용량이 든다).
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import type { Db, Row } from '../core/db.ts';
import { addInbox } from '../core/tasks.ts';
import { exec } from './exec.ts';
import { ensureShims, workerEnv, workerEnvAsync } from './guard.ts';
import { sandboxAvailable, sandboxRequirement, writeProfile } from './sandbox.ts';
import { classifyFailure } from './runners/types.ts';

export type LoginState = 'ok' | 'not_logged_in' | 'missing' | 'no_check' | 'error';
export type LoginVerdict = LoginState | 'env_blocks';

export interface ProbeResult {
  state: LoginState;
  /** 사람이 읽을 한 줄. CLI 출력은 scrubOutput으로 비밀값(이메일 · 토큰 · 비밀번호 · 키)을 가린 뒤에만 넣는다. */
  detail: string;
}

export interface LoginCheck {
  account: { id: string; name: string; runner: string; config_dir: string | null };
  /** 확인에 쓴 명령(없으면 null). */
  method: string | null;
  /** 큐 작업자가 받는 환경(workerEnv) 안에서. */
  inside: ProbeResult;
  /** 작업자 환경 밖(이 프로세스의 환경 그대로)에서. */
  outside: ProbeResult;
  /**
   * 등록된 프로젝트마다, 엔진이 작업자를 돌릴 때와 같게: 그 프로젝트의 실제 작업 폴더(git이면 기준 브랜치 worktree)에서
   * 그 저장소의 workerEnv로. 숨길 경로가 있으면(macOS) 그 샌드박스 안에서(sandboxed).
   */
  projects: { project: string; sandboxed: boolean; result: ProbeResult }[];
  /** --prompt로 짧은 요청을 보내 본 결과(확인 명령이 없는 CLI만). */
  prompt?: ProbeResult;
  verdict: LoginVerdict;
  message: string;
}

export interface CheckOptions {
  /** 확인 명령 하나의 제한 시간. */
  timeoutMs?: number;
  /** 확인 명령이 없는 CLI(agy)에 짧은 요청을 보낸다. 사용량이 든다. */
  prompt?: boolean;
  promptTimeoutMs?: number;
  /** 샌드박스를 쓸 수 있는지 판정을 바꾼다(테스트용). 기본은 sandboxAvailable. */
  sandboxAvailable?: () => boolean;
}

const STATUS_CMD: Record<string, string[]> = {
  claude: ['auth', 'status', '--json'],
  codex: ['login', 'status'],
};
const CHECKED = new Set(['claude', 'codex', 'agy', 'shell']);
export const PROMPT_TEXT = 'Reply with just: OK';

const SECRET_NAME = /(token|secret|passw(or)?d|passwd|pwd|api[_-]?key|apikey|access[_-]?key|private[_-]?key|credential|cookie|session|auth)/i;
const HIDE = '<가림>';

/**
 * CLI 출력을 doctor 출력 · 서버 로그 · 확인함에 넣기 전에 비밀값을 지운다(이메일만이 아니라).
 * - env에서 이름이 비밀값 같은 변수(…TOKEN · …KEY · …SECRET · …PASSWORD 등)의 값
 * - PEM 블록, `Bearer/Basic/token <값>`, `이름=값` · `"이름": "값"`(이름이 비밀값 같은 것), URL의 사용자 정보 · 쿼리 값
 * - 이메일 주소, 숫자와 글자가 섞인 20자 이상의 불투명한 문자열(API 키 · JWT · 해시)
 * 그 뒤 공백을 한 칸으로 줄이고 300자로 자른다(가린 뒤에 자르므로 비밀값 일부가 남지 않는다).
 */
export function scrubOutput(s: string, env: NodeJS.ProcessEnv = process.env): string {
  let t = s;
  const vals = Object.entries(env)
    .filter(([k, v]) => v && v.length >= 6 && SECRET_NAME.test(k))
    .map(([, v]) => v!)
    .sort((a, b) => b.length - a.length);
  for (const v of vals) t = t.split(v).join(HIDE);
  t = t
    .replace(/-----BEGIN [^-\n]+-----[\s\S]*?(-----END [^-\n]+-----|$)/g, HIDE)
    .replace(/\b(bearer|basic|token)(\s+)[^\s"',;]+/gi, `$1$2${HIDE}`)
    .replace(/(["']?[\w.-]*(?:token|secret|passw(?:or)?d|passwd|pwd|api[_-]?key|apikey|access[_-]?key|private[_-]?key|credential|cookie|session|auth)[\w.-]*["']?\s*[:=]\s*)("[^"]*"?|'[^']*'?|[^\s,;&}]+)/gi, `$1${HIDE}`)
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, `$1${HIDE}@`)
    .replace(/([?&#][^=\s&#?]+=)[^\s&#]+/g, `$1${HIDE}`)
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<이메일>')
    .replace(/[A-Za-z0-9_\-+/=.~]{20,}/g, (m) => (/\d/.test(m) && /[A-Za-z]/.test(m) ? HIDE : m));
  return t.replace(/\s+/g, ' ').trim().slice(0, 300);
}
const redact = (s: string, env?: NodeJS.ProcessEnv) => scrubOutput(s, env);

/** env.PATH에서 실행 파일을 찾는다. spawn이 쓰는 것과 같은 PATH로 본다. */
export function findBin(cmd: string, env: NodeJS.ProcessEnv): string | null {
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (!dir) continue;
    const p = join(dir, cmd);
    try {
      accessSync(p, constants.X_OK);
      return p;
    } catch {}
  }
  return null;
}

function withLoginDir(runner: string, configDir: string | null, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out = { ...env };
  if (configDir && runner === 'claude') out.CLAUDE_CONFIG_DIR = configDir;
  if (configDir && runner === 'codex') out.CODEX_HOME = configDir;
  return out;
}

/**
 * CLI가 알려 주는 인증 방식 가운데 그대로 보여 줘도 되는 이름(claude auth status --json의 authMethod 등).
 * 이 밖의 값은 비밀값이 섞였을 수 있어 보이지 않는다 — CLI가 돌려준 필드는 그대로 옮기지 않는다.
 */
const KNOWN_AUTH_METHODS = new Set(['claude.ai', 'console', 'oauth', 'oauth_token', 'api_key', 'apikeyhelper', 'bedrock', 'vertex', 'foundry', 'third_party', 'none', 'chatgpt']);
function authMethodLabel(v: unknown): string {
  if (typeof v !== 'string' || !v) return '';
  return KNOWN_AUTH_METHODS.has(v.toLowerCase()) ? ` (${v})` : ' (인증 방식: 표시하지 않음)';
}

/**
 * CLI 출력에서 알려진 안내 문구만 골라 낸다. CLI 출력은 그대로 옮기지 않는다 — 패턴으로 가리는 것(scrubOutput)은
 * 이름 없는 짧은 비밀값 등을 놓칠 수 있으므로, doctor 출력 · 서버 로그 · 확인함에는 여기서 고른 고정 문구만 들어간다.
 */
const KNOWN_PHRASES: [RegExp, string][] = [
  [/not logged in/i, 'Not logged in'],
  [/please run \/?login/i, 'Please run /login'],
  [/login required/i, 'Login required'],
  [/invalid api key/i, 'Invalid API key'],
  [/(oauth )?(token|session) (has )?(expired|revoked)|token_expired/i, 'Token expired or revoked'],
  [/could not be refreshed/i, 'Token could not be refreshed'],
  [/invalid_grant/i, 'invalid_grant'],
  [/failed to authenticate|authentication[_ ](error|failed)/i, 'Authentication failed'],
  [/unauthorized|\b401\b/i, 'Unauthorized (401)'],
  [/credit balance is too low/i, 'Credit balance is too low'],
  [/keychain|keyring/i, 'Keychain/keyring error'],
  [/operation not permitted|permission denied|EACCES|EPERM/i, 'Permission denied'],
  [/no such file or directory|ENOENT/i, 'No such file or directory'],
  [/usage limit|rate.?limit|too many requests|\b429\b/i, 'Rate limited'],
  [/ENOTFOUND|ECONNREFUSED|ECONNRESET|network|getaddrinfo/i, 'Network error'],
  [/timed? ?out/i, 'Timed out'],
];
export function safeSummary(text: string): string {
  const hits = KNOWN_PHRASES.filter(([re]) => re.test(text)).map(([, label]) => label);
  if (hits.length) return `CLI 출력: ${hits.join(' · ')}`;
  return text.trim() ? 'CLI 출력은 비밀값이 섞일 수 있어 옮기지 않음' : '출력 없음';
}

/** 확인 명령의 결과를 상태로 나눈다. cmd는 사람이 직접 돌려 볼 명령(출력 원문은 옮기지 않으므로). */
export function classifyStatus(code: number | null, output: string, cmd = ''): ProbeResult {
  const text = output.trim();
  let json: Row | null = null;
  const brace = text.indexOf('{');
  if (brace >= 0) {
    try {
      json = JSON.parse(text.slice(brace));
    } catch {}
  }
  if (json && typeof json.loggedIn === 'boolean') {
    return json.loggedIn ? { state: 'ok', detail: `로그인됨${authMethodLabel(json.authMethod)}` } : { state: 'not_logged_in', detail: '로그인 안 됨 (loggedIn: false)' };
  }
  if (code === 0) return { state: 'ok', detail: '로그인됨' };
  const hint = cmd ? ` — 원문은 \`${cmd}\`로 직접 확인` : '';
  if (/not logged in|login required|please (run )?(\/)?login|loggedIn"?\s*:\s*false/i.test(text) || classifyFailure(text).cls === 'auth') return { state: 'not_logged_in', detail: `로그인 안 됨 (${safeSummary(text)})` };
  return { state: 'error', detail: `종료 코드 ${code}: ${safeSummary(text)}${hint}` };
}

/** spawn 오류에서 오류 코드만(ENOENT 등). 메시지 원문은 옮기지 않는다. */
function spawnCode(msg: string): string {
  return /\b(E[A-Z]{2,})\b/.exec(msg)?.[1] ?? '알 수 없는 오류';
}

/** 모델을 부르지 않는 로그인 확인 하나. */
export async function probeStatus(runner: string, configDir: string | null, env: NodeJS.ProcessEnv, timeoutMs: number, sandbox?: string, cwd: string = tmpdir()): Promise<ProbeResult> {
  const args = STATUS_CMD[runner];
  // shell 계정은 이름이 shell인 실행 파일이 아니라 계정에 적힌 임의 명령(account.command)을 /bin/sh -c로 돈다.
  // 그 명령에는 정해진 로그인 확인이 없고, 돌려 보면 실제 작업(모델 호출 등)이 되므로 실행 파일도 찾지 않고 실행하지도 않는다.
  if (runner === 'shell') return { state: 'no_check', detail: '임의 명령(account.command) 계정 — 로그인 확인 방법이 없음' };
  if (!findBin(runner, env)) return { state: 'missing', detail: `${runner} 실행 파일을 PATH에서 찾지 못함` };
  if (!args) return { state: 'no_check', detail: '모델을 부르지 않는 로그인 확인 명령이 없음' };
  const childEnv = withLoginDir(runner, configDir, env);
  const r = await exec({ cmd: runner, args, cwd, env: childEnv, stdin: '', timeoutMs, sandbox, keep: 8_000 });
  if (r.timedOut) return { state: 'error', detail: `제한 시간(${Math.round(timeoutMs / 100) / 10}초) 초과` };
  if (r.spawnError) return { state: 'error', detail: `실행 실패: ${spawnCode(r.spawnError)}` };
  return classifyStatus(r.code, r.output, `${runner} ${args.join(' ')}`);
}

/** 확인 명령이 없는 CLI(agy)에 아주 짧은 요청 하나를 보낸다. 사용량이 든다. */
async function probePrompt(runner: string, env: NodeJS.ProcessEnv, timeoutMs: number, sandbox?: string, cwd: string = tmpdir()): Promise<ProbeResult> {
  if (runner !== 'agy') return { state: 'no_check', detail: '짧은 요청으로 확인하는 방법을 정해 두지 않은 실행기' };
  if (!findBin(runner, env)) return { state: 'missing', detail: `${runner} 실행 파일을 PATH에서 찾지 못함` };
  const r = await exec({ cmd: 'agy', args: ['-p', PROMPT_TEXT, '--output-format', 'text', '--mode', 'plan'], cwd, env, stdin: '', timeoutMs, sandbox, keep: 8_000 });
  if (r.timedOut) return { state: 'error', detail: `제한 시간(${Math.round(timeoutMs / 1000)}초) 안에 답이 없음` };
  if (r.spawnError) return { state: 'error', detail: `실행 실패: ${spawnCode(r.spawnError)}` };
  if (r.code === 0 && r.output.trim()) return { state: 'ok', detail: '답이 옴' };
  const cls = classifyFailure(r.output).cls;
  return { state: cls === 'auth' ? 'not_logged_in' : 'error', detail: `종료 코드 ${r.code}: ${r.output.trim() ? safeSummary(r.output) : '답 없음'}` };
}

/**
 * 판정. "작업자 환경이 막고 있다"는 밖에서는 로그인되고 작업자 환경(또는 그 샌드박스) 안에서 **로그인 안 됨이 확인된** 경우만이다.
 * 안에서 시간 초과 · 실행 실패 · 샌드박스 규칙 생성 오류 · 실행 파일 없음은 로그인 차단으로 단정하지 않고 확인 실패(error)로 둔다.
 */
export function verdictOf(inside: ProbeResult[], outside: ProbeResult): LoginVerdict {
  const bad = inside.filter((r) => r.state !== 'ok');
  if (!bad.length) return 'ok';
  if (outside.state === 'ok') return bad.some((r) => r.state === 'not_logged_in') ? 'env_blocks' : 'error';
  if (bad.every((r) => r.state === 'no_check') && outside.state === 'no_check') return 'no_check';
  if (inside[0]!.state === 'missing' && outside.state === 'missing') return 'missing';
  if (outside.state === 'not_logged_in' || outside.state === 'missing') return outside.state;
  return outside.state === 'no_check' ? bad[0]!.state : 'error';
}

/** 프로젝트 점검 한 곳을 사람이 읽는 이름으로. */
export function projectPlace(p: { project: string; sandboxed: boolean }): string {
  return p.sandboxed ? `프로젝트 ${p.project}의 샌드박스` : `프로젝트 ${p.project}의 작업 폴더`;
}

function messageOf(c: Omit<LoginCheck, 'message'>): string {
  const places = [{ where: '작업자 환경', result: c.inside }, ...c.projects.map((s) => ({ where: projectPlace(s), result: s.result }))];
  const blocked = places.filter((p) => p.result.state === 'not_logged_in');
  const where = blocked.map((p) => p.where).join(' · ');
  const failed = (blocked[0] ?? places.find((p) => p.result.state !== 'ok'))?.result;
  const failedAt = places.find((p) => p.result.state !== 'ok');
  if (c.prompt && c.verdict !== 'ok') {
    const at = c.projects[0] ? projectPlace(c.projects[0]) : '작업자 환경';
    const what = c.verdict === 'not_logged_in' ? '로그인 안 됨' : c.verdict === 'missing' ? '실행 파일 없음' : '확인 실패';
    return `${what} — ${at} 안에서 보낸 짧은 요청이 실패 (${c.prompt.detail}). 요청은 계정당 하나만 보내므로 작업자 환경 밖과는 비교하지 않았습니다 — 밖에서 \`agy\`를 직접 돌려 보고, 밖에서는 되면 작업자 환경(대리 스크립트 · PATH · 샌드박스 규칙) 쪽을 확인하세요.`;
  }
  switch (c.verdict) {
    case 'ok':
      return c.prompt ? '정상 — 작업자 환경에서 짧은 요청에 답이 옴' : '정상 — 작업자 환경에서 로그인돼 있음';
    case 'env_blocks':
      return `작업자 환경이 로그인을 막고 있다 — 밖에서는 로그인돼 있는데 ${where} 안에서만 안 됨 (${failed?.detail ?? ''}). 대리 스크립트(데이터 홈의 shims) · PATH · 작업 폴더의 설정 · 샌드박스 규칙을 확인하세요.`;
    case 'not_logged_in':
      return `로그인 안 됨 — 작업자 환경 밖에서도 안 됨. 재로그인이 필요합니다.`;
    case 'missing':
      return `실행 파일 없음 — ${c.account.runner}를 PATH에서 찾지 못함`;
    case 'no_check':
      if (c.account.runner === 'shell') return '확인 방법 없음 — shell 계정은 계정에 적힌 임의 명령을 돌리므로 로그인을 확인할 방법이 없습니다(점검은 그 명령을 실행하지 않습니다).';
      return '확인 방법 없음 — 이 CLI에는 모델을 부르지 않는 로그인 확인 명령이 없습니다. --prompt를 주면 짧은 요청 하나로 확인합니다(사용량이 듭니다).';
    default:
      return c.outside.state === 'ok' && failedAt
        ? `확인 실패 — 밖에서는 로그인돼 있고 ${failedAt.where} 안에서는 확인하지 못함 (${failedAt.result.detail}). 로그인 차단으로 단정하지 않습니다 — 다시 확인하세요.`
        : `확인 실패 — ${failed?.detail ?? c.outside.detail}`;
  }
}

/** 점검용 git 호출에 붙이는 설정: 훅 · fsmonitor 명령을 돌리지 않고, 하위 모듈로 내려가지(내려받지) 않는다. */
export const NO_SIDE_EFFECTS_GIT = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'submodule.recurse=false'];

/**
 * 설정된 모든 필터(filter.<이름>.smudge · clean · process)를 빈 명령으로 덮는 -c 인자. 빈 명령이면 git은 내용을 그대로 쓴다.
 * required=true도 끈다(필터가 "실패"했다고 checkout이 멈추지 않게). 이름에 '='나 줄바꿈이 있으면 -c로 덮을 수 없으므로 null.
 */
export function filterOverrides(nulSeparatedKeys: string): string[] | null {
  const names = new Set<string>();
  for (const key of nulSeparatedKeys.split('\0')) {
    const k = key.trim();
    if (!k) continue;
    const last = k.lastIndexOf('.');
    if (!k.toLowerCase().startsWith('filter.') || last <= 'filter.'.length) continue;
    names.add(k.slice('filter.'.length, last));
  }
  const out: string[] = [];
  for (const n of names) {
    if (/[=\n\r]/.test(n)) return null;
    for (const v of ['smudge=', 'clean=', 'process=', 'required=false']) out.push('-c', `filter.${n}.${v}`);
  }
  return out;
}

/** 필터 설정 이름 출력(표준 출력 전체)을 글자로 바꾼다. UTF-8로 그대로 되돌릴 수 없으면(이름이 바뀌면 덮지 못한다) null. */
export function decodeFilterKeys(stdout: Buffer): string | null {
  const s = stdout.toString('utf8');
  return Buffer.from(s, 'utf8').equals(stdout) ? s : null;
}

const FILTER_KEYS_MAX = 4 * 1024 * 1024;

/**
 * <dir>에서 보이는 모든 filter.* 설정 이름(NUL로 나눔)을 읽는다. 표준 출력만 전부 읽고, 너무 크거나 · 시간 초과 · 실패 · UTF-8이 아니면
 * 오류로 돌려준다(그러면 파일을 꺼내지 않는다). 종료 코드 1은 "필터 설정 없음"이다.
 */
function readFilterKeys(dir: string, timeoutMs: number): Promise<{ keys: string } | { error: string }> {
  return new Promise((done) => {
    execFile(
      'git',
      ['-C', dir, ...NO_SIDE_EFFECTS_GIT, 'config', '-z', '--name-only', '--get-regexp', '^filter\\.'],
      { cwd: dir, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, encoding: 'buffer', maxBuffer: FILTER_KEYS_MAX, timeout: timeoutMs, killSignal: 'SIGKILL' },
      (err, stdout) => {
        if (!err) {
          const keys = decodeFilterKeys(stdout);
          return done(keys === null ? { error: 'UTF-8이 아닌 필터 이름이 있음' } : { keys });
        }
        const e = err as unknown as { code?: number | string; killed?: boolean; message: string };
        if (e.code === 1 && stdout.length === 0) return done({ keys: '' });
        if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return done({ error: '필터 설정이 너무 많음' });
        if (e.killed) return done({ error: '제한 시간 초과' });
        done({ error: typeof e.code === 'number' ? `종료 코드 ${e.code}` : spawnCode(String(e.code ?? e.message)) });
      },
    );
  });
}

/** 프로젝트 점검을 돌릴 작업 폴더. 실제 작업과 같은 곳이어야 디렉터리에 따른 설정 · 숨김 규칙이 같게 걸린다. */
export interface Workdir {
  cwd: string | null;
  /** 작업 폴더를 마련하지 못한 까닭(그러면 그 프로젝트의 점검은 확인 실패로 둔다). */
  error?: string;
  /** 그 프로젝트의 작업자 환경(workerEnv). 원격 목록을 제한 시간이 있는 비동기 git 호출로 읽어 만든다(이벤트 루프를 막지 않게). */
  env?: NodeJS.ProcessEnv;
  cleanup: () => Promise<void>;
}

/**
 * 프로젝트의 실제 작업 폴더를 마련한다. 엔진(Engine.workspace)과 같게:
 * git 프로젝트는 데이터 홈의 worktrees 아래에 기준 브랜치의 worktree를 만들고(브랜치는 만들지 않는다 — detached), 끝나면 지운다.
 * git이 아닌 프로젝트는 프로젝트 폴더 그대로다.
 */
export async function prepareWorkdir(home: string, project: Row, timeoutMs: number): Promise<Workdir> {
  const none = async () => {};
  if (project.kind !== 'git') return { cwd: String(project.path), cleanup: none };
  const path = join(home, 'worktrees', `login-check-${randomBytes(4).toString('hex')}`);
  // 점검은 사용자 승인 없이(서버 시작 · doctor --live) 돈다. 저장소의 git 훅(post-checkout · reference-transaction 등)이나
  // fsmonitor 명령 · LFS 내려받기가 외부 동작을 하지 않도록 이 점검의 모든 git 호출에서 끈다(core.hooksPath를 빈 곳으로).
  const gitIn = (dir: string, args: string[], ms = timeoutMs) =>
    exec({
      cmd: 'git',
      args: ['-C', dir, ...NO_SIDE_EFFECTS_GIT, ...args],
      cwd: dir,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1' },
      stdin: '',
      timeoutMs: ms,
      keep: 64_000,
    });
  const git = (args: string[], ms = timeoutMs) => gitIn(String(project.path), args, ms);
  // 정리는 이 점검이 만든 worktree 하나만 지운다. 저장소 전체에 `git worktree prune`을 돌리면
  // 지금 보이지 않는(외장 디스크 · 옮긴 폴더 등) 다른 worktree의 관리 정보까지 지워지므로 쓰지 않는다.
  const cleanup = async () => {
    try {
      if (existsSync(path)) await git(['worktree', 'remove', '--force', path], 15_000);
    } catch {}
    try {
      rmSync(path, { recursive: true, force: true });
    } catch {}
    // remove가 실패했거나(시간 초과 · 만드는 도중 끊김) 관리 정보만 남았으면, gitdir이 이 worktree를 가리키는 것만 지운다.
    try {
      const r = await git(['rev-parse', '--git-common-dir'], 15_000);
      if (r.code === 0) removeOwnAdmin(resolve(String(project.path), r.output.trim()), path);
    } catch {}
  };
  try {
    mkdirSync(join(home, 'worktrees'), { recursive: true });
    const fail = async (why: string): Promise<Workdir> => {
      await cleanup();
      return { cwd: null, error: `작업 폴더(worktree)를 만들지 못함: ${why}`, cleanup: none };
    };
    const why = (r: Awaited<ReturnType<typeof git>>) => (r.timedOut ? '제한 시간 초과' : r.spawnError ? spawnCode(r.spawnError) : `종료 코드 ${r.code} (${safeSummary(r.output)})`);
    // 저장소의 smudge · process 필터(.gitattributes + 설정)는 임의 명령이다. 그래서 파일을 꺼내지 않고 worktree만 만든 뒤(--no-checkout),
    // 그 worktree에서 보이는 모든 필터 설정을 빈 명령으로 덮고 파일을 꺼낸다 — 필터 명령이 돌지 않는다.
    const add = await git(['worktree', 'add', '--no-checkout', '--detach', path, `refs/heads/${project.base_branch}`]);
    if (add.code !== 0 || add.timedOut || add.spawnError) return await fail(why(add));
    // 필터 이름은 표준 출력만, 끝까지 읽는다(exec는 표준 오류를 섞고 꼬리만 남기므로 앞쪽 이름을 놓칠 수 있다 — 그러면 그 필터가 돈다).
    const cfg = await readFilterKeys(path, timeoutMs);
    if ('error' in cfg) return await fail(`필터 설정을 읽지 못함 — ${cfg.error}`);
    const overrides = filterOverrides(cfg.keys);
    if (!overrides) return await fail('덮을 수 없는 이름의 필터 설정이 있음(필터 명령을 돌리지 않으려고 만들지 않음)');
    const co = await gitIn(path, [...overrides, 'reset', '-q', '--hard', 'HEAD']);
    if (co.code !== 0 || co.timedOut || co.spawnError) return await fail(why(co));
    return { cwd: path, cleanup };
  } catch (e) {
    await cleanup();
    return { cwd: null, error: `작업 폴더(worktree)를 만들지 못함: ${spawnCode((e as Error).message)}`, cleanup: none };
  }
}

/** <commonDir>/worktrees/* 가운데 gitdir 파일이 정확히 <path>/.git을 가리키는 관리 정보만 지운다(다른 worktree는 건드리지 않는다). */
export function removeOwnAdmin(commonDir: string, path: string): void {
  const root = join(commonDir, 'worktrees');
  if (!existsSync(root)) return;
  const parent = dirname(path);
  const targets = new Set([join(path, '.git')]);
  try {
    targets.add(join(realpathSync(parent), basename(path), '.git'));
  } catch {}
  for (const name of readdirSync(root)) {
    const admin = join(root, name);
    let gitdir: string;
    try {
      gitdir = readFileSync(join(admin, 'gitdir'), 'utf8').trim();
    } catch {
      continue;
    }
    if (targets.has(gitdir)) rmSync(admin, { recursive: true, force: true });
  }
}

/** 엔진이 이 계정의 실행기로 이 프로젝트의 작업자를 돌릴 때의 샌드박스 조건(엔진과 같은 sandboxRequirement). */
function sandboxNeed(p: Row, runner: string, opts: CheckOptions): { sandbox: boolean; error: string | null } {
  return sandboxRequirement(p.hide_paths as string[] | undefined, runner, (opts.sandboxAvailable ?? sandboxAvailable)());
}

/** 계정 하나를 점검한다. workdirs를 주지 않으면 프로젝트 점검에 쓸 작업 폴더를 스스로 마련하고 지운다. */
export async function checkAccount(db: Db, account: Row, projects: Row[], opts: CheckOptions = {}, workdirs?: Map<string, Workdir>): Promise<LoginCheck> {
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const runner = String(account.runner);
  const configDir: string | null = runner === 'claude' || runner === 'codex' ? account.config_dir ?? null : null;
  const inEnv = workerEnv(db.home, null);
  const outEnv = { ...process.env };
  const isSandboxed = (p: Row) => sandboxNeed(p, runner, opts).sandbox;
  const sbDir = projects.some(isSandboxed) ? mkdtempSync(join(tmpdir(), 'iris-logincheck-')) : null;
  const own = !workdirs && projects.length ? await prepareWorkdirs(db.home, projects, timeoutMs) : null;
  const dirs = workdirs ?? own ?? new Map<string, Workdir>();
  try {
    // 엔진이 작업자를 돌릴 때와 같게: 그 프로젝트의 작업 폴더에서 그 저장소의 workerEnv로. 숨길 경로가 있으면 그 작업 폴더를 cwd로 한 샌드박스 규칙 안에서.
    const projectProbe = (p: Row, probe: (path: string | undefined, cwd: string, env: NodeJS.ProcessEnv) => Promise<ProbeResult>): Promise<ProbeResult> => {
      const wd = dirs.get(String(p.id));
      if (!wd?.cwd) return Promise.resolve({ state: 'error', detail: wd?.error ?? '작업 폴더를 마련하지 못함' });
      if (!wd.env) return Promise.resolve({ state: 'error', detail: '작업자 환경을 만들지 못함' });
      const env = wd.env;
      const need = sandboxNeed(p, runner, opts);
      if (!need.sandbox) return probe(undefined, wd.cwd, env);
      // 작업자는 이 경우 숨기지 않고 돌리는 대신 실패한다. 점검도 샌드박스 없이 정상 판정하지 않는다.
      if (need.error) return Promise.resolve({ state: 'error', detail: need.error });
      let path: string;
      try {
        path = writeProfile(join(sbDir!, `${p.id}.sb`), { hide: p.hide_paths, irisHome: db.home, cwd: wd.cwd, taskId: 'login-check', runner, configDir, confineWrites: runner === 'codex' ? 'workspace' : undefined,
          writable: p.kind === 'git' ? [join(String(p.path), '.git')] : [] });
      } catch (e) {
        return Promise.resolve({ state: 'error', detail: `샌드박스 규칙을 만들지 못함: ${redact((e as Error).message)}` });
      }
      return probe(path, wd.cwd, env);
    };
    const tagged = (results: ProbeResult[]) => results.map((result, i) => ({ project: String(projects[i]!.name), sandboxed: isSandboxed(projects[i]!), result }));
    const [inside, outside, ...sb] = await Promise.all([
      probeStatus(runner, configDir, inEnv, timeoutMs),
      probeStatus(runner, configDir, outEnv, timeoutMs),
      ...(STATUS_CMD[runner] ? projects.map((p) => projectProbe(p, (path, cwd, env) => probeStatus(runner, configDir, env, timeoutMs, path, cwd))) : []),
    ]);
    const base = { account: { id: account.id, name: account.name, runner, config_dir: account.config_dir ?? null }, method: STATUS_CMD[runner] ? `${runner} ${STATUS_CMD[runner]!.join(' ')}` : null, inside: inside!, outside: outside!, projects: tagged(sb) };
    let verdict = verdictOf([inside!, ...base.projects.map((s) => s.result)], outside!);
    let prompt: ProbeResult | undefined;
    if (opts.prompt && verdict === 'no_check' && runner === 'agy') {
      const pt = opts.promptTimeoutMs ?? Math.max(timeoutMs, 90_000);
      // 요청은 계정당 하나만 보낸다(사용량). 작업자가 받는 환경 가운데 가장 엄한 곳 한 곳에서:
      // 숨길 경로가 있는 프로젝트의 샌드박스 > 다른 프로젝트의 작업 폴더 > 프로젝트 없는 작업자 환경. 작업 폴더를 마련한 프로젝트만 고른다.
      const ready = projects.filter((p) => dirs.get(String(p.id))?.cwd && dirs.get(String(p.id))?.env);
      const target = ready.find(isSandboxed) ?? ready[0];
      if (target) {
        const r = await projectProbe(target, (path, cwd, env) => probePrompt(runner, env, pt, path, cwd));
        prompt = r;
        base.projects = [{ project: String(target.name), sandboxed: isSandboxed(target), result: r }];
      } else {
        prompt = await probePrompt(runner, inEnv, pt);
        base.inside = prompt;
      }
      // 안에서 안 돼도 밖에서 두 번째 요청을 보내지 않는다 — 그래서 "작업자 환경이 막고 있다"를 가리지 못한다(메시지에 적는다).
      verdict = prompt.state === 'ok' ? 'ok' : prompt.state === 'no_check' ? 'error' : prompt.state;
    }
    const c = { ...base, ...(prompt ? { prompt } : {}), verdict };
    return { ...c, message: messageOf(c) };
  } finally {
    if (sbDir) rmSync(sbDir, { recursive: true, force: true });
    if (own) await cleanupWorkdirs(own);
  }
}

async function prepareWorkdirs(home: string, projects: Row[], timeoutMs: number): Promise<Map<string, Workdir>> {
  // 엔진은 workerEnv(동기 git)로 만들지만, 점검은 서버가 응답하는 동안 돌므로 제한 시간이 있는 비동기 판으로 만든다.
  const list = await Promise.all(projects.map(async (p) => {
    const [wd, env] = await Promise.all([
      prepareWorkdir(home, p, timeoutMs),
      workerEnvAsync(home, p.kind === 'git' ? String(p.path) : null, timeoutMs).catch((e: Error) => new Error(redact(e.message))),
    ]);
    // 원격 목록을 못 읽어 그 저장소의 workerEnv를 만들 수 없으면, 다른(대체) 환경으로 점검하지 않고 그 프로젝트를 확인 실패로 둔다.
    if (env instanceof Error) return { ...wd, cwd: null, error: wd.error ?? `작업자 환경을 만들지 못함: ${env.message}` };
    return { ...wd, env };
  }));
  return new Map(projects.map((p, i) => [String(p.id), list[i]!]));
}

async function cleanupWorkdirs(dirs: Map<string, Workdir>): Promise<void> {
  await Promise.all([...dirs.values()].map((d) => d.cleanup()));
}

/** 등록된 CLI 계정을 모두 동시에 점검한다. native(API) · fake 계정은 대상이 아니다. */
export async function checkLogins(db: Db, opts: CheckOptions = {}): Promise<LoginCheck[]> {
  // 대리 스크립트를 지금 코드로 다시 만든다(엔진이 시작할 때와 같다). 점검이 옛 스크립트를 보지 않게.
  ensureShims(db.home);
  const accounts = db.all('SELECT * FROM accounts ORDER BY created_at').filter((a) => CHECKED.has(a.runner));
  const projects = db.all('SELECT * FROM projects').map((p) => ({ ...p, hide_paths: safeList(p.hide_paths) }));
  // 프로젝트 점검에 쓸 작업 폴더는 프로젝트마다 한 번 마련해 계정끼리 같이 쓰고, 끝나면 지운다.
  const dirs = await prepareWorkdirs(db.home, accounts.length ? projects : [], opts.timeoutMs ?? 15_000);
  try {
    return await Promise.all(accounts.map((a) => checkAccount(db, a, projects, opts, dirs)));
  } finally {
    await cleanupWorkdirs(dirs);
  }
}

function safeList(v: unknown): string[] {
  try {
    const x = JSON.parse(String(v ?? '[]'));
    return Array.isArray(x) ? x.map(String) : [];
  } catch {
    return [];
  }
}

/**
 * 서버가 뜰 때 한 번: 모델을 부르지 않는 확인만 돌려, 작업자 환경 안에서만 안 되는 계정을 확인함에 알리고 로그에 남긴다.
 * 서버 시작을 막지 않는다 — 호출한 쪽은 기다리지 않는다. 확인마다 제한 시간이 있고 계정끼리 동시에 돈다.
 */
export async function startupLoginCheck(db: Db, opts: { timeoutMs?: number; log?: (line: string) => void } = {}): Promise<LoginCheck[]> {
  const log = opts.log ?? ((s: string) => console.log(s));
  let res: LoginCheck[];
  try {
    res = await checkLogins(db, { timeoutMs: opts.timeoutMs ?? 8_000 });
  } catch (e) {
    log(`로그인 점검: 실패 — ${redact((e as Error).message)}`);
    return [];
  }
  for (const c of res) {
    if (c.verdict !== 'env_blocks') continue;
    log(`로그인 점검: 계정 ${c.account.name}(${c.account.runner}) — ${c.message}`);
    try {
      addInbox(db, {
        kind: 'worker_env_login', account_id: c.account.id, title: `계정 "${c.account.name}": 작업자 환경이 로그인을 막고 있음`,
        body: `서버를 켤 때 로그인을 확인했습니다(모델 호출 없음, ${c.method}).\n\n- 작업자 환경 밖: ${c.outside.detail}\n- 작업자 환경 안: ${c.inside.detail}${c.projects.map((s) => `\n- ${projectPlace(s)} 안: ${s.result.detail}`).join('')}\n\nCLI 자체는 로그인돼 있는데 큐 작업자가 받는 환경(대리 스크립트가 앞에 선 PATH · 프로젝트 작업 폴더 · 샌드박스)에서만 안 됩니다. 이대로면 이 계정을 쓰는 작업이 "Not logged in"으로 실패하고 계정이 인증 막힘으로 빠집니다.\n\n다시 확인: iris doctor --live`,
        options: [{ id: 'ack', label: '확인함', effect: '알림을 닫습니다. 고친 뒤 `iris doctor --live`로 다시 확인하세요.' }],
        dedupe_key: `worker_env_login:${c.account.id}`,
      }, 'engine');
    } catch {}
  }
  return res;
}

/** 인증 막힘 확인함에 "작업자 환경 밖에서는 어떤지"를 덧붙일지. 테스트(IRIS_TEST)에서는 실제 CLI를 부르지 않게 꺼 둔다. */
export const authCompare = { enabled: process.env.IRIS_TEST !== '1', timeoutMs: 15_000 };

/** 계정이 인증 막힘으로 빠질 때: 같은 확인을 작업자 환경 안팎에서 해 보고 그 결과를 확인함 요청에 덧붙인다. 기다리지 않는다. */
export async function noteAuthComparison(db: Db, account: Row, inboxId: string): Promise<void> {
  if (!authCompare.enabled || !STATUS_CMD[account.runner]) return;
  try {
    const configDir: string | null = account.config_dir ?? null;
    const [outside, inside] = await Promise.all([
      probeStatus(account.runner, configDir, { ...process.env }, authCompare.timeoutMs),
      probeStatus(account.runner, configDir, workerEnv(db.home, null), authCompare.timeoutMs),
    ]);
    const how = `(모델 호출 없음: ${account.runner} ${STATUS_CMD[account.runner]!.join(' ')})`;
    let line: string;
    if (outside.state === 'ok' && inside.state === 'error') line = `CLI 자체는 로그인돼 있음 — 작업자 환경 안 확인은 실패(${inside.detail}). \`iris doctor --live\`로 다시 확인하세요.`;
    else if (outside.state === 'ok' && inside.state !== 'ok') line = `CLI 자체는 로그인돼 있음 — 작업자 환경 쪽 문제일 수 있음(대리 스크립트 · PATH). 작업자 환경 안: ${inside.detail}. \`iris doctor --live\`로 확인하세요.`;
    else if (outside.state === 'ok') line = 'CLI 자체는 로그인돼 있음 — 작업자 환경에서도 지금은 확인됨. 일시적인 오류였거나 그 사이 다시 로그인됐을 수 있음.';
    else if (outside.state === 'not_logged_in') line = 'CLI도 로그인 안 됨 — 재로그인 필요.';
    else line = `비교하지 못함 — ${outside.detail}`;
    db.run("UPDATE inbox SET body = body || ? WHERE id = ? AND status = 'pending'", `\n\n로그인 비교 ${how}: ${line}`, inboxId);
  } catch {
    // DB가 닫혔거나(종료 중) 확인 자체가 실패해도 원래 요청은 그대로 둔다.
  }
}

/** iris doctor --live의 종료 코드: 정상 · 확인 방법 없음만이면 0, 그 밖(확인 실패 포함)은 1 — 자동 점검이 실패를 놓치지 않게. */
export function liveExitCode(res: LoginCheck[]): number {
  return res.every((r) => r.verdict === 'ok' || r.verdict === 'no_check') ? 0 : 1;
}
