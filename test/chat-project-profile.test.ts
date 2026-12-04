// 대화 설정 ②: 첫 메시지 전에만 프로젝트 · 프로필을 바꾸고, 뒤에는 발췌를 들고 새 대화로 이어 간다. /명령 해석, API, CLI 명령.
// 턴 · 넘긴 일 · 프로세스 · Discord 묶음은 DB에 직접 만들어 시험한다(시간에 기대지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { world, makeRepo, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile, addProject } from '../src/core/config.ts';
import { addMessage, allMessages, createSession, enqueueTurn, getSession, patchSession } from '../src/core/sessions.ts';
import { changeSessionSettings, checkModelName, continueSession, defaultChatProfile, sessionStarted, settingsState } from '../src/core/session-settings.ts';
import { buildCarry, carryPrefix } from '../src/core/session-carry.ts';
import { COMMAND_HELP, parseCommand } from '../src/core/chat-commands.ts';
import { SessionRunner } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import { createApp } from '../src/server/server.ts';
import { chatCommand, createFromDraft, draftCommand, startDraft } from '../src/cli/chat.ts';
import { now } from '../src/core/util.ts';

interface H extends World {
  acc: Row;
  agent: Row; // native, auto
  careful: Row; // native, ask
  other: Row; // 두 번째 프로젝트
  chat: (extra?: Row) => Row;
}

function setup(): H {
  const w = world({ verify: [] });
  const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const agent = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: 'auto' }, 't');
  const careful = addProfile(w.db, { name: 'careful', runner: 'native', account: acc.id, model: 'fake-2', permission_mode: 'ask' }, 't');
  const other = addProject(w.db, { name: 'other', path: makeRepo(), merge_policy: 'auto' }, 't');
  return { ...w, acc, agent, careful, other, chat: (extra = {}) => createSession(w.db, { profile: agent.id, project: 'demo', ...extra }, 'user:test') };
}

const records = (h: H, sid: string) => allMessages(h.db, sid).filter((m) => m.kind === 'setting');
const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return `${(e as Row).status}:${(e as Row).code}`;
  }
  return 'ok';
};

// ───────────── 기본 프로필 ─────────────

test('defaultChatProfile: 대화용 실행기만, 프로젝트 기본 프로필이 대화용이면 그것, 아니면 native 먼저 · 오래된 것 먼저. 없으면 null', () => {
  const w = world();
  try {
    // world의 프로젝트 기본 프로필(worker)은 fake 실행기라 대화에 못 쓴다.
    assert.equal(defaultChatProfile(w.db, null), null);
    assert.equal(defaultChatProfile(w.db, 'demo'), null);
    const cl = addProfile(w.db, { name: 'cl', runner: 'claude' }, 't');
    assert.equal(defaultChatProfile(w.db, null)!.id, cl.id);
    const { account } = addAccount(w.db, { name: 'm', runner: 'native', provider: 'fake' }, 't');
    const nat = addProfile(w.db, { name: 'nat', runner: 'native', account: account.id, model: 'x' }, 't');
    assert.equal(defaultChatProfile(w.db, null)!.id, nat.id, 'native 먼저');
    w.db.run('UPDATE projects SET default_profile_id = ? WHERE name = ?', cl.id, 'demo');
    assert.equal(defaultChatProfile(w.db, 'demo')!.id, cl.id, '프로젝트 기본 프로필이 대화용이면 그것');
  } finally {
    w.cleanup();
  }
});

// ───────────── 첫 메시지 전 프로젝트 바꾸기 ─────────────

test('첫 메시지 전 프로젝트 바꾸기: project_id · cwd · system · state.allow, 기록 한 줄. "-"면 기본 작업 공간', () => {
  const h = setup();
  try {
    const s = h.chat();
    patchSession(h.db, s.id, { system: '옛 지침', state: { allow: ['bash:ls'], keep: 1 } });
    assert.equal(sessionStarted(h.db, s.id), false);
    const r = changeSessionSettings(h.db, s.id, { project: 'other' }, 'user:web');
    const a = getSession(h.db, s.id);
    assert.equal(a.project_id, h.other.id);
    assert.equal(a.cwd, h.other.path);
    assert.equal(a.system, '');
    assert.equal(a.state.allow, undefined, '허용 기억은 옛 폴더 기준이라 비운다');
    assert.equal(a.state.keep, 1);
    assert.deepEqual(r.changes.map((c) => c.field), ['project']);
    const rec = records(h, s.id);
    assert.equal(rec.length, 1);
    assert.equal(rec[0]!.active, 0);
    assert.equal(rec[0]!.meta.actor, 'user:web');
    assert.deepEqual(rec[0]!.meta.changes.map((c: Row) => [c.field, c.from, c.to, c.from_label, c.to_label]), [['project', h.project.id, h.other.id, 'demo', 'other']]);
    assert.match((rec[0]!.content as Row[])[0]!.text, /프로젝트 demo → other · 웹에서/);

    changeSessionSettings(h.db, s.id, { project: '-' }, 'user:cli');
    const b = getSession(h.db, s.id);
    assert.equal(b.project_id, null);
    assert.equal(b.cwd, `${h.db.home}/workspace`);
    assert.equal(records(h, s.id).at(-1)!.meta.changes[0].to_label, '기본 작업 공간');
    // 같은 값이면 기록하지 않는다.
    changeSessionSettings(h.db, s.id, { project: null }, 'user:cli');
    assert.equal(records(h, s.id).length, 2);
  } finally {
    h.cleanup();
  }
});

