// 학습 루프. 근거는 하네스 자동 개선 논문 3편(Harness Learning 2609.35738, Harness² 2610.14224, AHE 2604.25850)의 공통 교훈이다:
//   1. 근거 없는 수정은 해롭다           → 교훈은 근거(어느 실행의 무슨 일)와 기대 효과를 같이 적는다. 없으면 "근거 없음"으로 보인다.
//   2. 채택 판정은 수정한 쪽과 분리한다   → 판정은 실행이 끝난 뒤 하네스가 모은 사실(검증·리뷰 결과)로 한다.
//   3. 유지·되돌리기는 정상 결과다        → 해로웠다는 판정이 쌓이면 확인함에 되돌리기를 제안한다. 자동으로 지우지 않는다.
//   4. 반복 실패는 문구보다 가드가 낫다   → 교훈이 있는데도 같은 실패가 되풀이되면 가드(검증 명령) 후보로 올린다.
//   5. 경험은 쌓되 자동 상속하지 않는다   → 자동으로 생기는 교훈은 프로젝트 범위까지. 공통 범위는 사람이 올린다.
//   6. "학습 안 함"도 정상 결과다         → 신호(실패·교정·거부)가 없으면 회고를 돌리지 않는다.
import type { Db, Row } from './db.ts';
import { now, parseJson } from './util.ts';
import { emit } from './events.ts';
import { askBody } from '../engine/ask-body.ts';
import type { InboxOption } from './tasks.ts';
import { addInbox, addLesson, reviveCancelledLesson, guardSpread, RECUR_LIMIT, GUARD_NOTE, GUARD_TASK_NOTE, type LessonInput } from './tasks.ts';
import { getSettings } from './settings.ts';

export { guardSpread };

/** maybe_helped는 하네스가 큐 작업에서만 남기는 약한 신호다(교훈이 실렸고 리뷰 1회차에 같은 지적 없이 통과). helped로 세지 않는다. */
export type Verdict = 'helped' | 'hurt' | 'no_effect' | 'confounded' | 'maybe_helped';
/** 회고(모델)가 낼 수 있는 판정. 약한 신호는 회고가 내지 않는다. */
export const VERDICTS: Verdict[] = ['helped', 'hurt', 'no_effect', 'confounded'];
export const VERDICT_LABEL: Record<Verdict, string> = { helped: '도움 됨', hurt: '해로움', no_effect: '효과 없음', confounded: '판단 불가', maybe_helped: '도움 됐을 수 있음' };

/** 시스템 프롬프트에 넣는 교훈의 글자 수 상한. 넘치는 것은 요청과 관련 있을 때만 그때그때 붙인다. */
export const LESSON_BUDGET = 6000;
const HURT_LIMIT = 2;

// ───────────────────────── 비슷한 글 찾기 ─────────────────────────

const STOP = new Set(['그리고', '하지만', '때문에', '있는', '없는', '한다', '하는', '된다', '않는다', '이다', '에서', '으로', '하고', '해야', '위해', 'the', 'and', 'for', 'with', 'that', 'this', 'not', 'are', 'was']);

/** 낱말 집합. 한글은 조사·어미가 붙어 낱말 모양이 달라지므로, 낱말째로 견주지 않고 글자 두 개 묶음으로 쪼갠다. */
export function tokens(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of text.toLowerCase().split(/[^\p{L}\p{N}_]+/u)) {
    if (w.length < 2 || STOP.has(w)) continue;
    if (/[가-힣]/.test(w)) for (let i = 0; i + 2 <= w.length; i++) out.add(w.slice(i, i + 2));
    else out.add(w);
  }
  return out;
}

export function similarity(a: string, b: string): number {
  const x = tokens(a);
  const y = tokens(b);
  if (!x.size || !y.size) return 0;
  let hit = 0;
  for (const t of x) if (y.has(t)) hit++;
  return hit / Math.min(x.size, y.size);
}

/** 요청 글과 교훈(적용 조건 + 본문)의 겹침. 그때그때 붙일 교훈을 고를 때 쓴다. */
export function relevance(input: string, lesson: Row): number {
  const q = tokens(input);
  const l = tokens(`${lesson.cue} ${lesson.text}`);
  if (!q.size || !l.size) return 0;
  let hit = 0;
  for (const t of l) if (q.has(t)) hit++;
  return hit / l.size;
}

// ───────────────────────── 적용 ─────────────────────────

const SCOPE_ORDER: Record<string, number> = { global: 0, profile: 1, project: 2, project_profile: 3 };
const KIND_ORDER: Record<string, number> = { rule: 0, pitfall: 1, fact: 2 };

export function activeLessons(db: Db, projectId: string | null, profileId: string): Row[] {
  return db.all(
    `SELECT * FROM lessons WHERE status = 'active' AND (
       scope = 'global' OR (scope = 'profile' AND profile_id = ?)
       OR (scope = 'project' AND project_id = ?) OR (scope = 'project_profile' AND project_id = ? AND profile_id = ?))`,
    profileId, projectId ?? '', projectId ?? '', profileId,
  );
}

/**
 * 이 실행의 시스템 프롬프트에 들어갈 교훈을 고른다. 규칙 → 함정 → 사실 순서로, 도움이 된 것을 앞에 두고 예산까지 넣는다.
 * 넘친 것(rest)은 버리지 않는다. 요청과 관련 있으면 그 턴에만 붙인다.
 */
