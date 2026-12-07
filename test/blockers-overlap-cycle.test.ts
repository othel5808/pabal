// 버그 t_hd94xwvv: "서 있는 것" 계산이 겹침 판정의 ready 콜백을 건너 끝없이 되돌던 것(2026-12-07 운영).
// 자료: 먼저 만든 작업 F(영역 src/** · 앞 작업 = 묶음 부모 P) · 완료된 묶음 부모 P · P의 조각 K(F와 영역이 겹침 · F보다 나중에 만들어짐).
// 고치기 전: rootBlocker(K)가 walk → queuedLeaf → overlapWait → ready(F) → depsClear(F) → K를 다시 walk … 로 스택 오류.
// 임시 홈에서만 돈다. 엔진은 돌리지 않고, 엔진이 쓰는 차례 판정(orderState + overlapWait)을 같은 자료에 직접 부른다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, fake, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { createTask, listTasks, taskDetail } from '../src/core/tasks.ts';
import { orderState } from '../src/core/order.ts';
import { overlapContext, overlapWait } from '../src/core/overlap.ts';
import { blockerContext, blockerListCell, rootBlocker, stalledGroups } from '../src/core/blockers.ts';
import { createApp } from '../src/server/server.ts';
import { blockerView } from '../web/src/blocker.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function cli(home: string, args: string[]) {
  const base: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete base.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env: base });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}

