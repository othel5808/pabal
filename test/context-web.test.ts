// 상태 보기 4/4(웹 · 서버 API): 창 사용 내역 · /agents 목록 API, 대화 상세의 창 사용률 · 경고 한 줄, 웹 입력칸 /context · /agents.
// 임시 홈 · 가짜 모델 · 0번 포트의 서버만 쓴다. 시간을 기다리지 않고 상태가 될 때까지 기다린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { world } from './helpers.ts';
import type { Db, Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createSession, enqueueTurn, getSession, patchSession } from '../src/core/sessions.ts';
import { listInbox, resolveInbox } from '../src/core/tasks.ts';
import { AGENTS_NONE, listSessionAgents, sessionAgentLines } from '../src/core/agents-view.ts';
import { assumedWindowNotice, contextLines, warnLine } from '../src/core/context-usage.ts';
import { createApp } from '../src/server/server.ts';
import { SessionRunner } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import { inputAction, type SettingsState } from '../web/src/chatSettings.ts';
import { boardInputAction } from '../web/src/chatRollback.ts';
import { agentsResultText, contextResultText, contextSettingText, contextSettingTip, contextWarnNotes, contextWindowText, statusRequestPath } from '../web/src/chatContext.ts';

function setup() {
  const w = world({ verify: [] });
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const agent = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'auto', context_window: 100_000 }, 't');
  const { account: cx } = addAccount(w.db, { name: 'cx', runner: 'codex' }, 't');
  const codex = addProfile(w.db, { name: 'cx-agent', runner: 'codex', account: cx.id, permission_mode: 'ask' }, 't');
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
    ...w, account, agent, codex, settle,
    script: (steps: Row[]) => setFakeScript(account.id, steps) as { seen: Row[] },
    session: (profile: string) => createSession(w.db, { profile, project: 'demo' }, 'user:test'),
    cleanup: () => { for (const ac of runner.active.values()) ac.abort(); w.cleanup(); },
  };
}

