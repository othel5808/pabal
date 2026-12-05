// API 명세(docs/spec/openapi.json)가 서버가 실제로 등록한 경로와 어긋나지 않는지 본다.
// 경로 목록은 글을 긁지 않고 createApp(…).routes()에서 얻는다. 필드 수준은 손으로 맞춘다(이 시험은 꼴 · 빠짐만 본다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { world } from './helpers.ts';
import { createApp, MEDIA_MIME } from '../src/server/server.ts';
import { createSession } from '../src/core/sessions.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { MemorySecretStore } from '../src/connect/secrets.ts';
import { fakeServerFor, seedFakeServer } from '../src/connect/fake.ts';
import { fakeMailPath, fakeMailServerFor, seedFakeMail } from '../src/connect/fake-imap.ts';

const SPEC = join(import.meta.dirname, '..', 'docs', 'spec', 'openapi.json');
const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'] as const;

/** `:id` → `{id}`. 서버의 경로 글자를 OpenAPI 꼴로. */
const toOpenApi = (p: string) => p.replace(/:([a-z]+)/g, '{$1}');

function loadSpec(): any {
  assert.ok(existsSync(SPEC), `명세 파일이 없습니다: docs/spec/openapi.json`);
  return JSON.parse(readFileSync(SPEC, 'utf8'));
}

function specOps(spec: any): { key: string; path: string; method: string; op: any }[] {
  const out: { key: string; path: string; method: string; op: any }[] = [];
  for (const [path, item] of Object.entries<any>(spec.paths ?? {}))
    for (const m of METHODS) if (item[m]) out.push({ key: `${m.toUpperCase()} ${path}`, path, method: m, op: item[m] });
  return out;
}

function serverRoutes() {
  const w = world();
  try {
    const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
    return app.routes();
  } finally {
    w.cleanup();
  }
}

test('명세: 서버가 등록한 (방법, 경로)와 openapi.json의 (방법, 경로)가 양쪽으로 같다', () => {
  const spec = loadSpec();
  const routes = serverRoutes();
  const server = new Set(routes.map((r) => `${r.method} ${toOpenApi(r.path)}`));
  assert.equal(server.size, routes.length, '서버에 같은 (방법, 경로)가 두 번 등록돼 있습니다');
  const inSpec = new Set(specOps(spec).map((o) => o.key));
  const missing = [...server].filter((k) => !inSpec.has(k)).sort();
  const extra = [...inSpec].filter((k) => !server.has(k)).sort();
  assert.deepEqual({ missing, extra }, { missing: [], extra: [] }, `명세에 빠진 경로(missing) · 서버에 없는 경로(extra)\n빠짐: ${missing.join(', ')}\n남음: ${extra.join(', ')}`);
});

test('명세: 모든 동작에 operationId · tags · summary가 있고, operationId가 겹치지 않으며, tag는 위에 선언된 것이다', () => {
  const spec = loadSpec();
  assert.match(String(spec.openapi), /^3\.1\./);
  const declared = new Set((spec.tags ?? []).map((t: any) => t.name));
  const seen = new Map<string, string>();
  const problems: string[] = [];
  for (const { key, path, op } of specOps(spec)) {
    if (typeof op.operationId !== 'string' || !op.operationId) problems.push(`${key}: operationId 없음`);
    else if (seen.has(op.operationId)) problems.push(`${key}: operationId ${op.operationId}가 ${seen.get(op.operationId)}와 겹침`);
    else seen.set(op.operationId, key);
    if (!Array.isArray(op.tags) || !op.tags.length) problems.push(`${key}: tags 없음`);
    else for (const t of op.tags) if (!declared.has(t)) problems.push(`${key}: 선언되지 않은 tag ${t}`);
    if (typeof op.summary !== 'string' || !op.summary.trim()) problems.push(`${key}: summary 없음`);
    // 경로 변수마다 parameters에 in: path, required: true가 있어야 한다(경로 항목이나 동작 어느 쪽이든).
    const params = [...(spec.paths[path].parameters ?? []), ...(op.parameters ?? [])].map((p: any) => (p.$ref ? spec.components.parameters[p.$ref.split('/').pop()] : p));
    for (const [, name] of path.matchAll(/\{([a-z]+)\}/g)) {
      const p = params.find((x: any) => x?.in === 'path' && x.name === name);
      if (!p || p.required !== true) problems.push(`${key}: 경로 변수 ${name}의 parameters(in: path, required: true)가 없음`);
    }
    if (!op.responses || !Object.keys(op.responses).length) problems.push(`${key}: responses 없음`);
  }
  assert.deepEqual(problems, []);
});

