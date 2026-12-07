// 대화 파일 탐색기 1/4 코어: 뿌리 · 경로 검사 · 한 폴더 목록(git 상태) · 파일 읽기 · 날것 열기 · diff · 대화의 폴더.
// 임시 데이터 홈과 지어낸 파일만 쓴다. 시간에 기대지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitIn, tmp } from './helpers.ts';
import { openDb } from '../src/core/db.ts';
import { addAccount, addProfile, addProject } from '../src/core/config.ts';
import { createSession } from '../src/core/sessions.ts';
import { IrisError } from '../src/core/util.ts';
import { diffFile, FILE_LIMITS, listDir, listRoots, openRaw, readFile, resolveInRoot, sessionFolder } from '../src/core/files.ts';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');

function setup() {
  const base = tmp('files');
  const home = join(base, 'home');
  const db = openDb(home);
  const ws = join(home, 'workspace');
  const cleanup = () => {
    db.close();
    rmSync(base, { recursive: true, force: true });
  };
  return { base, home, db, ws, cleanup };
}

function chatProfile(db: ReturnType<typeof openDb>) {
  const { account } = addAccount(db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  return addProfile(db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'auto' }, 't');
}

async function rejects(p: Promise<unknown> | (() => unknown), code: string) {
  try {
    await (typeof p === 'function' ? p() : p);
  } catch (e) {
    assert.ok(e instanceof IrisError, `IrisError 여야 함: ${e}`);
    assert.equal(e.code, code, e.message);
    return;
  }
  assert.fail(`거절돼야 함(${code})`);
}

test('뿌리: 기본 작업 폴더 + 프로젝트, 데이터 홈 자체 · 그 위 · 데이터 홈의 다른 곳은 볼 수 없음, 작업 폴더 아래 프로젝트는 볼 수 있음', () => {
  const w = setup();
  try {
    const inWs = join(w.ws, 'translate');
    mkdirSync(inWs);
    const elsewhere = join(w.base, 'proj');
    mkdirSync(elsewhere);
    const pIn = addProject(w.db, { name: 'inws', path: inWs }, 't');
    const pOut = addProject(w.db, { name: 'other', path: elsewhere }, 't');
    const pHome = addProject(w.db, { name: 'home', path: w.home }, 't');
    const pUp = addProject(w.db, { name: 'up', path: w.base }, 't');
    const pLogs = addProject(w.db, { name: 'logs', path: join(w.home, 'logs') }, 't');
    const roots = listRoots(w.db);
    const by = (id: string) => roots.find((r) => r.id === id)!;
    assert.equal(roots[0]!.id, 'workspace');
    assert.equal(by('workspace').viewable, true);
    assert.equal(by('workspace').exists, true);
    assert.equal(by(`project:${pIn.id}`).viewable, true);
    assert.equal(by(`project:${pOut.id}`).viewable, true);
    for (const p of [pHome, pUp, pLogs]) {
      const r = by(`project:${p.id}`);
      assert.equal(r.viewable, false, p.name);
      assert.ok(r.reason && r.reason.length > 0);
    }
    // 볼 수 없는 뿌리로는 아무것도 닿지 않는다.
    assert.throws(() => resolveInRoot(w.db, `project:${pHome.id}`, 'iris.db'), (e: IrisError) => e.code === 'files_root_unviewable');
    assert.throws(() => resolveInRoot(w.db, `project:${pUp.id}`, 'home/iris.db'), (e: IrisError) => e.code === 'files_root_unviewable');
    assert.throws(() => resolveInRoot(w.db, 'workspace', '../iris.db'), (e: IrisError) => e.code === 'files_bad_path');
    assert.throws(() => resolveInRoot(w.db, 'nope', ''), (e: IrisError) => e.code === 'files_unknown_root');
    // 폴더가 없으면 "없음"(만들지 않는다)
    rmSync(elsewhere, { recursive: true });
    const gone = listRoots(w.db).find((r) => r.id === `project:${pOut.id}`)!;
    assert.equal(gone.exists, false);
    assert.throws(() => resolveInRoot(w.db, `project:${pOut.id}`, ''), (e: IrisError) => e.code === 'files_root_missing');
  } finally {
    w.cleanup();
  }
});

