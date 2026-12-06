// 스킬: <홈>/skills/[<분류>/]<이름>/SKILL.md 와 <프로젝트>/.iris/skills/<이름>/SKILL.md.
// 형식은 Hermes·agentskills.io와 같다(frontmatter + 본문 + references/ templates/ scripts/ assets/).
// 시스템 프롬프트에는 이름과 한 줄 설명만 넣고, 본문은 필요할 때 load_skill로 불러온다.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

export interface Skill {
  name: string;
  description: string;
  /** SKILL.md 경로 */
  path: string;
  dir: string;
  scope: 'global' | 'project';
  category: string;
  tags: string[];
  /** 이 낱말이 요청에 나오면 하네스가 먼저 알려 준다. frontmatter의 triggers, 없으면 이름과 태그. */
  triggers: string[];
  version: string;
  platforms: string[];
  /** 마켓에서 설치한 것이면 그 출처. */
  source: string | null;
}

/** frontmatter에 쓰이는 만큼의 YAML: 키: 값, 두세 단계 중첩, 목록([a, b] 와 - a), 여러 줄 글(| 와 >). */
export function parseFrontmatter(text: string): { meta: Record<string, any>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { meta: {}, body: text };
  const lines = m[1]!.split(/\r?\n/);
  const scalar = (v: string): any => {
    const t = v.trim();
    if (t === '') return '';
    if (/^\[.*\]$/.test(t)) return t.slice(1, -1).split(',').map((x) => scalar(x)).filter((x) => x !== '');
    if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) return t.slice(1, -1);
    if (t === 'true') return true;
    if (t === 'false') return false;
    return t;
  };
  let i = 0;
  const indentOf = (l: string) => l.length - l.trimStart().length;
  const block = (indent: number): any => {
    const obj: Record<string, any> = {};
    let list: any[] | null = null;
    while (i < lines.length) {
      const line = lines[i]!;
      if (!line.trim() || line.trim().startsWith('#')) { i++; continue; }
      const ind = indentOf(line);
      if (ind < indent) break;
      const t = line.trim();
      if (t.startsWith('- ')) {
        list ??= [];
        list.push(scalar(t.slice(2)));
        i++;
        continue;
      }
      const kv = /^([A-Za-z0-9_.-]+):\s*(.*)$/.exec(t);
      if (!kv) { i++; continue; }
      const key = kv[1]!;
      const val = kv[2]!;
      i++;
      if (/^[|>][+-]?$/.test(val)) {
        const parts: string[] = [];
        while (i < lines.length && (!lines[i]!.trim() || indentOf(lines[i]!) > ind)) parts.push(lines[i++]!.trim());
        obj[key] = parts.join(val.startsWith('>') ? ' ' : '\n').trim();
      } else if (val === '') {
        const next = lines.slice(i).find((l) => l.trim() && !l.trim().startsWith('#'));
        obj[key] = next && indentOf(next) > ind ? block(indentOf(next)) : next && indentOf(next) === ind && next.trim().startsWith('- ') ? block(ind) : '';
      } else obj[key] = scalar(val);
    }
    return list ?? obj;
  };
  let meta: Record<string, any> = {};
  try {
    const v = block(0);
    if (v && !Array.isArray(v)) meta = v;
  } catch {}
  return { meta, body: text.slice(m[0].length) };
}

const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? v.split(',').map((x) => x.trim()).filter(Boolean) : []);

