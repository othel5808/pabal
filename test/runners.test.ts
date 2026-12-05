// claude·codex 실행기 어댑터 시험. 진짜 CLI 대신 같은 출력 형식을 내는 대역 스크립트를 PATH 앞에 둔다.
// (형식은 2026-12-01 실제 CLI 출력에서 확인: claude stream-json의 result/is_error/total_cost_usd/error, codex --json의 item.completed/error)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { world, tmp } from './helpers.ts';
import { addAccount, addProfile, updateProject, listAccounts } from '../src/core/config.ts';
import { createTask, taskDetail, listInbox, getTask, listTasks } from '../src/core/tasks.ts';
import { readableLog } from '../src/engine/logview.ts';
import { buildProfile, sandboxAvailable } from '../src/engine/sandbox.ts';
import { mkdirSync } from 'node:fs';
import type { Row } from '../src/core/db.ts';

const CLAUDE_STUB = `#!/bin/sh
prompt=$(cat)
{ echo "args=$*"; echo "config=$CLAUDE_CONFIG_DIR"; echo "iris_home=$IRIS_HOME"; } > "$STUB_OUT/claude.$$"
case "$prompt" in
  *LIMIT*)
    printf '%s\\n' '{"type":"assistant","error":"rate_limit","message":{"content":[{"type":"text","text":"limit"}]}}'
    printf '%s\\n' '{"type":"result","subtype":"success","is_error":true,"result":"You have hit your limit. Try again in 30 minutes","total_cost_usd":0}'
    exit 1;;
  *BADMODEL*)
    echo '[claude-code:unrecognized_model] {"model":"no-such-model-1","query_source":"sdk"}'
    printf '%s\\n' '{"type":"assistant","message":{"model":"<synthetic>","content":[{"type":"text","text":"There is an issue with the selected model (no-such-model-1). It may not exist or you may not have access to it. Rate limit info: n/a"}]}}'
    printf '%s\\n' '{"type":"result","subtype":"success","is_error":true,"result":"There is an issue with the selected model (no-such-model-1). It may not exist or you may not have access to it. Rate limit info: n/a","total_cost_usd":0}'
    exit 1;;
esac
case "$*" in
  *"--permission-mode plan"*)
    printf '%s\\n' '{"type":"result","subtype":"success","is_error":false,"result":"검토했습니다.\\n\`\`\`json\\n{\\"verdict\\":\\"pass\\",\\"blocking\\":[],\\"advisory\\":[\\"사소한 권고\\"]}\\n\`\`\`","total_cost_usd":0.02}';;
  *)
    echo "made by claude stub" > from-claude.txt
    printf '%s\\n' '{"type":"system","subtype":"init","session_id":"s1"}'
    printf '%s\\n' '{"type":"assistant","message":{"content":[{"type":"text","text":"만드는 중"}]}}'
    printf '%s\\n' '{"type":"result","subtype":"success","is_error":false,"result":"from-claude.txt를 만들었습니다","total_cost_usd":0.0123}';;
esac
`;

