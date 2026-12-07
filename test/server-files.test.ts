// 대화 파일 탐색기 2/4 서버 API: 뿌리 · 목록 · 내용 · 날것 바이트 · diff (읽기만).
// 임시 데이터 홈과 지어낸 파일만 쓴다. 시간에 기대지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitIn, world } from './helpers.ts';
import { createApp, type ServerOptions } from '../src/server/server.ts';
import { addAccount, addProfile, addProject } from '../src/core/config.ts';
import { createSession } from '../src/core/sessions.ts';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

async function withFiles(opts: Partial<ServerOptions> = {}) {
  const w = world({}, { 'README.md': '# demo\n', 'a.ts': 'export const a = 1;\n' });
  const ws = join(w.db.home, 'workspace');
  mkdirSync(ws, { recursive: true });
  const outside = mkdtempSync(join(tmpdir(), 'iris-files-outside-'));
  writeFileSync(join(outside, 'secret.txt'), 'outside\n');
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web'), ...opts });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const get = (path: string, headers: Record<string, string> = {}) => fetch(base + path, { headers });
  const json = async (path: string, headers: Record<string, string> = {}) => {
    const res = await get(path, headers);
    return { status: res.status, json: (await res.json()) as any, headers: res.headers };
  };
  const q = (root: string, path: string) => `root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`;
  const pid = `project:${w.project.id}`;
  return {
    w, ws, outside, base, get, json, q, pid,
    close: async () => {
      await app.close();
      w.cleanup();
      rmSync(outside, { recursive: true, force: true });
    },
  };
}

function chatProfile(db: Parameters<typeof addAccount>[0]) {
  const { account } = addAccount(db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  return addProfile(db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'auto' }, 't');
}

const PATHS = ['/api/files/roots', '/api/files/list?root=workspace', '/api/files/content?root=workspace&path=a.txt', '/api/files/raw?root=workspace&path=a.txt', '/api/files/diff?root=workspace&path=a.txt', '/api/files/search?root=workspace&path=&q=hello'];

test('파일 API: 접근 토큰이 있는 서버에서 토큰 없는 요청은 모든 경로에서 401, 토큰(머리글)이 있으면 받는다', async () => {
  const s = await withFiles({ token: 'files-tok-123' });
  try {
    writeFileSync(join(s.ws, 'a.txt'), 'hello\n');
    for (const p of PATHS) {
      const res = await s.get(p);
      await res.arrayBuffer();
      assert.equal(res.status, 401, p);
    }
    const res = await s.get('/api/files/raw?root=workspace&path=a.txt&token=files-tok-123');
    await res.arrayBuffer();
    assert.equal(res.status, 401, '주소에 실은 토큰은 받지 않는다');
    for (const p of PATHS) {
      const ok = await s.get(p, { authorization: 'Bearer files-tok-123' });
      await ok.arrayBuffer();
      assert.equal(ok.status, 200, p);
    }
    // 쿠키(로그인)로도 — <img> · <iframe> · 새 탭은 머리글을 못 보내니 쿠키로 받는다.
    const ck = await s.get('/api/files/raw?root=workspace&path=a.txt', { cookie: 'iris_token=files-tok-123' });
    assert.equal(ck.status, 200);
    assert.equal(await ck.text(), 'hello\n');
  } finally {
    await s.close();
  }
});

