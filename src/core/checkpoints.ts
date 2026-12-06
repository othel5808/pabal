// 대화의 되돌리기 안전망 — 파일 스냅숏(작업 t_909pqma9, 1/4 코어).
// 대화 에이전트가 작업 폴더를 바꾸기 전에 그 폴더의 모습을 스냅숏으로 남기고, 사용자가 그 시점으로 되돌릴 수 있게 한다.
//
// 저장: <데이터 홈>/checkpoints/<대화 id>/ 아래의 그림자 git 저장소(git/)와 목록(meta.json).
//   git --git-dir=<그림자> --work-tree=<작업 폴더> 로만 부른다 — 사용자 폴더의 .git · 브랜치 · 스테이징 · 설정을 읽지도 바꾸지도 않는다.
//   git 저장소가 아닌 폴더에서도 같다(사용자 폴더에 .git을 만들지 않는다).
//   사용자의 전역 · 시스템 git 설정(hook · 필터 · 서명 · 전역 무시 파일 · 줄 끝 바꾸기)이 끼지 않게 환경을 묶는다(gitEnv · GIT_FLAGS),
//   작업 폴더의 .gitattributes도 그림자 쪽 info/attributes로 덮어 내용을 바이트 그대로 넣고 꺼낸다.
// 스냅숏 하나 = 부모 없는 커밋 하나 + 참조 refs/iris/cp/<번호>. 서로 이어지지 않으므로 오래된 것을 지우면(참조 삭제 + gc) 그 몫의 공간이 실제로 준다.
//   같은 내용의 파일은 스냅숏끼리 한 벌만 저장된다(git 객체는 내용 주소).
//
// 무엇을 넣는가(정한 것, 사용자 결정 아님):
//   - 작업 폴더의 .gitignore(하위 폴더의 것 포함)를 따른다 — 무시된 파일은 남기지도 되돌리지도 않는다.
//     사용자 저장소의 .git/info/exclude와 전역 무시 파일은 읽지 않는다(결과가 사용자 설정에 따라 달라지지 않게).
//   - .git은 늘 빠진다(git 규칙). 안쪽에 따로 .git이 있는 하위 저장소는 내용 없이 건너뛴다.
//   - 늘 빼는 것: node_modules/ · .DS_Store (git 저장소가 아닌 폴더에서 의존 패키지 폴더를 통째로 남기지 않게).
//   - 작업 폴더 안에 Iris 데이터 홈이 있으면 그 폴더도 뺀다(스냅숏이 자기 자신을 담지 않게).
//   - 한 파일이 상한(settings.checkpoint_file_mb, 기본 20MB)을 넘으면 건너뛰고 그 목록(skipped)을 스냅숏 · 사건 기록에 남긴다.
//     건너뛴 파일은 복원이 덮어쓰거나 지우지 않는다.
//
// 손으로 고친 파일: 이 대화의 마지막으로 끝난 요청의 끝 시각(없으면 그 스냅숏 시각) 뒤에 수정 시각이 바뀐 파일.
//   에이전트는 요청 안에서만 파일을 바꾸므로 그 뒤의 변경은 사람(또는 다른 프로그램)의 것으로 본다. 파일 시각을 보므로 추정이다
//   (에이전트가 띄운 백그라운드 프로세스가 요청 뒤에 쓴 파일도 손 편집으로 보인다).
//   지금 없는 파일(복원이 다시 만들 것)은 파일 시각이 없으므로, 그 자리에서 가장 가까운 남아 있는 폴더의 시각을 본다 — 폴더 안에서 파일을 지우면
//   그 폴더의 시각이 바뀐다. 같은 폴더의 다른 파일을 만들거나 지워도 바뀌므로 넉넉하게(손 편집이 아닌데 손 편집으로) 잡힐 수 있다.
//
// 한도: 대화마다 개수(checkpoint_max_count, 기본 50), 모든 대화를 합친 전체 크기(checkpoint_max_mb, 기본 1000MB).
//   넘으면 오래된 것부터 지운다 — 크기는 모든 대화의 스냅숏을 시각순으로 견줘 가장 오래된 것부터(다른 대화의 것도 지울 수 있다).
//   지금 남긴 대화의 가장 최근 하나는 남긴다.
// 꼬리표 · 사건 글에는 요청 본문을 싣지 않는다(본문에 비밀값이 있을 수 있다) — 요청 id만 쓴다.
// 켜짐: settings.checkpoints(기본 꺼짐). 대화가 yolo면 설정과 상관없이 남긴다. 큐 작업 세션은 대상이 아니다(작업마다 따로 된 작업 폴더에서 돈다).
// 이 모듈은 이 컴퓨터 안의 데이터 홈에만 쓴다. 스냅숏을 밖으로 보내거나 사용자 저장소에 커밋 · 태그 · stash를 만들지 않는다.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { Db, Row } from './db.ts';
import { IrisError, now, parseJson } from './util.ts';
import { emit } from './events.ts';
import { getSettings } from './settings.ts';

