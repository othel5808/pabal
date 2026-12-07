// 대화의 되돌리기(작업 t_909pqma9, 4/4 웹): 입력칸의 /rollback · /undo · /retry가 보일 글, 대화 화면의 스냅숏 한 줄.
// 화면 없이 시험한다(test/checkpoints-web.test.ts). 판정의 정본은 서버(src/core/checkpoints.ts · src/core/session-undo.ts)이고,
// 여기는 서버 응답(GET /api/sessions/:id/checkpoints · 미리 보기 · 복원 · undo · retry)을 글로 옮기기만 한다. 말은 iris chat(src/cli/chat.ts)과 맞춘다.

import {parseCommand, type ChatCommand} from '../../src/core/chat-commands.ts';

/** 서버의 스냅숏 한 개(src/core/checkpoints.ts Checkpoint 중 화면이 쓰는 것). */
export interface CheckpointItem {
  n: number;
  ts: number;
  reason: 'turn' | 'restore';
  turn_id: string | null;
  label: string;
  cwd: string;
  changed: number;
  skipped: string[];
}
/** GET /api/sessions/:id/checkpoints */
export interface CheckpointList {
  items: CheckpointItem[];
  /** 이 대화에서 스냅숏을 남기는가(설정이 켜졌거나 대화가 yolo). */
  enabled: boolean;
  /** CLI 실행기 대화의 다른 점(하네스 본체는 ''). */
  runner_note: string;
}
export interface RestoreEntry {
  path: string;
  action: 'modify' | 'create' | 'delete';
  hand_edited: boolean;
}
/** GET /api/sessions/:id/checkpoints/:n */
export interface RestorePreview {
  n: number;
  cwd: string;
  file: string | null;
  files: RestoreEntry[];
  skipped: string[];
  check: string;
  runner_note: string;
}
/** GET /api/sessions/:id/undo */
export interface UndoPreview {
  message_id: number;
  messages: number;
  text: string;
  files_note: string;
  runner_note: string;
}

// 서버와 같은 말(src/core/session-undo.ts HISTORY_BUSY_MESSAGE · RESTORE_BUSY_MESSAGE — 그 모듈은 node:fs를 써서 화면이 들이지 못한다. 시험이 같은지 본다).
export const HISTORY_BUSY_MESSAGE = '요청이 도는 중에는 대화 기록을 되돌리거나 다시 보낼 수 없습니다 — 끝나기를 기다리거나 먼저 멈추세요.';
export const RESTORE_BUSY_MESSAGE = '요청이 도는 중에는 스냅숏으로 되돌릴 수 없습니다 — 끝나기를 기다리거나 먼저 멈추세요.';

/** 도는 중이면 거절할 말(목록 보기는 도는 중에도 된다). 거절하지 않으면 null. */
export function historyBusyText(cmd: {type: 'rollback'; n: number | null} | {type: 'undo' | 'retry'}, busy: boolean): string | null {
  if (!busy) return null;
  if (cmd.type === 'rollback') return cmd.n === null ? null : RESTORE_BUSY_MESSAGE;
  return HISTORY_BUSY_MESSAGE;
}

const clip = (s: string, max: number): string => {
  const t = [...s.replace(/\s+/g, ' ').trim()];
  return t.length > max ? `${t.slice(0, max).join('')}…` : t.join('');
};

/** 꺼져 있을 때 켜는 법. */
export const CHECKPOINTS_OFF_TEXT = '되돌리기 스냅숏이 꺼져 있습니다 — 켜기: 설정의 시스템 칸에서 “대화 되돌리기 스냅숏”(또는 iris settings --checkpoints on). YOLO인 대화는 설정과 상관없이 남깁니다.';

/** /rollback 목록의 한 줄. what: 어느 요청 앞인지(요청 글 앞부분) 또는 복원 직전, detail: 바뀐 파일 수. inputs: 요청 id → 요청 글(대화의 turns). */
export function checkpointRow(cp: CheckpointItem, inputs: Map<string, string>): {n: number; ts: number; title: string; detail: string; isRestore: boolean} {
  const input = cp.turn_id ? inputs.get(cp.turn_id) : undefined;
  const what = cp.reason === 'restore' ? cp.label : `요청 앞${input !== undefined ? ` — "${clip(input, 40)}"` : cp.turn_id ? `(${cp.turn_id})` : ''}`;
  return {n: cp.n, ts: cp.ts, title: `#${cp.n} ${what}`, detail: `바뀐 파일 ${cp.changed}개${cp.skipped.length ? ` · 큰 파일 ${cp.skipped.length}개 건너뜀` : ''}`, isRestore: cp.reason === 'restore'};
}

