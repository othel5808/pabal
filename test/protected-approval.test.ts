// 보호 경로 승인은 보호 파일마다 그때의 내용(git blob)으로 기억한다.
// 커밋 id만 바뀐 경우(다시 올리기 · 다른 파일만 고친 재작업)에는 다시 묻지 않고, 승인한 파일이 다시 바뀌었거나 새 보호 파일이 더해졌을 때만 그 파일을 묻는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { world, fake, gitIn } from './helpers.ts';
import { createTask, getTask, taskDetail, listInbox, resolveInbox } from '../src/core/tasks.ts';
import { addProfile, updateProject } from '../src/core/config.ts';
import { listEvents } from '../src/core/events.ts';
import { protectedPending } from '../src/engine/git.ts';

type W = ReturnType<typeof world>;
const protectedAsks = (w: W, id: string) => w.db.all("SELECT * FROM inbox WHERE task_id = ? AND kind = 'protected_paths' ORDER BY created_at, rowid", id);
const okEvents = (w: W, id: string) => listEvents(w.db, { task_id: id, limit: 500 }).filter((e: any) => e.type === 'verify.protected_ok');
const openAsk = (w: W, id: string) => listInbox(w.db).find((i: any) => i.task_id === id && i.kind === 'protected_paths');
// 기준 브랜치에 보호 경로가 아닌 파일 하나를 더하는 커밋을 넣는다.
const baseMoves = (w: W, file = 'base-only.txt') => {
  writeFileSync(join(w.repo, file), 'base\n');
  gitIn(w.repo, 'add', file);
  gitIn(w.repo, 'commit', '-q', '-m', 'base moves');
};
const withReviewer = (w: W) => {
  const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
  updateProject(w.db, 'demo', { reviewer_profile: reviewer.id }, 'test');
};

test('승인한 뒤 기준이 앞서 가 다시 올려도(커밋 id만 바뀜) 다시 묻지 않는다', async () => {
  const w = world({ protected: ['test/**'], verify: ['true'] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'test/x.js': 'skip()', 'a.txt': '1' } }] }) }, 'test');
    await w.engine.drain();
    const item = openAsk(w, task.id);
    assert.ok(item, '처음에는 묻는다');
    const firstHead = getTask(w.db, task.id).head_sha;
    assert.deepEqual(getTask(w.db, task.id).flags.protected_pending, { 'test/x.js': gitIn(w.repo, 'rev-parse', `${firstHead}:test/x.js`) }, '물을 때 묻는 파일의 내용을 적어 둔다');
    baseMoves(w);
    resolveInbox(w.db, item!.id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    const d = taskDetail(w.db, task.id);
    assert.equal(d.status, 'done');
    assert.equal(d.evidence.filter((e: any) => e.kind === 'rebase' && e.passed).length, 1, '검증 단계가 다시 올렸다');
    assert.notEqual(d.head_sha, firstHead, '커밋 id가 바뀌었다');
    assert.equal(protectedAsks(w, task.id).length, 1, '두 번째 확인 요청은 서지 않는다');
    const t = getTask(w.db, task.id);
    assert.deepEqual(t.flags.protected_ok, { 'test/x.js': gitIn(w.repo, 'rev-parse', `${firstHead}:test/x.js`) });
    assert.equal(t.flags.protected_pending, null);
    const ev = okEvents(w, task.id);
    assert.equal(ev.length, 1);
    assert.deepEqual(ev[0].data.files, ['test/x.js']);
  } finally {
    w.cleanup();
  }
});