export interface Checkpoint {
  /** 대화 안의 번호(1부터, 지워져도 다시 쓰지 않는다). */
  n: number;
  /** 남긴 시각(ms). */
  ts: number;
  /** turn: 요청 앞 | restore: 복원 직전(복원을 되돌릴 때 쓴다). */
  reason: 'turn' | 'restore';
  /** 어느 요청 앞인지(요청 id). 직접 부른 시험 · 복원 직전 스냅숏은 null. */
  turn_id: string | null;
  /** 사람이 읽는 꼬리표("요청 앞" 또는 "#3 복원 직전"). 요청 본문은 싣지 않는다(비밀값이 있을 수 있다 — 어느 요청인지는 turn_id로). */
  label: string;
  /** 스냅숏을 뜬 작업 폴더. 복원은 이 폴더에 한다. */
  cwd: string;
  /** 스냅숏 커밋. */
  sha: string;
  /** 담긴 파일 수. */
  files: number;
  /** 앞 스냅숏과 견줘 바뀐 파일 수(첫 스냅숏은 담긴 파일 수). */
  changed: number;
  /** 크기 상한을 넘어 건너뛴 파일(작업 폴더 기준 경로). */
  skipped: string[];
}

interface Meta { next: number; items: Checkpoint[] }

export interface RestoreEntry {
  path: string;
  /** 복원이 그 파일에 할 일: modify(덮어씀) | create(다시 만듦) | delete(지움). */
  action: 'modify' | 'create' | 'delete';
  /** 마지막 요청이 끝난 뒤 사람이 손으로 고친(지운 것 포함) 것으로 보이는 파일(복원하면 그 손질이 사라진다 — 복원 직전 스냅숏에는 남는다).
   *  지금 없는 파일(action create)은 남은 폴더의 시각으로 가른 추정이다 — 위 머리글. */
  hand_edited: boolean;
}

/** check: 미리 보기 때의 복원 대상(바뀔 파일 · 손 편집 표시 · 지금 내용)을 줄인 값. 복원에 넘기면 그사이 대상이 바뀌었을 때 409 stale로 멈춘다. */
export interface RestorePreview { n: number; cwd: string; file: string | null; since: number; files: RestoreEntry[]; skipped: string[]; check: string }

const MB = 1024 * 1024;
/** 늘 빼는 것(위 머리글). */
const ALWAYS_EXCLUDE = ['node_modules/', '.DS_Store'];
/** 작업 폴더의 .gitattributes를 덮는다 — 줄 끝 바꾸기 · 필터 없이 바이트 그대로. */
const ATTRIBUTES = '* -text -filter -ident !eol !working-tree-encoding\n';
/** 사용자 설정이 끼지 않게 매번 덮어쓰는 git 설정. */
const GIT_FLAGS = [
  '-c', 'core.hooksPath=/dev/null', '-c', 'core.excludesFile=/dev/null', '-c', 'core.attributesFile=/dev/null', '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false',
  '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'core.quotepath=false', '-c', 'core.symlinks=true', '-c', 'core.filemode=true',
  '-c', 'commit.gpgsign=false', '-c', 'gc.auto=0', '-c', 'advice.addEmbeddedRepo=false', '-c', 'maintenance.auto=false',
];

class CheckpointError extends IrisError {
  constructor(message: string) {
    super('checkpoint_failed', message, 500);
  }
}

/** 그림자 git이 사용자의 git 환경을 물려받지 않게: GIT_* 를 걷고 전역 · 시스템 설정을 끈다. */
function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('GIT_')) env[k] = v;
  return {
    ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1', GIT_OPTIONAL_LOCKS: '0',
    GIT_AUTHOR_NAME: 'iris', GIT_AUTHOR_EMAIL: 'iris@localhost', GIT_COMMITTER_NAME: 'iris', GIT_COMMITTER_EMAIL: 'iris@localhost',
  };
}

function git(gitDir: string, workTree: string, args: string[], input?: string): string {
  const r = spawnSync('git', [...GIT_FLAGS, `--git-dir=${gitDir}`, `--work-tree=${workTree}`, ...args], { cwd: workTree, env: gitEnv(), encoding: 'utf8', input, maxBuffer: 512 * MB });
  if (r.error) throw new CheckpointError(`git을 실행하지 못했습니다: ${r.error.message}`);
  if (r.status !== 0) throw new CheckpointError(`git ${args[0]} 실패: ${(r.stderr || r.stdout || '').trim().slice(0, 300)}`);
  return r.stdout;
}

const nul = (s: string): string[] => s.split('\0').filter(Boolean);

