import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db, Row } from './db.ts';
import { IrisError, now, parseJson } from './util.ts';
import { emit } from './events.ts';
import { byUser } from './decisions.ts';
import { OVERRIDABLE_KINDS, type OwnerOverride } from './inbox-owner.ts';
import { assertUserSetsYolo } from './yolo.ts';

export interface Settings {
  /** 동시에 돌릴 작업 수. */
  max_parallel: number;
  /** 한도 해제 시각을 알 수 없을 때 기다리는 시간(분). */
  limit_wait_min: number;
  /** 회고로 생긴 교훈을 어떻게 다룰지. auto: 프로젝트 범위에 바로 적용(근거·판정·되돌리기로 관리) | propose: 사용자 승인 뒤 적용 | off: 회고하지 않음 */
  learning: 'auto' | 'propose' | 'off';
  /** 웹 검색. auto: 검색 서버 주소가 있으면 그것을, 없으면 계정 공급자의 내장 검색을 쓴다 | off: 도구를 내주지 않는다 */
  search: 'auto' | 'off';
  /** 직접 띄운 SearXNG의 주소(예: http://127.0.0.1:8888). 비우면 공급자 내장 검색만 쓴다. */
  searxng_url: string | null;
  /** 이 컴퓨터의 알림. off: 끔 | inbox: 내 결정이 필요한 일이 생겼을 때만 | all: 대화·작업이 끝났을 때도 */
  os_notify: 'off' | 'inbox' | 'all';
  /** 이 컴퓨터에서 도는 미디어 생성 서버(mlx-serve)의 주소(예: http://127.0.0.1:11234). 비우면 미디어 생성 도구를 내주지 않는다. */
  media_url: string | null;
  /** AI 비서와 편지를 주고받는 깃 우편함(pickle-claude-bridge 형식)을 받아 둔 폴더. 비우면 우편함을 쓰지 않는다. */
  mailbox_repo: string | null;
  /** 받는 대화가 적힌 편지를 그 대화에 자동으로 전달할지. 끄면 모든 편지가 확인함으로 온다. */
  mailbox_auto: boolean;
  /** 대화 명단(이름·id·프로젝트)을 우편함 저장소에 올릴지. 비서가 누구에게 보낼지 알려면 필요하다. */
  mailbox_roster: boolean;
  /** 대화의 에이전트가 먼저 쓰는 편지. ask: 확인함에서 승인한 뒤 보낸다 | auto: 바로 보낸다 */
  mailbox_send: 'ask' | 'auto';
  /** 연결 계정의 캘린더를 동기화하는 간격(분). 서버(iris serve)가 돌 때 켜 둔 계정을 이 간격으로 돈다. */
  calendar_sync_min: number;
  /** 에이전트가 캘린더를 고르지 않고 일정을 만들 때 쓸 기본 캘린더(캘린더 ID). 없으면 에이전트가 사용자에게 묻는다(지켜보지 않는 실행이면 실패). */
  calendar_default: string | null;
  /** 연결 계정의 메일(IMAP)을 동기화하는 간격(분). 서버(iris serve)가 돌 때 메일을 켠 계정을 이 간격으로 돈다. */
  mail_sync_min: number;
  /** 처음 동기화에서 받을 메일의 기간(일). 더 오래된 것은 요청할 때 받는다. */
  mail_recent_days: number;
  /** 처음 동기화에서 받을 메일의 최대 개수(메일함마다, 가장 최근 것부터). */
  mail_recent_count: number;
  /** 작업에 묶인 확인 요청이 이만큼(분) 넘게 대기면 알린다(그 뒤로는 한 시간에 한 번까지만). 0이면 끔. */
  stale_inbox_min: number;
  /** 같은 저장소(프로젝트 경로)에서 동시에 돌릴 검증 단계 수. 작업 · 검토 단계는 이 값과 상관없이 같이 돈다. */
  verify_parallel: number;
  /** 같은 저장소(git 공용 폴더의 실제 경로 — repoIdentity)를 쓰는 프로젝트들의 작업이 동시에 차지할 수 있는 단계 수(0 ~ 20). 0이면 저장소 상한 없음(기본). src/core/parallel-limit.ts */
  repo_parallel: number;
  /** 흔들림 의심(같은 커밋이 통과한 적 있음 · 시간 초과 등) 검증을 같은 커밋에서 그 명령만 다시 돌리는 횟수(0 ~ 5). 0이면 다시 돌리지 않는다. 기본 1. */
  verify_retry_max: number;
  /** 리뷰 판정을 못 얻었을 때 묻기 전에 리뷰를 다시 돌리는 횟수(0 ~ 5). 1이면 두 번째 실패에서 묻는다(review_unparsable). 기본 1. */
  review_parse_retries: number;
  /** 시간 초과뿐인 검증 실패가 같은 커밋에서 이 횟수째가 되면 검증만 다시 하지 않고 묻는다(verify_timeout, 1 ~ 10). 기본 2. */
  verify_timeout_ask_at: number;
  /** 아침 요약(src/connect/brief.ts): 정해진 시각에 오늘의 일정 · 할 일 · 새 메일을 한 번 알린다. 기본 꺼짐. */
  morning_brief: boolean;
  /** 아침 요약을 보낼 지역 시각(HH:MM). */
  morning_brief_time: string;
  /** 서버가 그 시각에 꺼져 있었을 때, 켜진 뒤 이 시각(HH:MM)까지만 보낸다. 그 뒤면 그날은 보내지 않는다. */
  morning_brief_until: string;
  /** 아침 요약을 에이전트(assistant_profile)가 한 문단으로 다듬는다. 메일은 보낸이 · 제목만 넘긴다. 기본 꺼짐. */
  morning_brief_agent: boolean;
  /** 일정 충돌 알림(src/connect/conflicts.ts): 동기화 뒤 앞으로 7일 안의 새 충돌을 알리고 일정 화면에 표시한다. 기본 켜짐. */
  calendar_conflicts: boolean;
  /** 메일에서 할 일 제안(src/connect/todo-suggest.ts, 규칙): 새 메일에 "할 일로" 제안을 붙인다(자동으로 만들지 않는다). 기본 켜짐. */
  mail_todo_suggest: boolean;
  /** 할 일 제안을 규칙 대신 에이전트(assistant_profile)가 판단한다. 그 실행에는 할 일 제안 도구 하나만 준다. 기본 꺼짐. */
  mail_todo_agent: boolean;
  /** 위 두 에이전트 기능(다듬기 · 판단)을 돌릴 프로필(native 실행기). 없으면 에이전트 기능은 규칙으로 대신한다. */
  assistant_profile: string | null;
  /** 대화의 한 요청에서 도구 호출(걸음)이 이 수에 닿으면 하네스가 "남은 일을 todo로 나누고 delegate로 맡겨라"고 한 번 알린다(두 배에서 한 번 더). 0이면 끔. */
  split_nudge_steps: number;
  /** 대화 에이전트가 delegate로 띄운 하위 에이전트에서 진전(모델 응답 · 도구 호출 · 도구 결과)이 이 분 동안 없으면 멈춘다(src/agent/sub-watch.ts). 0이면 끔. */
  delegate_stall_min: number;
  /** 하위 에이전트 하나의 전체 시간 상한(분). 넘으면 멈춘다. 0이면 끔. */
  delegate_max_min: number;
  /** 교훈이 실렸는데도 되풀이된 실패가 이 수 이상의 작업 · 대화에 걸쳤을 때만 가드 후보(lesson_guard)를 확인함에 올린다. 1이면 한 작업의 검토 회차들만으로도 올린다. */
  guard_min_tasks: number;
  /** 확인함 요청의 몫(user: 내가 정할 것 | agent: 에이전트가 처리할 수 있는 것)을 종류별로 덮어쓴다. 기본 {} — 표(src/core/inbox-owner.ts)대로. 검토자가 세운 "정할 일"은 review_decision. 사용자만 바꾼다. */
  inbox_owner: Record<string, OwnerOverride>;
  /** yolo 모드(src/core/yolo.ts): null이면 꺼짐(기본). 켜짐은 { since: ISO, until: ISO | null } — until이 null이면 끌 때까지, 지났으면 꺼진 것으로 읽는다. 사용자만 바꾼다. */
  yolo: { since: string; until: string | null } | null;
  /** 큐 멈춤(src/core/queue-pause.ts): null이면 돎(기본). 멈춤은 { since: ISO, actor: 처리자 이름표, reason: 사유 | null } — 엔진이 새 단계를 시작하지 않는다. 사용자 · 에이전트 모두 바꾼다(권한을 줄이는 쪽). */
  queue_pause: { since: string; actor: string; reason: string | null } | null;
  /** 대화의 되돌리기 스냅숏(src/core/checkpoints.ts): 켜면 대화 에이전트가 작업 폴더를 바꾸기 전에 요청마다 한 번 남긴다. 기본 꺼짐 — yolo인 대화는 이 값과 상관없이 남긴다. 사용자만 바꾼다. */
  checkpoints: boolean;
  /** 대화마다 남겨 둘 스냅숏 개수(1 ~ 1000). 넘으면 오래된 것부터 지운다. 기본 50. */
  checkpoint_max_count: number;
  /** 모든 대화의 스냅숏을 합친 전체 크기 상한(MB, 1 ~ 100000). 넘으면 모든 대화를 통틀어 오래된 것부터 지운다. 기본 1000. */
  checkpoint_max_mb: number;
  /** 스냅숏에 넣을 파일 하나의 크기 상한(MB, 1 ~ 1000). 넘는 파일은 건너뛰고 기록한다. 기본 20. */
  checkpoint_file_mb: number;
  /** 기본 위치(데이터 홈의 backups/)에 남겨 둘 백업 개수(1 ~ 1000, src/core/backup.ts). 넘으면 오래된 것부터 지운다. 기본 10. 사용자만 바꾼다. */
  backup_keep: number;
  /** 무조건 막는 명령 규칙(src/core/deny-rules.ts): 글롭 패턴 목록. 맞는 셸 명령은 승인 방식 · yolo와 상관없이 거부한다. 기본 []. 사용자만 바꾸고, 바꾸기는 deny-rules.ts의 함수로만 한다. */
  deny_commands: string[];
  /** 주소 차단의 차단 사이트(src/core/url-guard.ts): 정리된 도메인 목록 — 그 도메인과 하위 도메인으로는 대화 도구가 접속하지 않는다. 기본 []. 사용자만 바꾸고, 바꾸기는 deny-rules.ts의 함수로만 한다. */
  deny_sites: string[];
  /** 주소 차단에서 사설망 · 루프백 주소를 풀어 줄지(src/core/url-guard.ts). 기본 꺼짐 = 막음. 메타데이터 · 링크 로컬은 이 값과 상관없이 막는다. 사용자만 바꾼다. */
  url_allow_private: boolean;
  /** 스킬 자동 정리(src/core/skill-curator.ts): 켜면 iris serve가 주기마다 에이전트가 만든 스킬을 쓰임에 따라 묵힘 · 보관으로 옮긴다. 기본 켜짐. 사람이 부르는 미리 보기 · 돌리기는 이 값과 상관없이 된다. 사용자만 바꾼다. */
  skill_curate: boolean;
  /** 마지막으로 쓰인 뒤(한 번도 안 쓰였으면 만든 뒤) 이 날수가 지나면 묵힘(1 ~ 3650). 기본 14. 사용자만 바꾼다. */
  skill_stale_days: number;
  /** 이 날수가 지나면 보관(2 ~ 3650, 묵힘 날수보다 커야 한다). 기본 30. 사용자만 바꾼다. */
  skill_archive_days: number;
  /** 자동 정리를 도는 간격(일, 1 ~ 365). 기본 7. 사용자만 바꾼다. */
  skill_curate_every_days: number;
  /** 들어오는 웹훅(src/core/inbound-webhooks.ts)이 받는 본문의 최대 크기(바이트, 1024 ~ 10485760). 넘으면 413. 기본 1048576(1MB). 사용자만 바꾼다. */
  webhook_max_body_bytes: number;
  /** 들어오는 웹훅 받는 곳마다 분당 받는 횟수(1 ~ 1000). 넘으면 429. 서버 메모리에서 센다. 기본 30. 사용자만 바꾼다. */
  webhook_rate_per_min: number;
  /** 같은 배달 번호를 한 번만 처리하는 기간(분, 1 ~ 10080). 기본 60. 사용자만 바꾼다. */
  webhook_dedupe_min: number;
  /** 오래 조용한 실행 경고(src/core/quiet-run.ts): 큐 실행(작업 · 검증 · 검토)이 마지막 활동 뒤 이만큼(분, 0 ~ 1440) 조용하면 확인함에 에이전트 몫 항목(run_quiet)을 연다. 0이면 끔. 기본 20. */
  quiet_run_min: number;
  /** 고칠 영역이 겹쳐 기다리기 시작한 지 이만큼(분) 지나면 기다리지 않고 시작한다. 0이면 상한 없음. src/core/overlap.ts */
  overlap_wait_max_min: number;
  /** 같은 실행이 또 조용해졌을 때 다시 열기까지의 최소 간격(분, 0 ~ 1440 — 마지막으로 연 때부터). 기본 60. */
  quiet_run_repeat_min: number;
  /** 예약 연속 실패 시 자동 멈춤(src/core/schedules.ts noteScheduleTaskOutcome): 예약이 만든 작업이 이 횟수 연속 실패로 끝나면 예약을 끄고 확인함(schedule_auto_stopped)에 올린다(0 ~ 1000). 0이면 멈추지 않는다(세기는 늘 한다). 기본 3 — 지시서를 쓴 에이전트가 정한 값이다(사용자 결정 아님). */
  schedule_fail_stop: number;
}

