// 사이드바 "AI 계정" 칸 · "AI 계정" 화면 · `iris account usage`가 같은 저장값과 같은 시계에서
// 같은 창 목록 · 같은 남은 양 · 같은 관측 시각 · 같은 "지난 창" 판단을 보인다.
// 규칙은 한 곳(서버 src/core/usage.ts accountCliLimits · accountSummary)이 정하고, 세 곳은 그 값을 글로 바꾸기만 한다.
// 시계는 인자로 넣어 준다. 계정 이름 · 값은 지어낸 것이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import { addAccount } from '../src/core/config.ts';
import { accountSummary, accountUsage, recordRateLimits } from '../src/core/usage.ts';
import { limitsText } from '../src/cli/extra.ts';
import { accountRowView, cliWindowViews, type SummaryAccount } from '../web/src/sidebarAccounts.ts';

const T = Date.UTC(2026, 11, 7, 1, 40, 0);
const M = 60_000;
const H = 3_600_000;
const D = 86_400_000;

/**
 * 지어낸 저장값. 사용률은 일부러 .5 경계(12.5% · 37.5% · 87.5%)에 둔다 — 남은 양을 "100 − 쓴 양을 반올림"으로 셈하는 곳과
 * "남은 양을 반올림"으로 셈하는 곳이 1%씩 어긋나는 값이다.
 */
function seed(db: any) {
  const ca = addAccount(db, { name: 'claude-x', runner: 'claude' }, 'test').account;
  const cb = addAccount(db, { name: 'claude-y', runner: 'claude' }, 'test').account;
  const cx = addAccount(db, { name: 'codex-x', runner: 'codex' }, 'test').account;
  const ag = addAccount(db, { name: 'agy-x', runner: 'agy' }, 'test').account;
  const seen = T - 228 * M; // 3.8시간 전
  recordRateLimits(db, ca.id, [
    { window: 'five_hour', utilization: 0.125, resets_at: T + 2 * H, status: 'allowed', observed_at: seen },
    { window: 'seven_day', utilization: 0.38, resets_at: T + 3 * D, status: 'allowed', observed_at: seen },
    { window: 'cli:seven_day_opus', utilization: 0.7, resets_at: T + 3 * D, status: 'allowed_warning', observed_at: seen },
    { window: 'cli:seven_day_overage_included', utilization: 0.2, resets_at: T + 3 * D, status: null, observed_at: seen },
  ]);
  // 초기화가 지난 줄 하나.
  recordRateLimits(db, cb.id, [{ window: 'five_hour', utilization: 0.3, resets_at: T - 10 * M, status: 'allowed', observed_at: T - 14 * H }]);
  recordRateLimits(db, cx.id, [
    { window: 'five_hour', utilization: 0.875, resets_at: T + H, status: null, observed_at: T - 3 * H },
    { window: 'seven_day', utilization: 0.49, resets_at: T + 2 * D, status: null, observed_at: T - 3 * H },
  ]);
  recordRateLimits(db, ag.id, [
    { window: 'gemini:five_hour', utilization: 0, resets_at: 0, status: null, observed_at: T - 20 * M },
    { window: 'gemini:seven_day', utilization: 0.49, resets_at: T + 3 * D, status: null, observed_at: T - 20 * M },
    { window: 'claude_gpt:five_hour', utilization: 0.375, resets_at: T + 2 * H, status: null, observed_at: T - 20 * M },
    { window: 'claude_gpt:seven_day', utilization: 0, resets_at: 0, status: null, observed_at: T - 20 * M },
  ]);
}

/** 창 하나를 세 곳이 견줄 수 있는 꼴로: "묶음|창" → 남은 양(지난 창이면 null) · 관측 시각 글 · 지난 창 여부. */
interface Line { remaining: number | null; seen: string; expired: boolean }
type Lines = Record<string, Line>;
const key = (group: string | null | undefined, window: string) => `${group ?? ''}|${window}`;

