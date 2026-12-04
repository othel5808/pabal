// 실제 실행기(claude · codex)로 돈 실행도 지시문을 `${log_path}.prompt.txt`로 남기는지(가려서), `iris task logs --prompt`로 보이는지.
// 진짜 CLI 대신 대역 스크립트를 PATH 앞에 둔다(test/runners.test.ts와 같은 방식). 대역은 받은 표준 입력을 STUB_OUT에 남긴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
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
