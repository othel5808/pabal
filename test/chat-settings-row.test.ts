// 웹 대화 화면의 설정 줄과 입력칸 /명령(docs/chat-settings-plan.md 5.5). 화면 없이 순수 모듈만 시험한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BASE_MODEL, pickerView, type ModelGroup } from '../web/src/modelPicker.ts';
import { ADD_PROJECT, NO_PROJECT, PROCESS_NOTE, PROFILE_MODEL_OPTION, handoverView, profileModelBase, inputAction, profileOptions, projectOptions, resultText, sessionHeadText, settingsView, stripCarry, type SettingsState } from '../web/src/chatSettings.ts';

const projects = [
  { id: 'prj_a', name: '가게', path: '/tmp/example/shop' },
  { id: 'prj_b', name: '블로그', path: '/tmp/example/blog' },
];
const profiles = [
  { id: 'pf_n', name: '기본', runner: 'native', model: 'model-x', permission_mode: 'ask' },
  { id: 'pf_c', name: '클로드', runner: 'claude', model: null, permission_mode: 'edit' },
];

const base: SettingsState = {
  session_id: 's_1',
  kind: 'chat',
  project: null,
  cwd: '/tmp/example/home/workspace',
  profile: profiles[0]!,
  model: 'model-x',
  permission_mode: 'ask',
  next_mode: null,
  started: false,
  busy: false,
  blocked: { project: null, profile: null, permission_mode: null },
  carry: null,
};

test('설정 줄: 프로젝트가 없으면 기본 작업 공간, 폴더 · 프로필(실행기 · 모델) · 승인 방식을 보이고 고를 수 있다', () => {
  const v = settingsView(base);
  assert.equal(v.project.label, '기본 작업 공간');
  assert.equal(v.project.state, 'pick');
  assert.equal(v.project.reason, null);
  assert.equal(v.folder, '/tmp/example/home/workspace');
  assert.equal(v.profile.label, '기본 · native · model-x');
  assert.equal(v.profile.state, 'pick');
  assert.equal(v.mode.label, '묻기');
  assert.equal(v.mode.next, null);
  assert.equal(v.mode.canUndo, false);
  assert.equal(v.mode.note, PROCESS_NOTE);
  assert.match(PROCESS_NOTE, /이전 명령이 띄워 둔 프로세스는 그때 권한으로 계속 돌 수 있습니다/);
});

test('설정 줄: 프로젝트 이름 · CLI 실행기 · 모델 없음', () => {
  const v = settingsView({ ...base, project: projects[0]!, cwd: projects[0]!.path, profile: profiles[1]!, model: null });
  assert.equal(v.project.label, '가게');
  assert.equal(v.folder, '/tmp/example/shop');
  assert.equal(v.profile.label, '클로드 · claude CLI · 기본 모델');
});

test('설정 줄: next_mode면 "다음 턴부터 △△"와 되돌리기', () => {
  const v = settingsView({ ...base, busy: true, next_mode: { mode: 'auto', actor: 'user:web', requested_at: 1 } });
  assert.equal(v.mode.label, '묻기');
  assert.equal(v.mode.next, '다음 턴부터 자동');
  assert.equal(v.mode.canUndo, true);
});

test('설정 줄: 막힌 항목은 서버가 준 이유를 보이고 고를 수 없다', () => {
  const busy = { code: 'busy', message: '요청이 끝난 뒤에 바꿀 수 있습니다. 지금 끝내려면 멈춤을 누르세요' };
  const proc = { code: 'procs_running', message: '이 대화가 띄운 백그라운드 프로세스가 돌고 있습니다.' };
  const v = settingsView({ ...base, busy: true, blocked: { project: busy, profile: proc, permission_mode: null } });
  assert.equal(v.project.state, 'blocked');
  assert.equal(v.project.reason, busy.message);
  assert.equal(v.profile.state, 'blocked');
  assert.equal(v.profile.reason, proc.message);
  const nc = settingsView({ ...base, kind: 'sub', started: true, blocked: { project: { code: 'not_chat', message: '사용자 대화에서만 바꿀 수 있습니다.' }, profile: { code: 'not_chat', message: '사용자 대화에서만 바꿀 수 있습니다.' }, permission_mode: null } });
  assert.equal(nc.project.state, 'blocked');
  assert.equal(nc.profile.state, 'blocked');
});

