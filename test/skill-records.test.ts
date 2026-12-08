// 스킬 자동 정리 1/4 — 스킬의 출처 · 쓰임 기록(src/core/skill-records.ts).
// 출처는 지금 폴더의 파일과 묶어 판정한다(이름만으로 정하지 않는다). 쓰임은 Iris가 이미 받는 출력에서 "확인한 읽기"만 센다.
// 임시 홈만 쓴다. 운영 데이터 홈의 스킬은 쓰지 않는다. 네트워크에 나가지 않는다(마켓 설치는 이 컴퓨터의 폴더에서).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, world, fake } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { openDb } from '../src/core/db.ts';
import { emit } from '../src/core/events.ts';
import { applyInboxEffect } from '../src/core/effects.ts';
import { writePendingSkill } from '../src/agent/skills.ts';
import { installSkill, removeSkill } from '../src/skills/hub.ts';
import { skillUsage } from '../src/core/usage.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createSession, enqueueTurn } from '../src/core/sessions.ts';
import { createTask } from '../src/core/tasks.ts';
import { SessionRunner } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import {
  getSkillRecord, listSkillRecords, noteSkillUsed, skillOrigin, skillReadFromTool, skillReadsFromCommand, skillReadsFromLog,
} from '../src/core/skill-records.ts';

const BODY = '# 절차\n1. 테스트를 돌린다\n2. 결과를 보고한다\n3. 끝났는지는 로그로 확인한다\n';

