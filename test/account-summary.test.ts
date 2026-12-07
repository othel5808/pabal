// 사이드바의 "AI 계정" 칸: 계정마다 남은 양(쿼터 · 주간 · Fable)을 근거가 있을 때만 셈한다. 모르면 null(지어내지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { world } from './helpers.ts';
import { addAccount, setAccountState, updateAccount } from '../src/core/config.ts';
import { accountSummary, recordRateLimits } from '../src/core/usage.ts';
import { createTask } from '../src/core/tasks.ts';
import { createApp } from '../src/server/server.ts';
import { codexRateLimits } from '../src/engine/tokens.ts';
import { DEFAULT_FOCUS, accountRowView, itemView, parseFocus, releaseText } from '../web/src/sidebarAccounts.ts';

// 어느 시간대에서도 T와 T-1초가 같은 날이 되게 정각을 피한다.
const T = Date.UTC(2026, 11, 5, 3, 10, 0);
const H = 3_600_000;
const of = (rows: any[], name: string) => rows.find((r) => r.name === name);
const item = (acc: any, key: string, group: string | null = null) => acc.items.find((i: any) => i.key === key && (i.group ?? null) === group);

test('한도 종류별 남은 양: CLI 관측 · 읽어 온 agy 묶음 · 5시간 창 환산 · 하루 토큰 · 하루 예산 · 한도 없음 · 모름', () => {
  const w = world();
  try {
    const db = w.db;
    const claude = addAccount(db, { name: 'cl', runner: 'claude' }, 'test').account;
    const codex = addAccount(db, { name: 'cx', runner: 'codex' }, 'test').account;
    const agy = addAccount(db, { name: 'ag', runner: 'agy' }, 'test').account;
    const est = addAccount(db, { name: 'est', runner: 'claude' }, 'test').account;
    const tok = addAccount(db, { name: 'tok', runner: 'native', provider: 'anthropic' }, 'test').account;
    const bud = addAccount(db, { name: 'bud', runner: 'native', provider: 'anthropic' }, 'test').account;
    addAccount(db, { name: 'local', runner: 'native', provider: 'openai', base_url: 'http://127.0.0.1:11434/v1' }, 'test');
    addAccount(db, { name: 'remote', runner: 'native', provider: 'openai', base_url: 'https://api.example.test/v1' }, 'test');

    recordRateLimits(db, claude.id, [
      { window: 'five_hour', utilization: 0.06, resets_at: T + 2 * H, status: 'allowed', observed_at: T - 1000 },
      { window: 'seven_day', utilization: 0.76, resets_at: T + 72 * H, status: 'allowed_warning', observed_at: T - 1000 },
    ]);
    // 초기화가 지난 관측은 지금의 값이 아니다 → 모름.
    recordRateLimits(db, codex.id, [{ window: 'five_hour', utilization: 0.5, resets_at: T - 1, status: 'allowed', observed_at: T - 6 * H }]);
    recordRateLimits(db, agy.id, [
      { window: 'gemini:five_hour', utilization: 0.9, resets_at: T + H, status: null, observed_at: T - 5000 },
      { window: 'gemini:seven_day', utilization: 0.2, resets_at: T + 100 * H, status: null, observed_at: T - 5000 },
      { window: 'claude_gpt:five_hour', utilization: 1.4, resets_at: 0, status: null, observed_at: T - 5000 },
    ]);
    updateAccount(db, est.id, { usage_window_usd: 20 }, 'test');
    updateAccount(db, tok.id, { daily_tokens: 1000 }, 'test');
    updateAccount(db, bud.id, { daily_budget_usd: 10, price_in: 1, price_out: 1 }, 'test');
    const call = (accountId: string, input: number) => db.run("INSERT INTO model_calls (account_id, model, purpose, input, output, cache_read, cache_write, ok, created_at) VALUES (?,?,?,?,?,?,?,1,?)", accountId, 'm', 'chat', input, 0, 0, 0, T - 1000);
    call(tok.id, 250);
    call(bud.id, 4_000_000);

    const rows = accountSummary(db, T).accounts;
    assert.deepEqual(rows.map((r: any) => r.name), ['acc-main', 'cl', 'cx', 'ag', 'est', 'tok', 'bud', 'local', 'remote'], '만든 순서');

    const cl = of(rows, 'cl');
    assert.deepEqual(cl.items.map((i: any) => i.key), ['quota', 'weekly', 'fable'], 'claude 계정은 Fable 항목까지');
    assert.deepEqual({ p: item(cl, 'quota').remaining_pct, b: item(cl, 'quota').basis, r: item(cl, 'quota').resets_at, o: item(cl, 'quota').observed_at }, { p: 94, b: 'cli_observed', r: T + 2 * H, o: T - 1000 });
    assert.deepEqual({ p: item(cl, 'weekly').remaining_pct, b: item(cl, 'weekly').basis }, { p: 24, b: 'cli_observed' });
    assert.deepEqual({ p: item(cl, 'fable').remaining_pct, b: item(cl, 'fable').basis }, { p: null, b: null }, 'Fable(모델별 주간 한도)은 Iris가 아는 값이 없다');

    const cx = of(rows, 'cx');
    assert.deepEqual(cx.items.map((i: any) => [i.key, i.remaining_pct, i.basis]), [['quota', null, null], ['weekly', null, null]], '초기화가 지난 관측은 쓰지 않는다 · codex에는 Fable 항목이 없다');

    const ag = of(rows, 'ag');
    assert.deepEqual(ag.items.map((i: any) => [i.key, i.group, i.remaining_pct, i.basis]), [
      ['quota', 'Gemini', 10, 'agy_read'], ['weekly', 'Gemini', 80, 'agy_read'],
      ['quota', 'Claude · GPT', 0, 'agy_read'], ['weekly', 'Claude · GPT', null, null],
    ], '묶음마다 · 100%를 넘긴 사용률은 0% 남음 · 읽지 못한 창은 모름');
    assert.equal(item(ag, 'quota', 'Claude · GPT').resets_at, null);

    const e = of(rows, 'est');
    assert.deepEqual({ p: item(e, 'quota').remaining_pct, b: item(e, 'quota').basis }, { p: 100, b: 'window_estimate' }, '창 크기를 정했고 최근 5시간에 쓴 것이 없다');
    assert.equal(item(e, 'weekly').remaining_pct, null);

    assert.deepEqual({ p: item(of(rows, 'tok'), 'quota').remaining_pct, b: item(of(rows, 'tok'), 'quota').basis }, { p: 75, b: 'daily_tokens' });
    assert.deepEqual({ p: item(of(rows, 'bud'), 'quota').remaining_pct, b: item(of(rows, 'bud'), 'quota').basis }, { p: 60, b: 'daily_budget' });
    assert.deepEqual(of(rows, 'tok').items.map((i: any) => i.key), ['quota', 'weekly']);

    assert.equal(of(rows, 'local').unlimited, true, '이 컴퓨터에서 도는 모델 서버');
    assert.deepEqual(of(rows, 'local').items, []);
    assert.equal(of(rows, 'remote').unlimited, false);
    assert.deepEqual(of(rows, 'remote').items.map((i: any) => [i.key, i.remaining_pct, i.basis]), [['quota', null, null], ['weekly', null, null]], '한도를 모르는 계정');
    assert.deepEqual(of(rows, 'acc-main').items.map((i: any) => i.remaining_pct), [null, null]);

    // 관측이 있어도 창 환산보다 관측이 먼저다. 요약에는 쓴 양(달러 · 토큰) · 계정의 내부 값이 실리지 않는다.
    updateAccount(db, claude.id, { usage_window_usd: 5 }, 'test');
    const again = of(accountSummary(db, T).accounts, 'cl');
    assert.equal(item(again, 'quota').basis, 'cli_observed');
    assert.deepEqual(Object.keys(again).sort(), ['id', 'items', 'name', 'runner', 'state', 'unlimited']);
    assert.doesNotMatch(JSON.stringify(accountSummary(db, T)), /cost|usd|config_dir|key_env|identity|base_url/);
  } finally {
    w.cleanup();
  }
});

