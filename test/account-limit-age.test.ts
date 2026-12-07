// 계정 한도의 "언제 본 값인지"와 초기화가 지난 값(지난 창): 요약 API · 계정 사용량 API · 웹 순수 로직 · iris account usage가 같은 규칙으로 보인다.
// 시계는 모두 인자로 넣어 준다(CLI 출력 시험만 지금 시각에서 떨어진 값을 써서 날짜 · 시각과 상관없게 한다). 값은 지어낸 것이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { world } from './helpers.ts';
import { addAccount } from '../src/core/config.ts';
import { accountCliLimits, accountSummary, accountUsage, recordRateLimits, runUsageByAccount } from '../src/core/usage.ts';
import { createApp } from '../src/server/server.ts';
import { hasCliLimits } from '../web/src/chatSettings.ts';
import { accountRowView, changeHint, cliWindowViews, itemView, seenAgoText } from '../web/src/sidebarAccounts.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
const iris = (home: string, ...args: string[]) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' } });

const T = Date.UTC(2026, 11, 5, 3, 10, 0);
const M = 60_000;
const H = 3_600_000;
const D = 86_400_000;
const of = (rows: any[], name: string) => rows.find((r) => r.name === name);

test('"N분/N시간/N일 전에 본 값" — 시계를 넣어 준다', () => {
  assert.equal(seenAgoText(T - 20_000, T), '방금 본 값');
  assert.equal(seenAgoText(T - 5 * M, T), '5분 전에 본 값');
  assert.equal(seenAgoText(T - 3.8 * H, T), '3시간 전에 본 값');
  assert.equal(seenAgoText(T - 47 * H, T), '47시간 전에 본 값');
  assert.equal(seenAgoText(T - 3 * D, T), '3일 전에 본 값');
  assert.equal(seenAgoText(T + 5 * M, T), '방금 본 값', '시계가 조금 어긋나 앞선 관측도 "방금"');
});

test('실행기마다 값이 언제 바뀌는지: agy는 새로고침, Claude · Codex는 그 계정으로 실행이 돌 때', () => {
  assert.match(changeHint('agy')!, /새로고침/);
  assert.match(changeHint('claude')!, /그 계정으로 실행이 돌 때 바뀝니다/);
  assert.match(changeHint('codex')!, /그 계정으로 실행이 돌 때 바뀝니다/);
  assert.equal(changeHint('native'), null);
});

/** cl: 5시간은 지남 · 7일은 지금 · opus 주간은 지남 · 모르는 창 하나는 지금, 모르는 창 하나는 지남. cx: 모두 지남. ag: Gemini 5시간만 지남. */
function seed(db: any) {
  const cl = addAccount(db, { name: 'cl', runner: 'claude' }, 'test').account;
  const cx = addAccount(db, { name: 'cx', runner: 'codex' }, 'test').account;
  const ag = addAccount(db, { name: 'ag', runner: 'agy' }, 'test').account;
  recordRateLimits(db, cl.id, [
    { window: 'five_hour', utilization: 0.3, resets_at: T - 10 * M, status: 'allowed', observed_at: T - 4 * H },
    { window: 'seven_day', utilization: 0.4, resets_at: T + 2 * D, status: 'allowed', observed_at: T - 4 * H },
    { window: 'cli:seven_day_opus', utilization: 0.9, resets_at: T - H, status: 'allowed_warning', observed_at: T - 4 * H },
    { window: 'cli:made_up_window', utilization: 0.25, resets_at: T + D, status: null, observed_at: T - 4 * H },
    { window: 'cli:old_made_up', utilization: 0.5, resets_at: T - D, status: null, observed_at: T - 2 * D },
  ]);
  recordRateLimits(db, cx.id, [
    { window: 'five_hour', utilization: 0.06, resets_at: T - H, status: 'allowed', observed_at: T - 14 * H },
    { window: 'seven_day', utilization: 0.49, resets_at: T - M, status: 'allowed', observed_at: T - 14 * H },
  ]);
  recordRateLimits(db, ag.id, [
    { window: 'gemini:five_hour', utilization: 0.2, resets_at: T - H, status: null, observed_at: T - 6 * H },
    { window: 'claude_gpt:five_hour', utilization: 0.1, resets_at: T + H, status: null, observed_at: T - 30 * M },
  ]);
  return { cl, cx, ag };
}

