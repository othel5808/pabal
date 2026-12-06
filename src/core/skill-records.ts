// 스킬의 출처 · 쓰임 기록(스킬 자동 정리의 바탕). 전역 스킬(<홈>/skills)만 다룬다 — 프로젝트 스킬(<프로젝트>/.iris/skills)은 대상이 아니다.
//
// 출처(origin): agent(에이전트가 save_skill로 제안하고 사용자가 승인함) | market(마켓에서 설치) | unknown(그 밖 — 손으로 넣은 것 · 이 기능 전의 것).
//  - 이름만으로 정하지 않는다. 승인 때 옮겨 놓은 SKILL.md의 내용 지문(sha256)을 남기고, 판정(skillOrigin)은 지금 파일의 지문이 같을 때만 agent로 본다.
//  - 이 기능 전에 있던 스킬은 모두 unknown(마켓 증거가 있으면 market)이다. 예전 사건 skill.saved에는 지문이 없어 지금 파일이 그때 것인지 확인할 수 없다.
//  - 사람이 손으로 넣은 스킬은 가릴 기록이 없어 unknown이다('user'라는 값은 두지 않는다).
// 쓰임: 본문이 실제로 모델에게 간 것을 Iris가 확인한 때만 센다(noteSkillUsed). 같은 범위(한 대화 턴 · 한 큐 실행) 안의 되풀이는 범위마다 한 번으로 센다(skill_use_scopes).
//  - native: load_skill 성공 · 요약 뒤 하네스가 다시 붙인 본문.
//  - CLI 실행기 대화 · 큐 작업자: 실행기가 이미 내 주는 도구 호출 · 결과(대화 기록 · 실행 로그)에서 스킬 파일 읽기를 찾는다(새 통로 없음).
//    파일 읽기 도구(Claude Code Read · ACP 읽기)의 경로, 또는 셸 명령에서 본문을 출력하는 읽기 명령이 글자 그대로의 스킬 파일 경로를 읽은 것만.
//    변수 · 명령 치환 · 글로브로 만든 경로, 파이프 · 출력 돌리기, 목록 밖 명령은 실제로 읽혔는지 확인할 수 없어 세지 않는다("Iris가 확인한 쓰임").
// stage · stage_at · pinned · archived_dir 칸은 정리 판정(src/core/skill-curator.ts)이 쓴다. 여기서는 묵힘이 다시 쓰이면 쓰는 중으로 돌리는 것만 한다(noteSkillUsed).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { Db, Row } from './db.ts';
import { now } from './util.ts';
import { archivedSkillExists, listSkills, type Skill } from '../agent/skills.ts';
import { readLock } from '../skills/hub.ts';

export type SkillOrigin = 'agent' | 'market' | 'unknown';

export interface SkillRecord {
  name: string;
  origin: SkillOrigin;
  created_at: number;
  content_hash: string | null;
  last_used_at: number | null;
  use_count: number;
  pinned: number;
  stage: string;
  stage_at: number | null;
  archived_dir: string | null;
  updated_at: number;
}

export function getSkillRecord(db: Db, name: string): SkillRecord | undefined {
  return db.get<SkillRecord>('SELECT * FROM skill_records WHERE name = ?', name);
}

function globalSkills(home: string): Skill[] {
  return listSkills(home, null, { all: true }).filter((s) => s.scope === 'global');
}

function globalSkill(home: string, name: string): Skill | undefined {
  return globalSkills(home).find((s) => s.name === name);
}

/** 파일 내용의 sha256. 읽지 못하면 null. */
export function fileHash(path: string): string | null {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
  } catch {
    return null;
  }
}

/** 지금 폴더에 마켓 증거가 있는가: 설치가 남긴 .iris-source.json 또는 잠금 기록의 이름. */
function marketEvidence(home: string, s: Skill): boolean {
  return existsSync(join(s.dir, '.iris-source.json')) || Boolean(readLock(home)[s.name]);
}

