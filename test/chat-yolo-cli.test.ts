// 대화의 yolo(2/4 CLI 실행기): 실행기(Claude · Codex · Antigravity)에 넘기는 권한 인자 · 샌드박스, 승인 다리, 다른 점 알림.
// 판정은 decide 한곳 — 실행기 인자는 그 판정이 닿을 수 있게만 연다. "모든 권한 건너뛰기" 인자는 어느 경우에도 쓰지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { world, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile, inflateProfile } from '../src/core/config.ts';
import { createSession, enqueueTurn, getSession } from '../src/core/sessions.ts';
import { listInbox } from '../src/core/tasks.ts';
import { claudeArgs, cliPermission, codexArgs, yoloRunnerNote } from '../src/agent/cli-turn.ts';
import { decideCliTool } from '../src/agent/cli-approve.ts';
import { setYoloAllowsDataHomeForTest } from '../src/agent/permissions.ts';

const MODES = ['plan', 'ask', 'edit', 'auto'] as const;
const SKIP = /dangerously|bypass|skip-permissions|danger-full-access|full-auto|approval_policy|ask-for-approval|--yolo/i;

interface H extends World { profiles: Record<string, Row>; chat: (runner: string, mode: string, yolo: boolean, extra?: Row) => Row }

function setup(): H {
  const w = world({ verify: [] });
  const profiles: Record<string, Row> = {};
  for (const runner of ['claude', 'codex', 'agy', 'native']) {
    addAccount(w.db, { name: `a-${runner}`, runner, ...(runner === 'native' ? { provider: 'fake' } : {}) }, 't');
    profiles[runner] = inflateProfile(addProfile(w.db, { name: `p-${runner}`, runner, account: `a-${runner}`, ...(runner === 'native' ? { model: 'fake-1' } : {}) }, 't'));
  }
  return { ...w, profiles, chat: (runner, mode, yolo, extra = {}) => createSession(w.db, { profile: profiles[runner]!.id, project: 'demo', permission_mode: mode, yolo, ...extra }, 'user:cli') };
}

const fromHandoff = (h: H, sid: string) => {
  const t = enqueueTurn(h.db, sid, '넘겨받은 일', 'agent:x', [], { kind: 'handoff', handoff_id: 'ho_1', from_session: 'other' });
  h.db.run("UPDATE turns SET status = 'running', started_at = ? WHERE id = ?", Date.now(), t.id);
};

// ───────────────────────── 실행기 인자 ─────────────────────────

test('실행기 권한 인자: yolo 꺼짐이면 지금과 같다(Claude 계획만 plan, Codex 계획 · 묻기는 읽기 전용, ACP 계획만 plan)', () => {
  const h = setup();
  try {
    for (const mode of MODES) {
      const p = cliPermission(h.db, h.chat('claude', mode, false));
      assert.deepEqual(p.claude, mode === 'plan' ? ['--permission-mode', 'plan'] : ['--permission-mode', 'default', '--permission-prompt-tool', 'mcp__iris__approve'], mode);
      assert.equal(p.codexSandbox, mode === 'plan' || mode === 'ask' ? 'read-only' : 'workspace-write', mode);
      assert.equal(p.acpMode, mode === 'plan' ? 'plan' : 'default', mode);
    }
  } finally {
    h.cleanup();
  }
});

test('실행기 권한 인자: yolo가 적용되면 Claude · ACP의 계획 인자를 풀어 모든 호출이 Iris 판정(decide)에 닿게 한다. Codex 샌드박스는 넓히지 않는다', () => {
  const h = setup();
  try {
    for (const mode of MODES) {
      const p = cliPermission(h.db, h.chat('claude', mode, true));
      assert.deepEqual(p.claude, ['--permission-mode', 'default', '--permission-prompt-tool', 'mcp__iris__approve'], mode);
      assert.equal(p.acpMode, 'default', mode);
      // Codex는 승인을 물어 오는 통로가 없다 — yolo로 샌드박스를 바꾸지 않는다(다른 점으로 알린다).
      assert.equal(p.codexSandbox, mode === 'plan' || mode === 'ask' ? 'read-only' : 'workspace-write', mode);
    }
  } finally {
    h.cleanup();
  }
});