test('5시간 창 환산: 쓴 만큼 줄고, 환산 비용을 알려 주지 않은 실행이 있으면 셈하지 않는다', () => {
  const w = world();
  try {
    const db = w.db;
    updateAccount(db, w.account.id, { usage_window_usd: 20 }, 'test');
    const tid = createTask(db, { project: 'demo', title: '창 환산', body: 'x' }, 'test').task.id;
    const run = (id: string, cost: number | null, at: number) => db.run("INSERT INTO runs (id, task_id, stage, attempt, status, account_used, cost_usd, started_at) VALUES (?,?,?,1,?,?,?,?)", id, tid, 'work', 'done', w.account.id, cost, at);
    run('r1', 5, T - H);
    run('r2', 100, T - 6 * H);
    let q = item(of(accountSummary(db, T).accounts, 'acc-main'), 'quota');
    assert.deepEqual({ p: q.remaining_pct, b: q.basis }, { p: 75, b: 'window_estimate' }, '5시간 안의 $5만 센다');
    run('r3', 30, T - 2 * H);
    assert.equal(item(of(accountSummary(db, T).accounts, 'acc-main'), 'quota').remaining_pct, 0, '넘겨 쓰면 0%');
    run('r4', null, T - 2 * H);
    q = item(of(accountSummary(db, T).accounts, 'acc-main'), 'quota');
    assert.deepEqual({ p: q.remaining_pct, b: q.basis }, { p: null, b: null }, '모르는 비용을 0으로 보지 않는다');
  } finally {
    w.cleanup();
  }
});

