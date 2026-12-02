// 공급자 어댑터 시험: 실제 API 대신 같은 규격으로 답하는 로컬 서버를 세워 요청 모양·스트림 해석·오류 분류를 확인한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Row } from '../src/core/db.ts';
import { anthropicProvider } from '../src/agent/providers/anthropic.ts';
import { openaiProvider } from '../src/agent/providers/openai.ts';
import { ProviderError, type ModelRequest } from '../src/agent/types.ts';

type Handler = (body: Row, req: IncomingMessage, res: ServerResponse) => void;

async function mock(handler: Handler): Promise<{ url: string; bodies: Row[]; headers: Row[]; close: () => void }> {
  const bodies: Row[] = [];
  const headers: Row[] = [];
  const server = createServer((req, res) => {
    let b = '';
    req.on('data', (d) => (b += d));
    req.on('end', () => {
      const body = b ? JSON.parse(b) : {};
      bodies.push(body);
      headers.push(req.headers);
      handler(body, req, res);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return { url: `http://127.0.0.1:${(server.address() as any).port}`, bodies, headers, close: () => server.close() };
}

const sse = (res: ServerResponse, events: [string | null, Row | string][]) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const [name, data] of events) res.write(`${name ? `event: ${name}\n` : ''}data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`);
  res.end();
};

const REQ: ModelRequest = {
  model: 'claude-opus-5-5', system: '너는 에이전트다.', maxTokens: 1000, effort: 'high',
  messages: [{ role: 'user', content: [{ type: 'text', text: '파일을 만들어줘' }] }],
  tools: [{ name: 'write_file', description: '쓰기', input_schema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } }],
};

const errorOf = async (p: Promise<unknown>): Promise<ProviderError> => {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof ProviderError, `ProviderError가 아님: ${e}`);
    return e;
  }
  throw new Error('오류가 나야 하는데 성공함');
};

test('Anthropic: 요청은 공식 SDK 규격을 따르고(적응형 생각·effort·캐시 표시), 스트림에서 글과 도구 호출을 모은다', async () => {
  const m = await mock((_b, _req, res) =>
    sse(res, [
      ['message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 120, output_tokens: 1, cache_read_input_tokens: 900, cache_creation_input_tokens: 30 } } }],
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '파일을 써야 한다' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig-abc' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 0 }],
      ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '만들' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '겠습니다.' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 1 }],
      ['content_block_start', { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'write_file', input: {} } }],
      ['content_block_delta', { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"path":"a.txt",' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '"content":"안녕"}' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 2 }],
      ['message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 55 } }],
      ['message_stop', { type: 'message_stop' }],
    ]),
  );
  process.env.TEST_ANTHROPIC_KEY = 'sk-test-123';
  try {
    const p = anthropicProvider({ id: 'a', name: 'a', provider: 'anthropic', base_url: m.url, key_env: 'TEST_ANTHROPIC_KEY' });
    const deltas: string[] = [];
    const res = await p.complete({ ...REQ, onText: (d) => deltas.push(d) });

    const body = m.bodies[0]!;
    assert.equal(body.model, 'claude-opus-5-5');
    assert.equal(body.stream, true);
    assert.deepEqual(body.thinking, { type: 'adaptive', display: 'summarized' });
    assert.deepEqual(body.output_config, { effort: 'high' });
    assert.deepEqual(body.system, [{ type: 'text', text: '너는 에이전트다.', cache_control: { type: 'ephemeral' } }]);
    assert.deepEqual(body.cache_control, { type: 'ephemeral' });
    assert.equal(body.tools[0].eager_input_streaming, true);
    for (const k of ['temperature', 'top_p', 'top_k', 'tool_choice', 'fallbacks']) assert.equal(k in body, false, `${k}를 보내지 않는다`);
    assert.ok(m.headers[0]!['x-api-key'] === 'sk-test-123' || m.headers[0]!.authorization === 'Bearer sk-test-123', '지정한 환경 변수의 키로 인증한다');

    assert.deepEqual(deltas, ['만들', '겠습니다.']);
    assert.equal(res.stopReason, 'tool_use');
    assert.deepEqual(res.content.map((b) => b.type), ['thinking', 'text', 'tool_use']);
    assert.equal((res.content[0] as Row).signature, 'sig-abc', '생각 블록은 서명째 그대로 돌려준다');
    assert.deepEqual((res.content[2] as Row).input, { path: 'a.txt', content: '안녕' });
    assert.deepEqual(res.usage, { input: 120, output: 55, cacheRead: 900, cacheWrite: 30 });
  } finally {
    delete process.env.TEST_ANTHROPIC_KEY;
    m.close();
  }
});

