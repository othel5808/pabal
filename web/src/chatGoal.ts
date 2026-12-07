// 대화의 지속 목표(/goal) 3/3 웹: 입력칸 /goal의 요청 · 결과 줄, 대화 화면 위쪽 표시, 기록 속 목표 줄. 화면 없이 시험한다(test/goal-web.test.ts).
// 판정 · 이어 가기의 정본은 서버(src/core/goal.ts)이고, 글은 iris chat과 같은 것(src/core/goal-text.ts)을 쓴다 — 멈추는 법만 "멈춤 단추".
import type {ChatCommand} from '../../src/core/chat-commands.ts';
import {GOAL_NONE_TEXT, GOAL_OFF_NONE_TEXT, GOAL_VERDICT_LABEL, goalClip, goalLastText, goalMaxText, goalOffText, goalSetText, goalShowText, goalTokensText, type GoalView} from '../../src/core/goal-text.ts';

export type {GoalView};
export type GoalCommand = Extract<ChatCommand, {type: 'goal'}>;
export const GOAL_STOP_KEY = '멈춤 단추' as const;

/** 실행기 이름 → 사용량을 못 읽는 CLI 실행기면 그 이름(native는 null). */
export const goalCliRunner = (runner: string | null | undefined): string | null => (runner && runner !== 'native' ? runner : null);

/** 입력칸 /goal 하나 → 보낼 요청. 보기는 GET, 세우기 · 상한은 POST …/goal, 끄기는 POST …/goal/off(쓰기는 모두 같은 출처에서만 — 서버 originRequired). */
export function goalRequest(sid: string, cmd: GoalCommand): {method: 'GET' | 'POST'; path: string; body?: {text?: string; max?: number}} {
  const base = `/api/sessions/${encodeURIComponent(sid)}/goal`;
  if (cmd.action === 'show') return {method: 'GET', path: base};
  if (cmd.action === 'off') return {method: 'POST', path: `${base}/off`, body: {}};
  if (cmd.action === 'max') return {method: 'POST', path: base, body: {max: cmd.max!}};
  return {method: 'POST', path: base, body: {text: cmd.text!, ...(cmd.max !== null ? {max: cmd.max} : {})}};
}

/** 서버 응답(POST …/goal · …/goal/off · …/goal/resume · GET …/goal). */
export interface GoalResponse {
  goal: GoalView | null;
  /** 세우기 · 다시 켜기: 시작 요청을 넣었나(쉬던 대화). */
  started?: boolean;
  /** 상한 바꾸기: 바꾸기 전 상한. */
  before?: number;
  /** 끄기: 끌 때 목표의 자동 요청이 돌고 있었나. */
  running?: boolean;
  /** 보기: 이 대화의 실행기. */
  runner?: string | null;
}

/** /goal 결과 한 줄(iris chat과 같은 글). */
export function goalResultText(cmd: GoalCommand, res: GoalResponse): string {
  if (cmd.action === 'show') return res.goal ? goalShowText(res.goal, goalCliRunner(res.runner)) : GOAL_NONE_TEXT;
  if (cmd.action === 'off') return res.goal ? goalOffText(Boolean(res.running), GOAL_STOP_KEY) : GOAL_OFF_NONE_TEXT;
  if (cmd.action === 'max') return goalMaxText(res.before, res.goal!);
  return goalSetText(res.goal!, Boolean(res.started), GOAL_STOP_KEY);
}

/** 위쪽 표시의 "다시 이어 가기" 결과. */
export function goalResumeText(res: GoalResponse): string {
  const g = res.goal!;
  return `지속 목표 다시 켬(자동 이어 가기 상한 ${g.max}번): ${goalClip(g.text, 120)}\n${res.started ? `지금 시작합니다. 멈춤: ${GOAL_STOP_KEY} · 끄기: /goal off` : '지금 도는 요청이 끝나면 판정합니다.'}`;
}

/** 대화 화면 위쪽 표시. 목표가 없거나 꺼졌으면 null. */
export interface GoalBannerView {
  status: 'info' | 'success' | 'warning';
  title: string;
  /** 진행 · 마지막 판정 · 쓴 토큰(· 멈춘 까닭). 줄마다 하나. */
  lines: string[];
  /** 멈춘 목표를 같은 글로 다시 켤 수 있다. */
  canResume: boolean;
}