test('턴이 생긴 뒤에는 409 started / profile_started. 승인 방식 · 제목은 그대로 바꿀 수 있다', () => {
  const h = setup();
  try {
    const s = h.chat();
    const t = enqueueTurn(h.db, s.id, '안녕', 'user:test');
    h.db.run("UPDATE turns SET status = 'done' WHERE id = ?", t.id);
    assert.equal(sessionStarted(h.db, s.id), true);
    assert.equal(code(() => changeSessionSettings(h.db, s.id, { project: 'other' }, 'user:web')), '409:started');
    assert.equal(code(() => changeSessionSettings(h.db, s.id, { profile: 'careful' }, 'user:web')), '409:profile_started');
    assert.equal(getSession(h.db, s.id).project_id, h.project.id);
    const r = changeSessionSettings(h.db, s.id, { permission_mode: 'plan', title: '새 제목' }, 'user:web');
    assert.equal(r.mode_change, 'now');
    assert.equal(getSession(h.db, s.id).title, '새 제목');
    // 막힌 요청은 함께 온 다른 칸도 바꾸지 않는다.
    assert.equal(code(() => changeSessionSettings(h.db, s.id, { project: 'other', permission_mode: 'auto' }, 'user:web')), '409:started');
    assert.equal(getSession(h.db, s.id).permission_mode, 'plan');
  } finally {
    h.cleanup();
  }
});

test('막는 조건 각각: busy · open_handoff · procs_running · discord_bound · not_chat', () => {
  const h = setup();
  try {
    const busy = h.chat();
    h.db.run("UPDATE sessions SET status = 'running' WHERE id = ?", busy.id);
    assert.equal(code(() => changeSessionSettings(h.db, busy.id, { project: 'other' }, 'user:web')), '409:busy');
    assert.equal(code(() => changeSessionSettings(h.db, busy.id, { profile: 'careful' }, 'user:web')), '409:busy');

    const ho = h.chat();
    const peer = h.chat();
    h.db.run("INSERT INTO handoffs (id, from_session, to_session, task, status, created_at) VALUES ('h1', ?, ?, '일', 'open', ?)", peer.id, ho.id, now());
    assert.equal(code(() => changeSessionSettings(h.db, ho.id, { project: 'other' }, 'user:web')), '409:open_handoff');

    const pr = h.chat();
    h.db.run("INSERT INTO procs (id, session_id, command, cwd, status, log_path, started_at) VALUES ('p1', ?, 'sleep 9', ?, 'running', '/dev/null', ?)", pr.id, pr.cwd, now());
    assert.equal(code(() => changeSessionSettings(h.db, pr.id, { profile: 'careful' }, 'user:web')), '409:procs_running');

    const dc = h.chat();
    h.db.run("INSERT INTO channel_sessions (platform, channel_id, session_id, updated_at) VALUES ('discord', 'c1', ?, ?)", dc.id, now());
    assert.equal(code(() => changeSessionSettings(h.db, dc.id, { project: 'other' }, 'user:web')), '409:discord_bound');

    const sub = h.chat({ kind: 'sub', parent_id: busy.id });
    assert.equal(code(() => changeSessionSettings(h.db, sub.id, { project: 'other' }, 'user:web')), '409:not_chat');

    // 화면용 상태에도 같은 이유가 실린다.
    const st = settingsState(h.db, dc.id);
    assert.equal(st.blocked.project.code, 'discord_bound');
    assert.equal(st.blocked.profile.code, 'discord_bound');
    assert.equal(st.blocked.permission_mode, null);
    assert.equal(settingsState(h.db, h.chat().id).blocked.project, null);
    // 대화용이 아닌 프로필로는 바꾸지 않는다.
    const s = h.chat();
    assert.equal(code(() => changeSessionSettings(h.db, s.id, { profile: 'worker' }, 'user:web')), '409:no_profile');
  } finally {
    h.cleanup();
  }
});

test('프로필 바꾸기: profile_id · model · system · cli_session. 승인 방식은 높아지지 않고, mode_touched면 그대로', () => {
  const h = setup();
  try {
    // auto 프로필 → ask 프로필: 사용자가 고른 적 없으니 새 프로필 것(ask, 더 낮음)
    const s = h.chat();
    patchSession(h.db, s.id, { system: '옛', state: { cli_session: { runner: 'claude', id: 'x' }, allow: ['a'] } });
    changeSessionSettings(h.db, s.id, { profile: 'careful' }, 'user:web');
    let a = getSession(h.db, s.id);
    assert.equal(a.profile_id, h.careful.id);
    assert.equal(a.model, 'fake-2');
    assert.equal(a.system, '');
    assert.equal(a.state.cli_session, undefined);
    assert.equal(a.permission_mode, 'ask');
    assert.deepEqual(records(h, s.id).map((m) => m.meta.changes[0].field), ['profile', 'permission_mode']);
    assert.equal(records(h, s.id)[0]!.meta.changes[0].to_label, 'careful');

    // ask → auto 프로필: 높아지지 않는다(지금 값 ask)
    changeSessionSettings(h.db, s.id, { profile: 'agent' }, 'user:web');
    a = getSession(h.db, s.id);
    assert.equal(a.profile_id, h.agent.id);
    assert.equal(a.permission_mode, 'ask', '새 프로필이 더 넓어도 지금 값을 넘지 않는다');

    // 사용자가 직접 고른 값은 그대로
    const t = h.chat({ permission_mode: 'edit' });
    changeSessionSettings(h.db, t.id, { permission_mode: 'edit' }, 'user:web');
    assert.equal(getSession(h.db, t.id).state.mode_touched, true);
    changeSessionSettings(h.db, t.id, { profile: 'careful' }, 'user:web');
    assert.equal(getSession(h.db, t.id).permission_mode, 'edit');

    // 프로필과 승인 방식을 함께 주면 준 값
    const u = h.chat();
    changeSessionSettings(h.db, u.id, { profile: 'careful', permission_mode: 'plan' }, 'user:web');
    assert.equal(getSession(h.db, u.id).permission_mode, 'plan');
  } finally {
    h.cleanup();
  }
});

// ───────────── 대화의 모델 (첫 메시지 뒤에도) ─────────────

