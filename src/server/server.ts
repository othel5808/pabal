// 웹 서비스: JSON API + 실시간 이벤트(SSE) + 웹 화면(정적 파일).
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync, openSync, readSync, closeSync, readFileSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Db, Row } from '../core/db.ts';
import { readableLog } from '../engine/logview.ts';
import { IrisError } from '../core/util.ts';
import * as iw from '../core/inbound-webhooks.ts';
import { addDenyRule, addDenySite, denyGapRunners, denyGapText, listDenyRules, listDenySites, removeDenyRule, removeDenySite } from '../core/deny-rules.ts';
import { listEvents, lastEventId } from '../core/events.ts';
import * as cfg from '../core/config.ts';
import * as tk from '../core/tasks.ts';
import { resolveAsAdvised, yoloSupervisorGaps } from '../core/supervise.ts';
import { setYolo, yoloState, yoloUnlockedKinds } from '../core/yolo.ts';
import { pauseQueue, queueState, resumeQueue } from '../core/queue-pause.ts';
import { pauseTask, resumeTask, reassignTask, withPauseInfo, taskDetailView } from '../core/task-pause.ts';
import { YOLO_EXEMPT_GROUPS } from '../core/inbox-owner.ts';
import { setTaskAfter } from '../core/order.ts';
import * as sch from '../core/schedules.ts';
import * as td from '../core/todos.ts';
import * as cn from '../connect/accounts.ts';
import * as cal from '../connect/calendar.ts';
import * as calw from '../connect/calendar-write.ts';
import { setCalendarWriteRuntime } from '../connect/agent-calendar.ts';
import * as ml from '../connect/mail.ts';
import { setMailRuntime } from '../connect/agent-mail.ts';
import * as md from '../connect/mail-drafts.ts';
import { todayView } from '../connect/brief.ts';
import { annotateConflicts } from '../connect/conflicts.ts';
import { acceptSuggestion, dismissSuggestion } from '../connect/todo-suggest.ts';
import * as oa from '../connect/oauth.ts';
import { firstSyncAfterLogin } from '../connect/signin-sync.ts';
import { addAccountWithSecret } from '../connect/quick-add.ts';
import { connectionServices } from '../connect/services.ts';
import { defaultSecretStore, type SecretStore } from '../connect/secrets.ts';
import { getSettings, updateSettings, engineStatus, appVersion, SKILL_CURATE_KEYS } from '../core/settings.ts';
import { diffText, diffStat, revParse } from '../engine/git.ts';
import * as ss from '../core/sessions.ts';
import { markSessionSeen } from '../core/session-activity.ts';
import { listModelGroups, type ModelDeps } from '../core/models.ts';
import { sessionHandoffs } from '../core/handoff.ts';
import { applyNextMode } from '../core/turn-boundary.ts';
import { NO_PROFILE_MESSAGE, YOLO_FROM_PLAN_NOTE, assertSessionYoloActor, changeSessionSettings, checkModelName, continueSession, defaultChatProfile, setSessionYolo, settingsState } from '../core/session-settings.ts';
import { assertChat as assertGoalChat, goalOff, goalState, resumeGoal, setGoal, setGoalMax } from '../core/goal.ts';
import { GOAL_MAX_LIMIT, GOAL_MAX_MESSAGE, GOAL_MAX_MIN } from '../core/chat-commands.ts';
import { yoloRunnerNote } from '../agent/cli-turn.ts';
import { checkpointRunnerNote, checkpointsWanted, listCheckpoints, previewRestore, restoreCheckpoint } from '../core/checkpoints.ts';
import { RESTORE_BUSY_MESSAGE, assertIdle, previewUndo, retryLastMessage, undoLastExchange } from '../core/session-undo.ts';
import { sessionBus } from '../agent/runner.ts';
import { sessionContextUsage, sessionWindow } from '../agent/loop.ts';
import { contextUsage } from '../core/context-usage.ts';
import { listSessionAgents, sessionAgentLines } from '../core/agents-view.ts';
import { listSkills, readSkill } from '../agent/skills.ts';
import { FEATURE_OF } from '../agent/toolset.ts';
import { refreshAgyLimits } from '../engine/runners/agy.ts';
import { listRunnerLogos, readRunnerLogo } from '../core/runner-logos.ts';
import { accountSummary, accountUsage, parseSince, runUsageByAccount, sessionAccount, skillUsage, usageReport } from '../core/usage.ts';
import { lessonHistory } from '../core/learning.ts';
import { archiveSkill, curate, curatorStatus, listArchivedSkills, pinSkill, restoreSkill } from '../core/skill-curator.ts';
import { auditSkills, inspectSkill, installSkill, readLock, removeSkill, searchHub, updateSkills } from '../skills/hub.ts';
import { getDiscordConfig, setDiscordConfig } from '../gateway/discord.ts';
import { ackLetter, forwardLetter, mailboxLetter, mailboxView, pullMailbox, retryOutbox, sendOwnerLetter, setupMailbox, trustMailbox } from '../gateway/mailbox.ts';
import { rmSync } from 'node:fs';
import { MCP_PRESETS, addMcpServer, mcpHub, removeMcpServer, setMcpEnabled } from '../agent/mcp.ts';
import { clearMediaLock, mediaServerStatus, readMediaLock } from '../agent/media.ts';
import { MAX_FILE_BYTES, MAX_FILES_PER_TURN, MAX_IMAGES_PER_TURN, adoptUpload, describeUpload, insideUploads, insideWorkspace, saveImage, toFileMeta, uploadsDir } from '../core/attachments.ts';
import { basename } from 'node:path';
import { diffFile, listDir, listRoots, openRaw, readFile as readRootFile, sessionFolder, type FileLimits } from '../core/files.ts';
import { searchContent } from '../core/file-search.ts';

export interface ServerOptions {
  host?: string;
  port?: number;
  /** 설정하면 모든 API 요청에 이 토큰이 필요하다. 루프백이 아닌 주소에 열 때는 필수다. */
  token?: string | null;
  webDir?: string;
  /** Discord 연결 상태(연결을 가진 쪽이 넘겨 준다). */
  discordStatus?: () => Row | null;
  /** 연결 계정의 비밀값 보관소. 없으면 운영 키체인(시험에서는 메모리). */
  secrets?: SecretStore;
  /** 모델 목록을 조회하는 길(시험에서 대역을 넣는다). 없으면 실제 공급자 API · CLI. */
  modelDeps?: Partial<ModelDeps>;
  /** 시계(ms). 들어오는 웹훅의 시각 · 분당 횟수와 계정 한도 요약(초기화가 지난 관측 거르기)에 쓴다 — 시험에서 넣는다. 없으면 코어의 시계. */
  now?: () => number;
  /** 파일 탐색기 API의 한도(시험에서 작은 값을 넣는다). 없으면 코어의 FILE_LIMITS. */
  fileLimits?: Partial<FileLimits>;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.map': 'application/json',
};

/** 대화에서 보여 주는 파일(첨부, 작업 폴더의 미디어)의 종류. 여기 없는 확장자는 내주지 않는다. */
export const MEDIA_MIME: Record<string, string> = {
  ...MIME, '.htm': 'text/html; charset=utf-8', '.jpeg': 'image/jpeg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac', '.weba': 'audio/webm',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.ogv': 'video/ogg', '.mkv': 'video/x-matroska', '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.markdown': 'text/plain; charset=utf-8', '.log': 'text/plain; charset=utf-8', '.csv': 'text/plain; charset=utf-8', '.tsv': 'text/plain; charset=utf-8',
  '.jsonl': 'text/plain; charset=utf-8', '.xml': 'text/plain; charset=utf-8', '.yaml': 'text/plain; charset=utf-8', '.yml': 'text/plain; charset=utf-8', '.toml': 'text/plain; charset=utf-8',
  '.docx': 'application/octet-stream', '.xlsx': 'application/octet-stream', '.pptx': 'application/octet-stream',
};

/**
 * 파일 하나를 내준다. 오디오·영상은 브라우저가 구간 요청(Range)으로 읽으므로 그것을 받는다.
 * 사용자의 작업 폴더에서 온 HTML·SVG가 이 서버의 화면인 척 스크립트를 돌리지 못하게, 응답을 격리(sandbox)한다:
 * 스크립트는 돌 수 있지만 이 서버의 출처·쿠키를 갖지 못한다.
 */
function sendFile(req: IncomingMessage, res: ServerResponse, file: string, name: string, as?: { type: string; attachment: boolean }): void {
  const type = as?.type ?? MEDIA_MIME[extname(file).toLowerCase()];
  if (!type) throw new IrisError('not_found', '화면에서 열 수 없는 종류의 파일입니다.', 404);
  const size = statSync(file).size;
  const attachment = as?.attachment ?? type === 'application/octet-stream';
  const head: Record<string, string | number> = {
    'content-type': type, 'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff', 'accept-ranges': 'bytes',
    // 파일 탐색기의 내려받기(as.attachment)는 메일 첨부와 같은 가장 좁은 정책. 기존 첨부 · 작업 폴더 파일의 머리글은 그대로다.
    'content-security-policy': as?.attachment ? "default-src 'none'; sandbox" : "sandbox allow-scripts; default-src 'self' 'unsafe-inline' data: blob:",
    'content-disposition': `${attachment ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}`,
  };
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
  if (range && size > 0 && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    let end = range[1] && range[2] ? Number(range[2]) : size - 1;
    end = Math.min(end, size - 1);
    if (!(start <= end)) {
      res.writeHead(416, { 'content-range': `bytes */${size}` });
      return void res.end();
    }
    start = Math.max(0, start);
    res.writeHead(206, { ...head, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
    if (req.method === 'HEAD') return void res.end();
    return void createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...head, 'content-length': size });
  if (req.method === 'HEAD') return void res.end();
  createReadStream(file).pipe(res);
}

const ACTOR = 'user:web';
/** Origin 없이 추천 API를 부른 쪽(에이전트 셸의 curl · fetch) — 에이전트 이름표(decisions.ts AGENT_NOTE_ACTOR와 같은 ext-agent: 앞머리). */
const RECOMMEND_API_AGENT = 'ext-agent:api';
/**
 * Origin을 붙여 추천 API를 부른 쪽. 웹 화면에는 추천을 붙이는 단추가 없고 Origin은 에이전트도 붙일 수 있어 누가 붙였는지 가릴 수 없다 —
 * 사용자(user:)로 남기지 않고 불명(recommendAuthor가 unknown으로 읽는 앞머리)으로 남긴다.
 */
const RECOMMEND_API_UNVERIFIED = 'unverified:api';

/**
 * 할 일 요청 본문의 글 칸 하나. 없으면 undefined, null은 nullable일 때만 받고(빈 값), 그 밖의 문자열 아닌 값은 400.
 * String(null)이 "null"로 저장되거나, 문자열이 아닌 기한이 파싱 중 500을 내지 않게 한다.
 */
function todoField(body: Row, key: 'title' | 'note' | 'due', nullable: boolean): string | null | undefined {
  const v = body[key];
  if (v === undefined) return undefined;
  if (v === null && nullable) return null;
  if (typeof v === 'string') return v;
  throw new IrisError('bad_todo', `할 일의 ${key}는 문자열${nullable ? ' 또는 null' : ''}이어야 합니다.`);
}
/** 처리기가 응답을 직접 썼다는 표시(파일을 흘려보낼 때). */
const RAW = Symbol('raw');

/** 명령 한 줄을 낱말로 나눈다. 따옴표로 묶은 부분은 한 낱말이다. 셸을 거치지 않으므로 치환·파이프는 없다. */
export function splitCommand(line: string): string[] {
  const out: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
  for (let m = re.exec(line); m; m = re.exec(line)) out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : (m[2] ?? m[3]!));
  return out;
}

type Handler = (ctx: { params: string[]; query: URLSearchParams; body: Row; req: IncomingMessage; res: ServerResponse }) => unknown | Promise<unknown>;

