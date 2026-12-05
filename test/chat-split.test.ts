// 대화에서 시킨 일이 크면 하네스가 나눠 맡기게 한다(x19): 시스템 글의 가늠 안내, 걸음 수 문턱에서의 알림, CLI 대화의 안내 · 알림, 사용량 집계.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, world, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createSession, enqueueTurn, allMessages, getSession, addMessage, patchSession } from '../src/core/sessions.ts';
import { getSettings, updateSettings } from '../src/core/settings.ts';
import { usageReport } from '../src/core/usage.ts';
import { listEvents } from '../src/core/events.ts';
import { SessionRunner } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import { buildSystem } from '../src/agent/system.ts';
import { FEATURE_OF } from '../src/agent/toolset.ts';
import { BUILTIN_TOOLS } from '../src/agent/tools.ts';
import { HARNESS_TOOLS } from '../src/agent/harness-tools.ts';
import { REPORT_FORMAT } from '../src/core/report-format.ts';

interface H extends World { runner: SessionRunner; acc: Row; prof: Row; seen: Row[]; until: (cond: () => boolean, ms?: number) => Promise<void>; settle: () => Promise<void> }

function harness(script: Row[]): H {
  const w = world({ verify: ['true'] });
  const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: 'auto', max_turns: 300 }, 't');
  const { seen } = setFakeScript(acc.id, script);
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  const until = async (cond: () => boolean, ms = 20_000) => {
    const end = Date.now() + ms;
    while (!cond()) {
      if (Date.now() > end) throw new Error('조건이 충족되지 않음(시간 초과)');
      runner.tick();
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  return {
    ...w, runner, acc, prof, seen: seen as unknown as Row[], until,
    settle: () => until(() => runner.active.size === 0 && w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n === 0),
    cleanup: () => { for (const ac of runner.active.values()) ac.abort(); w.cleanup(); },
  };
}

const reads = (n: number): Row[] => Array.from({ length: n }, () => ({ tools: [{ name: 'read_file', input: { path: 'README.md' } }] }));
/** 모델 호출 하나의 입력(대화)에 들어 있는 나누기 알림의 글. */
const nudgesIn = (req: Row): string[] => (req.messages as Row[]).flatMap((m) => (Array.isArray(m.content) ? (m.content as Row[]) : [])).filter((b) => b.type === 'text' && String(b.text).includes('걸음을 썼다')).map((b) => String(b.text));

test('나누기 알림: 도구를 41번 부르면 41번째 모델 호출 앞에 알림이 한 번 들어가고, 이벤트 · 사용량에 남는다', async () => {
  const h = harness([...reads(41), { text: '끝냈습니다.' }]);
  try {
    assert.equal(getSettings(h.db).split_nudge_steps, 40, '기본 문턱은 40걸음');
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '큰 일을 해줘', 'user:test');
    await h.settle();
    assert.equal(h.seen.length, 42);
    assert.deepEqual(nudgesIn(h.seen[39]!), [], '40번째 호출(39걸음 뒤)에는 아직 없다');
    assert.deepEqual(nudgesIn(h.seen[40]!), ['[하네스] 이 요청에 40걸음을 썼다. 남은 일이 5걸음 안쪽이면 그대로 끝낸다. 아니면 지금 남은 일을 `todo`에 한 가지씩 적고, 독립된 항목은 `delegate`로 맡겨라. 맡기지 않고 계속해야 하면 이유를 한 줄 적고 계속한다.']);
    assert.equal(nudgesIn(h.seen[41]!).length, 1, '그 뒤로는 더 끼우지 않는다');
    const msg = allMessages(h.db, s.id).find((m) => m.meta?.split_nudge);
    assert.equal(msg?.kind, 'harness');
    assert.equal(msg?.meta.split_nudge, 40);
    const ev = listEvents(h.db, { limit: 200 }).filter((e) => e.type === 'turn.split_nudge');
    assert.equal(ev.length, 1);
    assert.equal(ev[0]!.data.steps, 40);
    assert.equal(ev[0]!.data.session_id, s.id);
    const r = usageReport(h.db, FEATURE_OF);
    assert.deepEqual(r.split_nudge, { sent: 1, delegated: 0 });
    assert.equal(r.features.find((f: Row) => f.feature === '하네스 자동: 나누기 알림')?.calls, 1);
  } finally {
    h.cleanup();
  }
});

