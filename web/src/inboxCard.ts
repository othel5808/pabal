// 확인 요청 한 항목을 화면 자료로 만드는 순수 로직(내 차례 항목 간결하게 2/3 — 작업 t_wn5aa738).
// 위에서 아래로: 물음 한 줄 · 한 줄 사정 · 무슨 문제 · 확인할 것 · 기준 · 선택지 단추(추천) · 다르게 답하기 · 되돌리기 어려운 것 · 자세히.
// 같은 글은 한 번만 보이게 여기서 겹침을 뺀다. 그리는 것은 components/MyTurn.tsx(시험: test/inbox-card-web.test.ts).

type Item = Record<string, any>;

const clean = (s: unknown): string | null => {
  const t = typeof s === 'string' ? s.trim() : '';
  return t || null;
};

/** 여러 줄 물음: 첫 줄이 제목, 나머지는 그 아래 글. */
export function splitQuestion(q: string): {heading: string; rest: string | null} {
  const lines = String(q ?? '').trim().split('\n');
  return {heading: (lines[0] ?? '').trim(), rest: clean(lines.slice(1).join('\n'))};
}

/** 제목에서 "결정 필요 —" 같은 머리말과 끝의 작업 제목 되풀이를 뺀다. 다 빠지면 원래 제목. */
export function stripTitle(title: string, taskTitle: string | null | undefined): string {
  let t = String(title ?? '').trim();
  const tt = clean(taskTitle);
  if (tt && t.endsWith(` — ${tt}`)) t = t.slice(0, -(tt.length + 3)).trim();
  t = t.replace(/^결정 필요\s*—\s*/, '').trim();
  return t && t !== '결정 필요' ? t : String(title ?? '').trim();
}

/** 엔진이 쓰는 정해진 꼴의 본문(src/engine/ask-body.ts askBody): 용건 줄 · 앞서 한 일 · 문제 · 고르면 · 확인하지 못한 것 · 자세한 글. 꼴이 아니면 null. */
export function parseAskBody(body: string, labels: string[]): {ask: string; before: string | null; problem: string | null; unknown: string | null; detail: string | null} | null {
  const text = String(body ?? '').trim();
  if (!text || !labels.length) return null;
  const parts = text.split(/\n\n/);
  const suffix = ` — ${labels.join(' · ')}`;
  const head = parts[0] ?? '';
  if (head.includes('\n') || !head.endsWith(suffix)) return null;
  const ask = head.slice(0, -suffix.length).trim();
  const lines = (parts[1] ?? '').split('\n');
  if (!lines.some(l => l.startsWith('고르면:'))) return null;
  const field = (name: string) => clean(lines.find(l => l.startsWith(`${name}: `))?.slice(name.length + 2));
  return {ask, before: field('앞서 한 일'), problem: field('문제'), unknown: field('확인하지 못한 것'), detail: clean(parts.slice(2).join('\n\n'))};
}

/** 남은 결함처럼 길 수 있는 자세한 글은 처음 세 줄만 늘 보이고 나머지는 펴서 본다. */
const SHORT_LINES = 3;

export interface CardView {
  /** 물음 한 줄(제목). */
  heading: string;
  /** 물음의 나머지 줄. */
  questionRest: string | null;
  problem: string | null;
  check: string | null;
  criteria: string | null;
  /** 확인하지 못한 것(엔진 본문). */
  unknown: string | null;
  /** 앞서 한 일 — 펴서 본다. */
  before: string | null;
  /** 자세한 글의 처음 몇 줄(늘 보임)과 더 있는 줄 수, 전체(펴서). */
  detailShort: string[];
  detailMore: number;
  detail: string | null;
  /** 정해진 꼴이 아닌 본문 — 그대로 보인다. */
  extraBody: string | null;
  /** 제목(물음)과 다른 원래 제목 — 펴서 본다. */
  titleNote: string | null;
  recommendWhy: string | null;
  /** "다르게 답하기"가 펴진 채로 나오는가(선택지 없는 예전 결정 요청). */
  otherOpen: boolean;
}