/** 사이드바: 요약 API의 계정을 사이드바 셈(accountRowView)에 넣은 그대로. 창에 묶이지 않은 항목(Fable 관측 전 · 주간 관측 전)은 창이 아니다. */
function sidebarLines(a: SummaryAccount): Lines {
  const out: Lines = {};
  for (const v of accountRowView(a, 'quota', T).items) {
    if (!v.window) continue;
    const k = key(v.group, v.window);
    assert.equal(out[k], undefined, `사이드바에 같은 창이 두 번: ${k}`);
    const expired = v.text === '지난 창';
    if (!expired) assert.equal(v.text, `${v.value}% 남음`);
    out[k] = { remaining: expired ? null : v.value, seen: v.seen!, expired };
  }
  return out;
}

/** AI 계정 화면: 사용량 API(cli_limits)를 계정 화면의 셈(cliWindowViews)에 넣은 그대로. 화면은 쓴 양을 보이므로 남은 양 = 100 − 쓴 양. */
function accountsPageLines(cli: any): Lines {
  const out: Lines = {};
  for (const w of cliWindowViews(cli, T)) {
    const k = key(w.group, w.window);
    assert.equal(out[k], undefined, `계정 화면에 같은 창이 두 번: ${k}`);
    if (!w.expired) assert.equal(w.usedPct! + w.remainingPct!, 100, '쓴 양과 남은 양은 같은 값의 두 얼굴');
    out[k] = { remaining: w.expired ? null : w.remainingPct, seen: w.seen, expired: w.expired };
  }
  return out;
}

/** 터미널 칸에서 그 창의 글. 지금 관측: "<이름> <쓴 양>%"(묶음 안 7일은 묶음 이름 없이 · 로 이어짐), 지난 창: "<이름> 지난 창(<관측 시각>)". */
function terminalHas(text: string, group: string | null, window: string, label: string, l: Line): void {
  const g = group ? `${group} ` : '';
  if (l.expired) {
    assert.ok(text.includes(`${g}${label} 지난 창(${l.seen})`), `터미널에 지난 창 ${g}${label}: ${text}`);
    return;
  }
  const used = 100 - l.remaining!;
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = group && window === 'seven_day'
    ? new RegExp(`${esc(g)}(5시간 \\d+%(?: · 경고| · 한도)? · )?7일 ${used}%`)
    : new RegExp(`(^|· |/ )${esc(g)}${esc(label)} ${used}%`);
  assert.match(text, re, `터미널에 ${g}${label} ${used}%`);
  assert.ok(text.includes(`(${l.seen})`), `터미널에 관측 시각 ${l.seen}: ${text}`);
}

const TERMINAL_LABEL: Record<string, string> = { five_hour: '5시간', seven_day: '7일', seven_day_opus: 'Opus 주간', seven_day_overage_included: 'seven_day_overage_included' };

