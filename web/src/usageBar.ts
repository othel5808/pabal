// 웹 맨 아래 사용량 줄 · 그 상세 칸, 그리고 AI 계정 화면의 창 줄이 쓰는 셈과 글(순수 모듈 — Node 시험이 같은 것을 본다). 값은 GET /api/accounts/summary가 준다.
// (예전 왼쪽 메뉴 "AI 계정" 칸의 sidebarAccounts.ts를 옮긴 것이다. itemView · accountRowView는 그 칸의 "남음" 보기 그대로 두고 — 시험이 터미널 · AI 계정 화면과
//  같은 값을 견준다 — 사용량 줄 · 상세 칸은 아래 "맨 아래 사용량 줄" 묶음이 같은 값을 **쓴 비율**로 보인다.)
// 남은 양은 서버가 근거(basis)와 함께 준 것만 보인다. 근거가 없으면 "알 수 없음"(빈 막대)이다 — 지어내지 않는다.
// 값마다 언제 본 값인지("3시간 전에 본 값")를 붙이고, 초기화 시각이 지난 값은 "지난 창"(빈 막대 · 퍼센트 없음)으로 보인다.
// 관측 시각 · 지난 창의 글은 터미널(iris account usage)과 같은 모듈(src/core/limit-age.ts)에서 온다.
import {EXPIRED_NOTE, changeHint, modelWeeklyLabel, seenAgoText, windowLineLabel} from '../../src/core/limit-age.ts';
import {canRefreshLimits} from './chatSettings.ts';

export {EXPIRED_NOTE, changeHint, seenAgoText};

export type Focus = 'quota' | 'weekly';
export const DEFAULT_FOCUS: Focus = 'quota';
export const FOCUS_OPTIONS: {value: Focus; label: string}[] = [
  {value: 'quota', label: '쿼터'},
  {value: 'weekly', label: '주간'},
];
/** 브라우저에 기억한 값을 읽는다. 모르는 값은 기본(쿼터). (예전 왼쪽 칸의 고르기 — accountRowView의 항목 차례에만 남았다.) */
export const parseFocus = (v: string | null | undefined): Focus => (v === 'weekly' ? 'weekly' : DEFAULT_FOCUS);

export interface SummaryItem {
  key: string;
  group?: string | null;
  remaining_pct: number | null;
  basis: string | null;
  resets_at: number | null;
  observed_at: number | null;
  /**
   * Fable(모델별 주간) 항목: 모델 이름(opus 등)과 CLI가 준 창 이름. 관측이 없으면 null.
   * 쿼터(quota)에 window 'five_hour'가 있으면: 쿼터가 하루 한도 · 창 환산을 보여 따로 실린 5시간 창 관측(지금 값 또는 지난 창).
   */
  model?: string | null;
  window?: string | null;
  /** not_observed: 아직 관측 전 · expired: 초기화 시각이 지난 값(지난 창). */
  unknown_reason?: 'not_observed' | 'expired' | string;
  /** 쿼터가 대체 근거(창 환산 · 하루 한도)일 때, 초기화가 지난 5시간 창 관측의 관측 시각 · 지난 초기화 시각(사용률 없음). */
  expired_window?: {resets_at: number; observed_at: number} | null;
}
/** CLI가 알려 준 그 밖의 창(Iris가 모르는 이름 포함) — 창 이름 그대로 한 줄. */
export interface SummaryOther {
  window: string;
  remaining_pct: number | null;
  basis: string | null;
  status: string | null;
  resets_at: number | null;
  observed_at: number;
  expired?: boolean;
}
export interface SummaryAccount {
  id: string;
  name: string;
  runner: string;
  unlimited: boolean;
  state: {status: string; model: string; release_at: number | null} | null;
  items: SummaryItem[];
  others?: SummaryOther[];
}

