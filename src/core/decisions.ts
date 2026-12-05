// 사용자가 이 작업에 대해 정한 것: 검토 지시문의 "## 사용자가 정한 것" 절.
// 사용자(웹 · CLI · 허용된 Discord 사용자)가 쓴 것만 싣는다 — 에이전트 · 작업자 · 감독이 남긴 글은 싣지 않는다.
// 에이전트(사용자를 대신해 CLI로 Iris를 부리는 AI, actor ext-agent:cli)가 쓴 것은 "## 에이전트 의견 (사용자 결정이 아님)" 절로 따로 싣는다.
// Iris 안의 에이전트(actor agent:<프로필>)와는 다르다 — 그 글은 에이전트 메모로 보지 않는다(other).
// 글쓴이는 이미 저장되는 actor 문자열(comments.author · inbox.resolved_by)로 가린다(noteAuthor). 신원 확인이 아니라 붙인 이름표다.
import type { Db, Row } from './db.ts';
import { IrisError, fmtTime, parseJson } from './util.ts';

/** 절 본문(머리글 · 고정 글 제외)의 길이 상한(글자). */
export const DECISIONS_LIMIT = 4000;

export const DECISIONS_HEAD = [
  '## 사용자가 정한 것',
  "아래는 사용자가 이 작업에 대해 정한 것이다. 이 결정과 어긋나는 지적은 막는 결함으로 내지 않는다. 결정이 위험하다고 보면 권고에 '[결정 재검토]'를 붙여 적는다. 단, 비밀값 유출 · 데이터 손실 · 승인 없는 외부 동작은 결정과 상관없이 막는 결함이다.",
].join('\n');

/** 사용자가 쓴 것인가. 사용자 조작 경로(웹 user:web · CLI user:cli · Discord user:discord:<id>)는 모두 user: 로 시작한다. */
export function byUser(actor: string | null | undefined): boolean {
  return typeof actor === 'string' && actor.startsWith('user:');
}

/** CLI가 --as agent(또는 IRIS_ACTOR=agent)로 부를 때의 actor. agent: 로 시작하게 하지 않는다(agent:<프로필>은 Iris 안의 에이전트). */
export const AGENT_NOTE_ACTOR = 'ext-agent:cli';
/** 에이전트 메모 글쓴이의 앞머리. 저장돼 있을지 모를 이름을 바꾸기 전의 값(operator:)도 에이전트로 본다(데이터를 고쳐 쓰지 않는다). */
const AGENT_NOTE_PREFIXES = ['ext-agent:', 'operator:'];
/** 이 기능 전에 손으로 붙이던 표시. 글이 이것으로 시작하면 에이전트 것으로 본다(저장된 글은 고치지 않는다). */
export const AGENT_NOTE_MARKS = ['[운영자]', '[에이전트]'];

const startsWithMark = (text: string | null | undefined) => {
  const t = String(text ?? '').trimStart();
  return AGENT_NOTE_MARKS.some((m) => t.startsWith(m));
};

export type NoteAuthor = 'user' | 'agent' | 'other';

/**
 * 메모 · 추가 지시의 글쓴이. ext-agent: (예전 operator:) → 에이전트. user: → 사용자, 단 글이 "[운영자]" · "[에이전트]"로 시작하면 에이전트.
 * 그 밖(감독 supervisor: · Iris 안의 에이전트 agent: · 작업자 · 엔진)은 other — 그 처리는 바꾸지 않는다.
 */
export function noteAuthor(actor: string | null | undefined, text: string | null | undefined): NoteAuthor {
  if (typeof actor === 'string' && AGENT_NOTE_PREFIXES.some((p) => actor.startsWith(p))) return 'agent';
  if (byUser(actor)) return startsWithMark(text) ? 'agent' : 'user';
  return 'other';
}

/**
 * 에이전트 CLI(Claude Code · Codex · agy)가 자기 안에서 띄운 셸에 심는 환경 변수 이름. 하나라도 값이 비지 않게 있으면
 * CLI는 --as 없이도 처리자를 에이전트로 남긴다. 값은 읽어 비교하지 않고, 어느 이름으로 정해졌는지도 남기지 않는다.
 * (Claude Code: CLAUDECODE · AI_AGENT는 실제 셸에서 봄. Codex · agy 이름은 실행 파일 글에서만 확인.)
 */
export const AGENT_ENV_MARKERS = ['CLAUDECODE', 'AI_AGENT', 'CODEX_THREAD_ID', 'CODEX_SANDBOX', 'ANTIGRAVITY_CONVERSATION_ID'] as const;

/**
 * 에이전트 CLI 안에서 불렸는가(있다 / 없다만 본다). 시험 모드(IRIS_TEST=1)에서는 보지 않는다 — 시험 결과가 작업자가 도는 셸에 따라
 * 달라지지 않게. 단 IRIS_TEST_AGENT_ENV=1이면 본다(이 길을 확인하는 시험).
 */
