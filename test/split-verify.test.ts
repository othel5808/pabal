// 나누기(project.split=auto) 작업의 커밋이 이 작업의 지시서(docs/tasks/split/<작업 id>-*.md)뿐이면 검증 단계는 검증 명령을 돌리지 않고
// 건너뛴 사실을 증거(note) · 이벤트(verify.skipped)로 남긴다. 섞임 · 바로 함 · 보호 경로 · 사람이 건 --then-briefs는 지금처럼 검증한다.
// (test/split.test.ts의 도우미를 옮겨 왔다. 그 파일은 이미 파일 제한 시간 60초에 가까워 따로 둔다.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { world, type World } from './helpers.ts';
import { createTask, getTask, taskDetail, listInbox, resolveInbox } from '../src/core/tasks.ts';
import { updateProject, addProfile } from '../src/core/config.ts';
import { listEvents } from '../src/core/events.ts';
import type { Row } from '../src/core/db.ts';
import { splitOutcome } from '../src/core/order.ts';

function fk(script: Row): string {
  return `<fake>${JSON.stringify(script).replace(/<\//g, '<\\/')}</fake>`;
}
function setScript(w: World, taskId: string, script: Row): void {
  w.db.run('UPDATE tasks SET body = ? WHERE id = ?', `큰 요청 ${fk(script)}`, taskId);
}
const reviewRuns = (w: World, taskId: string) => w.db.all("SELECT * FROM runs WHERE task_id = ? AND stage = 'review' ORDER BY rowid", taskId);
function reviewPromptOf(w: World, taskId: string, n = 1): string {
  return readFileSync(`${reviewRuns(w, taskId)[n - 1]!.log_path}.prompt.txt`, 'utf8');
}
const evData = (e: Row) => (typeof e.data === 'string' ? JSON.parse(e.data) : e.data);
function splitWorld(input: Parameters<typeof world>[0] = { verify: ['true'] }): { w: World; reviewer: Row } {
  const w = world(input);
  const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
  updateProject(w.db, 'demo', { split: 'auto', reviewer_profile: reviewer.id }, 'test');
  return { w, reviewer };
}
const NAMES = ['greet', 'count', 'echo', 'stamp'];
const briefPaths = (id: string) => NAMES.map((n, i) => `docs/tasks/split/${id}-0${i + 1}-${n}.md`);
function fourBriefs(id: string, extra = ''): Record<string, string> {
  const out: Record<string, string> = {};
  briefPaths(id).forEach((p, i) => { out[p] = `# 단계 ${NAMES[i]}${extra}\n${fk({ work: [{ write: { [`${NAMES[i]}/hello.txt`]: NAMES[i]! } }] })}\n`; });
  return out;
}

// ───────────── 지시서만 바뀐 커밋에는 검증 명령을 돌리지 않는다 (t_q2hw9f8z) ─────────────

// 지시서만 바뀐 커밋에서는 실패하고, 다른 파일이 바뀐 커밋(이어 올린 작업)에서는 통과하는 검증 명령.
// 고치기 전에는 나누기 작업이 이 명령에 걸려 반영되지 않는다.
const FAILS_ON_BRIEFS = "git diff --name-only HEAD~1 HEAD | grep -qv '^docs/tasks/split/'";
const SKIP_COMMAND = '(검증 건너뜀 — 나누기 지시서만 바뀜)';
const VERIFY_SECTION = '## 시스템이 수집한 검증 결과';
const verifyEvidence = (w: World, taskId: string) => w.db.all("SELECT * FROM evidence WHERE task_id = ? AND kind = 'verify'", taskId);
const skipEvidence = (w: World, taskId: string) => w.db.all("SELECT * FROM evidence WHERE task_id = ? AND kind = 'note' AND command = ? ORDER BY rowid", taskId, SKIP_COMMAND);
const eventsOf = (w: World, taskId: string, type: string) => listEvents(w.db, { task_id: taskId }).filter((e) => e.type === type);