export type ItemTone = 'normal' | 'warning' | 'error' | 'unknown';
export interface ItemView {
  key: string;
  /** "쿼터" · "Gemini 주간" · "Fable" */
  label: string;
  /** "94% 남음" · "알 수 없음" */
  text: string;
  /** 막대에 채울 값(0 ~ 100). 모르면 0(빈 막대). */
  value: number;
  tone: ItemTone;
  /** 무엇을 근거로 셈했는지(마우스를 올리면 보인다). 관측 시각 · 초기화까지도 여기에. */
  basis: string;
  /** "3시간 전에 본 값" — 관측(지난 창 포함)이 있을 때만. 펼친 항목의 막대 아래에 보인다. */
  seen: string | null;
  /** "지난 5시간 창의 값은 뺐습니다(3시간 전에 본 값)" — 대체 근거를 보이는 쿼터에 지난 창 관측이 있을 때만. 펼친 항목의 막대 아래에 보인다. */
  expired: string | null;
  /**
   * 이 값이 어느 창의 관측인지: five_hour · seven_day · CLI가 준 창 이름(seven_day_opus 등). agy는 group에 묶음 이름표.
   * 창의 관측이 아닌 값(하루 예산 · 창 환산 어림값 · 관측 전)은 null — AI 계정 화면 · 터미널의 창 줄과 견주는 열쇠다.
   */
  window: string | null;
  group: string | null;
  /** 그 창을 본 시각(지난 창 포함). 창의 관측이 아니면 null. */
  observed_at: number | null;
}

/** 이 아래로 남으면 경고 색. */
export const LOW_PCT = 20;

const KIND_LABEL: Record<string, string> = {quota: '쿼터', weekly: '주간', fable: 'Fable'};
const KIND_WINDOW: Record<string, string> = {quota: '5시간 창', weekly: '7일 창', fable: 'Fable 주간 한도'};
/** 그 항목의 창 이름: 그 밖의 창은 CLI가 준 이름, 모델별 주간은 "모델별 주간 한도 · seven_day_opus". */
const windowName = (i: SummaryItem): string =>
  i.key === 'other' ? (i.window ?? 'other') : i.key === 'fable' && i.window ? `모델별 주간 한도 · ${i.window}` : (KIND_WINDOW[i.key] ?? i.key);
const BASIS: Record<string, (i: SummaryItem) => string> = {
  cli_observed: i => `CLI가 알려 준 한도(${windowName(i)})`,
  agy_read: i => `읽어 온 한도(agy · ${windowName(i)})`,
  window_estimate: () => '5시간 창 환산(계정에 정해 둔 창 크기와 최근 5시간 실행의 환산 비용 — 어림값)',
  daily_tokens: () => '하루 토큰 예산(오늘 쓴 토큰 기준)',
  daily_budget: () => '하루 예산(오늘의 추정 비용 기준)',
};
const UNKNOWN: Record<string, string> = {
  quota: 'Iris가 아는 한도 값이 없습니다. CLI 계정은 그 계정으로 실행이 돈 뒤에 읽히고(agy는 AI 계정 화면의 한도 새로고침으로도), 그 밖에는 계정에 5시간 창 크기나 하루 예산을 정하면 보입니다.',
  weekly: 'Iris가 아는 한도 값이 없습니다. 주간 한도는 CLI가 알려 줄 때만 압니다(Claude · Codex · agy는 그 계정으로 실행이 돈 뒤, agy는 한도 새로고침으로도).',
  fable: '아직 관측 전 — Claude CLI가 모델별 주간 한도를 알려 주면 그 계정으로 실행이 돈 뒤에 보입니다. 이 계정에서는 아직 알려 준 적이 없어 Iris는 값을 모릅니다(지어내지 않습니다).',
  other: 'Iris가 아는 한도 값이 없습니다.',
};

