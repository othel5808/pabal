// 확인 요청을 누가 처리했는지 셋(사용자 · 에이전트 · 사용자 말 옮김)으로 가려 남긴다(docs/tasks/a1-actor-default-record.md).
// 에이전트 CLI(Claude Code · Codex · agy) 안에서 부르면 --as 없이도 에이전트로 남고, --on-behalf로 사용자 말 원문을 함께 남긴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addInbox, listInbox, resolveInbox, createTask } from '../src/core/tasks.ts';
import { inboxResolver, inAgentShell, AGENT_ENV_MARKERS } from '../src/core/decisions.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');

/** 시험 도우미: 작업자가 도는 셸(Claude Code · Codex 등)의 표시를 물려받지 않게 지운 뒤 env를 얹는다. */
function cli(w: World, args: string[], env: Record<string, string | undefined> = {}) {
  const e: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1', IRIS_ACTOR: undefined, IRIS_TEST_AGENT_ENV: undefined };
  for (const k of AGENT_ENV_MARKERS) e[k] = undefined;
  Object.assign(e, env);
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  return spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', w.db.home], { encoding: 'utf8', env: e as NodeJS.ProcessEnv });
}

// 이 파일은 처리자 이름표를 본다 — 에이전트도 닫을 수 있는 종류(에이전트 몫)로 만든다. 사용자 몫의 거절은 test/inbox-owner-close.test.ts가 본다.
const AGENT_KIND = 'merge_blocked';

function item(w: World, title = '확인'): string {
  return addInbox(w.db, { kind: AGENT_KIND, title, body: '', options: [{ id: 'ok', label: '좋다', effect: '설명.' }, { id: 'no', label: '싫다', effect: '설명.' }] }, 'test')!;
}
const row = (w: World, id: string): Row => w.db.get('SELECT * FROM inbox WHERE id = ?', id)!;
const AGENT_SHELL = { IRIS_TEST_AGENT_ENV: '1', CLAUDECODE: '1' };

test('inboxResolver: actor와 옮긴 말로만 처리자를 가른다', () => {
  assert.deepEqual(inboxResolver('user:web', null), { resolver: 'user', label: '사용자(웹)' });
  assert.deepEqual(inboxResolver('user:cli', null), { resolver: 'user', label: '사용자(CLI)' });
  assert.deepEqual(inboxResolver('user:discord:123', null), { resolver: 'user', label: '사용자(Discord)' });
  assert.deepEqual(inboxResolver('ext-agent:cli', null), { resolver: 'agent', label: '에이전트' });
  assert.deepEqual(inboxResolver('operator:cli', null), { resolver: 'agent', label: '에이전트' });
  assert.deepEqual(inboxResolver('supervisor:sup', null), { resolver: 'other', label: 'supervisor:sup' });
  assert.deepEqual(inboxResolver('engine', null), { resolver: 'other', label: 'engine' });
  assert.deepEqual(inboxResolver('agent:worker', null), { resolver: 'other', label: 'agent:worker' });
  assert.deepEqual(inboxResolver('ext-agent:cli', '그렇게 해'), { resolver: 'relay', label: '에이전트(사용자 말 옮김: "그렇게 해")' });
  assert.equal(inboxResolver(null, null), null);
});

test('inAgentShell: 값은 보지 않고 있다 / 없다만, 시험 모드에서는 IRIS_TEST_AGENT_ENV=1일 때만', () => {
  assert.equal(inAgentShell({}), false);
  assert.equal(inAgentShell({ CLAUDECODE: '1' }), true);
  assert.equal(inAgentShell({ CODEX_THREAD_ID: 'x' }), true);
  assert.equal(inAgentShell({ ANTIGRAVITY_CONVERSATION_ID: 'x' }), true);
  assert.equal(inAgentShell({ AI_AGENT: '' }), false, '빈 값은 없는 것');
  assert.equal(inAgentShell({ IRIS_TEST: '1', CLAUDECODE: '1' }), false);
  assert.equal(inAgentShell({ IRIS_TEST: '1', IRIS_TEST_AGENT_ENV: '1', CLAUDECODE: '1' }), true);
});

