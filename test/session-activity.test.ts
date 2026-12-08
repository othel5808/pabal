// 대화 목록의 상태 값(src/core/session-activity.ts): 대화마다 하나, 급한 순서로
// 나를 기다림 > 실패 > 멈춤 > 실행 중 > 하위 작업을 기다림 > 새 답 > 없음.
// 순수 함수는 재료를 넣어 보고, DB 쪽은 임시 홈의 지어낸 대화 · 턴 · 확인 요청으로 본다. 시각은 모두 넣어 주는 값이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, tmp, type World } from './helpers.ts';
import { openDb } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { addInbox, resolveInbox } from '../src/core/tasks.ts';
import { updateSettings } from '../src/core/settings.ts';
import { cancelTurns, createSession, enqueueTurn, finishTurn, claimTurn, listSessions, sessionDetail, getSession } from '../src/core/sessions.ts';
import { SESSION_ACTIVITIES, markSessionSeen, sessionActivities, sessionActivity, type ActivityFacts } from '../src/core/session-activity.ts';

const T0 = Date.UTC(2026, 11, 7, 3, 0, 0); // 지어낸 시각

// ───────────────────────── 순수 함수 ─────────────────────────

const base: ActivityFacts = { waitingMe: false, lastTurn: null, childrenBusy: false, newReply: false };
const f = (o: Partial<ActivityFacts>): ActivityFacts => ({ ...base, ...o });

test('순수: 일곱 경우 각각', () => {
  assert.equal(sessionActivity(f({ waitingMe: true })), 'waiting_me');
  assert.equal(sessionActivity(f({ lastTurn: 'failed' })), 'failed');
  assert.equal(sessionActivity(f({ lastTurn: 'stopped' })), 'stopped');
  assert.equal(sessionActivity(f({ lastTurn: 'active' })), 'running');
  assert.equal(sessionActivity(f({ childrenBusy: true })), 'waiting_children');
  assert.equal(sessionActivity(f({ newReply: true })), 'new_reply');
  assert.equal(sessionActivity(f({ lastTurn: 'done' })), 'none');
  assert.equal(sessionActivity(base), 'none');
  assert.deepEqual([...SESSION_ACTIVITIES], ['waiting_me', 'failed', 'stopped', 'running', 'waiting_children', 'new_reply', 'none']);
});

test('순수: 겹칠 때는 급한 것 하나 — 나를 기다림 > 실패 > 멈춤 > 실행 중 > 하위 작업 > 새 답', () => {
  const all = { waitingMe: true, childrenBusy: true, newReply: true };
  assert.equal(sessionActivity(f({ ...all, lastTurn: 'failed' })), 'waiting_me');
  assert.equal(sessionActivity(f({ ...all, lastTurn: 'stopped' })), 'waiting_me', '멈춘 대화에 확인 요청이 열려 있으면 나를 기다림');
  assert.equal(sessionActivity(f({ childrenBusy: true, newReply: true, lastTurn: 'failed' })), 'failed');
  assert.equal(sessionActivity(f({ childrenBusy: true, newReply: true, lastTurn: 'stopped' })), 'stopped');
  assert.equal(sessionActivity(f({ newReply: true, lastTurn: 'stopped' })), 'stopped', '멈춘 대화에 새 답이 있어도 멈춤');
  assert.equal(sessionActivity(f({ childrenBusy: true, newReply: true, lastTurn: 'active' })), 'running');
  assert.equal(sessionActivity(f({ childrenBusy: true, newReply: true, lastTurn: 'done' })), 'waiting_children');
  assert.equal(sessionActivity(f({ newReply: true, lastTurn: 'done' })), 'new_reply');
});

// ───────────────────────── DB ─────────────────────────

function setup() {
  const w = world();
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'ask' }, 't');
  const chat = (title = '대화') => createSession(w.db, { profile: prof.id, title }, 'user:test');
  return { w, prof, chat };
}

