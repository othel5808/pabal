// 대화 설정 바꾸기. 바꾸는 것은 사용자 조작(웹 고르기 · 사용자가 친 /명령)뿐이고, 에이전트 도구에는 없다.
// 승인 방식 · 대화 yolo는 턴 경계에서 적용한다: 쉬면 바로, 돌면 다음 턴부터(state.next_mode · state.next_yolo). 바뀔 때마다 기록 한 줄을 남긴다.
import type { Db, Row } from './db.ts';
import { IrisError, now } from './util.ts';
import { emit } from './events.ts';
import { CHAT_RUNNERS, CHAT_RUNNERS_SQL, PERMISSION_MODES, resolveRef } from './config.ts';
import { addMessage, createSession, getSession, patchSession, renameSession } from './sessions.ts';
import { turnActive, writeSettingRecord, type SettingApplied, type SettingChange } from './turn-boundary.ts';
import { buildCarry, carryPrefix } from './session-carry.ts';

export interface ModeChange {
  /** now: 바로 바뀜 · requested: 다음 턴부터 · withdrawn: 걸어 둔 것을 거둠 · unchanged: 이미 그 값 */
  applied: SettingApplied | 'unchanged';
  session: Row;
}

/**
 * 승인 방식을 바꾼다. actor는 'user:web' · 'user:cli'처럼 누가 바꿨는지.
 * 이미 걸린 승인 요청(확인함의 tool_approval)은 건드리지 않는다 — 바뀐 방식으로 자동 통과되지 않는다.
 */
export function changePermissionMode(db: Db, id: string, mode: string, actor: string): ModeChange {
  if (!(PERMISSION_MODES as readonly string[]).includes(mode)) throw new IrisError('bad_value', `승인 방식은 ${PERMISSION_MODES.join(' | ')} 중 하나여야 합니다.`);
  return db.tx(() => {
    const s = getSession(db, id);
    const { next_mode: next, ...rest } = (s.state ?? {}) as Row;
    const state = { ...rest, mode_touched: true };
    let applied: ModeChange['applied'];
    if (mode === s.permission_mode) {
      if (!next) {
        // 지금 값을 다시 고른 것도 사용자가 고른 것이다 — 기록은 남기지 않지만 mode_touched는 저장한다.
        if (s.state?.mode_touched !== true) patchSession(db, id, { state });
        return { applied: 'unchanged' as const, session: getSession(db, id) };
      }
      patchSession(db, id, { state });
      writeSettingRecord(db, id, { changes: [{ field: 'permission_mode', from: s.permission_mode, to: next.mode }], actor, applied: (applied = 'withdrawn') });
    } else if (turnActive(db, id)) {
      const requested_at = now();
      patchSession(db, id, { state: { ...state, next_mode: { mode, actor, requested_at } } });
      writeSettingRecord(db, id, { changes: [{ field: 'permission_mode', from: s.permission_mode, to: mode }], actor, applied: (applied = 'requested'), requested_at });
    } else {
      patchSession(db, id, { permission_mode: mode, state });
      writeSettingRecord(db, id, { changes: [{ field: 'permission_mode', from: s.permission_mode, to: mode }], actor, applied: (applied = 'now') });
    }
    return { applied, session: getSession(db, id) };
  });
}

// ───────────────────────── 대화의 yolo ─────────────────────────

/**
 * 대화 yolo를 켜고 끌 수 있는 이름표: 사용자가 터미널(iris chat)과 웹 화면에서 직접 한 조작뿐이다.
 * 에이전트(agent:* · ext-agent:*) · 메신저(user:discord:* 등) · 우편함 · 엔진은 켜지도 끄지도 못한다(이름표만 본다, 신원 확인이 아니다).
 */
export const SESSION_YOLO_ACTORS: readonly string[] = ['user:cli', 'user:web'];

