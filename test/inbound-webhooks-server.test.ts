// 들어오는 웹훅 2/4 서버 받기: POST /hooks/in/<이름>은 서명으로만 지키고, 다른 API의 접근 토큰 검사는 그대로다.
// 실제 서버를 127.0.0.1 임의 포트에 접근 토큰을 켠 채 띄운다. 비밀값은 메모리 보관소에만, 시계는 넣어 준 값으로만 맞춘다(기다리지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { request } from 'node:http';
import { join } from 'node:path';
import { world, type World } from './helpers.ts';
import { createApp } from '../src/server/server.ts';
import { MemorySecretStore } from '../src/connect/secrets.ts';
import { updateSettings } from '../src/core/settings.ts';
import { listEvents } from '../src/core/events.ts';
import { addInboundWebhook, inboundWebhookSecretKey, resetInboundWebhookRates } from '../src/core/inbound-webhooks.ts';

const TOKEN = 'made-up-access-token';
const T0 = Date.UTC(2026, 11, 7, 3, 0, 0); // 분의 시작에 맞춘 지어낸 시각
const PAYLOAD = JSON.stringify({ action: 'opened', pull_request: { title: 'PR 제목 하나' } });

async function withHookApp(token: string = TOKEN) {
  resetInboundWebhookRates();
  const w: World = world();
  const secrets = new MemorySecretStore();
  let now = T0;
  const logs: string[] = [];
  const orig = { log: console.log, error: console.error, warn: console.warn };
  for (const k of ['log', 'error', 'warn'] as const) console[k] = (...a: unknown[]) => void logs.push(a.map(String).join(' '));
  const app = createApp(w.db, { port: 0, token, secrets, now: () => now, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const raw = async (method: string, path: string, body?: string, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, { method, headers, body });
    const text = await res.text();
    return { status: res.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() as any };
  };
  return {
    w, secrets, base, raw, logs, port,
    setNow: (t: number) => void (now = t),
    taskCount: () => Number(w.db.get('SELECT COUNT(*) AS n FROM tasks')!.n),
    close: async () => {
      await app.close();
      Object.assign(console, orig);
      w.cleanup();
    },
  };
}

function generic(secret: string, body: string, at: number, extra: Record<string, string> = {}) {
  const ts = String(Math.floor(at / 1000));
  const sig = createHmac('sha256', secret).update(`${ts}.`).update(body).digest('hex');
  return { 'content-type': 'application/json', 'x-iris-timestamp': ts, 'x-iris-signature': `sha256=${sig}`, 'x-iris-event': 'ping', ...extra };
}

test('맞는 서명의 POST는 토큰 없이 201과 작업을 만들고, 틀린 서명은 401 · 작업 없음, 응답 · 로그에 비밀값이 없다', async () => {
  const s = await withHookApp();
  try {
    const { secret } = addInboundWebhook(s.w.db, s.secrets, { name: 'gen', project: 'demo', scheme: 'generic', title_tpl: 'PR {{payload.pull_request.title}}' }, 'user:cli');
    const ok = await s.raw('POST', '/hooks/in/gen', PAYLOAD, generic(secret, PAYLOAD, T0, { 'x-iris-delivery': 'd-1' }));
    assert.equal(ok.status, 201, ok.text);
    assert.equal(ok.json.ok, true);
    assert.equal(ok.json.code, 'created');
    assert.match(ok.json.task_id, /^t_/);
    assert.deepEqual(Object.keys(ok.json).sort(), ['code', 'ok', 'task_id']);
    assert.equal(s.w.db.get('SELECT title FROM tasks WHERE id = ?', ok.json.task_id)!.title, 'PR PR 제목 하나');

    const bad = await s.raw('POST', '/hooks/in/gen', PAYLOAD, generic('0'.repeat(64), PAYLOAD, T0, { 'x-iris-delivery': 'd-2' }));
    assert.equal(bad.status, 401);
    assert.deepEqual(bad.json, { ok: false, code: 'bad_signature' });
    const none = await s.raw('POST', '/hooks/in/gen', PAYLOAD, { 'content-type': 'application/json' });
    assert.equal(none.status, 401);
    assert.equal(s.taskCount(), 1);

    const sig = generic(secret, PAYLOAD, T0)['x-iris-signature'];
    for (const t of [ok.text, bad.text, none.text, ...s.logs]) {
      assert.ok(!t.includes(secret), '비밀값이 응답 · 로그에 있음');
      assert.ok(!t.includes(sig.slice(7)), '서명이 응답 · 로그에 있음');
    }
  } finally {
    await s.close();
  }
});

test('같은 배달 번호는 작업이 하나뿐, 분당 한도를 넘으면 429 — 시계는 넣어 준 값', async () => {
  const s = await withHookApp();
  try {
    updateSettings(s.w.db, { webhook_rate_per_min: 3 }, 'user:cli');
    const { secret } = addInboundWebhook(s.w.db, s.secrets, { name: 'gen', project: 'demo', scheme: 'generic', title_tpl: '받음' }, 'user:cli');
    const h = generic(secret, PAYLOAD, T0, { 'x-iris-delivery': 'same' });
    assert.equal((await s.raw('POST', '/hooks/in/gen', PAYLOAD, h)).status, 201);
    const dup = await s.raw('POST', '/hooks/in/gen', PAYLOAD, h);
    assert.equal(dup.status, 200);
    assert.equal(dup.json.code, 'duplicate');
    assert.equal(s.taskCount(), 1);
    assert.equal((await s.raw('POST', '/hooks/in/gen', PAYLOAD, generic(secret, PAYLOAD, T0, { 'x-iris-delivery': 'd-3' }))).status, 201);
    const limited = await s.raw('POST', '/hooks/in/gen', PAYLOAD, generic(secret, PAYLOAD, T0, { 'x-iris-delivery': 'd-4' }));
    assert.equal(limited.status, 429);
    assert.equal(limited.json.code, 'rate_limited');
    assert.equal(s.taskCount(), 2);
    // 다음 분에는 다시 받는다(시계를 넘겨서 — 기다리지 않는다).
    s.setNow(T0 + 60_000);
    assert.equal((await s.raw('POST', '/hooks/in/gen', PAYLOAD, generic(secret, PAYLOAD, T0 + 60_000, { 'x-iris-delivery': 'd-5' }))).status, 201);
  } finally {
    await s.close();
  }
});

/** 머리만 보내고 본문은 조금씩 흘린다 — 서버가 다 읽기 전에 413을 돌려주는지 본다. */
function postStreaming(port: number, path: string, headers: Record<string, string>, chunk: Buffer, maxChunks: number): Promise<{ status: number; text: string; sentBytes: number }> {
  return new Promise((resolve, reject) => {
    let sent = 0;
    let done = false;
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => (text += d));
      res.on('end', () => {
        done = true;
        resolve({ status: res.statusCode ?? 0, text, sentBytes: sent });
        req.destroy();
      });
    });
    req.on('error', (e) => { if (!done) reject(e); });
    const pump = () => {
      if (done || sent >= maxChunks * chunk.length) return;
      sent += chunk.length;
      req.write(chunk, () => setImmediate(pump));
    };
    pump();
  });
}

