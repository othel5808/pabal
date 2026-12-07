// 대화 설정 ④: 창 없이 대화 시작하기(웹 초안). 화면 없이 순수 모듈(web/src/chatDraft.ts)을 시험하고,
// 초안이 만든 본문을 실제 서버(POST /api/sessions)에 보내 받는 쪽을 시험한다. 서버 동작 자체(profile 생략 · 409 no_profile)는 2단계가 시험한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { world } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import type { Db } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createApp } from '../src/server/server.ts';
import { PROFILE_MODEL_OPTION } from '../web/src/chatSettings.ts';
import { LOADING_SEND_TEXT, chooseDraftModel, MODEL_CHECK_TEXT, NO_PROFILE_TEXT, changeDraft, checkModel, closeFinishedDraftPane, createBody, draftPaneOpener, createFailure, draftInput, draftView, newDraft, retryTarget, settleDraft, type DraftDefaults } from '../web/src/chatDraft.ts';

const projects = [
  { id: 'prj_a', name: '가게', path: '/tmp/example/shop' },
  { id: 'prj_b', name: '블로그', path: '/tmp/example/blog' },
];
const profiles = [
  { id: 'pf_n', name: '기본', runner: 'native', model: 'model-x', permission_mode: 'ask' },
  { id: 'pf_c', name: '클로드', runner: 'claude', model: null, permission_mode: 'edit' },
  { id: 'pf_w', name: '일꾼', runner: 'shell', model: null, permission_mode: 'auto' },
];
const defaults: DraftDefaults = { project: null, cwd: '/tmp/example/home/workspace', profile: { id: 'pf_n', name: '기본', runner: 'native', model: 'model-x' }, permission_mode: 'ask' };
const ctx = { defaults, projects, profiles };

test('초안: 아무것도 고르지 않으면 서버 기본값을 보이고, 첫 메시지의 본문에는 아무 설정도 넣지 않는다(서버가 정한다)', () => {
  const d = newDraft();
  assert.deepEqual(d, { project: null, profile: null, mode: null, model: null });
  const v = draftView(d, ctx);
  assert.equal(v.noProfile, false);
  assert.equal(v.projectLabel, '기본 작업 공간');
  assert.equal(v.projectValue, '-');
  assert.equal(v.folder, '/tmp/example/home/workspace');
  assert.equal(v.profileValue, 'pf_n');
  assert.equal(v.profileLabel, '기본 · native · model-x');
  assert.equal(v.mode, 'ask');
  assert.equal(v.model, 'model-x');
  assert.deepEqual(createBody(d), {});
});

test('초안: 프로젝트 화면(목록의 프로젝트)에서 왔으면 그 프로젝트를 들고 시작한다 — 본문에 프로젝트만', () => {
  const d = newDraft('prj_a');
  assert.deepEqual(createBody(d), { project: 'prj_a' });
  // 설정 줄의 폴더 · 기본 프로필은 그 프로젝트로 읽은 서버 기본값을 따른다.
  const v = draftView(d, { ...ctx, defaults: { ...defaults, project: projects[0]!, cwd: '/tmp/example/shop' } });
  assert.equal(v.projectLabel, '가게');
  assert.equal(v.projectValue, 'prj_a');
  assert.equal(v.folder, '/tmp/example/shop');
});

test('초안: 고른 프로젝트 · 프로필 · 승인 방식은 화면 상태로 들고 있다가 본문에 그대로 넣는다', () => {
  const d = { project: 'prj_b', profile: 'pf_c', mode: 'plan', model: null };
  assert.deepEqual(createBody(d), { project: 'prj_b', profile: 'pf_c', permission_mode: 'plan' });
  const v = draftView(d, ctx);
  assert.equal(v.profileLabel, '클로드 · claude CLI · 기본 모델');
  assert.equal(v.mode, 'plan');
  // 승인 방식을 고르지 않았으면 고른 프로필의 것을 보이고, 본문에는 넣지 않는다(서버도 그 프로필 것을 쓴다).
  const u = { project: null, profile: 'pf_c', mode: null, model: null };
  assert.equal(draftView(u, ctx).mode, 'edit');
  assert.deepEqual(createBody(u), { profile: 'pf_c' });
});

