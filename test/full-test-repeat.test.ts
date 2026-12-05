// 작업자가 한 실행 안에서 전체 검증 시험(프로젝트 검증 명령의 시험 부분, 보통 `npm test`)을 두 번 이상 돌렸는지 실행 로그로 세어 알린다.
// 작업자를 막지 않는다 — 실행이 끝난 뒤 기록(이벤트)에 남기고 작업 상세 · iris usage에 보인다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, fake } from './helpers.ts';
import { countFullTests, fullTestCommands, logCommands, repeatTestNote } from '../src/engine/fulltest.ts';
import { createTask, taskDetail } from '../src/core/tasks.ts';
import { listEvents } from '../src/core/events.ts';
import { usageReport } from '../src/core/usage.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
const iris = (home: string, ...args: string[]) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' } });

const LN = 'ln -sfn /x/node_modules node_modules && ln -sfn /x/web/node_modules web/node_modules';
const VERIFY = [`${LN} && npm run typecheck`, `${LN} && npm test`, `${LN} && npm run build:web`];

let n = 0;
const bash = (command: string) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `tu_${++n}`, name: 'Bash', input: { command } }] } });

test('검증 명령에서 시험 부분만 고른다: 타입 검사 · 웹 빌드 · 앞의 준비 명령은 빠진다', () => {
  assert.deepEqual(fullTestCommands(VERIFY), ['npm test']);
  assert.deepEqual(fullTestCommands(['pytest -q', 'cargo build']), ['pytest -q']);
  assert.deepEqual(fullTestCommands(['true']), []);
});

test('검증 명령 이름에 "test"가 없어도 센다(make check 등). 준비 명령 · 타입 검사 · 빌드 · 린트는 빠진다', () => {
  assert.deepEqual(fullTestCommands(['cd sub && make check']), ['make check']);
  assert.deepEqual(fullTestCommands([`${LN} && npm run typecheck`, 'npx tsc --noEmit', 'npm run lint', 'cargo build', 'export CI=1; ./scripts/verify.sh']), ['./scripts/verify.sh']);
  const log = [bash('make check'), bash('make check 2>&1 | tail -20'), bash('make lint')].join('\n');
  assert.deepEqual(countFullTests(log, ['make lint && make check']), { count: 2, command: 'make check' });
});

test('native 작업자의 일반 글 로그(⏺ $ 명령)도 센다. 도구 결과 안의 글은 세지 않는다', () => {
  const log = [
    '[native] session=s_1 mode=work model=m account=a',
    '  ⏺ $ npm test',
    '  ✓ ok',
    '    ⏺ $ npm test',
    '  ⏺ $ node --test test/a.test.ts',
    '  ⏺ 백그라운드 실행 $ npm test 2>&1 | tail -5',
    '  ⏺ read_file {"path":"x"}',
  ].join('\n');
  assert.deepEqual(logCommands(log), ['npm test', 'node --test test/a.test.ts', 'npm test 2>&1 | tail -5']);
  assert.deepEqual(countFullTests(log, VERIFY), { count: 2, command: 'npm test' });
});

test('로그의 명령: Claude 도구 호출(같은 id는 한 번) · Codex 명령 실행(셸 감싼 것을 벗김)', () => {
  const tu = bash('npm test');
  const codex = JSON.stringify({ type: 'item.completed', item: { id: 'item_1', type: 'command_execution', command: "/bin/zsh -lc 'npm test 2>&1 | tail -40'", exit_code: 0, aggregated_output: '' } });
  const codexStart = JSON.stringify({ type: 'item.started', item: { id: 'item_1', type: 'command_execution', command: "/bin/zsh -lc 'npm test 2>&1 | tail -40'" } });
  assert.deepEqual(logCommands([tu, tu, '[fake] 아무 줄', codexStart, codex, '{잘린 줄'].join('\n')), ['npm test', 'npm test 2>&1 | tail -40']);
});