/** 대화 yolo를 켜고 끌 수 있는 이름표가 아니면 거절한다(iris chat이 대화를 만들기 전 --yolo · 초안의 /yolo에도 쓴다). */
export function assertSessionYoloActor(actor: string): void {
  if (!SESSION_YOLO_ACTORS.includes(actor)) throw new IrisError('forbidden', '대화의 yolo는 사용자가 터미널(iris chat --yolo · /yolo)이나 웹 화면에서 직접 켜고 끕니다. 에이전트 · 메신저 · 우편함으로는 바꿀 수 없습니다.', 403);
}

export interface YoloChange {
  /** now: 바로 바뀜 · requested: 다음 턴부터 · withdrawn: 걸어 둔 것을 거둠 · unchanged: 이미 그 값 */
  applied: SettingApplied | 'unchanged';
  session: Row;
  /** 계획 방식에서 켤 때 달라지는 것을 알리는 한 줄. 그 밖에는 null. */
  note: string | null;
}

export const YOLO_FROM_PLAN_NOTE = '이 대화는 계획(읽기만) 방식입니다 — yolo를 켜면 파일 쓰기 · 명령 실행 · 작업 폴더 밖 쓰기까지 묻지 않고 실행합니다. 끄면 다시 읽기만 합니다.';

/**
 * 대화 세션 하나의 yolo를 켜고 끈다. 승인 방식(permission_mode)은 건드리지 않는다 — 끄면 켜기 전의 방식 그대로다.
 * 적용은 승인 방식 바꾸기(changePermissionMode)와 같다: 쉬면 바로, 돌면 다음 턴부터(state.next_yolo — applyNextMode가 옮긴다).
 * 실제로 바뀌면 저장된 시스템 글을 비워 다음 요청이 "지금 승인 방식" 줄을 새로 만든다. 바뀔 때마다 기록 한 줄 · 사건(session.settings).
 */
export function setSessionYolo(db: Db, id: string, on: boolean, actor: string): YoloChange {
  assertSessionYoloActor(actor);
  return db.tx(() => {
    const s = getSession(db, id);
    if (s.kind !== 'chat') throw blockedError({ code: 'not_chat', message: '사용자 대화에서만 yolo를 켜고 끌 수 있습니다.' });
    const cur = Boolean(s.yolo);
    const { next_yolo: next, ...state } = (s.state ?? {}) as Row;
    const note = on && s.permission_mode === 'plan' ? YOLO_FROM_PLAN_NOTE : null;
    let applied: YoloChange['applied'];
    if (on === cur) {
      if (!next) return { applied: 'unchanged' as const, session: s, note: null };
      patchSession(db, id, { state });
      writeSettingRecord(db, id, { changes: [{ field: 'yolo', from: cur, to: Boolean(next.on) }], actor, applied: (applied = 'withdrawn') });
      return { applied, session: getSession(db, id), note: null };
    }
    if (turnActive(db, id)) {
      const requested_at = now();
      patchSession(db, id, { state: { ...state, next_yolo: { on, actor, requested_at } } });
      writeSettingRecord(db, id, { changes: [{ field: 'yolo', from: cur, to: on }], actor, applied: (applied = 'requested'), requested_at });
    } else {
      patchSession(db, id, { yolo: on ? 1 : 0, system: '', state });
      writeSettingRecord(db, id, { changes: [{ field: 'yolo', from: cur, to: on }], actor, applied: (applied = 'now') });
    }
    return { applied, session: getSession(db, id), note };
  });
}

// ───────────────────────── 프로젝트 · 프로필 (첫 메시지 전에만) ─────────────────────────

const MODE_RANK: Record<string, number> = { plan: 0, ask: 1, edit: 2, auto: 3 };
/** 두 승인 방식 중 좁은 쪽(plan < ask < edit < auto). */
export const lowerMode = (a: string, b: string): string => ((MODE_RANK[a] ?? 0) <= (MODE_RANK[b] ?? 0) ? a : b);