test('저장값: 지난 관측은 기본으로 빼고(대화 상세 · 계정 고르기 규칙 그대로), 묻는 쪽에만 expired로 싣는다 — 사용률은 싣지 않는다', () => {
  const w = world();
  try {
    const { cl, cx, ag } = seed(w.db);
    const plain = accountCliLimits(w.db, cl.id, T);
    assert.equal(plain.five_hour, null);
    assert.equal('expired' in plain, false, '기본은 지금과 같다');
    const full = accountCliLimits(w.db, cl.id, T, { withExpired: true });
    assert.equal(full.five_hour, null, '지난 값을 지금 값 자리에 넣지 않는다');
    assert.equal(full.seven_day!.observed_at, T - 4 * H);
    assert.deepEqual(full.expired, [
      { window: 'old_made_up', group: null, model: null, resets_at: T - D, observed_at: T - 2 * D },
      { window: 'seven_day_opus', group: null, model: 'opus', resets_at: T - H, observed_at: T - 4 * H },
      { window: 'five_hour', group: null, model: null, resets_at: T - 10 * M, observed_at: T - 4 * H },
    ]);
    for (const e of full.expired!) assert.equal('utilization' in e, false);
    assert.deepEqual(accountCliLimits(w.db, cx.id, T, { withExpired: true }).expired!.map((e) => e.window), ['five_hour', 'seven_day']);
    assert.deepEqual(accountCliLimits(w.db, ag.id, T, { withExpired: true }).expired, [{ window: 'five_hour', group: 'Gemini', model: null, resets_at: T - H, observed_at: T - 6 * H }]);

    const usage = accountUsage(w.db, T);
    assert.deepEqual(of(usage, 'cx').cli_limits.expired.map((e: any) => e.window), ['five_hour', 'seven_day'], 'AI 계정 화면의 사용량 API에도');
    assert.deepEqual(of(runUsageByAccount(w.db, T - 5 * H, T).accounts, 'cx').limits, { five_hour: null, seven_day: null }, '계정별 작업 실행 사용량은 지금처럼(지난 창은 위 사용량 표가 알린다)');
  } finally {
    w.cleanup();
  }
});

test('요약 API: 지난 창은 남은 양 null · unknown_reason expired · 관측 시각과 지난 초기화 시각을 싣는다', async () => {
  const w = world();
  try {
    seed(w.db);
    const rows = accountSummary(w.db, T).accounts;
    const cl = of(rows, 'cl');
    const pick = (a: any, key: string, group: string | null = null) => a.items.filter((i: any) => i.key === key && (i.group ?? null) === group);
    assert.deepEqual(pick(cl, 'quota')[0], { key: 'quota', group: null, remaining_pct: null, basis: null, resets_at: T - 10 * M, observed_at: T - 4 * H, unknown_reason: 'expired' });
    assert.deepEqual({ p: pick(cl, 'weekly')[0].remaining_pct, o: pick(cl, 'weekly')[0].observed_at }, { p: 60, o: T - 4 * H }, '관측 시각이 응답에 있다');
    assert.deepEqual(pick(cl, 'fable'), [{ key: 'fable', group: null, remaining_pct: null, basis: null, resets_at: T - H, observed_at: T - 4 * H, model: 'opus', window: 'seven_day_opus', unknown_reason: 'expired' }]);
    assert.deepEqual(cl.others, [
      { window: 'made_up_window', remaining_pct: 75, basis: 'cli_observed', status: null, resets_at: T + D, observed_at: T - 4 * H },
      { window: 'old_made_up', remaining_pct: null, basis: null, status: null, resets_at: T - D, observed_at: T - 2 * D, expired: true },
    ]);
    const cx = of(rows, 'cx');
    assert.deepEqual(cx.items.map((i: any) => [i.key, i.remaining_pct, i.unknown_reason, i.observed_at]), [['quota', null, 'expired', T - 14 * H], ['weekly', null, 'expired', T - 14 * H]]);
    const ag = of(rows, 'ag');
    assert.deepEqual(ag.items.map((i: any) => [i.key, i.group, i.remaining_pct, i.unknown_reason ?? null]), [
      ['quota', 'Gemini', null, 'expired'], ['weekly', 'Gemini', null, null],
      ['quota', 'Claude · GPT', 90, null], ['weekly', 'Claude · GPT', null, null],
    ], '한 묶음이 다 지나도 묶음 줄은 남는다');

    const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web'), now: () => T });
    try {
      const { port } = await app.listen();
      const body = (await (await fetch(`http://127.0.0.1:${port}/api/accounts/summary`)).json()) as any;
      assert.deepEqual(of(body.accounts, 'cx').items[0], { key: 'quota', group: null, remaining_pct: null, basis: null, resets_at: T - H, observed_at: T - 14 * H, unknown_reason: 'expired' });
    } finally {
      await app.close();
    }
  } finally {
    w.cleanup();
  }
});