export function goalBannerView(g: GoalView | null | undefined, runner: string | null | undefined): GoalBannerView | null {
  if (!g || g.status === 'off') return null;
  const head = goalClip(g.text, 80);
  const progress = `자동 이어 가기 ${g.used} / ${g.max}번`;
  const tokens = `쓴 토큰 ${goalTokensText(g, goalCliRunner(runner))}`;
  const last = `마지막 판정: ${goalLastText(g)}`;
  if (g.status === 'on') {
    const state = g.waiting ? `판정이 계정을 기다림: ${g.waiting}` : g.pending ? '판정 기다리는 중' : null;
    return {status: 'info', title: `지속 목표 켜짐 — ${head}`, lines: [[progress, state].filter(Boolean).join(' · '), last, tokens], canResume: false};
  }
  return {status: g.stop_code === 'done' ? 'success' : 'warning', title: `지속 목표 멈춤 — ${head}`, lines: [`까닭: ${g.stop_reason ?? '까닭 없음'}`, progress, last, tokens], canResume: true};
}

/** 끄기 단추의 설명(확인 없이 바로 끈다 — 기록은 남고 /goal <글>로 다시 세운다). */
export const GOAL_OFF_NOTE = '끄면 자동으로 이어 가지 않습니다(기다리던 자동 요청은 빠지고, 도는 것은 끝까지 돕니다).';

// 색은 상태에만(docs/ui-rules.md): 이룸 초록 · 멈춤 · 읽지 못함 주황, 나머지(세움 · 안 끝남 · 하네스가 넣은 요청)는 흐린 회색.
type Variant = 'success' | 'warning' | 'neutral';
/** 기록 속 목표 줄(kind 'goal' — 세움 · 바꿈 · 상한 · 끔 · 판정 · 멈춤) 또는 목표가 넣은 요청의 화면 모양. 아니면 null. */
export interface GoalRecordView {
  badge: string;
  variant: Variant;
  text: string;
}

const HARNESS = /^\[하네스\]\s*/;

/** 기록 한 줄(대화 기록의 kind 'goal' 메시지 — src/core/goal.ts record). */
export function goalRecordView(m: {kind?: string | null; meta?: Record<string, unknown> | null}, text: string): GoalRecordView | null {
  if (m.kind !== 'goal') return null;
  const meta = m.meta ?? {};
  const body = text.replace(HARNESS, '');
  if (meta.action === 'judged') {
    const v = String(meta.verdict ?? '');
    const label = v in GOAL_VERDICT_LABEL ? GOAL_VERDICT_LABEL[v as keyof typeof GOAL_VERDICT_LABEL] : '읽지 못함';
    const variant: Variant = meta.applied === false ? 'neutral' : v === 'done' ? 'success' : v === 'not_done' ? 'neutral' : 'warning';
    return {badge: `목표 판정 · ${label}`, variant, text: body};
  }
  if (meta.action === 'stop') return {badge: '목표 멈춤', variant: meta.code === 'done' ? 'success' : 'warning', text: body};
  return {badge: '지속 목표', variant: 'neutral', text: body};
}

/** 목표가 넣은 요청(src/core/goal.ts startText · continueText)이면 한 줄 모양. 사용자의 말이 아님을 밝힌다. */
export function goalTurnView(text: string): GoalRecordView | null {
  const cont = /^\[하네스\] 지속 목표를 이어 간다\(자동 이어 가기 (\d+)\/(\d+)\)/.exec(text);
  const goal = /^목표: (.*)$/m.exec(text)?.[1];
  if (cont) {
    const remaining = /^남은 일\(판정\): (.*)$/m.exec(text)?.[1];
    return {badge: '지속 목표 — 하네스가 넣은 요청', variant: 'neutral', text: `자동 이어 가기 ${cont[1]}/${cont[2]}${remaining ? ` — 남은 일: ${goalClip(remaining, 200)}` : ''}`};
  }
  if (text.startsWith('[하네스] 사용자가 이 대화에 지속 목표를 세웠다.')) return {badge: '지속 목표 — 하네스가 넣은 요청', variant: 'neutral', text: `시작${goal ? ` — ${goalClip(goal, 200)}` : ''}`};
  return null;
}
