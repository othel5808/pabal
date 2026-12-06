// 코드에 박혀 있던 상한을 전역 설정으로(review_parse_retries · verify_retry_max · verify_timeout_ask_at) · 시도 횟수를 실패 종류별로도 세기.
// 검증 다시 돌리기 · 시간 초과 묻기 시험은 test/verify-flaky.test.ts에 있다(같은 검증 대역을 쓴다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { world, fake } from './helpers.ts';
import { createTask, getTask, taskDetail, listInbox, resolveInbox, cancelTask, retryTask } from '../src/core/tasks.ts';
import { addProfile, updateProject } from '../src/core/config.ts';
import { getSettings, updateSettings } from '../src/core/settings.ts';
import { createApp } from '../src/server/server.ts';
import { attemptKindsText } from '../src/core/attempt-kinds.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function iris(home: string, args: string[]) {
  const env: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete env.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env, input: '' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

test('기본값은 지금 동작과 같다: verify_retry_max 1 · review_parse_retries 1 · verify_timeout_ask_at 2 (설정 칸이 없는 옛 DB도)', () => {
  const w = world();
  try {
    // 옛 DB: 저장된 설정에 새 칸이 없다.
    w.db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('settings', ?)", JSON.stringify({ max_parallel: 2 }));
    const s = getSettings(w.db);
    assert.equal(s.verify_retry_max, 1);
    assert.equal(s.review_parse_retries, 1);
    assert.equal(s.verify_timeout_ask_at, 2);
    assert.equal(s.max_parallel, 2);
  } finally {
    w.cleanup();
  }
});

test('범위 밖 값은 설정 함수 · CLI · API 모두 거절한다', async () => {
  const w = world();
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  try {
    const bad: [string, string, unknown][] = [
      ['verify_retry_max', 'verify-retry-max', 6], ['verify_retry_max', 'verify-retry-max', -1], ['verify_retry_max', 'verify-retry-max', 1.5],
      ['review_parse_retries', 'review-parse-retries', 6], ['review_parse_retries', 'review-parse-retries', -1],
      ['verify_timeout_ask_at', 'verify-timeout-ask-at', 0], ['verify_timeout_ask_at', 'verify-timeout-ask-at', 11],
    ];
    for (const [k] of bad) assert.throws(() => updateSettings(w.db, { [k]: 'abc' } as any, 't'), new RegExp(k));
    for (const [k, , v] of bad) assert.throws(() => updateSettings(w.db, { [k]: v } as any, 't'), new RegExp(k), `${k}=${v}`);
    for (const [k, flag, v] of bad) {
      const r = iris(w.db.home, ['settings', `--${flag}`, String(v)]);
      assert.notEqual(r.code, 0, `CLI ${flag} ${v}`);
      assert.match(r.out, new RegExp(k));
    }
    const { port } = await app.listen();
    for (const [k, , v] of bad) {
      const res = await fetch(`http://127.0.0.1:${port}/api/settings`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ [k]: v }) });
      assert.equal(res.status, 400, `API ${k}=${v}`);
    }
    const ok = await fetch(`http://127.0.0.1:${port}/api/settings`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ verify_retry_max: 0, review_parse_retries: 5, verify_timeout_ask_at: 10 }) });
    assert.equal(ok.status, 200);
    const s = getSettings(w.db);
    assert.deepEqual([s.verify_retry_max, s.review_parse_retries, s.verify_timeout_ask_at], [0, 5, 10]);
    const r = iris(w.db.home, ['settings', '--verify-retry-max', '2', '--review-parse-retries', '0', '--verify-timeout-ask-at', '3']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /흔들린 검증 다시 돌리기 커밋당 2번/);
    assert.match(r.out, /리뷰 판정 못 얻으면 0번 다시 돌린 뒤 물음/);
    assert.match(r.out, /시간 초과뿐인 검증 실패는 3번째에 물음/);
  } finally {
    await app.close();
    w.cleanup();
  }
});

function unparsableWorld() {
  const w = world({ verify: ['true'] });
  const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
  updateProject(w.db, 'demo', { reviewer_profile: reviewer.id }, 'test');
  return w;
}
const reviewRuns = (w: any, id: string) => taskDetail(w.db, id).runs.filter((r: any) => r.stage === 'review').length;