test('모델 바꾸기: 첫 메시지 뒤에도 바뀌고 기록 한 줄, null이면 프로필 기본, 같은 값이면 기록 없음, 실행기 세션은 남는다', () => {
  const h = setup();
  try {
    const s = h.chat();
    const t = enqueueTurn(h.db, s.id, '안녕', 'user:test');
    h.db.run("UPDATE turns SET status = 'done' WHERE id = ?", t.id);
    patchSession(h.db, s.id, { state: { cli_session: { runner: 'claude', id: 'x' } } });
    assert.equal(settingsState(h.db, s.id).model_source, 'profile');
    assert.equal(settingsState(h.db, s.id).blocked.model, null);
    const r = changeSessionSettings(h.db, s.id, { model: 'model-y' }, 'user:web');
    assert.equal(getSession(h.db, s.id).model, 'model-y');
    assert.deepEqual(r.changes.map((c) => c.field), ['model']);
    let rec = records(h, s.id);
    assert.equal(rec.length, 1);
    assert.equal(rec[0]!.meta.changes[0].field, 'model');
    assert.equal(rec[0]!.meta.changes[0].from_label, 'fake-1');
    assert.equal(rec[0]!.meta.changes[0].to_label, 'model-y');
    assert.match(String((rec[0]!.content as Row[])[0]!.text), /모델 fake-1 → model-y/);
    let st = settingsState(h.db, s.id);
    assert.equal(st.model, 'model-y');
    assert.equal(st.model_source, 'session');
    assert.deepEqual(getSession(h.db, s.id).state.cli_session, { runner: 'claude', id: 'x' }, '같은 대화를 이어 간다');
    // 같은 값이면 기록하지 않는다(앞뒤 공백은 뗀다).
    changeSessionSettings(h.db, s.id, { model: ' model-y ' }, 'user:web');
    assert.equal(records(h, s.id).length, 1);
    // null · ''은 프로필 기본
    changeSessionSettings(h.db, s.id, { model: null }, 'user:web');
    assert.equal(getSession(h.db, s.id).model, 'fake-1');
    st = settingsState(h.db, s.id);
    assert.equal(st.model_source, 'profile');
    assert.equal(records(h, s.id).length, 2);
    changeSessionSettings(h.db, s.id, { model: '' }, 'user:web');
    assert.equal(records(h, s.id).length, 2, '이미 프로필 기본');
    // 모델 칸이 빈 프로필: 기본으로 돌아가면 null, 기록 글은 "기본 모델"
    const bare = addProfile(h.db, { name: 'bare', runner: 'claude', permission_mode: 'auto' }, 't');
    const b = createSession(h.db, { profile: bare.id, project: 'demo' }, 'user:test');
    assert.equal(settingsState(h.db, b.id).model_source, 'profile');
    changeSessionSettings(h.db, b.id, { model: 'qwen2.5:7b' }, 'user:web');
    changeSessionSettings(h.db, b.id, { model: null }, 'user:web');
    assert.equal(getSession(h.db, b.id).model, null);
    rec = records(h, b.id);
    assert.equal(rec[0]!.meta.changes[0].from_label, '기본 모델');
    assert.equal(rec[1]!.meta.changes[0].to_label, '기본 모델');
    assert.equal(settingsState(h.db, b.id).model_source, 'profile');
  } finally {
    h.cleanup();
  }
});

test('모델 바꾸기: 도는 중이면 409 busy(값 그대로), 사용자 대화가 아니면 not_chat, 틀린 이름은 bad_value, 프로필과 함께 주면 준 모델', () => {
  const h = setup();
  try {
    const s = h.chat();
    const t = enqueueTurn(h.db, s.id, '안녕', 'user:test');
    h.db.run("UPDATE turns SET status = 'running' WHERE id = ?", t.id);
    assert.equal(code(() => changeSessionSettings(h.db, s.id, { model: 'model-y' }, 'user:web')), '409:busy');
    assert.equal(getSession(h.db, s.id).model, 'fake-1');
    assert.equal(settingsState(h.db, s.id).blocked.model.code, 'busy');
    assert.equal(records(h, s.id).length, 0);

    const sub = h.chat({ kind: 'sub', parent_id: s.id });
    assert.equal(code(() => changeSessionSettings(h.db, sub.id, { model: 'model-y' }, 'user:web')), '409:not_chat');

    const u = h.chat();
    for (const bad of ['-x', 'a b', 'a\nb', 'x'.repeat(129), '.x', 'a;b'])
      assert.equal(code(() => changeSessionSettings(h.db, u.id, { model: bad }, 'user:web')), '400:bad_value', bad);
    assert.equal(getSession(h.db, u.id).model, 'fake-1');
    for (const ok of ['claude-opus-5-5', 'claude-opus-5-5[1m]', 'gpt-5.1-codex', 'qwen2.5:7b', 'anthropic/claude-x', 'x'.repeat(128)]) assert.equal(checkModelName(ok), ok);
    assert.equal(checkModelName('  gpt-5  '), 'gpt-5');

    changeSessionSettings(h.db, u.id, { profile: 'careful', model: 'model-z' }, 'user:web');
    const a = getSession(h.db, u.id);
    assert.equal(a.profile_id, h.careful.id);
    assert.equal(a.model, 'model-z');
    assert.deepEqual(records(h, u.id).map((m) => m.meta.changes[0].field), ['profile', 'permission_mode', 'model']);
  } finally {
    h.cleanup();
  }
});

test('모델 바꾸기: native 둘째 턴의 요청이 새 모델로 간다', async () => {
  const h = setup();
  try {
    const s = h.chat();
    const seen = setFakeScript(h.acc.id, [{ text: '네' }, { text: '또 네' }]).seen;
    const runner = new SessionRunner(h.db, { owner: 'test', backoff: [1, 1, 1] });
    await runner.run(enqueueTurn(h.db, s.id, '하나', 'user:test'));
    changeSessionSettings(h.db, s.id, { model: 'fake-9' }, 'user:web');
    await runner.run(enqueueTurn(h.db, s.id, '둘', 'user:test'));
    assert.deepEqual(seen.map((r) => r.model), ['fake-1', 'fake-9']);
  } finally {
    h.cleanup();
  }
});

// ───────────── 발췌 ─────────────

const FAKE_SECRET = 'sk-fake-0000-SECRET-in-tool-result';

