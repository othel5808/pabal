// 작업 순서와 묶음: 앞 작업 기다리기(--after), 저장소 파일을 본문으로(--brief), 계획이 만든 지시문 이어 올리기(--then-briefs), 프로젝트 공통 지시문(common_brief).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createApp } from '../src/server/server.ts';
import { world, gitIn, type World } from './helpers.ts';
import { assertAsk } from './ask-assert.ts';
import { createTask, getTask, taskDetail, listInbox, resolveInbox, cancelTask, listTasks } from '../src/core/tasks.ts';
import { setTaskAfter, orderState, parseAfter } from '../src/core/order.ts';
import { updateProject, getProject } from '../src/core/config.ts';
import { listEvents } from '../src/core/events.ts';
import { Engine } from '../src/engine/engine.ts';
import type { Row } from '../src/core/db.ts';

/** fake 대본. 대본 안의 글에 "</fake>"가 들어가도(지시문 파일을 쓰는 계획 작업) 바깥 대본이 끊기지 않게 "</"를 JSON 이스케이프한다. */
function fk(script: Row): string {
  return `<fake>${JSON.stringify(script).replace(/<\//g, '<\\/')}</fake>`;
}

function commit(w: World, files: Record<string, string>, msg = 'base'): void {
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(w.repo, p)), { recursive: true });
    writeFileSync(join(w.repo, p), c);
  }
  gitIn(w.repo, 'add', '-A');
  gitIn(w.repo, 'commit', '-q', '-m', msg);
}

function promptOf(w: World, taskId: string, n = 1): string {
  const runs = w.db.all("SELECT * FROM runs WHERE task_id = ? AND stage = 'work' ORDER BY rowid", taskId);
  return readFileSync(`${runs[n - 1]!.log_path}.prompt.txt`, 'utf8');
}

const workRuns = (w: World, taskId: string) => w.db.all("SELECT * FROM runs WHERE task_id = ? AND stage = 'work' ORDER BY rowid", taskId);
const firstRunOrder = (w: World) => w.db.all("SELECT task_id, min(rowid) AS r FROM runs WHERE stage = 'work' GROUP BY task_id ORDER BY r").map((x) => x.task_id);

// ───────────────────────── 앞 작업 기다리기 ─────────────────────────

test('--after: 앞 작업이 반영되기 전에는 잡히지 않고(결정 대기 중으로 보임), 반영되면 시작한다', async () => {
  const w = world({ verify: ['true'], merge_policy: 'approval' });
  try {
    const a = createTask(w.db, { project: 'demo', title: 'A', body: fk({ work: [{ write: { 'a.txt': '1' } }] }) }, 'test').task;
    const b = createTask(w.db, { project: 'demo', title: 'B', body: fk({ work: [{ write: { 'b.txt': '1' } }] }), after: a.id }, 'test').task;
    await w.engine.drain();
    assert.equal(getTask(w.db, a.id).status, 'needs_user', 'A는 반영 승인 대기');
    assert.equal(getTask(w.db, b.id).status, 'queued');
    assert.equal(workRuns(w, b.id).length, 0, 'B는 잡히지 않았다');
    const st = orderState(w.db, b.id);
    assert.equal(st.blocked, true);
    assert.match(st.text!, /앞 작업 .*결정 대기 중/);
    const row = listTasks(w.db, { open: true }).find((t) => t.id === b.id)!;
    assert.match(row.order_text, /결정 대기 중/);
    assert.deepEqual(row.after.map((x: Row) => x.id), [a.id]);

    const [item] = listInbox(w.db);
    resolveInbox(w.db, item.id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, a.id).status, 'done');
    // B도 반영 승인 대기까지 갔다 — 시작은 A가 반영된 뒤.
    assert.equal(getTask(w.db, b.id).status, 'needs_user');
    assert.ok(workRuns(w, b.id)[0].started_at >= getTask(w.db, a.id).finished_at);
    assert.equal(orderState(w.db, b.id).blocked, false);
    const d = taskDetail(w.db, a.id);
    assert.deepEqual(d.before.map((x: Row) => x.id), [b.id], 'A의 상세에 뒤 작업');
  } finally {
    w.cleanup();
  }
});

