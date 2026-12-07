// 웹 화면의 알림(작업 t_s9vbtfyk): 웹으로 접속해 있을 때 내 차례가 생기면 화면 안 한 줄 · 탭 제목 수 · (될 때만) 브라우저 알림으로 알린다.
// 순수 함수만 둔다(화면 없이 시험한다 — test/web-notify-web.test.ts). 그리는 것은 components/WebNotify.tsx.
// 설정은 이 브라우저에만 저장한다 — 서버 설정 os_notify(이 컴퓨터의 알림)와는 따로다. 단계의 뜻은 os_notify와 같다(src/core/osnotify.ts).

type Item = Record<string, any>;

export type WebNotifyLevel = 'off' | 'inbox' | 'all';

/** 이 브라우저(localStorage)에 단계를 저장하는 열쇠. */
export const WEB_NOTIFY_KEY = 'iris.webNotify.level';
/** 기본은 "내 차례만". */
export const WEB_NOTIFY_DEFAULT: WebNotifyLevel = 'inbox';

export const WEB_NOTIFY_LEVELS: {value: WebNotifyLevel; label: string; description?: string}[] = [
  {value: 'inbox', label: '내 차례만', description: '내가 정할 확인 요청(승인 · 질문)과 알림이 새로 생겼을 때. 에이전트가 처리할 수 있는 것은 알리지 않습니다(오래 조용한 실행은 실행마다 한 번 알립니다)'},
  {value: 'all', label: '끝난 일도', description: '위에 더해 작업 완료, 대화의 응답 완료 · 실패, 지속 목표가 멈췄을 때도 알립니다(이 컴퓨터 알림의 "모두"와 같은 대상)'},
  {value: 'off', label: '끄기', description: '줄 · 브라우저 알림을 띄우지 않습니다(탭 제목 수는 그대로)'},
];

export function parseLevel(v: string | null | undefined): WebNotifyLevel {
  return v === 'off' || v === 'inbox' || v === 'all' ? v : WEB_NOTIFY_DEFAULT;
}

/** 저장소에서 단계를 읽는다. 읽지 못하면(사생활 보호 모드 등) 기본값. */
export function readLevel(storage: {getItem: (k: string) => string | null}): WebNotifyLevel {
  try {
    return parseLevel(storage.getItem(WEB_NOTIFY_KEY));
  } catch {
    return WEB_NOTIFY_DEFAULT;
  }
}

/**
 * 확인 요청 하나를 알릴지: 답을 기다리는 사용자 몫 · 알림만(이 컴퓨터 알림의 규칙과 같다 — 에이전트 몫은 바로 알리지 않는다).
 * 예외도 같다: 오래 조용한 실행(run_quiet)은 에이전트 몫이어도 알린다 — 실행마다 한 번 열리는 항목이다(src/core/inbox-owner.ts notifiesNow).
 */
export function inboxNotifiable(item: Item, level: WebNotifyLevel): boolean {
  if (level === 'off' || item.status !== 'pending') return false;
  return item.owner === 'user' || item.owner === 'notice' || item.kind === 'run_quiet';
}

export interface WebNotice {
  /** 같은 것을 한 번만 띄우는 열쇠. */
  key: string;
  title: string;
  /** 나온 곳: 프로젝트 · 작업 또는 대화 제목. 없으면 빈 글. */
  from: string;
  /** 누르면 갈 곳. */
  href: string;
  /** 확인 요청이면 그 id — 누르면 작업 화면의 그 요청 카드로 간다(focusInbox). */
  inboxId?: string;
}

