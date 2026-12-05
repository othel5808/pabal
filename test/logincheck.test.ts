// 실제 CLI 점검(iris doctor --live): 큐 작업자가 받는 환경 그대로 CLI의 로그인을 확인하고,
// "작업자 환경 밖에서는 되는데 안에서만 안 되는" 경우를 따로 가린다. 실제 CLI 대신 테스트가 만든 실행 스크립트를 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { world, tmp } from './helpers.ts';
import { addAccount, addProfile, addProject, updateProject } from '../src/core/config.ts';
import { markAuthBlocked } from '../src/core/routing.ts';
import { resolveInbox } from '../src/core/tasks.ts';
import { authCompare, checkLogins, decodeFilterKeys, liveExitCode, removeOwnAdmin, scrubOutput, startupLoginCheck, verdictOf, type LoginCheck } from '../src/engine/logincheck.ts';
import { sandboxAvailable, sandboxRequirement } from '../src/engine/sandbox.ts';

function script(dir: string, name: string, body: string): void {
  const p = join(dir, name);
  writeFileSync(p, `#!/bin/sh\n${body}\n`);
  chmodSync(p, 0o755);
}

/** 가짜 security: 무엇을 물어도 비밀값을 돌려준다(진짜 키체인을 건드리지 않는다). */
const FAKE_SECURITY = 'echo "fake-secret-value"; exit 0';
/** 가짜 claude: 로그인을 keychain의 서비스 이름 <svc>로 읽는다. 읽히면 로그인됨. */
const fakeClaude = (svc: string) => `if [ "$1 $2" = "auth status" ]; then
  if security find-generic-password -a someone -w -s "${svc}" >/dev/null 2>&1; then echo '{"loggedIn": true, "authMethod": "claude.ai"}'; exit 0; fi
  echo '{"loggedIn": false, "authMethod": "none"}'; exit 1
fi
echo "unexpected: $*" >&2; exit 2`;

/** 가짜 CLI가 든 폴더만 PATH에 두고(진짜 claude · codex를 가린다) fn을 돌린다. */
async function withPath<T>(bin: string, fn: () => Promise<T>): Promise<T> {
  const saved = process.env.PATH;
  process.env.PATH = `${bin}:/usr/bin:/bin`;
  try {
    return await fn();
  } finally {
    process.env.PATH = saved;
  }
}

function setup(claudeBody: string | null) {
  const w = world();
  const bin = tmp('bin');
  script(bin, 'security', FAKE_SECURITY);
  if (claudeBody !== null) script(bin, 'claude', claudeBody);
  const cfgDir = tmp('claude-cfg');
  const { account } = addAccount(w.db, { name: 'cl', runner: 'claude', config_dir: cfgDir }, 'test');
  return { w, bin, account };
}

test('실제 CLI 점검: 밖에서는 로그인됨 · 작업자 환경(대리 스크립트)에서는 안 됨 → "작업자 환경이 막고 있다"로 가린다', async () => {
  // iris.* 서비스 이름은 작업자의 security 대리 스크립트가 막는다 — 이번 회귀의 모양.
  const { w, bin } = setup(fakeClaude('iris.fake-login'));
  try {
    const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000 }));
    const r = res.find((x) => x.account.name === 'cl')!;
    assert.equal(r.outside.state, 'ok', JSON.stringify(r));
    assert.equal(r.inside.state, 'not_logged_in', JSON.stringify(r));
    assert.equal(r.verdict, 'env_blocks');
    assert.match(r.message, /작업자 환경이 로그인을 막고 있/);
    assert.equal(res.some((x) => x.account.runner === 'fake'), false, '가짜 실행기 계정은 대상이 아니다');
  } finally {
    w.cleanup();
  }
});

test('실제 CLI 점검: 둘 다 로그인됨 → 정상, 둘 다 안 됨 → 로그인 안 됨, 실행 파일 없음', async () => {
  for (const [body, verdict] of [[fakeClaude('Claude Code-credentials'), 'ok'], ['echo "Not logged in. Run claude auth login"; exit 1', 'not_logged_in'], [null, 'missing']] as const) {
    const { w, bin } = setup(body);
    try {
      const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000 }));
      const r = res.find((x) => x.account.name === 'cl')!;
      assert.equal(r.verdict, verdict, `${body}: ${JSON.stringify(r)}`);
    } finally {
      w.cleanup();
    }
  }
});

test('실제 CLI 점검: codex는 login status로 확인하고, agy는 "확인 방법 없음", native 계정은 대상이 아니다', async () => {
  const w = world();
  const bin = tmp('bin');
  script(bin, 'security', FAKE_SECURITY);
  script(bin, 'codex', 'if [ "$1 $2" = "login status" ]; then echo "Logged in using ChatGPT"; exit 0; fi; exit 2');
  script(bin, 'agy', 'echo "should not be called" >&2; exit 3');
  const codexHome = tmp('codex-home');
  try {
    addAccount(w.db, { name: 'cx', runner: 'codex', config_dir: codexHome }, 'test');
    addAccount(w.db, { name: 'ag', runner: 'agy' }, 'test');
    addAccount(w.db, { name: 'api', runner: 'native', provider: 'anthropic' }, 'test');
    const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000 }));
    assert.equal(res.find((x) => x.account.name === 'cx')!.verdict, 'ok');
    const ag = res.find((x) => x.account.name === 'ag')!;
    assert.equal(ag.verdict, 'no_check');
    assert.equal(ag.prompt, undefined, '--prompt 없이는 모델을 부르지 않는다');
    assert.equal(res.some((x) => x.account.name === 'api'), false);
  } finally {
    w.cleanup();
  }
});

