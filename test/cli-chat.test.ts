// CLI 실행기로 하는 대화: 공식 CLI(claude · codex)가 루프를 돌리고 Iris가 바깥(계정·지침·기록·검증·사용량)을 맡는다.
// 실제 CLI 대신, 받은 인자와 입력을 적어 두고 정해 둔 이벤트를 내보내는 대역 스크립트를 PATH 앞에 둔다.
import { test } from 'node:test';
import { saveImage } from '../src/core/attachments.ts';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, world, type World } from './helpers.ts';
import { assertAsk } from './ask-assert.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile, listAccounts, updateProfile, setAccountState } from '../src/core/config.ts';
import { createSession, enqueueTurn, allMessages, getSession, addMessage, patchSession } from '../src/core/sessions.ts';
import { changeSessionSettings, continueSession } from '../src/core/session-settings.ts';
import { addLesson, listInbox, createTask, cancelTask } from '../src/core/tasks.ts';
import { recentJournal } from '../src/core/learning.ts';
import { accountUsage } from '../src/core/usage.ts';
import { listEvents } from '../src/core/events.ts';
import { SessionRunner } from '../src/agent/runner.ts';
import { spawn } from 'node:child_process';
import { resolveInbox } from '../src/core/tasks.ts';
import { classifyCliTool, decideCliTool, irisCliToolNames } from '../src/agent/cli-approve.ts';

const STUB = `#!/bin/sh
# 대역 CLI: 인자·입력·환경을 적고, 정해 둔 동작과 출력을 낸다.
d=$(dirname "$0"); me=$(basename "$0")
n=$(cat "$d/$me.n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$d/$me.n"
printf '%s\\n' "$@" > "$d/$me.args.$n"
cat > "$d/$me.stdin.$n"
echo "\${CLAUDE_CONFIG_DIR}\${CODEX_HOME}" > "$d/$me.env.$n"
[ -f "$d/$me.do.$n" ] && sh "$d/$me.do.$n"
[ -f "$d/$me.out.$n" ] && cat "$d/$me.out.$n"
exit $(cat "$d/$me.exit.$n" 2>/dev/null || echo 0)
`;

// Claude Code 대역: 입력이 한 줄에 메시지 하나(stream-json)로 오고, 결과를 낼 때까지 입력 통로가 열려 있다.
// 첫 줄(요청)만 읽고 일을 한 뒤, 남은 입력(진행 중에 보탠 말)은 끝날 때까지 받아 적는다.
const CLAUDE_STUB = `#!/bin/sh
d=$(dirname "$0"); me=$(basename "$0")
n=$(cat "$d/$me.n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$d/$me.n"
printf '%s\\n' "$@" > "$d/$me.args.$n"
IFS= read -r first; printf '%s\\n' "$first" > "$d/$me.stdin.$n"
echo "\${CLAUDE_CONFIG_DIR}" > "$d/$me.env.$n"
[ -f "$d/$me.do.$n" ] && sh "$d/$me.do.$n"
[ -f "$d/$me.out.$n" ] && cat "$d/$me.out.$n"
cat >> "$d/$me.more.$n"
exit $(cat "$d/$me.exit.$n" 2>/dev/null || echo 0)
`;

interface H extends World { bin: string; runner: SessionRunner; plan: (cli: string, n: number, step: { events?: Row[]; do?: string; exit?: number }) => void; read: (cli: string, what: string, n: number) => string; until: (cond: () => boolean) => Promise<void>; settle: () => Promise<void>; restore: () => void }

function setup(project: Row = { verify: [] }): H {
  const w = world(project);
  const bin = tmp('bin');
  for (const cli of ['claude', 'codex']) {
    writeFileSync(join(bin, cli), cli === 'claude' ? CLAUDE_STUB : STUB);
    chmodSync(join(bin, cli), 0o755);
  }
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  const until = async (cond: () => boolean) => {
    const end = Date.now() + 10_000;
    while (!cond()) {
      if (Date.now() > end) throw new Error('조건이 충족되지 않음(시간 초과)');
      runner.tick();
      await new Promise((r) => setTimeout(r, 15));
    }
  };
  return {
    ...w, bin, runner, until,
    plan: (cli, n, step) => {
      if (step.events) writeFileSync(join(bin, `${cli}.out.${n}`), `${step.events.map((e) => JSON.stringify(e)).join('\n')}\n`);
      if (step.do) writeFileSync(join(bin, `${cli}.do.${n}`), step.do);
      if (step.exit) writeFileSync(join(bin, `${cli}.exit.${n}`), String(step.exit));
    },
    read: (cli, what, n) => {
      const raw = existsSync(join(bin, `${cli}.${what}.${n}`)) ? readFileSync(join(bin, `${cli}.${what}.${n}`), 'utf8') : '';
      // Claude Code에는 요청이 JSON 한 줄로 간다. 그 안의 글만 꺼내 본다.
      if (cli !== 'claude' || (what !== 'stdin' && what !== 'more') || !raw.trim()) return raw;
      return raw.trim().split('\n').map((l) => (JSON.parse(l).message.content as Row[]).map((b) => b.text).join('')).join('\n---\n');
    },
    settle: () => until(() => runner.active.size === 0 && w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n === 0),
    restore: () => { process.env.PATH = path; for (const ac of runner.active.values()) ac.abort(); w.cleanup(); },
  };
}

const result = (text: string, session = 'cs-1', extra: Row = {}) => ({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: session, total_cost_usd: 0.012, usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 900, cache_creation_input_tokens: 0 }, ...extra });

