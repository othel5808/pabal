// 스킬 마켓: Hermes Skills Hub의 색인과 출처에서 스킬을 찾아 설치한다.
// 순서는 항상 같다: 받아서 격리 폴더에 둔다 → 검사한다 → 신뢰 등급으로 판정한다 → 통과한 것만 스킬 폴더로 옮기고 기록한다.
// 설치는 사용자가 CLI·웹에서 직접 한다. 에이전트에게는 설치 도구가 없다.
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, normalize, relative, sep } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { IrisError } from '../core/util.ts';
import { archivedSkillExists, listSkills, parseFrontmatter } from '../agent/skills.ts';
import { installAllowed, scanSkill, LIMITS, type ScanResult, type Trust } from './guard.ts';
import type { Db } from '../core/db.ts';
import { forgetSkillRecord, noteMarketSkill } from '../core/skill-records.ts';

export const INDEX_URL = 'https://hermes-agent.nousresearch.com/docs/api/skills-index.json';
const INDEX_TTL_MS = 6 * 3600_000;
const OFFICIAL_REPO = 'NousResearch/hermes-agent';
const TRUSTED_REPOS = new Set(['openai/skills', 'anthropics/skills', 'huggingface/skills', 'nvidia/skills']);
const SUBDIRS = ['references', 'templates', 'scripts', 'assets', 'examples'];
const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

export interface HubOptions {
  fetch?: typeof fetch;
  /** 이 컴퓨터의 Hermes 폴더(~/.hermes). 있으면 공식 스킬과 설치된 스킬을 네트워크 없이 가져온다. */
  hermesHome?: string | null;
  log?: (line: string) => void;
  /** 있으면 설치 · 갱신 · 제거를 스킬 출처 기록(src/core/skill-records.ts)에 남긴다. */
  db?: Db;
}

export interface IndexEntry {
  name: string;
  description: string;
  source: string;
  identifier: string;
  trust_level: string;
  repo?: string | null;
  path?: string | null;
  tags?: string[];
}

const hubDir = (home: string) => join(home, 'skills', '.hub');
const hermesHomeOf = (o: HubOptions) => (o.hermesHome === undefined ? join(homedir(), '.hermes') : o.hermesHome);

function ghHeaders(): Record<string, string> {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  return { 'user-agent': 'iris-skills', accept: 'application/vnd.github+json', ...(token ? { authorization: `Bearer ${token}` } : {}) };
}

async function getJson(o: HubOptions, url: string, headers: Record<string, string> = { 'user-agent': 'iris-skills' }): Promise<any> {
  const res = await (o.fetch ?? fetch)(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(60_000) });
  if (res.status === 403 && url.includes('api.github.com')) throw new IrisError('rate_limited', 'GitHub 호출 한도에 걸렸습니다. 환경 변수 GITHUB_TOKEN을 설정하면 한도가 늘어납니다.', 429);
  if (!res.ok) throw new IrisError('hub_fetch', `가져오지 못했습니다(HTTP ${res.status}): ${url}`, 502);
  return res.json();
}

