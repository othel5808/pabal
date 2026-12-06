import type { Row } from '../../core/db.ts';
import { ProviderError, type Block, type ModelRequest, type ModelResponse, type Provider } from '../types.ts';
import { anthropicProvider } from './anthropic.ts';
import { openaiProvider } from './openai.ts';

/**
 * 시험용 공급자. 대본(응답 배열)을 순서대로 돌려준다. 대본 항목:
 *   { text?, tools?: [{name, input}], error?: 'rate_limit'|'auth'|'overflow'|'overloaded', reset?: ms, stop?: 'refusal'|'max_tokens',
 *     delay?: 답 전 대기 ms, hold?: 글 조각(onText)을 보낸 뒤 응답을 끝내기까지 대기 ms, wait?: () => Promise — 시험이 넣는 문(풀릴 때까지 답하지 않음) }
 * 대본은 계정 메모(note)의 JSON이거나, 시험이 직접 넣은 것이다. 계정마다 따로 센다.
 */
export const fakeScripts = new Map<string, { steps: Row[]; i: number; seen: ModelRequest[] }>();

export function setFakeScript(accountId: string, steps: Row[]): { seen: ModelRequest[] } {
  const s = { steps, i: 0, seen: [] as ModelRequest[] };
  fakeScripts.set(accountId, s);
  return s;
}

function fakeProvider(account: Row): Provider {
  return {
    async complete(req: ModelRequest): Promise<ModelResponse> {
      let s = fakeScripts.get(account.id);
      if (!s) {
        let steps: Row[] = [{ text: '(fake) 알겠습니다.' }];
        try {
          const parsed = JSON.parse(account.note ?? '');
          if (Array.isArray(parsed)) steps = parsed;
        } catch {}
        s = setFakeScript(account.id, steps) as { steps: Row[]; i: number; seen: ModelRequest[] };
      }
      s.seen.push({ ...req, messages: structuredClone(req.messages), signal: undefined, onText: undefined });
      const step = s.steps[Math.min(s.i, s.steps.length - 1)] ?? {};
      s.i++;
      // 시험이 상태로 순서를 맞출 때: 이 항목에 닿으면 wait()를 부르고 그 약속이 풀릴 때까지 답하지 않는다.
      if (typeof step.wait === 'function') await step.wait();
      if (step.delay) await new Promise<void>((res) => { const t = setTimeout(res, step.delay); req.signal?.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true }); });
      if (req.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      if (step.error) throw new ProviderError(step.error, `${step.error} (fake)`, { releaseAt: step.reset !== undefined ? Date.now() + step.reset : null });
      const content: Block[] = [];
      if (step.text) {
        content.push({ type: 'text', text: step.text });
        req.onText?.(step.text);
        if (step.hold) await new Promise<void>((res) => { const t = setTimeout(res, step.hold); req.signal?.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true }); });
      }
      // 대본이 블록을 그대로 줄 수도 있다(공급자 쪽 도구의 결과 블록 등).
      if (Array.isArray(step.blocks)) content.push(...(step.blocks as Block[]));
      (step.tools ?? []).forEach((t: Row, k: number) => content.push({ type: 'tool_use', id: t.id ?? `tu_${s!.i}_${k}`, name: t.name, input: t.input ?? {} }));
      const inputTokens = step.input_tokens ?? Math.ceil(JSON.stringify(req.messages).length / 4);
      return {
        content,
        stopReason: step.stop ?? (step.tools?.length ? 'tool_use' : 'end_turn'),
        model: req.model,
        usage: { input: inputTokens, output: step.output_tokens ?? 10, cacheRead: step.cache_read ?? 0, cacheWrite: step.cache_write ?? 0 },
      };
    },
  };
}

const cache = new Map<string, Provider>();

/** 계정에 맞는 공급자 클라이언트. 계정 설정이 바뀌면 새로 만든다. */
export function providerFor(account: Row): Provider {
  const key = `${account.id}:${account.provider}:${account.base_url ?? ''}:${account.key_env ?? ''}:${account.updated_at}`;
  let p = cache.get(key);
  if (!p) {
    if (account.provider === 'anthropic') p = anthropicProvider(account);
    else if (account.provider === 'openai') p = openaiProvider(account);
    else if (account.provider === 'fake') p = fakeProvider(account);
    else throw new ProviderError('error', `계정 "${account.name}"에 공급자가 지정돼 있지 않습니다(native 실행기 계정이 아님).`);
    cache.set(key, p);
  }
  return p;
}
