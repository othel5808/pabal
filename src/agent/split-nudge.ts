// 큰 일 나누기(x19): 한 요청을 한 대화 안에서 수백 걸음 밀고 가면 걸음마다 쌓인 대화를 다시 읽어 토큰이 크게 는다.
// 나누는 수단은 이미 있는 todo · delegate다. 하네스는 처음에 가늠하라고 적어 두고(시스템 글), 걸음 수가 문턱에 닿으면 한 번 알린다(두 배에서 한 번 더).
// 하네스가 요청을 끊거나 대신 나누지 않는다 — 나누는 것은 에이전트가 한다.
import type { Db, Row } from '../core/db.ts';
import { emit } from '../core/events.ts';
import { recordHarness } from '../core/usage.ts';

export const SPLIT_NUDGE = '나누기 알림';

/** 시스템 글의 "하네스 기능" 항목. CLI 실행기에는 Iris의 delegate가 붙지 않으므로 그 CLI의 하위 에이전트 기능을 가리킨다. */
export function splitGuide(opts: { todo?: string; cli?: boolean } = {}): string {
  const todo = opts.todo ?? '`todo`';
  const by = opts.cli ? '그 CLI의 하위 에이전트 기능으로' : '`delegate`로';
  return `- 일이 크다(서로 독립된 부분이 셋 이상이거나, 고칠 파일이 10개를 넘거나, 40걸음 안에 끝나지 않을 것 같다) → 혼자 밀고 가지 않는다. ${todo}에 한 가지씩 나눠 적고, 독립된 항목은 ${by} 맡겨 결과만 받는다. 나는 나눈 것을 잇고 마지막에 전체를 검증한다. 맡길 때는 목표 · 관련 파일 · 끝난 상태의 기준 · 하지 않을 것을 적는다.`;
}

/** 시스템 글에 가늠 안내가 이미 들어 있는지 보는 표지. */
const GUIDE_MARK = '일이 크다(서로 독립된 부분이 셋 이상';

/**
 * 저장된 시스템 글에 가늠 안내가 없으면(이 기능 전에 시작한 대화) 새 요청에 붙일 안내 글. 있으면 빈 글.
 * 시스템 글은 캐시 때문에 도중에 다시 만들지 않으므로, 요청 쪽에 붙여 기존 대화에도 전달한다.
 */
export function splitGuideHint(system: string | null | undefined, opts: { todo?: string; cli?: boolean } = {}): string {
  if (String(system ?? '').includes(GUIDE_MARK)) return '';
  return splitGuide(opts).replace(/^- /, '');
}

/** 문턱에 닿았을 때 다음 모델 호출 앞에 끼우는 글. */
export function splitNudgeText(steps: number, second: boolean, cli = false): string {
  const by = cli ? '그 CLI의 하위 에이전트 기능으로' : '`delegate`로';
  return `[하네스] 이 요청에 ${steps}걸음을 썼다. 남은 일이 5걸음 안쪽이면 그대로 끝낸다. 아니면 지금 남은 일을 \`todo\`에 한 가지씩 적고, 독립된 항목은 ${by} 맡겨라. 맡기지 않고 계속해야 하면 이유를 한 줄 적고 계속한다.${second ? ' 두 번째 알림' : ''}`;
}

/** 화면(웹 · CLI)에 보일 한 줄. */
export const splitNudgeLine = (steps: number): string => `일이 커져 나눠 맡기도록 알림(${steps}걸음)`;

/**
 * 지금 알릴 차례인가. 문턱(threshold)에 처음 닿으면 첫 번째, 두 배에 닿으면 두 번째. 그 뒤로는 없다. 0이면 끔.
 * 돌려주는 값: 보낼 알림이 두 번째인지(없으면 null).
 */
export function dueSplitNudge(threshold: number, steps: number, sent: number): { second: boolean } | null {
  if (!threshold || threshold < 1) return null;
  if (sent === 0 && steps >= threshold) return { second: false };
  if (sent === 1 && steps >= threshold * 2) return { second: true };
  return null;
}

/** 알림을 보냈다는 기록: 이벤트 turn.split_nudge와 사용량의 "하네스 자동: 나누기 알림". */
export function noteSplitNudge(db: Db, session: Row, steps: number, second: boolean): void {
  emit(db, { type: 'turn.split_nudge', actor: 'engine', project_id: session.project_id, task_id: session.task_id, message: `${splitNudgeLine(steps)}${second ? ' — 두 번째' : ''}`, data: { session_id: session.id, steps, second } });
  recordHarness(db, session, SPLIT_NUDGE);
}

/** 알림 뒤 같은 요청에서 delegate가 불렸다: 그 세션의 마지막 알림 기록에 횟수를 더한다(사용량의 "알림 뒤 delegate"). */
export function noteDelegateAfterNudge(db: Db, sessionId: string): void {
  db.run(
    `UPDATE tool_calls SET detail = CAST(COALESCE(CAST(detail AS INTEGER), 0) + 1 AS TEXT)
     WHERE id = (SELECT max(id) FROM tool_calls WHERE session_id = ? AND tool = ?)`,
    sessionId, `harness:${SPLIT_NUDGE}`,
  );
}