test('나누기 알림: 문턱의 두 배에서 "두 번째 알림"을 한 번 더 보내고, 그 뒤로는 보내지 않는다', async () => {
  const h = harness([...reads(100), { text: '끝냈습니다.' }]);
  try {
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '아주 큰 일', 'user:test');
    await h.settle();
    assert.equal(nudgesIn(h.seen[79]!).length, 1);
    const second = nudgesIn(h.seen[80]!);
    assert.equal(second.length, 2);
    assert.match(second[1]!, /^\[하네스\] 이 요청에 80걸음을 썼다\..*두 번째 알림$/s);
    assert.equal(nudgesIn(h.seen.at(-1)!).length, 2, '세 번째는 없다');
    assert.equal(listEvents(h.db, { limit: 500 }).filter((e) => e.type === 'turn.split_nudge').length, 2);
  } finally {
    h.cleanup();
  }
});

test('나누기 알림: 39걸음에 끝나는 요청에는 없고, 설정이 0이면 보내지 않는다', async () => {
  const h = harness([...reads(39), { text: '끝.' }, ...reads(45), { text: '끝.' }]);
  try {
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '작은 일', 'user:test');
    await h.settle();
    assert.equal(h.seen.length, 40);
    assert.deepEqual(nudgesIn(h.seen.at(-1)!), []);
    updateSettings(h.db, { split_nudge_steps: 0 }, 'test');
    const s2 = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s2.id, '큰 일', 'user:test');
    await h.settle();
    assert.equal(h.seen.length, 86);
    assert.deepEqual(nudgesIn(h.seen.at(-1)!), []);
    assert.equal(listEvents(h.db, { limit: 500 }).filter((e) => e.type === 'turn.split_nudge').length, 0);
    assert.throws(() => updateSettings(h.db, { split_nudge_steps: -1 }, 'test'), /split_nudge_steps/);
  } finally {
    h.cleanup();
  }
});

test('나누기 알림: 새 요청(다음 사용자 메시지)에서는 걸음 수를 0부터 다시 센다', async () => {
  const h = harness([...reads(30), { text: '첫 일 끝.' }, ...reads(30), { text: '둘째 일 끝.' }]);
  try {
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '첫 일', 'user:test');
    await h.settle();
    enqueueTurn(h.db, s.id, '둘째 일', 'user:test');
    await h.settle();
    assert.equal(h.seen.length, 62);
    assert.deepEqual(nudgesIn(h.seen.at(-1)!), [], '두 요청을 합쳐 60걸음이어도 한 요청이 40에 닿지 않았다');
  } finally {
    h.cleanup();
  }
});

test('나누기 알림: 하위 에이전트 대화에는 보내지 않는다. 알림 뒤 그 요청에서 부른 delegate는 사용량에 센다', async () => {
  // 부모: 40걸음 → 알림 → delegate 한 번. 하위 에이전트: 45걸음을 쓰고 끝낸다. 부모가 마무리한다.
  const h = harness([...reads(40), { tools: [{ name: 'delegate', input: { title: '나머지', task: '남은 부분을 해라' } }] }, ...reads(45), { text: '하위 끝.' }, { text: '전체 끝.' }]);
  try {
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '큰 일', 'user:test');
    await h.settle();
    assert.equal(nudgesIn(h.seen[40]!).length, 1, '부모는 40걸음에서 알림을 받는다');
    const subCalls = h.seen.slice(41, 41 + 46);
    assert.ok(subCalls.every((req) => nudgesIn(req).length === 0), '하위 에이전트의 대화에는 알림이 없다');
    const child = h.db.get("SELECT id FROM sessions WHERE parent_id = ? AND kind = 'sub'", s.id)!;
    assert.ok(!allMessages(h.db, child.id).some((m) => m.meta?.split_nudge));
    assert.equal(listEvents(h.db, { limit: 500 }).filter((e) => e.type === 'turn.split_nudge').length, 1);
    assert.deepEqual(usageReport(h.db, FEATURE_OF).split_nudge, { sent: 1, delegated: 1 });
  } finally {
    h.cleanup();
  }
});

