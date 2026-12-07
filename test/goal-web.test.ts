// 지속 목표 3/3(웹 · 서버 API): 목표 읽기 · 세우기 · 상한 · 끄기 · 다시 켜기 API, 입력칸 /goal(대화 · 초안), 위쪽 표시 · 기록 줄의 글.
// 임시 홈 · 가짜 모델 · 0번 포트의 서버만 쓴다. 실행기를 돌리지 않는다(목표가 넣은 요청은 큐에 남는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { world } from './helpers.ts';
import type { Db, Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { allMessages, createSession } from '../src/core/sessions.ts';
import { listEvents } from '../src/core/events.ts';
import { goalState, setGoal } from '../src/core/goal.ts';
import { GOAL_NO_SESSION_TEXT, GOAL_NONE_TEXT, GOAL_OFF_NONE_TEXT, goalShowText } from '../src/core/goal-text.ts';
import { parseCommand } from '../src/core/chat-commands.ts';
import { createApp } from '../src/server/server.ts';
import { SessionRunner, sessionBus } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import { inputAction, type SettingsState } from '../web/src/chatSettings.ts';
import { draftInput, newDraft, type DraftContext } from '../web/src/chatDraft.ts';
import { boardInputAction } from '../web/src/chatRollback.ts';
import { goalBannerView, goalRecordView, goalRequest, goalResultText, goalResumeText, goalTurnView, type GoalCommand, type GoalView } from '../web/src/chatGoal.ts';

function setup() {
  const w = world({ verify: [] });
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const agent = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'ask' }, 't');
  const { account: cx } = addAccount(w.db, { name: 'cx', runner: 'codex' }, 't');
  const codex = addProfile(w.db, { name: 'cx-agent', runner: 'codex', account: cx.id, permission_mode: 'ask' }, 't');
  return { ...w, agent, codex };
}

