// 작업자 실행이 끝나거나 끊긴 뒤 작업자가 띄운 프로세스(새 세션 · 새 묶음)가 남지 않는다.
// 엔진은 실행마다 IRIS_RUN_MARK를 환경에 넣고, 실행이 끝나면 그 표식이 든 이 사용자의 프로세스를 찾아 끈다.
//
// 남는 프로세스는 node로 띄운다: macOS(26)는 /bin/sleep 같은 시스템 실행 파일의 환경을 다른 프로세스에 보여 주지 않는다(README의 알려진 한계).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTask, cancelTask, getTask, taskDetail } from '../src/core/tasks.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { Engine } from '../src/engine/engine.ts';
import { sh, pidAlive } from '../src/engine/exec.ts';
import { markedPidsPs, markedPidsProc, markedPidsProcargs, sweepMarks, RUN_MARK } from '../src/engine/leftover.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import type { Runner, RunRequest, RunResult } from '../src/engine/runners/types.ts';
import { tmp, world, type World } from './helpers.ts';

const dir = tmp('leftover');
// 새 세션(setsid)으로 남는 프로세스를 띄우고 그 pid를 파일에 적는다. hang이면 자기는 끝나지 않고 기다린다.
const launcher = join(dir, 'leave.cjs');
writeFileSync(launcher, `
const { spawn } = require('node:child_process');
const { appendFileSync } = require('node:fs');
const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e6)'], { detached: true, stdio: 'ignore' });
c.unref();
appendFileSync(process.argv[2], c.pid + '\\n');
if (process.argv[3] === 'hang') setInterval(() => {}, 1e6);
`);

const spawned = new Set<number>();
after(() => {
  for (const pid of spawned) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {}
  }
});