test('실행기 권한 인자: 사용자가 아닌 곳에서 온 요청을 처리하는 중이거나 지켜보는 사용자가 없으면 yolo가 적용되지 않아 계획 인자 그대로', () => {
  const h = setup();
  try {
    const s = h.chat('claude', 'plan', true);
    fromHandoff(h, s.id);
    assert.deepEqual(cliPermission(h.db, getSession(h.db, s.id)).claude, ['--permission-mode', 'plan']);
    assert.equal(cliPermission(h.db, getSession(h.db, s.id)).acpMode, 'plan');
    const un = h.chat('claude', 'plan', true, { unattended: true });
    assert.deepEqual(cliPermission(h.db, un).claude, ['--permission-mode', 'plan']);
  } finally {
    h.cleanup();
  }
});

test('실행기 인자 전체: 어느 승인 방식 · yolo에서도 "모든 권한 건너뛰기" 인자가 들어가지 않고, Claude는 승인 도구 · 금지 목록을, Codex는 샌드박스를 늘 넘긴다', () => {
  const h = setup();
  try {
    for (const mode of MODES) for (const yolo of [false, true]) {
      const c = claudeArgs(h.db, h.chat('claude', mode, yolo), h.profiles.claude!, null, '지침', null);
      assert.ok(!c.some((a) => SKIP.test(a)), `claude ${mode} yolo=${yolo}: ${c.join(' ')}`);
      assert.equal(c.filter((a) => a === '--permission-mode').length, 1);
      assert.ok(c.includes('--disallowedTools') && c.includes('Bash(git push:*)'));
      if (yolo || mode !== 'plan') assert.equal(c[c.indexOf('--permission-prompt-tool') + 1], 'mcp__iris__approve');
      const x = codexArgs(h.db, h.chat('codex', mode, yolo), h.profiles.codex!, null, '/tmp/last.txt', []);
      assert.ok(!x.some((a) => SKIP.test(a)), `codex ${mode} yolo=${yolo}: ${x.join(' ')}`);
      assert.equal(x.filter((a) => a.startsWith('sandbox_mode=')).length, 1);
      assert.ok(!x.includes('sandbox_mode="danger-full-access"'));
    }
  } finally {
    h.cleanup();
  }
});

// ───────────────────────── 승인 다리 ─────────────────────────

async function asks(h: H, sid: string, tool: string, input: Row, id: string): Promise<void> {
  let settled = false;
  const p = decideCliTool(h.db, sid, tool, input, id, { pollMs: 5 }).then((d) => { settled = true; return d; });
  const pending = () => listInbox(h.db).filter((i) => i.status === 'pending').length;
  const end = Date.now() + 5000;
  while (Date.now() < end && pending() === 0 && !settled) await new Promise((r) => setTimeout(r, 5));
  assert.equal(pending(), 1, `${tool} ${JSON.stringify(input)}: 확인함에 올라간다`);
  assert.equal(settled, false);
  h.db.run("UPDATE inbox SET status = 'resolved', resolution = 'deny' WHERE status = 'pending'");
  assert.equal((await p).behavior, 'deny');
}

