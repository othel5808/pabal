// 흔들린 검증: 검증 출력에서 떨어진 시험을 읽고, "다시 돌려 통과"한 기록(이벤트 verify.flaky)을 모아 보여 준다.
// 시험을 건너뛰거나 고치지 않는다 — 보이게 하고, 같은 시험이 자주 흔들리면 확인함에 한 번 알린다.
import type { Db, Row } from './db.ts';
import { now, parseJson } from './util.ts';
import { emit } from './events.ts';
import { addInbox, type InboxOption } from './tasks.ts';
import { askBody } from '../engine/ask-body.ts';

/** 증거 메모 · 이벤트에 적는 떨어진 시험 이름의 수. */
export const FLAKY_NAMES_MAX = 5;
/** 흔들린 시험을 보여 주는 기간. */
export const FLAKY_WINDOW_MS = 7 * 24 * 3600_000;
/** 같은 시험이 이 횟수를 넘게 흔들리면 확인함에 알린다. */
export const FLAKY_ALERT_OVER = 3;

export type FailureKind = 'timeout' | 'assert' | 'other';
export interface TestFailure {
  name: string;
  kind: FailureKind;
}

export const FAILURE_KIND_KO: Record<FailureKind, string> = { timeout: '시간 초과', assert: '단언 실패', other: '실패' };

/**
 * TAP 출력(node --test 등)의 `not ok` 줄에서 떨어진 시험을 읽는다. 하위 시험이 떨어져서 떨어진 묶음(subtestsFailed)은 빼고,
 * 바로 아래 YAML 블록의 failureType · error로 종류를 가른다. 같은 이름은 한 번만 — 종류가 다르면 시간 초과가 아닌 쪽을 남긴다.
 */
export function parseTestFailures(output: string): TestFailure[] {
  const lines = output.split('\n');
  const out: TestFailure[] = [];
  const seen = new Map<string, number>();
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)not ok \d+ - (.+?)(?:\s+#\s+.*)?$/.exec(lines[i]!);
    if (!m) continue;
    const indent = m[1]!.length;
    let type = '';
    let error = '';
    for (let j = i + 1; j < lines.length && j < i + 40; j++) {
      const l = lines[j]!;
      if (/^\s*not ok \d+ - /.test(l) || /^\s*ok \d+ - /.test(l)) break;
      if (l.trim() === '...' && l.length - l.trimStart().length >= indent) break;
      const ft = /^\s*failureType:\s*'?([\w]+)'?/.exec(l);
      if (ft) type = ft[1]!;
      const er = /^\s*error:\s*(.*)$/.exec(l);
      if (er && !error) error = er[1]!;
    }
    if (type === 'subtestsFailed') continue;
    const name = m[2]!.trim();
    const kind: FailureKind = type === 'testTimeoutFailure' || /timed out/i.test(error) ? 'timeout' : type === 'testCodeFailure' || /assert|expected|==/i.test(error) ? 'assert' : 'other';
    const at = seen.get(name);
    if (at !== undefined) {
      // 같은 이름이 또 나오면 줄은 하나로 두되, 시간 초과로 적힌 것은 뒤에 나온 다른 종류(단언 실패 등)로 바꾼다 —
      // "시간 초과뿐"이라는 판정이 단언 실패를 가리지 않게.
      if (out[at]!.kind === 'timeout' && kind !== 'timeout') out[at]!.kind = kind;
      continue;
    }
    seen.set(name, out.length);
    out.push({ name, kind });
  }
  return out;
}

/** 이 실패가 "제한 시간 초과"인가: 명령 자체가 제한 시간을 넘었거나, 출력에서 읽은 떨어진 시험이 모두 시간 초과다. */
export function isTimeoutFailure(timedOut: boolean, failures: TestFailure[]): boolean {
  return timedOut || (failures.length > 0 && failures.every((f) => f.kind === 'timeout'));
}

/**
 * 이 실패가 "시간 초과뿐"인가 — 작업자가 고칠 것이 없다고 볼 수 있는 경우만 참이다.
 * 떨어진 시험을 읽었으면 그것이 모두 시간 초과여야 한다(명령 전체가 제한 시간을 넘었어도 단언 실패가 하나라도 찍혔으면 거짓).
 * 떨어진 시험을 읽지 못했으면 명령 전체가 제한 시간을 넘은 경우만 참이다.
 */
export function isTimeoutOnlyFailure(timedOut: boolean, failures: TestFailure[]): boolean {
  return failures.length ? failures.every((f) => f.kind === 'timeout') : timedOut;
}

