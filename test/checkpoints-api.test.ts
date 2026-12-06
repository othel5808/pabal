// 되돌리기 2/4: 서버 API — 스냅숏 목록 · 미리 보기 · 복원, undo(미리 보기 · 실행), retry. 웹 화면(같은 출처)에서만 쓰기.
// 실제 HTTP 위에서, 대본 모델(fake) 프로필의 대화로 시험한다. 스냅숏은 코어(takeCheckpoint)로 직접 남긴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { world, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { activeMessages, addMessage, createSession, enqueueTurn } from '../src/core/sessions.ts';
import { listCheckpoints, takeCheckpoint } from '../src/core/checkpoints.ts';
import { listEvents } from '../src/core/events.ts';
import { createApp } from '../src/server/server.ts';

interface H extends World {
  base: string;
  s: Row;
  call: (method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<{ status: number; json: any }>;
  web: (method: string, path: string, body?: unknown) => Promise<{ status: number; json: any }>;
  close: () => Promise<void>;
}

async function setup(runner: 'native' | 'claude' = 'native'): Promise<H> {
  const w = world({ verify: [] }, { 'a.txt': 'orig\n' });
  const { account } = addAccount(w.db, runner === 'native' ? { name: 'model', runner, provider: 'fake' } : { name: 'model', runner }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner, account: account.id, model: runner === 'native' ? 'fake-1' : 'sonnet', permission_mode: 'auto' }, 't');
  const s = createSession(w.db, { profile: prof.id, project: 'demo' }, 'user:test');
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any };
  };
  return {
    ...w, base, s, call,
    web: (method, path, body) => call(method, path, body, { origin: base }),
    close: async () => {
      await app.close();
      w.cleanup();
    },
  };
}

function exchange(h: H, input: string, answer: string): Row {
  const t = enqueueTurn(h.db, h.s.id, input, 'user:test');
  const u = addMessage(h.db, h.s.id, 'user', [{ type: 'text', text: input }], { meta: { turn_id: t.id } });
  const at = h.db.get<{ created_at: number }>('SELECT created_at FROM messages WHERE id = ?', u)!.created_at;
  h.db.run("UPDATE turns SET status = 'done', started_at = ?, ended_at = ? WHERE id = ?", at, at, t.id);
  addMessage(h.db, h.s.id, 'assistant', [{ type: 'text', text: answer }]);
  return t;
}

const busy = (h: H) => {
  const t = enqueueTurn(h.db, h.s.id, '도는 요청', 'user:test');
  h.db.run("UPDATE turns SET status = 'running' WHERE id = ?", t.id);
  return () => h.db.run("UPDATE turns SET status = 'done', ended_at = 1 WHERE id = ?", t.id);
};

