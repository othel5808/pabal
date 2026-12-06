// 운영 명령 2/4 코어: 업데이트(미리 보기 · 반영 · 실패하면 되돌리기).
// 임시 git 저장소 · 임시 데이터 홈 · 가짜 빌드 · 재시작 · 진단으로만 시험한다. 실제 ~/github/iris나 launchctl을 부르지 않는다.
// 시간에 기대지 않는다(엔진 잠금의 heartbeat는 지금 시각으로 적어 "돌고 있음"을 만든다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitIn, tmp } from './helpers.ts';
import { openDb, type Db } from '../src/core/db.ts';
import { writeEngineLock } from '../src/core/settings.ts';
import { listEvents } from '../src/core/events.ts';
import { backupDir } from '../src/core/backup.ts';
import { SERVICE_LABEL } from '../src/cli/more.ts';
import { applyUpdate, checkServicePlist, checkUpdate, countMigrations, defaultRepo, doctorFailures, IRIS_SERVICE_LABEL, type UpdateSteps } from '../src/core/update.ts';
import { createBackup } from '../src/core/backup.ts';
import { readFileSync } from 'node:fs';
import { now } from '../src/core/util.ts';

function dbTs(n: number): string {
  const items = Array.from({ length: n }, (_, i) => `  // 마이그레이션 ${i + 1}, 쉼표 , 와 [ ] 가 든 주석\n  \`\n  CREATE TABLE t${i} (x TEXT DEFAULT '\${a}, [b]');\n  \`,`);
  return `export const X = 1;\nconst MIGRATIONS: string[] = [\n${items.join('\n')}\n];\n\nfunction migrate() {}\n`;
}

const schemaOf = (db: Db) => db.get<{ v: number }>('SELECT max(v) AS v FROM schema_version')!.v;

interface Fx {
  db: Db;
  repo: string;
  base: string;
  next: string;
  calls: string[];
  steps: UpdateSteps;
}

/** main(병합 전) 한 커밋, next 브랜치는 그 위로 두 커밋(마이그레이션 하나 더 · package-lock 바뀜). */
function fixture(over: Partial<UpdateSteps> = {}): Fx {
  const db = openDb(tmp('uphome'));
  const cur = schemaOf(db);
  const repo = tmp('uprepo');
  gitIn(repo, 'init', '-q', '-b', 'main');
  gitIn(repo, 'config', 'core.hooksPath', '/dev/null');
  writeFileSync(join(repo, 'package-lock.json'), '{"v":1}\n');
  gitIn(repo, 'add', '-A');
  writeFileSync(join(repo, 'README.md'), 'one\n');
  gitIn(repo, 'add', '-A');
  gitIn(repo, 'commit', '-q', '-m', 'init');
  const base = gitIn(repo, 'rev-parse', 'HEAD');
  gitIn(repo, 'checkout', '-q', '-b', 'next');
  writeFileSync(join(repo, 'README.md'), 'two\n');
  mkdirSync(join(repo, 'src', 'core'), { recursive: true });
  writeFileSync(join(repo, 'src', 'core', 'db.ts'), dbTs(cur + 1));
  gitIn(repo, 'add', '-A');
  gitIn(repo, 'commit', '-q', '-m', 'feat: 둘째');
  writeFileSync(join(repo, 'package-lock.json'), '{"v":2}\n');
  gitIn(repo, 'add', '-A');
  gitIn(repo, 'commit', '-q', '-m', 'chore: 셋째');
  const next = gitIn(repo, 'rev-parse', 'HEAD');
  gitIn(repo, 'checkout', '-q', 'main');
  const calls: string[] = [];
  const steps: UpdateSteps = {
    build: () => void calls.push('build'),
    canRestart: () => ({ ok: true, reason: null }),
    restart: () => void calls.push('restart'),
    doctor: () => void calls.push('doctor'),
    ...over,
  };
  return { db, repo, base, next, calls, steps };
}

const head = (repo: string) => gitIn(repo, 'rev-parse', 'HEAD');
const backups = (db: Db) => readdirSync(backupDir(db.home)).filter((n) => n.endsWith('.tar.gz'));
const listBackupsSafe = (db: Db) => {
  try {
    return backups(db);
  } catch {
    return [];
  }
};
const types = (db: Db) => listEvents(db, { limit: 200 }).map((e) => e.type as string);

test('서비스 이름이 iris service와 같다', () => {
  assert.equal(IRIS_SERVICE_LABEL, SERVICE_LABEL);
});

