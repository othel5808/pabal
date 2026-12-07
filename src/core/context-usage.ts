// 대화의 창 사용 내역(/context)과 한도 근처 경고. 웹 입력칸과 iris chat이 같이 쓴다 — Node 모듈을 가져오지 않는다.
//
// "쓴 양(used)"의 뜻은 하나다: 지금 이 대화가 창에 채운 양 = 마지막 모델 요청의 입력(input + cacheRead + cacheWrite) + 그 요청의 답(output).
// 다음 요청은 적어도 이만큼을 싣는다. native 대화의 자동 요약(src/agent/loop.ts)이 견주는 state.last_input_tokens와 같은 양이다
// (그 이름은 옛 이름 그대로다 — 답까지 더한 합계이지 입력만이 아니다).
// 한 차례(요청) 안의 여러 모델 요청을 더한 합계는 창에 찬 양이 아니므로 쓴 양으로 쓰지 않는다.

/** 프로필에 컨텍스트 창이 정해지지 않았을 때의 기본값. native 루프와 이 계산이 같이 쓴다. */
export const DEFAULT_CONTEXT_WINDOW = 200_000;
/** native 대화의 자동 요약 문턱: 쓴 양이 창의 이 비율을 넘으면 다음 요청 전에 한 번 요약한다. */
export const COMPACT_RATIO = 0.75;
/** 한도 근처 경고의 단계: 자동 요약 문턱의 몇 %에 닿았는지. */
export const WARN_STAGES = [60, 85] as const;
export type WarnStage = 0 | (typeof WARN_STAGES)[number];

/** 창 크기가 어디서 왔는지: 프로필 지정 · 모델 서버에서 읽음 · Iris 모델 표 · 가정(DEFAULT_CONTEXT_WINDOW). 정하는 길은 src/core/context-window.ts. */
export type WindowSource = 'profile' | 'server' | 'table' | 'assumed';
export const WINDOW_SOURCES: readonly WindowSource[] = ['profile', 'server', 'table', 'assumed'];
export const WINDOW_SOURCE_LABELS: Record<WindowSource, string> = {
  profile: '프로필 지정',
  server: '서버에서 읽음',
  table: '모델 표',
  assumed: '가정',
};
/** 창 크기를 가정했을 때 한 번 보이는 글. /context · iris doctor · 웹 · 대화 루프가 같은 글을 쓴다. */
export const assumedWindowNotice = (window: number = DEFAULT_CONTEXT_WINDOW): string =>
  `창 크기를 알아내지 못해 ${fmt(window)}으로 가정함 — 프로필의 창 크기를 정하세요`;
/** /context의 출처 한 줄. */
export const windowSourceLine = (source: WindowSource): string => `창 크기 출처: ${WINDOW_SOURCE_LABELS[source]}`;

export type ContextPartKey = 'system' | 'tools' | 'memory' | 'conversation' | 'tool_results' | 'files';
export interface ContextPart {
  key: ContextPartKey;
  label: string;
  tokens: number;
  /** 글자 수 등으로 어림한 값이면 true. 공급자가 알려 준 값과 섞지 않는다. */
  estimated: boolean;
}

export interface ContextUsage {
  window: number;
  /** 창 크기가 어디서 왔는지. */
  window_source: WindowSource;
  /** 쓴 양. 알 수 없으면 null. */
  used: number | null;
  /** 창 대비 퍼센트(소수 한 자리). 알 수 없으면 null. */
  percent: number | null;
  /** 자동 요약 문턱(토큰). Iris가 문턱을 모르는 실행기(claude · codex · agy — 그 CLI가 스스로 줄인다)는 null. */
  compactAt: number | null;
  known: boolean;
  /** 값을 낸 쪽: native(Iris가 공급자 응답에서 셈) 또는 CLI 실행기 이름. */
  source: string;
  /** 쓴 양의 두 몫: 마지막 요청의 입력 · 그 답. 나눔을 모르는 옛 대화 · 알 수 없음이면 null. */
  prompt: number | null;
  output: number | null;
  /** 범주별 어림(native만). CLI 실행기는 빈 목록. */
  parts: ContextPart[];
}

