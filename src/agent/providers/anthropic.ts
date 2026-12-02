// Anthropic Messages API 공급자. 공식 SDK를 쓴다.
// - 스트리밍으로 받고 finalMessage()로 완성본을 얻는다.
// - 시스템 프롬프트와 도구 목록은 세션 동안 바뀌지 않게 넘겨 캐시 앞부분을 안정시킨다.
// - 응답 블록(생각 블록 포함)은 손대지 않고 그대로 돌려준다.
import Anthropic from '@anthropic-ai/sdk';
import type { Row } from '../../core/db.ts';
import { ProviderError, type Block, type ModelRequest, type ModelResponse, type Msg, type Provider, type StopReason } from '../types.ts';
import { imageLabel, isImageRef, readImageBase64 } from '../../core/attachments.ts';

/** 저장된 이미지 블록(파일 위치)을 보낼 때 읽어 이 API의 이미지 블록으로 바꾼다. 나머지 블록은 손대지 않는다. */
export function toAnthropicMessages(messages: Msg[]): Row[] {
  return messages.map((m) => ({
    role: m.role,
    content: m.content.map((b) => {
      if (!isImageRef(b as Row)) return b;
      const data = readImageBase64(b as Row);
      return data ? { type: 'image', source: { type: 'base64', media_type: (b as Row).media_type, data } } : { type: 'text', text: `${imageLabel(b as Row)} (파일이 없어져 보내지 못함)` };
    }),
  }));
}

/** 거절 시 서버가 다른 모델로 이어받게 하는 기능을 쓰는 모델. 이어받으면 응답에 기록이 남고, 하네스가 그것을 이벤트로 남긴다. */
const FALLBACK_MODELS = /^claude-(fable|mythos|opus-5|sonnet-5-5)/;

export function anthropicProvider(account: Row): Provider {
  const apiKey = account.key_env ? process.env[account.key_env] : undefined;
  if (account.key_env && !apiKey) {
    return { complete: async () => { throw new ProviderError('auth', `환경 변수 ${account.key_env} 가 비어 있습니다. 계정 "${account.name}"의 키를 이 셸에 설정하세요.`); } };
  }
  // 키 환경 변수를 지정하지 않으면 SDK의 기본 자격증명 순서(ANTHROPIC_API_KEY → ant auth login 프로필 …)를 따른다.
  const client = new Anthropic({ ...(apiKey ? { apiKey } : {}), ...(account.base_url ? { baseURL: account.base_url } : {}), maxRetries: 0 });

  return {
    async complete(req: ModelRequest): Promise<ModelResponse> {
      const tools = req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema, eager_input_streaming: true }));
      const base = {
        model: req.model,
        max_tokens: req.maxTokens,
        system: [{ type: 'text' as const, text: req.system, cache_control: { type: 'ephemeral' as const } }],
        // 마지막 블록까지 자동으로 캐시한다. 대화가 길어져도 앞부분은 다시 계산하지 않는다.
        cache_control: { type: 'ephemeral' as const },
        messages: toAnthropicMessages(req.messages) as unknown as Anthropic.MessageParam[],
        // 공급자 쪽 도구는 정의를 그대로 넘긴다(입력 스트리밍 옵션은 우리 도구에만 붙인다).
        ...(tools.length || req.serverTools?.length ? { tools: [...tools, ...(req.serverTools ?? [])] as Anthropic.ToolUnion[] } : {}),
        thinking: { type: 'adaptive' as const, display: 'summarized' as const },
        ...(req.effort ? { output_config: { effort: req.effort as 'low' | 'medium' | 'high' | 'xhigh' | 'max' } } : {}),
      };
      try {
        const onText = (delta: string) => req.onText?.(delta);
        const send = async (messages: Anthropic.MessageParam[]): Promise<Anthropic.Message> => {
          if (FALLBACK_MODELS.test(req.model) && !account.base_url) {
            const stream = client.beta.messages.stream(
              { ...base, messages: messages as unknown as Anthropic.Beta.BetaMessageParam[], betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' },
              { signal: req.signal },
            );
            stream.on('text', onText);
            return (await stream.finalMessage()) as unknown as Anthropic.Message;
          }
          const stream = client.messages.stream({ ...base, messages }, { signal: req.signal });
          stream.on('text', onText);
          return stream.finalMessage();
        };
        let message = await send(base.messages);
        // 공급자 쪽 도구(내장 검색)의 반복이 길어지면 중간에 돌려준다(pause_turn). 받은 응답을 그대로 붙여 다시 보내면 이어서 한다.
        // "계속해"라는 사용자 메시지를 더하지 않는다.
        for (let n = 0; message.stop_reason === 'pause_turn' && n < 3; n++) {
          const next = await send([...base.messages, { role: 'assistant', content: message.content as unknown as Anthropic.ContentBlockParam[] }]);
          const u0 = message.usage as unknown as Row;
          const u1 = next.usage as unknown as Row;
          for (const k of ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens']) u1[k] = (u1[k] ?? 0) + (u0[k] ?? 0);
          message = { ...next, content: [...message.content, ...next.content] } as Anthropic.Message;
        }
        const notes: string[] = [];
        for (const b of message.content as unknown as Row[]) {
          if (b.type === 'fallback') notes.push(`모델 넘김: ${b.from?.model ?? '?'}가 거절해 ${b.to?.model ?? '?'}가 이어받음`);
        }
        if (message.model && message.model !== req.model) notes.push(`응답 모델 ${message.model} (요청 ${req.model})`);
        const details = (message as unknown as Row).stop_details;
        if (message.stop_reason === 'refusal') notes.push(`모델이 요청을 거절함${details?.category ? ` (분류: ${details.category})` : ''}${details?.explanation ? `: ${details.explanation}` : ''}`);
        const u = message.usage as unknown as Row;
        return {
          content: message.content as unknown as Block[],
          stopReason: mapStop(message.stop_reason),
          model: message.model,
          usage: { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 },
          notes,
        };
      } catch (e) {
        throw mapError(e);
      }
    },
  };
}

