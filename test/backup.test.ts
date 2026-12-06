// 운영 명령 1/4 코어: 백업 만들기 · 목록 · 보관 한도, 복원.
// 시간에 기대지 않는다 — 보관 한도의 "오래된 것"은 만든 시각(at)을 직접 넣어 정한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { basename, join } from 'node:path';
import { tmp } from './helpers.ts';
import { openDb, type Db } from '../src/core/db.ts';
import { getSettings, updateSettings, writeEngineLock } from '../src/core/settings.ts';
import { emit, listEvents } from '../src/core/events.ts';
import { BACKUP_MANIFEST, backupDir, createBackup, listBackups, restoreBackup } from '../src/core/backup.ts';

const TOKEN = 'tok-made-up-1234567890';

function home(): Db {
  const db = openDb(tmp('bk'));
  mkdirSync(join(db.home, 'skills', 'hello'), { recursive: true });
  writeFileSync(join(db.home, 'skills', 'hello', 'SKILL.md'), '# hello\n');
  writeFileSync(join(db.home, 'access-token'), `${TOKEN}\n`, { mode: 0o600 });
  writeFileSync(join(db.home, 'logs', 'big.log'), 'log\n');
  db.run("INSERT INTO meta (key, value) VALUES ('mark', 'before')");
  return db;
}

