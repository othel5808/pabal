import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

export interface GitResult {
  ok: boolean;
  code: number;
  out: string;
  err: string;
}

// 시스템이 하는 git 동작은 사용자 설정(서명·훅)에 좌우되지 않게 한다.
const SYS_ENV = { GIT_AUTHOR_NAME: 'iris', GIT_AUTHOR_EMAIL: 'iris@localhost', GIT_COMMITTER_NAME: 'iris', GIT_COMMITTER_EMAIL: 'iris@localhost', GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' };

export function git(cwd: string, args: string[], env: Record<string, string> = {}): GitResult {
  const r = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'advice.detachedHead=false', ...args], {
    cwd, encoding: 'utf8', env: { ...process.env, ...SYS_ENV, ...env }, maxBuffer: 64 * 1024 * 1024,
  });
  return { ok: r.status === 0, code: r.status ?? -1, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() || (r.error?.message ?? '') };
}

export function revParse(cwd: string, ref: string): string | null {
  const r = git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  return r.ok ? r.out : null;
}

export function isDirty(cwd: string): boolean {
  return git(cwd, ['status', '--porcelain']).out !== '';
}

export function mergeBase(cwd: string, a: string, b: string): string | null {
  const r = git(cwd, ['merge-base', a, b]);
  return r.ok ? r.out : null;
}

export function isAncestor(cwd: string, ancestor: string, descendant: string): boolean {
  return git(cwd, ['merge-base', '--is-ancestor', ancestor, descendant]).ok;
}

/** 작업 전용 worktree를 최신 기준 브랜치에서 만든다. 이미 있으면 그대로 쓴다(P-02). */
export function ensureWorktree(repo: string, path: string, branch: string, base: string): GitResult {
  if (existsSync(path) && git(path, ['rev-parse', '--is-inside-work-tree']).ok) return { ok: true, code: 0, out: 'exists', err: '' };
  git(repo, ['worktree', 'prune']);
  if (revParse(repo, `refs/heads/${branch}`)) return git(repo, ['worktree', 'add', path, branch]);
  return git(repo, ['worktree', 'add', '-b', branch, path, base]);
}

export function removeWorktree(repo: string, path: string, branch: string | null): void {
  if (existsSync(path)) git(repo, ['worktree', 'remove', '--force', path]);
  git(repo, ['worktree', 'prune']);
  if (branch) git(repo, ['branch', '-D', branch]);
}

/** 작업자가 남긴 변경을 시스템이 커밋한다. 변경이 없으면 null. */
export function commitAll(cwd: string, message: string): string | null {
  if (!isDirty(cwd)) return null;
  git(cwd, ['add', '-A']);
  const r = git(cwd, ['commit', '--no-verify', '-m', message]);
  return r.ok ? revParse(cwd, 'HEAD') : null;
}

export function changedFiles(cwd: string, base: string, head = 'HEAD'): string[] {
  const r = git(cwd, ['diff', '--name-only', `${base}...${head}`]);
  return r.ok && r.out ? r.out.split('\n') : [];
}

export function diffStat(cwd: string, base: string, head = 'HEAD'): string {
  return git(cwd, ['diff', '--stat', `${base}...${head}`]).out;
}

export function diffText(cwd: string, base: string, head = 'HEAD', max = 200_000): string {
  const out = git(cwd, ['diff', `${base}...${head}`]).out;
  return out.length > max ? `${out.slice(0, max)}\n…(diff가 길어 ${out.length - max}자 생략)` : out;
}

/**
 * base..head 커밋별 패치 지문(`git patch-id --stable`)을 오래된 커밋부터 늘어놓는다.
 * 다시 올려(rebase) 커밋 해시가 바뀌어도 고친 내용이 같으면 지문이 같다. 읽지 못하면 null.
 * 머지 커밋이 끼어 있으면 null이다 — 머지 커밋에만 든 변경(충돌 해결 등)은 지문에 잡히지 않고 다시 올리면 사라지므로,
 * 그런 범위는 "같은 변경"이라고 증명할 수 없다.
 */
export function patchIds(cwd: string, base: string, head: string): string[] | null {
  const merges = git(cwd, ['rev-list', '--merges', '--count', `${base}..${head}`]);
  if (!merges.ok || merges.out !== '0') return null;
  const log = spawnSync('git', ['log', '--reverse', '-p', '--no-color', '--no-ext-diff', '--format=commit %H', `${base}..${head}`], {
    cwd, encoding: 'utf8', env: { ...process.env, ...SYS_ENV }, maxBuffer: 256 * 1024 * 1024,
  });
  if (log.status !== 0) return null;
  const pid = spawnSync('git', ['patch-id', '--stable'], { cwd, input: log.stdout, encoding: 'utf8', env: { ...process.env, ...SYS_ENV }, maxBuffer: 64 * 1024 * 1024 });
  if (pid.status !== 0) return null;
  return pid.stdout.split('\n').filter(Boolean).map((l) => l.split(' ')[0]!);
}

/** 기준 브랜치가 체크아웃된 worktree 경로(없으면 null). */
export function checkedOutAt(repo: string, branch: string): string | null {
  const r = git(repo, ['worktree', 'list', '--porcelain']);
  let cur: string | null = null;
  for (const line of r.out.split('\n')) {
    if (line.startsWith('worktree ')) cur = line.slice(9);
    else if (line === `branch refs/heads/${branch}`) return cur;
  }
  return null;
}

export function remotes(repo: string): string[] {
  const r = git(repo, ['remote']);
  return r.ok && r.out ? r.out.split('\n') : [];
}

/**
 * 기준 브랜치를 head까지 빨리감기한다. 기준이 어딘가에 체크아웃돼 있으면 그 자리에서 ff-only 머지를,
 * 아니면 이전 값 비교(CAS)로 ref만 옮긴다. 강제 갱신은 하지 않는다.
 */
export function fastForward(repo: string, base: string, head: string, expectedOld: string): GitResult {
  const at = checkedOutAt(repo, base);
  if (at) {
    const cur = revParse(at, 'HEAD');
    if (cur !== expectedOld) return { ok: false, code: 1, out: '', err: `기준 브랜치 ${base}가 예상(${expectedOld.slice(0, 8)})과 다릅니다(${cur?.slice(0, 8)}).` };
    return git(at, ['merge', '--ff-only', head]);
  }
  return git(repo, ['update-ref', `refs/heads/${base}`, head, expectedOld]);
}
