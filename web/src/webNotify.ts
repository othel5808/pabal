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
  {value: 'inbox', label: '내 차례만', description: '내가 정할 확인 요청(승인 · 질문)과 알림이 새로 생겼을 때. 에이전트가 처리할 수 있는 것은 알리지 않습니다'},
  {value: 'all', label: '끝난 일도', description: '위에 더해 작업이 완료됐을 때도 알립니다'},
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

/** 확인 요청 하나를 알릴지: 답을 기다리는 사용자 몫 · 알림만(이 컴퓨터 알림의 규칙과 같다 — 에이전트 몫은 바로 알리지 않는다). */
export function inboxNotifiable(item: Item, level: WebNotifyLevel): boolean {
  if (level === 'off' || item.status !== 'pending') return false;
  return item.owner === 'user' || item.owner === 'notice';
}

export interface WebNotice {
  /** 같은 것을 한 번만 띄우는 열쇠. */
  key: string;
  title: string;
  /** 나온 곳: 프로젝트 · 작업 또는 대화 제목. 없으면 빈 글. */
  from: string;
  /** 누르면 갈 곳. */
  href: string;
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

/** 확인 요청의 알림 글: 제목과 나온 곳만. 누르면 작업 화면 맨 위 "내 차례"로 간다. */
export function inboxNotice(item: Item): WebNotice {
  return {key: `inbox:${item.id}`, title: clip(item.title, 120) || '확인 요청', from: originFrom(item.origin), href: '#/tasks'};
}

/**
 * 새로 생긴 요청만 골라 한 번씩 알린다.
 * 처음 읽은 목록(화면을 열기 전부터 있던 것)은 본 것으로만 두고 띄우지 않는다. 알리지 않는 것(에이전트 몫 · 꺼진 동안 온 것)도 본 것으로 둔다 — 나중에 몰아서 뜨지 않게.
 */
export class NoticeTracker {
  private seen = new Set<string>();
  primed = false;

  take(items: Item[], level: WebNotifyLevel): WebNotice[] {
    const out: WebNotice[] = [];
    for (const i of items) {
      const key = `inbox:${i.id}`;
      if (this.seen.has(key)) continue;
      this.seen.add(key);
      if (this.primed && inboxNotifiable(i, level)) out.push(inboxNotice(i));
    }
    this.primed = true;
    return out;
  }

  /** 다른 종류(작업 완료 등)를 한 번만 띄우게 열쇠를 적는다. 처음 보는 열쇠면 true. */
  once(key: string): boolean {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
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

/** "모두"일 때 알릴 작업 완료: 그 작업 id(제목은 화면이 읽는다). 아니면 null. */
export function completionTaskId(ev: Item, level: WebNotifyLevel): string | null {
  if (level !== 'all' || ev?.type !== 'task.status' || !ev.task_id) return null;
  return ev.data?.to?.status === 'done' && ev.data?.from?.status !== 'done' ? String(ev.task_id) : null;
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
