// 확인함 요청을 보여 줄 때 붙이는 값: "어디서 온 것인가"(머리)와, 선택지마다 "고르면 누가 이어서 하나".
// 저장해 둔 글이 아니라 읽을 때의 작업 · 교훈 · 대화 · 프로필에서 만든다(그래서 지워졌거나 바뀌었으면 그대로 드러난다).
// 이어서 일할 프로필 · 모델 · 계정은 엔진과 같은 곳에서 읽는다: 작업자 = 작업의 프로필 + (작업에 지정된 모델 ?? 프로필 모델),
// 검토자 = 프로젝트의 리뷰어 프로필 + 그 프로필의 모델(engine.ts runAgent), 계정 = pickAccount(routing.ts).
// 머리에는 비밀값 · 메일 본문을 넣지 않는다. 작업 요약은 사용자가 쓴 작업 본문(지시문)에서만 뽑는다.
import type { Db, Row } from './db.ts';
import { parseJson } from './util.ts';
import { inflateProfile } from './config.ts';
import { pickAccount } from './routing.ts';
import type { InboxOption } from './tasks.ts';
import { planDecisionView, recommendAuthor } from './tasks.ts';

export const RUNNER_LABEL: Record<string, string> = { native: 'native', claude: 'Claude Code', codex: 'Codex', agy: 'agy', shell: 'shell', fake: 'fake' };
const STAGE_KO: Record<string, string> = { work: '작업', verify: '검증', review: '리뷰', merge: '반영' };

/** 이어서 일할 쪽 하나(프로필 · 실행기 · 모델 · 계정). */
export interface Actor {
  profile_id: string;
  profile: string;
  runner: string;
  runner_label: string;
  model: string | null;
  /** task: 작업에 지정된 모델, profile: 프로필의 모델, default: 실행기 기본 모델(따로 정하지 않음). */
  model_source: 'task' | 'profile' | 'default';
  account: string | null;
  fallbacks: string[];
  /** 지금 고르면 계정이 어떻게 되는지(막혀서 대체 계정으로 가거나 기다림). 평소면 null. */
  route_note: string | null;
}

/** 엔진이 그 프로필로 돌 때 쓰는 값. taskModel은 작업 단계에서만 쓴다(리뷰는 리뷰어 프로필의 모델). */
export function actorOf(db: Db, profileId: string | null | undefined, taskModel: string | null = null): Actor | null {
  if (!profileId) return null;
  const raw = db.get('SELECT * FROM profiles WHERE id = ?', profileId);
  if (!raw) return null;
  const p = inflateProfile(raw);
  const model = taskModel ?? p.model ?? null;
  const name = (id: string) => db.get('SELECT name FROM accounts WHERE id = ?', id)?.name ?? null;
  let route_note: string | null = null;
  if (p.account_id) {
    const r = pickAccount(db, p, model);
    if ('wait' in r) route_note = `지금은 쓸 수 있는 계정이 없어 풀릴 때까지 기다림 — ${r.wait.reason.slice(0, 160)}`;
    else if (r.account && r.account.id !== p.account_id) route_note = `지금은 ${name(p.account_id) ?? '기본 계정'}이(가) 막혀 대체 계정 ${r.account.name}(으)로 감`;
  }
  return {
    profile_id: p.id, profile: p.name, runner: p.runner, runner_label: RUNNER_LABEL[p.runner] ?? p.runner, model,
    model_source: taskModel ? 'task' : p.model ? 'profile' : 'default',
    account: p.account_id ? name(p.account_id) : null,
    fallbacks: (p.fallback_account_ids as string[]).map(name).filter((n): n is string => Boolean(n)),
    route_note,
  };
}

/** "fixer · Claude Code · claude-opus-5-5"(모델을 정하지 않았으면 "실행기 기본 모델"). */
export function actorLine(a: Actor, withAccount = false): string {
  const model = a.model ? `${a.model}${a.model_source === 'task' ? '(작업에 지정)' : ''}` : '실행기 기본 모델';
  let s = `${a.profile} · ${a.runner_label} · ${model}`;
  if (withAccount) {
    if (a.account) s += ` · 계정 ${a.account}`;
    if (a.fallbacks.length) s += `(막혀 있으면 대체 계정 ${a.fallbacks.join(', ')})`;
    if (a.route_note) s += ` — ${a.route_note}`;
  }
  return s;
}

