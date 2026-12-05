// 사용자 몫 요청은 에이전트 이름표가 사용자 말 없이 닫지 못한다(작업 t_cxavqgc9 — 가르기 2/4).
// 확인함 처리(resolveInbox), 요청을 함께 닫는 길(retryTask · cancelTask), 감독 자동 적용을 본다.
// 임시 홈에서만 돈다. 어떤 실제 서버에도 접속하지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { INBOX_OWNERS, REVIEW_DECISION_KIND } from '../src/core/inbox-owner.ts';
import { REVIEW_DECISION_TITLE, addInbox, askUser, cancelTask, createTask, getTask, resolveInbox, retryTask } from '../src/core/tasks.ts';
import { updateSettings } from '../src/core/settings.ts';
import { updateProject } from '../src/core/config.ts';
import { applySupervisorAdvice } from '../src/core/supervise.ts';
import type { Db, Row } from '../src/core/db.ts';

const AGENT = 'ext-agent:cli';
const REFUSED = ['ext-agent:cli', 'operator:cli', 'supervisor:boss', 'agent:helper', 'engine'];
const ownedBy = (o: string) => Object.keys(INBOX_OWNERS).filter((k) => INBOX_OWNERS[k]!.owner === o);

/** 표의 이름(가상 종류 review_decision 포함)으로 작업에 묶이지 않은 요청을 하나 만든다. */
function ask(db: Db, key: string): string {
  const kind = key === REVIEW_DECISION_KIND ? 'review_limit' : key;
  const title = key === REVIEW_DECISION_KIND ? REVIEW_DECISION_TITLE : `시험 요청 ${key}`;
  return addInbox(db, { kind, title, options: [{ id: 'ok', label: '확인', effect: '시험.' }] }, 'test')!;
}

const isRefusal = (e: any) => e?.code === 'user_owned';

/** 거절(user_owned)이 아니면 된 것으로 본다 — 선택지 효과가 다른 상태(작업 · 계정 · 초안)를 요구하는 종류는 그 뒤에서 다른 오류가 날 수 있다. */
function notRefused(fn: () => unknown, what: string): void {
  try { fn(); } catch (e) { assert.ok(!isRefusal(e), `${what}: 거절되면 안 됨 — ${(e as Error).message}`); }
}

test('사용자 몫: 종류마다 에이전트 · 감독 · Iris 안의 에이전트는 거절, 사용자 · 사용자 말 옮김은 됨', () => {
  const w = world();
  try {
    for (const key of ownedBy('user')) {
      for (const actor of REFUSED) {
        const id = ask(w.db, key);
        assert.throws(() => resolveInbox(w.db, id, 'ok', '에이전트 메모', actor), (e: any) => isRefusal(e) && /--on-behalf/.test(e.message) && e.message.includes(id), `${key} · ${actor}`);
        assert.equal(w.db.get('SELECT status FROM inbox WHERE id = ?', id)!.status, 'pending', `${key} · ${actor}: 대기로 남음`);
      }
      notRefused(() => resolveInbox(w.db, ask(w.db, key), 'ok', '정한 것', AGENT, { relayed_words: '그렇게 해' }), `${key} · 옮김`);
      notRefused(() => resolveInbox(w.db, ask(w.db, key), 'ok', '정한 것', 'user:cli'), `${key} · user:cli`);
      notRefused(() => resolveInbox(w.db, ask(w.db, key), 'ok', '정한 것', 'user:web'), `${key} · user:web`);
      notRefused(() => resolveInbox(w.db, ask(w.db, key), 'ok', '정한 것', 'user:discord:42'), `${key} · discord`);
    }
    // 표에 없는 종류도 사용자 몫이다.
    assert.throws(() => resolveInbox(w.db, ask(w.db, 'something_new'), 'ok', undefined, AGENT), isRefusal);
  } finally { w.cleanup(); }
});