/**
 * 출처 판정(정리 대상 판정은 이것만 쓴다). 지금 전역 스킬 폴더에 마켓 증거가 있으면 market,
 * 기록이 agent이고 지금 SKILL.md의 지문이 기록과 같으면 agent, 그 밖(지문이 다름 · 파일 없음 · 기록 없음)은 unknown.
 * 지문이 다르면 사람이 손으로 고친 것인지 다른 스킬로 바뀐 것인지 가릴 수 없어 대상에서 뺀다.
 */
export function skillOrigin(db: Db, name: string): SkillOrigin {
  const s = globalSkill(db.home, name);
  if (!s) return 'unknown';
  if (marketEvidence(db.home, s)) return 'market';
  const rec = getSkillRecord(db, name);
  if (rec?.origin === 'agent' && rec.content_hash && fileHash(s.path) === rec.content_hash) return 'agent';
  return 'unknown';
}

/**
 * 승인(skill_proposal) 직전에 부른다: 이 승인이 출처를 agent로 남겨도 되는가.
 * 같은 이름의 전역 스킬이 없으면(새로 만듦) 된다. 있으면 그 폴더에 덮어쓰게 되는데(approvePendingSkill),
 * 마켓 증거가 있거나 기록이 agent가 아니면(손으로 넣은 것 · 이 기능 전의 것) 출처를 바꾸지 않는다.
 * 기록이 agent면(지문이 달라졌어도) 에이전트가 같은 이름으로 다시 승인받아 고친 것으로 보고 새 지문을 남긴다.
 */
export function agentApprovalRecords(db: Db, name: string): boolean {
  const s = globalSkill(db.home, name);
  if (!s) return true;
  if (marketEvidence(db.home, s)) return false;
  return getSkillRecord(db, name)?.origin === 'agent';
}

/** 승인으로 옮겨 놓은 에이전트 스킬: origin=agent, 만든 때=승인 시각, 지문=옮겨 놓은 SKILL.md. 쓰임 기록은 그대로 둔다. */
export function noteAgentSkillSaved(db: Db, name: string, dir: string, at = now()): void {
  const hash = fileHash(join(dir, 'SKILL.md'));
  db.run(
    `INSERT INTO skill_records (name, origin, created_at, content_hash, updated_at) VALUES (?, 'agent', ?, ?, ?)
     ON CONFLICT(name) DO UPDATE SET origin = 'agent', created_at = excluded.created_at, content_hash = excluded.content_hash, updated_at = excluded.updated_at`,
    name, at, hash, at,
  );
}

/** 마켓 설치 · 갱신: origin=market으로 덮는다(에이전트 기록이 있던 이름이어도 마켓이 이긴다). */
export function noteMarketSkill(db: Db, name: string, at = now()): void {
  db.run(
    `INSERT INTO skill_records (name, origin, created_at, content_hash, updated_at) VALUES (?, 'market', ?, NULL, ?)
     ON CONFLICT(name) DO UPDATE SET origin = 'market', content_hash = NULL, updated_at = excluded.updated_at`,
    name, at, at,
  );
}

/** 스킬을 지웠으면(iris skill rm · 웹의 지우기) 기록도 지운다. 같은 이름의 스킬이 보관돼 있으면 그 기록이므로 남긴다(스킬 자동 정리). */
export function forgetSkillRecord(db: Db, name: string): void {
  if (archivedSkillExists(db.home, name)) return;
  db.run('DELETE FROM skill_records WHERE name = ?', name);
  db.run('DELETE FROM skill_use_scopes WHERE name = ?', name);
}

/**
 * 지금 있는 전역 스킬마다 기록 한 줄이 있게 채운다(이 기능 전의 스킬 · 손으로 넣은 스킬). 마켓 증거가 있으면 market, 나머지는 unknown.
 * 이미 있는 줄은 마켓 증거가 생긴 것만 market으로 바꾼다. 폴더가 없어진 이름의 줄은 지우지 않는다(보관된 스킬 · 쓰임 수를 남긴다).
 */
export function syncSkillRecords(db: Db): void {
  const at = now();
  const lock = readLock(db.home);
  db.tx(() => {
    for (const s of globalSkills(db.home)) {
      const market = existsSync(join(s.dir, '.iris-source.json')) || Boolean(lock[s.name]);
      db.run("INSERT OR IGNORE INTO skill_records (name, origin, created_at, updated_at) VALUES (?, ?, ?, ?)", s.name, market ? 'market' : 'unknown', at, at);
      if (market) db.run("UPDATE skill_records SET origin = 'market', content_hash = NULL, updated_at = ? WHERE name = ? AND origin <> 'market'", at, s.name);
    }
  });
}