export function inAgentShell(env: Record<string, string | undefined> = process.env): boolean {
  if (env.IRIS_TEST === '1' && env.IRIS_TEST_AGENT_ENV !== '1') return false;
  return AGENT_ENV_MARKERS.some((k) => typeof env[k] === 'string' && env[k] !== '');
}

/** 확인 요청을 에이전트가 사용자 말을 옮겨 처리할 때 남기는 원문의 길이 상한(글자). */
export const RELAYED_WORDS_LIMIT = 2000;

/** 옮긴 사용자 말을 검사한다. 빈 글 · 공백뿐 · 상한 넘음은 오류. */
export function checkRelayedWords(words: string): string {
  if (!words.trim()) throw new IrisError('bad_args', '--on-behalf 에는 사용자 말 원문을 주세요(빈 글은 받지 않습니다).');
  if (words.length > RELAYED_WORDS_LIMIT) throw new IrisError('bad_args', `--on-behalf 글이 너무 깁니다(${words.length}자, 상한 ${RELAYED_WORDS_LIMIT}자).`);
  return words;
}

export type Resolver = 'user' | 'agent' | 'relay' | 'other';

/**
 * 확인 요청의 처리자. actor와 옮긴 말(relayed_words)로만 정한다 — 메모의 "[에이전트]" 꼬리표는 보지 않는다(그것은 메모 글쓴이 noteAuthor의 일).
 * 옮긴 말이 있으면 relay, ext-agent: (예전 operator:) → agent, user: → user, 그 밖(감독 · 엔진 · Iris 안의 agent:) → other(actor 그대로).
 * actor가 없으면(대기 중) null. yolo: yolo로 풀려서 닫은 것(inbox.resolved_yolo) — 이름표에 "(yolo)"를 붙인다.
 */
export function inboxResolver(actor: string | null | undefined, relayedWords: string | null | undefined, yolo = false): { resolver: Resolver; label: string } | null {
  if (typeof actor !== 'string' || !actor) return null;
  if (typeof relayedWords === 'string' && relayedWords !== '') return { resolver: 'relay', label: `에이전트(사용자 말 옮김: "${relayedWords}")` };
  if (AGENT_NOTE_PREFIXES.some((p) => actor.startsWith(p))) return { resolver: 'agent', label: yolo ? '에이전트(yolo)' : '에이전트' };
  // yolo로 풀려서 닫은 것(inbox.resolved_yolo): 감독 · Iris 안의 에이전트를 에이전트와 구별해 드러낸다. 사용자는 yolo로 표시되지 않는다.
  if (yolo && !byUser(actor)) {
    const name = (p: string) => actor.slice(p.length).replace(/[()\n]/g, '');
    if (actor.startsWith('supervisor:')) return { resolver: 'other', label: `감독 ${name('supervisor:')}(yolo)` };
    if (actor.startsWith('agent:')) return { resolver: 'other', label: `Iris 안의 에이전트 ${name('agent:')}(yolo)` };
    return { resolver: 'other', label: `${actor}(yolo)` };
  }
  if (byUser(actor)) {
    const where = actor === 'user:web' ? '웹' : actor === 'user:cli' ? 'CLI' : actor.startsWith('user:discord:') ? 'Discord' : null;
    return { resolver: 'user', label: where ? `사용자(${where})` : '사용자' };
  }
  return { resolver: 'other', label: actor };
}

/** 작업 지시문 · 새 작업 본문의 에이전트 의견 절 머리(고정 글). */
export const AGENT_NOTE_WORK_HEAD = [
  '## 에이전트 의견 (사용자 결정이 아님)',
  '아래는 에이전트(사용자를 대신해 CLI로 Iris를 부리는 AI — 이 작업의 작업자 · 검토자, Iris 안의 대화 에이전트가 아니다)가 적은 의견이다. 사용자가 정한 것이 아니다. 참고해 따져 보고, 지시서 · 사용자 결정과 어긋나면 지시서 · 사용자 결정을 따르고 마지막 메시지에 그렇게 했다고 적는다.',
].join('\n');

/** 새 작업 본문에서 에이전트가 옮긴 사용자 말(원문)을 싣는 절 머리. */
export const RELAYED_NOTE_TASK_HEAD = '## 사용자 추가 지시 (에이전트가 옮긴 사용자 말)';

/**
 * 확인함에서 새 작업을 올릴 때(작업 제안 승인 · 흔들린 시험 고치기 · 가드 만들기) 메모를 새 작업 본문에 넣는 절.
 * 에이전트 메모면 에이전트 의견 절, 그 밖(사용자 등)은 지금처럼 "## 사용자 추가 지시". 메모가 비면 ''.
 * 에이전트가 옮긴 사용자 말(relayed)이 있으면 그 원문을 "## 사용자 추가 지시 (에이전트가 옮긴 사용자 말)" 절에 먼저 싣고, 메모는 위 규칙대로 따로.
 */