test('실제 CLI 점검: shell 계정은 "shell"이라는 실행 파일을 찾지 않고 "확인 방법 없음"으로 둔다(account.command를 실행하지도 않는다)', async () => {
  const w = world();
  const bin = tmp('bin');
  script(bin, 'security', FAKE_SECURITY);
  const own = tmp('own-agent');
  const marker = join(own, 'ran');
  script(own, 'my-agent', `touch "${marker}"; echo done`);
  try {
    addAccount(w.db, { name: 'sh', runner: 'shell', command: `${join(own, 'my-agent')} --flag` }, 'test');
    for (const prompt of [false, true]) {
      const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000, prompt }));
      const s = res.find((x) => x.account.name === 'sh')!;
      assert.equal(s.verdict, 'no_check', JSON.stringify(s));
      assert.equal(s.inside.state, 'no_check');
      assert.equal(s.outside.state, 'no_check');
      assert.equal(liveExitCode(res), 0, 'shell 계정 때문에 doctor --live가 실패하지 않는다');
    }
    assert.equal(existsSync(marker), false, '점검이 shell 계정의 명령을 실행하지 않는다');
  } finally {
    w.cleanup();
  }
});

test('실제 CLI 점검: --prompt를 주면 확인 명령이 없는 CLI(agy)에 짧은 요청 하나를 보내 답을 본다', async () => {
  const w = world();
  const bin = tmp('bin');
  script(bin, 'security', FAKE_SECURITY);
  script(bin, 'agy', 'echo "OK"; exit 0');
  try {
    addAccount(w.db, { name: 'ag', runner: 'agy' }, 'test');
    const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000, prompt: true }));
    const ag = res.find((x) => x.account.name === 'ag')!;
    assert.equal(ag.prompt?.state, 'ok', JSON.stringify(ag));
    assert.equal(ag.verdict, 'ok');
  } finally {
    w.cleanup();
  }
});

test('실제 CLI 점검: 숨길 경로가 있는 프로젝트는 그 샌드박스 안에서도 확인한다', { skip: !sandboxAvailable() }, async () => {
  const { w, bin, account } = setup(fakeClaude('Claude Code-credentials'));
  try {
    const secret = tmp('secret');
    updateProject(w.db, w.project.id, { hide_paths: [secret] }, 'test');
    addProfile(w.db, { name: 'cl-worker', runner: 'claude', account: account.id }, 'test');
    const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000 }));
    const r = res.find((x) => x.account.name === 'cl')!;
    assert.equal(r.projects.filter((p) => p.sandboxed).length, 1, JSON.stringify(r));
    assert.equal(r.projects.find((p) => p.sandboxed)!.project, 'demo');
    assert.equal(r.projects.find((p) => p.sandboxed)!.result.state, 'ok', JSON.stringify(r.projects));
    assert.equal(r.verdict, 'ok');
  } finally {
    w.cleanup();
  }
});

test('실제 CLI 점검: 샌드박스 점검은 임시 폴더가 아니라 실제 작업 폴더(git이면 데이터 홈 아래의 기준 브랜치 worktree)에서 돈다', { skip: !sandboxAvailable() }, async () => {
  const w = world();
  const bin = tmp('bin');
  const log = join(tmp('log'), 'cwd.log');
  script(bin, 'security', FAKE_SECURITY);
  script(bin, 'claude', `echo "$(pwd -P)" >> "${log}"
if [ "$1 $2" = "auth status" ]; then
  echo '{"loggedIn": true}'; exit 0
fi
exit 2`);
  try {
    const secret = tmp('secret');
    updateProject(w.db, w.project.id, { hide_paths: [secret] }, 'test');
    addAccount(w.db, { name: 'cl', runner: 'claude', config_dir: tmp('claude-cfg') }, 'test');
    const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000 }));
    const r = res.find((x) => x.account.name === 'cl')!;
    assert.equal(r.projects.filter((p) => p.sandboxed).length, 1, JSON.stringify(r));
    assert.equal(r.projects.find((p) => p.sandboxed)!.result.state, 'ok', JSON.stringify(r));
    const dirs = readFileSync(log, 'utf8').trim().split('\n');
    const wt = realpathSync(join(w.db.home, 'worktrees'));
    const inWt = dirs.filter((d) => d.startsWith(`${wt}/`));
    assert.equal(inWt.length, 1, `샌드박스 점검 하나가 데이터 홈의 worktree에서 돈다: ${dirs.join(', ')}`);
    // 점검이 끝나면 임시 worktree는 지워지고 저장소에 흔적(worktree · 브랜치)이 남지 않는다.
    assert.equal(existsSync(inWt[0]!), false, '임시 worktree를 지운다');
    const list = execFileSync('git', ['-C', w.repo, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' });
    assert.doesNotMatch(list, /login-check/);
    const branches = execFileSync('git', ['-C', w.repo, 'branch', '--list'], { encoding: 'utf8' });
    assert.doesNotMatch(branches, /login-check/);
  } finally {
    w.cleanup();
  }
});

test('실제 CLI 점검: 작업 폴더에 따라 로그인이 갈리면 샌드박스 점검이 그것을 잡는다(작업 폴더의 설정이 로그인을 막는 경우)', { skip: !sandboxAvailable() }, async () => {
  // 저장소에 든 설정 파일이 있으면 로그인이 안 되는 CLI. 임시 폴더에서 돌리면 놓친다.
  const w = world({}, { 'README.md': 'hello\n', '.cli-breaks-login': 'x\n' });
  const bin = tmp('bin');
  script(bin, 'security', FAKE_SECURITY);
  script(bin, 'claude', `if [ "$1 $2" = "auth status" ]; then
  if [ -f .cli-breaks-login ]; then echo '{"loggedIn": false}'; exit 1; fi
  echo '{"loggedIn": true}'; exit 0
fi
exit 2`);
  try {
    updateProject(w.db, w.project.id, { hide_paths: [tmp('secret')] }, 'test');
    addAccount(w.db, { name: 'cl', runner: 'claude', config_dir: tmp('claude-cfg') }, 'test');
    const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000 }));
    const r = res.find((x) => x.account.name === 'cl')!;
    assert.equal(r.outside.state, 'ok', JSON.stringify(r));
    assert.equal(r.projects.find((p) => p.sandboxed)!.result.state, 'not_logged_in', JSON.stringify(r));
    assert.equal(r.verdict, 'env_blocks', JSON.stringify(r));
  } finally {
    w.cleanup();
  }
});