/** 기록 전체(먼저 지금 폴더와 맞춘다). 이름 순. */
export function listSkillRecords(db: Db): SkillRecord[] {
  syncSkillRecords(db);
  return db.all<SkillRecord>('SELECT * FROM skill_records ORDER BY name');
}

/**
 * 스킬 본문이 모델에게 간 것을 하나 센다. scope(한 대화 턴 · 한 큐 실행)마다 같은 스킬은 한 번만 센다 —
 * 이미 센 (스킬, 범위)는 skill_use_scopes에 남겨 두므로 다른 범위의 쓰임이 사이에 끼어도 다시 세지 않는다. scope가 없으면 매번 센다.
 * 기록이 없던 이름이면 줄을 만든다(출처는 마켓 증거로만 — 아니면 unknown). 센 것이면 true.
 */
export function noteSkillUsed(db: Db, name: string, opts: { at?: number; scope?: string | null } = {}): boolean {
  const at = opts.at ?? now();
  const scope = opts.scope ?? null;
  return db.tx(() => {
    if (scope && db.run('INSERT OR IGNORE INTO skill_use_scopes (name, scope, at) VALUES (?, ?, ?)', name, scope, at).changes === 0) return false;
    if (!getSkillRecord(db, name)) {
      const s = globalSkill(db.home, name);
      const origin = s && marketEvidence(db.home, s) ? 'market' : 'unknown';
      db.run('INSERT INTO skill_records (name, origin, created_at, last_used_at, use_count, updated_at) VALUES (?, ?, ?, ?, 1, ?)', name, origin, at, at, at);
      return true;
    }
    // 묵힘(stale)인 스킬이 다시 쓰이면 쓰는 중으로 돌린다(스킬 자동 정리). 보관된 스킬은 목록에 없어 여기로 오지 않는다 — 되살리기로만 돌아온다.
    db.run(
      `UPDATE skill_records SET use_count = use_count + 1, last_used_at = max(coalesce(last_used_at, 0), ?), updated_at = ?,
         stage_at = CASE WHEN stage = 'stale' THEN ? ELSE stage_at END, stage = CASE WHEN stage = 'stale' THEN 'active' ELSE stage END
       WHERE name = ?`,
      at, at, at, name,
    );
    return true;
  });
}

/** 여러 이름을 한꺼번에(실패해도 부른 쪽을 멈추지 않는다). */
export function noteSkillsUsed(db: Db, names: Iterable<string>, scope: string | null): void {
  for (const n of names) {
    try {
      noteSkillUsed(db, n, { scope });
    } catch {}
  }
}

// ───────────────────────── 실행기 출력에서 스킬 파일 읽기 찾기 ─────────────────────────

const real = (p: string): string => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

/** 전역 스킬 폴더(실제 경로) → 이름. 깊은 폴더가 먼저(분류 폴더 안의 스킬). */
function skillDirs(home: string): { dir: string; name: string }[] {
  return globalSkills(home).map((s) => ({ dir: real(s.dir), name: s.name })).sort((a, b) => b.dir.length - a.dir.length);
}

/** 경로 하나가 지금 있는 전역 스킬 폴더 안의 파일이면 그 스킬 이름. 숨은 폴더(.pending · .hub …)는 스킬 폴더가 아니다. */
function skillOfPath(path: string, dirs: { dir: string; name: string }[]): string | null {
  if (!isAbsolute(path)) return null;
  const abs = real(resolve(path));
  for (const d of dirs) {
    const rel = relative(d.dir, abs);
    if (rel && !rel.startsWith('..') && !isAbsolute(rel)) return d.name;
  }
  return null;
}

interface Word {
  value: string;
  /** 확인할 수 없는 부분(변수 · 명령 치환 · 글로브)이 있다. */
  opaque: boolean;
}
type Tok = { w: Word } | { op: string; fd?: string };