test('리뷰 뒤 다른 파일만 고친 재작업은 다시 묻지 않는다', async () => {
  const w = world({ protected: ['test/**'], verify: ['true'] });
  try {
    withReviewer(w);
    const { task } = createTask(w.db, {
      project: 'demo', title: 't',
      body: fake({ work: [{ write: { 'test/x.js': 'skip()', 'a.txt': '1' } }, { write: { 'a.txt': '2' } }], review: [{ verdict: 'block', blocking: ['a.txt를 2로'] }, { verdict: 'pass' }] }),
    }, 'test');
    await w.engine.drain();
    resolveInbox(w.db, openAsk(w, task.id)!.id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    const d = taskDetail(w.db, task.id);
    assert.equal(d.status, 'done');
    assert.equal(d.runs.filter((r: any) => r.stage === 'review').length, 2, '리뷰 2회차로 갔다');
    assert.equal(protectedAsks(w, task.id).length, 1, '재작업 뒤 다시 묻지 않는다');
    assert.equal(okEvents(w, task.id).length, 1, '묻지 않고 지나간 것이 이벤트로 남는다');
    assert.match(okEvents(w, task.id)[0].message, /승인한 내용과 같음/);
  } finally {
    w.cleanup();
  }
});

test('승인 뒤 보호 파일을 다시 바꾸면 다시 묻는다', async () => {
  const w = world({ protected: ['test/**'], verify: ['true'] });
  try {
    withReviewer(w);
    const { task } = createTask(w.db, {
      project: 'demo', title: 't',
      body: fake({ work: [{ write: { 'test/x.js': 'skip()', 'a.txt': '1' } }, { write: { 'test/x.js': 'skip(); skip()' } }], review: [{ verdict: 'block', blocking: ['더'] }, { verdict: 'pass' }] }),
    }, 'test');
    await w.engine.drain();
    resolveInbox(w.db, openAsk(w, task.id)!.id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).status, 'needs_user');
    const again = openAsk(w, task.id);
    assert.ok(again, '다시 묻는다');
    assert.match(again!.body, /- test\/x\.js/);
    assert.doesNotMatch(again!.body, /이미 승인한 내용과 같은/);
    assert.equal(okEvents(w, task.id).length, 0);
  } finally {
    w.cleanup();
  }
});

test('새로 보호 파일이 된 것만 묻고, 이미 승인한 파일은 따로 적는다', async () => {
  const w = world({ protected: ['test/**'], verify: ['true'] });
  try {
    withReviewer(w);
    const { task } = createTask(w.db, {
      project: 'demo', title: 't',
      body: fake({ work: [{ write: { 'test/x.js': 'skip()', 'a.txt': '1' } }, { write: { 'test/y.js': 'new()' } }], review: [{ verdict: 'block', blocking: ['더'] }, { verdict: 'pass' }] }),
    }, 'test');
    await w.engine.drain();
    resolveInbox(w.db, openAsk(w, task.id)!.id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    const again = openAsk(w, task.id);
    assert.ok(again, '새 보호 파일 때문에 묻는다');
    assert.equal(again!.title, '보호 경로 1개를 바꿈');
    assert.match(again!.body, /^- test\/y\.js$/m);
    assert.doesNotMatch(again!.body, /^- test\/x\.js$/m, '이미 승인한 파일은 묻는 목록에 없다');
    assert.match(again!.body, /이미 승인한 내용과 같은 보호 파일: test\/x\.js/);
    resolveInbox(w.db, again!.id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).status, 'done');
    assert.deepEqual(Object.keys(getTask(w.db, task.id).flags.protected_ok).sort(), ['test/x.js', 'test/y.js'], '두 번의 승인이 합쳐진다');
  } finally {
    w.cleanup();
  }
});

test('프로젝트 설정으로 새로 보호 파일이 되면(공통 지시문) 그 파일만 묻는다', async () => {
  const w = world({ protected: ['test/**'], verify: ['true'] }, { 'README.md': 'hi\n', 'common.md': 'old\n' });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'test/x.js': 'skip()', 'common.md': 'new\n' } }] }) }, 'test');
    await w.engine.drain();
    const first = openAsk(w, task.id)!;
    assert.doesNotMatch(first.body, /^- common\.md/m, "아직 보호 파일이 아니다");
    updateProject(w.db, 'demo', { common_brief: 'common.md' }, 'test');
    baseMoves(w);
    resolveInbox(w.db, first.id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    const again = openAsk(w, task.id);
    assert.ok(again);
    assert.match(again!.body, /^- common\.md \(공통 지시문\)$/m);
    assert.doesNotMatch(again!.body, /^- test\/x\.js$/m);
    assert.match(again!.body, /이미 승인한 내용과 같은 보호 파일: test\/x\.js/);
  } finally {
    w.cleanup();
  }
});

