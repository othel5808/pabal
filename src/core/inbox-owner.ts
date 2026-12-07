// 확인함 요청의 몫: 사용자가 정할 것(user)인지, 에이전트 · 감독이 처리해도 되는 것(agent)인지, 알림(notice)인지.
// 종류(kind) → 몫과 "왜 그 몫인지" 한 줄을 이 표 하나에 둔다. 처리 규칙 · 보이는 곳 · 알림이 모두 inboxOwner()를 쓴다.
// 기본값은 에이전트가 낸 제안(작업 t_d8ymqczg)이다 — 사용자가 설정 inbox_owner로 종류별로 덮어쓴다(사용자만 바꾼다).
// 표에 없는 종류는 사용자 몫이다(모르는 것을 에이전트가 닫지 않게). 확인함 종류를 새로 만들면 이 표에도 더한다(test/inbox-owner.test.ts가 잡는다).
import type { Db, Row } from './db.ts';
import { isReviewDecisionAsk } from './tasks.ts';
import { getSettings } from './settings.ts';
import { inboxResolver } from './decisions.ts';
import { IrisError } from './util.ts';
import { yoloUnlocks } from './yolo.ts';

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
  verify_timeout: A('검증이 시간 초과로만 계속 떨어짐 — 검증만 다시 할지 에이전트가 판단할 수 있음'),
  merge_blocked: A('통합 브랜치에 반영하지 못함'),
  lesson_guard: A('교훈을 검증 가드로 만들지'),
  lesson_revert: A('교훈을 되돌릴지'),
  merge_approval: A('통합 브랜치로의 반영 승인 — 지금까지 에이전트가 처리해 옴'),
  run_quiet: A('실행이 오래 조용함 — 더 기다릴지 · 다시 돌릴지 에이전트가 로그를 보고 판단할 수 있음'),
  schedule_auto_stopped: A('예약이 연속 실패로 멈춤 — 에이전트도 지금 iris schedule on 으로 예약을 켤 수 있어 같은 범위'),
  // ── 알림(따로 보인다, 몫을 덮어쓰지 않는다) ──
  morning_brief: N('알림 — 오늘 요약'),
  calendar_conflict: N('알림 — 일정 겹침'),
};

/**
 * yolo가 켜져 있어도 풀리지 않는 종류(src/core/yolo.ts yoloUnlocks). 원래 요청(작업 t_xqxhdfyd) 범위 2번 그대로 — 바꾸는 것은 사용자 결정이다.
 * 밖으로 나가는 것 · 사용자가 직접 해야 끝나는 것 · 대화에서 나온 요청.
 */
export const YOLO_EXEMPT_GROUPS: readonly { label: string; kinds: readonly string[] }[] = [
  { label: '밖으로 나가는 것', kinds: ['email_send', 'email_unknown', 'mail_send', 'mail_letter', 'mail_tampered', 'calendar_write'] },
  { label: '사용자가 직접 해야 끝나는 것', kinds: ['account_auth', 'worker_env_login', 'mail_login', 'calendar_login'] },
  { label: '대화에서 나온 요청', kinds: ['user_question', 'tool_approval', 'skill_proposal', 'task_proposal', 'schedule_proposal'] },
];
/** YOLO_EXEMPT_GROUPS를 편 목록(CLI · 웹이 묶음 이름과 함께 보일 때는 YOLO_EXEMPT_GROUPS를 쓴다). */
export const YOLO_EXEMPT: readonly string[] = YOLO_EXEMPT_GROUPS.flatMap((g) => g.kinds);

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

// ───────────────────────── 사용자 몫은 사용자 말 없이 닫지 못한다 ─────────────────────────

/** 에이전트 이름표가 사용자 몫 요청을 사용자 말 없이 닫으려 할 때의 오류 코드. */
export const USER_OWNED_CODE = 'user_owned';

/** 이 처리자가 사용자 몫을 닫을 수 있는가: 사용자(user:*) 또는 사용자 말 옮김(relayed_words)만. 이름표만 본다(신원 확인이 아니다). */
export function closesForUser(actor: string, relayedWords?: string | null): boolean {
  const r = inboxResolver(actor, relayedWords ?? null);
  return r?.resolver === 'user' || r?.resolver === 'relay';
}

