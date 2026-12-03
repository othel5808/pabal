// 실행 로그를 사람이 읽을 수 있게 바꾼다. 원본(CLI가 낸 JSON 줄)은 파일에 그대로 두고, 보여 줄 때만 바꾼다.
import { toolBrief } from './runners/types.ts';
import { claudeResultUsage } from './tokens.ts';
import { fmtTokens } from '../core/util.ts';
import { COST_NOTE } from '../core/usage.ts';

function clipBlock(text: string, lines: number, chars: number): string {
  const all = text.split('\n');
  const head = all.slice(0, lines).join('\n    ').slice(0, chars);
  return all.length > lines || text.length > chars ? `${head} …` : head;
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => (typeof c?.text === 'string' ? c.text : '')).join('\n');
  return '';
}

/** JSON 줄 하나를 읽을 수 있는 글로. 보여 줄 것이 없는 줄은 null. JSON이 아닌 줄은 그대로 돌려준다. */
export function readableLine(line: string): string | null {
  if (!line.startsWith('{')) return line;
  let ev: any;
  try {
    ev = JSON.parse(line);
  } catch {
    return null; // 잘린 줄
  }
  // Claude Code
  if (ev.type === 'system' && ev.subtype === 'init') return `[시작] 모델 ${ev.model ?? '?'} · 승인 방식 ${ev.permissionMode ?? '?'}`;
  if (ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
    const out: string[] = [];
    for (const c of ev.message.content) {
      if (c.type === 'text' && c.text?.trim()) out.push(`\n[에이전트] ${c.text.trim()}`);
      else if (c.type === 'tool_use') out.push(`  ⏺ ${toolBrief(String(c.name), c.input)}`);
    }
    return out.length ? out.join('\n') : null;
  }
  if (ev.type === 'user' && Array.isArray(ev.message?.content)) {
    const out: string[] = [];
    for (const c of ev.message.content) {
      if (c.type !== 'tool_result') continue;
      const text = resultText(c.content).trim();
      out.push(`  ${c.is_error ? '✗' : '✓'} ${text ? clipBlock(text, 8, 700) : '(출력 없음)'}`);
    }
    return out.length ? out.join('\n') : null;
  }
  if (ev.type === 'result' && 'subtype' in ev) {
    const cost = typeof ev.total_cost_usd === 'number' ? ` · 환산 비용 $${ev.total_cost_usd.toFixed(2)} (${COST_NOTE})` : '';
    const u = claudeResultUsage(ev);
    const tok = u ? ` · 토큰: 새 입력 ${fmtTokens(u.input)} · 캐시 쓰기 ${fmtTokens(u.cacheWrite)} · 캐시 읽기 ${fmtTokens(u.cacheRead)} · 출력 ${fmtTokens(u.output)}` : '';
    return `\n[끝] ${ev.is_error ? `오류(${ev.subtype})` : '정상 종료'} · 모델 호출 ${ev.num_turns ?? '?'}번${cost}${tok}`;
  }
  // Antigravity CLI
  const su = ev.step_update;
  if (su) {
    if (su.step_type === 'tool' && su.state === 'ACTIVE') return `  ⏺ ${toolBrief(String(su.tool_name ?? '도구'), su.tool_info?.parameters)}`;
    return null; // 글자 조각은 마지막 result에 모여 나온다
  }
  if (ev.event === 'result' && ev.result) return `\n[에이전트] ${String(ev.result.response ?? '').trim()}\n\n[끝] ${ev.result.status ?? ''}`;
  // Codex CLI
  if (ev.type === 'item.completed' && ev.item) {
    if (ev.item.type === 'agent_message') return `\n[에이전트] ${String(ev.item.text ?? '').trim()}`;
    if (ev.item.type === 'command_execution') return `  ⏺ ${String(ev.item.command ?? '')}\n  ${ev.item.exit_code === 0 ? '✓' : '✗'} ${clipBlock(String(ev.item.aggregated_output ?? '').trim(), 8, 700)}`;
    if (ev.item.type === 'error') return `  ✗ ${String(ev.item.message ?? '')}`;
    return ev.item.type === 'reasoning' ? null : `  ⏺ ${toolBrief(String(ev.item.type), ev.item)}`;
  }
  if (ev.type === 'error' && ev.message) return `  ✗ ${String(ev.message)}`;
  return null;
}

/** 로그 글 전체를 읽을 수 있는 글로. skipFirst면 첫 줄은 잘렸을 수 있으니 버린다. */
export function readableLog(text: string, skipFirst = false): string {
  const lines = text.split('\n');
  if (skipFirst) lines.shift();
  const out: string[] = [];
  for (const l of lines) {
    const r = readableLine(l);
    if (r !== null && r !== '') out.push(r);
  }
  return out.join('\n').trim();
}
