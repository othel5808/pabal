// 작업 화면 대기 줄의 "서 있는 까닭 한 마디"(화면 관제실 남은 것 2/5). 화면 없이 시험한다(test/queue-line-web.test.ts).
// 서버가 준 앞 작업 목록(after — src/core/order.ts DepView) · 묶음 정보(chain_info) · 맨 끝 원인(blocker — src/core/blockers.ts)을
// 작업 번호 대신 제목으로 짧게 옮기기만 한다. 앞 작업 목록 전부 · 원래 까닭 글은 화면에서 펴 본다(정보를 빼지 않는다).

type Item = Record<string, any>;

/** 한 마디에 넣는 제목의 최대 글자 수. 넘으면 줄인다(목록의 순서 칸은 한글 열네댓 자 폭이다). */
export const QUEUE_TITLE_MAX = 12;

export interface QueueLine {
  text: string;
  /** 사용자가 정해야 풀리는가(강조). */
  userTurn: boolean;
}

export function shortTitle(s: string): string {
  const a = [...s];
  return a.length > QUEUE_TITLE_MAX ? `${a.slice(0, QUEUE_TITLE_MAX - 1).join('')}…` : s;
}

/** 앞 작업이 시작을 막는 것인가(order.ts orderState와 같다: 반영됨 · 넘어감이 아니면 막는다). */
const isOpen = (d: Item) => d.state !== 'done' && d.state !== 'waived';

/**
 * 대기 줄에 보일 한 마디. 보일 것이 없으면 null(제목 아래 사유 줄로 충분할 때).
 * titleOf: 서버가 앞 작업의 제목을 주지 않았을 때 웹이 가진 목록에서 찾는다. 거기도 없으면 번호로 보인다.
 */
export function queueLine(t: Item, titleOf: (id: string) => string | null | undefined = () => null): QueueLine | null {
  if (t.status === 'done' || t.status === 'cancelled') return null;
  const name = (id: string, title?: string | null) => shortTitle(title || titleOf(id) || id);
  const b = t.blocker as Item | null | undefined;
  const userInbox = b?.inbox?.owner === 'user';
  // 상태 말(확인 요청 · 결정 대기 · 취소됨)은 앞에 둔다 — 좁은 칸에서 끝이 잘려도 남게.
  const inboxHead = b?.inbox ? '확인 요청 대기 · ' : '';

  const open = ((t.after ?? []) as Item[]).filter(isOpen);
  if (open.length) {
    // 보일 앞 작업: 취소됨 > 결정 대기 > 먼저 건 것(orderState의 lead와 같은 순서).
    const lead = open.find(d => d.state === 'cancelled') ?? open.find(d => d.state === 'needs_user') ?? open[0]!;
    const n = name(lead.id, lead.title);
    const more = open.length - 1;
    const rest = more ? ` 외 ${more}개` : '';
    // 취소된 앞 작업은 내 차례에서 정한다(펴면 원래 글 "— 내 차례에서 정해 주세요"가 보인다).
    if (lead.state === 'cancelled') return {text: `취소됨 · ${n}${rest}`, userTurn: true};
    if (lead.state === 'needs_user') return {text: `결정 대기 · ${n}${rest}`, userTurn: userInbox};
    const chain = lead.chain ? (lead.chain_total ? ` 묶음(${lead.chain_done ?? 0}/${lead.chain_total})` : ' 묶음') : '';
    return {text: `${inboxHead}${n}${chain}${rest} 뒤`, userTurn: userInbox};
  }

  // 앞 작업 줄 없이 다른 작업(조각 · 묶음) 때문에 서 있으면 그 원인 작업의 제목으로. 까닭을 찾다 오류가 났으면 그것도.
  if (b) {
    if (b.kind === 'cycle') return {text: '돌고 도는 순서', userTurn: false};
    if (b.kind === 'error') return {text: '까닭을 찾지 못함', userTurn: false};
    // 고칠 영역 · 바뀐 파일이 겹치는 작업을 기다림(src/core/overlap.ts): 원인 작업은 자기 자신이고, 기다리는 작업은 overlap.with에 번호로만 온다.
    if (b.kind === 'overlap' && b.overlap?.with) return {text: `${name(b.overlap.with)} 뒤 · 영역 겹침`, userTurn: false};
    if ((b.path ?? []).length > 1) return {text: `${inboxHead}${name(b.task_id, b.task_title)} 뒤`, userTurn: userInbox};
  }

  // 기다리는 것이 없으면 묶음 자리(진행 중 줄에서도 순서 · 묶음을 본다).
  const ci = t.chain_info as Item | null | undefined;
  if (ci?.role === 'child') return {text: `${name(ci.parent_id, ci.parent_title)} 묶음 ${ci.seq}/${ci.total}번째`, userTurn: false};
  if (ci?.role === 'parent') {
    if (ci.split) return {text: `나눔 ${ci.total}단계 · 진행 ${ci.done}/${ci.total}`, userTurn: false};
    if (ci.state === 'pending') return {text: '반영되면 이어 올림', userTurn: false};
    if (ci.state === 'empty') return {text: '이어 올릴 지시문 없음', userTurn: false};
    return {text: `이어 올린 묶음 ${ci.total}개 · 진행 ${ci.done}/${ci.total}`, userTurn: false};
  }
  return null;
}

/** 앞 작업 상태의 말(src/core/order.ts DepView.state). */
export const DEP_STATE: Record<string, string> = {done: '반영됨', waiting: '기다림', needs_user: '결정 대기', cancelled: '취소됨', waived: '넘어감'};

export interface QueueDep {
  id: string;
  href: string;
  /** 앞 작업의 제목(줄이지 않는다). 모르면 번호. */
  title: string;
  /** 번호 + 이어 올림 표시(+). */
  ref: string;
  /** 상태 말과 묶음 진행. */
  state: string;
}

/**
 * 펴 본 자리의 앞 작업 목록 전부 — 묶음 자식이든 아니든 앞 작업 하나하나의 제목 · 번호 · 상태 · 링크(정보를 빼지 않는다).
 */
export function queueDeps(t: Item, titleOf: (id: string) => string | null | undefined = () => null): QueueDep[] {
  return ((t.after ?? []) as Item[]).map(d => ({
    id: d.id,
    href: `#/tasks/${d.id}`,
    title: d.title || titleOf(d.id) || d.id,
    ref: `${d.id}${d.chain ? '+' : ''}`,
    state: `${DEP_STATE[d.state] ?? d.state}${d.chain_total != null ? ` · 묶음 ${d.chain_done ?? 0}/${d.chain_total}` : ''}`,
  }));
}