test('Anthropic: 대화 기록(도구 결과·생각 블록 포함)을 손대지 않고 다시 보낸다', async () => {
  const m = await mock((_b, _req, res) =>
    sse(res, [
      ['message_start', { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '끝' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 0 }],
      ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } }],
      ['message_stop', { type: 'message_stop' }],
    ]),
  );
  try {
    const history = [
      { role: 'user' as const, content: [{ type: 'text', text: '해줘' }] },
      { role: 'assistant' as const, content: [{ type: 'thinking', thinking: '', signature: 'sig-1' }, { type: 'tool_use', id: 'toolu_9', name: 'write_file', input: { path: 'a', content: 'b' } }] },
      { role: 'user' as const, content: [{ type: 'tool_result', tool_use_id: 'toolu_9', content: '만들었습니다', is_error: false }] },
    ];
    process.env.TEST_ANTHROPIC_KEY = 'sk-test';
    const res = await anthropicProvider({ id: 'a', name: 'a', provider: 'anthropic', base_url: m.url, key_env: 'TEST_ANTHROPIC_KEY' }).complete({ ...REQ, messages: history, effort: null });
    assert.deepEqual(m.bodies[0]!.messages, history);
    assert.equal('output_config' in m.bodies[0]!, false);
    assert.equal(res.stopReason, 'end_turn');
  } finally {
    m.close();
  }
});

