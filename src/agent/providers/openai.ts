// OpenAI 호환 Chat Completions 공급자: OpenAI, Ollama, LM Studio, OpenRouter, vLLM 등 Claude가 아닌 모델용.
// 하네스의 블록 형식을 이 규격의 메시지로 바꿔 보내고, 스트림 조각을 다시 블록으로 모은다.
import type { Row } from '../../core/db.ts';
import { ProviderError, type Block, type ModelRequest, type ModelResponse, type Msg, type Provider, type RateLimits, type StopReason } from '../types.ts';
import { imageLabel, isImageRef, readImageBase64 } from '../../core/attachments.ts';

/** images=false면 이미지를 자리 표시 글로 바꿔 보낸다(이미지를 받지 못하는 모델). */
export function toWire(system: string, messages: Msg[], images = true): Row[] {
  const out: Row[] = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'user') {
      const results = m.content.filter((b) => b.type === 'tool_result') as Row[];
      for (const r of results) out.push({ role: 'tool', tool_call_id: r.tool_use_id, content: r.is_error ? `[오류] ${r.content}` : r.content });
      const text = m.content.filter((b) => b.type === 'text').map((b) => (b as Row).text).join('\n');
      const imgs = (m.content as Row[]).filter((b) => isImageRef(b));
      if (imgs.length) {
        // 이미지가 있으면 내용을 조각 배열로 보낸다(글 + 이미지 주소). 이미지는 보낼 때 파일에서 읽는다.
        const parts: Row[] = text ? [{ type: 'text', text }] : [];
        for (const b of imgs) {
          const data = images ? readImageBase64(b) : null;
          if (data) parts.push({ type: 'image_url', image_url: { url: `data:${b.media_type};base64,${data}` } });
          else parts.push({ type: 'text', text: `${imageLabel(b)} (${images ? '파일이 없어져 보내지 못함' : '이 모델은 이미지를 받지 못해 보내지 않음'})` });
        }
        out.push({ role: 'user', content: parts });
      } else if (text) out.push({ role: 'user', content: text });
    } else {
      const text = m.content.filter((b) => b.type === 'text').map((b) => (b as Row).text).join('\n');
      const calls = (m.content.filter((b) => b.type === 'tool_use') as Row[]).map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }));
      // 생각 블록은 이 규격에 자리가 없어 보내지 않는다.
      if (text || calls.length) out.push({ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
    }
  }
  return out;
}