test('나누기 알림: 한 응답의 도구 호출 묶음이 두 문턱을 함께 넘으면 다음 모델 호출 앞에 두 알림이 모두 들어간다', async () => {
  const h = harness([{ tools: Array.from({ length: 7 }, () => ({ name: 'read_file', input: { path: 'README.md' } })) }, { text: '끝.' }]);
  try {
    updateSettings(h.db, { split_nudge_steps: 3 }, 'test');
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '큰 일', 'user:test');
    await h.settle();
    assert.equal(h.seen.length, 2);
    const got = nudgesIn(h.seen[1]!);
    assert.equal(got.length, 2, '첫 번째와 두 번째 알림이 모두 다음 호출 앞에 들어간다');
    assert.match(got[0]!, /^\[하네스\] 이 요청에 7걸음을 썼다\./);
    assert.doesNotMatch(got[0]!, /두 번째 알림/);
    assert.match(got[1]!, /두 번째 알림$/);
    const ev = listEvents(h.db, { limit: 200 }).filter((e) => e.type === 'turn.split_nudge');
    assert.equal(ev.length, 2);
    assert.deepEqual(ev.map((e) => e.data.second).sort(), [false, true]);
  } finally {
    h.cleanup();
  }
});

test('나누기 알림: 도구 호출을 센 뒤 결과 저장 전에 끊긴 요청을 이어 가도 같은 호출을 다시 세지 않는다', async () => {
  const h = harness([{ text: '이어서 끝냈습니다.' }]);
  try {
    updateSettings(h.db, { split_nudge_steps: 4 }, 'test');
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    const turn = enqueueTurn(h.db, s.id, '큰 일', 'user:test');
    // 세 걸음째의 도구 호출이 저장 · 세어진 직후(결과 전) 프로세스가 죽은 상황.
    h.db.run("UPDATE turns SET status = 'running', started_at = ?, owner = 'dead' WHERE id = ?", Date.now(), turn.id);
    addMessage(h.db, s.id, 'user', [{ type: 'text', text: '큰 일' }]);
    addMessage(h.db, s.id, 'assistant', [{ type: 'tool_use', id: 'tu_a', name: 'read_file', input: { path: 'README.md' } }]);
    patchSession(h.db, s.id, { state: { ...getSession(h.db, s.id).state, turn: { reviews: 0, proposals: 0, searches: 0, todo_nudged: false, verify_rounds: 0, signals: {}, tree: null, calls: 0, input: '큰 일', steps: 3 } } });
    h.runner.recover();
    await h.settle();
    assert.equal(h.seen.length, 1);
    assert.deepEqual(nudgesIn(h.seen[0]!), [], '이어 간 호출을 다시 세면 4걸음이 되어 알림이 잘못 들어간다');
    assert.equal(turnSteps(h, s.id), 3);
  } finally {
    h.cleanup();
  }
});

const SPLIT_LINE = '일이 크다(서로 독립된 부분이 셋 이상';
const lastUserText = (req: Row): string => {
  const m = (req.messages as Row[]).filter((x) => x.role === 'user').at(-1)!;
  return (m.content as Row[]).filter((b) => b.type === 'text').map((b) => String(b.text)).join('\n');
};
const turnSteps = (h: World, id: string): number => getSession(h.db, id).state.turn?.steps ?? 0;

