import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { resolveHome } from './util.ts';

export type Row = Record<string, any>;

/** node:sqlite 위의 얇은 래퍼. 저장소(DB)가 정본이고, 프로세스는 메모리 상태로 덮어쓰지 않는다(H-04). */
export class Db {
  raw: DatabaseSync;
  home: string;
  private depth = 0;

  constructor(home: string) {
    this.home = home;
    mkdirSync(home, { recursive: true });
    for (const d of ['logs', 'logs/procs', 'evidence', 'worktrees', 'shims', 'skills', 'workspace', 'uploads']) mkdirSync(join(home, d), { recursive: true });
    this.raw = new DatabaseSync(join(home, 'iris.db'));
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;');
    migrate(this);
  }

  all<T = Row>(sql: string, ...params: any[]): T[] {
    return this.raw.prepare(sql).all(...params) as T[];
  }
  get<T = Row>(sql: string, ...params: any[]): T | undefined {
    return this.raw.prepare(sql).get(...params) as T | undefined;
  }
  run(sql: string, ...params: any[]): { changes: number; lastInsertRowid: number } {
    const r = this.raw.prepare(sql).run(...params);
    return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
  }
  /** 중첩 호출을 허용하는 트랜잭션. */
  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.raw.exec('BEGIN IMMEDIATE');
    this.depth++;
    try {
      const v = fn();
      this.raw.exec('COMMIT');
      return v;
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    } finally {
      this.depth--;
    }
  }
  close(): void {
    this.raw.close();
  }
}

export function openDb(home?: string): Db {
  return new Db(resolveHome(home));
}

/**
 * 프로젝트 걸음 상한(projects.max_steps)의 기본값. 지금까지 가장 긴 작업 실행(206걸음)보다 크게 잡은 값이다(지시서를 쓴 에이전트가 정한 값 — 사용자 결정이 아니다).
 * 새 DB · 옛 DB(마이그레이션) · addProject가 모두 이 값을 쓴다. 바꾸면 이미 있는 프로젝트의 값은 그대로이고, 새로 만드는 DB의 열 기본값과 새 프로젝트에만 걸린다.
 */
export const DEFAULT_MAX_STEPS = 250;

