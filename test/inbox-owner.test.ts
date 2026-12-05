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
/**
 * 확인 요청을 만드는 호출 하나: addInbox( (확인함 행을 넣는 유일한 함수) · tasks.ts의 askUser( (그 파일이 가져다 쓸 때) · 엔진의 this.ask(.
 * 호출의 괄호를 끝까지 짝 맞춰 읽고(글자 · 주석 · 템플릿 안의 괄호는 건너뜀), 넘긴 객체의 맨 바깥 kind 값을 읽는다.
 * kind가 글자 그대로(작은 · 큰따옴표, ${} 없는 템플릿)가 아니면 expr에 그 식을 남긴다 — 시험은 정해 둔 감싸개 둘 밖의 것을 떨어뜨린다.
 */
interface InboxCall { file: string; line: number; kind?: string; expr?: string }
function scanInboxCalls(text: string, file: string): InboxCall[] {
  const calls: InboxCall[] = [];
  const importsAskUser = /import\s*\{[^}]*\baskUser\b[^}]*\}\s*from\s*['"][./]*(?:core\/)?tasks\.ts['"]/.test(text);
  const re = importsAskUser ? /\b(?:addInbox|askUser)\(|\bthis\.ask\(/g : /\baddInbox\(|\bthis\.ask\(/g;
  for (const m of text.matchAll(re)) {
    const before = text.slice(Math.max(0, m.index! - 20), m.index!);
    if (/(?:function|private)\s+$/.test(before) || /\.$/.test(before) && !m[0].startsWith('this.')) continue; // 정의 · 다른 것의 메서드
    const line = text.slice(0, m.index!).split('\n').length;
    const start = m.index! + m[0].length; // 여는 괄호 바로 뒤
    const stack: string[] = ['('];
    let i = start;
    let found: { kind?: string; expr?: string } | undefined;
    let sawObject = false;
    let prev = '(';
    const readString = (q: string): string => { let s = ''; i++; while (i < text.length && text[i] !== q) { if (text[i] === '\\') { s += text[i + 1]; i += 2; continue; } s += text[i++]; } i++; return s; };
    while (i < text.length && stack.length) {
      const c = text[i]!;
      const top = stack[stack.length - 1];
      if (top === '`') {
        if (c === '\\') { i += 2; continue; }
        if (c === '`') { stack.pop(); i++; continue; }
        if (c === '$' && text[i + 1] === '{') { stack.push('${'); i += 2; continue; }
        i++; continue;
      }
      if (!/\s/.test(c) && !(c === '/' && (text[i + 1] === '/' || text[i + 1] === '*'))) {
        // 넘긴 객체의 맨 바깥 속성 kind(앞의 뜻 있는 글자가 { 또는 , 일 때만 — 주석 · 빈칸은 건너뛰고 본다)
        if (!found && stack.length === 2 && stack[1] === '{' && (prev === '{' || prev === ',') && /^kind\b/.test(text.slice(i, i + 5))) {
          i += 4;
          while (/\s/.test(text[i]!)) i++;
          prev = 'k';
          if (text[i] !== ':') { found = { expr: 'kind(줄임꼴)' }; continue; }
          i++;
          while (/\s/.test(text[i]!)) i++;
          const q = text[i]!;
          if (q === "'" || q === '"') { found = { kind: readString(q) }; continue; }
          if (q === '`') {
            const end = text.indexOf('`', i + 1);
            const s = text.slice(i + 1, end);
            found = s.includes('${') ? { expr: `\`${s}\`` } : { kind: s };
            i = end + 1; continue;
          }
          found = { expr: /^[^,}\n]+/.exec(text.slice(i))![0].trim() };
          continue;
        }
        prev = c;
      }
      if (c === "'" || c === '"') { readString(c); continue; }
      if (c === '/' && text[i + 1] === '/') { i = text.indexOf('\n', i); if (i < 0) i = text.length; continue; }
      if (c === '/' && text[i + 1] === '*') { i = text.indexOf('*/', i) + 2; continue; }
      if (c === '`') { stack.push('`'); i++; continue; }
      if (c === '(' || c === '[' || c === '{') { if (c === '{' && stack.length === 1) sawObject = true; stack.push(c); i++; continue; }
      if (c === ')' || c === ']' || c === '}') { stack.pop(); i++; continue; }
      i++;
    }
    const args = text.slice(start, i - 1).replace(/\s+/g, ' ').trim();
    calls.push({ file, line, ...(found ?? { expr: sawObject ? '(kind 없음)' : args }) });
  }
  return calls;
}
/** kind를 넘겨받아 그대로 넘기는 감싸개(종류는 그 호출자에서 글자 그대로 잡힌다). 파일 이름: kind 식. */
const WRAPPERS = new Set(['tasks.ts: ask.kind', 'engine.ts: this.db, t, a']);
function sourceInboxCalls(): InboxCall[] {
  return tsFiles(SRC).flatMap((f) => scanInboxCalls(readFileSync(f, 'utf8'), f));
}
function missingKinds(calls: InboxCall[], table: Record<string, unknown>): string[] {
  return calls.filter((c) => c.kind !== undefined && !table[c.kind]).map((c) => `${c.kind} (${c.file}:${c.line})`);
}

test('소스 모으기: 큰따옴표 · 템플릿 · 긴 본문 뒤의 kind도 잡고, 안쪽 객체의 kind는 무시하고, 글자 그대로가 아닌 kind는 남긴다', () => {
  const src = [
    `addInbox(db, { title: "x", kind: "dq_kind", options: [] }, 'engine');`,
    'addInbox(db, { kind: `tpl_kind`, title: `a ${f(1)} )`, options: [] }, a);',
    `addInbox(db, {\n  title: '${'긴 '.repeat(400)}',\n  payload: { kind: 'inner_kind' },\n  body: f(')'), // ) 주석\n  kind: 'late_kind',\n  options: [],\n}, actor);`,
    `addInbox(db, { kind: someVar, title: 't', options: [] }, a);`,
    `addInbox(db, { kind, title: 't', options: [] }, a);`,
    'addInbox(db, { kind: `k_${x}`, title: "t", options: [] }, a);',
    `addInbox(db, row, a);`,
    `export function addInbox(db: Db, i: { kind: string }): void {}`,
    `this.ask(t, p, { kind: 'engine_kind', title: 't', body: '', options: [], reason: '' });`,
    `askUser(this.db, t, { kind: 'not_imported', title: 't' });`,
  ].join('\n');
  const calls = scanInboxCalls(src, 'x.ts');
  assert.deepEqual(calls.filter((c) => c.kind).map((c) => c.kind), ['dq_kind', 'tpl_kind', 'late_kind', 'engine_kind']);
  assert.deepEqual(calls.filter((c) => c.expr).map((c) => c.expr), ['someVar', 'kind(줄임꼴)', '`k_${x}`', 'db, row, a']);
  // tasks.ts의 askUser를 가져다 쓰는 파일이면 askUser 호출도 센다.
  const withImport = `import { askUser } from '../core/tasks.ts';\naskUser(db, t, { title: 't', kind: "imported_kind" });`;
  assert.deepEqual(scanInboxCalls(withImport, 'y.ts').map((c) => c.kind), ['imported_kind']);
});

test('소스: 확인함을 만드는 모든 호출의 종류가 몫 표에 있다(새 종류를 표 없이 더하면 떨어진다)', () => {
  const calls = sourceInboxCalls();
  const kinds = new Set(calls.map((c) => c.kind).filter(Boolean));
  // 모으는 식이 실제로 잡는지: 알려진 종류가 흩어진 파일마다 잡혀야 한다.
  for (const k of ['plan_decision', 'merge_approval', 'review_limit', 'tool_approval', 'email_send', 'mail_tampered', 'worker_env_login', 'morning_brief', 'calendar_conflict', 'flaky_test', 'lesson_guard', 'skill_proposal', 'user_question']) {
    assert.ok(kinds.has(k), `모으는 식이 ${k}를 잡지 못함`);
  }
  // 종류를 글자 그대로 쓰지 않은 호출은 정해 둔 감싸개뿐이다 — 새로 생기면 글자 그대로 쓰거나 이 시험을 고친다.
  const unresolved = calls.filter((c) => c.expr !== undefined && !WRAPPERS.has(`${c.file.split('/').pop()}: ${c.expr}`)).map((c) => `${c.file}:${c.line} kind=${c.expr}`);
  assert.deepEqual(unresolved, [], `종류를 읽을 수 없는 확인함 생성 호출: ${unresolved.join(', ')}`);
  const missing = missingKinds(calls, INBOX_OWNERS);
  assert.deepEqual(missing, [], `몫 표(src/core/inbox-owner.ts)에 없는 확인함 종류: ${missing.join(', ')}`);
  // 표에서 어느 하나를 빼면 떨어진다.
  for (const k of kinds) {
    const { [k!]: _, ...less } = INBOX_OWNERS;
    assert.ok(missingKinds(calls, less).length > 0, `${k}를 표에서 빼도 시험이 떨어지지 않음`);
  }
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

    // default로 지우는 것도 종류를 검사한다 — 잘못 친 종류는 거절하고 아무것도 바꾸지 않는다.
    for (const spec of ['typo_kind=default', 'morning_brief=default', 'merge_approval=user,typo_kind=default']) {
      r = cli(w, ['settings', '--inbox-owner', spec]);
      assert.notEqual(r.status, 0, spec);
      assert.match(r.stderr, /둘 수 없는 종류/, spec);
      assert.equal(getSettings(w.db).inbox_owner.merge_approval, undefined, spec);
    }

    r = cli(w, ['settings', '--max-parallel', '4'], AGENT_SHELL);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(getSettings(w.db).max_parallel, 4);
  } finally {
    w.cleanup();
  }
});
