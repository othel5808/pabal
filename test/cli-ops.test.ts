// 운영 명령 3/4(CLI): iris backup · backup list · restore · update, iris settings --backup-keep.
// 실제 iris 명령을 임시 데이터 홈 · 임시 git 저장소로 돌린다. 상주 실행 설정 폴더(IRIS_LAUNCH_AGENTS)는 빈 임시 폴더로 —
// 실제 ~/Library/LaunchAgents · launchctl · ~/github/iris를 건드리지 않는다. 이름표는 --as로 준다(에이전트 CLI 안에서 돌아도 같게).
// --apply의 성공 · 실패 걸음은 명령 함수(updateCmd)를 가짜 걸음으로 직접 부른다 — CLI 실행에는 걸음을 바꿔 끼우는 길이 없다.
// 시간에 기대지 않는다(엔진 잠금의 heartbeat는 지금 시각으로 적어 "돌고 있음"을 만든다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitIn, tmp } from './helpers.ts';
import { openDb, type Db } from '../src/core/db.ts';
import { getSettings, updateSettings, writeEngineLock } from '../src/core/settings.ts';
import { listEvents } from '../src/core/events.ts';
import { listBackups } from '../src/core/backup.ts';
import { now } from '../src/core/util.ts';
import { restoreCmd, updateCmd } from '../src/cli/ops.ts';
import type { Cli } from '../src/cli/extra.ts';
import type { UpdateSteps } from '../src/core/update.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
const AGENTS = tmp('launch-agents'); // 비어 있음 — 상주 실행이 설치되지 않은 환경
function iris(home: string, args: string[]) {
  const env: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1', IRIS_LAUNCH_AGENTS: AGENTS };
  delete env.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env, input: '' });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}

function home(): { db: Db; home: string } {
  const db = openDb(tmp('opshome'));
  return { db, home: db.home };
}

/** main 한 커밋, next는 그 위로 두 커밋. */
function repo(): { repo: string; base: string; next: string } {
  const r = tmp('opsrepo');
  gitIn(r, 'init', '-q', '-b', 'main');
  gitIn(r, 'config', 'core.hooksPath', '/dev/null');
  writeFileSync(join(r, 'README.md'), 'one\n');
  gitIn(r, 'add', '-A');
  gitIn(r, 'commit', '-q', '-m', 'init');
  const base = gitIn(r, 'rev-parse', 'HEAD');
  gitIn(r, 'checkout', '-q', '-b', 'next');
  writeFileSync(join(r, 'README.md'), 'two\n');
  gitIn(r, 'commit', '-q', '-am', 'feat: 둘째');
  writeFileSync(join(r, 'README.md'), 'three\n');
  gitIn(r, 'commit', '-q', '-am', 'fix: 셋째');
  const next = gitIn(r, 'rev-parse', 'HEAD');
  gitIn(r, 'checkout', '-q', 'main');
  return { repo: r, base, next };
}
const head = (r: string) => gitIn(r, 'rev-parse', 'HEAD');
const types = (db: Db) => listEvents(db, { limit: 200 }).map((e) => e.type as string);

test('iris backup: 파일을 만들고 경로 · 크기 · 비밀값 여부를 보이며, backup list에 보인다(--json도)', () => {
  const h = home();
  try {
    const r = iris(h.home, ['backup', '--as', 'user']);
    assert.equal(r.code, 0, r.out);
    const list = listBackups(h.db);
    assert.equal(list.length, 1);
    const b = list[0]!;
    assert.ok(r.out.includes(b.path), r.out);
    assert.match(r.out, /비밀값 없음/);
    assert.equal(statSync(b.path).mode & 0o777, 0o600);
    const t = iris(h.home, ['backup', 'list']);
    assert.equal(t.code, 0, t.out);
    assert.ok(t.out.includes(b.name), t.out);
    assert.match(t.out, /보관 한도 \d+개/);
    const j = iris(h.home, ['backup', 'list', '--json']);
    assert.equal(j.code, 0, j.out);
    const v = JSON.parse(j.stdout);
    assert.equal(v.items[0].name, b.name);
    assert.equal(v.items[0].with_secrets, false);
    assert.equal(typeof v.keep, 'number');
  } finally {
    h.db.close();
  }
});

