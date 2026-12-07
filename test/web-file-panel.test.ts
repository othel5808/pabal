// 대화 파일 탐색기 3단계: 대화 화면의 파일 칸. 화면 없이 순수 모듈(web/src/filePanel.ts)을 시험한다.
// 서버 응답 모양(web/src/api.ts의 DirListing · FileRootsResponse)을 지어낸 값으로 넣는다 — 서버 · 디스크를 쓰지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DirListing, FileEntry, FileGitInfo, FileRoot, FileRootsResponse } from '../web/src/filesDto.ts';
import {
  FILE_PANEL_DEFAULT_WIDTH, FILE_PANEL_KEY, buildTree, changedUnder, defaultWhere, filterTree, flatPaths, gitHeadText, matchFilter,
  readPanelPrefs, whereFor, whereOptions, writePanelPrefs, findTargets, FIND_MAX_DIRS, createLatest, createRootsRequests, countHits, createFolderWatch, type PanelNode,
} from '../web/src/filePanel.ts';

const ws: FileRoot = { id: 'workspace', kind: 'workspace', name: '기본 작업 폴더', path: '/tmp/example/home/workspace', project_id: null, exists: true, viewable: true, reason: null };
const shop: FileRoot = { id: 'project:prj_a', kind: 'project', name: '가게', path: '/tmp/example/home/workspace/shop', project_id: 'prj_a', exists: true, viewable: true, reason: null };
const blog: FileRoot = { id: 'project:prj_b', kind: 'project', name: '블로그', path: '/tmp/example/blog', project_id: 'prj_b', exists: true, viewable: true, reason: null };
const home: FileRoot = { id: 'project:prj_h', kind: 'project', name: '홈', path: null, project_id: 'prj_h', exists: true, viewable: false, reason: 'Iris 데이터 홈 자체라 볼 수 없습니다.' };
const gone: FileRoot = { id: 'project:prj_g', kind: 'project', name: '없음', path: '/tmp/example/gone', project_id: 'prj_g', exists: false, viewable: true, reason: null };

const e = (path: string, kind: FileEntry['kind'], more: Partial<FileEntry> = {}): FileEntry => ({
  name: path.split('/').pop()!, path, kind, link: false, size: kind === 'file' ? 10 : null, mtime: 1, git: null, changed: 0, heavy: false, project: null, ...more,
});
const listing = (root: FileRoot, path: string, entries: FileEntry[], git: FileGitInfo | null = null, more: Partial<DirListing> = {}): DirListing => ({
  root, path, entries, total: entries.length, truncated: false, git, ...more,
});
const gitInfo = (changes: FileGitInfo['changes']): FileGitInfo => ({ top: '', branch: 'main', head: { hash: 'abc1234', subject: '처음' }, ahead: 2, changes, changes_truncated: false });

const names = (nodes: PanelNode[]): string[] => nodes.map((n) => n.name);
const find = (nodes: PanelNode[], path: string): PanelNode | undefined => {
  for (const n of nodes) {
    if (n.path === path) return n;
    const c = n.children && find(n.children, path);
    if (c) return c;
  }
  return undefined;
};

test('트리: 읽은 폴더만 아이를 갖고, 안 읽은 폴더는 children이 null(펼치면 읽는다)', () => {
  const listings = {
    '': listing(blog, '', [e('src', 'dir', { changed: 2 }), e('docs', 'dir'), e('.env', 'file'), e('README.md', 'file', { git: 'modified' })], gitInfo([])),
    src: listing(blog, 'src', [e('src/a.ts', 'file', { git: 'modified' }), e('src/b.ts', 'file', { git: 'untracked' })]),
  };
  const t = buildTree(listings);
  assert.deepEqual(names(t), ['src', 'docs', '.env', 'README.md']);
  assert.deepEqual(names(find(t, 'src')!.children!), ['a.ts', 'b.ts']);
  assert.equal(find(t, 'docs')!.children, null);
  assert.equal(find(t, '.env')!.children, undefined, '파일은 아이가 없다');
  assert.equal(find(t, 'src')!.changed, 2, '폴더의 바뀐 수는 서버 값');
  assert.equal(find(t, 'src/a.ts')!.git, 'modified');
});

