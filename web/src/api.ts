// 서버 API 호출과 실시간 갱신. 화면은 상태를 따로 들지 않고, 이벤트가 오면 서버에서 다시 읽는다.
import {useCallback, useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {settingsHop} from './settingsNav';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export async function api<T = Row>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? {'content-type': 'application/json'} : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  let json: Row = {};
  try {
    json = await res.json();
  } catch {
    // 본문이 없는 응답
  }
  if (!res.ok) {
    if (res.status === 401) authStore.set(true);
    throw new ApiError(json.error?.code ?? 'error', json.error?.message ?? `요청 실패 (HTTP ${res.status})`, res.status);
  }
  return json as T;
}

function createStore<T>(initial: T) {
  let value = initial;
  const subs = new Set<() => void>();
  return {
    get: () => value,
    set: (v: T) => {
      if (v === value) return;
      value = v;
      subs.forEach(f => f());
    },
    subscribe: (f: () => void) => {
      subs.add(f);
      return () => subs.delete(f);
    },
  };
}

/** 서버가 접근 토큰을 요구하는지. */
export const authStore = createStore(false);
/** 서버 이벤트가 올 때마다 올라가는 숫자. 화면이 이 값에 맞춰 다시 읽는다. */
const tickStore = createStore(0);
/** 계정 쪽 이벤트(account.* — 추가 · 고침 · 삭제 · 막힘 · 한도 새로고침)가 올 때만 올라가는 숫자. 사이드바의 "AI 계정" 칸이 이것으로 다시 읽는다. */
const accountTickStore = createStore(0);
/** 실시간 연결 상태. */
export const liveStore = createStore<'connecting' | 'live' | 'offline'>('connecting');

let source: EventSource | null = null;
/** 실시간 이벤트를 그대로 받아 보는 쪽(웹 화면의 알림 — components/WebNotify.tsx). 이미 오는 흐름을 나눠 받을 뿐 서버를 더 두드리지 않는다. */
const liveListeners = new Set<(ev: Row) => void>();

/** 실시간 이벤트 하나하나를 받는다. 돌려주는 함수로 뗀다. */
export function onLiveEvent(f: (ev: Row) => void): () => void {
  liveListeners.add(f);
  return () => liveListeners.delete(f);
}

/** 실시간 연결이 설 때마다(처음 · 끊겼다 다시) 부를 쪽. 웹 화면의 알림이 끊긴 동안의 사건을 기록에서 따라 읽는 데 쓴다. */
const liveOpenListeners = new Set<() => void>();

export function onLiveOpen(f: () => void): () => void {
  liveOpenListeners.add(f);
  return () => liveOpenListeners.delete(f);
}

let timer: ReturnType<typeof setTimeout> | null = null;

export function connectLive(): void {
  if (source) return;
  source = new EventSource('/api/stream');
  source.onopen = () => {
    liveStore.set('live');
    liveOpenListeners.forEach(f => f());
  };
  source.onerror = () => liveStore.set('offline');
  source.onmessage = e => {
    // 어느 대화의 일인지 알면 그 대화만 다시 읽게 알린다(보드의 창들이 남의 일로 다시 읽지 않도록).
    try {
      const ev = JSON.parse(e.data);
      const sid = ev?.data?.session_id;
      if (typeof sid === 'string') notifySession(sid);
      else if (/^(inbox|session)\./.test(String(ev?.type))) notifySession(null);
      if (/^account\./.test(String(ev?.type))) accountTickStore.set(accountTickStore.get() + 1);
      if (ev && typeof ev === 'object') liveListeners.forEach(f => f(ev));
    } catch {
      // 모르는 모양의 이벤트는 전체 갱신에만 쓴다
    }
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      tickStore.set(tickStore.get() + 1);
    }, 250);
  };
}

// ── 대화 하나를 따라 읽기 ──

const sessionSubs = new Map<string, Set<() => void>>();

/** 그 대화를 보고 있는 화면에 "다시 읽어라"를 알린다. id가 null이면 모두에게. */
export function notifySession(id: string | null): void {
  if (id === null) for (const set of sessionSubs.values()) set.forEach(f => f());
  else sessionSubs.get(id)?.forEach(f => f());
}

export interface SessionData extends Data<Row> {
  /** 서버가 그 대화를 거절했다(지워졌거나 없는 대화). 연결 실패와 구분한다. */
  isMissing: boolean;
}

/**
 * 대화 하나의 상세. 그 대화에 일이 있을 때만 다시 읽는다(전체 이벤트마다 읽지 않는다).
 * 늦게 온 옛 응답은 새 상태를 덮지 않는다.
 */
