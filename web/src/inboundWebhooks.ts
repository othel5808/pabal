// 들어오는 웹훅(서버 src/core/inbound-webhooks.ts)을 설정의 보기 화면(pages/Webhooks.tsx)에 보일 글과 목록 줄. React 없이 — 시험(test/inbound-webhooks-web.test.ts)이 직접 부른다.
// 화면은 보기만 한다. 받는 곳을 만들고 바꾸는 것은 터미널의 iris webhook(src/cli/webhook.ts)에서만이고, 서버에 그 쓰기 API가 없다.
// 프로젝트의 --webhook <URL>(Iris가 밖으로 알리는 쪽)과 다르다.

type Row = Record<string, any>;

const SCHEME_LABEL: Record<string, string> = {generic: '범용(HMAC-SHA256 + 시각)', github: 'GitHub', gitlab: 'GitLab'};

export const schemeText = (s: string): string => SCHEME_LABEL[s] ?? s;
export const receivePath = (name: string): string => `/hooks/in/${name}`;
export const eventsText = (w: Row): string => (Array.isArray(w.events) && w.events.length ? w.events.join(', ') : '모두');

export interface WebhookLine {
  id: string;
  name: string;
  path: string;
  project: string;
  scheme: string;
  enabled: boolean;
  events: string;
  lastReceivedAt: number | null;
  received: number;
  rejected: number;
  /** 이 컴퓨터의 보관소에 비밀값이 없다(되살린 뒤 등) — 모든 요청을 거절한다. rotate로 새로 만든다. */
  secretMissing: boolean;
  title: string;
}

/** GET /api/webhooks의 행을 화면 목록 줄로. */
export function webhookLines(rows: Row[] | null | undefined): WebhookLine[] {
  return (rows ?? []).map(w => ({
    id: String(w.id),
    name: String(w.name),
    path: receivePath(String(w.name)),
    project: String(w.project_name ?? ''),
    scheme: schemeText(String(w.scheme)),
    enabled: Boolean(w.enabled),
    events: eventsText(w),
    lastReceivedAt: w.last_received_at ?? null,
    received: Number(w.received_count ?? 0),
    rejected: Number(w.rejected_count ?? 0),
    secretMissing: !w.has_secret,
    title: String(w.title_tpl ?? ''),
  }));
}

/** 좁은 화면에서 빠지는 열(프로젝트 · 방식 · 이벤트 · 마지막으로 받은 때 · 받은 수 · 거절한 수)을 한 줄로. 시각 꼴은 화면이 넘긴다. */
export function narrowSummary(w: WebhookLine, fmtTime: (ms: number) => string): string {
  const last = w.lastReceivedAt ? fmtTime(w.lastReceivedAt) : '아직 없음';
  return `${w.project} · ${w.scheme} · 이벤트 ${w.events} · 마지막으로 받은 때 ${last} · 받음 ${w.received} · 거절 ${w.rejected}`;
}

/** 화면에 보일 터미널 명령. 글은 iris webhook의 안내와 같은 말을 쓴다. */
export const WEBHOOK_COMMANDS: {cmd: string; what: string}[] = [
  {cmd: 'iris webhook add <이름> --project <프로젝트> --scheme generic|github|gitlab --title "<제목 틀>"', what: '만들기 — 비밀값은 이때 한 번만 보입니다. --event로 받을 이벤트 종류를, --body로 본문 틀을 줍니다.'},
  {cmd: 'iris webhook on <이름>', what: '켜기'},
  {cmd: 'iris webhook off <이름>', what: '끄기 — 오는 요청을 모두 거절합니다.'},
  {cmd: 'iris webhook rotate <이름>', what: '비밀값 새로 만들기 — 잃었거나 되살린 뒤 "비밀값 없음"일 때. 예전 값은 바로 쓸 수 없게 됩니다.'},
  {cmd: 'iris webhook rm <이름>', what: '지우기(보관소의 비밀값도 함께)'},
  {cmd: 'iris webhook test <이름>', what: '시험 보내기 — 만들어진 작업도 진짜 작업입니다.'},
];

export const WEBHOOK_NOTE =
  '받는 곳은 터미널의 iris webhook에서만 만들고 바꿉니다 — 같은 컴퓨터의 에이전트가 웹 API로 밖에서 일을 시키는 문을 열지 못하게 하려는 것입니다. ' +
  '받는 주소는 이 서버의 /hooks/in/<이름>(POST)이고, 서명이 맞을 때만 그 프로젝트에 큐 작업 하나를 만듭니다. ' +
  '인터넷에서 닿게 하는 방법(터널 등)은 직접 고릅니다.';

export const WEBHOOK_EMPTY_TITLE = '들어오는 웹훅이 없습니다';