test('경로 검사: 절대 경로 · .. · NUL 거절, 뿌리 밖 심볼릭 링크(파일 · 폴더) 거절, 목록에서는 따라가지 않고 표시만', async () => {
  const w = setup();
  try {
    writeFileSync(join(w.ws, 'a.txt'), 'hi\n');
    mkdirSync(join(w.ws, 'sub'));
    writeFileSync(join(w.ws, 'sub', 'b.txt'), 'bee\n');
    symlinkSync(join(w.home, 'iris.db'), join(w.ws, 'db-link'));
    symlinkSync(w.home, join(w.ws, 'home-link'));
    symlinkSync(join(w.ws, 'sub', 'b.txt'), join(w.ws, 'inner-link'));
    for (const bad of ['/etc/passwd', '../iris.db', 'sub/../../iris.db', 'a\0.txt', '\\x']) {
      await rejects(() => resolveInRoot(w.db, 'workspace', bad), 'files_bad_path');
    }
    await rejects(() => resolveInRoot(w.db, 'workspace', 'db-link'), 'files_outside_root');
    await rejects(() => resolveInRoot(w.db, 'workspace', 'home-link/iris.db'), 'files_outside_root');
    await rejects(readFile(w.db, 'workspace', 'db-link'), 'files_outside_root');
    await rejects(openRaw(w.db, 'workspace', 'db-link'), 'files_outside_root');
    await rejects(listDir(w.db, 'workspace', 'home-link'), 'files_outside_root');
    await rejects(readFile(w.db, 'workspace', 'missing.txt'), 'files_not_found');
    assert.equal(resolveInRoot(w.db, 'workspace', './sub//b.txt').rel, 'sub/b.txt');

    const l = await listDir(w.db, 'workspace', '');
    const e = (n: string) => l.entries.find((x) => x.name === n)!;
    assert.equal(e('db-link').kind, 'link_outside');
    assert.equal(e('db-link').size, null, '따라가지 않으니 크기도 없다');
    assert.equal(e('home-link').kind, 'link_outside');
    assert.equal(e('inner-link').kind, 'file');
    assert.equal(e('inner-link').link, true);
    assert.equal(e('sub').kind, 'dir');
    assert.equal(e('sub').path, 'sub');
    assert.equal(e('a.txt').size, 3);
    assert.equal(typeof e('a.txt').mtime, 'number');
    assert.equal(l.entries[0]!.kind, 'dir', '폴더가 먼저');
    assert.equal(l.git, null, 'git 아님');
    const sub = await listDir(w.db, 'workspace', 'sub');
    assert.deepEqual(sub.entries.map((x) => x.path), ['sub/b.txt']);
  } finally {
    w.cleanup();
  }
});

// git 명령의 시간 제한은 부하가 큰 검증에서도 걸리지 않게 넉넉히 준다(시간에 기대지 않기).
const G = { limits: { gitTimeoutMs: 120_000 } };

test('.env 같은 비밀값 파일도 뿌리 안이면 읽기 · 날것 열기 · diff가 된다', async () => {
  const w = setup();
  try {
    const repo = join(w.ws, 'app');
    mkdirSync(repo);
    gitIn(repo, 'init', '-q', '-b', 'main');
    writeFileSync(join(repo, '.env'), 'TOKEN=fake-value-1\n');
    writeFileSync(join(repo, 'id_rsa'), 'not-a-real-key\n');
    gitIn(repo, 'add', '-A');
    gitIn(repo, 'commit', '-q', '-m', 'init');
    writeFileSync(join(repo, '.env'), 'TOKEN=fake-value-2\n');
    const r = await readFile(w.db, 'workspace', 'app/.env');
    assert.equal(r.kind, 'text');
    assert.equal(r.text, 'TOKEN=fake-value-2\n');
    assert.equal((await readFile(w.db, 'workspace', 'app/id_rsa')).text, 'not-a-real-key\n');
    const raw = await openRaw(w.db, 'workspace', 'app/.env');
    assert.equal(raw.size, 19);
    assert.ok(raw.real.endsWith('/app/.env'));
    const d = await diffFile(w.db, 'workspace', 'app/.env', G);
    assert.match(d.diff, /-TOKEN=fake-value-1/);
    assert.match(d.diff, /\+TOKEN=fake-value-2/);
  } finally {
    w.cleanup();
  }
});