function mapStop(r: string | null): StopReason {
  if (r === 'end_turn' || r === 'stop_sequence') return 'end_turn';
  if (r === 'tool_use') return 'tool_use';
  if (r === 'max_tokens' || r === 'model_context_window_exceeded') return 'max_tokens';
  if (r === 'refusal') return 'refusal';
  return 'other';
}

function retryAfter(headers: unknown): number | null {
  const h = headers as { get?: (k: string) => string | null } | undefined;
  const v = h?.get?.('retry-after');
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? Date.now() + n * 1000 : null;
}

/** SDK의 예외 종류로 오류를 나눈다(문자열 비교가 아니라 타입으로). */
function mapError(e: unknown): Error {
  if (e instanceof ProviderError) return e;
  if (e instanceof Anthropic.APIUserAbortError) return e;
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return new ProviderError('auth', e.message, { status: e.status });
  if (e instanceof Anthropic.RateLimitError) return new ProviderError('rate_limit', e.message, { status: 429, releaseAt: retryAfter(e.headers) });
  if (e instanceof Anthropic.BadRequestError) {
    // 400의 종류는 타입으로 더 나뉘지 않아 본문의 오류 문구를 본다.
    return new ProviderError(/prompt is too long|context window|too many tokens/i.test(e.message) ? 'overflow' : 'bad_request', e.message, { status: 400 });
  }
  if (e instanceof Anthropic.APIConnectionError) return new ProviderError('network', e.message);
  if (e instanceof Anthropic.APIError) return new ProviderError(e.status && e.status >= 500 ? 'overloaded' : 'error', e.message, { status: e.status ?? null });
  if (e instanceof Error && e.name === 'AbortError') return e;
  // 자격증명이 아예 없으면 SDK가 요청 전에 일반 오류를 던진다. 인증 문제로 알린다.
  if (e instanceof Error && /Could not resolve authentication method/i.test(e.message)) return new ProviderError('auth', 'Anthropic 자격증명이 없습니다. ANTHROPIC_API_KEY를 설정하거나(`--key-env`로 다른 변수 지정 가능) `ant auth login`으로 로그인하세요.');
  // 도구 입력 JSON이 깨졌거나 스트림이 중간에 끊긴 경우 — 같은 요청을 다시 보낼 만하다.
  return new ProviderError('network', e instanceof Error ? e.message : String(e));
}