test('파일 API: 뿌리 밖 · `..` · 절대 경로 · 뿌리 밖 링크 · 없는 뿌리 · 데이터 홈 뿌리는 4xx이고, 오류에 데이터 홈 경로를 싣지 않는다', async () => {
  const s = await withFiles();
  try {
    symlinkSync(s.outside, join(s.ws, 'out-dir'));
    symlinkSync(join(s.outside, 'secret.txt'), join(s.ws, 'out-file'));
    symlinkSync(join(s.w.db.home, 'iris.db'), join(s.ws, 'db-link'));
    const home = addProject(s.w.db, { name: 'home', path: s.w.db.home }, 't');
    const cases: [string, number, string][] = [
      [`/api/files/content?${s.q('workspace', '../iris.db')}`, 400, 'files_bad_path'],
      [`/api/files/raw?${s.q('workspace', '../iris.db')}`, 400, 'files_bad_path'],
      [`/api/files/list?${s.q('workspace', '..')}`, 400, 'files_bad_path'],
      [`/api/files/content?${s.q('workspace', join(s.outside, 'secret.txt'))}`, 400, 'files_bad_path'],
      [`/api/files/list?${s.q('workspace', 'out-dir')}`, 403, 'files_outside_root'],
      [`/api/files/content?${s.q('workspace', 'out-file')}`, 403, 'files_outside_root'],
      [`/api/files/raw?${s.q('workspace', 'out-file')}`, 403, 'files_outside_root'],
      [`/api/files/raw?${s.q('workspace', 'db-link')}`, 403, 'files_outside_root'],
      [`/api/files/diff?${s.q('workspace', 'out-file')}`, 403, 'files_outside_root'],
      [`/api/files/list?${s.q('home', '')}`, 404, 'files_unknown_root'],
      [`/api/files/list?root=`, 404, 'files_unknown_root'],
      [`/api/files/list?${s.q(`project:${home.id}`, '')}`, 403, 'files_root_unviewable'],
      [`/api/files/raw?${s.q(`project:${home.id}`, 'iris.db')}`, 403, 'files_root_unviewable'],
      [`/api/files/content?${s.q('workspace', 'nope.txt')}`, 404, 'files_not_found'],
    ];
    for (const [p, status, code] of cases) {
      const r = await s.json(p);
      assert.equal(r.status, status, `${p}: ${JSON.stringify(r.json)}`);
      assert.equal(r.json.error.code, code, p);
      assert.equal(typeof r.json.error.message, 'string');
      assert.ok(!r.json.error.message.includes(s.w.db.home), `오류에 데이터 홈 경로: ${r.json.error.message}`);
      assert.ok(!r.json.error.message.includes(s.outside), `오류에 뿌리 밖 경로: ${r.json.error.message}`);
    }
    // 뿌리 목록에 데이터 홈은 볼 수 없음으로만.
    const roots = await s.json('/api/files/roots');
    const h = roots.json.roots.find((r: any) => r.id === `project:${home.id}`);
    assert.equal(h.viewable, false);
    // 볼 수 없는 뿌리의 경로(데이터 홈 · 그 안의 기본 작업 폴더 밖)는 응답에 싣지 않는다.
    const inner = join(s.w.db.home, 'logins');
    mkdirSync(inner, { recursive: true });
    const innerProj = addProject(s.w.db, { name: 'inner', path: inner }, 't');
    const roots2 = await s.json('/api/files/roots');
    const body = JSON.stringify(roots2.json);
    assert.ok(!body.includes(inner), `뿌리 목록에 데이터 홈 안 경로: ${body}`);
    for (const id of [`project:${home.id}`, `project:${innerProj.id}`]) {
      const r = roots2.json.roots.find((x: any) => x.id === id);
      assert.equal(r.viewable, false);
      assert.equal(r.path, null, `${id}의 경로가 응답에 나옴: ${r.path}`);
      assert.ok(!String(r.reason).includes(s.w.db.home));
    }
    const innerList = await s.json(`/api/files/list?${s.q(`project:${innerProj.id}`, '')}`);
    assert.equal(innerList.status, 403);
    assert.equal(innerList.json.error.code, 'files_root_unviewable');
    // 목록에서 뿌리 밖 링크는 표시만.
    const list = await s.json(`/api/files/list?${s.q('workspace', '')}`);
    const kinds = Object.fromEntries(list.json.entries.map((e: any) => [e.name, e.kind]));
    assert.equal(kinds['out-dir'], 'link_outside');
    assert.equal(kinds['out-file'], 'link_outside');
  } finally {
    await s.close();
  }
});

test('파일 API: .env는 가리지 않는다 — 내용 · 날것(내려받기)으로 나온다', async () => {
  const s = await withFiles();
  try {
    writeFileSync(join(s.ws, '.env'), 'API_KEY=made-up-value\n');
    const c = await s.json(`/api/files/content?${s.q('workspace', '.env')}`);
    assert.equal(c.status, 200);
    assert.equal(c.json.text, 'API_KEY=made-up-value\n');
    assert.equal(c.json.kind, 'text');
    assert.equal(c.json.truncated, false);
    assert.equal(c.json.size, 22);
    assert.equal(typeof c.json.mtime, 'number');
    const raw = await s.get(`/api/files/raw?${s.q('workspace', '.env')}&download=1`);
    assert.equal(raw.status, 200);
    assert.match(raw.headers.get('content-disposition') ?? '', /^attachment;/);
    assert.equal(await raw.text(), 'API_KEY=made-up-value\n');
  } finally {
    await s.close();
  }
});