test('목록 상한: 작은 상한을 주면 앞부분만 + truncated, node_modules는 펼치기 전에 세지 않는다', async () => {
  const w = setup();
  try {
    for (let i = 0; i < 5; i++) writeFileSync(join(w.ws, `f${i}.txt`), 'x');
    const nm = join(w.ws, 'node_modules');
    mkdirSync(nm);
    for (let i = 0; i < 50; i++) writeFileSync(join(nm, `m${i}.js`), 'x');
    const l = await listDir(w.db, 'workspace', '', { limits: { maxEntries: 3 } });
    assert.equal(l.entries.length, 3);
    assert.equal(l.truncated, true);
    assert.equal(l.total, 6);
    const all = await listDir(w.db, 'workspace', '');
    assert.equal(all.truncated, false);
    const nmEntry = all.entries.find((e) => e.name === 'node_modules')!;
    assert.equal(nmEntry.kind, 'dir');
    assert.equal(nmEntry.heavy, true);
    assert.equal(Object.keys(nmEntry).includes('children'), false, '자식 수를 세지 않는다');
    const inside = await listDir(w.db, 'workspace', 'node_modules', { limits: { maxEntries: 10 } });
    assert.equal(inside.total, 50);
    assert.equal(inside.entries.length, 10);
    assert.ok(FILE_LIMITS.maxEntries >= 500);
  } finally {
    w.cleanup();
  }
});

