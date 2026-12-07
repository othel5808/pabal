// 대화 yolo 4/4(웹 · 서버 API): 세션 만들기 · 바꾸기에 yolo, 세션 읽기 · 목록 응답의 yolo, 켤 때 보일 안내, 웹의 확인 글 · 표시 글.
// 임시 홈 · 가짜 모델 · 0번 포트의 서버만 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { world } from './helpers.ts';
import type { Db, Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { allMessages, getSession } from '../src/core/sessions.ts';
import { YOLO_FROM_PLAN_NOTE } from '../src/core/session-settings.ts';
import { listEvents } from '../src/core/events.ts';
import { createApp } from '../src/server/server.ts';
import { CHAT_YOLO_TITLE, chatYoloConfirmText, chatYoloConfirmView } from '../web/src/chatYolo.ts';
import { settingLine } from '../web/src/settingLine.ts';

function setup() {
  const w = world({ verify: [] });
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const agent = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'ask' }, 't');
  const planner = addProfile(w.db, { name: 'planner', runner: 'native', account: account.id, model: 'fake-2', permission_mode: 'plan' }, 't');
  const { account: cx } = addAccount(w.db, { name: 'cx', runner: 'codex' }, 't');
  const codex = addProfile(w.db, { name: 'cx-agent', runner: 'codex', account: cx.id, permission_mode: 'ask' }, 't');
  return { ...w, agent, planner, codex };
}

