// 메모 · 추가 지시의 글쓴이(사용자 / 운영자)를 가려 싣는다(docs/tasks/x21-note-author.md).
// 운영자(CLI로 사람 대신 Iris를 부리는 AI)가 적은 글은 작업자 · 검토자에게 "사용자 결정"으로 가지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, fake, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addProfile, getProject, updateProject } from '../src/core/config.ts';
import { addComment, addInbox, askUser, createTask, getTask, listInbox, resolveInbox, retryTask, taskDetail } from '../src/core/tasks.ts';
import { noteAuthor, operatorDecisions, operatorSection, userDecisions, decisionsSection, OPERATOR_HEAD } from '../src/core/decisions.ts';
import { buildReviewPrompt, buildWorkPrompt } from '../src/engine/prompt.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
const OP_SECTION = '## 운영자 의견 (사용자 결정이 아님)';

function cli(w: World, args: string[], env: Record<string, string | undefined> = {}) {
  const e: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1', IRIS_ACTOR: undefined, ...env };
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  return spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', w.db.home], { encoding: 'utf8', env: e as NodeJS.ProcessEnv });
}

/** 확인 대기(리뷰 상한)에 선 작업 하나를 엔진 없이 만든다. */
function limited(w: World, title: string): { task: Row; item: Row } {
  const { task } = createTask(w.db, { project: 'demo', title, body: '본문' }, 'test');
  w.db.run("UPDATE tasks SET status = 'running', stage = 'review', feedback = '독립 리뷰(1회차)에서 막는 결함' WHERE id = ?", task.id);
  askUser(w.db, getTask(w.db, task.id), { kind: 'review_limit', title: '상한', body: '', reason: '상한', options: [{ id: 'another_round', label: '한 번 더 고치기', effect: '설명.' }] });
  return { task, item: listInbox(w.db).find((i) => i.task_id === task.id)! };
}

test('noteAuthor: user: → 사용자, operator: → 운영자, 예전 "[운영자]"로 시작하는 사용자 글 → 운영자, 그 밖 → other', () => {
  assert.equal(noteAuthor('user:cli', '그냥 지시'), 'user');
  assert.equal(noteAuthor('user:web', '그냥 지시'), 'user');
  assert.equal(noteAuthor('user:discord:123', '그냥'), 'user');
  assert.equal(noteAuthor('operator:cli', '그냥'), 'operator');
  assert.equal(noteAuthor('user:cli', '[운영자] 이렇게 한다'), 'operator');
  assert.equal(noteAuthor('user:cli', '  [운영자]이렇게'), 'operator');
  assert.equal(noteAuthor('supervisor:sup', '[운영자] 감독 글'), 'other', '감독 글은 바꾸지 않는다');
  assert.equal(noteAuthor('worker:worker', '지시'), 'other');
});