test('명세: 모든 $ref가 파일 안의 것을 가리킨다', () => {
  const spec = loadSpec();
  const broken: string[] = [];
  const walk = (v: unknown, at: string) => {
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${at}/${i}`));
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v)) {
      if (k === '$ref') {
        const ref = String(x);
        const target = ref.startsWith('#/') ? ref.slice(2).split('/').reduce<any>((o, p) => o?.[p], spec) : undefined;
        if (target === undefined) broken.push(`${at}: ${ref}`);
      } else walk(x, `${at}/${k}`);
    }
  };
  walk(spec, '#');
  assert.deepEqual(broken, []);
});

test('명세: 필드를 채운 동작(x-iris-detail 없음)은 성공 응답 · 보기 · 오류를 적었다', () => {
  const spec = loadSpec();
  const problems: string[] = [];
  for (const { key, op } of specOps(spec)) {
    if (op['x-iris-detail'] !== undefined) {
      if (op['x-iris-detail'] !== 'todo') problems.push(`${key}: x-iris-detail은 "todo"만 쓴다`);
      continue;
    }
    const ok = Object.keys(op.responses ?? {}).find((c) => /^2\d\d$/.test(c));
    if (!ok) {
      problems.push(`${key}: 2xx 응답 없음`);
      continue;
    }
    const res = op.responses[ok].$ref ? spec.components.responses[op.responses[ok].$ref.split('/').pop()] : op.responses[ok];
    const contents = Object.values<any>(res.content ?? {});
    const hasExample = contents.some((c) => c.example !== undefined || c.examples !== undefined) || res['x-iris-example'] !== undefined;
    if (!hasExample) problems.push(`${key}: 성공 응답에 보기(example) 없음`);
    if (!Object.keys(op.responses).some((c) => /^[45]\d\d$/.test(c) || c === 'default')) problems.push(`${key}: 오류 응답 없음`);
  }
  assert.deepEqual(problems, []);
});

test('명세: 이 단계가 맡은 묶음(상태 · 설정 · 사용량 · 오늘 · 보드 · 일지 · 근거 · 이벤트 · 실행 기록 · 작업 · 확인함 · yolo · 프로젝트)은 필드까지 채웠다', () => {
  const spec = loadSpec();
  const filled = (k: string) =>
    /^(GET|PATCH|POST|DELETE) \/api\/(state|settings|usage|today|board|journal|events|stream|yolo|inbox|tasks|runs|evidence|projects)(\/|$)/.test(k) ||
    k === 'GET /api/sessions/{id}/stream' || k === 'POST /api/login';
  const todo = specOps(spec).filter((o) => filled(o.key) && o.op['x-iris-detail'] !== undefined).map((o) => o.key);
  assert.deepEqual(todo, []);
});

test('명세: 접속 주소 · 메일 주소 · 토큰처럼 보이는 값을 적지 않는다', () => {
  const text = readFileSync(SPEC, 'utf8');
  const urls = [...text.matchAll(/\b(?:https?|wss?):\/\/[^\s"'<>)]+/g)].map((m) => m[0]).filter((u) => !/^http:\/\/localhost:4747(\/|$)/.test(u));
  assert.deepEqual(urls, [], '보기의 주소는 http://localhost:4747만 쓴다');
  assert.deepEqual([...text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)].map((m) => m[0]), [], '메일 주소');
  assert.deepEqual([...text.matchAll(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g)].map((m) => m[0]), [], 'IP 주소');
  assert.deepEqual([...text.matchAll(/Bearer\s+(?!<토큰>)[^\s"\\]+/g)].map((m) => m[0]), [], 'Bearer 뒤는 <토큰>만');
  // 긴 무작위 글자(16진 32자 이상, 영숫자 섞인 40자 이상)와 흔한 비밀값 머리.
  assert.deepEqual([...text.matchAll(/\b[0-9a-f]{32,}\b|\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{40,}\b|\b(?:sk-|ghp_|xox[bp]-|ya29\.)[A-Za-z0-9_-]+/g)].map((m) => m[0]), [], '토큰처럼 보이는 값');
});

test('명세: 표 밖에서 직접 가르는 경로(routes()의 kind: direct)는 실제로 처리된다 — "없는 경로" 404가 아니다', async () => {
  const w = world();
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  try {
    const { port } = await app.listen();
    const base = `http://127.0.0.1:${port}`;
    const { account } = addAccount(w.db, { name: 'spec-model', runner: 'native', provider: 'fake' }, 'user:test');
    const prof = addProfile(w.db, { name: 'spec-chat', runner: 'native', account: account.id, model: 'fake-1' }, 'user:test');
    const s = createSession(w.db, { profile: prof.id, project: w.project.id }, 'user:test');
    writeFileSync(join(s.cwd, 'spec-probe.txt'), 'x\n');
    const sample = (p: string) => p.replace(':id', s.id).replace(':path', 'spec-probe.txt');
    const directs = app.routes().filter((r) => r.kind === 'direct');
    assert.ok(directs.length > 0, '직접 가르는 경로가 routes()에 없습니다');
    for (const r of directs) {
      const ac = new AbortController();
      const res = await fetch(base + sample(r.path), {
        method: r.method, signal: ac.signal,
        headers: r.method === 'POST' ? { 'content-type': r.path.endsWith('/uploads') ? 'application/octet-stream' : 'application/json' } : {},
        body: r.method === 'POST' ? (r.path.endsWith('/uploads') ? 'hello' : '{}') : undefined,
      });
      // SSE는 머리만 받고 끊는다. 나머지는 본문을 읽어 "없는 경로" 응답이 아님을 본다.
      const type = res.headers.get('content-type') ?? '';
      if (type.startsWith('text/event-stream')) {
        assert.equal(res.status, 200, `${r.method} ${r.path}`);
        ac.abort();
        continue;
      }
      const text = r.method === 'HEAD' ? '' : await res.text();
      assert.ok(!text.includes('없는 경로입니다'), `${r.method} ${r.path}가 표 밖에서 처리되지 않습니다: ${res.status} ${text}`);
      if (r.method === 'HEAD') assert.equal(res.status, 200, `${r.method} ${r.path}`);
    }
  } finally {
    await app.close();
    w.cleanup();
  }
});

