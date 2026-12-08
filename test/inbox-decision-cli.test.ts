// 결정 요청의 짜임을 명령(task add · task edit · inbox show · inbox resolve --pick)과 API(작업 추가 · 고치기 · resolve의 pick)로 주고 받는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, type World } from './helpers.ts';
import { AGENT_ENV_MARKERS } from '../src/core/decisions.ts';
import { listInbox, DECISION_PICKS_HINT } from '../src/core/tasks.ts';
import { createApp } from '../src/server/server.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');

function cli(w: World, args: string[]) {
  const e: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1', IRIS_ACTOR: undefined, IRIS_TEST_AGENT_ENV: undefined };
  for (const k of AGENT_ENV_MARKERS) e[k] = undefined;
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  return spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', w.db.home], { encoding: 'utf8', env: e as NodeJS.ProcessEnv });
}
function ok(r: ReturnType<typeof cli>): string {
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test('CLI: 짜임을 준 task add → inbox show에 문제 · 확인할 것 · 기준 · 선택지 · 추천 → resolve --pick으로 답함', () => {
  const w = world();
  try {
    const added = ok(cli(w, ['task', 'add', '--project', 'demo', '설정 고치기', '--planned', '--needs-decision', '어느 안으로 할까?',
      '--why', '두 안이 같은 파일을 다르게 고친다', '--to-check', '두 안의 시험 결과', '--criteria', '되돌리기 쉬운 쪽',
      '--option', 'A안::설정 파일만 고친다', '--option', 'B안::코드와 설정을 같이 고친다', '--option', '미룸::이번에는 고치지 않는다',
      '--recommend', '1', '--recommend-why', '되돌리기 가장 쉽다', '--as', 'user']));
    assert.ok(!added.includes(DECISION_PICKS_HINT), added);
    const item = listInbox(w.db).find((i) => i.kind === 'plan_decision')!;
    assert.equal(item.decision.picks.length, 3);
    const shown = ok(cli(w, ['inbox', 'show', item.id]));
    for (const s of ['두 안이 같은 파일을 다르게 고친다', '두 안의 시험 결과', '되돌리기 쉬운 쪽', '1) A안 — 설정 파일만 고친다', '2) B안 — 코드와 설정을 같이 고친다', '3) 미룸', '추천', '되돌리기 가장 쉽다', '--pick']) assert.ok(shown.includes(s), `${s}\n${shown}`);
    // 물음은 짜임 안에 한 번만 보인다(작업 상태 사유 "결정 필요: <물음>" 줄은 작업 쪽 글이라 따로 — 웹은 2단계가 줄인다).
    const own = shown.split('\n').filter((l) => !l.includes('결정 필요:')).join('\n');
    assert.equal(own.split('어느 안으로 할까?').length - 1, 1, shown);
    assert.ok(!own.includes('아래 물음에 답해 결정해 주세요'), shown);
    const res = ok(cli(w, ['inbox', 'resolve', item.id, 'answer', '--pick', '1', '--as', 'user']));
    assert.match(res, /처리했습니다/);
    const done = listInbox(w.db, { status: 'all' }).find((i) => i.id === item.id)!;
    assert.equal(done.resolved_note, 'A안 — 설정 파일만 고친다');
  } finally {
    w.cleanup();
  }
});

test('CLI: 물음만 준 task add · task edit는 막지 않고 권하는 한 줄을 낸다. 잘못된 --option은 거절', () => {
  const w = world();
  try {
    const out1 = ok(cli(w, ['task', 'add', '--project', 'demo', '물음만', '--planned', '--needs-decision', 'A안 vs B안?', '--as', 'user']));
    assert.ok(out1.includes(DECISION_PICKS_HINT), out1);
    assert.equal(listInbox(w.db).filter((i) => i.kind === 'plan_decision').length, 1);
    ok(cli(w, ['task', 'add', '--project', 'demo', '나중에', '--planned', '--as', 'user']));
    const t = w.db.get("SELECT id FROM tasks WHERE title = '나중에'")!;
    const out2 = ok(cli(w, ['task', 'edit', t.id, '--needs-decision', '어느 쪽?', '--as', 'user']));
    assert.ok(out2.includes(DECISION_PICKS_HINT), out2);
    const bad = cli(w, ['task', 'add', '--project', 'demo', '틀린 꼴', '--planned', '--needs-decision', '어느 쪽?', '--option', 'A안', '--option', 'B안::y', '--as', 'user']);
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /<이름>::<고르면>/);
    assert.equal(w.db.get("SELECT id FROM tasks WHERE title = '틀린 꼴'"), undefined);
  } finally {
    w.cleanup();
  }
});

test('API: 작업 추가 · 고치기가 decision을 받고, resolve 본문의 pick으로 답한다', async () => {
  const w = world();
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  try {
    const { port } = await app.listen();
    const call = (method: string, p: string, b?: unknown) => fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) }).then(async (r) => ({ status: r.status, json: (await r.json()) as any }));
    const decision = { why: '문제', picks: [{ label: 'A안', effect: 'a' }, { label: 'B안', effect: 'b' }], recommend: 2, recommend_why: '까닭' };
    const made = await call('POST', '/api/tasks', { project: 'demo', title: 'API 결정', planned: true, needs_decision: '어느 안?', decision });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    const list = await call('GET', '/api/inbox');
    const item = list.json.find((i: any) => i.id === made.json.inbox_id);
    assert.deepEqual(item.decision.picks.map((p: any) => [p.n, p.label, p.recommended]), [[1, 'A안', false], [2, 'B안', true]]);
    const badPick = await call('POST', `/api/inbox/${item.id}/resolve`, { choice: 'answer', pick: 5 });
    assert.equal(badPick.status, 400);
    const r = await call('POST', `/api/inbox/${item.id}/resolve`, { choice: 'answer', pick: 2, note: '덧붙임' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.resolved_note, 'B안 — b\n덧붙임');

    const plain = await call('POST', '/api/tasks', { project: 'demo', title: 'API 나중', planned: true });
    const bad = await call('PATCH', `/api/tasks/${plain.json.task.id}`, { needs_decision: '어느 쪽?', decision: { picks: [{ label: 'A', effect: 'x' }], recommend: 1 } });
    assert.equal(bad.status, 400);
    const patched = await call('PATCH', `/api/tasks/${plain.json.task.id}`, { needs_decision: '어느 쪽?', decision });
    assert.equal(patched.status, 200, JSON.stringify(patched.json));
    const again = (await call('GET', '/api/inbox')).json.find((i: any) => i.id === patched.json.inbox_id);
    assert.equal(again.decision.recommend_why, '까닭');
  } finally {
    await app.close();
    w.cleanup();
  }
});