test('초안의 /project · /profile · /mode는 들고 있는 값을 바꾸고 메시지로 보내지 않는다', () => {
  let d = newDraft();
  let a = draftInput('/project 2', d, ctx);
  assert.equal(a.kind, 'draft');
  d = (a as { draft: typeof d }).draft;
  assert.equal(d.project, 'prj_b');
  a = draftInput('/project 가게', d, ctx);
  d = (a as { draft: typeof d }).draft;
  assert.equal(d.project, 'prj_a');
  a = draftInput('/project -', d, ctx);
  d = (a as { draft: typeof d }).draft;
  assert.equal(d.project, null);
  a = draftInput('/profile 2', d, ctx);
  d = (a as { draft: typeof d }).draft;
  assert.equal(d.profile, 'pf_c');
  assert.match((a as { message: string }).message, /클로드/);
  // 대화에 못 쓰는 프로필 · 없는 이름은 바꾸지 않고 알린다.
  assert.equal(draftInput('/profile 일꾼', d, ctx).kind, 'error');
  assert.equal(draftInput('/project 없는곳', d, ctx).kind, 'error');
  a = draftInput('/mode auto', d, ctx);
  d = (a as { draft: typeof d }).draft;
  assert.equal(d.mode, 'auto');
  assert.equal(draftInput('/mode 아무거나', d, ctx).kind, 'error');
  assert.deepEqual(createBody(d), { profile: 'pf_c', permission_mode: 'auto' });
  // 값 없는 명령은 지금 값을 알리고, /continue는 아직 대화가 없으니 바로 바꾸라고 알린다.
  const info = draftInput('/project', d, ctx);
  assert.equal(info.kind, 'info');
  assert.match((info as { message: string }).message, /1 가게/);
  assert.equal(draftInput('/continue project 1', d, ctx).kind, 'error');
  assert.equal(draftInput('/help', d, ctx).kind, 'info');
  // 명령이 아닌 글 · "//"는 보낸다.
  assert.deepEqual(draftInput('안녕', d, ctx), { kind: 'send', text: '안녕' });
  assert.deepEqual(draftInput('//project', d, ctx), { kind: 'send', text: '/project' });
});

test('초안: 대화에 쓸 프로필이 없으면(기본값에 프로필 없음 · 409 no_profile) 안내 상태가 된다', () => {
  const v = draftView(newDraft(), { ...ctx, defaults: { ...defaults, profile: null, permission_mode: null } });
  assert.equal(v.noProfile, true);
  assert.equal(NO_PROFILE_TEXT, '대화에 쓸 수 있는 프로필이 없습니다. 계정과 프로필을 먼저 만드세요');
  assert.deepEqual(createFailure({ code: 'no_profile', message: '…' }), { kind: 'no_profile' });
  assert.deepEqual(createFailure({ code: 'cross_site', message: '다른 곳에서 온 요청' }), { kind: 'error', message: '다른 곳에서 온 요청' });
  // 고른 프로필이 있으면 기본값에 프로필이 없어도(그럴 일은 드물다) 안내하지 않는다.
  assert.equal(draftView({ project: null, profile: 'pf_n', mode: null, model: null }, { ...ctx, defaults: { ...defaults, profile: null } }).noProfile, false);
});

test('초안: 프로젝트를 바꾼 뒤 그 프로젝트의 기본값을 읽기 전에는 앞 프로젝트의 프로필 · 승인 방식을 보이지 않고 보내지 않는다', () => {
  // 기본값은 기본 작업 공간(프로젝트 없음)으로 읽은 것인데 초안은 가게로 바뀌었다 — 가게의 기본 프로필은 아직 모른다.
  const d = newDraft('prj_a');
  const v = draftView(d, ctx);
  assert.equal(v.ready, false);
  assert.notEqual(v.profileValue, 'pf_n');
  assert.doesNotMatch(v.profileLabel, /기본 · native/);
  assert.match(v.profileLabel, /읽는 중/);
  assert.equal(v.mode, '');
  assert.equal(v.folder, '/tmp/example/shop');
  assert.equal(v.noProfile, false);
  const a = draftInput('안녕', d, ctx);
  assert.equal(a.kind, 'error');
  assert.match((a as { message: string }).message, /읽는 중/);
  // 명령은 기다리지 않는다(들고 있는 값만 바꾼다).
  assert.equal(draftInput('/mode plan', d, ctx).kind, 'draft');
  // 가게로 읽은 기본값이 오면 그것을 보이고 보낸다.
  const shop = { ...ctx, defaults: { ...defaults, project: projects[0]!, cwd: '/tmp/example/shop', profile: { id: 'pf_c', name: '클로드', runner: 'claude', model: null }, permission_mode: 'edit' } };
  const w = draftView(d, shop);
  assert.equal(w.ready, true);
  assert.equal(w.profileValue, 'pf_c');
  assert.equal(w.mode, 'edit');
  assert.deepEqual(draftInput('안녕', d, shop), { kind: 'send', text: '안녕' });
  // 글 없이 파일만 보내도 기본값을 읽을 때까지 기다린다. 파일도 글도 없으면 아무것도 하지 않는다.
  const f = draftInput('', d, ctx, true);
  assert.equal(f.kind, 'error');
  assert.match((f as { message: string }).message, /읽는 중/);
  assert.deepEqual(draftInput('  ', d, ctx), { kind: 'none' });
  assert.deepEqual(draftInput('', d, shop, true), { kind: 'send', text: '' });
  assert.deepEqual(draftInput('', d, shop), { kind: 'none' });
  // 프로필 · 승인 방식을 직접 골랐으면 기본값과 상관없으니 그 값을 보인다(보내기는 기본값을 읽을 때까지 기다린다 — 폴더 등이 그 프로젝트 것이어야 한다).
  const chosen = draftView({ project: 'prj_a', profile: 'pf_n', mode: 'auto', model: null }, ctx);
  assert.equal(chosen.profileValue, 'pf_n');
  assert.equal(chosen.mode, 'auto');
  // 프로젝트 없음으로 돌아왔는데 기본값이 아직 가게 것이면, 폴더도 아직 모른다.
  const back = draftView(newDraft(), shop);
  assert.equal(back.ready, false);
  assert.doesNotMatch(back.folder, /shop/);
});