/** 풀리거나 초기화되는 때까지: "20분 뒤" · "3시간 뒤" · "2일 뒤". 1분 안쪽이거나 이미 지났으면 "곧". */
export function releaseText(at: number, nowMs: number): string {
  const min = Math.floor((at - nowMs) / 60_000);
  if (min < 1) return '곧';
  if (min < 60) return `${min}분 뒤`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h}시간 뒤`;
  return `${Math.round(h / 24)}일 뒤`;
}

/** 항목의 이름표: "쿼터" · "Gemini 주간" · "Opus 주간"(모델별 주간) · "Fable"(관측 전) · 그 밖의 창은 CLI가 준 이름 그대로. */
function itemLabel(i: SummaryItem): string {
  // 쿼터가 하루 한도 · 창 환산을 보일 때 따로 실린 5시간 창 관측(window 'five_hour')은 "5시간 창"으로 쿼터와 가른다.
  const kind = i.key === 'quota' && i.window === 'five_hour' ? '5시간 창' : i.key === 'other' ? (i.window ?? 'other') : i.key === 'fable' && i.model ? modelWeeklyLabel(i.model) : (KIND_LABEL[i.key] ?? i.key);
  return `${i.group ? `${i.group} ` : ''}${kind}`;
}

/** 항목이 창의 관측(지금 값 또는 지난 창)이면 그 창 · 묶음 · 관측 시각. 하루 예산 · 창 환산 어림값 · 관측 전은 창이 아니다. */
function itemWindow(i: SummaryItem): Pick<ItemView, 'window' | 'group' | 'observed_at'> {
  const fromWindow = i.unknown_reason === 'expired' || i.basis === 'cli_observed' || i.basis === 'agy_read';
  const window = !fromWindow ? null : i.key === 'quota' ? 'five_hour' : i.key === 'weekly' ? 'seven_day' : (i.window ?? null);
  return window ? {window, group: i.group ?? null, observed_at: i.observed_at} : {window: null, group: null, observed_at: null};
}

/**
 * 항목 하나의 보기. runner를 주면 값이 언제 바뀌는지(agy는 새로고침, Claude · Codex는 실행이 돌 때)를 지난 창의 글에 붙인다.
 * 지난 창(unknown_reason 'expired')은 빈 막대에 "지난 창" — 지난 창의 사용률을 남은 양으로 보이지 않는다.
 */
export function itemView(i: SummaryItem, nowMs: number, runner?: string | null): ItemView {
  const label = itemLabel(i);
  const view = itemWindow(i);
  const seen = i.observed_at != null ? seenAgoText(i.observed_at, nowMs) : null;
  const known = i.remaining_pct != null && i.basis != null && BASIS[i.basis] !== undefined;
  if (!known && i.unknown_reason === 'expired') {
    const basis = [EXPIRED_NOTE, seen, changeHint(runner)].filter(Boolean).join(' · ');
    return {key: i.key, label, text: '지난 창', value: 0, tone: 'unknown', basis, seen, expired: null, ...view};
  }
  if (!known) return {key: i.key, label, text: '알 수 없음', value: 0, tone: 'unknown', basis: UNKNOWN[i.key] ?? UNKNOWN.quota!, seen: null, expired: null, window: null, group: null, observed_at: null};
  const pct = Math.max(0, Math.min(100, Math.round(i.remaining_pct!)));
  // 대체 근거를 보일 때도 지난 5시간 창 관측은 따로 알린다(퍼센트 없이 관측 시각만).
  const expired = i.expired_window ? `지난 5시간 창의 값은 뺐습니다(${seenAgoText(i.expired_window.observed_at, nowMs)})` : null;
  const basis = [
    BASIS[i.basis!]!(i), seen, i.resets_at != null ? `${releaseText(i.resets_at, nowMs)} 초기화` : '',
    expired ? `${expired} — ${EXPIRED_NOTE}` : '', expired ? changeHint(runner) : '',
  ].filter(Boolean).join(' · ');
  return {key: i.key, label, text: `${pct}% 남음`, value: pct, tone: pct <= 0 ? 'error' : pct < LOW_PCT ? 'warning' : 'normal', basis, seen, expired, ...view};
}

/** 그 밖의 창 하나를 항목 모양으로(key 'other', 이름은 창 이름 그대로). */
const otherItem = (o: SummaryOther): SummaryItem => ({
  key: 'other', group: null, window: o.window, remaining_pct: o.expired ? null : o.remaining_pct, basis: o.expired ? null : o.basis,
  resets_at: o.resets_at, observed_at: o.observed_at, ...(o.expired ? {unknown_reason: 'expired'} : {}),
});

export interface AccountRowView {
  /** 접힌 줄에 보일 항목 하나. 한도 없는 계정은 null. */
  main: ItemView | null;
  /** 펼치면 보일 항목 전부 — 고른 종류가 맨 위. */
  items: ItemView[];
  unlimited: boolean;
  blocked: {label: string; variant: 'warning' | 'error'} | null;
  /** 줄에 마우스를 올리면 보이는 글: 계정 이름, 막힘, 항목마다 남은 양과 근거. */
  tip: string;
  /** 펼치면 보일 한 줄: 이 계정의 값이 언제 바뀌는지. 한도를 알려 주지 않는 실행기는 null. */
  hint: string | null;
}

export function accountRowView(a: SummaryAccount, focus: Focus, nowMs: number): AccountRowView {
  // 고른 종류를 맨 위로(같은 종류 안에서는 서버가 준 순서).
  const ordered = [...a.items.filter(i => i.key === focus), ...a.items.filter(i => i.key !== focus)];
  // 그 밖의 창은 맨 뒤에 서버가 준 순서대로.
  const items = [...ordered, ...(a.others ?? []).map(otherItem)].map(i => itemView(i, nowMs, a.runner));
  // 접힌 줄: 고른 종류 가운데 아는 것 중 가장 적게 남은 것. 아는 것이 없으면 "알 수 없음"(지난 창 포함).
  const mine = a.items.filter(i => i.key === focus).map(i => itemView(i, nowMs, a.runner));
  const known = mine.filter(v => v.tone !== 'unknown');
  const main = a.unlimited ? null : (known.length ? known.reduce((x, y) => (y.value < x.value ? y : x)) : (mine[0] ?? items[0] ?? null));

  let blocked: AccountRowView['blocked'] = null;
  if (a.state) {
    const whole = a.state.model === '*';
    const head = whole ? '막힘' : `${a.state.model} 막힘`;
    const tail = a.state.status === 'auth_blocked' ? '로그인 필요' : a.state.release_at != null ? releaseText(a.state.release_at, nowMs) : '';
    blocked = {label: tail ? `${head} · ${tail}` : head, variant: a.state.status === 'auth_blocked' ? 'error' : 'warning'};
  }
  const tip = [
    `${a.name} (${a.runner})`,
    blocked?.label,
    a.unlimited ? '한도 없음 — 이 컴퓨터에서 도는 모델 서버' : null,
    ...items.map(v => `${v.label} ${v.text} — ${v.basis}`),
  ].filter(Boolean).join('\n');
  const hint = a.unlimited ? null : changeHint(a.runner);
  return {main, items, unlimited: a.unlimited, blocked, tip: hint ? `${tip}\n${hint}` : tip, hint};
}

// ───────────────────────── AI 계정 화면의 창 줄 ─────────────────────────

/**
 * 창 하나의 CLI 관측(GET /api/accounts/usage 의 cli_limits — src/core/usage.ts accountCliLimits).
 * remaining_pct는 서버가 정한 남은 퍼센트 — 이 화면은 다시 셈하지 않고 그대로(쓴 양은 100 − 이 값) 보인다. 사이드바(요약 API)와 같은 값이다.
 */
export interface WindowObs {
  utilization: number;
  remaining_pct: number;
  resets_at: number | null;
  status: string | null;
  observed_at: number;
}
export interface CliLimitsData {
  five_hour?: WindowObs | null;
  seven_day?: WindowObs | null;
  groups?: {id: string; label: string; five_hour: WindowObs | null; seven_day: WindowObs | null}[];
  others?: (WindowObs & {window: string; model: string | null})[];
  expired?: {window: string; group: string | null; model: string | null; resets_at: number; observed_at: number}[];
}
export interface WindowLineView {
  /** "5시간 창" · "Gemini 7일 창" · "Opus 주간 창" · 그 밖의 창은 CLI가 준 이름 그대로. */
  label: string;
  /** 창: five_hour · seven_day · CLI가 준 이름. group은 agy 묶음 이름표, model은 모델별 주간 창의 모델. */
  window: string;
  group: string | null;
  model: string | null;
  /** 쓴 퍼센트. 지난 창이면 null(보이지 않는다). */
  usedPct: number | null;
  /** 남은 퍼센트(= 100 − 쓴 퍼센트). 지난 창이면 null. */
  remainingPct: number | null;
  observed_at: number;
  status: string | null;
  expired: boolean;
  /** "3시간 전에 본 값" */
  seen: string;
  /** 초기화 시각(지난 창이면 지난 시각). 아직 쓰지 않은 창(agy)은 null. */
  resets_at: number | null;
  /** 지난 창의 한 줄(그 밖은 빈 글). */
  note: string;
}

/** AI 계정 화면의 "알려 준 한도" · "창 사용률" 칸: 지금 관측(5시간 · 7일 · agy 묶음 · 그 밖의 창) 다음에 지난 창. */
export function cliWindowViews(l: CliLimitsData | null | undefined, nowMs: number): WindowLineView[] {
  if (!l) return [];
  // 남은 양 · 지난 창 여부는 서버가 정한 값(remaining_pct · expired 목록) 그대로 — 여기서 사용률로 다시 셈하지 않는다.
  const line = (window: string, group: string | null, model: string | null, o: WindowObs): WindowLineView => ({label: windowLineLabel(window, group, model), window, group, model, usedPct: 100 - o.remaining_pct, remainingPct: o.remaining_pct, observed_at: o.observed_at, status: o.status, expired: false, seen: seenAgoText(o.observed_at, nowMs), resets_at: o.resets_at, note: ''});
  const out: WindowLineView[] = [];
  if (l.five_hour) out.push(line('five_hour', null, null, l.five_hour));
  if (l.seven_day) out.push(line('seven_day', null, null, l.seven_day));
  for (const g of l.groups ?? []) {
    if (g.five_hour) out.push(line('five_hour', g.label, null, g.five_hour));
    if (g.seven_day) out.push(line('seven_day', g.label, null, g.seven_day));
  }
  for (const o of l.others ?? []) out.push(line(o.window, null, o.model, o));
  for (const e of l.expired ?? []) out.push({label: windowLineLabel(e.window, e.group, e.model), window: e.window, group: e.group, model: e.model, usedPct: null, remainingPct: null, observed_at: e.observed_at, status: null, expired: true, seen: seenAgoText(e.observed_at, nowMs), resets_at: e.resets_at, note: EXPIRED_NOTE});
  return out;
}

// ───────────────────────── 맨 아래 사용량 줄 · 상세 칸 ─────────────────────────
// 모두 **쓴 비율**(= 100 − 서버가 정한 남은 퍼센트)로 보인다 — Claude · Codex CLI의 표기와 같은 쪽. AI 계정 화면 · iris account usage도 쓴 양이다.

/** 실행기 이름. 요금제는 요약 API에 없어 보이지 않는다(지어내지 않는다). */
export const RUNNER_NAME: Record<string, string> = {claude: 'Claude Code', codex: 'Codex', agy: 'agy', native: 'native', shell: 'shell', fake: 'fake'};
export const runnerName = (runner: string): string => RUNNER_NAME[runner] ?? runner;

/** 글자 표시의 바탕색(Astryx Badge의 색 이름). */
export type MarkVariant = 'orange' | 'blue' | 'teal' | 'purple' | 'green' | 'pink' | 'cyan' | 'yellow';
export interface RunnerMark {text: string; variant: MarkVariant}
const KNOWN_MARK: Record<string, RunnerMark> = {
  claude: {text: 'Cl', variant: 'orange'},
  codex: {text: 'Cx', variant: 'blue'},
  agy: {text: 'Ag', variant: 'teal'},
  native: {text: 'Na', variant: 'purple'},
};
const OTHER_VARIANTS: MarkVariant[] = ['green', 'pink', 'cyan', 'yellow'];

/** 실행기의 글자 표시: 아는 실행기는 정한 두 글자 · 색, 그 밖에는 이름 앞 두 글자(첫 글자 대문자)와 이름에서 정한 색. */
export function runnerMark(runner: string): RunnerMark {
  const known = KNOWN_MARK[runner];
  if (known) return known;
  const two = runner.slice(0, 2);
  const text = two.charAt(0).toUpperCase() + two.slice(1);
  let h = 0;
  for (const c of runner) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return {text, variant: OTHER_VARIANTS[h % OTHER_VARIANTS.length]!};
}

/** 로고 그림 주소(서버가 데이터 홈의 logos/에서 준다). */
export const logoSrc = (runner: string): string => `/api/runner-logos/${encodeURIComponent(runner)}`;

export type AccountMark = {kind: 'logo'; src: string; mark: RunnerMark} | {kind: 'mark'; mark: RunnerMark};

/**
 * 계정을 알아보게 하는 표시 고르기: 요약 응답의 logos에 그 실행기가 있고 이 화면에서 그림 읽기에 실패한 적이 없으면 그림, 아니면 글자 표시.
 * logos를 아직 모르면(null) 그림을 요청하지 않는다.
 */
export function accountMark(runner: string, logos: readonly string[] | null | undefined, broken: readonly string[]): AccountMark {
  const mark = runnerMark(runner);
  return logos?.includes(runner) && !broken.includes(runner) ? {kind: 'logo', src: logoSrc(runner), mark} : {kind: 'mark', mark};
}

/** 남은 때: "곧"(1분 안쪽 · 지남) · "45분" · "2시간 10분" · "5일 11시간". 내림한다. */
export function durationText(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return '곧';
  if (min < 60) return `${min}분`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h}시간 ${min % 60}분` : `${h}시간`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d}일 ${h % 24}시간` : `${d}일`;
}

/** 쓴 비율의 색 단계: 20% 아래로 남으면(80% 넘게 쓰면) 경고, 다 쓰면 오류 — itemView와 같은 경계. */
export function usedTone(usedPct: number): ItemTone {
  const left = 100 - usedPct;
  return left <= 0 ? 'error' : left < LOW_PCT ? 'warning' : 'normal';
}

/** 한도 하나의 줄(상세 칸): 이름 · 막대(쓴 비율) · "62%" · "2시간 10분 뒤 초기화", 그리고 근거 · 언제 본 값 또는 모르는 까닭. */
export interface LimitLine {
  key: string;
  /** "쿼터" · "주간" · "Opus 주간" · "Gemini 쿼터" · CLI가 준 창 이름 */
  label: string;
  /** 쓴 비율(0 ~ 100). 모르거나 지난 창이면 null. */
  usedPct: number | null;
  /** "62%" · "알 수 없음" · "지난 창" */
  usedText: string;
  /** "2시간 10분 뒤 초기화" — 초기화 시각을 알 때만(그 밖은 빈 글). */
  resetText: string;
  resets_at: number | null;
  tone: ItemTone;
  /** 근거 · 언제 본 값 · 초기화(아는 값), 또는 모르는 까닭 · 지난 창의 까닭. */
  note: string;
  /** 그 값을 본 시각(창의 관측일 때만). */
  observed_at: number | null;
  /** 근거의 짧은 이름(아는 값만). */
  source: string | null;
}

const SOURCE: Record<string, string> = {
  cli_observed: 'CLI가 알려 준 한도',
  agy_read: '읽어 온 한도(agy)',
  window_estimate: '5시간 창 환산(어림값)',
  daily_tokens: '하루 토큰 예산',
  daily_budget: '하루 예산',
};

/** 그 계정의 한도 줄 전부(서버가 준 차례 — 항목 다음에 그 밖의 창). */
export function limitLines(a: SummaryAccount, nowMs: number): LimitLine[] {
  const raw = [...a.items, ...(a.others ?? []).map(otherItem)];
  return raw.map(i => {
    const v = itemView(i, nowMs, a.runner);
    const known = v.tone !== 'unknown';
    const used = known ? 100 - v.value : null;
    const resetText = known && i.resets_at != null ? `${durationText(i.resets_at - nowMs)} 뒤 초기화` : '';
    return {
      key: i.key, label: v.label, usedPct: used, usedText: used != null ? `${used}%` : v.text, resetText, resets_at: known ? i.resets_at : null,
      tone: v.tone, note: v.basis, observed_at: v.observed_at ?? (known ? i.observed_at : null), source: known && i.basis ? (SOURCE[i.basis] ?? null) : null,
    };
  });
}

/**
 * 가장 급한 한도: 아는 한도(5시간 창 · 주간 · 모델별 주간 · 그 밖의 창 · 하루 한도) 가운데 쓴 비율이 가장 높은 것.
 * 같으면 초기화가 더 먼 쪽(더 오래 묶인다). 모르는 값 · 초기화가 지난 값은 고르지 않는다. 하나도 없으면 null.
 */
export function mostUrgent(a: SummaryAccount, nowMs: number): LimitLine | null {
  const known = limitLines(a, nowMs).filter(l => l.usedPct != null);
  if (!known.length) return null;
  return known.reduce((x, y) => {
    if (y.usedPct! !== x.usedPct!) return y.usedPct! > x.usedPct! ? y : x;
    return (y.resets_at ?? -Infinity) > (x.resets_at ?? -Infinity) ? y : x;
  });
}

/** 막힘 이름표: "막힘 · 1시간 뒤" · "막힘 · 로그인 필요" · "opus 막힘" — accountRowView와 같은 글. */
function blockedOf(a: SummaryAccount, nowMs: number): AccountRowView['blocked'] {
  return a.state ? accountRowView({...a, items: [], others: []}, DEFAULT_FOCUS, nowMs).blocked : null;
}

/** 맨 아래 줄의 계정 하나. */
export interface BarEntry {
  id: string;
  name: string;
  runner: string;
  urgent: LimitLine | null;
  /** "38% · 5일 11시간" · "60%"(초기화 시각 모름) · "—"(값 없음) */
  text: string;
  /** 좁은 화면: "38%" · "—" */
  short: string;
  /** 막힌 계정은 error, 그 밖은 가장 급한 한도의 색(값 없으면 unknown). */
  tone: ItemTone;
  blocked: AccountRowView['blocked'];
  /** 마우스를 올리면: 계정 · 실행기, 막힘, 가장 급한 한도가 무엇인지. */
  tip: string;
}

/** 맨 아래 줄: 한도를 알 수 없는 계정(이 컴퓨터의 모델 서버 — unlimited)은 뺀다. */
export function barEntries(accounts: SummaryAccount[], nowMs: number): BarEntry[] {
  return accounts.filter(a => !a.unlimited).map(a => {
    const urgent = mostUrgent(a, nowMs);
    const blocked = blockedOf(a, nowMs);
    const short = urgent ? `${urgent.usedPct}%` : '—';
    const left = urgent?.resets_at != null ? durationText(urgent.resets_at - nowMs) : null;
    const text = urgent ? (left ? `${short} · ${left}` : short) : '—';
    const tip = [
      `${a.name} (${runnerName(a.runner)})`,
      blocked?.label,
      urgent ? `가장 급한 한도: ${urgent.label} ${urgent.usedPct}% 사용${left ? ` · ${left} 뒤 초기화` : ''}` : '아는 한도 값이 없습니다',
    ].filter(Boolean).join('\n');
    return {id: a.id, name: a.name, runner: a.runner, urgent, text, short, tone: blocked ? 'error' : urgent ? urgent.tone : 'unknown', blocked, tip};
  });
}

export type DetailMode = 'brief' | 'full';
export const DEFAULT_DETAIL_MODE: DetailMode = 'brief';
export const DETAIL_MODE_OPTIONS: {value: DetailMode; label: string}[] = [
  {value: 'full', label: '상세'},
  {value: 'brief', label: '간략'},
];
/** 브라우저에 기억한 값. 모르는 값은 기본(간략). */
export const parseDetailMode = (v: string | null | undefined): DetailMode => (v === 'full' ? 'full' : DEFAULT_DETAIL_MODE);

export interface DetailView {
  /** 계정 줄: 이름 · 실행기 — 초기화까지 — 막대 — 쓴 비율. */
  head: {name: string; sub: string; usedText: string; value: number; resetText: string; tone: ItemTone};
  /** 상세에서만: 한도마다 한 줄. */
  lines: LimitLine[];
  /** 상세에서만: "8분 전에 본 값 · CLI가 알려 준 한도". 본 값도 근거도 없으면 null. */
  seen: string | null;
  /** 상세에서만: 이 계정의 값이 언제 바뀌는지. */
  hint: string | null;
  blocked: AccountRowView['blocked'];
}

/** 상세 칸의 계정 하나. 간략이면 계정 줄만. */
export function detailView(a: SummaryAccount, nowMs: number, mode: DetailMode): DetailView {
  const urgent = mostUrgent(a, nowMs);
  const head = {
    name: a.name, sub: runnerName(a.runner), usedText: urgent ? `${urgent.usedPct}%` : '—', value: urgent?.usedPct ?? 0,
    resetText: urgent?.resets_at != null ? `${durationText(urgent.resets_at - nowMs)} 뒤` : '', tone: urgent ? urgent.tone : ('unknown' as ItemTone),
  };
  const blocked = blockedOf(a, nowMs);
  if (mode === 'brief') return {head, lines: [], seen: null, hint: null, blocked};
  const lines = limitLines(a, nowMs);
  const seenAt = lines.reduce<number | null>((m, l) => (l.observed_at != null && (m == null || l.observed_at > m) ? l.observed_at : m), null);
  const sources = [...new Set(lines.map(l => l.source).filter((x): x is string => !!x))];
  const seenParts = [seenAt != null ? seenAgoText(seenAt, nowMs) : null, ...sources].filter(Boolean);
  return {head, lines, seen: seenParts.length ? seenParts.join(' · ') : null, hint: a.unlimited ? null : changeHint(a.runner), blocked};
}

/** 새로고침에서 "모델을 부르지 않고 다시 읽는 길"(POST /api/accounts/:id/refresh-limits)을 부를 계정 — AI 계정 화면의 단추와 같은 규칙(canRefreshLimits, 지금은 agy). 나머지는 요약을 다시 읽기만 한다. */
export function refreshTargets(accounts: SummaryAccount[]): string[] {
  return accounts.filter(a => !a.unlimited && canRefreshLimits(a.runner)).map(a => a.id);
}
