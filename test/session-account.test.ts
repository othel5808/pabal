// 대화 상세의 "이 대화의 계정": 마지막으로 쓴 계정(없으면 프로필의 기본 계정)과 그 계정의 상태 · 한도. 이미 있는 기록만 읽는다.
// 시간은 고정한 nowMs를 넘겨 시험한다(시간에 기대지 않는다). 계정 이름 · 값은 지어낸 것이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { world, type World } from './helpers.ts';
import { addAccount, addProfile, setAccountState } from '../src/core/config.ts';
import { createSession } from '../src/core/sessions.ts';
import { recordModelCall, recordRateLimits, sessionAccount } from '../src/core/usage.ts';
import { createApp } from '../src/server/server.ts';

const NOW = 1_800_000_000_000;
const H = 3_600_000;
const D = 86_400_000;

function setup(): World & { a: any; b: any; prof: any } {
  const w = world({ verify: [] });
  const { account: a } = addAccount(w.db, { name: 'claude-made-a', runner: 'claude', identity: 'someone@example.test', config_dir: '/tmp/example/claude-a' }, 't');
  const { account: b } = addAccount(w.db, { name: 'claude-made-b', runner: 'claude' }, 't');
  const prof = addProfile(w.db, { name: 'chatty', runner: 'claude', account: a.id, fallback_accounts: [b.id], model: 'opus-made' }, 't');
  return { ...w, a, b, prof };
}

test('프로필 계정 · 관측 없음: source profile, not_observed', () => {
  const w = setup();
  try {
    const s = createSession(w.db, { profile: w.prof.id }, 't');
    assert.deepEqual(sessionAccount(w.db, s.id, NOW), { id: w.a.id, name: 'claude-made-a', runner: 'claude', source: 'profile', last_call_at: null, state: null, limits: { kind: 'not_observed' } });
  } finally {
    w.cleanup();
  }
});

test('관측 있음: observed와 두 창. 초기화가 지난 관측만 있으면 not_observed', () => {
  const w = setup();
  try {
    const s = createSession(w.db, { profile: w.prof.id }, 't');
    recordRateLimits(w.db, w.a.id, [
      { window: 'five_hour', utilization: 0.31, resets_at: NOW + 2 * H, status: 'allowed', observed_at: NOW - 1000 },
      { window: 'seven_day', utilization: 0.72, resets_at: NOW + 3 * D, status: 'allowed_warning', observed_at: NOW - 1000 },
    ]);
    assert.deepEqual(sessionAccount(w.db, s.id, NOW)!.limits, {
      kind: 'observed',
      five_hour: { utilization: 0.31, remaining_pct: 69, resets_at: NOW + 2 * H, status: 'allowed', observed_at: NOW - 1000 },
      seven_day: { utilization: 0.72, remaining_pct: 28, resets_at: NOW + 3 * D, status: 'allowed_warning', observed_at: NOW - 1000 },
    });
    // 5시간 창은 초기화가 지났다 → 그 창만 null
    assert.deepEqual(sessionAccount(w.db, s.id, NOW + 2 * H + 1)!.limits, {
      kind: 'observed',
      five_hour: null,
      seven_day: { utilization: 0.72, remaining_pct: 28, resets_at: NOW + 3 * D, status: 'allowed_warning', observed_at: NOW - 1000 },
    });
    assert.deepEqual(sessionAccount(w.db, s.id, NOW + 4 * D)!.limits, { kind: 'not_observed' });
  } finally {
    w.cleanup();
  }
});

test('마지막으로 쓴 계정: 대체 계정 B로 호출했으면 B, source last_call', () => {
  const w = setup();
  try {
    const s = createSession(w.db, { profile: w.prof.id }, 't');
    const other = createSession(w.db, { profile: w.prof.id }, 't');
    recordModelCall(w.db, { account_id: w.a.id, session_id: s.id, model: 'opus-made', purpose: 'chat', ok: true });
    recordModelCall(w.db, { account_id: w.b.id, session_id: s.id, model: 'opus-made', purpose: 'chat', ok: false });
    recordModelCall(w.db, { account_id: null, session_id: s.id, model: 'opus-made', purpose: 'chat', ok: true });
    recordModelCall(w.db, { account_id: w.a.id, session_id: other.id, model: 'opus-made', purpose: 'chat', ok: true });
    const last = w.db.get('SELECT created_at FROM model_calls WHERE session_id = ? AND account_id = ?', s.id, w.b.id)!.created_at;
    const r = sessionAccount(w.db, s.id, NOW)!;
    assert.equal(r.id, w.b.id);
    assert.equal(r.name, 'claude-made-b');
    assert.equal(r.source, 'last_call');
    assert.equal(r.last_call_at, last);
    assert.equal(sessionAccount(w.db, other.id, NOW)!.id, w.a.id, '다른 대화의 호출은 섞이지 않는다');
  } finally {
    w.cleanup();
  }
});