/** 그 대화의 스냅숏 폴더. */
export function checkpointDir(home: string, sessionId: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(sessionId)) throw new IrisError('bad_value', `대화 id가 올바르지 않습니다: ${sessionId}`);
  return join(home, 'checkpoints', sessionId);
}

function readMeta(dir: string): Meta {
  const m = parseJson<Meta | null>(existsSync(join(dir, 'meta.json')) ? readFileSync(join(dir, 'meta.json'), 'utf8') : null, null);
  return m && Array.isArray(m.items) ? m : { next: 1, items: [] };
}

function writeMeta(dir: string, m: Meta): void {
  const tmp = join(dir, `meta.json.${process.pid}.tmp`);
  writeFileSync(tmp, JSON.stringify(m));
  renameSync(tmp, join(dir, 'meta.json'));
}

function ensureRepo(dir: string, cwd: string): string {
  const gitDir = join(dir, 'git');
  if (!existsSync(join(gitDir, 'HEAD'))) {
    mkdirSync(gitDir, { recursive: true });
    git(gitDir, cwd, ['init', '-q', '--template=']);
  }
  mkdirSync(join(gitDir, 'info'), { recursive: true });
  writeFileSync(join(gitDir, 'info', 'attributes'), ATTRIBUTES);
  return gitDir;
}

/** gitignore 꼴의 한 줄로, 이름 그대로(맨 앞 /로 작업 폴더에 묶고 특수 글자를 막는다). */
function literalPattern(rel: string): string {
  return `/${rel.replace(/[\\*?[\]!#]/g, (c) => `\\${c}`).replace(/ $/, '\\ ')}`;
}

/** 작업 폴더 안에 있는 데이터 홈의 상대 경로(없으면 null). */
function homeInside(home: string, cwd: string): string | null {
  const rel = relative(resolve(cwd), resolve(home));
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel.split(sep).join('/') : null;
}

/** 이 세션의 스냅숏을 모을 대화: 맨 위로 거슬러 올라간 대화가 chat이면 그것(하위 에이전트 · 검토는 같은 작업 폴더를 쓴다), 아니면 null(큐 작업 등). */
export function checkpointOwner(db: Db, session: Row): Row | null {
  let s: Row | undefined = session;
  for (let i = 0; s && s.parent_id && i < 20; i++) s = db.get('SELECT * FROM sessions WHERE id = ?', s.parent_id);
  return s && s.kind === 'chat' ? s : null;
}

/** 이 세션의 쓰기 앞에 스냅숏을 남겨야 하는가: 대화(큐 작업이 아님)이고, 설정이 켜졌거나 그 대화가 yolo. */
export function checkpointsWanted(db: Db, session: Row): boolean {
  const owner = checkpointOwner(db, session);
  if (!owner) return false;
  return getSettings(db).checkpoints || Boolean(owner.yolo);
}

export function listCheckpoints(db: Db, sessionId: string): Checkpoint[] {
  return readMeta(checkpointDir(db.home, sessionId)).items;
}

/**
 * 스냅숏을 남긴다. 실패하면 CheckpointError(code checkpoint_failed)를 던진다 — 부르는 쪽이 쓰기를 막는다.
 * prune: 남긴 뒤 한도를 적용할지(복원 중에는 대상 스냅숏이 지워지지 않게 끈다).
 */
export function takeCheckpoint(db: Db, sessionId: string, o: { reason: Checkpoint['reason']; turn_id: string | null; label: string; cwd?: string; prune?: boolean }): Checkpoint {
  const s = db.get('SELECT id, cwd, project_id FROM sessions WHERE id = ?', sessionId);
  if (!s) throw new IrisError('not_found', `대화를 찾을 수 없습니다: ${sessionId}`, 404);
  const cwd = o.cwd ?? String(s.cwd);
  let st;
  try {
    st = statSync(cwd);
  } catch {
    throw new CheckpointError('작업 폴더가 없습니다');
  }
  if (!st.isDirectory()) throw new CheckpointError('작업 폴더가 폴더가 아닙니다');
  const dir = checkpointDir(db.home, sessionId);
  try {
    mkdirSync(dir, { recursive: true });
  } catch (e) {
    throw new CheckpointError(`스냅숏 폴더를 만들지 못했습니다: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`);
  }
  const gitDir = ensureRepo(dir, cwd);
  const cur = currentTree(db, gitDir, cwd);
  const tree = cur.tree;
  const skipped = [...cur.skipped].sort();
  const meta = readMeta(dir);
  const n = meta.next;
  const sha = git(gitDir, cwd, ['commit-tree', tree, '-m', `iris checkpoint ${n}`]).trim();
  git(gitDir, cwd, ['update-ref', `refs/iris/cp/${n}`, sha]);
  const files = nul(git(gitDir, cwd, ['ls-files', '-z'])).length;
  const prev = meta.items.at(-1);
  const changed = prev ? nul(git(gitDir, cwd, ['diff-tree', '-r', '-z', '--name-only', '--no-renames', prev.sha, sha])).length : files;
  const cp: Checkpoint = { n, ts: now(), reason: o.reason, turn_id: o.turn_id, label: o.label.replace(/\s+/g, ' ').trim().slice(0, 80), cwd, sha, files, changed, skipped };
  writeMeta(dir, { next: n + 1, items: [...meta.items, cp] });
  emit(db, {
    type: 'checkpoint.created', actor: 'engine', project_id: s.project_id,
    message: `스냅숏 #${n} 남김 — ${o.reason === 'restore' ? cp.label : `요청 앞${o.turn_id ? `(${o.turn_id})` : ''}`} · 바뀐 파일 ${changed}개${skipped.length ? ` · 큰 파일 ${skipped.length}개 건너뜀` : ''}`,
    data: { session_id: sessionId, n, turn_id: o.turn_id, reason: o.reason, files, changed, skipped: skipped.slice(0, 50) },
  });
  if (o.prune !== false) enforceLimits(db, sessionId);
  return cp;
}