test('Claude CLI 대화: CLI가 루프를 돌리고, Iris는 지침을 붙이고 기록을 남기고 끝난 뒤 검증을 직접 돌려 실패하면 돌려보낸다', async () => {
  const h = setup({ verify: ['test -f ok.txt'] });
  try {
    const prof = addProfile(h.db, { name: 'max', runner: 'claude', permission_mode: 'auto', instructions: '변경은 최소로.' }, 't');
    addLesson(h.db, { scope: 'project', project: 'demo', text: '파일을 추가할 때는 ok.txt도 함께 둔다', source: 't' }, 't');
    h.plan('claude', 1, {
      do: 'echo 1 > a.txt',
      events: [
        { type: 'system', subtype: 'init', session_id: 'cs-1' },
        { type: 'assistant', message: { model: 'claude-opus-5-5', content: [{ type: 'text', text: '만들겠습니다.' }, { type: 'tool_use', id: 'tu1', name: 'Write', input: { file_path: 'a.txt', content: '1' } }] } },
        { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'File created' }] } },
        result('a.txt를 만들었고 검증도 통과했습니다.'),
      ],
    });
    h.plan('claude', 2, { do: 'echo 1 > ok.txt', events: [{ type: 'assistant', message: { model: 'claude-opus-5-5', content: [{ type: 'text', text: 'ok.txt를 추가했습니다.' }] } }, result('ok.txt를 추가했습니다.')] });

    const s = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
    const turn = enqueueTurn(h.db, s.id, 'a.txt를 만들어줘', 'user:test');
    await h.settle();

    // 첫 호출: 새 대화, Iris의 승인 방식이 CLI 권한으로 번역되고, 지침(역할·교훈·검증 안내)이 붙는다. push 통로는 막는다.
    const a1 = h.read('claude', 'args', 1).split('\n');
    assert.ok(!a1.includes('--resume'));
    // 승인 방식이 무엇이든 CLI의 권한은 "기본"으로 두고, 승인이 필요한 호출을 Iris의 승인 도구에 묻게 한다. 미리 허용하는 도구 목록을 주지 않는다.
    assert.equal(a1[a1.indexOf('--permission-mode') + 1], 'default');
    assert.equal(a1[a1.indexOf('--permission-prompt-tool') + 1], 'mcp__iris__approve');
    assert.ok(!a1.includes('bypassPermissions') && !a1.includes('--dangerously-skip-permissions'), '권한 검사를 끄거나 건너뛰지 않는다');
    // 미리 허용하는 것은 하네스 자신의 도구(할 일 목록 등)뿐이다. 쓰기·실행 도구는 하나도 미리 허용하지 않는다.
    assert.deepEqual(a1.slice(a1.indexOf('--allowedTools') + 1, a1.indexOf('--disallowedTools')), irisCliToolNames());
    assert.ok(irisCliToolNames().every((n) => n.startsWith('mcp__iris__')) && !irisCliToolNames().includes('mcp__iris__approve'));
    const mcp = JSON.parse(a1[a1.indexOf('--mcp-config') + 1]!).mcpServers.iris;
    assert.deepEqual(mcp.args.slice(1), ['mcp-approve', '--session', s.id]);
    assert.equal(mcp.env.IRIS_HOME, h.db.home);
    assert.ok(a1.includes('Bash(git push:*)'));
    const sys = h.read('claude', 'args', 1);
    assert.match(sys, /변경은 최소로\.[\s\S]*ok\.txt도 함께 둔다/);
    assert.match(sys, /하네스가 검증 명령\(`test -f ok\.txt`\)을 직접 돌린다/);
    assert.equal(h.read('claude', 'stdin', 1), 'a.txt를 만들어줘');

    // 자기보고("통과했습니다")와 무관하게 하네스가 검증을 돌렸고, 실패해서 같은 CLI 대화로 돌려보냈다
    const a2 = h.read('claude', 'args', 2).split('\n');
    assert.equal(a2[a2.indexOf('--resume') + 1], 'cs-1', 'CLI의 대화를 이어 간다');
    assert.match(h.read('claude', 'stdin', 2), /검증 명령을 직접 돌렸고 실패[\s\S]*test -f ok\.txt/);
    assert.deepEqual(h.db.all("SELECT passed FROM evidence WHERE session_id = ? AND kind = 'chat_verify' ORDER BY created_at", s.id).map((e) => e.passed), [0, 1]);
    assert.equal(h.db.get('SELECT status FROM turns WHERE id = ?', turn.id)!.status, 'done');

    // 기록: CLI가 한 일이 Iris의 대화 기록에 블록으로 남는다
    const kinds = allMessages(h.db, s.id).map((m) => `${m.role}:${(m.content as Row[]).map((b) => b.type).join('+')}${m.kind === 'harness' ? '(하네스)' : ''}`);
    assert.deepEqual(kinds, ['user:text', 'assistant:text+tool_use', 'user:tool_result', 'user:text(하네스)', 'assistant:text']);
    const st = getSession(h.db, s.id);
    assert.deepEqual(st.state.cli_session, { runner: 'claude', id: 'cs-1' });
    assert.equal(st.state.last_verify.passed, true);
    assert.equal(st.status, 'idle');
    const j = recentJournal(h.db, h.project.id, null);
    assert.deepEqual([j.length, j[0]!.outcome, j[0]!.files.sort().join(',')], [1, '완료·검증 통과', 'a.txt,ok.txt']);
    // 사용량: 계정이 없는 프로필(CLI 기본 로그인)도 호출과 토큰이 남는다
    const calls = h.db.all('SELECT model, input, output, cache_read, ok FROM model_calls WHERE session_id = ? ORDER BY id', s.id);
    assert.deepEqual(calls.map((c) => [c.model, c.input, c.output, c.cache_read, c.ok]), [['claude-opus-5-5', 100, 20, 900, 1], ['claude-opus-5-5', 100, 20, 900, 1]]);
    assert.equal(h.db.get<{ n: number }>('SELECT count(*) AS n FROM lesson_uses WHERE session_id = ?', s.id)!.n, 1, '어느 교훈이 들어갔는지 남는다');

    // 다음 요청은 같은 CLI 대화를 이어 가고, 승인 방식을 계획으로 바꾸면 읽기 전용으로 넘어간다
    h.db.run("UPDATE sessions SET permission_mode = 'plan' WHERE id = ?", s.id);
    h.plan('claude', 3, { events: [result('파일은 두 개입니다.')] });
    enqueueTurn(h.db, s.id, '파일이 몇 개야?', 'user:test');
    await h.settle();
    const a3 = h.read('claude', 'args', 3).split('\n');
    assert.deepEqual([a3[a3.indexOf('--resume') + 1], a3[a3.indexOf('--permission-mode') + 1]], ['cs-1', 'plan']);
    assert.ok(!a3.includes('--permission-prompt-tool'), '계획 방식은 읽기만이라 물을 일이 없다');
  } finally {
    h.restore();
  }
});

test('Claude CLI 대화: 로그인이 풀렸으면 계정을 막고 재로그인을 요청하며, 대체 계정이 있으면 그쪽으로 옮긴다. 계정이 없으면 어떻게 로그인하는지 알려 준다', async () => {
  const h = setup();
  try {
    const { account: a } = addAccount(h.db, { name: 'max-1', runner: 'claude', config_dir: join(h.bin, 'cfg1') }, 't');
    const { account: b } = addAccount(h.db, { name: 'max-2', runner: 'claude', config_dir: join(h.bin, 'cfg2') }, 't');
    const prof = addProfile(h.db, { name: 'max', runner: 'claude', account: a.id, fallback_accounts: [b.id] }, 't');
    h.plan('claude', 1, { exit: 1, events: [{ type: 'result', subtype: 'error', is_error: true, result: 'Invalid API key · Please run /login', session_id: 'x' }] });
    h.plan('claude', 2, { events: [result('안녕하세요.', 'cs-2')] });
    const s = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
    const turn = enqueueTurn(h.db, s.id, '안녕', 'user:test');
    await h.settle();
    assert.equal(h.db.get('SELECT status FROM turns WHERE id = ?', turn.id)!.status, 'done');
    assert.deepEqual([h.read('claude', 'env', 1).trim(), h.read('claude', 'env', 2).trim()], [join(h.bin, 'cfg1'), join(h.bin, 'cfg2')], '계정마다 그 계정의 로그인 폴더로 CLI를 띄운다');
    assert.equal(listAccounts(h.db).find((x) => x.id === a.id)!.states[0]!.status, 'auth_blocked');
    const item = listInbox(h.db)[0]!;
    assert.equal(item.kind, 'account_auth');
    assert.match(item.body, /CLAUDE_CONFIG_DIR=.*cfg1.* claude {2}→ {2}\/login/);
    assert.ok(listEvents(h.db).some((e) => e.type === 'account.moved'));
    assert.deepEqual(accountUsage(h.db).filter((u) => u.name.startsWith('max')).map((u) => [u.name, u.today.calls, u.failed_today]), [['max-1', 0, 1], ['max-2', 1, 0]]);

    // 계정을 등록하지 않은 프로필(CLI 기본 로그인): 실패 이유와 로그인 방법을 그대로 알려 준다
    const bare = addProfile(h.db, { name: 'bare', runner: 'claude' }, 't');
    h.plan('claude', 3, { exit: 1, events: [{ type: 'result', is_error: true, result: 'Not logged in · Please run /login' }] });
    const s2 = createSession(h.db, { profile: bare.id, project: 'demo' }, 'user:test');
    const t2 = enqueueTurn(h.db, s2.id, '안녕', 'user:test');
    await h.until(() => h.db.get('SELECT status FROM turns WHERE id = ?', t2.id)!.status === 'failed');
    assert.match(h.db.get('SELECT error FROM turns WHERE id = ?', t2.id)!.error, /claude CLI가 로그인돼 있지 않습니다[\s\S]*claude {2}→ {2}\/login/);

    // 대체 계정도 없이 막히면 실패가 아니라 기다린다
    updateProfile(h.db, prof.id, { fallback_accounts: [] }, 't');
    const t3 = enqueueTurn(h.db, s.id, '또', 'user:test');
    await h.until(() => h.db.get('SELECT status FROM turns WHERE id = ?', t3.id)!.status === 'waiting');
    assert.match(h.db.get('SELECT status_reason FROM sessions WHERE id = ?', s.id)!.status_reason, /max-1: 인증 막힘/);
  } finally {
    h.restore();
  }
});

