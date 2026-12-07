// 들어오는 웹훅(서버 src/core/inbound-webhooks.ts)을 설정 화면(pages/Webhooks.tsx)에 보일 글 · 목록 줄 · 입력 검사 · 요청 몸. React 없이 — 시험(test/inbound-webhooks-web*.test.ts)이 직접 부른다.
// 받는 곳은 이 화면(서버의 /api/webhooks 쓰기 — Origin 있는 요청만)과 터미널의 iris webhook(src/cli/webhook.ts)에서 만들고 바꾼다. 에이전트에게는 그 길이 없다.
// 비밀값은 만들기 · rotate 응답에서 한 번 받아 보이고, 닫으면 화면 상태에서도 지운다 — 여기의 함수는 비밀값을 저장하지 않는다(브라우저 저장소 · 주소에 넣지 않는다).
// 프로젝트의 --webhook <URL>(Iris가 밖으로 알리는 쪽)과 다르다.

type Row = Record<string, any>;

export const WEBHOOK_SCHEMES = ['generic', 'github', 'gitlab'] as const;
export type WebhookScheme = (typeof WEBHOOK_SCHEMES)[number];

const SCHEME_LABEL: Record<string, string> = {generic: '범용(HMAC-SHA256 + 시각)', github: 'GitHub', gitlab: 'GitLab'};

export const schemeText = (s: string): string => SCHEME_LABEL[s] ?? s;
export const receivePath = (name: string): string => `/hooks/in/${name}`;
export const eventsText = (w: Row): string => (Array.isArray(w.events) && w.events.length ? w.events.join(', ') : '모두');

const VIA_LABEL: Record<string, string> = {web: '웹', cli: '터미널'};
/** 바꾼 길(web | cli)을 사람 말로. 모르면 그대로. */
export const viaText = (via: string | null | undefined): string => (via ? (VIA_LABEL[via] ?? via) : '');

export interface WebhookLine {
  id: string;
  name: string;
  path: string;
  project: string;
  projectId: string;
  scheme: string;
  schemeKey: string;
  enabled: boolean;
  events: string;
  eventList: string[];
  lastReceivedAt: number | null;
  received: number;
  rejected: number;
  /** 이 컴퓨터의 보관소에 비밀값이 없다(되살린 뒤 등) — 모든 요청을 거절한다. rotate로 새로 만든다. */
  secretMissing: boolean;
  title: string;
  body: string;
  /** 마지막으로 바꾼 때(만들기 · 고치기 · 켜고 끄기 · rotate). 이 칸이 생기기 전에 만든 받는 곳은 null. */
  changedAt: number | null;
  /** 바꾼 길: '웹' | '터미널' | ''(모름). */
  changedVia: string;
}

/** GET /api/webhooks의 행을 화면 목록 줄로. */
export function webhookLines(rows: Row[] | null | undefined): WebhookLine[] {
  return (rows ?? []).map(w => ({
    id: String(w.id),
    name: String(w.name),
    path: receivePath(String(w.name)),
    project: String(w.project_name ?? ''),
    projectId: String(w.project_id ?? ''),
    scheme: schemeText(String(w.scheme)),
    schemeKey: String(w.scheme),
    enabled: Boolean(w.enabled),
    events: eventsText(w),
    eventList: Array.isArray(w.events) ? w.events.map(String) : [],
    lastReceivedAt: w.last_received_at ?? null,
    received: Number(w.received_count ?? 0),
    rejected: Number(w.rejected_count ?? 0),
    secretMissing: !w.has_secret,
    title: String(w.title_tpl ?? ''),
    body: String(w.body_tpl ?? ''),
    changedAt: w.updated_at ?? null,
    changedVia: viaText(w.updated_via),
  }));
}

/** 마지막으로 바꾼 때 · 길 한 줄. 시각 꼴은 화면이 넘긴다. */
export function changedText(w: Pick<WebhookLine, 'changedAt' | 'changedVia'>, fmtTime: (ms: number) => string): string {
  if (!w.changedAt) return '기록 없음';
  return w.changedVia ? `${fmtTime(w.changedAt)} · ${w.changedVia}에서` : fmtTime(w.changedAt);
}

/** 좁은 화면에서 빠지는 열(프로젝트 · 방식 · 이벤트 · 마지막으로 받은 때 · 받은 수 · 거절한 수 · 마지막으로 바꾼 때)을 한 줄로. 시각 꼴은 화면이 넘긴다. */
export function narrowSummary(w: WebhookLine, fmtTime: (ms: number) => string): string {
  const last = w.lastReceivedAt ? fmtTime(w.lastReceivedAt) : '아직 없음';
  return `${w.project} · ${w.scheme} · 이벤트 ${w.events} · 마지막으로 받은 때 ${last} · 받음 ${w.received} · 거절 ${w.rejected} · 마지막으로 바꾼 때 ${changedText(w, fmtTime)}`;
}

