// 대화 설정 ④: iris chat은 --resume이 없으면 첫 메시지 때 대화를 만든다. 그 전의 /project · /profile · /mode는 들고 있는 값을 바꾼다.
// 터미널 없이 시험할 수 있게 떼어 둔 초안 함수(src/cli/chat.ts)와, 실제 iris 명령(터미널 아닌 입력)으로 시험한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { tmp, world, makeRepo } from './helpers.ts';
import type { Db, Row } from '../src/core/db.ts';
import { openDb } from '../src/core/db.ts';
import { addAccount, addProfile, addProject } from '../src/core/config.ts';
import { addMessage, allMessages } from '../src/core/sessions.ts';
import { parseCommand } from '../src/core/chat-commands.ts';
import { chatCmd, createFromDraft, draftCommand, draftSettings, lastAnswerLine, pipedCommand, startDraft, type ChatOptions } from '../src/cli/chat.ts';

const count = (db: Db): number => Number(db.get<{ n: number }>("SELECT count(*) AS n FROM sessions WHERE kind = 'chat'")!.n);

function setup() {
  const w = world({ verify: [] });
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const agent = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'ask' }, 't');
  const wide = addProfile(w.db, { name: 'wide', runner: 'native', account: account.id, model: 'fake-2', permission_mode: 'auto' }, 't');
  const other = addProject(w.db, { name: 'other', path: makeRepo(), merge_policy: 'auto' }, 't');
  return { ...w, agent, wide, other };
}

test('iris chat 초안: 메시지 없이 끝내면(명령만 치고 끝내도) 대화가 남지 않는다', () => {
  const h = setup();
  try {
    const before = count(h.db);
    let d = startDraft(h.db, {});
    for (const line of ['/project other', '/profile wide', '/mode plan', '/project', '/profile', '/mode', '/help']) {
      const r = draftCommand(h.db, d, parseCommand(line));
      assert.ok(!r.error, `${line}: ${r.text}`);
      d = r.draft;
    }
    assert.equal(count(h.db), before);
  } finally {
    h.cleanup();
  }
});

test('iris chat 초안: /project 뒤 첫 메시지 → 그 프로젝트로 만들어진다. /profile · /mode도 들고 있다가 그대로', () => {
  const h = setup();
  try {
    let d = startDraft(h.db, {});
    // 아무것도 안 고르면 기본값(defaultChatProfile · 그 프로필의 승인 방식 · 기본 작업 공간).
    let v = draftSettings(h.db, d);
    assert.equal(v.profile.id, h.agent.id);
    assert.equal(v.project, null);
    assert.equal(v.cwd, `${h.db.home}/workspace`);
    assert.equal(v.mode, 'ask');
    let r = draftCommand(h.db, d, parseCommand('/project other'));
    assert.match(r.text, /프로젝트 → other/);
    d = r.draft;
    // 번호로도 고른다(목록 순서: demo 1, other 2).
    r = draftCommand(h.db, d, parseCommand('/project 2'));
    d = r.draft;
    assert.equal(draftSettings(h.db, d).project!.id, h.other.id);
    // 승인 방식을 고르지 않았으면 고른 프로필의 것.
    r = draftCommand(h.db, d, parseCommand('/profile wide'));
    d = r.draft;
    assert.match(r.text, /프로필 → wide · 승인 방식 자동/);
    r = draftCommand(h.db, d, parseCommand('/mode edit'));
    d = r.draft;
    assert.match(r.text, /승인 방식 → /);
    // 못 쓰는 값은 바꾸지 않고 알린다.
    for (const bad of ['/project nope', '/profile worker', '/mode nope', '/continue project demo']) {
      const e = draftCommand(h.db, d, parseCommand(bad));
      assert.equal(e.error, true, bad);
      assert.deepEqual(e.draft, d);
    }
    const before = count(h.db);
    const s = createFromDraft(h.db, d);
    assert.equal(count(h.db), before + 1);
    assert.equal(s.project_id, h.other.id);
    assert.equal(s.cwd, h.other.path);
    assert.equal(s.profile_id, h.wide.id);
    assert.equal(s.permission_mode, 'edit');
    assert.equal(s.created_by, 'user:cli');
    // 초안에서 바꾼 것은 대화 기록의 설정 줄이 아니다(그때는 대화가 없었다).
    assert.equal(allMessages(h.db, s.id).length, 0);
    // --project · --profile · --mode는 지금처럼 초기 값.
    v = draftSettings(h.db, startDraft(h.db, { project: 'demo', profile: 'wide', mode: 'plan' }));
    assert.equal(v.project!.id, h.project.id);
    assert.equal(v.profile.id, h.wide.id);
    assert.equal(v.mode, 'plan');
    assert.throws(() => startDraft(h.db, { mode: 'nope' }), /승인 방식은/);
  } finally {
    h.cleanup();
  }
});

test('iris chat 초안: 대화에 쓸 프로필이 없으면 지금의 안내 글로 멈춘다', () => {
  const w = world();
  try {
    assert.throws(() => startDraft(w.db, {}), /대화에 쓸 프로필이 없습니다\. 먼저 만드세요\.\n {2}로컬 모델:/);
    assert.equal(count(w.db), 0);
  } finally {
    w.cleanup();
  }
});

