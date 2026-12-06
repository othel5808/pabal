// 도구 승인 판정. 규칙 문서가 아니라 여기서 강제한다(X8).
import type { Db } from '../core/db.ts';
import { getSession, patchSession } from '../core/sessions.ts';
import type { ActionKind } from './tools.ts';
import { denyRuleReason, type DenyHit } from '../core/deny-rules.ts';

export type Decision = { action: 'allow' } | { action: 'ask'; reason: string } | { action: 'deny'; reason: string };

export const MODE_LABEL: Record<string, string> = {
  plan: '계획(읽기만)',
  ask: '묻기(쓰기·실행마다 승인)',
  edit: '수정 자동(파일 수정은 자동, 실행은 승인)',
  auto: '자동(실행까지 자동, 외부·파괴적 동작만 승인)',
};

export interface DecideInput {
  mode: string;
  /** 사용자가 지켜보지 않는 실행(큐 작업·리뷰). 물을 수 없으므로 "묻기"는 "거부"가 된다. */
  unattended: boolean;
  tool: string;
  kind: ActionKind;
  /** 작업 폴더 밖 경로를 건드리면 그 경로. */
  outside?: string;
  /** 하네스 자신의 데이터 홈을 건드리는지. */
  touchesHome: boolean;
  /** 이 세션에서 사용자가 "항상 허용"한 것들. */
  allow: string[];
  /** 외부·파괴적 동작의 "항상 허용"은 같은 명령에만 적용된다. */
  exact: string;
  /** 자동으로 바꾸지 않는 경로(git 내부 · 셸/도구 설정 · 자격 파일 — 작업 폴더 밖의 것 포함)를 바꾸면 그 경로. tools.ts의 guardedPath · commandGuard가 정한다. */
  guarded?: string;
  /** 승인 방식 · 허용 기억과 상관없이 막는 명령(키체인 읽기, 연결 계정을 바꾸는 iris connect). tools.ts의 shellBlocked가 정한다. */
  blocked?: string;
  /**
   * 대화의 yolo가 실제로 적용되는가(core/handoff.ts effectiveYolo — 켜져 있고 · 지켜보는 사용자가 있고 · 사용자가 넣은 요청일 때).
   * 참이면 쓰기 · 실행 · 네트워크 · 되돌리기 어려운 동작 · 작업 폴더 밖 읽기와 쓰기를 묻지 않는다(계획 방식이어도).
   * 그대로인 것: blocked는 막고, 외부 동작은 묻고, 보호 경로는 건별로 묻는다. unattended면 적용하지 않는다.
   * 데이터 홈은 개발 중에는 막지 않는다(YOLO_ALLOWS_DATA_HOME — 정식 버전에서 다시 막는다).
   */
  yolo?: boolean;
  /**
   * 셸 명령이 사용자가 적어 둔 막는 규칙(src/core/deny-rules.ts)에 걸리면 그 규칙(번호 · 패턴).
   * 걸리면 무엇보다 먼저 거부한다 — 승인 방식 · yolo · 허용 기억 · unattended와 상관없이. 채우는 곳: loop.ts(native 셸 도구) · cli-approve.ts(승인 다리).
   */
  denyRule?: DenyHit;
}

/**
 * 개발 중에만 — 정식 버전에서 false로(사용자 결정 2026-12-05: "\"Iris 데이터 폴더는 yolo에서도 막는다\"는 요구를 개발 중에는 빼줘. … 정식버전이 되면 추가하자.").
 * true: yolo가 실제로 적용되는 대화(지켜보는 사용자가 있고 · 사용자가 넣은 요청)에서는 데이터 홈을 건드리는 도구 호출을 막지 않고 묻지도 않는다.
 * false: 앞 묶음의 동작 — yolo에서도 데이터 홈은 막는다. yolo가 아닌 세션 · unattended · 사용자가 아닌 곳에서 온 요청은 값과 상관없이 막는다.
 * 이 값을 바꾸면 알리는 글도 따라 바뀐다(system.ts YOLO_LINE · main.ts 도움말). 웹(web/src/chatYolo.ts · pages/Chat.tsx)과 README는 손으로 맞춘다 — docs/HANDOFF.md "정식 버전 전에 되돌릴 것".
 */
