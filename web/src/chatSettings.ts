// 웹 대화 화면의 설정 줄과 입력칸 /명령(docs/chat-settings-plan.md 5.5). 보이는 글과 "고를 수 있는지"는 여기서 정하고,
// 화면(pages/Chat.tsx)은 그리기만 한다. 화면 없이 시험한다(test/chat-settings-row.test.ts).
// 바꿀 수 있는지의 최종 판단은 서버다(GET /api/sessions/:id 의 settings.blocked, PATCH의 409). 여기서는 서버가 준 것을 보여 준다.
// 설정 값은 주소(경로 · 쿼리 · #)에서 읽지 않는다 — 서버 응답과 사용자가 고른 것만.
import {COMMAND_HELP, parseCommand} from '../../src/core/chat-commands.ts';
import {MODE_SHORT, nextModeText} from './settingLine.ts';
import {onOffText, yoloResultText} from './chatYolo.ts';
import {historyBusyText} from './chatRollback.ts';
import type {GoalCommand} from './chatGoal.ts';
import type {StatusCommand} from './chatContext.ts';

type Ref = {id: string; name: string; [k: string]: unknown};
export type ProjectRef = Ref & {path?: string};
export type ProfileRef = Ref & {runner: string; model?: string | null; permission_mode?: string; account_id?: string | null};
export type Blocked = {code: string; message: string} | null;

/** GET /api/sessions/:id 의 settings(src/core/session-settings.ts settingsState). */
export interface SettingsState {
  session_id: string;
  kind: string;
  project: ProjectRef | null;
  cwd: string;
  profile: ProfileRef | null;
  model: string | null;
  /** 모델의 출처: profile = 프로필 기본, session = 이 대화에서 고름. 옛 응답에는 없을 수 있다. */
  model_source?: 'profile' | 'session' | string;
  permission_mode: string;
  next_mode: {mode?: string; [k: string]: unknown} | null;
  /** 대화의 yolo(대화 yolo 4/4). 옛 응답에는 없을 수 있다 — 꺼짐으로 본다. */
  yolo?: boolean;
  /** 도는 중에 걸어 둔 yolo 바꾸기(다음 턴부터). */
  next_yolo?: {on?: boolean; [k: string]: unknown} | null;
  started: boolean;
  busy: boolean;
  blocked: {project: Blocked; profile: Blocked; permission_mode: Blocked; model?: Blocked; yolo?: Blocked};
  carry?: unknown;
  [k: string]: unknown;
}

/** 프로젝트 고르기의 "기본 작업 공간"(프로젝트 없음). 서버도 "-"를 프로젝트 없음으로 받는다. */
export const NO_PROJECT = '-';
/** 프로젝트 고르기 목록 끝의 "프로젝트 추가…" — 고르면 프로젝트 화면으로 간다(대화에서 만들지 않는다). */
export const ADD_PROJECT = '__add_project__';
export const PROCESS_NOTE = '이전 명령이 띄워 둔 프로세스는 그때 권한으로 계속 돌 수 있습니다.';
const CHAT_RUNNERS = ['native', 'claude', 'codex', 'agy'];

export const modeLabel = (m: string | null | undefined): string => MODE_SHORT[String(m)] ?? String(m ?? '');
const runnerText = (runner: string): string => (runner === 'native' ? 'native' : `${runner} CLI`);
export const projectLabel = (p: ProjectRef | null | undefined): string => p?.name ?? '기본 작업 공간';
export const profileLabel = (p: ProfileRef | null | undefined, model?: string | null): string => (p ? `${p.name} · ${runnerText(p.runner)} · ${model ?? p.model ?? '기본 모델'}` : '프로필 없음');

/** 대화 머리줄 둘째 줄(GET /api/sessions/:id 응답에서). 모델이 비면(프로필 · 실행기 기본) "기본 모델" — 설정 줄(profileLabel)과 같은 말. */
export interface SessionHead {
  profile?: {name: string} | null;
  model?: string | null;
  project?: {name: string} | null;
  cwd: string;
  input_tokens: number;
  output_tokens: number;
}
export const sessionHeadText = (d: SessionHead): string =>
  `${d.profile?.name} · ${d.model || '기본 모델'} · ${d.project?.name ?? '기본 작업 공간'} · ${d.cwd} · 토큰 ${d.input_tokens.toLocaleString()}/${d.output_tokens.toLocaleString()}`;