test('iris backup --with-secrets --out <파일>: 비밀값이 들어 있다는 주의를 한 줄 보이고, 그 파일을 만든다', () => {
  const h = home();
  const dir = tmp('opsout');
  try {
    const out = join(dir, 'b.tar.gz');
    const r = iris(h.home, ['backup', '--with-secrets', '--out', out, '--as', 'user', '--json']);
    assert.equal(r.code, 0, r.out);
    assert.equal(JSON.parse(r.stdout).with_secrets, true);
    assert.ok(existsSync(out));
    const t = iris(h.home, ['backup', '--with-secrets', '--out', join(dir, 'c.tar.gz'), '--as', 'user']);
    assert.equal(t.code, 0, t.out);
    assert.match(t.out, /비밀값이 들어 있습니다 — 옮기거나 나눌 때 조심/);
  } finally {
    h.db.close();
  }
});

test('iris backup --as agent: 만들 수 있고 사건에 에이전트 이름표가 남는다', () => {
  const h = home();
  try {
    const r = iris(h.home, ['backup', '--as', 'agent']);
    assert.equal(r.code, 0, r.out);
    const e = listEvents(h.db, { limit: 50 }).find((x) => x.type === 'backup.created');
    assert.equal(e?.actor, 'ext-agent:cli');
  } finally {
    h.db.close();
  }
});

test('iris restore: --yes 없이 터미널이 아니면 무엇을 덮어쓸지 보이고 거절한다(아무것도 바꾸지 않음)', () => {
  const h = home();
  try {
    assert.equal(iris(h.home, ['backup', '--as', 'user']).code, 0);
    const b = listBackups(h.db)[0]!;
    updateSettings(h.db, { max_parallel: 7 }, 'user:cli');
    const r = iris(h.home, ['restore', b.path, '--as', 'user']);
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /덮어씁니다/);
    assert.match(r.out, /iris\.db/);
    assert.match(r.out, /--yes/);
    assert.equal(getSettings(h.db).max_parallel, 7);
    assert.equal(listBackups(h.db).length, 1, '복원 전 백업도 만들지 않는다');
  } finally {
    h.db.close();
  }
});

test('iris restore: 서버가 켜져 있으면 코어의 거절(끄는 법)을 그대로 보이고 --yes여도 바꾸지 않는다', () => {
  const h = home();
  try {
    assert.equal(iris(h.home, ['backup', '--as', 'user']).code, 0);
    const b = listBackups(h.db)[0]!;
    writeEngineLock(h.db, { owner: 'x', pid: process.pid, heartbeat: now(), started_at: now(), version: 'v', active: [] });
    const r = iris(h.home, ['restore', b.path, '--yes', '--as', 'user']);
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /서버\(엔진\)가 돌고 있어 복원하지 않습니다/);
    assert.match(r.out, /iris service uninstall/);
    assert.ok(types(h.db).includes('backup.restore_refused'));
  } finally {
    h.db.close();
  }
});

test('iris restore --yes: 서버가 꺼져 있으면 되돌리고, 복원 전 백업 경로를 보인다', () => {
  const h = home();
  try {
    updateSettings(h.db, { max_parallel: 2 }, 'user:cli');
    assert.equal(iris(h.home, ['backup', '--as', 'user']).code, 0);
    const b = listBackups(h.db)[0]!;
    updateSettings(h.db, { max_parallel: 9 }, 'user:cli');
    h.db.close();
    const r = iris(h.home, ['restore', b.path, '--yes', '--as', 'user']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /복원 전 상태/);
    h.db = openDb(h.home);
    assert.equal(getSettings(h.db).max_parallel, 2);
    const before = listBackups(h.db).find((x) => x.reason === 'before-restore');
    assert.ok(before && r.out.includes(before.path), r.out);
  } finally {
    h.db.close();
  }
});

