// 대화 설정 ①: 승인 방식은 턴 경계에서 바뀌고, 바뀔 때마다 기록에 한 줄 남는다. 설정을 바꾸는 API는 웹 화면(같은 출처)에서 온 요청만 받는다.
// 턴 상태는 DB에 직접 만들어 시험한다(시간에 기대지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { world, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { activeMessages, allMessages, cancelTurns, createSession, enqueueTurn, getSession, setSessionStatus } from '../src/core/sessions.ts';
import { applyNextMode, turnActive } from '../src/core/turn-boundary.ts';
import { changePermissionMode } from '../src/core/session-settings.ts';
import { listEvents } from '../src/core/events.ts';
import { SessionRunner } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import type { Tool } from '../src/agent/tools.ts';
import { ALL_TOOLS } from '../src/agent/toolset.ts';
import { IRIS_CLI_TOOLS } from '../src/agent/cli-approve.ts';
import { createApp } from '../src/server/server.ts';
import { settingLine } from '../web/src/settingLine.ts';

interface H extends World {
  prof: Row;
  acc: Row;
  chat: (mode?: string, extra?: Row) => Row;
}

function setup(): H {
  const w = world({ verify: ['true'] });
  const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: 'auto' }, 't');
  return { ...w, prof, acc, chat: (mode = 'auto', extra = {}) => createSession(w.db, { profile: prof.id, project: 'demo', permission_mode: mode, ...extra }, 'user:test') };
}

/** 그 대화에 상태가 정해진 턴 하나를 만든다. */
function turnIn(h: H, sid: string, status: string): string {
  const t = enqueueTurn(h.db, sid, '일해 줘', 'user:test');
  h.db.run('UPDATE turns SET status = ? WHERE id = ?', status, t.id);
  return t.id;
}

const records = (h: H, sid: string) => allMessages(h.db, sid).filter((m) => m.kind === 'setting');

test('쉬는 대화: 승인 방식이 바로 바뀌고 기록 한 줄(now, 누가)이 남는다. 기록은 모델에게 가지 않는다', () => {
  const h = setup();
  try {
    const s = h.chat('auto');
    const r = changePermissionMode(h.db, s.id, 'ask', 'user:web');
    assert.equal(r.applied, 'now');
    const after = getSession(h.db, s.id);
    assert.equal(after.permission_mode, 'ask');
    assert.equal(after.state.next_mode, undefined);
    assert.equal(after.state.mode_touched, true);
    const rec = records(h, s.id);
    assert.equal(rec.length, 1);
    assert.equal(rec[0]!.role, 'user');
    assert.equal(rec[0]!.active, 0);
    assert.equal(rec[0]!.meta.applied, 'now');
    assert.equal(rec[0]!.meta.actor, 'user:web');
    assert.deepEqual(rec[0]!.meta.changes.map((c: Row) => [c.field, c.from, c.to]), [['permission_mode', 'auto', 'ask']]);
    assert.match((rec[0]!.content as Row[])[0]!.text, /^\[하네스\] 설정 바뀜/);
    assert.equal(activeMessages(h.db, s.id).filter((m) => m.kind === 'setting').length, 0, '설정 기록은 모델에게 가는 메시지에 없다');
    assert.ok(listEvents(h.db, { limit: 50 }).some((e) => e.type === 'session.settings'), '이벤트 session.settings');
    // 같은 값을 다시 고르면 아무것도 남기지 않는다.
    assert.equal(changePermissionMode(h.db, s.id, 'ask', 'user:web').applied, 'unchanged');
    assert.equal(records(h, s.id).length, 1);
    assert.throws(() => changePermissionMode(h.db, s.id, 'sudo', 'user:web'), /승인 방식/);
  } finally {
    h.cleanup();
  }
});

test('지금 값을 다시 고르는 것도 사용자가 고른 것이다: 기록은 남기지 않지만 mode_touched는 저장된다', () => {
  const h = setup();
  try {
    const s = h.chat('auto');
    assert.notEqual(getSession(h.db, s.id).state?.mode_touched, true);
    assert.equal(changePermissionMode(h.db, s.id, 'auto', 'user:web').applied, 'unchanged');
    const after = getSession(h.db, s.id);
    assert.equal(after.permission_mode, 'auto');
    assert.equal(after.state.mode_touched, true);
    assert.equal(records(h, s.id).length, 0);
  } finally {
    h.cleanup();
  }
});

