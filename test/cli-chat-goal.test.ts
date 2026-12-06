// 지속 목표 2/3(CLI): iris chat의 /goal — 세우기 · 보기 · 끄기 · 상한, 판정 · 자동 이어 가기 · 멈춤 표시.
// 임시 홈 · 가짜 모델(대화와 판정이 같은 계정의 대본을 차례로 쓴다). 대화형 입력은 화면에 상태가 나타난 것을 본 뒤에 넣는다(시간으로 맞추지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { world } from './helpers.ts';
import type { Db, Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { allMessages, cancelTurns, createSession, getSession } from '../src/core/sessions.ts';
import { goalState } from '../src/core/goal.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import { chatCmd, chatCommand, type ChatOptions } from '../src/cli/chat.ts';
import { parseCommand } from '../src/core/chat-commands.ts';

function setup() {
  const w = world({ verify: [] });
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const agent = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'auto' }, 't');
  return { ...w, acc: account, agent };
}
const verdict = (v: string, reason: string, remaining?: string) => ({ text: `판정: ${v}\n까닭: ${reason}${remaining ? `\n남은 일: ${remaining}` : ''}` });
const lastChat = (db: Db): Row => db.get<Row>("SELECT * FROM sessions WHERE kind = 'chat' ORDER BY rowid DESC LIMIT 1")!;
const goalTurns = (db: Db, sid: string): Row[] => db.all('SELECT * FROM turns WHERE session_id = ? AND goal = 1 ORDER BY created_at, rowid', sid);
const judged = (db: Db, sid: string): Row[] => allMessages(db, sid).filter((m) => m.kind === 'goal' && m.meta?.action === 'judged');
const count = (s: string, re: RegExp): number => s.split(re).length - 1;

function typing(db: Db, o: Omit<ChatOptions, 'io'> = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  let out = '';
  let waiters: (() => void)[] = [];
  output.on('data', (d) => {
    out += String(d);
    const w = waiters;
    waiters = [];
    w.forEach((f) => f());
  });
  const prompts = () => out.split('› ').length - 1;
  const until = (cond: () => boolean) => new Promise<void>((res) => {
    const check = () => (cond() ? res() : waiters.push(check));
    check();
  });
  const done = chatCmd(db, { ...o, io: { input, output } });
  return {
    out: () => out,
    /** 프롬프트를 기다리지 않고 그대로 친다. */
    raw: (text: string) => { input.write(text); },
    /** 화면에 re가 나올 때까지(from 뒤에서) 기다린다. */
    see: (re: RegExp, from = 0) => until(() => re.test(out.slice(from))),
    line: async (text: string) => {
      const n = prompts();
      await until(() => prompts() >= Math.max(1, n));
      const seen = prompts();
      input.write(`${text}\n`);
      await until(() => prompts() > seen);
    },
    exit: async () => {
      await until(() => prompts() >= 1);
      input.write('/exit\n');
      await done;
    },
  };
}

