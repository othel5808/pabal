import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readlinkSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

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

/** 작업 폴더 한때의 상태: 실제 색인(staged) 트리와 작업 폴더 내용(추적 안 된 파일 포함, 무시 파일 빼고) 트리. */
export interface WorktreeSnapshot {
  index: string;
  tree: string;
}

/**
 * 작업 폴더의 지금 상태를 색인 · 작업 폴더 따로 트리로 잡아 둔다. 실제 색인과 작업 폴더는 건드리지 않는다
 * (색인은 사본으로, 작업 폴더는 임시 색인으로 잡는다). 못 잡으면(충돌 중인 색인 등) null.
 */
export function snapshotWorktree(cwd: string): WorktreeSnapshot | null {
  const dir = mkdtempSync(join(tmpdir(), 'iris-snap-'));
  try {
    const idx = git(cwd, ['rev-parse', '--path-format=absolute', '--git-path', 'index']);
    if (!idx.ok || !idx.out) return null;
    const copy = join(dir, 'real-index');
    if (existsSync(idx.out)) copyFileSync(idx.out, copy);
    else if (!git(cwd, ['read-tree', 'HEAD'], { GIT_INDEX_FILE: copy }).ok) return null;
    const index = git(cwd, ['write-tree'], { GIT_INDEX_FILE: copy });
    if (!index.ok || !index.out) return null;
    const env = { GIT_INDEX_FILE: join(dir, 'index') };
    if (!git(cwd, ['read-tree', 'HEAD'], env).ok) return null;
    if (!git(cwd, ['add', '-A', '--', '.'], env).ok) return null;
    const tree = git(cwd, ['write-tree'], env);
    return tree.ok && tree.out ? { index: index.out, tree: tree.out } : null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function sameSnapshot(a: WorktreeSnapshot | null, b: WorktreeSnapshot | null): boolean {
  return Boolean(a && b && a.index === b.index && a.tree === b.tree);
}

/**
 * 작업 폴더를 head 커밋 + snapshotWorktree가 잡은 상태로 되돌린다(snap이 null이면 head 그대로). 파일을 지우는 되돌리기
 * (reset --hard · read-tree -u)는 쓰지 않는다 — 그 길은 버린 실행이 add -f로 추적한 무시된 파일까지 지운다.
 *  1. HEAD만 head로 옮긴다(파일 · 색인은 그대로).
 *  2. 색인을 그때 작업 폴더 내용(snap.tree, 없으면 head)으로 놓고 그 파일들을 작업 폴더에 다시 쓴다 — 그때 추적되던 파일과
 *     그때 있던 무시 안 된 파일(스냅샷에 잡힌 것)이 그때 내용으로 돌아온다.
 *  3. 추적 안 된 파일은 "그때 없었고(색인에 없음) 지금 있으며 무시되지 않는 것"만 지운다(clean, -x 없음). 그때의 .gitignore가
 *     2에서 돌아온 뒤라 그때 무시되던 파일은 지우지 않는다. 버린 실행이 새로 만든 .gitignore에 가려진 파일이 있을 수 있어 한 번 더 한다.
 *  4. 색인만 그때 색인(staged)으로 — 작업 폴더는 건드리지 않는다.
 * 무시된 파일은 어떤 경우에도 지우거나 덮어쓰지 않는다. 한계: 버린 실행이 무시된 파일의 "내용"을 바꾼 것은 되돌리지 않는다
 * (무시된 폴더는 커서 시작 때 통째로 잡아 두지 않는다).
 * 2에서 덮어쓸 파일과 3에서 지울 파일은 먼저 keepDir에 같은 상대 경로로 복사해 둔다 — 실행 중 사용자가 만들거나 고친 파일은
 * 실행이 만든 것과 구별할 수 없으므로, 작업 폴더에서는 빼되(다음 실행에 섞이지 않게) 잃지 않게 한다. 보관할 것이 없으면 폴더를 만들지 않는다.
 * 하나라도 복사하지 못하면 그 자리에서 멈추고 던진다(그 뒤의 덮어쓰기 · 지우기는 하지 않는다). 보관한 상대 경로 목록을 돌려준다.
 */
export function restoreWorktree(cwd: string, head: string, snap: WorktreeSnapshot | null, keepDir: string): string[] {
  const kept: string[] = [];
  const keep = (paths: string[]): void => {
    for (const p of paths) {
      const src = join(cwd, p);
      let st;
      try {
        st = lstatSync(src);
      } catch {
        continue; // 이미 없음(실행이 지운 추적 파일) — 잃을 것이 없다
      }
      if (!st.isFile() && !st.isSymbolicLink()) continue;
      const dst = join(keepDir, p);
      mkdirSync(dirname(dst), { recursive: true });
      rmSync(dst, { force: true });
      if (st.isSymbolicLink()) symlinkSync(readlinkSync(src), dst);
      else copyFileSync(src, dst);
      kept.push(p);
    }
  };
  const list = (args: string[]): string[] => {
    const r = git(cwd, args);
    if (!r.ok) throw new Error(`git ${args[0]} 실패: ${r.err}`);
    return r.out.split('\0').filter(Boolean);
  };
  const clean = (): void => {
    keep(list(['ls-files', '--others', '--exclude-standard', '-z']));
    git(cwd, ['clean', '-fdq']);
  };
  git(cwd, ['reset', '-q', '--soft', head]);
  git(cwd, ['read-tree', snap ? snap.tree : head]);
  keep(list(['diff', '--name-only', '--no-renames', '-z']));
  git(cwd, ['checkout-index', '-a', '-f']);
  clean();
  clean();
  git(cwd, ['read-tree', snap ? snap.index : head]);
  git(cwd, ['update-index', '-q', '--refresh']);
  return kept;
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

/**
 * 커밋 `rev`에서 파일마다의 git blob id. 그 커밋에 없는 파일(지운 파일)은 null.
 * 읽지 못한 파일은 키를 두지 않는다("모름") — 부르는 쪽은 모르면 승인된 것으로 보지 않는다.
 */
export function blobIds(cwd: string, rev: string, paths: string[]): Record<string, string | null> {
  // 경로를 키로 쓰므로 Object.fromEntries로 만든다 — 대입(out[p] = …)은 파일 이름이 __proto__면 원형을 바꾼다.
  const out: [string, string | null][] = [];
  if (!paths.length) return {};
  const r = spawnSync('git', ['--literal-pathspecs', 'ls-tree', '-z', '--full-tree', rev, '--', ...paths], {
    cwd, encoding: 'utf8', env: { ...process.env, ...SYS_ENV }, maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) return {};
  const found = new Map<string, string | undefined>();
  for (const entry of (r.stdout ?? '').split('\0')) {
    const tab = entry.indexOf('\t');
    if (tab < 0) continue;
    const [, type, oid] = entry.slice(0, tab).split(' ');
    // 파일이 아닌 것(하위 모듈 · 폴더)은 "모름"으로 둔다.
    found.set(entry.slice(tab + 1), type === 'blob' && oid ? oid : undefined);
  }
  for (const p of paths) {
    if (!found.has(p)) out.push([p, null]);
    else if (found.get(p)) out.push([p, found.get(p)!]);
  }
  return Object.fromEntries(out);
}

/**
 * 보호 파일 중 승인한 내용과 다른 것(묻을 것)과 같은 것을 가른다.
 * 승인 기록(`ok`)의 값: blob id, 지운 파일은 null, blob을 읽지 못한 파일은 `?<커밋>`(그 커밋에서만 승인된 것으로 본다).
 * 읽지 못함을 null로 적지 않는다 — 그러면 뒤에 그 파일을 지운 것을 이미 승인한 것으로 보게 된다.
 * `pending`의 값은 승인하면 `ok`에 옮겨 적을 값이다.
 */
export function protectedPending(hits: string[], blobs: Record<string, string | null>, ok: Record<string, string | null>, head: string): { pending: Record<string, string | null>; same: string[] } {
  // 경로는 제 키(own property)로만 읽고 쓴다 — `in` · 일반 객체는 __proto__ 같은 이름을 원형과 헷갈린다.
  const pending: [string, string | null][] = [];
  const same: string[] = [];
  for (const f of hits) {
    const cur = Object.hasOwn(blobs, f) ? blobs[f]! : `?${head}`;
    if (Object.hasOwn(ok, f) && ok[f] === cur) same.push(f);
    else pending.push([f, cur]);
  }
  return { pending: Object.fromEntries(pending), same };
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
 * 저장소의 정체 — git 공용 폴더(`--git-common-dir`)의 실제 경로. 같은 저장소를 다른 표기로 가리켜도 같은 값이다:
 * 심볼릭 링크 · 끝 슬래시 · 상대 경로 · 하위 폴더 · 같은 저장소의 다른 worktree(기준 ref를 같이 쓴다),
 * 대소문자를 가리지 않는 파일 시스템에서 대소문자만 다른 표기(`realpathSync.native`가 디스크의 표기로 바꾼다).
 * git 저장소가 아니면 그 경로의 실제 경로.
 */
export function repoIdentity(path: string): string {
  const r = git(resolve(path), ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const dir = r.ok && r.out ? r.out : resolve(path);
  try {
    return realpathSync.native(dir);
  } catch {
    return resolve(dir);
  }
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
