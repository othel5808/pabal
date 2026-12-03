// 확인함: 요청마다 "어디서 온 것인가" 머리, 선택지마다 "고르면 누가 이어서 하나", 작업자를 바꿔 다시 맡기기, 방금 처리한 것.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { world, fake, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile, updateProject } from '../src/core/config.ts';
import { createSession } from '../src/core/sessions.ts';
import { addInbox, addLesson, createTask, dismissInbox, getTask, listInbox, resolveInbox, taskDetail } from '../src/core/tasks.ts';
import { createApp } from '../src/server/server.ts';
import { now } from '../src/core/util.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function cli(home: string, ...args: string[]) {
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' } });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

const item = (w: World, id: string): Row => listInbox(w.db, { status: 'all', limit: 5000 }).find((i) => i.id === id)!;
const opt = (i: Row, id: string): Row => i.options.find((o: Row) => o.id === id)!;

/** 작업자 · 검토자(모델이 정해진 것과 실행기 기본인 것), 대체 계정이 있는 세계. */
function setup(w: World) {
  const { account: acc2 } = addAccount(w.db, { name: 'acc-spare', runner: 'fake' }, 't');
  const worker = addProfile(w.db, { name: 'fixer', runner: 'fake', account: w.account.id, fallback_accounts: [acc2.id], model: 'fake-opus' }, 't');
  const other = addProfile(w.db, { name: 'fixer-2', runner: 'fake', account: w.account.id, model: 'fake-sonnet' }, 't');
  const reviewer = addProfile(w.db, { name: 'anti-review', runner: 'fake' }, 't');
  updateProject(w.db, 'demo', { reviewer_profile: reviewer.id }, 't');
  return { worker, other, reviewer, acc2 };
}

const script = (f: string) => fake({
  work: [{ write: { [f]: '1' } }, { write: { [f]: '2' } }, { write: { [f]: '3' } }],
  review: [{ verdict: 'block', blocking: ['결함 A', '결함 B'] }, { verdict: 'block', blocking: ['결함 C'] }, { verdict: 'pass' }],
});

async function reviewLimited(w: World, profile: string, title = '로그인 화면 고치기') {
  const body = `# 로그인 화면의 오류 문구 고치기\n\n로그인에 실패하면 무엇이 틀렸는지 알 수 있게 오류 문구를 바꾼다.\n비밀번호 칸은 비우지 않는다.\n\n## 자세히\n이건 둘째 문단이다.\n\n${script(`${title.replace(/\W/g, '_') || 'x'}-${Math.random().toString(36).slice(2, 8)}.txt`)}`;
  const { task } = createTask(w.db, { project: 'demo', title, body, profile }, 'test');
  await w.engine.drain();
  assert.equal(getTask(w.db, task.id).status, 'needs_user');
  const inbox = listInbox(w.db).find((i) => i.task_id === task.id)!;
  assert.equal(inbox.kind, 'review_limit');
  return { task, inbox };
}

test('머리: 작업에 묶인 요청에 프로젝트 · 작업 · 하는 일 요약 · 단계 · 회차 · 작업자와 검토자가 붙는다', async () => {
  const w = world({ verify: ['true'], max_review_rounds: 2 });
  try {
    const s = setup(w);
    const { task, inbox } = await reviewLimited(w, s.worker.id);
    const o = inbox.origin;
    assert.equal(o.type, 'task');
    assert.equal(o.project.name, 'demo');
    assert.equal(o.task.id, task.id);
    assert.equal(o.task.title, '로그인 화면 고치기');
    assert.match(o.task.summary, /로그인 화면의 오류 문구 고치기/);
    assert.match(o.task.summary, /오류 문구를 바꾼다/);
    assert.doesNotMatch(o.task.summary, /둘째 문단/, '요약은 첫 문단까지만');
    assert.doesNotMatch(o.task.summary + o.task.body, /<fake>/, '가짜 실행기 대본은 빼고 보인다');
    assert.equal(o.task.more, true);
    assert.equal(o.task.stage, 'review', '리뷰 단계에서 멈춤');
    assert.match(o.task.status_reason, /리뷰/);
    assert.equal(o.task.review_round, 2);
    assert.equal(o.task.max_review_rounds, 2);
    assert.deepEqual(o.task.rounds.map((r: Row) => [r.round, r.blocking]), [[1, 2], [2, 1]]);
    assert.equal(o.task.worker.profile, 'fixer');
    assert.equal(o.task.worker.runner, 'fake');
    assert.equal(o.task.worker.model, 'fake-opus');
    assert.equal(o.task.worker.account, 'acc-main');
    assert.deepEqual(o.task.worker.fallbacks, ['acc-spare']);
    assert.equal(o.task.reviewer.profile, 'anti-review');
    assert.equal(o.task.reviewer.model, null);
    assert.equal(o.task.reviewer.model_source, 'default');
    // 목록 API(HTTP)도 같은 값을 준다.
    const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
    try {
      const { port } = await app.listen();
      const rows = (await (await fetch(`http://127.0.0.1:${port}/api/inbox`)).json()) as Row[];
      const r = rows.find((x) => x.id === inbox.id)!;
      assert.equal(r.origin.task.worker.profile, 'fixer');
      assert.ok(opt(r, 'another_round').next);
    } finally {
      await app.close();
    }
  } finally {
    w.cleanup();
  }
});