export function selectLessons(db: Db, projectId: string | null, profileId: string, budget = LESSON_BUDGET): { picked: Row[]; rest: Row[] } {
  const all = activeLessons(db, projectId, profileId).sort(
    (a, b) => KIND_ORDER[a.kind]! - KIND_ORDER[b.kind]! || (b.helped - b.hurt) - (a.helped - a.hurt) || SCOPE_ORDER[a.scope]! - SCOPE_ORDER[b.scope]! || a.created_at - b.created_at,
  );
  const picked: Row[] = [];
  const rest: Row[] = [];
  let used = 0;
  for (const l of all) {
    if (used + l.text.length <= budget) {
      picked.push(l);
      used += l.text.length + 20;
    } else rest.push(l);
  }
  picked.sort((a, b) => SCOPE_ORDER[a.scope]! - SCOPE_ORDER[b.scope]! || KIND_ORDER[a.kind]! - KIND_ORDER[b.kind]! || a.created_at - b.created_at);
  return { picked, rest };
}

/** 큐 작업의 지시문 "지침" 절에 실을 교훈의 글자 예산. 넘는 교훈은 싣지 않는다(끄지 않는다 — 다음 작업에서 다시 고른다). */
export const TASK_LESSON_BUDGET = 3000;

/**
 * 큐 작업(바깥 CLI 작업자)의 지시문에 실을 교훈을 고른다. 켜진 교훈을 전부 싣지 않는다 — 교훈이 쌓이면 지시문의 절반을 넘기 때문이다.
 *   1. 사람이 적은 규칙(kind=rule)을 먼저, 오래된 것부터.
 *   2. 나머지(함정 · 사실)는 이 작업의 제목과 겹치는 것부터, 같으면 최근 것부터.
 * 예산에 들어가는 것까지만 싣고, 한 건이 넘치면 건너뛰고 더 짧은 것을 본다. 돌려주는 순서는 범위 → 만든 때(지시문에 찍히는 순서).
 * 본문이 아니라 제목과 견준다: 본문은 길어서 어느 교훈과도 글자가 겹쳐 순서를 가리지 못한다.
 */
export function selectTaskLessons(db: Db, projectId: string, profileId: string, title: string, budget = TASK_LESSON_BUDGET): Row[] {
  const all = activeLessons(db, projectId, profileId);
  const score = new Map<string, number>(all.map((l) => [l.id, l.kind === 'rule' ? 0 : relevance(title, l)]));
  const ranked = [...all].sort((a, b) =>
    (a.kind === 'rule' ? 0 : 1) - (b.kind === 'rule' ? 0 : 1)
    || (a.kind === 'rule' ? a.created_at - b.created_at : score.get(b.id)! - score.get(a.id)! || b.created_at - a.created_at)
    || (a.id < b.id ? -1 : 1));
  const picked: Row[] = [];
  let used = 0;
  for (const l of ranked) {
    if (used + l.text.length > budget) continue;
    picked.push(l);
    used += l.text.length + 20;
  }
  return picked.sort((a, b) => SCOPE_ORDER[a.scope]! - SCOPE_ORDER[b.scope]! || a.created_at - b.created_at || (a.id < b.id ? -1 : 1));
}

/** 어느 실행에 어느 교훈(몇 번째 판)이 들어갔는지 남긴다. 이것이 없으면 사후 판정을 할 수 없다. */
export function recordApplied(db: Db, session: Row, lessons: Row[]): void {
  for (const l of lessons) {
    if (db.get('SELECT 1 FROM lesson_uses WHERE lesson_id = ? AND session_id = ?', l.id, session.id)) continue;
    db.run('INSERT INTO lesson_uses (lesson_id, revision, session_id, task_id, created_at) VALUES (?,?,?,?,?)', l.id, l.revision, session.id, session.task_id ?? null, now());
    db.run('UPDATE lessons SET applied = applied + 1 WHERE id = ?', l.id);
  }
}

/**
 * 큐 작업(바깥 CLI 작업자)의 지시문에 실린 교훈을 남긴다. 대화 세션이 없으므로 작업 · 실행으로 묶는다.
 * 작업자 실행마다 한 번씩 남는다(다시 작업할 때마다 교훈을 새로 골라 싣기 때문). 쓰임 횟수(applied)도 실행마다 센다.
 */
export function recordTaskUses(db: Db, taskId: string, runId: string, lessons: Row[]): void {
  for (const l of lessons) {
    if (db.get('SELECT 1 FROM lesson_uses WHERE lesson_id = ? AND run_id = ?', l.id, runId)) continue;
    db.run('INSERT INTO lesson_uses (lesson_id, revision, session_id, task_id, run_id, created_at) VALUES (?,?,?,?,?,?)', l.id, l.revision, null, taskId, runId, now());
    db.run('UPDATE lessons SET applied = applied + 1 WHERE id = ?', l.id);
  }
}