test('에이전트 몫 · 알림: 에이전트 이름표로 그대로 처리된다', () => {
  const w = world();
  try {
    for (const key of [...ownedBy('agent'), ...ownedBy('notice')]) {
      for (const actor of REFUSED) notRefused(() => resolveInbox(w.db, ask(w.db, key), 'ok', undefined, actor), `${key} · ${actor}`);
    }
    // 작업에 묶이지 않은 요청은 효과 없이 닫힌다 — 실제로 닫혔는지 하나 본다.
    const id = ask(w.db, 'merge_blocked');
    resolveInbox(w.db, id, 'ok', undefined, AGENT);
    assert.equal(w.db.get('SELECT status FROM inbox WHERE id = ?', id)!.status, 'resolved');
  } finally { w.cleanup(); }
});

test('설정 inbox_owner로 몫을 바꾸면 처리 규칙이 따라 바뀐다', () => {
  const w = world();
  try {
    updateSettings(w.db, { inbox_owner: { merge_approval: 'user', plan_decision: 'agent' } }, 'user:cli');
    assert.throws(() => resolveInbox(w.db, ask(w.db, 'merge_approval'), 'ok', undefined, AGENT), isRefusal);
    notRefused(() => resolveInbox(w.db, ask(w.db, 'plan_decision'), 'ok', undefined, AGENT), 'plan_decision을 에이전트 몫으로');
    // 대기 중인 요청도 새 분류를 따른다.
    const pending = ask(w.db, 'protected_paths');
    assert.throws(() => resolveInbox(w.db, pending, 'ok', undefined, AGENT), isRefusal);
    updateSettings(w.db, { inbox_owner: { protected_paths: 'agent' } }, 'user:cli');
    resolveInbox(w.db, pending, 'ok', undefined, AGENT);
    assert.equal(w.db.get('SELECT status FROM inbox WHERE id = ?', pending)!.status, 'resolved');
  } finally { w.cleanup(); }
});

/** 확인 대기 작업과 그 요청 하나. */
function waiting(w: ReturnType<typeof world>, kind: string, title = '시험 요청'): { task: Row; inboxId: string } {
  const { task } = createTask(w.db, { project: 'demo', title: `t-${kind}-${Math.random()}`, body: '본문' }, 'test');
  askUser(w.db, getTask(w.db, task.id), { kind, title, body: '', reason: '시험', options: [{ id: 'another_round', label: '한 번 더', effect: '설명.' }, { id: 'approve', label: '승인', effect: '설명.' }] });
  const inboxId = w.db.get("SELECT id FROM inbox WHERE task_id = ? AND status = 'pending'", task.id)!.id;
  return { task, inboxId };
}

test('다시 실행 · 취소: 사용자 몫 요청이 걸리면 에이전트로는 거절, 사용자로는 됨, 에이전트 몫만이면 에이전트로 됨', () => {
  const w = world();
  try {
    for (const [name, call] of [
      ['retry', (db: Db, id: string, actor: string) => retryTask(db, id, '메모', actor)],
      ['cancel', (db: Db, id: string, actor: string) => cancelTask(db, id, '', actor)],
    ] as const) {
      const u = waiting(w, 'protected_paths');
      for (const actor of REFUSED) {
        assert.throws(() => call(w.db, u.task.id, actor), (e: any) => isRefusal(e) && e.message.includes(u.inboxId) && /--on-behalf/.test(e.message), `${name} · ${actor}`);
      }
      assert.equal(getTask(w.db, u.task.id).status, 'needs_user', name);
      assert.equal(w.db.get('SELECT status FROM inbox WHERE id = ?', u.inboxId)!.status, 'pending', name);
      call(w.db, u.task.id, 'user:cli');
      assert.equal(w.db.get('SELECT status FROM inbox WHERE id = ?', u.inboxId)!.status, 'resolved', `${name}: 사용자로 됨`);

      const d = waiting(w, 'review_limit', REVIEW_DECISION_TITLE);
      assert.throws(() => call(w.db, d.task.id, AGENT), isRefusal, `${name}: 정할 일`);

      const a = waiting(w, 'review_limit');
      call(w.db, a.task.id, AGENT);
      assert.equal(w.db.get('SELECT status FROM inbox WHERE id = ?', a.inboxId)!.status, 'resolved', `${name}: 에이전트 몫은 됨`);
    }
    // 설정으로 바꾸면 따라 바뀐다.
    updateSettings(w.db, { inbox_owner: { review_limit: 'user' } }, 'user:cli');
    const b = waiting(w, 'review_limit');
    assert.throws(() => retryTask(w.db, b.task.id, '메모', AGENT), isRefusal);
    assert.throws(() => cancelTask(w.db, b.task.id, '', AGENT), isRefusal);
  } finally { w.cleanup(); }
});