test('명세: 요청 처리기는 /api 경로를 손으로 가르지 않는다 — 모든 /api 경로는 route(…) · direct(…) 등록부를 거친다', () => {
  // 직접 가르는 경로가 따로 적힌 사본이면 새 분기를 더해도 어긋남 시험이 모른다. 처리기 몸통에 경로 글자 비교가 다시 생기면 떨어진다.
  const src = readFileSync(join(import.meta.dirname, '..', 'src', 'server', 'server.ts'), 'utf8');
  const start = src.indexOf('const server = createServer(');
  assert.ok(start > 0, 'createServer 호출을 찾지 못했습니다');
  const end = src.indexOf('\n  });', start);
  const body = src.slice(start, end);
  const hand = body.split('\n').filter((l) => /path\s*===\s*['"`]\/api\/|\/\^\\\/api\\\/[^/]*\/\.exec\(path\)/.test(l));
  assert.deepEqual(hand, [], '처리기 안에서 /api 경로를 손으로 가르는 줄');
});

/** 시험용 작은 JSON Schema 검사기: type · const · enum · properties · required · items · allOf · oneOf · anyOf · not · $ref. 맞으면 true. */
function matches(spec: any, schema: any, v: any): boolean {
  if (schema === true || schema === undefined) return true;
  if (schema === false) return false;
  if (schema.$ref) return matches(spec, schema.$ref.slice(2).split('/').reduce((o: any, p: string) => o?.[p], spec), v);
  const typeOf = (x: any) => (x === null ? 'null' : Array.isArray(x) ? 'array' : Number.isInteger(x) ? 'integer' : typeof x);
  if (schema.type) {
    const types: string[] = Array.isArray(schema.type) ? schema.type : [schema.type];
    const t = typeOf(v);
    if (!types.includes(t) && !(t === 'integer' && types.includes('number'))) return false;
  }
  if ('const' in schema && JSON.stringify(schema.const) !== JSON.stringify(v)) return false;
  if (schema.enum && !schema.enum.some((e: any) => JSON.stringify(e) === JSON.stringify(v))) return false;
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const k of schema.required ?? []) if (!(k in v)) return false;
    for (const [k, s] of Object.entries<any>(schema.properties ?? {})) if (k in v && !matches(spec, s, v[k])) return false;
  }
  if (Array.isArray(v) && schema.items) for (const x of v) if (!matches(spec, schema.items, x)) return false;
  for (const s of schema.allOf ?? []) if (!matches(spec, s, v)) return false;
  if (schema.anyOf && !schema.anyOf.some((s: any) => matches(spec, s, v))) return false;
  if (schema.oneOf && schema.oneOf.filter((s: any) => matches(spec, s, v)).length !== 1) return false;
  if (schema.not && matches(spec, schema.not, v)) return false;
  return true;
}