/** 작업의 마지막 작업자 실행에 실렸던 교훈(그 실행의 결과가 지금 검증 · 리뷰를 받는다). */
export function taskAppliedLessons(db: Db, taskId: string): Row[] {
  const run = db.get("SELECT id FROM runs WHERE task_id = ? AND stage = 'work' ORDER BY started_at DESC, rowid DESC LIMIT 1", taskId);
  if (!run) return [];
  return db.all('SELECT l.*, u.id AS use_id, u.verdict FROM lesson_uses u JOIN lessons l ON l.id = u.lesson_id WHERE u.run_id = ? ORDER BY u.id', run.id);
}

export function appliedLessons(db: Db, sessionId: string): Row[] {
  return db.all('SELECT l.*, u.id AS use_id, u.verdict FROM lesson_uses u JOIN lessons l ON l.id = u.lesson_id WHERE u.session_id = ? ORDER BY u.id', sessionId);
}

// ───────────────────────── 사후 판정 ─────────────────────────

/** 적용된 교훈 하나에 판정을 남긴다. 해롭다는 판정이 쌓이면 되돌리기를 제안한다(자동으로 끄지 않는다). */
export function judge(db: Db, sessionId: string, lessonId: string, verdict: Verdict, reason: string, actor = 'engine'): boolean {
  const use = db.get('SELECT * FROM lesson_uses WHERE session_id = ? AND lesson_id = ?', sessionId, lessonId);
  return use ? judgeUse(db, use.id, verdict, reason, actor) : false;
}

/** 쓰임 하나(대화 세션 또는 큐 작업의 실행)에 판정을 남긴다. 한 쓰임에 판정은 한 번이다. */
export function judgeUse(db: Db, useId: number, verdict: Verdict, reason: string, actor = 'engine'): boolean {
  const use = db.get('SELECT * FROM lesson_uses WHERE id = ?', useId);
  if (!use || use.verdict) return false;
  const lessonId = use.lesson_id as string;
  const l = db.get('SELECT * FROM lessons WHERE id = ?', lessonId)!;
  db.run('UPDATE lesson_uses SET verdict = ?, verdict_reason = ?, judged_at = ? WHERE id = ?', verdict, reason.slice(0, 500), now(), use.id);
  db.run(`UPDATE lessons SET ${verdict} = ${verdict} + 1 WHERE id = ?`, lessonId);
  emit(db, { type: 'lesson.judged', actor, task_id: use.task_id ?? null, project_id: l.project_id, message: `학습 판정 [${VERDICT_LABEL[verdict]}] ${l.text.slice(0, 60)} — ${reason.slice(0, 100)}`, data: { lesson_id: lessonId, session_id: use.session_id, run_id: use.run_id, verdict } });
  if (verdict === 'hurt' && l.hurt + 1 >= HURT_LIMIT && l.hurt + 1 > l.helped) {
    const options: InboxOption[] = [
      { id: 'retire', label: '교훈 끄기', effect: '이 교훈을 더는 프롬프트에 넣지 않습니다. 기록은 남고 학습 화면에서 다시 켤 수 있습니다.' },
      { id: 'keep', label: '그대로 둠', effect: '교훈을 유지합니다.' },
    ];
    addInbox(db, {
      kind: 'lesson_revert', project_id: l.project_id, title: `학습 되돌리기 제안: ${l.text.slice(0, 60)}`, dedupe_key: `lesson_revert:${l.id}`, payload: { lesson_id: l.id },
      body: askBody({
        ask: '해롭다는 판정이 쌓인 교훈을 끌지 정해 주세요',
        before: '이 교훈은 프롬프트에 실려 왔고, 실린 실행마다 도움 · 해로움 판정을 남깁니다.',
        problem: `"해로움" 판정이 ${l.hurt + 1}번 나왔습니다(도움 ${l.helped}번). 자동으로 끄지 않고 묻습니다.`,
        detail: `교훈: ${l.text}\n근거: ${l.evidence || '(근거 없음)'}\n기대 효과: ${l.expected || '(적지 않음)'}\n\n마지막 판정 사유: ${reason}`,
      }, options),
      options,
    }, actor);
  }
  return true;
}

/**
 * 새로 드러난 실패(리뷰 지적·검증 실패 요약)가, 이 실행에 이미 적용돼 있던 교훈과 같은 내용이면 그 교훈은 막지 못한 것이다.
 * "효과 없음"으로 판정하고, 되풀이가 쌓이면 문구 대신 가드(시스템이 돌리는 검증)로 올리자고 제안한다.
 * 돌려주는 값은 그렇게 되풀이된 교훈들 — 호출한 쪽은 같은 교훈을 새로 만들지 않는다.
 */
export function noteRecurrence(db: Db, sessionId: string, failure: string, actor = 'engine'): Row[] {
  return recur(db, appliedLessons(db, sessionId), failure, failure, actor);
}

/**
 * noteRecurrence의 큐 작업판. 이 작업의 마지막 작업자 실행에 실렸던 교훈과 견준다(그 실행의 결과가 지적을 받았다).
 * 경로 · 줄 번호는 걷어 낸 글로 견준다 — 교훈도 그렇게 줄여 저장되기 때문이다.
 */
export function noteTaskRecurrence(db: Db, taskId: string, failure: string, actor = 'engine'): Row[] {
  const c = condenseFinding(failure);
  return recur(db, taskAppliedLessons(db, taskId), c.text || failure, failure, actor);
}