export function noteSectionForNewTask(note: string | null | undefined, actor: string, relayed?: string | null): string {
  const t = String(note ?? '').trim();
  const r = typeof relayed === 'string' && relayed.trim() ? relayed : null;
  return [
    r !== null ? `${RELAYED_NOTE_TASK_HEAD}\n${quoted(r)}` : '',
    t ? (noteAuthor(actor, t) === 'agent' ? `${AGENT_NOTE_WORK_HEAD}\n${t}` : `## 사용자 추가 지시\n${t}`) : '',
  ].filter(Boolean).join('\n\n');
}

/**
 * 옮긴 사용자 말을 따옴표로 감싸 인용한다 — JSON 문자열 글(JSON.stringify). 줄바꿈 · 빈 줄 · 연속 공백 · 앞뒤 공백을
 * 그대로 두되(줄바꿈은 \n, 따옴표는 \" 로 적힌다) 한 줄이 되어, 빈 줄로 나뉘는 피드백 덩어리를 깨지 않는다.
 * JSON.parse로 원문을 그대로 되찾는다. 줄바꿈 · 따옴표 · 역빗금이 없는 글은 "원문" 꼴 그대로다.
 */
export function quoted(words: string): string {
  return JSON.stringify(words);
}

/** 작업 피드백에서 사용자 결정 한 덩어리의 머리. */
export const DECISION_HEAD = '사용자 결정: ';
/** 작업 피드백에서 에이전트가 확인함 · 다시 실행에서 적은 메모 한 덩어리의 머리. 머리만 읽어도 사용자 결정이 아님을 알게 한다. */
export const AGENT_NOTE_HEAD = '에이전트 의견(사용자 결정 아님): ';
/**
 * 작업 피드백에서 에이전트가 옮긴 사용자 말(inbox.relayed_words) 한 덩어리의 머리. 뒤에 원문을 quoted()(JSON 문자열 글)로 싣는다.
 * 사용자 결정으로 센다(pendingDecisions) — 돌려줄 때 이 머리를 남겨 "에이전트가 옮김"이 보이게 한다.
 */
export const RELAYED_DECISION_HEAD = '사용자 결정(에이전트가 옮김): ';

/** 피드백 한 덩어리가 에이전트 메모인가: 에이전트 머리, 또는 예전의 "사용자 결정: [운영자]…" · "사용자 결정: [에이전트]…". 에이전트 것이면 머리를 뗀 본문, 아니면 null. */
export function agentNoteChunk(chunk: string): string | null {
  if (chunk.startsWith(AGENT_NOTE_HEAD)) return chunk.slice(AGENT_NOTE_HEAD.length);
  if (chunk.startsWith(DECISION_HEAD) && startsWithMark(chunk.slice(DECISION_HEAD.length))) return chunk.slice(DECISION_HEAD.length);
  return null;
}

/** 지시문에 실을 피드백: 예전 "사용자 결정: [운영자]…" · "사용자 결정: [에이전트]…" 덩어리를 에이전트 머리로 바꾼다(저장된 글은 그대로 둔다). */
export function feedbackForPrompt(feedback: string): string {
  return feedback.split('\n\n').map((p) => (p.startsWith(DECISION_HEAD) && agentNoteChunk(p) !== null ? `${AGENT_NOTE_HEAD}${agentNoteChunk(p)}` : p)).join('\n\n');
}

// operator:cli는 이름을 바꾸기 전에 저장됐을지 모를 값(읽기만).
const WHERE: Record<string, string> = { 'user:web': '웹', 'user:cli': 'CLI', [AGENT_NOTE_ACTOR]: 'CLI', 'operator:cli': 'CLI' };
function whereOf(actor: string): string {
  if (WHERE[actor]) return WHERE[actor]!;
  if (actor.startsWith('user:discord:')) return 'Discord';
  return actor.replace(/^user:/, '');
}

const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' / ').replace(/\s+/g, ' ').trim();

/** 이 작업에 대해 사용자가 정한 것들(시간순): 추가 지시(코멘트)와 확인함에서 답하며 적은 메모. 에이전트 것은 빠진다. */
export function userDecisions(db: Db, taskId: string): { at: number; text: string }[] {
  return notesBy(db, taskId, 'user');
}

/** 이 작업에 대해 에이전트가 적은 것들(시간순): 에이전트 코멘트와 에이전트가 확인함에서 적은 메모(예전 "[운영자]" · "[에이전트]" 글 포함). */
export function agentNoteDecisions(db: Db, taskId: string): { at: number; text: string }[] {
  return notesBy(db, taskId, 'agent');
}