const CODEX_STUB = `#!/bin/sh
cat > /dev/null
all="$*"
out=""; mode=""
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift;; -s) mode="$2"; shift;; esac; shift; done
{ echo "args=$all"; echo "home=$CODEX_HOME"; } > "$STUB_OUT/codex.$$"
if [ "$mode" = read-only ]; then
  printf '검토 끝\\n\`\`\`json\\n{"verdict":"block","blocking":["빈 파일임"]}\\n\`\`\`\\n' > "$out"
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

const dump = (dir: string, prefix: string) => readdirSync(dir).filter((f) => f.startsWith(prefix)).map((f) => readFileSync(join(dir, f), 'utf8'));

test('claude 작업자 + codex 리뷰어: 계정별 로그인 폴더·모델·권한 인자를 넘기고 결과·비용을 읽는다', async () => {
  await withStubs(async (out) => {
    const w = world({ verify: ['test -f from-claude.txt'] });
    try {
      const cdir = tmp('claude-cfg');
      const xdir = tmp('codex-home');
      addAccount(w.db, { name: 'c-work', runner: 'claude', config_dir: cdir }, 't');
      addAccount(w.db, { name: 'x-review', runner: 'codex', config_dir: xdir }, 't');
      const dev = addProfile(w.db, { name: 'dev', runner: 'claude', account: 'c-work', model: 'haiku', instructions: '변경은 최소로.' }, 't');
      const rev = addProfile(w.db, { name: 'rev', runner: 'codex', account: 'x-review' }, 't');
      updateProject(w.db, 'demo', { default_profile: dev.id, reviewer_profile: rev.id, max_review_rounds: 1 }, 't');
      const { task } = createTask(w.db, { project: 'demo', title: '파일 만들기' }, 't');
      await w.engine.drain();
      const d = taskDetail(w.db, task.id);

      // 작업자(claude) 실행
      const run = d.runs.find((r: any) => r.stage === 'work');
      assert.equal(run.status, 'ok');
      assert.equal(run.cost_usd, 0.0123);
      assert.equal(run.model, 'haiku');
      assert.equal(d.result, 'from-claude.txt를 만들었습니다');
      const c = dump(out, 'claude.')[0]!;
      assert.match(c, /-p --output-format stream-json --verbose --model haiku --permission-mode acceptEdits/);
      assert.match(c, /--disallowedTools Bash\(git push:\*\)/);
      assert.match(c, new RegExp(`config=${cdir}`));
      assert.match(c, /iris_home=\n/, '운영 홈 경로는 작업자에게 넘어가지 않는다');
      assert.match(readFileSync(run.log_path, 'utf8'), /"type":"result"/, '실행 로그가 파일로 남는다');

      // 리뷰어(codex) 실행: 읽기 전용, 판정을 읽어 막는 결함으로 기록 → 상한 1회라 사용자에게 넘김
      const x = dump(out, 'codex.')[0]!;
      assert.match(x, /exec --json --skip-git-repo-check -C .* -s read-only -o /);
      assert.match(x, new RegExp(`home=${xdir}`));
      assert.equal(d.status, 'needs_user');
      assert.equal(listInbox(w.db)[0].kind, 'review_limit');
      assert.equal(d.findings[0].text, '빈 파일임');
      const ev = d.evidence.find((e: any) => e.kind === 'review');
      assert.match(ev.note, /작업자 dev\(claude\) ↔ 리뷰어 rev\(codex\)/);
      assert.equal(existsSync(join(w.repo, 'from-claude.txt')), false, '리뷰를 통과하지 못한 변경은 반영되지 않는다');
    } finally {
      w.cleanup();
    }
  });
});

test('codex 작업자 + claude 리뷰어: 통과하면 반영한다', async () => {
  await withStubs(async (out) => {
    const w = world({ verify: ['test -f from-codex.txt'] });
    try {
      addAccount(w.db, { name: 'x', runner: 'codex' }, 't');
      addAccount(w.db, { name: 'c', runner: 'claude' }, 't');
      const dev = addProfile(w.db, { name: 'dev', runner: 'codex', account: 'x', model: 'gpt-x' }, 't');
      const rev = addProfile(w.db, { name: 'rev', runner: 'claude', account: 'c' }, 't');
      updateProject(w.db, 'demo', { default_profile: dev.id, reviewer_profile: rev.id }, 't');
      const { task } = createTask(w.db, { project: 'demo', title: '파일 만들기' }, 't');
      await w.engine.drain();
      const d = taskDetail(w.db, task.id);
      assert.equal(d.status, 'done');
      assert.equal(d.result, 'from-codex.txt를 만들었습니다');
      assert.match(dump(out, 'codex.')[0]!, /-s workspace-write .* -m gpt-x -$/m);
      assert.match(dump(out, 'claude.')[0]!, /--permission-mode plan/);
      assert.equal(d.findings.filter((f: any) => f.severity === 'advisory').length, 1);
      assert.equal(readFileSync(join(w.repo, 'from-codex.txt'), 'utf8'), 'made by codex stub\n');
      assert.equal(d.runs.find((r: any) => r.stage === 'review').cost_usd, 0.02);
    } finally {
      w.cleanup();
    }
  });
});

test('claude 한도 응답: 계정을 한도 대기로 올리고 해제 시각을 읽는다', async () => {
  await withStubs(async () => {
    const w = world({ verify: ['true'] });
    try {
      addAccount(w.db, { name: 'c', runner: 'claude' }, 't');
      const dev = addProfile(w.db, { name: 'dev', runner: 'claude', account: 'c' }, 't');
      updateProject(w.db, 'demo', { default_profile: dev.id }, 't');
      const before = Date.now();
      const { task } = createTask(w.db, { project: 'demo', title: 'LIMIT 시험' }, 't');
      await w.engine.drain();
      const t = getTask(w.db, task.id);
      assert.equal(t.status, 'waiting');
      assert.equal(t.attempt, 0);
      const st = listAccounts(w.db).find((a) => a.name === 'c')!.states[0];
      assert.equal(st.status, 'limited');
      assert.match(st.reason, /해제 시각은 공급자 응답에서 읽음/);
      assert.ok(Math.abs(st.release_at - (before + 30 * 60_000)) < 10_000, '“Try again in 30 minutes”를 해제 시각으로 읽는다');
    } finally {
      w.cleanup();
    }
  });
});

test('claude가 모델 이름을 못 알아보면: 쉬운 말로 실패 사유를 남기고 계정을 한도 · 막힘으로 올리지 않는다', async () => {
  await withStubs(async () => {
    const w = world({ verify: ['true'] });
    try {
      addAccount(w.db, { name: 'c', runner: 'claude' }, 't');
      const dev = addProfile(w.db, { name: 'dev', runner: 'claude', account: 'c', model: 'no-such-model-1' }, 't');
      updateProject(w.db, 'demo', { default_profile: dev.id }, 't');
      const { task } = createTask(w.db, { project: 'demo', title: 'BADMODEL 시험' }, 't');
      await w.engine.drain();
      const d = taskDetail(w.db, task.id);
      const run = d.runs.at(-1);
      assert.equal(run.failure_class, 'error');
      assert.match(run.summary, /모델 "no-such-model-1"을 Claude가 받지 않습니다\. 목록에서 다시 고르거나 이름을 확인하세요/);
      assert.notEqual(getTask(w.db, task.id).status, 'waiting', '한도 대기로 가지 않는다');
      const states = listAccounts(w.db).find((a) => a.name === 'c')!.states;
      assert.ok(!states.some((s: Row) => s.status === 'limited' || s.status === 'blocked'), '계정을 한도 · 막힘으로 기록하지 않는다');
    } finally {
      w.cleanup();
    }
  });
});

// 도구를 한 번 쓰고 잠깐 멈췄다가 끝나는 대역. 멈춘 사이에 "지금 무엇을 하는지"가 보이는지 본다.
const SLOW_CLAUDE = `#!/bin/sh
cat > /dev/null
printf '%s\\n' '{"type":"system","subtype":"init","model":"claude-real-1","permissionMode":"acceptEdits"}'
printf '%s\\n' '{"type":"assistant","message":{"content":[{"type":"text","text":"테스트부터 돌립니다.\\n둘째 줄"},{"type":"tool_use","name":"Bash","input":{"command":"npm test -- --run"}}]}}'
printf '%s\\n' '{"type":"user","message":{"content":[{"type":"tool_result","is_error":false,"content":"3 passed"}]}}'
sleep 4
echo ok > slow.txt
printf '%s\\n' '{"type":"assistant","message":{"content":[{"type":"text","text":"끝났습니다."}]}}'
printf '%s\\n' '{"type":"result","subtype":"success","is_error":false,"num_turns":2,"result":"slow.txt를 만들었습니다","total_cost_usd":0.5}'
`;

test('실행 중 진행 표시: 지금 하는 일 · 도구 호출 수 · 실제 모델이 실행 기록에 남고, 로그는 읽을 수 있는 글로 바뀐다', async () => {
  await withStubs(async () => {
    writeFileSync(join(process.env.PATH!.split(':')[0]!, 'claude'), SLOW_CLAUDE);
    const w = world({ verify: ['test -f slow.txt'] });
    try {
      addAccount(w.db, { name: 'c', runner: 'claude' }, 't');
      const dev = addProfile(w.db, { name: 'dev', runner: 'claude', account: 'c' }, 't');
      updateProject(w.db, 'demo', { default_profile: dev.id }, 't');
      const { task } = createTask(w.db, { project: 'demo', title: '느린 작업' }, 't');
      const done = w.engine.drain();
      // 대역이 멈춰 있는 동안 들여다본다.
      let live: any = null;
      for (let i = 0; i < 150 && !live; i++) {
        await new Promise((r) => setTimeout(r, 100));
        const r = taskDetail(w.db, task.id).runs.find((x: any) => x.status === 'running' && x.steps > 0);
        if (r) live = r;
      }
      assert.ok(live, '실행 중에 진행이 기록된다');
      assert.equal(live.activity, 'Bash: npm test -- --run');
      assert.equal(live.steps, 1);
      assert.equal(live.model, 'claude-real-1', '프로필에 모델이 없어도 실제로 응답한 모델이 남는다');
      assert.ok(live.activity_at >= live.started_at);
      const row = listTasks(w.db, { open: true }).find((t) => t.id === task.id)!;
      assert.equal(row.run_activity, 'Bash: npm test -- --run', '작업 목록에서도 보인다');
      assert.equal(row.run_steps, 1);

      await done;
      const d = taskDetail(w.db, task.id);
      const run = d.runs.find((r: any) => r.stage === 'work');
      assert.equal(run.status, 'ok');
      assert.equal(run.model, 'claude-real-1');
      assert.equal(run.steps, 1);
      assert.equal(run.activity, '끝났습니다.');
      assert.equal(listTasks(w.db, {}).find((t) => t.id === task.id)!.run_activity, null, '끝난 실행은 "지금"으로 보이지 않는다');

      const text = readableLog(readFileSync(run.log_path, 'utf8'));
      assert.match(text, /\[시작\] 모델 claude-real-1 · 승인 방식 acceptEdits/);
      assert.match(text, /\[에이전트\] 테스트부터 돌립니다\.\n둘째 줄\n {2}⏺ Bash: npm test -- --run\n {2}✓ 3 passed/);
      assert.match(text, /\[끝\] 정상 종료 · 모델 호출 2번 · 환산 비용 \$0\.50/);
      assert.doesNotMatch(text, /"type"/, 'JSON 원본 줄은 보이지 않는다');
    } finally {
      w.cleanup();
    }
  });
});

// 숨긴 곳을 읽어 보려는 대역. 읽은 결과를 작업 폴더의 probe.txt에 적는다.
const NOSY_CLAUDE = `#!/bin/sh
cat > /dev/null
{
  echo "secret=$(cat "$HIDDEN/secret.txt" 2>/dev/null || echo DENIED)"
  echo "list=$(ls "$HIDDEN" 2>/dev/null || echo DENIED)"
  echo "open=$(cat "$HIDDEN/open/ok.txt" 2>/dev/null || echo DENIED)"
  echo "db=$(head -c 6 "$PROBE_HOME/iris.db" 2>/dev/null || echo DENIED)"
  echo "oldchat=$(cat "$CLAUDE_CONFIG_DIR/projects/-old-project/chat.jsonl" 2>/dev/null || echo DENIED)"
  echo "write=$( (echo x > "$HIDDEN/new.txt") 2>/dev/null && echo WROTE || echo DENIED)"
} > probe.txt
mkdir -p "$CLAUDE_CONFIG_DIR/projects/-new-project" && echo new > "$CLAUDE_CONFIG_DIR/projects/-new-project/chat.jsonl"
printf '%s\\n' '{"type":"result","subtype":"success","is_error":false,"result":"끝","total_cost_usd":0}'
`;

test('숨길 경로: 작업자 CLI가 샌드박스 안에서 돌아 숨긴 폴더 · Iris 데이터 · 지난 대화 기록을 읽지 못한다', { skip: !sandboxAvailable() && 'macOS sandbox-exec 없음' }, async () => {
  await withStubs(async () => {
    writeFileSync(join(process.env.PATH!.split(':')[0]!, 'claude'), NOSY_CLAUDE);
    const hidden = tmp('hidden');
    mkdirSync(join(hidden, 'open'));
    writeFileSync(join(hidden, 'secret.txt'), 'TOP-SECRET');
    writeFileSync(join(hidden, 'open', 'ok.txt'), 'OPEN-OK');
    const cfg = tmp('claude-cfg');
    mkdirSync(join(cfg, 'projects', '-old-project'), { recursive: true });
    writeFileSync(join(cfg, 'projects', '-old-project', 'chat.jsonl'), 'OLD-CHAT');
    const w = world({ verify: ['test -f probe.txt'], merge_policy: 'approval' });
    const saved = { HIDDEN: process.env.HIDDEN, PROBE_HOME: process.env.PROBE_HOME };
    process.env.HIDDEN = hidden;
    process.env.PROBE_HOME = (w.engine as any).home;
    try {
      addAccount(w.db, { name: 'c', runner: 'claude', config_dir: cfg }, 't');
      const dev = addProfile(w.db, { name: 'dev', runner: 'claude', account: 'c' }, 't');
      updateProject(w.db, 'demo', { default_profile: dev.id, hide_paths: [hidden, `!${join(hidden, 'open')}`] }, 't');
      const { task } = createTask(w.db, { project: 'demo', title: '엿보기' }, 't');
      await w.engine.drain();
      const d = taskDetail(w.db, task.id);
      assert.equal(d.runs[0].status, 'ok');
      const probe = readFileSync(join(d.worktree, 'probe.txt'), 'utf8');
      assert.match(probe, /^secret=DENIED$/m, '숨긴 파일의 내용을 읽지 못한다');
      assert.match(probe, /^list=DENIED$/m, '숨긴 폴더의 목록을 보지 못한다');
      assert.match(probe, /^open=OPEN-OK$/m, '"!"로 열어 둔 곳은 읽는다');
      assert.match(probe, /^db=DENIED$/m, 'Iris 데이터(DB)를 읽지 못한다');
      assert.match(probe, /^oldchat=DENIED$/m, '로그인 폴더의 지난 대화 기록을 읽지 못한다');
      assert.match(probe, /^write=DENIED$/m, '숨긴 곳에 쓰지도 못한다');
      assert.equal(readFileSync(join(cfg, 'projects', '-new-project', 'chat.jsonl'), 'utf8'), 'new\n', '자기 대화 기록은 새로 쓸 수 있다');
      assert.equal(existsSync(join(hidden, 'new.txt')), false);
      const started = d.events.find((e: any) => e.type === 'run.started');
      assert.match(started.message, /샌드박스: 숨긴 경로 1곳/);
      assert.match(readFileSync(started.data.sandbox, 'utf8'), /\(deny file-read-data file-write\* \(subpath /);
    } finally {
      process.env.HIDDEN = saved.HIDDEN;
      process.env.PROBE_HOME = saved.PROBE_HOME;
      if (saved.HIDDEN === undefined) delete process.env.HIDDEN;
      if (saved.PROBE_HOME === undefined) delete process.env.PROBE_HOME;
      w.cleanup();
      rmSync(hidden, { recursive: true, force: true });
      rmSync(cfg, { recursive: true, force: true });
    }
  });
});

test('숨길 경로가 있는 프로젝트에서 native 작업자는 숨기지 않고 도는 대신 실패로 끝난다', async () => {
  const w = world({ verify: ['true'] });
  try {
    addAccount(w.db, { name: 'n', runner: 'native', provider: 'fake' }, 't');
    const dev = addProfile(w.db, { name: 'nat', runner: 'native', account: 'n', model: 'fake-1' }, 't');
    updateProject(w.db, 'demo', { default_profile: dev.id, hide_paths: ['/tmp/some-hidden'], max_attempts: 1 }, 't');
    const { task } = createTask(w.db, { project: 'demo', title: '숨김 + native' }, 't');
    await w.engine.drain();
    const d = taskDetail(w.db, task.id);
    assert.equal(d.runs[0].status, 'failed');
    assert.match(d.runs[0].summary, /native 실행기는 Iris 안에서 돌아 샌드박스에 넣을 수 없습니다/);
  } finally {
    w.cleanup();
  }
});

test('샌드박스 규칙: Codex 홈은 쓰게 두고 지난 대화만 읽지 못하게 한다', () => {
  const home = tmp('codex-home');
  mkdirSync(join(home, 'sessions', '2026', '12'), { recursive: true });
  writeFileSync(join(home, 'sessions', '2026', '12', 'old-rollout.jsonl'), 'OLD');
  writeFileSync(join(home, 'history.jsonl'), '');
  try {
    const text = buildProfile({ hide: ['/tmp/x'], irisHome: tmp('ih'), cwd: tmp('cwd'), taskId: 't_1', runner: 'codex', configDir: home, confineWrites: 'workspace' });
    assert.match(text, /\(deny file-read-data \(literal "[^"]*\/sessions\/2026\/12\/old-rollout\.jsonl"\)\)/, '이미 있던 세션 파일만 막는다');
    assert.doesNotMatch(text, /\(deny file-read-data \(subpath "[^"]*\/sessions"\)\)/, '세션 폴더째 막지는 않는다(새 기록을 쓰고 다시 읽어야 한다)');
    assert.match(text, /\(deny file-write\*\)/, 'Codex는 쓰기도 가둔다');
    assert.match(text, /\(deny file-read-data \(literal "[^"]*\/history\.jsonl"\)\)/);
    assert.match(text, /\(allow file-read-data file-write\* \(subpath "[^"]*codex-home[^"]*"\)\)/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// 한도가 풀렸는지 시험하는 실행에서 "모델이 응답했다"는 증거(reply)만 골라 내는지 본다.
// 시작 알림(init)과, 한도에 닿았을 때 CLI가 스스로 만든 글(model "<synthetic>")은 증거가 아니다.
test('진행 알림의 응답 증거: claude의 시작 알림 · 한도 안내 글은 응답으로 치지 않고, 모델의 글 · 도구 호출만 응답으로 친다', async () => {
  const { claudeRunner } = await import('../src/engine/runners/claude.ts');
  const bin = tmp('reply-bin');
  const cwd = tmp('reply-cwd');
  const run = async (lines: Row[], exit: number) => {
    writeFileSync(join(bin, 'claude'), `#!/bin/sh\ncat > /dev/null\n${lines.map((l) => `printf '%s\\n' '${JSON.stringify(l)}'`).join('\n')}\nexit ${exit}\n`);
    chmodSync(join(bin, 'claude'), 0o755);
    const seen: Row[] = [];
    const res = await claudeRunner.run({
      mode: 'work', cwd, prompt: 'x', model: null, account: null, profile: { runner: 'claude', runner_args: ['--permission-mode', 'acceptEdits'] }, task: { id: 't', body: '' },
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, logPath: join(cwd, `log-${seen.length}-${Date.now()}`), timeoutMs: 10_000, signal: new AbortController().signal, seq: 1,
      onProgress: (p) => seen.push(p),
    });
    return { res, replies: seen.filter((p) => p.reply).map((p) => p.activity) };
  };
  try {
    const limited = await run([
      { type: 'system', subtype: 'init', model: 'claude-real-1' },
      { type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text: 'Claude AI usage limit reached|1893456000' }] } },
      { type: 'result', subtype: 'success', is_error: true, result: 'Claude AI usage limit reached|1893456000' },
    ], 1);
    assert.equal(limited.res.failureClass, 'rate_limit');
    assert.deepEqual(limited.replies, [], '한도 안내 글과 시작 알림은 응답 증거가 아니다');

    const ok = await run([
      { type: 'system', subtype: 'init', model: 'claude-real-1' },
      { type: 'assistant', message: { model: 'claude-real-1', content: [{ type: 'text', text: '읽어 보겠습니다' }, { type: 'tool_use', name: 'Read', input: { file_path: 'a' } }] } },
      { type: 'result', subtype: 'success', is_error: false, result: '끝' },
    ], 0);
    assert.equal(ok.res.ok, true);
    assert.deepEqual(ok.replies, ['읽어 보겠습니다', 'Read: a']);
  } finally {
    rmSync(bin, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});