test('설정 줄: 첫 메시지 뒤 프로젝트 · 프로필 칸은 "이어 가기"', () => {
  const v = settingsView({
    ...base,
    started: true,
    blocked: {
      project: { code: 'started', message: '첫 메시지를 보낸 뒤에는 프로젝트를 바꿀 수 없습니다. 이어 가기(/continue project …)로 새 대화를 여세요' },
      profile: { code: 'profile_started', message: '첫 메시지를 보낸 뒤에는 프로필을 바꿀 수 없습니다. 이어 가기(/continue profile …)로 새 대화를 여세요' },
      permission_mode: null,
    },
  });
  assert.equal(v.project.state, 'continue');
  assert.equal(v.profile.state, 'continue');
  assert.match(v.project.reason ?? '', /첫 메시지를 보낸 뒤/);
});

test('설정 줄: 첫 메시지 뒤라도 started · profile_started가 아닌 이유(요청 중 등)로 막히면 이어 가기 없이 이유를 보이고 막는다', () => {
  const busy = { code: 'busy', message: '요청이 끝난 뒤에 바꿀 수 있습니다. 지금 끝내려면 멈춤을 누르세요' };
  const v = settingsView({ ...base, started: true, busy: true, blocked: { project: busy, profile: busy, permission_mode: null } });
  assert.equal(v.project.state, 'blocked');
  assert.equal(v.project.reason, busy.message);
  assert.equal(v.profile.state, 'blocked');
  const h = { code: 'open_handoff', message: '넘기거나 넘겨받은 일이 끝나지 않았습니다.' };
  assert.equal(settingsView({ ...base, started: true, blocked: { project: h, profile: h, permission_mode: null } }).project.state, 'blocked');
  // /continue도 같은 이유로 막는다(보내지 않고 이유를 보인다).
  const ctx = { settings: { ...base, started: true, busy: true, blocked: { project: busy, profile: busy, permission_mode: null } }, projects, profiles };
  assert.deepEqual(inputAction('/continue project 1', ctx), { kind: 'error', message: busy.message });
  assert.deepEqual(inputAction('/continue profile 2', ctx), { kind: 'error', message: busy.message });
});

test('고르기 목록: 기본 작업 공간 · 프로젝트들 · 끝에 "프로젝트 추가…"; 프로필은 대화용만', () => {
  const opts = projectOptions(projects);
  assert.deepEqual(opts.map((o) => o.value), [NO_PROJECT, 'prj_a', 'prj_b', ADD_PROJECT]);
  assert.equal(opts.at(-1)!.label, '프로젝트 추가…');
  const p = profileOptions([...profiles, { id: 'pf_s', name: '셸', runner: 'shell', model: null, permission_mode: 'auto' }]);
  assert.deepEqual(p.map((o) => o.value), ['pf_n', 'pf_c']);
});

