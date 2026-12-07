// 대화 화면의 폭별 배치(화면 관제실 남은 것 3/5). 화면(pages/Chat.tsx)은 그리기만 하고, 계산은 여기서 한다(test/chat-layout-web.test.ts).
import type {SettingsView} from './chatSettings.ts';
import type {DraftView} from './chatDraft.ts';
import {modeLabel} from './chatSettings.ts';

// ───────── 대화 목록 접기(가운데 폭) ─────────

/** 한 대화 보기에서 목록 칸의 폭. */
export const CHAT_LIST_WIDTH = 300;
/** 목록을 옆에 붙였을 때 대화 칸에 남아야 할 폭. 이보다 좁아지면(900폭 안팎) 목록을 접는다. */
export const CHAT_ROOM_MIN = 560;

/**
 * hidden: 목록을 옆에 두지 않는다(휴대전화 폭 — 목록과 대화를 나눠 보인다) · docked: 옆에 붙인다 ·
 * rail: 접고 여는 단추만 둔다 · open: 접히는 폭에서 단추로 편 상태.
 */
export type ChatListMode = 'hidden' | 'docked' | 'rail' | 'open';

/**
 * 대화 목록을 어떻게 둘지. narrow는 ui.tsx의 useNarrow, pageWidth는 대화 화면 틀(왼쪽 메뉴를 뺀 폭 — 재기 전이면 null).
 * 열린 대화(초안 포함)가 없으면 접지 않는다 — 그때 화면의 할 일은 목록에서 고르는 것이다.
 */
export function chatListMode(o: {narrow: boolean; hasOpen: boolean; pageWidth: number | null; listOpen: boolean}): ChatListMode {
  if (o.narrow) return 'hidden';
  if (!o.hasOpen || o.pageWidth === null || o.pageWidth - CHAT_LIST_WIDTH >= CHAT_ROOM_MIN) return 'docked';
  return o.listOpen ? 'open' : 'rail';
}

// ───────── 긴 경로 ─────────

/** 앞뒤를 남기고 가운데를 …로 줄여 max 글자 안에 넣는다. 끝(폴더 · 파일 이름)을 앞보다 더 남긴다. */
export function middleEllipsis(text: string, max: number): string {
  const chars = [...text];
  if (chars.length <= max) return text;
  if (max <= 0) return '';
  if (max === 1) return '…';
  const room = max - 1;
  const tail = Math.ceil(room * 0.6);
  const head = room - tail;
  return `${chars.slice(0, head).join('')}…${chars.slice(chars.length - tail).join('')}`;
}

/** 설정 줄 폴더 칸에 보일 글자 수. 고정폭 글꼴 기준으로 휴대전화 폭(390)은 이름표 옆 한 줄, 그 밖은 다른 칸과 한 줄에 들 만큼. */
export const folderChars = (narrow: boolean): number => (narrow ? 36 : 56);

// ───────── 설정 줄 한 줄 요약(휴대전화 폭) ─────────

/**
 * 접힌 설정 줄의 한 줄: "프로젝트 · 모델 · 승인 방식 · YOLO 켜짐/꺼짐 (· 창 사용률) (· 다음 턴부터 …)".
 * yolo: 이 화면에 YOLO 칸이 있는지(없으면 적지 않는다). context: 창 사용률 글(있을 때만).
 */
export function settingsSummary(v: SettingsView, o: {yolo: boolean; context?: string | null}): string {
  const parts = [v.project.label, v.model.current ?? v.model.profileModel ?? '기본 모델', v.mode.label];
  if (o.yolo) parts.push(`YOLO ${v.yolo.on ? '켜짐' : '꺼짐'}`);
  if (o.context) parts.push(o.context);
  if (v.mode.next) parts.push(v.mode.next);
  if (o.yolo && v.yolo.next) parts.push(v.yolo.next);
  return parts.join(' · ');
}

/** 새 대화 초안의 접힌 설정 줄: "프로젝트 · 모델 · 승인 방식 · YOLO 켜짐/꺼짐". 기본값을 읽는 중이라 승인 방식을 모르면 그 칸은 뺀다. */
export function draftSummary(v: DraftView, yolo: boolean): string {
  const parts = [v.projectLabel, v.model];
  if (v.mode) parts.push(modeLabel(v.mode));
  parts.push(`YOLO ${yolo ? '켜짐' : '꺼짐'}`);
  return parts.join(' · ');
}