test('CLI iris task say: --as operator · IRIS_ACTOR=operator → operator:cli, 주지 않으면 user:cli, 그 밖의 값은 오류', () => {
  const w = world();
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 'say', body: '본문' }, 'test');
    const authorOf = (body: string) => w.db.get('SELECT author FROM comments WHERE task_id = ? AND body = ?', task.id, body)?.author;
    let r = cli(w, ['task', 'say', task.id, '운영자 글', '--as', 'operator']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(authorOf('운영자 글'), 'operator:cli');
    r = cli(w, ['task', 'say', task.id, '환경 변수 글'], { IRIS_ACTOR: 'operator' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(authorOf('환경 변수 글'), 'operator:cli');
    r = cli(w, ['task', 'say', task.id, '사용자 글']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(authorOf('사용자 글'), 'user:cli');
    r = cli(w, ['task', 'say', task.id, '플래그가 이긴다', '--as', 'user'], { IRIS_ACTOR: 'operator' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(authorOf('플래그가 이긴다'), 'user:cli');
    r = cli(w, ['task', 'say', task.id, '틀린 값', '--as', 'foo']);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr + r.stdout, /--as/);
    assert.equal(authorOf('틀린 값'), undefined, '오류면 저장하지 않는다');
    r = cli(w, ['task', 'say', task.id, '틀린 환경'], { IRIS_ACTOR: 'bot' });
    assert.notEqual(r.status, 0);
    assert.equal(authorOf('틀린 환경'), undefined);
  } finally {
    w.cleanup();
  }
});

test('CLI inbox resolve · task retry --note에 --as operator를 주면 operator:cli로 기록되고 운영자 머리로 피드백에 붙는다', () => {
  const w = world();
  try {
    const a = limited(w, 'resolve');
    let r = cli(w, ['inbox', 'resolve', a.item.id, 'another_round', '--note', '범위를 줄여 본다', '--as', 'operator']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(w.db.get('SELECT resolved_by FROM inbox WHERE id = ?', a.item.id)!.resolved_by, 'operator:cli');
    assert.ok(getTask(w.db, a.task.id).feedback.startsWith(`${OPERATOR_HEAD}범위를 줄여 본다`));

    const b = limited(w, 'retry');
    r = cli(w, ['task', 'retry', b.task.id, '--note', '다시 해 본다'], { IRIS_ACTOR: 'operator' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(getTask(w.db, b.task.id).feedback, `${OPERATOR_HEAD}다시 해 본다`);

    const c = limited(w, 'bad');
    r = cli(w, ['inbox', 'resolve', c.item.id, 'another_round', '--note', 'x', '--as', 'admin']);
    assert.notEqual(r.status, 0);
    assert.equal(w.db.get('SELECT status FROM inbox WHERE id = ?', c.item.id)!.status, 'pending');
  } finally {
    w.cleanup();
  }
});

test('확인함: 운영자로 another_round를 메모와 함께 고르면 피드백에 운영자 머리로 붙고 "사용자 결정: "으로는 붙지 않는다', () => {
  const w = world();
  try {
    const { task, item } = limited(w, 'op');
    const r = resolveInbox(w.db, item.id, 'another_round', '타이머는 걷어 낸다', 'operator:cli');
    const t = getTask(w.db, task.id);
    assert.ok(t.feedback.startsWith(`${OPERATOR_HEAD}타이머는 걷어 낸다`), t.feedback);
    assert.doesNotMatch(t.feedback, /사용자 결정: /);
    assert.match(t.status_reason, /운영자 의견/);
    assert.doesNotMatch(t.status_reason, /사용자 결정/);
    assert.match(r.outcome, /운영자 의견을 작업자에게 전달/);
    assert.equal(r.note_author, 'operator');
    const d = taskDetail(w.db, task.id);
    assert.deepEqual(d.next_run.decisions, []);
    assert.deepEqual(d.next_run.operator_notes, ['타이머는 걷어 낸다']);
    const wp = buildWorkPrompt({ task: t, project: getProject(w.db, w.project.id)!, profile: w.worker, lessons: [], comments: [], isGit: true });
    assert.match(wp, /운영자 의견\(사용자 결정 아님\): 타이머는 걷어 낸다/);
    assert.doesNotMatch(wp, /사용자 결정: 타이머/);

    // 사용자로 고르면 지금과 같다.
    const u = limited(w, 'user');
    resolveInbox(w.db, u.item.id, 'another_round', '사용자 메모', 'user:cli');
    assert.ok(getTask(w.db, u.task.id).feedback.startsWith('사용자 결정: 사용자 메모'));
    assert.match(getTask(w.db, u.task.id).status_reason, /사용자 결정/);
  } finally {
    w.cleanup();
  }
});

test('retry --note: 운영자면 운영자 머리를 붙여 피드백에, 사용자면 지금처럼 메모 그대로', () => {
  const w = world();
  try {
    const a = limited(w, 'r1');
    retryTask(w.db, a.task.id, '운영자 메모', 'operator:cli');
    assert.equal(getTask(w.db, a.task.id).feedback, `${OPERATOR_HEAD}운영자 메모`);
    const b = limited(w, 'r2');
    retryTask(w.db, b.task.id, '사용자 메모', 'user:cli');
    assert.equal(getTask(w.db, b.task.id).feedback, '사용자 메모');
  } finally {
    w.cleanup();
  }
});

test('작업 지시문: 사용자 코멘트는 "사용자 추가 지시"에, 운영자 코멘트(예전 "[운영자]" 글 포함)는 "운영자 의견" 절에만', () => {
  const w = world();
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 'wp', body: '본문' }, 'test');
    addComment(w.db, task.id, '사용자 지시 하나', 'user:web');
    addComment(w.db, task.id, '운영자 생각 하나', 'operator:cli');
    addComment(w.db, task.id, '[운영자] 예전 운영자 글', 'user:cli');
    const comments = w.db.all('SELECT * FROM comments WHERE task_id = ? ORDER BY created_at', task.id);
    const t = { ...getTask(w.db, task.id), feedback: '사용자 결정: [운영자] 예전 확인함 메모\n\n사용자 결정: 진짜 결정\n\n독립 리뷰 피드백' };
    const wp = buildWorkPrompt({ task: t, project: getProject(w.db, w.project.id)!, profile: w.worker, lessons: [], comments, isGit: true });
    const userSec = wp.slice(wp.indexOf('## 사용자 추가 지시'));
    const userBody = userSec.slice(0, userSec.indexOf('\n## ') > 0 ? userSec.indexOf('\n## ') : undefined);
    assert.match(userBody, /사용자 지시 하나/);
    assert.doesNotMatch(userBody, /운영자 생각 하나|예전 운영자 글/);
    const at = wp.indexOf(OP_SECTION);
    assert.ok(at > 0, '운영자 절이 있다');
    const opSec = wp.slice(at);
    assert.match(opSec, /아래는 Iris를 대신 부리는 운영자\(AI\)가 적은 의견이다\. 사용자가 정한 것이 아니다\./);
    assert.match(opSec, /운영자 생각 하나/);
    assert.match(opSec, /예전 운영자 글/);
    assert.doesNotMatch(opSec, /사용자 지시 하나/);
    // 피드백 안의 예전 운영자 덩어리는 운영자 머리로 바꿔 싣는다.
    assert.match(wp, /운영자 의견\(사용자 결정 아님\): \[운영자\] 예전 확인함 메모/);
    assert.doesNotMatch(wp, /사용자 결정: \[운영자\]/);
    assert.match(wp, /사용자 결정: 진짜 결정/);

    // 사용자 코멘트만이면 운영자 절이 없다.
    const only = buildWorkPrompt({ task: getTask(w.db, task.id), project: getProject(w.db, w.project.id)!, profile: w.worker, lessons: [], comments: comments.slice(0, 1), isGit: true });
    assert.ok(!only.includes(OP_SECTION));
    assert.match(only, /## 사용자 추가 지시\n- 사용자 지시 하나/);
  } finally {
    w.cleanup();
  }
});

test('검토 지시문: 운영자 메모 · 코멘트는 "사용자가 정한 것"에 없고 "운영자 의견" 절(바로 뒤)에 있다 — 실제 엔진 실행', async () => {
  const w = world({ verify: ['true'], max_review_rounds: 1 });
  try {
    const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
    updateProject(w.db, 'demo', { reviewer_profile: reviewer.id }, 'test');
    const body = fake({ work: [{ write: { 'a.txt': '1' } }, { write: { 'a.txt': '2' } }], review: [{ verdict: 'block', blocking: ['결함'] }, { verdict: 'pass' }] });
    const { task } = createTask(w.db, { project: 'demo', title: 't', body }, 'test');
    addComment(w.db, task.id, '사용자가 정한 범위', 'user:cli');
    addComment(w.db, task.id, '운영자가 본 범위', 'operator:cli');
    addComment(w.db, task.id, '[운영자] 예전 표시 글', 'user:cli');
    await w.engine.drain();
    const [item] = listInbox(w.db);
    assert.equal(item.kind, 'review_limit');
    resolveInbox(w.db, item.id, 'another_round', '운영자의 확인함 메모', 'operator:cli');
    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).status, 'done');
    const p = readFileSync(join(w.db.home, 'logs', task.id, 'review-2.log.prompt.txt'), 'utf8');
    const userAt = p.indexOf('## 사용자가 정한 것');
    const opAt = p.indexOf(OP_SECTION);
    assert.ok(userAt > 0 && opAt > userAt, '운영자 절은 사용자 절 뒤');
    const userSec = p.slice(userAt, opAt);
    assert.match(userSec, /사용자가 정한 범위/);
    assert.doesNotMatch(userSec, /운영자가 본 범위|예전 표시 글|운영자의 확인함 메모/);
    const next = p.indexOf('\n## ', opAt + 1);
    const opSec = p.slice(opAt, next);
    assert.match(opSec, /아래는 운영자\(AI\)의 의견이다\. 사용자 결정이 아니므로, 이 의견과 어긋난다는 이유로 지적을 거두지 않는다\. 막는 결함의 기준은 그대로다\./);
    assert.match(opSec, /운영자가 본 범위/);
    assert.match(opSec, /예전 표시 글/);
    assert.match(opSec, /운영자의 확인함 메모/);
    assert.ok(p.indexOf('## 출력') > opAt, '출력 형식은 맨 뒤');
    assert.ok(p.trimEnd().endsWith('```'));
  } finally {
    w.cleanup();
  }
});

test('검토 지시문: 운영자 것이 없으면 운영자 절이 없고, 둘 다 없으면 두 절 모두 없다', () => {
  const w = world();
  try {
    const project = getProject(w.db, w.project.id)!;
    const { task } = createTask(w.db, { project: 'demo', title: 'rv', body: '본문' }, 'test');
    const base = { task: getTask(w.db, task.id), project, reviewer: w.worker, diff: '', stat: '', open: [], round: 1, evidence: [] };
    const none = buildReviewPrompt({ ...base, decisions: decisionsSection(userDecisions(w.db, task.id)).text, operator: operatorSection(operatorDecisions(w.db, task.id)).text });
    assert.ok(!none.includes('## 사용자가 정한 것'));
    assert.ok(!none.includes(OP_SECTION));
    addComment(w.db, task.id, '사용자 것', 'user:web');
    const onlyUser = buildReviewPrompt({ ...base, decisions: decisionsSection(userDecisions(w.db, task.id)).text, operator: operatorSection(operatorDecisions(w.db, task.id)).text });
    assert.ok(onlyUser.includes('## 사용자가 정한 것'));
    assert.ok(!onlyUser.includes(OP_SECTION));
    addComment(w.db, task.id, '운영자 것', 'operator:cli');
    const ops = operatorDecisions(w.db, task.id);
    assert.equal(ops.length, 1);
    assert.equal(userDecisions(w.db, task.id).length, 1);
    // 길이 상한은 decisionsSection과 같다: 오래된 것부터 뺀다.
    const many = Array.from({ length: 50 }, (_, i) => ({ text: `의견 ${i} ${'가'.repeat(200)}` }));
    const s = operatorSection(many);
    assert.ok(s.dropped > 0);
    assert.match(s.text!, /의견 49/);
    assert.doesNotMatch(s.text!, /의견 0 /);
  } finally {
    w.cleanup();
  }
});

test('작업 상세(API · iris task show)에 줄마다 글쓴이(사용자 / 운영자)가 보이고, 운영자 것이 있으면 절 이름이 사실대로다', () => {
  const w = world();
  try {
    const { task, item } = limited(w, 'show');
    resolveInbox(w.db, item.id, 'another_round', '운영자 메모입니다', 'operator:cli');
    addComment(w.db, task.id, '사용자 코멘트입니다', 'user:cli');
    addComment(w.db, task.id, '운영자 코멘트입니다', 'operator:cli');
    const d = taskDetail(w.db, task.id);
    assert.deepEqual(d.next_run.operator_notes, ['운영자 메모입니다']);
    assert.deepEqual(d.next_run.comments.map((c: Row) => [c.body, c.note_author]), [['사용자 코멘트입니다', 'user'], ['운영자 코멘트입니다', 'operator']]);
    assert.deepEqual(d.comments.map((c: Row) => c.note_author), ['user', 'operator']);
    assert.equal(d.inbox.find((i: Row) => i.id === item.id).note_author, 'operator');

    const r = cli(w, ['task', 'show', task.id]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /다음 작업 실행에 실릴 사용자 결정 · 운영자 의견 · 추가 지시/);
    assert.match(r.stdout, /\[운영자\] 운영자 의견\(사용자 결정 아님\): 운영자 메모입니다/);
    assert.match(r.stdout, /\[사용자\] 추가 지시: 사용자 코멘트입니다/);
    assert.match(r.stdout, /\[운영자\] 추가 지시: 운영자 코멘트입니다/);

    const s = cli(w, ['inbox', 'show', item.id]);
    assert.equal(s.status, 0, s.stderr);
    assert.match(s.stdout, /메모 \[운영자\]: 운영자 메모입니다/);
  } finally {
    w.cleanup();
  }
});

test('CLI: IRIS_ACTOR가 빈 문자열이면 user로 넘기지 않고 오류(환경 변수가 없을 때만 user)', () => {
  const w = world();
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 'empty env', body: '본문' }, 'test');
    const r = cli(w, ['task', 'say', task.id, '빈 환경'], { IRIS_ACTOR: '' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr + r.stdout, /IRIS_ACTOR/);
    assert.equal(w.db.get('SELECT author FROM comments WHERE task_id = ? AND body = ?', task.id, '빈 환경'), undefined);
  } finally {
    w.cleanup();
  }
});