export const PART_LABELS: Record<ContextPartKey, string> = {
  system: '시스템 프롬프트',
  tools: '도구 정의',
  memory: '기억과 스킬',
  conversation: '대화 글',
  tool_results: '도구 결과',
  files: '붙인 파일',
};

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** 자동 요약 문턱(토큰). loop가 `쓴 양 > compactThreshold(window)`로 견준다. */
export const compactThreshold = (window: number): number => window * COMPACT_RATIO;

/**
 * 대화 하나의 창 사용 내역. state는 대화 상태(sessions.state).
 * - native: last_input_tokens(합계) · last_prompt_tokens · last_output_tokens. 나눔이 없는 옛 대화는 합계만.
 * - CLI 실행기: 그 실행기가 마지막 요청 하나의 값을 알려 줘 context_source가 그 실행기일 때만 known.
 */
export function contextUsage(input: { runner: string; contextWindow: number | null | undefined; windowSource?: WindowSource; state: Record<string, unknown>; parts?: ContextPart[] }): ContextUsage {
  const window = input.contextWindow ?? DEFAULT_CONTEXT_WINDOW;
  // 출처를 주지 않으면 지금 동작 그대로: 값이 있으면 프로필 지정, 없으면 가정.
  const window_source: WindowSource = input.windowSource ?? (input.contextWindow != null ? 'profile' : 'assumed');
  const st = input.state ?? {};
  const prompt = num(st.last_prompt_tokens);
  const output = num(st.last_output_tokens);
  const pct = (used: number) => Math.round((used / window) * 1000) / 10;
  if (input.runner === 'native') {
    const split = prompt != null && output != null;
    const used = split ? prompt + output : (num(st.last_input_tokens) ?? 0);
    return { window, window_source, used, percent: pct(used), compactAt: compactThreshold(window), known: true, source: 'native', prompt: split ? prompt : null, output: split ? output : null, parts: input.parts ?? [] };
  }
  if (st.context_source === input.runner && prompt != null && output != null) {
    const used = prompt + output;
    return { window, window_source, used, percent: pct(used), compactAt: null, known: true, source: input.runner, prompt, output, parts: [] };
  }
  return { window, window_source, used: null, percent: null, compactAt: null, known: false, source: input.runner, prompt: null, output: null, parts: [] };
}

/** 쓴 양이 자동 요약 문턱의 몇 % 단계에 있는지. 문턱을 모르면 0. */
export function warnStage(used: number, compactAt: number | null): WarnStage {
  if (!compactAt || compactAt <= 0) return 0;
  let stage: WarnStage = 0;
  for (const s of WARN_STAGES) if (used >= (compactAt * s) / 100) stage = s;
  return stage;
}

/** 경고 한 줄(화면용 — 모델에게 가는 글에는 넣지 않는다). percent는 창 대비. */
export const warnLine = (stage: number, percent: number): string =>
  `컨텍스트 창이 자동 요약 문턱의 ${stage}%에 닿았습니다(지금 창의 ${percent}%). 문턱(창의 ${COMPACT_RATIO * 100}%)을 넘으면 다음 요청 전에 앞부분을 요약합니다.`;

const fmt = (n: number): string => Math.round(n).toLocaleString('en-US');

/** 글자 수 어림: 이 값은 실제 토큰과 다를 수 있다. */
export const CHARS_PER_TOKEN = 3;
/** 이미지 한 장의 어림(토큰). */
export const IMAGE_TOKENS = 1600;
const est = (chars: number): number => Math.ceil(chars / CHARS_PER_TOKEN);

/** 시스템 프롬프트 가운데 기억과 스킬로 셀 절의 머리. */
const MEMORY_HEADS = ['## 지침 (이전', '## 최근 작업 일지', '## 스킬'];
const ATTACH_RE = /<첨부 파일>[\s\S]*?<\/첨부 파일>|<첨부 내용 [^>]*>[\s\S]*?<\/첨부 내용>/g;

const blockText = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (x && typeof x === 'object' ? String((x as Record<string, unknown>).text ?? '') : '')).join('\n') : '');

/**
 * native 대화의 범주별 어림. 글자 수 ÷ CHARS_PER_TOKEN, 이미지는 장당 IMAGE_TOKENS. 모두 estimated.
 * system: 대화의 시스템 글, toolSpecs: 모델에 내주는 도구 정의(JSON으로 센다), messages: 모델에 가는(활성) 메시지.
 */