test('트리: 기본 작업 폴더를 볼 때 그 안의 프로젝트 폴더는 펼쳐 둔다(사용자 결정 4), 프로젝트를 볼 때는 펼치지 않는다', () => {
  const t = buildTree({ '': listing(ws, '', [e('shop', 'dir', { project: { id: 'prj_a', name: '가게' } }), e('notes', 'dir'), e('a.pdf', 'file')]) });
  assert.equal(find(t, 'shop')!.expanded, true);
  assert.equal(find(t, 'shop')!.project, '가게');
  assert.equal(find(t, 'notes')!.expanded, false);
  const p = buildTree({ '': listing(blog, '', [e('sub', 'dir', { project: { id: 'prj_x', name: '안쪽' } })]) });
  assert.equal(find(p, 'sub')!.expanded, false);
});

test('트리: 대화의 폴더가 뿌리 안쪽이면 그 길의 폴더들을 펼쳐 둔다', () => {
  const t = buildTree({ '': listing(ws, '', [e('a', 'dir')]), a: listing(ws, 'a', [e('a/b', 'dir')]) }, { expandTo: 'a/b' });
  assert.equal(find(t, 'a')!.expanded, true);
  assert.equal(find(t, 'a/b')!.expanded, true);
});

test('트리: 뿌리 밖 링크 · 끊긴 링크는 아이 없는 표시 줄이다', () => {
  const t = buildTree({ '': listing(ws, '', [e('out', 'link_outside'), e('bad', 'link_broken')]) });
  assert.equal(find(t, 'out')!.children, undefined);
  assert.equal(find(t, 'out')!.kind, 'link_outside');
  assert.equal(find(t, 'bad')!.kind, 'link_broken');
});

test('상태 필터: 전체 · 바뀜 · 미추적 · 무시', () => {
  assert.equal(matchFilter(null, 'all'), true);
  assert.equal(matchFilter('modified', 'changed'), true);
  assert.equal(matchFilter('added', 'changed'), true);
  assert.equal(matchFilter('deleted', 'changed'), true);
  assert.equal(matchFilter('untracked', 'changed'), true);
  assert.equal(matchFilter('ignored', 'changed'), false);
  assert.equal(matchFilter(null, 'changed'), false);
  assert.equal(matchFilter('untracked', 'untracked'), true);
  assert.equal(matchFilter('modified', 'untracked'), false);
  assert.equal(matchFilter('ignored', 'ignored'), true);
  assert.equal(matchFilter(null, 'ignored'), false);
});

test('폴더별 바뀐 파일 수: 변경 목록에서 그 폴더 아래의 파일을 센다', () => {
  const changes = [
    { path: 'src/a.ts', status: 'modified' as const, add: 1, del: 0 },
    { path: 'src/deep/b.ts', status: 'untracked' as const, add: 3, del: 0 },
    { path: 'srcx/c.ts', status: 'modified' as const, add: 1, del: 1 },
    { path: 'README.md', status: 'modified' as const, add: 1, del: 1 },
  ];
  assert.equal(changedUnder(changes, 'src'), 2);
  assert.equal(changedUnder(changes, 'src/deep'), 1);
  assert.equal(changedUnder(changes, ''), 4);
  assert.equal(changedUnder(changes, 'docs'), 0);
});

const gitListings = () => ({
  '': listing(blog, '', [e('src', 'dir', { changed: 2 }), e('dist', 'dir', { git: 'ignored' }), e('README.md', 'file', { git: 'modified' }), e('.env', 'file', { git: 'ignored' })], gitInfo([
    { path: 'README.md', status: 'modified', add: 1, del: 1 },
    { path: 'src/a.ts', status: 'modified', add: 2, del: 0 },
    { path: 'src/new/x.ts', status: 'untracked', add: 5, del: 0 },
  ])),
  src: listing(blog, 'src', [e('src/new', 'dir', { git: 'untracked', changed: 1 }), e('src/a.ts', 'file', { git: 'modified' }), e('src/z.ts', 'file')]),
});

test('필터 "바뀜": 변경 목록으로 트리를 만든다 — 안 읽은 폴더의 바뀐 파일도 보이고, 폴더마다 바뀐 수를 센다', () => {
  const l = gitListings();
  const t = filterTree(buildTree(l), { query: '', filter: 'changed', git: l[''].git });
  assert.deepEqual(flatPaths(t), ['src', 'src/new', 'src/new/x.ts', 'src/a.ts', 'README.md']);
  assert.equal(find(t, 'src')!.changed, 2);
  assert.equal(find(t, 'src')!.expanded, true);
  assert.equal(find(t, 'src/new/x.ts')!.git, 'untracked');
});

test('필터 "미추적": 미추적 파일만', () => {
  const l = gitListings();
  const t = filterTree(buildTree(l), { query: '', filter: 'untracked', git: l[''].git });
  assert.deepEqual(flatPaths(t), ['src', 'src/new', 'src/new/x.ts']);
});

