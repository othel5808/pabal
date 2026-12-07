// 대화의 창 사용 내역(/context)과 한도 근처 경고. 모델은 대본대로 답하는 시험용 공급자, CLI 실행기는 셸 대역을 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, world, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createSession, enqueueTurn, getSession } from '../src/core/sessions.ts';
import { listEvents } from '../src/core/events.ts';
import { SessionRunner } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import { sessionContextUsage } from '../src/agent/loop.ts';
import { COMPACT_RATIO, DEFAULT_CONTEXT_WINDOW, WINDOW_SOURCE_LABELS, assumedWindowNotice, contextLines, contextUsage, warnLine, warnStage } from '../src/core/context-usage.ts';

// ───────────── 순수 함수 ─────────────

test('창 사용 내역: native는 마지막 요청 입력과 그 답을 이름대로 나눠 보이고, 문턱은 창의 75%', () => {
  const u = contextUsage({ runner: 'native', contextWindow: 10_000, state: { last_input_tokens: 1500, last_prompt_tokens: 1400, last_output_tokens: 100 } });
  assert.equal(u.known, true);
  assert.equal(u.source, 'native');
  assert.equal(u.window, 10_000);
  assert.equal(u.used, 1500);
  assert.deepEqual([u.prompt, u.output], [1400, 100]);
  assert.equal(u.percent, 15);
  assert.equal(u.compactAt, 7500);
  assert.equal(COMPACT_RATIO, 0.75);
  const text = contextLines(u).join('\n');
  assert.match(text, /쓴 양 1,500 = 마지막 요청 입력 1,400 \+ 그 답 100/);
  assert.doesNotMatch(text, /입력 1,500/, '답까지 더한 합계를 입력이라고 적지 않는다');
  assert.match(text, /자동 요약 문턱 7,500/);
});

test('창 사용 내역: 창이 정해지지 않은 프로필은 loop와 같은 기본값, 나눔이 없는 옛 대화는 합계만', () => {
  const u = contextUsage({ runner: 'native', contextWindow: null, state: { last_input_tokens: 2000 } });
  assert.equal(u.window, DEFAULT_CONTEXT_WINDOW);
  assert.equal(u.used, 2000);
  assert.deepEqual([u.prompt, u.output], [null, null]);
  assert.match(contextLines(u).join('\n'), /입력 · 답 나눔은 다음 답부터/);
});

test('창 사용 내역: CLI 실행기는 마지막 요청 값이 있으면 그 값과 출처, 없으면 알 수 없음(어림으로 채우지 않는다)', () => {
  const known = contextUsage({ runner: 'claude', contextWindow: null, state: { context_source: 'claude', last_prompt_tokens: 3000, last_output_tokens: 200 } });
  assert.equal(known.known, true);
  assert.equal(known.source, 'claude');
  assert.equal(known.used, 3200);
  assert.equal(known.compactAt, null, 'CLI가 스스로 줄이므로 Iris는 문턱을 모른다');
  assert.deepEqual(known.parts, []);
  assert.match(contextLines(known).join('\n'), /claude/);

  const unknown = contextUsage({ runner: 'codex', contextWindow: null, state: { input_tokens: 999 } });
  assert.equal(unknown.known, false);
  assert.equal(unknown.used, null);
  assert.equal(unknown.percent, null);
  assert.match(contextLines(unknown).join('\n'), /알 수 없음/);
  // 다른 실행기가 남긴 값은 쓰지 않는다.
  assert.equal(contextUsage({ runner: 'codex', contextWindow: null, state: { context_source: 'claude', last_prompt_tokens: 1, last_output_tokens: 1 } }).known, false);
});

test('경고 단계: 문턱의 60% · 85%', () => {
  assert.equal(warnStage(100, 1000), 0);
  assert.equal(warnStage(600, 1000), 60);
  assert.equal(warnStage(849, 1000), 60);
  assert.equal(warnStage(850, 1000), 85);
  assert.equal(warnStage(5000, null), 0);
  assert.match(warnLine(60, 45), /자동 요약 문턱의 60%/);
});

// ───────────── native 대화 ─────────────

interface H extends World { runner: SessionRunner; seen: Row[]; settle: () => Promise<void> }

