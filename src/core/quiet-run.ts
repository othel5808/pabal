// 오래 조용한 실행 경고(작업 t_nydbqa1e를 나눈 1/3 — t_awsgpqdq): 큐 실행(작업 · 검증 · 검토)이 마지막 활동 뒤 오래 조용하면
// 확인함에 에이전트 몫 항목(run_quiet)을 열고, 다시 움직이거나 실행이 끝나면 저절로 닫는다. 사건 run.quiet · run.active · run.quiet_ended.
// 작업 상태는 바꾸지 않고(running 그대로), 스스로 실행을 죽이거나 다시 시도하지 않는다. 단계 제한 시간은 그대로다.
//
// 무엇을 "마지막 활동"으로 보나
// - 작업 · 검토 실행: runs.activity_at(없으면 runs.started_at). 엔진이 실행기의 진행(한 줄 요약 · 도구 호출 · 모델 응답)을 1초에 한 번으로 모아 적는다.
// - 검증 명령: runs에 적히지 않으므로 엔진이 돌고 있는 명령을 메모리에 들고(표식 RUN_MARK가 실행 id 대신), 명령이 마지막으로 출력을 낸 시각을 쓴다(없으면 시작 시각).
//   같은 명령을 다시 돌리면 새 표식이라 새 실행이다. 서버를 다시 켜면 검증 명령도 끊기므로 메모리 표가 사라져도 된다(열린 항목은 "실행 끝남"으로 닫힌다).
// - 프로세스가 살아 있는지 · CPU를 쓰는지는 보지 않는다(프로세스 목록 · 자손 읽기를 새로 들이지 않는다).
// 헛경고 줄이기: 출력이 한 줄이라도 나오면 풀리고, 단계 제한 시간이 문턱보다 짧거나 같으면 제한 시간이 먼저 끊으므로 열지 않는다.
// 시각은 늘 넣어 주는 값이다(시험이 시계에 기대지 않게).
import type { Db, Row } from './db.ts';
import { getSettings } from './settings.ts';
import { addInbox, type InboxOption } from './tasks.ts';
import { emit } from './events.ts';
import { askBody } from '../engine/ask-body.ts';

/** 확인함 종류. 몫은 src/core/inbox-owner.ts의 표(에이전트 몫). */
export const QUIET_KIND = 'run_quiet';
/** 문턱(분)의 기본값 — 원래 요청(t_nydbqa1e)이 정한 값. 0이면 끔. */
export const DEFAULT_QUIET_RUN_MIN = 20;
/** 같은 실행이 또 조용해졌을 때 다시 열기까지의 최소 간격(분). 지시서를 쓴 쪽 · 작업자가 정한 값(사용자 결정 아님) — 오래 선 결정 알림의 "한 시간에 한 번까지"와 맞춤. */
export const DEFAULT_QUIET_RUN_REPEAT_MIN = 60;

export type QuietStage = 'work' | 'verify' | 'review';
const STAGE_KO: Record<QuietStage, string> = { work: '작업', verify: '검증', review: '검토' };

/**
 * 선택지 셋. 고른 결과의 처리는 src/core/tasks.ts resolveInbox(2/3 — t_4ysb5gmx), 다음 단계 표시는 src/core/inbox-view.ts.
 * 실행이 이미 끝났거나 바뀐 뒤에 고르면(quietRunGone) 어느 것도 실행 · 작업을 건드리지 않고 항목만 닫는다.
 */
export const QUIET_OPTIONS: InboxOption[] = [
  { id: 'wait', label: '계속 기다림', effect: '이 항목만 닫고 실행은 그대로 둡니다. 같은 실행이 또 조용해지면 되풀이 간격 뒤에 다시 엽니다.' },
  { id: 'restart', label: '이 실행을 멈추고 다시 시도', effect: '지금 실행을 멈추고 같은 단계를 다시 대기열에 올립니다(시도 횟수는 세지 않음). 검증 단계면 작업자 없이 검증만 다시 돌립니다.' },
  { id: 'cancel', label: '작업 취소', effect: '작업을 취소하고 작업 폴더와 브랜치를 지웁니다.' },
];