function readOne(file: string, fallbackName: string, scope: 'global' | 'project', category: string): Skill | null {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const { meta, body } = parseFrontmatter(text);
  const hermes = (meta.metadata?.hermes ?? {}) as Record<string, any>;
  const name = String(meta.name || fallbackName).trim();
  const description = String(meta.description || body.trim().split('\n')[0]?.replace(/^#+\s*/, '') || '').replace(/\s+/g, ' ').trim();
  const tags = [...arr(meta.tags), ...arr(hermes.tags)];
  const platforms = arr(meta.platforms).map((p) => p.toLowerCase());
  const triggers = arr(meta.triggers).length ? arr(meta.triggers) : [...name.split(/[-_.]/).filter((w) => w.length >= 3), ...tags];
  let source: string | null = null;
  try {
    source = JSON.parse(readFileSync(join(dirname(file), '.iris-source.json'), 'utf8')).identifier ?? null;
  } catch {}
  return { name, description, path: file, dir: dirname(file), scope, category, tags, triggers: triggers.map((t) => t.toLowerCase()), version: String(meta.version ?? ''), platforms, source };
}

const PLATFORM = process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux';

/** 한 뿌리 폴더 아래의 스킬들(<뿌리>/[<분류>/]<이름>/SKILL.md). 점으로 시작하는 폴더(.pending · .hub · .archive …)는 건너뛴다. */
function scanRoot(root: string, scope: 'global' | 'project', all: boolean, into: Map<string, Skill>): void {
  const walk = (dir: string, depth: number, category: string) => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue;
      const sub = join(dir, e.name);
      const file = join(sub, 'SKILL.md');
      if (existsSync(file)) {
        const s = readOne(file, e.name, scope, category);
        // 이 컴퓨터에서 쓸 수 없는 스킬(platforms)은 목록에 넣지 않는다. 프로젝트 스킬이 같은 이름의 전역 스킬보다 우선한다.
        if (s && (all || !s.platforms.length || s.platforms.includes(PLATFORM))) into.set(s.name, s);
      } else if (depth < 2) walk(sub, depth + 1, e.name);
    }
  };
  walk(root, 0, '');
}

export function listSkills(home: string, projectPath: string | null, opts: { all?: boolean } = {}): Skill[] {
  const out = new Map<string, Skill>();
  scanRoot(join(home, 'skills'), 'global', Boolean(opts.all), out);
  if (projectPath) scanRoot(join(projectPath, '.iris', 'skills'), 'project', Boolean(opts.all), out);
  return [...out.values()].sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
}

// ───────────────────────── 보관된 스킬(스킬 자동 정리, src/core/skill-curator.ts) ─────────────────────────

/** 보관된 전역 스킬을 두는 곳. 점 폴더라 listSkills가 건너뛴다 — 프롬프트의 스킬 목록 · load_skill에 나오지 않는다. 안의 짜임은 <홈>/skills와 같다(분류 폴더 그대로). */
export function archiveRoot(home: string): string {
  return join(home, 'skills', '.archive');
}

/** 보관된 스킬들(이름 순). 짜임은 listSkills와 같다(scope는 global). */
export function listArchivedSkillDirs(home: string): Skill[] {
  const out = new Map<string, Skill>();
  scanRoot(archiveRoot(home), 'global', true, out);
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** 같은 이름의 스킬이 보관돼 있는가. 있으면 같은 이름으로 새 스킬을 들이지 않는다(승인 · 마켓 설치) — 되살리기와 두 벌이 생기지 않게. */
export function archivedSkillExists(home: string, name: string): boolean {
  return listArchivedSkillDirs(home).some((s) => s.name === name);
}

/** Hermes용으로 쓰인 스킬은 Hermes 도구 이름을 부른다. Iris의 같은 도구를 알려 준다. */
const HERMES_NOTE =
  '\n\n---\n[하네스] 이 스킬은 Hermes 스킬 마켓에서 온 것이라 Hermes의 도구 이름으로 쓰여 있을 수 있다. 여기서는 다음 도구로 읽는다: terminal·execute_code → bash, patch → edit_file, search_files → search, skill_view → load_skill, skill_manage → save_skill, delegate_task → delegate, memory → remember, clarify → ask_user, session_search → recall, cronjob·kanban → propose_task. 여기 없는 도구(브라우저·이미지 분석 등)가 필요한 단계는 건너뛰고 그 사실을 보고한다.';

export function readSkill(home: string, projectPath: string | null, name: string, file: string | null = null): string {
  const s = listSkills(home, projectPath).find((x) => x.name === name);
  if (!s) throw new Error(`그런 스킬이 없습니다: ${name}`);
  if (file) {
    const abs = resolve(s.dir, file);
    const rel = relative(s.dir, abs);
    if (rel.startsWith('..') || rel.startsWith(sep)) throw new Error('스킬 폴더 밖의 파일은 읽을 수 없습니다.');
    if (!existsSync(abs) || statSync(abs).isDirectory()) throw new Error(`스킬 "${name}"에 그런 파일이 없습니다: ${file}. 있는 파일: ${skillFiles(s.dir).join(', ') || '(없음)'}`);
    return readFileSync(abs, 'utf8');
  }
  const body = parseFrontmatter(readFileSync(s.path, 'utf8')).body.trim();
  const files = skillFiles(s.dir);
  return `${body}${files.length ? `\n\n딸린 파일(load_skill의 file로 읽는다): ${files.join(', ')}\n스킬 폴더: ${s.dir}` : ''}${s.source ? HERMES_NOTE : ''}`;
}

export function skillFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (p !== join(dir, 'SKILL.md')) out.push(relative(dir, p));
    }
  };
  try {
    walk(dir);
  } catch {}
  return out.sort().slice(0, 60);
}

