// 대화 기록의 잇단 도구 호출 · 추론을 메시지를 넘어 한 묶음으로 접기 위한 순수 규칙. 화면(web/src/pages/Chat.tsx의 Transcript)이 쓴다.
// React · DOM에 기대지 않는다(test/transcript-groups.test.ts가 node로 바로 시험한다).
import { RELAY_HEADS, splitUserText } from '../../src/core/transcript-export.ts';

// 저장된 메시지 · 블록은 모양이 느슨하다(실행기마다 다르다).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

export type ToolCategory = '읽기' | '수정' | '명령' | '웹' | '기타';
export const CATEGORY_ORDER: ToolCategory[] = ['읽기', '수정', '명령', '웹', '기타'];

const READ = new Set(['read_file', 'Read', 'Grep', 'Glob', 'list_files', 'search', 'view_image', 'recall', 'load_skill', 'LS', 'NotebookRead', 'find_by_name', 'grep_search', 'list_dir']);
const EDIT = new Set(['write_file', 'edit_file', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'write_to_file', 'replace_file_content', 'multi_replace_file_content']);
const RUN = new Set(['bash', 'Bash', 'process', 'run_command']);
const WEB = new Set(['web_fetch', 'web_search', 'WebFetch', 'WebSearch', 'read_url_content', 'search_web']);

/** 도구 이름을 다섯 갈래로 나눈다(네 실행기의 이름 차이를 흡수한다). */
export function toolCategory(name: unknown): ToolCategory {
  const n = String(name ?? '');
  if (READ.has(n) || n.startsWith('view_file')) return '읽기';
  if (EDIT.has(n)) return '수정';
  if (RUN.has(n)) return '명령';
  if (WEB.has(n)) return '웹';
  return '기타';
}

const isBash = (name: unknown): boolean => name === 'bash' || name === 'Bash';
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** Codex edit_file의 changes([{kind, path}])를 한 줄로. */
function changesText(changes: unknown): string {
  if (!Array.isArray(changes)) return '';
  return changes.map((c: Row) => `${c?.kind ?? '변경'} ${c?.path ?? ''}`.trim()).join(', ');
}

/** 도구 호출 한 줄 제목(공백 정리 · 160자). */
export function toolCallHead(use: Row): string {
  const input: Row = use.input && typeof use.input === 'object' ? use.input : {};
  const raw = isBash(use.name)
    ? `$ ${input.command ?? ''}`
    : `${use.name ?? ''} ${input.file_path ?? input.path ?? input.AbsolutePath ?? input.TargetFile ?? input.Path ?? input.pattern ?? input.query ?? input.url ?? input.title ?? input.name ?? changesText(input.changes)}`;
  return oneLine(raw).slice(0, 160);
}

/** bash 명령 원문을 펼친 본문에 보일까. 제목 줄은 좁은 화면에서 한 줄로 잘리므로, 명령이 비지 않았으면 길이와 상관없이 늘 보인다. */
export function bashNeedsBody(use: Row): boolean {
  if (!isBash(use.name)) return false;
  return String(use.input?.command ?? '') !== '';
}