/** 아래 셋의 기본값은 이 설정이 생기기 전 코드에 박혀 있던 값이다(기본값에서 동작이 바뀌지 않게). 범위는 지시서를 쓴 에이전트가 정한 값이다(사용자 결정 아님). */
export const DEFAULT_VERIFY_RETRY_MAX = 1;
export const DEFAULT_REVIEW_PARSE_RETRIES = 1;
export const DEFAULT_VERIFY_TIMEOUT_ASK_AT = 2;
/** 정수 설정의 범위 [최소, 최대]. */
const INT_RANGE = { verify_retry_max: [0, 5], review_parse_retries: [0, 5], verify_timeout_ask_at: [1, 10], repo_parallel: [0, 20], checkpoint_max_count: [1, 1000], checkpoint_max_mb: [1, 100000], checkpoint_file_mb: [1, 1000], backup_keep: [1, 1000], skill_stale_days: [1, 3650], skill_archive_days: [2, 3650], skill_curate_every_days: [1, 365], webhook_max_body_bytes: [1024, 10485760], webhook_rate_per_min: [1, 1000], webhook_dedupe_min: [1, 10080], quiet_run_min: [0, 1440], overlap_wait_max_min: [0, 1440], quiet_run_repeat_min: [0, 1440], schedule_fail_stop: [0, 1000] } as const;
/** 스킬 자동 정리 설정 — 사용자만 바꾼다(에이전트가 자기가 만든 스킬의 정리를 스스로 끄거나 바꾸지 못하게). 기본값은 지시서를 쓴 에이전트가 정한 값이다(사용자 결정 아님). */
export const SKILL_CURATE_KEYS = ['skill_curate', 'skill_stale_days', 'skill_archive_days', 'skill_curate_every_days'] as const;
/** 들어오는 웹훅의 한도 — 사용자만 바꾼다(밖에서 일을 시킬 수 있는 문의 한도를 에이전트가 넓히지 못하게). 기본값은 지시서를 쓴 에이전트가 정한 값이다(사용자 결정 아님). */
export const WEBHOOK_LIMIT_KEYS = ['webhook_max_body_bytes', 'webhook_rate_per_min', 'webhook_dedupe_min'] as const;
/** 되돌리기 스냅숏 설정 — 사용자만 바꾼다(에이전트가 스스로 안전망을 끄거나 넓히지 못하게). */
const CHECKPOINT_KEYS = ['checkpoints', 'checkpoint_max_count', 'checkpoint_max_mb', 'checkpoint_file_mb'] as const;
/** 백업 보관 개수의 기본값(src/core/backup.ts). 지시서를 쓴 에이전트가 정한 값이다(사용자 결정 아님). */
export const DEFAULT_BACKUP_KEEP = 10;

