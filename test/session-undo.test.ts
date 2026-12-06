// 되돌리기 2/4: 대화 기록 되돌리기 코어 — 마지막 주고받기 빼기(undo) · 마지막 사용자 메시지 다시 보내기(retry).
// 요청 · 메시지는 DB에 직접 만든다(실행기를 돌리지 않는다). 시각은 메시지의 created_at을 그대로 써서 맞춘다(W-05).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { world } from './helpers.ts';
import type { Db, Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { activeMessages, addMessage, allMessages, boardPanes, createSession, enqueueTurn } from '../src/core/sessions.ts';
import { uploadsDir, type Attachment } from '../src/core/attachments.ts';
import { listEvents } from '../src/core/events.ts';
import { previewUndo, retryLastMessage, undoLastExchange, undoRunnerNote } from '../src/core/session-undo.ts';

function setup(runner: 'native' | 'claude' = 'native') {
  const w = world({ verify: [] });
  const { account } = addAccount(w.db, runner === 'native' ? { name: 'model', runner, provider: 'fake' } : { name: 'model', runner }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner, account: account.id, model: runner === 'native' ? 'fake-1' : 'sonnet', permission_mode: 'auto' }, 't');
  const s = createSession(w.db, { profile: prof.id, project: 'demo' }, 'user:test');
  return { ...w, prof, s };
}

/** 끝난 요청 하나와 그 주고받기(사용자 글 → 도구 호출 → 도구 결과 → 답). 사용자 글은 하네스가 붙이는 머리 · 꼬리가 있는 꼴. */
function exchange(db: Db, sid: string, input: string, answer: string, attachments: Attachment[] = []): { turn: Row; ids: number[] } {
  const turn = enqueueTurn(db, sid, input, 'user:test', attachments);
  const u = addMessage(db, sid, 'user', [{ type: 'text', text: `<환경>\n오늘 날짜: 2026-12-06\n</환경>\n\n${input}\n\n[하네스 안내] 참고` }]);
  const at = db.get<{ created_at: number }>('SELECT created_at FROM messages WHERE id = ?', u)!.created_at;
  db.run("UPDATE turns SET status = 'done', started_at = ?, ended_at = ? WHERE id = ?", at, at, turn.id);
  const a1 = addMessage(db, sid, 'assistant', [{ type: 'tool_use', id: `tu_${u}`, name: 'read_file', input: { path: 'README.md' } }]);
  const r1 = addMessage(db, sid, 'user', [{ type: 'tool_result', tool_use_id: `tu_${u}`, content: 'hello' }]);
  const a2 = addMessage(db, sid, 'assistant', [{ type: 'text', text: answer }]);
  return { turn: db.get('SELECT * FROM turns WHERE id = ?', turn.id)!, ids: [u, a1, r1, a2] };
}

const ids = (rows: Row[]) => rows.map((m) => Number(m.id));

test('undo: 마지막 주고받기 한 쌍(사용자 글 · 도구 · 답)만 빼고 그 전 대화는 그대로 — 기록은 남고 모델에게만 가지 않는다', () => {
  const h = setup();
  try {
    const first = exchange(h.db, h.s.id, '첫 질문', '첫 답');
    const second = exchange(h.db, h.s.id, '둘째 질문', '둘째 답');
    const p = previewUndo(h.db, h.s.id);
    assert.equal(p.message_id, second.ids[0]);
    assert.equal(p.messages, 4);
    assert.equal(p.text, '둘째 질문', '미리 보기에는 사용자가 쓴 글(요청 본문)을 보인다');
    assert.match(p.files_note, /파일은 되돌리지 않/);
    assert.match(p.files_note, /\/rollback/);
    const r = undoLastExchange(h.db, h.s.id, 'user:web');
    assert.equal(r.removed, 4);
    assert.deepEqual(ids(activeMessages(h.db, h.s.id)), first.ids, '그 전 대화는 그대로 모델에게 간다');
    const all = allMessages(h.db, h.s.id);
    assert.equal(all.length, 8, '지우지 않고 남긴다');
    for (const m of all.filter((x) => second.ids.includes(Number(x.id)))) assert.ok(m.meta.undone, '뺀 메시지에는 표시가 있다');
    for (const m of all.filter((x) => first.ids.includes(Number(x.id)))) assert.equal(m.meta.undone, undefined);
    const ev = listEvents(h.db).filter((e) => e.type === 'session.undone');
    assert.equal(ev.length, 1);
    assert.equal(ev[0]!.data.removed, 4);
    assert.ok(!JSON.stringify(ev[0]).includes('둘째 질문'), '사건에는 요청 본문을 싣지 않는다');
    assert.equal(boardPanes(h.db, [h.s.id])[0]!.last_answer, '첫 답', '보드의 마지막 답에도 뺀 주고받기는 보이지 않는다');
    // 한 번 더 하면 그 앞의 한 쌍이 빠진다.
    undoLastExchange(h.db, h.s.id, 'user:web');
    assert.deepEqual(activeMessages(h.db, h.s.id), []);
  } finally {
    h.cleanup();
  }
});