test('시작 안내: 안내가 없는 시스템 글로 시작한 기존 대화의 새 요청에도 큰 일 안내가 전달되고, 안내가 있는 대화에는 겹쳐 붙이지 않는다', async () => {
  const h = harness([{ text: '네.' }, { text: '네.' }]);
  try {
    const old = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    patchSession(h.db, old.id, { system: '예전에 조립된 시스템 글(나누기 안내 없음)' });
    enqueueTurn(h.db, old.id, '이것 좀 해줘', 'user:test');
    await h.settle();
    assert.ok(lastUserText(h.seen[0]!).includes(SPLIT_LINE), '기존 대화의 새 요청에 안내가 붙는다');
    assert.ok(lastUserText(h.seen[0]!).includes('`delegate`로 맡겨'));
    const fresh = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, fresh.id, '이것 좀 해줘', 'user:test');
    await h.settle();
    assert.ok((h.seen[1]!.system as string).includes(SPLIT_LINE));
    assert.ok(!lastUserText(h.seen[1]!).includes(SPLIT_LINE), '시스템 글에 이미 있으면 요청에 겹쳐 붙이지 않는다');
  } finally {
    h.cleanup();
  }
});

test('시스템 글: 큰 일을 가늠하는 항목이 대화에 있고, 하위 에이전트 · 리뷰 대화에는 없다', () => {
  const w = world();
  try {
    const prof = w.worker;
    const line = '- 일이 크다(서로 독립된 부분이 셋 이상이거나, 고칠 파일이 10개를 넘거나, 40걸음 안에 끝나지 않을 것 같다) → 혼자 밀고 가지 않는다. `todo`에 한 가지씩 나눠 적고, 독립된 항목은 `delegate`로 맡겨 결과만 받는다. 나는 나눈 것을 잇고 마지막에 전체를 검증한다. 맡길 때는 목표 · 관련 파일 · 끝난 상태의 기준 · 하지 않을 것을 적는다.';
    const sys = (kind: string) => buildSystem(w.db, { id: 'x', kind, cwd: w.repo, permission_mode: 'auto', state: {} }, prof, w.project).text;
    assert.ok(sys('chat').includes(line));
    assert.ok(sys('task').includes(line));
    assert.ok(!sys('sub').includes('일이 크다('));
    assert.ok(!sys('review').includes('일이 크다('));
  } finally {
    w.cleanup();
  }
});

// ───────────── CLI로 도는 대화 ─────────────

// Claude Code 대역(cli-chat.test.ts와 같은 꼴): 첫 줄(요청)을 읽고, do 스크립트를 돌린 뒤 정해 둔 출력을 내고, 남은 입력을 받아 적는다.
const CLAUDE_STUB = `#!/bin/sh
d=$(dirname "$0"); me=$(basename "$0")
n=$(cat "$d/$me.n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$d/$me.n"
printf '%s\\n' "$@" > "$d/$me.args.$n"
IFS= read -r first; printf '%s\\n' "$first" > "$d/$me.stdin.$n"
[ -f "$d/$me.do.$n" ] && sh "$d/$me.do.$n"
[ -f "$d/$me.out.$n" ] && cat "$d/$me.out.$n"
cat >> "$d/$me.more.$n"
exit 0
`;
const CODEX_STUB = `#!/bin/sh
d=$(dirname "$0"); me=$(basename "$0")
n=$(cat "$d/$me.n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$d/$me.n"
cat > "$d/$me.stdin.$n"
[ -f "$d/$me.out.$n" ] && cat "$d/$me.out.$n"
exit 0
`;

