// 메일 원문 풀기(MIME) — 직접 구현한 것(src/connect/mime.ts)을 지어낸 메일로 시험한다. 주소 · 이름 · 내용은 모두 지어낸 것이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeWords, parseAddresses, readHeaders, parseMessage, bodyNodes, attachmentList, decodePart, htmlToText, threadSubject, previewOf,
} from '../src/connect/mime.ts';

const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64');
/** 시험용 quoted-printable(ASCII 밖의 바이트와 '='만 =XX로, 76자에서 부드러운 줄바꿈). */
function qp(s: string): string {
  const bytes = Buffer.from(s, 'utf8');
  let out = '';
  let line = '';
  for (const b of bytes) {
    const piece = b === 0x0a ? '\n' : b < 0x20 || b > 0x7e || b === 0x3d ? `=${b.toString(16).toUpperCase().padStart(2, '0')}` : String.fromCharCode(b);
    if (piece === '\n') {
      out += `${line}\n`;
      line = '';
      continue;
    }
    if (line.length + piece.length > 74) {
      out += `${line}=\n`;
      line = '';
    }
    line += piece;
  }
  return out + line;
}
const crlf = (s: string) => s.replace(/\r?\n/g, '\r\n');

const HTML = '<html><head><style>p{color:red}</style><script>alert("x")</script></head><body><p>안녕하세요 <b>철수</b>님</p><img src="https://tracker.example.test/open.gif?u=1" width="1"><p><a href="https://docs.example.test/a?x=1&amp;y=2">자료 보기</a></p></body></html>';

/** 글 + HTML(대안) + 첨부(한글 이름, RFC 2231) — CRLF 줄바꿈. */
function multipartMail(): Buffer {
  const text = '안녕하세요 철수님.\n회의 안건을 보냅니다. 아주 긴 줄을 넣어 부드러운 줄바꿈이 생기게 합니다 — 가나다라마바사아자차카타파하 가나다라마바사아자차카타파하.\n';
  return Buffer.from(crlf([
    `From: =?UTF-8?B?${b64('김철수')}?= <chulsoo@example.test>`,
    'To: "Lee, Younghee" <yh@example.test>, park@example.test',
    'Cc: =?EUC-KR?B?xsDA5Q==?= <team@example.test>, Undisclosed:;',
    'Subject: =?UTF-8?Q?=ED=9A=8C=EC=9D=98?=',
    '  =?UTF-8?Q?_=EC=95=88=EA=B1=B4?= (=?ISO-8859-1?Q?Caf=E9?=)',
    'Date: Thu, 03 Dec 2026 09:30:00 +0900',
    'Message-ID: <m1@example.test>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="mix-1"',
    '',
    'This is a multi-part message.',
    '--mix-1',
    'Content-Type: multipart/alternative; boundary=alt-2',
    '',
    '--alt-2',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    qp(text),
    '--alt-2',
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    b64(HTML).replace(/(.{76})/g, '$1\n'),
    '--alt-2--',
    '--mix-1',
    'Content-Type: application/pdf; name="=?UTF-8?B?' + b64('자료.pdf') + '?="',
    "Content-Disposition: attachment; filename*=UTF-8''%EC%9E%90%EB%A3%8C.pdf",
    'Content-Transfer-Encoding: base64',
    '',
    b64('%PDF-1.4 fake'),
    '--mix-1',
    'Content-Type: image/png',
    'Content-Disposition: attachment;',
    "  filename*0*=UTF-8''%EA%B7%B8%EB%A6%BC;",
    '  filename*1="-1.png"',
    'Content-Transfer-Encoding: base64',
    '',
    b64(Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])),
    '--mix-1--',
    '',
  ].join('\n')));
}

test('MIME: 여러 부분(글 + HTML + 첨부 둘) — 글 · HTML은 따로, 첨부는 이름 · 종류 · 크기만, 인코딩된 제목 · 이름(여러 문자셋)', () => {
  const m = parseMessage(multipartMail());
  const h = readHeaders(m.header);
  assert.equal(h.subject, '회의 안건 (Café)', '이어진 인코딩 단어 사이의 공백은 빠지고, 다른 문자셋(ISO-8859-1)도 풀린다');
  assert.deepEqual(h.from, [{ name: '김철수', address: 'chulsoo@example.test' }]);
  assert.deepEqual(h.to, [{ name: 'Lee, Younghee', address: 'yh@example.test' }, { name: null, address: 'park@example.test' }]);
  assert.deepEqual(h.cc, [{ name: '팀장', address: 'team@example.test' }], 'EUC-KR 이름, 빈 그룹은 빠진다');
  assert.equal(h.messageId, '<m1@example.test>');
  assert.equal(h.date, Date.UTC(2026, 11, 3, 0, 30));

  const nodes = bodyNodes(m.root);
  assert.deepEqual(nodes.text.map((n) => n.part), ['1.1']);
  assert.equal(nodes.html?.part, '1.2');
  const text = decodePart(nodes.text[0]!, m.parts.get('1.1')!);
  assert.match(text, /^안녕하세요 철수님\.\n회의 안건을 보냅니다\./);
  assert.ok(text.includes('가나다라마바사아자차카타파하 가나다라마바사아자차카타파하.'), '부드러운 줄바꿈(=)이 이어진다');
  assert.equal(decodePart(nodes.html!, m.parts.get('1.2')!), HTML);

  const att = attachmentList(nodes.attachments);
  assert.deepEqual(att.map((a) => [a.part, a.name, a.type, a.inline]), [['2', '자료.pdf', 'application/pdf', false], ['3', '그림-1.png', 'image/png', false]]);
  assert.ok(att.every((a) => a.size > 0));
  assert.equal(Buffer.from(m.parts.get('2')!.toString('latin1'), 'base64').toString(), '%PDF-1.4 fake');
});