test('도는 대화(running 턴): 지금 값은 그대로, next_mode만 걸리고(requested) 턴이 끝나면 적용된다. 지금 값을 다시 고르면 취소(withdrawn)', () => {
  const h = setup();
  try {
    const s = h.chat('auto');
    const t = turnIn(h, s.id, 'running');
    assert.equal(turnActive(h.db, s.id), true);
    const r = changePermissionMode(h.db, s.id, 'ask', 'user:cli');
    assert.equal(r.applied, 'requested');
    let cur = getSession(h.db, s.id);
    assert.equal(cur.permission_mode, 'auto', '도는 중에는 바뀌지 않는다');
    assert.equal(cur.state.next_mode.mode, 'ask');
    assert.equal(cur.state.next_mode.actor, 'user:cli');
    assert.equal(records(h, s.id).at(-1)!.meta.applied, 'requested');
    // 아직 도는 중이면 적용하지 않는다.
    assert.equal(applyNextMode(h.db, s.id), false);

    // 지금 값을 다시 고르면 미룬 것을 거둔다.
    assert.equal(changePermissionMode(h.db, s.id, 'auto', 'user:web').applied, 'withdrawn');
    cur = getSession(h.db, s.id);
    assert.equal(cur.state.next_mode, undefined);
    assert.equal(cur.permission_mode, 'auto');
    assert.equal(records(h, s.id).at(-1)!.meta.applied, 'withdrawn');

    // 다시 걸고, 턴이 끝나면 적용된다.
    changePermissionMode(h.db, s.id, 'plan', 'user:web');
    h.db.run("UPDATE turns SET status = 'done' WHERE id = ?", t);
    assert.equal(applyNextMode(h.db, s.id), true);
    cur = getSession(h.db, s.id);
    assert.equal(cur.permission_mode, 'plan');
    assert.equal(cur.state.next_mode, undefined);
    const last = records(h, s.id).at(-1)!;
    assert.equal(last.meta.applied, 'applied');
    assert.equal(last.meta.actor, 'user:web');
    assert.deepEqual(last.meta.changes.map((c: Row) => [c.from, c.to]), [['auto', 'plan']]);
    assert.equal(records(h, s.id).length, 4);
    assert.equal(applyNextMode(h.db, s.id), false, '걸린 것이 없으면 아무것도 하지 않는다');
  } finally {
    h.cleanup();
  }
});

test('대화 상태 running · waiting_approval도 도는 중이다. 하위 대화가 돌면 부모도 미룬다', () => {
  const h = setup();
  try {
    const s = h.chat('auto');
    setSessionStatus(h.db, s.id, 'waiting_approval', '승인 대기');
    assert.equal(changePermissionMode(h.db, s.id, 'ask', 'user:web').applied, 'requested');
    setSessionStatus(h.db, s.id, 'idle', '');
    assert.equal(applyNextMode(h.db, s.id), true);

    const parent = h.chat('auto');
    const child = h.chat('auto', { kind: 'sub', parent_id: parent.id });
    const grandchild = h.chat('auto', { kind: 'sub', parent_id: child.id });
    turnIn(h, grandchild.id, 'running');
    assert.equal(turnActive(h.db, parent.id), true, '손자 대화의 running 턴도 센다');
    assert.equal(changePermissionMode(h.db, parent.id, 'plan', 'user:web').applied, 'requested');
    assert.equal(getSession(h.db, parent.id).permission_mode, 'auto');
    h.db.run("UPDATE turns SET status = 'done' WHERE session_id = ?", grandchild.id);
    setSessionStatus(h.db, child.id, 'running', '응답을 만드는 중');
    assert.equal(applyNextMode(h.db, parent.id), false, '하위 대화의 상태가 running이어도 미룬다');
    setSessionStatus(h.db, child.id, 'idle', '');
    assert.equal(applyNextMode(h.db, parent.id), true);
    assert.equal(getSession(h.db, parent.id).permission_mode, 'plan');
  } finally {
    h.cleanup();
  }
});

