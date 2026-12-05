// 대화의 yolo(대화 yolo 4/4 웹): 대화 화면 위쪽 표시 · 켜기 확인 대화상자 · 결과 줄의 글. 화면 없이 시험한다(test/chat-yolo-web.test.ts).
// 판정의 정본은 서버(src/agent/permissions.ts decide · src/core/session-settings.ts setSessionYolo)이고, 여기는 그 내용을 글로 옮기기만 한다.
// 큐의 yolo(설정 화면 · web/src/yolo.ts)와는 따로 켠다 — 말은 같게("YOLO 켜짐"), 이 대화의 것임을 붙인다.
import {MODE_SHORT} from './settingLine.ts';

const modeName = (m: string): string => MODE_SHORT[m] ?? m;

/** 대화 화면 위쪽 표시의 제목 — iris chat 머리 표시(src/cli/chat.ts CHAT_YOLO_HEAD)와 같은 말. */
export const CHAT_YOLO_TITLE = '대화 YOLO 켜짐 — 이 대화만(큐의 iris yolo와 따로)';
/** 위쪽 표시의 설명. */
export const CHAT_YOLO_DESCRIPTION = '도구 승인 물음을 건너뜁니다 — 되돌리기 어려운 명령 · 작업 폴더 밖 쓰기도 묻지 않고 실행합니다. 외부 동작 · 보호 경로는 그대로 묻습니다.';

/** 풀리는 것 · 그대로인 것(decide의 yolo 갈래와 같은 목록). */
const UNLOCKS = '파일 쓰기 · 명령 실행 · 네트워크 읽기 · 되돌리기 어려운 동작 · 작업 폴더 밖 읽기와 쓰기를 묻지 않고 실행합니다.';
const KEEPS =
  '그대로인 것: 외부 동작(push · PR · 배포 · 메일 보내기 · 일정 넣기)은 묻고, 보호 경로(git 내부 · 셸/도구 설정 · 자격 파일)는 건별로 묻고, Iris 데이터 홈 · 키체인 읽기 · iris connect는 막습니다. 다른 대화의 에이전트 · 우편함에서 온 요청을 처리하는 동안에는 적용되지 않습니다.';

/**
 * 켜기 확인 대화상자의 글(대화상자가 한 줄 글만 받으므로 문장을 이어 한 덩어리로).
 * mode: 지금 승인 방식(끄면 돌아갈 것), notes: 서버가 준 안내(GET /api/sessions/yolo-notes — 계획 방식 알림 · CLI 실행기의 다른 점).
 */
export function chatYoloConfirmText(mode: string, notes: string[]): string {
  return [`이 대화만 켭니다(큐의 iris yolo와 따로). ${UNLOCKS}`, KEEPS, `끄면 켜기 전 승인 방식(${modeName(mode)})으로 돌아갑니다.`, ...notes.filter(Boolean)].join(' ');
}

/** 켜기 확인 대화상자의 안내를 읽을 주소. profile이 없으면 서버가 기본 프로필로 본다. */
export const yoloNotesPath = (profile: string | null | undefined, mode: string): string =>
  `/api/sessions/yolo-notes?${profile ? `profile=${encodeURIComponent(profile)}&` : ''}mode=${encodeURIComponent(mode)}`;

export const onOffText = (on: boolean): string => (on ? '켜짐' : '꺼짐');

/** yolo를 끈 결과 한 줄(대화 · 초안 같이 쓴다): 승인 방식은 켜기 전 것 그대로. */
export const yoloOffText = (mode: string): string => `대화 YOLO 꺼짐 — 켜기 전 승인 방식(${modeName(mode)})으로 돌아갔습니다`;

/** PATCH의 yolo 결과 한 줄. applied: 서버의 yolo_change, on: 바라던 값, mode: 지금 승인 방식, note: 계획 방식 알림(켤 때만). */
export function yoloResultText(applied: string | null | undefined, on: boolean, mode: string, note?: string | null): string {
  if (applied === 'requested') return `대화 YOLO: 지금 요청이 끝난 뒤 ${on ? '켜집니다' : '꺼집니다'}${on && note ? ` · ${note}` : ''}`;
  if (applied === 'withdrawn') return `대화 YOLO: 걸어 둔 변경을 거두고 ${onOffText(!on)} 그대로 둡니다`;
  if (applied === 'unchanged') return `대화 YOLO: 이미 ${onOffText(on)}`;
  if (!on) return yoloOffText(mode);
  return note ? `${CHAT_YOLO_TITLE} · ${note}` : CHAT_YOLO_TITLE;
}
