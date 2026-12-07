// 하위 에이전트(delegate) 감시: 진전 없음 · 전체 시간 상한(src/agent/sub-watch.ts, src/agent/loop.ts의 delegate).
// 시각은 넣어 주는 값으로 본다 — 실제로 기다리지 않는다(W-05). 루프 시험은 checkSubWatches(시각)로 감시를 한 번 돌린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createSession, enqueueTurn, allMessages, getSession, sessionDetail } from '../src/core/sessions.ts';
import { getSettings, updateSettings } from '../src/core/settings.ts';
import { listEvents } from '../src/core/events.ts';
import { SessionRunner } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import { SubWatch, checkSubWatches, liveSubWatches, subWatchLimits, subStopText } from '../src/agent/sub-watch.ts';
import { listSessionAgents, sessionAgentLines } from '../src/core/agents-view.ts';
import { childAgentStatus } from '../web/src/chatContext.ts';

const MIN = 60_000;

test('감시: 진전 없음 문턱 바로 앞은 그대로, 문턱에서 멈춤', () => {
  const w = new SubWatch({ stallMs: 10 * MIN, maxMs: 60 * MIN }, 1000);
  assert.equal(w.due(1000 + 10 * MIN - 1), null);
  assert.equal(w.due(1000 + 10 * MIN), 'stall');
});

test('감시: 진전이 있으면 진전 없음 시계가 다시 감긴다', () => {
  const w = new SubWatch({ stallMs: 10 * MIN, maxMs: 0 }, 0);
  w.progress(9 * MIN);
  assert.equal(w.due(18 * MIN), null, '마지막 진전에서 9분');
  assert.equal(w.due(19 * MIN), 'stall');
  assert.equal(w.lastProgressAt, 9 * MIN);
  w.progress(5 * MIN);
  assert.equal(w.lastProgressAt, 9 * MIN, '늦게 온 옛 시각으로 시계를 되돌리지 않는다');
});

test('감시: 전체 시간 상한은 진전이 있어도 멈춘다', () => {
  const w = new SubWatch({ stallMs: 10 * MIN, maxMs: 60 * MIN }, 0);
  for (let t = 5; t < 60; t += 5) w.progress(t * MIN);
  assert.equal(w.due(60 * MIN - 1), null);
  assert.equal(w.due(60 * MIN), 'max');
});

test('감시: 도구가 결과를 돌려주지 않고 도는 동안에도 진전 없음 시계는 간다(도구 호출 · 결과만 진전)', () => {
  const w = new SubWatch({ stallMs: 10 * MIN, maxMs: 0 }, 0);
  w.toolStart(5 * MIN);
  assert.equal(w.due(15 * MIN - 1), null, '도구 호출에서 10분 전');
  assert.equal(w.due(15 * MIN), 'stall', '도구가 아직 돌아도 도구 호출 뒤 10분이면 멈춘다');
  assert.equal(w.lastProgressAt, 5 * MIN, '도는 도구를 진전으로 세지 않는다');
  const d = new SubWatch({ stallMs: 10 * MIN, maxMs: 0 }, 0);
  d.toolStart(0);
  d.toolEnd(8 * MIN);
  assert.equal(d.due(17 * MIN), null, '도구 결과가 진전이다');
  assert.equal(d.due(18 * MIN), 'stall');
});

test('감시: 승인 · 질문의 사용자 답을 기다리는 동안은 진전 없음으로 보지 않는다(상한은 그대로)', () => {
  const v = new SubWatch({ stallMs: 10 * MIN, maxMs: 60 * MIN }, 0);
  assert.equal(v.due(20 * MIN, true), null, '사용자 답을 기다림');
  assert.equal(v.due(29 * MIN), null, '기다림이 끝난 때부터 다시 센다');
  assert.equal(v.due(60 * MIN, true), 'max');
});

