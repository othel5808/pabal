// 창 없이 대화 시작하기(docs/chat-settings-plan.md 5.5, 4단계): "새 대화"는 대화를 만들지 않고 초안(#/chat/new)을 연다.
// 초안에서 고른 프로젝트 · 프로필 · 승인 방식은 화면 상태로만 들고 있다가(주소에 넣지 않는다), 첫 메시지를 보낼 때
// POST /api/sessions 본문으로 넘긴다. 고르지 않은 칸은 본문에서 빼서 서버 기본값(defaultChatProfile · 그 프로필의 승인 방식)을 쓰게 한다.
// 화면(pages/Chat.tsx)은 그리기만 한다. 화면 없이 시험한다(test/chat-draft.test.ts).
import {COMMAND_HELP, parseCommand} from '../../src/core/chat-commands.ts';
import {MODE_SHORT} from './settingLine.ts';
import {CHAT_YOLO_TITLE, onOffText, yoloOffText} from './chatYolo.ts';
import {GOAL_NO_SESSION_TEXT} from '../../src/core/goal-text.ts';
import {NO_PROJECT, PROFILE_MODEL, PROFILE_MODEL_OPTION, chatProfiles, modeLabel, modelFieldLabel, modelInfoText, modelResultText, profileLabel, profileModelBase, projectLabel, type ProfileRef, type ProjectRef} from './chatSettings.ts';

/** 초안이 들고 있는 값. null은 "고르지 않음" — 서버 기본값을 쓴다. */
export interface Draft {
  project: string | null;
  profile: string | null;
  mode: string | null;
  /** 고른 모델. null = 프로필 기본(본문에서 뺀다). 실제로 쓰일 프로필이 바뀌면 null로 돌아간다(changeDraft · settleDraft · checkModel). */
  model: string | null;
  /** model을 고를 때 실제로 쓰일 프로필(고른 것, 없으면 그 프로젝트의 기본 프로필)의 id. model이 null이면 의미 없다. */
  modelFor?: string | null;
  /**
   * 모델을 고른 뒤 프로필을 고르지 않은 채 거친 프로젝트 가운데 기본 프로필을 아직 확인하지 못한 것(null = 프로젝트 없음).
   * 그 프로젝트의 기본 프로필이 modelFor와 같으면 빼고, 다르면 모델을 버린다(checkModel). 비기 전에는 첫 메시지를 보내지 않는다.
   */
  modelCheck?: (string | null)[];
  /** 대화 yolo(/yolo · 설정 줄). 켜 두면 첫 메시지로 만드는 대화가 yolo로 만들어진다(createBody의 yolo). 없으면 꺼짐. */
  yolo?: boolean;
}

/** GET /api/sessions/defaults?project= 의 응답(초안의 지금 프로젝트로 읽은 것). */
export interface DraftDefaults {
  project: ProjectRef | null;
  cwd: string;
  profile: ProfileRef | null;
  permission_mode: string | null;
}

export interface DraftContext {
  defaults: DraftDefaults;
  projects: ProjectRef[];
  profiles: ProfileRef[];
}

/** 초안이 실제로 쓸 프로필의 id. 고른 것, 없으면 지금 프로젝트로 읽은 기본 프로필. 기본값을 읽는 중이면 undefined(모름). */
function usedProfile(d: Draft, ctx: DraftContext): string | null | undefined {
  if (d.profile) return d.profile;
  return (ctx.defaults.project?.id ?? null) === d.project ? (ctx.defaults.profile?.id ?? null) : undefined;
}

const dropModel = (d: Draft): Draft => ({...d, model: null, modelFor: null, modelCheck: []});

/**
 * 확인할 프로젝트(modelCheck)의 기본 프로필을 알게 됐을 때. 고를 때의 프로필(modelFor)과 같으면 확인 목록에서 빼고, 다르면 고른 모델을 버린다
 * (그 프로젝트를 거치는 동안 실제로 쓰일 프로필이 바뀌었으므로 — 원래 프로젝트로 돌아와도 되살리지 않는다). 응답이 어떤 순서로 와도 같다.
 * 확인할 것이 아니면 같은 객체를 돌려준다.
 */
