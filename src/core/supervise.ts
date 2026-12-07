// 멈춤 감독: 작업에 묶인 확인 요청에 감독 프로필의 의견을 붙이고, 켜 두면(supervisor_auto=fix) "고칠 일"은 정한 횟수만큼 스스로 돌려보낸다.
// 여기 함수는 DB만 다룬다. 감독 실행(모델 호출)은 엔진(src/engine/engine.ts)이 한다.
// 감독이 바꿀 수 있는 것은 "그 요청의 선택지 하나를 메모와 함께 고르는 것"뿐이다 — 그것도 작업을 다시 돌리는 선택지(AUTO_CHOICES)만.
// 감독 출력에서 읽는 값은 아래 parseAdvice가 고른 필드뿐이고, 그 밖의 글은 버린다.
import type { Db, Row } from './db.ts';
import { IrisError, now, parseJson } from './util.ts';
import { emit } from './events.ts';
import { getSettings } from './settings.ts';
import { inboxOwnerIn, ownerCountLine, OWNER_SHORT, type InboxOwner } from './inbox-owner.ts';
import { getTask, inflateInbox, openBlockingFindings, resolveInbox, setTaskFields, withTaskNow } from './tasks.ts';
import { yoloState, yoloUnlocks } from './yolo.ts';

/** 감독이 보는 확인 요청 종류(엔진이 작업을 세우고 여는 것들). */
export const SUPERVISED_KINDS = ['review_limit', 'attempts_exhausted', 'review_unparsable', 'merge_blocked', 'baseline_broken', 'config_error'] as const;

/**
 * 감독이 스스로 적용할 수 있는 (종류:선택지) — 작업을 다시 돌리기만 하는 것(한 번 더 고치기 · 다시 시도 · 리뷰 다시 · 검증만 다시).
 * 이대로 반영 · 반영 승인 · 보호 경로 승인 · 취소 · 리뷰 없이 진행 · 기준 실패 무시 · "이 작업이 고칠 대상"은 언제나 사용자가 고른다.
 */
export const AUTO_CHOICES = new Set(['review_limit:another_round', 'attempts_exhausted:retry', 'review_unparsable:retry', 'baseline_broken:reverify', 'merge_blocked:retry', 'config_error:retry']);

export const ADVICE_CLASSES = ['fix', 'decide', 'unclear'] as const;
export type AdviceClass = (typeof ADVICE_CLASSES)[number];
export const CLASS_KO: Record<AdviceClass, string> = { fix: '고칠 일', decide: '정할 일', unclear: '모르겠음' };

/** 감독 출력에서 읽은 의견(정해진 필드만). */
export interface ParsedAdvice {
  class: AdviceClass;
  /** 권하는 선택지 id. 그 요청의 선택지가 아니면 null(버린 값은 recommend_dropped). */
  recommend: string | null;
  recommend_dropped?: string;
  note: string;
  why: string;
  user_summary: string;
  /** 남은 결함이 "언제나 막는 것"(비밀값 유출 · 승인 없는 외부 동작 · 데이터 손실 · 테스트 무력화)이라고 감독이 표시함. */
  always_block: boolean;
}

const clipStr = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** 감독 출력에서 의견 JSON을 꺼낸다. 형식이 틀리거나 note · why · user_summary가 비면 null(추측하지 않는다). 선택지 밖의 id는 버린다. */
export function parseAdvice(text: string, options: { id: string; label?: string }[]): ParsedAdvice | null {
  const candidates: string[] = [];
  for (const m of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)) candidates.push(m[1]!);
  const brace = text.lastIndexOf('{"class"');
  if (brace >= 0) candidates.push(text.slice(brace));
  const ids = options.map((o) => o.id);
  for (const c of candidates.reverse()) {
    let j: any;
    try {
      j = JSON.parse(c.trim());
    } catch {
      continue;
    }
    if (!j || typeof j !== 'object' || !ADVICE_CLASSES.includes(j.class)) continue;
    // 메모 · 까닭 · 요약은 필수다. 하나라도 글이 아니거나 비었으면 읽지 못한 출력으로 둔다(의견으로 받아 스스로 돌려보내지 않는다).
    if (!clipStr(j.note, 4000) || !clipStr(j.why, 1000) || !clipStr(j.user_summary, 1000)) continue;
    const rec = typeof j.recommend === 'string' ? j.recommend.trim() : '';
    const ok = ids.includes(rec);
    return {
      class: j.class, recommend: ok ? rec : null, ...(!ok && rec ? { recommend_dropped: rec.slice(0, 80) } : {}),
      note: clipStr(j.note, 4000), why: clipStr(j.why, 1000), user_summary: clipStr(j.user_summary, 1000), always_block: j.always_block === true,
    };
  }
  return null;
}