function harness(script: Row[], profileExtra: Row = {}): H & { prof: Row } {
  const w = world({ verify: [] });
  const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: 'auto', ...profileExtra }, 't');
  const { seen } = setFakeScript(acc.id, script);
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  const until = async (cond: () => boolean) => {
    const end = Date.now() + 15_000;
    while (!cond()) {
      if (Date.now() > end) throw new Error('조건이 충족되지 않음(시간 초과)');
      runner.tick();
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  return {
    ...w, runner, prof, seen: seen as unknown as Row[],
    settle: () => until(() => runner.active.size === 0 && w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n === 0),
    cleanup: () => { for (const ac of runner.active.values()) ac.abort(); w.cleanup(); },
  };
}

test('native 대화: 공급자의 input · cacheRead · cacheWrite · output이 쓴 양 = 넷의 합, 입력 = 앞 셋의 합, 답 = output으로 남는다', async () => {
  const h = harness([{ text: '네.', input_tokens: 1000, cache_read: 2000, cache_write: 300, output_tokens: 45 }], { context_window: 100_000 });
  try {
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '안녕', 'user:test');
    await h.settle();
    const st = getSession(h.db, s.id).state;
    assert.equal(st.last_input_tokens, 3345, '자동 요약이 견주는 값(이름은 그대로, 답까지 더한 합계)');
    const u = sessionContextUsage(h.db, s.id);
    assert.equal(u.known, true);
    assert.equal(u.used, 3345);
    assert.equal(u.prompt, 3300);
    assert.equal(u.output, 45);
    assert.equal(u.compactAt, 75_000);
    assert.equal(u.percent, 3.3);
    const text = contextLines(u).join('\n');
    assert.match(text, /마지막 요청 입력 3,300 \+ 그 답 45/);
    // 범주별 어림: 여섯 범주, 모두 어림 표시.
    assert.deepEqual(u.parts.map((p) => p.key), ['system', 'tools', 'memory', 'conversation', 'tool_results', 'files']);
    assert.ok(u.parts.every((p) => p.estimated));
    assert.ok(u.parts.find((p) => p.key === 'system')!.tokens > 0);
    assert.ok(u.parts.find((p) => p.key === 'tools')!.tokens > 0);
    assert.match(text, /어림/);
  } finally {
    h.cleanup();
  }
});

test('한도 근처 경고: 한 응답에서 85%로 바로 넘으면 60% · 85% 사건이 각각 한 번씩 나온다', async () => {
  // 창 10,000 → 문턱 7,500. 85% = 6,375. 경고 없는 대화에서 첫 응답이 바로 6,500.
  const tool = { tools: [{ name: 'bash', input: { command: 'echo hi' } }] };
  const h = harness([
    { ...tool, input_tokens: 6500, output_tokens: 10 }, // 60% · 85%를 함께 넘음
    { ...tool, input_tokens: 6600, output_tokens: 10 }, // 같은 단계 — 다시 내지 않는다
    { text: '끝.', input_tokens: 6700, output_tokens: 10 },
  ], { context_window: 10_000 });
  try {
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '해 줘', 'user:test');
    await h.settle();
    const warns = listEvents(h.db, { limit: 500 }).filter((e) => e.type === 'session.context_warn');
    assert.deepEqual(warns.map((e) => e.data.stage).sort((a, b) => Number(a) - Number(b)), [60, 85]);
    assert.equal(getSession(h.db, s.id).state.context_warn, 85);
  } finally {
    h.cleanup();
  }
});