test('크기 한도를 넘으면 본문을 다 읽기 전에 413, 거절 수와 사건이 남는다(머리에 길이가 있어도 · 없어도)', async () => {
  const s = await withHookApp();
  try {
    updateSettings(s.w.db, { webhook_max_body_bytes: 2048 }, 'user:cli');
    const { webhook } = addInboundWebhook(s.w.db, s.secrets, { name: 'gen', project: 'demo', scheme: 'generic', title_tpl: '받음' }, 'user:cli');
    // 길이 머리 없음(조각 전송): 끝없이 보낼 수 있는 양(64KB × 1000)을 보내도 응답이 먼저 온다.
    const chunk = Buffer.alloc(64 * 1024, 0x61);
    const r = await postStreaming(s.port, '/hooks/in/gen', { 'content-type': 'application/json' }, chunk, 1000);
    assert.equal(r.status, 413, r.text);
    assert.deepEqual(JSON.parse(r.text), { ok: false, code: 'too_large' });
    assert.ok(r.sentBytes < 1000 * chunk.length, '서버가 본문을 끝까지 읽었다');
    // 길이 머리가 한도를 넘으면 읽지 않고 413.
    const r2 = await postStreaming(s.port, '/hooks/in/gen', { 'content-type': 'application/json', 'content-length': String(10 * 1024 * 1024) }, chunk, 1);
    assert.equal(r2.status, 413);
    const row = s.w.db.get('SELECT rejected_count FROM inbound_webhooks WHERE id = ?', webhook.id)!;
    assert.equal(Number(row.rejected_count), 2);
    const rej = listEvents(s.w.db, { limit: 100 }).filter((e) => e.type === 'webhook.rejected');
    assert.equal(rej.length, 2);
    assert.ok(rej.every((e) => (e.data as any).reason === 'size'));
    assert.equal(s.taskCount(), 0);
  } finally {
    await s.close();
  }
});

