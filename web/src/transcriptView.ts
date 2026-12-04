// 대화 보기 방식(기본 / 추론 보기 / 자세히)의 순수 규칙과 브라우저 저장. 화면(web/src/pages/Chat.tsx의 Transcript · TranscriptViewMenu)이 쓴다.
// React · DOM 전역 타입에 기대지 않는다(test/transcript-view.test.ts가 node로 바로 시험하고, 루트 tsc에는 DOM lib가 없다).
import type {ActivityEntry} from './transcriptGroups.ts';

export type TranscriptView = 'normal' | 'thinking' | 'verbose';

export const TRANSCRIPT_VIEW_KEY = 'iris.transcriptView';

export const TRANSCRIPT_VIEWS: ReadonlyArray<{value: TranscriptView; label: string; description: string}> = [
  {value: 'normal', label: '기본', description: '도구 호출과 추론을 한 줄로 접어 봅니다'},
  {value: 'thinking', label: '추론 보기', description: '도구 호출은 접어 두고 추론 요약을 함께 봅니다'},
  {value: 'verbose', label: '자세히', description: '도구 호출의 입력 · 결과와 추론을 모두 펼쳐 봅니다'},
];

export function parseTranscriptView(raw: unknown): TranscriptView {
  return raw === 'thinking' || raw === 'verbose' || raw === 'normal' ? raw : 'normal';
}

/** DOM Storage 대신 쓰는 최소 인터페이스(localStorage가 이 모양을 만족한다). */
export interface ViewStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function readTranscriptView(storage?: ViewStorage | null): TranscriptView {
  try {
    return parseTranscriptView(storage?.getItem(TRANSCRIPT_VIEW_KEY));
  } catch {
    return 'normal';
  }
}

export function writeTranscriptView(view: TranscriptView, storage?: ViewStorage | null): void {
  try {
    storage?.setItem(TRANSCRIPT_VIEW_KEY, view);
  } catch {
    // 저장소를 못 쓰는 브라우저 — 이번 화면에서만 바뀐다.
  }
}

export interface TranscriptViewRules {
  /** 도구 · 추론 묶음을 펼친 채 시작할까. */
  activityOpen: boolean;
  /** 도구 호출 하나(입력 · 결과)를 펼친 채 시작할까. */
  toolOpen: boolean;
  /** 추론(단독 · 묶음 안)을 펼친 채 시작할까. */
  thinkingOpen: boolean;
  /** 접힌 묶음 아래 그 안 추론의 요약을 보일까. */
  showThinkingSummary: boolean;
}

export function transcriptViewRules(view: TranscriptView): TranscriptViewRules {
  if (view === 'thinking') return {activityOpen: false, toolOpen: false, thinkingOpen: true, showThinkingSummary: true};
  if (view === 'verbose') return {activityOpen: true, toolOpen: true, thinkingOpen: true, showThinkingSummary: false};
  return {activityOpen: false, toolOpen: false, thinkingOpen: false, showThinkingSummary: false};
}

/** 묶음 안 마지막(비지 않은) 추론의 글을 공백 정리해. 추론이 없으면 null. */
export function activityThinkingSummary(entries: ReadonlyArray<ActivityEntry>): string | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]!;
    if (e.kind !== 'thinking') continue;
    const t = e.text.replace(/\s+/g, ' ').trim();
    if (t) return t;
  }
  return null;
}
