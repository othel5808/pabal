// 되돌리기 3/4(CLI): iris checkpoints(목록 · 한 대화 · 정리)와 iris settings의 스냅숏 설정. 실제 iris 명령을 임시 데이터 홈으로 돌린다.
// 이름표는 --as로 준다(이 시험이 에이전트 CLI 안에서 돌아도 같은 결과가 나오게).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { world } from './helpers.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createSession } from '../src/core/sessions.ts';
import { getSettings } from '../src/core/settings.ts';
import { listEvents } from '../src/core/events.ts';
import { listCheckpoints, takeCheckpoint } from '../src/core/checkpoints.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function iris(home: string, args: string[]) {
  const env: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete env.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env, input: '' });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}

function setup() {
  const w = world({ verify: [] }, { 'a.txt': 'a\n' });
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1' }, 't');
  const a = createSession(w.db, { profile: prof.id, project: 'demo' }, 'user:cli');
  const b = createSession(w.db, { profile: prof.id, project: 'demo' }, 'user:cli');
  takeCheckpoint(w.db, a.id, { reason: 'turn', turn_id: null, label: '요청 앞' });
  writeFileSync(join(w.repo, 'a.txt'), 'a2\n');
  takeCheckpoint(w.db, a.id, { reason: 'turn', turn_id: null, label: '요청 앞' });
  takeCheckpoint(w.db, b.id, { reason: 'turn', turn_id: null, label: '요청 앞' });
  return { ...w, a, b, home: w.db.home };
}

test('iris checkpoints: 대화별 개수 · 크기 · 합계와 지금 설정(켜짐 · 꺼짐 · 한도)을 보인다. --json도', () => {
  const h = setup();
  try {
    const j = iris(h.home, ['checkpoints', '--json']);
    assert.equal(j.code, 0, j.out);
    const v = JSON.parse(j.stdout);
    const row = (id: string) => v.items.find((x: any) => x.session_id === id);
    assert.equal(row(h.a.id).count, 2);
    assert.equal(row(h.b.id).count, 1);
    assert.ok(row(h.a.id).bytes > 0);
    assert.equal(v.total_bytes, v.items.reduce((n: number, x: any) => n + x.bytes, 0));
    assert.equal(v.settings.checkpoints, false);
    const t = iris(h.home, ['checkpoints']);
    assert.equal(t.code, 0, t.out);
    assert.ok(t.out.includes(h.a.id) && t.out.includes(h.b.id));
    assert.match(t.out, /꺼짐/);
    assert.match(t.out, /iris settings --checkpoints on/);
    assert.match(t.out, /합계/);
  } finally { h.cleanup(); }
});

test('iris checkpoints show <대화>: 그 대화의 스냅숏 목록', () => {
  const h = setup();
  try {
    const r = iris(h.home, ['checkpoints', 'show', h.a.id]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /#1/);
    assert.match(r.out, /#2/);
    assert.match(r.out, /바뀐 파일/);
    const j = JSON.parse(iris(h.home, ['checkpoints', 'show', h.a.id, '--json']).stdout);
    assert.equal(j.items.length, 2);
    assert.equal(iris(h.home, ['checkpoints', 'show', 's_none']).code, 1);
  } finally { h.cleanup(); }
});

test('iris checkpoints prune <대화>: --yes 없이는 무엇을 지울지만 알리고, 에이전트 이름표는 거절, 사용자 --yes면 그 대화 것만 지운다', () => {
  const h = setup();
  try {
    let r = iris(h.home, ['checkpoints', 'prune', h.a.id, '--as', 'user']);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /--yes/);
    assert.match(r.out, /2개/);
    assert.equal(listCheckpoints(h.db, h.a.id).length, 2, '확인 없이는 지우지 않는다');
    r = iris(h.home, ['checkpoints', 'prune', h.a.id, '--yes', '--as', 'agent']);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /사용자만/);
    assert.equal(listCheckpoints(h.db, h.a.id).length, 2);
    r = iris(h.home, ['checkpoints', 'prune', h.a.id, '--yes', '--as', 'user']);
    assert.equal(r.code, 0, r.out);
    assert.equal(listCheckpoints(h.db, h.a.id).length, 0);
    assert.equal(listCheckpoints(h.db, h.b.id).length, 1, '다른 대화는 그대로');
    const ev = listEvents(h.db).filter((e) => e.type === 'checkpoint.pruned' && e.data.session_id === h.a.id);
    assert.equal(ev.length, 1);
    assert.equal(ev[0]!.actor, 'user:cli');
  } finally { h.cleanup(); }
});

test('iris checkpoints prune --all --yes: 모두 지운다. 인자 없이 --yes면 대화가 지워진 남은 폴더를 치우고 한도를 적용한다', () => {
  const h = setup();
  try {
    const orphan = join(h.home, 'checkpoints', 's_gone');
    mkdirSync(orphan, { recursive: true });
    writeFileSync(join(orphan, 'meta.json'), JSON.stringify({ next: 1, items: [] }));
    let r = iris(h.home, ['checkpoints', 'prune', '--yes', '--as', 'user']);
    assert.equal(r.code, 0, r.out);
    assert.ok(!existsSync(orphan), '남은 폴더를 치운다');
    assert.equal(listCheckpoints(h.db, h.a.id).length, 2, '한도 안이면 그대로');
    r = iris(h.home, ['checkpoints', 'prune', '--all', '--as', 'user']);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /--yes/);
    r = iris(h.home, ['checkpoints', 'prune', '--all', '--yes', '--as', 'user']);
    assert.equal(r.code, 0, r.out);
    assert.equal(listCheckpoints(h.db, h.a.id).length + listCheckpoints(h.db, h.b.id).length, 0);
    r = iris(h.home, ['checkpoints', 'prune', h.a.id, '--all', '--yes', '--as', 'user']);
    assert.equal(r.code, 1, '대화와 --all은 함께 주지 않는다');
  } finally { h.cleanup(); }
});

test('iris settings --checkpoints on|off · 한도: 사용자만 바꾸고(에이전트 이름표는 거절), 잘못된 값은 거절', () => {
  const h = setup();
  try {
    let r = iris(h.home, ['settings', '--checkpoints', 'on', '--checkpoint-max-count', '7', '--checkpoint-max-mb', '300', '--checkpoint-file-mb', '5', '--as', 'user']);
    assert.equal(r.code, 0, r.out);
    let s = getSettings(h.db);
    assert.equal(s.checkpoints, true);
    assert.equal(s.checkpoint_max_count, 7);
    assert.equal(s.checkpoint_max_mb, 300);
    assert.equal(s.checkpoint_file_mb, 5);
    assert.match(r.out, /되돌리기 스냅숏 켜짐/);
    r = iris(h.home, ['settings', '--checkpoints', 'off', '--as', 'agent']);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /사용자만/);
    assert.equal(getSettings(h.db).checkpoints, true);
    r = iris(h.home, ['settings', '--checkpoints', 'maybe', '--as', 'user']);
    assert.equal(r.code, 1, r.out);
    r = iris(h.home, ['settings', '--checkpoints', 'off', '--as', 'user']);
    assert.equal(r.code, 0, r.out);
    s = getSettings(h.db);
    assert.equal(s.checkpoints, false);
    // 스냅숏 · 확인함 몫 옵션이 없으면 이름표를 읽지 않는다(그 밖의 설정은 늘 사용자).
    r = iris(h.home, ['settings', '--max-parallel', '4', '--as', 'agent']);
    assert.equal(r.code, 0, r.out);
  } finally { h.cleanup(); }
});
