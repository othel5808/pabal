// 작업·실행·증거·리뷰 지적·코멘트·확인함. 여기 함수는 DB만 다룬다(프로세스·git은 엔진 몫).
import type { Db, Row } from './db.ts';
import { IrisError, newId, now, parseJson } from './util.ts';
import { emit } from './events.ts';
import { resolveRef, clearAccountState } from './config.ts';
import { applyInboxEffect } from './effects.ts';
import { viewInbox, workerChangeable, makesTask, rerunStage } from './inbox-view.ts';
import { parseAfter, insertDeps, checkThenBriefs, briefTitle, withOrder, orderDetail, waiveCancelledDeps, resolveChainEmpty, type ThenBriefs } from './order.ts';
import { rootBlocker, taskTimeline, withBlockers } from './blockers.ts';
import { checkRepoPath } from '../engine/rules.ts';
import { parseTouches, touchesIsNone } from './overlap.ts';
import { byUser, reviewDecisionsInfo, noteAuthor, agentNoteChunk, inboxResolver, checkRelayedWords, quoted, DECISION_HEAD, AGENT_NOTE_HEAD, RELAYED_DECISION_HEAD, AGENT_NOTE_ACTOR } from './decisions.ts';
import { flakyStats } from './flaky.ts';
import { longRunNote } from './usage.ts';
import { getSettings } from './settings.ts';
import { bumpAttemptKind } from './attempt-kinds.ts';
import { noteScheduleTaskOutcome } from './schedules.ts';
import { assertMayResolve, assertMayCloseTaskAsks, inboxOwner, type OwnerOverride } from './inbox-owner.ts';
import { quietRunGone } from './quiet-run.ts';

export const STATUSES = ['planned', 'queued', 'running', 'waiting', 'needs_user', 'done', 'cancelled'] as const;
export type TaskStatus = (typeof STATUSES)[number];
export const STAGES = ['work', 'verify', 'review', 'merge'] as const;
export type Stage = (typeof STAGES)[number];

export function inflateTask(t: Row): Row {
  const flags = parseJson<Row>(t.flags, {});
  return { ...t, flags, then_briefs: parseJson<Row | null>(t.then_briefs ?? null, null), pause: parseJson<Row | null>(t.pause ?? null, null), plan_note: typeof flags.plan_note === 'string' && flags.plan_note ? flags.plan_note : null };
}

export function getTask(db: Db, id: string): Row {
  const t = db.get('SELECT * FROM tasks WHERE id = ?', id);
  if (!t) throw new IrisError('not_found', `작업을 찾을 수 없습니다: ${id}`, 404);
  return inflateTask(t);
}

export interface TaskInput {
  project: string;
  /** 비우면 지시문 파일(brief)의 첫 "# " 줄. */
  title?: string;
  body?: string;
  profile?: string | null;
  kind?: string;
  key?: string | null;
  priority?: number;
  model?: string | null;
  force?: boolean;
  schedule_id?: string | null;
  /** 사건 기록(task.created)에 제목 대신 쓸 글. 제목에 밖에서 온 내용이 들어가는 길(들어오는 웹훅)이 쓴다. */
  event_label?: string;
  /** 기준 브랜치에서 이미 실패하는 검증을 고치는 작업이면 true. 그 실패를 사용자에게 묻지 않고 재시도한다. */
  fixes_baseline?: boolean;
  /** 앞 작업: "t_a,t_b+" 또는 목록. 모두 반영(done)될 때까지 엔진이 잡지 않는다. `<id>+`는 그 작업이 이어 올린 작업까지. */
  after?: string | string[] | null;
  /** 본문을 이 파일(저장소 뿌리 기준 상대 경로)에서 — 작업이 시작될 때 기준 브랜치의 글을 읽는다. body와 함께 줄 수 없다. */
  brief?: string | null;
  /** 반영되면 기준 브랜치에서 이 글롭에 맞는 지시문 파일들을 이름순으로 작업으로 이어 올린다. */
  then_briefs?: string | null;
  then_project?: string | null;
  then_model?: string | null;
  then_max?: number | null;
  /** 프로젝트 공통 지시문(common_brief)을 붙이지 않는다. */
  no_common?: boolean;
  /** 프로젝트가 split=auto여도 이 작업에는 나누기(자동 then_briefs · 크기 가늠)를 걸지 않는다. */
  no_split?: boolean;
  /** 안에서만: 지시문 파일을 읽을 프로젝트(이어 올린 작업은 지시문이 있던 프로젝트). */
  brief_project?: string | null;
  /** 안에서만: 이어 올려진 작업의 원래 작업 · 차례. */
  chain_parent?: string | null;
  chain_seq?: number | null;
  /** 안에서만: 제목을 지시문 파일의 첫 "# " 줄로 정했다(시작할 때 다시 읽는다). */
  title_from_brief?: boolean;
  /** 예정(planned)으로 올린다: 제목 · 메모만, 본문 없이. 엔진은 돌리지 않고 readyTask로 대기열에 넘긴다. */
  planned?: boolean;
  /** 예정 작업의 짧은 메모(flags.plan_note). 예정에서만. */
  note?: string | null;
  /** 예정 작업에 묶어 확인함에 올릴 물음(plan_decision). 예정에서만. */
  needs_decision?: string | null;
  /** 결정 물음의 짜임(무슨 문제 · 확인할 것 · 기준 · 선택지 · 추천). needs_decision과 함께만. 검사는 checkDecisionAsk. */
  decision?: unknown;
  /** 고칠 영역: 저장소 안 상대 경로 글롭(쉼표로 이은 글 또는 목록, 최대 20개 — src/core/overlap.ts). 겹치는 작업과 작업 단계를 같이 돌지 않는다. */
  touches?: string | string[] | null;
}

/** 줄바꿈으로 볼 글자: \n · \r · 유니코드 줄 구분자(U+2028) · 문단 구분자(U+2029). 탭은 넣지 않는다. */
const LINE_BREAK = /[\n\r\u2028\u2029]/;

/** 작업 제목은 한 줄이다. 줄바꿈이 들어 있으면 거부한다(둘째 줄부터를 소리 없이 버리지 않으려고). */
export function assertOneLineTitle(title: string, code = 'bad_task'): void {
  if (LINE_BREAK.test(title)) throw new IrisError(code, '작업 제목에 줄바꿈이 있습니다. 제목은 한 줄로 쓰고, 나머지 글은 본문(--body)에 넣으세요.');
}

/** 사람이 앞에 없는 입구(대화 에이전트의 제안)에서 쓴다: 공백(줄바꿈 포함)을 한 칸으로 줄여 한 줄로 만든다. */
export function oneLineTitle(title: string): string {
  return title.replace(/\s+/g, ' ').trim();
}

/**
 * 작업 생성은 멱등이다(H-21). 모든 작업은 프로젝트에 속하고(H-23), 담당 프로필이 실제로 있어야 한다(P-10).
 */