test('review_parse_retries 0이면 리뷰 판정을 처음 못 얻었을 때 바로 묻는다', async () => {
  const w = unparsableWorld();
  try {
    updateSettings(w.db, { review_parse_retries: 0 }, 'test');
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'a.txt': '1' } }], review: [{ raw: '좋아 보입니다' }] }) }, 'test');
    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).status, 'needs_user');
    assert.equal(listInbox(w.db)[0].kind, 'review_unparsable');
    assert.equal(reviewRuns(w, task.id), 1);
  } finally {
    w.cleanup();
  }
});

test('review_parse_retries 2면 세 번째 실패에서 묻고, 1(기본)이면 두 번째에 묻는다', async () => {
  for (const [n, want] of [[2, 3], [1, 2]] as const) {
    const w = unparsableWorld();
    try {
      if (n !== 1) updateSettings(w.db, { review_parse_retries: n }, 'test');
      const { task } = createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'a.txt': '1' } }], review: [{ raw: '좋아 보입니다' }] }) }, 'test');
      await w.engine.drain();
      assert.equal(getTask(w.db, task.id).status, 'needs_user');
      const [item] = listInbox(w.db);
      assert.equal(item.kind, 'review_unparsable');
      assert.equal(reviewRuns(w, task.id), want, `review_parse_retries ${n}`);
      assert.equal(getTask(w.db, task.id).flags.review_parse_failures, want);
    } finally {
      w.cleanup();
    }
  }
});

const KINDS_TASK = () => fake({ work: [{}, { write: { 'a.txt': 'bad\n' } }, { write: { 'a.txt': 'ok\n' } }] });

test('시도 횟수를 종류별로도 센다: 변경 없음 1 + 검증 실패 1 → flags · task show · attempts_exhausted 글 · 웹 글, "다시 시도" 뒤 0', async () => {
  const w = world({ verify: ['test ! -f a.txt || grep -q ok a.txt'], max_attempts: 2 });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: KINDS_TASK() }, 'test');
    await w.engine.drain();
    const t = getTask(w.db, task.id);
    assert.equal(t.status, 'needs_user');
    assert.equal(t.attempt, 2);
    assert.deepEqual(t.flags.attempt_kinds, { no_change: 1, verify_failed: 1 });
    const [item] = listInbox(w.db);
    assert.equal(item.kind, 'attempts_exhausted');
    assert.match(item.body, /종류별: 변경 없음 1 · 검증 실패 1/);
    assert.equal(attemptKindsText(t.flags), '변경 없음 1 · 검증 실패 1');
    const show = iris(w.db.home, ['task', 'show', task.id]);
    assert.equal(show.code, 0, show.out);
    assert.match(show.out, /시도: 2 \(변경 없음 1 · 검증 실패 1\)/);

    resolveInbox(w.db, item.id, 'retry', undefined, 'user:test');
    const after = getTask(w.db, task.id);
    assert.equal(after.attempt, 0);
    assert.equal(after.flags.attempt_kinds ?? null, null, '종류별 횟수도 0');
    assert.equal(attemptKindsText(after.flags), '');
    assert.doesNotMatch(iris(w.db.home, ['task', 'show', task.id]).out, /시도: 0 \(/);
    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).status, 'done');
  } finally {
    w.cleanup();
  }
});

test('시도 횟수를 0으로 되돌리는 다른 길(작업 다시 실행)도 종류별 횟수를 0으로 한다', async () => {
  const w = world({ verify: ['test ! -f a.txt || grep -q ok a.txt'], max_attempts: 2 });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: KINDS_TASK() }, 'test');
    await w.engine.drain();
    assert.deepEqual(getTask(w.db, task.id).flags.attempt_kinds, { no_change: 1, verify_failed: 1 });
    retryTask(w.db, task.id, undefined, 'user:test');
    const t = getTask(w.db, task.id);
    assert.equal(t.attempt, 0);
    assert.equal(t.flags.attempt_kinds ?? null, null);
    cancelTask(w.db, task.id, '그만', 'user:test', { confirmed: true });
  } finally {
    w.cleanup();
  }
});

test('종류별 표시는 정해진 순서와 이름을 쓰고, 모르는 종류는 이름 그대로 붙인다', () => {
  assert.equal(attemptKindsText({}), '');
  assert.equal(attemptKindsText({ attempt_kinds: { verify_failed: 2, worker_failed: 1, step_limit: 1, base_conflict: 1, no_change: 0, odd: 1 } }), '작업자 실행 실패 1 · 걸음 상한 초과 1 · 기준 충돌 1 · 검증 실패 2 · odd 1');
});