test('Codex CLI 대화: 지침은 첫 지시 앞에 붙이고, 명령 실행과 답을 기록하며, 다음 요청은 같은 스레드를 이어 간다', async () => {
  const h = setup();
  try {
    const { account } = addAccount(h.db, { name: 'chatgpt', runner: 'codex' }, 't');
    const prof = addProfile(h.db, { name: 'gpt', runner: 'codex', account: account.id, model: 'gpt-x', permission_mode: 'edit' }, 't');
    h.plan('codex', 1, {
      events: [
        { type: 'thread.started', thread_id: 'th-9' }, { type: 'turn.started' },
        { type: 'error', message: 'Reconnecting... 1/5' },
        { type: 'item.completed', item: { id: 'i0', type: 'reasoning', text: '생각' } },
        { type: 'item.completed', item: { id: 'i1', type: 'command_execution', command: 'ls', aggregated_output: 'README.md\n', exit_code: 0, status: 'completed' } },
        { type: 'item.completed', item: { id: 'i2', type: 'agent_message', text: 'README.md 하나가 있습니다.' } },
        { type: 'turn.completed', usage: { input_tokens: 5000, cached_input_tokens: 4000, output_tokens: 60 } },
      ],
    });
    h.plan('codex', 2, { events: [{ type: 'item.completed', item: { id: 'i3', type: 'agent_message', text: '네.' } }, { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 1 } }] });
    const s = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '파일 목록 알려줘', 'user:test');
    await h.settle();
    const a1 = h.read('codex', 'args', 1).split('\n');
    assert.deepEqual(a1.slice(0, 3), ['exec', '-C', h.repo]);
    assert.ok(a1.includes('--json') && a1.includes('sandbox_mode="workspace-write"') && a1[a1.indexOf('-m') + 1] === 'gpt-x');
    assert.ok(!a1.some((x) => x.includes('dangerously')));
    assert.ok(a1.some((x) => x.startsWith('mcp_servers.iris.command=')) && a1.some((x) => x.startsWith('mcp_servers.iris.args=') && x.includes('--tools-only') && x.includes(s.id)) && a1.some((x) => x.startsWith('mcp_servers.iris.env={IRIS_HOME=')), '하네스 도구 서버를 붙인다(승인 도구는 빼고)');
    assert.match(h.read('codex', 'stdin', 1), /^\[Iris 하네스의 지침[\s\S]*---\n\n파일 목록 알려줘$/);
    const blocks = allMessages(h.db, s.id).flatMap((m) => (m.content as Row[]).map((b) => `${m.role}:${b.type}`));
    assert.deepEqual(blocks, ['user:text', 'assistant:tool_use', 'user:tool_result', 'assistant:text'], '재접속 알림과 생각은 기록하지 않는다');
    assert.deepEqual(accountUsage(h.db).find((u) => u.name === 'chatgpt')!.today, { calls: 1, input: 1000, output: 60, cache_read: 4000, cache_write: 0, tokens: 5060, cost: null }, '캐시에서 읽은 입력은 따로 센다');

    // 붙인 이미지는 -i 로 직접 넘긴다
    const img = saveImage(h.db.home, s.id, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'), 'a.png');
    enqueueTurn(h.db, s.id, '고마워', 'user:test', [img]);
    await h.settle();
    const a2 = h.read('codex', 'args', 2).split('\n');
    assert.deepEqual(a2.slice(0, 5), ['exec', 'resume', 'th-9', '-i', img.path]);
    assert.equal(h.read('codex', 'stdin', 2), '고마워', '지침은 대화를 시작할 때 한 번만 붙인다');

    // 대화가 되는 실행기는 native · claude · codex 뿐이다
    const sh = addProfile(h.db, { name: 'sh', runner: 'fake' }, 't');
    assert.throws(() => createSession(h.db, { profile: sh.id, project: 'demo' }, 't'), /native · claude · codex/);
  } finally {
    h.restore();
  }
});

test('Codex CLI 대화로 이어 가기: 옛 대화의 발췌는 첫 지시에만 붙고(참고 자료 표시), 기록에는 사용자가 쓴 글만, 실행기 세션은 옮기지 않는다', async () => {
  const h = setup();
  try {
    const { account } = addAccount(h.db, { name: 'chatgpt', runner: 'codex' }, 't');
    const prof = addProfile(h.db, { name: 'gpt', runner: 'codex', account: account.id, model: 'gpt-x', permission_mode: 'edit' }, 't');
    const old = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
    addMessage(h.db, old.id, 'user', [{ type: 'text', text: '빌드 방법 알려줘' }]);
    addMessage(h.db, old.id, 'assistant', [{ type: 'text', text: 'npm run build 입니다.' }]);
    addMessage(h.db, old.id, 'user', [{ type: 'tool_result', tool_use_id: 't1', content: 'PASSWORD=fake-pw-123' }]);
    patchSession(h.db, old.id, { state: { cli_session: { runner: 'codex', id: 'th-old' } } });
    const n = continueSession(h.db, old.id, {}, 'user:test');
    const ev = (text: string, id: string) => ({ events: [{ type: 'thread.started', thread_id: 'th-new' }, { type: 'item.completed', item: { id, type: 'agent_message', text } }, { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } }] });
    h.plan('codex', 1, ev('네', 'i1'));
    h.plan('codex', 2, ev('또', 'i2'));
    enqueueTurn(h.db, n.id, '이어서 하자', 'user:test');
    await h.settle();
    enqueueTurn(h.db, n.id, '그다음', 'user:test');
    await h.settle();
    const first = h.read('codex', 'stdin', 1);
    assert.ok(!h.read('codex', 'args', 1).includes('th-old'), '옛 실행기 세션을 이어 가지 않는다');
    assert.match(first, /참고 자료/);
    assert.match(first, /npm run build 입니다\./);
    assert.match(first, /이어서 하자$/);
    assert.ok(!first.includes('fake-pw-123'), '도구 결과는 발췌에 없다');
    assert.equal(h.read('codex', 'stdin', 2), '그다음', '두 번째 턴에는 붙지 않는다');
    const users = allMessages(h.db, n.id).filter((m) => m.role === 'user' && m.kind === 'normal').map((m) => (m.content as Row[])[0]!.text);
    assert.deepEqual(users, ['이어서 하자', '그다음']);
    assert.ok(getSession(h.db, n.id).state.carry.delivered_at > 0);
  } finally {
    h.restore();
  }
});