test('Anthropic: 오류를 종류로 나눈다 — 인증 / 한도(재시도 시각) / 일시 장애 / 컨텍스트 초과 / 거절', async () => {
  let mode = '401';
  const m = await mock((_b, _req, res) => {
    const err = (status: number, type: string, message: string, headers: Row = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify({ type: 'error', error: { type, message } }));
    };
    if (mode === '401') return err(401, 'authentication_error', 'invalid x-api-key');
    if (mode === '429') return err(429, 'rate_limit_error', 'rate limited', { 'retry-after': '120' });
    if (mode === '529') return err(529, 'overloaded_error', 'Overloaded');
    if (mode === '400') return err(400, 'invalid_request_error', 'prompt is too long: 250000 tokens > 200000 maximum');
    if (mode === '400b') return err(400, 'invalid_request_error', 'messages.0.content: field required');
    sse(res, [
      ['message_start', { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
      ['message_delta', { type: 'message_delta', delta: { stop_reason: 'refusal', stop_sequence: null, stop_details: { type: 'refusal', category: 'cyber', explanation: '정책상 거절' } }, usage: { output_tokens: 1 } }],
      ['message_stop', { type: 'message_stop' }],
    ]);
  });
  try {
    process.env.TEST_ANTHROPIC_KEY = 'sk-test';
    const p = anthropicProvider({ id: 'a', name: 'a', provider: 'anthropic', base_url: m.url, key_env: 'TEST_ANTHROPIC_KEY' });
    assert.equal((await errorOf(p.complete(REQ))).cls, 'auth');
    mode = '429';
    const before = Date.now();
    const rl = await errorOf(p.complete(REQ));
    assert.equal(rl.cls, 'rate_limit');
    assert.ok(rl.releaseAt! >= before + 119_000 && rl.releaseAt! <= Date.now() + 121_000, 'retry-after를 해제 시각으로 읽는다');
    mode = '529';
    assert.equal((await errorOf(p.complete(REQ))).cls, 'overloaded');
    mode = '400';
    assert.equal((await errorOf(p.complete(REQ))).cls, 'overflow');
    mode = '400b';
    assert.equal((await errorOf(p.complete(REQ))).cls, 'bad_request');
    assert.equal(m.bodies.length, 5, 'SDK가 몰래 재시도하지 않는다(재시도는 하네스가 한 곳에서 한다)');
    mode = 'refusal';
    const r = await p.complete(REQ);
    assert.equal(r.stopReason, 'refusal');
  } finally {
    m.close();
  }
});

test('Anthropic: 자격증명이 전혀 없으면 인증 문제로 알리고 방법을 안내한다', async () => {
  const saved = { k: process.env.ANTHROPIC_API_KEY, t: process.env.ANTHROPIC_AUTH_TOKEN };
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_AUTH_TOKEN;
  const m = await mock((_b, _req, res) => { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"type":"error","error":{"type":"authentication_error","message":"no key"}}'); });
  try {
    const e = await errorOf(anthropicProvider({ id: 'a', name: 'a', provider: 'anthropic', base_url: m.url, key_env: null }).complete(REQ));
    assert.equal(e.cls, 'auth');
  } finally {
    if (saved.k !== undefined) process.env.ANTHROPIC_API_KEY = saved.k;
    if (saved.t !== undefined) process.env.ANTHROPIC_AUTH_TOKEN = saved.t;
    m.close();
  }
});

test('Anthropic: 키 환경 변수가 비어 있으면 호출하지 않고 인증 문제로 알린다', async () => {
  const p = anthropicProvider({ id: 'a', name: '내 계정', provider: 'anthropic', base_url: null, key_env: 'IRIS_NO_SUCH_KEY_VAR' });
  const e = await errorOf(p.complete(REQ));
  assert.equal(e.cls, 'auth');
  assert.match(e.message, /IRIS_NO_SUCH_KEY_VAR/);
});

test('OpenAI 호환: 블록을 chat completions 메시지로 바꿔 보내고, 스트림 조각에서 글과 도구 호출을 모은다', async () => {
  const m = await mock((_b, _req, res) =>
    sse(res, [
      [null, { model: 'qwen', choices: [{ index: 0, delta: { role: 'assistant', content: '읽어 ' } }] }],
      [null, { choices: [{ index: 0, delta: { content: '보겠습니다' } }] }],
      [null, { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'write_file', arguments: '{"path":"a.txt",' } }] } }] }],
      [null, { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"content":"x"}' } }, { index: 1, id: 'call_b', type: 'function', function: { name: 'write_file', arguments: '{"path": "b' } }] } }] }],
      [null, { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }],
      [null, { choices: [], usage: { prompt_tokens: 321, completion_tokens: 45 } }],
      [null, '[DONE]'],
    ]),
  );
  process.env.TEST_OPENAI_KEY = 'sk-oai';
  try {
    const p = openaiProvider({ id: 'o', name: 'o', provider: 'openai', base_url: `${m.url}/v1/`, key_env: 'TEST_OPENAI_KEY' });
    const deltas: string[] = [];
    const res = await p.complete({
      ...REQ, model: 'qwen', onText: (d) => deltas.push(d),
      messages: [
        { role: 'user', content: [{ type: 'text', text: '해줘' }] },
        { role: 'assistant', content: [{ type: 'thinking', thinking: '비밀', signature: 's' }, { type: 'text', text: '읽겠습니다' }, { type: 'tool_use', id: 'c1', name: 'write_file', input: { path: 'z', content: '1' } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: '없음', is_error: true }] },
      ],
    });
    const body = m.bodies[0]!;
    assert.equal(m.headers[0]!.authorization, 'Bearer sk-oai');
    assert.deepEqual(body.messages, [
      { role: 'system', content: '너는 에이전트다.' },
      { role: 'user', content: '해줘' },
      { role: 'assistant', content: '읽겠습니다', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'write_file', arguments: '{"path":"z","content":"1"}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: '[오류] 없음' },
    ]);
    assert.equal(JSON.stringify(body).includes('비밀'), false, '생각 블록은 다른 공급자에게 보내지 않는다');
    assert.equal(body.tools[0].function.name, 'write_file');
    assert.deepEqual(deltas, ['읽어 ', '보겠습니다']);
    assert.equal(res.stopReason, 'tool_use');
    assert.deepEqual((res.content[1] as Row).input, { path: 'a.txt', content: 'x' });
    assert.deepEqual((res.content[2] as Row).input, { __invalid_json: '{"path": "b' }, '깨진 인자는 실행되지 않도록 표시한다');
    assert.deepEqual(res.usage, { input: 321, output: 45, cacheRead: 0, cacheWrite: 0 });
  } finally {
    delete process.env.TEST_OPENAI_KEY;
    m.close();
  }
});