test('CLI inbox resolve: 에이전트 CLI 안에서는 --as 없이 ext-agent:cli, --as user · IRIS_ACTOR=user면 user:cli', () => {
  const w = world();
  try {
    let id = item(w);
    let r = cli(w, ['inbox', 'resolve', id, 'ok'], AGENT_SHELL);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(row(w, id).resolved_by, 'ext-agent:cli');

    id = item(w);
    r = cli(w, ['inbox', 'resolve', id, 'ok', '--as', 'user'], AGENT_SHELL);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(row(w, id).resolved_by, 'user:cli');

    id = item(w);
    r = cli(w, ['inbox', 'resolve', id, 'ok'], { ...AGENT_SHELL, IRIS_ACTOR: 'user' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(row(w, id).resolved_by, 'user:cli');

    // 시험 모드(IRIS_TEST=1)에서 IRIS_TEST_AGENT_ENV 없이는 환경 표시를 보지 않는다.
    id = item(w);
    r = cli(w, ['inbox', 'resolve', id, 'ok'], { CLAUDECODE: '1' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(row(w, id).resolved_by, 'user:cli');

    // 빈 IRIS_ACTOR는 여전히 오류.
    id = item(w);
    r = cli(w, ['inbox', 'resolve', id, 'ok'], { ...AGENT_SHELL, IRIS_ACTOR: '' });
    assert.notEqual(r.status, 0);
    assert.equal(row(w, id).status, 'pending');
  } finally {
    w.cleanup();
  }
});

test('CLI inbox resolve --on-behalf: ext-agent:cli + 원문 저장, relay로 보이고 이벤트에 by가 남는다', () => {
  const w = world();
  try {
    const id = item(w, '옮김 요청');
    let r = cli(w, ['inbox', 'resolve', id, 'ok', '--on-behalf', '사용자 말']);
    assert.equal(r.status, 0, r.stderr);
    const rr = row(w, id);
    assert.equal(rr.resolved_by, 'ext-agent:cli');
    assert.equal(rr.relayed_words, '사용자 말');

    r = cli(w, ['inbox', 'show', id, '--json']);
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.equal(j.resolver, 'relay');
    assert.equal(j.resolver_label, '에이전트(사용자 말 옮김: "사용자 말")');
    assert.equal(j.resolved_by, 'ext-agent:cli');

    r = cli(w, ['inbox', 'show', id]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /처리됨: ok · 처리: 에이전트\(사용자 말 옮김: "사용자 말"\)/);

    r = cli(w, ['inbox', '--all']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /처리/);
    assert.match(r.stdout, /에이전트\(사용자 말 옮김/);

    const ev = w.db.get("SELECT * FROM events WHERE type = 'inbox.resolved' AND json_extract(data, '$.inbox_id') = ?", id)!;
    const data = JSON.parse(ev.data);
    assert.equal(data.by, 'relay');
    assert.equal(data.relayed_words, '사용자 말');
    assert.match(ev.message, / · 처리: 에이전트\(사용자 말 옮김: "사용자 말"\)$/);
  } finally {
    w.cleanup();
  }
});

test('CLI inbox resolve --on-behalf: --as user와 함께 · 빈 글 · 너무 긴 글은 오류, --as-advised와는 함께 된다', () => {
  const w = world();
  try {
    let id = item(w);
    let r = cli(w, ['inbox', 'resolve', id, 'ok', '--on-behalf', '말', '--as', 'user']);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr + r.stdout, /--on-behalf/);
    assert.equal(row(w, id).status, 'pending');

    r = cli(w, ['inbox', 'resolve', id, 'ok', '--on-behalf', '   ']);
    assert.notEqual(r.status, 0);
    assert.equal(row(w, id).status, 'pending');

    r = cli(w, ['inbox', 'resolve', id, 'ok', '--on-behalf', 'ㄱ'.repeat(2001)]);
    assert.notEqual(r.status, 0);
    assert.equal(row(w, id).status, 'pending');

    // --on-behalf는 확인 요청 처리에만.
    r = cli(w, ['task', 'say', 'none', '글', '--on-behalf', '말']);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr + r.stdout, /--on-behalf/);

    id = item(w, '의견대로');
    w.db.run('UPDATE inbox SET advice = ? WHERE id = ?', JSON.stringify({ status: 'ok', recommend: 'no', note: '초안' }), id);
    r = cli(w, ['inbox', 'resolve', id, '--as-advised', '--on-behalf', '의견대로 해']);
    assert.equal(r.status, 0, r.stderr);
    const rr = row(w, id);
    assert.equal(rr.resolution, 'no');
    assert.equal(rr.resolved_by, 'ext-agent:cli');
    assert.equal(rr.relayed_words, '의견대로 해');
  } finally {
    w.cleanup();
  }
});

test('resolveInbox: 처리자가 사용자 · 에이전트면 이벤트 data.by와 메시지 꼬리, 대기 중이면 resolver null', () => {
  const w = world();
  try {
    const a = item(w), b = item(w);
    assert.equal(listInbox(w.db).find((i) => i.id === a)!.resolver, null);
    const ra = resolveInbox(w.db, a, 'ok', undefined, 'user:web');
    assert.equal(ra.resolver, 'user');
    assert.equal(ra.resolver_label, '사용자(웹)');
    const rb = resolveInbox(w.db, b, 'ok', undefined, 'ext-agent:cli');
    assert.equal(rb.resolver, 'agent');
    const ev = (id: string) => w.db.get("SELECT * FROM events WHERE type = 'inbox.resolved' AND json_extract(data, '$.inbox_id') = ?", id)!;
    assert.equal(JSON.parse(ev(a).data).by, 'user');
    assert.match(ev(a).message, / · 처리: 사용자\(웹\)$/);
    assert.equal(JSON.parse(ev(b).data).by, 'agent');
    assert.equal(JSON.parse(ev(b).data).relayed_words, undefined);
    // 옮긴 말은 에이전트 처리자에게만.
    const c = item(w);
    assert.throws(() => resolveInbox(w.db, c, 'ok', undefined, 'user:web', { relayed_words: '말' }));
  } finally {
    w.cleanup();
  }
});

// task cancel · inbox dismiss도 inbox resolve와 같은 처리자 규칙(docs/tasks/a5-actor-cancel-dismiss.md).
function cancellable(w: World): { task: string; inbox: string } {
  const task = createTask(w.db, { project: 'demo', title: '취소할 작업' }, 'test').task.id;
  const inbox = addInbox(w.db, { kind: AGENT_KIND, title: '묶인 확인', body: '', task_id: task, options: [{ id: 'ok', label: '좋다', effect: '설명.' }] }, 'test')!;
  return { task, inbox };
}
const cancelEvent = (w: World, task: string): Row =>
  w.db.get("SELECT * FROM events WHERE type = 'task.status' AND task_id = ? AND json_extract(data, '$.to.status') = 'cancelled'", task)!;
const taskRow = (w: World, id: string): Row => w.db.get('SELECT * FROM tasks WHERE id = ?', id)!;

test('CLI task cancel: 에이전트 CLI 안에서는 ext-agent:cli — 이벤트 · 묶인 확인 요청 처리자 · 기본 사유가 에이전트', () => {
  const w = world();
  try {
    const { task, inbox } = cancellable(w);
    const r = cli(w, ['task', 'cancel', task], AGENT_SHELL);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(cancelEvent(w, task).actor, 'ext-agent:cli');
    assert.equal(row(w, inbox).resolved_by, 'ext-agent:cli');
    const shown = cli(w, ['inbox', 'show', inbox, '--json']);
    assert.equal(shown.status, 0, shown.stderr);
    assert.equal(JSON.parse(shown.stdout).resolver, 'agent');
    assert.equal(taskRow(w, task).status_reason, '에이전트가 취소함');
  } finally {
    w.cleanup();
  }
});

test('CLI task cancel: --as user · IRIS_ACTOR=user · 시험 모드는 user:cli, --reason은 처리자와 상관없이 그대로', () => {
  const w = world();
  try {
    let t = cancellable(w);
    let r = cli(w, ['task', 'cancel', t.task, '--as', 'user'], AGENT_SHELL);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(cancelEvent(w, t.task).actor, 'user:cli');
    assert.equal(row(w, t.inbox).resolved_by, 'user:cli');
    assert.equal(taskRow(w, t.task).status_reason, '사용자가 취소함');

    t = cancellable(w);
    r = cli(w, ['task', 'cancel', t.task], { ...AGENT_SHELL, IRIS_ACTOR: 'user' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(cancelEvent(w, t.task).actor, 'user:cli');

    t = cancellable(w);
    r = cli(w, ['task', 'cancel', t.task], { CLAUDECODE: '1' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(cancelEvent(w, t.task).actor, 'user:cli');

    t = cancellable(w);
    r = cli(w, ['task', 'cancel', t.task, '--reason', '그만'], AGENT_SHELL);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(cancelEvent(w, t.task).actor, 'ext-agent:cli');
    assert.equal(taskRow(w, t.task).status_reason, '그만');
  } finally {
    w.cleanup();
  }
});

test('CLI task cancel --on-behalf: 오류, 작업은 그대로', () => {
  const w = world();
  try {
    const t = cancellable(w);
    const before = taskRow(w, t.task).status;
    const r = cli(w, ['task', 'cancel', t.task, '--on-behalf', '말'], AGENT_SHELL);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /--on-behalf/);
    assert.equal(taskRow(w, t.task).status, before);
    assert.equal(row(w, t.inbox).status, 'pending');
  } finally {
    w.cleanup();
  }
});

test('CLI inbox dismiss: 에이전트 CLI 안에서는 ext-agent:cli, --as user · 시험 모드는 user:cli, --on-behalf는 오류', () => {
  const w = world();
  try {
    const dismissed = (id: string): Row => w.db.get("SELECT * FROM events WHERE type = 'inbox.dismissed' AND json_extract(data, '$.inbox_id') = ?", id)!;
    const done = () => { const id = item(w); resolveInbox(w.db, id, 'ok', undefined, 'user:web'); return id; };

    let id = done();
    let r = cli(w, ['inbox', 'dismiss', id], AGENT_SHELL);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(dismissed(id).actor, 'ext-agent:cli');

    id = done();
    r = cli(w, ['inbox', 'dismiss', id, '--as', 'user'], AGENT_SHELL);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(dismissed(id).actor, 'user:cli');

    id = done();
    r = cli(w, ['inbox', 'dismiss', id], { CLAUDECODE: '1' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(dismissed(id).actor, 'user:cli');

    id = done();
    r = cli(w, ['inbox', 'dismiss', id, '--on-behalf', '말'], AGENT_SHELL);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /--on-behalf/);
    assert.equal(row(w, id).dismissed_at, null);
  } finally {
    w.cleanup();
  }
});

test('inbox list: "방금 처리한 것" 표에 처리 칸(사용자 · 에이전트 · 옮긴 말), 부르는 셸과 상관없다', () => {
  const w = world();
  try {
    const a = item(w), b = item(w), c = item(w);
    resolveInbox(w.db, a, 'ok', undefined, 'user:web');
    resolveInbox(w.db, b, 'ok', undefined, 'ext-agent:cli');
    resolveInbox(w.db, c, 'ok', undefined, 'ext-agent:cli', { relayed_words: '그렇게 해' });
    for (const env of [{}, AGENT_SHELL]) {
      const r = cli(w, ['inbox'], env);
      assert.equal(r.status, 0, r.stderr);
      const after = r.stdout.slice(r.stdout.indexOf('방금 처리한 것'));
      assert.ok(r.stdout.includes('방금 처리한 것'), r.stdout);
      const header = after.split('\n').find((l) => l.includes('고른 것'))!;
      assert.match(header, /고른 것\s+처리\s+결과/);
      const line = (id: string) => after.split('\n').find((l) => l.includes(id)) ?? '';
      assert.match(line(a), /사용자\(웹\)/);
      assert.match(line(b), /에이전트/);
      assert.doesNotMatch(line(b), /옮김/);
      assert.match(line(c), /에이전트\(사용자 말 옮김/);
    }
  } finally {
    w.cleanup();
  }
});