/**
 * 감독이 이 요청을 yolo로 처리하는가(yolo 2/4 — 작업 t_candsj9t): yolo가 지금 켜져 있고(yoloUnlocks — 작업에 묶인 사용자 몫, YOLO_EXEMPT 밖),
 * 요청이 yolo를 켠 뒤에 생겼으면 참. 켜기 전부터 대기 중이던 요청은 새로 감독하지도, yolo로 적용하지도 않는다(새로 생긴 요청부터).
 * at: 지금 시각(ms) — 시험이 시계를 넣는다.
 */
export function yoloSupervises(db: Db, item: Row, at: number = Date.now()): boolean {
  if (!yoloUnlocks(db, item, at)) return false;
  const since = yoloState(db, at).since;
  return since !== null && Number(item.created_at) >= Date.parse(since);
}

/**
 * 감독 의견이 필요한(아직 보지 않은) 확인 요청: 대기 중 · 작업에 묶임 · 프로젝트에 감독 프로필이 있음, 그리고
 * 감독하는 종류(SUPERVISED_KINDS)이거나 yolo로 감독하는 요청(yoloSupervises — 켠 뒤 생긴 사용자 몫). at: 지금 시각(ms).
 */
export function needsSupervision(db: Db, limit = 20, at: number = Date.now()): Row[] {
  const base = `SELECT i.* FROM inbox i JOIN tasks t ON t.id = i.task_id JOIN projects p ON p.id = t.project_id
     WHERE i.status = 'pending' AND i.advice IS NULL AND p.supervisor_profile_id IS NOT NULL`;
  const marks = SUPERVISED_KINDS.map(() => '?').join(',');
  const y = yoloState(db, at);
  if (!y.on || !y.since) return db.all(`${base} AND i.kind IN (${marks}) ORDER BY i.created_at LIMIT ?`, ...SUPERVISED_KINDS, limit);
  // yolo가 켜져 있으면: 감독하는 종류라도 켜기 전부터 대기 중인 사용자 몫(yolo가 풀어 주는 것)은 새로 감독하지 않는다(새로 생긴 요청부터).
  // 에이전트 몫 · 켠 뒤 생긴 것은 지금처럼. (yolo가 꺼져 있을 때는 지금처럼 사용자 몫에도 의견만 붙인다.)
  const sinceMs = Date.parse(y.since);
  const rows = db.all(`${base} AND i.kind IN (${marks}) ORDER BY i.created_at`, ...SUPERVISED_KINDS)
    .filter((r) => !(Number(r.created_at) < sinceMs && yoloUnlocks(db, r, at)))
    .slice(0, limit);
  const extra = db.all(`${base} AND i.kind NOT IN (${marks}) AND i.created_at >= ? ORDER BY i.created_at`, ...SUPERVISED_KINDS, Date.parse(y.since))
    .filter((r) => yoloSupervises(db, r, at));
  if (!extra.length) return rows;
  return [...rows, ...extra].sort((a, b) => a.created_at - b.created_at).slice(0, limit);
}

/**
 * yolo로 감독하는 요청의 감독 지시문에 덧붙이는 안내(엔진이 rules 자리에 싣는다 — buildSupervisePrompt의 형식 · JSON 필드는 그대로).
 * 감독 지시문의 note 설명은 "정할 일이면 사람이 정해야 할 것을 적는다"인데, yolo로 적용되면 note가 그대로 결정 · 메모로 기록된다
 * (예: 예정 작업의 "결정 필요"에 answer → note가 결정 내용). 그래서 이 요청에서는 note에 감독이 정한 결정 자체를 쓰게 한다.
 */
export const YOLO_SUPERVISE_RULE = [
  '## yolo 모드 — 이 요청은 네 의견대로 사용자 승인 없이 처리될 수 있다',
  '- 이 요청은 사용자가 정할 몫이지만 사용자가 yolo 모드를 켜 두었다. 네 의견이 조건을 지나면 사용자에게 묻지 않고 권하는 선택지가 그대로 적용된다.',
  '- 그래서 이 요청에서는 note에 사람이 정해야 할 것을 묻지 말고, 네가 정한 결정 내용 자체를 적는다(예: "결정 필요"에 답하는 선택지를 권하면 note가 그 답으로 기록된다). 적용되면 note가 결정 · 작업자 메모로 그대로 남는다.',
  '- 자료만으로 정할 수 없으면 class를 unclear로 한다 — 그러면 사용자에게 남는다. always_block 기준은 그대로다.',
].join('\n');