test('파일 API: 날것의 응답 머리글 — PDF · png는 안전한 종류로 인라인, HTML · SVG는 그려지지 않게, 그 밖은 내려받기', async () => {
  const s = await withFiles();
  try {
    writeFileSync(join(s.ws, '번역본.pdf'), PDF);
    writeFileSync(join(s.ws, 'pic.png'), PNG);
    writeFileSync(join(s.ws, 'page.html'), '<!doctype html><script>alert(1)</script>\n');
    writeFileSync(join(s.ws, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>\n');
    writeFileSync(join(s.ws, 'fake.png'), '<html><script>alert(1)</script></html>\n');
    writeFileSync(join(s.ws, 'blob.bin'), Buffer.from([0, 1, 2, 3, 255, 0, 7]));
    writeFileSync(join(s.ws, 'notes.txt'), '메모\n');
    const head = async (name: string, extra = '') => {
      const res = await s.get(`/api/files/raw?${s.q('workspace', name)}${extra}`);
      const body = Buffer.from(await res.arrayBuffer());
      return { status: res.status, type: res.headers.get('content-type') ?? '', disp: res.headers.get('content-disposition') ?? '', nosniff: res.headers.get('x-content-type-options'), csp: res.headers.get('content-security-policy') ?? '', body };
    };
    const pdf = await head('번역본.pdf');
    assert.equal(pdf.status, 200);
    assert.equal(pdf.type, 'application/pdf');
    assert.match(pdf.disp, /^inline;/);
    assert.ok(pdf.disp.includes(`filename*=UTF-8''${encodeURIComponent('번역본.pdf')}`), pdf.disp);
    assert.ok(!/[^\x20-\x7e]/.test(pdf.disp), '머리글에 아스키 밖 글자가 없다');
    assert.equal(pdf.nosniff, 'nosniff');
    assert.match(pdf.csp, /sandbox/);
    assert.deepEqual(pdf.body, PDF);
    const png = await head('pic.png');
    assert.equal(png.type, 'image/png');
    assert.match(png.disp, /^inline;/);
    assert.equal(png.nosniff, 'nosniff');
    for (const name of ['page.html', 'icon.svg', 'fake.png']) {
      const r = await head(name);
      assert.equal(r.status, 200, name);
      assert.ok(!/html|svg|image/.test(r.type), `${name}: ${r.type}`);
      assert.match(r.disp, /^attachment;/, name);
      assert.equal(r.nosniff, 'nosniff', name);
      assert.match(r.csp, /sandbox/, name);
    }
    const bin = await head('blob.bin');
    assert.equal(bin.type, 'application/octet-stream');
    assert.match(bin.disp, /^attachment;/);
    const txt = await head('notes.txt');
    assert.equal(txt.type, 'application/octet-stream');
    assert.match(txt.disp, /^attachment;/);
    assert.equal(txt.body.toString('utf8'), '메모\n');
    // 내려받기를 고르면 안전한 종류도 attachment.
    const dl = await head('pic.png', '&download=1');
    assert.match(dl.disp, /^attachment;/);
    // 구간 요청(소리 · 영상 미리 보기)을 받는다.
    const part = await s.get(`/api/files/raw?${s.q('workspace', 'pic.png')}`, { range: 'bytes=0-7' });
    assert.equal(part.status, 206);
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), PNG.subarray(0, 8));
    // 폴더는 날것으로 내주지 않는다.
    const dir = await s.json(`/api/files/raw?${s.q('workspace', '')}`);
    assert.equal(dir.status, 400);
    assert.equal(dir.json.error.code, 'files_not_a_file');
  } finally {
    await s.close();
  }
});

test('파일 API: 날것 크기 상한을 넘으면 413 files_too_large, 글 내용은 앞부분만 + truncated', async () => {
  const s = await withFiles({ fileLimits: { maxRawBytes: 10, maxTextBytes: 4 } });
  try {
    writeFileSync(join(s.ws, 'big.txt'), 'abcdefghijklmnop\n');
    const r = await s.json(`/api/files/raw?${s.q('workspace', 'big.txt')}`);
    assert.equal(r.status, 413);
    assert.equal(r.json.error.code, 'files_too_large');
    const c = await s.json(`/api/files/content?${s.q('workspace', 'big.txt')}`);
    assert.equal(c.status, 200);
    assert.equal(c.json.text, 'abcd');
    assert.equal(c.json.truncated, true);
  } finally {
    await s.close();
  }
});

