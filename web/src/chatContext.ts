// 대화의 상태 보기 4/4 웹: 입력칸 /context · /agents의 요청과 결과 글, 설정 줄의 창 사용률, 한도 근처 경고 한 줄. 화면 없이 시험한다(test/context-web.test.ts).
// 계산 · 줄 만들기의 정본은 코어(src/core/context-usage.ts · src/core/agents-view.ts)이고, 글은 iris chat과 같다. 읽기만 한다 — 바꾸는 길은 없다.
import {assumedWindowNotice, contextLines, WINDOW_SOURCE_LABELS, WINDOW_SOURCES, windowSourceLine, type ContextUsage, type WindowSource} from '../../src/core/context-usage.ts';
import type {TranscriptNote} from './chatRollback.ts';
import {relTime} from './relTime.ts';

export type StatusCommand = {type: 'context'} | {type: 'agents'};

/** 입력칸 /context · /agents → 읽을 주소(GET). */
export const statusRequestPath = (sid: string, cmd: StatusCommand): string => `/api/sessions/${encodeURIComponent(sid)}/${cmd.type}`;

/** GET /api/sessions/:id/context 의 응답. */
export interface ContextResponse {
  context: ContextUsage;
}
/** GET /api/sessions/:id/agents 의 응답(줄은 서버가 iris chat과 같은 코어 함수로 만든다). */
export interface AgentsResponse {
  items: unknown[];
  lines: string[];
}

/** /context 결과(여러 줄 — iris chat과 같은 글). */
export const contextResultText = (res: ContextResponse): string => contextLines(res.context).join('\n');
/** /agents 결과(여러 줄, 없으면 한 줄). */
export const agentsResultText = (res: AgentsResponse): string => res.lines.join('\n');

/** 대화 상세(GET /api/sessions/:id)의 context: 설정 줄에 쓸 만큼만. 창 크기 · 출처가 없는 옛 응답도 받는다. */
export interface ContextBrief {
  known: boolean;
  percent: number | null;
  window?: number;
  /** 값을 낸 쪽(native 또는 CLI 실행기 이름). */
  source?: string;
  window_source?: string;
}

/** 설정 줄의 창 사용률("창 42%"). 값을 아는 대화만 — 실행기 종류로 가르지 않는다. 모르면 null(아무것도 붙이지 않는다). */
export function contextSettingText(c: ContextBrief | null | undefined): string | null {
  if (!c?.known || c.percent == null) return null;
  return `창 ${Math.round(c.percent)}%`;
}

/** 창 크기 · 출처를 아는 대화의 출처(사용률을 모르거나 출처를 모르는 옛 응답이면 null). CLI 대화(claude · codex · agy)는 창 크기를 그 CLI가 다루므로 늘 null. */
const knownSource = (c: ContextBrief | null | undefined): WindowSource | null =>
  contextSettingText(c) != null && (c?.source ?? 'native') === 'native' && typeof c?.window === 'number' && (WINDOW_SOURCES as readonly string[]).includes(c.window_source ?? '') ? (c.window_source as WindowSource) : null;

/** 창 크기를 짧게(200k · 1M). */
const shortWindow = (n: number): string => (n >= 1_000_000 ? `${Math.round(n / 100_000) / 10}M` : `${Math.round(n / 1000)}k`);

/** 설정 줄의 창 크기와 그 출처("200k 가정" · "128k 서버에서 읽음"). 출처 글은 /context와 같은 말이라 가정이면 글로 드러난다. 사용률을 모르면 null. */
export function contextWindowText(c: ContextBrief | null | undefined): string | null {
  const src = knownSource(c);
  return src ? `${shortWindow(c!.window!)} ${WINDOW_SOURCE_LABELS[src]}` : null;
}

/** 설정 줄 창 사용률의 자세히 보기. 출처를 알면 /context와 같은 출처 한 줄, 가정이면 코어의 가정 경고 글을 그대로 덧붙인다. */
export function contextSettingTip(c: ContextBrief | null | undefined): string {
  const base = '이 대화가 컨텍스트 창을 얼마나 채웠는지(마지막 모델 요청의 입력과 그 답). 범주별 내역은 입력칸에 /context를 치면 보입니다.';
  const src = knownSource(c);
  if (!src) return base;
  return [base, `${windowSourceLine(src)}.`, ...(src === 'assumed' ? [assumedWindowNotice(c!.window)] : [])].join(' ');
}

/** 대화 상세의 context_warns: 이 대화에서 난 한도 근처 경고 사건(session.context_warn) — 코어가 단계마다 한 번씩 낸다. stage 0은 창 크기 가정 알림(대화마다 한 번). */
export interface ContextWarn {
  id: number;
  stage: number;
  message: string;
  at: number;
}

/**
 * 경고를 대화 기록 사이에 끼울 줄로(난 시각에 한 줄씩). 화면용 — 모델에게 가는 글에는 넣지 않는다.
 * 한 응답에서 60% · 85%를 함께 넘으면 두 줄, 화면이 다시 읽기 전에 요약돼도 기록에 남는다.
 */
export const contextWarnNotes = (ws: ContextWarn[] | null | undefined): TranscriptNote[] =>
  (ws ?? []).map(w => ({key: `warn:${w.id}`, at: w.at, text: `⚠ ${w.message}`, turn_id: null}));

/** 대화 상세의 children 한 줄 상태: 하위 에이전트 감시가 멈췄으면 그 까닭, 도는 중이거나 멈췄으면 마지막 진전 뒤 지난 시간(코어 /agents 줄과 같은 말). */
export function childAgentStatus(c: {status: string; stop?: string | null; last_progress_at?: number | null}, label: string, at: number = Date.now()): string {
  const stopped = c.status !== 'running' && (c.stop === 'stall' || c.stop === 'max') ? (c.stop === 'stall' ? '진전 없음으로 멈춤' : '시간 상한으로 멈춤') : null;
  const since = typeof c.last_progress_at === 'number' && (stopped || c.status === 'running') ? ` · 마지막 진전 ${relTime(c.last_progress_at, at)}` : '';
  return `${stopped ?? label}${since}`;
}