test('Claude CLI 대화로 이어 가기: 첫 요청이 계정 대기에 들어가도 발췌는 대기 뒤 실제 실행기 요청에 붙고, 그때 전달 기록이 남는다', async () => {
  const h = setup();
  try {
    const { account: a } = addAccount(h.db, { name: 'max-1', runner: 'claude', config_dir: join(h.bin, 'cfg1') }, 't');
    const prof = addProfile(h.db, { name: 'max', runner: 'claude', account: a.id }, 't');
    const old = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
    addMessage(h.db, old.id, 'user', [{ type: 'text', text: '배포 방법 알려줘' }]);
    addMessage(h.db, old.id, 'assistant', [{ type: 'text', text: '배포는 make ship 입니다.' }]);
    const status = (id: string) => h.db.get('SELECT status FROM turns WHERE id = ?', id)!.status;
    const release = (id: string) => {
      h.db.run('DELETE FROM account_states WHERE account_id = ?', a.id);
      h.db.run('UPDATE turns SET wait_until = ? WHERE id = ?', Date.now() - 1, id);
    };
    const carryOf = (id: string) => getSession(h.db, id).state.carry;

    // 1) 실행기를 부르기 전에 계정이 막혀 기다린다 → 그동안 전달 기록이 없다 → 풀린 뒤 첫 실제 요청에 발췌가 붙는다.
    setAccountState(h.db, a.id, '*', { status: 'limited', reason: '시험용 한도', release_at: Date.now() + 3_600_000 }, 'test');
    const n1 = continueSession(h.db, old.id, {}, 'user:test');
    const t1 = enqueueTurn(h.db, n1.id, '이어서 하자', 'user:test');
    await h.until(() => status(t1.id) === 'waiting' && h.runner.active.size === 0);
    assert.equal(h.read('claude', 'stdin', 1), '', '실행기를 아직 부르지 않았다');
    assert.equal(carryOf(n1.id).delivered_at, null, '건네지 않은 발췌를 건넸다고 적지 않는다');
    h.plan('claude', 1, { events: [result('네', 'cs-n1')] });
    release(t1.id);
    await h.until(() => status(t1.id) === 'done');
    const first = h.read('claude', 'stdin', 1);
    assert.match(first, /참고 자료/);
    assert.match(first, /배포는 make ship 입니다\./);
    assert.match(first, /이어서 하자/);
    assert.ok(carryOf(n1.id).delivered_at > 0);

    // 2) 첫 실제 요청이 한도로 실패해 기다리게 되면 → 풀린 뒤 다시 보내는 요청에도 발췌가 붙는다.
    const n2 = continueSession(h.db, old.id, {}, 'user:test');
    const reset = Math.floor(Date.now() / 1000) + 3 * 3600;
    h.plan('claude', 2, { exit: 1, events: [{ type: 'result', subtype: 'success', is_error: true, result: `Claude AI usage limit reached|${reset}`, session_id: 'cs-l' }] });
    const t2 = enqueueTurn(h.db, n2.id, '다시 이어서', 'user:test');
    await h.until(() => status(t2.id) === 'waiting' && h.runner.active.size === 0);
    assert.match(h.read('claude', 'stdin', 2), /배포는 make ship 입니다\./);
    assert.equal(carryOf(n2.id).delivered_at, null, '한도로 실패한 요청은 건넨 것으로 치지 않는다');
    h.plan('claude', 3, { events: [result('네', 'cs-n2')] });
    release(t2.id);
    await h.until(() => status(t2.id) === 'done');
    assert.match(h.read('claude', 'stdin', 3), /참고 자료[\s\S]*배포는 make ship 입니다\.[\s\S]*다시 이어서/);
    assert.ok(carryOf(n2.id).delivered_at > 0);
    h.plan('claude', 4, { events: [result('또 네', 'cs-n2')] });
    enqueueTurn(h.db, n2.id, '그다음', 'user:test');
    await h.settle();
    assert.equal(h.read('claude', 'stdin', 4), '그다음', '건넨 뒤에는 붙지 않는다');
    const users = allMessages(h.db, n2.id).filter((m) => m.role === 'user' && m.kind === 'normal').map((m) => (m.content as Row[])[0]!.text);
    assert.deepEqual(users, ['다시 이어서', '그다음'], '기록에는 사용자가 쓴 글만');
  } finally {
    h.restore();
  }
});

test('CLI 승인 다리: Claude Code의 도구 호출을 하네스 본체와 같은 규칙으로 판정하고, 물어야 하면 확인함에서 답을 기다린다', async () => {
  const h = setup();
  try {
    const prof = addProfile(h.db, { name: 'max', runner: 'claude', permission_mode: 'edit' }, 't');
    const s = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
    const cwd = h.repo;
    assert.deepEqual([classifyCliTool('Bash', { command: 'git status' }, cwd).kind, classifyCliTool('Bash', { command: 'npm test' }, cwd).kind, classifyCliTool('Bash', { command: 'git push origin main' }, cwd).kind, classifyCliTool('Bash', { command: 'rm -rf build' }, cwd).kind], ['read', 'exec', 'external', 'destructive']);
    assert.deepEqual([classifyCliTool('Edit', { file_path: 'a.ts' }, cwd).kind, classifyCliTool('Write', { file_path: '/etc/hosts' }, cwd).outside, classifyCliTool('WebFetch', { url: 'https://x' }, cwd).kind, classifyCliTool('mcp__x__y', {}, cwd).kind], ['write', '/etc/hosts', 'network', 'exec']);

    const quick = (tool: string, input: Row, id: string) => decideCliTool(h.db, s.id, tool, input, id, { pollMs: 5 });
    // 수정 자동: 파일 수정과 읽기 전용 명령은 묻지 않는다
    assert.deepEqual(await quick('Edit', { file_path: 'a.ts', old_string: 'x', new_string: 'y' }, 't1'), { behavior: 'allow', updatedInput: { file_path: 'a.ts', old_string: 'x', new_string: 'y' } });
    assert.equal((await quick('Bash', { command: 'git status' }, 't2')).behavior, 'allow');
    assert.equal(listInbox(h.db).length, 0);

    // 명령 실행은 묻는다: 확인함에 올라가고, 답할 때까지 기다린다
    let done: Row | null = null;
    const pending = quick('Bash', { command: 'npm test' }, 't3').then((d) => (done = d));
    await h.until(() => listInbox(h.db).length === 1);
    assert.equal(done, null);
    const item = listInbox(h.db)[0]!;
    assert.deepEqual([item.kind, item.session_id], ['tool_approval', s.id]);
    assertAsk(item, 'tool_approval');
    assert.match(item.body, /명령을 실행합니다[\s\S]*\$ npm test/);
    assert.equal(getSession(h.db, s.id).status, 'waiting_approval');
    resolveInbox(h.db, item.id, 'allow_always', undefined, 'user:discord:1');
    await pending;
    assert.equal(done!.behavior, 'allow');
    assert.equal((await quick('Bash', { command: 'npm run build' }, 't4')).behavior, 'allow', '"이 세션에서 계속 허용"은 같은 종류의 다음 호출에 적용된다');

    // 외부 공개는 계속 허용과 무관하게 다시 묻고, 거부하면 이유가 CLI에게 간다
    const p2 = quick('Bash', { command: 'git push origin main' }, 't5');
    await h.until(() => listInbox(h.db).length === 1);
    assert.match(listInbox(h.db)[0]!.body, /외부에 공개/);
    resolveInbox(h.db, listInbox(h.db)[0]!.id, 'deny', '지금은 안 돼', 'user:web');
    assert.deepEqual(await p2, { behavior: 'deny', message: '사용자가 거부하고 이렇게 말했습니다: "지금은 안 돼". 이 말을 따르세요.' }, '거부하면서 적은 메모가 그대로 전해진다');

    // 하네스 데이터 폴더는 어느 방식에서도 막힌다. 계획 방식은 쓰기를 묻지 않고 막는다
    assert.match(((await quick('Read', { file_path: join(h.db.home, 'iris.db') }, 't6')) as Row).message, /데이터 폴더는 에이전트가/);
    h.db.run("UPDATE sessions SET permission_mode = 'plan' WHERE id = ?", s.id);
    assert.match(((await quick('Write', { file_path: 'b.ts', content: 'x' }, 't7')) as Row).message, /계획 모드/);
    assert.equal(listInbox(h.db).length, 0);
    assert.deepEqual(h.db.all("SELECT tool, outcome FROM tool_calls WHERE session_id = ? ORDER BY id", s.id).map((r) => `${r.tool}:${r.outcome}`), ['cli:Edit:ok', 'cli:Bash:ok', 'cli:Bash:ok', 'cli:Bash:ok', 'cli:Bash:denied', 'cli:Read:denied', 'cli:Write:denied'], '기능 사용 집계에 잡힌다');
  } finally {
    h.restore();
  }
});

