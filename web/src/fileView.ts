// 대화 파일 탐색기 4단계: 파일 보기 칸의 순수 로직. 화면(components/FileView.tsx · pages/Chat.tsx)과 시험(test/web-file-view.test.ts)이 같이 쓴다.
import type {FileContent, FileGitStatus} from './filesDto.ts';

// ───────── 폭별 배치 ─────────

/** 보기 칸을 붙였을 때 대화에 남아야 할 폭. 이보다 좁아지면 보기 칸이 대화 자리를 덮는다. */
export const CHAT_MIN_WIDTH = 320;

export type FileViewArea = 'chat' | 'panel' | 'view';
export interface FileViewLayout {
  /** wide: [대화 | 보기 | 칸], medium: [보기(대화를 덮음) | 칸], narrow: 한 칸씩 화면을 채운다(좁은 화면, 또는 칸을 붙이면 대화가 CHAT_MIN_WIDTH 아래로 줄 때) */
  mode: 'wide' | 'medium' | 'narrow';
  /** Layout의 가운데(본문) 자리에 둘 것 */
  content: FileViewArea;
  /** Layout의 end에 보기 칸을 둘지 */
  endView: boolean;
  /** Layout의 end에 파일 칸을 둘지 */
  endPanel: boolean;
  /** 보기 위에 "← 목록"을 둘지(좁은 화면) */
  back: boolean;
  /** 좁은 화면에서 보기가 화면을 채우는 동안 파일 칸을 숨긴 채 남겨 둘지 — "← 목록"으로 돌아오면 고른 곳 · 펼친 폴더 · 찾기가 그대로다 */
  panelHidden: boolean;
}

/**
 * 폭에 따라 대화 · 보기 · 파일 칸을 어디에 둘지. narrow는 ui.tsx의 useNarrow(메뉴가 햄버거로 바뀌는 폭)를 그대로 받는다.
 * layoutWidth는 대화 화면 틀의 폭(재기 전이면 null — 넓은 화면으로 둔다). 파일 칸을 닫으면 보기도 보이지 않는다.
 */
export function fileViewLayout(o: {narrow: boolean; panelOpen: boolean; fileOpen: boolean; layoutWidth: number | null; panelWidth: number; viewWidth: number}): FileViewLayout {
  // 칸을 옆에 붙이면 대화가 CHAT_MIN_WIDTH 아래로 줄 때(가운데 폭에 대화 목록까지 있을 때)도 좁은 화면처럼 하나씩 채운다 — 대화가 세로로 무너지지 않게.
  const tight = o.panelOpen && o.layoutWidth !== null && o.layoutWidth - o.panelWidth < CHAT_MIN_WIDTH;
  if (o.narrow || tight) {
    if (!o.panelOpen) return {mode: 'narrow', content: 'chat', endView: false, endPanel: false, back: false, panelHidden: false};
    return o.fileOpen ? {mode: 'narrow', content: 'view', endView: false, endPanel: false, back: true, panelHidden: true} : {mode: 'narrow', content: 'panel', endView: false, endPanel: false, back: false, panelHidden: false};
  }
  if (!o.panelOpen) return {mode: 'wide', content: 'chat', endView: false, endPanel: false, back: false, panelHidden: false};
  if (!o.fileOpen) return {mode: 'wide', content: 'chat', endView: false, endPanel: true, back: false, panelHidden: false};
  const room = o.layoutWidth === null ? Infinity : o.layoutWidth - o.panelWidth - o.viewWidth;
  if (room < CHAT_MIN_WIDTH) return {mode: 'medium', content: 'view', endView: false, endPanel: true, back: false, panelHidden: false};
  return {mode: 'wide', content: 'chat', endView: true, endPanel: true, back: false, panelHidden: false};
}

// ───────── 보기 칸 폭 기억(이 브라우저) ─────────

export const FILE_VIEW_KEY = 'iris.fileView';
export const FILE_VIEW_DEFAULT_WIDTH = 520;
export const FILE_VIEW_MIN_WIDTH = 320;
export const FILE_VIEW_MAX_WIDTH = 1200;

interface PrefStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
const clamp = (w: number) => Math.min(FILE_VIEW_MAX_WIDTH, Math.max(FILE_VIEW_MIN_WIDTH, Math.round(w)));