async function until(cond: () => boolean, what: string, limitMs = 20_000): Promise<void> {
  const end = Date.now() + limitMs;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`기다리다 시간 초과: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

function pidsIn(file: string): number[] {
  if (!existsSync(file)) return [];
  const pids = readFileSync(file, 'utf8').split('\n').filter(Boolean).map(Number);
  for (const p of pids) spawned.add(p);
  return pids;
}

/** 테스트가 직접 남는 프로세스를 띄운다(엔진의 실행이 아닌 것). launcher가 끝나므로 부모는 1번 프로세스가 된다. */
function leaveFromTest(env: NodeJS.ProcessEnv): number {
  const file = join(dir, `t-${Math.random().toString(36).slice(2)}.pid`);
  const r = spawnSync(process.execPath, [launcher, file], { env, stdio: 'ignore' });
  assert.equal(r.status, 0);
  const [pid] = pidsIn(file);
  assert.ok(pid && pidAlive(pid));
  return pid!;
}

/** 작업 본문의 <leave>ok|timeout|hang</leave>대로 움직이는 시험용 작업자. 실제 셸 명령으로 남는 프로세스를 띄운다. */
function leaverRunner(): Runner {
  return {
    async run(req: RunRequest): Promise<RunResult> {
      const mode = /<leave>(\w+)<\/leave>/.exec(req.task.body)?.[1] ?? 'ok';
      const file = join(dir, `${req.task.id}.pid`);
      writeFileSync(join(req.cwd, 'a.txt'), '1');
      const ac = new AbortController();
      const p = sh(`"${process.execPath}" "${launcher}" "${file}" ${mode === 'ok' ? '' : 'hang'}`, {
        cwd: req.cwd, env: req.env, outPath: req.logPath, signal: AbortSignal.any([req.signal, ac.signal]), onSpawn: req.onSpawn,
      });
      if (mode === 'timeout') {
        // 제한 시간이 지난 것처럼 끊는다: 남는 프로세스가 뜬 것을 본 뒤에 끊어야 시험이 흔들리지 않는다.
        await until(() => pidsIn(file).length > 0, '작업자가 남긴 pid');
        ac.abort();
        await p;
        return { ok: false, exitCode: null, finalText: '', failureClass: 'timeout', failureDetail: '제한 시간 초과(시험)' };
      }
      const r = await p;
      if (r.aborted) return { ok: false, exitCode: null, finalText: '', failureClass: 'cancelled', failureDetail: '취소됨' };
      return { ok: r.code === 0, exitCode: r.code, finalText: '끝', failureClass: r.code === 0 ? undefined : 'error' };
    },
  };
}

function leftoverEvents(w: World, taskId: string) {
  return taskDetail(w.db, taskId).events.filter((e: any) => e.type === 'run.leftover');
}

test('표식 찾기(macOS ps eww 꼴): 명령 인자를 떼어 낸 환경에서, 표식이 그 값으로 따로 선 환경 변수일 때만 잡는다', () => {
  // 앞: ps eww(명령 인자 뒤에 환경), 뒤: ps ww(명령 인자만).
  const env = [
    '  101 node server.js PATH=/usr/bin IRIS_RUN_MARK=run_a HOME=/Users/x',
    '  102 node other.js IRIS_RUN_MARK=run_ab HOME=/Users/x',
    '  103 node x.js X=IRIS_RUN_MARK=run_a HOME=/Users/x',
    '  104 node y.js HOME=/Users/x IRIS_RUN_MARK=run_a',
    '  105 node z.js IRIS_RUN_MARK=run_b',
    '  106 sleep 300',
    // 명령 인자에만 표식 글이 있다(표식 없는 프로세스) — 잡지 않는다.
    '  108 grep IRIS_RUN_MARK=run_a log.txt HOME=/Users/x',
    '  109 sh -c echo IRIS_RUN_MARK=run_a',
    // 명령 인자에도 있고 환경에도 진짜 표식이 있다 — 잡는다.
    '  110 grep IRIS_RUN_MARK=run_a f IRIS_RUN_MARK=run_a',
    // 명령 인자 줄이 없거나(두 번 읽는 사이에 생김) 맞지 않으면(사이에 바뀜) 잡지 않는다.
    '  111 node new.js IRIS_RUN_MARK=run_a',
    '  112 node changed.js IRIS_RUN_MARK=run_a',
    'garbage line',
    '',
    '107 node w.js FOO=bar IRIS_RUN_MARK=run_a',
  ].join('\n');
  const args = [
    '  101 node server.js',
    '  102 node other.js',
    '  103 node x.js',
    '  104 node y.js',
    '  105 node z.js',
    '  106 sleep 300',
    '  108 grep IRIS_RUN_MARK=run_a log.txt',
    '  109 sh -c echo IRIS_RUN_MARK=run_a',
    '  110 grep IRIS_RUN_MARK=run_a f',
    '  112 node other.js',
    '107 node w.js   ',
  ].join('\n');
  assert.deepEqual(markedPidsPs(env, args, 'run_a'), [101, 104, 110, 107]);
  assert.deepEqual(markedPidsPs(env, args, 'run_b'), [105]);
  assert.deepEqual(markedPidsPs(env, args, 'run_'), []);
  // 정규식 글자가 든 표식도 글자 그대로 비교한다.
  assert.deepEqual(markedPidsPs('  9 a IRIS_RUN_MARK=r.n', '  9 a', 'r.n'), [9]);
  assert.deepEqual(markedPidsPs('  9 a IRIS_RUN_MARK=rXn', '  9 a', 'r.n'), []);
  assert.equal(RUN_MARK, 'IRIS_RUN_MARK');
});

test('표식 찾기(실제 ps): 명령 인자에 표식 글이 든, 표식 없는 프로세스는 끄지 않는다', async () => {
  const noMark = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== RUN_MARK));
  const file = join(dir, `argv-${Math.random().toString(36).slice(2)}.pid`);
  // 남는 프로세스의 명령 인자에 표식 글을 넣는다(환경에는 없다).
  const r = spawnSync(process.execPath, ['-e', `
const { spawn } = require('node:child_process');
const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e6)', 'x', ' ${RUN_MARK}=run_argv_only ', 'y'], { detached: true, stdio: 'ignore', env: ${JSON.stringify(noMark)} });
c.unref();
require('node:fs').writeFileSync(${JSON.stringify(file)}, String(c.pid));
`], { stdio: 'ignore', env: noMark });
  assert.equal(r.status, 0);
  const [pid] = pidsIn(file);
  assert.ok(pid && pidAlive(pid));
  const found = await sweepMarks(['run_argv_only']);
  assert.equal(found.size, 0);
  assert.ok(pidAlive(pid!), '표식 없는 프로세스는 남아야 함');
});

/** macOS KERN_PROCARGS2 꼴 버퍼: argc, 실행 파일 경로, 채움 NUL, 명령 인자, 환경, 빈 항목, apple 문자열. */
function procargs2(args: string[], env: string[], apple: string[] = []): Buffer {
  const argc = Buffer.alloc(4);
  argc.writeInt32LE(args.length);
  const z = (s: string) => Buffer.from(s + '\0', 'latin1');
  return Buffer.concat([argc, z('/usr/local/bin/node'), Buffer.alloc(5), ...args.map(z), ...env.map(z), Buffer.alloc(1), ...apple.map(z)]);
}

test('표식 찾기(macOS 프로세스 인자 · 환경 글): 환경 항목 하나가 정확히 표식일 때만 잡는다', () => {
  const line = (pid: number, b: Buffer) => `${pid} ${b.toString('hex')}`;
  const text = [
    line(301, procargs2(['node', 'a.js'], ['PATH=/usr/bin', `${RUN_MARK}=run_a`, 'HOME=/x'])),
    // 다른 환경 변수의 값에 공백으로 둘러싸인 표식 글 — 잡지 않는다.
    line(302, procargs2(['node', 'b.js'], [`FOO=a ${RUN_MARK}=run_a b`, 'HOME=/x'])),
    // 명령 인자에 공백으로 둘러싸인 표식 글 — 잡지 않는다.
    line(303, procargs2(['node', '-e', '1', ` ${RUN_MARK}=run_a `, 'y'], ['HOME=/x'])),
    // 다른 변수 값의 앞에 붙은 것, 더 긴 값 — 잡지 않는다.
    line(304, procargs2(['node'], [`X=${RUN_MARK}=run_a`, `${RUN_MARK}=run_ab`])),
    // 환경이 끝난 뒤의 apple 문자열 — 잡지 않는다.
    line(305, procargs2(['node'], ['HOME=/x'], [`${RUN_MARK}=run_a`])),
    // 명령 인자가 빈 글이어도 개수대로 센다.
    line(306, procargs2(['node', '', 'z'], [`${RUN_MARK}=run_a`])),
    line(307, procargs2(['node'], [`${RUN_MARK}=run_b`])),
    // 깨진 줄 · 짧은 버퍼는 넘긴다.
    '308 zz',
    '309 0100',
    'garbage',
    '',
  ].join('\n');
  assert.deepEqual(markedPidsProcargs(text, 'run_a'), [301, 306]);
  assert.deepEqual(markedPidsProcargs(text, 'run_b'), [307]);
  assert.deepEqual(markedPidsProcargs(text, 'run_'), []);
});

test('표식 찾기(실제): 다른 환경 변수 값에 표식 글이 든, 표식 없는 프로세스는 끄지 않는다', async () => {
  const noMark = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== RUN_MARK));
  const fake = leaveFromTest({ ...noMark, IRIS_TEST_FAKE: `a ${RUN_MARK}=run_envval_only b` });
  const real = leaveFromTest({ ...noMark, IRIS_TEST_FAKE: `a ${RUN_MARK}=run_envval_only b`, [RUN_MARK]: 'run_envval_real' });
  const found = await sweepMarks(['run_envval_only', 'run_envval_real']);
  assert.equal(found.get('run_envval_only'), undefined);
  assert.deepEqual(found.get('run_envval_real')?.map((l) => l.pid), [real]);
  assert.ok(pidAlive(fake), '표식 없는 프로세스는 남아야 함');
  await until(() => !pidAlive(real), '표식 있는 프로세스가 꺼짐');
});

test('표식 찾기(Linux /proc/<pid>/environ 꼴): 항목 전체가 표식과 같을 때만 잡는다', () => {
  const entries: [number, string][] = [
    [201, 'PATH=/usr/bin\0IRIS_RUN_MARK=run_a\0HOME=/home/x\0'],
    [202, 'IRIS_RUN_MARK=run_ab\0'],
    [203, 'X=IRIS_RUN_MARK=run_a\0HOME=/home/x\0'],
    [204, 'HOME=/home/x\0IRIS_RUN_MARK=run_a'],
    [205, ''],
    [206, 'IRIS_RUN_MARK=run_b\0'],
  ];
  assert.deepEqual(markedPidsProc(entries, 'run_a'), [201, 204]);
  assert.deepEqual(markedPidsProc(entries, 'run_b'), [206]);
  assert.deepEqual(markedPidsProc(entries, 'run'), []);
});

test('작업자가 새 세션으로 띄운 프로세스는 실행이 정상으로 끝난 뒤 꺼지고, 다른 표식 · 표식 없는 프로세스는 남는다', async () => {
  const w = world({ verify: ['true'] });
  const engine = new Engine(w.db, { tickMs: 10, runners: { fake: leaverRunner() } });
  const other = leaveFromTest({ ...process.env, [RUN_MARK]: 'run_someone_else' });
  const plain = leaveFromTest(Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== RUN_MARK)));
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: '<leave>ok</leave>' }, 'test');
    await engine.drain(30_000);
    const [pid] = pidsIn(join(dir, `${task.id}.pid`));
    assert.ok(pid, '작업자가 프로세스를 띄웠어야 함');
    await until(() => !pidAlive(pid!), '남은 프로세스가 꺼짐');
    const evs = leftoverEvents(w, task.id);
    assert.equal(evs.length, 1);
    assert.ok(evs[0].data.procs.some((p: any) => p.pid === pid));
    assert.match(evs[0].message, new RegExp(`pid ${pid}\\b`));
    const runId = taskDetail(w.db, task.id).runs.find((r: any) => r.stage === 'work').id;
    assert.equal(evs[0].data.run_id, runId);
    assert.ok(pidAlive(other), '다른 실행의 표식이 든 프로세스는 남아야 함');
    assert.ok(pidAlive(plain), '표식이 없는 프로세스는 남아야 함');
  } finally {
    await engine.stop();
    w.cleanup();
  }
});

test('실제 shell 실행기로 띄운 작업자도 같다(실행기가 넘긴 환경에 표식이 있다)', async () => {
  const w = world({ verify: ['true'] });
  const file = join(dir, 'shell-runner.pid');
  const { account } = addAccount(w.db, { name: 'sh', runner: 'shell', command: `"${process.execPath}" "${launcher}" "${file}" && echo 1 > a.txt` }, 'test');
  const p = addProfile(w.db, { name: 'leaver', runner: 'shell', account: account.id }, 'test');
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: '남기고 끝남', profile: p.id }, 'test');
    await w.engine.drain(30_000);
    const [pid] = pidsIn(file);
    assert.ok(pid);
    await until(() => !pidAlive(pid!), '남은 프로세스가 꺼짐');
    assert.equal(leftoverEvents(w, task.id).length, 1);
  } finally {
    await w.engine.stop();
    w.cleanup();
  }
});

test('실행이 제한 시간으로 끊겨도 남은 프로세스를 끈다', async () => {
  const w = world({ verify: ['true'], max_attempts: 1 });
  const engine = new Engine(w.db, { tickMs: 10, runners: { fake: leaverRunner() } });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: '<leave>timeout</leave>' }, 'test');
    await engine.drain(30_000);
    const pids = pidsIn(join(dir, `${task.id}.pid`));
    assert.equal(pids.length, 1);
    await until(() => !pidAlive(pids[0]!), '남은 프로세스가 꺼짐');
    const evs = leftoverEvents(w, task.id);
    assert.equal(evs.length, 1);
    assert.ok(evs[0].data.procs.some((p: any) => p.pid === pids[0]));
  } finally {
    await engine.stop();
    w.cleanup();
  }
});

test('실행이 취소로 끊겨도 남은 프로세스를 끈다', async () => {
  const w = world({ verify: ['true'] });
  const engine = new Engine(w.db, { tickMs: 10, runners: { fake: leaverRunner() } });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: '<leave>hang</leave>' }, 'test');
    engine.start();
    const file = join(dir, `${task.id}.pid`);
    await until(() => pidsIn(file).length > 0, '작업자가 프로세스를 띄움');
    cancelTask(w.db, task.id, '그만', 'user:test', { confirmed: true }); // 실행 중 — 확인을 받은 취소(웹 대화상자 · CLI --yes)
    await until(() => leftoverEvents(w, task.id).length > 0, '남은 프로세스 이벤트');
    const [pid] = pidsIn(file);
    await until(() => !pidAlive(pid!), '남은 프로세스가 꺼짐');
    assert.ok(leftoverEvents(w, task.id)[0].data.procs.some((p: any) => p.pid === pid));
    assert.equal(getTask(w.db, task.id).status, 'cancelled');
  } finally {
    await engine.stop();
    w.cleanup();
  }
});

test('검증 명령이 띄운 프로세스도 명령이 끝난 뒤 끈다', async () => {
  const file = join(dir, 'verify.pid');
  const w = world({ verify: [`"${process.execPath}" "${launcher}" "${file}"`] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: '<fake>{"work":[{"write":{"a.txt":"1"}}]}</fake>' }, 'test');
    await w.engine.drain(30_000);
    const [pid] = pidsIn(file);
    assert.ok(pid);
    await until(() => !pidAlive(pid!), '남은 프로세스가 꺼짐');
    assert.equal(leftoverEvents(w, task.id).length, 1);
  } finally {
    await w.engine.stop();
    w.cleanup();
  }
});

test('남은 것이 없으면 이벤트를 남기지 않는다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: '<fake>{"work":[{"write":{"a.txt":"1"}}]}</fake>' }, 'test');
    await w.engine.drain(30_000);
    assert.equal(getTask(w.db, task.id).status, 'done');
    assert.equal(leftoverEvents(w, task.id).length, 0);
  } finally {
    w.cleanup();
  }
});

test('엔진이 죽었다 다시 뜨면 "돌던 중"으로 남은 실행의 표식으로 한 번 쓸어 낸다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: '<fake>{"work":[{}]}</fake>' }, 'test');
    w.db.run("UPDATE tasks SET status = 'running' WHERE id = ?", task.id);
    w.db.run("INSERT INTO runs (id, task_id, stage, attempt, status, started_at, pid) VALUES ('run_dead_mark', ?, 'work', 1, 'running', ?, 999999)", task.id, Date.now());
    const pid = leaveFromTest({ ...process.env, [RUN_MARK]: 'run_dead_mark' });
    const keep = leaveFromTest({ ...process.env, [RUN_MARK]: 'run_alive_elsewhere' });
    w.engine.start();
    // 쓸어 내기는 실행을 "끊김"으로 적기 전에 끝난다: start()가 돌아왔을 때 이미 이벤트가 있고 프로세스에 신호가 갔다.
    // (쓸어 내기 전에 "끊김"으로 적으면, 그 사이 엔진이 또 죽었을 때 다음 시작에서 표식을 찾지 못한다.)
    assert.equal(leftoverEvents(w, task.id).length, 1);
    assert.equal(w.db.get("SELECT status FROM runs WHERE id = 'run_dead_mark'")!.status, 'interrupted');
    await until(() => !pidAlive(pid), '남은 프로세스가 꺼짐');
    const ev = leftoverEvents(w, task.id)[0];
    assert.equal(ev.data.run_id, 'run_dead_mark');
    assert.ok(ev.data.procs.some((p: any) => p.pid === pid));
    assert.ok(pidAlive(keep));
  } finally {
    await w.engine.stop();
    w.cleanup();
  }
});

test('native 실행기(Iris 안에서 도는 작업자)의 셸 도구가 띄운 프로세스도 실행이 끝난 뒤 끈다', async () => {
  const w = world({ verify: ['true'] });
  const file = join(dir, 'native.pid');
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 'test');
  const p = addProfile(w.db, { name: 'nat', runner: 'native', account: account.id, model: 'fake-1' }, 'test');
  setFakeScript(account.id, [
    { tools: [{ name: 'bash', input: { command: `"${process.execPath}" "${launcher}" "${file}" && echo 1 > a.txt` } }] },
    { text: '끝냈습니다.' },
  ]);
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: '남기고 끝남', profile: p.id }, 'test');
    await w.engine.drain(30_000);
    const [pid] = pidsIn(file);
    assert.ok(pid, '도구가 프로세스를 띄웠어야 함');
    await until(() => !pidAlive(pid!), '남은 프로세스가 꺼짐');
    const evs = leftoverEvents(w, task.id);
    assert.equal(evs.length, 1);
    assert.ok(evs[0].data.procs.some((x: any) => x.pid === pid));
  } finally {
    await w.engine.stop();
    w.cleanup();
  }
});
