// 작업 하나 세우기 · 이어 가기의 CLI · API(작업 t_pcrt3491을 나눈 3/4). 임시 홈에서만 돈다. 서버는 빈 포트(0)에 띄우고 끝나면 끈다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, fake, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { createTask, transition, getTask } from '../src/core/tasks.ts';
import { pauseQueue } from '../src/core/queue-pause.ts';
import { createApp } from '../src/server/server.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function cli(home: string, args: string[], env: Record<string, string> = {}) {
  const base: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete base.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env: { ...base, ...env } });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}
const task = (w: World, title: string, extra: Row = {}) => createTask(w.db, { project: 'demo', title, body: fake({ work: [{ write: { [`${title}.txt`]: '1' } }] }), ...extra }, 'test').task;
const events = (w: World, id: string, type: string) => w.db.all('SELECT * FROM events WHERE task_id = ? AND type = ? ORDER BY id', id, type);

test('iris task pause · resume: 도는 작업을 세우고(에이전트) · 목록 · 보기 · 상태에 "세워 둠 — 누가 · 언제 · 까닭" · 이어 감(사용자)', () => {
  const w = world();
  try {
    const t = task(w, 'run');
    transition(w.db, t.id, { status: 'running', reason: '시험', actor: 'test' });
    const p = cli(w.db.home, ['task', 'pause', t.id, '--reason', '계정 한도 참', '--as', 'agent']);
    assert.equal(p.code, 0, p.out);
    assert.match(p.out, /세웠습니다/);
    assert.match(p.out, /세워 둠 — 에이전트/);
    assert.match(p.out, /계정 한도 참/);
    assert.match(p.out, /작업 실행을 멈춥니다/);
    assert.match(p.out, /작업 폴더/);
    assert.match(p.out, new RegExp(`iris task resume ${t.id}`));
    assert.equal(getTask(w.db, t.id).status, 'queued');
    assert.equal(events(w, t.id, 'task.paused')[0].actor, 'ext-agent:cli', '처리자 이름표: 에이전트');

    const again = cli(w.db.home, ['task', 'pause', t.id]);
    assert.equal(again.code, 1);
    assert.match(again.out, /이미 세워 둔 작업입니다/);

    const list = cli(w.db.home, ['task', 'list']);
    assert.equal(list.code, 0, list.out);
    const row = list.out.split('\n').find((l) => l.includes(t.id))!;
    assert.match(row, /세워 둠/, `목록 줄에 세움\n${list.out}`);
    assert.match(row, /계정 한도 참/);
    const lj = JSON.parse(cli(w.db.home, ['task', 'list', '--json']).stdout).find((x: Row) => x.id === t.id);
    assert.equal(lj.pause_info.actor_label, '에이전트');
    assert.equal(lj.pause_info.reason, '계정 한도 참');
    assert.equal(lj.pause_info.status, 'running');

    const show = cli(w.db.home, ['task', 'show', t.id]);
    assert.equal(show.code, 0, show.out);
    assert.match(show.out, /상태: 세워 둠/);
    assert.match(show.out, /세워 둠 — 에이전트 \d\d-\d\d \d\d:\d\d · 계정 한도 참/);

    const st = cli(w.db.home, ['status']);
    assert.equal(st.code, 0, st.out);
    assert.match(st.out, /세워 둠 1/);
    assert.match(st.out, /서 있는 것/);
    assert.match(st.out, new RegExp(`${t.id}.*세워 둠 — 에이전트`));
    assert.equal(JSON.parse(cli(w.db.home, ['status', '--json']).stdout).summary_paused, 1);

    const r = cli(w.db.home, ['task', 'resume', t.id, '--note', '남은 파일부터 보고 이어서', '--as', 'user']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /이어 갑니다/);
    assert.match(r.out, /대기열/);
    const after = getTask(w.db, t.id);
    assert.equal(after.pause, null);
    assert.equal(after.attempt, t.attempt, '시도 횟수 그대로');
    assert.equal(events(w, t.id, 'task.resumed')[0].actor, 'user:cli', '처리자 이름표: 사용자');
    assert.ok(w.db.get("SELECT 1 FROM comments WHERE task_id = ? AND body LIKE '%남은 파일부터%'", t.id), '지시는 코멘트로');

    const r2 = cli(w.db.home, ['task', 'resume', t.id]);
    assert.equal(r2.code, 1);
    assert.match(r2.out, /세워 둔 작업이 아닙니다/);
    const st2 = cli(w.db.home, ['status']);
    assert.doesNotMatch(st2.out, /세워 둠/);
  } finally { w.cleanup(); }
});

