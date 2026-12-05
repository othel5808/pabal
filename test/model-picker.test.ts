// 웹의 공용 모델 선택 창(web/src/components/ModelPicker.tsx)이 쓰는 순수 계산: 조회 주소, 목록 줄, 검색, 알림 한 줄.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BASE_MODEL, customModel, modelsPath, pickerView, triggerText, type ModelGroup } from '../web/src/modelPicker.ts';

const group = (over: Partial<ModelGroup> = {}): ModelGroup => ({
  runner: 'claude',
  account: null,
  items: [
    { id: 'opus', label: '별칭 — 최신 Opus', source: 'default' },
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', source: 'default' },
    { id: 'claude-sonnet-5-5', source: 'live' },
    { id: 'my-old-model', source: 'used' },
  ],
  fetched_at: 1,
  live: true,
  reason: null,
  cached: false,
  ...over,
});
const base = { label: '프로필 기본 · claude-opus-5-5', description: '프로필에 적힌 모델' };

test('조회 주소: 실행기 · 계정 · 새로 받기. 실행기를 모르면 조회하지 않는다', () => {
  assert.equal(modelsPath('claude', null), '/api/models?runner=claude');
  assert.equal(modelsPath('native', 'acc_1'), '/api/models?runner=native&account=acc_1');
  assert.equal(modelsPath('native', 'acc 1', true), '/api/models?runner=native&account=acc%201&refresh=1');
  assert.equal(modelsPath(null, 'acc_1'), null);
  assert.equal(modelsPath(undefined, null), null);
});

test('목록 줄: 프로필 기본이 맨 앞, 받은 목록 순서 그대로, 지금 값이 표시된다', () => {
  const v = pickerView({ groups: [group()], current: 'claude-opus-5-5', base, query: '' });
  assert.deepEqual(v.rows.map((r) => r.value), [BASE_MODEL, 'opus', 'claude-opus-5-5', 'claude-sonnet-5-5', 'my-old-model']);
  assert.deepEqual(v.rows.filter((r) => r.isCurrent).map((r) => r.value), ['claude-opus-5-5']);
  assert.equal(v.rows[0]!.label, '프로필 기본 · claude-opus-5-5');
  assert.equal(v.rows[1]!.description, '별칭 — 최신 Opus');
  assert.equal(v.rows[3]!.description, undefined);
  assert.equal(v.rows[4]!.description, '프로필 · 대화에 적혀 있던 이름');
  assert.equal(v.currentText, 'claude-opus-5-5');
  assert.equal(v.notice, null);
  assert.equal(v.emptyText, null);
});

test('지금 값이 프로필 기본이면 그 줄이 표시되고, 목록 밖의 지금 값은 목록 맨 앞에 든다', () => {
  const d = pickerView({ groups: [group()], current: null, base, query: '' });
  assert.deepEqual(d.rows.filter((r) => r.isCurrent).map((r) => r.value), [BASE_MODEL]);
  assert.equal(d.currentText, '프로필 기본 · claude-opus-5-5');
  const out = pickerView({ groups: [group()], current: 'brand-new', base, query: '' });
  assert.deepEqual(out.rows.map((r) => r.value).slice(0, 3), [BASE_MODEL, 'brand-new', 'opus']);
  assert.equal(out.rows[1]!.isCurrent, true);
  assert.equal(out.rows[1]!.description, '목록에 없는 이름');
  // 기본 줄이 없는 곳(프로필 화면)에서 값이 비어 있으면 "고르지 않음".
  const none = pickerView({ groups: [group()], current: null, base: null, query: '' });
  assert.equal(none.rows[0]!.value, 'opus');
  assert.equal(none.currentText, '고르지 않음');
  assert.equal(none.rows.some((r) => r.isCurrent), false);
});

test('검색: 이름 · 표시 이름을 대소문자 없이 거른다. 프로필 기본 줄은 남는다', () => {
  const v = pickerView({ groups: [group()], current: null, base, query: ' OPUS ' });
  assert.deepEqual(v.rows.map((r) => r.value), [BASE_MODEL, 'opus', 'claude-opus-5-5']);
  // 표시 이름으로도 찾는다.
  assert.deepEqual(pickerView({ groups: [group()], current: null, base: null, query: '별칭' }).rows.map((r) => r.value), ['opus']);
  const no = pickerView({ groups: [group()], current: null, base, query: 'zzz' });
  assert.deepEqual(no.rows.map((r) => r.value), [BASE_MODEL]);
  assert.equal(no.emptyText, '“zzz”에 맞는 모델이 목록에 없습니다. “직접 적기”로 넣을 수 있습니다.');
});