async function withApp(db: Db) {
  const app = createApp(db, { port: 0, webDir: join(db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const call = async (method: string, path: string, body?: unknown, opts: { origin?: boolean } = {}) => {
    const headers: Record<string, string> = { ...(opts.origin === false ? {} : { origin: base }), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) };
    const res = await fetch(base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any };
  };
  return { call, close: () => app.close() };
}

const goalRecords = (db: Db, id: string): Row[] => allMessages(db, id).filter((m) => m.kind === 'goal');

test('서버: 같은 출처가 아니면(Origin 없음) 목표 세우기 · 상한 · 끄기 · 다시 켜기를 거절하고 아무것도 바꾸지 않는다', async () => {
  const w = setup();
  const a = await withApp(w.db);
  try {
    const s = (await a.call('POST', '/api/sessions', { profile: w.agent.id })).json;
    for (const [path, body] of [[`/api/sessions/${s.id}/goal`, { text: '시험 통과' }], [`/api/sessions/${s.id}/goal`, { max: 5 }], [`/api/sessions/${s.id}/goal/off`, {}], [`/api/sessions/${s.id}/goal/resume`, {}]] as const) {
      const r = await a.call('POST', path, body, { origin: false });
      assert.equal(r.status, 403, path);
      assert.equal(r.json.error.code, 'origin_required');
    }
    assert.equal(goalState(w.db, s.id), null);
    assert.equal(goalRecords(w.db, s.id).length, 0);
    // 읽기는 Origin 없이도 된다.
    assert.equal((await a.call('GET', `/api/sessions/${s.id}/goal`, undefined, { origin: false })).status, 200);
  } finally {
    await a.close();
  }
});

test('서버: 세우기 → 처리자 user:web, 시작 요청이 큐에, 대화 상세 · GET …/goal에 횟수 · 판정 · 토큰', async () => {
  const w = setup();
  const a = await withApp(w.db);
  try {
    const s = (await a.call('POST', '/api/sessions', { profile: w.agent.id })).json;
    assert.equal((await a.call('GET', `/api/sessions/${s.id}`)).json.goal, null);
    assert.deepEqual((await a.call('GET', `/api/sessions/${s.id}/goal`)).json, { goal: null, runner: 'native' });
    const r = await a.call('POST', `/api/sessions/${s.id}/goal`, { text: '시험이 모두 통과할 때까지', max: 7 });
    assert.equal(r.status, 200);
    assert.equal(r.json.started, true);
    assert.equal(r.json.goal.max, 7);
    assert.equal(r.json.goal.set_by, 'user:web');
    assert.equal(w.db.get("SELECT count(*) AS n FROM turns WHERE session_id = ? AND goal = 1 AND status = 'queued'", s.id)!.n, 1);
    const rec = goalRecords(w.db, s.id);
    assert.equal(rec.length, 1);
    assert.equal(rec[0]!.meta.actor, 'user:web');
    assert.ok(listEvents(w.db, { limit: 200 }).some((e: Row) => e.type === 'goal.changed' && e.actor === 'user:web'));
    // 판정 · 토큰이 상태 읽기에 실린다(판정 결과는 코어가 쓴 것처럼 넣는다).
    w.db.run("UPDATE session_goals SET used = 2, last_verdict = 'not_done', last_reason = '시험 하나 실패', last_remaining = 'b.test 고치기' WHERE session_id = ?", s.id);
    w.db.run("INSERT INTO model_calls (session_id, model, purpose, input, output, cache_read, cache_write, ok, created_at) VALUES (?, 'fake-1', 'chat', 100, 20, 5, 0, 1, ?)", s.id, Date.now() + 1);
    w.db.run("INSERT INTO model_calls (session_id, model, purpose, input, output, cache_read, cache_write, ok, created_at) VALUES (?, 'fake-1', 'goal', 30, 5, 0, 0, 1, ?)", s.id, Date.now() + 1);
    for (const g of [(await a.call('GET', `/api/sessions/${s.id}`)).json.goal, (await a.call('GET', `/api/sessions/${s.id}/goal`)).json.goal]) {
      assert.equal(g.used, 2);
      assert.equal(g.max, 7);
      assert.equal(g.last_verdict, 'not_done');
      assert.equal(g.last_reason, '시험 하나 실패');
      assert.equal(g.last_remaining, 'b.test 고치기');
      assert.equal(g.tokens, 160);
      assert.equal(g.calls, 2);
      assert.equal(g.tokens_known, true);
      assert.equal(g.status, 'on');
    }
  } finally {
    await a.close();
  }
});

test('서버: 상한 바꾸기(before) · 끄기(기다리던 자동 요청을 뺀다) · 다시 켜기 · 잘못된 값 · 목표 없음 · 하위 대화', async () => {
  const w = setup();
  const a = await withApp(w.db);
  try {
    const s = (await a.call('POST', '/api/sessions', { profile: w.agent.id })).json;
    let r = await a.call('POST', `/api/sessions/${s.id}/goal`, { max: 5 });
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'no_goal');
    r = await a.call('POST', `/api/sessions/${s.id}/goal/off`, {});
    assert.equal(r.status, 200);
    assert.equal(r.json.goal, null);
    for (const bad of [{}, { text: 3 }, { text: '' }, { max: 0 }, { max: 101 }, { max: '5' }, { max: 2.5 }, { text: '목표', max: 'x' }]) {
      const b = await a.call('POST', `/api/sessions/${s.id}/goal`, bad);
      assert.equal(b.status, 400, JSON.stringify(bad));
    }
    assert.equal(goalState(w.db, s.id), null);
    await a.call('POST', `/api/sessions/${s.id}/goal`, { text: '목표 하나' });
    r = await a.call('POST', `/api/sessions/${s.id}/goal`, { max: 9 });
    assert.equal(r.status, 200);
    assert.equal(r.json.before, 20);
    assert.equal(r.json.goal.max, 9);
    r = await a.call('POST', `/api/sessions/${s.id}/goal/off`, {});
    assert.equal(r.json.goal.status, 'off');
    assert.equal(r.json.running, false);
    assert.equal(w.db.get("SELECT count(*) AS n FROM turns WHERE session_id = ? AND goal = 1 AND status = 'queued'", s.id)!.n, 0, '기다리던 시작 요청이 빠진다');
    r = await a.call('POST', `/api/sessions/${s.id}/goal/resume`, {});
    assert.equal(r.status, 200);
    assert.equal(r.json.goal.status, 'on');
    assert.equal(r.json.goal.text, '목표 하나');
    assert.equal(r.json.started, true);
    assert.equal(goalRecords(w.db, s.id).every((m) => m.meta.actor === 'user:web'), true);
    // 하위 대화에서는 세우지 못한다(코어의 거절이 그대로).
    const sub = createSession(w.db, { profile: w.agent.id, kind: 'sub', parent_id: s.id }, 'agent:x');
    r = await a.call('POST', `/api/sessions/${sub.id}/goal`, { text: '하위에서' });
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'not_chat');
    assert.equal(goalState(w.db, sub.id), null);
  } finally {
    await a.close();
  }
});

