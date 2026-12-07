// 상태 보기 3/4(CLI): iris chat의 /context · /agents · 한도 근처 경고 한 줄.
// 임시 홈 · 가짜 모델. 대화형 입력은 화면에 상태가 나타난 것을 본 뒤에 넣는다(시간으로 맞추지 않는다). 실제 CLI 실행기는 부르지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { world } from './helpers.ts';
import type { Db, Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createSession, enqueueTurn, getSession, patchSession } from '../src/core/sessions.ts';
import { listInbox, resolveInbox } from '../src/core/tasks.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import { chatCmd, type ChatOptions } from '../src/cli/chat.ts';
import { SessionRunner } from '../src/agent/runner.ts';


function setup() {
  const w = world({ verify: [] });
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const agent = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'auto', context_window: 100_000 } as Row, 't');
  return { ...w, acc: account, agent };
}
const lastChat = (db: Db): Row => db.get<Row>("SELECT * FROM sessions WHERE kind = 'chat' ORDER BY rowid DESC LIMIT 1")!;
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
    until,
    /** 한 줄 치고 그 결과 뒤 다음 프롬프트가 뜰 때까지 기다린 뒤, 그 줄이 낸 출력을 돌려준다. */
    line: async (text: string): Promise<string> => {
      const n = prompts();
      await until(() => prompts() >= Math.max(1, n));
      const seen = prompts();
      const from = out.length;
      input.write(`${text}\n`);
      await until(() => prompts() > seen);
      return out.slice(from);
    },
    exit: async () => {
      await until(() => prompts() >= 1);
      input.write('/exit\n');
      await done;
    },
  };
}

test('native: 첫 메시지 전 /context는 한 줄, 큰 입력 토큰을 받은 뒤 /context에 퍼센트 · 문턱 · 어림', async () => {
  const h = setup();
  try {
    setFakeScript(h.acc.id, [{ text: '답', input_tokens: 30_000, output_tokens: 1_000 }]);
    const t = typing(h.db);
    const before = await t.line('/context');
    assert.match(before, /아직 대화가 없습니다/);
    assert.equal(before.trim().split('\n').filter((l) => l.trim() && !l.includes('›')).length, 1, '첫 메시지 전이면 한 줄');
    await t.line('안녕');
    const shown = await t.line('/context');
    assert.match(shown, /창 100,000토큰 중 31,000 사용 \(31%\)/);
    assert.match(shown, /마지막 요청 입력 30,000 \+ 그 답 1,000/);
    assert.match(shown, /자동 요약 문턱 75,000/);
    assert.match(shown, /범주별 어림/);
    assert.doesNotMatch(shown, /알 수 없음/);
    assert.match(shown, /창 크기 출처: 프로필 지정/, '창 크기가 어디서 왔는지 한 줄');
    await t.exit();
  } finally { h.cleanup(); }
});

test('문턱의 60%를 넘긴 답 뒤 경고 한 줄 — 같은 단계는 한 번만, 85%에 닿으면 그 단계 한 줄', async () => {
  const h = setup();
  try {
    // 창 100,000 · 문턱 75,000 → 60% = 45,000, 85% = 63,750
    setFakeScript(h.acc.id, [
      { text: '하나', input_tokens: 10_000, output_tokens: 100 },
      { text: '둘', input_tokens: 50_000, output_tokens: 100 },
      { text: '셋', input_tokens: 52_000, output_tokens: 100 },
      { text: '넷', input_tokens: 70_000, output_tokens: 100 },
    ]);
    const t = typing(h.db);
    const a = await t.line('하나');
    assert.doesNotMatch(a, /자동 요약 문턱의/);
    const b = await t.line('둘');
    assert.equal(count(b, /자동 요약 문턱의 60%에 닿았습니다/), 1);
    const c = await t.line('셋');
    assert.doesNotMatch(c, /자동 요약 문턱의/, '같은 단계는 다시 알리지 않는다');
    const d = await t.line('넷');
    assert.equal(count(d, /자동 요약 문턱의 85%에 닿았습니다/), 1);
    assert.equal(count(t.out(), /자동 요약 문턱의 60%/), 1);
    // 모델에게 가는 글에는 넣지 않는다
    const s = lastChat(h.db);
    const msgs = h.db.all('SELECT content FROM messages WHERE session_id = ?', s.id).map((m) => String(m.content)).join('\n');
    assert.doesNotMatch(msgs, /자동 요약 문턱의/);
    await t.exit();
  } finally { h.cleanup(); }
});