test('요약 API: 지난 5시간 창이라도 창 크기 · 하루 예산을 정해 둔 계정은 대체 근거를 보이고, 지난 관측과 그 관측 시각을 따로 싣는다', () => {
  const w = world();
  try {
    const a = addAccount(w.db, { name: 'est', runner: 'claude', usage_window_usd: 10 }, 'test').account;
    const b = addAccount(w.db, { name: 'day', runner: 'codex', daily_tokens: 1000 }, 'test').account;
    const g = addAccount(w.db, { name: 'agd', runner: 'agy', daily_tokens: 1000 }, 'test').account;
    recordRateLimits(w.db, a.id, [{ window: 'five_hour', utilization: 0.3, resets_at: T - M, status: 'allowed', observed_at: T - 3 * H }]);
    recordRateLimits(w.db, b.id, [{ window: 'five_hour', utilization: 0.3, resets_at: T - M, status: 'allowed', observed_at: T - 5 * H }]);
    recordRateLimits(w.db, g.id, [{ window: 'gemini:five_hour', utilization: 0.3, resets_at: T - M, status: null, observed_at: T - 2 * H }]);
    const rows = accountSummary(w.db, T).accounts;
    const q = of(rows, 'est').items[0];
    assert.deepEqual({ b: q.basis, p: q.remaining_pct, r: q.unknown_reason ?? null, o: q.observed_at }, { b: 'window_estimate', p: 100, r: null, o: null }, '대체 근거는 그대로');
    assert.deepEqual(q.expired_window, { resets_at: T - M, observed_at: T - 3 * H }, '지난 창과 관측 시각을 따로 알 수 있다');
    const d = of(rows, 'day').items[0];
    assert.deepEqual({ b: d.basis, p: d.remaining_pct, x: d.expired_window }, { b: 'daily_tokens', p: 100, x: { resets_at: T - M, observed_at: T - 5 * H } }, '하루 한도가 골라져도');
    const gd = of(rows, 'agd').items[0];
    assert.deepEqual({ g: gd.group, b: gd.basis, x: gd.expired_window }, { g: 'Gemini', b: 'daily_tokens', x: { resets_at: T - M, observed_at: T - 2 * H } }, 'agy 묶음도');
    assert.equal('utilization' in q.expired_window, false, '지난 창의 사용률은 싣지 않는다');
    // 지금 관측이 있으면 싣지 않는다.
    recordRateLimits(w.db, a.id, [{ window: 'five_hour', utilization: 0.2, resets_at: T + H, status: 'allowed', observed_at: T - M }]);
    assert.equal('expired_window' in of(accountSummary(w.db, T).accounts, 'est').items[0], false);
  } finally {
    w.cleanup();
  }
});

// ── 웹 순수 로직 ──

const item = (o: Record<string, unknown>) => ({ key: 'quota', group: null, remaining_pct: null, basis: null, resets_at: null, observed_at: null, ...o });

test('사이드바 항목: 관측 시각 글, 지난 창은 막대 0 · "지난 창" · 까닭 한 줄', () => {
  const ok = itemView(item({ remaining_pct: 70, basis: 'cli_observed', observed_at: T - 3 * H, resets_at: T + H }), T, 'claude');
  assert.equal(ok.seen, '3시간 전에 본 값');
  assert.match(ok.basis, /3시간 전에 본 값/);
  assert.match(ok.basis, /1시간 뒤 초기화/);

  const old = itemView(item({ unknown_reason: 'expired', observed_at: T - 4 * H, resets_at: T - 10 * M }), T, 'claude');
  assert.deepEqual({ t: old.text, v: old.value, tone: old.tone, s: old.seen }, { t: '지난 창', v: 0, tone: 'unknown', s: '4시간 전에 본 값' });
  assert.match(old.basis, /지난 창의 값/);
  assert.match(old.basis, /그 계정으로 실행이 돌 때 바뀝니다/);
  assert.doesNotMatch(old.basis, /%/, '지난 값의 퍼센트를 보이지 않는다');
  assert.match(itemView(item({ unknown_reason: 'expired', observed_at: T - H, resets_at: T - M }), T, 'agy').basis, /새로고침/);

  const none = itemView(item({ remaining_pct: null }), T, 'claude');
  assert.equal(none.seen, null, '값이 없으면 관측 시각도 없다');
});

