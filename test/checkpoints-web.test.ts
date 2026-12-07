// 되돌리기 4/4(웹): 입력칸의 /rollback · /undo · /retry가 고르는 할 일, 대화상자 · 결과 줄의 글, 대화 화면의 스냅숏 한 줄 · undo로 뺀 묶음 한 줄.
// 화면 없이 순수 함수(web/src/chatRollback.ts · chatSettings.ts inputAction · transcriptGroups.ts)를 시험하고,
// 마지막 시험은 임시 홈 · 대본 모델 · 0번 포트의 서버 응답을 그 함수들에 그대로 넣어 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { world } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { addMessage, createSession, enqueueTurn } from '../src/core/sessions.ts';
import { takeCheckpoint } from '../src/core/checkpoints.ts';
import { HISTORY_BUSY_MESSAGE as CORE_HISTORY_BUSY, RESTORE_BUSY_MESSAGE as CORE_RESTORE_BUSY } from '../src/core/session-undo.ts';
import { createApp } from '../src/server/server.ts';
import { getSettings, updateSettings } from '../src/core/settings.ts';
import {
  CHECKPOINTS_OFF_TEXT, HISTORY_BUSY_MESSAGE, boardInputAction, restoredUndos, RESTORE_BUSY_MESSAGE, checkpointLineText, checkpointNotes, checkpointRow, restorePreviewView, restoreResultText,
  rollbackListText, undoConfirmText, undoneLineText, undoResultText, checkpointSettingsText, type CheckpointItem, type CheckpointList,
} from '../web/src/chatRollback.ts';
import { inputAction, type SettingsState } from '../web/src/chatSettings.ts';
import { buildTranscriptItems, groupExchanges } from '../web/src/transcriptGroups.ts';

const profiles = [{ id: 'pf_n', name: '하네스', runner: 'native', model: 'model-x', permission_mode: 'ask' }];
const settings = {
  session_id: 's_1', kind: 'chat', project: null, cwd: '/tmp/example/ws', profile: profiles[0]!, model: 'model-x', model_source: 'profile', permission_mode: 'ask',
  next_mode: null, started: true, busy: false, yolo: false, blocked: { project: null, profile: null, permission_mode: null },
} as unknown as SettingsState;
const ctx = (busy = false) => ({ settings, projects: [], profiles, busy });

const cp = (o: Partial<CheckpointItem> & { n: number }): CheckpointItem => ({ ts: 1000 * o.n, reason: 'turn', turn_id: null, label: '요청 앞', cwd: '/tmp/example/ws', changed: 2, skipped: [], ...o });

test('입력칸: /rollback · /undo · /retry는 보내지 않고 되돌리기 할 일로 — 도는 중이면 바꾸는 것만 거절(목록은 된다)', () => {
  assert.deepEqual(inputAction('/rollback', ctx()), { kind: 'history', command: { type: 'rollback', n: null, file: null } });
  assert.deepEqual(inputAction('/rollback 3 src/a.txt', ctx()), { kind: 'history', command: { type: 'rollback', n: 3, file: 'src/a.txt' } });
  assert.deepEqual(inputAction('/undo', ctx()), { kind: 'history', command: { type: 'undo' } });
  assert.deepEqual(inputAction('/retry', ctx()), { kind: 'history', command: { type: 'retry' } });
  assert.equal(inputAction('/rollback x', ctx()).kind, 'error', '쓰는 법 안내');
  assert.equal(inputAction('/undo 2', ctx()).kind, 'error');

  assert.deepEqual(inputAction('/rollback', ctx(true)), { kind: 'history', command: { type: 'rollback', n: null, file: null } }, '목록은 도는 중에도');
  assert.deepEqual(inputAction('/rollback 1', ctx(true)), { kind: 'error', message: RESTORE_BUSY_MESSAGE });
  assert.deepEqual(inputAction('/undo', ctx(true)), { kind: 'error', message: HISTORY_BUSY_MESSAGE });
  assert.deepEqual(inputAction('/retry', ctx(true)), { kind: 'error', message: HISTORY_BUSY_MESSAGE });
  // 서버가 본 도는 중(settings.busy)도 거절한다.
  assert.equal(inputAction('/undo', { settings: { ...settings, busy: true }, projects: [], profiles }).kind, 'error');
  // 서버와 같은 말.
  assert.equal(HISTORY_BUSY_MESSAGE, CORE_HISTORY_BUSY);
  assert.equal(RESTORE_BUSY_MESSAGE, CORE_RESTORE_BUSY);
});

