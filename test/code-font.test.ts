// 고정폭 글꼴은 코드 · 경로 · 파일 이름에만 쓰고, 한글이 섞인 값에는 쓰지 않는다(docs/ui-rules.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeFontOk } from '../web/src/codeFont.ts';

test('한글이 없는 코드 · 경로는 고정폭 글꼴을 쓴다', () => {
  assert.equal(codeFontOk('Bash: ls -la src/'), true);
  assert.equal(codeFontOk('web/src/pages/Chat.tsx'), true);
  assert.equal(codeFontOk(''), true);
});

test('한글(음절 · 자모 · 호환 자모)이 섞이면 본문 글꼴로 돌린다', () => {
  assert.equal(codeFontOk('docs/보고서.md'), false);
  assert.equal(codeFontOk('Grep: "대화 화면"'), false);
  assert.equal(codeFontOk('ㅎㅎ'), false);
  assert.equal(codeFontOk('ᄀ'), false);
});