function putSkill(home: string, name: string, body = BODY, sub = ''): string {
  const dir = join(home, 'skills', sub, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} 할 때 쓴다\n---\n\n${body}`);
  return dir;
}

/** 에이전트가 save_skill로 제안한 스킬을 사용자가 확인함에서 승인한 것과 같은 길. */
function approve(db: ReturnType<typeof openDb>, name: string, body = BODY): void {
  writePendingSkill(db.home, name, `${name} 할 때 쓴다`, body);
  applyInboxEffect(db, { id: 'i', kind: 'skill_proposal', payload: { name } }, 'approve', undefined, 'user:test');
}

// ───────────────────────── 출처 ─────────────────────────

test('출처: 승인한 에이전트 스킬은 agent(내용 지문과 함께), 마켓 설치는 market, 손으로 넣은 스킬은 unknown', async () => {
  const home = tmp('home');
  const db = openDb(home);
  try {
    approve(db, 'release-check');
    const rec = getSkillRecord(db, 'release-check')!;
    assert.equal(rec.origin, 'agent');
    assert.match(String(rec.content_hash), /^[0-9a-f]{64}$/, 'SKILL.md의 sha256 지문을 남긴다');
    assert.ok(rec.created_at > 0);
    assert.equal(skillOrigin(db, 'release-check'), 'agent');

    putSkill(home, 'hand-made');
    assert.equal(skillOrigin(db, 'hand-made'), 'unknown', '기록이 없으면 대상 아님');

    const src = tmp('src');
    writeFileSync(join(src, 'SKILL.md'), `---\nname: from-market\ndescription: 마켓에서 온 것\n---\n\n${BODY}`);
    const r = await installSkill(home, src, { hermesHome: null, db });
    assert.equal(r.installed, true, r.message);
    assert.equal(getSkillRecord(db, 'from-market')!.origin, 'market');
    assert.equal(skillOrigin(db, 'from-market'), 'market');

    // 지운 스킬은 기록도 지운다.
    removeSkill(home, 'from-market', 'user', db);
    assert.equal(getSkillRecord(db, 'from-market'), undefined);
    assert.equal(skillOrigin(db, 'from-market'), 'unknown');

    // 같은 이름의 사용자(손으로 넣은) 스킬 폴더에 승인이 덮어써도 출처를 바꾸지 않는다.
    approve(db, 'hand-made');
    assert.equal(skillOrigin(db, 'hand-made'), 'unknown');
    assert.notEqual(getSkillRecord(db, 'hand-made')?.origin, 'agent');
  } finally {
    db.close();
  }
});

test('이름 재사용: 지운 에이전트 스킬 자리에 넣은 사용자 스킬은 unknown, 마켓이 들어오면 market, 바뀐 SKILL.md는 unknown, 다시 승인하면 agent', async () => {
  const home = tmp('home');
  const db = openDb(home);
  try {
    approve(db, 'deploy');
    assert.equal(skillOrigin(db, 'deploy'), 'agent');
    rmSync(join(home, 'skills', 'deploy'), { recursive: true, force: true });
    assert.equal(skillOrigin(db, 'deploy'), 'unknown', '파일이 없으면 unknown');
    putSkill(home, 'deploy', '# 사용자가 쓴 다른 절차\n1. 손으로 올린다\n2. 확인한다\n');
    assert.equal(skillOrigin(db, 'deploy'), 'unknown', '이름만 같은 다른 스킬');

    const src = tmp('src');
    writeFileSync(join(src, 'SKILL.md'), `---\nname: deploy\ndescription: 마켓 deploy\n---\n\n${BODY}`);
    const r = await installSkill(home, src, { hermesHome: null, db, force: true });
    assert.equal(r.installed, true, r.message);
    assert.equal(skillOrigin(db, 'deploy'), 'market', '마켓이 이긴다');

    // 다른 이름: 기록은 agent인데 SKILL.md가 바뀜 → unknown → 같은 이름으로 다시 승인 → agent.
    approve(db, 'tidy');
    const file = join(home, 'skills', 'tidy', 'SKILL.md');
    writeFileSync(file, `${readFileSync(file, 'utf8')}\n4. 사람이 덧붙인 줄\n`);
    assert.equal(skillOrigin(db, 'tidy'), 'unknown');
    approve(db, 'tidy', `${BODY}4. 에이전트가 고친 줄\n`);
    assert.equal(skillOrigin(db, 'tidy'), 'agent', '다시 승인받으면 그 승인이 지문을 새로 남긴다');
  } finally {
    db.close();
  }
});

test('옛 DB를 올리면: skill.saved 사건에 이름이 있어도 unknown, 마켓 증거가 있으면 market, load_skill 기록으로 쓰임 수를 채우고 옛 데이터는 그대로 읽힌다', () => {
  const home = tmp('home');
  let db = openDb(home);
  const top = db.get<{ v: number }>('SELECT max(v) AS v FROM schema_version')!.v;
  // 이 기능 전의 DB: 새 표(와 그 뒤 마이그레이션의 들어오는 웹훅 표 · 그 바꾼 때 · 길 칸 — 표째 지운다, 예약 운영 칸, 대화의 본 때 칸, 작업 세움 칸)가 없고 버전이 여섯 낮다.
  db.raw.exec('ALTER TABLE projects DROP COLUMN shared_files; ALTER TABLE tasks DROP COLUMN pause_seq; ALTER TABLE tasks DROP COLUMN pause');
  db.raw.exec('ALTER TABLE schedules DROP COLUMN once; ALTER TABLE schedules DROP COLUMN run_at; ALTER TABLE schedules DROP COLUMN fail_streak; ALTER TABLE schedules DROP COLUMN auto_stopped_at; ALTER TABLE schedules DROP COLUMN last_fail_reason');
  db.raw.exec('DROP TABLE inbound_webhook_deliveries; DROP TABLE inbound_webhooks');
  db.raw.exec('ALTER TABLE sessions DROP COLUMN seen_at');
  db.raw.exec('DROP TABLE skill_records; DROP TABLE skill_use_scopes');
  db.run('DELETE FROM schema_version WHERE v >= ?', top - 6);
  putSkill(home, 'old-agent');
  const mk = putSkill(home, 'old-market');
  writeFileSync(join(mk, '.iris-source.json'), JSON.stringify({ identifier: 'x/y/old-market', source: 'github' }));
  emit(db, { type: 'skill.saved', actor: 'user:test', message: '스킬 저장: old-agent', data: { name: 'old-agent', dir: join(home, 'skills', 'old-agent') } });
  db.raw.exec('PRAGMA foreign_keys = OFF');
  const ins = (detail: string, outcome: string, at: number) => db.run("INSERT INTO tool_calls (session_id, tool, kind, outcome, detail, created_at) VALUES ('s_old', 'load_skill', 'read', ?, ?, ?)", outcome, detail, at);
  ins('old-agent', 'ok', 1000);
  ins('old-agent', 'ok', 3000);
  ins('old-agent', 'error', 4000);
  ins('old-market', 'ok', 2000);
  // 프로젝트가 있는 대화의 load_skill은 그때 같은 이름의 프로젝트 스킬을 읽었을 수 있다 — 전역 쓰임으로 확인되지 않아 채우지 않는다.
  db.run("INSERT INTO tool_calls (session_id, project_id, tool, kind, outcome, detail, created_at) VALUES ('s_proj', 'p_old', 'load_skill', 'read', 'ok', 'old-agent', 5000)");
  db.run("INSERT INTO tool_calls (session_id, project_id, tool, kind, outcome, detail, created_at) VALUES ('s_proj', 'p_old', 'load_skill', 'read', 'ok', 'proj-only', 6000)");
  db.close();

  db = openDb(home);
  try {
    assert.equal(db.get<{ v: number }>('SELECT max(v) AS v FROM schema_version')!.v, top);
    const recs = Object.fromEntries(listSkillRecords(db).map((r) => [r.name, r]));
    assert.equal(recs['old-agent'].origin, 'unknown', '예전 skill.saved는 내용 지문이 없어 agent의 근거로 쓰지 않는다');
    assert.equal(recs['old-market'].origin, 'market');
    assert.deepEqual([recs['old-agent'].use_count, recs['old-agent'].last_used_at], [2, 3000], '성공한 load_skill만 · 프로젝트 대화의 기록은 빼고');
    assert.equal(recs['proj-only'], undefined, '프로젝트 대화에서만 불린 이름은 기록을 만들지 않는다');
    assert.deepEqual([recs['old-market'].use_count, recs['old-market'].last_used_at], [1, 2000]);
    assert.equal(skillOrigin(db, 'old-agent'), 'unknown');
    assert.equal(skillOrigin(db, 'old-market'), 'market');
    // 기존 집계(skillUsage)와 옛 사건은 그대로다.
    assert.deepEqual(skillUsage(db).get('old-agent'), { loads: 3, last: 5000 });
    assert.equal(db.get<{ n: number }>("SELECT count(*) AS n FROM events WHERE type = 'skill.saved'")!.n, 1);
  } finally {
    db.close();
  }
});

test('쓰임: 같은 범위(한 턴 · 한 실행) 안에서는 한 번만 센다', () => {
  const home = tmp('home');
  const db = openDb(home);
  try {
    putSkill(home, 'alpha');
    noteSkillUsed(db, 'alpha', { at: 10, scope: 'turn:a' });
    noteSkillUsed(db, 'alpha', { at: 20, scope: 'turn:a' });
    noteSkillUsed(db, 'alpha', { at: 30, scope: 'run:b' });
    const r = getSkillRecord(db, 'alpha')!;
    assert.deepEqual([r.use_count, r.last_used_at], [2, 30]);
    // 범위가 섞여 와도(턴 A → 턴 B → 턴 A) 범위마다 한 번.
    putSkill(home, 'beta');
    noteSkillUsed(db, 'beta', { at: 10, scope: 'turn:A' });
    noteSkillUsed(db, 'beta', { at: 20, scope: 'turn:B' });
    noteSkillUsed(db, 'beta', { at: 30, scope: 'turn:A' });
    noteSkillUsed(db, 'beta', { at: 40, scope: 'turn:B' });
    assert.equal(getSkillRecord(db, 'beta')!.use_count, 2);
  } finally {
    db.close();
  }
});

// ───────────────────────── 셸 · 도구 판정 ─────────────────────────

function shellWorld() {
  const user = tmp('user');
  const home = join(user, '.iris');
  const dir = putSkill(home, 'alpha');
  putSkill(home, 'beta', BODY, 'devops');
  const file = join(dir, 'SKILL.md');
  const reads = (cmd: string) => skillReadsFromCommand(cmd, home, user);
  return { user, home, dir, file, reads };
}

test('셸 판정 — 센다: 본문을 출력하는 읽기 명령이 글자 그대로의 스킬 파일 경로를 읽을 때', () => {
  const { file, home, reads } = shellWorld();
  assert.deepEqual(reads(`cat ${file}`), ['alpha']);
  assert.deepEqual(reads(`sed -n '1,80p' ${file}`), ['alpha']);
  assert.deepEqual(reads('head -n 50 ~/.iris/skills/alpha/SKILL.md'), ['alpha']);
  assert.deepEqual(reads('cat "$HOME/.iris/skills/alpha/SKILL.md"'), ['alpha']);
  assert.deepEqual(reads('tail ${HOME}/.iris/skills/devops/beta/SKILL.md'), ['beta'], '분류 폴더 안의 스킬');
  assert.deepEqual(reads(`cd /tmp && cat ${file}`), ['alpha']);
  assert.deepEqual(reads(`true; cat ${file}`), ['alpha'], '마지막 토막');
  assert.deepEqual(reads(`cat ${file} && echo done`), ['alpha'], '뒤가 && 뿐이면 전체 성공이 읽기의 성공이다');
  assert.deepEqual(reads(`bash -lc 'cat ${file}'`), ['alpha'], 'Codex 꼴 감싼 명령');
  assert.deepEqual(reads(`/bin/zsh -lc "nl ${file} 2>/dev/null"`), ['alpha'], '오류 출력만 돌린 것은 센다');
  assert.deepEqual(reads(`cat ${join(home, 'skills', 'alpha', 'references', 'x.md')}`), ['alpha'], '스킬 폴더의 딸린 파일 — 읽기가 성공했는지는 결과(종료 코드 · 오류 결과)로 따로 본다');
});

test('셸 판정 — 세지 않는다(성공해도): 경로가 들어 있기만 한 명령, 출력을 돌린 것, 목록 밖 명령', () => {
  const { file, reads } = shellWorld();
  for (const cmd of [`echo ${file}`, `printf '%s' ${file}`, `ls ${file}`, `test -f ${file}`, `cat ${file} > /tmp/x`, `cat ${file} >> /tmp/x`, `cat ${file} | head`, `grep foo ${file}`, `sed 's/a/b/' ${file}`]) {
    assert.deepEqual(reads(cmd), [], cmd);
  }
});

test('셸 판정 — 세지 않는다(전체 성공으로 읽기 토막의 실행 · 성공을 확인할 수 없음)', () => {
  const { file, reads } = shellWorld();
  for (const cmd of [
    `false && cat ${file} || true`, `cat ${file} || true`, `cat ${file}; true`, `cat ${file} & wait`, `false || cat ${file}`,
    `cat ${file} || echo 없음 && true`, `bash -lc 'false && cat ${file} || true'`, `bash -lc 'cat ${file}' || true`,
  ]) {
    assert.deepEqual(reads(cmd), [], cmd);
  }
});

test('셸 판정 — 세지 않는다(확인할 수 없는 경로 — 요구 조정: 실제로 읽혔어도 세지 않는 것으로 정함): 변수 · 명령 치환 · 글로브', () => {
  const { dir, file, home, reads } = shellWorld();
  assert.deepEqual(reads(`D=${dir}; cat "$D/SKILL.md"`), []);
  assert.deepEqual(reads(`cat $(echo ${file})`), []);
  assert.deepEqual(reads(`cat \`echo ${file}\``), []);
  assert.deepEqual(reads(`cat ${home}/skills/*/SKILL.md`), []);
});