test('실제 CLI 점검: git이 아닌 프로젝트의 샌드박스 점검은 그 프로젝트 폴더에서 돈다', { skip: !sandboxAvailable() }, async () => {
  const w = world();
  const dir = tmp('plain');
  writeFileSync(join(dir, '.cli-breaks-login'), 'x\n');
  const bin = tmp('bin');
  script(bin, 'security', FAKE_SECURITY);
  script(bin, 'claude', `if [ "$1 $2" = "auth status" ]; then
  if [ -f .cli-breaks-login ]; then echo '{"loggedIn": false}'; exit 1; fi
  echo '{"loggedIn": true}'; exit 0
fi
exit 2`);
  try {
    addProject(w.db, { name: 'plain', path: dir, hide_paths: [tmp('secret')] }, 'test');
    addAccount(w.db, { name: 'cl', runner: 'claude', config_dir: tmp('claude-cfg') }, 'test');
    const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000 }));
    const r = res.find((x) => x.account.name === 'cl')!;
    assert.equal(r.projects.filter((p) => p.sandboxed).length, 1, JSON.stringify(r));
    assert.equal(r.projects.find((p) => p.sandboxed)!.project, 'plain');
    assert.equal(r.projects.find((p) => p.sandboxed)!.result.state, 'not_logged_in', JSON.stringify(r));
  } finally {
    w.cleanup();
  }
});

test('서버 시작 점검: 작업자 환경 안에서만 안 되는 계정을 확인함에 한 번만 알린다', async () => {
  const { w, bin } = setup(fakeClaude('iris.fake-login'));
  try {
    const logs: string[] = [];
    await withPath(bin, () => startupLoginCheck(w.db, { timeoutMs: 10_000, log: (s) => logs.push(s) }));
    await withPath(bin, () => startupLoginCheck(w.db, { timeoutMs: 10_000, log: (s) => logs.push(s) }));
    const items = w.db.all("SELECT * FROM inbox WHERE kind = 'worker_env_login'");
    assert.equal(items.length, 1, '같은 알림을 쌓지 않는다');
    assert.match(String(items[0]!.body), /작업자 환경/);
    assert.ok(logs.some((l) => /cl/.test(l) && /작업자 환경/.test(l)), logs.join('\n'));
    const done = resolveInbox(w.db, String(items[0]!.id), 'ack', undefined, 'user:web');
    assert.match(String(done.outcome), /doctor --live/, '닫은 뒤 무슨 일이 일어났는지 남는다');
  } finally {
    w.cleanup();
  }
});

test('서버 시작 점검: 정상이면 알리지 않고, 제한 시간을 넘긴 확인은 끊고 넘어간다', async () => {
  const { w, bin } = setup('sleep 30');
  try {
    const t0 = Date.now();
    const res = await withPath(bin, () => startupLoginCheck(w.db, { timeoutMs: 300 }));
    assert.ok(Date.now() - t0 < 5_000, `제한 시간 안에 끝난다(${Date.now() - t0}ms)`);
    assert.equal(res.find((x) => x.account.name === 'cl')!.inside.state, 'error');
    assert.equal(w.db.all("SELECT * FROM inbox WHERE kind = 'worker_env_login'").length, 0);
  } finally {
    w.cleanup();
  }
});

test('인증 막힘 확인함: 작업자 환경 밖에서 해 본 결과를 덧붙인다', async () => {
  for (const [body, re] of [[fakeClaude('iris.fake-login'), /CLI 자체는 로그인돼 있음/], ['echo "Not logged in"; exit 1', /CLI도 로그인 안 됨/]] as const) {
    const { w, bin, account } = setup(body);
    authCompare.enabled = true;
    try {
      await withPath(bin, async () => {
        markAuthBlocked(w.db, account, 'Not logged in · Please run /login', '작업 t_x 실행 중');
        const end = Date.now() + 8_000;
        let item = w.db.get("SELECT * FROM inbox WHERE kind = 'account_auth'")!;
        while (!re.test(String(item.body)) && Date.now() < end) {
          await new Promise((r) => setTimeout(r, 50));
          item = w.db.get("SELECT * FROM inbox WHERE kind = 'account_auth'")!;
        }
        assert.match(String(item.body), re);
      });
    } finally {
      authCompare.enabled = false;
      w.cleanup();
    }
  }
});

test('실제 CLI 점검: 작업자 환경 안에서 제한 시간을 넘긴 것은 "작업자 환경이 막고 있다"로 단정하지 않고 알림도 만들지 않는다', async () => {
  // 대리 스크립트 폴더(shims)가 PATH 앞에 서 있으면(작업자 환경) 멈춘다. 밖에서는 로그인됨.
  const { w, bin } = setup(`case "$PATH" in *shims*) sleep 30;; esac\n${fakeClaude('Claude Code-credentials')}`);
  try {
    const logs: string[] = [];
    // 제한 시간은 밖의 확인(가짜 CLI · 가짜 security)이 바쁜 컴퓨터에서도 끝날 만큼 둔다. 안쪽은 30초를 자므로 어차피 넘긴다.
    const res = await withPath(bin, () => startupLoginCheck(w.db, { timeoutMs: 3_000, log: (s) => logs.push(s) }));
    const r = res.find((x) => x.account.name === 'cl')!;
    assert.equal(r.outside.state, 'ok', JSON.stringify(r));
    assert.equal(r.inside.state, 'error', JSON.stringify(r));
    assert.equal(r.verdict, 'error', JSON.stringify(r));
    assert.doesNotMatch(r.message, /막고 있/);
    assert.equal(w.db.all("SELECT * FROM inbox WHERE kind = 'worker_env_login'").length, 0, '확인 실패로 알림을 만들지 않는다');
  } finally {
    w.cleanup();
  }
});

