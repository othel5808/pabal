// 화면 관제실 남은 것 3/5(작업 t_ab0b371f): 대화 화면의 폭별 배치 로직(web/src/chatLayout.ts).
// 가운데 폭에서 대화 목록을 접는 계산, 긴 폴더 경로를 가운데에서 줄이기, 휴대전화 폭의 설정 줄 한 줄 요약. 순수 함수만 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHAT_LIST_WIDTH, CHAT_ROOM_MIN, chatListMode, draftSummary, folderChars, middleEllipsis, settingsSummary } from '../web/src/chatLayout.ts';
import { draftView, newDraft, type DraftContext } from '../web/src/chatDraft.ts';
import { settingsView, type SettingsState } from '../web/src/chatSettings.ts';

test('대화 목록: 넓은 폭이면 옆에 붙이고, 붙이면 대화 칸이 CHAT_ROOM_MIN 아래로 줄 때는 접는다', () => {
  const base = { narrow: false, hasOpen: true, listOpen: false };
  // 1280폭(왼쪽 메뉴를 뺀 대화 화면 틀 ≈ 1020): 붙인다.
  assert.equal(chatListMode({ ...base, pageWidth: 1020 }), 'docked');
  // 900폭(틀 ≈ 640): 붙이면 대화 칸이 340 — 접고 여는 단추만 둔다.
  assert.equal(chatListMode({ ...base, pageWidth: 640 }), 'rail');
  // 경계: 목록을 붙여도 대화 칸이 꼭 CHAT_ROOM_MIN이면 붙인다, 1px 모자라면 접는다.
  assert.equal(chatListMode({ ...base, pageWidth: CHAT_LIST_WIDTH + CHAT_ROOM_MIN }), 'docked');
  assert.equal(chatListMode({ ...base, pageWidth: CHAT_LIST_WIDTH + CHAT_ROOM_MIN - 1 }), 'rail');
  // 접힌 폭에서 여는 단추를 눌렀으면 편다.
  assert.equal(chatListMode({ ...base, pageWidth: 640, listOpen: true }), 'open');
  // 재기 전(null)은 지금처럼 붙인다.
  assert.equal(chatListMode({ ...base, pageWidth: null }), 'docked');
});

test('대화 목록: 열린 대화가 없으면 접지 않고, 휴대전화 폭은 지금처럼 목록 · 대화를 나눠 보인다', () => {
  assert.equal(chatListMode({ narrow: false, hasOpen: false, pageWidth: 640, listOpen: false }), 'docked');
  assert.equal(chatListMode({ narrow: true, hasOpen: true, pageWidth: 390, listOpen: false }), 'hidden');
  assert.equal(chatListMode({ narrow: true, hasOpen: true, pageWidth: 390, listOpen: true }), 'hidden');
});

test('긴 경로는 앞뒤를 남기고 가운데를 …로 줄인다', () => {
  const p = '/private/tmp/claude-501/s/015545745804/scratchpad/shop';
  const s = middleEllipsis(p, 30);
  assert.equal([...s].length, 30);
  assert.ok(s.includes('…'), s);
  assert.ok(s.startsWith('/private'), s);
  assert.ok(s.endsWith('scratchpad/shop'), s); // 끝(폴더 이름)을 앞보다 더 남긴다
  // 짧으면 그대로.
  assert.equal(middleEllipsis('/tmp/a', 30), '/tmp/a');
  assert.equal(middleEllipsis(p, p.length), p);
  // 아주 작은 한도에서도 길이를 넘지 않는다.
  assert.equal([...middleEllipsis(p, 1)].length, 1);
  assert.equal([...middleEllipsis(p, 5)].length, 5);
  assert.equal(middleEllipsis(p, 0), '');
});

test('폴더 칸의 글자 한도: 휴대전화 폭이 더 작다', () => {
  assert.ok(folderChars(true) < folderChars(false));
  assert.ok(folderChars(true) >= 24);
});

