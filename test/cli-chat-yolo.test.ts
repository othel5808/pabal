// 대화 yolo 3/4(CLI): iris chat --yolo, 대화 중 /yolo(세션 · 초안), 머리 · 상태 줄 표시, iris session list · show, 도움말에서 큐 yolo와 가르기.
// 임시 홈에서만 돈다(가짜 모델). 대화형 입력은 프롬프트가 다시 뜬 것을 본 뒤에 넣는다(시간으로 맞추지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { world } from './helpers.ts';
import type { Db, Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { allMessages, createSession, getSession } from '../src/core/sessions.ts';
import { YOLO_FROM_PLAN_NOTE } from '../src/core/session-settings.ts';
import { parseCommand, COMMAND_HELP } from '../src/core/chat-commands.ts';
import { chatCmd, chatCommand, createFromDraft, draftCommand, startDraft, type ChatOptions } from '../src/cli/chat.ts';

function setup() {
  const w = world({ verify: [] });
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const agent = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'ask' }, 't');
  const planner = addProfile(w.db, { name: 'planner', runner: 'native', account: account.id, model: 'fake-2', permission_mode: 'plan' }, 't');
  return { ...w, agent, planner };
}
const lastChat = (db: Db): Row => db.get<Row>("SELECT * FROM sessions WHERE kind = 'chat' ORDER BY rowid DESC LIMIT 1")!;
const yoloRecords = (db: Db, id: string): Row[] => allMessages(db, id).filter((m) => m.kind === 'setting' && (m.meta?.changes as Row[] | undefined)?.some((c) => c.field === 'yolo'));

// ───────────────────────── 해석기 ─────────────────────────

test('/yolo 해석: 인자 없으면 바꾸기(null), on · off, 잘못된 인자는 오류, 본문 속 /yolo · //yolo · 대문자는 글', () => {
  assert.deepEqual(parseCommand('/yolo'), { type: 'yolo', value: null });
  assert.deepEqual(parseCommand('/yolo on'), { type: 'yolo', value: true });
  assert.deepEqual(parseCommand('/yolo  off '), { type: 'yolo', value: false });
  const bad = parseCommand('/yolo maybe');
  assert.equal(bad.type, 'error');
  assert.match((bad as { message: string }).message, /\/yolo/);
  assert.deepEqual(parseCommand('이건 /yolo 켜 줘'), { type: 'text', text: '이건 /yolo 켜 줘' });
  assert.deepEqual(parseCommand('//yolo'), { type: 'text', text: '/yolo' });
  assert.deepEqual(parseCommand('/YOLO'), { type: 'text', text: '/YOLO' });
  assert.ok(COMMAND_HELP.some(([k]) => k.startsWith('/yolo')), '/help 목록에 /yolo');
});

// ───────────────────────── 초안 · --yolo ─────────────────────────

test('iris chat --yolo(초안): 첫 메시지로 만든 대화가 yolo이고 기록 한 줄이 남는다. 주지 않으면 꺼짐', () => {
  const h = setup();
  try {
    const on = createFromDraft(h.db, startDraft(h.db, { yolo: true }));
    assert.equal(getSession(h.db, on.id).yolo, 1);
    assert.equal(getSession(h.db, on.id).permission_mode, 'ask', '승인 방식은 그대로');
    assert.equal(yoloRecords(h.db, on.id).length, 1, '켠 기록');
    const off = createFromDraft(h.db, startDraft(h.db, {}));
    assert.equal(getSession(h.db, off.id).yolo, 0);
    // --mode와 같이 주면 승인 방식은 --mode, yolo는 따로 켜짐.
    const both = createFromDraft(h.db, startDraft(h.db, { yolo: true, mode: 'edit' }));
    assert.equal(getSession(h.db, both.id).permission_mode, 'edit');
    assert.equal(getSession(h.db, both.id).yolo, 1);
  } finally { h.cleanup(); }
});

test('초안의 /yolo: 바꾸기 · on · off, 계획 방식이면 알림 줄, 그 뒤 첫 메시지로 만든 대화가 yolo', () => {
  const h = setup();
  try {
    let d = startDraft(h.db, { profile: 'planner' });
    let r = draftCommand(h.db, d, parseCommand('/yolo'));
    assert.ok(!r.error, r.text);
    assert.equal(r.draft.yolo, true);
    assert.ok(r.text.includes(YOLO_FROM_PLAN_NOTE), `계획 방식 알림: ${r.text}`);
    d = r.draft;
    r = draftCommand(h.db, d, parseCommand('/yolo'));
    assert.equal(r.draft.yolo, false, '다시 치면 꺼짐');
    assert.match(r.text, /계획/, '끄면 켜기 전 승인 방식을 보인다');
    r = draftCommand(h.db, r.draft, parseCommand('/yolo on'));
    assert.equal(r.draft.yolo, true);
    const s = createFromDraft(h.db, r.draft);
    assert.equal(getSession(h.db, s.id).yolo, 1);
    assert.equal(getSession(h.db, s.id).permission_mode, 'plan');
  } finally { h.cleanup(); }
});

