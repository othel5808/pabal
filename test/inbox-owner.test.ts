// 확인함 요청의 몫(사용자 / 에이전트) 표와 판정, 그 몫을 덮어쓰는 설정(inbox_owner).
// 임시 홈에서만 돈다. 어떤 실제 서버에도 접속하지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, type World } from './helpers.ts';
import { INBOX_OWNERS, REVIEW_DECISION_KIND, inboxOwner, inboxOwnerIn, ownerKey } from '../src/core/inbox-owner.ts';
import { REVIEW_DECISION_TITLE } from '../src/core/tasks.ts';
import { NOTICE_KINDS } from '../src/core/osnotify.ts';
import { getSettings, updateSettings } from '../src/core/settings.ts';
import { AGENT_ENV_MARKERS } from '../src/core/decisions.ts';

// 원래 요청(작업 t_d8ymqczg)의 에이전트 제안 표 그대로.
const USER_KINDS = [
  'plan_decision', REVIEW_DECISION_KIND, 'protected_paths',
  'email_send', 'email_unknown', 'mail_send', 'mail_letter', 'mail_tampered', 'calendar_write',
  'tool_approval', 'skill_proposal', 'task_proposal', 'schedule_proposal', 'user_question',
  'account_auth', 'worker_env_login', 'mail_login', 'calendar_login',
];
const AGENT_KINDS = [
  'review_limit', 'review_unparsable', 'attempts_exhausted', 'baseline_broken', 'config_error', 'brief_missing', 'after_cancelled',
  'chain_empty', 'flaky_test', 'merge_blocked', 'lesson_guard', 'lesson_revert', 'merge_approval',
];

test('판정: 제안 표의 종류마다 기대한 몫과 까닭 한 줄', () => {
  for (const k of USER_KINDS) {
    const kind = k === REVIEW_DECISION_KIND ? 'review_limit' : k;
    const title = k === REVIEW_DECISION_KIND ? REVIEW_DECISION_TITLE : '아무 제목';
    const o = inboxOwner({ kind, title });
    assert.equal(o.owner, 'user', k);
    assert.ok(o.reason.trim() && !o.reason.includes('\n'), `${k}: 까닭 한 줄`);
  }
  for (const k of AGENT_KINDS) {
    const o = inboxOwner({ kind: k, title: '아무 제목' });
    assert.equal(o.owner, 'agent', k);
    assert.ok(o.reason.trim() && !o.reason.includes('\n'), `${k}: 까닭 한 줄`);
  }
  // 표에는 제안 표의 종류와 알림 종류만 있다.
  const expected = new Set([...USER_KINDS, ...AGENT_KINDS, ...Object.keys(NOTICE_KINDS)]);
  assert.deepEqual(new Set(Object.keys(INBOX_OWNERS)), expected);
});

test('판정: review_limit은 "정할 일"이면 사용자 몫, 검토 상한이면 에이전트 몫', () => {
  const decision = { kind: 'review_limit', title: REVIEW_DECISION_TITLE };
  const limit = { kind: 'review_limit', title: '리뷰 3회차에도 막는 결함이 남음' };
  assert.equal(ownerKey(decision), REVIEW_DECISION_KIND);
  assert.equal(ownerKey(limit), 'review_limit');
  assert.equal(inboxOwner(decision).owner, 'user');
  assert.equal(inboxOwner(limit).owner, 'agent');
  assert.notEqual(inboxOwner(decision).reason, inboxOwner(limit).reason);
});

test('판정: 알림 종류는 몫 notice로 따로 둔다', () => {
  for (const k of Object.keys(NOTICE_KINDS)) assert.equal(inboxOwner({ kind: k, title: 't' }).owner, 'notice', k);
});

test('판정: 표에 없는 종류는 사용자 몫(모르는 것을 에이전트가 닫지 않게)', () => {
  const o = inboxOwner({ kind: 'something_new', title: 't' });
  assert.equal(o.owner, 'user');
  assert.match(o.reason, /분류되지 않은/);
});