test('iris task pause: 시작 전 작업은 상태 그대로 · 큐 멈춤과 함께 알림, 끝난 작업 · 반영 중은 알기 쉬운 말로 거절, --json', () => {
  const w = world();
  try {
    const q = task(w, 'q');
    pauseQueue(w.db, { actor: 'user:cli', reason: '점검' });
    const p = cli(w.db.home, ['task', 'pause', q.id, '--json']);
    assert.equal(p.code, 0, p.out);
    const j = JSON.parse(p.stdout);
    assert.equal(j.id, q.id);
    assert.equal(j.status, 'queued');
    assert.equal(j.pause_info.actor, 'user:cli');
    assert.equal(j.pause_info.reason, null);
    const r = cli(w.db.home, ['task', 'resume', q.id]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /큐 멈춤/, '큐도 멈춰 있으면 함께 알린다');

    const done = task(w, 'd');
    transition(w.db, done.id, { status: 'done', reason: '끝', actor: 'test' });
    const d = cli(w.db.home, ['task', 'pause', done.id]);
    assert.equal(d.code, 1);
    assert.match(d.out, /이미 끝난 작업이라 세우지 않습니다/);

    const m = task(w, 'm');
    transition(w.db, m.id, { status: 'running', stage: 'merge', reason: '반영', actor: 'test' });
    const mm = cli(w.db.home, ['task', 'pause', m.id]);
    assert.equal(mm.code, 1);
    assert.match(mm.out, /반영 중이라 세우지 않습니다/);
    assert.equal(getTask(w.db, m.id).pause, null);

    const help = cli(w.db.home, ['help']);
    assert.match(help.out, /iris task pause <id> \[--reason <글>\]/);
    assert.match(help.out, /iris task resume <id> \[--note <지시>\]/);
  } finally { w.cleanup(); }
});

test('API: POST /api/tasks/:id/pause · resume — 처리자 user:web, 응답에 세움 정보, 목록 · 상세에도, 거절은 409', async () => {
  const w = world();
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  const call = async (method: string, path: string, body?: Row) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: (await r.json()) as any };
  };
  try {
    const t = task(w, 'api');
    transition(w.db, t.id, { status: 'running', reason: '시험', actor: 'test' });
    const p = await call('POST', `/api/tasks/${t.id}/pause`, { reason: '웹에서 세움' });
    assert.equal(p.status, 200, JSON.stringify(p.json));
    assert.equal(p.json.id, t.id);
    assert.equal(p.json.pause_info.actor, 'user:web');
    assert.equal(p.json.pause_info.reason, '웹에서 세움');
    assert.equal(p.json.pause_info.status, 'running');
    assert.ok(p.json.pause_info.actor_label);
    assert.equal(events(w, t.id, 'task.paused')[0].actor, 'user:web');

    const again = await call('POST', `/api/tasks/${t.id}/pause`, {});
    assert.equal(again.status, 409);
    assert.match(JSON.stringify(again.json), /이미 세워 둔 작업/);

    const list = await call('GET', '/api/tasks?open=1');
    assert.equal(list.json.find((x: Row) => x.id === t.id).pause_info.reason, '웹에서 세움');
    const det = await call('GET', `/api/tasks/${t.id}`);
    assert.equal(det.json.pause_info.actor, 'user:web');
    assert.equal(det.json.blocker.kind, 'task_paused');

    const r = await call('POST', `/api/tasks/${t.id}/resume`, { note: '이어서' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.pause_info, null);
    assert.equal(events(w, t.id, 'task.resumed')[0].actor, 'user:web');
    const r2 = await call('POST', `/api/tasks/${t.id}/resume`, {});
    assert.equal(r2.status, 409);
    assert.match(JSON.stringify(r2.json), /세워 둔 작업이 아닙니다/);
  } finally {
    await app.close();
    w.cleanup();
  }
});