/** /rollback 목록 대화상자의 설명(목록 위 한 단락). */
export function rollbackListText(list: CheckpointList): string {
  const parts: string[] = [];
  if (!list.items.length) parts.push(`이 대화에는 스냅숏이 없습니다.${list.enabled ? ' 에이전트가 작업 폴더를 바꾸는 요청을 하면 그 앞에 남깁니다.' : ''}`);
  else parts.push(`스냅숏 ${list.items.length}개 (작업 폴더 ${list.items.at(-1)!.cwd}). 고르면 바뀔 파일을 먼저 보이고 묻습니다 — 되돌리기 직전 상태도 스냅숏으로 남습니다. 입력칸에서 /rollback <번호> [파일]로도 됩니다.`);
  if (!list.enabled) parts.push(CHECKPOINTS_OFF_TEXT);
  if (list.runner_note) parts.push(list.runner_note);
  return parts.join(' ');
}

const ACTION: Record<RestoreEntry['action'], string> = {modify: '되돌림', create: '다시 만듦', delete: '지움'};
export const restoreWhere = (n: number, file: string | null): string => `#${n}${file ? `의 ${file}` : ''}`;

/**
 * /rollback <번호> [파일]의 확인 대화상자. 바뀔 파일은 자르지 않고 모두 보인다(확인 전에 실제 복원 대상을 다 보이게 — iris chat과 같다).
 * files가 비면(이미 같음) 되돌리지 않고 알리기만 한다(empty).
 */
export function restorePreviewView(pv: RestorePreview): {title: string; description: string; rows: {path: string; action: string; hand: boolean}[]; notes: string[]; empty: boolean} {
  const where = restoreWhere(pv.n, pv.file);
  const hand = pv.files.filter(f => f.hand_edited).length;
  const notes: string[] = [];
  if (hand) notes.push(`마지막 요청 뒤 손으로 고친 것으로 보이는 파일 ${hand}개는 되돌리면 그 손질이 사라집니다(되돌리기 직전 상태가 스냅숏으로 남아 다시 꺼낼 수 있습니다).`);
  if (pv.skipped.length) notes.push(`크기 상한을 넘어 스냅숏에 없는 파일 ${pv.skipped.length}개는 손대지 않습니다: ${pv.skipped.slice(0, 5).join(', ')}${pv.skipped.length > 5 ? ' …' : ''}`);
  if (pv.runner_note) notes.push(pv.runner_note);
  if (!pv.files.length) return {title: `스냅숏 ${where}`, description: `바뀔 파일이 없습니다 — 작업 폴더가 이미 스냅숏 ${where}과 같습니다.`, rows: [], notes, empty: true};
  return {
    title: `스냅숏 ${where}로 되돌릴까요?`,
    description: `되돌리면 바뀌는 파일 ${pv.files.length}개 (작업 폴더 ${pv.cwd}). 되돌리기 직전 상태를 먼저 스냅숏으로 남깁니다.`,
    rows: pv.files.map(f => ({path: f.path, action: ACTION[f.action], hand: f.hand_edited})),
    notes,
    empty: false,
  };
}

/** 복원 결과 한 줄(iris chat과 같은 말). */
export const restoreResultText = (n: number, file: string | null, r: {undo: number; files: unknown[]}): string =>
  `스냅숏 ${restoreWhere(n, file)}로 되돌림 — 파일 ${r.files.length}개 · 되돌리기를 되돌리려면 /rollback ${r.undo}`;
/** 확인을 기다리는 사이 작업 폴더가 바뀌어 서버가 409 stale로 멈췄을 때. 대화상자는 새 미리 보기로 다시 묻는다. */
export const RESTORE_STALE_TEXT = '확인을 기다리는 사이 작업 폴더가 바뀌었습니다 — 되돌리지 않았습니다. 지금 상태로 다시 보입니다.';

/** /undo 확인 대화상자의 글: 무엇이 빠지는지, 파일은 되돌리지 않는다는 것과 /rollback, CLI 실행기의 다른 점. */
export function undoConfirmText(p: UndoPreview): string {
  return [`대화 기록에서 마지막 주고받기를 뺍니다: 메시지 ${p.messages}개 — 요청 "${clip(p.text, 120)}".`, p.files_note, p.runner_note].filter(Boolean).join(' ');
}
export const undoResultText = (r: {removed: number}): string => `뺐습니다 — 메시지 ${r.removed}개. 파일은 그대로입니다(작업 폴더를 되돌리려면 /rollback).`;
export const retryResultText = (input: string): string => `마지막 사용자 메시지를 다시 보냈습니다(앞 주고받기는 기록에 남습니다): ${clip(input, 80)}`;