test('이어서 하는 쪽: 선택지의 작업자 · 검토자가 엔진이 실제로 쓴 프로필 · 모델과 같다', async () => {
  const w = world({ verify: ['true'], max_review_rounds: 2 });
  try {
    const s = setup(w);
    const { task, inbox } = await reviewLimited(w, s.worker.id);
    const again = opt(inbox, 'another_round').next;
    assert.equal(again.runs_model, true);
    assert.equal(again.worker_changeable, true);
    const work = again.steps.find((x: Row) => x.stage === 'work');
    const review = again.steps.find((x: Row) => x.stage === 'review');
    assert.match(again.text, /fixer/);
    assert.match(again.text, /fake-opus/);
    assert.match(again.text, /anti-review/);
    assert.match(again.text, /실행기 기본 모델/);
    assert.match(again.text, /막혀 있으면 대체 계정 acc-spare/);
    // 사람이 이어서 하는 선택지
    assert.equal(opt(inbox, 'approve').next.runs_model, false);
    assert.match(opt(inbox, 'approve').next.text, /모델이 돌지 않음/);
    assert.equal(opt(inbox, 'cancel').next.runs_model, false);

    resolveInbox(w.db, inbox.id, 'another_round', undefined, 'user:test');
    await w.engine.drain();
    const runs = taskDetail(w.db, task.id).runs.slice(-2);
    assert.deepEqual([runs[0].stage, runs[0].profile_id, runs[0].model], ['work', work.actor.profile_id, work.actor.model]);
    assert.deepEqual([runs[1].stage, runs[1].profile_id, runs[1].model], ['review', review.actor.profile_id, review.actor.model]);
    assert.equal(getTask(w.db, task.id).status, 'done');
  } finally {
    w.cleanup();
  }
});

test('작업자를 바꿔 다시 맡기기: 다음 실행이 그 프로필 · 모델로 돈다. 검토자 · 없는 프로필은 거절되고 대기로 남는다', async () => {
  const w = world({ verify: ['true'], max_review_rounds: 2 });
  try {
    const s = setup(w);
    const { task, inbox } = await reviewLimited(w, s.worker.id);
    assert.throws(() => resolveInbox(w.db, inbox.id, 'another_round', undefined, 'user:test', { profile: s.reviewer.id }), /리뷰어/);
    assert.equal(item(w, inbox.id).status, 'pending');
    assert.throws(() => resolveInbox(w.db, inbox.id, 'another_round', undefined, 'user:test', { profile: 'no-such-profile' }), /찾을 수 없/);
    assert.equal(item(w, inbox.id).status, 'pending');
    // 모델이 돌지 않는 선택지에 작업자를 주면 거절
    assert.throws(() => resolveInbox(w.db, inbox.id, 'approve', undefined, 'user:test', { profile: s.other.id }), /작업자/);
    assert.equal(item(w, inbox.id).status, 'pending');
    assert.equal(getTask(w.db, task.id).profile_id, s.worker.id);

    const r = resolveInbox(w.db, inbox.id, 'another_round', undefined, 'user:test', { profile: 'fixer-2', model: 'fake-haiku' });
    assert.match(r.outcome, /작업자를 fixer → fixer-2/);
    assert.match(r.outcome, /fake-haiku/);
    const t = getTask(w.db, task.id);
    assert.deepEqual([t.profile_id, t.model], [s.other.id, 'fake-haiku']);
    const ev = w.db.get("SELECT * FROM events WHERE type = 'task.reassigned' AND task_id = ?", task.id);
    assert.ok(ev, '바꾼 사실이 이벤트로 남는다');
    await w.engine.drain();
    const run = taskDetail(w.db, task.id).runs.filter((x: Row) => x.stage === 'work').at(-1);
    assert.deepEqual([run.profile_id, run.model], [s.other.id, 'fake-haiku']);
  } finally {
    w.cleanup();
  }
});