test('감시: 0이면 끔 · 설정 기본값과 범위', () => {
  const off = new SubWatch({ stallMs: 0, maxMs: 0 }, 0);
  assert.equal(off.due(10_000 * MIN), null);
  const w = world({ verify: [] });
  try {
    assert.equal(getSettings(w.db).delegate_stall_min, 10);
    assert.equal(getSettings(w.db).delegate_max_min, 60);
    assert.deepEqual(subWatchLimits(getSettings(w.db)), { stallMs: 10 * MIN, maxMs: 60 * MIN });
    updateSettings(w.db, { delegate_stall_min: 0, delegate_max_min: 0 }, 'test');
    assert.deepEqual(subWatchLimits(getSettings(w.db)), { stallMs: 0, maxMs: 0 });
    assert.throws(() => updateSettings(w.db, { delegate_stall_min: -1 }, 'test'), /delegate_stall_min/);
    assert.throws(() => updateSettings(w.db, { delegate_max_min: 1.5 }, 'test'), /delegate_max_min/);
  } finally {
    w.cleanup();
  }
});

test('감시: 부모에게 돌아갈 글 — 까닭 · 한 일 · 줄일 것', () => {
  const t = subStopText({ stop: 'stall', limitMin: 10, tools: 3, lastText: '파일 두 개를 읽었고 이제 고칩니다', childId: 'ses_x' });
  assert.match(t, /진전 없음/);
  assert.match(t, /10분/);
  assert.match(t, /도구 3번/);
  assert.match(t, /파일 두 개를 읽었고/);
  assert.match(t, /다시 맡기려면/);
  assert.match(t, /ses_x/);
  const m = subStopText({ stop: 'max', limitMin: 60, tools: 0, lastText: '', childId: 'ses_y' });
  assert.match(m, /시간 상한/);
  assert.match(m, /60분/);
  assert.match(m, /마지막 글 없음/);
});

