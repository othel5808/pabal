// 확인함: 고른 뒤 무슨 일이 일어났는지 남기고 보여 준다(결과 줄 · 지금 작업 상태) + 가드 요청의 선택지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { world, fake, type World } from './helpers.ts';
import { assertAsk } from './ask-assert.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile, getProject, updateProject } from '../src/core/config.ts';
import { createSession } from '../src/core/sessions.ts';
import { addInbox, addLesson, createTask, getTask, listInbox, listLessons, listTasks, resolveInbox } from '../src/core/tasks.ts';
import { noteRecurrence, recordApplied } from '../src/core/learning.ts';
import { createApp } from '../src/server/server.ts';
import { now } from '../src/core/util.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function cli(home: string, ...args: string[]) {
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' } });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

const item = (w: World, id: string): Row => listInbox(w.db, { status: 'all', limit: 5000 }).find((i) => i.id === id)!;

/** 리뷰가 두 번 막혀 리뷰 상한 요청까지 간 작업 하나. */
async function reviewLimited(w: World, title: string): Promise<{ task: Row; inbox: Row }> {
  const body = fake({ work: [{ write: { [`${title}.txt`]: '1' } }, { write: { [`${title}.txt`]: '2' } }], review: [{ verdict: 'block', blocking: ['결함 A'] }, { verdict: 'block', blocking: ['결함 B'] }] });
  const { task } = createTask(w.db, { project: 'demo', title, body }, 'test');
  await w.engine.drain();
  assert.equal(getTask(w.db, task.id).status, 'needs_user');
  const inbox = listInbox(w.db).find((i) => i.task_id === task.id)!;
  assert.equal(inbox.kind, 'review_limit');
  return { task, inbox };
}

test('리뷰 상한: 고른 결과 줄이 실제 작업 전이와 맞고, 지금 작업 상태를 함께 읽는다', async () => {
  const w = world({ verify: ['true'], max_review_rounds: 2 });
  try {
    const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
    updateProject(w.db, 'demo', { reviewer_profile: reviewer.id }, 'test');
    const a = await reviewLimited(w, 'a');
    const b = await reviewLimited(w, 'b');
    const c = await reviewLimited(w, 'c');

    const ra = resolveInbox(w.db, a.inbox.id, 'another_round', undefined, 'user:test');
    let t = getTask(w.db, a.task.id);
    assert.deepEqual([t.status, t.stage, t.review_round], ['queued', 'work', 0]);
    assert.match(ra.outcome, /작업자에게 되돌림/);
    assert.match(ra.outcome, /리뷰 회차 0부터/);
    assert.equal(ra.outcome_refs.task_id, a.task.id);

    const rb = resolveInbox(w.db, b.inbox.id, 'approve', '감수함', 'user:test');
    t = getTask(w.db, b.task.id);
    assert.deepEqual([t.status, t.stage, t.flags.review_overridden], ['queued', 'merge', true]);
    assert.match(rb.outcome, /반영 단계/);

    const rc = resolveInbox(w.db, c.inbox.id, 'cancel', undefined, 'user:test');
    assert.equal(getTask(w.db, c.task.id).status, 'cancelled');
    assert.match(rc.outcome, /작업을 취소함/);

    // 처리된 요청에는 저장된 결과 줄과, 저장된 글이 아닌 "지금" 작업 상태가 붙는다.
    assert.equal(item(w, c.inbox.id).task_now.status, 'cancelled');
    assert.equal(item(w, b.inbox.id).task_now.status, 'queued');
    await w.engine.drain();
    const nb = item(w, b.inbox.id);
    assert.equal(nb.task_now.status, 'done', '엔진이 반영한 뒤 다시 읽으면 지금 상태가 보인다');
    assert.match(nb.outcome, /반영 단계/, '결과 줄은 고른 때의 일 그대로 남는다');
  } finally {
    w.cleanup();
  }
});

/** 같은 실패가 두 번 되풀이되어 가드 요청까지 간 교훈 하나. */
function guardRequest(w: World, prof: Row, text: string, cue: string, failure: string): { lesson: Row; inbox: Row } {
  const lesson = addLesson(w.db, { scope: 'project', project: 'demo', kind: 'pitfall', text, cue, evidence: '리뷰 지적', source: 't' }, 't')!;
  for (let i = 0; i < 2; i++) {
    const s = createSession(w.db, { profile: prof.id, project: 'demo' }, 't');
    recordApplied(w.db, s, [lesson]);
    noteRecurrence(w.db, s.id, failure);
  }
  const inbox = listInbox(w.db).find((i) => i.kind === 'lesson_guard' && i.payload?.lesson_id === lesson.id)!;
  assert.ok(inbox, '가드 요청이 생긴다');
  assertAsk(inbox, 'lesson_guard');
  return { lesson, inbox };
}

