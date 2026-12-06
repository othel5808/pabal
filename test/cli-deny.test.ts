// 막는 규칙 3/4(CLI): iris deny list | add | rm, iris deny site list | add | rm, iris deny private on | off,
// 사용자만 바꾼다(에이전트 이름표 거절), 규칙이 닿지 않는 실행기 알림(iris deny list · iris status · iris chat), iris chat의 거부 줄.
// 실제 iris 명령을 임시 데이터 홈으로 돌린다(바깥 접속 없음). 이름표는 --as로 준다(에이전트 CLI 안에서 돌아도 같게).
// 대화형 입력은 프롬프트가 뜬 것을 본 뒤에 넣는다(시간으로 맞추지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { tmp, world } from './helpers.ts';
import { openDb, type Db } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { getSettings } from '../src/core/settings.ts';
import { listEvents } from '../src/core/events.ts';
import { addDenyRule, denyHitFromText, denyRuleReason, denyRulesNotice, denyGapRunners } from '../src/core/deny-rules.ts';
import { chatCmd, toolEndLine, type ChatOptions } from '../src/cli/chat.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function iris(home: string, args: string[], extraEnv: Record<string, string> = {}) {
  const env: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1', ...extraEnv };
  if (!('IRIS_ACTOR' in extraEnv)) delete env.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, '--home', home, ...args], { encoding: 'utf8', env, input: '' });
  return { code: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout };
}
function home(): { db: Db; home: string } {
  const db = openDb(tmp('denyhome'));
  return { db, home: db.home };
}
const json = (s: string) => JSON.parse(s);

// ───────────────────────── 명령 패턴 ─────────────────────────

test('iris deny add · list · rm: 더하고 번호로 보고 빼며, 바꿀 때마다 사건이 남는다', () => {
  const h = home();
  try {
    let r = iris(h.home, ['deny', 'list']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /막는 규칙 없음/);
    r = iris(h.home, ['deny', 'list', '--json']);
    assert.deepEqual(json(r.stdout).rules, []);

    r = iris(h.home, ['deny', 'add', 'rm -rf *', '--as', 'user']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /1번/);
    r = iris(h.home, ['deny', 'add', 'git push --force*', '--as', 'user', '--json']);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(json(r.stdout), { n: 2, pattern: 'git push --force*' });
    // 따옴표 없이 여러 낱말로 줘도 한 패턴. --로 시작하는 낱말은 -- 뒤에 둔다.
    r = iris(h.home, ['deny', 'add', '--as', 'user', '--json', '--', 'git', 'reset', '--hard*']);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(json(r.stdout), { n: 3, pattern: 'git reset --hard*' });
    iris(h.home, ['deny', 'rm', '3', '--as', 'user']);

    r = iris(h.home, ['deny', 'list']);
    assert.match(r.out, /1\s+rm -rf \*/);
    assert.match(r.out, /2\s+git push --force\*/);
    r = iris(h.home, ['deny', 'list', '--json']);
    assert.deepEqual(json(r.stdout).rules.map((x: { n: number; pattern: string }) => [x.n, x.pattern]), [[1, 'rm -rf *'], [2, 'git push --force*']]);

    r = iris(h.home, ['deny', 'rm', '1', '--as', 'user']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /rm -rf \*/);
    assert.deepEqual(getSettings(h.db).deny_commands, ['git push --force*'], '뒤 규칙이 1번으로 당겨짐');
    const types = listEvents(h.db, {}).map((e) => e.type);
    assert.equal(types.filter((t) => t === 'deny.rule_added').length, 3);
    assert.equal(types.filter((t) => t === 'deny.rule_removed').length, 2);
  } finally {
    h.db.close();
  }
});