test('상태: 모델 * 또는 대화의 모델에서 가장 무거운 것, 사유 글은 싣지 않는다', () => {
  const w = setup();
  try {
    const s = createSession(w.db, { profile: w.prof.id }, 't');
    setAccountState(w.db, w.a.id, 'other-model-made', { status: 'auth_blocked', reason: '다른 모델 사유-made' }, 't');
    assert.equal(sessionAccount(w.db, s.id, NOW)!.state, null, '다른 모델 이름의 상태만 있으면 null');
    setAccountState(w.db, w.a.id, 'opus-made', { status: 'probe', reason: '시험 사유-made' }, 't');
    setAccountState(w.db, w.a.id, '*', { status: 'limited', reason: '한도 사유-made', evidence: '증거-made', release_at: NOW + H }, 't');
    const r = sessionAccount(w.db, s.id, NOW)!;
    assert.deepEqual(r.state, { status: 'limited', release_at: NOW + H });
    const text = JSON.stringify(r);
    assert.ok(!text.includes('사유-made') && !text.includes('증거-made'), text);
  } finally {
    w.cleanup();
  }
});

test('codex는 관측 전 not_observed · 관측 뒤 observed, shell은 unknown, native + 공급자 머리글은 provider, 머리글 없는 native는 unknown, 계정 없는 프로필은 null', () => {
  const w = setup();
  try {
    const { account: cx } = addAccount(w.db, { name: 'codex-made', runner: 'codex' }, 't');
    const cxp = addProfile(w.db, { name: 'cx', runner: 'codex', account: cx.id }, 't');
    const cs = createSession(w.db, { profile: cxp.id }, 't');
    assert.deepEqual(sessionAccount(w.db, cs.id, NOW)!.limits, { kind: 'not_observed' });
    recordRateLimits(w.db, cx.id, [{ window: 'five_hour', utilization: 0.11, resets_at: NOW + H, status: null, observed_at: NOW - 1000 }]);
    assert.deepEqual(sessionAccount(w.db, cs.id, NOW)!.limits, { kind: 'observed', five_hour: { utilization: 0.11, remaining_pct: 89, resets_at: NOW + H, status: null, observed_at: NOW - 1000 }, seven_day: null });

    const { account: sh } = addAccount(w.db, { name: 'shell-made', runner: 'shell', command: 'true' } as any, 't');
    // shell 프로필로는 대화를 만들 수 없어, 대화의 마지막 호출 계정으로 shell 계정을 가리킨다
    const ss = createSession(w.db, { profile: w.prof.id }, 't');
    recordModelCall(w.db, { account_id: sh.id, session_id: ss.id, model: 'shell', purpose: 'chat', ok: true });
    const shr = sessionAccount(w.db, ss.id, NOW)!;
    assert.equal(shr.runner, 'shell');
    assert.deepEqual(shr.limits, { kind: 'unknown' });

    const { account: nv } = addAccount(w.db, { name: 'native-made', runner: 'native', provider: 'fake' }, 't');
    const nvp = addProfile(w.db, { name: 'nv', runner: 'native', account: nv.id, model: 'fake-1' }, 't');
    const ns = createSession(w.db, { profile: nvp.id }, 't');
    assert.deepEqual(sessionAccount(w.db, ns.id, NOW)!.limits, { kind: 'unknown' });
    recordModelCall(w.db, { account_id: nv.id, session_id: ns.id, model: 'fake-1', purpose: 'chat', ok: true, limits: { requests_remaining: 90, requests_limit: 100, tokens_remaining: 5000 } });
    const measured = w.db.get('SELECT measured_at FROM account_limits WHERE account_id = ?', nv.id)!.measured_at;
    assert.deepEqual(sessionAccount(w.db, ns.id, NOW)!.limits, { kind: 'provider', requests_remaining: 90, requests_limit: 100, tokens_remaining: 5000, tokens_limit: null, measured_at: measured });

    const bare = addProfile(w.db, { name: 'bare', runner: 'claude' }, 't');
    assert.equal(sessionAccount(w.db, createSession(w.db, { profile: bare.id }, 't').id, NOW), null);
  } finally {
    w.cleanup();
  }
});