const MIGRATIONS: string[] = [
  `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;

  -- 계정: 전역 한 곳에만 둔다. 내부 키는 id, 이름은 언제든 바꿀 수 있다(X1·X3).
  CREATE TABLE accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    runner TEXT NOT NULL,
    config_dir TEXT,
    command TEXT,
    identity TEXT,
    note TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;

  -- 계정×모델 상태: 값·사유·근거·측정 시각·해제 조건을 한 묶음으로(X4). 행이 없으면 정상.
  CREATE TABLE account_states (
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    model TEXT NOT NULL,
    status TEXT NOT NULL,
    reason TEXT NOT NULL,
    evidence TEXT,
    set_by TEXT NOT NULL,
    measured_at INTEGER NOT NULL,
    release_at INTEGER,
    PRIMARY KEY (account_id, model)
  ) STRICT;

  CREATE TABLE profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    runner TEXT NOT NULL,
    account_id TEXT REFERENCES accounts(id),
    fallback_account_ids TEXT NOT NULL DEFAULT '[]',
    model TEXT,
    instructions TEXT NOT NULL DEFAULT '',
    runner_args TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    path TEXT NOT NULL,
    kind TEXT NOT NULL,
    base_branch TEXT,
    verify TEXT NOT NULL DEFAULT '[]',
    merge_policy TEXT NOT NULL DEFAULT 'approval',
    default_profile_id TEXT REFERENCES profiles(id),
    reviewer_profile_id TEXT REFERENCES profiles(id),
    max_attempts INTEGER NOT NULL DEFAULT 3,
    max_review_rounds INTEGER NOT NULL DEFAULT 3,
    protected TEXT NOT NULL DEFAULT '[]',
    notify_webhook TEXT,
    stage_timeout_min INTEGER NOT NULL DEFAULT 60,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;

  -- 작업: 대화와 독립된 큐의 항목(X7). stage가 체크포인트다.
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'change',
    status TEXT NOT NULL,
    stage TEXT NOT NULL,
    status_reason TEXT NOT NULL,
    attempt INTEGER NOT NULL DEFAULT 0,
    review_round INTEGER NOT NULL DEFAULT 0,
    priority INTEGER NOT NULL DEFAULT 0,
    idem_key TEXT UNIQUE,
    model TEXT,
    branch TEXT,
    worktree TEXT,
    base_sha TEXT,
    head_sha TEXT,
    merged_sha TEXT,
    feedback TEXT,
    result TEXT,
    flags TEXT NOT NULL DEFAULT '{}',
    wait_until INTEGER,
    schedule_id TEXT,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    finished_at INTEGER
  ) STRICT;
  CREATE INDEX tasks_status ON tasks(status, priority DESC, created_at);

  CREATE TABLE runs (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    stage TEXT NOT NULL,
    attempt INTEGER NOT NULL,
    profile_id TEXT,
    account_requested TEXT,
    account_used TEXT,
    model TEXT,
    pid INTEGER,
    status TEXT NOT NULL,
    exit_code INTEGER,
    failure_class TEXT,
    summary TEXT,
    cost_usd REAL,
    log_path TEXT,
    started_at INTEGER NOT NULL,
    ended_at INTEGER
  ) STRICT;
  CREATE INDEX runs_task ON runs(task_id, started_at);

  -- 실행 증거: 시스템이 직접 수집한다. 작업자 자기보고와 구분한다(X6).
  CREATE TABLE evidence (
    id TEXT PRIMARY KEY,
    task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    command TEXT NOT NULL,
    cwd TEXT,
    revision TEXT,
    exit_code INTEGER,
    passed INTEGER NOT NULL,
    output_sha256 TEXT,
    output_path TEXT,
    note TEXT,
    duration_ms INTEGER,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX evidence_task ON evidence(task_id, created_at);
  CREATE INDEX evidence_baseline ON evidence(project_id, kind, revision);

  CREATE TABLE findings (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    round INTEGER NOT NULL,
    severity TEXT NOT NULL,
    text TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    resolved_round INTEGER,
    created_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE comments (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    author TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    consumed_at INTEGER
  ) STRICT;

  -- 확인함: 사용자가 결정할 일은 모두 여기 모인다. 만료되지 않는다(H-30).
  CREATE TABLE inbox (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
    project_id TEXT,
    account_id TEXT,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    options TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'pending',
    dedupe_key TEXT,
    resolution TEXT,
    resolved_note TEXT,
    resolved_by TEXT,
    created_at INTEGER NOT NULL,
    resolved_at INTEGER
  ) STRICT;
  CREATE UNIQUE INDEX inbox_dedupe ON inbox(dedupe_key) WHERE status = 'pending' AND dedupe_key IS NOT NULL;

  CREATE TABLE lessons (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    profile_id TEXT REFERENCES profiles(id) ON DELETE CASCADE,
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    source TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE schedules (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    profile_id TEXT REFERENCES profiles(id),
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    cron TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    next_run_at INTEGER,
    last_run_at INTEGER,
    created_at INTEGER NOT NULL
  ) STRICT;

  -- 이벤트: 모든 상태 변경의 누가·무엇을·왜. 추가만 한다(X2).
  CREATE TABLE events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    type TEXT NOT NULL,
    actor TEXT NOT NULL,
    task_id TEXT,
    project_id TEXT,
    message TEXT NOT NULL,
    data TEXT NOT NULL DEFAULT '{}'
  ) STRICT;
  CREATE INDEX events_task ON events(task_id, id);
  `,
  // 2: 하네스 본체 — 프로바이더 계정, 세션·메시지·턴, 도구 승인
  `
  ALTER TABLE accounts ADD COLUMN provider TEXT;
  ALTER TABLE accounts ADD COLUMN base_url TEXT;
  ALTER TABLE accounts ADD COLUMN key_env TEXT;
  ALTER TABLE profiles ADD COLUMN permission_mode TEXT NOT NULL DEFAULT 'ask';
  ALTER TABLE profiles ADD COLUMN max_turns INTEGER NOT NULL DEFAULT 60;
  ALTER TABLE profiles ADD COLUMN context_window INTEGER;
  ALTER TABLE profiles ADD COLUMN effort TEXT;
  ALTER TABLE inbox ADD COLUMN session_id TEXT;
  ALTER TABLE inbox ADD COLUMN payload TEXT;

  -- 세션: 한 에이전트의 대화 하나. 시스템 프롬프트는 만들 때 한 번 고정한다(캐시 안정).
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    kind TEXT NOT NULL,
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    profile_id TEXT NOT NULL REFERENCES profiles(id),
    task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
    parent_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
    cwd TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'idle',
    status_reason TEXT NOT NULL DEFAULT '',
    permission_mode TEXT NOT NULL,
    unattended INTEGER NOT NULL DEFAULT 0,
    model TEXT,
    system TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT '{}',
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX sessions_updated ON sessions(updated_at);

  -- 메시지: 추가만 한다. 압축하면 예전 것은 active=0으로 남고(기록 보존) 모델에는 요약만 간다.
  CREATE TABLE messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'normal',
    active INTEGER NOT NULL DEFAULT 1,
    meta TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX messages_session ON messages(session_id, id);

  -- 턴: 사용자의 한 번의 요청. 대화 창과 무관하게 큐에서 처리된다.
  CREATE TABLE turns (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    input TEXT NOT NULL,
    stop_reason TEXT,
    error TEXT,
    wait_until INTEGER,
    owner TEXT,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    ended_at INTEGER
  ) STRICT;
  CREATE INDEX turns_status ON turns(status, created_at);
  `,
  // 3: 하네스 기능 — 도구 호출 기록(기능 사용 집계), 백그라운드 프로세스, 상호 검토, 대화 중 시스템 검증
  `
  -- 도구 호출 기록: 어떤 기능이 실제로 쓰였는지 센다. 내용은 메시지에 있고, 여기는 집계용이다.
  CREATE TABLE tool_calls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    project_id TEXT,
    profile_id TEXT,
    tool TEXT NOT NULL,
    kind TEXT NOT NULL,
    outcome TEXT NOT NULL,
    duration_ms INTEGER,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX tool_calls_session ON tool_calls(session_id, id);
  CREATE INDEX tool_calls_time ON tool_calls(created_at);

  CREATE TABLE procs (
    id TEXT PRIMARY KEY,
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    command TEXT NOT NULL,
    cwd TEXT NOT NULL,
    pid INTEGER,
    status TEXT NOT NULL,
    exit_code INTEGER,
    log_path TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    ended_at INTEGER
  ) STRICT;

  -- 프로필(역할): 다른 에이전트에게 보이는 한 줄 설명, 상호 검토 상대, 대화에서 자동 검토 여부
  ALTER TABLE profiles ADD COLUMN description TEXT NOT NULL DEFAULT '';
  ALTER TABLE profiles ADD COLUMN reviewer_profile_id TEXT;
  ALTER TABLE profiles ADD COLUMN auto_review INTEGER NOT NULL DEFAULT 0;
  -- 대화에서 파일을 바꾸고 끝낼 때 시스템이 검증 명령을 직접 돌릴지
  ALTER TABLE projects ADD COLUMN chat_verify INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE evidence ADD COLUMN session_id TEXT;
  ALTER TABLE tool_calls ADD COLUMN detail TEXT;

  -- 학습 고도화: 교훈마다 종류·적용 조건(cue)·근거·기대 효과를 두고, 적용 기록과 사후 판정을 쌓는다.
  ALTER TABLE lessons ADD COLUMN kind TEXT NOT NULL DEFAULT 'rule';
  ALTER TABLE lessons ADD COLUMN cue TEXT NOT NULL DEFAULT '';
  ALTER TABLE lessons ADD COLUMN evidence TEXT NOT NULL DEFAULT '';
  ALTER TABLE lessons ADD COLUMN expected TEXT NOT NULL DEFAULT '';
  ALTER TABLE lessons ADD COLUMN origin_session_id TEXT;
  ALTER TABLE lessons ADD COLUMN origin_task_id TEXT;
  ALTER TABLE lessons ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE lessons ADD COLUMN updated_at INTEGER;
  ALTER TABLE lessons ADD COLUMN applied INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE lessons ADD COLUMN helped INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE lessons ADD COLUMN hurt INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE lessons ADD COLUMN no_effect INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE lessons ADD COLUMN confounded INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE lessons ADD COLUMN recurred INTEGER NOT NULL DEFAULT 0;

  -- 어느 실행에 어느 교훈(몇 번째 판)이 적용됐는지, 그리고 끝난 뒤의 판정
  CREATE TABLE lesson_uses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    task_id TEXT,
    verdict TEXT,
    verdict_reason TEXT,
    created_at INTEGER NOT NULL,
    judged_at INTEGER
  ) STRICT;
  CREATE INDEX lesson_uses_session ON lesson_uses(session_id);
  CREATE INDEX lesson_uses_lesson ON lesson_uses(lesson_id);

  CREATE TABLE lesson_changes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lesson_id TEXT NOT NULL,
    ts INTEGER NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    before TEXT,
    after TEXT,
    reason TEXT NOT NULL
  ) STRICT;

  -- 작업 일지: 끝난 요청·작업의 한 줄 기록. 같은 프로젝트의 다음 세션이 읽는다.
  CREATE TABLE journal (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT,
    session_id TEXT,
    task_id TEXT,
    profile_id TEXT,
    title TEXT NOT NULL,
    outcome TEXT NOT NULL,
    summary TEXT NOT NULL,
    files TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX journal_project ON journal(project_id, id);

  -- 메신저: 받은 글(중복 방지), 채널별 현재 세션, 보낸 글(확인 요청·답)의 위치
  CREATE TABLE inbound (
    platform TEXT NOT NULL,
    message_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    outcome TEXT NOT NULL,
    session_id TEXT,
    turn_id TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (platform, message_id)
  ) STRICT;
  CREATE TABLE channel_sessions (
    platform TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (platform, channel_id)
  ) STRICT;
  CREATE TABLE deliveries (
    platform TEXT NOT NULL,
    kind TEXT NOT NULL,
    ref TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    message_id TEXT,
    status TEXT NOT NULL,
    error TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (platform, kind, ref)
  ) STRICT;
  `,
  // 4: 사용량 미터 — 모델 호출 기록(계정·용도별 토큰), 계정별 단가와 하루 예산, 공급자가 알려 준 한도
  `
  CREATE TABLE model_calls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT,
    profile_id TEXT,
    session_id TEXT,
    task_id TEXT,
    project_id TEXT,
    model TEXT NOT NULL,
    purpose TEXT NOT NULL,
    input INTEGER NOT NULL DEFAULT 0,
    output INTEGER NOT NULL DEFAULT 0,
    cache_read INTEGER NOT NULL DEFAULT 0,
    cache_write INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER,
    ok INTEGER NOT NULL,
    error_class TEXT,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX model_calls_account ON model_calls(account_id, created_at);

  -- 단가는 100만 토큰당 달러. 비워 두면 비용을 추정하지 않는다(로컬 모델 등).
  ALTER TABLE accounts ADD COLUMN price_in REAL;
  ALTER TABLE accounts ADD COLUMN price_out REAL;
  -- 하루 예산. 넘으면 이 계정은 다음 날 0시까지 "한도 대기"가 된다(프로필의 대체 계정이 있으면 그쪽으로 옮긴다).
  ALTER TABLE accounts ADD COLUMN daily_budget_usd REAL;
  ALTER TABLE accounts ADD COLUMN daily_tokens INTEGER;

  -- 공급자가 응답에 실어 준 한도 정보(남은 요청·토큰, 리셋 시각). 마지막으로 본 값만 둔다.
  CREATE TABLE account_limits (
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    model TEXT NOT NULL,
    data TEXT NOT NULL,
    measured_at INTEGER NOT NULL,
    PRIMARY KEY (account_id, model)
  ) STRICT;
  `,
  // 5: 외부 도구 서버(MCP), 요청에 붙은 이미지
  `
  -- 사용자가 직접 추가한 MCP 서버. 비밀 값은 두지 않는다: env는 넘겨줄 환경 변수의 "이름" 목록, auth_env는 토큰이 든 환경 변수의 이름.
  CREATE TABLE mcp_servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    transport TEXT NOT NULL,
    command TEXT,
    args TEXT NOT NULL DEFAULT '[]',
    env TEXT NOT NULL DEFAULT '[]',
    url TEXT,
    auth_env TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;

  -- 요청에 붙인 이미지(파일은 데이터 홈의 uploads/<세션>/ 아래에 있고, 여기는 그 위치 목록).
  ALTER TABLE turns ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]';
  `,
  // 6: 대화끼리 일 넘기기, 우편함(AI 비서와 주고받는 깃 편지)
  `
  -- 이 턴이 사용자가 아닌 곳에서 왔으면 그 출처(JSON). 비어 있으면 사용자가 직접 넣은 요청이다.
  -- {"kind":"handoff","handoff_id":…,"from_session":…} | {"kind":"handoff_report","handoff_id":…} | {"kind":"mail","file":…}
  ALTER TABLE turns ADD COLUMN origin TEXT;

  -- 넘긴 일 한 건: 보낸 대화 → 받는 대화로 한 번, 보고는 하나.
  CREATE TABLE handoffs (
    id TEXT PRIMARY KEY,
    from_session TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    to_session TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    task TEXT NOT NULL,
    status TEXT NOT NULL,
    turn_id TEXT,
    report TEXT,
    report_turn_id TEXT,
    created_at INTEGER NOT NULL,
    ended_at INTEGER
  ) STRICT;
  CREATE INDEX handoffs_from ON handoffs(from_session, created_at);
  CREATE INDEX handoffs_to ON handoffs(to_session, created_at);

  -- 우편함에서 받은 편지를 어떻게 처리했는지(파일 이름이 열쇠). 편지 자체는 깃 저장소에 있다.
  CREATE TABLE mail_letters (
    file TEXT PRIMARY KEY,
    subject TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    to_session TEXT,
    turn_id TEXT,
    manual INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    reply TEXT,
    seen_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;

  -- 우편함으로 보낼 편지. pending: 사용자 승인 대기 | approved: 보낼 것 | sent | failed | rejected
  CREATE TABLE mail_outbox (
    id TEXT PRIMARY KEY,
    from_session TEXT,
    from_name TEXT NOT NULL,
    subject TEXT NOT NULL,
    body TEXT NOT NULL,
    reply_to TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    file TEXT,
    error TEXT,
    tries INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    sent_at INTEGER
  ) STRICT;
  CREATE INDEX mail_outbox_status ON mail_outbox(status, created_at);
  `,
  // 7: Claude Code 대화에도 요청당 호출 상한(--max-turns)을 넘긴다. 한 번도 고르지 않은 기본값(60)은 CLI 대화에는 짧아 200으로 올린다.
  `
  UPDATE profiles SET max_turns = 200 WHERE runner = 'claude' AND max_turns = 60;
  `,
  // 8: 큐 실행이 지금 무엇을 하는지(보여 주기용). 실행 중에 한 줄 요약 · 마지막 활동 시각 · 도구 호출 수를 남긴다.
  `
  ALTER TABLE runs ADD COLUMN activity TEXT;
  ALTER TABLE runs ADD COLUMN activity_at INTEGER;
  ALTER TABLE runs ADD COLUMN steps INTEGER NOT NULL DEFAULT 0;
  `,
  // 9: 프로젝트별 숨길 경로. 있으면 큐 작업의 작업자·리뷰어 CLI를 샌드박스 안에서 돌려 그 경로를 읽지 못하게 한다.
  `
  ALTER TABLE projects ADD COLUMN hide_paths TEXT NOT NULL DEFAULT '[]';
  `,
  // 10: 사용자의 할 일. 적어 두기만 하는 목록이다(실행되는 작업 큐 tasks와 다르다). 지우지 않고 "버림"으로 둔다.
  `
  CREATE TABLE todos (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    -- 기한: 사용자의 지역 시간대 기준 벽시계 값. 날짜만(due_time NULL)과 날짜+시각을 구별한다.
    due_date TEXT,
    due_time TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    -- 누가 적었는지: user | agent. actor는 호출 경로(user:cli · user:web · agent:<프로필>).
    created_by TEXT NOT NULL,
    actor TEXT NOT NULL,
    -- 에이전트가 적었으면 어느 대화에서, 왜.
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    reason TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    done_at INTEGER
  ) STRICT;
  CREATE INDEX todos_status_due ON todos(status, due_date, due_time);
  `,
  // 11: 연결 계정(캘린더 · 메일 서버에 붙을 계정, 여러 개). 비밀값(앱 비밀번호 · 토큰)은 여기에 두지 않는다 — 열도 없다.
  // 비밀값은 키체인(서비스 iris.connect, 계정 = 이 표의 id)에만 있다(src/connect/secrets.ts).
  `
  CREATE TABLE connections (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    -- naver | gmail | custom. 서버 주소를 미리 채운 출처일 뿐, 채운 뒤에는 계정마다 따로 고칠 수 있다.
    preset TEXT NOT NULL,
    mail INTEGER NOT NULL DEFAULT 1,
    calendar INTEGER NOT NULL DEFAULT 1,
    -- 보안 방식: tls(처음부터 암호화) | starttls | none(이 컴퓨터 안의 서버만)
    imap_host TEXT, imap_port INTEGER, imap_security TEXT,
    smtp_host TEXT, smtp_port INTEGER, smtp_security TEXT,
    caldav_host TEXT, caldav_port INTEGER, caldav_security TEXT,
    username TEXT,
    -- app_password | oauth
    auth TEXT NOT NULL DEFAULT 'app_password',
    -- 에이전트 쓰기 권한(JSON): 동작 → auto | approve | deny
    permissions TEXT NOT NULL DEFAULT '{}',
    -- ok(정상) | login_required(로그인 필요) | disabled(꺼 둠)
    status TEXT NOT NULL DEFAULT 'login_required',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;
  `,
  // 12: 큐 작업(바깥 CLI 작업자)의 학습. 교훈의 쓰임을 대화 세션 없이도 남기고(어느 작업 · 어느 실행), 교훈이 어느 작업들에서 나왔는지 적고,
  //     리뷰 권고를 처리했음/버림으로 표시한다. lesson_uses는 session_id가 NOT NULL이라 새로 만들어 옮긴다(기존 행은 그대로).
  `
  CREATE TABLE lesson_uses_v11 (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
    task_id TEXT,
    run_id TEXT,
    verdict TEXT,
    verdict_reason TEXT,
    created_at INTEGER NOT NULL,
    judged_at INTEGER
  ) STRICT;
  INSERT INTO lesson_uses_v11 (id, lesson_id, revision, session_id, task_id, run_id, verdict, verdict_reason, created_at, judged_at)
    SELECT id, lesson_id, revision, session_id, task_id, NULL, verdict, verdict_reason, created_at, judged_at FROM lesson_uses;
  DROP TABLE lesson_uses;
  ALTER TABLE lesson_uses_v11 RENAME TO lesson_uses;
  CREATE INDEX lesson_uses_session ON lesson_uses(session_id);
  CREATE INDEX lesson_uses_lesson ON lesson_uses(lesson_id);
  CREATE INDEX lesson_uses_task ON lesson_uses(task_id);

  -- "도움 됐을 수 있음"(약한 신호). helped와 따로 센다.
  ALTER TABLE lessons ADD COLUMN maybe_helped INTEGER NOT NULL DEFAULT 0;

  -- 교훈이 어느 작업의 어느 지적에서 나왔는지(처음 만든 작업 + 되풀이된 작업). 취소된 작업의 교훈을 가릴 때 쓴다.
  CREATE TABLE lesson_origins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
    task_id TEXT NOT NULL,
    finding_id TEXT,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX lesson_origins_lesson ON lesson_origins(lesson_id);
  CREATE INDEX lesson_origins_task ON lesson_origins(task_id);

  -- 리뷰 권고(severity='advisory')의 처리 표시. status: open | done(처리함) | dropped(버림)
  ALTER TABLE findings ADD COLUMN handled_by TEXT;
  ALTER TABLE findings ADD COLUMN handled_note TEXT;
  ALTER TABLE findings ADD COLUMN handled_at INTEGER;
  `,
  // 13: 공통 일정 모델(공급자와 무관한 한 가지 모양)과 계정별 동기화 상태. 비밀값은 여기에도 없다.
  `
  CREATE TABLE calendars (
    id TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    -- 서버 쪽 식별자(주소)
    href TEXT NOT NULL,
    name TEXT NOT NULL,
    color TEXT,
    read_only INTEGER NOT NULL DEFAULT 0,
    -- 화면에 보일지(켜고 끔). 꺼 두면 조회에서 빠지고 동기화도 건너뛴다.
    visible INTEGER NOT NULL DEFAULT 1,
    -- 다음 증분에 넘길 표식(없으면 전체를 받는다)
    sync_token TEXT,
    last_sync_at INTEGER,
    -- ok | 오류 글
    last_sync_result TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (connection_id, href)
  ) STRICT;
  CREATE TABLE calendar_events (
    id TEXT PRIMARY KEY,
    calendar_id TEXT NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
    -- 서버 쪽 식별자: 주소 · UID · 판 표식(etag)
    href TEXT NOT NULL,
    uid TEXT,
    etag TEXT,
    title TEXT NOT NULL DEFAULT '',
    location TEXT,
    description TEXT,
    all_day INTEGER NOT NULL DEFAULT 0,
    -- 시각 일정: UTC ms. 종일 일정: 날짜(YYYY-MM-DD, 끝 날짜는 그날을 포함하지 않는다) — 시간대로 옮기지 않는다.
    start_at INTEGER,
    end_at INTEGER,
    start_date TEXT,
    end_date TEXT,
    -- 시작 시각의 시간대: IANA 이름 | UTC | NULL(떠 있는 시각 · 종일)
    tz TEXT,
    -- 되풀이 규칙 원문(RRULE 값 그대로). 회차는 조회 때 원문(raw)에서 푼다.
    rrule TEXT,
    recurring INTEGER NOT NULL DEFAULT 0,
    -- 되풀이 규칙을 다 풀지 못함(지원하지 않는 규칙 → 첫 회차만 보인다)
    recurrence_incomplete INTEGER NOT NULL DEFAULT 0,
    -- 참석자(JSON): [{name, email, status}]
    attendees TEXT NOT NULL DEFAULT '[]',
    organizer TEXT,
    organizer_is_me INTEGER NOT NULL DEFAULT 1,
    -- confirmed | tentative | cancelled
    status TEXT NOT NULL DEFAULT 'confirmed',
    -- 기간 거르기용(ms). range_end가 NULL이면 끝이 없다(되풀이).
    range_start INTEGER,
    range_end INTEGER,
    -- iCalendar 글 그대로(고쳐 쓸 때 잃는 것이 없게)
    raw TEXT NOT NULL,
    fetched_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (calendar_id, href)
  ) STRICT;
  CREATE INDEX calendar_events_range ON calendar_events(calendar_id, range_start, range_end);
  -- 계정별 동기화 상태: 일시적 오류의 연속 횟수와 다음 시도 때(간격을 늘린다), 마지막 동기화, 로그인 실패를 알렸는지(한 번만 알린다).
  ALTER TABLE connections ADD COLUMN sync_failures INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE connections ADD COLUMN sync_next_at INTEGER;
  ALTER TABLE connections ADD COLUMN last_sync_at INTEGER;
  ALTER TABLE connections ADD COLUMN last_sync_error TEXT;
  ALTER TABLE connections ADD COLUMN login_notified INTEGER NOT NULL DEFAULT 0;
  `,
  // 캘린더 로그인 실패가 이어지는 중인지. login_notified(이번 실패 묶음에 알렸는지)는 비밀값을 다시 넣으면 0으로 돌아가지만,
  // 이 값은 다음 동기화가 성공할 때까지 남아 "로그인이 다시 됨"을 알릴 수 있게 한다.
  `
  ALTER TABLE connections ADD COLUMN login_failed INTEGER NOT NULL DEFAULT 0;
  `,
  // 15: 에이전트가 한(또는 하려던) 일정 쓰기의 기록과 승인 대기(src/connect/agent-calendar.ts). 누가 · 어느 대화에서 · 무엇을.
  //     status: pending(승인 대기) | approved(승인됨, 실행 전) | running | done | rejected | failed | conflict(그 사이 바뀜) | cancelled | unknown(실행 도중 멈춰 결과를 모름)
  //     plan(JSON)에는 쓸 내용 · 앞뒤 차이 · 알림 받을 사람 · 바탕이 된 판 표식이 있다. 비밀값은 없다.
  `
  CREATE TABLE calendar_agent_writes (
    id TEXT PRIMARY KEY,
    op TEXT NOT NULL,
    status TEXT NOT NULL,
    -- auto(승인 없이) | approve(확인함 승인)
    decision TEXT NOT NULL,
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    tool_use_id TEXT,
    actor TEXT NOT NULL,
    connection_id TEXT,
    calendar_id TEXT,
    event_id TEXT,
    title TEXT,
    plan TEXT NOT NULL,
    result TEXT,
    error TEXT,
    inbox_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    done_at INTEGER
  ) STRICT;
  CREATE UNIQUE INDEX calendar_agent_writes_call ON calendar_agent_writes(session_id, tool_use_id) WHERE tool_use_id IS NOT NULL;
  CREATE INDEX calendar_agent_writes_event ON calendar_agent_writes(event_id);
  CREATE INDEX calendar_agent_writes_status ON calendar_agent_writes(status);
  `,
  // 16: 메일(IMAP)의 사본(src/connect/mail.ts). 공급자와 무관한 한 가지 모양: 메일함 · 대화 묶음 · 메일. 비밀값은 여기에도 없다.
  //     서버의 메일은 바꾸지 않는다(읽기 전용) — 여기 있는 읽음 · 별표는 서버의 표시를 옮겨 적은 것이다.
  `
  CREATE TABLE mail_folders (
    id TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    -- 서버 쪽 경로(INBOX 등)와 보이는 이름, 특수 용도(\\Inbox · \\Sent …)
    path TEXT NOT NULL,
    name TEXT NOT NULL,
    special_use TEXT,
    delimiter TEXT,
    -- 이 메일함을 동기화하는지(기본: 받은편지함만)
    sync INTEGER NOT NULL DEFAULT 0,
    -- 동기화 표식: 판(UIDVALIDITY) · 다음 UID · CONDSTORE 표식 · 사본으로 가진 가장 오래된 UID
    uid_validity TEXT,
    uid_next INTEGER,
    highest_modseq TEXT,
    oldest_uid INTEGER,
    -- 사본보다 오래된 메일이 서버에 더 있는지("더 오래된 메일 가져오기")
    has_older INTEGER NOT NULL DEFAULT 0,
    last_sync_at INTEGER,
    -- ok | 오류 글
    last_sync_result TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (connection_id, path)
  ) STRICT;
  -- 대화 묶음(답장 관계와 제목으로 묶는다). 계정마다 따로.
  CREATE TABLE mail_threads (
    id TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    -- 답장 · 전달 머리를 뗀 제목(소문자)
    subject_key TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX mail_threads_subject ON mail_threads(connection_id, subject_key);
  CREATE TABLE mail_messages (
    id TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    folder_id TEXT NOT NULL REFERENCES mail_folders(id) ON DELETE CASCADE,
    -- 서버 쪽 식별자: 메일함 안의 UID(메일함의 판이 같을 때만 뜻이 있다)
    uid INTEGER NOT NULL,
    thread_id TEXT REFERENCES mail_threads(id) ON DELETE SET NULL,
    -- 머리말: Message-ID · In-Reply-To(꺾쇠 포함), References(JSON 배열)
    message_id TEXT,
    in_reply_to TEXT,
    refs TEXT NOT NULL DEFAULT '[]',
    -- 주소(JSON): [{name, address}]. from_email은 첫 보낸이의 주소(소문자, 거르기용)
    from_addr TEXT NOT NULL DEFAULT '[]',
    from_email TEXT,
    to_addr TEXT NOT NULL DEFAULT '[]',
    cc_addr TEXT NOT NULL DEFAULT '[]',
    reply_to TEXT NOT NULL DEFAULT '[]',
    subject TEXT NOT NULL DEFAULT '',
    -- 보낸 때(Date 머리말, 없으면 서버가 받은 때) · 서버가 받은 때 (UTC ms)
    date INTEGER,
    internal_date INTEGER,
    -- 서버의 표시를 옮겨 적은 것(Iris가 서버에 쓰지 않는다)
    seen INTEGER NOT NULL DEFAULT 0,
    flagged INTEGER NOT NULL DEFAULT 0,
    answered INTEGER NOT NULL DEFAULT 0,
    draft INTEGER NOT NULL DEFAULT 0,
    flags TEXT NOT NULL DEFAULT '[]',
    preview TEXT NOT NULL DEFAULT '',
    -- 본문: 글과 HTML은 따로. body_state: none(아직 안 가져옴) | full | truncated(한도에서 잘림)
    body_text TEXT,
    body_html TEXT,
    body_state TEXT NOT NULL DEFAULT 'none',
    -- 첨부 목록(JSON): [{part, name, type, size, inline, content_id}] — 내용은 요청할 때만 서버에서 받는다
    attachments TEXT NOT NULL DEFAULT '[]',
    -- 구조(JSON, MimeNode): 본문을 나중에 받을 때 쓴다
    structure TEXT,
    size INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (folder_id, uid)
  ) STRICT;
  CREATE INDEX mail_messages_date ON mail_messages(date DESC);
  CREATE INDEX mail_messages_thread ON mail_messages(thread_id);
  CREATE INDEX mail_messages_msgid ON mail_messages(connection_id, message_id);
  -- 계정별 메일 동기화 상태(캘린더의 것과 따로): 일시적 오류의 연속 횟수와 다음 시도 때, 마지막 동기화, 로그인 실패를 알렸는지.
  ALTER TABLE connections ADD COLUMN mail_sync_failures INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE connections ADD COLUMN mail_sync_next_at INTEGER;
  ALTER TABLE connections ADD COLUMN mail_last_sync_at INTEGER;
  ALTER TABLE connections ADD COLUMN mail_last_sync_error TEXT;
  ALTER TABLE connections ADD COLUMN mail_login_notified INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE connections ADD COLUMN mail_login_failed INTEGER NOT NULL DEFAULT 0;
  -- 메일에서 만든 할 일: 그 메일과 연결(메일이 사본에서 지워지면 연결만 끊긴다).
  ALTER TABLE todos ADD COLUMN mail_message_id TEXT REFERENCES mail_messages(id) ON DELETE SET NULL;
  `,
  // 17: 메일 초안과 보내기(src/connect/mail-drafts.ts). 서버의 임시보관함에는 올리지 않는다 — 초안은 여기에만 있다. 비밀값은 여기에도 없다.
  //     status: draft(초안) | pending(승인 대기) | approved(승인됨, 보내기 전) | sending(보내는 중) | sent(보냄) | failed(실패 — 나가지 않음)
  //             | unknown(보냈는지 모름 — 다시 보내지 않는다) | discarded(버림)
  //     revision은 고칠 때마다 1씩 는다. 승인은 그 판(revision)과 내용 지문(content_hash)에 대한 것이라 바뀌면 무효다.
  `
  CREATE TABLE mail_drafts (
    id TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    -- 보내는 주소(JSON {name, address}) · 받는이 · 참조 · 숨은 참조(JSON [{name, address}])
    from_addr TEXT NOT NULL,
    to_addr TEXT NOT NULL DEFAULT '[]',
    cc_addr TEXT NOT NULL DEFAULT '[]',
    bcc_addr TEXT NOT NULL DEFAULT '[]',
    subject TEXT NOT NULL DEFAULT '',
    -- 본문(글)
    body TEXT NOT NULL DEFAULT '',
    -- 답장이면: 원래 메일(사본의 ID — 사본에서 지워지면 연결만 끊긴다), 답장 머리말(In-Reply-To · References), 보여 줄 요약(JSON {subject, from, date})
    reply_to_mail_id TEXT REFERENCES mail_messages(id) ON DELETE SET NULL,
    in_reply_to TEXT,
    refs TEXT NOT NULL DEFAULT '[]',
    reply_info TEXT,
    -- 누가 썼는지: user | agent, 그리고 누구(actor) · 어느 대화에서
    author TEXT NOT NULL,
    actor TEXT NOT NULL,
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    revision INTEGER NOT NULL DEFAULT 1,
    -- 보낼 때 정한 Message-ID(보내기 전에 적는다 — 보냈는지 모를 때 보낸편지함에서 찾을 수 있게)
    message_id TEXT,
    send_started_at INTEGER,
    sent_at INTEGER,
    -- 결과(JSON {accepted, rejected: [{address, response}], response})와 실패(종류: auth | rejected | transient | other)
    result TEXT,
    error_kind TEXT,
    error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX mail_drafts_status ON mail_drafts(status, updated_at);
  -- 에이전트의 보내기 요청(확인함 승인). status: pending | approved | rejected | stale(그 뒤 초안이 바뀜) | cancelled | superseded(사람이 직접 보냄)
  CREATE TABLE mail_send_requests (
    id TEXT PRIMARY KEY,
    draft_id TEXT NOT NULL REFERENCES mail_drafts(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    content_hash TEXT NOT NULL,
    status TEXT NOT NULL,
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    tool_use_id TEXT,
    actor TEXT NOT NULL,
    inbox_id TEXT,
    -- 승인 요청 때 "처음 보는 받는이"로 표시한 주소(JSON)
    unknown_recipients TEXT NOT NULL DEFAULT '[]',
    note TEXT,
    created_at INTEGER NOT NULL,
    decided_at INTEGER
  ) STRICT;
  CREATE UNIQUE INDEX mail_send_requests_call ON mail_send_requests(session_id, tool_use_id) WHERE tool_use_id IS NOT NULL;
  CREATE INDEX mail_send_requests_draft ON mail_send_requests(draft_id, status);
  `,
  // 18: 확인함 — 고른 뒤 실제로 일어난 일(한두 줄)과 관련된 것(JSON {task_id, project_id, lesson_id}). 예전에 처리된 요청은 둘 다 NULL이다.
  `
  ALTER TABLE inbox ADD COLUMN outcome TEXT;
  ALTER TABLE inbox ADD COLUMN outcome_refs TEXT;
  `,
  // 19: 확인함 — "방금 처리한 것"에서 치운 시각. NULL이면 아직 치우지 않음(처리한 지 24시간이 지나면 저절로 빠진다).
  `
  ALTER TABLE inbox ADD COLUMN dismissed_at INTEGER;
  `,
  // 20: 프로젝트의 작업 기준 문서(저장소 뿌리 기준 상대 경로). 작업 · 검토 지시문에 기준 브랜치의 글을 싣는다. NULL이면 싣지 않는다.
  `
  ALTER TABLE projects ADD COLUMN rules_file TEXT;
  `,
  // 21: 작업 순서와 묶음.
  //  task_deps: 작업(task_id)은 앞 작업(after_id)이 반영(done)될 때까지 잡히지 않는다. chain=1이면 "앞 작업과 그것이 이어 올린 작업 전부".
  //    waived_at: 앞 작업이 취소돼 사용자가 "그래도 시작"을 고른 것(그 뒤로 이 줄은 기다리지 않는다).
  //  tasks.brief_path · brief_project_id: 본문을 시작할 때 그 프로젝트 기준 브랜치의 이 파일에서 읽는다.
  //  tasks.then_briefs(JSON {glob, project_id, model, max}) · chain_state(pending | spawned | empty | skipped): 반영되면 지시문 파일들을 작업으로 이어 올린다.
  //  tasks.chain_parent · chain_seq: 이어 올려진 작업이면 원래 작업과 그 안의 차례(1부터).
  //  projects.common_brief: 작업자 지시문 본문 뒤에 붙일 공통 지시문(저장소 뿌리 기준 상대 경로, 기준 브랜치의 글).
  `
  CREATE TABLE task_deps (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    after_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    chain INTEGER NOT NULL DEFAULT 0,
    waived_at INTEGER,
    waived_by TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (task_id, after_id)
  ) STRICT;
  CREATE INDEX task_deps_after ON task_deps(after_id);
  ALTER TABLE tasks ADD COLUMN brief_path TEXT;
  ALTER TABLE tasks ADD COLUMN brief_project_id TEXT;
  ALTER TABLE tasks ADD COLUMN then_briefs TEXT;
  ALTER TABLE tasks ADD COLUMN chain_state TEXT;
  ALTER TABLE tasks ADD COLUMN chain_parent TEXT;
  ALTER TABLE tasks ADD COLUMN chain_seq INTEGER;
  CREATE INDEX tasks_chain_parent ON tasks(chain_parent, chain_seq);
  ALTER TABLE projects ADD COLUMN common_brief TEXT;
  `,
  // 22: 멈춤 감독.
  //  projects.supervisor_profile_id: 작업에 묶인 확인 요청에 의견을 붙일 프로필(NULL이면 감독하지 않음 — 지금과 같다).
  //  projects.supervisor_auto: off(의견만) | fix(가름이 "고칠 일"이고 다시 돌리는 선택지를 권하면 스스로 적용).
  //  projects.supervisor_max: 작업 하나에 감독이 스스로 돌려보내는 횟수 상한.
  //  inbox.advice: 감독 의견(JSON). NULL이면 아직 보지 않음(또는 감독하지 않는 요청).
  //  inbox.stale_notified_at: "오래 선 결정"을 마지막으로 알린 시각.
  `
  ALTER TABLE projects ADD COLUMN supervisor_profile_id TEXT;
  ALTER TABLE projects ADD COLUMN supervisor_auto TEXT NOT NULL DEFAULT 'off';
  ALTER TABLE projects ADD COLUMN supervisor_max INTEGER NOT NULL DEFAULT 2;
  ALTER TABLE inbox ADD COLUMN advice TEXT;
  ALTER TABLE inbox ADD COLUMN stale_notified_at INTEGER;
  `,
  // 23: 검증 차례. tasks.verify_since: 검증 단계에 새로 들어온 시각(같은 저장소의 검증은 이 순서로 하나씩 돈다).
  `
  ALTER TABLE tasks ADD COLUMN verify_since INTEGER;
  `,
  // 24: 11단계 활용 — 아침 요약 · 일정 충돌 · 메일에서 할 일 제안(src/connect/brief.ts · conflicts.ts · todo-suggest.ts).
  //  briefs: 날마다 한 줄(지역 날짜). status: sending(보내는 중 — 같은 날 두 번 가지 않게 먼저 잡는다) | sent | skipped(너무 늦음).
  //  calendar_conflicts: 알린 충돌(두 회차의 짝). 풀리면 resolved_at. 같은 짝은 다시 알리지 않는다(풀렸다가 다시 생기면 새로 알린다).
  //  mail_todo_suggestions: 메일에서 할 일 제안. mail_key(계정 + Message-ID)로 하나 — 닫은(dismissed) 제안은 같은 메일을 다시 받아도 다시 뜨지 않는다.
  //  mail_messages.bulk: 소식지 · 광고 머리말(List-Unsubscribe · List-Id · Precedence bulk …)이 있는 메일.
  //  mail_messages.todo_check: NULL(보지 않음 — 이 기능 전의 메일 · 새 메일이 아님) | pending(에이전트 판단 대기) | done.
  `
  CREATE TABLE briefs (
    date TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    since INTEGER,
    created_at INTEGER NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    polished TEXT,
    source TEXT NOT NULL DEFAULT 'rules',
    polish_error TEXT,
    data TEXT NOT NULL DEFAULT '{}',
    inbox_id TEXT
  ) STRICT;
  CREATE TABLE calendar_conflicts (
    key TEXT PRIMARY KEY,
    a_occurrence TEXT NOT NULL,
    b_occurrence TEXT NOT NULL,
    a_title TEXT NOT NULL DEFAULT '',
    b_title TEXT NOT NULL DEFAULT '',
    start_at INTEGER NOT NULL,
    end_at INTEGER NOT NULL,
    first_seen_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    notified_at INTEGER,
    resolved_at INTEGER,
    inbox_id TEXT
  ) STRICT;
  CREATE INDEX calendar_conflicts_open ON calendar_conflicts(resolved_at, start_at);
  CREATE TABLE mail_todo_suggestions (
    id TEXT PRIMARY KEY,
    mail_key TEXT NOT NULL UNIQUE,
    mail_message_id TEXT REFERENCES mail_messages(id) ON DELETE SET NULL,
    connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    due_date TEXT,
    due_time TEXT,
    reasons TEXT NOT NULL DEFAULT '[]',
    -- rules | agent
    source TEXT NOT NULL,
    -- open | accepted | dismissed
    status TEXT NOT NULL DEFAULT 'open',
    todo_id TEXT REFERENCES todos(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    decided_at INTEGER,
    decided_by TEXT
  ) STRICT;
  CREATE INDEX mail_todo_suggestions_mail ON mail_todo_suggestions(mail_message_id);
  ALTER TABLE mail_messages ADD COLUMN bulk INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE mail_messages ADD COLUMN todo_check TEXT;
  CREATE INDEX mail_messages_todo_check ON mail_messages(todo_check);
  `,
  // 실행마다 토큰 사용량(실행기가 알려 줄 때만 — 모르면 NULL): 새 입력 · 캐시 쓰기 · 캐시 읽기 · 출력. 걸음 수는 runs.steps(도구 호출 수)를 그대로 쓴다.
  // accounts.usage_window_usd: 그 계정의 5시간 창을 환산 비용으로 얼마로 볼지(사용자가 정함). 있으면 계정별 요약에 "창의 약 N%"를 보인다.
  `
  ALTER TABLE runs ADD COLUMN tokens_in INTEGER;
  ALTER TABLE runs ADD COLUMN tokens_cache_write INTEGER;
  ALTER TABLE runs ADD COLUMN tokens_cache_read INTEGER;
  ALTER TABLE runs ADD COLUMN tokens_out INTEGER;
  ALTER TABLE accounts ADD COLUMN usage_window_usd REAL;
  CREATE INDEX runs_account_started ON runs(account_used, started_at);
  `,
  // projects.split: off(기본) | auto. auto면 새 change 작업에 then_briefs(docs/tasks/split/<작업 id>-*.md, auto 표시)를 자동으로 건다 —
  //  작업자가 첫 실행에서 크기를 가늠해 크면 지시서만 쓰고, 반영 뒤 그 지시서들이 차례로 이어 올려진다. git 프로젝트만.
  `
  ALTER TABLE projects ADD COLUMN split TEXT NOT NULL DEFAULT 'off';
  `,
  // Claude CLI가 실행 중에 알려 준 계정의 한도 사용률(rate_limit_event). (계정, 창)마다 마지막 관측 하나 — 이력은 남기지 않는다.
  //  window: five_hour | seven_day, utilization: 0~1, resets_at · observed_at: ms. 보여 주기용이며 한도 판단(account_states)에는 쓰지 않는다.
  //  (account_limits는 API 공급자가 알려 준 남은 한도를 모델별로 담는 다른 표다.)
  `
  CREATE TABLE account_cli_limits (
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    window TEXT NOT NULL,
    utilization REAL NOT NULL,
    resets_at INTEGER NOT NULL,
    status TEXT,
    observed_at INTEGER NOT NULL,
    PRIMARY KEY (account_id, window)
  ) STRICT;
  `,
  // 확인 요청을 에이전트(ext-agent:cli)가 사용자 말을 옮겨 처리했을 때 그 원문(CLI --on-behalf). 그 밖에는 NULL.
  //  처리자(사용자 · 에이전트 · 사용자 말 옮김)는 resolved_by와 이 열로 가린다(decisions.ts inboxResolver).
  `
  ALTER TABLE inbox ADD COLUMN relayed_words TEXT;
  `,
  // 확인 요청이 yolo 모드로 풀려서 닫혔는가(src/core/yolo.ts): 사용자 몫인데 사용자 · 사용자 말 옮김이 아닌 처리자가 yolo가 켜진 동안 닫았으면 1. 그 밖은 0.
  `
  ALTER TABLE inbox ADD COLUMN resolved_yolo INTEGER NOT NULL DEFAULT 0;
  `,
  // 대화의 yolo(대화 yolo 1/4): 사용자가 켠 대화 세션에서는 도구 승인 물음을 건너뛴다(src/agent/permissions.ts decide). 1이면 켜짐, 기본 0.
  //  승인 방식(permission_mode)과 따로 둔다 — 끄면 켜기 전의 승인 방식 그대로다. 큐의 yolo(설정 yolo)와는 따로 켠다.
  `
  ALTER TABLE sessions ADD COLUMN yolo INTEGER NOT NULL DEFAULT 0;
  `,
  // projects.max_steps: 작업 단계(work) 실행 한 번의 걸음(도구 호출 수) 상한. 넘으면 엔진이 실행을 끊고 시도 하나를 쓴 실패로 다룬다.
  //  0 = 상한 없음. 리뷰 · 감독 · 대화 실행에는 걸지 않는다. 이미 있는 프로젝트도 기본값을 받는다(값은 DEFAULT_MAX_STEPS).
  `
  ALTER TABLE projects ADD COLUMN max_steps INTEGER NOT NULL DEFAULT ${DEFAULT_MAX_STEPS};
  `,
  // projects.parallel: 이 프로젝트의 작업이 동시에 차지할 수 있는 단계 수(src/core/parallel-limit.ts). 0 = 프로젝트 상한 없음(기본 — 전역 max_parallel만 건다).
  //  이미 있는 프로젝트도 0을 받는다(지금과 같은 동작).
  `
  ALTER TABLE projects ADD COLUMN parallel INTEGER NOT NULL DEFAULT 0;
  `,
  // 대화의 지속 목표(src/core/goal.ts): 대화마다 하나. 답이 끝날 때마다 판정하고, 안 끝났으면 남은 일을 붙여 스스로 다음 요청을 넣는다.
  //  status: on | paused | off. stop_code: done | ask | limit | stuck | unreadable | cancelled | failed | stopped | judge_failed(멈춘 까닭, 켜짐이면 NULL).
  //  used: 판정 뒤 스스로 넣은 요청 수(시작 턴은 세지 않는다). same_count: 같은 "남은 일"이 내리 나온 수.
  //  judge_owner: 이 대화의 판정 대기(turns.goal_pending)를 집은 실행기(한 턴에 판정 하나).
  //  judge_wait_reason · judge_wait_until: 판정 호출이 계정 한도 등으로 기다리는 중(턴의 계정 대기와 같다 — 계정이 풀리면 실행기가 다시 집는다).
  //  started_at: 목표를 세운(다시 시작한) 때 — 쓴 토큰은 이 뒤의 이 대화 호출 기록(model_calls)으로 센다.
  //  turns.goal_pending: 끝났는데 아직 판정 전인 턴이면 1 — 끝난 턴마다 남아 끝난 차례로 판정하고, 재시작 뒤에도 이어서 판정한다.
  //  turns.goal: 목표가 넣은 요청이면 1. 출처(origin)와 따로 둔다 — 사용자 요청과 같은 승인 방식 · yolo로 돈다(core/handoff.ts의 낮추기에 걸리지 않는다).
  `
  CREATE TABLE session_goals (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'on',
    max_turns INTEGER NOT NULL DEFAULT 20,
    used INTEGER NOT NULL DEFAULT 0,
    last_verdict TEXT,
    last_reason TEXT,
    last_remaining TEXT,
    same_count INTEGER NOT NULL DEFAULT 0,
    stop_code TEXT,
    stop_reason TEXT,
    judge_owner TEXT,
    judge_wait_until INTEGER,
    judge_wait_reason TEXT,
    set_by TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;
  ALTER TABLE turns ADD COLUMN goal INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE turns ADD COLUMN goal_pending INTEGER NOT NULL DEFAULT 0;
  `,
  // 스킬의 출처 · 쓰임 기록(스킬 자동 정리, src/core/skill-records.ts). 전역 스킬 이름마다 한 줄.
  //  origin: agent(승인한 에이전트 스킬 — content_hash가 그때 옮겨 놓은 SKILL.md의 sha256) | market | unknown(그 밖 · 이 기능 전의 것).
  //  last_used_at · use_count: Iris가 확인한 쓰임. skill_use_scopes: 이미 센 (스킬, 범위) — 한 대화 턴 · 한 큐 실행 안의 되풀이는 범위마다 한 번만 센다.
  //  pinned · stage(active | stale | archived) · stage_at · archived_dir: 정리 판정이 쓴다.
  //  옛 데이터: 성공한 load_skill 호출 기록으로 쓰임을 채운다(출처는 모두 unknown — 마켓 증거는 처음 읽을 때 폴더를 보고 채운다).
  //   전역 쓰임으로 확인되는 것만: 프로젝트가 없는 대화의 기록. 프로젝트 대화의 기록은 그때 같은 이름의 프로젝트 스킬을 읽었을 수 있어 뺀다.
  `
  CREATE TABLE skill_records (
    name TEXT PRIMARY KEY,
    origin TEXT NOT NULL DEFAULT 'unknown',
    created_at INTEGER NOT NULL,
    content_hash TEXT,
    last_used_at INTEGER,
    use_count INTEGER NOT NULL DEFAULT 0,
    pinned INTEGER NOT NULL DEFAULT 0,
    stage TEXT NOT NULL DEFAULT 'active',
    stage_at INTEGER,
    archived_dir TEXT,
    updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE skill_use_scopes (
    name TEXT NOT NULL,
    scope TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (name, scope)
  ) STRICT;
  INSERT INTO skill_records (name, origin, created_at, last_used_at, use_count, updated_at)
    SELECT detail, 'unknown', min(created_at), max(created_at), count(*), max(created_at)
    FROM tool_calls c WHERE tool = 'load_skill' AND outcome = 'ok' AND detail IS NOT NULL AND detail <> ''
      AND project_id IS NULL AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id = c.session_id AND s.project_id IS NOT NULL)
    GROUP BY detail;
  `,
  // 들어오는 웹훅(src/core/inbound-webhooks.ts): 밖에서 온 서명된 POST로 큐 작업을 만드는 받는 곳. 프로젝트의 webhook_url(밖으로 알리기)과 다르다.
  //  비밀값 칸은 두지 않는다 — 값은 비밀값 보관소(키체인)에만 있다. events: JSON 배열(없으면 모든 이벤트). scheme: generic | github | gitlab.
  //  inbound_webhook_deliveries: 중복 판정의 유일한 기준. 줄마다 새 id(작업 멱등키 webhook:<id>), 기간이 지난 줄은 판정 때 지운다.
  `
  CREATE TABLE inbound_webhooks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title_tpl TEXT NOT NULL,
    body_tpl TEXT NOT NULL DEFAULT '',
    events TEXT,
    scheme TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    last_received_at INTEGER,
    received_count INTEGER NOT NULL DEFAULT 0,
    rejected_count INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE inbound_webhook_deliveries (
    id TEXT PRIMARY KEY,
    webhook_id TEXT NOT NULL REFERENCES inbound_webhooks(id) ON DELETE CASCADE,
    delivery TEXT NOT NULL,
    received_at INTEGER NOT NULL,
    task_id TEXT,
    UNIQUE (webhook_id, delivery)
  ) STRICT;
  `,
  // 들어오는 웹훅 5: 받는 곳을 웹 화면에서도 만들고 바꾼다. 목록에 마지막으로 바꾼 때 · 바꾼 길(web | cli)을 보인다 — 사용자가 만든 적 없는 받는 곳을 알아보게.
  //  이 칸이 생기기 전에 만든 줄은 비워 둔다(바꾼 길을 모른다).
  `
  ALTER TABLE inbound_webhooks ADD COLUMN updated_at INTEGER;
  ALTER TABLE inbound_webhooks ADD COLUMN updated_via TEXT;
  `,
  // 예약 운영(src/core/schedules.ts): once — 한 번 발화하면 저절로 꺼진다(줄은 남는다). run_at — "--at <때>"로 준 한 번의 시각(그때 cron 칸은 빈 글일 수 있다).
  //  fail_streak · auto_stopped_at · last_fail_reason — 연속 실패 수 · 자동으로 멈춘 시각 · 마지막 실패 까닭(세고 멈추는 쪽은 예약 운영 2단계가 쓴다).
  `
  ALTER TABLE schedules ADD COLUMN once INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE schedules ADD COLUMN run_at INTEGER;
  ALTER TABLE schedules ADD COLUMN fail_streak INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE schedules ADD COLUMN auto_stopped_at INTEGER;
  ALTER TABLE schedules ADD COLUMN last_fail_reason TEXT;
  `,
  // 대화 목록 상태(src/core/session-activity.ts): 마지막으로 본 때. 이 뒤에 온 답이 있으면 "새 답". 웹에서 대화를 열면 바꾼다(updated_at은 그대로).
  //  기존 대화는 마지막으로 바뀐 때로 채운다 — 올린 뒤 모든 대화가 새 답으로 한꺼번에 뜨지 않게. 새 대화는 비워 둔다(연 적 없음 — 온 답은 모두 새 답).
  `
  ALTER TABLE sessions ADD COLUMN seen_at INTEGER;
  UPDATE sessions SET seen_at = updated_at;
  `,
  // 작업 하나 세우기 · 이어 가기(src/core/task-pause.ts). 상태 값은 새로 만들지 않는다(큐 멈춤과 같은 방식).
  //  pause — 세워 둔 동안만 채운다: JSON { since, actor, reason, status, stage }(세운 때 · 처리자 · 까닭 · 세울 때의 상태와 단계). 이어 가면 · 끝나면 비운다.
  //  pause_seq — 세움 횟수. 세울 때 · 작업자를 바꿀 때 1 늘고 줄거나 지워지지 않는다. 엔진이 실행을 시작할 때 적어 두고, 값이 바뀌면 그 실행을 끊는다.
  `
  ALTER TABLE tasks ADD COLUMN pause TEXT;
  ALTER TABLE tasks ADD COLUMN pause_seq INTEGER NOT NULL DEFAULT 0;
  `,
  // 공용 파일(src/core/overlap.ts): 고칠 영역이 이 글롭들 안에서만 겹치면 줄 세우지 않는다. JSON 문자열 목록, 기본 빈 목록.
  `
  ALTER TABLE projects ADD COLUMN shared_files TEXT NOT NULL DEFAULT '[]';
  `,
];

function migrate(db: Db): void {
  db.raw.exec('CREATE TABLE IF NOT EXISTS schema_version (v INTEGER NOT NULL) STRICT');
  const cur = db.get<{ v: number }>('SELECT max(v) AS v FROM schema_version')?.v ?? 0;
  for (let i = cur; i < MIGRATIONS.length; i++) {
    db.tx(() => {
      db.raw.exec(MIGRATIONS[i]!);
      db.run('INSERT INTO schema_version (v) VALUES (?)', i + 1);
    });
  }
}