export function checkModel(d: Draft, project: string | null, defaultProfile: string | null): Draft {
  const list = d.modelCheck ?? [];
  if (d.model === null || !list.includes(project)) return d;
  if (defaultProfile !== (d.modelFor ?? null)) return dropModel(d);
  return {...d, modelCheck: list.filter(p => p !== project)};
}

/**
 * 고른 모델을 정리한 초안. 들고 있는 기본값이 확인할 프로젝트의 것이면 checkModel을 거치고, 실제로 쓰일 프로필이 모델을 고를 때와 다르면
 * 고른 모델을 버린다(다른 실행기의 모델이 넘어가지 않게 — 버린 모델은 원래 프로필로 돌아와도 되살아나지 않는다).
 * 쓰일 프로필을 아직 모르면(기본값을 읽는 중) 그대로 두고, 바뀔 것이 없으면 같은 객체를 돌려준다. 화면은 기본값이 올 때마다 이것을 거친다.
 */
export function settleDraft(d: Draft, ctx: DraftContext): Draft {
  if (d.model === null) return d;
  const checked = checkModel(d, ctx.defaults.project?.id ?? null, ctx.defaults.profile?.id ?? null);
  if (checked.model === null) return checked;
  const used = usedProfile(checked, ctx);
  return used === undefined || used === (checked.modelFor ?? null) ? checked : dropModel(checked);
}

/**
 * 설정 줄의 선택기 · 명령으로 프로젝트 · 프로필 · 승인 방식을 바꾼 초안. 실제로 쓰일 프로필이 바뀌면 고른 모델을 버린다(settleDraft).
 * 프로필을 고르지 않고 프로젝트를 바꿔 새 기본 프로필을 아직 모르면 모델을 들고 그 프로젝트를 확인 목록(modelCheck)에 넣는다 —
 * 화면이 그 프로젝트의 기본값을 읽어 checkModel로 정한다(중간 프로젝트를 거쳐 원래 프로젝트로 돌아와 화면의 기본값 응답이 오지 않아도).
 */
export function changeDraft(d: Draft, change: Partial<Pick<Draft, 'project' | 'profile' | 'mode'>>, ctx: DraftContext): Draft {
  let next: Draft = {...d, ...change};
  if (next.model !== null && next.project !== d.project && usedProfile(next, ctx) === undefined) {
    const list = (next.modelCheck ?? []).filter(p => p !== next.project);
    next = {...next, modelCheck: [...list, next.project]};
  }
  return settleDraft(next, ctx);
}

/** 고른 모델을 확인하는 중에 보내려 했을 때의 안내. */
export const MODEL_CHECK_TEXT = '고른 모델이 이 프로젝트의 기본 프로필에 맞는지 확인하는 중입니다. 잠시 뒤 다시 보내세요.';

/** 첫 메시지를 보낼 수 없는 까닭(없으면 null). */
function sendBlocked(d: Draft, ready: boolean): string | null {
  if (!ready) return LOADING_SEND_TEXT;
  return d.model !== null && (d.modelCheck ?? []).length > 0 ? MODEL_CHECK_TEXT : null;
}

export const NO_PROFILE_TEXT = '대화에 쓸 수 있는 프로필이 없습니다. 계정과 프로필을 먼저 만드세요';

/** 새 초안. 목록의 프로젝트를 눌러 왔으면 그 프로젝트를 들고 시작한다. */
export const newDraft = (project: string | null = null): Draft => ({project, profile: null, mode: null, model: null});