/**
 * 선택지 결과(2/3 — t_4ysb5gmx): 항목이 가리키는 실행이 아직 "지금 실행"인지. 아니면 까닭 한 줄(그때는 고른 것을 무시하고 항목만 닫는다 — tasks.ts resolveInbox).
 * - 작업이 running이 아니거나 항목의 단계와 다른 단계면 바뀐 것.
 * - 작업 · 검토: 항목의 실행(run_id)이 더는 running이 아니면 끝난 것.
 * - 검증: 표식은 엔진 메모리에만 있어 다른 프로세스(CLI · 웹)가 볼 수 없다. 그래서 엔진이 명령이 끝나는 자리에서(다음 명령을 시작하기 전에)
 *   그 표식의 항목을 닫는다(endQuietRun) — 아직 열려 있는 항목의 표식은 지금 도는 명령이다. 여기서는 덧붙여, 항목의 마지막 활동(since) 뒤에
 *   이 작업의 검증 결과가 적혔으면 끝난 것으로 본다(엔진이 닫기 전에 죽은 경우 등).
 */
export function quietRunGone(db: Db, payload: Row, task: Row): string | null {
  if (task.status !== 'running') return `작업이 실행 중이 아님(지금: ${task.status})`;
  if (task.stage !== payload.stage) return `작업이 다른 단계로 넘어감(지금: ${task.stage})`;
  if (payload.stage === 'verify') {
    const done = db.get("SELECT 1 FROM evidence WHERE task_id = ? AND kind = 'verify' AND created_at > ? LIMIT 1", task.id, Number(payload.since ?? 0));
    return done ? '그 검증 명령은 이미 끝남' : null;
  }
  const run = payload.run_id ? db.get<{ status: string }>('SELECT status FROM runs WHERE id = ?', payload.run_id) : null;
  return run?.status === 'running' ? null : '그 실행은 이미 끝남';
}

/**
 * 이 실행(작업 · 검토의 run id)의 조용함 항목에서 "멈추고 다시 시도"를 골랐는가. 엔진 틱이 그 실행을 멈췄을 때(abort) 버린 실행이
 * 작업 폴더에 남긴 변경을 지울지 가르는 데 쓴다 — 다른 까닭(취소 · 엔진 종료)으로 멈춘 실행은 지금처럼 둔다.
 */
export function restartChosen(db: Db, runId: string): boolean {
  return Boolean(db.get("SELECT 1 FROM inbox WHERE kind = ? AND dedupe_key = ? AND status = 'resolved' AND resolution = 'restart' LIMIT 1", QUIET_KIND, dedupeKey(runId)));
}

/** 감시하는 실행 하나. key는 실행을 가리키는 값 — 작업 · 검토는 run id, 검증은 표식(mark). */
export interface QuietRun {
  key: string;
  stage: QuietStage;
  task_id: string;
  project_id: string | null;
  /** 작업 · 검토 실행의 id(검증이면 null). */
  run_id: string | null;
  /** 검증 명령의 표식(RUN_MARK, 작업 · 검토면 null). */
  mark: string | null;
  /** 검증 명령(작업 · 검토면 null). */
  command: string | null;
  started_at: number;
  /** 마지막 활동 시각(activity_at ?? started_at, 검증이면 마지막 출력 ?? 시작). */
  last_activity: number;
  stage_timeout_min: number;
}

export type QuietVerdict = { act: 'open'; quiet_min: number } | { act: 'close'; why: 'active' | 'ended' } | { act: 'none' };

/**
 * 순수 판정. open: 이 실행에 지금 열려 있는 항목(열 때의 마지막 활동 시각 since). last_opened_at: 이 실행에 마지막으로 항목을 연 시각(닫힌 것 포함).
 * - 열린 항목이 있으면: 실행이 끝났으면 닫기(실행 끝남), 그 뒤 활동이 있었으면 닫기(다시 움직임), 아니면 그대로(실행마다 한 번).
 * - 없으면: 실행 중 · 문턱 켜짐 · 제한 시간 > 문턱 · 문턱만큼 조용 · (연 적이 있으면) 되풀이 간격이 지남 → 열기.
 */
export function quietVerdict(o: { at: number; quiet_min: number; repeat_min: number; stage_timeout_min: number; running: boolean; last_activity: number; open: { since: number } | null; last_opened_at: number | null }): QuietVerdict {
  if (o.open) {
    if (!o.running) return { act: 'close', why: 'ended' };
    if (o.last_activity > o.open.since) return { act: 'close', why: 'active' };
    return { act: 'none' };
  }
  if (!o.running || o.quiet_min <= 0) return { act: 'none' };
  if (o.stage_timeout_min <= o.quiet_min) return { act: 'none' };
  const quiet = o.at - o.last_activity;
  if (quiet < o.quiet_min * 60_000) return { act: 'none' };
  if (o.last_opened_at !== null && o.at - o.last_opened_at < o.repeat_min * 60_000) return { act: 'none' };
  return { act: 'open', quiet_min: Math.floor(quiet / 60_000) };
}

