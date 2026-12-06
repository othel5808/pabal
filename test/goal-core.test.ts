// 지속 목표 1/3(코어): 목표 저장, 답이 끝날 때 판정, 스스로 이어 보내기, 멈추는 때, 재시작 뒤 이어 가기.
// 모델은 가짜 공급자(대본)다. 턴은 runner.run을 직접 불러 차례로 돌린다 — 시간에 기대지 않는다(재시작 시험만 상태가 될 때까지 기다린다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { addMessage, allMessages, cancelTurns, claimTurn, createSession, enqueueTurn, finishTurn, getSession } from '../src/core/sessions.ts';
import { listEvents } from '../src/core/events.ts';
import { effectiveMode, effectiveYolo } from '../src/core/handoff.ts';
import { GOAL_TURN_ACTOR, goalOff, goalState, goalTurnEnded, parseGoalVerdict, resumeGoal, setGoal, setGoalMax } from '../src/core/goal.ts';
import { recordModelCall } from '../src/core/usage.ts';
import { noticeFor } from '../src/core/osnotify.ts';
import { updateSettings } from '../src/core/settings.ts';
import { SessionRunner, goalJudgeFor } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';

interface H extends World {
  prof: Row;
  acc: Row;
  chat: (extra?: Row) => Row;
  runner: SessionRunner;
}

function setup(): H {
  const w = world({ verify: ['true'] });
  const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: 'auto' }, 't');
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [] });
  return { ...w, prof, acc, runner, chat: (extra = {}) => createSession(w.db, { profile: prof.id, permission_mode: 'auto', ...extra }, 'user:web') };
}

const verdict = (v: string, reason: string, remaining?: string) => ({ text: `판정: ${v}\n까닭: ${reason}${remaining ? `\n남은 일: ${remaining}` : ''}` });
const queued = (h: H, sid: string) => h.db.all("SELECT * FROM turns WHERE session_id = ? AND status = 'queued' ORDER BY created_at", sid);
const goalRecords = (h: H, sid: string) => allMessages(h.db, sid).filter((m) => m.kind === 'goal');
const events = (h: H, type: string) => listEvents(h.db, { limit: 500 }).filter((e) => e.type === type);

/** 사용자가 보낸 요청 하나를 넣고 돌린다(판정까지 run 안에서 끝난다). */
async function userTurn(h: H, sid: string, text = '일해 줘'): Promise<void> {
  const t = enqueueTurn(h.db, sid, text, 'user:web');
  await h.runner.run(t);
}

async function runQueued(h: H, sid: string): Promise<Row> {
  const q = queued(h, sid);
  assert.equal(q.length, 1, '큐에 목표 턴 하나');
  await h.runner.run(q[0]!);
  return q[0]!;
}

test('판정 출력 읽기: 세 가지 판정과 까닭 한 줄, 안 끝남이면 남은 일 한 줄. 형식이 어긋나면 null', () => {
  assert.deepEqual(parseGoalVerdict('판정: 끝남\n까닭: 테스트 모두 통과'), { verdict: 'done', reason: '테스트 모두 통과', remaining: null });
  assert.deepEqual(parseGoalVerdict('  판정: 안 끝남\n까닭: 문서가 남음\n남은 일: README 표 고치기\n'), { verdict: 'not_done', reason: '문서가 남음', remaining: 'README 표 고치기' });
  assert.deepEqual(parseGoalVerdict('판정: 물어야 함\n까닭: 어느 쪽 API를 쓸지 사용자가 정해야 함'), { verdict: 'ask', reason: '어느 쪽 API를 쓸지 사용자가 정해야 함', remaining: null });
  for (const bad of ['', '끝났습니다', '판정: 아마도\n까닭: 모름', '판정: 안 끝남\n까닭: 남음', '판정: 끝남', '판정: 끝남\n까닭: ', '판정: 끝남\n판정: 안 끝남\n까닭: 둘', '판정: 끝남\n까닭: 좋음\n그리고 한마디 더']) {
    assert.equal(parseGoalVerdict(bad), null, JSON.stringify(bad));
  }
});