export function estimateParts(input: { system: string; toolSpecs: unknown[]; messages: { role: string; content: unknown }[] }): ContextPart[] {
  const chars: Record<ContextPartKey, number> = { system: 0, tools: 0, memory: 0, conversation: 0, tool_results: 0, files: 0 };
  let images = 0;
  for (const sec of (input.system ?? '').split(/(?=^## )/m)) {
    if (MEMORY_HEADS.some((h) => sec.startsWith(h))) chars.memory += sec.length;
    else chars.system += sec.length;
  }
  chars.tools = input.toolSpecs.length ? JSON.stringify(input.toolSpecs).length : 0;
  for (const m of input.messages) {
    const blocks = Array.isArray(m.content) ? (m.content as Record<string, unknown>[]) : [];
    for (const b of blocks) {
      if (b.type === 'text') {
        const t = String(b.text ?? '');
        const attached = (t.match(ATTACH_RE) ?? []).reduce((a, x) => a + x.length, 0);
        chars.files += attached;
        chars.conversation += t.length - attached;
      } else if (b.type === 'image') images++;
      else if (b.type === 'tool_result') chars.tool_results += blockText(b.content).length;
      else if (b.type === 'tool_use') chars.conversation += JSON.stringify(b.input ?? {}).length + String(b.name ?? '').length;
      else if (b.type === 'thinking') chars.conversation += String(b.thinking ?? '').length;
    }
  }
  return (Object.keys(PART_LABELS) as ContextPartKey[]).map((key) => ({
    key, label: PART_LABELS[key], tokens: est(chars[key]) + (key === 'files' ? images * IMAGE_TOKENS : 0), estimated: true,
  }));
}

/** /context의 한글 줄들. CLI(iris chat)와 웹이 같이 쓴다. */
export function contextLines(u: ContextUsage): string[] {
  const lines: string[] = [];
  const from = u.source === 'native' ? 'Iris가 공급자 응답에서 셈' : `${u.source}가 알려 준 값`;
  // 출처를 모르는 옛 응답(window_source 없음)은 출처 줄을 싣지 않는다. CLI 대화의 창 크기는 그 CLI가 다루므로 싣지 않는다.
  const sourceLines = () => {
    if (u.source !== 'native' || !u.window_source || !(WINDOW_SOURCES as readonly string[]).includes(u.window_source)) return;
    lines.push(windowSourceLine(u.window_source));
    if (u.window_source === 'assumed') lines.push(assumedWindowNotice(u.window));
  };
  if (!u.known || u.used == null) {
    // 쓴 양을 모르면 창 크기도 쓰이지 않아 출처를 싣지 않는다.
    lines.push(`창 사용량: 알 수 없음 — ${u.source} 실행기는 마지막 요청 하나의 크기를 알려 주지 않습니다(차례 합계는 창에 찬 양이 아니라 쓰지 않습니다).`);
  } else if (u.source === 'native' && u.used === 0 && u.prompt == null) {
    lines.push(`창 ${fmt(u.window)}토큰 · 아직 모델에 보낸 요청이 없거나 요약 직후입니다.`);
    sourceLines();
  } else {
    lines.push(`창 ${fmt(u.window)}토큰 중 ${fmt(u.used)} 사용 (${u.percent}%)`);
    sourceLines();
    lines.push(u.prompt != null && u.output != null
      ? `쓴 양 ${fmt(u.used)} = 마지막 요청 입력 ${fmt(u.prompt)} + 그 답 ${fmt(u.output)} (${from})`
      : `쓴 양 ${fmt(u.used)} (마지막 요청 입력과 그 답의 합계 — 입력 · 답 나눔은 다음 답부터)`);
  }
  if (u.compactAt != null) lines.push(`자동 요약 문턱 ${fmt(u.compactAt)} (창의 ${COMPACT_RATIO * 100}%) — 넘으면 다음 요청 전에 앞부분을 요약합니다.`);
  else lines.push(`자동 요약: ${u.source} CLI가 스스로 줄입니다(Iris는 그 문턱을 모릅니다).`);
  if (u.parts.length) {
    lines.push(`범주별 어림 (글자 수로 어림한 값 — 실제 토큰과 다르며 위 사용량과 합이 맞지 않을 수 있습니다):`);
    for (const p of u.parts) lines.push(`- ${p.label} ~${fmt(p.tokens)}${p.estimated ? '' : ' (실제 값)'}`);
  } else if (u.source !== 'native') lines.push('범주별 내역: 알 수 없음');
  return lines;
}