test('입력 글 → 할 일의 표', () => {
  const ctx = { settings: base, projects, profiles };
  const rows: [string, unknown][] = [
    ['고쳐 줘', { kind: 'send', text: '고쳐 줘' }],
    ['/Users/me/a.txt 읽어 줘', { kind: 'send', text: '/Users/me/a.txt 읽어 줘' }],
    ['//mode auto', { kind: 'send', text: '/mode auto' }],
    ['   ', { kind: 'none' }],
    ['/mode auto', { kind: 'patch', body: { permission_mode: 'auto' } }],
    ['/mode', { kind: 'info', message: '승인 방식: 묻기' }],
    ['/mode yolo', { kind: 'error', message: '승인 방식은 plan | ask | edit | auto 중 하나여야 합니다.' }],
    ['/project 2', { kind: 'patch', body: { project: 'prj_b' } }],
    ['/project 블로그', { kind: 'patch', body: { project: '블로그' } }],
    ['/project -', { kind: 'patch', body: { project: null } }],
    ['/profile 2', { kind: 'patch', body: { profile: 'pf_c' } }],
    ['/continue project 1', { kind: 'continue', body: { project: 'prj_a' } }],
    ['/continue project -', { kind: 'continue', body: { project: null } }],
    ['/continue profile 클로드', { kind: 'continue', body: { profile: '클로드' } }],
    ['/model gpt-y', { kind: 'patch', body: { model: 'gpt-y' } }],
    ['/model "gpt-y"', { kind: 'patch', body: { model: 'gpt-y' } }],
    ['/model -', { kind: 'patch', body: { model: null } }],
    ['/file a.png', { kind: 'error', message: '모르는 명령입니다: /file — 명령 목록은 /help, 글로 보내려면 //file' }],
    ['/zzz', { kind: 'error', message: '모르는 명령입니다: /zzz — 명령 목록은 /help, 글로 보내려면 //zzz' }],
  ];
  for (const [text, want] of rows) assert.deepEqual(inputAction(text, ctx), want, text);
  const list = inputAction('/project', ctx);
  assert.equal(list.kind, 'info');
  assert.match((list as { message: string }).message, /지금: 기본 작업 공간 .*1 가게 · 2 블로그 · - 기본 작업 공간/);
  const pf = inputAction('/profile', ctx);
  assert.match((pf as { message: string }).message, /지금: 기본 · native · model-x .*1 기본 · 2 클로드/);
  const help = inputAction('/help', ctx);
  assert.equal(help.kind, 'info');
  assert.match((help as { message: string }).message, /\/mode/);
  const next = inputAction('/mode', { ...ctx, settings: { ...base, next_mode: { mode: 'auto' } } });
  assert.deepEqual(next, { kind: 'info', message: '승인 방식: 묻기 — 다음 턴부터 자동' });
  const blocked = inputAction('/project', { ...ctx, settings: { ...base, started: true, blocked: { project: { code: 'started', message: '막힘 이유' }, profile: null, permission_mode: null } } });
  assert.match((blocked as { message: string }).message, /막힘 이유/);
});

test('결과 한 줄: 승인 방식(바로 · 다음 턴부터 · 거둠 · 그대로) · 프로젝트 · 프로필', () => {
  const s = (over: Partial<SettingsState>) => ({ ...base, ...over });
  assert.equal(resultText({ permission_mode: 'auto' }, { mode_change: 'now', settings: s({ permission_mode: 'auto' }) }), '승인 방식 바꿈: 자동');
  assert.equal(resultText({ permission_mode: 'auto' }, { mode_change: 'requested', settings: s({ next_mode: { mode: 'auto' } }) }), '승인 방식: 지금 요청이 끝난 뒤 자동으로 바뀝니다 (지금은 묻기)');
  assert.equal(resultText({ permission_mode: 'ask' }, { mode_change: 'withdrawn', settings: s({}) }), '승인 방식: 걸어 둔 변경을 거두고 묻기 그대로 둡니다');
  assert.equal(resultText({ permission_mode: 'ask' }, { mode_change: 'unchanged', settings: s({}) }), '승인 방식: 이미 묻기');
  assert.equal(resultText({ project: 'prj_a' }, { mode_change: null, settings: s({ project: projects[0]!, cwd: projects[0]!.path }) }), '프로젝트 바꿈: 가게 (/tmp/example/shop)');
  assert.equal(resultText({ project: null }, { mode_change: null, settings: s({}) }), '프로젝트 바꿈: 기본 작업 공간 (/tmp/example/home/workspace)');
  assert.equal(resultText({ profile: 'pf_c' }, { mode_change: null, settings: s({ profile: profiles[1]!, permission_mode: 'ask' }) }), '프로필 바꿈: 클로드 · 승인 방식 묻기');
});

