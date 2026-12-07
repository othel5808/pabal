// 대화 파일 탐색기 5 · 1/3 내용 찾기 코어: 글 그대로 · 대소문자 무시, git이면 git grep, 아니면 직접 훑기, 상한과 "앞부분만".
// 임시 데이터 홈과 지어낸 파일만 쓴다. 시간에 기대지 않는다(시간 상한은 0으로 넘김을 만든다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitIn, tmp } from './helpers.ts';
import { openDb } from '../src/core/db.ts';
import { addProject } from '../src/core/config.ts';
import { IrisError } from '../src/core/util.ts';
import { searchContent, findRanges, gitFoldSafe } from '../src/core/file-search.ts';

function setup() {
  const base = tmp('fsearch');
  const home = join(base, 'home');
  const db = openDb(home);
  const ws = join(home, 'workspace');
  mkdirSync(ws, { recursive: true });
  const outside = join(base, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'secret.txt'), 'needle outside\n');
  const cleanup = () => {
    db.close();
    rmSync(base, { recursive: true, force: true });
  };
  return { base, home, db, ws, outside, cleanup };
}

async function rejects(p: Promise<unknown>, code: string) {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof IrisError, `IrisError 여야 함: ${e}`);
    assert.equal(e.code, code, e.message);
    return;
  }
  assert.fail(`거절돼야 함(${code})`);
}

const paths = (r: { files: { path: string }[] }) => r.files.map((f) => f.path).sort();

/** 작업 폴더 안에 git 저장소 하나: 추적 · 미추적 · 무시 · 바이너리. */
function repoIn(ws: string): string {
  const repo = join(ws, 'proj');
  mkdirSync(join(repo, 'src'), { recursive: true });
  gitIn(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, '.gitignore'), 'dist/\n*.log\n');
  writeFileSync(join(repo, 'src', 'a.ts'), 'const x = 1;\n// Needle here\nconst needle = "NEEDLE";\n');
  writeFileSync(join(repo, 'README.md'), '# 바늘 needle\n');
  gitIn(repo, 'add', '-A');
  gitIn(repo, 'commit', '-q', '-m', 'init');
  writeFileSync(join(repo, 'new.txt'), 'untracked needle\n');
  mkdirSync(join(repo, 'dist'));
  writeFileSync(join(repo, 'dist', 'out.js'), 'needle in ignored\n');
  writeFileSync(join(repo, 'debug.log'), 'needle in log\n');
  writeFileSync(join(repo, 'blob.bin'), Buffer.concat([Buffer.from('needle'), Buffer.from([0, 1, 2]), Buffer.from('needle\n')]));
  return repo;
}

test('맞은 곳 자리: 대소문자 무시, 겹치지 않게 모두, 한글 · 길이가 바뀌는 글자에서도 원래 글의 자리', () => {
  assert.deepEqual(findRanges('Needle and NEEDLE', 'needle'), [{ start: 0, length: 6 }, { start: 11, length: 6 }]);
  assert.deepEqual(findRanges('aaaa', 'aa'), [{ start: 0, length: 2 }, { start: 2, length: 2 }]);
  assert.deepEqual(findRanges('가나 바늘 needle', '바늘'), [{ start: 3, length: 2 }]);
  // 'İ'는 소문자로 바꾸면 두 글자가 된다 — 자리는 원래 글 기준이어야 한다.
  assert.deepEqual(findRanges('İx abc', 'abc'), [{ start: 3, length: 3 }]);
  assert.deepEqual(findRanges('a.b*c', '.b*'), [{ start: 1, length: 3 }], '정규식이 아니다');
  assert.deepEqual(findRanges('nothing', 'zz'), []);
});

test('git grep에 맡겨도 되는 찾는 말: 소문자로 바꾸면 ASCII가 되는 ASCII 밖 글자가 닿는 글자는 빠진다', () => {
  const risky = new Set<string>();
  for (let c = 0x80; c < 0x110000; c++) {
    if (c >= 0xd800 && c < 0xe000) continue;
    for (const ch of String.fromCodePoint(c).toLowerCase()) if (ch.charCodeAt(0) < 0x80) risky.add(ch);
  }
  for (const ch of risky) assert.equal(gitFoldSafe(`a${ch}`), false, ch);
  assert.equal(gitFoldSafe('needle'), true);
  assert.equal(gitFoldSafe('äbc'), false);
});