export function createTask(db: Db, input: TaskInput, actor: string): { task: Row; duplicate: boolean; inbox_id?: string | null } {
  if (input.planned) {
    if (input.body?.trim() || input.brief) throw new IrisError('bad_task', '예정 작업에는 본문 · 지시문 파일을 넣지 않습니다 — 메모는 --note에 적고, 지시서가 준비되면 task ready로 넘기세요.');
    if (input.then_briefs) throw new IrisError('bad_task', '예정 작업에는 지시문 이어 올리기(--then-briefs)를 걸지 않습니다 — task ready에서 지정하세요.');
    if (typeof input.needs_decision === 'string' && !input.needs_decision.trim()) throw new IrisError('bad_task', '결정 필요(--needs-decision)의 물음이 비어 있습니다.');
  } else if ((input.note !== undefined && input.note !== null) || (input.needs_decision !== undefined && input.needs_decision !== null)) {
    throw new IrisError('bad_task', '메모(--note) · 결정 필요(--needs-decision)는 예정 작업(--planned)과 함께 씁니다.');
  }
  if (!input.title?.trim() && !input.brief) throw new IrisError('bad_task', '작업 제목이 비어 있습니다.');
  if (!input.project) throw new IrisError('bad_task', '작업은 프로젝트에 속해야 합니다(--project).');
  const project = resolveRef(db, 'projects', input.project, '프로젝트');
  const profileRef = input.profile || project.default_profile_id;
  if (!profileRef) throw new IrisError('no_assignee', `담당 프로필이 없습니다. --profile 을 주거나 프로젝트 "${project.name}"에 기본 프로필을 지정하세요.`);
  const profile = resolveRef(db, 'profiles', profileRef, '프로필');
  assertWorkerProfile(project, profile);
  const kind = input.kind ?? (project.kind === 'git' ? 'change' : 'report');
  if (kind !== 'change' && kind !== 'report') throw new IrisError('bad_task', '작업 종류는 change | report 중 하나여야 합니다.');
  if (kind === 'change' && project.kind !== 'git') throw new IrisError('bad_task', 'change 작업은 git 프로젝트에서만 만들 수 있습니다. --kind report 를 쓰세요.');
  const briefPath = checkRepoPath(input.brief ?? null, '작업 지시문');
  const touches = parseTouches(input.touches);
  if (touches && project.kind !== 'git') throw new IrisError('bad_task', '고칠 영역(--touches)은 git 프로젝트에서만 씁니다 — 같은 저장소의 작업끼리 견주기 때문입니다.');
  if (briefPath && input.body?.trim()) throw new IrisError('bad_task', '지시문 파일(--brief)과 본문(--body)은 함께 줄 수 없습니다 — 본문은 시작할 때 그 파일에서 읽습니다.');
  const briefProject = briefPath ? (input.brief_project ? resolveRef(db, 'projects', input.brief_project, '프로젝트') : project) : null;
  if (briefProject && briefProject.kind !== 'git') throw new IrisError('bad_task', '지시문 파일(--brief)은 git 프로젝트에서만 씁니다 — 기준 브랜치의 글을 읽기 때문입니다.');
  let title = input.title?.trim() ?? '';
  let titleAuto = Boolean(input.title_from_brief && briefPath);
  if (!title && briefPath) {
    title = briefTitle(briefProject!, briefPath);
    titleAuto = true;
  }
  if (!title) throw new IrisError('bad_task', '작업 제목이 비어 있습니다.');
  // trim 전의 원래 제목을 본다 — 앞뒤에만 붙은 줄바꿈도 거부한다. 지시서에서 읽은 제목(firstHeading)은 이미 한 줄이다.
  assertOneLineTitle(typeof input.title === 'string' && input.title.trim() ? input.title : title);
  let thenBriefs: (ThenBriefs & { auto?: boolean }) | null = null;
  if (input.then_briefs) {
    if (input.chain_parent) throw new IrisError('bad_task', '이어 올려진 작업은 또 지시문을 이어 올리지 못합니다(한 단계까지만).');
    if (project.kind !== 'git') throw new IrisError('bad_task', '지시문 이어 올리기(--then-briefs)는 git 프로젝트에서만 씁니다 — 기준 브랜치에서 찾기 때문입니다.');
    thenBriefs = checkThenBriefs(db, input.then_briefs, { project: input.then_project, model: input.then_model, max: input.then_max });
  } else if (input.then_project || input.then_model || input.then_max) throw new IrisError('bad_task', '--then-project · --then-model · --then-max는 --then-briefs와 함께 씁니다.');
  // 나누기(project.split=auto): 사람이 이어 올리기를 걸지 않은 새 change 작업에 그 작업 id의 지시서 글롭을 자동으로 건다(id는 아래에서 정해진다).
  const autoSplit = !input.planned && !thenBriefs && project.split === 'auto' && project.kind === 'git' && kind === 'change' && !briefPath && !input.chain_parent && !input.no_split;
  const after = parseAfter(input.after);
  // 예정 작업의 본문은 늘 빈 글이다(공백뿐인 본문도 넣지 않는다 — 확인함 머리가 메모를 보이게).
  const body = input.planned ? '' : (input.body ?? '');
  const flags: Row = {};
  if (input.fixes_baseline) flags.baseline_expected = true;
  if (input.no_common) flags.no_common = true;
  if (titleAuto) flags.brief_title_auto = true;
  if (touches) Object.assign(flags, touchesFlags(touches));
  // "없음"(none)으로 정한 것도 사람의 지정이다 — 지시서의 touches: 줄을 싣지 않는다(order.ts loadBrief).
  else if (input.touches === null || touchesIsNone(input.touches)) flags.touches_from = 'user'; // API의 touches: null도 지움 지정이다(주지 않음은 undefined)
  const question = input.planned && input.needs_decision ? input.needs_decision.trim() : null;
  const ask = checkDecisionAsk(input.decision);
  if (ask && !question) throw new IrisError('bad_task', '결정의 짜임(문제 · 기준 · 선택지 · 추천)은 예정 작업의 결정 물음(--needs-decision)과 함께 줍니다.');
  if (input.planned) {
    flags.planned = true;
    if (input.note?.trim()) flags.plan_note = input.note.trim();
  }

  return db.tx(() => {
    if (input.key) {
      const ex = db.get('SELECT * FROM tasks WHERE idem_key = ?', input.key);
      if (ex) return input.planned ? plannedDuplicate(db, inflateTask(ex), input.note, question, ask) : { task: inflateTask(ex), duplicate: true };
    } else if (!input.force) {
      // 예정 작업과 일반 작업은 서로의 중복으로 보지 않는다(본문이 빈 일반 작업이 예정 작업으로 돌아오지 않게).
      const ex = db.get(
        `SELECT * FROM tasks WHERE project_id = ? AND title = ? AND body = ? AND brief_path IS ? AND status NOT IN ('done','cancelled') AND status ${input.planned ? "= 'planned'" : "!= 'planned'"}`,
        project.id, title, body, briefPath,
      );
      if (ex) return input.planned ? plannedDuplicate(db, inflateTask(ex), input.note, question, ask) : { task: inflateTask(ex), duplicate: true };
    }
    const id = newId('t');
    if (autoSplit) thenBriefs = { ...checkThenBriefs(db, splitGlob(id), { model: input.model ?? null }), auto: true };
    const ts = now();
    const reason = !input.planned ? (knownActor(actor) ? `${actorLabel(actor)}가 올림` : `생성됨 (${actor})`) : question ? planDecisionReason(question) : `${actorLabel(actor)}가 올림`;
    db.run(
      `INSERT INTO tasks (id, project_id, profile_id, title, body, kind, status, stage, status_reason, priority, idem_key, model, schedule_id, flags, created_by, created_at, updated_at,
         brief_path, brief_project_id, then_briefs, chain_state, chain_parent, chain_seq)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, project.id, profile.id, title, body, kind, input.planned ? 'planned' : 'queued', 'work', reason, input.priority ?? 0, input.key ?? null, input.model ?? null, input.schedule_id ?? null,
      JSON.stringify(flags), actor, ts, ts,
      briefPath, briefProject && briefProject.id !== project.id ? briefProject.id : null, thenBriefs ? JSON.stringify(thenBriefs) : null, thenBriefs ? 'pending' : null, input.chain_parent ?? null, input.chain_seq ?? null,
    );
    insertDeps(db, id, after);
    const extra = [after.length ? `앞 작업 ${after.map((r) => `${r.id}${r.chain ? '+' : ''}`).join(', ')}` : null, briefPath ? `지시문 ${briefPath}` : null, thenBriefs ? (thenBriefs.auto ? `크면 ${thenBriefs.glob}로 나눠 이어 올림` : `반영되면 ${thenBriefs.glob} 이어 올림`) : null].filter(Boolean).join(' · ');
    emit(db, { type: 'task.created', actor, task_id: id, project_id: project.id, message: `${input.planned ? '예정 작업' : '작업'} 생성: ${input.event_label ?? title} → ${profile.name}${extra ? ` (${extra})` : ''}`, data: { profile_id: profile.id, kind, after, brief: briefPath, then_briefs: thenBriefs, ...(input.planned ? { planned: true } : {}) } });
    const task = getTask(db, id);
    const inbox_id = question ? addPlanDecision(db, task, question, actor, ask) : null;
    return { task, duplicate: false, ...(question ? { inbox_id } : {}) };
  });
}

// ───────────────────────── 예정(planned) ─────────────────────────

const planDecisionReason = (q: string) => `결정 필요: ${oneLineTitle(q).slice(0, 120)}`;
/** 상태 사유에 싣는 처리자 이름표(에이전트 · 사용자(웹) · 사용자(CLI) …). 모르는 actor는 원문. */
const actorLabel = (actor: string) => inboxResolver(actor, null)?.label ?? actor;
/** 사람이 읽는 이름표로 사유를 쓸 처리자인가(사용자 경로 · 에이전트). 일정 · 이어 올리기 · 엔진 등은 아니다 — 사유에 원문을 남긴다. */
const knownActor = (actor: string) => { const r = inboxResolver(actor, null)?.resolver; return r === 'user' || r === 'agent'; };
/** 작업 상태의 한국어 글. CLI도 이 표를 쓴다. */
export const TASK_STATUS_KO: Record<string, string> = { planned: '예정', queued: '대기열', running: '실행 중', waiting: '대기(계정)', needs_user: '확인 필요', done: '완료', cancelled: '취소' };
const statusKo = (status: string) => TASK_STATUS_KO[status] ?? status;

/** 글을 한 줄로 줄이고 n자에서 자른다. */
function clipOneLine(s: string, n: number): string {
  const one = oneLineTitle(s);
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
}

/**
 * 예정 작업을 다시 올렸는데 이미 같은 작업이 있을 때. 요청한 메모 · 결정 필요가 그 작업에 이미 그대로 있으면 멱등으로 돌려주고,
 * 아니면 조용히 버리지 않고 거절한다(붙이는 길은 editPlannedTask 하나로 둔다).
 */
function plannedDuplicate(db: Db, ex: Row, note: string | null | undefined, question: string | null, ask: DecisionAsk | null = null): { task: Row; duplicate: boolean; inbox_id?: string | null } {
  const want = note?.trim() || null;
  const noteOk = !want || (ex.status === 'planned' && ex.plan_note === want);
  const pending = question ? db.get<{ id: string; body: string; payload: string | null }>("SELECT id, body, payload FROM inbox WHERE task_id = ? AND kind = 'plan_decision' AND status = 'pending'", ex.id) : null;
  // 짜임도 같아야 멱등이다(다른 선택지를 조용히 버리지 않게).
  const sameAsk = (p: string | null) => JSON.stringify(parseJson<Row | null>(p, null)?.decision ?? null) === JSON.stringify(ask);
  const decisionOk = !question || (ex.status === 'planned' && pending != null && planDecisionQuestion(pending.body) === question && sameAsk(pending.payload));
  if (!noteOk || !decisionOk) {
    const what = [!noteOk ? '메모' : null, !decisionOk ? '결정 필요' : null].filter(Boolean).join(' · ');
    throw new IrisError('duplicate_planned', `같은 예정 작업이 이미 있습니다(${ex.id}, 지금: ${statusKo(ex.status)}) — 새 ${what}을(를) 버리지 않으려고 만들지 않았습니다. ${ex.status === 'planned' ? `task edit ${ex.id}로 붙이세요.` : '새 제목으로 올리세요.'}`, 409);
  }
  return { task: ex, duplicate: true, ...(question ? { inbox_id: pending!.id } : {}) };
}

const PLAN_DECISION_OPTIONS: InboxOption[] = [
  { id: 'answer', label: '결정 답하기', effect: '답을 기록합니다(작업은 예정 상태로 남으며, 지시서가 준비되면 대기열로 넘어갑니다). 메모는 기록에만 남습니다.', note: '결정 내용(필수).', note_required: true },
  { id: 'cancel', label: '예정 취소', effect: '이 예정 작업을 취소합니다. 메모는 기록에만 남습니다.' },
];
/** "결정 필요" 본문의 첫 줄(정해 달라는 한 줄). 사용자가 적은 물음 원문은 바꾸지 않고 그 아래에 둔다. */
const PLAN_DECISION_LEAD = `아래 물음에 답해 결정해 주세요 — ${PLAN_DECISION_OPTIONS.map((o) => o.label).join(' · ')}`;
const planDecisionBody = (q: string): string => `${PLAN_DECISION_LEAD}\n\n${q}`;
/** "결정 필요" 본문에서 물음 원문만 꺼낸다(앞줄이 붙기 전에 만든 요청은 본문 그대로). */
export function planDecisionQuestion(body: string): string {
  return body.startsWith(`${PLAN_DECISION_LEAD}\n\n`) ? body.slice(PLAN_DECISION_LEAD.length + 2) : body;
}

/**
 * 예정 작업에 묶인 "결정 필요" 확인 요청(plan_decision)을 만든다. 같은 작업의 대기 요청이 있으면 null.
 * ask(짜임)는 요청의 payload.decision에 둔다 — 본문에는 되풀이하지 않는다(화면 자료는 viewInbox의 decision 한 자리).
 */
export function addPlanDecision(db: Db, task: Row, q: string, actor: string, ask: DecisionAsk | null = null): string | null {
  return addInbox(db, {
    kind: 'plan_decision', task_id: task.id, project_id: task.project_id, title: `결정 필요 — ${task.title}`, body: planDecisionBody(q), dedupe_key: `plan_decision:${task.id}`,
    // 추천이 있으면 붙인 쪽(올린 처리자)을 함께 남긴다 — 화면에 "추천 · 사용자 / 에이전트"(모르면 불명)로 보인다.
    options: PLAN_DECISION_OPTIONS, payload: ask ? { decision: ask.recommend ? { ...ask, recommend_actor: actor } : ask } : null,
  }, actor);
}

// ───────────────────────── 결정 물음의 짜임 ─────────────────────────

/** 결정 물음의 선택지 하나: 이름(짧게)과 "고르면 어떻게 되는가" 한 줄. 처리 선택지(결정 답하기 · 예정 취소)가 아니라 "결정 답하기"의 내용이다. */
export interface DecisionPick { label: string; effect: string }
/** 결정 물음의 짜임. 모두 선택. recommend는 picks의 1부터 센 번호(감독 의견의 advice.recommend — 선택지 id — 와는 다른 자리다). */
export interface DecisionAsk { why?: string; check?: string; criteria?: string; picks?: DecisionPick[]; recommend?: number; recommend_why?: string; /** 저장 때만: 추천을 붙인 처리자(addPlanDecision이 채운다 — 입력으로 받지 않는다). */ recommend_actor?: string }

export const DECISION_PICKS_MIN = 2;
export const DECISION_PICKS_MAX = 8;
const PICK_LABEL_MAX = 60;
const PICK_EFFECT_MAX = 300;
const ASK_TEXT_MAX = 1000;
const RECOMMEND_WHY_MAX = 300;
/** 물음만 주고 선택지를 주지 않은 결정 요청에 권하는 한 줄(막지 않는다). */
export const DECISION_PICKS_HINT = '선택지와 추천을 주면 눌러서 답할 수 있습니다';

/** --option "<이름>::<고르면>"을 푼다(첫 "::"에서 나눈다). */
export function parseDecisionOption(s: string): DecisionPick {
  const at = String(s ?? '').indexOf('::');
  const label = at < 0 ? '' : s.slice(0, at).trim();
  const effect = at < 0 ? '' : s.slice(at + 2).trim();
  if (!label || !effect) throw new IrisError('bad_task', `선택지는 "<이름>::<고르면>" 꼴로 주세요(이름과 고르면 글 모두 필요): ${clipOneLine(String(s ?? ''), 60)}`);
  return { label, effect };
}

/** 한 줄 글 값 검사. 비면 undefined. */
function askLine(v: unknown, what: string, max: number, oneLine: boolean): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw new IrisError('bad_task', `${what}은(는) 글이어야 합니다.`);
  const t = v.trim();
  if (!t) return undefined;
  if (oneLine && LINE_BREAK.test(t)) throw new IrisError('bad_task', `${what}은(는) 한 줄로 써 주세요.`);
  if (t.length > max) throw new IrisError('bad_task', `${what}이(가) 너무 깁니다(${max}자까지).`);
  return t;
}

/** 결정 물음의 짜임을 검사해 다듬는다. 줄 것이 하나도 없으면 null. 잘못된 값은 bad_task. */
export function checkDecisionAsk(x: unknown): DecisionAsk | null {
  if (x === undefined || x === null) return null;
  if (typeof x !== 'object' || Array.isArray(x)) throw new IrisError('bad_task', '결정의 짜임(decision)은 객체여야 합니다.');
  const v = x as Row;
  const out: DecisionAsk = {};
  const why = askLine(v.why, '무슨 문제인가(--why)', ASK_TEXT_MAX, false);
  const check = askLine(v.check, '확인할 것(--to-check)', ASK_TEXT_MAX, false);
  const criteria = askLine(v.criteria, '고르는 기준(--criteria)', ASK_TEXT_MAX, false);
  if (why) out.why = why;
  if (check) out.check = check;
  if (criteria) out.criteria = criteria;
  if (v.picks !== undefined && v.picks !== null) {
    if (!Array.isArray(v.picks)) throw new IrisError('bad_task', '선택지(picks)는 목록이어야 합니다.');
    const picks = v.picks.map((p: unknown, n: number) => {
      const r = (p && typeof p === 'object' ? p : {}) as Row;
      const label = askLine(r.label, `선택지 ${n + 1}의 이름`, PICK_LABEL_MAX, true);
      const effect = askLine(r.effect, `선택지 ${n + 1}의 고르면 글`, PICK_EFFECT_MAX, true);
      if (!label || !effect) throw new IrisError('bad_task', `선택지 ${n + 1}에 이름과 고르면 글이 모두 필요합니다("<이름>::<고르면>").`);
      return { label, effect };
    });
    if (picks.length) {
      if (picks.length < DECISION_PICKS_MIN || picks.length > DECISION_PICKS_MAX) throw new IrisError('bad_task', `선택지는 ${DECISION_PICKS_MIN} ~ ${DECISION_PICKS_MAX}개로 주세요(지금 ${picks.length}개).`);
      const seen = new Set<string>();
      for (const p of picks) {
        if (seen.has(p.label)) throw new IrisError('bad_task', `선택지 이름이 겹칩니다: ${p.label}`);
        seen.add(p.label);
      }
      out.picks = picks;
    }
  }
  if (v.recommend !== undefined && v.recommend !== null) {
    const n = typeof v.recommend === 'string' && v.recommend.trim() ? Number(v.recommend) : v.recommend;
    if (!out.picks) throw new IrisError('bad_task', '추천(--recommend)은 선택지(--option)와 함께 줍니다.');
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > out.picks.length) throw new IrisError('bad_task', `추천(--recommend)은 선택지 번호(1 ~ ${out.picks.length})여야 합니다.`);
    out.recommend = n;
  }
  const rw = askLine(v.recommend_why, '추천 까닭(--recommend-why)', RECOMMEND_WHY_MAX, true);
  if (rw) {
    if (out.recommend === undefined) throw new IrisError('bad_task', '추천 까닭(--recommend-why)은 추천(--recommend)과 함께 줍니다.');
    out.recommend_why = rw;
  }
  return Object.keys(out).length ? out : null;
}

/** 선택지 번호로 답할 때의 결정 내용: "이름 — 고르면"(+ 덧붙인 메모는 다음 줄). */
function pickNote(ask: DecisionAsk | null, pick: unknown, memo: string | undefined): string {
  const picks = ask?.picks ?? [];
  if (!picks.length) throw new IrisError('bad_choice', '이 결정 요청에는 선택지가 없습니다 — 결정 내용을 메모(--note)에 적어 답하세요.');
  const n = Number(pick);
  if (!Number.isInteger(n) || n < 1 || n > picks.length) throw new IrisError('bad_choice', `선택지 번호(--pick)는 1 ~ ${picks.length} 중 하나여야 합니다.`);
  const p = picks[n - 1]!;
  const m = memo?.trim();
  return `${p.label} — ${p.effect}${m ? `\n${m}` : ''}`;
}

/** 화면 자료: 결정 물음의 짜임 한 자리. 물음은 본문 앞줄을 뗀 원문, 선택지 없는 예전 요청은 picks: []. */
export function planDecisionView(item: Row): Row {
  const p = item.payload && typeof item.payload === 'object' ? item.payload : parseJson<Row | null>(item.payload ?? null, null);
  const ask = (p?.decision ?? {}) as DecisionAsk;
  return {
    question: planDecisionQuestion(String(item.body ?? '')),
    why: ask.why ?? null, check: ask.check ?? null, criteria: ask.criteria ?? null,
    picks: (ask.picks ?? []).map((x, i) => ({ n: i + 1, label: x.label, effect: x.effect, recommended: ask.recommend === i + 1 })),
    recommend_why: ask.recommend_why ?? null,
  };
}

/** 추천을 붙인 쪽: user: → user, 에이전트(ext-agent: · 예전 operator: · Iris 안의 agent:) → agent, 그 밖 · 모름 → unknown. */
export function recommendAuthor(actor: unknown): 'user' | 'agent' | 'unknown' {
  if (typeof actor !== 'string') return 'unknown';
  if (byUser(actor)) return 'user';
  return ['ext-agent:', 'operator:', 'agent:'].some((x) => actor.startsWith(x)) ? 'agent' : 'unknown';
}

/** 예정 작업의 제목 · 메모를 고치거나 결정 필요 물음을 붙인다. 대기 중 결정을 지우거나 푸는 길은 없다(확인함에서만). */
export function editPlannedTask(db: Db, taskId: string, patch: { title?: string; note?: string | null; needs_decision?: string; decision?: unknown; touches?: string | string[] | null }, actor: string): { task: Row; inbox_id: string | null } {
  return db.tx(() => {
    const t = getTask(db, taskId);
    // 고칠 영역만 바꾸는 것은 끝나지 않은 작업이면 상태와 무관하게 된다(이미 시작한 작업은 다음 판정부터 — 지금 도는 실행을 끊지 않는다). 다른 칸은 예정 작업만.
    const onlyTouches = patch.touches !== undefined && patch.title === undefined && patch.note === undefined && patch.needs_decision === undefined;
    if (onlyTouches ? t.status === 'done' || t.status === 'cancelled' : t.status !== 'planned') {
      throw new IrisError('bad_state', onlyTouches ? `끝난 작업의 고칠 영역은 바꾸지 않습니다(지금: ${statusKo(t.status)}).` : `예정 상태의 작업만 고칠 수 있습니다(지금: ${statusKo(t.status)}).`, 409);
    }
    const ask = checkDecisionAsk(patch.decision);
    if (ask && patch.needs_decision === undefined) throw new IrisError('bad_task', '결정의 짜임(문제 · 기준 · 선택지 · 추천)은 결정 물음(--needs-decision)과 함께 줍니다.');
    if (patch.title === undefined && patch.note === undefined && patch.needs_decision === undefined && patch.touches === undefined) throw new IrisError('bad_args', '바꿀 것이 없습니다(제목 · 메모 · 결정 필요 · 고칠 영역 중 하나를 주세요).');
    const set: Row = {};
    const changed: string[] = [];
    if (patch.title !== undefined) {
      if (!patch.title.trim()) throw new IrisError('bad_task', '작업 제목이 비어 있습니다.');
      assertOneLineTitle(patch.title);
      set.title = patch.title.trim();
      changed.push('제목');
    }
    const flags: Row = { ...t.flags };
    if (patch.note !== undefined) {
      const n = patch.note?.trim();
      if (n) flags.plan_note = n;
      else delete flags.plan_note;
      set.flags = JSON.stringify(flags);
      changed.push(n ? '메모' : '메모 지움');
    }
    if (patch.touches !== undefined) {
      const tc = parseTouches(patch.touches);
      if (tc && db.get('SELECT kind FROM projects WHERE id = ?', t.project_id)?.kind !== 'git') throw new IrisError('bad_task', '고칠 영역(--touches)은 git 프로젝트에서만 씁니다 — 같은 저장소의 작업끼리 견주기 때문입니다.');
      delete flags.touches;
      delete flags.touches_from;
      if (tc) Object.assign(flags, touchesFlags(tc));
      // 사람이 지운 것도 사람의 지정이다 — 아직 읽지 않은 지시서의 touches: 줄을 싣지 않는다.
      else flags.touches_from = 'user';
      set.flags = JSON.stringify(flags);
      changed.push(tc ? `고칠 영역(${tc.join(', ')})` : '고칠 영역 지움');
    }
    let inbox_id: string | null = null;
    if (patch.needs_decision !== undefined) {
      const q = patch.needs_decision.trim();
      if (!q) throw new IrisError('bad_task', '결정 필요(--needs-decision)의 물음이 비어 있습니다.');
      const ex = db.get("SELECT id FROM inbox WHERE task_id = ? AND kind = 'plan_decision' AND status = 'pending'", taskId);
      if (ex) throw new IrisError('decision_pending', `이미 답을 기다리는 결정이 있습니다(${ex.id}). 작업 화면의 내 차례(CLI: iris inbox)에서 먼저 처리하세요.`, 409);
      set.status_reason = planDecisionReason(q);
      changed.push('결정 필요');
    }
    setTaskFields(db, taskId, set);
    if (patch.needs_decision !== undefined) inbox_id = addPlanDecision(db, getTask(db, taskId), patch.needs_decision.trim(), actor, ask);
    emit(db, { type: 'task.edited', actor, task_id: taskId, project_id: t.project_id, message: `${t.status === 'planned' ? '예정 작업' : '작업'} 고침: ${changed.join(' · ')}`, data: { fields: changed, ...(inbox_id ? { inbox_id } : {}) } });
    return { task: getTask(db, taskId), inbox_id };
  });
}

/**
 * 예정 작업을 "완료"로 닫는다 — 엔진 밖(에이전트 세션 · 사람)에서 끝낸 일을 취소가 아니라 완료로 남기는 길이다.
 * 지시서가 없으므로 검증 · 반영 단계는 없다. 결과 메모를 주면 예정 메모를 그것으로 바꾼다. 답을 기다리는 결정이 있으면 거절한다.
 */
export function finishPlannedTask(db: Db, taskId: string, note: string | undefined, actor: string): Row {
  return db.tx(() => {
    const t = getTask(db, taskId);
    if (t.status !== 'planned') throw new IrisError('bad_state', `예정 상태의 작업만 완료로 닫을 수 있습니다(지금: ${statusKo(t.status)}). 대기열로 넘긴 작업의 완료는 검증 · 검토 · 반영이 정합니다.`, 409);
    const pend = db.get("SELECT id FROM inbox WHERE task_id = ? AND status = 'pending'", taskId);
    if (pend) throw new IrisError('decision_pending', `답을 기다리는 결정이 있습니다(${pend.id}). 작업 화면의 내 차례(CLI: iris inbox)에서 먼저 정한 뒤 닫으세요.`, 409);
    const result = note?.trim() ?? '';
    const who = knownActor(actor) ? actorLabel(actor) : actor;
    transition(db, taskId, {
      status: 'done', actor, from: ['planned'],
      reason: `엔진 밖에서 끝냄 — ${who}가 닫음${result ? `: ${clipOneLine(result, 200)}` : ''}`,
      ...(result ? { flags: { plan_note: result } } : {}),
    });
    return getTask(db, taskId);
  });
}

export interface ReadyInput {
  body?: string;
  brief?: string | null;
  title?: string;
  profile?: string | null;
  model?: string | null;
  priority?: number;
  after?: string | string[] | null;
  then_briefs?: string | null;
  then_project?: string | null;
  then_model?: string | null;
  then_max?: number | null;
  fixes_baseline?: boolean;
  no_common?: boolean;
  no_split?: boolean;
  /** 고칠 영역(TaskInput.touches와 같다). 주지 않으면 예정 작업에 있던 것 그대로, none이면 지움. */
  touches?: string | string[] | null;
}

/** 예정 작업에 지시서(본문 또는 지시문 파일)를 붙여 대기열(queued)로 넘긴다. 대기 중 결정이 남아 있으면 거절한다. */
export function readyTask(db: Db, taskId: string, input: ReadyInput, actor: string): Row {
  return db.tx(() => {
    const t = getTask(db, taskId);
    if (t.status !== 'planned') throw new IrisError('bad_state', `예정 상태의 작업만 대기열로 넘길 수 있습니다(지금: ${statusKo(t.status)}).`, 409);
    const pend = db.get("SELECT id FROM inbox WHERE task_id = ? AND status = 'pending'", taskId);
    if (pend) throw new IrisError('decision_pending', `답을 기다리는 결정이 있습니다(${pend.id}). 작업 화면의 내 차례(CLI: iris inbox)에서 먼저 정한 뒤 넘기세요.`, 409);
    const project = db.get('SELECT * FROM projects WHERE id = ?', t.project_id)!;
    const briefPath = checkRepoPath(input.brief ?? null, '작업 지시문');
    const body = input.body?.trim() ? input.body : '';
    if (!briefPath && !body) throw new IrisError('bad_task', '지시서 본문(--body) 또는 지시문 파일(--brief)이 필요합니다.');
    if (briefPath && body) throw new IrisError('bad_task', '지시문 파일(--brief)과 본문(--body)은 함께 줄 수 없습니다 — 본문은 시작할 때 그 파일에서 읽습니다.');
    if (briefPath && project.kind !== 'git') throw new IrisError('bad_task', '지시문 파일(--brief)은 git 프로젝트에서만 씁니다 — 기준 브랜치의 글을 읽기 때문입니다.');
    const set: Row = { body, brief_path: briefPath, brief_project_id: null };
    const touches = input.touches === undefined ? undefined : parseTouches(input.touches);
    if (touches && project.kind !== 'git') throw new IrisError('bad_task', '고칠 영역(--touches)은 git 프로젝트에서만 씁니다 — 같은 저장소의 작업끼리 견주기 때문입니다.');
    if (input.title !== undefined) {
      if (!input.title.trim()) throw new IrisError('bad_task', '작업 제목이 비어 있습니다.');
      assertOneLineTitle(input.title);
      set.title = input.title.trim();
    }
    if (input.profile) {
      const profile = resolveRef(db, 'profiles', input.profile, '프로필');
      assertWorkerProfile(project, profile);
      set.profile_id = profile.id;
    }
    if (input.model !== undefined) set.model = input.model || null;
    if (input.priority !== undefined) set.priority = input.priority;
    let thenBriefs: (ThenBriefs & { auto?: boolean }) | null = null;
    if (input.then_briefs) {
      if (t.chain_parent) throw new IrisError('bad_task', '이어 올려진 작업은 또 지시문을 이어 올리지 못합니다(한 단계까지만).');
      if (project.kind !== 'git') throw new IrisError('bad_task', '지시문 이어 올리기(--then-briefs)는 git 프로젝트에서만 씁니다 — 기준 브랜치에서 찾기 때문입니다.');
      thenBriefs = checkThenBriefs(db, input.then_briefs, { project: input.then_project, model: input.then_model, max: input.then_max });
    } else if (input.then_project || input.then_model || input.then_max) throw new IrisError('bad_task', '--then-project · --then-model · --then-max는 --then-briefs와 함께 씁니다.');
    if (!thenBriefs && project.split === 'auto' && project.kind === 'git' && t.kind === 'change' && !briefPath && !t.chain_parent && !input.no_split) {
      thenBriefs = { ...checkThenBriefs(db, splitGlob(taskId), { model: input.model !== undefined ? input.model || null : t.model ?? null }), auto: true };
    }
    set.then_briefs = thenBriefs ? JSON.stringify(thenBriefs) : null;
    set.chain_state = thenBriefs ? 'pending' : null;
    if (input.after !== undefined) {
      const refs = parseAfter(input.after);
      if (refs.some((r) => r.id === taskId)) throw new IrisError('bad_after', '작업이 자기 자신을 기다릴 수 없습니다.');
      db.run('DELETE FROM task_deps WHERE task_id = ?', taskId);
      insertDeps(db, taskId, refs);
    }
    const flags: Row = { planned: false };
    if (input.fixes_baseline) flags.baseline_expected = true;
    if (input.no_common) flags.no_common = true;
    if (touches !== undefined) Object.assign(flags, touches ? touchesFlags(touches) : { touches: null, touches_from: 'user' });
    const extra = [briefPath ? `지시문 ${briefPath}` : null, thenBriefs ? (thenBriefs.auto ? `크면 ${thenBriefs.glob}로 나눠 이어 올림` : `반영되면 ${thenBriefs.glob} 이어 올림`) : null].filter(Boolean).join(' · ');
    transition(db, taskId, { status: 'queued', stage: 'work', reason: `예정에서 대기열로 — ${actorLabel(actor)}가 넘김${extra ? ` · ${extra}` : ''}`, actor, from: ['planned'], set, flags });
    return getTask(db, taskId);
  });
}

/** 사람(--touches · API · 웹)이 준 고칠 영역을 flags에 싣는 꼴. 지시서의 touches: 줄보다 먼저다(order.ts loadBrief). */
function touchesFlags(touches: string[]): Row {
  return { touches, touches_from: 'user' };
}

/** 나누기(split=auto)로 작업자가 쓸 지시서의 글롭. 저장소 뿌리 기준. */
export const SPLIT_DIR = 'docs/tasks/split';
export function splitGlob(taskId: string): string {
  return `${SPLIT_DIR}/${taskId}-*.md`;
}

/** 이 프로젝트의 작업자가 될 수 있는 프로필인지(작업 만들기 · 확인함에서 작업자 바꾸기가 같은 검사를 탄다). */
export function assertWorkerProfile(project: Row, profile: Row): void {
  if (project.reviewer_profile_id && project.reviewer_profile_id === profile.id)
    throw new IrisError('not_independent', `프로필 "${profile.name}"은(는) 이 프로젝트의 리뷰어라서 작업자가 될 수 없습니다(자기 리뷰 금지).`);
  if (project.supervisor_profile_id && project.supervisor_profile_id === profile.id)
    throw new IrisError('not_independent', `프로필 "${profile.name}"은(는) 이 프로젝트의 감독이라서 작업자가 될 수 없습니다(자기 일을 감독하지 않게).`);
}

export interface Transition {
  status: TaskStatus;
  stage?: Stage;
  reason: string;
  actor: string;
  /** 현재 상태가 이 중 하나일 때만 바꾼다(CAS). */
  from?: TaskStatus[];
  set?: Row;
  flags?: Row;
  /** 사용자가 손으로 한 취소(사용자 결정 — 사용자 이름표 · 사용자 말 옮김). 예약이 만든 작업의 연속 실패 수에 세지 않는다(schedules.ts noteScheduleTaskOutcome). */
  userCancel?: boolean;
}

/** 모든 작업 상태 전이는 여기로만 한다. 사유 없이는 저장하지 않고, 이벤트로 남긴다(X2·X4). */
export function transition(db: Db, taskId: string, tr: Transition): boolean {
  if (!tr.reason?.trim()) throw new IrisError('reason_required', '상태를 바꾸려면 사유가 필요합니다.');
  return db.tx(() => {
    const t = getTask(db, taskId);
    if (tr.from && !tr.from.includes(t.status)) return false;
    const stage = tr.stage ?? t.stage;
    const cols: Row = { ...(tr.set ?? {}), status: tr.status, stage, status_reason: tr.reason, updated_at: now() };
    // 시도 횟수를 0으로 되돌리는 길(확인함의 "다시 시도" · "다시 작업", 작업 다시 실행 등)은 모두 여기를 지난다 — 종류별 셈도 함께 0으로.
    const resetKinds = tr.set?.attempt === 0 && t.flags?.attempt_kinds ? { attempt_kinds: null } : null;
    if (tr.flags || resetKinds) cols.flags = JSON.stringify({ ...t.flags, ...(tr.flags ?? {}), ...(resetKinds ?? {}) });
    // 끝난 작업에는 세움 표시(src/core/task-pause.ts)를 남기지 않는다. 세움 횟수(pause_seq)는 그대로 둔다.
    if (tr.status === 'done' || tr.status === 'cancelled') {
      cols.finished_at = now();
      cols.pause = null;
    } else cols.finished_at = null;
    if (tr.status !== 'waiting') cols.wait_until = cols.wait_until ?? null;
    // 검증 단계에 새로 들어온 시각: 같은 저장소의 검증 차례(먼저 온 작업이 먼저)를 정한다. 검증 단계 안에서 대기열 ↔ 실행을 오갈 때는 그대로 둔다.
    if (stage === 'verify' && (tr.status === 'queued' || tr.status === 'running') && !(t.stage === 'verify' && (t.status === 'queued' || t.status === 'running'))) cols.verify_since = now();
    const keys = Object.keys(cols);
    db.run(`UPDATE tasks SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => cols[k]), taskId);
    emit(db, {
      type: 'task.status', actor: tr.actor, task_id: taskId, project_id: t.project_id,
      message: `${t.status}/${t.stage} → ${tr.status}/${stage}: ${tr.reason}`,
      data: { from: { status: t.status, stage: t.stage }, to: { status: tr.status, stage }, reason: tr.reason },
    });
    // 취소된 작업에서만 나온 교훈은 끈다(지우지 않는다). 다른 작업에서 되풀이된 교훈은 남는다.
    if (tr.status === 'cancelled' && t.status !== 'cancelled') retireCancelledTaskLessons(db, tr.actor, taskId);
    // 예약이 만든 작업이 끝나는 전이(done · cancelled로 들어감)만 예약의 연속 실패 수에 반영한다. 확인 대기(needs_user)는 끝이 아니라 세지 않는다.
    if (t.schedule_id && (tr.status === 'done' || tr.status === 'cancelled') && t.status !== 'done' && t.status !== 'cancelled') noteScheduleTaskOutcome(db, t, tr.status, tr.actor, tr.reason, { userCancel: tr.userCancel });
    return true;
  });
}

