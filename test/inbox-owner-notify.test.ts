// 알림은 사용자 몫만 바로, 에이전트 몫은 오래 서 있을 때만(작업 t_91rh3sxv — 가르기 4/4).
// macOS 알림(noticeFor) · Discord 보내기(deliverInbox) · 프로젝트 웹훅(엔진 notify)과 오래 선 결정(checkStaleInbox)을 본다.
// 임시 홈에서만 돈다. 밖으로 접속하지 않는다(Discord는 가짜 전송 계층, 웹훅은 fetch를 가로챈다). 시각은 넣어 부른다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, type World } from './helpers.ts';
import type { Db, Row } from '../src/core/db.ts';
import { addInbox, askUser, createTask, getTask, REVIEW_DECISION_TITLE } from '../src/core/tasks.ts';
import { updateSettings } from '../src/core/settings.ts';
import { noticeFor } from '../src/core/osnotify.ts';
import { checkStaleInbox } from '../src/core/supervise.ts';
import { updateProject } from '../src/core/config.ts';
import { DiscordBridge, setDiscordConfig, type DiscordTransport } from '../src/gateway/discord.ts';

const ME = '111111111111111111';
const NOTIFY = '444444444444444444';
const m = 60_000;

class FakeTransport implements DiscordTransport {
  sent: { channel: string; payload: Row }[] = [];
  n = 0;
  async start() {}
  async stop() {}
  async send(channel: string, payload: Row) { this.sent.push({ channel, payload }); return `m${++this.n}`; }
  async edit() {}
  async respond() {}
  async react() {}
  async dmChannel(user: string) { return `dm-${user}`; }
  status() { return { connected: true, user: 'iris', error: null }; }
}

function ask(db: Db, kind: string, title = `시험 요청 ${kind}`): string {
  return addInbox(db, { kind, title, options: [{ id: 'ok', label: '확인', effect: '시험.' }] }, 'test')!;
}

/** inbox.added 이벤트로 macOS 알림이 만들어지는가. */
function osNotified(db: Db, inboxId: string): boolean {
  const ev = db.all("SELECT * FROM events WHERE type = 'inbox.added'").map((e) => ({ ...e, data: JSON.parse(e.data) })).find((e) => e.data.inbox_id === inboxId);
  assert.ok(ev, `${inboxId}의 inbox.added 이벤트`);
  return noticeFor(db, ev, 'inbox') !== null;
}

async function discord(w: World) {
  const t = new FakeTransport();
  const bridge = new DiscordBridge(w.db, t);
  setDiscordConfig(w.db, { enabled: true, allowed_user_ids: [ME], bindings: [], notify_channel_id: NOTIFY }, 't');
  await bridge.start(1_000_000);
  return { t, bridge };
}
const discordSent = (t: FakeTransport, title: string) => t.sent.some((s) => String(s.payload.content).includes(title));

test('바로 알림: 사용자 몫은 macOS · Discord로 바로, 에이전트 몫은 아님, 알림 종류는 그대로', async () => {
  const w = world();
  const { t, bridge } = await discord(w);
  try {
    const user = ask(w.db, 'plan_decision', '사용자 몫 요청');
    const decision = ask(w.db, 'review_limit', REVIEW_DECISION_TITLE);
    const agent = ask(w.db, 'merge_blocked', '에이전트 몫 요청');
    const limit = ask(w.db, 'review_limit', '검토 상한 요청');
    const notice = ask(w.db, 'morning_brief', '알림 요청');
    const unknown = ask(w.db, 'something_new', '모르는 종류 요청');
    assert.equal(osNotified(w.db, user), true);
    assert.equal(osNotified(w.db, decision), true, '"정할 일"은 사용자 몫');
    assert.equal(osNotified(w.db, agent), false);
    assert.equal(osNotified(w.db, limit), false, '검토 상한은 에이전트 몫');
    assert.equal(osNotified(w.db, notice), true);
    assert.equal(osNotified(w.db, unknown), true, '표에 없는 종류는 사용자 몫');
    await bridge.pump();
    assert.ok(discordSent(t, '사용자 몫 요청'));
    assert.ok(discordSent(t, REVIEW_DECISION_TITLE));
    assert.ok(discordSent(t, '알림 요청'));
    assert.ok(discordSent(t, '모르는 종류 요청'));
    assert.ok(!discordSent(t, '에이전트 몫 요청'), 'Discord로 에이전트 몫은 보내지 않는다');
    assert.ok(!discordSent(t, '검토 상한 요청'));
  } finally { await bridge.stop(); w.cleanup(); }
});