test('사이드바 · AI 계정 화면 · iris account usage: 같은 저장값 · 같은 시계에서 같은 창 · 같은 남은 양 · 같은 관측 시각 · 같은 지난 창 판단', () => {
  const w = world();
  try {
    seed(w.db);
    const summary = accountSummary(w.db, T).accounts;
    const usage = accountUsage(w.db, T);
    const expected: Record<string, Lines> = {
      'claude-x': {
        '|five_hour': { remaining: 88, seen: '3시간 전에 본 값', expired: false },
        '|seven_day': { remaining: 62, seen: '3시간 전에 본 값', expired: false },
        '|seven_day_opus': { remaining: 30, seen: '3시간 전에 본 값', expired: false },
        '|seven_day_overage_included': { remaining: 80, seen: '3시간 전에 본 값', expired: false },
      },
      'claude-y': { '|five_hour': { remaining: null, seen: '14시간 전에 본 값', expired: true } },
      'codex-x': {
        '|five_hour': { remaining: 13, seen: '3시간 전에 본 값', expired: false },
        '|seven_day': { remaining: 51, seen: '3시간 전에 본 값', expired: false },
      },
      'agy-x': {
        'Gemini|five_hour': { remaining: 100, seen: '20분 전에 본 값', expired: false },
        'Gemini|seven_day': { remaining: 51, seen: '20분 전에 본 값', expired: false },
        'Claude · GPT|five_hour': { remaining: 63, seen: '20분 전에 본 값', expired: false },
        'Claude · GPT|seven_day': { remaining: 100, seen: '20분 전에 본 값', expired: false },
      },
    };
    for (const [name, want] of Object.entries(expected)) {
      const s = summary.find((a) => a.name === name)!;
      const u = usage.find((a) => a.name === name)!;
      assert.deepEqual(sidebarLines(s as SummaryAccount), want, `${name}: 사이드바`);
      assert.deepEqual(accountsPageLines(u.cli_limits), want, `${name}: AI 계정 화면`);
      const text = limitsText(u, T);
      for (const [k, l] of Object.entries(want)) {
        const [group, window] = k.split('|') as [string, string];
        terminalHas(text, group || null, window, TERMINAL_LABEL[window]!, l);
      }
      // 터미널에 그 밖의 퍼센트가 없다(같은 창 목록).
      assert.equal((text.match(/\d+%/g) ?? []).length, Object.values(want).filter((l) => !l.expired).length, `${name}: 터미널의 창 수 — ${text}`);
    }
    // 관측 시각(그 값 자체)도 세 곳이 같은 저장값에서 온다.
    const ca = summary.find((a) => a.name === 'claude-x')!;
    const caUse = usage.find((a) => a.name === 'claude-x')!;
    const sideSeen = accountRowView(ca as SummaryAccount, 'quota', T).items.filter((v) => v.window).map((v) => v.observed_at);
    const pageSeen = cliWindowViews(caUse.cli_limits, T).map((v) => v.observed_at);
    assert.deepEqual(new Set(sideSeen), new Set([T - 228 * M]));
    assert.deepEqual(new Set(pageSeen), new Set([T - 228 * M]));
    // 관측 전 계정(claude-y의 7일 · Fable)은 세 곳 모두 값을 지어내지 않는다.
    const cy = summary.find((a) => a.name === 'claude-y')!;
    const cyView = accountRowView(cy as SummaryAccount, 'quota', T);
    assert.deepEqual(cyView.items.filter((v) => !v.window).map((v) => [v.label, v.text]), [['주간', '알 수 없음'], ['Fable', '알 수 없음']]);
    assert.match(limitsText(usage.find((a) => a.name === 'claude-y')!, T), /^관측 전 \/ 5시간 지난 창\(14시간 전에 본 값\)$/);
  } finally {
    w.cleanup();
  }
});

