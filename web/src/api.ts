// 서버 API 호출과 실시간 갱신. 화면은 상태를 따로 들지 않고, 이벤트가 오면 서버에서 다시 읽는다.
import {useCallback, useEffect, useRef, useState, useSyncExternalStore} from 'react';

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
/** 실시간 연결 상태. */
export const liveStore = createStore<'connecting' | 'live' | 'offline'>('connecting');

let source: EventSource | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

export function connectLive(): void {
  if (source) return;
  source = new EventSource('/api/stream');
  source.onopen = () => liveStore.set('live');
  source.onerror = () => liveStore.set('offline');
  source.onmessage = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      tickStore.set(tickStore.get() + 1);
    }, 250);
  };
}

export function reconnectLive(): void {
  source?.close();
  source = null;
  connectLive();
  tickStore.set(tickStore.get() + 1);
}

export const useTick = () => useSyncExternalStore(tickStore.subscribe, tickStore.get);
export const useLive = () => useSyncExternalStore(liveStore.subscribe, liveStore.get);
export const useAuthRequired = () => useSyncExternalStore(authStore.subscribe, authStore.get);

export interface Data<T> {
  data: T | undefined;
  error: string | null;
  reload: () => void;
}

/** GET 결과를 들고 있다가, 서버 이벤트가 오거나 30초가 지나면 다시 읽는다. path가 null이면 읽지 않는다. */
export function useData<T = Row>(path: string | null): Data<T> {
  const [state, setState] = useState<{path: string | null; data: T | undefined; error: string | null}>({path, data: undefined, error: null});
  const tick = useTick();
  const [manual, setManual] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    if (!path) return;
    const mine = ++seq.current;
    api<T>('GET', path).then(
      data => mine === seq.current && setState({path, data, error: null}),
      (e: Error) => mine === seq.current && setState(prev => ({path, data: prev.path === path ? prev.data : undefined, error: e.message})),
    );
  }, [path, tick, manual]);
  useEffect(() => {
    const t = setInterval(() => setManual(m => m + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  const reload = useCallback(() => setManual(m => m + 1), []);
  return {data: state.path === path ? state.data : undefined, error: state.error, reload};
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

export function go(path: string): void {
  window.location.hash = `#/${path}`;
}