export function setTaskFields(db: Db, taskId: string, set: Row): void {
  const keys = Object.keys(set);
  if (!keys.length) return;
  db.run(`UPDATE tasks SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...keys.map((k) => set[k]), now(), taskId);
}

export interface TaskFilter {
  status?: string;
  project?: string;
  open?: boolean;
  limit?: number;
}

export function listTasks(db: Db, f: TaskFilter = {}): Row[] {
  const where: string[] = [];
  const params: any[] = [];
  if (f.status) {
    where.push('t.status = ?');
    params.push(f.status);
  }
  if (f.open) where.push("t.status NOT IN ('done','cancelled')");
  if (f.project) {
    where.push('t.project_id = ?');
    params.push(resolveRef(db, 'projects', f.project, '프로젝트').id);
  }
  const rows = db.all(
    `SELECT t.*, p.name AS project_name, pr.name AS profile_name,
       (SELECT count(*) FROM inbox i WHERE i.task_id = t.id AND i.status = 'pending') AS pending_inbox,
       (SELECT r.activity FROM runs r WHERE r.task_id = t.id AND r.status = 'running' ORDER BY r.started_at DESC LIMIT 1) AS run_activity,
       (SELECT r.activity_at FROM runs r WHERE r.task_id = t.id AND r.status = 'running' ORDER BY r.started_at DESC LIMIT 1) AS run_activity_at,
       (SELECT r.steps FROM runs r WHERE r.task_id = t.id AND r.status = 'running' ORDER BY r.started_at DESC LIMIT 1) AS run_steps
     FROM tasks t JOIN projects p ON p.id = t.project_id JOIN profiles pr ON pr.id = t.profile_id
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY t.created_at DESC LIMIT ?`,
    ...params, Math.min(f.limit ?? 300, 2000),
  );
  // 뿌리 원인(blocker)은 목록 전체에 대해 한 번 읽어 계산한다(작업마다 조회하지 않는다).
  return withBlockers(db, withOrder(db, rows.map(inflateTask)));
}

export function taskDetail(db: Db, id: string): Row {
  const t = getTask(db, id);
  const project = db.get('SELECT id, name, kind, base_branch, merge_policy, verify, protected FROM projects WHERE id = ?', t.project_id)!;
  const accounts = new Map(db.all('SELECT id, name FROM accounts').map((a) => [a.id, a.name]));
  const profiles = new Map(db.all('SELECT id, name FROM profiles').map((p) => [p.id, p.name]));
  const own = getSettings(db).inbox_owner;
  const inbox = db.all('SELECT * FROM inbox WHERE task_id = ? ORDER BY created_at', id).map((i) => viewInbox(db, inflateInbox(i, own)));
  // 작업자가 한 실행에서 전체 시험을 두 번 이상 돌렸다는 알림(engine noteFullTestRepeat) — 실행마다 한 줄.
  const fullTest = new Map<string, string>();
  for (const e of db.all("SELECT message, data FROM events WHERE task_id = ? AND type = 'run.full_test_repeat' ORDER BY id", id)) {
    const runId = parseJson<Row>(e.data, {}).run_id;
    if (runId) fullTest.set(String(runId), e.message);
  }
  return {
    ...t,
    project: { ...project, verify: parseJson(project.verify, []), protected: parseJson(project.protected, []) },
    profile: db.get('SELECT id, name, runner, model FROM profiles WHERE id = ?', t.profile_id),
    runs: db.all('SELECT * FROM runs WHERE task_id = ? ORDER BY started_at', id).map((r) => ({
      ...r,
      full_test_note: fullTest.get(r.id) ?? null,
      account_requested_name: accounts.get(r.account_requested) ?? null,
      account_used_name: accounts.get(r.account_used) ?? null,
      long_note: longRunNote(r),
      profile_name: profiles.get(r.profile_id) ?? null,
    })),
    evidence: db.all('SELECT * FROM evidence WHERE task_id = ? ORDER BY created_at', id),
    findings: db.all('SELECT * FROM findings WHERE task_id = ? ORDER BY round, created_at', id),
    comments: db.all('SELECT * FROM comments WHERE task_id = ? ORDER BY created_at', id).map(withNoteAuthor),
    // 다음 작업 실행의 지시문에 실릴 것: 확인함에서 적은 사용자 결정 · 에이전트 의견(feedback 안) + 아직 전달되지 않은 추가 지시(코멘트, 줄마다 글쓴이).
    next_run: {
      decisions: pendingDecisions(t.feedback),
      agent_notes: pendingAgentNotes(t.feedback),
      supervisor_notes: pendingSupervisorNotes(t.feedback),
      comments: db.all('SELECT * FROM comments WHERE task_id = ? AND consumed_at IS NULL ORDER BY created_at', id).map(withNoteAuthor),
    },
    // 검토 지시문의 "사용자가 정한 것" 절: 마지막 검토에 실린 수(증거)와 다음 검토에 실릴 수.
    review_decisions: reviewDecisionsDetail(db, id),
    // 이 작업의 프로젝트에서 최근 7일 흔들린 시험(다시 돌려 통과한 검증)과 횟수.
    flaky_tests: flakyStats(db, { project_id: t.project_id }).map(({ name, count, tasks }) => ({ name, count, this_task: tasks.includes(id) })),
    inbox,
    pending_inbox: inbox.filter((i: Row) => i.status === 'pending').length,
    events: db.all('SELECT * FROM events WHERE task_id = ? ORDER BY id', id).map((e) => ({ ...e, data: parseJson(e.data, {}) })),
    ...orderDetail(db, t),
    // 고칠 영역(src/core/overlap.ts): 사람이 준 것(user) 또는 지시서의 touches: 줄(brief).
    touches: Array.isArray(t.flags.touches) ? t.flags.touches : [],
    touches_from: Array.isArray(t.flags.touches) ? (t.flags.touches_from ?? 'user') : null,
    // 지금 서 있는 까닭(끝난 작업은 null)과 상태별 누적 시간 — 사건 기록에서 계산한다(src/core/blockers.ts).
    blocker: rootBlocker(db, id),
    times: taskTimeline(db, id),
  };
}

/** 코멘트 행에 글쓴이 종류(user | agent | other)를 붙인다(보여 주기용 — 저장하지 않는다). */
function withNoteAuthor(c: Row): Row {
  return { ...c, note_author: noteAuthor(c.author, c.body) };
}

function reviewDecisionsDetail(db: Db, id: string): Row {
  const next = reviewDecisionsInfo(db, id);
  const last = db.get("SELECT note, created_at FROM evidence WHERE task_id = ? AND kind = 'decisions' ORDER BY created_at DESC LIMIT 1", id);
  const loaded = last ? Number(/(\d+)건을 실음/.exec(last.note ?? '')?.[1] ?? 0) : null;
  const lastReview = db.get("SELECT started_at FROM runs WHERE task_id = ? AND stage = 'review' ORDER BY started_at DESC LIMIT 1", id);
  // 마지막 검토 실행에 실린 결정 수(실린 것이 없었으면 0, 검토가 아직 없으면 null).
  const atLast = lastReview ? (last && last.created_at >= lastReview.started_at ? loaded : 0) : null;
  return { loaded: atLast, next: next.count, dropped: next.dropped, total: next.total };
}

export function addComment(db: Db, taskId: string, body: string, actor: string): Row {
  const t = getTask(db, taskId);
  if (!body?.trim()) throw new IrisError('bad_comment', '코멘트가 비어 있습니다.');
  if (t.status === 'done' || t.status === 'cancelled') throw new IrisError('task_closed', '끝난 작업에는 지시를 더할 수 없습니다. 새 작업을 만드세요.', 409);
  if (t.status === 'planned') throw new IrisError('bad_state', `예정 작업에는 추가 지시를 남기지 않습니다. 메모를 고치려면 iris task edit ${t.id} --note <글>, 지시서를 붙여 대기열로 넘기려면 iris task ready ${t.id} --body <글>|@파일 (또는 --brief <파일>).`, 409);
  const id = newId('c');
  db.run('INSERT INTO comments (id, task_id, author, body, created_at) VALUES (?,?,?,?,?)', id, taskId, actor, body.trim(), now());
  emit(db, { type: 'task.comment', actor, task_id: taskId, project_id: t.project_id, message: `코멘트: ${body.trim().slice(0, 80)}`, data: {} });
  return db.get('SELECT * FROM comments WHERE id = ?', id)!;
}

/** yolo로 풀려서 함께 닫힌 요청에 표시를 남긴다(inbox.resolved_yolo). */
function markYolo(db: Db, ids: string[]): void {
  for (const id of ids) db.run('UPDATE inbox SET resolved_yolo = 1 WHERE id = ?', id);
}

const CANCEL_STAGE_KO: Record<string, string> = { work: '작업', verify: '검증', review: '리뷰', merge: '반영' };

/** 실행 중인 작업이 지금 무엇을 하는지 한 줄(취소 확인에 보인다): 단계 · 실행이 시작된 지 몇 분 · 도구 호출 수 · 작업자 프로필. */
export function runningCancelText(db: Db, taskId: string): string {
  const t = getTask(db, taskId);
  const run = db.get("SELECT r.started_at, r.steps, p.name AS profile FROM runs r LEFT JOIN profiles p ON p.id = r.profile_id WHERE r.task_id = ? AND r.status = 'running' ORDER BY r.started_at DESC LIMIT 1", taskId);
  const since = run?.started_at ?? t.updated_at;
  const minutes = Math.max(0, Math.floor((Date.now() - since) / 60_000));
  const parts = [`${CANCEL_STAGE_KO[t.stage] ?? t.stage} 단계`, `${run ? '실행이 시작된 지' : '이 단계에 들어온 지'} ${minutes}분`];
  if (run) parts.push(`도구 호출 ${run.steps ?? 0}번`, `작업자 ${run.profile ?? '알 수 없음'}`);
  return `${t.title} (${t.id}) — ${parts.join(' · ')}`;
}

/**
 * 작업을 취소한다. 실행 중(running)인 작업은 호출자가 사용자 확인을 받았을 때(`confirmed`)만 취소한다 — 아니면 needs_confirm(409).
 * 확인을 받는 쪽은 부르는 길이 맡는다(CLI --yes, HTTP 본문 confirm: true, 웹 확인 대화상자). `howToConfirm`은 거절 글 끝에 붙일 그 길의 안내.
 * 엔진 안의 취소(확인함의 "작업 취소" 선택지, 앞 작업이 취소된 뒤의 "이 작업도 취소")는 이 함수를 거치지 않는다 — 사용자가 고르는 단계가 이미 있다.
 */
export function cancelTask(db: Db, taskId: string, reason: string, actor: string, opts: { confirmed?: boolean; howToConfirm?: string; userCancel?: boolean } = {}): void {
  // 상태 확인과 취소를 한 트랜잭션(BEGIN IMMEDIATE — 다른 쓰기가 끼어들지 못한다)에서 한다.
  // 밖에서 읽고 안에서 취소하면, 그 사이 엔진(다른 프로세스)이 대기열 작업을 실행 중으로 바꿔 확인 없이 실행 중인 작업이 취소될 수 있다.
  db.tx(() => {
    const t = getTask(db, taskId);
    if (t.status === 'done' || t.status === 'cancelled') throw new IrisError('task_closed', `이미 끝난 작업입니다(${t.status}).`, 409);
    // 대기 요청을 함께 닫는다 — 사용자 몫이 걸려 있으면 사용자만 취소한다(에이전트 이름표로는 거절). 확인을 받았어도 이 거절은 그대로다.
    const yolo = assertMayCloseTaskAsks(db, taskId, actor, '취소');
    if (t.status === 'running' && opts.confirmed !== true)
      throw new IrisError('needs_confirm', `실행 중인 작업입니다: ${runningCancelText(db, taskId)}. 취소하면 그때까지의 작업자 실행이 버려집니다 — 확인 없이 취소하지 않았습니다.${opts.howToConfirm ? ` ${opts.howToConfirm}` : ''}`, 409);
    // 사용자 손 취소: 처리자가 사용자 이름표(inboxResolver의 'user')이고 yolo로 풀린 것이 아님. 사유 글의 머리("[에이전트]" 등)로는 가르지 않는다 —
    // 사용자가 손으로 한 취소가 글 모양 때문에 실패로 세어지지 않게. 확인함 처리에서 부르면 그 처리의 판정(옮긴 사용자 말 포함)을 넘겨받는다.
    const userCancel = opts.userCancel ?? (!yolo.length && inboxResolver(actor, null)?.resolver === 'user');
    transition(db, taskId, { status: 'cancelled', reason: reason || (yolo.length ? `${inboxResolver(actor, null, true)!.label}가 취소함` : inboxResolver(actor, null)?.resolver === 'agent' ? '에이전트가 취소함' : '사용자가 취소함'), actor, userCancel });
    db.run("UPDATE inbox SET status='resolved', resolution='task_cancelled', resolved_by=?, resolved_at=? WHERE task_id=? AND status='pending'", actor, now(), taskId);
    markYolo(db, yolo);
  });
}

/** 확인 대기·취소 상태의 작업을 처음 단계부터 다시 돌린다. */
export function retryTask(db: Db, taskId: string, note: string | undefined, actor: string): void {
  const t = getTask(db, taskId);
  if (t.status !== 'needs_user' && t.status !== 'cancelled') throw new IrisError('bad_state', `다시 실행할 수 없는 상태입니다(${t.status}). 확인 대기·취소 상태에서만 됩니다.`, 409);
  if (t.status === 'cancelled' && t.merged_sha) throw new IrisError('bad_state', '이미 반영된 작업입니다.', 409);
  if (t.status === 'cancelled' && t.flags?.planned) throw new IrisError('bad_state', '예정 상태에서 취소된 작업은 지시서가 없어 다시 실행할 수 없습니다. 새 작업으로 올리세요.', 409);
  // 대기 요청을 함께 닫는다 — 사용자 몫이 걸려 있으면 사용자만 다시 실행한다(에이전트 이름표로는 메모가 있어도 거절).
  const yolo = assertMayCloseTaskAsks(db, taskId, actor, '다시 실행');
  // 검토자가 "정할 일"로 세운 요청이 걸려 있으면, 정한 것(메모) 없이 다시 실행해 그 요청을 닫을 수 없다(확인함의 "한 번 더 고치기"와 같은 규칙).
  if (!note?.trim()) {
    const ask = db.all("SELECT * FROM inbox WHERE task_id = ? AND status = 'pending'", taskId).find(isReviewDecisionAsk);
    if (ask) throw new IrisError('bad_choice', `검토자가 정할 일로 표시한 요청(${ask.id})이 답을 기다립니다 — 정한 것 없이 처음부터 다시 실행할 수 없습니다. 정한 것을 메모(--note)에 적어 다시 실행하거나 작업 화면의 내 차례(CLI: iris inbox)에서 처리하세요.`);
  }
  db.tx(() => {
    db.run("UPDATE inbox SET status='resolved', resolution='retry', resolved_by=?, resolved_at=? WHERE task_id=? AND status='pending'", actor, now(), taskId);
    markYolo(db, yolo);
    if (t.status === 'cancelled') restoreCancelledTaskLessons(db, taskId, actor);
    // 에이전트가 적은 메모는 에이전트 머리를 붙여 넣는다(사용자 결정으로 읽히지 않게). 사용자 메모는 지금처럼 그대로.
    // yolo로 사용자 몫 요청을 함께 닫은 다시 실행이면 처리자가 누구든(감독 · Iris 안의 에이전트 포함) 에이전트 의견이다.
    const agentNote = note && (yolo.length || noteAuthor(actor, note) === 'agent') ? decisionText(note) : null;
    const feedback = agentNote ? `${AGENT_NOTE_HEAD}${agentNote}` : note ?? t.feedback;
    const who = yolo.length ? `${inboxResolver(actor, null, true)!.label}가 다시 실행` : knownActor(actor) ? `${actorLabel(actor)}가 다시 실행` : `다시 실행 (${actor})`;
    transition(db, taskId, { status: 'queued', stage: 'work', reason: `${who}${note ? `: ${note}` : ''}`, actor, set: { attempt: 0, review_round: 0, feedback } });
  });
}

// ───────────────────────── 실행·증거·지적 ─────────────────────────

export function startRun(db: Db, r: { task_id: string; stage: string; attempt: number; profile_id?: string | null; account_requested?: string | null; account_used?: string | null; model?: string | null; log_path?: string | null }): string {
  const id = newId('run');
  db.run(
    'INSERT INTO runs (id, task_id, stage, attempt, profile_id, account_requested, account_used, model, status, log_path, started_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    id, r.task_id, r.stage, r.attempt, r.profile_id ?? null, r.account_requested ?? null, r.account_used ?? null, r.model ?? null, 'running', r.log_path ?? null, now(),
  );
  return id;
}

export function finishRun(db: Db, runId: string, r: { status: 'ok' | 'failed' | 'interrupted' | 'cancelled'; exit_code?: number | null; failure_class?: string | null; summary?: string | null; cost_usd?: number | null; model?: string | null; usage?: { input: number; cacheWrite: number; cacheRead: number; output: number } | null }): void {
  const u = r.usage ?? null;
  db.run(
    'UPDATE runs SET status=?, exit_code=?, failure_class=?, summary=?, cost_usd=?, model=coalesce(?, model), tokens_in=?, tokens_cache_write=?, tokens_cache_read=?, tokens_out=?, ended_at=? WHERE id=?',
    r.status, r.exit_code ?? null, r.failure_class ?? null, r.summary ?? null, r.cost_usd ?? null, r.model ?? null,
    u ? Math.round(u.input) : null, u ? Math.round(u.cacheWrite) : null, u ? Math.round(u.cacheRead) : null, u ? Math.round(u.output) : null, now(), runId,
  );
}

/** 실행 중인 실행이 지금 무엇을 하는지 남긴다(보여 주기용). */
export function noteRunProgress(db: Db, runId: string, p: { activity: string | null; activity_at: number; steps: number; model?: string | null }): void {
  db.run('UPDATE runs SET activity=?, activity_at=?, steps=?, model=coalesce(?, model) WHERE id=?', p.activity, p.activity_at, p.steps, p.model ?? null, runId);
}

export function addEvidence(db: Db, e: { task_id: string | null; project_id: string; session_id?: string | null; kind: string; command: string; cwd?: string | null; revision?: string | null; exit_code?: number | null; passed: boolean; output_sha256?: string | null; output_path?: string | null; note?: string | null; duration_ms?: number | null }): string {
  const id = newId('ev');
  db.run(
    'INSERT INTO evidence (id, task_id, project_id, session_id, kind, command, cwd, revision, exit_code, passed, output_sha256, output_path, note, duration_ms, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id, e.task_id, e.project_id, e.session_id ?? null, e.kind, e.command, e.cwd ?? null, e.revision ?? null, e.exit_code ?? null, e.passed ? 1 : 0, e.output_sha256 ?? null, e.output_path ?? null, e.note ?? null, e.duration_ms ?? null, now(),
  );
  return id;
}

export function openBlockingFindings(db: Db, taskId: string): Row[] {
  return db.all("SELECT * FROM findings WHERE task_id = ? AND severity = 'blocking' AND status = 'open' ORDER BY round, created_at", taskId);
}

// ───────────────────────── 확인함(인박스) ─────────────────────────

export interface InboxOption {
  id: string;
  label: string;
  /** 선택하면 무엇이 일어나는지 미리 보여 준다. */
  effect: string;
  /** 이 선택지에서 메모가 무엇으로 쓰이는지. 없으면 종류 · 선택지로 정한 기본 안내(optionNote)를 붙인다. */
  note?: string;
  /** 메모가 비어 있으면 처리되지 않는 선택지. */
  note_required?: boolean;
}

const NOTE_WORKER = '메모는 작업자에게 결정으로 전달됩니다("사용자 결정"으로 다음 작업 지시문의 피드백 맨 앞에 실림).';
const NOTE_RECORD_TASK = '메모는 기록에만 남습니다(작업 상태 사유 · 처리 기록). 작업자에게는 전달되지 않습니다.';

/** 선택지 설명(effect) 끝에 붙는 메모의 행방. 작업 단계로 보내는 선택지만 메모를 작업자에게 넘긴다(resolveInbox). */
const EFFECT_FORWARDED = '메모는 작업자에게 결정으로 전달됩니다.';
const EFFECT_RECORD_ONLY = '메모는 기록에만 남습니다.';
export { DECISION_HEAD, AGENT_NOTE_HEAD, RELAYED_DECISION_HEAD };

/** 이 (종류, 선택지)가 작업자를 다시 돌려 메모를 지시로 넘기는지. 작업의 지금 단계(config_error의 "다시 시도")에 따라 다르다. */
export function forwardsNote(kind: string, choice: string, taskStage?: string): boolean {
  return rerunStage(kind, choice, taskStage) === 'work';
}

/** 메모를 결정 한 덩어리로: 앞뒤 공백을 걷고, 빈 줄은 한 줄 바꿈으로 줄인다(피드백 안에서 덩어리 경계가 빈 줄이다). */
function decisionText(note: string | undefined | null): string | null {
  const m = note?.trim();
  return m ? m.replace(/\n[ \t]*(?:\n[ \t]*)+/g, '\n') : null;
}

/** 결정을 기존 피드백 앞에 둔다(결정이 지적보다 먼저 읽히게). head: 사용자 결정 또는 감독 메모의 머리. */
function withDecision(feedback: string | null | undefined, decision: string | null, head = DECISION_HEAD): string | null {
  return [decision ? `${head}${decision}` : null, feedback].filter(Boolean).join('\n\n') || null;
}

/** 감독이 스스로 돌려보낼 때 붙인 메모의 머리("감독 메모(프로필): "). 사용자 결정과 구분해 싣는다. */
export const SUPERVISOR_HEAD_RE = /^감독 메모\([^)\n]*\): /;
const supervisorHead = (actor: string) => `감독 메모(${actor.replace(/^supervisor:/, '').replace(/[()\n]/g, '')}): `;

/** 작업 피드백 가운데 감독 메모들(다음 작업 실행에 실릴 것). */
export function pendingSupervisorNotes(feedback: string | null | undefined): string[] {
  if (!feedback) return [];
  return feedback.split('\n\n').filter((p) => SUPERVISOR_HEAD_RE.test(p));
}

/**
 * 작업 피드백 가운데 사용자 결정들(다음 작업 실행에 실릴 것). 예전 "사용자 결정: [운영자]…" · "사용자 결정: [에이전트]…"는 에이전트 것이라 빠진다.
 * 사용자가 직접 정한 것은 머리를 뗀 본문, 에이전트가 옮긴 사용자 말은 머리(RELAYED_DECISION_HEAD)를 남긴 채 — "에이전트가 옮김"이 보이게.
 */
export function pendingDecisions(feedback: string | null | undefined): string[] {
  if (!feedback) return [];
  return feedback.split('\n\n').flatMap((p) => (p.startsWith(RELAYED_DECISION_HEAD) ? [p] : p.startsWith(DECISION_HEAD) && agentNoteChunk(p) === null ? [p.slice(DECISION_HEAD.length)] : []));
}

/** 작업 피드백 가운데 에이전트 의견들(다음 작업 실행에 실릴 것, 머리를 뗀 본문). 예전 "사용자 결정: [운영자]…" · "사용자 결정: [에이전트]…"도 여기다. */
export function pendingAgentNotes(feedback: string | null | undefined): string[] {
  if (!feedback) return [];
  return feedback.split('\n\n').map(agentNoteChunk).filter((x): x is string => x !== null);
}
const NOTE_UNUSED = '메모는 쓰이지 않습니다(처리 기록에만 남습니다).';

/** 선택지에 메모 안내가 적혀 있지 않을 때(예전 요청 포함) 실제 처리 코드가 메모를 어떻게 쓰는지에 맞춘 기본 안내. */
export function optionNote(kind: string, id: string, taskBound: boolean): { note: string; note_required?: boolean } {
  const k = `${kind}:${id}`;
  if (id === 'rework' || k === 'attempts_exhausted:retry' || k === 'baseline_broken:fix' || k === 'verify_timeout:fix' || k === 'review_limit:another_round') return { note: NOTE_WORKER };
  switch (k) {
    case 'lesson_guard:guard': return { note: GUARD_NOTE, note_required: true };
    case 'lesson_guard:guard_task': case 'flaky_test:fix_task': return { note: GUARD_TASK_NOTE };
    case 'task_proposal:approve': return { note: '만들어질 작업 본문에 추가 지시로 붙습니다(작업자에게 가는 지시).' };
    case 'schedule_proposal:approve': return { note: 'cron 식을 적으면 제안된 주기 대신 그것을 씁니다(예: 0 9 * * 1). 비우면 제안된 주기.' };
    case 'user_question:answer': return { note: '에이전트에게 전할 답(필수).', note_required: true };
    case 'plan_decision:answer': return { note: '결정 내용(필수).', note_required: true };
    case 'tool_approval:deny': return { note: '거부 이유로 에이전트에게 함께 전합니다.' };
    case 'mail_letter:reply': return { note: '비서에게 보낼 답장 내용(필수).', note_required: true };
    case 'mail_send:approve': return { note: '편지 끝에 덧붙습니다.' };
    case 'calendar_write:reject': case 'email_send:reject': return { note: '거절 사유로 기록됩니다.' };
    case 'run_quiet:restart': return { note: '작업 단계 실행이면 다음 작업자 실행에 전달됩니다. 검증 · 검토 단계면 처리 기록에만 남습니다.' };
  }
  return { note: taskBound ? NOTE_RECORD_TASK : NOTE_UNUSED };
}
export const GUARD_NOTE = '검증 명령(필수). 프로젝트 폴더에서 실행되고, 실패하면 작업이 통과하지 못합니다.';
export const GUARD_TASK_NOTE = '만들어질 작업에 추가 지시로 붙습니다(선택).';

/** 검토자가 "[정해야 함]"으로 세운 확인 요청의 제목. 엔진이 이 글로 만들고, 요청 행만으로 "정할 일"을 가른다. */
export const REVIEW_DECISION_TITLE = '검토자가 정할 일을 표시함';
/** 리뷰 상한의 일반 요청과 같은 종류(review_limit)라 제목으로 가른다 — 웹 · Discord · 목록과 처리 코드가 같은 판정을 쓴다. */
export function isReviewDecisionAsk(item: Row): boolean {
  return item.kind === 'review_limit' && item.title === REVIEW_DECISION_TITLE;
}

/**
 * 요청 행을 펼친다. owner · owner_reason: 누구 몫인지(user | agent | notice)와 까닭 한 줄(src/core/inbox-owner.ts).
 * overrides는 설정 inbox_owner — db가 있는 곳은 getSettings(db).inbox_owner를 넘긴다(없으면 기본 표대로).
 */
export function inflateInbox(i: Row, overrides?: Record<string, OwnerOverride>): Row {
  const own = inboxOwner(i as Pick<Row, 'kind' | 'title'>, overrides);
  const decision = isReviewDecisionAsk(i);
  // "정할 일"의 "한 번 더 고치기"는 메모 필수 — 저장된 값 뒤에 얹어 예전 요청에도 붙는다.
  const options = parseJson<InboxOption[]>(i.options, []).map((o) => ({ ...optionNote(i.kind, o.id, Boolean(i.task_id)), ...o, ...(decision && o.id === 'another_round' ? { note_required: true } : {}) }));
  // 처리자(resolver · resolver_label): actor와 옮긴 사용자 말(relayed_words)로만 정한다. 대기 중이면 null.
  // resolved_yolo: yolo 모드로 풀려서 닫혔는가(true면 이름표에 "(yolo)").
  const yolo = i.status !== 'pending' && Boolean(i.resolved_yolo);
  const r = i.status === 'pending' ? null : inboxResolver(i.resolved_by, i.relayed_words, yolo);
  return { ...i, options, owner: own.owner, owner_reason: own.reason, resolved_yolo: yolo, note_author: i.resolved_note ? noteAuthor(i.resolved_by, i.resolved_note) : null, resolver: r?.resolver ?? null, resolver_label: r?.label ?? null, payload: parseJson<Row | null>(i.payload, null), outcome: i.outcome ?? null, outcome_refs: parseJson<Row | null>(i.outcome_refs ?? null, null), advice: parseJson<Row | null>(i.advice ?? null, null) };
}

/** "방금 처리한 것": 이만큼 안에 처리했고 치우지 않은 것, 최대 RECENT_LIMIT개. */
export const RECENT_MS = 24 * 3600_000;
export const RECENT_LIMIT = 20;

/**
 * 확인 요청 목록. status: pending(기본) | resolved | all | recent(방금 처리한 것 — 최근 24시간 · 치우지 않은 것 · 최대 20개, 처리한 시각 순).
 * yolo: true면 yolo 모드로 풀려서 처리된 것(resolved_yolo)만.
 * 요청마다 머리(origin) · 선택지별 이어서 하는 쪽(next) · 지금 작업 상태(task_now)를 붙인다(inbox-view.ts).
 */
/**
 * before: 다음 쪽 읽기 — 그 요청(만든 때 · id)보다 앞에 만든 것만(만든 때 순 목록에서만, "recent"에는 쓰지 않는다).
 * 웹 화면의 알림이 끊긴 동안 한 쪽보다 많이 생긴 새 요청을 빠짐없이 읽을 때 쓴다(web/src/webNotify.ts pendingPagePath).
 * id: 그 요청 하나만(상태 조건은 그대로). 웹 화면의 알림을 누른 요청이 작업 화면의 첫 쪽 밖에 있을 때 그것만 읽는다(webNotify.ts focusLookupPath).
 */
export function listInbox(db: Db, opts: { status?: string; limit?: number; yolo?: boolean; before?: { created_at: number; id: string }; id?: string } = {}): Row[] {
  const status = opts.status ?? 'pending';
  const recent = status === 'recent';
  const base = recent ? "i.status = 'resolved' AND i.dismissed_at IS NULL AND i.resolved_at >= ?" : status === 'all' ? '' : 'i.status = ?';
  const before = !recent && opts.before ? opts.before : null;
  // yolo: yolo로 풀려서 처리된 것만.
  const conds = [base, opts.yolo ? 'i.resolved_yolo = 1' : '', before ? '(i.created_at < ? OR (i.created_at = ? AND i.id < ?))' : '', opts.id ? 'i.id = ?' : ''].filter(Boolean);
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const rows = db.all(
    `SELECT i.*, t.title AS task_title, p.name AS project_name, s.title AS session_title FROM inbox i
     LEFT JOIN tasks t ON t.id = i.task_id LEFT JOIN projects p ON p.id = i.project_id LEFT JOIN sessions s ON s.id = i.session_id
     ${where} ORDER BY ${recent ? 'i.resolved_at DESC' : 'i.created_at DESC, i.id DESC'} LIMIT ?`,
    ...(recent ? [now() - RECENT_MS] : status === 'all' ? [] : [status]), ...(before ? [before.created_at, before.created_at, before.id] : []), ...(opts.id ? [opts.id] : []),
    recent ? Math.min(opts.limit ?? RECENT_LIMIT, RECENT_LIMIT) : opts.limit ?? 200,
  );
  const own = getSettings(db).inbox_owner;
  return rows.map((r) => withTaskNow(db, inflateInbox(r, own)));
}

/**
 * 요청에 읽을 때의 값을 붙인다: 묶인 작업(또는 고른 결과로 만들어진 작업)의 "지금" 상태(task_now, 없으면 null),
 * 어디서 온 것인가(origin), 선택지마다 고르면 누가 이어서 하나(options[].next). 저장해 둔 글이 아니다.
 */
export function withTaskNow(db: Db, i: Row): Row {
  return viewInbox(db, i);
}

/** "방금 처리한 것"에서 치운다. 처리됨 목록에는 남는다. */
export function dismissInbox(db: Db, inboxId: string, actor: string): Row {
  const item = db.get('SELECT * FROM inbox WHERE id = ?', inboxId);
  if (!item) throw new IrisError('not_found', `확인 요청을 찾을 수 없습니다: ${inboxId}`, 404);
  if (item.status !== 'resolved') throw new IrisError('bad_state', '아직 처리하지 않은 요청은 치울 수 없습니다. 먼저 고르세요.', 409);
  if (!item.dismissed_at) {
    db.run('UPDATE inbox SET dismissed_at = ? WHERE id = ?', now(), inboxId);
    emit(db, { type: 'inbox.dismissed', actor, task_id: item.task_id, project_id: item.project_id, message: `처리한 확인 요청을 치움: ${item.title}`, data: { inbox_id: inboxId } });
  }
  return withTaskNow(db, inflateInbox(db.get('SELECT * FROM inbox WHERE id = ?', inboxId)!, getSettings(db).inbox_owner));
}

const INBOX_RECOMMEND_WHY_MAX = 300;

/**
 * 대기 중인 확인 요청에 추천 하나(그 요청의 선택지 id)와 까닭 한 줄을 붙인다. choice가 null이면 지운다.
 * 추천은 표시일 뿐이다: 요청을 닫지 않고, 감독 의견(advice) 자리 · 감독 자동 적용(supervise.ts autoDecision)과 따로다.
 * 닫는 것이 아니므로 사용자 몫 요청에도 붙인다(닫는 규칙은 resolveInbox 그대로). 저장은 payload.recommend 한 자리 —
 * 화면 자료는 viewInbox의 recommends(에이전트 추천 · 감독 의견 · 결정 요청의 추천을 모은 것)로 낸다.
 */
export function recommendInbox(db: Db, inboxId: string, choice: string | null, why: string | null | undefined, actor: string): Row {
  return db.tx(() => {
    const item = db.get('SELECT * FROM inbox WHERE id = ?', inboxId);
    if (!item) throw new IrisError('not_found', `확인 요청을 찾을 수 없습니다: ${inboxId}`, 404);
    if (item.status !== 'pending') throw new IrisError('already_resolved', '이미 처리된 확인 요청에는 추천을 붙이지 않습니다.', 409);
    const payload: Row = parseJson<Row | null>(item.payload, null) ?? {};
    let message: string;
    if (choice === null) {
      if (!payload.recommend) return withTaskNow(db, inflateInbox(item, getSettings(db).inbox_owner));
      delete payload.recommend;
      message = `추천 지움: ${item.title}`;
    } else {
      const options = parseJson<InboxOption[]>(item.options, []);
      const opt = options.find((o) => o.id === choice);
      if (!opt) throw new IrisError('bad_choice', `이 요청의 선택지가 아닙니다: ${clipOneLine(String(choice), 40)} — 고를 수 있는 것: ${options.map((o) => o.id).join(', ')}`);
      const w = String(why ?? '').replace(/\s+/g, ' ').trim();
      if (!w) throw new IrisError('bad_args', '추천 까닭(--why)을 한 줄로 주세요.');
      if (w.length > INBOX_RECOMMEND_WHY_MAX) throw new IrisError('bad_args', `추천 까닭은 ${INBOX_RECOMMEND_WHY_MAX}자 안으로 주세요.`);
      payload.recommend = { choice, why: w, by: recommendAuthor(actor), actor, at: now() };
      message = `추천: ${item.title} → ${opt.label}`;
    }
    db.run('UPDATE inbox SET payload = ? WHERE id = ?', Object.keys(payload).length ? JSON.stringify(payload) : null, inboxId);
    emit(db, { type: 'inbox.recommended', actor, task_id: item.task_id, project_id: item.project_id, message, data: { inbox_id: inboxId, choice } });
    return withTaskNow(db, inflateInbox(db.get('SELECT * FROM inbox WHERE id = ?', inboxId)!, getSettings(db).inbox_owner));
  });
}

/** 처리할 때 함께 줄 수 있는 것: 작업자를 바꿔 다시 맡기기(사용자 조작으로만 — 화면 · CLI · API). */
export interface ResolveOptions {
  /** 이어서 일할 작업자 프로필(이름 또는 id). 주지 않으면 지금 그대로. */
  profile?: string | null;
  /** 모델. 빈 값이면 프로필(실행기) 기본. 프로필만 바꾸고 모델을 주지 않으면 그 프로필의 모델로 돈다. */
  model?: string | null;
  /** 에이전트(ext-agent:cli)가 사용자 말을 옮겨 처리할 때 그 원문(CLI --on-behalf). inbox.relayed_words에 남는다. 서버 API는 받지 않는다. */
  relayed_words?: string | null;
  /** 결정 요청(plan_decision)의 "결정 답하기"에서 고른 선택지 번호(1부터). 그 이름 · 고르면 글이 결정 내용(메모)이 되고, 준 메모는 그 뒤에 붙는다. */
  pick?: number | string | null;
}

/** 작업자 바꾸기 요청을 검사한다. 바꿀 것이 없으면 null. 거절은 예외(같은 트랜잭션이라 요청은 대기로 남는다). */
function workerChange(db: Db, item: Row, choice: string, ro: ResolveOptions): { profile: Row; model: string | null; project: Row } | null {
  const hasProfile = typeof ro.profile === 'string' && ro.profile.trim() !== '';
  const hasModel = ro.model !== undefined;
  if (!hasProfile && !hasModel) return null;
  const task = item.task_id ? db.get('SELECT * FROM tasks WHERE id = ?', item.task_id) : null;
  if (!workerChangeable(item.kind, choice, Boolean(task), task?.stage)) throw new IrisError('bad_choice', `이 선택지(${choice})는 작업자가 다시 도는 선택지가 아니라 작업자 · 모델을 바꿀 수 없습니다.`);
  // item은 DB에서 막 읽은 행이라 payload가 JSON 글이다 — 파싱해서 읽는다(effects.ts가 새 작업을 만들 때 쓰는 값과 같게).
  const payload: Row = parseJson<Row | null>(item.payload, null) ?? {};
  const newTask = makesTask(item.kind, choice);
  const projectId = newTask ? (item.kind === 'task_proposal' ? (payload.project_id ?? item.project_id) : item.project_id) : task?.project_id;
  const project = projectId ? db.get('SELECT * FROM projects WHERE id = ?', projectId) : null;
  if (!project) throw new IrisError('not_found', '프로젝트를 찾을 수 없습니다.', 404);
  const current = task?.profile_id ?? null;
  // 바꾸지 않을 때의 기본: 작업의 지금 프로필 → (작업 제안이면) 제안된 프로필 → 프로젝트 기본 프로필.
  const fallback = current ?? (newTask && item.kind === 'task_proposal' && payload.profile ? String(payload.profile) : null) ?? project.default_profile_id ?? null;
  const profile = hasProfile ? resolveRef(db, 'profiles', String(ro.profile).trim(), '프로필') : fallback ? resolveRef(db, 'profiles', fallback, '프로필') : null;
  if (!profile) throw new IrisError('no_assignee', '맡을 프로필이 없습니다. 프로필을 골라 주세요.');
  assertWorkerProfile(project, profile);
  const model = hasModel ? (String(ro.model ?? '').trim() || null) : profile.id === current ? (task?.model ?? null) : null;
  return { profile, model, project };
}

/** 확인 요청을 만든다. 같은 dedupe_key의 대기 항목이 있으면 새로 만들지 않는다. */
export function addInbox(db: Db, i: { kind: string; task_id?: string | null; project_id?: string | null; account_id?: string | null; session_id?: string | null; payload?: Row | null; title: string; body?: string; options: InboxOption[]; dedupe_key?: string | null }, actor: string): string | null {
  if (i.dedupe_key && db.get("SELECT 1 FROM inbox WHERE dedupe_key = ? AND status = 'pending'", i.dedupe_key)) return null;
  const id = newId('ibx');
  db.run(
    'INSERT INTO inbox (id, kind, task_id, project_id, account_id, session_id, payload, title, body, options, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    id, i.kind, i.task_id ?? null, i.project_id ?? null, i.account_id ?? null, i.session_id ?? null, i.payload ? JSON.stringify(i.payload) : null, i.title, i.body ?? '', JSON.stringify(i.options), i.dedupe_key ?? null, now(),
  );
  emit(db, { type: 'inbox.added', actor, task_id: i.task_id ?? null, project_id: i.project_id ?? null, message: `확인 요청: ${i.title}`, data: { inbox_id: id, kind: i.kind, session_id: i.session_id ?? null } });
  return id;
}

/** 작업을 확인 대기로 넘기고 확인 요청을 만든다. 응답이 없으면 만료가 아니라 대기로 남는다(H-30). */
export function askUser(db: Db, task: Row, ask: { kind: string; title: string; body: string; options: InboxOption[]; reason: string }, actor = 'engine'): void {
  // 선택지마다 메모가 어디로 가는지를 설명 끝에 적는다 — resolveInbox가 실제로 하는 일과 같은 판단(forwardsNote)으로.
  const options = ask.options.map((o) => {
    const fwd = forwardsNote(ask.kind, o.id, task.stage);
    return { ...o, effect: `${o.effect.trim()} ${fwd ? EFFECT_FORWARDED : EFFECT_RECORD_ONLY}`, ...(fwd && !o.note ? { note: NOTE_WORKER } : {}) };
  });
  db.tx(() => {
    transition(db, task.id, { status: 'needs_user', reason: ask.reason, actor });
    addInbox(db, { kind: ask.kind, task_id: task.id, project_id: task.project_id, title: ask.title, body: ask.body, options, dedupe_key: `${ask.kind}:${task.id}` }, actor);
  });
}

/** 고른 뒤 실제로 일어난 일. 처리 코드가 한 일에서 만들고, 요청에 저장해 화면 · CLI · Discord가 같은 줄을 보인다. */
export interface InboxOutcome {
  text: string;
  refs?: { task_id?: string; project_id?: string; lesson_id?: string };
}

/**
 * 확인 요청에 답한다. 답의 효과는 작업 상태 전이로만 나타나고, 실제 실행은 엔진이 큐에서 꺼내 한다.
 * 그래서 일어난 일(outcome)을 같은 트랜잭션에서 그 요청에 적는다 — 처리가 예외로 실패하면 답도 결과 줄도 남지 않는다.
 */
export function resolveInbox(db: Db, inboxId: string, choice: string, note: string | undefined, actor: string, ro: ResolveOptions = {}): Row {
  return db.tx(() => {
    const item = db.get('SELECT * FROM inbox WHERE id = ?', inboxId);
    if (!item) throw new IrisError('not_found', `확인 요청을 찾을 수 없습니다: ${inboxId}`, 404);
    if (item.status !== 'pending') throw new IrisError('already_resolved', '이미 처리된 확인 요청입니다.', 409);
    const options = parseJson<InboxOption[]>(item.options, []);
    const opt = options.find((o) => o.id === choice);
    if (item.kind === 'user_question' && choice === 'answer' && !note?.trim()) throw new IrisError('bad_choice', '답을 메모(--note)에 적어 주세요.');
    if (!opt) throw new IrisError('bad_choice', `선택지는 ${options.map((o) => o.id).join(' | ')} 중 하나여야 합니다.`);
    const relayed = typeof ro.relayed_words === 'string' ? checkRelayedWords(ro.relayed_words) : null;
    if (relayed !== null && actor !== AGENT_NOTE_ACTOR) throw new IrisError('bad_args', '사용자 말 옮김은 에이전트 처리(ext-agent:cli)에만 남깁니다.');
    // 사용자 몫(inbox-owner.ts)은 사용자 또는 사용자 말 옮김만 닫는다.
    // yolo가 켜져 있으면 작업에 묶인 사용자 몫 요청(YOLO_EXEMPT 밖)은 풀린다 — 그렇게 닫으면 기록에 yolo로 남긴다.
    const yolo = assertMayResolve(db, item, actor, relayed);
    // 선택지로 답하기: 새 처리 길이 아니라 "결정 답하기 + 메모"와 같은 길 — 고른 선택지 글로 메모를 만든다.
    if (ro.pick !== undefined && ro.pick !== null && ro.pick !== '') {
      if (item.kind !== 'plan_decision' || choice !== 'answer') throw new IrisError('bad_choice', '선택지 번호(--pick)는 결정 요청의 "결정 답하기"(answer)에서만 씁니다.');
      note = pickNote(parseJson<Row | null>(item.payload, null)?.decision ?? null, ro.pick, note);
    }
    if (item.kind === 'plan_decision' && choice === 'answer' && !note?.trim() && relayed === null) throw new IrisError('bad_choice', '결정 내용을 메모(--note)에 적어 주세요.');
    if (isReviewDecisionAsk(item) && choice === 'another_round' && !note?.trim() && relayed === null) throw new IrisError('bad_choice', '정한 것을 메모(--note)에 적어 주세요 — 검토자가 정할 일로 표시한 요청은 정한 것 없이 다시 고치게 할 수 없습니다.');
    const change = workerChange(db, item, choice, ro);
    db.run("UPDATE inbox SET status='resolved', resolution=?, resolved_note=?, resolved_by=?, resolved_at=?, relayed_words=?, resolved_yolo=? WHERE id=?", choice, note ?? null, actor, now(), relayed, yolo ? 1 : 0, inboxId);
    const by = inboxResolver(actor, relayed, yolo)!;
    // "취소"를 고른 것이 사용자 손 취소인가: 사용자 말 옮김(사용자 결정), 또는 yolo가 아닌 사용자 처리자(inboxResolver의 'user'). 감독 · 에이전트 · yolo는 아니다.
    // 메모 글의 머리("[에이전트]" 등)로는 가르지 않는다 — 처리자가 사용자면 메모 모양과 관계없이 사용자가 닫은 것이다.
    const userCancel = relayed !== null || (!yolo && by.resolver === 'user');
    emit(db, { type: 'inbox.resolved', actor, task_id: item.task_id, project_id: item.project_id, message: `확인 처리: ${item.title} → ${opt.label}${note ? ` (${note})` : ''} · 처리: ${by.label}`, data: { inbox_id: inboxId, kind: item.kind, choice, by: by.resolver, ...(relayed !== null ? { relayed_words: relayed } : {}), ...(yolo ? { yolo: true } : {}) } });

    const done = (o: InboxOutcome | null): Row => {
      if (o) db.run('UPDATE inbox SET outcome = ?, outcome_refs = ? WHERE id = ?', o.text.slice(0, 500), o.refs ? JSON.stringify(o.refs) : null, inboxId);
      return withTaskNow(db, inflateInbox(db.get('SELECT * FROM inbox WHERE id = ?', inboxId)!, getSettings(db).inbox_owner));
    };

    if (item.kind === 'account_auth' && item.account_id) {
      if (choice === 'relogged') clearAccountState(db, item.account_id, null, `사용자가 재로그인을 확인함${note ? `: ${note}` : ''}`, actor);
      return done({ text: choice === 'relogged' ? '계정의 인증 막힘을 풀었음 — 이 계정을 기다리던 작업이 다시 배정될 수 있음' : '그대로 둠 — 계정 상태는 바뀐 것 없음' });
    }
    const eff = applyInboxEffect(db, { ...inflateInbox(item), relayed_words: relayed }, choice, note, actor, change ? { profile: change.profile.id, model: change.model } : undefined);
    if (eff) return done(eff);
    if (item.kind === 'chain_empty' && item.task_id && (choice === 'rescan' || choice === 'skip')) {
      // 묶음 처리는 작업 단계로 보내지 않는다 — 메모는 기록에만 남는다.
      const o = resolveChainEmpty(db, item.task_id, choice, actor);
      return done(decisionText(note) ? { ...o, text: `${o.text} · 메모는 기록에만` } : o);
    }
    const side = sessionOutcome(item, choice, note);
    if (!item.task_id) return done(side);

    const t = getTask(db, item.task_id);
    const refs = { task_id: t.id };
    if (item.kind === 'plan_decision') {
      if (t.status !== 'planned') return done({ text: `작업이 예정 상태가 아니어서(지금: ${statusKo(t.status)}) 작업 상태는 바꾸지 않음`, refs });
      if (choice === 'answer') {
        setTaskFields(db, t.id, { status_reason: `결정 완료 (${by.label}): ${clipOneLine(note?.trim() || relayed || '', 80)}` });
        return done({ text: '결정을 기록함 — 작업은 예정 상태로 남음(지시서가 준비되면 대기열로 올림)', refs });
      }
      if (choice === 'cancel') {
        const why = relayed !== null
          ? `사용자 결정 — 에이전트가 옮김(${opt.label}): ${quoted(relayed)}${note ? ` · 에이전트 메모: ${note}` : ''}`
          : `${yolo ? `에이전트 의견 — yolo(${by.label})` : noteAuthor(actor, note) === 'agent' ? '에이전트 의견' : '사용자 결정'}(${opt.label})${note ? `: ${note}` : ''}`;
        transition(db, t.id, { status: 'cancelled', reason: why, actor, userCancel });
        return done({ text: '예정 작업을 취소함', refs });
      }
      throw new IrisError('bad_choice', `이 확인 요청(${item.kind})에서 처리할 수 없는 선택입니다: ${choice}`);
    }
    // 조용한 실행(src/core/quiet-run.ts)의 항목은 작업이 running인 채로 선다. 실행이 이미 끝났거나 바뀌었으면 고른 것을 무시하고 항목만 닫는다.
    const quiet = item.kind === 'run_quiet';
    const gone = quiet ? quietRunGone(db, parseJson<Row>(item.payload, {}), t) : null;
    if (gone) {
      if (change) throw new IrisError('bad_state', `조용하던 실행이 이미 끝났거나 바뀌어(${gone}) 작업자를 바꿔 다시 맡길 수 없습니다.`, 409);
      return done({ text: `실행이 이미 끝났거나 바뀌어 아무것도 하지 않음 — ${gone}`, refs });
    }
    if (!quiet && t.status !== 'needs_user') {
      if (change) throw new IrisError('bad_state', `작업이 확인 대기가 아니어서(지금: ${t.status}) 작업자를 바꿔 다시 맡길 수 없습니다.`, 409);
      return done(side ?? { text: `작업이 확인 대기가 아니어서(지금: ${t.status}) 작업 상태는 바꾸지 않음`, refs });
    }
    // 감독이 스스로 적용한 것(actor supervisor:<프로필>)은 사용자 결정이 아니라 감독 결정 · 감독 메모로 남긴다.
    const bySupervisor = actor.startsWith('supervisor:');
    // 에이전트(ext-agent:cli, 또는 예전처럼 "[운영자]" · "[에이전트]"로 시작하는 메모)가 고른 것은 사용자 결정이 아니라 에이전트 의견으로 남긴다.
    // yolo로 풀려서 닫은 것도(감독 밖의 처리자 — Iris 안의 agent: 포함) 에이전트 의견이다.
    const byAgentNote = (yolo && !bySupervisor) || noteAuthor(actor, note) === 'agent';
    // 에이전트가 사용자 말을 옮겨 처리했으면 그 원문은 사용자 결정(에이전트가 옮김)으로, 에이전트 메모는 따로 에이전트 의견으로 남긴다.
    const why = relayed !== null
      ? `사용자 결정 — 에이전트가 옮김(${opt.label}): ${quoted(relayed)}${note ? ` · 에이전트 메모: ${note}` : ''}`
      : `${bySupervisor ? `감독 결정(${actor}${yolo ? ' · yolo' : ''})` : byAgentNote ? (yolo ? `에이전트 의견 — yolo(${by.label})` : '에이전트 의견') : '사용자 결정'}(${opt.label})${note ? `: ${note}` : ''}`;
    // 작업 단계로 보내는 선택지는 모두 여기서 메모를 "사용자 결정"으로 피드백 맨 앞에 붙인다(선택지마다 따로 붙이지 않는다 —
    // 새 선택지가 메모를 버리지 않게). 그 밖의 선택지에서 메모는 상태 사유 · 처리 기록에만 남는다.
    const decision = decisionText(note);
    let forwarded = false;
    const go = (stage: Stage, extra: Partial<Transition> = {}) => {
      let set = extra.set;
      if (stage === 'work' && (decision || relayed !== null)) {
        // 덩어리 차례: 옮긴 사용자 말 → 메모(에이전트 의견 등) → 기존 피드백.
        let fb = set && 'feedback' in set ? set.feedback : t.feedback;
        if (decision) fb = withDecision(fb, decision, bySupervisor ? supervisorHead(actor) : byAgentNote ? AGENT_NOTE_HEAD : DECISION_HEAD);
        if (relayed !== null) fb = withDecision(fb, quoted(relayed), RELAYED_DECISION_HEAD);
        set = { ...set, feedback: fb };
        forwarded = true;
      }
      transition(db, t.id, { status: 'queued', stage, reason: why, actor, ...extra, ...(set ? { set } : {}) });
    };
    let text: string;

    if (choice === 'cancel' && quiet) {
      // 실행 중인 작업의 취소: iris cancel과 같은 검사(사용자 몫 요청이 걸려 있으면 사용자만)와 결과(남은 대기 요청도 닫음). 확인함에서 고른 것이 확인이다.
      cancelTask(db, t.id, why, actor, { confirmed: true, userCancel });
      text = '실행을 멈추고 작업을 취소함';
    } else if (choice === 'cancel') {
      transition(db, t.id, { status: 'cancelled', reason: why, actor, userCancel });
      text = '작업을 취소함';
    } else if (quiet && choice === 'wait') {
      text = '계속 기다림 — 이 항목만 닫고 실행은 그대로 둠(또 조용해지면 되풀이 간격 뒤에 다시 엶)';
    } else if (quiet && choice === 'restart') {
      // 상태를 running에서 바꾸면 엔진이 다음 틱에 그 실행을 멈춘다(abort). 시도 횟수는 세지 않는다 — 작업자의 실패가 아니라 고른 것이다.
      // 검증이면 작업자 없이 검증만, 검증 차례를 다시 선다(확인함의 "검증만 다시"와 같다).
      const stage = t.stage as Stage;
      go(stage, stage === 'verify' ? { set: { verify_since: now() } } : {});
      text = stage === 'verify' ? '검증 명령을 멈추고 작업자 실행 없이 검증 단계로 다시 보냄(검증 차례를 다시 섬)' : `실행을 멈추고 같은 단계(${STAGE_KO[stage] ?? stage})로 다시 보냄 — 시도 횟수는 그대로`;
    } else if (choice === 'rework') {
      // 사용자의 말을 다음 시도의 피드백으로 넘긴다.
      go('work', { set: { attempt: 0 } });
      text = '작업을 작업자에게 되돌림 — 시도 횟수 0부터';
    } else if (item.kind === 'attempts_exhausted' && choice === 'retry') {
      go('work', { set: { attempt: 0 } });
      text = '작업을 작업자에게 되돌림 — 시도 횟수 0부터';
    } else if (item.kind === 'protected_paths' && choice === 'approve') {
      // 엔진이 물을 때 적어 둔 파일별 내용(protected_pending)을 승인한 내용(protected_ok)으로 옮긴다.
      // 확인 대기 동안에는 작업자가 돌지 않으므로 물을 때의 내용이 곧 승인하는 내용이다.
      // 이 방식 전에 선 확인 요청(protected_pending 없음)이면 protected_ok를 만들지 않는다 — 그래야 엔진이 이전 방식(protected_ok_sha)으로 판정한다.
      const pending: Record<string, string | null> = t.flags.protected_pending ?? {};
      const n = Object.keys(pending).length;
      go('verify', { flags: { protected_ok_sha: t.head_sha, ...(n ? { protected_ok: { ...(t.flags.protected_ok ?? {}), ...pending } } : {}), protected_pending: null } });
      text = `보호 경로 변경을 받아들임(${n ? `파일 ${n}개 · ` : ''}커밋 ${String(t.head_sha ?? '').slice(0, 8) || '-'}) — 검증 단계로 보냄`;
    } else if (item.kind === 'baseline_broken' && choice === 'override') {
      // 엔진이 물을 때 적어 둔 기준 실패 피드백은 지운다 — 넘어가기로 했으니 반영 승인 화면 등에 남지 않게(다시 실패하면 다시 적힌다).
      go('verify', { flags: { baseline_override: true }, set: { feedback: null } });
      text = '기준에서도 실패하는 검증은 넘어가기로 기록 — 검증 단계로 보냄';
    } else if (item.kind === 'baseline_broken' && choice === 'fix') {
      go('work', { flags: { baseline_expected: true } });
      text = '작업을 작업자에게 되돌림 — 이 실패를 고치는 것이 목표로 표시';
    } else if (item.kind === 'baseline_broken' && choice === 'reverify') {
      // 작업자 실행 없이 검증 단계로 돌아간다. 기준이 앞서 갔으면 검증 단계가 작업 브랜치를 그 위로 다시 올린다.
      go('verify', { set: { feedback: null } });
      text = '작업자 실행 없이 검증 단계로 다시 보냄';
    } else if (item.kind === 'verify_timeout' && choice === 'reverify') {
      go('verify', { flags: { verify_timeout_count: 0 }, set: { feedback: null } });
      text = '작업자 실행 없이 검증 단계로 다시 보냄 — 시간 초과 횟수 0부터';
    } else if (item.kind === 'verify_timeout' && choice === 'fix') {
      // 엔진이 물을 때 적어 둔 실패 피드백(시도 실패 때와 같은 글)을 붙여 작업자에게 되돌리고, 시도 실패로 센다.
      // 시간 초과 횟수는 커밋마다 센다 — 작업자가 새 커밋을 만들면 엔진이 0부터 센다.
      go('work', { set: { attempt: t.attempt + 1 }, flags: { attempt_kinds: bumpAttemptKind(t.flags, 'verify_failed') } });
      text = `작업을 작업자에게 되돌림 — 시도 실패로 셈(${t.attempt + 1}번째)`;
    } else if (item.kind === 'review_limit' && choice === 'approve') {
      go('merge', { flags: { review_overridden: true, ...(t.flags.review_decision ? { review_decision: null } : {}) } });
      text = '남은 결함을 받아들이고(리뷰를 넘겼다고 기록) 반영 단계로 보냄';
    } else if (item.kind === 'review_limit' && choice === 'another_round') {
      // 검토자가 "[정해야 함]"을 표시했든 아니든 메모는 결정으로 작업자에게 간다(go). 표시는 여기서 내린다.
      go('work', { set: { review_round: 0 }, ...(t.flags.review_decision ? { flags: { review_decision: null } } : {}) });
      text = '작업을 작업자에게 되돌림 — 리뷰 회차 0부터';
    } else if (item.kind === 'review_unparsable' && choice === 'retry') {
      go('review', { flags: { review_parse_failures: 0 } });
      text = '리뷰 단계로 다시 보냄';
    } else if (item.kind === 'review_unparsable' && choice === 'skip') {
      go('merge', { flags: { review_overridden: true } });
      text = '리뷰를 건너뛴 것으로 기록하고 반영 단계로 보냄';
    } else if (item.kind === 'merge_approval' && choice === 'approve') {
      go('merge', { flags: { merge_approved_sha: t.head_sha } });
      text = `커밋 ${String(t.head_sha ?? '').slice(0, 8) || '-'}의 반영을 승인함 — 반영 단계로 보냄`;
    } else if (item.kind === 'merge_blocked' && choice === 'retry') {
      go('merge');
      text = '반영 단계로 다시 보냄';
    } else if (item.kind === 'after_cancelled' && choice === 'start') {
      const waived = waiveCancelledDeps(db, t.id, actor);
      go('work');
      text = `취소된 앞 작업 ${waived.join(', ') || '-'}을(를) 빼고 대기열에 올림${db.get('SELECT 1 FROM task_deps WHERE task_id = ? AND waived_at IS NULL', t.id) ? ' — 남은 앞 작업은 계속 기다림' : ''}`;
    } else if (item.kind === 'brief_missing' && choice === 'retry') {
      go('work');
      text = '지시문 파일을 기준 브랜치에서 다시 읽도록 대기열에 올림';
    } else if (item.kind === 'config_error' && choice === 'retry') {
      go(t.stage as Stage);
      text = `같은 단계(${STAGE_KO[t.stage as Stage] ?? t.stage})로 다시 보냄`;
    } else {
      throw new IrisError('bad_choice', `이 확인 요청(${item.kind})에서 처리할 수 없는 선택입니다: ${choice}`);
    }
    if (relayed !== null) text += forwarded ? ' · 옮긴 사용자 말을 결정으로 전달' : ' · 옮긴 사용자 말은 기록에만';
    if (decision) text += forwarded ? (bySupervisor ? ' · 감독 메모를 작업자에게 전달' : byAgentNote ? ' · 에이전트 의견을 작업자에게 전달' : ' · 메모를 결정으로 전달') : ' · 메모는 기록에만';
    if (isReviewDecisionAsk(item) && choice === 'another_round' && byAgentNote && relayed === null) text += ' · 검토자는 사용자가 정한 것만 결정으로 받습니다 — 이 에이전트 의견만으로는 정할 일이 닫히지 않을 수 있습니다';
    if (change) text += reassignWorker(db, t, change.profile, change.model, actor, { inboxId });
    return done({ text, refs });
  });
}

/**
 * 작업의 작업자 · 모델을 바꾼다(다음 실행부터). 바뀐 것이 없으면 빈 글. 결과 줄에 붙일 글을 돌려준다.
 * via: 사건 글 끝에 붙일 부른 곳(기본 "확인 요청에서"). inboxId: 확인 요청에서 부를 때 그 id(사건 data에 남는다). set: 같은 UPDATE에 함께 쓸 칸.
 */
export function reassignWorker(db: Db, t: Row, profile: Row, model: string | null, actor: string, o: { inboxId?: string | null; via?: string; set?: Row } = {}): string {
  if (profile.id === t.profile_id && (model ?? null) === (t.model ?? null)) return '';
  const before = db.get('SELECT name FROM profiles WHERE id = ?', t.profile_id)?.name ?? t.profile_id;
  setTaskFields(db, t.id, { ...(o.set ?? {}), profile_id: profile.id, model });
  const what = `작업자를 ${before}${t.model ? `(${t.model})` : ''} → ${profile.name}(${model ?? (profile.model ? `프로필 모델 ${profile.model}` : '실행기 기본 모델')})로 바꿈`;
  emit(db, {
    type: 'task.reassigned', actor, task_id: t.id, project_id: t.project_id, message: `${what} — ${o.via ?? '확인 요청에서'}`,
    data: { ...(o.inboxId ? { inbox_id: o.inboxId } : {}), ...(o.via ? { via: o.via } : {}), from: { profile_id: t.profile_id, model: t.model ?? null }, to: { profile_id: profile.id, model } },
  });
  return ` · ${what}`;
}

const STAGE_KO: Record<Stage, string> = { work: '작업', verify: '검증', review: '리뷰', merge: '반영' };

/** 대화(세션)에 묶인 요청: 답은 기다리던 대화가 읽어 간다. 여기서는 그 사실만 적는다. */
function sessionOutcome(item: Row, choice: string, note: string | undefined): InboxOutcome | null {
  if (item.kind === 'tool_approval') {
    if (choice === 'allow') return { text: '이 호출을 한 번 허용함 — 기다리던 대화가 이어서 실행' };
    if (choice === 'allow_always') return { text: '이 세션에서 같은 종류의 동작을 계속 허용함 — 기다리던 대화가 이어서 실행' };
    if (choice === 'deny') return { text: `거부함 — 실행하지 않고 에이전트에게 알림${note?.trim() ? '(메모도 함께)' : ''}` };
  }
  if (item.kind === 'user_question') return { text: '답을 기다리던 대화의 에이전트에게 전함' };
  if (item.kind === 'calendar_login' || item.kind === 'mail_login') return { text: '알림을 닫음 — 다시 로그인하거나 비밀값을 다시 넣기 전까지 이 계정은 동기화하지 않음' };
  if (item.kind === 'worker_env_login') return { text: '알림을 닫음 — 계정 상태는 바뀐 것 없음. 고친 뒤 `iris doctor --live`로 다시 확인' };
  if (item.kind === 'morning_brief' || item.kind === 'calendar_conflict') return { text: '알림을 닫음 — 다른 일은 일어나지 않음' };
  return null;
}

// ───────────────────────── 학습(계층) ─────────────────────────

export const LESSON_SCOPES = ['global', 'profile', 'project', 'project_profile'] as const;

export interface LessonInput {
  scope: string;
  profile?: string | null;
  project?: string | null;
  text: string;
  source: string;
  status?: string;
  /** rule(지켜야 할 규칙) | fact(환경·구조에 대한 사실) | pitfall(겪은 실패와 피하는 법) */
  kind?: string;
  /** 언제 적용되는가. 비우면 본문으로 찾는다. */
  cue?: string;
  /** 근거: 어느 실행에서 무슨 일이 있었나. 비어 있으면 화면에 "근거 없음"으로 보인다. */
  evidence?: string;
  /** 기대 효과: 이 교훈이 있으면 무엇이 달라져야 하나. 사후 판정의 기준이다. */
  expected?: string;
  session_id?: string | null;
  task_id?: string | null;
}

export const LESSON_KINDS = ['rule', 'fact', 'pitfall'] as const;

export function addLesson(db: Db, l: LessonInput, actor: string): Row | null {
  if (!LESSON_SCOPES.includes(l.scope as any)) throw new IrisError('bad_scope', `범위는 ${LESSON_SCOPES.join(' | ')} 중 하나여야 합니다.`);
  if (!l.text?.trim()) throw new IrisError('bad_lesson', '내용이 비어 있습니다.');
  const needProfile = l.scope === 'profile' || l.scope === 'project_profile';
  const needProject = l.scope === 'project' || l.scope === 'project_profile';
  if (needProfile && !l.profile) throw new IrisError('bad_lesson', `${l.scope} 범위에는 프로필이 필요합니다.`);
  if (needProject && !l.project) throw new IrisError('bad_lesson', `${l.scope} 범위에는 프로젝트가 필요합니다.`);
  const profileId = needProfile ? resolveRef(db, 'profiles', l.profile!, '프로필').id : null;
  const projectId = needProject ? resolveRef(db, 'projects', l.project!, '프로젝트').id : null;
  const text = l.text.trim();
  const dup = db.get('SELECT 1 FROM lessons WHERE scope = ? AND profile_id IS ? AND project_id IS ? AND text = ?', l.scope, profileId, projectId, text);
  if (dup) return null;
  const kind = LESSON_KINDS.includes(l.kind as any) ? l.kind! : 'rule';
  const id = newId('les');
  db.run(
    'INSERT INTO lessons (id, scope, profile_id, project_id, text, source, status, kind, cue, evidence, expected, origin_session_id, origin_task_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id, l.scope, profileId, projectId, text, l.source, l.status ?? 'active', kind, (l.cue ?? '').trim(), (l.evidence ?? '').trim(), (l.expected ?? '').trim(), l.session_id ?? null, l.task_id ?? null, now(), now(),
  );
  db.run('INSERT INTO lesson_changes (lesson_id, ts, actor, action, after, reason) VALUES (?,?,?,?,?,?)', id, now(), actor, 'add', text, l.source);
  emit(db, { type: 'lesson.added', actor, project_id: projectId, message: `학습 추가[${l.scope}·${kind}]: ${text.slice(0, 80)}`, data: { lesson_id: id, source: l.source } });
  return db.get('SELECT * FROM lessons WHERE id = ?', id)!;
}

/** 교훈이 실렸는데도 같은 실패가 이 수만큼 되풀이되면 가드 후보가 된다(걸친 작업 · 대화 수도 guard_min_tasks에 닿아야 올린다 — learning.ts의 recur). */
export const RECUR_LIMIT = 2;

/**
 * 교훈의 실패가 걸친 곳의 수. 작업: "효과 없음" 쓰임의 작업과 교훈이 나온 작업(lesson_origins)을 합친 서로 다른 작업 수.
 * 대화: 작업에 묶이지 않은 "효과 없음" 쓰임의 서로 다른 대화 하나하나.
 */
export function guardSpread(db: Db, lessonId: string): number {
  return db.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM (
       SELECT 't:' || task_id FROM lesson_uses WHERE lesson_id = ? AND verdict = 'no_effect' AND task_id IS NOT NULL
       UNION SELECT 't:' || task_id FROM lesson_origins WHERE lesson_id = ? AND task_id IS NOT NULL
       UNION SELECT 's:' || session_id FROM lesson_uses WHERE lesson_id = ? AND verdict = 'no_effect' AND task_id IS NULL AND session_id IS NOT NULL)`,
    lessonId, lessonId, lessonId,
  )!.n;
}