test('/rollback 목록: 시각 · 어느 요청 앞(요청 글 앞부분) · 바뀐 파일 수, 꺼져 있으면 켜는 법, CLI 실행기면 다른 점', () => {
  const inputs = new Map([['turn_a', '로그인 화면의 버튼 색을 바꾸고 시험을 돌려 주세요 그리고 아주 긴 설명이 이어집니다 끝']]);
  const a = checkpointRow(cp({ n: 1, turn_id: 'turn_a', skipped: ['big.bin'] }), inputs);
  assert.match(a.title, /^#1 요청 앞 — "로그인 화면의 버튼 색을/);
  assert.match(a.title, /…"$/, '긴 요청 글은 자른다');
  assert.equal(a.detail, '바뀐 파일 2개 · 큰 파일 1개 건너뜀');
  assert.equal(a.isRestore, false);
  assert.equal(checkpointRow(cp({ n: 2, turn_id: 'turn_gone' }), inputs).title, '#2 요청 앞(turn_gone)');
  const r = checkpointRow(cp({ n: 3, reason: 'restore', label: '#1 복원 직전' }), inputs);
  assert.equal(r.title, '#3 #1 복원 직전');
  assert.equal(r.isRestore, true);

  assert.equal(rollbackListText({ items: [], enabled: false, runner_note: '' }), `이 대화에는 스냅숏이 없습니다. ${CHECKPOINTS_OFF_TEXT}`);
  assert.doesNotMatch(CHECKPOINTS_OFF_TEXT, /[→↗›]/, "켜는 곳 안내에 화살표가 없다");
  assert.match(rollbackListText({ items: [], enabled: true, runner_note: '' }), /그 앞에 남깁니다\.$/);
  const full = rollbackListText({ items: [cp({ n: 1 })], enabled: true, runner_note: 'Claude 실행기 대화는 …' });
  assert.match(full, /^스냅숏 1개 \(작업 폴더 \/tmp\/example\/ws\)/);
  assert.match(full, /Claude 실행기 대화는 …$/);
  assert.doesNotMatch(full, /꺼져 있습니다/);
});

test('/rollback <번호>의 확인 대화상자: 바뀔 파일 모두 · 손으로 고친 파일 표시와 알림 · 건너뛴 큰 파일 · 바뀔 것이 없으면 되돌리지 않음', () => {
  const files = Array.from({ length: 30 }, (_, i) => ({ path: `f${i}.txt`, action: 'modify' as const, hand_edited: i === 0 }));
  const v = restorePreviewView({ n: 2, cwd: '/w', file: null, files: [...files, { path: 'new.txt', action: 'delete', hand_edited: false }, { path: 'gone.txt', action: 'create', hand_edited: true }], skipped: ['big.bin'], check: 'c', runner_note: '' });
  assert.equal(v.empty, false);
  assert.equal(v.title, '스냅숏 #2로 되돌릴까요?');
  assert.equal(v.rows.length, 32, '자르지 않는다');
  assert.deepEqual(v.rows.at(-1), { path: 'gone.txt', action: '다시 만듦', hand: true });
  assert.deepEqual(v.rows.at(-2), { path: 'new.txt', action: '지움', hand: false });
  assert.match(v.notes[0]!, /손으로 고친 것으로 보이는 파일 2개/);
  assert.match(v.notes[1]!, /스냅숏에 없는 파일 1개는 손대지 않습니다: big\.bin/);

  const one = restorePreviewView({ n: 2, cwd: '/w', file: 'a.txt', files: [], skipped: [], check: 'c', runner_note: 'Codex 실행기 …' });
  assert.equal(one.empty, true);
  assert.match(one.description, /바뀔 파일이 없습니다 — 작업 폴더가 이미 스냅숏 #2의 a\.txt과 같습니다/);
  assert.deepEqual(one.notes, ['Codex 실행기 …']);
  assert.equal(restoreResultText(2, 'a.txt', { undo: 5, files: [1] }), '스냅숏 #2의 a.txt로 되돌림 — 파일 1개 · 되돌리기를 되돌리려면 /rollback 5');
});

test('/undo 확인 글: 무엇이 빠지는지 · 파일은 되돌리지 않는다 · /rollback · 실행기 차이', () => {
  const t = undoConfirmText({ message_id: 3, messages: 4, text: '파일을 고쳐 줘', files_note: '대화 기록에서만 뺍니다 — 파일은 되돌리지 않습니다. 작업 폴더를 되돌리려면 /rollback(스냅숏 목록)을 쓰세요.', runner_note: '' });
  assert.match(t, /메시지 4개 — 요청 "파일을 고쳐 줘"/);
  assert.match(t, /파일은 되돌리지 않습니다/);
  assert.match(t, /\/rollback/);
  assert.equal(undoResultText({ removed: 4 }), '뺐습니다 — 메시지 4개. 파일은 그대로입니다(작업 폴더를 되돌리려면 /rollback).');
});

test('대화 화면 한 줄: 요청 앞 스냅숏 = 남김, 복원 직전 스냅숏 = 되돌림. CLI 실행기 차이는 첫 줄 뒤에 한 번', () => {
  assert.equal(checkpointLineText(cp({ n: 1 })), '⎌ 스냅숏 #1 남김 — 이 요청 앞 · 바뀐 파일 2개 · 되돌리려면 /rollback 1');
  assert.equal(checkpointLineText(cp({ n: 4, reason: 'restore', label: '#2 src/a.txt 복원 직전' }), true), '⎌ 스냅숏 #2의 src/a.txt로 되돌림 — 되돌리기 직전 상태를 #4로 남김 · 되돌리기를 되돌리려면 /rollback 4');
  const list: CheckpointList = { items: [cp({ n: 2, ts: 20 }), cp({ n: 1, ts: 10 })], enabled: true, runner_note: '실행기 차이' };
  assert.deepEqual(checkpointNotes(list).map((n) => n.key), ['cp:1', 'cp:runner', 'cp:2']);
  assert.deepEqual(checkpointNotes(undefined), []);
});

test('대화 화면 한 줄: 되돌림 성공은 실제 복원 사건(checkpoint.restored)이 있을 때만 — stale로 멈춘 복원 직전 스냅숏은 성공으로 보이지 않는다', () => {
  const pre = cp({ n: 4, reason: 'restore', label: '#2 복원 직전' });
  // 사건이 없으면(stale로 멈춤 · 아직 못 읽음) 되돌렸다고 말하지 않는다.
  const halted = checkpointLineText(pre, false);
  assert.doesNotMatch(halted, /로 되돌림/);
  assert.match(halted, /#4/);
  assert.match(halted, /기록이 없습니다/);
  assert.equal(checkpointLineText(pre), halted);
  // 사건은 이 대화의 checkpoint.restored만, 그 data.undo(복원 직전 스냅숏 번호)로 맞춘다.
  const events: Row[] = [
    { type: 'checkpoint.restored', data: { session_id: 's1', n: 2, undo: 4 } },
    { type: 'checkpoint.restored', data: { session_id: 's2', n: 1, undo: 6 } },
    { type: 'checkpoint.created', data: { session_id: 's1', n: 7 } },
  ];
  assert.deepEqual([...restoredUndos(events, 's1')], [4]);
  assert.deepEqual([...restoredUndos(undefined, 's1')], []);
  const list: CheckpointList = { items: [pre, cp({ n: 6, reason: 'restore', label: '#5 복원 직전', ts: 30 })], enabled: true, runner_note: '' };
  const notes = checkpointNotes(list, restoredUndos(events, 's1'));
  assert.match(notes.find((x) => x.key === 'cp:4')!.text, /스냅숏 #2로 되돌림/);
  assert.doesNotMatch(notes.find((x) => x.key === 'cp:6')!.text, /로 되돌림/);
});

test('보드 입력칸: /rollback · /undo · /retry는 메시지로 보내지 않고 명령으로, 도는 중이면 거절, 다른 글은 그대로 보낸다', () => {
  assert.deepEqual(boardInputAction('/rollback', false), { kind: 'history', command: { type: 'rollback', n: null, file: null } });
  assert.deepEqual(boardInputAction('/rollback 3 a.txt', false), { kind: 'history', command: { type: 'rollback', n: 3, file: 'a.txt' } });
  assert.deepEqual(boardInputAction('/undo', false), { kind: 'history', command: { type: 'undo' } });
  assert.deepEqual(boardInputAction('/retry', false), { kind: 'history', command: { type: 'retry' } });
  assert.deepEqual(boardInputAction('/undo', true), { kind: 'error', message: HISTORY_BUSY_MESSAGE });
  assert.deepEqual(boardInputAction('/rollback 2', true), { kind: 'error', message: RESTORE_BUSY_MESSAGE });
  // 목록은 도는 중에도 본다.
  assert.equal(boardInputAction('/rollback', true).kind, 'history');
  assert.equal(boardInputAction('/rollback x', false).kind, 'error');
  assert.equal(boardInputAction('/undo now', false).kind, 'error');
  assert.deepEqual(boardInputAction('//undo', false), { kind: 'send', text: '/undo' });
  assert.deepEqual(boardInputAction('고쳐 줘', false), { kind: 'send', text: '고쳐 줘' });
  // 보드가 다루지 않는 다른 명령은 예전처럼 그대로 보낸다(이 단계 범위 밖).
  assert.deepEqual(boardInputAction('/mode plan', false), { kind: 'send', text: '/mode plan' });
});

test('기록: 스냅숏 줄은 시각에 맞춰 메시지 사이에, undo로 뺀 메시지는 한 번 뺀 묶음마다 한 줄 — 묶음 가운데 시각의 줄은 묶음 뒤로', () => {
  const text = (id: number, role: string, t: string, at: number, meta: Row = {}) => ({ id, role, kind: 'normal', content: [{ type: 'text', text: t }], created_at: at, meta });
  const undone = { undone: { at: 500, by: 'user:web' } };
  const messages = [
    text(1, 'user', '첫 요청', 10),
    text(2, 'assistant', '첫 답', 30),
    text(3, 'user', '둘째 요청', 40, undone),
    text(4, 'assistant', '둘째 답', 60, undone),
    text(5, 'user', '셋째 요청', 70),
    text(6, 'assistant', '셋째 답', 80),
  ];
  const notes = [{ key: 'cp:1', at: 20, text: '스냅숏 1' }, { key: 'cp:2', at: 50, text: '스냅숏 2' }, { key: 'cp:3', at: 90, text: '스냅숏 3' }];
  const items = buildTranscriptItems(messages, new Map(), { notes, undoneText: (n) => undoneLineText(n) });
  const shown = items.map((i) => (i.kind === 'note' ? `note:${i.text}` : i.kind === 'message' ? `msg:${i.message.id}` : i.kind === 'text' ? `text:${i.text}` : i.kind));
  assert.deepEqual(shown, ['msg:1', 'note:스냅숏 1', 'text:첫 답', `note:${undoneLineText(2)}`, 'note:스냅숏 2', 'msg:5', 'text:셋째 답', 'note:스냅숏 3']);
  // 사람의 말이 아닌 줄은 주고받기를 새로 열지 않는다.
  assert.equal(groupExchanges(items).length, 2);
  // 서로 다른 undo 두 번은 두 줄.
  const twice = buildTranscriptItems([text(1, 'user', 'a', 1, undone), text(2, 'user', 'b', 2, { undone: { at: 600 } })], new Map());
  assert.equal(twice.filter((i) => i.kind === 'note').length, 2);
  assert.match(undoneLineText(1, true), /실행기 쪽 대화에는 남아 있습니다/);
});

test('기록: 요청 앞 스냅숏 줄은 그 요청 글 바로 뒤(답 앞) — 시각이 답의 도구 호출 뒤여도. 뺀 요청이면 뺀 묶음 한 줄 뒤', () => {
  const msg = (id: number, role: string, t: string, at: number, meta: Row = {}) => ({ id, role, kind: 'normal', content: [{ type: 'text', text: t }], created_at: at, meta });
  const use = { id: 9, role: 'assistant', kind: 'normal', content: [{ type: 'text', text: '고치겠습니다' }, { type: 'tool_use', id: 'tu1', name: 'write_file', input: { path: 'a.txt' } }], created_at: 20, meta: {} };
  const messages = [msg(1, 'user', '고쳐 줘', 10, { turn_id: 't1' }), use, msg(3, 'assistant', '고쳤습니다', 40), msg(4, 'user', '또', 50, { turn_id: 't2', undone: { at: 99 } }), msg(5, 'assistant', '네', 60, { undone: { at: 99 } })];
  const list: CheckpointList = { items: [cp({ n: 1, ts: 30, turn_id: 't1' }), cp({ n: 2, ts: 55, turn_id: 't2' }), cp({ n: 3, ts: 70, reason: 'restore', label: '#1 복원 직전' })], enabled: true, runner_note: '' };
  const items = buildTranscriptItems(messages, new Map(), { notes: checkpointNotes(list) });
  const shown = items.map((i) => (i.kind === 'note' ? i.key : i.kind === 'message' ? `msg:${i.message.id}` : i.kind));
  assert.deepEqual(shown, ['msg:1', 'cp:1', 'text', 'tool', 'text', 'undone:4', 'cp:2', 'cp:3']);
});

test('서버 응답 그대로: 목록 → 미리 보기 → 확인한 대상으로 복원 → 되돌림 한 줄, /undo 미리 보기 → 빼기 → 기록의 한 줄, /retry', async () => {
  const w = world({ verify: [] }, { 'a.txt': 'orig\n' });
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'auto' }, 't');
  const s = createSession(w.db, { profile: prof.id, project: 'demo' }, 'user:test');
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: body !== undefined ? { 'content-type': 'application/json', origin: base } : { origin: base }, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any };
  };
  try {
    // 앞 요청 하나(뒤에 /retry가 다시 보낼 것 — 마지막 요청은 /undo로 뺀다).
    const t0 = enqueueTurn(w.db, s.id, '먼저 읽어 줘', 'user:test');
    addMessage(w.db, s.id, 'user', [{ type: 'text', text: '먼저 읽어 줘' }], { meta: { turn_id: t0.id } });
    addMessage(w.db, s.id, 'assistant', [{ type: 'text', text: '읽었습니다' }]);
    w.db.run("UPDATE turns SET status = 'done', started_at = 1, ended_at = 1 WHERE id = ?", t0.id);
    // 요청 하나(글 · 답)와 그 요청 앞 스냅숏, 그 뒤 에이전트가 고친 파일.
    const t = enqueueTurn(w.db, s.id, '파일을 고쳐 줘', 'user:test');
    const u = addMessage(w.db, s.id, 'user', [{ type: 'text', text: '파일을 고쳐 줘' }], { meta: { turn_id: t.id } });
    const at = w.db.get<{ created_at: number }>('SELECT created_at FROM messages WHERE id = ?', u)!.created_at;
    takeCheckpoint(w.db, s.id, { reason: 'turn', turn_id: t.id, label: '요청 앞' });
    writeFileSync(join(s.cwd, 'a.txt'), 'agent\n');
    addMessage(w.db, s.id, 'assistant', [{ type: 'text', text: '고쳤습니다' }]);
    w.db.run("UPDATE turns SET status = 'done', started_at = ?, ended_at = ? WHERE id = ?", at, at, t.id);

    const list = (await call('GET', `/api/sessions/${s.id}/checkpoints`)).json as CheckpointList;
    const detail = (await call('GET', `/api/sessions/${s.id}`)).json;
    const inputs = new Map<string, string>((detail.turns as Row[]).map((x) => [x.id, x.input]));
    assert.match(checkpointRow(list.items[0]!, inputs).title, /^#1 요청 앞 — "파일을 고쳐 줘"$/);

    const pv = (await call('GET', `/api/sessions/${s.id}/checkpoints/1`)).json;
    const view = restorePreviewView(pv);
    assert.deepEqual(view.rows.map((r) => [r.path, r.action]), [['a.txt', '되돌림']]);
    const r = await call('POST', `/api/sessions/${s.id}/checkpoints/1/restore`, { file: null, check: pv.check });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(readFileSync(join(s.cwd, 'a.txt'), 'utf8'), 'orig\n');
    assert.equal(restoreResultText(1, null, r.json), '스냅숏 #1로 되돌림 — 파일 1개 · 되돌리기를 되돌리려면 /rollback 2');
    const after = (await call('GET', `/api/sessions/${s.id}/checkpoints`)).json as CheckpointList;
    // 되돌렸다는 줄은 화면이 읽는 사건 기록(GET /api/events)의 checkpoint.restored로만 보인다.
    const events = (await call('GET', '/api/events?limit=1000')).json as Row[];
    const restored = restoredUndos(events, s.id);
    assert.deepEqual([...restored], [2]);
    assert.deepEqual(checkpointNotes(after, restored).map((n) => n.text), [checkpointLineText(after.items[0]!), '⎌ 스냅숏 #1로 되돌림 — 되돌리기 직전 상태를 #2로 남김 · 되돌리기를 되돌리려면 /rollback 2']);
    // 확인한 뒤 바뀌었으면 서버가 멈춘다(화면은 새 미리 보기로 다시 묻는다).
    writeFileSync(join(s.cwd, 'a.txt'), 'hand\n');
    const stale = await call('POST', `/api/sessions/${s.id}/checkpoints/1/restore`, { check: pv.check });
    assert.equal(stale.status, 409);
    assert.equal(stale.json.error.code, 'stale');
    // 복원 직전 스냅숏을 남긴 뒤 멈춘 경우(코어의 둘째 확인)와 같은 모양: 복원 직전 스냅숏만 있고 사건은 없다 — 되돌렸다고 보이지 않는다.
    takeCheckpoint(w.db, s.id, { reason: 'restore', turn_id: null, label: '#1 복원 직전', prune: false });
    const halted = (await call('GET', `/api/sessions/${s.id}/checkpoints`)).json as CheckpointList;
    const restored2 = restoredUndos((await call('GET', '/api/events?limit=1000')).json as Row[], s.id);
    const lines = checkpointNotes(halted, restored2).map((n) => n.text);
    assert.equal(lines.filter((x) => /로 되돌림/.test(x)).length, 1, '실제로 되돌린 #2만 되돌림으로');
    assert.match(lines.at(-1)!, /^⎌ 복원 직전 스냅숏 #3 남김 — 스냅숏 #1로 되돌렸다는 기록이 없습니다/);

    const up = (await call('GET', `/api/sessions/${s.id}/undo`)).json;
    assert.match(undoConfirmText(up), /메시지 2개 — 요청 "파일을 고쳐 줘"/);
    const un = await call('POST', `/api/sessions/${s.id}/undo`, { message_id: up.message_id, messages: up.messages });
    assert.equal(un.status, 200, JSON.stringify(un.json));
    assert.equal(undoResultText(un.json), '뺐습니다 — 메시지 2개. 파일은 그대로입니다(작업 폴더를 되돌리려면 /rollback).');
    const d2 = (await call('GET', `/api/sessions/${s.id}`)).json;
    const items = buildTranscriptItems(d2.messages, new Map(), { notes: checkpointNotes(after), undoneText: (n) => undoneLineText(n) });
    assert.ok(items.some((i) => i.kind === 'note' && i.text === undoneLineText(2)), '뺀 주고받기는 한 줄로');
    assert.ok(!items.some((i) => i.kind === 'message' && i.message.id === u), '뺀 요청 말풍선은 그리지 않는다');

    const rt = await call('POST', `/api/sessions/${s.id}/retry`, {});
    assert.equal(rt.status, 200, JSON.stringify(rt.json));
    assert.equal(rt.json.turn.input, '먼저 읽어 줘', '뺀 요청이 아니라 남은 마지막 사용자 메시지를 다시 보낸다');
  } finally {
    await app.close();
    w.cleanup();
  }
});

test('설정 화면 한 단락: 기본 꺼짐 · YOLO 대화는 늘 남김 · 한도(서버 값) — 스위치가 바꾸는 값은 사용자만 바꾼다', () => {
  const w = world({ verify: [] });
  try {
    const st = getSettings(w.db);
    const t = checkpointSettingsText(st);
    assert.match(t, /기본은 꺼짐/);
    assert.match(t, /YOLO가 켜진 대화는 이 스위치와 상관없이 늘 남깁니다/);
    assert.match(t, new RegExp(`대화마다 ${st.checkpoint_max_count}개, 모든 대화를 합쳐 ${st.checkpoint_max_mb}MB`));
    assert.match(t, new RegExp(`${st.checkpoint_file_mb}MB가 넘는 파일`));
    assert.match(checkpointSettingsText({}), /대화마다 50개, 모든 대화를 합쳐 1000MB/, '옛 서버 응답이면 기본값');
    // 웹 스위치는 PATCH /api/settings {checkpoints}(처리자 user:web)로 바꾼다. 에이전트 처리자는 거절된다.
    assert.equal(updateSettings(w.db, { checkpoints: true }, 'user:web').checkpoints, true);
    assert.throws(() => updateSettings(w.db, { checkpoints: false }, 'agent:s_x'), /사용자만/);
  } finally {
    w.cleanup();
  }
});
