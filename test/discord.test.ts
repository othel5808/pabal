// Discord 연동: 허용 사용자만 지시·승인, 채널↔프로젝트 연결, 답 전달, 버튼 승인. 연결은 가짜 전송 계층으로 대신한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { addInbox, listInbox, listTasks, resolveInbox } from '../src/core/tasks.ts';
import { SessionRunner } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import { DiscordBridge, getDiscordConfig, setDiscordConfig, type DiscordTransport } from '../src/gateway/discord.ts';

const ME = '111111111111111111';
const OTHER = '222222222222222222';
const BOT = '999999999999999999';
const CH = '333333333333333333';

class FakeTransport implements DiscordTransport {
  sent: { channel: string; payload: Row; id: string }[] = [];
  edits: Row[] = [];
  responses: Row[] = [];
  reactions: string[] = [];
  emit: (type: string, data: Row) => void = () => {};
  n = 0;
  async start(onEvent: (type: string, data: Row) => void) { this.emit = onEvent; }
  async stop() {}
  async send(channel: string, payload: Row) { const id = `m${++this.n}`; this.sent.push({ channel, payload, id }); return id; }
  async edit(channel: string, message: string, payload: Row) { this.edits.push({ channel, message, payload }); }
  async respond(id: string, token: string, payload: Row) { this.responses.push({ id, token, payload }); }
  async react(_c: string, _m: string, emoji: string) { this.reactions.push(emoji); }
  async dmChannel(user: string) { return `dm-${user}`; }
  status() { return { connected: true, user: 'iris', error: null }; }
}

