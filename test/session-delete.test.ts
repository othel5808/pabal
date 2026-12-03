// R18 대화 목록 정리 — 서버 규칙: 대화 삭제(DELETE /api/sessions/:id)와 이름 바꾸기(PATCH title).
// 실제 실행기 HTTP 위에서, 대본 모델(fake 공급자) 프로필의 대화로 시험한다. 실행 상태는 DB의 턴 · 대화 상태로 만든다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { world, makeRepo, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile, addProject } from '../src/core/config.ts';
import { addMessage, createSession, enqueueTurn } from '../src/core/sessions.ts';
import { addInbox } from '../src/core/tasks.ts';
import { addTodo } from '../src/core/todos.ts';
import { uploadsDir } from '../src/core/attachments.ts';
import { createApp } from '../src/server/server.ts';

interface H extends World {
  agent: Row;
  other: Row;
  base: string;
  call: (method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<{ status: number; json: any }>;
  chat: (extra?: Row) => Row;
  close: () => Promise<void>;
}

async function setup(token?: string): Promise<H> {
  const w = world({ verify: [] });
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const agent = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'auto' }, 't');
  const other = addProject(w.db, { name: 'other', path: makeRepo(), merge_policy: 'auto' }, 't');
  const app = createApp(w.db, { port: 0, token, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any };
  };
  return {
    ...w, agent, other, base, call,
    chat: (extra = {}) => createSession(w.db, { profile: agent.id, project: 'demo', ...extra }, 'user:test'),
    close: async () => {
      await app.close();
      w.cleanup();
    },
  };
}