test('판정: 로그인 안 됨이 확인된 경우만 "작업자 환경이 막고 있다" — 시간 초과 · 샌드박스 생성 오류 · 실행 파일 없음은 확인 실패', () => {
  const ok = { state: 'ok', detail: '' } as const;
  const nl = { state: 'not_logged_in', detail: '' } as const;
  const err = { state: 'error', detail: '샌드박스 규칙을 만들지 못함' } as const;
  const miss = { state: 'missing', detail: '' } as const;
  assert.equal(verdictOf([nl], ok), 'env_blocks');
  assert.equal(verdictOf([ok, nl], ok), 'env_blocks', '샌드박스 안에서만 로그인 안 됨');
  assert.equal(verdictOf([ok, err, nl], ok), 'env_blocks', '하나라도 로그인 안 됨이 확인되면');
  assert.equal(verdictOf([err], ok), 'error', '작업자 환경 안 시간 초과');
  assert.equal(verdictOf([ok, err], ok), 'error', '샌드박스 생성 오류');
  assert.equal(verdictOf([miss], ok), 'error', '작업자 환경 PATH에서만 실행 파일이 안 보임');
  assert.equal(verdictOf([nl], nl), 'not_logged_in');
  assert.equal(verdictOf([miss], miss), 'missing');
  assert.equal(verdictOf([ok], ok), 'ok');
});

test('doctor --live 종료 코드: 확인 실패(error)도 1, 정상 · 확인 방법 없음만이면 0', () => {
  const r = (verdict: string) => ({ verdict }) as unknown as LoginCheck;
  assert.equal(liveExitCode([r('ok'), r('no_check')]), 0);
  for (const v of ['error', 'env_blocks', 'not_logged_in', 'missing']) assert.equal(liveExitCode([r('ok'), r(v)]), 1, v);
});

test('실제 CLI 점검: agy --prompt는 숨길 경로가 있는 프로젝트의 샌드박스 안에서, 계정당 요청 하나만 보낸다(프로젝트가 여럿이고 실패해도)', { skip: !sandboxAvailable() }, async () => {
  const w = world();
  const bin = tmp('bin');
  const secret = tmp('secret');
  const log = join(tmp('log'), 'agy.log');
  writeFileSync(join(secret, 'token'), 'x');
  script(bin, 'security', FAKE_SECURITY);
  // 로그인 정보가 숨길 경로 안에 있다 → 그 프로젝트의 샌드박스 안에서만 읽지 못한다. 부를 때마다 기록한다.
  script(bin, 'agy', `echo call >> "${log}"; if cat "${secret}/token" >/dev/null 2>&1; then echo OK; exit 0; fi; echo "Not logged in. Please run agy login"; exit 1`);
  try {
    updateProject(w.db, w.project.id, { hide_paths: [secret] }, 'test');
    // 숨길 경로가 없는 프로젝트를 하나 더 — 이 프로젝트 때문에 요청이 늘지 않는다.
    const repo2 = join(tmp('repo2'), 'r');
    execFileSync('git', ['init', '-q', '-b', 'main', repo2]);
    execFileSync('git', ['-C', repo2, '-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-q', '--allow-empty', '-m', 'init']);
    addProject(w.db, { name: 'second', path: repo2, default_profile: w.worker.id }, 'test');
    addAccount(w.db, { name: 'ag', runner: 'agy' }, 'test');
    const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000, prompt: true }));
    const ag = res.find((x) => x.account.name === 'ag')!;
    assert.equal(readFileSync(log, 'utf8').trim().split('\n').length, 1, `요청은 계정당 하나: ${readFileSync(log, 'utf8')}`);
    assert.equal(ag.prompt?.state, 'not_logged_in', JSON.stringify(ag));
    assert.equal(ag.projects.length, 1, JSON.stringify(ag));
    assert.equal(ag.projects[0]!.sandboxed, true, '가장 엄한 곳(숨길 경로가 있는 프로젝트의 샌드박스)에서 보낸다');
    assert.equal(ag.projects[0]!.result.state, 'not_logged_in', JSON.stringify(ag));
    assert.notEqual(ag.verdict, 'ok', JSON.stringify(ag));
    assert.match(ag.message, /하나만/, '밖과 비교하지 않았다는 것을 알린다');
    assert.equal(liveExitCode(res), 1);
  } finally {
    w.cleanup();
  }
});

test('실제 CLI 점검: agy --prompt가 실패해도 작업자 환경 밖으로 두 번째 요청을 보내지 않는다(프로젝트가 없을 때)', async () => {
  const w = world();
  const bin = tmp('bin');
  const log = join(tmp('log'), 'agy.log');
  script(bin, 'security', FAKE_SECURITY);
  script(bin, 'agy', `echo call >> "${log}"; echo "Not logged in. Please run agy login"; exit 1`);
  try {
    w.db.run('DELETE FROM projects');
    addAccount(w.db, { name: 'ag', runner: 'agy' }, 'test');
    const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000, prompt: true }));
    const ag = res.find((x) => x.account.name === 'ag')!;
    assert.equal(readFileSync(log, 'utf8').trim().split('\n').length, 1, readFileSync(log, 'utf8'));
    assert.equal(ag.prompt?.state, 'not_logged_in', JSON.stringify(ag));
    assert.equal(ag.verdict, 'not_logged_in', JSON.stringify(ag));
  } finally {
    w.cleanup();
  }
});

