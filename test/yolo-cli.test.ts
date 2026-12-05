// yolo 3/4(작업 t_c0kvdvvr): iris yolo on [--min N] | off | status, status · doctor · inbox 머리 표시, inbox --yolo 거름,
// 켜짐 · 꺼짐 · 시간이 다 돼 꺼짐 사건과 알림(macOS · Discord · 프로젝트 웹훅). 시계는 넣어 부른다(기다리지 않는다).
// 임시 홈에서만 돈다. 밖으로 접속하지 않는다(Discord는 가짜 전송 계층, 웹훅은 fetch를 가로챈다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addInbox, createTask } from '../src/core/tasks.ts';
import { getSettings, updateSettings } from '../src/core/settings.ts';
import { checkYoloExpiry, setYolo, yoloState } from '../src/core/yolo.ts';
import { YOLO_EXEMPT } from '../src/core/inbox-owner.ts';
import { noticeFor, osNotifyOnce, type Notice } from '../src/core/osnotify.ts';
import { lastEventId } from '../src/core/events.ts';
import { Engine } from '../src/engine/engine.ts';
import { createApp } from '../src/server/server.ts';
import { updateProject } from '../src/core/config.ts';
import { DiscordBridge, setDiscordConfig, type DiscordTransport } from '../src/gateway/discord.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function cli(home: string, args: string[], env: Record<string, string> = {}) {
  // IRIS_ACTOR는 지운다(빈 값은 noteActor가 거절한다) — 이 시험을 도는 셸의 값에 기대지 않게.
  const base: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete base.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env: { ...base, ...env } });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}
const m = 60_000;
const yoloEvents = (w: World): Row[] => w.db.all("SELECT * FROM events WHERE type LIKE 'yolo.%' ORDER BY id").map((e) => ({ ...e, data: JSON.parse(e.data) }));

test('iris yolo: 에이전트 이름표(--as agent · IRIS_ACTOR=agent · 에이전트 CLI 안)로는 켜기 · 끄기 거절, status는 된다', () => {
  const w = world();
  try {
    for (const [what, args, env] of [
      ['--as agent', ['--as', 'agent'], {}],
      ['IRIS_ACTOR=agent', [], { IRIS_ACTOR: 'agent' }],
      ['에이전트 CLI 안', [], { IRIS_TEST_AGENT_ENV: '1', CLAUDECODE: '1' }],
    ] as const) {
      const on = cli(w.db.home, ['yolo', 'on', ...args], env);
      assert.equal(on.code, 1, `${what}: 켜기 거절\n${on.out}`);
      assert.match(on.out, /사용자만 켜고 끕니다/, what);
      const off = cli(w.db.home, ['yolo', 'off', ...args], env);
      assert.equal(off.code, 1, `${what}: 끄기 거절\n${off.out}`);
      const st = cli(w.db.home, ['yolo', 'status', ...args], env);
      assert.equal(st.code, 0, `${what}: status는 누구나\n${st.out}`);
      assert.match(st.out, /꺼짐/);
    }
    const st = cli(w.db.home, ['yolo', 'status', '--json']);
    assert.equal(JSON.parse(st.stdout).on, false, '거절된 뒤에도 꺼짐');
  } finally { w.cleanup(); }
});

test('iris yolo on: 사용자로 켜면 풀리는 것 · 그대로인 것 · 감독 없는 프로젝트를 보이고, status가 켜짐 · 언제까지, off로 꺼진다', () => {
  const w = world();
  try {
    const on = cli(w.db.home, ['yolo', 'on', '--min', '30']);
    assert.equal(on.code, 0, on.out);
    assert.match(on.out, /YOLO 켜짐/);
    assert.match(on.out, /30분/);
    assert.match(on.out, /풀림/);
    assert.match(on.out, /예정 작업/);
    assert.match(on.out, /정할 일/);
    assert.match(on.out, /보호 경로/);
    assert.match(on.out, /그대로/);
    for (const k of YOLO_EXEMPT) assert.ok(on.out.includes(k), `그대로인 것에 ${k}`);
    assert.match(on.out, /demo/, '감독 없는 프로젝트');
    assert.match(on.out, /감독 프로필이 없음/);
    assert.ok(on.out.split('\n').filter(Boolean).length <= 6, `짧게\n${on.out}`);
    const st = cli(w.db.home, ['yolo', 'status']);
    assert.match(st.out, /YOLO 켜짐/);
    assert.match(st.out, /까지/);
    const js = JSON.parse(cli(w.db.home, ['yolo', 'status', '--json']).stdout);
    assert.equal(js.on, true);
    assert.ok(js.until);
    // 다시 켜면 시간을 새로 정한다(그렇게 했다고 보인다). --min 없이면 끌 때까지.
    const again = cli(w.db.home, ['yolo', 'on']);
    assert.equal(again.code, 0, again.out);
    assert.match(again.out, /새로 정함/);
    assert.match(again.out, /끌 때까지/);
    assert.equal(JSON.parse(cli(w.db.home, ['yolo', 'status', '--json']).stdout).until, null);
    const off = cli(w.db.home, ['yolo', 'off']);
    assert.equal(off.code, 0, off.out);
    assert.match(off.out, /꺼짐/);
    assert.equal(JSON.parse(cli(w.db.home, ['yolo', 'status', '--json']).stdout).on, false);
  } finally { w.cleanup(); }
});

