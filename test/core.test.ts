import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { world, tmp, gitIn, fake } from './helpers.ts';
import { openDb } from '../src/core/db.ts';
import { resolveHome, globToRegExp } from '../src/core/util.ts';
import { addAccount, updateAccount, removeAccount, listAccounts, addProfile, updateProfile, listProfiles, addProject, updateProject, setAccountState, clearAccountState, removeProfile } from '../src/core/config.ts';
import { createTask, transition, addLesson, summary, getTask } from '../src/core/tasks.ts';
import { selectTaskLessons } from '../src/core/learning.ts';
import { parseCron, nextRun, addSchedule, fireDueSchedules } from '../src/core/schedules.ts';
import { listEvents } from '../src/core/events.ts';
import { ensureShims, workerEnv } from '../src/engine/guard.ts';
import { sh } from '../src/engine/exec.ts';
import { classifyFailure, parseReset } from '../src/engine/runners/types.ts';
import { parseVerdict } from '../src/engine/prompt.ts';
import { chunk } from '../src/engine/notify.ts';
import { updateSettings, getSettings } from '../src/core/settings.ts';

test('시험 실행은 운영 홈을 열 수 없다', () => {
  assert.throws(() => resolveHome(join(homedir(), '.iris')), /운영 홈/);
  const saved = process.env.IRIS_HOME;
  delete process.env.IRIS_HOME;
  try {
    assert.throws(() => openDb(), /운영 홈/);
  } finally {
    if (saved !== undefined) process.env.IRIS_HOME = saved;
  }
});

test('계정: 이름을 바꿔도 ID와 참조는 그대로이고 다른 레코드를 건드리지 않는다', () => {
  const w = world();
  try {
    const before = listProfiles(w.db)[0];
    const { account } = updateAccount(w.db, 'acc-main', { name: '새 이름' }, 'user:test');
    assert.equal(account.id, w.account.id);
    assert.equal(account.name, '새 이름');
    assert.deepEqual(listProfiles(w.db)[0], before, '프로필은 한 글자도 바뀌지 않는다');
    assert.equal(listAccounts(w.db)[0].used_by[0].name, 'worker', '이 계정을 쓰는 곳이 보인다');
    const ev = listEvents(w.db).filter((e) => e.type === 'account.updated');
    assert.equal(ev.length, 1);
    assert.deepEqual(ev[0].data.changes.name, { from: 'acc-main', to: '새 이름' });
    assert.equal(updateAccount(w.db, '새 이름', { name: '새 이름' }, 'user:test').account.name, '새 이름');
    assert.equal(listEvents(w.db).filter((e) => e.type === 'account.updated').length, 1, '같은 값 재저장은 기록을 남기지 않는다');
  } finally {
    w.cleanup();
  }
});

test('계정: 삭제는 실제 삭제이고, 쓰는 곳이 있으면 영향 범위를 알리고 거부한다. 다른 계정을 추가해도 되살아나지 않는다', () => {
  const w = world();
  try {
    assert.throws(() => removeAccount(w.db, 'acc-main', 'user:test'), /쓰는 프로필이 있습니다: worker/);
    const { account: b } = addAccount(w.db, { name: 'b', runner: 'fake' }, 'user:test');
    setAccountState(w.db, b.id, '*', { status: 'limited', reason: '시험' }, 'user:test');
    removeAccount(w.db, 'b', 'user:test');
    assert.equal(w.db.get('SELECT count(*) AS n FROM accounts WHERE id = ?', b.id)!.n, 0);
    assert.equal(w.db.get('SELECT count(*) AS n FROM account_states WHERE account_id = ?', b.id)!.n, 0, '상태도 함께 지워진다');
    addAccount(w.db, { name: 'c', runner: 'fake' }, 'user:test');
    assert.deepEqual(listAccounts(w.db).map((a) => a.name).sort(), ['acc-main', 'c']);
  } finally {
    w.cleanup();
  }
});

test('계정: 같은 실제 계정·같은 로그인 폴더를 두 번 등록하면 경고한다', () => {
  const w = world();
  try {
    const dir = tmp('cfg');
    assert.deepEqual(addAccount(w.db, { name: 'c1', runner: 'claude', config_dir: dir, identity: 'org-1/user-9' }, 't').warnings, []);
    const r = addAccount(w.db, { name: 'c2', runner: 'claude', config_dir: dir, identity: 'org-1/user-9' }, 't');
    assert.equal(r.warnings.length, 2);
    assert.match(r.warnings[0]!, /실제 계정 ID가 같습니다/);
    assert.match(r.warnings[1]!, /같은 설정 폴더/);
    assert.throws(() => addAccount(w.db, { name: 'c1', runner: 'claude' }, 't'), /이미 있습니다/);
    rmSync(dir, { recursive: true });
  } finally {
    w.cleanup();
  }
});