const HOW_TO = (id: string) => `사용자에게 묻고 사용자 말을 옮겨 처리하세요: iris inbox resolve ${id} <선택> --on-behalf "<사용자 말>". 또는 사용자가 직접 처리합니다(웹 · Discord · iris inbox resolve ... --as user).`;

/**
 * 확인 요청 하나를 이 처리자가 닫아도 되는지. 사용자 몫인데 사용자도 사용자 말 옮김도 아니면 거절(USER_OWNED_CODE) — yolo가 풀어 주는 요청(yoloUnlocks)은 빼고.
 * 돌려주는 값: yolo로 풀려서 닫는 것인가(처리 기록 inbox.resolved_yolo에 남긴다). 사용자 · 사용자 말 옮김 · 에이전트 몫이면 false.
 */
export function assertMayResolve(db: Db, item: Row, actor: string, relayedWords?: string | null): boolean {
  if (closesForUser(actor, relayedWords)) return false;
  const o = inboxOwnerIn(db, item as Pick<Row, 'kind' | 'title'>);
  if (o.owner !== 'user') return false;
  if (yoloUnlocks(db, item)) return true;
  throw new IrisError(USER_OWNED_CODE, `이 요청(${item.id})은 사용자가 정할 것이라(${o.reason}) ${actor}은(는) 사용자 말 없이 처리할 수 없습니다. ${HOW_TO(String(item.id))}`, 403);
}

/** 작업에 걸린 대기 요청 가운데 사용자 몫. */
export function pendingUserOwned(db: Db, taskId: string): Row[] {
  return db.all("SELECT * FROM inbox WHERE task_id = ? AND status = 'pending' ORDER BY created_at", taskId).filter((i) => inboxOwnerIn(db, i as Pick<Row, 'kind' | 'title'>).owner === 'user');
}

/**
 * 작업의 대기 요청을 함께 닫는 길(다시 실행 · 취소): 사용자 몫이 걸려 있으면 사용자만 — yolo가 풀어 주는 요청은 빼고.
 * verb는 오류 글의 "다시 실행" · "취소". 돌려주는 값: yolo로 풀려서 함께 닫히는 요청 id(처리 기록에 표시할 것).
 */
export function assertMayCloseTaskAsks(db: Db, taskId: string, actor: string, verb: string): string[] {
  if (closesForUser(actor)) return [];
  const owned = pendingUserOwned(db, taskId);
  const unlocked = owned.filter((i) => yoloUnlocks(db, i));
  const asks = owned.filter((i) => !unlocked.includes(i));
  if (!asks.length) return unlocked.map((i) => String(i.id));
  const first = asks[0]!;
  throw new IrisError(USER_OWNED_CODE, `사용자가 정할 요청이 답을 기다립니다(${asks.map((i) => `${i.id}: ${i.title}`).join(', ')}) — ${actor}은(는) 이 작업을 ${verb}해 그 요청을 닫을 수 없습니다. 확인함에서 먼저 처리하세요. ${HOW_TO(String(first.id))}`, 403);
}

// ───────────────────────── 알림: 사용자 몫만 바로, 에이전트 몫은 오래 서 있을 때만 ─────────────────────────

/**
 * 확인 요청이 생길 때 바로 알리는가(macOS · Discord 보내기 · 프로젝트 웹훅). 에이전트 몫만 아니다 — 그것은 오래 선 결정(checkStaleInbox)으로 알린다.
 * 예외: 오래 조용한 실행(run_quiet, src/core/quiet-run.ts)은 에이전트 몫이어도 바로 알린다 — 항목이 실행마다 한 번(되풀이는 설정한 간격 뒤)만 열리므로 알림도 그만큼이다.
 */
export function notifiesNow(db: Db, item: Pick<Row, 'kind' | 'title'>): boolean {
  return item.kind === 'run_quiet' || inboxOwnerIn(db, item).owner !== 'agent';
}

export const OWNER_SHORT: Record<InboxOwner, string> = { user: '내가 정할 것', agent: '에이전트 몫', notice: '알림' };

/** 오래 선 결정 알림의 몫 한 줄: "내가 정할 것 2 · 에이전트가 처리할 수 있는 것 1". */
export function ownerCountLine(items: { owner: InboxOwner }[]): string {
  const n = (o: InboxOwner) => items.filter((i) => i.owner === o).length;
  return `내가 정할 것 ${n('user') + n('notice')} · 에이전트가 처리할 수 있는 것 ${n('agent')}`;
}
