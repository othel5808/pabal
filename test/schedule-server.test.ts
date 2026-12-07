// 예약 운영 3/4 API: POST /api/schedules/:id/run, PATCH /api/schedules/:id(enabled · 고치기 칸), POST /api/schedules의 once · at.
// 새 쓰기 길도 기존 쓰기 길과 같은 검사(접근 토큰 · 다른 사이트 Origin 거절)를 지난다.
// 실제 서버를 127.0.0.1 임의 포트에 접근 토큰을 켠 채 띄운다. 시계는 넣어 준 값으로만(기다리지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { world, type World } from './helpers.ts';
import { createApp } from '../src/server/server.ts';
import { addSchedule, setScheduleEnabled } from '../src/core/schedules.ts';

const TOKEN = 'made-up-access-token';
const T0 = new Date(2026, 11, 7, 10, 0, 0).getTime();

async function withApp() {
  const w: World = world();
  const app = createApp(w.db, { port: 0, token: TOKEN, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const raw = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() as any };
  };
  const web = (method: string, path: string, body?: unknown) => raw(method, path, body ?? (method === 'GET' || method === 'DELETE' ? undefined : {}), { authorization: `Bearer ${TOKEN}`, origin: base });
  return { w, base, raw, web, close: async () => (await app.close(), w.cleanup()) };
}
const row = (w: World, id: string) => w.db.get('SELECT * FROM schedules WHERE id = ?', id)!;
const taskCount = (w: World, id: string) => Number(w.db.get('SELECT COUNT(*) AS n FROM tasks WHERE schedule_id = ?', id)!.n);

test('POST /api/schedules/:id/run: 작업 하나를 지금 만들고 다음 시각은 그대로, 꺼진 예약도 된다', async () => {
  const s = await withApp();
  try {
    const sc = addSchedule(s.w.db, { name: '점검', project: 'demo', title: '점검하기', cron: '@every 1h' }, 't', T0);
    const r = await s.web('POST', `/api/schedules/${sc.id}/run`);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.task.schedule_id, sc.id);
    assert.equal(r.json.duplicate, false);
    assert.equal(row(s.w, sc.id).next_run_at, sc.next_run_at);
    setScheduleEnabled(s.w.db, sc.id, false, 't', T0);
    const r2 = await s.web('POST', `/api/schedules/${encodeURIComponent('점검')}/run`);
    assert.equal(r2.status, 200, r2.text);
    assert.equal(taskCount(s.w, sc.id), 2);
    assert.equal(row(s.w, sc.id).enabled, 0);
    assert.equal((await s.web('POST', '/api/schedules/sch_none/run')).status, 404);
  } finally {
    await s.close();
  }
});

test('PATCH /api/schedules/:id: {enabled}만이면 지금처럼, 고치기 칸은 updateSchedule, 둘 다면 고치고 나서 켜고 끈다', async () => {
  const s = await withApp();
  try {
    const sc = addSchedule(s.w.db, { name: '점검', project: 'demo', title: '점검하기', body: '본문', cron: '@every 1h' }, 't', T0);
    let r = await s.web('PATCH', `/api/schedules/${sc.id}`, { enabled: false });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true);
    assert.equal(row(s.w, sc.id).enabled, 0);
    assert.equal(row(s.w, sc.id).title, '점검하기');

    r = await s.web('PATCH', `/api/schedules/${sc.id}`, { title: '새 제목' });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.schedule.title, '새 제목');
    assert.equal(row(s.w, sc.id).body, '본문', '안 준 칸은 그대로');
    assert.equal(row(s.w, sc.id).enabled, 0, 'enabled를 안 주면 켜고 끄지 않는다');

    r = await s.web('PATCH', `/api/schedules/${sc.id}`, { cron: '0 3 * * *', enabled: true });
    assert.equal(r.status, 200, r.text);
    const after = row(s.w, sc.id);
    assert.equal(after.cron, '0 3 * * *');
    assert.equal(after.enabled, 1);
    assert.equal(new Date(after.next_run_at).getHours(), 3, '새 주기로 켰다(고친 뒤 켜기)');

    r = await s.web('PATCH', `/api/schedules/${sc.id}`, { cron: 'nope', enabled: false });
    assert.equal(r.status, 400, r.text);
    assert.equal(row(s.w, sc.id).enabled, 1, '고치기가 검사에 걸리면 켜고 끄기도 하지 않는다');
    r = await s.web('PATCH', `/api/schedules/${sc.id}`, { title: 3 });
    assert.equal(r.status, 400, r.text);
  } finally {
    await s.close();
  }
});

test('POST /api/schedules: once · at(밀리초 또는 글)을 받는다', async () => {
  const s = await withApp();
  try {
    let r = await s.web('POST', '/api/schedules', { name: '한번', project: 'demo', title: '한 번', cron: '@every 1h', once: true });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.once, 1);
    const at = Date.now() + 86_400_000;
    r = await s.web('POST', '/api/schedules', { name: '때', project: 'demo', title: '때', at });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.run_at, at);
    assert.equal(r.json.next_run_at, at);
    r = await s.web('POST', '/api/schedules', { name: '글', project: 'demo', title: '글', at: '내일 09:30' });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([new Date(r.json.run_at).getHours(), new Date(r.json.run_at).getMinutes()], [9, 30]);
    r = await s.web('POST', '/api/schedules', { name: '나쁨', project: 'demo', title: '나쁨', at: '언젠가' });
    assert.equal(r.status, 400, r.text);
    assert.equal(r.json.error.code, 'bad_at');
  } finally {
    await s.close();
  }
});

test('새 쓰기 길도 접근 토큰이 없으면 401, 다른 사이트 Origin이면 403 — 아무것도 바뀌지 않는다', async () => {
  const s = await withApp();
  try {
    const sc = addSchedule(s.w.db, { name: '점검', project: 'demo', title: '점검하기', cron: '@every 1h' }, 't', T0);
    const evil = { authorization: `Bearer ${TOKEN}`, origin: 'http://evil.example' };
    for (const [method, path, body] of [['POST', `/api/schedules/${sc.id}/run`, {}], ['PATCH', `/api/schedules/${sc.id}`, { title: '바꿈' }], ['PATCH', `/api/schedules/${sc.id}`, { enabled: false }]] as const) {
      assert.equal((await s.raw(method, path, body)).status, 401, `${method} ${path} 토큰 없음`);
      assert.equal((await s.raw(method, path, body, { authorization: 'Bearer wrong' })).status, 401, `${method} ${path} 틀린 토큰`);
      assert.equal((await s.raw(method, path, body, evil)).status, 403, `${method} ${path} 다른 사이트`);
    }
    assert.equal(taskCount(s.w, sc.id), 0);
    assert.equal(row(s.w, sc.id).title, '점검하기');
    assert.equal(row(s.w, sc.id).enabled, 1);
  } finally {
    await s.close();
  }
});