test('iris deny add · rm: 빈 패턴 · 없는 번호 · 숫자 아닌 번호 · 번호 없음은 오류이고 아무것도 바뀌지 않는다', () => {
  const h = home();
  try {
    for (const args of [['deny', 'add'], ['deny', 'add', ''], ['deny', 'add', '   ']]) {
      const r = iris(h.home, [...args, '--as', 'user']);
      assert.notEqual(r.code, 0, `${args.join(' ')}: ${r.out}`);
      assert.match(r.out, /비어/);
    }
    iris(h.home, ['deny', 'add', 'rm -rf *', '--as', 'user']);
    for (const n of ['2', '0', 'abc', '1.5']) {
      const r = iris(h.home, ['deny', 'rm', n, '--as', 'user']);
      assert.notEqual(r.code, 0, `rm ${n}: ${r.out}`);
      assert.match(r.out, /번호/);
    }
    const none = iris(h.home, ['deny', 'rm', '--as', 'user']);
    assert.notEqual(none.code, 0);
    assert.match(none.out, /번호/);
    const json1 = iris(h.home, ['deny', 'rm', '9', '--as', 'user', '--json']);
    assert.equal(json(json1.stdout).error.code, 'bad_value');
    const unknown = iris(h.home, ['deny', 'zap']);
    assert.notEqual(unknown.code, 0);
    assert.match(unknown.out, /모르는 하위 명령/);
    assert.deepEqual(getSettings(h.db).deny_commands, ['rm -rf *']);
  } finally {
    h.db.close();
  }
});

test('iris deny: 에이전트 이름표(--as agent · IRIS_ACTOR=agent)로 더하기 · 빼기 · 사이트 · 사설망 풀기는 거절, 보기는 된다', () => {
  const h = home();
  try {
    iris(h.home, ['deny', 'add', 'rm -rf *', '--as', 'user']);
    iris(h.home, ['deny', 'site', 'add', 'blocked.example', '--as', 'user']);
    const tries = [
      ['deny', 'add', 'curl *'], ['deny', 'rm', '1'],
      ['deny', 'site', 'add', 'other.example'], ['deny', 'site', 'rm', '1'],
      ['deny', 'private', 'off'], ['deny', 'private', 'on'],
    ];
    for (const args of tries) {
      for (const [how, env] of [[['--as', 'agent'], {}], [[], { IRIS_ACTOR: 'agent' }]] as const) {
        const r = iris(h.home, [...args, ...how], env);
        assert.notEqual(r.code, 0, `${args.join(' ')} ${how.join(' ')}: ${r.out}`);
        assert.match(r.out, /사용자만/, args.join(' '));
      }
    }
    const st = getSettings(h.db);
    assert.deepEqual(st.deny_commands, ['rm -rf *']);
    assert.deepEqual(st.deny_sites, ['blocked.example']);
    assert.equal(st.url_allow_private, false);
    // 보기는 에이전트도.
    for (const args of [['deny', 'list'], ['deny'], ['deny', 'site'], ['deny', 'site', 'list'], ['deny', 'private']]) {
      const r = iris(h.home, [...args, '--as', 'agent']);
      assert.equal(r.code, 0, `${args.join(' ')}: ${r.out}`);
    }
    // --on-behalf는 받지 않는다(무엇을 바꾸기 전에 막힘).
    const ob = iris(h.home, ['deny', 'add', 'x', '--on-behalf', '사용자 말']);
    assert.notEqual(ob.code, 0);
    assert.match(ob.out, /--on-behalf 는 확인 요청 처리/);
  } finally {
    h.db.close();
  }
});

// ───────────────────────── 차단 사이트 · 사설망 ─────────────────────────