async function withApp(db: Db) {
  const app = createApp(db, { port: 0, webDir: join(db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { origin: base, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any };
  };
  return { call, close: () => app.close() };
}

const yoloRecords = (db: Db, id: string): Row[] => allMessages(db, id).filter((m) => m.kind === 'setting' && (m.meta?.changes as Row[] | undefined)?.some((c) => c.field === 'yolo'));

test('서버 PATCH: yolo 켜고 끄기(웹 사용자 이름표) — 응답 · 세션 읽기 · 목록에 yolo, 끄면 승인 방식 그대로, 기록 · 사건이 남는다', async () => {
  const w = setup();
  const a = await withApp(w.db);
  try {
    const s = (await a.call('POST', '/api/sessions', { profile: w.agent.id })).json;
    assert.equal((await a.call('GET', `/api/sessions/${s.id}`)).json.settings.yolo, false);
    let r = await a.call('PATCH', `/api/sessions/${s.id}`, { yolo: true });
    assert.equal(r.status, 200);
    assert.equal(r.json.yolo_change, 'now');
    assert.equal(r.json.settings.yolo, true);
    assert.equal(r.json.settings.permission_mode, 'ask');
    assert.equal(Boolean(getSession(w.db, s.id).yolo), true);
    const d = (await a.call('GET', `/api/sessions/${s.id}`)).json;
    assert.equal(Boolean(d.yolo), true);
    assert.equal(d.settings.yolo, true);
    const list = (await a.call('GET', '/api/sessions?kind=chat')).json as Row[];
    assert.equal(Boolean(list.find((x) => x.id === s.id)!.yolo), true);
    const rec = yoloRecords(w.db, s.id);
    assert.equal(rec.length, 1);
    assert.equal(rec[0]!.meta.actor, 'user:web');
    r = await a.call('PATCH', `/api/sessions/${s.id}`, { yolo: false });
    assert.equal(r.json.yolo_change, 'now');
    assert.equal(r.json.settings.yolo, false);
    assert.equal(r.json.settings.permission_mode, 'ask');
    assert.equal(Boolean(((await a.call('GET', '/api/sessions?kind=chat')).json as Row[]).find((x) => x.id === s.id)!.yolo), false);
    assert.equal(yoloRecords(w.db, s.id).length, 2);
    assert.ok(listEvents(w.db, { limit: 500 }).filter((e: Row) => e.type === 'session.settings' && JSON.stringify(e).includes('"yolo"')).length >= 2, '켜고 끈 사건이 남는다');
  } finally {
    await a.close();
  }
});

test('서버 PATCH: 계획 방식에서 켜면 그 알림(yolo_note), 잘못된 값은 400으로 거절하고 아무것도 바꾸지 않는다', async () => {
  const w = setup();
  const a = await withApp(w.db);
  try {
    const s = (await a.call('POST', '/api/sessions', { profile: w.planner.id })).json;
    const r = await a.call('PATCH', `/api/sessions/${s.id}`, { yolo: true });
    assert.equal(r.json.yolo_note, YOLO_FROM_PLAN_NOTE);
    for (const bad of ['yes', 1, null, 'true']) {
      const b = await a.call('PATCH', `/api/sessions/${s.id}`, { yolo: bad, permission_mode: 'auto' });
      assert.equal(b.status, 400, JSON.stringify(bad));
      assert.equal(b.json.error.code, 'bad_value');
    }
    assert.equal(getSession(w.db, s.id).permission_mode, 'plan');
    assert.equal(Boolean(getSession(w.db, s.id).yolo), true);
  } finally {
    await a.close();
  }
});

test('서버 POST /api/sessions: yolo: true면 켜진 대화로 만든다(켠 기록이 남는다), 주지 않으면 꺼짐, 잘못된 값은 거절하고 만들지 않는다', async () => {
  const w = setup();
  const a = await withApp(w.db);
  try {
    const on = await a.call('POST', '/api/sessions', { profile: w.agent.id, yolo: true });
    assert.equal(on.status, 200);
    assert.equal(Boolean(on.json.yolo), true);
    assert.equal(Boolean(getSession(w.db, on.json.id).yolo), true);
    assert.equal(yoloRecords(w.db, on.json.id).length, 1);
    const off = await a.call('POST', '/api/sessions', { profile: w.agent.id });
    assert.equal(Boolean(getSession(w.db, off.json.id).yolo), false);
    const off2 = await a.call('POST', '/api/sessions', { profile: w.agent.id, yolo: false });
    assert.equal(Boolean(getSession(w.db, off2.json.id).yolo), false);
    const before = (await a.call('GET', '/api/sessions?kind=chat')).json.length;
    const bad = await a.call('POST', '/api/sessions', { profile: w.agent.id, yolo: 'on' });
    assert.equal(bad.status, 400);
    assert.equal((await a.call('GET', '/api/sessions?kind=chat')).json.length, before);
  } finally {
    await a.close();
  }
});

test('서버 GET /api/sessions/yolo-notes: 켤 때 보일 안내 — 계획 방식 알림 · 실행기의 다른 점(native는 없음), 읽기만 한다', async () => {
  const w = setup();
  const a = await withApp(w.db);
  try {
    const before = (await a.call('GET', '/api/sessions?kind=chat')).json.length;
    assert.deepEqual((await a.call('GET', `/api/sessions/yolo-notes?profile=${w.agent.id}&mode=ask`)).json, { notes: [] });
    assert.deepEqual((await a.call('GET', `/api/sessions/yolo-notes?profile=${w.agent.id}&mode=plan`)).json, { notes: [YOLO_FROM_PLAN_NOTE] });
    const cx = (await a.call('GET', `/api/sessions/yolo-notes?profile=${w.codex.id}&mode=ask`)).json.notes as string[];
    assert.equal(cx.length, 1);
    assert.match(cx[0]!, /읽기 전용 샌드박스/);
    assert.match((await a.call('GET', `/api/sessions/yolo-notes?profile=${w.codex.id}&mode=auto`)).json.notes[0], /yolo가 바꾸는 것이 없다/);
    // 프로필을 주지 않으면 기본 프로필로 본다
    assert.equal((await a.call('GET', '/api/sessions/yolo-notes?mode=ask')).status, 200);
    assert.equal((await a.call('GET', `/api/sessions/yolo-notes?profile=${w.agent.id}&mode=nope`)).status, 400);
    assert.equal((await a.call('GET', '/api/sessions?kind=chat')).json.length, before);
  } finally {
    await a.close();
  }
});

test('웹 확인 글: 풀리는 것 · 그대로인 것 · 끄면 돌아갈 승인 방식 · 큐 yolo와 따로 · 서버가 준 안내를 잇는다', () => {
  const t = chatYoloConfirmText('ask', ['계획 알림', 'Codex 다른 점']);
  for (const part of [/되돌리기 어려운/, /작업 폴더 밖/, /외부 동작/, /보호 경로/, /데이터 홈/, /끄면 켜기 전 승인 방식\(묻기\)/, /큐의 iris yolo와 따로/, /계획 알림/, /Codex 다른 점/]) assert.match(t, part);
  // 개발 중(서버 YOLO_ALLOWS_DATA_HOME = true): 데이터 홈은 막지 않는다고 알리고, 키체인 · iris connect는 막는다고 알린다
  assert.match(t, /개발 중에는 Iris 데이터 홈도 막지 않습니다/);
  assert.match(t, /키체인 읽기 · iris connect는 막습니다/);
  assert.doesNotMatch(t, /데이터 홈 · 키체인 읽기 · iris connect는 막습니다/);
  assert.match(CHAT_YOLO_TITLE, /^대화 YOLO/);
});

test('웹 확인 대화상자: 실행기 안내를 읽어 보인 뒤에만 켤 수 있다 — 읽는 중은 기다림, 읽기 실패는 켜지 않고 다시 읽기', () => {
  const wait = chatYoloConfirmView('ask', { data: undefined, error: null });
  assert.equal(wait.action, 'wait');
  const failed = chatYoloConfirmView('ask', { data: undefined, error: '서버 오류' });
  assert.equal(failed.action, 'retry');
  assert.match(failed.description, /실행기 안내를 읽지 못해 켤 수 없습니다/);
  assert.match(failed.description, /서버 오류/);
  const ok = chatYoloConfirmView('ask', { data: { notes: ['Codex 다른 점'] }, error: null });
  assert.equal(ok.action, 'confirm');
  assert.match(ok.description, /Codex 다른 점/);
  // 한 번 읽은 안내가 있으면 그 뒤의 다시 읽기 실패에도 그 안내로 켤 수 있다(안내는 이미 보였다).
  assert.equal(chatYoloConfirmView('ask', { data: { notes: ['Codex 다른 점'] }, error: '잠깐 끊김' }).action, 'confirm');
  const chat = readFileSync(new URL('../web/src/pages/Chat.tsx', import.meta.url), 'utf8');
  const dialog = chat.slice(chat.indexOf('function ChatYoloConfirm'), chat.indexOf('function ChatYoloBanner'));
  assert.match(dialog, /chatYoloConfirmView\(/);
  assert.match(dialog, /view\.action !== 'confirm'/);
});

test('기록 속 설정 줄: yolo 바뀜을 "대화 YOLO 꺼짐 → 켜짐"으로 보인다', () => {
  const at = new Date(2026, 11, 5, 12, 3).getTime();
  assert.equal(settingLine({ changes: [{ field: 'yolo', from: false, to: true }], actor: 'user:web', applied: 'now' }, at), '설정 바뀜 · 12:03 · 웹에서 · 대화 YOLO 꺼짐에서 켜짐으로');
});

test('화면 잇기: 대화 · 초안 모두 켜기(confirm yolo)는 확인 대화상자를 거치고, 위쪽 표시 · 스위치 · 목록 배지가 있다', () => {
  const chat = readFileSync(new URL('../web/src/pages/Chat.tsx', import.meta.url), 'utf8');
  const conv = chat.slice(chat.indexOf('function Conversation'), chat.indexOf('export function DraftConversation'));
  const draft = chat.slice(chat.indexOf('export function DraftConversation'), chat.indexOf('export function SessionList'));
  assert.match(conv, /act\.kind === 'patch' && act\.confirm === 'yolo'[\s\S]{0,200}setYoloAsk\(true\)/);
  assert.match(conv, /<ChatYoloBanner/);
  assert.match(conv, /<ChatYoloConfirm/);
  assert.match(conv, /onAskYolo=\{\(\) => setYoloAsk\(true\)\}/);
  assert.match(draft, /act\.kind === 'draft' && act\.confirm === 'yolo'[\s\S]{0,200}setYoloAsk\(act\.message\)/);
  assert.match(draft, /<ChatYoloBanner/);
  assert.match(draft, /<ChatYoloConfirm/);
  assert.match(draft, /<YoloField/);
  assert.match(chat.slice(chat.indexOf('export function SessionList')), /s\.yolo\) && <Badge variant="error" label="YOLO"/);
});
