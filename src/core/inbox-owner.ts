// 확인함 요청의 몫: 사용자가 정할 것(user)인지, 에이전트 · 감독이 처리해도 되는 것(agent)인지, 알림(notice)인지.
// 종류(kind) → 몫과 "왜 그 몫인지" 한 줄을 이 표 하나에 둔다. 처리 규칙 · 보이는 곳 · 알림이 모두 inboxOwner()를 쓴다.
// 기본값은 에이전트가 낸 제안(작업 t_d8ymqczg)이다 — 사용자가 설정 inbox_owner로 종류별로 덮어쓴다(사용자만 바꾼다).
// 표에 없는 종류는 사용자 몫이다(모르는 것을 에이전트가 닫지 않게). 확인함 종류를 새로 만들면 이 표에도 더한다(test/inbox-owner.test.ts가 잡는다).
import type { Db, Row } from './db.ts';
import { isReviewDecisionAsk } from './tasks.ts';
import { getSettings } from './settings.ts';

export type InboxOwner = 'user' | 'agent' | 'notice';
/** 설정으로 덮어쓸 수 있는 몫. 알림은 덮어쓰지 않는다. */
export type OwnerOverride = 'user' | 'agent';

/** 검토자가 "정할 일"로 세운 review_limit 요청을 표 · 설정에서 가리키는 가상 종류 이름(실제 kind는 review_limit). */
export const REVIEW_DECISION_KIND = 'review_decision';

const U = (reason: string) => ({ owner: 'user' as const, reason });
const A = (reason: string) => ({ owner: 'agent' as const, reason });
const N = (reason: string) => ({ owner: 'notice' as const, reason });

export const INBOX_OWNERS: Record<string, { owner: InboxOwner; reason: string }> = {
  // ── 내가 정할 것(사용자 몫) ──
  plan_decision: U('예정 작업에 사용자가 정할 것으로 붙은 결정'),
  [REVIEW_DECISION_KIND]: U('검토자가 사용자가 정할 일로 세움'),
  protected_paths: U('보호 경로 · 기준 문서를 바꾸는 것의 승인'),
  email_send: U('메일을 밖으로 보냄'),
  email_unknown: U('처음 보는 받는이에게 메일을 보냄'),
  mail_send: U('우편함 편지를 밖으로 보냄'),
  mail_letter: U('받은 편지를 어디로 보낼지 정함'),
  mail_tampered: U('우편함 편지가 바뀐 흔적이 있음'),
  calendar_write: U('캘린더에 일정을 쓰거나 바꿈'),
  tool_approval: U('에이전트 도구 실행의 권한 승인'),
  skill_proposal: U('새 스킬을 들이자는 제안'),
  task_proposal: U('새 작업을 올리자는 제안'),
  schedule_proposal: U('정해진 때에 도는 일을 만들자는 제안'),
  user_question: U('대화 에이전트가 사용자에게 물음'),
  account_auth: U('사용자가 직접 로그인해야 끝남'),
  worker_env_login: U('사용자가 직접 로그인 환경을 고쳐야 끝남'),
  mail_login: U('사용자가 직접 메일 로그인을 해야 끝남'),
  calendar_login: U('사용자가 직접 캘린더 로그인을 해야 끝남'),
  // ── 에이전트가 처리할 수 있는 것 ──
  review_limit: A('검토 상한을 넘김 — 한 번 더 고칠지 에이전트가 판단할 수 있음'),
  review_unparsable: A('검토 판정을 읽지 못함 — 다시 돌릴지 에이전트가 판단할 수 있음'),
  attempts_exhausted: A('시도 상한에 닿음 — 다시 돌릴지 에이전트가 판단할 수 있음'),
  baseline_broken: A('기준 브랜치에서 이미 실패하는 검증'),
  config_error: A('설정 · 실행 오류로 멈춤'),
  brief_missing: A('지시문 파일을 읽지 못함'),
  after_cancelled: A('앞 작업이 취소되어 시작 전 확인 대기'),
  chain_empty: A('지시문을 이어 올리지 못함'),
  flaky_test: A('흔들리는 시험을 고칠 작업을 만들지'),
  merge_blocked: A('통합 브랜치에 반영하지 못함'),
  lesson_guard: A('교훈을 검증 가드로 만들지'),
  lesson_revert: A('교훈을 되돌릴지'),
  merge_approval: A('통합 브랜치로의 반영 승인 — 지금까지 에이전트가 처리해 옴'),
  // ── 알림(따로 보인다, 몫을 덮어쓰지 않는다) ──
  morning_brief: N('알림 — 오늘 요약'),
  calendar_conflict: N('알림 — 일정 겹침'),
};

const UNCLASSIFIED = '분류되지 않은 종류라 사용자에게 남김';

/** 표 · 설정에서 이 요청을 가리키는 이름. "정할 일"이면 REVIEW_DECISION_KIND, 아니면 kind. */
export function ownerKey(item: Pick<Row, 'kind' | 'title'>): string {
  return isReviewDecisionAsk(item as Row) ? REVIEW_DECISION_KIND : String(item.kind ?? '');
}

/** 이 요청이 누구 몫인지와 그 까닭 한 줄. overrides는 설정 inbox_owner. */
export function inboxOwner(item: Pick<Row, 'kind' | 'title'>, overrides: Record<string, OwnerOverride> = {}): { owner: InboxOwner; reason: string } {
  const key = ownerKey(item);
  const base = INBOX_OWNERS[key];
  if (!base) return { owner: 'user', reason: UNCLASSIFIED };
  const o = base.owner === 'notice' ? undefined : overrides[key];
  if (o === 'user' || o === 'agent') {
    if (o === base.owner) return base;
    return { owner: o, reason: `사용자가 설정(inbox_owner)으로 ${o === 'user' ? '사용자' : '에이전트'} 몫으로 둠 — ${base.reason}` };
  }
  return base;
}

/** 지금 설정을 읽어 판정한다. */
export function inboxOwnerIn(db: Db, item: Pick<Row, 'kind' | 'title'>): { owner: InboxOwner; reason: string } {
  return inboxOwner(item, getSettings(db).inbox_owner);
}

/** 덮어쓸 수 있는 종류(알림 밖의 표 이름). */
export const OVERRIDABLE_KINDS = Object.keys(INBOX_OWNERS).filter((k) => INBOX_OWNERS[k]!.owner !== 'notice');