test('확인함에서 새 작업을 올리는 선택지(작업 제안 · 흔들린 시험 · 가드 작업): 운영자 메모는 "운영자 의견" 절로, 사용자 메모는 지금처럼 "사용자 추가 지시"로', () => {
  const w = world();
  try {
    const lesson = w.db.get('SELECT id FROM lessons LIMIT 1');
    const cases: { kind: string; choice: string; payload: Row; project: boolean }[] = [
      { kind: 'task_proposal', choice: 'approve', payload: { project_id: w.project.id, title: '제안된 일', body: '제안 본문' }, project: true },
      { kind: 'flaky_test', choice: 'fix_task', payload: { test: 't1', command: 'npm test', count: 3, tasks: [] }, project: true },
      { kind: 'lesson_guard', choice: 'guard_task', payload: { lesson_id: lesson?.id ?? 'l_none', failure: '실패' }, project: true },
    ];
    for (const [n, c] of cases.entries()) {
      for (const who of ['operator', 'user'] as const) {
        const id = addInbox(w.db, { kind: c.kind, project_id: w.project.id, title: `${c.kind} ${who} ${n}`, payload: { ...c.payload, title: `${c.kind} ${who}`, test: `${c.kind}-${who}` }, options: [{ id: c.choice, label: 'x', effect: 'x' }] }, 't')!;
        const actor = who === 'operator' ? 'operator:cli' : 'user:cli';
        const r = resolveInbox(w.db, id, c.choice, `${who} 메모 ${c.kind}`, actor);
        const t = getTask(w.db, r.outcome_refs.task_id);
        assert.ok(t, `${c.kind}: 작업이 생긴다`);
        if (who === 'operator') {
          assert.ok(!t.body.includes('## 사용자 추가 지시'), `${c.kind}: 운영자 메모가 사용자 추가 지시로 가면 안 된다`);
          assert.match(t.body, new RegExp(`${OP_SECTION.replace(/[()]/g, '\\$&')}[\\s\\S]*operator 메모 ${c.kind}`));
        } else {
          assert.match(t.body, new RegExp(`## 사용자 추가 지시\\nuser 메모 ${c.kind}`));
          assert.ok(!t.body.includes(OP_SECTION));
        }
      }
    }
    // 예전 방식: user:cli로 "[운영자]"를 붙여 적은 메모도 운영자 의견으로.
    const id = addInbox(w.db, { kind: 'task_proposal', project_id: w.project.id, title: '예전', payload: { project_id: w.project.id, title: '예전 제안', body: '본문' }, options: [{ id: 'approve', label: 'x', effect: 'x' }] }, 't')!;
    const t = getTask(w.db, resolveInbox(w.db, id, 'approve', '[운영자] 예전 메모', 'user:cli').outcome_refs.task_id);
    assert.ok(!t.body.includes('## 사용자 추가 지시'));
    assert.ok(t.body.includes(OP_SECTION));
  } finally {
    w.cleanup();
  }
});