/** 복원 직전 스냅숏의 꼬리표("#3 복원 직전" · "#3 a.txt 복원 직전", src/core/checkpoints.ts restoreCheckpoint)에서 되돌린 대상. */
function restoredFrom(label: string): string | null {
  const m = /^#(\d+)(?: (.+))? 복원 직전$/.exec(label);
  return m ? restoreWhere(Number(m[1]), m[2] ?? null) : null;
}

/**
 * 이 대화에서 실제로 되돌린 복원 직전 스냅숏 번호들 — 사건 기록의 checkpoint.restored(src/core/checkpoints.ts restoreCheckpoint)의 data.undo.
 * 복원 직전 스냅숏은 확인 뒤 작업 폴더가 바뀌어(stale) 복원이 멈춰도 남으므로, 되돌렸다는 말은 이 사건으로만 한다.
 */
export function restoredUndos(events: {type?: unknown; data?: unknown}[] | undefined, sid: string): Set<number> {
  const out = new Set<number>();
  for (const e of events ?? []) {
    const d = e.data as {session_id?: unknown; undo?: unknown} | undefined;
    if (e.type === 'checkpoint.restored' && d?.session_id === sid && typeof d.undo === 'number') out.add(d.undo);
  }
  return out;
}

/**
 * 대화 화면의 스냅숏 한 줄. 요청 앞 스냅숏 = 남겼을 때. 복원 직전 스냅숏은 restored(그 번호의 checkpoint.restored 사건이 있음)일 때만 되돌렸다고 말하고,
 * 아니면 스냅숏만 남았다고 말한다(stale로 멈췄거나 사건을 아직 · 더는 읽지 못함).
 */
export function checkpointLineText(cp: CheckpointItem, restored = false): string {
  if (cp.reason === 'restore') {
    const from = restoredFrom(cp.label);
    if (restored) return `⎌ ${from ? `스냅숏 ${from}로 되돌림` : cp.label} — 되돌리기 직전 상태를 #${cp.n}로 남김 · 되돌리기를 되돌리려면 /rollback ${cp.n}`;
    return `⎌ 복원 직전 스냅숏 #${cp.n} 남김 — ${from ? `스냅숏 ${from}로 ` : ''}되돌렸다는 기록이 없습니다(확인 사이 작업 폴더가 바뀌어 멈췄을 수 있습니다) · 이때 상태로 가려면 /rollback ${cp.n}`;
  }
  return `⎌ 스냅숏 #${cp.n} 남김 — 이 요청 앞 · 바뀐 파일 ${cp.changed}개${cp.skipped.length ? ` · 큰 파일 ${cp.skipped.length}개 건너뜀` : ''} · 되돌리려면 /rollback ${cp.n}`;
}

/** 대화 기록에 끼울 줄: 요청 앞 스냅숏은 그 요청 글 뒤에, 복원 직전 스냅숏은 시각(at)에 맞춰 메시지 사이에. CLI 실행기 대화면 첫 스냅숏 줄 뒤에 실행기의 다른 점을 한 번 붙인다. */
export interface TranscriptNote {
  key: string;
  at: number;
  text: string;
  /** 요청 앞 스냅숏이면 그 요청 id — 기록은 그 요청 글 바로 뒤(답 앞)에 둔다(transcriptGroups.ts). */
  turn_id?: string | null;
}
/** restored: restoredUndos의 값(없으면 복원 직전 스냅숏을 되돌림으로 보이지 않는다). */
export function checkpointNotes(list: CheckpointList | undefined, restored?: ReadonlySet<number>): TranscriptNote[] {
  if (!list) return [];
  const out: TranscriptNote[] = [];
  for (const cp of [...list.items].sort((a, b) => a.ts - b.ts || a.n - b.n)) {
    const turn_id = cp.reason === 'turn' ? cp.turn_id : null;
    out.push({key: `cp:${cp.n}`, at: cp.ts, text: checkpointLineText(cp, restored?.has(cp.n) ?? false), turn_id});
    if (out.length === 1 && list.runner_note) out.push({key: 'cp:runner', at: cp.ts, text: list.runner_note, turn_id});
  }
  return out;
}