test('명세: JSON 응답 · 요청의 보기(example)는 제 스키마에 맞는다(oneOf는 꼭 하나만)', () => {
  const spec = loadSpec();
  const problems: string[] = [];
  for (const { key, op } of specOps(spec)) {
    const media = [
      ...Object.entries<any>(op.responses ?? {}).map(([code, r]) => [`응답 ${code}`, r?.content?.['application/json']] as const),
      ['요청', op.requestBody?.content?.['application/json']] as const,
    ];
    for (const [where, m] of media) if (m?.schema && m.example !== undefined && !matches(spec, m.schema, m.example)) problems.push(`${key} ${where}`);
  }
  assert.deepEqual(problems, []);
});

test('명세: 겹치기 쉬운 oneOf — 실제 응답 꼴 하나가 대안 하나에만 맞는다', () => {
  const spec = loadSpec();
  const json = (p: string) => spec.paths[p].get.responses['200'].content['application/json'].schema;
  const log = json('/api/runs/{id}/log');
  const tail = { text: 'x', size: 1, truncated: false };
  assert.ok(matches(spec, log, tail), '원본(raw) 로그 응답');
  assert.ok(matches(spec, log, { ...tail, activity: null, activity_at: null, steps: 0, status: 'done' }), '읽을 글 로그 응답');
  const pane = spec.components.schemas.BoardPane;
  assert.ok(matches(spec, pane, { id: 's_1', missing: true }), '지워진 대화 창');
  assert.ok(matches(spec, pane, { id: 's_1', title: null, kind: 'chat', status: 'idle' }), '대화 창');
  const ev = spec.paths['/api/stream'].get.responses['200'].content['text/event-stream'].schema['x-iris-data'];
  assert.ok(matches(spec, ev, { type: 'run.progress' }), '진행 신호');
  assert.ok(matches(spec, ev, { id: 1, ts: 1, type: 'task.status', actor: 'engine', message: 'm', data: {} }), '사건');
});

/** 스키마의 칸 이름(속성 · 필수)을 $ref · allOf를 풀어 모은다. oneOf는 보지 않는다(null을 돌려준다). */
function fieldsOf(spec: any, schema: any): { props: Set<string>; required: Set<string> } | null {
  if (!schema) return null;
  if (schema.$ref) return fieldsOf(spec, schema.$ref.slice(2).split('/').reduce((o: any, p: string) => o?.[p], spec));
  if (schema.oneOf) return null;
  const props = new Set<string>(Object.keys(schema.properties ?? {}));
  const required = new Set<string>(schema.required ?? []);
  for (const part of schema.allOf ?? []) {
    const f = fieldsOf(spec, part);
    if (!f) return null;
    f.props.forEach((p) => props.add(p));
    f.required.forEach((p) => required.add(p));
  }
  return { props, required };
}