const isChatRunner = (p: Row | null | undefined): boolean => Boolean(p && (CHAT_RUNNERS as readonly string[]).includes(p.runner));

/**
 * 아무것도 고르지 않은 새 대화의 프로필: 프로젝트의 기본 프로필이 대화용(native · claude · codex · agy)이면 그것,
 * 아니면 대화용 프로필 중 native 먼저 · 오래된 것 먼저. 없으면 null.
 */
export function defaultChatProfile(db: Db, project: string | null | undefined): Row | null {
  const p = project ? resolveRef(db, 'projects', project, '프로젝트') : null;
  if (p?.default_profile_id) {
    const d = db.get('SELECT * FROM profiles WHERE id = ?', p.default_profile_id);
    if (isChatRunner(d)) return d!;
  }
  return db.get(`SELECT * FROM profiles WHERE runner IN (${CHAT_RUNNERS_SQL}) ORDER BY (runner != 'native'), created_at, name LIMIT 1`) ?? null;
}

export const NO_PROFILE_MESSAGE = '대화에 쓸 수 있는 프로필이 없습니다. 계정과 프로필을 먼저 만드세요';

/** 대화에 턴이 하나라도 있으면(어떤 상태든) 시작한 것이다. */
export function sessionStarted(db: Db, id: string): boolean {
  return Boolean(db.get('SELECT 1 FROM turns WHERE session_id = ? LIMIT 1', id));
}

export interface Blocked { code: string; message: string }

/** 프로젝트 · 프로필을 바꿀 수 없는 이유. 바꿀 수 있으면 null. 순서대로 처음 걸린 것 하나. */
function blockedReason(db: Db, s: Row, field: 'project' | 'profile'): Blocked | null {
  if (s.kind !== 'chat') return { code: 'not_chat', message: '사용자 대화에서만 바꿀 수 있습니다.' };
  if (turnActive(db, s.id)) return { code: 'busy', message: '요청이 끝난 뒤에 바꿀 수 있습니다. 지금 끝내려면 멈춤을 누르세요' };
  if (sessionStarted(db, s.id))
    return field === 'project'
      ? { code: 'started', message: '첫 메시지를 보낸 뒤에는 프로젝트를 바꿀 수 없습니다. 이어 가기(/continue project …)로 새 대화를 여세요' }
      : { code: 'profile_started', message: '첫 메시지를 보낸 뒤에는 프로필을 바꿀 수 없습니다. 이어 가기(/continue profile …)로 새 대화를 여세요' };
  if (db.get("SELECT 1 FROM handoffs WHERE (from_session = ? OR to_session = ?) AND status = 'open' LIMIT 1", s.id, s.id)) return { code: 'open_handoff', message: '넘기거나 넘겨받은 일이 끝나지 않았습니다.' };
  if (db.get("SELECT 1 FROM procs WHERE session_id = ? AND status = 'running' LIMIT 1", s.id)) return { code: 'procs_running', message: '이 대화가 띄운 백그라운드 프로세스가 돌고 있습니다.' };
  if (db.get('SELECT 1 FROM channel_sessions WHERE session_id = ? LIMIT 1', s.id)) return { code: 'discord_bound', message: 'Discord 채널에 묶인 대화입니다. 채널 설정에서 바꾸세요.' };
  return null;
}

/** 모델을 바꿀 수 없는 이유. 첫 메시지 뒤에도 바꿀 수 있다 — 사용자 대화가 아니거나 도는 중일 때만 막는다. */
function modelBlockedReason(db: Db, s: Row): Blocked | null {
  if (s.kind !== 'chat') return { code: 'not_chat', message: '사용자 대화에서만 바꿀 수 있습니다.' };
  if (turnActive(db, s.id)) return { code: 'busy', message: '요청이 끝난 뒤에 바꿀 수 있습니다. 지금 끝내려면 멈춤을 누르세요' };
  return null;
}

