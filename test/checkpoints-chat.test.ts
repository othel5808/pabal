// 되돌리기 1/4: 하네스 본체 대화 · CLI 실행기 대화에 스냅숏을 거는 자리.
// 가짜 모델(setFakeScript)과 대역 CLI로 돌린다. 기다림은 상태가 될 때까지(W-05).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, world } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { allMessages, createSession, enqueueTurn } from '../src/core/sessions.ts';
import { updateSettings } from '../src/core/settings.ts';
import { listEvents } from '../src/core/events.ts';
import { listCheckpoints, previewRestore } from '../src/core/checkpoints.ts';
import { SessionRunner } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';

function nativeWorld() {
  const w = world({ verify: [] }, { 'a.txt': 'orig\n' });
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'auto' }, 't');
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  const settle = async () => {
    const end = Date.now() + 15_000;
    runner.tick();
    while (!(runner.active.size === 0 && w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n === 0)) {
      if (Date.now() > end) throw new Error('요청이 끝나지 않음');
      await new Promise((r) => setTimeout(r, 10));
      runner.tick();
    }
  };
  return { ...w, account, prof, runner, settle, stop: () => { for (const ac of runner.active.values()) ac.abort(); w.cleanup(); } };
}

const toolResults = (db: Row['db'], sid: string): Row[] =>
  allMessages(db, sid).filter((m) => m.role === 'user').flatMap((m) => (m.content as Row[]).filter((b) => b.type === 'tool_result'));

/** 그림자 저장소 자리(<홈>/checkpoints)를 파일로 막아 스냅숏이 실패하게 한다. */
const blockShadow = (home: string) => {
  rmSync(join(home, 'checkpoints'), { recursive: true, force: true });
  writeFileSync(join(home, 'checkpoints'), 'blocked');
};

test('하네스 대화(yolo): 쓰기 도구를 처음 쓰기 직전에 요청마다 한 번만 남기고, 스냅숏은 바뀌기 전 상태다', async () => {
  const h = nativeWorld();
  try {
    setFakeScript(h.account.id, [
      { tools: [{ name: 'read_file', input: { path: 'a.txt' } }] },
      { tools: [{ name: 'write_file', input: { path: 'a.txt', content: 'agent1\n' } }, { name: 'bash', input: { command: 'echo b > b.txt' } }] },
      { tools: [{ name: 'edit_file', input: { path: 'a.txt', old_string: 'agent1', new_string: 'agent2' } }] },
      { text: '끝' },
    ]);
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo', permission_mode: 'auto', yolo: true }, 'user:cli');
    const turn = enqueueTurn(h.db, s.id, '파일을 고쳐줘 SECRET_TOKEN=abc123', 'user:cli');
    await h.settle();
    const cps = listCheckpoints(h.db, s.id);
    assert.equal(cps.length, 1, '한 요청에 한 번');
    assert.equal(cps[0]!.turn_id, turn.id);
    assert.equal(cps[0]!.label, '요청 앞', '꼬리표에 요청 본문을 싣지 않는다');
    assert.ok(!readFileSync(join(h.db.home, 'checkpoints', s.id, 'meta.json'), 'utf8').includes('abc123'), '스냅숏 목록에 요청 본문(비밀값)이 없다');
    const msgs = listEvents(h.db).filter((e) => e.type.startsWith('checkpoint.'));
    assert.ok(msgs.every((e) => !e.message.includes('abc123') && !JSON.stringify(e.data).includes('abc123')), '사건 기록에 요청 본문(비밀값)이 없다');
    assert.ok(msgs[0]!.message.includes(turn.id), '어느 요청인지는 요청 id로');
    assert.equal(readFileSync(join(h.repo, 'b.txt'), 'utf8'), 'b\n', '쓰기 도구는 실행됐다');
    const pv = previewRestore(h.db, s.id, 1);
    assert.deepEqual(Object.fromEntries(pv.files.map((f) => [f.path, f.action])), { 'a.txt': 'modify', 'b.txt': 'delete' }, '스냅숏은 첫 쓰기 전 상태');
    const ev = listEvents(h.db).filter((e) => e.type === 'checkpoint.created');
    assert.equal(ev.length, 1);
    assert.equal(ev[0]!.data.session_id, s.id);

    // 다음 요청은 새로 한 번 남긴다
    setFakeScript(h.account.id, [{ tools: [{ name: 'write_file', input: { path: 'c.txt', content: 'c' } }] }, { text: '끝' }]);
    enqueueTurn(h.db, s.id, '하나 더', 'user:cli');
    await h.settle();
    assert.equal(listCheckpoints(h.db, s.id).length, 2);
  } finally {
    h.stop();
  }
});