const clip = (s: unknown, max: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** 나온 곳 한 줄: 프로젝트 이름 · 작업 제목, 작업이 없으면 대화 제목. 교훈 글 · 대상 글 같은 본문은 싣지 않는다(origin.line을 쓰지 않는 까닭). */
export function originFrom(origin: Item | undefined): string {
  if (!origin) return '';
  const parts: string[] = [];
  if (origin.project?.name) parts.push(clip(origin.project.name, 40));
  if (origin.task) parts.push(origin.task.deleted ? `작업 ${origin.task.id}(지워짐)` : clip(origin.task.title, 60));
  else if (origin.session) parts.push(origin.session.deleted ? '대화(지워짐)' : `대화 "${clip(origin.session.title, 60)}"`);
  return parts.join(' · ');
}

/** 확인 요청의 알림 글: 제목과 나온 곳만. 누르면 작업 화면 맨 위 "내 차례"의 그 요청 카드로 간다. */
export function inboxNotice(item: Item): WebNotice {
  return {key: `inbox:${item.id}`, title: clip(item.title, 120) || '확인 요청', from: originFrom(item.origin), href: '#/tasks', inboxId: String(item.id)};
}

/**
 * 새로 생긴 요청만 골라 한 번씩 알린다.
 * 새 요청인지는 요청을 만든 때(서버 시각 created_at)로만 가른다 — 화면을 연 때(서버 시각) 뒤에 만든 것이면,
 * 첫 목록 · 실시간 사건 뒤 다시 읽기 · 실패 뒤 재시도 · 여러 번 나눠 읽기 가운데 어느 길로 처음 보든 새 요청이다. 앞에 만든 것은 탭 제목 수에만 든다.
 * 같은 것을 두 번 띄우지 않는 것은 id로만 지킨다. 알리지 않는 것(에이전트 몫 · 꺼진 동안 온 것)도 정한 것으로 둔다 — 나중에 몰아서 뜨지 않게.
 * 화면을 연 때를 아직 모르면(첫 상태 응답 전) 본 요청을 들고 있다가 안 뒤에 가른다.
 */
export class NoticeTracker {
  /** 화면을 연 때(서버 시각, ms). 모르면 null. */
  openedAt: number | null = null;
  /** 알렸거나 알리지 않기로 정한 것. */
  private decided = new Set<string>();
  /** 화면을 연 때를 알기 전에 본 것. */
  private waiting = new Map<string, Item>();
  private keys = new Set<string>();

  /**
   * 서버 시각을 안다: 응답에 실린 서버 시각 − 화면을 연 뒤 지난 시간 = 화면을 연 때(처음 한 번만 정한다).
   * 응답이 오는 데 걸린 시간만큼 이르게 잡히므로 경계가 애매하면 알리는 쪽이다. 들고 있던 요청을 가른다.
   */
  clock(serverNow: number, elapsedSinceOpen: number, level: WebNotifyLevel): WebNotice[] {
    if (this.openedAt !== null || !Number.isFinite(serverNow)) return [];
    this.openedAt = serverNow - Math.max(0, Number.isFinite(elapsedSinceOpen) ? elapsedSinceOpen : 0);
    // 들고 있던 것은 오래된 것부터 띄운다.
    const held = [...this.waiting.values()].sort((a, b) => (Number(a.created_at) || 0) - (Number(b.created_at) || 0));
    this.waiting.clear();
    return this.take(held, level);
  }

  take(items: Item[], level: WebNotifyLevel): WebNotice[] {
    const out: WebNotice[] = [];
    for (const i of items) {
      const id = String(i.id);
      if (this.decided.has(id)) continue;
      if (this.openedAt === null) {
        this.waiting.set(id, i);
        continue;
      }
      this.decided.add(id);
      const created = Number(i.created_at);
      // 만든 때를 모르면 알리는 쪽으로.
      const fresh = !Number.isFinite(created) || i.created_at == null || created >= this.openedAt;
      if (fresh && inboxNotifiable(i, level)) out.push(inboxNotice(i));
    }
    return out;
  }

  /** 다른 종류(작업 완료 등)를 한 번만 띄우게 열쇠를 적는다. 처음 보는 열쇠면 true. */
  once(key: string): boolean {
    if (this.keys.has(key)) return false;
    this.keys.add(key);
    return true;
  }
}

/** 탭 제목에 붙일 수: 내가 정할 것(사용자 몫)만. 에이전트가 처리할 수 있는 것은 세지 않는다. */
export function titleCount(summary: Item | undefined): number {
  return Number(summary?.inbox_pending ?? 0);
}

/** 탭 제목: "(2) Iris". 0이면 수를 없앤다. 이미 붙은 수는 갈아 끼운다. */
export function tabTitle(current: string, n: number): string {
  const base = current.replace(/^\(\d+\)\s*/, '');
  return n > 0 ? `(${n}) ${base}` : base;
}

/** "모두"에서 더 알릴 것이 가리키는 대상: 대화(종류 · 위 대화를 화면이 읽어 거른다) 또는 작업. key는 한 번만 띄우는 열쇠. */
export interface AllLevelTarget {
  kind: 'session' | 'task';
  id: string;
  key: string;
}

/**
 * "모두"일 때 더 알릴 이벤트인지(이 컴퓨터 알림 src/core/osnotify.ts noticeFor의 "all" 대상과 같다):
 * 대화의 응답 완료 · 실패(사용자가 멈춘 것 · 지속 목표가 켜진 대화의 응답 완료는 빼고), 지속 목표 멈춤(사용자가 멈춘 것 · 실패로 멈춘 것은 빼고), 작업 완료.
 * 대화가 일반 대화(chat)이고 하위 대화가 아닌지는 대화를 읽어 allLevelNotice가 본다.
 */
export function allLevelTarget(ev: Item, level: WebNotifyLevel): AllLevelTarget | null {
  if (level !== 'all' || !ev) return null;
  const d = ev.data ?? {};
  if (ev.type === 'turn.done' || ev.type === 'turn.failed') {
    if (!d.session_id || d.stop === 'cancelled') return null;
    if (ev.type === 'turn.done' && d.goal === true) return null;
    return {kind: 'session', id: String(d.session_id), key: `turn:${d.turn_id ?? ev.id ?? ''}`};
  }
  if (ev.type === 'goal.stopped') {
    if (!d.session_id || d.code === 'cancelled' || d.code === 'failed') return null;
    return {kind: 'session', id: String(d.session_id), key: `goal:${ev.id ?? ''}`};
  }
  if (ev.type === 'task.status' && ev.task_id && d.to?.status === 'done' && d.from?.status !== 'done') {
    return {kind: 'task', id: String(ev.task_id), key: `done:${ev.task_id}:${ev.id ?? ''}`};
  }
  return null;
}

/** 대상을 읽은 값(대화 목록의 한 줄 · 작업)으로 알림 글을 만든다. 제목과 나온 곳(프로젝트)만 — 오류 글 · 목표가 멈춘 까닭은 싣지 않는다. */
export function allLevelNotice(ev: Item, target: AllLevelTarget, row: Item | undefined | null): WebNotice | null {
  if (!row) return null;
  if (target.kind === 'task') {
    return {key: target.key, title: `작업 완료 — ${clip(row.title, 100) || target.id}`, from: clip(row.project?.name ?? row.project_name, 40), href: `#/tasks/${target.id}`};
  }
  if (row.kind !== 'chat' || row.parent_id) return null;
  const head = ev.type === 'turn.failed' ? '대화 실패' : ev.type === 'turn.done' ? '응답 완료' : ev.data?.code === 'done' ? '목표 끝남' : '목표 멈춤';
  return {key: target.key, title: `${head} — ${clip(row.title, 100) || '대화'}`, from: clip(row.project_name, 40), href: `#/chat/${target.id}`};
}

// ── 알림을 눌러 고른 요청 ──
// 작업 화면의 "내 차례" 카드가 읽어 그 카드로 내려가 표시하고 지운다(components/MyTurn.tsx).

let focused: string | null = null;
const focusSubs = new Set<() => void>();

export function focusInbox(id: string): void {
  focused = id;
  focusSubs.forEach(f => f());
}

export function clearInboxFocus(): void {
  if (focused === null) return;
  focused = null;
  focusSubs.forEach(f => f());
}

export const focusedInbox = (): string | null => focused;

export function subscribeInboxFocus(f: () => void): () => void {
  focusSubs.add(f);
  return () => {
    focusSubs.delete(f);
  };
}

// 작업 화면의 대기 목록은 첫 쪽(새것부터 200건)만 읽는다. 알림을 누른 요청이 그 밖에 있으면 그 요청 하나만 따로 읽어 카드로 붙인다(components/MyTurn.tsx useTurn).

/** 그 요청 하나를 읽는 길(대기 중인 것만 — 이미 처리됐으면 빈 목록). */
export const focusLookupPath = (id: string): string => `/api/inbox?status=pending&id=${encodeURIComponent(id)}`;

/** 고른 요청이 읽어 둔 목록에 없어 따로 읽어야 하는지. */
export function needsFocusLookup(focus: string | null, loaded: Item[]): boolean {
  return focus !== null && !loaded.some(i => String(i.id) === focus);
}

/** 따로 읽어 온 요청을 목록에 붙인다. 이미 목록에 있는 것 · 대기가 아닌 것은 빼고, 붙일 것이 없으면 목록을 그대로 돌려준다. */
export function mergeFocused<T extends Item>(loaded: T[], extra: T[]): T[] {
  const add = extra.filter(e => e.status === 'pending' && !loaded.some(i => i.id === e.id));
  return add.length ? [...loaded, ...add] : loaded;
}

export type NotifyPermission = 'default' | 'granted' | 'denied';

/** 브라우저 알림을 지금 쓸 수 있는지와, 안 되면 까닭 한 줄. */
export function browserNotifyState(env: {secure: boolean; supported: boolean; permission: NotifyPermission}): {usable: boolean; permission: NotifyPermission; reason: string | null} {
  const {permission} = env;
  if (!env.secure) return {usable: false, permission, reason: '이 주소는 https가 아니어서 브라우저 알림을 쓸 수 없습니다(localhost나 https 주소로 열면 됩니다). 화면 안 알림과 탭 제목 수는 그대로 옵니다.'};
  if (!env.supported) return {usable: false, permission, reason: '이 브라우저는 알림을 지원하지 않습니다. 화면 안 알림과 탭 제목 수는 그대로 옵니다.'};
  if (permission === 'denied') return {usable: false, permission, reason: '이 브라우저에서 알림이 막혀 있습니다. 주소창의 사이트 설정에서 알림을 허용하면 됩니다.'};
  return {usable: permission === 'granted', permission, reason: null};
}

// ── 화면을 연 뒤의 사건을 빠짐없이 한 번씩 ──

/** 대기 목록 한 쪽의 크기(서버 /api/inbox의 limit 상한과 같다). */
export const INBOX_PAGE = 200;

/** 대기 목록 한 쪽을 읽는 길. before를 주면 그 요청보다 앞에 만든 것(다음 쪽). */
export const pendingPagePath = (before?: {created_at: number; id: string}): string =>
  `/api/inbox?status=pending&limit=${INBOX_PAGE}` + (before ? `&before=${encodeURIComponent(String(before.created_at))}&before_id=${encodeURIComponent(before.id)}` : '');

/** "모두"에서 대화를 찾는 길: 최근 대화 목록이 아니라 그 대화 번호로 고른다 — 오래 돌아 목록 밖으로 밀린 대화도 찾는다. */
export const sessionLookupPath = (id: string): string => `/api/sessions?id=${encodeURIComponent(id)}`;

/** WebNotifyFeed가 쓰는 읽기 · 띄우기 · 시계. 화면에서는 이미 있는 읽기 길(대기 목록 · 사건 기록 · 작업 · 대화)을 넘긴다. */
export interface FeedIO {
  level(): WebNotifyLevel;
  /** 이 브라우저의 단조 시계(ms) — 화면을 연 뒤 지난 시간을 잰다. */
  now(): number;
  announce(n: WebNotice): void;
  /** 대기 중인 확인 요청 한 쪽(새것부터 INBOX_PAGE건). before를 주면 그 요청보다 앞에 만든 것. */
  pending(before?: {created_at: number; id: string}): Promise<Item[]>;
  /** after 뒤의 사건을 오래된 것부터 한 쪽. 빈 쪽이면 끝("모두"일 때만 읽는다 — 새 요청 판정에는 쓰지 않는다). */
  eventsAfter(after: number): Promise<Item[]>;
  /** "모두"의 대상(대화 · 작업)을 읽는다. */
  lookup(target: AllLevelTarget): Promise<Item | null | undefined>;
}

/**
 * 웹 화면의 알림을 잇는다.
 * 확인 요청: 대기 목록을 처음 한 번 · 확인 요청 사건(inbox.*)이 올 때 · 실시간 연결이 설 때(처음 · 다시) · 실패한 읽기는 다음 사건에서 다시 읽고,
 * 새 요청인지는 NoticeTracker가 만든 때로만 가른다(어느 읽기에서 봤는지는 따지지 않는다).
 * 목록은 새것부터 한 쪽씩 읽는다. 다음 쪽은 한 쪽이 꽉 찼고 그 쪽의 가장 오래된 것도 화면을 연 뒤에 만든 것일 때만 읽는다(새 요청이 한 쪽보다 많을 때만).
 * 어느 쪽에서 실패하면 처음부터 다시 읽는다 — 이미 정한 요청은 건너뛰므로 남은 것만 한 번씩 알린다.
 * "모두"의 다른 알림: 화면을 연 때(그때의 마지막 사건 번호 — start)부터의 사건을 빠짐없이 한 번씩 — "모두"일 때만, 연결이 설 때마다 마지막으로 다룬 사건 뒤를 기록에서 따라 읽는다.
 * "내 차례만" · "끄기"에서는 사건 기록을 읽지 않는다. 그동안 끊겼다 다시 서면 끊긴 사이는 다음 상태 응답의 마지막 사건 번호(cursor)로 건너뛴다 — 나중에 "모두"로 바꿔도 몰아서 뜨지 않게.
 * 따라 읽는 동안 온 실시간 사건은 모아 두었다가 뒤에 다룬다. 사건 번호가 늘 때만 다루므로 겹쳐 와도 한 번이다.
 */
export class WebNotifyFeed {
  readonly tracker = new NoticeTracker();
  private openedClient: number;
  private seen: number | null = null;
  private synced = false;
  private busy = false;
  private again = false;
  private wantSync = false;
  private buffer: Item[] = [];
  private needList = true;
  private listing = false;
  /** 서버 시각을 알기 전에 읽은 첫 쪽이 꽉 차 있었다 — 안 뒤에 다시 읽는다. */
  private relistOnClock = false;
  /** 사건 기록을 읽지 않고 연결이 다시 섰다 — 끊긴 사이를 다음 cursor로 건너뛴다. */
  private gap = false;
  private opens = 0;
  private jobs = new Set<Promise<unknown>>();

  private io: FeedIO;

  constructor(io: FeedIO) {
    this.io = io;
    this.openedClient = io.now();
  }

  /** 서버 시각(/api/state의 server_time)을 받았다. 처음 받은 것으로 화면을 연 때를 정하고, 들고 있던 요청을 가른다. */
  serverTime(serverNow: number): void {
    if (this.tracker.openedAt !== null) return;
    this.tracker.clock(serverNow, this.io.now() - this.openedClient, this.io.level()).forEach(n => this.io.announce(n));
    if (this.relistOnClock) {
      this.relistOnClock = false;
      void this.refresh();
    }
  }

  /** 대기 목록을 (다시) 읽는다. */
  refresh(): Promise<void> {
    this.needList = true;
    return this.track(this.flushList());
  }

  /** 화면을 연 때의 마지막 사건 번호("모두"의 사건 따라 읽기의 시작). 처음 한 번만 받는다. */
  start(cursor: number): void {
    if (this.seen !== null || !Number.isFinite(cursor)) return;
    this.seen = cursor;
    if (this.wantSync) void this.track(this.sync());
  }

  /** 상태 응답의 마지막 사건 번호가 바뀌었다: 처음이면 start, 사건 기록을 읽지 않고 다시 연결된 뒤면 끊긴 사이를 건너뛴다. */
  cursor(id: number): void {
    if (!Number.isFinite(id)) return;
    if (this.seen === null) return this.start(id);
    if (!this.gap) return;
    this.gap = false;
    if (id > this.seen) this.seen = id;
  }

  /** 실시간 연결이 섰다(처음 · 다시): 끊긴 동안 생긴 요청을 보게 목록을 다시 읽고, "모두"면 사건을 따라 읽는다. 끝나면 풀리는 약속을 돌려준다. */
  opened(): Promise<unknown> {
    this.wantSync = true;
    if (this.opens++ > 0 && this.io.level() !== 'all') this.gap = true;
    return Promise.all([this.refresh(), this.track(this.sync())]);
  }

  /** 실시간 사건 하나. */
  onEvent(ev: Item): void {
    if (String(ev?.type ?? '').startsWith('inbox.')) this.needList = true;
    if (this.seen === null || this.busy || !this.synced) {
      this.buffer.push(ev);
      // 모아 둔 것은 따라 읽기와 겹친다 — 넘치면 오래된 것을 버려도 기록에서 다시 읽는다.
      if (this.buffer.length > 500) this.buffer.shift();
      // 첫 따라 읽기가 실패했으면 사건이 올 때 다시 해 본다("모두"일 때만 기록을 읽는다).
      if (this.seen !== null && !this.busy && this.wantSync) void this.track(this.sync());
    } else {
      this.handle(ev);
    }
    // 확인 요청 사건이 왔거나 앞선 읽기가 실패했으면 목록을 다시 읽는다.
    void this.track(this.flushList());
  }

  /** 하던 읽기 · 띄우기가 다 끝날 때까지(시험용). */
  async settled(): Promise<void> {
    while (this.jobs.size) await Promise.all([...this.jobs]);
  }

  private track<T>(p: Promise<T>): Promise<T> {
    this.jobs.add(p);
    void p.finally(() => this.jobs.delete(p)).catch(() => {});
    return p;
  }

  private async sync(): Promise<void> {
    if (this.seen === null) return;
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = true;
    try {
      // "모두"가 아니면 기록을 읽지 않는다 — 알릴 사건이 없다. 모아 둔 실시간 사건만 다룬다(번호를 앞으로).
      // 끊긴 사이를 건너뛰기 전(gap)에도 읽지 않는다 — 다음 연결에서 건너뛴 번호부터 읽는다.
      while (this.io.level() === 'all' && !this.gap) {
        const page = (await this.io.eventsAfter(this.seen!)).filter(e => Number(e.id) > this.seen!);
        if (!page.length) break;
        page.forEach(e => this.handle(e));
      }
      this.synced = true;
      const buf = this.buffer;
      this.buffer = [];
      buf.forEach(e => this.handle(e));
    } catch {
      /* 읽지 못하면 다음 연결 · 사건에서 다시 한다 */
    } finally {
      this.busy = false;
    }
    if (this.again) {
      this.again = false;
      return this.sync();
    }
    return this.flushList();
  }

  /** 사건 하나: 화면을 연 뒤의 것(번호가 다룬 것보다 큰 것)만, 한 번. */
  private handle(ev: Item): void {
    const id = Number(ev.id);
    if (!(id > this.seen!)) return;
    this.seen = id;
    if (String(ev.type ?? '').startsWith('inbox.')) this.needList = true;
    const target = allLevelTarget(ev, this.io.level());
    if (!target || !this.tracker.once(target.key)) return;
    void this.track(
      this.io.lookup(target).then(
        row => {
          const n = allLevelNotice(ev, target, row);
          if (n) this.io.announce(n);
        },
        () => {},
      ),
    );
  }

  /** 대기 목록을 읽어야 하면 읽는다. 읽는 중이면 끝난 뒤 한 번 더(몰려 와도 많아야 두 번). 실패하면 다음 사건 · 연결에서 다시. */
  private async flushList(): Promise<void> {
    if (!this.needList || this.listing) return;
    this.listing = true;
    try {
      while (this.needList) {
        this.needList = false;
        let before: {created_at: number; id: string} | undefined;
        for (;;) {
          const items = await this.io.pending(before);
          // 목록은 새것부터 온다 — 띄우는 것은 오래된 것부터(가장 새 요청이 마지막에 뜨게).
          this.tracker.take(items, this.io.level()).reverse().forEach(n => this.io.announce(n));
          if (items.length < INBOX_PAGE) break;
          const last = items[items.length - 1]!;
          const created = Number(last.created_at);
          const openedAt = this.tracker.openedAt;
          // 화면을 연 때를 아직 모르면 더 읽지 않고, 안 뒤에 다시 읽는다(전부터 있던 요청이 많을 때 여러 쪽을 헛읽지 않게).
          if (openedAt === null) {
            this.relistOnClock = true;
            break;
          }
          // 이 쪽의 가장 오래된 것이 화면을 열기 전 것이면 뒤의 쪽도 다 전 것이다.
          if (!Number.isFinite(created) || created < openedAt) break;
          before = {created_at: created, id: String(last.id)};
        }
      }
    } catch {
      this.needList = true;
    } finally {
      this.listing = false;
    }
  }
}
