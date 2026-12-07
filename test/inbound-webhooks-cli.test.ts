// 들어오는 웹훅 3/4 CLI: iris webhook add · list · rm · on · off · rotate · test.
// 여러 프로세스에 걸치므로 비밀값은 시험용 파일 보관소(IRIS_TEST=1 + IRIS_SECRETS_FILE)에 둔다 — 실제 키체인을 건드리지 않는다.
// 서버를 띄우지 않는다(관리 명령은 HTTP를 거치지 않고 데이터 홈의 DB · 보관소에 바로 쓴다). 밖으로 접속하지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmp, world, type World } from './helpers.ts';
import { FileSecretStore } from '../src/connect/secrets.ts';
import { addInboundWebhook, inboundWebhookSecretKey, receiveInboundWebhook, resetInboundWebhookRates } from '../src/core/inbound-webhooks.ts';

process.env.IRIS_TEST = '1';
const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');

interface Env { w: World; secrets: string; store: FileSecretStore }
function setup(): Env {
  resetInboundWebhookRates();
  const w = world();
  const secrets = join(tmp('whk-secrets'), 's.json');
  return { w, secrets, store: new FileSecretStore(secrets) };
}
function cli(e: Env, args: string[], env: Record<string, string> = {}) {
  const base: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1', IRIS_SECRETS_FILE: e.secrets };
  delete base.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', e.w.db.home], { encoding: 'utf8', env: { ...base, ...env }, input: '' });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}
const rows = (e: Env) => e.w.db.all('SELECT * FROM inbound_webhooks ORDER BY name');
const taskCount = (e: Env) => Number(e.w.db.get('SELECT COUNT(*) AS n FROM tasks')!.n);
function ghSend(e: Env, secret: string, delivery: string) {
  const body = JSON.stringify({ action: 'opened', pull_request: { title: '지어낸 PR' } });
  const sig = createHmac('sha256', secret).update(body).digest('hex');
  return receiveInboundWebhook(e.w.db, e.store, { name: 'gh', headers: { 'x-hub-signature-256': `sha256=${sig}`, 'x-github-event': 'pull_request', 'x-github-delivery': delivery }, rawBody: body });
}
function addGh(e: Env): { secret: string; out: string } {
  const r = cli(e, ['webhook', 'add', 'gh', '--project', 'demo', '--scheme', 'github', '--title', 'PR: {{payload.pull_request.title}}', '--event', 'pull_request', '--event', 'push']);
  assert.equal(r.code, 0, r.out);
  const m = /\b([0-9a-f]{64})\b/.exec(r.out);
  assert.ok(m, `비밀값이 보여야 함\n${r.out}`);
  return { secret: m[1]!, out: r.out };
}

test('add: 받는 주소와 비밀값을 한 번 보이고 "다시 볼 수 없다 · rotate"를 알린다. list(사람 · JSON)에는 값이 없다', () => {
  const e = setup();
  try {
    const { secret, out } = addGh(e);
    assert.equal(out.split(secret).length - 1, 1, '비밀값은 한 번만');
    assert.match(out, /\/hooks\/in\/gh/);
    assert.match(out, /다시 볼 수 없/);
    assert.match(out, /rotate/);
    assert.equal(e.store.get(inboundWebhookSecretKey(rows(e)[0]!.id)), secret, '보관소에 값');
    assert.equal(JSON.stringify(rows(e)).includes(secret), false, 'DB에 값 없음');

    const list = cli(e, ['webhook', 'list']);
    assert.equal(list.code, 0, list.out);
    assert.match(list.out, /gh/);
    assert.match(list.out, /demo/);
    assert.match(list.out, /github/);
    assert.match(list.out, /pull_request/);
    assert.match(list.out, /있음/, '비밀값 있음 표시');
    assert.equal(list.out.includes(secret), false);
    const js = cli(e, ['webhook', 'list', '--json']);
    assert.equal(js.code, 0, js.out);
    assert.equal(js.stdout.includes(secret), false);
    const arr = JSON.parse(js.stdout);
    assert.equal(arr.length, 1);
    assert.equal(arr[0].name, 'gh');
    assert.equal(arr[0].has_secret, true);
    assert.equal(arr[0].received_count, 0);
    assert.deepEqual(arr[0].events, ['pull_request', 'push']);

    // 범용 방식이면 서명 머리글 만드는 법을 보인다. --json이면 비밀값 · 경로를 JSON으로.
    const g = cli(e, ['webhook', 'add', 'gen', '--project', 'demo', '--scheme', 'generic', '--title', '알림 {{event}}', '--json']);
    assert.equal(g.code, 0, g.out);
    const gj = JSON.parse(g.stdout);
    assert.match(gj.secret, /^[0-9a-f]{64}$/);
    assert.equal(gj.path, '/hooks/in/gen');
    assert.equal(gj.webhook.name, 'gen');
    const g2 = cli(e, ['webhook', 'add', 'gen2', '--project', 'demo', '--scheme', 'generic', '--title', '알림']);
    assert.equal(g2.code, 0, g2.out);
    assert.match(g2.out, /X-Iris-Timestamp/);
    assert.match(g2.out, /X-Iris-Signature/);
  } finally { e.w.cleanup(); }
});

test('rotate: 새 값을 한 번 보이고, 그 뒤 옛 값의 서명은 거절 · 새 값은 받는다', () => {
  const e = setup();
  try {
    const { secret: old } = addGh(e);
    assert.equal(ghSend(e, old, 'd-1').status, 201);
    const r = cli(e, ['webhook', 'rotate', 'gh']);
    assert.equal(r.code, 0, r.out);
    const m = /\b([0-9a-f]{64})\b/.exec(r.out);
    assert.ok(m, r.out);
    const fresh = m[1]!;
    assert.notEqual(fresh, old);
    assert.match(r.out, /다시 볼 수 없/);
    assert.equal(ghSend(e, old, 'd-2').status, 401, '옛 값 거절');
    assert.equal(ghSend(e, fresh, 'd-3').status, 201, '새 값 받음');
  } finally { e.w.cleanup(); }
});

test('test: 작업이 생기고(진짜 작업이라고 알림), off 뒤 거절 · on 뒤 다시 됨, rm 뒤 표 · 보관소의 값도 없다', () => {
  const e = setup();
  try {
    addGh(e);
    const before = taskCount(e);
    const t1 = cli(e, ['webhook', 'test', 'gh']);
    assert.equal(t1.code, 0, t1.out);
    assert.match(t1.out, /t_[a-z0-9]+/, '만든 작업 id');
    assert.match(t1.out, /진짜 작업/);
    assert.equal(taskCount(e), before + 1);
    const task = e.w.db.get('SELECT * FROM tasks ORDER BY created_at DESC LIMIT 1')!;
    assert.match(task.body, /웹훅 gh에서 옴/);

    // 다른 이벤트 · 받은 내용 파일.
    const pf = join(tmp('whk-payload'), 'p.json');
    writeFileSync(pf, JSON.stringify({ pull_request: { title: '파일에서 온 제목' } }));
    const t2 = cli(e, ['webhook', 'test', 'gh', '--event', 'push', '--payload', pf, '--json']);
    assert.equal(t2.code, 0, t2.out);
    const j2 = JSON.parse(t2.stdout);
    assert.equal(j2.status, 201);
    // JSON 결과에도 "시험으로 만든 작업도 진짜 작업"임을 알린다(1회차 검토 지적).
    assert.equal(j2.real_task, true);
    assert.match(j2.note, /진짜 작업/);
    assert.equal(e.w.db.get('SELECT title FROM tasks WHERE id = ?', j2.task_id)!.title, 'PR: 파일에서 온 제목');
    // 받는 곳이 다루지 않는 이벤트면 작업 없이 까닭을 보인다(끝남 코드 1).
    const t3 = cli(e, ['webhook', 'test', 'gh', '--event', 'issues']);
    assert.equal(t3.code, 1, t3.out);
    assert.match(t3.out, /다루지 않는 이벤트/);

    assert.equal(cli(e, ['webhook', 'off', 'gh']).code, 0);
    assert.equal(rows(e)[0]!.enabled, 0);
    const off = cli(e, ['webhook', 'test', 'gh']);
    assert.equal(off.code, 1, off.out);
    assert.match(off.out, /꺼져|거절/);
    const n = taskCount(e);
    assert.equal(cli(e, ['webhook', 'on', 'gh']).code, 0);
    const on = cli(e, ['webhook', 'test', 'gh']);
    assert.equal(on.code, 0, on.out);
    assert.equal(taskCount(e), n + 1);

    const id = rows(e)[0]!.id;
    const rm = cli(e, ['webhook', 'rm', 'gh']);
    assert.equal(rm.code, 0, rm.out);
    assert.equal(rows(e).length, 0);
    assert.equal(e.store.has(inboundWebhookSecretKey(id)), false, '보관소의 값도 지움');
    const list = cli(e, ['webhook', 'list']);
    assert.match(list.out, /없음/);
  } finally { e.w.cleanup(); }
});

test('에이전트 이름표(--as agent · IRIS_ACTOR=agent · 에이전트 CLI 안)로는 add · rm · on · off · rotate · test 거절, 표 · 보관소 그대로. list는 된다', () => {
  const e = setup();
  try {
    const { secret } = addGh(e);
    const snap = () => JSON.stringify({ rows: rows(e), store: existsSync(e.secrets) ? readFileSync(e.secrets, 'utf8') : '', tasks: taskCount(e) });
    const before = snap();
    for (const [what, flags, env] of [
      ['--as agent', ['--as', 'agent'], {}],
      ['IRIS_ACTOR=agent', [], { IRIS_ACTOR: 'agent' }],
      ['에이전트 CLI 안', [], { IRIS_TEST_AGENT_ENV: '1', CLAUDECODE: '1' }],
    ] as const) {
      for (const args of [
        ['webhook', 'add', 'x', '--project', 'demo', '--scheme', 'github', '--title', 't'],
        ['webhook', 'rm', 'gh'],
        ['webhook', 'on', 'gh'],
        ['webhook', 'off', 'gh'],
        ['webhook', 'rotate', 'gh'],
        ['webhook', 'test', 'gh'],
      ]) {
        const r = cli(e, [...args, ...flags], env);
        assert.equal(r.code, 1, `${what} ${args[1]}: 거절\n${r.out}`);
        assert.match(r.out, /사용자만/, `${what} ${args[1]}`);
        assert.equal(r.out.includes(secret), false);
      }
      const l = cli(e, ['webhook', 'list', ...flags], env);
      assert.equal(l.code, 0, `${what}: list는 된다\n${l.out}`);
      assert.equal(l.out.includes(secret), false);
    }
    assert.equal(snap(), before, '표 · 보관소 · 작업이 그대로');
  } finally { e.w.cleanup(); }
});

test('잘못된 인자: 서명 방식 · 제목 없음 · 없는 받는 곳 · 비밀값을 인자로 주는 옵션은 없다', () => {
  const e = setup();
  try {
    const bad = cli(e, ['webhook', 'add', 'x', '--project', 'demo', '--scheme', 'nope', '--title', 't']);
    assert.equal(bad.code, 1, bad.out);
    assert.match(bad.out, /서명 방식/);
    const noTitle = cli(e, ['webhook', 'add', 'x', '--project', 'demo', '--scheme', 'github']);
    assert.equal(noTitle.code, 1, noTitle.out);
    const noName = cli(e, ['webhook', 'rm']);
    assert.equal(noName.code, 1, noName.out);
    const missing = cli(e, ['webhook', 'rotate', 'nope']);
    assert.equal(missing.code, 1, missing.out);
    assert.match(missing.out, /찾을 수 없/);
    // --secret을 주어도 그 값을 쓰지 않는다(Iris가 만든 값만).
    const r = cli(e, ['webhook', 'add', 'y', '--project', 'demo', '--scheme', 'gitlab', '--title', 't', '--secret', 'my-own-made-up-value', '--json']);
    assert.equal(r.code, 0, r.out);
    assert.notEqual(JSON.parse(r.stdout).secret, 'my-own-made-up-value');
  } finally { e.w.cleanup(); }
});

test('list: 마지막으로 바꾼 때 · 길(터미널 / 웹)이 보이고(--json에는 updated_at · updated_via), 웹에서 만든 받는 곳을 알아볼 수 있다', () => {
  const e = setup();
  try {
    addGh(e);
    // 웹 화면에서 만든 받는 곳(서버의 쓰기 API와 같은 코어 함수 · 처리자 user:web).
    addInboundWebhook(e.w.db, e.store, { name: 'from-web', project: 'demo', scheme: 'gitlab', title_tpl: '웹에서 만듦' }, 'user:web');
    const l = cli(e, ['webhook', 'list']);
    assert.equal(l.code, 0, l.out);
    assert.match(l.out, /마지막으로 바꾼 때/);
    const line = (n: string) => l.out.split('\n').find((s) => s.includes(n)) ?? '';
    assert.match(line('from-web'), /웹/);
    assert.match(line('gh '), /터미널/);
    const j = JSON.parse(cli(e, ['webhook', 'list', '--json']).stdout);
    const byName = Object.fromEntries(j.map((w: any) => [w.name, w]));
    assert.equal(byName['from-web'].updated_via, 'web');
    assert.equal(byName.gh.updated_via, 'cli');
    assert.equal(typeof byName.gh.updated_at, 'number');
    // 터미널에서 끄면 바꾼 길이 터미널로 바뀐다.
    assert.equal(cli(e, ['webhook', 'off', 'from-web']).code, 0);
    assert.equal(e.w.db.get('SELECT updated_via FROM inbound_webhooks WHERE name = ?', 'from-web')!.updated_via, 'cli');
  } finally { e.w.cleanup(); }
});
