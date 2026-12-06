// 스킬 자동 정리 2/4 — 정리 판정 · 보관 · 되살리기 · 고정 · 설정 · 보고(src/core/skill-curator.ts).
// 시각은 모두 인자로 준다(시계에 기대지 않는다). 임시 홈만 쓴다. 네트워크에 나가지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from './helpers.ts';
import { openDb } from '../src/core/db.ts';
import { listEvents } from '../src/core/events.ts';
import { applyInboxEffect } from '../src/core/effects.ts';
import { getSettings, updateSettings } from '../src/core/settings.ts';
import { listSkills, writePendingSkill } from '../src/agent/skills.ts';
import { installSkill, removeSkill } from '../src/skills/hub.ts';
import { getSkillRecord, noteSkillUsed } from '../src/core/skill-records.ts';
import {
  archiveSkill, curate, curatorStatus, judgeStage, lastCurateRun, listArchivedSkills, pinSkill, restoreSkill, DAY_MS,
} from '../src/core/skill-curator.ts';

const BODY = '# 절차\n1. 테스트를 돌린다\n2. 결과를 보고한다\n3. 끝났는지는 로그로 확인한다\n';
const USER = 'user:test';
const AGENT = 'ext-agent:cli';

type Db = ReturnType<typeof openDb>;