test('split auto: 지시서만 바뀐 커밋에는 검증 명령을 돌리지 않고, 건너뛴 사실을 note 증거 · verify.skipped 이벤트로 남긴 뒤 리뷰 · 반영 · 이어 올리기를 그대로 한다', async () => {
  const { w } = splitWorld({ verify: [FAILS_ON_BRIEFS] });
  try {
    const t = createTask(w.db, { project: 'demo', title: '네 가지' }, 'test').task;
    setScript(w, t.id, { work: [{ write: fourBriefs(t.id) }], review: [{ verdict: 'pass' }] });
    await w.engine.drain();
    const done = getTask(w.db, t.id);
    assert.equal(done.status, 'done', '검증 명령에 걸리지 않고 반영된다');
    assert.equal(verifyEvidence(w, t.id).length, 0, '검증 명령이 돌지 않았다');
    assert.equal(eventsOf(w, t.id, 'verify.result').length, 0);
    const notes = skipEvidence(w, t.id);
    assert.equal(notes.length, 1);
    assert.equal(notes[0]!.passed, 1);
    assert.equal(notes[0]!.revision, done.head_sha);
    assert.ok(briefPaths(t.id).every((p) => notes[0]!.note.includes(p)), '증거 메모에 지시서 목록');
    assert.equal(w.db.all("SELECT * FROM evidence WHERE task_id = ? AND command = '(검증 명령 없음)'", t.id).length, 0, '겹치지 않는다');
    const sk = eventsOf(w, t.id, 'verify.skipped');
    assert.equal(sk.length, 1);
    assert.equal(evData(sk[0]!).reason, 'split_briefs');
    assert.deepEqual([...evData(sk[0]!).files].sort(), briefPaths(t.id));
    assert.deepEqual(evData(sk[0]!).commands, [FAILS_ON_BRIEFS]);
    assert.equal(evData(sk[0]!).revision, done.head_sha);
    assert.ok(!reviewPromptOf(w, t.id, 1).includes(VERIFY_SECTION), '리뷰 지시문에 검증 결과 절이 없다');
    assert.ok(eventsOf(w, t.id, 'task.split').length === 1);
    const d = taskDetail(w.db, t.id);
    assert.equal(d.chain.length, 4);
    assert.ok(d.chain.every((x: Row) => x.status === 'done'));
    for (const c of d.chain) {
      assert.ok(verifyEvidence(w, c.id).length > 0, '이어 올린 작업(구현)은 검증 명령을 돈다');
      assert.equal(eventsOf(w, c.id, 'verify.skipped').length, 0);
    }
  } finally {
    w.cleanup();
  }
});

test('split auto: 재작업 회차도 지시서만 고쳤으면 두 회차 모두 검증 명령을 돌리지 않는다', async () => {
  const { w } = splitWorld({ verify: [FAILS_ON_BRIEFS] });
  try {
    const t = createTask(w.db, { project: 'demo', title: '네 가지' }, 'test').task;
    setScript(w, t.id, {
      work: [{ write: fourBriefs(t.id) }, { write: fourBriefs(t.id, ' (테스트 더함)') }],
      review: [{ verdict: 'block', blocking: ['02 지시서에 테스트가 없다'] }, { verdict: 'pass' }],
    });
    await w.engine.drain();
    assert.equal(getTask(w.db, t.id).status, 'done');
    assert.equal(verifyEvidence(w, t.id).length, 0);
    assert.equal(eventsOf(w, t.id, 'verify.result').length, 0);
    assert.equal(eventsOf(w, t.id, 'verify.skipped').length, 2);
    const notes = skipEvidence(w, t.id);
    assert.equal(notes.length, 2);
    assert.notEqual(notes[0]!.revision, notes[1]!.revision, '회차마다 그 커밋에');
    assert.equal(taskDetail(w.db, t.id).chain.length, 4);
  } finally {
    w.cleanup();
  }
});

