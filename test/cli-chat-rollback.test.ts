// 되돌리기 3/4(CLI): iris chat의 /rollback · /undo · /retry를 실제 대화형 입력 흐름으로 돌려 본다.
// 임시 홈 · 임시 저장소 · 가짜 모델에서만 돈다. 입력은 프롬프트("› ")가 다시 뜬 것을 본 뒤에 넣는다(시간으로 맞추지 않는다 — W-05).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { world } from './helpers.ts';
import type { Db, Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { allMessages, createSession, getSession } from '../src/core/sessions.ts';
import { listEvents } from '../src/core/events.ts';
import { listCheckpoints, checkpointRunnerNote, previewRestore, restoreCheckpoint } from '../src/core/checkpoints.ts';
import { UNDO_FILES_NOTE } from '../src/core/session-undo.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import { chatCmd, type ChatOptions } from '../src/cli/chat.ts';

function setup() {
  const w = world({ verify: [] }, { 'a.txt': 'orig\n' });
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'auto' }, 't');
  return { ...w, account, prof };
}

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
    /** 한 줄을 넣고 다음 물음(프롬프트 또는 확인 물음)이 뜰 때까지 기다린다. 넣은 뒤 나온 글을 돌려준다. */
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

/** 쓰기 한 번 하는 요청을 끝낸 yolo 대화(스냅숏 #1이 남는다). */
async function chatWithOneWrite(h: ReturnType<typeof setup>) {
  setFakeScript(h.account.id, [{ tools: [{ name: 'write_file', input: { path: 'a.txt', content: 'agent\n' } }] }, { text: '고쳤습니다' }]);
  const s = createSession(h.db, { profile: h.prof.id, project: 'demo', permission_mode: 'auto', yolo: true }, 'user:cli');
  const t = typing(h.db, { resume: s.id });
  const shown = await t.line('a.txt를 고쳐줘');
  return { s, t, shown };
}