/** 이 요청의 감독 지시문에 yolo 안내를 실을지(yoloSupervises가 참이면 YOLO_SUPERVISE_RULE). 엔진은 실은 사실을 의견의 yolo_brief로 남긴다. */
export function yoloSuperviseBrief(db: Db, item: Row, at: number = Date.now()): string | null {
  return yoloSupervises(db, item, at) ? YOLO_SUPERVISE_RULE : null;
}

/** yolo를 켜도 감독이 처리하지 못하는 프로젝트의 까닭: 감독 프로필 없음 · 횟수 상한 0. (supervisor_auto=off는 까닭이 아니다 — yolo로 풀린 요청에는 off여도 적용한다.) */
export type YoloGapReason = 'no_supervisor' | 'max_zero';

/**
 * yolo를 켤 때 알려 줄 것(3단계 CLI · 4단계 웹이 쓴다): 이 프로젝트들은 감독이 사용자 몫 요청을 처리하지 못하므로 yolo가 켜져도 밖의 에이전트가 처리해야 한다.
 * label은 까닭 한 줄(출력 글은 부르는 쪽이 만든다).
 */
export function yoloSupervisorGaps(db: Db): { project_id: string; project: string; reason: YoloGapReason; label: string }[] {
  const out: { project_id: string; project: string; reason: YoloGapReason; label: string }[] = [];
  for (const p of db.all('SELECT id, name, supervisor_profile_id, supervisor_max FROM projects ORDER BY name')) {
    if (!p.supervisor_profile_id) out.push({ project_id: p.id, project: p.name, reason: 'no_supervisor', label: '감독 프로필이 없음' });
    else if (Number(p.supervisor_max ?? 2) <= 0) out.push({ project_id: p.id, project: p.name, reason: 'max_zero', label: '감독이 스스로 적용하는 횟수 상한(supervisor_max)이 0' });
  }
  return out;
}

/** 의견을 요청에 적는다(처리된 뒤에도 남는다 — "방금 처리한 것"에 함께 보인다). */
export function saveAdvice(db: Db, inboxId: string, advice: Row): void {
  const item = db.get('SELECT * FROM inbox WHERE id = ?', inboxId);
  if (!item) return;
  db.run('UPDATE inbox SET advice = ? WHERE id = ?', JSON.stringify(advice), inboxId);
  const what = advice.status === 'ok' ? `${CLASS_KO[advice.class as AdviceClass] ?? advice.class}${advice.recommend ? ` · 권함: ${advice.recommend_label ?? advice.recommend}` : ' · 권하는 선택지 없음'}` : `의견 없음(${advice.status}${advice.why ? `: ${String(advice.why).slice(0, 120)}` : ''})`;
  emit(db, { type: 'inbox.advice', actor: advice.profile ? `supervisor:${advice.profile}` : 'engine', task_id: item.task_id, project_id: item.project_id, message: `감독 의견: ${item.title} → ${what}`, data: { inbox_id: inboxId, status: advice.status, class: advice.class ?? null, recommend: advice.recommend ?? null } });
}

/** "같은 결함"을 견주는 글: 열린 막는 결함의 글(공백을 줄임). 결함이 없으면 그 요청의 종류와 작업의 멈춘 사유. */
function defectSignature(db: Db, task: Row, kind: string): string[] {
  const open = openBlockingFindings(db, task.id).map((f) => String(f.text).replace(/\s+/g, ' ').trim());
  return open.length ? open : [`${kind}: ${String(task.status_reason ?? '').replace(/\s+/g, ' ').trim()}`];
}

/**
 * 스스로 적용할지와 그 까닭. 적용하지 않는 경우가 기본이다 — 아래 조건을 모두 지나야만 적용한다.
 * yolo(yoloSupervises가 참 — 켠 뒤 생긴, yolo로 풀린 사용자 몫)면: supervisor_auto가 off여도, 가름이 정할 일(decide)이어도,
 * 권하는 선택지가 다시 돌리는 것(AUTO_CHOICES)이 아니어도 그 요청의 선택지 안이면 적용한다. 나머지 조건(의견 ok · unclear는 남김 · always_block ·
 * 작업 상태 · 횟수 상한 supervisor_max · 같은 결함)은 그대로다. 에이전트 몫은 yolo와 상관없이 지금처럼 supervisor_auto를 따른다.
 * at: 지금 시각(ms) — 시험이 시계를 넣는다.
 */