/**
 * 교훈 목록. 행마다 걸친 작업 · 대화 수(guard_spread), 가드 후보로 올리는 데 필요한 수(guard_need, 설정 guard_min_tasks),
 * "되풀이는 됐으나 아직 가드 후보가 아님"(guard_waiting — 되풀이 RECUR_LIMIT 이상 · 센 수가 모자람 · 꺼지지 않음)을 싣는다.
 */
export function listLessons(db: Db): Row[] {
  const need = getSettings(db).guard_min_tasks;
  return db.all(
    `SELECT l.*, pr.name AS profile_name, p.name AS project_name FROM lessons l
     LEFT JOIN profiles pr ON pr.id = l.profile_id LEFT JOIN projects p ON p.id = l.project_id ORDER BY l.created_at DESC`,
  ).map((l) => {
    const spread = guardSpread(db, l.id);
    return { ...l, guard_spread: spread, guard_need: need, guard_waiting: l.status !== 'retired' && l.recurred >= RECUR_LIMIT && spread < need };
  });
}

export function setLessonStatus(db: Db, id: string, status: 'active' | 'proposed' | 'retired', actor: string, reason = ''): void {
  const before = db.get<{ status: string }>('SELECT status FROM lessons WHERE id = ?', id);
  if (!before) throw new IrisError('not_found', `학습 항목을 찾을 수 없습니다: ${id}`, 404);
  if (before.status === status) return;
  db.run('UPDATE lessons SET status = ?, updated_at = ? WHERE id = ?', status, now(), id);
  db.run('INSERT INTO lesson_changes (lesson_id, ts, actor, action, before, after, reason) VALUES (?,?,?,?,?,?,?)', id, now(), actor, 'status', before.status, status, reason || '사용자 변경');
  emit(db, { type: 'lesson.status', actor, message: `학습 ${id}: ${before.status} → ${status}${reason ? ` (${reason})` : ''}`, data: { lesson_id: id } });
}