test('필터 "무시": 읽은 목록에서 무시된 항목(폴더는 통째로)', () => {
  const l = gitListings();
  const t = filterTree(buildTree(l), { query: '', filter: 'ignored', git: l[''].git });
  assert.deepEqual(names(t), ['dist', '.env']);
});

test('경로로 찾기: 대소문자 없이 경로에 든 것, 걸린 것의 윗 폴더는 펼친다', () => {
  const l = gitListings();
  const t = filterTree(buildTree(l), { query: 'A.T', filter: 'all', git: l[''].git });
  // 안 읽은 폴더(src/new · dist)는 속을 모르니 접힌 채 남는다(1회차 검토 지적 — 펼쳐서 찾을 수 있게)
  assert.deepEqual(flatPaths(t), ['src', 'src/new', 'src/a.ts', 'dist']);
  assert.equal(find(t, 'dist')!.children, null);
  assert.equal(find(t, 'src')!.expanded, true);
  // 폴더 이름이 걸리면 그 폴더는 아이째 남는다
  const d = filterTree(buildTree(l), { query: 'src', filter: 'all', git: l[''].git });
  assert.deepEqual(names(find(d, 'src')!.children!), ['new', 'a.ts', 'z.ts']);
  // 필터와 함께
  const both = filterTree(buildTree(l), { query: 'x.ts', filter: 'changed', git: l[''].git });
  assert.deepEqual(flatPaths(both), ['src', 'src/new', 'src/new/x.ts']);
  // 걸린 것이 없으면 안 읽은 폴더만 남는다(속은 아직 모른다)
  assert.deepEqual(flatPaths(filterTree(buildTree(l), { query: '없는이름', filter: 'all', git: l[''].git })), ['src', 'src/new', 'dist']);
  assert.equal(countHits(filterTree(buildTree(l), { query: '없는이름', filter: 'all', git: l[''].git }), '없는이름'), 0);
  assert.equal(countHits(t, 'A.T'), 1);
});

test('필터는 git이 아니면 쓰지 않는다(전체로 본다)', () => {
  const l = { '': listing(ws, '', [e('a.txt', 'file')]) };
  assert.deepEqual(names(filterTree(buildTree(l), { query: '', filter: 'changed', git: null })), ['a.txt']);
});

test('git 한 줄: 브랜치 · 머리 커밋 · push 전 커밋 수 / git 아님', () => {
  assert.equal(gitHeadText(gitInfo([])), 'main · abc1234 처음 · push 전 2');
  assert.equal(gitHeadText({ ...gitInfo([]), ahead: null }), 'main · abc1234 처음');
  assert.equal(gitHeadText({ ...gitInfo([]), branch: null, head: null, ahead: null }), '브랜치 없음 · 커밋 없음');
  assert.equal(gitHeadText(null), 'git 아님');
});

const resp = (session: FileRootsResponse['session']): FileRootsResponse => ({ roots: [ws, shop, blog, home, gone], session });

test('"어디" 기본값: 프로젝트 있는 대화 → 그 프로젝트, 없는 대화 → 기본 작업 폴더', () => {
  assert.equal(defaultWhere(resp({ root_id: 'project:prj_b', rel: '', matched: true })), 'project:prj_b');
  assert.equal(defaultWhere(resp({ root_id: 'workspace', rel: '', matched: true })), 'workspace');
  assert.equal(defaultWhere(resp(null)), 'workspace');
});

test('"어디" 기본값: 볼 수 없는 · 없는 뿌리는 기본값이 되지 않는다', () => {
  assert.equal(defaultWhere(resp({ root_id: 'project:prj_h', rel: '', matched: true })), 'workspace');
  assert.equal(defaultWhere(resp({ root_id: 'project:prj_g', rel: '', matched: true })), 'workspace');
  assert.equal(defaultWhere(resp({ root_id: 'project:없는것', rel: '', matched: true })), 'workspace');
});

test('"어디": 대화 · 프로젝트가 바뀌면 그 대화의 폴더로, 아니면 고른 것을 지킨다(볼 수 없게 되면 기본값)', () => {
  const r = resp({ root_id: 'project:prj_b', rel: '', matched: true });
  assert.equal(whereFor('project:prj_a', r, { reset: true }), 'project:prj_b');
  assert.equal(whereFor('project:prj_a', r, { reset: false }), 'project:prj_a');
  assert.equal(whereFor(null, r, { reset: false }), 'project:prj_b');
  assert.equal(whereFor('project:prj_h', r, { reset: false }), 'project:prj_b');
  assert.equal(whereFor('project:지워진것', r, { reset: false }), 'project:prj_b');
});