/**
 * undo로 뺀 메시지 묶음의 한 줄(원문은 기록에 남는다). 하네스 본체는 다음 요청부터 에이전트에게 가지 않는다.
 * CLI 실행기 대화(cli)는 실행기 쪽 대화에 그대로 남아 에이전트가 기억할 수 있다(src/core/session-undo.ts undoRunnerNote).
 */
export const undoneLineText = (count: number, cli = false): string =>
  `↶ 대화 기록에서 뺀 주고받기 — 메시지 ${count}개(/undo) · ${cli ? 'Iris 기록에서만 빠졌고 실행기 쪽 대화에는 남아 있습니다' : '에이전트에게는 더 가지 않습니다'} · 파일은 그대로입니다`;

/**
 * 설정 화면(시스템)의 "대화 되돌리기 스냅숏" 한 단락: 무엇을 언제 남기는지, 기본 꺼짐, YOLO 대화는 늘 남김, 한도와 정리.
 * 값은 서버 설정(src/core/settings.ts — 기본 50개 · 1000MB · 20MB). 그 칸을 모르는 옛 서버 응답이면 기본값으로 적는다.
 */
export function checkpointSettingsText(s: {checkpoint_max_count?: number; checkpoint_max_mb?: number; checkpoint_file_mb?: number}): string {
  const count = s.checkpoint_max_count ?? 50;
  const mb = s.checkpoint_max_mb ?? 1000;
  const file = s.checkpoint_file_mb ?? 20;
  return [
    '켜 두면 대화 에이전트가 작업 폴더를 바꾸기(파일 쓰기 · 편집 · 셸 명령) 직전에, 요청마다 한 번 작업 폴더를 이 컴퓨터의 Iris 데이터 홈 안 그림자 저장소에 스냅숏으로 남깁니다 — 사용자 저장소의 .git · 브랜치는 건드리지 않습니다.',
    '대화 입력칸의 /rollback으로 목록을 보고 되돌리며(바뀔 파일 · 손으로 고친 파일을 먼저 보이고 묻습니다), /undo · /retry는 대화 기록만 다룹니다.',
    '기본은 꺼짐이고, 대화 YOLO가 켜진 대화는 이 스위치와 상관없이 늘 남깁니다. 큐 작업은 대상이 아닙니다.',
    `한도: 대화마다 ${count}개, 모든 대화를 합쳐 ${mb}MB — 넘으면 오래된 것부터 지웁니다. ${file}MB가 넘는 파일과 .gitignore에 걸린 파일은 넣지 않습니다. 대화를 지우면 그 스냅숏도 지웁니다.`,
    '한도 바꾸기 · 크기 보기 · 정리는 터미널의 iris settings --checkpoint-max-count · --checkpoint-max-mb · --checkpoint-file-mb와 iris checkpoints로 합니다.',
  ].join(' ');
}

/** 보드 창 입력칸이 할 일. 보드는 /rollback · /undo · /retry · /goal · /context · /agents만 명령으로 다루고(메시지로 보내지 않는다), 다른 글은 예전처럼 보낸다. */
export type BoardInputAction =
  | {kind: 'send'; text: string}
  | {kind: 'error'; message: string}
  | {kind: 'goal'; command: Extract<ChatCommand, {type: 'goal'}>}
  | {kind: 'status'; command: {type: 'context'} | {type: 'agents'}}
  | {kind: 'history'; command: {type: 'rollback'; n: number | null; file: string | null} | {type: 'undo'} | {type: 'retry'}};
export function boardInputAction(raw: string, busy: boolean): BoardInputAction {
  const cmd = parseCommand(raw);
  if (cmd.type === 'text') return {kind: 'send', text: cmd.text};
  if (cmd.type === 'error' && /^\/(rollback|undo|retry|goal|context|agents)(\s|$)/.test(raw)) return {kind: 'error', message: cmd.message};
  // 상태 보기는 읽기만 한다(web/src/chatContext.ts) — 도는 중에도 받는다.
  if (cmd.type === 'context' || cmd.type === 'agents') return {kind: 'status', command: {type: cmd.type}};
  // 지속 목표는 대화 화면의 입력칸과 같이 서버에 보낸다(web/src/chatGoal.ts).
  if (cmd.type === 'goal') return {kind: 'goal', command: cmd};
  if (cmd.type !== 'rollback' && cmd.type !== 'undo' && cmd.type !== 'retry') return {kind: 'send', text: raw};
  const refused = historyBusyText(cmd, busy);
  return refused ? {kind: 'error', message: refused} : {kind: 'history', command: cmd};
}
