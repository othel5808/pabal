// 대화 설정 바꾸기. 바꾸는 것은 사용자 조작(웹 고르기 · 사용자가 친 /명령)뿐이고, 에이전트 도구에는 없다.
// 승인 방식은 턴 경계에서 적용한다: 쉬면 바로, 돌면 다음 턴부터(state.next_mode). 바뀔 때마다 기록 한 줄을 남긴다.
import type { Db, Row } from './db.ts';
import { IrisError, now } from './util.ts';
import { PERMISSION_MODES } from './config.ts';
import { getSession, patchSession } from './sessions.ts';
import { turnActive, writeSettingRecord, type SettingApplied } from './turn-boundary.ts';

export interface ModeChange {
  /** now: 바로 바뀜 · requested: 다음 턴부터 · withdrawn: 걸어 둔 것을 거둠 · unchanged: 이미 그 값 */
  applied: SettingApplied | 'unchanged';
  session: Row;
}

/**
 * 승인 방식을 바꾼다. actor는 'user:web' · 'user:cli'처럼 누가 바꿨는지.
 * 이미 걸린 승인 요청(확인함의 tool_approval)은 건드리지 않는다 — 바뀐 방식으로 자동 통과되지 않는다.
 */
export function changePermissionMode(db: Db, id: string, mode: string, actor: string): ModeChange {
  if (!(PERMISSION_MODES as readonly string[]).includes(mode)) throw new IrisError('bad_value', `승인 방식은 ${PERMISSION_MODES.join(' | ')} 중 하나여야 합니다.`);
  return db.tx(() => {
    const s = getSession(db, id);
    const { next_mode: next, ...rest } = (s.state ?? {}) as Row;
    const state = { ...rest, mode_touched: true };
    let applied: ModeChange['applied'];
    if (mode === s.permission_mode) {
      if (!next) {
        // 지금 값을 다시 고른 것도 사용자가 고른 것이다 — 기록은 남기지 않지만 mode_touched는 저장한다.
        if (s.state?.mode_touched !== true) patchSession(db, id, { state });
        return { applied: 'unchanged' as const, session: getSession(db, id) };
      }
      patchSession(db, id, { state });
      writeSettingRecord(db, id, { changes: [{ field: 'permission_mode', from: s.permission_mode, to: next.mode }], actor, applied: (applied = 'withdrawn') });
    } else if (turnActive(db, id)) {
      const requested_at = now();
      patchSession(db, id, { state: { ...state, next_mode: { mode, actor, requested_at } } });
      writeSettingRecord(db, id, { changes: [{ field: 'permission_mode', from: s.permission_mode, to: mode }], actor, applied: (applied = 'requested'), requested_at });
    } else {
      patchSession(db, id, { permission_mode: mode, state });
      writeSettingRecord(db, id, { changes: [{ field: 'permission_mode', from: s.permission_mode, to: mode }], actor, applied: (applied = 'now') });
    }
    return { applied, session: getSession(db, id) };
  });
}