/** 항목 → 보일 글. 같은 글이 두 번 나오지 않게 겹치는 것은 비운다. */
export function inboxCardView(item: Item): CardView {
  const taskTitle = item.origin?.task?.title ?? item.task_title ?? null;
  const d: Item | null = item.decision ?? null;
  const options: Item[] = item.options ?? [];
  const v: CardView = {heading: '', questionRest: null, problem: null, check: null, criteria: null, unknown: null, before: null, detailShort: [], detailMore: 0, detail: null, extraBody: null, titleNote: null, recommendWhy: null, otherOpen: false};
  if (d) {
    const q = splitQuestion(d.question ?? '');
    v.heading = q.heading || stripTitle(item.title, taskTitle);
    v.questionRest = q.rest;
    v.problem = clean(d.why);
    v.check = clean(d.check);
    v.criteria = clean(d.criteria);
    v.recommendWhy = (d.picks ?? []).some((p: Item) => p.recommended) ? clean(d.recommend_why) : null;
    v.otherOpen = !(d.picks ?? []).length;
  } else {
    const title = stripTitle(item.title, taskTitle);
    const parsed = parseAskBody(item.body ?? '', options.map(o => o.label));
    if (parsed) {
      v.heading = parsed.ask || title;
      v.problem = parsed.problem;
      v.before = parsed.before;
      v.unknown = parsed.unknown;
      v.detail = parsed.detail;
      if (parsed.detail) {
        const lines = parsed.detail.split('\n').filter(l => l.trim());
        v.detailShort = lines.slice(0, SHORT_LINES);
        v.detailMore = Math.max(0, lines.length - SHORT_LINES);
      }
      v.titleNote = title !== v.heading ? clean(item.title) : null;
    } else {
      v.heading = title;
      const body = clean(item.body);
      v.extraBody = body && body !== title && body !== clean(item.title) ? body : null;
    }
  }
  // 같은 글 겹침: 문제 · 확인할 것 · 기준이 물음이나 서로와 같으면 한 번만.
  const seen = new Set([v.heading, v.questionRest].filter(Boolean));
  for (const k of ['problem', 'check', 'criteria', 'unknown', 'before', 'titleNote'] as const) {
    const s = v[k];
    if (s && seen.has(s)) v[k] = null;
    else if (s) seen.add(s);
  }
  return v;
}

/** 추천을 붙인 쪽: agent(에이전트) · user(사용자) · unknown(붙인 쪽을 모름 — 예전 결정 요청) · advice(감독 의견). */
export type RecommendBy = 'agent' | 'user' | 'unknown' | 'advice';
const RECOMMEND_BY_KO: Record<RecommendBy, string> = {agent: '에이전트', user: '사용자', unknown: '불명', advice: '감독'};

/** 단추 하나: 처리 선택지(choice)에 결정 요청이면 선택지 번호(pick). recommended: 누가 권했나(여럿이면 첫째 — 모두는 by). */
export interface Choice {
  key: string;
  choice: string;
  pick: number | null;
  label: string;
  effect: string;
  recommended: RecommendBy | null;
  why: string | null;
  /** 이 단추를 권한 쪽 모두(에이전트가 앞) · 쪽마다 까닭. */
  by: RecommendBy[];
  reasons: {by: RecommendBy; why: string | null}[];
  /** 원래 선택지(메모가 쓰이는 곳 · 이어서 하는 쪽 · 메모 필수). */
  option: Item;
}

/** 되돌리기 어려운 선택지(예정 취소 · 작업 취소) — 덜 눈에 띄게 두고 누르면 한 번 더 묻는다. */
export const isHardToUndo = (o: Item): boolean => o.id === 'cancel';

/**
 * 단추 묶음: main(늘 보이는 선택지 단추), other("다르게 답하기" 안 — 결정 요청의 메모로 답하기), hard(되돌리기 어려운 것),
 * memo(메모 칸을 둘지: 메모가 쓰이는 선택지가 main에 있을 때. other 안에는 늘 둔다).
 */