function notesBy(db: Db, taskId: string, who: 'user' | 'agent'): { at: number; text: string }[] {
  const out: { at: number; text: string }[] = [];
  for (const c of db.all('SELECT author, body, created_at FROM comments WHERE task_id = ? ORDER BY created_at', taskId)) {
    if (noteAuthor(c.author, c.body) !== who || !String(c.body ?? '').trim()) continue;
    out.push({ at: c.created_at, text: `[${fmtTime(c.created_at)} · 추가 지시 · ${whereOf(c.author)}] ${oneLine(c.body)}` });
  }
  for (const i of db.all("SELECT title, options, resolution, resolved_note, resolved_by, resolved_at, relayed_words, resolved_yolo FROM inbox WHERE task_id = ? AND status = 'resolved' AND (resolved_note IS NOT NULL OR relayed_words IS NOT NULL) ORDER BY resolved_at", taskId)) {
    const label = parseJson<Row[]>(i.options, []).find((o) => o.id === i.resolution)?.label ?? i.resolution;
    // 에이전트가 옮긴 사용자 말은 사용자 쪽에 원문과 함께. 같은 처리의 에이전트 메모는 아래에서 지금처럼 따로 간다.
    if (who === 'user' && typeof i.relayed_words === 'string' && i.relayed_words.trim()) {
      out.push({ at: i.resolved_at, text: `[${fmtTime(i.resolved_at)} · 확인함 · 에이전트가 옮긴 사용자 말] "${oneLine(i.title)}" → ${label}: 사용자 말 ${quoted(i.relayed_words)}` });
    }
    // yolo로 풀려서 닫은 것은 처리자가 누구든(감독 · Iris 안의 에이전트 포함) 사용자 결정이 아니라 에이전트 의견이다.
    const author = i.resolved_yolo ? 'agent' : noteAuthor(i.resolved_by, i.resolved_note);
    if (i.resolved_note == null || author !== who || !String(i.resolved_note).trim()) continue;
    out.push({ at: i.resolved_at, text: `[${fmtTime(i.resolved_at)} · 확인함 · ${i.resolved_yolo ? `${whereOf(i.resolved_by)} · yolo` : whereOf(i.resolved_by)}] "${oneLine(i.title)}" → ${label}: ${oneLine(i.resolved_note)}` });
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * 검토 지시문에 실을 절. 결정이 없으면 text는 null.
 * 본문이 상한을 넘으면 오래된 것부터 빼고 뺀 수를 적는다. 가장 새 결정 하나가 혼자 상한을 넘으면 그 끝을 줄인다.
 */
export function decisionsSection(entries: { text: string }[], limit = DECISIONS_LIMIT, head = DECISIONS_HEAD, what = '결정'): { text: string | null; kept: number; dropped: number } {
  if (!entries.length) return { text: null, kept: 0, dropped: 0 };
  const lines: string[] = [];
  let size = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    const line = `- ${entries[i]!.text}`;
    if (size + line.length + 1 > limit) {
      if (!lines.length) lines.unshift(`${line.slice(0, Math.max(0, limit - 2))}…`);
      break;
    }
    lines.unshift(line);
    size += line.length + 1;
  }
  const dropped = entries.length - lines.length;
  const note = dropped ? `\n(앞선 ${what} ${dropped}건은 길이 때문에 싣지 않음)` : '';
  return { text: `${head}\n${lines.join('\n')}${note}`, kept: lines.length, dropped };
}

export const AGENT_NOTE_SECTION_HEAD = [
  '## 에이전트 의견 (사용자 결정이 아님)',
  '아래는 에이전트(사용자를 대신해 CLI로 Iris를 부리는 AI — 이 작업의 작업자 · 검토자, Iris 안의 대화 에이전트가 아니다)의 의견이다. 사용자 결정이 아니므로, 이 의견과 어긋난다는 이유로 지적을 거두지 않는다. 막는 결함의 기준은 그대로다.',
].join('\n');

/** 검토 지시문의 에이전트 의견 절. 길이 상한 · 오래된 것부터 빼는 규칙은 decisionsSection과 같다. 없으면 text는 null. */
export function agentNoteSection(entries: { text: string }[], limit = DECISIONS_LIMIT): { text: string | null; kept: number; dropped: number } {
  return decisionsSection(entries, limit, AGENT_NOTE_SECTION_HEAD, '의견');
}

/** 작업 상세: 다음 검토에 실릴 결정 수(뺀 것 포함). */
export function reviewDecisionsInfo(db: Db, taskId: string): { count: number; dropped: number; total: number } {
  const all = userDecisions(db, taskId);
  const s = decisionsSection(all);
  return { count: s.kept, dropped: s.dropped, total: all.length };
}