test('이 컴퓨터의 모델 서버라도 5시간 창 크기를 정했으면 "한도 없음"이 아니라 창 환산을 보인다', () => {
  const w = world();
  try {
    const db = w.db;
    const local = addAccount(db, { name: 'local-win', runner: 'native', provider: 'openai', base_url: 'http://localhost:11434/v1' }, 'test').account;
    addAccount(db, { name: 'local-free', runner: 'native', provider: 'openai', base_url: 'http://127.0.0.1:11434/v1' }, 'test');
    updateAccount(db, local.id, { usage_window_usd: 20 }, 'test');
    const tid = createTask(db, { project: 'demo', title: '로컬 창', body: 'x' }, 'test').task.id;
    db.run("INSERT INTO runs (id, task_id, stage, attempt, status, account_used, cost_usd, started_at) VALUES (?,?,?,1,?,?,?,?)", 'lr1', tid, 'work', 'done', local.id, 5, T - H);
    const rows = accountSummary(db, T).accounts;
    const l = of(rows, 'local-win');
    assert.equal(l.unlimited, false);
    assert.deepEqual({ p: item(l, 'quota').remaining_pct, b: item(l, 'quota').basis }, { p: 75, b: 'window_estimate' });
    assert.equal(of(rows, 'local-free').unlimited, true, '창 크기도 하루 한도도 없을 때만 한도 없음');
  } finally {
    w.cleanup();
  }
});

