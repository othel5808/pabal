// 운영 명령(운영 명령 3/4 CLI): iris backup [create] · backup list · restore · update. 동작은 코어(src/core/backup.ts · update.ts)가 하고,
// 여기서는 보여 주기 · 확인 받기 · 이름표만 한다.
// - 처리자 이름표는 noteActor(main.ts) — 에이전트 CLI 안이면 에이전트 이름표가 붙는다.
//   백업 만들기 · 목록 · 업데이트 미리 보기는 누구나, 복원 · 업데이트 반영은 사용자만(사람이 부르는 명령 — 에이전트 이름표면 거절).
// - 확인: 터미널이면 묻고, 아니면 --yes가 없을 때 거절한다.
import { createInterface } from 'node:readline';
import type { Db } from '../core/db.ts';
import { IrisError, fmtTime } from '../core/util.ts';
import { fmtBytes } from '../core/attachments.ts';
import { backupDir, createBackup, listBackups, readBackupInfo, restoreBackup, type BackupInfo, type CreateBackupOptions } from '../core/backup.ts';
import { applyUpdate, checkUpdate, type Busy, type UpdateCheck, type UpdateResult, type UpdateStep, type UpdateSteps, defaultSteps } from '../core/update.ts';
import { engineStatus, getSettings } from '../core/settings.ts';
import type { Cli } from './extra.ts';
import { ACTOR, noteActor } from './main.ts';

const flag = (x: Cli, k: string): string | undefined => (typeof x.a.flags[k] === 'string' ? (x.a.flags[k] as string) : undefined);
const interactive = (): boolean => Boolean(process.stdin.isTTY && process.stdout.isTTY);

/** 터미널에서 한 줄을 읽어 y면 true. 빈 답 · 그 밖의 답 · 입력이 닫힘은 아니오. 물음은 오류 출력으로(--json의 표준 출력을 더럽히지 않게). */
async function ask(q: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const line = await new Promise<string>((res) => {
      rl.question(`${q} [y/N] `, (l) => res(l));
      rl.once('close', () => res(''));
    });
    return /^\s*(y|yes|예|네)\s*$/i.test(line);
  } finally {
    rl.close();
  }
}

/** 시험용: 터미널인지 · 묻기를 바꿔 끼운다. CLI 실행에는 이 길이 없다. */
export interface ConfirmInject {
  interactive?: () => boolean;
  ask?: (q: string) => Promise<boolean>;
}

/** 묻기 전에 보일 설명. --json이면 표준 출력(JSON)을 더럽히지 않게 오류 출력으로 보낸다. */
function showBeforeAsk(x: Cli, fn: () => void): void {
  if (!x.a.flags.json) return fn();
  const orig = console.log;
  console.log = console.error;
  try {
    fn();
  } finally {
    console.log = orig;
  }
}

/** 사람이 부르는 명령: 에이전트 이름표면 거절. what에는 조사까지(예: '복원은'). */
function userOnly(actor: string, what: string): void {
  if (actor !== ACTOR) throw new IrisError('forbidden', `${what} 사용자만 합니다(처리자: ${actor}) — 사람이 부르는 명령입니다. 사용자에게 부탁하세요.`, 403);
}

const REASON_KO: Record<string, string> = { manual: '직접', 'before-restore': '복원 전', 'before-update': '업데이트 전' };
const reasonText = (r: string | null) => (r ? REASON_KO[r] ?? r : '-');

// ───────────────────────── iris backup ─────────────────────────