test('작업자 바꾸기: 프로필만 주면 그 프로필의 모델, 주지 않으면 그대로', async () => {
  const w = world({ verify: ['true'], max_review_rounds: 2 });
  try {
    const s = setup(w);
    const a = await reviewLimited(w, s.worker.id, 'a');
    w.db.run("UPDATE tasks SET model = 'pinned' WHERE id = ?", a.task.id);
    resolveInbox(w.db, a.inbox.id, 'another_round', undefined, 'user:test', { profile: s.other.id });
    assert.deepEqual([getTask(w.db, a.task.id).profile_id, getTask(w.db, a.task.id).model], [s.other.id, null]);

    const b = await reviewLimited(w, s.worker.id, 'b');
    w.db.run("UPDATE tasks SET model = 'pinned' WHERE id = ?", b.task.id);
    const rb = resolveInbox(w.db, b.inbox.id, 'another_round', undefined, 'user:test');
    assert.deepEqual([getTask(w.db, b.task.id).profile_id, getTask(w.db, b.task.id).model], [s.worker.id, 'pinned']);
    assert.doesNotMatch(rb.outcome, /작업자를/);
  } finally {
    w.cleanup();
  }
});

test('머리: 교훈 요청에 나온 작업 · 지적이, 대화 요청에 대화 제목이 붙고, 지워진 작업이어도 오류가 없다', () => {
  const w = world({ verify: ['true'] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: '원래 작업', body: '할 일' }, 't');
    const lesson = addLesson(w.db, { scope: 'project', project: 'demo', kind: 'pitfall', text: '테스트를 지우지 않는다', cue: '테스트', evidence: 'x', source: 't' }, 't')!;
    w.db.run("INSERT INTO findings (id, task_id, round, severity, text, created_at) VALUES ('f_1', ?, 1, 'blocking', '테스트를 지웠음', ?)", task.id, now());
    w.db.run('UPDATE lessons SET origin_task_id = ? WHERE id = ?', task.id, lesson.id);
    w.db.run('INSERT INTO lesson_origins (lesson_id, task_id, finding_id, created_at) VALUES (?,?,?,?)', lesson.id, task.id, 'f_1', now());
    w.db.run('INSERT INTO lesson_origins (lesson_id, task_id, finding_id, created_at) VALUES (?,?,?,?)', lesson.id, 't_gone', null, now());
    const id = addInbox(w.db, { kind: 'lesson_guard', project_id: w.project.id, title: '가드 후보', payload: { lesson_id: lesson.id }, options: [{ id: 'keep', label: '그대로 둠', effect: 'x' }, { id: 'guard_task', label: '작업으로', effect: 'x' }] }, 't')!;
    const i = item(w, id);
    assert.equal(i.origin.type, 'lesson');
    assert.equal(i.origin.lesson.text, '테스트를 지우지 않는다');
    const first = i.origin.lesson.origins.find((x: Row) => x.task_id === task.id);
    assert.equal(first.title, '원래 작업');
    assert.equal(first.finding, '테스트를 지웠음');
    assert.equal(i.origin.lesson.origins.find((x: Row) => x.task_id === 't_gone').deleted, true);
    // 새 작업이 올라가는 선택지에는 맡을 프로필
    assert.match(opt(i, 'guard_task').next.text, /worker/);
    assert.equal(opt(i, 'guard_task').next.worker_changeable, true);

    const { account: nat } = addAccount(w.db, { name: 'nat', runner: 'native', provider: 'fake' }, 't');
    const chat = addProfile(w.db, { name: 'chatter', runner: 'native', account: nat.id, model: 'f-model' }, 't');
    const sess = createSession(w.db, { profile: chat.id, project: 'demo', title: '설계 대화' }, 't');
    const q = addInbox(w.db, { kind: 'user_question', session_id: sess.id, project_id: w.project.id, title: '질문: 어느 쪽?', options: [{ id: 'answer', label: '답하기', effect: 'x' }] }, 't')!;
    const qi = item(w, q);
    assert.equal(qi.origin.type, 'session');
    assert.equal(qi.origin.session.id, sess.id);
    assert.equal(qi.origin.project.name, 'demo');
    assert.equal(opt(qi, 'answer').next.runs_model, true);
    assert.match(opt(qi, 'answer').next.text, /chatter · native · f-model/);

    // 지워진 작업을 가리키는 결과 · 묶인 작업
    const gone = addInbox(w.db, { kind: 'task_proposal', project_id: w.project.id, title: '옛 제안', options: [{ id: 'approve', label: '큐에', effect: 'x' }] }, 't')!;
    w.db.run(`UPDATE inbox SET status='resolved', resolution='approve', resolved_at=?, outcome_refs='{"task_id":"t_gone"}' WHERE id = ?`, now(), gone);
    const orphan = addInbox(w.db, { kind: 'merge_approval', task_id: task.id, project_id: w.project.id, title: '반영', options: [{ id: 'approve', label: '승인', effect: 'x' }] }, 't')!;
    w.db.run('PRAGMA foreign_keys = OFF');
    w.db.run("UPDATE inbox SET task_id = 't_deleted' WHERE id = ?", orphan);
    const rows = listInbox(w.db, { status: 'all' });
    const o = rows.find((r) => r.id === orphan)!;
    assert.equal(o.origin.task.deleted, true);
    assert.match(o.origin.line, /지워짐/);
    assert.ok(rows.find((r) => r.id === gone));
  } finally {
    w.cleanup();
  }
});

