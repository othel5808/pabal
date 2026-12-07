// 계정 사용량 5: 맨 아래 사용량 줄과 상세 칸의 순수 로직(web/src/usageBar.ts). 시계는 인자로 넣어 준다. 값은 지어낸 것이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_DETAIL_MODE, accountMark, barEntries, detailView, durationText, limitLines, logoSrc, mostUrgent, parseDetailMode, refreshTargets, runnerMark, usedTone,
  type SummaryAccount,
} from '../web/src/usageBar.ts';

const T = Date.UTC(2026, 11, 7, 3, 0, 0);
const M = 60_000;
const H = 3_600_000;
const D = 86_400_000;

const acct = (over: Partial<SummaryAccount>): SummaryAccount => ({ id: 'acc_1', name: 'claude-a', runner: 'claude', unlimited: false, state: null, items: [], ...over });
const q = (remaining: number | null, extra: Record<string, unknown> = {}) => ({ key: 'quota', group: null, remaining_pct: remaining, basis: remaining == null ? null : 'cli_observed', resets_at: T + 2 * H + 10 * M, observed_at: T - 8 * M, ...extra });
const wk = (remaining: number | null, extra: Record<string, unknown> = {}) => ({ key: 'weekly', group: null, remaining_pct: remaining, basis: remaining == null ? null : 'cli_observed', resets_at: T + 5 * D + 11 * H, observed_at: T - 8 * M, ...extra });
const fable = (remaining: number | null, extra: Record<string, unknown> = {}) => ({ key: 'fable', group: null, remaining_pct: remaining, basis: remaining == null ? null : 'cli_observed', resets_at: T + 3 * D, observed_at: T - 8 * M, model: 'opus', window: 'seven_day_opus', ...extra });

test('실행기 글자 표시: 아는 실행기는 정한 두 글자 · 색, 모르는 실행기는 이름 앞 두 글자', () => {
  assert.deepEqual(runnerMark('claude'), { text: 'Cl', variant: 'orange' });
  assert.deepEqual(runnerMark('codex'), { text: 'Cx', variant: 'blue' });
  assert.deepEqual(runnerMark('agy'), { text: 'Ag', variant: 'teal' });
  assert.deepEqual(runnerMark('native'), { text: 'Na', variant: 'purple' });
  assert.equal(runnerMark('shell').text, 'Sh');
  assert.equal(runnerMark('x').text, 'X');
  // 정한 실행기들끼리는 바탕색이 다르다.
  const v = ['claude', 'codex', 'agy', 'native'].map((r) => runnerMark(r).variant);
  assert.equal(new Set(v).size, 4);
});

test('표시 고르기: 그림이 있으면 그림, 없거나 읽기에 실패했으면 글자 표시', () => {
  assert.deepEqual(accountMark('claude', ['claude', 'codex'], []), { kind: 'logo', src: '/api/runner-logos/claude', mark: runnerMark('claude') });
  assert.deepEqual(accountMark('agy', ['claude'], []), { kind: 'mark', mark: runnerMark('agy') });
  assert.deepEqual(accountMark('claude', ['claude'], ['claude']), { kind: 'mark', mark: runnerMark('claude') }, '깨진 그림이면 글자 표시로 돌아간다');
  assert.deepEqual(accountMark('claude', null, []), { kind: 'mark', mark: runnerMark('claude') }, '목록을 아직 모르면 요청하지 않는다');
  assert.equal(logoSrc('codex'), '/api/runner-logos/codex');
});

test('남은 때 글: 분 · 시간 · 일', () => {
  assert.equal(durationText(20_000), '곧');
  assert.equal(durationText(-5 * M), '곧');
  assert.equal(durationText(45 * M), '45분');
  assert.equal(durationText(3 * H), '3시간');
  assert.equal(durationText(2 * H + 10 * M), '2시간 10분');
  assert.equal(durationText(5 * D + 11 * H + 30 * M), '5일 11시간');
  assert.equal(durationText(3 * D), '3일');
});