export const YOLO_ALLOWS_DATA_HOME = true;

let yoloAllowsDataHome = YOLO_ALLOWS_DATA_HOME;
/** @internal 시험 전용: 두 값을 모두 시험하려고 잠시 바꾼다. 되돌리는 함수를 돌려준다. */
export function setYoloAllowsDataHomeForTest(v: boolean): () => void {
  const prev = yoloAllowsDataHome;
  yoloAllowsDataHome = v;
  return () => { yoloAllowsDataHome = prev; };
}

/** "이 세션에서 계속 허용"으로 기억할 열쇠. 외부·파괴적 동작과 보호 경로는 똑같은 호출에만 적용된다. */
export const allowKey = (tool: string, kind: ActionKind, exact: string, guarded = false): string => (guarded || kind === 'external' || kind === 'destructive' ? `exact:${exact}` : kind === 'network' ? 'kind:network' : `kind:${tool}:${kind}`);

export function decide(i: DecideInput): Decision {
  // 사용자가 정한 막는 규칙: 어느 경우에도 맨 앞에서 거부한다. 이유 글에는 패턴 · 번호만(명령 원문은 넣지 않는다).
  if (i.denyRule) return { action: 'deny', reason: denyRuleReason(i.denyRule) };
  // 데이터 홈: 개발 중에는 yolo가 실제로 적용될 때만 풀린다(YOLO_ALLOWS_DATA_HOME). 풀리면 아래 yolo 갈래가 다른 동작처럼 판정한다.
  if (i.touchesHome && !(yoloAllowsDataHome && i.yolo && !i.unattended)) return { action: 'deny', reason: '하네스의 데이터 폴더는 에이전트가 읽거나 쓸 수 없습니다.' };
  if (i.blocked?.startsWith('iris connect')) return { action: 'deny', reason: `연결 계정의 추가 · 로그인 · 로그아웃은 사용자가 화면이나 터미널에서 직접 합니다(${i.blocked} — 에이전트에게는 승인 방식과 상관없이 막혀 있습니다). 보기(iris connect list · show)와 접속 시험(iris connect test)은 됩니다.` };
  if (i.blocked) return { action: 'deny', reason: `키체인의 비밀값을 읽는 명령(${i.blocked})은 에이전트에게 막혀 있습니다(승인 방식과 상관없이). 연결 계정의 비밀값은 Iris만 다룹니다.` };
  const ask = (reason: string): Decision => (i.unattended ? { action: 'deny', reason: `${reason} — 지켜보는 사용자가 없는 실행이라 승인을 받을 수 없어 막았습니다.` } : { action: 'ask', reason });
  const remembered = i.allow.includes(allowKey(i.tool, i.kind, i.exact));

  // yolo: 위의 막는 것은 지난 뒤다. 외부 동작 · 보호 경로만 지금처럼 묻고 나머지는 허용한다.
  // 보호 경로를 먼저 본다 — 되돌리기 어려운 명령이나 밖 쓰기가 보호 경로를 건드려도 건별로 묻게.
  if (i.yolo && !i.unattended) {
    if (i.kind === 'read') return { action: 'allow' };
    if (i.kind === 'external') return remembered ? { action: 'allow' } : ask('외부에 공개하거나 외부 시스템을 바꾸는 동작입니다(yolo에서도 묻습니다)');
    if (i.guarded) return i.allow.includes(`exact:${i.exact}`) ? { action: 'allow' } : ask(`보호 경로를 바꾸려 합니다: ${i.guarded} (git 내부 · 셸/도구 설정 · 자격 파일은 yolo에서도 확인합니다)`);
    return { action: 'allow' };
  }

  if (i.kind === 'read') {
    if (!i.outside) return { action: 'allow' };
    return i.allow.includes('kind:outside-read') ? { action: 'allow' } : ask(`작업 폴더 밖을 읽으려 합니다: ${i.outside}`);
  }
  if (i.mode === 'plan') return { action: 'deny', reason: '계획 모드에서는 읽기만 할 수 있습니다. 바꾸려는 내용을 계획으로 설명하세요.' };
  if (i.kind === 'external') return remembered ? { action: 'allow' } : ask('외부에 공개하거나 외부 시스템을 바꾸는 동작입니다');
  if (i.kind === 'destructive') return remembered ? { action: 'allow' } : ask('되돌리기 어려운 동작입니다');
  if (i.outside) return ask(`작업 폴더 밖에 쓰려 합니다: ${i.outside}`);
  // 보호 경로: 승인 방식이 수정 자동 · 자동이어도, 같은 종류를 계속 허용해 뒀어도 건별로 확인한다.
  // 여기를 바꾸면 다음 명령·다음 커밋·다음 세션에서 코드가 실행되거나 자격이 새어 나갈 수 있어서다.
  if (i.guarded) return i.allow.includes(`exact:${i.exact}`) ? { action: 'allow' } : ask(`보호 경로를 바꾸려 합니다: ${i.guarded} (git 내부 · 셸/도구 설정 · 자격 파일은 승인 방식과 상관없이 확인합니다)`);
  if (remembered) return { action: 'allow' };
  if (i.kind === 'write') return i.mode === 'ask' ? ask('파일을 바꿉니다') : { action: 'allow' };
  if (i.kind === 'network') return i.mode === 'ask' ? ask('외부 주소를 읽습니다') : { action: 'allow' };
  // exec
  return i.mode === 'auto' ? { action: 'allow' } : ask('명령을 실행합니다');
}