test('"이어 온 내용" 줄: 어느 대화에서 왔는지와 발췌; 첫 요청 글에 붙은 발췌는 말풍선에서 뗀다', () => {
  const meta = { from_session: 's_old', from_title: '옛 대화', chars: 1200, omitted: 30 };
  const carry = { from_session: 's_old', text: '사람: 안녕\n\n에이전트: 네', delivered_at: null };
  const v = handoverView(meta, carry);
  assert.equal(v.from, 's_old');
  assert.equal(v.title, '이어 온 내용 · 「옛 대화」에서 사람 · 에이전트의 글 1,200자 (30자 생략)');
  assert.equal(v.excerpt, '사람: 안녕\n\n에이전트: 네');
  assert.equal(v.delivered, '첫 요청과 함께 참고 자료로 건넵니다');
  assert.equal(handoverView(meta, { ...carry, delivered_at: 5 }).delivered, '첫 요청과 함께 참고 자료로 건넸습니다');
  assert.equal(handoverView(meta, { ...carry, from_session: 's_other' }).excerpt, null);
  assert.equal(handoverView(meta, null).excerpt, null);
  const own = { from_session: 's_old' };
  const real = '<이어 온 대화>\n[Iris 하네스] 아래는 이전 대화 「옛 일」(id s_old)에서 사람과 에이전트가 나눈 글의 발췌다.\n\n사람: 안녕\n</이어 온 대화>\n\n새 요청';
  assert.equal(stripCarry(real, own, true), '새 요청');
  assert.equal(stripCarry('그냥 글', own, true), '그냥 글');
  // 사용자가 직접 쓴 같은 모양의 글은 그대로 보인다: 이어 온 대화가 아니거나 · 첫 요청이 아니거나 · 하네스의 머리줄이 아니면.
  const typed = '<이어 온 대화>내용</이어 온 대화> 이건 내 글';
  assert.equal(stripCarry(typed, own, true), typed);
  assert.equal(stripCarry(typed, null, true), typed);
  assert.equal(stripCarry(real, null, true), real);
  assert.equal(stripCarry(real, own, false), real);
  assert.equal(stripCarry(real, { from_session: 's_other' }, true), real);
});

test('대화 머리줄: 모델이 비면 "null" 대신 "기본 모델", 있으면 그 이름이 같은 자리에', () => {
  const d = { profile: { name: '알-코덱스' }, model: null, project: null, cwd: '/tmp/example/home/workspace', input_tokens: 1200, output_tokens: 34 };
  const t = sessionHeadText(d);
  assert.doesNotMatch(t, /null/);
  assert.ok(t.includes(' · 기본 모델 · '), t);
  assert.equal(t, `알-코덱스 · 기본 모델 · 기본 작업 공간 · /tmp/example/home/workspace · 토큰 ${(1200).toLocaleString()}/34`);
  assert.ok(sessionHeadText({ ...d, model: '' }).includes(' · 기본 모델 · '));
  const m = sessionHeadText({ ...d, model: 'model-x', project: { name: '가게' } });
  assert.equal(m, `알-코덱스 · model-x · 가게 · /tmp/example/home/workspace · 토큰 ${(1200).toLocaleString()}/34`);
});

