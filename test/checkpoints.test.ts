// 되돌리기 1/4 코어: 그림자 저장소 스냅숏 · 미리 보기 · 복원 · 한도와 정리 · 켜짐 판정.
// 시간에 기대지 않는다 — 손으로 고친 파일 판정은 기준 시각(since)과 파일 시각(utimes)을 직접 넣어 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { gitIn, tmp, world } from './helpers.ts';
import { openDb } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createSession, deleteSession } from '../src/core/sessions.ts';
import { getSettings, updateSettings } from '../src/core/settings.ts';
import { listEvents } from '../src/core/events.ts';
import {
  checkpointDir, checkpointOwner, checkpointRunnerNote, checkpointUsage, checkpointsWanted, deleteCheckpoints, ensureTurnCheckpoint,
  listCheckpoints, previewRestore, pruneCheckpoints, restoreCheckpoint, takeCheckpoint,
} from '../src/core/checkpoints.ts';
import { changesWorkspace } from '../src/agent/tools.ts';

function chatWorld(files?: Record<string, string>) {
  const w = world({ verify: [] }, files);
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'auto' }, 't');
  const s = createSession(w.db, { profile: prof.id, project: 'demo' }, 'user:test');
  return { ...w, prof, s };
}

const read = (p: string) => readFileSync(p, 'utf8');
const userGitState = (repo: string) => ({
  head: gitIn(repo, 'rev-parse', 'HEAD'),
  branch: gitIn(repo, 'branch', '--show-current'),
  index: gitIn(repo, 'ls-files', '-s'),
  status: gitIn(repo, 'status', '--porcelain'),
  stash: gitIn(repo, 'stash', 'list'),
  refs: gitIn(repo, 'for-each-ref', '--format=%(refname)'),
  config: read(join(repo, '.git', 'config')),
});

test('git 저장소: 남기기 → 바꾸기 → 미리 보기 → 복원, 사용자 .git(HEAD · 인덱스 · stash · 참조 · 설정)은 그대로', () => {
  const w = chatWorld({ 'a.txt': 'one\n', 'b.txt': 'bee\n' });
  try {
    writeFileSync(join(w.repo, 'staged.txt'), 'staged\n');
    gitIn(w.repo, 'add', 'staged.txt'); // 사용자가 스테이징해 둔 것
    const before = userGitState(w.repo);

    const cp = takeCheckpoint(w.db, w.s.id, { reason: 'turn', turn_id: 't1', label: '파일을 고쳐줘' });
    assert.equal(cp.n, 1);
    assert.equal(cp.files, 3, 'a · b · staged');
    assert.equal(cp.changed, 3, '첫 스냅숏은 전체가 바뀐 파일');
    assert.deepEqual(userGitState(w.repo), before, '스냅숏을 남겨도 사용자 저장소는 그대로');
    assert.ok(existsSync(checkpointDir(w.db.home, w.s.id)), '데이터 홈 아래에 둔다');
    assert.ok(!checkpointDir(w.db.home, w.s.id).startsWith(w.repo));

    // 에이전트가 바꾼 셈: 고침 · 새 파일 · 지움
    writeFileSync(join(w.repo, 'a.txt'), 'changed\n');
    writeFileSync(join(w.repo, 'new.txt'), 'new\n');
    rmSync(join(w.repo, 'b.txt'));
    mkdirSync(join(w.repo, 'deep', 'er'), { recursive: true });
    writeFileSync(join(w.repo, 'deep', 'er', 'x.txt'), 'x\n');

    const pv = previewRestore(w.db, w.s.id, 1, { since: Date.now() + 3_600_000 });
    const by = Object.fromEntries(pv.files.map((f) => [f.path, f.action]));
    assert.deepEqual(by, { 'a.txt': 'modify', 'b.txt': 'create', 'new.txt': 'delete', 'deep/er/x.txt': 'delete' });
    assert.ok(pv.files.every((f) => !f.hand_edited));
    assert.equal(listCheckpoints(w.db, w.s.id).length, 1, '미리 보기는 스냅숏을 늘리지 않는다');

    const r = restoreCheckpoint(w.db, w.s.id, 1, { actor: 'user:test' });
    assert.equal(read(join(w.repo, 'a.txt')), 'one\n');
    assert.equal(read(join(w.repo, 'b.txt')), 'bee\n');
    assert.ok(!existsSync(join(w.repo, 'new.txt')));
    assert.ok(!existsSync(join(w.repo, 'deep')), '비게 된 폴더도 치운다');
    assert.equal(r.files.length, 4);
    assert.equal(r.undo, 2, '복원 직전 상태를 스냅숏으로 남긴다');
    const list = listCheckpoints(w.db, w.s.id);
    assert.deepEqual(list.map((c) => [c.n, c.reason]), [[1, 'turn'], [2, 'restore']]);

    const after = userGitState(w.repo);
    assert.deepEqual({ ...after, status: '' }, { ...before, status: '' }, 'HEAD · 브랜치 · 인덱스 · stash · 참조 · 설정 그대로');
    assert.equal(after.status, before.status, '작업 트리도 스냅숏 시점과 같다');

    // 되돌리기를 되돌린다
    restoreCheckpoint(w.db, w.s.id, 2, { actor: 'user:test' });
    assert.equal(read(join(w.repo, 'a.txt')), 'changed\n');
    assert.equal(read(join(w.repo, 'new.txt')), 'new\n');
    assert.ok(!existsSync(join(w.repo, 'b.txt')));
    assert.equal(read(join(w.repo, 'deep', 'er', 'x.txt')), 'x\n');

    const types = listEvents(w.db).map((e) => e.type);
    assert.ok(types.includes('checkpoint.created') && types.includes('checkpoint.restored'));
    const restored = listEvents(w.db).filter((e) => e.type === 'checkpoint.restored');
    assert.equal(restored[0]!.data.session_id, w.s.id);
    assert.equal(restored[0]!.data.n, 1);
  } finally {
    w.cleanup();
  }
});

