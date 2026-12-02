import { mkdtempSync, readFileSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { openDb, type Db, type Row } from '../src/core/db.ts';
import { addAccount, addProfile, addProject, type ProjectInput } from '../src/core/config.ts';
import { Engine } from '../src/engine/engine.ts';

// 이 테스트 묶음이 Iris 작업자 환경(큐 작업의 작업 · 검증 단계) 안에서 돌 때도 같은 결과를 내게 한다.
// 작업자 환경은 PATH 앞에 git push를 막는 대리 스크립트를 두고, 모든 원격의 push 주소를 못 쓰게 덮는다(src/engine/guard.ts).
// 테스트는 임시 폴더의 저장소끼리만 push하므로 바깥에서 물려받은 그 장치를 걷어 낸다. 테스트가 스스로 만드는 작업자 환경에는 영향이 없다.
{
  const outerShim = (dir: string) => {
    if (basename(dir) !== 'shims') return false;
    try {
      return readFileSync(join(dir, 'git'), 'utf8').includes('iris가 만든 파일');
    } catch {
      return false;
    }
  };
  process.env.PATH = (process.env.PATH ?? '').split(delimiter).filter((d) => !outerShim(d)).join(delimiter);
  for (const k of Object.keys(process.env)) if (/^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/.test(k)) delete process.env[k];
}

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
