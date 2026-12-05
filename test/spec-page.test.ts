// 인수인계 페이지(docs/handoff/index.html)의 "명세" 탭이 명세 파일(docs/spec/openapi.json · cli.json)과 어긋나지 않는지 본다.
// 탭의 내용은 scripts/spec-page.ts가 명세 파일에서 만들어 표시된 자리(<!-- spec:begin --> ~ <!-- spec:end -->)에 넣는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderSpecSection, readSpecs, SPEC_BEGIN, SPEC_END, replaceSpecSection, escapeHtml } from '../scripts/spec-page.ts';

const ROOT = join(import.meta.dirname, '..');
const PAGE = join(ROOT, 'docs', 'handoff', 'index.html');
const page = () => readFileSync(PAGE, 'utf8');

function marked(html: string): string {
  const a = html.indexOf(SPEC_BEGIN), b = html.indexOf(SPEC_END);
  assert.ok(a >= 0 && b > a, `index.html에 ${SPEC_BEGIN} ~ ${SPEC_END} 자리가 없습니다`);
  assert.equal(html.indexOf(SPEC_BEGIN, a + 1), -1, '표시된 자리는 하나여야 합니다');
  return html.slice(a + SPEC_BEGIN.length, b);
}

test('명세 탭이 지금 명세 파일로 만든 것과 글자 그대로 같다', () => {
  const { openapi, cli } = readSpecs(ROOT);
  const want = renderSpecSection(openapi, cli);
  assert.ok(marked(page()) === want, '"명세" 탭이 명세 파일과 다릅니다 — `npm run spec:page`(node scripts/spec-page.ts)를 다시 돌려라');
});

test('명세 탭이 모든 동작 · 모든 명령을 담는다', () => {
  const { openapi, cli } = readSpecs(ROOT);
  const sec = marked(page());
  let ops = 0;
  for (const [path, item] of Object.entries<any>(openapi.paths))
    for (const [m, op] of Object.entries<any>(item)) {
      ops++;
      assert.ok(sec.includes(`id="spec-op-${op.operationId}"`), `동작이 빠졌다: ${m} ${path}`);
      assert.ok(sec.includes(`<code>${escapeHtml(path)}</code>`), `경로가 빠졌다: ${path}`);
    }
  assert.ok(ops > 100, `동작 수가 너무 적다: ${ops}`);
  const walk = (c: any, prefix: string) => {
    const name = `${prefix}${c.name}`;
    assert.ok(sec.includes(`id="spec-cmd-${name.replace(/ /g, '-')}"`), `명령이 빠졌다: iris ${name}`);
    for (const o of c.options ?? []) assert.ok(sec.includes(`<code>--${escapeHtml(o.name)}</code>`), `옵션이 빠졌다: iris ${name} --${o.name}`);
    for (const s of c.subcommands ?? []) walk(s, `${name} `);
  };
  for (const c of cli.commands) walk(c, '');
});

test('경로 하나를 펴면 요청 · 응답 · 오류 · 보기가, 명령 하나에 옵션 표가 보인다', () => {
  const sec = marked(page());
  const op = sec.slice(sec.indexOf('id="spec-op-editPlannedTask"'));
  const one = op.slice(0, op.indexOf('</details>'));
  for (const w of ['요청', '응답', '오류', '보기', '<code>note</code>', '<code>404</code>', '<code>id</code>']) assert.ok(one.includes(w), `editPlannedTask에 ${w}가 없다`);
  const cmd = sec.slice(sec.indexOf('id="spec-cmd-task-add"'));
  const c1 = cmd.slice(0, cmd.indexOf('</details>'));
  for (const w of ['<th>옵션</th>', '<th>값의 형</th>', '<th>기본값</th>', '<th>뜻</th>', '같이 못 쓰는', '<code>--planned</code>', '보기', '이름표']) assert.ok(c1.includes(w), `task add에 ${w}가 없다`);
  assert.ok(sec.includes('id="spec-auth"') && sec.includes('Bearer'), '인증 방식 단락이 없다');
});