test('방금 처리한 것: 결과 줄 · 작업의 지금 상태와 함께 나오고, 치우면 빠진다', async () => {
  const w = world({ verify: ['true'], max_review_rounds: 2 });
  try {
    const s = setup(w);
    const { task, inbox } = await reviewLimited(w, s.worker.id);
    assert.equal(listInbox(w.db, { status: 'recent' }).length, 0);
    resolveInbox(w.db, inbox.id, 'another_round', undefined, 'user:test');
    let recent = listInbox(w.db, { status: 'recent' });
    assert.equal(recent.length, 1);
    assert.match(recent[0]!.outcome, /작업자에게 되돌림/);
    assert.equal(recent[0]!.task_now.status, 'queued');
    assert.ok(recent[0]!.origin.task);
    await w.engine.drain();
    recent = listInbox(w.db, { status: 'recent' });
    assert.equal(recent[0]!.task_now.status, 'done', '작업이 진행되면 지금 상태가 따라 바뀐다');
    // 하루가 지난 것은 빠진다
    w.db.run('UPDATE inbox SET resolved_at = ? WHERE id = ?', now() - 25 * 3600_000, inbox.id);
    assert.equal(listInbox(w.db, { status: 'recent' }).length, 0);
    w.db.run('UPDATE inbox SET resolved_at = ? WHERE id = ?', now(), inbox.id);
    // 치우기(HTTP)
    const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
    try {
      const { port } = await app.listen();
      const res = await fetch(`http://127.0.0.1:${port}/api/inbox/${inbox.id}/dismiss`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      assert.equal(res.status, 200);
      const rows = (await (await fetch(`http://127.0.0.1:${port}/api/inbox?status=recent`)).json()) as Row[];
      assert.equal(rows.length, 0);
      const resolved = (await (await fetch(`http://127.0.0.1:${port}/api/inbox?status=resolved`)).json()) as Row[];
      assert.ok(resolved.find((r) => r.id === inbox.id), '처리됨 목록에는 남는다');
      // 대기 중인 것은 치울 수 없다
      const p = addInbox(w.db, { kind: 'lesson_revert', title: 'x', options: [{ id: 'keep', label: 'k', effect: 'x' }] }, 't')!;
      assert.throws(() => dismissInbox(w.db, p, 'u'), /처리/);
    } finally {
      await app.close();
    }
    // 작업 상세에도 답한 요청이 결과 줄과 함께
    const d = taskDetail(w.db, task.id);
    assert.match(d.inbox[0].outcome, /작업자에게 되돌림/);
    assert.ok(d.inbox[0].origin);
  } finally {
    w.cleanup();
  }
});

test('CLI: inbox 목록의 작업 제목 칸 · show의 머리와 이어서 하는 쪽 · resolve --profile · dismiss', async () => {
  const w = world({ verify: ['true'], max_review_rounds: 2 });
  try {
    const s = setup(w);
    const { task, inbox } = await reviewLimited(w, s.worker.id);
    const list = cli(w.db.home, 'inbox');
    assert.equal(list.code, 0, list.out);
    assert.match(list.out, /로그인 화면 고치기/);
    const show = cli(w.db.home, 'inbox', 'show', inbox.id);
    assert.equal(show.code, 0, show.out);
    assert.match(show.out, /하는 일: .*로그인 화면의 오류 문구 고치기/);
    assert.match(show.out, /작업자 fixer · fake · fake-opus/);
    assert.match(show.out, /검토자 anti-review/);
    assert.match(show.out, /리뷰 2\/2회차/);
    assert.match(show.out, /→ .*fixer.*다시 고칩니다/);
    const bad = cli(w.db.home, 'inbox', 'resolve', inbox.id, 'another_round', '--profile', 'anti-review');
    assert.notEqual(bad.code, 0);
    const ok = cli(w.db.home, 'inbox', 'resolve', inbox.id, 'another_round', '--profile', 'fixer-2', '--model', 'fake-x');
    assert.equal(ok.code, 0, ok.out);
    assert.match(ok.out, /작업자를 fixer → fixer-2/);
    assert.equal(getTask(w.db, task.id).profile_id, s.other.id);
    const list2 = cli(w.db.home, 'inbox');
    assert.match(list2.out, /방금 처리한 것/);
    const dis = cli(w.db.home, 'inbox', 'dismiss', inbox.id);
    assert.equal(dis.code, 0, dis.out);
    assert.equal(listInbox(w.db, { status: 'recent' }).length, 0);
  } finally {
    w.cleanup();
  }
});

test('새 작업이 올라가는 선택지(가드 만들기): 맡을 프로필을 보이고, 바꿔 올리면 그 프로필 · 모델로 만든다', () => {
  const w = world({ verify: ['true'] });
  try {
    const s = setup(w);
    const lesson = addLesson(w.db, { scope: 'project', project: 'demo', kind: 'pitfall', text: '빈 입력을 막는다', cue: '입력', evidence: 'x', source: 't' }, 't')!;
    const mk = () => addInbox(w.db, { kind: 'lesson_guard', project_id: w.project.id, title: '가드 후보', payload: { lesson_id: lesson.id }, options: [{ id: 'keep', label: '그대로 둠', effect: 'x' }, { id: 'guard_task', label: '작업으로', effect: 'x' }] }, 't')!;
    const id = mk();
    const i = item(w, id);
    assert.equal(opt(i, 'keep').next.runs_model, false);
    assert.match(opt(i, 'guard_task').next.text, /새 작업을 큐에 올리고 작업자 worker/);
    assert.match(opt(i, 'guard_task').next.text, /검토자 anti-review/);
    assert.throws(() => resolveInbox(w.db, id, 'guard_task', undefined, 'user:test', { profile: 'anti-review' }), /리뷰어/);
    assert.equal(item(w, id).status, 'pending');
    assert.throws(() => resolveInbox(w.db, id, 'keep', undefined, 'user:test', { profile: 'fixer-2' }), /작업자/);
    const r = resolveInbox(w.db, id, 'guard_task', undefined, 'user:test', { profile: 'fixer-2', model: 'fake-mini' });
    assert.match(r.outcome, /작업자 fixer-2\(fake-mini\)로 골라 올림/);
    const t = getTask(w.db, r.outcome_refs.task_id);
    assert.deepEqual([t.profile_id, t.model], [s.other.id, 'fake-mini']);
  } finally {
    w.cleanup();
  }
});

test('native 작업: 같은 프로필로 모델만 바꿔 다시 맡기면 이어 쓰는 세션 · 다음 실행 · runs.model이 새 모델이다', async () => {
  const w = world({ verify: ['false'], max_attempts: 1 });
  try {
    const { account: macc } = addAccount(w.db, { name: 'native-acc', runner: 'native', provider: 'fake' }, 't');
    const prof = addProfile(w.db, { name: 'nat', runner: 'native', account: macc.id, model: 'fake-1', permission_mode: 'auto' }, 't');
    const seen = setFakeScript(macc.id, [{ text: '첫 시도 끝.' }, { text: '둘째 시도 끝.' }]).seen;
    const { task } = createTask(w.db, { project: 'demo', title: 'native 모델 바꾸기', body: '아무것도 안 해도 된다', profile: prof.id }, 'test');
    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).status, 'needs_user');
    const ib = listInbox(w.db).find((i) => i.task_id === task.id)!;
    assert.equal(ib.kind, 'attempts_exhausted');
    const firstRun = w.db.get("SELECT model FROM runs WHERE task_id = ? AND stage = 'work' ORDER BY started_at LIMIT 1", task.id)!;
    assert.equal(firstRun.model, 'fake-1');
    resolveInbox(w.db, ib.id, 'retry', undefined, 'user:test', { model: 'fake-2' });
    assert.equal(getTask(w.db, task.id).model, 'fake-2');
    await w.engine.drain();
    const runs = w.db.all("SELECT model FROM runs WHERE task_id = ? AND stage = 'work' ORDER BY started_at, rowid", task.id);
    assert.equal(runs.length, 2);
    assert.equal(runs[1]!.model, 'fake-2', 'runs.model이 새 모델');
    assert.equal(seen.length, 2);
    assert.deepEqual(seen.map((r) => r.model), ['fake-1', 'fake-2'], '두 번째 호출은 새 모델로');
    const sessions = w.db.all("SELECT model FROM sessions WHERE task_id = ? AND kind = 'task'", task.id);
    assert.deepEqual(sessions.map((s) => s.model), ['fake-2'], '세션을 새로 만들지 않고 이어 쓰며 모델만 바꾼다');
  } finally {
    w.cleanup();
  }
});