test('초안: 에이전트 이름표로는 --yolo · /yolo 거절', () => {
  const h = setup();
  try {
    assert.throws(() => startDraft(h.db, { yolo: true, yoloActor: 'ext-agent:cli' }), /사용자가 터미널/);
    const r = draftCommand(h.db, startDraft(h.db, {}), parseCommand('/yolo'), 'ext-agent:cli');
    assert.equal(r.error, true);
    assert.equal(r.draft.yolo, false);
  } finally { h.cleanup(); }
});

// ───────────────────────── 대화 중 /yolo ─────────────────────────

test('대화 중 /yolo: 켜고 끄기 — 끄면 승인 방식이 켜기 전 그대로, 이미 그 값이면 그대로라고, 바뀔 때마다 기록', () => {
  const h = setup();
  try {
    const s = createSession(h.db, { profile: h.agent.id, permission_mode: 'edit' }, 'user:cli');
    let r = chatCommand(h.db, s.id, parseCommand('/yolo'));
    assert.ok(!r.error, r.text);
    assert.match(r.text, /YOLO 켜짐/);
    assert.equal(getSession(h.db, s.id).yolo, 1);
    assert.equal(getSession(h.db, s.id).permission_mode, 'edit');
    r = chatCommand(h.db, s.id, parseCommand('/yolo on'));
    assert.match(r.text, /이미/);
    r = chatCommand(h.db, s.id, parseCommand('/yolo off'));
    assert.match(r.text, /YOLO 꺼짐/);
    assert.match(r.text, /수정 자동/, '켜기 전 승인 방식');
    assert.equal(getSession(h.db, s.id).yolo, 0);
    assert.equal(getSession(h.db, s.id).permission_mode, 'edit');
    assert.equal(yoloRecords(h.db, s.id).length, 2);
  } finally { h.cleanup(); }
});

test('대화 중 /yolo: 계획 방식에서 켜면 알림 줄, 에이전트 이름표로는 거절', () => {
  const h = setup();
  try {
    const s = createSession(h.db, { profile: h.planner.id }, 'user:cli');
    const r = chatCommand(h.db, s.id, parseCommand('/yolo'));
    assert.ok(r.text.includes(YOLO_FROM_PLAN_NOTE), r.text);
    const t = createSession(h.db, { profile: h.agent.id }, 'user:cli');
    const no = chatCommand(h.db, t.id, parseCommand('/yolo on'), 'ext-agent:cli');
    assert.equal(no.error, true);
    assert.equal(getSession(h.db, t.id).yolo, 0);
  } finally { h.cleanup(); }
});

test('대화 중 /yolo: CLI 실행기 대화면 실행기의 다른 점을 함께 보인다', () => {
  const h = setup();
  try {
    const { account } = addAccount(h.db, { name: 'cx', runner: 'codex' }, 't');
    const cx = addProfile(h.db, { name: 'cx', runner: 'codex', account: account.id, permission_mode: 'edit' }, 't');
    const s = createSession(h.db, { profile: cx.id }, 'user:cli');
    const r = chatCommand(h.db, s.id, parseCommand('/yolo'));
    assert.match(r.text, /Codex 실행기/);
  } finally { h.cleanup(); }
});

// ───────────────────────── 대화형: 머리 · 상태 줄 ─────────────────────────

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

test('iris chat 대화형: --yolo면 머리에 대화 YOLO 표시, 프롬프트에도 YOLO. /yolo off 뒤에는 프롬프트에서 빠진다', async () => {
  const h = setup();
  try {
    const t = typing(h.db, { yolo: true });
    await t.line('안녕');
    const s = lastChat(h.db);
    assert.equal(s.yolo, 1);
    assert.match(t.out(), /대화 YOLO 켜짐/);
    assert.match(t.out(), /YOLO › /);
    await t.line('/yolo off');
    const before = t.out().length;
    await t.line('/mode');
    assert.doesNotMatch(t.out().slice(before), /YOLO › /);
    await t.exit();
    assert.equal(getSession(h.db, s.id).yolo, 0);
  } finally { h.cleanup(); }
});

test('새 대화 --yolo: 계획 방식(--mode plan · 계획 프로필)이면 첫 요청 전에 계획 방식 알림, 아니면 없음', async () => {
  const h = setup();
  try {
    for (const o of [{ mode: 'plan' }, { profile: 'planner' }] as ChatOptions[]) {
      const t = typing(h.db, { ...o, yolo: true });
      await t.exit();
      assert.ok(t.out().includes(YOLO_FROM_PLAN_NOTE), JSON.stringify(o));
      assert.ok(t.out().indexOf(YOLO_FROM_PLAN_NOTE) < t.out().indexOf('› '), '첫 프롬프트 전에');
    }
    const plain = typing(h.db, { yolo: true });
    await plain.exit();
    assert.ok(!plain.out().includes(YOLO_FROM_PLAN_NOTE));
    const off = typing(h.db, { mode: 'plan' });
    await off.exit();
    assert.ok(!off.out().includes(YOLO_FROM_PLAN_NOTE), '--yolo 없으면 없음');
  } finally { h.cleanup(); }
});