/**
 * 요청 하나에 한 번: 이 요청(turn id)의 스냅숏이 이미 있으면 그것을, 없으면 새로 남긴다. 스냅숏은 맨 위 대화(checkpointOwner)에 모은다.
 * 요청 id가 없으면(직접 돌린 시험) 늘 새로 남긴다 — 그때의 "한 번만"은 부르는 쪽이 지킨다.
 */
export function ensureTurnCheckpoint(db: Db, session: Row, turnId: string | null): Checkpoint {
  const owner = checkpointOwner(db, session);
  if (!owner) throw new CheckpointError('스냅숏을 남길 대화가 아닙니다');
  if (turnId) {
    const had = listCheckpoints(db, owner.id).find((c) => c.reason === 'turn' && c.turn_id === turnId);
    if (had) return had;
  }
  return takeCheckpoint(db, owner.id, { reason: 'turn', turn_id: turnId, label: '요청 앞', cwd: String(session.cwd) });
}

/** 그 대화(맨 위 대화 기준)의 지금 돌고 있는 요청 id. 없으면 null. */
export function runningTurnId(db: Db, session: Row): string | null {
  const owner = checkpointOwner(db, session) ?? session;
  return db.get<{ id: string }>("SELECT id FROM turns WHERE session_id = ? AND status = 'running' ORDER BY started_at DESC LIMIT 1", owner.id)?.id ?? null;
}

/** 스냅숏을 남기지 못했을 때 사건 기록(경로 · 비밀값 없이 짧게). */
export function noteCheckpointFailure(db: Db, session: Row, err: unknown, where: string): void {
  const owner = checkpointOwner(db, session) ?? session;
  const why = String((err as Error)?.message ?? err).replaceAll(db.home, '<데이터 홈>').replaceAll(String(session.cwd), '<작업 폴더>').slice(0, 200);
  emit(db, { type: 'checkpoint.failed', actor: 'engine', project_id: session.project_id, message: `스냅숏을 남기지 못해 ${where}: ${why}`, data: { session_id: owner.id, where } });
}

function find(db: Db, sessionId: string, n: number): Checkpoint {
  const cp = listCheckpoints(db, sessionId).find((c) => c.n === n);
  if (!cp) throw new IrisError('not_found', `스냅숏 #${n}이 없습니다(이 대화의 스냅숏 목록에서 번호를 고르세요).`, 404);
  return cp;
}

/** 파일 하나 고르기: 작업 폴더 기준 상대 경로로 바꾼다. 밖이면 거절. */
function relFile(cwd: string, file: string): string {
  const abs = resolve(cwd, file);
  const rel = relative(resolve(cwd), abs);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new IrisError('bad_value', `작업 폴더 안의 파일만 고를 수 있습니다: ${file}`);
  return rel.split(sep).join('/');
}

/** 이 대화의 마지막으로 끝난 요청의 끝 시각(없으면 null). */
function lastTurnEnd(db: Db, sessionId: string): number | null {
  return db.get<{ t: number | null }>("SELECT max(ended_at) AS t FROM turns WHERE session_id = ? AND status IN ('done','failed','cancelled')", sessionId)?.t ?? null;
}

/**
 * 지금 작업 폴더를 그림자 인덱스로 읽어 트리를 만든다(스냅숏 목록은 늘지 않는다).
 * 1) 늘 빼는 것 + 데이터 홈을 무시 목록에 두고 2) 남길 후보를 훑어 상한을 넘는 파일을 골라 3) 무시 목록에 더하고 인덱스에서 뺀 뒤 넣는다.
 */