test('작업 제안: 프로필은 그대로 두고 모델만 골라 승인하면 제안된 프로필(프로젝트 기본이 아니라)로 만든다', () => {
  const w = world({ verify: ['true'] });
  try {
    const s = setup(w);
    const mk = (payload: Row) => addInbox(w.db, { kind: 'task_proposal', project_id: w.project.id, title: '제안', payload, options: [{ id: 'approve', label: '큐에', effect: 'x' }, { id: 'reject', label: '버림', effect: 'x' }] }, 't')!;
    const a = resolveInbox(w.db, mk({ project_id: w.project.id, title: '제안된 작업', body: '본문', profile: 'fixer-2' }), 'approve', undefined, 'user:test', { model: 'fake-mini' });
    const ta = getTask(w.db, a.outcome_refs.task_id);
    assert.deepEqual([ta.profile_id, ta.model], [s.other.id, 'fake-mini']);
    // 프로젝트 기본 프로필이 없어도 제안된 프로필이 있으면 된다
    w.db.run('UPDATE projects SET default_profile_id = NULL WHERE id = ?', w.project.id);
    const b = resolveInbox(w.db, mk({ project_id: w.project.id, title: '제안된 작업 2', body: '본문 2', profile: s.worker.id }), 'approve', undefined, 'user:test', { model: 'fake-x' });
    const tb = getTask(w.db, b.outcome_refs.task_id);
    assert.deepEqual([tb.profile_id, tb.model], [s.worker.id, 'fake-x']);
  } finally {
    w.cleanup();
  }
});