const count = (h: H, table: string, where: string, ...args: unknown[]) => h.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${table} WHERE ${where}`, ...args)!.n;
const events = (h: H, type: string): Row[] => h.db.all('SELECT * FROM events WHERE type = ? ORDER BY id', type).map((e) => ({ ...e, data: JSON.parse(e.data) }));

/** 끝난 턴 · 메시지 · 도구 기록 · 하위 대화 · 확인 요청 · 할 일 · 첨부 · 호출 기록이 있는 대화. */
function filled(h: H, project = 'demo'): Row {
  const s = h.chat({ project, title: '지울 대화' });
  const t = enqueueTurn(h.db, s.id, '표로 정리해 줘', 'user:test');
  h.db.run("UPDATE turns SET status = 'done', ended_at = 1 WHERE id = ?", t.id);
  addMessage(h.db, s.id, 'user', [{ type: 'text', text: '표로 정리해 줘' }]);
  addMessage(h.db, s.id, 'assistant', [{ type: 'text', text: '| a |\n|---|\n| 1 |' }]);
  h.db.run("INSERT INTO tool_calls (session_id, tool, kind, outcome, created_at) VALUES (?, 'bash', 'tool', 'ok', 1)", s.id);
  const child = createSession(h.db, { profile: h.agent.id, project, title: '↳ 하위', kind: 'sub', parent_id: s.id }, 'agent:x');
  addMessage(h.db, child.id, 'assistant', [{ type: 'text', text: '하위 보고' }]);
  addInbox(h.db, { kind: 'question', session_id: s.id, title: '미처리 확인', options: [{ id: 'ok', label: '좋아', effect: 'none' }] }, 'agent:x');
  const done = addInbox(h.db, { kind: 'question', session_id: s.id, title: '처리한 확인', options: [{ id: 'ok', label: '좋아', effect: 'none' }] }, 'agent:x');
  h.db.run("UPDATE inbox SET status = 'resolved' WHERE id = ?", done);
  addTodo(h.db, { title: '대화에서 나온 할 일', agent: { session_id: s.id, reason: '대화에서' } }, 'agent:x');
  mkdirSync(uploadsDir(h.db.home, s.id), { recursive: true });
  writeFileSync(join(uploadsDir(h.db.home, s.id), 'abc.png'), 'png');
  h.db.run("INSERT INTO model_calls (session_id, model, purpose, ok, created_at) VALUES (?, 'fake-1', 'chat', 1, 1)", s.id);
  return { ...s, child: child.id };
}

test('삭제: 끝난 대화를 지우면 그 대화(하위 포함)의 기록 · 확인 요청 · 첨부가 지워지고, 다른 대화 · 프로젝트 · 호출 기록 · 활동 기록 · 할 일은 남는다', async () => {
  const h = await setup();
  try {
    const s = filled(h);
    const keep = filled(h);
    const far = filled(h, 'other');
    // 목록에는 대화만 보인다(하위 · 검토 대화는 줄이 없다 — R18-1).
    const list = await h.call('GET', '/api/sessions?kind=chat');
    assert.deepEqual(new Set(list.json.map((x: Row) => x.id)), new Set([s.id, keep.id, far.id]));
    const before = (id: string) => ({ msg: count(h, 'messages', 'session_id = ?', id), turns: count(h, 'turns', 'session_id = ?', id), inbox: count(h, 'inbox', 'session_id = ?', id) });
    const keepBefore = before(keep.id);
    const farBefore = before(far.id);

    const r = await h.call('DELETE', `/api/sessions/${s.id}`, undefined, { origin: h.base });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true, open_inbox: 1, todos_unlinked: 1 });

    for (const id of [s.id, s.child]) {
      assert.equal(count(h, 'sessions', 'id = ?', id), 0);
      for (const t of ['messages', 'turns', 'tool_calls', 'inbox']) assert.equal(count(h, t, 'session_id = ?', id), 0, `${t}에 ${id} 행이 남으면 안 된다`);
    }
    assert.equal(existsSync(uploadsDir(h.db.home, s.id)), false, '첨부 폴더가 지워진다');
    assert.deepEqual(before(keep.id), keepBefore);
    assert.deepEqual(before(far.id), farBefore);
    assert.equal(existsSync(join(uploadsDir(h.db.home, keep.id), 'abc.png')), true, '다른 대화의 첨부는 남는다');
    assert.equal(count(h, 'projects', "name = 'demo'"), 1);
    assert.equal(readFileSync(join(h.repo, 'README.md'), 'utf8'), 'hello\n', '프로젝트 폴더의 파일은 그대로');
    assert.equal(count(h, 'model_calls', 'session_id = ?', s.id), 1, '호출 · 사용량 기록은 남는다');
    const todo = h.db.get("SELECT * FROM todos WHERE title = '대화에서 나온 할 일' AND session_id IS NULL");
    assert.ok(todo, '할 일은 남고 대화 연결만 풀린다');
    assert.equal(count(h, 'todos', 'session_id = ?', keep.id), 1);

    const ev = events(h, 'session.deleted');
    assert.equal(ev.length, 1);
    assert.equal(ev[0]!.actor, 'user:web');
    assert.equal(ev[0]!.project_id, h.project.id);
    assert.deepEqual(ev[0]!.data, { session_id: s.id, title: '지울 대화', turns: 1, messages: 3, open_inbox: 1, todos_unlinked: 1, children: 1 });
    assert.ok(count(h, 'events', "type = 'session.created' AND data LIKE ?", `%${s.id}%`) >= 1, '앞선 활동 기록은 남는다');

    assert.equal((await h.call('GET', `/api/sessions/${s.id}`)).status, 404, '지운 뒤 그 대화는 없는 대화');
    assert.equal((await h.call('DELETE', `/api/sessions/${s.id}`, undefined, { origin: h.base })).status, 404);
    // 마지막 대화까지 지워도 프로젝트는 남는다.
    await h.call('DELETE', `/api/sessions/${keep.id}`, undefined, { origin: h.base });
    assert.equal(count(h, 'sessions', 'project_id = ?', h.project.id), 0);
    assert.equal(count(h, 'projects', "name = 'demo'"), 1);
  } finally {
    await h.close();
  }
});

test('삭제: 끝나지 않은 요청(대기 · 실행 · 계정 대기 · 승인 대기)이 있거나 하위 대화가 돌고 있으면 409이고 아무것도 지우지 않는다. 멈춘 뒤에는 지워진다', async () => {
  const h = await setup();
  try {
    const cases: [string, (s: Row) => void][] = [
      ['queued', (s) => enqueueTurn(h.db, s.id, '일', 'user:test')],
      ['running', (s) => {
        const t = enqueueTurn(h.db, s.id, '일', 'user:test');
        h.db.run("UPDATE turns SET status = 'running' WHERE id = ?", t.id);
        h.db.run("UPDATE sessions SET status = 'running' WHERE id = ?", s.id);
      }],
      ['waiting(계정 대기)', (s) => {
        const t = enqueueTurn(h.db, s.id, '일', 'user:test');
        h.db.run("UPDATE turns SET status = 'waiting' WHERE id = ?", t.id);
        h.db.run("UPDATE sessions SET status = 'waiting_account' WHERE id = ?", s.id);
      }],
      ['waiting_approval', (s) => {
        const t = enqueueTurn(h.db, s.id, '일', 'user:test');
        h.db.run("UPDATE turns SET status = 'running' WHERE id = ?", t.id);
        h.db.run("UPDATE sessions SET status = 'waiting_approval' WHERE id = ?", s.id);
        addInbox(h.db, { kind: 'tool_approval', session_id: s.id, title: 'bash 승인', options: [{ id: 'allow', label: '허용', effect: 'none' }] }, 'agent:x');
      }],
      ['하위 대화가 실행 중', (s) => {
        const c = createSession(h.db, { profile: h.agent.id, project: 'demo', kind: 'sub', parent_id: s.id }, 'agent:x');
        const t = enqueueTurn(h.db, c.id, '하위 일', 'agent:x');
        h.db.run("UPDATE turns SET status = 'running' WHERE id = ?", t.id);
      }],
    ];
    for (const [name, make] of cases) {
      const s = filled(h);
      make(s);
      const n = { msg: count(h, 'messages', 'session_id = ?', s.id), inbox: count(h, 'inbox', 'session_id = ?', s.id) };
      const r = await h.call('DELETE', `/api/sessions/${s.id}`, undefined, { origin: h.base });
      assert.equal(r.status, 409, name);
      assert.equal(r.json.error.code, 'busy', name);
      assert.match(r.json.error.message, /실행 중인 대화는 지울 수 없습니다 — 먼저 실행을 멈추세요/, name);
      assert.equal(count(h, 'sessions', 'id = ?', s.id), 1, name);
      assert.deepEqual({ msg: count(h, 'messages', 'session_id = ?', s.id), inbox: count(h, 'inbox', 'session_id = ?', s.id) }, n, name);
      assert.equal(existsSync(uploadsDir(h.db.home, s.id)), true, name);
      // 멈춘다(실행기는 멈춘 턴을 보고 대화를 대기로 돌린다 — 여기서는 그 결과를 직접 적는다).
      const stop = await h.call('POST', `/api/sessions/${s.id}/stop`, {});
      assert.equal(stop.status, 200);
      for (const id of h.db.all('SELECT id FROM sessions WHERE id = ? OR parent_id = ?', s.id, s.id).map((x) => x.id)) {
        h.db.run("UPDATE turns SET status = 'cancelled' WHERE session_id = ? AND status IN ('queued','running','waiting')", id);
        h.db.run("UPDATE sessions SET status = 'idle' WHERE id = ?", id);
      }
      assert.equal((await h.call('DELETE', `/api/sessions/${s.id}`, undefined, { origin: h.base })).status, 200, `${name}: 멈춘 뒤에는 지워진다`);
    }
    assert.equal(events(h, 'session.deleted').length, cases.length);
  } finally {
    await h.close();
  }
});

test('삭제: 첨부 파일 지우기가 실패해도 삭제는 성공으로 답하고 기록을 남긴다', { skip: process.getuid?.() === 0 ? '관리자 권한에서는 권한 막기가 듣지 않는다' : false }, async () => {
  const h = await setup();
  const root = join(h.db.home, 'uploads');
  try {
    const s = filled(h);
    chmodSync(root, 0o500);
    const r = await h.call('DELETE', `/api/sessions/${s.id}`, undefined, { origin: h.base });
    chmodSync(root, 0o700);
    assert.equal(r.status, 200);
    assert.equal(count(h, 'sessions', 'id = ?', s.id), 0);
    const left = events(h, 'session.files_left');
    assert.equal(left.length, 1);
    assert.equal(left[0]!.data.session_id, s.id);
    assert.doesNotMatch(left[0]!.message, /지울 대화/, '기록에 제목(사용자 내용)을 넣지 않는다');
    assert.equal(events(h, 'session.deleted').length, 1);
  } finally {
    chmodSync(root, 0o700);
    await h.close();
  }
});

test('삭제: 파일을 올리는 동안 대화가 지워지면 올리기는 거절되고 파일이 남지 않는다', async () => {
  const h = await setup();
  try {
    const s = h.chat();
    let push!: (c: Uint8Array) => void;
    let end!: () => void;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        push = (x) => c.enqueue(x);
        end = () => c.close();
      },
    });
    const pending = fetch(`${h.base}/api/sessions/${s.id}/uploads?name=a.txt`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body, duplex: 'half' } as RequestInit);
    push(new TextEncoder().encode('첫 조각\n'));
    const dir = uploadsDir(h.db.home, s.id);
    // 서버가 본문을 받기 시작할 때까지(임시 파일이 생길 때까지) 기다린다.
    const end0 = Date.now() + 15_000;
    while (!(existsSync(dir) && readdirSync(dir).some((f) => f.startsWith('.tmp-')))) {
      if (Date.now() > end0) throw new Error('올리기가 시작되지 않음');
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal((await h.call('DELETE', `/api/sessions/${s.id}`, undefined, { origin: h.base })).status, 200);
    push(new TextEncoder().encode('둘째 조각\n'));
    end();
    const res = await pending;
    assert.equal(res.status, 404);
    assert.match(((await res.json()) as any).error.message, /대화를 찾을 수 없습니다/);
    assert.equal(existsSync(dir) ? readdirSync(dir).length : 0, 0, '파일이 남지 않는다');
  } finally {
    await h.close();
  }
});

test('삭제: 없는 대화 404 · 다른 출처 403 · 로그인 없이 401', async () => {
  const h = await setup('t0ken-example');
  try {
    const s = h.chat();
    assert.equal((await h.call('DELETE', `/api/sessions/${s.id}`, undefined, { origin: h.base })).status, 401);
    const auth = { authorization: 'Bearer t0ken-example' };
    assert.equal((await h.call('DELETE', `/api/sessions/${s.id}`, undefined, { ...auth, origin: 'https://evil.example' })).status, 403);
    assert.equal(count(h, 'sessions', 'id = ?', s.id), 1);
    assert.equal((await h.call('DELETE', '/api/sessions/s_nope', undefined, auth)).status, 404);
    assert.equal((await h.call('DELETE', `/api/sessions/${s.id}`, undefined, auth)).status, 200);
  } finally {
    await h.close();
  }
});

test('이름 바꾸기: 실제로 바뀐 때만 기록 한 건(from · to — 120자로 자름), 같은 값 · 공백뿐이면 기록도 변경도 없다. 손으로 바꾼 제목은 다음 요청이 덮지 않는다', async () => {
  const h = await setup();
  try {
    const s = h.chat();
    enqueueTurn(h.db, s.id, '첫 요청이 자동 제목이 된다', 'user:test');
    const patch = (title: string) => h.call('PATCH', `/api/sessions/${s.id}`, { title }, { origin: h.base });
    const r = await patch('  가격 비교  ');
    assert.equal(r.status, 200);
    assert.equal(r.json.title, '가격 비교');
    let ev = events(h, 'session.renamed');
    assert.equal(ev.length, 1);
    assert.equal(ev[0]!.actor, 'user:web');
    assert.deepEqual(ev[0]!.data, { session_id: s.id, from: '첫 요청이 자동 제목이 된다', to: '가격 비교' });
    assert.doesNotMatch(ev[0]!.message, /가격 비교/, '기록 문장에는 제목을 넣지 않는다(내용은 data에만)');

    for (const same of ['가격 비교', '  가격 비교', '   ', '']) assert.equal((await patch(same)).json.title, '가격 비교');
    assert.equal(events(h, 'session.renamed').length, 1, '같은 값 · 빈 값은 기록하지 않는다');

    const long = '가'.repeat(130);
    assert.equal((await patch(long)).json.title, '가'.repeat(120));
    ev = events(h, 'session.renamed');
    assert.equal(ev.length, 2);
    assert.equal(ev[1]!.data.to, '가'.repeat(120));
    assert.equal((await patch(`${'가'.repeat(120)}더`)).json.title, '가'.repeat(120));
    assert.equal(events(h, 'session.renamed').length, 2, '잘린 값이 지금과 같으면 바뀐 것이 아니다');

    await patch('손으로 붙인 이름');
    enqueueTurn(h.db, s.id, '다음 요청', 'user:test');
    assert.equal(h.db.get('SELECT title FROM sessions WHERE id = ?', s.id)!.title, '손으로 붙인 이름');
    // 실행 중인 대화도 이름을 바꿀 수 있다.
    h.db.run("UPDATE sessions SET status = 'running' WHERE id = ?", s.id);
    assert.equal((await patch('도는 중에 바꿈')).json.title, '도는 중에 바꿈');
  } finally {
    await h.close();
  }
});