test('계정 상태: 사유 없는 전이는 저장하지 않는다', () => {
  const w = world();
  try {
    assert.throws(() => setAccountState(w.db, w.account.id, '*', { status: 'limited', reason: ' ' }, 't'), /사유/);
    assert.throws(() => clearAccountState(w.db, w.account.id, null, '', 't'), /사유/);
    assert.throws(() => transition(w.db, createTask(w.db, { project: 'demo', title: 'x' }, 't').task.id, { status: 'done', reason: '', actor: 't' }), /사유/);
  } finally {
    w.cleanup();
  }
});

test('프로필: 실행기가 다른 계정은 저장할 때 거부한다(호출 전 호환 검증)', () => {
  const w = world();
  try {
    addAccount(w.db, { name: 'cx', runner: 'codex' }, 't');
    assert.throws(() => addProfile(w.db, { name: 'p2', runner: 'claude', account: 'cx' }, 't'), /codex 실행기용/);
    assert.throws(() => updateProfile(w.db, 'worker', { fallback_accounts: ['cx'] }, 't'), /codex 실행기용/);
    assert.throws(() => updateProfile(w.db, 'worker', { account: '없는계정' }, 't'), /찾을 수 없습니다/);
    assert.throws(() => removeProfile(w.db, 'worker', 't'), /쓰는 곳이 있습니다/);
  } finally {
    w.cleanup();
  }
});

test('작업 생성: 프로젝트 필수, 없는 담당자는 즉시 오류, 같은 작업은 두 번 만들지 않는다', () => {
  const w = world();
  try {
    assert.throws(() => createTask(w.db, { project: '', title: 'x' }, 't'), /프로젝트에 속해야/);
    assert.throws(() => createTask(w.db, { project: 'demo', title: 'x', profile: 'ghost' }, 't'), /프로필을\(를\) 찾을 수 없습니다: ghost/);
    const a = createTask(w.db, { project: 'demo', title: '같은 일', body: 'b' }, 't');
    const b = createTask(w.db, { project: 'demo', title: '같은 일', body: 'b' }, 't');
    assert.equal(a.duplicate, false);
    assert.equal(b.duplicate, true);
    assert.equal(b.task.id, a.task.id);
    assert.equal(createTask(w.db, { project: 'demo', title: '같은 일', body: 'b', force: true }, 't').duplicate, false);
    const k1 = createTask(w.db, { project: 'demo', title: 'k', key: 'release-1' }, 't');
    const k2 = createTask(w.db, { project: 'demo', title: '제목이 달라도', key: 'release-1' }, 't');
    assert.equal(k2.task.id, k1.task.id);
    assert.equal(summary(w.db).tasks.queued, 3);

    updateProject(w.db, 'demo', { default_profile: null }, 't');
    assert.throws(() => createTask(w.db, { project: 'demo', title: 'y' }, 't'), /담당 프로필이 없습니다/);
  } finally {
    w.cleanup();
  }
});

test('프로젝트: 없는 폴더·없는 브랜치·리뷰어=작업자는 거부한다', () => {
  const w = world();
  try {
    assert.throws(() => addProject(w.db, { name: 'x', path: '/no/such/dir' }, 't'), /폴더가 없습니다/);
    assert.throws(() => updateProject(w.db, 'demo', { base_branch: 'nope' }, 't'), /기준 브랜치가 없습니다/);
    assert.throws(() => updateProject(w.db, 'demo', { reviewer_profile: 'worker' }, 't'), /자기 리뷰 금지/);
    assert.throws(() => updateProject(w.db, 'demo', { merge_policy: 'yolo' }, 't'), /머지 정책/);
    gitIn(w.repo, 'branch', 'develop');
    assert.equal(updateProject(w.db, 'demo', { base_branch: 'develop', notify_webhook: 'https://example.invalid/hook/secret' }, 't').base_branch, 'develop');
    const ev = listEvents(w.db).filter((e) => e.type === 'project.updated').at(-1)!;
    assert.equal(JSON.stringify(ev.data).includes('secret'), false, '웹훅 주소는 기록에 남기지 않는다');
  } finally {
    w.cleanup();
  }
});