test('명세: 이 단계가 채운 GET 응답의 맨 위 칸이 실제 응답의 칸과 맞는다(빠진 칸 · 적지 않은 칸)', async () => {
  const spec = loadSpec();
  const w = world({ verify: ['true'] });
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  try {
    const { port } = await app.listen();
    const base = `http://127.0.0.1:${port}`;
    const post = (p: string, b: unknown) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json() as Promise<any>);
    const made = await post('/api/tasks', { project: w.project.id, title: '명세 확인', planned: true, needs_decision: '먼저 할까?' });
    const tid = made.task.id;
    const checks: [string, string][] = [
      ['/api/state', '/api/state'], ['/api/yolo', '/api/yolo'], ['/api/projects', '/api/projects'], ['/api/tasks', '/api/tasks'], ['/api/tasks/{id}', `/api/tasks/${tid}`],
      ['/api/inbox', '/api/inbox'], ['/api/events', '/api/events?limit=5'], ['/api/usage', '/api/usage'], ['/api/today', '/api/today'], ['/api/journal', '/api/journal'],
    ];
    const problems: string[] = [];
    for (const [specPath, url] of checks) {
      const res = await fetch(base + url);
      assert.equal(res.status, 200, url);
      let actual: any = await res.json();
      let schema = spec.paths[specPath].get.responses['200'].content['application/json'].schema;
      if (schema.type === 'array') {
        if (!Array.isArray(actual) || !actual.length) continue; // 빈 목록이면 칸을 볼 것이 없다
        actual = actual[0];
        schema = schema.items;
      }
      const f = fieldsOf(spec, schema);
      if (!f) continue;
      for (const k of Object.keys(actual)) if (!f.props.has(k)) problems.push(`GET ${specPath}: 명세에 없는 칸 ${k}`);
      for (const k of f.required) if (!(k in actual)) problems.push(`GET ${specPath}: 실제 응답에 없는 필수 칸 ${k}`);
    }
    assert.deepEqual(problems, []);
  } finally {
    await app.close();
    w.cleanup();
  }
});

/** 2단계(대화 · 프로필 · 계정 쪽)가 맡은 동작인가. tag로 가르고, 다른 tag에 든 프로필 · 예약 · OAuth 로그인 창은 경로로 더한다. */
const STAGE2_TAGS = new Set(['대화', 'AI 계정', '모델 목록', '스킬', '외부 도구 · 미디어', '학습', 'Discord · 우편함']);
const stage2 = (o: { key: string; op: any }) =>
  (o.op.tags ?? []).some((t: string) => STAGE2_TAGS.has(t)) || /^(GET|POST|PATCH|DELETE) \/api\/(profiles|schedules|oauth-logins|oauth-signins)(\/|$)/.test(o.key);

test('명세: 2단계 묶음(대화 · 미디어 · 모델 · 프로필 · 계정 · OAuth 로그인 창 · 스킬 · MCP · 교훈 · 예약 · Discord · 우편함)은 필드까지 채웠다', () => {
  const spec = loadSpec();
  const ops = specOps(spec).filter(stage2);
  assert.ok(ops.length >= 60, `2단계 동작이 너무 적습니다: ${ops.length}`);
  assert.deepEqual(ops.filter((o) => o.op['x-iris-detail'] !== undefined).map((o) => o.key), []);
  // POST · PATCH · PUT 중 본문을 읽는 동작은 requestBody를 적는다(본문을 안 읽는 동작은 x-iris-no-body: true로 밝힌다).
  const noBody = ops.filter((o) => ['post', 'patch', 'put'].includes(o.method) && !o.op.requestBody && o.op['x-iris-no-body'] !== true).map((o) => o.key);
  assert.deepEqual(noBody, [], '요청 본문(requestBody) 또는 x-iris-no-body가 없는 쓰기 동작');
});

test('명세: 2단계가 채운 GET 응답의 맨 위 칸이 실제 응답의 칸과 맞는다', async () => {
  const spec = loadSpec();
  const w = world();
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  try {
    const { port } = await app.listen();
    const base = `http://127.0.0.1:${port}`;
    const { account } = addAccount(w.db, { name: 'spec2-model', runner: 'native', provider: 'fake' }, 'user:test');
    const prof = addProfile(w.db, { name: 'spec2-chat', runner: 'native', account: account.id, model: 'fake-1' }, 'user:test');
    const s = createSession(w.db, { profile: prof.id, project: w.project.id }, 'user:test');
    const checks: [string, string][] = [
      ['/api/accounts', '/api/accounts'], ['/api/profiles', '/api/profiles'], ['/api/sessions', '/api/sessions'], ['/api/sessions/{id}', `/api/sessions/${s.id}`],
      ['/api/sessions/defaults', `/api/sessions/defaults?project=${w.project.id}`], ['/api/sessions/yolo-notes', `/api/sessions/yolo-notes?mode=plan&profile=${prof.id}`],
      ['/api/lessons', '/api/lessons'], ['/api/schedules', '/api/schedules'], ['/api/mcp', '/api/mcp'], ['/api/skills', '/api/skills'],
      ['/api/discord', '/api/discord'], ['/api/mailbox', '/api/mailbox'], ['/api/accounts/usage', '/api/accounts/usage'], ['/api/accounts/run-usage', '/api/accounts/run-usage'],
    ];
    const problems: string[] = [];
    for (const [specPath, url] of checks) {
      const res = await fetch(base + url);
      assert.equal(res.status, 200, `${url}: ${res.status}`);
      let actual: any = await res.json();
      let schema = spec.paths[specPath].get.responses['200'].content['application/json'].schema;
      if (!matches(spec, schema, actual)) problems.push(`GET ${specPath}: 실제 응답이 스키마에 맞지 않음`);
      if (schema.$ref) schema = schema.$ref.slice(2).split('/').reduce((o: any, p: string) => o?.[p], spec);
      if (schema.type === 'array') {
        if (!Array.isArray(actual) || !actual.length) continue;
        actual = actual[0];
        schema = schema.items;
      }
      const f = fieldsOf(spec, schema);
      if (!f || !actual || typeof actual !== 'object' || Array.isArray(actual)) continue;
      for (const k of Object.keys(actual)) if (!f.props.has(k)) problems.push(`GET ${specPath}: 명세에 없는 칸 ${k}`);
      for (const k of f.required) if (!(k in actual)) problems.push(`GET ${specPath}: 실제 응답에 없는 필수 칸 ${k}`);
    }
    assert.deepEqual(problems, []);
  } finally {
    await app.close();
    w.cleanup();
  }
});