test('queued · waiting 턴, 돌고 있는 백그라운드 프로세스만 있으면 바로 적용한다', () => {
  const h = setup();
  try {
    for (const st of ['queued', 'waiting']) {
      const s = h.chat('auto');
      turnIn(h, s.id, st);
      assert.equal(turnActive(h.db, s.id), false, st);
      assert.equal(changePermissionMode(h.db, s.id, 'ask', 'user:web').applied, 'now', st);
      assert.equal(getSession(h.db, s.id).permission_mode, 'ask');
    }
    const s = h.chat('auto');
    h.db.run("INSERT INTO procs (id, session_id, command, cwd, status, log_path, started_at) VALUES ('p_test', ?, 'sleep 100', ?, 'running', '/dev/null', ?)", s.id, s.cwd, Date.now());
    assert.equal(turnActive(h.db, s.id), false, 'procs는 넣지 않는다');
    assert.equal(changePermissionMode(h.db, s.id, 'edit', 'user:web').applied, 'now');
  } finally {
    h.cleanup();
  }
});

test('러너 경로: 턴 도중 바꾸면 그 턴 동안은 옛 값, 턴이 끝난 직후 적용된다(applied)', async () => {
  const h = setup();
  try {
    const s = h.chat('auto');
    let during: Row | null = null;
    const flip: Tool = {
      spec: { name: 'flip', description: '시험용', input_schema: { type: 'object', properties: {} } },
      classify: () => ({ kind: 'read', summary: 'flip' }),
      run: async () => {
        const r = changePermissionMode(h.db, s.id, 'ask', 'user:web');
        during = { applied: r.applied, mode: getSession(h.db, s.id).permission_mode };
        return 'ok';
      },
    };
    setFakeScript(h.acc.id, [{ tools: [{ name: 'flip' }] }, { text: '끝' }]);
    const runner = new SessionRunner(h.db, { owner: 'test', backoff: [1, 1, 1], tools: [flip] });
    const t = enqueueTurn(h.db, s.id, '바꿔 봐', 'user:test');
    await runner.run(t);
    assert.deepEqual(during, { applied: 'requested', mode: 'auto' });
    const after = getSession(h.db, s.id);
    assert.equal(h.db.get('SELECT status FROM turns WHERE id = ?', t.id)!.status, 'done');
    assert.equal(after.permission_mode, 'ask', '턴 끝 직후 적용');
    assert.equal(after.state.next_mode, undefined);
    assert.equal(records(h, s.id).at(-1)!.meta.applied, 'applied');
  } finally {
    h.cleanup();
  }
});

test('러너 경로: 대기 턴을 집기 직전에 걸린 값을 적용한다(그 턴이 새 값으로 돈다)', async () => {
  const h = setup();
  try {
    const s = h.chat('auto');
    // 도는 중에 걸어 둔 것이 (끝난 프로세스 등으로) 남아 있는 상태를 직접 만든다.
    const old = turnIn(h, s.id, 'running');
    changePermissionMode(h.db, s.id, 'plan', 'user:web');
    h.db.run("UPDATE turns SET status = 'done' WHERE id = ?", old);
    setFakeScript(h.acc.id, [{ text: '알겠습니다' }]);
    let seen = '';
    const probe: Tool = {
      spec: { name: 'probe', description: '시험용', input_schema: { type: 'object', properties: {} } },
      classify: () => ({ kind: 'read', summary: 'probe' }),
      run: async () => 'ok',
    };
    const runner = new SessionRunner(h.db, { owner: 'test', backoff: [1, 1, 1], tools: [probe], onEvent: () => { seen ||= getSession(h.db, s.id).permission_mode; } });
    const t = enqueueTurn(h.db, s.id, '다음 요청', 'user:test');
    await runner.run(t);
    assert.equal(seen, 'plan', '턴이 도는 동안 이미 새 값');
    assert.equal(records(h, s.id).at(-1)!.meta.applied, 'applied');
  } finally {
    h.cleanup();
  }
});