/** 교훈 본문을 고친다. 판(revision)이 올라가고, 이전 판에 쌓인 판정은 기록에 남는다. */
export function editLesson(db: Db, id: string, patch: { text?: string; cue?: string; expected?: string; kind?: string }, actor: string): Row {
  const l = db.get('SELECT * FROM lessons WHERE id = ?', id);
  if (!l) throw new IrisError('not_found', `학습 항목을 찾을 수 없습니다: ${id}`, 404);
  const text = patch.text?.trim() || l.text;
  const kind = patch.kind && LESSON_KINDS.includes(patch.kind as any) ? patch.kind : l.kind;
  db.run('UPDATE lessons SET text = ?, cue = ?, expected = ?, kind = ?, revision = revision + ?, updated_at = ? WHERE id = ?', text, patch.cue ?? l.cue, patch.expected ?? l.expected, kind, text !== l.text ? 1 : 0, now(), id);
  db.run('INSERT INTO lesson_changes (lesson_id, ts, actor, action, before, after, reason) VALUES (?,?,?,?,?,?,?)', id, now(), actor, 'edit', l.text, text, '사용자 수정');
  emit(db, { type: 'lesson.edited', actor, project_id: l.project_id, message: `학습 수정: ${text.slice(0, 80)}`, data: { lesson_id: id } });
  return db.get('SELECT * FROM lessons WHERE id = ?', id)!;
}