test('명세: 파일 올리기는 아무 Content-Type이나 받고, 파일 내려받기의 200 · 206 content는 서버가 실제로 보내는 종류(MEDIA_MIME) 그대로다', () => {
  const spec = loadSpec();
  const upload = spec.paths['/api/sessions/{id}/uploads'].post.requestBody.content;
  assert.deepEqual(Object.keys(upload), ['*/*'], '올리기는 Content-Type을 보지 않는다 — */* 하나로 적는다');
  const actual = [...new Set(Object.values(MEDIA_MIME))].sort();
  for (const [path, method] of [['/api/sessions/{id}/attachments/{file}', 'get'], ['/api/sessions/{id}/files/{path}', 'get'], ['/api/sessions/{id}/files/{path}', 'head']] as const)
    for (const status of ['200', '206']) {
      const content = spec.paths[path][method].responses[status].content ?? {};
      assert.deepEqual(Object.keys(content).sort(), actual, `${method.toUpperCase()} ${path} ${status}의 content 종류`);
    }
});

test('명세: 계정 · 프로필을 더할 때는 name · runner가 필수, 고칠 때는 선택이다', () => {
  const spec = loadSpec();
  for (const path of ['/api/accounts', '/api/profiles']) {
    const create = spec.paths[path].post.requestBody.content['application/json'];
    assert.ok(matches(spec, create.schema, { note: 'x' }) === false, `POST ${path}: name · runner 없는 본문이 맞으면 안 된다`);
    assert.ok(matches(spec, create.schema, create.example), `POST ${path}: 보기는 맞아야 한다`);
    const patch = spec.paths[`${path}/{id}`].patch.requestBody.content['application/json'];
    assert.ok(matches(spec, patch.schema, { note: 'x' }), `PATCH ${path}/{id}: 칸 하나만 준 본문도 맞아야 한다`);
  }
});

// ── 3단계: 필드 수준 시험(모든 동작) ──

test('명세: 필드를 아직 적지 않은 동작(x-iris-detail: "todo")이 하나도 남지 않았다', () => {
  const spec = loadSpec();
  assert.deepEqual(specOps(spec).filter((o) => o.op['x-iris-detail'] !== undefined).map((o) => o.key), []);
});

const deref = (spec: any, x: any, kind: 'responses' | 'parameters' | 'requestBodies') => (x?.$ref ? spec.components[kind][x.$ref.split('/').pop()] : x);