test('agy: 관측 전 not_observed, 묶음 관측 뒤 observed + 대화 모델에 맞는 active_group(모델 없으면 생략)', () => {
  const w = setup();
  try {
    const { account: ag } = addAccount(w.db, { name: 'agy-made', runner: 'agy' }, 't');
    const bare = addProfile(w.db, { name: 'ag', runner: 'agy', account: ag.id }, 't');
    const gem = addProfile(w.db, { name: 'ag-gem', runner: 'agy', account: ag.id, model: 'gemini-x' }, 't');
    const none = createSession(w.db, { profile: bare.id }, 't');
    assert.deepEqual(sessionAccount(w.db, none.id, NOW)!.limits, { kind: 'not_observed' });

    const wk = { utilization: 0.51, remaining_pct: 49, resets_at: NOW + 3 * D, status: null, observed_at: NOW - 1000 };
    const unused = { utilization: 0, remaining_pct: 100, resets_at: null, status: null, observed_at: NOW - 1000 };
    recordRateLimits(w.db, ag.id, [
      { window: 'gemini:seven_day', utilization: 0.51, resets_at: NOW + 3 * D, status: null, observed_at: NOW - 1000 },
      { window: 'claude_gpt:five_hour', utilization: 0, resets_at: 0, status: null, observed_at: NOW - 1000 },
    ]);
    const groups = [
      { id: 'gemini', label: 'Gemini', five_hour: null, seven_day: wk },
      { id: 'claude_gpt', label: 'Claude · GPT', five_hour: unused, seven_day: null },
    ];
    assert.deepEqual(sessionAccount(w.db, none.id, NOW)!.limits, { kind: 'observed', five_hour: null, seven_day: null, groups }, '모델이 없으면 active_group 없음');
    // 프로필의 모델(gemini-x)
    assert.deepEqual(sessionAccount(w.db, createSession(w.db, { profile: gem.id }, 't').id, NOW)!.limits, { kind: 'observed', five_hour: null, seven_day: null, groups, active_group: 'gemini' });
    // 대화의 모델이 프로필보다 앞선다
    for (const model of ['claude-x', 'gpt-x']) {
      const s = createSession(w.db, { profile: gem.id }, 't');
      w.db.run('UPDATE sessions SET model = ? WHERE id = ?', model, s.id);
      assert.equal(sessionAccount(w.db, s.id, NOW)!.limits.active_group, 'claude_gpt', model);
    }
    // 묶음이 관측되지 않은 모델은 active_group 없음
    const other = createSession(w.db, { profile: bare.id }, 't');
    w.db.run("UPDATE sessions SET model = 'mystery-x' WHERE id = ?", other.id);
    assert.ok(!('active_group' in sessionAccount(w.db, other.id, NOW)!.limits));
  } finally {
    w.cleanup();
  }
});

test('API: GET /api/sessions/:id에 account가 실리고 메일 주소 · 로그인 폴더는 없다', async () => {
  const w = setup();
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  try {
    const s = createSession(w.db, { profile: w.prof.id }, 't');
    const { port } = await app.listen();
    const res = await fetch(`http://127.0.0.1:${port}/api/sessions/${s.id}`);
    assert.equal(res.status, 200);
    const text = await res.text();
    const json = JSON.parse(text);
    assert.equal(json.id, s.id, '기존 키는 그대로');
    assert.ok('settings' in json && 'handoffs' in json);
    assert.deepEqual(json.account, { id: w.a.id, name: 'claude-made-a', runner: 'claude', source: 'profile', last_call_at: null, state: null, limits: { kind: 'not_observed' } });
    assert.ok(!text.includes('someone@example.test'), '메일 주소 없음');
    assert.ok(!text.includes('/tmp/example/claude-a'), '로그인 폴더 없음');
  } finally {
    await app.close();
    w.cleanup();
  }
});
