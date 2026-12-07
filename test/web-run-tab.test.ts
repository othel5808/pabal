// 대화 파일 탐색기 5 · 3단계: 오른쪽 칸의 "진행" 탭 — 이미 있는 값(창 사용 · 하위 에이전트 · 백그라운드 명령 · 지속 목표 · 되돌리기 스냅숏)을 모은 줄.
// 화면 없이 순수 모듈(web/src/runTab.ts)을 시험한다. 시각은 모두 인자로 넘긴다(지금 시각에 기대지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { ContextUsage } from '../src/core/context-usage.ts';
import type { SessionAgentItem } from '../src/core/agents-view.ts';
import type { GoalView } from '../src/core/goal.ts';
import type { CheckpointItem } from '../web/src/chatRollback.ts';
import { agentRows, checkpointView, contextView, elapsedText, goalView, runCount, runOpens } from '../web/src/runTab.ts';
import { sideTabs } from '../web/src/sidePanel.ts';

const T0 = 1_800_000_000_000;
const usage = (over: Partial<ContextUsage> = {}): ContextUsage => ({
  window: 200_000, window_source: 'profile', used: 82_000, percent: 41, compactAt: 150_000, known: true, source: 'native', prompt: 80_000, output: 2_000,
  parts: [
    { key: 'system', label: '시스템 프롬프트', tokens: 6_000, estimated: true },
    { key: 'tools', label: '도구 정의', tokens: 3_000, estimated: true },
    { key: 'conversation', label: '대화 글', tokens: 62_000, estimated: true },
    { key: 'tool_results', label: '도구 결과', tokens: 18_000, estimated: true },
    { key: 'files', label: '붙인 파일', tokens: 0, estimated: true },
  ],
  ...over,
});
const item = (over: Partial<SessionAgentItem>): SessionAgentItem => ({
  kind: 'sub', id: 'ses_a', title: '번역 조각 31~40', status: 'running', startedAt: T0, lastActivityAt: T0, sessionId: 'ses_a', depth: 1, ...over,
});
const goal = (over: Partial<GoalView> = {}): GoalView => ({
  session_id: 'ses_x', text: '테스트가 모두 통과할 때까지', status: 'on', max: 10, used: 2, last_verdict: null, last_reason: null, last_remaining: null, same_count: 0,
  stop_code: null, stop_reason: null, pending: false, waiting: null, waiting_until: null, set_by: 'user', started_at: T0, updated_at: T0, tokens: 0, ...over,
} as GoalView);
const cp = (n: number, over: Partial<CheckpointItem> = {}): CheckpointItem => ({ n, ts: T0 + n, reason: 'turn', turn_id: null, label: '', cwd: '/tmp/x', changed: n, skipped: [], ...over });

test('걸린 시간: 초 · 분 · 시간으로 줄여 쓴다', () => {
  assert.equal(elapsedText(0), '0초');
  assert.equal(elapsedText(20_000), '20초');
  assert.equal(elapsedText(4 * 60_000 + 5_000), '4분');
  assert.equal(elapsedText(63 * 60_000), '1시간 3분');
  assert.equal(elapsedText(-5), '0초');
});

test('창 사용: 값이 없으면 막대 없이 한 줄', () => {
  const none = contextView(null);
  assert.equal(none.percent, null);
  assert.deepEqual(none.parts, []);
  assert.match(none.headline, /창 사용 정보가 없습니다/);
  const unknown = contextView({ context: usage({ known: false, used: null, percent: null, source: 'claude', parts: [], compactAt: null }) });
  assert.equal(unknown.percent, null);
  assert.match(unknown.headline, /알 수 없음/);
  assert.match(unknown.headline, /claude/);
});

test('창 사용: 비율 · 쓴 양과 큰 항목 몇 줄(큰 차례, 0은 뺀다)', () => {
  const v = contextView({ context: usage() });
  assert.equal(v.percent, 41);
  assert.equal(v.tone, 'accent');
  assert.equal(v.headline, '41% — 창 200,000토큰 중 82,000');
  assert.deepEqual(v.parts.map((p) => [p.label, p.text]), [['대화 글', '~62k'], ['도구 결과', '~18k'], ['시스템 프롬프트', '~6k']]);
  // 자동 요약 문턱에 가까우면 경고 색.
  assert.equal(contextView({ context: usage({ used: 130_000, percent: 65 }) }).tone, 'error');
  assert.equal(contextView({ context: usage({ used: 95_000, percent: 47.5 }) }).tone, 'warning');
});