const state = (over: Partial<SettingsState> = {}): SettingsState => ({
  session_id: 's_1',
  kind: 'chat',
  project: { id: 'p_1', name: '사용량-줄' },
  cwd: '/tmp/x',
  profile: { id: 'pr_1', name: '도우미', runner: 'native', model: 'fake-1' },
  model: 'fake-1',
  model_source: 'profile',
  permission_mode: 'ask',
  next_mode: null,
  yolo: false,
  next_yolo: null,
  started: true,
  busy: false,
  blocked: { project: null, profile: null, permission_mode: null },
  ...over,
});

test('설정 줄 한 줄 요약: 프로젝트 · 모델 · 승인 방식 · YOLO (· 창)', () => {
  assert.equal(settingsSummary(settingsView(state()), { yolo: true }), '사용량-줄 · fake-1 · 묻기 · YOLO 꺼짐');
  assert.equal(settingsSummary(settingsView(state({ yolo: true, permission_mode: 'edit' })), { yolo: true, context: '창 41%' }), '사용량-줄 · fake-1 · 수정 자동 · YOLO 켜짐 · 창 41%');
  // 이 대화에서 고른 모델은 그 이름, 프로젝트가 없으면 기본 작업 공간.
  assert.equal(settingsSummary(settingsView(state({ project: null, model: 'opus', model_source: 'session' })), { yolo: true }), '기본 작업 공간 · opus · 묻기 · YOLO 꺼짐');
  // 모델이 비면 기본 모델. YOLO 칸이 없는 화면이면 YOLO를 적지 않는다.
  assert.equal(settingsSummary(settingsView(state({ model: null, profile: { id: 'pr_1', name: '도우미', runner: 'native', model: null } })), { yolo: false }), '사용량-줄 · 기본 모델 · 묻기');
});

test('설정 줄 한 줄 요약: 다음 턴부터 바뀔 것이 걸려 있으면 함께 적는다', () => {
  const s = settingsSummary(settingsView(state({ busy: true, next_mode: { mode: 'auto' } })), { yolo: true });
  assert.equal(s, '사용량-줄 · fake-1 · 묻기 · YOLO 꺼짐 · 다음 턴부터 자동');
  const y = settingsSummary(settingsView(state({ busy: true, next_yolo: { on: true } })), { yolo: true });
  assert.equal(y, '사용량-줄 · fake-1 · 묻기 · YOLO 꺼짐 · 다음 턴부터 YOLO 켜짐');
});

// 새 대화 초안도 휴대전화 폭에서 같은 한 줄 요약으로 접는다(1회차 검토 B1).
test('새 대화 초안의 설정 줄 한 줄 요약: 프로젝트 · 모델 · 승인 방식 · YOLO', () => {
  const ctx = {
    defaults: { project: { id: 'p_1', name: '사용량-줄', path: '/tmp/x' }, cwd: '/tmp/x', profile: { id: 'pr_1', name: '도우미', runner: 'native', model: 'fake-1', permission_mode: 'edit' }, permission_mode: 'edit' },
    projects: [{ id: 'p_1', name: '사용량-줄', path: '/tmp/x' }],
    profiles: [{ id: 'pr_1', name: '도우미', runner: 'native', model: 'fake-1', permission_mode: 'edit' }],
  } as unknown as DraftContext;
  const d = { ...newDraft('p_1') };
  assert.equal(draftSummary(draftView(d, ctx), false), '사용량-줄 · fake-1 · 수정 자동 · YOLO 꺼짐');
  assert.equal(draftSummary(draftView({ ...d, yolo: true, model: 'opus' }, ctx), true), '사용량-줄 · opus · 수정 자동 · YOLO 켜짐');
  // 기본값을 읽는 중이면 승인 방식을 적지 않는다(아직 모른다).
  const loading = draftView(newDraft('p_2'), ctx);
  assert.ok(!draftSummary(loading, false).includes(' ·  · '), draftSummary(loading, false));
});