test('iris chat: 쓰기가 있던 요청 뒤 스냅숏을 남겼다는 한 줄, /rollback 목록에 시각 · 어느 요청 앞인지 · 바뀐 파일 수', async () => {
  const h = setup();
  try {
    const { s, t, shown } = await chatWithOneWrite(h);
    assert.equal(readFileSync(join(h.repo, 'a.txt'), 'utf8'), 'agent\n');
    assert.match(shown, /스냅숏 #1 남김/, `남김 한 줄: ${shown}`);
    const list = await t.line('/rollback');
    const cp = listCheckpoints(h.db, s.id)[0]!;
    assert.match(list, /#1/);
    assert.match(list, /요청 앞/);
    assert.ok(list.includes('a.txt를 고쳐줘'), `어느 요청 앞인지(요청 글): ${list}`);
    assert.match(list, new RegExp(`바뀐 파일 ${cp.changed}개`));
    assert.match(list, /\d{2}:\d{2}/, '시각');
    assert.match(list, /\/rollback <번호>/, '쓰는 법');
    await t.exit();
  } finally { h.cleanup(); }
});

test('iris chat /rollback <번호>: 바뀔 파일과 손으로 고친 파일을 먼저 보이고, N이면 바꾸지 않고, y면 복원 + 되돌리기 번호 + 사건', async () => {
  const h = setup();
  try {
    const { s, t } = await chatWithOneWrite(h);
    // 요청이 끝난 뒤 사람이 손으로 고친 파일(수정 시각을 앞으로 — 시각 비교가 흔들리지 않게).
    writeFileSync(join(h.repo, 'a.txt'), 'hand\n');
    const later = Date.now() / 1000 + 120;
    utimesSync(join(h.repo, 'a.txt'), later, later);
    writeFileSync(join(h.repo, 'new.txt'), 'n\n');
    utimesSync(join(h.repo, 'new.txt'), later, later);

    let shown = await t.line('/rollback 1');
    assert.match(shown, /a\.txt/);
    assert.match(shown, /new\.txt/);
    assert.match(shown, /손으로 고침/, `손 편집 표시: ${shown}`);
    assert.match(shown, /\[y\/N\]/, '확인을 묻는다');
    shown = await t.line('n');
    assert.match(shown, /되돌리지 않았습니다/);
    assert.equal(readFileSync(join(h.repo, 'a.txt'), 'utf8'), 'hand\n', 'N이면 그대로');
    assert.equal(listEvents(h.db).filter((e) => e.type === 'checkpoint.restored').length, 0);

    await t.line('/rollback 1');
    shown = await t.line('y');
    assert.equal(readFileSync(join(h.repo, 'a.txt'), 'utf8'), 'orig\n', '스냅숏 때로');
    assert.ok(!existsSync(join(h.repo, 'new.txt')), '스냅숏 뒤에 생긴 파일은 지운다');
    const undo = listCheckpoints(h.db, s.id).find((c) => c.reason === 'restore')!;
    assert.match(shown, /#1로 되돌림/);
    assert.ok(shown.includes(`/rollback ${undo.n}`), `되돌리기를 되돌리는 번호: ${shown}`);
    const ev = listEvents(h.db).filter((e) => e.type === 'checkpoint.restored');
    assert.equal(ev.length, 1);
    assert.equal(ev[0]!.actor, 'user:cli');

    // 되돌리기를 되돌린다(복원 직전 스냅숏으로).
    await t.line(`/rollback ${undo.n}`);
    await t.line('y');
    assert.equal(readFileSync(join(h.repo, 'a.txt'), 'utf8'), 'hand\n', '손질이 돌아온다');
    await t.exit();
  } finally { h.cleanup(); }
});

test('iris chat /rollback <번호> <파일>: 그 파일 하나만 되돌린다. 없는 번호 · 바뀔 것 없음은 묻지 않고 알린다', async () => {
  const h = setup();
  try {
    const { t } = await chatWithOneWrite(h);
    writeFileSync(join(h.repo, 'other.txt'), 'x\n');
    let shown = await t.line('/rollback 1 a.txt');
    assert.match(shown, /a\.txt/);
    assert.doesNotMatch(shown, /other\.txt/);
    await t.line('y');
    assert.equal(readFileSync(join(h.repo, 'a.txt'), 'utf8'), 'orig\n');
    assert.ok(existsSync(join(h.repo, 'other.txt')), '고르지 않은 파일은 그대로');
    shown = await t.line('/rollback 1 a.txt');
    assert.match(shown, /바뀔 파일이 없습니다/);
    assert.doesNotMatch(shown, /\[y\/N\]/);
    shown = await t.line('/rollback 99');
    assert.match(shown, /#99/);
    await t.exit();
  } finally { h.cleanup(); }
});

test('iris chat /rollback: 스냅숏이 없으면 켜는 법을, 대화 전(초안)이면 아직 대화가 없다고 알린다', async () => {
  const h = setup();
  try {
    const t = typing(h.db, { profile: 'agent', project: 'demo' });
    let shown = await t.line('/rollback');
    assert.match(shown, /아직 대화가 없습니다/);
    await t.exit();
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:cli');
    const t2 = typing(h.db, { resume: s.id });
    shown = await t2.line('/rollback');
    assert.match(shown, /스냅숏이 없습니다/);
    assert.match(shown, /iris settings --checkpoints on/, '꺼져 있으면 켜는 법');
    await t2.exit();
  } finally { h.cleanup(); }
});

test('iris chat /rollback: CLI 실행기 대화면 실행기의 다른 점을 함께 보인다', async () => {
  const h = setup();
  try {
    const claude = addProfile(h.db, { name: 'max', runner: 'claude', permission_mode: 'auto' }, 't');
    const s = createSession(h.db, { profile: claude.id, project: 'demo' }, 'user:cli');
    const t = typing(h.db, { resume: s.id });
    const shown = await t.line('/rollback');
    assert.ok(shown.includes(checkpointRunnerNote('claude')), shown);
    await t.exit();
  } finally { h.cleanup(); }
});

test('iris chat /undo: 뺄 주고받기와 "파일은 되돌리지 않는다 — /rollback"을 보이고, N이면 그대로, y면 기록에서 뺀다(파일은 그대로)', async () => {
  const h = setup();
  try {
    const { s, t } = await chatWithOneWrite(h);
    const activeCount = () => allMessages(h.db, s.id).filter((m) => Number(m.active) === 1).length;
    const before = activeCount();
    let shown = await t.line('/undo');
    assert.ok(shown.includes(UNDO_FILES_NOTE), `파일 안내: ${shown}`);
    assert.ok(shown.includes('a.txt를 고쳐줘'), '뺄 요청 글');
    assert.match(shown, /\[y\/N\]/);
    shown = await t.line('');
    assert.match(shown, /빼지 않았습니다/, '빈 답은 N');
    assert.equal(activeCount(), before);
    await t.line('/undo');
    shown = await t.line('y');
    assert.match(shown, /뺐습니다/);
    assert.ok(activeCount() < before);
    assert.equal(readFileSync(join(h.repo, 'a.txt'), 'utf8'), 'agent\n', '파일은 그대로');
    assert.equal(listEvents(h.db).filter((e) => e.type === 'session.undone').length, 1);
    shown = await t.line('/undo');
    assert.match(shown, /뺄 주고받기가 없습니다/);
    await t.exit();
  } finally { h.cleanup(); }
});

test('iris chat /retry: 마지막 사용자 메시지를 묻지 않고 다시 보내 새 요청이 돌고, 앞 주고받기는 기록에 남는다', async () => {
  const h = setup();
  try {
    const { s, t } = await chatWithOneWrite(h);
    setFakeScript(h.account.id, [{ text: '다시 했습니다' }]);
    const shown = await t.line('/retry');
    assert.match(shown, /다시 보냅니다/);
    assert.match(shown, /다시 했습니다/, '새 요청의 답이 흐른다');
    const turns = h.db.all<Row>('SELECT input, status FROM turns WHERE session_id = ? ORDER BY created_at, rowid', s.id);
    assert.equal(turns.length, 2);
    assert.equal(turns[1]!.input, 'a.txt를 고쳐줘');
    assert.equal(turns[1]!.status, 'done');
    const reqs = allMessages(h.db, s.id).filter((m) => m.role === 'user' && Number(m.active) === 1 && (m.content as Row[]).some((b) => b.type === 'text' && String(b.text).includes('a.txt를 고쳐줘')));
    assert.equal(reqs.length, 2, '앞 주고받기를 지우지 않는다');
    assert.equal(listEvents(h.db).filter((e) => e.type === 'session.retried').length, 1);
    await t.exit();
  } finally { h.cleanup(); }
});

test('iris chat: 요청이 도는 중이면 /undo · /retry · /rollback <번호>를 거절하고 아무것도 바꾸지 않는다', async () => {
  const h = setup();
  try {
    const { s, t } = await chatWithOneWrite(h);
    // 다른 곳(서버 · 다른 창)이 이 대화의 요청을 돌리는 중.
    h.db.run("INSERT INTO turns (id, session_id, input, status, created_by, created_at, started_at) VALUES ('t_busy', ?, 'x', 'running', 'user:cli', ?, ?)", s.id, Date.now(), Date.now());
    const before = allMessages(h.db, s.id).filter((m) => Number(m.active) === 1).length;
    for (const cmd of ['/undo', '/retry', '/rollback 1']) {
      const shown = await t.line(cmd);
      assert.match(shown, /도는 중/, `${cmd}: ${shown}`);
      assert.doesNotMatch(shown, /\[y\/N\]/, `${cmd}: 묻지 않는다`);
    }
    assert.equal(allMessages(h.db, s.id).filter((m) => Number(m.active) === 1).length, before);
    assert.equal(h.db.get<{ n: number }>('SELECT count(*) AS n FROM turns WHERE session_id = ?', s.id)!.n, 2, '새 요청이 없다');
    assert.equal(readFileSync(join(h.repo, 'a.txt'), 'utf8'), 'agent\n');
    assert.equal(getSession(h.db, s.id).id, s.id);
    await t.exit();
  } finally { h.cleanup(); }
});

test('iris chat /rollback <번호>: 바뀔 파일이 많아도 확인 전에 모든 복원 대상과 손 편집 표시를 보인다(자르지 않는다)', async () => {
  const h = setup();
  try {
    const { t } = await chatWithOneWrite(h);
    const later = Date.now() / 1000 + 120;
    for (let i = 0; i < 60; i++) {
      const f = join(h.repo, `many-${String(i).padStart(2, '0')}.txt`);
      writeFileSync(f, `${i}\n`);
      if (i === 59) utimesSync(f, later, later);
    }
    const shown = await t.line('/rollback 1');
    for (let i = 0; i < 60; i++) assert.ok(shown.includes(`many-${String(i).padStart(2, '0')}.txt`), `${i}번째 파일이 보여야 한다`);
    assert.match(shown, /many-59\.txt {2}← 손으로 고침/, '목록 끝의 손 편집 표시도 보인다');
    assert.doesNotMatch(shown, /그 밖에/);
    assert.match(shown, /바뀌는 파일 61개/);
    await t.line('n');
    await t.exit();
  } finally { h.cleanup(); }
});

test('iris chat /rollback <번호>: 미리 보기 뒤 확인 전에 작업 폴더가 바뀌면 복원하지 않고 새 미리 보기로 다시 묻는다', async () => {
  const h = setup();
  try {
    const { s, t } = await chatWithOneWrite(h);
    let shown = await t.line('/rollback 1');
    assert.match(shown, /a\.txt/);
    assert.doesNotMatch(shown, /late\.txt/);
    // 확인을 기다리는 사이 사람이 파일을 고치고 새 파일을 만든다(보이지 않은 변경).
    writeFileSync(join(h.repo, 'a.txt'), 'changed while asking\n');
    writeFileSync(join(h.repo, 'late.txt'), 'late\n');
    shown = await t.line('y');
    assert.match(shown, /바뀌었습니다/, `멈췄다는 알림: ${shown}`);
    assert.match(shown, /late\.txt/, '새 미리 보기에 새 변경이 보인다');
    assert.match(shown, /\[y\/N\]/, '다시 묻는다');
    assert.equal(readFileSync(join(h.repo, 'a.txt'), 'utf8'), 'changed while asking\n', '아직 되돌리지 않았다');
    assert.ok(existsSync(join(h.repo, 'late.txt')));
    assert.equal(listEvents(h.db).filter((e) => e.type === 'checkpoint.restored').length, 0);
    assert.equal(listCheckpoints(h.db, s.id).filter((c) => c.reason === 'restore').length, 0, '복원 직전 스냅숏도 남기지 않았다');
    shown = await t.line('y');
    assert.match(shown, /#1로 되돌림/);
    assert.equal(readFileSync(join(h.repo, 'a.txt'), 'utf8'), 'orig\n');
    assert.ok(!existsSync(join(h.repo, 'late.txt')));
    await t.exit();
  } finally { h.cleanup(); }
});

test('코어 restoreCheckpoint: 미리 보기의 check가 지금과 다르면 409 stale로 아무것도 바꾸지 않는다(파일 하나 복원도)', async () => {
  const h = setup();
  try {
    const { s, t } = await chatWithOneWrite(h);
    await t.exit();
    const pv = previewRestore(h.db, s.id, 1);
    const one = previewRestore(h.db, s.id, 1, { file: 'a.txt' });
    writeFileSync(join(h.repo, 'a.txt'), 'edited after preview\n');
    for (const [p, file] of [[pv, null], [one, 'a.txt']] as const) {
      assert.throws(() => restoreCheckpoint(h.db, s.id, 1, { file, actor: 'user:test', check: p.check }), (e: Error & { code?: string; status?: number }) => e.code === 'stale' && e.status === 409);
    }
    assert.equal(readFileSync(join(h.repo, 'a.txt'), 'utf8'), 'edited after preview\n');
    assert.equal(listCheckpoints(h.db, s.id).filter((c) => c.reason === 'restore').length, 0);
    // 다른 파일만 바뀌면 파일 하나 복원의 check는 그대로다.
    const again = previewRestore(h.db, s.id, 1, { file: 'a.txt' });
    writeFileSync(join(h.repo, 'unrelated.txt'), 'x\n');
    restoreCheckpoint(h.db, s.id, 1, { file: 'a.txt', actor: 'user:test', check: again.check });
    assert.equal(readFileSync(join(h.repo, 'a.txt'), 'utf8'), 'orig\n');
  } finally { h.cleanup(); }
});
