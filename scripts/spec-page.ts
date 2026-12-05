// 인수인계 페이지(docs/handoff/index.html)의 "명세" 탭을 명세 파일에서 만든다.
// docs/spec/openapi.json · docs/spec/cli.json을 읽어 HTML 조각을 만들고, index.html의 <!-- spec:begin --> ~ <!-- spec:end --> 사이만 바꿔 넣는다.
// 돌리기: npm run spec:page (= node scripts/spec-page.ts). 밖의 패키지 · 밖의 자원을 쓰지 않는다.
// 어긋나면 test/spec-page.test.ts가 떨어진다 — 명세 파일을 고쳤으면 이것을 다시 돌린다.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const SPEC_BEGIN = '<!-- spec:begin -->';
export const SPEC_END = '<!-- spec:end -->';

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
type Json = any;

export function escapeHtml(s: unknown): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** 명세의 설명 글: 이스케이프한 뒤 `…`만 <code>로, 빈 줄은 문단, "- "로 시작하는 줄은 목록. */
function inline(s: string): string {
  return escapeHtml(s).replace(/`([^`]+)`/g, '<code>$1</code>');
}
function prose(s: unknown): string {
  if (s == null || s === '') return '';
  const out: string[] = [];
  for (const block of String(s).split(/\n\s*\n/)) {
    const lines = block.split('\n').filter((l) => l.trim() !== '');
    let para: string[] = [];
    let list: string[] = [];
    const flushPara = () => { if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; };
    const flushList = () => { if (list.length) out.push(`<ul>${list.map((l) => `<li>${inline(l)}</li>`).join('')}</ul>`); list = []; };
    for (const l of lines) {
      const m = /^\s*- (.*)$/.exec(l);
      if (m) { flushPara(); list.push(m[1]); } else { flushList(); para.push(l); }
    }
    flushPara(); flushList();
  }
  return out.join('\n');
}
/** 표 칸에 넣는 짧은 글(줄바꿈은 <br>). */
function cell(s: unknown): string {
  if (s == null) return '';
  return String(s).split('\n').map(inline).join('<br>');
}
function code(s: unknown): string {
  return `<code>${escapeHtml(s)}</code>`;
}
function table(head: string[], rows: string[][]): string {
  if (!rows.length) return '';
  return `<div class="table"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`;
}
function example(v: unknown): string {
  const text = typeof v === 'string' ? v : JSON.stringify(v, null, 2);
  return `<pre><code>${escapeHtml(text)}</code></pre>`;
}
const slug = (s: string) => s.replace(/[^A-Za-z0-9가-힣_-]+/g, '-');

// ───────── OpenAPI ─────────

const refName = (ref: string) => ref.replace(/^#\/components\/[a-z]+\//i, '');
const schemaLink = (ref: string) => `<a href="#spec-schema-${slug(refName(ref))}">${escapeHtml(refName(ref))}</a>`;

/** 스키마 하나의 형을 짧게(HTML). 안쪽 객체의 필드는 fieldRows가 따로 편다. */
function typeOf(s: Json): string {
  if (!s || typeof s !== 'object') return '';
  if (s.$ref) return schemaLink(s.$ref);
  if ('const' in s) return code(JSON.stringify(s.const));
  if (s.oneOf) return s.oneOf.map(typeOf).join(' | ');
  if (s.anyOf) return s.anyOf.map(typeOf).join(' | ');
  if (s.allOf) return s.allOf.map(typeOf).join(' &amp; ');
  const types: string[] = Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];
  let t = types.map((x) => (x === 'array' ? `array&lt;${s.items ? typeOf(s.items) || 'any' : 'any'}&gt;` : escapeHtml(x))).join(' | ');
  if (!t) t = s.properties ? 'object' : 'any';
  if (s.format) t += ` (${escapeHtml(s.format)})`;
  if (s.enum) t += `<br>값: ${s.enum.map((e: unknown) => code(JSON.stringify(e))).join(' · ')}`;
  return t;
}

/** 지금 만드는 명세의 components(allOf 안의 $ref를 풀 때 쓴다). renderApi가 정한다. */
let COMPONENTS: Json = {};

/** allOf를 하나로 합친다: 갈래마다(안의 $ref는 풀어서, 그 안의 allOf도) 필드를 모으고 required는 모든 갈래의 것을 합친다.
 *  { required: ['name'] }처럼 필드 없이 필수만 더한 갈래도 앞 갈래의 필드에 먹는다. */
function mergeAllOf(s: Json, seen: Set<string> = new Set()): { properties: Record<string, Json>; required: Set<string>; additionalProperties?: Json } {
  const out = { properties: {} as Record<string, Json>, required: new Set<string>(), additionalProperties: undefined as Json };
  const add = (part: Json) => {
    if (!part || typeof part !== 'object') return;
    if (part.$ref) {
      const name = refName(part.$ref);
      if (seen.has(name)) return;
      const target = COMPONENTS.schemas?.[name];
      if (target) addResolved(target, new Set([...seen, name]));
      return;
    }
    addResolved(part, seen);
  };
  const addResolved = (part: Json, seen2: Set<string>) => {
    if (part.allOf) {
      const inner = mergeAllOf({ allOf: part.allOf }, seen2);
      Object.assign(out.properties, inner.properties);
      for (const r of inner.required) out.required.add(r);
      if (inner.additionalProperties) out.additionalProperties = inner.additionalProperties;
    }
    Object.assign(out.properties, part.properties ?? {});
    for (const r of part.required ?? []) out.required.add(r);
    if (part.additionalProperties && typeof part.additionalProperties === 'object') out.additionalProperties = part.additionalProperties;
  };
  for (const part of s.allOf ?? []) add(part);
  addResolved({ ...s, allOf: undefined }, seen);
  return out;
}

/** 객체 스키마를 필드 표의 줄로 편다(안쪽 객체 · 배열의 객체는 a.b · a[].b로). 홀로 선 $ref는 이름만 걸고 펴지 않는다.
 *  allOf는 mergeAllOf로 합쳐 참조한 스키마의 필드와 합친 required로 보인다. */
function fieldRows(s: Json, prefix = '', depth = 0): string[][] {
  if (!s || typeof s !== 'object' || s.$ref || depth > 5) return [];
  const rows: string[][] = [];
  const m = s.allOf ? mergeAllOf(s) : { properties: s.properties ?? {}, required: new Set<string>(s.required ?? []), additionalProperties: s.additionalProperties };
  for (const [name, p] of Object.entries<Json>(m.properties)) {
    const full = `${prefix}${name}`;
    rows.push([code(full), typeOf(p), m.required.has(name) ? '필수' : '', cell(p?.description ?? '') + (p?.default !== undefined ? `${p?.description ? '<br>' : ''}기본값 ${code(JSON.stringify(p.default))}` : '')]);
    if (p && !p.$ref) {
      if (p.properties || p.allOf) rows.push(...fieldRows(p, `${full}.`, depth + 1));
      const items = p.items;
      if (items && !items.$ref && (items.properties || items.allOf)) rows.push(...fieldRows(items, `${full}[].`, depth + 1));
    }
  }
  const ap = m.additionalProperties;
  if (ap && typeof ap === 'object') rows.push([code(`${prefix}<이름>`), typeOf(ap), '', cell(ap.description ?? '그 밖의 이름마다')]);
  return rows;
}

const FIELD_HEAD = ['필드', '형', '필수', '뜻'];

/** 스키마 하나를 보이는 글: 형 한 줄 · 필드 표, oneOf면 갈래마다. */
function schemaBlock(s: Json): string {
  if (!s) return '';
  const out: string[] = [];
  if (s.$ref) out.push(`<p>스키마 ${schemaLink(s.$ref)}</p>`);
  else if (s.oneOf || s.anyOf) {
    const alts: Json[] = s.oneOf ?? s.anyOf;
    out.push(`<p>다음 가운데 하나:</p>`);
    alts.forEach((a, i) => {
      const rows = fieldRows(a);
      out.push(`<p>${i + 1}. ${typeOf(a)}${a.description ? ` — ${inline(a.description)}` : ''}</p>${table(FIELD_HEAD, rows)}`);
    });
  } else {
    const rows = fieldRows(s);
    const bases: string[] = (s.allOf ?? []).filter((x: Json) => x?.$ref).map((x: Json) => schemaLink(x.$ref));
    if (bases.length && rows.length) out.push(`<p class="meta">${bases.join(' · ')}의 필드에 아래 것을 합쳐 편 표</p>`);
    if (rows.length) out.push(table(FIELD_HEAD, rows));
    else out.push(`<p>형: ${typeOf(s)}${s.description ? ` — ${inline(s.description)}` : ''}</p>`);
    if (s.items && !s.items.$ref && (s.items.properties || s.items.allOf)) out.push(`<p>배열의 한 칸:</p>${table(FIELD_HEAD, fieldRows(s.items))}`);
  }
  if (s['x-iris-data']) out.push(`<p>각 <code>data:</code> 줄의 JSON:</p>${schemaBlock(s['x-iris-data'])}`);
  return out.join('\n');
}

function contentBlock(content: Json): string {
  const out: string[] = [];
  for (const [ct, media] of Object.entries<Json>(content ?? {})) {
    out.push(`<p class="meta">내용 형식 ${code(ct)}</p>`);
    out.push(schemaBlock(media.schema));
    if (media.example !== undefined) out.push(`<h5>보기</h5>${example(media.example)}`);
    for (const [k, ex] of Object.entries<Json>(media.examples ?? {})) out.push(`<h5>보기: ${escapeHtml(ex.summary ?? k)}</h5>${example(ex.value)}`);
  }
  return out.join('\n');
}

function resolveResponse(spec: Json, r: Json): Json {
  return r?.$ref ? { ...spec.components.responses[refName(r.$ref)], $from: refName(r.$ref) } : r;
}

function opBlock(spec: Json, path: string, method: string, op: Json): string {
  const out: string[] = [];
  out.push(`<details class="sp-op" id="spec-op-${slug(op.operationId)}"><summary><span class="sp-method">${escapeHtml(method.toUpperCase())}</span> ${code(path)} <span class="sp-sum">${inline(op.summary ?? '')}</span></summary>`);
  out.push(`<div class="sp-op-body">`);
  out.push(prose(op.description));
  if (Array.isArray(op.security) && op.security.length === 0) out.push(`<p class="meta">인증 없이 부를 수 있다.</p>`);
  // 요청
  out.push(`<h4>요청</h4>`);
  const params: Json[] = op.parameters ?? [];
  if (params.length)
    out.push(table(['이름', '자리', '형', '필수', '뜻'], params.map((p) => [code(p.name), escapeHtml({ path: '경로 변수', query: '쿼리', header: '머리글', cookie: '쿠키' }[p.in as string] ?? p.in), typeOf(p.schema), p.required ? '필수' : '', cell(p.description ?? '')])));
  if (op.requestBody) {
    out.push(`<p>본문${op.requestBody.required ? '(필수)' : '(선택)'}${op.requestBody.description ? ` — ${inline(op.requestBody.description)}` : ''}</p>`);
    out.push(contentBlock(op.requestBody.content));
  } else if (!params.length || op['x-iris-no-body']) out.push(`<p>${op['x-iris-no-body'] ? '본문을 읽지 않는다.' : '경로 변수 · 쿼리 · 본문 없음.'}</p>`);
  // 응답 · 오류
  const ok: string[] = [];
  const errRows: string[][] = [];
  for (const [st, raw] of Object.entries<Json>(op.responses ?? {})) {
    const r = resolveResponse(spec, raw);
    if (Number(st) >= 400 || st === 'default') errRows.push([code(st), cell(r.description ?? '') + (r.$from ? ` <span class="meta">(공통 ${escapeHtml(r.$from)})</span>` : '')]);
    else ok.push(`<h5>${code(st)} ${inline(r.description ?? '')}</h5>${r.headers ? table(['머리글', '뜻'], Object.entries<Json>(r.headers).map(([h, v]) => [code(h), cell(v.description ?? '')])) : ''}${contentBlock(r.content)}`);
  }
  out.push(`<h4>응답</h4>`, ok.join('\n') || '<p>(적지 않음)</p>');
  out.push(`<h4>오류</h4>`, errRows.length ? table(['상태', '<code>IrisError</code> 코드 · 때'], errRows) : '<p>(적지 않음)</p>');
  out.push(`</div></details>`);
  return out.join('\n');
}

function renderApi(spec: Json): string {
  COMPONENTS = spec.components ?? {};
  const out: string[] = [];
  const ops: { path: string; method: string; op: Json }[] = [];
  for (const [path, item] of Object.entries<Json>(spec.paths ?? {})) for (const m of METHODS) if (item[m]) ops.push({ path, method: m, op: item[m] });
  out.push(`<h2 id="spec-api">API <span class="meta">(${escapeHtml(spec.info?.title ?? '')} ${escapeHtml(spec.info?.version ?? '')} · OpenAPI ${escapeHtml(spec.openapi)} · 경로 ${Object.keys(spec.paths ?? {}).length}개 · 동작 ${ops.length}개)</span></h2>`);
  out.push(prose(spec.info?.description));
  out.push(`<p>보기의 주소는 ${code((spec.servers ?? [])[0]?.url ?? 'http://localhost:4747')}.</p>`);
  out.push(`<h3 id="spec-auth">인증</h3>`);
  for (const [name, sc] of Object.entries<Json>(spec.components?.securitySchemes ?? {}))
    out.push(`<p><strong>${escapeHtml(name)}</strong> (${escapeHtml(sc.type)}${sc.scheme ? ` ${escapeHtml(sc.scheme)}` : ''}${sc.in ? ` · ${escapeHtml(sc.in)} ${escapeHtml(sc.name)}` : ''}) — ${inline(sc.description ?? '')}</p>`);
  out.push(`<h3 id="spec-common-errors">공통 오류</h3>`);
  out.push(table(['이름', '뜻'], Object.entries<Json>(spec.components?.responses ?? {}).map(([k, r]) => [code(k), cell(r.description ?? '')])));
  out.push(`<p>오류 본문은 늘 ${schemaLink('#/components/schemas/Error')}.</p>`);
  // 묶음별
  const tags: Json[] = [...(spec.tags ?? [])];
  for (const o of ops) for (const t of o.op.tags ?? ['(묶음 없음)']) if (!tags.some((x) => x.name === t)) tags.push({ name: t });
  out.push(`<h3 id="spec-paths">경로 <span class="meta">(묶음을 누르면 펴진다)</span></h3>`);
  tags.forEach((tag, i) => {
    const mine = ops.filter((o) => (o.op.tags ?? ['(묶음 없음)'])[0] === tag.name);
    if (!mine.length) return;
    out.push(`<details class="sp-fold" id="spec-tag-${i + 1}"><summary><strong>${escapeHtml(tag.name)}</strong> <span class="meta">${mine.length}개${tag.description ? ` · ${inline(tag.description)}` : ''}</span></summary>`);
    for (const o of mine) out.push(opBlock(spec, o.path, o.method, o.op));
    out.push(`</details>`);
  });
  // 스키마
  const schemas = Object.entries<Json>(spec.components?.schemas ?? {});
  out.push(`<h3 id="spec-schemas">스키마 <span class="meta">(${schemas.length}개)</span></h3>`);
  for (const [name, s] of schemas) {
    out.push(`<details class="sp-op" id="spec-schema-${slug(name)}"><summary>${code(name)} <span class="sp-sum">${inline((s.description ?? '').split('\n')[0])}</span></summary><div class="sp-op-body">`);
    out.push(prose((s.description ?? '').split('\n').slice(1).join('\n')));
    out.push(schemaBlock(s));
    if (s.example !== undefined) out.push(`<h5>보기</h5>${example(s.example)}`);
    out.push(`</div></details>`);
  }
  return out.join('\n');
}

// ───────── CLI ─────────

function optionRows(opts: Json[]): string[][] {
  return opts.map((o) => {
    const notes: string[] = [];
    if (o.description) notes.push(cell(o.description));
    if (o.rejected) notes.push(`<strong>거절</strong>: ${cell(o.rejected)}`);
    if (o.handling) notes.push(`<code>--on-behalf</code> 다루기: ${code(o.handling)}${o.handling_rule ? ` — ${cell(o.handling_rule)}` : ''}`);
    if (o.hidden) notes.push('<span class="meta">(도움말에 나오지 않음)</span>');
    return [code(`--${o.name}`) + (o.short ? ` ${code(o.short)}` : ''), escapeHtml(o.type ?? '') + (o.value ? `<br>${code(o.value)}` : ''), o.default !== undefined ? code(typeof o.default === 'string' ? o.default : JSON.stringify(o.default)) : '', notes.join('<br>')];
  });
}

const ACTOR: Record<string, string> = {
  note: '먹는다 — <code>--as user|agent</code> · <code>IRIS_ACTOR</code> · 에이전트 CLI 안인지를 본다',
  user: '먹지 않는다 — 늘 사용자(<code>user:cli</code>)로 남는다',
  none: '없음 — 처리자를 기록하지 않는다',
};

function cmdBlock(c: Json, prefix: string): string {
  const name = `${prefix}${c.name}`;
  const out: string[] = [];
  out.push(`<details class="sp-op" id="spec-cmd-${slug(name.replace(/ /g, '-'))}"><summary>${code(`iris ${name}`)}${c.aliases?.length ? ` <span class="meta">(= ${c.aliases.map(escapeHtml).join(' · ')})</span>` : ''} <span class="sp-sum">${inline(c.summary ?? '')}</span>${c.hidden ? ' <span class="meta">(도움말에 나오지 않음)</span>' : ''}</summary><div class="sp-op-body">`);
  if (c.usage) out.push(`<h5>쓰는 법</h5>${example(c.usage)}`);
  if (c.default_sub) out.push(`<p>하위 명령을 주지 않으면 ${code(c.default_sub)}.</p>`);
  if (c.positionals?.length) out.push(`<h4>위치 인자</h4>`, table(['이름', '필수', '뜻'], c.positionals.map((p: Json) => [code(p.name), p.required ? '필수' : '', cell(p.description ?? '')])));
  if (c.options?.length) out.push(`<h4>옵션</h4>`, table(['옵션', '값의 형', '기본값', '뜻'], optionRows(c.options)));
  if (c.exclusive?.length) out.push(`<h4>같이 못 쓰는 옵션</h4>`, table(['옵션', '어떻게 되나'], c.exclusive.map((x: Json) => [x.options.map((o: string) => code(`--${o}`)).join(' + '), cell(x.rule ?? '')])));
  const facts: string[] = [];
  if (c.actor) {
    const ob = (c.options ?? []).find((o: Json) => o.name === 'on-behalf');
    facts.push(`<li>이름표(<code>--as</code>): ${ACTOR[c.actor] ?? escapeHtml(c.actor)}. <code>--on-behalf</code>: ${ob ? `${code(ob.handling ?? '받음')}(옵션 표)` : '읽지 않는다(주어도 무시)'}</li>`);
  }
  if (c.json !== undefined) facts.push(`<li><code>--json</code>: ${c.json ? '결과를 JSON으로 낸다' : 'JSON 출력 없음'}</li>`);
  if (facts.length) out.push(`<ul>${facts.join('')}</ul>`);
  if (c.exit_codes?.length) out.push(`<h4>끝남 코드</h4>`, table(['코드', '때'], c.exit_codes.map((e: Json) => [code(e.code), cell(e.when ?? '')])));
  if (c.notes) out.push(`<h4>덧붙임</h4>`, prose(c.notes));
  if (c.example) out.push(`<h5>보기</h5>${example(c.example)}`);
  for (const s of c.subcommands ?? []) out.push(cmdBlock(s, `${name} `));
  out.push(`</div></details>`);
  return out.join('\n');
}

function renderCli(cli: Json): string {
  const out: string[] = [];
  let subs = 0;
  const count = (c: Json) => { for (const s of c.subcommands ?? []) { subs++; count(s); } };
  cli.commands.forEach(count);
  out.push(`<h2 id="spec-cli">CLI <span class="meta">(${escapeHtml(cli.name)} ${escapeHtml(cli.version ?? '')} · 명령 ${cli.commands.length}개 · 하위 명령 ${subs}개)</span></h2>`);
  out.push(prose(cli.description));
  if (cli.conventions) {
    out.push(`<h3 id="spec-cli-conventions">적는 법</h3>`);
    const rows: string[][] = [];
    for (const [k, v] of Object.entries<Json>(cli.conventions)) {
      if (v && typeof v === 'object') for (const [k2, v2] of Object.entries<Json>(v)) rows.push([code(`${k}.${k2}`), cell(v2)]);
      else rows.push([code(k), cell(v)]);
    }
    out.push(table(['이름', '뜻'], rows));
  }
  if (cli.actor_rules?.length) out.push(`<h3 id="spec-cli-actor">이름표(<code>--as</code> · <code>--on-behalf</code>)</h3><ul>${cli.actor_rules.map((r: string) => `<li>${inline(r)}</li>`).join('')}</ul>`);
  if (cli.environment?.length) out.push(`<h3 id="spec-cli-env">환경 변수</h3>`, table(['이름', '뜻'], cli.environment.map((e: Json) => [code(e.name), cell(e.description ?? '')])));
  if (cli.global_options?.length) out.push(`<h3 id="spec-cli-global">모든 명령의 옵션</h3>`, table(['옵션', '값의 형', '기본값', '뜻'], optionRows(cli.global_options)));
  if (cli.exit_codes?.length) out.push(`<h3 id="spec-cli-exit">끝남 코드</h3>`, table(['코드', '때'], cli.exit_codes.map((e: Json) => [code(e.code), cell(e.when ?? '')])));
  out.push(`<h3 id="spec-cmds">명령 <span class="meta">(명령을 누르면 펴진다)</span></h3>`);
  for (const c of cli.commands) out.push(cmdBlock(c, ''));
  return out.join('\n');
}

// ───────── 탭 ─────────

/** 표시된 자리 사이에 들어갈 글 전체(앞뒤 줄바꿈 포함). */
export function renderSpecSection(openapi: Json, cli: Json): string {
  return [
    '',
    '<section class="tab-panel" id="spec" aria-label="명세">',
    '<div class="sp-body">',
    '<h1>명세 — API · CLI</h1>',
    '<p class="meta">이 탭은 <code>docs/spec/openapi.json</code> · <code>docs/spec/cli.json</code>에서 만들어 낸다(<code>scripts/spec-page.ts</code>). 여기를 손으로 고치지 말고 명세 파일을 고친 뒤 <code>npm run spec:page</code>를 돌린다. 어긋나면 <code>test/spec-page.test.ts</code>가 떨어진다. 코드가 정본이고 명세는 그 사본이다.</p>',
    '<ul><li><a href="#spec-api">API</a> — <a href="#spec-auth">인증</a> · <a href="#spec-common-errors">공통 오류</a> · <a href="#spec-paths">경로</a> · <a href="#spec-schemas">스키마</a></li><li><a href="#spec-cli">CLI</a> — <a href="#spec-cli-actor">이름표</a> · <a href="#spec-cli-global">모든 명령의 옵션</a> · <a href="#spec-cli-exit">끝남 코드</a> · <a href="#spec-cmds">명령</a></li></ul>',
    renderApi(openapi),
    renderCli(cli),
    '</div>',
    '</section>',
    '',
  ].join('\n');
}

export function replaceSpecSection(html: string, section: string): string {
  const a = html.indexOf(SPEC_BEGIN), b = html.indexOf(SPEC_END);
  if (a < 0 || b < a) throw new Error(`index.html에 ${SPEC_BEGIN} ~ ${SPEC_END} 자리가 없습니다`);
  return html.slice(0, a + SPEC_BEGIN.length) + section + html.slice(b);
}

export function readSpecs(root: string): { openapi: Json; cli: Json } {
  return {
    openapi: JSON.parse(readFileSync(join(root, 'docs', 'spec', 'openapi.json'), 'utf8')),
    cli: JSON.parse(readFileSync(join(root, 'docs', 'spec', 'cli.json'), 'utf8')),
  };
}

if (import.meta.filename === process.argv[1]) {
  const root = join(import.meta.dirname, '..');
  const page = join(root, 'docs', 'handoff', 'index.html');
  const { openapi, cli } = readSpecs(root);
  const before = readFileSync(page, 'utf8');
  const after = replaceSpecSection(before, renderSpecSection(openapi, cli));
  if (after === before) console.log('명세 탭: 바뀐 것 없음');
  else { writeFileSync(page, after); console.log(`명세 탭을 다시 만들었다: ${page}`); }
}