test('하네스 대화: 설정 꺼짐 · yolo 아님이면 남기지 않고 막지도 않는다(그림자 자리가 막혀 있어도)', async () => {
  const h = nativeWorld();
  try {
    blockShadow(h.db.home);
    setFakeScript(h.account.id, [{ tools: [{ name: 'write_file', input: { path: 'a.txt', content: 'x\n' } }] }, { text: '끝' }]);
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo', permission_mode: 'auto' }, 'user:cli');
    enqueueTurn(h.db, s.id, '고쳐줘', 'user:cli');
    await h.settle();
    assert.equal(readFileSync(join(h.repo, 'a.txt'), 'utf8'), 'x\n');
    assert.equal(listEvents(h.db).filter((e) => e.type.startsWith('checkpoint.')).length, 0);
    assert.ok(toolResults(h.db, s.id).every((r) => !r.is_error));
  } finally {
    h.stop();
  }
});

test('하네스 대화: 남겨야 하는데 못 남기면 그 쓰기를 실행하지 않고 오류 결과 · 사건을 남기고, 다음 쓰기에서 다시 시도한다', async () => {
  const h = nativeWorld();
  try {
    updateSettings(h.db, { checkpoints: true }, 'user:test');
    blockShadow(h.db.home);
    setFakeScript(h.account.id, [
      { tools: [{ name: 'write_file', input: { path: 'a.txt', content: 'bad1\n' } }] },
      { tools: [{ name: 'read_file', input: { path: 'a.txt' } }] },
      { tools: [{ name: 'bash', input: { command: 'echo bad2 > a.txt' } }] },
      { text: '못 했습니다' },
    ]);
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo', permission_mode: 'auto' }, 'user:cli');
    const turn = enqueueTurn(h.db, s.id, '고쳐줘', 'user:cli');
    await h.settle();
    assert.equal(readFileSync(join(h.repo, 'a.txt'), 'utf8'), 'orig\n', '작업 폴더 파일은 그대로');
    const rs = toolResults(h.db, s.id);
    assert.deepEqual(rs.map((r) => Boolean(r.is_error)), [true, false, true], '읽기는 계속된다');
    assert.match(String(rs[0]!.content), /스냅숏을 남기지 못해 이 쓰기를 막았/);
    assert.ok(!String(rs[0]!.content).includes(h.db.home), '내부 경로를 싣지 않는다');
    const failed = listEvents(h.db).filter((e) => e.type === 'checkpoint.failed');
    assert.equal(failed.length, 2, '다음 쓰기에서 다시 시도했다');
    assert.equal(failed[0]!.data.session_id, s.id);
    assert.equal(h.db.get('SELECT status FROM turns WHERE id = ?', turn.id)!.status, 'done', '요청 전체를 끝내지는 않는다');

    // 자리가 풀리면 다음 요청의 쓰기는 스냅숏 뒤에 실행된다
    rmSync(join(h.db.home, 'checkpoints'));
    setFakeScript(h.account.id, [{ tools: [{ name: 'write_file', input: { path: 'a.txt', content: 'ok\n' } }] }, { text: '끝' }]);
    enqueueTurn(h.db, s.id, '다시', 'user:cli');
    await h.settle();
    assert.equal(readFileSync(join(h.repo, 'a.txt'), 'utf8'), 'ok\n');
    assert.equal(listCheckpoints(h.db, s.id).length, 1);
  } finally {
    h.stop();
  }
});

test('하네스 대화: 읽기로 분류되는 셸 명령도 파일을 쓸 수 있으므로 스냅숏 검사를 거친다(못 남기면 막고 · 남기면 그 앞에 남긴다)', async () => {
  const h = nativeWorld();
  try {
    writeFileSync(join(h.repo, 'in.txt'), 'b\na\n');
    updateSettings(h.db, { checkpoints: true }, 'user:test');
    blockShadow(h.db.home);
    // sort -o · uniq 입력 출력: 승인 분류(classifyCommand)는 읽기로 보지만 파일을 쓴다
    setFakeScript(h.account.id, [
      { tools: [{ name: 'bash', input: { command: 'sort -o a.txt in.txt' } }] },
      { tools: [{ name: 'bash', input: { command: 'uniq in.txt a.txt' } }] },
      { text: '못 했습니다' },
    ]);
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo', permission_mode: 'auto' }, 'user:cli');
    enqueueTurn(h.db, s.id, '정렬해줘', 'user:cli');
    await h.settle();
    assert.equal(readFileSync(join(h.repo, 'a.txt'), 'utf8'), 'orig\n', '셸 명령이 실행되지 않아 파일은 그대로');
    assert.deepEqual(toolResults(h.db, s.id).map((r) => Boolean(r.is_error)), [true, true]);
    assert.equal(listEvents(h.db).filter((e) => e.type === 'checkpoint.failed').length, 2);

    rmSync(join(h.db.home, 'checkpoints'));
    setFakeScript(h.account.id, [{ tools: [{ name: 'bash', input: { command: 'sort -o a.txt in.txt' } }] }, { text: '끝' }]);
    enqueueTurn(h.db, s.id, '다시', 'user:cli');
    await h.settle();
    assert.equal(readFileSync(join(h.repo, 'a.txt'), 'utf8'), 'a\nb\n');
    assert.equal(listCheckpoints(h.db, s.id).length, 1, '쓰기 전에 남겼다');
    assert.deepEqual(previewRestore(h.db, s.id, 1).files.map((f) => [f.path, f.action]), [['a.txt', 'modify']]);
  } finally {
    h.stop();
  }
});

