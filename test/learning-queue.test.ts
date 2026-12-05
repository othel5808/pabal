// 큐 작업(바깥 CLI 작업자)의 학습: 리뷰의 막는 지적 → 줄인 교훈 → 다음 작업 지시에 실림 → 쓰임 기록 → 판정,
// 취소된 작업의 교훈 정리, 리뷰 권고 보존. 대역 작업자 · 대역 리뷰어(fake 실행기)로 돈다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { world, fake, type World } from './helpers.ts';
import { createTask, getTask, taskDetail, listInbox, resolveInbox, listLessons, cancelTask, retryTask, addLesson, setAdvisoryStatus, recentAdvisories, cancelledTaskLessons, retireCancelledTaskLessons, setLessonStatus } from '../src/core/tasks.ts';
import { addAccount, addProfile, updateProject } from '../src/core/config.ts';
import { listEvents } from '../src/core/events.ts';
import { condenseFinding, learnFromReview, lessonHistory, selectTaskLessons, TASK_LESSON_BUDGET } from '../src/core/learning.ts';
import type { Row } from '../src/core/db.ts';

function withReviewer(w: World): Row {
  const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
  updateProject(w.db, 'demo', { reviewer_profile: reviewer.id }, 'test');
  return reviewer;
}

/** 작업의 n번째 작업자 실행이 받은 지시문(대역 작업자가 남긴 사본). */
function workPrompt(w: World, taskId: string, n = 1): string {
  const run = w.db.all("SELECT * FROM runs WHERE task_id = ? AND stage = 'work' ORDER BY started_at, rowid", taskId)[n - 1];
  assert.ok(run, `작업 ${taskId}의 ${n}번째 작업 실행이 있다`);
  const p = `${run.log_path}.prompt.txt`;
  assert.ok(existsSync(p), '지시문 사본이 남는다');
  return readFileSync(p, 'utf8');
}

function workRunIds(w: World, taskId: string): string[] {
  return w.db.all("SELECT id FROM runs WHERE task_id = ? AND stage = 'work' ORDER BY started_at, rowid", taskId).map((r) => r.id);
}

const EMPTY_TITLE = 'src/core/todos.ts:42 에서 빈 제목을 걸러 내지 않아 빈 할 일이 저장된다. 저장하기 전에 입력을 검증해야 한다.';
const EMPTY_TITLE_AGAIN = 'web/src/pages/Todo.tsx 118번째 줄: 빈 제목을 걸러 내지 않아 빈 할 일이 저장된다.';

test('줄이기: 경로 · 줄 번호를 걷어 낸 한두 문장. 그 파일만의 지적은 교훈으로 만들지 않는다', () => {
  const a = condenseFinding(EMPTY_TITLE);
  assert.equal(a.ok, true);
  assert.doesNotMatch(a.text, /todos\.ts|src\/|42/);
  assert.match(a.text, /빈 제목을 걸러 내지 않아/);
  const b = condenseFinding('(src/a.ts L12-L15) 첫 문장이다. 두 번째 문장이다. 세 번째 문장은 빠진다. 네 번째도.');
  assert.doesNotMatch(b.text, /L12|src\/a\.ts|세 번째/);
  assert.ok(condenseFinding('x'.repeat(50) + ' 가나다 '.repeat(80)).text.length <= 200, '길이 상한');
  const c = condenseFinding('src/a.ts:3 오타: "recieve"');
  assert.equal(c.ok, false, '경로와 글자 그대로를 걷으면 남는 뜻이 없다');
  assert.ok(c.reason.length > 0);
  assert.equal(condenseFinding('빈 입력을 처리하지 않음').ok, true, '경로가 없는 짧은 지적은 그대로 둔다');
});