/** 돌고 있는 작업 · 검토 실행(감독 실행은 빼고). 마지막 활동은 activity_at ?? started_at. */
export function runningQueueRuns(db: Db): QuietRun[] {
  return db.all(
    `SELECT r.id, r.task_id, r.stage, r.started_at, r.activity_at, t.project_id, p.stage_timeout_min
     FROM runs r JOIN tasks t ON t.id = r.task_id LEFT JOIN projects p ON p.id = t.project_id
     WHERE r.status = 'running' AND r.stage IN ('work', 'review')`,
  ).map((r) => ({
    key: String(r.id), stage: r.stage as QuietStage, task_id: String(r.task_id), project_id: r.project_id ?? null, run_id: String(r.id), mark: null, command: null,
    started_at: Number(r.started_at), last_activity: Number(r.activity_at ?? r.started_at), stage_timeout_min: Number(r.stage_timeout_min ?? 60),
  }));
}

const dedupeKey = (key: string) => `${QUIET_KIND}:${key}`;

function clip(s: string, n: number): string {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
}

/**
 * 엔진 틱의 점검 한 번. verify: 엔진이 메모리에 들고 있는 돌고 있는 검증 명령.
 * 작업 · 검토 실행은 DB(runs)에서 읽는다. 열린 항목의 실행이 더는 돌지 않으면 "실행 끝남"으로 닫는다.
 */
export function quietRunTick(db: Db, o: { at: number; verify: QuietRun[] }): { opened: string[]; closed: { id: string; why: 'active' | 'ended' }[] } {
  const s = getSettings(db);
  const live = new Map<string, QuietRun>();
  for (const r of [...runningQueueRuns(db), ...o.verify]) live.set(r.key, r);
  const opened: string[] = [];
  const closed: { id: string; why: 'active' | 'ended' }[] = [];

  const pending = db.all("SELECT id, task_id, project_id, payload, created_at FROM inbox WHERE kind = ? AND status = 'pending'", QUIET_KIND);
  const openByKey = new Map<string, Row>();
  for (const it of pending) {
    const p = JSON.parse(String(it.payload ?? '{}')) as Row;
    const key = String(p.key ?? '');
    const run = live.get(key);
    const v = quietVerdict({ at: o.at, quiet_min: s.quiet_run_min, repeat_min: s.quiet_run_repeat_min, stage_timeout_min: run?.stage_timeout_min ?? 0, running: Boolean(run), last_activity: run?.last_activity ?? 0, open: { since: Number(p.since ?? 0) }, last_opened_at: Number(it.created_at) });
    if (v.act === 'close') {
      close(db, it, p, v.why, v.why === 'active' ? run!.last_activity : o.at);
      closed.push({ id: String(it.id), why: v.why });
    } else openByKey.set(key, it);
  }

  for (const run of live.values()) {
    if (openByKey.has(run.key)) continue;
    const last = db.get<{ created_at: number }>('SELECT created_at FROM inbox WHERE kind = ? AND dedupe_key = ? ORDER BY created_at DESC LIMIT 1', QUIET_KIND, dedupeKey(run.key));
    const v = quietVerdict({ at: o.at, quiet_min: s.quiet_run_min, repeat_min: s.quiet_run_repeat_min, stage_timeout_min: run.stage_timeout_min, running: true, last_activity: run.last_activity, open: null, last_opened_at: last ? Number(last.created_at) : null });
    if (v.act !== 'open') continue;
    const id = open(db, run, v.quiet_min, o.at);
    if (id) opened.push(id);
  }
  return { opened, closed };
}

