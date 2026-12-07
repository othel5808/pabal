// 대화 화면의 파일 칸(대화 파일 탐색기 3단계)의 순수 로직. 화면(components/FilePanel.tsx)과 시험(test/web-file-panel.test.ts)이 같이 쓴다.
// 서버는 한 폴더씩 읽어 준다(GET /api/files/list) — 트리는 읽은 폴더들로 만들고, 안 읽은 폴더는 펼칠 때 읽는다.
// 상태 필터 "바뀜 · 미추적"은 뿌리 목록의 git 변경 목록(파일 단위, 뿌리 기준 경로)으로 트리를 만들어 안 읽은 폴더의 것도 보인다.
import type {DirListing, FileEntry, FileGitChange, FileGitInfo, FileGitStatus, FileRoot, FileRootsResponse} from './filesDto.ts';

// ───────── 트리 ─────────

export interface PanelNode {
  /** 뿌리 기준 상대 경로(트리 id로도 쓴다) */
  path: string;
  name: string;
  kind: FileEntry['kind'];
  git: FileGitStatus | null;
  /** 폴더 아래 바뀐 파일 수 */
  changed: number;
  /** 등록된 프로젝트의 폴더면 그 이름 */
  project: string | null;
  /** node_modules · .git 같은 큰 폴더 */
  heavy: boolean;
  /** 뿌리 안을 가리키는 링크 */
  link: boolean;
  /** 폴더: 읽었으면 아이들, 안 읽었으면 null. 파일 · 링크 표시 줄: undefined. */
  children?: PanelNode[] | null;
  /** 처음에 펼쳐 둘지 */
  expanded: boolean;
}

/** 경로 → 그 폴더의 목록('' = 뿌리). */
export type Listings = Record<string, DirListing | undefined>;

const isDirKind = (k: FileEntry['kind']) => k === 'dir';

/** 경로의 윗 폴더들('a/b/c' → ['a', 'a/b', 'a/b/c']). */
const chain = (rel: string): string[] => {
  const parts = rel.split('/').filter(Boolean);
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
};

/**
 * 읽은 목록들로 트리를 만든다. 기본 작업 폴더를 볼 때 그 안의 프로젝트 폴더는 펼쳐 둔다(사용자 결정 4 — 펼치면 읽는다).
 * expandTo를 주면(대화의 폴더가 뿌리 안쪽일 때) 그 길의 폴더들도 펼쳐 둔다.
 */
export function buildTree(listings: Listings, opts: {expandTo?: string} = {}): PanelNode[] {
  const top = listings[''];
  if (!top) return [];
  const isWorkspace = top.root.kind === 'workspace';
  const open = new Set(chain(opts.expandTo ?? ''));
  const build = (l: DirListing): PanelNode[] =>
    l.entries.map(en => {
      const node: PanelNode = {
        path: en.path,
        name: en.name,
        kind: en.kind,
        git: en.git,
        changed: en.changed,
        project: en.project?.name ?? null,
        heavy: en.heavy,
        link: en.link,
        expanded: isDirKind(en.kind) && ((isWorkspace && en.project !== null) || open.has(en.path)),
      };
      if (isDirKind(en.kind)) {
        const sub = listings[en.path];
        node.children = sub ? build(sub) : null;
      }
      return node;
    });
  return build(top);
}