async function withApp(db: Db) {
  const app = createApp(db, { port: 0, webDir: join(db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const call = async (method: string, path: string) => {
    const res = await fetch(base + path, { method, headers: { origin: base } });
    return { status: res.status, json: (await res.json()) as any };
  };
  return { call, close: () => app.close() };
}

const CONTEXT_KEYS = ['compactAt', 'known', 'output', 'parts', 'percent', 'prompt', 'source', 'used', 'window', 'window_source'];

test('API: native 대화 — 창 크기 · 쓴 양 · 퍼센트 · 범주별 어림, 대화 상세에 창 사용률', async () => {
  const h = setup();
  const a = await withApp(h.db);
  try {
    const s = h.session(h.agent.id);
    patchSession(h.db, s.id, { state: { ...getSession(h.db, s.id).state, last_input_tokens: 32_000, last_prompt_tokens: 30_000, last_output_tokens: 2_000 } });
    const r = await a.call('GET', `/api/sessions/${s.id}/context`);
    assert.equal(r.status, 200);
    const c = r.json.context;
    assert.deepEqual(Object.keys(c).sort(), CONTEXT_KEYS, '창 사용 내역 밖의 것을 싣지 않는다');
    assert.equal(c.known, true);
    assert.equal(c.source, 'native');
    assert.equal(c.window, 100_000);
    assert.equal(c.used, 32_000);
    assert.equal(c.percent, 32);
    assert.equal(c.compactAt, 75_000);
    assert.equal(c.parts.length, 6);
    assert.ok(c.parts.every((p: Row) => p.estimated === true));
    // 웹 /context 결과 글은 iris chat과 같은 줄(코어 contextLines)이다.
    assert.equal(contextResultText(r.json), contextLines(c).join('\n'));
    assert.match(contextResultText(r.json), /창 100,000토큰 중 32,000 사용 \(32%\)/);

    const d = (await a.call('GET', `/api/sessions/${s.id}`)).json;
    assert.deepEqual(d.context, { known: true, percent: 32, used: 32_000, window: 100_000, source: 'native', window_source: 'profile' });
    assert.equal(contextSettingText(d.context), '창 32%');
    assert.deepEqual(d.context_warns, []);
  } finally {
    await a.close();
    h.cleanup();
  }
});

test('API: CLI 실행기 대화 — 실행기가 알려 준 값은 출처와 함께 보이고, 없으면 "알 수 없음"(설정 줄에 아무것도 붙이지 않는다)', async () => {
  const h = setup();
  const a = await withApp(h.db);
  try {
    const unknown = h.session(h.codex.id);
    let r = await a.call('GET', `/api/sessions/${unknown.id}/context`);
    assert.equal(r.status, 200);
    assert.equal(r.json.context.known, false);
    assert.equal(r.json.context.used, null);
    assert.equal(r.json.context.percent, null);
    assert.equal(r.json.context.source, 'codex');
    assert.match(contextResultText(r.json), /창 사용량: 알 수 없음/);
    let d = (await a.call('GET', `/api/sessions/${unknown.id}`)).json;
    assert.equal(d.context.known, false);
    assert.equal(contextSettingText(d.context), null);

    const known = h.session(h.codex.id);
    patchSession(h.db, known.id, { state: { ...getSession(h.db, known.id).state, context_source: 'codex', last_prompt_tokens: 50_000, last_output_tokens: 1_000 } });
    r = await a.call('GET', `/api/sessions/${known.id}/context`);
    assert.equal(r.json.context.known, true);
    assert.equal(r.json.context.source, 'codex');
    assert.equal(r.json.context.used, 51_000);
    assert.equal(r.json.context.percent, 25.5);
    assert.equal(r.json.context.compactAt, null);
    assert.match(contextResultText(r.json), /codex가 알려 준 값/);
    d = (await a.call('GET', `/api/sessions/${known.id}`)).json;
    assert.equal(d.context.known, true);
    assert.equal(contextSettingText(d.context), '창 26%', '실행기 종류로 가르지 않고 값이 있으면 보인다');

    assert.equal((await a.call('GET', '/api/sessions/s_nope/context')).status, 404);
  } finally {
    await a.close();
    h.cleanup();
  }
});

test('API: /agents — 대화의 제안으로 만든 작업 · 예약이 상태와 함께, 없으면 한 줄', async () => {
  const h = setup();
  const a = await withApp(h.db);
  try {
    h.script([
      { tools: [
        { name: 'propose_task', input: { title: '로그인 문구 정리', body: '오류 문구를 통일한다. 끝난 기준: npm test 통과.' } },
        { name: 'propose_schedule', input: { name: 'daily-check', cron: '0 9 * * *', title: '아침 점검', body: '의존성을 점검한다.' } },
      ] },
      { text: '제안했습니다.' },
    ]);
    const empty = h.session(h.agent.id);
    let r = await a.call('GET', `/api/sessions/${empty.id}/agents`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { items: [], lines: [AGENTS_NONE] });
    assert.equal(agentsResultText(r.json), AGENTS_NONE);

    const s = h.session(h.agent.id);
    enqueueTurn(h.db, s.id, '올려 줘', 'user:test');
    await h.settle();
    const inbox = listInbox(h.db);
    resolveInbox(h.db, inbox.find((i) => i.title.includes('로그인 문구 정리'))!.id, 'approve', undefined, 'user:test');
    resolveInbox(h.db, inbox.find((i) => i.title.includes('daily-check'))!.id, 'approve', undefined, 'user:test');

    r = await a.call('GET', `/api/sessions/${s.id}/agents`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.items.map((i: Row) => [i.kind, i.title]).sort(), [['schedule', 'daily-check'], ['task', '로그인 문구 정리']]);
    assert.ok(r.json.items.every((i: Row) => typeof i.startedAt === 'number' && 'lastActivityAt' in i && typeof i.status === 'string'));
    // 줄은 iris chat과 같은 것(코어 sessionAgentLines).
    assert.deepEqual(r.json.lines, sessionAgentLines(listSessionAgents(h.db, s.id)));
    assert.equal(agentsResultText(r.json), r.json.lines.join('\n'));
    assert.equal((await a.call('GET', '/api/sessions/s_nope/agents')).status, 404);
  } finally {
    await a.close();
    h.cleanup();
  }
});

test('API: 한도 근처 경고 — 대화 상세에 단계마다 한 줄씩(한 응답에서 함께 넘어도 둘 다), 요약 뒤에도 기록에 남는다, 모델 글에는 없다', async () => {
  const h = setup();
  const a = await withApp(h.db);
  try {
    // 창 100,000 → 문턱 75,000. 60% = 45,000 · 85% = 63,750. 첫 답에서 70,000으로 두 단계를 함께 넘는다.
    const fake = h.script([
      { text: '첫 답', input_tokens: 69_000, output_tokens: 1_000 },
      { text: '둘째 답', input_tokens: 69_500, output_tokens: 1_000 },
    ]);
    const s = h.session(h.agent.id);
    let d = (await a.call('GET', `/api/sessions/${s.id}`)).json;
    assert.deepEqual(d.context_warns, []);
    assert.deepEqual(contextWarnNotes(d.context_warns), []);

    enqueueTurn(h.db, s.id, '하나', 'user:test');
    await h.settle();
    d = (await a.call('GET', `/api/sessions/${s.id}`)).json;
    assert.deepEqual(d.context_warns.map((w: Row) => w.stage), [60, 85], '함께 넘은 단계도 하나씩 보인다');
    assert.deepEqual(d.context_warns.map((w: Row) => w.message), [warnLine(60, 70), warnLine(85, 70)]);
    assert.ok(d.context_warns.every((w: Row) => typeof w.at === 'number' && typeof w.id === 'number'));
    const notes = contextWarnNotes(d.context_warns);
    assert.deepEqual(notes.map((n) => n.text), [`⚠ ${warnLine(60, 70)}`, `⚠ ${warnLine(85, 70)}`]);
    assert.equal(new Set(notes.map((n) => n.key)).size, 2, '줄마다 다른 key');
    assert.ok(notes.every((n) => n.at === d.context_warns[0].at && !n.turn_id), '경고가 난 시각에 기록 사이에 끼운다');

    enqueueTurn(h.db, s.id, '둘', 'user:test');
    await h.settle();
    const sent = JSON.stringify(fake.seen.at(-1));
    assert.ok(!sent.includes('자동 요약 문턱'), '경고는 모델에게 가는 글에 넣지 않는다');
    d = (await a.call('GET', `/api/sessions/${s.id}`)).json;
    assert.equal(d.context_warns.length, 2, '같은 단계는 다시 내지 않는다');

    // 화면이 다시 읽기 전에 요약돼도(코어가 context_warn을 0으로 되돌린다) 이미 난 경고는 기록에 남는다.
    patchSession(h.db, s.id, { state: { ...getSession(h.db, s.id).state, context_warn: 0 } });
    d = (await a.call('GET', `/api/sessions/${s.id}`)).json;
    assert.deepEqual(d.context_warns.map((w: Row) => w.stage), [60, 85]);
    // 다른 대화의 경고는 섞이지 않는다.
    assert.deepEqual((await a.call('GET', `/api/sessions/${h.session(h.agent.id).id}`)).json.context_warns, []);
  } finally {
    await a.close();
    h.cleanup();
  }
});

test('API: /agents — 백그라운드 실행 명령의 비밀값은 목록 · 줄 어디에도 그대로 나가지 않는다', async () => {
  const h = setup();
  const a = await withApp(h.db);
  try {
    const s = h.session(h.agent.id);
    const key = 'sk-ant-' + 'a'.repeat(40);
    // 무늬로 가리기에 걸리지 않는 꼴(이름 없는 인자 · 머리글 · 주소 안의 비밀번호)도 넣는다 — 명령 글은 프로그램 이름만 나간다.
    const secrets = [key, 'hunter2secret', 'plainpw77', 'bearerXYZ123', 'urlpass99'];
    const cmd = `API_KEY=${key} TOKEN=hunter2secret ./bin/serve.sh --password plainpw77 -H "Authorization: Bearer bearerXYZ123" postgres://u:urlpass99@db`;
    h.db.run("INSERT INTO procs (id, session_id, command, cwd, status, log_path, started_at) VALUES ('pr_1', ?, ?, '/w', 'running', '/w/pr_1.log', ?)", s.id, cmd, Date.now());
    h.db.run("INSERT INTO procs (id, session_id, command, cwd, status, log_path, started_at) VALUES ('pr_2', ?, ?, '/w', 'running', '/w/pr_2.log', ?)", s.id, `${key} --serve`, Date.now() + 1);
    const r = await a.call('GET', `/api/sessions/${s.id}/agents`);
    assert.equal(r.status, 200);
    const body = JSON.stringify(r.json);
    for (const v of secrets) assert.ok(!body.includes(v), `${v}: ${body}`);
    assert.equal(r.json.items[0].kind, 'proc');
    // 따옴표가 든 명령은 프로그램 이름도 싣지 않는다(빈칸으로 자르면 따옴표 속 값이 이름으로 집힐 수 있다).
    assert.equal(r.json.items[0].title, '«가림» …');
    assert.equal(r.json.items[1].title, '«가림» …');
    const text = agentsResultText(r.json);
    for (const v of secrets) assert.ok(!text.includes(v), text);
  } finally {
    await a.close();
    h.cleanup();
  }
});

test('API: /agents — 따옴표 · env 선택지가 든 명령은 값의 조각이 이름으로 집히지 않는다', async () => {
  const h = setup();
  const a = await withApp(h.db);
  try {
    const s = h.session(h.agent.id);
    const cases: [string, string, string[]][] = [
      ['TOKEN="Bearer zzSECRETzz" curl https://x', '«가림» …', ['zzSECRETzz', 'Bearer']],
      ["PASS='my pass word' node srv.js", '«가림» …', ['pass', 'word']],
      ['env -i TOKEN=abc node s.js', '«가림» …', ['-i', 'abc']],
      ['"/path with space/prog" --key zz9secret', '«가림» …', ['space', 'prog', 'zz9secret']],
      ['API_KEY=k9secretval ./bin/serve.sh --password plainpw77', 'serve.sh …', ['k9secretval', 'plainpw77']],
    ];
    cases.forEach(([cmd], i) => h.db.run("INSERT INTO procs (id, session_id, command, cwd, status, log_path, started_at) VALUES (?, ?, ?, '/w', 'running', '/w/p.log', ?)", `pr_${i}`, s.id, cmd, 1000 + i));
    const r = await a.call('GET', `/api/sessions/${s.id}/agents`);
    assert.equal(r.status, 200);
    const body = JSON.stringify(r.json);
    const text = agentsResultText(r.json);
    const procs = r.json.items.filter((x: Row) => x.kind === 'proc');
    assert.deepEqual(procs.map((x: Row) => x.title), cases.map((c) => c[1]));
    for (const [, , frags] of cases) for (const v of frags) {
      assert.ok(!body.includes(v), `${v}: ${body}`);
      assert.ok(!text.includes(v), `${v}: ${text}`);
    }
  } finally {
    await a.close();
    h.cleanup();
  }
});

// ───────────────────────── 웹 입력칸 · 설정 줄 ─────────────────────────

const settings = (over: Partial<SettingsState> = {}): SettingsState => ({
  session_id: 's1', kind: 'chat', project: null, cwd: '/w', profile: { id: 'p1', name: 'agent', runner: 'native' }, model: null, permission_mode: 'ask', next_mode: null,
  started: true, busy: false, blocked: { project: null, profile: null, permission_mode: null }, ...over,
});

test('웹 입력칸: /context · /agents는 보내지 않고 화면이 읽는다(도는 중에도), 뒤에 글을 붙이면 CLI와 같은 오류', () => {
  const ctx = { settings: settings(), projects: [], profiles: [] };
  assert.deepEqual(inputAction('/context', ctx), { kind: 'status', command: { type: 'context' } });
  assert.deepEqual(inputAction('/agents', ctx), { kind: 'status', command: { type: 'agents' } });
  assert.deepEqual(inputAction('/context', { ...ctx, busy: true }), { kind: 'status', command: { type: 'context' } });
  assert.deepEqual(inputAction('/agents all', ctx), { kind: 'error', message: '쓰는 법: /agents (뒤에 아무것도 붙이지 않습니다)' });
  // 보드 창도 메시지로 보내지 않는다.
  assert.deepEqual(boardInputAction('/context', false), { kind: 'status', command: { type: 'context' } });
  assert.deepEqual(boardInputAction('/agents', true), { kind: 'status', command: { type: 'agents' } });
  assert.deepEqual(boardInputAction('/context x', false), { kind: 'error', message: '쓰는 법: /context (뒤에 아무것도 붙이지 않습니다)' });
  assert.deepEqual(boardInputAction('//context', false), { kind: 'send', text: '/context' });
  assert.equal(statusRequestPath('s 1', { type: 'context' }), '/api/sessions/s%201/context');
  assert.equal(statusRequestPath('s1', { type: 'agents' }), '/api/sessions/s1/agents');
});

test('설정 줄의 창 사용률: 값을 아는 대화만, 반올림한 정수 퍼센트', () => {
  assert.equal(contextSettingText({ known: true, percent: 42.4 }), '창 42%');
  assert.equal(contextSettingText({ known: true, percent: 0 }), '창 0%');
  assert.equal(contextSettingText({ known: false, percent: null }), null);
  assert.equal(contextSettingText({ known: true, percent: null }), null);
  assert.equal(contextSettingText(null), null);
  assert.equal(contextSettingText(undefined), null);
});

// ── 창 크기 알아내기 3/3: 설정 줄에 창 크기와 그 출처, 가정이면 글로도 드러나고 자세히 보기에 가정 경고 글. ──

test('설정 줄의 창 크기 · 출처: 출처 넷마다 다른 글, 가정은 글로 드러난다, 사용률을 모르면 아무것도 붙이지 않는다', () => {
  const brief = (window: number, window_source: string) => ({ known: true, percent: 42.4, window, window_source });
  const texts = (['profile', 'server', 'table', 'assumed'] as const).map((src) => contextWindowText(brief(200_000, src)));
  assert.equal(new Set(texts).size, 4, '출처마다 글이 다르다');
  assert.deepEqual(texts, ['200k 프로필 지정', '200k 서버에서 읽음', '200k 모델 표', '200k 가정']);
  assert.equal(contextWindowText(brief(128_000, 'server')), '128k 서버에서 읽음');
  assert.equal(contextWindowText(brief(1_000_000, 'table')), '1M 모델 표');
  assert.equal(contextWindowText(brief(32_768, 'server')), '33k 서버에서 읽음');
  // 창 사용률 글은 그대로다.
  assert.equal(contextSettingText(brief(200_000, 'assumed')), '창 42%');
  // 사용률을 모르는 대화 · 출처를 모르는 옛 응답에는 붙이지 않는다.
  assert.equal(contextWindowText({ known: false, percent: null, window: 200_000, window_source: 'assumed' }), null);
  assert.equal(contextWindowText({ known: true, percent: null, window: 200_000, window_source: 'assumed' }), null);
  assert.equal(contextWindowText({ known: true, percent: 10 }), null);
  assert.equal(contextWindowText({ known: true, percent: 10, window: 200_000, window_source: 'nope' }), null);
  assert.equal(contextWindowText(null), null);
  assert.equal(contextWindowText(undefined), null);
});

test('설정 줄 자세히 보기: 출처 한 줄, 가정이면 코어의 가정 경고 글을 그대로', () => {
  const tip = (src: string) => contextSettingTip({ known: true, percent: 10, window: 200_000, window_source: src });
  assert.match(tip('assumed'), /창 크기 출처: 가정/);
  assert.ok(tip('assumed').includes(assumedWindowNotice(200_000)));
  for (const src of ['profile', 'server', 'table']) {
    assert.ok(!tip(src).includes(assumedWindowNotice(200_000)), `${src}에는 가정 경고가 없다`);
  }
  assert.match(tip('server'), /창 크기 출처: 서버에서 읽음/);
  assert.match(tip('table'), /\/context/, '자세한 내역은 /context로 안내한다');
  // 출처를 모르는 옛 응답은 출처 줄 없이 지금 설명만.
  assert.ok(!contextSettingTip({ known: true, percent: 10 }).includes('출처'));
});

test('API: 창 크기를 가정한 대화 — 설정 줄에 "가정", 가정 경고는 기록 사이에 한 번만(차례가 거듭돼도)', async () => {
  const h = setup();
  const a = await withApp(h.db);
  try {
    // 창 크기를 정하지 않은 프로필 · 시험용 공급자(서버에서 읽지 않는다) · 모델 표에 없는 모델 → 가정.
    const plain = addProfile(h.db, { name: 'plain', runner: 'native', account: h.account.id, model: 'fake-1', permission_mode: 'auto' }, 't');
    h.script([
      { text: '첫 답', input_tokens: 1_000, output_tokens: 100 },
      { text: '둘째 답', input_tokens: 1_200, output_tokens: 100 },
    ]);
    const s = h.session(plain.id);
    enqueueTurn(h.db, s.id, '하나', 'user:test');
    await h.settle();
    let d = (await a.call('GET', `/api/sessions/${s.id}`)).json;
    assert.equal(d.context.window_source, 'assumed');
    assert.equal(contextWindowText(d.context), '200k 가정');
    assert.ok(contextSettingTip(d.context).includes(assumedWindowNotice(200_000)));
    let notes = contextWarnNotes(d.context_warns);
    assert.deepEqual(notes.map((n) => n.text), [`⚠ ${assumedWindowNotice(200_000)}`]);

    enqueueTurn(h.db, s.id, '둘', 'user:test');
    await h.settle();
    d = (await a.call('GET', `/api/sessions/${s.id}`)).json;
    notes = contextWarnNotes(d.context_warns);
    assert.equal(notes.filter((n) => n.text.includes('가정함')).length, 1, '가정 경고는 그 대화에서 한 번만');

    // 프로필에 창 크기를 정한 대화는 가정 경고가 없고 출처는 프로필 지정.
    const s2 = h.session(h.agent.id);
    patchSession(h.db, s2.id, { state: { ...getSession(h.db, s2.id).state, last_input_tokens: 10_000 } });
    d = (await a.call('GET', `/api/sessions/${s2.id}`)).json;
    assert.equal(contextWindowText(d.context), '100k 프로필 지정');
    assert.deepEqual(contextWarnNotes(d.context_warns), []);
  } finally {
    await a.close();
    h.cleanup();
  }
});

// CLI 대화(Claude Code · Codex · agy)의 창 크기는 그 CLI가 다룬다 — 출처 · 가정 경고를 붙이지 않고 사용률만 지금처럼.
test('CLI 대화: 설정 줄 · 자세히 보기 · /context에 창 크기 출처와 가정 경고를 싣지 않는다(사용률은 그대로)', async () => {
  for (const runner of ['claude', 'codex', 'agy']) {
    const b = { known: true, percent: 25.5, window: 200_000, source: runner, window_source: 'assumed' };
    assert.equal(contextSettingText(b), '창 26%', `${runner}: 사용률은 그대로`);
    assert.equal(contextWindowText(b), null, `${runner}: 창 크기 · 출처를 붙이지 않는다`);
    assert.ok(!contextSettingTip(b).includes('출처'), `${runner}: 자세히 보기에 출처 줄이 없다`);
    assert.ok(!contextSettingTip(b).includes(assumedWindowNotice(200_000)), `${runner}: 가정 경고가 없다`);
  }
  // native는 그대로 출처를 싣는다.
  assert.equal(contextWindowText({ known: true, percent: 10, window: 200_000, source: 'native', window_source: 'assumed' }), '200k 가정');

  const h = setup();
  const a = await withApp(h.db);
  try {
    // 창 크기를 정하지 않은 Codex 프로필 · CLI가 마지막 요청 값을 알려 준 대화.
    const s = h.session(h.codex.id);
    patchSession(h.db, s.id, { state: { ...getSession(h.db, s.id).state, context_source: 'codex', last_prompt_tokens: 50_000, last_output_tokens: 1_000 } });
    const d = (await a.call('GET', `/api/sessions/${s.id}`)).json;
    assert.equal(contextSettingText(d.context), '창 26%');
    assert.equal(contextWindowText(d.context), null);
    assert.ok(!contextSettingTip(d.context).includes(assumedWindowNotice(200_000)));
    assert.deepEqual(contextWarnNotes(d.context_warns), [], '가정 경고 사건도 없다');
    const text = contextResultText((await a.call('GET', `/api/sessions/${s.id}/context`)).json);
    assert.match(text, /codex가 알려 준 값/);
    assert.ok(!text.includes('창 크기 출처'), '/context에 출처 줄이 없다');
    assert.ok(!text.includes(assumedWindowNotice(200_000)), '/context에 가정 경고가 없다');
  } finally {
    await a.close();
    h.cleanup();
  }
});