export interface DraftView {
  /**
   * 들고 있는 기본값이 지금 초안의 프로젝트로 읽은 것이다. 프로젝트를 바꾼 직후 새 기본값이 오기 전에는 false —
   * 그동안은 앞 프로젝트의 프로필 · 승인 방식을 보이지 않고, 첫 메시지도 보내지 않는다(보인 것과 만들어질 대화가 어긋나지 않게).
   */
  ready: boolean;
  /** 대화에 쓸 프로필이 없다 — 초안 자리에 안내를 보인다. */
  noProfile: boolean;
  projectValue: string;
  projectLabel: string;
  folder: string;
  profileValue: string;
  profileLabel: string;
  /** 승인 방식. 아직 모르면(기본값을 읽는 중) ''. */
  mode: string;
  /** 지금 모델 글: 고른 것, 없으면 고른 프로필(없으면 기본 프로필)의 모델, 그것도 없으면 "기본 모델". 아직 모르면 읽는 중. */
  model: string;
  /** 설정 줄 모델 칸: 지금 값(PROFILE_MODEL_OPTION 또는 고른 모델) · 보일 글 · 선택 창의 "프로필 기본" 줄 · 목록을 받을 실행기 · 계정(초안이 쓸 프로필의 것, 아직 모르면 null). */
  modelValue: string;
  modelLabel: string;
  modelBase: {label: string; description: string};
  modelRunner: string | null;
  modelAccount: string | null;
}

export const LOADING_TEXT = '기본값을 읽는 중…';
/** 기본값을 읽기 전에 보내려 했을 때의 안내. 기본값이 오면 화면이 이 안내를 거둔다. */
export const LOADING_SEND_TEXT = '이 프로젝트의 기본값을 읽는 중입니다. 잠시 뒤 다시 보내세요.';

/** 설정 줄에 보일 것. 고른 값이 먼저, 없으면 서버 기본값(그 프로젝트로 읽은 것일 때만). */
export function draftView(d: Draft, ctx: DraftContext): DraftView {
  const ready = (ctx.defaults.project?.id ?? null) === d.project;
  const project = d.project ? (ctx.projects.find(p => p.id === d.project) ?? (ready ? ctx.defaults.project : null) ?? {id: d.project, name: d.project}) : null;
  const chosen = d.profile ? (ctx.profiles.find(p => p.id === d.profile) ?? null) : null;
  const fallback = ready ? ctx.defaults.profile : null;
  const profile = chosen ?? (d.profile ? null : fallback);
  return {
    ready,
    noProfile: ready && !d.profile && !ctx.defaults.profile,
    projectValue: project?.id ?? NO_PROJECT,
    projectLabel: projectLabel(project),
    // 폴더는 프로젝트 경로, 프로젝트가 없으면 서버가 알려 준 기본 작업 공간.
    folder: project?.path ?? (ready ? ctx.defaults.cwd : LOADING_TEXT),
    profileValue: profile?.id ?? d.profile ?? '',
    profileLabel: profile ? profileLabel(profile) : d.profile ? d.profile : ready ? '프로필 없음' : LOADING_TEXT,
    // 승인 방식을 고르지 않았으면 고른 프로필(없으면 기본 프로필)의 것 — 서버도 본문에 없으면 그 프로필 것을 쓴다.
    mode: d.mode ?? (chosen ? String(chosen.permission_mode ?? 'ask') : ready ? (ctx.defaults.permission_mode ?? 'ask') : ''),
    model: d.model ?? (profile ? profile.model || '기본 모델' : d.profile || !ready ? LOADING_TEXT : '기본 모델'),
    modelValue: d.model ?? PROFILE_MODEL_OPTION,
    modelLabel: d.model ? modelFieldLabel(d.model, false) : profile || (ready && !d.profile) ? modelFieldLabel(profile?.model, true) : LOADING_TEXT,
    modelBase: profileModelBase(profile?.model),
    modelRunner: profile?.runner ?? null,
    modelAccount: profile?.account_id ?? null,
  };
}

/** 첫 메시지 때 보낼 POST /api/sessions 본문. 고르지 않은 칸은 넣지 않는다. */
export function createBody(d: Draft): {project?: string; profile?: string; permission_mode?: string; model?: string; yolo?: true} {
  return {...(d.project ? {project: d.project} : {}), ...(d.profile ? {profile: d.profile} : {}), ...(d.mode ? {permission_mode: d.mode} : {}), ...(d.model ? {model: d.model} : {}), ...(d.yolo ? {yolo: true as const} : {})};
}

