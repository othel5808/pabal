// /agents에 보일 목록(src/core/agents-view.ts): 하위 대화 · 위임, 대화가 올린 큐 작업 · 예약(제안 → 승인 경로), 도는 백그라운드 실행.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createSession, enqueueTurn, setSessionStatus, addMessage } from '../src/core/sessions.ts';
import { listInbox, resolveInbox, getTask } from '../src/core/tasks.ts';
import { SessionRunner } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import { startProc, stopProc } from '../src/agent/procs.ts';
import { setScheduleEnabled } from '../src/core/schedules.ts';
import { listSessionAgents, sessionAgentLines, AGENTS_NONE } from '../src/core/agents-view.ts';

function harness() {
  const w = world({ verify: [] });
  const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: 'auto' }, 't');
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  const until = async (cond: () => boolean, ms = 8000) => {
    const end = Date.now() + ms;
    while (!cond()) {
      if (Date.now() > end) throw new Error('조건이 충족되지 않음(시간 초과)');
      runner.tick();
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  const settle = () => until(() => runner.active.size === 0 && w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n === 0);
  return {
    ...w, acc, prof, settle,
    script: (steps: Row[]) => setFakeScript(acc.id, steps),
    session: (extra: Row = {}) => createSession(w.db, { profile: prof.id, project: 'demo', permission_mode: 'auto', ...extra }, 'user:test'),
    say: (id: string, text: string) => enqueueTurn(w.db, id, text, 'user:test'),
    cleanup: () => { for (const ac of runner.active.values()) ac.abort(); w.cleanup(); },
  };
}

test('아무것도 없으면 빈 목록과 한 줄', () => {
  const h = harness();
  try {
    const s = h.session();
    assert.deepEqual(listSessionAgents(h.db, s.id), []);
    assert.deepEqual(sessionAgentLines([]), [AGENTS_NONE]);
    assert.equal(AGENTS_NONE, '이 대화에서 도는 것이 없습니다');
  } finally {
    h.cleanup();
  }
});

test('하위 대화: 끝난 것과 도는 것, 손자까지 상태 · 시작 · 마지막 활동과 함께. 다른 대화의 하위 대화는 섞이지 않는다', () => {
  const h = harness();
  try {
    const s = h.session();
    const other = h.session();
    const done = createSession(h.db, { profile: h.prof.id, project: 'demo', title: '↳ 조사', kind: 'sub', parent_id: s.id, permission_mode: 'auto' }, 'agent:test');
    addMessage(h.db, done.id, 'assistant', [{ type: 'text', text: '조사 끝' }]);
    const running = createSession(h.db, { profile: h.prof.id, project: 'demo', title: '↳ 고치기', kind: 'sub', parent_id: s.id, permission_mode: 'auto' }, 'agent:test');
    setSessionStatus(h.db, running.id, 'running', '');
    const grand = createSession(h.db, { profile: h.prof.id, project: 'demo', title: '↳ 손자', kind: 'sub', parent_id: running.id, permission_mode: 'auto' }, 'agent:test');
    createSession(h.db, { profile: h.prof.id, project: 'demo', title: '↳ 남의 것', kind: 'sub', parent_id: other.id, permission_mode: 'auto' }, 'agent:test');

    const items = listSessionAgents(h.db, s.id);
    assert.deepEqual(items.map((i) => [i.kind, i.id, i.status, i.depth]), [
      ['sub', done.id, 'idle', 1],
      ['sub', running.id, 'running', 1],
      ['sub', grand.id, 'idle', 2],
    ]);
    const msgAt = h.db.get('SELECT max(created_at) AS t FROM messages WHERE session_id = ?', done.id)!.t;
    assert.equal(items[0]!.lastActivityAt, msgAt, '마지막 활동은 메시지 시각');
    assert.equal(items[1]!.lastActivityAt, null, '기록이 없으면 null');
    assert.equal(items[0]!.startedAt, h.db.get('SELECT created_at FROM sessions WHERE id = ?', done.id)!.created_at);
    assert.equal(items[0]!.title, '↳ 조사');

    // 마지막 메시지 뒤에 그 하위 대화의 사건(끝남 알림 · 요약)이 생기면 그 시각이 마지막 활동이다
    const ev = (type: string, data: Row, ts: number) => h.db.run(
      "INSERT INTO events (ts, type, actor, message, data) VALUES (?,?,'engine','t',?)", ts, type, JSON.stringify(data));
    ev('session.sub_done', { session_id: s.id, child_id: done.id, status: '끝남' }, msgAt + 5000);
    ev('session.compacted', { session_id: running.id }, msgAt + 7000);
    const later = listSessionAgents(h.db, s.id);
    assert.equal(later[0]!.lastActivityAt, msgAt + 5000, '메시지 뒤의 끝남 사건 시각');
    assert.equal(later[1]!.lastActivityAt, msgAt + 7000, '메시지가 없어도 사건이 있으면 그 시각');

    const lines = sessionAgentLines(items);
    assert.equal(lines.length, 3);
    assert.match(lines[0]!, /하위 대화/);
    assert.match(lines[0]!, /끝남/);
    assert.match(lines[1]!, /도는 중/);
    assert.match(lines[2]!, /^\s+/, '손자는 들여 쓴다');
    assert.deepEqual(listSessionAgents(h.db, other.id).map((i) => i.title), ['↳ 남의 것']);
  } finally {
    h.cleanup();
  }
});

test('대화가 제안 → 승인으로 올린 큐 작업 · 예약이 목록에 나오고, 승인 전 제안 · 거절도 나온다. 다른 대화의 것은 섞이지 않는다', async () => {
  const h = harness();
  try {
    h.script([
      { tools: [
        { name: 'propose_task', input: { title: '로그인 문구 정리', body: '오류 문구를 통일한다. 끝난 기준: npm test 통과.' } },
        { name: 'propose_schedule', input: { name: 'daily-check', cron: '0 9 * * *', title: '아침 점검', body: '의존성을 점검한다.' } },
      ] },
      { text: '제안했습니다.' },
      { tools: [
        { name: 'propose_task', input: { title: '대기 중인 제안', body: '아직 승인하지 않는다.' } },
        { name: 'propose_task', input: { title: '거절될 제안', body: '거절한다.' } },
      ] },
      { text: '더 제안했습니다.' },
      { tools: [
        { name: 'propose_task', input: { title: '남의 작업', body: '다른 대화가 올린다.' } },
        { name: 'propose_schedule', input: { name: 'other-sched', cron: '0 10 * * *', title: '남의 점검', body: '다른 대화.' } },
      ] },
      { text: '저도 제안했습니다.' },
    ]);
    const s = h.session();
    h.say(s.id, '올려 줘');
    await h.settle();
    h.say(s.id, '더 올려 줘'); // 한 요청에서 올릴 수 있는 제안 수에 상한이 있어 두 번에 나눈다
    await h.settle();
    const other = h.session();
    h.say(other.id, '나도 올려 줘');
    await h.settle();

    // 승인 전: 모두 "승인 기다림"
    const before = listSessionAgents(h.db, s.id);
    assert.deepEqual(before.map((i) => [i.kind, i.status]).sort(), [
      ['schedule_proposal', 'pending'], ['task_proposal', 'pending'], ['task_proposal', 'pending'], ['task_proposal', 'pending'],
    ]);
    assert.ok(sessionAgentLines(before).every((l) => /제안 — 승인 기다림/.test(l)));

    const inbox = listInbox(h.db);
    const pick = (title: string) => inbox.find((i) => i.title.includes(title))!.id;
    resolveInbox(h.db, pick('로그인 문구 정리'), 'approve', undefined, 'user:test');
    resolveInbox(h.db, pick('daily-check'), 'approve', undefined, 'user:test');
    resolveInbox(h.db, pick('거절될 제안'), 'reject', undefined, 'user:test');
    resolveInbox(h.db, pick('남의 작업'), 'approve', undefined, 'user:test');
    resolveInbox(h.db, pick('other-sched'), 'approve', undefined, 'user:test');

    const items = listSessionAgents(h.db, s.id);
    const task = items.find((i) => i.kind === 'task')!;
    assert.ok(task, '승인되어 만들어진 작업이 보인다');
    assert.equal(task.title, '로그인 문구 정리');
    assert.equal(task.status, getTask(h.db, task.id).status);
    assert.equal(task.startedAt, getTask(h.db, task.id).created_at);
    assert.ok(task.lastActivityAt && task.lastActivityAt >= task.startedAt!);
    const sched = items.find((i) => i.kind === 'schedule')!;
    assert.ok(sched, '승인되어 만들어진 예약이 보인다');
    assert.equal(sched.title, 'daily-check');
    assert.equal(sched.status, 'enabled');
    const schedEventsMax = () => h.db.get("SELECT max(ts) AS t FROM events WHERE json_extract(data, '$.schedule_id') = ?", sched.id)!.t;
    assert.ok(sched.lastActivityAt, '실행 전이어도 승인 기록이 마지막 활동');
    assert.equal(sched.lastActivityAt, schedEventsMax());
    setScheduleEnabled(h.db, sched.id, false, 'user:test');
    h.db.run("UPDATE events SET ts = ts + 60000 WHERE type = 'schedule.updated' AND json_extract(data, '$.schedule_id') = ?", sched.id);
    const toggled = listSessionAgents(h.db, s.id).find((i) => i.id === sched.id)!;
    assert.equal(toggled.status, 'disabled');
    assert.equal(toggled.lastActivityAt, schedEventsMax(), '바꾼 기록이 마지막 활동');
    assert.ok(toggled.lastActivityAt! > sched.lastActivityAt!);
    assert.deepEqual(items.filter((i) => i.kind === 'task_proposal').map((i) => [i.title, i.status]).sort(), [['거절될 제안', 'rejected'], ['대기 중인 제안', 'pending']]);
    assert.equal(items.filter((i) => i.kind === 'schedule_proposal').length, 0, '승인된 제안은 만들어진 예약으로만 보인다');
    assert.ok(!items.some((i) => /남의/.test(i.title) || i.title === 'other-sched'), '다른 대화의 것은 섞이지 않는다');

    const lines = sessionAgentLines(items).join('\n');
    assert.match(lines, /큐 작업/);
    assert.match(lines, /예약/);
    assert.match(lines, /거절됨/);
    assert.match(lines, /승인 기다림/);

    const mine = listSessionAgents(h.db, other.id);
    assert.deepEqual(mine.map((i) => i.kind).sort(), ['schedule', 'task']);

    // 작업 · 예약이 지워지면 "지워짐"
    h.db.run('DELETE FROM tasks WHERE id = ?', task.id);
    h.db.run('DELETE FROM schedules WHERE id = ?', sched.id);
    const gone = listSessionAgents(h.db, s.id);
    assert.equal(gone.find((i) => i.id === task.id)?.status, 'deleted');
    assert.equal(gone.find((i) => i.id === sched.id)?.status, 'deleted');
    assert.match(sessionAgentLines(gone).join('\n'), /지워짐/);
  } finally {
    h.cleanup();
  }
});

test('도는 백그라운드 실행이 보이고, 멈추면 빠진다', () => {
  const h = harness();
  try {
    const s = h.session();
    const other = h.session();
    const r = startProc(h.db, s, 'sleep 30', process.env);
    const id = /id: (\S+)/.exec(r)![1]!;
    const r2 = startProc(h.db, other, 'sleep 30', process.env);
    const id2 = /id: (\S+)/.exec(r2)![1]!;
    try {
      const items = listSessionAgents(h.db, s.id);
      assert.deepEqual(items.map((i) => [i.kind, i.id, i.status, i.title]), [['proc', id, 'running', 'sleep 30']]);
      assert.match(sessionAgentLines(items)[0]!, /백그라운드 실행/);
    } finally {
      stopProc(h.db, id);
      stopProc(h.db, id2);
    }
    assert.deepEqual(listSessionAgents(h.db, s.id), []);
  } finally {
    h.cleanup();
  }
});