const set = (w: World, id: string, cols: Row) => w.db.run(`UPDATE tasks SET ${Object.keys(cols).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(cols), id);
const task = (w: World, title: string, extra: Row = {}) => createTask(w.db, { project: 'demo', title, body: fake({ work: [{ write: { [`${title}.txt`]: '1' } }] }), ...extra }, 'test').task;
const engineOn = (w: World) => w.db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('engine_lock', ?)", JSON.stringify({ pid: process.pid, heartbeat: Date.now(), started_at: Date.now(), active: [], version: 'test' }));
/** 엔진의 겹침 판정(engine.overlapWait)이 쓰는 것과 같은 ready: orderState로 앞 작업에 막히지 않았는가. */
const engineReady = (w: World) => (id: string) => {
  const st = orderState(w.db, id);
  return !st.blocked && !st.cancelled.length;
};

/** 묶음 부모 P(완료 · 나눠서 조각을 이어 올림)를 만든다. 조각은 뒤에 따로 만든다. */
function parent(w: World, title: string) {
  const p = task(w, title);
  assert.ok(p.then_briefs?.auto, '나누기가 자동으로 걸린다');
  set(w, p.id, { status: 'done', chain_state: 'spawned' });
  return p;
}
const piece = (w: World, p: Row, title: string, seq: number, touches = 'src/a/**') => {
  const k = task(w, title, { touches });
  set(w, k.id, { chain_parent: p.id, chain_seq: seq });
  return k;
};

test('① 운영 자료 그대로(F · P · K): K의 까닭이 끝나고, 엔진의 차례 판정과 같다', () => {
  const w = world({ split: 'auto' });
  try {
    engineOn(w);
    const p = parent(w, 'P');
    const f = task(w, 'F', { after: p.id, touches: 'src/**' }); // 먼저 만들어짐
    const k = piece(w, p, 'K', 1); // F보다 나중 · 영역이 F와 겹침 · 앞 작업 없음
    const bk = rootBlocker(w.db, k.id)!;
    // F는 K가 끝나야 풀리므로 K가 F를 기다릴 까닭이 없다 — 대기열 차례.
    assert.equal(bk.kind, 'queued');
    assert.equal(bk.task_id, k.id);
    // 엔진 판정과 같다: 엔진도 K를 겹침으로 세우지 않는다(F는 앞 작업에 막혀 있음).
    assert.equal(engineReady(w)(f.id), false);
    assert.equal(overlapWait(overlapContext(w.db), k.id, engineReady(w)).wait, null);
    // F의 까닭: P의 조각 K까지 내려간다.
    const bf = rootBlocker(w.db, f.id)!;
    assert.equal(bf.task_id, k.id);
    assert.deepEqual(bf.path, [f.id, p.id, k.id]);
    // 상태 읽기 전부가 나온다.
    assert.ok(stalledGroups(w.db).some((g) => g.tasks.includes(k.id) && g.tasks.includes(f.id)));
    const rows = listTasks(w.db, {});
    assert.equal(rows.find((r) => r.id === k.id)!.blocker.kind, 'queued');
    assert.equal(taskDetail(w.db, f.id).blocker.task_id, k.id);
  } finally { w.cleanup(); }
});

test('② 조각이 둘 이상: 모든 조각의 까닭이 끝나고 엔진 판정과 같다', () => {
  const w = world({ split: 'auto' });
  try {
    engineOn(w);
    const p = parent(w, 'P');
    const f = task(w, 'F', { after: p.id, touches: 'src/**' });
    const k1 = piece(w, p, 'K1', 1, 'src/a/**');
    const k2 = piece(w, p, 'K2', 2, 'src/b/**');
    const k3 = piece(w, p, 'K3', 3, 'lib/**'); // 겹치지 않는 조각
    const ctx = overlapContext(w.db);
    for (const k of [k1, k2, k3]) {
      const b = rootBlocker(w.db, k.id)!;
      assert.notEqual(b.kind, 'cycle');
      // 엔진이 보는 겹침 대기와 같다(겹침이면 상대도 같다).
      const ew = overlapWait(ctx, k.id, engineReady(w)).wait;
      assert.equal(b.kind === 'overlap', ew !== null, `${k.title}: 엔진 판정과 같아야 함`);
      if (ew) assert.equal(b.overlap?.with, ew.with);
    }
    // K2는 먼저 만든 K1(시작 전 · 앞 작업 없음)과 영역이 겹치지 않는다(src/a vs src/b) — 대기열 차례.
    assert.equal(rootBlocker(w.db, k2.id)!.kind, 'queued');
    const bf = rootBlocker(w.db, f.id)!;
    assert.deepEqual(bf.path.slice(0, 2), [f.id, p.id]);
    assert.ok(stalledGroups(w.db).length > 0);
  } finally { w.cleanup(); }
});

test('③ F가 묶음 둘을 앞 작업으로 건 경우: 두 묶음의 조각 모두 까닭이 끝난다', () => {
  const w = world({ split: 'auto' });
  try {
    engineOn(w);
    const p1 = parent(w, 'P1');
    const p2 = parent(w, 'P2');
    const f = task(w, 'F', { after: `${p1.id},${p2.id}`, touches: 'src/**' });
    assert.equal(w.db.all('SELECT * FROM task_deps WHERE task_id = ?', f.id).length, 2, 'F는 앞 작업 둘');
    const a = piece(w, p1, 'A', 1, 'src/a/**');
    const b = piece(w, p2, 'B', 1, 'src/a/x.ts'); // A와도 겹친다
    const ctx = overlapContext(w.db);
    for (const k of [a, b]) {
      const r = rootBlocker(w.db, k.id)!;
      const ew = overlapWait(ctx, k.id, engineReady(w)).wait;
      assert.equal(r.kind === 'overlap', ew !== null, `${k.title}: 엔진 판정과 같아야 함`);
      if (ew) assert.equal(r.overlap?.with, ew.with);
    }
    // B는 먼저 만든 A(시작 전 · 앞 작업 없음 · 겹침)를 기다린다. F는 기다리지 않는다(앞 작업에 막힘).
    assert.equal(rootBlocker(w.db, a.id)!.kind, 'queued');
    assert.equal(rootBlocker(w.db, b.id)!.overlap?.with, a.id);
    assert.ok(rootBlocker(w.db, f.id));
  } finally { w.cleanup(); }
});

test('④ 까닭 계산이 오류로 떨어져도 그 작업만 "까닭을 찾지 못함(오류)" — 나머지는 나오고 사건은 한 번만', () => {
  const w = world({ split: 'auto' });
  try {
    engineOn(w);
    const x = task(w, 'X', { touches: 'src/**' });
    const y = task(w, 'Y'); // 영역 없음 — 겹침 판정을 타지 않는다
    const boom = () => {
      const ctx = blockerContext(w.db);
      ctx.overlap.lane = () => { throw new Error('일부러 낸 오류'); };
      return ctx;
    };
    for (let i = 0; i < 3; i++) {
      const groups = stalledGroups(w.db, boom());
      const gx = groups.find((g) => g.tasks.includes(x.id))!;
      assert.equal(gx.blocker.kind, 'error');
      assert.match(gx.blocker.text, /까닭을 찾지 못함\(오류\)/);
      assert.equal(groups.find((g) => g.tasks.includes(y.id))!.blocker.kind, 'queued');
    }
    const evs = w.db.all("SELECT * FROM events WHERE type = 'task.blocker_error' AND task_id = ?", x.id);
    assert.equal(evs.length, 1, '같은 오류는 사건 한 번');
    assert.match(evs[0].message, /일부러 낸 오류/);
    // 웹 목록 줄에도 보인다.
    const v = blockerView({ status: 'queued', blocker: stalledGroups(w.db, boom()).find((g) => g.tasks.includes(x.id))!.blocker });
    assert.ok(v && /오류/.test(v.text));
    // iris task list 일반 표의 사유 칸에도 보인다 — 오류가 아닌 행은 원래 사유 그대로(null이면 원래 칸).
    const rows = listTasks(w.db, {}).map((r) => (r.id === x.id ? { ...r, blocker: rootBlocker(w.db, x.id, boom()) } : r));
    assert.match(blockerListCell(rows.find((r) => r.id === x.id)!)!, /까닭을 찾지 못함\(오류\) — Error: 일부러 낸 오류/);
    assert.equal(blockerListCell(rows.find((r) => r.id === y.id)!), null);
    assert.equal(blockerListCell({ status: 'done', blocker: null }), null);
  } finally { w.cleanup(); }
});

test('⑤ 운영 자료에서 iris status · iris task list · 상태 API가 정상으로 나온다', async () => {
  const w = world({ split: 'auto' });
  try {
    engineOn(w);
    const p = parent(w, 'P');
    const f = task(w, 'F', { after: p.id, touches: 'src/**' });
    const k = piece(w, p, 'K', 1);
    const st = cli(w.db.home, ['status']);
    assert.equal(st.code, 0, st.out);
    assert.doesNotMatch(st.out, /Maximum call stack|RangeError/);
    assert.match(st.out, /서 있는 것/);
    const ls = cli(w.db.home, ['task', 'list']);
    assert.equal(ls.code, 0, ls.out);
    const show = cli(w.db.home, ['task', 'show', f.id]);
    assert.equal(show.code, 0, show.out);
    assert.match(show.out, new RegExp(k.id));
    const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
    try {
      const { port } = await app.listen();
      const res = await fetch(`http://127.0.0.1:${port}/api/tasks?open=1`);
      assert.equal(res.status, 200);
      const rows = (await res.json()) as Row[];
      assert.equal(rows.find((r) => r.id === k.id)!.blocker.kind, 'queued');
      assert.equal(((await (await fetch(`http://127.0.0.1:${port}/api/tasks/${f.id}`)).json()) as Row).blocker.task_id, k.id);
    } finally { await app.close(); }
  } finally { w.cleanup(); }
});