test('하루 한도가 CLI 5시간 관측보다 적게 남거나 지난 5시간 창 대신 대체 근거를 보여도, 사이드바는 그 관측 창을 세 곳과 같게 보이고 쿼터는 가장 적게 남은 값 그대로', () => {
  const w = world();
  try {
    const { db } = w;
    // 하루 토큰 10% 남음 < CLI 5시간 87% 남음(.5 경계).
    const day = addAccount(db, { name: 'codex-day', runner: 'codex', daily_tokens: 1000 }, 'test').account;
    db.run("INSERT INTO model_calls (account_id, model, purpose, input, output, cache_read, cache_write, ok, created_at) VALUES (?,?,?,?,?,?,?,1,?)", day.id, 'm', 'chat', 900, 0, 0, 0, T - 1000);
    recordRateLimits(db, day.id, [
      { window: 'five_hour', utilization: 0.125, resets_at: T + H, status: null, observed_at: T - 2 * H },
      { window: 'seven_day', utilization: 0.4, resets_at: T + 2 * D, status: null, observed_at: T - 2 * H },
    ]);
    // 5시간 창이 지났고 창 크기를 정해 둬 쿼터는 창 환산(어림값)을 보인다.
    const est = addAccount(db, { name: 'claude-est', runner: 'claude', usage_window_usd: 10 }, 'test').account;
    recordRateLimits(db, est.id, [{ window: 'five_hour', utilization: 0.3, resets_at: T - M, status: 'allowed', observed_at: T - 3 * H }]);
    // agy 묶음: 하루 토큰 10% 남음 < Gemini 5시간 63% 남음.
    const ag = addAccount(db, { name: 'agy-day', runner: 'agy', daily_tokens: 1000 }, 'test').account;
    db.run("INSERT INTO model_calls (account_id, model, purpose, input, output, cache_read, cache_write, ok, created_at) VALUES (?,?,?,?,?,?,?,1,?)", ag.id, 'm', 'chat', 900, 0, 0, 0, T - 1000);
    recordRateLimits(db, ag.id, [{ window: 'gemini:five_hour', utilization: 0.375, resets_at: T + 2 * H, status: null, observed_at: T - 20 * M }]);

    const summary = accountSummary(db, T).accounts;
    const usage = accountUsage(db, T);
    const expected: Record<string, Lines> = {
      'codex-day': {
        '|five_hour': { remaining: 88, seen: '2시간 전에 본 값', expired: false },
        '|seven_day': { remaining: 60, seen: '2시간 전에 본 값', expired: false },
      },
      'claude-est': { '|five_hour': { remaining: null, seen: '3시간 전에 본 값', expired: true } },
      'agy-day': { 'Gemini|five_hour': { remaining: 63, seen: '20분 전에 본 값', expired: false } },
    };
    for (const [name, want] of Object.entries(expected)) {
      const s = summary.find((a) => a.name === name)! as SummaryAccount;
      const u = usage.find((a) => a.name === name)!;
      assert.deepEqual(sidebarLines(s), want, `${name}: 사이드바`);
      assert.deepEqual(accountsPageLines(u.cli_limits), want, `${name}: AI 계정 화면`);
      const text = limitsText(u, T);
      for (const [k, l] of Object.entries(want)) {
        const [group, window] = k.split('|') as [string, string];
        terminalHas(text, group || null, window, TERMINAL_LABEL[window]!, l);
      }
    }
    // 접힌 줄(쿼터)은 지금처럼 가장 적게 남은 값 · 그 근거다.
    const main = (name: string) => accountRowView(summary.find((a) => a.name === name)! as SummaryAccount, 'quota', T).main!;
    assert.deepEqual([main('codex-day').text, main('codex-day').window], ['10% 남음', null]);
    assert.deepEqual([main('agy-day').label, main('agy-day').text], ['Gemini 쿼터', '10% 남음']);
    assert.deepEqual([main('claude-est').text, main('claude-est').window], ['100% 남음', null]);
    assert.match(main('claude-est').expired!, /3시간 전에 본 값/, '지난 창 알림도 그대로');
  } finally {
    w.cleanup();
  }
});

test('요약 API · 사용량 API가 창마다 남은 양을 정해 내보낸다 — 웹 · 터미널은 다시 셈하지 않는다', () => {
  const w = world();
  try {
    seed(w.db);
    const u = accountUsage(w.db, T).find((a) => a.name === 'codex-x')!;
    assert.equal(u.cli_limits.five_hour.remaining_pct, 13);
    assert.equal(u.cli_limits.seven_day.remaining_pct, 51);
    const ag = accountUsage(w.db, T).find((a) => a.name === 'agy-x')!;
    assert.deepEqual(ag.cli_limits.groups.map((g: any) => [g.label, g.five_hour.remaining_pct, g.seven_day.remaining_pct]), [['Gemini', 100, 51], ['Claude · GPT', 63, 100]]);
    const ca = accountUsage(w.db, T).find((a) => a.name === 'claude-x')!;
    assert.deepEqual(ca.cli_limits.others.map((o: any) => [o.window, o.remaining_pct]), [['seven_day_opus', 30], ['seven_day_overage_included', 80]]);
    // 저장값의 사용률을 바꾸지 않고 남은 양만 바꿔 넣으면 웹 · 터미널은 그 값을 따른다(따로 셈하지 않는다는 것).
    const forged = { ...u, cli_limits: { ...u.cli_limits, five_hour: { ...u.cli_limits.five_hour, remaining_pct: 40 } } };
    assert.equal(cliWindowViews(forged.cli_limits, T)[0]!.remainingPct, 40);
    assert.match(limitsText(forged, T), /5시간 60%/);
  } finally {
    w.cleanup();
  }
});