/** iris backup [create] [--out <파일>] [--with-secrets] | backup list. */
export function backupCmd(db: Db, x: Cli): void {
  const sub = x.a._[1];
  if (!sub || sub === 'create') {
    const actor = noteActor(x.a);
    const out = flag(x, 'out');
    const withSecrets = x.a.flags['with-secrets'] === true;
    const opts: CreateBackupOptions = { actor, reason: 'manual', withSecrets, ...(out ? { out } : {}) };
    const b = createBackup(db, opts);
    return x.out(b, () => {
      console.log(`${x.c('32', '백업을 만들었습니다')}: ${b.path}`);
      console.log(`크기 ${fmtBytes(b.size)} · DB 구조 버전 ${b.schema_version} · 든 것 ${b.items.join(', ')} · ${b.with_secrets ? x.c('33', '비밀값 포함') : '비밀값 없음(접근 토큰 · 작업 폴더 · 첨부 · 스킬 안 자격 파일은 뺌 — 넣으려면 --with-secrets)'}`);
      if (b.with_secrets) console.log(x.c('33', '주의: 이 파일에는 비밀값이 들어 있습니다 — 옮기거나 나눌 때 조심하세요.'));
      if (!out) console.log(x.dim(`보관 한도 ${getSettings(db).backup_keep}개(넘으면 오래된 것부터 지움) · 목록: iris backup list`));
    });
  }
  if (sub === 'list') {
    const items = listBackups(db);
    const keep = getSettings(db).backup_keep;
    return x.out({ dir: backupDir(db.home), keep, items }, () => {
      console.log(`${backupDir(db.home)} — 보관 한도 ${keep}개(넘으면 오래된 것부터 지움 · 바꾸기: iris settings --backup-keep N)`);
      x.table(['시각', '크기', '구조 버전', '비밀값', '까닭', '파일'], items.map((b) => [fmtTime(b.created_at), fmtBytes(b.size), String(b.schema_version), b.with_secrets ? x.c('33', '포함') : '없음', reasonText(b.reason), b.name]));
      console.log(x.dim('복원: iris restore <파일> (서버를 끈 뒤) · --out으로 만든 파일은 이 목록 · 보관 한도에 들지 않는다'));
    });
  }
  throw new IrisError('bad_args', `iris backup [create] [--out <파일>] [--with-secrets] | backup list — 모르는 하위 명령: ${sub}`);
}

// ───────────────────────── iris restore ─────────────────────────

function restorePreview(x: Cli, db: Db, b: BackupInfo): void {
  const over = b.items.map((i) => (i === 'iris.db' ? 'iris.db(작업 · 대화 · 설정 · 교훈 · 사건)' : i === 'access-token' ? 'access-token(웹 접근 토큰)' : `${i}/`));
  console.log(x.bold('복원하면 지금 데이터 홈을 이 백업으로 덮어씁니다:'));
  console.log(`  백업: ${b.path}`);
  console.log(`  만든 때 ${fmtTime(b.created_at)} · DB 구조 버전 ${b.schema_version} · ${b.with_secrets ? '비밀값 포함' : '비밀값 없음'} · 까닭 ${reasonText(b.reason)}`);
  console.log(`  덮어쓰는 것(${db.home}): ${over.join(', ')}`);
  console.log(x.dim(`  백업에 없는 항목은 그대로 둡니다${b.with_secrets ? '' : '(비밀값 없는 백업이면 지금 접근 토큰 · 작업 폴더 · 첨부 · 스킬 안 자격 파일도 그대로)'}. 덮어쓰기 전에 지금 상태를 먼저 백업합니다.`));
}

/** iris restore <파일> [--yes]. */
export async function restoreCmd(db: Db, x: Cli, inject: ConfirmInject = {}): Promise<void> {
  const isTty = inject.interactive ?? interactive;
  const confirm = inject.ask ?? ask;
  const actor = noteActor(x.a);
  userOnly(actor, '복원은');
  const file = x.a._[1];
  if (!file) throw new IrisError('bad_args', '백업 파일을 주세요: iris restore <파일> [--yes] (목록: iris backup list)');
  let yes = x.a.flags.yes === true;
  // 서버가 돌면 묻지 않고 코어가 거절하게 둔다(끄는 법 안내를 그대로). 미리 보기는 설명 파일을 읽을 수 있을 때만 — 못 읽으면 코어가 까닭을 알린다.
  const info = engineStatus(db).running ? null : readBackupInfo(file);
  const willAsk = Boolean(info) && !yes && isTty();
  // 덮어쓸 것은 늘 보인다. --json이면 물을 때만(오류 출력으로) — 묻지 않는 --json 실행의 출력은 JSON 하나다.
  if (info && (!x.a.flags.json || willAsk)) showBeforeAsk(x, () => restorePreview(x, db, info));
  if (willAsk) {
    if (!(await confirm('복원할까요?'))) {
      process.exitCode = 1;
      return x.out({ restored: false }, () => console.log('복원하지 않았습니다.'));
    }
    yes = true;
  }
  const r = restoreBackup(db, file, { yes, actor });
  try {
    const value = { before: r.before, restored: r.restored, kept_secrets: r.kept_secrets, schema_from: r.schema_from, schema_to: r.schema_to };
    x.out(value, () => {
      console.log(`${x.c('32', '복원했습니다')}: ${r.restored.join(', ')} (DB 구조 버전 ${r.schema_from} → 지금 코드 ${r.schema_to})`);
      console.log(`복원 전 상태: ${r.before.path}  ${x.dim('— 되돌리려면 iris restore 로 이 파일을')}`);
      if (r.kept_secrets.length) console.log(x.dim(`지금 자격 파일 ${r.kept_secrets.length}개는 그대로 두었습니다(비밀값 없는 백업).`));
      console.log(x.dim('상주 실행을 끄고 복원했으면 다시 켜세요: iris service install'));
    });
  } finally {
    r.db.close();
  }
}