function oldChat(h: H): Row {
  const s = h.chat();
  addMessage(h.db, s.id, 'user', [{ type: 'text', text: '<환경>\n오늘 날짜: 2026-12-03\n</환경>\n\n배포 스크립트를 봐 줘\n\n<하네스 안내>\n교훈 하나\n</하네스 안내>' }]);
  addMessage(h.db, s.id, 'assistant', [{ type: 'thinking', thinking: '속으로 생각함' }, { type: 'text', text: '스크립트를 읽어 보겠습니다.' }, { type: 'tool_use', id: 'tu1', name: 'read_file', input: { path: 'deploy.sh' } }]);
  addMessage(h.db, s.id, 'user', [{ type: 'tool_result', tool_use_id: 'tu1', content: `TOKEN=${FAKE_SECRET}` }]);
  addMessage(h.db, s.id, 'assistant', [{ type: 'text', text: '배포는 make deploy로 합니다.' }]);
  addMessage(h.db, s.id, 'user', [{ type: 'text', text: '[하네스] 검증 실패 — 다시 하라' }]);
  addMessage(h.db, s.id, 'user', [{ type: 'text', text: '요약: 지금까지 배포를 봄' }], { kind: 'summary' });
  addMessage(h.db, s.id, 'user', [{ type: 'text', text: '하네스 기록' }], { kind: 'harness' });
  addMessage(h.db, s.id, 'user', [{ type: 'text', text: '[하네스] 설정 바뀜 — …' }], { kind: 'setting' });
  addMessage(h.db, s.id, 'user', [{ type: 'text', text: `로그 붙임\n\n<첨부 파일>\n사용자가 이 요청에 붙인 파일이다.\n- run.log (문서, 1KB; 내용을 아래에 실었다): /x/run.log\n</첨부 파일>\n<첨부 내용 name="run.log">\n${FAKE_SECRET}\n</첨부 내용>` }, { type: 'image', source: { type: 'file', path: '/x/a.png' }, name: 'a.png' }], { meta: { files: [{ name: 'run.log' }] } });
  // 압축으로 원문이 빠진(active = 0) 것도 발췌에 들어간다.
  h.db.run("UPDATE messages SET active = 0 WHERE session_id = ? AND kind = 'normal' AND id <= (SELECT min(id) + 1 FROM messages WHERE session_id = ?)", s.id, s.id);
  const t = enqueueTurn(h.db, s.id, '배포 스크립트를 봐 줘', 'user:test');
  h.db.run("UPDATE turns SET status = 'done' WHERE id = ?", t.id);
  return s;
}

test('buildCarry: 사람 · 에이전트 글만. 도구 · 사고 · 요약 · setting · harness · [하네스] 글은 빠지고, 압축된 원문은 들어간다. 비밀값 없음', () => {
  const h = setup();
  try {
    const s = oldChat(h);
    const c = buildCarry(h.db, s.id);
    assert.equal(c.from_session, s.id);
    assert.match(c.text, /사람: 배포 스크립트를 봐 줘/);
    assert.match(c.text, /에이전트: 스크립트를 읽어 보겠습니다\./, '압축으로 active = 0인 원문');
    assert.match(c.text, /에이전트: 배포는 make deploy로 합니다\./);
    assert.match(c.text, /사람: 로그 붙임\n\[파일: run\.log\]\n\[이미지: a\.png\]/);
    for (const bad of [FAKE_SECRET, '속으로', 'read_file', '요약:', '하네스 기록', '[하네스]', '<환경>', '하네스 안내', '교훈 하나', '첨부 파일']) assert.ok(!c.text.includes(bad), bad);
    assert.equal(c.chars, c.text.length);
    assert.equal(c.omitted, 0);
    assert.equal(c.delivered_at, null);
  } finally {
    h.cleanup();
  }
});

test('buildCarry: 메시지당 4,000자(앞 1,000 + 뒤 3,000), 전체 24,000자(앞 30% + 뒤 70%), 생략 표시', () => {
  const h = setup();
  try {
    const s = h.chat();
    addMessage(h.db, s.id, 'assistant', [{ type: 'text', text: `머리${'가'.repeat(6000)}꼬리` }]);
    let c = buildCarry(h.db, s.id);
    assert.ok(c.text.includes('…(앞부분 생략)…'));
    assert.ok(c.text.includes('머리') && c.text.includes('꼬리'));
    const body = c.text.replace(/^에이전트: /, '');
    assert.equal(body.length, 4000 + '\n…(앞부분 생략)…\n'.length);
    assert.equal(c.omitted, 6004 - 4000);

    const big = h.chat();
    for (let i = 0; i < 12; i++) addMessage(h.db, big.id, i % 2 ? 'assistant' : 'user', [{ type: 'text', text: `#${String(i).padStart(2, '0')}${'나'.repeat(3500)}` }]);
    c = buildCarry(h.db, big.id);
    assert.ok(c.text.length <= 24_000 + 40);
    assert.ok(c.text.startsWith('사람: #00'), '앞부분이 남는다');
    assert.ok(c.text.includes('#11'), '끝부분이 남는다');
    assert.ok(!c.text.includes('#05'), '가운데가 빠진다');
    assert.ok(c.text.includes('…(앞부분 생략)…'));
    assert.ok(c.omitted > 0);
    assert.match(carryPrefix(c), /참고 자료/);
    assert.match(carryPrefix(c), /사용자의 새 요청이 아니다/);
  } finally {
    h.cleanup();
  }
});

// ───────────── 이어 가기 ─────────────