export function removeLesson(db: Db, id: string, actor: string): void {
  const r = db.run('DELETE FROM lessons WHERE id = ?', id);
  if (!r.changes) throw new IrisError('not_found', `학습 항목을 찾을 수 없습니다: ${id}`, 404);
  emit(db, { type: 'lesson.removed', actor, message: `학습 삭제: ${id}`, data: { lesson_id: id } });
}

// ───────────────────────── 취소된 작업의 교훈 ─────────────────────────

const CANCEL_REASON = '취소된 작업에서만 나온 교훈';
const RESTORE_REASON = '작업 다시 실행';
const REVIVE_REASON = '다른 작업에서 되풀이';

/**
 * 취소된 작업에서만 나온 교훈(켜져 있거나 승인 대기). 교훈이 나온 작업 = 처음 만든 작업(origin_task_id) + 같은 지적이 되풀이된 작업(lesson_origins).
 * 그 작업들이 모두 취소됐을 때만 후보다. 작업에서 나오지 않은 교훈(origin_task_id가 없는 것: 사람이 적은 것 · 대화에서 기억한 것)은
 * 나중에 큐 작업 리뷰의 되풀이로 lesson_origins에 연결돼도 후보가 아니다. 그리고
 * 사람이 손댄 교훈(본문 수정, 직접 켬)은 건드리지 않는다. taskId를 주면 그 작업에서 나온 것만 본다.
 */