test('--after: 앞 작업이 취소되면 저절로 시작하지도 취소하지도 않고 확인함에 묻는다 — 그래도 시작 / 이 작업도 취소', async () => {
  const w = world({ verify: ['true'], merge_policy: 'approval' });
  try {
    const a = createTask(w.db, { project: 'demo', title: 'A', body: fk({ work: [{ write: { 'a.txt': '1' } }] }) }, 'test').task;
    const b = createTask(w.db, { project: 'demo', title: 'B', body: fk({ work: [{ write: { 'b.txt': '1' } }] }), after: a.id }, 'test').task;
    const c = createTask(w.db, { project: 'demo', title: 'C', body: fk({ work: [{ write: { 'c.txt': '1' } }] }), after: [a.id] }, 'test').task;
    await w.engine.drain();
    cancelTask(w.db, a.id, '필요 없어짐', 'user:test');
    await w.engine.drain();
    for (const id of [b.id, c.id]) {
      assert.equal(getTask(w.db, id).status, 'needs_user');
      assert.equal(workRuns(w, id).length, 0);
    }
    const items = listInbox(w.db).filter((i) => i.kind === 'after_cancelled');
    assert.equal(items.length, 2);
    assert.deepEqual(items[0].options.map((o: Row) => o.id), ['start', 'cancel']);
    assert.match(items[0].body, new RegExp(a.id));
    resolveInbox(w.db, items.find((i) => i.task_id === b.id)!.id, 'start', undefined, 'user:test');
    resolveInbox(w.db, items.find((i) => i.task_id === c.id)!.id, 'cancel', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(workRuns(w, b.id).length, 1, '그래도 시작');
    assert.equal(getTask(w.db, c.id).status, 'cancelled');
    assert.equal(workRuns(w, c.id).length, 0);
  } finally {
    w.cleanup();
  }
});

test('--after: 엔진을 다시 시작해도 순서가 유지된다(순서는 DB에 있다)', async () => {
  const w = world({ verify: ['true'], merge_policy: 'approval' });
  try {
    const a = createTask(w.db, { project: 'demo', title: 'A', body: fk({ work: [{ write: { 'a.txt': '1' } }] }) }, 'test').task;
    const b = createTask(w.db, { project: 'demo', title: 'B', body: fk({ work: [{ write: { 'b.txt': '1' } }] }), after: a.id }, 'test').task;
    await w.engine.drain();
    await w.engine.stop();
    const e2 = new Engine(w.db, { tickMs: 10 });
    await e2.drain();
    assert.equal(workRuns(w, b.id).length, 0, '새 엔진도 B를 잡지 않는다');
    resolveInbox(w.db, listInbox(w.db)[0].id, 'approve', undefined, 'user:test');
    await e2.drain();
    assert.equal(getTask(w.db, a.id).status, 'done');
    assert.equal(workRuns(w, b.id).length, 1);
    await e2.stop();
  } finally {
    w.cleanup();
  }
});

test('--after: 자기 자신 · 돌고 도는 순서 · 없는 작업은 거절한다', () => {
  const w = world({ verify: ['true'] });
  try {
    const a = createTask(w.db, { project: 'demo', title: 'A' }, 'test').task;
    const b = createTask(w.db, { project: 'demo', title: 'B', after: a.id }, 'test').task;
    const c = createTask(w.db, { project: 'demo', title: 'C', after: `${b.id}+` }, 'test').task;
    assert.throws(() => setTaskAfter(w.db, a.id, a.id, 'test'), /자기 자신/);
    assert.throws(() => setTaskAfter(w.db, a.id, b.id, 'test'), /돌고 도는/);
    assert.throws(() => setTaskAfter(w.db, a.id, `${c.id}`, 'test'), /돌고 도는/);
    assert.throws(() => createTask(w.db, { project: 'demo', title: 'D', after: 't_nope' }, 'test'), /찾을 수 없습니다/);
    assert.deepEqual(parseAfter(`${a.id}, ${b.id}+`), [{ id: a.id, chain: false }, { id: b.id, chain: true }]);
    // 고칠 수 있는 것: 아직 시작하지 않은 작업의 앞 작업을 바꾸거나 지운다.
    setTaskAfter(w.db, c.id, a.id, 'test');
    assert.deepEqual(taskDetail(w.db, c.id).after.map((x: Row) => x.id), [a.id]);
    setTaskAfter(w.db, c.id, '', 'test');
    assert.equal(taskDetail(w.db, c.id).after.length, 0);
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── --brief ─────────────────────────

test('--brief: 시작할 때 기준 브랜치의 그 파일을 본문으로 쓴다(만들 때가 아니라). 제목을 주지 않으면 첫 "# " 줄', async () => {
  const w = world({ verify: ['true'], merge_policy: 'approval' });
  try {
    commit(w, { 'docs/tasks/b.md': `# 옛 제목\n옛 본문 ${fk({ work: [{ write: { 'old.txt': '1' } }] })}\n` });
    const a = createTask(w.db, { project: 'demo', title: 'A', body: fk({ work: [{ write: { 'a.txt': '1' } }] }) }, 'test').task;
    const b = createTask(w.db, { project: 'demo', brief: 'docs/tasks/b.md', after: a.id }, 'test').task;
    assert.equal(b.title, '옛 제목', '만들 때 파일이 있으면 그 제목을 미리 보인다');
    await w.engine.drain();
    // 앞 작업이 반영되기 전에 기준 브랜치의 지시문이 바뀌었다.
    commit(w, { 'docs/tasks/b.md': `# 새 제목\n새 본문 ${fk({ work: [{ write: { 'new.txt': '1' } }] })}\n` }, 'brief v2');
    resolveInbox(w.db, listInbox(w.db)[0].id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    const t = getTask(w.db, b.id);
    assert.equal(t.title, '새 제목');
    assert.match(t.body, /새 본문/);
    assert.match(promptOf(w, b.id), /# 작업 t_\w+: 새 제목\n\n# 새 제목\n새 본문/);
    assert.doesNotMatch(promptOf(w, b.id), /옛 본문/);
    assert.ok(listEvents(w.db, { task_id: b.id }).some((e) => e.type === 'task.brief' && /docs\/tasks\/b\.md@[0-9a-f]{7}/.test(e.message)));
  } finally {
    w.cleanup();
  }
});

test('--brief: 파일이 기준 브랜치에 없으면 시작하지 않고 확인함에 알린다. 파일을 넣고 "다시 읽기"면 시작한다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const b = createTask(w.db, { project: 'demo', brief: 'docs/tasks/none.md' }, 'test').task;
    assert.equal(b.title, 'docs/tasks/none.md');
    await w.engine.drain();
    assert.equal(getTask(w.db, b.id).status, 'needs_user');
    assert.equal(workRuns(w, b.id).length, 0);
    const [item] = listInbox(w.db);
    assert.equal(item.kind, 'brief_missing');
    assert.match(item.body, /docs\/tasks\/none\.md/);
    commit(w, { 'docs/tasks/none.md': `# 이제 있음\n${fk({ work: [{ write: { 'x.txt': '1' } }] })}\n` });
    resolveInbox(w.db, item.id, 'retry', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, b.id).status, 'done');
    assert.equal(getTask(w.db, b.id).title, '이제 있음');
    assert.throws(() => createTask(w.db, { project: 'demo', brief: '../x.md' }, 'test'), /저장소 밖/);
    assert.throws(() => createTask(w.db, { project: 'demo', brief: 'a.md', body: 'x' }, 'test'), /함께/);
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── --then-briefs ─────────────────────────

test('--then-briefs: 계획 작업이 지시문 셋을 만들고 반영 → 이름순으로 하나씩 이어 돌고, --after <id>+로 걸어 둔 작업이 마지막에 시작', async () => {
  const w = world({ verify: ['true'] });
  try {
    const brief = (name: string) => `# 단계 ${name}\n${fk({ work: [{ write: { [`out/${name}.txt`]: name } }] })}\n`;
    const plan = createTask(w.db, {
      project: 'demo', title: '계획', then_briefs: 'docs/plan/*.md',
      body: fk({ work: [{ write: { 'docs/plan/02-b.md': brief('b'), 'docs/plan/01-a.md': brief('a'), 'docs/plan/03-c.md': brief('c'), 'docs/plan/notes.txt': 'x' } }] }),
    }, 'test').task;
    const last = createTask(w.db, { project: 'demo', title: '마무리', body: fk({ work: [{ write: { 'z.txt': '1' } }] }), after: `${plan.id}+` }, 'test').task;
    await w.engine.drain();
    const d = taskDetail(w.db, plan.id);
    assert.equal(d.chain.length, 3);
    assert.deepEqual(d.chain.map((x: Row) => x.title), ['단계 a', '단계 b', '단계 c']);
    assert.ok(d.chain.every((x: Row) => x.status === 'done'));
    assert.deepEqual(firstRunOrder(w), [plan.id, ...d.chain.map((x: Row) => x.id), last.id], '계획 → a → b → c → 마무리');
    assert.equal(getTask(w.db, last.id).status, 'done');
    // 둘째는 첫째 뒤에.
    assert.deepEqual(taskDetail(w.db, d.chain[1].id).after.map((x: Row) => x.id), [d.chain[0].id]);
    const ev = listEvents(w.db, { task_id: plan.id }).find((e) => e.type === 'task.chain_spawned');
    assert.ok(ev, '이어 올린 작업 목록이 이벤트로 남는다');
    const data = typeof ev!.data === 'string' ? JSON.parse(ev!.data) : ev!.data;
    assert.deepEqual(data.tasks, d.chain.map((x: Row) => x.id));
    assert.equal(d.chain_info.done, 3);
    assert.equal(d.chain_info.total, 3);
    // 이어 올린 작업은 또 이어 올리지 못한다(한 단계까지만).
    assert.throws(() => createTask(w.db, { project: 'demo', title: 'x', then_briefs: 'a/*.md', chain_parent: d.chain[0].id } as any, 'test'), /한 단계/);
  } finally {
    w.cleanup();
  }
});

test('--then-briefs: 맞는 파일이 없으면 확인함에 알리고, +로 기다리던 작업은 "넘어가기"를 고른 뒤에 시작한다. 글롭은 저장소 안 상대 경로만', async () => {
  const w = world({ verify: ['true'] });
  try {
    const plan = createTask(w.db, { project: 'demo', title: '계획', then_briefs: 'docs/plan/*.md', body: fk({ work: [{ write: { 'p.txt': '1' } }] }) }, 'test').task;
    const last = createTask(w.db, { project: 'demo', title: '마무리', body: fk({ work: [{ write: { 'z.txt': '1' } }] }), after: `${plan.id}+` }, 'test').task;
    await w.engine.drain();
    assert.equal(getTask(w.db, plan.id).status, 'done');
    assert.equal(workRuns(w, last.id).length, 0);
    const [item] = listInbox(w.db);
    assertAsk(item, 'chain_empty');
    assert.deepEqual(item.options.map((o: Row) => o.id), ['rescan', 'skip']);
    resolveInbox(w.db, item.id, 'skip', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, last.id).status, 'done');
    for (const bad of ['/abs/*.md', '../x/*.md']) assert.throws(() => createTask(w.db, { project: 'demo', title: `g${bad}`, then_briefs: bad }, 'test'), /상대 경로|저장소 밖/);
    assert.throws(() => createTask(w.db, { project: 'demo', title: 'm', then_briefs: 'a/*.md', then_max: 99 }, 'test'), /1~20/);
  } finally {
    w.cleanup();
  }
});

// ───── 사람이 건 --then-briefs도 --after <id>(+ 없이)면 이어 올린 작업까지 기다린다 (t_5q4dty04) ─────

const approveMerge = (w: World, taskId: string) => {
  const item = listInbox(w.db).find((i) => i.task_id === taskId && i.kind === 'merge_approval');
  assert.ok(item, `${taskId}의 반영 승인 요청`);
  resolveInbox(w.db, item!.id, 'approve', undefined, 'user:test');
};

test('--then-briefs: --after <id>(+ 없이)로 세운 작업도 이어 올린 작업이 모두 반영된 뒤에 시작한다', async () => {
  const w = world({ verify: ['true'], merge_policy: 'approval' });
  try {
    const brief = (name: string) => `# 단계 ${name}\n${fk({ work: [{ write: { [`out/${name}.txt`]: name } }] })}\n`;
    const m = createTask(w.db, { project: 'demo', title: '계획', then_briefs: 'docs/plan/*.md', body: fk({ work: [{ write: { 'docs/plan/01-a.md': brief('a'), 'docs/plan/02-b.md': brief('b') } }] }) }, 'test').task;
    const z = createTask(w.db, { project: 'demo', title: 'Z', body: fk({ work: [{ write: { 'z.txt': '1' } }] }), after: m.id }, 'test').task;
    await w.engine.drain();
    approveMerge(w, m.id);
    await w.engine.drain();
    const [c1, c2] = taskDetail(w.db, m.id).chain;
    assert.ok(c1 && c2, '이어 올린 작업 둘');
    assert.equal(getTask(w.db, c1.id).status, 'needs_user', '첫째 이어 올린 작업은 계획 반영 직후 시작한다');
    assert.equal(workRuns(w, z.id).length, 0, '계획 반영만으로 Z가 시작되면 안 된다');
    // 1/2 반영 · 둘째는 아직 대기열(잠깐 다른 앞 작업에 걸어 둔다).
    const hold = createTask(w.db, { project: 'demo', title: '잠깐 붙잡기', planned: true }, 'test').task;
    setTaskAfter(w.db, c2.id, `${c1.id},${hold.id}`, 'test');
    approveMerge(w, c1.id);
    await w.engine.drain();
    assert.equal(getTask(w.db, c2.id).status, 'queued');
    assert.equal(taskDetail(w.db, z.id).after[0].note, `앞 작업 ${m.id}의 묶음(1/2)을 기다림`);
    assert.equal(workRuns(w, z.id).length, 0);
    setTaskAfter(w.db, c2.id, c1.id, 'test');
    cancelTask(w.db, hold.id, '시험 끝', 'test');
    await w.engine.drain();
    approveMerge(w, c2.id);
    await w.engine.drain();
    assert.equal(getTask(w.db, c2.id).status, 'done');
    assert.equal(workRuns(w, z.id).length, 1);
    assert.ok(workRuns(w, z.id)[0].started_at >= getTask(w.db, c2.id).finished_at, '둘째 이어 올린 작업 반영 뒤에 시작');
    assert.equal(taskDetail(w.db, z.id).after[0].note, `앞 작업 ${m.id}과 묶음 2개 반영됨`);
  } finally {
    w.cleanup();
  }
});

test('--then-briefs: 맞는 파일이 없으면 + 없이 기다리던 작업도 "넘어가기"를 고른 뒤에 시작한다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const plan = createTask(w.db, { project: 'demo', title: '계획', then_briefs: 'docs/plan/*.md', body: fk({ work: [{ write: { 'p.txt': '1' } }] }) }, 'test').task;
    const last = createTask(w.db, { project: 'demo', title: '마무리', body: fk({ work: [{ write: { 'z.txt': '1' } }] }), after: plan.id }, 'test').task;
    await w.engine.drain();
    assert.equal(getTask(w.db, plan.id).status, 'done');
    assert.equal(workRuns(w, last.id).length, 0, '넘어가기 전에는 시작하지 않는다');
    assert.equal(taskDetail(w.db, last.id).after[0].note, `앞 작업 ${plan.id}: 이어 올릴 지시문이 없어 결정 대기 중`);
    const [item] = listInbox(w.db);
    assert.equal(item.kind, 'chain_empty');
    resolveInbox(w.db, item.id, 'skip', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(getTask(w.db, last.id).status, 'done');
    assert.equal(taskDetail(w.db, last.id).after[0].note, `앞 작업 ${plan.id}과 묶음 0개 반영됨`);
  } finally {
    w.cleanup();
  }
});

test('--then-briefs: 계획 뒤(+ 없이)에 세운 작업을 이어 올린 작업이 기다리게 하면 돌고 도는 순서로 거절', async () => {
  const w = world({ verify: ['true'], merge_policy: 'approval' });
  try {
    const brief = (name: string) => `# 단계 ${name}\n${fk({ work: [{ write: { [`out/${name}.txt`]: name } }] })}\n`;
    const m = createTask(w.db, { project: 'demo', title: '계획', then_briefs: 'docs/plan/*.md', body: fk({ work: [{ write: { 'docs/plan/01-a.md': brief('a'), 'docs/plan/02-b.md': brief('b') } }] }) }, 'test').task;
    const b = createTask(w.db, { project: 'demo', title: '뒤', body: fk({ work: [{ write: { 'b.txt': '1' } }] }), after: m.id }, 'test').task;
    await w.engine.drain();
    approveMerge(w, m.id);
    await w.engine.drain();
    const [c1, c2] = taskDetail(w.db, m.id).chain;
    assert.ok(c1 && c2);
    assert.equal(getTask(w.db, c2.id).status, 'queued', '둘째는 아직 시작하지 않았다(첫째의 반영 승인 대기)');
    assert.throws(() => setTaskAfter(w.db, c2.id, b.id, 'test'), /돌고 도는/);
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── 공통 지시문 ─────────────────────────

test('common_brief: 기준 브랜치의 공통 지시문이 본문 뒤 · 작업 규칙 앞에 붙고, --no-common이면 안 붙는다. 그 파일을 바꾸면 사람이 본다', async () => {
  const w = world({ verify: ['true'] });
  try {
    commit(w, { 'docs/tasks/_common.md': '## 이 환경의 규칙\n- 공통 규칙 하나\n' });
    updateProject(w.db, 'demo', { common_brief: 'docs/tasks/_common.md' }, 'test');
    assert.equal(getProject(w.db, w.project.id)!.common_brief, 'docs/tasks/_common.md');
    const t1 = createTask(w.db, { project: 'demo', title: 'T1', body: `본문 하나 ${fk({ work: [{ write: { 'a.txt': '1' } }] })}` }, 'test').task;
    const t2 = createTask(w.db, { project: 'demo', title: 'T2', body: `본문 둘 ${fk({ work: [{ write: { 'b.txt': '1' } }] })}`, no_common: true }, 'test').task;
    await w.engine.drain();
    const p1 = promptOf(w, t1.id);
    const iBody = p1.indexOf('본문 하나');
    const iCommon = p1.indexOf('공통 규칙 하나');
    const iRules = p1.indexOf('## 작업 규칙');
    assert.ok(iBody >= 0 && iBody < iCommon && iCommon < iRules, '본문 → 공통 지시 → 작업 규칙');
    assert.match(p1, /공통 지시문\(docs\/tasks\/_common\.md\)을 바꾸면 사용자 승인이 필요하다/);
    assert.doesNotMatch(promptOf(w, t2.id), /공통 규칙 하나/);
    assert.equal(getTask(w.db, t1.id).status, 'done');

    const t3 = createTask(w.db, { project: 'demo', title: 'T3', body: fk({ work: [{ write: { 'c.txt': '1', 'docs/tasks/_common.md': '바꿈' } }] }) }, 'test').task;
    await w.engine.drain();
    assert.equal(getTask(w.db, t3.id).status, 'needs_user');
    const item = listInbox(w.db).find((i) => i.task_id === t3.id)!;
    assert.equal(item.kind, 'protected_paths');
    assert.match(item.body, /공통 지시문/);
  } finally {
    w.cleanup();
  }
});

test('common_brief: 길이 상한을 넘으면 조용히 자르지 않고 지시문 · 이벤트로 알린다. 경로 검증은 rules_file과 같다', async () => {
  const w = world({ verify: ['true'] });
  try {
    commit(w, { 'docs/c.md': `${'가'.repeat(30_000)}\n끝줄표시\n` });
    updateProject(w.db, 'demo', { common_brief: 'docs/c.md' }, 'test');
    const t = createTask(w.db, { project: 'demo', title: 'T', body: fk({ work: [{ write: { 'a.txt': '1' } }] }) }, 'test').task;
    await w.engine.drain();
    const p = promptOf(w, t.id);
    assert.doesNotMatch(p, /끝줄표시/);
    assert.match(p, /공통 지시문이 길어 .*자만 실음/);
    assert.ok(listEvents(w.db, { task_id: t.id }).some((e) => e.type === 'common.truncated'));
    assert.throws(() => updateProject(w.db, 'demo', { common_brief: '/etc/x' }, 'test'), /상대 경로/);
    assert.equal(updateProject(w.db, 'demo', { common_brief: 'none' }, 'test').common_brief, null);
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── CLI · API ─────────────────────────

test('CLI: task add --after/--brief/--then-briefs, task list의 순서 칸, task show의 앞 · 뒤 작업, task after로 고치기', () => {
  const w = world({ verify: ['true'] });
  try {
    const cli = (...args: string[]) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', join(import.meta.dirname, '..', 'bin', 'iris.mjs'), ...args, '--home', w.db.home], { encoding: 'utf8' });
    let r = cli('task', 'add', '--project', 'demo', '계획', '--then-briefs', 'docs/plan/*.md', '--then-max', '3', '--json');
    assert.equal(r.status, 0, r.stderr);
    const plan = JSON.parse(r.stdout).task;
    assert.deepEqual(plan.then_briefs, { glob: 'docs/plan/*.md', project_id: null, model: null, max: 3 });
    r = cli('task', 'add', '--project', 'demo', '--brief', 'docs/x.md', '--after', `${plan.id}+`, '--no-common', '--json');
    assert.equal(r.status, 0, r.stderr);
    const b = JSON.parse(r.stdout).task;
    assert.equal(b.brief_path, 'docs/x.md');
    assert.equal(b.flags.no_common, true);
    r = cli('task', 'list');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /순서/);
    assert.match(r.stdout, new RegExp(`${plan.id}.*기다림`));
    r = cli('task', 'show', plan.id);
    assert.match(r.stdout, /뒤 작업/);
    assert.match(r.stdout, /이어 올림: docs\/plan\/\*\.md/);
    r = cli('task', 'show', b.id);
    assert.match(r.stdout, new RegExp(`앞 작업: ${plan.id}\\+`));
    r = cli('task', 'after', plan.id, b.id);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /돌고 도는/);
    r = cli('task', 'after', b.id, '--clear');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(taskDetail(w.db, b.id).after.length, 0);
  } finally {
    w.cleanup();
  }
});

test('API: POST /api/tasks에 after · brief · then_briefs · no_common, POST /api/tasks/:id/after, PATCH 프로젝트 common_brief', async () => {
  const w = world({ verify: ['true'] });
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  try {
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, json: (await res.json()) as any };
    };
    const a = (await call('POST', '/api/tasks', { project: 'demo', title: 'A', then_briefs: 'docs/p/*.md' })).json.task;
    const b = await call('POST', '/api/tasks', { project: 'demo', brief: 'docs/b.md', after: `${a.id}+`, no_common: true });
    assert.equal(b.status, 200);
    assert.equal(b.json.task.brief_path, 'docs/b.md');
    const loop = await call('POST', `/api/tasks/${a.id}/after`, { after: b.json.task.id });
    assert.equal(loop.status, 400);
    assert.match(loop.json.error.message, /돌고 도는/);
    const det = await call('GET', `/api/tasks/${b.json.task.id}`);
    assert.deepEqual(det.json.after.map((x: Row) => x.id), [a.id]);
    assert.equal(det.json.after[0].chain, true);
    assert.equal((await call('PATCH', '/api/projects/demo', { common_brief: 'docs/tasks/_common.md' })).json.common_brief, 'docs/tasks/_common.md');
    assert.equal((await call('PATCH', '/api/projects/demo', { common_brief: '../x' })).status, 400);
  } finally {
    await app.close();
    w.cleanup();
  }
});
