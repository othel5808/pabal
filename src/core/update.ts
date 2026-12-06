// 운영 서버에 새 코드 반영(운영 명령 2/4 코어). CLI(iris update)가 부른다 — 사람이 부르는 명령이다.
// 큐 엔진 · 대화 에이전트의 도구 목록에는 넣지 않는다.
//
// checkUpdate: 바꾸지 않고 보이기만 한다(커밋 수 · 제목, 빨리감기 가능, DB 구조 버전 변화, 도는 실행, 작업 폴더, 패키지 바뀜, 재시작 가능).
// applyUpdate: 거절 조건(도는 실행 · 더러운 작업 폴더 · 빨리감기 불가 · 이미 최신 · 재시작할 수 없음)이 하나라도 있으면 아무것도 바꾸지 않는다.
//   통과하면 백업(before-update) → `git merge --ff-only` → 웹 빌드 → 서비스 재시작 → 진단. 병합 뒤 걸음이 실패하면
//   `git reset --hard <병합 전 커밋>`으로 되돌리고(빌드가 시작됐으면 다시 빌드, 재시작이 시작됐으면 다시 재시작) 실패 걸음 · 오류 · 백업 경로를 돌려준다.
//   DB는 자동으로 복원하지 않는다 — 새 코드가 이미 마이그레이션을 돌렸을 수 있고, 그 뒤에 쌓인 기록까지 지우게 되므로 사람이 정한다(`iris restore <백업>`).
// 재시작할 수 없으면(서비스가 설치되지 않음 등) 업데이트는 성공이 아니다 — 건너뛰는 길은 없다.
// 원격과 주고받지 않는다(fetch · pull · push 없음). 의존 패키지를 설치하지 않는다(바뀌면 check가 알린다).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db } from './db.ts';
import { createBackup, type BackupInfo } from './backup.ts';
import { emit } from './events.ts';
import { engineStatus } from './settings.ts';
import { IrisError } from './util.ts';
import { git, isAncestor, isDirty, revParse } from '../engine/git.ts';

/** `iris service`의 launchd 이름(src/cli/more.ts SERVICE_LABEL과 같아야 한다 — 시험이 견준다). 코어가 CLI 모듈을 끌어오지 않게 따로 둔다. */
export const IRIS_SERVICE_LABEL = 'dev.iris.serve';

export interface StepContext {
  repo: string;
  db: Db;
  /** 이 걸음을 부를 때의 HEAD. */
  head: string;
}

/** 바꿔 끼울 수 있는 걸음. 실패는 throw로 알린다. */
export interface UpdateSteps {
  build: (c: StepContext) => void | Promise<void>;
  /** 재시작할 수 있는지(기본: launchd 서비스가 이 데이터 홈으로 설치 · 등록돼 있는지). */
  canRestart: (c: { repo: string; db: Db }) => { ok: boolean; reason: string | null };
  restart: (c: StepContext) => void | Promise<void>;
  doctor: (c: StepContext) => void | Promise<void>;
}

export interface Busy {
  engine_active: string[];
  running_tasks: string[];
  running_turns: string[];
}

export interface Problem {
  code: 'busy' | 'dirty' | 'not_fast_forward' | 'up_to_date' | 'cannot_restart';
  message: string;
}

export interface UpdateCheck {
  repo: string;
  branch: string | null;
  head: string;
  from: string;
  from_commit: string;
  /** from이 HEAD보다 앞선 커밋 수. */
  ahead: number;
  /** 앞선 커밋(새것부터, 최대 COMMIT_LINES개). */
  commits: { sha: string; subject: string }[];
  fast_forward: boolean;
  /** current: 지금 DB의 구조 버전, from: from 쪽 코드의 마이그레이션 수(읽지 못하면 null). */
  schema: { current: number; from: number | null };
  /** 바뀐 패키지 목록 파일 — 있으면 반영 뒤 직접 설치해야 한다(iris update는 설치하지 않는다). */
  packages_changed: string[];
  clean: boolean;
  busy: Busy & { any: boolean };
  restart: { ok: boolean; reason: string | null; hint: string | null };
  problems: Problem[];
  can_apply: boolean;
}