test('사이드바 항목: 대체 근거(어림값 · 하루 한도)를 보일 때도 지난 5시간 창과 그 관측 시각을 따로 알린다', () => {
  const v = itemView(item({ remaining_pct: 80, basis: 'window_estimate', expired_window: { resets_at: T - M, observed_at: T - 3 * H } }), T, 'claude');
  assert.deepEqual({ t: v.text, v: v.value, s: v.seen }, { t: '80% 남음', v: 80, s: null }, '막대 · 퍼센트는 대체 근거의 값');
  assert.match(v.expired!, /지난 5시간 창/);
  assert.match(v.expired!, /3시간 전에 본 값/);
  assert.doesNotMatch(v.expired!, /%/, '지난 값의 퍼센트를 보이지 않는다');
  assert.match(v.basis, /5시간 창 환산/);
  assert.match(v.basis, /지난 5시간 창.*3시간 전에 본 값/);
  assert.match(v.basis, /그 계정으로 실행이 돌 때 바뀝니다/);
  const row = accountRowView({ id: 'e', name: 'est', runner: 'claude', unlimited: false, state: null, items: [item({ remaining_pct: 80, basis: 'daily_tokens', expired_window: { resets_at: T - M, observed_at: T - 3 * H } })] }, 'quota', T);
  assert.match(row.tip, /지난 5시간 창.*3시간 전에 본 값/);
  assert.match(row.main!.expired!, /3시간 전에 본 값/);
  assert.equal(itemView(item({ remaining_pct: 80, basis: 'window_estimate' }), T, 'claude').expired, null, '지난 관측이 없으면 없다');
});

test('사이드바 Fable(모델별 주간): 값이 있으면 모델 이름 · 남은 양 · 근거, 없으면 관측 전 글', () => {
  const have = itemView(item({ key: 'fable', model: 'opus', window: 'seven_day_opus', remaining_pct: 30, basis: 'cli_observed', observed_at: T - 2 * H, resets_at: T + D }), T, 'claude');
  assert.deepEqual({ l: have.label, t: have.text, v: have.value }, { l: 'Opus 주간', t: '30% 남음', v: 30 });
  assert.match(have.basis, /seven_day_opus/);
  assert.match(have.basis, /2시간 전에 본 값/);
  const none = itemView(item({ key: 'fable', model: null, window: null, unknown_reason: 'not_observed' }), T, 'claude');
  assert.deepEqual({ l: none.label, t: none.text }, { l: 'Fable', t: '알 수 없음' });
  assert.match(none.basis, /아직 관측 전/);
  assert.match(none.basis, /모델별 주간 한도/);
  assert.doesNotMatch(none.basis, /아직 읽어 두지 않습니다/);
});

test('사이드바 계정 줄: 그 밖의 창은 이름 그대로 한 줄씩 · Codex · agy 줄 · 펼친 글에 언제 바뀌는지', () => {
  const cl = {
    id: 'c', name: 'cl', runner: 'claude', unlimited: false, state: null,
    items: [item({ remaining_pct: 70, basis: 'cli_observed', observed_at: T - H }), item({ key: 'weekly', remaining_pct: 60, basis: 'cli_observed', observed_at: T - H })],
    others: [
      { window: 'made_up_window', remaining_pct: 75, basis: 'cli_observed', status: null, resets_at: T + D, observed_at: T - H },
      { window: 'old_made_up', remaining_pct: null, basis: null, status: null, resets_at: T - D, observed_at: T - 2 * D, expired: true },
    ],
  };
  const v = accountRowView(cl, 'quota', T);
  assert.deepEqual(v.items.map((i) => [i.label, i.text]), [['쿼터', '70% 남음'], ['주간', '60% 남음'], ['made_up_window', '75% 남음'], ['old_made_up', '지난 창']]);
  assert.equal(v.items[2]!.seen, '1시간 전에 본 값');
  assert.match(v.tip, /made_up_window 75% 남음/);
  assert.match(v.hint!, /그 계정으로 실행이 돌 때 바뀝니다/);

  const cx = accountRowView({ id: 'x', name: 'cx', runner: 'codex', unlimited: false, state: null, items: [item({ remaining_pct: 94, basis: 'cli_observed', observed_at: T - 30 * M }), item({ key: 'weekly', remaining_pct: 51, basis: 'cli_observed', observed_at: T - 30 * M })] }, 'quota', T);
  assert.deepEqual({ t: cx.main!.text, s: cx.main!.seen }, { t: '94% 남음', s: '30분 전에 본 값' });
  const ag = accountRowView({ id: 'g', name: 'ag', runner: 'agy', unlimited: false, state: null, items: [item({ group: 'Gemini', unknown_reason: 'expired', observed_at: T - 6 * H, resets_at: T - H }), item({ group: 'Claude · GPT', remaining_pct: 90, basis: 'agy_read', observed_at: T - 30 * M })] }, 'quota', T);
  assert.deepEqual(ag.items.map((i) => [i.label, i.text]), [['Gemini 쿼터', '지난 창'], ['Claude · GPT 쿼터', '90% 남음']]);
  assert.equal(ag.main!.label, 'Claude · GPT 쿼터', '접힌 줄은 아는 값을 먼저');
  assert.match(ag.hint!, /새로고침/);
  assert.equal(accountRowView({ id: 'n', name: 'n', runner: 'native', unlimited: true, state: null, items: [] }, 'quota', T).hint, null);
});