test('가드 요청: 글이 가드를 풀어 말하고, 선택지마다 메모 쓰임을 보이며, 결과 줄이 실제 일과 맞는다', () => {
  const w = world({ verify: ['npm test'] });
  try {
    const { account } = addAccount(w.db, { name: 'm', runner: 'native', provider: 'fake' }, 't');
    const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'f' }, 't');

    const g1 = guardRequest(w, prof, '마이그레이션 파일을 고친 뒤에는 스키마 덤프도 다시 만든다', '마이그레이션', '마이그레이션을 고쳤는데 스키마 덤프를 다시 만들지 않음');
    // 3. 글: 첫 줄에 가드의 뜻, 명령은 사용자가 정한다는 것, 지금 검증 명령 목록.
    const first = g1.inbox.body.split('\n')[0];
    assert.match(first, /시스템이 명령으로 직접 검사/);
    assert.match(g1.inbox.body, /Iris가 만들어 주지 않/);
    assert.match(g1.inbox.body, /지금 이 프로젝트의 검증 명령[\s\S]*npm test/);
    // 2. 선택지별 메모 안내. 기존 id는 그대로, 새 선택지는 더하기만.
    const opts = Object.fromEntries(g1.inbox.options.map((o: Row) => [o.id, o]));
    assert.deepEqual(Object.keys(opts), ['guard', 'guard_task', 'keep', 'retire']);
    assert.equal(opts.guard.note_required, true);
    assert.match(opts.guard.note, /검증 명령\(필수\).*프로젝트 폴더에서 실행.*통과하지 못합니다/);
    assert.ok(opts.guard_task.note);
    assert.match(opts.keep.note, /쓰이지 않/);

    // 메모 없이 가드로 올리기 → 거절, 대기로 남고 결과 줄도 없다.
    assert.throws(() => resolveInbox(w.db, g1.inbox.id, 'guard', undefined, 'u'), /검증 명령을 적어/);
    let r = item(w, g1.inbox.id);
    assert.equal(r.status, 'pending');
    assert.equal(r.outcome, null);
    assert.deepEqual(getProject(w.db, w.project.id)!.verify, ['npm test']);

    // 가드로 올리기: 검증 명령이 더해지고, 결과 줄에 그 명령과 되돌리는 길.
    r = resolveInbox(w.db, g1.inbox.id, 'guard', 'npm run lint', 'u');
    assert.deepEqual(getProject(w.db, w.project.id)!.verify, ['npm test', 'npm run lint']);
    assert.match(r.outcome, /검증 명령에 `npm run lint` 추가/);
    assert.match(r.outcome, /프로젝트 설정에서 뺄 수 있음/);
    assert.equal(r.outcome_refs.project_id, w.project.id);
    assert.equal(r.outcome_refs.lesson_id, g1.lesson.id);

    // 교훈 끄기
    const g2 = guardRequest(w, prof, '빌드 산출물을 커밋하지 않는다', '빌드 산출물', '빌드 산출물을 커밋하지 않아야 하는데 커밋했다');
    r = resolveInbox(w.db, g2.inbox.id, 'retire', undefined, 'u');
    assert.equal(listLessons(w.db).find((l) => l.id === g2.lesson.id)!.status, 'retired');
    assert.match(r.outcome, /교훈 끔/);

    // 그대로 둠
    const g3 = guardRequest(w, prof, '환경 변수 이름은 대문자로 쓴다', '환경 변수', '환경 변수 이름은 대문자로 써야 하는데 소문자로 썼다');
    r = resolveInbox(w.db, g3.inbox.id, 'keep', undefined, 'u');
    assert.equal(listLessons(w.db).find((l) => l.id === g3.lesson.id)!.status, 'active');
    assert.match(r.outcome, /그대로 둠/);
    assert.match(r.outcome, /바뀐 것 없음/);

    // 가드 만들기를 작업으로 올리기: 큐에 작업 하나, 본문에 교훈 · 실패 · 메모. 검증 명령은 그대로.
    const g4 = guardRequest(w, prof, '날짜는 항상 UTC로 저장한다', '날짜 UTC', '날짜는 항상 UTC로 저장해야 하는데 로컬 시각으로 저장했다');
    const before = getProject(w.db, w.project.id)!.verify;
    const tasksBefore = listTasks(w.db).length;
    r = resolveInbox(w.db, g4.inbox.id, 'guard_task', 'vitest 말고 기존 node:test로', 'u');
    assert.deepEqual(getProject(w.db, w.project.id)!.verify, before, '검증 명령 목록은 건드리지 않는다');
    const tasks = listTasks(w.db);
    assert.equal(tasks.length, tasksBefore + 1);
    const made = tasks[0]!;
    assert.equal(made.project_id, w.project.id);
    assert.equal(made.status, 'queued');
    assert.match(made.body, /날짜는 항상 UTC로 저장한다/);
    assert.match(made.body, /## 마지막 실패\n날짜는 항상 UTC로 저장해야 하는데 로컬 시각으로 저장했다/);
    assert.match(made.body, /기존 검증 명령/);
    assert.match(made.body, /npm test/);
    assert.match(made.body, /vitest 말고 기존 node:test로/);
    assert.match(r.outcome, new RegExp(`작업 큐에 넣음: ${made.id}`));
    assert.equal(r.outcome_refs.task_id, made.id);
    assert.equal(item(w, g4.inbox.id).task_now.status, 'queued', '올린 작업의 지금 상태도 읽는다');
  } finally {
    w.cleanup();
  }
});