test('스냅숏 API: 목록 → 미리 보기(전체 · 파일 하나, 손 편집 표시) → 복원(복원 직전 스냅숏 번호) — 사건은 코어의 것 한 번', async () => {
  const h = await setup();
  try {
    const file = join(h.s.cwd, 'a.txt');
    takeCheckpoint(h.db, h.s.id, { reason: 'turn', turn_id: 'turn_x', label: '요청 앞' });
    writeFileSync(file, 'agent\n');
    writeFileSync(join(h.s.cwd, 'new.txt'), 'n\n');
    // 마지막 요청이 스냅숏보다 먼저 끝났다고 두면, 그 뒤의 변경은 손 편집으로 보인다.
    h.db.run("INSERT INTO turns (id, session_id, status, input, created_by, created_at, started_at, ended_at) VALUES ('turn_old', ?, 'done', 'x', 'user:test', 0, 0, 1)", h.s.id);

    const list = await h.call('GET', `/api/sessions/${h.s.id}/checkpoints`);
    assert.equal(list.status, 200);
    assert.equal(list.json.items.length, 1);
    assert.equal(list.json.items[0].n, 1);
    assert.equal(list.json.items[0].turn_id, 'turn_x');
    assert.equal(typeof list.json.enabled, 'boolean');
    assert.equal(list.json.runner_note, '', '하네스 본체 대화는 실행기 차이 안내가 없다');

    const pv = await h.call('GET', `/api/sessions/${h.s.id}/checkpoints/1`);
    assert.equal(pv.status, 200);
    assert.deepEqual(pv.json.files.map((f: Row) => [f.path, f.action]), [['a.txt', 'modify'], ['new.txt', 'delete']]);
    assert.ok(pv.json.files.every((f: Row) => f.hand_edited === true), '손 편집 표시');
    const one = await h.call('GET', `/api/sessions/${h.s.id}/checkpoints/1?file=a.txt`);
    assert.deepEqual(one.json.files.map((f: Row) => f.path), ['a.txt']);
    assert.equal(one.json.file, 'a.txt');
    assert.equal(readFileSync(file, 'utf8'), 'agent\n', '미리 보기는 아무것도 바꾸지 않는다');

    const r = await h.web('POST', `/api/sessions/${h.s.id}/checkpoints/1/restore`, { file: 'a.txt' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.n, 1);
    assert.equal(r.json.undo, 2, '복원 직전 스냅숏 번호(되돌리기를 되돌릴 때)');
    assert.equal(readFileSync(file, 'utf8'), 'orig\n');
    assert.equal(readFileSync(join(h.s.cwd, 'new.txt'), 'utf8'), 'n\n', '파일 하나만 복원');
    assert.equal(listEvents(h.db).filter((e) => e.type === 'checkpoint.restored').length, 1, '복원 사건은 한 번(코어가 남긴 것)');

    // 전체 복원 뒤 되돌리기를 되돌린다.
    const all = await h.web('POST', `/api/sessions/${h.s.id}/checkpoints/1/restore`, {});
    assert.equal(all.status, 200);
    assert.equal(existsSync(join(h.s.cwd, 'new.txt')), false, '전체 복원은 스냅숏 뒤에 생긴 파일을 지운다');
    const back = await h.web('POST', `/api/sessions/${h.s.id}/checkpoints/${all.json.undo}/restore`, {});
    assert.equal(back.status, 200);
    assert.equal(readFileSync(join(h.s.cwd, 'new.txt'), 'utf8'), 'n\n', '복원 직전 스냅숏으로 되돌리기를 되돌린다');
  } finally {
    await h.close();
  }
});

test('스냅숏 API 거절: 없는 번호 404 · 작업 폴더 밖 파일 400 · 도는 중 복원 409 · 같은 출처(Origin) 없는 복원 403 · 없는 대화 404', async () => {
  const h = await setup();
  try {
    takeCheckpoint(h.db, h.s.id, { reason: 'turn', turn_id: null, label: '요청 앞' });
    writeFileSync(join(h.s.cwd, 'a.txt'), 'agent\n');
    assert.equal((await h.call('GET', `/api/sessions/${h.s.id}/checkpoints/9`)).status, 404);
    assert.equal((await h.call('GET', `/api/sessions/${h.s.id}/checkpoints/1?file=../x`)).status, 400);
    assert.equal((await h.call('GET', `/api/sessions/${h.s.id}/checkpoints/x`)).status, 400);
    assert.equal((await h.call('GET', '/api/sessions/s_nope/checkpoints')).status, 404);
    assert.equal((await h.web('POST', `/api/sessions/${h.s.id}/checkpoints/9/restore`, {})).status, 404);
    assert.equal((await h.call('POST', `/api/sessions/${h.s.id}/checkpoints/1/restore`, {})).status, 403, 'Origin 없는 요청(에이전트 셸의 curl)은 받지 않는다');
    const done = busy(h);
    const r = await h.web('POST', `/api/sessions/${h.s.id}/checkpoints/1/restore`, {});
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'busy');
    done();
    assert.equal(readFileSync(join(h.s.cwd, 'a.txt'), 'utf8'), 'agent\n', '거절된 복원은 아무것도 바꾸지 않는다');
    assert.equal(listCheckpoints(h.db, h.s.id).length, 1, '거절된 복원은 복원 직전 스냅숏도 남기지 않는다');
  } finally {
    await h.close();
  }
});

test('스냅숏 API: CLI 실행기 대화는 목록 · 복원 응답에 실행기 차이 안내를 싣는다', async () => {
  const h = await setup('claude');
  try {
    takeCheckpoint(h.db, h.s.id, { reason: 'turn', turn_id: null, label: '요청 앞' });
    const list = await h.call('GET', `/api/sessions/${h.s.id}/checkpoints`);
    assert.match(list.json.runner_note, /Claude 실행기/);
    const r = await h.web('POST', `/api/sessions/${h.s.id}/checkpoints/1/restore`, {});
    assert.equal(r.status, 200);
    assert.match(r.json.runner_note, /Claude 실행기/);
  } finally {
    await h.close();
  }
});