test('undo: 진행 중 보탠 말 · 하네스 글은 그 주고받기 안에 들고, 설정 기록(이미 모델에 가지 않는 것)은 건드리지 않는다', () => {
  const h = setup();
  try {
    const first = exchange(h.db, h.s.id, '첫 질문', '첫 답');
    const second = exchange(h.db, h.s.id, '둘째 질문', '둘째 답');
    const steer = addMessage(h.db, h.s.id, 'user', [{ type: 'text', text: '아 그리고 표로' }], { meta: { steer: true } });
    const harness = addMessage(h.db, h.s.id, 'user', [{ type: 'text', text: '[하네스] 한도' }], { kind: 'harness' });
    const setting = addMessage(h.db, h.s.id, 'user', [{ type: 'text', text: '[하네스] 설정 바뀜' }], { kind: 'setting' });
    h.db.run('UPDATE messages SET active = 0 WHERE id = ?', setting);
    const r = undoLastExchange(h.db, h.s.id, 'user:cli');
    assert.equal(r.message_id, second.ids[0], '보탠 말은 새 주고받기의 시작이 아니다');
    assert.equal(r.removed, 6);
    assert.deepEqual(ids(activeMessages(h.db, h.s.id)), first.ids);
    const meta = (id: number) => allMessages(h.db, h.s.id).find((m) => Number(m.id) === id)!.meta;
    assert.ok(meta(steer).undone && meta(harness).undone);
    assert.equal(meta(setting).undone, undefined, '설정 기록은 그대로');
  } finally {
    h.cleanup();
  }
});

test('undo: 뺄 주고받기가 없으면 안내(빈 대화 · 요약 뒤)', () => {
  const h = setup();
  try {
    assert.throws(() => previewUndo(h.db, h.s.id), (e: any) => e.code === 'nothing_to_undo' && /없습니다/.test(e.message));
    assert.throws(() => undoLastExchange(h.db, h.s.id, 'user:web'), (e: any) => e.code === 'nothing_to_undo');
    // 압축으로 앞부분이 요약으로 바뀐 뒤에는 요약 앞으로 거슬러 빼지 않는다.
    exchange(h.db, h.s.id, '첫 질문', '첫 답');
    h.db.run('UPDATE messages SET active = 0 WHERE session_id = ?', h.s.id);
    addMessage(h.db, h.s.id, 'user', [{ type: 'text', text: '[하네스] 요약' }], { kind: 'summary' });
    assert.throws(() => undoLastExchange(h.db, h.s.id, 'user:web'), (e: any) => e.code === 'nothing_to_undo' && /요약/.test(e.message));
    assert.equal(activeMessages(h.db, h.s.id).length, 1, '요약은 그대로');
  } finally {
    h.cleanup();
  }
});

test('undo · retry: 요청이 도는 중(대기 · 실행 · 계정 대기 · 승인 대기)이면 거절하고 아무것도 바꾸지 않는다', () => {
  const h = setup();
  try {
    exchange(h.db, h.s.id, '첫 질문', '첫 답');
    const before = ids(activeMessages(h.db, h.s.id));
    const turns = () => h.db.get<{ n: number }>('SELECT count(*) AS n FROM turns WHERE session_id = ?', h.s.id)!.n;
    const n0 = turns();
    for (const status of ['queued', 'running', 'waiting'] as const) {
      const t = enqueueTurn(h.db, h.s.id, '도는 요청', 'user:test');
      h.db.run('UPDATE turns SET status = ? WHERE id = ?', status, t.id);
      assert.throws(() => undoLastExchange(h.db, h.s.id, 'user:web'), (e: any) => e.code === 'busy' && e.status === 409, status);
      assert.throws(() => retryLastMessage(h.db, h.s.id, 'user:web'), (e: any) => e.code === 'busy' && e.status === 409, status);
      h.db.run("UPDATE turns SET status = 'cancelled' WHERE id = ?", t.id);
    }
    h.db.run("UPDATE sessions SET status = 'waiting_approval' WHERE id = ?", h.s.id);
    assert.throws(() => undoLastExchange(h.db, h.s.id, 'user:web'), (e: any) => e.code === 'busy');
    assert.throws(() => retryLastMessage(h.db, h.s.id, 'user:web'), (e: any) => e.code === 'busy');
    assert.deepEqual(ids(activeMessages(h.db, h.s.id)), before);
    assert.equal(turns(), n0 + 3, '거절된 retry는 요청을 더하지 않는다');
  } finally {
    h.cleanup();
  }
});