test('막는 지적 → 줄인 교훈(근거 연결) → 다음 작업 지시에 실리고 쓰임이 남는다. 1회차 통과는 약한 신호만', async () => {
  const w = world({ verify: ['true'] });
  try {
    withReviewer(w);
    const a = createTask(w.db, { project: 'demo', title: 'A', body: fake({ work: [{ write: { 'a.txt': '1' } }, { write: { 'a.txt': '2' } }], review: [{ verdict: 'block', blocking: [EMPTY_TITLE] }, { verdict: 'pass' }] }) }, 'test').task;
    await w.engine.drain();
    assert.equal(getTask(w.db, a.id).status, 'done');
    const lessons = listLessons(w.db);
    assert.equal(lessons.length, 1);
    const l = lessons[0]!;
    assert.doesNotMatch(l.text, /todos\.ts|src\/|:42|42/, '경로 · 줄 번호는 걷어 낸다');
    assert.match(l.text, /빈 제목/);
    const finding = taskDetail(w.db, a.id).findings.find((f: Row) => f.severity === 'blocking')!;
    assert.match(l.evidence, new RegExp(a.id), '근거: 어느 작업');
    assert.match(l.evidence, new RegExp(finding.id), '근거: 어느 지적');
    assert.equal(finding.text, EMPTY_TITLE, '원문은 작업 기록에 그대로 있다');

    const b = createTask(w.db, { project: 'demo', title: 'B', body: fake({ work: [{ write: { 'b.txt': '1' } }], review: [{ verdict: 'pass' }] }) }, 'test').task;
    await w.engine.drain();
    assert.equal(getTask(w.db, b.id).status, 'done');
    const prompt = workPrompt(w, b.id);
    assert.match(prompt, /## 지침/);
    assert.ok(prompt.includes(l.text), '다음 작업의 지시에 실린다');

    const [runB] = workRunIds(w, b.id);
    const uses = w.db.all('SELECT * FROM lesson_uses WHERE lesson_id = ? AND task_id = ?', l.id, b.id);
    assert.equal(uses.length, 1, '큐 작업의 쓰임이 남는다');
    assert.equal(uses[0].run_id, runB, '어느 실행에 실렸는지');
    assert.equal(uses[0].revision, 1, '어느 판이 실렸는지');
    assert.equal(uses[0].session_id, null);
    assert.equal(uses[0].verdict, 'maybe_helped', '실렸고 1회차에 같은 지적 없이 통과 → 약한 신호');

    const after = listLessons(w.db).find((x) => x.id === l.id)!;
    assert.ok(after.applied >= 1, '목록의 쓰임 횟수에 큐 작업이 들어간다');
    assert.equal(after.helped, 0, '근거 없이 "도움 됨"으로 올리지 않는다');
    assert.equal(after.maybe_helped, 1);
    const h = lessonHistory(w.db, l.id);
    assert.ok(h.uses.some((u: Row) => u.task_id === b.id && u.run_id === runB && u.task_title === 'B'), '이력에 큐 작업의 쓰임이 보인다');
  } finally {
    w.cleanup();
  }
});

test('같은 종류의 지적이 또 나오면 새 교훈이 아니라 되풀이 · "효과 없음". 그 파일만의 지적은 교훈이 되지 않는다', async () => {
  const w = world({ verify: ['true'] });
  try {
    withReviewer(w);
    createTask(w.db, { project: 'demo', title: 'A', body: fake({ work: [{ write: { 'a.txt': '1' } }, { write: { 'a.txt': '2' } }], review: [{ verdict: 'block', blocking: [EMPTY_TITLE] }, { verdict: 'pass' }] }) }, 'test');
    await w.engine.drain();
    const [l] = listLessons(w.db);
    const before = { no_effect: l!.no_effect, recurred: l!.recurred };

    const b = createTask(w.db, { project: 'demo', title: 'B', body: fake({ work: [{ write: { 'b.txt': '1' } }, { write: { 'b.txt': '2' } }], review: [{ verdict: 'block', blocking: [EMPTY_TITLE_AGAIN, 'src/b.ts:3 오타: "recieve"'] }, { verdict: 'pass' }] }) }, 'test').task;
    await w.engine.drain();
    assert.equal(getTask(w.db, b.id).status, 'done');
    const lessons = listLessons(w.db);
    assert.equal(lessons.length, 1, '되풀이는 새 교훈이 아니다. 오타 지적은 교훈이 되지 않는다');
    const row = lessons[0]!;
    assert.equal(row.no_effect, before.no_effect + 1, '"안 통함"(효과 없음)');
    assert.equal(row.recurred, before.recurred + 1);
    const [firstRun] = workRunIds(w, b.id);
    const use = w.db.get('SELECT * FROM lesson_uses WHERE lesson_id = ? AND run_id = ?', row.id, firstRun);
    assert.equal(use?.verdict, 'no_effect', '지적을 받은 그 실행의 쓰임에 판정');
    assert.ok(w.db.get('SELECT 1 FROM lesson_origins WHERE lesson_id = ? AND task_id = ?', row.id, b.id), '되풀이된 작업이 근거에 더해진다');
    assert.ok(listEvents(w.db, { task_id: b.id, limit: 500 }).some((e) => e.type === 'lesson.skipped'), '교훈으로 만들지 않은 지적도 사건으로 남는다');
  } finally {
    w.cleanup();
  }
});

test('취소된 작업에서만 나온 교훈은 꺼지고 다음 지시에 실리지 않는다. 다른 작업에서 되풀이된 교훈은 남는다', async () => {
  const w = world({ verify: ['true'], max_review_rounds: 1 });
  try {
    withReviewer(w);
    const onlyHere = '파일을 지울 때 그 파일을 가리키는 import 문도 함께 지워야 한다. 남으면 빌드가 깨진다.';
    const shared = 'src/x.ts:9 에서 날짜를 비교할 때 시간대를 무시해 하루가 밀린다.';
    const sharedAgain = 'src/y.ts:20 날짜를 비교할 때 시간대를 무시해서 하루가 밀린다.';
    const mk = (title: string, blocking: string) => createTask(w.db, { project: 'demo', title, body: fake({ work: [{ write: { [`${title}.txt`]: '1' } }], review: [{ verdict: 'block', blocking: [blocking] }] }) }, 'test').task;

    const a = mk('A', onlyHere);
    await w.engine.drain();
    const c = mk('C', shared);
    await w.engine.drain();
    const d = mk('D', sharedAgain);
    await w.engine.drain();
    for (const t of [a, c, d]) assert.equal(getTask(w.db, t.id).status, 'needs_user');
    const lessons = listLessons(w.db);
    assert.equal(lessons.length, 2);
    const lA = lessons.find((l) => l.origin_task_id === a.id)!;
    const lC = lessons.find((l) => l.origin_task_id === c.id)!;
    assert.ok(lA && lC);

    // 확인함에서 취소 · CLI 취소 둘 다 같은 규칙
    const itemA = listInbox(w.db).find((i) => i.task_id === a.id)!;
    resolveInbox(w.db, itemA.id, 'cancel', undefined, 'user:test');
    cancelTask(w.db, c.id, '필요 없어짐', 'user:test');
    const now = new Map(listLessons(w.db).map((l) => [l.id, l]));
    assert.equal(now.get(lA.id)!.status, 'retired', '취소된 작업에서만 나온 교훈은 꺼진다');
    assert.equal(now.get(lC.id)!.status, 'active', '다른 작업(D)에서 되풀이된 교훈은 남는다');
    assert.ok(w.db.get("SELECT 1 FROM lesson_changes WHERE lesson_id = ? AND action = 'status' AND after = 'retired'", lA.id), '지우지 않고 이력이 남는다');

    const e = createTask(w.db, { project: 'demo', title: 'E', body: fake({ work: [{ write: { 'e.txt': '1' } }] }) }, 'test').task;
    await w.engine.drain();
    const p = workPrompt(w, e.id);
    assert.ok(!p.includes(lA.text), '꺼진 교훈은 실리지 않는다');
    assert.ok(p.includes(lC.text));

    // 취소를 되돌려 다시 돌리면 그 취소로 꺼졌던 교훈도 다시 켠다
    retryTask(w.db, a.id, undefined, 'user:test');
    assert.equal(listLessons(w.db).find((l) => l.id === lA.id)!.status, 'active');
  } finally {
    w.cleanup();
  }
});

test('이미 쌓인 교훈의 정리: 무엇이 꺼질지 먼저 보이고, 적용해야 끈다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const t1 = createTask(w.db, { project: 'demo', title: 'old-1', body: fake({ work: [{ sleep: 10_000 }] }) }, 'test').task;
    const t2 = createTask(w.db, { project: 'demo', title: 'old-2', body: fake({ work: [{ sleep: 10_000 }] }) }, 'test').task;
    // 예전 방식으로 쌓인 교훈을 흉내 낸다(취소 때 정리가 없던 시절): 먼저 취소하고 그 뒤에 교훈을 넣는다.
    cancelTask(w.db, t1.id, 'x', 'test');
    const mk = (text: string, taskId: string | null) => addLesson(w.db, { scope: 'project_profile', profile: w.worker.id, project: 'demo', text, kind: 'pitfall', source: 'old', task_id: taskId }, 'test')!;
    const stale = mk('취소된 작업에서 나온 오래된 교훈 하나', t1.id);
    const live = mk('살아 있는 작업에서 나온 교훈 하나', t2.id);
    const manual = mk('사람이 적은 교훈 하나', null);

    const plan = cancelledTaskLessons(w.db);
    assert.deepEqual(plan.map((l) => l.id), [stale.id], '취소된 작업에서만 나온 것만 후보');
    assert.equal(listLessons(w.db).find((l) => l.id === stale.id)!.status, 'active', '보여 주기만 하고 끄지 않는다');
    assert.equal(retireCancelledTaskLessons(w.db, 'user:test').length, 1);
    const st = new Map(listLessons(w.db).map((l) => [l.id, l.status]));
    assert.deepEqual([st.get(stale.id), st.get(live.id), st.get(manual.id)], ['retired', 'active', 'active']);
    assert.equal(cancelledTaskLessons(w.db).length, 0, '두 번 돌려도 같다');
    cancelTask(w.db, t2.id, 'x', 'test');
  } finally {
    w.cleanup();
  }
});

