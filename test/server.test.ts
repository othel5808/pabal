import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { world, fake } from './helpers.ts';
import { createApp, fileToken } from '../src/server/server.ts';
import { updateProject } from '../src/core/config.ts';

/** 조건이 맞을 때까지 기다린다. 넉넉한 상한은 고장 났을 때 멈춰 있지 않게 하는 것일 뿐, 통과 판정은 조건으로 한다. */
async function waitFor(cond: () => boolean | Promise<boolean>, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error('조건이 충족되지 않음(시간 초과)');
    await new Promise((r) => setTimeout(r, 10));
  }
}

async function withApp(opts: { token?: string } = {}, projectInput = {}) {
  const w = world({ verify: ['true'], merge_policy: 'approval', ...projectInput });
  const app = createApp(w.db, { port: 0, token: opts.token, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any, headers: res.headers };
  };
  return { w, base, call, close: async () => { await app.close(); w.cleanup(); } };
}

test('API: 작업을 만들고, 엔진이 돌리고, 확인함에서 승인하면 반영된다', async () => {
  const s = await withApp();
  try {
    const state = await s.call('GET', '/api/state');
    assert.equal(state.status, 200);
    assert.equal(state.json.engine.running, false);
    assert.ok(state.json.version);

    const created = await s.call('POST', '/api/tasks', { project: 'demo', title: 'API 작업', body: fake({ work: [{ write: { 'a.txt': '1\n' } }] }) });
    assert.equal(created.status, 200);
    assert.equal(created.json.duplicate, false);
    const id = created.json.task.id;
    assert.equal((await s.call('POST', '/api/tasks', { project: 'demo', title: 'API 작업', body: fake({ work: [{ write: { 'a.txt': '1\n' } }] }) })).json.duplicate, true);

    await s.w.engine.drain();
    const inbox = await s.call('GET', '/api/inbox');
    assert.equal(inbox.json.length, 1);
    assert.equal(inbox.json[0].kind, 'merge_approval');
    assert.equal(inbox.json[0].task_title, 'API 작업');

    const diff = await s.call('GET', `/api/tasks/${id}/diff`);
    assert.equal(diff.json.available, true);
    assert.match(diff.json.diff, /\+1/);

    const bad = await s.call('POST', `/api/inbox/${inbox.json[0].id}/resolve`, { choice: 'nope' });
    assert.equal(bad.status, 400);
    assert.match(bad.json.error.message, /선택지는/);
    assert.equal((await s.call('POST', `/api/inbox/${inbox.json[0].id}/resolve`, { choice: 'approve', note: '좋아요' })).status, 200);
    await s.w.engine.drain();

    const detail = await s.call('GET', `/api/tasks/${id}`);
    assert.equal(detail.json.status, 'done');
    assert.ok(detail.json.merged_sha);
    assert.ok(detail.json.events.some((e: any) => e.actor === 'user:web' && e.type === 'inbox.resolved'), '누가 승인했는지 남는다');
    const run = detail.json.runs[0];
    const log = await s.call('GET', `/api/runs/${run.id}/log`);
    assert.match(log.json.text, /\[fake\] write a\.txt/);
    const ev = detail.json.evidence.find((e: any) => e.kind === 'verify');
    assert.equal((await s.call('GET', `/api/evidence/${ev.id}/output`)).status, 200);

    assert.equal((await s.call('GET', '/api/tasks?open=1')).json.length, 0);
    assert.equal((await s.call('GET', '/api/tasks')).json.length, 1);
    assert.equal((await s.call('GET', '/api/tasks/t_nope')).status, 404);
    assert.equal((await s.call('GET', '/api/nope')).status, 404);
  } finally {
    await s.close();
  }
});