test('CLI 승인 다리: MCP 서버로 떠서 초기화·도구 목록·호출에 답하고, 결과를 글 블록 하나의 JSON으로 돌려준다', async () => {
  const h = setup();
  try {
    const prof = addProfile(h.db, { name: 'max', runner: 'claude', permission_mode: 'ask' }, 't');
    const s = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(import.meta.dirname, '..', 'bin', 'iris.mjs'), 'mcp-approve', '--session', s.id], { env: { ...process.env, IRIS_HOME: h.db.home }, stdio: ['pipe', 'pipe', 'pipe'] });
    const got: Row[] = [];
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d;
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (line.trim()) got.push(JSON.parse(line));
      }
    });
    const send = (m: Row) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    const reply = async (id: number) => { await h.until(() => got.some((g) => g.id === id)); return got.find((g) => g.id === id)!; };
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: 'x' } } });
    const init = await reply(1);
    assert.deepEqual([init.result.protocolVersion, init.result.serverInfo.name, Object.keys(init.result.capabilities)], ['2025-06-18', 'iris', ['tools']]);
    send({ method: 'notifications/initialized' });
    send({ id: 2, method: 'tools/list' });
    assert.deepEqual((await reply(2)).result.tools.map((t: Row) => t.name), ['approve', 'todo', 'user_todo', 'calendar', 'calendar_write', 'email', 'email_draft', 'email_send', 'recall', 'remember', 'request_review', 'propose_task', 'propose_schedule', 'handoff', 'mail'], 'Claude Code에서는 mcp__iris__<이름>이 된다');

    // 읽기 전용 명령은 바로 허용
    send({ id: 3, method: 'tools/call', params: { name: 'approve', arguments: { tool_name: 'Bash', input: { command: 'ls -la' }, tool_use_id: 'toolu_a' } } });
    const r3 = (await reply(3)).result;
    assert.deepEqual(Object.keys(r3), ['content'], '구조화 결과를 따로 붙이지 않는다');
    assert.deepEqual(r3.content.map((c: Row) => c.type), ['text']);
    assert.deepEqual(JSON.parse(r3.content[0].text), { behavior: 'allow', updatedInput: { command: 'ls -la' } });

    // 쓰기는 묻는다(묻기 방식): 다른 프로세스(웹·CLI·Discord)가 확인함에 답하면 그 답이 돌아간다
    send({ id: 4, method: 'tools/call', params: { name: 'approve', arguments: { tool_name: 'Write', input: { file_path: 'x.txt', content: 'hi' }, tool_use_id: 'toolu_b' } } });
    await h.until(() => listInbox(h.db).length === 1);
    assert.equal(got.some((g) => g.id === 4), false, '답이 올 때까지 기다린다');
    resolveInbox(h.db, listInbox(h.db)[0]!.id, 'deny', undefined, 'user:web');
    assert.deepEqual(JSON.parse((await reply(4)).result.content[0].text).behavior, 'deny');

    send({ id: 5, method: 'tools/call', params: { name: 'nope', arguments: {} } });
    assert.equal((await reply(5)).error.code, -32602);

    // 하네스 도구: CLI 안의 모델이 할 일 목록·기억·일정 제안을 쓰면 하네스 본체의 대화와 같은 곳에 남는다
    send({ id: 6, method: 'tools/call', params: { name: 'todo', arguments: { items: [{ text: '설계', status: 'done' }, { text: '구현', status: 'doing' }] } } });
    assert.match((await reply(6)).result.content[0].text, /완료 1\/2.*다음: 구현/);
    assert.deepEqual(getSession(h.db, s.id).state.todo, [{ text: '설계', status: 'done' }, { text: '구현', status: 'doing' }]);
    send({ id: 7, method: 'tools/call', params: { name: 'remember', arguments: { text: '배포 전에는 반드시 마이그레이션을 먼저 돌린다', kind: 'rule' } } });
    assert.match((await reply(7)).result.content[0].text, /저장했습니다/);
    assert.equal(h.db.get<{ n: number }>("SELECT count(*) AS n FROM lessons WHERE text LIKE '%마이그레이션%' AND origin_session_id = ?", s.id)!.n, 1);
    send({ id: 8, method: 'tools/call', params: { name: 'propose_schedule', arguments: { name: '아침 점검', cron: '0 9 * * 1-5', title: '의존성 점검', body: '오래된 의존성을 찾아 보고한다.' } } });
    assert.match((await reply(8)).result.content[0].text, /일정 제안을 올렸습니다/);
    const prop = listInbox(h.db).find((i) => i.kind === 'schedule_proposal')!;
    assert.equal(prop.session_id, s.id);
    // 틀린 주기 식은 사용자에게 올리기 전에 오류로 돌려보낸다
    send({ id: 9, method: 'tools/call', params: { name: 'propose_schedule', arguments: { name: '엉터리', cron: '매일 아침', title: 't', body: 'b' } } });
    assert.equal((await reply(9)).result.isError, true);
    // 승인하면 일정이 실제로 생긴다
    resolveInbox(h.db, prop.id, 'approve', undefined, 'user:web');
    assert.deepEqual(h.db.all('SELECT name, cron, title FROM schedules').map((r) => ({ ...r })), [{ name: '아침 점검', cron: '0 9 * * 1-5', title: '의존성 점검' }]);
    // 기능 사용 집계에는 하네스 본체와 같은 이름으로 남는다
    assert.deepEqual(h.db.all<{ tool: string }>("SELECT tool FROM tool_calls WHERE session_id = ? AND tool NOT LIKE 'cli:%' AND outcome = 'ok' ORDER BY id", s.id).map((r) => r.tool), ['todo', 'remember', 'propose_schedule']);
    child.stdin.end();
    await new Promise((r) => child.once('exit', r));
  } finally {
    h.restore();
  }
});

test('Claude CLI 대화 — 진행 중 피드백: 요청이 도는 동안 보낸 말은 끝나기를 기다리지 않고 같은 입력 통로로 전해진다', async () => {
  const h = setup();
  process.env.IRIS_STEER_POLL_MS = '20';
  try {
    const prof = addProfile(h.db, { name: 'max', runner: 'claude', permission_mode: 'auto' }, 't');
    // 대역 CLI는 일을 하다가 입력 통로에서 한 줄을 더 받을 때까지 기다린다(= 사용자가 도중에 보탠 말).
    h.plan('claude', 1, { do: `IFS= read -r extra; printf '%s\\n' "$extra" > "$(dirname "$0")/claude.got.1"`, events: [{ type: 'assistant', message: { model: 'claude-opus-5-5', content: [{ type: 'text', text: '표 형식으로 바꿔서 끝냈습니다.' }] } }, result('표 형식으로 바꿔서 끝냈습니다.')] });
    const s = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
    const t1 = enqueueTurn(h.db, s.id, '보고서를 써줘', 'user:test');
    await h.until(() => existsSync(join(h.bin, 'claude.stdin.1')));
    const t2 = enqueueTurn(h.db, s.id, '아, 목록 말고 표로 해줘', 'user:test');
    await h.settle();

    const a1 = h.read('claude', 'args', 1).split('\n');
    assert.equal(a1[a1.indexOf('--input-format') + 1], 'stream-json', '입력도 한 줄에 메시지 하나로 준다');
    assert.equal(h.read('claude', 'stdin', 1), '보고서를 써줘');
    assert.match(readFileSync(join(h.bin, 'claude.got.1'), 'utf8'), /아, 목록 말고 표로 해줘/, 'CLI가 도는 중에 보탠 말을 받았다');
    assert.equal(readFileSync(join(h.bin, 'claude.n'), 'utf8').trim(), '1', 'CLI를 다시 띄우지 않았다');
    // 보탠 말은 따로 실행되지 않고 "합침"으로 끝난다. 기록에는 보낸 순서대로 남는다.
    assert.deepEqual(h.db.all('SELECT id, status, stop_reason FROM turns WHERE session_id = ? ORDER BY created_at', s.id).map((t) => `${t.id === t1.id ? 't1' : t.id === t2.id ? 't2' : '?'}:${t.status}:${t.stop_reason}`), ['t1:done:end_turn', 't2:done:merged']);
    const msgs = allMessages(h.db, s.id);
    assert.deepEqual(msgs.map((m) => `${m.role}:${(m.content as Row[])[0]!.text}`), ['user:보고서를 써줘', 'user:아, 목록 말고 표로 해줘', 'assistant:표 형식으로 바꿔서 끝냈습니다.']);
    assert.equal(msgs[1]!.meta.steer, true);
    assert.ok(listEvents(h.db, { limit: 50 }).some((e) => e.type === 'turn.merged'));

    // 다른 대화에서 넘어온 요청은 합치지 않는다(승인 방식이 달라 제 차례에 따로 돈다)
    h.plan('claude', 2, { do: 'sleep 0.3', events: [result('첫 일 끝')] });
    h.plan('claude', 3, { events: [result('넘겨받은 일 끝')] });
    enqueueTurn(h.db, s.id, '다음 일', 'user:test');
    await h.until(() => existsSync(join(h.bin, 'claude.stdin.2')));
    const t4 = enqueueTurn(h.db, s.id, '다른 대화가 넘긴 일', 'agent:x', [], { kind: 'handoff', handoff_id: 'h1', from_session: 'x' });
    await h.settle();
    assert.equal(h.db.get('SELECT stop_reason FROM turns WHERE id = ?', t4.id)!.stop_reason, 'end_turn');
    assert.equal(h.read('claude', 'stdin', 3), '다른 대화가 넘긴 일');
  } finally {
    delete process.env.IRIS_STEER_POLL_MS;
    h.restore();
  }
});

