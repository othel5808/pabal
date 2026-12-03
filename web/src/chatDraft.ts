// 창 없이 대화 시작하기(docs/chat-settings-plan.md 5.5, 4단계): "새 대화"는 대화를 만들지 않고 초안(#/chat/new)을 연다.
// 초안에서 고른 프로젝트 · 프로필 · 승인 방식은 화면 상태로만 들고 있다가(주소에 넣지 않는다), 첫 메시지를 보낼 때
// POST /api/sessions 본문으로 넘긴다. 고르지 않은 칸은 본문에서 빼서 서버 기본값(defaultChatProfile · 그 프로필의 승인 방식)을 쓰게 한다.
// 화면(pages/Chat.tsx)은 그리기만 한다. 화면 없이 시험한다(test/chat-draft.test.ts).
import {COMMAND_HELP, parseCommand} from '../../src/core/chat-commands.ts';
import {MODE_SHORT} from './settingLine.ts';
import {NO_PROJECT, chatProfiles, modeLabel, profileLabel, projectLabel, type ProfileRef, type ProjectRef} from './chatSettings.ts';

/** 초안이 들고 있는 값. null은 "고르지 않음" — 서버 기본값을 쓴다. */
export interface Draft {
  project: string | null;
  profile: string | null;
  mode: string | null;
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

export const NO_PROFILE_TEXT = '대화에 쓸 수 있는 프로필이 없습니다. 계정과 프로필을 먼저 만드세요';

/** 새 초안. 목록의 프로젝트를 눌러 왔으면 그 프로젝트를 들고 시작한다. */
export const newDraft = (project: string | null = null): Draft => ({project, profile: null, mode: null});

export interface DraftView {
  /** 대화에 쓸 프로필이 없다 — 초안 자리에 안내를 보인다. */
  noProfile: boolean;
  projectValue: string;
  projectLabel: string;
  folder: string;
  profileValue: string;
  profileLabel: string;
  mode: string;
}

/** 설정 줄에 보일 것. 고른 값이 먼저, 없으면 서버 기본값. */
export function draftView(d: Draft, ctx: DraftContext): DraftView {
  const project = d.project ? (ctx.projects.find(p => p.id === d.project) ?? ctx.defaults.project ?? {id: d.project, name: d.project}) : null;
  const chosen = d.profile ? (ctx.profiles.find(p => p.id === d.profile) ?? null) : null;
  const profile = chosen ?? (d.profile ? null : ctx.defaults.profile);
  return {
    noProfile: !d.profile && !ctx.defaults.profile,
    projectValue: project?.id ?? NO_PROJECT,
    projectLabel: projectLabel(project),
    // 폴더는 서버가 그 프로젝트로 알려 준 것(프로젝트 경로 또는 기본 작업 공간).
    folder: project?.path ?? ctx.defaults.cwd,
    profileValue: profile?.id ?? d.profile ?? '',
    profileLabel: profile ? profileLabel(profile) : (d.profile ?? '프로필 없음'),
    // 승인 방식을 고르지 않았으면 고른 프로필(없으면 기본 프로필)의 것 — 서버도 본문에 없으면 그 프로필 것을 쓴다.
    mode: d.mode ?? (chosen ? String(chosen.permission_mode ?? 'ask') : (ctx.defaults.permission_mode ?? 'ask')),
  };
}

/** 첫 메시지 때 보낼 POST /api/sessions 본문. 고르지 않은 칸은 넣지 않는다. */
export function createBody(d: Draft): {project?: string; profile?: string; permission_mode?: string} {
  return {...(d.project ? {project: d.project} : {}), ...(d.profile ? {profile: d.profile} : {}), ...(d.mode ? {permission_mode: d.mode} : {})};
}

/** 만들기 실패 → 화면 상태. no_profile이면 안내, 그 밖은 오류 한 줄. */
export function createFailure(e: {code?: string; message?: string} | null | undefined): {kind: 'no_profile'} | {kind: 'error'; message: string} {
  if (e?.code === 'no_profile') return {kind: 'no_profile'};
  return {kind: 'error', message: e?.message ?? '대화를 만들지 못했습니다.'};
}

export type DraftAction = {kind: 'none'} | {kind: 'send'; text: string} | {kind: 'draft'; draft: Draft; message: string} | {kind: 'info'; message: string} | {kind: 'error'; message: string};

/** 번호면 목록의 그 항목, 아니면 이름 · id로 찾는다. */
function find<T extends {id: string; name: string}>(list: T[], value: string): T | undefined {
  if (/^\d+$/.test(value)) {
    const n = Number(value);
    if (n >= 1 && n <= list.length) return list[n - 1];
  }
  return list.find(p => p.id === value) ?? list.find(p => p.name === value);
}

/**
 * 초안의 입력칸에 친 글 → 할 일. /project · /profile · /mode는 들고 있는 값을 바꾸고(서버에 아무것도 보내지 않는다), 메시지로 보내지 않는다.
 * 아직 대화가 없으므로 /continue는 받지 않는다. 그 밖은 대화 화면의 입력칸(chatSettings.ts inputAction)과 같다.
 */
export function draftInput(text: string, d: Draft, ctx: DraftContext): DraftAction {
  if (!text.trim()) return {kind: 'none'};
  const cmd = parseCommand(text);
  const v = draftView(d, ctx);
  const profiles = chatProfiles(ctx.profiles);
  switch (cmd.type) {
    case 'text':
      return {kind: 'send', text: cmd.text};
    case 'mode':
      if (!cmd.value) return {kind: 'info', message: `승인 방식: ${modeLabel(v.mode)}`};
      if (!MODE_SHORT[cmd.value]) return {kind: 'error', message: `승인 방식은 ${Object.keys(MODE_SHORT).join(' | ')} 중 하나여야 합니다.`};
      return {kind: 'draft', draft: {...d, mode: cmd.value}, message: `승인 방식 → ${modeLabel(cmd.value)}`};
    case 'project': {
      if (cmd.value === null) {
        const list = [...ctx.projects.map((p, i) => `${i + 1} ${p.name}`), `${NO_PROJECT} 기본 작업 공간`].join(' · ');
        return {kind: 'info', message: `지금: ${v.projectLabel} (${v.folder}) · 고를 수 있는 것: ${list} · 바꾸려면 /project <번호 · 이름 | ->`};
      }
      if (cmd.value === NO_PROJECT) return {kind: 'draft', draft: {...d, project: null}, message: '프로젝트 → 기본 작업 공간'};
      const p = find(ctx.projects, cmd.value);
      if (!p) return {kind: 'error', message: `프로젝트를 찾을 수 없습니다: ${cmd.value} — 목록은 /project`};
      return {kind: 'draft', draft: {...d, project: p.id}, message: `프로젝트 → ${p.name}${p.path ? ` (${p.path})` : ''}`};
    }
    case 'profile': {
      if (cmd.value === null) {
        const list = profiles.map((p, i) => `${i + 1} ${p.name}`).join(' · ');
        return {kind: 'info', message: `지금: ${v.profileLabel} · 고를 수 있는 것: ${list || '없음'} · 바꾸려면 /profile <번호 · 이름>`};
      }
      const p = find(profiles, cmd.value);
      if (!p) return {kind: 'error', message: `대화에 쓸 수 있는 프로필 중에 없습니다: ${cmd.value} — 목록은 /profile`};
      const mode = d.mode ?? String(p.permission_mode ?? '');
      return {kind: 'draft', draft: {...d, profile: p.id}, message: `프로필 → ${p.name}${mode ? ` · 승인 방식 ${modeLabel(mode)}` : ''}`};
    }
    case 'continue':
      return {kind: 'error', message: '아직 대화를 만들지 않았습니다. 첫 메시지 전에는 /project · /profile로 바로 바꿉니다.'};
    case 'help':
      return {kind: 'info', message: `명령: ${COMMAND_HELP.filter(([k]) => !k.startsWith('/continue')).map(([k, v]) => `${k} — ${v}`).join(' · ')} · 글이 /로 시작하면 //로 쓰세요`};
    case 'model':
      return {kind: 'info', message: cmd.message};
    case 'unknown':
    case 'error':
      return {kind: 'error', message: cmd.message};
    case 'local':
      return {kind: 'error', message: `모르는 명령입니다: /${cmd.name} — 명령 목록은 /help, 글로 보내려면 //${cmd.name}`};
  }
}