test('색 단계: 쓴 비율로 — 80% 넘게 쓰면(20% 아래로 남으면) 경고, 다 쓰면 오류', () => {
  assert.equal(usedTone(10), 'normal');
  assert.equal(usedTone(80), 'normal');
  assert.equal(usedTone(81), 'warning');
  assert.equal(usedTone(100), 'error');
});

test('가장 급한 한도: 값 없음 · 하나 · 여럿 · 초기화 지난 값', () => {
  assert.equal(mostUrgent(acct({ items: [q(null), wk(null), fable(null, { model: null, window: null, unknown_reason: 'not_observed' })] }), T), null, '값이 없으면 없다');
  const one = mostUrgent(acct({ items: [q(62)] }), T)!;
  assert.equal(one.usedPct, 38);
  assert.equal(one.label, '쿼터');
  // 여럿: 쓴 비율이 가장 높은 것(Fable 84%).
  const many = mostUrgent(acct({ items: [q(38), wk(59), fable(16)] }), T)!;
  assert.deepEqual({ l: many.label, u: many.usedPct }, { l: 'Opus 주간', u: 84 });
  // 초기화가 지난 값은 고르지 않는다 — 지금 남은 양을 모른다.
  const old = mostUrgent(acct({ items: [q(null, { resets_at: T - H, observed_at: T - 6 * H, unknown_reason: 'expired' }), wk(70)] }), T)!;
  assert.deepEqual({ l: old.label, u: old.usedPct }, { l: '주간', u: 30 });
  // 같으면 초기화가 더 먼 쪽.
  const tie = mostUrgent(acct({ items: [q(50), wk(50)] }), T)!;
  assert.equal(tie.label, '주간');
  // CLI가 알려 준 그 밖의 창도 한도다.
  const other = mostUrgent(acct({ items: [q(90)], others: [{ window: 'made_up_window', remaining_pct: 10, basis: 'cli_observed', status: null, resets_at: T + D, observed_at: T - M }] }), T)!;
  assert.deepEqual({ l: other.label, u: other.usedPct }, { l: 'made_up_window', u: 90 });
});

test('맨 아래 줄의 글 · 색: "38% · 5일 11시간", 값이 없으면 —, 한도 없는 계정은 빠진다, 막힌 계정은 오류 색', () => {
  const rows = barEntries([
    acct({ id: 'a', items: [wk(62)] }),
    acct({ id: 'b', name: 'codex', runner: 'codex', items: [q(null), wk(null)] }),
    acct({ id: 'c', name: 'local', runner: 'native', unlimited: true }),
    acct({ id: 'd', name: 'claude-b', items: [q(4)] }),
    acct({ id: 'e', name: 'claude-c', state: { status: 'limited', model: '*', release_at: T + H }, items: [q(70)] }),
    acct({ id: 'f', name: 'no-reset', runner: 'native', items: [q(40, { basis: 'daily_budget', resets_at: null, observed_at: null })] }),
  ], T);
  assert.deepEqual(rows.map((r) => r.id), ['a', 'b', 'd', 'e', 'f']);
  const [a, b, d, e, f] = rows;
  assert.equal(a!.text, '38% · 5일 11시간');
  assert.equal(a!.short, '38%');
  assert.equal(a!.tone, 'normal');
  assert.match(a!.tip, /가장 급한 한도: 주간 38% 사용/);
  assert.equal(b!.text, '—');
  assert.equal(b!.short, '—');
  assert.equal(b!.tone, 'unknown');
  assert.equal(d!.text, '96% · 2시간 10분');
  assert.equal(d!.tone, 'warning');
  assert.equal(e!.tone, 'error');
  assert.match(e!.tip, /막힘 · 1시간 뒤/);
  assert.equal(f!.text, '60%', '초기화 시각이 없는 한도는 비율만');
});