export type UpdateStep = 'merge' | 'build' | 'restart' | 'doctor';

export interface UpdateResult {
  ok: boolean;
  /** 거절(아무것도 바꾸지 않음). */
  refused: boolean;
  problems: Problem[];
  check: UpdateCheck;
  backup: BackupInfo | null;
  /** 병합 전 커밋 · 병합 뒤 커밋(성공했을 때). */
  before: string | null;
  after: string | null;
  failed_step: UpdateStep | null;
  error: string | null;
  rolled_back: boolean;
  /** 되돌리는 중에 실패한 것(걸음: 오류). */
  rollback_errors: string[];
  hint: string | null;
}

const COMMIT_LINES = 10;
const PACKAGE_FILES = ['package.json', 'package-lock.json', 'web/package.json', 'web/package-lock.json'];
const RESTART_HINT = '`iris service install`로 상주 실행을 설치하거나, 손으로 반영하세요(병합 · `npm run build:web` · 서버 재시작 · `iris doctor`).';

/** 지금 돌고 있는 Iris 코드의 저장소(이 파일이 든 git 저장소 최상위). */
export function defaultRepo(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const r = git(here, ['rev-parse', '--show-toplevel']);
  if (!r.ok || !r.out) throw new IrisError('no_repo', `Iris 코드가 git 저장소 안에 있지 않습니다(${here}) — iris update를 쓸 수 없습니다.`);
  return r.out;
}

/**
 * db.ts 원문에서 `const MIGRATIONS ... = [ ... ];`의 맨 위 항목 수를 센다(실행하지 않는다).
 * 문자열 · 템플릿(`${…}` 안 포함) · 주석 안의 쉼표와 괄호는 세지 않는다. 배열을 찾지 못하거나 끝나지 않으면 null.
 */