/** 확인 요청 · 메모의 맨 위에 둘 한 덩어리: 떨어진 시험 이름과 실패 종류. 시험 이름을 못 읽었으면 그 사실과 종료 상태. */
export function failureHeadline(failures: TestFailure[], o: { timedOut: boolean; code: number | null }): string {
  if (!failures.length) return `떨어진 시험: 출력에서 \`not ok\` 줄을 찾지 못함 · 실패 종류: ${o.timedOut ? '시간 초과(명령 전체가 제한 시간을 넘음)' : `종료 코드 ${o.code ?? '-'}`}`;
  const shown = failures.slice(0, FLAKY_NAMES_MAX).map((f) => `- ${f.name} — ${FAILURE_KIND_KO[f.kind]}`);
  const more = failures.length > FLAKY_NAMES_MAX ? `\n- 외 ${failures.length - FLAKY_NAMES_MAX}개` : '';
  return `떨어진 시험${o.timedOut ? ' (명령 전체도 제한 시간을 넘음)' : ''}:\n${shown.join('\n')}${more}`;
}

/** 흔들린 시험 한 건을 기록하고, 같은 시험이 기간 안에 상한을 넘게 흔들렸으면 확인함에 한 번 알린다. */
export function recordFlaky(db: Db, e: { task_id: string; project_id: string; command: string; revision: string | null; why: string; failures: TestFailure[] }): void {
  const tests = e.failures.slice(0, FLAKY_NAMES_MAX).map((f) => f.name);
  emit(db, {
    type: 'verify.flaky', actor: 'engine', task_id: e.task_id, project_id: e.project_id,
    message: `검증 \`${e.command}\` 첫 번째 실패 → 다시 돌려 통과 (${e.why})${tests.length ? ` · 떨어졌던 시험: ${tests.join(', ')}` : ''}`,
    data: { command: e.command, revision: e.revision, why: e.why, tests, kinds: e.failures.slice(0, FLAKY_NAMES_MAX).map((f) => f.kind) },
  });
  for (const s of flakyStats(db, { project_id: e.project_id })) {
    if (s.count <= FLAKY_ALERT_OVER || !tests.includes(s.name)) continue;
    const key = `flaky_test:${e.project_id}:${s.name}`;
    // 한 시험에 한 번만 알린다(처리한 뒤에도 다시 만들지 않는다).
    if (db.get('SELECT 1 FROM inbox WHERE dedupe_key = ?', key)) continue;
    const options: InboxOption[] = [
      { id: 'fix_task', label: '고치는 작업 올리기', effect: '이 시험이 흔들리지 않게 고치는 작업을 이 프로젝트 큐에 올립니다.' },
      { id: 'ack', label: '알겠음', effect: '알림만 닫습니다. 이 시험으로는 다시 알리지 않습니다.' },
    ];
    addInbox(db, {
      kind: 'flaky_test', project_id: e.project_id, dedupe_key: key, payload: { project_id: e.project_id, test: s.name, count: s.count, command: e.command, tasks: s.tasks },
      title: `자주 흔들리는 시험 — ${s.name}`,
      body: askBody({
        ask: '자주 흔들리는 시험을 고치는 작업을 올릴지 정해 주세요',
        before: '작업의 검증이 첫 번째 실행에서 떨어지고 다시 돌려 통과하면 "흔들림"으로 기록합니다.',
        problem: `최근 7일 동안 이 시험이 ${s.count}번 흔들렸습니다. 시스템은 시험을 건너뛰거나 고치지 않습니다.`,
        detail: `시험: ${s.name}\n검증 명령: ${e.command}\n흔들린 작업: ${s.tasks.join(', ')}`,
      }, options),
      options,
    }, 'engine');
  }
}

/** 최근 7일 동안 흔들린 시험과 횟수(많은 것부터). 이름을 못 읽은 흔들림은 명령으로 센다. */
export function flakyStats(db: Db, o: { project_id?: string | null; since?: number } = {}): { name: string; count: number; project_id: string; tasks: string[]; last_at: number }[] {
  const since = o.since ?? now() - FLAKY_WINDOW_MS;
  const rows = o.project_id
    ? db.all("SELECT ts, task_id, project_id, data FROM events WHERE type = 'verify.flaky' AND ts >= ? AND project_id = ? ORDER BY ts", since, o.project_id)
    : db.all("SELECT ts, task_id, project_id, data FROM events WHERE type = 'verify.flaky' AND ts >= ? ORDER BY ts", since);
  const by = new Map<string, { name: string; count: number; project_id: string; tasks: string[]; last_at: number }>();
  for (const r of rows) {
    const d = parseJson<Row>(r.data, {});
    const names: string[] = Array.isArray(d.tests) && d.tests.length ? (d.tests as string[]) : [`(시험 이름 모름) ${d.command ?? ''}`.trim()];
    for (const name of names) {
      const k = `${r.project_id}\u0000${name}`;
      const s = by.get(k) ?? { name, count: 0, project_id: String(r.project_id), tasks: [] as string[], last_at: 0 };
      s.count++;
      s.last_at = r.ts;
      if (r.task_id && !s.tasks.includes(r.task_id)) s.tasks.push(r.task_id);
      by.set(k, s);
    }
  }
  return [...by.values()].sort((a, b) => b.count - a.count || b.last_at - a.last_at);
}