test('Claude CLI 대화 — 상한: 호출 상한과 남은 하루 예산을 CLI에 넘기고, 상한에 닿아 멈춘 것은 실패가 아니라 "이어서"로 계속할 수 있는 멈춤이다', async () => {
  const h = setup({ verify: ['false'] });
  try {
    const { account } = addAccount(h.db, { name: 'sub', runner: 'claude', price_in: 10, price_out: 10, daily_budget_usd: 5 }, 't');
    const prof = addProfile(h.db, { name: 'max', runner: 'claude', account: account.id, permission_mode: 'auto' }, 't');
    assert.equal(prof.max_turns, 200, 'Claude Code 프로필의 기본 상한');
    updateProfile(h.db, prof.id, { max_turns: 7 }, 't');
    h.plan('claude', 1, {
      do: 'echo 1 > half.txt', exit: 1,
      events: [{ type: 'assistant', message: { model: 'claude-opus-5-5', content: [{ type: 'text', text: '절반쯤 했습니다.' }] } }, { ...result(''), subtype: 'error_max_turns', is_error: true, result: null, errors: ['Reached maximum number of turns (7)'] }],
    });
    const s = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
    const turn = enqueueTurn(h.db, s.id, '큰 일', 'user:test');
    await h.settle();
    const a1 = h.read('claude', 'args', 1).split('\n');
    assert.equal(a1[a1.indexOf('--max-turns') + 1], '7');
    assert.equal(a1[a1.indexOf('--max-budget-usd') + 1], '5.00', '오늘 남은 예산');
    const t = h.db.get('SELECT status, stop_reason, error FROM turns WHERE id = ?', turn.id)!;
    assert.deepEqual([t.status, t.stop_reason, t.error], ['done', 'budget', null]);
    const texts = allMessages(h.db, s.id).filter((m) => m.role === 'assistant').map((m) => (m.content as Row[])[0]!.text);
    assert.equal(texts[0], '절반쯤 했습니다.');
    assert.match(texts[1], /호출 상한\(7회\)에 닿아 멈췄습니다[\s\S]*이어서/);
    assert.equal(readFileSync(join(h.bin, 'claude.n'), 'utf8').trim(), '1', '하다 만 상태를 검증해 돌려보내지 않는다');
    assert.equal(listAccounts(h.db).find((a) => a.id === account.id)!.state?.status ?? 'ok', 'ok', '계정을 막지 않는다');
  } finally {
    h.restore();
  }
});

test('CLI 승인 다리 — 보호 경로와 거부 누적 차단기', async () => {
  const h = setup();
  try {
    const prof = addProfile(h.db, { name: 'max', runner: 'claude', permission_mode: 'auto' }, 't');
    const s = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
    h.db.run('UPDATE sessions SET unattended = 1 WHERE id = ?', s.id);
    const quick = (tool: string, input: Row, id: string) => decideCliTool(h.db, s.id, tool, input, id, { pollMs: 5 });
    // 자동 방식이어도 보호 경로는 묻는다. 지켜보는 사람이 없으면 묻는 대신 막는다.
    assert.equal(classifyCliTool('Write', { file_path: '.git/hooks/pre-commit', content: 'x' }, h.repo).guarded, '.git/hooks/pre-commit');
    assert.equal(classifyCliTool('Bash', { command: 'echo TOKEN=1 >> .env' }, h.repo).guarded, '.env');
    assert.equal(classifyCliTool('Edit', { file_path: 'src/a.ts' }, h.repo).guarded, undefined);
    assert.equal((await quick('Write', { file_path: 'src/a.ts', content: 'x' }, 'g0')).behavior, 'allow');
    const d1 = (await quick('Write', { file_path: '.git/hooks/pre-commit', content: 'x' }, 'g1')) as Row;
    assert.match(d1.message, /보호 경로를 바꾸려 합니다: \.git\/hooks\/pre-commit/);
    assert.doesNotMatch(d1.message, /연속/);
    const d2 = (await quick('Bash', { command: 'echo TOKEN=1 >> .env' }, 'g2')) as Row;
    assert.match(d2.message, /보호 경로/);
    // 세 번째 거부에서 차단기가 올라간다: 도구를 더 쓰지 말고 보고하라고 알린다
    const d3 = (await quick('Edit', { file_path: '.github/workflows/ci.yml', old_string: 'a', new_string: 'b' }, 'g3')) as Row;
    assert.match(d3.message, /승인되지 않은 동작이 연속 3번[\s\S]*도구를 더 쓰지 말고/);
    assert.equal(getSession(h.db, s.id).state.turn.breaker, true);
    assert.ok(listEvents(h.db, { limit: 50 }).some((e) => e.type === 'tool.breaker'));
    // 올라간 뒤에도 읽기와 평범한 쓰기는 된다(막힌 것은 승인이 필요한 동작뿐)
    assert.equal((await quick('Read', { file_path: 'README.md' }, 'g4')).behavior, 'allow');

    // 사람이 지켜보는 대화: 차단기가 올라간 뒤에는 확인함에 올리지 않고 바로 돌려보낸다
    h.db.run('UPDATE sessions SET unattended = 0 WHERE id = ?', s.id);
    h.db.run("UPDATE sessions SET state = json_set(state, '$.turn.breaker', json('true'), '$.turn.deny_streak', 3) WHERE id = ?", s.id);
    const d5 = (await quick('Bash', { command: 'git push origin main' }, 'g5')) as Row;
    assert.match(d5.message, /앞선 거부가 이어져 이번 요청에서는 더 묻지 않습니다/);
    assert.equal(listInbox(h.db).length, 0);
  } finally {
    h.restore();
  }
});