test('토큰 검사가 그대로다 — 토큰 없는 /api는 401, 경로를 비틀어도 /hooks/in으로 토큰을 건너뛰지 못한다', async () => {
  const s = await withHookApp();
  try {
    addInboundWebhook(s.w.db, s.secrets, { name: 'gen', project: 'demo', scheme: 'generic', title_tpl: '받음' }, 'user:cli');
    const json = { 'content-type': 'application/json' };
    assert.equal((await s.raw('GET', '/api/state')).status, 401);
    assert.equal((await s.raw('GET', '/api/tasks')).status, 401);
    assert.equal((await s.raw('POST', '/api/tasks', JSON.stringify({ project: 'demo', title: 'x', body: 'y' }), json)).status, 401);
    // fetch는 경로의 ..를 미리 접으므로 날것의 요청으로 보낸다.
    const rawReq = (path: string) => new Promise<number>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: s.port, path, method: 'POST', headers: json }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
      req.on('error', reject);
      req.end(JSON.stringify({ project: 'demo', title: 'x', body: 'y' }));
    });
    for (const p of ['/hooks/in/../api/tasks', '/hooks/in/%2e%2e/%2e%2e/api/tasks', '/hooks/in/..%2f..%2fapi%2ftasks', '/hooks/in/gen/../../api/tasks', '//hooks/in/../api/tasks']) {
      const st = await rawReq(p);
      assert.ok(st === 401 || st === 404, `${p} → ${st}`);
    }
    assert.equal(s.taskCount(), 0);
    // 토큰을 주면 같은 /api가 열린다(검사가 늘 401인 것이 아니다).
    assert.equal((await s.raw('GET', '/api/state', undefined, { authorization: `Bearer ${TOKEN}` })).status, 200);
  } finally {
    await s.close();
  }
});