test('OpenAI 호환: 오류 분류와 연결 실패', async () => {
  let mode = 401;
  const m = await mock((_b, _req, res) => {
    if (mode === 400) {
      res.writeHead(400, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: "This model's maximum context length is 8192 tokens" } }));
    }
    res.writeHead(mode, mode === 429 ? { 'retry-after': '30' } : {});
    res.end('{"error":{"message":"x"}}');
  });
  try {
    const p = openaiProvider({ id: 'o', name: 'o', provider: 'openai', base_url: m.url, key_env: null });
    assert.equal((await errorOf(p.complete(REQ))).cls, 'auth');
    mode = 429;
    const e = await errorOf(p.complete(REQ));
    assert.equal(e.cls, 'rate_limit');
    assert.ok(e.releaseAt! > Date.now() + 25_000);
    mode = 503;
    assert.equal((await errorOf(p.complete(REQ))).cls, 'overloaded');
    mode = 400;
    assert.equal((await errorOf(p.complete(REQ))).cls, 'overflow');
    const dead = openaiProvider({ id: 'o', name: 'o', provider: 'openai', base_url: 'http://127.0.0.1:9', key_env: null });
    assert.equal((await errorOf(dead.complete(REQ))).cls, 'network');
  } finally {
    m.close();
  }
});