test('continueSession: 새 대화(다른 프로젝트), 옛 대화 그대로, 승인 방식은 넓어지지 않고, 허용 · 실행기 세션 · 넘긴 일은 옮기지 않는다', () => {
  const h = setup();
  try {
    const old = oldChat(h);
    changeSessionSettings(h.db, old.id, { permission_mode: 'ask' }, 'user:web');
    patchSession(h.db, old.id, { state: { ...getSession(h.db, old.id).state, allow: ['bash:ls'], cli_session: { runner: 'claude', id: 'c' } } });
    const before = JSON.stringify([getSession(h.db, old.id), allMessages(h.db, old.id)]);

    const n = continueSession(h.db, old.id, { project: 'other' }, 'user:cli');
    assert.notEqual(n.id, old.id);
    assert.equal(n.kind, 'chat');
    assert.equal(n.project_id, h.other.id);
    assert.equal(n.cwd, h.other.path);
    assert.equal(n.profile_id, h.agent.id, '프로필은 옛 대화 것');
    assert.equal(n.permission_mode, 'ask', 'auto 프로필이어도 옛 값(ask)보다 넓어지지 않는다');
    assert.equal(n.state.allow, undefined);
    assert.equal(n.state.cli_session, undefined);
    assert.equal(n.state.carry.from_session, old.id);
    assert.equal(n.state.carry.delivered_at, null);
    assert.ok(n.state.carry.text.includes('배포는 make deploy로 합니다.'));
    assert.equal(h.db.get<{ n: number }>("SELECT count(*) AS n FROM handoffs WHERE from_session = ? OR to_session = ?", n.id, n.id)!.n, 0);
    const msgs = allMessages(h.db, n.id);
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0]!.kind, 'handover');
    assert.equal(msgs[0]!.active, 0);
    assert.equal(msgs[0]!.meta.from_session, old.id);
    assert.equal(sessionStarted(h.db, n.id), false, '이어 간 대화도 첫 메시지 전이라 바꿀 수 있다');
    assert.equal(JSON.stringify([getSession(h.db, old.id), allMessages(h.db, old.id)]), before, '옛 대화는 그대로');

    // 프로필을 바꿔 이어 가면 옛 값과 새 프로필 기본값 중 낮은 쪽
    const p = continueSession(h.db, old.id, { profile: 'careful' }, 'user:web');
    assert.equal(p.profile_id, h.careful.id);
    assert.equal(p.project_id, h.project.id, '프로젝트는 옛 대화 것');
    assert.equal(p.permission_mode, 'ask');
    const q = h.chat({ permission_mode: 'auto' });
    addMessage(h.db, q.id, 'user', [{ type: 'text', text: '안녕' }]);
    assert.equal(continueSession(h.db, q.id, { profile: 'careful' }, 'user:web').permission_mode, 'ask', '새 프로필이 더 좁으면 그것');
    assert.equal(continueSession(h.db, q.id, { project: '-' }, 'user:web').project_id, null);
    assert.equal(code(() => continueSession(h.db, q.id, { profile: 'worker' }, 'user:web')), '409:no_profile');
  } finally {
    h.cleanup();
  }
});

test('이어 간 대화의 발췌는 첫 턴에만 모델에게 간다(native)', async () => {
  const h = setup();
  try {
    const old = oldChat(h);
    const n = continueSession(h.db, old.id, {}, 'user:test');
    setFakeScript(h.acc.id, [{ text: '네' }, { text: '또 네' }]);
    const runner = new SessionRunner(h.db, { owner: 'test', backoff: [1, 1, 1] });
    await runner.run(enqueueTurn(h.db, n.id, '이어서 하자', 'user:test'));
    await runner.run(enqueueTurn(h.db, n.id, '그다음', 'user:test'));
    const users = allMessages(h.db, n.id).filter((m) => m.role === 'user' && m.kind === 'normal').map((m) => String((m.content as Row[])[0]!.text));
    assert.equal(users.length, 2);
    assert.match(users[0]!, /참고 자료/);
    assert.match(users[0]!, /배포는 make deploy로 합니다\./);
    assert.match(users[0]!, /이어서 하자$/);
    assert.ok(!users[1]!.includes('make deploy'), '두 번째 턴에는 없다');
    assert.ok(getSession(h.db, n.id).state.carry.delivered_at > 0);
    // 이어 간 대화를 다시 이어 가도 발췌 머리글이 겹쳐 들어가지 않는다.
    const again = buildCarry(h.db, n.id);
    assert.ok(!again.text.includes('참고 자료'));
    assert.match(again.text, /사람: 이어서 하자/);
  } finally {
    h.cleanup();
  }
});

// ───────────── /명령 ─────────────

test('parseCommand: 명령 · 글 · 모르는 낱말 · 대문자 · 경로', () => {
  assert.deepEqual(parseCommand('/mode auto'), { type: 'mode', value: 'auto' });
  assert.deepEqual(parseCommand('/mode'), { type: 'mode', value: null });
  assert.equal(parseCommand('/mode sudo').type, 'error');
  assert.deepEqual(parseCommand('/Users/x/a.txt 를 봐 줘'), { type: 'text', text: '/Users/x/a.txt 를 봐 줘' });
  assert.deepEqual(parseCommand('/usr/bin 확인'), { type: 'text', text: '/usr/bin 확인' }, '낱말 뒤가 공백 · 끝이 아니면 명령 아님');
  assert.deepEqual(parseCommand('//abc'), { type: 'text', text: '/abc' });
  assert.deepEqual(parseCommand('//mode auto'), { type: 'text', text: '/mode auto' });
  const unk = parseCommand('/frobnicate now');
  assert.equal(unk.type, 'unknown');
  assert.match((unk as Row).message, /\/help/);
  assert.deepEqual(parseCommand('/MODE auto'), { type: 'text', text: '/MODE auto' }, '대문자는 명령이 아니다');
  assert.deepEqual(parseCommand('/project'), { type: 'project', value: null });
  assert.deepEqual(parseCommand('/project  내 프로젝트 '), { type: 'project', value: '내 프로젝트' });
  assert.deepEqual(parseCommand('/project -'), { type: 'project', value: '-' });
  assert.deepEqual(parseCommand('/profile 2'), { type: 'profile', value: '2' });
  assert.deepEqual(parseCommand('/continue project other'), { type: 'continue', field: 'project', value: 'other' });
  assert.deepEqual(parseCommand('/continue profile careful'), { type: 'continue', field: 'profile', value: 'careful' });
  assert.equal(parseCommand('/continue').type, 'error');
  assert.equal(parseCommand('/continue model x').type, 'error');
  assert.deepEqual(parseCommand('/help'), { type: 'help' });
  assert.deepEqual(parseCommand('/model'), { type: 'model', value: null });
  assert.deepEqual(parseCommand('/model gpt-y'), { type: 'model', value: 'gpt-y' });
  assert.deepEqual(parseCommand('/model "gpt y"'), { type: 'model', value: 'gpt y' });
  assert.deepEqual(parseCommand('/model -'), { type: 'model', value: '-' });
  assert.deepEqual(COMMAND_HELP.filter(([k]) => k.startsWith('/model')).map(([k]) => k), ['/model', '/model <이름 | ->']);
  assert.deepEqual(parseCommand('그냥 말'), { type: 'text', text: '그냥 말' });
  assert.deepEqual(parseCommand('/file a.png', ['file']), { type: 'local', name: 'file', arg: 'a.png' });
  assert.equal(parseCommand('/file a.png').type, 'unknown', '부르는 쪽이 알려 준 낱말만');
});