test('Claude CLI 대화: 시험 상태의 계정은 턴 1건만 시험하고, 모델의 첫 응답이 오면 끝나기 전에 계정을 풀어 기다리던 턴이 이어진다. CLI의 한도 안내 글은 응답으로 치지 않는다', async () => {
  const h = setup();
  try {
    const { account: a } = addAccount(h.db, { name: 'max-1', runner: 'claude', config_dir: join(h.bin, 'cfg1') }, 't');
    const prof = addProfile(h.db, { name: 'max', runner: 'claude', account: a.id }, 't');
    const probe = () => setAccountState(h.db, a.id, '*', { status: 'probe', reason: '해제 시각이 지나 시험 호출 1건을 허용(시험)' }, 'test');
    const waitingTurn = (text: string) => {
      const s = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
      const t = enqueueTurn(h.db, s.id, text, 'user:test');
      h.db.run("UPDATE turns SET status = 'waiting', wait_until = ? WHERE id = ?", Date.now() - 1, t.id);
      return t;
    };
    const status = (id: string) => h.db.get('SELECT status FROM turns WHERE id = ?', id)!.status;
    const stateOf = () => listAccounts(h.db).find((x) => x.id === a.id)!.states[0]?.status ?? 'ok';

    // 1) 시험 턴: 시작 알림 → (잠시 뒤) 모델의 첫 글 → 오래 일함. 그 사이 기다리던 턴이 이어진다.
    const answer = JSON.stringify({ type: 'assistant', message: { model: 'claude-opus-5-5', content: [{ type: 'text', text: '보고 있습니다.' }] } });
    h.plan('claude', 1, { do: `echo '${JSON.stringify({ type: 'system', subtype: 'init', session_id: 'cs-p' })}'; sleep 0.4; echo '${answer}'; sleep 3`, events: [result('시험 턴 끝', 'cs-p')] });
    h.plan('claude', 2, { events: [result('둘째 턴 답', 'cs-2')] });
    probe();
    const t1 = waitingTurn('첫째');
    const t2 = waitingTurn('둘째');
    h.runner.tick();
    assert.equal(h.runner.active.size, 1, '응답이 오기 전에는 시험 턴 1건만 깨운다');
    await new Promise((r) => setTimeout(r, 200));
    h.runner.tick();
    assert.equal(status(t2.id), 'waiting', 'CLI가 떴다는 것만으로는 풀지 않는다');
    assert.equal(stateOf(), 'probe');
    await h.until(() => status(t2.id) === 'done');
    assert.equal(status(t1.id), 'running', '시험 턴이 끝나기 전에 기다리던 턴이 이어졌다');
    assert.equal(stateOf(), 'ok');
    await h.settle();
    assert.equal(status(t1.id), 'done');

    // 2) 시험 턴이 CLI의 한도 안내 글(모델 응답 아님)과 함께 한도 오류로 끝나면: 풀지 않고 다시 한도 상태(새 해제 시각).
    const reset = Math.floor(Date.now() / 1000) + 3 * 3600;
    h.plan('claude', 3, { exit: 1, events: [
      { type: 'system', subtype: 'init', session_id: 'cs-l' },
      { type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text: `Claude AI usage limit reached|${reset}` }] } },
      { type: 'result', subtype: 'success', is_error: true, result: `Claude AI usage limit reached|${reset}`, session_id: 'cs-l' },
    ] });
    probe();
    const t3 = waitingTurn('셋째');
    const t4 = waitingTurn('넷째');
    await h.until(() => status(t3.id) === 'waiting' && stateOf() === 'limited' && h.runner.active.size === 0);
    assert.equal(listAccounts(h.db).find((x) => x.id === a.id)!.states[0]!.release_at, reset * 1000, '새 해제 시각을 쓴다');
    assert.equal(status(t4.id), 'waiting');
    assert.equal(h.read('claude', 'args', 4), '', '한도 오류를 가린 채 다른 턴을 던지지 않았다');
    assert.ok(!listEvents(h.db).filter((e) => e.type === 'account.state').slice(-2).some((e) => e.data.status === 'ok'), '한도 안내 글로는 풀지 않는다');

    // 3) 시험 턴이 응답 없이 다른 까닭으로 실패하면: 계정은 시험 상태로 남고 다음 턴이 시험한다.
    h.plan('claude', 4, { exit: 1, events: [{ type: 'result', subtype: 'error', is_error: true, result: '알 수 없는 오류', session_id: 'cs-e' }] });
    h.plan('claude', 5, { events: [result('넷째 턴 답', 'cs-4')] });
    probe();
    await h.until(() => status(t3.id) === 'failed' && status(t4.id) === 'done');
    assert.equal(stateOf(), 'ok');
  } finally {
    h.restore();
  }
});

test('시험 상태 계정에 큐 작업과 대화 턴이 함께 기다리면, 모델 응답이 오기 전에는 엔진 틱이 시험 호출 1건만 내보낸다', async () => {
  const h = setup();
  // 큐 작업 쪽 실행기 대역: 부른 기록을 남기고, 시험이 응답을 낼 때까지 붙잡아 둔다.
  const calls: { task: string; answer: () => void; finish: () => void }[] = [];
  const runner = {
    run: (req: Row) => new Promise<Row>((resolve) => {
      const finish = () => resolve({ ok: false, exitCode: null, finalText: '', failureClass: 'cancelled', failureDetail: '시험 끝' });
      req.signal.addEventListener('abort', finish);
      calls.push({ task: req.task.id, answer: () => req.onProgress?.({ activity: '보고 있습니다', reply: true }), finish });
    }),
  };
  const { Engine } = await import('../src/engine/engine.ts');
  const engine = new Engine(h.db, { tickMs: 10, runners: { claude: runner as never } });
  try {
    const { account: a } = addAccount(h.db, { name: 'max-1', runner: 'claude', config_dir: join(h.bin, 'cfg1') }, 't');
    const prof = addProfile(h.db, { name: 'max', runner: 'claude', account: a.id }, 't');
    const probe = () => setAccountState(h.db, a.id, '*', { status: 'probe', reason: '해제 시각이 지나 시험 호출 1건을 허용(시험)' }, 'test');
    const stateOf = () => listAccounts(h.db).find((x) => x.id === a.id)!.states[0]?.status ?? 'ok';
    const waitingTurn = (text: string) => {
      const s = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
      const t = enqueueTurn(h.db, s.id, text, 'user:test');
      h.db.run("UPDATE turns SET status = 'waiting', wait_until = ? WHERE id = ?", Date.now() - 1, t.id);
      return t;
    };
    const waitingTask = (title: string) => {
      const { task } = createTask(h.db, { project: 'demo', title, body: '일', profile: prof.id }, 'test');
      h.db.run("UPDATE tasks SET status = 'waiting', wait_until = ? WHERE id = ?", Date.now() - 1, task.id);
      return task.id as string;
    };
    const turnStatus = (id: string) => h.db.get('SELECT status FROM turns WHERE id = ?', id)!.status;
    const until = async (cond: () => boolean) => {
      const end = Date.now() + 10_000;
      while (!cond()) {
        if (Date.now() > end) throw new Error('조건이 충족되지 않음(시간 초과)');
        await engine.tick();
        await new Promise((r) => setTimeout(r, 15));
      }
    };

    // 1) 큐 작업과 대화 턴이 함께 기다린다: 한 틱에 시험은 1건만(큐 작업을 먼저 집어 실행을 기록한다).
    h.plan('claude', 1, { events: [result('턴 답', 'cs-1')] });
    probe();
    const k1 = waitingTask('작업 하나');
    const t1 = waitingTurn('턴 하나');
    await engine.tick();
    assert.equal(calls.length, 1, '큐 작업이 시험을 맡았다');
    assert.equal(engine.sessions.active.size, 0, '응답 전에는 대화 턴을 같이 던지지 않는다');
    await engine.tick();
    assert.equal(turnStatus(t1.id), 'waiting');
    assert.equal(h.read('claude', 'args', 1), '');
    // 시험 실행에서 모델 응답이 오면 계정이 풀리고, 기다리던 턴이 이어진다(시험 실행은 아직 도는 중).
    calls[0]!.answer();
    assert.equal(stateOf(), 'ok');
    await until(() => turnStatus(t1.id) === 'done');
    assert.equal(h.db.get('SELECT status FROM tasks WHERE id = ?', k1)!.status, 'running');
    cancelTask(h.db, k1, '시험 끝', 'test', { confirmed: true });

    // 2) 대화 턴이 시험 중(응답 전)일 때 큐 작업이 깨어나도 같이 나가지 않는다.
    const answer = JSON.stringify({ type: 'assistant', message: { model: 'claude-opus-5-5', content: [{ type: 'text', text: '보고 있습니다.' }] } });
    h.plan('claude', 2, { do: `echo '${JSON.stringify({ type: 'system', subtype: 'init', session_id: 'cs-p' })}'; sleep 0.8; echo '${answer}'; sleep 3`, events: [result('시험 턴 끝', 'cs-p')] });
    await until(() => engine.active.size === 0 && engine.sessions.idle());
    probe();
    const t2 = waitingTurn('턴 둘');
    await engine.tick();
    assert.equal(engine.sessions.active.size, 1, '대화 턴이 시험을 맡았다');
    const k2 = waitingTask('작업 둘');
    await engine.tick();
    await new Promise((r) => setTimeout(r, 200));
    await engine.tick();
    assert.equal(calls.length, 1, '대화 턴의 시험 응답 전에는 큐 작업을 던지지 않는다');
    assert.equal(h.db.get('SELECT status FROM tasks WHERE id = ?', k2)!.status, 'waiting');
    await until(() => calls.length === 2);
    assert.equal(calls[1]!.task, k2);
    assert.equal(turnStatus(t2.id), 'running', '대화 턴의 시험이 끝나기 전에 큐 작업이 이어졌다');
    assert.equal(stateOf(), 'ok');
  } finally {
    await engine.stop();
    h.restore();
  }
});