export function cancelledTaskLessons(db: Db, taskId?: string): Row[] {
  return db.all(
    `WITH o AS (SELECT id AS lesson_id, origin_task_id AS task_id FROM lessons WHERE origin_task_id IS NOT NULL UNION SELECT lesson_id, task_id FROM lesson_origins)
     SELECT l.*, (SELECT group_concat(DISTINCT o.task_id) FROM o WHERE o.lesson_id = l.id) AS origin_tasks FROM lessons l
     WHERE l.status IN ('active','proposed') AND l.origin_task_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM o WHERE o.lesson_id = l.id AND (? IS NULL OR o.task_id = ?))
       AND NOT EXISTS (SELECT 1 FROM o LEFT JOIN tasks t ON t.id = o.task_id WHERE o.lesson_id = l.id AND (t.status IS NULL OR t.status != 'cancelled'))
       AND NOT EXISTS (SELECT 1 FROM lesson_changes c WHERE c.lesson_id = l.id AND (c.action = 'edit' OR (c.action = 'status' AND c.after = 'active' AND c.reason NOT LIKE '${RESTORE_REASON}%' AND c.reason NOT LIKE '${REVIVE_REASON}%')))
     ORDER BY l.created_at`,
    taskId ?? null, taskId ?? null,
  );
}

