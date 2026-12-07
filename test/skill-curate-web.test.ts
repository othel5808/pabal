// 스킬 자동 정리 4/4(작업 t_aymgb8vc): 서버 API — 목록의 새 칸(출처 · 단계 · 고정 · 마지막으로 쓰인 때), 상태 · 미리 보기 · 돌리기 ·
// 고정 · 고정 풀기 · 보관 · 되살리기 · 보관된 것 목록, 그리고 바꾸는 요청은 웹 화면(Origin 있음)에서만 받는 것.
// 임시 홈 · 임의 포트에서만 돈다. 바깥에 접속하지 않는다. 시각은 DB의 기록을 옮겨 맞춘다(시계를 기다리지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { world, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { applyInboxEffect } from '../src/core/effects.ts';
import { getSettings } from '../src/core/settings.ts';
import { writePendingSkill } from '../src/agent/skills.ts';
import { getSkillRecord } from '../src/core/skill-records.ts';
import { DAY_MS } from '../src/core/skill-curator.ts';
import { createApp } from '../src/server/server.ts';
import { curateResultTitle, curateSettingsText, isCurated, lastRunText, lastUsedAt, moveText, skillSourceText } from '../web/src/skillCurate.ts';

const BODY = '# 절차\n1. 테스트를 돌린다\n2. 결과를 보고한다\n3. 끝났는지는 로그로 확인한다\n';

type Call = (method: string, path: string, body?: unknown, o?: { origin?: boolean }) => Promise<{ status: number; json: any }>;
/** 브라우저처럼 같은 출처의 Origin을 붙여 부른다(origin: false면 붙이지 않는다 — 에이전트 셸의 단순한 curl). */
async function withApp(w: World, fn: (call: Call) => Promise<void>): Promise<void> {
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const call: Call = async (method, path, body, o = {}) => {
    const headers: Record<string, string> = body === undefined && method === 'GET' ? {} : { 'content-type': 'application/json' };
    if (o.origin !== false && method !== 'GET') headers.origin = base;
    const r = await fetch(base + path, { method, headers, body: body === undefined ? (method === 'GET' ? undefined : '{}') : JSON.stringify(body) });
    return { status: r.status, json: await r.json() };
  };
  try { await fn(call); } finally { await app.close(); }
}

