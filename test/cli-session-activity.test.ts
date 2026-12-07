// 대화 목록 상태 2/3: 터미널 iris session list의 상태 칸.
// 값은 1단계(src/core/session-activity.ts)가 listSessions에 실은 activity를 그대로 쓰고, 글은 한 곳(src/core/session-activity-text.ts)의 표를 쓴다.
// 임시 홈에서만 돈다. 시각은 넣어 주는 값이고, 기다림으로 순서를 맞추지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { world } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { addInbox } from '../src/core/tasks.ts';
import { cancelTurns, claimTurn, createSession, enqueueTurn, finishTurn, getSession } from '../src/core/sessions.ts';
import { SESSION_ACTIVITIES, markSessionSeen } from '../src/core/session-activity.ts';
import { SESSION_ACTIVITY_TEXT, sessionActivityText } from '../src/core/session-activity-text.ts';

const T0 = Date.UTC(2026, 11, 7, 3, 0, 0); // 지어낸 시각

// ───────────────────────── 글 표(순수) ─────────────────────────

test('상태 글: 값마다 웹과 같은 짧은 말, 없음은 -', () => {
  assert.equal(sessionActivityText('waiting_me'), '내 답을 기다림');
  assert.equal(sessionActivityText('failed'), '실패');
  assert.equal(sessionActivityText('stopped'), '멈춤');
  assert.equal(sessionActivityText('running'), '도는 중');
  assert.equal(sessionActivityText('waiting_children'), '하위 작업 도는 중');
  assert.equal(sessionActivityText('new_reply'), '새 답');
  assert.equal(sessionActivityText('none'), '-');
  assert.equal(sessionActivityText(undefined), '-', '값이 없는 줄(옛 서버)도 -');
});

test('상태 글: 멈춤은 실패 · 없음과 다른 글이고, 모든 값에 글이 있으며 서로 겹치지 않는다', () => {
  assert.notEqual(sessionActivityText('stopped'), sessionActivityText('failed'));
  assert.notEqual(sessionActivityText('stopped'), sessionActivityText('none'));
  for (const a of SESSION_ACTIVITIES) assert.ok(SESSION_ACTIVITY_TEXT[a], a);
  const texts = SESSION_ACTIVITIES.map((a) => SESSION_ACTIVITY_TEXT[a]);
  assert.equal(new Set(texts).size, texts.length);
});

// ───────────────────────── 실제 iris session list ─────────────────────────

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function cli(home: string, args: string[]) {
  const env: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete env.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env, input: '' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

function setup() {
  const w = world();
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'ask' }, 't');
  const chat = (title: string) => createSession(w.db, { profile: prof.id, title }, 'user:test');
  const turn = (sid: string, status: 'done' | 'failed' | 'running', at: number) => {
    const t = enqueueTurn(w.db, sid, '해 줘', 'user:test');
    w.db.run('UPDATE turns SET created_at = ? WHERE id = ?', at, t.id);
    claimTurn(w.db, t.id, 'test');
    if (status !== 'running') finishTurn(w.db, t.id, status, status === 'failed' ? { error: '지어낸 오류' } : {});
  };
  const reply = (sid: string, at: number) => w.db.run("INSERT INTO messages (session_id, role, content, kind, meta, created_at) VALUES (?, 'assistant', '[]', 'normal', '{}', ?)", sid, at);
  return { w, chat, turn, reply };
}

test('iris session list: 상태 칸 머리와 값(나를 기다림 · 실패 · 멈춤 · 도는 중 · 새 답 · 없음), --json에는 activity 값 그대로, 목록을 봐도 본 것으로 치지 않는다', () => {
  const { w, chat, turn, reply } = setup();
  try {
    const waiting = chat('기다림'); turn(waiting.id, 'done', T0); markSessionSeen(w.db, waiting.id, T0 + 10);
    addInbox(w.db, { kind: 'tool_approval', session_id: waiting.id, title: '지어낸 승인', options: [{ id: 'allow', label: '허용', effect: '실행' }, { id: 'deny', label: '거절', effect: '안 함' }] }, 'engine');
    const failed = chat('실패함'); turn(failed.id, 'failed', T0); markSessionSeen(w.db, failed.id, T0 + 10);
    const stopped = chat('멈춤함'); turn(stopped.id, 'done', T0); markSessionSeen(w.db, stopped.id, T0 + 10);
    enqueueTurn(w.db, stopped.id, '또 해 줘', 'user:test'); cancelTurns(w.db, stopped.id, 'user:test');
    const running = chat('도는중'); turn(running.id, 'running', T0); markSessionSeen(w.db, running.id, T0 + 10);
    const fresh = chat('새답'); turn(fresh.id, 'done', T0); markSessionSeen(w.db, fresh.id, T0 + 10); reply(fresh.id, T0 + 20);
    const quiet = chat('조용'); turn(quiet.id, 'done', T0); markSessionSeen(w.db, quiet.id, T0 + 10);

    const r = cli(w.db.home, ['session', 'list']);
    assert.equal(r.code, 0, r.out);
    const lines = r.out.split('\n');
    const head = lines.find((l) => l.startsWith('ID'))!;
    assert.match(head, /현황/, head);
    const row = (id: string) => lines.find((l) => l.includes(id))!;
    assert.match(row(waiting.id), /내 답을 기다림/);
    assert.match(row(failed.id), /실패/);
    assert.match(row(stopped.id), /멈춤/);
    assert.doesNotMatch(row(stopped.id), /실패/, '멈춘 대화는 실패가 아니다');
    assert.match(row(running.id), /도는 중/);
    assert.match(row(fresh.id), /새 답/);
    // 칸의 자리: 머리의 "현황" 열에 값이 놓인다(없음은 -).
    const col = head.indexOf('현황');
    const cellAt = (l: string) => {
      // 머리와 줄의 글자 폭이 같게 맞춰져 있으므로, 머리의 "현황" 앞 폭만큼 줄에서 건너뛴다.
      let w2 = 0, i = 0;
      const wide = (ch: string) => (ch.codePointAt(0)! >= 0x1100 ? 2 : 1);
      const headPrefix = [...head.slice(0, col)].reduce((n, ch) => n + wide(ch), 0);
      const chars = [...l];
      while (i < chars.length && w2 < headPrefix) w2 += wide(chars[i++]!);
      return chars.slice(i).join('').split(/\s{2,}/)[0];
    };
    assert.equal(cellAt(row(quiet.id)), '-');
    assert.equal(cellAt(row(stopped.id)), '멈춤');
    assert.equal(cellAt(row(waiting.id)), '내 답을 기다림');

    const j = cli(w.db.home, ['session', 'list', '--json']);
    assert.equal(j.code, 0, j.out);
    const byId = new Map((JSON.parse(j.out) as Row[]).map((s) => [s.id, s]));
    assert.equal(byId.get(waiting.id)!.activity, 'waiting_me');
    assert.equal(byId.get(failed.id)!.activity, 'failed');
    assert.equal(byId.get(stopped.id)!.activity, 'stopped');
    assert.equal(byId.get(running.id)!.activity, 'running');
    assert.equal(byId.get(fresh.id)!.activity, 'new_reply');
    assert.equal(byId.get(quiet.id)!.activity, 'none');

    // 터미널 목록은 본 것으로 치지 않는다(웹에서 열 때만).
    assert.equal(getSession(w.db, fresh.id).seen_at, T0 + 10);
    assert.equal(byId.get(fresh.id)!.activity, 'new_reply');
  } finally { w.cleanup(); }
});