function tarList(file: string): string[] {
  const r = spawnSync('tar', ['-tzf', file], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.split('\n').filter(Boolean).map((n) => n.replace(/^\.\//, '').replace(/\/$/, ''));
}

function extract(file: string): string {
  const dir = tmp('bkx');
  const r = spawnSync('tar', ['-xzf', file, '-C', dir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return dir;
}

function pack(dir: string, out: string, names: string[], extra: string[] = []): string {
  const r = spawnSync('tar', ['-czf', out, ...extra, '-C', dir, ...names], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return out;
}

const mark = (db: Db) => db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'mark'")?.value;

test('백업: DB · 스킬이 들어가고 비밀값 · 로그는 빠진다, 파일 권한 0600 · 폴더 0700, 설명 파일', () => {
  const db = home();
  const b = createBackup(db, { actor: 'user:test' });
  assert.equal(statSync(b.path).mode & 0o777, 0o600);
  assert.equal(statSync(backupDir(db.home)).mode & 0o777, 0o700);
  const names = tarList(b.path);
  assert.ok(names.includes('iris.db'));
  assert.ok(names.includes(BACKUP_MANIFEST));
  assert.ok(names.includes('skills/hello/SKILL.md'));
  assert.ok(!names.some((n) => n.startsWith('access-token')), names.join(','));
  assert.ok(!names.some((n) => n.startsWith('logs') || n.startsWith('backups') || n.startsWith('worktrees')), names.join(','));
  const m = JSON.parse(readFileSync(join(extract(b.path), BACKUP_MANIFEST), 'utf8'));
  assert.equal(m.with_secrets, false);
  assert.equal(m.schema_version, db.get<{ v: number }>('SELECT max(v) AS v FROM schema_version')!.v);
  assert.equal(typeof m.code_version, 'string');
  assert.equal(typeof m.created_at, 'number');
  assert.ok(m.items.includes('iris.db') && m.items.includes('skills'));
  assert.equal(b.with_secrets, false);
  db.close();
});

test('withSecrets면 접근 토큰 파일이 들어간다', () => {
  const db = home();
  const b = createBackup(db, { actor: 'user:test', withSecrets: true });
  const dir = extract(b.path);
  assert.equal(readFileSync(join(dir, 'access-token'), 'utf8').trim(), TOKEN);
  assert.equal(JSON.parse(readFileSync(join(dir, BACKUP_MANIFEST), 'utf8')).with_secrets, true);
  db.close();
});

test('DB를 연 채로(쓰기 중인 WAL 포함) 백업해도 열 수 있는 DB가 나온다', () => {
  const db = home();
  db.run("INSERT INTO meta (key, value) VALUES ('wal-row', 'x')");
  const b = createBackup(db, { actor: 'user:test' });
  const raw = new DatabaseSync(join(extract(b.path), 'iris.db'), { readOnly: true });
  assert.equal((raw.prepare("SELECT value FROM meta WHERE key = 'wal-row'").get() as any).value, 'x');
  assert.equal((raw.prepare('PRAGMA integrity_check').get() as any).integrity_check, 'ok');
  raw.close();
  db.close();
});

test('보관 한도: 넘으면 오래된 것부터 지우고, --out으로 만든 파일은 남는다; 목록', () => {
  const db = home();
  updateSettings(db, { backup_keep: 2 } as any, 'user:test');
  const outDir = tmp('bkout');
  const out = createBackup(db, { actor: 'user:test', out: join(outDir, 'mine.tar.gz'), at: 1_000 });
  const a = createBackup(db, { actor: 'user:test', at: 2_000 });
  const b = createBackup(db, { actor: 'user:test', at: 3_000, reason: 'manual' });
  const c = createBackup(db, { actor: 'user:test', at: 4_000 });
  assert.ok(!existsSync(a.path), '가장 오래된 기본 위치 백업은 지워진다');
  assert.ok(existsSync(b.path) && existsSync(c.path));
  assert.ok(existsSync(out.path), '--out 파일은 지우지 않는다');
  const list = listBackups(db);
  assert.deepEqual(list.map((x) => x.name), [basename(c.path), basename(b.path)]);
  assert.equal(list[1]!.reason, 'manual');
  assert.equal(list[0]!.with_secrets, false);
  assert.ok(list[0]!.size > 0);
  assert.equal(typeof list[0]!.schema_version, 'number');
  db.close();
});

test('out이 기본 백업 폴더(backups/) 안을 가리키면 만들기 전에 거절하고, 다른 곳의 out 파일은 한도를 넘겨도 남는다', () => {
  const db = home();
  updateSettings(db, { backup_keep: 1 } as any, 'user:test');
  const dir = backupDir(db.home);
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(dir, 'sub'), { recursive: true });
  const before = readdirSync(dir).sort();
  // 기본 이름 형식 · 다른 이름 · 하위 폴더 · '..'을 거친 경로 · 심볼릭 링크로 들어가는 경로 모두 거절.
  const link = join(tmp('bklink'), 'to-backups');
  symlinkSync(dir, link);
  for (const p of [
    join(dir, 'iris-backup-19700101-000001-mine.tar.gz'),
    join(dir, 'mine.tar.gz'),
    join(dir, 'sub', 'mine.tar.gz'),
    join(db.home, 'skills', '..', 'backups', 'x.tar.gz'),
    join(link, 'y.tar.gz'),
  ]) {
    assert.throws(() => createBackup(db, { actor: 'user:test', out: p }), /기본 백업 폴더/, p);
  }
  assert.deepEqual(readdirSync(dir).sort(), before, '거절하면 아무 파일도 만들지 않는다');
  const out = createBackup(db, { actor: 'user:test', out: join(tmp('bkout'), 'keep.tar.gz'), at: 1_000 });
  createBackup(db, { actor: 'user:test', at: 2_000 });
  createBackup(db, { actor: 'user:test', at: 3_000 });
  createBackup(db, { actor: 'user:test', at: 4_000 });
  assert.equal(listBackups(db).length, 1);
  assert.ok(existsSync(out.path), '다른 곳의 out 파일은 보관 한도가 지우지 않는다');
  db.close();
});

test('보관 한도 설정은 사용자만 바꾼다, 기본 10', () => {
  const db = home();
  assert.equal(getSettings(db).backup_keep, 10);
  assert.throws(() => updateSettings(db, { backup_keep: 3 } as any, 'agent:x'), /사용자만/);
  assert.throws(() => updateSettings(db, { backup_keep: 3 } as any, 'worker:x'), /사용자만/);
  assert.throws(() => updateSettings(db, { backup_keep: 0 } as any, 'user:test'), /backup_keep/);
  assert.equal(updateSettings(db, { backup_keep: 3 } as any, 'user:test').backup_keep, 3);
  db.close();
});

test('복원: yes 없으면 거절, 엔진이 돌면 거절(끄는 법 안내)', () => {
  const db = home();
  const b = createBackup(db, { actor: 'user:test' });
  assert.throws(() => restoreBackup(db, b.path, { actor: 'user:test' }), (e: any) => e.code === 'confirm_required');
  writeEngineLock(db, { owner: 'x', pid: process.pid, heartbeat: Date.now(), started_at: Date.now(), version: 't', active: [] });
  assert.throws(() => restoreBackup(db, b.path, { actor: 'user:test', yes: true }), (e: any) => e.code === 'engine_running' && /iris service uninstall/.test(e.message));
  writeEngineLock(db, null);
  assert.equal(mark(db), 'before', '거절되면 아무것도 바꾸지 않는다');
  db.close();
});

test('복원: 지금 상태를 먼저 백업하고, 데이터가 백업 시점으로 돌아오며, 복원 사건은 복원된 DB에 남는다', () => {
  let db = home();
  const b = createBackup(db, { actor: 'user:test' });
  db.run("UPDATE meta SET value = 'after' WHERE key = 'mark'");
  writeFileSync(join(db.home, 'skills', 'hello', 'SKILL.md'), '# changed\n');
  mkdirSync(join(db.home, 'skills', 'newer'));
  writeFileSync(join(db.home, 'access-token'), 'tok-other-made-up\n');
  const before = listBackups(db).length;
  const r = restoreBackup(db, b.path, { actor: 'user:test', yes: true });
  db = r.db;
  assert.equal(mark(db), 'before');
  assert.equal(readFileSync(join(db.home, 'skills', 'hello', 'SKILL.md'), 'utf8'), '# hello\n');
  assert.ok(!existsSync(join(db.home, 'skills', 'newer')));
  assert.equal(readFileSync(join(db.home, 'access-token'), 'utf8').trim(), 'tok-other-made-up', '백업에 비밀값이 없으면 지금 비밀값 파일을 그대로 둔다');
  const list = listBackups(db);
  assert.equal(list.length, before + 1);
  assert.equal(r.before.reason, 'before-restore');
  assert.ok(existsSync(r.before.path));
  // 복원 전 백업에는 바뀐 상태가 들어 있다.
  const pre = new DatabaseSync(join(extract(r.before.path), 'iris.db'), { readOnly: true });
  assert.equal((pre.prepare("SELECT value FROM meta WHERE key = 'mark'").get() as any).value, 'after');
  pre.close();
  const ev = listEvents(db, { newestFirst: true, limit: 50 });
  const restored = ev.find((e) => e.type === 'backup.restored');
  assert.ok(restored, ev.map((e) => e.type).join(','));
  assert.equal(restored.data.file, basename(b.path));
  assert.equal(restored.data.before_restore, basename(r.before.path));
  assert.equal(restored.data.with_secrets, false);
  // 복원 전 백업을 만든 사건도 복원된 DB에 남는다(교체된 DB에만 있으면 사라진다).
  const pre2 = ev.find((e) => e.type === 'backup.created' && e.data.file === basename(r.before.path));
  assert.ok(pre2, '복원 전 백업 생성 사건이 복원된 DB에 있어야 한다');
  assert.equal(pre2.data.reason, 'before-restore');
  assert.ok(pre2.id < restored.id, '복원 전 백업 사건이 복원 사건보다 앞선다');
  db.close();
});

test('복원: 비밀값이 든 백업이면 접근 토큰도 돌아온다', () => {
  let db = home();
  const b = createBackup(db, { actor: 'user:test', withSecrets: true });
  writeFileSync(join(db.home, 'access-token'), 'tok-other-made-up\n');
  db = restoreBackup(db, b.path, { actor: 'user:test', yes: true }).db;
  assert.equal(readFileSync(join(db.home, 'access-token'), 'utf8').trim(), TOKEN);
  assert.equal(statSync(join(db.home, 'access-token')).mode & 0o777, 0o600);
  db.close();
});

test('복원: 비밀값이 든 백업을 복원하면 덮어쓸 지금 비밀값이 복원 전 백업에 남는다', () => {
  let db = home();
  const b = createBackup(db, { actor: 'user:test', withSecrets: true });
  writeFileSync(join(db.home, 'access-token'), 'tok-current-made-up\n');
  const r = restoreBackup(db, b.path, { actor: 'user:test', yes: true });
  db = r.db;
  assert.equal(readFileSync(join(db.home, 'access-token'), 'utf8').trim(), TOKEN);
  assert.equal(r.before.with_secrets, true);
  assert.equal(readFileSync(join(extract(r.before.path), 'access-token'), 'utf8').trim(), 'tok-current-made-up');
  db.close();
});

test('복원: backup_keep=1이고 원본 · 복원 전 백업의 시각이 같아도 둘 다 복원 뒤까지 남는다', () => {
  for (let i = 0; i < 8; i++) {
    let db = home();
    updateSettings(db, { backup_keep: 1 } as any, 'user:test');
    const b = createBackup(db, { actor: 'user:test', at: 5_000 });
    const r = restoreBackup(db, b.path, { actor: 'user:test', yes: true, at: 5_000 });
    db = r.db;
    assert.ok(existsSync(b.path), '복원 원본이 남는다');
    assert.ok(existsSync(r.before.path), '복원 전 백업이 남는다');
    db.close();
  }
});

test('자격 파일: skills/ 안의 자격 파일은 기본으로 빠지고 withSecrets면 들어가며, 비밀값 없는 복원은 지금 자격 파일을 지우지 않는다', () => {
  let db = home();
  mkdirSync(join(db.home, 'skills', 'proj', '.ssh'), { recursive: true });
  writeFileSync(join(db.home, 'skills', 'proj', '.env'), 'API_KEY=made-up\n');
  writeFileSync(join(db.home, 'skills', 'proj', '.ssh', 'id_ed25519'), 'made-up-key\n');
  writeFileSync(join(db.home, 'skills', 'proj', 'server.pem'), 'made-up-pem\n');
  writeFileSync(join(db.home, 'skills', 'proj', '.env.example'), 'API_KEY=\n');
  writeFileSync(join(db.home, 'skills', 'proj', 'notes.md'), 'hi\n');
  writeFileSync(join(db.home, 'skills', 'hello', 'credentials.json'), '{"k":"made-up"}\n');
  const secretPaths = ['skills/proj/.env', 'skills/proj/.ssh/id_ed25519', 'skills/proj/server.pem', 'skills/hello/credentials.json'];

  const plain = createBackup(db, { actor: 'user:test' });
  const names = tarList(plain.path);
  for (const p of secretPaths) assert.ok(!names.includes(p), `${p} 는 기본 백업에 없어야 한다`);
  assert.ok(names.includes('skills/proj/notes.md'));
  assert.ok(names.includes('skills/proj/.env.example'), '견본 .env는 비밀값이 아니다');

  const full = createBackup(db, { actor: 'user:test', withSecrets: true });
  const fullNames = tarList(full.path);
  for (const p of secretPaths) assert.ok(fullNames.includes(p), `${p} 는 withSecrets 백업에 있어야 한다`);

  writeFileSync(join(db.home, 'skills', 'proj', '.env'), 'API_KEY=newer-made-up\n');
  db = restoreBackup(db, plain.path, { actor: 'user:test', yes: true }).db;
  assert.equal(readFileSync(join(db.home, 'skills', 'proj', '.env'), 'utf8'), 'API_KEY=newer-made-up\n', '비밀값 없는 복원은 지금 자격 파일을 둔다');
  assert.ok(existsSync(join(db.home, 'skills', 'proj', '.ssh', 'id_ed25519')));
  assert.ok(existsSync(join(db.home, 'skills', 'hello', 'credentials.json')));
  assert.ok(existsSync(join(db.home, 'skills', 'proj', 'notes.md')));
  db.close();
});

test('자격 파일: 이름으로 알 수 없는 자격(서비스 계정 · 개인 키 · 토큰이 든 파일)도 내용으로 보고 기본 백업에서 뺀다', () => {
  let db = home();
  mkdirSync(join(db.home, 'skills', 'my-skill'), { recursive: true });
  writeFileSync(join(db.home, 'skills', 'my-skill', 'service-account.json'),
    '{"type":"service_account","project_id":"made-up","private_key_id":"abc","private_key":"-----BEGIN PRIVATE KEY-----\\nMADEUP\\n-----END PRIVATE KEY-----\\n","client_email":"x@made-up.example"}\n');
  writeFileSync(join(db.home, 'skills', 'my-skill', 'conf.json'), '{"api_key":"made-up-0123456789abcdef"}\n');
  writeFileSync(join(db.home, 'skills', 'my-skill', 'deploy.txt'), 'key:\n-----BEGIN OPENSSH PRIVATE KEY-----\nmadeup\n-----END OPENSSH PRIVATE KEY-----\n');
  writeFileSync(join(db.home, 'skills', 'my-skill', 'settings.json'), '{"color":"blue"}\n');
  const secretPaths = ['skills/my-skill/service-account.json', 'skills/my-skill/conf.json', 'skills/my-skill/deploy.txt'];

  const plain = createBackup(db, { actor: 'user:test' });
  const names = tarList(plain.path);
  for (const p of secretPaths) assert.ok(!names.includes(p), `${p} 는 기본 백업에 없어야 한다`);
  assert.ok(names.includes('skills/my-skill/settings.json'), '자격이 없는 설정 파일은 넣는다');
  assert.ok(names.includes('skills/hello/SKILL.md'));
  const full = createBackup(db, { actor: 'user:test', withSecrets: true });
  for (const p of secretPaths) assert.ok(tarList(full.path).includes(p), `${p} 는 withSecrets 백업에 있어야 한다`);

  db = restoreBackup(db, plain.path, { actor: 'user:test', yes: true }).db;
  for (const p of secretPaths) assert.ok(existsSync(join(db.home, p)), `비밀값 없는 복원은 ${p} 를 지우지 않는다`);
  db.close();
});

test('자격 파일: 스킬 정의(SKILL.md)도 내용을 보고, 자격의 흔적이 있으면 기본 백업에서 빼고 secrets_excluded에 경로를 남기며 withSecrets면 넣는다', () => {
  const db = home();
  mkdirSync(join(db.home, 'skills', 'my-skill'), { recursive: true });
  writeFileSync(join(db.home, 'skills', 'my-skill', 'SKILL.md'), '# my skill\n\nAPI_KEY="sk-ant-madeup0123456789abcdefghijklmnop"\n');
  writeFileSync(join(db.home, 'skills', 'my-skill', 'notes.md'), 'BEGIN 없는 평범한 글\n');
  const p = 'skills/my-skill/SKILL.md';

  const plain = createBackup(db, { actor: 'user:test' });
  const names = tarList(plain.path);
  assert.ok(!names.includes(p), '자격이 든 SKILL.md는 기본 백업에 없어야 한다');
  assert.ok(names.includes('skills/my-skill/notes.md'));
  assert.ok(names.includes('skills/hello/SKILL.md'), '자격이 없는 SKILL.md는 넣는다');
  const m = JSON.parse(readFileSync(join(extract(plain.path), BACKUP_MANIFEST), 'utf8'));
  assert.ok(m.secrets_excluded.includes(p), JSON.stringify(m.secrets_excluded));
  assert.ok(!JSON.stringify(m).includes('sk-ant-madeup'), '설명 파일에 비밀값 내용은 없다');

  const full = createBackup(db, { actor: 'user:test', withSecrets: true });
  assert.ok(tarList(full.path).includes(p), 'withSecrets 백업에는 들어간다');
  db.close();
});

test('자격 파일: 백업 때 일반 파일이던 같은 경로에 지금 자격이 들었으면 비밀값 없는 복원이 지금 파일을 둔다(복원본이 덮어쓰지 않는다)', () => {
  let db = home();
  mkdirSync(join(db.home, 'skills', 'my-skill'), { recursive: true });
  const conf = join(db.home, 'skills', 'my-skill', 'conf.json');
  writeFileSync(conf, '{"color":"blue"}\n');
  const plain = createBackup(db, { actor: 'user:test' });
  assert.ok(tarList(plain.path).includes('skills/my-skill/conf.json'), '백업 때는 일반 설정 파일이라 들어간다');

  writeFileSync(conf, '{"color":"blue","api_key":"made-up-0123456789abcdef"}\n');
  const r = restoreBackup(db, plain.path, { actor: 'user:test', yes: true });
  db = r.db;
  assert.equal(readFileSync(conf, 'utf8'), '{"color":"blue","api_key":"made-up-0123456789abcdef"}\n', '지금 자격 파일이 남는다');
  const ev = listEvents(db, { limit: 50 }).find((e) => e.type === 'backup.restored');
  assert.ok(ev, '복원 사건');
  assert.deepEqual((ev.data as { kept_secrets?: string[] }).kept_secrets, ['skills/my-skill/conf.json']);
  assert.ok(!JSON.stringify(listEvents(db, { limit: 200 })).includes('made-up-0123456789abcdef'), '사건에 비밀값 내용이 없다');
  db.close();
});

test('사용자 폴더(workspace/ · uploads/)는 안의 자격 파일을 이름으로 다 가릴 수 없어 기본 백업에서 통째로 빠지고 withSecrets면 들어간다', () => {
  let db = home();
  mkdirSync(join(db.home, 'workspace', '.docker'), { recursive: true });
  writeFileSync(join(db.home, 'workspace', '.docker', 'config.json'), '{"auths":{"made-up.example":{"auth":"bWFkZS11cA=="}}}\n');
  writeFileSync(join(db.home, 'workspace', 'notes.md'), 'hi\n');
  mkdirSync(join(db.home, 'uploads', 's1'), { recursive: true });
  writeFileSync(join(db.home, 'uploads', 's1', 'a.txt'), 'up\n');
  mkdirSync(join(db.home, 'skills', 'hello', '.docker'), { recursive: true });
  writeFileSync(join(db.home, 'skills', 'hello', '.docker', 'config.json'), '{"auths":{}}\n');
  mkdirSync(join(db.home, 'skills', '.pending', 'p1'), { recursive: true });
  writeFileSync(join(db.home, 'skills', '.pending', 'p1', 'SKILL.md'), '# p1\n');

  const plain = createBackup(db, { actor: 'user:test' });
  const names = tarList(plain.path);
  assert.ok(!names.some((n) => n.startsWith('workspace') || n.startsWith('uploads')), names.join(','));
  assert.ok(!names.includes('skills/hello/.docker/config.json'), '스킬 안의 숨은 폴더는 기본 백업에서 빠진다');
  assert.ok(names.includes('skills/.pending/p1/SKILL.md'), '제안 대기 스킬은 들어간다');

  const full = createBackup(db, { actor: 'user:test', withSecrets: true });
  const fullNames = tarList(full.path);
  for (const p of ['workspace/.docker/config.json', 'workspace/notes.md', 'uploads/s1/a.txt', 'skills/hello/.docker/config.json']) assert.ok(fullNames.includes(p), p);

  // 비밀값 없는 백업으로 복원해도 지금 사용자 폴더와 스킬 안 숨은 폴더는 그대로 남는다.
  writeFileSync(join(db.home, 'workspace', 'later.md'), 'later\n');
  db = restoreBackup(db, plain.path, { actor: 'user:test', yes: true }).db;
  assert.ok(existsSync(join(db.home, 'workspace', 'later.md')));
  assert.ok(existsSync(join(db.home, 'workspace', '.docker', 'config.json')));
  assert.ok(existsSync(join(db.home, 'skills', 'hello', '.docker', 'config.json')));
  db.close();
});

test('복원: 비밀값이 든 백업의 workspace/ · uploads/ 폴더는 복원 뒤에도 열 수 있고 안의 파일을 읽을 수 있다', () => {
  let db = home();
  mkdirSync(join(db.home, 'workspace', 'proj', 'src'), { recursive: true });
  writeFileSync(join(db.home, 'workspace', 'proj', 'src', 'a.ts'), 'export const a = 1;\n', { mode: 0o644 });
  mkdirSync(join(db.home, 'uploads', 's1'), { recursive: true });
  writeFileSync(join(db.home, 'uploads', 's1', 'b.txt'), 'up\n', { mode: 0o644 });
  const b = createBackup(db, { actor: 'user:test', withSecrets: true });
  rmSync(join(db.home, 'workspace'), { recursive: true, force: true });
  rmSync(join(db.home, 'uploads'), { recursive: true, force: true });
  db = restoreBackup(db, b.path, { actor: 'user:test', yes: true }).db;
  for (const d of ['workspace', 'uploads']) {
    const st = statSync(join(db.home, d));
    assert.ok(st.isDirectory());
    assert.equal(st.mode & 0o700, 0o700, `${d}/ 는 소유자가 열 수 있어야 한다`);
  }
  assert.equal(readFileSync(join(db.home, 'workspace', 'proj', 'src', 'a.ts'), 'utf8'), 'export const a = 1;\n');
  assert.equal(readFileSync(join(db.home, 'uploads', 's1', 'b.txt'), 'utf8'), 'up\n');
  assert.equal(statSync(join(db.home, 'workspace', 'proj', 'src', 'a.ts')).mode & 0o777, 0o644, '안의 파일 권한은 백업에 담긴 그대로');
  assert.equal(statSync(join(db.home, 'access-token')).mode & 0o777, 0o600, '접근 토큰 파일은 0600');
  db.close();
});

test('복원: 덮어쓸 폴더에 심볼릭 링크가 있으면 복원 전 백업에 담을 수 없어 거절하고 아무것도 바꾸지 않는다', () => {
  for (const where of [['skills', 'hello'], ['workspace']]) {
    let db = home();
    mkdirSync(join(db.home, 'workspace'), { recursive: true });
    writeFileSync(join(db.home, 'workspace', 'notes.md'), 'hi\n');
    const b = createBackup(db, { actor: 'user:test', withSecrets: true });
    const link = join(db.home, ...where, 'mylink');
    symlinkSync(tmp('bklinktarget'), link);
    db.run("UPDATE meta SET value = 'after' WHERE key = 'mark'");
    const n = listBackups(db).length;
    assert.throws(() => restoreBackup(db, b.path, { actor: 'user:test', yes: true }), (e: any) => e.code === 'restore_conflict' && e.message.includes([...where, 'mylink'].join('/')));
    assert.ok(lstatSync(link).isSymbolicLink(), '링크는 그대로');
    assert.equal(mark(db), 'after');
    assert.equal(listBackups(db).length, n, '거절이면 복원 전 백업도 만들지 않는다');
    // 링크를 치우면 복원된다.
    rmSync(link);
    db = restoreBackup(db, b.path, { actor: 'user:test', yes: true }).db;
    assert.equal(mark(db), 'before');
    db.close();
  }
});

test('복원: DB 구조 버전이 지금 코드보다 새로운 백업은 거절', () => {
  const db = home();
  const b = createBackup(db, { actor: 'user:test' });
  const dir = extract(b.path);
  const raw = new DatabaseSync(join(dir, 'iris.db'));
  raw.exec('INSERT INTO schema_version (v) VALUES (99999)');
  raw.close();
  const m = JSON.parse(readFileSync(join(dir, BACKUP_MANIFEST), 'utf8'));
  writeFileSync(join(dir, BACKUP_MANIFEST), JSON.stringify({ ...m, schema_version: 99999 }));
  const f = pack(dir, join(tmp('bkf'), 'newer.tar.gz'), readdirSync(dir));
  assert.throws(() => restoreBackup(db, f, { actor: 'user:test', yes: true }), (e: any) => e.code === 'backup_too_new');
  assert.equal(mark(db), 'before');
  db.close();
});

test('복원: 설명 파일은 비밀값 없음인데 실제로 비밀 항목이 든 백업은 덮어쓰기 전에 거절하고 지금 비밀값 · 데이터를 그대로 둔다', () => {
  const db = home();
  const secretBk = createBackup(db, { actor: 'user:test', withSecrets: true, out: join(tmp('bkf'), 'sec.tar.gz') });
  const base = extract(secretBk.path);
  const m = JSON.parse(readFileSync(join(base, BACKUP_MANIFEST), 'utf8'));
  const cases: [string, (d: string) => void][] = [
    ['access-token', (d) => writeFileSync(join(d, 'access-token'), 'tok-old-from-backup-000000\n')],
    ['workspace', (d) => { mkdirSync(join(d, 'workspace'), { recursive: true }); writeFileSync(join(d, 'workspace', 'a.txt'), 'x'); }],
    ['skills 자격 파일', (d) => writeFileSync(join(d, 'skills', 'hello', '.env'), 'API_KEY=made-up\n')],
  ];
  for (const [label, add] of cases) {
    const d = extract(secretBk.path);
    rmSync(join(d, 'access-token'), { force: true });
    add(d);
    writeFileSync(join(d, BACKUP_MANIFEST), JSON.stringify({ ...m, with_secrets: false }));
    const f = pack(d, join(tmp('bkf'), 'lying.tar.gz'), readdirSync(d));
    const before = readdirSync(backupDir(db.home)).length;
    assert.throws(() => restoreBackup(db, f, { actor: 'user:test', yes: true }), (e: any) => e.code === 'backup_invalid', label);
    assert.equal(readFileSync(join(db.home, 'access-token'), 'utf8').trim(), TOKEN, label);
    assert.equal(readdirSync(backupDir(db.home)).length, before, `${label}: 거절이면 복원 전 백업도 만들지 않는다`);
    assert.equal(mark(db), 'before', label);
  }
  db.close();
});

test('복원: 데이터 홈 밖을 가리키는 항목(.. · 절대 경로 · 심볼릭 링크)이나 설명 파일이 없는 파일은 거절', () => {
  const db = home();
  const b = createBackup(db, { actor: 'user:test' });
  const base = extract(b.path);
  const files = readdirSync(base);

  // 심볼릭 링크
  const d1 = extract(b.path);
  symlinkSync('/etc/hosts', join(d1, 'skills', 'evil'));
  const f1 = pack(d1, join(tmp('bkf'), 'link.tar.gz'), files);
  assert.throws(() => restoreBackup(db, f1, { actor: 'user:test', yes: true }), (e: any) => e.code === 'backup_unsafe');

  // .. 경로
  const outside = tmp('bkout');
  writeFileSync(join(outside, 'evil.txt'), 'x');
  const d2 = join(outside, 'inner');
  mkdirSync(d2);
  for (const n of files) spawnSync('cp', ['-R', join(base, n), d2]);
  const f2 = pack(d2, join(tmp('bkf'), 'dotdot.tar.gz'), [...files, '../evil.txt'], ['-P']);
  assert.ok(tarList(f2).some((n) => n.includes('..')), '시험 파일에 .. 항목이 들어가야 한다');
  assert.throws(() => restoreBackup(db, f2, { actor: 'user:test', yes: true }), (e: any) => e.code === 'backup_unsafe');

  // 절대 경로
  const f3 = pack(base, join(tmp('bkf'), 'abs.tar.gz'), [...files, join(outside, 'evil.txt')], ['-P']);
  assert.ok(tarList(f3).some((n) => n.startsWith('/')), '시험 파일에 절대 경로 항목이 들어가야 한다');
  assert.throws(() => restoreBackup(db, f3, { actor: 'user:test', yes: true }), (e: any) => e.code === 'backup_unsafe');

  // 설명 파일 없음
  const f4 = pack(base, join(tmp('bkf'), 'nomanifest.tar.gz'), files.filter((n) => n !== BACKUP_MANIFEST));
  assert.throws(() => restoreBackup(db, f4, { actor: 'user:test', yes: true }), (e: any) => e.code === 'backup_invalid');

  assert.equal(mark(db), 'before');
  assert.ok(!existsSync(join(db.home, 'evil.txt')));
  db.close();
});

test('사건 기록: 백업 사건이 남고(누가 · 파일 이름 · 비밀값 포함 여부) 비밀값 내용은 사건에 없다', () => {
  const db = home();
  emit(db, { type: 'test.mark', actor: 'user:test', message: 'start' });
  const b = createBackup(db, { actor: 'user:cli', withSecrets: true });
  const ev = listEvents(db, { limit: 1000 });
  const e = ev.find((x) => x.type === 'backup.created');
  assert.ok(e);
  assert.equal(e.actor, 'user:cli');
  assert.equal(e.data.file, basename(b.path));
  assert.equal(e.data.with_secrets, true);
  assert.ok(!JSON.stringify(ev).includes(TOKEN));
  db.close();
});

test('자격 파일: 따옴표 없는 짧은 값(password = hunter2, TOKEN=abc)도 기본 백업에서 빼고 withSecrets면 넣는다', () => {
  const db = home();
  mkdirSync(join(db.home, 'skills', 'example'), { recursive: true });
  writeFileSync(join(db.home, 'skills', 'example', 'config.toml'), '[db]\nhost = "localhost"\npassword = hunter2\n');
  writeFileSync(join(db.home, 'skills', 'example', 'run.env.txt'), 'export SERVICE_TOKEN=abc123\n');
  writeFileSync(join(db.home, 'skills', 'example', 'app.yaml'), 'db:\n  user: me\n  db_password: s3cr3t\n');
  writeFileSync(join(db.home, 'skills', 'example', 'plain.toml'), 'max_tokens = 100\npassword_hint = ""\ntoken:\n  - none\n');
  const secretPaths = ['skills/example/config.toml', 'skills/example/run.env.txt', 'skills/example/app.yaml'];

  const plain = createBackup(db, { actor: 'user:test' });
  const names = tarList(plain.path);
  for (const p of secretPaths) assert.ok(!names.includes(p), `${p} 는 기본 백업에 없어야 한다`);
  assert.ok(names.includes('skills/example/plain.toml'), '값이 없는 키 · 비밀이 아닌 키만 든 파일은 넣는다');
  const m = JSON.parse(readFileSync(join(extract(plain.path), BACKUP_MANIFEST), 'utf8'));
  for (const p of secretPaths) assert.ok(m.secrets_excluded.includes(p), p);
  assert.ok(!JSON.stringify(m).includes('hunter2'));
  const full = createBackup(db, { actor: 'user:test', withSecrets: true });
  for (const p of secretPaths) assert.ok(tarList(full.path).includes(p), `${p} 는 withSecrets 백업에 있어야 한다`);
  db.close();
});

test('사건 기록: 없는 파일 복원 · 기본 백업 폴더 안의 out 같은 거절도 사건으로 남는다(누가 · 파일 이름 · 비밀값 포함 여부 · 결과)', () => {
  const db = home();
  const missing = join(tmp('bkmiss'), 'nope.tar.gz');
  assert.throws(() => restoreBackup(db, missing, { actor: 'user:test', yes: true }), /없습니다/);
  const r = listEvents(db, { limit: 1000 }).find((x) => x.type === 'backup.restore_refused');
  assert.ok(r, '없는 파일 복원 거절 사건');
  assert.equal(r.actor, 'user:test');
  assert.equal(r.data.file, 'nope.tar.gz');
  assert.equal(r.data.code, 'not_found');
  assert.ok('with_secrets' in r.data);

  assert.throws(() => createBackup(db, { actor: 'user:test', out: join(backupDir(db.home), 'x.tar.gz'), withSecrets: true }), /기본 백업 폴더/);
  assert.throws(() => createBackup(db, { actor: 'user:test', out: join(tmp('bkmiss'), 'no-dir', 'y.tar.gz') }), /폴더가 없습니다/);
  const f = listEvents(db, { limit: 1000 }).filter((x) => x.type === 'backup.failed');
  const inDir = f.find((x) => x.data.code === 'out_in_backup_dir');
  assert.ok(inDir, '기본 백업 폴더 안 out 거절 사건');
  assert.equal(inDir.actor, 'user:test');
  assert.equal(inDir.data.file, 'x.tar.gz');
  assert.equal(inDir.data.with_secrets, true);
  assert.ok(f.find((x) => x.data.code === 'not_found' && x.data.file === 'y.tar.gz'), '폴더 없는 out 거절 사건');
  assert.ok(!JSON.stringify(listEvents(db, { limit: 1000 })).includes(TOKEN));
  db.close();
});

test('백업: 데이터 홈 안의 심볼릭 링크는 따라가지도 넣지도 않고(건너뜀 기록), 링크를 치우면 그 백업은 복원된다', () => {
  let db = home();
  symlinkSync('/etc/hosts', join(db.home, 'skills', 'hello', 'linked'));
  const b = createBackup(db, { actor: 'user:test' });
  assert.ok(!tarList(b.path).some((n) => n.endsWith('linked')));
  const m = JSON.parse(readFileSync(join(extract(b.path), BACKUP_MANIFEST), 'utf8'));
  assert.deepEqual(m.skipped, ['skills/hello/linked']);
  rmSync(join(db.home, 'skills', 'hello', 'linked'));
  db = restoreBackup(db, b.path, { actor: 'user:test', yes: true }).db;
  assert.equal(readFileSync(join(db.home, 'skills', 'hello', 'SKILL.md'), 'utf8'), '# hello\n');
  db.close();
});

test('백업: out 경로의 .part 파일이 이미 있어도 실패 처리에서 지우지 않는다(이 실행이 만든 임시 파일만 지움)', () => {
  const db = home();
  const dir = tmp('bkout');
  const out = join(dir, 'mine.tar.gz');
  const part = `${out}.part`;
  writeFileSync(part, 'user data\n');
  try {
    createBackup(db, { actor: 'user:test', out });
  } catch {
    // 실패해도 된다 — 기존 파일만 남아 있으면 된다.
  }
  assert.equal(readFileSync(part, 'utf8'), 'user data\n');
  assert.ok(readdirSync(dir).every((n) => n === 'mine.tar.gz' || n === 'mine.tar.gz.part'), readdirSync(dir).join(','));
  db.close();
});

test('백업: skills/ 안에 같은 inode를 쓰는 파일 둘(하드 링크)이 있어도 만든 백업을 복원할 수 있다', () => {
  const db = home();
  const a = join(db.home, 'skills', 'hello', 'a.md');
  writeFileSync(a, 'same\n');
  linkSync(a, join(db.home, 'skills', 'hello', 'b.md'));
  const b = createBackup(db, { actor: 'user:test' });
  rmSync(join(db.home, 'skills', 'hello', 'b.md'));
  writeFileSync(a, 'changed\n');
  const r = restoreBackup(db, b.path, { yes: true, actor: 'user:test' });
  assert.equal(readFileSync(join(r.db.home, 'skills', 'hello', 'a.md'), 'utf8'), 'same\n');
  assert.equal(readFileSync(join(r.db.home, 'skills', 'hello', 'b.md'), 'utf8'), 'same\n');
  r.db.close();
});