test('Claude CLI 대화: CLI가 알려 준 한도 사용률은 계정이 있는 대화에서만 그 계정에 남긴다. 계정 없이 돈 대화는 남기지 않는다', async () => {
  const h = setup();
  try {
    const { account: a } = addAccount(h.db, { name: 'max-rl', runner: 'claude', config_dir: join(h.bin, 'cfg-rl') }, 't');
    const prof = addProfile(h.db, { name: 'max-rl', runner: 'claude', account: a.id }, 't');
    const bare = addProfile(h.db, { name: 'bare-rl', runner: 'claude' }, 't');
    const resets = Math.floor(Date.now() / 1000) + 3600;
    const rl = (u: number) => ({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: u, resetsAt: resets, status: 'allowed' } } }, session_id: 'x', uuid: 'y' });
    h.plan('claude', 1, { events: [rl(0.1), rl(0.3), result('안녕하세요.', 'cs-rl')] });
    h.plan('claude', 2, { events: [rl(0.9), result('안녕하세요.', 'cs-rl2')] });
    const s = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
    const t1 = enqueueTurn(h.db, s.id, '안녕', 'user:test');
    await h.until(() => h.db.get('SELECT status FROM turns WHERE id = ?', t1.id)!.status === 'done');
    const rows = h.db.all('SELECT * FROM account_cli_limits');
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0]!.account_id, rows[0]!.window, rows[0]!.utilization, rows[0]!.resets_at], [a.id, 'five_hour', 0.3, resets * 1000]);

    const s2 = createSession(h.db, { profile: bare.id, project: 'demo' }, 'user:test');
    const t2 = enqueueTurn(h.db, s2.id, '안녕', 'user:test');
    await h.until(() => h.db.get('SELECT status FROM turns WHERE id = ?', t2.id)!.status === 'done');
    assert.equal(h.db.get('SELECT utilization FROM account_cli_limits WHERE account_id = ?', a.id)!.utilization, 0.3, '계정 없이 돈 대화는 남기지 않는다');
    assert.equal(h.db.get<{ n: number }>('SELECT count(*) AS n FROM account_cli_limits')!.n, 1);

    // 관측 줄을 낸 뒤 한도와 무관한 오류로 끝나면: 한도 대기가 아니라 실패. 계정도 한도로 표시하지 않는다.
    h.plan('claude', 3, { exit: 1, events: [rl(0.5), { type: 'result', subtype: 'error_during_execution', is_error: true, result: 'API Error: 500 Internal server error', session_id: 'cs-rl' }] });
    const t3 = enqueueTurn(h.db, s.id, '다시', 'user:test');
    await h.until(() => ['failed', 'waiting', 'done'].includes(h.db.get('SELECT status FROM turns WHERE id = ?', t3.id)!.status) && h.runner.active.size === 0);
    assert.equal(h.db.get('SELECT status FROM turns WHERE id = ?', t3.id)!.status, 'failed');
    assert.equal(h.db.get<{ n: number }>("SELECT count(*) AS n FROM account_states WHERE account_id = ? AND status = 'limited'", a.id)?.n ?? 0, 0, '계정을 한도로 표시하지 않는다');
    assert.equal(h.db.get('SELECT utilization FROM account_cli_limits WHERE account_id = ?', a.id)!.utilization, 0.5, '실패로 끝나도 관측은 남긴다');
  } finally {
    h.restore();
  }
});

test('대화의 모델을 첫 메시지 뒤에 바꾸면 이어 가는 턴의 CLI 인자에 새 모델이 간다(codex -m · claude --model)', async () => {
  const h = setup();
  try {
    const { account } = addAccount(h.db, { name: 'chatgpt', runner: 'codex' }, 't');
    const gpt = addProfile(h.db, { name: 'gpt', runner: 'codex', account: account.id, model: 'gpt-x', permission_mode: 'edit' }, 't');
    const done = (text: string) => ({ events: [{ type: 'thread.started', thread_id: 'th-1' }, { type: 'item.completed', item: { id: 'i', type: 'agent_message', text } }, { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } }] });
    h.plan('codex', 1, done('하나'));
    h.plan('codex', 2, done('둘'));
    const s = createSession(h.db, { profile: gpt.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '하나', 'user:test');
    await h.settle();
    const a1 = h.read('codex', 'args', 1).split('\n');
    assert.equal(a1[a1.indexOf('-m') + 1], 'gpt-x');
    changeSessionSettings(h.db, s.id, { model: 'gpt-y' }, 'user:web');
    enqueueTurn(h.db, s.id, '둘', 'user:test');
    await h.settle();
    const a2 = h.read('codex', 'args', 2).split('\n');
    assert.deepEqual(a2.slice(0, 3), ['exec', 'resume', 'th-1']);
    assert.equal(a2[a2.indexOf('-m') + 1], 'gpt-y');

    const max = addProfile(h.db, { name: 'max', runner: 'claude', model: 'claude-a', permission_mode: 'auto' }, 't');
    h.plan('claude', 1, { events: [{ type: 'system', subtype: 'init', session_id: 'cs-1' }, result('하나')] });
    h.plan('claude', 2, { events: [result('둘')] });
    const c = createSession(h.db, { profile: max.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, c.id, '하나', 'user:test');
    await h.settle();
    const c1 = h.read('claude', 'args', 1).split('\n');
    assert.equal(c1[c1.indexOf('--model') + 1], 'claude-a');
    changeSessionSettings(h.db, c.id, { model: 'claude-b[1m]' }, 'user:web');
    enqueueTurn(h.db, c.id, '둘', 'user:test');
    await h.settle();
    const c2 = h.read('claude', 'args', 2).split('\n');
    assert.equal(c2[c2.indexOf('--resume') + 1], 'cs-1');
    assert.equal(c2[c2.indexOf('--model') + 1], 'claude-b[1m]');
  } finally {
    h.restore();
  }
});

test('Claude CLI 대화: 모델 이름을 못 알아보면 쉬운 말로 실패 사유를 보이고 계정을 한도 · 막힘으로 올리지 않는다', async () => {
  const h = setup();
  try {
    const { account: a } = addAccount(h.db, { name: 'max-1', runner: 'claude' }, 't');
    const prof = addProfile(h.db, { name: 'max', runner: 'claude', account: a.id, model: 'no-such-model-1' }, 't');
    const s = createSession(h.db, { profile: prof.id, project: h.project.id }, 'user:test');
    const text = 'There is an issue with the selected model (no-such-model-1). It may not exist or you may not have access to it. Rate limit info: n/a';
    h.plan('claude', 1, {
      do: `echo '[claude-code:unrecognized_model] {"model":"no-such-model-1","query_source":"sdk"}'`,
      events: [{ type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text }] } }, { type: 'result', subtype: 'success', is_error: true, result: text, session_id: 'cs-1', total_cost_usd: 0 }],
      exit: 1,
    });
    const t = enqueueTurn(h.db, s.id, '안녕', 'user:test');
    await h.until(() => h.db.get('SELECT status FROM turns WHERE id = ?', t.id)!.status === 'failed');
    await h.settle();
    assert.match(h.db.get('SELECT status_reason FROM sessions WHERE id = ?', s.id)!.status_reason, /모델 "no-such-model-1"을 Claude가 받지 않습니다\. 목록에서 다시 고르거나 이름을 확인하세요/);
    const states = listAccounts(h.db).find((x) => x.name === 'max-1')!.states;
    assert.ok(!states.some((st: Row) => st.status === 'limited' || st.status === 'blocked'), '계정을 한도 · 막힘으로 기록하지 않는다');
    assert.equal(h.read('claude', 'args', 2), '', '같은 이름으로 다시 던지지 않는다');
  } finally {
    h.restore();
  }
});
