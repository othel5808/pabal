// Discord 연동: 채널·DM의 글을 지시로 받고, 답과 확인 요청을 보내고, 버튼으로 승인을 받는다.
// - 이 컴퓨터가 밖으로 여는 상시 연결(Gateway)만 쓴다. 공개 웹훅·중계 서버가 없다.
// - 등록한 사용자 ID만 지시하고 버튼을 누를 수 있다. 목록이 비면 전부 거부한다. 봇·웹훅의 글은 항상 무시한다.
// - 버튼은 웹·CLI와 같은 함수(resolveInbox)를 부른다. 먼저 답한 쪽만 반영되고, 화면의 확인함이 정본이다.
// - 봇 토큰은 저장하지 않는다. 토큰이 든 환경 변수의 이름만 적는다.
import type { Db, Row } from '../core/db.ts';
import { IrisError, now, parseJson } from '../core/util.ts';
import { emit, lastEventId, listEvents } from '../core/events.ts';
import { cancelTurns, createSession, enqueueTurn, getSession } from '../core/sessions.ts';
import { applyNextMode } from '../core/turn-boundary.ts';
import { CHAT_RUNNERS_SQL } from '../core/config.ts';
import { createTask, inflateInbox, resolveInbox, summary } from '../core/tasks.ts';
import { chunk } from '../engine/notify.ts';
import { NOTICE_KINDS } from '../core/osnotify.ts';
import { notifiesNow, ownerCountLine, type InboxOwner } from '../core/inbox-owner.ts';
import { staleLine } from '../core/supervise.ts';
import { yoloNotice } from '../core/yolo.ts';
import { MAX_FILES_PER_TURN, MAX_IMAGE_BYTES, MAX_IMAGES_PER_TURN, kindOf, saveFile, type Attachment } from '../core/attachments.ts';

/** Discord에서 받는 첨부 하나의 상한(Discord의 일반 상한과 같게). */
const MAX_DISCORD_FILE = 25 * 1024 * 1024;

const PLATFORM = 'discord';
const STALE_MS = 300_000;
const MAX_INBOUND = 8000;
const MAX_CHUNKS = 4;

// ───────────────────────── 설정 ─────────────────────────

export interface DiscordBinding { channel_id: string; project_id: string; profile_id: string | null }
export interface DiscordConfig {
  enabled: boolean;
  /** 봇 토큰이 든 환경 변수의 이름. 값은 저장하지 않는다. */
  token_env: string;
  /** 지시와 승인이 허용된 Discord 사용자 ID. 비어 있으면 아무도 허용하지 않는다. */
  allowed_user_ids: string[];
  bindings: DiscordBinding[];
  /** DM으로 온 지시를 처리할 프로젝트·프로필. */
  dm_project_id: string | null;
  dm_profile_id: string | null;
  /** 프로젝트에 묶이지 않은 확인 요청(계정 재로그인 등)을 보낼 채널. 없으면 허용 사용자에게 DM. */
  notify_channel_id: string | null;
}

const DEFAULT: DiscordConfig = { enabled: false, token_env: 'DISCORD_BOT_TOKEN', allowed_user_ids: [], bindings: [], dm_project_id: null, dm_profile_id: null, notify_channel_id: null };
const SNOWFLAKE = /^\d{15,22}$/;