// ───────────── CLI 명령 ─────────────

test('CLI 명령: /project · /profile · /mode · /continue · /help · /model (기록 actor user:cli)', () => {
  const h = setup();
  try {
    const s = h.chat();
    let r = chatCommand(h.db, s.id, parseCommand('/project'));
    assert.match(r.text, /지금: demo/);
    assert.match(r.text, /1\. demo/);
    assert.match(r.text, /2\. other/);
    r = chatCommand(h.db, s.id, parseCommand('/project 2'));
    assert.equal(getSession(h.db, s.id).project_id, h.other.id, '번호로 고른다');
    assert.equal(records(h, s.id).at(-1)!.meta.actor, 'user:cli');
    chatCommand(h.db, s.id, parseCommand('/project -'));
    assert.equal(getSession(h.db, s.id).project_id, null);
    r = chatCommand(h.db, s.id, parseCommand('/profile'));
    assert.match(r.text, /agent/);
    assert.ok(!r.text.includes('worker'), '대화용이 아닌 프로필은 목록에 없다');
    chatCommand(h.db, s.id, parseCommand('/profile careful'));
    assert.equal(getSession(h.db, s.id).profile_id, h.careful.id);
    chatCommand(h.db, s.id, parseCommand('/mode plan'));
    assert.equal(getSession(h.db, s.id).permission_mode, 'plan');
    assert.match(chatCommand(h.db, s.id, parseCommand('/help')).text, /\/continue project/);
    assert.match(chatCommand(h.db, s.id, parseCommand('/help')).text, /\/model <이름 \| ->/);
    assert.match(chatCommand(h.db, s.id, parseCommand('/project nope')).text, /찾을 수 없습니다/);

    // 시작한 뒤에는 막히고 이어 가기를 안내한다
    const t = enqueueTurn(h.db, s.id, '안녕', 'user:test');
    h.db.run("UPDATE turns SET status = 'done' WHERE id = ?", t.id);
    assert.match(chatCommand(h.db, s.id, parseCommand('/project demo')).text, /\/continue project/);
    r = chatCommand(h.db, s.id, parseCommand('/continue project demo'));
    assert.ok(r.session && r.session.id !== s.id);
    assert.equal(r.session.project_id, h.project.id);
    assert.equal(r.session.permission_mode, 'plan');
  } finally {
    h.cleanup();
  }
});

test('CLI /model: 바꾸기 · "-"는 프로필 기본 · 목록은 같은 실행기 프로필의 모델 · 도는 중이면 오류', () => {
  const h = setup();
  try {
    // 다른 실행기 프로필의 모델은 후보에 없다. 같은 모델은 한 번만.
    addProfile(h.db, { name: 'cx', runner: 'codex', model: 'gpt-other' }, 't');
    addProfile(h.db, { name: 'twin', runner: 'native', account: h.acc.id, model: 'fake-2' }, 't');
    const s = h.chat();
    let r = chatCommand(h.db, s.id, parseCommand('/model'));
    assert.ok(!r.error);
    assert.match(r.text, /지금: fake-1 \(프로필 기본\)/);
    assert.match(r.text, /fake-1/);
    assert.equal(r.text.match(/fake-2/g)?.length, 1, '중복 없이');
    assert.ok(!r.text.includes('gpt-other'), '다른 실행기 프로필의 모델은 없다');
    assert.match(r.text, /바꾸려면: \/model <이름 \| ->/);

    r = chatCommand(h.db, s.id, parseCommand('/model gpt-y'));
    assert.ok(!r.error, r.text);
    assert.equal(getSession(h.db, s.id).model, 'gpt-y');
    assert.match(r.text, /모델 → gpt-y/);
    let rec = records(h, s.id);
    assert.equal(rec.length, 1);
    assert.equal(rec[0]!.meta.actor, 'user:cli');
    assert.equal(rec[0]!.meta.changes[0].field, 'model');
    assert.match(chatCommand(h.db, s.id, parseCommand('/model')).text, /지금: gpt-y \(이 대화에서 고름\)/);

    r = chatCommand(h.db, s.id, parseCommand('/model -'));
    assert.ok(!r.error, r.text);
    assert.equal(getSession(h.db, s.id).model, 'fake-1');
    assert.match(r.text, /모델 → 프로필 기본 \(fake-1\)/);
    assert.equal(records(h, s.id).length, 2);

    r = chatCommand(h.db, s.id, parseCommand('/model -x'));
    assert.ok(r.error);
    assert.equal(getSession(h.db, s.id).model, 'fake-1');

    // 첫 메시지 뒤에도 바꾼다. 도는 중이면 오류 글.
    const t = enqueueTurn(h.db, s.id, '안녕', 'user:test');
    h.db.run("UPDATE turns SET status = 'running' WHERE id = ?", t.id);
    r = chatCommand(h.db, s.id, parseCommand('/model gpt-z'));
    assert.ok(r.error);
    assert.match(r.text, /요청이 끝난 뒤에/);
    assert.equal(getSession(h.db, s.id).model, 'fake-1');
    assert.match(chatCommand(h.db, s.id, parseCommand('/model')).text, /요청이 끝난 뒤에/);
    h.db.run("UPDATE turns SET status = 'done' WHERE id = ?", t.id);
    r = chatCommand(h.db, s.id, parseCommand('/model gpt-z'));
    assert.ok(!r.error, r.text);
    assert.equal(getSession(h.db, s.id).model, 'gpt-z');
    rec = records(h, s.id);
    assert.equal(rec.length, 3);
  } finally {
    h.cleanup();
  }
});