/** 셸 명령을 낱말과 연산자로 자른다. 따옴표를 벗기고, 낱말 맨 앞의 ~/ · $HOME/ · ${HOME}/ 만 사용자 홈으로 푼다. 그 밖의 $ · ` · 글로브는 "확인할 수 없음"으로 표시한다. */
function lex(cmd: string, userHome: string): Tok[] | null {
  const out: Tok[] = [];
  let i = 0;
  let cur: Word | null = null;
  const start = () => (cur ??= { value: '', opaque: false });
  // 닫힌 함수들이 cur를 바꾸므로 지금 값은 이것으로 읽는다(타입 좁히기가 틀리지 않게).
  const curWord = (): Word | null => cur;
  const end = () => {
    if (cur) out.push({ w: cur });
    cur = null;
  };
  const homePrefix = (rest: string, quoted: boolean): number => {
    if (!quoted && rest.startsWith('~/')) return 1;
    if (rest.startsWith('$HOME/')) return 5;
    if (rest.startsWith('${HOME}/')) return 7;
    return 0;
  };
  while (i < cmd.length) {
    const c = cmd[i]!;
    if (c === ' ' || c === '\t') { end(); i++; continue; }
    if (c === '\n' || c === ';') { end(); out.push({ op: ';' }); i++; continue; }
    if (c === '&' || c === '|') {
      end();
      if (cmd[i + 1] === c) { out.push({ op: c + c }); i += 2; continue; }
      if (c === '&' && cmd[i + 1] === '>') { out.push({ op: '>', fd: '&' }); i += 2; if (cmd[i] === '>') i++; continue; }
      out.push({ op: c }); // '|' 파이프, '&' 뒤로 돌림
      i++;
      continue;
    }
    if (c === '>' || c === '<') {
      // 바로 앞 낱말이 숫자뿐이면 그것이 돌리는 출력 번호다(2>/dev/null).
      const w = curWord();
      let fd: string | undefined;
      if (w && /^\d+$/.test(w.value) && !w.opaque) { fd = w.value; cur = null; } else end();
      i++;
      if (cmd[i] === '>' || cmd[i] === '&') i++;
      out.push({ op: c, fd });
      continue;
    }
    if (c === '(' || c === ')' || c === '{' || c === '}') {
      if (c === '{' || c === '}') { start(); cur!.value += c; i++; continue; }
      return null; // 하위 셸은 보지 않는다
    }
    if (c === '\\') { start(); if (i + 1 < cmd.length) cur!.value += cmd[i + 1]; i += 2; continue; }
    if (c === "'") {
      start();
      const j = cmd.indexOf("'", i + 1);
      if (j < 0) return null;
      cur!.value += cmd.slice(i + 1, j);
      i = j + 1;
      continue;
    }
    if (c === '"') {
      start();
      i++;
      while (i < cmd.length && cmd[i] !== '"') {
        const d = cmd[i]!;
        if (d === '\\' && i + 1 < cmd.length && '$`"\\\n'.includes(cmd[i + 1]!)) { cur!.value += cmd[i + 1]; i += 2; continue; }
        if (d === '$') {
          const n = cur!.value === '' ? homePrefix(cmd.slice(i), true) : 0;
          if (n) { cur!.value += `${userHome}/`; i += n + 1; continue; }
          cur!.opaque = true;
        }
        if (d === '`') cur!.opaque = true;
        cur!.value += d;
        i++;
      }
      if (i >= cmd.length) return null;
      i++;
      continue;
    }
    // 따옴표 밖
    const w0 = curWord();
    const fresh = !w0 || w0.value === '';
    if (fresh && (c === '~' || c === '$')) {
      const n = homePrefix(cmd.slice(i), false);
      if (n) { start(); cur!.value += `${userHome}/`; i += n + 1; continue; }
    }
    start();
    if (c === '$' || c === '`' || c === '*' || c === '?' || c === '[') cur!.opaque = true;
    cur!.value += c;
    i++;
  }
  end();
  return out;
}

/** 본문을 출력하는 읽기 명령(이 목록만). sed는 -n …p 꼴만. */
const READERS = new Set(['cat', 'head', 'tail', 'sed', 'nl', 'less', 'more', 'bat']);
const SHELLS = /^(?:\S*\/)?(?:ba|z)?sh$/;