test('바로 알림: 설정으로 몫을 바꾸면 macOS · Discord 대상이 따라 바뀐다', async () => {
  const w = world();
  const { t, bridge } = await discord(w);
  try {
    updateSettings(w.db, { inbox_owner: { merge_blocked: 'user', plan_decision: 'agent' } }, 'user:cli');
    const toUser = ask(w.db, 'merge_blocked', '사용자에게 넘긴 요청');
    const toAgent = ask(w.db, 'plan_decision', '에이전트에게 맡긴 요청');
    assert.equal(osNotified(w.db, toUser), true);
    assert.equal(osNotified(w.db, toAgent), false);
    await bridge.pump();
    assert.ok(discordSent(t, '사용자에게 넘긴 요청'));
    assert.ok(!discordSent(t, '에이전트에게 맡긴 요청'));
    // 대기 중에 사용자 몫으로 되돌리면 그때 Discord로 간다(보내지 않은 것을 보낸 것으로 적어 두지 않는다).
    updateSettings(w.db, { inbox_owner: {} }, 'user:cli');
    await bridge.pump();
    assert.ok(discordSent(t, '에이전트에게 맡긴 요청'));
  } finally { await bridge.stop(); w.cleanup(); }
});

test('프로젝트 웹훅: 에이전트 몫 확인 요청은 바로 보내지 않고, 설정으로 사용자 몫이면 보낸다', async () => {
  const sent: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    sent.push(JSON.parse(String(init?.body ?? '{}')).content);
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  const hook = 'https://hook.example.invalid/x';
  try {
    for (const owner of ['agent', 'user'] as const) {
      sent.length = 0;
      const w = world({ verify: ['true'] });
      try {
        updateProject(w.db, 'demo', { notify_webhook: hook }, 'test');
        if (owner === 'user') updateSettings(w.db, { inbox_owner: { brief_missing: 'user' } }, 'user:cli');
        const { task } = createTask(w.db, { project: 'demo', brief: 'docs/tasks/none.md' }, 'test');
        await w.engine.drain();
        assert.ok(w.db.get("SELECT id FROM inbox WHERE kind = 'brief_missing' AND task_id = ?", task.id), '요청은 생긴다');
        const hit = sent.some((s) => s.startsWith('**[확인 필요]**') && s.includes(task.id));
        assert.equal(hit, owner === 'user', `${owner} 몫이면 ${owner === 'user' ? '보낸다' : '보내지 않는다'}\n${sent.join('\n---\n')}`);
      } finally { w.cleanup(); }
    }
  } finally {
    globalThis.fetch = real;
  }
});