test('CLI 초안 /model: 들고 있는 값만 바꾸고, /profile이면 버리고, 틀린 이름은 오류, 만들 때 넘긴다', () => {
  const h = setup();
  try {
    let d = startDraft(h.db, { profile: 'agent' });
    assert.equal(d.model, null);
    let r = draftCommand(h.db, d, parseCommand('/model'));
    assert.ok(!r.error);
    assert.match(r.text, /지금: fake-1 \(프로필 기본\)/);
    assert.match(r.text, /fake-2/);
    r = draftCommand(h.db, d, parseCommand('/model gpt-y'));
    assert.ok(!r.error, r.text);
    assert.equal(r.draft.model, 'gpt-y');
    assert.match(r.text, /모델 → gpt-y/);
    d = r.draft;
    assert.match(draftCommand(h.db, d, parseCommand('/model')).text, /지금: gpt-y \(이 대화에서 고름\)/);
    r = draftCommand(h.db, d, parseCommand('/model -x'));
    assert.ok(r.error);
    assert.deepEqual(r.draft, d, '초안 그대로');
    r = draftCommand(h.db, d, parseCommand('/profile careful'));
    assert.equal(r.draft.model, null, '프로필을 바꾸면 고른 모델을 버린다');
    r = draftCommand(h.db, r.draft, parseCommand('/model gpt-w'));
    r = draftCommand(h.db, r.draft, parseCommand('/model -'));
    assert.equal(r.draft.model, null);
    assert.match(r.text, /모델 → 프로필 기본 \(fake-2\)/);
    const s = createFromDraft(h.db, d);
    assert.equal(getSession(h.db, s.id).model, 'gpt-y');
    assert.equal(createFromDraft(h.db, { ...d, model: null }).model, 'fake-1');
  } finally {
    h.cleanup();
  }
});

test('CLI 초안 /model 뒤 지금 실제로 쓰이는 프로필을 /profile로 다시 고르면 모델을 그대로 둔다', () => {
  const h = setup();
  try {
    // 고른 프로필을 다시 고름.
    let r = draftCommand(h.db, startDraft(h.db, { profile: 'agent' }), parseCommand('/model gpt-y'));
    r = draftCommand(h.db, r.draft, parseCommand('/profile agent'));
    assert.ok(!r.error, r.text);
    assert.equal(r.draft.model, 'gpt-y', '같은 프로필이면 고른 모델을 그대로 둔다');
    // 고르지 않아 기본 프로필(agent)이 쓰이던 초안에서 그 프로필을 고름.
    r = draftCommand(h.db, startDraft(h.db, {}), parseCommand('/model gpt-y'));
    r = draftCommand(h.db, r.draft, parseCommand('/profile agent'));
    assert.ok(!r.error, r.text);
    assert.equal(r.draft.model, 'gpt-y', '실제로 쓰이던 기본 프로필을 고르면 그대로');
    // 다른 프로필이면 버린다.
    r = draftCommand(h.db, r.draft, parseCommand('/profile careful'));
    assert.equal(r.draft.model, null);
  } finally {
    h.cleanup();
  }
});

test('CLI 초안 /model 뒤 /project로 기본 프로필이 다른 프로젝트로 가면 고른 모델을 버리고, 되돌아와도 되살리지 않는다', () => {
  const h = setup();
  try {
    h.db.run('UPDATE projects SET default_profile_id = ? WHERE id = ?', h.careful.id, h.other.id);
    let r = draftCommand(h.db, startDraft(h.db, {}), parseCommand('/model gpt-y'));
    assert.equal(r.draft.model, 'gpt-y');
    // 기본 프로필이 같은 프로젝트(demo — 대화용 기본 프로필이 없어 agent)로는 그대로.
    const same = draftCommand(h.db, r.draft, parseCommand('/project demo'));
    assert.ok(!same.error, same.text);
    assert.equal(same.draft.model, 'gpt-y');
    r = draftCommand(h.db, r.draft, parseCommand(`/project other`));
    assert.ok(!r.error, r.text);
    assert.equal(r.draft.model, null, '쓰일 프로필이 agent → careful로 바뀌었다');
    r = draftCommand(h.db, r.draft, parseCommand('/project -'));
    assert.equal(r.draft.model, null, '되돌아와도 되살아나지 않는다');
    // 프로필을 고른 초안은 프로젝트가 바뀌어도 그대로.
    r = draftCommand(h.db, startDraft(h.db, { profile: 'agent' }), parseCommand('/model gpt-z'));
    r = draftCommand(h.db, r.draft, parseCommand('/project other'));
    assert.equal(r.draft.model, 'gpt-z');
  } finally {
    h.cleanup();
  }
});

// ───────────── 서버 ─────────────

async function withApp(h: H) {
  const app = createApp(h.db, { port: 0, webDir: join(h.db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any };
  };
  return { base, call, same: { origin: base }, close: () => app.close() };
}

test('서버: profile을 생략하면 defaultChatProfile로 만들고 승인 방식은 그 프로필 것(주면 준 값). 대화용 프로필이 없으면 409 no_profile', async () => {
  const h = setup();
  const a = await withApp(h);
  try {
    let r = await a.call('POST', '/api/sessions', {}, a.same);
    assert.equal(r.status, 200);
    assert.equal(r.json.profile_id, h.agent.id);
    assert.equal(r.json.permission_mode, 'auto');
    assert.equal(r.json.project_id, null);
    r = await a.call('POST', '/api/sessions', { project: 'demo', permission_mode: 'plan' }, a.same);
    assert.equal(r.json.profile_id, h.agent.id);
    assert.equal(r.json.permission_mode, 'plan');
    r = await a.call('GET', '/api/sessions/defaults?project=demo');
    assert.equal(r.status, 200);
    assert.equal(r.json.profile.id, h.agent.id);
    assert.equal(r.json.permission_mode, 'auto');
    assert.equal(r.json.cwd, h.repo);
  } finally {
    await a.close();
    h.cleanup();
  }
  const w = world();
  const b = await withApp(w as H);
  try {
    const r = await b.call('POST', '/api/sessions', {}, b.same);
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'no_profile');
    assert.match(r.json.error.message, /계정과 프로필을 먼저 만드세요/);
    const d = await b.call('GET', '/api/sessions/defaults');
    assert.equal(d.json.profile, null);
  } finally {
    await b.close();
    w.cleanup();
  }
});