test('안 끝남이면 남은 일을 붙인 다음 턴이 스스로 들어가고, 끝남이면 멈추고 알린다. 판정은 대화 기록 · 사건 기록에 남는다', async () => {
  const h = setup();
  try {
    const s = h.chat();
    const fake = setFakeScript(h.acc.id, [
      { text: '1단계 했습니다' }, verdict('안 끝남', '테스트가 남음', '테스트 쓰기'),
      { text: '테스트도 썼습니다' }, verdict('끝남', '목표의 일을 모두 함'),
    ]);
    const r = setGoal(h.db, s.id, '기능과 테스트 끝내기', 'user:web');
    assert.equal(r.goal.status, 'on');
    assert.equal(r.goal.max, 20);
    assert.equal(r.goal.used, 0);
    // 쉬는 대화에 목표를 세우면 시작 턴이 하나 들어간다(이어 간 횟수에는 세지 않는다).
    assert.ok(r.turn);
    assert.equal(r.turn!.created_by, GOAL_TURN_ACTOR);
    assert.equal(r.turn!.goal, 1);
    assert.equal(getSession(h.db, s.id).title, '기능과 테스트 끝내기', '새 대화의 제목은 하네스 글이 아니라 목표 글');
    await runQueued(h, s.id);
    let g = goalState(h.db, s.id)!;
    assert.equal(g.status, 'on');
    assert.equal(g.used, 1);
    assert.equal(g.last_verdict, 'not_done');
    assert.equal(g.last_reason, '테스트가 남음');
    assert.equal(g.last_remaining, '테스트 쓰기');
    assert.equal(g.pending, false);
    const next = queued(h, s.id);
    assert.equal(next.length, 1);
    assert.equal(next[0]!.goal, 1);
    assert.equal(next[0]!.origin, null, '목표 턴은 다른 대화에서 온 요청(origin)이 아니다');
    assert.match(next[0]!.input, /테스트 쓰기/);
    assert.match(next[0]!.input, /기능과 테스트 끝내기/);
    // 판정 호출은 도구 없이, 판정 용도로 기록된다.
    const judgeReq = fake.seen[1]!;
    assert.deepEqual(judgeReq.tools, []);
    assert.match(JSON.stringify(judgeReq.messages), /1단계 했습니다/);
    assert.ok(h.db.get("SELECT 1 FROM model_calls WHERE session_id = ? AND purpose = 'goal'", s.id), '판정 호출이 사용량 기록에 purpose=goal로');

    await runQueued(h, s.id);
    g = goalState(h.db, s.id)!;
    assert.equal(g.status, 'paused');
    assert.equal(g.stop_code, 'done');
    assert.equal(g.last_verdict, 'done');
    assert.equal(queued(h, s.id).length, 0, '끝남이면 더 넣지 않는다');
    // 기록: 세움 · 판정 두 번 · 멈춤. 모델에게 가지 않는다(active = 0).
    const recs = goalRecords(h, s.id);
    assert.ok(recs.length >= 3);
    assert.ok(recs.every((m) => m.active === 0));
    assert.ok(recs.some((m) => m.meta.verdict === 'not_done' && /테스트가 남음/.test((m.content as Row[])[0]!.text)));
    assert.ok(recs.some((m) => m.meta.verdict === 'done'));
    assert.equal(events(h, 'goal.judged').length, 2);
    const stopped = events(h, 'goal.stopped');
    assert.equal(stopped.length, 1);
    // 알림: 목표가 켜진 동안의 "응답 완료"는 따로 알리지 않고, 멈출 때 한 번 알린다(지금 대화 끝 알림 길 그대로 — 모드 all).
    const dones = events(h, 'turn.done');
    assert.ok(dones.every((e) => e.data.goal === true));
    assert.equal(noticeFor(h.db, dones[0]!, 'all'), null);
    const n = noticeFor(h.db, stopped[0]!, 'all');
    assert.ok(n);
    assert.match(n!.title, /목표/);
    assert.equal(noticeFor(h.db, stopped[0]!, 'inbox'), null);
  } finally {
    h.cleanup();
  }
});

test('상한에 닿으면 멈춘다(/goal --max)', async () => {
  const h = setup();
  try {
    const s = h.chat();
    setFakeScript(h.acc.id, [
      { text: 'a' }, verdict('안 끝남', '남음', '일 1'),
      { text: 'b' }, verdict('안 끝남', '남음', '일 2'),
      { text: 'c' }, verdict('안 끝남', '남음', '일 3'),
    ]);
    setGoal(h.db, s.id, '긴 일', 'user:cli', { max: 2 });
    await runQueued(h, s.id);
    await runQueued(h, s.id);
    assert.equal(goalState(h.db, s.id)!.used, 2);
    await runQueued(h, s.id);
    const g = goalState(h.db, s.id)!;
    assert.equal(g.status, 'paused');
    assert.equal(g.stop_code, 'limit');
    assert.equal(g.used, 2);
    assert.equal(queued(h, s.id).length, 0);
    // 상한만 바꾸기: 상태는 그대로.
    assert.equal(setGoalMax(h.db, s.id, 5, 'user:cli').max, 5);
    assert.equal(goalState(h.db, s.id)!.status, 'paused');
    assert.throws(() => setGoalMax(h.db, s.id, 0, 'user:cli'), /1 ~ 100/);
    assert.throws(() => setGoalMax(h.db, s.id, 101, 'user:cli'), /1 ~ 100/);
    // 다시 시작: 이어 간 횟수가 0으로, 켜짐.
    const again = resumeGoal(h.db, s.id, 'user:cli');
    assert.equal(again.goal.status, 'on');
    assert.equal(again.goal.used, 0);
  } finally {
    h.cleanup();
  }
});

test('같은 남은 일이 세 번 내리 나오면 멈춘다', async () => {
  const h = setup();
  try {
    const s = h.chat();
    setFakeScript(h.acc.id, [
      { text: 'a' }, verdict('안 끝남', '남음', '빌드 오류 고치기'),
      { text: 'b' }, verdict('안 끝남', '남음', '빌드  오류 고치기'),
      { text: 'c' }, verdict('안 끝남', '남음', '빌드 오류 고치기'),
    ]);
    setGoal(h.db, s.id, '빌드 통과', 'user:web');
    await runQueued(h, s.id);
    await runQueued(h, s.id);
    assert.equal(goalState(h.db, s.id)!.same_count, 2);
    await runQueued(h, s.id);
    const g = goalState(h.db, s.id)!;
    assert.equal(g.status, 'paused');
    assert.equal(g.stop_code, 'stuck');
    assert.equal(queued(h, s.id).length, 0);
  } finally {
    h.cleanup();
  }
});