// ───────────────────────── iris update ─────────────────────────

function checkLines(x: Cli, k: UpdateCheck): void {
  console.log(`${x.bold('반영할 것')}: ${k.from} (${k.from_commit.slice(0, 7)}) → 저장소 ${k.repo} (${k.branch ?? '브랜치 없음'} @ ${k.head.slice(0, 7)})`);
  console.log(`커밋 ${k.ahead}개 앞섬 · 빨리감기 ${k.fast_forward ? '됨' : x.c('31', '안 됨')}`);
  for (const cm of k.commits) console.log(`  ${cm.sha.slice(0, 7)} ${x.clip(cm.subject, 80)}`);
  if (k.ahead > k.commits.length) console.log(x.dim(`  … 외 ${k.ahead - k.commits.length}개`));
  const s = k.schema;
  console.log(`DB 구조 버전: 지금 ${s.current} → 새 코드 ${s.from ?? '읽지 못함'}${s.from !== null && s.from > s.current ? ' (서버가 다시 뜰 때 마이그레이션)' : ''}`);
  if (k.packages_changed.length) console.log(x.c('33', `패키지 목록이 바뀜: ${k.packages_changed.join(', ')} — iris update는 설치하지 않습니다(반영 뒤 직접 설치)`));
  console.log(`작업 폴더: ${k.clean ? '깨끗함' : x.c('31', '커밋하지 않은 변경 있음')}`);
  const b = k.busy;
  console.log(`도는 실행: ${b.any ? x.c('31', [b.engine_active.length ? `엔진 ${b.engine_active.join(', ')}` : '', b.running_tasks.length ? `작업 ${b.running_tasks.join(', ')}` : '', b.running_turns.length ? `대화 차례 ${b.running_turns.length}개` : ''].filter(Boolean).join(' · ')) : '없음'}`);
  console.log(`서버 재시작: ${k.restart.ok ? '할 수 있음(상주 실행)' : x.c('31', `할 수 없음 — ${k.restart.reason ?? '까닭 모름'}`)}`);
}

function problemLines(x: Cli, k: UpdateCheck, head: string): void {
  console.log(x.c('31', head));
  for (const p of k.problems) console.log(`  - ${p.message}`);
}

const STEP_KO: Record<UpdateStep, string> = { merge: '병합', build: '웹 빌드', restart: '서버 재시작', doctor: '진단' };

export interface UpdateInject extends ConfirmInject {
  /** 시험용: 바꿔 끼울 걸음 · 도는 실행 찾기. CLI 실행에는 이 길이 없다. */
  steps?: Partial<UpdateSteps>;
  busy?: (db: Db) => Busy;
}