test('셸 판정 — 스킬 폴더 밖 · 숨은 폴더(제안 대기 · 마켓 기록) · 없는 스킬은 세지 않는다', () => {
  const { home, reads } = shellWorld();
  mkdirSync(join(home, 'skills', '.pending', 'gamma'), { recursive: true });
  writeFileSync(join(home, 'skills', '.pending', 'gamma', 'SKILL.md'), 'x');
  assert.deepEqual(reads(`cat ${join(home, 'skills', '.pending', 'gamma', 'SKILL.md')}`), []);
  assert.deepEqual(reads(`cat ${join(home, 'skills', 'nope', 'SKILL.md')}`), []);
  assert.deepEqual(reads(`cat ${join(home, 'iris.db')}`), []);
  assert.deepEqual(reads(`cat ${join(home, 'skills', 'alpha', '..', '..', 'iris.db')}`), []);
});

test('도구 판정: Read의 file_path, Bash의 command(같은 셸 규칙)', () => {
  const { file, home, user } = shellWorld();
  assert.deepEqual(skillReadFromTool('Read', { file_path: file }, home, user), ['alpha']);
  assert.deepEqual(skillReadFromTool('Read', { file_path: '/etc/hosts' }, home, user), []);
  assert.deepEqual(skillReadFromTool('Bash', { command: `cat ${file}` }, home, user), ['alpha']);
  assert.deepEqual(skillReadFromTool('Bash', { command: `echo ${file}` }, home, user), []);
  assert.deepEqual(skillReadFromTool('Write', { file_path: file }, home, user), [], '쓰기는 읽기가 아니다');
  assert.deepEqual(skillReadFromTool('Bash', { command: `cat ${file}`, run_in_background: true }, home, user), [], '뒤로 돌린 셸은 결과에 본문이 없다');
});