test('git 저장소: 브랜치 · 머리 커밋 · 상태(바뀜 · 새 파일 · 지움 · 미추적 · 무시) · 폴더별 바뀐 수 · +줄 −줄 · diff', async () => {
  const w = setup();
  try {
    const repo = join(w.base, 'repo');
    mkdirSync(join(repo, 'src'), { recursive: true });
    gitIn(repo, 'init', '-q', '-b', 'main');
    writeFileSync(join(repo, '.gitignore'), 'out/\n*.log\n');
    writeFileSync(join(repo, 'src', 'a.ts'), 'one\ntwo\nthree\n');
    writeFileSync(join(repo, 'gone.txt'), 'bye\n');
    writeFileSync(join(repo, 'README.md'), '# hi\n');
    gitIn(repo, 'add', '-A');
    gitIn(repo, 'commit', '-q', '-m', 'first commit');
    const p = addProject(w.db, { name: 'repo', path: repo }, 't');
    const root = `project:${p.id}`;
    // 고침: a.ts 한 줄 바꿈 + 한 줄 더함
    writeFileSync(join(repo, 'src', 'a.ts'), 'one\nTWO\nthree\nfour\n');
    rmSync(join(repo, 'gone.txt'));
    writeFileSync(join(repo, 'src', 'staged.ts'), 's1\ns2\n');
    gitIn(repo, 'add', 'src/staged.ts');
    writeFileSync(join(repo, 'new.txt'), 'n1\nn2\nn3\n');
    mkdirSync(join(repo, 'out'));
    writeFileSync(join(repo, 'out', 'x.bin'), 'x');
    writeFileSync(join(repo, 'debug.log'), 'log');

    const l = await listDir(w.db, root, '', G);
    assert.ok(l.git);
    assert.equal(l.git!.branch, 'main');
    assert.equal(l.git!.head?.subject, 'first commit');
    assert.match(l.git!.head!.hash, /^[0-9a-f]{7,}$/);
    assert.equal(l.git!.ahead, null, '상류가 없으면 없음');
    const st = (n: string) => l.entries.find((e) => e.name === n);
    assert.equal(st('new.txt')!.git, 'untracked');
    assert.equal(st('debug.log')!.git, 'ignored');
    assert.equal(st('out')!.git, 'ignored');
    assert.equal(st('README.md')!.git, null);
    assert.equal(st('src')!.changed, 2, 'src 아래 a.ts · staged.ts');
    assert.equal(st('gone.txt'), undefined, '지운 파일은 디스크 목록에 없다');
    const ch = (path: string) => l.git!.changes.find((c) => c.path === path);
    assert.deepEqual(ch('src/a.ts'), { path: 'src/a.ts', status: 'modified', add: 2, del: 1 });
    assert.deepEqual(ch('src/staged.ts'), { path: 'src/staged.ts', status: 'added', add: 2, del: 0 });
    assert.deepEqual(ch('gone.txt'), { path: 'gone.txt', status: 'deleted', add: 0, del: 1 });
    assert.deepEqual(ch('new.txt'), { path: 'new.txt', status: 'untracked', add: 3, del: 0 });
    assert.equal(ch('debug.log'), undefined, '무시된 파일은 변경 목록에 없다');

    const srcList = await listDir(w.db, root, 'src', G);
    assert.equal(srcList.entries.find((e) => e.name === 'a.ts')!.git, 'modified');
    assert.equal(srcList.entries.find((e) => e.name === 'staged.ts')!.git, 'added');
    assert.equal((await listDir(w.db, root, 'out', G)).entries[0]!.git, 'ignored', '무시된 폴더 안도 무시');

    const d = await diffFile(w.db, root, 'src/a.ts', G);
    assert.match(d.diff, /-two/);
    assert.match(d.diff, /\+TWO/);
    assert.equal(d.truncated, false);
    const dn = await diffFile(w.db, root, 'new.txt', G);
    assert.match(dn.diff, /\+n1\n\+n2\n\+n3/, '미추적은 전부 더해진 것으로');
    assert.equal((await diffFile(w.db, root, 'README.md', G)).diff, '');
    const small = await diffFile(w.db, root, 'src/a.ts', { limits: { maxDiffBytes: 20, gitTimeoutMs: G.limits.gitTimeoutMs } });
    assert.equal(small.truncated, true);
    assert.ok(small.diff.length <= 20);
    assert.equal((await readFile(w.db, root, 'src/a.ts', G)).git, 'modified');

    // git 아닌 폴더는 git: null, diff도 비어 있다
    writeFileSync(join(w.ws, 'plain.txt'), 'p');
    const plain = await listDir(w.db, 'workspace', '', G);
    assert.equal(plain.git, null);
    const pd = await diffFile(w.db, 'workspace', 'plain.txt', G);
    assert.equal(pd.git, false);
    assert.equal(pd.diff, '');
  } finally {
    w.cleanup();
  }
});

test('지운 추적 파일: 변경 목록에서 열면 diff가 나온다(폴더째 지운 것도), 뿌리 밖 · 지우지 않은 없는 파일은 그대로 거절', async () => {
  const w = setup();
  try {
    const repo = join(w.base, 'repo');
    mkdirSync(join(repo, 'lib', 'deep'), { recursive: true });
    gitIn(repo, 'init', '-q', '-b', 'main');
    writeFileSync(join(repo, 'gone.txt'), 'bye\nnow\n');
    writeFileSync(join(repo, 'lib', 'deep', 'x.ts'), 'x1\n');
    gitIn(repo, 'add', '-A');
    gitIn(repo, 'commit', '-q', '-m', 'c');
    const p = addProject(w.db, { name: 'repo', path: repo }, 't');
    const root = `project:${p.id}`;
    rmSync(join(repo, 'gone.txt'));
    rmSync(join(repo, 'lib'), { recursive: true });
    const l = await listDir(w.db, root, '', G);
    assert.deepEqual(l.git!.changes.map((c) => [c.path, c.status]), [['gone.txt', 'deleted'], ['lib/deep/x.ts', 'deleted']]);
    const d = await diffFile(w.db, root, 'gone.txt', G);
    assert.equal(d.status, 'deleted');
    assert.match(d.diff, /-bye\n-now/);
    const dd = await diffFile(w.db, root, 'lib/deep/x.ts', G);
    assert.equal(dd.status, 'deleted');
    assert.match(dd.diff, /-x1/);
    // 지운 것이 아닌 없는 파일 · 뿌리 밖 · 내용 읽기는 그대로 거절
    await rejects(diffFile(w.db, root, 'never.txt', G), 'files_not_found');
    await rejects(diffFile(w.db, root, '../x', G), 'files_bad_path');
    await rejects(readFile(w.db, root, 'gone.txt'), 'files_not_found');
    // 뿌리 밖을 가리키는 링크 아래의 "지운" 경로도 거절
    symlinkSync(w.home, join(repo, 'out-link'));
    await rejects(diffFile(w.db, root, 'out-link/gone.txt', G), 'files_outside_root');
  } finally {
    w.cleanup();
  }
});

