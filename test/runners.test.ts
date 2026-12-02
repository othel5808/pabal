// claude·codex 실행기 어댑터 시험. 진짜 CLI 대신 같은 출력 형식을 내는 대역 스크립트를 PATH 앞에 둔다.
// (형식은 2026-12-01 실제 CLI 출력에서 확인: claude stream-json의 result/is_error/total_cost_usd/error, codex --json의 item.completed/error)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { world, tmp } from './helpers.ts';
import { addAccount, addProfile, updateProject, listAccounts } from '../src/core/config.ts';
import { createTask, taskDetail, listInbox, getTask } from '../src/core/tasks.ts';

const CLAUDE_STUB = `#!/bin/sh
prompt=$(cat)
{ echo "args=$*"; echo "config=$CLAUDE_CONFIG_DIR"; echo "iris_home=$IRIS_HOME"; } > "$STUB_OUT/claude.$$"
case "$prompt" in
  *LIMIT*)
    printf '%s\\n' '{"type":"assistant","error":"rate_limit","message":{"content":[{"type":"text","text":"limit"}]}}'
    printf '%s\\n' '{"type":"result","subtype":"success","is_error":true,"result":"You have hit your limit. Try again in 30 minutes","total_cost_usd":0}'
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