function cliSetup(): World & { bin: string; runner: SessionRunner; until: (c: () => boolean) => Promise<void>; settle: () => Promise<void>; restore: () => void } {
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
    ...w, bin, runner, until,
    settle: () => until(() => runner.active.size === 0 && w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n === 0),
    restore: () => { process.env.PATH = path; for (const ac of runner.active.values()) ac.abort(); w.cleanup(); },
  };
}

const toolEvent = (i: number) => JSON.stringify({ type: 'assistant', message: { model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: `tu${i}`, name: 'Read', input: { file_path: 'README.md' } }] } });
const toolResult = (i: number) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `tu${i}`, content: 'hello' }] } });
const resultLine = JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '끝', session_id: 'cs-1', usage: { input_tokens: 1, output_tokens: 1 } });

test('CLI 대화: 덧붙이는 시스템 글에 큰 일 안내가 있고(그 CLI의 하위 에이전트 기능), Claude Code에는 문턱에서 진행 중 피드백 길로 알림을 한 번 보낸다', async () => {
  const h = cliSetup();
  try {
    updateSettings(h.db, { split_nudge_steps: 3 }, 'test');
    const prof = addProfile(h.db, { name: 'max', runner: 'claude', permission_mode: 'auto' }, 't');
    // 도구를 7번 부르고(문턱 3 · 두 배 6), 입력 통로에서 알림 두 줄을 받을 때까지 기다린다.
    const events = Array.from({ length: 7 }, (_, i) => `${toolEvent(i)}\n${toolResult(i)}`).join('\n');
    writeFileSync(join(h.bin, 'events.txt'), `${events}\n`);
    writeFileSync(join(h.bin, 'claude.do.1'), `cat "$(dirname "$0")/events.txt"; IFS= read -r a; printf '%s\\n' "$a" > "$(dirname "$0")/claude.got.1"; IFS= read -r b; printf '%s\\n' "$b" >> "$(dirname "$0")/claude.got.1"`);
    writeFileSync(join(h.bin, 'claude.out.1'), `${resultLine}\n`);
    const s = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '큰 일', 'user:test');
    await h.settle();
    const sys = getSession(h.db, s.id).system as string;
    assert.match(sys, /일이 크다\(서로 독립된 부분이 셋 이상이거나, 고칠 파일이 10개를 넘거나, 40걸음 안에 끝나지 않을 것 같다\)/);
    assert.match(sys, /그 CLI의 하위 에이전트 기능/);
    assert.doesNotMatch(sys, /`delegate`/);
    const got = readFileSync(join(h.bin, 'claude.got.1'), 'utf8').trim().split('\n').map((l) => (JSON.parse(l).message.content as Row[]).map((b) => b.text).join(''));
    assert.equal(got.length, 2);
    assert.match(got[0]!, /^\[하네스\] 이 요청에 3걸음을 썼다\./);
    assert.match(got[0]!, /그 CLI의 하위 에이전트 기능/);
    assert.match(got[1]!, /^\[하네스\] 이 요청에 6걸음을 썼다\..*두 번째 알림$/s);
    assert.equal(readFileSync(join(h.bin, 'claude.more.1'), 'utf8').trim(), '', '세 번째는 보내지 않는다');
    const saved = allMessages(h.db, s.id).filter((m) => m.meta?.split_nudge);
    assert.deepEqual(saved.map((m) => m.meta.split_nudge), [3, 6]);
    assert.equal(listEvents(h.db, { limit: 200 }).filter((e) => e.type === 'turn.split_nudge').length, 2);
    assert.equal(usageReport(h.db, FEATURE_OF).split_nudge.sent, 2);
  } finally {
    h.restore();
  }
});

