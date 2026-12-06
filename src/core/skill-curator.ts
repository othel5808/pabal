// 스킬 자동 정리(작업 t_gmhxqadr의 2/4): 에이전트가 만든 전역 스킬을 쓰임에 따라 쓰는 중(active) → 묵힘(stale) → 보관(archived)으로 옮긴다.
//
// 대상: 출처 판정(skillOrigin, src/core/skill-records.ts)이 agent라고 하는 것만 — 표의 origin 칸만 보지 않는다(지금 폴더의 마켓 증거 · SKILL.md 지문까지 맞춰 본다).
//       고정(pinned)된 것은 옮기지 않는다. 마켓 · 출처 모름 스킬은 건드리지 않는다.
// 기준 시각: 마지막으로 쓰인 때(없으면 만든 때). 되살리기 · 고정 · 고정 풀기는 그때부터 다시 센다(쓰는 중으로 들어간 때 stage_at) — 셋 가운데 가장 늦은 때.
//  stage_at은 쓰는 중으로 들어간 때(되살리기 · 고정 바꿈 · 다시 쓰임)와 보관된 때만 적는다. 묵힘으로 옮길 때는 그대로 두어,
//  되살린 뒤 묵힘이 된 스킬도 되살린 때부터 센다(묵힘 다음 날 보관되지 않게).
// 단계: 지난 날수 ≥ 보관 날수 → 보관, ≥ 묵힘 날수 → 묵힘. 정리는 앞으로만 옮긴다(묵힘 → 쓰는 중은 다시 쓰임 · 되살리기 · 고정으로만).
//  - 묵힘: 표시만(stage). 목록 · load_skill에 그대로 나온다. 다시 쓰이면 noteSkillUsed가 쓰는 중으로 돌린다.
//  - 보관: 폴더를 <홈>/skills/.archive/<원래 자리>로 옮긴다(지우지 않는다). 점 폴더라 listSkills가 건너뛰어 프롬프트 목록에서 빠진다. 되살리기로만 돌아온다.
// 바꾸는 동작(실제 돌리기 · 고정 · 보관 · 되살리기 · 설정)은 사용자 이름표(user:*)만 — 에이전트 이름표 · Iris 안의 에이전트는 거절한다.
// 자동 실행(auto: iris serve의 주기 실행)은 설정 skill_curate가 꺼져 있으면 아무것도 하지 않는다. 사람이 부르는 미리 보기 · 돌리기는 꺼져 있어도 된다.
import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { Db } from './db.ts';
import { IrisError, now, parseJson } from './util.ts';
import { emit } from './events.ts';
import { byUser } from './decisions.ts';
import { getSettings } from './settings.ts';
import { getSkillRecord, skillOrigin, syncSkillRecords, type SkillOrigin, type SkillRecord } from './skill-records.ts';
import { archiveRoot, archivedSkillExists, listArchivedSkillDirs, listSkills, type Skill } from '../agent/skills.ts';

export const DAY_MS = 86_400_000;

export type SkillStage = 'active' | 'stale' | 'archived';
const RANK: Record<SkillStage, number> = { active: 0, stale: 1, archived: 2 };
const STAGE_LABEL: Record<SkillStage, string> = { active: '쓰는 중', stale: '묵힘', archived: '보관' };

/** 자동 실행의 처리자 이름표(사건에 남는다). */
export const CURATOR_ACTOR = 'system:skill-curator';

/** 지난 날수와 그에 맞는 단계. 시각은 인자로만 받는다(순수 함수). */
export function judgeStage(baseAt: number, at: number, o: { staleDays: number; archiveDays: number }): { stage: SkillStage; days: number } {
  const days = daysSince(baseAt, at);
  return { stage: days >= o.archiveDays ? 'archived' : days >= o.staleDays ? 'stale' : 'active', days };
}

/** 기준 시각에서 지난 온 날수(내림). */
export function daysSince(baseAt: number, at: number): number {
  return Math.max(0, Math.floor((at - baseAt) / DAY_MS));
}