function currentTree(db: Db, gitDir: string, cwd: string): { tree: string; skipped: Set<string> } {
  const base = [...ALWAYS_EXCLUDE];
  const inside = homeInside(db.home, cwd);
  if (inside) base.push(literalPattern(inside));
  writeFileSync(join(gitDir, 'info', 'exclude'), `${base.join('\n')}\n`);
  const limit = getSettings(db).checkpoint_file_mb * MB;
  const skipped = new Set<string>();
  for (const rel of new Set(nul(git(gitDir, cwd, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])))) {
    try {
      const l = lstatSync(join(cwd, rel));
      if (l.isFile() && l.size > limit) skipped.add(rel);
    } catch {}
  }
  if (skipped.size) {
    writeFileSync(join(gitDir, 'info', 'exclude'), `${[...base, ...[...skipped].map(literalPattern)].join('\n')}\n`);
    git(gitDir, cwd, ['rm', '-q', '--cached', '--ignore-unmatch', '--pathspec-from-file=-', '--pathspec-file-nul'], `${[...skipped].join('\0')}\0`);
  }
  git(gitDir, cwd, ['add', '-A']);
  return { tree: git(gitDir, cwd, ['write-tree']).trim(), skipped };
}

/** 지금 없는 파일 자리에서 가장 가까운 남아 있는 폴더(작업 폴더까지)의 수정 시각 — 그 안에서 무엇이 지워지거나 생기면 바뀐다. */
function nearestDirMtime(cwd: string, rel: string): number {
  const root = resolve(cwd);
  let d = resolve(dirname(join(cwd, rel)));
  for (;;) {
    try {
      const st = lstatSync(d);
      if (st.isDirectory()) return st.mtimeMs;
    } catch {}
    if (d === root || !d.startsWith(root + sep)) return lstatSync(root).mtimeMs;
    d = dirname(d);
  }
}

/** 스냅숏(from)과 지금 트리(to)를 견줘 복원이 할 일. 어느 쪽이든 큰 파일로 건너뛴 것은 손대지 않는다(skipped로). */
function plan(gitDir: string, cwd: string, cp: Checkpoint, to: string, skippedNow: Set<string>, file: string | null, since: number): { files: RestoreEntry[]; skipped: string[] } {
  const out = nul(git(gitDir, cwd, ['diff-tree', '-r', '-z', '--name-status', '--no-renames', cp.sha, to, ...(file ? ['--', file] : [])]));
  const files: RestoreEntry[] = [];
  const skipped: string[] = [];
  const cpSkipped = new Set(cp.skipped);
  for (let i = 0; i + 1 < out.length; i += 2) {
    const status = out[i]!;
    const path = out[i + 1]!;
    if (skippedNow.has(path) || cpSkipped.has(path)) {
      skipped.push(path);
      continue;
    }
    // diff-tree 방향: 스냅숏 → 지금. A(지금만 있음) → 복원은 지운다 · D(스냅숏에만 있음) → 다시 만든다 · 그 밖(M · T) → 덮어쓴다.
    const action: RestoreEntry['action'] = status === 'A' ? 'delete' : status === 'D' ? 'create' : 'modify';
    let hand = false;
    try {
      hand = (action === 'create' ? nearestDirMtime(cwd, path) : lstatSync(join(cwd, path)).mtimeMs) > since;
    } catch {}
    files.push({ path, action, hand_edited: hand });
  }
  for (const p of skippedNow) if (!skipped.includes(p) && (!file || p === file) && !cpSkipped.has(p)) skipped.push(p);
  return { files: files.sort((a, b) => a.path.localeCompare(b.path)), skipped: skipped.sort() };
}

/**
 * 미리 보기: 스냅숏 #n으로 되돌리면 바뀔 파일과, 그중 마지막 요청이 끝난 뒤 사람이 손으로 고친 것으로 보이는 파일.
 * since: 손 편집을 가를 기준 시각(ms). 주지 않으면 이 대화의 마지막으로 끝난 요청의 끝 시각, 그것도 없으면 그 스냅숏 시각.
 */
export function previewRestore(db: Db, sessionId: string, n: number, o: { file?: string | null; since?: number } = {}): RestorePreview {
  const cp = find(db, sessionId, n);
  const file = o.file ? relFile(cp.cwd, o.file) : null;
  const gitDir = ensureRepo(checkpointDir(db.home, sessionId), cp.cwd);
  const since = o.since ?? lastTurnEnd(db, sessionId) ?? cp.ts;
  const cur = currentTree(db, gitDir, cp.cwd);
  const p = plan(gitDir, cp.cwd, cp, cur.tree, cur.skipped, file, since);
  return { n, cwd: cp.cwd, file, since, files: p.files, skipped: p.skipped, check: planCheck(gitDir, cp.cwd, cur.tree, file, p) };
}