async function getBytes(o: HubOptions, url: string, max = LIMITS.total * 4, timeoutMs = 60_000): Promise<Buffer> {
  const res = await (o.fetch ?? fetch)(url, { headers: { 'user-agent': 'iris-skills' }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new IrisError('hub_fetch', `가져오지 못했습니다(HTTP ${res.status}): ${url}`, 502);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > max) throw new IrisError('too_large', `너무 큽니다(${buf.length}바이트): ${url}`);
  return buf;
}

// ───────────────────────── 색인·검색 ─────────────────────────

let memo: { home: string; at: number; entries: IndexEntry[]; generated: string } | null = null;

export async function loadIndex(home: string, o: HubOptions = {}, refresh = false): Promise<{ entries: IndexEntry[]; generated: string; from: string }> {
  const file = join(hubDir(home), 'index.json');
  if (!refresh && memo && memo.home === home && Date.now() - memo.at < INDEX_TTL_MS) return { entries: memo.entries, generated: memo.generated, from: '메모리' };
  const read = (p: string, from: string) => {
    const j = JSON.parse(readFileSync(p, 'utf8'));
    memo = { home, at: Date.now(), entries: j.skills ?? [], generated: j.generated_at ?? '' };
    return { entries: memo.entries, generated: memo.generated, from };
  };
  if (!refresh && existsSync(file) && Date.now() - statSync(file).mtimeMs < INDEX_TTL_MS) return read(file, '캐시');
  try {
    // 색인은 수십 MB다(스킬 10만여 건).
    const buf = await getBytes(o, INDEX_URL, 300_000_000, 180_000);
    JSON.parse(buf.toString('utf8'));
    mkdirSync(hubDir(home), { recursive: true });
    writeFileSync(file, buf);
    return read(file, '마켓');
  } catch (e) {
    // 네트워크가 안 되면 예전 캐시, 그것도 없으면 이 컴퓨터의 Hermes 캐시를 쓴다.
    if (existsSync(file)) return read(file, '오래된 캐시(새로 받지 못함)');
    const hh = hermesHomeOf(o);
    const alt = hh ? join(hh, 'skills', '.hub', 'index-cache', 'hermes-index.json') : null;
    if (alt && existsSync(alt)) return read(alt, 'Hermes의 캐시(새로 받지 못함)');
    throw e;
  }
}

const TRUST_RANK: Record<string, number> = { builtin: 0, trusted: 1, community: 2 };

export async function searchHub(home: string, query: string, o: HubOptions & { source?: string; limit?: number } = {}): Promise<{ results: IndexEntry[]; total: number; from: string; generated: string }> {
  const { entries, from, generated } = await loadIndex(home, o);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const scored: { e: IndexEntry; score: number }[] = [];
  for (const e of entries) {
    if (o.source && e.source !== o.source) continue;
    const name = (e.name ?? '').toLowerCase();
    const hay = `${name} ${(e.description ?? '').toLowerCase()} ${(e.tags ?? []).join(' ').toLowerCase()}`;
    if (!words.every((w) => hay.includes(w))) continue;
    let score = 0;
    for (const w of words) score += name === w ? 6 : name.includes(w) ? 3 : 1;
    // 공식·신뢰 저장소의 스킬을 앞에 둔다. 커뮤니티 스킬이 10만 건이라 그냥 두면 묻힌다.
    scored.push({ e, score: score + (2 - (TRUST_RANK[e.trust_level] ?? 2)) * 3 });
  }
  scored.sort((a, b) => b.score - a.score || (TRUST_RANK[a.e.trust_level] ?? 2) - (TRUST_RANK[b.e.trust_level] ?? 2) || a.e.name.localeCompare(b.e.name));
  return { results: scored.slice(0, o.limit ?? 20).map((x) => x.e), total: scored.length, from, generated };
}

// ───────────────────────── 받아 오기 ─────────────────────────

interface Fetched {
  /** 상대 경로 → 내용 */
  files: Map<string, Buffer>;
  source: string;
  trust: Trust;
  url: string;
}

function safeRel(p: string): string | null {
  const n = normalize(p).replace(/\\/g, '/');
  if (!n || n.startsWith('..') || n.startsWith('/') || n.includes('/../') || n.split('/').some((s) => s.startsWith('.'))) return null;
  return n;
}

function keep(rel: string): boolean {
  const top = rel.split('/')[0]!;
  return !rel.includes('/') ? /\.(md|txt|json|ya?ml)$/i.test(rel) || rel === 'LICENSE' : SUBDIRS.includes(top);
}

function fromLocalDir(dir: string, source: string, trust: Trust): Fetched {
  if (!existsSync(join(dir, 'SKILL.md'))) throw new IrisError('not_found', `스킬을 찾을 수 없습니다(SKILL.md 없음): ${dir}`, 404);
  const files = new Map<string, Buffer>();
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      const rel = safeRel(relative(dir, p).split(sep).join('/'));
      if (!rel || e.isSymbolicLink()) continue;
      if (e.isDirectory()) walk(p);
      else if (keep(rel) && statSync(p).size <= LIMITS.file) files.set(rel, readFileSync(p));
    }
  };
  walk(dir);
  return { files, source, trust, url: dir };
}

// 저장소의 파일 목록은 잠깐만 기억한다(연달아 여러 스킬을 설치할 때 GitHub 호출을 아낀다).
const TREE_TTL_MS = 5 * 60_000;
const branchMemo = new Map<string, string>();
const treeMemo = new Map<string, { at: number; tree: any[] }>();

export function clearHubCache(): void {
  branchMemo.clear();
  treeMemo.clear();
  memo = null;
}