/** 서버를 띄워 HTTP로 부른다. */
async function withApp(token?: string) {
  const h = setup();
  const app = createApp(h.db, { port: 0, token, webDir: join(h.db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const auth: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, { method, headers: { ...auth, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any };
  };
  return { h, base, call, close: async () => { await app.close(); h.cleanup(); } };
}

for (const token of [undefined, 'fake-token-123']) {
  test(`서버(${token ? '토큰 있음' : '토큰 없음'}): 대화 만들기 · 설정 바꾸기는 같은 출처의 Origin이 있어야 받는다. GET은 그대로`, async () => {
    const a = await withApp(token);
    try {
      const same = { origin: a.base };
      const noOrigin = await a.call('POST', '/api/sessions', { profile: a.h.prof.id });
      assert.equal(noOrigin.status, 403);
      assert.equal(noOrigin.json.error.code, 'origin_required');
      assert.match(noOrigin.json.error.message, /\/model/);
      const cross = await a.call('POST', '/api/sessions', { profile: a.h.prof.id }, { origin: 'http://evil.example.test' });
      assert.equal(cross.status, 403);
      assert.equal(cross.json.error.code, 'cross_site');
      const created = await a.call('POST', '/api/sessions', { profile: a.h.prof.id, permission_mode: 'ask' }, same);
      assert.equal(created.status, 200);
      const id = created.json.id;

      const p1 = await a.call('PATCH', `/api/sessions/${id}`, { permission_mode: 'auto' });
      assert.equal(p1.status, 403);
      assert.equal(p1.json.error.code, 'origin_required');
      assert.match(p1.json.error.message, /\/model/);
      const p2 = await a.call('PATCH', `/api/sessions/${id}`, { permission_mode: 'auto' }, { origin: 'http://127.0.0.1:1' });
      assert.equal(p2.status, 403);
      assert.equal(p2.json.error.code, 'cross_site');
      assert.equal(getSession(a.h.db, id).permission_mode, 'ask', '막힌 요청은 아무것도 바꾸지 않는다');
      assert.equal(records(a.h, id).length, 0);

      const ok = await a.call('PATCH', `/api/sessions/${id}`, { permission_mode: 'edit' }, same);
      assert.equal(ok.status, 200);
      assert.equal(ok.json.permission_mode, 'edit');
      assert.equal(ok.json.next_mode, null);
      assert.equal(records(a.h, id).at(-1)!.meta.actor, 'user:web');

      // 도는 중이면 다음 턴부터
      const t = turnIn(a.h, id, 'running');
      const later = await a.call('PATCH', `/api/sessions/${id}`, { permission_mode: 'plan' }, same);
      assert.equal(later.json.permission_mode, 'edit');
      assert.equal(later.json.next_mode.mode, 'plan');

      const got = await a.call('GET', `/api/sessions/${id}`);
      assert.equal(got.status, 200, 'GET은 Origin 없이 받는다');
      assert.equal(got.json.next_mode.mode, 'plan');
      // 턴이 끝난 뒤 화면이 다시 읽으면 적용된다.
      a.h.db.run("UPDATE turns SET status = 'done' WHERE id = ?", t);
      const again = await a.call('GET', `/api/sessions/${id}`);
      assert.equal(again.json.permission_mode, 'plan');
      assert.equal(again.json.next_mode, null);
      assert.equal(again.json.messages.filter((m: Row) => m.kind === 'setting').at(-1).meta.applied, 'applied');
      // 다른 경로는 지금처럼 Origin 없이도 받는다.
      assert.equal((await a.call('POST', `/api/sessions/${id}/stop`, {})).status, 200);
    } finally {
      await a.close();
    }
  });
}

test('멈춤 경로(서버 stop): 남은 next_mode가 적용된다. 걸려 있던 도구 승인은 새 방식으로 자동 통과되지 않는다(멈춤으로 거부)', async () => {
  const a = await withApp();
  try {
    const s = a.h.chat('ask');
    const t = turnIn(a.h, s.id, 'running');
    a.h.db.run("INSERT INTO inbox (id, kind, status, title, body, payload, session_id, created_at) VALUES ('ib_t', 'tool_approval', 'pending', '명령 실행', '', '{}', ?, ?)", s.id, Date.now());
    assert.equal(changePermissionMode(a.h.db, s.id, 'auto', 'user:web').applied, 'requested');
    assert.equal(a.h.db.get("SELECT status FROM inbox WHERE id = 'ib_t'")!.status, 'pending', '바꾸기는 걸린 승인을 건드리지 않는다');
    const stop = await a.call('POST', `/api/sessions/${s.id}/stop`, {});
    assert.equal(stop.json.stopped, 1);
    assert.equal(a.h.db.get('SELECT status FROM turns WHERE id = ?', t)!.status, 'cancelled');
    const cur = getSession(a.h.db, s.id);
    assert.equal(cur.permission_mode, 'auto');
    assert.equal(cur.state.next_mode, undefined);
    assert.equal(records(a.h, s.id).at(-1)!.meta.applied, 'applied');
    const ib = a.h.db.get("SELECT status, resolution FROM inbox WHERE id = 'ib_t'")!;
    assert.deepEqual([ib.status, ib.resolution], ['resolved', 'deny']);
    // 코어 cancelTurns 자체는 적용하지 않는다(부르는 쪽이 한다 — sessions.ts가 turn-boundary.ts를 가져오지 않게).
    const s2 = a.h.chat('ask');
    turnIn(a.h, s2.id, 'running');
    changePermissionMode(a.h.db, s2.id, 'plan', 'user:web');
    cancelTurns(a.h.db, s2.id, 'user:test');
    assert.equal(getSession(a.h.db, s2.id).state.next_mode.mode, 'plan');
  } finally {
    await a.close();
  }
});

test('에이전트 도구 목록(native · CLI 실행기용 Iris MCP)에 승인 방식 · 프로젝트 · 프로필을 바꾸는 도구가 없다', () => {
  const names = [...ALL_TOOLS.map((t) => t.spec.name), ...IRIS_CLI_TOOLS, 'approve'];
  for (const n of names) assert.doesNotMatch(n, /mode|permission|project|profile|setting|session|config/i, n);
  for (const t of ALL_TOOLS) {
    const props = Object.keys((t.spec.input_schema as Row).properties ?? {});
    // delegate · propose_task의 profile은 새로 맡길 일의 프로필이다(이 대화의 설정이 아님). 승인 방식이나 다른 대화를 가리키는 칸은 없어야 한다.
    for (const p of props) assert.doesNotMatch(p, /^(permission_mode|mode|session|session_id|project_id|profile_id)$/, `${t.spec.name}.${p}`);
  }
});

test('웹 기록 한 줄: 미룸 · 적용 · 취소 · 바로를 구분해 쓴다', () => {
  const at = new Date(2026, 11, 3, 12, 3).getTime();
  const base = { changes: [{ field: 'permission_mode', from: 'auto', to: 'ask' }], actor: 'user:web' };
  assert.equal(settingLine({ ...base, applied: 'now' }, at), '설정 바뀜 · 12:03 · 웹에서 · 승인 방식 자동에서 묻기로');
  assert.equal(settingLine({ ...base, actor: 'user:cli', applied: 'requested' }, at), '설정 바꾸기 요청 · 12:03 · 터미널에서 · 승인 방식 자동에서 묻기로 (다음 턴부터)');
  assert.equal(settingLine({ ...base, applied: 'applied' }, at), '설정 바뀜 · 12:03 · 웹에서 · 승인 방식 자동에서 묻기로 (턴이 끝나 적용)');
  assert.equal(settingLine({ ...base, applied: 'withdrawn' }, at), '설정 바꾸기 취소 · 12:03 · 웹에서 · 승인 방식 묻기로 바꾸려던 것을 거둠 (자동 그대로)');
  assert.equal(settingLine({ changes: [{ field: 'permission_mode', from: 'plan', to: 'edit' }], actor: 'agent:x', applied: 'now' }, at), '설정 바뀜 · 12:03 · agent:x · 승인 방식 계획에서 수정 자동으로');
  // 모델: 기록에 남은 이름표(없으면 "기본 모델")를 그대로.
  assert.equal(settingLine({ changes: [{ field: 'model', from: 'claude-opus-5-5', to: 'claude-sonnet-5', from_label: 'claude-opus-5-5', to_label: 'claude-sonnet-5' }], actor: 'user:web', applied: 'now' }, at), '설정 바뀜 · 12:03 · 웹에서 · 모델 claude-opus-5-5에서 claude-sonnet-5로');
  assert.equal(settingLine({ changes: [{ field: 'model', from: 'claude-sonnet-5', to: null, from_label: 'claude-sonnet-5', to_label: '기본 모델' }], actor: 'user:cli', applied: 'now' }, at), '설정 바뀜 · 12:03 · 터미널에서 · 모델 claude-sonnet-5에서 기본 모델로');
});