/** cancelledTaskLessons의 후보를 끈다(지우지 않는다 — 이력이 남고 restore로 다시 켤 수 있다). 끈 교훈을 돌려준다. */
export function retireCancelledTaskLessons(db: Db, actor: string, taskId?: string): Row[] {
  const rows = cancelledTaskLessons(db, taskId);
  db.tx(() => {
    for (const l of rows) setLessonStatus(db, l.id, 'retired', actor, `${CANCEL_REASON} (${l.origin_tasks})`);
  });
  return rows;
}

/**
 * 취소 정리로 꺼진 교훈이면 끄기 직전 상태(lesson_changes.before — 켜짐 또는 승인 대기)로 되돌린다. 아니면(사람이 끈 것 등) 그대로 두고 false.
 * 승인 대기였던 교훈이 사용자 승인 없이 켜지지 않게, 무조건 active로 올리지 않는다.
 */
function restoreIfCancelRetired(db: Db, lessonId: string, actor: string, reason: string): boolean {
  const c = db.get<{ before: string | null; reason: string }>(
    "SELECT c.before, c.reason FROM lessons l JOIN lesson_changes c ON c.lesson_id = l.id WHERE l.id = ? AND l.status = 'retired' AND c.action = 'status' ORDER BY c.id DESC LIMIT 1",
    lessonId,
  );
  if (!c || !c.reason.startsWith(CANCEL_REASON)) return false;
  setLessonStatus(db, lessonId, c.before === 'proposed' ? 'proposed' : 'active', actor, reason);
  return true;
}

/** 취소로 꺼졌던 교훈과 같은 지적이 취소되지 않은 다른 작업에서 다시 나왔을 때 되살린다(learnFromReview). */
export function reviveCancelledLesson(db: Db, lessonId: string, taskId: string, actor: string): boolean {
  return restoreIfCancelRetired(db, lessonId, actor, `${REVIVE_REASON} (${taskId}) — 취소로 꺼졌던 교훈을 취소 전 상태로 되돌림`);
}

/** 취소한 작업을 다시 돌리면, 그 취소 때문에 꺼졌던 교훈을 취소 전 상태로 되돌린다. */
function restoreCancelledTaskLessons(db: Db, taskId: string, actor: string): void {
  const rows = db.all(
    `SELECT l.id FROM lessons l WHERE l.status = 'retired'
       AND (l.origin_task_id = ? OR EXISTS (SELECT 1 FROM lesson_origins o WHERE o.lesson_id = l.id AND o.task_id = ?))`,
    taskId, taskId,
  );
  for (const l of rows) restoreIfCancelRetired(db, l.id, actor, `${RESTORE_REASON} (${taskId}) — 취소로 꺼졌던 교훈을 취소 전 상태로 되돌림`);
}

// ───────────────────────── 리뷰 권고 ─────────────────────────

/** 다음 작업 지시에 싣는 앞 작업 리뷰 권고의 개수 상한. 한 건의 길이 상한은 지시문을 만드는 쪽(prompt.ts)에 있다. */
export const ADVISORY_LIMIT = 5;
export const ADVISORY_STATUSES = ['open', 'done', 'dropped'] as const;

/**
 * 같은 프로젝트에서 반영된(done) 작업의 마지막 리뷰 회차에 나온 권고 중 아직 처리하지 않은 것, 최근 작업부터.
 * 앞 회차의 권고는 다음 회차에서 고쳐졌을 수 있어 싣지 않는다(작업 기록에는 남는다).
 */
export function recentAdvisories(db: Db, projectId: string, excludeTaskId: string | null, limit = ADVISORY_LIMIT): Row[] {
  return db.all(
    `SELECT f.*, t.title AS task_title FROM findings f JOIN tasks t ON t.id = f.task_id
     WHERE t.project_id = ? AND t.status = 'done' AND t.id != ? AND f.severity = 'advisory' AND f.status = 'open' AND f.round = t.review_round
     ORDER BY t.finished_at DESC, f.created_at, f.rowid LIMIT ?`,
    projectId, excludeTaskId ?? '', limit,
  );
}

/** 처리하지 않은 권고 전체(한 프로젝트 또는 전부). CLI 목록용. */
export function listAdvisories(db: Db, o: { project?: string | null; all?: boolean } = {}): Row[] {
  const projectId = o.project ? resolveRef(db, 'projects', o.project, '프로젝트').id : null;
  return db.all(
    `SELECT f.*, t.title AS task_title, t.project_id, t.status AS task_status, t.review_round FROM findings f JOIN tasks t ON t.id = f.task_id
     WHERE f.severity = 'advisory' AND (? IS NULL OR t.project_id = ?) AND (? OR (f.status = 'open' AND t.status = 'done' AND f.round = t.review_round))
     ORDER BY t.finished_at DESC, f.created_at, f.rowid`,
    projectId, projectId, o.all ? 1 : 0,
  );
}

/** 권고를 처리했음(done) / 버림(dropped)으로 표시한다. open으로 되돌릴 수도 있다. 표시한 권고는 다음 작업 지시에 실리지 않는다. */
export function setAdvisoryStatus(db: Db, findingId: string, status: (typeof ADVISORY_STATUSES)[number], note: string | undefined, actor: string): Row {
  if (!ADVISORY_STATUSES.includes(status)) throw new IrisError('bad_args', `상태는 ${ADVISORY_STATUSES.join(' | ')} 중 하나여야 합니다.`);
  const f = db.get('SELECT f.*, t.project_id FROM findings f JOIN tasks t ON t.id = f.task_id WHERE f.id = ?', findingId);
  if (!f) throw new IrisError('not_found', `리뷰 권고를 찾을 수 없습니다: ${findingId}`, 404);
  if (f.severity !== 'advisory') throw new IrisError('bad_args', '막는 결함은 리뷰가 해결 여부를 정합니다. 권고만 표시할 수 있습니다.');
  const open = status === 'open';
  db.run('UPDATE findings SET status = ?, handled_by = ?, handled_note = ?, handled_at = ? WHERE id = ?', status, open ? null : actor, open ? null : note?.trim() || null, open ? null : now(), findingId);
  emit(db, { type: 'advisory.status', actor, task_id: f.task_id, project_id: f.project_id, message: `리뷰 권고 ${ADVISORY_LABEL[status]}: ${f.text.slice(0, 80)}${note ? ` (${note})` : ''}`, data: { finding_id: findingId, status } });
  return db.get('SELECT * FROM findings WHERE id = ?', findingId)!;
}

export const ADVISORY_LABEL: Record<string, string> = { open: '열림', done: '처리함', dropped: '버림' };

// ───────────────────────── 요약 ─────────────────────────

/**
 * 계정 때문에 기다리는 작업 요약: 몇 건이 기다리는지, 한도 상태인 계정이 가장 먼저 풀릴 예정 시각, 해제 시각이 지나 시험 중인 계정이 있는지.
 * `iris status`와 웹 작업 목록 머리에 보인다. 인증 막힘으로 기다리는 작업(해제 시각 없음 · wait_until IS NULL)은 세지 않는다.
 */
export function accountWait(db: Db): { tasks: number; release_at: number | null; probing: boolean } {
  return {
    tasks: db.get<{ n: number }>("SELECT count(*) AS n FROM tasks WHERE status = 'waiting' AND wait_until IS NOT NULL")!.n,
    release_at: db.get<{ t: number | null }>("SELECT min(release_at) AS t FROM account_states WHERE status = 'limited' AND release_at IS NOT NULL")!.t ?? null,
    probing: Boolean(db.get("SELECT 1 AS x FROM account_states WHERE status = 'probe' LIMIT 1")),
  };
}

/** 위 요약을 한 줄로. 기다리는 작업이 없으면 null. */
export function accountWaitText(w: { tasks: number; release_at: number | null; probing: boolean }): string | null {
  if (!w.tasks) return null;
  const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
  return [`계정 한도로 기다리는 작업 ${w.tasks}건`, w.release_at ? `해제 예정 ${hhmm(w.release_at)}` : null, w.probing ? '지금 시험 중' : null].filter(Boolean).join(' · ');
}

/** 작업에 묶인 결정 대기: 몇 건이고 가장 오래된 것이 몇 분째인지. */
export function decisionsWaiting(db: Db, at = now()): { count: number; oldest_min: number | null } {
  const r = db.get<{ n: number; t: number | null }>("SELECT count(*) AS n, min(created_at) AS t FROM inbox WHERE status = 'pending' AND task_id IS NOT NULL")!;
  return { count: r.n, oldest_min: r.t === null ? null : Math.max(0, Math.floor((at - r.t) / 60_000)) };
}

/** 위 결정 대기를 한 줄로. 없으면 null. */
export function decisionsWaitingText(d: { count: number; oldest_min: number | null }): string | null {
  return d.count ? `결정 대기 ${d.count}건(가장 오래된 것 ${d.oldest_min ?? 0}분)` : null;
}

/**
 * 대기 요청을 몫으로 센다. user: 사용자 몫 — 확인함 숫자(배지 · iris status · !status)가 이것만 센다.
 * agent: 에이전트가 처리할 수 있는 것, notice: 알림(NOTICE_KINDS) — 둘 다 따로 적는다. 지금 설정(inbox_owner)을 따른다.
 */
export function inboxOwnerCounts(db: Db): { user: number; agent: number; notice: number } {
  const own = getSettings(db).inbox_owner;
  const n = { user: 0, agent: 0, notice: 0 };
  for (const r of db.all("SELECT kind, title FROM inbox WHERE status = 'pending'")) n[inboxOwner(r as Pick<Row, 'kind' | 'title'>, own).owner]++;
  return n;
}

export function summary(db: Db): Row {
  const inbox = inboxOwnerCounts(db);
  const counts: Row = {};
  for (const s of STATUSES) counts[s] = 0;
  for (const r of db.all('SELECT status, count(*) AS n FROM tasks GROUP BY status')) counts[r.status] = r.n;
  return {
    tasks: counts,
    planned_needs_decision: db.get<{ n: number }>("SELECT count(DISTINCT t.id) AS n FROM tasks t JOIN inbox i ON i.task_id = t.id WHERE t.status = 'planned' AND i.status = 'pending'")!.n,
    /** 확인함 숫자: 사용자 몫만. 에이전트 몫은 inbox_agent, 알림은 inbox_notice. */
    inbox_pending: inbox.user,
    inbox_agent: inbox.agent,
    inbox_notice: inbox.notice,
    decisions_waiting: decisionsWaiting(db),
    accounts_blocked: db.get<{ n: number }>("SELECT count(DISTINCT account_id) AS n FROM account_states WHERE status != 'probe'")!.n,
    account_wait: accountWait(db),
    projects: db.get<{ n: number }>('SELECT count(*) AS n FROM projects')!.n,
    profiles: db.get<{ n: number }>('SELECT count(*) AS n FROM profiles')!.n,
    accounts: db.get<{ n: number }>('SELECT count(*) AS n FROM accounts')!.n,
  };
}
