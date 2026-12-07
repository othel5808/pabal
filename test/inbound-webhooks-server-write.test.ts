// 들어오는 웹훅 5: 웹 화면(같은 출처의 Origin + 접근 토큰)에서 받는 곳을 만들고 · 고치고 · 켜고 끄고 · 지우고 · 비밀값을 다시 만들고 · 시험 보낸다.
// Origin이 없는 쓰기(에이전트 셸의 단순한 curl)는 403, 다른 사이트의 Origin은 거절, 토큰이 틀리면 401.
// 실제 서버를 127.0.0.1 임의 포트에 접근 토큰을 켠 채 띄운다. 비밀값은 메모리 보관소에만, 시계는 넣어 준 값으로만 맞춘다(기다리지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { join } from 'node:path';
import { world, type World } from './helpers.ts';
import { createApp } from '../src/server/server.ts';
import { MemorySecretStore } from '../src/connect/secrets.ts';
import { addProject } from '../src/core/config.ts';
import { listEvents } from '../src/core/events.ts';
import { addInboundWebhook, inboundWebhookSecretKey, listInboundWebhooks, resetInboundWebhookRates, sendInboundWebhookTest, setInboundWebhookEnabled } from '../src/core/inbound-webhooks.ts';

const TOKEN = 'made-up-access-token';
const T0 = Date.UTC(2026, 11, 7, 3, 0, 0); // 지어낸 시각
const PAYLOAD = JSON.stringify({ action: 'opened', pull_request: { title: '지어낸 PR' } });

async function withApp() {
  resetInboundWebhookRates();
  const w: World = world();
  const secrets = new MemorySecretStore();
  let now = T0;
  const logs: string[] = [];
  const orig = { log: console.log, error: console.error, warn: console.warn };
  for (const k of ['log', 'error', 'warn'] as const) console[k] = (...a: unknown[]) => void logs.push(a.map(String).join(' '));
  const app = createApp(w.db, { port: 0, token: TOKEN, secrets, now: () => now, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const raw = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, text, headers: res.headers, json: (() => { try { return JSON.parse(text); } catch { return null; } })() as any };
  };
  /** 웹 화면이 보내는 꼴: 같은 Host의 Origin + 접근 토큰. */
  // 몸이 없는 POST도 화면처럼 {}를 JSON으로 보낸다.
  const web = (method: string, path: string, body?: unknown) => {
    const b = body === undefined && method !== 'GET' && method !== 'DELETE' ? {} : body;
    return raw(method, path, b, { authorization: `Bearer ${TOKEN}`, origin: base, ...(b === undefined ? {} : { 'content-type': 'application/json' }) });
  };
  return {
    w, secrets, base, raw, web, logs,
    setNow: (t: number) => void (now = t),
    taskCount: () => Number(w.db.get('SELECT COUNT(*) AS n FROM tasks')!.n),
    close: async () => {
      await app.close();
      Object.assign(console, orig);
      w.cleanup();
    },
  };
}