test('git 저장소: 추적 · 미추적에서 찾고 무시된 파일 · 바이너리는 건너뛴다, 파일마다 묶고 줄 번호 · 맞은 곳 자리', async () => {
  const w = setup();
  try {
    repoIn(w.ws);
    const r = await searchContent(w.db, 'workspace', 'proj', 'needle');
    assert.equal(r.git, true);
    assert.equal(r.truncated, false);
    assert.equal(r.reason, null);
    assert.deepEqual(paths(r), ['proj/README.md', 'proj/new.txt', 'proj/src/a.ts']);
    const a = r.files.find((f) => f.path === 'proj/src/a.ts')!;
    assert.deepEqual(a.hits.map((h) => h.line), [2, 3]);
    assert.equal(a.hits[0]!.text, '// Needle here');
    assert.deepEqual(a.hits[0]!.ranges, [{ start: 3, length: 6 }]);
    assert.deepEqual(a.hits[1]!.ranges, [{ start: 6, length: 6 }, { start: 16, length: 6 }]);
    assert.equal(r.matches, 4);
    // 한글
    const k = await searchContent(w.db, 'workspace', 'proj', '바늘');
    assert.deepEqual(paths(k), ['proj/README.md']);
    assert.deepEqual(k.files[0]!.hits[0]!.ranges, [{ start: 2, length: 2 }]);
    // 하위 폴더 아래만
    const sub = await searchContent(w.db, 'workspace', 'proj/src', 'needle');
    assert.deepEqual(paths(sub), ['proj/src/a.ts']);
    // 작업 폴더(git 아님) 맨 위에서 찾아도 안쪽 저장소는 git grep으로 — 무시된 파일 · 바이너리가 섞이지 않는다.
    writeFileSync(join(w.ws, 'top.txt'), 'needle at top\n');
    const top = await searchContent(w.db, 'workspace', '', 'needle');
    assert.equal(top.git, false);
    assert.deepEqual(paths(top), ['proj/README.md', 'proj/new.txt', 'proj/src/a.ts', 'top.txt']);
  } finally {
    w.cleanup();
  }
});

test('git 아닌 폴더: 직접 훑는다 — node_modules · .git · 큰 파일 · 바이너리 건너뜀, 뿌리 밖 링크는 따라가지 않음', async () => {
  const w = setup();
  try {
    const d = join(w.ws, 'plain');
    mkdirSync(join(d, 'node_modules', 'x'), { recursive: true });
    mkdirSync(join(d, '.git'));
    mkdirSync(join(d, 'deep', 'er'), { recursive: true });
    writeFileSync(join(d, 'a.txt'), 'first\nA NeEdLe\n');
    writeFileSync(join(d, 'deep', 'er', 'b.md'), 'needle needle\r\n');
    writeFileSync(join(d, 'node_modules', 'x', 'i.js'), 'needle\n');
    writeFileSync(join(d, '.git', 'config'), 'needle\n');
    writeFileSync(join(d, 'big.txt'), 'needle\n' + 'x'.repeat(2048));
    writeFileSync(join(d, 'bin.dat'), Buffer.concat([Buffer.from('needle'), Buffer.from([0]), Buffer.from('needle')]));
    symlinkSync(join(w.outside, 'secret.txt'), join(d, 'out-link.txt'));
    symlinkSync(w.outside, join(d, 'out-dir'));
    symlinkSync(join(d, 'a.txt'), join(d, 'in-link.txt'));
    const r = await searchContent(w.db, 'workspace', 'plain', 'needle', { limits: { maxSearchFileBytes: 1024 } });
    assert.equal(r.git, false);
    assert.deepEqual(paths(r), ['plain/a.txt', 'plain/deep/er/b.md', 'plain/in-link.txt']);
    const b = r.files.find((f) => f.path === 'plain/deep/er/b.md')!;
    assert.equal(b.hits[0]!.text, 'needle needle', '줄 끝 CR은 뺀다');
    assert.deepEqual(b.hits[0]!.ranges, [{ start: 0, length: 6 }, { start: 7, length: 6 }]);
    const a = r.files.find((f) => f.path === 'plain/a.txt')!;
    assert.deepEqual(a.hits.map((h) => [h.line, h.text]), [[2, 'A NeEdLe']]);
    assert.equal(r.truncated, false);
  } finally {
    w.cleanup();
  }
});