export function useSession(id: string): SessionData {
  const [state, setState] = useState<{data: Row | undefined; error: string | null; isMissing: boolean}>({data: undefined, error: null, isMissing: false});
  const seq = useRef(0);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const load = useCallback(() => {
    const mine = ++seq.current;
    api<Row>('GET', `/api/sessions/${encodeURIComponent(id)}`).then(
      data => mine === seq.current && setState({data, error: null, isMissing: false}),
      (e: Error) => mine === seq.current && setState(prev => ({data: prev.data, error: e.message, isMissing: e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 401})),
    );
  }, [id]);
  useEffect(() => {
    load();
    // 같은 대화의 알림이 몰려 와도 읽기는 한 번으로 모은다.
    const soon = () => {
      if (pending.current) return;
      pending.current = setTimeout(() => {
        pending.current = null;
        load();
      }, 200);
    };
    let set = sessionSubs.get(id);
    if (!set) sessionSubs.set(id, (set = new Set()));
    set.add(soon);
    const slow = setInterval(load, 30_000);
    return () => {
      set.delete(soon);
      if (set.size === 0) sessionSubs.delete(id);
      clearInterval(slow);
      if (pending.current) clearTimeout(pending.current);
      pending.current = null;
    };
  }, [id, load]);
  return {...state, reload: load};
}

// ── 대화 목록의 상태(서버 src/core/session-activity.ts가 계산) ──

/** 대화마다 하나, 급한 순서: 나를 기다림 > 실패 > 멈춤 > 실행 중 > 하위 작업을 기다림 > 새 답 > 없음. */
export type SessionActivity = 'waiting_me' | 'failed' | 'stopped' | 'running' | 'waiting_children' | 'new_reply' | 'none';

/** GET /api/sessions 줄(과 대화 상세)에 실리는 칸. */
export interface SessionActivityFields {
  activity?: SessionActivity;
  /** 마지막으로 본 때(없으면 연 적 없음). */
  seen_at?: number | null;
}

/** 본 것으로 치기: 대화를 열 때 부른다. 목록 순서(updated_at)는 바뀌지 않는다. */
export function markSessionSeen(id: string): Promise<{id: string; seen_at: number; activity: SessionActivity}> {
  return api('POST', `/api/sessions/${encodeURIComponent(id)}/seen`, {});
}

// ── 파일 올리기 ──

export interface Uploaded {
  file: string;
  name: string;
  kind: 'image' | 'audio' | 'video' | 'document';
  media_type: string;
  bytes: number;
}

/** 파일 하나를 그 대화의 첨부로 올린다. 본문을 그대로 보낸다(큰 오디오·영상을 글자로 바꾸지 않는다). */
export async function uploadFile(sessionId: string, file: File): Promise<Uploaded> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/uploads?name=${encodeURIComponent(file.name || '붙여넣은 파일')}`, {
    method: 'POST',
    headers: {'content-type': 'application/octet-stream'},
    body: file,
    credentials: 'same-origin',
  });
  let json: Row = {};
  try {
    json = await res.json();
  } catch {
    // 본문이 없는 응답
  }
  if (!res.ok) {
    if (res.status === 401) authStore.set(true);
    throw new ApiError(json.error?.code ?? 'error', json.error?.message ?? `올리지 못했습니다 (HTTP ${res.status})`, res.status);
  }
  return json as Uploaded;
}

export const fmtBytes = (n: number): string => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : n >= 1024 ? `${Math.round(n / 1024)}KB` : `${n}B`);

export function reconnectLive(): void {
  source?.close();
  source = null;
  connectLive();
  tickStore.set(tickStore.get() + 1);
  accountTickStore.set(accountTickStore.get() + 1);
}

export const useAccountTick = () => useSyncExternalStore(accountTickStore.subscribe, accountTickStore.get);
export const useTick = () => useSyncExternalStore(tickStore.subscribe, tickStore.get);
export const useLive = () => useSyncExternalStore(liveStore.subscribe, liveStore.get);
export const useAuthRequired = () => useSyncExternalStore(authStore.subscribe, authStore.get);

export interface Data<T> {
  data: T | undefined;
  error: string | null;
  reload: () => void;
  /** 서버가 그 대상을 거절했다(지워졌거나 없음 — 401을 뺀 4xx). 연결 실패 · 5xx와 구분한다. */
  isMissing?: boolean;
}

/** GET 결과를 들고 있다가, 서버 이벤트가 오거나 30초가 지나면 다시 읽는다. path가 null이면 읽지 않는다. */
export function useData<T = Row>(path: string | null): Data<T> {
  const [state, setState] = useState<{path: string | null; data: T | undefined; error: string | null; isMissing?: boolean}>({path, data: undefined, error: null});
  const tick = useTick();
  const [manual, setManual] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    if (!path) return;
    const mine = ++seq.current;
    api<T>('GET', path).then(
      data => mine === seq.current && setState({path, data, error: null}),
      (e: Error) => mine === seq.current && setState(prev => ({path, data: prev.path === path ? prev.data : undefined, error: e.message, isMissing: e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 401})),
    );
  }, [path, tick, manual]);
  useEffect(() => {
    const t = setInterval(() => setManual(m => m + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  const reload = useCallback(() => setManual(m => m + 1), []);
  return {data: state.path === path ? state.data : undefined, error: state.error, reload, isMissing: state.path === path && Boolean(state.isMissing)};
}

// ── 주소(해시) 라우팅 ──

function readRoute(): string[] {
  return window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
}

const routeStore = createStore<string>(readRoute().join('/'));
window.addEventListener('hashchange', () => routeStore.set(readRoute().join('/')));

export function useRoute(): string[] {
  const r = useSyncExternalStore(routeStore.subscribe, routeStore.get);
  return r ? r.split('/') : [];
}

/** 다른 화면으로 옮긴다. 기록에 한 칸 남는다(뒤로 가기로 돌아온다). */
export function go(path: string): void {
  // 설정 모달 안에서 다른 설정 항목으로 가는 것은 지금 칸을 바꾼다(뒤로 가기 한 번에 모달이 닫히게).
  const hop = settingsHop(readRoute(), path);
  if (hop) return replaceRoute(hop, true);
  window.location.hash = `#/${path}`;
}