test('파일 API: roots?session= — 프로젝트 있는 대화는 그 프로젝트, 없는 대화는 기본 작업 폴더, 없는 대화는 404', async () => {
  const s = await withFiles();
  try {
    const prof = chatProfile(s.w.db);
    const withProj = createSession(s.w.db, { profile: prof.id, project: s.w.project.id }, 'user:test');
    const plain = createSession(s.w.db, { profile: prof.id }, 'user:test');
    const a = await s.json(`/api/files/roots?session=${withProj.id}`);
    assert.equal(a.status, 200);
    assert.deepEqual(a.json.session, { root_id: s.pid, rel: '', matched: true });
    assert.equal(a.json.roots[0].id, 'workspace');
    assert.ok(a.json.roots.some((r: any) => r.id === s.pid && r.viewable && r.exists));
    const b = await s.json(`/api/files/roots?session=${plain.id}`);
    assert.deepEqual(b.json.session, { root_id: 'workspace', rel: '', matched: true });
    const none = await s.json('/api/files/roots');
    assert.equal(none.json.session, null);
    const missing = await s.json('/api/files/roots?session=s_nope');
    assert.equal(missing.status, 404);
  } finally {
    await s.close();
  }
});

test('파일 API: git 저장소의 목록은 git 정보 · 상태를, 아닌 폴더는 git: null을, 상한을 넘으면 앞부분만 + truncated', async () => {
  const s = await withFiles({ fileLimits: { maxEntries: 2 } });
  try {
    writeFileSync(join(s.w.repo, 'README.md'), '# demo\nchanged\n');
    writeFileSync(join(s.w.repo, 'new.txt'), 'n\n');
    const g = await s.json(`/api/files/list?${s.q(s.pid, '')}`);
    assert.equal(g.status, 200, JSON.stringify(g.json));
    assert.ok(g.json.git, 'git 정보');
    assert.equal(typeof g.json.git.branch, 'string');
    assert.ok(g.json.git.head?.hash);
    const changes = Object.fromEntries(g.json.git.changes.map((c: any) => [c.path, c.status]));
    assert.equal(changes['README.md'], 'modified');
    assert.equal(changes['new.txt'], 'untracked');
    assert.equal(g.json.truncated, true);
    assert.equal(g.json.entries.length, 2);
    assert.ok(g.json.total > 2);
    writeFileSync(join(s.ws, 'only.txt'), 'x\n');
    const n = await s.json(`/api/files/list?${s.q('workspace', '')}`);
    assert.equal(n.status, 200);
    assert.equal(n.json.git, null);
    assert.equal(n.json.truncated, false);
    assert.deepEqual(n.json.entries.map((e: any) => e.name), ['only.txt']);
    // 폴더가 아니면 400.
    const nd = await s.json(`/api/files/list?${s.q('workspace', 'only.txt')}`);
    assert.equal(nd.status, 400);
    assert.equal(nd.json.error.code, 'files_not_a_dir');
  } finally {
    await s.close();
  }
});

test('파일 API: diff — 바뀐 파일은 diff를, git이 아니면 git: false와 빈 diff를, 내용 응답에 git 상태가 실린다', async () => {
  const s = await withFiles();
  try {
    writeFileSync(join(s.w.repo, 'a.ts'), 'export const a = 2;\n');
    const d = await s.json(`/api/files/diff?${s.q(s.pid, 'a.ts')}`);
    assert.equal(d.status, 200);
    assert.equal(d.json.git, true);
    assert.equal(d.json.status, 'modified');
    assert.match(d.json.diff, /-export const a = 1;/);
    assert.match(d.json.diff, /\+export const a = 2;/);
    const c = await s.json(`/api/files/content?${s.q(s.pid, 'a.ts')}`);
    assert.equal(c.json.git, 'modified');
    writeFileSync(join(s.ws, 'plain.txt'), 'x\n');
    const n = await s.json(`/api/files/diff?${s.q('workspace', 'plain.txt')}`);
    assert.equal(n.status, 200);
    assert.deepEqual({ git: n.json.git, diff: n.json.diff }, { git: false, diff: '' });
    // 지운 추적 파일의 diff도 나온다.
    gitIn(s.w.repo, 'rm', '-q', 'README.md');
    const gone = await s.json(`/api/files/diff?${s.q(s.pid, 'README.md')}`);
    assert.equal(gone.status, 200, JSON.stringify(gone.json));
    assert.equal(gone.json.status, 'deleted');
  } finally {
    await s.close();
  }
});