test('예전 형식의 처리된 요청(결과 줄 없음)도 API · CLI가 읽는다. API · CLI 출력에 결과 줄이 있다', async () => {
  const w = world({ verify: ['true'], merge_policy: 'approval' });
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  try {
    // 예전 형식: 결과 줄 · 결과 연결이 없는 처리된 요청(작업에 묶인 것 · 묶이지 않은 것)
    const { task } = createTask(w.db, { project: 'demo', title: '옛 작업', body: 'x' }, 'test');
    const oldTask = addInbox(w.db, { kind: 'merge_approval', task_id: task.id, project_id: w.project.id, title: '옛 반영 승인', options: [{ id: 'approve', label: '반영 승인', effect: 'x' }] }, 'test')!;
    const oldFree = addInbox(w.db, { kind: 'lesson_revert', project_id: w.project.id, title: '옛 되돌리기', options: [{ id: 'keep', label: '그대로 둠', effect: 'x' }] }, 'test')!;
    w.db.run("UPDATE inbox SET status='resolved', resolution='approve', resolved_by='user:old', resolved_at=? WHERE id IN (?, ?)", now(), oldTask, oldFree);

    const { port } = await app.listen();
    const res = await fetch(`http://127.0.0.1:${port}/api/inbox?status=all`);
    assert.equal(res.status, 200);
    const rows = (await res.json()) as Row[];
    const ot = rows.find((r) => r.id === oldTask)!;
    assert.equal(ot.outcome, null);
    assert.equal(ot.outcome_refs, null);
    assert.equal(ot.task_now.status, 'queued');
    assert.equal(rows.find((r) => r.id === oldFree)!.task_now, null);

    // 새로 처리한 요청: API 응답에 결과 줄과 지금 작업 상태
    const fresh = addInbox(w.db, { kind: 'lesson_revert', project_id: w.project.id, title: '새 되돌리기', payload: { lesson_id: 'l_none' }, options: [{ id: 'retire', label: '교훈 끄기', effect: 'x' }, { id: 'keep', label: '그대로 둠', effect: 'x' }] }, 'test')!;
    const resolved = await fetch(`http://127.0.0.1:${port}/api/inbox/${fresh}/resolve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ choice: 'keep' }) });
    assert.equal(resolved.status, 200);
    assert.match(((await resolved.json()) as Row).outcome, /그대로 둠/);
    await app.close();

    // CLI: 목록 · 보기(예전 것) 오류 없음, 보기(새 것)와 처리에 결과 줄
    assert.equal(cli(w.db.home, 'inbox', '--all').code, 0);
    const showOld = cli(w.db.home, 'inbox', 'show', oldTask);
    assert.equal(showOld.code, 0, showOld.out);
    assert.match(showOld.out, /작업 지금: /);
    const showNew = cli(w.db.home, 'inbox', 'show', fresh);
    assert.equal(showNew.code, 0, showNew.out);
    assert.match(showNew.out, /결과: 교훈을 그대로 둠/);
    const another = addInbox(w.db, { kind: 'lesson_revert', project_id: w.project.id, title: '또 되돌리기', payload: { lesson_id: 'l_none' }, options: [{ id: 'keep', label: '그대로 둠', effect: 'x' }] }, 'test')!;
    const out = cli(w.db.home, 'inbox', 'resolve', another, 'keep');
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /결과: 교훈을 그대로 둠/);
  } finally {
    await app.close().catch(() => {});
    w.cleanup();
  }
});

test('처리 자체가 실패하면 답이 취소되고 결과 줄도 남지 않는다', () => {
  const w = world({ verify: ['true'] });
  try {
    const id = addInbox(w.db, { kind: 'lesson_guard', project_id: null, title: '전역 교훈 가드', payload: { lesson_id: 'l_x' }, options: [{ id: 'guard', label: '가드로 올리기', effect: 'x' }, { id: 'guard_task', label: '가드 만들기를 작업으로', effect: 'x' }] }, 'test')!;
    assert.throws(() => resolveInbox(w.db, id, 'guard_task', undefined, 'u'), /프로젝트/);
    const r = item(w, id);
    assert.equal(r.status, 'pending');
    assert.equal(r.outcome, null);
    assert.equal(listTasks(w.db).length, 0);
  } finally {
    w.cleanup();
  }
});