test('감독 자동 적용: 사용자 몫이면 적용하지 않고 의견만 남긴다(요청은 대기)', () => {
  const w = world();
  try {
    updateProject(w.db, 'demo', { supervisor_auto: 'fix' }, 't');
    const advice = { status: 'ok', class: 'fix', recommend: 'another_round', recommend_label: '한 번 더', note: '결함 A만 고친다.', why: '구현 실수', user_summary: '요약', profile: 'boss' };
    const put = (id: string) => w.db.run('UPDATE inbox SET advice = ? WHERE id = ?', JSON.stringify(advice), id);

    // 기본 표: 검토 상한(에이전트 몫)은 적용된다.
    const a = waiting(w, 'review_limit');
    put(a.inboxId);
    assert.equal(applySupervisorAdvice(w.db, a.inboxId)!.advice.auto.applied, true);
    assert.equal(w.db.get('SELECT status FROM inbox WHERE id = ?', a.inboxId)!.status, 'resolved');

    // 설정으로 사용자 몫으로 바꾸면 대기로 남고 까닭이 의견에 적힌다.
    updateSettings(w.db, { inbox_owner: { review_limit: 'user' } }, 'user:cli');
    const u = waiting(w, 'review_limit');
    put(u.inboxId);
    const r = applySupervisorAdvice(w.db, u.inboxId)!;
    assert.equal(r.status, 'pending');
    assert.equal(r.advice.auto.applied, false);
    assert.match(r.advice.auto.reason, /사용자 몫/);
    assert.equal(getTask(w.db, u.task.id).status, 'needs_user');

    // 사용자가 "의견대로"로 누르는 길(user:web)은 그대로 된다.
    resolveInbox(w.db, u.inboxId, 'another_round', advice.note, 'user:web');
    assert.equal(w.db.get('SELECT status FROM inbox WHERE id = ?', u.inboxId)!.status, 'resolved');
  } finally { w.cleanup(); }
});

test('CLI iris mailbox trust: 에이전트 CLI 안에서는 에이전트 이름표로 불려 사용자 몫(mail_tampered)을 닫지 못하고, --as user · 설정으로 에이전트 몫이면 된다', () => {
  const w = world();
  try {
    const bin = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
    const run = (args: string[], env: Record<string, string | undefined>) => {
      const e: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1', IRIS_ACTOR: undefined, ...env };
      for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
      return spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', bin, ...args, '--home', w.db.home], { encoding: 'utf8', env: e as NodeJS.ProcessEnv });
    };
    const ask = () => addInbox(w.db, { kind: 'mail_tampered', title: '우편함 저장소에서 편지가 아닌 파일이 바뀌었습니다', dedupe_key: 'mail_tampered', options: [{ id: 'trust', label: '확인', effect: '' }] }, 'test')!;
    const id = ask();
    let r = run(['mailbox', 'trust'], { IRIS_ACTOR: 'agent' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr + r.stdout, /--on-behalf/);
    assert.equal(w.db.get('SELECT status FROM inbox WHERE id = ?', id)!.status, 'pending');
    r = run(['mailbox', 'trust', '--as', 'user'], { IRIS_ACTOR: 'agent' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual({ ...w.db.get('SELECT status, resolved_by FROM inbox WHERE id = ?', id)! }, { status: 'resolved', resolved_by: 'user:cli' });
    // 사용자가 에이전트 몫으로 바꾸면 에이전트 이름표로 된다(이름표가 그대로 남는다)
    updateSettings(w.db, { inbox_owner: { mail_tampered: 'agent' } }, 'user:cli');
    const id2 = ask();
    r = run(['mailbox', 'trust'], { IRIS_ACTOR: 'agent' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual({ ...w.db.get('SELECT status, resolved_by FROM inbox WHERE id = ?', id2)! }, { status: 'resolved', resolved_by: 'ext-agent:cli' });
  } finally {
    w.cleanup();
  }
});