test('전체 시험만 센다: 시험 파일 하나 · 타입 검사 · 웹 빌드는 세지 않고, 붙인 꼬리(2>&1 · | tail · 환경 변수)는 같은 것으로 본다', () => {
  const log = [
    bash('node --test test/x.test.ts'),
    bash('npm run typecheck'),
    bash('npm run build:web'),
    bash('npm test -- test/x.test.ts'),
    bash(`${LN} && npm test 2>&1 | tail -30`),
    bash('CLAUDECODE=1 npm test > /tmp/out.txt 2>&1; echo $?'),
    bash('npm test'),
  ].join('\n');
  assert.deepEqual(countFullTests(log, VERIFY), { count: 3, command: 'npm test' });
  assert.deepEqual(countFullTests(bash('npm test'), VERIFY), { count: 1, command: 'npm test' });
  assert.deepEqual(countFullTests(log, ['true']), { count: 0, command: null }, '시험 명령이 없는 프로젝트는 세지 않는다');
  assert.equal(repeatTestNote(1, 'npm test'), null);
  assert.match(repeatTestNote(3, 'npm test')!, /전체 시험\(`npm test`\)을 3번/);
});

test('한 실행에서 전체 시험을 두 번째로 돌리면 이벤트가 한 번 남고 작업 상세 · task show · iris usage에 보인다. 실행은 그대로 끝난다', async () => {
  // 시스템 검증은 `true`에서 끝나 npm을 실제로 부르지 않는다. 세는 기준(시험 부분)은 `npm test`다.
  const w = world({ verify: ['true || npm test'], merge_policy: 'approval' });
  try {
    const twice = { work: [{ write: { 'a.txt': '1\n' }, log: [bash('npm test'), bash('node --test test/a.test.ts'), bash('npm test 2>&1 | tail -5')] }] };
    const native = { work: [{ write: { 'c.txt': '1\n' }, log: ['  ⏺ $ npm test', '  ✓ ok', '  ⏺ $ npm test'] }] };
    const once = { work: [{ write: { 'b.txt': '1\n' }, log: [bash('npm test'), bash('npm run typecheck')] }] };
    const { task } = createTask(w.db, { project: 'demo', title: '두 번 돌림', body: fake(twice) }, 'test');
    const { task: one } = createTask(w.db, { project: 'demo', title: '한 번 돌림', body: fake(once) }, 'test');
    const { task: nat } = createTask(w.db, { project: 'demo', title: 'native 두 번', body: fake(native) }, 'test');
    await w.engine.drain();
    assert.equal(listEvents(w.db, { task_id: nat.id }).filter((e) => e.type === 'run.full_test_repeat').length, 1, 'native 꼴 로그도 센다');
    const ev = listEvents(w.db, { task_id: task.id }).filter((e) => e.type === 'run.full_test_repeat');
    assert.equal(ev.length, 1);
    assert.match(ev[0]!.message, /전체 시험\(`npm test`\)을 2번/);
    assert.equal(listEvents(w.db, { task_id: one.id }).filter((e) => e.type === 'run.full_test_repeat').length, 0, '한 번은 알리지 않는다');
    const run = taskDetail(w.db, task.id).runs.find((x: any) => x.stage === 'work');
    assert.equal(run.status, 'ok', '막지 않는다');
    assert.match(run.full_test_note, /2번/);
    assert.equal(taskDetail(w.db, one.id).runs.find((x: any) => x.stage === 'work').full_test_note, null);
    const r = iris(w.db.home, 'task', 'show', task.id);
    assert.match(r.stdout, /전체 시험\(`npm test`\)을 2번/);
    const u = usageReport(w.db, {}, { days: 30 });
    assert.deepEqual(u.full_test_repeat, { runs: 3, repeated: 2 });
    const ru = iris(w.db.home, 'usage');
    assert.match(ru.stdout, /전체 시험 되풀이: 작업자 실행 3건 중 2건/);
  } finally {
    w.cleanup();
  }
});