const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/@[\]+-]{0,127}$/;

/**
 * 모델 이름 검사: 앞뒤 공백을 떼고, 영문 · 숫자로 시작하고 영문 · 숫자 · `. _ : / @ [ ] + -`만, 128자까지.
 * 값이 CLI 인자(--model · -m)로 넘어가므로 `-`로 시작하거나 공백 · 줄바꿈이 든 값을 받지 않는다. 실제로 있는 모델인지는 보지 않는다.
 * 어긋나면 400 bad_value. 고친 이름(공백 뗀 것)을 돌려준다.
 */
export function checkModelName(v: unknown): string {
  const name = typeof v === 'string' ? v.trim() : '';
  if (!MODEL_NAME.test(name)) throw new IrisError('bad_value', '모델 이름은 영문 · 숫자로 시작하고 영문 · 숫자 · . _ : / @ [ ] + - 만 128자까지 쓸 수 있습니다.');
  return name;
}

/** 모델 값 해석: undefined = 바꾸지 않음, null · '' · 공백 = 프로필 기본(null로 돌려줌), 글 = 검사한 이름. */
function modelPatch(v: unknown): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || (typeof v === 'string' && v.trim() === '')) return null;
  return checkModelName(v);
}

const modelLabel = (m: unknown): string => (m ? String(m) : '기본 모델');

const blockedError = (b: Blocked) => new IrisError(b.code, b.message, 409);

/** 대화용 프로필을 찾는다. 대화에 못 쓰는 실행기면 409 no_profile. */
function chatProfile(db: Db, ref: string): Row {
  const p = resolveRef(db, 'profiles', ref, '프로필');
  if (!isChatRunner(p)) throw new IrisError('no_profile', `"${p.name}"은(는) 대화에 쓸 수 없는 프로필입니다(${p.runner}). native · claude · codex · agy 실행기 프로필을 고르세요.`, 409);
  return p;
}

/** "-" · null · 빈 값은 프로젝트 없음(기본 작업 공간). undefined는 "바꾸지 않음". */
const noProject = (v: unknown): boolean => v === null || v === '' || v === '-';

function projectOf(db: Db, ref: unknown): Row | null {
  return noProject(ref) ? null : resolveRef(db, 'projects', String(ref), '프로젝트');
}

const projectLabel = (db: Db, id: string | null): string => (id ? String(db.get<{ name: string }>('SELECT name FROM projects WHERE id = ?', id)?.name ?? id) : '기본 작업 공간');
const profileLabel = (db: Db, id: string): string => String(db.get<{ name: string }>('SELECT name FROM profiles WHERE id = ?', id)?.name ?? id);

export interface SettingsPatch {
  project?: string | null;
  profile?: string;
  permission_mode?: string;
  title?: string;
  /** undefined = 바꾸지 않음, null · '' = 프로필 기본(그 프로필의 model, 비어 있을 수 있음), 글 = 그 모델. 첫 메시지 뒤에도 바꾼다. */
  model?: string | null;
  /** 대화 yolo 켜고 끄기(setSessionYolo — 사용자 이름표 user:cli · user:web만). undefined = 바꾸지 않음. */
  yolo?: boolean;
}
export interface SettingsResult { session: Row; changes: SettingChange[]; mode_change: ModeChange['applied'] | null; yolo_change: YoloChange['applied'] | null; yolo_note: string | null }

/**
 * 대화 설정 바꾸기(웹 PATCH · CLI /명령). 프로젝트 · 프로필은 첫 메시지 전에만, 승인 방식은 턴 경계에서.
 * 먼저 모두 검사하고, 하나라도 막히면 아무것도 바꾸지 않는다. 바뀐 것마다 기록 한 줄.
 */
