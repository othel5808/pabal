// 실행의 토큰 사용량을 CLI 결과 줄에서 읽는다. 줄을 JSON으로 풀어 정해진 자리만 본다(정규식으로 세지 않는다 —
// 같은 블록이 한 줄에 여러 번 실릴 수 있다). 알려 주지 않으면 null(0으로 채우지 않는다).
import type { RunUsage } from './runners/types.ts';

const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function addUsage(a: RunUsage | null, b: RunUsage | null): RunUsage | null {
  if (!a) return b;
  if (!b) return a;
  return { input: a.input + b.input, cacheWrite: a.cacheWrite + b.cacheWrite, cacheRead: a.cacheRead + b.cacheRead, output: a.output + b.output };
}

/** Claude Code의 `"type":"result"` 줄. 최상위 modelUsage만 보고, 모델이 여럿이면 더한다. */
export function claudeResultUsage(ev: any): RunUsage | null {
  if (ev?.type !== 'result') return null;
  const mu = ev.modelUsage;
  if (!mu || typeof mu !== 'object') return null;
  let out: RunUsage | null = null;
  for (const m of Object.values(mu) as any[]) {
    if (!m || typeof m !== 'object') continue;
    out = addUsage(out, { input: n(m.inputTokens), cacheWrite: n(m.cacheCreationInputTokens), cacheRead: n(m.cacheReadInputTokens), output: n(m.outputTokens) });
  }
  return out;
}

/** Codex의 `"type":"turn.completed"` 줄. input_tokens는 캐시된 것을 포함하므로 새 입력은 그 차이다. */
export function codexTurnUsage(ev: any): RunUsage | null {
  if (ev?.type !== 'turn.completed') return null;
  const u = ev.usage;
  if (!u || typeof u !== 'object') return null;
  const cached = n(u.cached_input_tokens);
  return { input: Math.max(0, n(u.input_tokens) - cached), cacheWrite: n(u.cache_write_input_tokens), cacheRead: cached, output: n(u.output_tokens) };
}

/** 실행 로그 글 전체에서 사용량을 모은다. Claude의 결과 줄은 마지막 것, Codex의 턴 줄은 모두 더한다. */
export function usageFromLog(text: string): RunUsage | null {
  let claude: RunUsage | null = null;
  let codex: RunUsage | null = null;
  for (const line of text.split('\n')) {
    if (!line.startsWith('{')) continue;
    let ev: any;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    claude = claudeResultUsage(ev) ?? claude;
    codex = addUsage(codex, codexTurnUsage(ev));
  }
  return claude ?? codex;
}