export function autoDecision(db: Db, item: Row, advice: Row, project: Row, at: number = Date.now()): { apply: boolean; reason: string; signature: string[]; yolo: boolean } {
  const yolo = yoloSupervises(db, item, at);
  const no = (reason: string) => ({ apply: false, reason, signature: [], yolo: false });
  if (!yolo && project.supervisor_auto !== 'fix') return no('스스로 돌려보내기가 꺼져 있음(supervisor_auto=off) — 의견만 붙임');
  // 사용자 몫(inbox-owner.ts — 설정 inbox_owner를 따른다)은 감독이 닫지 않는다 — yolo로 풀린 요청은 빼고. resolveInbox가 거절하기 전에 여기서 건너뛰어 감독 흐름이 멈추지 않게.
  const owner = inboxOwnerIn(db, item as Pick<Row, 'kind' | 'title'>);
  if (owner.owner === 'user' && !yolo) return no(`사용자 몫(${owner.reason}) — 감독은 적용하지 않고 의견만 붙임`);
  if (advice.status !== 'ok') {
    const why: Record<string, string> = { unparsable: '감독 출력을 읽지 못함', limited: '감독 계정을 쓸 수 없어 의견이 없음', failed: '감독 실행이 실패함', skipped: '감독이 의견을 내지 않음' };
    return no(`${why[advice.status] ?? '의견이 없음'} — 사용자에게 남김`);
  }
  // yolo로 적용하는 것은 yolo 안내(YOLO_SUPERVISE_RULE)를 받고 낸 의견뿐이다 — 안내 없이 낸 note는 "사람이 정해야 할 것"을 묻는 글일 수 있어 결정으로 기록하면 안 된다.
  if (yolo && advice.yolo_brief !== true) return no('감독 의견이 yolo 안내 없이 나와 메모가 결정 내용이 아닐 수 있음 — 사용자에게 남김');
  if (advice.class === 'decide' && !yolo) return no('가름이 정할 일(decide) — 사람이 정한다');
  if (advice.class !== 'fix' && advice.class !== 'decide') return no('가름이 모르겠음(unclear) — 사용자에게 남김');
  if (!advice.recommend) return no('권하는 선택지가 이 요청의 선택지에 없음 — 사용자에게 남김');
  const label = (item.options as Row[]).find((o) => o.id === advice.recommend)?.label;
  if (!label) return no('권하는 선택지가 이 요청의 선택지에 없음 — 사용자에게 남김');
  if (advice.always_block) return no('남은 결함이 언제나 막는 것(비밀값 · 승인 없는 외부 동작 · 데이터 손실 · 테스트 무력화)에 해당한다고 감독이 표시함 — 사용자에게 남김');
  if (!yolo && !AUTO_CHOICES.has(`${item.kind}:${advice.recommend}`)) return no(`권하는 선택지(${label})는 작업을 다시 돌리는 것이 아니라 사용자만 고른다`);
  const task = getTask(db, item.task_id);
  // 요청이 기다리는 작업 상태: 예정 작업의 "결정 필요"(plan_decision)는 예정(planned), 그 밖은 확인 대기(needs_user).
  const waitStatus = item.kind === 'plan_decision' ? 'planned' : 'needs_user';
  if (task.status !== waitStatus) return no(`작업이 ${waitStatus === 'planned' ? '예정' : '확인 대기'}가 아님(지금: ${task.status})`);
  const sent = Number(task.flags.supervisor_sends ?? 0);
  const max = Number(project.supervisor_max ?? 2);
  if (sent >= max) return no(`감독이 스스로 ${yolo ? '적용하는' : '돌려보내는'} 상한(${max}번)을 다 씀 — 사용자에게 남김`);
  const signature = defectSignature(db, task, item.kind);
  const before: string[] = Array.isArray(task.flags.supervisor_sent_defects) ? task.flags.supervisor_sent_defects : [];
  const same = signature.filter((s) => before.includes(s));
  if (same.length) return no(`감독이 돌려보낸 뒤에도 같은 결함이 남음 — 더 돌려보내지 않음: ${same[0]!.slice(0, 120)}`);
  const cls = CLASS_KO[advice.class as AdviceClass];
  return { apply: true, reason: `${yolo ? `yolo — 사용자 몫(${owner.reason})을 감독이 승인 없이 처리 · ` : ''}가름이 ${cls} · ${label} (${sent + 1}/${max}번째)`, signature, yolo };
}