const act = (w: World, id: string) => sessionActivities(w.db, [id]).get(id);
/** 답 하나를 지어낸 시각에 남긴다(addMessage는 지금 시각을 쓰므로 시각만 덮는다). */
function reply(w: World, sid: string, at: number, role: 'assistant' | 'user' = 'assistant'): void {
  const r = w.db.run("INSERT INTO messages (session_id, role, content, kind, meta, created_at) VALUES (?, ?, '[]', 'normal', '{}', ?)", sid, role, at);
  assert.ok(r.lastInsertRowid);
}
/** 턴 하나를 넣고 끝낸다. 시각은 넣어 준 값. */
function turn(w: World, sid: string, status: 'done' | 'failed' | 'running' | 'queued' | 'waiting', at: number): string {
  const t = enqueueTurn(w.db, sid, '해 줘', 'user:test');
  w.db.run('UPDATE turns SET created_at = ? WHERE id = ?', at, t.id);
  if (status !== 'queued') claimTurn(w.db, t.id, 'test');
  if (status === 'done' || status === 'failed' || status === 'waiting') finishTurn(w.db, t.id, status, status === 'failed' ? { error: '지어낸 오류' } : {});
  return t.id;
}
function ask(w: World, sid: string, kind = 'tool_approval'): string {
  return addInbox(w.db, { kind, session_id: sid, title: '지어낸 승인', options: [{ id: 'allow', label: '허용', effect: '실행' }, { id: 'deny', label: '거절', effect: '안 함' }] }, 'engine')!;
}

test('DB: 확인함 요청이 열려 있으면 나를 기다림, 풀리면 사라진다', () => {
  const { w, chat } = setup();
  try {
    const s = chat();
    turn(w, s.id, 'done', T0);
    markSessionSeen(w.db, s.id, T0 + 10);
    assert.equal(act(w, s.id), 'none');
    const id = ask(w, s.id);
    assert.equal(act(w, s.id), 'waiting_me');
    resolveInbox(w.db, id, 'allow', undefined, 'user:test');
    assert.equal(act(w, s.id), 'none');
  } finally { w.cleanup(); }
});

test('DB: 나를 기다림은 사용자 몫만 센다 — 에이전트 몫 · 알림은 아니다(설정으로 몫을 바꾸면 따라간다)', () => {
  const { w, chat } = setup();
  try {
    const s = chat();
    ask(w, s.id, 'morning_brief');
    ask(w, s.id, 'config_error');
    assert.equal(act(w, s.id), 'none');
    updateSettings(w.db, { inbox_owner: { config_error: 'user' } }, 'user:test');
    assert.equal(act(w, s.id), 'waiting_me');
  } finally { w.cleanup(); }
});

test('DB: 나를 기다림은 그 대화에 직접 연결된 확인 요청만 센다(하위 대화의 요청은 하위 대화에만)', () => {
  const { w, prof, chat } = setup();
  try {
    const s = chat();
    const sub = createSession(w.db, { profile: prof.id, kind: 'sub', parent_id: s.id, title: '↳ 하위' }, 'agent:x');
    ask(w, sub.id);
    assert.equal(act(w, sub.id), 'waiting_me');
    assert.notEqual(act(w, s.id), 'waiting_me');
  } finally { w.cleanup(); }
});

test('DB: 마지막 턴이 실패면 실패, 새 턴이 돌면 실패가 사라지고(실행 중) 끝나면 없음', () => {
  const { w, chat } = setup();
  try {
    const s = chat();
    turn(w, s.id, 'failed', T0);
    assert.equal(act(w, s.id), 'failed');
    const t = turn(w, s.id, 'queued', T0 + 100);
    assert.equal(act(w, s.id), 'running', '대기열에 든 새 요청도 실행 중');
    claimTurn(w.db, t, 'test');
    assert.equal(act(w, s.id), 'running');
    finishTurn(w.db, t, 'done');
    markSessionSeen(w.db, s.id, T0 + 10_000);
    assert.equal(act(w, s.id), 'none');
  } finally { w.cleanup(); }
});

test('DB: 계정을 기다리는 턴도 실행 중이다', () => {
  const { w, chat } = setup();
  try {
    const s = chat();
    turn(w, s.id, 'waiting', T0);
    assert.equal(act(w, s.id), 'running');
  } finally { w.cleanup(); }
});