/** 에이전트가 제안한 스킬을 사용자가 승인한 것과 같은 길(출처 agent). */
function agentSkill(w: World, name: string): void {
  writePendingSkill(w.db.home, name, `${name} 할 때 쓴다`, BODY);
  applyInboxEffect(w.db, { id: 'i', kind: 'skill_proposal', payload: { name } }, 'approve', undefined, 'user:test');
}
/** 사용자가 손으로 넣은 스킬(출처 모름 — 정리 대상 아님). */
function handSkill(w: World, name: string): void {
  const dir = join(w.db.home, 'skills', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} 할 때 쓴다\n---\n\n${BODY}`);
}
/** 기록의 기준 시각을 days일 전으로 옮긴다(만든 때 · 다시 세기 시작한 때). */
function age(w: World, name: string, days: number): void {
  const t = Date.now() - days * DAY_MS;
  w.db.run('UPDATE skill_records SET created_at = ?, stage_at = ?, last_used_at = NULL WHERE name = ?', t, t, name);
}
const skillEvents = (w: World): Row[] => w.db.all("SELECT * FROM events WHERE type LIKE 'skill.%' AND type NOT IN ('skill.saved', 'skill.approved') ORDER BY id");
const archivedDir = (w: World, name: string) => join(w.db.home, 'skills', '.archive', name);

test('GET /api/skills: 기존 칸은 그대로 두고 출처 · 단계 · 고정 · 마지막으로 쓰인 때를 더한다(단계는 에이전트가 만든 것만)', async () => {
  const w = world();
  try {
    agentSkill(w, 'agent-made');
    handSkill(w, 'hand-made');
    await withApp(w, async (call) => {
      const r = await call('GET', '/api/skills');
      assert.equal(r.status, 200);
      const by = Object.fromEntries((r.json as Row[]).map((s) => [s.name, s]));
      for (const k of ['name', 'description', 'path', 'scope', 'loads', 'last_used', 'market']) assert.ok(k in by['agent-made']!, `기존 칸 ${k}`);
      assert.equal(by['agent-made']!.origin, 'agent');
      assert.equal(by['agent-made']!.stage, 'active');
      assert.equal(by['agent-made']!.pinned, false);
      assert.equal(by['agent-made']!.last_used_at, null);
      assert.equal(by['hand-made']!.origin, 'unknown');
      assert.equal(by['hand-made']!.stage, null, '대상이 아닌 스킬은 단계가 없다');
      assert.equal(by['hand-made']!.pinned, false);
    });
  } finally { w.cleanup(); }
});

test('GET /api/skill-curate: 설정 · 마지막으로 돈 때 · 스킬마다 단계 · 보관된 것을 준다', async () => {
  const w = world();
  try {
    agentSkill(w, 'agent-made');
    await withApp(w, async (call) => {
      const r = await call('GET', '/api/skill-curate');
      assert.equal(r.status, 200);
      assert.deepEqual(r.json.settings, { enabled: true, stale_days: 14, archive_days: 30, every_days: 7 });
      assert.equal(r.json.last_run, null);
      assert.deepEqual(r.json.skills.map((s: Row) => [s.name, s.origin, s.stage]), [['agent-made', 'agent', 'active']]);
      assert.deepEqual(r.json.archived, []);
    });
  } finally { w.cleanup(); }
});

test('미리 보기는 옮기지 않고, 돌리기는 묵힘 · 보관으로 옮기며 보고 · 사건을 남긴다(사용자 손으로 넣은 스킬은 그대로)', async () => {
  const w = world();
  try {
    agentSkill(w, 'old-one');
    agentSkill(w, 'stale-one');
    handSkill(w, 'hand-made');
    age(w, 'old-one', 40);
    age(w, 'stale-one', 20);
    await withApp(w, async (call) => {
      const p = await call('GET', '/api/skill-curate/preview');
      assert.equal(p.status, 200);
      assert.equal(p.json.dryRun, true);
      assert.deepEqual(p.json.moved.map((m: Row) => [m.name, m.from, m.to]).sort(), [['old-one', 'active', 'archived'], ['stale-one', 'active', 'stale']]);
      assert.ok(p.json.moved.every((m: Row) => typeof m.reason === 'string' && m.days >= 20));
      assert.ok(p.json.skipped.some((s: Row) => s.name === 'hand-made'));
      assert.equal(getSkillRecord(w.db, 'old-one')!.stage, 'active', '미리 보기는 바꾸지 않는다');
      assert.deepEqual(skillEvents(w), []);

      const r = await call('POST', '/api/skill-curate/run', {});
      assert.equal(r.status, 200);
      assert.equal(r.json.dryRun, false);
      assert.equal(r.json.actor, 'user:web');
      assert.equal(r.json.moved.length, 2);
      assert.ok(existsSync(archivedDir(w, 'old-one')), '보관 폴더로 옮겼다(지우지 않음)');
      assert.ok(existsSync(join(w.db.home, 'skills', 'hand-made')), '손으로 넣은 스킬은 그대로');
      assert.equal(getSkillRecord(w.db, 'stale-one')!.stage, 'stale');
      const types = skillEvents(w).map((e) => e.type);
      assert.deepEqual(types.filter((t) => t === 'skill.curated').length, 2);
      assert.ok(types.includes('skill.curate_run'));

      const st = await call('GET', '/api/skill-curate');
      assert.equal(st.json.last_run.moved.length, 2);
      assert.deepEqual(st.json.archived.map((a: Row) => a.name), ['old-one']);
      const list = await call('GET', '/api/skills');
      assert.ok(!(list.json as Row[]).some((s) => s.name === 'old-one'), '보관된 것은 목록에서 빠진다');
      assert.equal((list.json as Row[]).find((s) => s.name === 'stale-one')!.stage, 'stale');
      const ar = await call('GET', '/api/skill-curate/archived');
      assert.equal(ar.status, 200);
      assert.deepEqual(ar.json.map((a: Row) => a.name), ['old-one']);
    });
  } finally { w.cleanup(); }
});

test('고정 · 고정 풀기 · 보관 · 되살리기: 웹의 사용자로 바꾸고 사건이 남는다', async () => {
  const w = world();
  try {
    agentSkill(w, 'mine');
    handSkill(w, 'hand-made');
    await withApp(w, async (call) => {
      const pin = await call('POST', '/api/skills/mine/pin');
      assert.equal(pin.status, 200);
      assert.equal(pin.json.pinned, 1);
      const blocked = await call('POST', '/api/skills/mine/archive');
      assert.equal(blocked.status, 409, '고정된 것은 보관하지 않는다');
      const unpin = await call('POST', '/api/skills/mine/unpin');
      assert.equal(unpin.status, 200);
      assert.equal(unpin.json.pinned, 0);
      const arch = await call('POST', '/api/skills/mine/archive');
      assert.equal(arch.status, 200);
      assert.equal(arch.json.stage, 'archived');
      assert.ok(existsSync(archivedDir(w, 'mine')));
      const hand = await call('POST', '/api/skills/hand-made/archive');
      assert.equal(hand.status, 403, '에이전트가 만든 것이 아니면 보관하지 않는다');
      const res = await call('POST', '/api/skills/mine/restore');
      assert.equal(res.status, 200);
      assert.equal(res.json.stage, 'active');
      assert.ok(existsSync(join(w.db.home, 'skills', 'mine', 'SKILL.md')));
      const none = await call('POST', '/api/skills/nope/restore');
      assert.equal(none.status, 404);
      const ev = skillEvents(w);
      assert.deepEqual(ev.map((e) => e.type), ['skill.pinned', 'skill.unpinned', 'skill.archived', 'skill.restored']);
      assert.ok(ev.every((e) => e.actor === 'user:web'));
    });
  } finally { w.cleanup(); }
});

test('Origin 없는 바꾸는 요청(에이전트 셸의 curl)은 403으로 거절하고 아무것도 바꾸지 않는다 — 읽기 · 미리 보기는 된다', async () => {
  const w = world();
  try {
    agentSkill(w, 'mine');
    age(w, 'mine', 40);
    await withApp(w, async (call) => {
      for (const [m, p] of [['POST', '/api/skill-curate/run'], ['POST', '/api/skills/mine/pin'], ['POST', '/api/skills/mine/unpin'], ['POST', '/api/skills/mine/archive'], ['POST', '/api/skills/mine/restore']] as const) {
        const r = await call(m, p, {}, { origin: false });
        assert.equal(r.status, 403, `${m} ${p}`);
        assert.equal(r.json.error.code, 'origin_required', `${m} ${p}`);
      }
      for (const patch of [{ skill_curate: false }, { skill_stale_days: 3 }, { skill_archive_days: 90 }, { skill_curate_every_days: 1 }]) {
        const r = await call('PATCH', '/api/settings', patch, { origin: false });
        assert.equal(r.status, 403, JSON.stringify(patch));
        assert.equal(r.json.error.code, 'origin_required');
      }
      const s = getSettings(w.db);
      assert.deepEqual([s.skill_curate, s.skill_stale_days, s.skill_archive_days, s.skill_curate_every_days], [true, 14, 30, 7]);
      assert.equal(getSkillRecord(w.db, 'mine')!.stage, 'active');
      assert.equal(getSkillRecord(w.db, 'mine')!.pinned, 0);
      assert.ok(existsSync(join(w.db.home, 'skills', 'mine')));
      assert.deepEqual(skillEvents(w), []);
      // 읽기는 Origin 없이도 된다.
      assert.equal((await call('GET', '/api/skill-curate')).status, 200);
      assert.equal((await call('GET', '/api/skill-curate/preview')).status, 200);
      assert.equal((await call('GET', '/api/skill-curate/archived')).status, 200);
      // 다른 설정은 지금처럼 Origin 없이도 바뀐다(이 단계가 넓히지 않는다).
      assert.equal((await call('PATCH', '/api/settings', { max_parallel: 4 }, { origin: false })).status, 200);
    });
  } finally { w.cleanup(); }
});

test('PATCH /api/settings: 웹 화면에서는 켜고 끄기 · 날수 · 주기를 바꾸고, 범위 밖 · 보관 ≤ 묵힘은 400', async () => {
  const w = world();
  try {
    await withApp(w, async (call) => {
      const r = await call('PATCH', '/api/settings', { skill_curate: false, skill_stale_days: 10, skill_archive_days: 20, skill_curate_every_days: 3 });
      assert.equal(r.status, 200);
      assert.deepEqual([r.json.skill_curate, r.json.skill_stale_days, r.json.skill_archive_days, r.json.skill_curate_every_days], [false, 10, 20, 3]);
      for (const patch of [{ skill_stale_days: 0 }, { skill_archive_days: 5 }, { skill_curate_every_days: 400 }]) {
        const b = await call('PATCH', '/api/settings', patch);
        assert.equal(b.status, 400, JSON.stringify(patch));
      }
      const st = await call('GET', '/api/skill-curate');
      assert.deepEqual(st.json.settings, { enabled: false, stale_days: 10, archive_days: 20, every_days: 3 });
    });
  } finally { w.cleanup(); }
});

test('명세(docs/spec/openapi.json)의 Skill · SkillCuratorStatus · ArchivedSkill 칸이 실제 응답의 칸과 같다', async () => {
  const spec = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'docs', 'spec', 'openapi.json'), 'utf8'));
  const keys = (name: string) => Object.keys(spec.components.schemas[name].properties).sort();
  const w = world();
  try {
    agentSkill(w, 'mine');
    agentSkill(w, 'gone');
    await withApp(w, async (call) => {
      await call('POST', '/api/skills/gone/archive');
      const list = await call('GET', '/api/skills');
      assert.deepEqual(Object.keys(list.json[0]).sort(), keys('Skill'));
      const st = await call('GET', '/api/skill-curate');
      assert.deepEqual(Object.keys(st.json).sort(), keys('SkillCuratorStatus'));
      assert.deepEqual(Object.keys(st.json.skills[0]).sort(), Object.keys(spec.components.schemas.SkillCuratorStatus.properties.skills.items.properties).sort());
      assert.deepEqual(Object.keys(st.json.archived[0]).sort(), keys('ArchivedSkill'));
      const pin = await call('POST', '/api/skills/mine/pin');
      assert.deepEqual(Object.keys(pin.json).sort(), keys('SkillRecord'));
      const p = await call('GET', '/api/skill-curate/preview');
      assert.deepEqual(Object.keys(p.json).sort(), keys('SkillCurateResult'));
    });
  } finally { w.cleanup(); }
});

test('화면 글(web/src/skillCurate.ts): 출처 · 마지막으로 쓰인 때 · 설정 한 줄 · 마지막 실행 · 결과 머리', () => {
  const trust = { builtin: '공식' };
  assert.equal(skillSourceText({ scope: 'global', origin: 'agent', stage: 'stale', market: null }, trust), '에이전트가 만듦');
  // unknown은 손으로 넣은 것과 이 기능 전에 에이전트가 만든 것을 가릴 수 없다 — "직접 만듦"이라 단정하지 않는다.
  assert.equal(skillSourceText({ scope: 'global', origin: 'unknown', stage: null, market: null }, trust), '출처 확인 못 함 · 정리 대상 아님');
  assert.equal(skillSourceText({ scope: 'global', origin: null, stage: null, market: null }, trust), '출처 확인 못 함 · 정리 대상 아님');
  assert.equal(skillSourceText({ scope: 'global', origin: 'market', stage: null, market: null }, trust), '마켓 · 정리 대상 아님');
  assert.equal(skillSourceText({ scope: 'project', origin: null, stage: null, market: null }, trust), '프로젝트');
  assert.equal(skillSourceText({ scope: 'global', origin: 'market', stage: null, market: { source: 'official', trust_level: 'builtin' } }, trust), 'official · 공식');
  assert.equal(isCurated({ scope: 'global', origin: 'unknown', stage: null }), false);
  assert.equal(lastUsedAt({ last_used: 5, last_used_at: 9 }), 9);
  assert.equal(lastUsedAt({ last_used: null, last_used_at: null }), null);
  assert.match(curateSettingsText({ enabled: true, stale_days: 14, archive_days: 30, every_days: 7 }), /^켜짐 — .*14일이면 묵힘, 30일이면 보관.*7일마다/);
  assert.match(curateSettingsText({ enabled: false, stale_days: 14, archive_days: 30, every_days: 7 }), /^꺼짐 — 자동으로 돌지 않습니다/);
  assert.match(lastRunText(null), /주기 하나를 기다린/);
  assert.equal(lastRunText({ auto: true, moved: [1], skipped: [], failed: [] }), '자동 — 옮김 1 · 건너뜀 0 · 못 함 0');
  assert.equal(moveText({ from: 'active', to: 'archived' }), '쓰는 중에서 보관으로');
  assert.match(curateResultTitle({ dryRun: true, moved: [1, 2] }), /^미리 보기 — 옮기지 않았습니다.*2개/);
  assert.match(curateResultTitle({ dryRun: false, moved: [] }), /옮긴 스킬이 없습니다/);
});