test('/goal <글>: 안 끝남 두 번 · 끝남 한 번이면 자동 턴이 두 번 돌고 멈춤 표시. /goal 보기에 목표 · 횟수/상한 · 마지막 판정 · 토큰', async () => {
  const h = setup();
  try {
    setFakeScript(h.acc.id, [
      { text: '시작함' }, verdict('안 끝남', '문서가 남음', '문서 쓰기'),
      { text: '문서 씀' }, verdict('안 끝남', '시험이 남음', '시험 돌리기'),
      { text: '시험 통과' }, verdict('끝남', '모두 끝남'),
    ]);
    const t = typing(h.db);
    // 첫 메시지 전에 세우면 대화를 만들고 그 글로 바로 시작한다(코어: 쉬는 대화면 시작 요청을 넣는다).
    await t.line('/goal 문서와 시험을 끝내기');
    await t.see(/지속 목표 멈춤 — 목표를 이룸/);
    const s = lastChat(h.db);
    const turns = goalTurns(h.db, s.id);
    assert.equal(turns.length, 3, '시작 요청 하나 + 자동 이어 가기 두 번');
    assert.ok(turns.every((x) => x.status === 'done'));
    assert.equal(turns.filter((x) => x.created_by === 'iris:goal').length, 3);
    const out = t.out();
    assert.match(out, /지속 목표 세움/);
    assert.equal(count(out, /↻ 목표 자동 이어 가기 \d+\/20/), 2, '자동 이어 가기 줄 두 번');
    assert.match(out, /↻ 목표 자동 이어 가기 1\/20 — 남은 일: 문서 쓰기/);
    assert.match(out, /↻ 목표 자동 이어 가기 2\/20 — 남은 일: 시험 돌리기/);
    assert.equal(count(out, /목표 판정: 안 끝남/), 2);
    assert.equal(count(out, /목표 판정: 끝남 — 모두 끝남/), 1);
    assert.match(out, /지속 목표 멈춤 — 목표를 이룸: 모두 끝남 \(자동 이어 가기 2\/20\)/);
    const g = goalState(h.db, s.id)!;
    assert.equal(g.status, 'paused');
    assert.equal(g.stop_code, 'done');
    assert.equal(g.set_by, 'user:cli');
    // 보기
    const before = t.out().length;
    await t.line('/goal');
    const shown = t.out().slice(before);
    assert.match(shown, /지속 목표: 문서와 시험을 끝내기/);
    assert.match(shown, /멈춤 — 목표를 이룸/);
    assert.match(shown, /자동 이어 가기: 2 \/ 20번/);
    assert.match(shown, /마지막 판정: 끝남 — 모두 끝남/);
    assert.match(shown, new RegExp(`쓴 토큰: ${g.tokens.toLocaleString('en-US')}`));
    await t.exit();
  } finally { h.cleanup(); }
});

test('/goal --max 1: 자동 이어 가기 한 번 뒤 상한에서 멈춤 표시', async () => {
  const h = setup();
  try {
    setFakeScript(h.acc.id, [
      { text: '시작함' }, verdict('안 끝남', '남음', '일 1'),
      { text: '일 1 함' }, verdict('안 끝남', '또 남음', '일 2'),
      { text: '쓰이면 안 됨' },
    ]);
    const t = typing(h.db);
    await t.line('/goal --max 1 큰 일');
    await t.see(/지속 목표 멈춤 — 자동 이어 가기 상한\(1번\)에 닿음/);
    const s = lastChat(h.db);
    assert.equal(goalTurns(h.db, s.id).length, 2, '시작 + 자동 한 번');
    assert.equal(count(t.out(), /↻ 목표 자동 이어 가기 /), 1);
    assert.equal(goalState(h.db, s.id)!.stop_code, 'limit');
    // 상한만 바꾸기
    const before = t.out().length;
    await t.line('/goal --max 3');
    assert.match(t.out().slice(before), /상한 1 → 3번/);
    assert.equal(goalState(h.db, s.id)!.max, 3);
    await t.exit();
  } finally { h.cleanup(); }
});

test('/goal off: 켜진 목표(판정이 계정을 기다림)를 끄면 계정이 풀려도 자동 턴이 없다', async () => {
  const h = setup();
  try {
    setFakeScript(h.acc.id, [{ text: '시작함' }, { error: 'rate_limit', reset: 3_600_000 }, { text: '안녕하세요' }, verdict('안 끝남', '남음', '쓰이면 안 됨')]);
    const t = typing(h.db);
    await t.line('/goal 일');
    await t.see(/목표 판정이 계정을 기다립니다/);
    const s = lastChat(h.db);
    assert.equal(goalState(h.db, s.id)!.status, 'on');
    let from = t.out().length;
    await t.line('/goal off');
    assert.match(t.out().slice(from), /지속 목표 끔/);
    assert.equal(goalState(h.db, s.id)!.status, 'off');
    h.db.run('DELETE FROM account_states');
    from = t.out().length;
    await t.line('안녕');
    await t.see(/안녕하세요/, from);
    await t.exit();
    assert.equal(goalTurns(h.db, s.id).length, 1, '시작 요청뿐 — 자동 이어 가기 없음');
    assert.equal(judged(h.db, s.id).length, 0, '꺼진 뒤 판정 없음');
    assert.doesNotMatch(t.out(), /↻ 목표 자동 이어 가기/);
    // 없는 목표를 끄면 알려 준다.
    const r = chatCommand(h.db, s.id, parseCommand('/goal --max 5'));
    assert.ok(r.error);
    assert.match(r.text, /목표가 없습니다/);
  } finally { h.cleanup(); }
});