function harness(script: Row[]) {
  const w = world({ verify: [] });
  const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: 'auto' }, 't');
  const { seen } = setFakeScript(acc.id, script);
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  const until = async (cond: () => boolean, ms = 8000) => {
    const end = Date.now() + ms;
    while (!cond()) {
      if (Date.now() > end) throw new Error('조건이 충족되지 않음(시간 초과)');
      runner.tick();
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  const settle = () => until(() => runner.active.size === 0 && w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n === 0);
  return {
    ...w, seen, until, settle,
    session: () => createSession(w.db, { profile: prof.id, project: 'demo', permission_mode: 'auto' }, 'user:test'),
    say: (id: string, text: string) => enqueueTurn(w.db, id, text, 'user:test'),
    cleanup: () => { for (const ac of runner.active.values()) ac.abort(); w.cleanup(); },
  };
}

const results = (db: any, sid: string): Row[] => allMessages(db, sid).flatMap((m) => (m.content as Row[]).filter((b) => b.type === 'tool_result'));

test('진전 없음: 공급자가 멈춘 자식을 멈추고, 부모는 오류 결과를 받아 턴을 이어 간다. 자식의 백그라운드 실행도 정리된다', async () => {
  // 자식의 두 번째 모델 호출은 끝나지 않고 멈춤 신호도 듣지 않는다(공급자 멈춤).
  const h = harness([
    { tools: [{ name: 'delegate', input: { title: '조사', task: '오래 걸리는 조사' } }] },
    { text: '서버를 띄우고 보겠습니다', tools: [{ name: 'process', input: { action: 'start', command: 'sleep 30' } }] },
    { wait: () => new Promise(() => {}) },
    { text: '하위 에이전트가 멈춰서 직접 정리합니다.' },
  ]);
  try {
    const s = h.session();
    h.say(s.id, '조사해줘');
    await h.until(() => h.seen.length === 3);
    const child = sessionDetail(h.db, s.id).children[0];
    assert.ok(child);
    assert.equal(h.db.get<{ n: number }>("SELECT count(*) AS n FROM procs WHERE session_id = ? AND status = 'running'", child.id)!.n, 1);
    // 아직 문턱 전: 아무것도 멈추지 않는다.
    assert.equal(checkSubWatches(Date.now() + 9 * MIN), 0);
    assert.equal(liveSubWatches(), 1);
    assert.equal(checkSubWatches(Date.now() + 11 * MIN), 1);
    await h.settle();
    const r = results(h.db, s.id).find((x) => String(x.content).includes('하위 에이전트를 멈췄습니다'));
    assert.ok(r, '부모가 결과를 받는다');
    assert.equal(r!.is_error, true);
    assert.match(String(r!.content), /진전 없음/);
    assert.match(String(r!.content), /도구 1번/);
    assert.match(String(r!.content), /서버를 띄우고 보겠습니다/);
    assert.match(String(r!.content), /다시 맡기려면/);
    const last = allMessages(h.db, s.id).filter((m) => m.role === 'assistant').at(-1)!;
    assert.match(JSON.stringify(last.content), /직접 정리합니다/, '부모의 턴은 이어진다');
    assert.equal(h.db.get<{ n: number }>("SELECT count(*) AS n FROM procs WHERE session_id = ? AND status = 'running'", child.id)!.n, 0, '자식의 백그라운드 실행을 정리한다');
    const done = listEvents(h.db).filter((e) => e.type === 'session.sub_done');
    assert.deepEqual(done.map((e) => e.data.status), ['멈춤(진전 없음)']);
    assert.equal(liveSubWatches(), 0);
    // 상태 목록
    const at = Date.now();
    const items = listSessionAgents(h.db, s.id, at);
    const it = items.find((i) => i.id === child.id)!;
    assert.equal(it.status, 'stalled');
    assert.equal(it.stopReason, 'stall');
    assert.equal(typeof it.lastProgressAt, 'number');
    assert.equal(it.sinceProgressMs, at - it.lastProgressAt!);
    assert.match(sessionAgentLines(items, at).join('\n'), /진전 없음으로 멈춤/);
    assert.match(sessionAgentLines(items, at).join('\n'), /마지막 진전 \d+분 전/);
    assert.equal(getSession(h.db, child.id).state.sub_watch.stop, 'stall');
  } finally {
    h.cleanup();
  }
});

test('시간 상한: 상한을 넘은 자식을 멈추고 상태 목록에 시간 상한으로 보인다. 0이면 끈 쪽은 보지 않는다', async () => {
  const h = harness([
    { tools: [{ name: 'delegate', input: { title: '긴 일', task: '끝없는 일' } }] },
    { wait: () => new Promise(() => {}) },
    { text: '정리합니다.' },
  ]);
  try {
    updateSettings(h.db, { delegate_stall_min: 0, delegate_max_min: 30 }, 'test');
    const s = h.session();
    h.say(s.id, '해줘');
    await h.until(() => h.seen.length === 2);
    assert.equal(checkSubWatches(Date.now() + 29 * MIN), 0, '진전 없음은 꺼져 있고 상한 전');
    assert.equal(checkSubWatches(Date.now() + 31 * MIN), 1);
    await h.settle();
    const r = results(h.db, s.id).find((x) => String(x.content).includes('하위 에이전트를 멈췄습니다'))!;
    assert.match(String(r.content), /시간 상한\(30분\)/);
    const child = sessionDetail(h.db, s.id).children[0];
    const it = listSessionAgents(h.db, s.id).find((i) => i.id === child.id)!;
    assert.equal(it.status, 'timed_out');
    assert.match(sessionAgentLines([it]).join(''), /시간 상한으로 멈춤/);
  } finally {
    h.cleanup();
  }
});

test('진전 없음: 자식이 결과를 돌려주지 않는 도구를 돌리면 상한이 꺼져 있어도 멈추고, 부모는 오류를 받아 이어 간다', async () => {
  const h = harness([
    { tools: [{ name: 'delegate', input: { title: '명령', task: '오래 도는 명령' } }] },
    { text: '명령을 돌립니다', tools: [{ name: 'bash', input: { command: 'sleep 30', timeout_sec: 600 } }] },
    { text: '정리합니다.' },
  ]);
  try {
    updateSettings(h.db, { delegate_stall_min: 10, delegate_max_min: 0 }, 'test');
    const s = h.session();
    h.say(s.id, '해줘');
    await h.until(() => h.seen.length === 2);
    const child = sessionDetail(h.db, s.id).children[0]!;
    await h.until(() => allMessages(h.db, child.id).some((m) => JSON.stringify(m.content).includes('sleep 30')));
    assert.equal(checkSubWatches(Date.now() + 9 * MIN), 0, '도구 호출 뒤 문턱 전');
    assert.equal(checkSubWatches(Date.now() + 11 * MIN), 1, '도구가 아직 돌아도 멈춘다');
    await h.settle();
    const r = results(h.db, s.id).find((x) => String(x.content).includes('하위 에이전트를 멈췄습니다'));
    assert.ok(r, '부모가 결과를 받는다');
    assert.equal(r!.is_error, true);
    assert.match(String(r!.content), /진전 없음/);
    const last = allMessages(h.db, s.id).filter((m) => m.role === 'assistant').at(-1)!;
    assert.match(JSON.stringify(last.content), /정리합니다/, '부모의 턴은 이어진다');
    assert.equal(listSessionAgents(h.db, s.id).find((i) => i.id === child.id)!.status, 'stalled');
  } finally {
    h.cleanup();
  }
});

test('둘 다 0이면 감시를 걸지 않는다', async () => {
  let release!: () => void;
  const h = harness([
    { tools: [{ name: 'delegate', input: { title: '일', task: 'x' } }] },
    { wait: () => new Promise<void>((r) => { release = r; }), text: '끝냈습니다' },
    { text: '받았습니다.' },
  ]);
  try {
    updateSettings(h.db, { delegate_stall_min: 0, delegate_max_min: 0 }, 'test');
    const s = h.session();
    h.say(s.id, '해줘');
    await h.until(() => h.seen.length === 2);
    assert.equal(liveSubWatches(), 0);
    assert.equal(checkSubWatches(Date.now() + 10_000 * MIN), 0);
    release();
    await h.settle();
    assert.match(String(results(h.db, s.id)[0]!.content), /끝냈습니다/);
  } finally {
    h.cleanup();
  }
});

test('멈춤 신호를 듣는 공급자: 자식 루프가 끝난 뒤에도 멈춘 까닭이 상태에 남고, 대화 상세의 하위 줄에 보인다', async () => {
  const h = harness([
    { tools: [{ name: 'delegate', input: { title: '조사', task: 'x' } }] },
    { delay: 3_600_000 },
    { text: '정리합니다.' },
  ]);
  try {
    const s = h.session();
    h.say(s.id, '해줘');
    await h.until(() => h.seen.length === 2);
    assert.equal(checkSubWatches(Date.now() + 11 * MIN), 1);
    await h.settle();
    const child = sessionDetail(h.db, s.id).children[0];
    await h.until(() => getSession(h.db, child.id).status_reason === '진전 없음으로 멈춤');
    const c = sessionDetail(h.db, s.id).children[0];
    assert.equal(c.stop, 'stall');
    assert.equal(typeof c.last_progress_at, 'number');
    assert.equal(childAgentStatus(c, '실패', c.last_progress_at + 3 * MIN), '진전 없음으로 멈춤 · 마지막 진전 3분 전');
    assert.equal(listSessionAgents(h.db, s.id).find((i) => i.id === child.id)!.status, 'stalled');
  } finally {
    h.cleanup();
  }
});

test('웹 하위 줄 상태: 도는 중이면 마지막 진전, 정상으로 끝난 것은 원래 이름표', () => {
  assert.equal(childAgentStatus({ status: 'running', last_progress_at: 0 }, '도는 중', 5 * MIN + 1), '도는 중 · 마지막 진전 5분 전');
  assert.equal(childAgentStatus({ status: 'idle', last_progress_at: 0 }, '쉬는 중', 5 * MIN), '쉬는 중');
  assert.equal(childAgentStatus({ status: 'error', stop: 'max', last_progress_at: 0 }, '실패', 0), '시간 상한으로 멈춤 · 마지막 진전 0분 전');
  assert.equal(childAgentStatus({ status: 'idle' }, '쉬는 중'), '쉬는 중');
});