test('리뷰 권고: 반영 뒤에도 조회되고, 다음 작업 지시에 상한 안에서 실리고, 처리 표시를 하면 빠진다', async () => {
  const w = world({ verify: ['true'] });
  try {
    withReviewer(w);
    const advisory = Array.from({ length: 7 }, (_, i) => `권고 ${i + 1}: ${'설명을 길게 적은 권고 문장이다. '.repeat(i === 0 ? 30 : 1)}`);
    const a = createTask(w.db, {
      project: 'demo', title: 'A',
      body: fake({ work: [{ write: { 'a.txt': '1' } }, { write: { 'a.txt': '2' } }], review: [{ verdict: 'block', blocking: ['빈 입력을 처리하지 않음'], advisory: ['1회차의 낡은 권고'] }, { verdict: 'pass', advisory }] }),
    }, 'test').task;
    await w.engine.drain();
    assert.equal(getTask(w.db, a.id).status, 'done');
    const kept = taskDetail(w.db, a.id).findings.filter((f: Row) => f.severity === 'advisory');
    assert.equal(kept.length, 8, '반영 뒤에도 작업 기록에 남는다');

    const recent = recentAdvisories(w.db, w.project.id, null);
    assert.ok(recent.length <= 5, '개수 상한');
    assert.ok(!recent.some((f) => f.text.includes('낡은 권고')), '마지막 리뷰의 권고만');

    const b = createTask(w.db, { project: 'demo', title: 'B', body: fake({ work: [{ write: { 'b.txt': '1' } }] }) }, 'test').task;
    await w.engine.drain();
    const p = workPrompt(w, b.id);
    assert.match(p, /## 앞 작업 리뷰의 권고 \(참고\)/);
    const section = p.split('## 앞 작업 리뷰의 권고 (참고)')[1]!.split('\n## ')[0]!;
    const items = section.split('\n').filter((s) => s.startsWith('- '));
    assert.equal(items.length, 5, '최근 것 몇 건만');
    assert.ok(items.every((s) => s.length <= 260), '한 건의 길이 상한');
    assert.ok(section.includes(a.id), '어느 작업의 권고인지');
    assert.ok(!section.includes('낡은 권고'));
    assert.ok(section.length < 1600, '지시가 길어지지 않는다');

    // 처리했음 / 버림 표시
    const first = recent[0]!;
    setAdvisoryStatus(w.db, first.id, 'done', '1b에서 고침', 'user:test');
    setAdvisoryStatus(w.db, recent[1]!.id, 'dropped', undefined, 'user:test');
    assert.throws(() => setAdvisoryStatus(w.db, kept.find((f: Row) => f.severity === 'advisory')!.id.replace(/./g, 'z'), 'done', undefined, 'u'), /찾을 수 없/);
    const c = createTask(w.db, { project: 'demo', title: 'C', body: fake({ work: [{ write: { 'c.txt': '1' } }] }) }, 'test').task;
    await w.engine.drain();
    const pc = workPrompt(w, c.id);
    assert.ok(!pc.includes(first.text.slice(0, 40)), '처리한 권고는 실리지 않는다');
    assert.ok(!pc.includes(recent[1]!.text.slice(0, 20)), '버린 권고도 실리지 않는다');
    const af = taskDetail(w.db, a.id).findings.find((f: Row) => f.id === first.id);
    assert.equal(af.status, 'done');
    assert.equal(af.handled_note, '1b에서 고침');
  } finally {
    w.cleanup();
  }
});

test('취소 정리는 작업에서 나온 교훈만 끈다: 사람이 적은 교훈이 취소된 작업의 되풀이로 연결돼도 남는다', async () => {
  const w = world({ verify: ['true'], max_review_rounds: 1 });
  try {
    withReviewer(w);
    const manualText = condenseFinding(EMPTY_TITLE).text;
    const manual = addLesson(w.db, { scope: 'project_profile', profile: w.worker.id, project: 'demo', text: manualText, kind: 'pitfall', source: '사람' }, 'user:test')!;
    assert.equal(manual.origin_task_id, null);
    const t = createTask(w.db, { project: 'demo', title: 'A', body: fake({ work: [{ write: { 'a.txt': '1' } }], review: [{ verdict: 'block', blocking: [EMPTY_TITLE] }] }) }, 'test').task;
    await w.engine.drain();
    assert.equal(getTask(w.db, t.id).status, 'needs_user');
    assert.ok(w.db.get('SELECT 1 FROM lesson_origins WHERE lesson_id = ? AND task_id = ?', manual.id, t.id), '되풀이로 작업에 연결된다');
    assert.equal(listLessons(w.db).length, 1);
    assert.equal(cancelledTaskLessons(w.db, t.id).length, 0, '정리 후보가 아니다');
    cancelTask(w.db, t.id, 'x', 'user:test');
    assert.equal(listLessons(w.db).find((l) => l.id === manual.id)!.status, 'active', '작업에서 나오지 않은 교훈은 꺼지지 않는다');
    assert.equal(cancelledTaskLessons(w.db).length, 0);
  } finally {
    w.cleanup();
  }
});

test('취소로 꺼진 교훈과 같은 지적이 다른 작업에서 다시 나오면 그 교훈을 되살려 되풀이로 센다', async () => {
  const w = world({ verify: ['true'], max_review_rounds: 1 });
  try {
    withReviewer(w);
    const a = createTask(w.db, { project: 'demo', title: 'A', body: fake({ work: [{ write: { 'a.txt': '1' } }], review: [{ verdict: 'block', blocking: [EMPTY_TITLE] }] }) }, 'test').task;
    await w.engine.drain();
    const [l] = listLessons(w.db);
    cancelTask(w.db, a.id, 'x', 'user:test');
    assert.equal(listLessons(w.db)[0]!.status, 'retired');

    const b = createTask(w.db, { project: 'demo', title: 'B', body: fake({ work: [{ write: { 'b.txt': '1' } }], review: [{ verdict: 'block', blocking: [EMPTY_TITLE] }] }) }, 'test').task;
    await w.engine.drain();
    assert.ok(!workPrompt(w, b.id).includes(l!.text), '꺼져 있는 동안은 실리지 않는다');
    const lessons = listLessons(w.db);
    assert.equal(lessons.length, 1, '새 교훈을 만들지 않는다');
    const row = lessons[0]!;
    assert.equal(row.id, l!.id);
    assert.equal(row.status, 'active', '다른 작업에서 되풀이됐으니 다시 켠다');
    assert.equal(row.recurred, l!.recurred + 1, '되풀이로 센다');
    assert.ok(w.db.get('SELECT 1 FROM lesson_origins WHERE lesson_id = ? AND task_id = ?', row.id, b.id), '되풀이된 작업이 근거에 더해진다');
  } finally {
    w.cleanup();
  }
});

test('사람이 끈 교훈과 같은 지적이 다시 나오면 켜지 않고 되풀이만 기록한다', async () => {
  const w = world({ verify: ['true'], max_review_rounds: 1 });
  try {
    withReviewer(w);
    createTask(w.db, { project: 'demo', title: 'A', body: fake({ work: [{ write: { 'a.txt': '1' } }], review: [{ verdict: 'block', blocking: [EMPTY_TITLE] }] }) }, 'test');
    await w.engine.drain();
    const [l] = listLessons(w.db);
    setLessonStatus(w.db, l!.id, 'retired', 'user:test', '쓸모없음');
    const b = createTask(w.db, { project: 'demo', title: 'B', body: fake({ work: [{ write: { 'b.txt': '1' } }], review: [{ verdict: 'block', blocking: [EMPTY_TITLE] }] }) }, 'test').task;
    await w.engine.drain();
    const lessons = listLessons(w.db);
    assert.equal(lessons.length, 1);
    assert.equal(lessons[0]!.status, 'retired', '사람의 결정은 그대로');
    assert.equal(lessons[0]!.recurred, l!.recurred + 1);
    assert.ok(w.db.get('SELECT 1 FROM lesson_origins WHERE lesson_id = ? AND task_id = ?', l!.id, b.id));
  } finally {
    w.cleanup();
  }
});

test('취소한 작업을 다시 돌리면 꺼졌던 교훈을 취소 전 상태로 되돌린다(승인 대기는 승인 대기로)', () => {
  const w = world({ verify: ['true'] });
  try {
    const t = createTask(w.db, { project: 'demo', title: 'P', body: fake({ work: [{ sleep: 10_000 }] }) }, 'test').task;
    const proposed = addLesson(w.db, { scope: 'global', text: '제안된 교훈: 테스트를 먼저 쓴다', kind: 'rule', source: 'review', status: 'proposed', task_id: t.id }, 'test')!;
    const active = addLesson(w.db, { scope: 'project_profile', profile: w.worker.id, project: 'demo', text: '켜진 교훈: 마이그레이션은 끝에 더한다', kind: 'rule', source: 'review', task_id: t.id }, 'test')!;
    cancelTask(w.db, t.id, 'x', 'user:test');
    let st = new Map(listLessons(w.db).map((l) => [l.id, l.status]));
    assert.deepEqual([st.get(proposed.id), st.get(active.id)], ['retired', 'retired']);
    retryTask(w.db, t.id, undefined, 'user:test');
    st = new Map(listLessons(w.db).map((l) => [l.id, l.status]));
    assert.equal(st.get(proposed.id), 'proposed', '사용자 승인 없이 켜지지 않는다');
    assert.equal(st.get(active.id), 'active');
    cancelTask(w.db, t.id, 'x', 'test');
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── 리뷰 권고 정리(t_emqsj53k) ─────────────────────────

test('줄이기: 백틱으로 감싼 경로 뒤의 조사(에서 · 의)도 함께 걷어 낸다', () => {
  assert.equal(condenseFinding('`src/a.ts:10`에서 빈 입력을 처리하지 않아 오류가 난다.').text, '빈 입력을 처리하지 않아 오류가 난다.');
  assert.equal(condenseFinding('`web/src/pages/Todos.tsx`의 메모가 여러 줄이면 한 줄로 합쳐진다.').text, '메모가 여러 줄이면 한 줄로 합쳐진다.');
});

test('리뷰 지적 → 교훈: 같은 프로젝트의 다른 작업자 프로필 교훈과는 같은 것으로 보지 않는다(프로필 간에 섞이지 않게)', () => {
  const w = world({ verify: ['true'] });
  try {
    const pa = addProfile(w.db, { name: 'worker-a', runner: 'fake' }, 'test');
    const pb = addProfile(w.db, { name: 'worker-b', runner: 'fake' }, 'test');
    const text = '저장하기 전에 빈 제목을 걸러 내지 않으면 빈 할 일이 저장된다.';
    const la = addLesson(w.db, { scope: 'project_profile', profile: pa.id, project: 'demo', text, source: 'test', kind: 'pitfall' }, 'test')!;
    const t = createTask(w.db, { project: 'demo', title: 'B', profile: pb.id, body: 'x' }, 'test').task;
    const r = learnFromReview(w.db, { task: getTask(w.db, t.id), projectId: w.project.id, round: 1, reviewer: 'r', findingId: 'f_1', text }, 'test');
    assert.equal(r.outcome, 'added', JSON.stringify(r));
    assert.equal(r.lessons[0]!.profile_id, pb.id);
    assert.equal(w.db.get<{ recurred: number }>('SELECT recurred FROM lessons WHERE id = ?', la.id)!.recurred, 0, '다른 프로필의 교훈에 되풀이로 세지 않는다');
    // 같은 프로필의 것이면 예전처럼 되풀이.
    const t2 = createTask(w.db, { project: 'demo', title: 'C', profile: pa.id, body: 'x' }, 'test').task;
    assert.equal(learnFromReview(w.db, { task: getTask(w.db, t2.id), projectId: w.project.id, round: 1, reviewer: 'r', findingId: 'f_2', text }, 'test').outcome, 'duplicate');
  } finally {
    w.cleanup();
  }
});

test('작업자가 실제로 돌지 못한 시도(샌드박스 규칙을 만들 수 없음)는 교훈의 쓰임(lesson_uses · applied)으로 세지 않는다', { skip: process.platform !== 'darwin' && 'macOS 샌드박스가 있는 곳에서만' }, async () => {
  const w = world({ verify: ['true'] });
  try {
    // 바깥 CLI 실행기(교훈이 지시문에 실린다). 숨길 경로가 아주 많아 샌드박스 규칙이 한도를 넘으면 CLI를 부르기 전에 실패한다.
    const { account } = addAccount(w.db, { name: 'cli', runner: 'claude' }, 't');
    const prof = addProfile(w.db, { name: 'cli-worker', runner: 'claude', account: account.id }, 't');
    updateProject(w.db, 'demo', { hide_paths: Array.from({ length: 700 }, (_, i) => `/tmp/iris-advice-hidden-${String(i).padStart(4, '0')}-${'x'.repeat(80)}`) }, 'test');
    const l = addLesson(w.db, { scope: 'project', project: 'demo', text: '저장하기 전에 빈 입력을 검증해야 한다', source: 'test' }, 'test')!;
    const t = createTask(w.db, { project: 'demo', title: 'x', profile: prof.id, body: 'x' }, 'test').task;
    await w.engine.drain();
    const runs = w.db.all("SELECT * FROM runs WHERE task_id = ? AND stage = 'work'", t.id);
    assert.ok(runs.length >= 1, '실행 기록은 남는다');
    assert.ok(runs.every((r) => /샌드박스|숨길 경로/.test(String(r.error ?? r.summary ?? JSON.stringify(r)))), JSON.stringify(runs.map((r) => r.error)));
    assert.equal(w.db.get<{ n: number }>('SELECT count(*) AS n FROM lesson_uses WHERE task_id = ?', t.id)!.n, 0);
    assert.equal(w.db.get<{ applied: number }>('SELECT applied FROM lessons WHERE id = ?', l.id)!.applied, 0);
  } finally {
    w.cleanup();
  }
});

/** 시험용 함정 교훈 n개(각각 다른 글, 100자 남짓). created_at을 차례로 벌려 "최근"이 분명하게 한다. */
function manyPitfalls(w: World, n: number): Row[] {
  const out: Row[] = [];
  for (let i = 0; i < n; i++) {
    const l = addLesson(w.db, { scope: 'project_profile', project: 'demo', profile: w.worker.id, kind: 'pitfall', source: 'test', text: `함정 ${String(i).padStart(3, '0')}번: 달력 동기화가 끝나기 전에 창을 닫으면 마지막으로 받은 일정이 저장되지 않고 사라진다. 닫기 전에 저장이 끝났는지 확인해야 한다 (${i}).` }, 'test')!;
    w.db.run('UPDATE lessons SET created_at = ? WHERE id = ?', 1_000_000 + i * 1000, l.id);
    out.push(w.db.get('SELECT * FROM lessons WHERE id = ?', l.id)!);
  }
  return out;
}

test('작업 지시에 실을 교훈 고르기: 예산 안에서 규칙 먼저, 그다음 제목과 겹치는 것 · 최근 것부터', () => {
  const w = world({ verify: ['true'] });
  try {
    const many = manyPitfalls(w, 80);
    const total = many.reduce((a, l) => a + l.text.length, 0);
    assert.ok(total > TASK_LESSON_BUDGET * 2, '전부 실으면 예산의 두 배를 넘는 양이다');
    const rule = addLesson(w.db, { scope: 'project', project: 'demo', kind: 'rule', source: 'test', text: '오류 문구는 한국어로 적는다.' }, 'test')!;
    w.db.run('UPDATE lessons SET created_at = 1 WHERE id = ?', rule.id);
    // 가장 오래된 함정이지만 이 작업의 제목과 겹친다.
    const old = addLesson(w.db, { scope: 'project_profile', project: 'demo', profile: w.worker.id, kind: 'pitfall', source: 'test', text: '영수증 내보내기에서 금액 합계를 반올림하지 않아 원 단위가 어긋난다.' }, 'test')!;
    w.db.run('UPDATE lessons SET created_at = 2 WHERE id = ?', old.id);
    const off = addLesson(w.db, { scope: 'project', project: 'demo', kind: 'rule', source: 'test', text: '꺼 둔 규칙은 실리지 않는다.' }, 'test')!;
    setLessonStatus(w.db, off.id, 'retired', 'test');

    const picked = selectTaskLessons(w.db, w.project.id, w.worker.id, '영수증 내보내기의 금액 합계 고치기');
    const ids = new Set(picked.map((l) => l.id));
    const size = picked.reduce((a, l) => a + l.text.length, 0);
    assert.ok(size <= TASK_LESSON_BUDGET, `고른 교훈 ${size}자 ≤ 예산 ${TASK_LESSON_BUDGET}자`);
    assert.ok(picked.length < many.length, '전부 싣지 않는다');
    assert.ok(picked.length >= 10, `예산을 거의 채운다(${picked.length}개)`);
    assert.ok(ids.has(rule.id), '사람이 적은 규칙은 실린다');
    assert.ok(ids.has(old.id), '오래됐어도 제목과 겹치는 함정은 실린다');
    assert.ok(!ids.has(off.id), '꺼진 교훈은 실리지 않는다');
    assert.ok(ids.has(many[79]!.id) && ids.has(many[78]!.id), '겹침이 같으면 최근 것부터');
    assert.ok(!ids.has(many[0]!.id) && !ids.has(many[1]!.id), '겹치지 않는 오래된 것은 빠진다');
    assert.deepEqual(picked.map((l) => l.id), [...picked].sort((a, b) => (a.scope === 'project' ? 0 : 1) - (b.scope === 'project' ? 0 : 1) || a.created_at - b.created_at).map((l) => l.id), '찍히는 순서는 범위 → 만든 때');
    // 다른 제목이면 그 함정은 겹치지 않아 빠지고(가장 오래됐다), 규칙은 그대로 실린다.
    const other = new Set(selectTaskLessons(w.db, w.project.id, w.worker.id, '설정 화면의 단추 정렬').map((l) => l.id));
    assert.ok(other.has(rule.id) && !other.has(old.id));
    // 예산보다 긴 교훈 한 건은 건너뛰고 뒤의 짧은 것을 본다.
    const huge = addLesson(w.db, { scope: 'project', project: 'demo', kind: 'rule', source: 'test', text: '긴 규칙 '.repeat(TASK_LESSON_BUDGET) }, 'test')!;
    const again = new Set(selectTaskLessons(w.db, w.project.id, w.worker.id, '영수증 내보내기의 금액 합계 고치기').map((l) => l.id));
    assert.ok(!again.has(huge.id) && again.has(rule.id) && again.has(old.id));
  } finally {
    w.cleanup();
  }
});

test('교훈이 많이 쌓여도 작업 지시문의 "지침" 절은 예산을 넘지 않고, 실린 것만 쓰임으로 남는다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const many = manyPitfalls(w, 60);
    const t = createTask(w.db, { project: 'demo', title: '설정 화면의 단추 정렬', body: fake({ work: [{ write: { 'a.txt': '1' } }] }) }, 'test').task;
    await w.engine.drain();
    assert.equal(getTask(w.db, t.id).status, 'done');
    const prompt = workPrompt(w, t.id);
    const section = prompt.split('## 지침 (이전 작업에서 배운 것)\n')[1]?.split('\n## ')[0] ?? '';
    const lines = section.split('\n').filter((x) => x.startsWith('- '));
    assert.ok(lines.length >= 10 && lines.length < many.length, `지침 ${lines.length}줄`);
    assert.ok(section.length <= TASK_LESSON_BUDGET + lines.length * 20, `지침 절 ${section.length}자`);
    assert.match(section, /함정 059번/, '최근 교훈은 실린다');
    assert.doesNotMatch(section, /함정 000번/, '오래된 교훈은 빠진다');
    const uses = w.db.all('SELECT lesson_id FROM lesson_uses WHERE task_id = ?', t.id);
    assert.equal(uses.length, lines.length, '실린 교훈만 쓰임으로 남는다');
    assert.equal(w.db.get<{ applied: number }>('SELECT applied FROM lessons WHERE id = ?', many[0]!.id)!.applied, 0, '실리지 않은 교훈의 쓰임 횟수는 늘지 않는다');
  } finally {
    w.cleanup();
  }
});