test('읽지 못한 판정과 "물어야 함"은 자동으로 이어 가지 않고 멈춘다', async () => {
  const h = setup();
  try {
    const s = h.chat();
    setFakeScript(h.acc.id, [{ text: 'a' }, { text: '음, 거의 다 된 것 같아요.' }]);
    setGoal(h.db, s.id, '정리', 'user:web');
    await runQueued(h, s.id);
    let g = goalState(h.db, s.id)!;
    assert.equal(g.status, 'paused');
    assert.equal(g.stop_code, 'unreadable');
    assert.equal(queued(h, s.id).length, 0);

    const s2 = h.chat();
    setFakeScript(h.acc.id, [{ text: 'a' }, verdict('물어야 함', '배포 대상을 사용자가 정해야 함')]);
    setGoal(h.db, s2.id, '배포 준비', 'user:web');
    await runQueued(h, s2.id);
    g = goalState(h.db, s2.id)!;
    assert.equal(g.status, 'paused');
    assert.equal(g.stop_code, 'ask');
    assert.equal(g.last_reason, '배포 대상을 사용자가 정해야 함');
    assert.equal(queued(h, s2.id).length, 0);
  } finally {
    h.cleanup();
  }
});

test('사용자 메시지가 큐에 있으면 자동 턴을 넣지 않고, 그 요청이 끝난 뒤 다시 판정한다', async () => {
  const h = setup();
  try {
    const s = h.chat();
    setFakeScript(h.acc.id, [{ text: 'a' }, { text: '사용자 요청 처리함' }]);
    // 판정이 도는 동안 사용자가 메시지를 보낸 상황: 판정 호출 안에서 사용자 턴을 넣는다.
    // (요청이 도는 중에 보낸 말은 지금처럼 그 요청에 합쳐진다 — takeSteer.)
    let user: Row | null = null;
    const answers = [verdict('안 끝남', '남음', '일 1'), verdict('안 끝남', '남음', '일 2')];
    const r = new SessionRunner(h.db, { owner: 'test', backoff: [], goalJudge: () => async () => {
      if (!user) user = enqueueTurn(h.db, s.id, '이것부터 봐 줘', 'user:web');
      return answers.shift()!.text;
    } });
    const { turn } = setGoal(h.db, s.id, '일', 'user:web');
    await r.run(turn!);
    assert.equal(queued(h, s.id).length, 1, '사용자 턴 하나만');
    assert.equal(queued(h, s.id)[0]!.id, user!.id);
    let g = goalState(h.db, s.id)!;
    assert.equal(g.used, 0, '이어 넣지 않았으니 세지 않는다');
    assert.equal(g.status, 'on', '목표는 유지');
    assert.equal(g.pending, false);
    assert.equal(g.last_remaining, null, '반영하지 않은 판정은 남은 일을 바꾸지 않는다');
    assert.ok(goalRecords(h, s.id).some((m) => m.meta.action === 'judged' && m.meta.remaining === '일 1' && m.meta.applied === false), '판정은 기록에 남는다');
    await r.run(queued(h, s.id)[0]!);
    g = goalState(h.db, s.id)!;
    assert.equal(g.used, 1);
    assert.equal(g.last_remaining, '일 2');
    assert.equal(queued(h, s.id).length, 1);
    assert.equal(queued(h, s.id)[0]!.goal, 1);
  } finally {
    h.cleanup();
  }
});

test('사용자가 멈춤을 누르면 목표는 멈춤이 되고 자동 이어 가기를 하지 않는다. 실패한 턴도 멈춘다', async () => {
  const h = setup();
  try {
    const s = h.chat();
    setFakeScript(h.acc.id, [{ text: 'a' }, verdict('안 끝남', '남음', '일 1')]);
    setGoal(h.db, s.id, '일', 'user:web');
    await runQueued(h, s.id);
    assert.equal(queued(h, s.id).length, 1);
    cancelTurns(h.db, s.id, 'user:web');
    const g = goalState(h.db, s.id)!;
    assert.equal(g.status, 'paused');
    assert.equal(g.stop_code, 'cancelled');
    assert.equal(queued(h, s.id).length, 0);
    // 쉬는 중(도는 턴이 없을 때)에 멈춤을 눌러도 멈춘다.
    const s2 = h.chat();
    setGoal(h.db, s2.id, '일', 'user:web');
    cancelTurns(h.db, s2.id, 'user:cli');
    assert.equal(goalState(h.db, s2.id)!.status, 'paused');

    // 실패: 계정 인증 실패로 턴이 실패하면 목표도 멈춘다.
    const s3 = h.chat();
    setFakeScript(h.acc.id, [{ error: 'bad_request' }]);
    setGoal(h.db, s3.id, '일', 'user:web');
    await runQueued(h, s3.id);
    const g3 = goalState(h.db, s3.id)!;
    assert.equal(g3.status, 'paused');
    assert.equal(g3.stop_code, 'failed');
    assert.equal(queued(h, s3.id).length, 0);
  } finally {
    h.cleanup();
  }
});