// ───────────────────────── CLI 실행기 ─────────────────────────

const STUB = `#!/bin/sh
d=$(dirname "$0"); me=$(basename "$0")
n=$(cat "$d/$me.n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$d/$me.n"
IFS= read -r first
echo changed > a.txt
echo '{"type":"result","subtype":"success","is_error":false,"result":"done","session_id":"cs-1","usage":{"input_tokens":1,"output_tokens":1}}'
cat > /dev/null
`;

test('CLI 실행기 대화(yolo): 실행기를 부르기 직전에 한 번 남기고, 못 남기면 실행기를 부르지 않고 요청을 오류로 끝낸다', async () => {
  const h = nativeWorld();
  const bin = tmp('bin');
  const path = process.env.PATH;
  writeFileSync(join(bin, 'claude'), STUB);
  chmodSync(join(bin, 'claude'), 0o755);
  process.env.PATH = `${bin}:${path}`;
  try {
    const prof = addProfile(h.db, { name: 'max', runner: 'claude', permission_mode: 'auto' }, 't');
    const s = createSession(h.db, { profile: prof.id, project: 'demo', permission_mode: 'auto', yolo: true }, 'user:cli');

    blockShadow(h.db.home);
    const t1 = enqueueTurn(h.db, s.id, '고쳐줘', 'user:cli');
    await h.settle();
    assert.ok(!existsSync(join(bin, 'claude.n')), '실행기를 부르지 않았다');
    assert.equal(readFileSync(join(h.repo, 'a.txt'), 'utf8'), 'orig\n');
    const row = h.db.get('SELECT status, error FROM turns WHERE id = ?', t1.id)!;
    assert.equal(row.status, 'failed');
    assert.match(String(row.error), /스냅숏/);
    assert.ok(!String(row.error).includes(h.db.home));
    assert.equal(listEvents(h.db).filter((e) => e.type === 'checkpoint.failed').length, 1);

    rmSync(join(h.db.home, 'checkpoints'));
    const t2 = enqueueTurn(h.db, s.id, '다시', 'user:cli');
    await h.settle();
    assert.equal(readFileSync(join(bin, 'claude.n'), 'utf8').trim(), '1');
    assert.equal(readFileSync(join(h.repo, 'a.txt'), 'utf8'), 'changed\n');
    const cps = listCheckpoints(h.db, s.id);
    assert.equal(cps.length, 1);
    assert.equal(cps[0]!.turn_id, t2.id);
    assert.deepEqual(previewRestore(h.db, s.id, 1).files.map((f) => [f.path, f.action]), [['a.txt', 'modify']], '실행기가 바꾸기 전 상태');
  } finally {
    process.env.PATH = path;
    h.stop();
    rmSync(bin, { recursive: true, force: true });
  }
});

test('CLI 실행기 대화: 설정 꺼짐 · yolo 아님이면 남기지 않고 막지 않는다', async () => {
  const h = nativeWorld();
  const bin = tmp('bin');
  const path = process.env.PATH;
  writeFileSync(join(bin, 'claude'), STUB);
  chmodSync(join(bin, 'claude'), 0o755);
  process.env.PATH = `${bin}:${path}`;
  try {
    const prof = addProfile(h.db, { name: 'max', runner: 'claude', permission_mode: 'auto' }, 't');
    const s = createSession(h.db, { profile: prof.id, project: 'demo', permission_mode: 'auto' }, 'user:cli');
    blockShadow(h.db.home);
    enqueueTurn(h.db, s.id, '고쳐줘', 'user:cli');
    await h.settle();
    assert.equal(readFileSync(join(bin, 'claude.n'), 'utf8').trim(), '1');
    assert.equal(listEvents(h.db).filter((e) => e.type.startsWith('checkpoint.')).length, 0);
  } finally {
    process.env.PATH = path;
    h.stop();
    rmSync(bin, { recursive: true, force: true });
  }
});

test('CLI 실행기 대화: 읽기만 하는 권한(Codex 읽기 전용 샌드박스)이면 yolo여도 남기지 않고 막지 않는다', async () => {
  const h = nativeWorld();
  const bin = tmp('bin');
  const path = process.env.PATH;
  writeFileSync(join(bin, 'codex'), STUB);
  chmodSync(join(bin, 'codex'), 0o755);
  process.env.PATH = `${bin}:${path}`;
  try {
    const prof = addProfile(h.db, { name: 'cx', runner: 'codex', permission_mode: 'ask' }, 't');
    const s = createSession(h.db, { profile: prof.id, project: 'demo', permission_mode: 'ask', yolo: true }, 'user:cli');
    blockShadow(h.db.home);
    enqueueTurn(h.db, s.id, '읽어줘', 'user:cli');
    await h.settle();
    assert.equal(readFileSync(join(bin, 'codex.n'), 'utf8').trim(), '1', '실행기를 불렀다');
    assert.equal(listEvents(h.db).filter((e) => e.type.startsWith('checkpoint.')).length, 0);
  } finally {
    process.env.PATH = path;
    h.stop();
    rmSync(bin, { recursive: true, force: true });
  }
});