/** pick: 지금 고를 수 있음 · continue: 첫 메시지 뒤라 "이어 가기" · "새 대화"만 · blocked: 서버가 막음(이유를 보임). */
export type FieldState = 'pick' | 'continue' | 'blocked';
export interface FieldView {
  label: string;
  state: FieldState;
  reason: string | null;
}
/** 설정 줄의 "모델" 칸. 첫 메시지 뒤에도 고른다 — 이어 가기가 없고, 서버가 막았을 때(요청 중 등)만 까닭과 함께 막는다. */
export interface ModelFieldView {
  /** 보일 글: 프로필 기본이면 "<모델 또는 기본 모델> (프로필 기본)", 이 대화에서 고른 것이면 그 이름. */
  label: string;
  /** 고르기의 지금 값: 프로필 기본이면 PROFILE_MODEL_OPTION, 아니면 모델 이름. */
  value: string;
  /** 모델 선택 창에 쓸 실행기 · 프로필의 모델 · 이 대화에서 고른 모델(프로필 기본이면 null). */
  runner: string | null;
  profileModel: string | null;
  current: string | null;
  state: 'pick' | 'blocked';
  reason: string | null;
}
export interface SettingsView {
  project: FieldView;
  profile: FieldView;
  model: ModelFieldView;
  /** 막힌(blocked) 칸의 까닭을 프로젝트 · 프로필 · 모델 차례로 모은 것 — 같은 글은 한 번만. 설정 줄 아래에 한 줄씩 보인다(이어 가기 까닭은 넣지 않는다). */
  notes: string[];
  folder: string;
  mode: {value: string; label: string; next: string | null; canUndo: boolean; note: string};
  /** 대화 yolo: 지금 값, 걸어 둔 바꾸기 글("다음 턴부터 YOLO 켜짐"), 서버가 막은 까닭. */
  yolo: {on: boolean; next: string | null; blocked: string | null};
}

/** 지금 yolo 값 — 도는 중에 걸어 둔 것이 있으면 그것(iris chat의 /yolo와 같은 규칙). */
const yoloNow = (s: SettingsState): boolean => (s.next_yolo ? Boolean(s.next_yolo.on) : Boolean(s.yolo));

/** 서버가 "첫 메시지 뒤라 못 바꾼다"고 막은 것. 이때만 이어 가기를 낸다 — 요청 중 · 넘긴 일 · 하위 대화 등 다른 이유면 이유를 보이고 막는다. */
const STARTED = ['started', 'profile_started'];
const continuable = (b: Blocked): boolean => Boolean(b && STARTED.includes(b.code));

function field(label: string, b: Blocked): FieldView {
  if (continuable(b)) return {label, state: 'continue', reason: b!.message};
  if (b) return {label, state: 'blocked', reason: b.message};
  return {label, state: 'pick', reason: null};
}

/** 모델의 출처. 옛 응답(model_source 없음)이면 프로필의 모델과 견준다(서버 settingsState와 같은 규칙). */
const modelFromProfile = (s: SettingsState): boolean => (s.model_source ? s.model_source !== 'session' : (s.model ?? null) === (s.profile?.model ?? null));

/** 모델 칸 글: 프로필 기본이면 "<모델 또는 기본 모델> (프로필 기본)", 고른 것이면 그 이름. 초안(chatDraft.ts)도 같이 쓴다. */
export const modelFieldLabel = (model: string | null | undefined, fromProfile: boolean): string => (fromProfile ? `${model || '기본 모델'} (프로필 기본)` : String(model));

function modelField(s: SettingsState): ModelFieldView {
  const fromProfile = modelFromProfile(s) || !s.model;
  const b = s.blocked?.model ?? null;
  return {
    label: modelFieldLabel(s.model, fromProfile),
    value: fromProfile ? PROFILE_MODEL_OPTION : String(s.model),
    runner: s.profile?.runner ?? null,
    profileModel: s.profile?.model ?? null,
    current: fromProfile ? null : String(s.model),
    state: b ? 'blocked' : 'pick',
    reason: b?.message ?? null,
  };
}

/** 설정 줄에 보일 것. */
export function settingsView(s: SettingsState): SettingsView {
  const project = field(projectLabel(s.project), s.blocked?.project ?? null);
  // 프로필 칸은 프로필 자신의 모델 — 이 대화의 모델은 모델 칸에 보인다.
  const profile = field(profileLabel(s.profile), s.blocked?.profile ?? null);
  const model = modelField(s);
  const notes: string[] = [];
  for (const f of [project, profile, model]) if (f.state === 'blocked' && f.reason && !notes.includes(f.reason)) notes.push(f.reason);
  return {
    project,
    profile,
    model,
    notes,
    folder: s.cwd,
    mode: {value: s.permission_mode, label: modeLabel(s.permission_mode), next: nextModeText(s.next_mode), canUndo: Boolean(s.next_mode?.mode), note: PROCESS_NOTE},
    yolo: {on: Boolean(s.yolo), next: s.next_yolo ? `다음 턴부터 YOLO ${onOffText(Boolean(s.next_yolo.on))}` : null, blocked: s.blocked?.yolo?.message ?? null},
  };
}