test('iris restore · update --apply · settings --backup-keep: 에이전트 이름표면 거절한다(사람이 부르는 명령)', () => {
  const h = home();
  const g = repo();
  try {
    assert.equal(iris(h.home, ['backup', '--as', 'user']).code, 0);
    const b = listBackups(h.db)[0]!;
    const r = iris(h.home, ['restore', b.path, '--yes', '--as', 'agent']);
    assert.notEqual(r.code, 0);
    assert.match(r.out, /사용자만/);
    const u = iris(h.home, ['update', '--from', 'next', '--apply', '--yes', '--repo', g.repo, '--as', 'agent']);
    assert.notEqual(u.code, 0);
    assert.match(u.out, /사용자만/);
    assert.equal(head(g.repo), g.base);
    const s = iris(h.home, ['settings', '--backup-keep', '3', '--as', 'agent']);
    assert.notEqual(s.code, 0);
    assert.match(s.out, /사용자만/);
    assert.notEqual(getSettings(h.db).backup_keep, 3);
    // 미리 보기는 에이전트도 된다(바꾸지 않는다).
    const c = iris(h.home, ['update', '--from', 'next', '--check', '--repo', g.repo, '--as', 'agent']);
    assert.equal(c.code, 0, c.out);
  } finally {
    h.db.close();
  }
});

test('iris settings --backup-keep N: 사용자가 바꾸고, 설정 줄과 backup list에 보인다', () => {
  const h = home();
  try {
    const s = iris(h.home, ['settings', '--backup-keep', '3', '--as', 'user']);
    assert.equal(s.code, 0, s.out);
    assert.match(s.out, /백업 보관 3개/);
    assert.equal(getSettings(h.db).backup_keep, 3);
    assert.match(iris(h.home, ['backup', 'list']).out, /보관 한도 3개/);
    const bad = iris(h.home, ['settings', '--backup-keep', '0', '--as', 'user']);
    assert.notEqual(bad.code, 0);
  } finally {
    h.db.close();
  }
});

test('iris update --check: 임시 저장소에서 앞선 커밋 수 · 제목 · DB 구조 버전 · 재시작할 수 없음을 보이고 바꾸지 않는다', () => {
  const h = home();
  const g = repo();
  try {
    const r = iris(h.home, ['update', '--from', 'next', '--check', '--repo', g.repo]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /커밋 2개/);
    assert.match(r.out, /feat: 둘째/);
    assert.match(r.out, /DB 구조 버전/);
    assert.match(r.out, /재시작할 수 없습니다/);
    assert.match(r.out, /iris service install/);
    assert.equal(head(g.repo), g.base);
    const j = iris(h.home, ['update', '--from', 'next', '--check', '--repo', g.repo, '--json']);
    assert.equal(j.code, 0, j.out);
    const v = JSON.parse(j.stdout);
    assert.equal(v.ahead, 2);
    assert.equal(v.restart.ok, false);
    assert.equal(v.can_apply, false);
  } finally {
    h.db.close();
  }
});

test('iris update --apply: 상주 실행이 설치되지 않았으면 성공으로 끝나지 않고 거절 까닭 · 설치 안내를 보이며 0이 아닌 코드(HEAD 그대로)', () => {
  const h = home();
  const g = repo();
  try {
    const r = iris(h.home, ['update', '--from', 'next', '--apply', '--yes', '--repo', g.repo, '--as', 'user']);
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, /재시작할 수 없습니다/);
    assert.match(r.out, /iris service install/);
    assert.match(r.out, /손으로 반영/);
    assert.equal(head(g.repo), g.base);
    assert.ok(types(h.db).includes('update.refused'));
    assert.equal(listBackups(h.db).length, 0, '거절이면 백업도 만들지 않는다');
  } finally {
    h.db.close();
  }
});

test('iris update: --check와 --apply 가운데 하나, --from이 필요하다', () => {
  const h = home();
  const g = repo();
  try {
    assert.notEqual(iris(h.home, ['update', '--from', 'next', '--repo', g.repo]).code, 0);
    assert.notEqual(iris(h.home, ['update', '--from', 'next', '--check', '--apply', '--repo', g.repo]).code, 0);
    assert.notEqual(iris(h.home, ['update', '--check', '--repo', g.repo]).code, 0);
  } finally {
    h.db.close();
  }
});

// ── 명령 함수를 가짜 걸음으로 직접 부른다(--apply의 진행 줄 · 실패 보고).