test('서버: 확장된 PATCH · continue는 Origin이 없으면 403, GET에 settings', async () => {
  const h = setup();
  const a = await withApp(h);
  try {
    const s = h.chat();
    let r = await a.call('PATCH', `/api/sessions/${s.id}`, { project: 'other' });
    assert.equal(r.status, 403);
    assert.equal(r.json.error.code, 'origin_required');
    r = await a.call('PATCH', `/api/sessions/${s.id}`, { project: 'other', profile: 'careful' }, a.same);
    assert.equal(r.status, 200);
    assert.equal(r.json.project_id, h.other.id);
    assert.equal(r.json.profile_id, h.careful.id);
    assert.equal(r.json.settings.project.name, 'other');

    const g = await a.call('GET', `/api/sessions/${s.id}`);
    const st = g.json.settings;
    assert.equal(st.profile.name, 'careful');
    assert.equal(st.permission_mode, 'ask');
    assert.equal(st.started, false);
    assert.equal(st.blocked.project, null);
    assert.equal(st.cwd, h.other.path);

    const t = enqueueTurn(h.db, s.id, '안녕', 'user:test');
    h.db.run("UPDATE turns SET status = 'done' WHERE id = ?", t.id);
    r = await a.call('PATCH', `/api/sessions/${s.id}`, { project: 'demo' }, a.same);
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'started');
    assert.equal((await a.call('GET', `/api/sessions/${s.id}`)).json.settings.blocked.project.code, 'started');

    r = await a.call('POST', `/api/sessions/${s.id}/continue`, { project: 'demo' });
    assert.equal(r.status, 403);
    assert.equal(r.json.error.code, 'origin_required');
    r = await a.call('POST', `/api/sessions/${s.id}/continue`, { project: 'demo' }, { origin: 'http://evil.example.test' });
    assert.equal(r.status, 403);
    r = await a.call('POST', `/api/sessions/${s.id}/continue`, { project: 'demo' }, a.same);
    assert.equal(r.status, 200);
    assert.notEqual(r.json.id, s.id);
    assert.equal(r.json.project_id, h.project.id);
    assert.equal(r.json.settings.carry.from_session, s.id);
    assert.equal(r.json.settings.carry.text, undefined, '설정 상태에는 발췌의 크기만 싣는다');
    const nd = await a.call('GET', `/api/sessions/${r.json.id}`);
    assert.equal(nd.json.messages[0].kind, 'handover');
  } finally {
    await a.close();
    h.cleanup();
  }
});

test('서버: POST · PATCH의 model, 응답 settings.model_source · blocked.model', async () => {
  const h = setup();
  const a = await withApp(h);
  try {
    let r = await a.call('POST', '/api/sessions', { profile: 'agent', model: 'model-y' }, a.same);
    assert.equal(r.status, 200);
    assert.equal(r.json.model, 'model-y');
    const before = h.db.get<{ n: number }>('SELECT count(*) AS n FROM sessions')!.n;
    r = await a.call('POST', '/api/sessions', { profile: 'agent', model: '-rf' }, a.same);
    assert.equal(r.status, 400);
    assert.equal(r.json.error.code, 'bad_value');
    assert.equal(h.db.get<{ n: number }>('SELECT count(*) AS n FROM sessions')!.n, before, '대화가 생기지 않는다');
    r = await a.call('POST', '/api/sessions', { profile: 'agent', model: '' }, a.same);
    assert.equal(r.json.model, 'fake-1');

    const s = h.chat();
    const t = enqueueTurn(h.db, s.id, '안녕', 'user:test');
    h.db.run("UPDATE turns SET status = 'done' WHERE id = ?", t.id);
    r = await a.call('PATCH', `/api/sessions/${s.id}`, { model: 'model-y' });
    assert.equal(r.status, 403);
    assert.equal(r.json.error.code, 'origin_required');
    assert.equal(getSession(h.db, s.id).model, 'fake-1');
    r = await a.call('PATCH', `/api/sessions/${s.id}`, { model: 'model-y' }, a.same);
    assert.equal(r.status, 200);
    assert.equal(r.json.model, 'model-y');
    assert.equal(r.json.settings.model, 'model-y');
    assert.equal(r.json.settings.model_source, 'session');
    r = await a.call('PATCH', `/api/sessions/${s.id}`, { model: 'a b' }, a.same);
    assert.equal(r.status, 400);
    r = await a.call('PATCH', `/api/sessions/${s.id}`, { model: null }, a.same);
    assert.equal(r.json.settings.model, 'fake-1');
    assert.equal(r.json.settings.model_source, 'profile');
    // 제목만 바꾸면 모델은 그대로
    await a.call('PATCH', `/api/sessions/${s.id}`, { model: 'model-y' }, a.same);
    r = await a.call('PATCH', `/api/sessions/${s.id}`, { title: '제목' }, a.same);
    assert.equal(r.json.settings.model, 'model-y');

    let g = await a.call('GET', `/api/sessions/${s.id}`);
    assert.equal(g.json.settings.blocked.model, null);
    h.db.run("UPDATE turns SET status = 'running' WHERE id = ?", t.id);
    g = await a.call('GET', `/api/sessions/${s.id}`);
    assert.equal(g.json.settings.blocked.model.code, 'busy');
    r = await a.call('PATCH', `/api/sessions/${s.id}`, { model: 'model-z' }, a.same);
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'busy');
  } finally {
    await a.close();
    h.cleanup();
  }
});