export interface Option {
  value: string;
  label: string;
  description?: string;
}

export function projectOptions(projects: ProjectRef[]): Option[] {
  return [
    {value: NO_PROJECT, label: '기본 작업 공간', description: '프로젝트 없이 Iris의 작업 공간에서'},
    ...projects.map(p => ({value: p.id, label: p.name, description: p.path})),
    {value: ADD_PROJECT, label: '프로젝트 추가…', description: '프로젝트 화면에서 폴더를 등록합니다'},
  ];
}

/** 대화에 쓸 수 있는 프로필만, native 먼저(서버 defaultChatProfile과 같은 순서). /profile <번호>도 이 순서다. */
export function chatProfiles<T extends ProfileRef>(profiles: T[]): T[] {
  return profiles.filter(p => CHAT_RUNNERS.includes(p.runner)).sort((a, b) => Number(a.runner !== 'native') - Number(b.runner !== 'native'));
}

export function profileOptions(profiles: ProfileRef[]): Option[] {
  // 고른 값이 설정 줄에 그대로 보이므로 이름표에 실행기 · 모델을 함께 적는다.
  return chatProfiles(profiles).map(p => ({value: p.id, label: profileLabel(p), description: p.permission_mode ? `기본 승인 방식 ${modeLabel(p.permission_mode)}` : undefined}));
}

// ───────────────────────── 입력칸 /명령 ─────────────────────────

/** model: 글 = 그 모델, null = 프로필 기본. */
export type PatchBody = {project?: string | null; profile?: string; permission_mode?: string; model?: string | null; yolo?: boolean};
export type ContinueBody = {project?: string | null; profile?: string};
export type InputAction =
  | {kind: 'none'}
  | {kind: 'send'; text: string}
  /** confirm: 'yolo'면 보내기 전에 켜기 확인 대화상자를 거친다(대화 yolo 켜기). */
  | {kind: 'patch'; body: PatchBody; confirm?: 'yolo'}
  | {kind: 'continue'; body: ContinueBody}
  /** 되돌리기(/rollback · /undo · /retry): 화면이 목록 · 미리 보기 · 확인 대화상자를 연다(web/src/chatRollback.ts). */
  | {kind: 'history'; command: {type: 'rollback'; n: number | null; file: string | null} | {type: 'undo'} | {type: 'retry'}}
  /** 지속 목표(/goal · /goal <글> · /goal off · /goal --max N): 화면이 서버에 보낸다(web/src/chatGoal.ts). */
  | {kind: 'goal'; command: GoalCommand}
  /** 상태 보기(/context · /agents): 화면이 서버에서 읽어 결과 줄로 보인다(web/src/chatContext.ts). 모델에게 보내지 않는다. */
  | {kind: 'status'; command: StatusCommand}
  | {kind: 'info'; message: string}
  | {kind: 'error'; message: string};

export interface InputContext {
  settings: SettingsState;
  projects: ProjectRef[];
  profiles: ProfileRef[];
  /** 요청이 도는 중인가(대기 · 실행 · 승인 대기 — 화면의 isBusy). settings.busy와 함께 보고 /rollback <번호> · /undo · /retry를 보내기 전에 거절한다(서버도 409 busy로 거절한다). */
  busy?: boolean;
}

/** 번호면 목록의 그 항목 id, 아니면 받은 그대로(이름 · id — 서버가 찾는다). "-"는 프로젝트 없음. */
function pick(list: Ref[], value: string): string {
  if (/^\d+$/.test(value)) {
    const n = Number(value);
    if (n >= 1 && n <= list.length) return list[n - 1]!.id;
  }
  return value;
}
/** "/model -"의 "-": 프로필 기본(API로는 null). */
export const PROFILE_MODEL = '-';
const modelValue = (v: string): string | null => (v === PROFILE_MODEL ? null : v);
export const modelSourceText = (source: string | null | undefined): string => (source === 'session' ? '이 대화에서 고름' : '프로필 기본');

/** 같은 실행기를 쓰는 대화용 프로필들에 적힌 모델(빈 값 빼고 중복 없이). Iris에 실행기별 모델 목록이 없어 사용자가 적어 둔 것을 후보로 보인다. */
export function runnerModels(profiles: ProfileRef[], runner: string | null | undefined): string[] {
  return [...new Set(chatProfiles(profiles).filter(p => p.runner === runner && p.model).map(p => String(p.model)))];
}