async function fromGithub(o: HubOptions, repo: string, candidates: string[], trust: Trust, source: string): Promise<Fetched> {
  let branch = branchMemo.get(repo);
  if (!branch) {
    branch = (await getJson(o, `https://api.github.com/repos/${repo}`, ghHeaders())).default_branch ?? 'main';
    branchMemo.set(repo, branch!);
  }
  const cached = treeMemo.get(repo);
  let tree = cached && Date.now() - cached.at < TREE_TTL_MS ? cached.tree : null;
  if (!tree) {
    const t = await getJson(o, `https://api.github.com/repos/${repo}/git/trees/${branch}?recursive=1`, ghHeaders());
    tree = (t.tree ?? []) as any[];
    treeMemo.set(repo, { at: Date.now(), tree });
  }
  for (const cand of candidates) {
    const base = cand.replace(/^\/+|\/+$/g, '');
    const prefix = base ? `${base}/` : '';
    if (!tree.some((n) => n.path === `${prefix}SKILL.md`)) continue;
    const files = new Map<string, Buffer>();
    for (const n of tree) {
      if (n.type !== 'blob' || !String(n.path).startsWith(prefix)) continue;
      if (n.mode === '120000') throw new IrisError('unsafe', `심볼릭 링크가 든 스킬은 받지 않습니다: ${n.path}`);
      const rel = safeRel(String(n.path).slice(prefix.length));
      if (!rel || !keep(rel) || (n.size ?? 0) > LIMITS.file) continue;
      if (files.size >= LIMITS.files) throw new IrisError('too_large', `파일이 너무 많은 스킬입니다(상한 ${LIMITS.files}개).`);
      files.set(rel, await getBytes(o, `https://raw.githubusercontent.com/${repo}/${branch}/${prefix}${rel}`.replace(/ /g, '%20')));
    }
    return { files, source, trust, url: `https://github.com/${repo}/tree/${branch}/${base}` };
  }
  throw new IrisError('not_found', `저장소 ${repo}에서 스킬을 찾지 못했습니다(찾아본 경로: ${candidates.join(', ')}).`, 404);
}

/** 압축 파일(zip)에서 파일을 꺼낸다. 저장(0)과 deflate(8)만 다룬다. */
export function unzip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66_000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new IrisError('bad_zip', '압축 파일을 읽을 수 없습니다.');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  let total = 0;
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new IrisError('bad_zip', '압축 파일 목록이 깨졌습니다.');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const attrs = buf.readUInt32LE(p + 38);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8');
    p += 46 + nlen + elen + clen;
    if (name.endsWith('/')) continue;
    if (((attrs >>> 16) & 0o170000) === 0o120000) throw new IrisError('unsafe', `심볼릭 링크가 든 스킬은 받지 않습니다: ${name}`);
    total += usize;
    if (usize > LIMITS.file || total > LIMITS.total || out.size >= LIMITS.files * 2) throw new IrisError('too_large', '압축을 풀면 너무 큰 스킬입니다.');
    const start = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28);
    const raw = buf.subarray(start, start + csize);
    if (method === 0) out.set(name, Buffer.from(raw));
    else if (method === 8) out.set(name, inflateRawSync(raw, { maxOutputLength: LIMITS.file }));
    else throw new IrisError('bad_zip', `지원하지 않는 압축 방식(${method}): ${name}`);
  }
  return out;
}

async function fromClawhub(o: HubOptions, slug: string): Promise<Fetched> {
  const zip = unzip(await getBytes(o, `https://clawhub.ai/api/v1/download?slug=${encodeURIComponent(slug)}`));
  // 압축 안에 폴더가 한 겹 더 있을 수 있다. SKILL.md가 있는 곳을 뿌리로 본다.
  const skillMd = [...zip.keys()].filter((k) => /(^|\/)SKILL\.md$/.test(k)).sort((a, b) => a.length - b.length)[0];
  if (!skillMd) throw new IrisError('not_found', `ClawHub 스킬 "${slug}"에 SKILL.md가 없습니다.`, 404);
  const prefix = skillMd.slice(0, -'SKILL.md'.length);
  const files = new Map<string, Buffer>();
  for (const [k, v] of zip) {
    if (!k.startsWith(prefix)) continue;
    const rel = safeRel(k.slice(prefix.length));
    if (rel && keep(rel)) files.set(rel, v);
  }
  return { files, source: 'clawhub', trust: 'community', url: `https://clawhub.ai/skills/${slug}` };
}

function trustOf(repo: string): Trust {
  return repo.toLowerCase() === OFFICIAL_REPO.toLowerCase() ? 'builtin' : TRUSTED_REPOS.has(repo.toLowerCase()) ? 'trusted' : 'community';
}