test('입력칸 /model: 지금 모델 · 출처 · 같은 실행기 프로필의 모델 · 바꾸는 법, 막혔으면 이유', () => {
  const more = [...profiles, { id: 'pf_n2', name: '둘째', runner: 'native', model: 'model-y', permission_mode: 'ask' }, { id: 'pf_n3', name: '셋째', runner: 'native', model: 'model-x' }, { id: 'pf_c2', name: '클로드2', runner: 'claude', model: 'claude-x' }];
  const ctx = { settings: { ...base, model_source: 'profile' }, projects, profiles: more };
  const info = inputAction('/model', ctx);
  assert.equal(info.kind, 'info');
  assert.equal((info as { message: string }).message, '모델: model-x (프로필 기본) · 같은 실행기(native) 프로필의 모델: model-x · model-y · 바꾸려면 /model <이름 | -> ("-"는 프로필 기본)');
  const mine = inputAction('/model', { ...ctx, settings: { ...base, model: 'gpt-y', model_source: 'session' } });
  assert.match((mine as { message: string }).message, /^모델: gpt-y \(이 대화에서 고름\)/);
  const none = inputAction('/model', { ...ctx, settings: { ...base, profile: profiles[1]!, model: null, model_source: 'profile' }, profiles });
  assert.match((none as { message: string }).message, /^모델: 기본 모델 \(프로필 기본\) · 같은 실행기\(claude\) 프로필의 모델: 없음/);
  const busy = { code: 'busy', message: '요청이 끝난 뒤에 바꿀 수 있습니다. 지금 끝내려면 멈춤을 누르세요' };
  const blockedSettings = { ...base, busy: true, blocked: { project: busy, profile: busy, permission_mode: null, model: busy } };
  assert.deepEqual(inputAction('/model gpt-y', { ...ctx, settings: blockedSettings }), { kind: 'error', message: busy.message });
  assert.match((inputAction('/model', { ...ctx, settings: blockedSettings }) as { message: string }).message, /요청이 끝난 뒤에/);
  // 옛 응답(model_source · blocked.model 없음)도 받는다.
  assert.deepEqual(inputAction('/model gpt-y', { settings: base, projects, profiles }), { kind: 'patch', body: { model: 'gpt-y' } });
  assert.match((inputAction('/help', ctx) as { message: string }).message, /\/model <이름 \| ->/);
});

test('결과 한 줄: 모델 → 이름, 프로필 기본이면 그 이름(없으면 기본 모델)', () => {
  const s = (over: Partial<SettingsState>) => ({ ...base, ...over });
  assert.equal(resultText({ model: 'gpt-y' }, { mode_change: null, settings: s({ model: 'gpt-y', model_source: 'session' }) }), '모델 바꿈: gpt-y');
  assert.equal(resultText({ model: null }, { mode_change: null, settings: s({ model: 'model-x', model_source: 'profile' }) }), '모델 바꿈: 프로필 기본 (model-x)');
  assert.equal(resultText({ model: null }, { mode_change: null, settings: s({ model: null, model_source: 'profile' }) }), '모델 바꿈: 프로필 기본 (기본 모델)');
});

// ───────── 설정 줄의 "모델" 칸(c3) ─────────
const modelProfiles = [
  { id: 'pf_o', name: '오퍼스', runner: 'claude', model: 'claude-opus-5-5' },
  { id: 'pf_s', name: '소넷', runner: 'claude', model: 'claude-sonnet-5' },
  { id: 'pf_x', name: '코덱스', runner: 'codex', model: 'gpt-x' },
  { id: 'pf_e', name: '빈', runner: 'claude', model: null },
  { id: 'pf_o2', name: '오퍼스2', runner: 'claude', model: 'claude-opus-5-5' },
  { id: 'pf_sh', name: '셸', runner: 'shell', model: 'claude-shell' },
];

// 목록은 이제 서버(GET /api/models)가 내준다 — 예전의 "같은 실행기 프로필에 적힌 모델"은 서버 목록의 used 항목으로 온다.
const modelGroup = (runner: string, ids: string[]): ModelGroup => ({ runner, account: null, items: ids.map((id) => ({ id, source: 'used' as const })), fetched_at: 1, live: true, reason: null, cached: false });
const rowValues = (g: ModelGroup[] | undefined, current: string | null, profileModel: string | null | undefined) => pickerView({ groups: g, current, base: profileModelBase(profileModel), query: '' }).rows.map((r) => r.value);