function ghHeaders(secret: string, body: string, delivery: string) {
  return { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`, 'x-github-event': 'pull_request', 'x-github-delivery': delivery };
}

const eventsDump = (w: World) => JSON.stringify(listEvents(w.db, { limit: 1000 }));

test('웹에서 만들기: 응답에만 비밀값이 한 번(no-store), 목록 · 사건 · 로그에는 없고, 그 값으로 서명한 POST가 받아들여져 작업이 생긴다', async () => {
  const s = await withApp();
  try {
    const r = await s.web('POST', '/api/webhooks', { name: 'gh-pr', project: 'demo', scheme: 'github', title_tpl: 'PR {{payload.pull_request.title}}', body_tpl: '살펴본다', events: ['pull_request'] });
    assert.equal(r.status, 200, r.text);
    assert.match(r.json.secret, /^[0-9a-f]{64}$/);
    assert.equal(r.json.path, '/hooks/in/gh-pr');
    assert.equal(r.json.webhook.name, 'gh-pr');
    assert.equal(r.json.webhook.updated_via, 'web');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const secret = r.json.secret as string;

    const list = await s.web('GET', '/api/webhooks');
    assert.equal(list.status, 200);
    assert.equal(list.text.includes(secret), false, '목록 응답에 비밀값');
    assert.equal(list.json[0].updated_via, 'web');
    assert.equal(typeof list.json[0].updated_at, 'number');
    assert.equal(eventsDump(s.w).includes(secret), false, '사건 기록에 비밀값');
    assert.equal(s.logs.join('\n').includes(secret), false, '로그에 비밀값');

    const added = listEvents(s.w.db, { limit: 50 }).find((e) => e.type === 'webhook.added')!;
    assert.equal(added.actor, 'user:web');
    assert.match(added.message, /웹에서/);

    const got = await s.raw('POST', '/hooks/in/gh-pr', PAYLOAD, ghHeaders(secret, PAYLOAD, 'd-1'));
    assert.equal(got.status, 201, got.text);
    assert.equal(s.w.db.get('SELECT title FROM tasks WHERE id = ?', got.json.task_id)!.title, 'PR 지어낸 PR');
  } finally {
    await s.close();
  }
});

test('웹에서 고치기 · 켜고 끄기 · rotate(옛 값 거절 · 새 값 받음) · 시험 보내기 · 지우기, 목록과 사건에 바꾼 길(웹)이 드러난다', async () => {
  const s = await withApp();
  try {
    addProject(s.w.db, { name: 'ops', path: s.w.repo, merge_policy: 'auto', default_profile: s.w.worker.id }, 'test');
    const { secret: old } = addInboundWebhook(s.w.db, s.secrets, { name: 'gh', project: 'demo', scheme: 'github', title_tpl: '처음' }, 'user:cli');
    assert.equal(listInboundWebhooks(s.w.db, s.secrets)[0]!.updated_via, 'cli');

    const p = await s.web('PATCH', '/api/webhooks/gh', { title_tpl: '고친 {{event}}', body_tpl: '본문', events: ['pull_request', 'push'], project: 'ops' });
    assert.equal(p.status, 200, p.text);
    assert.equal(p.json.title_tpl, '고친 {{event}}');
    assert.deepEqual(p.json.events, ['pull_request', 'push']);
    assert.equal(p.json.updated_via, 'web');
    const row = listInboundWebhooks(s.w.db, s.secrets)[0]!;
    assert.equal(row.project_name, 'ops');
    assert.equal(row.updated_via, 'web');

    // 서명 방식 · 이름은 바꾸지 않는다(CLI · 코어와 같다).
    for (const bad of [{ scheme: 'gitlab' }, { name: 'other' }]) {
      const r = await s.web('PATCH', '/api/webhooks/gh', bad);
      assert.equal(r.status, 400, r.text);
      assert.match(r.json.error.message, /서명 방식|이름/);
    }
    assert.equal(listInboundWebhooks(s.w.db, s.secrets)[0]!.scheme, 'github');

    // 끄기 → 받는 경로는 404, 켜기 → 다시 받는다.
    assert.equal((await s.web('PATCH', '/api/webhooks/gh', { enabled: false })).status, 200);
    assert.equal(listInboundWebhooks(s.w.db, s.secrets)[0]!.enabled, false);
    assert.equal((await s.raw('POST', '/hooks/in/gh', PAYLOAD, ghHeaders(old, PAYLOAD, 'd-off'))).status, 404);
    assert.equal((await s.web('PATCH', '/api/webhooks/gh', { enabled: true })).status, 200);
    assert.equal((await s.raw('POST', '/hooks/in/gh', PAYLOAD, ghHeaders(old, PAYLOAD, 'd-on'))).status, 201);

    // rotate: 새 값을 한 번(no-store), 옛 값은 바로 거절.
    const rot = await s.web('POST', '/api/webhooks/gh/rotate');
    assert.equal(rot.status, 200, rot.text);
    assert.equal(rot.headers.get('cache-control'), 'no-store');
    const fresh = rot.json.secret as string;
    assert.match(fresh, /^[0-9a-f]{64}$/);
    assert.notEqual(fresh, old);
    assert.equal((await s.raw('POST', '/hooks/in/gh', PAYLOAD, ghHeaders(old, PAYLOAD, 'd-old'))).status, 401);
    assert.equal((await s.raw('POST', '/hooks/in/gh', PAYLOAD, ghHeaders(fresh, PAYLOAD, 'd-new'))).status, 201);
    assert.equal((await s.web('GET', '/api/webhooks')).text.includes(fresh), false);
    assert.equal(eventsDump(s.w).includes(fresh), false);

    // 시험 보내기: CLI의 iris webhook test와 같은 코어 길 — 작업이 생기면 그 id.
    const before = s.taskCount();
    const t = await s.web('POST', '/api/webhooks/gh/test', { event: 'push' });
    assert.equal(t.status, 200, t.text);
    assert.equal(t.json.status, 201);
    assert.match(t.json.task_id, /^t_/);
    assert.equal(t.json.event, 'push');
    assert.equal(t.json.real_task, true);
    assert.equal(s.taskCount(), before + 1);
    assert.equal(t.text.includes(fresh), false, '시험 응답에 비밀값');

    // 사건: 웹에서 한 고치기 · 켜고 끄기 · rotate는 처리자 user:web, 글에 "웹에서".
    const mine = listEvents(s.w.db, { limit: 200 }).filter((e) => ['webhook.updated', 'webhook.rotated'].includes(e.type));
    assert.ok(mine.length >= 4);
    for (const e of mine) {
      assert.equal(e.actor, 'user:web');
      assert.match(e.message, /웹에서/);
    }

    // 지우기: 표 · 보관소의 값이 없다.
    const id = listInboundWebhooks(s.w.db, s.secrets)[0]!.id;
    const d = await s.web('DELETE', '/api/webhooks/gh');
    assert.equal(d.status, 200, d.text);
    assert.equal(listInboundWebhooks(s.w.db, s.secrets).length, 0);
    assert.equal(s.secrets.get(inboundWebhookSecretKey(id)), null);
    const rm = listEvents(s.w.db, { limit: 50 }).find((e) => e.type === 'webhook.removed')!;
    assert.equal(rm.actor, 'user:web');
    assert.match(rm.message, /웹에서/);
  } finally {
    await s.close();
  }
});

test('Origin 없는 쓰기 다섯 가지는 403 origin_required · 다른 사이트 Origin은 거절 · 토큰이 틀리면 401, 표와 보관소 그대로', async () => {
  const s = await withApp();
  try {
    const { webhook, secret } = addInboundWebhook(s.w.db, s.secrets, { name: 'gen', project: 'demo', scheme: 'generic', title_tpl: '받음' }, 'user:cli');
    const snap = () => JSON.stringify({ rows: s.w.db.all('SELECT * FROM inbound_webhooks'), secret: s.secrets.get(inboundWebhookSecretKey(webhook.id)), tasks: s.taskCount() });
    const before = snap();
    const body = { name: 'evil', project: 'demo', scheme: 'generic', title_tpl: 'x' };
    const writes = [['POST', '/api/webhooks'], ['PATCH', '/api/webhooks/gen'], ['DELETE', '/api/webhooks/gen'], ['POST', '/api/webhooks/gen/rotate'], ['POST', '/api/webhooks/gen/test']] as const;
    for (const [m, p] of writes) {
      const b = m === 'DELETE' ? undefined : JSON.stringify(body);
      const ct: Record<string, string> = b === undefined ? {} : { 'content-type': 'application/json' };
      const none = await s.raw(m, p, b, { authorization: `Bearer ${TOKEN}`, ...ct });
      assert.equal(none.status, 403, `Origin 없음 ${m} ${p} → ${none.status}`);
      assert.equal(none.json.error.code, 'origin_required');
      assert.match(none.json.error.message, /들어오는 웹훅/);
      const cross = await s.raw(m, p, b, { authorization: `Bearer ${TOKEN}`, origin: 'http://made-up.invalid', ...ct });
      assert.equal(cross.status, 403, `다른 사이트 ${m} ${p}`);
      assert.equal(cross.json.error.code, 'cross_site');
      const wrong = await s.raw(m, p, b, { authorization: 'Bearer not-the-token', origin: s.base, ...ct });
      assert.equal(wrong.status, 401, `틀린 토큰 ${m} ${p}`);
      assert.equal(snap(), before, `${m} ${p}: 표 · 보관소 · 작업 그대로`);
    }
    assert.equal(snap(), before);
    assert.equal(s.secrets.get(inboundWebhookSecretKey(webhook.id)), secret);
  } finally {
    await s.close();
  }
});

test('값 검사는 코어 그대로: 이름 꼴 · 없는 프로젝트 · 여러 줄 제목 틀 · 모르는 서명 방식 → 4xx와 알아볼 수 있는 글, 표에 줄이 생기지 않는다', async () => {
  const s = await withApp();
  try {
    const ok = { name: 'good', project: 'demo', scheme: 'github', title_tpl: '제목' };
    const cases: [Record<string, unknown>, number, RegExp][] = [
      [{ ...ok, name: 'Bad Name!' }, 400, /이름은 영문 소문자/],
      [{ ...ok, project: 'no-such-project' }, 404, /프로젝트.*찾을 수 없습니다/],
      [{ ...ok, title_tpl: '첫 줄\n둘째 줄' }, 400, /한 줄|줄바꿈/],
      [{ ...ok, scheme: 'bitbucket' }, 400, /서명 방식/],
      [{ ...ok, title_tpl: '{{nope}}' }, 400, /모르는 자리/],
    ];
    for (const [body, status, re] of cases) {
      const r = await s.web('POST', '/api/webhooks', body);
      assert.equal(r.status, status, `${JSON.stringify(body)} → ${r.status} ${r.text}`);
      assert.match(r.json.error.message, re);
    }
    assert.equal(Number(s.w.db.get('SELECT COUNT(*) AS n FROM inbound_webhooks')!.n), 0);
    assert.equal((await s.web('PATCH', '/api/webhooks/nothing', { title_tpl: 'x' })).status, 404);
    assert.equal((await s.web('POST', '/api/webhooks/nothing/rotate')).status, 404);
    assert.equal((await s.web('DELETE', '/api/webhooks/nothing')).status, 404);
  } finally {
    await s.close();
  }
});

test('코어: 웹의 사용자(user:web)는 관리할 수 있고 에이전트 이름표는 그대로 거절, 바꾼 길은 web | cli로 남는다', async () => {
  const s = await withApp();
  try {
    const { webhook } = addInboundWebhook(s.w.db, s.secrets, { name: 'a', project: 'demo', scheme: 'gitlab', title_tpl: 't' }, 'user:web');
    assert.equal(webhook.updated_via, 'web');
    setInboundWebhookEnabled(s.w.db, 'a', false, 'user:cli');
    assert.equal(listInboundWebhooks(s.w.db, s.secrets)[0]!.updated_via, 'cli');
    for (const actor of ['ext-agent:cli', 'agent:worker', 'supervisor:x', 'engine', '']) {
      assert.throws(() => addInboundWebhook(s.w.db, s.secrets, { name: 'b', project: 'demo', scheme: 'gitlab', title_tpl: 't' }, actor), /사용자만/);
      assert.throws(() => setInboundWebhookEnabled(s.w.db, 'a', true, actor), /사용자만/);
      assert.throws(() => sendInboundWebhookTest(s.w.db, s.secrets, 'a', {}, actor), /사용자만/);
    }
    // 시험 보내기의 시각은 넣어 줄 수 있다(범용 방식의 시각 서명).
    addInboundWebhook(s.w.db, s.secrets, { name: 'g', project: 'demo', scheme: 'generic', title_tpl: 't' }, 'user:cli');
    const r = sendInboundWebhookTest(s.w.db, s.secrets, 'g', { now: T0 }, 'user:web');
    assert.equal(r.status, 201, r.message);
  } finally {
    await s.close();
  }
});

test('웹의 시험 보내기: event에 서버 접근 토큰을 넣어도 작업 제목 · 본문 · 사건 · 응답에 토큰이 남지 않는다(받는 경로와 같이 가린다)', async () => {
  const s = await withApp();
  try {
    const r = await s.web('POST', '/api/webhooks', { name: 'gen', project: 'demo', scheme: 'generic', title_tpl: '시험 {{event}}', body_tpl: '이벤트 {{event}} · 배달 {{delivery}}' });
    assert.equal(r.status, 200, r.text);
    for (const ev of [TOKEN, `push-${TOKEN}`, TOKEN.toUpperCase(), encodeURIComponent(`a ${TOKEN}`)]) {
      const before = s.taskCount();
      const t = await s.web('POST', '/api/webhooks/gen/test', { event: ev });
      assert.equal(t.status, 200, t.text);
      assert.equal(t.text.toLowerCase().includes(TOKEN), false, `시험 응답에 접근 토큰 (${ev})`);
      if (t.json.task_id) assert.equal(s.taskCount(), before + 1);
    }
    const tasks = JSON.stringify(s.w.db.all('SELECT * FROM tasks'));
    assert.ok(s.taskCount() > 0, '시험 작업이 생겨야 한다');
    assert.equal(tasks.toLowerCase().includes(TOKEN), false, '작업에 접근 토큰');
    assert.equal(eventsDump(s.w).toLowerCase().includes(TOKEN), false, '사건에 접근 토큰');
    assert.equal(s.logs.join('\n').toLowerCase().includes(TOKEN), false, '로그에 접근 토큰');
  } finally {
    await s.close();
  }
});