test('retry: 마지막 사용자 메시지를 같은 글 · 같은 첨부로 새 요청으로 보내고, 그 전 주고받기는 활성 그대로 남는다', () => {
  const h = setup();
  try {
    const dir = uploadsDir(h.db.home, h.s.id);
    mkdirSync(dir, { recursive: true });
    const img = join(dir, 'a.png');
    writeFileSync(img, 'png');
    const att: Attachment[] = [{ path: img, name: 'a.png', media_type: 'image/png', bytes: 3, kind: 'image' }];
    exchange(h.db, h.s.id, '첫 질문', '첫 답');
    const last = exchange(h.db, h.s.id, '이 그림 봐 줘', '봤어요', att);
    const before = ids(activeMessages(h.db, h.s.id));
    const r = retryLastMessage(h.db, h.s.id, 'user:web');
    assert.equal(r.turn.status, 'queued');
    assert.notEqual(r.turn.id, last.turn.id);
    assert.equal(r.turn.input, '이 그림 봐 줘', '하네스가 붙인 머리 · 꼬리 없이 사용자가 쓴 글 그대로');
    assert.deepEqual(JSON.parse(r.turn.attachments), att);
    assert.equal(r.from_turn, last.turn.id);
    assert.deepEqual(ids(activeMessages(h.db, h.s.id)), before, '기존 주고받기(사용자 글 · 답)는 비활성으로 돌리지 않는다');
    assert.ok(allMessages(h.db, h.s.id).every((m) => m.meta.undone === undefined));
    const ev = listEvents(h.db).filter((e) => e.type === 'session.retried');
    assert.equal(ev.length, 1);
    assert.equal(ev[0]!.data.turn_id, r.turn.id);
    assert.equal(ev[0]!.data.from_turn, last.turn.id);
  } finally {
    h.cleanup();
  }
});

test('retry: undo 뒤에는 남아 있는 마지막 사용자 메시지를 보낸다 · 붙인 파일이 없어졌으면 안내', () => {
  const h = setup();
  try {
    const dir = uploadsDir(h.db.home, h.s.id);
    mkdirSync(dir, { recursive: true });
    const f = join(dir, 'b.txt');
    writeFileSync(f, 'x');
    exchange(h.db, h.s.id, '첫 질문', '첫 답', [{ path: f, name: 'b.txt', media_type: 'text/plain', bytes: 1, kind: 'document' }]);
    exchange(h.db, h.s.id, '둘째 질문', '둘째 답');
    undoLastExchange(h.db, h.s.id, 'user:web');
    rmSync(f);
    assert.throws(() => retryLastMessage(h.db, h.s.id, 'user:web'), (e: any) => e.code === 'bad_turn' && /b\.txt/.test(e.message));
    writeFileSync(f, 'x');
    assert.equal(retryLastMessage(h.db, h.s.id, 'user:web').turn.input, '첫 질문');
  } finally {
    h.cleanup();
  }
});

test('retry: 사용자 메시지가 없으면 안내 · 다른 대화의 에이전트가 보낸 요청은 다시 보내지 않는다', () => {
  const h = setup();
  try {
    assert.throws(() => retryLastMessage(h.db, h.s.id, 'user:web'), (e: any) => e.code === 'nothing_to_retry' && /없습니다/.test(e.message));
    const t = enqueueTurn(h.db, h.s.id, '다른 대화에서 온 일', 'agent:x', [], { kind: 'session', session_id: 's_other' });
    const u = addMessage(h.db, h.s.id, 'user', [{ type: 'text', text: '다른 대화에서 온 일' }]);
    const at = h.db.get<{ created_at: number }>('SELECT created_at FROM messages WHERE id = ?', u)!.created_at;
    h.db.run("UPDATE turns SET status = 'done', started_at = ?, ended_at = ? WHERE id = ?", at, at, t.id);
    assert.throws(() => retryLastMessage(h.db, h.s.id, 'user:web'), (e: any) => e.code === 'nothing_to_retry' && /사용자가 보낸/.test(e.message));
  } finally {
    h.cleanup();
  }
});

test('undo: CLI 실행기 대화는 실행기 쪽 대화(이어 가기)에 남는다는 안내를 낸다 · 하네스 본체는 안내가 없다', () => {
  assert.equal(undoRunnerNote('native'), '');
  for (const r of ['claude', 'codex', 'agy']) assert.match(undoRunnerNote(r), /기억/);
  const h = setup('claude');
  try {
    exchange(h.db, h.s.id, '첫 질문', '첫 답');
    assert.match(previewUndo(h.db, h.s.id).runner_note, /Claude/);
    assert.match(undoLastExchange(h.db, h.s.id, 'user:web').runner_note, /Claude/);
  } finally {
    h.cleanup();
  }
});