// 들어오는 웹훅 5(작업 t_effzhn5d)부터 웹 화면에도 쓰기 API가 있다. 이 시험은 "쓰기 길 없음(404)"에서 "Origin으로 가른다"로 뜻을 바꿔 남긴다:
// Origin 없는 쓰기 → 403 · 표와 보관소 그대로 / 다른 사이트 Origin → 거절 / 같은 Host Origin → 됨. 없는 쓰기 경로(enable · disable)는 그대로 404.
test('받는 곳을 바꾸는 쓰기 API는 Origin으로 가른다 — 없으면 403 · 다른 사이트는 거절(표 · 보관소 그대로), 같은 Host의 Origin이면 된다', async () => {
  const s = await withHookApp();
  try {
    const { webhook, secret } = addInboundWebhook(s.w.db, s.secrets, { name: 'gen', project: 'demo', scheme: 'generic', title_tpl: '받음' }, 'user:cli');
    const before = JSON.stringify(s.w.db.all('SELECT * FROM inbound_webhooks'));
    const tok = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };
    const body = JSON.stringify({ name: 'evil', project: 'demo', scheme: 'generic', title_tpl: 'x' });
    const writes = [['POST', '/api/webhooks'], ['PATCH', '/api/webhooks/gen'], ['DELETE', '/api/webhooks/gen'], ['POST', '/api/webhooks/gen/rotate'], ['POST', '/api/webhooks/gen/test']] as const;
    for (const [m, p] of writes) {
      const b = m === 'DELETE' ? undefined : body;
      const none = await s.raw(m, p, b, tok);
      assert.equal(none.status, 403, `Origin 없음 ${m} ${p} → ${none.status}`);
      assert.equal(none.json.error.code, 'origin_required');
      const cross = await s.raw(m, p, b, { ...tok, origin: 'http://made-up.invalid' });
      assert.equal(cross.status, 403, `다른 사이트 ${m} ${p} → ${cross.status}`);
      assert.equal(cross.json.error.code, 'cross_site');
    }
    for (const p of ['/api/webhooks/gen/enable', '/api/webhooks/gen/disable']) assert.equal((await s.raw('POST', p, body, { ...tok, origin: s.base })).status, 404, p);
    assert.equal(JSON.stringify(s.w.db.all('SELECT * FROM inbound_webhooks')), before);
    assert.equal(s.secrets.get(inboundWebhookSecretKey(webhook.id)), secret);
    // 같은 Host의 Origin + 토큰이면 된다(웹 화면이 보내는 꼴).
    const ok = await s.raw('PATCH', '/api/webhooks/gen', JSON.stringify({ enabled: false }), { ...tok, origin: s.base });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.enabled, false);
    assert.equal(ok.json.updated_via, 'web');
  } finally {
    await s.close();
  }
});

test('받는 경로로는 받는 곳을 만들지 못한다 — 없는 이름 · 받는 곳이 하나도 없을 때는 404, 표에 줄이 생기지 않고, GET은 받지 않는다', async () => {
  const s = await withHookApp();
  try {
    const empty = await s.raw('POST', '/hooks/in/anything', JSON.stringify({ name: 'anything', scheme: 'generic' }), { 'content-type': 'application/json' });
    assert.equal(empty.status, 404);
    assert.deepEqual(empty.json, { ok: false, code: 'not_found' });
    addInboundWebhook(s.w.db, s.secrets, { name: 'gen', project: 'demo', scheme: 'generic', title_tpl: '받음' }, 'user:cli');
    for (const p of ['/hooks/in/nope', '/hooks/in/NOPE', '/hooks/in/', '/hooks/in', '/hooks/in/gen/extra']) {
      const r = await s.raw('POST', p, '{}', { 'content-type': 'application/json' });
      assert.equal(r.status, 404, `${p} → ${r.status}`);
    }
    assert.equal((await s.raw('GET', '/hooks/in/gen')).status, 404);
    assert.equal(Number(s.w.db.get('SELECT COUNT(*) AS n FROM inbound_webhooks')!.n), 1);
    assert.equal(listEvents(s.w.db, { limit: 100 }).filter((e) => /^webhook\.(received|rejected|failed)$/.test(String(e.type))).length, 0, '없는 이름은 사건을 남기지 않는다');
  } finally {
    await s.close();
  }
});

test('Origin · 쿠키는 이 경로를 막거나 열지 않는다 — 다른 사이트의 Origin이 붙어도 서명이 맞으면 받고, 맞는 토큰 쿠키가 있어도 서명이 틀리면 401', async () => {
  const s = await withHookApp();
  try {
    const { secret } = addInboundWebhook(s.w.db, s.secrets, { name: 'gen', project: 'demo', scheme: 'generic', title_tpl: '받음' }, 'user:cli');
    const ok = await s.raw('POST', '/hooks/in/gen', PAYLOAD, { ...generic(secret, PAYLOAD, T0, { 'x-iris-delivery': 'o-1' }), origin: 'http://made-up.invalid' });
    assert.equal(ok.status, 201);
    const bad = await s.raw('POST', '/hooks/in/gen', PAYLOAD, { 'content-type': 'application/json', cookie: `iris_token=${TOKEN}`, authorization: `Bearer ${TOKEN}`, origin: s.base });
    assert.equal(bad.status, 401);
    assert.equal(s.taskCount(), 1);
  } finally {
    await s.close();
  }
});