function open(db: Db, run: QuietRun, quietMin: number, at: number): string | null {
  const task = db.get<{ title: string }>('SELECT title FROM tasks WHERE id = ?', run.task_id);
  const stage = STAGE_KO[run.stage];
  const name = clip(task?.title ?? run.task_id, 60);
  const what = run.stage === 'verify' ? `검증 명령 \`${clip(run.command ?? '', 120)}\`` : `${stage} 실행(${run.run_id})`;
  const title = `작업 ${name}의 ${stage} 실행이 ${quietMin}분째 조용함`;
  const body = askBody({
    ask: '이 실행을 어떻게 할지 정해 주세요',
    before: `작업 ${name}(${run.task_id})의 ${stage} 단계에서 ${what}이 돌고 있습니다.`,
    problem: `마지막 활동(${run.stage === 'verify' ? '명령 출력' : '실행 로그의 새 줄 · 도구 호출 · 모델 응답'}) 뒤 ${quietMin}분 동안 아무것도 없습니다. Iris는 실행을 스스로 멈추거나 다시 시도하지 않습니다 — 단계 제한 시간(${run.stage_timeout_min}분)은 그대로입니다. 다시 움직이거나 실행이 끝나면 이 항목은 저절로 닫힙니다.`,
    unknown: run.stage === 'verify' ? '출력 없이 오래 도는 명령일 수도 있습니다(프로세스가 살아 있는지 · CPU를 쓰는지는 보지 않음).' : '실행기가 진행을 알리지 않는 긴 작업 중일 수도 있습니다.',
  }, QUIET_OPTIONS);
  const payload = { key: run.key, stage: run.stage, run_id: run.run_id, mark: run.mark, command: run.command, since: run.last_activity, quiet_min: quietMin };
  const id = addInbox(db, { kind: 'run_quiet', task_id: run.task_id, project_id: run.project_id, title, body, options: QUIET_OPTIONS, payload, dedupe_key: dedupeKey(run.key) }, 'engine');
  if (!id) return null;
  // addInbox가 시각을 스스로 찍으므로 넣어 준 시각으로 맞춘다(되풀이 간격 판정이 같은 시계를 쓰게).
  db.run('UPDATE inbox SET created_at = ? WHERE id = ?', at, id);
  emit(db, { type: 'run.quiet', actor: 'engine', task_id: run.task_id, project_id: run.project_id, message: `${title}${run.stage === 'verify' ? ` — \`${clip(run.command ?? '', 80)}\`` : ''}`, data: { inbox_id: id, ...payload, task_id: run.task_id } });
  return id;
}

/**
 * 실행 하나가 끝난 그 자리에서 그 실행의 열린 항목을 "실행 끝남"으로 닫는다(엔진 틱을 기다리지 않음). 검증 명령(표식)에 쓴다 —
 * 표식은 엔진 메모리에만 있어 CLI · 웹이 지금 명령과 견줄 수 없으므로, 명령이 끝나면 다음 명령이 시작되기 전에 낡은 항목을 닫아
 * 그 뒤에 고른 것이 새 명령에 닿지 않게 한다(고르면 "이미 처리된 확인 요청"으로 거절된다).
 */
export function endQuietRun(db: Db, key: string, at: number): void {
  for (const it of db.all("SELECT id, task_id, project_id, payload FROM inbox WHERE kind = ? AND status = 'pending' AND dedupe_key = ?", QUIET_KIND, dedupeKey(key))) {
    close(db, it, JSON.parse(String(it.payload ?? '{}')) as Row, 'ended', at);
  }
}

function close(db: Db, it: Row, p: Row, why: 'active' | 'ended', until: number): void {
  const outcome = why === 'active' ? '다시 움직임 — 저절로 닫음' : '실행 끝남 — 저절로 닫음';
  const changed = db.run("UPDATE inbox SET status = 'resolved', resolution = ?, resolved_by = 'engine', resolved_at = ?, outcome = ? WHERE id = ? AND status = 'pending'", why === 'active' ? 'resumed' : 'run_ended', until, outcome, it.id).changes;
  if (!changed) return;
  const quietMin = Math.max(0, Math.floor((until - Number(p.since ?? until)) / 60_000));
  const stage = STAGE_KO[p.stage as QuietStage] ?? String(p.stage);
  emit(db, {
    type: why === 'active' ? 'run.active' : 'run.quiet_ended', actor: 'engine', task_id: it.task_id ?? null, project_id: it.project_id ?? null,
    message: `${stage} 실행이 ${why === 'active' ? `다시 움직임(${quietMin}분 조용했음)` : `끝나 조용함 항목을 닫음(${quietMin}분 조용했음)`}`,
    data: { inbox_id: it.id, key: p.key, stage: p.stage, run_id: p.run_id ?? null, mark: p.mark ?? null, command: p.command ?? null, task_id: it.task_id ?? null, quiet_min: quietMin },
  });
}