// ───────────── 실제 대화형 입력 경로(chatCmd의 입력 줄 → 명령 · 메시지) ─────────────
// 터미널 대신 이어 붙인 입출력으로 chatCmd를 그대로 돌린다. 줄은 하나씩, 프롬프트(›)가 다시 뜬 것을 본 뒤에 넣는다(시간으로 맞추지 않는다).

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
    done,
    out: () => out,
    /** 프롬프트가 뜬 뒤 한 줄을 넣고, 그 줄을 처리해 다음 프롬프트가 뜰 때까지 기다린다. */
    line: async (text: string) => {
      const n = prompts();
      await until(() => prompts() >= Math.max(1, n));
      const seen = prompts();
      input.write(`${text}\n`);
      await until(() => prompts() > seen);
    },
    /** 프롬프트에서 /exit. */
    exit: async () => {
      await until(() => prompts() >= 1);
      input.write('/exit\n');
      await done;
    },
    /** 입력을 닫는다(Ctrl+D). */
    eof: async () => {
      await until(() => prompts() >= 1);
      input.end();
      await done;
    },
  };
}

test('iris chat 대화형: 명령만 치고 /exit 하거나 입력을 닫으면 대화가 남지 않는다', async () => {
  const h = setup();
  try {
    const before = count(h.db);
    let t = typing(h.db);
    for (const l of ['/project other', '/profile wide', '/mode plan', '/project', '/help']) await t.line(l);
    await t.exit();
    assert.match(t.out(), /새 대화 — 첫 메시지를 보내면 만듭니다/);
    assert.match(t.out(), /메시지를 보내지 않아 대화를 만들지 않았습니다/);
    assert.equal(count(h.db), before);
    t = typing(h.db);
    await t.line('/project other');
    await t.eof();
    assert.match(t.out(), /메시지를 보내지 않아 대화를 만들지 않았습니다/);
    assert.equal(count(h.db), before);
  } finally {
    h.cleanup();
  }
});

test('iris chat 대화형: /project 뒤 첫 메시지 → 그 프로젝트로 대화가 만들어지고 답이 온다. --mode는 초기 값으로 들고 간다', async () => {
  const h = setup();
  try {
    const before = count(h.db);
    const t = typing(h.db, { mode: 'plan' });
    await t.line('/project other');
    assert.match(t.out(), /프로젝트 → other/);
    assert.equal(count(h.db), before);
    await t.line('/profile wide');
    await t.line('안녕');
    assert.equal(count(h.db), before + 1);
    const s = h.db.get<Row>("SELECT * FROM sessions WHERE kind = 'chat' ORDER BY rowid DESC LIMIT 1")!;
    assert.equal(s.project_id, h.other.id);
    assert.equal(s.cwd, h.other.path);
    assert.equal(s.profile_id, h.wide.id);
    assert.equal(s.permission_mode, 'plan');
    assert.match(t.out(), /\(fake\) 알겠습니다\./);
    // 만든 뒤의 /project는 그 대화의 설정을 바꾸는 쪽(첫 메시지 뒤라 막힌다)으로 간다 — 새 대화를 또 만들지 않는다.
    await t.line('/project demo');
    await t.exit();
    assert.equal(count(h.db), before + 1);
    assert.equal(h.db.get<Row>('SELECT project_id FROM sessions WHERE id = ?', s.id)!.project_id, h.other.id);
    assert.match(t.out(), new RegExp(`세션 ${s.id} — 이어 가려면`));
    assert.equal(allMessages(h.db, s.id).filter((m) => m.role === 'user').length, 1);
  } finally {
    h.cleanup();
  }
});

// ───────────── 실제 iris 명령 ─────────────

function cli(home: string, args: string[], input: string): Promise<{ code: number; out: string }> {
  const bin = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', bin, ...args, '--home', home], { env: { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  child.stdin.end(input);
  return new Promise((res) => child.on('close', (code) => res({ code: code ?? -1, out })));
}

