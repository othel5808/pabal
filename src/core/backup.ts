// 데이터 홈 백업 · 복원(운영 명령 1/4 코어). CLI(iris backup · restore)와 업데이트(iris update)가 이 함수들을 부른다.
//
// 형식: gzip으로 묶은 tar 한 파일(.tar.gz). 새 패키지 없이 이 컴퓨터의 `tar`(macOS bsdtar · 리눅스 GNU tar)를 spawnSync로 부른다 —
// 두 tar가 같이 받는 옵션(-czf - · -tzf · -xzf · -C)만 쓴다. 안에는 설명 파일(BACKUP_MANIFEST)과 아래 BACKUP_ITEMS가 든다.
//
// 만들기: 먼저 백업 폴더 안의 임시 폴더에 그대로 묶을 모양을 만든다 — DB는 파일 복사가 아니라 `VACUUM INTO`로 뜨고(서버가 쓰는 중에도
// 한 시점의 일관된 DB), 폴더 항목은 일반 파일 · 폴더만 하드 링크(안 되면 복사)로 옮긴다. 심볼릭 링크는 따라가지도 넣지도 않는다
// (데이터 홈 밖의 파일이 백업에 끌려 들어가지 않게, 그리고 복원이 심볼릭 링크를 거절하므로). 건너뛴 것은 설명 파일의 skipped에 남는다.
//
// 복원: 엔진이 꺼져 있고 yes를 받았을 때만. 파일 이름 목록을 먼저 보고(.. · 절대 경로 · 모르는 항목 거절), 데이터 홈 안의 임시 폴더에
// 풀어 심볼릭 링크 · 특수 파일 · 하드 링크를 거절한 뒤, DB 구조 버전을 지금 코드와 견주고, 지금 상태를 먼저 백업(before-restore)한 다음 바꾼다.
// 덮어쓸 지금 폴더에 심볼릭 링크 · 특수 파일이 있으면 복원 전 백업에 담을 수 없으므로 아무것도 바꾸지 않고 거절한다.
// 백업에 없는 항목(비밀값을 빼고 만든 백업의 access-token · workspace/ · uploads/ 등)은 지금 것을 그대로 둔다. 비밀값을 빼고 만든
// 백업이면 skills/ 안의 지금 자격 파일도 그대로 둔다(복원본에 옮겨 넣는다). 비밀값이 든 백업이면 복원 전 백업에도 비밀값을 넣는다(덮어쓸 지금 비밀값을 남기려고).
//
// 비밀값 검사의 범위: 이름 · 숨은 폴더 · 내용(개인 키 블록 · 토큰 모양 등)으로 보는 검사는 폴더 항목(skills/) 안의 파일에만 하는
// 최선의 노력이다(SKILL.md도 예외 없이). DB(iris.db) 안의 글(대화 · 작업 본문 등)은 검사 대상이 아니다 — DB는 통째로 들어간다.
//
// 들어오는 웹훅(src/core/inbound-webhooks.ts)의 비밀값도 키체인에 있어 백업에 들지 않는다(withSecrets여도) — 받는 곳 설정은 DB에 있어 든다.
// 되살린 곳의 키체인에 값이 없으면 그 받는 곳은 모든 요청을 거절하고, 사용자가 iris webhook rotate로 새 값을 만든다.
import { spawnSync } from 'node:child_process';
import { chmodSync, closeSync, copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { openDb, type Db } from './db.ts';
import { emit } from './events.ts';
import { appVersion, engineStatus, getSettings } from './settings.ts';
import { IrisError, now, parseJson } from './util.ts';

/** 백업 안의 설명 파일 이름. */
export const BACKUP_MANIFEST = 'iris-backup.json';
const FORMAT = 'iris-backup';
const FORMAT_VERSION = 1;

/**
 * 백업에 넣는 것 — 이 목록에 없는 것은 넣지 않는다(빼는 목록이 아니라 넣는 목록).
 * - iris.db: 작업 · 대화 · 설정 · 교훈(기억) · 사건이 모두 여기 있다.
 * - skills/: 스킬(설치 기록 · 제안 대기 .pending 포함).
 * - workspace/: 프로젝트 없는 대화의 작업 폴더, uploads/: 대화에 올린 첨부 — 다시 만들 수 없지만 아무 파일이나 들 수 있어
 *   (예: workspace/.docker/config.json의 인증 정보) 이름으로 자격 파일을 다 가릴 수 없다. 그래서 통째로 withSecrets일 때만 넣는다.
 * - access-token: 웹 접근 토큰(비밀값). withSecrets일 때만.
 * - skills/ 안의 자격 파일(isSecretFile — 이름으로 본 자격 파일, 숨은 폴더 안의 파일, 내용에 개인 키 · 토큰이 든 파일)도 withSecrets일 때만.
 * 넣지 않는 것과 까닭은 BACKUP_EXCLUDED. 키체인 안의 비밀값(연결 계정 비밀번호 · 토큰)은 어느 경우에도 읽지 않는다.
 */
export const BACKUP_ITEMS: readonly { name: string; kind: 'db' | 'dir' | 'file'; secret?: boolean }[] = [
  { name: 'iris.db', kind: 'db' },
  { name: 'skills', kind: 'dir' },
  { name: 'workspace', kind: 'dir', secret: true },
  { name: 'uploads', kind: 'dir', secret: true },
  { name: 'access-token', kind: 'file', secret: true },
];

/**
 * 폴더 항목 안의 자격 파일 이름(isSecretPath가 쓴다). 기본 백업에서 빼고 withSecrets일 때만 넣는다.
 * 견본(.env.example 등)과 공개 키(.pub)는 비밀값이 아니라 넣는다.
 */
const CREDENTIAL_FILE = /^(?:access-token|\.env(?:\..+)?|\.envrc|\.npmrc|\.pypirc|\.netrc|\.git-credentials|\.mcp\.json|\.claude\.json|id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?|credentials|.*credentials.*\.json|client_secret.*\.json|service[-_]?account.*\.json|secrets?\.(?:json|ya?ml|toml)|token\.json|.*\.(?:pem|key|p12|pfx|keystore|jks))$/i;
const CREDENTIAL_SAMPLE = /^\.env\.(?:example|sample|template|dist|defaults)$/i;

/** 이름으로 본 자격 파일인지. */
export function isCredentialFile(name: string): boolean {
  return CREDENTIAL_FILE.test(name) && !CREDENTIAL_SAMPLE.test(name);
}

/**
 * 폴더 항목 안의 파일(rel: 'skills/a/b')을 비밀값으로 다루는지 — 이름으로 본 자격 파일이거나 숨은 폴더(.docker · .aws · .ssh …) 안에 있으면.
 * 스킬 제안 대기 폴더(skills/.pending)는 Iris가 쓰는 폴더라 숨은 폴더로 치지 않는다.
 */
export function isSecretPath(rel: string): boolean {
  const parts = rel.split('/');
  const dirs = parts.slice(1, -1).filter((d, i) => !(i === 0 && parts[0] === 'skills' && d === '.pending'));
  return isCredentialFile(parts[parts.length - 1]!) || dirs.some((d) => d.startsWith('.'));
}

/**
 * 파일 내용에 든 자격의 흔적(이름으로 알 수 없는 자격 파일용). 개인 키 블록, 서비스 계정 JSON,
 * 값이 든 키 · 토큰 항목, 잘 알려진 토큰 모양.
 */
const CREDENTIAL_CONTENT: readonly RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  /"type"\s*:\s*"(?:service_account|authorized_user)"/,
  /["']?(?:private_key|client_secret|refresh_token|access_token|api_?key|secret_?key|auth_?token|password)["']?\s*[:=]\s*["'][^"'\s]{8,}["']/i,
  // 줄 첫머리의 설정 항목(toml · ini · yaml · .env 모양) — 따옴표 없고 짧은 값도(password = hunter2, export X_TOKEN=abc).
  // 이름이 비밀 낱말로 끝나야 하고(max_tokens는 아님) 값이 비었거나 자리표시($ · < · {)면 치지 않는다.
  /^[ \t]*(?:export[ \t]+)?["']?[\w.-]*(?:password|passwd|secret|token|api_?key|private_?key|access_?key)["']?[ \t]*[:=][ \t]*["']?(?![$<{])[^\s"'#,]+/im,
  /\baws_secret_access_key\s*=/i,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bsk-(?:ant-)?[A-Za-z0-9_-]{24,}/,
];
/** 내용을 볼 때 읽는 앞부분의 크기. */
const CONTENT_SCAN_BYTES = 4 * 1024 * 1024;

/**
 * 파일 내용에 자격의 흔적이 있는지. 스킬 정의(SKILL.md)도 예외 없이 본다 — 예시 키 때문에 잘못 걸려 빠질 수 있지만,
 * 빠진 경로는 설명 파일의 secrets_excluded에 남으므로 사용자가 withSecrets로 다시 만들 수 있다.
 */
export function hasCredentialContent(abs: string): boolean {
  const fd = openSync(abs, 'r');
  try {
    const buf = Buffer.alloc(Math.min(statSync(abs).size, CONTENT_SCAN_BYTES));
    const n = readSync(fd, buf, 0, buf.length, 0);
    const text = buf.subarray(0, n).toString('latin1');
    return CREDENTIAL_CONTENT.some((re) => re.test(text));
  } finally {
    closeSync(fd);
  }
}

/** 폴더 항목 안의 파일을 비밀값으로 다루는지 — 경로(이름 · 숨은 폴더)나 내용으로. */
export function isSecretFile(abs: string, rel: string): boolean {
  return isSecretPath(rel) || hasCredentialContent(abs);
}

/** 넣지 않는 것과 까닭(보여 주기 · 문서용). */
export const BACKUP_EXCLUDED: Readonly<Record<string, string>> = {
  'worktrees/': '작업마다 만드는 git 작업 폴더 — 저장소에서 다시 만든다. 크다.',
  'logs/': '실행 로그 — 크고, 요지는 DB(사건 · 실행 기록)에 있다.',
  'evidence/': '검증 명령의 출력 — 크고, 판정은 DB에 있다.',
  'checkpoints/': '대화 되돌리기 스냅숏 — 그 순간의 안전망이라 옮겨 둘 까닭이 적고 크다.',
  'shims/': '실행 때마다 다시 만드는 대리 스크립트.',
  'supervise/': '감독 실행의 임시 작업 폴더.',
  'backups/': '백업 자신.',
};

export interface BackupInfo {
  /** 파일 전체 경로. */
  path: string;
  name: string;
  size: number;
  created_at: number;
  /** DB 구조 버전(schema_version의 최댓값). */
  schema_version: number;
  code_version: string;
  with_secrets: boolean;
  reason: string | null;
  items: string[];
}

interface Manifest {
  format: string;
  format_version: number;
  created_at: number;
  schema_version: number;
  code_version: string;
  with_secrets: boolean;
  reason: string | null;
  items: string[];
  skipped: string[];
  /** 비밀값을 빼고 만들 때 뺀 폴더 안 자격 파일의 경로(내용은 넣지 않는다). */
  secrets_excluded?: string[];
}

const NAME_RE = /^iris-backup-\d{8}-\d{6}-[a-z0-9]+\.tar\.gz$/;

/** 기본 위치: 데이터 홈 아래 backups/. */
export function backupDir(home: string): string {
  return join(home, 'backups');
}

function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
}

function stamp(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function schemaOf(db: Db): number {
  return db.get<{ v: number | null }>('SELECT max(v) AS v FROM schema_version')?.v ?? 0;
}

function tar(args: string[], opts: { cwd?: string; stdout?: number } = {}): string {
  const r = spawnSync('tar', args, { cwd: opts.cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', opts.stdout ?? 'pipe', 'pipe'] });
  if (r.error) throw new IrisError('tar_failed', `tar를 실행하지 못했습니다: ${r.error.message}`, 500);
  if (r.status !== 0) throw new IrisError('tar_failed', `tar가 실패했습니다: ${(r.stderr ?? '').trim().slice(0, 300)}`, 500);
  return r.stdout ?? '';
}

/**
 * 일반 파일 · 폴더만 src → dst로 옮긴다(하드 링크, 안 되면 복사). 심볼릭 링크 · 특수 파일은 건너뛰고 rel 경로를 skipped에 넣는다.
 * secrets가 null이면 자격 파일도 넣고, 배열이면 자격 파일을 빼고 그 경로를 넣는다.
 * seen: 이번 백업에서 이미 하드 링크로 옮긴 원본 inode. 같은 inode를 두 번째로 만나면(원본에 하드 링크가 있으면) 복사해,
 * 묶는 폴더 안에서 두 파일이 inode를 나누지 않게 한다 — 나누면 tar가 하드 링크로 적고 복원 검사가 거절한다.
 */
function mirror(src: string, dst: string, rel: string, skipped: string[], secrets: string[] | null, seen: Set<string>): void {
  const st = lstatSync(src);
  if (st.isDirectory()) {
    mkdirSync(dst, { recursive: true, mode: 0o700 });
    for (const n of readdirSync(src)) mirror(join(src, n), join(dst, n), `${rel}/${n}`, skipped, secrets, seen);
  } else if (st.isFile()) {
    if (secrets && isSecretFile(src, rel)) {
      secrets.push(rel);
      return;
    }
    const ino = `${st.dev}:${st.ino}`;
    if (seen.has(ino)) {
      copyFileSync(src, dst);
      return;
    }
    try {
      linkSync(src, dst);
      seen.add(ino);
    } catch {
      copyFileSync(src, dst);
    }
  } else skipped.push(rel);
}

export interface CreateBackupOptions {
  /** 기본 위치 대신 둘 파일 경로. 이렇게 만든 파일은 보관 한도로 지우지 않는다. 이미 있거나 기본 백업 폴더 안이면 거절. */
  out?: string;
  /** 비밀값과 비밀값이 들 수 있는 것(access-token · workspace/ · uploads/ · skills/ 안의 자격 파일)도 넣는다. */
  withSecrets?: boolean;
  /** 왜 만들었는지(예: manual · before-restore · before-update). */
  reason?: string | null;
  /** 누가(사건 기록). 기본 user:cli. */
  actor?: string;
  /** 만든 시각(밀리초) — 시험이 보관 순서를 정할 때만 준다. */
  at?: number;
  /** 보관 한도로 지우지 않을 파일(복원 중인 원본). */
  keep?: string;
}

/** 경로를 풀어(심볼릭 링크 · '..') 본 결과 file이 dir 안(하위 폴더 포함)에 있는가. 아직 없는 끝 부분은 있는 조상까지만 푼다. */
function insideDir(file: string, dir: string): boolean {
  const real = (p: string): string => {
    const rest: string[] = [];
    let cur = resolve(p);
    for (;;) {
      try {
        return join(realpathSync(cur), ...rest.reverse());
      } catch {
        const up = dirname(cur);
        if (up === cur) return resolve(p);
        rest.push(basename(cur));
        cur = up;
      }
    }
  };
  const rel = relative(real(dir), real(file));
  return rel === '' || (!!rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** 데이터 홈을 한 파일로 남긴다. 기본 위치에 만들었으면 보관 한도(backup_keep)를 넘는 오래된 백업을 지운다. */
export function createBackup(db: Db, opts: CreateBackupOptions = {}): BackupInfo {
  const home = db.home;
  const actor = opts.actor ?? 'user:cli';
  const dir = backupDir(home);
  ensureDir(dir);
  const createdAt = opts.at ?? now();
  const target = opts.out ? resolve(opts.out) : join(dir, `iris-backup-${stamp(createdAt)}-${Math.random().toString(36).slice(2, 8) || 'x'}.tar.gz`);
  // 실패 사건: 누가 · 파일 이름 · 비밀값 포함 여부 · 결과(code). 오류 문장은 경로만 담고 비밀값 내용은 담지 않는다.
  const failed = (e: unknown): void => {
    emit(db, {
      type: 'backup.failed', actor, message: `백업 실패: ${basename(target)} — ${(e as Error).message.slice(0, 300)}`,
      data: { file: basename(target), out: opts.out ? target : null, with_secrets: !!opts.withSecrets, reason: opts.reason ?? null, code: (e as IrisError).code ?? 'error' },
    });
  };
  const refuse = (e: IrisError): never => {
    failed(e);
    throw e;
  };
  if (opts.out && insideDir(target, dir)) {
    refuse(new IrisError('out_in_backup_dir', `기본 백업 폴더(${dir}) 안에는 out으로 만들 수 없습니다 — 그 폴더는 Iris가 보관 한도로 관리합니다. 기본 위치에 만들려면 out 없이, 따로 둘 파일은 다른 폴더에 주세요.`));
  }
  if (existsSync(target)) refuse(new IrisError('exists', `이미 있는 파일입니다: ${target}. 다른 이름을 주세요(덮어쓰지 않습니다).`));
  if (!existsSync(dirname(target))) refuse(new IrisError('not_found', `폴더가 없습니다: ${dirname(target)}`));

  const stage = mkdtempSync(join(dir, '.stage-'));
  // 임시 파일은 이 실행만의 이름으로 'wx'(없을 때만 만듦)로 열고, 실패 처리에서는 이 실행이 만든 것만 지운다(같은 이름의 남의 파일을 지우지 않게).
  const part = `${target}.${process.pid}-${Math.random().toString(36).slice(2, 10)}.part`;
  let madePart = false;
  try {
    const items: string[] = [];
    const skipped: string[] = [];
    const seen = new Set<string>();
    const secretsExcluded: string[] | null = opts.withSecrets ? null : [];
    for (const it of BACKUP_ITEMS) {
      if (it.secret && !opts.withSecrets) continue;
      const src = join(home, it.name);
      if (it.kind === 'db') {
        db.raw.exec(`VACUUM INTO '${join(stage, it.name).replaceAll("'", "''")}'`);
        items.push(it.name);
        continue;
      }
      if (!existsSync(src)) continue;
      const st = lstatSync(src);
      if ((it.kind === 'dir' && !st.isDirectory()) || (it.kind === 'file' && !st.isFile())) {
        skipped.push(it.name);
        continue;
      }
      mirror(src, join(stage, it.name), it.name, skipped, it.kind === 'dir' ? secretsExcluded : null, seen);
      items.push(it.name);
    }
    const manifest: Manifest = {
      format: FORMAT, format_version: FORMAT_VERSION, created_at: createdAt, schema_version: schemaOf(db), code_version: appVersion(),
      with_secrets: !!opts.withSecrets, reason: opts.reason ?? null, items, skipped, ...(secretsExcluded ? { secrets_excluded: secretsExcluded } : {}),
    };
    writeFileSync(join(stage, BACKUP_MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    // 처음부터 0600으로 연 파일에 tar의 표준 출력을 받는다(권한이 넓은 순간이 없게).
    const fd = openSync(part, 'wx', 0o600);
    madePart = true;
    try {
      tar(['-czf', '-', BACKUP_MANIFEST, ...items], { cwd: stage, stdout: fd });
    } finally {
      closeSync(fd);
    }
    chmodSync(part, 0o600);
    renameSync(part, target);
    madePart = false;
    const info: BackupInfo = { path: target, name: basename(target), size: statSync(target).size, ...pick(manifest) };
    emit(db, {
      type: 'backup.created', actor,
      message: `백업 만듦: ${info.name}${info.with_secrets ? ' (비밀값 포함)' : ''}${info.reason ? ` — ${info.reason}` : ''}`,
      data: { file: info.name, out: opts.out ? target : null, with_secrets: info.with_secrets, reason: info.reason, size: info.size, schema_version: info.schema_version, items, skipped },
    });
    // 방금 만든 것과 opts.keep(복원 중인 원본)은 시각이 같아 정렬이 어떻게 되든 지우지 않는다.
    if (!opts.out) pruneBackups(db, { actor, keep: [target, ...(opts.keep ? [opts.keep] : [])] });
    return info;
  } catch (e) {
    if (madePart) rmSync(part, { force: true });
    failed(e);
    throw e;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

function pick(m: Manifest): Omit<BackupInfo, 'path' | 'name' | 'size'> {
  return { created_at: m.created_at, schema_version: m.schema_version, code_version: m.code_version, with_secrets: m.with_secrets, reason: m.reason, items: m.items };
}

function validManifest(m: unknown): m is Manifest {
  const o = m as Manifest;
  return !!o && typeof o === 'object' && o.format === FORMAT && Number.isInteger(o.format_version) && typeof o.created_at === 'number'
    && Number.isInteger(o.schema_version) && Array.isArray(o.items) && typeof o.with_secrets === 'boolean';
}

function readManifest(file: string): Manifest | null {
  try {
    const m = parseJson<unknown>(tar(['-xzOf', file, BACKUP_MANIFEST]), null);
    return validManifest(m) ? m : null;
  } catch {
    return null;
  }
}

/** 백업 파일 하나의 설명(복원 전 미리 보기용 — 바꾸지 않는다). 파일이 없거나 설명 파일을 읽지 못하면 null. */
export function readBackupInfo(file: string): BackupInfo | null {
  const path = resolve(file);
  if (!existsSync(path) || !statSync(path).isFile()) return null;
  const m = readManifest(path);
  return m ? { path, name: basename(path), size: statSync(path).size, ...pick(m) } : null;
}

/** 기본 위치의 백업 목록, 새것부터. 설명 파일을 읽지 못하는 파일은 넣지 않는다. */
export function listBackups(db: Db): BackupInfo[] {
  const dir = backupDir(db.home);
  if (!existsSync(dir)) return [];
  const out: BackupInfo[] = [];
  for (const name of readdirSync(dir)) {
    if (!NAME_RE.test(name)) continue;
    const path = join(dir, name);
    const m = readManifest(path);
    if (!m) continue;
    out.push({ path, name, size: statSync(path).size, ...pick(m) });
  }
  return out.sort((a, b) => b.created_at - a.created_at || (a.name < b.name ? 1 : -1));
}

/** 보관 한도를 넘는 기본 위치의 백업을 오래된 것부터 지운다. 지운 파일 이름을 돌려준다. */
export function pruneBackups(db: Db, opts: { actor?: string; keep?: string[] } = {}): string[] {
  const limit = getSettings(db).backup_keep;
  const keep = new Set((opts.keep ?? []).map((p) => resolve(p)));
  const victims = listBackups(db).slice(limit).filter((b) => !keep.has(b.path));
  for (const b of victims) rmSync(b.path, { force: true });
  if (victims.length) {
    emit(db, { type: 'backup.pruned', actor: opts.actor ?? 'user:cli', message: `보관 한도(${limit}개)를 넘은 백업 ${victims.length}개를 지움`, data: { files: victims.map((b) => b.name), keep: limit } });
  }
  return victims.map((b) => b.name);
}

export interface RestoreOptions {
  /** 확인. 없으면 덮어쓰지 않는다(묻는 것은 CLI의 몫). */
  yes?: boolean;
  actor?: string;
  /** 복원 전 백업의 만든 시각(밀리초) — 시험이 보관 순서를 정할 때만 준다. */
  at?: number;
}

export interface RestoreResult {
  /** 복원한 데이터 홈을 새로 연 DB. 넘겨받은 db는 닫혔으니 이것을 쓴다. */
  db: Db;
  /** 덮어쓰기 전에 남긴 지금 상태의 백업. */
  before: BackupInfo;
  /** 바꾼 항목. */
  restored: string[];
  /** 비밀값 없는 복원에서 복원본 대신 지금 것을 둔 자격 파일(데이터 홈 기준 경로). */
  kept_secrets: string[];
  schema_from: number;
  schema_to: number;
}

/** 이름 목록 검사: 절대 경로 · .. · 모르는 맨 위 항목을 거절한다. */
function checkNames(names: string[], allowed: Set<string>): void {
  for (const raw of names) {
    const n = raw.replace(/^(\.\/)+/, '');
    if (n === '' || n === '.') continue;
    if (isAbsolute(n) || /^[A-Za-z]:/.test(n)) throw unsafe(`절대 경로 항목: ${raw}`);
    const parts = n.split(/[\\/]/).filter(Boolean);
    if (parts.includes('..')) throw unsafe(`데이터 홈 밖을 가리키는 항목: ${raw}`);
    if (!allowed.has(parts[0]!)) throw unsafe(`백업에 들어갈 수 없는 항목: ${raw}`);
  }
}

/** 푼 폴더 검사: 일반 파일 · 폴더만, 하드 링크 없음. */
function checkTree(p: string, rel: string): void {
  const st = lstatSync(p);
  if (st.isSymbolicLink()) throw unsafe(`심볼릭 링크 항목: ${rel}`);
  if (st.isDirectory()) {
    for (const n of readdirSync(p)) checkTree(join(p, n), rel ? `${rel}/${n}` : n);
    return;
  }
  if (!st.isFile()) throw unsafe(`일반 파일이 아닌 항목: ${rel}`);
  if (st.nlink > 1) throw unsafe(`하드 링크 항목: ${rel}`);
}

/**
 * 지금 데이터 홈의 폴더 항목 안 자격 파일을 푼 쪽으로 복사한다(비밀값 없는 복원이 지우지 않게). 옮긴 rel 경로를 kept에 넣는다.
 * 푼 쪽에 같은 경로가 있어도(백업 때는 일반 파일이었다가 지금 자격이 든 파일) 지금 파일을 쓴다 — 복원 전 백업은 자격 파일을 빼므로
 * 복원본이 덮어쓰면 그 파일은 어디에도 남지 않는다. 같은 경로가 폴더면 복사가 실패해 복원 전체를 거절한다.
 */
function carrySecrets(cur: string, staged: string, rel: string, kept: string[]): void {
  if (!existsSync(cur)) return;
  const st = lstatSync(cur);
  if (st.isDirectory()) {
    for (const n of readdirSync(cur)) carrySecrets(join(cur, n), join(staged, n), `${rel}/${n}`, kept);
    return;
  }
  if (!st.isFile() || !isSecretFile(cur, rel)) return;
  const parent = dirname(staged);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  if (existsSync(staged)) rmSync(staged); // 폴더면 여기서 실패 → 거절.
  copyFileSync(cur, staged);
  chmodSync(staged, st.mode & 0o777);
  kept.push(rel);
}

/** 푼 백업 안의 비밀 항목(rel 경로) — 비밀 맨 위 항목(접근 토큰 · workspace · uploads)과 폴더 항목 안의 자격 파일. 만들 때 빼는 기준과 같다. */
function findSecrets(stage: string): string[] {
  const out: string[] = [];
  const walk = (p: string, rel: string): void => {
    const st = lstatSync(p);
    if (st.isDirectory()) {
      for (const n of readdirSync(p)) walk(join(p, n), `${rel}/${n}`);
    } else if (st.isFile() && isSecretFile(p, rel)) out.push(rel);
  };
  for (const it of BACKUP_ITEMS) {
    const p = join(stage, it.name);
    if (!existsSync(p)) continue;
    if (it.secret) out.push(it.name);
    else if (it.kind === 'dir') walk(p, it.name);
  }
  return out;
}

/** 지금 폴더 안의 일반 파일 · 폴더가 아닌 것(심볼릭 링크 · 특수 파일)의 rel 경로를 모은다. 링크는 따라가지 않는다. */
function findOdd(p: string, rel: string, out: string[]): void {
  const st = lstatSync(p);
  if (st.isDirectory()) {
    for (const n of readdirSync(p)) findOdd(join(p, n), `${rel}/${n}`, out);
  } else if (!st.isFile()) out.push(rel);
}

function unsafe(why: string): IrisError {
  return new IrisError('backup_unsafe', `복원하지 않습니다 — 백업 파일이 안전하지 않습니다(${why}).`);
}

function stopHint(db: Db, pid: number | null): string {
  return `서버(엔진)가 돌고 있어 복원하지 않습니다${pid ? `(pid ${pid})` : ''}. 먼저 끄세요 — 상주 실행이면 \`iris service uninstall\`(복원 뒤 \`iris service install\`로 다시 켬), 직접 띄운 \`iris serve\`면 그 프로세스를 끄세요. 데이터 홈: ${db.home}`;
}

/**
 * 백업 파일로 데이터 홈을 되돌린다. 넘겨받은 db는 닫히고, 결과의 db(새로 연 것)를 써야 한다.
 * 거절(엔진이 돎 · yes 없음 · 안전하지 않은 파일 · 구조 버전이 더 새로움)이면 아무것도 바꾸지 않는다.
 */
export function restoreBackup(db: Db, file: string, opts: RestoreOptions = {}): RestoreResult {
  const actor = opts.actor ?? 'user:cli';
  const home = db.home;
  const src = resolve(file);
  // 비밀값 포함 여부는 설명 파일을 읽은 뒤에야 안다 — 그 전의 거절은 null.
  let withSecrets: boolean | null = null;
  const refuse = (e: IrisError): never => {
    emit(db, { type: 'backup.restore_refused', actor, message: `복원 거절: ${basename(src)} — ${e.code}`, data: { file: basename(src), with_secrets: withSecrets, code: e.code } });
    throw e;
  };
  if (!existsSync(src) || !statSync(src).isFile()) refuse(new IrisError('not_found', `백업 파일이 없습니다: ${src}`, 404));
  const eng = engineStatus(db);
  if (eng.running) refuse(new IrisError('engine_running', stopHint(db, eng.pid), 409));
  if (!opts.yes) refuse(new IrisError('confirm_required', `복원하면 지금 데이터 홈(${home})의 DB · 스킬(비밀값이 든 백업이면 작업 폴더 · 첨부 · 접근 토큰도)을 백업 시점으로 덮어씁니다(덮어쓰기 전에 지금 상태를 먼저 백업합니다). 확인(--yes)이 필요합니다.`));

  const allowed = new Set([BACKUP_MANIFEST, ...BACKUP_ITEMS.map((i) => i.name)]);
  let names: string[];
  try {
    names = tar(['-tzf', src]).split('\n').filter(Boolean);
  } catch {
    return refuse(new IrisError('backup_invalid', `백업 파일을 읽지 못했습니다(tar.gz가 아니거나 깨졌습니다): ${src}`));
  }
  try {
    checkNames(names, allowed);
  } catch (e) {
    return refuse(e as IrisError);
  }

  const stage = mkdtempSync(join(home, '.restore-'));
  try {
    try {
      tar(['-xzf', src, '-C', stage]);
    } catch {
      return refuse(new IrisError('backup_invalid', `백업 파일을 풀지 못했습니다: ${src}`));
    }
    try {
      checkTree(stage, '');
    } catch (e) {
      return refuse(e as IrisError);
    }
    const mpath = join(stage, BACKUP_MANIFEST);
    const manifest = existsSync(mpath) ? parseJson<unknown>(readFileSync(mpath, 'utf8'), null) : null;
    if (!validManifest(manifest)) return refuse(new IrisError('backup_invalid', `Iris 백업 파일이 아닙니다(설명 파일 ${BACKUP_MANIFEST}이 없거나 올바르지 않습니다): ${src}`));
    withSecrets = manifest.with_secrets;
    if (manifest.format_version > FORMAT_VERSION) return refuse(new IrisError('backup_too_new', `더 새로운 형식(${manifest.format_version})의 백업이라 이 코드로는 복원하지 않습니다. 코드를 먼저 올리세요.`));
    // 설명 파일이 "비밀값 없음"이면 실제로도 비밀 항목이 없어야 한다. 있으면 복원 전 백업(비밀값 없이 만든다)이 담지 못한 지금 비밀값을
    // 복원본이 덮어쓰게 되므로, 아무것도 바꾸기 전에 거절한다.
    if (!manifest.with_secrets) {
      const found = findSecrets(stage);
      if (found.length) {
        return refuse(new IrisError('backup_invalid', `설명 파일은 비밀값이 없다고 하지만 백업에 비밀 항목이 들어 있어 복원하지 않습니다: ${found.slice(0, 10).join(', ')}${found.length > 10 ? ` 외 ${found.length - 10}개` : ''}. Iris가 만든 백업이 아니거나 바뀐 파일입니다.`));
      }
    }

    const stagedDb = join(stage, 'iris.db');
    if (!existsSync(stagedDb)) return refuse(new IrisError('backup_invalid', '백업에 DB(iris.db)가 없습니다.'));
    let backupSchema: number;
    try {
      const raw = new DatabaseSync(stagedDb, { readOnly: true });
      try {
        backupSchema = (raw.prepare('SELECT max(v) AS v FROM schema_version').get() as { v: number | null } | undefined)?.v ?? 0;
      } finally {
        raw.close();
      }
    } catch {
      return refuse(new IrisError('backup_invalid', '백업 안의 DB를 열지 못했습니다.'));
    }
    const current = schemaOf(db);
    const top = Math.max(backupSchema, manifest.schema_version);
    if (top > current) return refuse(new IrisError('backup_too_new', `백업의 DB 구조 버전(${top})이 지금 코드(${current})보다 새로워 복원하지 않습니다. 코드를 먼저 올리세요.`));

    const present = BACKUP_ITEMS.filter((i) => existsSync(join(stage, i.name)));
    // 덮어쓸 지금 폴더에 심볼릭 링크 · 특수 파일이 있으면 복원 전 백업이 담지 못한 채 지워지므로 거절한다.
    const odd: string[] = [];
    for (const it of present) if (it.kind === 'dir' && existsSync(join(home, it.name))) findOdd(join(home, it.name), it.name, odd);
    if (odd.length) {
      return refuse(new IrisError('restore_conflict', `덮어쓸 폴더에 백업에 담을 수 없는 항목(심볼릭 링크 · 특수 파일)이 있어 복원하지 않습니다: ${odd.slice(0, 10).join(', ')}${odd.length > 10 ? ` 외 ${odd.length - 10}개` : ''}. 데이터 홈 밖으로 옮기거나 지운 뒤 다시 복원하세요.`));
    }
    // 비밀값 없는 백업: 폴더 항목 안의 지금 자격 파일을 푼 쪽으로 옮겨 둔다(덮어쓰기 전에 — 못 옮기면 아무것도 바꾸지 않고 거절).
    const keptSecrets: string[] = [];
    if (!manifest.with_secrets) {
      try {
        for (const it of present) if (it.kind === 'dir') carrySecrets(join(home, it.name), join(stage, it.name), it.name, keptSecrets);
      } catch (e) {
        return refuse(new IrisError('restore_conflict', `지금 자격 파일을 복원본으로 옮기지 못해 복원하지 않습니다(${(e as Error).message.slice(0, 200)}). 비밀값을 넣은 백업으로 복원하거나 그 파일을 먼저 옮기세요.`));
      }
    }
    // 비밀값이 든 백업이면 복원이 지금 비밀값을 덮어쓰므로 복원 전 백업에도 비밀값을 넣는다.
    const before = createBackup(db, { actor, reason: 'before-restore', keep: src, at: opts.at, withSecrets: manifest.with_secrets });

    // 복원 전 백업을 만든 사건은 곧 교체될 지금 DB에만 있다 — 복원된 DB에 옮겨 쓰려고 미리 읽어 둔다.
    const beforeEvent = db.get<{ actor: string; message: string; data: string }>(
      "SELECT actor, message, data FROM events WHERE type = 'backup.created' AND json_extract(data, '$.file') = ? ORDER BY id DESC LIMIT 1", before.name,
    );
    db.close();
    try {
      for (const it of present) {
        const dst = join(home, it.name);
        if (it.kind === 'db') {
          for (const f of [dst, `${dst}-wal`, `${dst}-shm`]) rmSync(f, { force: true });
        } else rmSync(dst, { recursive: true, force: true });
        renameSync(join(stage, it.name), dst);
        // 비밀값 파일(접근 토큰)은 본인만 읽게. 폴더(workspace · uploads)는 소유자가 열 수 있게 0700, 안의 파일 권한은 백업에 담긴 그대로.
        if (it.secret) chmodSync(dst, it.kind === 'dir' ? 0o700 : 0o600);
      }
    } catch (e) {
      throw new IrisError('restore_failed', `복원 도중 실패했습니다: ${(e as Error).message.slice(0, 300)}. 복원 전 상태는 ${before.path}에 있습니다 — 그 파일로 다시 복원하세요.`, 500);
    }
    const next = openDb(home);
    const restored = present.map((i) => i.name);
    if (beforeEvent) {
      emit(next, { type: 'backup.created', actor: beforeEvent.actor, message: beforeEvent.message, data: { ...parseJson<Record<string, unknown>>(beforeEvent.data, {}), copied_from_replaced_db: true } });
    }
    emit(next, {
      type: 'backup.restored', actor,
      message: `백업에서 복원: ${basename(src)}${manifest.with_secrets ? ' (비밀값 포함)' : ''} — 복원 전 상태는 ${before.name}`,
      data: { file: basename(src), with_secrets: manifest.with_secrets, before_restore: before.name, restored, kept_secrets: keptSecrets, schema_from: top, schema_to: schemaOf(next), backup_created_at: manifest.created_at },
    });
    return { db: next, before, restored, kept_secrets: keptSecrets, schema_from: top, schema_to: schemaOf(next) };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
