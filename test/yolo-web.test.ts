// yolo 4/4(작업 t_ve6wj0rg): 웹 — 서버 API(GET · POST /api/yolo, /api/state의 yolo, 확인함 목록의 yolo 거름 · 필드)와
// 화면 로직(web/src/yolo.ts — 위쪽 표시를 띄울지 · 남은 시간 글 · yolo 배지 · 확인함 목록 주소 · 켜기 확인 글 · 분 입력 검사).
// 임시 홈 · 임의 포트에서만 돈다. 시계는 넣어 부른다(기다리지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { world, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { createTask, resolveInbox } from '../src/core/tasks.ts';
import { setYolo, yoloState } from '../src/core/yolo.ts';
import { createApp } from '../src/server/server.ts';
import { inboxPath, isYoloResolved, parseYoloMin, yoloActive, yoloConfirmText, yoloRemainingText } from '../web/src/yolo.ts';

async function withApp(w: World, fn: (call: (method: string, path: string, body?: unknown) => Promise<{ status: number; json: any }>) => Promise<void>): Promise<void> {
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: await r.json() };
  };
  try { await fn(call); } finally { await app.close(); }
}
const yoloEvents = (w: World): Row[] => w.db.all("SELECT * FROM events WHERE type LIKE 'yolo.%' ORDER BY id");

test('GET /api/yolo: 꺼짐이 기본이고, 켤 때 보일 풀리는 것 · 그대로인 것 · 감독 없는 프로젝트를 준다', async () => {
  const w = world();
  try {
    await withApp(w, async (call) => {
      const r = await call('GET', '/api/yolo');
      assert.equal(r.status, 200);
      assert.equal(r.json.on, false);
      assert.equal(r.json.since, null);
      assert.equal(r.json.until, null);
      assert.ok(r.json.unlocked.some((u: Row) => u.kind === 'plan_decision'), '예정 작업의 결정이 풀리는 것에');
      assert.ok(r.json.exempt.some((g: Row) => g.kinds.includes('email_send')), '밖으로 나가는 것은 그대로');
      assert.ok(r.json.supervisor_gaps.some((g: Row) => g.project === 'demo'), '감독 없는 demo 프로젝트');
      const s = await call('GET', '/api/state');
      assert.deepEqual(s.json.yolo, { on: false, since: null, until: null }, '상태에도 yolo');
    });
  } finally { w.cleanup(); }
});

test('POST /api/yolo: 웹 사용자로 켜고(min 포함) 끈다 — 사건이 남고 /api/state가 따라간다', async () => {
  const w = world();
  try {
    await withApp(w, async (call) => {
      const on = await call('POST', '/api/yolo', { on: true, min: 30 });
      assert.equal(on.status, 200, JSON.stringify(on.json));
      assert.equal(on.json.on, true);
      assert.ok(on.json.until, '30분 뒤 꺼질 시각');
      const left = Date.parse(on.json.until) - Date.parse(on.json.since);
      assert.equal(left, 30 * 60_000);
      assert.ok(Array.isArray(on.json.unlocked) && Array.isArray(on.json.exempt) && Array.isArray(on.json.supervisor_gaps));
      const s = await call('GET', '/api/state');
      assert.equal(s.json.yolo.on, true);
      const evs = yoloEvents(w);
      assert.equal(evs.length, 1);
      assert.equal(evs[0]!.type, 'yolo.on');
      assert.equal(evs[0]!.actor, 'user:web', '처리자는 서버의 사용자 이름표');

      const forever = await call('POST', '/api/yolo', { on: true, min: null });
      assert.equal(forever.json.on, true);
      assert.equal(forever.json.until, null, 'min이 없으면 끌 때까지');

      const off = await call('POST', '/api/yolo', { on: false });
      assert.equal(off.status, 200);
      assert.equal(off.json.on, false);
      assert.equal(yoloState(w.db).on, false);
      assert.deepEqual(yoloEvents(w).map((e) => e.type), ['yolo.on', 'yolo.on', 'yolo.off']);
    });
  } finally { w.cleanup(); }
});

test('POST /api/yolo: 잘못된 min · on은 거절하고 켜지지 않는다', async () => {
  const w = world();
  try {
    await withApp(w, async (call) => {
      for (const body of [{ on: true, min: 0 }, { on: true, min: -5 }, { on: true, min: 1.5 }, { on: true, min: '10' }, { on: 'yes' }, {}]) {
        const r = await call('POST', '/api/yolo', body);
        assert.equal(r.status, 400, `${JSON.stringify(body)} → ${r.status}`);
        assert.equal(r.json.error?.code, 'bad_value', JSON.stringify(r.json));
      }
      assert.equal(yoloState(w.db).on, false);
      assert.equal(yoloEvents(w).length, 0);
    });
  } finally { w.cleanup(); }
});

