// 실제 실행기(claude · codex)로 돈 실행도 지시문을 `${log_path}.prompt.txt`로 남기는지(가려서), `iris task logs --prompt`로 보이는지.
// 진짜 CLI 대신 대역 스크립트를 PATH 앞에 둔다(test/runners.test.ts와 같은 방식). 대역은 받은 표준 입력을 STUB_OUT에 남긴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { world, tmp } from './helpers.ts';
import { addAccount, addProfile, updateProject } from '../src/core/config.ts';
import { addComment, createTask, taskDetail } from '../src/core/tasks.ts';
import { redactSecrets, SECRET_RE } from '../src/core/util.ts';
import { looksSecret } from '../src/agent/websearch.ts';

const CLAUDE_STUB = `#!/bin/sh
prompt=$(cat)
printf '%s' "$prompt" > "$STUB_OUT/claude-in.$$"
case "$*" in
  *"--permission-mode plan"*)
    printf '%s\\n' '{"type":"result","subtype":"success","is_error":false,"result":"검토했습니다.\\n\`\`\`json\\n{\\"verdict\\":\\"pass\\",\\"blocking\\":[],\\"advisory\\":[]}\\n\`\`\`","total_cost_usd":0.01}';;
  *)
    echo "made by claude stub" > from-claude.txt
    printf '%s\\n' '{"type":"result","subtype":"success","is_error":false,"result":"from-claude.txt를 만들었습니다","total_cost_usd":0.01}';;
esac
`;

const CODEX_STUB = `#!/bin/sh
cat > "$STUB_OUT/codex-in.$$"
out=""; mode=""
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift;; -s) mode="$2"; shift;; esac; shift; done
if [ "$mode" = read-only ]; then
  printf '검토 끝\\n\`\`\`json\\n{"verdict":"pass","blocking":[]}\\n\`\`\`\\n' > "$out"
else
  echo "made by codex stub" > from-codex.txt
  echo "from-codex.txt를 만들었습니다" > "$out"
fi
printf '%s\\n' '{"type":"thread.started","thread_id":"th1"}' '{"type":"item.completed","item":{"type":"agent_message","text":"끝"}}' '{"type":"turn.completed"}'
`;

