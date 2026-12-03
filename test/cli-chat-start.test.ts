// 대화 설정 ④: iris chat은 --resume이 없으면 첫 메시지 때 대화를 만든다. 그 전의 /project · /profile · /mode는 들고 있는 값을 바꾼다.
// 터미널 없이 시험할 수 있게 떼어 둔 초안 함수(src/cli/chat.ts)와, 실제 iris 명령(터미널 아닌 입력)으로 시험한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, world, makeRepo } from './helpers.ts';
import type { Db } from '../src/core/db.ts';
import { openDb } from '../src/core/db.ts';
import { addAccount, addProfile, addProject } from '../src/core/config.ts';
import { allMessages } from '../src/core/sessions.ts';
import { parseCommand } from '../src/core/chat-commands.ts';
import { createFromDraft, draftCommand, draftSettings, startDraft } from '../src/cli/chat.ts';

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