test('목표 턴은 승인 방식을 낮추지 않는다: auto 대화에서 목표 턴이 도는 동안 effectiveMode는 auto, yolo도 사용자 턴과 같다', () => {
  const h = setup();
  try {
    const s = h.chat({ yolo: true });
    const { turn } = setGoal(h.db, s.id, '일', 'user:web');
    h.db.run("UPDATE turns SET status = 'running', started_at = 1 WHERE id = ?", turn!.id);
    const cur = getSession(h.db, s.id);
    assert.equal(effectiveMode(h.db, cur), 'auto');
    assert.equal(effectiveYolo(h.db, cur), true);
  } finally {
    h.cleanup();
  }
});

test('하위 · 검토 · 작업 대화와 에이전트 이름표는 목표를 세우거나 바꿀 수 없다', () => {
  const h = setup();
  try {
    const parent = h.chat();
    const sub = createSession(h.db, { profile: h.prof.id, kind: 'sub', parent_id: parent.id }, 'agent:x');
    const review = createSession(h.db, { profile: h.prof.id, kind: 'review', parent_id: parent.id }, 'agent:x');
    const child = createSession(h.db, { profile: h.prof.id, parent_id: parent.id }, 'agent:x');
    for (const s of [sub, review, child]) assert.throws(() => setGoal(h.db, s.id, '일', 'user:web'), /사용자와 하는 대화/);
    for (const actor of ['agent:s_1', 'ext-agent:cli', 'user:discord:1', 'engine', 'iris:goal']) {
      assert.throws(() => setGoal(h.db, parent.id, '일', actor), /사용자/, actor);
      assert.throws(() => setGoalMax(h.db, parent.id, 50, actor), /사용자/, actor);
      assert.throws(() => goalOff(h.db, parent.id, actor), /사용자/, actor);
      assert.throws(() => resumeGoal(h.db, parent.id, actor), /사용자/, actor);
    }
    assert.equal(goalState(h.db, parent.id), null);
    assert.throws(() => setGoal(h.db, parent.id, '   ', 'user:web'), /비어/);
    assert.throws(() => setGoalMax(h.db, parent.id, 5, 'user:web'), /목표가 없/);
    // 끄기: 꺼짐 상태가 되고 기록이 남는다.
    setGoal(h.db, parent.id, '일', 'user:web');
    const off = goalOff(h.db, parent.id, 'user:web')!;
    assert.equal(off.status, 'off');
    assert.ok(events(h, 'goal.changed').length >= 2);
  } finally {
    h.cleanup();
  }
});

test('재시작: 판정 대기 상태에서 새 runner가 판정을 한 번만 돌리고 턴을 한 번만 넣는다', async () => {
  const h = setup();
  try {
    const s = h.chat();
    const { turn } = setGoal(h.db, s.id, '일', 'user:web');
    // 턴은 끝났고 판정 도중에 프로세스가 죽은 상태를 DB에 만든다(죽은 실행기가 판정을 집은 채로 남음).
    h.db.run("UPDATE turns SET status = 'done', started_at = 1, ended_at = 2, stop_reason = 'end_turn' WHERE id = ?", turn!.id);
    h.db.run('UPDATE turns SET goal_pending = 1 WHERE id = ?', turn!.id);
    h.db.run("UPDATE session_goals SET judge_owner = 'dead-process' WHERE session_id = ?", s.id);
    const fake2 = setFakeScript(h.acc.id, [verdict('안 끝남', '남음', '일 1'), verdict('안 끝남', '남음', '두 번째 판정이면 안 됨')]);

    const r2 = new SessionRunner(h.db, { owner: 'fresh', backoff: [] });
    r2.recover();
    r2.tick();
    r2.tick();
    for (let i = 0; i < 2000 && goalState(h.db, s.id)!.pending; i++) await new Promise((res) => setTimeout(res, 5));
    // 판정이 끝나 큐에 들어간 턴이 다음 tick에 돌지 않게, 여기서는 tick을 더 부르지 않는다.
    await r2.stop();
    const g = goalState(h.db, s.id)!;
    assert.equal(g.pending, false);
    assert.equal(g.used, 1);
    assert.equal(g.last_remaining, '일 1');
    assert.equal(fake2.seen.length, 1, '판정 호출 한 번');
    const goalTurns = h.db.all('SELECT * FROM turns WHERE session_id = ? AND goal = 1 AND id != ?', s.id, turn!.id);
    assert.equal(goalTurns.length, 1, '목표 턴 한 번');
    assert.equal(events(h, 'goal.judged').length, 1);
  } finally {
    h.cleanup();
  }
});

test('쓰임: 목표를 세운 뒤 이 대화의 호출 토큰 합. 사용량을 알려 주지 않은 호출이 있으면 "모름" 표시', () => {
  const h = setup();
  try {
    const s = h.chat();
    recordModelCall(h.db, { account_id: h.acc.id, session_id: s.id, model: 'm', purpose: 'main', ok: true, usage: { input: 999, output: 1, cacheRead: 0, cacheWrite: 0 } });
    h.db.run('UPDATE model_calls SET created_at = 1');
    setGoal(h.db, s.id, '일', 'user:web');
    recordModelCall(h.db, { account_id: h.acc.id, session_id: s.id, model: 'm', purpose: 'main', ok: true, usage: { input: 100, output: 20, cacheRead: 5, cacheWrite: 0 } });
    recordModelCall(h.db, { account_id: h.acc.id, session_id: s.id, model: 'm', purpose: 'goal', ok: true, usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 } });
    let g = goalState(h.db, s.id)!;
    assert.equal(g.tokens, 140);
    assert.equal(g.tokens_known, true);
    recordModelCall(h.db, { account_id: h.acc.id, session_id: s.id, model: 'agy', purpose: 'main', ok: true, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } });
    g = goalState(h.db, s.id)!;
    assert.equal(g.tokens, 140);
    assert.equal(g.tokens_known, false);
  } finally {
    h.cleanup();
  }
});