// ───────────────────────── 거부 누적 차단기 ─────────────────────────

/** 한 요청에서 승인되지 않은 동작이 이만큼 이어지면(또는 모두 합쳐 이만큼이면) 도구 쓰기를 멈추고 보고하게 한다. */
export const DENY_STREAK_LIMIT = 3;
export const DENY_TOTAL_LIMIT = 20;

export const breakerText = (streak: number, total: number): string =>
  `승인되지 않은 동작이 ${streak >= DENY_STREAK_LIMIT ? `연속 ${streak}번` : `이번 요청에서 ${total}번`} 나왔습니다. 같은 일을 다른 방법으로 다시 시도하지 마세요. 도구를 더 쓰지 말고 다음을 보고하고 끝내세요: ① 하려던 일 ② 막힌 동작과 이유 ③ 사용자가 정해 줘야 할 것.`;

/**
 * 판정 하나를 이번 요청의 기록에 더한다. 허용되면 연속 횟수가 0으로 돌아간다.
 * 한도에 닿으면 차단기가 올라가고(tripped), 그 요청이 끝날 때까지 내려오지 않는다 — 요청마다 상태(state.turn)가 새로 만들어지며 풀린다.
 */
export function noteDecision(db: Db, sessionId: string, denied: boolean): { streak: number; total: number; tripped: boolean } {
  const s = getSession(db, sessionId);
  const t = { ...(s.state.turn ?? {}) };
  const streak = denied ? Number(t.deny_streak ?? 0) + 1 : 0;
  const total = Number(t.denies ?? 0) + (denied ? 1 : 0);
  const tripped = Boolean(t.breaker) || streak >= DENY_STREAK_LIMIT || total >= DENY_TOTAL_LIMIT;
  if (denied || t.deny_streak) patchSession(db, sessionId, { state: { ...s.state, turn: { ...t, deny_streak: streak, denies: total, breaker: tripped } } });
  return { streak, total, tripped };
}

export const breakerTripped = (db: Db, sessionId: string): boolean => Boolean(getSession(db, sessionId).state.turn?.breaker);
