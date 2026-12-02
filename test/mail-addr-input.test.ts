// 메일 쓰기 화면의 주소 칸: 표시 이름에 쉼표가 있어도 한 사람으로 저장된다(답장 자동 채움 포함).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addrField, addrInput, addrsField } from '../web/src/addr.ts';
import { cleanAddresses } from '../src/connect/mail-drafts.ts';

const roundTrip = (text: string) => cleanAddresses(addrInput(text), '받는이');

test('주소 칸: 쉼표 · 기호가 있는 표시 이름은 따옴표로 채우고, 다시 읽으면 같은 사람이다', () => {
  const people = [
    { name: 'Kim, Chulsoo', address: 'chulsoo@example.test' },
    { name: '이영희', address: 'yh@example.test' },
    { name: 'Team: Ops "A"', address: 'ops@example.test' },
    { address: 'plain@example.test' },
  ];
  const text = addrsField(people);
  assert.equal(addrField(people[0]), '"Kim, Chulsoo" <chulsoo@example.test>');
  assert.deepEqual(roundTrip(text), people);
});

test('주소 칸: 손으로 쓴 글 — 따옴표 없는 쉼표 이름, 줄바꿈 · 세미콜론 구분, 맨 주소', () => {
  assert.deepEqual(roundTrip('Kim, Chulsoo <chulsoo@example.test>, b@example.test'), [
    { name: 'Kim, Chulsoo', address: 'chulsoo@example.test' },
    { address: 'b@example.test' },
  ]);
  assert.deepEqual(roundTrip('a@example.test; 박, 민수 <ms@example.test>\nc@example.test'), [
    { address: 'a@example.test' },
    { name: '박, 민수', address: 'ms@example.test' },
    { address: 'c@example.test' },
  ]);
  assert.deepEqual(addrInput(' , \n'), []);
  // 이름 없는 맨 주소 앞의 @ 없는 조각은 이름으로 붙이지 않는다 — 서버가 잘못된 주소로 알린다.
  assert.deepEqual(addrInput('oops, a@example.test'), ['oops', 'a@example.test']);
  assert.throws(() => roundTrip('oops, a@example.test'), /올바르지 않습니다/);
});