test('/goal 보기: 목표가 없으면 세우는 법. 첫 메시지 전의 보기 · 끄기는 대화를 만들지 않는다', async () => {
  const h = setup();
  try {
    const t = typing(h.db);
    let from = t.out().length;
    await t.line('/goal');
    assert.match(t.out().slice(from), /아직 대화가 없습니다/);
    from = t.out().length;
    await t.line('/goal off');
    assert.match(t.out().slice(from), /아직 대화가 없습니다/);
    await t.exit();
    assert.equal(h.db.get('SELECT count(*) AS n FROM sessions')!.n, 0);
    const s = createSession(h.db, { profile: h.agent.id }, 'user:cli');
    assert.match(chatCommand(h.db, s.id, parseCommand('/goal')).text, /목표가 없습니다.*\/goal <글>/s);
  } finally { h.cleanup(); }
});

test('하위 대화에서 /goal은 코어의 거절 문구를 그대로 보인다(--resume)', async () => {
  const h = setup();
  try {
    const parent = createSession(h.db, { profile: h.agent.id }, 'user:cli');
    const sub = createSession(h.db, { profile: h.agent.id, parent_id: parent.id }, 'user:cli');
    const t = typing(h.db, { resume: sub.id });
    for (const l of ['/goal 일', '/goal', '/goal off', '/goal --max 3']) {
      const from = t.out().length;
      await t.line(l);
      assert.match(t.out().slice(from), /지속 목표는 사용자와 하는 대화에서만 세울 수 있습니다/, l);
    }
    await t.exit();
    assert.equal(h.db.get('SELECT count(*) AS n FROM session_goals')!.n, 0);
    assert.equal(getSession(h.db, sub.id).status, 'idle');
  } finally { h.cleanup(); }
});

test('자동 요청이 도는 중 멈춤(Ctrl+C · iris session stop과 같은 cancelTurns)은 그 요청을 멈추고 목표의 자동 이어 가기도 멈춘다', async () => {
  const h = setup();
  try {
    // 자동 요청의 답이 화면에 나온 뒤 오래 붙잡힌다(멈춤으로 풀린다) — 기다림은 화면 상태로 맞춘다.
    setFakeScript(h.acc.id, [{ text: '시작함' }, verdict('안 끝남', '남음', '일 1'), { text: '자동 요청 도는 중', hold: 600_000 }, verdict('안 끝남', '쓰이면 안 됨', '일 2')]);
    const input = new PassThrough();
    const output = new PassThrough();
    let out = '';
    let waiters: (() => void)[] = [];
    output.on('data', (d) => { out += String(d); const w = waiters; waiters = []; w.forEach((f) => f()); });
    const until = (cond: () => boolean) => new Promise<void>((res) => { const check = () => (cond() ? res() : waiters.push(check)); check(); });
    const done = chatCmd(h.db, { io: { input, output } });
    await until(() => out.includes('› '));
    input.write('/goal 일\n');
    await until(() => out.includes('자동 요청 도는 중'));
    // 시험 입출력은 터미널이 아니라 Ctrl+C를 보낼 수 없다 — Ctrl+C 처리기와 같은 멈춤(cancelTurns)을 다른 곳에서 누른다. 도는 요청은 DB를 보고 스스로 멈춘다.
    cancelTurns(h.db, lastChat(h.db).id, 'user:cli');
    await until(() => /지속 목표 멈춤 — 사용자가 멈춤/.test(out));
    const s = lastChat(h.db);
    const g = goalState(h.db, s.id)!;
    assert.equal(g.status, 'paused');
    assert.equal(g.stop_code, 'cancelled');
    assert.equal(goalTurns(h.db, s.id).length, 2, '멈춘 뒤 새 자동 요청 없음');
    assert.equal(goalTurns(h.db, s.id)[1]!.status, 'cancelled');
    await until(() => out.split('› ').length - 1 >= 2);
    input.write('/exit\n');
    await done;
  } finally { h.cleanup(); }
});