test('한도가 여럿 걸리면 가장 적게 남은 것과 그 근거를 보인다(하루 토큰 · 하루 예산 · 창 환산 · 관측)', () => {
  const w = world();
  try {
    const db = w.db;
    const both = addAccount(db, { name: 'both', runner: 'native', provider: 'anthropic' }, 'test').account;
    const tokFirst = addAccount(db, { name: 'tok-first', runner: 'native', provider: 'anthropic' }, 'test').account;
    const noPrice = addAccount(db, { name: 'no-price', runner: 'native', provider: 'anthropic' }, 'test').account;
    const obs = addAccount(db, { name: 'obs', runner: 'claude' }, 'test').account;
    const win = addAccount(db, { name: 'win', runner: 'claude' }, 'test').account;
    // 토큰은 60% 남았는데 비용 예산은 20%만 남았다($4 / $5).
    updateAccount(db, both.id, { daily_tokens: 10_000_000, daily_budget_usd: 5, price_in: 1, price_out: 1 }, 'test');
    // 토큰이 먼저 준다: 토큰 10% 남음, 예산 60% 남음.
    updateAccount(db, tokFirst.id, { daily_tokens: 4_444_444, daily_budget_usd: 10, price_in: 1, price_out: 1 }, 'test');
    // 단가가 없어 비용을 모르면 토큰만으로 셈한다.
    updateAccount(db, noPrice.id, { daily_tokens: 8_000_000 }, 'test');
    db.run('UPDATE accounts SET daily_budget_usd = 5 WHERE id = ?', noPrice.id);
    // CLI 관측(94% 남음)이 있어도 하루 예산이 더 조이면(20%) 그쪽이 쓸 수 있는 양이다.
    updateAccount(db, obs.id, { daily_budget_usd: 5, price_in: 1, price_out: 1 }, 'test');
    recordRateLimits(db, obs.id, [{ window: 'five_hour', utilization: 0.06, resets_at: T + 2 * H, status: 'allowed', observed_at: T - 1000 }]);
    // 창 환산(쓴 것 없음 → 100%)과 하루 토큰(50%) 가운데 적은 쪽.
    updateAccount(db, win.id, { usage_window_usd: 20, daily_tokens: 8_000_000 }, 'test');
    for (const a of [both, tokFirst, noPrice, obs, win]) {
      db.run("INSERT INTO model_calls (account_id, model, purpose, input, output, cache_read, cache_write, ok, created_at) VALUES (?,?,?,?,?,?,?,1,?)", a.id, 'm', 'chat', 4_000_000, 0, 0, 0, T - 1000);
    }
    const rows = accountSummary(db, T).accounts;
    const q = (name: string) => { const i = item(of(rows, name), 'quota'); return { p: i.remaining_pct, b: i.basis, r: i.resets_at }; };
    assert.deepEqual(q('both'), { p: 20, b: 'daily_budget', r: null }, '비용 예산이 먼저 준다');
    assert.deepEqual(q('tok-first'), { p: 10, b: 'daily_tokens', r: null });
    assert.deepEqual(q('no-price'), { p: 50, b: 'daily_tokens', r: null });
    assert.deepEqual(q('obs'), { p: 20, b: 'daily_budget', r: null }, '하루 예산의 초기화 때는 관측한 창의 것이 아니다');
    assert.deepEqual(q('win'), { p: 50, b: 'daily_tokens', r: null });

    // 예산이 느슨하면 관측이 그대로 남는다(초기화 때도).
    updateAccount(db, obs.id, { daily_budget_usd: 400 }, 'test');
    const o = item(of(accountSummary(db, T).accounts, 'obs'), 'quota');
    assert.deepEqual({ p: o.remaining_pct, b: o.basis, r: o.resets_at }, { p: 94, b: 'cli_observed', r: T + 2 * H });
  } finally {
    w.cleanup();
  }
});