test('iris deny site add · list · rm: 주소째 줘도 도메인만 남고, 없는 번호는 오류', () => {
  const h = home();
  try {
    let r = iris(h.home, ['deny', 'site']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /차단 사이트 없음/);
    r = iris(h.home, ['deny', 'site', 'add', 'https://Tracker.Example/path?q=1', '--as', 'user', '--json']);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(json(r.stdout), { n: 1, site: 'tracker.example' });
    r = iris(h.home, ['deny', 'site', 'add', 'ads.example', '--as', 'user']);
    assert.match(r.out, /2번/);
    r = iris(h.home, ['deny', 'site', 'list']);
    assert.match(r.out, /1\s+tracker\.example/);
    assert.match(r.out, /2\s+ads\.example/);
    r = iris(h.home, ['deny', 'site', 'list', '--json']);
    assert.deepEqual(json(r.stdout).sites, [{ n: 1, site: 'tracker.example' }, { n: 2, site: 'ads.example' }]);
    r = iris(h.home, ['deny', 'site', 'rm', '3', '--as', 'user']);
    assert.notEqual(r.code, 0);
    assert.match(r.out, /번호/);
    r = iris(h.home, ['deny', 'site', 'add', '', '--as', 'user']);
    assert.notEqual(r.code, 0);
    r = iris(h.home, ['deny', 'site', 'rm', '1', '--as', 'user']);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(getSettings(h.db).deny_sites, ['ads.example']);
    r = iris(h.home, ['deny', 'site', 'zap']);
    assert.notEqual(r.code, 0);
    assert.match(r.out, /모르는/);
  } finally {
    h.db.close();
  }
});

test('iris deny private: 기본은 막음, off로 풀고 on으로 다시 막는다. 메타데이터 · 링크 로컬은 늘 막힌다고 알린다', () => {
  const h = home();
  try {
    let r = iris(h.home, ['deny', 'private']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /사설망 · 루프백 막음/);
    r = iris(h.home, ['deny', 'private', 'off', '--as', 'user']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /풀림/);
    assert.match(r.out, /메타데이터/);
    assert.equal(getSettings(h.db).url_allow_private, true);
    r = iris(h.home, ['deny', 'private', '--json']);
    assert.deepEqual(json(r.stdout), { block_private: false });
    r = iris(h.home, ['deny', 'private', 'on', '--as', 'user']);
    assert.equal(r.code, 0, r.out);
    assert.equal(getSettings(h.db).url_allow_private, false);
    r = iris(h.home, ['deny', 'private', 'maybe', '--as', 'user']);
    assert.notEqual(r.code, 0);
    assert.match(r.out, /on \| off/);
  } finally {
    h.db.close();
  }
});

// ───────────────────────── 닿지 않는 실행기 알림 ─────────────────────────

test('닿지 않는 실행기: 규칙이 있을 때만 알린다(denyRulesNotice) — native · claude 대화는 알리지 않고 codex 대화는 알린다', () => {
  const h = home();
  try {
    assert.equal(denyRulesNotice(h.db, 'codex'), null, '규칙이 없으면 없음');
    addDenyRule(h.db, 'rm -rf *', 'user:cli');
    assert.match(denyRulesNotice(h.db, 'codex') ?? '', /막는 규칙 1개.*Codex/);
    assert.equal(denyRulesNotice(h.db, 'native'), null);
    assert.equal(denyRulesNotice(h.db, 'claude'), null);
    assert.equal(denyRulesNotice(h.db, 'agy'), null);
  } finally {
    h.db.close();
  }
});

test('iris deny list · iris status: 지금 프로필 가운데 규칙이 닿지 않는 실행기를 한 줄로 알린다(status는 규칙이 있을 때만)', () => {
  const h = home();
  try {
    addProfile(h.db, { name: 'cx', runner: 'codex', permission_mode: 'edit' }, 't');
    addProfile(h.db, { name: 'cl', runner: 'claude', permission_mode: 'edit' }, 't');
    assert.deepEqual(denyGapRunners(h.db), { chat: ['codex'], queue: ['claude', 'codex'] });
    let st = iris(h.home, ['status']);
    assert.equal(st.code, 0, st.out);
    assert.doesNotMatch(st.out, /막는 규칙/, '규칙이 없으면 status에 싣지 않는다');
    let r = iris(h.home, ['deny', 'list']);
    assert.match(r.out, /닿지 않는 실행기.*대화 codex.*큐 작업 claude, codex/);
    iris(h.home, ['deny', 'add', 'rm -rf *', '--as', 'user']);
    st = iris(h.home, ['status']);
    assert.match(st.out, /막는 규칙 1개.*닿지 않는 실행기.*대화 codex.*큐 작업 claude, codex/);
    st = iris(h.home, ['status', '--json']);
    assert.deepEqual(json(st.stdout).deny, { rules: 1, sites: 0, block_private: true, gaps: { chat: ['codex'], queue: ['claude', 'codex'] } });
    r = iris(h.home, ['deny', 'list', '--json']);
    assert.deepEqual(json(r.stdout).gaps, { chat: ['codex'], queue: ['claude', 'codex'] });
  } finally {
    h.db.close();
  }
});