/** 모델 칸의 지금 값이 "프로필 기본"일 때의 표시값. 모델 이름은 영문 · 숫자로 시작하므로(서버 checkModelName) 겹치지 않는다. */
export const PROFILE_MODEL_OPTION = '__profile__';

/** 모델 선택 창(components/ModelPicker.tsx)의 "프로필 기본" 줄. 목록 자체는 GET /api/models에서 받는다(modelPicker.ts). */
export function profileModelBase(profileModel: string | null | undefined): {label: string; description: string} {
  return {label: `프로필 기본 · ${profileModel || '기본 모델'}`, description: '프로필에 적힌 모델(비어 있으면 실행기의 기본 모델)'};
}

/** 모델 칸의 설명(InfoTip). */
export const MODEL_NOTE = '첫 메시지 뒤에도 바꿀 수 있습니다. 바꾸면 다음 요청부터 그 모델로 보냅니다. 요청이 도는 중에는 바꿀 수 없습니다.';

/** /model(값 없음)의 안내 한 줄. 대화 · 초안이 같이 쓴다. */
export function modelInfoText(model: string | null | undefined, source: string | null | undefined, runner: string | null | undefined, profiles: ProfileRef[], blocked?: Blocked): string {
  const list = runnerModels(profiles, runner);
  return `모델: ${model || '기본 모델'} (${modelSourceText(source)})${blocked ? ` — ${blocked.message}` : ''} · 같은 실행기(${runner ?? '?'}) 프로필의 모델: ${list.join(' · ') || '없음'} · 바꾸려면 /model <이름 | -> ("-"는 프로필 기본)`;
}

const projectValue = (projects: ProjectRef[], v: string): string | null => (v === NO_PROJECT ? null : pick(projects, v));

/**
 * 사용자가 입력칸에 친 글 → 할 일. 명령이면 메시지로 보내지 않는다. 모르는 명령은 보내지 않고 안내한다.
 * "//…"는 앞 "/"를 떼고 글로 보낸다. 이 함수는 입력칸에서만 부른다(에이전트 글 · 기록 속 "/…"는 해석하지 않는다).
 */
export function inputAction(text: string, ctx: InputContext): InputAction {
  if (!text.trim()) return {kind: 'none'};
  const cmd = parseCommand(text);
  const s = ctx.settings;
  const profiles = chatProfiles(ctx.profiles);
  switch (cmd.type) {
    case 'text':
      return {kind: 'send', text: cmd.text};
    case 'mode':
      if (!cmd.value) return {kind: 'info', message: `승인 방식: ${modeLabel(s.permission_mode)}${s.next_mode?.mode ? ` — ${nextModeText(s.next_mode)}` : ''}`};
      return {kind: 'patch', body: {permission_mode: cmd.value}};
    case 'project': {
      if (cmd.value === null) {
        const b = s.blocked?.project;
        const list = [...ctx.projects.map((p, i) => `${i + 1} ${p.name}`), `${NO_PROJECT} 기본 작업 공간`].join(' · ');
        return {kind: 'info', message: `지금: ${projectLabel(s.project)} (${s.cwd})${b ? ` — ${b.message}` : ''} · 고를 수 있는 것: ${list} · 바꾸려면 /project <번호 · 이름 | ->`};
      }
      return {kind: 'patch', body: {project: projectValue(ctx.projects, cmd.value)}};
    }
    case 'profile': {
      if (cmd.value === null) {
        const b = s.blocked?.profile;
        const list = profiles.map((p, i) => `${i + 1} ${p.name}`).join(' · ');
        return {kind: 'info', message: `지금: ${profileLabel(s.profile, s.model)}${b ? ` — ${b.message}` : ''} · 고를 수 있는 것: ${list || '없음'} · 바꾸려면 /profile <번호 · 이름>`};
      }
      return {kind: 'patch', body: {profile: pick(profiles, cmd.value)}};
    }
    case 'continue': {
      // 첫 메시지 뒤(started)가 아닌 이유로 막혀 있으면 이어 가지 않고 그 이유를 보인다(요청 중 등).
      const b = s.blocked?.[cmd.field] ?? null;
      if (b && !continuable(b)) return {kind: 'error', message: b.message};
      return {kind: 'continue', body: cmd.field === 'project' ? {project: projectValue(ctx.projects, cmd.value)} : {profile: pick(profiles, cmd.value)}};
    }
    case 'help':
      return {kind: 'info', message: `명령: ${COMMAND_HELP.map(([k, v]) => `${k} — ${v}`).join(' · ')} · 글이 /로 시작하면 //로 쓰세요`};
    case 'model': {
      const b = s.blocked?.model ?? null;
      if (cmd.value === null) return {kind: 'info', message: modelInfoText(s.model, s.model_source, s.profile?.runner, ctx.profiles, b)};
      if (b) return {kind: 'error', message: b.message};
      return {kind: 'patch', body: {model: modelValue(cmd.value)}};
    }
    case 'yolo': {
      // 켜기는 확인 대화상자를 거친 뒤 보낸다(화면이 confirm을 보고 연다). 끄기는 묻지 않고 보낸다.
      const b = s.blocked?.yolo ?? null;
      if (b) return {kind: 'error', message: b.message};
      const cur = yoloNow(s);
      const on = cmd.value ?? !cur;
      if (on === cur) return {kind: 'info', message: `대화 YOLO: 이미 ${onOffText(cur)}`};
      return on ? {kind: 'patch', body: {yolo: true}, confirm: 'yolo'} : {kind: 'patch', body: {yolo: false}};
    }
    case 'goal':
      // 지속 목표: 화면이 서버에 보내고(web/src/chatGoal.ts goalRequest) 결과를 한 줄로 보인다. 도는 중에도 받는다 — 도는 요청이 끝나면 판정한다(코어).
      return {kind: 'goal', command: cmd};
    case 'rollback':
    case 'undo':
    case 'retry': {
      // 바꾸는 것(복원 · undo · retry)은 도는 중이면 보내지 않는다. 목록은 도는 중에도 본다.
      const refused = historyBusyText(cmd, Boolean(ctx.busy || s.busy));
      if (refused) return {kind: 'error', message: refused};
      return {kind: 'history', command: cmd};
    }
    case 'context':
    case 'agents':
      // 상태 보기: 읽기만 하므로 도는 중에도 받는다.
      return {kind: 'status', command: {type: cmd.type}};
    case 'unknown':
    case 'error':
      return {kind: 'error', message: cmd.message};
    case 'local':
      // 웹은 따로 다루는 낱말이 없다(parseCommand에 local을 주지 않는다). 모르는 명령으로 다룬다.
      return {kind: 'error', message: `모르는 명령입니다: /${cmd.name} — 명령 목록은 /help, 글로 보내려면 //${cmd.name}`};
  }
}