test('git 저장소: ASCII 밖 글자도 직접 훑기와 같은 대소문자 무시 규칙 — 무시된 파일 · 바이너리 · 큰 파일은 그대로 빠진다', async () => {
  const w = setup();
  try {
    const repo = repoIn(w.ws);
    writeFileSync(join(repo, 'src', 'u.txt'), 'x ÄBC y\nKelvin Key\nfoo hİ\n');
    gitIn(repo, 'add', 'src/u.txt');
    gitIn(repo, 'commit', '-q', '-m', 'u');
    writeFileSync(join(repo, 'untracked-u.txt'), 'äbc lower\n');
    writeFileSync(join(repo, 'dist', 'u.js'), 'ÄBC ignored\n');
    writeFileSync(join(repo, 'u.log'), 'ÄBC log\n');
    writeFileSync(join(repo, 'u.bin'), Buffer.concat([Buffer.from('ÄBC'), Buffer.from([0]), Buffer.from('äbc\n')]));
    writeFileSync(join(repo, 'u-big.txt'), 'ÄBC\n' + 'z'.repeat(4096));
    const opts = { limits: { maxSearchFileBytes: 1024 } };
    const r = await searchContent(w.db, 'workspace', 'proj', 'äbc', opts);
    assert.equal(r.git, true);
    assert.deepEqual(paths(r), ['proj/src/u.txt', 'proj/untracked-u.txt']);
    const u = r.files.find((f) => f.path === 'proj/src/u.txt')!;
    assert.deepEqual(u.hits.map((h) => [h.line, h.ranges]), [[1, [{ start: 2, length: 3 }]]]);
    // ASCII 찾는 말이라도 소문자로 바꾸면 ASCII가 되는 글자(켈빈 기호 → k, İ → i̇)가 든 줄을 놓치지 않는다.
    const k = await searchContent(w.db, 'workspace', 'proj', 'KEY', opts);
    assert.deepEqual(k.files.map((f) => [f.path, f.hits.map((h) => [h.line, h.ranges])]), [['proj/src/u.txt', [[2, [{ start: 7, length: 3 }]]]]]);
    const i = await searchContent(w.db, 'workspace', 'proj', 'hi', opts);
    assert.deepEqual(i.files.map((f) => [f.path, f.hits.map((h) => h.line)]), [['proj/src/u.txt', [3]]]);
    // 직접 훑기와 같은 결과
    const plain = join(w.ws, 'plain');
    mkdirSync(plain);
    writeFileSync(join(plain, 'u.txt'), 'x ÄBC y\nKelvin Key\nfoo hİ\n');
    for (const q of ['äbc', 'KEY', 'hi']) {
      const g = await searchContent(w.db, 'workspace', 'proj/src', q, opts);
      const p = await searchContent(w.db, 'workspace', 'plain', q, opts);
      assert.equal(p.git, false);
      assert.deepEqual(g.files.map((f) => f.hits), p.files.map((f) => f.hits), q);
    }
  } finally {
    w.cleanup();
  }
});

test('git 저장소: 추적된 링크가 무시된 파일을 가리켜도 링크 대상의 글은 찾지 않는다 — git grep · 직접 견주기 모두', async () => {
  const w = setup();
  try {
    const repo = repoIn(w.ws);
    writeFileSync(join(repo, 'dist', 'hidden.js'), 'ÄBC secret\nneedlex hidden\n');
    symlinkSync(join('dist', 'hidden.js'), join(repo, 'link.js'));
    gitIn(repo, 'add', 'link.js');
    gitIn(repo, 'commit', '-q', '-m', 'link');
    symlinkSync(join('dist', 'hidden.js'), join(repo, 'untracked-link.js'));
    for (const q of ['äbc', 'needlex', 'secret']) {
      const r = await searchContent(w.db, 'workspace', 'proj', q);
      assert.equal(r.git, true);
      assert.deepEqual(paths(r), [], q);
    }
  } finally {
    w.cleanup();
  }
});