function putSkill(home: string, name: string, body = BODY, sub = ''): string {
  const dir = join(home, 'skills', sub, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} 할 때 쓴다\n---\n\n${body}`);
  return dir;
}

/** 에이전트가 제안한 스킬을 사용자가 승인한 것과 같은 길. 만든 때(created_at)를 돌려준다. */
function approve(db: Db, name: string, body = BODY): number {
  writePendingSkill(db.home, name, `${name} 할 때 쓴다`, body);
  applyInboxEffect(db, { id: 'i', kind: 'skill_proposal', payload: { name } }, 'approve', undefined, USER);
  return getSkillRecord(db, name)!.created_at;
}

const names = (home: string) => listSkills(home, null, { all: true }).map((s) => s.name);

test('판정: 기준 시각에서 13일 쓰는 중, 14일 묵힘, 29일 묵힘, 30일 보관(날수는 인자)', () => {
  const base = 1_000_000_000_000;
  const o = { staleDays: 14, archiveDays: 30 };
  assert.equal(judgeStage(base, base + 13 * DAY_MS, o).stage, 'active');
  assert.equal(judgeStage(base, base + 14 * DAY_MS - 1, o).stage, 'active');
  assert.equal(judgeStage(base, base + 14 * DAY_MS, o).stage, 'stale');
  assert.equal(judgeStage(base, base + 29 * DAY_MS, o).stage, 'stale');
  assert.equal(judgeStage(base, base + 30 * DAY_MS, o).stage, 'archived');
  assert.equal(judgeStage(base, base + 30 * DAY_MS, o).days, 30);
  assert.equal(judgeStage(base, base + 5 * DAY_MS, { staleDays: 3, archiveDays: 5 }).stage, 'archived');
});

test('돌리기: 날수 경계대로 묵힘 · 보관, 기준 시각은 마지막으로 쓰인 때(없으면 만든 때)', () => {
  const home = tmp('home');
  const db = openDb(home);
  try {
    const t13 = approve(db, 'thirteen');
    const t14 = approve(db, 'fourteen');
    const t29 = approve(db, 'twenty-nine');
    const t30 = approve(db, 'thirty');
    // 기준 시각을 각자 맞춘다: now에서 13 · 14 · 29 · 30일 전이 되게(쓰인 때로).
    const now = Math.max(t13, t14, t29, t30) + 100 * DAY_MS;
    noteSkillUsed(db, 'thirteen', { at: now - 13 * DAY_MS });
    noteSkillUsed(db, 'fourteen', { at: now - 14 * DAY_MS });
    noteSkillUsed(db, 'twenty-nine', { at: now - 29 * DAY_MS });
    noteSkillUsed(db, 'thirty', { at: now - 30 * DAY_MS });

    const r = curate(db, { now, actor: USER });
    const moved = Object.fromEntries(r.moved.map((m) => [m.name, m]));
    assert.equal(moved.thirteen, undefined);
    assert.equal(moved.fourteen?.to, 'stale');
    assert.equal(moved['twenty-nine']?.to, 'stale');
    assert.equal(moved.thirty?.to, 'archived');
    assert.equal(moved.thirty?.days, 30);
    assert.equal(moved.thirty?.last_used_at, now - 30 * DAY_MS);
    assert.equal(getSkillRecord(db, 'thirteen')!.stage, 'active');
    assert.equal(getSkillRecord(db, 'fourteen')!.stage, 'stale');
    assert.equal(getSkillRecord(db, 'thirty')!.stage, 'archived');
    // 묵힘은 표시만 — 목록에 그대로 있다.
    assert.ok(names(home).includes('fourteen'));

    // 한 번도 안 쓰인 스킬은 만든 때부터 센다.
    const home2 = tmp('home');
    const db2 = openDb(home2);
    try {
      const c = approve(db2, 'never-used');
      assert.equal(curate(db2, { now: c + 13 * DAY_MS, actor: USER }).moved.length, 0);
      const r2 = curate(db2, { now: c + 14 * DAY_MS, actor: USER });
      assert.deepEqual(r2.moved.map((m) => [m.name, m.to, m.last_used_at]), [['never-used', 'stale', null]]);
    } finally {
      db2.close();
    }
  } finally {
    db.close();
  }
});

test('대상: 고정 · 마켓 · 출처 모름은 옮기지 않고, 기록은 agent여도 지문이 달라졌거나 마켓 증거가 생긴 것은 옮기지 않는다', () => {
  const home = tmp('home');
  const db = openDb(home);
  try {
    const c = approve(db, 'pinned-one');
    approve(db, 'edited-one');
    approve(db, 'market-now');
    putSkill(home, 'hand-made');
    pinSkill(db, 'pinned-one', true, USER);
    // 같은 이름의 다른 스킬로 바뀜(지문 다름).
    writeFileSync(join(home, 'skills', 'edited-one', 'SKILL.md'), `---\nname: edited-one\ndescription: 바뀜\n---\n\n${BODY}더함\n`);
    // 마켓 증거가 생김.
    writeFileSync(join(home, 'skills', 'market-now', '.iris-source.json'), '{"identifier":"x/market-now"}\n');

    const r = curate(db, { now: c + 60 * DAY_MS, actor: USER });
    assert.deepEqual(r.moved, []);
    const why = Object.fromEntries(r.skipped.map((s) => [s.name, s.reason]));
    assert.match(why['pinned-one']!, /고정/);
    assert.match(why['edited-one']!, /출처/);
    assert.match(why['market-now']!, /마켓|출처/);
    assert.match(why['hand-made']!, /출처/);
    assert.deepEqual(names(home).sort(), ['edited-one', 'hand-made', 'market-now', 'pinned-one']);
  } finally {
    db.close();
  }
});

test('미리 보기: 옮길 목록만 돌려주고 파일 · DB · 사건은 바꾸지 않는다', () => {
  const home = tmp('home');
  const db = openDb(home);
  try {
    const c = approve(db, 'old-one');
    const before = getSkillRecord(db, 'old-one');
    const evBefore = listEvents(db, { limit: 1000 }).length;
    const r = curate(db, { now: c + 40 * DAY_MS, dryRun: true, actor: AGENT });
    assert.equal(r.dryRun, true);
    assert.deepEqual(r.moved.map((m) => [m.name, m.from, m.to, m.days]), [['old-one', 'active', 'archived', 40]]);
    assert.match(r.moved[0]!.reason, /40일/);
    assert.deepEqual(getSkillRecord(db, 'old-one'), before);
    assert.ok(existsSync(join(home, 'skills', 'old-one', 'SKILL.md')));
    assert.equal(listEvents(db, { limit: 1000 }).length, evBefore);
    assert.equal(lastCurateRun(db), null, '미리 보기는 마지막으로 돈 때를 남기지 않는다');
  } finally {
    db.close();
  }
});

test('보관: 폴더를 .archive로 옮기고(지우지 않음) 목록에서 빠지며, 되살리면 원래 자리로 돌아오고 바로 다시 보관되지 않는다', () => {
  const home = tmp('home');
  const db = openDb(home);
  try {
    const dir = putSkill(home, 'in-cat', BODY, 'ops');
    writePendingSkill(home, 'in-cat', 'in-cat 할 때 쓴다', BODY);
    applyInboxEffect(db, { id: 'i', kind: 'skill_proposal', payload: { name: 'in-cat' } }, 'approve', undefined, USER);
    // 손으로 넣은 폴더에 덮어쓴 승인이라 출처가 바뀌지 않는다 — 새 이름으로 다시.
    assert.notEqual(getSkillRecord(db, 'in-cat')?.origin, 'agent');
    const c = approve(db, 'to-archive');
    writeFileSync(join(home, 'skills', 'to-archive', 'notes.txt'), '딸린 파일\n');
    const content = readFileSync(join(home, 'skills', 'to-archive', 'SKILL.md'), 'utf8');

    const at = c + 31 * DAY_MS;
    const r = curate(db, { now: at, actor: USER });
    assert.deepEqual(r.moved.map((m) => m.name), ['to-archive']);
    assert.ok(!existsSync(join(home, 'skills', 'to-archive')));
    assert.ok(!names(home).includes('to-archive'));
    assert.equal(readFileSync(join(home, 'skills', '.archive', 'to-archive', 'SKILL.md'), 'utf8'), content);
    assert.equal(readFileSync(join(home, 'skills', '.archive', 'to-archive', 'notes.txt'), 'utf8'), '딸린 파일\n');
    assert.deepEqual(listArchivedSkills(db).map((a) => a.name), ['to-archive']);
    assert.ok(existsSync(dir), '대상 아닌 스킬은 그대로');

    // 되살리기 — 원래 자리로, 쓰는 중, 기준 시각은 되살린 때.
    const back = at + 5 * DAY_MS;
    restoreSkill(db, 'to-archive', USER, back);
    assert.equal(readFileSync(join(home, 'skills', 'to-archive', 'SKILL.md'), 'utf8'), content);
    assert.ok(names(home).includes('to-archive'));
    assert.equal(getSkillRecord(db, 'to-archive')!.stage, 'active');
    assert.deepEqual(listArchivedSkills(db), []);
    assert.equal(curate(db, { now: back + DAY_MS, actor: USER }).moved.length, 0, '되살린 뒤 바로 다시 보관되지 않는다');
    assert.equal(curate(db, { now: back + 14 * DAY_MS, actor: USER }).moved[0]?.to, 'stale');
    // 묵힘으로 옮긴 뒤에도 기준 시각은 되살린 때다 — 15일째 다시 돌아도 보관되지 않고, 30일째(29일째는 아님)에 보관된다.
    assert.equal(curatorStatus(db, back + 15 * DAY_MS).skills.find((x) => x.name === 'to-archive')?.base_at, back);
    assert.equal(curate(db, { now: back + 15 * DAY_MS, actor: USER }).moved.length, 0, '묵힘 뒤 다음 날 보관되지 않는다');
    assert.equal(curate(db, { now: back + 29 * DAY_MS, actor: USER }).moved.length, 0, '29일째는 묵힘 그대로');
    const late = curate(db, { now: back + 30 * DAY_MS, actor: USER, dryRun: true });
    assert.deepEqual(late.moved.map((m) => [m.name, m.from, m.to, m.days, m.base_at]), [['to-archive', 'stale', 'archived', 30, back]]);

    // 분류 폴더 안의 스킬은 그 자리로 되돌아온다.
    const c2 = approve(db, 'nested');
    mkdirSync(join(home, 'skills', 'cat'), { recursive: true });
    renameSync(join(home, 'skills', 'nested'), join(home, 'skills', 'cat', 'nested'));
    archiveSkill(db, 'nested', USER, c2 + DAY_MS);
    assert.ok(existsSync(join(home, 'skills', '.archive', 'cat', 'nested', 'SKILL.md')));
    restoreSkill(db, 'nested', USER, c2 + 2 * DAY_MS);
    assert.ok(existsSync(join(home, 'skills', 'cat', 'nested', 'SKILL.md')));
  } finally {
    db.close();
  }
});

test('되돌아옴: 묵힘인 스킬이 다시 쓰이면 쓰는 중으로 돌아온다', () => {
  const home = tmp('home');
  const db = openDb(home);
  try {
    const c = approve(db, 'sleepy');
    curate(db, { now: c + 20 * DAY_MS, actor: USER });
    assert.equal(getSkillRecord(db, 'sleepy')!.stage, 'stale');
    noteSkillUsed(db, 'sleepy', { at: c + 21 * DAY_MS });
    assert.equal(getSkillRecord(db, 'sleepy')!.stage, 'active');
    assert.equal(curate(db, { now: c + 22 * DAY_MS, actor: USER }).moved.length, 0);
  } finally {
    db.close();
  }
});

test('충돌: 같은 이름이 이미 보관돼 있으면 덮지 않고 실패로 보고, 같은 이름이 있으면 되살리기 거절, 보관된 이름으로 마켓 설치 · 승인 거절', async () => {
  const home = tmp('home');
  const db = openDb(home);
  try {
    const c = approve(db, 'dup');
    archiveSkill(db, 'dup', USER, c + DAY_MS);
    // 같은 내용의 폴더를 다시 넣으면(지문이 같아 agent로 읽힌다) 보관하려 할 때 덮지 않고 실패.
    putSkill(home, 'dup');
    writeFileSync(join(home, 'skills', 'dup', 'SKILL.md'), readFileSync(join(home, 'skills', '.archive', 'dup', 'SKILL.md')));
    const r = curate(db, { now: c + 60 * DAY_MS, actor: USER });
    assert.equal(r.moved.length, 0);
    assert.match(r.failed.find((f) => f.name === 'dup')?.reason ?? '', /이미 보관/);
    assert.ok(existsSync(join(home, 'skills', 'dup', 'SKILL.md')));
    assert.throws(() => archiveSkill(db, 'dup', USER, c + 60 * DAY_MS), /이미 보관/);
    // 같은 이름이 살아 있으니 되살리기 거절.
    assert.throws(() => restoreSkill(db, 'dup', USER, c + 61 * DAY_MS), /같은 이름/);
    removeSkill(home, 'dup', 'user', db);
    assert.ok(existsSync(join(home, 'skills', '.archive', 'dup', 'SKILL.md')), '지우기는 보관 폴더를 건드리지 않는다');

    // 보관된 이름으로 마켓 설치는 거절(보관된 것을 덮거나 두 벌이 생기지 않게).
    const src = tmp('src');
    writeFileSync(join(src, 'SKILL.md'), `---\nname: dup\ndescription: 마켓에서 온 것\n---\n\n${BODY}`);
    await assert.rejects(() => installSkill(home, src, { hermesHome: null, db }), /보관/);
    assert.ok(!existsSync(join(home, 'skills', 'dup')));
    // 보관된 이름으로 승인도 거절.
    assert.throws(() => approve(db, 'dup'), /보관/);

    restoreSkill(db, 'dup', USER, c + 62 * DAY_MS);
    assert.ok(existsSync(join(home, 'skills', 'dup', 'SKILL.md')));
  } finally {
    db.close();
  }
});

test('사용자만: 에이전트 이름표는 설정 · 고정 · 보관 · 되살리기 · 실제 돌리기를 모두 거절', () => {
  const home = tmp('home');
  const db = openDb(home);
  try {
    const c = approve(db, 'guarded');
    for (const patch of [{ skill_curate: false }, { skill_stale_days: 3 }, { skill_archive_days: 40 }, { skill_curate_every_days: 1 }]) {
      assert.throws(() => updateSettings(db, patch, AGENT), /사용자만/);
      assert.throws(() => updateSettings(db, patch, 'agent:p1'), /사용자만/);
    }
    assert.throws(() => pinSkill(db, 'guarded', true, AGENT), /사용자만/);
    assert.throws(() => archiveSkill(db, 'guarded', AGENT, c + DAY_MS), /사용자만/);
    assert.throws(() => curate(db, { now: c + 40 * DAY_MS, actor: AGENT }), /사용자만/);
    archiveSkill(db, 'guarded', USER, c + DAY_MS);
    assert.throws(() => restoreSkill(db, 'guarded', AGENT, c + 2 * DAY_MS), /사용자만/);
    assert.ok(existsSync(join(home, 'skills', '.archive', 'guarded')));
  } finally {
    db.close();
  }
});

test('설정: 기본 켜짐 · 14 · 30 · 7일, 보관 날수는 묵힘보다 커야 한다', () => {
  const home = tmp('home');
  const db = openDb(home);
  try {
    const s = getSettings(db);
    assert.equal(s.skill_curate, true);
    assert.equal(s.skill_stale_days, 14);
    assert.equal(s.skill_archive_days, 30);
    assert.equal(s.skill_curate_every_days, 7);
    assert.throws(() => updateSettings(db, { skill_stale_days: 30 }, USER), /보관 날수/);
    assert.throws(() => updateSettings(db, { skill_archive_days: 10 }, USER), /보관 날수/);
    assert.throws(() => updateSettings(db, { skill_stale_days: 0 }, USER), /skill_stale_days/);
    assert.throws(() => updateSettings(db, { skill_curate: 'yes' as unknown as boolean }, USER), /true \| false/);
    const n = updateSettings(db, { skill_stale_days: 3, skill_archive_days: 5, skill_curate_every_days: 2, skill_curate: false }, USER);
    assert.deepEqual([n.skill_stale_days, n.skill_archive_days, n.skill_curate_every_days, n.skill_curate], [3, 5, 2, false]);
  } finally {
    db.close();
  }
});

test('끔: 자동 실행은 아무것도 하지 않는다(사람이 부르는 미리 보기 · 돌리기는 된다)', () => {
  const home = tmp('home');
  const db = openDb(home);
  try {
    const c = approve(db, 'off-case');
    updateSettings(db, { skill_curate: false }, USER);
    const evBefore = listEvents(db, { limit: 1000 }).length;
    const r = curate(db, { now: c + 40 * DAY_MS, auto: true });
    assert.equal(r.off, true);
    assert.deepEqual(r.moved, []);
    assert.ok(existsSync(join(home, 'skills', 'off-case')));
    assert.equal(getSkillRecord(db, 'off-case')!.stage, 'active');
    assert.equal(listEvents(db, { limit: 1000 }).length, evBefore);
    assert.equal(lastCurateRun(db), null);
    assert.equal(curate(db, { now: c + 40 * DAY_MS, dryRun: true }).moved.length, 1);
    // 켜져 있으면 자동 실행이 옮긴다(처리자는 시스템).
    updateSettings(db, { skill_curate: true }, USER);
    const r2 = curate(db, { now: c + 40 * DAY_MS, auto: true });
    assert.equal(r2.moved.length, 1);
    assert.equal(lastCurateRun(db)?.at, c + 40 * DAY_MS);
    assert.equal(lastCurateRun(db)?.auto, true);
  } finally {
    db.close();
  }
});

test('사건 · 보고: 옮긴 스킬마다 이름 · 단계 · 마지막으로 쓰인 날 · 지난 날수, 돌 때마다 보고, 사용자 동작마다 사건', () => {
  const home = tmp('home');
  const db = openDb(home);
  try {
    const c = approve(db, 'evented');
    noteSkillUsed(db, 'evented', { at: c + DAY_MS });
    const now = c + 16 * DAY_MS;
    curate(db, { now, actor: USER });
    const evs = listEvents(db, { limit: 1000 });
    const moved = evs.filter((e) => e.type === 'skill.curated');
    assert.equal(moved.length, 1);
    assert.equal(moved[0]!.data.name, 'evented');
    assert.equal(moved[0]!.data.from, 'active');
    assert.equal(moved[0]!.data.to, 'stale');
    assert.equal(moved[0]!.data.last_used_at, c + DAY_MS);
    assert.equal(moved[0]!.data.days, 15);
    assert.match(String(moved[0]!.message), /evented/);
    const run = evs.filter((e) => e.type === 'skill.curate_run');
    assert.equal(run.length, 1);
    assert.equal(run[0]!.data.moved.length, 1);
    const last = lastCurateRun(db)!;
    assert.equal(last.at, now);
    assert.equal(last.moved[0]!.name, 'evented');

    pinSkill(db, 'evented', true, USER);
    pinSkill(db, 'evented', false, USER);
    archiveSkill(db, 'evented', USER, now + DAY_MS);
    restoreSkill(db, 'evented', USER, now + 2 * DAY_MS);
    const types = listEvents(db, { limit: 1000 }).map((e) => e.type);
    for (const t of ['skill.pinned', 'skill.unpinned', 'skill.archived', 'skill.restored']) assert.ok(types.includes(t), t);
  } finally {
    db.close();
  }
});

test('사용자 동작: 손으로 보관은 에이전트가 만든 스킬만(마켓 · 출처 모름 거절), 고정된 것은 거절, 고정은 출처와 상관없이, 고정하면 쓰는 중', () => {
  const home = tmp('home');
  const db = openDb(home);
  try {
    const c = approve(db, 'mine');
    putSkill(home, 'hand-made');
    assert.throws(() => archiveSkill(db, 'hand-made', USER, c), /에이전트가 만든/);
    assert.throws(() => archiveSkill(db, 'nope', USER, c), /없습니다/);
    pinSkill(db, 'hand-made', true, USER);
    assert.equal(getSkillRecord(db, 'hand-made')!.pinned, 1);

    curate(db, { now: c + 20 * DAY_MS, actor: USER });
    assert.equal(getSkillRecord(db, 'mine')!.stage, 'stale');
    pinSkill(db, 'mine', true, USER, c + 21 * DAY_MS);
    assert.equal(getSkillRecord(db, 'mine')!.stage, 'active');
    assert.throws(() => archiveSkill(db, 'mine', USER, c + 21 * DAY_MS), /고정/);
    assert.equal(curate(db, { now: c + 100 * DAY_MS, actor: USER }).moved.length, 0);

    const st = curatorStatus(db, c + 100 * DAY_MS);
    const row = st.skills.find((s) => s.name === 'mine')!;
    assert.equal(row.origin, 'agent');
    assert.equal(row.pinned, true);
    assert.equal(row.stage, 'active');
    assert.equal(st.settings.stale_days, 14);
    assert.equal(st.last_run?.at, c + 100 * DAY_MS);
  } finally {
    db.close();
  }
});