test('미추적 폴더: 안의 파일이 하나씩 변경 목록 · +줄 · 폴더별 바뀐 수에 들고, 상한을 넘으면 잘림 표시', async () => {
  const w = setup();
  try {
    const repo = join(w.base, 'repo');
    mkdirSync(repo);
    gitIn(repo, 'init', '-q', '-b', 'main');
    writeFileSync(join(repo, '.gitignore'), '*.log\n');
    writeFileSync(join(repo, 'a.txt'), 'a\n');
    gitIn(repo, 'add', '-A');
    gitIn(repo, 'commit', '-q', '-m', 'c');
    mkdirSync(join(repo, 'newdir', 'sub'), { recursive: true });
    writeFileSync(join(repo, 'newdir', 'one.txt'), '1\n');
    writeFileSync(join(repo, 'newdir', 'two.txt'), '1\n2\n');
    writeFileSync(join(repo, 'newdir', 'sub', 'three.txt'), '1\n2\n3\n');
    writeFileSync(join(repo, 'newdir', 'skip.log'), 'ignored');
    const p = addProject(w.db, { name: 'repo', path: repo }, 't');
    const root = `project:${p.id}`;
    const l = await listDir(w.db, root, '', G);
    assert.deepEqual(l.git!.changes, [
      { path: 'newdir/one.txt', status: 'untracked', add: 1, del: 0 },
      { path: 'newdir/sub/three.txt', status: 'untracked', add: 3, del: 0 },
      { path: 'newdir/two.txt', status: 'untracked', add: 2, del: 0 },
    ]);
    assert.equal(l.git!.changes_truncated, false);
    assert.equal(l.entries.find((e) => e.name === 'newdir')!.git, 'untracked');
    assert.equal(l.entries.find((e) => e.name === 'newdir')!.changed, 3);
    const inner = await listDir(w.db, root, 'newdir', G);
    assert.equal(inner.entries.find((e) => e.name === 'sub')!.changed, 1);
    assert.equal(inner.entries.find((e) => e.name === 'one.txt')!.git, 'untracked');
    assert.equal(inner.entries.find((e) => e.name === 'skip.log')!.git, 'ignored');
    const small = await listDir(w.db, root, '', { limits: { maxChanges: 2, gitTimeoutMs: G.limits.gitTimeoutMs } });
    assert.equal(small.git!.changes.length, 2);
    assert.equal(small.git!.changes_truncated, true);
    // 미추적 폴더를 펴는 출력이 상한을 넘으면 받은 앞부분만 + 잘림 표시(git 정보는 버리지 않는다)
    const cut = await listDir(w.db, root, '', { limits: { gitMaxBuffer: 45, gitTimeoutMs: G.limits.gitTimeoutMs } });
    assert.ok(cut.git, 'status는 상한 안이라 git 정보가 남는다');
    assert.ok(cut.git!.changes.length >= 1 && cut.git!.changes.length < 3, String(cut.git!.changes.length));
    assert.equal(cut.git!.changes[0]!.path, 'newdir/one.txt');
    assert.equal(cut.git!.changes_truncated, true);
  } finally {
    w.cleanup();
  }
});