test('CLI 실행기 대화의 판정: 도우미 프로필(native)이 있으면 그것으로, 없으면 판정하지 못해 멈춘다', async () => {
  const h = setup();
  try {
    const { account: cliAcc } = addAccount(h.db, { name: 'cli', runner: 'claude' }, 't');
    const cliProf = addProfile(h.db, { name: 'cc', runner: 'claude', account: cliAcc.id }, 't');
    const s = createSession(h.db, { profile: cliProf.id }, 'user:web');
    await assert.rejects(() => goalJudgeFor(h.db, getSession(h.db, s.id), [])({ system: 's', user: 'u', signal: new AbortController().signal }), /도우미 프로필/);
    updateSettings(h.db, { assistant_profile: h.prof.id }, 'user:web');
    const fake = setFakeScript(h.acc.id, [verdict('끝남', '됨')]);
    const out = await goalJudgeFor(h.db, getSession(h.db, s.id), [])({ system: 's', user: 'u', signal: new AbortController().signal });
    assert.match(out, /판정: 끝남/);
    assert.deepEqual(fake.seen[0]!.tools, []);
    assert.ok(h.db.get("SELECT 1 FROM model_calls WHERE session_id = ? AND purpose = 'goal'", s.id));
  } finally {
    h.cleanup();
  }
});

/** 상태가 될 때까지 기다린다(고정된 기다림으로 순서를 맞추지 않는다). */
async function until(cond: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 4000; i++) {
    if (cond()) return;
    await new Promise((res) => setTimeout(res, 5));
  }
  assert.fail(`기다렸지만 되지 않음: ${what}`);
}

test('판정 중에 사용자 턴이 들어와 있으면: 그 판정(끝남이라도)은 기록만 하고 목표를 멈추지 않으며, 사용자 턴이 끝난 뒤 다시 판정한다', async () => {
  const h = setup();
  try {
    const s = h.chat();
    setFakeScript(h.acc.id, [{ text: 'a' }, { text: '사용자 요청 처리함' }]);
    let user: Row | null = null;
    const answers = [verdict('끝남', '예전 답으로는 끝남'), verdict('안 끝남', '사용자 요청 뒤 남음', '일 2')];
    const r = new SessionRunner(h.db, { owner: 'test', backoff: [], goalJudge: () => async () => {
      if (!user) user = enqueueTurn(h.db, s.id, '이것도 해 줘', 'user:web');
      return answers.shift()!.text;
    } });
    const { turn } = setGoal(h.db, s.id, '일', 'user:web');
    await r.run(turn!);
    let g = goalState(h.db, s.id)!;
    assert.equal(g.status, 'on', '뒤에 온 사용자 요청이 있으니 예전 답의 판정으로 멈추지 않는다');
    assert.equal(g.last_verdict, null, '반영하지 않은 판정은 목표 상태를 바꾸지 않는다');
    assert.ok(goalRecords(h, s.id).some((m) => m.meta.verdict === 'done'));
    assert.equal(queued(h, s.id).length, 1);
    assert.equal(queued(h, s.id)[0]!.id, user!.id);
    await r.run(queued(h, s.id)[0]!);
    g = goalState(h.db, s.id)!;
    assert.equal(g.status, 'on');
    assert.equal(g.last_remaining, '일 2');
    assert.equal(g.used, 1);
    assert.equal(queued(h, s.id)[0]!.goal, 1);
  } finally {
    h.cleanup();
  }
});

test('판정이 도는 동안 사용자 턴이 끝나면: 앞 판정은 보존(기록)하고 반영하지 않으며, 사용자 턴의 판정을 이어서 한 번 한다', async () => {
  const h = setup();
  try {
    const s = h.chat();
    setFakeScript(h.acc.id, [{ text: 'a' }, { text: '사용자 요청 처리함' }]);
    let calls = 0;
    let r!: SessionRunner;
    r = new SessionRunner(h.db, { owner: 'test', backoff: [], goalJudge: () => async () => {
      calls++;
      if (calls === 1) {
        // 판정 호출이 도는 사이에 사용자 턴이 들어와 끝까지 돈다.
        const u = enqueueTurn(h.db, s.id, '이것부터 해 줘', 'user:web');
        await r.run(u);
        return verdict('끝남', '예전 답 기준').text;
      }
      return verdict('안 끝남', '사용자 요청 뒤 남음', '일 2').text;
    } });
    const { turn } = setGoal(h.db, s.id, '일', 'user:web');
    await r.run(turn!);
    const g = goalState(h.db, s.id)!;
    assert.equal(calls, 2, '사용자 턴의 판정이 빠지지 않고 한 번 더 돈다');
    assert.equal(g.pending, false, '판정 대기가 남지 않는다');
    assert.equal(g.status, 'on');
    assert.equal(g.last_remaining, '일 2');
    assert.equal(g.used, 1);
    assert.equal(queued(h, s.id).length, 1);
    assert.equal(queued(h, s.id)[0]!.goal, 1);
    assert.equal(events(h, 'goal.judged').length, 2, '앞 판정도 기록된다');
  } finally {
    h.cleanup();
  }
});