/** 받침이 있으면 "으로", 없거나 ㄹ이면 "로". */
const ro = (word: string): string => {
  const c = word.charCodeAt(word.length - 1) - 0xac00;
  return c >= 0 && c <= 11171 && c % 28 !== 0 && c % 28 !== 8 ? '으로' : '로';
};

/** 모델을 바꾼 결과: "모델 바꿈: 이름", 프로필 기본으로 돌렸으면 "모델 바꿈: 프로필 기본 (그 이름 또는 기본 모델)". */
export const modelResultText = (chosen: string | null, now: string | null | undefined): string => (chosen === null ? `모델 바꿈: 프로필 기본 (${now || '기본 모델'})` : `모델 바꿈: ${now || chosen}`);

/** PATCH /api/sessions/:id 의 결과를 한 줄로(설정 줄의 고르기와 /명령이 같이 쓴다). */
export function resultText(body: PatchBody, res: {mode_change?: string | null; yolo_change?: string | null; yolo_note?: string | null; settings: SettingsState}): string {
  const s = res.settings;
  const parts: string[] = [];
  if (body.project !== undefined) parts.push(`프로젝트 바꿈: ${projectLabel(s.project)} (${s.cwd})`);
  if (body.profile !== undefined) parts.push(`프로필 바꿈: ${s.profile?.name ?? body.profile} · 승인 방식 ${modeLabel(s.permission_mode)}`);
  if (body.permission_mode !== undefined) {
    const to = modeLabel(body.permission_mode);
    const cur = modeLabel(s.permission_mode);
    if (res.mode_change === 'requested') parts.push(`승인 방식: 지금 요청이 끝난 뒤 ${to}${ro(to)} 바뀝니다 (지금은 ${cur})`);
    else if (res.mode_change === 'withdrawn') parts.push(`승인 방식: 걸어 둔 변경을 거두고 ${cur} 그대로 둡니다`);
    else if (res.mode_change === 'unchanged') parts.push(`승인 방식: 이미 ${cur}`);
    else parts.push(`승인 방식 바꿈: ${to}`);
  }
  if (body.model !== undefined) parts.push(modelResultText(body.model, s.model));
  if (body.yolo !== undefined) parts.push(yoloResultText(res.yolo_change, body.yolo, s.permission_mode, res.yolo_note));
  return parts.join(' · ');
}

// ───────────────────────── 기록 속 "이어 온 내용" ─────────────────────────