test('알림 한 줄: 받는 중 · 실패 · 기본 목록을 보여 주는 중', () => {
  const loading = pickerView({ current: 'x-model', base, query: '' });
  assert.equal(loading.notice, '목록을 받는 중입니다. 기다리지 않고 “직접 적기”로 넣을 수 있습니다.');
  // 받는 중에도 프로필 기본 · 지금 값은 보인다.
  assert.deepEqual(loading.rows.map((r) => r.value), [BASE_MODEL, 'x-model']);
  assert.equal(loading.emptyText, null);
  const failed = pickerView({ error: '서버에 닿지 못했습니다', current: null, base, query: '' });
  assert.equal(failed.notice, '목록을 받지 못했습니다(서버에 닿지 못했습니다). “직접 적기”로 넣을 수 있습니다.');
  assert.deepEqual(failed.rows.map((r) => r.value), [BASE_MODEL]);
  // 앞서 받은 목록이 있으면 실패해도 그 목록은 남는다.
  const stale = pickerView({ groups: [group()], error: '끊김', current: null, base, query: '' });
  assert.equal(stale.rows.length, 5);
  assert.equal(stale.failed, true);
  assert.equal(pickerView({ groups: [group()], current: null, base, query: '' }).failed, false);
  // 새로 받기가 실패하면 앞서 받은 목록을 보여 주는 중이라는 것과 직접 적을 수 있다는 것을 알린다.
  assert.equal(stale.notice, '목록을 새로 받지 못했습니다(끊김). 앞서 받은 목록을 그대로 보여 줍니다. “직접 적기”로 넣을 수 있습니다.');
  // 앞서 받은 목록이 기본 목록이었으면 그 사실도 함께 남는다.
  assert.equal(
    pickerView({ groups: [group({ live: false, reason: null })], error: '끊김', current: null, base, query: '' }).notice,
    '목록을 새로 받지 못했습니다(끊김). 앞서 받은 목록을 그대로 보여 줍니다. “직접 적기”로 넣을 수 있습니다. 실시간 조회가 아닌 기본 목록입니다.',
  );
  const fallback = pickerView({ groups: [group({ live: false, reason: 'Claude Code는 모델 목록을 내주지 않아 코드에 적어 둔 목록을 씁니다.' })], current: null, base, query: '' });
  assert.equal(fallback.notice, '실시간 조회가 아닌 기본 목록입니다 — Claude Code는 모델 목록을 내주지 않아 코드에 적어 둔 목록을 씁니다.');
  assert.equal(pickerView({ groups: [group({ live: false, reason: null })], current: null, base, query: '' }).notice, '실시간 조회가 아닌 기본 목록입니다.');
  // 목록이 비었으면 그 사실을 알린다.
  assert.equal(pickerView({ groups: [group({ items: [] })], current: null, base: null, query: '' }).emptyText, '보여 줄 모델이 없습니다. “직접 적기”로 넣을 수 있습니다.');
});

test('계정을 고르지 않아 묶음이 여럿이면 한 목록으로 합치고(같은 이름은 한 번), 조회가 안 된 계정의 까닭을 계정 이름과 함께 알린다', () => {
  const a = group({ runner: 'native', account: { id: 'acc_a', name: '가' }, items: [{ id: 'm-1', source: 'live' }, { id: 'm-2', source: 'live' }] });
  const b = group({ runner: 'native', account: { id: 'acc_b', name: '나' }, items: [{ id: 'm-2', source: 'default' }, { id: 'm-3', source: 'used' }], live: false, reason: '환경 변수 KEY_B 가 비어 있어 목록을 조회하지 못했습니다.' });
  const v = pickerView({ groups: [a, b], current: null, base: null, query: '' });
  assert.deepEqual(v.rows.map((r) => r.value), ['m-1', 'm-2', 'm-3']);
  assert.equal(v.notice, '실시간 조회가 아닌 기본 목록입니다 — 나: 환경 변수 KEY_B 가 비어 있어 목록을 조회하지 못했습니다.');
});

test('직접 적기: 앞뒤 공백을 떼고, 비면 넣지 않는다. 단추 글은 지금 값', () => {
  assert.equal(customModel('  my-model '), 'my-model');
  assert.equal(customModel('   '), null);
  assert.equal(triggerText('claude-x', base), 'claude-x');
  assert.equal(triggerText(null, base), '프로필 기본 · claude-opus-5-5');
  assert.equal(triggerText('', null), '고르지 않음');
});