test('맞는 서명이어도 Authorization · Cookie의 접근 토큰을 이벤트 · 배달 머리글에 넣으면 사건 · 작업 · 배달 기록에 토큰이 남지 않는다', async () => {
  const s = await withHookApp();
  try {
    const { secret } = addInboundWebhook(s.w.db, s.secrets, { name: 'gen', project: 'demo', scheme: 'generic', title_tpl: '{{event}} {{delivery}}', body_tpl: '{{event}} / {{delivery}}' }, 'user:cli');
    const filtered = addInboundWebhook(s.w.db, s.secrets, { name: 'only', project: 'demo', scheme: 'generic', title_tpl: '받음', events: ['push'] }, 'user:cli');
    const cookieTok = 'made-up cookie/token+value';
    const cases: Array<{ name: string; sec: string; h: Record<string, string> }> = [
      { name: 'gen', sec: secret, h: { authorization: `Bearer ${TOKEN}`, 'x-iris-event': TOKEN, 'x-iris-delivery': `d-${TOKEN}` } },
      { name: 'gen', sec: secret, h: { authorization: `Bearer ${TOKEN}`, 'x-iris-event': TOKEN.toUpperCase(), 'x-iris-delivery': `Bearer ${TOKEN}` } },
      { name: 'gen', sec: secret, h: { cookie: `theme=dark; iris_token=${encodeURIComponent(cookieTok)}`, 'x-iris-event': cookieTok, 'x-iris-delivery': encodeURIComponent(cookieTok) } },
      { name: 'only', sec: filtered.secret, h: { cookie: `iris_token=${TOKEN}`, 'x-iris-event': `ev-${TOKEN}`, 'x-iris-delivery': 'r-1' } },
    ];
    for (const [i, c] of cases.entries()) {
      const body = JSON.stringify({ n: i }); // 가린 배달 번호는 본문 해시로 대신하므로 본문을 달리한다
      const r = await s.raw('POST', `/hooks/in/${c.name}`, body, generic(c.sec, body, T0, c.h));
      assert.ok([201, 202].includes(r.status), r.text);
    }
    // 서명이 틀린 거절에도 남지 않는다.
    await s.raw('POST', '/hooks/in/gen', PAYLOAD, generic('0'.repeat(64), PAYLOAD, T0, { authorization: `Bearer ${TOKEN}`, 'x-iris-event': TOKEN }));
    assert.equal(s.taskCount(), 3);
    const dump = JSON.stringify([
      s.w.db.all('SELECT message, data FROM events'),
      s.w.db.all('SELECT title, body FROM tasks'),
      s.w.db.all('SELECT delivery FROM inbound_webhook_deliveries'),
    ]).toLowerCase();
    for (const t of [TOKEN, cookieTok, encodeURIComponent(cookieTok)]) assert.ok(!dump.includes(t.toLowerCase()), `접근 토큰이 DB에 남음: ${t}`);
    assert.ok(s.w.db.all("SELECT 1 FROM events WHERE type = 'webhook.received'").length === 3);
  } finally {
    await s.close();
  }
});