test('미추적 심볼릭 링크: 뿌리 밖 대상은 줄 수를 세려고 읽지 않는다(add: null), 뿌리 안 대상은 센다', async () => {
  const w = setup();
  try {
    const repo = join(w.base, 'repo');
    mkdirSync(repo);
    gitIn(repo, 'init', '-q', '-b', 'main');
    writeFileSync(join(repo, 'a.txt'), 'a\n');
    gitIn(repo, 'add', '-A');
    gitIn(repo, 'commit', '-q', '-m', 'c');
    const outside = join(w.base, 'outside.txt');
    writeFileSync(outside, '1\n2\n3\n4\n5\n');
    symlinkSync(outside, join(repo, 'out-file-link'));
    mkdirSync(join(repo, 'newdir'));
    symlinkSync(outside, join(repo, 'newdir', 'out-in-dir'));
    writeFileSync(join(repo, 'newdir', 'in.txt'), '1\n2\n');
    symlinkSync(join(repo, 'newdir', 'in.txt'), join(repo, 'in-link'));
    const p = addProject(w.db, { name: 'repo', path: repo }, 't');
    const root = `project:${p.id}`;
    const l = await listDir(w.db, root, '', G);
    const ch = (path: string) => l.git!.changes.find((c) => c.path === path);
    assert.deepEqual(ch('out-file-link'), { path: 'out-file-link', status: 'untracked', add: null, del: 0 });
    assert.deepEqual(ch('newdir/out-in-dir'), { path: 'newdir/out-in-dir', status: 'untracked', add: null, del: 0 });
    assert.deepEqual(ch('in-link'), { path: 'in-link', status: 'untracked', add: 2, del: 0 });
    assert.equal(l.entries.find((e) => e.name === 'out-file-link')!.kind, 'link_outside');
  } finally {
    w.cleanup();
  }
});

test('작업 폴더 안의 프로젝트 저장소: 작업 폴더 뿌리에서 펼쳐도 그 저장소의 git이 보이고 경로는 뿌리 기준', async () => {
  const w = setup();
  try {
    const repo = join(w.ws, 'proj');
    mkdirSync(repo);
    gitIn(repo, 'init', '-q', '-b', 'dev');
    writeFileSync(join(repo, 'a.txt'), '1\n');
    gitIn(repo, 'add', '-A');
    gitIn(repo, 'commit', '-q', '-m', 'c');
    writeFileSync(join(repo, 'a.txt'), '2\n');
    const p = addProject(w.db, { name: 'proj', path: repo }, 't');
    const top = await listDir(w.db, 'workspace', '', G);
    assert.equal(top.git, null);
    assert.deepEqual(top.entries.find((e) => e.name === 'proj')!.project, { id: p.id, name: 'proj' }, '프로젝트 폴더임을 표시');
    const inner = await listDir(w.db, 'workspace', 'proj', G);
    assert.equal(inner.git!.branch, 'dev');
    assert.deepEqual(inner.git!.changes.map((c) => c.path), ['proj/a.txt']);
    assert.equal(inner.entries.find((e) => e.name === 'a.txt')!.git, 'modified');
  } finally {
    w.cleanup();
  }
});