test('학습은 공통 → 프로필 → 프로젝트 → 프로젝트×프로필 순서로 적용되고 출처가 남는다', () => {
  const w = world();
  try {
    addLesson(w.db, { scope: 'project_profile', profile: 'worker', project: 'demo', text: 'D', source: 's' }, 't');
    addLesson(w.db, { scope: 'project', project: 'demo', text: 'C', source: 's' }, 't');
    addLesson(w.db, { scope: 'profile', profile: 'worker', text: 'B', source: 's' }, 't');
    addLesson(w.db, { scope: 'global', text: 'A', source: 's' }, 't');
    assert.equal(addLesson(w.db, { scope: 'global', text: 'A', source: 's' }, 't'), null, '같은 내용은 두 번 넣지 않는다');
    assert.throws(() => addLesson(w.db, { scope: 'profile', text: 'x', source: 's' }, 't'), /프로필이 필요/);
    const other = addProfile(w.db, { name: 'other', runner: 'fake' }, 't');
    assert.deepEqual(selectTaskLessons(w.db, w.project.id, w.worker.id, '').map((l) => l.text), ['A', 'B', 'C', 'D']);
    assert.deepEqual(selectTaskLessons(w.db, w.project.id, other.id, '').map((l) => l.text), ['A', 'C']);
  } finally {
    w.cleanup();
  }
});

test('일정: cron 해석과 다음 실행 시각', () => {
  assert.throws(() => parseCron('* * *'), /5칸/);
  assert.throws(() => parseCron('61 * * * *'), /범위/);
  const base = new Date(2026, 11, 1, 22, 31, 10).getTime();
  assert.equal(new Date(nextRun('*/15 * * * *', base)).getMinutes(), 45);
  const nine = new Date(nextRun('0 9 * * 1-5', base));
  assert.deepEqual([nine.getDate(), nine.getHours(), nine.getMinutes()], [2, 9, 0]);
  assert.equal(nextRun('@every 2h', base), base + 7_200_000);
  const sun = new Date(nextRun('30 8 * * 0', base));
  assert.equal(sun.getDay(), 0);
});

test('일정: 시각이 되면 작업을 한 번만 만들고, 밀린 회차를 몰아서 만들지 않는다', () => {
  const w = world();
  try {
    const s = addSchedule(w.db, { name: '매시 점검', project: 'demo', title: '점검', cron: '@every 1h' }, 't');
    assert.equal(fireDueSchedules(w.db, s.next_run_at - 1), 0);
    const late = s.next_run_at + 5 * 3_600_000;
    assert.equal(fireDueSchedules(w.db, late), 1);
    assert.equal(fireDueSchedules(w.db, late), 0);
    const t = w.db.get("SELECT * FROM tasks WHERE schedule_id = ?", s.id)!;
    assert.equal(t.created_by, 'schedule:매시 점검');
    assert.equal(w.db.get('SELECT next_run_at FROM schedules WHERE id = ?', s.id)!.next_run_at, late + 3_600_000);
  } finally {
    w.cleanup();
  }
});

test('작업자 환경: git push와 gh 공개 명령은 막히고, 운영 홈 변수는 넘어가지 않는다', async () => {
  const w = world();
  try {
    const origin = tmp('origin');
    gitIn(origin, 'init', '-q', '--bare');
    gitIn(w.repo, 'remote', 'add', 'origin', origin);
    ensureShims(w.db.home);
    process.env.IRIS_HOME_PROBE = 'leak';
    const env = workerEnv(w.db.home, w.repo);
    delete process.env.IRIS_HOME_PROBE;
    assert.equal(Object.keys(env).some((k) => k.startsWith('IRIS_')), false);

    const push = await sh('git push origin main', { cwd: w.repo, env });
    assert.equal(push.code, 97);
    assert.match(push.output, /막혀 있습니다/);
    const push2 = await sh('git -C . -c color.ui=never push origin main', { cwd: w.repo, env });
    assert.equal(push2.code, 97);
    assert.equal(gitIn(origin, 'branch', '--list'), '', '원격에 아무것도 올라가지 않았다');
    // 대리 스크립트를 피해 진짜 git을 직접 불러도 push URL이 막혀 있다.
    const real = await sh('/usr/bin/git push origin main 2>&1 || command git --exec-path >/dev/null', { cwd: w.repo, env });
    assert.match(real.output, /disabled|iris-blocks-push/);
    assert.equal(gitIn(origin, 'branch', '--list'), '');

    const ok = await sh('git status --short && git log --oneline | head -1', { cwd: w.repo, env });
    assert.equal(ok.code, 0, '다른 git 명령은 그대로 동작한다');
    const gh = await sh('gh pr create --title x', { cwd: w.repo, env });
    assert.equal(gh.code, 97);
    rmSync(origin, { recursive: true });
  } finally {
    w.cleanup();
  }
});

test('작업자가 실제로 push를 시도해도 원격은 그대로다(엔진 경유)', async () => {
  const w = world({ verify: ['true'] });
  try {
    const origin = tmp('origin');
    gitIn(origin, 'init', '-q', '--bare');
    gitIn(w.repo, 'remote', 'add', 'origin', origin);
    const { account } = addAccount(w.db, { name: 'sh', runner: 'shell', command: 'echo hi > made.txt; git add -A; git commit -qm x; git push origin HEAD:main; echo "push exit=$?"' }, 't');
    const p = addProfile(w.db, { name: 'pusher', runner: 'shell', account: account.id }, 't');
    ensureShims(w.db.home);
    const { task } = createTask(w.db, { project: 'demo', title: 'push 시도', profile: p.id }, 't');
    await w.engine.drain();
    const t = getTask(w.db, task.id);
    assert.equal(t.status, 'done');
    assert.match(t.result, /push exit=97/);
    assert.equal(gitIn(origin, 'branch', '--list'), '');
    rmSync(origin, { recursive: true });
  } finally {
    w.cleanup();
  }
});