/**
 * 이어 온 대화의 첫 요청 글 앞에 하네스가 붙인 발췌(src/core/session-carry.ts carryPrefix)를 말풍선에서 뗀다. 발췌는 "이어 온 내용" 줄에서 접어 보인다.
 * 하네스가 붙인 것만 뗀다: 이 대화가 이어 온 대화이고(state.carry) · 첫 사용자 요청이고 · 머리줄이 하네스 글 그대로(그 대화 id까지)일 때.
 * 사용자가 직접 쓴 "<이어 온 대화>…" 글은 그대로 보인다. 내보내기(src/core/transcript-export.ts)와 같은 함수를 쓴다.
 */
export {stripCarry} from '../../src/core/transcript-export.ts';

export interface HandoverView {
  title: string;
  /** 어느 대화에서 왔는지(링크할 대화 id). */
  from: string;
  /** 접어 둘 발췌. 이 대화가 들고 있는 발췌가 그 대화 것이 아니면 null. */
  excerpt: string | null;
  delivered: string;
}

const num = (n: unknown): string => Number(n ?? 0).toLocaleString('en-US');

/** kind = 'handover' 기록(meta)과 대화의 state.carry로 "이어 온 내용" 줄을 만든다. */
export function handoverView(meta: {from_session?: unknown; from_title?: unknown; chars?: unknown; omitted?: unknown}, carry: {from_session?: unknown; text?: unknown; delivered_at?: unknown} | null | undefined): HandoverView {
  const omitted = Number(meta.omitted ?? 0);
  const mine = carry && carry.from_session === meta.from_session;
  return {
    title: `이어 온 내용 · 「${String(meta.from_title ?? '')}」에서 사람 · 에이전트의 글 ${num(meta.chars)}자${omitted ? ` (${num(omitted)}자 생략)` : ''}`,
    from: String(meta.from_session ?? ''),
    excerpt: mine && typeof carry.text === 'string' ? carry.text : null,
    delivered: mine && carry.delivered_at ? '첫 요청과 함께 참고 자료로 건넸습니다' : '첫 요청과 함께 참고 자료로 건넵니다',
  };
}

/** 창 하나의 CLI 관측(c4 accountCliLimits — 초기화 전인 것만). resets_at null은 아직 쓰지 않아 초기화 시각이 정해지지 않은 창(agy). */
export interface WindowObs {
  utilization: number;
  resets_at: number | null;
  status: string | null;
  observed_at: number;
}
/** agy의 모델 묶음 하나의 관측(Gemini · Claude · GPT). */
export interface WindowGroup {
  id: string;
  label: string;
  five_hour: WindowObs | null;
  seven_day: WindowObs | null;
}
/** GET /api/sessions/:id 의 account(c4 src/core/usage.ts sessionAccount). 이름 말고 계정의 다른 값은 오지 않고, 와도 쓰지 않는다. */
export interface SessionAccount {
  id: string;
  name: string;
  runner: string;
  source: 'last_call' | 'profile' | string;
  last_call_at: number | null;
  state: {status: string; release_at: number | null} | null;
  limits:
    | {kind: 'observed'; five_hour: WindowObs | null; seven_day: WindowObs | null; groups?: WindowGroup[]; active_group?: string | null}
    | {kind: 'not_observed'}
    | {kind: 'provider'; requests_remaining: number | null; requests_limit: number | null; tokens_remaining: number | null; tokens_limit: number | null; measured_at: number}
    | {kind: 'unknown'};
}
type Variant = 'warning' | 'error' | 'info';
/** 계정 상태 이름표 — ui.tsx의 ACCOUNT_STATE와 같은 말(ui.tsx는 Astryx를 가져와 순수 모듈에서 가져올 수 없다). */
const ACCOUNT_STATE_LABEL: Record<string, {label: string; variant: Variant}> = {
  limited: {label: '한도 대기', variant: 'warning'},
  auth_blocked: {label: '인증 막힘', variant: 'error'},
  probe: {label: '시험 중', variant: 'info'},
};
export type AccountTone = 'normal' | 'warning' | 'error';
/** 강조가 있을 때 줄 앞에 붙이는 배지 — 시스템 화면 ObservedWindow의 "경고" · "한도"와 같은 말. */
const ACCOUNT_TONE_BADGE: Record<Exclude<AccountTone, 'normal'>, {label: string; variant: Variant}> = {
  warning: {label: '경고', variant: 'warning'},
  error: {label: '한도', variant: 'error'},
};
export interface AccountLineView {
  text: string;
  badge: {label: string; variant: Variant} | null;
  tone: AccountTone;
  /** 강조의 배지(보통이면 null). 줄에 없는 7일 창 때문이면 "7일 창 경고"처럼 창을 밝힌다. */
  toneBadge: {label: string; variant: Variant} | null;
  /** 자세히(툴팁) — 줄마다 하나씩, 줄바꿈으로 나눔. */
  detail: string;
  /** 배지 · 줄 전체를 한 글로(좁은 화면 · 긴 이름으로 줄이 잘려도 툴팁 첫 줄에서 다 보게). */
  full: string;
}
const fullLine = (text: string, ...badges: ({label: string} | null)[]): string => [...badges.filter(b => b != null).map(b => b.label), text].join(' · ');
const windowTone = (w: WindowObs | null | undefined): AccountTone => (w?.status === 'rejected' ? 'error' : w?.status === 'allowed_warning' ? 'warning' : 'normal');
const pct = (w: WindowObs): number => Math.round(w.utilization * 100);
const remain = (label: string, n: number | null, m: number | null): string | null => (n == null ? null : m == null ? `${label} ${n}` : `${label} ${n}/${m}`);
export const UNKNOWN_LIMIT_NOTE = '이 실행기는 남은 양을 알려 주지 않습니다. 쓴 양은 AI 계정 화면에서 봅니다.';