test('명세: 모든 동작 — 성공 응답(모양 · 보기), 오류 응답, 경로 변수 양쪽 일치, 쓰기 방법의 본문(또는 본문을 받지 않는다는 표시와 그 뜻)', () => {
  const spec = loadSpec();
  const problems: string[] = [];
  for (const { key, path, method, op } of specOps(spec)) {
    const oks = Object.keys(op.responses ?? {}).filter((c) => /^2\d\d$/.test(c));
    if (!oks.length) problems.push(`${key}: 2xx 응답 없음`);
    for (const c of oks) {
      const res = deref(spec, op.responses[c], 'responses');
      if (typeof res?.description !== 'string' || !res.description.trim()) problems.push(`${key} ${c}: description 없음`);
      // HEAD는 본문이 없다 — 머리(headers)만 적는다. 그 밖의 성공 응답은 content마다 모양(schema)과 보기가 있다.
      if (method === 'head') continue;
      const media = Object.entries<any>(res?.content ?? {});
      if (!media.length) problems.push(`${key} ${c}: content(모양) 없음`);
      for (const [type, m] of media) {
        if (!m.schema) problems.push(`${key} ${c} ${type}: schema 없음`);
        if (m.example === undefined && m.examples === undefined && res['x-iris-example'] === undefined && m.schema?.format !== 'binary') problems.push(`${key} ${c} ${type}: 보기 없음`);
      }
    }
    if (!Object.keys(op.responses ?? {}).some((c) => /^[45]\d\d$/.test(c) || c === 'default')) problems.push(`${key}: 오류 응답 없음`);
    // 경로 변수: 경로 글자의 {x}와 parameters(in: path)가 양쪽으로 같다.
    const params = [...(spec.paths[path].parameters ?? []), ...(op.parameters ?? [])].map((p: any) => deref(spec, p, 'parameters'));
    const inPath = [...path.matchAll(/\{([a-z]+)\}/g)].map((m) => m[1]).sort();
    const declared = params.filter((p: any) => p?.in === 'path').map((p: any) => p.name).sort();
    if (JSON.stringify(inPath) !== JSON.stringify(declared)) problems.push(`${key}: 경로 변수 ${inPath.join(',')} ≠ 선언 ${declared.join(',')}`);
    for (const p of params) if (!p?.description || !p.schema) problems.push(`${key}: 변수 ${p?.name}의 description · schema 없음`);
    if (['post', 'put', 'patch'].includes(method)) {
      if (op.requestBody) {
        const body = deref(spec, op.requestBody, 'requestBodies');
        for (const [type, m] of Object.entries<any>(body.content ?? {})) if (!m.schema) problems.push(`${key} 요청 ${type}: schema 없음`);
        if (!Object.keys(body.content ?? {}).length) problems.push(`${key}: 요청 본문 content 없음`);
      } else if (op['x-iris-no-body'] !== true) problems.push(`${key}: 요청 본문(requestBody)도 x-iris-no-body: true도 없음`);
      else if (typeof op.description !== 'string' || !/본문/.test(op.description)) problems.push(`${key}: 본문을 받지 않는 뜻이 description에 없음`);
    }
  }
  assert.deepEqual(problems, []);
});