test('git 저장소에서도 큰 파일은 건너뛴다', async () => {
  const w = setup();
  try {
    const repo = repoIn(w.ws);
    writeFileSync(join(repo, 'huge.txt'), 'needle\n' + 'y'.repeat(4096));
    const r = await searchContent(w.db, 'workspace', 'proj', 'needle', { limits: { maxSearchFileBytes: 1024 } });
    assert.ok(!paths(r).includes('proj/huge.txt'));
    assert.ok(paths(r).includes('proj/new.txt'));
  } finally {
    w.cleanup();
  }
});

test('상한: 맞은 줄 수 · 파일 수 · 시간(0) · 줄 길이를 넘으면 앞부분만 + 까닭', async () => {
  const w = setup();
  try {
    const d = join(w.ws, 'many');
    mkdirSync(d);
    for (let i = 0; i < 5; i++) writeFileSync(join(d, `f${i}.txt`), 'needle 1\nneedle 2\nneedle 3\n');
    const repo = repoIn(w.ws);
    for (const [root, git] of [['many', false], ['proj', true]] as const) {
      const m = await searchContent(w.db, 'workspace', root, 'needle', { limits: { maxSearchMatches: 2 } });
      assert.equal(m.git, git);
      assert.equal(m.truncated, true, root);
      assert.equal(m.reason, 'max_matches');
      assert.equal(m.matches, 2);
      const f = await searchContent(w.db, 'workspace', root, 'needle', { limits: { maxSearchFiles: 1 } });
      assert.equal(f.truncated, true);
      assert.equal(f.reason, 'max_files');
      assert.equal(f.files.length, 1);
      const t = await searchContent(w.db, 'workspace', root, 'needle', { limits: { searchTimeoutMs: 0 } });
      assert.equal(t.truncated, true);
      assert.equal(t.reason, 'timeout');
    }
    // 줄 길이: 맞은 곳이 앞이면 앞에서 자르고, 뒤면 그 둘레를 보인다.
    const long = 'a'.repeat(50) + 'NEEDLE' + 'b'.repeat(50);
    writeFileSync(join(repo, 'long.txt'), `${long}\nneedle${'c'.repeat(60)}\n`);
    const l = await searchContent(w.db, 'workspace', 'proj', 'needle', { limits: { maxSearchLineChars: 20 } });
    const hits = l.files.find((f) => f.path === 'proj/long.txt')!.hits;
    const [h1, h2] = hits;
    assert.ok(h1!.text.length <= 20);
    assert.equal(h1!.cut_before, true);
    assert.equal(h1!.cut_after, true);
    assert.equal(h1!.text.slice(h1!.ranges[0]!.start, h1!.ranges[0]!.start + h1!.ranges[0]!.length), 'NEEDLE');
    assert.equal(h2!.cut_before, false);
    assert.equal(h2!.cut_after, true);
    assert.deepEqual(h2!.ranges, [{ start: 0, length: 6 }]);
    assert.equal(l.truncated, false, '줄을 자른 것은 결과를 자른 것이 아니다');
    // 리포 밖 폴더(git 아님)에서도 줄 길이
    writeFileSync(join(d, 'long.txt'), `${long}\n`);
    const l2 = await searchContent(w.db, 'workspace', 'many', 'needle', { limits: { maxSearchLineChars: 20 } });
    const h3 = l2.files.find((f) => f.path === 'many/long.txt')!.hits[0]!;
    assert.equal(h3.text.slice(h3.ranges[0]!.start, h3.ranges[0]!.start + 6), 'NEEDLE');
  } finally {
    w.cleanup();
  }
});