/** iris update --from <브랜치> --check | --apply [--yes] [--repo <폴더>]. */
export async function updateCmd(db: Db, x: Cli, inject: UpdateInject = {}): Promise<void> {
  const actor = noteActor(x.a);
  const from = flag(x, 'from');
  const check = x.a.flags.check === true;
  const apply = x.a.flags.apply === true;
  if (check === apply) throw new IrisError('bad_args', 'iris update --from <브랜치> --check | --apply [--yes] — --check(미리 보기)와 --apply(반영) 가운데 하나를 주세요.');
  if (!from) throw new IrisError('bad_args', '반영할 브랜치를 주세요: iris update --from <브랜치> --check | --apply (이 컴퓨터의 브랜치만 — 원격에서 받아 오지 않습니다)');
  const repo = flag(x, 'repo');
  const base = { from, db, actor, ...(repo ? { repo } : {}), ...(inject.busy ? { busy: inject.busy } : {}) };

  if (check) {
    const k = checkUpdate({ ...base, steps: inject.steps });
    return x.out(k, () => {
      checkLines(x, k);
      if (k.can_apply) console.log(x.c('32', `반영할 수 있습니다: iris update --from ${from} --apply`));
      else problemLines(x, k, '지금은 반영할 수 없습니다:');
    });
  }

  userOnly(actor, '업데이트 반영(iris update --apply)은');
  const k = checkUpdate({ ...base, steps: inject.steps });
  let yes = x.a.flags.yes === true;
  // 거절 조건이 있으면 묻지 않는다 — 코어가 거절을 사건으로 남기고 아무것도 바꾸지 않는다.
  const willAsk = k.can_apply && !yes && (inject.interactive ?? interactive)();
  if (!x.a.flags.json || willAsk) showBeforeAsk(x, () => checkLines(x, k));
  if (k.can_apply) {
    if (willAsk) {
      if (!(await (inject.ask ?? ask)(`백업 → 병합 → 웹 빌드 → 서버 재시작 → 진단을 차례로 합니다(재시작하면 서버가 잠깐 끊깁니다). 할까요?`))) {
        process.exitCode = 1;
        return x.out({ applied: false }, () => console.log('반영하지 않았습니다.'));
      }
      yes = true;
    }
    if (!yes) throw new IrisError('needs_confirm', `반영하려면 확인이 필요합니다 — 터미널이 아니면 --yes를 붙이세요: iris update --from ${from} --apply --yes`, 409);
  }

  // 걸음마다 한 줄. 되돌리는 중의 빌드 · 재시작(두 번째 부름)은 따로 적는다.
  const say = (s: string) => {
    if (!x.a.flags.json) console.log(s);
  };
  const steps: UpdateSteps = { ...defaultSteps(), ...inject.steps };
  let built = 0;
  let restarted = 0;
  const wrapped: UpdateSteps = {
    canRestart: steps.canRestart,
    build: async (c) => {
      if (built++ === 0) say(`2/5 병합 완료 (${k.head.slice(0, 7)} → ${c.head.slice(0, 7)})\n3/5 웹 빌드 …`);
      else say(`   되돌린 코드로 다시 빌드 …`);
      await steps.build(c);
    },
    restart: async (c) => {
      if (restarted++ === 0) say('4/5 서버 재시작 …');
      else say('   되돌린 코드로 다시 재시작 …');
      await steps.restart(c);
    },
    doctor: async (c) => {
      say('5/5 진단(iris doctor) …');
      await steps.doctor(c);
    },
  };
  const backup = (d: Db, o: CreateBackupOptions): BackupInfo => {
    say('1/5 백업 …');
    const b = createBackup(d, o);
    say(`    ${b.path}`);
    return b;
  };
  const r: UpdateResult = await applyUpdate({ ...base, steps: wrapped, backup });
  if (!r.ok) process.exitCode = 1;
  x.out(r, () => {
    if (r.ok) {
      console.log(x.c('32', `업데이트 완료: ${r.before!.slice(0, 7)} → ${r.after!.slice(0, 7)}`));
      console.log(`업데이트 전 백업: ${r.backup!.path}`);
      if (r.hint) console.log(x.c('33', r.hint));
      return;
    }
    if (r.refused && !r.backup) {
      if (r.error) console.log(x.c('31', r.error));
      else problemLines(x, r.check, '반영하지 않았습니다(아무것도 바꾸지 않음):');
      return;
    }
    const step = r.failed_step ? STEP_KO[r.failed_step] : '알 수 없는 걸음';
    console.log(x.c('31', `업데이트 실패 — ${step}에서 실패했습니다: ${r.error ?? ''}`));
    console.log(r.rolled_back ? `코드: 병합 전 커밋(${r.before!.slice(0, 7)})으로 되돌렸습니다.` : `코드: 되돌리지 않았습니다(병합 전 커밋 ${r.before?.slice(0, 7) ?? '-'}).`);
    if (r.backup) console.log(`업데이트 전 백업: ${r.backup.path}`);
    if (r.rollback_errors.length) console.log(x.c('31', `되돌리는 중 실패: ${r.rollback_errors.join(' / ')}`));
    console.log(`다음에 할 일: ${r.hint ?? '까닭을 고친 뒤 iris update --check로 다시 보세요.'}`);
  });
}