test('뒤에서 도는 자동 요청이 승인을 물으면 입력 물음을 거두고 승인을 먼저 묻는다. 답한 뒤 입력 프롬프트가 다시 뜬다', async () => {
  const h = setup();
  try {
    h.db.run("UPDATE profiles SET permission_mode = 'ask' WHERE id = ?", h.agent.id);
    setFakeScript(h.acc.id, [
      { text: '시작함' }, verdict('안 끝남', '파일이 없음', '파일 만들기'),
      { text: '파일을 만들겠습니다.', tools: [{ name: 'write_file', input: { path: 'goal-note.txt', content: 'hi' } }] }, { text: '만들었습니다' }, verdict('끝남', '파일 있음'),
    ]);
    const t = typing(h.db);
    await t.line('/goal 파일 만들기');
    await t.see(/승인 필요/);
    const from = t.out().length;
    await t.line('y');
    await t.see(/지속 목표 멈춤 — 목표를 이룸/, from);
    const s = lastChat(h.db);
    assert.equal(goalTurns(h.db, s.id).length, 2);
    assert.equal(goalState(h.db, s.id)!.stop_code, 'done');
    await t.exit();
  } finally { h.cleanup(); }
});

test('자동 요청의 판정 중 사용자가 메시지를 보내 실행기가 그 메시지를 먼저 돌려도, 그 뒤 생긴 자동 요청은 입력을 더 치지 않아도 돈다', async () => {
  const h = setup();
  try {
    let reached!: () => void;
    const judging = new Promise<void>((res) => (reached = res));
    let open!: () => void;
    const gate = new Promise<void>((res) => (open = res));
    setFakeScript(h.acc.id, [
      { text: '시작함' }, { ...verdict('안 끝남', '남음', '일 1'), wait: () => (reached(), gate) },
      { text: '사용자 답' }, verdict('안 끝남', '또 남음', '일 2'),
      { text: '자동 답' }, verdict('끝남', '다 됨'),
    ]);
    const t = typing(h.db);
    await t.line('/goal 일');
    await judging;
    // 판정이 붙잡힌 동안 사용자가 메시지를 보낸다 — 실행기(tick)가 그 메시지를 먼저 돌린다.
    const from = t.out().length;
    await t.raw('먼저 이것\n');
    await t.see(/사용자 답/, from);
    open();
    // 더 치지 않아도: 사용자 메시지의 답으로 다시 판정 → 자동 요청이 돌고 → 끝남으로 멈춤.
    await t.see(/지속 목표 멈춤 — 목표를 이룸: 다 됨/, from);
    const s = lastChat(h.db);
    assert.match(t.out().slice(from), /자동 답/);
    assert.equal(goalTurns(h.db, s.id).filter((x) => x.status === 'done').length, 2, '시작 요청 + 사용자 메시지 뒤의 자동 요청');
    assert.equal(goalState(h.db, s.id)!.stop_code, 'done');
    await t.exit();
  } finally { h.cleanup(); }
});

test('자동 요청이 승인을 묻는 중 멈추면(Ctrl+C와 같은 cancelTurns) 승인 물음을 거두고, 답을 치지 않아도 요청이 끝나 목표가 멈춘다', async () => {
  const h = setup();
  try {
    h.db.run("UPDATE profiles SET permission_mode = 'ask' WHERE id = ?", h.agent.id);
    setFakeScript(h.acc.id, [
      { text: '시작함' }, verdict('안 끝남', '파일이 없음', '파일 만들기'),
      { text: '파일을 만들겠습니다.', tools: [{ name: 'write_file', input: { path: 'goal-note.txt', content: 'hi' } }] }, { text: '쓰이면 안 됨' }, verdict('끝남', '쓰이면 안 됨'),
    ]);
    const t = typing(h.db);
    await t.line('/goal 파일 만들기');
    await t.see(/승인 필요/);
    const from = t.out().length;
    cancelTurns(h.db, lastChat(h.db).id, 'user:cli');
    await t.see(/지속 목표 멈춤 — 사용자가 멈춤/, from);
    await t.see(/› /, from);
    const s = lastChat(h.db);
    assert.equal(goalState(h.db, s.id)!.stop_code, 'cancelled');
    assert.ok(goalTurns(h.db, s.id).every((x) => x.status !== 'running' && x.status !== 'queued'));
    assert.doesNotMatch(t.out(), /쓰이면 안 됨/);
    await t.exit();
  } finally { h.cleanup(); }
});
