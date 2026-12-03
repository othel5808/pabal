// R11 복사 · 내보내기: 메시지 원문(Markdown)에서 복사할 형식을 만든다. 화면과 떨어진 순수 함수만 시험한다(src/core/copy-format.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COPY_FORMATS, buildCopy, copyFormats, mdSegments, mdTables, mdToHtml, mdToMessenger, mdToPlain, parseMarkdown, tableToCsv, tableToTsv, textWidth } from '../src/core/copy-format.ts';

const ANSWER = [
  '## 비교 결과',
  '',
  '세 가지 안을 **비교**했습니다. 자세한 건 [문서](https://example.test/doc)를 보세요.',
  '',
  '| 안 | 비용 | 메모 |',
  '|:---|---:|:---:|',
  '| A안 | 1,000원 | 빠름, 싸다 |',
  '| B안 | 2,500원 | 따옴표 "주의" |',
  '| C안 | 0 | 첫 줄<br>둘째 줄 |',
  '',
  '- 첫째',
  '  - 겹친 항목 `코드`',
  '    1. 더 깊은 항목',
  '- 둘째',
  '',
  '```ts',
  'const a = 1 < 2 && "x";',
  '| 이건 표가 아니다 |',
  '```',
].join('\n');

test('구조: 제목 · 문단 · 표 · 겹친 목록 · 코드 블록을 원문에서 읽는다', () => {
  const blocks = parseMarkdown(ANSWER);
  assert.deepEqual(blocks.map((b) => b.type), ['heading', 'paragraph', 'table', 'list', 'code']);
  const list = blocks[3] as Extract<(typeof blocks)[number], { type: 'list' }>;
  assert.equal(list.items.length, 2);
  const inner = list.items[0]!.find((b) => b.type === 'list') as Extract<(typeof blocks)[number], { type: 'list' }>;
  assert.ok(inner, '두 칸 들여 쓴 목록은 겹친 목록이다');
  assert.ok(inner.items[0]!.some((b) => b.type === 'list' && b.ordered), '그 안의 번호 목록도 겹쳐 들어간다');
  const code = blocks[4] as Extract<(typeof blocks)[number], { type: 'code' }>;
  assert.equal(code.lang, 'ts');
  assert.equal(code.code, 'const a = 1 < 2 && "x";\n| 이건 표가 아니다 |');
});

test('HTML: 표는 table 태그로, 정렬 · 머리 칸 · 칸 안 줄 바꿈을 지키고 글자는 이스케이프한다', () => {
  const html = mdToHtml(ANSWER);
  assert.match(html, /<h2>비교 결과<\/h2>/);
  assert.match(html, /<strong>비교<\/strong>/);
  assert.match(html, /<a href="https:\/\/example\.test\/doc">문서<\/a>/);
  assert.match(html, /<table[^>]*>\s*<thead>\s*<tr>\s*<th style="[^"]*text-align:left">안<\/th>\s*<th style="[^"]*text-align:right">비용<\/th>\s*<th style="[^"]*text-align:center">메모<\/th>/);
  assert.match(html, /<tbody>[\s\S]*<td[^>]*>A안<\/td>[\s\S]*<td[^>]*>1,000원<\/td>/);
  assert.match(html, /<td[^>]*>따옴표 &quot;주의&quot;<\/td>/);
  assert.match(html, /<td[^>]*>첫 줄<br>둘째 줄<\/td>/);
  assert.equal((html.match(/<tr>/g) ?? []).length, 4, '머리 1줄 + 본문 3줄');
  assert.match(html, /<ul>\s*<li>첫째\s*<ul>\s*<li>겹친 항목 <code>코드<\/code>\s*<ol>\s*<li>더 깊은 항목<\/li>\s*<\/ol>\s*<\/li>\s*<\/ul>\s*<\/li>\s*<li>둘째<\/li>\s*<\/ul>/);
  assert.match(html, /<pre><code class="language-ts">const a = 1 &lt; 2 &amp;&amp; &quot;x&quot;;\n\| 이건 표가 아니다 \|<\/code><\/pre>/);
});