test('서버: CLI 실행기 대화면 GET …/goal의 runner로 토큰을 못 읽는다고 보인다', async () => {
  const w = setup();
  const a = await withApp(w.db);
  try {
    const s = createSession(w.db, { profile: w.codex.id }, 'user:web');
    setGoal(w.db, s.id, '코덱스 목표', 'user:web');
    const r = (await a.call('GET', `/api/sessions/${s.id}/goal`)).json;
    assert.equal(r.runner, 'codex');
    assert.match(goalResultText({ type: 'goal', action: 'show', text: null, max: null }, r), /쓴 토큰: 읽지 못함 — codex 실행기는 사용량을 알려 주지 않습니다/);
    // 도우미 프로필(native)의 판정이 한 번 성공해 판정 호출의 토큰만 남아도 전체 사용량처럼 보이지 않는다.
    w.db.run("INSERT INTO model_calls (session_id, model, purpose, input, output, cache_read, cache_write, ok, created_at) VALUES (?, 'fake-1', 'goal', 30, 5, 0, 0, 1, ?)", s.id, Date.now() + 1);
    const j = (await a.call('GET', `/api/sessions/${s.id}/goal`)).json;
    assert.equal(j.goal.judge_calls, 1);
    assert.equal(j.goal.judge_tokens, 35);
    const shown = goalResultText({ type: 'goal', action: 'show', text: null, max: null }, j);
    assert.match(shown, /쓴 토큰: 읽지 못함 — codex 실행기는 사용량을 알려 주지 않습니다 \(판정 호출 1번의 35만 읽음\)/);
    assert.doesNotMatch(shown, /모델 호출 1번/);
    const banner = (await a.call('GET', `/api/sessions/${s.id}`)).json;
    assert.equal(goalBannerView(banner.goal, 'codex')!.lines[2], '쓴 토큰 읽지 못함 — codex 실행기는 사용량을 알려 주지 않습니다 (판정 호출 1번의 35만 읽음)');
  } finally {
    await a.close();
  }
});

// ───────────────────────── 웹 입력칸 ─────────────────────────

const settings = (over: Partial<SettingsState> = {}): SettingsState => ({
  session_id: 's1', kind: 'chat', project: null, cwd: '/w', profile: { id: 'p1', name: 'agent', runner: 'native' }, model: null, permission_mode: 'ask', next_mode: null,
  started: true, busy: false, blocked: { project: null, profile: null, permission_mode: null }, ...over,
});

test('웹 입력칸(대화): /goal 갈래마다 목표 할 일 — 보내지 않는다, 잘못된 상한은 CLI와 같은 오류', () => {
  const ctx = { settings: settings(), projects: [], profiles: [] };
  assert.deepEqual(inputAction('/goal', ctx), { kind: 'goal', command: { type: 'goal', action: 'show', text: null, max: null } });
  assert.deepEqual(inputAction('/goal off', ctx), { kind: 'goal', command: { type: 'goal', action: 'off', text: null, max: null } });
  assert.deepEqual(inputAction('/goal 시험 통과까지', ctx), { kind: 'goal', command: { type: 'goal', action: 'set', text: '시험 통과까지', max: null } });
  assert.deepEqual(inputAction('/goal --max 5', ctx), { kind: 'goal', command: { type: 'goal', action: 'max', text: null, max: 5 } });
  assert.deepEqual(inputAction('/goal --max 5 문서 고치기', ctx), { kind: 'goal', command: { type: 'goal', action: 'set', text: '문서 고치기', max: 5 } });
  const bad = inputAction('/goal --max 0', ctx);
  assert.equal(bad.kind, 'error');
  assert.equal((bad as { message: string }).message, (parseCommand('/goal --max 0') as { message: string }).message);
  // 도는 중에도 받는다(도는 요청이 끝나면 판정 — 코어).
  assert.equal(inputAction('/goal 목표', { ...ctx, busy: true }).kind, 'goal');
  assert.deepEqual(inputAction('//goal 글', ctx), { kind: 'send', text: '/goal 글' });
});