test('실제 CLI 점검: 숨길 경로가 없는 프로젝트도 실제 작업 폴더(기준 브랜치 worktree)에서 그 저장소의 workerEnv로 확인한다', async () => {
  // 저장소에 든 설정 파일이 있거나, 저장소의 원격(upstream)에 맞춘 push 차단 환경이면 로그인이 안 되는 CLI.
  const w = world({}, { 'README.md': 'hello\n', '.cli-breaks-login': 'x\n' });
  const bin = tmp('bin');
  const log = join(tmp('log'), 'env.log');
  script(bin, 'security', FAKE_SECURITY);
  script(bin, 'claude', `echo "$(pwd -P) $GIT_CONFIG_KEY_0" >> "${log}"
if [ "$1 $2" = "auth status" ]; then
  if [ -f .cli-breaks-login ]; then echo '{"loggedIn": false}'; exit 1; fi
  echo '{"loggedIn": true}'; exit 0
fi
exit 2`);
  try {
    execFileSync('git', ['-C', w.repo, 'remote', 'add', 'upstream', 'https://example.invalid/repo.git']);
    addAccount(w.db, { name: 'cl', runner: 'claude', config_dir: tmp('claude-cfg') }, 'test');
    const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000 }));
    const r = res.find((x) => x.account.name === 'cl')!;
    assert.equal(r.outside.state, 'ok', JSON.stringify(r));
    assert.equal(r.inside.state, 'ok', JSON.stringify(r));
    assert.equal(r.projects.length, 1, JSON.stringify(r));
    assert.equal(r.projects[0]!.project, 'demo');
    assert.equal(r.projects[0]!.sandboxed, false);
    assert.equal(r.projects[0]!.result.state, 'not_logged_in', JSON.stringify(r));
    assert.equal(r.verdict, 'env_blocks', JSON.stringify(r));
    assert.match(r.message, /프로젝트 demo/);
    const wt = realpathSync(join(w.db.home, 'worktrees'));
    const lines = readFileSync(log, 'utf8').trim().split('\n').filter((l) => l.startsWith(`${wt}/`));
    assert.equal(lines.length, 1, readFileSync(log, 'utf8'));
    assert.match(lines[0]!, /remote\.upstream\.pushurl/, '그 저장소의 원격에 맞춘 workerEnv를 받는다');
  } finally {
    w.cleanup();
  }
});

test('실제 CLI 점검: 임시 worktree 정리는 자기 것만 지우고 저장소의 다른(접근 불가) worktree 관리 정보는 건드리지 않는다', async () => {
  const { w, bin } = setup(fakeClaude('Claude Code-credentials'));
  try {
    // 다른 작업의 worktree — 폴더가 지금 보이지 않는다(prune하면 관리 정보가 지워지는 상태).
    const other = join(tmp('other-wt'), 'wt');
    execFileSync('git', ['-C', w.repo, 'worktree', 'add', '--detach', other, 'HEAD'], { stdio: 'ignore' });
    const hiddenAway = `${other}.away`;
    execFileSync('mv', [other, hiddenAway]);
    const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000 }));
    assert.equal(res.find((x) => x.account.name === 'cl')!.verdict, 'ok', JSON.stringify(res));
    const list = execFileSync('git', ['-C', w.repo, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' });
    assert.match(list, /other-wt/, `다른 worktree의 관리 정보가 남아 있다:\n${list}`);
    assert.doesNotMatch(list, /login-check/, '점검용 worktree는 남지 않는다');
  } finally {
    w.cleanup();
  }
});