test('"어디" 고르기 목록: 맨 위가 "이 대화의 폴더 — 이름", 그 아래 기본 작업 폴더와 다른 프로젝트, 볼 수 없는 것은 까닭과 함께 막힘', () => {
  const o = whereOptions(resp({ root_id: 'project:prj_b', rel: '', matched: true }));
  assert.deepEqual(o.map((x) => x.value), ['project:prj_b', 'workspace', 'project:prj_a', 'project:prj_h', 'project:prj_g']);
  assert.equal(o[0]!.label, '이 대화의 폴더 — 블로그');
  assert.equal(o[1]!.label, '기본 작업 폴더');
  assert.equal(o[3]!.disabled, true);
  assert.equal(o[3]!.description, 'Iris 데이터 홈 자체라 볼 수 없습니다.');
  assert.equal(o[4]!.disabled, true);
  assert.equal(o[4]!.description, '폴더가 없습니다.');
  assert.equal(o[2]!.disabled, false);
  const w = whereOptions(resp({ root_id: 'workspace', rel: '', matched: true }));
  assert.equal(w[0]!.label, '이 대화의 폴더 — 기본 작업 폴더');
  assert.equal(w.filter((x) => x.value === 'workspace').length, 1);
});

const mem = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

test('기억 값: 없음 · 깨짐 → 닫힘 · 기본 폭, 좋은 값은 그대로, 폭은 범위 안으로', () => {
  const def = { open: false, width: FILE_PANEL_DEFAULT_WIDTH };
  assert.deepEqual(readPanelPrefs(null), def);
  assert.deepEqual(readPanelPrefs(mem()), def);
  assert.deepEqual(readPanelPrefs(mem({ [FILE_PANEL_KEY]: '{깨짐' })), def);
  assert.deepEqual(readPanelPrefs(mem({ [FILE_PANEL_KEY]: '"문자"' })), def);
  assert.deepEqual(readPanelPrefs(mem({ [FILE_PANEL_KEY]: JSON.stringify({ open: 'yes', width: 'wide' }) })), def);
  assert.deepEqual(readPanelPrefs(mem({ [FILE_PANEL_KEY]: JSON.stringify({ open: true, width: 420 }) })), { open: true, width: 420 });
  assert.equal(readPanelPrefs(mem({ [FILE_PANEL_KEY]: JSON.stringify({ open: true, width: 10 }) })).width, 240);
  assert.equal(readPanelPrefs(mem({ [FILE_PANEL_KEY]: JSON.stringify({ open: true, width: 99999 }) })).width, 720);
  const throwing = { getItem: () => { throw new Error('차단'); }, setItem: () => { throw new Error('차단'); } };
  assert.deepEqual(readPanelPrefs(throwing), def);
  writePanelPrefs({ open: true, width: 300 }, throwing); // 던지지 않는다
  const s = mem();
  writePanelPrefs({ open: true, width: 333 }, s);
  assert.deepEqual(readPanelPrefs(s), { open: true, width: 333 });
});

// ───────── 1회차 검토의 지적: 접힌(안 읽은) 폴더 속 찾기 · 늦게 온 뿌리 목록 응답 ─────────

const wsListings = () => ({
  '': listing(ws, '', [e('notes', 'dir'), e('node_modules', 'dir', { heavy: true }), e('shop', 'dir', { project: { id: 'prj_a', name: '가게' } }), e('a.txt', 'file')]),
});

test('경로로 찾기: 안 읽은 폴더는 이름이 안 걸려도 결과에 남는다(검색 중에도 펼쳐 읽을 수 있게)', () => {
  const t = filterTree(buildTree(wsListings()), { query: 'report', filter: 'all', git: null });
  assert.deepEqual(names(t), ['notes', 'node_modules', 'shop']);
  assert.equal(find(t, 'notes')!.children, null, '안 읽은 채로 남아 펼치면 읽는다');
  // 읽고 나면 걸린 파일만 남는다
  const l = { ...wsListings(), notes: listing(ws, 'notes', [e('notes/report.pdf', 'file'), e('notes/x.txt', 'file')]) };
  const r = filterTree(buildTree(l), { query: 'report', filter: 'all', git: null });
  assert.deepEqual(flatPaths(find(r, 'notes')!.children!), ['notes/report.pdf']);
  assert.equal(find(r, 'notes')!.expanded, true);
  // 읽었는데 걸린 것이 없는 폴더는 빠진다
  const none = { ...wsListings(), notes: listing(ws, 'notes', [e('notes/x.txt', 'file')]) };
  assert.equal(find(filterTree(buildTree(none), { query: 'report', filter: 'all', git: null }), 'notes'), undefined);
});

