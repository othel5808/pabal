// 대화 화면 오른쪽 칸의 기능 탭 틀(대화 파일 탐색기 5)의 순수 로직. 화면(components/SidePanel.tsx · *Tab.tsx · FilePanel*.tsx)과
// 시험(test/web-side-panel.test.ts)이 같이 쓴다. 탭을 더할 때는 SIDE_TABS에 한 줄 · 탭 컴포넌트 파일 하나를 더한다.
import type {FileGitInfo, FileSearch, FileSearchRange} from './filesDto.ts';

// ───────── 탭 ─────────

export type SideTab = 'files' | 'changes' | 'run';

/** 칸 맨 위의 탭(이 차례로 보인다). */
export const SIDE_TABS: {id: SideTab; label: string}[] = [
  {id: 'files', label: '파일'},
  {id: 'changes', label: '변경'},
  {id: 'run', label: '진행'},
];

export interface TabCount {
  count: number;
  /** 상한에 닿아 실제로는 더 있다 */
  more: boolean;
}

/** 탭마다 붙일 수(0 · 모름이면 붙이지 않는다). */
export function sideTabs(counts: Partial<Record<SideTab, TabCount | null>>): {id: SideTab; label: string; badge: string | null}[] {
  return SIDE_TABS.map(t => {
    const c = counts[t.id];
    return {...t, badge: c && c.count > 0 ? `${c.count}${c.more ? '+' : ''}` : null};
  });
}

/** 변경 탭의 수: 커밋하지 않은 변경(파일 단위). git이 아니면 0. */
export function changeCount(git: FileGitInfo | null): TabCount {
  return git ? {count: git.changes.length, more: git.changes_truncated} : {count: 0, more: false};
}

export function parseSideTab(v: unknown): SideTab {
  return SIDE_TABS.some(t => t.id === v) ? (v as SideTab) : 'files';
}

// ───────── 고른 탭 기억(이 브라우저) ─────────

export const SIDE_TAB_KEY = 'iris.sidePanel.tab';
interface PrefStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** 없음 · 모르는 값 · 저장소 차단이면 파일 탭. */
export function readSideTab(store: PrefStore | null): SideTab {
  try {
    return parseSideTab(store?.getItem(SIDE_TAB_KEY) ?? null);
  } catch {
    return 'files';
  }
}

export function writeSideTab(tab: SideTab, store: PrefStore | null): void {
  try {
    store?.setItem(SIDE_TAB_KEY, tab);
  } catch {
    // 저장소 차단: 기억하지 않을 뿐 탭은 쓴다.
  }
}

// ───────── 파일 탭의 찾기: 이름 / 내용 ─────────

export type FindMode = 'name' | 'content';
export const FIND_MODES: {value: FindMode; label: string}[] = [
  {value: 'name', label: '이름'},
  {value: 'content', label: '내용'},
];

/** 내용 찾기는 이 글자 수부터(서버도 같은 하한을 둔다). */
export const CONTENT_MIN_CHARS = 2;

export const contentReady = (q: string): boolean => [...q.trim()].length >= CONTENT_MIN_CHARS;

export interface HitPart {
  text: string;
  hit: boolean;
}

/** 한 줄을 앞 · 맞은 곳 · 뒤 조각으로 나눈다. 자리는 정렬 · 겹침 합치기 · 글 안으로 자르기를 한다. */
export function splitHit(text: string, ranges: FileSearchRange[]): HitPart[] {
  const spans = ranges
    .map(r => [Math.max(0, r.start), Math.min(text.length, r.start + r.length)] as [number, number])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  const merged: [number, number][] = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
    else merged.push([s[0], s[1]]);
  }
  const out: HitPart[] = [];
  let at = 0;
  for (const [a, b] of merged) {
    if (a > at) out.push({text: text.slice(at, a), hit: false});
    out.push({text: text.slice(a, b), hit: true});
    at = b;
  }
  if (at < text.length || out.length === 0) out.push({text: text.slice(at), hit: false});
  return out;
}

export interface SearchGroup {
  path: string;
  /** 윗 폴더(뿌리 바로 아래면 '') */
  dir: string;
  name: string;
  hits: {line: number; parts: HitPart[]; cutBefore: boolean; cutAfter: boolean}[];
}

/** 서버의 내용 찾기 응답을 파일마다 묶은 화면 줄로. */
export function groupSearch(r: FileSearch): SearchGroup[] {
  return r.files.map(f => {
    const cut = f.path.lastIndexOf('/');
    return {
      path: f.path,
      dir: cut >= 0 ? f.path.slice(0, cut) : '',
      name: cut >= 0 ? f.path.slice(cut + 1) : f.path,
      hits: f.hits.map(h => ({line: h.line, parts: splitHit(h.text, h.ranges), cutBefore: h.cut_before, cutAfter: h.cut_after})),
    };
  });
}

const CUT_WHY: Record<NonNullable<FileSearch['reason']>, string> = {
  max_matches: '맞은 곳이 많아',
  max_files: '맞은 파일이 많아',
  timeout: '찾는 시간이 길어',
  output: '결과가 커서',
};

/** 결과 위의 한 줄: 수, 상한에 닿았으면 "앞부분만"과 까닭. */
export function searchNote(r: FileSearch): string {
  if (r.files.length === 0 && !r.truncated) return '맞는 곳이 없습니다.';
  const found = `파일 ${r.files.length}개에서 ${r.matches}곳을 찾았습니다.`;
  if (!r.truncated) return found;
  return `${r.reason ? CUT_WHY[r.reason] : '상한에 닿아'} 앞부분만 보입니다 — ${found}`;
}

/** 내용 찾기 응답이 어느 찾기(뿌리 · 찾는 말)의 것인지. */
export interface SearchFor {
  root: string;
  q: string;
}

/**
 * 지금 화면의 찾기(뿌리 · 찾는 말)에 맞는 결과만 내준다. 찾는 말 · 뿌리를 바꾸면 새 응답이 오기 전까지 앞 결과를 숨긴다
 * (보이거나 눌리지 않게). 서버는 찾는 말을 그대로 찾으니 빈칸 하나만 달라도 다른 찾기다.
 * 같은 찾기를 다시 읽는 동안(새로고침)은 앞 결과를 그대로 둔다.
 */
export function shownSearch<T>(state: {result: T | null; for: SearchFor | null}, root: string, q: string): T | null {
  if (!state.result || !state.for) return null;
  return state.for.root === root && state.for.q === q ? state.result : null;
}