/**
 * 식별자를 풀어 스킬 파일을 가져온다. 받는 형식:
 *   official/<분류>/<이름>            Hermes 공식 선택 스킬
 *   <owner>/<repo>/<경로>             GitHub 저장소의 폴더
 *   skills-sh/<owner>/<repo>/<스킬>   skills.sh 항목(본문은 GitHub에 있다)
 *   clawhub/<slug>                    ClawHub
 *   hermes/<이름>                     이 컴퓨터의 Hermes에 설치돼 있는 스킬
 *   https://…/SKILL.md                주소 하나
 *   /절대/경로                        이 컴퓨터의 폴더
 *   <이름>                            색인에서 이름이 정확히 하나만 맞을 때
 */
export async function fetchSkill(home: string, identifier: string, o: HubOptions = {}): Promise<Fetched & { identifier: string }> {
  const id = identifier.trim().replace(/^skills\.sh\//, 'skills-sh/');
  const hh = hermesHomeOf(o);
  const done = (f: Fetched, as = id) => ({ ...f, identifier: as });
  if (id.startsWith('/') || id.startsWith('~/')) return done(fromLocalDir(id.replace(/^~/, homedir()), 'local', 'local'));
  if (/^https?:\/\//.test(id)) {
    if (!/\.md($|\?)/i.test(id)) throw new IrisError('bad_identifier', '주소로 설치할 때는 SKILL.md 파일의 주소여야 합니다.');
    return done({ files: new Map([['SKILL.md', await getBytes(o, id)]]), source: 'url', trust: 'community', url: id });
  }
  const parts = id.split('/').filter(Boolean);
  if (parts[0] === 'hermes' && parts.length >= 2) {
    if (!hh) throw new IrisError('not_found', '이 컴퓨터에 Hermes 폴더가 없습니다.', 404);
    const want = parts.at(-1)!;
    const found = listSkills(hh, null, { all: true }).find((s) => s.name === want || s.dir.endsWith(`/${parts.slice(1).join('/')}`));
    if (!found) throw new IrisError('not_found', `Hermes에 설치된 스킬 중에 없습니다: ${want}`, 404);
    return done(fromLocalDir(found.dir, 'hermes', 'local'));
  }
  if (parts[0] === 'official' && parts.length >= 2) {
    const rest = parts.slice(1).join('/');
    for (const root of ['optional-skills', 'skills']) {
      const local = hh ? join(hh, 'hermes-agent', root, rest) : null;
      if (local && existsSync(join(local, 'SKILL.md'))) return done(fromLocalDir(local, 'official', 'builtin'));
    }
    return done(await fromGithub(o, OFFICIAL_REPO, [`optional-skills/${rest}`, `skills/${rest}`], 'builtin', 'official'));
  }
  if (parts[0] === 'clawhub' && parts.length === 2) return done(await fromClawhub(o, parts[1]!));
  if (parts[0] === 'skills-sh' && parts.length >= 4) {
    const repo = `${parts[1]}/${parts[2]}`;
    const skill = parts.slice(3).join('/');
    return done(await fromGithub(o, repo, [skill, `skills/${skill}`, `.agents/skills/${skill}`, `.claude/skills/${skill}`], trustOf(repo), 'skills-sh'));
  }
  if (parts.length >= 2 && parts[0] !== 'lobehub' && parts[0] !== 'browse-sh') {
    const repo = `${parts[0]}/${parts[1]}`;
    const path = parts.slice(2).join('/');
    return done(await fromGithub(o, repo, path ? [path, `skills/${path}`] : [''], trustOf(repo), 'github'));
  }
  // 짧은 이름 또는 색인에만 있는 식별자: 색인에서 찾는다.
  const { entries } = await loadIndex(home, o);
  const hits = entries.filter((e) => e.identifier === id || e.name === id);
  const exact = hits.filter((e) => e.identifier === id);
  const pick = exact[0] ?? (hits.length === 1 ? hits[0] : null);
  if (!pick) {
    if (hits.length > 1) throw new IrisError('ambiguous', `"${id}"라는 이름의 스킬이 ${hits.length}개 있습니다. 식별자로 지정하세요:\n${hits.slice(0, 8).map((e) => `  ${e.identifier}  (${e.source}·${e.trust_level})`).join('\n')}`);
    throw new IrisError('not_found', `마켓에서 찾을 수 없습니다: ${id}. \`iris skill search <낱말>\`로 찾아보세요.`, 404);
  }
  if (pick.source === 'clawhub') return done(await fromClawhub(o, pick.identifier.split('/').at(-1)!), pick.identifier);
  if (pick.repo) return done(await fromGithub(o, pick.repo, [pick.path ?? '', `skills/${pick.path ?? ''}`], pick.source === 'official' ? 'builtin' : trustOf(pick.repo), pick.source), pick.identifier);
  if (pick.identifier !== id && pick.identifier.includes('/')) return fetchSkill(home, pick.identifier, o);
  throw new IrisError('unsupported', `이 출처(${pick.source})의 스킬은 아직 설치할 수 없습니다: ${pick.identifier}`);
}

// ───────────────────────── 설치·제거·갱신 ─────────────────────────

export interface LockEntry {
  source: string;
  identifier: string;
  trust_level: string;
  scan_verdict: string;
  content_hash: string;
  install_path: string;
  files: string[];
  source_url: string;
  installed_at: string;
  updated_at: string;
}

export function readLock(home: string): Record<string, LockEntry> {
  try {
    return JSON.parse(readFileSync(join(hubDir(home), 'lock.json'), 'utf8')).installed ?? {};
  } catch {
    return {};
  }
}

function writeLock(home: string, installed: Record<string, LockEntry>): void {
  mkdirSync(hubDir(home), { recursive: true });
  writeFileSync(join(hubDir(home), 'lock.json'), `${JSON.stringify({ version: 1, installed }, null, 2)}\n`);
}

function audit(home: string, action: string, name: string, detail: string): void {
  mkdirSync(hubDir(home), { recursive: true });
  appendFileSync(join(hubDir(home), 'audit.log'), `${new Date().toISOString()} ${action} ${name} ${detail}\n`);
}

function hashFiles(files: Map<string, Buffer>): string {
  const h = createHash('sha256');
  for (const k of [...files.keys()].sort()) h.update(k).update('\0').update(files.get(k)!).update('\0');
  return h.digest('hex');
}

export interface Inspection {
  identifier: string;
  name: string;
  description: string;
  source: string;
  trust: Trust;
  url: string;
  scan: ScanResult;
  allowed: { ok: boolean; reason: string };
  hash: string;
  body: string;
  /** 격리 폴더. install이 여기서 옮긴다. */
  quarantine: string;
}

/** 받아서 격리 폴더에 두고 검사까지 한다. 아직 설치하지 않는다. */
export async function inspectSkill(home: string, identifier: string, o: HubOptions & { force?: boolean } = {}): Promise<Inspection> {
  const f = await fetchSkill(home, identifier, o);
  const q = join(hubDir(home), 'quarantine', `${Date.now()}-${randomBytes(3).toString('hex')}`);
  for (const [rel, buf] of f.files) {
    const p = join(q, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, buf);
  }
  const md = f.files.get('SKILL.md');
  if (!md) {
    rmSync(q, { recursive: true, force: true });
    throw new IrisError('not_found', 'SKILL.md가 없습니다.', 404);
  }
  const { meta, body } = parseFrontmatter(md.toString('utf8'));
  const fallback = f.identifier.split('/').filter(Boolean).at(-1)!.replace(/\.md$/i, '');
  const name = String(meta.name || fallback).trim();
  if (!NAME_RE.test(name)) {
    rmSync(q, { recursive: true, force: true });
    throw new IrisError('bad_name', `스킬 이름이 올바르지 않습니다: ${name}`);
  }
  const scan = scanSkill(q);
  return {
    identifier: f.identifier, name, description: String(meta.description ?? '').replace(/\s+/g, ' ').trim(), source: f.source, trust: f.trust, url: f.url, scan,
    allowed: installAllowed(f.trust, scan.verdict, Boolean(o.force)), hash: hashFiles(f.files), body, quarantine: q,
  };
}

export interface InstallResult {
  installed: boolean;
  name: string;
  path: string | null;
  inspection: Omit<Inspection, 'quarantine' | 'body'>;
  message: string;
}

export async function installSkill(home: string, identifier: string, o: HubOptions & { force?: boolean; actor?: string } = {}): Promise<InstallResult> {
  const ins = await inspectSkill(home, identifier, o);
  const { quarantine, body: _body, ...summary } = ins;
  const tag = `${ins.source}:${ins.trust} ${ins.scan.verdict}`;
  try {
    if (!ins.allowed.ok) {
      audit(home, 'BLOCKED', ins.name, `${tag} ${ins.identifier}`);
      return { installed: false, name: ins.name, path: null, inspection: summary, message: ins.allowed.reason };
    }
    if (archivedSkillExists(home, ins.name)) {
      throw new IrisError('conflict', `같은 이름의 스킬이 보관돼 있습니다(${ins.name}, 스킬 자동 정리). 보관된 것을 덮거나 두 벌이 생기지 않게 설치하지 않습니다 — 보관된 것을 되살려 지운 뒤 설치하세요.`, 409);
    }
    const lock = readLock(home);
    const existing = listSkills(home, null, { all: true }).find((s) => s.name === ins.name);
    if (existing && !lock[ins.name] && !o.force) {
      return { installed: false, name: ins.name, path: null, inspection: summary, message: `같은 이름의 스킬이 이미 있습니다(${existing.dir}). 직접 만든 스킬이라 덮어쓰지 않습니다. 덮어쓰려면 --force.` };
    }
    const target = existing?.dir ?? join(home, 'skills', ins.name);
    rmSync(target, { recursive: true, force: true });
    mkdirSync(dirname(target), { recursive: true });
    try {
      renameSync(quarantine, target);
    } catch {
      cpSync(quarantine, target, { recursive: true });
    }
    const nowIso = new Date().toISOString();
    writeFileSync(join(target, '.iris-source.json'), `${JSON.stringify({ identifier: ins.identifier, source: ins.source, trust: ins.trust, url: ins.url, installed_at: nowIso }, null, 2)}\n`);
    lock[ins.name] = {
      source: ins.source, identifier: ins.identifier, trust_level: ins.trust, scan_verdict: ins.scan.verdict, content_hash: ins.hash, install_path: relative(join(home, 'skills'), target),
      files: ins.scan.files, source_url: ins.url, installed_at: lock[ins.name]?.installed_at ?? nowIso, updated_at: nowIso,
    };
    writeLock(home, lock);
    if (o.db) noteMarketSkill(o.db, ins.name);
    audit(home, existing ? 'UPDATE' : 'INSTALL', ins.name, `${tag} ${ins.identifier} by ${o.actor ?? 'user'}`);
    return { installed: true, name: ins.name, path: target, inspection: summary, message: `${existing ? '갱신' : '설치'}했습니다: ${ins.name} (${ins.allowed.reason})` };
  } finally {
    rmSync(quarantine, { recursive: true, force: true });
  }
}

export function removeSkill(home: string, name: string, actor = 'user', db?: Db): void {
  const s = listSkills(home, null, { all: true }).find((x) => x.name === name && x.scope === 'global');
  if (!s) throw new IrisError('not_found', `설치된 스킬이 아닙니다: ${name}`, 404);
  rmSync(s.dir, { recursive: true, force: true });
  const lock = readLock(home);
  if (lock[name]) {
    delete lock[name];
    writeLock(home, lock);
  }
  if (db) forgetSkillRecord(db, name);
  audit(home, 'REMOVE', name, `by ${actor}`);
}

/** 마켓에서 설치한 스킬이 출처에서 바뀌었는지 본다. apply면 바뀐 것을 다시 설치한다(같은 검사를 거친다). */
export async function updateSkills(home: string, o: HubOptions & { apply?: boolean; only?: string | null } = {}): Promise<{ name: string; status: string; message: string }[]> {
  const out: { name: string; status: string; message: string }[] = [];
  for (const [name, e] of Object.entries(readLock(home))) {
    if (o.only && o.only !== name) continue;
    try {
      const ins = await inspectSkill(home, e.identifier, o);
      rmSync(ins.quarantine, { recursive: true, force: true });
      if (ins.hash === e.content_hash) out.push({ name, status: 'current', message: '최신' });
      else if (!o.apply) out.push({ name, status: 'outdated', message: `출처가 바뀜 (검사 ${ins.scan.verdict})` });
      else {
        const r = await installSkill(home, e.identifier, o);
        out.push({ name, status: r.installed ? 'updated' : 'blocked', message: r.message });
      }
    } catch (err) {
      out.push({ name, status: 'unavailable', message: (err as Error).message });
    }
  }
  return out;
}

/** 설치된 스킬 전체를 다시 검사한다. */
export function auditSkills(home: string): { name: string; verdict: string; findings: number; structural: string[]; source: string | null }[] {
  return listSkills(home, null, { all: true }).map((s) => {
    const r = scanSkill(s.dir);
    return { name: s.name, verdict: r.verdict, findings: r.findings.length, structural: r.structural, source: s.source };
  });
}
