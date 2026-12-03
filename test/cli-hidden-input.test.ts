// CLI 로그인의 붙여넣기 입력: 터미널(TTY)이면 에코를 끄고 받는다 — 돌아온 주소 · 인증 코드가 화면 · 터미널 기록에 남지 않는다.
// 실제 터미널 대신 isTTY · setRawMode를 흉내 낸 스트림으로 확인한다(값은 지어낸 것).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { readInputLines } from '../src/cli/connect.ts';

function fakeTty() {
  const s = new PassThrough() as PassThrough & { isTTY: boolean; setRawMode: (on: boolean) => void; raw: boolean[] };
  s.isTTY = true;
  s.raw = [];
  s.setRawMode = (on: boolean) => void s.raw.push(on);
  return s;
}

const CODE = '4/0Fake-Auth-Code_abcdefghijklmnop';
const BACK = `http://127.0.0.1:53111/?state=st-fake&code=${encodeURIComponent(CODE)}&scope=x`;

test('TTY: 붙여 넣은 주소를 에코하지 않고 줄로 받는다(raw 모드 · 받음만 알림)', async () => {
  const input = fakeTty();
  let written = '';
  const lines: string[] = [];
  let cancelled = 0;
  const r = readInputLines(input, { write: (s) => (written += s), onLine: (l) => lines.push(l), onCancel: () => cancelled++ });
  assert.deepEqual(input.raw, [true], '터미널이면 raw 모드(에코 꺼짐)로 바꾼다');
  // 붙여넣기는 여러 조각으로 올 수 있고, 괄호 붙여넣기 표시가 섞일 수 있다.
  input.write('\u001b[200~' + BACK.slice(0, 20));
  input.write(BACK.slice(20) + '\u001b[201~\r');
  await new Promise((res) => setImmediate(res));
  assert.deepEqual(lines, [BACK]);
  assert.equal(written.includes(CODE), false, '코드가 화면에 나가지 않는다');
  assert.equal(written.includes('code='), false);
  assert.match(written, /받았습니다/, '받았다는 것만 알린다');
  // 지우기(백스페이스)도 화면에 내지 않고 처리한다.
  input.write('yx\u007f\r');
  await new Promise((res) => setImmediate(res));
  assert.deepEqual(lines, [BACK, 'y']);
  // Ctrl-C는 raw 모드에서 신호가 오지 않으므로 직접 그만둔다.
  input.write('\u0003');
  await new Promise((res) => setImmediate(res));
  assert.equal(cancelled, 1);
  r.close();
  assert.deepEqual(input.raw, [true, false], '끝나면 raw 모드를 되돌린다');
});

test('TTY 아님(파이프): 줄 단위로 그대로 받고 raw 모드를 건드리지 않는다', async () => {
  const input = new PassThrough() as PassThrough & { isTTY?: boolean };
  const lines: string[] = [];
  let written = '';
  const r = readInputLines(input, { write: (s) => (written += s), onLine: (l) => lines.push(l), onCancel: () => {} });
  input.write(`${BACK}\n`);
  await new Promise((res) => setImmediate(res));
  assert.deepEqual(lines, [BACK]);
  assert.equal(written.includes(CODE), false);
  r.close();
});