test('split auto: 지시서와 다른 파일이 섞인 커밋 · 바로 구현한 커밋은 지금처럼 검증 명령을 돈다', async () => {
  for (const mode of ['mixed', 'direct'] as const) {
    const { w } = splitWorld();
    try {
      const t = createTask(w.db, { project: 'demo', title: '요청' }, 'test').task;
      const files = mode === 'mixed' ? { ...fourBriefs(t.id), 'src/x.ts': 'export {}\n' } : { 'src/x.ts': 'export {}\n' };
      setScript(w, t.id, { work: [{ write: files }], review: [{ verdict: 'pass' }] });
      await w.engine.drain();
      assert.equal(getTask(w.db, t.id).status, 'done', mode);
      assert.ok(verifyEvidence(w, t.id).length > 0, mode);
      assert.ok(eventsOf(w, t.id, 'verify.result').length > 0, mode);
      assert.equal(eventsOf(w, t.id, 'verify.skipped').length, 0, mode);
      assert.equal(skipEvidence(w, t.id).length, 0, mode);
    } finally {
      w.cleanup();
    }
  }
});

test('split auto: 지시서가 보호 경로에 걸리면 먼저 확인함으로 묻고, 승인한 뒤에야 검증 명령을 건너뛴다', async () => {
  const { w } = splitWorld({ protected: ['docs/**'], verify: [FAILS_ON_BRIEFS] });
  try {
    const t = createTask(w.db, { project: 'demo', title: '네 가지' }, 'test').task;
    setScript(w, t.id, { work: [{ write: fourBriefs(t.id) }], review: [{ verdict: 'pass' }] });
    await w.engine.drain();
    assert.equal(getTask(w.db, t.id).status, 'needs_user');
    const [item] = listInbox(w.db);
    assert.equal(item.kind, 'protected_paths');
    assert.equal(eventsOf(w, t.id, 'verify.skipped').length, 0, '확인 전에는 건너뛰기로 지나가지 않는다');
    assert.equal(skipEvidence(w, t.id).length, 0);
    resolveInbox(w.db, item.id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, t.id).status, 'done');
    assert.equal(verifyEvidence(w, t.id).length, 0);
    assert.equal(eventsOf(w, t.id, 'verify.skipped').length, 1);
    assert.equal(taskDetail(w.db, t.id).chain.length, 4);
  } finally {
    w.cleanup();
  }
});

test('사람이 건 --then-briefs 작업은 이 작업 id의 docs/tasks/split/<id>-*.md만 바꿔도 검증 명령을 돈다(자동 나누기만 건너뛴다)', async () => {
  const { w } = splitWorld();
  try {
    const t = createTask(w.db, { project: 'demo', title: '계획', then_briefs: 'docs/tasks/split/*.md' }, 'test').task;
    assert.ok(t.then_briefs && !t.then_briefs.auto, '사람이 건 것이라 auto가 없다');
    const path = `docs/tasks/split/${t.id}-01-a.md`;
    setScript(w, t.id, { work: [{ write: { [path]: `# 계획 a\n${fk({ work: [{ write: { 'a.txt': 'a' } }] })}\n` } }], review: [{ verdict: 'pass' }] });
    await w.engine.drain();
    const done = getTask(w.db, t.id);
    assert.equal(done.status, 'done');
    // 바뀐 파일이 splitOutcome으로는 'split'이다 — 건너뛰지 않는 까닭은 auto가 없어서뿐이다.
    assert.equal(splitOutcome(t.id, [path]), 'split');
    const changed = w.db.all("SELECT * FROM evidence WHERE task_id = ? AND kind = 'verify'", t.id);
    assert.ok(changed.length > 0, '검증 명령이 돌았다');
    assert.ok(changed.every((e: Row) => e.revision === done.head_sha));
    assert.ok(eventsOf(w, t.id, 'verify.result').length > 0);
    assert.equal(eventsOf(w, t.id, 'verify.skipped').length, 0);
    assert.equal(skipEvidence(w, t.id).length, 0);
  } finally {
    w.cleanup();
  }
});