test('보호 파일을 지운 것을 승인하면 다시 올려도 묻지 않고, 다시 만들면 묻는다', async () => {
  const w = world({ protected: ['*.test.js'], verify: ['true'] }, { 'README.md': 'hi\n', 'x.test.js': 'test()\n' });
  try {
    withReviewer(w);
    const { task } = createTask(w.db, {
      project: 'demo', title: 't',
      body: fake({ work: [{ delete: ['x.test.js'], write: { 'a.txt': '1' } }, { write: { 'x.test.js': 'skip()\n' } }], review: [{ verdict: 'block', blocking: ['더'] }, { verdict: 'pass' }] }),
    }, 'test');
    await w.engine.drain();
    const first = openAsk(w, task.id)!;
    assert.match(first.body, /- x\.test\.js/);
    assert.deepEqual(getTask(w.db, task.id).flags.protected_pending, { 'x.test.js': null }, '지운 파일은 null로 적는다');
    // 리뷰 1회차(block) 전에 기준이 앞서 간다 → 검증이 다시 올린다. 지운 상태는 그대로라 묻지 않는다.
    baseMoves(w);
    resolveInbox(w.db, first.id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    // 재작업이 지운 파일을 다시 만든다 → 묻는다.
    const again = openAsk(w, task.id);
    assert.ok(again, '다시 만들면 묻는다');
    assert.match(again!.body, /^- x\.test\.js$/m);
    assert.equal(protectedAsks(w, task.id).length, 2);
    assert.equal(okEvents(w, task.id).length, 1, '다시 올린 첫 검증은 묻지 않고 지나갔다');
  } finally {
    w.cleanup();
  }
});

test('다른 작업의 승인은 섞이지 않는다 — 같은 파일을 같은 내용으로 바꿔도 따로 묻는다', async () => {
  const w = world({ protected: ['test/**'], verify: ['true'], merge_policy: 'approval' });
  try {
    const a = createTask(w.db, { project: 'demo', title: 'a', body: fake({ work: [{ write: { 'test/x.js': 'X' } }] }) }, 'test').task;
    await w.engine.drain();
    resolveInbox(w.db, openAsk(w, a.id)!.id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(listInbox(w.db).find((i: any) => i.task_id === a.id)?.kind, 'merge_approval', 'A는 반영 승인을 기다린다');
    const b = createTask(w.db, { project: 'demo', title: 'b', body: fake({ work: [{ write: { 'test/x.js': 'X' } }] }) }, 'test').task;
    await w.engine.drain();
    assert.ok(openAsk(w, b.id), 'B는 따로 묻는다');
    assert.equal(okEvents(w, b.id).length, 0);
  } finally {
    w.cleanup();
  }
});

test('이 고침 전의 승인(protected_ok_sha만 있음)으로 같은 커밋이 돌아오면 묻지 않는다', async () => {
  const w = world({ protected: ['test/**'], verify: ['true'] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'test/x.js': 'skip()' } }] }) }, 'test');
    await w.engine.drain();
    resolveInbox(w.db, openAsk(w, task.id)!.id, 'approve', undefined, 'user:test');
    // 예전 승인 모양으로 되돌린다.
    const t = getTask(w.db, task.id);
    w.db.run('UPDATE tasks SET flags = ? WHERE id = ?', JSON.stringify({ protected_ok_sha: t.head_sha }), task.id);
    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).status, 'done');
    assert.equal(protectedAsks(w, task.id).length, 1);
  } finally {
    w.cleanup();
  }
});

test('보호 파일 A를 묻는 동안 같은 커밋의 B가 새로 보호 파일이 되면, A를 승인해도 B를 묻는다', async () => {
  const w = world({ protected: ['test/**'], verify: ['true'] }, { 'README.md': 'hi\n', 'common.md': 'old\n' });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'test/x.js': 'skip()', 'common.md': 'new\n' } }] }) }, 'test');
    await w.engine.drain();
    const first = openAsk(w, task.id)!;
    const head = getTask(w.db, task.id).head_sha;
    updateProject(w.db, 'demo', { common_brief: 'common.md' }, 'test');
    resolveInbox(w.db, first.id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).head_sha, head, '커밋은 그대로다(protected_ok_sha === head)');
    const again = openAsk(w, task.id);
    assert.ok(again, '새로 보호 파일이 된 B를 묻는다');
    assert.match(again!.body, /^- common\.md \(공통 지시문\)$/m);
    assert.doesNotMatch(again!.body, /^- test\/x\.js$/m);
  } finally {
    w.cleanup();
  }
});

