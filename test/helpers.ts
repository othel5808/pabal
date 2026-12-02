import { mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { openDb, type Db, type Row } from '../src/core/db.ts';
import { addAccount, addProfile, addProject, type ProjectInput } from '../src/core/config.ts';
import { Engine } from '../src/engine/engine.ts';

export function tmp(prefix: string): string {
  return realpathSync(mkdtempSync(join(tmpdir(), `iris-${prefix}-`)));
}

export function gitIn(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd, encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
  });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

export function makeRepo(files: Record<string, string> = { 'README.md': 'hello\n' }): string {
  const dir = tmp('repo');
  gitIn(dir, 'init', '-q', '-b', 'main');
  for (const [p, c] of Object.entries(files)) writeFileSync(join(dir, p), c);
  gitIn(dir, 'add', '-A');
  gitIn(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

export interface World {
  db: Db;
  engine: Engine;
  repo: string;
  project: Row;
  worker: Row;
  account: Row;
  cleanup: () => void;
}

/** 임시 홈·임시 저장소·fake 실행기로 꾸민 작은 세계. 운영 데이터에는 닿지 않는다. */
export function world(projectInput: Partial<ProjectInput> = {}, files?: Record<string, string>): World {
  const home = tmp('home');
  const repo = makeRepo(files);
  const db = openDb(home);
  const { account } = addAccount(db, { name: 'acc-main', runner: 'fake' }, 'test');
  const worker = addProfile(db, { name: 'worker', runner: 'fake', account: account.id }, 'test');
  const project = addProject(db, { name: 'demo', path: repo, merge_policy: 'auto', default_profile: worker.id, ...projectInput }, 'test');
  const engine = new Engine(db, { tickMs: 10 });
  return {
    db, engine, repo, project, worker, account,
    cleanup: () => {
      db.close();
      rmSync(home, { recursive: true, force: true });
      rmSync(repo, { recursive: true, force: true });
    },
  };
}

export function fake(script: Row): string {
  return `<fake>${JSON.stringify(script)}</fake>`;
}