test('로그 판정: Claude Code는 짝이 되는 결과가 오류가 아닐 때, Codex는 종료 코드 0일 때만. 한 로그 안에서는 한 번', () => {
  const { file, home, user } = shellWorld();
  const beta = join(home, 'skills', 'devops', 'beta', 'SKILL.md');
  const log = [
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: file } }, { type: 'tool_use', id: 'r2', name: 'Read', input: { file_path: beta } }] } }),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'r1', content: '...' }, { type: 'tool_result', tool_use_id: 'r2', content: 'EACCES', is_error: true }] } }),
    JSON.stringify({ type: 'item.completed', item: { id: 'c1', type: 'command_execution', command: `/bin/zsh -lc 'cat ${beta}'`, exit_code: 1 } }),
    JSON.stringify({ type: 'item.completed', item: { id: 'c2', type: 'command_execution', command: `/bin/zsh -lc 'cat ${file}'`, exit_code: 0 } }),
  ].join('\n');
  assert.deepEqual(skillReadsFromLog(log, home, user), ['alpha']);
  const codexOk = JSON.stringify({ type: 'item.completed', item: { id: 'c3', type: 'command_execution', command: `bash -lc 'head -n 20 ${beta}'`, exit_code: 0 } });
  assert.deepEqual(skillReadsFromLog(codexOk, home, user), ['beta']);
});