/**
 * 대화 머리줄의 계정 한 줄. 줄에는 "계정 이름 · 5시간 창 n% · 초기화 시각"(5시간 창이 없으면 7일 창), 7일 창 · 관측 시각은 자세히(툴팁)에.
 * agy는 "계정 이름 · 묶음 라벨 5시간 창 n%"로 한 묶음만, 모든 묶음은 자세히에. 초기화 시각이 미정(null)이면 줄에서는 빼고 자세히에 "초기화 미정".
 * 시각 글은 fmt로 만든다(화면은 ui.tsx fmtHM을 넘긴다). account가 null이면 계정 지정 없이 CLI 기본 로그인으로 부른다는 뜻.
 */
export function accountLineView(account: SessionAccount | null, fmt: (ms: number) => string): AccountLineView {
  if (!account) {
    const text = '계정 지정 없음 · CLI 기본 로그인';
    return {text, badge: null, tone: 'normal', toneBadge: null, detail: '이 대화의 프로필에 계정이 없어 실행기가 기본 로그인으로 부릅니다.', full: text};
  }
  const name = account.name;
  const lim = account.limits;
  let text: string;
  let tone: AccountTone = 'normal';
  let toneFrom = '';
  const detail: string[] = [];
  if (lim.kind === 'observed') {
    // agy는 모델 묶음마다 창이 따로다 — 줄에는 대화의 모델이 속한 묶음(active_group), 모르면 사용률이 가장 높은 묶음 하나. 자세히에는 모든 묶음.
    const groups = lim.groups?.length ? lim.groups : null;
    const top = (g: WindowGroup) => Math.max(g.five_hour?.utilization ?? -1, g.seven_day?.utilization ?? -1);
    const pick = groups ? (groups.find(g => g.id === lim.active_group) ?? groups.reduce((a, b) => (top(b) > top(a) ? b : a))) : null;
    const src = pick ?? lim;
    const prefix = pick ? `${pick.label} ` : '';
    const shown = src.five_hour ?? src.seven_day;
    const label = `${prefix}${src.five_hour ? '5시간 창' : '7일 창'}`;
    text = shown ? `${name} · ${label} ${pct(shown)}%${shown.resets_at != null ? ` · ${fmt(shown.resets_at)} 초기화` : ''}` : `${name} · 한도 관측 전(응답이 오면 보임)`;
    // 강조는 줄에 쓴 창의 상태로. 줄에 없는 (같은 묶음의) 7일 창은 한도(rejected)일 때만 — 그 계정은 막혀 있다(경고는 자세히에만).
    tone = windowTone(shown);
    if (shown !== src.seven_day && windowTone(src.seven_day) === 'error' && tone !== 'error') {
      tone = 'error';
      toneFrom = '7일 창 ';
    }
    const sets = groups ? groups.map(g => [`${g.label} `, g] as const) : [['', lim] as const];
    let seen = 0;
    for (const [p, set] of sets) {
      for (const [l, w] of [['5시간 창', set.five_hour], ['7일 창', set.seven_day]] as const) {
        if (!w) continue;
        const t = windowTone(w);
        seen = Math.max(seen, w.observed_at);
        detail.push(`${p}${l} ${pct(w)}% · ${w.resets_at != null ? `${fmt(w.resets_at)} 초기화` : '초기화 미정'}${t === 'normal' ? '' : ` · ${ACCOUNT_TONE_BADGE[t].label}`}`);
      }
    }
    if (seen) detail.push(`CLI 관측 · ${fmt(seen)}에 봄(마지막 응답 때의 값)`);
  } else if (lim.kind === 'not_observed') {
    text = `${name} · 한도 관측 전(응답이 오면 보임)`;
    detail.push('이 계정은 응답이 오면 CLI가 알려 준 5시간 · 7일 창 사용률이 보입니다.');
  } else if (lim.kind === 'provider') {
    const parts = [remain('남은 요청', lim.requests_remaining, lim.requests_limit), remain('남은 토큰', lim.tokens_remaining, lim.tokens_limit)].filter(Boolean);
    text = [name, ...parts].join(' · ');
    detail.push(`공급자 응답 머리글 · ${fmt(lim.measured_at)}에 봄`);
  } else {
    text = `${name} · 쓴 양만 앎`;
    detail.push(UNKNOWN_LIMIT_NOTE);
  }
  const st = account.state ? ACCOUNT_STATE_LABEL[account.state.status] : undefined;
  const badge = st && account.state ? {label: account.state.status === 'limited' && account.state.release_at ? `${st.label} · ${fmt(account.state.release_at)} 이후` : st.label, variant: st.variant} : null;
  if (account.source === 'profile') detail.push('아직 이 대화로 부른 적이 없어 프로필의 기본 계정을 보입니다.');
  const toneBadge = tone === 'normal' ? null : {label: toneFrom + ACCOUNT_TONE_BADGE[tone].label, variant: ACCOUNT_TONE_BADGE[tone].variant};
  return {text, badge, tone, toneBadge, detail: detail.join('\n'), full: fullLine(text, badge, toneBadge)};
}