test('자동 턴이 큐에 있는데 사용자가 메시지를 보내면 사용자 요청이 먼저다: 자동 턴은 빼고, 사용자 턴 뒤에 다시 판정한다', async () => {
  const h = setup();
  try {
    const s = h.chat();
    setFakeScript(h.acc.id, [{ text: 'a' }, { text: '사용자 요청 처리함' }, { text: '이후' }]);
    const answers = [verdict('안 끝남', '남음', '일 1'), verdict('안 끝남', '남음', '일 2')];
    const r = new SessionRunner(h.db, { owner: 'test', backoff: [], goalJudge: () => async () => answers.shift()!.text });
    const { turn } = setGoal(h.db, s.id, '일', 'user:web');
    await r.run(turn!);
    const auto = queued(h, s.id)[0]!;
    assert.equal(auto.goal, 1);
    assert.equal(goalState(h.db, s.id)!.used, 1);
    const user = enqueueTurn(h.db, s.id, '잠깐, 이것부터', 'user:web');
    r.tick();
    await until(() => h.db.get('SELECT status FROM turns WHERE id = ?', user.id)!.status === 'done' && r.active.size === 0 && r.judging.size === 0, '사용자 턴과 판정이 끝남');
    const a = h.db.get('SELECT * FROM turns WHERE id = ?', auto.id)!;
    assert.equal(a.status, 'cancelled', '먼저 넣었던 자동 턴은 돌지 않는다');
    assert.equal(a.started_at, null);
    const g = goalState(h.db, s.id)!;
    assert.equal(g.status, 'on');
    assert.equal(g.last_remaining, '일 2');
    assert.equal(g.used, 1, '돌지 않은 자동 턴은 세지 않는다');
    const q = queued(h, s.id);
    assert.equal(q.length, 1);
    assert.equal(q[0]!.goal, 1);
    assert.match(q[0]!.input, /일 2/);
  } finally {
    h.cleanup();
  }
});

test('판정 호출이 계정 한도에 걸리면 목표를 멈추지 않고 계정 대기로 두었다가, 계정이 풀리면 판정을 이어 한다', async () => {
  const h = setup();
  try {
    const s = h.chat();
    setFakeScript(h.acc.id, [{ text: 'a' }, { error: 'rate_limit', reset: 3_600_000 }, verdict('안 끝남', '남음', '일 1')]);
    const r = new SessionRunner(h.db, { owner: 'test', backoff: [] });
    const { turn } = setGoal(h.db, s.id, '일', 'user:web');
    await r.run(turn!);
    let g = goalState(h.db, s.id)!;
    assert.equal(g.status, 'on', '한도는 실패가 아니다');
    assert.equal(g.stop_code, null);
    assert.equal(g.pending, true, '판정은 아직 남아 있다');
    assert.ok(g.waiting, '계정 대기 까닭이 보인다');
    assert.equal(getSession(h.db, s.id).status, 'waiting_account');
    assert.equal(events(h, 'goal.stopped').length, 0);
    r.tick();
    assert.equal(r.judging.size, 0, '계정이 막혀 있는 동안은 판정을 깨우지 않는다');
    h.db.run('DELETE FROM account_states');
    r.tick();
    await until(() => !goalState(h.db, s.id)!.pending && r.judging.size === 0, '판정이 이어서 끝남');
    g = goalState(h.db, s.id)!;
    assert.equal(g.status, 'on');
    assert.equal(g.waiting, null);
    assert.equal(g.last_remaining, '일 1');
    assert.equal(g.used, 1);
    assert.equal(queued(h, s.id).length, 1);
    assert.notEqual(getSession(h.db, s.id).status, 'waiting_account');
  } finally {
    h.cleanup();
  }
});

test('목표가 켜진 턴이 실패하면 알림은 기존 실패 알림 한 번뿐이다', async () => {
  const h = setup();
  try {
    const s = h.chat();
    setFakeScript(h.acc.id, [{ error: 'bad_request' }]);
    setGoal(h.db, s.id, '일', 'user:web');
    await runQueued(h, s.id);
    assert.equal(goalState(h.db, s.id)!.stop_code, 'failed');
    const all = listEvents(h.db, { limit: 500 }).filter((e) => e.data?.session_id === s.id);
    const notices = all.map((e) => noticeFor(h.db, e, 'all')).filter(Boolean);
    assert.equal(notices.length, 1, JSON.stringify(notices));
    assert.match(notices[0]!.title, /실패/);
  } finally {
    h.cleanup();
  }
});