test('모델 고르기 목록: 프로필 기본 · 받은 목록(중복 없이) · 목록 밖의 지금 모델', () => {
  const claude = [modelGroup('claude', ['claude-opus-5-5', 'claude-sonnet-5'])];
  const view = pickerView({ groups: claude, current: null, base: profileModelBase('claude-opus-5-5'), query: '' });
  assert.deepEqual(view.rows.map((r) => r.value), [BASE_MODEL, 'claude-opus-5-5', 'claude-sonnet-5']);
  assert.equal(view.rows[0]!.label, '프로필 기본 · claude-opus-5-5');
  // 표시값은 모델 이름 규칙(영문 · 숫자로 시작)과 겹치지 않는다. 설정 줄의 표시값과 같은 값이다.
  assert.match(PROFILE_MODEL_OPTION, /^_/);
  assert.equal(BASE_MODEL, PROFILE_MODEL_OPTION);
  // 지금 모델이 목록 밖이면 그것도 넣는다.
  assert.deepEqual(rowValues(claude, 'claude-x', 'claude-opus-5-5').sort(), [BASE_MODEL, 'claude-opus-5-5', 'claude-sonnet-5', 'claude-x'].sort());
  assert.equal(rowValues(claude, 'claude-sonnet-5', null).length, 3, '목록 안의 지금 모델은 다시 넣지 않는다');
  // 프로필 모델이 없으면 "기본 모델".
  assert.equal(profileModelBase(null).label, '프로필 기본 · 기본 모델');
  assert.equal(profileModelBase(undefined).label, '프로필 기본 · 기본 모델');
  assert.deepEqual(rowValues([modelGroup('codex', ['gpt-x'])], null, undefined), [BASE_MODEL, 'gpt-x']);
  // 목록을 아직 못 받았으면(실행기를 모르는 때 포함) 프로필 기본만 — 직접 적기는 선택 창에 늘 있다.
  assert.deepEqual(rowValues(undefined, null, null), [BASE_MODEL]);
});

test('설정 줄의 모델 칸: 출처가 프로필이면 "(프로필 기본)", 이 대화에서 고른 것이면 그 이름, 막혔으면 까닭', () => {
  const opus = modelProfiles[0]!;
  const fromProfile = settingsView({ ...base, profile: opus, model: 'claude-opus-5-5', model_source: 'profile' });
  assert.deepEqual(fromProfile.model, { label: 'claude-opus-5-5 (프로필 기본)', value: PROFILE_MODEL_OPTION, runner: 'claude', profileModel: 'claude-opus-5-5', current: null, state: 'pick', reason: null });
  const mine = settingsView({ ...base, profile: opus, model: 'claude-sonnet-5', model_source: 'session' });
  assert.equal(mine.model.label, 'claude-sonnet-5');
  assert.equal(mine.model.value, 'claude-sonnet-5');
  assert.equal(mine.model.current, 'claude-sonnet-5');
  // 프로필 칸은 프로필 자신의 모델(대화의 모델이 달라도).
  assert.equal(mine.profile.label, '오퍼스 · claude CLI · claude-opus-5-5');
  // 모델 없는 프로필 · 프로필 기본.
  assert.equal(settingsView({ ...base, profile: profiles[1]!, model: null, model_source: 'profile' }).model.label, '기본 모델 (프로필 기본)');
  // 옛 응답(model_source 없음): 프로필의 모델과 같으면 프로필 기본.
  assert.equal(settingsView(base).model.label, 'model-x (프로필 기본)');
  assert.equal(settingsView({ ...base, model: 'model-z' }).model.label, 'model-z');
  // 막힘: 첫 메시지 뒤라도 이어 가기가 아니라 까닭과 함께 막는다.
  const busy = { code: 'busy', message: '요청이 끝난 뒤에 바꿀 수 있습니다. 지금 끝내려면 멈춤을 누르세요' };
  const b = settingsView({ ...base, started: true, busy: true, blocked: { project: busy, profile: busy, permission_mode: null, model: busy } });
  assert.equal(b.model.state, 'blocked');
  assert.equal(b.model.reason, busy.message);
  // 첫 메시지 뒤(started)라도 모델은 고를 수 있다.
  const started = { code: 'started', message: '첫 메시지를 보낸 뒤에는 프로젝트를 바꿀 수 없습니다.' };
  assert.equal(settingsView({ ...base, started: true, blocked: { project: started, profile: started, permission_mode: null, model: null } }).model.state, 'pick');
});