export type CreateBody = ReturnType<typeof createBody>;

/** 첫 메시지 때 만든 대화(그 뒤 파일 · 메시지 보내기가 실패했을 때 다시 쓰려고 들고 있는다). */
export interface CreatedSession {
  id: string;
  body: CreateBody;
}

/**
 * 첫 메시지를 보낼 대화. 앞서 대화를 만든 뒤 파일 · 메시지 보내기가 실패했으면(created) — 그 뒤 설정을 바꾸지 않았으면 그 대화를 다시 쓰고,
 * 바꿨으면 지금 설정으로 새로 만든다(화면에 보인 설정과 실제 대화가 어긋나지 않게). 앞 대화는 어떤 경우에도 지우지 않는다
 * (알려진 한계: 업로드 실패 뒤 설정을 바꿔 다시 보내면 빈 대화 하나가 목록에 남을 수 있다).
 */
export function retryTarget(created: CreatedSession | null, d: Draft): {kind: 'create'} | {kind: 'reuse'; id: string} {
  if (!created) return {kind: 'create'};
  const a = createBody(d);
  const b = created.body;
  const same = a.project === b.project && a.profile === b.profile && a.permission_mode === b.permission_mode && a.model === b.model && a.yolo === b.yolo;
  return same ? {kind: 'reuse', id: created.id} : {kind: 'create'};
}

/**
 * 보드: 초안 창 n이 첫 메시지로 대화를 만들었을 때의 초안 창 상태. 지금 창이 그 창이면 닫고, 요청이 도는 사이 새 초안 창을
 * 열었으면(번호가 다르면) 그 창과 작성 중인 글을 그대로 둔다.
 */
export function closeFinishedDraftPane<P extends {n: number}>(current: P | null, startedN: number): P | null {
  return current && current.n === startedN ? null : current;
}

/**
 * 보드: 초안 창을 여는 함수. 열 때마다 앞에 쓴 적 없는 번호(늘기만 한다)를 준다 — 닫았다 다시 열어도, 프로젝트를 바꿔 열어도
 * 번호가 겹치지 않아서 늦게 온 완료(closeFinishedDraftPane)가 자기를 시작한 초안만 닫는다.
 */
export function draftPaneOpener(): (project: string | null) => {project: string | null; n: number} {
  let last = 0;
  return project => ({project, n: ++last});
}

/** 만들기 실패 → 화면 상태. no_profile이면 안내, 그 밖은 오류 한 줄. */
export function createFailure(e: {code?: string; message?: string} | null | undefined): {kind: 'no_profile'} | {kind: 'error'; message: string} {
  if (e?.code === 'no_profile') return {kind: 'no_profile'};
  return {kind: 'error', message: e?.message ?? '대화를 만들지 못했습니다.'};
}

/** draft의 confirm: 'yolo'면 바꾸기 전에 켜기 확인 대화상자를 거친다(대화 yolo 켜기). goal: 대화를 만든 뒤 지속 목표를 세운다(/goal <글>). */
export type DraftAction = {kind: 'none'} | {kind: 'send'; text: string} | {kind: 'goal'; text: string; max: number | null} | {kind: 'draft'; draft: Draft; message: string; confirm?: 'yolo'} | {kind: 'info'; message: string} | {kind: 'error'; message: string};

/** 번호면 목록의 그 항목, 아니면 이름 · id로 찾는다. */
function find<T extends {id: string; name: string}>(list: T[], value: string): T | undefined {
  if (/^\d+$/.test(value)) {
    const n = Number(value);
    if (n >= 1 && n <= list.length) return list[n - 1];
  }
  return list.find(p => p.id === value) ?? list.find(p => p.name === value);
}