function cliOf(argv: string[]): { x: Cli; lines: string[] } {
  const flags: Record<string, string | boolean | string[]> = {};
  const _: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]!;
    if (!k.startsWith('--')) _.push(k);
    else if (['apply', 'check', 'yes', 'json'].includes(k.slice(2))) flags[k.slice(2)] = true;
    else flags[k.slice(2)] = argv[++i]!;
  }
  const lines: string[] = [];
  const id = (s: string) => s;
  const x: Cli = {
    a: { _, flags }, out: (v, human) => (flags.json ? lines.push(JSON.stringify(v)) : human()), table: () => {}, c: (_c, s) => s, bold: id, dim: id, clip: id, actor: 'user:cli',
  };
  return { x, lines };
}

async function capture(fn: () => Promise<void>): Promise<{ text: string; exit: number | undefined }> {
  const orig = console.log;
  const out: string[] = [];
  console.log = (...a: unknown[]) => void out.push(a.join(' '));
  const before = process.exitCode;
  process.exitCode = undefined;
  try {
    await fn();
    return { text: out.join('\n'), exit: process.exitCode as number | undefined };
  } finally {
    console.log = orig;
    process.exitCode = before;
  }
}

function fakeSteps(calls: string[], over: Partial<UpdateSteps> = {}): Partial<UpdateSteps> {
  return {
    build: () => void calls.push('build'),
    canRestart: () => ({ ok: true, reason: null }),
    restart: () => void calls.push('restart'),
    doctor: () => void calls.push('doctor'),
    ...over,
  };
}

test('updateCmd --apply --yes(가짜 걸음): 걸음마다 한 줄씩 진행을 찍고 성공하면 바뀐 커밋 · 백업 경로를 보인다', async () => {
  const h = home();
  const g = repo();
  try {
    const calls: string[] = [];
    const { x } = cliOf(['update', '--from', 'next', '--apply', '--yes', '--repo', g.repo, '--as', 'user']);
    const r = await capture(() => updateCmd(h.db, x, { steps: fakeSteps(calls) }));
    assert.equal(r.exit, undefined, r.text);
    assert.deepEqual(calls, ['build', 'restart', 'doctor']);
    assert.equal(head(g.repo), g.next);
    for (const w of ['백업', '병합', '웹 빌드', '재시작', '진단']) assert.ok(r.text.includes(w), `${w} 줄이 없음:\n${r.text}`);
    assert.match(r.text, /업데이트 완료/);
    const b = listBackups(h.db).find((y) => y.reason === 'before-update')!;
    assert.ok(r.text.includes(b.path), r.text);
  } finally {
    h.db.close();
  }
});

test('updateCmd --apply --yes(가짜 걸음): 웹 빌드가 실패하면 실패 걸음 · 되돌린 커밋 · 백업 경로 · 다음에 할 일을 보이고 0이 아닌 코드', async () => {
  const h = home();
  const g = repo();
  try {
    const calls: string[] = [];
    let n = 0;
    const { x } = cliOf(['update', '--from', 'next', '--apply', '--yes', '--repo', g.repo, '--as', 'user']);
    const r = await capture(() => updateCmd(h.db, x, { steps: fakeSteps(calls, { build: () => { if (n++ === 0) throw new Error('빌드 깨짐'); calls.push('rebuild'); } }) }));
    assert.equal(r.exit, 1, r.text);
    assert.equal(head(g.repo), g.base);
    assert.match(r.text, /웹 빌드에서 실패/);
    assert.match(r.text, /빌드 깨짐/);
    assert.ok(r.text.includes(g.base.slice(0, 7)), r.text);
    const b = listBackups(h.db).find((y) => y.reason === 'before-update')!;
    assert.ok(r.text.includes(b.path), r.text);
    assert.match(r.text, /다음에 할 일/);
  } finally {
    h.db.close();
  }
});

test('updateCmd --apply: 터미널이 아니고 --yes가 없으면 바꾸지 않고 확인을 요구한다', async () => {
  const h = home();
  const g = repo();
  try {
    const calls: string[] = [];
    const { x } = cliOf(['update', '--from', 'next', '--apply', '--repo', g.repo, '--as', 'user']);
    await assert.rejects(() => capture(() => updateCmd(h.db, x, { steps: fakeSteps(calls) })), /--yes/);
    assert.equal(head(g.repo), g.base);
    assert.deepEqual(calls, []);
  } finally {
    h.db.close();
  }
});