test('초안: 대화를 만든 뒤 파일 · 메시지 보내기가 실패하면, 설정이 그대로면 그 대화를 다시 쓰고 바뀌었으면 앞 대화를 지우지 않고 새로 만든다', () => {
  const d = { project: 'prj_a', profile: null, mode: null, model: null };
  assert.deepEqual(retryTarget(null, d), { kind: 'create' });
  const created = { id: 's_1', body: createBody(d) };
  assert.deepEqual(retryTarget(created, d), { kind: 'reuse', id: 's_1' });
  assert.deepEqual(retryTarget(created, { ...d }), { kind: 'reuse', id: 's_1' });
  // 설정이 달라지면 언제나 새로 만든다 — 지우는 갈래(replace)는 없다.
  for (const changed of [{ ...d, project: 'prj_b' }, { ...d, project: null }, { ...d, profile: 'pf_c' }, { ...d, mode: 'plan' }]) assert.deepEqual(retryTarget(created, changed), { kind: 'create' }, JSON.stringify(changed));
});

test('초안 /model: 들고 있는 값만 바꾸고, /profile이면 버리고, 본문 · 다시 쓰기 판단 · 설정 줄 글에 들어간다', () => {
  let d = newDraft();
  let a = draftInput('/model gpt-y', d, ctx);
  assert.equal(a.kind, 'draft');
  d = (a as { draft: typeof d }).draft;
  assert.equal(d.model, 'gpt-y');
  assert.equal((a as { message: string }).message, '모델 바꿈: gpt-y');
  assert.equal(draftView(d, ctx).model, 'gpt-y');
  assert.deepEqual(createBody(d), { model: 'gpt-y' });
  const info = draftInput('/model', d, ctx);
  assert.equal(info.kind, 'info');
  assert.match((info as { message: string }).message, /^모델: gpt-y \(이 대화에서 고름\) · 같은 실행기\(native\) 프로필의 모델: model-x · 바꾸려면 \/model <이름 \| ->/);
  a = draftInput('/model -', d, ctx);
  assert.equal((a as { draft: typeof d }).draft.model, null);
  assert.equal((a as { message: string }).message, '모델 바꿈: 프로필 기본 (model-x)');
  assert.match((draftInput('/model', newDraft(), ctx) as { message: string }).message, /^모델: model-x \(프로필 기본\)/);
  // 프로필을 바꾸면 고른 모델을 버린다(다른 실행기로 넘어가지 않게).
  a = draftInput('/profile 클로드', d, ctx);
  d = (a as { draft: typeof d }).draft;
  assert.equal(d.profile, 'pf_c');
  assert.equal(d.model, null);
  assert.equal(draftView(d, ctx).model, '기본 모델');
  assert.deepEqual(createBody(d), { profile: 'pf_c' });
  // 고른 모델이 다르면 앞서 만든 대화를 다시 쓰지 않는다.
  const base = { project: null, profile: null, mode: null, model: 'gpt-y' };
  const created = { id: 's_1', body: createBody(base) };
  assert.deepEqual(retryTarget(created, base), { kind: 'reuse', id: 's_1' });
  assert.deepEqual(retryTarget(created, { ...base, model: 'gpt-z' }), { kind: 'create' });
  assert.deepEqual(retryTarget(created, { ...base, model: null }), { kind: 'create' });
  assert.match((draftInput('/help', newDraft(), ctx) as { message: string }).message, /\/model <이름 \| ->/);
});