test('웹 요청 · 결과 글: 갈래마다 경로와 본문, iris chat과 같은 문구(멈춤은 멈춤 단추)', () => {
  const cmd = (line: string) => parseCommand(line) as GoalCommand;
  assert.deepEqual(goalRequest('s1', cmd('/goal')), { method: 'GET', path: '/api/sessions/s1/goal' });
  assert.deepEqual(goalRequest('s1', cmd('/goal off')), { method: 'POST', path: '/api/sessions/s1/goal/off', body: {} });
  assert.deepEqual(goalRequest('s1', cmd('/goal --max 3')), { method: 'POST', path: '/api/sessions/s1/goal', body: { max: 3 } });
  assert.deepEqual(goalRequest('s1', cmd('/goal --max 3 글')), { method: 'POST', path: '/api/sessions/s1/goal', body: { text: '글', max: 3 } });
  assert.deepEqual(goalRequest('s1', cmd('/goal 글')), { method: 'POST', path: '/api/sessions/s1/goal', body: { text: '글' } });
  const g = view({ text: '시험 통과', max: 20 });
  assert.equal(goalResultText(cmd('/goal 시험 통과'), { goal: g, started: true }), '지속 목표 세움(자동 이어 가기 상한 20번): 시험 통과\n지금 시작합니다 — 답이 끝날 때마다 판정하고, 안 끝났으면 스스로 이어 보냅니다. 멈춤: 멈춤 단추 · 끄기: /goal off');
  assert.equal(goalResultText(cmd('/goal 시험 통과'), { goal: g, started: false }), '지속 목표 세움(자동 이어 가기 상한 20번): 시험 통과\n지금 도는 요청이 끝나면 판정합니다.');
  assert.equal(goalResultText(cmd('/goal --max 5'), { goal: view({ max: 5, used: 2 }), before: 20 }), '지속 목표의 자동 이어 가기 상한 20 → 5번 (이어 간 횟수 2)');
  assert.equal(goalResultText(cmd('/goal --max 5'), { goal: view({ max: 5 }), before: 5 }), '상한: 이미 5번');
  assert.equal(goalResultText(cmd('/goal off'), { goal: view({ status: 'off' }), running: true }), '지속 목표 끔 — 자동으로 이어 가지 않습니다. 지금 도는 자동 요청은 끝까지 돕니다(바로 멈추려면 멈춤 단추).');
  assert.equal(goalResultText(cmd('/goal off'), { goal: null }), GOAL_OFF_NONE_TEXT);
  assert.equal(goalResultText(cmd('/goal'), { goal: null, runner: 'native' }), GOAL_NONE_TEXT);
  assert.equal(goalResultText(cmd('/goal'), { goal: g, runner: 'native' }), goalShowText(g, null));
  assert.match(goalResumeText({ goal: g, started: true }), /^지속 목표 다시 켬\(자동 이어 가기 상한 20번\): 시험 통과\n지금 시작합니다/);
});

test('웹 입력칸(초안): /goal <글>은 대화를 만들고 세우는 할 일, 보기 · 끄기 · 상한은 iris chat과 같은 안내, 파일과 함께는 거절', () => {
  const ctx: DraftContext = { defaults: { project: null, cwd: '/w', profile: { id: 'p1', name: 'agent', runner: 'native' }, permission_mode: 'ask' }, projects: [], profiles: [{ id: 'p1', name: 'agent', runner: 'native' }] };
  const d = newDraft(null);
  assert.deepEqual(draftInput('/goal 시험 통과', d, ctx), { kind: 'goal', text: '시험 통과', max: null });
  assert.deepEqual(draftInput('/goal --max 4 시험 통과', d, ctx), { kind: 'goal', text: '시험 통과', max: 4 });
  assert.deepEqual(draftInput('/goal', d, ctx), { kind: 'info', message: GOAL_NO_SESSION_TEXT });
  assert.deepEqual(draftInput('/goal off', d, ctx), { kind: 'error', message: GOAL_NO_SESSION_TEXT });
  assert.deepEqual(draftInput('/goal --max 4', d, ctx), { kind: 'error', message: GOAL_NO_SESSION_TEXT });
  assert.equal(draftInput('/goal 시험 통과', d, ctx, true).kind, 'error');
  // 기본값을 읽기 전에는 보내지 않는다(첫 메시지와 같다).
  const loading: DraftContext = { ...ctx, defaults: { ...ctx.defaults, project: { id: 'x', name: 'x' } } };
  assert.equal(draftInput('/goal 시험 통과', { ...d, project: 'other' }, loading).kind, 'error');
});

