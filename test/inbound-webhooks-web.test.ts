// 들어오는 웹훅 4/4: 웹 "설정"의 보기 화면(web/src/inboundWebhooks.ts의 순수 로직과 화면 구성).
// 5단계(작업 t_effzhn5d)부터 화면에서도 만들고 바꾼다 — 그 순수 로직 시험은 test/inbound-webhooks-web-write.test.ts.
// 브라우저 · 서버를 띄우지 않는다. 값은 지어낸 것만.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SETTINGS_GROUPS, resolveSettings, settingsLabel } from '../web/src/settingsNav.ts';
import { WEBHOOK_COMMANDS, WEBHOOK_EMPTY_TITLE, WEBHOOK_LIMIT_NOTE, WEBHOOK_NOTE, eventsText, narrowSummary, receivePath, schemeText, webhookLines } from '../web/src/inboundWebhooks.ts';

const WEB = join(import.meta.dirname, '..', 'web', 'src');

test('설정의 "연결" 묶음에 "들어오는 웹훅"이 있고 주소로 열린다', () => {
  const conn = SETTINGS_GROUPS.find((g) => g.title === '연결')!;
  assert.ok(conn.items.some((i) => i.id === 'webhooks' && i.label === '들어오는 웹훅'));
  assert.equal(settingsLabel('webhooks'), '들어오는 웹훅');
  assert.deepEqual(resolveSettings(['settings', 'webhooks']), { item: 'webhooks', redirect: null });
});

test('목록 줄: 이름 · 프로젝트 · 방식 · 켜짐 · 이벤트 · 마지막으로 받은 때 · 받은 수 · 거절한 수 · 비밀값 없음', () => {
  const lines = webhookLines([
    { id: 'whk_1', name: 'gh-pr', project_name: 'demo', scheme: 'github', enabled: true, events: ['pull_request', 'push'], last_received_at: 1_700_000_000_000, received_count: 3, rejected_count: 1, has_secret: true, title_tpl: 'PR {{payload.pull_request.title}}' },
    { id: 'whk_2', name: 'gen', project_name: 'ops', scheme: 'generic', enabled: false, events: null, last_received_at: null, received_count: 0, rejected_count: 0, has_secret: false, title_tpl: '받음' },
  ]);
  assert.deepEqual(lines[0], {
    id: 'whk_1', name: 'gh-pr', path: '/hooks/in/gh-pr', project: 'demo', scheme: 'GitHub', enabled: true, events: 'pull_request, push',
    lastReceivedAt: 1_700_000_000_000, received: 3, rejected: 1, secretMissing: false, title: 'PR {{payload.pull_request.title}}',
    // 5단계에서 더한 칸(고치기 양식의 처음 값 · 마지막으로 바꾼 때 · 길). 이 행에는 project_id · body_tpl · updated_* 가 없다.
    projectId: '', schemeKey: 'github', eventList: ['pull_request', 'push'], body: '', changedAt: null, changedVia: '',
  });
  assert.equal(lines[1]!.enabled, false);
  assert.equal(lines[1]!.events, '모두');
  assert.equal(lines[1]!.lastReceivedAt, null);
  assert.equal(lines[1]!.secretMissing, true);
  assert.equal(lines[1]!.scheme, '범용(HMAC-SHA256 + 시각)');
  assert.equal(schemeText('gitlab'), 'GitLab');
  assert.equal(schemeText('other'), 'other');
  assert.equal(eventsText({ events: [] }), '모두');
  assert.equal(receivePath('a-b'), '/hooks/in/a-b');
  assert.deepEqual(webhookLines(null), []);
});