/** 추론 글을 한 줄로 정리해 앞 max자(잘리면 …). */
export function thinkingPreview(text: string, max = 120): string {
  const t = oneLine(text);
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

export type ActivityEntry = { kind: 'tool_use'; key: string; use: Row; result: Row | undefined } | { kind: 'thinking'; key: string; text: string };
export type ActivityStatus = 'waiting_approval' | 'running' | 'error' | 'pending' | 'done';

/** 화면 항목을 보낸 쪽. note는 사람의 말도 에이전트의 답도 아닌 줄(설정 기록 · 이어 온 대화 · 요약 · 하네스 알림)이다. */
export type ItemSender = 'user' | 'relay' | 'agent' | 'note';

/** at은 그 항목이 나온 메시지의 시각(묶음은 첫 항목의 것). 차례 머리의 시각에 쓴다. */
export type TranscriptItem =
  | { kind: 'message'; key: string; at?: number; message: Row; sender: ItemSender }
  | { kind: 'text'; key: string; at?: number; text: string; copySource?: string }
  | { kind: 'assistant_tail'; key: string; at?: number; message: Row }
  | { kind: 'tool'; key: string; at?: number; use: Row; result: Row | undefined }
  | { kind: 'thinking'; key: string; at?: number; blocks: string[] }
  /** 사람의 말도 에이전트의 답도 아닌 한 줄(스냅숏을 남김 · 되돌림, /undo로 뺀 주고받기). 메시지가 아니라 화면이 끼운 것이다. */
  | { kind: 'note'; key: string; at?: number; text: string }
  | {
      kind: 'activity';
      key: string;
      at?: number;
      entries: ActivityEntry[];
      toolCount: number;
      thinkingCount: number;
      errorCount: number;
      pendingTool: string | null;
      status: ActivityStatus;
      summary: string;
    };

export interface TranscriptOpts {
  carry?: { from_session?: unknown } | null;
  sessionStatus?: string;
  /**
   * 메시지 사이에 끼울 줄(스냅숏 한 줄 — web/src/chatRollback.ts checkpointNotes). turn_id가 있고 그 요청의 사용자 글(meta.turn_id)이 기록에 있으면
   * 그 글 바로 뒤(답 앞)에, 아니면 at보다 늦게 만든 첫 메시지 앞에 들어간다.
   */
  notes?: { key: string; at: number; text: string; turn_id?: string | null }[];
  /** undo로 뺀 메시지 묶음을 대신할 한 줄(web/src/chatRollback.ts undoneLineText). 주지 않으면 기본 글. */
  undoneText?: (count: number) => string;
}

const blocksOf = (m: Row): Row[] => (Array.isArray(m.content) ? (m.content as Row[]) : []);

/** 활동 버퍼를 화면 항목 하나로 닫는다. key는 버퍼 첫 항목에서 와서, 뒤에 호출이 붙어도 바뀌지 않는다. */
function closeBuffer(buf: ActivityEntry[], sessionStatus: string | undefined, at: number | undefined): TranscriptItem | null {
  if (buf.length === 0) return null;
  const key = `g:${buf[0]!.key}`;
  const tools = buf.filter((e): e is Extract<ActivityEntry, { kind: 'tool_use' }> => e.kind === 'tool_use');
  const thinks = buf.filter((e): e is Extract<ActivityEntry, { kind: 'thinking' }> => e.kind === 'thinking');
  if (tools.length === 1 && thinks.length === 0) return { kind: 'tool', key, at, use: tools[0]!.use, result: tools[0]!.result };
  if (tools.length === 0) return { kind: 'thinking', key, at, blocks: thinks.map((t) => t.text) };
  const toolCount = tools.length;
  const thinkingCount = thinks.length;
  const errorCount = tools.filter((t) => t.result?.is_error).length;
  const pending = [...tools].reverse().find((t) => !t.result);
  const pendingTool = pending ? toolCallHead(pending.use) : null;
  const status: ActivityStatus =
    pendingTool !== null && sessionStatus === 'waiting_approval'
      ? 'waiting_approval'
      : pendingTool !== null && sessionStatus === 'running'
        ? 'running'
        : errorCount > 0
          ? 'error'
          : pendingTool !== null
            ? 'pending'
            : 'done';
  // 진행 중 요약에도 앞선 실패를 남긴다(실패는 접힌 줄에서도 보여야 한다). 진행 상태가 맨 앞이다.
  const marks = [toolCount > 1 ? `${toolCount}번째` : '', errorCount > 0 ? `실패 ${errorCount}` : ''].filter(Boolean).join(' · ');
  const nth = marks ? ` (${marks})` : '';
  let summary: string;
  if (status === 'waiting_approval') summary = `승인 대기${nth} — ${pendingTool}`;
  else if (status === 'running') summary = `실행 중${nth} — ${pendingTool}`;
  else {
    const counts = new Map<ToolCategory, number>();
    for (const t of tools) {
      const c = toolCategory(t.use.name);
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    const cats = CATEGORY_ORDER.filter((c) => counts.get(c))
      .map((c) => `${c} ${counts.get(c)}`)
      .join(' · ');
    summary = `도구 ${toolCount}번${errorCount > 0 ? ` (실패 ${errorCount})` : ''}${thinkingCount > 0 ? ` · 추론 ${thinkingCount}` : ''} — ${cats}`;
  }
  return { kind: 'activity', key, at, entries: [...buf], toolCount, thinkingCount, errorCount, pendingTool, status, summary };
}

/**
 * 화면에 보이는 사용자 쪽 메시지(role user)를 누가 보낸 것으로 볼까. text는 하네스가 붙인 것을 뗀 글이다.
 * Chat.tsx의 말풍선은 이 판정을 그대로 쓴다: 에이전트가 도구로 연 이미지 → 요약 → 넘어온 요청 → 하네스 알림 → 사람의 말.
 * 에이전트가 도구로 연 이미지(화면 갈무리 · view_image)는 도구 결과와 같은 메시지에 실린다. 도구 결과 없이 글이 빈 것은 사용자가 파일만 보낸 요청이다.
 */
function userSender(m: Row, text: string): ItemSender {
  if (!text) return blocksOf(m).some((b) => b.type === 'tool_result') ? 'agent' : 'user';
  if (m.kind === 'summary') return 'note';
  if (RELAY_HEADS.some(([re]) => re.test(text))) return 'relay';
  if (m.meta?.split_nudge || text.startsWith('[하네스]')) return 'note';
  return 'user';
}

/**
 * 메시지를 화면 항목으로 바꾼다. 답의 글 사이에 낀 잇단 도구 호출 · 추론은 메시지를 넘어(화면에 안 보이는 tool_result 전용 사용자 메시지를 건너) 한 묶음이 된다.
 * 사용자 메시지의 보임 판정은 Chat.tsx의 말풍선과 같은 규칙(splitUserText)이다.
 */
export function buildTranscriptItems(messages: Row[], results: Map<string, Row>, opts: TranscriptOpts = {}): TranscriptItem[] {
  const carry = opts.carry ?? null;
  const firstUserId = messages.find((m) => m.role === 'user' && (m.kind ?? 'normal') === 'normal' && blocksOf(m).some((b) => b.type === 'text'))?.id;
  const out: TranscriptItem[] = [];
  let buf: ActivityEntry[] = [];
  let bufAt: number | undefined;
  const flush = () => {
    const item = closeBuffer(buf, opts.sessionStatus, bufAt);
    if (item) out.push(item);
    buf = [];
  };
  const hold = (e: ActivityEntry, at: number | undefined) => {
    if (buf.length === 0) bufAt = at;
    buf.push(e);
  };
  const turnIds = new Set(messages.map((m) => m.meta?.turn_id).filter((x): x is string => typeof x === 'string'));
  const anchored = new Map<string, { key: string; at: number; text: string }[]>();
  for (const n of opts.notes ?? []) if (n.turn_id && turnIds.has(n.turn_id)) anchored.set(n.turn_id, [...(anchored.get(n.turn_id) ?? []), n]);
  const notes = (opts.notes ?? []).filter((n) => !(n.turn_id && turnIds.has(n.turn_id))).sort((a, b) => a.at - b.at);
  let ni = 0;
  /** 그 요청 글 뒤에 붙는 줄. 같은 요청 id를 단 글이 여럿이어도(하네스 글) 한 번만. */
  const afterRequest = (m: Row) => {
    const id = m.meta?.turn_id;
    const list = typeof id === 'string' ? anchored.get(id) : undefined;
    if (!list) return;
    anchored.delete(id);
    flush();
    for (const n of list) out.push({ kind: 'note', key: n.key, at: n.at, text: n.text });
  };
  const notesUntil = (at: number | undefined) => {
    while (ni < notes.length && (at === undefined || notes[ni]!.at < at)) {
      flush();
      const n = notes[ni++]!;
      out.push({ kind: 'note', key: n.key, at: n.at, text: n.text });
    }
  };
  // undo로 뺀 주고받기(meta.undone — src/core/session-undo.ts)는 낱낱이 그리지 않고, 한 번 뺀 묶음(같은 undone.at)마다 한 줄로 바꾼다.
  const undoneText = opts.undoneText ?? ((count: number) => `대화 기록에서 뺀 주고받기 — 메시지 ${count}개`);
  let undone: { at: unknown; key: string; created?: number; count: number; requests: Row[] } | null = null;
  const closeUndone = () => {
    if (!undone) return;
    out.push({ kind: 'note', key: undone.key, at: undone.created, text: undoneText(undone.count) });
    // 뺀 요청 앞에 남긴 스냅숏 줄은 묶음 한 줄 뒤에(스냅숏은 그대로 있다).
    const requests = undone.requests;
    undone = null;
    for (const m of requests) afterRequest(m);
  };
  for (const m of messages) {
    const blocks = blocksOf(m);
    const at = typeof m.created_at === 'number' ? m.created_at : undefined;
    if (m.meta?.undone) {
      // 뺀 묶음 가운데 시각의 줄(그 요청 앞 스냅숏 등)은 묶음을 가르지 않고 묶음 한 줄 뒤에 둔다.
      const u = m.meta.undone as Row;
      if (undone && undone.at !== u.at) closeUndone();
      if (!undone) {
        if (at !== undefined) notesUntil(at);
        flush();
        undone = { at: u.at, key: `undone:${m.id}`, created: at, count: 0, requests: [] };
      }
      undone.count++;
      if (m.role === 'user') undone.requests.push(m);
      continue;
    }
    closeUndone();
    if (at !== undefined) notesUntil(at);
    if (m.kind === 'setting' || m.kind === 'handover') {
      flush();
      out.push({ kind: 'message', key: String(m.id), at, message: m, sender: 'note' });
      continue;
    }
    if (m.role === 'user') {
      const raw = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      const { text } = splitUserText(raw, carry, m.id === firstUserId);
      const hasImages = blocks.some((b) => b.type === 'image');
      const files = m.meta?.files as Row[] | undefined;
      // tool_result만 든 메시지는 화면에 그리지 않는다 — 묶음을 끊지 않는다.
      if (!text && !hasImages && !files?.length) {
        afterRequest(m);
        continue;
      }
      flush();
      out.push({ kind: 'message', key: String(m.id), at, message: m, sender: userSender(m, text) });
      afterRequest(m);
      continue;
    }
    if (m.role !== 'assistant') continue;
    // 답 복사 원문: 이 메시지의 글 블록 전부. 마지막 글 블록 아래에 둔다.
    const answer = blocks
      .filter((b) => b.type === 'text' && b.text)
      .map((b) => String(b.text))
      .join('\n\n');
    let lastText = -1;
    blocks.forEach((b, i) => {
      if (b.type === 'text' && b.text) lastText = i;
    });
    blocks.forEach((b, i) => {
      const key = `${m.id}:${i}`;
      if (b.type === 'tool_use') hold({ kind: 'tool_use', key, use: b, result: results.get(b.id) }, at);
      else if (b.type === 'thinking' && typeof b.thinking === 'string' && b.thinking.trim()) hold({ kind: 'thinking', key, text: b.thinking }, at);
      else if (b.type === 'text' && b.text) {
        flush();
        out.push(i === lastText && answer.trim() ? { kind: 'text', key, at, text: String(b.text), copySource: answer } : { kind: 'text', key, at, text: String(b.text) });
      }
    });
    if (m.media?.length || m.meta?.stop === 'refusal') {
      flush();
      out.push({ kind: 'assistant_tail', key: `${m.id}:tail`, at, message: m });
    }
  }
  closeUndone();
  flush();
  notesUntil(undefined);
  // 요청 글에 붙이지 못한 줄(그 글이 사용자 메시지가 아닌 경우)은 끝에.
  for (const list of anchored.values()) for (const n of list) out.push({ kind: 'note', key: n.key, at: n.at, text: n.text });
  return out;
}

// ── 한 번에 보낸 것의 경계 ──

/** 차례: 한쪽이 한 번에 보낸 것. 사용자의 메시지 하나, 또는 에이전트가 다음 사용자 메시지 전까지 낸 답 전체(글 · 도구 · 미디어). sender가 null이면 머리 없는 줄들이다. */
export interface TranscriptTurn {
  key: string;
  sender: 'user' | 'relay' | 'agent' | null;
  at: number | null;
  items: TranscriptItem[];
}

/** 주고받음: 요청 하나와 그에 대한 답. 화면은 주고받음 사이를 구분선으로 가른다. */
export interface TranscriptExchange {
  key: string;
  turns: TranscriptTurn[];
}

/**
 * 화면 항목을 주고받음 · 차례로 묶는다. 순서와 항목은 그대로다.
 * 사용자의 말 · 넘어온 요청은 저마다 새 주고받음을 연다. 에이전트의 조각은 이어지는 한 차례가 된다.
 * 사람의 말이 아닌 줄(note)은 주고받음을 새로 열지 않는다 — 답 가운데 오면 답에 끼고(답을 끊지 않는다), 아니면 머리 없는 차례가 된다.
 * 열쇠는 첫 항목에서 와서, 뒤에 조각이 붙어도 바뀌지 않는다.
 */
export function groupExchanges(items: TranscriptItem[]): TranscriptExchange[] {
  const out: TranscriptExchange[] = [];
  // 지금 이어 붙일 수 있는 차례(없으면 undefined).
  const last = (): TranscriptTurn | undefined => out[out.length - 1]?.turns.slice(-1)[0];
  const open = (item: TranscriptItem, sender: TranscriptTurn['sender'], fresh: boolean) => {
    const turn: TranscriptTurn = { key: `t:${item.key}`, sender, at: item.at ?? null, items: [item] };
    if (fresh || out.length === 0) out.push({ key: `x:${item.key}`, turns: [turn] });
    else out[out.length - 1]!.turns.push(turn);
  };
  for (const item of items) {
    const sender: ItemSender = item.kind === 'message' ? item.sender : item.kind === 'note' ? 'note' : 'agent';
    const turn = last();
    if (sender === 'user' || sender === 'relay') open(item, sender, true);
    else if (sender === 'agent') {
      if (turn?.sender === 'agent') turn.items.push(item);
      else open(item, 'agent', false);
    } else if (turn && turn.sender !== 'user' && turn.sender !== 'relay') turn.items.push(item);
    else open(item, null, false);
  }
  return out;
}

/** 붙인 파일 이름이 길면 가운데를 줄인다(앞과 확장자 쪽 끝을 남긴다). 전체 이름은 화면이 따로 알려 준다. */
export function shortFileName(name: string, max = 40): string {
  const chars = [...name];
  if (chars.length <= max) return name;
  const tail = Math.min(12, Math.floor((max - 1) / 2));
  return `${chars.slice(0, max - 1 - tail).join('')}…${chars.slice(chars.length - tail).join('')}`;
}