test('CLI 실행기 대화: 실행기가 남긴 마지막 요청 값이 있으면 그 숫자와 출처, 없으면 "알 수 없음"', async () => {
  const h = setup();
  try {
    const { account } = addAccount(h.db, { name: 'cl', runner: 'claude' }, 't');
    const prof = addProfile(h.db, { name: 'cl-agent', runner: 'claude', account: account.id, permission_mode: 'auto' }, 't');
    const known = createSession(h.db, { profile: prof.id, project: 'demo', permission_mode: 'auto' }, 'user:test');
    patchSession(h.db, known.id, { state: { ...getSession(h.db, known.id).state, context_source: 'claude', last_prompt_tokens: 42_000, last_output_tokens: 800 } });
    const t1 = typing(h.db, { resume: known.id });
    const shown = await t1.line('/context');
    assert.match(shown, /42,800 사용/);
    assert.match(shown, /마지막 요청 입력 42,000 \+ 그 답 800 \(claude가 알려 준 값\)/);
    // 창 사용량은 아는 값이다(범주별 내역은 CLI가 알려 주지 않아 코어가 "범주별 내역: 알 수 없음"으로 적는다).
    assert.doesNotMatch(shown, /창 사용량: 알 수 없음/);
    await t1.exit();

    const unknown = createSession(h.db, { profile: prof.id, project: 'demo', permission_mode: 'auto' }, 'user:test');
    const t2 = typing(h.db, { resume: unknown.id });
    const shown2 = await t2.line('/context');
    assert.match(shown2, /창 사용량: 알 수 없음/);
    assert.doesNotMatch(shown2, /사용 \(/);
    await t2.exit();
  } finally { h.cleanup(); }
});

test('/agents: 없으면 한 줄, 하위 대화 · 이 대화의 제안으로 만든 작업 · 예약이 있으면 그 줄. /help에 두 명령', async () => {
  const h = setup();
  try {
    setFakeScript(h.acc.id, [
      { text: '첫 답' },
      { tools: [
        { name: 'propose_task', input: { title: '로그인 문구 정리', body: '오류 문구를 통일한다. 끝난 기준: npm test 통과.' } },
        { name: 'propose_schedule', input: { name: 'daily-check', cron: '0 9 * * *', title: '아침 점검', body: '의존성을 점검한다.' } },
      ] },
      { text: '제안했습니다.' },
    ]);
    // 제안은 프로젝트에 속한 대화만 올릴 수 있다.
    const t = typing(h.db, { project: 'demo' });
    const draft = await t.line('/agents');
    assert.match(draft, /아직 대화가 없습니다/);
    await t.line('안녕');
    const none = await t.line('/agents');
    assert.match(none, /이 대화에서 도는 것이 없습니다/);

    const s = lastChat(h.db);
    createSession(h.db, { profile: h.agent.id, project: 'demo', title: '↳ 조사', kind: 'sub', parent_id: s.id, permission_mode: 'auto' }, 'agent:test');
    await t.line('작업과 예약을 올려 줘');
    const inbox = listInbox(h.db);
    resolveInbox(h.db, inbox.find((i) => i.title.includes('로그인 문구 정리'))!.id, 'approve', undefined, 'user:test');
    resolveInbox(h.db, inbox.find((i) => i.title.includes('daily-check'))!.id, 'approve', undefined, 'user:test');
    const shown = await t.line('/agents');
    assert.match(shown, /하위 대화 · .* · ↳ 조사/);
    assert.match(shown, /큐 작업 · .* · 로그인 문구 정리/);
    assert.match(shown, /예약 · 켜짐 · daily-check/);
    assert.doesNotMatch(shown, /이 대화에서 도는 것이 없습니다/);

    const help = await t.line('/help');
    assert.match(help, /\/context/);
    assert.match(help, /\/agents/);
    await t.exit();
  } finally { h.cleanup(); }
});

test('다른 실행기(iris serve 등)가 처리한 답이 끝나면 입력을 기다리는 창에도 새 경고 한 줄 — 한 번만', async () => {
  const h = setup();
  try {
    setFakeScript(h.acc.id, [{ text: '먼저', input_tokens: 10_000, output_tokens: 100 }, { text: '뒤에서', input_tokens: 50_000, output_tokens: 100 }]);
    const t = typing(h.db);
    await t.line('먼저');
    const s = lastChat(h.db);
    // 이 창이 입력을 기다리는 사이 다른 실행기가 이 대화의 요청을 집어 끝낸다.
    const other = new SessionRunner(h.db, { owner: 'serve:test' });
    const turn = enqueueTurn(h.db, s.id, '뒤에서 돌 요청', 'user:web');
    await other.run(turn);
    await t.until(() => /자동 요약 문턱의 60%에 닿았습니다/.test(t.out()));
    const after = await t.line('/context');
    assert.doesNotMatch(after, /자동 요약 문턱의/);
    assert.equal(count(t.out(), /자동 요약 문턱의 60%/), 1);
    await t.exit();
  } finally { h.cleanup(); }
});
