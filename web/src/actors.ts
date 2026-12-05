// 웹 확인 요청 · 작업 화면의 처리자 표시: "사용자 / 에이전트 / 에이전트(사용자 말 옮김)". 화면 없이 시험한다(test/actor-label.test.ts).
// 에이전트 = 사용자를 대신해 CLI로 Iris를 부리는 AI(actor ext-agent:, 예전 operator:). Iris 안의 대화 에이전트(agent:)와 다르다.
// 서버가 준 resolver · resolver_label(src/core/decisions.ts inboxResolver)을 먼저 쓰고, 예전 응답이면 같은 규칙으로 actor에서 만든다.
// decisions.ts는 DB 쪽을 끌어오므로 웹 번들에 넣지 않고 규칙만 여기 따로 적는다 — 글을 바꾸면 두 곳을 같이 바꾼다.

export type Resolver = 'user' | 'agent' | 'relay' | 'other';
export interface ResolverView {
  resolver: Resolver;
  label: string;
}

const AGENT_PREFIXES = ['ext-agent:', 'operator:'];
/** 작업 피드백에서 에이전트가 옮긴 사용자 말 덩어리의 머리(src/core/decisions.ts RELAYED_DECISION_HEAD와 같은 글). */
export const RELAYED_DECISION_HEAD = '사용자 결정(에이전트가 옮김): ';

/** actor(와 옮긴 말)에서 처리자. actor가 없으면 null. */
export function actorView(actor: unknown, relayedWords?: unknown): ResolverView | null {
  if (typeof actor !== 'string' || !actor) return null;
  if (typeof relayedWords === 'string' && relayedWords !== '') return {resolver: 'relay', label: `에이전트(사용자 말 옮김: ${JSON.stringify(relayedWords)})`};
  if (AGENT_PREFIXES.some(p => actor.startsWith(p))) return {resolver: 'agent', label: '에이전트'};
  // 사용자로 보이는 것은 정해진 조작 경로(웹 · CLI · Discord)뿐. 그 밖의 user: (iris demo의 user:demo 등)는 원문 그대로.
  const where = actor === 'user:web' ? '웹' : actor === 'user:cli' ? 'CLI' : actor.startsWith('user:discord:') ? 'Discord' : null;
  if (where) return {resolver: 'user', label: `사용자(${where})`};
  return {resolver: 'other', label: actor};
}

/** actor 하나를 사람이 읽는 글로(작업 개요의 "만든 이" 등). actorView 규칙 그대로, 없으면 '-'. */
export function actorText(actor: unknown): string {
  return actorView(actor)?.label ?? (actor ? String(actor) : '-');
}

const RESOLVERS: Resolver[] = ['user', 'agent', 'relay', 'other'];

/** 확인 요청 행의 처리자: 서버의 resolver · resolver_label이 있으면 그것, 없으면 resolved_by · relayed_words에서. 대기 중이면 null. */
export function resolverView(item: {resolved_by?: unknown; relayed_words?: unknown; resolver?: unknown; resolver_label?: unknown}): ResolverView | null {
  const fallback = actorView(item.resolved_by, item.relayed_words);
  const label = typeof item.resolver_label === 'string' && item.resolver_label ? item.resolver_label : null;
  if (!label) return fallback;
  const resolver = RESOLVERS.includes(item.resolver as Resolver) ? (item.resolver as Resolver) : (fallback?.resolver ?? 'other');
  return {resolver, label};
}

/** 작업 기록 탭의 "누가" 글. 확인 처리 이벤트가 옮긴 말이면(data.by === 'relay') "에이전트(사용자 말 옮김)" — 원문은 그 행의 메시지에 있다. */
export function eventActorText(e: {type?: unknown; actor?: unknown; data?: unknown}): string {
  const data = (e.data ?? {}) as {by?: unknown};
  if (e.type === 'inbox.resolved' && data.by === 'relay') return '에이전트(사용자 말 옮김)';
  return actorView(e.actor)?.label ?? String(e.actor ?? '');
}

/** 다음 작업 실행에 실릴 결정 하나: 에이전트가 옮긴 사용자 말이면 relayed와 머리를 뗀 글. */
export function decisionView(d: string): {relayed: boolean; text: string} {
  return d.startsWith(RELAYED_DECISION_HEAD) ? {relayed: true, text: d.slice(RELAYED_DECISION_HEAD.length)} : {relayed: false, text: d};
}