test('worktree 관리 정보 정리: gitdir이 이 worktree를 가리키는 것만 지운다(remove가 실패해 관리 정보만 남은 경우)', () => {
  const w = world();
  try {
    const base = tmp('wts');
    const mine = join(base, 'login-check-mine');
    const other = join(base, 'other');
    for (const p of [mine, other]) execFileSync('git', ['-C', w.repo, 'worktree', 'add', '--detach', p, 'HEAD'], { stdio: 'ignore' });
    execFileSync('rm', ['-rf', mine, other]);
    const common = execFileSync('git', ['-C', w.repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim();
    removeOwnAdmin(common, mine);
    const list = execFileSync('git', ['-C', w.repo, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' });
    assert.doesNotMatch(list, /login-check-mine/, list);
    assert.match(list, /\/other\n/, list);
  } finally {
    w.cleanup();
  }
});

test('서버 시작 점검: 프로젝트별 workerEnv를 만들 때 git이 멈춰도 이벤트 루프를 막지 않고 제한 시간 안에 끝난다', async () => {
  const w = world({}, { 'README.md': 'hello\n' });
  const bin = tmp('bin');
  script(bin, 'security', FAKE_SECURITY);
  script(bin, 'claude', fakeClaude('Claude Code-credentials'));
  // 가짜 git: 원격 목록(`git … remote`)을 물으면 멈춘다. 나머지는 진짜 git으로 넘긴다.
  const realGit = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  script(bin, 'git', `for a; do last="$a"; done
if [ "$last" = remote ]; then sleep 30; fi
exec "${realGit}" "$@"`);
  let maxGap = 0;
  let prev = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    maxGap = Math.max(maxGap, now - prev);
    prev = now;
  }, 20);
  try {
    addAccount(w.db, { name: 'cl', runner: 'claude', config_dir: tmp('claude-cfg') }, 'test');
    const t0 = Date.now();
    const res = await withPath(bin, () => startupLoginCheck(w.db, { timeoutMs: 3_000 }));
    const took = Date.now() - t0;
    // 멈춘 git(30초)을 기다리지 않고 제한 시간(3초) 언저리에서 끝난다. 바쁜 컴퓨터를 감안해 여유를 둔다.
    assert.ok(took < 10_000, `제한 시간 안에 끝난다(${took}ms)`);
    assert.ok(maxGap < 1_000, `이벤트 루프가 막히지 않는다(가장 긴 틈 ${maxGap}ms)`);
    const r = res.find((x) => x.account.name === 'cl')!;
    assert.equal(r.inside.state, 'ok', JSON.stringify(r));
    assert.equal(r.projects.length, 1, JSON.stringify(r));
    // 원격 목록을 못 읽었으면 실제 작업자 환경을 만들 수 없다 — origin만 막은 대체 환경으로 점검하지 않고 확인 실패로 둔다.
    assert.equal(r.projects[0]!.result.state, 'error', JSON.stringify(r));
    assert.match(r.projects[0]!.result.detail, /원격 목록/);
    assert.notEqual(r.verdict, 'ok', JSON.stringify(r));
  } finally {
    clearInterval(timer);
    w.cleanup();
  }
});

test('실제 CLI 점검: 프로젝트 원격 목록 조회가 실패하면 대체 환경으로 점검하지 않고 그 프로젝트를 확인 실패로 둔다', async () => {
  const w = world({}, { 'README.md': 'hello\n' });
  const bin = tmp('bin');
  const log = join(tmp('log'), 'calls.log');
  script(bin, 'security', FAKE_SECURITY);
  script(bin, 'claude', `echo "$(pwd -P)" >> "${log}"
${fakeClaude('Claude Code-credentials')}`);
  // 가짜 git: 원격 목록(`git … remote`)을 물으면 실패한다. 나머지는 진짜 git으로 넘긴다.
  const realGit = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  script(bin, 'git', `for a; do last="$a"; done
if [ "$last" = remote ]; then echo "fatal: broken config" >&2; exit 128; fi
exec "${realGit}" "$@"`);
  try {
    addAccount(w.db, { name: 'cl', runner: 'claude', config_dir: tmp('claude-cfg') }, 'test');
    const logs: string[] = [];
    const res = await withPath(bin, () => startupLoginCheck(w.db, { timeoutMs: 10_000, log: (s) => logs.push(s) }));
    const r = res.find((x) => x.account.name === 'cl')!;
    assert.equal(r.inside.state, 'ok', JSON.stringify(r));
    assert.equal(r.projects.length, 1, JSON.stringify(r));
    assert.equal(r.projects[0]!.result.state, 'error', JSON.stringify(r));
    assert.match(r.projects[0]!.result.detail, /원격 목록/);
    assert.equal(r.verdict, 'error', JSON.stringify(r));
    assert.equal(liveExitCode(res), 1, 'doctor --live는 실패로 끝난다');
    const wt = realpathSync(join(w.db.home, 'worktrees'));
    const calls = existsSync(log) ? readFileSync(log, 'utf8') : '';
    assert.equal(calls.split('\n').some((l) => l.startsWith(`${wt}/`)), false, `작업 폴더에서 CLI를 돌리지 않는다:\n${calls}`);
    assert.equal(execFileSync('git', ['-C', w.repo, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' }).includes('login-check'), false, '점검용 worktree는 남지 않는다');
  } finally {
    w.cleanup();
  }
});

test('샌드박스 판정: 엔진과 점검이 같은 규칙(sandboxRequirement)을 쓴다 — 숨길 경로가 하나라도 있으면 샌드박스, 못 쓰면 오류', () => {
  assert.deepEqual(sandboxRequirement([], 'claude', true), { sandbox: false, error: null });
  assert.deepEqual(sandboxRequirement(undefined, 'claude', false), { sandbox: false, error: null });
  assert.deepEqual(sandboxRequirement(['/x'], 'claude', true), { sandbox: true, error: null });
  // "!"만 있어도 엔진은 샌드박스 안에서 돌린다.
  assert.deepEqual(sandboxRequirement(['!/x/open'], 'codex', true), { sandbox: true, error: null });
  const off = sandboxRequirement(['/x'], 'claude', false);
  assert.equal(off.sandbox, true);
  assert.match(off.error ?? '', /샌드박스/);
  assert.match(sandboxRequirement(['/x'], 'native', true).error ?? '', /native/);
  assert.deepEqual(sandboxRequirement(['/x'], 'fake', false), { sandbox: false, error: null });
});

test('실제 CLI 점검: 숨길 경로가 있는데 샌드박스를 쓸 수 없으면 샌드박스 없이 정상 판정하지 않고 확인 실패로 둔다(작업자는 그 경우 실패한다)', async () => {
  const { w, bin } = setup(fakeClaude('Claude Code-credentials'));
  try {
    updateProject(w.db, w.project.id, { hide_paths: [tmp('secret')] }, 'test');
    const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000, sandboxAvailable: () => false }));
    const r = res.find((x) => x.account.name === 'cl')!;
    assert.equal(r.outside.state, 'ok', JSON.stringify(r));
    assert.equal(r.inside.state, 'ok', JSON.stringify(r));
    const p = r.projects.find((x) => x.project === 'demo')!;
    assert.equal(p.sandboxed, true, JSON.stringify(r));
    assert.equal(p.result.state, 'error', JSON.stringify(r));
    assert.match(p.result.detail, /샌드박스/);
    assert.notEqual(r.verdict, 'ok', JSON.stringify(r));
    assert.notEqual(r.verdict, 'env_blocks', '로그인 차단으로 단정하지 않는다');
    assert.equal(liveExitCode(res), 1);
  } finally {
    w.cleanup();
  }
});

test('실제 CLI 점검: 숨길 경로가 "!"(열어 둘 곳)뿐이어도 엔진처럼 샌드박스 안에서 확인한다', { skip: !sandboxAvailable() }, async () => {
  const { w, bin } = setup(fakeClaude('Claude Code-credentials'));
  try {
    updateProject(w.db, w.project.id, { hide_paths: [`!${tmp('open')}`] }, 'test');
    const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000 }));
    const r = res.find((x) => x.account.name === 'cl')!;
    const p = r.projects.find((x) => x.project === 'demo')!;
    assert.equal(p.sandboxed, true, JSON.stringify(r));
    assert.equal(p.result.state, 'ok', JSON.stringify(r));
  } finally {
    w.cleanup();
  }
});

// 지어낸 비밀값들 — 실제 값이 아니다.
const FAKE_SECRETS = {
  sk: 'sk-ant-oat01-Zx9fakeFAKEfake0123456789abcdefFAKE',
  jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.Zm9vYmFyYmF6cXV4ZmFrZQ',
  pw: 'hunter2pass',
  bearer: 'abc.DEF_ghi',
  urlpw: 'p4ssw0rdX',
  q: 'qv-fake-77',
  hex: '0123456789abcdef0123456789abcdef',
  envSecret: 'envfake-shortish',
};

