// 막는 규칙 1/4 코어: 실행 경로 — native 실행기의 셸 도구(bash · process)와 CLI 실행기 승인 다리(Claude Bash · ACP 실행)에서
// 걸린 명령이 거부되고 사건(deny.command)이 남는지. 사건 · 거부 글에 명령 원문(앞에 둔 지어낸 비밀값 포함)이 실리지 않는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { world } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { allMessages, createSession, enqueueTurn } from '../src/core/sessions.ts';
import { listEvents } from '../src/core/events.ts';
import { listInbox } from '../src/core/tasks.ts';
import { addDenyRule } from '../src/core/deny-rules.ts';
import { SessionRunner } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import { classifyAcpTool, decideCliTool } from '../src/agent/cli-approve.ts';

const SECRET = 'abc123fake';
const CMD = `IRIS_TEST_TOKEN=${SECRET} rm -rf build`;

const allEventsJson = (db: Row) => JSON.stringify(listEvents(db as any, { limit: 1000 }));

async function runNative(tools: Row[], o: { yolo?: boolean; mode?: string }) {
  const w = world({ verify: ['true'] });
  const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: o.mode ?? 'auto' }, 't');
  // 실시간 알림(tool_start · tool_end 등)을 모아 둔다 — 사용자에게 보이는 알림에도 명령 원문이 없어야 한다.
  const live: Row[] = [];
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1], onEvent: (_sid, e) => live.push(e as Row) });
  addDenyRule(w.db, 'rm -rf *', 'user:cli');
  const s = createSession(w.db, { profile: prof.id, project: 'demo', permission_mode: o.mode ?? 'auto', yolo: Boolean(o.yolo) }, 'user:cli');
  mkdirSync(join(String(s.cwd), 'build'), { recursive: true });
  setFakeScript(acc.id, [{ tools }, { text: '끝' }]);
  enqueueTurn(w.db, s.id, '정리해 줘', 'user:cli');
  runner.tick();
  const end = Date.now() + 15_000;
  while (Date.now() < end && !(runner.active.size === 0 && w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n === 0)) {
    await new Promise((r) => setTimeout(r, 10));
    runner.tick();
  }
  for (const ac of runner.active.values()) ac.abort();
  return { w, s, live };
}

for (const [label, o] of [['자동', { mode: 'auto' }], ['yolo', { mode: 'ask', yolo: true }]] as const) {
  test(`native 셸 도구(${label}): 걸린 명령은 묻지 않고 거부되고, 사건 deny.command가 남으며, 사건 전체에 명령 원문 · 앞의 비밀값이 없다`, async () => {
    const { w, s, live } = await runNative([{ name: 'bash', input: { command: CMD } }], o);
    try {
      assert.ok(existsSync(join(String(s.cwd), 'build')), '명령이 실행되지 않았다');
      assert.equal(listInbox(w.db).filter((i) => i.kind === 'tool_approval').length, 0, '묻지 않았다');
      const results = allMessages(w.db, s.id).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b: Row) => b.type === 'tool_result');
      assert.equal(results.length, 1);
      assert.equal(results[0].is_error, true);
      assert.ok(String(results[0].content).includes('"rm -rf *"'), '거부 글에 걸린 패턴');
      assert.ok(!String(results[0].content).includes(SECRET), '거부 글에 비밀값이 없다');
      const ev = listEvents(w.db).filter((e) => e.type === 'deny.command');
      assert.equal(ev.length, 1);
      assert.deepEqual({ ...ev[0]!.data }, { session_id: s.id, runner: 'native', tool: 'bash', n: 1, pattern: 'rm -rf *' });
      assert.equal(ev[0]!.project_id, s.project_id);
      const json = allEventsJson(w.db);
      assert.ok(!json.includes(SECRET), '사건 어디에도 비밀값이 없다');
      assert.ok(!json.includes('rm -rf build'), '사건 어디에도 명령 원문이 없다');
      // 사용자에게 보이는 실시간 알림(도구 끝 알림): 걸린 패턴 · 번호만 싣고 명령 원문 · 비밀값은 없다.
      const ends = live.filter((e) => e.type === 'tool_end');
      assert.equal(ends.length, 1);
      assert.equal(ends[0]!.is_error, true);
      assert.ok(String(ends[0]!.summary).includes('1번') && String(ends[0]!.summary).includes('"rm -rf *"'), String(ends[0]!.summary));
      const tools = JSON.stringify(live.filter((e) => e.type === 'tool_start' || e.type === 'tool_end' || e.type === 'status'));
      assert.ok(!tools.includes(SECRET), '도구 알림 어디에도 비밀값이 없다');
      assert.ok(!tools.includes('rm -rf build'), '도구 알림 어디에도 명령 원문이 없다');
    } finally {
      w.cleanup();
    }
  });
}