test('새 대화 --profile <CLI 실행기> --yolo: 첫 요청 전에 실행기의 다른 점 알림', async () => {
  const h = setup();
  try {
    addProfile(h.db, { name: 'cc', runner: 'claude' }, 't');
    addProfile(h.db, { name: 'cx', runner: 'codex', permission_mode: 'edit' }, 't');
    for (const [profile, note] of [['cc', /Claude 실행기에서는/], ['cx', /Codex 실행기는/]] as const) {
      const t = typing(h.db, { profile, yolo: true });
      await t.exit();
      assert.match(t.out(), note, profile);
      const off = typing(h.db, { profile });
      await off.exit();
      assert.doesNotMatch(off.out(), note, `${profile} --yolo 없으면 없음`);
    }
  } finally { h.cleanup(); }
});

test('iris chat --profile planner --yolo "메시지"(파이프 아닌 한 번 보내기): 요청 전에 계획 방식 알림', () => {
  const h = setup();
  try {
    const r = cli(h.db.home, ['chat', '--profile', 'planner', '--yolo', '안녕']);
    assert.equal(r.code, 0, r.out);
    assert.ok(r.out.includes(YOLO_FROM_PLAN_NOTE), r.out);
  } finally { h.cleanup(); }
});

test('iris chat --resume --yolo: 붙는 대화의 yolo를 켠다', async () => {
  const h = setup();
  try {
    const s = createSession(h.db, { profile: h.agent.id }, 'user:cli');
    const t = typing(h.db, { resume: s.id, yolo: true });
    await t.exit();
    assert.equal(getSession(h.db, s.id).yolo, 1);
    assert.match(t.out(), /대화 YOLO 켜짐/);
  } finally { h.cleanup(); }
});

// ───────────────────────── 실제 iris 명령 ─────────────────────────

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function cli(home: string, args: string[], env: Record<string, string> = {}) {
  const base: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete base.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env: { ...base, ...env }, input: '' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
const chats = (db: Db): number => Number(db.get<{ n: number }>("SELECT count(*) AS n FROM sessions WHERE kind = 'chat'")!.n);

test('iris chat --yolo: 에이전트 이름표(--as agent · IRIS_ACTOR=agent · 에이전트 CLI 안)로는 거절하고 대화를 만들지 않는다', () => {
  const h = setup();
  try {
    for (const [what, args, env] of [
      ['--as agent', ['--as', 'agent'], {}],
      ['IRIS_ACTOR=agent', [], { IRIS_ACTOR: 'agent' }],
      ['에이전트 CLI 안', [], { IRIS_TEST_AGENT_ENV: '1', CLAUDECODE: '1' }],
    ] as const) {
      const r = cli(h.db.home, ['chat', '--yolo', ...args, '안녕'], env);
      assert.equal(r.code, 1, `${what}\n${r.out}`);
      assert.match(r.out, /사용자가 터미널/, what);
      assert.equal(chats(h.db), 0, what);
    }
    // 에이전트 CLI 안이어도 --yolo 없이 부르는 대화는 지금과 같다.
    const plain = cli(h.db.home, ['chat', '안녕'], { IRIS_TEST_AGENT_ENV: '1', CLAUDECODE: '1' });
    assert.equal(plain.code, 0, plain.out);
    assert.equal(lastChat(h.db).yolo, 0);
  } finally { h.cleanup(); }
});

test('iris chat --yolo "메시지": yolo 대화가 만들어지고, iris session list · show에 드러난다', () => {
  const h = setup();
  try {
    const r = cli(h.db.home, ['chat', '--yolo', '안녕']);
    assert.equal(r.code, 0, r.out);
    const s = lastChat(h.db);
    assert.equal(s.yolo, 1);
    cli(h.db.home, ['chat', '안녕']);
    const plain = lastChat(h.db);
    const list = cli(h.db.home, ['session', 'list']);
    assert.equal(list.code, 0, list.out);
    const row = list.out.split('\n').find((l) => l.includes(s.id))!;
    const other = list.out.split('\n').find((l) => l.includes(plain.id))!;
    assert.match(row, /YOLO/, row);
    assert.doesNotMatch(other, /YOLO/, other);
    const show = cli(h.db.home, ['session', 'show', s.id]);
    assert.match(show.out, /대화 YOLO 켜짐/);
  } finally { h.cleanup(); }
});

test('도움말: iris yolo(큐의 확인함)와 대화의 yolo(iris chat --yolo · /yolo)를 가른다', () => {
  const h = setup();
  try {
    const r = cli(h.db.home, ['help']);
    assert.match(r.out, /iris chat .*--yolo/);
    const lines = r.out.split('\n').filter((l) => /따로 켠다/.test(l));
    assert.ok(lines.length >= 2, `대화 · 큐 두 곳에 한 줄씩:\n${lines.join('\n')}`);
    for (const l of lines) assert.match(l, /iris yolo.*확인함.*iris chat --yolo.*\/yolo/, l);
  } finally { h.cleanup(); }
});