/**
 * 복원 대상을 줄인 값: 바뀔 파일 목록(할 일 · 손 편집 표시) · 건너뛸 파일 + 지금 내용(전체면 트리, 파일 하나면 그 파일의 항목).
 * 목록이 같아도 목록 안 파일의 내용이 바뀌면 달라진다 — 확인한 것과 다른 내용을 덮어쓰지 않게.
 */
function planCheck(gitDir: string, cwd: string, to: string, file: string | null, p: { files: RestoreEntry[]; skipped: string[] }): string {
  const cur = file ? git(gitDir, cwd, ['ls-tree', '-z', to, '--', file]) : git(gitDir, cwd, ['rev-parse', `${to}^{tree}`]).trim();
  return createHash('sha256').update(JSON.stringify([cur, p.files, p.skipped])).digest('hex');
}

const STALE_MESSAGE = '미리 보기 뒤 작업 폴더가 바뀌었습니다 — 되돌리지 않았습니다. 미리 보기를 다시 보고 확인해 주세요.';

/** 지운 파일 위로 비게 된 폴더를 작업 폴더 직전까지 치운다. */
function pruneEmptyDirs(cwd: string, rel: string): void {
  let d = dirname(join(cwd, rel));
  const root = resolve(cwd);
  while (resolve(d) !== root && resolve(d).startsWith(root + sep)) {
    try {
      if (readdirSync(d).length) return;
      rmdirSync(d);
    } catch {
      return;
    }
    d = dirname(d);
  }
}

/**
 * 스냅숏 #n으로 되돌린다(file을 주면 그 파일 하나만). 먼저 지금 상태를 스냅숏(reason restore)으로 남긴다 — 그 번호(undo)로 되돌리기를 되돌린다.
 * 그 스냅숏을 남기지 못하면 아무것도 바꾸지 않고 오류. 무시 파일 · 큰 파일은 손대지 않는다.
 * 돌고 있는 요청이 없는지는 부르는 쪽(API · CLI)이 확인한다.
 * check(미리 보기의 값)를 주면 지금 대상이 미리 보기와 다를 때 아무것도 바꾸지 않고(복원 직전 스냅숏도 남기지 않고) 409 stale.
 */
export function restoreCheckpoint(db: Db, sessionId: string, n: number, o: { file?: string | null; actor: string; check?: string }): { n: number; undo: number; files: RestoreEntry[]; skipped: string[] } {
  const cp = find(db, sessionId, n);
  const file = o.file ? relFile(cp.cwd, o.file) : null;
  const gitDir = join(checkpointDir(db.home, sessionId), 'git');
  const since = lastTurnEnd(db, sessionId) ?? cp.ts;
  if (o.check !== undefined) {
    ensureRepo(checkpointDir(db.home, sessionId), cp.cwd);
    const cur = currentTree(db, gitDir, cp.cwd);
    if (planCheck(gitDir, cp.cwd, cur.tree, file, plan(gitDir, cp.cwd, cp, cur.tree, cur.skipped, file, since)) !== o.check) throw new IrisError('stale', STALE_MESSAGE, 409);
  }
  const pre = takeCheckpoint(db, sessionId, { reason: 'restore', turn_id: null, label: `#${n}${file ? ` ${file}` : ''} 복원 직전`, cwd: cp.cwd, prune: false });
  const p = plan(gitDir, cp.cwd, cp, pre.sha, new Set(pre.skipped), file, since);
  // 위 확인과 복원 직전 스냅숏 사이에 바뀌었으면(드묾) 여기서도 멈춘다 — 남은 스냅숏은 그때의 작업 폴더 모습이다.
  if (o.check !== undefined && planCheck(gitDir, cp.cwd, pre.sha, file, p) !== o.check) throw new IrisError('stale', STALE_MESSAGE, 409);
  const back = p.files.filter((f) => f.action !== 'delete').map((f) => f.path);
  if (back.length) git(gitDir, cp.cwd, ['checkout', cp.sha, '--pathspec-from-file=-', '--pathspec-file-nul'], `${back.join('\0')}\0`);
  for (const f of p.files.filter((x) => x.action === 'delete')) {
    try {
      unlinkSync(join(cp.cwd, f.path));
      pruneEmptyDirs(cp.cwd, f.path);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new CheckpointError(`파일을 지우지 못했습니다: ${f.path}`);
    }
  }
  const s = db.get('SELECT project_id FROM sessions WHERE id = ?', sessionId);
  emit(db, {
    type: 'checkpoint.restored', actor: o.actor, project_id: s?.project_id ?? null,
    message: `스냅숏 #${n}${file ? `의 ${file}` : ''}로 되돌림 — 파일 ${p.files.length}개 · 되돌리기를 되돌리려면 #${pre.n}`,
    data: { session_id: sessionId, n, file, undo: pre.n, files: p.files.length, hand_edited: p.files.filter((f) => f.hand_edited).length, skipped: p.skipped.slice(0, 50) },
  });
  enforceLimits(db, sessionId, [n, pre.n]);
  return { n, undo: pre.n, files: p.files, skipped: p.skipped };
}