test('설정 줄: 막힌 까닭은 notes에 한 번만 모인다(같은 글은 한 번, 다른 글은 차례대로, 이어 가기 까닭은 빼고)', () => {
  const busy = { code: 'busy', message: '요청이 끝난 뒤에 바꿀 수 있습니다. 지금 끝내려면 멈춤을 누르세요' };
  const proc = { code: 'procs_running', message: '이 대화가 띄운 백그라운드 프로세스가 돌고 있습니다.' };
  const all = settingsView({ ...base, busy: true, blocked: { project: busy, profile: busy, model: busy, permission_mode: null } });
  assert.deepEqual(all.notes, ['요청이 끝난 뒤에 바꿀 수 있습니다. 지금 끝내려면 멈춤을 누르세요']);
  for (const f of [all.project, all.profile, all.model]) {
    assert.equal(f.state, 'blocked');
    assert.equal(f.reason, busy.message);
  }
  const mixed = settingsView({ ...base, busy: true, blocked: { project: busy, profile: proc, model: null, permission_mode: null } });
  assert.deepEqual(mixed.notes, ['요청이 끝난 뒤에 바꿀 수 있습니다. 지금 끝내려면 멈춤을 누르세요', '이 대화가 띄운 백그라운드 프로세스가 돌고 있습니다.']);
  const started = settingsView({
    ...base,
    started: true,
    blocked: {
      project: { code: 'started', message: '첫 메시지를 보낸 뒤에는 프로젝트를 바꿀 수 없습니다. 이어 가기(/continue project …)로 새 대화를 여세요' },
      profile: { code: 'profile_started', message: '첫 메시지를 보낸 뒤에는 프로필을 바꿀 수 없습니다. 이어 가기(/continue profile …)로 새 대화를 여세요' },
      model: null,
      permission_mode: null,
    },
  });
  assert.deepEqual(started.notes, []);
  assert.deepEqual(settingsView(base).notes, []);
  const old = settingsView({ ...base, busy: true, blocked: { project: busy, profile: busy, permission_mode: null } });
  assert.deepEqual(old.notes, ['요청이 끝난 뒤에 바꿀 수 있습니다. 지금 끝내려면 멈춤을 누르세요']);
});

// ───────────────────────── 대화 yolo(4/4 웹): 입력칸 /yolo · 설정 줄 · 결과 줄 ─────────────────────────

const yctx = (s: Partial<SettingsState> = {}) => ({ settings: { ...base, yolo: false, next_yolo: null, ...s } as SettingsState, projects, profiles });

test('/yolo(기존 대화): 꺼짐 → 켜기는 확인을 거치는 세션 패치, 켜짐 → 끄기는 바로 보내는 세션 패치, 메시지로 보내지 않는다', () => {
  assert.deepEqual(inputAction('/yolo', yctx()), { kind: 'patch', body: { yolo: true }, confirm: 'yolo' });
  assert.deepEqual(inputAction('/yolo', yctx({ yolo: true })), { kind: 'patch', body: { yolo: false } });
  assert.deepEqual(inputAction('/yolo on', yctx()), { kind: 'patch', body: { yolo: true }, confirm: 'yolo' });
  assert.deepEqual(inputAction('/yolo off', yctx({ yolo: true })), { kind: 'patch', body: { yolo: false } });
  // 도는 중에 걸어 둔 값(next_yolo)이 있으면 그것을 지금 값으로 본다(iris chat과 같다).
  assert.deepEqual(inputAction('/yolo', yctx({ yolo: false, next_yolo: { on: true } })), { kind: 'patch', body: { yolo: false } });
});

