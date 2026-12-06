// 상태 보기 1/4: 입력 줄 해석(/context · /agents). 웹 입력칸과 iris chat이 같이 쓰는 해석기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMAND_HELP, parseCommand } from '../src/core/chat-commands.ts';

test('/context · /agents 해석', () => {
  assert.deepEqual(parseCommand('/context'), { type: 'context' });
  assert.deepEqual(parseCommand('/context  '), { type: 'context' });
  assert.deepEqual(parseCommand('/agents'), { type: 'agents' });
  assert.equal(parseCommand('/context all').type, 'error', '뒤에 붙는 것은 받지 않는다(범주는 늘 다 보인다)');
  assert.equal(parseCommand('/agents x').type, 'error');
  assert.deepEqual(parseCommand('//context'), { type: 'text', text: '/context' });
  assert.deepEqual(parseCommand('/Context'), { type: 'text', text: '/Context' });
});

test('/context · /agents가 명령 목록에 한 줄씩 있다', () => {
  assert.equal(COMMAND_HELP.filter(([c]) => c === '/context').length, 1);
  assert.equal(COMMAND_HELP.filter(([c]) => c === '/agents').length, 1);
});