function dirBytes(p: string): number {
  let total = 0;
  let entries: string[];
  try {
    entries = readdirSync(p);
  } catch {
    return 0;
  }
  for (const e of entries) {
    const f = join(p, e);
    try {
      const l = lstatSync(f);
      total += l.isDirectory() ? dirBytes(f) : l.size;
    } catch {}
  }
  return total;
}

function dropRefs(gitDir: string, cwd: string, items: Checkpoint[]): void {
  if (!items.length) return;
  git(gitDir, cwd, ['update-ref', '--stdin'], items.map((c) => `delete refs/iris/cp/${c.n}\n`).join(''));
  git(gitDir, cwd, ['reflog', 'expire', '--expire=now', '--all']);
  git(gitDir, cwd, ['gc', '--prune=now', '--quiet']);
}

/** 그 대화의 스냅숏 몇 개를 지운다(참조 삭제 + gc, 목록 갱신, checkpoint.pruned 사건). */
function dropCheckpoints(db: Db, sessionId: string, ns: number[]): void {
  if (!ns.length) return;
  const dir = checkpointDir(db.home, sessionId);
  const meta = readMeta(dir);
  const drop = meta.items.filter((c) => ns.includes(c.n));
  if (!drop.length) return;
  const cwd = meta.items.at(-1)!.cwd;
  dropRefs(join(dir, 'git'), existsSync(cwd) ? cwd : dir, drop);
  writeMeta(dir, { next: meta.next, items: meta.items.filter((c) => !ns.includes(c.n)) });
  const s = db.get('SELECT project_id FROM sessions WHERE id = ?', sessionId);
  const removed = drop.map((c) => c.n);
  emit(db, { type: 'checkpoint.pruned', actor: 'engine', project_id: s?.project_id ?? null, message: `스냅숏 ${removed.length}개를 한도로 지움(#${removed.join(', #')})`, data: { session_id: sessionId, removed } });
}

/** 스냅숏이 있는 대화 id들(폴더 이름). */
function checkpointSessions(home: string): string[] {
  const root = join(home, 'checkpoints');
  try {
    return readdirSync(root).filter((id) => /^[A-Za-z0-9_-]+$/.test(id) && statSync(join(root, id)).isDirectory());
  } catch {
    return [];
  }
}

/** 대화 하나의 개수 한도: 넘으면 오래된 것부터 지운다(가장 최근 하나와 keep은 남긴다). 지운 번호를 돌려준다. */
function enforceCount(db: Db, sessionId: string, keep: number[]): number[] {
  const items = readMeta(checkpointDir(db.home, sessionId)).items;
  if (!items.length) return [];
  const max = getSettings(db).checkpoint_max_count;
  const protectedN = new Set([items.at(-1)!.n, ...keep]);
  const removable = items.filter((c) => !protectedN.has(c.n));
  const over = Math.min(items.length - max, removable.length);
  if (over <= 0) return [];
  const drop = removable.slice(0, over).map((c) => c.n);
  dropCheckpoints(db, sessionId, drop);
  return drop;
}

/**
 * 전체 크기 한도: 모든 대화의 스냅숏 폴더를 합친 크기가 checkpoint_max_mb를 넘으면, 모든 대화를 통틀어 가장 오래된(시각순) 스냅숏부터 하나씩 지우고 다시 잰다.
 * protect: 지우지 않을 번호(대화 id → 번호들). 지운 것을 대화별로 돌려준다.
 */
function enforceTotal(db: Db, protect: Map<string, Set<number>>): Record<string, number[]> {
  const limit = getSettings(db).checkpoint_max_mb * MB;
  const ids = checkpointSessions(db.home);
  const bytes = new Map(ids.map((id) => [id, dirBytes(checkpointDir(db.home, id))]));
  const total = () => [...bytes.values()].reduce((a, b) => a + b, 0);
  const removed: Record<string, number[]> = {};
  while (total() > limit) {
    let oldest: { id: string; cp: Checkpoint } | null = null;
    for (const id of ids) {
      const keep = protect.get(id);
      for (const cp of readMeta(checkpointDir(db.home, id)).items) {
        if (keep?.has(cp.n)) continue;
        if (!oldest || cp.ts < oldest.cp.ts) oldest = { id, cp };
        break; // 대화 안에서는 목록이 시각순이라 맨 앞(지울 수 있는 것)만 보면 된다
      }
    }
    if (!oldest) break;
    dropCheckpoints(db, oldest.id, [oldest.cp.n]);
    (removed[oldest.id] ??= []).push(oldest.cp.n);
    bytes.set(oldest.id, dirBytes(checkpointDir(db.home, oldest.id)));
  }
  return removed;
}