/**
 * 설정 모달이 열려 있는 동안 화면 안의 링크(<a href="#/settings/…">)도 go()와 같은 길로 보낸다.
 * 새 탭으로 열기(보조 키 · 가운데 단추 · target)는 그대로 둔다. 돌려주는 함수로 뗀다.
 */
export function hopSettingsLinks(): () => void {
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target instanceof Element ? e.target.closest('a') : null;
    const href = a?.getAttribute('href');
    if (!a || !href?.startsWith('#/') || (a.target && a.target !== '_self')) return;
    const hop = settingsHop(readRoute(), href.slice(2));
    if (!hop) return;
    e.preventDefault();
    replaceRoute(hop, true);
  };
  document.addEventListener('click', onClick, true);
  return () => document.removeEventListener('click', onClick, true);
}

/** 지금 칸의 주소만 고친다(자동 정리처럼 사용자가 한 일이 아닌 고침). 기록을 늘리지 않는다. keepState면 칸에 적어 둔 표시(history.state)를 남긴다. */
export function replaceRoute(path: string, keepState = false): void {
  window.history.replaceState(keepState ? window.history.state : null, '', `#/${path}`);
  routeStore.set(readRoute().join('/'));
}

// ── 대화 보드 ──
// 보드에 무엇을 올렸는지는 주소가 정본이다(#/board/<id>,<id>). 마지막으로 본 보드만 이 브라우저에 기억해 둔다.

const BOARD_KEY = 'iris.board';

export function lastBoard(): string[] {
  try {
    return (localStorage.getItem(BOARD_KEY) ?? '').split(',').filter(Boolean);
  } catch {
    return [];
  }
}

export function rememberBoard(ids: string[]): void {
  try {
    localStorage.setItem(BOARD_KEY, ids.join(','));
  } catch {
    // 저장소를 못 쓰는 브라우저에서는 기억하지 않는다
  }
}

export const BOARD_MAX = 9;
const SESSION_ID = /^s_[0-9a-z]{4,32}$/;

/**
 * 주소의 보드 조각을 창 목록으로 읽는다. 주소는 밖에서 들어오는 값이다:
 * 세션 id 모양이 아닌 조각·빈 조각·되풀이된 id·10번째부터는 버리고, 버린 것이 있었는지 알려 준다.
 */
export function parseBoard(spec: string | null): {ids: string[]; dropped: number} {
  const parts = (spec ?? '').split(',').map(x => x.trim());
  const ids: string[] = [];
  let dropped = 0;
  for (const p of parts) {
    if (!p) continue;
    if (!SESSION_ID.test(p) || ids.includes(p) || ids.length >= BOARD_MAX) dropped++;
    else ids.push(p);
  }
  return {ids, dropped};
}

export const boardPath = (ids: string[]): string => (ids.length ? `board/${ids.join(',')}` : 'board');

// 목록에서 끌어다 놓기: Iris 목록에서 시작한 끌기만 받는다(파일 끌어놓기와 섞이지 않게 전용 종류를 쓴다).
export const ITEM_TYPE = 'application/x-iris-item';
export interface DragItem {
  type: 'session' | 'project';
  id: string;
}

export function startItemDrag(e: {dataTransfer: DataTransfer | null}, item: DragItem): void {
  if (!e.dataTransfer) return;
  e.dataTransfer.setData(ITEM_TYPE, JSON.stringify(item));
  e.dataTransfer.effectAllowed = 'copy';
}