test('/yolo(기존 대화): 이미 그 상태면 안내 한 줄, 잘못된 인자는 해석기 오류, //yolo는 글, 막혔으면 서버가 준 까닭', () => {
  const on = inputAction('/yolo on', yctx({ yolo: true }));
  assert.equal(on.kind, 'info');
  assert.match((on as { message: string }).message, /이미 켜짐/);
  const off = inputAction('/yolo off', yctx());
  assert.equal(off.kind, 'info');
  assert.match((off as { message: string }).message, /이미 꺼짐/);
  const bad = inputAction('/yolo maybe', yctx());
  assert.equal(bad.kind, 'error');
  assert.match((bad as { message: string }).message, /\/yolo on/);
  assert.deepEqual(inputAction('//yolo', yctx()), { kind: 'send', text: '/yolo' });
  const blocked = inputAction('/yolo', yctx({ blocked: { ...base.blocked, yolo: { code: 'not_chat', message: '사용자 대화에서만 yolo를 켜고 끌 수 있습니다.' } } }));
  assert.deepEqual(blocked, { kind: 'error', message: '사용자 대화에서만 yolo를 켜고 끌 수 있습니다.' });
});

test('/help(기존 대화)에 /yolo가 나온다', () => {
  const h = inputAction('/help', yctx());
  assert.match((h as { message: string }).message, /\/yolo \[on\|off\]/);
});

test('결과 줄: yolo 켬 · 끔(켜기 전 승인 방식으로) · 다음 턴부터 · 이미 · 계획 방식 알림', () => {
  const s = { ...base, yolo: true } as SettingsState;
  assert.match(resultText({ yolo: true }, { yolo_change: 'now', yolo_note: null, settings: s }), /대화 YOLO 켜짐 — 이 대화만\(큐의 iris yolo와 따로\)/);
  const offText = resultText({ yolo: false }, { yolo_change: 'now', yolo_note: null, settings: { ...base, yolo: false } as SettingsState });
  assert.match(offText, /대화 YOLO 꺼짐/);
  assert.match(offText, /켜기 전 승인 방식\(묻기\)으로 돌아갔습니다/);
  assert.match(resultText({ yolo: true }, { yolo_change: 'requested', settings: base }), /지금 요청이 끝난 뒤 켜집니다/);
  assert.match(resultText({ yolo: false }, { yolo_change: 'withdrawn', settings: s }), /걸어 둔 변경을 거두고 켜짐 그대로/);
  assert.match(resultText({ yolo: true }, { yolo_change: 'unchanged', settings: s }), /이미 켜짐/);
  assert.match(resultText({ yolo: true }, { yolo_change: 'now', yolo_note: '계획(읽기만) 방식입니다 — …', settings: s }), /계획\(읽기만\) 방식입니다/);
});

test('설정 줄: yolo 켜짐 · 꺼짐 · 다음 턴부터, 막힌 까닭', () => {
  assert.deepEqual(settingsView({ ...base, yolo: false } as SettingsState).yolo, { on: false, next: null, blocked: null });
  assert.deepEqual(settingsView({ ...base, yolo: true } as SettingsState).yolo, { on: true, next: null, blocked: null });
  assert.equal(settingsView({ ...base, yolo: false, next_yolo: { on: true } } as SettingsState).yolo.next, '다음 턴부터 YOLO 켜짐');
  assert.equal(settingsView({ ...base, yolo: true, next_yolo: { on: false } } as SettingsState).yolo.next, '다음 턴부터 YOLO 꺼짐');
  // 옛 응답(yolo 없음)은 꺼짐
  assert.equal(settingsView(base).yolo.on, false);
});