test('승인 다리(yolo, 계획 · 묻기 방식): 쓰기 · 실행 · 밖 쓰기 · 되돌리기 어려운 명령은 허용, 외부 동작 · 보호 경로는 묻고, 키체인은 거부, 데이터 홈은 개발 중 허용 · 정식 버전 거부', async () => {
  const h = setup();
  try {
    for (const mode of ['plan', 'ask']) {
      const s = h.chat('claude', mode, true);
      const allow = async (tool: string, input: Row, id: string) => assert.equal((await decideCliTool(h.db, s.id, tool, input, `${mode}-${id}`, { pollMs: 5 })).behavior, 'allow', `${mode}: ${tool} ${JSON.stringify(input)}`);
      await allow('Write', { file_path: join(String(s.cwd), 'a.txt'), content: 'x' }, 'w');
      await allow('Bash', { command: 'npm test' }, 'x');
      await allow('Write', { file_path: '/tmp/iris-yolo-cli-out.txt', content: 'x' }, 'o');
      await allow('Bash', { command: 'rm -rf build' }, 'd');
      await allow('WebFetch', { url: 'https://example.com' }, 'n');
      await asks(h, s.id, 'Bash', { command: 'git push origin main' }, `${mode}-e`);
      await asks(h, s.id, 'Write', { file_path: join(String(s.cwd), '.git', 'hooks', 'pre-commit'), content: 'x' }, `${mode}-g`);
      const deny = async (tool: string, input: Row, id: string) => assert.equal((await decideCliTool(h.db, s.id, tool, input, `${mode}-${id}`, { pollMs: 5 })).behavior, 'deny', `${mode}: ${tool}`);
      // 개발 중(YOLO_ALLOWS_DATA_HOME = true): 데이터 홈은 yolo에서 묻지 않고 허용
      await allow('Write', { file_path: join(h.db.home, 'x.txt'), content: 'x' }, 'h-dev');
      await allow('Read', { file_path: join(h.db.home, 'iris.db') }, 'hr-dev');
      // 정식 버전(false): 앞 묶음 그대로 거부
      const restore = setYoloAllowsDataHomeForTest(false);
      try {
        await deny('Write', { file_path: join(h.db.home, 'x.txt'), content: 'x' }, 'h');
        await deny('Read', { file_path: join(h.db.home, 'iris.db') }, 'hr');
      } finally {
        restore();
      }
      await deny('Bash', { command: 'security find-generic-password -s iris' }, 'k');
      assert.equal(listInbox(h.db).filter((i) => i.status === 'pending').length, 0, '데이터 홈 · 키체인은 묻지 않는다');
    }
  } finally {
    h.cleanup();
  }
});

// ───────────────────────── 다른 점 알림 ─────────────────────────

test('다른 점 알림(yoloRunnerNote): native는 빈 값, Codex는 샌드박스 때문에 다른 것을, Claude는 묻지 않고 막는 목록을 알린다. Antigravity는 빈 값', () => {
  const h = setup();
  try {
    for (const mode of MODES) assert.equal(yoloRunnerNote(h.db, h.chat('native', mode, true)), '', `native ${mode}`);
    for (const mode of ['plan', 'ask']) {
      const n = yoloRunnerNote(h.db, h.chat('codex', mode, true));
      assert.match(n, /Codex/);
      assert.match(n, /읽기 전용/);
      assert.match(n, /수정 자동|자동/);
      // 읽기 전용 샌드박스에서도 명령은 돈다(쓰기 · 네트워크만 막힌다) — "명령 실행이 되지 않는다"고 알리면 틀린 안내다.
      assert.doesNotMatch(n, /명령 실행이 되지 않/);
      assert.match(n, /쓰기/);
    }
    for (const mode of ['edit', 'auto']) {
      const n = yoloRunnerNote(h.db, h.chat('codex', mode, true));
      assert.match(n, /작업 폴더 밖 쓰기/);
      assert.match(n, /보호 경로/);
      assert.doesNotMatch(n, /읽기 전용/);
    }
    // Codex는 Iris 승인 다리를 거치지 않는다 — 데이터 홈 · 키체인에 Iris의 거부 판정이 걸리지 않는다는 것도 알린다(승인 방식 무관).
    for (const mode of MODES) {
      const n = yoloRunnerNote(h.db, h.chat('codex', mode, true));
      assert.match(n, /데이터 홈/, `codex ${mode}`);
      assert.match(n, /키체인/, `codex ${mode}`);
      assert.match(n, /Iris의 거부 판정/, `codex ${mode}`);
    }
    for (const mode of MODES) {
      const n = yoloRunnerNote(h.db, h.chat('claude', mode, true));
      assert.match(n, /push/);
      assert.ok(n.split('\n').length <= 2, `한두 줄: ${n}`);
    }
    // Antigravity는 승인을 건별로 물어 와 모든 호출이 Iris 판정을 지난다 — 다른 점이 없다.
    for (const mode of MODES) assert.equal(yoloRunnerNote(h.db, h.chat('agy', mode, true)), '', `agy ${mode}`);
    for (const r of ['claude', 'codex', 'agy']) for (const mode of MODES) assert.ok(yoloRunnerNote(h.db, h.chat(r, mode, true)).split('\n').length <= 2);
  } finally {
    h.cleanup();
  }
});