test('초안 /model 뒤 실제로 쓰일 프로필이 바뀌면(선택기 · 프로젝트의 기본 프로필) 고른 모델을 버리고, 되돌아와도 되살리지 않는다', () => {
  const chosen = (draftInput('/model gpt-y', newDraft(), ctx) as { draft: ReturnType<typeof newDraft> }).draft;
  assert.deepEqual(createBody(chosen), { model: 'gpt-y' });
  // 설정 줄의 프로필 선택기(화면은 changeDraft를 거친다)로 다른 프로필 → 버림.
  const picked = changeDraft(chosen, { profile: 'pf_c' }, ctx);
  assert.equal(picked.model, null);
  assert.deepEqual(createBody(picked), { profile: 'pf_c' }, '앞 프로필에서 고른 모델은 본문에 실리지 않는다');
  assert.equal(draftView(picked, ctx).model, '기본 모델');
  assert.match((draftInput('/model', picked, ctx) as { message: string }).message, /^모델: 기본 모델 \(프로필 기본\)/);
  // 원래 프로필(기본 프로필 pf_n)로 돌아와도 버린 모델은 돌아오지 않는다.
  const back = changeDraft(picked, { profile: 'pf_n' }, ctx);
  assert.equal(back.model, null);
  assert.deepEqual(createBody(back), { profile: 'pf_n' });
  // 실제로 쓰일 프로필이 같으면(기본 프로필 pf_n을 선택기로 명시) 그대로 둔다.
  assert.deepEqual(createBody(changeDraft(chosen, { profile: 'pf_n' }, ctx)), { profile: 'pf_n', model: 'gpt-y' });
  // 승인 방식만 바꾸면 그대로.
  assert.equal(changeDraft(chosen, { mode: 'plan' }, ctx).model, 'gpt-y');
  // 다시 쓰기 판단도 실제로 보낼 본문으로 견준다.
  const created = { id: 's_1', body: createBody(chosen) };
  assert.deepEqual(retryTarget(created, picked), { kind: 'create' });
});