test('undo API: 미리 보기(GET)는 바꾸지 않고, 실행(POST)은 마지막 한 쌍을 뺀다 · 비면 409 · 도는 중 409 · Origin 없으면 403', async () => {
  const h = await setup();
  try {
    assert.equal((await h.call('GET', `/api/sessions/${h.s.id}/undo`)).json.error.code, 'nothing_to_undo');
    exchange(h, '첫 질문', '첫 답');
    exchange(h, '둘째 질문', '둘째 답');
    const pv = await h.call('GET', `/api/sessions/${h.s.id}/undo`);
    assert.equal(pv.status, 200);
    assert.equal(pv.json.messages, 2);
    assert.equal(pv.json.text, '둘째 질문');
    assert.match(pv.json.files_note, /\/rollback/);
    assert.equal(activeMessages(h.db, h.s.id).length, 4, '미리 보기는 바꾸지 않는다');
    const seen = { message_id: pv.json.message_id, messages: pv.json.messages };
    assert.equal((await h.call('POST', `/api/sessions/${h.s.id}/undo`, seen)).status, 403);
    const done = busy(h);
    assert.equal((await h.web('POST', `/api/sessions/${h.s.id}/undo`, seen)).status, 409);
    done();
    const missing = await h.web('POST', `/api/sessions/${h.s.id}/undo`, {});
    assert.equal(missing.status, 400, '확인한 대상(message_id) 없이는 빼지 않는다');
    assert.equal(missing.json.error.code, 'bad_value');
    const r = await h.web('POST', `/api/sessions/${h.s.id}/undo`, seen);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.removed, 2);
    assert.equal(activeMessages(h.db, h.s.id).length, 2);
    const pv2 = (await h.call('GET', `/api/sessions/${h.s.id}/undo`)).json;
    await h.web('POST', `/api/sessions/${h.s.id}/undo`, { message_id: pv2.message_id, messages: pv2.messages });
    const empty = await h.web('POST', `/api/sessions/${h.s.id}/undo`, { message_id: pv2.message_id });
    assert.equal(empty.status, 409);
    assert.equal(empty.json.error.code, 'nothing_to_undo');
  } finally {
    await h.close();
  }
});

test('undo API: 미리 보기 뒤 다른 창의 새 요청이 끝났으면 확인한 대상이 아니므로 409 stale, 아무것도 빼지 않는다', async () => {
  const h = await setup();
  try {
    exchange(h, '첫 질문', '첫 답');
    const pv = (await h.call('GET', `/api/sessions/${h.s.id}/undo`)).json;
    exchange(h, '다른 창의 질문', '다른 창의 답');
    const r = await h.web('POST', `/api/sessions/${h.s.id}/undo`, { message_id: pv.message_id, messages: pv.messages });
    assert.equal(r.status, 409);
    assert.equal(r.json.error.code, 'stale');
    assert.equal(activeMessages(h.db, h.s.id).length, 4, '새 주고받기도 그대로');
  } finally {
    await h.close();
  }
});

test('retry API: 같은 글로 새 요청을 큐에 넣고 기존 주고받기는 그대로 · 없으면 409 · 도는 중 409 · Origin 없으면 403', async () => {
  const h = await setup();
  try {
    const empty = await h.web('POST', `/api/sessions/${h.s.id}/retry`, {});
    assert.equal(empty.status, 409);
    assert.equal(empty.json.error.code, 'nothing_to_retry');
    const t = exchange(h, '다시 해 줘', '했어요');
    assert.equal((await h.call('POST', `/api/sessions/${h.s.id}/retry`, {})).status, 403);
    const done = busy(h);
    assert.equal((await h.web('POST', `/api/sessions/${h.s.id}/retry`, {})).json.error.code, 'busy');
    done();
    const r = await h.web('POST', `/api/sessions/${h.s.id}/retry`, {});
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.turn.input, '다시 해 줘');
    assert.equal(r.json.turn.status, 'queued');
    assert.equal(r.json.from_turn, t.id);
    assert.equal(activeMessages(h.db, h.s.id).length, 2, '기존 주고받기는 그대로');
  } finally {
    await h.close();
  }
});
