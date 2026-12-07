// 하위 에이전트(delegate) 감시: 진전 없음 · 전체 시간 상한(설정 delegate_stall_min · delegate_max_min, 0이면 끔).
// - 진전: 모델 응답 조각 · 모델 응답 · 도구 시작 · 도구 결과(손자 에이전트의 진전은 부모 쪽 감시에도 진전이다).
// - 도구가 도는 동안 · 사용자 답(승인 · 질문)을 기다리는 동안은 진전 없음으로 보지 않는다 — 긴 명령은 그 도구의 제한 시간이,
//   손자 에이전트는 그 자신의 감시가 맡는다. 전체 시간 상한은 그동안에도 센다.
// - 시각은 넣어 주는 값으로 본다(시험이 기다리지 않게). 실제 실행에서는 delegate가 띄운 타이머가 checkSubWatches를 부른다.
import type { Settings } from '../core/settings.ts';

export type SubStop = 'stall' | 'max';

export interface SubWatchLimits {
  /** 이만큼 진전이 없으면 멈춘다(ms). 0이면 끔. */
  stallMs: number;
  /** 자식 하나의 전체 시간 상한(ms). 0이면 끔. */
  maxMs: number;
}

export const subWatchLimits = (s: Pick<Settings, 'delegate_stall_min' | 'delegate_max_min'>): SubWatchLimits => ({ stallMs: s.delegate_stall_min * 60_000, maxMs: s.delegate_max_min * 60_000 });

export class SubWatch {
  readonly limits: SubWatchLimits;
  readonly startedAt: number;
  lastProgressAt: number;
  private inflight = 0;

  constructor(limits: SubWatchLimits, at: number) {
    this.limits = limits;
    this.startedAt = at;
    this.lastProgressAt = at;
  }

  progress(at: number): void {
    if (at > this.lastProgressAt) this.lastProgressAt = at;
  }

  toolStart(at: number): void {
    this.inflight++;
    this.progress(at);
  }

  toolEnd(at: number): void {
    this.inflight = Math.max(0, this.inflight - 1);
    this.progress(at);
  }

  /** 지금(at) 멈춰야 하면 그 까닭. waiting: 사용자 답을 기다리는 중 — 그동안은 진전 없음 시계를 감아 둔다. */
  due(at: number, waiting = false): SubStop | null {
    if (this.limits.maxMs > 0 && at - this.startedAt >= this.limits.maxMs) return 'max';
    if (waiting || this.inflight > 0) {
      this.progress(at);
      return null;
    }
    if (this.limits.stallMs > 0 && at - this.lastProgressAt >= this.limits.stallMs) return 'stall';
    return null;
  }
}

/** 지금 도는 감시들. 값: 그 시각에 한 번 보고 멈췄으면 true. */
const live = new Set<(at: number) => boolean>();

export function registerSubWatch(check: (at: number) => boolean): () => void {
  live.add(check);
  return () => { live.delete(check); };
}

/** 도는 감시를 모두 한 번 본다. 멈춘 자식 수를 돌려준다. */
export function checkSubWatches(at: number = Date.now()): number {
  let n = 0;
  for (const c of [...live]) if (c(at)) n++;
  return n;
}

export const liveSubWatches = (): number => live.size;

export const SUB_STOP_KO: Record<SubStop, string> = { stall: '진전 없음', max: '시간 상한' };

/** 멈춘 자식의 결과로 부모에게 돌아가는 글: 왜 멈췄는지, 그때까지 한 일, 다시 맡기려면 무엇을 줄일지. */
export function subStopText(o: { stop: SubStop; limitMin: number; tools: number; lastText: string; childId: string }): string {
  const why = o.stop === 'stall'
    ? `진전 없음 — ${o.limitMin}분 동안 모델 응답 · 도구 호출 · 도구 결과가 없었습니다(공급자가 멈췄을 수 있습니다)`
    : `시간 상한(${o.limitMin}분)을 넘겼습니다`;
  const last = o.lastText.replace(/\s+/g, ' ').trim();
  const did = `그때까지: 도구 ${o.tools}번 사용 · ${last ? `마지막 글 "${last.length > 300 ? `${last.slice(0, 299)}…` : last}"` : '마지막 글 없음'}`;
  const hint = o.stop === 'stall'
    ? '다시 맡기려면: 한 번의 응답이 짧게 끝나도록 일을 더 작게(파일 · 단계 하나씩) 나눠 맡기거나, 직접 이어서 하세요.'
    : '다시 맡기려면: 맡기는 범위를 줄여(한 가지 일 · 파일 몇 개) 여러 번에 나눠 맡기세요. 위에 적힌 한 일은 다시 시키지 마세요.';
  return `하위 에이전트를 멈췄습니다: ${why}.\n${did}\n${hint}\n(하위 세션 ${o.childId})`;
}
