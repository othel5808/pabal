// 웹의 yolo 표시(yolo 4/4 — 작업 t_ve6wj0rg): 위쪽 표시를 띄울지, 남은 시간 글, 확인 요청의 yolo 배지 · 거름, 켜기 확인 글.
// 화면 없이 시험한다(test/yolo-web.test.ts). 서버 쪽 정본은 src/core/yolo.ts(상태) · src/core/inbox-owner.ts(YOLO_EXEMPT_GROUPS)이고,
// 여기는 서버가 준 값(GET /api/yolo · /api/state의 yolo)을 글로 옮기기만 한다.

export interface YoloView {
  on: boolean;
  since: string | null;
  until: string | null;
}

/** GET /api/yolo · POST /api/yolo 응답: 상태와 켤 때 보일 풀리는 것 · 그대로인 것 · 감독이 처리하지 못하는 프로젝트. */
export interface YoloInfo extends YoloView {
  unlocked: {kind: string; reason: string}[];
  exempt: {label: string; kinds: string[]}[];
  supervisor_gaps: {project_id: string; project: string; reason: string; label: string}[];
}

/** 위쪽 표시를 띄울지: 서버가 켜짐으로 줬고 꺼질 시각 전이면. 시각이 지났으면 다음 상태 읽기에서 꺼짐으로 온다. */
export function yoloActive(y: YoloView | null | undefined, now: number): boolean {
  if (!y?.on) return false;
  return !y.until || now < Date.parse(y.until);
}

/** 남은 시간 글: "끌 때까지" · "30분 남음" · "2시간 5분 남음" · "곧 꺼짐"(시각이 지남). */
export function yoloRemainingText(until: string | null, now: number): string {
  if (!until) return '끌 때까지';
  const ms = Date.parse(until) - now;
  if (!(ms > 0)) return '곧 꺼짐';
  const min = Math.ceil(ms / 60_000);
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m}분 남음`;
  return m ? `${h}시간 ${m}분 남음` : `${h}시간 남음`;
}

/** 처리된 확인 요청에 yolo 배지를 붙일지: 처리된 요청이고 서버가 resolved_yolo로 표시했으면. */
export function isYoloResolved(item: {status?: unknown; resolved_yolo?: unknown}): boolean {
  return item.status !== 'pending' && Boolean(item.resolved_yolo);
}

/** 확인 요청 보기(pending · resolved · all · yolo)별 목록 주소. yolo는 처리된 것 중 yolo로 처리된 것만. */
export function inboxPath(filter: string): string {
  return filter === 'yolo' ? '/api/inbox?status=resolved&yolo=1' : `/api/inbox?status=${encodeURIComponent(filter)}`;
}

/** 몇 분 뒤 꺼질지 입력: 비우면(null) 끌 때까지, 아니면 양의 정수만. */
export function parseYoloMin(v: number | null): {min: number | null} | {error: string} {
  if (v === null) return {min: null};
  return Number.isInteger(v) && v > 0 ? {min: v} : {error: '꺼질 시간(분)은 1 이상의 정수로 적거나 비워 두세요(비우면 끌 때까지).'};
}

/** 켜기 확인 대화상자의 글(대화상자가 한 줄 글만 받으므로 문장을 이어 한 덩어리로). */
export function yoloConfirmText(info: YoloInfo, min: number | null): string {
  const lines = [
    `${min ? `${min}분 뒤 스스로 꺼집니다.` : '끌 때까지 켜져 있습니다.'} 켜 두는 동안 작업에 묶인 사용자 몫 요청을 에이전트 · 감독이 승인 없이 처리합니다(기록에 "(yolo)" — 사용자 결정으로 싣지 않습니다).`,
    `풀리는 것: ${info.unlocked.map(u => u.reason).join(' · ') || '없음'}.`,
    `그대로 묻는 것: ${info.exempt.map(g => g.label).join(' · ')}.`,
  ];
  if (info.supervisor_gaps.length) lines.push(`감독이 처리하지 못하는 프로젝트 — 밖의 에이전트가 처리해야 합니다: ${info.supervisor_gaps.map(g => `${g.project}(${g.label})`).join(' · ')}.`);
  return lines.join(' ');
}
