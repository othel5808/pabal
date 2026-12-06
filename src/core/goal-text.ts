// 지속 목표(/goal)의 사람에게 보이는 글. iris chat(src/cli/chat.ts)과 웹 입력칸 · 대화 화면(web/src/chatGoal.ts)이 같이 쓴다 —
// 같은 명령에 같은 문구가 나오게. Node 모듈을 가져오지 않는다(웹이 그대로 묶는다). 목표 상태의 정본은 src/core/goal.ts goalState.
import type { GoalView } from './goal.ts';

export type { GoalView };

export const GOAL_VERDICT_LABEL: Record<'done' | 'not_done' | 'ask', string> = { done: '끝남', not_done: '안 끝남', ask: '물어야 함' };

/** 글을 한 줄로 줄인다(넘치면 …). */
export function goalClip(text: string, max: number): string {
  const t = [...text.replace(/\s+/g, ' ').trim()];
  return t.length > max ? `${t.slice(0, max).join('')}…` : t.join('');
}

/** 목표를 세운 뒤 쓴 토큰. 사용량을 알려 주지 않는 실행기(CLI 실행기 — cliRunner에 이름)면 그렇다고 적는다.
 *  CLI 실행기 대화에서 실행기 요청의 사용량이 하나도 읽히지 않았으면(판정 호출만 있거나 빈 사용량이 섞임) 판정 호출의 토큰을 전체처럼 보이지 않는다. */
export function goalTokensText(g: Pick<GoalView, 'calls' | 'tokens' | 'tokens_known' | 'judge_tokens' | 'judge_calls'>, cliRunner: string | null): string {
  if (cliRunner && (!g.tokens_known || g.calls - g.judge_calls === 0)) {
    return `읽지 못함 — ${cliRunner} 실행기는 사용량을 알려 주지 않습니다${g.judge_calls ? ` (판정 호출 ${g.judge_calls}번의 ${g.judge_tokens.toLocaleString('en-US')}만 읽음)` : ''}`;
  }
  if (!g.calls) return '0';
  const n = g.tokens.toLocaleString('en-US');
  return g.tokens_known ? `${n} (모델 호출 ${g.calls}번)` : `${n} 이상 — 사용량을 알려 주지 않는 실행기 호출이 섞여 읽을 수 있었던 것만 셌습니다`;
}

/** 마지막 판정 한 줄(판정 · 까닭 · 남은 일). 아직 없으면 "아직 없음". */
export function goalLastText(g: Pick<GoalView, 'last_verdict' | 'last_reason' | 'last_remaining'>): string {
  if (g.last_verdict === null) return '아직 없음';
  return `${g.last_verdict === 'unreadable' ? '읽지 못함' : GOAL_VERDICT_LABEL[g.last_verdict]} — ${g.last_reason ?? ''}${g.last_remaining ? ` (남은 일: ${g.last_remaining})` : ''}`;
}

/** 상태 한마디: 켜짐(판정 대기 · 계정 대기) · 멈춤(까닭) · 꺼짐. */
export function goalStatusText(g: Pick<GoalView, 'status' | 'waiting' | 'pending' | 'stop_reason'>): string {
  return g.status === 'on' ? `켜짐${g.waiting ? ` — 판정이 계정을 기다림: ${g.waiting}` : g.pending ? ' — 판정 기다리는 중' : ''}`
    : g.status === 'paused' ? `멈춤 — ${g.stop_reason ?? '까닭 없음'}`
    : '꺼짐';
}

/** /goal(값 없음): 목표 글 · 상태 · 이어 간 횟수 / 상한 · 마지막 판정과 까닭 · 쓴 토큰 · 바꾸는 법. */
export function goalShowText(g: GoalView, cliRunner: string | null): string {
  return [
    `지속 목표: ${g.text}`,
    `상태: ${goalStatusText(g)}`,
    `자동 이어 가기: ${g.used} / ${g.max}번`,
    `마지막 판정: ${goalLastText(g)}`,
    `쓴 토큰: ${goalTokensText(g, cliRunner)} — 목표를 세운 뒤 이 대화의 모델 호출(판정 포함)`,
    g.status === 'on' ? '바꾸기: /goal <글> · 상한: /goal --max <N> · 끄기: /goal off' : '다시 켜기: /goal <글> · 상한: /goal --max <N>',
  ].join('\n');
}

/** 목표가 없을 때 /goal(보기)의 글. */
export const GOAL_NONE_TEXT = '이 대화에 목표가 없습니다. 세우기: /goal <글> (상한을 함께: /goal --max <N> <글>)';
/** 목표가 없을 때 /goal off의 글. */
export const GOAL_OFF_NONE_TEXT = '이 대화에 목표가 없습니다.';
/** 아직 대화가 없을 때(초안) /goal · /goal off · /goal --max N의 글. /goal <글>은 대화를 만들고 세운다. */
export const GOAL_NO_SESSION_TEXT = '아직 대화가 없습니다. /goal <글>로 목표를 세우면 대화를 만들고 바로 시작합니다.';

/** 멈추는 법: CLI는 Ctrl+C, 웹은 멈춤 단추. */
export type GoalStopKey = 'Ctrl+C' | '멈춤 단추';

/** /goal <글>의 결과. started: 시작 요청을 넣었나(쉬던 대화) — 아니면 도는 요청이 끝날 때 판정한다. */
export function goalSetText(g: Pick<GoalView, 'max' | 'text'>, started: boolean, stopKey: GoalStopKey): string {
  return `지속 목표 세움(자동 이어 가기 상한 ${g.max}번): ${goalClip(g.text, 120)}\n${started ? `지금 시작합니다 — 답이 끝날 때마다 판정하고, 안 끝났으면 스스로 이어 보냅니다. 멈춤: ${stopKey} · 끄기: /goal off` : '지금 도는 요청이 끝나면 판정합니다.'}`;
}

/** /goal off의 결과. running: 끌 때 목표의 자동 요청이 돌고 있었나(그것은 끝까지 돈다). */
export function goalOffText(running: boolean, stopKey: GoalStopKey): string {
  return `지속 목표 끔 — 자동으로 이어 가지 않습니다.${running ? ` 지금 도는 자동 요청은 끝까지 돕니다(바로 멈추려면 ${stopKey}).` : ''}`;
}

/** /goal --max N의 결과. before: 바꾸기 전 상한. */
export function goalMaxText(before: number | undefined, g: Pick<GoalView, 'max' | 'used'>): string {
  return before === g.max ? `상한: 이미 ${g.max}번` : `지속 목표의 자동 이어 가기 상한 ${before} → ${g.max}번 (이어 간 횟수 ${g.used})`;
}