/** 미리 순서대로 편 경로(읽은 아이만). 시험 · 화면의 "찾은 것 없음" 판단에 쓴다. */
export function flatPaths(nodes: PanelNode[]): string[] {
  const out: string[] = [];
  const walk = (ns: PanelNode[]) => {
    for (const n of ns) {
      out.push(n.path);
      if (n.children) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

// ───────── 상태 · 필터 ─────────

export type FileFilter = 'all' | 'changed' | 'untracked' | 'ignored';
export const FILE_FILTERS: {value: FileFilter; label: string}[] = [
  {value: 'all', label: '전체'},
  {value: 'changed', label: '바뀜'},
  {value: 'untracked', label: '미추적'},
  {value: 'ignored', label: '무시'},
];

/** 트리 · 변경 묶음의 상태 표시(장팀장 기준의 한 글자 + 뜻). */
export const STATUS_INFO: Record<FileGitStatus, {short: string; label: string; variant: 'orange' | 'green' | 'red' | 'blue' | 'neutral'}> = {
  modified: {short: 'M', label: '바뀜', variant: 'orange'},
  added: {short: 'A', label: '추가', variant: 'green'},
  deleted: {short: 'D', label: '지움', variant: 'red'},
  untracked: {short: 'U', label: '미추적', variant: 'blue'},
  ignored: {short: 'I', label: '무시', variant: 'neutral'},
};

export function matchFilter(s: FileGitStatus | null, f: FileFilter): boolean {
  if (f === 'all') return true;
  if (f === 'changed') return s !== null && s !== 'ignored';
  if (f === 'untracked') return s === 'untracked';
  return s === 'ignored';
}

/** 폴더 아래 바뀐 파일 수(''이면 전부). */
export function changedUnder(changes: Pick<FileGitChange, 'path'>[], dir: string): number {
  if (!dir) return changes.length;
  const pre = `${dir}/`;
  return changes.filter(c => c.path.startsWith(pre)).length;
}

const byDirThenName = (a: PanelNode, b: PanelNode): number => {
  const ad = a.children !== undefined;
  const bd = b.children !== undefined;
  if (ad !== bd) return ad ? -1 : 1;
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
};

/** 변경 목록(파일 단위 경로)으로 트리를 만든다. 폴더는 모두 펼치고 폴더마다 바뀐 수를 센다. */
function treeFromChanges(changes: FileGitChange[]): PanelNode[] {
  const root: PanelNode[] = [];
  const dirs = new Map<string, PanelNode>();
  const dirNode = (path: string): PanelNode[] => {
    if (!path) return root;
    const had = dirs.get(path);
    if (had) return had.children!;
    const parent = dirNode(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
    const n: PanelNode = {path, name: path.split('/').pop()!, kind: 'dir', git: null, changed: changedUnder(changes, path), project: null, heavy: false, link: false, children: [], expanded: true};
    dirs.set(path, n);
    parent.push(n);
    return n.children!;
  };
  for (const c of changes) {
    const at = c.path.includes('/') ? c.path.slice(0, c.path.lastIndexOf('/')) : '';
    dirNode(at).push({path: c.path, name: c.path.split('/').pop()!, kind: 'file', git: c.status, changed: 0, project: null, heavy: false, link: false, expanded: false});
  }
  const sort = (ns: PanelNode[]) => {
    ns.sort(byDirThenName);
    for (const n of ns) if (n.children) sort(n.children);
  };
  sort(root);
  return root;
}

/**
 * 조건에 맞는 노드를 남긴다: 맞은 노드는 아이째, 아이 가운데 맞은 것이 있는 폴더는 그것만 품고 펼친다.
 * keepUnread면 안 읽은 폴더(children null)는 속을 모르니 접힌 채 남긴다 — 펼치면 읽고 그때 다시 거른다.
 */
function keep(nodes: PanelNode[], hit: (n: PanelNode) => boolean, keepUnread = false): PanelNode[] {
  const out: PanelNode[] = [];
  for (const n of nodes) {
    if (hit(n)) {
      out.push(n);
      continue;
    }
    if (n.children === null && keepUnread) {
      out.push({...n, expanded: false});
      continue;
    }
    if (n.children) {
      const sub = keep(n.children, hit, keepUnread);
      if (sub.length) out.push({...n, children: sub, expanded: true});
    }
  }
  return out;
}

/**
 * 경로로 찾기 · 상태 필터. git이 아니면 필터는 쓰지 않는다.
 * "바뀜 · 미추적"은 변경 목록으로 만든 트리, "무시"는 읽은 목록에서 무시된 항목. 찾기는 읽은 목록(필터면 그 트리) 안에서 경로에 든 글자로.
 */
export function filterTree(nodes: PanelNode[], opts: {query: string; filter: FileFilter; git: FileGitInfo | null}): PanelNode[] {
  let base = nodes;
  const f = opts.git ? opts.filter : 'all';
  if (f === 'changed' || f === 'untracked') base = treeFromChanges(opts.git!.changes.filter(c => matchFilter(c.status, f)));
  else if (f === 'ignored') base = keep(nodes, n => n.git === 'ignored');
  const q = opts.query.trim().toLowerCase();
  return q ? keep(base, n => n.path.toLowerCase().includes(q), true) : base;
}

/** 거른 트리에서 경로에 query가 든 노드 수(안 읽어 접힌 채 남겨 둔 폴더는 걸린 것이 아니다). "맞는 것 없음" 판단에 쓴다. */
export function countHits(nodes: PanelNode[], query: string): number {
  const q = query.trim().toLowerCase();
  let n = 0;
  for (const x of nodes) {
    if (q && x.path.toLowerCase().includes(q)) n++;
    if (x.children) n += countHits(x.children, q);
  }
  return n;
}

/** 찾는 동안 저절로 읽는 폴더 수의 상한(뿌리 포함, 읽어 둔 폴더를 센다). 넘으면 남은 폴더는 펼쳐서 찾는다. */
export const FIND_MAX_DIRS = 200;

/**
 * 경로로 찾는 동안 다음에 읽을 폴더들(읽은 목록 속 안 읽은 폴더, 얕은 것부터). 큰 폴더(node_modules 등) · 읽기 실패한 폴더는 뺀다.
 * max(기본 FIND_MAX_DIRS)에서 이미 읽은 폴더 수를 뺀 만큼만 준다.
 */
export function findTargets(listings: Listings, opts: {failed?: Iterable<string>; max?: number} = {}): string[] {
  const failed = new Set(opts.failed ?? []);
  const read = Object.keys(listings).filter(k => listings[k]);
  const room = (opts.max ?? FIND_MAX_DIRS) - read.length;
  if (room <= 0) return [];
  const out: string[] = [];
  const depth = (p: string) => p.split('/').length;
  for (const k of read.sort((a, b) => (a === '' ? 0 : depth(a)) - (b === '' ? 0 : depth(b)) || (a < b ? -1 : a > b ? 1 : 0))) {
    for (const en of listings[k]!.entries) {
      if (en.kind !== 'dir' || en.heavy || listings[en.path] || failed.has(en.path)) continue;
      out.push(en.path);
    }
  }
  return out.slice(0, room);
}

/** 늦게 온 응답 버리기: begin()으로 받은 표가 지금 것일 때만 응답을 쓴다. 나중 begin() · cancel()이 앞 표를 무르게 한다. */
export function createLatest() {
  let n = 0;
  return {
    begin: (): number => ++n,
    isCurrent: (t: number): boolean => t === n,
    cancel: (): void => {
      n++;
    },
  };
}

export interface RootsTicket {
  id: number;
  /** 이 요청의 응답으로 "어디"를 그 대화의 폴더로 되돌릴지. */
  reset: boolean;
}

/**
 * 뿌리 목록 요청. 늦게 온 응답은 버리되(createLatest와 같다), 아직 적용되지 않은 초기화(대화 · 프로젝트가 바뀜)는
 * 뒤에 겹친 일반 새로고침이 이어받는다 — 새로고침이 초기화 요청을 무르게 해도 "어디"는 그 대화의 폴더로 돌아간다.
 * 초기화는 지금 것인 요청이 적용되거나(done) 사용자가 직접 고르면(cancel) 끝난다.
 */
export function createRootsRequests() {
  let n = 0;
  let pendingReset = false;
  return {
    begin: (reset: boolean): RootsTicket => {
      pendingReset = pendingReset || reset;
      return {id: ++n, reset: pendingReset};
    },
    isCurrent: (t: RootsTicket): boolean => t.id === n,
    done: (t: RootsTicket): void => {
      if (t.id === n) pendingReset = false;
    },
    cancel: (): void => {
      n++;
      pendingReset = false;
    },
  };
}

/** 경로 한 줄 아래의 git 한 줄. */
export function gitHeadText(git: FileGitInfo | null): string {
  if (!git) return 'git 아님';
  const head = git.head ? `${git.head.hash} ${git.head.subject}`.trim() : '커밋 없음';
  return `${git.branch ?? '브랜치 없음'} · ${head}${git.ahead !== null ? ` · push 전 ${git.ahead}` : ''}`;
}

// ───────── "어디" ─────────

const usable = (r: FileRoot | undefined): r is FileRoot => Boolean(r && r.viewable && r.exists);

/** 기본값: 그 대화의 폴더(프로젝트가 있으면 그 프로젝트, 없으면 기본 작업 폴더). 볼 수 없는 · 없는 뿌리는 기본값이 되지 않는다. */
export function defaultWhere(resp: FileRootsResponse): string {
  const sid = resp.session?.root_id;
  if (sid && usable(resp.roots.find(r => r.id === sid))) return sid;
  return 'workspace';
}

/** 지금 고른 것을 지킬지: 대화 · 대화의 프로젝트가 바뀌었으면(reset) 그 대화의 폴더로, 고른 것이 볼 수 없게 됐으면 기본값으로. */
export function whereFor(current: string | null, resp: FileRootsResponse, opts: {reset: boolean}): string {
  if (opts.reset || !current || !usable(resp.roots.find(r => r.id === current))) return defaultWhere(resp);
  return current;
}

export interface WhereOption {
  value: string;
  label: string;
  description?: string;
  disabled: boolean;
}

/** 고르기 목록: 맨 위 "이 대화의 폴더 — 이름", 그 아래 기본 작업 폴더와 다른 프로젝트들. 볼 수 없는 것은 까닭과 함께 막는다. */
export function whereOptions(resp: FileRootsResponse): WhereOption[] {
  const sid = resp.session?.root_id ?? null;
  const own = sid ? resp.roots.find(r => r.id === sid) : undefined;
  const ordered = [...(own ? [own] : []), ...resp.roots.filter(r => r !== own && r.kind === 'workspace'), ...resp.roots.filter(r => r !== own && r.kind !== 'workspace')];
  return ordered.map(r => {
    const disabled = !r.viewable || !r.exists;
    const why = !r.viewable ? r.reason ?? '볼 수 없습니다.' : !r.exists ? '폴더가 없습니다.' : r.path ?? undefined;
    return {value: r.id, label: r === own ? `이 대화의 폴더 — ${r.name}` : r.name, disabled, ...(why ? {description: why} : {})};
  });
}

// ───────── 열림 · 폭 기억(이 브라우저) ─────────

export const FILE_PANEL_KEY = 'iris.filePanel';
export const FILE_PANEL_DEFAULT_WIDTH = 300;
export const FILE_PANEL_MIN_WIDTH = 240;
export const FILE_PANEL_MAX_WIDTH = 720;

export interface PanelPrefs {
  open: boolean;
  width: number;
}
interface PrefStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const clampWidth = (w: number) => Math.min(FILE_PANEL_MAX_WIDTH, Math.max(FILE_PANEL_MIN_WIDTH, Math.round(w)));

/** 없음 · 깨진 값 · 저장소 차단이면 닫힘 · 기본 폭. */
export function readPanelPrefs(store: PrefStore | null): PanelPrefs {
  const def = {open: false, width: FILE_PANEL_DEFAULT_WIDTH};
  try {
    const raw = store?.getItem(FILE_PANEL_KEY);
    if (!raw) return def;
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== 'object') return def;
    const o = v as {open?: unknown; width?: unknown};
    return {
      open: typeof o.open === 'boolean' ? o.open : def.open,
      width: typeof o.width === 'number' && Number.isFinite(o.width) ? clampWidth(o.width) : def.width,
    };
  } catch {
    return def;
  }
}

export function writePanelPrefs(p: PanelPrefs, store: PrefStore | null): void {
  try {
    store?.setItem(FILE_PANEL_KEY, JSON.stringify({open: p.open, width: clampWidth(p.width)}));
  } catch {
    // 저장소 차단: 기억하지 않을 뿐 칸은 쓴다.
  }
}

// ───────── 고른 파일(4단계의 보기 칸이 받는다) ─────────

export interface PickedFile {
  root: string;
  path: string;
  /** 트리에서 누르면 내용, 변경 묶음에서 누르면 변경 */
  view: 'content' | 'diff';
  /** 내용 찾기에서 누른 줄(1부터) — 보기 칸이 그 줄을 강조하고 그리로 옮긴다. */
  line?: number;
}

/**
 * 칸의 effect가 다시 돌 때 정말 바뀐 것이 있는지. 좁은 화면에서 보기가 화면을 채우는 동안 칸은 React Activity로 숨긴 채 남는데,
 * 다시 보일 때 effect가 다시 돈다 — 그때 "어디"를 대화의 폴더로 되돌리거나 다시 읽지 않게 한다.
 * changed: 대화 · 프로젝트가 앞서 본 것과 다를 때만(처음 포함) 참. reloaded: 다시 읽기 번호가 처음 본 것 이후로 바뀌었을 때만 참.
 */
export function createFolderWatch() {
  let folder: string | null = null;
  let reload: number | null = null;
  return {
    changed(sessionId: string, projectId: string | null): boolean {
      const key = JSON.stringify([sessionId, projectId]);
      if (key === folder) return false;
      folder = key;
      return true;
    },
    reloaded(key: number): boolean {
      const first = reload === null;
      const diff = reload !== key;
      reload = key;
      return !first && diff;
    },
  };
}