export const LEARNING_MODES = ['auto', 'propose', 'off'] as const;
const DEFAULTS: Settings = { max_parallel: 3, limit_wait_min: 15, learning: 'auto', search: 'auto', searxng_url: null, os_notify: 'inbox', media_url: null, mailbox_repo: null, mailbox_auto: true, mailbox_roster: true, mailbox_send: 'ask', calendar_sync_min: 10, calendar_default: null, mail_sync_min: 10, mail_recent_days: 30, mail_recent_count: 500, stale_inbox_min: 30, verify_parallel: 1, repo_parallel: 0, verify_retry_max: DEFAULT_VERIFY_RETRY_MAX, review_parse_retries: DEFAULT_REVIEW_PARSE_RETRIES, verify_timeout_ask_at: DEFAULT_VERIFY_TIMEOUT_ASK_AT, morning_brief: false, morning_brief_time: '08:00', morning_brief_until: '12:00', morning_brief_agent: false, calendar_conflicts: true, mail_todo_suggest: true, mail_todo_agent: false, assistant_profile: null, split_nudge_steps: 40, delegate_stall_min: 10, delegate_max_min: 60, guard_min_tasks: 2, inbox_owner: {}, yolo: null, queue_pause: null, checkpoints: false, checkpoint_max_count: 50, checkpoint_max_mb: 1000, checkpoint_file_mb: 20, backup_keep: DEFAULT_BACKUP_KEEP, deny_commands: [], deny_sites: [], url_allow_private: false, skill_curate: true, skill_stale_days: 14, skill_archive_days: 30, skill_curate_every_days: 7, webhook_max_body_bytes: 1048576, webhook_rate_per_min: 30, webhook_dedupe_min: 60, quiet_run_min: 20, overlap_wait_max_min: 30, quiet_run_repeat_min: 60, schedule_fail_stop: 3 };