test('native process 도구(백그라운드 시작)도 같은 규칙으로 거부된다', async () => {
  const { w, s, live } = await runNative([{ name: 'process', input: { action: 'start', command: CMD } }], { mode: 'auto' });
  try {
    assert.ok(existsSync(join(String(s.cwd), 'build')));
    const ev = listEvents(w.db).filter((e) => e.type === 'deny.command');
    assert.equal(ev.length, 1);
    assert.equal(ev[0]!.data.tool, 'process');
    assert.ok(!allEventsJson(w.db).includes(SECRET));
    const tools = JSON.stringify(live.filter((e) => e.type === 'tool_start' || e.type === 'tool_end'));
    assert.ok(tools.includes('막는 규칙 1번') && tools.includes('rm -rf *') && !tools.includes(SECRET) && !tools.includes('rm -rf build'), tools);
  } finally {
    w.cleanup();
  }
});

test('CLI 승인 다리(Claude Bash): 자동 · yolo · 허용 기억이 있어도 걸린 명령은 묻지 않고 거부, 사건에 원문 · 비밀값이 없다', async () => {
  const w = world({ verify: [] });
  try {
    addAccount(w.db, { name: 'c', runner: 'claude' }, 't');
    const dev = addProfile(w.db, { name: 'dev', runner: 'claude', account: 'c', permission_mode: 'auto' }, 't');
    addDenyRule(w.db, 'ls*', 'user:cli');
    addDenyRule(w.db, 'rm -rf *', 'user:cli');
    for (const [i, yolo] of [false, true].entries()) {
      const s = createSession(w.db, { profile: dev.id, project: 'demo', permission_mode: 'auto', yolo }, 'user:cli');
      // 같은 명령을 "계속 허용"해 둔 상태여도 막는다.
      w.db.run('UPDATE sessions SET state = ? WHERE id = ?', JSON.stringify({ allow: [`exact:Bash:${JSON.stringify({ command: CMD })}`, 'kind:Bash:exec'] }), s.id);
      const d = await decideCliTool(w.db, s.id, 'Bash', { command: CMD }, `b${i}`, { pollMs: 5 });
      assert.equal(d.behavior, 'deny');
      const msg = (d as { message: string }).message;
      assert.ok(msg.includes('2번') && msg.includes('"rm -rf *"'), msg);
      assert.ok(!msg.includes(SECRET));
    }
    assert.equal(listInbox(w.db).length, 0, '묻지 않았다');
    const ev = listEvents(w.db).filter((e) => e.type === 'deny.command');
    assert.equal(ev.length, 2);
    assert.deepEqual({ ...ev[0]!.data, session_id: undefined }, { session_id: undefined, runner: 'claude', tool: 'Bash', n: 2, pattern: 'rm -rf *' });
    const json = allEventsJson(w.db);
    assert.ok(!json.includes(SECRET), '사건 어디에도 비밀값이 없다');
    assert.ok(!json.includes('rm -rf build'), '사건 어디에도 명령 원문이 없다');
    // 걸리지 않는 셸 명령 · 셸이 아닌 도구는 지금처럼 판정한다.
    const s = createSession(w.db, { profile: dev.id, project: 'demo', permission_mode: 'auto' }, 'user:cli');
    assert.equal((await decideCliTool(w.db, s.id, 'Bash', { command: 'echo hi' }, 'ok1', { pollMs: 5 })).behavior, 'allow');
    assert.equal((await decideCliTool(w.db, s.id, 'Read', { file_path: 'ls-notes.txt' }, 'ok2', { pollMs: 5 })).behavior, 'allow');
  } finally {
    w.cleanup();
  }
});

test('CLI 승인 다리(Antigravity 실행 호출): 걸린 명령은 거부되고 사건에 원문 · 비밀값이 없다', async () => {
  const w = world({ verify: [] });
  try {
    addAccount(w.db, { name: 'g', runner: 'agy' }, 't');
    const dev = addProfile(w.db, { name: 'dev', runner: 'agy', account: 'g', permission_mode: 'auto' }, 't');
    addDenyRule(w.db, 'rm -rf *', 'user:cli');
    const s = createSession(w.db, { profile: dev.id, project: 'demo', permission_mode: 'auto' }, 'user:cli');
    const c = classifyAcpTool({ name: 'run_command', kind: 'execute', rawInput: { CommandLine: CMD } }, String(s.cwd), w.db.home);
    const d = await decideCliTool(w.db, s.id, c.tool, c.input, 'a1', { pollMs: 5, classified: c });
    assert.equal(d.behavior, 'deny');
    const ev = listEvents(w.db).filter((e) => e.type === 'deny.command');
    assert.equal(ev.length, 1);
    assert.equal(ev[0]!.data.runner, 'agy');
    assert.equal(ev[0]!.data.tool, 'run_command');
    assert.ok(!allEventsJson(w.db).includes(SECRET));
  } finally {
    w.cleanup();
  }
});