test('HTML: 위험한 링크 주소와 원문의 HTML 태그는 글자로 남는다', () => {
  const html = mdToHtml('[눌러](javascript:alert(1)) <script>x</script> <img src=x onerror=y>');
  assert.doesNotMatch(html, /<script|<img|href="javascript/);
  assert.match(html, /&lt;script&gt;/);
});

test('TSV · CSV: 표만 뽑는다 — 쉼표 · 따옴표 · 줄 바꿈이 든 칸을 형식에 맞게 감싼다', () => {
  const [t] = mdTables(ANSWER);
  assert.deepEqual(t!.header, ['안', '비용', '메모']);
  assert.deepEqual(t!.rows[2], ['C안', '0', '첫 줄\n둘째 줄']);
  assert.equal(tableToTsv(t!), ['안\t비용\t메모', 'A안\t1,000원\t빠름, 싸다', 'B안\t2,500원\t"따옴표 ""주의"""', 'C안\t0\t"첫 줄\n둘째 줄"'].join('\n'));
  assert.equal(tableToCsv(t!), ['안,비용,메모', 'A안,"1,000원","빠름, 싸다"', 'B안,"2,500원","따옴표 ""주의"""', 'C안,0,"첫 줄\n둘째 줄"'].join('\r\n'));
});

test('TSV: 칸 안의 굵게 · 코드 표시는 떼고, 탭이 든 칸은 감싼다', () => {
  const [t] = mdTables('| 이름 | 값 |\n|---|---|\n| **굵게** | `a\\|b` |\n| 탭\t있음 | x |');
  assert.deepEqual(t!.rows[0], ['굵게', 'a|b']);
  assert.equal(tableToTsv(t!).split('\n')[2], '"탭\t있음"\tx');
});

test('일반 텍스트: 표시 기호를 떼고 목록 들여쓰기 · 코드 · 표(탭 구분)를 남긴다', () => {
  const plain = mdToPlain(ANSWER);
  assert.equal(
    plain,
    [
      '비교 결과',
      '',
      '세 가지 안을 비교했습니다. 자세한 건 문서 (https://example.test/doc)를 보세요.',
      '',
      '안\t비용\t메모',
      'A안\t1,000원\t빠름, 싸다',
      'B안\t2,500원\t따옴표 "주의"',
      'C안\t0\t첫 줄 / 둘째 줄',
      '',
      '- 첫째',
      '  - 겹친 항목 코드',
      '    1. 더 깊은 항목',
      '- 둘째',
      '',
      'const a = 1 < 2 && "x";',
      '| 이건 표가 아니다 |',
    ].join('\n'),
  );
});

test('메신저용: 표는 고정폭 코드 블록 안에 글자 폭(한글 2칸)을 맞춰 줄 세우고, 나머지 서식은 메신저 Markdown으로 둔다', () => {
  const m = mdToMessenger(ANSWER);
  assert.match(m, /^\*\*비교 결과\*\*\n\n세 가지 안을 \*\*비교\*\*했습니다\. 자세한 건 문서 \(https:\/\/example\.test\/doc\)를 보세요\./);
  const table = /```\n([\s\S]*?)\n```/.exec(m)![1]!.split('\n');
  assert.equal(table.length, 5, '머리 · 구분선 · 본문 3줄');
  assert.match(table[1]!, /^-+-\+-+-\+-+$|^[-+ ]+$/);
  // 모든 줄의 글자 폭이 같다(열이 맞는다).
  const widths = table.map(textWidth);
  assert.ok(widths.every((w) => w === widths[0]), `열 폭이 맞아야 한다: ${widths.join(',')}`);
  assert.ok(table[4]!.includes('첫 줄 / 둘째 줄'), '칸 안 줄 바꿈은 한 줄로 이어 쓴다');
  assert.ok(table[2]!.indexOf('1,000원') > 0);
  assert.match(m, /\n- 첫째\n  - 겹친 항목 `코드`\n    1\. 더 깊은 항목\n- 둘째\n/);
  assert.match(m, /```ts\nconst a = 1 < 2 && "x";\n\| 이건 표가 아니다 \|\n```$/);
  assert.doesNotMatch(m, /\|:---/, '원문 표 문법은 남지 않는다');
});

test('글자 폭: 한글 · 전각은 2칸, 영문은 1칸', () => {
  assert.equal(textWidth('abc'), 3);
  assert.equal(textWidth('한글'), 4);
  assert.equal(textWidth('A안'), 3);
});

test('화면 폭과 무관: 긴 줄도 원문 그대로이고 같은 원문이면 결과가 같다', () => {
  const long = `${'가나다라마바사 '.repeat(40)}끝`;
  assert.equal(mdToPlain(long), long);
  assert.equal(mdToHtml(long), `<p>${long}</p>`);
  assert.equal(buildCopy(ANSWER, 'html').html, buildCopy(ANSWER, 'html').html);
});

test('형식 고르기: 표가 있을 때만 TSV · CSV를 내놓고, 서식 있는 텍스트는 HTML과 일반 텍스트를 함께 싣는다', () => {
  assert.deepEqual(copyFormats(ANSWER), ['html', 'markdown', 'tsv', 'csv', 'plain', 'messenger']);
  assert.deepEqual(copyFormats('표 없음'), ['html', 'markdown', 'plain', 'messenger']);
  for (const f of copyFormats(ANSWER)) assert.ok(COPY_FORMATS[f].label);
  const h = buildCopy(ANSWER, 'html');
  assert.match(h.html!, /<table/);
  assert.equal(h.text, mdToPlain(ANSWER));
  assert.equal(buildCopy(ANSWER, 'markdown').text, ANSWER);
  assert.equal(buildCopy(ANSWER, 'markdown').html, undefined);
  assert.equal(buildCopy(ANSWER, 'tsv').text, tableToTsv(mdTables(ANSWER)[0]!));
  // 표가 둘이면 빈 줄로 나눠 차례로 싣는다.
  const two = '| a |\n|---|\n| 1 |\n\n글\n\n| b |\n|---|\n| 2 |';
  assert.equal(buildCopy(two, 'csv').text, 'a\r\n1\r\n\r\nb\r\n2');
});

test('조각: 표와 코드 블록은 따로 떼어(각각 복사 단추) 원문 조각으로, 나머지는 이어 붙인다', () => {
  const segs = mdSegments(ANSWER);
  assert.deepEqual(segs.map((s) => s.kind), ['text', 'table', 'text', 'code']);
  assert.equal(segs[1]!.source, ANSWER.split('\n').slice(4, 9).join('\n'));
  assert.equal(segs[3]!.source, ANSWER.split('\n').slice(15).join('\n'));
  assert.equal(segs.map((s) => s.source).join('\n\n').replace(/\n{2,}/g, '\n\n'), ANSWER.replace(/\n{2,}/g, '\n\n'));
  // 코드 블록 조각의 일반 텍스트는 코드 그대로다.
  assert.equal(buildCopy(segs[3]!.source, 'plain').text, 'const a = 1 < 2 && "x";\n| 이건 표가 아니다 |');
  assert.deepEqual(copyFormats(segs[3]!.source), ['html', 'markdown', 'plain', 'messenger']);
});

test('인용 · 가로줄 · 번호 시작 값 · 기울임 · 취소선', () => {
  const src = '> 인용 *기울임*\n> ~~취소~~\n\n---\n\n3. 셋\n4. 넷';
  const html = mdToHtml(src);
  assert.match(html, /<blockquote>\s*<p>인용 <em>기울임<\/em>\n<del>취소<\/del><\/p>\s*<\/blockquote>/);
  assert.match(html, /<hr>/);
  assert.match(html, /<ol start="3">/);
  assert.equal(mdToPlain(src), '> 인용 기울임\n> 취소\n\n---\n\n3. 셋\n4. 넷');
});

test('글 그대로인 본문(메일): Markdown으로 읽지 않는다 — 서식 있는 텍스트는 글자를 이스케이프하고 줄 바꿈 · 문단을 지킨다', () => {
  const mail = '안녕하세요,\n*별표*는 그대로 <b>태그</b>도 글자로\n\n- 목록처럼 보이는 줄';
  assert.deepEqual(copyFormats(mail, 'text'), ['html', 'plain']);
  assert.equal(buildCopy(mail, 'plain', 'text').text, mail);
  const h = buildCopy(mail, 'html', 'text');
  assert.equal(h.html, '<p>안녕하세요,<br>\n*별표*는 그대로 &lt;b&gt;태그&lt;/b&gt;도 글자로</p>\n<p>- 목록처럼 보이는 줄</p>');
  assert.equal(h.text, mail);
});

test('표 경계: 빈 줄 없이 이어진 줄이 머리보다 칸이 많으면 표가 끝나고 그 줄은 글로 남는다(내용을 버리지 않는다)', () => {
  const src = '| 이름 | 값 |\n|---|---|\n| a | 1 |\nA | B | C\n뒤 문장';
  const blocks = parseMarkdown(src);
  assert.deepEqual(blocks.map((b) => b.type), ['table', 'paragraph']);
  assert.deepEqual((blocks[0] as { rows: string[][] }).rows, [['a', '1']]);
  assert.equal((blocks[1] as { text: string }).text, 'A | B | C\n뒤 문장');
  const html = mdToHtml(src);
  assert.match(html, /<p>A \| B \| C\n뒤 문장<\/p>/);
  assert.match(mdToPlain(src), /A \| B \| C/);
  assert.match(mdToMessenger(src), /A \| B \| C/);
  assert.equal(buildCopy(src, 'tsv').text, '이름\t값\na\t1');
  // 조각도 같은 경계: 표 조각 뒤에 그 줄이 글 조각으로 남는다.
  const segs = mdSegments(src);
  assert.deepEqual(segs.map((s) => [s.kind, s.source]), [['table', '| 이름 | 값 |\n|---|---|\n| a | 1 |'], ['text', 'A | B | C\n뒤 문장']]);
  // 칸이 모자란 줄은 표 행으로 받는다(빈 칸으로 채운다 — 잃는 글이 없다).
  assert.deepEqual((parseMarkdown('| a | b |\n|---|---|\n| 1 |')[0] as { rows: string[][] }).rows, [['1', '']]);
});

test('겹친 조각: 인용 · 목록 안의 표와 코드 블록도 원문 조각으로 따로 내놓는다(각각 복사 단추)', () => {
  const src = '앞 글\n\n> 인용 안 표\n> | a | b |\n> |---|---|\n> | 1, 2 | "x" |\n\n- 항목\n  ```sh\n  echo 1\n  ```\n  - 안쪽\n\n    | 가 |\n    |---|\n    | 나 |';
  const segs = mdSegments(src);
  assert.deepEqual(segs.map((s) => s.kind), ['text']);
  const parts = segs[0]!.parts ?? [];
  assert.deepEqual(parts.map((p) => p.kind), ['table', 'code', 'table']);
  assert.equal(parts[0]!.source, '| a | b |\n|---|---|\n| 1, 2 | "x" |');
  assert.equal(buildCopy(parts[0]!.source, 'csv').text, 'a,b\r\n"1, 2","""x"""');
  assert.equal(buildCopy(parts[1]!.source, 'plain').text, 'echo 1');
  assert.equal(buildCopy(parts[2]!.source, 'tsv').text, '가\n나');
  // 겹친 조각이 없는 글 조각에는 parts가 없다.
  assert.equal(mdSegments('그냥 글')[0]!.parts, undefined);
});