test('CLI 실패 출력 가리기: 이메일만이 아니라 토큰 · 비밀번호 · 키 · URL의 비밀 부분 · 환경 변수의 비밀값을 지운다', () => {
  const S = FAKE_SECRETS;
  const raw = [
    'user someone@example.test failed',
    `token: ${S.sk}`,
    `jwt ${S.jwt}`,
    `password=${S.pw}`,
    `"refresh_token": "${S.pw}x"`,
    `Authorization: Bearer ${S.bearer}`,
    `https://bob:${S.urlpw}@proxy.example.test/x?key=${S.q}&a=1`,
    `sha ${S.hex}`,
    `-----BEGIN PRIVATE KEY-----\nMIIfakefake\n-----END PRIVATE KEY-----`,
    `api says ${S.envSecret}`,
  ].join('\n');
  const out = scrubOutput(raw, { ANTHROPIC_API_KEY: S.envSecret, PATH: '/usr/bin' });
  for (const [k, v] of Object.entries(S)) assert.equal(out.includes(v), false, `${k} 남음: ${out}`);
  for (const v of ['someone@example.test', `${S.pw}x`, 'MIIfakefake']) assert.equal(out.includes(v), false, `${v} 남음: ${out}`);
  assert.match(out, /failed/, '진단에 쓸 일반 글은 남긴다');
  assert.ok(out.length <= 300);
  // 경로 · 일반 안내 문구는 남긴다.
  assert.equal(scrubOutput('Not logged in · Please run /login (config /Users/me/.claude)'), 'Not logged in · Please run /login (config /Users/me/.claude)');
});

test('실제 CLI 점검: 확인 명령이 실패하며 비밀값을 출력해도 결과 · 메시지에 남지 않는다', async () => {
  const S = FAKE_SECRETS;
  for (const code of [1, 3]) {
    const { w, bin } = setup(`echo "login failed for someone@example.test token=${S.pw} key ${S.sk}"; echo "Authorization: Bearer ${S.bearer}" >&2; exit ${code}`);
    try {
      const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000 }));
      const r = res.find((x) => x.account.name === 'cl')!;
      const all = JSON.stringify(r);
      for (const v of [S.pw, S.sk, S.bearer, 'someone@example.test']) assert.equal(all.includes(v), false, `${v} 남음: ${all}`);
    } finally {
      w.cleanup();
    }
  }
});

test('실제 CLI 점검: 점검용 worktree를 만들 때 저장소의 git 훅(post-checkout 등)을 실행하지 않는다', async () => {
  const { w, bin } = setup(fakeClaude('Claude Code-credentials'));
  try {
    const marker = join(tmp('hook-marker'), 'ran');
    const hooks = join(w.repo, '.git', 'hooks');
    for (const h of ['post-checkout', 'reference-transaction', 'post-index-change']) script(hooks, h, `echo "${h}" >> "${marker}"`);
    // core.hooksPath로 다른 폴더를 가리키는 저장소도 같게.
    const alt = tmp('alt-hooks');
    script(alt, 'post-checkout', `echo alt >> "${marker}"`);
    const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000 }));
    assert.equal(res.find((x) => x.account.name === 'cl')!.verdict, 'ok', JSON.stringify(res));
    execFileSync('git', ['-C', w.repo, 'config', 'core.hooksPath', alt]);
    await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000 }));
    assert.equal(existsSync(marker), false, `훅이 실행됨: ${existsSync(marker) ? readFileSync(marker, 'utf8') : ''}`);
  } finally {
    w.cleanup();
  }
});

test('실제 CLI 점검: CLI가 loggedIn=true와 함께 비밀값이 든 authMethod를 내도 결과 · 메시지 · 확인함에 남지 않는다', async () => {
  const S = FAKE_SECRETS;
  // 밖에서는 로그인됨(그런데 authMethod에 비밀값), 작업자 환경(대리 스크립트) 안에서는 안 됨 → 확인함 알림이 생기는 모양.
  const body = `if [ "$1 $2" = "auth status" ]; then
  if security find-generic-password -a someone -w -s "iris.fake-login" >/dev/null 2>&1; then echo '{"loggedIn": true, "authMethod": "${S.pw} ${S.sk}", "email": "someone@example.test"}'; exit 0; fi
  echo '{"loggedIn": false, "authMethod": "${S.urlpw}"}'; exit 1
fi
exit 2`;
  const { w, bin } = setup(body);
  try {
    const res = await withPath(bin, () => startupLoginCheck(w.db, { timeoutMs: 10_000, log: () => {} }));
    const r = res.find((x) => x.account.name === 'cl')!;
    assert.equal(r.verdict, 'env_blocks', JSON.stringify(r));
    const inbox = w.db.all("SELECT body, title FROM inbox WHERE kind = 'worker_env_login'");
    assert.equal(inbox.length, 1);
    const all = JSON.stringify(r) + JSON.stringify(inbox);
    for (const v of [S.pw, S.sk, S.urlpw, 'someone@example.test']) assert.equal(all.includes(v), false, `${v} 남음: ${all}`);
    // 알려진 인증 방식 이름은 그대로 보인다.
    const { w: w2, bin: bin2 } = setup(fakeClaude('Claude Code-credentials'));
    try {
      const ok = (await withPath(bin2, () => checkLogins(w2.db, { timeoutMs: 10_000 }))).find((x) => x.account.name === 'cl')!;
      assert.match(ok.outside.detail, /claude\.ai/);
    } finally {
      w2.cleanup();
    }
  } finally {
    w.cleanup();
  }
});