test('판정: 덮어쓰기가 있으면 그 몫을 따르고 까닭에 설정이라고 적는다', () => {
  const o = inboxOwner({ kind: 'merge_approval', title: 't' }, { merge_approval: 'user' });
  assert.equal(o.owner, 'user');
  assert.match(o.reason, /설정/);
  assert.equal(inboxOwner({ kind: 'plan_decision', title: 't' }, { plan_decision: 'agent' }).owner, 'agent');
  // "정할 일"은 가상 종류 이름으로 따로 덮어쓴다 — review_limit 덮어쓰기는 검토 상한만 바꾼다.
  const decision = { kind: 'review_limit', title: REVIEW_DECISION_TITLE };
  assert.equal(inboxOwner(decision, { review_limit: 'user' }).owner, 'user');
  assert.equal(inboxOwner(decision, { review_limit: 'agent' }).owner, 'user');
  assert.equal(inboxOwner(decision, { [REVIEW_DECISION_KIND]: 'agent' }).owner, 'agent');
});

// ───────────────────────── 소스의 모든 확인함 종류가 표에 있다 ─────────────────────────

const SRC = join(import.meta.dirname, '..', 'src');
function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? tsFiles(p) : p.endsWith('.ts') ? [p] : [];
  });
}
/** 확인 요청을 만드는 호출(addInbox( · askUser(this.db, · 엔진의 this.ask() 바로 뒤의 첫 kind: '...'를 모은다. */
function sourceInboxKinds(files: string[] = tsFiles(SRC)): Map<string, string> {
  const out = new Map<string, string>();
  const re = /(?:\baddInbox\(|\baskUser\(this\.db,|\bthis\.ask\()[^]{0,300}?\bkind: '([a-z_]+)'/g;
  for (const f of files) {
    for (const m of readFileSync(f, 'utf8').matchAll(re)) if (!out.has(m[1]!)) out.set(m[1]!, f);
  }
  return out;
}

test('소스: addInbox · askUser로 만드는 모든 종류가 몫 표에 있다(새 종류를 표 없이 더하면 떨어진다)', () => {
  const kinds = sourceInboxKinds();
  // 모으는 식이 실제로 잡는지: 알려진 종류가 흩어진 파일마다 잡혀야 한다.
  for (const k of ['plan_decision', 'merge_approval', 'review_limit', 'tool_approval', 'email_send', 'mail_tampered', 'worker_env_login', 'morning_brief', 'calendar_conflict', 'flaky_test', 'lesson_guard']) {
    assert.ok(kinds.has(k), `모으는 식이 ${k}를 잡지 못함`);
  }
  const missing = [...kinds].filter(([k]) => !INBOX_OWNERS[k]).map(([k, f]) => `${k} (${f})`);
  assert.deepEqual(missing, [], `몫 표(src/core/inbox-owner.ts)에 없는 확인함 종류: ${missing.join(', ')}`);
});

// ───────────────────────── 설정 inbox_owner ─────────────────────────

test('설정: 기본은 빈 덮어쓰기, 사용자 처리자로 바꾸면 몫이 바뀐다', () => {
  const w = world();
  try {
    assert.deepEqual(getSettings(w.db).inbox_owner, {});
    assert.equal(inboxOwnerIn(w.db, { kind: 'merge_approval', title: 't' }).owner, 'agent');
    for (const actor of ['user:web', 'user:cli']) {
      updateSettings(w.db, { inbox_owner: { merge_approval: 'user', [REVIEW_DECISION_KIND]: 'agent' } }, actor);
      assert.equal(inboxOwnerIn(w.db, { kind: 'merge_approval', title: 't' }).owner, 'user');
      assert.equal(inboxOwnerIn(w.db, { kind: 'review_limit', title: REVIEW_DECISION_TITLE }).owner, 'agent');
      updateSettings(w.db, { inbox_owner: {} }, actor);
      assert.equal(inboxOwnerIn(w.db, { kind: 'merge_approval', title: 't' }).owner, 'agent');
    }
  } finally {
    w.cleanup();
  }
});

test('설정: 잘못된 종류 · 값은 거절한다(표에 없는 종류, 알림 종류, user | agent 밖의 값, 맵이 아닌 값)', () => {
  const w = world();
  try {
    const bad: unknown[] = [
      { nope_kind: 'user' }, { morning_brief: 'agent' }, { merge_approval: 'notice' }, { merge_approval: 'everyone' }, { merge_approval: 1 },
      'merge_approval=user', ['merge_approval'], null,
    ];
    for (const v of bad) assert.throws(() => updateSettings(w.db, { inbox_owner: v as any }, 'user:web'), (e: any) => e.code === 'bad_value', JSON.stringify(v));
    assert.deepEqual(getSettings(w.db).inbox_owner, {});
  } finally {
    w.cleanup();
  }
});

test('설정: inbox_owner는 사용자만 바꾼다 — 에이전트 · 감독 · Iris 안의 에이전트 처리자는 거절, 다른 키는 그대로', () => {
  const w = world();
  try {
    for (const actor of ['ext-agent:cli', 'supervisor:x', 'agent:x', 'engine']) {
      assert.throws(() => updateSettings(w.db, { inbox_owner: { merge_approval: 'user' } }, actor), (e: any) => e.code === 'forbidden' && /사용자만/.test(e.message), actor);
      // 다른 키와 같이 와도 아무것도 바뀌지 않는다.
      assert.throws(() => updateSettings(w.db, { max_parallel: 5, inbox_owner: {} }, actor), (e: any) => e.code === 'forbidden', actor);
    }
    assert.deepEqual(getSettings(w.db).inbox_owner, {});
    assert.equal(getSettings(w.db).max_parallel, 3);
    // 다른 키는 지금처럼 누구든 바꾼다.
    assert.equal(updateSettings(w.db, { max_parallel: 5 }, 'ext-agent:cli').max_parallel, 5);
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── CLI ─────────────────────────

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
const AGENT_SHELL = { IRIS_TEST_AGENT_ENV: '1', CLAUDECODE: '1' };
function cli(w: World, args: string[], env: Record<string, string | undefined> = {}) {
  const e: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1', IRIS_ACTOR: undefined, IRIS_TEST_AGENT_ENV: undefined };
  for (const k of AGENT_ENV_MARKERS) e[k] = undefined;
  Object.assign(e, env);
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  return spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', w.db.home], { encoding: 'utf8', env: e as NodeJS.ProcessEnv });
}

test('CLI settings --inbox-owner: 사용자는 바꾸고 되돌린다, 에이전트 셸에서 --as 없이 부르면 거절, 다른 키는 에이전트 셸에서도 그대로', () => {
  const w = world();
  try {
    let r = cli(w, ['settings', '--inbox-owner', 'merge_approval=user,review_decision=agent']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(getSettings(w.db).inbox_owner, { merge_approval: 'user', review_decision: 'agent' });
    assert.match(r.stdout, /merge_approval=user/);

    r = cli(w, ['settings', '--inbox-owner', 'merge_approval=default']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(getSettings(w.db).inbox_owner, { review_decision: 'agent' });

    r = cli(w, ['settings', '--inbox-owner', 'plan_decision=agent'], AGENT_SHELL);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /사용자만/);
    assert.deepEqual(getSettings(w.db).inbox_owner, { review_decision: 'agent' });

    r = cli(w, ['settings', '--inbox-owner', 'plan_decision=agent', '--as', 'user'], AGENT_SHELL);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(getSettings(w.db).inbox_owner.plan_decision, 'agent');

    r = cli(w, ['settings', '--inbox-owner', 'oops']);
    assert.notEqual(r.status, 0);

    r = cli(w, ['settings', '--max-parallel', '4'], AGENT_SHELL);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(getSettings(w.db).max_parallel, 4);
  } finally {
    w.cleanup();
  }
});