// ───────────────────────── 쓰임: native 대화 ─────────────────────────

test('쓰임(native 대화): load_skill 성공만 늘고, 실패는 세지 않으며, 한 턴 안의 되풀이는 한 번. 프로젝트 스킬은 대상 아님', async () => {
  const w = world({ verify: [] });
  const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: 'auto' }, 't');
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  const settle = async () => {
    const end = Date.now() + 8000;
    while (!(runner.active.size === 0 && w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n === 0)) {
      if (Date.now() > end) throw new Error('조건이 충족되지 않음(시간 초과)');
      runner.tick();
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  try {
    putSkill(w.db.home, 'alpha');
    const proj = join(w.repo, '.iris', 'skills', 'local-only');
    mkdirSync(proj, { recursive: true });
    writeFileSync(join(proj, 'SKILL.md'), `---\nname: local-only\ndescription: 프로젝트 스킬\n---\n\n${BODY}`);
    setFakeScript(acc.id, [
      { tools: [{ name: 'load_skill', input: { name: 'alpha' } }, { name: 'load_skill', input: { name: 'missing' } }, { name: 'load_skill', input: { name: 'alpha' } }, { name: 'load_skill', input: { name: 'local-only' } }] },
      { text: '끝' },
      { tools: [{ name: 'load_skill', input: { name: 'alpha' } }] },
      { text: '또 끝' },
    ]);
    const s = createSession(w.db, { profile: prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(w.db, s.id, '첫 요청', 'user:test');
    await settle();
    assert.equal(getSkillRecord(w.db, 'alpha')!.use_count, 1, '한 턴 안의 되풀이는 한 번');
    assert.equal(getSkillRecord(w.db, 'missing'), undefined, '읽기가 실패한 호출은 세지 않는다');
    assert.equal(getSkillRecord(w.db, 'local-only'), undefined, '프로젝트 스킬은 대상 아님');
    enqueueTurn(w.db, s.id, '둘째 요청', 'user:test');
    await settle();
    assert.equal(getSkillRecord(w.db, 'alpha')!.use_count, 2);
    assert.deepEqual(skillUsage(w.db).get('alpha')?.loads, 3, '기존 집계(load_skill 호출 수)는 그대로');
  } finally {
    for (const ac of runner.active.values()) ac.abort();
    w.cleanup();
  }
});

// ───────────────────────── 쓰임: CLI 실행기 대화 ─────────────────────────

const STUB = `#!/bin/sh
d=$(dirname "$0"); me=$(basename "$0")
n=$(cat "$d/$me.n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$d/$me.n"
cat > /dev/null
[ -f "$d/$me.out.$n" ] && cat "$d/$me.out.$n"
exit 0
`;
const CLAUDE_STUB = `#!/bin/sh
d=$(dirname "$0"); me=$(basename "$0")
n=$(cat "$d/$me.n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$d/$me.n"
IFS= read -r first
[ -f "$d/$me.out.$n" ] && cat "$d/$me.out.$n"
cat > /dev/null
exit 0
`;

function cliWorld() {
  const w = world({ verify: [] });
  const bin = tmp('bin');
  writeFileSync(join(bin, 'claude'), CLAUDE_STUB);
  writeFileSync(join(bin, 'codex'), STUB);
  chmodSync(join(bin, 'claude'), 0o755);
  chmodSync(join(bin, 'codex'), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  const settle = async () => {
    const end = Date.now() + 10_000;
    while (!(runner.active.size === 0 && w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n === 0)) {
      if (Date.now() > end) throw new Error('조건이 충족되지 않음(시간 초과)');
      runner.tick();
      await new Promise((r) => setTimeout(r, 15));
    }
  };
  const plan = (cli: string, n: number, events: Row[]) => writeFileSync(join(bin, `${cli}.out.${n}`), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`);
  const restore = () => { process.env.PATH = path; for (const ac of runner.active.values()) ac.abort(); w.cleanup(); };
  return { ...w, settle, plan, restore };
}

const result = (text: string) => ({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: 'cs-1', usage: { input_tokens: 1, output_tokens: 1 } });

test('쓰임(CLI 대화 · Claude Code): Read · Bash 읽기가 성공한 것만 센다. 오류 결과 · 경로만 든 명령 · 매칭 안내만 한 턴은 세지 않는다', async () => {
  const h = cliWorld();
  try {
    const alpha = join(putSkill(h.db.home, 'alpha'), 'SKILL.md');
    const beta = join(putSkill(h.db.home, 'beta'), 'SKILL.md');
    const gamma = join(putSkill(h.db.home, 'gamma'), 'SKILL.md');
    const prof = addProfile(h.db, { name: 'max', runner: 'claude', permission_mode: 'auto' }, 't');
    h.plan('claude', 1, [
      { type: 'assistant', message: { model: 'm', content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: alpha } }, { type: 'tool_use', id: 'r2', name: 'Read', input: { file_path: beta } }, { type: 'tool_use', id: 'b1', name: 'Bash', input: { command: `cd /tmp && cat ${gamma}` } }, { type: 'tool_use', id: 'b2', name: 'Bash', input: { command: `echo ${beta}` } }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'r1', content: 'ok' }, { type: 'tool_result', tool_use_id: 'r2', content: 'denied', is_error: true }, { type: 'tool_result', tool_use_id: 'b1', content: 'ok' }, { type: 'tool_result', tool_use_id: 'b2', content: beta }] } },
      { type: 'assistant', message: { model: 'm', content: [{ type: 'tool_use', id: 'r3', name: 'Read', input: { file_path: alpha } }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'r3', content: 'ok' }] } },
      result('읽었습니다.'),
    ]);
    // 두 번째 턴: 요청 글이 스킬 이름과 맞아 파일 위치를 알려 주지만, 실행기는 읽지 않는다.
    h.plan('claude', 2, [result('알겠습니다.')]);
    const s = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '해 줘', 'user:test');
    await h.settle();
    assert.equal(getSkillRecord(h.db, 'alpha')?.use_count, 1, 'Read 성공 — 한 턴 안의 되풀이는 한 번');
    assert.equal(getSkillRecord(h.db, 'gamma')?.use_count, 1, 'cd 뒤 cat 성공');
    assert.equal(getSkillRecord(h.db, 'beta')?.use_count ?? 0, 0, '오류 결과 · echo는 세지 않는다');
    enqueueTurn(h.db, s.id, 'beta 스킬 beta 해 줘', 'user:test');
    await h.settle();
    assert.equal(getSkillRecord(h.db, 'beta')?.use_count ?? 0, 0, '매칭 안내만으로는 세지 않는다');
  } finally {
    h.restore();
  }
});

test('쓰임(CLI 대화 · Codex): command_execution 종료 코드 0인 읽기만 센다', async () => {
  const h = cliWorld();
  try {
    const alpha = join(putSkill(h.db.home, 'alpha'), 'SKILL.md');
    const beta = join(putSkill(h.db.home, 'beta'), 'SKILL.md');
    const prof = addProfile(h.db, { name: 'cx', runner: 'codex', permission_mode: 'auto' }, 't');
    h.plan('codex', 1, [
      { type: 'thread.started', thread_id: 'th-1' },
      { type: 'item.completed', item: { id: 'i1', type: 'command_execution', command: `/bin/zsh -lc 'cat ${alpha}'`, exit_code: 0, aggregated_output: '...' } },
      { type: 'item.completed', item: { id: 'i2', type: 'command_execution', command: `/bin/zsh -lc 'cat ${beta}'`, exit_code: 1, aggregated_output: 'no' } },
      { type: 'item.completed', item: { id: 'i3', type: 'agent_message', text: '읽었습니다.' } },
      { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } },
    ]);
    const s = createSession(h.db, { profile: prof.id, project: 'demo' }, 'user:test');
    enqueueTurn(h.db, s.id, '해 줘', 'user:test');
    await h.settle();
    assert.equal(getSkillRecord(h.db, 'alpha')?.use_count, 1);
    assert.equal(getSkillRecord(h.db, 'beta')?.use_count ?? 0, 0, '종료 코드 1은 세지 않는다');
  } finally {
    h.restore();
  }
});

// ───────────────────────── 쓰임: 큐 작업자 ─────────────────────────

test('쓰임(큐 작업): 실행 로그(Claude Code · Codex 꼴)의 스킬 파일 읽기를 실행 끝에 센다. 프로젝트 스킬 · 없는 스킬 · 실패한 읽기는 세지 않는다', async () => {
  const w = world({ verify: ['true'], merge_policy: 'approval' });
  try {
    const alpha = join(putSkill(w.db.home, 'alpha'), 'SKILL.md');
    const beta = join(putSkill(w.db.home, 'beta'), 'SKILL.md');
    const projSkill = join(w.repo, '.iris', 'skills', 'local-only', 'SKILL.md');
    const log = [
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: alpha } }, { type: 'tool_use', id: 'r2', name: 'Read', input: { file_path: projSkill } }, { type: 'tool_use', id: 'b1', name: 'Bash', input: { command: `cat ${join(w.db.home, 'skills', 'nope', 'SKILL.md')}` } }] } }),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'r1', content: 'ok' }, { type: 'tool_result', tool_use_id: 'r2', content: 'ok' }, { type: 'tool_result', tool_use_id: 'b1', content: 'ok' }] } }),
      JSON.stringify({ type: 'item.completed', item: { id: 'c1', type: 'command_execution', command: `/bin/zsh -lc 'cat ${beta}'`, exit_code: 1 } }),
      JSON.stringify({ type: 'item.completed', item: { id: 'c2', type: 'command_execution', command: `/bin/zsh -lc 'sed -n 1,40p ${alpha}'`, exit_code: 0 } }),
    ];
    const { task } = createTask(w.db, { project: 'demo', title: '스킬 읽기', body: fake({ work: [{ write: { 'a.txt': '1\n' }, log }] }) }, 'test');
    await w.engine.drain();
    assert.ok(w.db.get("SELECT 1 FROM runs WHERE task_id = ? AND stage = 'work'", task.id));
    assert.equal(getSkillRecord(w.db, 'alpha')?.use_count, 1, '한 실행 안에서는 한 번');
    assert.equal(getSkillRecord(w.db, 'beta')?.use_count ?? 0, 0);
    assert.equal(getSkillRecord(w.db, 'nope'), undefined);
    assert.equal(getSkillRecord(w.db, 'local-only'), undefined);
    assert.ok(existsSync(alpha));
  } finally {
    w.cleanup();
  }
});