export function getDiscordConfig(db: Db): DiscordConfig {
  return { ...DEFAULT, ...parseJson<Partial<DiscordConfig>>(db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'discord'")?.value, {}) };
}

export function setDiscordConfig(db: Db, patch: Partial<DiscordConfig>, actor: string): DiscordConfig {
  const next = { ...getDiscordConfig(db), ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as DiscordConfig;
  if (!/^[A-Z_][A-Z0-9_]*$/i.test(next.token_env)) throw new IrisError('bad_value', '토큰 환경 변수 이름이 올바르지 않습니다. 토큰 값이 아니라 변수 이름을 적으세요(예: DISCORD_BOT_TOKEN).');
  for (const id of next.allowed_user_ids) if (!SNOWFLAKE.test(id)) throw new IrisError('bad_value', `사용자 ID는 숫자여야 합니다: ${id} (Discord 설정 → 고급 → 개발자 모드를 켜고, 내 프로필을 눌러 "사용자 ID 복사")`);
  for (const b of next.bindings) {
    if (!SNOWFLAKE.test(b.channel_id)) throw new IrisError('bad_value', `채널 ID는 숫자여야 합니다: ${b.channel_id}`);
    if (!db.get('SELECT 1 FROM projects WHERE id = ?', b.project_id)) throw new IrisError('not_found', `프로젝트를 찾을 수 없습니다: ${b.project_id}`, 404);
  }
  if (next.notify_channel_id && !SNOWFLAKE.test(next.notify_channel_id)) throw new IrisError('bad_value', '알림 채널 ID는 숫자여야 합니다.');
  db.run("INSERT INTO meta (key, value) VALUES ('discord', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(next));
  emit(db, { type: 'discord.config', actor, message: `Discord 설정 변경: ${next.enabled ? '켜짐' : '꺼짐'} · 허용 사용자 ${next.allowed_user_ids.length}명 · 채널 ${next.bindings.length}개`, data: {} });
  return next;
}

// ───────────────────────── 연결(전송 계층) ─────────────────────────

export interface DiscordTransport {
  start(onEvent: (type: string, data: Row) => void): Promise<void>;
  stop(): Promise<void>;
  send(channelId: string, payload: Row): Promise<string>;
  edit(channelId: string, messageId: string, payload: Row): Promise<void>;
  respond(interactionId: string, token: string, payload: Row): Promise<void>;
  react(channelId: string, messageId: string, emoji: string): Promise<void>;
  dmChannel(userId: string): Promise<string>;
  /** 메시지에 붙은 파일을 받는다(이미지 입력용). 없으면 첨부를 받지 않는다. */
  download?(url: string, maxBytes: number): Promise<Buffer>;
  status(): { connected: boolean; user: string | null; error: string | null };
}

/** Discord가 첨부 파일을 내주는 주소. 다른 곳을 가리키는 주소는 받지 않는다. */
const ATTACHMENT_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net']);

const API = 'https://discord.com/api/v10';
// GUILDS | GUILD_MESSAGES | DIRECT_MESSAGES | MESSAGE_CONTENT
const INTENTS = (1 << 0) | (1 << 9) | (1 << 12) | (1 << 15);
const FATAL_CLOSE: Record<number, string> = {
  4004: '봇 토큰이 올바르지 않습니다.', 4013: '요청한 intent가 올바르지 않습니다.',
  4014: 'Message Content Intent가 꺼져 있습니다. Discord 개발자 포털 → 내 앱 → Bot → Privileged Gateway Intents에서 켜세요.',
};

/** 실제 Discord Gateway(WebSocket) + REST. 외부 라이브러리 없이 Node 내장 기능만 쓴다. */
export class GatewayTransport implements DiscordTransport {
  private ws: WebSocket | null = null;
  private beat: NodeJS.Timeout | null = null;
  private retry: NodeJS.Timeout | null = null;
  private seq: number | null = null;
  private sessionId: string | null = null;
  private resumeUrl: string | null = null;
  private acked = true;
  private attempts = 0;
  private stopped = false;
  private onEvent: (type: string, data: Row) => void = () => {};
  private state = { connected: false, user: null as string | null, error: null as string | null };
  private token: string;
  private gateway: string;
  private api: string;
  private retryBaseMs: number;

  /** 주소와 재접속 간격은 시험에서 로컬 모의 서버로 돌릴 수 있게 바꿀 수 있다. 운영에서는 기본값(Discord)만 쓴다. */
  constructor(token: string, opts: { gatewayUrl?: string; apiBase?: string; retryBaseMs?: number } = {}) {
    this.token = token;
    this.gateway = opts.gatewayUrl ?? 'wss://gateway.discord.gg';
    this.api = opts.apiBase ?? API;
    this.retryBaseMs = opts.retryBaseMs ?? 1000;
  }

  status() {
    return { ...this.state };
  }

  async start(onEvent: (type: string, data: Row) => void): Promise<void> {
    this.onEvent = onEvent;
    this.stopped = false;
    this.connect(false);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.beat) clearInterval(this.beat);
    if (this.retry) clearTimeout(this.retry);
    try {
      this.ws?.close(1000);
    } catch {}
    this.state.connected = false;
  }

  private connect(resume: boolean): void {
    if (this.stopped) return;
    const url = `${(resume && this.resumeUrl ? this.resumeUrl : this.gateway).replace(/\/+$/, '')}/?v=10&encoding=json`;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.addEventListener('message', (ev) => {
      let p: Row;
      try {
        p = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (p.s != null) this.seq = p.s;
      if (p.op === 10) {
        // HELLO: 심장박동을 시작하고 신원을 밝힌다(또는 끊긴 세션을 잇는다).
        this.acked = true;
        if (this.beat) clearInterval(this.beat);
        this.beat = setInterval(() => {
          // 지난 박동에 답이 없으면 연결이 죽은 것이다. 조용히 멈춰 있지 않고 끊고 다시 잇는다.
          if (!this.acked) return ws.close(4000);
          this.acked = false;
          ws.send(JSON.stringify({ op: 1, d: this.seq }));
        }, p.d.heartbeat_interval);
        if (resume && this.sessionId) ws.send(JSON.stringify({ op: 6, d: { token: this.token, session_id: this.sessionId, seq: this.seq } }));
        else ws.send(JSON.stringify({ op: 2, d: { token: this.token, intents: INTENTS, properties: { os: process.platform, browser: 'iris', device: 'iris' } } }));
      } else if (p.op === 11) this.acked = true;
      else if (p.op === 1) ws.send(JSON.stringify({ op: 1, d: this.seq }));
      else if (p.op === 7) ws.close(4000);
      else if (p.op === 9) {
        if (!p.d) { this.sessionId = null; this.seq = null; }
        ws.close(4000);
      } else if (p.op === 0) {
        if (p.t === 'READY') {
          this.sessionId = p.d.session_id;
          this.resumeUrl = p.d.resume_gateway_url;
          this.state = { connected: true, user: p.d.user?.username ?? null, error: null };
          this.attempts = 0;
        } else if (p.t === 'RESUMED') {
          this.state.connected = true;
          this.attempts = 0;
        }
        try {
          this.onEvent(p.t, p.d ?? {});
        } catch (e) {
          console.error('[discord] 이벤트 처리 오류:', (e as Error).message);
        }
      }
    });
    ws.addEventListener('close', (ev) => {
      if (this.beat) clearInterval(this.beat);
      this.state.connected = false;
      if (this.stopped || this.ws !== ws) return;
      const fatal = FATAL_CLOSE[ev.code];
      if (fatal) {
        this.state.error = fatal;
        return;
      }
      const delay = Math.min(60_000, this.retryBaseMs * 2 ** Math.min(this.attempts++, 6));
      this.retry = setTimeout(() => this.connect(Boolean(this.sessionId)), delay);
    });
    ws.addEventListener('error', () => {
      this.state.error = 'Discord에 연결하지 못했습니다(다시 시도하는 중).';
    });
  }

  private async rest(method: string, path: string, body?: Row): Promise<Row> {
    for (let i = 0; ; i++) {
      const res = await fetch(`${this.api}${path}`, { method, headers: { authorization: `Bot ${this.token}`, 'content-type': 'application/json', 'user-agent': 'DiscordBot (iris, 0.0.1)' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000) });
      if (res.status === 429 && i < 3) {
        const j = (await res.json().catch(() => ({}))) as Row;
        await new Promise((r) => setTimeout(r, Math.min(10_000, Math.ceil((j.retry_after ?? 1) * 1000))));
        continue;
      }
      if (!res.ok) throw new Error(`Discord API ${method} ${path.replace(/\/[\w-]{50,}/, '/…')} → HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
      return res.status === 204 ? {} : ((await res.json().catch(() => ({}))) as Row);
    }
  }

  async send(channelId: string, payload: Row): Promise<string> {
    return (await this.rest('POST', `/channels/${channelId}/messages`, { allowed_mentions: { parse: [] }, ...payload })).id;
  }
  async edit(channelId: string, messageId: string, payload: Row): Promise<void> {
    await this.rest('PATCH', `/channels/${channelId}/messages/${messageId}`, payload);
  }
  async respond(interactionId: string, token: string, payload: Row): Promise<void> {
    await this.rest('POST', `/interactions/${interactionId}/${token}/callback`, payload);
  }
  async react(channelId: string, messageId: string, emoji: string): Promise<void> {
    await this.rest('PUT', `/channels/${channelId}/messages/${messageId}/reactions/${encodeURIComponent(emoji)}/@me`);
  }
  async download(url: string, maxBytes: number): Promise<Buffer> {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !ATTACHMENT_HOSTS.has(u.hostname)) throw new Error('Discord의 첨부 주소가 아닙니다.');
    const res = await fetch(u, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error('파일이 너무 큽니다.');
    return buf;
  }
  async dmChannel(userId: string): Promise<string> {
    return (await this.rest('POST', '/users/@me/channels', { recipient_id: userId })).id;
  }
}

// ───────────────────────── 다리(지시 받기·답 보내기·버튼) ─────────────────────────

const HELP = [
  '**Iris** — 이 채널에 쓴 글은 지시로 전달됩니다.',
  '`!new [지시]` 새 대화를 시작',
  '`!stop` 지금 돌고 있는 요청을 멈춤',
  '`!status` 작업·확인 요청 현황',
  '`!task 제목` (다음 줄부터 내용) 작업 큐에 바로 넣기',
  '`!help` 이 안내',
].join('\n');

/** 이 선택지는 글을 같이 적어야 한다(직접 답하기, 검증 명령 적기). 버튼을 누르면 입력 창을 띄운다. */
const needsNote = (kind: string, option: string) => (kind === 'user_question' && option === 'answer') || (kind === 'lesson_guard' && option === 'guard');

export class DiscordBridge {
  db: Db;
  t: DiscordTransport;
  private timer: NodeJS.Timeout | null = null;
  private pumping = false;
  private botId: string | null = null;

  constructor(db: Db, transport: DiscordTransport) {
    this.db = db;
    this.t = transport;
  }

  async start(pollMs = 1000): Promise<void> {
    if (!this.db.get("SELECT 1 FROM meta WHERE key = 'discord_cursor'")) this.setCursor(lastEventId(this.db));
    await this.t.start((type, data) => void this.onEvent(type, data).catch((e) => emit(this.db, { type: 'discord.error', actor: 'engine', message: `Discord 처리 오류: ${(e as Error).message.slice(0, 200)}`, data: {} })));
    this.timer = setInterval(() => void this.pump(), pollMs);
    this.timer.unref?.();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.t.stop();
  }

  private cfg(): DiscordConfig {
    return getDiscordConfig(this.db);
  }
  private cursor(): number {
    return Number(this.db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'discord_cursor'")?.value ?? 0);
  }
  private setCursor(n: number): void {
    this.db.run("INSERT INTO meta (key, value) VALUES ('discord_cursor', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", String(n));
  }

  /** 사람이고, 등록된 ID인가. 이름이나 역할은 보지 않는다. 목록이 비면 아무도 통과하지 못한다. */
  allowed(user: Row | undefined | null, extra: Row = {}): boolean {
    if (!user?.id || user.bot === true || user.system === true || extra.webhook_id) return false;
    return this.cfg().allowed_user_ids.includes(String(user.id));
  }

  async onEvent(type: string, d: Row): Promise<void> {
    if (type === 'READY') this.botId = d.user?.id ?? null;
    else if (type === 'MESSAGE_CREATE') await this.onMessage(d);
    else if (type === 'INTERACTION_CREATE') await this.onInteraction(d);
  }

  // ── 받은 글 ──

  private async onMessage(d: Row): Promise<void> {
    const { db } = this;
    if (!this.allowed(d.author, d)) return;
    const cfg = this.cfg();
    const dm = !d.guild_id;
    const binding = dm ? (cfg.dm_project_id ? { channel_id: d.channel_id, project_id: cfg.dm_project_id, profile_id: cfg.dm_profile_id } : null) : cfg.bindings.find((b) => b.channel_id === d.channel_id) ?? null;
    const mentioned = this.botId ? (d.mentions ?? []).some((m: Row) => m.id === this.botId) : false;
    if (!binding) {
      // 묶이지 않은 채널의 글은 지시가 아니다. 봇을 직접 부른 경우에만 안내한다.
      if (dm || mentioned) await this.say(d.channel_id, dm ? 'DM으로 받은 지시를 처리할 프로젝트가 지정돼 있지 않습니다. `iris discord dm --project <이름>` 으로 지정하세요.' : '이 채널은 프로젝트에 연결돼 있지 않습니다. `iris discord bind --channel <채널 ID> --project <이름>` 으로 연결하세요.');
      return;
    }
    // 같은 글은 한 번만 처리한다(재연결로 같은 이벤트가 다시 와도).
    if (db.run('INSERT OR IGNORE INTO inbound (platform, message_id, channel_id, author_id, outcome, created_at) VALUES (?,?,?,?,?,?)', PLATFORM, d.id, d.channel_id, d.author.id, 'received', now()).changes === 0) return;
    const mark = (outcome: string, extra: Row = {}) => db.run('UPDATE inbound SET outcome = ?, session_id = ?, turn_id = ? WHERE platform = ? AND message_id = ?', outcome, extra.session_id ?? null, extra.turn_id ?? null, PLATFORM, d.id);
    // 꺼져 있던 동안 쌓인 오래된 글은 실행하지 않는다.
    if (d.timestamp && now() - Date.parse(d.timestamp) > STALE_MS) return void mark('stale');
    let text = String(d.content ?? '');
    if (this.botId) text = text.replace(new RegExp(`<@!?${this.botId}>`, 'g'), '');
    text = text.trim();
    // 첨부: 이미지는 모델이 직접 보고, 오디오 · 영상 · 문서는 파일 위치로 전달한다(웹과 같은 첨부 모델). 종류는 받은 뒤 파일 머리로 판정한다.
    const files = (d.attachments ?? []) as Row[];
    const isImage = (f: Row) => String(f.content_type ?? '').startsWith('image/');
    const images = this.t.download ? files.filter((f) => isImage(f) && Number(f.size ?? 0) <= MAX_IMAGE_BYTES).slice(0, MAX_IMAGES_PER_TURN) : [];
    const others = this.t.download ? files.filter((f) => !isImage(f) && Number(f.size ?? 0) <= MAX_DISCORD_FILE).slice(0, MAX_FILES_PER_TURN - images.length) : [];
    const skipped = files.length - images.length - others.length;
    if (!text && !images.length && !others.length) {
      mark('empty');
      if (files.length) await this.say(d.channel_id, `첨부를 받지 못했습니다. 이미지는 ${MAX_IMAGE_BYTES / 1024 / 1024}MB, 그 밖의 파일(오디오·영상·문서)은 ${MAX_DISCORD_FILE / 1024 / 1024}MB까지 받습니다. 지시를 글로 적어 주세요.`);
      return;
    }
    if (text.length > MAX_INBOUND) {
      mark('too_long');
      await this.say(d.channel_id, `지시가 너무 깁니다(${text.length}자, 상한 ${MAX_INBOUND}자). 잘라서 실행하지 않았습니다. 줄여서 다시 보내 주세요.`);
      return;
    }
    const actor = `user:discord:${d.author.id}`;
    const project = db.get('SELECT * FROM projects WHERE id = ?', binding.project_id);
    if (!project) {
      mark('no_project');
      await this.say(d.channel_id, '연결된 프로젝트가 삭제됐습니다. 채널 연결을 다시 설정하세요.');
      return;
    }
    try {
      if (text.startsWith('!')) {
        const [cmd, ...rest] = text.split(/\s+/);
        const arg = text.slice(cmd!.length).trim();
        if (cmd === '!help') return void (mark('command'), await this.say(d.channel_id, HELP));
        if (cmd === '!status') {
          const s = summary(db);
          const cur = this.currentSession(d.channel_id);
          return void (mark('command'), await this.say(d.channel_id, `**${project.name}** · 작업: 실행 ${s.tasks.running} · 대기열 ${s.tasks.queued} · 확인 필요 ${s.tasks.needs_user} · 계정 대기 ${s.tasks.waiting}\n내 차례 ${s.inbox_pending + s.inbox_agent}건${s.inbox_agent ? ` (그중 에이전트가 처리할 수 있는 것 ${s.inbox_agent}건)` : ''}${s.inbox_notice ? ` (알림 ${s.inbox_notice}건 따로)` : ''}${cur ? `\n이 채널의 대화: ${cur.title} — ${cur.status === 'idle' ? '쉬는 중' : cur.status_reason || cur.status}` : ''}`));
        }
        if (cmd === '!stop') {
          const cur = this.currentSession(d.channel_id);
          const n = cur ? cancelTurns(db, cur.id, actor) : 0;
          if (cur) applyNextMode(db, cur.id);
          return void (mark('command'), await this.say(d.channel_id, n ? '멈췄습니다.' : '돌고 있는 요청이 없습니다.'));
        }
        if (cmd === '!task') {
          const [title, ...body] = arg.split('\n');
          if (!title?.trim()) return void (mark('command'), await this.say(d.channel_id, '`!task 제목` 다음 줄부터 내용을 적어 주세요.'));
          const { task, duplicate } = createTask(db, { project: project.id, title: title.trim(), body: body.join('\n').trim(), profile: binding.profile_id }, actor);
          return void (mark('command'), await this.say(d.channel_id, duplicate ? `같은 작업이 이미 열려 있습니다: ${task.id}` : `작업을 큐에 넣었습니다: **${task.title}** (${task.id}). 끝나거나 확인이 필요하면 여기로 알립니다.`));
        }
        if (cmd === '!new') {
          db.run('DELETE FROM channel_sessions WHERE platform = ? AND channel_id = ?', PLATFORM, d.channel_id);
          if (!arg) return void (mark('command'), await this.say(d.channel_id, '새 대화를 시작합니다. 다음 글부터 새 대화로 들어갑니다.'));
          text = arg;
        } else {
          void rest;
          return void (mark('command'), await this.say(d.channel_id, `모르는 명령입니다: ${cmd}\n${HELP}`));
        }
      }
      const session = this.currentSession(d.channel_id) ?? this.newSession(d.channel_id, project, binding.profile_id, text || (images.length ? '이미지' : '첨부 파일'), actor);
      const saved: Attachment[] = [];
      let failed = skipped;
      for (const f of [...images, ...others]) {
        try {
          const a = saveFile(db.home, session.id, await this.t.download!(String(f.url), isImage(f) ? MAX_IMAGE_BYTES : MAX_DISCORD_FILE), String(f.filename ?? ''));
          // 이미지라고 보냈지만 이미지가 아닌 것, 이미지 수 초과는 받지 않는다.
          if (kindOf(a) === 'image' && saved.filter((x) => kindOf(x) === 'image').length >= MAX_IMAGES_PER_TURN) failed++;
          else saved.push(a);
        } catch {
          failed++;
        }
      }
      const turn = enqueueTurn(db, session.id, failed ? `${text}\n\n(첨부 ${failed}개는 전달되지 않았다 — 받을 수 없는 종류이거나 너무 크거나 받지 못함)` : text, actor, saved);
      mark('queued', { session_id: session.id, turn_id: turn.id });
      db.run('INSERT OR IGNORE INTO deliveries (platform, kind, ref, channel_id, message_id, status, created_at) VALUES (?,?,?,?,?,?,?)', PLATFORM, 'turn', turn.id, d.channel_id, d.id, 'pending', now());
      // 접수 표시는 글이 아니라 반응 하나로 한다. 지시 본문을 되받아 적지 않는다.
      await this.t.react(d.channel_id, d.id, '👀').catch(() => {});
    } catch (e) {
      mark('error');
      await this.say(d.channel_id, `지시를 받지 못했습니다: ${(e as Error).message.slice(0, 300)}`);
    }
  }

  private currentSession(channelId: string): Row | null {
    const r = this.db.get('SELECT session_id FROM channel_sessions WHERE platform = ? AND channel_id = ?', PLATFORM, channelId);
    if (!r) return null;
    try {
      return getSession(this.db, r.session_id);
    } catch {
      return null;
    }
  }

  private newSession(channelId: string, project: Row, profileId: string | null, title: string, actor: string): Row {
    const { db } = this;
    const usable = (id: string | null | undefined) => (id ? db.get(`SELECT id FROM profiles WHERE id = ? AND runner IN (${CHAT_RUNNERS_SQL})`, id)?.id : undefined);
    const profile = usable(profileId) ?? usable(project.default_profile_id) ?? db.get(`SELECT id FROM profiles WHERE runner IN (${CHAT_RUNNERS_SQL}) ORDER BY (runner != 'native'), created_at LIMIT 1`)?.id;
    if (!profile) throw new IrisError('no_profile', '대화에 쓸 프로필이 없습니다(native · claude · codex · agy 실행기).');
    const s = createSession(db, { profile, project: project.id, title: title.replace(/\s+/g, ' ').slice(0, 60) }, actor);
    db.run('INSERT INTO channel_sessions (platform, channel_id, session_id, updated_at) VALUES (?,?,?,?) ON CONFLICT(platform, channel_id) DO UPDATE SET session_id = excluded.session_id, updated_at = excluded.updated_at', PLATFORM, channelId, s.id, now());
    return s;
  }

  private async say(channelId: string, text: string, components?: Row[]): Promise<string | null> {
    let last: string | null = null;
    const parts = chunk(text);
    for (let i = 0; i < parts.length; i++) last = await this.t.send(channelId, { content: parts[i], ...(components && i === parts.length - 1 ? { components } : {}) });
    return last;
  }

  // ── 보내기: 답, 확인 요청, 작업 완료 ──

  async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      await this.deliverTurns();
      await this.deliverInbox();
      await this.closeResolved();
      await this.deliverTaskEvents();
    } catch (e) {
      emit(this.db, { type: 'discord.error', actor: 'engine', message: `Discord 전달 오류: ${(e as Error).message.slice(0, 200)}`, data: {} });
    } finally {
      this.pumping = false;
    }
  }

  private setDelivery(kind: string, ref: string, status: string, messageId?: string | null, error?: string | null): void {
    this.db.run('UPDATE deliveries SET status = ?, message_id = coalesce(?, message_id), error = ? WHERE platform = ? AND kind = ? AND ref = ?', status, messageId ?? null, error ?? null, PLATFORM, kind, ref);
  }

  /** 메신저로 온 지시의 답을 그 채널에 보낸다. 같은 답을 두 번 보내지 않는다. */
  private async deliverTurns(): Promise<void> {
    const { db } = this;
    for (const dl of db.all("SELECT * FROM deliveries WHERE platform = ? AND kind = 'turn' AND status IN ('pending','waiting')", PLATFORM)) {
      const turn = db.get('SELECT * FROM turns WHERE id = ?', dl.ref);
      if (!turn) { this.setDelivery('turn', dl.ref, 'gone'); continue; }
      if (turn.status === 'waiting' && dl.status === 'pending') {
        this.setDelivery('turn', dl.ref, 'waiting');
        await this.say(dl.channel_id, `⏳ ${String(turn.error ?? '계정이 풀리기를 기다리는 중').slice(0, 400)}`).catch(() => {});
        continue;
      }
      if (!['done', 'failed', 'cancelled'].includes(turn.status)) continue;
      // 보내기 전에 상태를 먼저 바꾼다. 보내다 죽어도 같은 답이 다시 나가지 않는다(닿았는지 모르면 unknown).
      this.setDelivery('turn', dl.ref, 'sending');
      try {
        let text: string;
        if (turn.status === 'failed') text = `❌ 요청이 실패했습니다: ${String(turn.error ?? '').slice(0, 600)}`;
        else if (turn.status === 'cancelled') text = '⏹ 멈췄습니다.';
        // 돌고 있던 요청에 합쳐진 말: 답은 그 요청이 끝날 때 한 번 나간다.
        else if (turn.stop_reason === 'merged') text = '↪ 지금 하고 있는 일에 반영했습니다.';
        else {
          const s = getSession(db, turn.session_id);
          const last = db.get("SELECT content FROM messages WHERE session_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1", turn.session_id);
          const body = parseJson<Row[]>(last?.content, []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
          const lv = s.state.last_verify;
          const tails = [
            turn.stop_reason === 'budget' ? '_(호출 한도에 도달해 정리하고 멈췄습니다. "이어서"라고 하면 계속합니다.)_' : turn.stop_reason === 'denied' ? '_(승인되지 않은 동작이 이어져 멈췄습니다. 어떻게 할지 알려 주세요.)_' : turn.stop_reason === 'refusal' ? '_(모델이 이 요청을 거절했습니다.)_' : turn.stop_reason === 'max_tokens' ? '_(출력 한도에서 잘렸습니다.)_' : '',
            lv && lv.at >= (turn.started_at ?? 0) ? `_시스템 검증: ${lv.passed ? '통과' : '실패'} (${(lv.commands as string[]).join(', ')})_` : '',
          ].filter(Boolean);
          text = [body || '(답이 비어 있습니다)', ...tails].join('\n\n');
        }
        const id = await this.say(dl.channel_id, text);
        this.setDelivery('turn', dl.ref, 'sent', id);
        if (dl.message_id) await this.t.react(dl.channel_id, dl.message_id, turn.status === 'done' ? '✅' : turn.status === 'failed' ? '❌' : '⏹').catch(() => {});
      } catch (e) {
        this.setDelivery('turn', dl.ref, 'unknown', null, (e as Error).message.slice(0, 300));
        emit(db, { type: 'discord.error', actor: 'engine', message: `답 전달 실패(닿았는지 알 수 없음): ${(e as Error).message.slice(0, 160)}`, data: { turn_id: dl.ref } });
      }
    }
  }

  private async channelFor(item: Row): Promise<string | null> {
    const cfg = this.cfg();
    if (item.session_id) {
      // 하위·검토 세션의 요청은 그 뿌리 대화가 있는 채널로 간다.
      let sid: string | null = item.session_id;
      for (let i = 0; sid && i < 4; i++) {
        const ch = this.db.get('SELECT channel_id FROM channel_sessions WHERE platform = ? AND session_id = ?', PLATFORM, sid);
        if (ch) return ch.channel_id;
        sid = this.db.get('SELECT parent_id FROM sessions WHERE id = ?', sid)?.parent_id ?? null;
      }
    }
    const b = item.project_id ? cfg.bindings.find((x) => x.project_id === item.project_id) : null;
    if (b) return b.channel_id;
    if (cfg.notify_channel_id) return cfg.notify_channel_id;
    return cfg.allowed_user_ids[0] ? this.t.dmChannel(cfg.allowed_user_ids[0]).catch(() => null) : null;
  }

  /** 확인 요청을 버튼과 함께 보낸다. 내용이 잘릴 만큼 길면 버튼을 붙이지 않는다 — 다 읽지 못한 것을 승인하게 하지 않는다. */
  private async deliverInbox(): Promise<void> {
    const { db } = this;
    // 에이전트 몫은 보내지 않는다(오래 서 있으면 inbox.stale 알림이 알림 채널로 간다). 보낸 것으로 적지도 않는다 — 설정으로 사용자 몫이 되면 그때 간다.
    const rows = db.all("SELECT i.* FROM inbox i WHERE i.status = 'pending' AND NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.platform = ? AND d.kind = 'inbox' AND d.ref = i.id) ORDER BY i.created_at", PLATFORM)
      .filter((r) => notifiesNow(db, r as Pick<Row, 'kind' | 'title'>)).slice(0, 10);
    for (const raw of rows) {
      const item = inflateInbox(raw);
      const channel = await this.channelFor(item);
      db.run('INSERT OR IGNORE INTO deliveries (platform, kind, ref, channel_id, status, created_at) VALUES (?,?,?,?,?,?)', PLATFORM, 'inbox', item.id, channel ?? '', channel ? 'sending' : 'no_channel', now());
      if (!channel) continue;
      try {
        const parts = chunk(`**[${NOTICE_KINDS[item.kind] ? '알림' : '확인 필요'}]** ${item.title}\n${item.body}`);
        const cut = parts.length > MAX_CHUNKS;
        const shown = cut ? parts.slice(0, MAX_CHUNKS - 1) : parts;
        for (const p of shown.slice(0, -1)) await this.t.send(channel, { content: p });
        const options = item.options as Row[];
        const buttons = options.slice(0, 5).map((o, i) => ({ type: 2, style: /^(deny|cancel|reject|retire)$/.test(o.id) ? 4 : i === 0 ? 1 : 2, label: String(o.label).slice(0, 80), custom_id: `iris:${item.id}:${o.id}` }));
        const lastText = cut ? `${shown.at(-1)}\n\n…내용이 길어 여기에는 일부만 보냈습니다. 다 읽지 못한 것을 승인하지 않도록 버튼을 붙이지 않았습니다. 웹 작업 화면의 내 차례에서 전체를 보고 답해 주세요.` : `${shown.at(-1)}\n${options.map((o) => `-# ${o.label}: ${o.effect}`).join('\n')}`.slice(0, 1990);
        const id = await this.t.send(channel, { content: lastText, ...(cut || !buttons.length ? {} : { components: [{ type: 1, components: buttons }] }) });
        this.setDelivery('inbox', item.id, cut ? 'sent_no_buttons' : 'sent', id);
      } catch (e) {
        this.setDelivery('inbox', item.id, 'unknown', null, (e as Error).message.slice(0, 300));
        emit(db, { type: 'discord.error', actor: 'engine', message: `확인 요청 전달 실패: ${(e as Error).message.slice(0, 160)}`, data: { inbox_id: item.id } });
      }
    }
  }

  /** 다른 곳(웹·CLI)에서 답한 확인 요청은 버튼을 닫는다. */
  private async closeResolved(): Promise<void> {
    const rows = this.db.all("SELECT d.*, i.resolution, i.options, i.resolved_by, i.title, i.outcome FROM deliveries d JOIN inbox i ON i.id = d.ref WHERE d.platform = ? AND d.kind = 'inbox' AND d.status = 'sent' AND i.status = 'resolved' LIMIT 10", PLATFORM);
    for (const r of rows) {
      this.setDelivery('inbox', r.ref, 'closed');
      const label = parseJson<Row[]>(r.options, []).find((o) => o.id === r.resolution)?.label ?? r.resolution;
      await this.t.edit(r.channel_id, r.message_id, { content: `**[처리됨]** ${r.title}\n→ ${label} (${String(r.resolved_by).startsWith('user:discord') ? 'Discord' : String(r.resolved_by).replace('user:', '')})${r.outcome ? `\n결과: ${String(r.outcome).slice(0, 300)}` : ''}`, components: [] }).catch(() => {});
    }
  }

  /** 큐 작업이 끝나면 그 프로젝트의 채널에 알린다. 연결이 꺼져 있던 동안의 것은 긁어 오지 않는다. */
  private async deliverTaskEvents(): Promise<void> {
    const cfg = this.cfg();
    const evs = listEvents(this.db, { after: this.cursor(), limit: 200 });
    for (const e of evs) {
      this.setCursor(e.id);
      if (e.type === 'inbox.stale') {
        // 오래 선 결정: 프로젝트마다 묶인 채널로, 없으면 알림 채널로 한 번(그 뒤 한 시간에 한 번까지는 이벤트 쪽이 정한다).
        const groups = new Map<string, Row[]>();
        for (const it of (e.data?.items ?? []) as Row[]) {
          const ch = cfg.bindings.find((x) => x.project_id === it.project_id)?.channel_id ?? cfg.notify_channel_id ?? null;
          if (ch) groups.set(ch, [...(groups.get(ch) ?? []), it]);
        }
        for (const [ch, items] of groups) await this.say(ch, `⏳ **[결정 대기]** ${e.data?.stale_min ?? ''}분 넘게 서 있는 결정 ${items.length}건(${ownerCountLine(items as { owner: InboxOwner }[])})\n${items.map((i) => staleLine(i)).join('\n')}`).catch(() => {});
        continue;
      }
      // yolo 켜짐 · 꺼짐 · 시간이 다 돼 꺼짐(src/core/yolo.ts): 프로젝트에 묶이지 않은 일이라 알림 채널로 한 번(없으면 보내지 않는다).
      const yolo = yoloNotice(e);
      if (yolo) {
        if (cfg.notify_channel_id) await this.say(cfg.notify_channel_id, `⚠️ **[${yolo.title.replace(/^Iris — /, '')}]** ${yolo.body}`).catch(() => {});
        continue;
      }
      if (e.type !== 'task.status' || e.data?.to?.status !== 'done' || !e.task_id) continue;
      const b = cfg.bindings.find((x) => x.project_id === e.project_id);
      if (!b) continue;
      const t = this.db.get('SELECT title FROM tasks WHERE id = ?', e.task_id);
      await this.say(b.channel_id, `✅ **[완료]** ${t?.title ?? e.task_id} (${e.task_id})\n${e.data.reason ?? ''}`).catch(() => {});
    }
  }

  // ── 버튼 ──

  private async onInteraction(d: Row): Promise<void> {
    const { db } = this;
    const user = d.member?.user ?? d.user;
    const reply = (content: string) => this.t.respond(d.id, d.token, { type: 4, data: { content, flags: 64 } });
    const isModal = d.type === 5;
    if (d.type !== 3 && !isModal) return;
    const m = /^iris:([^:]+):(.+)$/.exec(String(d.data?.custom_id ?? ''));
    if (!m) return;
    if (!this.allowed(user)) return void (await reply('이 버튼은 등록된 사용자만 누를 수 있습니다.'));
    const [, inboxId, choice] = m as unknown as [string, string, string];
    const raw = db.get('SELECT * FROM inbox WHERE id = ?', inboxId);
    if (!raw) return void (await reply('이미 없어진 확인 요청입니다.'));
    const item = inflateInbox(raw);
    const option = (item.options as Row[]).find((o) => o.id === choice);
    if (item.status !== 'pending') {
      const label = (item.options as Row[]).find((o) => o.id === item.resolution)?.label ?? item.resolution;
      return void (await this.t.respond(d.id, d.token, { type: 7, data: { content: `**[처리됨]** ${item.title}\n→ ${label} (이미 처리된 요청입니다)`, components: [] } }));
    }
    if (!option) return void (await reply('이 요청에 없는 선택지입니다.'));
    let note: string | undefined;
    if (isModal) note = String(d.data?.components?.[0]?.components?.[0]?.value ?? '').trim() || undefined;
    else if (needsNote(item.kind, choice)) {
      return void (await this.t.respond(d.id, d.token, { type: 9, data: { custom_id: `iris:${inboxId}:${choice}`, title: String(option.label).slice(0, 45), components: [{ type: 1, components: [{ type: 4, custom_id: 'note', style: 2, label: item.kind === 'lesson_guard' ? '검증 명령' : '답', required: true, max_length: 2000 }] }] } }));
    }
    let done: Row;
    try {
      // 웹·CLI와 같은 함수다. 그 사이 다른 곳에서 먼저 답했으면 여기서 오류가 나고 반영되지 않는다.
      done = resolveInbox(db, inboxId, choice, note, `user:discord:${user.id}`);
    } catch (e) {
      return void (await reply(`반영하지 못했습니다: ${(e as Error).message.slice(0, 300)}`));
    }
    this.setDelivery('inbox', inboxId, 'closed');
    await this.t.respond(d.id, d.token, { type: 7, data: { content: `**[처리됨]** ${item.title}\n→ ${option.label}${note ? `: ${note.slice(0, 300)}` : ''}${done.outcome ? `\n결과: ${String(done.outcome).slice(0, 300)}` : ''}`, components: [] } });
  }
}

/** 설정과 환경 변수를 보고 다리를 만든다. 꺼져 있거나 토큰이 없으면 null과 이유를 돌려준다. */
export function createDiscordBridge(db: Db): { bridge: DiscordBridge | null; reason: string } {
  const cfg = getDiscordConfig(db);
  if (!cfg.enabled) return { bridge: null, reason: '꺼짐' };
  const token = process.env[cfg.token_env];
  if (!token) return { bridge: null, reason: `환경 변수 ${cfg.token_env} 가 비어 있음 — 봇 토큰을 이 셸에 설정하고 다시 시작하세요` };
  if (!cfg.allowed_user_ids.length) return { bridge: null, reason: '허용 사용자 ID가 없음 — 아무도 지시할 수 없어 연결하지 않음' };
  if (typeof WebSocket === 'undefined') return { bridge: null, reason: '이 Node 버전에는 WebSocket이 없음(22.4 이상 필요)' };
  return { bridge: new DiscordBridge(db, new GatewayTransport(token)), reason: '연결 중' };
}