test('막힘: 계정 전체가 막힌 것이 먼저, 시험 중은 막힘이 아니다. 사유 · 증거 글은 싣지 않는다. API로도 같은 것이 온다', async () => {
  const w = world();
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web') });
  try {
    const db = w.db;
    const a = addAccount(db, { name: 'a', runner: 'claude' }, 'test').account;
    const b = addAccount(db, { name: 'b', runner: 'claude' }, 'test').account;
    const c = addAccount(db, { name: 'c', runner: 'claude' }, 'test').account;
    setAccountState(db, a.id, 'opus', { status: 'limited', reason: '비밀스러운 사유', evidence: '증거 글', release_at: T + 3 * H }, 'test');
    setAccountState(db, a.id, '*', { status: 'auth_blocked', reason: '다시 로그인' }, 'test');
    setAccountState(db, b.id, 'opus', { status: 'limited', reason: '한도', release_at: T + 3 * H }, 'test');
    setAccountState(db, c.id, '*', { status: 'probe', reason: '시험' }, 'test');
    const rows = accountSummary(db, T).accounts;
    assert.deepEqual(of(rows, 'a').state, { status: 'auth_blocked', model: '*', release_at: null });
    assert.deepEqual(of(rows, 'b').state, { status: 'limited', model: 'opus', release_at: T + 3 * H });
    assert.equal(of(rows, 'c').state, null);
    assert.equal(of(rows, 'acc-main').state, null);
    assert.doesNotMatch(JSON.stringify(rows), /비밀스러운|증거 글/);

    const { port } = await app.listen();
    const api = (await (await fetch(`http://127.0.0.1:${port}/api/accounts/summary`)).json()) as any;
    assert.deepEqual(api.accounts.map((x: any) => x.name), ['acc-main', 'a', 'b', 'c']);
    assert.equal(of(api.accounts, 'b').state.status, 'limited');
  } finally {
    await app.close();
    w.cleanup();
  }
});

test('Codex · agy: 저장된 관측이 요약 API · 사용량 API에 관측 시각과 함께 나오고, 사이드바 줄도 그 값을 보인다(서버 시계를 넣어 줌)', async () => {
  const w = world();
  const app = createApp(w.db, { port: 0, webDir: join(w.db.home, 'no-web'), now: () => T });
  try {
    const db = w.db;
    const codex = addAccount(db, { name: 'cx', runner: 'codex' }, 'test').account;
    const agy = addAccount(db, { name: 'ag', runner: 'agy' }, 'test').account;
    // Codex 실행기가 rollout 줄에서 읽는 그대로(초 단위 resets_at → ms).
    const line = JSON.stringify({ payload: { rate_limits: { primary: { used_percent: 6, window_minutes: 300, resets_at: (T + 2 * H) / 1000 }, secondary: { used_percent: 49, window_minutes: 10080, resets_at: (T + 80 * H) / 1000 } } } });
    recordRateLimits(db, codex.id, codexRateLimits(line).map((o) => ({ ...o, observed_at: T - 4 * H })));
    recordRateLimits(db, agy.id, [
      { window: 'gemini:five_hour', utilization: 0.12, resets_at: T + H, status: null, observed_at: T - 60_000 },
      { window: 'gemini:seven_day', utilization: 0.63, resets_at: T + 90 * H, status: null, observed_at: T - 60_000 },
    ]);
    const { port } = await app.listen();
    const get = async (p: string) => (await (await fetch(`http://127.0.0.1:${port}${p}`)).json()) as any;

    const summary = (await get('/api/accounts/summary')).accounts;
    assert.deepEqual(of(summary, 'cx').items, [
      { key: 'quota', group: null, remaining_pct: 94, basis: 'cli_observed', resets_at: T + 2 * H, observed_at: T - 4 * H },
      { key: 'weekly', group: null, remaining_pct: 51, basis: 'cli_observed', resets_at: T + 80 * H, observed_at: T - 4 * H },
    ]);
    assert.deepEqual(of(summary, 'ag').items, [
      { key: 'quota', group: 'Gemini', remaining_pct: 88, basis: 'agy_read', resets_at: T + H, observed_at: T - 60_000 },
      { key: 'weekly', group: 'Gemini', remaining_pct: 37, basis: 'agy_read', resets_at: T + 90 * H, observed_at: T - 60_000 },
    ]);

    const usage = await get('/api/accounts/usage');
    assert.deepEqual(of(usage, 'cx').cli_limits, {
      five_hour: { utilization: 0.06, remaining_pct: 94, resets_at: T + 2 * H, status: null, observed_at: T - 4 * H },
      seven_day: { utilization: 0.49, remaining_pct: 51, resets_at: T + 80 * H, status: null, observed_at: T - 4 * H },
    });
    assert.deepEqual(of(usage, 'ag').cli_limits.groups.map((g: any) => [g.id, g.five_hour?.utilization, g.seven_day?.utilization, g.five_hour?.observed_at]), [['gemini', 0.12, 0.63, T - 60_000]]);

    // 사이드바 "AI 계정" 칸의 줄(접힌 줄 · 펼친 항목).
    const cxRow = accountRowView(of(summary, 'cx'), 'quota', T);
    assert.equal(`${cxRow.main?.label} ${cxRow.main?.text}`, '쿼터 94% 남음');
    assert.deepEqual(cxRow.items.map((v) => `${v.label} ${v.text}`), ['쿼터 94% 남음', '주간 51% 남음']);
    const agRow = accountRowView(of(summary, 'ag'), 'weekly', T);
    assert.equal(`${agRow.main?.label} ${agRow.main?.text}`, 'Gemini 주간 37% 남음');
    assert.deepEqual(agRow.items.map((v) => `${v.label} ${v.text}`), ['Gemini 주간 37% 남음', 'Gemini 쿼터 88% 남음']);
  } finally {
    await app.close();
    w.cleanup();
  }
});