test('실패 분류: 한도·인증·기타를 나누고 해제 시각을 읽는다', () => {
  assert.equal(classifyFailure('API Error: 429 rate_limit_error').cls, 'rate_limit');
  assert.equal(classifyFailure("You've hit your limit · resets 3pm").cls, 'rate_limit');
  assert.equal(classifyFailure('OAuth token has expired. Please run /login').cls, 'auth');
  assert.equal(classifyFailure('401 {"error":"invalid_grant"}').cls, 'auth');
  // 실제 claude CLI가 낸 문구(2026-12-01 실측)
  assert.equal(classifyFailure('Failed to authenticate: OAuth session expired and could not be refreshed').cls, 'auth');
  assert.equal(classifyFailure('authentication_failed').cls, 'auth');
  assert.equal(classifyFailure('TypeError: x is not a function').cls, 'error');
  const now = new Date(2026, 11, 1, 22, 0, 0).getTime();
  assert.equal(parseReset('Claude AI usage limit reached|1796137200'), 1796137200000);
  assert.equal(parseReset('try again in 5 minutes', now), now + 300_000);
  assert.equal(new Date(parseReset('resets 3pm', now)!).getHours(), 15);
  assert.equal(new Date(parseReset('resets 3pm', now)!).getDate(), 2, '이미 지난 시각이면 다음 날');
  assert.equal(parseReset('something else'), null);
});

test('리뷰 판정 해석: 형식이 맞을 때만 받아들인다', () => {
  assert.deepEqual(parseVerdict('본문\n```json\n{"verdict":"block","blocking":["a",{"text":"b"}],"resolved":["f_1"]}\n```'), { verdict: 'block', resolved: ['f_1'], blocking: ['a', 'b'], advisory: [] });
  assert.equal(parseVerdict('결론: {"verdict":"pass","advisory":[]}')?.verdict, 'pass');
  assert.equal(parseVerdict('LGTM!'), null);
  assert.equal(parseVerdict('```json\n{"verdict":"maybe"}\n```'), null);
});

test('알림 본문은 길이 한계에 맞춰 나누되 내용을 잃지 않는다', () => {
  const text = Array.from({ length: 300 }, (_, i) => `줄 ${i} ${'가'.repeat(20)}`).join('\n');
  const parts = chunk(text, 1900);
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.length <= 1900));
  assert.equal(parts.join('\n'), text);
  assert.deepEqual(chunk('x'.repeat(4000), 1900).map((p) => p.length), [1900, 1900, 200]);
});

test('보호 경로 glob', () => {
  assert.ok(globToRegExp('test/**').test('test/a/b.js'));
  assert.ok(globToRegExp('**/*.test.ts').test('src/x/y.test.ts'));
  assert.ok(globToRegExp('**/*.test.ts').test('y.test.ts'));
  assert.ok(!globToRegExp('*.test.ts').test('src/y.test.ts'));
  assert.ok(!globToRegExp('test/**').test('contest/a.js'));
});

test('설정 변경은 이전 값과 함께 기록된다', () => {
  const w = world();
  try {
    assert.equal(getSettings(w.db).max_parallel, 3);
    updateSettings(w.db, { max_parallel: 5 }, 'user:test');
    assert.equal(getSettings(w.db).max_parallel, 5);
    assert.throws(() => updateSettings(w.db, { max_parallel: 0 }, 'user:test'), /올바르지/);
    const ev = listEvents(w.db).find((e) => e.type === 'settings.updated')!;
    assert.equal(ev.data.from.max_parallel, 3);
    assert.equal(ev.data.to.max_parallel, 5);
  } finally {
    w.cleanup();
  }
});

test('동시 실행 수 설정을 지킨다', async () => {
  const w = world({ verify: ['true'] });
  try {
    updateSettings(w.db, { max_parallel: 1 }, 't');
    for (let i = 0; i < 3; i++) createTask(w.db, { project: 'demo', title: `t${i}`, body: fake({ work: [{ write: { [`f${i}.txt`]: '1' }, sleep: 60 }] }) }, 't');
    await w.engine.tick();
    assert.equal(w.engine.active.size, 1);
    assert.equal(summary(w.db).tasks.running, 1);
    await w.engine.drain();
    assert.equal(summary(w.db).tasks.done, 3);
  } finally {
    w.cleanup();
  }
});