const stripFake = (s: string) => String(s ?? '').replace(/<fake>[\s\S]*?<\/fake>/g, '').trim();

/** 작업 본문(사용자가 쓴 지시문)에서 "이 작업이 만드는 것"을 두세 줄로: 제목 줄과 첫 문단. */
export function taskSummary(body: string, title = ''): { summary: string; more: boolean; body: string } {
  const text = stripFake(body);
  const paras = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const picked: string[] = [];
  for (const p of paras) {
    const lines = p.split('\n').map((l) => l.trim()).filter(Boolean);
    const heading = lines.length === 1 && /^#{1,6}\s/.test(lines[0]!);
    picked.push(lines.map((l) => l.replace(/^#{1,6}\s+/, '')).join(' '));
    // 제목 줄만 있는 문단이면 다음 문단까지 붙인다(제목이 작업 제목과 같으면 그 문단은 빼고 다음 것을 본다).
    if (!heading) break;
    if (picked.length >= 2) break;
  }
  if (picked.length > 1 && picked[0] === title.trim()) picked.shift();
  let summary = picked.join(' — ');
  const clipped = summary.length > 280;
  if (clipped) summary = `${summary.slice(0, 279)}…`;
  const more = clipped || paras.length > picked.length;
  return { summary, more, body: text.length > 6000 ? `${text.slice(0, 6000)}…` : text };
}

// ───────────────────────── 예약 자동 멈춤(schedule_auto_stopped)의 글 · 선택지 ─────────────────────────

/** 예약이 연속 실패로 자동으로 멈췄을 때의 선택지. 처리는 effects.ts, 만들기는 schedules.ts noteScheduleTaskOutcome. */
export const SCHEDULE_AUTO_STOPPED_OPTIONS: InboxOption[] = [
  { id: 'enable', label: '다시 켜기', effect: '예약을 다시 켭니다 — 연속 실패 수를 0부터 세고, 다음 실행 시각을 지금부터 다시 잡습니다.' },
  { id: 'keep_off', label: '꺼 둔 채로 두기', effect: '예약을 꺼 둔 채로 둡니다 — 나중에 iris schedule on 이나 웹에서 켤 수 있습니다.' },
];

/** 확인함 제목: "예약 <이름>이 N번 연속 실패해 멈춤 — 마지막 실패 까닭 <까닭>". */
export function scheduleAutoStoppedTitle(name: string, streak: number, reason: string): string {
  const why = String(reason ?? '').replace(/\s+/g, ' ').trim();
  return `예약 ${name}이 ${streak}번 연속 실패해 멈춤 — 마지막 실패 까닭 ${why.length > 120 ? `${why.slice(0, 119)}…` : why || '(기록 없음)'}`;
}

// ───────────────────────── 머리: 어디서 온 것인가 ─────────────────────────

function taskBlock(db: Db, taskId: string): Row {
  const t = db.get('SELECT * FROM tasks WHERE id = ?', taskId);
  if (!t) return { id: taskId, deleted: true, title: '(지워진 작업)' };
  const project = db.get('SELECT * FROM projects WHERE id = ?', t.project_id);
  const flags = parseJson<Row>(t.flags, {});
  const rounds = db.all(
    "SELECT round, count(*) AS blocking, sum(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open FROM findings WHERE task_id = ? AND severity = 'blocking' GROUP BY round ORDER BY round",
    taskId,
  ).map((r) => ({ round: r.round, blocking: r.blocking, open: r.open ?? 0 }));
  const s = taskSummary(t.body || String(flags.plan_note ?? ''), t.title);
  return {
    id: t.id, deleted: false, title: t.title, status: t.status, stage: t.stage, stage_label: t.status === 'planned' ? '예정' : (STAGE_KO[t.stage] ?? t.stage), status_reason: t.status_reason,
    summary: s.summary, more: s.more, body: s.body,
    attempt: t.attempt, max_attempts: project?.max_attempts ?? null, review_round: t.review_round, max_review_rounds: project?.max_review_rounds ?? null, rounds,
    worker: actorOf(db, t.profile_id, t.model ?? null),
    reviewer: project?.reviewer_profile_id ? actorOf(db, project.reviewer_profile_id) : null,
    review_skipped: Boolean(flags.review_overridden),
  };
}

function lessonBlock(db: Db, lessonId: string): Row {
  const l = db.get('SELECT * FROM lessons WHERE id = ?', lessonId);
  if (!l) return { id: lessonId, deleted: true, text: '(지워진 교훈)', origins: [] };
  const seen = new Set<string>();
  const rows = db.all('SELECT * FROM lesson_origins WHERE lesson_id = ? ORDER BY created_at, id', lessonId);
  if (l.origin_task_id && !rows.some((r) => r.task_id === l.origin_task_id)) rows.unshift({ task_id: l.origin_task_id, finding_id: null });
  const origins = rows.filter((r) => !seen.has(`${r.task_id}:${r.finding_id}`) && seen.add(`${r.task_id}:${r.finding_id}`)).map((r) => {
    const t = db.get('SELECT id, title, status FROM tasks WHERE id = ?', r.task_id);
    const f = r.finding_id ? db.get('SELECT text, round FROM findings WHERE id = ?', r.finding_id) : null;
    return { task_id: r.task_id, title: t?.title ?? '(지워진 작업)', status: t?.status ?? null, deleted: !t, finding: f?.text ?? null, round: f?.round ?? null, first: r.task_id === l.origin_task_id };
  });
  const session = l.origin_session_id ? db.get('SELECT id, title FROM sessions WHERE id = ?', l.origin_session_id) : null;
  return { id: l.id, deleted: false, text: l.text, status: l.status, recurred: l.recurred, origins, session: session ?? null };
}

function sessionBlock(db: Db, sessionId: string): Row {
  const s = db.get('SELECT id, title, kind, profile_id, model, task_id FROM sessions WHERE id = ?', sessionId);
  if (!s) return { id: sessionId, deleted: true, title: '(지워진 대화)' };
  // 대화는 세션에 고정된 모델(없으면 프로필의 모델)로 돈다.
  return { id: s.id, deleted: false, title: s.title, kind: s.kind, actor: actorOf(db, s.profile_id, s.model ?? null) };
}

/** 메일 · 일정 요청의 대상 — 제목 · 계정 · 받는이 수처럼 요청 제목에 이미 보이는 범위만. 본문은 넣지 않는다. */
function targetOf(db: Db, item: Row): { connection: Row | null; target: string | null } {
  const p: Row = item.payload ?? {};
  const conn = (id: string | null | undefined) => (id ? db.get('SELECT id, name FROM connections WHERE id = ?', id) ?? null : null);
  if (item.kind === 'calendar_write' && p.write_id) {
    const w = db.get('SELECT op, title, connection_id, plan FROM calendar_agent_writes WHERE id = ?', String(p.write_id));
    if (!w) return { connection: null, target: null };
    const plan = parseJson<Row>(w.plan, {});
    const op: Record<string, string> = { create: '만들기', update: '고치기', delete: '지우기' };
    return { connection: conn(w.connection_id), target: `일정 ${op[w.op] ?? w.op}: ${w.title}${plan.calendar ? ` (${plan.calendar})` : ''}${Array.isArray(plan.notify) && plan.notify.length ? ` · 알림 ${plan.notify.length}명` : ''}` };
  }
  if ((item.kind === 'email_send' || item.kind === 'email_unknown') && p.draft_id) {
    const d = db.get('SELECT subject, connection_id, to_addr, cc_addr, bcc_addr FROM mail_drafts WHERE id = ?', String(p.draft_id));
    if (!d) return { connection: null, target: null };
    const n = ['to_addr', 'cc_addr', 'bcc_addr'].reduce((k, c) => k + parseJson<unknown[]>(d[c], []).length, 0);
    return { connection: conn(d.connection_id), target: `메일: ${d.subject || '(제목 없음)'} · 받는이 ${n}명` };
  }
  if ((item.kind === 'calendar_login' || item.kind === 'mail_login') && item.dedupe_key) {
    const id = String(item.dedupe_key).replace(/^(calendar|mail)_login:/, '');
    return { connection: conn(id), target: item.kind === 'calendar_login' ? '캘린더 동기화' : '메일 동기화' };
  }
  return { connection: null, target: null };
}

/** 요청 하나의 "어디서 온 것인가". line은 한 줄 요약(CLI · 알림용). */
export function inboxOrigin(db: Db, item: Row): Row {
  const project = item.project_id ? db.get('SELECT id, name FROM projects WHERE id = ?', item.project_id) ?? { id: item.project_id, name: '(지워진 프로젝트)', deleted: true } : null;
  const o: Row = { type: 'other', project, task: null, lesson: null, session: null, account: null, connection: null, target: null };
  if (item.task_id) {
    o.type = 'task';
    o.task = taskBlock(db, item.task_id);
    if (!o.project && !o.task.deleted) o.project = db.get('SELECT p.id, p.name FROM projects p JOIN tasks t ON t.project_id = p.id WHERE t.id = ?', item.task_id) ?? null;
  }
  const lessonId = item.payload?.lesson_id;
  if (lessonId && (item.kind === 'lesson_guard' || item.kind === 'lesson_revert')) {
    if (o.type === 'other') o.type = 'lesson';
    o.lesson = lessonBlock(db, String(lessonId));
  }
  if (item.session_id) {
    if (o.type === 'other') o.type = 'session';
    o.session = sessionBlock(db, item.session_id);
  }
  if (item.account_id) {
    const a = db.get('SELECT id, name, runner FROM accounts WHERE id = ?', item.account_id);
    o.account = a ?? { id: item.account_id, name: '(지워진 계정)', deleted: true };
    if (o.type === 'other') o.type = 'account';
  }
  const t = targetOf(db, item);
  if (t.connection || t.target) {
    o.connection = t.connection;
    o.target = t.target;
    if (o.type === 'other') o.type = 'connection';
  }
  o.line = originLine(o);
  return o;
}

function originLine(o: Row): string {
  const parts: string[] = [];
  if (o.project) parts.push(o.project.name);
  if (o.task) parts.push(o.task.deleted ? `작업 ${o.task.id}(지워짐)` : o.task.title);
  if (o.lesson) {
    const from = (o.lesson.origins as Row[]).filter((x) => !x.deleted).map((x) => x.title);
    parts.push(o.lesson.deleted ? '교훈(지워짐)' : `교훈 "${String(o.lesson.text).slice(0, 40)}"${from.length ? ` ← ${from.slice(0, 2).join(', ')}${from.length > 2 ? ` 외 ${from.length - 2}` : ''}` : ''}`);
  }
  if (o.session && !o.task) parts.push(o.session.deleted ? '대화(지워짐)' : `대화 "${o.session.title}"`);
  if (o.account) parts.push(`계정 ${o.account.name}`);
  if (o.connection) parts.push(`연결 계정 ${o.connection.name}`);
  if (o.target) parts.push(o.target);
  return parts.join(' · ') || '어디에도 묶이지 않음';
}

// ───────────────────────── 선택지: 고르면 누가 이어서 하나 ─────────────────────────

type Stage = 'work' | 'verify' | 'review' | 'merge';

/**
 * 작업에 묶인 선택지가 작업을 어느 단계부터 다시 돌리는지(tasks.ts resolveInbox의 전이와 같은 표).
 * cancel은 끝냄, null은 작업을 다시 돌리지 않음.
 */
export function rerunStage(kind: string, choice: string, taskStage?: string): Stage | 'cancel' | null {
  if (choice === 'cancel') return 'cancel';
  if (choice === 'rework') return 'work';
  switch (`${kind}:${choice}`) {
    case 'attempts_exhausted:retry': case 'baseline_broken:fix': case 'verify_timeout:fix': case 'review_limit:another_round': case 'after_cancelled:start': case 'brief_missing:retry': return 'work';
    case 'protected_paths:approve': case 'baseline_broken:override': case 'baseline_broken:reverify': case 'verify_timeout:reverify': return 'verify';
    case 'review_unparsable:retry': return 'review';
    case 'review_limit:approve': case 'review_unparsable:skip': case 'merge_approval:approve': case 'merge_blocked:retry': return 'merge';
    // 조용한 실행(src/core/quiet-run.ts): 작업이 그 단계에서 running인 채로 선다 — 지금 단계를 다시(검증이면 검증만).
    case 'config_error:retry': case 'run_quiet:restart': return (taskStage as Stage) ?? null;
  }
  return null;
}

/** 새 작업을 올리는 선택지(그 작업을 맡을 프로필을 바꿀 수 있다). */
export function makesTask(kind: string, choice: string): boolean {
  return (kind === 'task_proposal' && choice === 'approve') || (kind === 'lesson_guard' && choice === 'guard_task') || (kind === 'flaky_test' && choice === 'fix_task');
}

/** 이 선택지에서 작업자 프로필 · 모델을 바꿀 수 있는지: 작업자가 다시 도는 선택지와 새 작업을 올리는 선택지. */
export function workerChangeable(kind: string, choice: string, taskBound: boolean, taskStage?: string): boolean {
  if (makesTask(kind, choice)) return true;
  return taskBound && rerunStage(kind, choice, taskStage) === 'work';
}

const NONE = (text: string): Row => ({ runs_model: false, text: `모델이 돌지 않음 — ${text}`, steps: [], worker_changeable: false });

function nextForTask(db: Db, item: Row, choice: string, tb: Row): Row {
  if (tb.deleted) return NONE('작업이 지워져 바뀌는 것이 없습니다');
  const from = rerunStage(item.kind, choice, tb.stage);
  if (from === 'cancel') return NONE('작업을 취소합니다');
  if (!from) return NONE('작업 상태는 그대로 두고 기록만 남깁니다');
  // 조용한 실행의 항목은 작업이 running인 채로 선다(실행이 이미 끝났거나 바뀌었으면 고른 것을 무시한다 — tasks.ts resolveInbox).
  const expect = item.kind === 'run_quiet' ? 'running' : 'needs_user';
  if (item.status === 'pending' && tb.status !== expect) return NONE(`작업이 ${expect === 'running' ? '실행 중' : '확인 대기'}가 아니라(지금: ${tb.status}) 작업 상태를 바꾸지 않습니다`);
  const skipReview = tb.review_skipped || (item.kind === 'review_limit' && choice === 'approve') || (item.kind === 'review_unparsable' && choice === 'skip');
  const order: Stage[] = ['work', 'verify', 'review', 'merge'];
  const steps: Row[] = [];
  const words: string[] = [];
  for (const st of order.slice(order.indexOf(from))) {
    if (st === 'work') {
      if (!tb.worker) return NONE('작업의 담당 프로필이 지워져 돌 수 없습니다');
      steps.push({ stage: 'work', role: 'worker', actor: tb.worker });
      words.push(`작업자 ${actorLine(tb.worker, true)}이(가) 다시 고칩니다`);
    } else if (st === 'verify') {
      steps.push({ stage: 'verify', role: 'system' });
      words.push('시스템이 검증 명령을 돌립니다');
    } else if (st === 'review') {
      if (skipReview || !tb.reviewer) continue;
      steps.push({ stage: 'review', role: 'reviewer', actor: tb.reviewer });
      words.push(`검토자 ${actorLine(tb.reviewer, true)}이(가) ${from === 'review' ? '' : '다시 '}봅니다`);
    } else {
      steps.push({ stage: 'merge', role: 'system' });
      words.push('시스템이 반영합니다');
    }
  }
  const runs = steps.some((s) => s.actor);
  const text = runs ? words.join(' → ') : `모델이 돌지 않음 — ${words.join(' → ')}`;
  return { runs_model: runs, text, steps, worker_changeable: from === 'work' };
}

function newTaskNext(db: Db, item: Row): Row {
  const p: Row = item.payload ?? {};
  const projectId = p.project_id ?? item.project_id;
  const project = projectId ? db.get('SELECT * FROM projects WHERE id = ?', projectId) : null;
  if (!project) return NONE('프로젝트가 없어 작업을 올릴 수 없습니다');
  const ref = item.kind === 'task_proposal' && p.profile ? db.get('SELECT id FROM profiles WHERE id = ? OR name = ?', p.profile, p.profile)?.id : project.default_profile_id;
  const a = actorOf(db, ref);
  if (!a) return { ...NONE('맡을 프로필이 없습니다(프로젝트에 기본 프로필이 없음)'), worker_changeable: true };
  const reviewer = project.reviewer_profile_id ? actorOf(db, project.reviewer_profile_id) : null;
  return {
    runs_model: true, worker_changeable: true, new_task: true,
    steps: [{ stage: 'work', role: 'worker', actor: a }, ...(reviewer ? [{ stage: 'review', role: 'reviewer', actor: reviewer }] : [])],
    text: `새 작업을 큐에 올리고 작업자 ${actorLine(a, true)}이(가) 맡습니다${reviewer ? ` → 검토자 ${actorLine(reviewer)}이(가) 봅니다` : ''}`,
  };
}

/** 선택지 하나를 고르면 누가 이어서 하는가. */
export function optionNext(db: Db, item: Row, choice: string, origin: Row): Row {
  const k = `${item.kind}:${choice}`;
  if (makesTask(item.kind, choice)) return newTaskNext(db, item);
  if (item.task_id && origin.task && rerunStage(item.kind, choice, origin.task.stage) !== null) return nextForTask(db, item, choice, origin.task);
  const s = origin.session;
  const agent = s && !s.deleted && s.actor ? `대화 "${s.title}"의 에이전트 ${actorLine(s.actor)}` : null;
  switch (k) {
    case 'tool_approval:allow': case 'tool_approval:allow_always': case 'user_question:answer':
      return agent ? { runs_model: true, text: `${agent}이(가) 이어서 합니다`, steps: [{ stage: 'chat', role: 'agent', actor: s.actor }], worker_changeable: false } : NONE('기다리던 대화가 없습니다');
    case 'tool_approval:deny':
      return agent ? { runs_model: true, text: `실행하지 않고 ${agent}에게 거부를 알립니다(에이전트가 이어서 답합니다)`, steps: [{ stage: 'chat', role: 'agent', actor: s.actor }], worker_changeable: false } : NONE('실행하지 않습니다');
    case 'run_quiet:wait': return NONE('실행은 그대로 둡니다 — 이 항목만 닫습니다(또 조용해지면 되풀이 간격 뒤에 다시 엽니다)');
    case 'plan_decision:answer': return NONE('결정을 기록합니다 — 작업은 예정 상태로 남고, 지시서가 준비되면 대기열로 넘어갑니다');
    case 'chain_empty:rescan': return NONE('기준 브랜치에서 지시문 파일을 다시 찾아 작업으로 올립니다(올라간 작업은 차례로 돕니다)');
    case 'chain_empty:skip': return NONE('이어 올리지 않고 묶음을 끝난 것으로 둡니다 — 이 묶음 뒤를 기다리던 작업이 시작됩니다');
    case 'calendar_write:approve': return NONE('Iris가 일정 서버에 직접 씁니다(결과는 대화의 에이전트에게 알림)');
    case 'email_send:approve': return NONE('Iris가 메일 서버로 직접 보냅니다(결과는 대화의 에이전트에게 알림)');
    case 'schedule_auto_stopped:enable': return NONE('예약을 다시 켭니다 — 연속 실패 수 0부터, 다음 실행 시각을 다시 잡습니다(그때 작업이 올라갑니다)');
    case 'schedule_auto_stopped:keep_off': return NONE('예약을 꺼 둔 채로 둡니다');
    case 'schedule_proposal:approve': {
      const p: Row = item.payload ?? {};
      const project = p.project_id ? db.get('SELECT default_profile_id FROM projects WHERE id = ?', p.project_id) : null;
      const ref = p.profile ? db.get('SELECT id FROM profiles WHERE id = ? OR name = ?', p.profile, p.profile)?.id : project?.default_profile_id;
      const a = actorOf(db, ref);
      return NONE(`지금은 예약만 만듭니다${a ? `(정한 시각마다 작업이 올라가 ${actorLine(a)}이(가) 맡습니다)` : ''}`);
    }
  }
  if (item.task_id && origin.task) return NONE('작업 상태는 그대로 두고 기록만 남깁니다');
  return NONE('사람이 고른 대로 기록 · 설정만 바뀝니다');
}

/** 화면 자료의 payload: 추천(recommend)과 — 결정 요청이면 — 짜임(decision)을 뺀다. 다 빠지면 null. */
function viewPayload(p: unknown, dropDecision: boolean): unknown {
  if (!p || typeof p !== 'object') return p;
  const { recommend, decision, ...rest } = p as Row;
  if (recommend === undefined && (!dropDecision || decision === undefined)) return p;
  const out: Row = dropDecision || decision === undefined ? rest : { ...rest, decision };
  return Object.keys(out).length ? out : null;
}

/** 추천 하나: 누가(agent · user = 붙인 처리자, unknown = 붙인 쪽을 모름, advice = 감독 의견) · 어느 선택지(choice, 결정 요청의 선택지면 pick 번호) · 까닭. */
export interface InboxRecommend { by: 'agent' | 'user' | 'unknown' | 'advice'; choice: string; pick: number | null; label: string; why: string | null; actor: string | null }

/**
 * 추천을 한 자리로 모은다(붙인 쪽 · 까닭과 함께, 순서: 결정 요청의 추천 · 붙인 추천 · 감독 의견).
 * 결정 요청의 추천(1단계 payload.decision.recommend)은 요청을 올린 처리자(recommend_actor)가 붙인 것 — 남기기 전의 요청은 unknown.
 * 표시일 뿐이다 — 고르는 것은 사람(또는 지금 규칙의 감독 자동 적용)이다.
 */
export function inboxRecommends(i: Row, decision: Row | null): InboxRecommend[] {
  const out: InboxRecommend[] = [];
  const options = (i.options ?? []) as Row[];
  const label = (id: string) => String(options.find((o) => o.id === id)?.label ?? id);
  const rec = decision ? (decision.picks as Row[]).find((p) => p.recommended) : null;
  if (rec) {
    const d = (i.payload && typeof i.payload === 'object' ? (i.payload as Row).decision : null) as Row | null;
    out.push({ by: recommendAuthor(d?.recommend_actor), choice: 'answer', pick: Number(rec.n), label: String(rec.label), why: decision!.recommend_why ?? null, actor: typeof d?.recommend_actor === 'string' ? d.recommend_actor : null });
  }
  const p = i.payload && typeof i.payload === 'object' ? (i.payload as Row).recommend : null;
  if (p && typeof p.choice === 'string' && options.some((o) => o.id === p.choice)) {
    out.push({ by: recommendAuthor(p.actor), choice: p.choice, pick: null, label: label(p.choice), why: p.why ?? null, actor: p.actor ?? null });
  }
  const a = i.advice;
  if (a?.status === 'ok' && a.recommend) out.push({ by: 'advice', choice: String(a.recommend), pick: null, label: String(a.recommend_label ?? label(a.recommend)), why: a.why ?? null, actor: a.profile ? `supervisor:${a.profile}` : null });
  return out;
}

/**
 * 목록 · 상세에 보낼 모양: 요청 + task_now(지금 작업 상태) + origin(머리) + 선택지마다 next(이어서 하는 쪽).
 * inflateInbox를 거친 값을 받는다.
 */
export function viewInbox(db: Db, i: Row): Row {
  const tid = i.task_id ?? i.outcome_refs?.task_id ?? null;
  const task_now = tid ? db.get("SELECT id, title, status, stage, status_reason, merged_sha, profile_id, model, (SELECT count(*) FROM inbox i2 WHERE i2.task_id = tasks.id AND i2.status = 'pending') AS pending_inbox FROM tasks WHERE id = ?", tid) ?? null : null;
  const origin = inboxOrigin(db, i);
  const options = (i.options as Row[]).map((o) => ({ ...o, next: optionNext(db, i, o.id, origin) }));
  // 결정 요청의 짜임(물음 · 문제 · 확인할 것 · 기준 · 선택지 · 추천)은 decision 한 자리에만 — payload · body에 되풀이하지 않는다. 다른 종류는 null.
  // 물음은 저장된 본문에서 읽어 decision.question으로 옮기고 화면 자료의 body는 비운다(저장된 본문 · 예전 요청은 그대로 — 예전 요청도 decision.question에서 읽는다).
  const decision = i.kind === 'plan_decision' ? planDecisionView(i) : null;
  // 저장 자리(payload.decision · payload.recommend)는 화면 자료에서 되풀이하지 않는다 — decision · recommends 한 자리에만.
  const payload = viewPayload(i.payload, decision !== null);
  const body = decision ? '' : i.body;
  const recommends = inboxRecommends(i, decision);
  return { ...i, body, payload, decision, options, recommends, origin, task_now, ...(task_now ? { task_now: { ...task_now, done: task_now.status === 'done' || task_now.status === 'cancelled', worker: actorOf(db, task_now.profile_id, task_now.model ?? null) } } : {}) };
}