// ───────────────────────── 위쪽 표시 · 기록 줄 ─────────────────────────

function view(over: Partial<GoalView> = {}): GoalView {
  return {
    session_id: 's1', text: '시험 통과', status: 'on', max: 20, used: 0, last_verdict: null, last_reason: null, last_remaining: null, same_count: 0, stop_code: null, stop_reason: null,
    pending: false, waiting: null, waiting_until: null, set_by: 'user:web', started_at: 1, updated_at: 1, tokens: 0, calls: 0, tokens_known: true, judge_tokens: 0, judge_calls: 0, ...over,
  };
}

test('위쪽 표시: 켜짐(횟수 / 상한 · 판정 · 토큰) · 멈춤(까닭 · 다시 이어 가기) · 꺼짐이나 없음이면 없음 · CLI 실행기는 토큰을 못 읽는다고', () => {
  assert.equal(goalBannerView(null, 'native'), null);
  assert.equal(goalBannerView(view({ status: 'off' }), 'native'), null);
  const on = goalBannerView(view({ used: 3, max: 10, last_verdict: 'not_done', last_reason: '하나 남음', last_remaining: 'c 고치기', tokens: 1234, calls: 2, pending: true }), 'native')!;
  assert.equal(on.status, 'info');
  assert.equal(on.title, '지속 목표 켜짐 — 시험 통과');
  assert.deepEqual(on.lines, ['자동 이어 가기 3 / 10번 · 판정 기다리는 중', '마지막 판정: 안 끝남 — 하나 남음 (남은 일: c 고치기)', '쓴 토큰 1,234 (모델 호출 2번)']);
  assert.equal(on.canResume, false);
  const cli = goalBannerView(view(), 'claude')!;
  assert.equal(cli.lines[2], '쓴 토큰 읽지 못함 — claude 실행기는 사용량을 알려 주지 않습니다');
  // CLI 실행기: 판정 호출만 있거나 실행기 요청의 사용량이 비었으면 전체를 읽지 못했다고, 실행기가 사용량을 알려 줬으면 그 합을.
  assert.equal(goalBannerView(view({ tokens: 35, calls: 1, judge_tokens: 35, judge_calls: 1 }), 'claude')!.lines[2], '쓴 토큰 읽지 못함 — claude 실행기는 사용량을 알려 주지 않습니다 (판정 호출 1번의 35만 읽음)');
  assert.equal(goalBannerView(view({ tokens: 35, calls: 2, tokens_known: false, judge_tokens: 35, judge_calls: 1 }), 'claude')!.lines[2], '쓴 토큰 읽지 못함 — claude 실행기는 사용량을 알려 주지 않습니다 (판정 호출 1번의 35만 읽음)');
  assert.equal(goalBannerView(view({ tokens: 1035, calls: 2, judge_tokens: 35, judge_calls: 1 }), 'claude')!.lines[2], '쓴 토큰 1,035 (모델 호출 2번)');
  const stopped = goalBannerView(view({ status: 'paused', stop_code: 'stuck', stop_reason: '같은 남은 일이 3번 내리 나와 나아가지 못함: c 고치기', used: 4 }), 'native')!;
  assert.equal(stopped.status, 'warning');
  assert.equal(stopped.title, '지속 목표 멈춤 — 시험 통과');
  assert.equal(stopped.lines[0], '까닭: 같은 남은 일이 3번 내리 나와 나아가지 못함: c 고치기');
  assert.equal(stopped.canResume, true);
  assert.equal(goalBannerView(view({ status: 'paused', stop_code: 'done', stop_reason: '목표를 이룸: 다 통과' }), 'native')!.status, 'success');
  assert.ok(goalBannerView(view({ text: '가'.repeat(200) }), 'native')!.title.endsWith('…'));
});