test('상세 칸: 간략은 계정 줄만, 상세는 한도마다 한 줄과 "언제 본 값 · 근거" 한 줄 · 값 없는 한도는 "알 수 없음"과 까닭', () => {
  const a = acct({ items: [q(38), wk(59), fable(null, { model: null, window: null, unknown_reason: 'not_observed', resets_at: null, observed_at: null })] });
  const brief = detailView(a, T, 'brief');
  assert.deepEqual(brief.head, { name: 'claude-a', sub: 'Claude Code', usedText: '62%', value: 62, resetText: '2시간 10분 뒤', tone: 'normal' });
  assert.deepEqual(brief.lines, []);
  assert.equal(brief.seen, null);

  const full = detailView(a, T, 'full');
  assert.deepEqual(full.head, brief.head);
  assert.deepEqual(full.lines.map((l) => [l.label, l.usedText, l.resetText]), [
    ['쿼터', '62%', '2시간 10분 뒤 초기화'],
    ['주간', '41%', '5일 11시간 뒤 초기화'],
    ['Fable', '알 수 없음', ''],
  ]);
  assert.match(full.lines[2]!.note, /아직 관측 전/);
  assert.equal(full.seen, '8분 전에 본 값 · CLI가 알려 준 한도');
  assert.match(full.hint!, /실행이 돌 때/);

  // 지난 창은 비율 없이 "지난 창"과 까닭.
  const old = limitLines(acct({ items: [q(null, { resets_at: T - H, observed_at: T - 6 * H, unknown_reason: 'expired' })] }), T);
  assert.deepEqual([old[0]!.usedText, old[0]!.usedPct, old[0]!.resetText], ['지난 창', null, '']);
  assert.match(old[0]!.note, /초기화 시각이 지나/);

  // 값이 하나도 없으면 머리도 —.
  const none = detailView(acct({ name: 'cx', runner: 'codex', items: [q(null), wk(null)] }), T, 'brief');
  assert.deepEqual({ u: none.head.usedText, r: none.head.resetText, s: none.head.sub }, { u: '—', r: '', s: 'Codex' });
});

test('상세 / 간략 고르기의 기억 값: 모르는 값은 기본(간략)', () => {
  assert.equal(DEFAULT_DETAIL_MODE, 'brief');
  assert.equal(parseDetailMode('full'), 'full');
  assert.equal(parseDetailMode('brief'), 'brief');
  assert.equal(parseDetailMode(null), 'brief');
  assert.equal(parseDetailMode('weird'), 'brief');
});

test('새로고침: 모델을 부르지 않고 다시 읽는 길이 있는 계정(agy)만 그 길을 부른다', () => {
  assert.deepEqual(refreshTargets([
    acct({ id: 'cl' }), acct({ id: 'ag', runner: 'agy' }), acct({ id: 'cx', runner: 'codex' }), acct({ id: 'ag2', runner: 'agy', unlimited: true }),
  ]), ['ag']);
});

test('화면 구성: 왼쪽 메뉴에 "AI 계정" 칸이 없고, 맨 아래 사용량 줄은 모든 화면(본문 화면 고르기 밖)에 있다', () => {
  const web = join(import.meta.dirname, '..', 'web', 'src');
  const app = readFileSync(join(web, 'App.tsx'), 'utf8');
  assert.ok(!existsSync(join(web, 'components', 'SidebarAccounts.tsx')), '왼쪽 메뉴의 AI 계정 칸 컴포넌트가 남아 있다');
  assert.doesNotMatch(app, /SidebarAccounts/);
  assert.doesNotMatch(app, /title="AI 계정"/);
  const uses = app.match(/<UsageBar\b/g) ?? [];
  assert.equal(uses.length, 1, '사용량 줄은 한 곳에서 한 번 그린다');
  // 화면 고르기(page === …) 줄 안에 있지 않다.
  const line = app.split('\n').find((l) => l.includes('<UsageBar'))!;
  assert.doesNotMatch(line, /page ===|item ===/);
});
