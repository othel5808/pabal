// 스킬 자동 정리 3/4 — CLI(iris skill curate status · run [--dry-run] · pin · unpin · archive · restore · archived, iris skill list 표시,
// iris settings --skill-*)와 iris serve 안의 주기 실행(엔진 틱).
// 임시 홈에서만 돈다. 밖으로 접속하지 않는다. 날짜는 며칠 단위로 DB에 넣고, 주기 실행은 시각을 인자로 넣어 부른다(기다리지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, type World } from './helpers.ts';
import { applyInboxEffect } from '../src/core/effects.ts';
import { getSettings, updateSettings } from '../src/core/settings.ts';
import { writePendingSkill } from '../src/agent/skills.ts';
import { getSkillRecord } from '../src/core/skill-records.ts';
import { CURATOR_ACTOR, DAY_MS, lastCurateRun } from '../src/core/skill-curator.ts';
import { createTask } from '../src/core/tasks.ts';
import { curateTickDecision } from '../src/engine/engine.ts';
import { createSession, enqueueTurn } from '../src/core/sessions.ts';
import { addProfile } from '../src/core/config.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function cli(home: string, args: string[], env: Record<string, string> = {}) {
  const base: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete base.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env: { ...base, ...env } });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}
const BODY = '# 절차\n1. 테스트를 돌린다\n2. 결과를 보고한다\n3. 끝났는지는 로그로 확인한다\n';

