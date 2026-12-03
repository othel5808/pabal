// 숨긴 경로를 읽지 못하게 작업자·리뷰어 CLI를 macOS 샌드박스(sandbox-exec) 안에서 돌린다.
// 프로젝트에 "숨길 경로"가 있을 때만 쓴다. 이전 시도의 결과물·기록을 못 보게 하고 처음부터 풀게 하려는 장치다.
// 막는 것은 파일 내용 읽기 · 폴더 목록 보기 · 쓰기다(이름을 아는 경로가 있는지는 알 수 있다). 네트워크는 막지 않는다.
import { existsSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

export const SANDBOX_EXEC = '/usr/bin/sandbox-exec';

export function sandboxAvailable(): boolean {
  return process.platform === 'darwin' && existsSync(SANDBOX_EXEC);
}

/**
 * 프로젝트의 숨길 경로와 실행기로 작업자를 샌드박스 안에서 돌려야 하는지, 그럴 수 없으면 왜인지.
 * 엔진(작업자 실행)과 실제 CLI 점검(iris doctor --live)이 같은 규칙을 쓰도록 한 곳에 둔다.
 * 숨길 경로가 하나라도 있으면("!"뿐이어도) 샌드박스가 필요하다. 쓸 수 없으면 숨기지 않고 돌리는 대신 실패해야 한다(error).
 */
export function sandboxRequirement(hide: string[] | undefined, runner: string, available: boolean = sandboxAvailable()): { sandbox: boolean; error: string | null } {
  if (!hide?.length || runner === 'fake') return { sandbox: false, error: null };
  if (runner === 'native') return { sandbox: true, error: '이 프로젝트에는 숨길 경로가 있는데, native 실행기는 Iris 안에서 돌아 샌드박스에 넣을 수 없습니다. CLI 실행기(claude · codex · agy · shell) 프로필을 쓰세요.' };
  if (!available) return { sandbox: true, error: '이 프로젝트에는 숨길 경로가 있는데, 이 컴퓨터에는 샌드박스(macOS sandbox-exec)가 없습니다.' };
  return { sandbox: true, error: null };
}

/** "~" 풀기, 절대 경로로, 심볼릭 링크는 실제 경로로(샌드박스는 실제 경로로 판정한다). */
export function realPath(p: string): string {
  let abs = p === '~' ? homedir() : p.startsWith('~/') ? join(homedir(), p.slice(2)) : p;
  if (!isAbsolute(abs)) abs = resolve(abs);
  // 없는 경로는 있는 조상까지만 실제 경로로 바꾼다.
  const tail: string[] = [];
  let cur = abs;
  while (!existsSync(cur)) {
    const up = resolve(cur, '..');
    if (up === cur) return abs;
    tail.unshift(cur.slice(up.length).replace(/^\//, ''));
    cur = up;
  }
  try {
    return join(realpathSync(cur), ...tail);
  } catch {
    return abs;
  }
}

/** 숨길 경로 목록 다듬기. "!"로 시작하면 "숨긴 폴더 안이지만 열어 둘 곳"이다. */
export function parseHide(list: string[]): { hide: string[]; keep: string[] } {
  const hide: string[] = [];
  const keep: string[] = [];
  for (const raw of list) {
    const s = raw.trim();
    if (!s) continue;
    if (s.startsWith('!')) keep.push(realPath(s.slice(1).trim()));
    else hide.push(realPath(s));
  }
  return { hide, keep };
}

const q = (p: string) => `"${p.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const target = (p: string) => {
  let dir = true;
  try {
    dir = statSync(p).isDirectory();
  } catch {}
  return dir ? `(subpath ${q(p)})` : `(literal ${q(p)})`;
};
// 내용 읽기와 목록 보기(file-read-data), 쓰기를 막는다. 있는지 확인(metadata)은 둔다 — 막으면 열어 둔 하위 폴더로 들어가지도 못한다.
const deny = (p: string) => `(deny file-read-data file-write* ${target(p)})`;
const allow = (p: string) => `(allow file-read-data file-write* ${target(p)})`;
const allowRead = (p: string) => `(allow file-read-data ${target(p)})`;

/** CLI 로그인 폴더에서 지난 대화가 쌓이는 곳. */
const CLAUDE_HISTORY = ['projects', 'file-history', 'todos', 'plans', 'tasks', 'debug', 'session-env', 'sessions', 'paste-cache', 'backups', 'history.jsonl'];
const CODEX_HISTORY = ['sessions', 'archived_sessions', 'history.jsonl', 'log'];
const AGY_HISTORY = ['brain', 'conversations', 'annotations', 'implicit', 'persistent_terminals', 'log', 'cli.log'];

/** 그 경로 아래에 지금 있는 파일들(자신이 파일이면 자신). 너무 많으면 null. */
function existingFiles(root: string, max: number): string[] | null {
  const out: string[] = [];
  const walk = (p: string): boolean => {
    let st;
    try {
      st = statSync(p);
    } catch {
      return true;
    }
    if (!st.isDirectory()) {
      out.push(p);
      return out.length <= max;
    }
    let names: string[] = [];
    try {
      names = readdirSync(p);
    } catch {}
    for (const n of names) if (!walk(join(p, n))) return false;
    return true;
  };
  return walk(root) ? out : null;
}

export interface SandboxInput {
  /** 프로젝트에 적힌 숨길 경로("!경로"는 예외). */
  hide: string[];
  /** Iris 데이터 홈. 통째로 숨기고 필요한 곳만 연다. */
  irisHome: string;
  /** 이 실행의 작업 폴더. */
  cwd: string;
  taskId: string;
  runner: string;
  /** 계정의 CLI 로그인 폴더(없으면 그 CLI의 기본 위치). */
  configDir?: string | null;
  /** 실행기가 써야 하는 파일·폴더(예: Codex의 마지막 메시지 파일, 저장소의 .git). */
  writable?: string[];
  /**
   * 쓰기를 가둘지. macOS에서는 샌드박스 안에서 또 샌드박스를 걸 수 없어(실측: sandbox_apply가 거부된다)
   * Codex는 자기 샌드박스를 끄고 돌려야 한다. 그 대신 여기서 같은 제한을 건다:
   * 'workspace' = 작업 폴더 · 임시 폴더 · CLI 홈에만 쓴다, 'readonly' = 작업 폴더에도 못 쓴다(리뷰).
   */
  confineWrites?: 'workspace' | 'readonly';
}

/** 샌드박스 규칙 글을 만든다. 뒤에 나오는 규칙이 앞의 것을 이긴다. */
export function buildProfile(i: SandboxInput): string {
  const { hide, keep } = parseHide(i.hide);
  const home = realPath(i.irisHome);
  const cwd = realPath(i.cwd);
  const out: string[] = ['(version 1)', '(allow default)'];
  if (i.confineWrites) {
    out.push('; 쓰기는 임시 폴더와 아래에서 여는 곳에만');
    out.push('(deny file-write*)');
    out.push('(allow file-write* (subpath "/private/tmp") (subpath "/private/var/folders") (subpath "/dev"))');
  }
  out.push('; Iris 운영 데이터(다른 작업의 폴더 · 로그 · DB)는 숨긴다', deny(home));
  for (const sub of ['shims', 'skills']) if (existsSync(join(home, sub))) out.push(allowRead(join(home, sub)));
  out.push('; 사용자가 숨기라고 한 경로');
  for (const p of hide) out.push(deny(p));
  for (const p of keep) out.push(allow(p));
  out.push('; 이 실행의 작업 폴더');
  out.push(i.confineWrites === 'readonly' ? allowRead(cwd) : allow(cwd));

  // CLI 로그인 폴더: 프로그램이 스스로 써야 하니 열어 두되, 시작할 때 이미 있던 지난 대화는 숨긴다.
  const slug = i.taskId.replace(/[^a-zA-Z0-9]/g, '-');
  if (i.runner === 'claude') {
    const dir = realPath(i.configDir || join(homedir(), '.claude'));
    out.push('; Claude 로그인 폴더 — 지난 대화 기록은 숨긴다');
    out.push(allow(dir));
    for (const name of CLAUDE_HISTORY) {
      const p = join(dir, name);
      if (!existsSync(p)) continue;
      let children: string[] | null = null;
      try {
        if (statSync(p).isDirectory()) children = readdirSync(p);
      } catch {}
      if (children === null) out.push(deny(p));
      // 폴더 자체는 열어 둔다(새 기록을 쓸 수 있게). 이미 있던 항목만 하나씩 숨긴다. 같은 작업의 것은 둔다.
      else for (const c of children) if (!c.includes(slug)) out.push(deny(join(p, c)));
    }
  } else if (i.runner === 'codex') {
    const dir = realPath(i.configDir || join(homedir(), '.codex'));
    out.push('; Codex 홈 — 지난 대화 기록은 읽지 못하게 한다(쓰기는 둔다)');
    out.push(allow(dir));
    // Codex는 자기 세션 파일을 쓰고 다시 읽는다(실측: 폴더째 막으면 기록 저장이 실패한다). 그래서 시작할 때 이미 있던 파일만 하나씩 막는다.
    for (const name of CODEX_HISTORY) {
      const p = join(dir, name);
      if (!existsSync(p)) continue;
      const files = existingFiles(p, 200);
      if (files === null) out.push(`(deny file-read-data ${target(p)})`);
      else for (const f of files) out.push(`(deny file-read-data (literal ${q(f)}))`);
    }
  }
  if (i.runner === 'agy') {
    // Antigravity CLI는 로그인 폴더를 바꿀 수 없다(기본 위치만 쓴다). 시작할 때 이미 있던 지난 대화 · 계획 파일만 읽지 못하게 한다.
    const dir = realPath(join(homedir(), '.gemini', 'antigravity-cli'));
    out.push('; Antigravity 홈 — 지난 대화 기록은 읽지 못하게 한다(쓰기는 둔다)');
    for (const name of AGY_HISTORY) {
      const p = join(dir, name);
      if (!existsSync(p)) continue;
      // 대화마다 항목이 하나씩 생기는 구조라, 이미 있던 항목을 하나씩 막는다. 너무 많으면 폴더째 막는다.
      let children: string[] | null = null;
      try {
        if (statSync(p).isDirectory()) children = readdirSync(p);
      } catch {}
      if (children === null || children.length > 150) out.push(`(deny file-read-data ${target(p)})`);
      else for (const c of children) out.push(`(deny file-read-data ${target(join(p, c))})`);
    }
  }
  for (const w of i.writable ?? []) out.push(allow(realPath(w)));
  const text = `${out.join('\n')}\n`;
  // sandbox-exec는 규칙 글이 65535바이트를 넘으면 받지 않는다(실측).
  if (Buffer.byteLength(text) > 60_000) throw new Error(`샌드박스 규칙이 너무 깁니다(${Buffer.byteLength(text)}바이트, 한도 약 64KB). 숨길 경로나 CLI 로그인 폴더의 지난 기록을 줄여야 합니다.`);
  return text;
}

export function writeProfile(path: string, input: SandboxInput): string {
  writeFileSync(path, buildProfile(input));
  return path;
}