export function getSettings(db: Db): Settings {
  const row = db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'settings'");
  return { ...DEFAULTS, ...parseJson<Partial<Settings>>(row?.value, {}) };
}

export function updateSettings(db: Db, patch: Partial<Settings>, actor: string): Settings {
  if (patch.inbox_owner !== undefined && !byUser(actor)) {
    throw new IrisError('forbidden', `확인함 몫 설정(inbox_owner)은 사용자만 바꿉니다(처리자: ${actor}). 사용자에게 바꿔 달라고 하세요 — 웹 설정 또는 iris settings --inbox-owner ... --as user.`, 403);
  }
  if (CHECKPOINT_KEYS.some((k) => patch[k] !== undefined) && !byUser(actor)) {
    throw new IrisError('forbidden', `되돌리기 스냅숏 설정(checkpoints · checkpoint_*)은 사용자만 바꿉니다(처리자: ${actor}). 사용자에게 바꿔 달라고 하세요.`, 403);
  }
  if (patch.backup_keep !== undefined && !byUser(actor)) {
    throw new IrisError('forbidden', `백업 보관 개수(backup_keep)는 사용자만 바꿉니다(처리자: ${actor}). 사용자에게 바꿔 달라고 하세요.`, 403);
  }
  if (SKILL_CURATE_KEYS.some((k) => patch[k] !== undefined) && !byUser(actor)) {
    throw new IrisError('forbidden', `스킬 자동 정리 설정(skill_curate · skill_*_days)은 사용자만 바꿉니다(처리자: ${actor || '(없음)'}). 사용자에게 바꿔 달라고 하세요.`, 403);
  }
  if (WEBHOOK_LIMIT_KEYS.some((k) => patch[k] !== undefined) && !byUser(actor)) {
    throw new IrisError('forbidden', `들어오는 웹훅 한도(webhook_*)는 사용자만 바꿉니다(처리자: ${actor || '(없음)'}). 사용자에게 바꿔 달라고 하세요.`, 403);
  }
  if (patch.yolo !== undefined) {
    // 켜고 끄기는 setYolo(src/core/yolo.ts) 한곳으로만 — 여기로 바꾸면 yolo 사건과 알림이 빠진다(PATCH /api/settings도 여기를 지난다).
    assertUserSetsYolo(actor);
    checkYolo(patch.yolo);
    throw new IrisError('bad_value', 'yolo는 설정으로 직접 바꾸지 않습니다 — 켜고 끄기는 iris yolo on [--min N] | off 로 하세요.');
  }
  if (patch.deny_commands !== undefined) {
    // 더하고 빼기는 addDenyRule · removeDenyRule(src/core/deny-rules.ts) 한곳으로만 — 여기로 바꾸면 사건(deny.rule_added · deny.rule_removed)이 빠진다.
    if (!byUser(actor)) throw new IrisError('forbidden', `막는 규칙(deny_commands)은 사용자만 더하고 뺍니다(처리자: ${actor || '(없음)'}). 에이전트는 스스로 규칙을 바꿀 수 없습니다 — 필요하면 사용자에게 말하세요.`, 403);
    throw new IrisError('bad_value', 'deny_commands는 설정으로 직접 바꾸지 않습니다 — iris deny add <패턴> | rm <번호> 로 하세요.');
  }
  if (patch.deny_sites !== undefined) {
    // 더하고 빼기는 addDenySite · removeDenySite(src/core/deny-rules.ts) 한곳으로만 — 여기로 바꾸면 사건(deny.site_added · deny.site_removed)이 빠진다.
    if (!byUser(actor)) throw new IrisError('forbidden', `차단 사이트(deny_sites)는 사용자만 더하고 뺍니다(처리자: ${actor || '(없음)'}). 에이전트는 스스로 규칙을 바꿀 수 없습니다 — 필요하면 사용자에게 말하세요.`, 403);
    throw new IrisError('bad_value', 'deny_sites는 설정으로 직접 바꾸지 않습니다 — iris deny site add <도메인> | rm <번호> 로 하세요.');
  }
  if (patch.url_allow_private !== undefined && !byUser(actor)) {
    throw new IrisError('forbidden', `사설망 · 루프백 접속 풀기(url_allow_private)는 사용자만 바꿉니다(처리자: ${actor || '(없음)'}). 에이전트는 스스로 주소 차단을 풀 수 없습니다 — 필요하면 사용자에게 말하세요.`, 403);
  }
  if (patch.queue_pause !== undefined) {
    // 멈추고 재개하기는 pauseQueue · resumeQueue(src/core/queue-pause.ts) 한곳으로만 — 여기로 바꾸면 사건(queue.paused · queue.resumed)이 빠진다.
    throw new IrisError('bad_value', 'queue_pause는 설정으로 직접 바꾸지 않습니다 — iris queue pause [--reason <글>] | resume 으로 하세요.');
  }
  const before = getSettings(db);
  const next = { ...before };
  if (patch.inbox_owner !== undefined) next.inbox_owner = checkInboxOwner(patch.inbox_owner);
  const MAX: Record<string, number> = { max_parallel: 16, verify_parallel: 16, mail_recent_days: 3650, mail_recent_count: 5000 };
  for (const k of ['max_parallel', 'verify_parallel', 'limit_wait_min', 'calendar_sync_min', 'mail_sync_min', 'mail_recent_days', 'mail_recent_count'] as const) {
    if (patch[k] === undefined) continue;
    const n = Number(patch[k]);
    if (!Number.isInteger(n) || n < 1 || n > (MAX[k] ?? 1440)) throw new IrisError('bad_value', `${k} 값이 올바르지 않습니다: ${patch[k]}`);
    next[k] = n;
  }
  for (const k of Object.keys(INT_RANGE) as (keyof typeof INT_RANGE)[]) {
    if (patch[k] === undefined) continue;
    const [lo, hi] = INT_RANGE[k];
    const raw: unknown = patch[k];
    // null · 빈 글 · 참거짓이 Number()로 0 · 1이 되어 지나가지 않게 숫자와 숫자 글만 받는다.
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
    if (!Number.isInteger(n) || n < lo || n > hi) throw new IrisError('bad_value', `${k} 값은 ${lo}~${hi} 사이의 정수여야 합니다: ${patch[k]}`);
    next[k] = n;
  }
  if ((patch.skill_stale_days !== undefined || patch.skill_archive_days !== undefined) && next.skill_archive_days <= next.skill_stale_days) {
    throw new IrisError('bad_value', `보관 날수(skill_archive_days ${next.skill_archive_days})는 묵힘 날수(skill_stale_days ${next.skill_stale_days})보다 커야 합니다.`);
  }
  if (patch.stale_inbox_min !== undefined) {
    const n = Number(patch.stale_inbox_min);
    if (!Number.isInteger(n) || n < 0 || n > 1440) throw new IrisError('bad_value', `stale_inbox_min 값은 0~1440 사이의 정수여야 합니다(0이면 끔): ${patch.stale_inbox_min}`);
    next.stale_inbox_min = n;
  }
  if (patch.split_nudge_steps !== undefined) {
    const n = Number(patch.split_nudge_steps);
    if (!Number.isInteger(n) || n < 0 || n > 1000) throw new IrisError('bad_value', `split_nudge_steps 값은 0~1000 사이의 정수여야 합니다(0이면 끔): ${patch.split_nudge_steps}`);
    next.split_nudge_steps = n;
  }
  for (const k of ['delegate_stall_min', 'delegate_max_min'] as const) {
    if (patch[k] === undefined) continue;
    const n = Number(patch[k]);
    if (!Number.isInteger(n) || n < 0 || n > 1440) throw new IrisError('bad_value', `${k} 값은 0~1440 사이의 정수여야 합니다(분, 0이면 끔): ${patch[k]}`);
    next[k] = n;
  }
  if (patch.guard_min_tasks !== undefined) {
    const n = Number(patch.guard_min_tasks);
    if (!Number.isInteger(n) || n < 1 || n > 100) throw new IrisError('bad_value', `guard_min_tasks 값은 1~100 사이의 정수여야 합니다(1이면 한 작업만으로도 가드 후보를 올림): ${patch.guard_min_tasks}`);
    next.guard_min_tasks = n;
  }
  if (patch.learning !== undefined) {
    if (!LEARNING_MODES.includes(patch.learning)) throw new IrisError('bad_value', `learning 값은 ${LEARNING_MODES.join(' | ')} 중 하나여야 합니다.`);
    next.learning = patch.learning;
  }
  if (patch.search !== undefined) {
    if (patch.search !== 'auto' && patch.search !== 'off') throw new IrisError('bad_value', 'search 값은 auto | off 중 하나여야 합니다.');
    next.search = patch.search;
  }
  if (patch.os_notify !== undefined) {
    if (!['off', 'inbox', 'all'].includes(patch.os_notify)) throw new IrisError('bad_value', 'os_notify 값은 off | inbox | all 중 하나여야 합니다.');
    next.os_notify = patch.os_notify;
  }
  if (patch.searxng_url !== undefined) {
    const u = patch.searxng_url ? String(patch.searxng_url).trim().replace(/\/+$/, '') : null;
    if (u && !/^https?:\/\//.test(u)) throw new IrisError('bad_value', '검색 서버 주소는 http(s) 주소여야 합니다.');
    next.searxng_url = u;
  }
  if (patch.media_url !== undefined) {
    const u = patch.media_url ? String(patch.media_url).trim() : '';
    if (!u) next.media_url = null;
    else {
      // 이 컴퓨터 자신의 주소만 받는다(지시문이 밖으로 나가지 않게).
      const h = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/.exec(u);
      if (!h) throw new IrisError('bad_value', '생성 서버는 이 컴퓨터에서 도는 것만 쓸 수 있습니다. http://127.0.0.1:11234 같은 주소를 적으세요.');
      next.media_url = u.replace(/\/+$/, '');
    }
  }
  if (patch.mailbox_repo !== undefined) {
    const p = patch.mailbox_repo ? String(patch.mailbox_repo).trim().replace(/\/+$/, '') : '';
    if (!p) next.mailbox_repo = null;
    else {
      if (!isAbsolute(p)) throw new IrisError('bad_value', '우편함 폴더는 전체 경로로 적으세요(예: /Users/me/pickle-claude-bridge).');
      if (!existsSync(join(p, '.git'))) throw new IrisError('bad_value', `깃 저장소가 아닙니다: ${p}. 우편함 저장소를 먼저 이 컴퓨터에 받아 두세요(git clone).`);
      const real = realpathSync(p);
      if (real === realpathSync(db.home) || real.startsWith(`${realpathSync(db.home)}/`)) throw new IrisError('bad_value', '하네스의 데이터 폴더 안은 우편함으로 쓸 수 없습니다.');
      next.mailbox_repo = real;
    }
  }
  for (const k of ['mailbox_auto', 'mailbox_roster'] as const) {
    if (patch[k] === undefined) continue;
    if (typeof patch[k] !== 'boolean') throw new IrisError('bad_value', `${k} 값은 true | false 중 하나여야 합니다.`);
    next[k] = patch[k];
  }
  if (patch.mailbox_send !== undefined) {
    if (patch.mailbox_send !== 'ask' && patch.mailbox_send !== 'auto') throw new IrisError('bad_value', 'mailbox_send 값은 ask | auto 중 하나여야 합니다.');
    next.mailbox_send = patch.mailbox_send;
  }
  if (patch.calendar_default !== undefined) {
    const id = patch.calendar_default ? String(patch.calendar_default).trim() : '';
    if (!id) next.calendar_default = null;
    else {
      const c = db.get('SELECT id, name, read_only FROM calendars WHERE id = ?', id);
      if (!c) throw new IrisError('bad_value', `기본 캘린더로 둘 캘린더를 찾을 수 없습니다: ${id}. 목록: iris calendar list`);
      if (c.read_only) throw new IrisError('bad_value', `"${c.name}"은(는) 읽기 전용 캘린더라 기본 캘린더로 둘 수 없습니다.`);
      next.calendar_default = c.id;
    }
  }
  for (const k of ['morning_brief', 'morning_brief_agent', 'calendar_conflicts', 'mail_todo_suggest', 'mail_todo_agent', 'checkpoints', 'url_allow_private', 'skill_curate'] as const) {
    if (patch[k] === undefined) continue;
    if (typeof patch[k] !== 'boolean') throw new IrisError('bad_value', `${k} 값은 true | false 중 하나여야 합니다.`);
    next[k] = patch[k];
  }
  for (const k of ['morning_brief_time', 'morning_brief_until'] as const) {
    if (patch[k] === undefined) continue;
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(patch[k] ?? '').trim());
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new IrisError('bad_value', `${k} 값은 HH:MM 꼴의 시각이어야 합니다(예: 08:00): ${patch[k]}`);
    next[k] = `${m[1]!.padStart(2, '0')}:${m[2]}`;
  }
  if ((patch.morning_brief_time !== undefined || patch.morning_brief_until !== undefined) && next.morning_brief_time >= next.morning_brief_until) {
    throw new IrisError('bad_value', `아침 요약 시각(${next.morning_brief_time})이 "늦으면 보내지 않는" 시각(${next.morning_brief_until})보다 늦거나 같습니다. 요약 시각을 앞당기거나 morning_brief_until을 늦추세요.`);
  }
  if (patch.assistant_profile !== undefined) {
    const ref = patch.assistant_profile ? String(patch.assistant_profile).trim() : '';
    if (!ref) next.assistant_profile = null;
    else {
      const p = db.get('SELECT id, name, runner FROM profiles WHERE id = ? OR name = ?', ref, ref);
      if (!p) throw new IrisError('bad_value', `도우미로 쓸 프로필을 찾을 수 없습니다: ${ref}. 목록: iris profile list`);
      if (p.runner !== 'native') throw new IrisError('bad_value', `도우미 프로필은 native 실행기여야 합니다(모델을 직접 부른다): ${p.name}은(는) ${p.runner}`);
      next.assistant_profile = p.id;
    }
  }
  if (JSON.stringify(before) === JSON.stringify(next)) return before;
  db.run("INSERT INTO meta (key, value) VALUES ('settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(next));
  emit(db, { type: 'settings.updated', actor, message: `설정 변경: ${JSON.stringify(patch)}`, data: { from: before, to: next } });
  return next;
}

/** inbox_owner 값 검사: { 종류: 'user' | 'agent' }. 종류는 몫 표에 있는 것만(알림 제외, "정할 일"은 review_decision). */
function checkInboxOwner(v: unknown): Record<string, OwnerOverride> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new IrisError('bad_value', 'inbox_owner 값은 { 종류: "user" | "agent" } 꼴이어야 합니다.');
  const out: Record<string, OwnerOverride> = {};
  for (const [k, o] of Object.entries(v as Record<string, unknown>)) {
    if (!OVERRIDABLE_KINDS.includes(k)) throw new IrisError('bad_value', `inbox_owner에 둘 수 없는 종류입니다: ${k}. 둘 수 있는 것: ${OVERRIDABLE_KINDS.join(', ')}`);
    if (o !== 'user' && o !== 'agent') throw new IrisError('bad_value', `inbox_owner.${k} 값은 user | agent 중 하나여야 합니다: ${String(o)}`);
    out[k] = o;
  }
  return out;
}