test('countMigrations: 템플릿 · 주석 · 문자열 안의 쉼표와 괄호를 세지 않는다, 배열이 없으면 null', () => {
  assert.equal(countMigrations(dbTs(3)), 3);
  assert.equal(countMigrations(dbTs(1)), 1);
  assert.equal(countMigrations('const MIGRATIONS: string[] = [];'), 0);
  assert.equal(countMigrations("const MIGRATIONS: string[] = ['a', \"b, c\", `d${'['}`];"), 3);
  assert.equal(countMigrations('export const NOTHING = 1;'), null);
  assert.equal(countMigrations('const MIGRATIONS: string[] = [ `끝나지 않음'), null);
});

test('check: 커밋 수 · 제목 · 빨리감기 가능 · 구조 버전 변화 · 패키지 바뀜 · 깨끗함 · 재시작 가능을 보이고 아무것도 바꾸지 않는다', () => {
  const f = fixture();
  const r = checkUpdate({ repo: f.repo, from: 'next', db: f.db, steps: f.steps });
  assert.equal(r.branch, 'main');
  assert.equal(r.head, f.base);
  assert.equal(r.from_commit, f.next);
  assert.equal(r.ahead, 2);
  assert.deepEqual(r.commits.map((c) => c.subject), ['chore: 셋째', 'feat: 둘째']);
  assert.equal(r.fast_forward, true);
  assert.equal(r.schema.current, schemaOf(f.db));
  assert.equal(r.schema.from, schemaOf(f.db) + 1);
  assert.deepEqual(r.packages_changed, ['package-lock.json']);
  assert.equal(r.clean, true);
  assert.equal(r.busy.any, false);
  assert.equal(r.restart.ok, true);
  assert.equal(r.can_apply, true);
  assert.deepEqual(r.problems, []);
  assert.equal(head(f.repo), f.base);
  assert.deepEqual(listBackupsSafe(f.db), []);
  assert.deepEqual(f.calls, []);
});

test('check: 재시작할 수 없으면 까닭과 안내를 싣고 반영할 수 없다고 보인다', () => {
  const f = fixture({ canRestart: () => ({ ok: false, reason: '상주 실행이 설치돼 있지 않습니다' }) });
  const r = checkUpdate({ repo: f.repo, from: 'next', db: f.db, steps: f.steps });
  assert.equal(r.restart.ok, false);
  assert.match(r.restart.reason ?? '', /설치돼 있지 않/);
  assert.match(r.restart.hint ?? '', /iris service install/);
  assert.equal(r.can_apply, false);
  assert.ok(r.problems.some((p) => p.code === 'cannot_restart'));
});

test('check: 도는 실행 · 더러운 작업 폴더 · 빨리감기 불가를 알린다', () => {
  const f = fixture();
  writeEngineLock(f.db, { owner: 'x', pid: process.pid, heartbeat: now(), started_at: now(), version: 'v', active: ['t_run1'] });
  writeFileSync(join(f.repo, 'README.md'), 'dirty\n');
  gitIn(f.repo, 'checkout', '-q', '-b', 'side');
  gitIn(f.repo, 'commit', '-q', '-am', 'side');
  writeFileSync(join(f.repo, 'README.md'), 'dirty again\n');
  const r = checkUpdate({ repo: f.repo, from: 'next', db: f.db, steps: f.steps });
  assert.equal(r.busy.any, true);
  assert.deepEqual(r.busy.engine_active, ['t_run1']);
  assert.equal(r.clean, false);
  assert.equal(r.fast_forward, false);
  assert.equal(r.can_apply, false);
  const codes = r.problems.map((p) => p.code).sort();
  assert.deepEqual(codes, ['busy', 'dirty', 'not_fast_forward']);
});

test('check: 없는 브랜치는 오류', () => {
  const f = fixture();
  assert.throws(() => checkUpdate({ repo: f.repo, from: 'nope', db: f.db, steps: f.steps }), (e: any) => e.code === 'unknown_ref');
});