function recur(db: Db, applied: Row[], probe: string, failure: string, actor: string): Row[] {
  const hits: Row[] = [];
  for (const l of applied) {
    if (similarity(probe, `${l.cue} ${l.text}`) < 0.45) continue;
    hits.push(l);
    judgeUse(db, l.use_id, 'no_effect', `교훈이 적용됐는데 같은 실패가 다시 나옴: ${failure.slice(0, 200)}`, actor);
    const recurred = l.recurred + 1;
    db.run('UPDATE lessons SET recurred = ? WHERE id = ?', recurred, l.id);
    if (recurred < RECUR_LIMIT) continue;
    // 이번 실패의 판정(judgeUse)이 위에서 먼저 돌았으므로 이번 작업 · 대화는 이미 세어져 있다.
    const spread = guardSpread(db, l.id);
    const need = getSettings(db).guard_min_tasks;
    if (spread < need) {
      const use = db.get('SELECT task_id, session_id FROM lesson_uses WHERE id = ?', l.use_id);
      emit(db, {
        type: 'lesson.guard_waiting', actor, task_id: use?.task_id ?? null, project_id: l.project_id,
        message: `가드 후보 아님 — ${spread}/${need}개 작업 · 대화에서 되풀이(되풀이 ${recurred}번): ${l.text.slice(0, 60)}`,
        data: { lesson_id: l.id, recurred, spread, need, session_id: use?.session_id ?? null },
      });
      continue;
    }
    const project = l.project_id ? db.get('SELECT verify FROM projects WHERE id = ?', l.project_id) : null;
    const verify = parseJson<string[]>(project?.verify ?? null, []);
    const verifyLine = !l.project_id
      ? '이 교훈은 특정 프로젝트에 속하지 않아 검증 명령으로 올리거나 작업으로 올릴 수 없습니다(교훈 끄기 · 그대로 둠만 됩니다).'
      : `지금 이 프로젝트의 검증 명령: ${verify.length ? verify.map((c) => `\`${c}\``).join(', ') : '(없음)'}`;
    const options: InboxOption[] = [
      { id: 'guard', label: '가드로 올리기', effect: '메모에 적은 명령을 프로젝트 검증 명령에 추가합니다. 그 뒤로는 시스템이 직접 돌려 확인합니다. Iris가 명령을 만들어 주지는 않으므로, 그 실패를 잡는 명령이 이미 있어야 합니다.', note: GUARD_NOTE, note_required: true },
      { id: 'guard_task', label: '가드 만들기를 작업으로 올리기', effect: '이 실패를 잡아내는 테스트(검사)를 만들어 기존 검증 명령으로 돌게 하라는 작업을 이 프로젝트 큐에 올립니다. 검증 명령 목록은 그대로입니다.', note: GUARD_TASK_NOTE },
      { id: 'keep', label: '그대로 둠', effect: '교훈만 유지합니다.' },
      { id: 'retire', label: '교훈 끄기', effect: '효과가 없는 이 교훈을 프롬프트에서 뺍니다.' },
    ];
    addInbox(db, {
      kind: 'lesson_guard', project_id: l.project_id, title: `문구로 안 막히는 실패 — 가드 후보: ${l.text.slice(0, 50)}`, dedupe_key: `lesson_guard:${l.id}`,
      payload: { lesson_id: l.id, failure: failure.slice(0, 600) },
      body: askBody({
        ask: '글로 일러도 되풀이되는 실패를 시스템이 명령으로 직접 검사하게(가드) 할지 정해 주세요',
        before: '이 교훈은 프롬프트에 들어가 있었습니다.',
        problem: `그런데도 같은 실패가 ${recurred}번 나왔습니다(${spread}개 작업 · 대화에서 되풀이됨). 가드 명령은 사용자가 정해야 하며 Iris가 만들어 주지 않습니다.${l.project_id ? '' : ` ${verifyLine}`}`,
        detail: [
          `교훈: ${l.text}\n마지막 실패: ${failure.slice(0, 600)}`,
          ...(l.project_id ? [verifyLine] : []),
          '고를 수 있는 길:\n- 그 실패를 잡아내는 명령이 이미 있으면(예: `npm run lint`) "가드로 올리기"를 고르고 메모에 그 명령을 적습니다. 검증 명령에 더해져 작업마다 프로젝트 폴더에서 돌고, 실패하면 작업이 통과하지 못합니다.\n- 그런 명령이 아직 없으면 "가드 만들기를 작업으로 올리기"를 고릅니다. 그 실패를 잡는 테스트를 만들어 기존 검증 명령으로 돌게 하는 작업이 큐에 올라갑니다.',
        ].join('\n\n'),
      }, options),
      options,
    }, actor);
  }
  return hits;
}

/** 실패에서 교훈을 만든다. 같은 내용이 이미 있으면 새로 만들지 않고 그 교훈에 되풀이를 적는다. */
export function learnFromFailure(db: Db, sessionId: string | null, input: LessonInput, actor: string): Row | null {
  if (sessionId && noteRecurrence(db, sessionId, input.text, actor).length) return null;
  const projectId = input.project ?? null;
  const dup = db.all("SELECT * FROM lessons WHERE status != 'retired' AND (project_id IS ? OR scope = 'global')", projectId).find((l) => similarity(l.text, input.text) >= 0.7);
  if (dup) return null;
  return addLesson(db, input, actor);
}

// ───────────────────────── 큐 작업: 리뷰 지적 → 교훈 ─────────────────────────

/** 교훈 한 건의 길이 상한(글자). */
export const CONDENSED_MAX = 200;
const CONDENSE_MIN_WORDS = 3;
const MARK = '\u0001';
const EXT = '(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|json|jsonc|md|mdx|css|scss|less|html|vue|svelte|py|rs|go|java|kt|swift|rb|php|c|h|cc|cpp|hpp|cs|sh|zsh|bash|yml|yaml|toml|ini|sql|txt|lock|env|xml|gradle)';
const LOC = '(?::\\d+(?:[:\\-]\\d+)*|#L\\d+(?:-L?\\d+)?)?';
/** 그 작업에만 맞는 위치 표시: 경로 · 파일 이름(뒤의 :줄:칸 포함), 줄 번호 표현. */
const LOCATION_RES: RegExp[] = [
  new RegExp(`(?:\\.{1,2}/|/|~/)?(?:[\\w@.+-]+/)+[\\w@.+-]*\\.${EXT}${LOC}(?![\\w])`, 'gi'),
  new RegExp(`(?<![\\w/])(?!(?:node|next|nuxt|deno|vue|react|express|three|chart|d3)\\.js\\b)[\\w@+-]+(?:\\.[\\w-]+)*\\.${EXT}${LOC}(?![\\w])`, 'gi'),
  /\b(?:lines?|ln)\.?\s*\d+(?:\s*[-~–]\s*\d+)?/gi,
  /\bL\d+(?:\s*[-~–]\s*L?\d+)?\b/g,
  /\d+(?:\s*[-~–]\s*\d+)?\s*(?:번째\s*)?(?:줄|행)째?/g,
  /(?<![가-힣])(?:줄|행)\s*(?:번호\s*)?\d+(?:\s*[-~–]\s*\d+)?/g,
];

/**
 * 리뷰의 막는 지적을 교훈 모양으로 줄인다(모델을 부르지 않는다).
 *   1. 경로 · 파일 이름 · 줄 번호를 걷어 내고, 그 자리에 남은 "에서 · 의 · 에" 같은 토씨와 빈 괄호를 정리한다.
 *   2. 앞의 두 문장까지만, 200자까지만 남긴다.
 *   3. 걷어 낸 글에서 코드 조각(`...`)과 따옴표 속 값까지 빼고 남는 낱말이 3개보다 적으면 "그 작업만의 지적"으로 보고 교훈으로 만들지 않는다(ok=false).
 * 한계: 낱말 수로만 가리므로, 위치 없이도 그 파일만의 일(예: "이 함수 이름이 틀림")은 걸러지지 않고,
 * 짧지만 일반적인 지적(예: "결함 A")은 걸러진다. 뜻을 바꿔 쓰지는 못한다 — 원문의 첫 문장들을 그대로 쓴다.
 */
export function condenseFinding(raw: string): { ok: boolean; text: string; reason: string } {
  let s = raw.replace(/\s+/g, ' ').trim();
  for (const re of LOCATION_RES) s = s.replace(re, MARK);
  s = s
    .replace(new RegExp(`\\b(?:in|at|on|of|see|from)\\s+(?=[\\s(\`]*${MARK})`, 'gi'), '')
    // 경로를 감싼 따옴표 · 백틱(`src/a.ts:10`에서)도 함께 걷어 내야 뒤의 조사가 떨어진다.
    .replace(new RegExp(`[\`'"]?${MARK}[\`'"]?[\\s,:;]*(?:(?:에서는|에서|에는|에|의|은|는)(?=[\\s,:;)]|$))?[\\s,:;]*`, 'g'), ' ')
    .replace(/`\s*`/g, '')
    .replace(/[(\[{]\s*[,:;·]?\s*[)\]}]/g, '')
    .replace(/\s+([,.:;)])/g, '$1')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,:;·\-–—>]+/, '')
    .trim();
  const sentences = s.split(/(?<=[.!?。])\s+/).filter(Boolean);
  let text = sentences.slice(0, 2).join(' ');
  if (text.length > CONDENSED_MAX) text = `${text.slice(0, CONDENSED_MAX - 1).replace(/\s+\S*$/, '')}…`;
  const bare = text.replace(/`[^`]*`/g, ' ').replace(/"[^"]*"|“[^”]*”|‘[^’]*’|'[^']*'/g, ' ');
  const words = bare.split(/[^\p{L}\p{N}_]+/u).filter((w) => !STOP.has(w.toLowerCase()) && (/[가-힣]/.test(w) ? w.length >= 2 : w.length >= 3 && /\p{L}/u.test(w)));
  if (words.length < CONDENSE_MIN_WORDS)
    return { ok: false, text, reason: `경로 · 줄 번호 · 코드 조각 · 따옴표 속 값을 빼면 남는 낱말이 ${words.length}개(${CONDENSE_MIN_WORDS}개 미만) — 그 작업에만 맞는 지적으로 봄` };
  return { ok: true, text, reason: '' };
}

/**
 * 큐 작업(바깥 CLI 작업자)의 리뷰에서 나온 막는 지적 하나를 학습에 반영한다. 모델을 부르지 않는다.
 *   - 이 작업의 지시에 실렸던 교훈과 같은 지적이면: 그 교훈은 "효과 없음" + 되풀이(noteRecurrence와 같은 규칙). 새로 만들지 않는다.
 *   - 줄인 모양이 그 작업에만 맞으면: 만들지 않는다(사건으로 남긴다).
 *   - 같은 뜻의 교훈이 이미 있으면(실리지 않았던 것): 그 교훈의 되풀이로 센다.
 *   - 아니면 줄인 모양으로 새 교훈을 만들고, 원문은 근거(작업 · 지적 id)로만 연결한다.
 */
export function learnFromReview(db: Db, o: { task: Row; projectId: string; round: number; reviewer: string; findingId: string; text: string }, actor: string): { outcome: 'recurred' | 'skipped' | 'duplicate' | 'added'; lessons: Row[]; reason?: string } {
  const { task } = o;
  const origin = (l: Row) => {
    if (!db.get('SELECT 1 FROM lesson_origins WHERE lesson_id = ? AND task_id = ? AND finding_id IS ?', l.id, task.id, o.findingId))
      db.run('INSERT INTO lesson_origins (lesson_id, task_id, finding_id, created_at) VALUES (?,?,?,?)', l.id, task.id, o.findingId, now());
  };
  const hits = noteTaskRecurrence(db, task.id, o.text, actor);
  if (hits.length) {
    hits.forEach(origin);
    return { outcome: 'recurred', lessons: hits };
  }
  const c = condenseFinding(o.text);
  if (!c.ok) {
    emit(db, { type: 'lesson.skipped', actor, task_id: task.id, project_id: o.projectId, message: `교훈으로 만들지 않음: ${o.text.slice(0, 80)} — ${c.reason}`, data: { finding_id: o.findingId, reason: c.reason } });
    return { outcome: 'skipped', lessons: [], reason: c.reason };
  }
  /** 이미 있는 같은 뜻의 교훈(이 실행에 실리지 않았던 것)의 되풀이로 센다. 취소 정리로 꺼진 것이면 취소 전 상태로 되살린다. 사람이 끈 것은 꺼진 채로 둔다. */
  const duplicate = (dup: Row) => {
    db.run('UPDATE lessons SET recurred = recurred + 1 WHERE id = ?', dup.id);
    db.run('INSERT INTO lesson_changes (lesson_id, ts, actor, action, after, reason) VALUES (?,?,?,?,?,?)', dup.id, now(), actor, 'recur', c.text, `작업 ${task.id} 리뷰 ${o.round}회차 지적 ${o.findingId}에서 같은 내용이 또 나옴(이 교훈이 실리지 않은 실행)`);
    emit(db, { type: 'lesson.recurred', actor, task_id: task.id, project_id: o.projectId, message: `같은 교훈의 되풀이: ${dup.text.slice(0, 80)}`, data: { lesson_id: dup.id, finding_id: o.findingId } });
    origin(dup);
    if (dup.status === 'retired' && task.status !== 'cancelled') reviveCancelledLesson(db, dup.id, task.id, actor);
    return { outcome: 'duplicate' as const, lessons: [db.get('SELECT * FROM lessons WHERE id = ?', dup.id)!] };
  };
  // 켜져 있거나 승인 대기인 것을 먼저, 없으면 꺼진 것까지 본다. addLesson은 꺼진 교훈과 같은 글도 막으므로
  // 꺼진 것을 여기서 찾지 않으면 새 교훈도 안 생기고 되풀이도 남지 않는다.
  // 이 작업에 실릴 수 있는 교훈만 견준다: 전역 · 이 프로필의 것 · 이 프로젝트의 것(프로필 없음 또는 이 프로필). 다른 프로필의 교훈과 섞지 않는다.
  const pool = db.all(
    "SELECT * FROM lessons WHERE scope = 'global' OR (scope = 'profile' AND profile_id IS ?) OR (project_id IS ? AND (profile_id IS NULL OR profile_id IS ?)) ORDER BY (status = 'retired'), created_at",
    task.profile_id, o.projectId, task.profile_id,
  );
  const dup = pool.find((l) => l.text === c.text || similarity(l.text, c.text) >= 0.7);
  if (dup) return duplicate(dup);
  const made = addLesson(db, {
    scope: 'project_profile', profile: task.profile_id, project: o.projectId, text: c.text, kind: 'pitfall',
    evidence: `작업 ${task.id} 독립 리뷰 ${o.round}회차의 막는 지적 ${o.findingId} (${o.reviewer}) — 원문: iris task show ${task.id}`,
    expected: '같은 종류의 지적이 다시 나오지 않는다', source: `리뷰 ${task.id} ${o.round}회차 (${o.reviewer})`, task_id: task.id,
  }, actor);
  if (!made) {
    // 같은 범위에 같은 글이 이미 있다(위에서 못 찾은 드문 경우). 그 교훈의 되풀이로 센다.
    const same = db.get("SELECT * FROM lessons WHERE scope = 'project_profile' AND profile_id IS ? AND project_id IS ? AND text = ?", task.profile_id, o.projectId, c.text);
    return same ? duplicate(same) : { outcome: 'duplicate', lessons: [] };
  }
  origin(made);
  return { outcome: 'added', lessons: [made] };
}

/**
 * 큐 작업이 반영된 뒤의 판정. 근거가 있는 것만 남긴다.
 *   - 교훈이 실린 실행의 결과가 리뷰 1회차에서 막는 지적 없이 통과했으면 "도움 됐을 수 있음"(약한 신호 — 원래 안 났을 지적일 수 있다).
 *   - 같은 종류의 지적이 나온 경우의 "효과 없음"은 리뷰 때 이미 남겼다(noteTaskRecurrence).
 *   - 그 밖(2회차 이후 통과, 리뷰 없음)은 판정하지 않는다.
 */
export function judgeTaskEnd(db: Db, taskId: string, actor = 'engine'): number {
  const t = db.get('SELECT * FROM tasks WHERE id = ?', taskId);
  if (!t || t.status !== 'done' || t.review_round !== 1) return 0;
  if (db.get("SELECT 1 FROM findings WHERE task_id = ? AND severity = 'blocking'", taskId)) return 0;
  if (!db.get("SELECT 1 FROM evidence WHERE task_id = ? AND kind = 'review' AND passed = 1", taskId)) return 0;
  let n = 0;
  for (const l of taskAppliedLessons(db, taskId)) {
    if (judgeUse(db, l.use_id, 'maybe_helped', '교훈이 실린 실행이 리뷰 1회차에 막는 지적 없이 통과함(약한 신호: 원래 안 났을 지적일 수 있다)', actor)) n++;
  }
  return n;
}

// ───────────────────────── 회고 ─────────────────────────

export interface Signals {
  verify_failed?: number;
  review_blocked?: number;
  denied?: number;
  corrections?: number;
  tool_errors?: number;
}

/** 회고를 돌릴 만한 일이 있었는가. 없으면 돌리지 않는다("학습 안 함"이 기본). */
export function hasSignal(s: Signals | undefined): boolean {
  if (!s) return false;
  return Boolean((s.verify_failed ?? 0) + (s.review_blocked ?? 0) + (s.corrections ?? 0) + (s.denied ?? 0) > 0 || (s.tool_errors ?? 0) >= 4);
}

const CORRECTION_RE = /(아니[,.\s야지]|그게 아니|말고\s|하지\s?마|하지 말|틀렸|잘못|왜\s.{0,20}(했|한\s?거)|다시\s?해|그렇게\s?(하지|말)|원래대로|되돌려|앞으로는?\s)/;

/** 사용자의 말이 앞선 행동을 바로잡는 것처럼 보이는가(어림짐작 — 교훈을 만들지는 회고가 정한다). */
export function looksLikeCorrection(text: string): boolean {
  return text.length < 600 && CORRECTION_RE.test(text);
}

export const REFLECT_SYSTEM =
  '너는 방금 끝난 에이전트 실행을 돌아보고, 다음 실행이 같은 실수를 하지 않게 할 교훈을 골라낸다. 기록에 실제로 있는 일만 근거로 삼는다. 근거가 없으면 만들지 않는다 — 교훈이 없는 것이 정상이다.';

export function reflectPrompt(o: { transcript: string; signals: Signals; applied: Row[]; outcome: string }): string {
  const sig = [
    o.signals.verify_failed ? `시스템 검증 실패 ${o.signals.verify_failed}번` : '', o.signals.review_blocked ? `독립 검토에서 막힘 ${o.signals.review_blocked}번` : '',
    o.signals.corrections ? `사용자의 교정으로 보이는 말 ${o.signals.corrections}번` : '', o.signals.denied ? `도구 거부 ${o.signals.denied}번` : '', o.signals.tool_errors ? `도구 오류 ${o.signals.tool_errors}번` : '',
  ].filter(Boolean).join(', ');
  return [
    `이 실행에서 하네스가 관찰한 것: ${sig || '없음'}`,
    `결과: ${o.outcome}`,
    o.applied.length ? `이 실행에 적용돼 있던 교훈:\n${o.applied.map((l) => `- [${l.id}] ${l.text}${l.expected ? ` (기대 효과: ${l.expected})` : ''}`).join('\n')}` : '이 실행에 적용돼 있던 교훈: 없음',
    `<기록>\n${o.transcript}\n</기록>`,
    [
      '두 가지를 판단해 JSON 코드 블록 하나로만 답하라.',
      '',
      '1. lessons — 새 교훈(0~3개). 다음 조건을 모두 만족할 때만 넣는다:',
      '   - 기록에 근거가 있다(실패한 검증, 검토 지적, 사용자의 교정, 거부된 동작).',
      '   - 이 실행에만 해당하는 일이 아니라 다음에도 되풀이될 수 있다.',
      '   - 지침으로 쓸 수 있다("~할 때는 ~한다"). 감상이나 요약이 아니다.',
      '   각 항목: kind(rule=사용자가 정한 규칙 | pitfall=겪은 실패와 피하는 법 | fact=환경·구조의 사실), cue(언제 적용되는지 짧게), text(한 문장), evidence(기록의 어느 일이 근거인지), expected(이 교훈이 있으면 다음에 무엇이 달라지는지 — 나중에 확인할 수 있게).',
      '',
      '2. verdicts — 적용돼 있던 교훈 각각의 판정. 기록에서 확인되는 것만:',
      '   - helped: 그 교훈을 따라서 문제를 피했거나 사용자가 원하는 대로 됐다는 것이 기록에 보인다.',
      '   - hurt: 그 교훈을 따르다가 틀린 방향으로 갔거나 사용자가 그 행동을 바로잡았다.',
      '   - no_effect: 교훈이 다루는 바로 그 실수가 이 실행에서 다시 나왔다.',
      '   - 확인할 수 없으면 넣지 않는다(판단 불가로 남는다).',
      '',
      '```json',
      '{"lessons": [{"kind": "pitfall", "cue": "...", "text": "...", "evidence": "...", "expected": "..."}], "verdicts": [{"id": "<교훈 id>", "verdict": "helped", "reason": "..."}]}',
      '```',
    ].join('\n'),
  ].join('\n\n');
}