export function openaiProvider(account: Row): Provider {
  const base = String(account.base_url).replace(/\/+$/, '');
  return {
    async complete(req: ModelRequest): Promise<ModelResponse> {
      if (req.serverTools?.length) throw new ProviderError('bad_request', `계정 "${account.name}"의 공급자에는 내장 웹 검색이 없습니다.`);
      const key = account.key_env ? process.env[account.key_env] : undefined;
      if (account.key_env && !key) throw new ProviderError('auth', `환경 변수 ${account.key_env} 가 비어 있습니다. 계정 "${account.name}"의 키를 이 셸에 설정하세요.`);
      const hasImages = req.messages.some((m) => (m.content as Row[]).some((b) => isImageRef(b)));
      const notes: string[] = [];
      const post = async (images: boolean): Promise<Response> => {
        const body = {
          model: req.model,
          messages: toWire(req.system, req.messages, images),
          ...(req.tools.length ? { tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } })) } : {}),
          max_tokens: req.maxTokens,
          stream: true,
          stream_options: { include_usage: true },
        };
        try {
          return await fetch(`${base}/chat/completions`, {
            method: 'POST', signal: req.signal,
            headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
            body: JSON.stringify(body),
          });
        } catch (e) {
          if ((e as Error).name === 'AbortError') throw e;
          throw new ProviderError('network', `${base} 에 연결하지 못했습니다: ${(e as Error).message}`);
        }
      };
      let res = await post(true);
      // 이미지를 받지 못하는 모델이면 400으로 거절한다. 대화가 거기서 막히지 않게 이미지를 자리 표시 글로 바꿔 한 번 더 보낸다.
      if (res.status === 400 && hasImages) {
        const why = (await res.text().catch(() => '')).slice(0, 200);
        res = await post(false);
        if (res.ok) notes.push(`모델 ${req.model}이(가) 이미지를 받지 못해 이미지 없이 보냈습니다${why ? ` (${why.replace(/\s+/g, ' ')})` : ''}`);
      }
      if (!res.ok) {
        const text = (await res.text().catch(() => '')).slice(0, 600);
        const ra = Number(res.headers.get('retry-after'));
        if (res.status === 401 || res.status === 403) throw new ProviderError('auth', text || `HTTP ${res.status}`, { status: res.status });
        if (res.status === 429) throw new ProviderError('rate_limit', text || 'HTTP 429', { status: 429, releaseAt: Number.isFinite(ra) && ra > 0 ? Date.now() + ra * 1000 : null });
        if (res.status >= 500) throw new ProviderError('overloaded', text || `HTTP ${res.status}`, { status: res.status });
        if (/context length|context window|maximum context|too many tokens|exceeds the .*limit/i.test(text)) throw new ProviderError('overflow', text, { status: res.status });
        throw new ProviderError('bad_request', text || `HTTP ${res.status}`, { status: res.status });
      }

      // OpenAI·OpenRouter 등은 남은 한도를 응답 머리말로 알려 준다. 로컬 모델 서버는 보내지 않는다.
      const hn = (k: string) => { const v = res.headers.get(k); const n = v === null ? NaN : Number(v); return Number.isFinite(n) ? n : undefined; };
      const hs = (k: string) => res.headers.get(k) ?? undefined;
      const lim: RateLimits = {
        requests_limit: hn('x-ratelimit-limit-requests'), requests_remaining: hn('x-ratelimit-remaining-requests'), requests_reset: hs('x-ratelimit-reset-requests'),
        tokens_limit: hn('x-ratelimit-limit-tokens'), tokens_remaining: hn('x-ratelimit-remaining-tokens'), tokens_reset: hs('x-ratelimit-reset-tokens'),
      };
      const limits = Object.values(lim).some((v) => v !== undefined) ? (JSON.parse(JSON.stringify(lim)) as RateLimits) : null;

      let text = '';
      let finish: string | null = null;
      let model = req.model;
      const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
      const calls = new Map<number, { id: string; name: string; args: string }>();
      const decoder = new TextDecoder();
      let buf = '';
      const handle = (line: string) => {
        if (!line.startsWith('data:')) return;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') return;
        let j: Row;
        try {
          j = JSON.parse(data);
        } catch {
          return;
        }
        if (j.error) throw new ProviderError('error', typeof j.error === 'string' ? j.error : (j.error.message ?? JSON.stringify(j.error)));
        if (j.model) model = j.model;
        if (j.usage) {
          usage.input = j.usage.prompt_tokens ?? usage.input;
          usage.output = j.usage.completion_tokens ?? usage.output;
          usage.cacheRead = j.usage.prompt_tokens_details?.cached_tokens ?? 0;
        }
        const choice = j.choices?.[0];
        if (!choice) return;
        const d = choice.delta ?? {};
        if (typeof d.content === 'string' && d.content) {
          text += d.content;
          req.onText?.(d.content);
        }
        for (const tc of d.tool_calls ?? []) {
          const i = tc.index ?? calls.size;
          const cur = calls.get(i) ?? { id: '', name: '', args: '' };
          if (tc.id) cur.id = tc.id;
          if (tc.function?.name) cur.name += tc.function.name;
          if (typeof tc.function?.arguments === 'string') cur.args += tc.function.arguments;
          calls.set(i, cur);
        }
        if (choice.finish_reason) finish = choice.finish_reason;
      };
      try {
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          buf += decoder.decode(chunk, { stream: true });
          let idx: number;
          while ((idx = buf.indexOf('\n')) >= 0) {
            handle(buf.slice(0, idx).trimEnd());
            buf = buf.slice(idx + 1);
          }
        }
        if (buf.trim()) handle(buf.trim());
      } catch (e) {
        if (e instanceof ProviderError || (e as Error).name === 'AbortError') throw e;
        throw new ProviderError('network', `응답 스트림이 끊겼습니다: ${(e as Error).message}`);
      }

      const content: Block[] = [];
      if (text) content.push({ type: 'text', text });
      let n = 0;
      for (const c of [...calls.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1])) {
        let input: Record<string, unknown>;
        try {
          input = c.args.trim() ? JSON.parse(c.args) : {};
        } catch {
          // 깨진 인자는 실행하지 않고 오류 결과로 돌려보내도록 표시만 한다.
          input = { __invalid_json: c.args };
        }
        content.push({ type: 'tool_use', id: c.id || `call_${Date.now()}_${n++}`, name: c.name, input });
      }
      const hasCalls = content.some((b) => b.type === 'tool_use');
      const stopReason: StopReason = hasCalls ? 'tool_use' : finish === 'length' ? 'max_tokens' : finish === 'content_filter' ? 'refusal' : 'end_turn';
      return { content, stopReason, model, usage, ...(limits ? { limits } : {}), ...(notes.length ? { notes } : {}) };
    },
  };
}