test('짧은 접근 토큰 · 꼴이 다른 Authorization이어도 맞는 서명의 요청에서 토큰이 사건 · 작업 · 배달 기록에 남지 않는다', async () => {
  const SHORT = 'Q~7'; // 8자 미만의 지어낸 접근 토큰
  const s = await withHookApp(SHORT);
  try {
    const { secret } = addInboundWebhook(s.w.db, s.secrets, { name: 'gen', project: 'demo', scheme: 'generic', title_tpl: '{{event}} {{delivery}}', body_tpl: '{{event}} / {{delivery}}' }, 'user:cli');
    // 쿠키 이름 · 값이 맞는 토큰인지 확인되는지 먼저 본다(짧은 토큰으로 /api가 열리는 서버).
    assert.equal((await s.raw('GET', '/api/state', undefined, { cookie: `iris_token=${SHORT}` })).status, 200);
    const basic = Buffer.from(`user:${SHORT}`).toString('base64');
    const cases: Array<Record<string, string>> = [
      { cookie: `iris_token=${SHORT}`, 'x-iris-event': `ev-${SHORT}`, 'x-iris-delivery': `d-${SHORT}` },
      { cookie: `theme=dark; iris_token=${SHORT}`, 'x-iris-event': SHORT.toLowerCase(), 'x-iris-delivery': `${SHORT}-x` },
      { authorization: `Basic ${basic}`, 'x-iris-event': `${SHORT}`, 'x-iris-delivery': `z${SHORT}z` },
      { authorization: SHORT, 'x-iris-event': `a${SHORT}`, 'x-iris-delivery': `b${SHORT}` },
    ];
    for (const [i, h] of cases.entries()) {
      const body = JSON.stringify({ n: i });
      const r = await s.raw('POST', '/hooks/in/gen', body, generic(secret, body, T0, h));
      assert.equal(r.status, 201, r.text);
    }
    await s.raw('POST', '/hooks/in/gen', PAYLOAD, generic('0'.repeat(64), PAYLOAD, T0, { cookie: `iris_token=${SHORT}`, 'x-iris-event': SHORT }));
    assert.equal(s.taskCount(), 4);
    const dump = JSON.stringify([
      s.w.db.all('SELECT message, data FROM events'),
      s.w.db.all('SELECT title, body FROM tasks'),
      s.w.db.all('SELECT delivery FROM inbound_webhook_deliveries'),
    ]).toLowerCase();
    assert.ok(!dump.includes(SHORT.toLowerCase()), '짧은 접근 토큰이 DB에 남음');
  } finally {
    await s.close();
  }
});

test('이벤트 거르기는 원래 이벤트로 판정한다 — 접근 토큰이 이벤트 이름에 들어 있어도 고른 이벤트면 작업이 생기고, 실리는 값은 가려진다', async () => {
  const s = await withHookApp('a'); // 한 글자 지어낸 접근 토큰 — 'release' 안에 들어 있다
  try {
    const { secret } = addInboundWebhook(s.w.db, s.secrets, { name: 'rel', project: 'demo', scheme: 'generic', title_tpl: '받음 {{event}}', body_tpl: '이벤트 {{event}}', events: ['release'] }, 'user:cli');
    const ok = await s.raw('POST', '/hooks/in/rel', PAYLOAD, generic(secret, PAYLOAD, T0, { 'x-iris-event': 'release', 'x-iris-delivery': 'd-rel-1' }));
    assert.equal(ok.status, 201, ok.text);
    assert.equal(ok.json.code, 'created');
    const t = s.w.db.get('SELECT title, body FROM tasks WHERE id = ?', ok.json.task_id)!;
    assert.ok(!String(t.title).includes('release'), '가려야 할 이벤트 값이 제목에 실림');
    assert.ok(String(t.title).includes('(가림)'));
    // 고르지 않은 이벤트는 그대로 거른다.
    const other = await s.raw('POST', '/hooks/in/rel', PAYLOAD, generic(secret, PAYLOAD, T0, { 'x-iris-event': 'push', 'x-iris-delivery': 'd-rel-2' }));
    assert.equal(other.status, 202);
    assert.equal(other.json.code, 'event_ignored');
    assert.equal(s.taskCount(), 1);
    const ev = JSON.stringify(s.w.db.all("SELECT message, data FROM events WHERE type IN ('webhook.received', 'webhook.rejected')"));
    assert.ok(!ev.includes('release'), '가려야 할 이벤트 값이 사건에 실림');
  } finally {
    await s.close();
  }
});