test('MIME: 줄바꿈이 LF뿐인 메일 · 한 부분 · EUC-KR(ks_c_5601-1987) base64 본문 · 답장 머리말', () => {
  const raw = Buffer.from([
    'From: park@example.test',
    'To: chulsoo@example.test',
    'Subject: =?ks_c_5601-1987?B?yLjAxw==?= =?euc-kr?Q?=C8=B8=C0=C7?=',
    'Date: Fri, 4 Dec 2026 01:02:03 +0000',
    'Message-Id: <m2@example.test>',
    'In-Reply-To: <m1@example.test>',
    'References: <m0@example.test>',
    '\t<m1@example.test>',
    'Content-Type: text/plain; charset="ks_c_5601-1987"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from([0xC8, 0xB8, 0xC0, 0xC7, 0x20, 0xC6, 0xC0, 0xC0, 0xE5, 0x0a]).toString('base64'),
    '',
  ].join('\n'));
  const m = parseMessage(raw);
  const h = readHeaders(m.header);
  assert.equal(h.subject, '회의회의');
  assert.equal(h.inReplyTo, '<m1@example.test>');
  assert.deepEqual(h.references, ['<m0@example.test>', '<m1@example.test>']);
  assert.equal(m.root.type, 'text/plain');
  assert.equal(m.root.part, '1', '한 부분짜리 메일의 본문은 1번 부분이다(IMAP 규칙)');
  const n = bodyNodes(m.root);
  assert.equal(decodePart(n.text[0]!, m.parts.get('1')!), '회의 팀장\n');
  assert.equal(n.html, null);
  assert.deepEqual(n.attachments, []);
});

test('MIME: quoted-printable 본문(CRLF)과 ISO-2022-JP · 모르는 문자셋(UTF-8로 읽음)', () => {
  const raw = Buffer.concat([
    Buffer.from(crlf([
      'From: =?ISO-2022-JP?B?GyRCJDMkcyRLJEEkTxsoQg==?= <jp@example.test>',
      'Subject: plain ascii',
      'Content-Type: text/plain; charset=x-unknown-charset',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      'caf=C3=A9 =3D ok=\nline',
      '',
    ].join('\n'))),
  ]);
  const m = parseMessage(raw);
  const h = readHeaders(m.header);
  assert.deepEqual(h.from, [{ name: 'こんにちは', address: 'jp@example.test' }]);
  assert.equal(decodePart(bodyNodes(m.root).text[0]!, m.parts.get('1')!).replace(/\r\n/g, '\n'), 'café = okline\n');
});

test('MIME: 주소 · 인코딩 단어 다듬기', () => {
  assert.equal(decodeWords('=?utf-8?q?a_b?= c'), 'a b c');
  assert.equal(decodeWords('=?UTF-8?B?7ZWc?= =?UTF-8?B?6riA?='), '한글');
  assert.equal(decodeWords('not =?bad'), 'not =?bad');
  assert.deepEqual(parseAddresses('"Kim (CEO)" <ceo@example.test> (comment), <bare@example.test>'), [{ name: 'Kim (CEO)', address: 'ceo@example.test' }, { name: null, address: 'bare@example.test' }]);
  assert.deepEqual(parseAddresses('Team: a@example.test, B <b@example.test>;'), [{ name: null, address: 'a@example.test' }, { name: 'B', address: 'b@example.test' }]);
  assert.deepEqual(parseAddresses(''), []);
});

test('HTML → 글: 스크립트 · 스타일 · 그림(추적 그림 포함)은 빠지고, 링크는 실제 주소가 보인다', () => {
  const t = htmlToText(HTML);
  assert.match(t, /안녕하세요 철수님/);
  assert.match(t, /자료 보기 \(https:\/\/docs\.example\.test\/a\?x=1&y=2\)/);
  for (const bad of ['alert', '<script', 'color:red', 'tracker.example.test', '<img', '<p', '<b>']) assert.equal(t.includes(bad), false, bad);
  assert.equal(htmlToText('<a href="javascript:alert(1)">눌러</a>'), '눌러', '자바스크립트 주소는 버린다');
  assert.equal(htmlToText('<a href="https://x.example.test/">https://x.example.test/</a>'), 'https://x.example.test/', '글과 주소가 같으면 한 번만');
  assert.equal(htmlToText('a&nbsp;&lt;b&gt;&#44608;&#xAE40;<br>c<div>d</div>'), 'a <b>김김\nc\nd');
});

test('대화 묶기에 쓸 제목 · 미리보기', () => {
  assert.equal(threadSubject('Re: RE: Fwd: 회의 안건'), '회의 안건');
  assert.equal(threadSubject('답장: 회신: [전달] 회의   안건'), '회의 안건');
  assert.equal(threadSubject('Re[2]: AW: Hello'), 'hello');
  assert.equal(previewOf('  가\n\n나   다  ', 200), '가 나 다');
  assert.equal(previewOf('x'.repeat(300), 10), `${'x'.repeat(10)}…`);
});