test('API: 계정·프로필·프로젝트 구성과 오류 응답', async () => {
  const s = await withApp();
  try {
    const acc = await s.call('POST', '/api/accounts', { name: 'second', runner: 'fake' });
    assert.equal(acc.status, 200);
    assert.equal((await s.call('POST', '/api/accounts', { name: 'second', runner: 'fake' })).status, 409);
    assert.equal((await s.call('PATCH', `/api/accounts/${acc.json.account.id}`, { name: '둘째' })).json.account.name, '둘째');
    assert.equal((await s.call('PATCH', '/api/profiles/worker', { fallback_accounts: ['둘째'], model: 'm1' })).json.fallback_account_ids[0], acc.json.account.id);
    const del = await s.call('DELETE', `/api/accounts/${acc.json.account.id}`);
    assert.equal(del.status, 409);
    assert.match(del.json.error.message, /worker/);

    await s.call('PATCH', '/api/projects/demo', { notify_webhook: 'https://example.invalid/secret-hook' });
    const projects = await s.call('GET', '/api/projects');
    assert.equal(projects.json[0].notify_webhook, '(설정됨)', '웹훅 주소는 API로 돌려주지 않는다');
    assert.equal(JSON.stringify(projects.json).includes('secret-hook'), false);

    assert.equal((await s.call('PATCH', '/api/settings', { max_parallel: 2 })).json.max_parallel, 2);
    const les = await s.call('POST', '/api/lessons', { scope: 'global', text: '항상 한국어로 보고한다' });
    assert.equal(les.json.source, '사용자 입력');
    assert.equal((await s.call('GET', '/api/lessons')).json.length, 1);
    const sc = await s.call('POST', '/api/schedules', { name: '야간', project: 'demo', title: '야간 점검', cron: '0 3 * * *' });
    assert.ok(sc.json.next_run_at > Date.now());
    assert.equal((await s.call('POST', '/api/schedules', { name: 'x', project: 'demo', title: 'x', cron: 'bad' })).status, 400);
    const events = await s.call('GET', '/api/events?limit=5');
    assert.equal(events.json.length, 5);
    assert.ok(events.json[0].id > events.json[1].id);
  } finally {
    await s.close();
  }
});