/** yolo 값을 그대로 쓴다 — setYolo · checkYoloExpiry(src/core/yolo.ts)만 부른다(처리자 검사 · 사건은 그쪽이 맡는다). */
export function writeYoloSetting(db: Db, v: Settings['yolo']): void {
  db.run("INSERT INTO meta (key, value) VALUES ('settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify({ ...getSettings(db), yolo: checkYolo(v) }));
}

/** 막는 규칙 목록을 그대로 쓴다 — addDenyRule · removeDenyRule(src/core/deny-rules.ts)만 부른다(처리자 검사 · 사건은 그쪽이 맡는다). */
export function writeDenyCommandsSetting(db: Db, v: string[]): void {
  db.run("INSERT INTO meta (key, value) VALUES ('settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify({ ...getSettings(db), deny_commands: v }));
}

/** 차단 사이트 목록을 그대로 쓴다 — addDenySite · removeDenySite(src/core/deny-rules.ts)만 부른다(처리자 검사 · 사건은 그쪽이 맡는다). */
export function writeDenySitesSetting(db: Db, v: string[]): void {
  db.run("INSERT INTO meta (key, value) VALUES ('settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify({ ...getSettings(db), deny_sites: v }));
}

/** 큐 멈춤 값을 그대로 쓴다 — pauseQueue · resumeQueue(src/core/queue-pause.ts)만 부른다(사건은 그쪽이 맡는다). */
export function writeQueuePauseSetting(db: Db, v: Settings['queue_pause']): void {
  db.run("INSERT INTO meta (key, value) VALUES ('settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify({ ...getSettings(db), queue_pause: v }));
}

/** yolo 값 검사: null(꺼짐) 또는 { since: ISO, until: ISO | null }. */
function checkYolo(v: unknown): Settings['yolo'] {
  if (v === null) return null;
  const iso = (x: unknown) => typeof x === 'string' && !Number.isNaN(Date.parse(x));
  const o = v as { since?: unknown; until?: unknown };
  if (!v || typeof v !== 'object' || Array.isArray(v) || !iso(o.since) || !(o.until === null || iso(o.until))) {
    throw new IrisError('bad_value', 'yolo 값은 null 또는 { since: ISO 시각, until: ISO 시각 | null } 꼴이어야 합니다 — 켜고 끄기는 iris yolo on | off 로 하세요.');
  }
  return { since: String(o.since), until: o.until === null ? null : String(o.until) };
}

// ───────────────────────── 엔진 단일 실행 잠금 ─────────────────────────

export interface EngineLock {
  owner: string;
  pid: number;
  heartbeat: number;
  started_at: number;
  version: string;
  active: string[];
}

export const LOCK_STALE_MS = 15_000;

export function readEngineLock(db: Db): EngineLock | null {
  const row = db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'engine_lock'");
  return row ? parseJson<EngineLock | null>(row.value, null) : null;
}

export function writeEngineLock(db: Db, lock: EngineLock | null): void {
  if (lock === null) db.run("DELETE FROM meta WHERE key = 'engine_lock'");
  else db.run("INSERT INTO meta (key, value) VALUES ('engine_lock', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(lock));
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** 엔진이 지금 실제로 돌고 있는지. 잠금 기록이 남아 있어도 프로세스가 없으면 꺼진 것으로 본다. */
export function engineStatus(db: Db): Row {
  const lock = readEngineLock(db);
  const alive = lock !== null && now() - lock.heartbeat < LOCK_STALE_MS && pidAlive(lock.pid);
  return { running: alive, pid: alive ? lock!.pid : null, started_at: alive ? lock!.started_at : null, heartbeat: lock?.heartbeat ?? null, active: alive ? lock!.active : [], version: alive ? lock!.version : null };
}

// ───────────────────────── 실행 중 버전 ─────────────────────────

let cachedVersion: string | null = null;

/** 프로세스가 시작될 때 읽은 버전(패키지 버전+커밋). 화면에 그대로 보여 준다(H-29). */
export function appVersion(): string {
  if (cachedVersion) return cachedVersion;
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  let v = '0.0.0';
  try {
    v = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  } catch {}
  const r = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' });
  const dirty = spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' });
  cachedVersion = r.status === 0 ? `${v}+${r.stdout.trim()}${dirty.stdout?.trim() ? '-dirty' : ''}` : v;
  return cachedVersion;
}