export function changeSessionSettings(db: Db, id: string, patch: SettingsPatch, actor: string): SettingsResult {
  if (patch.permission_mode !== undefined && !(PERMISSION_MODES as readonly string[]).includes(patch.permission_mode)) throw new IrisError('bad_value', `승인 방식은 ${PERMISSION_MODES.join(' | ')} 중 하나여야 합니다.`);
  const model = modelPatch(patch.model);
  if (patch.yolo !== undefined && typeof patch.yolo !== 'boolean') throw new IrisError('bad_value', 'yolo는 true | false여야 합니다.');
  if (patch.yolo !== undefined) assertSessionYoloActor(actor);
  return db.tx(() => {
    const s = getSession(db, id);
    const changes: SettingChange[] = [];
    const project = patch.project !== undefined ? projectOf(db, patch.project) : undefined;
    const projectMoves = project !== undefined && (project?.id ?? null) !== (s.project_id ?? null);
    const profile = patch.profile !== undefined && patch.profile !== null ? chatProfile(db, String(patch.profile)) : undefined;
    const profileMoves = profile !== undefined && profile.id !== s.profile_id;
    if (projectMoves) {
      const b = blockedReason(db, s, 'project');
      if (b) throw blockedError(b);
    }
    if (profileMoves) {
      const b = blockedReason(db, s, 'profile');
      if (b) throw blockedError(b);
    }
    // 모델은 프로필을 (바꾼다면 바꾼 뒤의) 기준으로 견준다. 바뀌는 경우에만 막힘을 본다.
    const modelTo = model === undefined ? undefined : model ?? ((profileMoves ? profile!.model : db.get<{ model: string | null }>('SELECT model FROM profiles WHERE id = ?', s.profile_id)?.model) ?? null);
    const modelMoves = modelTo !== undefined && modelTo !== (profileMoves ? profile!.model ?? null : s.model ?? null);
    if (modelMoves) {
      const b = modelBlockedReason(db, s);
      if (b) throw blockedError(b);
    }

    if (typeof patch.title === 'string') renameSession(db, id, patch.title, actor);

    if (projectMoves) {
      const cur = getSession(db, id);
      const { allow: _allow, ...state } = (cur.state ?? {}) as Row;
      const to = project?.id ?? null;
      // 시스템 프롬프트(폴더 · 교훈)와 허용 기억은 옛 폴더 기준이라 비운다. 다음 턴이 새로 만든다.
      patchSession(db, id, { project_id: to, cwd: project?.path ?? `${db.home}/workspace`, system: '', state });
      const c: SettingChange = { field: 'project', from: s.project_id ?? null, to, from_label: projectLabel(db, s.project_id ?? null), to_label: projectLabel(db, to) };
      writeSettingRecord(db, id, { changes: [c], actor, applied: 'now' });
      changes.push(c);
    }

    if (profileMoves) {
      const cur = getSession(db, id);
      const { cli_session: _cli, ...state } = (cur.state ?? {}) as Row;
      patchSession(db, id, { profile_id: profile!.id, model: profile!.model ?? null, system: '', state });
      const c: SettingChange = { field: 'profile', from: s.profile_id, to: profile!.id, from_label: profileLabel(db, s.profile_id), to_label: String(profile!.name) };
      writeSettingRecord(db, id, { changes: [c], actor, applied: 'now' });
      changes.push(c);
      // 사용자가 승인 방식을 직접 고른 적이 없으면 새 프로필 것을 따르되, 지금보다 넓히지 않는다.
      if (patch.permission_mode === undefined && cur.state?.mode_touched !== true) {
        const mode = lowerMode(String(profile!.permission_mode), String(cur.permission_mode));
        if (mode !== cur.permission_mode) {
          patchSession(db, id, { permission_mode: mode });
          const m: SettingChange = { field: 'permission_mode', from: cur.permission_mode, to: mode };
          writeSettingRecord(db, id, { changes: [m], actor, applied: 'now' });
          changes.push(m);
        }
      }
    }

    if (modelMoves) {
      // 실행기 세션(state.cli_session)은 그대로 둔다 — 같은 대화를 다음 턴부터 새 모델로 이어 간다.
      const from = getSession(db, id).model ?? null;
      patchSession(db, id, { model: modelTo });
      const c: SettingChange = { field: 'model', from, to: modelTo, from_label: modelLabel(from), to_label: modelLabel(modelTo) };
      writeSettingRecord(db, id, { changes: [c], actor, applied: 'now' });
      changes.push(c);
    }

    let mode_change: ModeChange['applied'] | null = null;
    if (patch.permission_mode !== undefined) {
      const before = getSession(db, id).permission_mode;
      mode_change = changePermissionMode(db, id, patch.permission_mode, actor).applied;
      if (mode_change === 'now') changes.push({ field: 'permission_mode', from: before, to: patch.permission_mode });
    }
    let yolo_change: YoloChange['applied'] | null = null;
    let yolo_note: string | null = null;
    if (patch.yolo !== undefined) {
      const before = Boolean(getSession(db, id).yolo);
      const r = setSessionYolo(db, id, patch.yolo, actor);
      yolo_change = r.applied;
      yolo_note = r.note;
      if (yolo_change === 'now') changes.push({ field: 'yolo', from: before, to: patch.yolo });
    }
    return { session: getSession(db, id), changes, mode_change, yolo_change, yolo_note };
  });
}