export function countMigrations(src: string): number | null {
  const m = /\bconst\s+MIGRATIONS\b[^=]*=\s*\[/.exec(src);
  if (!m) return null;
  let i = m.index + m[0].length;
  let depth = 0; // 배열 안의 ( [ { 깊이
  let count = 0;
  let pending = false; // 지금 항목에 내용이 있었는지
  const n = src.length;
  // 문자열 끝까지 건너뛴다. 끝을 못 찾으면 -1.
  const skipQuote = (q: string, at: number): number => {
    for (let j = at + 1; j < n; j++) {
      if (src[j] === '\\') j++;
      else if (src[j] === q) return j + 1;
      else if (src[j] === '\n') return -1;
    }
    return -1;
  };
  const skipTemplate = (at: number): number => {
    for (let j = at + 1; j < n; j++) {
      const ch = src[j];
      if (ch === '\\') j++;
      else if (ch === '`') return j + 1;
      else if (ch === '$' && src[j + 1] === '{') {
        let d = 1;
        j += 2;
        while (j < n && d > 0) {
          const c = src[j]!;
          if (c === '`') {
            const e = skipTemplate(j);
            if (e < 0) return -1;
            j = e;
            continue;
          }
          if (c === "'" || c === '"') {
            const e = skipQuote(c, j);
            if (e < 0) return -1;
            j = e;
            continue;
          }
          if (c === '{') d++;
          else if (c === '}') d--;
          j++;
        }
        if (d > 0) return -1;
        j--;
      }
    }
    return -1;
  };
  while (i < n) {
    const ch = src[i]!;
    if (ch === '/' && src[i + 1] === '/') {
      const e = src.indexOf('\n', i);
      i = e < 0 ? n : e;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      if (e < 0) return null;
      i = e + 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const e = ch === '`' ? skipTemplate(i) : skipQuote(ch, i);
      if (e < 0) return null;
      pending = true;
      i = e;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === '}' || (ch === ']' && depth > 0)) depth--;
    else if (ch === ']') return count + (pending ? 1 : 0);
    else if (ch === ',' && depth === 0) {
      if (pending) count++;
      pending = false;
      i++;
      continue;
    }
    if (!/\s/.test(ch)) pending = true;
    i++;
  }
  return null;
}

/** 도는 실행: 엔진이 잡고 있는 작업, DB의 실행 중 작업 · 실행 중 대화 차례. */
export function findBusy(db: Db): Busy {
  const eng = engineStatus(db);
  const ids = (sql: string): string[] => {
    try {
      return db.all<{ id: string }>(sql).map((r) => r.id);
    } catch {
      return [];
    }
  };
  return {
    engine_active: eng.running ? [...(eng.active as string[])] : [],
    running_tasks: ids("SELECT id FROM tasks WHERE status = 'running' ORDER BY id"),
    running_turns: ids("SELECT id FROM turns WHERE status = 'running' ORDER BY id"),
  };
}

const anyBusy = (b: Busy): boolean => b.engine_active.length + b.running_tasks.length + b.running_turns.length > 0;

function busyText(b: Busy): string {
  const parts = [
    b.engine_active.length ? `엔진이 잡은 작업 ${b.engine_active.slice(0, 5).join(', ')}` : '',
    b.running_tasks.length ? `실행 중 작업 ${b.running_tasks.slice(0, 5).join(', ')}` : '',
    b.running_turns.length ? `실행 중 대화 차례 ${b.running_turns.length}개` : '',
  ].filter(Boolean);
  return parts.join(' · ');
}

export interface UpdateOptions {
  /** 기본: defaultRepo(). */
  repo?: string;
  /** 반영할 브랜치(이 컴퓨터의 것). */
  from: string;
  db: Db;
  /** 바꿔 끼울 걸음(시험용). 없으면 defaultSteps(). */
  steps?: Partial<UpdateSteps>;
  /** 도는 실행을 찾는 함수(시험용). 기본 findBusy. */
  busy?: (db: Db) => Busy;
  actor?: string;
}

/** 바꾸지 않고 무엇이 바뀌는지 보인다. from을 찾지 못하면 오류. */
export function checkUpdate(opts: UpdateOptions): UpdateCheck {
  const repo = opts.repo ?? defaultRepo();
  const steps = { ...defaultSteps(), ...opts.steps };
  const head = revParse(repo, 'HEAD');
  if (!head) throw new IrisError('no_repo', `git 저장소의 HEAD를 읽지 못했습니다: ${repo}`);
  const fromCommit = revParse(repo, opts.from);
  if (!fromCommit) throw new IrisError('unknown_ref', `이 컴퓨터에 그런 브랜치 · 커밋이 없습니다: ${opts.from} (원격에서 받아 오지 않습니다).`, 404);
  const br = git(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  const ahead = Number(git(repo, ['rev-list', '--count', `${head}..${fromCommit}`]).out) || 0;
  const log = git(repo, ['log', `--max-count=${COMMIT_LINES}`, '--format=%H%x09%s', `${head}..${fromCommit}`]);
  const commits = log.ok && log.out ? log.out.split('\n').map((l) => {
    const t = l.indexOf('\t');
    return { sha: l.slice(0, t), subject: l.slice(t + 1) };
  }) : [];
  const fastForward = isAncestor(repo, head, fromCommit);
  const current = opts.db.get<{ v: number | null }>('SELECT max(v) AS v FROM schema_version')?.v ?? 0;
  const dbSrc = git(repo, ['show', `${fromCommit}:src/core/db.ts`]);
  const schemaFrom = dbSrc.ok ? countMigrations(dbSrc.out) : null;
  const diff = git(repo, ['diff', '--name-only', head, fromCommit, '--', ...PACKAGE_FILES]);
  const packagesChanged = diff.ok && diff.out ? diff.out.split('\n') : [];
  const clean = !isDirty(repo);
  const busy = (opts.busy ?? findBusy)(opts.db);
  const can = steps.canRestart({ repo, db: opts.db });

  const problems: Problem[] = [];
  if (anyBusy(busy)) problems.push({ code: 'busy', message: `도는 실행이 있습니다(${busyText(busy)}). 끝난 뒤 다시 하세요.` });
  if (!clean) problems.push({ code: 'dirty', message: `작업 폴더에 커밋하지 않은 변경이 있습니다(${repo}). 정리한 뒤 다시 하세요.` });
  if (fromCommit === head) problems.push({ code: 'up_to_date', message: `이미 ${opts.from}과 같습니다 — 반영할 것이 없습니다.` });
  else if (!fastForward) problems.push({ code: 'not_fast_forward', message: `${opts.from}이 지금 HEAD에서 이어지지 않아 빨리감기 병합이 되지 않습니다. ${opts.from}을 지금 HEAD 위로 다시 올린 뒤 하세요.` });
  if (!can.ok) problems.push({ code: 'cannot_restart', message: `서버를 재시작할 수 없습니다(${can.reason ?? '까닭 모름'}). ${RESTART_HINT}` });

  return {
    repo, branch: br.ok && br.out ? br.out : null, head, from: opts.from, from_commit: fromCommit, ahead, commits, fast_forward: fastForward,
    schema: { current, from: schemaFrom }, packages_changed: packagesChanged, clean, busy: { ...busy, any: anyBusy(busy) },
    restart: { ok: can.ok, reason: can.ok ? null : can.reason, hint: can.ok ? null : RESTART_HINT }, problems, can_apply: problems.length === 0,
  };
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 500);

/** 새 코드를 반영한다. 실패해도 throw하지 않고 결과로 알린다(from을 찾지 못하는 등 미리 보기부터 안 되면 throw). */
export async function applyUpdate(opts: UpdateOptions): Promise<UpdateResult> {
  const actor = opts.actor ?? 'user:cli';
  const db = opts.db;
  const steps: UpdateSteps = { ...defaultSteps(), ...opts.steps };
  const busyOf = opts.busy ?? findBusy;
  const check = checkUpdate({ ...opts, steps });
  const repo = check.repo;
  const base: UpdateResult = {
    ok: false, refused: false, problems: check.problems, check, backup: null, before: null, after: null,
    failed_step: null, error: null, rolled_back: false, rollback_errors: [], hint: null,
  };
  if (!check.can_apply) {
    emit(db, {
      type: 'update.refused', actor, message: `업데이트 거절: ${opts.from} — ${check.problems.map((p) => p.code).join(', ')}`,
      data: { from: opts.from, from_commit: check.from_commit, head: check.head, problems: check.problems.map((p) => p.code) },
    });
    return { ...base, refused: true };
  }

  const pre = check.head;
  const target = check.from_commit;
  emit(db, {
    type: 'update.started', actor, message: `업데이트 시작: ${opts.from} (${pre.slice(0, 7)} → ${target.slice(0, 7)}, 커밋 ${check.ahead}개)`,
    data: { from: opts.from, before: pre, target, ahead: check.ahead, schema: check.schema, packages_changed: check.packages_changed },
  });

  let backup: BackupInfo;
  try {
    backup = createBackup(db, { actor, reason: 'before-update' });
  } catch (e) {
    const error = `백업을 만들지 못해 업데이트하지 않았습니다: ${errText(e)}`;
    emit(db, { type: 'update.failed', actor, message: `업데이트 실패(백업): ${opts.from}`, data: { from: opts.from, before: pre, step: 'backup', error, rolled_back: false } });
    return { ...base, refused: true, error };
  }

  let started: UpdateStep[] = [];
  const ctx = (): StepContext => ({ repo, db, head: revParse(repo, 'HEAD') ?? '' });
  const fail = async (step: UpdateStep, e: unknown): Promise<UpdateResult> => {
    const error = errText(e);
    const rollbackErrors: string[] = [];
    let rolledBack = false;
    const reset = git(repo, ['reset', '--hard', pre]);
    if (!reset.ok) rollbackErrors.push(`git reset: ${reset.err.slice(0, 300)}`);
    rolledBack = revParse(repo, 'HEAD') === pre;
    if (rolledBack) {
      // 빌드가 시작됐으면 웹 결과물이 새 코드의 것일 수 있으니 옛 코드로 다시 빌드하고, 재시작이 시작됐으면 옛 코드로 다시 띄운다.
      if (started.includes('build')) {
        try {
          await steps.build(ctx());
        } catch (x) {
          rollbackErrors.push(`build: ${errText(x).slice(0, 300)}`);
        }
      }
      if (started.includes('restart')) {
        try {
          await steps.restart(ctx());
        } catch (x) {
          rollbackErrors.push(`restart: ${errText(x).slice(0, 300)}`);
        }
      }
    }
    const hint = `${rolledBack ? `코드를 병합 전 커밋(${pre.slice(0, 7)})으로 되돌렸습니다.` : `코드를 되돌리지 못했습니다 — 손으로 \`git reset --hard ${pre}\`를 하세요(${repo}).`}`
      + ` DB는 자동으로 되돌리지 않았습니다(새 코드가 마이그레이션을 이미 돌렸을 수 있습니다). 필요하면 서버를 끈 뒤 \`iris restore ${backup.path}\`.`
      + (rollbackErrors.length ? ` 되돌리는 중 실패: ${rollbackErrors.join(' / ')}` : '');
    emit(db, {
      type: 'update.failed', actor, message: `업데이트 실패(${step}): ${opts.from} — ${rolledBack ? '되돌림' : '되돌리지 못함'}`,
      data: { from: opts.from, before: pre, target, step, error, rolled_back: rolledBack, rollback_errors: rollbackErrors, backup: backup.name },
    });
    return { ...base, backup, before: pre, failed_step: step, error, rolled_back: rolledBack, rollback_errors: rollbackErrors, hint };
  };

  // 병합: 미리 보기 뒤 HEAD가 바뀌었으면 하지 않는다.
  if (revParse(repo, 'HEAD') !== pre) return fail('merge', new Error('미리 본 뒤 HEAD가 바뀌었습니다.'));
  const merge = git(repo, ['merge', '--ff-only', target]);
  if (!merge.ok || revParse(repo, 'HEAD') !== target) return fail('merge', new Error(`git merge --ff-only 실패: ${merge.err.slice(0, 300)}`));

  started = ['build'];
  try {
    await steps.build(ctx());
  } catch (e) {
    return fail('build', e);
  }
  // 재시작은 도는 실행을 끊는다 — 빌드하는 사이에 새로 생겼으면 재시작하지 않고 되돌린다.
  const b = busyOf(db);
  if (anyBusy(b)) return fail('restart', new Error(`재시작 직전에 도는 실행이 생겼습니다(${busyText(b)}). 끝난 뒤 다시 하세요.`));
  started.push('restart');
  try {
    await steps.restart(ctx());
  } catch (e) {
    return fail('restart', e);
  }
  started.push('doctor');
  try {
    await steps.doctor(ctx());
  } catch (e) {
    return fail('doctor', e);
  }
  const hint = check.packages_changed.length ? `패키지 목록이 바뀌었습니다(${check.packages_changed.join(', ')}) — iris update는 설치하지 않습니다. 필요하면 직접 설치한 뒤 다시 재시작하세요.` : null;
  emit(db, {
    type: 'update.succeeded', actor, message: `업데이트 완료: ${opts.from} (${pre.slice(0, 7)} → ${target.slice(0, 7)})`,
    data: { from: opts.from, before: pre, after: target, ahead: check.ahead, backup: backup.name, packages_changed: check.packages_changed },
  });
  return { ...base, ok: true, backup, before: pre, after: target, hint };
}

// ───────────────────────── 기본 걸음 ─────────────────────────

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function launchAgentsPlist(): string {
  return join(process.env.IRIS_LAUNCH_AGENTS ?? join(homedir(), 'Library', 'LaunchAgents'), `${IRIS_SERVICE_LABEL}.plist`);
}
const launchDomain = (): string => `gui/${process.getuid?.() ?? 501}`;

function run(cmd: string, args: string[], cwd: string, what: string): string {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Error(`${what}: 실행하지 못했습니다(${r.error.message})`);
  if (r.status !== 0) throw new Error(`${what}: 종료 코드 ${r.status} — ${((r.stderr || r.stdout) ?? '').trim().slice(-400)}`);
  return r.stdout ?? '';
}

/** 진단에서 반드시 통과해야 하는 항목(나머지는 실패해도 업데이트 탓이 아니므로 결과를 막지 않는다). */
const REQUIRED_CHECKS = ['Node.js', 'git', '엔진', '웹 화면'];
const ENGINE_WAIT_MS = 60_000;

/** 기본 걸음: npm run build:web · launchctl kickstart -k · 새 엔진이 뜰 때까지 기다린 뒤 iris doctor --json. */
export function defaultSteps(): UpdateSteps {
  return {
    build: (c) => void run('npm', ['run', 'build:web'], c.repo, '웹 빌드(npm run build:web)'),
    canRestart: ({ db }) => {
      if (process.platform !== 'darwin') return { ok: false, reason: '상주 실행(launchd)은 macOS에서만 씁니다' };
      const path = launchAgentsPlist();
      if (!existsSync(path)) return { ok: false, reason: `상주 실행이 설치돼 있지 않습니다(${path} 없음)` };
      let text = '';
      try {
        text = readFileSync(path, 'utf8');
      } catch (e) {
        return { ok: false, reason: `상주 실행 설정을 읽지 못했습니다(${errText(e)})` };
      }
      if (!text.includes(`--home ${xml(shq(db.home))}`)) return { ok: false, reason: `상주 실행이 다른 데이터 홈으로 설치돼 있습니다(이 데이터 홈: ${db.home})` };
      const r = spawnSync('launchctl', ['print', `${launchDomain()}/${IRIS_SERVICE_LABEL}`], { encoding: 'utf8' });
      if (r.status !== 0) return { ok: false, reason: '상주 실행 설정은 있지만 launchd에 등록돼 있지 않습니다' };
      return { ok: true, reason: null };
    },
    restart: (c) => void run('launchctl', ['kickstart', '-k', `${launchDomain()}/${IRIS_SERVICE_LABEL}`], c.repo, '서비스 재시작(launchctl kickstart)'),
    doctor: async (c) => {
      // 새 코드로 뜬 엔진(잠금의 버전에 새 커밋)이 보일 때까지 상태를 본다.
      const short = git(c.repo, ['rev-parse', '--short', 'HEAD']).out;
      const until = Date.now() + ENGINE_WAIT_MS;
      for (;;) {
        const e = engineStatus(c.db);
        if (e.running && typeof e.version === 'string' && short && e.version.includes(`+${short}`)) break;
        if (Date.now() > until) throw new Error(`재시작 뒤 ${ENGINE_WAIT_MS / 1000}초 안에 새 코드(${short})의 엔진이 뜨지 않았습니다 — 로그: ${join(c.db.home, 'logs', 'serve.log')}`);
        await new Promise((r) => setTimeout(r, 500));
      }
      const out = run(process.execPath, [join(c.repo, 'bin', 'iris.mjs'), 'doctor', '--json', '--home', c.db.home], c.repo, '진단(iris doctor)');
      let checks: { name: string; ok: boolean; detail: string }[];
      try {
        checks = JSON.parse(out);
      } catch {
        throw new Error('진단(iris doctor) 결과를 읽지 못했습니다');
      }
      const bad = checks.filter((x) => REQUIRED_CHECKS.includes(x.name) && !x.ok);
      if (bad.length) throw new Error(`진단 실패: ${bad.map((x) => `${x.name} — ${x.detail}`).join(' · ')}`);
    },
  };
}