/** 토막을 나누는 연산자. */
const SEPS = new Set(['&&', '||', ';', '&']);

function readsInTokens(toks: Tok[], dirs: { dir: string; name: string }[], userHome: string, depth: number): string[] {
  const out: string[] = [];
  // &&, ||, ;, & 로 나눈 토막마다 본다. before = 토막 앞의 연산자.
  const segs: { toks: Tok[]; before: string | null }[] = [{ toks: [], before: null }];
  for (const t of toks) {
    if ('op' in t && SEPS.has(t.op)) segs.push({ toks: [], before: t.op });
    else segs.at(-1)!.toks.push(t);
  }
  // 끝의 빈 토막(맨 끝의 ; · 줄바꿈)은 버린다. 끝이 &(뒤로 돌림)면 마지막 토막이 비어 아무것도 확인되지 않는다.
  while (segs.length > 1 && !segs.at(-1)!.toks.length && segs.at(-1)!.before === ';') segs.pop();
  // 우리가 아는 것은 명령 전체가 성공했다는 것(종료 코드 0 · 오류 아닌 결과)뿐이다. 그것이 이 토막의 실행 · 성공을 뜻할 때만 센다:
  // 뒤의 연산자가 모두 &&이고(그 사이에 ; · & · || 가 있으면 전체 종료 코드는 이 토막과 상관없다),
  // 바로 앞이 ||가 아닐 때(앞이 ||면 앞 토막이 성공해 이 토막은 건너뛰었을 수 있다). 예: false && cat <경로> || true 는 세지 않는다.
  const confirmed = (k: number): boolean => segs[k]!.before !== '||' && segs.slice(k + 1).every((x) => x.before === '&&');
  for (let k = 0; k < segs.length; k++) {
    if (!confirmed(k)) continue;
    const seg = segs[k]!.toks;
    // 파이프 · 표준 출력 돌리기가 있으면 본문이 모델에게 가지 않을 수 있다.
    if (seg.some((t) => 'op' in t && (t.op === '|' || (t.op === '>' && t.fd !== '2')))) continue;
    // 돌리기의 대상 낱말(2>/dev/null, < 파일)은 인자가 아니다.
    const words: Word[] = [];
    for (let j = 0; j < seg.length; j++) {
      const t = seg[j]!;
      if ('op' in t) { if (seg[j + 1] && 'w' in seg[j + 1]!) j++; continue; }
      words.push(t.w);
    }
    let a = 0;
    while (a < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[a]!.value)) a++; // 앞의 변수 지정
    const cmd = words[a];
    if (!cmd || cmd.opaque) continue;
    const args = words.slice(a + 1);
    // bash -lc '…' · zsh -c '…': 안쪽 글을 같은 규칙으로 본다.
    if (SHELLS.test(cmd.value) && depth < 2) {
      const ci = args.findIndex((w) => /^-[a-z]*c[a-z]*$/.test(w.value));
      const inner = ci >= 0 ? args[ci + 1] : undefined;
      if (inner && !inner.opaque) {
        const t = lex(inner.value, userHome);
        if (t) out.push(...readsInTokens(t, dirs, userHome, depth + 1));
      }
      continue;
    }
    const base = cmd.value.split('/').at(-1)!;
    if (!READERS.has(base)) continue;
    if (base === 'sed' && !(args.some((w) => w.value === '-n') && args.some((w) => !w.value.startsWith('-') && /p$/.test(w.value)))) continue;
    for (const w of args) {
      if (w.opaque || w.value.startsWith('-')) continue;
      const name = skillOfPath(w.value, dirs);
      if (name) out.push(name);
    }
  }
  return out;
}

const uniq = (xs: string[]): string[] => [...new Set(xs)];