/**
 * 화면 · CLI가 설정 줄을 그릴 때 쓰는 상태: 지금 값, 걸어 둔 승인 방식, 바꿀 수 있는지와 막힌 이유, 이어 온 발췌의 크기.
 * 발췌 원문은 싣지 않는다(기록의 handover 줄과 state에 있다).
 */
export function settingsState(db: Db, id: string): Row {
  const s = getSession(db, id);
  const profile = db.get('SELECT id, name, runner, model, permission_mode FROM profiles WHERE id = ?', s.profile_id) ?? null;
  const project = s.project_id ? db.get('SELECT id, name, path FROM projects WHERE id = ?', s.project_id) ?? null : null;
  const carry = s.state?.carry as Row | undefined;
  return {
    session_id: s.id,
    kind: s.kind,
    project,
    cwd: s.cwd,
    profile,
    model: s.model ?? profile?.model ?? null,
    // 대화의 모델이 프로필의 모델과 같으면(둘 다 비어도) 프로필 기본. 출처는 저장하지 않고 견줘 낸다.
    model_source: (s.model ?? null) === (profile?.model ?? null) ? 'profile' : 'session',
    permission_mode: s.permission_mode,
    next_mode: s.state?.next_mode ?? null,
    yolo: Boolean(s.yolo),
    next_yolo: s.state?.next_yolo ?? null,
    mode_touched: s.state?.mode_touched === true,
    started: sessionStarted(db, s.id),
    busy: turnActive(db, s.id),
    blocked: { project: blockedReason(db, s, 'project'), profile: blockedReason(db, s, 'profile'), permission_mode: null, model: modelBlockedReason(db, s), yolo: s.kind === 'chat' ? null : { code: 'not_chat', message: '사용자 대화에서만 yolo를 켜고 끌 수 있습니다.' } },
    carry: carry ? { from_session: carry.from_session, from_title: carry.from_title ?? null, chars: carry.chars ?? 0, omitted: carry.omitted ?? 0, delivered_at: carry.delivered_at ?? null } : null,
  };
}

/**
 * 새 대화로 이어 가기: 옛 대화는 그대로 두고, 고른 프로젝트 · 프로필로 새 대화를 만들어 발췌(state.carry)를 들려 보낸다.
 * 주지 않은 칸은 옛 대화 것. 승인 방식은 옛 값과 새 프로필 기본값 중 좁은 쪽. 허용 기억 · 실행기 세션 · 넘긴 일은 옮기지 않는다.
 * yolo도 옮기지 않는다 — 새 대화는 꺼짐으로 시작하고, 필요하면 사용자가 다시 켠다.
 */