/** 명세 탭에서 동작 하나의 글(펴면 보이는 것). */
function opSection(sec: string, operationId: string): string {
  const at = sec.indexOf(`id="spec-op-${operationId}"`);
  assert.ok(at >= 0, `동작이 없다: ${operationId}`);
  const rest = sec.slice(at);
  return rest.slice(0, rest.indexOf('</details>'));
}
/** 필드 표에서 필드 이름 칸으로 시작하는 줄. */
function fieldRow(html: string, name: string): string | undefined {
  return html.match(new RegExp(`<tr><td><code>${name}</code></td>.*?</tr>`))?.[0];
}

test('allOf로 참조와 required를 합친 본문은 참조한 스키마의 필드와 합친 필수 여부를 보인다', () => {
  const { openapi } = readSpecs(ROOT);
  const one = opSection(marked(page()), openapi.paths['/api/projects'].post.operationId);
  const req = one.slice(one.indexOf('<h4>요청</h4>'), one.indexOf('<h4>응답</h4>'));
  for (const f of Object.keys(openapi.components.schemas.ProjectInput.properties)) {
    const row = fieldRow(req, f);
    assert.ok(row, `POST /api/projects 요청 표에 ${f}가 없다`);
    assert.equal(row.includes('<td>필수</td>'), f === 'name' || f === 'path', `POST /api/projects의 ${f} 필수 여부가 틀렸다`);
  }
  // 만드는 함수 그대로: 참조 안의 allOf · 참조의 required · 덧붙인 필드가 다 합쳐진다.
  const spec = {
    openapi: '3.1.0', info: { title: 't', version: '0' },
    paths: { '/x': { post: { operationId: 'x', tags: ['t'], requestBody: { required: true, content: { 'application/json': { schema: { allOf: [{ $ref: '#/components/schemas/B' }, { required: ['a'] }, { type: 'object', required: ['c'], properties: { c: { type: 'string' } } }] } } } }, responses: { 204: { description: 'ok' } } } } },
    components: { schemas: { A: { type: 'object', required: ['b'], properties: { a: { type: 'string' }, b: { type: 'integer' } } }, B: { allOf: [{ $ref: '#/components/schemas/A' }, { type: 'object', properties: { d: { type: 'boolean' } } }] } } },
  };
  const x = opSection(renderSpecSection(spec, { name: 'iris', commands: [] }), 'x');
  for (const [f, need] of [['a', true], ['b', true], ['c', true], ['d', false]] as const) {
    const row = fieldRow(x, f);
    assert.ok(row, `합친 표에 ${f}가 없다`);
    assert.equal(row.includes('<td>필수</td>'), need, `${f}의 필수 여부가 틀렸다`);
  }
});