/** 기준 시각: 마지막으로 쓰인 때 · 만든 때 · 쓰는 중으로 들어간 때(되살리기 · 고정 바꿈) 가운데 가장 늦은 때. 묵힘이어도 같다(묵힘 전환은 stage_at을 바꾸지 않는다). */
export function baseTime(rec: Pick<SkillRecord, 'created_at' | 'last_used_at' | 'stage' | 'stage_at'>): number {
  return Math.max(rec.created_at, rec.last_used_at ?? 0, rec.stage !== 'archived' ? rec.stage_at ?? 0 : 0);
}

function stageOf(rec: SkillRecord | undefined): SkillStage {
  return rec?.stage === 'stale' ? 'stale' : 'active';
}

const ymd = (t: number): string => new Date(t).toLocaleDateString('sv-SE');

function reasonText(rec: SkillRecord, base: number, days: number, to: SkillStage, s: { skill_stale_days: number; skill_archive_days: number }): string {
  const from = rec.last_used_at !== null && rec.last_used_at >= base ? `마지막으로 쓰인 날(${ymd(base)})` : rec.created_at >= base ? `만든 날(${ymd(base)}, 쓰인 적 없음)` : `다시 세기 시작한 날(${ymd(base)}, 되살리기 · 고정 바꿈)`;
  return `${from}부터 ${days}일 지남 — ${STAGE_LABEL[to]} 기준 ${to === 'archived' ? s.skill_archive_days : s.skill_stale_days}일`;
}

function assertUser(actor: string | null | undefined, what: string): void {
  if (!byUser(actor)) throw new IrisError('forbidden', `${what}는 사용자만 합니다(처리자: ${actor || '(없음)'}). 에이전트는 스킬 정리를 바꿀 수 없습니다 — 필요하면 사용자에게 말하세요.`, 403);
}

function globalSkill(home: string, name: string): Skill | undefined {
  return listSkills(home, null, { all: true }).find((s) => s.scope === 'global' && s.name === name);
}

// ───────────────────────── 돌리기 ─────────────────────────

export interface CurateMove {
  name: string;
  from: SkillStage;
  to: SkillStage;
  /** 마지막으로 쓰인 때(ms). 쓰인 적 없으면 null. */
  last_used_at: number | null;
  created_at: number;
  /** 지난 날수를 센 기준 시각. */
  base_at: number;
  days: number;
  reason: string;
}

export interface CurateSkip {
  name: string;
  reason: string;
}

export interface CurateResult {
  at: number;
  dryRun: boolean;
  auto: boolean;
  /** 자동 실행인데 설정이 꺼져 있어 아무것도 하지 않았다. */
  off: boolean;
  actor: string;
  moved: CurateMove[];
  skipped: CurateSkip[];
  /** 옮기려 했으나 못 한 것(같은 이름이 이미 보관돼 있음 · 폴더 옮기기 실패). */
  failed: CurateSkip[];
}

/** 보관 폴더에서의 자리: <홈>/skills/<분류>/<이름> → <홈>/skills/.archive/<분류>/<이름>. */
function archiveTarget(home: string, s: Skill): string {
  return join(archiveRoot(home), relative(join(home, 'skills'), s.dir));
}

/** 보관할 수 없는 까닭(같은 이름이 이미 보관돼 있음). 없으면 null. */
function archiveConflict(home: string, s: Skill): string | null {
  if (archivedSkillExists(home, s.name) || existsSync(archiveTarget(home, s))) return `같은 이름의 스킬이 이미 보관돼 있어 덮지 않습니다(${s.name})`;
  return null;
}

/** 폴더를 보관 자리로 옮기고 기록을 보관으로 바꾼다(지우지 않는다). */
function moveToArchive(db: Db, s: Skill, at: number): void {
  const target = archiveTarget(db.home, s);
  mkdirSync(dirname(target), { recursive: true });
  renameSync(s.dir, target);
  db.run("UPDATE skill_records SET stage = 'archived', stage_at = ?, archived_dir = ?, updated_at = ? WHERE name = ?", at, relative(join(db.home, 'skills'), target), at, s.name);
}