test('명세: 3단계 묶음(할 일 · 연결 계정 · OAuth · 캘린더 · 메일)의 GET 응답이 실제 응답과 맞는다(바깥에 접속하지 않는 가짜 계정으로)', async () => {
  const spec = loadSpec();
  const w = world();
  const secrets = new MemorySecretStore();
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web'), secrets });
  try {
    const { port } = await app.listen();
    const base = `http://127.0.0.1:${port}`;
    const call = async (method: string, p: string, b?: unknown) => {
      const res = await fetch(base + p, { method, headers: b === undefined ? {} : { 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) });
      const json: any = await res.json();
      assert.ok(res.ok, `${method} ${p}: ${res.status} ${JSON.stringify(json)}`);
      return json;
    };
    const todo = await call('POST', '/api/todos', { title: '명세 확인', due: '2026-12-31' });
    // 가짜(fake) 서비스는 어떤 서버에도 접속하지 않는다(src/connect/fake.ts · fake-imap.ts).
    const conn = await call('POST', '/api/connections', { name: 'spec-fake', preset: 'fake', mail: true, calendar: true });
    // 가짜 캘린더 서버는 처음에 비어 있다 — 일정 보기를 채워 둔다(지금 기준이지만 기다림은 없다).
    seedFakeServer(fakeServerFor(w.db.home, conn.id), Date.now());
    await call('POST', '/api/calendars/sync', { account: conn.id });
    const box = fakeMailServerFor(w.db.home, conn.id);
    seedFakeMail(box, Date.now());
    box.saveTo(fakeMailPath(w.db.home, conn.id));
    await call('POST', '/api/mail/sync', { account: conn.id });
    const draft = await call('POST', '/api/mail/drafts', { account: conn.id, subject: '명세', body: '본문' });
    const checks: [string, string][] = [
      ['/api/todos', '/api/todos'], ['/api/todos/{id}', `/api/todos/${todo.id}`],
      ['/api/connections', '/api/connections'], ['/api/connections/{id}', `/api/connections/${conn.id}`],
      ['/api/connection-presets', '/api/connection-presets'], ['/api/connection-services', '/api/connection-services'], ['/api/oauth-clients', '/api/oauth-clients'],
      ['/api/calendars', '/api/calendars'], ['/api/calendar-events', '/api/calendar-events'],
      ['/api/mail', '/api/mail'], ['/api/mail/threads', '/api/mail/threads'], ['/api/mail-folders', '/api/mail-folders'],
      ['/api/mail/drafts', '/api/mail/drafts?box=all'], ['/api/mail/drafts/{id}', `/api/mail/drafts/${draft.id}`],
    ];
    const problems: string[] = [];
    for (const [specPath, url] of checks) {
      let actual: any = await call('GET', url);
      let schema = spec.paths[specPath].get.responses['200'].content['application/json'].schema;
      if (!matches(spec, schema, actual)) problems.push(`GET ${specPath}: 실제 응답이 스키마에 맞지 않음 ${JSON.stringify(actual).slice(0, 300)}`);
      if (schema.$ref) schema = schema.$ref.slice(2).split('/').reduce((o: any, p: string) => o?.[p], spec);
      if (schema.type === 'array') {
        if (!Array.isArray(actual) || !actual.length) { problems.push(`GET ${specPath}: 빈 목록 — 시험 자료가 모자람`); continue; }
        actual = actual[0];
        schema = schema.items;
      }
      const f = fieldsOf(spec, schema);
      if (!f || !actual || typeof actual !== 'object' || Array.isArray(actual)) continue;
      for (const k of Object.keys(actual)) if (!f.props.has(k)) problems.push(`GET ${specPath}: 명세에 없는 칸 ${k}`);
      for (const k of f.required) if (!(k in actual)) problems.push(`GET ${specPath}: 실제 응답에 없는 필수 칸 ${k}`);
    }
    assert.deepEqual(problems, []);
  } finally {
    await app.close();
    w.cleanup();
  }
});

test('명세: 서버가 받아 정상 처리하는 쿼리 값을 명세의 쿼리 스키마(enum 등)가 거부하지 않는다', async () => {
  const spec = loadSpec();
  const param = (p: string, name: string) => spec.paths[p].get.parameters.find((x: any) => x.in === 'query' && x.name === name);
  // [명세 경로, 쿼리 이름, 값, 실제로 불러 볼지]. 서버는 이 값들을 오류 없이 받는다(참 · 거짓으로 읽거나, 맞는 행이 없는 거르기로 쓴다).
  // GET /api/models는 실행기에 따라 바깥에 묻을 수 있어 부르지 않고 명세만 본다.
  const cases: [string, string, string, boolean][] = [
    ['/api/todos', 'undated', 'other', true], ['/api/todos', 'undated', 'false', true],
    ['/api/mail', 'unread', 'false', true], ['/api/mail', 'unread', '0', true],
    ['/api/mail/threads', 'unread', 'false', true],
    ['/api/tasks', 'open', 'true', true], ['/api/tasks', 'status', 'other', true],
    ['/api/inbox', 'yolo', 'true', true], ['/api/inbox', 'status', 'other', true],
    ['/api/events', 'order', 'other', true],
    ['/api/models', 'refresh', 'true', false],
  ];
  const w = world();
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web'), secrets: new MemorySecretStore() });
  try {
    const { port } = await app.listen();
    const problems: string[] = [];
    for (const [p, name, value, live] of cases) {
      const q = param(p, name);
      if (!q) { problems.push(`GET ${p}: 쿼리 ${name}가 명세에 없음`); continue; }
      if (live) {
        const res = await fetch(`http://127.0.0.1:${port}${p}?${name}=${encodeURIComponent(value)}`);
        await res.arrayBuffer();
        if (!res.ok) problems.push(`GET ${p}?${name}=${value}: 서버가 ${res.status}로 거절 — 이 시험의 전제가 틀림`);
      }
      if (!matches(spec, q.schema, value)) problems.push(`GET ${p}?${name}=${value}: 서버는 받는데 명세 스키마가 거부함`);
    }
    assert.deepEqual(problems, []);
  } finally {
    await app.close();
    w.cleanup();
  }
});
