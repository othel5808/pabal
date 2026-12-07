// 계정 한도 값이 "언제 본 값인지"와 초기화가 지난 값(지난 창)의 글. 순수 모듈 — 웹(사이드바 · AI 계정 화면)과 터미널(iris account usage ·
// iris usage --accounts)이 같은 규칙으로 보이도록 같이 쓴다. 시계는 늘 인자로 받는다.

/** 관측 시각부터 지금까지: "방금 본 값" · "N분 전에 본 값" · "N시간 전에 본 값"(48시간 아래) · "N일 전에 본 값". 내림한다. */
export function seenAgoText(observedAt: number, nowMs: number): string {
  const min = Math.floor((nowMs - observedAt) / 60_000);
  if (min < 1) return '방금 본 값';
  if (min < 60) return `${min}분 전에 본 값`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h}시간 전에 본 값`;
  return `${Math.floor(h / 24)}일 전에 본 값`;
}

/** 초기화 시각이 지난 관측의 한 줄. 지난 창의 사용률은 지금 남은 양이 아니므로 퍼센트를 보이지 않는다. */
export const EXPIRED_NOTE = '지난 창의 값 — 초기화 시각이 지나 지금 남은 양을 모릅니다';

/**
 * 그 실행기의 한도 값이 언제 바뀌는지. agy는 모델을 부르지 않고 다시 읽는 길(한도 새로고침)이 있고,
 * Claude · Codex는 그런 길이 없어 그 계정으로 실행이 돌 때만 바뀐다. 한도를 알려 주지 않는 실행기는 null.
 */
export function changeHint(runner: string | null | undefined): string | null {
  if (runner === 'agy') return '실행이 끝날 때 저절로, 또는 AI 계정 화면의 "한도 새로고침"으로 바뀝니다(모델 호출 없음)';
  if (runner === 'claude' || runner === 'codex') return '그 계정으로 실행이 돌 때 바뀝니다(모델을 부르지 않고 다시 읽는 길이 없음)';
  return null;
}

/** 모델별 주간 창의 이름표: opus → "Opus 주간". */
export const modelWeeklyLabel = (model: string): string => `${model.charAt(0).toUpperCase()}${model.slice(1)} 주간`;

/**
 * 창의 짧은 이름: five_hour → "5시간", seven_day → "7일", 모델별 주간 창 → "Opus 주간", 그 밖은 CLI가 준 이름 그대로(null을 돌려 알린다).
 * 웹(AI 계정 화면)과 터미널(iris account usage · iris usage --accounts)이 같은 이름을 쓴다.
 */
export function windowShortLabel(window: string, model: string | null | undefined): string | null {
  if (window === 'five_hour') return '5시간';
  if (window === 'seven_day') return '7일';
  if (model) return modelWeeklyLabel(model);
  return null;
}

/** 창 줄의 이름: "5시간 창" · "Gemini 7일 창" · "Opus 주간 창" · 그 밖은 CLI가 준 이름 그대로. */
export function windowLineLabel(window: string, group: string | null | undefined, model: string | null | undefined): string {
  const short = windowShortLabel(window, model);
  return `${group ? `${group} ` : ''}${short ? `${short} 창` : window}`;
}
