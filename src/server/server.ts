// 웹 서비스: JSON API + 실시간 이벤트(SSE) + 웹 화면(정적 파일).
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { createReadStream, existsSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import type { Db, Row } from '../core/db.ts';
import { IrisError } from '../core/util.ts';
import { listEvents, lastEventId } from '../core/events.ts';
import * as cfg from '../core/config.ts';
import * as tk from '../core/tasks.ts';
import * as sch from '../core/schedules.ts';
import { getSettings, updateSettings, engineStatus, appVersion } from '../core/settings.ts';
import { diffText, diffStat, revParse } from '../engine/git.ts';
import * as ss from '../core/sessions.ts';
import { sessionBus } from '../agent/runner.ts';
import { listSkills, readSkill } from '../agent/skills.ts';
import { FEATURE_OF } from '../agent/toolset.ts';
import { accountUsage, skillUsage, usageReport } from '../core/usage.ts';
import { lessonHistory } from '../core/learning.ts';
import { auditSkills, inspectSkill, installSkill, readLock, removeSkill, searchHub, updateSkills } from '../skills/hub.ts';
import { getDiscordConfig, setDiscordConfig } from '../gateway/discord.ts';
import { rmSync } from 'node:fs';

export interface ServerOptions {
  host?: string;
  port?: number;
  /** 설정하면 모든 API 요청에 이 토큰이 필요하다. 루프백이 아닌 주소에 열 때는 필수다. */
  token?: string | null;
  webDir?: string;
  /** Discord 연결 상태(연결을 가진 쪽이 넘겨 준다). */
  discordStatus?: () => Row | null;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.map': 'application/json',
};

const ACTOR = 'user:web';

type Handler = (ctx: { params: string[]; query: URLSearchParams; body: Row; req: IncomingMessage; res: ServerResponse }) => unknown | Promise<unknown>;

export function isLoopback(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

export function createApp(db: Db, opts: ServerOptions = {}): { server: Server; listen: () => Promise<{ host: string; port: number }>; close: () => Promise<void> } {
  const host = opts.host ?? '127.0.0.1';
  const token = opts.token ?? null;
  if (!isLoopback(host) && !token) throw new IrisError('token_required', '루프백이 아닌 주소에 열려면 접근 토큰이 필요합니다(--token 또는 IRIS_TOKEN).');
  const webDir = opts.webDir ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'web', 'dist');
  const sse = new Set<ServerResponse>();

  const routes: [string, RegExp, Handler][] = [];
  const route = (method: string, path: string, h: Handler) => routes.push([method, new RegExp(`^${path.replace(/:[a-z]+/g, '([^/]+)')}$`), h]);

  // ── 상태 ──
  route('GET', '/api/state', () => ({
    version: appVersion(), home: db.home, engine: engineStatus(db), settings: getSettings(db), summary: tk.summary(db), last_event_id: lastEventId(db), auth: Boolean(token),
  }));
  route('PATCH', '/api/settings', ({ body }) => updateSettings(db, body, ACTOR));

  // ── 계정 ──
  route('GET', '/api/accounts', () => cfg.listAccounts(db));
  route('GET', '/api/accounts/usage', () => accountUsage(db));
  route('POST', '/api/accounts', ({ body }) => cfg.addAccount(db, body, ACTOR));
  route('PATCH', '/api/accounts/:id', ({ params, body }) => cfg.updateAccount(db, params[0]!, body, ACTOR));
  route('DELETE', '/api/accounts/:id', ({ params }) => (cfg.removeAccount(db, params[0]!, ACTOR), { ok: true }));
  route('POST', '/api/accounts/:id/clear', ({ params, body }) => {
    const a = cfg.resolveRef(db, 'accounts', params[0]!, '계정');
    return { cleared: cfg.clearAccountState(db, a.id, body.model ?? null, body.reason || '사용자가 직접 해제함', ACTOR) };
  });

  // ── 프로필 ──
  route('GET', '/api/profiles', () => cfg.listProfiles(db));
  route('POST', '/api/profiles', ({ body }) => cfg.addProfile(db, body, ACTOR));
  route('PATCH', '/api/profiles/:id', ({ params, body }) => cfg.updateProfile(db, params[0]!, body, ACTOR));
  route('DELETE', '/api/profiles/:id', ({ params }) => (cfg.removeProfile(db, params[0]!, ACTOR), { ok: true }));

  // ── 프로젝트 ──
  route('GET', '/api/projects', () => cfg.listProjects(db));
  route('POST', '/api/projects', ({ body }) => cfg.inflateProject(cfg.addProject(db, body, ACTOR), true));
  route('PATCH', '/api/projects/:id', ({ params, body }) => cfg.inflateProject(cfg.updateProject(db, params[0]!, body, ACTOR), true));
  route('DELETE', '/api/projects/:id', ({ params }) => (cfg.removeProject(db, params[0]!, ACTOR), { ok: true }));

  // ── 작업 ──
  route('GET', '/api/tasks', ({ query }) => tk.listTasks(db, { status: query.get('status') ?? undefined, project: query.get('project') ?? undefined, open: query.get('open') === '1', limit: Number(query.get('limit') ?? 300) }));
  route('POST', '/api/tasks', ({ body }) => tk.createTask(db, body as tk.TaskInput, ACTOR));
  route('GET', '/api/tasks/:id', ({ params }) => tk.taskDetail(db, params[0]!));
  route('POST', '/api/tasks/:id/cancel', ({ params, body }) => (tk.cancelTask(db, params[0]!, body.reason ?? '', ACTOR), tk.getTask(db, params[0]!)));
  route('POST', '/api/tasks/:id/retry', ({ params, body }) => (tk.retryTask(db, params[0]!, body.note, ACTOR), tk.getTask(db, params[0]!)));
  route('POST', '/api/tasks/:id/comments', ({ params, body }) => tk.addComment(db, params[0]!, body.body, ACTOR));
  route('GET', '/api/tasks/:id/diff', ({ params }) => {
    const t = tk.getTask(db, params[0]!);
    const p = cfg.getProject(db, t.project_id)!;
    if (p.kind !== 'git') return { available: false, reason: 'git 프로젝트가 아닙니다.', stat: '', diff: '' };
    // 반영된 작업은 반영 직전 기준과 비교하고, 진행 중인 작업은 현재 기준과 비교한다.
    const head = t.merged_sha ?? t.head_sha ?? (t.branch ? revParse(p.path, `refs/heads/${t.branch}`) : null);
    const base = t.merged_sha ? t.base_sha : revParse(p.path, `refs/heads/${p.base_branch}`);
    if (!head || !base) return { available: false, reason: '아직 커밋이 없습니다.', stat: '', diff: '' };
    return { available: true, base, head, stat: diffStat(p.path, base, head), diff: diffText(p.path, base, head, 400_000) };
  });
  route('GET', '/api/runs/:id/log', ({ params, query }) => {
    const run = db.get('SELECT * FROM runs WHERE id = ?', params[0]!);
    if (!run) throw new IrisError('not_found', '실행 기록을 찾을 수 없습니다.', 404);
    return readTail(run.log_path, Number(query.get('bytes') ?? 200_000));
  });
  route('GET', '/api/evidence/:id/output', ({ params, query }) => {
    const ev = db.get('SELECT * FROM evidence WHERE id = ?', params[0]!);
    if (!ev) throw new IrisError('not_found', '증거를 찾을 수 없습니다.', 404);
    return readTail(ev.output_path, Number(query.get('bytes') ?? 200_000));
  });

  // ── 대화 세션 ──
  route('GET', '/api/sessions', ({ query }) => ss.listSessions(db, { kind: query.get('kind') ?? undefined, limit: Number(query.get('limit') ?? 100) }));
  route('POST', '/api/sessions', ({ body }) => ss.createSession(db, { profile: body.profile ?? '', project: body.project || null, permission_mode: body.permission_mode || undefined, title: body.title }, ACTOR));
  route('GET', '/api/sessions/:id', ({ params }) => ss.sessionDetail(db, params[0]!));
  route('POST', '/api/sessions/:id/messages', ({ params, body }) => ss.enqueueTurn(db, params[0]!, String(body.text ?? ''), ACTOR));
  route('POST', '/api/sessions/:id/stop', ({ params }) => ({ stopped: ss.cancelTurns(db, params[0]!, ACTOR) }));
  route('PATCH', '/api/sessions/:id', ({ params, body }) => {
    const set: Row = {};
    if (body.permission_mode !== undefined) {
      if (!cfg.PERMISSION_MODES.includes(body.permission_mode)) throw new IrisError('bad_value', `승인 방식은 ${cfg.PERMISSION_MODES.join(' | ')} 중 하나여야 합니다.`);
      set.permission_mode = body.permission_mode;
    }
    if (typeof body.title === 'string' && body.title.trim()) set.title = body.title.trim().slice(0, 120);
    ss.patchSession(db, params[0]!, set);
    return ss.getSession(db, params[0]!);
  });
  route('DELETE', '/api/sessions/:id', ({ params }) => (ss.deleteSession(db, params[0]!, ACTOR), { ok: true }));
  // ── 스킬 ──
  route('GET', '/api/skills', ({ query }) => {
    const project = query.get('project') ? cfg.resolveRef(db, 'projects', query.get('project')!, '프로젝트') : null;
    const usage = skillUsage(db);
    const lock = readLock(db.home);
    return listSkills(db.home, project?.path ?? null, { all: true }).map((s) => ({ ...s, loads: usage.get(s.name)?.loads ?? 0, last_used: usage.get(s.name)?.last ?? null, market: lock[s.name] ?? null }));
  });
  route('GET', '/api/skills/audit', () => auditSkills(db.home));
  route('GET', '/api/skills/search', ({ query }) => searchHub(db.home, query.get('q') ?? '', { source: query.get('source') || undefined, limit: Number(query.get('limit') ?? 30) }));
  route('POST', '/api/skills/inspect', async ({ body }) => {
    const i = await inspectSkill(db.home, String(body.identifier ?? ''));
    rmSync(i.quarantine, { recursive: true, force: true });
    return { ...i, quarantine: undefined, body: i.body.slice(0, 20_000) };
  });
  route('POST', '/api/skills/install', ({ body }) => installSkill(db.home, String(body.identifier ?? ''), { force: Boolean(body.force), actor: ACTOR }));
  route('POST', '/api/skills/update', ({ body }) => updateSkills(db.home, { apply: Boolean(body.apply), only: body.name ?? null }));
  route('GET', '/api/skills/:name', ({ params }) => ({ name: params[0], body: readSkill(db.home, null, params[0]!) }));
  route('DELETE', '/api/skills/:name', ({ params }) => (removeSkill(db.home, params[0]!, ACTOR), { ok: true }));

  // ── 기능 사용 · Discord ──
  route('GET', '/api/usage', ({ query }) => usageReport(db, FEATURE_OF, { days: Number(query.get('days') ?? 30), project_id: query.get('project') || null }));
  route('GET', '/api/discord', () => {
    const c = getDiscordConfig(db);
    return { ...c, token_present: Boolean(process.env[c.token_env]), connection: opts.discordStatus?.() ?? null };
  });
  route('PATCH', '/api/discord', ({ body }) => setDiscordConfig(db, body, ACTOR));

  route('PATCH', '/api/lessons/:id', ({ params, body }) => {
    if (body.status !== undefined) tk.setLessonStatus(db, params[0]!, body.status === 'active' ? 'active' : body.status === 'retired' ? 'retired' : 'proposed', ACTOR, body.reason ?? '');
    if (body.text !== undefined || body.cue !== undefined || body.expected !== undefined || body.kind !== undefined) tk.editLesson(db, params[0]!, body, ACTOR);
    return { ok: true };
  });
  route('GET', '/api/lessons/:id', ({ params }) => lessonHistory(db, params[0]!));
  route('GET', '/api/journal', ({ query }) => db.all(`SELECT j.*, p.name AS project_name FROM journal j LEFT JOIN projects p ON p.id = j.project_id ${query.get('project') ? 'WHERE j.project_id = ?' : ''} ORDER BY j.id DESC LIMIT 100`, ...(query.get('project') ? [query.get('project')] : [])));

  // ── 확인함 ──
  route('GET', '/api/inbox', ({ query }) => tk.listInbox(db, { status: query.get('status') ?? 'pending' }));
  route('POST', '/api/inbox/:id/resolve', ({ params, body }) => tk.resolveInbox(db, params[0]!, body.choice, body.note || undefined, ACTOR));

  // ── 학습·일정·이벤트 ──
  route('GET', '/api/lessons', () => tk.listLessons(db));
  route('POST', '/api/lessons', ({ body }) => tk.addLesson(db, { ...(body as any), source: body.source || '사용자 입력' }, ACTOR) ?? { duplicate: true });
  route('DELETE', '/api/lessons/:id', ({ params }) => (tk.removeLesson(db, params[0]!, ACTOR), { ok: true }));
  route('GET', '/api/schedules', () => sch.listSchedules(db));
  route('POST', '/api/schedules', ({ body }) => sch.addSchedule(db, body as any, ACTOR));
  route('PATCH', '/api/schedules/:id', ({ params, body }) => (sch.setScheduleEnabled(db, params[0]!, Boolean(body.enabled), ACTOR), { ok: true }));
  route('DELETE', '/api/schedules/:id', ({ params }) => (sch.removeSchedule(db, params[0]!, ACTOR), { ok: true }));
  route('GET', '/api/events', ({ query }) => listEvents(db, { after: query.has('after') ? Number(query.get('after')) : undefined, task_id: query.get('task') ?? undefined, limit: Number(query.get('limit') ?? 200), newestFirst: query.get('order') !== 'asc' }));

  function authorized(req: IncomingMessage): boolean {
    if (!token) return true;
    const header = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const cookie = /(?:^|;\s*)iris_token=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '';
    // 토큰은 헤더나 쿠키로만 받는다. 주소(쿼리)에 실으면 기록에 남는다.
    const given = header || decodeURIComponent(cookie);
    const a = Buffer.from(given);
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /** 브라우저의 다른 사이트가 이 서버로 요청을 보내지 못하게 한다(Host·Origin 확인). */
  function sameSite(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    if (!origin) return true;
    try {
      return new URL(origin).host === req.headers.host;
    } catch {
      return false;
    }
  }

  function hostAllowed(req: IncomingMessage): boolean {
    if (!isLoopback(host)) return true;
    const h = (req.headers.host ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
    return isLoopback(h);
  }

  const send = (res: ServerResponse, status: number, body: unknown) => {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(text);
  };

  async function readBody(req: IncomingMessage): Promise<Row> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > 2_000_000) throw new IrisError('too_large', '요청이 너무 큽니다.', 413);
      chunks.push(c as Buffer);
    }
    if (!chunks.length) return {};
    try {
      const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      return v && typeof v === 'object' ? v : {};
    } catch {
      throw new IrisError('bad_json', 'JSON 형식이 올바르지 않습니다.');
    }
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname;
    try {
      if (!hostAllowed(req)) return send(res, 403, { error: { code: 'bad_host', message: '허용되지 않은 Host 입니다.' } });
      if (path.startsWith('/api/')) {
        if (!sameSite(req)) return send(res, 403, { error: { code: 'cross_site', message: '다른 사이트에서 온 요청은 받지 않습니다.' } });
        if (path === '/api/login' && req.method === 'POST') {
          const body = await readBody(req);
          if (!token || body.token !== token) return send(res, 401, { error: { code: 'unauthorized', message: '토큰이 맞지 않습니다.' } });
          res.setHeader('set-cookie', `iris_token=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`);
          return send(res, 200, { ok: true });
        }
        if (!authorized(req)) return send(res, 401, { error: { code: 'unauthorized', message: '접근 토큰이 필요합니다.' } });
        if (path === '/api/stream') return stream(req, res, url);
        const live = /^\/api\/sessions\/([^/]+)\/stream$/.exec(path);
        if (live && req.method === 'GET') return sessionStream(req, res, decodeURIComponent(live[1]!));
        if (req.method !== 'GET' && req.method !== 'DELETE' && !(req.headers['content-type'] ?? '').includes('application/json'))
          return send(res, 415, { error: { code: 'bad_content_type', message: 'application/json 으로 보내세요.' } });
        for (const [method, re, h] of routes) {
          if (method !== req.method) continue;
          const m = re.exec(path);
          if (!m) continue;
          const body = req.method === 'GET' || req.method === 'DELETE' ? {} : await readBody(req);
          const out = await h({ params: m.slice(1).map(decodeURIComponent), query: url.searchParams, body, req, res });
          return send(res, 200, out ?? { ok: true });
        }
        return send(res, 404, { error: { code: 'not_found', message: `없는 경로입니다: ${req.method} ${path}` } });
      }
      return serveStatic(path, res);
    } catch (e) {
      if (e instanceof IrisError) return send(res, e.status, { error: { code: e.code, message: e.message } });
      console.error(e);
      return send(res, 500, { error: { code: 'internal', message: (e as Error).message } });
    }
  });

  /** 이벤트 테이블을 따라가며 흘려보낸다. CLI 같은 다른 프로세스가 쓴 변경도 화면에 바로 보인다. */
  function stream(req: IncomingMessage, res: ServerResponse, url: URL): void {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    let last = Number(req.headers['last-event-id'] ?? url.searchParams.get('after') ?? lastEventId(db));
    res.write(`retry: 2000\n\n`);
    sse.add(res);
    let beat = 0;
    const timer = setInterval(() => {
      try {
        const evs = listEvents(db, { after: last, limit: 500 });
        for (const e of evs) {
          res.write(`id: ${e.id}\ndata: ${JSON.stringify(e)}\n\n`);
          last = e.id;
        }
        if (!evs.length && ++beat % 20 === 0) res.write(': ping\n\n');
      } catch {}
    }, 700);
    req.on('close', () => {
      clearInterval(timer);
      sse.delete(res);
    });
  }

  /** 한 세션의 실시간 조각(글자·도구 진행). 저장된 메시지가 정본이고, 이것은 보여 주기용이다. */
  function sessionStream(req: IncomingMessage, res: ServerResponse, sessionId: string): void {
    ss.getSession(db, sessionId);
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write('retry: 2000\n\n');
    sse.add(res);
    const onEvent = (ev: Row) => {
      const slim = ev.type === 'tool_end' ? { ...ev, result: String(ev.result).slice(0, 400) } : ev.type === 'assistant' ? { type: 'assistant' } : ev;
      res.write(`data: ${JSON.stringify(slim)}\n\n`);
    };
    sessionBus.on(sessionId, onEvent);
    const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
    req.on('close', () => {
      clearInterval(ping);
      sessionBus.off(sessionId, onEvent);
      sse.delete(res);
    });
  }

  function serveStatic(path: string, res: ServerResponse): void {
    if (!existsSync(webDir)) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><meta charset="utf-8"><title>Iris</title><body style="font-family:system-ui;padding:40px"><h1>Iris</h1><p>웹 화면이 아직 빌드되지 않았습니다. 프로젝트 폴더에서 <code>npm run build:web</code> 을 실행하세요.</p><p>API는 <a href="/api/state">/api/state</a> 에서 동작합니다.</p>');
      return;
    }
    let file = normalize(join(webDir, path));
    if (!file.startsWith(resolve(webDir))) file = join(webDir, 'index.html');
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(webDir, 'index.html');
    const immutable = path.startsWith('/assets/');
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache', 'x-content-type-options': 'nosniff' });
    createReadStream(file).pipe(res);
  }

  return {
    server,
    listen: () => new Promise((res, rej) => {
      server.once('error', rej);
      server.listen(opts.port ?? 4747, host, () => {
        const a = server.address();
        res({ host, port: typeof a === 'object' && a ? a.port : (opts.port ?? 4747) });
      });
    }),
    close: () => new Promise((res) => {
      for (const r of sse) r.end();
      server.close(() => res());
      server.closeAllConnections?.();
    }),
  };
}

function readTail(path: string | null, bytes: number): Row {
  if (!path || !existsSync(path)) return { text: '', size: 0, truncated: false };
  const size = statSync(path).size;
  const n = Math.min(Math.max(bytes, 1000), 2_000_000, size);
  const buf = Buffer.alloc(n);
  const fd = openSync(path, 'r');
  try {
    readSync(fd, buf, 0, n, size - n);
  } finally {
    closeSync(fd);
  }
  return { text: buf.toString('utf8'), size, truncated: size > n };
}