export function readViewWidth(store: PrefStore | null): number {
  try {
    const raw = store?.getItem(FILE_VIEW_KEY);
    if (!raw) return FILE_VIEW_DEFAULT_WIDTH;
    const v: unknown = JSON.parse(raw);
    const w = v && typeof v === 'object' ? (v as {width?: unknown}).width : undefined;
    return typeof w === 'number' && Number.isFinite(w) ? clamp(w) : FILE_VIEW_DEFAULT_WIDTH;
  } catch {
    return FILE_VIEW_DEFAULT_WIDTH;
  }
}

export function writeViewWidth(width: number, store: PrefStore | null): void {
  try {
    store?.setItem(FILE_VIEW_KEY, JSON.stringify({width: clamp(width)}));
  } catch {
    // 저장소 차단: 기억하지 않을 뿐 칸은 쓴다.
  }
}

// ───────── 종류 → 보기 방식 ─────────

/** source: HTML · SVG를 그리지 않고 글로. download: 종류 · 크기와 내려받기만. */
export type ViewMode = 'text' | 'markdown' | 'image' | 'audio' | 'video' | 'pdf' | 'source' | 'download';

export function viewModeOf(c: Pick<FileContent, 'kind' | 'text'>): ViewMode {
  switch (c.kind) {
    case 'text':
    case 'markdown':
      return c.text === null ? 'download' : c.kind;
    case 'html':
    case 'svg':
      return c.text === null ? 'download' : 'source';
    case 'image':
    case 'audio':
    case 'video':
    case 'pdf':
      return c.kind;
    default:
      return 'download';
  }
}

/** 새 탭에서 열기를 둘지(PDF · 그림). */
export const opensInTab = (m: ViewMode): boolean => m === 'pdf' || m === 'image';

/** 커밋하지 않은 변경이 있는지(무시 · 상태 없음 · git 아님은 없음). */
export const hasChanges = (s: FileGitStatus | null): boolean => s !== null && s !== 'ignored';

/**
 * 보일 탭. 변경이 있으면 내용 · 변경. 내용을 못 읽었으면(지워진 파일 등) 변경 묶음에서 열었거나 변경이 있는 파일은 변경만,
 * 트리에서 열었으면 내용(오류를 보인다).
 */
export function viewTabs(o: {status: FileGitStatus | null; contentFailed: boolean; picked?: 'content' | 'diff'}): ('content' | 'diff')[] {
  if (o.contentFailed) return hasChanges(o.status) || o.picked === 'diff' ? ['diff'] : ['content'];
  return hasChanges(o.status) ? ['content', 'diff'] : ['content'];
}

// ───────── 코드 색칠 언어(CodeBlock이 아는 것만) ─────────

const LANGS: Record<string, string> = {
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx',
  py: 'python', json: 'json', sh: 'bash', bash: 'bash', zsh: 'bash', yml: 'yaml', yaml: 'yaml', html: 'html', htm: 'html', svg: 'svg', xml: 'xml',
  css: 'css', scss: 'scss', less: 'less', sql: 'sql', go: 'go', rs: 'rust', c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', hpp: 'cpp',
  kt: 'kotlin', kts: 'kotlin', swift: 'swift', php: 'php', md: 'markdown', markdown: 'markdown',
};

export function langOf(path: string): string | undefined {
  const name = path.split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return undefined;
  return LANGS[name.slice(dot + 1).toLowerCase()];
}

/** 보기 칸이 들고 있는 "고름": 고른 것(파일 칸이 넘긴 값 그대로), 보이는 보기(내용 · 변경), 고를 때마다 느는 번호. */
export interface ViewPick<P extends {view: 'content' | 'diff'}> {
  picked: P;
  tab: 'content' | 'diff';
  seq: number;
}

/**
 * 파일 칸에서 새로 고를 때마다(같은 파일 · 같은 값이라도 새 고름이면) 고른 쪽 보기로 돌아가고 번호를 올린다 —
 * 손으로 보기를 바꾼 뒤 찾기 결과 · 변경 목록에서 같은 파일을 다시 눌러도 요청한 보기로 바뀐다. 같은 고름이면 그대로 둔다.
 */
export function viewOnPick<P extends {view: 'content' | 'diff'}>(prev: ViewPick<P> | null, picked: P): ViewPick<P> {
  if (prev && prev.picked === picked) return prev;
  return {picked, tab: picked.view, seq: (prev?.seq ?? 0) + 1};
}