/** 요청 글에 스킬의 방아쇠 낱말이 나오는 스킬. 하네스가 턴을 시작할 때 "이 스킬이 맞아 보인다"고 먼저 알려 주는 데 쓴다. */
export function matchSkills(skills: Skill[], input: string, limit = 3): Skill[] {
  const text = input.toLowerCase();
  const scored = skills
    .map((s) => {
      let score = 0;
      if (text.includes(s.name.toLowerCase())) score += 3;
      for (const t of new Set(s.triggers)) if (t.length >= 2 && text.includes(t)) score += 1;
      return { s, score };
    })
    .filter((x) => x.score >= 2)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.s);
}

// ───────────────────────── 에이전트가 만든 스킬(승인 전) ─────────────────────────

const NAME_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;

export function pendingDir(home: string, name: string): string {
  return join(home, 'skills', '.pending', name);
}

/** 에이전트가 저장한 스킬은 승인 전까지 따로 둔다. 목록에 나타나지 않는다. */
export function writePendingSkill(home: string, name: string, description: string, body: string): string {
  if (!NAME_RE.test(name)) throw new Error('스킬 이름은 영문 소문자·숫자·하이픈으로 2~64자여야 합니다.');
  if (!description.trim()) throw new Error('description이 비어 있습니다. 언제 이 스킬을 불러야 하는지 한 줄로 적으세요.');
  if (body.trim().length < 40) throw new Error('본문이 너무 짧습니다. 단계·명령·확인 방법을 적으세요.');
  if (body.length > 100_000) throw new Error('본문이 너무 깁니다(10만 자 상한).');
  if (archivedSkillExists(home, name)) throw new Error(`같은 이름의 스킬이 보관돼 있습니다: ${name}. 다른 이름을 쓰세요(보관된 스킬은 사용자만 되살립니다).`);
  const dir = pendingDir(home, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description.replace(/\s+/g, ' ').trim()}\n---\n\n${body.trim()}\n`);
  return dir;
}

export function approvePendingSkill(home: string, name: string): string {
  const from = pendingDir(home, name);
  if (!existsSync(join(from, 'SKILL.md'))) throw new Error(`승인 대기 중인 스킬이 없습니다: ${name}`);
  if (archivedSkillExists(home, name)) throw new Error(`같은 이름의 스킬이 보관돼 있습니다: ${name}. 보관된 것을 먼저 되살리거나, 이 제안을 버리세요.`);
  const to = join(home, 'skills', name);
  const existing = listSkills(home, null, { all: true }).find((s) => s.name === name && s.scope === 'global');
  const target = existing?.dir ?? to;
  mkdirSync(target, { recursive: true });
  renameSync(join(from, 'SKILL.md'), join(target, 'SKILL.md'));
  rmSync(from, { recursive: true, force: true });
  return target;
}

export function dropPendingSkill(home: string, name: string): void {
  rmSync(pendingDir(home, name), { recursive: true, force: true });
}