test('기록 줄: 판정 · 멈춤 · 세움을 알아볼 수 있게, 목표가 넣은 요청은 사용자의 말과 다르게', () => {
  assert.equal(goalRecordView({ kind: 'normal' }, '[하네스] x'), null);
  assert.deepEqual(goalRecordView({ kind: 'goal', meta: { action: 'judged', verdict: 'not_done', applied: true } }, '[하네스] 목표 판정: 안 끝남 — 하나 남음'), { badge: '목표 판정 · 안 끝남', variant: 'neutral', text: '목표 판정: 안 끝남 — 하나 남음' });
  assert.equal(goalRecordView({ kind: 'goal', meta: { action: 'judged', verdict: 'done', applied: false } }, '[하네스] …')!.variant, 'neutral');
  assert.equal(goalRecordView({ kind: 'goal', meta: { action: 'judged', verdict: 'unreadable' } }, '[하네스] …')!.badge, '목표 판정 · 읽지 못함');
  assert.deepEqual(goalRecordView({ kind: 'goal', meta: { action: 'stop', code: 'done' } }, '[하네스] 지속 목표 멈춤 — 목표를 이룸'), { badge: '목표 멈춤', variant: 'success', text: '지속 목표 멈춤 — 목표를 이룸' });
  assert.equal(goalRecordView({ kind: 'goal', meta: { action: 'set' } }, '[하네스] 지속 목표 세움')!.badge, '지속 목표');
  // 코어가 실제로 남기는 글로 본다.
  const w = setup();
  const s = createSession(w.db, { profile: w.agent.id }, 'user:web');
  setGoal(w.db, s.id, '시험 통과', 'user:web');
  const start = String(w.db.get('SELECT input FROM turns WHERE session_id = ? AND goal = 1', s.id)!.input);
  assert.deepEqual(goalTurnView(start), { badge: '지속 목표 — 하네스가 넣은 요청', variant: 'neutral', text: '시작 — 시험 통과' });
  const rec = goalRecords(w.db, s.id)[0]!;
  assert.equal(goalRecordView(rec, rec.content[0].text)!.text, '지속 목표 세움(자동 이어 가기 상한 20번): 시험 통과');
  const cont = '[하네스] 지속 목표를 이어 간다(자동 이어 가기 2/20). 사용자가 세운 목표에서 하네스가 넣은 요청이다.\n목표: 시험 통과\n남은 일(판정): c 고치기\n\n이어서 하라.';
  assert.deepEqual(goalTurnView(cont), { badge: '지속 목표 — 하네스가 넣은 요청', variant: 'neutral', text: '자동 이어 가기 2/20 — 남은 일: c 고치기' });
  assert.equal(goalTurnView('그냥 글'), null);
});

test('판정이 끝나면 기존 대화 화면 갱신 길(세션 실시간 이벤트)로 알린다 — 브라우저가 열려 있으면 멈춤 · 판정이 바로 보이게', async () => {
  const w = setup();
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [] });
  const s = createSession(w.db, { profile: w.agent.id, permission_mode: 'auto' }, 'user:web');
  setFakeScript(w.agent.account_id, [{ text: '다 했습니다' }, { text: '판정: 끝남\n까닭: 일을 모두 함' }]);
  const seen: Row[] = [];
  const on = (ev: Row) => seen.push(ev);
  sessionBus.on(s.id, on);
  try {
    const r = setGoal(w.db, s.id, '일 끝내기', 'user:web');
    await runner.run(r.turn!);
    assert.equal(goalState(w.db, s.id)!.stop_code, 'done');
    const at = seen.findIndex((e) => e.type === 'goal');
    assert.ok(at >= 0, '판정 뒤 goal 이벤트');
    assert.ok(seen.findIndex((e) => e.type === 'assistant') < at, '답이 저장된 뒤에 온다');
  } finally {
    sessionBus.off(s.id, on);
  }
});

test('보드 창 입력칸: /goal은 메시지로 보내지 않고 목표 할 일, 잘못된 상한은 오류', () => {
  assert.deepEqual(boardInputAction('/goal 시험 통과', false), { kind: 'goal', command: { type: 'goal', action: 'set', text: '시험 통과', max: null } });
  assert.deepEqual(boardInputAction('/goal off', true), { kind: 'goal', command: { type: 'goal', action: 'off', text: null, max: null } });
  assert.equal(boardInputAction('/goal --max x', false).kind, 'error');
  assert.deepEqual(boardInputAction('그냥 글', false), { kind: 'send', text: '그냥 글' });
});