/** 페이지의 <script>를 작은 가짜 DOM에서 돌려, 링크를 누르면 무엇이 켜지는지 본다. */
function fakePage(scriptText: string, hash = '') {
  // 같은 이름의 라디오: 하나를 켜면 나머지가 꺼진다.
  let on0 = 0;
  const radios = [0, 1, 2, 3, 4].map((i) => ({
    get checked() { return on0 === i; },
    set checked(v: boolean) { if (v) on0 = i; else if (on0 === i) on0 = -1; },
  }));
  const panels = radios.map((_, i) => ({ i }));
  const scrolled: string[] = [];
  const opened: string[] = [];
  const details = { tagName: 'DETAILS', open: false, parentElement: null as any, id: 'spec-tag-1' };
  const elements: Record<string, any> = {
    'spec-api': { id: 'spec-api', panel: panels[4], parentElement: null },
    'spec-op-x': { id: 'spec-op-x', panel: panels[4], parentElement: details },
    'server-api-web': { id: 'server-api-web', panel: panels[0], parentElement: null },
  };
  for (const el of Object.values<any>(elements)) {
    el.closest = (sel: string) => (sel === 'section.tab-panel' ? el.panel : null);
    el.scrollIntoView = () => scrolled.push(el.id);
  }
  Object.defineProperty(details, 'open', { get: () => opened.includes('spec-tag-1'), set: (v) => { if (v) opened.push('spec-tag-1'); } });
  const listeners: Record<string, ((e: any) => void)[]> = {};
  const on = (t: string, f: (e: any) => void) => { (listeners[t] ??= []).push(f); };
  const location = { hash };
  const document = {
    getElementById: (id: string) => elements[id] ?? null,
    querySelectorAll: (sel: string) => (sel.includes('input.tab-radio') ? radios : sel.includes('section.tab-panel') ? panels : []),
    addEventListener: on,
  };
  const window = { addEventListener: on, location };
  const history = { pushState: (_s: unknown, _t: string, url: string) => { location.hash = url; } };
  new Function('document', 'window', 'location', 'history', scriptText)(document, window, location, history);
  const click = (href: string) => {
    let prevented = false;
    const a = { getAttribute: (n: string) => (n === 'href' ? href : null) };
    const e = { target: { closest: (sel: string) => (sel.startsWith('a') ? a : null) }, button: 0, preventDefault: () => { prevented = true; } };
    for (const f of listeners.click ?? []) f(e);
    // 막지 않았으면 브라우저가 주소를 바꾸고(같은 주소면 hashchange가 없다) hashchange를 낸다.
    if (!prevented && location.hash !== href) { location.hash = href; for (const f of listeners.hashchange ?? []) f({}); }
  };
  return { radios, scrolled, opened, click, location };
}

test('인수인계 탭 7 · 8절의 명세 링크를 누르면 명세 탭이 켜지고 그 자리로 간다', () => {
  const html = page();
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 1, '페이지 스크립트는 하나여야 한다');
  const h7 = html.slice(html.indexOf('<h2 id="server-api-web">'), html.indexOf('<h2 id="commands">'));
  const h8 = html.slice(html.indexOf('<h2 id="commands">'), html.indexOf('<h2 id="operations">'));
  assert.ok(h7.includes('href="#spec-api"') && h8.includes('href="#spec-cli"'));

  const p = fakePage(scripts[0]);
  p.click('#spec-api');
  assert.equal(p.radios[4].checked, true, '명세 탭이 켜지지 않았다');
  assert.equal(p.radios[0].checked, false);
  assert.ok(p.scrolled.includes('spec-api'), '명세 자리로 가지 않았다');

  // 주소가 이미 #spec-api인 채로 다른 탭을 눌렀다가 같은 링크를 다시 눌러도(hashchange 없음) 켜진다.
  p.radios[4].checked = false; p.radios[0].checked = true; p.scrolled.length = 0;
  p.click('#spec-api');
  assert.equal(p.radios[4].checked, true, '같은 주소의 링크를 다시 누르면 명세 탭이 켜지지 않았다');
  assert.ok(p.scrolled.includes('spec-api'));

  // 접힌 묶음 안의 자리면 묶음을 편다.
  p.click('#spec-op-x');
  assert.deepEqual(p.opened, ['spec-tag-1'], '접힌 묶음을 펴지 않았다');

  // 처음 열 때 주소의 # 자리도 켠다.
  const q = fakePage(scripts[0], '#spec-api');
  assert.equal(q.radios[4].checked, true, '처음 열 때 주소의 명세 자리가 켜지지 않았다');
});