test('git 저장소가 아닌 폴더에서도 남기고 복원한다 · 파일 하나만 복원', () => {
  const home = tmp('home');
  const dir = tmp('plain');
  const db = openDb(home);
  try {
    const { account } = addAccount(db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
    const prof = addProfile(db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1' }, 't');
    const s = createSession(db, { profile: prof.id, cwd: dir }, 'user:test');
    writeFileSync(join(dir, 'x.txt'), 'x1\n');
    writeFileSync(join(dir, 'y.txt'), 'y1\n');
    takeCheckpoint(db, s.id, { reason: 'turn', turn_id: null, label: 'a' });
    assert.ok(!existsSync(join(dir, '.git')), '사용자 폴더에 .git을 만들지 않는다');
    writeFileSync(join(dir, 'x.txt'), 'x2\n');
    writeFileSync(join(dir, 'y.txt'), 'y2\n');

    const pv = previewRestore(db, s.id, 1, { file: 'y.txt' });
    assert.deepEqual(pv.files.map((f) => [f.path, f.action]), [['y.txt', 'modify']]);
    const r = restoreCheckpoint(db, s.id, 1, { file: 'y.txt', actor: 'user:test' });
    assert.deepEqual(r.files.map((f) => f.path), ['y.txt']);
    assert.equal(read(join(dir, 'y.txt')), 'y1\n');
    assert.equal(read(join(dir, 'x.txt')), 'x2\n', '고른 파일만 되돌린다');
    assert.throws(() => previewRestore(db, s.id, 1, { file: '../escape.txt' }), /작업 폴더/);
    assert.throws(() => previewRestore(db, s.id, 99), /스냅숏/);
  } finally {
    db.close();
    rmSync(home, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test('스냅숏 뒤 사람이 손으로 고친 파일을 미리 보기에 드러낸다(마지막 요청이 끝난 뒤 바뀐 파일)', () => {
  const w = chatWorld({ 'a.txt': '1\n', 'b.txt': '1\n' });
  try {
    takeCheckpoint(w.db, w.s.id, { reason: 'turn', turn_id: null, label: 'a' });
    writeFileSync(join(w.repo, 'a.txt'), 'agent\n');
    writeFileSync(join(w.repo, 'b.txt'), 'human\n');
    const since = 1_700_000_000_000;
    utimesSync(join(w.repo, 'a.txt'), new Date(since - 60_000), new Date(since - 60_000)); // 요청이 끝나기 전에 바뀜
    utimesSync(join(w.repo, 'b.txt'), new Date(since + 60_000), new Date(since + 60_000)); // 끝난 뒤에 바뀜
    const pv = previewRestore(w.db, w.s.id, 1, { since });
    assert.deepEqual(pv.files.map((f) => [f.path, f.hand_edited]), [['a.txt', false], ['b.txt', true]]);

    // since를 주지 않으면 이 대화의 마지막으로 끝난 요청 시각을 쓴다
    w.db.run("INSERT INTO turns (id, session_id, status, input, created_by, created_at, ended_at) VALUES ('tu_x', ?, 'done', 'q', 't', ?, ?)", w.s.id, since, since);
    assert.deepEqual(previewRestore(w.db, w.s.id, 1).files.map((f) => [f.path, f.hand_edited]), [['a.txt', false], ['b.txt', true]]);
    assert.equal(previewRestore(w.db, w.s.id, 1).since, since);
  } finally {
    w.cleanup();
  }
});

test('요청이 끝난 뒤 사람이 지운 파일도 미리 보기에 손 편집으로 드러낸다(남은 폴더 시각으로 가름)', () => {
  const w = chatWorld({ 'a.txt': '1\n' });
  try {
    mkdirSync(join(w.repo, 'sub', 'deep'), { recursive: true });
    mkdirSync(join(w.repo, 'keep'));
    for (const f of ['sub/b.txt', 'sub/deep/c.txt', 'keep/d.txt']) writeFileSync(join(w.repo, f), '1\n');
    takeCheckpoint(w.db, w.s.id, { reason: 'turn', turn_id: null, label: 'a' });
    rmSync(join(w.repo, 'sub', 'b.txt'));
    rmSync(join(w.repo, 'sub', 'deep'), { recursive: true });
    rmSync(join(w.repo, 'keep', 'd.txt'));
    const since = 1_700_000_000_000;
    utimesSync(join(w.repo, 'keep'), new Date(since - 60_000), new Date(since - 60_000)); // 요청이 끝나기 전에 지움(에이전트)
    utimesSync(join(w.repo, 'sub'), new Date(since + 60_000), new Date(since + 60_000)); // 끝난 뒤에 지움(사람)
    const pv = previewRestore(w.db, w.s.id, 1, { since });
    assert.deepEqual(pv.files.map((f) => [f.path, f.action, f.hand_edited]), [
      ['keep/d.txt', 'create', false],
      ['sub/b.txt', 'create', true],
      ['sub/deep/c.txt', 'create', true],
    ]);
  } finally {
    w.cleanup();
  }
});

test('.gitignore는 따르고 · .git은 늘 빼고 · 상한을 넘는 큰 파일은 건너뛰고 기록한다(복원이 큰 파일을 지우지 않는다)', () => {
  const w = chatWorld({ '.gitignore': 'secret.env\nbuild/\n', 'a.txt': 'a\n' });
  try {
    updateSettings(w.db, { checkpoint_file_mb: 1 }, 'user:test');
    writeFileSync(join(w.repo, 'secret.env'), 'TOKEN=x\n');
    mkdirSync(join(w.repo, 'build'));
    writeFileSync(join(w.repo, 'build', 'out.js'), 'x');
    writeFileSync(join(w.repo, 'big.bin'), Buffer.alloc(1024 * 1024 + 10, 1));
    const cp = takeCheckpoint(w.db, w.s.id, { reason: 'turn', turn_id: null, label: 'a' });
    assert.deepEqual(cp.skipped, ['big.bin']);
    assert.equal(cp.files, 2, '.gitignore · a.txt — 무시 파일 · 큰 파일 · .git은 없다');
    const created = listEvents(w.db).filter((e) => e.type === 'checkpoint.created').at(-1)!;
    assert.deepEqual(created.data.skipped, ['big.bin'], '건너뛴 사실이 사건 기록에 남는다');

    writeFileSync(join(w.repo, 'a.txt'), 'b\n');
    writeFileSync(join(w.repo, 'secret.env'), 'TOKEN=y\n');
    const pv = previewRestore(w.db, w.s.id, 1);
    assert.deepEqual(pv.files.map((f) => f.path), ['a.txt'], '무시 파일 · 큰 파일은 복원 대상이 아니다');
    restoreCheckpoint(w.db, w.s.id, 1, { actor: 'user:test' });
    assert.equal(read(join(w.repo, 'secret.env')), 'TOKEN=y\n');
    assert.ok(existsSync(join(w.repo, 'big.bin')));
    assert.ok(existsSync(join(w.repo, 'build', 'out.js')));
  } finally {
    w.cleanup();
  }
});

test('한도: 개수를 넘으면 오래된 것부터 지우고 사건을 남긴다 · 정리는 지운 대화의 남은 폴더도 치운다', () => {
  const w = chatWorld({ 'a.txt': '0\n' });
  try {
    updateSettings(w.db, { checkpoint_max_count: 3 }, 'user:test');
    for (let i = 1; i <= 5; i++) {
      writeFileSync(join(w.repo, 'a.txt'), `${i}\n`);
      takeCheckpoint(w.db, w.s.id, { reason: 'turn', turn_id: `t${i}`, label: `요청 ${i}` });
    }
    assert.deepEqual(listCheckpoints(w.db, w.s.id).map((c) => c.n), [3, 4, 5]);
    const pruned = listEvents(w.db).filter((e) => e.type === 'checkpoint.pruned');
    assert.ok(pruned.length >= 1);
    assert.equal(pruned[0]!.data.session_id, w.s.id);
    // 남은 것은 여전히 복원된다
    restoreCheckpoint(w.db, w.s.id, 3, { actor: 'user:test' });
    assert.equal(read(join(w.repo, 'a.txt')), '3\n');

    const u = checkpointUsage(w.db);
    assert.equal(u.length, 1);
    assert.equal(u[0]!.session_id, w.s.id);
    assert.ok(u[0]!.bytes > 0);
    assert.equal(u[0]!.orphan, false);

    // 크기 한도: 아주 작게 두면 가장 최근 것 하나만 남긴다
    updateSettings(w.db, { checkpoint_max_mb: 1 }, 'user:test');
    writeFileSync(join(w.repo, 'noise.bin'), randomBytes(700_000));
    takeCheckpoint(w.db, w.s.id, { reason: 'turn', turn_id: 'tb1', label: 'b1' });
    writeFileSync(join(w.repo, 'noise.bin'), randomBytes(700_000));
    takeCheckpoint(w.db, w.s.id, { reason: 'turn', turn_id: 'tb2', label: 'b2' });
    const left = listCheckpoints(w.db, w.s.id);
    assert.equal(left.at(-1)!.turn_id, 'tb2', '가장 최근 것은 남긴다');
    assert.ok(!left.some((c) => c.turn_id === 'tb1'), '크기를 넘으면 오래된 것부터 지운다');

    // 남은 폴더(대화가 없는 것)는 정리가 치운다
    mkdirSync(join(w.db.home, 'checkpoints', 's_gone'), { recursive: true });
    const r = pruneCheckpoints(w.db);
    assert.ok(r.removed_sessions.includes('s_gone'));
    assert.ok(!existsSync(join(w.db.home, 'checkpoints', 's_gone')));
  } finally {
    w.cleanup();
  }
});

test('한도: 전체 크기는 모든 대화를 합쳐 재고, 넘으면 대화를 가리지 않고 가장 오래된 스냅숏부터 지운다', () => {
  const w = chatWorld({ 'a.txt': '0\n' });
  try {
    const other = createSession(w.db, { profile: w.prof.id, project: 'demo' }, 'user:test');
    // 대화마다는 한도(1MB) 아래지만 합치면 넘는다
    writeFileSync(join(w.repo, 'noise.bin'), randomBytes(400_000));
    takeCheckpoint(w.db, other.id, { reason: 'turn', turn_id: 'o1', label: 'o1' });
    writeFileSync(join(w.repo, 'noise.bin'), randomBytes(400_000));
    takeCheckpoint(w.db, other.id, { reason: 'turn', turn_id: 'o2', label: 'o2' });
    updateSettings(w.db, { checkpoint_max_mb: 1 }, 'user:test');
    writeFileSync(join(w.repo, 'noise.bin'), randomBytes(400_000));
    takeCheckpoint(w.db, w.s.id, { reason: 'turn', turn_id: 's1', label: 's1' });
    assert.deepEqual(listCheckpoints(w.db, other.id).map((c) => c.turn_id), ['o2'], '다른 대화의 가장 오래된 것부터 지웠다');
    assert.deepEqual(listCheckpoints(w.db, w.s.id).map((c) => c.turn_id), ['s1']);
    const pruned = listEvents(w.db).filter((e) => e.type === 'checkpoint.pruned');
    assert.equal(pruned.at(-1)!.data.session_id, other.id, '지운 대화의 id로 사건을 남긴다');
    const total = checkpointUsage(w.db).reduce((a, u) => a + u.bytes, 0);
    assert.ok(total <= 1024 * 1024, `합계가 한도 아래(${total})`);

    // 정리 명령도 합계로 재고, 대화마다 가장 최근 하나는 남긴다
    writeFileSync(join(w.repo, 'noise.bin'), randomBytes(700_000));
    takeCheckpoint(w.db, other.id, { reason: 'turn', turn_id: 'o3', label: 'o3', prune: false });
    const r = pruneCheckpoints(w.db);
    assert.deepEqual(r.removed[other.id], [2]);
    assert.deepEqual(listCheckpoints(w.db, other.id).map((c) => c.turn_id), ['o3']);
    assert.deepEqual(listCheckpoints(w.db, w.s.id).map((c) => c.turn_id), ['s1']);
  } finally {
    w.cleanup();
  }
});

test('대화를 지우면 그 스냅숏도 지운다', () => {
  const w = chatWorld();
  try {
    takeCheckpoint(w.db, w.s.id, { reason: 'turn', turn_id: null, label: 'a' });
    assert.ok(existsSync(checkpointDir(w.db.home, w.s.id)));
    deleteSession(w.db, w.s.id, 'user:test');
    assert.ok(!existsSync(checkpointDir(w.db.home, w.s.id)));
    deleteCheckpoints(w.db.home, w.s.id); // 없어도 오류가 아니다
  } finally {
    w.cleanup();
  }
});

test('켜짐 판정: 설정 꺼짐(기본)이면 남기지 않고 · yolo 대화면 남기고 · 큐 작업 세션은 늘 빼고 · 하위 대화는 맨 위 대화의 것으로 남긴다', () => {
  const w = chatWorld();
  try {
    assert.equal(getSettings(w.db).checkpoints, false, '기본은 꺼짐');
    assert.equal(checkpointsWanted(w.db, w.s), false);
    const y = createSession(w.db, { profile: w.prof.id, project: 'demo', yolo: true }, 'user:test');
    assert.equal(checkpointsWanted(w.db, y), true, 'yolo면 설정과 상관없이 남긴다');
    updateSettings(w.db, { checkpoints: true }, 'user:test');
    assert.equal(checkpointsWanted(w.db, w.s), true);
    const task = createSession(w.db, { profile: w.prof.id, project: 'demo', kind: 'task', yolo: true }, 'engine');
    assert.equal(checkpointOwner(w.db, task), null, '큐 작업은 대상이 아니다');
    assert.equal(checkpointsWanted(w.db, task), false);
    const sub = createSession(w.db, { profile: w.prof.id, project: 'demo', kind: 'sub', parent_id: w.s.id }, 'engine');
    assert.equal(checkpointOwner(w.db, sub)!.id, w.s.id);
  } finally {
    w.cleanup();
  }
});

test('같은 요청(turn id)에는 한 번만 남긴다', () => {
  const w = chatWorld();
  try {
    const a = ensureTurnCheckpoint(w.db, w.s, 'tu_1');
    const b = ensureTurnCheckpoint(w.db, w.s, 'tu_1');
    assert.equal(a.n, b.n);
    ensureTurnCheckpoint(w.db, w.s, 'tu_2');
    assert.equal(listCheckpoints(w.db, w.s.id).length, 2);
  } finally {
    w.cleanup();
  }
});

test('설정: 켜고 끄기 · 한도는 사용자만 바꾼다(에이전트 이름표는 거절) · 범위 검사', () => {
  const w = chatWorld();
  try {
    assert.throws(() => updateSettings(w.db, { checkpoints: true }, 'agent:dev'), /사용자만/);
    assert.throws(() => updateSettings(w.db, { checkpoint_max_count: 5 }, 'worker:x'), /사용자만/);
    assert.throws(() => updateSettings(w.db, { checkpoint_max_count: 0 }, 'user:test'), /checkpoint_max_count/);
    assert.throws(() => updateSettings(w.db, { checkpoints: 'yes' as unknown as boolean }, 'user:test'), /checkpoints/);
    const st = getSettings(w.db);
    assert.deepEqual([st.checkpoint_max_count, st.checkpoint_max_mb, st.checkpoint_file_mb], [50, 1000, 20]);
  } finally {
    w.cleanup();
  }
});

test('작업 폴더를 바꾸는 도구의 가름 · CLI 실행기별 안내', () => {
  assert.deepEqual(['read', 'write', 'exec', 'network', 'destructive', 'external'].map((k) => changesWorkspace({ kind: k as never })), [false, true, true, false, true, true]);
  assert.equal(changesWorkspace({ kind: 'read', shell: true }), true, '셸 명령은 읽기로 분류돼도 바꿀 수 있다고 본다');
  for (const r of ['claude', 'codex', 'agy']) assert.match(checkpointRunnerNote(r), /요청을 시작할 때/);
  assert.equal(checkpointRunnerNote('native'), '');
});