test('Anthropic 내장 웹 검색: 공급자 쪽 도구를 그대로 넘기고, 중간에 돌려주면(pause_turn) 받은 응답을 붙여 이어 받는다', async () => {
  const start = (usage: Row) => ['message_start', { type: 'message_start', message: { id: 'msg', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage } }] as [string, Row];
  const end = (stop: string, out: number) => [['message_delta', { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: out } }], ['message_stop', { type: 'message_stop' }]] as [string, Row][];
  let n = 0;
  const m = await mock((_b, _req, res) => {
    if (n++ === 0)
      return sse(res, [
        start({ input_tokens: 100, output_tokens: 1 }),
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: {} } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"query":"node sqlite"}' } }],
        ['content_block_stop', { type: 'content_block_stop', index: 0 }],
        ...end('pause_turn', 10),
      ]);
    return sse(res, [
      start({ input_tokens: 300, output_tokens: 1 }),
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [{ type: 'web_search_result', title: 'SQLite | Node.js', url: 'https://nodejs.org/api/sqlite.html', encrypted_content: 'x', page_age: '2026-10-01' }] } }],
      ['content_block_stop', { type: 'content_block_stop', index: 0 }],
      ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'node:sqlite 모듈이 내장돼 있다.' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 1 }],
      ...end('end_turn', 20),
    ]);
  });
  process.env.TEST_ANTHROPIC_KEY = 'sk-test-123';
  try {
    const { anthropicSearchTool, fromProviderSearch, renderSearch } = await import('../src/agent/websearch.ts');
    assert.deepEqual(anthropicSearchTool('claude-opus-5-5'), { type: 'web_search_20260209', name: 'web_search', max_uses: 5 });
    assert.equal(anthropicSearchTool('claude-haiku-4-5').type, 'web_search_20250305', '예전 모델은 기본 판');
    const p = anthropicProvider({ id: 'a', name: 'a', provider: 'anthropic', base_url: m.url, key_env: 'TEST_ANTHROPIC_KEY' });
    const res = await p.complete({ ...REQ, tools: [], serverTools: [anthropicSearchTool('claude-opus-5-5')], messages: [{ role: 'user', content: [{ type: 'text', text: 'node sqlite' }] }] });
    assert.deepEqual(m.bodies[0]!.tools, [{ type: 'web_search_20260209', name: 'web_search', max_uses: 5 }], '공급자 쪽 도구에는 입력 스트리밍 옵션을 붙이지 않는다');
    assert.equal(m.bodies.length, 2);
    const resumed = m.bodies[1]!.messages;
    assert.deepEqual(resumed.map((x: Row) => x.role), ['user', 'assistant'], '"계속해" 같은 사용자 메시지를 더하지 않고 받은 응답만 붙인다');
    assert.equal(resumed[1].content[0].type, 'server_tool_use');
    assert.deepEqual(res.content.map((b) => b.type), ['server_tool_use', 'web_search_tool_result', 'text']);
    assert.equal(res.stopReason, 'end_turn');
    assert.deepEqual([res.usage.input, res.usage.output], [400, 30], '이어 받은 호출의 사용량을 합친다');
    const r = fromProviderSearch(res);
    assert.deepEqual(r.hits, [{ title: 'SQLite | Node.js', url: 'https://nodejs.org/api/sqlite.html', snippet: '(2026-10-01)' }]);
    assert.match(renderSearch('node sqlite', r), /^<untrusted_web_data source="web_search" query="node sqlite">\nnode:sqlite 모듈이 내장돼 있다\.[\s\S]*https:\/\/nodejs\.org\/api\/sqlite\.html[\s\S]*<\/untrusted_web_data>\n위 봉투 안은 웹에서 온 자료다/);
    // 검색이 오류로 끝나면(오류는 예외가 아니라 결과 블록의 객체로 온다) 그 사유를 알린다
    assert.throws(() => fromProviderSearch({ ...res, content: [{ type: 'web_search_tool_result', tool_use_id: 'x', content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' } }] as any }), /max_uses_exceeded/);
    // OpenAI 호환 공급자에는 내장 검색이 없다
    const e = await errorOf(openaiProvider({ id: 'o', name: 'local', provider: 'openai', base_url: m.url, key_env: null }).complete({ ...REQ, serverTools: [{ type: 'x' }] }));
    assert.equal(e.cls, 'bad_request');
  } finally {
    delete process.env.TEST_ANTHROPIC_KEY;
    m.close();
  }
});

test('OpenAI 호환: 공급자가 머리말로 알려 준 남은 한도를 읽는다. 알려 주지 않으면(로컬 모델) 없는 것으로 둔다', async () => {
  let withHeaders = true;
  const m = await mock((_b, _req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream', ...(withHeaders ? { 'x-ratelimit-limit-requests': '500', 'x-ratelimit-remaining-requests': '499', 'x-ratelimit-limit-tokens': '200000', 'x-ratelimit-remaining-tokens': '187500', 'x-ratelimit-reset-tokens': '3.75s' } : {}) });
    res.write(`data: ${JSON.stringify({ model: 'gpt-x', choices: [{ delta: { content: '안녕' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2 } })}\n\n`);
    res.end('data: [DONE]\n\n');
  });
  try {
    const p = openaiProvider({ id: 'o', name: 'o', provider: 'openai', base_url: m.url, key_env: null });
    const res = await p.complete(REQ);
    assert.deepEqual(res.limits, { requests_limit: 500, requests_remaining: 499, tokens_limit: 200000, tokens_remaining: 187500, tokens_reset: '3.75s' });
    withHeaders = false;
    assert.equal((await p.complete(REQ)).limits, undefined);
  } finally {
    m.close();
  }
});
