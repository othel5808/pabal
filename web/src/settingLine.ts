// 대화 기록 속 "설정 바뀜" 한 줄과 승인 방식 옆 "다음 턴부터 △△" 글. 화면 없이 시험할 수 있게 순수 함수로 둔다(test/chat-mode-boundary.test.ts).

export const MODE_SHORT: Record<string, string> = {plan: '계획', ask: '묻기', edit: '수정 자동', auto: '자동'};
const FIELD: Record<string, string> = {permission_mode: '승인 방식', project: '프로젝트', profile: '프로필', model: '모델', yolo: '대화 YOLO'};

type Change = {field: string; from?: unknown; to?: unknown; from_label?: string; to_label?: string};
export type SettingMeta = {changes?: Change[]; actor?: string; applied?: string};

const actorText = (actor?: string): string => (actor === 'user:web' ? '웹에서' : actor === 'user:cli' ? '터미널에서' : actor || '알 수 없음');
const valueText = (field: string, v: unknown): string => (field === 'permission_mode' ? (MODE_SHORT[String(v)] ?? String(v)) : field === 'yolo' ? (v ? '켜짐' : '꺼짐') : String(v ?? '없음'));
// 프로젝트 · 프로필 · 모델은 기록에 이름(label)이 함께 남는다. 없으면 값 그대로.
const fromText = (c: Change): string => (c.field !== 'permission_mode' && c.from_label ? c.from_label : valueText(c.field, c.from));
const toText = (c: Change): string => (c.field !== 'permission_mode' && c.to_label ? c.to_label : valueText(c.field, c.to));
const hhmm = (at: number): string => {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
/** 받침이 있으면 "으로", 없거나 ㄹ이면 "로". */
export const ro = (word: string): string => {
  const c = word.charCodeAt(word.length - 1) - 0xac00;
  return c >= 0 && c <= 11171 && c % 28 !== 0 && c % 28 !== 8 ? '으로' : '로';
};

/** 기록 한 줄: "설정 바뀜 · 12:03 · 웹에서 · 승인 방식 자동에서 묻기로". 미룸 · 적용 · 취소를 구분한다. */
export function settingLine(meta: SettingMeta, at: number): string {
  const changes = meta.changes ?? [];
  const head = meta.applied === 'requested' ? '설정 바꾸기 요청' : meta.applied === 'withdrawn' ? '설정 바꾸기 취소' : '설정 바뀜';
  const what =
    meta.applied === 'withdrawn'
      ? changes.map(c => `${FIELD[c.field] ?? c.field} ${toText(c)}${ro(toText(c))} 바꾸려던 것을 거둠 (${fromText(c)} 그대로)`).join(', ')
      : changes.map(c => `${FIELD[c.field] ?? c.field} ${fromText(c)}에서 ${toText(c)}${ro(toText(c))}`).join(', ');
  const tail = meta.applied === 'requested' ? ' (다음 턴부터)' : meta.applied === 'applied' ? ' (턴이 끝나 적용)' : '';
  return `${head} · ${hhmm(at)} · ${actorText(meta.actor)} · ${what}${tail}`;
}

/** 승인 방식 옆에 붙일 글. 걸어 둔 것이 없으면 null. */
export function nextModeText(next: {mode?: string} | null | undefined): string | null {
  return next?.mode ? `다음 턴부터 ${MODE_SHORT[next.mode] ?? next.mode}` : null;
}