/** 데이터 홈의 access-token 파일에 적힌 접근 토큰(없거나 비었으면 null). 로그인 때 자동 시작처럼 환경 변수를 줄 수 없는 실행이 쓴다. */
export function fileToken(home: string): string | null {
  try {
    const t = readFileSync(join(home, 'access-token'), 'utf8').trim();
    return t || null;
  } catch {
    return null;
  }
}

export function isLoopback(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

/** 등록된 경로 하나(방법 + `:id` 꼴 경로 글자). 명세(docs/spec/openapi.json)와 맞춰 보는 시험이 읽는다. */
export interface RouteInfo {
  method: string;
  path: string;
  /** table: route(…) 표에 등록된 것, direct: direct(…)로 등록돼 표보다 앞에서 처리되는 것(로그인 · SSE · 올리기 · 작업 폴더 파일). */
  kind: 'table' | 'direct';
}

export function createApp(db: Db, opts: ServerOptions = {}): { server: Server; listen: () => Promise<{ host: string; port: number }>; close: () => Promise<void>; routes: () => RouteInfo[] } {
  const host = opts.host ?? '127.0.0.1';
  const token = opts.token ?? null;
  if (!isLoopback(host) && !token) throw new IrisError('token_required', '루프백이 아닌 주소에 열려면 접근 토큰이 필요합니다(--token 또는 IRIS_TOKEN).');
  const webDir = opts.webDir ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'web', 'dist');
  const sse = new Set<ServerResponse>();

  const routes: [string, RegExp, Handler][] = [];
  // 원래 경로 글자는 명세 시험이 읽을 수 있게 따로 담는다(일치 · 처리에는 쓰지 않는다).
  const routePaths: RouteInfo[] = [];
  const route = (method: string, path: string, h: Handler) => {
    routePaths.push({ method, path, kind: 'table' });
    routes.push([method, new RegExp(`^${path.replace(/:[a-z]+/g, '([^/]+)')}$`), h]);
  };

  /**
   * 표(routes)보다 앞에서, 응답을 직접 쓰는 경로(로그인 · SSE · 올리기 · 작업 폴더 파일). 요청 처리기는 이 목록을 그대로 돌며 가른다 —
   * 명세 시험이 읽는 routes()도 이 목록에서 나오므로 따로 적은 사본이 없다. `:path`(맨 끝)는 빗금을 품을 수 있는 나머지 경로다.
   * auth: false는 토큰 검사보다 앞(로그인). anyMethod는 방법을 보지 않고 받는다(지금 /api/stream이 그렇다 — 명세에는 GET으로 적는다).
   */
  type DirectHandler = (c: { req: IncomingMessage; res: ServerResponse; url: URL; params: string[] }) => unknown;
  const directRoutes: { method: string; path: string; re: RegExp; auth: boolean; anyMethod: boolean; h: DirectHandler }[] = [];
  const direct = (method: string, path: string, h: DirectHandler, o: { auth?: boolean; anyMethod?: boolean } = {}) =>
    directRoutes.push({ method, path, re: new RegExp(`^${path.replace(/:path$/, '(.+)').replace(/:[a-z]+/g, '([^/]+)')}$`), auth: o.auth ?? true, anyMethod: o.anyMethod ?? false, h });
  const findDirect = (auth: boolean, method: string | undefined, path: string) => {
    for (const d of directRoutes) {
      if (d.auth !== auth || (!d.anyMethod && d.method !== method)) continue;
      const m = d.re.exec(path);
      if (m) return { d, params: m.slice(1) };
    }
    return null;
  };
  direct('POST', '/api/login', async ({ req, res }) => {
    const body = await readBody(req);
    if (!token || body.token !== token) return send(res, 401, { error: { code: 'unauthorized', message: '토큰이 맞지 않습니다.' } });
    res.setHeader('set-cookie', `iris_token=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`);
    return send(res, 200, { ok: true });
  }, { auth: false });
  // 들어오는 웹훅: 밖의 서비스가 보낸 서명된 POST. 접근 토큰 · 쿠키 · Origin을 보지 않고 서명만 본다(코어의 receiveInboundWebhook).
  // /api 밖이라 이 경로 하나만 토큰 검사 밖이다. 받는 곳을 만들거나 바꾸는 길은 /api/webhooks(토큰 + 같은 출처 Origin)와 CLI의 사용자 이름표뿐이다.
  direct('POST', '/hooks/in/:name', async ({ req, res, params }) => {
    const name = params[0]!;
    const max = iw.inboundWebhookMaxBody(db);
    const raw = await readRaw(req, max);
    const r = iw.receiveInboundWebhook(db, secrets, { name, headers: req.headers, rawBody: raw ?? Buffer.alloc(0), tooLarge: raw === null, now: opts.now?.(), redact: token ? [token] : [] });
    // 다 읽지 않은 본문이 남았으면 응답 뒤 연결을 닫는다(남은 바이트를 읽지 않는다).
    if (raw === null) res.setHeader('connection', 'close');
    return send(res, r.status, { ok: r.status < 300, code: r.code, ...(r.task_id ? { task_id: r.task_id } : {}) });
  }, { auth: false });
  direct('GET', '/api/stream', ({ req, res, url }) => stream(req, res, url), { anyMethod: true });
  direct('GET', '/api/sessions/:id/stream', ({ req, res, params }) => sessionStream(req, res, decodeURIComponent(params[0]!)));
  direct('GET', '/api/board/stream', ({ req, res, url }) => boardStream(req, res, url));
  direct('POST', '/api/sessions/:id/uploads', async ({ req, res, url, params }) => send(res, 200, await upload(req, decodeURIComponent(params[0]!), url)));
  const fileRoute: DirectHandler = ({ req, res, params }) => workspaceFile(req, res, decodeURIComponent(params[0]!), params[1]!);
  direct('GET', '/api/sessions/:id/files/:path', fileRoute);
  direct('HEAD', '/api/sessions/:id/files/:path', fileRoute);

  /** 메뉴에 보일 열린 할 일 수와 그중 기한이 지난 수. */
  const todoCounts = () => td.todoCounts(db);

  // ── 상태 ──
  route('GET', '/api/state', () => ({
    version: appVersion(), home: db.home, engine: engineStatus(db), settings: getSettings(db), summary: { ...tk.summary(db), ...todoCounts() }, last_event_id: lastEventId(db), server_time: Date.now(), auth: Boolean(token),
    // 모든 화면 위쪽의 YOLO 표시가 읽는다(꺼질 시각이 지났으면 on: false).
    yolo: yoloState(db),
    // 위쪽 큐 멈춤 표시가 읽는다(src/core/queue-pause.ts).
    queue: queueState(db),
  }));
  route('PATCH', '/api/settings', ({ body, req }) => {
    // 사설망 · 루프백 풀기는 막는 규칙이다 — /api/deny/private처럼 웹 화면(Origin 있음)에서만 받는다. 에이전트 셸의 단순한 curl로 주소 차단을 풀지 못하게.
    if (body.url_allow_private !== undefined && !req.headers.origin) throw new IrisError('origin_required', '사설망 · 루프백 접속 풀기(url_allow_private)는 웹 화면에서만 바꿉니다(Origin 없음). 터미널에서는 iris deny private on | off 를 쓰세요.', 403);
    // 스킬 자동 정리 설정도 같은 방식 — 에이전트가 셸의 curl로 자기가 만든 스킬의 정리를 끄거나 날수를 늘리지 못하게. 터미널에서는 iris settings --skill-*.
    if (SKILL_CURATE_KEYS.some((k) => body[k] !== undefined) && !req.headers.origin) throw new IrisError('origin_required', '스킬 자동 정리 설정(skill_curate · skill_*_days)은 웹 화면에서만 바꿉니다(Origin 없음). 터미널에서는 iris settings --skill-curate on|off --skill-stale-days N --skill-archive-days N --skill-curate-every-days N 을 쓰세요.', 403);
    return updateSettings(db, body, ACTOR);
  });

  // ── yolo 모드(src/core/yolo.ts) ── 상태와 켤 때 보일 풀리는 것 · 그대로인 것 · 감독이 처리하지 못하는 프로젝트. 켜고 끄는 처리자는 웹의 사용자(ACTOR).
  const yoloInfo = () => ({ ...yoloState(db), unlocked: yoloUnlockedKinds(db), exempt: YOLO_EXEMPT_GROUPS, supervisor_gaps: yoloSupervisorGaps(db) });
  route('GET', '/api/yolo', yoloInfo);
  // ── 큐 멈춤(src/core/queue-pause.ts) ── 처리자는 웹의 사용자(ACTOR). 멈추면 엔진이 새 단계를 시작하지 않는다(돌던 실행은 끝까지).
  route('GET', '/api/queue', () => queueState(db));
  route('POST', '/api/queue/pause', ({ body }) => {
    const { changed: _c, ...q } = pauseQueue(db, { actor: ACTOR, reason: body.reason });
    return q;
  });
  route('POST', '/api/queue/resume', () => {
    const { changed: _c, ...q } = resumeQueue(db, { actor: ACTOR });
    return q;
  });
  route('POST', '/api/yolo', ({ body }) => {
    if (typeof body.on !== 'boolean') throw new IrisError('bad_value', 'on 은 true 또는 false 여야 합니다.');
    // min: 양의 정수(분) 또는 비움(null · 없음 — 끌 때까지). 끌 때는 보지 않는다. 숫자가 아닌 값은 setYolo가 거절한다.
    setYolo(db, { on: body.on, min: body.on ? (body.min ?? null) : null, actor: ACTOR });
    return yoloInfo();
  });

  // ── 무조건 막는 규칙(src/core/deny-rules.ts · url-guard.ts) ── 명령 규칙 · 차단 사이트 · 사설망 막기. 바꾸는 처리자는 웹의 사용자(ACTOR).
  // 바꾸기는 코어 함수(addDenyRule · removeDenyRule · addDenySite · removeDenySite · updateSettings)만 부른다 — 처리자 검사 · 값 검사 · 사건은 그쪽이 맡는다.
  // 바꾼 뒤에는 화면이 다시 읽지 않아도 되게 전체를 돌려준다.
  const denyInfo = () => {
    const gaps = denyGapRunners(db);
    return {
      rules: listDenyRules(db).map((pattern, i) => ({ n: i + 1, pattern })),
      sites: listDenySites(db).map((site, i) => ({ n: i + 1, site })),
      block_private: !getSettings(db).url_allow_private,
      gaps,
      gap_text: denyGapText(gaps),
    };
  };
  /** 경로의 번호: 1 이상의 정수 글자만. 그 밖은 코어가 "없는 번호"로 거절하게 NaN. */
  const denyNo = (v: string | undefined): number => (v !== undefined && /^\d+$/.test(v) ? Number(v) : Number.NaN);
  /** 본문의 글 칸: 글이 아니면 빈 글로 넘겨 코어가 "비어 있음"으로 거절하게 한다. */
  const denyText = (v: unknown): string => (typeof v === 'string' ? v : '');
  route('GET', '/api/deny', denyInfo);
  route('POST', '/api/deny/rules', ({ body }) => (addDenyRule(db, denyText(body.pattern), ACTOR), denyInfo()));
  route('DELETE', '/api/deny/rules/:n', ({ params }) => (removeDenyRule(db, denyNo(params[0]), ACTOR), denyInfo()));
  route('POST', '/api/deny/sites', ({ body }) => (addDenySite(db, denyText(body.site), ACTOR), denyInfo()));
  route('DELETE', '/api/deny/sites/:n', ({ params }) => (removeDenySite(db, denyNo(params[0]), ACTOR), denyInfo()));
  route('POST', '/api/deny/private', ({ body }) => {
    if (typeof body.block !== 'boolean') throw new IrisError('bad_value', 'block 은 true(막기) 또는 false(풀기) 여야 합니다.');
    updateSettings(db, { url_allow_private: !body.block }, ACTOR);
    return denyInfo();
  });

  // ── 계정 ──
  route('GET', '/api/accounts', () => cfg.listAccounts(db));
  route('GET', '/api/accounts/usage', () => accountUsage(db, opts.now?.()));
  // 맨 아래 사용량 줄용 가벼운 요약(남은 양 · 막힘만). 모델을 부르지 않는다. logos: 로고 그림이 있는 실행기(화면이 없는 그림을 요청하지 않게).
  route('GET', '/api/accounts/summary', () => ({ ...accountSummary(db, opts.now?.()), logos: listRunnerLogos(db.home) }));
  // 실행기 로고(데이터 홈의 logos/<실행기>.svg|png|webp). 실행기 이름은 등록된 목록에 있는 것만, 웹은 <img>로만 그린다.
  route('GET', '/api/runner-logos/:runner', ({ params, res }) => {
    const logo = readRunnerLogo(db.home, params[0]!);
    res.writeHead(200, {
      'content-type': logo.type, 'content-length': String(logo.data.length), 'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'",
    });
    res.end(logo.data);
    return RAW;
  });
  route('GET', '/api/accounts/run-usage', ({ query }) => runUsageByAccount(db, parseSince(query.get('since') || '5h')));
  route('POST', '/api/accounts', ({ body }) => cfg.addAccount(db, body, ACTOR));
  route('PATCH', '/api/accounts/:id', ({ params, body }) => cfg.updateAccount(db, params[0]!, body, ACTOR));
  route('DELETE', '/api/accounts/:id', ({ params }) => (cfg.removeAccount(db, params[0]!, ACTOR), { ok: true }));
  route('POST', '/api/accounts/:id/clear', ({ params, body }) => {
    const a = cfg.resolveRef(db, 'accounts', params[0]!, '계정');
    return { cleared: cfg.clearAccountState(db, a.id, body.model ?? null, body.reason || '사용자가 직접 해제함', ACTOR) };
  });
  // agy 계정의 한도를 실행 없이 지금 읽는다(모델 호출 없음). ok · cooldown · error는 200의 본문으로 가른다.
  route('POST', '/api/accounts/:id/refresh-limits', ({ params }) => refreshAgyLimits(db, { ref: params[0]!, actor: ACTOR }));

  // ── 프로필 ──
  // 실행기 · 계정별 쓸 수 있는 모델. 조회가 안 되면 기본 목록 + 이미 쓴 모델과 까닭을 준다(live:false). refresh=1이면 캐시를 버린다.
  route('GET', '/api/models', async ({ query }) => ({ groups: await listModelGroups(db, { runner: query.get('runner') || null, account: query.get('account') || null, refresh: query.get('refresh') === '1' }, opts.modelDeps) }));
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
  route('GET', '/api/tasks', ({ query }) => tk.listTasks(db, { status: query.get('status') ?? undefined, project: query.get('project') ?? undefined, open: query.get('open') === '1', limit: Number(query.get('limit') ?? 300) }).map(withPauseInfo));
  route('POST', '/api/tasks', ({ body }) => tk.createTask(db, body as tk.TaskInput, ACTOR));
  route('GET', '/api/tasks/:id', ({ params }) => taskDetailView(db, params[0]!));
  // 예정(planned) 작업 고치기: 주어진 필드만 넘긴다(note: null은 메모 지움). touches만 주면 끝나지 않은 작업의 고칠 영역.
  route('PATCH', '/api/tasks/:id', ({ params, body }) => {
    const patch: { title?: string; note?: string | null; needs_decision?: string; decision?: unknown; touches?: string | string[] | null } = {};
    if (body.title !== undefined) patch.title = String(body.title);
    // 고칠 영역만 주면 끝나지 않은 작업 무엇이든(예정이 아니어도) 바꾼다. null · 'none'이면 지움.
    if (body.touches !== undefined) patch.touches = body.touches;
    if (body.note !== undefined) patch.note = body.note === null ? null : String(body.note);
    if (body.needs_decision !== undefined && body.needs_decision !== null) patch.needs_decision = String(body.needs_decision);
    if (body.decision !== undefined) patch.decision = body.decision;
    return tk.editPlannedTask(db, params[0]!, patch, ACTOR);
  });
  // 예정 작업에 지시서(본문 또는 지시문 파일)를 붙여 대기열로.
  route('POST', '/api/tasks/:id/ready', ({ params, body }) => (tk.readyTask(db, params[0]!, body as tk.ReadyInput, ACTOR), tk.getTask(db, params[0]!)));
  // 예정 작업을 완료로 닫기(엔진 밖에서 끝낸 일). 결과 메모는 선택.
  route('POST', '/api/tasks/:id/done', ({ params, body }) => tk.finishPlannedTask(db, params[0]!, body.note === undefined || body.note === null ? undefined : String(body.note), ACTOR));
  route('POST', '/api/tasks/:id/cancel', ({ params, body }) => (tk.cancelTask(db, params[0]!, body.reason ?? '', ACTOR, { confirmed: body.confirm === true, howToConfirm: '실행 중인 작업을 취소하려면 본문에 confirm: true를 주세요.' }), tk.getTask(db, params[0]!)));
  // ── 작업 하나 세우기 · 이어 가기 · 작업자 바꾸기(src/core/task-pause.ts) ── 처리자는 웹의 사용자(ACTOR). 권한은 큐 멈춤과 같다(Origin을 보지 않는다 — CLI는 사용자 · 에이전트 모두).
  // 응답은 작업 상세(taskDetailView — pause_info · reassigns 포함). 거절(끝남 · 이미 세움 · 반영 중 · 세운 작업 아님 · 실행 중)은 409.
  route('POST', '/api/tasks/:id/pause', ({ params, body }) => (pauseTask(db, params[0]!, { actor: ACTOR, reason: body.reason }), taskDetailView(db, params[0]!)));
  route('POST', '/api/tasks/:id/resume', ({ params, body }) => (resumeTask(db, params[0]!, { actor: ACTOR, note: typeof body.note === 'string' ? body.note : null }), taskDetailView(db, params[0]!)));
  // 작업자 바꾸기: profile(이름 또는 ID) · model(글 · null · 'none'은 지움, 주지 않으면 같은 프로필일 때 지금 모델). 돌고 있지 않은 작업 하나에만.
  route('POST', '/api/tasks/:id/reassign', ({ params, body }) => {
    const r = reassignTask(db, params[0]!, { actor: ACTOR, profile: typeof body.profile === 'string' ? body.profile : null, model: body.model === undefined ? undefined : body.model === null ? null : String(body.model) });
    return { changed: r.changed, task: taskDetailView(db, r.task.id) };
  });
  route('POST', '/api/tasks/:id/retry', ({ params, body }) => (tk.retryTask(db, params[0]!, body.note, ACTOR), tk.getTask(db, params[0]!)));
  route('POST', '/api/tasks/:id/after', ({ params, body }) => (setTaskAfter(db, params[0]!, body.after ?? null, ACTOR), tk.taskDetail(db, params[0]!)));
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
    if (query.get('raw')) return readTail(run.log_path, Number(query.get('bytes') ?? 200_000));
    // 원본은 CLI가 낸 JSON 줄이라 그대로는 읽기 어렵다. 넉넉히 읽어 사람이 읽을 글로 바꾼 뒤 끝부분을 준다.
    const tail = readTail(run.log_path, 2_000_000);
    const text = readableLog(tail.text, tail.truncated);
    const max = Number(query.get('bytes') ?? 200_000);
    return { text: text.length > max ? text.slice(-max) : text, size: tail.size, truncated: tail.truncated || text.length > max, activity: run.activity, activity_at: run.activity_at, steps: run.steps, status: run.status };
  });
  route('GET', '/api/evidence/:id/output', ({ params, query }) => {
    const ev = db.get('SELECT * FROM evidence WHERE id = ?', params[0]!);
    if (!ev) throw new IrisError('not_found', '증거를 찾을 수 없습니다.', 404);
    return readTail(ev.output_path, Number(query.get('bytes') ?? 200_000));
  });

  // ── 대화 세션 ──
  route('GET', '/api/sessions', ({ query }) => ss.listSessions(db, { kind: query.get('kind') ?? undefined, id: query.get('id') ?? undefined, limit: Number(query.get('limit') ?? 100) }));
  // profile을 생략하면 기본 프로필(defaultChatProfile)로 만들고 승인 방식은(주지 않았으면) 그 프로필 것. 고를 프로필이 없으면 409 no_profile.
  route('POST', '/api/sessions', ({ body }) => {
    const project = body.project || null;
    if (body.permission_mode !== undefined && body.permission_mode !== null && body.permission_mode !== '' && !cfg.PERMISSION_MODES.includes(body.permission_mode)) throw new IrisError('bad_value', `승인 방식은 ${cfg.PERMISSION_MODES.join(' | ')} 중 하나여야 합니다.`);
    let profile = typeof body.profile === 'string' && body.profile ? body.profile : null;
    if (!profile) profile = defaultChatProfile(db, project)?.id ?? null;
    // model: 글이면 검사한 그 모델, 없거나 null · ''이면 프로필의 모델.
    const model = body.model === undefined || body.model === null || (typeof body.model === 'string' && body.model.trim() === '') ? undefined : checkModelName(body.model);
    if (!profile) throw new IrisError('no_profile', NO_PROFILE_MESSAGE, 409);
    // yolo: true면 만든 뒤 켜기 함수로 켠다(켠 기록 · 사건이 남는다). 처리자는 웹의 사용자(ACTOR). 둘은 한 트랜잭션 — 켜기가 실패하면 만들지 않는다.
    if (body.yolo !== undefined && typeof body.yolo !== 'boolean') throw new IrisError('bad_value', 'yolo는 true | false여야 합니다.');
    if (body.yolo) assertSessionYoloActor(ACTOR);
    return db.tx(() => {
      const s = ss.createSession(db, { profile: profile!, project, permission_mode: body.permission_mode || undefined, title: body.title, model }, ACTOR);
      return body.yolo ? setSessionYolo(db, s.id, true, ACTOR).session : s;
    });
  });
  // 대화 yolo를 켤 때 확인 대화상자에 보일 안내(읽기 전용): 계획 방식이면 그 알림, CLI 실행기면 다른 점(cli-turn.ts yoloRunnerNote).
  // 초안(아직 대화가 없음)과 기존 대화가 같이 쓴다. profile을 생략하면 기본 프로필. /api/sessions/:id 보다 앞에 둔다.
  route('GET', '/api/sessions/yolo-notes', ({ query }) => {
    const mode = query.get('mode') ?? '';
    if (!cfg.PERMISSION_MODES.includes(mode as any)) throw new IrisError('bad_value', `승인 방식은 ${cfg.PERMISSION_MODES.join(' | ')} 중 하나여야 합니다.`);
    const profile = query.get('profile') ? cfg.resolveRef(db, 'profiles', query.get('profile')!, '프로필') : defaultChatProfile(db, null);
    const runner = profile ? yoloRunnerNote(db, { id: '', profile_id: profile.id, permission_mode: mode, unattended: 0, yolo: 1 }) : '';
    return { notes: [mode === 'plan' ? YOLO_FROM_PLAN_NOTE : '', runner].filter(Boolean) };
  });
  // 새 대화를 만들 때 쓰일 값(읽기 전용): 프로필 · 승인 방식 · 폴더. /api/sessions/:id 보다 앞에 둔다.
  route('GET', '/api/sessions/defaults', ({ query }) => {
    const project = query.get('project') ? cfg.resolveRef(db, 'projects', query.get('project')!, '프로젝트') : null;
    const p = defaultChatProfile(db, project?.id ?? null);
    return {
      project: project ? { id: project.id, name: project.name, path: project.path } : null,
      cwd: project?.path ?? `${db.home}/workspace`,
      profile: p ? { id: p.id, name: p.name, runner: p.runner, model: p.model } : null,
      permission_mode: p?.permission_mode ?? null,
    };
  });
  // 대화 보드: 주소에 적힌 세션들의 요약. 어떤 세션을 올렸는지는 서버에 저장하지 않는다(주소가 정본).
  route('GET', '/api/board', ({ query }) => ({ max: ss.BOARD_MAX, panes: ss.boardPanes(db, (query.get('ids') ?? '').split(',').map((x) => x.trim()).filter(Boolean)) }));
  // 대화 상세의 창 사용률(설정 줄): 범주별 어림 없이 숫자만. 값을 모르면 known false(화면은 아무것도 붙이지 않는다).
  const contextBrief = (d: Row) => {
    const p = db.get('SELECT runner, context_window, account_id, fallback_account_ids, model FROM profiles WHERE id = ?', d.profile_id);
    // 창 크기와 출처는 네트워크 없이(기억된 서버 값까지 — src/core/context-window.ts).
    const w = sessionWindow(db, d, p);
    const u = contextUsage({ runner: String(p?.runner ?? 'native'), contextWindow: w?.window ?? p?.context_window ?? null, windowSource: w?.source, state: d.state ?? {} });
    return { known: u.known, percent: u.percent, used: u.used, window: u.window, source: u.source, window_source: u.window_source };
  };
  // 한도 근처 경고: 코어가 단계마다 한 번 남긴 사건(session.context_warn)을 모두(난 차례로). 화면은 난 시각에 기록 사이에 한 줄씩 끼운다 —
  // 한 응답에서 두 단계를 함께 넘어도, 화면이 읽기 전에 요약돼도 놓치지 않는다. 대화 하나의 경고는 요약마다 많아야 둘이다.
  const contextWarns = (sid: string) =>
    db.all(
      "SELECT id, ts, message, json_extract(data, '$.stage') AS stage FROM events WHERE type = 'session.context_warn' AND json_extract(data, '$.session_id') = ? ORDER BY id",
      sid,
    ).map((e) => ({ id: Number(e.id), stage: Number(e.stage), message: String(e.message), at: Number(e.ts) }));
  route('GET', '/api/sessions/:id', ({ params }) => {
    // 화면이 다시 읽을 때도 턴 경계다: 도는 동안 걸어 둔 승인 방식이 남아 있으면 옮긴다.
    applyNextMode(db, params[0]!);
    const d = ss.sessionDetail(db, params[0]!);
    return { ...d, next_mode: d.state?.next_mode ?? null, handoffs: sessionHandoffs(db, params[0]!), settings: settingsState(db, params[0]!), account: sessionAccount(db, params[0]!), goal: goalState(db, d.id), context: contextBrief(d), context_warns: contextWarns(d.id) };
  });
  route('POST', '/api/sessions/:id/messages', ({ params, body }) => {
    const s = ss.getSession(db, params[0]!);
    // 이미지는 base64로도 받는다(Discord·옛 화면). 종류는 보낸 쪽 말이 아니라 파일 머리로 판정한다.
    const raw = Array.isArray(body.images) ? (body.images as Row[]) : [];
    if (raw.length > MAX_IMAGES_PER_TURN) throw new IrisError('bad_turn', `이미지는 한 번에 ${MAX_IMAGES_PER_TURN}장까지 붙일 수 있습니다.`);
    const images = raw.map((i) => ({ ...saveImage(db.home, s.id, Buffer.from(String(i.data ?? '').replace(/^data:[^,]*,/, ''), 'base64'), String(i.name ?? '')), kind: 'image' as const }));
    // 그 밖의 파일(오디오 · 영상 · 문서, 큰 이미지)은 먼저 올려 두고(아래 uploads) 파일 이름으로 가리킨다.
    const refs = Array.isArray(body.files) ? (body.files as Row[]) : [];
    if (refs.length > MAX_FILES_PER_TURN) throw new IrisError('bad_turn', `파일은 한 번에 ${MAX_FILES_PER_TURN}개까지 붙일 수 있습니다.`);
    const files = refs.map((f) => describeUpload(db.home, s.id, String(f.file ?? ''), String(f.name ?? '')));
    return ss.enqueueTurn(db, s.id, String(body.text ?? ''), ACTOR, [...images, ...files]);
  });
  // 대화에 붙은 파일을 화면에 보여 준다. 그 세션의 첨부 폴더 안의 파일만 내준다.
  route('GET', '/api/sessions/:id/attachments/:file', ({ params, req, res }) => {
    const s = ss.getSession(db, params[0]!);
    const file = join(uploadsDir(db.home, s.id), basename(params[1]!));
    if (!insideUploads(db.home, s.id, file) || !existsSync(file)) throw new IrisError('not_found', '첨부 파일을 찾을 수 없습니다.', 404);
    sendFile(req, res, file, basename(file));
    return RAW;
  });
  // 본 것으로 치기(대화 목록의 "새 답" 기준 — core/session-activity.ts): 마지막으로 본 때만 바꾼다(updated_at · 목록 순서는 그대로).
  // 웹 화면(같은 출처)에서 대화를 열 때만 부른다(originRequired). 에이전트 도구 · 대화 도구에는 이 길이 없다.
  route('POST', '/api/sessions/:id/seen', ({ params }) => markSessionSeen(db, params[0]!, opts.now?.() ?? Date.now()));
  route('POST', '/api/sessions/:id/stop', ({ params }) => {
    const stopped = ss.cancelTurns(db, params[0]!, ACTOR);
    applyNextMode(db, params[0]!);
    return { stopped };
  });
  // 설정 바꾸기는 웹 화면(같은 출처)에서 온 요청만 받는다(아래 originRequired). 바뀔 때마다 기록 한 줄을 남긴다.
  // 프로젝트 · 프로필은 첫 메시지 전에만(막히면 409와 이유 코드), 승인 방식은 턴 경계에서 적용한다.
  route('PATCH', '/api/sessions/:id', ({ params, body }) => {
    const id = ss.getSession(db, params[0]!).id;
    const patch = {
      project: body.project === undefined ? undefined : body.project === null ? null : String(body.project),
      profile: typeof body.profile === 'string' && body.profile ? body.profile : undefined,
      permission_mode: body.permission_mode === undefined ? undefined : String(body.permission_mode),
      title: typeof body.title === 'string' ? body.title : undefined,
      // undefined = 그대로, null · '' = 프로필 기본, 글 = 그 모델(첫 메시지 뒤에도, 도는 중이면 409 busy)
      model: body.model as string | null | undefined,
      // undefined = 그대로, true · false = 켜기 · 끄기(setSessionYolo — 처리자는 웹의 사용자). 그 밖의 값은 changeSessionSettings가 400으로 거절한다.
      yolo: body.yolo as boolean | undefined,
    };
    const r = changeSessionSettings(db, id, patch, ACTOR);
    return { ...r.session, next_mode: r.session.state?.next_mode ?? null, mode_change: r.mode_change, yolo_change: r.yolo_change, yolo_note: r.yolo_note, settings: settingsState(db, id) };
  });
  // 새 대화로 이어 가기: 옛 대화는 그대로, 발췌를 들고 고른 프로젝트 · 프로필의 새 대화를 연다.
  route('POST', '/api/sessions/:id/continue', ({ params, body }) => {
    const n = continueSession(db, params[0]!, { project: body.project === undefined ? undefined : body.project === null ? null : String(body.project), profile: typeof body.profile === 'string' && body.profile ? body.profile : undefined }, ACTOR);
    return { ...n, settings: settingsState(db, n.id) };
  });
  // ── 되돌리기(작업 t_909pqma9 2/4): 스냅숏 목록 · 미리 보기 · 복원, 대화 기록 undo(미리 보기 · 실행) · retry ──
  // 쓰기(복원 · undo · retry)는 웹 화면(같은 출처)에서 온 요청만 받는다(originRequired). 에이전트 도구 · 하네스에는 이 길이 없다.
  // 미리 보기(GET)와 실행(POST)을 나눠, 화면이 바뀔 것을 먼저 보이고 확인을 받은 뒤 실행한다.
  const checkpointNo = (v: string) => {
    if (!/^\d+$/.test(v)) throw new IrisError('bad_value', `스냅숏 번호는 숫자여야 합니다: ${v}`);
    return Number(v);
  };
  const sessionRunner = (s: Row) => db.get<{ runner: string }>('SELECT runner FROM profiles WHERE id = ?', s.profile_id)?.runner ?? 'native';
  route('GET', '/api/sessions/:id/checkpoints', ({ params }) => {
    const s = ss.getSession(db, params[0]!);
    return { items: listCheckpoints(db, s.id), enabled: checkpointsWanted(db, s), runner_note: checkpointRunnerNote(sessionRunner(s)) };
  });
  route('GET', '/api/sessions/:id/checkpoints/:n', ({ params, query }) => {
    const s = ss.getSession(db, params[0]!);
    return { ...previewRestore(db, s.id, checkpointNo(params[1]!), { file: query.get('file') || null }), runner_note: checkpointRunnerNote(sessionRunner(s)) };
  });
  route('POST', '/api/sessions/:id/checkpoints/:n/restore', ({ params, body }) => {
    const s = ss.getSession(db, params[0]!);
    const n = checkpointNo(params[1]!);
    if (body.file !== undefined && body.file !== null && typeof body.file !== 'string') throw new IrisError('bad_value', 'file은 작업 폴더 기준 경로(글)여야 합니다.');
    if (body.check !== undefined && typeof body.check !== 'string') throw new IrisError('bad_value', 'check는 미리 보기가 돌려준 값(글)이어야 합니다.');
    assertIdle(db, s.id, RESTORE_BUSY_MESSAGE);
    // 복원 사건(checkpoint.restored)은 코어가 남긴다. check(미리 보기의 값)를 주면 그사이 대상이 바뀌었을 때 409 stale.
    return { ...restoreCheckpoint(db, s.id, n, { file: body.file || null, actor: ACTOR, check: body.check }), runner_note: checkpointRunnerNote(sessionRunner(s)) };
  });
  route('GET', '/api/sessions/:id/undo', ({ params }) => previewUndo(db, params[0]!));
  // 실행에는 미리 보기에서 확인한 대상(message_id, 고를 수 있게 messages)을 함께 보낸다. 그 사이 대상이 바뀌었으면 코어가 409 stale.
  route('POST', '/api/sessions/:id/undo', ({ params, body }) => {
    if (!Number.isInteger(body.message_id) || body.message_id < 1) throw new IrisError('bad_value', 'message_id(미리 보기에서 확인한 주고받기의 첫 메시지 번호)가 필요합니다.');
    if (body.messages !== undefined && (!Number.isInteger(body.messages) || body.messages < 1)) throw new IrisError('bad_value', 'messages는 1 이상의 정수여야 합니다.');
    return undoLastExchange(db, params[0]!, ACTOR, { message_id: body.message_id, messages: body.messages });
  });
  route('POST', '/api/sessions/:id/retry', ({ params }) => retryLastMessage(db, params[0]!, ACTOR));
  // ── 지속 목표(/goal, src/core/goal.ts): 읽기 · 세우기 · 상한 · 끄기 · 다시 켜기 ──
  // 쓰기는 웹 화면(같은 출처)에서 온 요청만 받는다(originRequired). 처리자는 웹의 사용자 — 에이전트 도구 · 하네스에는 이 길이 없다.
  // 보이는 글은 화면이 만든다(web/src/chatGoal.ts — iris chat과 같은 src/core/goal-text.ts).
  route('GET', '/api/sessions/:id/goal', ({ params }) => {
    const s = ss.getSession(db, params[0]!);
    assertGoalChat(s);
    return { goal: goalState(db, s.id), runner: sessionRunner(s) };
  });
  route('POST', '/api/sessions/:id/goal', ({ params, body }) => {
    const s = ss.getSession(db, params[0]!);
    if (body.text !== undefined && typeof body.text !== 'string') throw new IrisError('bad_value', 'text는 목표 글이어야 합니다.');
    if (body.max !== undefined && (typeof body.max !== 'number' || !Number.isInteger(body.max) || body.max < GOAL_MAX_MIN || body.max > GOAL_MAX_LIMIT)) throw new IrisError('bad_value', GOAL_MAX_MESSAGE);
    if (body.text === undefined) {
      if (body.max === undefined) throw new IrisError('bad_value', 'text(목표 글)나 max(자동 이어 가기 상한)가 필요합니다.');
      const before = goalState(db, s.id)?.max;
      return { goal: setGoalMax(db, s.id, body.max as number, ACTOR), before };
    }
    const r = setGoal(db, s.id, body.text as string, ACTOR, body.max !== undefined ? { max: body.max as number } : {});
    return { goal: r.goal, started: Boolean(r.turn) };
  });
  route('POST', '/api/sessions/:id/goal/off', ({ params }) => {
    const s = ss.getSession(db, params[0]!);
    const running = Boolean(db.get("SELECT 1 FROM turns WHERE session_id = ? AND goal = 1 AND status = 'running'", s.id));
    const goal = goalOff(db, s.id, ACTOR);
    return { goal, running: goal ? running : false };
  });
  route('POST', '/api/sessions/:id/goal/resume', ({ params }) => {
    const r = resumeGoal(db, ss.getSession(db, params[0]!).id, ACTOR);
    return { goal: r.goal, started: Boolean(r.turn) };
  });
  // ── 상태 보기(/context · /agents): 읽기만 한다 — 바꾸는 길은 없다. 보이는 글은 iris chat과 같은 코어 함수로 만든다(web/src/chatContext.ts). ──
  // 창 사용 내역: 창 크기 · 쓴 양 · 퍼센트 · 자동 요약 문턱 · 범주별 어림(native만). CLI 실행기가 값을 알려 주지 않았으면 known false.
  route('GET', '/api/sessions/:id/context', ({ params }) => ({ context: sessionContextUsage(db, ss.getSession(db, params[0]!).id) }));
  // 이 대화(와 그 아래 하위 대화)가 만든 하위 대화 · 위임, 제안으로 만든 큐 작업 · 예약(과 승인 전 · 거절된 제안), 도는 백그라운드 실행.
  route('GET', '/api/sessions/:id/agents', ({ params }) => {
    const items = listSessionAgents(db, ss.getSession(db, params[0]!).id);
    return { items, lines: sessionAgentLines(items) };
  });
  // 대화 삭제(R18-2): 끝나지 않은 요청이 있으면 409. 지운 미처리 확인 요청 수 · 연결을 푼 할 일 수를 돌려준다.
  route('DELETE', '/api/sessions/:id', ({ params }) => ss.deleteSession(db, params[0]!, ACTOR));
  // ── 스킬 ──
  route('GET', '/api/skills', ({ query }) => {
    const project = query.get('project') ? cfg.resolveRef(db, 'projects', query.get('project')!, '프로젝트') : null;
    const usage = skillUsage(db);
    const lock = readLock(db.home);
    // 자동 정리(src/core/skill-curator.ts)의 출처 · 단계 · 고정 · 마지막으로 쓰인 때. 전역 스킬만 — 프로젝트 스킬은 origin · stage가 null.
    // 단계는 에이전트가 만든 것(origin agent)만, 그 밖은 null(iris skill list의 "—"와 같다). 보관된 것은 목록에 없다(GET /api/skill-curate/archived).
    const cur = new Map(curatorStatus(db).skills.map((r) => [r.name, r]));
    return listSkills(db.home, project?.path ?? null, { all: true }).map((s) => {
      const c = s.scope === 'global' ? cur.get(s.name) : undefined;
      return {
        ...s, loads: usage.get(s.name)?.loads ?? 0, last_used: usage.get(s.name)?.last ?? null, market: lock[s.name] ?? null,
        origin: c?.origin ?? null, stage: c?.origin === 'agent' ? c.stage : null, pinned: Boolean(c?.pinned), last_used_at: c?.last_used_at ?? null,
      };
    });
  });
  // ── 스킬 자동 정리(src/core/skill-curator.ts) ── 읽기(상태 · 미리 보기 · 보관된 것)는 아무나, 바꾸기(돌리기 · 고정 · 보관 · 되살리기)는
  // 웹 화면(Origin 있음)에서만 받는다(아래 originRequired). 처리자는 웹의 사용자 — 에이전트 도구 · 하네스 · 큐 작업자에는 이 길이 없다.
  // 경로를 /api/skills/<낱말>로 두지 않은 것은 같은 이름의 스킬(GET /api/skills/:name)을 가리지 않으려는 것이다.
  route('GET', '/api/skill-curate', () => curatorStatus(db));
  route('GET', '/api/skill-curate/preview', () => curate(db, { dryRun: true, actor: ACTOR }));
  route('GET', '/api/skill-curate/archived', () => listArchivedSkills(db));
  route('POST', '/api/skill-curate/run', () => curate(db, { actor: ACTOR }));
  route('POST', '/api/skills/:name/pin', ({ params }) => pinSkill(db, params[0]!, true, ACTOR));
  route('POST', '/api/skills/:name/unpin', ({ params }) => pinSkill(db, params[0]!, false, ACTOR));
  route('POST', '/api/skills/:name/archive', ({ params }) => archiveSkill(db, params[0]!, ACTOR));
  route('POST', '/api/skills/:name/restore', ({ params }) => restoreSkill(db, params[0]!, ACTOR));
  route('GET', '/api/skills/audit', () => auditSkills(db.home));
  route('GET', '/api/skills/search', ({ query }) => searchHub(db.home, query.get('q') ?? '', { source: query.get('source') || undefined, limit: Number(query.get('limit') ?? 30) }));
  route('POST', '/api/skills/inspect', async ({ body }) => {
    const i = await inspectSkill(db.home, String(body.identifier ?? ''));
    rmSync(i.quarantine, { recursive: true, force: true });
    return { ...i, quarantine: undefined, body: i.body.slice(0, 20_000) };
  });
  route('POST', '/api/skills/install', ({ body }) => installSkill(db.home, String(body.identifier ?? ''), { force: Boolean(body.force), actor: ACTOR, db }));
  route('POST', '/api/skills/update', ({ body }) => updateSkills(db.home, { apply: Boolean(body.apply), only: body.name ?? null, db }));
  route('GET', '/api/skills/:name', ({ params }) => ({ name: params[0], body: readSkill(db.home, null, params[0]!) }));
  route('DELETE', '/api/skills/:name', ({ params }) => (removeSkill(db.home, params[0]!, ACTOR, db), { ok: true }));

  // ── 외부 도구 서버(MCP) ──
  route('GET', '/api/mcp', () => ({ servers: mcpHub(db.home).status(db), presets: Object.entries(MCP_PRESETS).map(([name, p]) => ({ name, command: [p.command, ...p.args].join(' '), about: p.about })) }));
  route('POST', '/api/mcp', ({ body }) => {
    const p = body.preset ? MCP_PRESETS[String(body.preset)] : null;
    if (body.preset && !p) throw new IrisError('bad_value', `그런 묶음이 없습니다: ${body.preset}`);
    // 화면에서는 명령 한 줄로 받는다. 따옴표로 묶은 인자를 지킨다.
    const words = p ? [p.command, ...p.args] : splitCommand(String(body.command ?? ''));
    return addMcpServer(db, { name: String(body.name ?? ''), command: words[0] ?? null, args: words.slice(1), env: Array.isArray(body.env) ? body.env.map(String) : [], url: body.url ? String(body.url) : null, auth_env: body.auth_env ? String(body.auth_env) : null }, ACTOR);
  });
  route('PATCH', '/api/mcp/:id', ({ params, body }) => setMcpEnabled(db, params[0]!, Boolean(body.enabled), ACTOR));
  route('DELETE', '/api/mcp/:id', ({ params }) => (removeMcpServer(db, params[0]!, ACTOR), { ok: true }));
  route('POST', '/api/mcp/:id/test', ({ params }) => mcpHub(db.home).test(db, params[0]!));

  // ── 로컬 미디어 생성 ──
  route('GET', '/api/media', async () => {
    const url = getSettings(db).media_url;
    return { url, lock: readMediaLock(db), ...(url ? await mediaServerStatus(db, url) : { ok: false, error: null, image: [], music: [] }) };
  });
  route('POST', '/api/media/unlock', () => (clearMediaLock(db, ACTOR), { ok: true }));

  // ── 기능 사용 · Discord ──
  route('GET', '/api/usage', ({ query }) => usageReport(db, FEATURE_OF, { days: Number(query.get('days') ?? 30), project_id: query.get('project') || null }));
  route('GET', '/api/discord', () => {
    const c = getDiscordConfig(db);
    return { ...c, token_present: Boolean(process.env[c.token_env]), connection: opts.discordStatus?.() ?? null };
  });
  route('PATCH', '/api/discord', ({ body }) => setDiscordConfig(db, body, ACTOR));

  // ── 우편함(AI 비서와 편지) ──
  route('GET', '/api/mailbox', () => mailboxView(db));
  route('GET', '/api/mailbox/letter', ({ query }) => mailboxLetter(db, query.get('path') ?? ''));
  route('POST', '/api/mailbox/setup', ({ body }) => setupMailbox(db, String(body.path ?? ''), { auto: body.auto, roster: body.roster, send: body.send }, ACTOR));
  route('POST', '/api/mailbox/off', () => (updateSettings(db, { mailbox_repo: null }, ACTOR), mailboxView(db)));
  route('POST', '/api/mailbox/pull', () => pullMailbox(db));
  route('POST', '/api/mailbox/trust', () => (trustMailbox(db, ACTOR), mailboxView(db)));
  route('POST', '/api/mailbox/send', ({ body }) => sendOwnerLetter(db, { subject: String(body.subject ?? ''), body: String(body.body ?? ''), reply_to: body.reply_to ? String(body.reply_to) : undefined }, ACTOR));
  route('POST', '/api/mailbox/ack', ({ body }) => ackLetter(db, String(body.path ?? ''), ACTOR));
  route('POST', '/api/mailbox/forward', ({ body }) => forwardLetter(db, String(body.path ?? ''), String(body.session ?? ''), ACTOR));
  route('POST', '/api/mailbox/outbox/:id/retry', ({ params }) => retryOutbox(db, params[0]!));

  route('PATCH', '/api/lessons/:id', ({ params, body }) => {
    if (body.status !== undefined) tk.setLessonStatus(db, params[0]!, body.status === 'active' ? 'active' : body.status === 'retired' ? 'retired' : 'proposed', ACTOR, body.reason ?? '');
    if (body.text !== undefined || body.cue !== undefined || body.expected !== undefined || body.kind !== undefined) tk.editLesson(db, params[0]!, body, ACTOR);
    return { ok: true };
  });
  route('GET', '/api/lessons/:id', ({ params }) => lessonHistory(db, params[0]!));
  route('GET', '/api/journal', ({ query }) => db.all(`SELECT j.*, p.name AS project_name FROM journal j LEFT JOIN projects p ON p.id = j.project_id ${query.get('project') ? 'WHERE j.project_id = ?' : ''} ORDER BY j.id DESC LIMIT 100`, ...(query.get('project') ? [query.get('project')] : [])));

  // ── 확인함 ──
  // limit(1~200, 기본 200) · before + before_id(그 요청보다 앞에 만든 것 — 다음 쪽): 웹 화면의 알림이 한 쪽보다 많은 새 요청을 나눠 읽는다.
  // id: 그 요청 하나만 — 알림을 누른 요청이 작업 화면의 첫 쪽 밖에 있을 때.
  route('GET', '/api/inbox', ({ query }) => {
    const lim = Number(query.get('limit'));
    const bc = Number(query.get('before'));
    const bid = query.get('before_id');
    return tk.listInbox(db, {
      status: query.get('status') ?? 'pending', yolo: query.get('yolo') === '1',
      limit: Number.isInteger(lim) && lim > 0 ? Math.min(lim, 200) : undefined,
      before: query.has('before') && Number.isFinite(bc) && bid ? { created_at: bc, id: bid } : undefined,
      id: query.get('id') || undefined,
    });
  });
  // profile · model(선택): 작업자를 바꿔 다시 맡기기. 주지 않으면 지금 그대로 돈다.
  // as_advised: 감독 의견대로(권하는 선택지 + 메모 초안, note를 주면 고친 메모).
  route('POST', '/api/inbox/:id/resolve', ({ params, body }) => body.as_advised === true ? resolveAsAdvised(db, params[0]!, ACTOR, typeof body.note === 'string' ? body.note : undefined) : tk.resolveInbox(db, params[0]!, body.choice, body.note || undefined, ACTOR, {
    profile: typeof body.profile === 'string' ? body.profile : undefined,
    model: body.model === undefined ? undefined : body.model === null ? null : String(body.model),
    pick: typeof body.pick === 'number' || typeof body.pick === 'string' ? body.pick : undefined,
  }));
  // 추천 하나(선택지 id)와 까닭 — 표시일 뿐 처리하지 않는다. choice: null이면 지운다.
  // 붙인 쪽: Origin 없이 부르면(에이전트 셸의 curl · fetch) 에이전트(RECOMMEND_API_AGENT), Origin이 있으면 가릴 수 없어 불명(RECOMMEND_API_UNVERIFIED) — 사용자로 남기지 않는다. 표시에만 쓰인다.
  route('POST', '/api/inbox/:id/recommend', ({ params, body, req }) => tk.recommendInbox(db, params[0]!, body.choice === null ? null : String(body.choice ?? ''), typeof body.why === 'string' ? body.why : undefined, req.headers.origin ? RECOMMEND_API_UNVERIFIED : RECOMMEND_API_AGENT));
  route('POST', '/api/inbox/:id/dismiss', ({ params }) => tk.dismissInbox(db, params[0]!, ACTOR));

  // ── 학습·일정·이벤트 ──
  route('GET', '/api/lessons', () => tk.listLessons(db));
  route('POST', '/api/lessons', ({ body }) => tk.addLesson(db, { ...(body as any), source: body.source || '사용자 입력' }, ACTOR) ?? { duplicate: true });
  route('DELETE', '/api/lessons/:id', ({ params }) => (tk.removeLesson(db, params[0]!, ACTOR), { ok: true }));
  route('GET', '/api/schedules', () => sch.listSchedules(db));
  // at: 밀리초 시각 또는 "내일 09:30" 같은 글(CLI의 --at과 같은 해석).
  route('POST', '/api/schedules', ({ body }) => sch.addSchedule(db, { ...(body as any), at: typeof body.at === 'string' ? sch.parseScheduleAt(body.at) : body.at }, ACTOR));
  route('POST', '/api/schedules/:id/run', ({ params }) => sch.runScheduleNow(db, params[0]!, ACTOR));
  // 고치기 칸(name · cron · project · profile · title · body)이 있으면 고치고, enabled가 있으면 그다음 켜고 끈다(새 주기로 켜지게). 한 트랜잭션 — 하나가 걸리면 둘 다 하지 않는다.
  route('PATCH', '/api/schedules/:id', ({ params, body }) => {
    const patch: sch.SchedulePatch = {};
    for (const k of ['name', 'cron', 'project', 'profile', 'title', 'body'] as const) {
      if (body[k] === undefined) continue;
      if (typeof body[k] !== 'string' && !(k === 'profile' && body[k] === null)) throw new IrisError('bad_args', `${k}는 글이어야 합니다.`);
      patch[k] = body[k];
    }
    return db.tx(() => {
      // 이름을 바꿔도 켜고 끄기가 같은 예약을 찾게 ID로 잇는다.
      const id = Object.keys(patch).length ? sch.updateSchedule(db, params[0]!, patch, ACTOR).id as string : params[0]!;
      // enabled가 없고 고치기 칸도 없으면 지금처럼 끈다(Boolean(undefined)).
      if (body.enabled !== undefined || !Object.keys(patch).length) sch.setScheduleEnabled(db, id, Boolean(body.enabled), ACTOR);
      return { ok: true, schedule: sch.listSchedules(db).find((r) => r.id === id || r.name === id) ?? null };
    });
  });
  route('DELETE', '/api/schedules/:id', ({ params }) => (sch.removeSchedule(db, params[0]!, ACTOR), { ok: true }));
  // 사용자의 할 일(적어 두기만 하는 목록). 바뀌면 이벤트(todo.*)가 남아 실시간 알림(/api/stream)으로 화면에 전해진다.
  route('GET', '/api/todos', ({ query }) => {
    const u = query.get('undated');
    return td.listTodos(db, { status: (query.get('status') || undefined) as td.TodoQuery['status'], due: (query.get('due') || undefined) as td.TodoQuery['due'], from: query.get('from') || undefined, to: query.get('to') || undefined, undated: u === null ? undefined : u === '1' || u === 'true' });
  });
  route('POST', '/api/todos', ({ body }) => td.addTodo(db, { title: todoField(body, 'title', false) ?? '', note: todoField(body, 'note', true) ?? undefined, due: todoField(body, 'due', true) }, ACTOR));
  route('GET', '/api/todos/:id', ({ params }) => td.getTodo(db, params[0]!));
  route('PATCH', '/api/todos/:id', ({ params, body }) => {
    const p: td.TodoPatch = {};
    if (body.title !== undefined) p.title = todoField(body, 'title', false)!;
    if (body.note !== undefined) p.note = todoField(body, 'note', true) ?? '';
    if (body.due !== undefined) p.due = todoField(body, 'due', true) || null;
    return td.editTodo(db, params[0]!, p, ACTOR);
  });
  route('POST', '/api/todos/:id/status', ({ params, body }) => td.setTodoStatus(db, params[0]!, String(body.status ?? '') as td.TodoStatus, ACTOR));
  // 연결 계정(캘린더 · 메일 서버). 비밀값은 넣기(PUT)와 지우기만 된다 — 읽어 주는 경로는 없다.
  const secrets = opts.secrets ?? defaultSecretStore();
  // 확인함에서 승인된 에이전트의 일정 쓰기는 이 보관소로 실행한다(connect/agent-calendar.ts).
  setCalendarWriteRuntime({ store: secrets });
  // 에이전트의 메일 읽기 도구가 본문을 가져올 때도 이 보관소를 쓴다(connect/agent-mail.ts).
  setMailRuntime({ store: secrets });
  // 확인함에서 승인된 에이전트의 메일 보내기도 이 보관소로 보낸다(connect/mail-drafts.ts).
  md.setMailSendRuntime({ store: secrets });
  // 로그인을 저장한 뒤 이 프로세스에서 첫 동기화를 돌린다(oauth.ts 실행 고리). 닫을 때 자기 것이면 뺀다.
  const signinRuntime: oa.SigninRuntime = { afterLogin: firstSyncAfterLogin };
  oa.setSigninRuntime(signinRuntime);
  route('GET', '/api/connections', () => cn.listConnections(db, secrets));
  // 들어오는 웹훅(src/core/inbound-webhooks.ts) — 목록은 비밀값 없이(has_secret만). 만들기 · 고치기 · 켜고 끄기 · 지우기 · rotate · 시험 보내기는
  // 웹 화면(Origin 있음 — 아래 originRequired)에서만 받는다. 처리자는 웹의 사용자(ACTOR) — 값 검사 · 처리자 검사 · 사건은 코어가 맡는다.
  // 비밀값은 만들기 · rotate 응답에만 한 번 싣는다(응답은 늘 cache-control: no-store). 에이전트 도구 · 하네스 · 큐 작업자에는 이 길이 없다.
  // 알려진 한계: 같은 컴퓨터에서 사용자 권한으로 도는 프로세스가 접근 토큰을 읽고 같은 Host의 Origin을 지어 붙이면 지난다 — 그래서 사건 · 목록에 "웹에서"가 드러난다.
  const hookPath = (name: string) => `/hooks/in/${name}`;
  route('GET', '/api/webhooks', () => iw.listInboundWebhooks(db, secrets));
  route('POST', '/api/webhooks', ({ body }) => {
    const r = iw.addInboundWebhook(db, secrets, { name: body.name, project: typeof body.project === 'string' ? body.project : '', scheme: body.scheme, title_tpl: body.title_tpl, body_tpl: body.body_tpl, events: body.events ?? null }, ACTOR);
    return { webhook: r.webhook, secret: r.secret, path: hookPath(r.webhook.name) };
  });
  route('PATCH', '/api/webhooks/:name', ({ params, body }) => {
    // 고칠 수 있는 것: 프로젝트 · 제목 틀 · 본문 틀 · 이벤트 종류 · 켜짐. 서명 방식 · 이름은 코어가 거절한다. 켜짐과 다른 칸을 함께 주면 한 트랜잭션.
    if (body.enabled !== undefined && typeof body.enabled !== 'boolean') throw new IrisError('bad_webhook', 'enabled는 true 또는 false여야 합니다.');
    return db.tx(() => {
      const { enabled, ...patch } = body;
      const fields = ['title_tpl', 'body_tpl', 'events', 'project', 'scheme', 'name'].some((k) => patch[k] !== undefined);
      if (fields || enabled === undefined) iw.updateInboundWebhook(db, params[0]!, patch, ACTOR);
      if (enabled !== undefined) iw.setInboundWebhookEnabled(db, params[0]!, enabled, ACTOR);
      return iw.listInboundWebhooks(db, secrets).find((w) => w.name === params[0] || w.id === params[0]) ?? { ok: true };
    });
  });
  route('DELETE', '/api/webhooks/:name', ({ params }) => (iw.removeInboundWebhook(db, secrets, params[0]!, ACTOR), { ok: true }));
  route('POST', '/api/webhooks/:name/rotate', ({ params }) => {
    const r = iw.rotateInboundWebhookSecret(db, secrets, params[0]!, ACTOR);
    return { webhook: r.webhook, secret: r.secret, path: hookPath(r.webhook.name) };
  });
  route('POST', '/api/webhooks/:name/test', ({ params, body }) => iw.sendInboundWebhookTest(db, secrets, params[0]!, { event: typeof body.event === 'string' ? body.event : undefined, now: opts.now?.(), redact: token ? [token] : [] }, ACTOR));
  // 서비스 미리 설정(서버 주소). /api/connections/:id 보다 앞에 둔다.
  route('GET', '/api/connection-presets', () => cn.presetList());
  route('POST', '/api/connections', ({ body }) => cn.addConnection(db, secrets, body as cn.ConnectionInput, ACTOR));
  // 계정 추가 첫 화면의 서비스 목록(Google · 네이버 · Microsoft(준비 중) · 직접 입력). 비밀값 · 클라이언트 ID는 싣지 않는다(있는지만).
  route('GET', '/api/connection-services', () => connectionServices(db, secrets));
  // 앱 비밀번호로 한 번에 추가(네이버): 먼저 접속 시험, 통과해야 만든다. 비밀값은 보관소에만 — 응답 · 이벤트 · 오류 글에 없다.
  // /api/connections/:id 보다 앞에 둔다.
  route('POST', '/api/connections/quick', ({ body }) => addAccountWithSecret(db, secrets, {
    preset: String(body.preset ?? '') as cn.PresetName, username: body.username, calendar: body.calendar, mail: body.mail, secret: body.secret, servers: body.servers ?? undefined,
  }, ACTOR));
  route('GET', '/api/connections/:id', ({ params }) => cn.getConnection(db, secrets, params[0]!));
  route('PATCH', '/api/connections/:id', ({ params, body }) => cn.updateConnection(db, secrets, params[0]!, body as cn.ConnectionPatch, ACTOR));
  route('DELETE', '/api/connections/:id', ({ params }) => (cn.removeConnection(db, secrets, params[0]!, ACTOR), { ok: true }));
  route('PUT', '/api/connections/:id/secret', ({ params, body }) => cn.setConnectionSecret(db, secrets, params[0]!, body.secret, ACTOR));
  route('DELETE', '/api/connections/:id/secret', ({ params }) => cn.clearConnectionSecret(db, secrets, params[0]!, ACTOR));
  // OAuth(5b단계): 공급자별 클라이언트(ID는 설정, secret은 보관소 — 돌려주지 않는다)와 로그인.
  // 진행 중인 로그인(state · PKCE 값)은 이 서버 프로세스의 메모리에만 있다. 응답에는 로그인 주소 · 상태만 간다(코드 · 토큰 · verifier 없음).
  route('GET', '/api/oauth-clients', () => oa.listOAuthClients(db, secrets));
  route('PUT', '/api/oauth-clients/:provider', ({ params, body }) => oa.setOAuthClient(db, secrets, params[0] as oa.OAuthProvider, { client_id: body.client_id, client_secret: body.client_secret }, ACTOR));
  route('DELETE', '/api/oauth-clients/:provider', ({ params }) => oa.clearOAuthClient(db, secrets, params[0] as oa.OAuthProvider, ACTOR));
  route('POST', '/api/connections/:id/oauth/login', ({ params }) => oa.startLogin(db, secrets, params[0]!, ACTOR));
  // 계정 없이 시작하는 로그인(로그인 한 번으로 계정 만들기). 상태 · 붙여넣기 · 그만두기는 아래 /api/oauth-logins/:id를 같이 쓴다.
  route('POST', '/api/oauth-signins', ({ body }) => oa.startSignin(db, secrets, { provider: body.provider, calendar: body.calendar, mail: body.mail }, ACTOR));
  route('POST', '/api/connections/:id/oauth/logout', ({ params }) => oa.logoutConnection(db, secrets, params[0]!, ACTOR));
  route('GET', '/api/oauth-logins/:id', ({ params }) => oa.loginStatus(params[0]!));
  route('POST', '/api/oauth-logins/:id/paste', ({ params, body }) => oa.pasteLogin(params[0]!, body.url));
  route('POST', '/api/oauth-logins/:id/confirm', ({ params, body }) => oa.confirmLogin(params[0]!, body.accept === true));
  route('DELETE', '/api/oauth-logins/:id', ({ params }) => oa.cancelLogin(params[0]!));
  // 접속 시험: 실제로 붙어 캘린더 목록까지 가져와 본다(DB는 바꾸지 않는다). 결과에 비밀값은 없다.
  route('POST', '/api/connections/:id/test', ({ params }) => cal.testCalendarConnection(db, secrets, params[0]!));
  // 캘린더(공통 일정 모델): 목록 · 켜고 끔 · 지금 동기화 · 기간의 일정(되풀이는 회차로 풀어, 꺼 둔 캘린더 제외).
  route('GET', '/api/calendars', ({ query }) => cal.listCalendars(db, { connection: query.get('account') }));
  route('PATCH', '/api/calendars/:id', ({ params, body }) => cal.setCalendarVisible(db, params[0]!, body.visible, ACTOR));
  route('POST', '/api/calendars/sync', ({ body }) => cal.syncNow(db, secrets, body.account ? String(body.account) : null, { actor: ACTOR }));
  route('GET', '/api/calendar-events', ({ query }) => {
    const { from, to } = cal.parseRange(query.get('from'), query.get('to'));
    // 겹치는 일정 표시(11단계): 회차마다 conflicts(겹치는 회차 목록). 설정 calendar_conflicts를 끄면 빈 목록.
    return annotateConflicts(db, cal.listOccurrences(db, { from, to, connection: query.get('account'), calendar: query.get('calendar') }));
  });
  // 오늘 요약(11단계): 지금 만든 요약 + 오늘 보낸 요약(있으면). 아무것도 보내지 않는다.
  route('GET', '/api/today', () => todayView(db));
  // 내 일정 만들기 · 고치기 · 지우기(사람의 손). 읽기 전용 · 참석자 있는 일정은 막는다(calendar-write.ts).
  route('POST', '/api/calendar-events', ({ body }) => calw.createCalendarEvent(db, secrets, body as calw.EventInput, ACTOR));
  route('PATCH', '/api/calendar-events/:id', ({ params, body }) => calw.updateCalendarEvent(db, secrets, params[0]!, body as calw.EventEdit, ACTOR));
  route('DELETE', '/api/calendar-events/:id', ({ params }) => calw.deleteCalendarEvent(db, secrets, params[0]!, ACTOR));
  // 메일(IMAP 사본): 여러 계정이 한 목록(최신 순) · 대화 묶음 · 보기(본문은 글로 — HTML 원문은 내보내지 않는다) · 동기화 · 오래된 것 · 첨부(요청할 때만) · 할 일로.
  // 메일 서버의 어떤 것도 바꾸지 않는다(읽음 표시도). AI 비서끼리의 편지(/api/mailbox, "우편함")와는 다른 것이다.
  const mailQuery = (q: URLSearchParams): ml.MailQuery => {
    const num = (k: string) => (q.get(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : undefined);
    return {
      account: q.get('account') || null, unread: q.get('unread') === '1' || q.get('unread') === 'true', from: q.get('from') || null, q: q.get('q') || null,
      thread: q.get('thread') || null, folder: q.get('folder') || null, since: num('since') ?? null, until: num('until') ?? null, limit: num('limit'), offset: num('offset'),
    };
  };
  route('POST', '/api/connections/:id/test-mail', ({ params }) => ml.testMailConnection(db, secrets, params[0]!));
  route('GET', '/api/mail', ({ query }) => ml.listMail(db, mailQuery(query)));
  route('GET', '/api/mail/threads', ({ query }) => ml.listThreads(db, mailQuery(query)));
  route('GET', '/api/mail-folders', ({ query }) => ml.listFolders(db, { account: query.get('account') }));
  route('POST', '/api/mail/sync', ({ body }) => ml.syncMailNow(db, secrets, body.account ? String(body.account) : null, { actor: ACTOR }));
  route('POST', '/api/mail/older', ({ body }) => ml.fetchOlderMail(db, secrets, String(body.account ?? ''), { count: body.count !== undefined ? Number(body.count) : undefined, actor: ACTOR }));
  // 메일 초안 · 보내기(9단계). /api/mail/:id 보다 앞에 둔다. 사람이 쓴 초안이다(author user).
  // 보내기는 화면이 받는이 · 계정을 보여 준 판(revision)을 함께 보내야 한다 — 그 누름이 승인이다. 판이 다르면 409.
  const ME: md.DraftBy = { author: 'user', actor: ACTOR };
  const draftBody = (b: Record<string, any>): md.DraftPatch => {
    const out: md.DraftPatch = {};
    for (const k of ['account', 'to', 'cc', 'bcc', 'subject', 'body'] as const) if (b[k] !== undefined) (out as Record<string, unknown>)[k] = b[k];
    return out;
  };
  route('GET', '/api/mail/drafts', ({ query }) => md.listDrafts(db, { box: (query.get('box') || 'drafts') as 'drafts' | 'sent' | 'all', account: query.get('account') || null, limit: query.get('limit') ? Number(query.get('limit')) : undefined }));
  route('POST', '/api/mail/drafts', ({ body }) => md.createDraft(db, { ...draftBody(body), reply_to: typeof body.reply_to === 'string' && body.reply_to ? body.reply_to : null }, ME));
  route('GET', '/api/mail/drafts/:id', ({ params }) => md.getDraft(db, params[0]!));
  route('PATCH', '/api/mail/drafts/:id', ({ params, body }) => md.updateDraft(db, params[0]!, draftBody(body), ME));
  route('POST', '/api/mail/drafts/:id/discard', ({ params }) => md.discardDraft(db, params[0]!, ME));
  route('POST', '/api/mail/drafts/:id/copy', ({ params }) => md.copyDraft(db, params[0]!, ME));
  route('POST', '/api/mail/drafts/:id/send', ({ params, body }) => md.sendDraft(db, secrets, params[0]!, { revision: body.revision == null ? null : Number(body.revision), actor: ACTOR }));
  route('GET', '/api/mail/:id', ({ params }) => ml.openMail(db, secrets, params[0]!));
  // 메일에서 할 일 제안(11단계): 받아들이면 그 메일과 연결된 할 일(제안의 제목 · 기한), 닫으면 다시 뜨지 않는다.
  route('POST', '/api/mail/:id/suggestion/accept', ({ params }) => acceptSuggestion(db, params[0]!, ACTOR));
  route('POST', '/api/mail/:id/suggestion/dismiss', ({ params }) => dismissSuggestion(db, params[0]!, ACTOR));
  route('POST', '/api/mail/:id/todo', ({ params, body }) => ml.todoFromMail(db, params[0]!, ACTOR, { title: typeof body.title === 'string' ? body.title : null, due: typeof body.due === 'string' ? body.due : null }));
  // 첨부는 요청할 때만 서버에서 받아 내려 준다(그 메일의 첨부 목록에 있는 것만, 25MB까지). 브라우저가 열지 않고 내려받게 한다.
  route('GET', '/api/mail/:id/attachments/:part', async ({ params, res }) => {
    const a = await ml.mailAttachment(db, secrets, params[0]!, params[1]!);
    const ascii = a.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    res.writeHead(200, {
      'content-type': 'application/octet-stream', 'content-length': String(a.data.length), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'content-disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(a.name)}`,
      'content-security-policy': "default-src 'none'; sandbox",
    });
    res.end(a.data);
    return RAW;
  });
  route('GET', '/api/events', ({ query }) => listEvents(db, { after: query.has('after') ? Number(query.get('after')) : undefined, task_id: query.get('task') ?? undefined, limit: Number(query.get('limit') ?? 200), newestFirst: query.get('order') !== 'asc' }));

  // ── 대화 파일 탐색기(읽기만) ──
  // 뿌리(기본 작업 폴더 · 등록된 프로젝트 폴더) id + 뿌리 안 상대 경로로만 받는다. 경로 검사 · 한도 · 종류 판정은 코어(core/files.ts)가 한다.
  // 쓰기 경로는 없다. .env 같은 비밀값 파일도 가리지 않는다(사용자 결정) — 지키는 것은 접근 토큰과 뿌리 제한이다.
  const fileOpts = { limits: opts.fileLimits };
  const rootQ = (query: URLSearchParams) => [query.get('root') ?? '', query.get('path') ?? ''] as const;
  route('GET', '/api/files/roots', ({ query }) => {
    const sid = query.get('session');
    // 볼 수 없는 뿌리(데이터 홈 자체 · 그 위 · 기본 작업 폴더 밖의 데이터 홈 안)의 경로는 응답에 싣지 않는다.
    const roots = listRoots(db).map((r) => (r.viewable ? r : { ...r, path: null }));
    return { roots, session: sid ? sessionFolder(db, sid) : null };
  });
  route('GET', '/api/files/list', ({ query }) => listDir(db, ...rootQ(query), fileOpts));
  route('GET', '/api/files/content', ({ query }) => readRootFile(db, ...rootQ(query), fileOpts));
  route('GET', '/api/files/diff', ({ query }) => diffFile(db, ...rootQ(query), fileOpts));
  // 내용 찾기: path 폴더 아래에서 q를 글 그대로(대소문자 무시) 찾는다. 경로 검사 · 상한 · 찾는 말 검사는 코어(core/file-search.ts)가 한다.
  route('GET', '/api/files/search', ({ query }) => searchContent(db, ...rootQ(query), query.get('q') ?? undefined, fileOpts));
  // 날것 바이트: 서버가 정한 안전한 종류(PDF · 그림 · 소리 · 영상)만 인라인, 나머지는 내려받기. HTML · SVG는 text/plain 내려받기라 그려지지 않는다.
  // <img> · <iframe> · 새 탭은 토큰 머리글을 못 보내니 로그인 쿠키(iris_token)로 받는다 — 주소에 토큰을 싣지 않는다.
  route('GET', '/api/files/raw', async ({ query, req, res }) => {
    const f = await openRaw(db, ...rootQ(query), fileOpts);
    const attachment = !f.inline || query.get('download') === '1';
    const type = f.inline ? f.content_type : f.kind === 'html' || f.kind === 'svg' ? 'text/plain; charset=utf-8' : 'application/octet-stream';
    sendFile(req, res, f.real, f.name, { type, attachment });
    return RAW;
  });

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

  /**
   * 대화를 만들거나 설정을 바꾸는 요청은 Origin이 있어야 받는다(브라우저는 같은 출처여도 GET · HEAD가 아닌 요청에 Origin을 붙인다).
   * 에이전트 셸의 단순한 curl · fetch를 막으려는 것이다. Origin을 지어 붙인 요청은 지나간다 — 알려진 한계(docs/chat-settings-plan.md 7절 ⓐ).
   */
  function originRequired(req: IncomingMessage, path: string): boolean {
    return (req.method === 'POST' && path === '/api/sessions') || (req.method === 'PATCH' && /^\/api\/sessions\/[^/]+$/.test(path))
      || (req.method === 'POST' && /^\/api\/sessions\/[^/]+\/(continue|undo|retry|checkpoints\/[^/]+\/restore|goal|goal\/off|goal\/resume|seen)$/.test(path))
      // 막는 규칙 바꾸기(더하기 · 빼기 · 사설망 풀기): 에이전트 셸의 단순한 curl로 규칙을 걷지 못하게. 터미널에서는 iris deny(사용자 이름표만).
      || ((req.method === 'POST' || req.method === 'DELETE') && /^\/api\/deny\//.test(path))
      // 스킬 자동 정리의 바꾸기(돌리기 · 고정 · 고정 풀기 · 보관 · 되살리기): 에이전트가 자기가 만든 스킬의 정리를 셸의 curl로 바꾸지 못하게. 터미널에서는 iris skill(사용자 이름표만).
      || (req.method === 'POST' && (path === '/api/skill-curate/run' || /^\/api\/skills\/[^/]+\/(pin|unpin|archive|restore)$/.test(path)))
      // 들어오는 웹훅의 만들기 · 고치기 · 지우기 · rotate · 시험 보내기: 밖에서 일을 시키는 문이라 에이전트 셸의 단순한 curl로 열지 못하게. 터미널에서는 iris webhook(사용자 이름표만).
      || (req.method !== 'GET' && req.method !== 'HEAD' && /^\/api\/webhooks(\/|$)/.test(path));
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

  async function readBody(req: IncomingMessage, max = 2_000_000): Promise<Row> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > max) throw new IrisError('too_large', '요청이 너무 큽니다.', 413);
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

  /**
   * 본문을 원래 바이트 그대로 읽는다(서명이 바이트 위에서 계산된다). 길이 머리나 읽은 양이 max를 넘으면 더 읽지 않고 null.
   * 남은 본문은 읽지 않고 흘려보내지도 않는다 — 부르는 쪽이 응답에 connection: close를 붙인다.
   */
  function readRaw(req: IncomingMessage, max: number): Promise<Buffer | null> {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > max) return Promise.resolve(null);
    // for await를 중간에 끊으면 요청 흐름과 함께 소켓이 닫혀 응답을 보낼 수 없다 — 사건으로 읽고 넘치면 멈춰 둔다.
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      const stop = () => {
        req.off('data', onData);
        req.off('end', onEnd);
        req.off('error', onError);
        // 멈춘 뒤 보낸 쪽이 끊어도 처리되지 않은 오류로 서버가 죽지 않게 한다.
        req.on('error', () => {});
      };
      const onData = (c: Buffer) => {
        size += c.length;
        if (size <= max) return void chunks.push(c);
        stop();
        req.pause();
        resolve(null);
      };
      const onEnd = () => (stop(), resolve(Buffer.concat(chunks)));
      const onError = (e: Error) => (stop(), reject(e));
      req.on('data', onData);
      req.on('end', onEnd);
      req.on('error', onError);
    });
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname;
    try {
      if (!hostAllowed(req)) return send(res, 403, { error: { code: 'bad_host', message: '허용되지 않은 Host 입니다.' } });
      // 들어오는 웹훅: 등록부(direct, auth: false)에 맞는 것만 받고, /hooks 아래 나머지는 404(화면 파일로 넘기지 않는다).
      if (path === '/hooks' || path.startsWith('/hooks/')) {
        const hook = findDirect(false, req.method, path);
        if (hook) return void (await hook.d.h({ req, res, url, params: hook.params }));
        return send(res, 404, { ok: false, code: 'not_found' });
      }
      if (path.startsWith('/api/')) {
        if (!sameSite(req)) return send(res, 403, { error: { code: 'cross_site', message: '다른 사이트에서 온 요청은 받지 않습니다.' } });
        const open = findDirect(false, req.method, path);
        if (open) return void (await open.d.h({ req, res, url, params: open.params }));
        if (!authorized(req)) return send(res, 401, { error: { code: 'unauthorized', message: '접근 토큰이 필요합니다.' } });
        if (originRequired(req, path) && !req.headers.origin) return send(res, 403, { error: { code: 'origin_required', message: '대화를 만들거나 설정을 바꾸거나 되돌리거나(복원 · undo · retry) 지속 목표 · 막는 규칙 · 스킬 자동 정리 · 들어오는 웹훅을 바꾸는 요청은 웹 화면에서만 받습니다(Origin 없음). 터미널에서는 iris chat의 /mode · /model · /project · /profile · /continue · /goal, 막는 규칙은 iris deny, 스킬 정리는 iris skill curate run · pin · unpin · archive · restore, 들어오는 웹훅은 iris webhook을 쓰세요.' } });
        const hit = findDirect(true, req.method, path);
        if (hit) return void (await hit.d.h({ req, res, url, params: hit.params }));
        if (req.method !== 'GET' && req.method !== 'DELETE' && !(req.headers['content-type'] ?? '').includes('application/json'))
          return send(res, 415, { error: { code: 'bad_content_type', message: 'application/json 으로 보내세요.' } });
        for (const [method, re, h] of routes) {
          if (method !== req.method) continue;
          const m = re.exec(path);
          if (!m) continue;
          // 이미지를 붙일 수 있는 경로만 큰 요청을 받는다(이미지 4장 × 5MB를 base64로).
          const body = req.method === 'GET' || req.method === 'DELETE' ? {} : await readBody(req, /^\/api\/sessions\/[^/]+\/messages$/.test(path) ? 30_000_000 : 2_000_000);
          const out = await h({ params: m.slice(1).map(decodeURIComponent), query: url.searchParams, body, req, res });
          if (out === RAW) return;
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
    let n = 0;
    let seen = 0;
    const timer = setInterval(() => {
      try {
        const evs = listEvents(db, { after: last, limit: 500 });
        for (const e of evs) {
          res.write(`id: ${e.id}\ndata: ${JSON.stringify(e)}\n\n`);
          last = e.id;
        }
        // 실행 중인 작업의 진행은 이벤트로 남기지 않는다(기록이 넘친다). 바뀌었을 때 화면만 다시 읽게 알린다.
        if (++n % 4 === 0) {
          const a = db.get<{ a: number | null }>("SELECT max(activity_at) AS a FROM runs WHERE status = 'running'")?.a ?? 0;
          if (a !== seen) {
            seen = a;
            if (!evs.length) res.write(`data: ${JSON.stringify({ type: 'run.progress' })}\n\n`);
          }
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

  /**
   * 보드용 실시간 통로: 여러 세션의 조각을 한 연결로 보낸다.
   * 브라우저는 한 서버에 동시에 여는 연결 수가 적어서(HTTP/1.1에서 6개), 창마다 연결을 따로 열면 보드가 멈춘다.
   */
  function boardStream(req: IncomingMessage, res: ServerResponse, url: URL): void {
    const ids = [...new Set((url.searchParams.get('ids') ?? '').split(',').map((x) => x.trim()).filter(Boolean))].slice(0, ss.BOARD_MAX);
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write('retry: 2000\n\n');
    sse.add(res);
    const subs = ids.map((sid) => {
      const onEvent = (ev: Row) => {
        const slim = ev.type === 'text' ? ev : ev.type === 'tool_end' ? { type: ev.type } : { type: ev.type };
        res.write(`data: ${JSON.stringify({ sid, ev: slim })}\n\n`);
      };
      sessionBus.on(sid, onEvent);
      return () => sessionBus.off(sid, onEvent);
    });
    const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
    req.on('close', () => {
      clearInterval(ping);
      for (const off of subs) off();
      sse.delete(res);
    });
  }

  /** 파일 올리기: 본문을 그대로(JSON으로 싸지 않고) 받아 디스크에 쓴다. 큰 오디오·영상을 메모리에 다 올리지 않는다. */
  async function upload(req: IncomingMessage, sessionId: string, url: URL): Promise<Row> {
    const s = ss.getSession(db, sessionId);
    const declared = Number(req.headers['content-length'] ?? 0);
    if (declared > MAX_FILE_BYTES) throw new IrisError('too_large', `파일은 ${MAX_FILE_BYTES / 1024 / 1024}MB까지 붙일 수 있습니다.`, 413);
    const dir = uploadsDir(db.home, s.id);
    mkdirSync(dir, { recursive: true });
    const tmp = join(dir, `.tmp-${randomBytes(8).toString('hex')}`);
    const hash = createHash('sha256');
    const out = createWriteStream(tmp);
    let size = 0;
    try {
      for await (const c of req) {
        size += (c as Buffer).length;
        if (size > MAX_FILE_BYTES) throw new IrisError('too_large', `파일은 ${MAX_FILE_BYTES / 1024 / 1024}MB까지 붙일 수 있습니다.`, 413);
        hash.update(c as Buffer);
        if (!out.write(c)) await new Promise<void>((r) => out.once('drain', () => r()));
      }
      await new Promise<void>((r, j) => {
        out.once('error', j);
        out.end(() => r());
      });
    } catch (e) {
      out.destroy();
      rmSync(tmp, { force: true });
      throw e;
    }
    // 본문을 받는 동안 대화가 지워졌으면 받지 않는다(검사와 파일 옮기기는 한 차례 안에서 끝난다 — 사이에 삭제가 끼지 않는다).
    if (!db.get('SELECT 1 FROM sessions WHERE id = ?', s.id)) {
      rmSync(tmp, { force: true });
      throw new IrisError('not_found', '대화를 찾을 수 없습니다 — 올리는 동안 지워졌습니다.', 404);
    }
    return toFileMeta(adoptUpload(db.home, s.id, tmp, hash.digest('hex'), (url.searchParams.get('name') ?? '').slice(0, 200)));
  }

  /** 에이전트가 만들거나 가리킨 작업 폴더의 파일(이미지 · 오디오 · 영상 · HTML …)을 화면에 내준다. 작업 폴더 밖과 숨김 파일은 내주지 않는다. */
  function workspaceFile(req: IncomingMessage, res: ServerResponse, sessionId: string, rest: string): void {
    const s = ss.getSession(db, sessionId);
    const rel = rest.split('/').map(decodeURIComponent).join('/');
    const inside = insideWorkspace(s.cwd, resolve(s.cwd, rel));
    if (!inside) throw new IrisError('not_found', '작업 폴더에서 그 파일을 찾을 수 없습니다.', 404);
    sendFile(req, res, resolve(s.cwd, inside), basename(inside));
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
    routes: () => [...directRoutes.map(({ method, path }) => ({ method, path, kind: 'direct' as const })), ...routePaths.map((r) => ({ ...r }))],
    listen: () => new Promise((res, rej) => {
      server.once('error', rej);
      server.listen(opts.port ?? 4747, host, () => {
        const a = server.address();
        res({ host, port: typeof a === 'object' && a ? a.port : (opts.port ?? 4747) });
      });
    }),
    close: () => new Promise((res) => {
      if (oa.getSigninRuntime() === signinRuntime) oa.setSigninRuntime(null);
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