/** 화면 자료의 추천 목록(서버 viewInbox의 recommends). 없으면(예전 서버 · 시험 자료) 감독 의견과 결정 요청의 추천에서 만든다 — 결정 요청의 추천은 붙인 쪽을 알 수 없어 불명. */
export function itemRecommends(item: Item): {by: RecommendBy; choice: string; pick: number | null; why: string | null}[] {
  if (Array.isArray(item.recommends)) return item.recommends.map((r: Item) => ({by: r.by, choice: String(r.choice), pick: r.pick ?? null, why: clean(r.why)}));
  const out: {by: RecommendBy; choice: string; pick: number | null; why: string | null}[] = [];
  const rec = (item.decision?.picks ?? []).find((p: Item) => p.recommended);
  if (rec) out.push({by: 'unknown', choice: 'answer', pick: Number(rec.n), why: clean(item.decision.recommend_why)});
  if (item.advice?.status === 'ok' && item.advice.recommend) out.push({by: 'advice', choice: String(item.advice.recommend), pick: null, why: clean(item.advice.why)});
  return out;
}

/** 단추의 추천 표시: "추천 · 에이전트", 둘이면 "추천 · 에이전트 · 감독". */
export const recommendBadge = (c: Pick<Choice, 'by'>): string => ['추천', ...c.by.map(b => RECOMMEND_BY_KO[b] ?? b)].join(' · ');

export function inboxChoices(item: Item): {main: Choice[]; other: Choice[]; hard: Choice[]; memo: boolean} {
  const options: Item[] = item.options ?? [];
  const recs = itemRecommends(item);
  const recOf = (choice: string, pick: number | null) => {
    const rs = recs.filter(r => r.choice === choice && r.pick === pick);
    return {recommended: rs[0]?.by ?? null, why: rs[0]?.why ?? null, by: rs.map(r => r.by), reasons: rs.map(r => ({by: r.by, why: r.why}))};
  };
  const of = (o: Item): Choice => ({key: String(o.id), choice: String(o.id), pick: null, label: o.label, effect: o.effect ?? '', ...recOf(String(o.id), null), option: o});
  const hard = options.filter(isHardToUndo).map(of);
  const rest = options.filter(o => !isHardToUndo(o));
  const d: Item | null = item.decision ?? null;
  if (d) {
    const answer = rest.find(o => o.id === 'answer');
    const picks: Item[] = answer ? d.picks ?? [] : [];
    const main = picks.map(p => ({key: `pick:${p.n}`, choice: 'answer', pick: Number(p.n), label: p.label, effect: p.effect, ...recOf('answer', Number(p.n)), option: answer!}));
    const other = rest.filter(o => o.id === 'answer').map(of);
    return {main, other, hard, memo: false};
  }
  const main = rest.map(of);
  return {main, other: [], hard, memo: main.some(c => c.option.note || c.option.note_required)};
}

/** 감독이 권한 선택지가 되돌리기 어려운 것(작업 취소 등)이면 그 단추 — "의견대로" 적용도 한 번 더 묻는다. 아니면 null. */
export function adviceConfirm(item: Item): Choice | null {
  return inboxChoices(item).hard.find(c => c.by.includes('advice')) ?? null;
}

/** 펴 보는 상태 줄. 물음과 같은 글이 든 사유("결정 필요: <물음>")는 다시 보이지 않는다. */
export function statusLine(t: Item, heading: string, isPending: boolean): string {
  const head = t.status === 'planned' ? '상태: 예정' : `${isPending ? '멈춘 단계' : '지금 단계'}: ${t.stage_label}`;
  const reason = clean(t.status_reason);
  return reason && !(heading && reason.includes(heading)) ? `${head} — ${reason}` : head;
}

/** 서버가 만든 "이어서 하는 쪽" 글의 화살표(→)를 화면 규칙대로 "다음에"로 잇는다. */
export function noArrows(s: string): string {
  return String(s ?? '').replace(/\s*→\s*/g, ', 다음에 ');
}