test('iris yolo on --min: 양의 정수가 아니면 오류, 모르는 하위 명령도 오류', () => {
  const w = world();
  try {
    for (const v of ['0', '-3', '1.5', 'abc', '']) {
      const r = cli(w.db.home, ['yolo', 'on', '--min', v]);
      assert.equal(r.code, 1, `--min ${JSON.stringify(v)}\n${r.out}`);
      assert.match(r.out, /양의 정수/);
    }
    assert.equal(JSON.parse(cli(w.db.home, ['yolo', 'status', '--json']).stdout).on, false);
    assert.equal(cli(w.db.home, ['yolo', 'maybe']).code, 1);
  } finally { w.cleanup(); }
});

test('머리 표시: status · doctor · inbox — 켜져 있으면 맨 위 한 줄, 꺼져 있으면 지금 출력 그대로', () => {
  const w = world();
  try {
    const before = { status: cli(w.db.home, ['status']).out, inbox: cli(w.db.home, ['inbox']).out };
    const doctorBefore = cli(w.db.home, ['doctor']).out;
    for (const o of [before.status, before.inbox, doctorBefore]) assert.doesNotMatch(o, /YOLO/);
    cli(w.db.home, ['yolo', 'on', '--min', '45']);
    for (const cmd of ['status', 'doctor', 'inbox']) {
      const o = cli(w.db.home, [cmd]).out;
      const first = o.split('\n')[0]!;
      assert.match(first, /^YOLO 켜짐 — .+까지 · 끄기: iris yolo off$/, `${cmd} 첫 줄: ${first}`);
      assert.equal(o.split('\n').filter((l) => l.includes('YOLO')).length, 1, `${cmd}: 한 줄`);
    }
    // 머리 줄을 빼면 나머지는 그대로(status · inbox — doctor는 엔진 · 도구 상태가 바뀔 수 있어 머리만 본다).
    assert.equal(cli(w.db.home, ['status']).out.split('\n').slice(1).join('\n'), before.status);
    assert.equal(cli(w.db.home, ['inbox']).out.split('\n').slice(1).join('\n'), before.inbox);
    cli(w.db.home, ['yolo', 'on']);
    assert.match(cli(w.db.home, ['status']).out.split('\n')[0]!, /^YOLO 켜짐 — 끌 때까지 · 끄기: iris yolo off$/);
    // --json은 머리 줄 없이 JSON 그대로.
    assert.doesNotThrow(() => JSON.parse(cli(w.db.home, ['status', '--json']).stdout));
    cli(w.db.home, ['yolo', 'off']);
    assert.equal(cli(w.db.home, ['status']).out, before.status);
  } finally { w.cleanup(); }
});

test('iris inbox --yolo: yolo로 처리된 것만, 목록 줄에 (yolo) 표시', () => {
  const w = world();
  try {
    const mk = (title: string) => {
      const { task } = createTask(w.db, { project: 'demo', title: `t-${title}`, body: '본문' }, 'test');
      return addInbox(w.db, { kind: 'protected_paths', task_id: task.id, project_id: task.project_id, title, options: [{ id: 'ok', label: '확인', effect: '설명.' }] }, 'test')!;
    };
    const byUser = mk('사용자가 닫은 요청');
    const byYolo = mk('yolo로 닫은 요청');
    cli(w.db.home, ['inbox', 'resolve', byUser, 'ok']);
    cli(w.db.home, ['yolo', 'on']);
    const r = cli(w.db.home, ['inbox', 'resolve', byYolo, 'ok', '--as', 'agent']);
    assert.equal(r.code, 0, r.out);
    const all = cli(w.db.home, ['inbox', '--all']).out;
    assert.match(all, /에이전트\(yolo\)/, '처리됨 목록 줄에 yolo 표시');
    const only = cli(w.db.home, ['inbox', '--yolo']);
    assert.equal(only.code, 0, only.out);
    assert.ok(only.out.includes(byYolo), only.out);
    assert.ok(!only.out.includes(byUser), 'yolo로 처리되지 않은 것은 빠진다');
    const js = JSON.parse(cli(w.db.home, ['inbox', '--yolo', '--json']).stdout) as Row[];
    assert.deepEqual(js.map((i) => i.id), [byYolo]);
  } finally { w.cleanup(); }
});