test('DB: 사용자가 멈춘 것(cancelTurns)은 실패도 없음도 아닌 멈춤, 새 턴이 돌면 사라진다', () => {
  const { w, chat } = setup();
  try {
    const s = chat();
    turn(w, s.id, 'running', T0);
    assert.equal(act(w, s.id), 'running');
    cancelTurns(w.db, s.id, 'user:test');
    assert.equal(act(w, s.id), 'stopped');
    reply(w, s.id, T0 + 50);
    assert.equal(act(w, s.id), 'stopped', '멈춘 대화에 새 답이 있어도 멈춤');
    turn(w, s.id, 'running', T0 + 100);
    assert.equal(act(w, s.id), 'running');
  } finally { w.cleanup(); }
});

test('DB: 장부 정리로 취소된 턴(합침 · 목표 자동 요청 빼기)은 마지막 턴으로 치지 않는다', () => {
  const { w, chat } = setup();
  try {
    const s = chat();
    turn(w, s.id, 'failed', T0);
    const t = turn(w, s.id, 'queued', T0 + 100);
    w.db.run("UPDATE turns SET status = 'cancelled', stop_reason = 'superseded', ended_at = ? WHERE id = ?", T0 + 200, t);
    assert.equal(act(w, s.id), 'failed');
    const m = turn(w, s.id, 'queued', T0 + 300);
    w.db.run("UPDATE turns SET status = 'done', stop_reason = 'merged', ended_at = ? WHERE id = ?", T0 + 300, m);
    assert.equal(act(w, s.id), 'failed');
  } finally { w.cleanup(); }
});

test('DB: 턴이 끝난 뒤 하위 대화가 돌거나 백그라운드 프로세스가 돌면 하위 작업을 기다림', () => {
  const { w, prof, chat } = setup();
  try {
    const s = chat();
    turn(w, s.id, 'done', T0);
    markSessionSeen(w.db, s.id, T0 + 10);
    const sub = createSession(w.db, { profile: prof.id, kind: 'sub', parent_id: s.id, title: '↳ 하위' }, 'agent:x');
    const st = turn(w, sub.id, 'running', T0 + 20);
    assert.equal(act(w, s.id), 'waiting_children');
    finishTurn(w.db, st, 'done');
    assert.equal(act(w, s.id), 'none');
    w.db.run("INSERT INTO procs (id, session_id, command, cwd, pid, status, log_path, started_at) VALUES ('p_1', ?, 'sleep 100', '/tmp', NULL, 'running', '/tmp/x.log', ?)", s.id, T0 + 30);
    assert.equal(act(w, s.id), 'waiting_children');
    w.db.run("UPDATE procs SET status = 'exited' WHERE id = 'p_1'");
    assert.equal(act(w, s.id), 'none');
    // 하위 대화의 백그라운드 프로세스도 센다.
    w.db.run("INSERT INTO procs (id, session_id, command, cwd, pid, status, log_path, started_at) VALUES ('p_2', ?, 'sleep 100', '/tmp', NULL, 'running', '/tmp/y.log', ?)", sub.id, T0 + 40);
    assert.equal(act(w, s.id), 'waiting_children');
    // 위 대화의 턴이 돌면 실행 중이 먼저다.
    turn(w, s.id, 'running', T0 + 50);
    assert.equal(act(w, s.id), 'running');
  } finally { w.cleanup(); }
});