test('명세 글은 HTML 이스케이프된다', () => {
  assert.equal(escapeHtml(`<a href="x">&'</a>`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  const sec = marked(page());
  assert.ok(!sec.includes('<토큰>'), '이스케이프되지 않은 <토큰>이 있다');
  assert.ok(sec.includes('&lt;토큰&gt;'));
  assert.ok(!/<script/i.test(sec), '명세 탭에 스크립트가 있다');
  // 자리 바꾸기는 표시 사이만 바꾼다.
  const out = replaceSpecSection(`a${SPEC_BEGIN}old${SPEC_END}b`, 'NEW');
  assert.equal(out, `a${SPEC_BEGIN}NEW${SPEC_END}b`);
});

test('페이지가 밖의 자원을 부르지 않는다', () => {
  const html = page();
  // 밖에서 불러오는 것: src · <link href> · CSS url() · @import. (<a href>의 바깥 링크는 눌러야 가는 글이라 자원이 아니다 — 기존 출처 목록에 있다.)
  assert.equal(html.match(/\ssrc\s*=\s*["']?\s*(https?:)?\/\//gi), null, '바깥 src가 있다');
  assert.equal(html.match(/<link\b[^>]*href\s*=\s*["']?\s*(https?:)?\/\//gi), null, '바깥 <link>가 있다');
  assert.equal(html.match(/url\(\s*["']?\s*(https?:)?\/\//gi), null, '바깥 url()이 있다');
  assert.equal(html.match(/@import/gi), null, '@import가 있다');
  // 명세 탭 안에는 바깥 링크도 없다(localhost:4747 보기 글은 링크가 아니다).
  const sec = marked(html);
  assert.equal(sec.match(/href\s*=\s*["']?\s*(https?:)?\/\//gi), null, '명세 탭에 바깥 링크가 있다');
});

test('탭이 다섯이고 "명세"가 마지막이며 CSS가 다섯째 탭까지 바꾼다', () => {
  const html = page();
  const radios = html.match(/<input type="radio" name="tab" id="tab-[a-z-]+" class="tab-radio"/g) ?? [];
  const labels = html.slice(html.indexOf('<div class="tabbar">'), html.indexOf('</div>', html.indexOf('<div class="tabbar">'))).match(/<label for="tab-[a-z-]+">[^<]+<\/label>/g) ?? [];
  const panels = html.match(/^<section class="tab-panel"/gm) ?? [];
  assert.equal(radios.length, 5);
  assert.equal(labels.length, 5);
  assert.equal(panels.length, 5);
  assert.equal(labels[4], '<label for="tab-spec">명세</label>');
  assert.ok(radios[4].includes('id="tab-spec"'));
  for (const s of [':checked~section.tab-panel:nth-of-type(5)', ':checked~.tabbar label:nth-of-type(5)', ':focus-visible~.tabbar label:nth-of-type(5)'])
    assert.ok(html.includes(`.tab-radio:nth-of-type(5)${s}`), `CSS에 ${s}가 없다`);
});

test('HANDOFF 7 · 8절과 README가 명세 자리를 가리킨다', () => {
  const md = readFileSync(join(ROOT, 'docs', 'HANDOFF.md'), 'utf8');
  const s7 = md.slice(md.indexOf('## 7. '), md.indexOf('## 8. '));
  const s8 = md.slice(md.indexOf('## 8. '), md.indexOf('## 9. '));
  assert.ok(s7.includes('docs/spec/openapi.json') && s7.includes('npm run spec:page'), '7절에 API 명세 자리가 없다');
  assert.ok(s8.includes('docs/spec/cli.json') && s8.includes('npm run spec:page'), '8절에 CLI 명세 자리가 없다');
  const html = page();
  const h7 = html.slice(html.indexOf('<h2 id="server-api-web">'), html.indexOf('<h2 id="commands">'));
  const h8 = html.slice(html.indexOf('<h2 id="commands">'), html.indexOf('<h2 id="operations">'));
  assert.ok(h7.includes('docs/spec/openapi.json'), '인수인계 탭 7절에 명세 자리가 없다');
  assert.ok(h8.includes('docs/spec/cli.json'), '인수인계 탭 8절에 명세 자리가 없다');
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  for (const w of ['docs/spec/openapi.json', 'docs/spec/cli.json', 'test/spec-openapi.test.ts', 'test/spec-cli.test.ts', 'test/spec-page.test.ts', 'npm run spec:page'])
    assert.ok(readme.includes(w), `README에 ${w}가 없다`);
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['spec:page'], 'node scripts/spec-page.ts');
});