function withStubs<T>(fn: (out: string) => Promise<T>): Promise<T> {
  const bin = tmp('stubs');
  const out = tmp('stubout');
  writeFileSync(join(bin, 'claude'), CLAUDE_STUB);
  writeFileSync(join(bin, 'codex'), CODEX_STUB);
  chmodSync(join(bin, 'claude'), 0o755);
  chmodSync(join(bin, 'codex'), 0o755);
  const saved = { PATH: process.env.PATH, STUB_OUT: process.env.STUB_OUT };
  process.env.PATH = `${bin}:${saved.PATH}`;
  process.env.STUB_OUT = out;
  return fn(out).finally(() => {
    process.env.PATH = saved.PATH;
    if (saved.STUB_OUT === undefined) delete process.env.STUB_OUT;
    else process.env.STUB_OUT = saved.STUB_OUT;
    rmSync(bin, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  });
}

const inputs = (dir: string, prefix: string) => readdirSync(dir).filter((f) => f.startsWith(prefix)).map((f) => readFileSync(join(dir, f), 'utf8'));
const promptFile = (run: any) => `${run.log_path}.prompt.txt`;

function cli(home: string, args: string[]): Promise<{ code: number; out: string }> {
  const bin = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', bin, ...args, '--home', home], { env: { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  return new Promise((res) => child.on('close', (code) => res({ code: code ?? -1, out })));
}

// 지어낸 값이다(실제 키가 아니다).
const FAKE_KEY = 'sk-ant-api03-FAKEFAKEFAKEFAKEFAKEFAKE0123456789';

test('claude 작업자 + codex 리뷰어: 실행마다 지시문 파일이 남고(소유자만 읽기), 사용자 추가 지시가 실리고, 비밀값은 파일에서만 가린다', async () => {
  await withStubs(async (out) => {
    const w = world({ verify: ['test -f from-claude.txt'] });
    try {
      addAccount(w.db, { name: 'c', runner: 'claude' }, 't');
      addAccount(w.db, { name: 'x', runner: 'codex' }, 't');
      const dev = addProfile(w.db, { name: 'dev', runner: 'claude', account: 'c' }, 't');
      const rev = addProfile(w.db, { name: 'rev', runner: 'codex', account: 'x' }, 't');
      updateProject(w.db, 'demo', { default_profile: dev.id, reviewer_profile: rev.id }, 't');
      const { task } = createTask(w.db, { project: 'demo', title: '파일 만들기', body: `파일을 만든다. 키는 ${FAKE_KEY} 이다.` }, 't');
      addComment(w.db, task.id, '파일 이름은 from-claude.txt로', 'user');
      await w.engine.drain();
      const d = taskDetail(w.db, task.id);
      assert.equal(d.status, 'done');

      const work = d.runs.find((r: any) => r.stage === 'work');
      const review = d.runs.find((r: any) => r.stage === 'review');
      assert.ok(existsSync(promptFile(work)), '작업 실행(claude)의 지시문 파일');
      assert.ok(existsSync(promptFile(review)), '리뷰 실행(codex)의 지시문 파일');
      assert.equal(statSync(promptFile(work)).mode & 0o777, 0o600);
      assert.equal(statSync(promptFile(review)).mode & 0o777, 0o600);

      const wp = readFileSync(promptFile(work), 'utf8');
      assert.match(wp, /## 작업 규칙/);
      assert.match(wp, /## 사용자 추가 지시\n- 파일 이름은 from-claude.txt로/);
      assert.match(readFileSync(promptFile(review), 'utf8'), /## 변경 내용/);

      // 가림: 파일에는 표시와 첫 줄 안내, 원래 값은 없다.
      assert.equal(wp.includes(FAKE_KEY), false, '지시문 파일에 원래 비밀값이 없다');
      assert.match(wp, /«가림»/);
      assert.match(wp.split('\n')[0]!, /^비밀값으로 보이는 1곳을 가림/);
      // 실행기가 받은 지시문은 가리지 않는다.
      const got = inputs(out, 'claude-in.')[0]!;
      assert.ok(got.includes(FAKE_KEY), '대역 claude가 받은 표준 입력에는 원래 값이 그대로 있다');
      assert.equal(got.includes('«가림»'), false);
      // 가린 곳 말고는 받은 글과 같다.
      assert.equal(wp.split('\n').slice(1).join('\n'), got.replace(FAKE_KEY, '«가림»'));
      // 리뷰 지시문에도 작업 본문이 실리므로 같은 값이 가려진다. codex가 받은 입력에는 원래 값이 있다.
      const rp = readFileSync(promptFile(review), 'utf8');
      const rgot = inputs(out, 'codex-in.')[0]!;
      assert.ok(rgot.includes(FAKE_KEY));
      assert.equal(rp, `비밀값으로 보이는 1곳을 가림\n${rgot.replace(FAKE_KEY, '«가림»')}`);
    } finally {
      w.cleanup();
    }
  });
});

test('codex 작업자 + claude 리뷰어도 지시문 파일이 남는다', async () => {
  await withStubs(async () => {
    const w = world({ verify: ['test -f from-codex.txt'] });
    try {
      addAccount(w.db, { name: 'x', runner: 'codex' }, 't');
      addAccount(w.db, { name: 'c', runner: 'claude' }, 't');
      const dev = addProfile(w.db, { name: 'dev', runner: 'codex', account: 'x' }, 't');
      const rev = addProfile(w.db, { name: 'rev', runner: 'claude', account: 'c' }, 't');
      updateProject(w.db, 'demo', { default_profile: dev.id, reviewer_profile: rev.id }, 't');
      const { task } = createTask(w.db, { project: 'demo', title: '파일 만들기' }, 't');
      await w.engine.drain();
      const d = taskDetail(w.db, task.id);
      assert.equal(d.status, 'done');
      assert.match(readFileSync(promptFile(d.runs.find((r: any) => r.stage === 'work')), 'utf8'), /## 작업 규칙/);
      assert.match(readFileSync(promptFile(d.runs.find((r: any) => r.stage === 'review')), 'utf8'), /## 변경 내용/);
    } finally {
      w.cleanup();
    }
  });
});

test('iris task logs --prompt: 지시문 파일을 찍고, 없는 실행에는 안내 한 줄', async () => {
  await withStubs(async () => {
    const w = world({ verify: ['test -f from-claude.txt'] });
    try {
      addAccount(w.db, { name: 'c', runner: 'claude' }, 't');
      const dev = addProfile(w.db, { name: 'dev', runner: 'claude', account: 'c' }, 't');
      updateProject(w.db, 'demo', { default_profile: dev.id }, 't');
      const { task } = createTask(w.db, { project: 'demo', title: '파일 만들기' }, 't');
      await w.engine.drain();
      const run = taskDetail(w.db, task.id).runs.find((r: any) => r.stage === 'work');
      const body = readFileSync(promptFile(run), 'utf8');

      let r = await cli(w.db.home, ['task', 'logs', task.id, '--run', run.id, '--prompt']);
      assert.equal(r.code, 0, r.out);
      const lines = r.out.split('\n');
      assert.equal(lines[0], `# ${run.id} · 작업 · ${run.status} · ${run.log_path}`);
      assert.equal(lines.slice(1).join('\n').replace(/\n$/, ''), body.replace(/\n$/, ''));

      // 이 고침 전의 실행처럼 파일이 없으면 안내 한 줄.
      unlinkSync(promptFile(run));
      r = await cli(w.db.home, ['task', 'logs', task.id, '--prompt']);
      assert.equal(r.code, 0, r.out);
      assert.deepEqual(r.out.trimEnd().split('\n'), [`# ${run.id} · 작업 · ${run.status} · ${run.log_path}`, '이 실행은 지시문을 남기지 않았습니다']);

      // 지시문 파일이 줄바꿈 없이 끝나도 출력은 줄바꿈 하나로 끝난다(다음 셸 프롬프트가 새 줄에서 시작한다).
      const head = `# ${run.id} · 작업 · ${run.status} · ${run.log_path}`;
      writeFileSync(promptFile(run), '첫 줄\n끝 줄');
      r = await cli(w.db.home, ['task', 'logs', task.id, '--run', run.id, '--prompt']);
      assert.equal(r.code, 0, r.out);
      assert.equal(r.out, `${head}\n첫 줄\n끝 줄\n`);
      assert.equal(readFileSync(promptFile(run), 'utf8'), '첫 줄\n끝 줄', '파일 내용은 그대로다');
      // 이미 줄바꿈으로 끝나면 더하지 않는다.
      writeFileSync(promptFile(run), '첫 줄\n끝 줄\n');
      r = await cli(w.db.home, ['task', 'logs', task.id, '--run', run.id, '--prompt']);
      assert.equal(r.out, `${head}\n첫 줄\n끝 줄\n`);
    } finally {
      w.cleanup();
    }
  });
});

test('redactSecrets: 접두어가 있는 키 · 개인 키 머리 · 이름=값의 값을 가리고, 긴 해시는 두며, 웹 검색 무늬는 그대로다', () => {
  const r = redactSecrets(`a ${FAKE_KEY} b\nghp_${'A'.repeat(36)}\npassword: hunter22x\n-----BEGIN RSA PRIVATE KEY-----`);
  assert.equal(r.count, 4);
  assert.equal(r.text, 'a «가림» b\n«가림»\npassword: «가림»\n«가림»');
  // diff의 해시 · 잠금 파일 integrity 같은 긴 글자열은 가리지 않는다.
  const hash = 'sha512-' + 'Ab9+/'.repeat(18) + '==';
  assert.deepEqual(redactSecrets(`"integrity": "${hash}"\n${'0123456789abcdef'.repeat(4)}`), { text: `"integrity": "${hash}"\n${'0123456789abcdef'.repeat(4)}`, count: 0 });
  // 웹 검색 쪽은 옮긴 무늬를 그대로 쓴다(넓은 무늬 포함).
  assert.equal(looksSecret('0123456789abcdef'.repeat(4)), true);
  assert.equal(looksSecret(FAKE_KEY), true);
  assert.equal(looksSecret('평범한 검색어'), false);
  assert.ok(SECRET_RE instanceof RegExp);
});

// 지어낸 개인 키 블록(실제 키가 아니다). 본문 줄은 64자를 넘지 않게 — 긴 글자열 무늬에 기대지 않는다.
const PEM_BODY = ['MIIEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE', 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaGlqa2xtbm9wcXJzdHV2', 'd3h5ejAxMjM0NTY3ODk='];

test('redactSecrets: 개인 키 블록은 머리부터 끝 줄까지 통째로 가린다(diff 꼴 · 끝 줄이 잘린 경우도)', () => {
  const plain = `앞\n-----BEGIN RSA PRIVATE KEY-----\n${PEM_BODY.join('\n')}\n-----END RSA PRIVATE KEY-----\n뒤`;
  assert.deepEqual(redactSecrets(plain), { text: '앞\n«가림»\n뒤', count: 1 });
  // 리뷰 지시문의 diff: 줄마다 + 가 붙는다.
  const diff = `+++ b/key.pem\n@@ -0,0 +1,5 @@\n+-----BEGIN PRIVATE KEY-----\n${PEM_BODY.map((l) => `+${l}`).join('\n')}\n+-----END PRIVATE KEY-----\n 다음 줄`;
  const r = redactSecrets(diff);
  assert.equal(r.count, 1);
  for (const l of PEM_BODY) assert.equal(r.text.includes(l), false, `본문 줄이 남지 않는다: ${l}`);
  assert.match(r.text, /^\+\+\+ b\/key\.pem\n@@ -0,0 \+1,5 @@\n\+«가림»\n 다음 줄$/);
  // 끝 줄이 없으면(잘린 diff) 머리 뒤에 이어지는 키 본문 줄까지 가리고, 그 뒤 글은 둔다.
  const cut = `-----BEGIN EC PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\n${PEM_BODY.join('\n')}\n\n이어지는 글`;
  const c = redactSecrets(cut);
  for (const l of PEM_BODY) assert.equal(c.text.includes(l), false);
  assert.equal(c.text, '«가림»\n\n이어지는 글');
});

test('redactSecrets: JSON 문자열 안(줄바꿈이 \\n 글자) · 들여쓴(YAML) · 암호화 머리글이 있는 개인 키도 본문까지 가린다', () => {
  const json = `{"private_key": "-----BEGIN PRIVATE KEY-----\\n${PEM_BODY.join('\\n')}\\n-----END PRIVATE KEY-----\\n", "x": 1}`;
  assert.deepEqual(redactSecrets(json), { text: '{"private_key": "«가림»\\n", "x": 1}', count: 1 });
  const yaml = `key: |\n  -----BEGIN OPENSSH PRIVATE KEY-----\n  ${PEM_BODY.join('\n  ')}\n  -----END OPENSSH PRIVATE KEY-----\nnext: 1`;
  assert.deepEqual(redactSecrets(yaml), { text: 'key: |\n  «가림»\nnext: 1', count: 1 });
  const enc = `+-----BEGIN RSA PRIVATE KEY-----\n+Proc-Type: 4,ENCRYPTED\n+DEK-Info: AES-128-CBC,ABCDEF\n+\n${PEM_BODY.map((l) => `+${l}`).join('\n')}\n+-----END RSA PRIVATE KEY-----\n ctx`;
  assert.deepEqual(redactSecrets(enc), { text: '+«가림»\n ctx', count: 1 });
  // 끝 줄이 잘린 JSON · 들여쓴 글도 본문이 남지 않는다.
  for (const cut of [`"-----BEGIN PRIVATE KEY-----\\n${PEM_BODY.join('\\n')}`, `  -----BEGIN PRIVATE KEY-----\n  ${PEM_BODY.join('\n  ')}\n그 뒤`]) {
    const r = redactSecrets(cut);
    for (const l of PEM_BODY) assert.equal(r.text.includes(l), false, `${JSON.stringify(cut.slice(0, 20))}에 본문이 남지 않는다`);
  }
  assert.ok(redactSecrets(`  -----BEGIN PRIVATE KEY-----\n  ${PEM_BODY.join('\n  ')}\n그 뒤`).text.endsWith('\n그 뒤'));
});

test('shell 실행기: 명령은 원문을 받고, 기록 파일은 실행 중에도 끝난 뒤에도 가려져 있으며, 원문 입력 파일은 남지 않는다', async () => {
  const out = tmp('shellout');
  const w = world({ verify: ['true'] });
  try {
    // 명령이 도는 동안 IRIS_PROMPT_FILE과 기록 파일(같은 폴더의 .prompt.txt)을 복사해 둔다.
    const cmd = `cat "$IRIS_PROMPT_FILE" > "${out}/input"; echo "$IRIS_PROMPT_FILE" > "${out}/input-path"; cat > "${out}/stdin"; ls "$(dirname "$IRIS_PROMPT_FILE")" > "${out}/ls"; for f in "$(dirname "$IRIS_PROMPT_FILE")"/*.prompt.txt; do cat "$f" > "${out}/record-during"; done; echo 1 > a.txt`;
    const { account } = addAccount(w.db, { name: 'sh', runner: 'shell', command: cmd }, 't');
    const p = addProfile(w.db, { name: 'sh', runner: 'shell', account: account.id }, 't');
    const { task } = createTask(w.db, { project: 'demo', title: '셸', body: `키는 ${FAKE_KEY}`, profile: p.id }, 't');
    await w.engine.drain();
    const d = taskDetail(w.db, task.id);
    assert.equal(d.status, 'done');
    const run = d.runs.find((r: any) => r.stage === 'work');
    assert.ok(readFileSync(join(out, 'input'), 'utf8').includes(FAKE_KEY), 'IRIS_PROMPT_FILE에는 원문');
    assert.ok(readFileSync(join(out, 'stdin'), 'utf8').includes(FAKE_KEY), '표준 입력에는 원문');
    assert.notEqual(readFileSync(join(out, 'input-path'), 'utf8').trim(), promptFile(run), 'IRIS_PROMPT_FILE은 기록 파일이 아니다');
    const during = readFileSync(join(out, 'record-during'), 'utf8');
    assert.equal(during.includes(FAKE_KEY), false, '실행 중의 기록 파일에도 원문이 없다');
    assert.match(during, /^비밀값으로 보이는 1곳을 가림\n/);
    const after = readFileSync(promptFile(run), 'utf8');
    assert.equal(after, during);
    assert.equal(statSync(promptFile(run)).mode & 0o777, 0o600);
    assert.equal(existsSync(readFileSync(join(out, 'input-path'), 'utf8').trim()), false, '원문 입력 파일은 실행이 끝나면 지운다');
  } finally {
    w.cleanup();
    rmSync(out, { recursive: true, force: true });
  }
});

test('엔진이 실행 도중 강제로 꺼져 원문 입력 파일이 남으면, 다시 뜰 때 지운다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const { task } = createTask(w.db, { project: 'demo', title: 't', body: '<fake>{"work":[{}]}</fake>' }, 'test');
    const log = join(w.db.home, 'logs', task.id, 'work-1.log');
    mkdirSync(dirname(log), { recursive: true });
    writeFileSync(`${log}.input.txt`, `원문 ${FAKE_KEY}`);
    writeFileSync(`${log}.prompt.txt`, '가린 기록');
    w.db.run("UPDATE tasks SET status = 'running' WHERE id = ?", task.id);
    w.db.run("INSERT INTO runs (id, task_id, stage, attempt, status, started_at, pid, log_path) VALUES ('run_killed', ?, 'work', 1, 'running', ?, 999999, ?)", task.id, Date.now(), log);
    w.engine.start();
    assert.equal(existsSync(`${log}.input.txt`), false);
    assert.equal(readFileSync(`${log}.prompt.txt`, 'utf8'), '가린 기록');
  } finally {
    await w.engine.stop();
    w.cleanup();
  }
});