test('사건: setYolo가 켜기 · 다시 켜기 · 끄기마다 yolo.on · yolo.off를 한 번씩 남긴다(꺼져 있을 때 끄면 남기지 않는다)', () => {
  const w = world();
  try {
    const t0 = Date.parse('2026-12-05T10:00:00Z');
    setYolo(w.db, { on: false, actor: 'user:cli', now: t0 });
    assert.equal(yoloEvents(w).length, 0, '꺼져 있을 때 끄기는 사건 없음');
    setYolo(w.db, { on: true, min: 30, actor: 'user:cli', now: t0 });
    setYolo(w.db, { on: true, actor: 'user:web', now: t0 + m });
    setYolo(w.db, { on: false, actor: 'user:cli', now: t0 + 2 * m });
    const evs = yoloEvents(w);
    assert.deepEqual(evs.map((e) => e.type), ['yolo.on', 'yolo.on', 'yolo.off']);
    assert.equal(evs[0].actor, 'user:cli');
    assert.equal(evs[0].data.until, new Date(t0 + 30 * m).toISOString());
    assert.equal(evs[0].data.renewed, false);
    assert.equal(evs[1].data.renewed, true, '이미 켜져 있을 때 다시 켜면 renewed');
    assert.equal(evs[1].data.until, null);
    // 거절된 켜기는 사건을 남기지 않는다.
    assert.throws(() => setYolo(w.db, { on: true, actor: 'ext-agent:cli', now: t0 }));
    assert.equal(yoloEvents(w).length, 3);
  } finally { w.cleanup(); }
});

test('만료: checkYoloExpiry는 until이 지난 것을 처음 본 때 한 번만 yolo.expired를 남기고 설정을 꺼짐으로 되돌린다', () => {
  const w = world();
  try {
    const t0 = Date.parse('2026-12-05T10:00:00Z');
    assert.equal(checkYoloExpiry(w.db, t0), null, '꺼져 있으면 아무것도 안 함');
    setYolo(w.db, { on: true, actor: 'user:cli', now: t0 });
    assert.equal(checkYoloExpiry(w.db, t0 + 999 * m), null, '끌 때까지 켠 것은 만료 없음');
    setYolo(w.db, { on: true, min: 10, actor: 'user:cli', now: t0 });
    assert.equal(checkYoloExpiry(w.db, t0 + 9 * m), null, '아직 안 지남');
    assert.equal(getSettings(w.db).yolo?.until, new Date(t0 + 10 * m).toISOString());
    const ev = checkYoloExpiry(w.db, t0 + 10 * m);
    assert.ok(ev, '지나면 사건');
    assert.equal(getSettings(w.db).yolo, null, '설정은 꺼짐(null)');
    assert.equal(checkYoloExpiry(w.db, t0 + 11 * m), null, '두 번 불러도 한 번');
    assert.equal(checkYoloExpiry(w.db, t0 + 60 * m), null);
    assert.deepEqual(yoloEvents(w).map((e) => e.type), ['yolo.on', 'yolo.on', 'yolo.expired']);
    assert.equal(yoloEvents(w)[2].data.until, new Date(t0 + 10 * m).toISOString());
    assert.equal(yoloState(w.db, t0 + 11 * m).on, false);
  } finally { w.cleanup(); }
});

