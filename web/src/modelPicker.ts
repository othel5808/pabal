// 공용 모델 선택 창(components/ModelPicker.tsx)의 순수 계산: 조회 주소, 목록 줄, 검색, 알림 한 줄.
// 목록은 GET /api/models(src/core/models.ts)가 내준다. 목록은 고르는 것을 돕기만 한다 — 목록에 없는 이름도 직접 적어 넣을 수 있다.

/** GET /api/models 의 한 항목 · 한 묶음(서버 ModelItem · ModelList와 같은 모양). */
export interface ModelItem {
  id: string;
  label?: string;
  /** live: 공급자 · CLI가 내준 것, default: 코드에 적어 둔 것, used: 프로필 · 대화에 이미 적혀 있던 것. */
  source: 'live' | 'default' | 'used';
}
export interface ModelGroup {
  runner: string;
  account: {id: string; name: string} | null;
  items: ModelItem[];
  fetched_at: number;
  live: boolean;
  reason: string | null;
  cached: boolean;
}

/** 목록의 "기본" 줄(프로필 기본 등)의 값. 모델 이름은 영문 · 숫자로 시작하므로(서버 checkModelName) 겹치지 않는다. */
export const BASE_MODEL = '__profile__';
/** "기본" 줄: 고르면 모델을 비운다(null). 대화 · 확인 요청의 "프로필 기본", 프로필 화면(CLI 실행기)의 "CLI 기본 모델". */
export interface BaseRow {
  label: string;
  description?: string;
}

/** 조회 주소. 실행기를 모르면 null(조회하지 않는다). 계정이 없으면 그 실행기의 목록. */
export function modelsPath(runner: string | null | undefined, account: string | null | undefined, refresh = false): string | null {
  if (!runner) return null;
  return `/api/models?runner=${encodeURIComponent(runner)}${account ? `&account=${encodeURIComponent(account)}` : ''}${refresh ? '&refresh=1' : ''}`;
}

export interface PickerInput {
  /** 받은 묶음. 아직 못 받았으면 없음. */
  groups?: ModelGroup[] | null;
  /** 조회 요청이 실패한 까닭. */
  error?: string | null;
  /** 지금 값. 비어 있으면(null · '') 기본 줄이 지금 값이다. */
  current: string | null | undefined;
  base?: BaseRow | null;
  query: string;
}
export interface PickerRow {
  value: string;
  label: string;
  description?: string;
  isCurrent: boolean;
}
export interface PickerView {
  /** 맨 위 "지금" 글. */
  currentText: string;
  rows: PickerRow[];
  /** 목록 위 한 줄: 받는 중 · 실패 · 실시간 조회가 아닌 기본 목록. 없으면 null. */
  notice: string | null;
  /** 조회 요청이 실패했다(처음 받기든 새로 받기든). 알림 한 줄을 눈에 띄게 보인다. */
  failed: boolean;
  /** 모델 줄이 하나도 없을 때의 한 줄(기본 줄은 세지 않는다). */
  emptyText: string | null;
}

const CUSTOM_HINT = '“직접 적기”로 넣을 수 있습니다.';
const NO_VALUE = '고르지 않음';

/** 닫힌 칸에 보일 글: 지금 값, 비어 있으면 기본 줄의 글. */
export const triggerText = (current: string | null | undefined, base: BaseRow | null | undefined): string => current || base?.label || NO_VALUE;

/** 직접 적은 이름 → 넣을 값. 비면 null(넣지 않는다). 이름 검사는 서버가 한다. */
export const customModel = (text: string): string | null => text.trim() || null;

function notice(input: PickerInput): string | null {
  if (!input.groups) return input.error ? `목록을 받지 못했습니다(${input.error}). ${CUSTOM_HINT}` : `목록을 받는 중입니다. 기다리지 않고 ${CUSTOM_HINT}`;
  // 앞서 받은 목록이 있는데 새로 받기가 실패했다: 목록은 남기되 실패한 사실을 알린다.
  const stale = input.error ? `목록을 새로 받지 못했습니다(${input.error}). 앞서 받은 목록을 그대로 보여 줍니다. ${CUSTOM_HINT}` : null;
  const off = input.groups.filter(g => !g.live);
  if (!off.length) return stale;
  const many = input.groups.length > 1;
  const reasons = [...new Set(off.filter(g => g.reason).map(g => (many && g.account ? `${g.account.name}: ${g.reason}` : String(g.reason))))];
  const fallback = `실시간 조회가 아닌 기본 목록입니다${reasons.length ? ` — ${reasons.join(' / ')}` : '.'}`;
  return stale ? `${stale} ${fallback}` : fallback;
}

/** 선택 창에 보일 것. 기본 줄 → (목록 밖의 지금 값) → 받은 목록 순서. 검색은 모델 줄만 거른다. */
export function pickerView(input: PickerInput): PickerView {
  const current = input.current || null;
  const seen = new Set<string>();
  const items: ModelItem[] = [];
  for (const g of input.groups ?? []) {
    for (const i of g.items) {
      if (seen.has(i.id)) continue;
      seen.add(i.id);
      items.push(i);
    }
  }
  const models: PickerRow[] = items.map(i => {
    const description = i.label ?? (i.source === 'used' ? '프로필 · 대화에 적혀 있던 이름' : undefined);
    return {value: i.id, label: i.id, ...(description ? {description} : {}), isCurrent: i.id === current};
  });
  if (current && !seen.has(current)) models.unshift({value: current, label: current, description: '목록에 없는 이름', isCurrent: true});
  const q = input.query.trim().toLowerCase();
  const shown = q ? models.filter(r => r.value.toLowerCase().includes(q) || (r.description ?? '').toLowerCase().includes(q)) : models;
  const rows: PickerRow[] = [...(input.base ? [{value: BASE_MODEL, label: input.base.label, ...(input.base.description ? {description: input.base.description} : {}), isCurrent: !current}] : []), ...shown];
  const emptyText = shown.length ? null : q ? `“${input.query.trim()}”에 맞는 모델이 목록에 없습니다. ${CUSTOM_HINT}` : input.groups ? `보여 줄 모델이 없습니다. ${CUSTOM_HINT}` : null;
  return {currentText: triggerText(current, input.base), rows, notice: notice(input), failed: Boolean(input.error), emptyText};
}