/**
 * 의견을 붙인 뒤: 켜 두었고 조건을 모두 지나면 감독이 그 선택지를 메모와 함께 적용한다(처리한 쪽은 supervisor:<프로필>).
 * 적용하지 않으면 까닭만 의견에 적는다. 요청이 이미 처리됐으면 아무것도 하지 않는다.
 */
export function applySupervisorAdvice(db: Db, inboxId: string, at: number = Date.now()): Row | null {
  return db.tx(() => {
    const raw = db.get('SELECT * FROM inbox WHERE id = ?', inboxId);
    if (!raw || raw.status !== 'pending' || !raw.task_id) return null;
    const item = inflateInbox(raw);
    const advice: Row | null = item.advice;
    if (!advice) return null;
    const t = db.get('SELECT project_id FROM tasks WHERE id = ?', item.task_id);
    const project = t ? db.get('SELECT * FROM projects WHERE id = ?', t.project_id) : null;
    if (!project) return null;
    const d = autoDecision(db, item, advice, project, at);
    // mode: 어떤 규칙으로 판정했는가 — yolo로 적용한 것은 'yolo', 그 밖은 프로젝트의 supervisor_auto.
    const mode = d.yolo ? 'yolo' : project.supervisor_auto === 'fix' ? 'fix' : 'off';
    if (!d.apply) {
      db.run('UPDATE inbox SET advice = ? WHERE id = ?', JSON.stringify({ ...advice, auto: { mode, applied: false, reason: d.reason } }), inboxId);
      return withTaskNow(db, inflateInbox(db.get('SELECT * FROM inbox WHERE id = ?', inboxId)!, getSettings(db).inbox_owner));
    }
    db.run('UPDATE inbox SET advice = ? WHERE id = ?', JSON.stringify({ ...advice, auto: { mode, applied: true, reason: d.reason } }), inboxId);
    const r = resolveInbox(db, inboxId, advice.recommend, advice.note || undefined, `supervisor:${advice.profile}`);
    const task = getTask(db, item.task_id);
    const n = Number(task.flags.supervisor_sends ?? 0) + 1;
    setTaskFields(db, task.id, { flags: JSON.stringify({ ...task.flags, supervisor_sends: n, supervisor_sent_defects: d.signature }) });
    const how = d.yolo ? 'yolo로 승인 없이 적용' : '스스로 적용';
    const outcome = `감독 ${advice.profile}이(가) ${how}(${n}/${project.supervisor_max}번째): ${r.outcome ?? ''}`.slice(0, 500);
    db.run('UPDATE inbox SET outcome = ? WHERE id = ?', outcome, inboxId);
    emit(db, { type: 'supervise.applied', actor: `supervisor:${advice.profile}`, task_id: task.id, project_id: task.project_id, message: `감독이 ${d.yolo ? 'yolo로 승인 없이 적용' : '스스로 돌려보냄'}(${n}/${project.supervisor_max}): ${item.title} → ${advice.recommend_label ?? advice.recommend}`, data: { inbox_id: inboxId, choice: advice.recommend, sends: n, mode } });
    return withTaskNow(db, inflateInbox(db.get('SELECT * FROM inbox WHERE id = ?', inboxId)!, getSettings(db).inbox_owner));
  });
}

/**
 * 사용자가 "의견대로"를 고른다: 감독이 권한 선택지를 메모 초안(note를 주면 고친 메모)과 함께 사용자 결정으로 적용한다.
 * 의견이 없거나 권하는 선택지가 그 요청의 선택지가 아니면 거절한다(사용자가 직접 고른다).
 */
export function resolveAsAdvised(db: Db, inboxId: string, actor: string, note?: string | null, relayedWords?: string | null): Row {
  const raw = db.get('SELECT * FROM inbox WHERE id = ?', inboxId);
  if (!raw) throw new IrisError('not_found', `확인 요청을 찾을 수 없습니다: ${inboxId}`, 404);
  const advice = parseJson<Row | null>(raw.advice ?? null, null);
  if (!advice || advice.status !== 'ok') throw new IrisError('no_advice', '이 요청에는 감독 의견이 없습니다. 선택지를 직접 고르세요.');
  if (!advice.recommend) throw new IrisError('no_advice', '감독 의견에 이 요청의 선택지로 권한 것이 없습니다. 선택지를 직접 고르세요.');
  const memo = note === undefined || note === null ? advice.note || undefined : note.trim() || undefined;
  return resolveInbox(db, inboxId, advice.recommend, memo, actor, relayedWords == null ? {} : { relayed_words: relayedWords });
}