/**
 * 정리를 한 번 돈다. dryRun이면 옮길 목록(이름 · 지금 단계 → 새 단계 · 마지막으로 쓰인 때 · 지난 날수 · 까닭)만 돌려주고 파일 · DB · 사건을 바꾸지 않는다.
 * 실제로 돌면 옮긴 스킬마다 사건 skill.curated, 한 번 돈 보고는 사건 skill.curate_run과 마지막으로 돈 때(lastCurateRun)로 남긴다.
 * auto: iris serve의 주기 실행 — 처리자는 CURATOR_ACTOR, 설정이 꺼져 있으면 아무것도 하지 않는다(off). 사람이 부르는 실제 돌리기는 사용자 이름표만.
 */
export function curate(db: Db, o: { now?: number; dryRun?: boolean; actor?: string; auto?: boolean } = {}): CurateResult {
  const at = o.now ?? now();
  const dryRun = Boolean(o.dryRun);
  const auto = Boolean(o.auto);
  const settings = getSettings(db);
  const actor = auto ? CURATOR_ACTOR : o.actor ?? '';
  const result: CurateResult = { at, dryRun, auto, off: false, actor, moved: [], skipped: [], failed: [] };
  if (auto && !settings.skill_curate) return { ...result, off: true };
  if (!auto && !dryRun) assertUser(actor, '스킬 정리 돌리기');
  const days = { staleDays: settings.skill_stale_days, archiveDays: settings.skill_archive_days };

  for (const s of listSkills(db.home, null, { all: true }).filter((x) => x.scope === 'global')) {
    const rec = getSkillRecord(db, s.name);
    if (rec?.pinned) { result.skipped.push({ name: s.name, reason: '고정됨' }); continue; }
    const origin = skillOrigin(db, s.name);
    if (origin !== 'agent' || !rec) { result.skipped.push({ name: s.name, reason: `대상 아님(출처: ${origin === 'market' ? '마켓' : '출처 모름'})` }); continue; }
    const base = baseTime(rec);
    const j = judgeStage(base, at, days);
    const from = stageOf(rec);
    if (RANK[j.stage] <= RANK[from]) continue;
    const move: CurateMove = { name: s.name, from, to: j.stage, last_used_at: rec.last_used_at, created_at: rec.created_at, base_at: base, days: j.days, reason: reasonText(rec, base, j.days, j.stage, settings) };
    if (j.stage === 'archived') {
      const conflict = archiveConflict(db.home, s);
      if (conflict) { result.failed.push({ name: s.name, reason: conflict }); continue; }
    }
    if (!dryRun) {
      try {
        if (j.stage === 'archived') moveToArchive(db, s, at);
        // 묵힘은 표시만 — stage_at(다시 세기 시작한 때)은 그대로 둔다.
        else db.run("UPDATE skill_records SET stage = 'stale', updated_at = ? WHERE name = ?", at, s.name);
      } catch (e) {
        result.failed.push({ name: s.name, reason: `옮기지 못함: ${(e as Error).message}` });
        continue;
      }
    }
    result.moved.push(move);
  }

  if (dryRun) return result;
  for (const m of result.moved) {
    emit(db, { type: 'skill.curated', actor, message: `스킬 정리: ${m.name} ${STAGE_LABEL[m.from]} → ${STAGE_LABEL[m.to]} (${m.reason})`, data: { ...m } });
  }
  emit(db, {
    type: 'skill.curate_run', actor,
    message: `스킬 정리를 돎${auto ? '(자동)' : ''}: 옮김 ${result.moved.length} · 건너뜀 ${result.skipped.length} · 실패 ${result.failed.length}`,
    data: { at, auto, moved: result.moved, skipped: result.skipped, failed: result.failed },
  });
  db.run("INSERT INTO meta (key, value) VALUES ('skill_curate_last', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify({ at, auto, actor, moved: result.moved, skipped: result.skipped, failed: result.failed }));
  return result;
}

export interface CurateRunReport {
  at: number;
  auto: boolean;
  actor: string;
  moved: CurateMove[];
  skipped: CurateSkip[];
  failed: CurateSkip[];
}

/** 마지막으로 실제로 돈 정리의 보고(미리 보기 · 꺼져서 건너뛴 자동 실행은 남기지 않는다). 없으면 null. */
export function lastCurateRun(db: Db): CurateRunReport | null {
  const row = db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'skill_curate_last'");
  return row ? parseJson<CurateRunReport | null>(row.value, null) : null;
}

/** 주기 실행이 지금 돌 때인가: 켜져 있고, 돈 적이 없거나 마지막으로 돈 뒤 skill_curate_every_days가 지났다. */
export function curateDue(db: Db, at: number = now()): boolean {
  const s = getSettings(db);
  if (!s.skill_curate) return false;
  const last = lastCurateRun(db);
  return !last || at - last.at >= s.skill_curate_every_days * DAY_MS;
}

// ───────────────────────── 사용자 동작 ─────────────────────────

/** 고정 · 고정 풀기. 출처와 상관없이 지금 있는 전역 스킬이면 받는다(정리 대상은 어차피 에이전트 스킬뿐). 바꾸면 쓰는 중으로 두고 그때부터 다시 센다. */
export function pinSkill(db: Db, name: string, pinned: boolean, actor: string, at: number = now()): SkillRecord {
  assertUser(actor, pinned ? '스킬 고정' : '스킬 고정 풀기');
  if (!globalSkill(db.home, name)) {
    if (archivedSkillExists(db.home, name)) throw new IrisError('bad_state', `보관된 스킬입니다: ${name}. 되살린 뒤 고정하세요.`, 409);
    throw new IrisError('not_found', `그런 전역 스킬이 없습니다: ${name}`, 404);
  }
  syncSkillRecords(db);
  const rec = getSkillRecord(db, name)!;
  if (Boolean(rec.pinned) === pinned) return rec;
  db.run("UPDATE skill_records SET pinned = ?, stage = 'active', stage_at = ?, updated_at = ? WHERE name = ?", pinned ? 1 : 0, at, at, name);
  emit(db, { type: pinned ? 'skill.pinned' : 'skill.unpinned', actor, message: `스킬 ${pinned ? '고정' : '고정 풀기'}: ${name}`, data: { name, from_stage: rec.stage } });
  return getSkillRecord(db, name)!;
}

/** 손으로 보관. 에이전트가 만든 스킬(skillOrigin = agent)만 — 마켓 · 출처 모름은 거절. 고정된 것도 거절(먼저 고정을 푼다). */
export function archiveSkill(db: Db, name: string, actor: string, at: number = now()): SkillRecord {
  assertUser(actor, '스킬 보관');
  const s = globalSkill(db.home, name);
  if (!s) throw new IrisError('not_found', `그런 전역 스킬이 없습니다: ${name}`, 404);
  const conflict = archiveConflict(db.home, s);
  if (conflict) throw new IrisError('conflict', conflict, 409);
  const origin = skillOrigin(db, name);
  if (origin !== 'agent') throw new IrisError('forbidden', `에이전트가 만든 스킬만 보관합니다(${name}의 출처: ${origin === 'market' ? '마켓' : '출처 모름'}). 지우려면 iris skill rm.`, 403);
  const rec = getSkillRecord(db, name)!;
  if (rec.pinned) throw new IrisError('bad_state', `고정된 스킬은 보관하지 않습니다: ${name}. 먼저 고정을 푸세요.`, 409);
  moveToArchive(db, s, at);
  emit(db, { type: 'skill.archived', actor, message: `스킬 보관: ${name}`, data: { name, from: stageOf(rec), to: 'archived', last_used_at: rec.last_used_at, days: daysSince(baseTime(rec), at) } });
  return getSkillRecord(db, name)!;
}

/** 되살리기: 보관 폴더 → 원래 자리. 같은 이름의 전역 스킬이 있으면 거절. 쓰는 중으로 돌리고 그때부터 다시 센다(바로 다시 보관되지 않게). */
export function restoreSkill(db: Db, name: string, actor: string, at: number = now()): SkillRecord {
  assertUser(actor, '스킬 되살리기');
  const a = listArchivedSkillDirs(db.home).find((x) => x.name === name);
  if (!a) throw new IrisError('not_found', `보관된 스킬이 아닙니다: ${name}`, 404);
  const target = join(db.home, 'skills', relative(archiveRoot(db.home), a.dir));
  if (globalSkill(db.home, name) || existsSync(target)) throw new IrisError('conflict', `같은 이름의 스킬이 이미 있어 되살리지 않습니다: ${name}. 있는 것을 먼저 옮기거나 지우세요.`, 409);
  mkdirSync(dirname(target), { recursive: true });
  renameSync(a.dir, target);
  // 비게 된 보관 쪽 분류 폴더는 치운다(보관 폴더 자체는 둔다).
  for (let d = dirname(a.dir); d !== archiveRoot(db.home) && d.startsWith(archiveRoot(db.home)); d = dirname(d)) {
    try {
      if (readdirSync(d).length) break;
      rmdirSync(d);
    } catch {
      break;
    }
  }
  const before = getSkillRecord(db, name);
  if (before) db.run("UPDATE skill_records SET stage = 'active', stage_at = ?, archived_dir = NULL, updated_at = ? WHERE name = ?", at, at, name);
  else db.run("INSERT INTO skill_records (name, origin, created_at, stage, stage_at, updated_at) VALUES (?, 'unknown', ?, 'active', ?, ?)", name, at, at, at);
  emit(db, { type: 'skill.restored', actor, message: `스킬 되살리기: ${name}`, data: { name, from: 'archived', to: 'active', archived_at: before?.stage === 'archived' ? before.stage_at : null } });
  return getSkillRecord(db, name)!;
}

// ───────────────────────── 보기 ─────────────────────────

export interface ArchivedSkill {
  name: string;
  category: string;
  /** 보관 폴더 안의 자리(<홈>/skills 기준). */
  dir: string;
  origin: SkillOrigin | string;
  archived_at: number | null;
  last_used_at: number | null;
  use_count: number;
}

/** 보관된 스킬 목록(보관 폴더를 본다 — 기록이 없어도 나온다). 이름 순. */
export function listArchivedSkills(db: Db): ArchivedSkill[] {
  return listArchivedSkillDirs(db.home).map((a) => {
    const rec = getSkillRecord(db, a.name);
    return {
      name: a.name, category: a.category, dir: relative(join(db.home, 'skills'), a.dir), origin: rec?.origin ?? 'unknown',
      archived_at: rec?.stage === 'archived' ? rec.stage_at : null, last_used_at: rec?.last_used_at ?? null, use_count: rec?.use_count ?? 0,
    };
  });
}

export interface CuratedSkillRow {
  name: string;
  category: string;
  origin: SkillOrigin;
  stage: SkillStage;
  pinned: boolean;
  last_used_at: number | null;
  use_count: number;
  created_at: number | null;
  /** 지난 날수를 세는 기준 시각과 지난 날수. 기록이 없으면 null. */
  base_at: number | null;
  days: number | null;
}

export interface CuratorStatus {
  settings: { enabled: boolean; stale_days: number; archive_days: number; every_days: number };
  last_run: CurateRunReport | null;
  /** 지금 있는 전역 스킬마다(이름 순). */
  skills: CuratedSkillRow[];
  archived: ArchivedSkill[];
}

/** 상태 보기(읽기만 — DB를 바꾸지 않는다). */
export function curatorStatus(db: Db, at: number = now()): CuratorStatus {
  const s = getSettings(db);
  const skills = listSkills(db.home, null, { all: true })
    .filter((x) => x.scope === 'global')
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((x): CuratedSkillRow => {
      const rec = getSkillRecord(db, x.name);
      const base = rec ? baseTime(rec) : null;
      return {
        name: x.name, category: x.category, origin: skillOrigin(db, x.name), stage: stageOf(rec), pinned: Boolean(rec?.pinned),
        last_used_at: rec?.last_used_at ?? null, use_count: rec?.use_count ?? 0, created_at: rec?.created_at ?? null,
        base_at: base, days: base === null ? null : daysSince(base, at),
      };
    });
  return {
    settings: { enabled: s.skill_curate, stale_days: s.skill_stale_days, archive_days: s.skill_archive_days, every_days: s.skill_curate_every_days },
    last_run: lastCurateRun(db), skills, archived: listArchivedSkills(db),
  };
}