test('만료: 지난 뒤 다시 켜거나 끄면 먼저 yolo.expired를 한 번 남긴다(만료 기록이 덮이지 않는다)', () => {
  const w = world();
  try {
    const t0 = Date.parse('2026-12-05T10:00:00Z');
    setYolo(w.db, { on: true, min: 5, actor: 'user:cli', now: t0 });
    setYolo(w.db, { on: true, min: 5, actor: 'user:cli', now: t0 + 6 * m });
    assert.deepEqual(yoloEvents(w).map((e) => [e.type, e.data.renewed ?? null]), [['yolo.on', false], ['yolo.expired', null], ['yolo.on', false]]);
    setYolo(w.db, { on: false, actor: 'user:cli', now: t0 + 20 * m });
    assert.deepEqual(yoloEvents(w).map((e) => e.type), ['yolo.on', 'yolo.expired', 'yolo.on', 'yolo.expired'], '지난 뒤 끄기는 만료만 남기고 yolo.off는 없다');
  } finally { w.cleanup(); }
});

class FakeTransport implements DiscordTransport {
  sent: { channel: string; payload: Row }[] = [];
  n = 0;
  async start() {}
  async stop() {}
  async send(channel: string, payload: Row) { this.sent.push({ channel, payload }); return `m${++this.n}`; }
  async edit() {}
  async respond() {}
  async react() {}
  async dmChannel(user: string) { return `dm-${user}`; }
  status() { return { connected: true, user: 'iris', error: null }; }
}

test('알림: 켜짐 · 꺼짐 · 만료가 macOS(noticeFor) · Discord 알림 채널 · 프로젝트 웹훅으로 한 번씩 나간다', async () => {
  const NOTIFY = '444444444444444444';
  const sent: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    sent.push(JSON.parse(String(init?.body ?? '{}')).content);
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  const w = world();
  const t = new FakeTransport();
  const bridge = new DiscordBridge(w.db, t);
  try {
    updateProject(w.db, 'demo', { notify_webhook: 'https://hook.example.invalid/x' }, 'test');
    setDiscordConfig(w.db, { enabled: true, allowed_user_ids: ['111111111111111111'], bindings: [], notify_channel_id: NOTIFY }, 't');
    await bridge.start(1_000_000);
    const t0 = Date.now();
    setYolo(w.db, { on: true, actor: 'user:cli', now: t0 });
    setYolo(w.db, { on: false, actor: 'user:cli', now: t0 + m });
    setYolo(w.db, { on: true, min: 1, actor: 'user:cli', now: t0 - 10 * m });
    // 시간이 다 돼 꺼짐은 엔진 틱의 만료 검사가 남긴다(틱이 지금 시계로 본다 — 10분 전에 1분으로 켰다).
    await w.engine.tick();
    await w.engine.tick();
    const evs = yoloEvents(w);
    assert.deepEqual(evs.map((e) => e.type), ['yolo.on', 'yolo.off', 'yolo.on', 'yolo.expired']);
    // macOS: 사건마다 알림 내용이 나온다(os_notify inbox 기본 — off면 없음).
    for (const e of evs) {
      const n = noticeFor(w.db, e, 'inbox');
      assert.ok(n, `${e.type} macOS 알림`);
      assert.match(n.title, /YOLO/);
      assert.equal(noticeFor(w.db, e, 'off'), null);
    }
    // 웹훅: 엔진이 사건마다 한 번(두 번 틱해도 한 번).
    const hooks = sent.filter((s) => /YOLO/.test(s));
    assert.equal(hooks.length, 4, hooks.join('\n---\n'));
    assert.ok(hooks.some((s) => /시간이 다 돼/.test(s)));
    // Discord: 알림 채널로 사건마다 한 번.
    await bridge.pump();
    await bridge.pump();
    const ds = t.sent.filter((s) => /YOLO/.test(String(s.payload.content)));
    assert.equal(ds.length, 4, ds.map((s) => s.payload.content).join('\n'));
    assert.ok(ds.every((s) => s.channel === NOTIFY));
  } finally {
    globalThis.fetch = real;
    await bridge.stop();
    w.cleanup();
  }
});