test('초안 /model 뒤 프로필을 고르지 않고 프로젝트를 바꾸면 그 프로젝트의 실제 기본 프로필로 정한다 — 같으면 두고, 다르면 응답 순서와 관계없이 버린다', () => {
  const chosen = (draftInput('/model gpt-y', newDraft(), ctx) as { draft: ReturnType<typeof newDraft> }).draft;
  const shop = { ...ctx, defaults: { ...defaults, project: projects[0]!, cwd: '/tmp/example/shop', profile: { id: 'pf_c', name: '클로드', runner: 'claude', model: null }, permission_mode: 'edit' } };
  const same = { ...ctx, defaults: { ...defaults, project: projects[1]!, cwd: '/tmp/example/blog' } };
  // 기본 프로필이 같은 프로젝트(prj_b — pf_n): 바꾼 직후에는 아직 모르므로 들고만 있다가, 기본값이 오면 그대로 둔다.
  const toSame = changeDraft(chosen, { project: 'prj_b' }, ctx);
  assert.equal(toSame.model, 'gpt-y');
  assert.equal(draftView(toSame, ctx).ready, false);
  const sameSettled = settleDraft(toSame, same);
  assert.equal(sameSettled.model, 'gpt-y');
  assert.deepEqual(sameSettled.modelCheck, []);
  assert.deepEqual(createBody(sameSettled), { project: 'prj_b', model: 'gpt-y' });
  assert.equal(draftInput('보내기', sameSettled, same).kind, 'send');
  assert.equal(settleDraft(sameSettled, same), sameSettled, '바뀔 것이 없으면 같은 객체');
  assert.equal(changeDraft(sameSettled, { mode: 'plan' }, same).model, 'gpt-y');
  // 기본 프로필이 다른 프로젝트(prj_a — pf_c): 기본값이 오면 버린다.
  const toShop = changeDraft(chosen, { project: 'prj_a' }, ctx);
  assert.equal(toShop.model, 'gpt-y');
  const shopSettled = settleDraft(toShop, shop);
  assert.equal(shopSettled.model, null);
  assert.deepEqual(createBody(shopSettled), { project: 'prj_a' });
  // 원래 프로젝트로 돌아와도 되살아나지 않는다.
  const home = settleDraft(changeDraft(shopSettled, { project: null }, shop), ctx);
  assert.equal(home.model, null);
  assert.deepEqual(createBody(home), {});
  // 중간 프로젝트(prj_a)의 기본값이 화면에 오기 전에 원래 프로젝트로 돌아오면: 그 프로젝트를 확인할 때까지 들고 있고, 보내지 않는다.
  const returned = settleDraft(changeDraft(toShop, { project: null }, ctx), ctx);
  assert.equal(returned.model, 'gpt-y');
  assert.deepEqual(returned.modelCheck, ['prj_a']);
  assert.equal(draftView(returned, ctx).ready, true);
  assert.deepEqual(draftInput('보내기', returned, ctx), { kind: 'error', message: MODEL_CHECK_TEXT });
  assert.deepEqual(draftInput('', returned, ctx, true), { kind: 'error', message: MODEL_CHECK_TEXT });
  // 늦게 온 prj_a의 기본값(pf_c) → 버린다. 되살아나지 않는다.
  const late = checkModel(returned, 'prj_a', 'pf_c');
  assert.equal(late.model, null);
  assert.deepEqual(createBody(settleDraft(late, ctx)), {});
  assert.equal(draftInput('보내기', late, ctx).kind, 'send');
  // 같은 길로 prj_b를 거쳐 돌아왔다면 확인 뒤 그대로 둔다.
  const viaSame = settleDraft(changeDraft(toSame, { project: null }, ctx), ctx);
  const ok = checkModel(viaSame, 'prj_b', 'pf_n');
  assert.equal(ok.model, 'gpt-y');
  assert.deepEqual(ok.modelCheck, []);
  assert.deepEqual(createBody(ok), { model: 'gpt-y' });
  // 두 프로젝트를 거쳤으면 응답 순서와 관계없이 하나라도 다르면 버린다.
  const both = changeDraft(changeDraft(toSame, { project: 'prj_a' }, ctx), { project: null }, ctx);
  assert.deepEqual(both.modelCheck, ['prj_b', 'prj_a']);
  const sameFirst = checkModel(both, 'prj_b', 'pf_n');
  assert.equal(sameFirst.model, 'gpt-y');
  assert.equal(checkModel(sameFirst, 'prj_a', 'pf_c').model, null);
  const shopFirst = checkModel(both, 'prj_a', 'pf_c');
  assert.equal(shopFirst.model, null);
  assert.equal(checkModel(shopFirst, 'prj_b', 'pf_n').model, null);
  // 확인할 것이 아닌 프로젝트의 응답은 아무것도 바꾸지 않는다.
  assert.equal(checkModel(both, 'prj_x', 'pf_c'), both);
  // 프로필을 고른 초안은 프로젝트가 바뀌어도 쓰일 프로필이 같다 — 확인 없이 그대로.
  const fixed = (draftInput('/model gpt-z', { ...newDraft(), profile: 'pf_n' }, ctx) as { draft: ReturnType<typeof newDraft> }).draft;
  const fixedMoved = changeDraft(fixed, { project: 'prj_a' }, ctx);
  assert.deepEqual(fixedMoved.modelCheck ?? [], []);
  assert.equal(settleDraft(fixedMoved, shop).model, 'gpt-z');
  // /model로 다시 고르거나 /model -로 되돌리면 확인할 것도 비운다.
  assert.deepEqual((draftInput('/model -', returned, ctx) as { draft: ReturnType<typeof newDraft> }).draft.modelCheck ?? [], []);
  assert.deepEqual((draftInput('/model gpt-w', returned, ctx) as { draft: ReturnType<typeof newDraft> }).draft.modelCheck, []);
  // 기본값을 읽는 중(프로필을 고르지 않음)에는 /model로 고르지 않는다 — 어느 프로필의 모델인지 모른다.
  assert.equal(draftInput('/model gpt-y', toShop, ctx).kind, 'error');
  // 화면의 프로젝트 · 프로필 선택기는 changeDraft를 거치고, 기본값이 오면 settleDraft를, 확인할 프로젝트는 그 기본값을 읽어 checkModel을 거친다.
  const src = readFileSync(new URL('../web/src/pages/Chat.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /setDraft\(\{\s*\.\.\.draft\s*,\s*(project|profile)\s*:/);
  assert.match(src, /changeDraft\(draft, \{project:/);
  assert.match(src, /changeDraft\(draft, \{profile:/);
  assert.match(src, /settleDraft\(draft, ctx\)/);
  assert.match(src, /checkModel\(/);
});

test('초안 화면은 대화를 지우는 요청을 보내지 않는다', () => {
  const src = readFileSync(new URL('../web/src/pages/Chat.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /api\(\s*'DELETE'\s*,\s*`\/api\/sessions/);
});

test('웹에서 대화를 만드는 곳은 초안의 첫 메시지 하나뿐이다 — 보드의 "새 대화"도 초안 창을 연다', () => {
  const chat = readFileSync(new URL('../web/src/pages/Chat.tsx', import.meta.url), 'utf8');
  const board = readFileSync(new URL('../web/src/pages/Board.tsx', import.meta.url), 'utf8');
  const creates = /api(<[^>]*>)?\(\s*'POST'\s*,\s*'\/api\/sessions'/g;
  // 보드는 대화를 곧바로 만들지 않는다(앞의 createSessionIn 같은 길도 없다).
  assert.equal((board.match(creates) ?? []).length, 0);
  assert.doesNotMatch(board, /createSessionIn/);
  assert.doesNotMatch(chat, /createSessionIn/);
  // 한 대화 보기에서도 만드는 곳은 DraftConversation의 보내기 하나다.
  assert.equal((chat.match(creates) ?? []).length, 1);
  const draft = chat.slice(chat.indexOf('export function DraftConversation'));
  assert.equal((draft.match(creates) ?? []).length, 1);
  // 보드는 초안 창(DraftConversation pane)을 쓴다.
  assert.match(board, /<DraftConversation\b[^>]*\bpane=/);
});

test('보드: 첫 메시지를 보낸 초안의 완료는 그 초안 창만 닫는다 — 그 사이 새로 연 초안 창(작성 중인 글)은 그대로 둔다', () => {
  const started = { project: null, n: 1 };
  // 그대로면 닫는다.
  assert.equal(closeFinishedDraftPane(started, 1), null);
  // 요청이 도는 사이 "새 대화" · 프로젝트로 새 초안(n=2)을 열었으면 그 창은 남긴다.
  const next = { project: 'prj_a', n: 2 };
  assert.equal(closeFinishedDraftPane(next, 1), next);
  // 그 사이 닫았으면 닫힌 그대로.
  assert.equal(closeFinishedDraftPane(null, 1), null);
  // 보드는 완료 콜백에 자기를 연 초안 번호를 묶어 이 규칙으로 닫는다.
  const board = readFileSync(new URL('../web/src/pages/Board.tsx', import.meta.url), 'utf8');
  assert.match(board, /closeFinishedDraftPane\(/);
  assert.doesNotMatch(board, /onCreated:\s*onDraftCreated\b/);
});

test('보드: 초안 창 표식은 다시 쓰이지 않는다 — 보내는 중에 무엇을 해도 늦게 온 완료는 뒤 초안과 글을 건드리지 않는다', () => {
  // ① 보내는 중에 새 초안을 열었다.
  {
    const open = draftPaneOpener();
    const a = open(null);
    const b = open(null);
    assert.notEqual(b.n, a.n);
    assert.equal(closeFinishedDraftPane(b, a.n), b);
  }
  // ② 보내는 중에 닫았다가 다시 열었다(앞에서는 번호가 1로 돌아가 뒤 초안이 닫혔다).
  {
    const open = draftPaneOpener();
    const a = open(null);
    let cur: { project: string | null; n: number } | null = null; // 닫기
    cur = open(null);
    assert.notEqual(cur.n, a.n);
    assert.equal(closeFinishedDraftPane(cur, a.n), cur);
  }
  // ③ 보내는 중에 다른 프로젝트 초안으로 바꿨다.
  {
    const open = draftPaneOpener();
    const a = open('prj_a');
    const b = open('prj_b');
    assert.equal(closeFinishedDraftPane(b, a.n), b);
    assert.equal(b.project, 'prj_b');
  }
  // 처음 연 초안 하나는 그대로면 닫힌다. 보드는 이 여는 함수로만 번호를 받는다(앞 번호에 1을 더하지 않는다).
  const open = draftPaneOpener();
  const only = open(null);
  assert.equal(closeFinishedDraftPane(only, only.n), null);
  const board = readFileSync(new URL('../web/src/pages/Board.tsx', import.meta.url), 'utf8');
  assert.match(board, /useState\(draftPaneOpener\)/);
  assert.doesNotMatch(board, /\.n \?\? 0\) \+ 1/);
  assert.doesNotMatch(board, /n:\s*1\b/);
});

test('보드: 보내는 중에 보드를 떠났으면(한 대화 보기 등) 늦게 온 완료는 아무것도 하지 않는다 — 주소를 보드로 바꾸지 않는다', () => {
  const board = readFileSync(new URL('../web/src/pages/Board.tsx', import.meta.url), 'utf8');
  // 완료 콜백은 보드가 떠 있을 때만 초안 창을 닫고 대화 창을 올린다(올리면 주소가 보드로 바뀐다).
  const body = board.slice(board.indexOf('const onDraftCreated'));
  const guard = body.indexOf('if (!mounted.current) return;');
  assert.ok(guard >= 0, '보드가 내려간 뒤의 완료를 막는 검사가 없다');
  assert.ok(guard < body.indexOf('closeFinishedDraftPane('));
  assert.ok(guard < body.indexOf('add(id)'));
  // 떠 있음 표시는 보드가 내려갈 때 꺼진다.
  assert.match(board, /return \(\) => \{\s*mounted\.current = false;\s*\};/);
});

test('한 대화 보기: 보내는 중에 초안을 떠났으면(새 초안 · 다른 대화) 늦게 온 완료가 주소를 바꾸지 않는다', () => {
  const chat = readFileSync(new URL('../web/src/pages/Chat.tsx', import.meta.url), 'utf8');
  const draft = chat.slice(chat.indexOf('export function DraftConversation'));
  assert.match(draft, /else if \(alive\.current\) go\(`chat\/\$\{id\}`\)/);
});

// ───────────── 받는 쪽: 실제 서버 ─────────────

async function withApp(db: Db) {
  const app = createApp(db, { port: 0, webDir: join(db.home, 'no-web') });
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { origin: base, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: res.status, json: (await res.json()) as any };
  };
  return { call, close: () => app.close() };
}

test('받는 쪽: 초안이 profile 없이 보낸 본문으로 대화가 만들어지고, no_profile 응답은 안내 상태가 된다', async () => {
  const w = world({ verify: [] });
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const agent = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'ask' }, 't');
  const a = await withApp(w.db);
  try {
    const before = (await a.call('GET', '/api/sessions?kind=chat')).json.length;
    // 들고 있는 동안은 아무것도 만들지 않는다(설정 줄은 읽기 전용 기본값만 읽는다).
    const d = await a.call('GET', '/api/sessions/defaults?project=demo');
    assert.equal(d.status, 200);
    assert.equal((await a.call('GET', '/api/sessions?kind=chat')).json.length, before);
    let r = await a.call('POST', '/api/sessions', createBody(newDraft('demo')));
    assert.equal(r.status, 200);
    assert.equal(r.json.profile_id, agent.id);
    assert.equal(r.json.project_id, w.project.id);
    assert.equal(r.json.permission_mode, 'ask');
    r = await a.call('POST', '/api/sessions', createBody({ project: null, profile: null, mode: 'plan', model: null }));
    assert.equal(r.json.permission_mode, 'plan');
    assert.equal(r.json.project_id, null);
    assert.equal(r.json.model, 'fake-1', '고르지 않으면 프로필의 모델');
    // 초안에서 고른 모델은 첫 메시지 때 본문에 실려 만든 대화의 모델이 된다.
    r = await a.call('POST', '/api/sessions', createBody({ ...newDraft(), model: 'gpt-y' }));
    assert.equal(r.status, 200);
    assert.equal(r.json.model, 'gpt-y');
    r = await a.call('POST', '/api/sessions', createBody({ ...newDraft(), model: '-x' }));
    assert.equal(r.status, 400);
    // 고른 모델을 든 채 기본 프로필이 같은 프로젝트로 옮기면, 그 프로젝트의 기본값(화면이 읽는 것)으로 확인한 뒤 모델이 그대로 실린다.
    const home = (await a.call('GET', '/api/sessions/defaults')).json as DraftDefaults;
    const hctx = { defaults: home, projects: [], profiles: [] };
    const chosen = (draftInput('/model gpt-y', newDraft(), hctx) as { draft: ReturnType<typeof newDraft> }).draft;
    const moved = changeDraft(chosen, { project: 'demo' }, hctx);
    assert.deepEqual(moved.modelCheck, ['demo']);
    const checked = checkModel(moved, 'demo', ((d.json as DraftDefaults).profile?.id ?? null));
    assert.deepEqual(checked.modelCheck, []);
    r = await a.call('POST', '/api/sessions', createBody(checked));
    assert.equal(r.status, 200);
    assert.equal(r.json.project_id, w.project.id);
    assert.equal(r.json.model, 'gpt-y');
  } finally {
    await a.close();
    w.cleanup();
  }
  const e = world();
  const b = await withApp(e.db);
  try {
    const d = await b.call('GET', '/api/sessions/defaults');
    assert.equal(draftView(newDraft(), { defaults: d.json as DraftDefaults, projects: [], profiles: [] }).noProfile, true);
    const r = await b.call('POST', '/api/sessions', createBody(newDraft()));
    assert.equal(r.status, 409);
    assert.deepEqual(createFailure((r.json as Row).error), { kind: 'no_profile' });
  } finally {
    await b.close();
    e.cleanup();
  }
});

test('초안의 모델 칸: 고른 값 / 프로필 기본, 목록은 초안이 쓸 프로필의 실행기, 고르기는 들고 있는 값만 바꾼다', () => {
  const more = [...profiles, { id: 'pf_c2', name: '클로드2', runner: 'claude', model: 'claude-opus-5-5' }, { id: 'pf_n2', name: '둘째', runner: 'native', model: 'model-y' }];
  const c = { ...ctx, profiles: more };
  const v = draftView(newDraft(), c);
  assert.equal(v.modelValue, PROFILE_MODEL_OPTION);
  assert.equal(v.modelLabel, 'model-x (프로필 기본)');
  // 목록은 초안이 쓸 프로필의 실행기 · 계정으로 받는다(GET /api/models). "프로필 기본" 줄은 그 프로필의 모델.
  assert.equal(v.modelRunner, 'native');
  assert.equal(v.modelBase.label, '프로필 기본 · model-x');
  // 고르기 → 들고 있는 값.
  const a = chooseDraftModel(newDraft(), c, 'model-y');
  assert.equal(a.kind, 'draft');
  const d = (a as { draft: ReturnType<typeof newDraft> }).draft;
  assert.equal(d.model, 'model-y');
  assert.equal((a as { message: string }).message, '모델 바꿈: model-y');
  const w = draftView(d, c);
  assert.equal(w.modelValue, 'model-y');
  assert.equal(w.modelLabel, 'model-y');
  assert.deepEqual(createBody(d), { model: 'model-y' });
  // 목록 밖의 고른 모델(직접 적기)도 지금 값으로 보인다.
  const custom = (chooseDraftModel(newDraft(), c, 'my-model') as { draft: ReturnType<typeof newDraft> }).draft;
  assert.equal(draftView(custom, c).modelValue, 'my-model');
  assert.equal(draftView(custom, c).modelLabel, 'my-model');
  // 프로필 기본으로.
  const back = chooseDraftModel(d, c, null);
  assert.equal((back as { draft: ReturnType<typeof newDraft> }).draft.model, null);
  assert.equal((back as { message: string }).message, '모델 바꿈: 프로필 기본 (model-x)');
  // 프로필을 claude로 바꾸면 고른 모델은 버리고 목록이 claude 쪽으로.
  const pc = changeDraft(d, { profile: 'pf_c' }, c);
  assert.equal(pc.model, null);
  const pv = draftView(pc, c);
  assert.equal(pv.modelValue, PROFILE_MODEL_OPTION);
  assert.equal(pv.modelLabel, '기본 모델 (프로필 기본)');
  assert.equal(pv.modelRunner, 'claude');
  assert.equal(pv.modelBase.label, '프로필 기본 · 기본 모델');
  // 프로젝트의 기본값을 읽는 중이면 고르지 않고 기다리라고 한다.
  assert.deepEqual(chooseDraftModel({ ...newDraft(), project: 'prj_a' }, c, 'model-y'), { kind: 'error', message: LOADING_SEND_TEXT });
  // /model 명령도 같은 길이다.
  assert.deepEqual(draftInput('/model model-y', newDraft(), c), a);
});

// ───────────── 대화 yolo(4/4 웹): 초안의 /yolo ─────────────

test('초안 /yolo on: 확인을 거치는 초안 바꾸기, createBody에 yolo가 실린다. 이어 /yolo off면 빠지고 승인 방식은 그대로 — 서버 호출 없음', () => {
  const d0 = { ...newDraft(), mode: 'plan' };
  const on = draftInput('/yolo on', d0, ctx);
  assert.equal(on.kind, 'draft');
  assert.equal((on as { confirm?: string }).confirm, 'yolo');
  const d1 = (on as { draft: typeof d0 }).draft;
  assert.deepEqual(createBody(d1), { permission_mode: 'plan', yolo: true });
  const off = draftInput('/yolo off', d1, ctx);
  assert.equal(off.kind, 'draft');
  assert.equal((off as { confirm?: string }).confirm, undefined);
  const d2 = (off as { draft: typeof d0; message: string }).draft;
  assert.deepEqual(createBody(d2), { permission_mode: 'plan' });
  assert.match((off as { message: string }).message, /대화 YOLO 꺼짐/);
  // 인자 없는 /yolo는 바꾸기
  assert.equal((draftInput('/yolo', d0, ctx) as { draft: { yolo?: boolean } }).draft.yolo, true);
  assert.equal((draftInput('/yolo', d1, ctx) as { draft: { yolo?: boolean } }).draft.yolo, false);
});

test('초안 /yolo: 이미 그 상태면 안내, 잘못된 인자는 오류, //yolo는 글, /help에 /yolo', () => {
  assert.equal(draftInput('/yolo off', newDraft(), ctx).kind, 'info');
  assert.equal(draftInput('/yolo on', { ...newDraft(), yolo: true }, ctx).kind, 'info');
  assert.equal(draftInput('/yolo maybe', newDraft(), ctx).kind, 'error');
  assert.deepEqual(draftInput('//yolo', newDraft(), ctx), { kind: 'send', text: '/yolo' });
  assert.match((draftInput('/help', newDraft(), ctx) as { message: string }).message, /\/yolo \[on\|off\]/);
});

test('초안 yolo: 다시 보낼 때 yolo를 바꿨으면 앞 대화를 다시 쓰지 않는다', () => {
  const d = newDraft();
  const created = { id: 's_1', body: createBody(d) };
  assert.deepEqual(retryTarget(created, { ...d, yolo: true }), { kind: 'create' });
  assert.deepEqual(retryTarget({ id: 's_2', body: createBody({ ...d, yolo: true }) }, { ...d, yolo: true }), { kind: 'reuse', id: 's_2' });
});