test('apply 성공: HEAD가 from이 되고 백업이 생기고 걸음이 차례로 불리며 사건이 남는다', async () => {
  const f = fixture();
  const order: string[] = [];
  const steps: UpdateSteps = {
    ...f.steps,
    build: (c) => void order.push(`build@${head(c.repo).slice(0, 7)}`),
    restart: () => void order.push(`restart`),
    doctor: () => void order.push('doctor'),
  };
  const r = await applyUpdate({ repo: f.repo, from: 'next', db: f.db, steps, actor: 'user:test' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(head(f.repo), f.next);
  assert.equal(r.before, f.base);
  assert.equal(r.after, f.next);
  assert.deepEqual(order, [`build@${f.next.slice(0, 7)}`, 'restart', 'doctor']);
  assert.ok(r.backup && r.backup.reason === 'before-update');
  assert.equal(listBackupsSafe(f.db).length, 1);
  const t = types(f.db);
  assert.ok(t.includes('update.started') && t.includes('update.succeeded'), t.join(','));
  assert.ok(t.includes('backup.created'));
  const ev = listEvents(f.db, { limit: 200 }).find((e) => e.type === 'update.succeeded')!;
  assert.equal(ev.actor, 'user:test');
});

for (const step of ['build', 'restart', 'doctor'] as const) {
  test(`apply: ${step}가 실패하면 HEAD가 병합 전으로 돌아오고 실패 걸음 · 오류 · 백업 경로가 결과에 있다`, async () => {
    const f = fixture();
    const seen: string[] = [];
    const steps: UpdateSteps = {
      ...f.steps,
      build: (c) => {
        seen.push(`build@${head(c.repo).slice(0, 7)}`);
        if (step === 'build' && head(c.repo) === f.next) throw new Error('빌드 깨짐');
      },
      restart: (c) => {
        seen.push(`restart@${head(c.repo).slice(0, 7)}`);
        if (step === 'restart' && head(c.repo) === f.next) throw new Error('재시작 명령이 1로 끝남');
      },
      doctor: () => {
        seen.push('doctor');
        if (step === 'doctor') throw new Error('진단 실패: 엔진');
      },
    };
    const r = await applyUpdate({ repo: f.repo, from: 'next', db: f.db, steps });
    assert.equal(r.ok, false);
    assert.equal(r.failed_step, step);
    assert.match(r.error ?? '', step === 'build' ? /빌드 깨짐/ : step === 'restart' ? /1로 끝남/ : /진단 실패/);
    assert.equal(head(f.repo), f.base);
    assert.equal(r.rolled_back, true);
    assert.ok(r.backup && listBackupsSafe(f.db).length === 1);
    assert.match(r.hint ?? '', /iris restore/);
    assert.ok((r.hint ?? '').includes(r.backup!.path));
    const b = f.base.slice(0, 7);
    const n = f.next.slice(0, 7);
    // 되돌린 뒤: 빌드는 시작됐으면 옛 코드로 다시, 재시작은 시작됐으면 옛 코드로 다시.
    const expect = step === 'build' ? [`build@${n}`, `build@${b}`]
      : step === 'restart' ? [`build@${n}`, `restart@${n}`, `build@${b}`, `restart@${b}`]
        : [`build@${n}`, `restart@${n}`, 'doctor', `build@${b}`, `restart@${b}`];
    assert.deepEqual(seen, expect);
    const ev = listEvents(f.db, { limit: 200 }).find((e) => e.type === 'update.failed');
    assert.ok(ev, types(f.db).join(','));
    const data = ev!.data as { step: string; rolled_back: boolean };
    assert.equal(data.step, step);
    assert.equal(data.rolled_back, true);
  });
}

test('apply: 도는 실행이 있으면 거절하고 아무것도 바꾸지 않는다', async () => {
  const f = fixture();
  writeEngineLock(f.db, { owner: 'x', pid: process.pid, heartbeat: now(), started_at: now(), version: 'v', active: ['t_run1'] });
  const r = await applyUpdate({ repo: f.repo, from: 'next', db: f.db, steps: f.steps });
  assert.equal(r.ok, false);
  assert.equal(r.refused, true);
  assert.ok(r.problems.some((p) => p.code === 'busy'));
  assert.equal(head(f.repo), f.base);
  assert.deepEqual(listBackupsSafe(f.db), []);
  assert.deepEqual(f.calls, []);
  assert.ok(types(f.db).includes('update.refused'));
});

test('apply: 엔진 잠금 없이 실행 중 작업만 있어도 거절', async () => {
  const f = fixture();
  // 엔진 잠금 없이 DB에 실행 중 작업만 있는 경우.
  const busyQuery = { tasks: ['t_a'] };
  const r = await applyUpdate({ repo: f.repo, from: 'next', db: f.db, steps: f.steps, busy: () => ({ engine_active: [], running_tasks: busyQuery.tasks, running_turns: [] }) });
  assert.equal(r.ok, false);
  assert.equal(r.refused, true);
  assert.equal(head(f.repo), f.base);
  assert.deepEqual(f.calls, []);
});

test('apply: 빨리감기가 안 되면 거절', async () => {
  const f = fixture();
  writeFileSync(join(f.repo, 'README.md'), 'diverged\n');
  gitIn(f.repo, 'commit', '-q', '-am', 'diverged');
  const h = head(f.repo);
  const r = await applyUpdate({ repo: f.repo, from: 'next', db: f.db, steps: f.steps });
  assert.equal(r.ok, false);
  assert.equal(r.refused, true);
  assert.ok(r.problems.some((p) => p.code === 'not_fast_forward'));
  assert.equal(head(f.repo), h);
  assert.deepEqual(listBackupsSafe(f.db), []);
  assert.deepEqual(f.calls, []);
});

test('apply: 작업 폴더가 더러우면 거절', async () => {
  const f = fixture();
  writeFileSync(join(f.repo, 'README.md'), 'dirty\n');
  const r = await applyUpdate({ repo: f.repo, from: 'next', db: f.db, steps: f.steps });
  assert.equal(r.refused, true);
  assert.ok(r.problems.some((p) => p.code === 'dirty'));
  assert.equal(head(f.repo), f.base);
  assert.deepEqual(f.calls, []);
});

test('apply: 이미 최신이면 거절', async () => {
  const f = fixture();
  gitIn(f.repo, 'merge', '-q', '--ff-only', 'next');
  const r = await applyUpdate({ repo: f.repo, from: 'next', db: f.db, steps: f.steps });
  assert.equal(r.refused, true);
  assert.ok(r.problems.some((p) => p.code === 'up_to_date'));
  assert.deepEqual(f.calls, []);
});

test('apply: 재시작할 수 없는 환경이면 성공으로 끝나지 않고 거절된다 — HEAD · 백업 폴더 · 빌드 호출이 그대로', async () => {
  const f = fixture({ canRestart: () => ({ ok: false, reason: '상주 실행이 설치돼 있지 않습니다' }) });
  const r = await applyUpdate({ repo: f.repo, from: 'next', db: f.db, steps: f.steps });
  assert.equal(r.ok, false);
  assert.equal(r.refused, true);
  assert.ok(r.problems.some((p) => p.code === 'cannot_restart'));
  assert.equal(head(f.repo), f.base);
  assert.deepEqual(listBackupsSafe(f.db), []);
  assert.deepEqual(f.calls, []);
  assert.ok(!types(f.db).includes('backup.created'));
});

test('apply: 재시작 직전에 실행이 생기면 재시작하지 않고 실패 걸음 restart로 되돌린다', async () => {
  const f = fixture();
  let n = 0;
  const r = await applyUpdate({
    repo: f.repo, from: 'next', db: f.db, steps: f.steps,
    busy: () => (n++ === 0 ? { engine_active: [], running_tasks: [], running_turns: [] } : { engine_active: ['t_new'], running_tasks: [], running_turns: [] }),
  });
  assert.equal(r.ok, false);
  assert.equal(r.failed_step, 'restart');
  assert.equal(head(f.repo), f.base);
  assert.ok(!f.calls.includes('restart'), f.calls.join(','));
});

test('기본 재시작 확인: 상주 실행 설정이 없거나 다른 데이터 홈이면 재시작할 수 없다(launchctl을 부르기 전에)', { skip: process.platform !== 'darwin' }, async () => {
  const { defaultSteps } = await import('../src/core/update.ts');
  const { servicePlist } = await import('../src/cli/more.ts');
  const db = openDb(tmp('uphome'));
  const agents = tmp('agents');
  const old = process.env.IRIS_LAUNCH_AGENTS;
  process.env.IRIS_LAUNCH_AGENTS = agents;
  try {
    const none = defaultSteps().canRestart({ repo: agents, db });
    assert.equal(none.ok, false);
    assert.match(none.reason ?? '', /설치돼 있지 않/);
    writeFileSync(join(agents, `${SERVICE_LABEL}.plist`), servicePlist({ home: tmp('otherhome'), logDir: agents }));
    const other = defaultSteps().canRestart({ repo: agents, db });
    assert.equal(other.ok, false);
    assert.match(other.reason ?? '', /다른 데이터 홈/);
  } finally {
    if (old === undefined) delete process.env.IRIS_LAUNCH_AGENTS;
    else process.env.IRIS_LAUNCH_AGENTS = old;
    db.close();
  }
});

test('서비스 설정 확인: 다른 저장소의 서비스면 같은 데이터 홈이어도 재시작할 수 없다, 이 저장소 · 이 데이터 홈이면 된다', async () => {
  const { servicePlist } = await import('../src/cli/more.ts');
  const home = tmp('uphome');
  // servicePlist는 이 코드(지금 저장소)의 bin/iris.mjs를 적는다.
  const plist = servicePlist({ home, logDir: home });
  const mine = checkServicePlist(plist, { home, repo: defaultRepo() });
  assert.equal(mine.ok, true, mine.reason ?? '');
  const other = checkServicePlist(plist, { home, repo: tmp('otherrepo') });
  assert.equal(other.ok, false);
  assert.match(other.reason ?? '', /다른 저장소/);
  const otherHome = checkServicePlist(plist, { home: tmp('otherhome'), repo: defaultRepo() });
  assert.equal(otherHome.ok, false);
  assert.match(otherHome.reason ?? '', /다른 데이터 홈/);
  const broken = checkServicePlist('<plist></plist>', { home, repo: defaultRepo() });
  assert.equal(broken.ok, false);
});

test('apply: 백업하는 사이 HEAD가 바뀌면 되돌리지 않고(reset 없이) 실패한다 — 다른 커밋 · 변경이 남는다', async () => {
  const f = fixture();
  let other = '';
  const r = await applyUpdate({
    repo: f.repo, from: 'next', db: f.db, steps: f.steps,
    backup: (db, o) => {
      const b = createBackup(db, o);
      writeFileSync(join(f.repo, 'README.md'), 'someone else\n');
      gitIn(f.repo, 'commit', '-q', '-am', 'other work');
      other = head(f.repo);
      writeFileSync(join(f.repo, 'README.md'), 'uncommitted\n');
      return b;
    },
  });
  assert.equal(r.ok, false);
  assert.equal(r.failed_step, 'merge');
  assert.equal(r.rolled_back, false);
  assert.equal(head(f.repo), other);
  assert.equal(readFileSync(join(f.repo, 'README.md'), 'utf8'), 'uncommitted\n');
  assert.deepEqual(f.calls, []);
  assert.ok(r.backup);
});

test('apply: 백업하는 사이 작업 폴더가 더러워지면 병합하지 않고 실패한다 — 변경이 남는다', async () => {
  const f = fixture();
  const r = await applyUpdate({
    repo: f.repo, from: 'next', db: f.db, steps: f.steps,
    backup: (db, o) => {
      const b = createBackup(db, o);
      writeFileSync(join(f.repo, 'README.md'), 'edited\n');
      return b;
    },
  });
  assert.equal(r.ok, false);
  assert.equal(r.failed_step, 'merge');
  assert.equal(r.rolled_back, false);
  assert.equal(head(f.repo), f.base);
  assert.equal(readFileSync(join(f.repo, 'README.md'), 'utf8'), 'edited\n');
  assert.deepEqual(f.calls, []);
});

test('apply: 병합 뒤 걸음 중에 HEAD가 다른 커밋으로 바뀌었으면 되돌리지 않는다', async () => {
  const f = fixture();
  let other = '';
  const r = await applyUpdate({
    repo: f.repo, from: 'next', db: f.db,
    steps: {
      ...f.steps,
      build: () => {
        writeFileSync(join(f.repo, 'README.md'), 'someone else\n');
        gitIn(f.repo, 'commit', '-q', '-am', 'other work');
        other = head(f.repo);
        throw new Error('빌드 깨짐');
      },
    },
  });
  assert.equal(r.ok, false);
  assert.equal(r.failed_step, 'build');
  assert.equal(r.rolled_back, false);
  assert.equal(head(f.repo), other);
  assert.match(r.hint ?? '', /되돌리지 않았습니다/);
});

test('apply: 병합 뒤 걸음 중에 추적 파일이 바뀌었으면 되돌리지 않는다(변경을 지우지 않음)', async () => {
  const f = fixture();
  const r = await applyUpdate({
    repo: f.repo, from: 'next', db: f.db,
    steps: {
      ...f.steps,
      build: () => {
        writeFileSync(join(f.repo, 'README.md'), 'hand edit\n');
        throw new Error('빌드 깨짐');
      },
    },
  });
  assert.equal(r.rolled_back, false);
  assert.equal(head(f.repo), f.next);
  assert.equal(readFileSync(join(f.repo, 'README.md'), 'utf8'), 'hand edit\n');
});

test('진단 판정: 어느 항목이든 실패면 진단 실패다', () => {
  assert.deepEqual(doctorFailures([{ name: 'Node.js', ok: true, detail: '' }, { name: '웹 화면', ok: true, detail: '' }]), []);
  const bad = doctorFailures([
    { name: 'Node.js', ok: true, detail: '' },
    { name: '프로젝트 a', ok: false, detail: '폴더 없음' },
    { name: '흔들린 시험(7일)', ok: false, detail: 'x 5번' },
  ]);
  assert.deepEqual(bad.map((c) => c.name), ['프로젝트 a', '흔들린 시험(7일)']);
});