/**
 * 지금(초기화 전) CLI 관측 창이 하나라도 있는가(claude · codex의 five_hour · seven_day, agy의 묶음 groups, CLI가 알려 준 그 밖의 창 others).
 * 지난 창(expired)만 있으면 관측이 없는 것으로 본다. AI 계정 화면의 두 표가 함께 쓴다.
 */
export const hasCliLimits = (l: {five_hour?: unknown; seven_day?: unknown; groups?: unknown[] | null; others?: unknown[] | null} | null | undefined): boolean =>
  !!(l && (l.five_hour || l.seven_day || l.groups?.length || l.others?.length));

/** "계정별 작업 실행 사용량" 표의 창 사용률 칸에 무엇을 보일지: 관측이 하나라도 있으면 관측만(5시간 어림값 · 창 크기 안내를 섞지 않는다). */
export function runWindowKind(a: {limits?: Parameters<typeof hasCliLimits>[0]; window_pct?: number | null; window_cost_unknown_runs?: number | null}): 'observed' | 'estimate' | 'cost_unknown' | 'hint' {
  if (hasCliLimits(a.limits)) return 'observed';
  if (a.window_pct != null) return 'estimate';
  if (a.window_cost_unknown_runs) return 'cost_unknown';
  return 'hint';
}

/** AI 계정 화면의 "한도 새로고침" 단추는 agy 계정에만 둔다(Claude · Codex는 실행 뒤에만 읽힘). */
export const canRefreshLimits = (runner: string | null | undefined): boolean => runner === 'agy';

/** "한도 새로고침" 단추 글: 읽는 중이면 바뀐다. */
export const refreshButtonLabel = (busy: boolean): string => (busy ? '읽는 중…' : '한도 새로고침');

/** 한도를 아직 관측하지 못한 CLI 계정의 글: agy는 단추로 읽을 수 있고, 그 밖은 실행 뒤에만 읽힌다. */
export const notObservedLimitsText = (runner: string | null | undefined): string => (runner === 'agy' ? '한도 관측 전' : '한도 관측 전(실행 뒤에만 읽힘)');

export interface RefreshBanner { status: 'success' | 'warning' | 'error'; title: string; description?: string }

/** POST /api/accounts/:id/refresh-limits 결과(또는 요청 예외)를 화면 배너로. */
export function refreshBannerView(res: {status?: string; message?: string; retry_after_sec?: number} | Error | null | undefined): RefreshBanner {
  if (res instanceof Error) return {status: 'error', title: '한도를 읽지 못했습니다', description: res.message || '요청에 실패했습니다.'};
  if (res?.status === 'ok') return {status: 'success', title: res.message || 'agy 한도를 새로고침했습니다.'};
  if (res?.status === 'cooldown') {
    return {status: 'warning', title: res.message || (res.retry_after_sec ? `방금 한도를 읽었습니다. ${res.retry_after_sec}초 뒤에 다시 시도하세요.` : '방금 한도를 읽었습니다. 잠시 뒤에 다시 시도하세요.')};
  }
  return {status: 'error', title: '한도를 읽지 못했습니다', description: res?.message || 'agy 한도 조회에 실패했습니다.'};
}