test('종류 판정과 날것 열기: PDF · 그림은 안전한 Content-Type, HTML · SVG는 그리지 않음, 크기 상한', async () => {
  const w = setup();
  try {
    writeFileSync(join(w.ws, 'doc.pdf'), '%PDF-1.4\n%fake\n');
    writeFileSync(join(w.ws, 'pic.png'), PNG);
    writeFileSync(join(w.ws, 'fake.png'), '<html><script>alert(1)</script></html>');
    writeFileSync(join(w.ws, 'page.html'), '<html><body>hi</body></html>');
    writeFileSync(join(w.ws, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    writeFileSync(join(w.ws, 'notes.md'), '# 제목\n');
    writeFileSync(join(w.ws, 'blob.bin'), Buffer.from([0, 1, 2, 3, 0, 255]));
    writeFileSync(join(w.ws, 'big.txt'), '가'.repeat(100));

    const pdf = await openRaw(w.db, 'workspace', 'doc.pdf');
    assert.equal(pdf.content_type, 'application/pdf');
    assert.equal(pdf.inline, true);
    const png = await openRaw(w.db, 'workspace', 'pic.png');
    assert.equal(png.content_type, 'image/png');
    assert.equal(png.inline, true);
    const fake = await openRaw(w.db, 'workspace', 'fake.png');
    assert.equal(fake.inline, false, '이름이 png여도 내용이 그림이 아니면 그리지 않는다');
    for (const f of ['page.html', 'icon.svg']) {
      const r = await openRaw(w.db, 'workspace', f);
      assert.equal(r.inline, false, f);
      assert.doesNotMatch(r.content_type, /html|svg/, f);
    }
    assert.equal((await openRaw(w.db, 'workspace', 'blob.bin')).content_type, 'application/octet-stream');
    await rejects(openRaw(w.db, 'workspace', 'doc.pdf', { limits: { maxRawBytes: 4 } }), 'files_too_large');
    await rejects(openRaw(w.db, 'workspace', ''), 'files_not_a_file');

    const kind = async (f: string) => (await readFile(w.db, 'workspace', f)).kind;
    assert.equal(await kind('doc.pdf'), 'pdf');
    assert.equal(await kind('pic.png'), 'image');
    assert.equal(await kind('page.html'), 'html');
    assert.equal(await kind('icon.svg'), 'svg');
    assert.equal(await kind('notes.md'), 'markdown');
    assert.equal(await kind('blob.bin'), 'binary');
    const html = await readFile(w.db, 'workspace', 'page.html');
    assert.equal(html.text, '<html><body>hi</body></html>', 'HTML은 글로만');
    assert.equal((await readFile(w.db, 'workspace', 'pic.png')).text, null);
    const big = await readFile(w.db, 'workspace', 'big.txt', { limits: { maxTextBytes: 10 } });
    assert.equal(big.truncated, true);
    assert.equal(big.text, '가가가', '글자 중간에서 자르지 않는다');
    assert.equal(big.size, 300);
    await rejects(readFile(w.db, 'workspace', ''), 'files_not_a_file');
    await rejects(listDir(w.db, 'workspace', 'notes.md'), 'files_not_a_dir');
  } finally {
    w.cleanup();
  }
});

test('대화의 폴더: 프로젝트 있는 대화 → 그 프로젝트 뿌리, 없는 대화 → workspace, 어느 뿌리에도 안 들면 workspace로 표시', () => {
  const w = setup();
  try {
    const prof = chatProfile(w.db);
    const repo = join(w.base, 'repo');
    mkdirSync(repo);
    const p = addProject(w.db, { name: 'demo', path: repo }, 't');
    const withProj = createSession(w.db, { profile: prof.id, project: p.id }, 'user:test');
    const plain = createSession(w.db, { profile: prof.id }, 'user:test');
    mkdirSync(join(w.ws, 'deep'));
    const deep = createSession(w.db, { profile: prof.id, cwd: join(w.ws, 'deep') }, 'user:test');
    const stray = createSession(w.db, { profile: prof.id, cwd: join(w.base) }, 'user:test');
    assert.deepEqual(sessionFolder(w.db, withProj.id), { root_id: `project:${p.id}`, rel: '', matched: true });
    assert.deepEqual(sessionFolder(w.db, plain.id), { root_id: 'workspace', rel: '', matched: true });
    assert.deepEqual(sessionFolder(w.db, deep.id), { root_id: 'workspace', rel: 'deep', matched: true });
    assert.deepEqual(sessionFolder(w.db, stray.id), { root_id: 'workspace', rel: '', matched: false });
    assert.throws(() => sessionFolder(w.db, 's_missing'), (e: IrisError) => e.code === 'not_found');
  } finally {
    w.cleanup();
  }
});