test('파일 API: 쓰기 방법(POST · PUT · PATCH · DELETE)은 없다 — 404이고 파일은 그대로다', async () => {
  const s = await withFiles();
  try {
    writeFileSync(join(s.ws, 'keep.txt'), 'keep\n');
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      for (const p of ['/api/files/raw', '/api/files/content', '/api/files/list', '/api/files/roots', '/api/files/diff']) {
        const res = await fetch(`${s.base}${p}?${s.q('workspace', 'keep.txt')}`, { method, headers: { 'content-type': 'application/json' }, body: method === 'DELETE' ? undefined : '{}' });
        const j = (await res.json()) as any;
        assert.equal(res.status, 404, `${method} ${p}`);
        assert.equal(j.error.code, 'not_found');
      }
    }
    const c = await s.json(`/api/files/content?${s.q('workspace', 'keep.txt')}`);
    assert.equal(c.json.text, 'keep\n');
  } finally {
    await s.close();
  }
});

test('파일 API: 내용 찾기 — 파일마다 묶은 결과와 맞은 곳 자리, 상한은 앞부분만 + 까닭, 잘못된 찾는 말 · 뿌리 밖은 4xx', async () => {
  const s = await withFiles({ token: 'files-tok-123', fileLimits: { maxSearchMatches: 2 } });
  const auth = { authorization: 'Bearer files-tok-123' };
  try {
    mkdirSync(join(s.ws, 'notes'));
    writeFileSync(join(s.ws, 'notes', 'a.md'), '첫 줄\n여기 Hello 그리고 hello\n');
    writeFileSync(join(s.ws, 'notes', 'b.txt'), 'hello\nHELLO\n');
    symlinkSync(s.outside, join(s.ws, 'out-dir'));
    const noTok = await s.json('/api/files/search?root=workspace&path=notes&q=hello');
    assert.equal(noTok.status, 401);
    const r = await s.json(`/api/files/search?${s.q('workspace', 'notes')}&q=${encodeURIComponent('hello')}`, auth);
    assert.equal(r.status, 200);
    assert.equal(r.json.git, false);
    assert.equal(r.json.path, 'notes');
    assert.equal(r.json.truncated, true);
    assert.equal(r.json.reason, 'max_matches');
    assert.equal(r.json.matches, 2);
    const a = r.json.files[0];
    assert.equal(a.path, 'notes/a.md');
    const hit = a.hits[0];
    assert.equal(hit.line, 2);
    assert.equal(hit.text, '여기 Hello 그리고 hello');
    assert.deepEqual(hit.ranges, [{ start: 3, length: 5 }, { start: 13, length: 5 }]);
    for (const g of hit.ranges) assert.equal(hit.text.slice(g.start, g.start + g.length).toLowerCase(), 'hello');
    assert.deepEqual(r.json.files.map((f: any) => f.path), ['notes/a.md', 'notes/b.txt']);
    // `-`로 시작하는 찾는 말도 글 그대로
    const dash = await s.json(`/api/files/search?${s.q('workspace', '')}&q=${encodeURIComponent('--output=x')}`, auth);
    assert.equal(dash.status, 200);
    assert.deepEqual(dash.json.files, []);
    const bad = [
      [`${s.q('workspace', 'notes')}&q=h`, 400, 'files_bad_query'],
      [s.q('workspace', 'notes'), 400, 'files_bad_query'],
      [`${s.q('workspace', '../x')}&q=hello`, 400, 'files_bad_path'],
      [`${s.q('workspace', 'out-dir')}&q=hello`, 403, 'files_outside_root'],
      [`${s.q('workspace', 'notes/a.md')}&q=hello`, 400, 'files_not_a_dir'],
      [`${s.q('nope', '')}&q=hello`, 404, 'files_unknown_root'],
    ] as const;
    for (const [qs, status, code] of bad) {
      const res = await s.json(`/api/files/search?${qs}`, auth);
      assert.equal(res.status, status, qs);
      assert.equal(res.json.error.code, code, qs);
    }
  } finally {
    await s.close();
  }
});
