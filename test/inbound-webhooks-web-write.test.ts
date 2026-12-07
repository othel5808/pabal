// 들어오는 웹훅 5: 웹 화면에서 만들고 바꾸는 순수 로직(web/src/inboundWebhooks.ts) — 입력 검사 · 요청 몸 · 비밀값 한 번 보이기 · 바꾼 길 · 시험 결과 글.
// 브라우저 · 서버를 띄우지 않는다. 값은 지어낸 것만.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  changedText, createWebhookBody, emptyWebhookForm, formFromLine, narrowSummary, parseEvents, patchWebhookBody, removeConfirmText, rotateConfirmText,
  secretPlaceNote, secretReveal, testResultText, viaText, webhookFormError, webhookLines, SECRET_ONCE_NOTE,
} from '../web/src/inboundWebhooks.ts';

const ROW = {
  id: 'whk_1', name: 'gh-pr', project_id: 'p_demo', project_name: 'demo', scheme: 'github', enabled: true, events: ['pull_request'], last_received_at: null,
  received_count: 0, rejected_count: 0, has_secret: true, title_tpl: 'PR {{payload.pull_request.title}}', body_tpl: '살펴본다', updated_at: 1_700_000_000_000, updated_via: 'web',
};
const fmt = (ms: number) => `T${ms}`;

test('바꾼 길: web → 웹, cli → 터미널, 모르면 그대로 · 없으면 "기록 없음", 좁은 화면 요약에도 있다', () => {
  assert.equal(viaText('web'), '웹');
  assert.equal(viaText('cli'), '터미널');
  assert.equal(viaText(null), '');
  const [w] = webhookLines([ROW]);
  assert.equal(w!.changedVia, '웹');
  assert.equal(changedText(w!, fmt), 'T1700000000000 · 웹에서');
  assert.equal(changedText({ changedAt: null, changedVia: '' }, fmt), '기록 없음');
  assert.match(narrowSummary(w!, fmt), /마지막으로 바꾼 때 T1700000000000 · 웹에서/);
  assert.match(narrowSummary(w!, fmt), /마지막으로 받은 때 아직 없음/);
});

test('입력 검사: 이름 꼴 · 서명 방식 · 프로젝트 · 제목 틀(비었거나 여러 줄) — 고치기에서는 이름 · 방식을 보지 않는다', () => {
  const ok = { ...emptyWebhookForm(), name: 'gh-pr', project: 'p_demo', scheme: 'github', title: 'PR' };
  assert.equal(webhookFormError(ok, 'create'), null);
  assert.match(webhookFormError({ ...ok, name: 'Bad Name' }, 'create')!, /이름/);
  assert.match(webhookFormError({ ...ok, name: '' }, 'create')!, /이름/);
  assert.match(webhookFormError({ ...ok, name: 'a'.repeat(41) }, 'create')!, /이름/);
  assert.match(webhookFormError({ ...ok, scheme: 'bitbucket' }, 'create')!, /서명 방식/);
  assert.match(webhookFormError({ ...ok, scheme: null }, 'create')!, /서명 방식/);
  assert.match(webhookFormError({ ...ok, project: null }, 'create')!, /프로젝트/);
  assert.match(webhookFormError({ ...ok, title: '  ' }, 'create')!, /제목/);
  assert.match(webhookFormError({ ...ok, title: '첫 줄\n둘째 줄' }, 'create')!, /한 줄/);
  assert.match(webhookFormError({ ...ok, title: '첫 줄 둘째' }, 'create')!, /한 줄/);
  assert.equal(webhookFormError({ ...ok, name: 'Bad Name', scheme: null }, 'edit'), null);
});

test('요청 몸: 만들기는 이름 · 프로젝트 · 방식 · 틀 · 이벤트(쉼표 · 줄바꿈, 같은 것 한 번, 비면 null) — 비밀값 칸은 없다', () => {
  assert.deepEqual(parseEvents(' push, pull_request\npush ,, '), ['push', 'pull_request']);
  assert.equal(parseEvents('  '), null);
  const b = createWebhookBody({ name: ' gh-pr ', project: 'p_demo', scheme: 'github', title: 'PR', body: '본문', events: 'push' });
  assert.deepEqual(b, { name: 'gh-pr', project: 'p_demo', scheme: 'github', title_tpl: 'PR', body_tpl: '본문', events: ['push'] });
  assert.equal('secret' in b, false);
});

test('고치기 몸: 바뀐 칸만 · 서명 방식 · 이름은 싣지 않는다 · 그대로면 빈 몸', () => {
  const [w] = webhookLines([ROW]);
  const f = formFromLine(w!);
  assert.deepEqual(f, { name: 'gh-pr', project: 'p_demo', scheme: 'github', title: 'PR {{payload.pull_request.title}}', body: '살펴본다', events: 'pull_request' });
  assert.deepEqual(patchWebhookBody(f, w!), {});
  assert.deepEqual(patchWebhookBody({ ...f, title: '새 제목', events: '', name: 'other', scheme: 'gitlab' }, w!), { title_tpl: '새 제목', events: null });
  assert.deepEqual(patchWebhookBody({ ...f, project: 'p_ops', body: '' }, w!), { project: 'p_ops', body_tpl: '' });
});

test('비밀값 한 번 보이기: 응답에서 이름 · 주소 · 방식 · 값을 꺼내고, 다시 볼 수 없다는 안내 · 방식마다 넣을 곳', () => {
  const r = secretReveal({ webhook: { name: 'gh-pr', scheme: 'github' }, secret: 'f'.repeat(64), path: '/hooks/in/gh-pr' }, false);
  assert.deepEqual(r, { name: 'gh-pr', path: '/hooks/in/gh-pr', scheme: 'github', secret: 'f'.repeat(64), rotated: false });
  assert.equal(secretReveal({ webhook: { name: 'a', scheme: 'gitlab' }, secret: 'x' }, true).path, '/hooks/in/a');
  assert.match(SECRET_ONCE_NOTE, /다시 볼 수 없습니다/);
  assert.match(SECRET_ONCE_NOTE, /닫으면/);
  assert.match(secretPlaceNote('github').join(' '), /Secret/);
  assert.match(secretPlaceNote('gitlab').join(' '), /X-Gitlab-Token/);
  for (const s of ["github", "gitlab"]) assert.doesNotMatch(secretPlaceNote(s).join(" "), /[→↗›]/, "넣는 곳 안내에 화살표가 없다");
  assert.match(secretPlaceNote('generic').join(' '), /X-Iris-Signature/);
});

test('확인 글: rotate는 밖의 서비스에 새 값을 넣어야 한다는 것, 지우기는 되돌릴 수 없다는 것 · 시험 결과 글', () => {
  assert.match(rotateConfirmText('gh-pr'), /밖의 서비스.*새 값/);
  assert.match(rotateConfirmText('gh-pr'), /예전 값/);
  assert.match(removeConfirmText('gh-pr'), /되돌릴 수 없습니다/);
  assert.match(removeConfirmText('gh-pr'), /비밀값도/);
  const ok = testResultText({ status: 201, code: 'created', task_id: 't_abc', event: 'push' });
  assert.equal(ok.ok, true);
  assert.match(ok.text, /t_abc/);
  assert.match(ok.text, /진짜 작업/);
  const off = testResultText({ status: 404, code: 'not_found', message: '받는 곳이 없습니다.', why: 'disabled' });
  assert.equal(off.ok, false);
  assert.match(off.text, /꺼져 있습니다/);
  assert.match(testResultText({ status: 401, code: 'bad_signature', message: 'x', why: 'no_secret' }).text, /비밀값을 다시 만드세요/);
});
