// 사이드바 "AI 계정" 칸의 셈과 글(순수 모듈 — Node 시험이 같은 것을 본다). 값은 GET /api/accounts/summary가 준다.
// 남은 양은 서버가 근거(basis)와 함께 준 것만 보인다. 근거가 없으면 "알 수 없음"(빈 막대)이다 — 지어내지 않는다.

export type Focus = 'quota' | 'weekly';
export const DEFAULT_FOCUS: Focus = 'quota';
export const FOCUS_OPTIONS: {value: Focus; label: string}[] = [
  {value: 'quota', label: '쿼터'},
  {value: 'weekly', label: '주간'},
];
/** 브라우저에 기억한 값을 읽는다. 모르는 값은 기본(쿼터). */
export const parseFocus = (v: string | null | undefined): Focus => (v === 'weekly' ? 'weekly' : DEFAULT_FOCUS);

export interface SummaryItem {
  key: string;
  group?: string | null;
  remaining_pct: number | null;
  basis: string | null;
  resets_at: number | null;
  observed_at: number | null;
}
export interface SummaryAccount {
  id: string;
  name: string;
  runner: string;
  unlimited: boolean;
  state: {status: string; model: string; release_at: number | null} | null;
  items: SummaryItem[];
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
  /** 무엇을 근거로 셈했는지(마우스를 올리면 보인다). */
  basis: string;
}

/** 이 아래로 남으면 경고 색. */
export const LOW_PCT = 20;

const KIND_LABEL: Record<string, string> = {quota: '쿼터', weekly: '주간', fable: 'Fable'};
const KIND_WINDOW: Record<string, string> = {quota: '5시간 창', weekly: '7일 창', fable: 'Fable 주간 한도'};
const BASIS: Record<string, (i: SummaryItem) => string> = {
  cli_observed: i => `CLI가 알려 준 한도(${KIND_WINDOW[i.key] ?? i.key} · 마지막 실행 때 본 값)`,
  agy_read: i => `읽어 온 한도(agy · ${KIND_WINDOW[i.key] ?? i.key})`,
  window_estimate: () => '5시간 창 환산(계정에 정해 둔 창 크기와 최근 5시간 실행의 환산 비용 — 어림값)',
  daily_tokens: () => '하루 토큰 예산(오늘 쓴 토큰 기준)',
  daily_budget: () => '하루 예산(오늘의 추정 비용 기준)',
};
const UNKNOWN: Record<string, string> = {
  quota: 'Iris가 아는 한도 값이 없습니다. CLI 계정은 그 계정으로 실행이 돈 뒤에 읽히고(agy는 AI 계정 화면의 한도 새로고침으로도), 그 밖에는 계정에 5시간 창 크기나 하루 예산을 정하면 보입니다.',
  weekly: 'Iris가 아는 한도 값이 없습니다. 주간 한도는 CLI가 알려 줄 때만 압니다(Claude · Codex · agy는 그 계정으로 실행이 돈 뒤, agy는 한도 새로고침으로도).',
  fable: 'Iris가 아는 한도 값이 없습니다. Claude의 모델별 주간 한도는 Iris가 아직 읽어 두지 않습니다.',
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

export function itemView(i: SummaryItem, nowMs: number): ItemView {
  const label = `${i.group ? `${i.group} ` : ''}${KIND_LABEL[i.key] ?? i.key}`;
  const known = i.remaining_pct != null && i.basis != null && BASIS[i.basis] !== undefined;
  if (!known) return {key: i.key, label, text: '알 수 없음', value: 0, tone: 'unknown', basis: UNKNOWN[i.key] ?? UNKNOWN.quota!};
  const pct = Math.max(0, Math.min(100, Math.round(i.remaining_pct!)));
  const basis = [BASIS[i.basis!]!(i), i.resets_at != null ? `${releaseText(i.resets_at, nowMs)} 초기화` : ''].filter(Boolean).join(' · ');
  return {key: i.key, label, text: `${pct}% 남음`, value: pct, tone: pct <= 0 ? 'error' : pct < LOW_PCT ? 'warning' : 'normal', basis};
}

export interface AccountRowView {
  /** 접힌 줄에 보일 항목 하나. 한도 없는 계정은 null. */
  main: ItemView | null;
  /** 펼치면 보일 항목 전부 — 고른 종류가 맨 위. */
  items: ItemView[];
  unlimited: boolean;
  blocked: {label: string; variant: 'warning' | 'error'} | null;
  /** 줄에 마우스를 올리면 보이는 글: 계정 이름, 막힘, 항목마다 남은 양과 근거. */
  tip: string;
}

export function accountRowView(a: SummaryAccount, focus: Focus, nowMs: number): AccountRowView {
  // 고른 종류를 맨 위로(같은 종류 안에서는 서버가 준 순서).
  const ordered = [...a.items.filter(i => i.key === focus), ...a.items.filter(i => i.key !== focus)];
  const items = ordered.map(i => itemView(i, nowMs));
  // 접힌 줄: 고른 종류 가운데 아는 것 중 가장 적게 남은 것. 아는 것이 없으면 "알 수 없음".
  const mine = a.items.filter(i => i.key === focus).map(i => itemView(i, nowMs));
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
  return {main, items, unlimited: a.unlimited, blocked, tip};
}