test('오래 선 결정: 에이전트 몫만 서 있어도 알리고, 글에 누구 몫인지 적힌다', async () => {
  const w = world();
  const { t, bridge } = await discord(w);
  try {
    const { task } = createTask(w.db, { project: 'demo', title: '오래 선 작업', body: 'x' }, 'test');
    w.db.run("UPDATE tasks SET status = 'running', stage = 'review' WHERE id = ?", task.id);
    askUser(w.db, getTask(w.db, task.id), { kind: 'merge_blocked', title: '반영 못 함', body: '', reason: 'r', options: [{ id: 'ok', label: '확인', effect: '.' }] });
    const t0 = w.db.get('SELECT created_at FROM inbox WHERE task_id = ?', task.id)!.created_at as number;
    const ev = checkStaleInbox(w.db, t0 + 31 * m)!;
    assert.ok(ev, '에이전트 몫만 서 있어도 알린다');
    assert.equal(ev.data.items.length, 1);
    assert.equal(ev.data.items[0].owner, 'agent');
    assert.match(ev.message, /내가 정할 것 0 · 에이전트가 처리할 수 있는 것 1/);
    const row = w.db.get("SELECT * FROM events WHERE type = 'inbox.stale' ORDER BY id DESC")!;
    const n = noticeFor(w.db, { ...row, data: JSON.parse(row.data) }, 'inbox')!;
    assert.match(n.body, /에이전트가 처리할 수 있는 것 1/, 'macOS 알림 글에 몫이 적힌다');
    await bridge.pump();
    const msg = t.sent.find((s) => String(s.payload.content).includes('[결정 대기]'));
    assert.ok(msg, 'Discord 알림 채널로 간다');
    assert.match(msg.payload.content, /에이전트가 처리할 수 있는 것 1/);
    assert.match(msg.payload.content, /에이전트 몫/);
  } finally { await bridge.stop(); w.cleanup(); }
});

test('오래 선 결정: 작업에 묶이지 않은 요청 — 에이전트 몫으로 바꾸면 바로 알림에서 빠지고 오래 선 알림에 잡힌다', async () => {
  const w = world();
  const { t, bridge } = await discord(w);
  try {
    updateSettings(w.db, { inbox_owner: { account_auth: 'agent' } }, 'user:cli');
    const id = ask(w.db, 'account_auth', '로그인 필요 요청');
    assert.equal(osNotified(w.db, id), false, '(가) macOS 바로 알림에서 빠진다');
    await bridge.pump();
    assert.ok(!discordSent(t, '로그인 필요 요청'), '(가) Discord 보내기에서 빠진다');
    const t0 = w.db.get('SELECT created_at FROM inbox WHERE id = ?', id)!.created_at as number;
    const ev = checkStaleInbox(w.db, t0 + 31 * m)!;
    assert.ok(ev, '(나) 오래 서 있으면 알린다');
    assert.deepEqual(ev.data.items.map((i: Row) => i.inbox_id), [id]);
    assert.doesNotMatch(ev.message, /null|undefined/);
    const row = w.db.get("SELECT * FROM events WHERE type = 'inbox.stale' ORDER BY id DESC")!;
    const n = noticeFor(w.db, { ...row, data: JSON.parse(row.data) }, 'inbox')!;
    assert.doesNotMatch(n.body, /null|undefined/);
    assert.match(n.body, /로그인 필요 요청/);
    await bridge.pump();
    const msg = t.sent.find((s) => String(s.payload.content).includes('[결정 대기]'));
    assert.ok(msg, '프로젝트가 없으면 Discord 알림 채널로 간다');
    assert.equal(msg.channel, NOTIFY);
    assert.doesNotMatch(msg.payload.content, /null|undefined/);
    assert.match(msg.payload.content, /- 로그인 필요 요청 \(/, '작업 · 프로젝트가 없으면 요청 제목만');
    // 한 시간에 한 번까지는 그대로.
    assert.equal(checkStaleInbox(w.db, t0 + 60 * m), null);

    // 되돌려 사용자 몫이면: 오래 선 알림에 들어가지 않고 바로 알림에 들어간다.
    updateSettings(w.db, { inbox_owner: {} }, 'user:cli');
    const id2 = ask(w.db, 'account_auth', '두 번째 로그인 요청');
    assert.equal(osNotified(w.db, id2), true);
    await bridge.pump();
    assert.ok(discordSent(t, '두 번째 로그인 요청'));
    const t1 = w.db.get('SELECT created_at FROM inbox WHERE id = ?', id2)!.created_at as number;
    assert.equal(checkStaleInbox(w.db, Math.max(t0 + 200 * m, t1 + 200 * m)), null, '작업에 묶이지 않은 사용자 몫은 오래 선 알림에 넣지 않는다');
  } finally { await bridge.stop(); w.cleanup(); }
});