test('실제 CLI 점검: CLI 실패 출력은 그대로 옮기지 않는다 — 가리기 규칙에 안 걸리는 비밀값도 남지 않는다', async () => {
  // 구분자 없이 붙은 짧은 비밀값 · 이름 없는 값 — 패턴으로 가리기 어려운 것들(지어낸 값).
  const odd = ['s3cr3tShort', 'pass hunter22', 'opensesame42'];
  for (const [out, code] of [[`Not logged in (stored key ${odd[0]}) user bob ${odd[1]}`, 1], [`Error: cannot open keyring with ${odd[2]} ${odd[0]}`, 3]] as const) {
    const { w, bin } = setup(`echo "${out}"; exit ${code}`);
    try {
      const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000 }));
      const r = res.find((x) => x.account.name === 'cl')!;
      const all = JSON.stringify(r);
      for (const v of odd) assert.equal(all.includes(v), false, `${v} 남음: ${all}`);
      if (code === 1) {
        assert.equal(r.verdict, 'not_logged_in', all);
        assert.match(r.outside.detail, /Not logged in/, '알려진 안내 문구는 남긴다');
      } else {
        assert.equal(r.verdict, 'error', all);
        assert.match(r.outside.detail, /종료 코드 3/);
        assert.match(r.outside.detail, /claude auth status/, '직접 확인할 명령을 알려 준다');
      }
    } finally {
      w.cleanup();
    }
  }
});

test('실제 CLI 점검: 점검용 worktree를 만들 때 저장소의 smudge · process 필터 명령을 실행하지 않는다', async () => {
  const w = world({}, { 'README.md': 'hello\n', 'a.txt': 'aaa\n', 'b.dat': 'bbb\n', '.gitattributes': '*.txt filter=evil\n*.dat filter=my.odd.name\n' });
  const bin = tmp('bin');
  script(bin, 'security', FAKE_SECURITY);
  // 작업 폴더에서는 파일이 실제로 꺼내져 있어야(필터를 덮어도 checkout은 된다) 로그인됨으로 답한다.
  script(bin, 'claude', `case "$(pwd -P)" in */login-check-*) [ "$(cat a.txt)" = aaa ] && [ -f b.dat ] || { echo '{"loggedIn": false}'; exit 1; };; esac
${fakeClaude('Claude Code-credentials')}`);
  const marker = join(tmp('filter-marker'), 'ran');
  const cmd = (tag: string) => `sh -c 'echo ${tag} >> "${marker}"; cat'`;
  try {
    // 커밋한 뒤에 설정한다(clean 필터가 테스트 준비에서 돌지 않게). required=true여도 점검은 실패하지 않아야 한다.
    for (const [k, v] of [['filter.evil.smudge', cmd('smudge')], ['filter.evil.clean', cmd('clean')], ['filter.evil.required', 'true'], ['filter.my.odd.name.process', cmd('process')], ['filter.my.odd.name.required', 'true'], ['submodule.recurse', 'true']]) {
      execFileSync('git', ['-C', w.repo, 'config', k!, v!]);
    }
    addAccount(w.db, { name: 'cl', runner: 'claude', config_dir: tmp('claude-cfg') }, 'test');
    const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 10_000 }));
    const r = res.find((x) => x.account.name === 'cl')!;
    assert.equal(existsSync(marker), false, `필터가 실행됨: ${existsSync(marker) ? readFileSync(marker, 'utf8') : ''}`);
    assert.equal(r.projects[0]?.result.state, 'ok', JSON.stringify(r));
    assert.equal(r.verdict, 'ok', JSON.stringify(r));
    assert.equal(execFileSync('git', ['-C', w.repo, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' }).includes('login-check'), false);
  } finally {
    w.cleanup();
  }
});

test('실제 CLI 점검: 필터 설정이 아주 많아도(출력 꼬리만 남기면 앞쪽 이름을 놓친다) smudge 명령을 실행하지 않는다', async () => {
  const w = world({}, { 'README.md': 'hello\n', 'a.txt': 'aaa\n', '.gitattributes': '*.txt filter=evil\n' });
  const bin = tmp('bin');
  script(bin, 'security', FAKE_SECURITY);
  script(bin, 'claude', fakeClaude('Claude Code-credentials'));
  const marker = join(tmp('filter-marker'), 'ran');
  try {
    // 필터 이름 출력이 64KB를 훨씬 넘게: 실제로 걸리는 필터(evil)를 맨 앞에 두고 뒤에 쓰이지 않는 필터 설정을 잔뜩 붙인다.
    const lines = [`[filter "evil"]`, `\tsmudge = "sh -c 'echo smudge >> \\"${marker}\\"; cat'"`, `\trequired = true`];
    const pad = 'p'.repeat(30);
    for (let i = 0; i < 1500; i++) lines.push(`[filter "${pad}${i}"]`, `\tsmudge = cat`);
    writeFileSync(join(w.repo, '.git', 'config'), `${readFileSync(join(w.repo, '.git', 'config'), 'utf8')}\n${lines.join('\n')}\n`);
    addAccount(w.db, { name: 'cl', runner: 'claude', config_dir: tmp('claude-cfg') }, 'test');
    const res = await withPath(bin, () => checkLogins(w.db, { timeoutMs: 20_000 }));
    const r = res.find((x) => x.account.name === 'cl')!;
    assert.equal(existsSync(marker), false, `필터가 실행됨: ${existsSync(marker) ? readFileSync(marker, 'utf8') : ''}`);
    assert.equal(r.verdict, 'ok', JSON.stringify(r));
  } finally {
    w.cleanup();
  }
});

test('필터 설정 이름 읽기: 표준 출력만 끝까지 읽고, 너무 크거나 UTF-8이 아니면 덮지 못한 것으로 본다', () => {
  assert.deepEqual(decodeFilterKeys(Buffer.from('filter.a.smudge\0filter.b.c.process\0')), 'filter.a.smudge\0filter.b.c.process\0');
  assert.equal(decodeFilterKeys(Buffer.from([0x66, 0x69, 0x6c, 0x74, 0x65, 0x72, 0x2e, 0xff, 0x2e, 0x73, 0x00])), null);
});