test('iris chat(터미널 아닌 입력): 메시지가 비었거나 프로필이 없으면 대화를 만들지 않는다', async () => {
  const home = tmp('home');
  const db = openDb(home);
  const { account } = addAccount(db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  db.close();
  // 프로필이 없다: 지금의 안내 글, 대화 없음.
  let r = await cli(home, ['chat'], '안녕');
  assert.notEqual(r.code, 0);
  assert.match(r.out, /대화에 쓸 프로필이 없습니다/);
  let d = openDb(home);
  assert.equal(count(d), 0);
  addProfile(d, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1' }, 't');
  d.close();
  // 빈 메시지: 대화 없음.
  r = await cli(home, ['chat'], '   \n');
  assert.notEqual(r.code, 0);
  assert.match(r.out, /메시지가 비어 있습니다/);
  d = openDb(home);
  assert.equal(count(d), 0);
  d.close();
  // 없는 파일을 붙이면 대화를 만들기 전에 멈춘다.
  writeFileSync(join(home, 'note.txt'), '');
  r = await cli(home, ['chat', '--file', join(home, 'missing.txt'), '봐 줘'], '');
  assert.notEqual(r.code, 0);
  assert.match(r.out, /파일이 없습니다/);
  d = openDb(home);
  assert.equal(count(d), 0);
  d.close();
});

// ───────────── 작은 결함 셋(t_gpwwd6p1) ─────────────

test('pipedCommand: 파이프 글의 첫 줄(앞 빈 줄 · 공백을 건너뜀)만 보고 명령이면 그 낱말, 아니면 null', () => {
  assert.equal(pipedCommand('/model\n/model x'), 'model');
  assert.equal(pipedCommand('/model x\n안녕\n'), 'model');
  assert.equal(pipedCommand('\n  /help\n'), 'help');
  assert.equal(pipedCommand('/exit\n'), 'exit');
  assert.equal(pipedCommand('/file a.png\n'), 'file');
  assert.equal(pipedCommand('/nosuch\n'), 'nosuch');
  assert.equal(pipedCommand('/mode zzz\n'), 'mode', '쓰는 법 오류도 명령이다');
  assert.equal(pipedCommand('/continue\n'), 'continue');
  assert.equal(pipedCommand('고쳐 줘\n/model x\n'), null);
  assert.equal(pipedCommand('/Users/me/a.txt 봐 줘\n'), null);
  assert.equal(pipedCommand('//model 이라는 글\n'), null);
  assert.equal(pipedCommand(''), null);
});

test('iris chat(파이프 입력): 첫 줄이 /명령이면 보내지 않고 멈춘다(대화 없음). 아니면 입력 전체를 메시지 하나로 보낸다', async () => {
  const home = tmp('home');
  let d = openDb(home);
  const { account } = addAccount(d, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  addProfile(d, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1' }, 't');
  d.close();
  for (const [input, word] of [['/model x\n안녕\n', 'model'], ['\n  /help\n', 'help'], ['/exit\n', 'exit'], ['/nosuch\n', 'nosuch']] as const) {
    const r = await cli(home, ['chat'], input);
    assert.notEqual(r.code, 0, input);
    assert.match(r.out, new RegExp(`"/${word}`), input);
    assert.match(r.out, /보내지 않았습니다/, input);
    d = openDb(home);
    assert.equal(count(d), 0, input);
    d.close();
  }
  let r = await cli(home, ['chat'], '고쳐 줘\n/model x\n');
  assert.equal(r.code, 0, r.out);
  d = openDb(home);
  assert.equal(count(d), 1);
  const s = d.get<Row>("SELECT id FROM sessions WHERE kind = 'chat'")!;
  const users = allMessages(d, s.id).filter((m) => m.role === 'user');
  assert.equal(users.length, 1);
  const body = JSON.stringify(users[0]!.content);
  assert.match(body, /고쳐 줘/);
  assert.match(body, /\/model x/);
  d.close();
  r = await cli(home, ['chat'], '/Users/me/a.txt 봐 줘\n');
  assert.equal(r.code, 0, r.out);
  d = openDb(home);
  assert.equal(count(d), 2);
  d.close();
});

test('lastAnswerLine: 글 블록만 한 줄로, 120자를 넘을 때만 자르고, 글이 없으면 짧은 안내', () => {
  assert.equal(lastAnswerLine([{ type: 'text', text: '네' }]), '(이어 가는 세션 — 마지막 답: 네)');
  assert.equal(lastAnswerLine([{ type: 'text', text: '첫 줄\n둘째 줄' }]), '(이어 가는 세션 — 마지막 답: 첫 줄 둘째 줄)');
  assert.equal(lastAnswerLine([{ type: 'tool_use', id: 't1', name: 'read_file', input: {} }]), '(이어 가는 세션 — 마지막 답에 글이 없습니다)');
  const long = lastAnswerLine([{ type: 'text', text: '가'.repeat(130) }]);
  assert.equal(long, `(이어 가는 세션 — 마지막 답: ${'가'.repeat(120)}…)`);
  assert.equal(lastAnswerLine([{ type: 'text', text: '가'.repeat(120) }]), `(이어 가는 세션 — 마지막 답: ${'가'.repeat(120)})`);
});

test('iris chat --resume: 첫 줄 "마지막 답"이 답의 글로 찍힌다(JSON 아님)', async () => {
  const h = setup();
  try {
    const sid = createFromDraft(h.db, startDraft(h.db, {})).id as string;
    addMessage(h.db, sid, 'assistant', [{ type: 'text', text: '네' }]);
    let t = typing(h.db, { resume: sid });
    await t.exit();
    assert.match(t.out(), /마지막 답: 네\)/);
    assert.doesNotMatch(t.out(), /"type"|\[\{/);
    addMessage(h.db, sid, 'assistant', [{ type: 'tool_use', id: 't1', name: 'read_file', input: {} }]);
    t = typing(h.db, { resume: sid });
    await t.exit();
    assert.match(t.out(), /마지막 답에 글이 없습니다/);
    assert.doesNotMatch(t.out(), /"type"|\[\{/);
  } finally {
    h.cleanup();
  }
});