export function continueSession(db: Db, id: string, input: { project?: string | null; profile?: string }, actor: string): Row {
  return db.tx(() => {
    const old = getSession(db, id);
    if (old.kind !== 'chat') throw blockedError({ code: 'not_chat', message: '사용자 대화에서만 이어 갈 수 있습니다.' });
    const project = input.project !== undefined ? projectOf(db, input.project) : old.project_id ? resolveRef(db, 'projects', old.project_id, '프로젝트') : null;
    const profile = chatProfile(db, input.profile !== undefined && input.profile !== null ? String(input.profile) : old.profile_id);
    const carry = buildCarry(db, old.id);
    const mode = lowerMode(String(old.permission_mode), String(profile.permission_mode));
    const title = `이어서: ${String(old.title ?? '')}`.slice(0, 120);
    const n = createSession(db, { profile: profile.id, project: project?.id ?? null, permission_mode: mode, title }, actor);
    patchSession(db, n.id, { state: { carry } });
    const text = `[하네스] 이어 온 대화 — 「${carry.from_title}」에서 사람 · 에이전트의 글 ${carry.chars}자를 발췌해 들고 옴${carry.omitted ? `(${carry.omitted}자 생략)` : ''}. 첫 요청과 함께 참고 자료로 한 번 건넨다.`;
    const meta: Row = { from_session: old.id, from_title: carry.from_title, chars: carry.chars, omitted: carry.omitted, actor, project_id: project?.id ?? null, profile_id: profile.id, permission_mode: mode };
    const mid = addMessage(db, n.id, 'user', [{ type: 'text', text }], { kind: 'handover', meta });
    db.run('UPDATE messages SET active = 0 WHERE id = ?', mid);
    emit(db, { type: 'session.continued', actor, project_id: project?.id ?? null, message: `이어 가기: ${old.title} → 새 대화(${profile.name}, ${projectLabel(db, project?.id ?? null)})`, data: { session_id: n.id, from_session: old.id, chars: carry.chars, omitted: carry.omitted } });
    return getSession(db, n.id);
  });
}

/** 아직 건네지 않은 발췌가 있으면 요청 앞에 붙일 글. 표시는 남기지 않는다(CLI 실행기는 실제로 건넨 뒤 markCarryDelivered). */
export function pendingCarry(db: Db, id: string): string | null {
  const s = getSession(db, id);
  const c = s.state?.carry as Row | undefined;
  if (!c || c.delivered_at || s.kind !== 'chat') return null;
  return carryPrefix({ from_session: String(c.from_session), from_title: String(c.from_title ?? ''), text: String(c.text ?? ''), omitted: Number(c.omitted ?? 0) });
}

/** 발췌를 건넸다고 남긴다(at = 실행기에 요청을 보낸 때). 이미 남았으면 그대로 둔다. */
export function markCarryDelivered(db: Db, id: string, at: number = now()): void {
  db.tx(() => {
    const s = getSession(db, id);
    const c = s.state?.carry as Row | undefined;
    if (!c || c.delivered_at) return;
    patchSession(db, id, { state: { ...s.state, carry: { ...c, delivered_at: at } } });
  });
}

/**
 * 이어 온 대화의 첫 턴에서 부른다(native): 아직 건네지 않은 발췌가 있으면 요청 앞에 붙일 글을 돌려주고 delivered_at을 남긴다.
 * native는 발췌가 사용자 메시지에 함께 기록돼 계정 대기 뒤에도 대화 기록으로 모델에게 간다. 한 번 건넨 뒤에는 null.
 */
export function takeCarry(db: Db, id: string): string | null {
  return db.tx(() => {
    const text = pendingCarry(db, id);
    if (text) markCarryDelivered(db, id);
    return text;
  });
}