test('같은 배달 번호는 본문이 달라도 작업이 하나 — 배달 번호가 접근 토큰(짧은 값)을 품어 가려져도, DB에는 원래 번호가 남지 않는다', async () => {
  const s = await withHookApp('a'); // 한 글자 지어낸 접근 토큰 — 'batch-1' 안에 들어 있다
  try {
    const { secret } = addInboundWebhook(s.w.db, s.secrets, { name: 'gen', project: 'demo', scheme: 'generic', title_tpl: '받음 {{delivery}}' }, 'user:cli');
    const b1 = JSON.stringify({ n: 1 });
    const b2 = JSON.stringify({ n: 2 });
    const first = await s.raw('POST', '/hooks/in/gen', b1, generic(secret, b1, T0, { 'x-iris-delivery': 'batch-1' }));
    assert.equal(first.status, 201, first.text);
    const second = await s.raw('POST', '/hooks/in/gen', b2, generic(secret, b2, T0, { 'x-iris-delivery': 'batch-1' }));
    assert.equal(second.status, 200, second.text);
    assert.equal(second.json.code, 'duplicate');
    // 다른 배달 번호(역시 가려지는 값)는 새 작업.
    const third = await s.raw('POST', '/hooks/in/gen', b2, generic(secret, b2, T0, { 'x-iris-delivery': 'batch-2' }));
    assert.equal(third.status, 201, third.text);
    assert.equal(s.taskCount(), 2);
    const rows = JSON.stringify(s.w.db.all('SELECT delivery FROM inbound_webhook_deliveries'));
    assert.ok(!rows.includes('batch'), '원래 배달 번호가 배달 기록에 남음');
  } finally {
    await s.close();
  }
});

test('보기 API: GET /api/webhooks는 토큰 안에서 받는 곳과 수를 보이고, 응답 바이트에 비밀값이 없다', async () => {
  const s = await withHookApp();
  try {
    const { secret } = addInboundWebhook(s.w.db, s.secrets, { name: 'gen', project: 'demo', scheme: 'generic', title_tpl: '받음', events: ['ping'] }, 'user:cli');
    const gl = addInboundWebhook(s.w.db, s.secrets, { name: 'gl', project: 'demo', scheme: 'gitlab', title_tpl: '받음' }, 'user:cli');
    s.secrets.delete(inboundWebhookSecretKey(gl.webhook.id));
    assert.equal((await s.raw('GET', '/api/webhooks')).status, 401);
    const ok = await s.raw('POST', '/hooks/in/gen', PAYLOAD, generic(secret, PAYLOAD, T0, { 'x-iris-delivery': 'd-1' }));
    assert.equal(ok.status, 201, ok.text);
    const bad = await s.raw('POST', '/hooks/in/gen', PAYLOAD, generic('0'.repeat(64), PAYLOAD, T0, { 'x-iris-delivery': 'd-2' }));
    assert.equal(bad.status, 401);

    const r = await s.raw('GET', '/api/webhooks', undefined, { authorization: `Bearer ${TOKEN}` });
    assert.equal(r.status, 200, r.text);
    assert.ok(!r.text.includes(secret), '응답에 비밀값이 있음');
    assert.ok(!r.text.includes(gl.secret), '응답에 비밀값이 있음');
    assert.ok(!/secret"\s*:\s*"/.test(r.text), '응답에 secret 값 칸이 있음');
    const byName = Object.fromEntries((r.json as any[]).map((x) => [x.name, x]));
    assert.deepEqual(Object.keys(byName).sort(), ['gen', 'gl']);
    const g = byName.gen;
    assert.equal(g.project_name, 'demo');
    assert.equal(g.scheme, 'generic');
    assert.equal(g.enabled, true);
    assert.deepEqual(g.events, ['ping']);
    assert.equal(g.received_count, 1);
    assert.equal(g.rejected_count, 1);
    assert.equal(g.last_received_at, T0);
    assert.equal(g.has_secret, true);
    assert.equal(byName.gl.has_secret, false);
    assert.equal(byName.gl.events, null);
  } finally {
    await s.close();
  }
});