// ───────────────────────── 입력 양식 ─────────────────────────

export interface WebhookForm {
  name: string;
  project: string | null;
  scheme: string | null;
  title: string;
  body: string;
  /** 쉼표나 줄바꿈으로 나눈 이벤트 종류. 비우면 모두. */
  events: string;
}

export const emptyWebhookForm = (): WebhookForm => ({name: '', project: null, scheme: 'github', title: '', body: '', events: ''});

/** 고치기 양식의 처음 값(지금 받는 곳의 값). */
export function formFromLine(w: WebhookLine): WebhookForm {
  return {name: w.name, project: w.projectId || null, scheme: w.schemeKey, title: w.title, body: w.body, events: w.eventList.join(', ')};
}

/** 쉼표 · 줄바꿈으로 나누고 앞뒤 공백을 뗀다. 같은 것은 한 번만. 비면 null(모두). */
export function parseEvents(text: string): string[] | null {
  const out: string[] = [];
  for (const s of text.split(/[,\n]/).map(x => x.trim()).filter(Boolean)) if (!out.includes(s)) out.push(s);
  return out.length ? out : null;
}

/**
 * 보내기 전에 화면이 바로 알려 줄 수 있는 것만 본다(서버 · 코어가 같은 것을 다시 본다 — 여기를 지나도 서버가 거절하면 그 글을 보인다).
 * 문제가 없으면 null.
 */
export function webhookFormError(f: WebhookForm, mode: 'create' | 'edit'): string | null {
  if (mode === 'create') {
    if (!/^[a-z0-9-]{1,40}$/.test(f.name)) return '이름은 영문 소문자 · 숫자 · "-"로 1~40자여야 합니다(받는 주소에 들어갑니다).';
    if (!f.scheme || !(WEBHOOK_SCHEMES as readonly string[]).includes(f.scheme)) return '서명 방식을 고르세요.';
  }
  if (!f.project) return '프로젝트를 고르세요.';
  if (!f.title.trim()) return '작업 제목 틀을 적으세요.';
  if (/[\r\n\u2028\u2029]/.test(f.title)) return '작업 제목 틀은 한 줄로 적습니다. 나머지는 본문 틀에.';
  return null;
}

/** POST /api/webhooks의 몸. */
export function createWebhookBody(f: WebhookForm): Row {
  return {name: f.name.trim(), project: f.project ?? '', scheme: f.scheme ?? '', title_tpl: f.title, body_tpl: f.body, events: parseEvents(f.events)};
}

/** PATCH /api/webhooks/<이름>의 몸 — 바뀐 칸만. 서명 방식 · 이름은 싣지 않는다(바꾸지 않는다). 바뀐 것이 없으면 빈 몸. */
export function patchWebhookBody(f: WebhookForm, before: WebhookLine): Row {
  const out: Row = {};
  if (f.project && f.project !== before.projectId) out.project = f.project;
  if (f.title !== before.title) out.title_tpl = f.title;
  if (f.body !== before.body) out.body_tpl = f.body;
  const ev = parseEvents(f.events);
  if ((ev ?? []).join('\n') !== before.eventList.join('\n')) out.events = ev;
  return out;
}

// ───────────────────────── 비밀값 한 번 보이기 · 확인 · 시험 결과 ─────────────────────────

/** 만들기 · rotate 응답에서 한 번 보일 것. 화면은 이 값을 닫을 때 지운다. */
export interface SecretReveal {
  name: string;
  path: string;
  scheme: string;
  secret: string;
  rotated: boolean;
}

export function secretReveal(res: Row, rotated: boolean): SecretReveal {
  const w = res.webhook ?? {};
  return {name: String(w.name ?? ''), path: String(res.path ?? receivePath(String(w.name ?? ''))), scheme: String(w.scheme ?? ''), secret: String(res.secret ?? ''), rotated};
}

export const SECRET_ONCE_NOTE = '이 값은 다시 볼 수 없습니다 — 지금 밖의 서비스에 넣어 두세요. 이 창을 닫으면 화면에서도 지웁니다. 잃으면 “비밀값 다시 만들기”로 새로 만듭니다(그때 예전 값은 바로 쓸 수 없게 됩니다).';

