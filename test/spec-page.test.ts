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