export const hasItem = (dt: DataTransfer | null): boolean => Boolean(dt && [...dt.types].includes(ITEM_TYPE));
export const hasFiles = (dt: DataTransfer | null): boolean => Boolean(dt && [...dt.types].includes('Files'));

export function readItem(dt: DataTransfer | null): DragItem | null {
  if (!dt) return null;
  try {
    const v = JSON.parse(dt.getData(ITEM_TYPE));
    return (v?.type === 'session' || v?.type === 'project') && typeof v.id === 'string' ? v : null;
  } catch {
    return null;
  }
}

/** 마지막 보드에 대화 하나를 더한 주소 조각을 돌려준다. */
// 한 대화 보기에서 마지막으로 본 대화. 보드에서 "한 대화"로 돌아갈 때만 쓴다.
const CHAT_KEY = 'iris.chat';

export function lastChat(): string | null {
  try {
    return localStorage.getItem(CHAT_KEY);
  } catch {
    return null;
  }
}

export function rememberChat(id: string): void {
  try {
    localStorage.setItem(CHAT_KEY, id);
  } catch {
    // 저장소를 못 쓰는 브라우저에서는 기억하지 않는다
  }
}

/** 지운 대화를 이 브라우저의 기억(마지막 대화 · 마지막 보드)에서 뺀다. */
export function forgetSession(id: string): void {
  try {
    if (localStorage.getItem(CHAT_KEY) === id) localStorage.removeItem(CHAT_KEY);
  } catch {
    // 저장소를 못 쓰는 브라우저
  }
  const board = lastBoard();
  if (board.includes(id)) rememberBoard(board.filter(x => x !== id));
}

export function addToBoard(id: string, max = 9): string {
  const ids = lastBoard().filter(x => x !== id);
  return [...ids.slice(-(max - 1)), id].join(',');
}

// ── 대화 파일 탐색기(읽기만) ──
// 서버(GET /api/files/…)의 응답 모양. 요청은 뿌리 id + 뿌리 안 상대 경로로만 한다(절대 경로를 보내지 않는다).
// 날것 바이트는 주소만 만든다 — <img> · <iframe> · 새 탭은 로그인 쿠키로 열린다(대화 첨부 · 작업 폴더 파일과 같은 방식, 주소에 토큰을 싣지 않는다).

import type {FileRoot, SessionFolder, FileRootsResponse, FileGitStatus, FileGitChange, FileGitInfo, FileEntry, DirListing, FileKind, FileContent, FileDiff, FileSearchRange, FileSearchHit, FileSearchFile, FileSearch} from './filesDto.ts';
export type {FileRoot, SessionFolder, FileRootsResponse, FileGitStatus, FileGitChange, FileGitInfo, FileEntry, DirListing, FileKind, FileContent, FileDiff, FileSearchRange, FileSearchHit, FileSearchFile, FileSearch} from './filesDto.ts';

const fileQuery = (root: string, path: string): string => `root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`;

/** 뿌리 목록. 대화 id를 주면 그 대화의 폴더(뿌리 id · 상대 경로)도 함께. */
export const fileRoots = (sessionId?: string | null): Promise<FileRootsResponse> =>
  api<FileRootsResponse>('GET', `/api/files/roots${sessionId ? `?session=${encodeURIComponent(sessionId)}` : ''}`);
/** 한 폴더의 목록(폴더를 펼칠 때 한 폴더씩) + git 정보. */
export const fileList = (root: string, path = ''): Promise<DirListing> => api<DirListing>('GET', `/api/files/list?${fileQuery(root, path)}`);
/** 파일의 종류 · 크기 · 고친 때 · git 상태 + 글이면 앞부분. */
export const fileContent = (root: string, path: string): Promise<FileContent> => api<FileContent>('GET', `/api/files/content?${fileQuery(root, path)}`);
/** 한 파일의 커밋하지 않은 변경. */
export const fileDiff = (root: string, path: string): Promise<FileDiff> => api<FileDiff>('GET', `/api/files/diff?${fileQuery(root, path)}`);
/** 폴더(path) 아래 파일의 글에서 q를 찾는다(글 그대로 · 대소문자 무시 · 두 글자 이상). */
export const fileSearch = (root: string, path: string, q: string): Promise<FileSearch> =>
  api<FileSearch>('GET', `/api/files/search?${fileQuery(root, path)}&q=${encodeURIComponent(q)}`);
/** 날것 바이트의 주소(미리 보기 · 새 탭 · 내려받기). download면 늘 내려받기로. */
export const fileRawUrl = (root: string, path: string, opts: {download?: boolean} = {}): string =>
  `/api/files/raw?${fileQuery(root, path)}${opts.download ? '&download=1' : ''}`;