export interface Reflection {
  lessons: { kind: string; cue: string; text: string; evidence: string; expected: string }[];
  verdicts: { id: string; verdict: Verdict; reason: string }[];
}

export function parseReflection(text: string): Reflection | null {
  const candidates: string[] = [];
  for (const m of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)) candidates.push(m[1]!);
  const brace = text.indexOf('{');
  if (brace >= 0) candidates.push(text.slice(brace, text.lastIndexOf('}') + 1));
  for (const c of candidates.reverse()) {
    try {
      const j = JSON.parse(c.trim());
      if (!j || typeof j !== 'object') continue;
      const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
      const lessons = (Array.isArray(j.lessons) ? j.lessons : []).map((l: Row) => ({ kind: s(l.kind) || 'pitfall', cue: s(l.cue), text: s(l.text), evidence: s(l.evidence), expected: s(l.expected) })).filter((l: Row) => l.text && l.evidence).slice(0, 3);
      const verdicts = (Array.isArray(j.verdicts) ? j.verdicts : []).map((v: Row) => ({ id: s(v.id), verdict: s(v.verdict) as Verdict, reason: s(v.reason) })).filter((v: Row) => v.id && VERDICTS.includes(v.verdict));
      return { lessons, verdicts };
    } catch {}
  }
  return null;
}