/** 서명 방식마다 밖의 서비스에 넣는 곳. 글은 iris webhook의 안내와 같은 말을 쓴다. */
export function secretPlaceNote(scheme: string): string[] {
  if (scheme === 'github') return ['GitHub 저장소 설정의 Webhooks에서 Secret에 이 값을 넣고, Content type은 application/json으로 둡니다.'];
  if (scheme === 'gitlab') return ['GitLab 프로젝트 설정의 Webhooks에서 Secret token에 이 값을 넣습니다(X-Gitlab-Token으로 옵니다).'];
  return [
    '보내는 쪽은 요청마다 아래 머리글을 붙입니다:',
    'X-Iris-Timestamp: <유닉스 초>   (±300초를 넘으면 거절)',
    'X-Iris-Signature: sha256=<HMAC-SHA256(비밀값, "<timestamp>.<본문 바이트>")의 16진수>',
    'X-Iris-Event: <이벤트 종류>   X-Iris-Delivery: <배달 번호>   (같은 번호는 한 번만 처리)',
  ];
}

export function rotateConfirmText(name: string): string {
  return `${name}의 비밀값을 새로 만듭니다. 예전 값으로 서명한 요청은 바로 거절되므로, 밖의 서비스(GitHub · GitLab 등)의 설정에 새 값을 넣어야 다시 받습니다. 새 값은 한 번만 보입니다.`;
}

export function removeConfirmText(name: string): string {
  return `${name}을(를) 지웁니다. 이 컴퓨터의 보관소에 있던 비밀값도 함께 지우며, 그 뒤 이 주소로 오는 요청은 모두 거절됩니다. 되돌릴 수 없습니다.`;
}

/** POST /api/webhooks/<이름>/test 결과 한 줄. */
export function testResultText(r: Row): {ok: boolean; text: string} {
  if (r.task_id) return {ok: true, text: `작업을 만들었습니다: ${r.task_id} (이벤트 ${r.event}). 시험으로 만든 작업도 진짜 작업입니다 — 엔진이 돌면 실행됩니다. 필요 없으면 작업 화면에서 취소하세요.`};
  const why = r.why === 'disabled' ? ' — 꺼져 있습니다. 켜고 다시 보내세요.' : r.why === 'no_secret' ? ' — 이 컴퓨터의 보관소에 비밀값이 없습니다. 비밀값을 다시 만드세요.' : '';
  return {ok: false, text: `거절(${r.status} ${r.code}): ${r.message ?? ''}${why}`};
}

// ───────────────────────── 안내 ─────────────────────────

/** 터미널에서 같은 일을 할 때 쓸 명령. 글은 iris webhook의 안내와 같은 말을 쓴다. */
export const WEBHOOK_COMMANDS: {cmd: string; what: string}[] = [
  {cmd: 'iris webhook add <이름> --project <프로젝트> --scheme generic|github|gitlab --title "<제목 틀>"', what: '만들기 — 비밀값은 이때 한 번만 보입니다. --event로 받을 이벤트 종류를, --body로 본문 틀을 줍니다.'},
  {cmd: 'iris webhook on <이름>', what: '켜기'},
  {cmd: 'iris webhook off <이름>', what: '끄기 — 오는 요청을 모두 거절합니다.'},
  {cmd: 'iris webhook rotate <이름>', what: '비밀값 새로 만들기 — 잃었거나 되살린 뒤 "비밀값 없음"일 때. 예전 값은 바로 쓸 수 없게 됩니다.'},
  {cmd: 'iris webhook rm <이름>', what: '지우기(보관소의 비밀값도 함께)'},
  {cmd: 'iris webhook test <이름>', what: '시험 보내기 — 만들어진 작업도 진짜 작업입니다.'},
];

export const WEBHOOK_NOTE =
  '받는 곳은 이 화면과 터미널의 iris webhook에서 만들고 바꿉니다. 에이전트(대화 · 큐 작업자 · --as agent)에게는 그 길이 없습니다. ' +
  '받는 주소는 이 서버의 /hooks/in/<이름>(POST)이고, 서명이 맞을 때만 그 프로젝트에 큐 작업 하나를 만듭니다. ' +
  '인터넷에서 닿게 하는 방법(터널 등)은 직접 고릅니다.';

/** 알려진 한계 한 줄(README와 같은 말). 그래서 목록에 마지막으로 바꾼 때 · 길을 보인다. */
export const WEBHOOK_LIMIT_NOTE =
  '알려진 한계: 같은 컴퓨터에서 내 권한으로 도는 프로그램이 접근 토큰을 읽고 이 화면인 척 요청하면 막지 못합니다. 그래서 바꾼 때 · 길(웹 / 터미널)을 목록과 활동 기록에 남깁니다 — 만든 적 없는 받는 곳이 보이면 지우세요.';

export const WEBHOOK_EMPTY_TITLE = '들어오는 웹훅이 없습니다';