test('DB: 본 때 뒤의 답만 새 답, 본 것으로 치면 사라지고 목록 순서(updated_at)는 그대로', () => {
  const { w, chat } = setup();
  try {
    const a = chat('가');
    const b = chat('나');
    w.db.run('UPDATE sessions SET updated_at = ? WHERE id = ?', T0 + 1000, a.id);
    w.db.run('UPDATE sessions SET updated_at = ? WHERE id = ?', T0 + 2000, b.id);
    markSessionSeen(w.db, a.id, T0 + 500);
    reply(w, a.id, T0 + 400);
    assert.equal(act(w, a.id), 'none', '본 때 앞의 답은 새 답이 아니다');
    reply(w, a.id, T0 + 600, 'user');
    assert.equal(act(w, a.id), 'none', '사용자 말은 답이 아니다');
    reply(w, a.id, T0 + 700);
    assert.equal(act(w, a.id), 'new_reply');
    const before = listSessions(w.db).map((r) => [r.id, r.updated_at]);
    const r = markSessionSeen(w.db, a.id, T0 + 800);
    assert.equal(r.seen_at, T0 + 800);
    assert.equal(act(w, a.id), 'none');
    assert.deepEqual(listSessions(w.db).map((x) => [x.id, x.updated_at]), before, '본 것으로 치기가 순서 · 바뀐 때를 바꾸면 안 된다');
    assert.equal(getSession(w.db, a.id).seen_at, T0 + 800);
  } finally { w.cleanup(); }
});

test('DB: 되돌린 답(undo)은 새 답으로 치지 않는다', () => {
  const { w, chat } = setup();
  try {
    const s = chat();
    markSessionSeen(w.db, s.id, T0);
    w.db.run("INSERT INTO messages (session_id, role, content, kind, meta, created_at) VALUES (?, 'assistant', '[]', 'normal', '{\"undone\":1}', ?)", s.id, T0 + 10);
    assert.equal(act(w, s.id), 'none');
  } finally { w.cleanup(); }
});

test('DB: 없는 대화를 본 것으로 치면 404', () => {
  const { w } = setup();
  try {
    assert.throws(() => markSessionSeen(w.db, 's_nope', T0), (e: any) => e.status === 404);
  } finally { w.cleanup(); }
});

test('목록 · 상세: 줄마다 activity 칸, 여러 대화를 한 번에 계산한다', () => {
  const { w, chat } = setup();
  try {
    const a = chat('가');
    const b = chat('나');
    const c = chat('다');
    ask(w, a.id);
    turn(w, b.id, 'failed', T0);
    markSessionSeen(w.db, c.id, T0);
    const rows = Object.fromEntries(listSessions(w.db).map((r) => [r.id, r]));
    assert.equal(rows[a.id].activity, 'waiting_me');
    assert.equal(rows[b.id].activity, 'failed');
    assert.equal(rows[c.id].activity, 'none');
    assert.equal(rows[c.id].seen_at, T0);
    assert.equal(sessionDetail(w.db, b.id).activity, 'failed');
    assert.equal(sessionActivities(w.db, []).size, 0);
  } finally { w.cleanup(); }
});

test('마이그레이션: 이 칸이 없던 DB를 올리면 기존 대화는 본 때가 마지막으로 바뀐 때로 채워져 새 답으로 한꺼번에 뜨지 않는다', () => {
  const home = tmp('home');
  let db = openDb(home);
  const top = db.get<{ v: number }>('SELECT max(v) AS v FROM schema_version')!.v;
  const { account } = addAccount(db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'ask' }, 't');
  const s = createSession(db, { profile: prof.id, title: '옛 대화' }, 'user:test');
  db.run("INSERT INTO messages (session_id, role, content, kind, meta, created_at) VALUES (?, 'assistant', '[]', 'normal', '{}', ?)", s.id, T0);
  db.run('UPDATE sessions SET updated_at = ? WHERE id = ?', T0, s.id);
  db.raw.exec('ALTER TABLE projects DROP COLUMN shared_files; ALTER TABLE tasks DROP COLUMN pause_seq; ALTER TABLE tasks DROP COLUMN pause'); // 그 뒤 마이그레이션(공용 파일 칸 · 작업 세움 칸)도 되돌린다
  db.raw.exec('ALTER TABLE sessions DROP COLUMN seen_at');
  db.run('DELETE FROM schema_version WHERE v >= ?', top - 2);
  db.close();
  db = openDb(home);
  try {
    assert.equal(db.get<{ v: number }>('SELECT max(v) AS v FROM schema_version')!.v, top);
    assert.equal(getSession(db, s.id).seen_at, T0);
    assert.equal(sessionActivities(db, [s.id]).get(s.id), 'none');
  } finally {
    db.close();
  }
});