/** 회고 결과를 저장한다. 새 교훈은 프로젝트×프로필 범위에만 생긴다. 근거가 없는 것은 parseReflection에서 이미 빠졌다. */
export function applyReflection(db: Db, session: Row, r: Reflection, mode: 'auto' | 'propose', actor: string): { added: number; judged: number } {
  let added = 0;
  let judged = 0;
  db.tx(() => {
    for (const v of r.verdicts) if (judge(db, session.id, v.id, v.verdict, v.reason || '회고 판정', actor)) judged++;
    for (const l of r.lessons) {
      const made = learnFromFailure(db, session.id, {
        scope: session.project_id ? 'project_profile' : 'profile', profile: session.profile_id, project: session.project_id ?? null,
        text: l.text, kind: l.kind, cue: l.cue, evidence: l.evidence, expected: l.expected, source: `회고 (세션 ${session.id})`, status: mode === 'propose' ? 'proposed' : 'active',
        session_id: session.id, task_id: session.task_id ?? null,
      }, actor);
      if (made) added++;
    }
  });
  return { added, judged };
}

// ───────────────────────── 작업 일지 ─────────────────────────

/** 끝난 요청·작업을 한 줄로 남긴다. 요약을 모델에게 시키지 않는다 — 있는 사실(요청, 결과, 바뀐 파일)만 적는다. */
export function addJournal(db: Db, j: { project_id?: string | null; session_id?: string | null; task_id?: string | null; profile_id?: string | null; title: string; outcome: string; summary: string; files?: string[] }): void {
  db.run('INSERT INTO journal (project_id, session_id, task_id, profile_id, title, outcome, summary, files, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    j.project_id ?? null, j.session_id ?? null, j.task_id ?? null, j.profile_id ?? null, j.title.replace(/\s+/g, ' ').slice(0, 160), j.outcome, j.summary.trim().slice(0, 700), JSON.stringify((j.files ?? []).slice(0, 30)), now());
}

export function recentJournal(db: Db, projectId: string | null, excludeSession: string | null, limit = 6): Row[] {
  if (!projectId) return [];
  return db
    .all('SELECT * FROM journal WHERE project_id = ? AND (session_id IS NULL OR session_id != ?) ORDER BY id DESC LIMIT ?', projectId, excludeSession ?? '', limit)
    .map((r) => ({ ...r, files: parseJson<string[]>(r.files, []) }))
    .reverse();
}

export function lessonHistory(db: Db, id: string): Row {
  return {
    changes: db.all('SELECT * FROM lesson_changes WHERE lesson_id = ? ORDER BY id', id),
    uses: db.all('SELECT u.*, s.title AS session_title, t.title AS task_title FROM lesson_uses u LEFT JOIN sessions s ON s.id = u.session_id LEFT JOIN tasks t ON t.id = u.task_id WHERE u.lesson_id = ? ORDER BY u.id DESC LIMIT 50', id),
    origins: db.all('SELECT o.*, t.title AS task_title, t.status AS task_status FROM lesson_origins o LEFT JOIN tasks t ON t.id = o.task_id WHERE o.lesson_id = ? ORDER BY o.id', id),
  };
}