test('CLI 대화: 진행 중 피드백 길이 없는 Codex에는 시작할 때의 안내만 있고 알림은 보내지 않는다', async () => {
  const h = cliSetup();
  try {
    updateSettings(h.db, { split_nudge_steps: 2 }, 'test');
    const prof = addProfile(h.db, { name: 'gpt', runner: 'codex', permission_mode: 'auto' }, 't');
    const items = Array.from({ length: 4 }, (_, i) => JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: `cat a${i}`, aggregated_output: 'x', exit_code: 0 } }));
    writeFileSync(join(h.bin, 'codex.out.1'), `${[JSON.stringify({ type: 'thread.started', thread_id: 'th-1' }), ...items, JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '끝' } }), JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } })].join('\n')}\n`);
    const s = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '큰 일', 'user:test');
    await h.settle();
    assert.ok(existsSync(join(h.bin, 'codex.stdin.1')));
    assert.match(readFileSync(join(h.bin, 'codex.stdin.1'), 'utf8'), /그 CLI의 하위 에이전트 기능/, 'Codex는 첫 지시 앞에 안내가 붙는다');
    assert.equal(listEvents(h.db, { limit: 200 }).filter((e) => e.type === 'turn.split_nudge').length, 0);
    assert.ok(!allMessages(h.db, s.id).some((m) => m.meta?.split_nudge));
  } finally {
    h.restore();
  }
});

test('CLI 대화: 안내가 없는 시스템 글로 시작한 기존 대화의 새 요청에도 큰 일 안내가 전달된다', async () => {
  const h = cliSetup();
  try {
    const prof = addProfile(h.db, { name: 'max', runner: 'claude', permission_mode: 'auto' }, 't');
    writeFileSync(join(h.bin, 'claude.out.1'), `${resultLine}\n`);
    const s = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
    patchSession(h.db, s.id, { system: '예전에 조립된 시스템 글(나누기 안내 없음)' });
    enqueueTurn(h.db, s.id, '이것 좀 해줘', 'user:test');
    await h.settle();
    const first = readFileSync(join(h.bin, 'claude.stdin.1'), 'utf8');
    assert.ok(first.includes(SPLIT_LINE), '요청에 안내가 붙는다');
    assert.ok(first.includes('그 CLI의 하위 에이전트 기능'));
  } finally {
    h.restore();
  }
});

test('CLI 대화: 한 응답의 도구 호출 묶음이 두 문턱을 함께 넘으면 Claude Code에 두 알림을 모두 보낸다', async () => {
  const h = cliSetup();
  try {
    updateSettings(h.db, { split_nudge_steps: 3 }, 'test');
    const prof = addProfile(h.db, { name: 'max', runner: 'claude', permission_mode: 'auto' }, 't');
    const batch = JSON.stringify({ type: 'assistant', message: { model: 'claude-opus-5-5', content: Array.from({ length: 7 }, (_, i) => ({ type: 'tool_use', id: `tb${i}`, name: 'Read', input: { file_path: 'README.md' } })) } });
    writeFileSync(join(h.bin, 'events.txt'), `${batch}\n`);
    writeFileSync(join(h.bin, 'claude.do.1'), `cat "$(dirname "$0")/events.txt"; IFS= read -r a; printf '%s\\n' "$a" > "$(dirname "$0")/claude.got.1"; IFS= read -r b; printf '%s\\n' "$b" >> "$(dirname "$0")/claude.got.1"`);
    writeFileSync(join(h.bin, 'claude.out.1'), `${resultLine}\n`);
    const s = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '큰 일', 'user:test');
    await h.settle();
    const got = readFileSync(join(h.bin, 'claude.got.1'), 'utf8').trim().split('\n').map((l) => (JSON.parse(l).message.content as Row[]).map((b) => b.text).join(''));
    assert.equal(got.length, 2);
    assert.match(got[0]!, /^\[하네스\] 이 요청에 7걸음을 썼다\./);
    assert.match(got[1]!, /두 번째 알림$/);
    assert.equal(listEvents(h.db, { limit: 200 }).filter((e) => e.type === 'turn.split_nudge').length, 2);
  } finally {
    h.restore();
  }
});

// ───────────── 사용자에게 보이는 보고 형식(공용 문구) ─────────────

