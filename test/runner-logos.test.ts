// 계정 사용량 5: 실행기 로고 자리. 데이터 홈의 logos/<실행기>.svg|png|webp(256KB까지)가 있으면 GET /api/runner-logos/<실행기>로 내준다.
// 실행기 이름은 등록된 실행기 목록에 있는 것만, 확장자는 셋만, 머리글은 nosniff · CSP default-src 'none'. 그림은 지어낸 작은 바이트로만 시험한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { world } from './helpers.ts';
import { createApp } from '../src/server/server.ts';
import { LOGO_MAX_BYTES, listRunnerLogos, readRunnerLogo } from '../src/core/runner-logos.ts';

const TOKEN = 'made-up-access-token';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

function seed(home: string) {
  const dir = join(home, 'logos');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'claude.svg'), SVG);
  writeFileSync(join(dir, 'codex.png'), PNG);
  writeFileSync(join(dir, 'agy.gif'), 'GIF89a'); // 허용하지 않는 확장자
  writeFileSync(join(dir, 'native.webp'), Buffer.alloc(LOGO_MAX_BYTES + 1, 1)); // 너무 큼
  writeFileSync(join(dir, 'secret.svg'), SVG); // 등록되지 않은 실행기 이름
  return dir;
}

test('로고 찾기: 그림이 있는 실행기만, 허용한 확장자 · 크기 안쪽만 목록에 든다', () => {
  const w = world();
  try {
    const dir = seed(w.db.home);
    writeFileSync(join(dir, 'outside.txt'), 'x');
    symlinkSync(join(dir, 'outside.txt'), join(dir, 'shell.svg')); // 링크는 따라가지 않는다
    assert.deepEqual(listRunnerLogos(w.db.home), ['claude', 'codex']);
    const c = readRunnerLogo(w.db.home, 'claude');
    assert.equal(c.type, 'image/svg+xml');
    assert.equal(c.data.toString(), SVG);
    assert.equal(readRunnerLogo(w.db.home, 'codex').type, 'image/png');
    for (const r of ['agy', 'native', 'shell']) assert.throws(() => readRunnerLogo(w.db.home, r), (e: any) => e.status === 404, r);
    for (const r of ['secret', '..', '../logos/claude', 'claude/../claude', 'claude.svg', '']) assert.throws(() => readRunnerLogo(w.db.home, r), (e: any) => e.status === 400, r);
  } finally {
    w.cleanup();
  }
});

test('로고 폴더가 없으면 빈 목록', () => {
  const w = world();
  try {
    assert.deepEqual(listRunnerLogos(w.db.home), []);
  } finally {
    w.cleanup();
  }
});

test('GET /api/runner-logos/<실행기>: 머리글 · 404 · 경로 글자 거절 · 접근 토큰 검사, 요약 응답에 로고 목록', async () => {
  const w = world();
  const app = createApp(w.db, { port: 0, token: TOKEN, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const auth = { authorization: `Bearer ${TOKEN}` };
  try {
    seed(w.db.home);
    const ok = await fetch(`${base}/api/runner-logos/claude`, { headers: auth });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('content-type'), 'image/svg+xml');
    assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(ok.headers.get('content-security-policy'), "default-src 'none'");
    assert.equal(await ok.text(), SVG);
    // 쿠키로도 받는다(<img>는 머리글을 못 보낸다).
    const png = await fetch(`${base}/api/runner-logos/codex`, { headers: { cookie: `iris_token=${TOKEN}` } });
    assert.equal(png.status, 200);
    assert.equal(png.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await png.arrayBuffer()), PNG);

    assert.equal((await fetch(`${base}/api/runner-logos/agy`, { headers: auth })).status, 404);
    assert.equal((await fetch(`${base}/api/runner-logos/native`, { headers: auth })).status, 404);
    assert.equal((await fetch(`${base}/api/runner-logos/secret`, { headers: auth })).status, 400);
    // %2e%2e는 주소 단계에서 ..로 풀려 /api/로 접힌다 — 그림 경로에 닿지 않고 JSON 오류다.
    const dots = await fetch(`${base}/api/runner-logos/%2e%2e`, { headers: auth });
    assert.ok([400, 404].includes(dots.status), String(dots.status));
    assert.match(dots.headers.get('content-type') ?? '', /application\/json/);
    const slash = await fetch(`${base}/api/runner-logos/..%2Fclaude`, { headers: auth });
    assert.equal(slash.status, 400);
    assert.equal((await fetch(`${base}/api/runner-logos/claude/x`, { headers: auth })).status, 404);

    assert.equal((await fetch(`${base}/api/runner-logos/claude`)).status, 401);
    assert.equal((await fetch(`${base}/api/runner-logos/claude`, { headers: { authorization: 'Bearer wrong-made-up' } })).status, 401);

    const sum = await (await fetch(`${base}/api/accounts/summary`, { headers: auth })).json();
    assert.deepEqual(sum.logos, ['claude', 'codex']);
    assert.ok(Array.isArray(sum.accounts));
  } finally {
    await app.close();
    w.cleanup();
  }
});