function setup() {
  const w = world({ verify: [] });
  const { account } = addAccount(w.db, { name: 'm', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'f', permission_mode: 'ask' }, 't');
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  const t = new FakeTransport();
  const bridge = new DiscordBridge(w.db, t);
  setDiscordConfig(w.db, { enabled: true, allowed_user_ids: [ME], bindings: [{ channel_id: CH, project_id: w.project.id, profile_id: prof.id }] }, 't');
  let mid = 0;
  const msg = (content: string, extra: Row = {}) => bridge.onEvent('MESSAGE_CREATE', { id: `in${++mid}`, channel_id: CH, guild_id: 'g1', author: { id: ME }, content, timestamp: new Date().toISOString(), ...extra });
  const settle = async () => {
    const end = Date.now() + 8000;
    for (;;) {
      runner.tick();
      await bridge.pump();
      const busy = w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n;
      const pending = w.db.get<{ n: number }>("SELECT count(*) AS n FROM deliveries WHERE status IN ('pending','sending')")!.n;
      if (!busy && runner.active.size === 0 && !pending) return;
      if (Date.now() > end) throw new Error('시간 초과');
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  return { ...w, account, prof, runner, t, bridge, msg, settle, cleanup: () => { for (const ac of runner.active.values()) ac.abort(); w.cleanup(); } };
}

test('Discord: 허용한 사용자의 글만 지시가 되고, 답은 그 채널로 한 번만 간다', async () => {
  const h = setup();
  try {
    await h.bridge.start(1_000_000);
    await h.bridge.onEvent('READY', { user: { id: BOT } });
    setFakeScript(h.account.id, [{ text: '안녕하세요. 무엇을 도울까요?' }, { text: '두 번째 답' }]);

    // 허용되지 않은 사람, 봇, 웹훅의 글은 조용히 무시한다
    await h.msg('rm -rf 해줘', { author: { id: OTHER } });
    await h.msg('봇이 보낸 글', { author: { id: ME, bot: true } });
    await h.msg('웹훅', { webhook_id: 'w1' });
    await h.msg('작성자 없음', { author: undefined });
    // 연결되지 않은 채널: 지시가 아니다
    await h.msg('다른 채널', { channel_id: '444444444444444444' });
    assert.equal(h.db.get<{ n: number }>('SELECT count(*) AS n FROM turns')!.n, 0);
    assert.equal(h.t.sent.length, 0);

    await h.msg(`<@${BOT}> 안녕`, { mentions: [{ id: BOT }] });
    assert.deepEqual(h.t.reactions, ['👀'], '접수는 반응 하나로만 알린다');
    await h.settle();
    assert.equal(h.t.sent.length, 1);
    assert.deepEqual([h.t.sent[0]!.channel, h.t.sent[0]!.payload.content], [CH, '안녕하세요. 무엇을 도울까요?']);
    const turn = h.db.get('SELECT * FROM turns')!;
    assert.equal(turn.input, '안녕', '봇 멘션은 떼고 전달한다');
    assert.equal(turn.created_by, `user:discord:${ME}`);

    // 같은 글이 다시 와도(재연결) 한 번만 처리한다. 같은 채널의 다음 글은 같은 대화로 이어진다.
    await h.bridge.onEvent('MESSAGE_CREATE', { id: 'in6', channel_id: CH, guild_id: 'g1', author: { id: ME }, content: '안녕', timestamp: new Date().toISOString() });
    await h.msg('이어서');
    await h.settle();
    assert.equal(h.db.get<{ n: number }>('SELECT count(*) AS n FROM turns')!.n, 2);
    assert.equal(h.db.get<{ n: number }>("SELECT count(*) AS n FROM sessions WHERE kind = 'chat'")!.n, 1);
    await h.bridge.pump();
    assert.equal(h.t.sent.length, 2, '같은 답을 두 번 보내지 않는다');

    // 오래된 글, 너무 긴 글
    await h.msg('오래된 지시', { timestamp: new Date(Date.now() - 600_000).toISOString() });
    await h.msg('가'.repeat(8001));
    assert.equal(h.db.get<{ n: number }>('SELECT count(*) AS n FROM turns')!.n, 2);
    assert.match(h.t.sent.at(-1)!.payload.content, /너무 깁니다.*잘라서 실행하지 않았습니다/);

    // 명령
    await h.msg('!task 로그인 문구 정리\n오류 문구를 한국어로');
    assert.deepEqual(listTasks(h.db).map((x) => [x.title, x.body, x.created_by]), [['로그인 문구 정리', '오류 문구를 한국어로', `user:discord:${ME}`]]);
    await h.msg('!status');
    assert.match(h.t.sent.at(-1)!.payload.content, /내 차례 0건/);
    // 내 차례 숫자는 웹 작업 화면과 같다: 사용자 몫 + 에이전트가 처리할 수 있는 것(그중 몇 건인지 적는다). 알림은 따로.
    const ownAsks = ['plan_decision', 'merge_blocked', 'baseline_broken', 'morning_brief'].map((kind) => addInbox(h.db, { kind, title: `시험 ${kind}`, options: [{ id: 'ok', label: '확인', effect: '시험.' }] }, 'test')!);
    await h.msg('!status');
    const statusText = h.t.sent.map((m) => String(m.payload.content ?? '')).filter((x) => x.includes('내 차례')).at(-1)!;
    assert.match(statusText, /내 차례 3건/);
    assert.match(statusText, /에이전트가 처리할 수 있는 것 2건/);
    assert.match(statusText, /알림 1건/);
    for (const id of ownAsks) resolveInbox(h.db, id, 'ok', undefined, 'user:test');
    await h.bridge.pump();
    await h.msg('!new');
    await h.msg('새 대화의 첫 글');
    await h.settle();
    assert.equal(h.db.get<{ n: number }>("SELECT count(*) AS n FROM sessions WHERE kind = 'chat'")!.n, 2);

    // 허용 목록이 비면 아무도 통과하지 못한다
    setDiscordConfig(h.db, { allowed_user_ids: [] }, 't');
    await h.msg('이제 안 됨');
    assert.equal(h.db.get<{ n: number }>('SELECT count(*) AS n FROM turns')!.n, 3);
    assert.throws(() => setDiscordConfig(h.db, { allowed_user_ids: ['내이름'] }, 't'), /숫자여야/);
    assert.throws(() => setDiscordConfig(h.db, { token_env: 'MTA.abc-토큰값' }, 't'), /변수 이름/);
    assert.equal(JSON.stringify(getDiscordConfig(h.db)).includes('MTA'), false);
    await h.bridge.stop();
  } finally {
    h.cleanup();
  }
});

test('Discord: 도구 승인이 버튼으로 오고, 허용한 사용자가 누르면 대화가 이어진다. 다른 사람·이미 처리된 요청은 반영되지 않는다', async () => {
  const h = setup();
  try {
    await h.bridge.start(1_000_000);
    setFakeScript(h.account.id, [{ tools: [{ name: 'write_file', input: { path: 'note.txt', content: 'hi' } }] }, { text: '만들었습니다.' }]);
    await h.msg('note.txt 만들어줘');
    const end = Date.now() + 8000;
    while (!h.t.sent.some((s) => s.payload.components)) {
      h.runner.tick();
      await h.bridge.pump();
      if (Date.now() > end) throw new Error('버튼이 오지 않음');
      await new Promise((r) => setTimeout(r, 10));
    }
    const ask = h.t.sent.find((s) => s.payload.components)!;
    assert.equal(ask.channel, CH, '확인 요청은 그 대화가 있는 채널로 간다');
    assert.match(ask.payload.content, /\[확인 필요\]\*\* 도구 승인[\s\S]*note\.txt/);
    const buttons = ask.payload.components[0].components as Row[];
    assert.deepEqual(buttons.map((b) => b.label), ['이번만 허용', '이 세션에서 계속 허용', '거부']);
    assert.equal(buttons[2]!.style, 4);
    const item = listInbox(h.db)[0]!;
    const click = (user: Row, id = buttons[0]!.custom_id) => h.bridge.onEvent('INTERACTION_CREATE', { type: 3, id: 'i1', token: 'tok', member: { user }, data: { custom_id: id } });

    await click({ id: OTHER });
    await click({ id: ME, bot: true });
    assert.equal(listInbox(h.db).length, 1, '등록되지 않은 사람과 봇의 클릭은 반영되지 않는다');
    assert.equal(h.t.responses.at(-1)!.payload.data.flags, 64);

    await click({ id: ME });
    assert.equal(listInbox(h.db).length, 0);
    assert.equal(h.db.get('SELECT resolved_by, resolution FROM inbox WHERE id = ?', item.id)!.resolved_by, `user:discord:${ME}`);
    assert.deepEqual([h.t.responses.at(-1)!.payload.type, h.t.responses.at(-1)!.payload.data.components], [7, []], '누른 뒤 버튼을 닫는다');
    await h.settle();
    assert.equal(h.t.sent.at(-1)!.payload.content, '만들었습니다.');

    await click({ id: ME });
    assert.match(h.t.responses.at(-1)!.payload.data.content, /이미 처리된 요청/);

    // 웹·CLI에서 먼저 답하면 Discord의 버튼이 닫힌다(사용자 몫 요청 — 에이전트 몫은 Discord로 바로 보내지 않는다)
    addInbox(h.db, { kind: 'plan_decision', project_id: h.project.id, title: '다른 요청', body: '본문', options: [{ id: 'retry', label: '다시', effect: 'e' }] }, 'engine');
    await h.bridge.pump();
    const second = listInbox(h.db)[0]!;
    resolveInbox(h.db, second.id, 'retry', undefined, 'user:web');
    await h.bridge.pump();
    assert.match(h.t.edits.at(-1)!.payload.content, /\[처리됨\]\*\* 다른 요청\n→ 다시 \(web\)/);

    // 글을 같이 적어야 하는 선택지는 입력 창을 띄우고, 제출하면 그 글과 함께 반영된다
    addInbox(h.db, { kind: 'user_question', project_id: h.project.id, title: '질문: 포트?', body: '포트를 뭘로 할까요', options: [{ id: 'opt1', label: '4747', effect: 'e' }, { id: 'answer', label: '직접 답하기', effect: 'e' }] }, 'agent:x');
    await h.bridge.pump();
    const q = listInbox(h.db)[0]!;
    await click({ id: ME }, `iris:${q.id}:answer`);
    assert.equal(h.t.responses.at(-1)!.payload.type, 9);
    await h.bridge.onEvent('INTERACTION_CREATE', { type: 5, id: 'i2', token: 'tok', user: { id: ME }, data: { custom_id: `iris:${q.id}:answer`, components: [{ components: [{ value: '8080으로' }] }] } });
    assert.deepEqual({ ...h.db.get('SELECT resolution, resolved_note FROM inbox WHERE id = ?', q.id)! }, { resolution: 'answer', resolved_note: '8080으로' });

    // 길어서 다 못 보내는 요청에는 버튼을 붙이지 않는다(사용자 몫 요청)
    addInbox(h.db, { kind: 'protected_paths', project_id: h.project.id, title: '긴 요청', body: '줄\n'.repeat(4000), options: [{ id: 'approve', label: '승인', effect: 'e' }] }, 'engine');
    const before = h.t.sent.length;
    await h.bridge.pump();
    const long = h.t.sent.slice(before);
    assert.equal(long.some((s) => s.payload.components), false);
    assert.match(long.at(-1)!.payload.content, /버튼을 붙이지 않았습니다/);
    await h.bridge.stop();
  } finally {
    h.cleanup();
  }
});