test('사이드바 글: 관측 전 agy 계정의 "알 수 없음" 근거는 실행 뒤에도 읽힌다고 알린다(손으로 새로고침만이 아님)', () => {
  const q = itemView(it('quota', null), T).basis;
  const wk = itemView(it('weekly', null), T).basis;
  for (const b of [q, wk]) {
    assert.match(b, /agy/);
    assert.match(b, /실행.*뒤/);
    assert.match(b, /새로고침/);
  }
  assert.match(wk, /Claude · Codex · agy/);
});

// ── 화면 쪽(순수 함수) ──

const it = (key: string, remaining_pct: number | null, basis: string | null = remaining_pct == null ? null : 'cli_observed', group: string | null = null) => ({ key, group, remaining_pct, basis, resets_at: null, observed_at: null });

test('항목 보기: 남은 %와 색, 모르면 "알 수 없음"(빈 막대), 근거 글', () => {
  const ok = itemView(it('quota', 94), T);
  assert.deepEqual({ l: ok.label, t: ok.text, v: ok.value, tone: ok.tone }, { l: '쿼터', t: '94% 남음', v: 94, tone: 'normal' });
  assert.match(ok.basis, /CLI가 알려 준 한도/);
  assert.equal(itemView(it('quota', 20), T).tone, 'normal');
  assert.equal(itemView(it('quota', 19), T).tone, 'warning', '20% 아래는 경고');
  assert.equal(itemView(it('weekly', 0), T).tone, 'error');
  const un = itemView(it('weekly', null), T);
  assert.deepEqual({ l: un.label, t: un.text, v: un.value, tone: un.tone }, { l: '주간', t: '알 수 없음', v: 0, tone: 'unknown' });
  assert.match(un.basis, /Iris가 아는 한도 값이 없습니다/);
  assert.equal(itemView(it('quota', 10, 'agy_read', 'Gemini'), T).label, 'Gemini 쿼터');
  assert.match(itemView(it('quota', 10, 'agy_read', 'Gemini'), T).basis, /읽어 온 한도/);
  assert.match(itemView(it('quota', 75, 'window_estimate'), T).basis, /5시간 창 환산/);
  assert.match(itemView(it('quota', 75, 'daily_budget'), T).basis, /하루 예산/);
  assert.match(itemView(it('quota', 75, 'daily_tokens'), T).basis, /하루 토큰/);
  assert.match(itemView(it('fable', null), T).basis, /모델별 주간 한도/);
  assert.match(itemView({ ...it('quota', 94), resets_at: T + 2 * H, observed_at: T - 60_000 }, T).basis, /2시간 뒤 초기화/);
});

