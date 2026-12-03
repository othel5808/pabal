// 연결 계정의 에이전트 쓰기 권한(화면 쪽). React 없이 순수 TS — 시험에서 바로 불러 쓴다.
// 서버(src/connect/accounts.ts cleanPermissions)가 받는 값과 같은 규칙: 초대 · 일정 지우기 · 메일 보내기 · 지우기는 자동으로 둘 수 없고,
// 메일 초안 쓰기는 승인 단계가 없다(자동 또는 안 함).

export const PERM_LEVEL_VALUES = ['auto', 'approve', 'deny'] as const;
export type PermLevel = (typeof PERM_LEVEL_VALUES)[number];

/** 승인 없이(자동)로 둘 수 없는 동작: 다른 사람에게 알림이 가는 초대, 일정 지우기, 메일 보내기 · 지우기. */
export const NO_AUTO: ReadonlySet<string> = new Set(['event_invite', 'event_delete', 'mail_send', 'mail_delete']);
/** 승인 단계가 없는 동작: 메일 초안 쓰기(보내지 않는다) — 자동 또는 안 함. */
export const NO_APPROVE: ReadonlySet<string> = new Set(['mail_draft']);

/** 그 동작에 고를 수 있는 수준. */
export const allowedLevels = (action: string): PermLevel[] => PERM_LEVEL_VALUES.filter((l) => !(NO_AUTO.has(action) && l === 'auto') && !(NO_APPROVE.has(action) && l === 'approve'));

/**
 * 저장돼 있던 권한을 대화상자에 보일 값으로. 예전에 저장된, 지금은 고를 수 없는 값은 서버가 실제로 쓰는 수준으로 바꿔 보인다
 * (자동으로 둘 수 없는 동작의 auto → 승인 후, 초안 쓰기의 approve → 자동). 모르는 값은 비운다(null). 그대로 저장해도 서버가 거절하지 않게.
 */
export function normalizePerms(perms: Record<string, unknown> | null | undefined, actions: readonly string[]): Record<string, PermLevel | null> {
  const out: Record<string, PermLevel | null> = {};
  for (const a of actions) {
    const v = perms?.[a];
    if (v !== 'auto' && v !== 'approve' && v !== 'deny') out[a] = null;
    else if (v === 'auto' && NO_AUTO.has(a)) out[a] = 'approve';
    else if (v === 'approve' && NO_APPROVE.has(a)) out[a] = 'auto';
    else out[a] = v;
  }
  return out;
}