test('blob을 읽지 못한 파일의 승인은 그 커밋에만 맞고, 뒤에 그 파일을 지우면 다시 묻는다', () => {
  // 처음: 읽지 못함(키 없음) → 묻는다. 적어 두는 값은 지움(null)과 다르다.
  const first = protectedPending(['p'], {}, {}, 'h1');
  assert.deepEqual(first.same, []);
  assert.deepEqual(Object.keys(first.pending), ['p']);
  assert.notEqual(first.pending.p, null, '읽지 못함을 지움(null)으로 적지 않는다');
  const ok = { ...first.pending };
  // 승인 뒤 같은 커밋에서 여전히 읽지 못하면 묻지 않는다.
  assert.deepEqual(protectedPending(['p'], {}, ok, 'h1').pending, {});
  // 뒤에 그 파일을 지우면(null) 다시 묻는다.
  assert.deepEqual(protectedPending(['p'], { p: null }, ok, 'h2').pending, { p: null });
  // 다른 커밋에서 여전히 읽지 못해도 묻는다.
  assert.deepEqual(Object.keys(protectedPending(['p'], {}, ok, 'h2').pending), ['p']);
  // 지움을 승인한 뒤 다시 지운 상태면 묻지 않는다.
  assert.deepEqual(protectedPending(['p'], { p: null }, { p: null }, 'h3').pending, {});
  assert.deepEqual(protectedPending(['p', 'q'], { p: 'b1', q: 'b2' }, { p: 'b1' }, 'h3'), { pending: { q: 'b2' }, same: ['p'] });
});

test('보호 파일 이름이 __proto__여도 처음 변경과 승인 뒤 변경을 묻는다', async () => {
  const w = world({ protected: ['__proto__'], verify: ['true'] });
  try {
    withReviewer(w);
    // 계산된 키로 써야 객체의 원형이 아니라 이름이 __proto__인 파일이 된다.
    const { task } = createTask(w.db, {
      project: 'demo', title: 't',
      body: fake({ work: [{ write: { ['__proto__']: 'one\n', 'a.txt': '1' } }, { write: { 'a.txt': '2' } }, { write: { ['__proto__']: 'two\n' } }], review: [{ verdict: 'block', blocking: ['더'] }, { verdict: 'block', blocking: ['더'] }, { verdict: 'pass' }] }),
    }, 'test');
    await w.engine.drain();
    const first = openAsk(w, task.id);
    assert.ok(first, '처음 변경을 묻는다');
    assert.match(first!.body, /^- __proto__$/m);
    const head1 = getTask(w.db, task.id).head_sha;
    const pend = getTask(w.db, task.id).flags.protected_pending;
    assert.ok(Object.hasOwn(pend, '__proto__'), '물을 때 __proto__ 파일의 내용을 제 키로 적어 둔다');
    assert.equal(pend['__proto__'], gitIn(w.repo, 'rev-parse', `${head1}:__proto__`));
    resolveInbox(w.db, first!.id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    const ok = getTask(w.db, task.id).flags.protected_ok;
    assert.ok(Object.hasOwn(ok, '__proto__'), '승인한 내용을 제 키로 기억한다');
    // 2회차는 a.txt만 고쳤다 → 묻지 않고 지나간다. 3회차는 __proto__를 다시 바꿨다 → 다시 묻는다.
    assert.equal(okEvents(w, task.id).length, 1, '다른 파일만 고친 재작업은 묻지 않았다');
    const again = openAsk(w, task.id);
    assert.ok(again, '승인 뒤 다시 바꾸면 묻는다');
    assert.match(again!.body, /^- __proto__$/m);
    assert.equal(protectedAsks(w, task.id).length, 2);
  } finally {
    w.cleanup();
  }
});

test('protectedPending은 __proto__ 경로를 원형과 상관없이 다룬다', () => {
  const blobs = JSON.parse('{"__proto__":"b1"}');
  const r1 = protectedPending(['__proto__'], blobs, {}, 'h1');
  assert.deepEqual(r1.same, []);
  assert.ok(Object.hasOwn(r1.pending, '__proto__'));
  assert.equal(r1.pending['__proto__'], 'b1');
  // 승인 기록은 JSON으로 저장 · 읽힌다.
  const ok = JSON.parse(JSON.stringify({ ...r1.pending }));
  assert.deepEqual(protectedPending(['__proto__'], blobs, ok, 'h2').same, ['__proto__']);
  const r2 = protectedPending(['__proto__'], JSON.parse('{"__proto__":"b2"}'), ok, 'h2');
  assert.equal(r2.pending['__proto__'], 'b2');
  // 읽지 못함(키 없음)도 원형의 __proto__로 착각하지 않는다.
  assert.ok(Object.hasOwn(protectedPending(['__proto__'], {}, {}, 'h3').pending, '__proto__'));
});