test('한도 근처 경고: 60% → 85%가 한 번씩만 나오고, 요약 뒤 다시 나올 수 있다. 경고 글은 모델 요청에 들어가지 않는다', async () => {
  // 창 10,000 → 자동 요약 문턱 7,500. 60% = 4,500, 85% = 6,375.
  const tool = { tools: [{ name: 'bash', input: { command: 'echo hi' } }] };
  const h = harness([
    { ...tool, input_tokens: 4600, output_tokens: 10 }, // 60%
    { ...tool, input_tokens: 5000, output_tokens: 10 }, // 같은 단계 — 다시 내지 않는다
    { ...tool, input_tokens: 6500, output_tokens: 10 }, // 85%
    { ...tool, input_tokens: 7600, output_tokens: 10 }, // 문턱 넘음 → 다음 요청 전에 요약
    { text: '요약: echo를 여러 번 했다. 다음: 보고.' }, // 요약 호출
    { ...tool, input_tokens: 4600, output_tokens: 10 }, // 요약 뒤 다시 60%
    { text: '끝.', input_tokens: 100, output_tokens: 10 },
  ], { context_window: 10_000 });
  try {
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '여러 번 해 줘', 'user:test');
    await h.settle();
    const warns = listEvents(h.db, { limit: 500 }).filter((e) => e.type === 'session.context_warn');
    assert.deepEqual(warns.map((e) => e.data.stage), [60, 85, 60]);
    assert.ok(warns.every((e) => e.data.session_id === s.id));
    assert.ok(listEvents(h.db, { limit: 500 }).some((e) => e.type === 'session.compacted'));
    // 모델에게 간 어떤 요청(시스템 글 · 메시지)에도 경고 글이 없다.
    const sent = JSON.stringify(h.seen.map((r) => ({ system: r.system, messages: r.messages })));
    for (const e of warns) assert.ok(!sent.includes(e.message), `경고 글이 모델 요청에 들어감: ${e.message}`);
    assert.doesNotMatch(sent, /자동 요약 문턱/);
    assert.equal(getSession(h.db, s.id).state.context_warn, 60, '요약 뒤 다시 낸 단계가 남는다(같은 단계는 요약 전까지 다시 내지 않는다)');
  } finally {
    h.cleanup();
  }
});

// ───────────── CLI 실행기 대화 ─────────────

const CLAUDE_STUB = `#!/bin/sh
d=$(dirname "$0"); me=$(basename "$0")
n=$(cat "$d/$me.n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$d/$me.n"
IFS= read -r first
[ -f "$d/$me.out.$n" ] && cat "$d/$me.out.$n"
cat > /dev/null
exit 0
`;
const CODEX_STUB = `#!/bin/sh
d=$(dirname "$0"); me=$(basename "$0")
n=$(cat "$d/$me.n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$d/$me.n"
cat > /dev/null
[ -f "$d/$me.out.$n" ] && cat "$d/$me.out.$n"
exit 0
`;

function cliSetup(): World & { bin: string; settle: () => Promise<void>; restore: () => void } {
  const w = world({ verify: [] });
  const bin = tmp('bin');
  writeFileSync(join(bin, 'claude'), CLAUDE_STUB);
  writeFileSync(join(bin, 'codex'), CODEX_STUB);
  chmodSync(join(bin, 'claude'), 0o755);
  chmodSync(join(bin, 'codex'), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  const until = async (cond: () => boolean) => {
    const end = Date.now() + 15_000;
    while (!cond()) {
      if (Date.now() > end) throw new Error('조건이 충족되지 않음(시간 초과)');
      runner.tick();
      await new Promise((r) => setTimeout(r, 15));
    }
  };
  return {
    ...w, bin,
    settle: () => until(() => runner.active.size === 0 && w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n === 0),
    restore: () => { process.env.PATH = path; for (const ac of runner.active.values()) ac.abort(); w.cleanup(); },
  };
}

test('CLI 대화(claude): 한 차례에 요청이 여럿이면 마지막 요청 하나의 값을 쓰고, 차례 합계는 쓴 양으로 쓰지 않는다', async () => {
  const h = cliSetup();
  try {
    const prof = addProfile(h.db, { name: 'max', runner: 'claude', permission_mode: 'auto' }, 't');
    const asst = (id: string, content: Row[], usage: Row, extra: Row = {}) => JSON.stringify({ type: 'assistant', ...extra, message: { id, model: 'claude-opus-5-5', content, usage } });
    const lines = [
      asst('m1', [{ type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: 'README.md' } }], { input_tokens: 100, cache_read_input_tokens: 2000, cache_creation_input_tokens: 50, output_tokens: 30 }),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'hello' }] } }),
      // 하위 에이전트의 요청은 이 대화의 창이 아니다.
      asst('s1', [{ type: 'text', text: '하위' }], { input_tokens: 9, cache_read_input_tokens: 90_000, cache_creation_input_tokens: 0, output_tokens: 9 }, { parent_tool_use_id: 'tu1' }),
      asst('m2', [{ type: 'text', text: '끝' }], { input_tokens: 10, cache_read_input_tokens: 2500, cache_creation_input_tokens: 20, output_tokens: 40 }),
      JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '끝', session_id: 'cs-1', usage: { input_tokens: 110, cache_read_input_tokens: 4500, cache_creation_input_tokens: 70, output_tokens: 70 } }),
    ];
    writeFileSync(join(h.bin, 'claude.out.1'), `${lines.join('\n')}\n`);
    const s = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '읽어 줘', 'user:test');
    await h.settle();
    const u = sessionContextUsage(h.db, s.id);
    assert.equal(u.known, true);
    assert.equal(u.source, 'claude');
    assert.equal(u.prompt, 2530);
    assert.equal(u.output, 40);
    assert.equal(u.used, 2570);
    assert.notEqual(u.used, 110 + 4500 + 70 + 70, '차례 합계가 아니다');
    assert.equal(u.compactAt, null);
    assert.deepEqual(u.parts, []);
    assert.match(contextLines(u).join('\n'), /범주별 내역: 알 수 없음/);
  } finally {
    h.restore();
  }
});