test('updateCmd --apply --yes: 도는 실행이 있으면 거절 까닭을 보이고 0이 아닌 코드', async () => {
  const h = home();
  const g = repo();
  try {
    const calls: string[] = [];
    mkdirSync(join(h.home, 'x'), { recursive: true });
    const { x } = cliOf(['update', '--from', 'next', '--apply', '--yes', '--repo', g.repo, '--as', 'user']);
    const r = await capture(() => updateCmd(h.db, x, { steps: fakeSteps(calls), busy: () => ({ engine_active: ['t_run1'], running_tasks: [], running_turns: [] }) }));
    assert.equal(r.exit, 1, r.text);
    assert.match(r.text, /도는 실행이 있습니다/);
    assert.equal(head(g.repo), g.base);
  } finally {
    h.db.close();
  }
});

// ── 터미널에서 --json으로 불러도 묻기 전에 무엇을 하는지 보인다(JSON 출력을 더럽히지 않게 오류 출력으로).

async function captureBoth(fn: (stderr: string[]) => Promise<void>): Promise<{ stdout: string[]; stderr: string[]; exit: number | undefined }> {
  const [ol, oe] = [console.log, console.error];
  const stdout: string[] = [];
  const stderr: string[] = [];
  console.log = (...a: unknown[]) => void stdout.push(a.join(' '));
  console.error = (...a: unknown[]) => void stderr.push(a.join(' '));
  const before = process.exitCode;
  process.exitCode = undefined;
  try {
    await fn(stderr);
    return { stdout, stderr, exit: process.exitCode as number | undefined };
  } finally {
    console.log = ol;
    console.error = oe;
    process.exitCode = before;
  }
}

test('restoreCmd --json(터미널): 묻기 전에 덮어쓸 것을 보이고, 아니오면 바꾸지 않는다', async () => {
  const h = home();
  try {
    assert.equal(iris(h.home, ['backup', '--as', 'user']).code, 0);
    const b = listBackups(h.db)[0]!;
    updateSettings(h.db, { max_parallel: 7 }, 'user:cli');
    const { x, lines } = cliOf(['restore', b.path, '--json', '--as', 'user']);
    let shown = '';
    const r = await captureBoth((err) => restoreCmd(h.db, x, { interactive: () => true, ask: async () => ((shown = err.join('\n')), false) }));
    assert.equal(r.exit, 1);
    assert.match(shown, /덮어씁니다/, '묻기 전에 보여야 한다');
    assert.match(shown, /iris\.db/);
    assert.ok(shown.includes(b.path), shown);
    assert.deepEqual(lines.map((l) => JSON.parse(l)), [{ restored: false }]);
    assert.equal(r.stdout.join(''), '', 'JSON 출력(표준 출력)에는 미리 보기를 섞지 않는다');
    assert.equal(getSettings(h.db).max_parallel, 7);
  } finally {
    h.db.close();
  }
});

test('updateCmd --apply --json(터미널): 묻기 전에 무엇이 바뀌는지 보이고, 아니오면 바꾸지 않는다', async () => {
  const h = home();
  const g = repo();
  try {
    const calls: string[] = [];
    const { x, lines } = cliOf(['update', '--from', 'next', '--apply', '--json', '--repo', g.repo, '--as', 'user']);
    let shown = '';
    const r = await captureBoth((err) => updateCmd(h.db, x, { steps: fakeSteps(calls), interactive: () => true, ask: async () => ((shown = err.join('\n')), false) }));
    assert.equal(r.exit, 1);
    assert.match(shown, /커밋 2개 앞섬/, '묻기 전에 보여야 한다');
    assert.deepEqual(lines.map((l) => JSON.parse(l)), [{ applied: false }]);
    assert.equal(r.stdout.join(''), '');
    assert.equal(head(g.repo), g.base);
    assert.deepEqual(calls, []);
  } finally {
    h.db.close();
  }
});