test('하위 에이전트 · 백그라운드 명령: 값이 없으면 빈 목록, 있으면 묶음 · 이름 · 상태 · 걸린 시간', () => {
  assert.deepEqual(agentRows(null, T0), []);
  assert.deepEqual(agentRows({ items: [], lines: ['이 대화에서 도는 것이 없습니다'] }, T0), []);
  const rows = agentRows({
    items: [
      item({ startedAt: T0 - 4 * 60_000 }),
      item({ id: 'ses_b', title: '검토', kind: 'review', status: 'idle', startedAt: T0 - 10 * 60_000, lastActivityAt: T0 - 8 * 60_000 }),
      item({ kind: 'proc', id: 'proc_1', title: 'chrome …', status: 'running', startedAt: T0 - 20_000, depth: 0 }),
      item({ kind: 'task', id: 't_1', title: '큐 작업', status: 'queued', startedAt: null, lastActivityAt: null, depth: 0 }),
    ],
    lines: [],
  }, T0);
  assert.deepEqual(rows.map((r) => [r.group, r.title, r.status, r.elapsed, r.active]), [
    ['agents', '번역 조각 31~40', '도는 중', '4분째', true],
    ['agents', '검토', '끝남', '2분 걸림', false],
    ['procs', 'chrome …', '도는 중', '20초째', true],
    ['other', '큐 작업', '대기열', null, false],
  ]);
});

test('진행 탭의 수: 돌고 있는 것만 센다 — 0이면 탭에 붙이지 않는다', () => {
  assert.deepEqual(runCount(null), { count: 0, more: false });
  const res = {
    items: [item({}), item({ kind: 'proc', id: 'p' }), item({ status: 'idle', id: 'x' }), item({ kind: 'task', status: 'done', id: 't' }), item({ status: 'waiting_approval', id: 'w' })],
    lines: [],
  };
  assert.deepEqual(runCount(res), { count: 3, more: false });
  assert.equal(sideTabs({ run: runCount(res) })[2]!.badge, '3');
  assert.equal(sideTabs({ run: runCount({ items: [item({ status: 'idle' })], lines: [] }) })[2]!.badge, null);
});

test('지속 목표: 없음 · 꺼짐이면 null, 있으면 한 줄(글 · 상태)', () => {
  assert.equal(goalView(null), null);
  assert.equal(goalView({ goal: null }), null);
  assert.equal(goalView({ goal: goal({ status: 'off' }) }), null);
  assert.deepEqual(goalView({ goal: goal() }), { text: '테스트가 모두 통과할 때까지', state: '켜짐', detail: '자동 이어 가기 2 / 10번', tone: 'info' });
  const paused = goalView({ goal: goal({ status: 'paused', stop_code: 'limit', stop_reason: '상한에 닿음' }) });
  assert.equal(paused?.state, '멈춤');
  assert.equal(paused?.detail, '상한에 닿음');
  assert.equal(paused?.tone, 'warning');
});

test('되돌리기 스냅숏: 없음이면 개수 0과 까닭, 있으면 개수와 가장 최근 것', () => {
  assert.deepEqual(checkpointView(null), { count: 0, latest: null, note: '스냅숏이 없습니다.' });
  assert.equal(checkpointView({ items: [], enabled: false, runner_note: '' }).note, '되돌리기 스냅숏이 꺼져 있습니다.');
  const v = checkpointView({ items: [cp(1), cp(3), cp(2, { reason: 'restore' })], enabled: true, runner_note: '' });
  assert.equal(v.count, 3);
  assert.equal(v.latest?.n, 3);
  assert.equal(v.latest?.text, '#3 — 바뀐 파일 3개');
  assert.equal(v.latest?.ts, T0 + 3);
});

test('진행 탭은 보기만 한다: 멈추기 · 목표 바꾸기 · 되돌리기 단추와 쓰기 요청이 없다', () => {
  const src = readFileSync(new URL('../web/src/components/RunTab.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /'POST'|'DELETE'|'PATCH'/);
  assert.doesNotMatch(src, /<Button\b/);
});

test('진행 탭을 열 때마다 다시 읽는 열쇠가 바뀐다(대화가 쉬는 동안에도 /agents를 다시 읽어 목록과 수를 맞춘다)', () => {
  // 다른 탭에서 진행 탭으로 오면 한 번 센다.
  assert.equal(runOpens(0, 'files', 'run'), 1);
  assert.equal(runOpens(1, 'changes', 'run'), 2);
  // 진행 탭에 머물거나, 진행 탭을 떠나거나, 다른 탭끼리 오가면 그대로.
  assert.equal(runOpens(2, 'run', 'run'), 2);
  assert.equal(runOpens(2, 'run', 'files'), 2);
  assert.equal(runOpens(2, 'files', 'changes'), 2);
  // 칸이 읽는 /agents의 열쇠에 연 횟수가 들어간다.
  const src = readFileSync(new URL('../web/src/components/SidePanel.tsx', import.meta.url), 'utf8');
  assert.match(src, /runOpens\(/);
  assert.match(src, /\/agents`, busy, agentsKey\)/);
});
