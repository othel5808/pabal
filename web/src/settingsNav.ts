// 설정 항목(예전 사이드바의 "구성" · "기록")의 목록과 주소 로직. 화면(App.tsx)이 쓰고, 순수 함수라 테스트에서 그대로 부른다.
// 주소는 #/settings/<항목> — 그 항목의 모달이 열린 상태다. 뒤에 깔리는 화면은 주소에 없고 App이 기억한다.

export interface SettingsItem {
  id: string;
  label: string;
}

export const SETTINGS_GROUPS: {title: string; items: SettingsItem[]}[] = [
  {
    title: 'AI',
    items: [
      {id: 'accounts', label: 'AI 계정'},
      {id: 'profiles', label: '프로필'},
      {id: 'skills', label: '스킬'},
      {id: 'mcp', label: '외부 도구'},
      {id: 'lessons', label: '학습'},
    ],
  },
  {
    title: '연결',
    items: [
      {id: 'projects', label: '프로젝트'},
      {id: 'connections', label: '연결 계정'},
      {id: 'discord', label: 'Discord'},
      {id: 'mailbox', label: '비서 우편함'},
      {id: 'schedules', label: '예약 실행'},
    ],
  },
  {
    title: '기록 · 시스템',
    items: [
      {id: 'usage', label: '기능 사용'},
      {id: 'events', label: '활동 기록'},
      {id: 'system', label: '시스템'},
    ],
  },
];

const ITEMS = new Map(SETTINGS_GROUPS.flatMap(g => g.items).map(i => [i.id, i]));
const FIRST = SETTINGS_GROUPS[0]!.items[0]!.id;

export function settingsLabel(id: string): string {
  return ITEMS.get(id)?.label ?? id;
}

export function settingsPath(id: string): string {
  return `settings/${id}`;
}

/**
 * 주소가 설정 항목을 가리키는지 본다. item은 열 항목(없으면 null), redirect는 주소를 고쳐 써야 할 때의 새 주소.
 * 옛 주소(항목 이름만 있는 주소)는 그 항목의 새 주소로, 항목이 없거나 모르는 #/settings 는 첫 항목으로 옮긴다.
 */
export function resolveSettings(route: string[]): {item: string | null; redirect: string | null} {
  const head = route[0];
  if (head === 'settings') {
    const id = route[1];
    if (id && ITEMS.has(id) && route.length === 2) return {item: id, redirect: null};
    const item = id && ITEMS.has(id) ? id : FIRST;
    return {item, redirect: settingsPath(item)};
  }
  if (head && ITEMS.has(head)) return {item: head, redirect: settingsPath(head)};
  return {item: null, redirect: null};
}

/** 기록 칸에 적어 두는 표시. fromPage는 이 칸이 앱 안의 화면에서 넘어와 생겼는지(그러면 뒤로 가기가 그 화면이다). */
export interface SettingsMark {
  fromPage: boolean;
}

/** 모달을 닫을 때 갈 곳. 앱 안에서 열었으면 뒤로 가고, 아니면 뒤에 깔린 화면의 주소로 지금 칸을 바꾼다. */
export function closeTarget(mark: SettingsMark | null | undefined, behind: string): {back: true} | {replace: string} {
  if (mark?.fromPage) return {back: true};
  const ok = behind && resolveSettings(behind.split('/')).item === null;
  return {replace: ok ? behind : 'chat'};
}