test('판정 하나가 도는 동안 사용자 턴 두 개가 차례로 끝나면: 끝난 턴마다 판정 대기가 남아 차례로 판정하고, 마지막 턴의 판정만 반영한다', async () => {
  const h = setup();
  try {
    const s = h.chat();
    setFakeScript(h.acc.id, [{ text: 'a' }, { text: '첫 사용자 요청 처리함' }, { text: '둘째 사용자 요청 처리함' }]);
    const users: Row[] = [];
    let calls = 0;
    let r!: SessionRunner;
    r = new SessionRunner(h.db, { owner: 'test', backoff: [], goalJudge: () => async () => {
      calls++;
      if (calls === 1) {
        for (const text of ['이것부터', '이것도']) {
          const u = enqueueTurn(h.db, s.id, text, 'user:web');
          users.push(u);
          await r.run(u);
        }
        return verdict('끝남', '시작 턴 기준').text;
      }
      if (calls === 2) return verdict('물어야 함', '첫 사용자 턴 기준').text;
      return verdict('안 끝남', '둘째 사용자 턴 뒤 남음', '일 3').text;
    } });
    const { turn } = setGoal(h.db, s.id, '일', 'user:web');
    await r.run(turn!);
    assert.equal(calls, 3, '끝난 턴마다 판정이 한 번씩 돈다');
    const judged = events(h, 'goal.judged');
    assert.deepEqual(judged.map((e) => e.data.turn_id), [turn!.id, users[0]!.id, users[1]!.id], '끝난 차례대로 판정');
    assert.deepEqual(judged.map((e) => e.data.applied), [false, false, true], '뒤에 끝난 턴이 있으면 반영하지 않는다');
    assert.deepEqual(goalRecords(h, s.id).filter((m) => m.meta.action === 'judged').map((m) => m.meta.turn_id), [turn!.id, users[0]!.id, users[1]!.id]);
    const g = goalState(h.db, s.id)!;
    assert.equal(g.pending, false);
    assert.equal(g.status, 'on', '반영하지 않은 끝남 · 물어야 함으로 멈추지 않는다');
    assert.equal(g.last_verdict, 'not_done');
    assert.equal(g.last_remaining, '일 3');
    assert.equal(g.same_count, 1);
    assert.equal(g.used, 1);
    assert.equal(queued(h, s.id).length, 1);
    assert.equal(queued(h, s.id)[0]!.goal, 1);
  } finally {
    h.cleanup();
  }
});

test('첫 판정이 도는 동안 답이 다른 사용자 턴 두 개가 끝나면: 판정마다 제 턴의 답만 넘기고 기록도 제 턴으로 남는다', async () => {
  const h = setup();
  try {
    const s = h.chat();
    setFakeScript(h.acc.id, [{ text: '시작 턴의 답' }, { text: '첫 사용자 턴의 답' }, { text: '둘째 사용자 턴의 답' }]);
    const users: Row[] = [];
    const prompts: string[] = [];
    let r!: SessionRunner;
    r = new SessionRunner(h.db, { owner: 'test', backoff: [], goalJudge: () => async (req) => {
      prompts.push(req.user);
      if (prompts.length === 1) {
        for (const text of ['이것부터', '이것도']) {
          const u = enqueueTurn(h.db, s.id, text, 'user:web');
          users.push(u);
          await r.run(u);
        }
        return verdict('안 끝남', '판정 1', '일 1').text;
      }
      return prompts.length === 2 ? verdict('안 끝남', '판정 2', '일 2').text : verdict('안 끝남', '판정 3', '일 3').text;
    } });
    const { turn } = setGoal(h.db, s.id, '일', 'user:web');
    await r.run(turn!);
    assert.equal(prompts.length, 3);
    const answerOf = (p: string) => /<에이전트의 답>\n([\s\S]*?)\n<\/에이전트의 답>/.exec(p)?.[1];
    assert.deepEqual(prompts.map(answerOf), ['시작 턴의 답', '첫 사용자 턴의 답', '둘째 사용자 턴의 답'], '판정마다 제 턴에서 쓰인 답');
    const judged = events(h, 'goal.judged');
    assert.deepEqual(judged.map((e) => [e.data.turn_id, e.data.reason]), [[turn!.id, '판정 1'], [users[0]!.id, '판정 2'], [users[1]!.id, '판정 3']]);
    const recs = goalRecords(h, s.id).filter((m) => m.meta.action === 'judged');
    assert.deepEqual(recs.map((m) => [m.meta.turn_id, m.meta.reason]), [[turn!.id, '판정 1'], [users[0]!.id, '판정 2'], [users[1]!.id, '판정 3']]);
  } finally {
    h.cleanup();
  }
});

test('반영하지 않은 판정은 같은 남은 일 되풀이 수에 넣지 않는다', async () => {
  const h = setup();
  try {
    const s = h.chat();
    setFakeScript(h.acc.id, [{ text: 'a' }, { text: 'b' }, { text: '사용자 요청 처리함' }]);
    let calls = 0;
    let r!: SessionRunner;
    r = new SessionRunner(h.db, { owner: 'test', backoff: [], goalJudge: () => async () => {
      calls++;
      if (calls === 2) {
        // 자동 턴의 판정이 도는 사이 사용자 턴이 끝까지 돈다 — 이 판정은 반영되지 않는다.
        const u = enqueueTurn(h.db, s.id, '이것부터', 'user:web');
        await r.run(u);
      }
      return verdict('안 끝남', '남음', '같은 일').text;
    } });
    const { turn } = setGoal(h.db, s.id, '일', 'user:web');
    await r.run(turn!);
    assert.equal(goalState(h.db, s.id)!.same_count, 1);
    await r.run(queued(h, s.id)[0]!);
    assert.equal(calls, 3);
    const judged = events(h, 'goal.judged');
    assert.deepEqual(judged.map((e) => e.data.applied), [true, false, true]);
    const g = goalState(h.db, s.id)!;
    assert.equal(g.status, 'on', '반영된 같은 판정은 두 번뿐이라 멈추지 않는다');
    assert.equal(g.stop_code, null);
    assert.equal(g.same_count, 2);
    assert.equal(g.used, 2);
  } finally {
    h.cleanup();
  }
});

