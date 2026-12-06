// 되돌리기 3/4: 입력 줄 해석(/rollback · /undo · /retry). 웹 입력칸과 iris chat이 같이 쓰는 해석기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMAND_HELP, parseCommand } from '../src/core/chat-commands.ts';

test('/rollback 해석: 인자 없으면 목록, 번호(#도 받음), 번호 뒤 파일 하나(따옴표 뗌), 잘못된 번호는 오류', () => {
  assert.deepEqual(parseCommand('/rollback'), { type: 'rollback', n: null, file: null });
  assert.deepEqual(parseCommand('/rollback 3'), { type: 'rollback', n: 3, file: null });
  assert.deepEqual(parseCommand('/rollback #12 '), { type: 'rollback', n: 12, file: null });
  assert.deepEqual(parseCommand('/rollback 2 src/a.ts'), { type: 'rollback', n: 2, file: 'src/a.ts' });
  assert.deepEqual(parseCommand('/rollback 2 "내 파일.txt"'), { type: 'rollback', n: 2, file: '내 파일.txt' });
  for (const bad of ['/rollback abc', '/rollback 0', '/rollback -1', '/rollback 1.5']) {
    const r = parseCommand(bad);
    assert.equal(r.type, 'error', bad);
    assert.match((r as { message: string }).message, /\/rollback/);
  }
});

test('/undo · /retry 해석: 인자 없이만, 인자가 있으면 쓰는 법을 알린다. 본문 속 · // · 대문자는 글', () => {
  assert.deepEqual(parseCommand('/undo'), { type: 'undo' });
  assert.deepEqual(parseCommand('/retry '), { type: 'retry' });
  assert.equal(parseCommand('/undo 2').type, 'error');
  assert.equal(parseCommand('/retry now').type, 'error');
  assert.deepEqual(parseCommand('//undo'), { type: 'text', text: '/undo' });
  assert.deepEqual(parseCommand('/UNDO'), { type: 'text', text: '/UNDO' });
  assert.deepEqual(parseCommand('이건 /retry 해줘'), { type: 'text', text: '이건 /retry 해줘' });
});

test('/help 목록에 /rollback · /undo · /retry가 한 줄씩 있고, /undo 줄은 파일을 되돌리지 않는다고 적는다', () => {
  const keys = COMMAND_HELP.map(([k]) => k);
  assert.ok(keys.some((k) => k.startsWith('/rollback')), '/rollback');
  assert.ok(keys.some((k) => k === '/undo'), '/undo');
  assert.ok(keys.some((k) => k === '/retry'), '/retry');
  const undo = COMMAND_HELP.find(([k]) => k === '/undo')![1];
  assert.match(undo, /파일/);
});