test('AI 계정 화면의 창 줄: 관측 시각 · 그 밖의 창 · 지난 창(퍼센트 없음)', () => {
  const limits = {
    five_hour: null,
    seven_day: { utilization: 0.4, remaining_pct: 60, resets_at: T + 2 * D, status: 'allowed', observed_at: T - 4 * H },
    groups: [{ id: 'gemini', label: 'Gemini', five_hour: { utilization: 0.2, remaining_pct: 80, resets_at: null, status: null, observed_at: T - 10 * M }, seven_day: null }],
    others: [
      { window: 'seven_day_opus', model: 'opus', utilization: 0.7, remaining_pct: 30, resets_at: T + D, status: 'allowed_warning', observed_at: T - 4 * H },
      { window: 'made_up_window', model: null, utilization: 0.05, remaining_pct: 95, resets_at: T + D, status: null, observed_at: T - 4 * H },
    ],
    expired: [{ window: 'five_hour', group: null, model: null, resets_at: T - M, observed_at: T - 4 * H }, { window: 'seven_day', group: 'Claude · GPT', model: null, resets_at: T - H, observed_at: T - D - H }],
  };
  const rows = cliWindowViews(limits, T);
  assert.deepEqual(rows.map((r) => [r.label, r.usedPct, r.expired, r.seen]), [
    ['7일 창', 40, false, '4시간 전에 본 값'],
    ['Gemini 5시간 창', 20, false, '10분 전에 본 값'],
    ['Opus 주간 창', 70, false, '4시간 전에 본 값'],
    ['made_up_window', 5, false, '4시간 전에 본 값'],
    ['5시간 창', null, true, '4시간 전에 본 값'],
    ['Claude · GPT 7일 창', null, true, '25시간 전에 본 값'],
  ]);
  assert.equal(rows[2]!.status, 'allowed_warning');
  assert.match(rows[4]!.note, /지난 창의 값/);
  assert.equal(hasCliLimits({ five_hour: null, seven_day: null, others: [limits.others[1]] } as any), true, '그 밖의 창만 있어도 관측이 있다');
  assert.equal(hasCliLimits({ five_hour: null, seven_day: null, expired: limits.expired } as any), false, '지난 창만 있으면 관측 전');
});

test('iris account usage: 관측 시각과 지난 창을 같은 규칙으로', () => {
  const w = world();
  try {
    const now = Date.now();
    const cl = addAccount(w.db, { name: 'cl', runner: 'claude' }, 'test').account;
    recordRateLimits(w.db, cl.id, [
      { window: 'five_hour', utilization: 0.3, resets_at: now - 10 * M, status: 'allowed', observed_at: now - 4 * H - 5 * M },
      { window: 'seven_day', utilization: 0.4, resets_at: now + 2 * D, status: 'allowed', observed_at: now - 3 * H - 5 * M },
    ]);
    const r = iris(w.db.home, 'account', 'usage');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /7일 40% \(3시간 전에 본 값\)/);
    assert.match(r.stdout, /5시간 지난 창\(4시간 전에 본 값\)/);
    assert.doesNotMatch(r.stdout, /5시간 30%/, '지난 값의 퍼센트를 보이지 않는다');
    const u = iris(w.db.home, 'usage', '--accounts');
    assert.equal(u.status, 0, u.stderr);
    assert.match(u.stdout, /7일 창 40%.*3시간 전에 본 값/);
    assert.doesNotMatch(u.stdout, /5시간 창 30%/, 'iris usage --accounts는 지금처럼 지난 창을 보이지 않는다(기존 규칙)');
  } finally {
    w.cleanup();
  }
});