/**
 * 셸 명령 하나가 읽은 스킬들(지금 있는 전역 스킬만). home = Iris 데이터 홈, userHome = ~ · $HOME을 풀 사용자 홈.
 * 세는 것: && · || · ; 로 나눈 한 토막이 읽기 명령(cat · head · tail · sed -n …p · nl · less · more · bat)이고, 인자 하나가
 * 글자 그대로의 스킬 파일 경로이며, 그 토막의 출력이 > · >> · | 로 다른 곳에 가지 않을 때. bash -lc '…'는 안쪽을 본다.
 * 부른 쪽은 명령 전체가 성공했을 때만 이 결과를 쓴다. 그래서 전체 성공이 그 토막의 실행 · 성공을 뜻하는 자리(뒤가 모두 && · 바로 앞이 ||가 아님)의 토막만 센다.
 */
export function skillReadsFromCommand(cmd: string, home: string, userHome: string = homedir()): string[] {
  const toks = lex(cmd, userHome);
  if (!toks) return [];
  return uniq(readsInTokens(toks, skillDirs(home), userHome, 0));
}

/** 도구 호출 하나가 읽은 스킬들. 파일 읽기 도구(Read · read)는 경로, 셸(Bash · bash)은 명령으로 본다. 그 밖의 도구는 읽기로 치지 않는다. */
export function skillReadFromTool(tool: string, input: Row, home: string, userHome: string = homedir()): string[] {
  if (tool === 'Read' || tool === 'read') {
    const p = String(input?.file_path ?? input?.path ?? '');
    const name = p ? skillOfPath(p.startsWith('~/') ? join(userHome, p.slice(2)) : p, skillDirs(home)) : null;
    return name ? [name] : [];
  }
  // 뒤로 돌린 셸(run_in_background)은 결과가 본문 없이 곧바로 돌아온다 — 읽혔는지 확인할 수 없다.
  if (tool === 'Bash' || tool === 'bash') return typeof input?.command === 'string' && !input.run_in_background ? skillReadsFromCommand(input.command, home, userHome) : [];
  return [];
}

/**
 * 실행기 출력(JSON 줄)을 한 줄씩 받아 확인된 스킬 읽기를 모은다. CLI 대화(cli-turn)와 큐 작업 로그(skillReadsFromLog)가 같이 쓴다.
 * Claude Code: 도구 호출(Read · Bash)을 기억했다가 짝이 되는 결과가 오류가 아니면. Codex: 끝난 command_execution의 종료 코드가 0이면.
 */
export function skillReadTracker(home: string, userHome: string = homedir()): { event: (ev: Row) => string[]; found: Set<string> } {
  const pending = new Map<string, string[]>();
  const found = new Set<string>();
  const confirm = (names: string[]): string[] => {
    for (const n of names) found.add(n);
    return names;
  };
  return {
    found,
    event: (ev: Row): string[] => {
      if (ev?.type === 'assistant' && Array.isArray(ev.message?.content)) {
        for (const b of ev.message.content as Row[]) {
          if (b?.type !== 'tool_use' || (b.name !== 'Read' && b.name !== 'Bash') || !b.id) continue;
          const names = skillReadFromTool(b.name, b.input ?? {}, home, userHome);
          if (names.length) pending.set(String(b.id), names);
        }
        return [];
      }
      if (ev?.type === 'user' && Array.isArray(ev.message?.content)) {
        const got: string[] = [];
        for (const b of ev.message.content as Row[]) {
          if (b?.type !== 'tool_result') continue;
          const names = pending.get(String(b.tool_use_id));
          if (!names) continue;
          pending.delete(String(b.tool_use_id));
          if (!b.is_error) got.push(...confirm(names));
        }
        return got;
      }
      if (ev?.type === 'item.completed' && ev.item?.type === 'command_execution' && ev.item.exit_code === 0 && typeof ev.item.command === 'string') {
        return confirm(skillReadsFromCommand(ev.item.command, home, userHome));
      }
      return [];
    },
  };
}

/** 큐 실행 로그 하나에서 확인된 스킬 읽기(한 실행 안에서는 한 번). native 작업자 로그는 보지 않는다(load_skill로 이미 센다). */
export function skillReadsFromLog(text: string, home: string, userHome: string = homedir()): string[] {
  const t = skillReadTracker(home, userHome);
  for (const line of text.split('\n')) {
    if (!line.startsWith('{')) continue;
    let ev: Row;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    t.event(ev);
  }
  return [...t.found];
}