function typing(db: Db, o: Omit<ChatOptions, 'io'> = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  let out = '';
  let waiters: (() => void)[] = [];
  output.on('data', (d) => {
    out += String(d);
    const w = waiters;
    waiters = [];
    w.forEach((f) => f());
  });
  const prompts = () => out.split('› ').length - 1;
  const until = (cond: () => boolean) => new Promise<void>((res) => {
    const check = () => (cond() ? res() : waiters.push(check));
    check();
  });
  const done = chatCmd(db, { ...o, io: { input, output } });
  return {
    out: () => out,
    line: async (text: string) => {
      await until(() => prompts() >= 1);
      const seen = prompts();
      input.write(`${text}\n`);
      await until(() => prompts() > seen);
    },
    eof: async () => {
      await until(() => prompts() >= 1);
      input.end();
      await done;
    },
  };
}

test('iris chat: 규칙이 있을 때 codex 대화를 열면 한 줄 알리고, 규칙이 없거나 native면 알리지 않는다. /profile로 바꿔도 알린다', async () => {
  const w = world({ verify: [] });
  try {
    const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
    addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1', permission_mode: 'ask' }, 't');
    addProfile(w.db, { name: 'cx', runner: 'codex', permission_mode: 'edit' }, 't');
    const NOTE = /막는 규칙 \d+개.*적용되지 않습니다/;
    let t = typing(w.db, { profile: 'cx' });
    await t.eof();
    assert.doesNotMatch(t.out(), NOTE, '규칙이 없으면 알리지 않음');
    addDenyRule(w.db, 'rm -rf *', 'user:cli');
    t = typing(w.db, { profile: 'cx' });
    await t.eof();
    assert.match(t.out(), NOTE);
    t = typing(w.db, { profile: 'agent' });
    await t.line('/profile cx');
    await t.eof();
    const out = t.out();
    const at = out.indexOf('/profile') >= 0 ? out.lastIndexOf('막는 규칙') : -1;
    assert.ok(at > 0, out);
    assert.equal(out.match(new RegExp(NOTE.source, 'g'))?.length, 1, 'native로 열 때는 없고 cx로 바꾼 뒤 한 번');
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── iris chat의 거부 줄 ─────────────────────────

test('iris chat 거부 줄: 막는 규칙에 걸린 도구 결과는 패턴이 길어도 규칙 번호 · 패턴 전체가 보인다(native · CLI 실행기 글 모두)', () => {
  const long = `deploy --target production ${'x'.repeat(200)} *`;
  const hit = { n: 3, pattern: long };
  assert.deepEqual(denyHitFromText(denyRuleReason(hit)), hit);
  assert.deepEqual(denyHitFromText(`실행하지 않았습니다: ${denyRuleReason(hit)}`), hit, 'CLI 실행기에 돌아간 글');
  assert.equal(denyHitFromText('Permission denied'), null);
  const native = toolEndLine({ is_error: true, result: denyRuleReason(hit) });
  assert.ok(native.includes(`막는 규칙 3번("${long}")`), native);
  const cli = toolEndLine({ is_error: true, result: `실행하지 않았습니다: ${denyRuleReason(hit)}` });
  assert.ok(cli.includes(`막는 규칙 3번("${long}")`), cli);
  // 다른 결과는 그대로(첫 줄, 오류는 세 줄까지).
  assert.equal(toolEndLine({ is_error: false, result: 'ok\nmore' }), '✓ ok');
  assert.equal(toolEndLine({ is_error: true, result: 'a\nb\nc\nd' }), '✗ a ⏎ b ⏎ c');
});
