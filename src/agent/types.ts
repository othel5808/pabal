// 하네스 안에서 쓰는 공급자 중립 메시지 형식. 블록 모양은 Anthropic Messages API를 따른다.
// 공급자가 돌려준 블록(생각 블록의 서명 포함)은 손대지 않고 그대로 저장·재전송한다.

export interface TextBlock { type: 'text'; text: string }
export interface ThinkingBlock { type: 'thinking'; thinking: string; signature?: string; [k: string]: unknown }
export interface ToolUseBlock { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
export interface ToolResultBlock { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean }
/** 공급자 고유 블록(redacted_thinking, fallback 등). 내용을 해석하지 않고 그대로 돌려보낸다. */
export interface OpaqueBlock { type: string; [k: string]: unknown }
export type Block = TextBlock | ThinkingBlock | ToolUseBlock | ToolResultBlock | OpaqueBlock;

export interface Msg {
  role: 'user' | 'assistant';
  content: Block[];
}

export interface ToolSpec {
  name: string;
  description: string;
  input_schema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
}

export interface ModelRequest {
  model: string;
  /** 세션 동안 바뀌지 않는 시스템 프롬프트(캐시되는 앞부분). */
  system: string;
  messages: Msg[];
  tools: ToolSpec[];
  maxTokens: number;
  effort?: string | null;
  signal?: AbortSignal;
  onText?: (delta: string) => void;
  /** 공급자 쪽에서 실행되는 도구(내장 웹 검색 등). 하네스가 실행하지 않고, 결과 블록이 응답에 함께 온다. */
  serverTools?: Record<string, unknown>[];
}

export type StopReason = 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' | 'other';

export interface ModelResponse {
  content: Block[];
  stopReason: StopReason;
  /** 실제로 응답한 모델(공급자가 다른 모델로 넘겼으면 요청과 다르다). */
  model: string;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
  /** 공급자가 알려 준 부가 사실(거절 사유, 모델 넘김 등). 기록에 남긴다. */
  notes?: string[];
  /** 공급자가 응답 머리말로 알려 준 한도(남은 요청·토큰, 리셋까지 남은 시간). 알려 주지 않으면 없다. */
  limits?: RateLimits;
}

export interface RateLimits {
  requests_limit?: number; requests_remaining?: number; requests_reset?: string;
  tokens_limit?: number; tokens_remaining?: number; tokens_reset?: string;
}

export type ProviderErrorClass = 'rate_limit' | 'auth' | 'overflow' | 'overloaded' | 'network' | 'bad_request' | 'error';

/** 공급자 오류를 종류로 나눈다. 한도·인증·넘침·일시 장애를 서로 다르게 다루기 위해서다(H-12). */
export class ProviderError extends Error {
  cls: ProviderErrorClass;
  status: number | null;
  /** 한도 해제 시각(알 수 있을 때). */
  releaseAt: number | null;
  constructor(cls: ProviderErrorClass, message: string, opts: { status?: number | null; releaseAt?: number | null } = {}) {
    super(message);
    this.cls = cls;
    this.status = opts.status ?? null;
    this.releaseAt = opts.releaseAt ?? null;
  }
}

export interface Provider {
  complete(req: ModelRequest): Promise<ModelResponse>;
}

export const isToolUse = (b: Block): b is ToolUseBlock => b.type === 'tool_use';
export const isToolResult = (b: Block): b is ToolResultBlock => b.type === 'tool_result';
export const isText = (b: Block): b is TextBlock => b.type === 'text';

export function textOf(content: Block[]): string {
  return content.filter(isText).map((b) => b.text).join('\n').trim();
}