test('좁은 화면 요약 줄에도 마지막으로 받은 때가 있다(열이 빠져도 수신 시각을 볼 수 있게)', () => {
  const [got, never] = webhookLines([
    { id: 'whk_1', name: 'gh-pr', project_name: 'demo', scheme: 'github', enabled: true, events: ['push'], last_received_at: 1_700_000_000_000, received_count: 3, rejected_count: 1, has_secret: true, title_tpl: 't' },
    { id: 'whk_2', name: 'gen', project_name: 'ops', scheme: 'generic', enabled: true, events: null, last_received_at: null, received_count: 0, rejected_count: 0, has_secret: true, title_tpl: 't' },
  ]);
  const fmt = (ms: number) => `T${ms}`;
  const a = narrowSummary(got!, fmt);
  assert.match(a, /마지막으로 받은 때 T1700000000000/);
  for (const part of ['demo', 'GitHub', '이벤트 push', '받음 3', '거절 1']) assert.ok(a.includes(part), part);
  assert.match(narrowSummary(never!, fmt), /마지막으로 받은 때 아직 없음/);
  const src = readFileSync(join(WEB, 'pages', 'Webhooks.tsx'), 'utf8');
  assert.match(src, /narrowSummary\(/, '좁은 화면이 요약 줄 함수를 쓰지 않음');
});

test('안내: 터미널 명령(add · on · off · rotate · rm · test)과 "웹 화면과 터미널에서 · 에이전트에게는 길 없음 · 받는 주소 · 밖에서 닿게 하는 방법은 사용자가 · 알려진 한계"', () => {
  const cmds = WEBHOOK_COMMANDS.map((c) => c.cmd);
  for (const sub of ['add', 'on', 'off', 'rotate', 'rm', 'test']) assert.ok(cmds.some((c) => c.startsWith(`iris webhook ${sub}`)), sub);
  assert.match(WEBHOOK_NOTE, /iris webhook/);
  assert.match(WEBHOOK_NOTE, /이 화면/);
  assert.doesNotMatch(WEBHOOK_NOTE, /에서만 만들고/, '4단계의 "터미널에서만" 글이 남아 있음');
  assert.match(WEBHOOK_NOTE, /\/hooks\/in\/<이름>/);
  assert.match(WEBHOOK_NOTE, /터널/);
  assert.match(WEBHOOK_NOTE, /에이전트/);
  assert.match(WEBHOOK_LIMIT_NOTE, /알려진 한계/);
  assert.match(WEBHOOK_LIMIT_NOTE, /접근 토큰/);
  assert.match(WEBHOOK_EMPTY_TITLE, /없습니다/);
});

// 4단계에는 "화면에 쓰기 호출이 없다"였다. 5단계(작업 t_effzhn5d)부터 화면이 만들고 바꾸므로 뜻을 바꿔 남긴다:
// 쓰기는 /api/webhooks 아래 다섯 길만 부르고, 비밀값을 브라우저 저장소 · 주소에 넣지 않으며, 지우기 · rotate는 확인을 받는다.
test('화면 구성: 목록은 GET /api/webhooks, 쓰기는 만들기 · 고치기 · 지우기 · rotate · 시험 다섯 길만, 비밀값은 저장소 · 주소에 넣지 않고 확인 대화상자를 거친다', () => {
  const src = readFileSync(join(WEB, 'pages', 'Webhooks.tsx'), 'utf8');
  assert.match(src, /useData<Row\[\]>\('\/api\/webhooks'\)/);
  assert.match(src, /api\('POST', '\/api\/webhooks', createWebhookBody\(form\)\)/);
  assert.match(src, /api\('PATCH', at\(/);
  assert.match(src, /api\('DELETE', at\(/);
  assert.match(src, /\/rotate`/);
  assert.match(src, /\/test`/);
  assert.match(src, /<AlertDialog\b/, '지우기 · rotate 확인');
  assert.match(src, /rotateConfirmText|removeConfirmText/);
  assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|location\.(hash|search)|history\.(push|replace)State/, '비밀값이 브라우저 저장소 · 주소로 갈 길');
  assert.match(src, /setReveal\(null\)/, '비밀값 창을 닫으면 상태에서 지운다');
  assert.doesNotMatch(src, /<div\b|pixel\(|\d+px|#[0-9a-fA-F]{3,6}\b/, '날것의 div · px · 직접 쓴 색');
  assert.doesNotMatch(src, /<Card\b|[→↗›]/, '테두리 상자 · 화살표');
  assert.match(src, /WEBHOOK_COMMANDS/);
  assert.match(src, /WEBHOOK_NOTE/);
  assert.match(src, /WEBHOOK_LIMIT_NOTE/);
  const app = readFileSync(join(WEB, 'App.tsx'), 'utf8');
  assert.match(app, /item === 'webhooks' && <WebhooksPage \/>/);
  // 다른 화면 파일에는 받는 곳을 바꾸는 호출이 없다(이 화면만).
  for (const f of ['api.ts', 'App.tsx', join('pages', 'Others.tsx')]) assert.doesNotMatch(readFileSync(join(WEB, f), 'utf8'), /['"`]\/api\/webhooks\/|api\('(POST|PATCH|DELETE)', ['"`]\/api\/webhooks/, f);
});
