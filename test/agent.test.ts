// 하네스 본체(대화 루프·도구·승인·압축·재개·위임) 시험. 모델은 대본대로 답하는 시험용 공급자를 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { world, gitIn, type World } from './helpers.ts';
import { assertAsk } from './ask-assert.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile, updateProfile, updateProject, listAccounts, setAccountState } from '../src/core/config.ts';
import { createSession, enqueueTurn, getSession, activeMessages, allMessages, cancelTurns, addMessage, sessionDetail, boardPanes } from '../src/core/sessions.ts';
import { listInbox, resolveInbox, listLessons, createTask, taskDetail } from '../src/core/tasks.ts';
import { listEvents, emit } from '../src/core/events.ts';
import { SessionRunner } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import { classifyCommand, commandGuard, protectedPath } from '../src/agent/tools.ts';
import { decide } from '../src/agent/permissions.ts';

interface H extends World {
  runner: SessionRunner;
  acc: Row;
  prof: Row;
  seen: Row[];
  session: (mode?: string, extra?: Row) => Row;
  say: (sessionId: string, text: string) => Row;
  until: (cond: () => boolean, ms?: number) => Promise<void>;
  settle: (ms?: number) => Promise<void>;
}

function harness(script: Row[], profileExtra: Row = {}): H {
  const w = world({ verify: ['true'] });
  const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: 'auto', ...profileExtra }, 't');
  const { seen } = setFakeScript(acc.id, script);
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  const until = async (cond: () => boolean, ms = 5000) => {
    const end = Date.now() + ms;
    while (!cond()) {
      if (Date.now() > end) throw new Error('조건이 충족되지 않음(시간 초과)');
      runner.tick();
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  const settle = (ms?: number) => until(() => runner.active.size === 0 && w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n === 0, ms);
  return {
    ...w, runner, acc, prof, seen: seen as unknown as Row[], until, settle,
    session: (mode, extra = {}) => createSession(w.db, { profile: prof.id, project: 'demo', permission_mode: mode, ...extra }, 'user:test'),
    say: (id, text) => enqueueTurn(w.db, id, text, 'user:test'),
    cleanup: () => { for (const ac of runner.active.values()) ac.abort(); w.cleanup(); },
  };
}

const results = (h: H, sid: string): Row[] => allMessages(h.db, sid).flatMap((m) => (m.content as Row[]).filter((b) => b.type === 'tool_result'));
const lastText = (h: H, sid: string): string => {
  const m = allMessages(h.db, sid).filter((x) => x.role === 'assistant').at(-1)!;
  return (m.content as Row[]).filter((b) => b.type === 'text').map((b) => b.text).join('');
};

test('루프: 도구를 쓰고 결과를 돌려주며, 호출과 결과가 쌍으로 저장된다. 시스템 프롬프트는 세션 동안 바뀌지 않는다', async () => {
  const h = harness([
    { text: '파일을 만들겠습니다.', tools: [{ name: 'write_file', input: { path: 'notes/a.txt', content: 'hello' } }, { name: 'read_file', input: { path: 'README.md' } }] },
    { text: '만들었습니다.' },
  ]);
  try {
    const s = h.session();
    h.say(s.id, 'a.txt를 만들어줘');
    await h.settle();
    assert.equal(readFileSync(join(h.repo, 'notes/a.txt'), 'utf8'), 'hello');
    const msgs = allMessages(h.db, s.id);
    assert.deepEqual(msgs.map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);
    const uses = (msgs[1]!.content as Row[]).filter((b) => b.type === 'tool_use').map((b) => b.id);
    assert.deepEqual((msgs[2]!.content as Row[]).map((b) => b.tool_use_id), uses, '한 메시지의 도구 결과는 한 메시지에 모두 담긴다');
    assert.match((msgs[2]!.content as Row[])[1]!.content, /hello/);
    assert.equal(getSession(h.db, s.id).status, 'idle');
    assert.equal(h.db.get('SELECT status, stop_reason FROM turns WHERE session_id = ?', s.id)!.stop_reason, 'end_turn');

    assert.equal(h.seen.length, 2);
    assert.equal(h.seen[0]!.system, h.seen[1]!.system);
    assert.doesNotMatch(h.seen[0]!.system, /\d{4}-\d{2}-\d{2}/, '시스템 프롬프트에 날짜 같은 바뀌는 값을 넣지 않는다');
    assert.match(h.seen[0]!.messages[0].content[0].text, /오늘 날짜: \d{4}-\d{2}-\d{2}/);
    assert.match(h.seen[0]!.system, /검증 명령: `true`/);
    assert.ok(h.seen[0]!.tools.some((t: Row) => t.name === 'bash'));
    assert.equal(msgs[3]!.meta.account_used, h.acc.id, '어느 계정으로 불렀는지 메시지마다 남는다');
    assert.ok(getSession(h.db, s.id).input_tokens > 0);
    assert.equal(getSession(h.db, s.id).title, 'a.txt를 만들어줘');
  } finally {
    h.cleanup();
  }
});

test('승인: 묻기 방식에서는 쓰기 전에 확인함에 올리고 답할 때까지 기다린다. 거부하면 실행하지 않고 그 사실을 알린다', async () => {
  const h = harness([
    { tools: [{ name: 'write_file', input: { path: 'a.txt', content: '1' } }] },
    { tools: [{ name: 'write_file', input: { path: 'b.txt', content: '2' } }] },
    { tools: [{ name: 'write_file', input: { path: 'c.txt', content: '3' } }] },
    { tools: [{ name: 'write_file', input: { path: 'd.txt', content: '4' } }] },
    { text: '끝' },
  ]);
  try {
    const s = h.session('ask');
    h.say(s.id, '파일들을 만들어줘');
    await h.until(() => getSession(h.db, s.id).status === 'waiting_approval');
    assert.equal(existsSync(join(h.repo, 'a.txt')), false);
    let item = listInbox(h.db)[0];
    assertAsk(item, 'tool_approval');
    assert.equal(item.session_id, s.id);
    assert.match(item.body, /a\.txt/);
    assert.equal(item.payload.tool, 'write_file');
    // 기다리는 동안 시간이 지나도 만료되지 않는다.
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(getSession(h.db, s.id).status, 'waiting_approval');
    resolveInbox(h.db, item.id, 'allow', undefined, 'user:test');
    await h.until(() => existsSync(join(h.repo, 'a.txt')) && listInbox(h.db).length === 1);

    item = listInbox(h.db)[0];
    resolveInbox(h.db, item.id, 'deny', undefined, 'user:test');
    await h.until(() => listInbox(h.db).length === 1 && listInbox(h.db)[0].id !== item.id);
    assert.equal(existsSync(join(h.repo, 'b.txt')), false);
    assert.match(results(h, s.id)[1]!.content, /사용자가 거부/);
    assert.equal(results(h, s.id)[1]!.is_error, true);

    // "이 세션에서 계속 허용"을 고르면 같은 종류는 다시 묻지 않는다.
    resolveInbox(h.db, listInbox(h.db)[0].id, 'allow_always', undefined, 'user:test');
    await h.settle();
    assert.ok(existsSync(join(h.repo, 'c.txt')) && existsSync(join(h.repo, 'd.txt')));
    assert.equal(listInbox(h.db).length, 0);
    assert.equal(lastText(h, s.id), '끝');
  } finally {
    h.cleanup();
  }
});

test('승인 판정: 동작 종류와 방식에 따라 허용·묻기·거부가 갈린다', () => {
  const base = { unattended: false, tool: 'bash', touchesHome: false, allow: [] as string[], exact: 'x' };
  const d = (mode: string, kind: any, extra: Row = {}) => decide({ ...base, mode, kind, ...extra }).action;
  assert.deepEqual(['plan', 'ask', 'edit', 'auto'].map((m) => d(m, 'read')), ['allow', 'allow', 'allow', 'allow']);
  assert.deepEqual(['plan', 'ask', 'edit', 'auto'].map((m) => d(m, 'write')), ['deny', 'ask', 'allow', 'allow']);
  assert.deepEqual(['plan', 'ask', 'edit', 'auto'].map((m) => d(m, 'exec')), ['deny', 'ask', 'ask', 'allow']);
  assert.deepEqual(['plan', 'ask', 'edit', 'auto'].map((m) => d(m, 'external')), ['deny', 'ask', 'ask', 'ask'], '외부 공개는 자동 방식에서도 묻는다');
  assert.deepEqual(['ask', 'auto'].map((m) => d(m, 'destructive')), ['ask', 'ask']);
  assert.equal(d('auto', 'write', { outside: '/etc/hosts' }), 'ask');
  assert.equal(d('auto', 'read', { outside: '/etc/hosts' }), 'ask');
  assert.equal(d('auto', 'read', { outside: '/x', touchesHome: true }), 'deny');
  assert.equal(d('auto', 'external', { unattended: true }), 'deny', '지켜보는 사람이 없으면 묻는 대신 막는다');
  assert.equal(d('auto', 'external', { allow: ['exact:x'] }), 'allow');
  assert.equal(d('auto', 'external', { allow: ['exact:다른 명령'] }), 'ask', '외부 동작의 계속 허용은 같은 명령에만 적용된다');
});

test('보호 경로: 작업 폴더 안이어도 git 내부 · 셸/도구 설정 · 자격 파일은 승인 방식과 상관없이 확인한다', async () => {
  const base = { unattended: false, tool: 'write_file', touchesHome: false, allow: [] as string[], exact: 'x' };
  const d = (mode: string, extra: Row = {}) => decide({ ...base, mode, kind: 'write', guarded: '.env', ...extra }).action;
  assert.deepEqual(['plan', 'ask', 'edit', 'auto'].map((m) => d(m)), ['deny', 'ask', 'ask', 'ask']);
  assert.equal(d('auto', { allow: ['kind:write_file:write'] }), 'ask', '"쓰기 계속 허용"으로는 넘어가지 않는다');
  assert.equal(d('auto', { allow: ['exact:x'] }), 'allow', '똑같은 호출을 허용해 둔 경우에만 넘어간다');
  assert.equal(d('auto', { unattended: true }), 'deny');
  assert.deepEqual(['.git/config', '.env', 'app/.env.production', '.github/workflows/ci.yml', '.vscode/tasks.json', '.zshrc'].map((p) => protectedPath('/w', `/w/${p}`)), ['.git/config', '.env', 'app/.env.production', '.github/workflows/ci.yml', '.vscode/tasks.json', '.zshrc']);
  assert.deepEqual(['src/a.ts', '.env.example', '.gitignore', '.github/ISSUE_TEMPLATE.md', '../other/.env'].map((p) => protectedPath('/w', `/w/${p}`)), [null, null, null, null, null], '견본 파일과 평범한 파일은 보호하지 않고, 작업 폴더 밖은 따로 묻는다');
  assert.deepEqual(['echo x > .git/hooks/pre-commit', 'echo K=1 >> .env', 'mv tmp .husky/pre-push', 'sed -i s/a/b/ .github/workflows/ci.yml', 'git config --global user.name x'].map(commandGuard), ['.git/hooks/pre-commit', '.env', '.husky/pre-push', '.github/workflows/ci.yml', 'git 전역 설정']);
  assert.deepEqual(['cat .env', 'npm test > out.txt', 'docker compose --env-file .env up', 'cp a .env.example', 'git config --global --get user.name', 'git commit -m x'].map(commandGuard), [null, null, null, null, null, null], '읽기와 무관한 명령은 건드리지 않는다');

  // 자동 방식의 대화: 평범한 파일은 바로 쓰고, .env는 확인함에 올린다
  const h = harness([
    { tools: [{ name: 'write_file', input: { path: 'a.txt', content: '1' } }, { name: 'write_file', input: { path: '.env', content: 'TOKEN=1' } }] },
    { text: '끝' },
  ]);
  try {
    const s = h.session('auto');
    h.say(s.id, '설정해줘');
    await h.until(() => getSession(h.db, s.id).status === 'waiting_approval');
    assert.ok(existsSync(join(h.repo, 'a.txt')) && !existsSync(join(h.repo, '.env')));
    assert.match(listInbox(h.db)[0]!.body, /보호 경로를 바꾸려 합니다: \.env/);
    resolveInbox(h.db, listInbox(h.db)[0]!.id, 'deny', '환경 변수는 내가 넣을게. 넘어가', 'user:test');
    await h.settle();
    assert.equal(existsSync(join(h.repo, '.env')), false);
    assert.match(results(h, s.id)[1]!.content, /사용자가 거부하고 이렇게 말했습니다: "환경 변수는 내가 넣을게\. 넘어가"/, '거부 메모가 에이전트에게 전해진다');
  } finally {
    h.cleanup();
  }
});

test('거부 누적 차단기: 승인되지 않은 동작이 세 번 이어지면 도구를 거두고 보고를 받은 뒤 멈춘다. 다음 요청에서는 풀린다', async () => {
  const h = harness([
    { tools: [{ name: 'write_file', input: { path: 'a.txt', content: '1' } }] },
    { tools: [{ name: 'bash', input: { command: 'echo 1 > a.txt' } }] },
    { tools: [{ name: 'write_file', input: { path: 'b.txt', content: '2' } }] },
    { text: '① a.txt를 만들려 했습니다 ② 계획 방식이라 쓰기가 막혔습니다 ③ 방식을 바꿔 주세요' },
    { tools: [{ name: 'write_file', input: { path: 'a.txt', content: '1' } }] },
    { text: '만들었습니다.' },
  ]);
  try {
    const s = h.session('plan');
    h.say(s.id, 'a.txt를 만들어줘');
    await h.settle();
    const turn = h.db.get('SELECT * FROM turns WHERE session_id = ?', s.id)!;
    assert.equal(turn.stop_reason, 'denied');
    assert.equal(h.seen.length, 4, '네 번째 호출이 보고다 — 같은 일을 돌려 가며 더 시도하지 않는다');
    assert.equal(h.seen[3]!.tools.length, 0, '보고 호출에는 도구를 주지 않는다');
    assert.match(h.seen[3]!.messages.at(-1).content[0].text, /승인되지 않은 동작이 연속 3번[\s\S]*사용자가 정해 줘야 할 것/);
    assert.match(getSession(h.db, s.id).status_reason, /지시를 기다림/);
    assert.ok(listEvents(h.db, { limit: 50 }).some((e) => e.type === 'tool.breaker'));
    // 방식을 바꾸고 다시 시키면 차단기는 풀려 있다
    h.db.run("UPDATE sessions SET permission_mode = 'auto' WHERE id = ?", s.id);
    h.say(s.id, '이제 만들어줘');
    await h.settle();
    assert.ok(existsSync(join(h.repo, 'a.txt')));
    assert.equal(lastText(h, s.id), '만들었습니다.');
  } finally {
    h.cleanup();
  }
});

test('진행 중 피드백: 요청이 도는 동안 보낸 말은 다음 모델 호출 앞에 끼어들어 지금 하던 일에 반영된다', async () => {
  const h = harness([
    { tools: [{ name: 'bash', input: { command: 'sleep 0.4; echo 목록' } }] },
    { text: '표로 바꿔 끝냈습니다.' },
  ]);
  try {
    const s = h.session();
    const t1 = h.say(s.id, '보고서를 써줘');
    await h.until(() => h.seen.length === 1);
    const t2 = h.say(s.id, '아, 목록 말고 표로 해줘');
    await h.settle();
    assert.equal(h.seen.length, 2, '보탠 말 때문에 요청이 따로 돌지 않는다');
    const sent = h.seen[1]!.messages.map((m: Row) => `${m.role}:${m.content.map((b: Row) => b.type).join('+')}`);
    assert.deepEqual(sent, ['user:text', 'assistant:tool_use', 'user:tool_result', 'user:text'], '도구 결과 뒤, 다음 호출 앞에 들어간다');
    assert.equal(h.seen[1]!.messages.at(-1).content[0].text, '아, 목록 말고 표로 해줘');
    assert.deepEqual([t1, t2].map((t) => { const r = h.db.get('SELECT status, stop_reason FROM turns WHERE id = ?', t.id)!; return `${r.status}:${r.stop_reason}`; }), ['done:end_turn', 'done:merged']);
    assert.equal(allMessages(h.db, s.id).find((m) => m.meta?.steer)!.role, 'user');
    assert.equal(lastText(h, s.id), '표로 바꿔 끝냈습니다.');
  } finally {
    h.cleanup();
  }
});

test('셸 명령 분류: 읽기 전용 / 일반 실행 / 파괴적 / 외부', () => {
  const c = classifyCommand;
  for (const cmd of ['ls -la', 'git status && git diff HEAD~1', 'cat a.txt | grep foo | wc -l', 'git log --oneline 2>&1 | head -5', 'git -C sub branch', 'find . -name "*.ts"', 'rg TODO src >/dev/null']) assert.equal(c(cmd), 'read', cmd);
  for (const cmd of ['npm test', 'node build.js', 'echo hi > out.txt', 'cat $(which node)', 'git commit -m x', 'sed -i s/a/b/ f.txt', 'find . -exec touch {} ;', 'FOO=1 make']) assert.equal(c(cmd), 'exec', cmd);
  for (const cmd of ['rm -rf build', 'git reset --hard HEAD~3', 'git clean -fd', 'sudo apt install x', 'git branch -D feature', 'pkill node', 'find . -name "*.log" -delete']) assert.equal(c(cmd), 'destructive', cmd);
  for (const cmd of ['git push origin main', 'git -C repo push', 'gh pr create --fill', 'curl -X POST https://x.test/hook -d @f', 'npm publish', 'ssh host ls', 'echo ok && git push', 'kubectl apply -f x.yaml']) assert.equal(c(cmd), 'external', cmd);
  assert.equal(c('gh pr view 12'), 'exec');
  assert.equal(c('curl https://example.com'), 'exec');
});

test('경계: 계획 방식은 읽기만, 작업 폴더 밖은 승인, 하네스 데이터 폴더는 항상 거부, 외부 공개는 묻고 push는 그래도 막힌다', async () => {
  const h = harness([]);
  try {
    h.seen = setFakeScript(h.acc.id, [
      { tools: [{ name: 'write_file', input: { path: 'x.txt', content: '1' } }, { name: 'bash', input: { command: 'git status --short' } }, { name: 'bash', input: { command: 'touch y.txt' } }] },
      { text: '계획만 세웠습니다.' },
      { tools: [{ name: 'read_file', input: { path: `${h.db.home}/iris.db` } }, { name: 'write_file', input: { path: '../outside.txt', content: 'x' } }, { name: 'bash', input: { command: 'git push origin main' } }] },
      { text: '끝' },
    ]).seen as unknown as Row[];
    const plan = h.session('plan');
    h.say(plan.id, '계획');
    await h.settle();
    const r1 = results(h, plan.id);
    assert.match(r1[0]!.content, /계획 모드/);
    assert.equal(r1[1]!.is_error, undefined, '읽기 전용 명령은 계획 방식에서도 된다');
    assert.match(r1[2]!.content, /계획 모드/);
    assert.equal(existsSync(join(h.repo, 'x.txt')) || existsSync(join(h.repo, 'y.txt')), false);
    assert.equal(listInbox(h.db).length, 0, '계획 방식의 거부는 묻지 않는다');

    const auto = h.session('auto');
    h.say(auto.id, '밖으로');
    await h.until(() => listInbox(h.db).length === 1);
    let item = listInbox(h.db)[0];
    assert.match(item.body, /작업 폴더 밖에 쓰려/);
    resolveInbox(h.db, item.id, 'deny', undefined, 'user:test');
    await h.until(() => listInbox(h.db).length === 1 && listInbox(h.db)[0].id !== item.id);
    item = listInbox(h.db)[0];
    assert.match(item.body, /외부에 공개/);
    resolveInbox(h.db, item.id, 'allow', undefined, 'user:test');
    await h.settle();
    const r2 = results(h, auto.id);
    assert.match(r2[0]!.content, /데이터 폴더는 에이전트가/);
    assert.match(r2[1]!.content, /사용자가 거부/);
    assert.match(r2[2]!.content, /git push 는 작업자에게 막혀|종료 코드 (97|1|128)/, '승인해도 push 통로 자체가 막혀 있다');
    assert.ok(listEvents(h.db).some((e) => e.type === 'tool.denied'));
  } finally {
    h.cleanup();
  }
});

test('깨진 도구 호출: 없는 도구·잘못된 입력은 실행하지 않고 오류로 돌려준 뒤 계속한다', async () => {
  const h = harness([
    { tools: [{ name: 'nope', input: {} }, { name: 'write_file', input: { path: 'a.txt' } }, { name: 'edit_file', input: { path: 'README.md', old_string: '없는 글자', new_string: 'x' } }, { name: 'bash', input: { __invalid_json: '{"command": "ls' } }] },
    { text: '다시 하겠습니다.' },
  ]);
  try {
    const s = h.session();
    h.say(s.id, 'x');
    await h.settle();
    const r = results(h, s.id);
    assert.equal(r.length, 4);
    assert.ok(r.every((x) => x.is_error));
    assert.match(r[0]!.content, /없는 도구/);
    assert.match(r[1]!.content, /필수 항목이 없습니다: content/);
    assert.match(r[2]!.content, /찾지 못했습니다/);
    assert.match(r[3]!.content, /JSON을 읽을 수 없습니다/);
    assert.equal(lastText(h, s.id), '다시 하겠습니다.');
  } finally {
    h.cleanup();
  }
});

test('호출 한도: 한도에 닿으면 도구 없이 정리 보고를 받고 멈춘다. 이어서 하라고 하면 같은 세션에서 계속한다', async () => {
  const h = harness([
    { tools: [{ name: 'bash', input: { command: 'echo 1' } }] },
    { tools: [{ name: 'bash', input: { command: 'echo 2' } }] },
    { text: '① 1,2단계 끝 ② 3단계 남음 ③ 없음' },
    { text: '3단계까지 끝냈습니다.' },
  ], { max_turns: 2 });
  try {
    const s = h.session();
    h.say(s.id, '긴 작업');
    await h.settle();
    const turn = h.db.get('SELECT * FROM turns WHERE session_id = ?', s.id)!;
    assert.equal(turn.stop_reason, 'budget');
    assert.equal(h.seen[2]!.tools.length, 0, '정리 호출에는 도구를 주지 않는다');
    assert.match(h.seen[2]!.messages.at(-1).content[0].text, /호출 한도\(2회\)/);
    assert.match(getSession(h.db, s.id).status_reason, /호출 한도/);
    h.say(s.id, '이어서 해줘');
    await h.settle();
    assert.equal(lastText(h, s.id), '3단계까지 끝냈습니다.');
    assert.ok(h.seen[3]!.messages.some((m: Row) => m.content[0]?.text?.includes('3단계 남음')), '이전 정리가 맥락에 남아 있다');
  } finally {
    h.cleanup();
  }
});

test('압축: 컨텍스트가 차면 같은 계정으로 요약하고, 원문은 기록에 남고, 불러 둔 스킬 본문은 다시 붙는다', async () => {
  const h = harness([
    { tools: [{ name: 'load_skill', input: { name: 'release' } }], input_tokens: 100 },
    { tools: [{ name: 'bash', input: { command: 'echo big' } }], input_tokens: 9000 },
    { text: '요약: 사용자는 배포를 요청. release 스킬을 불렀고 echo big을 확인함. 다음: 보고.' },
    { text: '보고합니다.', input_tokens: 300 },
  ], { context_window: 10_000 });
  try {
    mkdirSync(join(h.repo, '.iris/skills/release'), { recursive: true });
    writeFileSync(join(h.repo, '.iris/skills/release/SKILL.md'), '---\nname: release\ndescription: 배포 절차\n---\n배포 전에 반드시 CHANGELOG를 갱신한다.');
    const s = h.session();
    h.say(s.id, '배포 준비해줘');
    await h.settle();
    assert.match(h.seen[0]!.system, /- release: 배포 절차/);
    assert.equal(h.seen.length, 4);
    const compactReq = h.seen[2]!;
    assert.match(compactReq.system, /대화 기록을 요약/);
    assert.equal(compactReq.tools.length, 0);
    assert.match(compactReq.messages[0].content[0].text, /배포 준비해줘/);
    assert.equal(compactReq.model, 'fake-1', '보조 호출도 같은 모델·계정 정책을 따른다');

    const after = h.seen[3]!.messages;
    assert.equal(after.length, 1, '요약 뒤에는 요약 한 장만 모델에 간다');
    assert.match(after[0].content[0].text, /요약: 사용자는 배포를 요청/);
    assert.match(after[0].content[0].text, /CHANGELOG를 갱신한다/, '불러 둔 스킬 본문이 사라지지 않는다');
    const all = allMessages(h.db, s.id);
    assert.equal(all.filter((m) => !m.active).length, 5, '원문 메시지는 지워지지 않고 남는다');
    assert.equal(activeMessages(h.db, s.id).length, 2);
    assert.ok(listEvents(h.db).some((e) => e.type === 'session.compacted'));
    assert.equal(lastText(h, s.id), '보고합니다.');
  } finally {
    h.cleanup();
  }
});

test('공급자가 컨텍스트 초과를 알리면 요약한 뒤 한 번 더 시도한다', async () => {
  const h = harness([{ text: '첫 답' }, { error: 'overflow' }, { text: '요약: 인사를 나눔. 다음: 답하기.' }, { text: '둘째 답' }]);
  try {
    const s = h.session();
    h.say(s.id, '안녕');
    await h.settle();
    h.say(s.id, '다시 안녕');
    await h.settle();
    assert.equal(lastText(h, s.id), '둘째 답');
    assert.equal(activeMessages(h.db, s.id)[0]!.kind, 'summary');
  } finally {
    h.cleanup();
  }
});

test('한도: 대체 계정이 있으면 옮기고 기록한다. 없으면 실패가 아니라 대기하다가 계정이 풀리면 이어 간다', async () => {
  const h = harness([{ error: 'rate_limit', reset: 3_600_000 }, { text: '기본 계정 답' }]);
  try {
    const { account: second } = addAccount(h.db, { name: 'model-2', runner: 'native', provider: 'fake' }, 't');
    setFakeScript(second.id, [{ text: '둘째 계정이 답함' }]);
    updateProfile(h.db, 'agent', { fallback_accounts: [second.id] }, 't');
    const s = h.session();
    h.say(s.id, '안녕');
    await h.settle();
    assert.equal(lastText(h, s.id), '둘째 계정이 답함');
    const meta = allMessages(h.db, s.id).at(-1)!.meta;
    assert.equal(meta.account_requested, h.acc.id);
    assert.equal(meta.account_used, second.id);
    assert.match(listEvents(h.db).find((e) => e.type === 'account.moved')!.message, /model → model-2/);
    assert.equal(listAccounts(h.db).find((a) => a.id === h.acc.id)!.states[0].status, 'limited');

    // 대체 계정을 빼면: 기다린다.
    updateProfile(h.db, 'agent', { fallback_accounts: [] }, 't');
    const s2 = h.session();
    h.say(s2.id, '또 안녕');
    await h.until(() => getSession(h.db, s2.id).status === 'waiting_account');
    const turn = h.db.get('SELECT * FROM turns WHERE session_id = ?', s2.id)!;
    assert.equal(turn.status, 'waiting');
    assert.ok(turn.wait_until > Date.now());
    assert.match(getSession(h.db, s2.id).status_reason, /한도 대기/);
    h.runner.tick();
    assert.equal(h.runner.active.size, 0, '계정이 막혀 있는 동안은 깨우지 않는다');

    h.db.run('DELETE FROM account_states');
    await h.until(() => h.db.get('SELECT status FROM turns WHERE session_id = ?', s2.id)!.status === 'done');
    assert.equal(lastText(h, s2.id), '기본 계정 답');
    assert.equal(allMessages(h.db, s2.id).filter((m) => m.role === 'user').length, 1, '기다렸다 이어 가도 사용자 입력이 두 번 들어가지 않는다');
  } finally {
    h.cleanup();
  }
});

test('인증 실패: 계정을 막고 재로그인 확인 요청을 만든다. 일시 장애는 몇 번 다시 시도한다', async () => {
  const h = harness([{ error: 'overloaded' }, { error: 'network' }, { text: '세 번째에 성공' }, { error: 'auth' }]);
  try {
    const s = h.session();
    h.say(s.id, '안녕');
    await h.settle();
    assert.equal(lastText(h, s.id), '세 번째에 성공');
    h.say(s.id, '한 번 더');
    await h.until(() => getSession(h.db, s.id).status === 'waiting_account');
    assert.equal(listAccounts(h.db).find((a) => a.id === h.acc.id)!.states[0].status, 'auth_blocked');
    const item = listInbox(h.db)[0];
    assertAsk(item, 'account_auth');
    assert.match(item.body, /해결 방법/);
  } finally {
    h.cleanup();
  }
});

test('재시작 복구: 끊긴 턴은 저장된 지점부터 이어 간다. 읽기는 다시 하고, 시작했던 쓰기는 결과 불명으로 알린다', async () => {
  const h = harness([{ text: '상태를 확인하고 마무리했습니다.' }]);
  try {
    const s = h.session();
    const turn = h.say(s.id, '파일 고쳐줘');
    // 모델이 도구 두 개를 부른 직후(쓰기는 시작됨) 프로세스가 죽은 상황을 만든다.
    h.db.run("UPDATE turns SET status = 'running', started_at = ?, owner = 'dead' WHERE id = ?", Date.now(), turn.id);
    addMessage(h.db, s.id, 'user', [{ type: 'text', text: '파일 고쳐줘' }]);
    addMessage(h.db, s.id, 'assistant', [{ type: 'tool_use', id: 'tu_read', name: 'read_file', input: { path: 'README.md' } }, { type: 'tool_use', id: 'tu_write', name: 'write_file', input: { path: 'half.txt', content: 'x' } }]);
    emit(h.db, { type: 'tool.started', actor: 'agent:x', message: '쓰기 half.txt', data: { session_id: s.id, tool_use_id: 'tu_write', kind: 'write' } });
    h.runner.recover();
    assert.equal(h.db.get('SELECT status FROM turns WHERE id = ?', turn.id)!.status, 'queued');
    await h.settle();
    const r = results(h, s.id);
    assert.match(r[0]!.content, /hello/, '읽기는 다시 실행한다');
    assert.match(r[1]!.content, /결과를 알 수 없습니다/);
    assert.equal(existsSync(join(h.repo, 'half.txt')), false, '결과 불명인 쓰기를 멋대로 다시 하지 않는다');
    assert.equal(allMessages(h.db, s.id).filter((m) => m.role === 'user' && m.content[0].type === 'text').length, 1, '사용자 입력이 중복되지 않는다');
    assert.equal(lastText(h, s.id), '상태를 확인하고 마무리했습니다.');
    assert.ok(listEvents(h.db).some((e) => e.type === 'turn.recovered'));
  } finally {
    h.cleanup();
  }
});

test('위임: 하위 에이전트의 결과가 반드시 부모에게 돌아오고, 실패도 알려진다', async () => {
  const h = harness([
    { tools: [{ name: 'delegate', input: { title: '조사', task: 'README를 읽고 요약해라' } }] },
    { tools: [{ name: 'read_file', input: { path: 'README.md' } }] },
    { text: 'README에는 hello가 있습니다.' },
    { tools: [{ name: 'delegate', input: { title: '실패할 일', task: 'x' } }] },
    { stop: 'refusal', text: '거절' },
    { text: '하위 작업 하나는 끝났고 하나는 중단됐습니다.' },
  ]);
  try {
    const s = h.session();
    h.say(s.id, '조사해줘');
    await h.settle();
    const r = results(h, s.id).filter((x) => String(x.content).includes('하위 세션'));
    assert.match(r[0]!.content, /README에는 hello가 있습니다/);
    assert.match(r[1]!.content, /끝까지 가지 못했습니다: refusal/);
    const d = sessionDetail(h.db, s.id);
    assert.equal(d.children.length, 2);
    assert.equal(getSession(h.db, d.children[0].id).parent_id, s.id);
    const done = listEvents(h.db).filter((e) => e.type === 'session.sub_done');
    assert.deepEqual(done.map((e) => e.data.status), ['완료', '중단(refusal)']);
    assert.equal(h.seen[1]!.messages[0].content[0].text.includes('README를 읽고 요약해라'), true, '하위 에이전트는 부모 대화가 아니라 받은 지시만 본다');
    assert.equal(h.seen[1]!.messages.length, 1);
  } finally {
    h.cleanup();
  }
});

test('사용자에게 묻기와 기억하기: 질문은 확인함에서 답을 기다리고, 기억은 범위에 맞게 저장된다(공통은 제안으로)', async () => {
  const h = harness([
    { tools: [{ name: 'ask_user', input: { question: '어느 DB를 쓸까요?', options: ['SQLite', 'Postgres'] } }] },
    { tools: [{ name: 'remember', input: { text: '이 프로젝트는 SQLite를 쓴다' } }, { name: 'remember', input: { text: '보고는 한국어로', scope: 'global' } }] },
    { text: 'SQLite로 진행합니다.' },
  ]);
  try {
    const s = h.session();
    h.say(s.id, 'DB 붙여줘');
    await h.until(() => listInbox(h.db).length === 1);
    const item = listInbox(h.db)[0];
    assert.equal(item.kind, 'user_question');
    assert.deepEqual(item.options.map((o: Row) => o.label), ['SQLite', 'Postgres', '직접 답하기']);
    assert.match(getSession(h.db, s.id).status_reason, /답변 대기/);
    // 대화 · 보드 화면도 같은 선택지별 메모 안내를 받는다(공용 InboxActions가 쓴다).
    for (const pending of [sessionDetail(h.db, s.id).inbox[0], boardPanes(h.db, [s.id])[0]!.inbox[0]]) {
      const answer = pending.options.find((o: Row) => o.id === 'answer');
      assert.equal(answer.note_required, true);
      assert.match(answer.note, /필수/);
      assert.ok(pending.options.every((o: Row) => typeof o.note === 'string'));
    }
    resolveInbox(h.db, item.id, 'opt1', '가볍게 가자', 'user:test');
    await h.settle();
    assert.equal(results(h, s.id)[0]!.content, 'SQLite — 가볍게 가자');
    const lessons = listLessons(h.db);
    assert.deepEqual(lessons.map((l) => [l.scope, l.status]).sort(), [['global', 'proposed'], ['project_profile', 'active']]);
    // 다음 세션의 시스템 프롬프트에는 활성 지침만 들어간다.
    const s2 = h.session();
    h.say(s2.id, '안녕');
    await h.settle();
    const sys = h.seen.at(-1)!.system;
    assert.match(sys, /이 프로젝트는 SQLite를 쓴다/);
    assert.doesNotMatch(sys, /보고는 한국어로/);
  } finally {
    h.cleanup();
  }
});

test('멈춤: 실행 중인 턴을 밖에서 멈추면 중단되고, 기록은 쌍이 맞는 채로 남아 다음 요청을 받을 수 있다', async () => {
  const h = harness([{ tools: [{ name: 'bash', input: { command: 'sleep 30' } }, { name: 'bash', input: { command: 'echo never' } }] }, { text: '이어서 답함' }]);
  try {
    const s = h.session();
    h.say(s.id, '오래 걸리는 일');
    await h.until(() => listEvents(h.db).some((e) => e.type === 'tool.started'));
    cancelTurns(h.db, s.id, 'user:test');
    await h.settle(8000);
    assert.equal(h.db.get('SELECT status FROM turns WHERE session_id = ?', s.id)!.status, 'cancelled');
    const msgs = allMessages(h.db, s.id);
    assert.equal(msgs.at(-1)!.role, 'user');
    assert.equal((msgs.at(-1)!.content as Row[]).length, 2, '멈춰도 도구 호출마다 결과가 채워진다');
    h.say(s.id, '다른 걸 해줘');
    await h.settle();
    assert.equal(lastText(h, s.id), '이어서 답함');
  } finally {
    h.cleanup();
  }
});

test('큐 작업을 하네스 본체로 실행: 작업 → 시스템 검증 → 반영. 재시도는 같은 세션에서 맥락을 이어 간다', async () => {
  const h = harness([
    { tools: [{ name: 'write_file', input: { path: 'a.txt', content: 'bad\n' } }] },
    { text: 'a.txt를 만들었습니다.' },
    { tools: [{ name: 'bash', input: { command: 'git push origin HEAD' } }, { name: 'edit_file', input: { path: 'a.txt', old_string: 'bad', new_string: 'ok' } }] },
    { text: '고쳤습니다.' },
  ]);
  try {
    updateProject(h.db, 'demo', { default_profile: h.prof.id, verify: ['test ! -f a.txt || grep -q ok a.txt'] }, 't');
    const { task } = createTask(h.db, { project: 'demo', title: 'a.txt 만들기', body: 'ok라고 적는다' }, 't');
    await h.engine.drain(15_000);
    const d = taskDetail(h.db, task.id);
    assert.equal(d.status, 'done');
    assert.equal(readFileSync(join(h.repo, 'a.txt'), 'utf8'), 'ok\n');
    assert.equal(gitIn(h.repo, 'rev-parse', 'main'), d.merged_sha);
    const sessions = h.db.all("SELECT * FROM sessions WHERE task_id = ? AND kind = 'task'", task.id);
    assert.equal(sessions.length, 1, '재시도가 새 세션을 만들지 않는다');
    assert.equal(sessions[0]!.unattended, 1);
    assert.equal(sessions[0]!.cwd, join(h.db.home, 'worktrees', task.id));
    const second = h.seen[2]!.messages;
    assert.ok(second.length >= 5, '두 번째 시도는 첫 시도의 대화를 그대로 본다');
    assert.match(second.at(-1).content[0].text, /검증 명령이 실패/);
    const r = results(h, sessions[0]!.id);
    assert.match(r[1]!.content, /외부에 공개.*승인을 받을 수 없어 막았습니다/, '지켜보는 사람이 없는 실행에서 외부 공개는 묻지 않고 막는다');
    assert.equal(listInbox(h.db).length, 0);
    assert.match(readFileSync(d.runs[0].log_path, 'utf8'), /⏺ 쓰기 a\.txt/);
  } finally {
    h.cleanup();
  }
});

/** 계정을 "시험" 상태(해제 시각이 지남)로 두고 세션마다 기다리는(계정) 턴을 하나씩 만든다. */
function probeTurns(h: H, n: number): { sessions: Row[]; turns: Row[] } {
  // 한도는 계정 × 모델로 남는다(프로필 모델 fake-1). 해제 시각이 지나 엔진이 "시험"으로 바꾼 상태를 흉내 낸다.
  setAccountState(h.db, h.acc.id, 'fake-1', { status: 'probe', reason: '해제 시각이 지나 시험 호출 1건을 허용(시험)' }, 'test');
  const sessions = Array.from({ length: n }, () => h.session());
  const turns = sessions.map((s, i) => {
    const t = h.say(s.id, `안녕 ${i + 1}`);
    h.db.run("UPDATE turns SET status = 'waiting', wait_until = ? WHERE id = ?", Date.now() - 1, t.id);
    return t;
  });
  return { sessions, turns };
}
const turnStatus = (h: H, id: string): string => h.db.get('SELECT status FROM turns WHERE id = ?', id)!.status;

test('대화 턴: 시험 호출에서 모델의 첫 글 조각이 오면 바로 계정을 풀어, 시험 턴이 끝나기 전에 기다리던 턴이 이어진다', async () => {
  const h = harness([{ text: '시험 답', hold: 4000 }, { text: '둘째 답' }]);
  try {
    const { turns } = probeTurns(h, 3);
    h.runner.tick();
    assert.equal(h.runner.active.size, 1, '증거가 오기 전에는 시험 턴 1건만 깨운다');
    await h.until(() => turnStatus(h, turns[1]!.id) === 'done' && turnStatus(h, turns[2]!.id) === 'done');
    assert.equal(turnStatus(h, turns[0]!.id), 'running', '기다리던 턴들이 시험 턴이 끝나기 전에 이어졌다');
    assert.equal(listAccounts(h.db).find((a) => a.id === h.acc.id)!.states.length, 0);
    assert.match(listEvents(h.db).find((e) => e.type === 'account.state' && e.data.status === 'ok')!.message, /응답/);
    await h.settle();
    assert.equal(turnStatus(h, turns[0]!.id), 'done');
  } finally {
    h.cleanup();
  }
});

test('대화 턴: 시험 호출이 한도 오류로 실패하면 다시 한도 상태가 되고, 응답 없이 다른 까닭으로 실패하면 다음 턴이 시험한다', async () => {
  const h = harness([{ error: 'rate_limit', reset: 3_600_000 }]);
  try {
    const { turns } = probeTurns(h, 2);
    await h.until(() => listAccounts(h.db).find((a) => a.id === h.acc.id)!.states[0]?.status === 'limited' && h.runner.active.size === 0);
    const st = listAccounts(h.db).find((a) => a.id === h.acc.id)!.states[0]!;
    assert.ok(st.release_at > Date.now() + 3_000_000, '새 해제 시각을 쓴다');
    assert.deepEqual(turns.map((t) => turnStatus(h, t.id)), ['waiting', 'waiting']);
    assert.equal(h.seen.length, 1, '한도 오류를 가린 채 둘째 턴을 던지지 않았다');

    // 다른 까닭(작업 탓)으로 실패: 계정은 시험 상태로 남고, 다음 턴이 시험으로 돈다.
    setFakeScript(h.acc.id, [{ error: 'bad_request' }, { text: '다음 턴이 시험해 답함' }]);
    h.db.run("UPDATE account_states SET status = 'probe', release_at = NULL");
    await h.until(() => turnStatus(h, turns[0]!.id) === 'failed' && turnStatus(h, turns[1]!.id) === 'done');
    assert.equal(listAccounts(h.db).find((a) => a.id === h.acc.id)!.states.length, 0);
  } finally {
    h.cleanup();
  }
});