test('/goal off: 큐에서 아직 시작하지 않은 목표 턴은 빼고(돌지 않는다), 이미 도는 목표 턴과 사용자 턴은 건드리지 않는다', async () => {
  const h = setup();
  try {
    const s = h.chat();
    setFakeScript(h.acc.id, [{ text: 'a' }, verdict('안 끝남', '남음', '일 1')]);
    setGoal(h.db, s.id, '일', 'user:web');
    await runQueued(h, s.id);
    const auto = queued(h, s.id)[0]!;
    assert.equal(auto.goal, 1);
    const user = enqueueTurn(h.db, s.id, '사용자 요청', 'user:web');
    goalOff(h.db, s.id, 'user:web');
    const a = h.db.get('SELECT * FROM turns WHERE id = ?', auto.id)!;
    assert.equal(a.status, 'cancelled', '목표를 끄면 대기 중인 자동 턴은 돌지 않는다');
    assert.equal(a.started_at, null);
    assert.equal(h.db.get('SELECT status FROM turns WHERE id = ?', user.id)!.status, 'queued', '사용자 턴은 그대로');
    assert.equal(goalState(h.db, s.id)!.status, 'off');
    assert.ok(goalRecords(h, s.id).some((m) => m.meta.action === 'off' && m.meta.cancelled === 1));

    // 이미 도는 목표 턴은 끄더라도 끊지 않는다(멈추려면 멈춤을 누른다) — 끝난 뒤 판정 · 이어 넣기는 하지 않는다.
    const s2 = h.chat();
    const { turn } = setGoal(h.db, s2.id, '일', 'user:web');
    assert.ok(claimTurn(h.db, turn!.id, 'other'));
    goalOff(h.db, s2.id, 'user:web');
    assert.equal(h.db.get('SELECT status FROM turns WHERE id = ?', turn!.id)!.status, 'running', '도는 턴은 끊지 않는다');
  } finally {
    h.cleanup();
  }
});

test('첫 판정 중 사용자 턴이 시작되고, 그 뒤 판정 기록이 남은 다음 사용자 턴이 답하면: 사용자 턴의 판정에 그 답이 넘어간다(판정 기록은 턴 경계가 아니다)', async () => {
  const h = setup();
  try {
    const s = h.chat();
    setFakeScript(h.acc.id, [{ text: '시작 턴의 답' }]);
    let user!: Row;
    const prompts: string[] = [];
    const r = new SessionRunner(h.db, { owner: 'test', backoff: [], goalJudge: () => async (req) => {
      prompts.push(req.user);
      if (prompts.length === 1) {
        // 첫 판정이 도는 사이 사용자 턴이 시작돼 요청 글이 남는다(실행기가 하는 그대로: 집고 요청 글에 meta.turn_id).
        user = enqueueTurn(h.db, s.id, '이것부터', 'user:web');
        assert.ok(claimTurn(h.db, user.id, 'test'));
        addMessage(h.db, s.id, 'user', [{ type: 'text', text: '이것부터' }], { meta: { turn_id: user.id } });
        return verdict('안 끝남', '판정 1', '일 1').text;
      }
      return verdict('안 끝남', '판정 2', '일 2').text;
    } });
    const { turn } = setGoal(h.db, s.id, '일', 'user:web');
    await r.run(turn!);
    assert.equal(prompts.length, 1);
    // 첫 판정 기록(meta.turn_id = 시작 턴)이 사용자 요청 글 뒤에 남았다. 이제 사용자 턴이 답하고 끝난다.
    const rec = goalRecords(h, s.id).find((m) => m.meta.action === 'judged')!;
    const req = allMessages(h.db, s.id).find((m) => m.meta.turn_id === user.id && m.kind !== 'goal')!;
    assert.ok(rec.id > req.id, '판정 기록이 사용자 요청 글 뒤에 있다');
    addMessage(h.db, s.id, 'assistant', [{ type: 'text', text: '사용자 턴의 답' }]);
    h.db.tx(() => {
      finishTurn(h.db, user.id, 'done', { stop_reason: 'end_turn' });
      goalTurnEnded(h.db, h.db.get('SELECT * FROM turns WHERE id = ?', user.id)!, 'end_turn', 'test');
    });
    // 그 턴을 돌린 실행기가 턴 끝에 하는 그대로 판정한다(이미 끝난 턴이라 다시 돌지는 않는다).
    await r.run(h.db.get('SELECT * FROM turns WHERE id = ?', user.id)!);
    assert.equal(goalState(h.db, s.id)!.pending, false);
    assert.equal(prompts.length, 2);
    const answerOf = (p: string) => /<에이전트의 답>\n([\s\S]*?)\n<\/에이전트의 답>/.exec(p)?.[1];
    assert.deepEqual(prompts.map(answerOf), ['시작 턴의 답', '사용자 턴의 답']);
  } finally {
    h.cleanup();
  }
});