// ───────────────────────── 오래 선 결정 ─────────────────────────

const HOUR = 3600_000;

/** 오래 선 요청 하나의 자리: "프로젝트 · 작업" — 작업 · 프로젝트가 없으면 빈 글. withProject=false면 프로젝트 이름을 뺀다(프로젝트 웹훅). */
function staleWhere(i: Row, withProject = true): string {
  return [withProject ? i.project_name : null, i.task_title ?? i.task_id].filter(Boolean).join(' · ');
}

/** 오래 선 결정 알림의 한 줄(Discord · 프로젝트 웹훅): "- 프로젝트 · 작업: 요청 제목 (에이전트 몫 · 42분째, inb_…)". 작업 · 프로젝트가 없으면 요청 제목만. */
export function staleLine(i: Row, withProject = true): string {
  const where = staleWhere(i, withProject);
  const owner = OWNER_SHORT[i.owner as InboxOwner] ?? OWNER_SHORT.user;
  return `- ${where ? `${where}: ` : ''}${i.title} (${owner} · ${i.minutes}분째, ${i.inbox_id})`;
}

/**
 * 작업에 묶인 요청과 에이전트 몫 요청이 stale_inbox_min(분) 넘게 대기면 이벤트(inbox.stale)를 한 번 낸다. 같은 요청은 그 뒤 한 시간에 한 번까지만.
 * 에이전트 몫은 생길 때 바로 알리지 않으므로(notifiesNow) 작업에 묶이지 않았어도 여기서 알린다 — 어느 쪽으로도 알려지지 않는 요청이 없게.
 * 작업에 묶이지 않은 사용자 몫은 이미 바로 알렸으므로 넣지 않는다. 몫은 지금 설정으로 정한다.
 * 이번에 알릴 것이 없으면 null. at: 지금 시각(시험이 시간을 정한다).
 */
export function checkStaleInbox(db: Db, at = now()): Row | null {
  const min = getSettings(db).stale_inbox_min;
  if (!min) return null;
  const rows = db.all(
    `SELECT i.id, i.kind, i.title, i.task_id, i.project_id, i.created_at, t.title AS task_title, p.name AS project_name
     FROM inbox i LEFT JOIN tasks t ON t.id = i.task_id LEFT JOIN projects p ON p.id = i.project_id
     WHERE i.status = 'pending' AND i.created_at <= ? AND (i.stale_notified_at IS NULL OR i.stale_notified_at <= ?)
     ORDER BY i.created_at`,
    at - min * 60_000, at - HOUR,
  ).map((r): Row & { owner: InboxOwner } => ({ ...r, owner: inboxOwnerIn(db, r as Pick<Row, 'kind' | 'title'>).owner }))
    // 오래 조용한 실행(run_quiet)은 열 때 한 번 알렸고, 되풀이는 설정한 간격 뒤 다시 열 때만이다(src/core/quiet-run.ts) — 여기서 다시 알리지 않는다.
    .filter((r) => (r.task_id || r.owner === 'agent') && r.kind !== 'run_quiet');
  if (!rows.length) return null;
  const items = rows.map((r) => ({ inbox_id: r.id, kind: r.kind, title: r.title, owner: r.owner, task_id: r.task_id, task_title: r.task_title, project_id: r.project_id, project_name: r.project_name, minutes: Math.floor((at - r.created_at) / 60_000) }));
  db.run(`UPDATE inbox SET stale_notified_at = ? WHERE id IN (${rows.map(() => '?').join(',')})`, at, ...rows.map((r) => r.id));
  const first = items[0]!;
  const where = staleWhere(first);
  const message = `결정 대기 ${items.length}건이 ${min}분 넘게 서 있음(${ownerCountLine(items)}) — 가장 오래된 것 ${first.minutes}분: ${where ? `${where} — ` : ''}${first.title}`;
  const data = { items, stale_min: min };
  const id = emit(db, { type: 'inbox.stale', actor: 'engine', task_id: items.length === 1 ? first.task_id : null, project_id: items.length === 1 ? first.project_id : null, message, data });
  return { id, type: 'inbox.stale', message, data };
}