test('경로로 찾기: 안 읽은 폴더를 차례로 읽을 목록 — 큰 폴더 · 읽기 실패 · 상한은 뺀다', () => {
  const l = { ...wsListings(), notes: listing(ws, 'notes', [e('notes/sub', 'dir'), e('notes/out', 'link_outside')]) };
  assert.deepEqual(findTargets(l), ['shop', 'notes/sub']);
  assert.deepEqual(findTargets(l, { failed: ['shop'] }), ['notes/sub']);
  assert.deepEqual(findTargets(l, { max: 3 }), ['shop'], '이미 읽은 폴더(뿌리 · notes)를 상한에 센다');
  assert.deepEqual(findTargets(l, { max: 2 }), []);
  assert.ok(FIND_MAX_DIRS > 0);
});

test('늦게 온 응답 버리기: 나중에 시작한 요청이 있으면 앞 요청은 지금 것이 아니다', () => {
  const latest = createLatest();
  const a = latest.begin();
  assert.equal(latest.isCurrent(a), true);
  const b = latest.begin();
  assert.equal(latest.isCurrent(a), false);
  assert.equal(latest.isCurrent(b), true);
  latest.cancel();
  assert.equal(latest.isCurrent(b), false);
});

test('뿌리 목록 요청: 대화가 바뀐 뒤 그 응답 전에 일반 새로고침이 겹쳐도 초기화(그 대화의 폴더로)를 이어받는다', () => {
  const req = createRootsRequests();
  // 대화 A에서 다른 뿌리를 고른 뒤 대화 B로 바뀜 → 초기화 요청
  const reset = req.begin(true);
  assert.equal(reset.reset, true);
  // B의 응답 전에 새로고침(초기화 아님)
  const plain = req.begin(false);
  assert.equal(req.isCurrent(reset), false);
  assert.equal(req.isCurrent(plain), true);
  assert.equal(plain.reset, true, '앞선 초기화가 아직 적용되지 않았으면 이어받는다');
  // 새로고침 응답으로 B의 기본 폴더가 정해진다
  const respB = resp({ root_id: blog.id, rel: '', matched: true });
  assert.equal(whereFor(plain.reset ? null : shop.id, respB, { reset: plain.reset }), blog.id);
  req.done(plain);
  // 초기화가 적용된 뒤의 일반 새로고침은 고른 것을 지킨다
  assert.equal(req.begin(false).reset, false);
});

test('뿌리 목록 요청: 초기화 요청이 실패하면 다음 새로고침이 초기화를 이어받고, 사용자가 고르면(cancel) 초기화는 끝난다', () => {
  const req = createRootsRequests();
  req.begin(true); // 실패해서 done을 부르지 않음
  const next = req.begin(false);
  assert.equal(next.reset, true);
  req.cancel();
  assert.equal(req.isCurrent(next), false);
  assert.equal(req.begin(false).reset, false);
  // 지금 것이 아닌 표의 done은 초기화를 지우지 않는다
  const r1 = req.begin(true);
  const r2 = req.begin(false);
  req.done(r1);
  assert.equal(r2.reset, true);
  assert.equal(req.begin(false).reset, true);
});

test('칸이 다시 보일 때(좁은 화면 "← 목록")는 "어디"를 되돌리지 않고, 대화 · 프로젝트가 바뀔 때만 대화의 폴더로', () => {
  const w = createFolderWatch();
  assert.equal(w.changed('s1', null), true, '처음 열 때');
  assert.equal(w.changed('s1', null), false, '숨겼다 다시 보일 때');
  assert.equal(w.changed('s1', 'p1'), true, '/project로 프로젝트가 바뀜');
  assert.equal(w.changed('s1', 'p1'), false);
  assert.equal(w.changed('s2', 'p1'), true, '대화가 바뀜');
  assert.equal(w.changed('s2', null), true, '프로젝트를 뺌');
  // 다시 읽기 번호도 같은 것이면 다시 읽지 않는다
  assert.equal(w.reloaded(0), false, '처음 번호는 다시 읽기가 아니다');
  assert.equal(w.reloaded(0), false, '숨겼다 다시 보일 때');
  assert.equal(w.reloaded(1), true, '턴이 끝남');
  assert.equal(w.reloaded(1), false);
});