test('API: 다른 사이트에서 온 요청과 낯선 Host는 거부한다', async () => {
  const s = await withApp();
  try {
    const cross = await s.call('POST', '/api/tasks', { project: 'demo', title: 'x' }, { origin: 'https://evil.example' });
    assert.equal(cross.status, 403);
    const form = await fetch(`${s.base}/api/tasks`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{"project":"demo","title":"x"}' });
    assert.equal(form.status, 415);
    // DNS 리바인딩: 주소는 루프백이지만 Host가 다른 이름이다.
    const status = await new Promise<number>((res, rej) => {
      const u = new URL(s.base);
      request({ host: u.hostname, port: u.port, path: '/api/state', headers: { host: 'evil.example' } }, (r) => { r.resume(); res(r.statusCode ?? 0); }).on('error', rej).end();
    });
    assert.equal(status, 403);
    assert.equal((await s.call('GET', '/api/tasks')).json.length, 0);
  } finally {
    await s.close();
  }
});

test('API: 토큰을 설정하면 토큰 없이는 읽지도 쓰지도 못한다', async () => {
  const s = await withApp({ token: 's3cret-token' });
  try {
    assert.equal((await s.call('GET', '/api/state')).status, 401);
    assert.equal((await s.call('GET', '/api/state?token=s3cret-token')).status, 401, '주소에 실은 토큰은 받지 않는다');
    assert.equal((await s.call('GET', '/api/state', undefined, { authorization: 'Bearer wrong' })).status, 401);
    assert.equal((await s.call('GET', '/api/state', undefined, { authorization: 'Bearer s3cret-token' })).status, 200);
    assert.equal((await s.call('POST', '/api/login', { token: 'nope' })).status, 401);
    const login = await s.call('POST', '/api/login', { token: 's3cret-token' });
    const cookie = login.headers.get('set-cookie')!;
    assert.match(cookie, /HttpOnly; SameSite=Strict/);
    assert.equal((await s.call('GET', '/api/state', undefined, { cookie: cookie.split(';')[0]! })).status, 200);
  } finally {
    await s.close();
  }
});

test('루프백이 아닌 주소는 토큰 없이는 열 수 없다', () => {
  const w = world();
  try {
    assert.throws(() => createApp(w.db, { host: '0.0.0.0' }), /접근 토큰이 필요/);
    assert.ok(createApp(w.db, { host: '0.0.0.0', token: 'x' }));
  } finally {
    w.cleanup();
  }
});

test('실시간 이벤트: 다른 경로(CLI)로 쓴 변경도 흘러온다', async () => {
  const s = await withApp();
  try {
    const ac = new AbortController();
    const res = await fetch(`${s.base}/api/stream`, { signal: ac.signal });
    assert.equal(res.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    const reader = res.body!.getReader();
    const { createTask } = await import('../src/core/tasks.ts');
    createTask(s.w.db, { project: 'demo', title: 'SSE로 보이는 작업' }, 'user:cli');
    let text = '';
    const deadline = Date.now() + 5000;
    while (!text.includes('SSE로 보이는 작업') && Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value);
    }
    ac.abort();
    assert.match(text, /"type":"task.created"/);
    assert.match(text, /"actor":"user:cli"/);
  } finally {
    await s.close();
  }
});

test('알림: 완료·확인 필요를 프로젝트 웹훅으로 보내고, 전달 실패도 기록한다', async () => {
  const got: string[] = [];
  let fail = false;
  const hook = createServer((req, res) => {
    let b = '';
    req.on('data', (d) => (b += d));
    req.on('end', () => {
      if (fail) { res.writeHead(500); res.end(); return; }
      got.push(JSON.parse(b).content);
      res.writeHead(204);
      res.end();
    });
  });
  await new Promise<void>((r) => hook.listen(0, '127.0.0.1', () => r()));
  const url = `http://127.0.0.1:${(hook.address() as any).port}/hook`;
  const s = await withApp({}, { merge_policy: 'auto' });
  try {
    updateProject(s.w.db, 'demo', { notify_webhook: url }, 't');
    await s.call('POST', '/api/tasks', { project: 'demo', title: '알림 작업', body: fake({ work: [{ write: { 'a.txt': '1' } }] }) });
    await s.w.engine.drain();
    // 웹훅은 엔진 밖에서 따로 나간다. 정해진 시간만 기다리지 않고 도착(·기록)할 때까지 기다린다.
    await waitFor(() => got.length >= 1);
    assert.equal(got.length, 1);
    assert.match(got[0]!, /\[완료\].*알림 작업/s);
    assert.equal(got[0]!.includes('|---'), false, '표를 쓰지 않는다');

    fail = true;
    await s.call('POST', '/api/tasks', { project: 'demo', title: '실패할 알림', body: fake({ work: [{ write: { 'b.txt': '1' } }] }) });
    await s.w.engine.drain();
    const events = async () => (await s.call('GET', '/api/events?limit=50')).json as any[];
    // 첫 웹훅은 서버가 받은 뒤(got.push) 응답을 받아야 notify.sent가 기록된다 — 둘 다 기록될 때까지 기다린다.
    await waitFor(async () => { const ev = await events(); return ev.some((e: any) => e.type === 'notify.failed') && ev.some((e: any) => e.type === 'notify.sent'); });
    const ev = await events();
    assert.ok(ev.some((e: any) => e.type === 'notify.sent'));
    const failed = ev.find((e: any) => e.type === 'notify.failed');
    assert.match(failed.message, /HTTP 500/);
  } finally {
    await s.close();
    hook.close();
  }
});

test('접근 토큰 파일: 데이터 홈의 access-token 한 줄을 읽는다. 없거나 비었으면 null', () => {
  const w = world();
  try {
    assert.equal(fileToken(w.db.home), null);
    writeFileSync(join(w.db.home, 'access-token'), '  \n');
    assert.equal(fileToken(w.db.home), null);
    writeFileSync(join(w.db.home, 'access-token'), 'tok-file-123\n');
    assert.equal(fileToken(w.db.home), 'tok-file-123');
  } finally {
    w.cleanup();
  }
});