/**
 * 초안의 모델 고르기(설정 줄의 모델 칸 · /model). model null = 프로필 기본. 들고 있는 값만 바꾼다(이름 검사는 첫 메시지 때 서버가 한다).
 * 어느 프로필의 모델인지 알아야 고른다 — 프로필을 고르지 않았고 이 프로젝트의 기본값을 읽는 중이면 기다리라고 한다.
 */
export function chooseDraftModel(d: Draft, ctx: DraftContext, model: string | null): DraftAction {
  if (model === null) {
    const v = draftView(d, ctx);
    const profile = (d.profile ? ctx.profiles.find(p => p.id === d.profile) : v.ready ? ctx.defaults.profile : null) ?? null;
    return {kind: 'draft', draft: dropModel(d), message: modelResultText(null, profile ? profile.model : null)};
  }
  const used = usedProfile(d, ctx);
  if (used === undefined) return {kind: 'error', message: LOADING_SEND_TEXT};
  return {kind: 'draft', draft: {...d, model, modelFor: used, modelCheck: []}, message: modelResultText(model, model)};
}

/**
 * 초안의 yolo 켜고 끄기(입력칸 /yolo · 설정 줄의 스위치). 들고 있는 값만 바꾼다(서버에 보내지 않는다) — 첫 메시지로 대화를 만들 때 createBody에 실린다.
 * 켜기는 확인 대화상자를 거치는 할 일(confirm: 'yolo'), 끄기는 바로 — 승인 방식은 그대로. 이미 그 상태면 안내 한 줄. mode: 지금 보이는 승인 방식.
 */
export function draftYolo(d: Draft, on: boolean, mode: string): DraftAction {
  const cur = Boolean(d.yolo);
  if (on === cur) return {kind: 'info', message: `대화 YOLO: 이미 ${onOffText(cur)}`};
  if (on) return {kind: 'draft', draft: {...d, yolo: true}, message: `${CHAT_YOLO_TITLE} · 첫 메시지로 만드는 대화에 적용됩니다`, confirm: 'yolo'};
  return {kind: 'draft', draft: {...d, yolo: false}, message: yoloOffText(mode)};
}

/**
 * 초안의 입력칸에 친 글(hasFiles: 붙인 파일이 있다) → 할 일. /project · /profile · /mode는 들고 있는 값을 바꾸고(서버에 아무것도 보내지 않는다), 메시지로 보내지 않는다.
 * 아직 대화가 없으므로 /continue는 받지 않는다. 그 밖은 대화 화면의 입력칸(chatSettings.ts inputAction)과 같다.
 */