test('알림: 서버가 꺼진 동안 켜고 끈 것도 다시 띄운 뒤 macOS · 웹훅으로 한 번씩 나간다(다시 띄워도 두 번 나가지 않는다)', async () => {
  const sent: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    sent.push(JSON.parse(String(init?.body ?? '{}')).content);
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  const w = world();
  try {
    updateProject(w.db, 'demo', { notify_webhook: 'https://hook.example.invalid/x' }, 'test');
    // 서버(엔진 · macOS 알림)가 꺼진 동안 CLI가 켜고 끈다.
    const t0 = Date.now();
    setYolo(w.db, { on: true, actor: 'user:cli', now: t0 });
    setYolo(w.db, { on: false, actor: 'user:cli', now: t0 + m });
    // 서버를 다시 띄운다: 새 엔진 · 새 macOS 알림이 시작한 때의 마지막 사건부터 따라간다.
    const os: Notice[] = [];
    let last = lastEventId(w.db);
    last = osNotifyOnce(w.db, (n) => os.push(n), last);
    last = osNotifyOnce(w.db, (n) => os.push(n), last);
    assert.deepEqual(os.map((n) => n.title), ['Iris — YOLO 켜짐', 'Iris — YOLO 꺼짐']);
    const e1 = new Engine(w.db, { tickMs: 10 });
    await e1.tick();
    await e1.tick();
    assert.equal(sent.filter((s) => /YOLO/.test(s)).length, 2, sent.join('\n---\n'));
    // 한 번 더 다시 띄워도 이미 알린 것은 다시 나가지 않는다. 그 뒤의 사건은 나간다.
    const e2 = new Engine(w.db, { tickMs: 10 });
    await e2.tick();
    osNotifyOnce(w.db, (n) => os.push(n), lastEventId(w.db));
    assert.equal(sent.filter((s) => /YOLO/.test(s)).length, 2);
    assert.equal(os.length, 2);
    setYolo(w.db, { on: true, actor: 'user:cli', now: t0 + 2 * m });
    await e2.tick();
    osNotifyOnce(w.db, (n) => os.push(n), lastEventId(w.db));
    assert.equal(sent.filter((s) => /YOLO/.test(s)).length, 3);
    assert.equal(os.length, 3);
    // os_notify off면 띄우지 않고 지나간다(나중에 켜도 몰아서 띄우지 않는다).
    updateSettings(w.db, { os_notify: 'off' }, 'user:cli');
    setYolo(w.db, { on: false, actor: 'user:cli', now: t0 + 3 * m });
    osNotifyOnce(w.db, (n) => os.push(n), lastEventId(w.db));
    updateSettings(w.db, { os_notify: 'inbox' }, 'user:cli');
    osNotifyOnce(w.db, (n) => os.push(n), lastEventId(w.db));
    assert.equal(os.length, 3);
  } finally {
    globalThis.fetch = real;
    w.cleanup();
  }
});

test('설정으로 yolo를 직접 바꾸지 못한다: updateSettings · PATCH /api/settings는 사용자여도 거절(사건 · 알림이 빠지지 않게 iris yolo로만)', async () => {
  const w = world();
  try {
    assert.throws(() => updateSettings(w.db, { yolo: { since: new Date().toISOString(), until: null } }, 'user:cli'), (e: any) => e?.code === 'bad_value' && /iris yolo/.test(e.message));
    assert.throws(() => updateSettings(w.db, { yolo: null }, 'user:web'), (e: any) => e?.code === 'bad_value');
    const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
    const { port } = await app.listen();
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/settings`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ yolo: { since: new Date().toISOString(), until: null } }) });
      assert.equal(r.status, 400, `거절: ${r.status}`);
      assert.equal(((await r.json()) as any).error?.code ?? 'bad_value', 'bad_value');
    } finally { await app.close(); }
    assert.equal(yoloState(w.db).on, false);
    assert.equal(yoloEvents(w).length, 0);
    // setYolo는 그대로 켜고 끈다.
    setYolo(w.db, { on: true, actor: 'user:web' });
    assert.equal(yoloState(w.db).on, true);
    setYolo(w.db, { on: false, actor: 'user:web' });
    assert.equal(yoloState(w.db).on, false);
  } finally { w.cleanup(); }
});

test('머리 표시: inbox 하위 명령(show · resolve 등)에도 맨 위 한 줄', () => {
  const w = world();
  try {
    const id = addInbox(w.db, { kind: 'planned_decision', title: '정할 것', body: '본문', options: [{ id: 'ok', label: '확인', effect: '설명.' }] }, 'test')!;
    const before = cli(w.db.home, ['inbox', 'show', id]).out;
    assert.doesNotMatch(before, /YOLO/);
    cli(w.db.home, ['yolo', 'on']);
    const o = cli(w.db.home, ['inbox', 'show', id]).out;
    assert.match(o.split('\n')[0]!, /^YOLO 켜짐 — 끌 때까지 · 끄기: iris yolo off$/, o);
    assert.equal(o.split('\n').slice(1).join('\n'), before);
    const js = cli(w.db.home, ['inbox', 'show', id, '--json']).stdout;
    assert.doesNotThrow(() => JSON.parse(js));
  } finally { w.cleanup(); }
});