test('CLI 대화(codex): 차례 합계만 알려 주므로 알 수 없음', async () => {
  const h = cliSetup();
  try {
    const prof = addProfile(h.db, { name: 'gpt', runner: 'codex', permission_mode: 'auto' }, 't');
    writeFileSync(join(h.bin, 'codex.out.1'), `${[
      JSON.stringify({ type: 'thread.started', thread_id: 'th-1' }),
      JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '끝' } }),
      JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 5000, cached_input_tokens: 4000, output_tokens: 300 } }),
    ].join('\n')}\n`);
    const s = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '해 줘', 'user:test');
    await h.settle();
    assert.ok(getSession(h.db, s.id).input_tokens > 0, '사용량 합계는 따로 남는다');
    const u = sessionContextUsage(h.db, s.id);
    assert.equal(u.known, false);
    assert.equal(u.used, null);
    assert.match(contextLines(u).join('\n'), /알 수 없음/);
    assert.equal(listEvents(h.db, { limit: 200 }).filter((e) => e.type === 'session.context_warn').length, 0);
  } finally {
    h.restore();
  }
});

// ───────────── 창 크기의 출처 ─────────────

test('창 크기의 출처: 주지 않으면 프로필 값이 있으면 프로필 지정, 없으면 가정', () => {
  assert.equal(contextUsage({ runner: 'native', contextWindow: 10_000, state: {} }).window_source, 'profile');
  assert.equal(contextUsage({ runner: 'native', contextWindow: null, state: {} }).window_source, 'assumed');
  assert.equal(contextUsage({ runner: 'native', contextWindow: 8192, windowSource: 'server', state: {} }).window_source, 'server');
});

test('창 크기의 출처: /context 줄에 출처 넷을 쉬운 말로 싣고, 가정이면 경고 한 줄을 더한다', () => {
  const words = { profile: '프로필 지정', server: '서버에서 읽음', table: '모델 표', assumed: '가정' } as const;
  for (const [src, word] of Object.entries(words)) {
    const u = contextUsage({ runner: 'native', contextWindow: src === 'assumed' ? null : 8192, windowSource: src as keyof typeof words, state: { last_input_tokens: 100, last_prompt_tokens: 90, last_output_tokens: 10 } });
    const lines = contextLines(u);
    assert.ok(lines.slice(0, 2).some((l) => l.includes(`창 크기 출처: ${word}`)), `${src}: ${lines.join(' | ')}`);
    const warn = lines.filter((l) => l === assumedWindowNotice(DEFAULT_CONTEXT_WINDOW));
    assert.equal(warn.length, src === 'assumed' ? 1 : 0, src);
    assert.equal(WINDOW_SOURCE_LABELS[src as keyof typeof words], word);
  }
  assert.equal(assumedWindowNotice(DEFAULT_CONTEXT_WINDOW), '창 크기를 알아내지 못해 200,000으로 가정함 — 프로필의 창 크기를 정하세요');
  // 출처를 모르는 옛 응답(window_source 없음)도 깨지지 않는다.
  const old = { ...contextUsage({ runner: 'native', contextWindow: 10_000, state: {} }) } as Record<string, unknown>;
  delete old.window_source;
  assert.ok(contextLines(old as never).length > 0);
});