/**
 * 한도 적용: 이 대화의 개수 한도, 그리고 모든 대화를 합친 전체 크기 한도. 넘으면 오래된 것부터 지운다.
 * 이 대화의 가장 최근 하나와 keep에 든 번호는 남긴다. 지운 것마다 checkpoint.pruned 사건(그 대화 id로). 돌려주는 값은 이 대화에서 지운 번호.
 */
export function enforceLimits(db: Db, sessionId: string, keep: number[] = []): number[] {
  const removed = enforceCount(db, sessionId, keep);
  const last = readMeta(checkpointDir(db.home, sessionId)).items.at(-1);
  const total = enforceTotal(db, new Map([[sessionId, new Set([...(last ? [last.n] : []), ...keep])]]));
  return [...removed, ...(total[sessionId] ?? [])];
}

/** 그 대화의 스냅숏을 모두 지운다(대화 삭제에서 부른다). 없으면 아무것도 하지 않는다. */
export function deleteCheckpoints(home: string, sessionId: string): void {
  rmSync(checkpointDir(home, sessionId), { recursive: true, force: true });
}

/** 대화별 스냅숏 개수 · 크기. orphan: 대화가 지워졌는데 남은 폴더. */
export function checkpointUsage(db: Db): { session_id: string; count: number; bytes: number; orphan: boolean; last_ts: number | null }[] {
  const root = join(db.home, 'checkpoints');
  if (!existsSync(root) || !statSync(root).isDirectory()) return [];
  return readdirSync(root).filter((id) => /^[A-Za-z0-9_-]+$/.test(id)).map((id) => {
    const dir = join(root, id);
    const items = readMeta(dir).items;
    return { session_id: id, count: items.length, bytes: dirBytes(dir), orphan: !db.get('SELECT 1 FROM sessions WHERE id = ?', id), last_ts: items.at(-1)?.ts ?? null };
  });
}

/** 정리: 대화가 지워진 남은 폴더를 치우고, 남은 대화마다 개수 한도를, 그다음 전체 크기 한도를 적용한다(sessionId를 주면 개수 · 남은 폴더는 그 대화만, 크기는 늘 전체). */
export function pruneCheckpoints(db: Db, sessionId?: string): { removed_sessions: string[]; removed: Record<string, number[]> } {
  const removed_sessions: string[] = [];
  const removed: Record<string, number[]> = {};
  const protect = new Map<string, Set<number>>();
  for (const u of checkpointUsage(db)) {
    if (sessionId && u.session_id !== sessionId) continue;
    if (u.orphan) {
      deleteCheckpoints(db.home, u.session_id);
      removed_sessions.push(u.session_id);
      continue;
    }
    const r = enforceCount(db, u.session_id, []);
    if (r.length) removed[u.session_id] = r;
  }
  // 크기를 줄일 때도 대화마다 가장 최근 하나는 남긴다(정리 명령이 어느 대화의 되돌리기를 통째로 없애지 않게).
  for (const id of checkpointSessions(db.home)) {
    const last = readMeta(checkpointDir(db.home, id)).items.at(-1);
    if (last) protect.set(id, new Set([last.n]));
  }
  for (const [id, ns] of Object.entries(enforceTotal(db, protect))) removed[id] = [...(removed[id] ?? []), ...ns];
  return { removed_sessions, removed };
}

/**
 * CLI 실행기 대화에서 스냅숏이 하네스 본체와 무엇이 다른지(한 줄). native는 빈 값. 뒤 단계가 대화 화면에 보인다(yoloRunnerNote처럼).
 * 셋 모두 Iris가 도구 호출을 낱낱이 보지 못해 요청 단위로만 남긴다.
 */
export function checkpointRunnerNote(runner: string): string {
  const common = '요청을 시작할 때(실행기를 부르기 직전) 한 번만 남긴다 — 그 요청 안에서 여러 번 고친 것은 그 시점 하나로만 되돌아가고';
  if (runner === 'claude') return `Claude 실행기 대화는 ${common}, 승인해 준 작업 폴더 밖 쓰기는 되돌리지 못한다.`;
  if (runner === 'codex') return `Codex 실행기 대화는 ${common}, 샌드박스가 허용한 작업 폴더 밖(임시 폴더 등) 쓰기는 되돌리지 못한다. 읽기 전용 샌드박스에서는 남기지 않는다.`;
  if (runner === 'agy') return `Antigravity 실행기 대화는 ${common}, 승인해 준 작업 폴더 밖 쓰기는 되돌리지 못한다.`;
  return '';
}