export function draftInput(text: string, d: Draft, ctx: DraftContext, hasFiles = false): DraftAction {
  const v = draftView(d, ctx);
  if (!text.trim()) {
    // 글 없이 파일만 보내는 것도 첫 메시지다 — 기본값을 읽을 때까지 기다린다.
    if (!hasFiles) return {kind: 'none'};
    const blocked = sendBlocked(d, v.ready);
    return blocked ? {kind: 'error', message: blocked} : {kind: 'send', text: ''};
  }
  const cmd = parseCommand(text);
  const profiles = chatProfiles(ctx.profiles);
  switch (cmd.type) {
    case 'text': {
      const blocked = sendBlocked(d, v.ready);
      return blocked ? {kind: 'error', message: blocked} : {kind: 'send', text: cmd.text};
    }
    case 'mode':
      if (!cmd.value) return {kind: 'info', message: `승인 방식: ${modeLabel(v.mode)}`};
      if (!MODE_SHORT[cmd.value]) return {kind: 'error', message: `승인 방식은 ${Object.keys(MODE_SHORT).join(' | ')} 중 하나여야 합니다.`};
      return {kind: 'draft', draft: {...d, mode: cmd.value}, message: `승인 방식 바꿈: ${modeLabel(cmd.value)}`};
    case 'project': {
      if (cmd.value === null) {
        const list = [...ctx.projects.map((p, i) => `${i + 1} ${p.name}`), `${NO_PROJECT} 기본 작업 공간`].join(' · ');
        return {kind: 'info', message: `지금: ${v.projectLabel} (${v.folder}) · 고를 수 있는 것: ${list} · 바꾸려면 /project <번호 · 이름 | ->`};
      }
      if (cmd.value === NO_PROJECT) return {kind: 'draft', draft: changeDraft(d, {project: null}, ctx), message: '프로젝트 바꿈: 기본 작업 공간'};
      const p = find(ctx.projects, cmd.value);
      if (!p) return {kind: 'error', message: `프로젝트를 찾을 수 없습니다: ${cmd.value} — 목록은 /project`};
      return {kind: 'draft', draft: changeDraft(d, {project: p.id}, ctx), message: `프로젝트 바꿈: ${p.name}${p.path ? ` (${p.path})` : ''}`};
    }
    case 'profile': {
      if (cmd.value === null) {
        const list = profiles.map((p, i) => `${i + 1} ${p.name}`).join(' · ');
        return {kind: 'info', message: `지금: ${v.profileLabel} · 고를 수 있는 것: ${list || '없음'} · 바꾸려면 /profile <번호 · 이름>`};
      }
      const p = find(profiles, cmd.value);
      if (!p) return {kind: 'error', message: `대화에 쓸 수 있는 프로필 중에 없습니다: ${cmd.value} — 목록은 /profile`};
      const mode = d.mode ?? String(p.permission_mode ?? '');
      // 실제로 쓰일 프로필이 바뀌면 고른 모델은 버린다 — 다른 실행기의 모델이 남아 엉뚱한 실행기로 넘어가지 않게.
      return {kind: 'draft', draft: changeDraft(d, {profile: p.id}, ctx), message: `프로필 바꿈: ${p.name}${mode ? ` · 승인 방식 ${modeLabel(mode)}` : ''}`};
    }
    case 'continue':
      return {kind: 'error', message: '아직 대화를 만들지 않았습니다. 첫 메시지 전에는 /project · /profile로 바로 바꿉니다.'};
    case 'help':
      return {kind: 'info', message: `명령: ${COMMAND_HELP.filter(([k]) => !k.startsWith('/continue')).map(([k, v]) => `${k} — ${v}`).join(' · ')} · 글이 /로 시작하면 //로 쓰세요`};
    case 'model': {
      const profile = (d.profile ? ctx.profiles.find(p => p.id === d.profile) : v.ready ? ctx.defaults.profile : null) ?? null;
      if (cmd.value === null) return {kind: 'info', message: modelInfoText(v.model, d.model ? 'session' : 'profile', profile?.runner, ctx.profiles)};
      return chooseDraftModel(d, ctx, cmd.value === PROFILE_MODEL ? null : cmd.value);
    }
    case 'yolo':
      return draftYolo(d, cmd.value ?? !d.yolo, v.mode);
    case 'goal': {
      // /goal <글>은 첫 메시지처럼 대화를 만든 뒤 목표를 세운다(iris chat과 같다). 보기 · 끄기 · 상한은 대화가 있어야 한다.
      if (cmd.action !== 'set') return cmd.action === 'show' ? {kind: 'info', message: GOAL_NO_SESSION_TEXT} : {kind: 'error', message: GOAL_NO_SESSION_TEXT};
      if (hasFiles) return {kind: 'error', message: '/goal에는 파일을 붙여 보내지 않습니다. 파일을 빼고 목표를 세운 뒤, 파일은 메시지로 붙이세요.'};
      const blocked = sendBlocked(d, v.ready);
      return blocked ? {kind: 'error', message: blocked} : {kind: 'goal', text: cmd.text!, max: cmd.max};
    }
    case 'rollback':
    case 'undo':
    case 'retry':
    case 'context':
    case 'agents':
      return {kind: 'error', message: `아직 대화가 없습니다 — /${cmd.type}는 첫 메시지를 보낸 뒤에 씁니다.`};
    case 'unknown':
    case 'error':
      return {kind: 'error', message: cmd.message};
    case 'local':
      return {kind: 'error', message: `모르는 명령입니다: /${cmd.name} — 명령 목록은 /help, 글로 보내려면 //${cmd.name}`};
  }
}