test('보고 형식: native 대화 · 작업의 시스템 글에 공용 문구가 그대로 한 번 실리고, 하위 에이전트 · 리뷰 대화에는 없다', async () => {
  const h = harness([{ text: '네.' }]);
  try {
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '이것 좀 해줘', 'user:test');
    await h.settle();
    const sys = h.seen[0]!.system as string;
    assert.ok(sys.includes(REPORT_FORMAT), '새 대화의 시스템 글에 실린다');
    assert.equal(sys.split(REPORT_FORMAT).length, 2, '한 번만 실린다');
    const build = (kind: string) => buildSystem(h.db, { id: 'x', kind, cwd: h.repo, permission_mode: 'auto', state: {} }, h.prof, h.project).text;
    assert.ok(build('task').includes(REPORT_FORMAT));
    assert.ok(!build('sub').includes(REPORT_FORMAT));
    assert.ok(!build('review').includes(REPORT_FORMAT));
  } finally {
    h.cleanup();
  }
});

test('보고 형식: 사용자에게 묻는 도구(ask_user)의 설명에 공용 문구가 그대로 실리고, 질문 글이 사용자가 읽는 글이라고 먼저 적는다', () => {
  const ask = BUILTIN_TOOLS.find((t) => t.spec.name === 'ask_user')!;
  const desc = ask.spec.description;
  assert.ok(desc.includes(REPORT_FORMAT));
  assert.equal(desc.split(REPORT_FORMAT).length, 2);
  assert.match(desc.slice(0, desc.indexOf(REPORT_FORMAT)), /^question에 쓴 글이 곧 사용자가 [^.]*읽는 글이다/);
});

test('보고 형식: 승인 요청을 만드는 도구(propose_task · propose_schedule)의 설명에 각각 공용 문구가 그대로 한 번 실린다', () => {
  for (const name of ['propose_task', 'propose_schedule']) {
    const desc = HARNESS_TOOLS.find((t) => t.spec.name === name)!.spec.description;
    assert.ok(desc.includes(REPORT_FORMAT), name);
    assert.equal(desc.split(REPORT_FORMAT).length, 2, name);
    assert.match(desc.slice(0, desc.indexOf(REPORT_FORMAT)), /사용자가 확인함의 승인 요청에서 읽는 글/, name);
  }
});

test('보고 형식: CLI 대화의 지침(Claude Code는 덧붙이는 시스템 글, Codex는 첫 지시 앞)에 공용 문구가 그대로 실린다', async () => {
  const h = cliSetup();
  try {
    const claude = addProfile(h.db, { name: 'max', runner: 'claude', permission_mode: 'auto' }, 't');
    writeFileSync(join(h.bin, 'claude.out.1'), `${resultLine}\n`);
    const a = createSession(h.db, { profile: claude.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, a.id, '이것 좀 해줘', 'user:test');
    await h.settle();
    const args = readFileSync(join(h.bin, 'claude.args.1'), 'utf8');
    assert.ok(args.includes(REPORT_FORMAT), 'Claude Code의 --append-system-prompt에 실린다');
    assert.equal((getSession(h.db, a.id).system as string).split(REPORT_FORMAT).length, 2, '한 번만 실린다');

    const codex = addProfile(h.db, { name: 'gpt', runner: 'codex', permission_mode: 'auto' }, 't');
    writeFileSync(join(h.bin, 'codex.out.1'), `${[JSON.stringify({ type: 'thread.started', thread_id: 'th-1' }), JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '끝' } }), JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } })].join('\n')}\n`);
    const b = createSession(h.db, { profile: codex.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, b.id, '이것 좀 해줘', 'user:test');
    await h.settle();
    assert.ok(readFileSync(join(h.bin, 'codex.stdin.1'), 'utf8').includes(REPORT_FORMAT), 'Codex의 첫 지시 앞에 실린다');
  } finally {
    h.restore();
  }
});