test('계정 줄: 접힌 줄은 고른 항목 하나(묶음이 여럿이면 가장 적게 남은 것), 펼치면 고른 종류가 맨 위', () => {
  const acc = { id: 'x', name: 'ag', runner: 'agy', unlimited: false, state: null, items: [it('quota', 10, 'agy_read', 'Gemini'), it('weekly', 80, 'agy_read', 'Gemini'), it('quota', 55, 'agy_read', 'Claude · GPT'), it('weekly', null, null, 'Claude · GPT')] };
  const q = accountRowView(acc, 'quota', T);
  assert.deepEqual({ l: q.main!.label, t: q.main!.text }, { l: 'Gemini 쿼터', t: '10% 남음' });
  assert.deepEqual(q.items.map((i) => i.label), ['Gemini 쿼터', 'Claude · GPT 쿼터', 'Gemini 주간', 'Claude · GPT 주간']);
  const wk = accountRowView(acc, 'weekly', T);
  assert.deepEqual({ l: wk.main!.label, t: wk.main!.text }, { l: 'Gemini 주간', t: '80% 남음' }, '아는 것이 하나라도 있으면 그것을 보인다');
  assert.deepEqual(wk.items.map((i) => i.label), ['Gemini 주간', 'Claude · GPT 주간', 'Gemini 쿼터', 'Claude · GPT 쿼터']);
  assert.match(q.tip, /Gemini 쿼터 10% 남음/);
  assert.match(q.tip, /Claude · GPT 주간 알 수 없음/);

  const none = accountRowView({ ...acc, items: [it('quota', null), it('weekly', null)] }, 'weekly', T);
  assert.equal(none.main!.text, '알 수 없음');
  assert.equal(none.blocked, null);
});

test('계정 줄: 막힘과 풀리는 때, 한도 없음', () => {
  const base = { id: 'x', name: 'cl', runner: 'claude', unlimited: false, items: [it('quota', 94), it('weekly', 24), it('fable', null)] };
  assert.deepEqual(accountRowView({ ...base, state: { status: 'limited', model: '*', release_at: T + 3 * H } }, 'quota', T).blocked, { label: '막힘 · 3시간 뒤', variant: 'warning' });
  assert.deepEqual(accountRowView({ ...base, state: { status: 'limited', model: 'opus', release_at: null } }, 'quota', T).blocked, { label: 'opus 막힘', variant: 'warning' });
  assert.deepEqual(accountRowView({ ...base, state: { status: 'auth_blocked', model: '*', release_at: null } }, 'quota', T).blocked, { label: '막힘 · 로그인 필요', variant: 'error' });
  assert.match(accountRowView({ ...base, state: { status: 'limited', model: '*', release_at: T + 3 * H } }, 'quota', T).tip, /막힘 · 3시간 뒤/);
  assert.equal(releaseText(T + 20 * 60_000, T), '20분 뒤');
  assert.equal(releaseText(T + 30_000, T), '곧');
  assert.equal(releaseText(T + 50 * H, T), '2일 뒤');
  assert.equal(releaseText(T - 1, T), '곧');

  const free = accountRowView({ id: 'l', name: 'local', runner: 'native', unlimited: true, state: null, items: [] }, 'quota', T);
  assert.deepEqual({ m: free.main, u: free.unlimited, n: free.items.length }, { m: null, u: true, n: 0 });
  assert.match(free.tip, /한도 없음/);
});

test('무엇을 먼저 볼지: 모르는 값은 기본(쿼터)으로', () => {
  assert.equal(DEFAULT_FOCUS, 'quota');
  assert.equal(parseFocus('weekly'), 'weekly');
  assert.equal(parseFocus('today'), 'quota');
  assert.equal(parseFocus(null), 'quota');
});