test('거절: 뿌리 밖 경로 · `..` · 절대 경로 · 뿌리 밖 링크 폴더 · 없는 뿌리 · 두 글자 미만 · 글이 아닌 찾는 말', async () => {
  const w = setup();
  try {
    writeFileSync(join(w.ws, 'a.txt'), 'needle\n');
    symlinkSync(w.outside, join(w.ws, 'out-dir'));
    await rejects(searchContent(w.db, 'workspace', '..', 'needle'), 'files_bad_path');
    await rejects(searchContent(w.db, 'workspace', '../outside', 'needle'), 'files_bad_path');
    await rejects(searchContent(w.db, 'workspace', w.outside, 'needle'), 'files_bad_path');
    await rejects(searchContent(w.db, 'workspace', 'out-dir', 'needle'), 'files_outside_root');
    await rejects(searchContent(w.db, 'nope', '', 'needle'), 'files_unknown_root');
    await rejects(searchContent(w.db, 'workspace', 'a.txt', 'needle'), 'files_not_a_dir');
    await rejects(searchContent(w.db, 'workspace', '', 'n'), 'files_bad_query');
    await rejects(searchContent(w.db, 'workspace', '', ''), 'files_bad_query');
    await rejects(searchContent(w.db, 'workspace', '', undefined), 'files_bad_query');
    await rejects(searchContent(w.db, 'workspace', '', 'a\0b'), 'files_bad_query');
    await rejects(searchContent(w.db, 'workspace', '', 'x'.repeat(201)), 'files_bad_query');
    // 데이터 홈 뿌리
    const p = addProject(w.db, { name: 'home', path: w.home }, 't');
    await rejects(searchContent(w.db, `project:${p.id}`, '', 'needle'), 'files_root_unviewable');
    // 뿌리 맨 위에서 찾아도 뿌리 밖 링크 폴더 안은 나오지 않는다.
    const r = await searchContent(w.db, 'workspace', '', 'needle');
    assert.deepEqual(paths(r), ['a.txt']);
  } finally {
    w.cleanup();
  }
});

test('찾는 말이 옵션 · 셸 글로 읽히지 않는다: `-`로 시작 · 따옴표 · `$(...)` · 줄바꿈 — git · 직접 훑기 모두, 파일이 생기지 않는다', async () => {
  const w = setup();
  try {
    const repo = repoIn(w.ws);
    const plain = join(w.ws, 'plain');
    mkdirSync(plain);
    const tricky = [
      '--open-files-in-pager=touch PWNED',
      '--output=PWNED2',
      '-e',
      '-Otouch PWNED3',
      `it's "quoted"`,
      '$(touch PWNED4)',
      '`touch PWNED5`; touch PWNED6',
    ];
    const body = tricky.map((t) => `x ${t} y`).join('\n') + '\n';
    writeFileSync(join(repo, 'tricky.txt'), body);
    writeFileSync(join(plain, 'tricky.txt'), body);
    for (const dir of ['proj', 'plain']) {
      for (const [i, q] of tricky.entries()) {
        const r = await searchContent(w.db, 'workspace', dir, q);
        assert.deepEqual(paths(r), [`${dir}/tricky.txt`], `${dir}: ${q}`);
        const hit = r.files[0]!.hits[0]!;
        assert.equal(hit.line, i + 1, q);
        assert.deepEqual(hit.ranges, [{ start: 2, length: q.length }], q);
      }
      // 줄바꿈이 든 찾는 말은 한 줄 안에서 맞을 수 없다 — 둘로 나뉘어 각각 찾히지 않는다.
      const nl = await searchContent(w.db, 'workspace', dir, 'x --output\n-e');
      assert.deepEqual(nl.files, [], dir);
      assert.equal(nl.truncated, false);
    }
    const all = [...readdirSync(w.ws), ...readdirSync(repo), ...readdirSync(plain), ...readdirSync(process.cwd())];
    for (const n of ['PWNED', 'PWNED2', 'PWNED3', 'PWNED4', 'PWNED5', 'PWNED6']) assert.ok(!all.includes(n), `${n}가 생겼다`);
    assert.ok(!existsSync(join(w.base, 'PWNED')));
  } finally {
    w.cleanup();
  }
});