/** 에이전트가 제안한 스킬을 사용자가 승인한 길로 만들고, 마지막으로 쓰인 때를 daysAgo일 전으로 둔다. */
function agentSkill(w: World, name: string, daysAgo: number): number {
  writePendingSkill(w.db.home, name, `${name} 할 때 쓴다`, BODY);
  applyInboxEffect(w.db, { id: 'i', kind: 'skill_proposal', payload: { name } }, 'approve', undefined, 'user:test');
  const at = Date.now() - daysAgo * DAY_MS;
  w.db.run('UPDATE skill_records SET created_at = ?, last_used_at = ?, stage_at = NULL WHERE name = ?', at - DAY_MS, at, name);
  return at;
}
function userSkill(home: string, name: string): void {
  const dir = join(home, 'skills', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} 할 때 쓴다\n---\n\n${BODY}`);
}
const ymd = (t: number) => new Date(t).toLocaleDateString('sv-SE');

test('iris skill curate status · run --dry-run · run: 미리 보기는 옮기지 않고 첫 줄에 알림, 실제 돌리기는 이름 · 새 단계 · 마지막으로 쓰인 날 · 지난 날수와 건너뛴 까닭', () => {
  const w = world();
  try {
    const home = w.db.home;
    const oldAt = agentSkill(w, 'old-one', 40);
    const midAt = agentSkill(w, 'mid-one', 20);
    agentSkill(w, 'fresh-one', 2);
    userSkill(home, 'hand-made');

    const st = cli(home, ['skill', 'curate', 'status']);
    assert.equal(st.code, 0, st.out);
    assert.match(st.out, /켜짐/);
    assert.match(st.out, /14일/);
    assert.match(st.out, /30일/);
    assert.match(st.out, /7일/);
    assert.match(st.out, /old-one/);
    const stj = JSON.parse(cli(home, ['skill', 'curate', 'status', '--json']).stdout);
    assert.equal(stj.settings.enabled, true);
    assert.ok(stj.skills.some((s: any) => s.name === 'hand-made' && s.origin !== 'agent'));

    const dry = cli(home, ['skill', 'curate', 'run', '--dry-run']);
    assert.equal(dry.code, 0, dry.out);
    assert.match(dry.out.split('\n')[0]!, /옮기지 않았/);
    assert.match(dry.out, /old-one/);
    assert.match(dry.out, /보관/);
    assert.equal(getSkillRecord(w.db, 'old-one')!.stage, 'active');
    assert.ok(existsSync(join(home, 'skills', 'old-one')));
    assert.equal(lastCurateRun(w.db), null);

    const run = cli(home, ['skill', 'curate', 'run']);
    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(run.out.split('\n')[0]!, /옮기지 않았/);
    const oldLine = run.out.split('\n').find((l) => l.includes('old-one'))!;
    assert.match(oldLine, /보관/);
    assert.ok(oldLine.includes(ymd(oldAt)), oldLine);
    assert.match(oldLine, /40일/);
    const midLine = run.out.split('\n').find((l) => l.includes('mid-one'))!;
    assert.match(midLine, /묵힘/);
    assert.ok(midLine.includes(ymd(midAt)), midLine);
    assert.match(midLine, /20일/);
    assert.ok(!run.out.split('\n').some((l) => l.includes('fresh-one') && /보관|묵힘/.test(l)));
    const handLine = run.out.split('\n').find((l) => l.includes('hand-made'))!;
    assert.match(handLine, /대상 아님/);
    assert.equal(getSkillRecord(w.db, 'old-one')!.stage, 'archived');
    assert.equal(getSkillRecord(w.db, 'mid-one')!.stage, 'stale');
    assert.ok(!existsSync(join(home, 'skills', 'old-one')));

    const j = JSON.parse(cli(home, ['skill', 'curate', 'run', '--dry-run', '--json']).stdout);
    assert.equal(j.dryRun, true);
    assert.deepEqual(j.moved, []);
  } finally {
    w.cleanup();
  }
});

test('iris skill list: 단계 · 고정 · 마지막으로 쓰인 때를 보이고, 보관된 것은 빠져 iris skill archived에 나온다 · 되살리기 · 보관 · 고정', () => {
  const w = world();
  try {
    const home = w.db.home;
    const oldAt = agentSkill(w, 'old-one', 40);
    agentSkill(w, 'mid-one', 20);
    agentSkill(w, 'fresh-one', 2);
    userSkill(home, 'hand-made');
    assert.equal(cli(home, ['skill', 'curate', 'run']).code, 0);

    const list = cli(home, ['skill', 'list']);
    assert.equal(list.code, 0, list.out);
    assert.match(list.out, /단계/);
    assert.match(list.out, /고정/);
    assert.match(list.out.split('\n').find((l) => l.includes('mid-one'))!, /묵힘/);
    assert.match(list.out.split('\n').find((l) => l.includes('fresh-one'))!, /쓰는 중/);
    assert.match(list.out.split('\n').find((l) => l.includes('hand-made'))!, /—/);
    assert.ok(!list.out.includes('old-one'), '보관된 것은 기본 목록에 없다');
    const lj = JSON.parse(cli(home, ['skill', 'list', '--json']).stdout);
    const mid = lj.find((s: any) => s.name === 'mid-one');
    assert.equal(mid.stage, 'stale');
    assert.equal(mid.pinned, false);
    assert.equal(typeof mid.last_used_at, 'number');
    assert.equal(lj.find((s: any) => s.name === 'hand-made').stage, null);

    const arch = cli(home, ['skill', 'archived']);
    assert.equal(arch.code, 0, arch.out);
    assert.ok(arch.out.split('\n').find((l) => l.includes('old-one'))!.includes(ymd(oldAt)));
    assert.equal(JSON.parse(cli(home, ['skill', 'archived', '--json']).stdout)[0].name, 'old-one');

    const rs = cli(home, ['skill', 'restore', 'old-one']);
    assert.equal(rs.code, 0, rs.out);
    assert.equal(getSkillRecord(w.db, 'old-one')!.stage, 'active');
    assert.ok(cli(home, ['skill', 'list']).out.includes('old-one'));

    const ar = cli(home, ['skill', 'archive', 'fresh-one']);
    assert.equal(ar.code, 0, ar.out);
    assert.equal(getSkillRecord(w.db, 'fresh-one')!.stage, 'archived');
    assert.ok(cli(home, ['skill', 'archived']).out.includes('fresh-one'));
    // 마켓 · 출처 모름은 보관하지 않는다.
    const arHand = cli(home, ['skill', 'archive', 'hand-made']);
    assert.equal(arHand.code, 1);
    assert.match(arHand.out, /에이전트가 만든 스킬만/);

    assert.equal(cli(home, ['skill', 'pin', 'mid-one']).code, 0);
    assert.equal(getSkillRecord(w.db, 'mid-one')!.pinned, 1);
    assert.match(cli(home, ['skill', 'list']).out.split('\n').find((l) => l.includes('mid-one'))!, /고정됨/);
    assert.equal(JSON.parse(cli(home, ['skill', 'list', '--json']).stdout).find((s: any) => s.name === 'mid-one').pinned, true);
    assert.equal(cli(home, ['skill', 'unpin', 'mid-one']).code, 0);
    assert.equal(getSkillRecord(w.db, 'mid-one')!.pinned, 0);
  } finally {
    w.cleanup();
  }
});

test('바꾸는 명령은 에이전트 이름표(--as agent · 에이전트 CLI 안)로 거절된다 — 미리 보기 · 상태 보기는 된다', () => {
  const w = world();
  try {
    const home = w.db.home;
    agentSkill(w, 'old-one', 40);
    agentSkill(w, 'mid-one', 20);
    for (const [what, extra, env] of [
      ['--as agent', ['--as', 'agent'], {}],
      ['에이전트 CLI 안', [], { IRIS_TEST_AGENT_ENV: '1', CLAUDECODE: '1' }],
    ] as const) {
      for (const args of [['skill', 'curate', 'run'], ['skill', 'pin', 'mid-one'], ['skill', 'archive', 'mid-one']]) {
        const r = cli(home, [...args, ...extra], env);
        assert.equal(r.code, 1, `${what} ${args.join(' ')}: ${r.out}`);
        assert.match(r.out, /사용자만/);
      }
      assert.equal(cli(home, ['skill', 'curate', 'run', '--dry-run', ...extra], env).code, 0, what);
      assert.equal(cli(home, ['skill', 'curate', 'status', ...extra], env).code, 0, what);
    }
    assert.equal(getSkillRecord(w.db, 'old-one')!.stage, 'active');
    assert.equal(getSkillRecord(w.db, 'mid-one')!.pinned, 0);
    assert.equal(lastCurateRun(w.db), null);

    // 고정 풀기 · 되살리기도 거절.
    assert.equal(cli(home, ['skill', 'pin', 'mid-one']).code, 0);
    assert.equal(cli(home, ['skill', 'archive', 'old-one']).code, 0);
    const un = cli(home, ['skill', 'unpin', 'mid-one', '--as', 'agent']);
    assert.equal(un.code, 1, un.out);
    const rs = cli(home, ['skill', 'restore', 'old-one', '--as', 'agent']);
    assert.equal(rs.code, 1, rs.out);
    assert.equal(getSkillRecord(w.db, 'mid-one')!.pinned, 1);
    assert.equal(getSkillRecord(w.db, 'old-one')!.stage, 'archived');
    // --as user면 된다(에이전트 CLI 안에서 사용자가 시킨 것으로 이름표를 붙일 때).
    assert.equal(cli(home, ['skill', 'restore', 'old-one', '--as', 'user'], { IRIS_TEST_AGENT_ENV: '1', CLAUDECODE: '1' }).code, 0);
  } finally {
    w.cleanup();
  }
});

test('iris settings --skill-curate · --skill-*-days: 사용자만, 범위 밖 · 순서가 틀린 값은 거절', () => {
  const w = world();
  try {
    const home = w.db.home;
    const ok = cli(home, ['settings', '--skill-curate', 'off', '--skill-stale-days', '10', '--skill-archive-days', '20', '--skill-curate-every-days', '3']);
    assert.equal(ok.code, 0, ok.out);
    assert.match(ok.out, /스킬 자동 정리 끔/);
    let s = getSettings(w.db);
    assert.equal(s.skill_curate, false);
    assert.equal(s.skill_stale_days, 10);
    assert.equal(s.skill_archive_days, 20);
    assert.equal(s.skill_curate_every_days, 3);
    for (const args of [
      ['--skill-stale-days', '0'],
      ['--skill-archive-days', '5000'],
      ['--skill-curate-every-days', '0'],
      ['--skill-curate-every-days', '400'],
      ['--skill-stale-days', '25'],
      ['--skill-curate', 'maybe'],
    ]) {
      const r = cli(home, ['settings', ...args]);
      assert.equal(r.code, 1, `${args.join(' ')}: ${r.out}`);
    }
    const ag = cli(home, ['settings', '--skill-curate', 'on', '--as', 'agent']);
    assert.equal(ag.code, 1, ag.out);
    assert.match(ag.out, /사용자만/);
    const agShell = cli(home, ['settings', '--skill-stale-days', '12'], { IRIS_TEST_AGENT_ENV: '1', CLAUDECODE: '1' });
    assert.equal(agShell.code, 1, agShell.out);
    s = getSettings(w.db);
    assert.equal(s.skill_curate, false);
    assert.equal(s.skill_stale_days, 10);
    // 다른 설정만 바꿀 때는 에이전트 이름표를 읽지 않는다(그대로).
    assert.equal(cli(home, ['settings', '--max-parallel', '2'], { IRIS_TEST_AGENT_ENV: '1', CLAUDECODE: '1' }).code, 0);
    assert.equal(cli(home, ['settings', '--skill-curate', 'on']).code, 0);
    assert.equal(getSettings(w.db).skill_curate, true);
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── 주기 실행 ─────────────────────────

test('주기 판정: 꺼짐 · 처음(기준 시각만 남김) · 주기 전 · 도는 실행이 있으면 미룸 · 돌 때', () => {
  const at = 1_800_000_000_000;
  const base = { enabled: true, lastAt: null, since: null, everyDays: 7, busy: false, at };
  assert.equal(curateTickDecision({ ...base, enabled: false }), 'off');
  assert.equal(curateTickDecision(base), 'anchor');
  assert.equal(curateTickDecision({ ...base, since: at - 7 * DAY_MS + 1 }), 'wait');
  assert.equal(curateTickDecision({ ...base, since: at - 7 * DAY_MS }), 'run');
  assert.equal(curateTickDecision({ ...base, since: at - 7 * DAY_MS, busy: true }), 'busy');
  assert.equal(curateTickDecision({ ...base, lastAt: at - 6 * DAY_MS, since: at - 30 * DAY_MS }), 'wait');
  assert.equal(curateTickDecision({ ...base, lastAt: at - 3 * DAY_MS, everyDays: 3 }), 'run');
});

test('엔진의 주기 실행: 처음 켠 때는 주기 하나를 기다리고, 지나면 시스템 이름표로 한 번 돈다 · 도는 실행이 있으면 미룸 · 끄면 돌지 않음', () => {
  const w = world();
  try {
    const t0 = Date.now();
    agentSkill(w, 'old-one', 40);
    const e = w.engine;
    e.curateTick(t0);
    assert.equal(lastCurateRun(w.db), null, '처음에는 돌지 않는다');
    e.curateTick(t0 + 6 * DAY_MS);
    assert.equal(lastCurateRun(w.db), null);

    // 도는 큐 작업이 있으면 미룬다.
    const { task } = createTask(w.db, { project: w.project.id, title: 'x', body: 'y' }, 'test');
    w.db.run("UPDATE tasks SET status = 'running' WHERE id = ?", task.id);
    e.curateTick(t0 + 7 * DAY_MS);
    assert.equal(lastCurateRun(w.db), null, '도는 실행이 있으면 미룬다');
    w.db.run("UPDATE tasks SET status = 'queued' WHERE id = ?", task.id);
    // 엔진이 잡고 있는 실행도 센다.
    e.active.set('fake', new AbortController());
    e.curateTick(t0 + 7 * DAY_MS);
    assert.equal(lastCurateRun(w.db), null);
    e.active.delete('fake');

    e.curateTick(t0 + 7 * DAY_MS);
    const r = lastCurateRun(w.db)!;
    assert.ok(r, '주기가 지나고 도는 실행이 없으면 돈다');
    assert.equal(r.auto, true);
    assert.equal(r.actor, CURATOR_ACTOR);
    assert.equal(getSkillRecord(w.db, 'old-one')!.stage, 'archived');
    const ev = w.db.get("SELECT * FROM events WHERE type = 'skill.curate_run' ORDER BY id DESC LIMIT 1")!;
    assert.equal(ev.actor, CURATOR_ACTOR);

    e.curateTick(t0 + 8 * DAY_MS);
    assert.equal(lastCurateRun(w.db)!.at, r.at, '주기 안에서는 다시 돌지 않는다');

    updateSettings(w.db, { skill_curate: false }, 'user:test');
    e.curateTick(t0 + 30 * DAY_MS);
    assert.equal(lastCurateRun(w.db)!.at, r.at, '끄면 돌지 않는다');
  } finally {
    w.cleanup();
  }
});

test('엔진의 주기 실행: 기다리는(queued) 대화 턴만 있으면 돌고, 실제로 도는(running) 턴이 있으면 미룬다', () => {
  const w = world();
  try {
    const t0 = Date.now();
    agentSkill(w, 'old-one', 40);
    const e = w.engine;
    e.curateTick(t0);
    const prof = addProfile(w.db, { name: 'chat', runner: 'claude', permission_mode: 'auto' }, 'test');
    const s = createSession(w.db, { profile: prof.id, project: w.project.id }, 'user:test');
    const turn = enqueueTurn(w.db, s.id, '계정을 기다리는 요청', 'user:test');
    w.db.run("UPDATE turns SET status = 'running' WHERE id = ?", turn.id);
    e.curateTick(t0 + 7 * DAY_MS);
    assert.equal(lastCurateRun(w.db), null, '도는 대화 턴이 있으면 미룬다');
    // 실행기가 잡고 있는 턴도 센다.
    w.db.run("UPDATE turns SET status = 'queued' WHERE id = ?", turn.id);
    e.sessions.active.set('fake', new AbortController());
    e.curateTick(t0 + 7 * DAY_MS);
    assert.equal(lastCurateRun(w.db), null, '실행기가 잡고 있는 턴이 있으면 미룬다');
    e.sessions.active.delete('fake');
    // 계정 · 실행 조건을 기다리며 queued로 선 턴만 남으면 돈다.
    e.curateTick(t0 + 7 * DAY_MS);
    assert.ok(lastCurateRun(w.db), '기다리는 턴만 있으면 돈다');
    assert.equal(getSkillRecord(w.db, 'old-one')!.stage, 'archived');
  } finally {
    w.cleanup();
  }
});

test('엔진의 주기 실행: 실패해도 엔진은 멈추지 않고 사건으로 남기며, 같은 시간 안에 되풀이하지 않는다', () => {
  const w = world();
  try {
    const t0 = Date.now();
    agentSkill(w, 'old-one', 40);
    const e = w.engine;
    e.curateTick(t0);
    w.db.run('DROP TABLE skill_records');
    assert.doesNotThrow(() => e.curateTick(t0 + 7 * DAY_MS));
    assert.doesNotThrow(() => e.curateTick(t0 + 7 * DAY_MS + 60_000));
    const n = w.db.get<{ n: number }>("SELECT count(*) AS n FROM events WHERE type = 'skill.curate_failed'")!.n;
    assert.equal(n, 1);
  } finally {
    w.cleanup();
  }
});