test('확인함 목록: yolo로 처리된 것에 resolved_yolo · "(yolo)" 이름표가 붙고 yolo=1로 그것만 거른다', async () => {
  const w = world();
  try {
    const plan = () => {
      const { task } = createTask(w.db, { project: 'demo', title: `p-${Math.random()}`, planned: true, needs_decision: '무엇으로 할까?' }, 'user:cli');
      return w.db.get("SELECT id FROM inbox WHERE task_id = ? AND kind = 'plan_decision' AND status = 'pending'", task.id)!.id as string;
    };
    const byUser = plan();
    resolveInbox(w.db, byUser, 'answer', '사용자가 정함', 'user:web');
    setYolo(w.db, { on: true, actor: 'user:cli' });
    const byYolo = plan();
    resolveInbox(w.db, byYolo, 'answer', '에이전트가 정함', 'ext-agent:cli');
    await withApp(w, async (call) => {
      const all = (await call('GET', '/api/inbox?status=all')).json as Row[];
      const y = all.find((i) => i.id === byYolo)!;
      const u = all.find((i) => i.id === byUser)!;
      assert.equal(y.resolved_yolo, true);
      assert.equal(y.resolver_label, '에이전트(yolo)');
      assert.equal(u.resolved_yolo, false);
      const only = (await call('GET', '/api/inbox?status=all&yolo=1')).json as Row[];
      assert.deepEqual(only.map((i) => i.id), [byYolo]);
      const recent = (await call('GET', '/api/inbox?status=recent&yolo=1')).json as Row[];
      assert.deepEqual(recent.map((i) => i.id), [byYolo]);
    });
  } finally { w.cleanup(); }
});

// ── 화면 로직(web/src/yolo.ts) ──

test('yoloActive: 켜져 있고 꺼질 시각 전이면 위쪽 표시를 띄운다', () => {
  const now = Date.parse('2026-12-05T10:00:00Z');
  assert.equal(yoloActive(undefined, now), false);
  assert.equal(yoloActive({ on: false, since: null, until: null }, now), false);
  assert.equal(yoloActive({ on: true, since: '2026-12-05T09:00:00Z', until: null }, now), true);
  assert.equal(yoloActive({ on: true, since: '2026-12-05T09:00:00Z', until: '2026-12-05T10:30:00Z' }, now), true);
  // 서버가 아직 켜짐으로 줬어도 꺼질 시각이 지났으면 띄우지 않는다(다음 상태 읽기에서 꺼짐으로 온다).
  assert.equal(yoloActive({ on: true, since: '2026-12-05T09:00:00Z', until: '2026-12-05T10:00:00Z' }, now), false);
});

test('yoloRemainingText: 끌 때까지 · 남은 분 · 시간', () => {
  const now = Date.parse('2026-12-05T10:00:00Z');
  assert.equal(yoloRemainingText(null, now), '끌 때까지');
  assert.equal(yoloRemainingText('2026-12-05T10:30:00Z', now), '30분 남음');
  assert.equal(yoloRemainingText('2026-12-05T10:00:20Z', now), '1분 남음', '1분이 안 되면 1분으로 올린다');
  assert.equal(yoloRemainingText('2026-12-05T11:00:00Z', now), '1시간 남음');
  assert.equal(yoloRemainingText('2026-12-05T12:05:00Z', now), '2시간 5분 남음');
  assert.equal(yoloRemainingText('2026-12-05T09:59:00Z', now), '곧 꺼짐');
});

test('isYoloResolved: yolo로 처리된 요청에만 배지', () => {
  assert.equal(isYoloResolved({ status: 'resolved', resolved_yolo: true }), true);
  assert.equal(isYoloResolved({ status: 'resolved', resolved_yolo: 1 }), true);
  assert.equal(isYoloResolved({ status: 'resolved', resolved_yolo: false }), false);
  assert.equal(isYoloResolved({ status: 'resolved' }), false);
  assert.equal(isYoloResolved({ status: 'pending', resolved_yolo: true }), false);
});

test('inboxPath: 보기별 확인함 목록 주소 — yolo 보기는 처리된 것 중 yolo로 처리된 것만', () => {
  assert.equal(inboxPath('pending'), '/api/inbox?status=pending');
  assert.equal(inboxPath('resolved'), '/api/inbox?status=resolved');
  assert.equal(inboxPath('all'), '/api/inbox?status=all');
  assert.equal(inboxPath('yolo'), '/api/inbox?status=resolved&yolo=1');
});

test('parseYoloMin: 비우면 끌 때까지, 양의 정수만', () => {
  assert.deepEqual(parseYoloMin(null), { min: null });
  assert.deepEqual(parseYoloMin(45), { min: 45 });
  for (const bad of [0, -3, 2.5, Number.NaN]) assert.ok('error' in parseYoloMin(bad), String(bad));
});

test('yoloConfirmText: 켜기 확인 글에 풀리는 것 · 그대로인 것 · 감독 없는 프로젝트 · 언제까지', () => {
  const info = {
    on: false, since: null, until: null,
    unlocked: [{ kind: 'plan_decision', reason: '예정 작업의 결정' }],
    exempt: [{ label: '밖으로 나가는 것', kinds: ['email_send'] }, { label: '대화에서 나온 요청', kinds: ['user_question'] }],
    supervisor_gaps: [{ project_id: 'p1', project: 'demo', reason: 'no_supervisor', label: '감독 프로필이 없음' }],
  };
  const t = yoloConfirmText(info, 30);
  assert.match(t, /30분 뒤 스스로 꺼집니다/);
  assert.match(t, /예정 작업의 결정/);
  assert.match(t, /밖으로 나가는 것/);
  assert.match(t, /대화에서 나온 요청/);
  assert.match(t, /demo\(감독 프로필이 없음\)/);
  const forever = yoloConfirmText({ ...info, supervisor_gaps: [] }, null);
  assert.match(forever, /끌 때까지/);
  assert.doesNotMatch(forever, /감독이 처리하지 못하는/);
});
