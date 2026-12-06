// 막는 규칙 1/4 코어: 명령 거부 규칙의 저장 · 맞추기 · 판정 · 닿지 않는 실행기.
// 실행 경로(native 셸 도구 · CLI 승인 다리)와 사건 기록은 deny-rules-run.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import { getSettings, updateSettings } from '../src/core/settings.ts';
import { listEvents } from '../src/core/events.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import {
  addDenyRule, commandPieces, denyRuleFor, denyRuleReason, denyRulesGap, denyRulesGapFor, globMatch, listDenyRules, matchDenyRule, removeDenyRule,
} from '../src/core/deny-rules.ts';
import { decide, type DecideInput } from '../src/agent/permissions.ts';

// ───────────────────────── 저장 ─────────────────────────

test('규칙 저장: 기본은 빈 목록, 더하기 · 보기 · 번호로 빼기, 바꿀 때마다 사건을 남긴다', () => {
  const w = world({ verify: [] });
  try {
    assert.deepEqual(listDenyRules(w.db), []);
    assert.deepEqual(getSettings(w.db).deny_commands, []);
    assert.deepEqual(addDenyRule(w.db, '  rm   -rf * ', 'user:cli'), { n: 1, pattern: 'rm -rf *' }, '앞뒤 · 연속 공백을 정리해 저장');
    assert.deepEqual(addDenyRule(w.db, 'git push*', 'user:web'), { n: 2, pattern: 'git push*' });
    assert.deepEqual(listDenyRules(w.db), ['rm -rf *', 'git push*']);
    assert.deepEqual(removeDenyRule(w.db, 1, 'user:cli'), { n: 1, pattern: 'rm -rf *' });
    assert.deepEqual(listDenyRules(w.db), ['git push*']);
    const evs = listEvents(w.db).filter((e) => String(e.type).startsWith('deny.rule'));
    assert.deepEqual(evs.map((e) => [e.type, e.actor, e.data.pattern]), [
      ['deny.rule_added', 'user:cli', 'rm -rf *'], ['deny.rule_added', 'user:web', 'git push*'], ['deny.rule_removed', 'user:cli', 'rm -rf *'],
    ]);
  } finally {
    w.cleanup();
  }
});

test('규칙 저장: 빈 글 · 줄바꿈 · 같은 규칙 · 없는 번호는 거절한다', () => {
  const w = world({ verify: [] });
  try {
    assert.throws(() => addDenyRule(w.db, '   ', 'user:cli'), /비어/);
    assert.throws(() => addDenyRule(w.db, 'rm\n-rf', 'user:cli'), /한 줄/);
    addDenyRule(w.db, 'rm -rf *', 'user:cli');
    assert.throws(() => addDenyRule(w.db, 'rm  -rf *', 'user:cli'), /이미/);
    for (const n of [0, 2, -1, 1.5, NaN]) assert.throws(() => removeDenyRule(w.db, n, 'user:cli'), /번호/, String(n));
    assert.deepEqual(listDenyRules(w.db), ['rm -rf *']);
  } finally {
    w.cleanup();
  }
});

test('규칙 저장: 에이전트 이름표(ext-agent · agent · supervisor · engine)로는 더하거나 뺄 수 없다. 설정으로 직접 바꾸는 길도 없다', () => {
  const w = world({ verify: [] });
  try {
    addDenyRule(w.db, 'rm -rf *', 'user:cli');
    for (const actor of ['ext-agent:cli', 'agent:dev', 'supervisor:x', 'engine', 'worker:p', '']) {
      assert.throws(() => addDenyRule(w.db, 'git push*', actor), (e: any) => e.code === 'forbidden' && e.status === 403, `더하기 ${actor}`);
      assert.throws(() => removeDenyRule(w.db, 1, actor), (e: any) => e.code === 'forbidden', `빼기 ${actor}`);
      assert.throws(() => updateSettings(w.db, { deny_commands: [] } as any, actor), (e: any) => e.code === 'forbidden', `설정 ${actor}`);
    }
    // 사용자여도 설정으로 직접 바꾸지 않는다(사건이 빠지지 않게 deny-rules 함수 한곳으로만).
    assert.throws(() => updateSettings(w.db, { deny_commands: [] } as any, 'user:web'), (e: any) => e.code === 'bad_value');
    assert.deepEqual(listDenyRules(w.db), ['rm -rf *']);
    // 다른 설정을 바꿔도 규칙은 그대로다.
    updateSettings(w.db, { max_parallel: 2 }, 'user:cli');
    assert.deepEqual(listDenyRules(w.db), ['rm -rf *']);
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── 맞추기 ─────────────────────────

test('글롭: * 는 아무 글자(없어도 됨), ? 는 한 글자, 나머지는 글자 그대로, 전체가 맞아야 한다', () => {
  assert.ok(globMatch('rm -rf *', 'rm -rf /'));
  assert.ok(globMatch('rm -rf *', 'rm -rf '));
  assert.ok(globMatch('git push*', 'git push origin main'));
  assert.ok(globMatch('git push*', 'git push'));
  assert.ok(globMatch('rm -?f *', 'rm -rf x'));
  assert.ok(!globMatch('rm -?f *', 'rm -f x'));
  assert.ok(!globMatch('git push', 'git push origin'), '전체가 맞아야 한다');
  assert.ok(!globMatch('rm', 'rmdir x'));
  assert.ok(globMatch('a.b(c)+[d]', 'a.b(c)+[d]'), '정규식 글자는 글자 그대로');
  assert.ok(!globMatch('a.b', 'axb'));
  assert.ok(globMatch('*curl*', 'echo hi; curl x'));
});

test('조각 나누기: && || ; | & 줄바꿈 · $( ) · 백틱으로 나누고, 앞의 변수 대입 · 감싸는 명령(sudo · env · eval · sh -c)과 따옴표를 걷은 모양도 본다', () => {
  const p = commandPieces('cd x &&  rm -rf build || echo no; ls | wc -l');
  for (const want of ['cd x && rm -rf build || echo no; ls | wc -l', 'cd x', 'rm -rf build', 'echo no', 'ls', 'wc -l']) assert.ok(p.includes(want), `${want} in ${JSON.stringify(p)}`);
  assert.ok(commandPieces('FOO=1 BAR="a b" rm -rf x').includes('rm -rf x'));
  assert.ok(commandPieces('sudo rm -rf x').includes('rm -rf x'));
  assert.ok(commandPieces('/bin/rm -rf x').includes('rm -rf x'));
});

const RULES = ['rm -rf *', 'git push*', 'curl *'];
const hit = (cmd: string) => matchDenyRule(RULES, cmd);

test('맞추기 — 막히는 꼴: 그대로 · 이어 쓴 명령 · 공백 · 변수 대입 · sudo/env · 경로 실행 파일 · 따옴표로 쪼갠 이름 · sh -c · eval · $( ) · 백틱', () => {
  const blocked: [string, number][] = [
    ['rm -rf /', 1],
    ['  rm    -rf   build  ', 1],
    ['npm test && rm -rf dist', 1],
    ['false || rm -rf dist', 1],
    ['ls; rm -rf dist', 1],
    ['ls\nrm -rf dist', 1],
    ['sleep 1 & rm -rf dist', 1],
    ['echo a | rm -rf dist', 1],
    ['IRIS_TEST_TOKEN=abc123fake rm -rf dist', 1],
    ['sudo rm -rf dist', 1],
    ['env X=1 rm -rf dist', 1],
    ['/bin/rm -rf dist', 1],
    ['r""m -rf dist', 1],
    ["'rm' -rf dist", 1],
    ['\\rm -rf dist', 1],
    ["sh -c 'rm -rf dist'", 1],
    ['bash -c "ls; rm -rf dist"', 1],
    ["eval 'rm -rf dist'", 1],
    ['echo $(rm -rf dist)', 1],
    ['echo `rm -rf dist`', 1],
    ['(cd x && rm -rf dist)', 1],
    ['git push origin main', 2],
    ['git status && git push', 2],
    ['curl https://example.invalid', 3],
  ];
  for (const [cmd, n] of blocked) assert.deepEqual(hit(cmd), { n, pattern: RULES[n - 1] }, cmd);
});

test('맞추기 — 못 막는 꼴(README에 옮길 목록): 변수로 만든 이름 · 옵션 순서/모양 바꾸기 · 다른 언어 · 인코딩 · 스크립트 파일 · 다른 이름의 명령', () => {
  const missed = [
    'X=rm; $X -rf dist', // 변수로 만든 명령 이름
    'rm -fr dist', // 옵션 순서 바꾸기
    'rm -r -f dist', // 옵션 나눠 쓰기
    'rm --recursive --force dist', // 긴 옵션
    'python3 -c "import shutil; shutil.rmtree(\'dist\')"', // 다른 언어
    'echo cm0gLXJmIGRpc3Q= | base64 -d | sh', // 인코딩해 넘기기
    './cleanup.sh', // 스크립트 파일 안의 명령
    'find dist -delete', // 같은 일을 하는 다른 명령
    '$(echo rm) -rf dist', // 명령 치환으로 만든 이름
    'git -C . push', // 명령과 하위 명령 사이의 옵션
  ];
  for (const cmd of missed) assert.equal(hit(cmd), null, cmd);
});

test('맞추기 — 넓게 막히는 꼴: 따옴표 안의 글도 조각으로 보아 막는다(조심스러운 쪽)', () => {
  assert.deepEqual(hit('echo "done; rm -rf dist"'), { n: 1, pattern: 'rm -rf *' });
});

test('맞추기: 규칙이 없으면 null, 여러 규칙에 걸리면 앞 번호', () => {
  assert.equal(matchDenyRule([], 'rm -rf /'), null);
  assert.deepEqual(matchDenyRule(['ls*', 'rm*'], 'rm x && ls'), { n: 1, pattern: 'ls*' });
});

test('denyRuleFor: 저장된 규칙으로 맞춘다', () => {
  const w = world({ verify: [] });
  try {
    assert.equal(denyRuleFor(w.db, 'rm -rf /'), null);
    addDenyRule(w.db, 'rm -rf *', 'user:cli');
    assert.deepEqual(denyRuleFor(w.db, 'ls && rm -rf /'), { n: 1, pattern: 'rm -rf *' });
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── 판정 ─────────────────────────

const base = (o: Partial<DecideInput>): DecideInput => ({ mode: 'ask', unattended: false, tool: 'bash', kind: 'exec', touchesHome: false, allow: [], exact: 'bash:{"command":"rm -rf x"}', ...o });

test('decide: 걸린 규칙이 있으면 승인 방식 · yolo · unattended · 허용 기억과 상관없이 거부하고, 이유에 패턴 · 번호 · 우회 금지를 적는다(명령 원문은 넣지 않는다)', () => {
  const denyRule = { n: 2, pattern: 'rm -rf *' };
  for (const mode of ['plan', 'ask', 'edit', 'auto']) {
    for (const yolo of [false, true]) {
      for (const unattended of [false, true]) {
        for (const kind of ['read', 'exec', 'destructive', 'external'] as const) {
          for (const allow of [[], ['kind:bash:exec', 'kind:bash:read', 'exact:bash:{"command":"rm -rf x"}', 'kind:outside-read']]) {
            const d = decide(base({ mode, yolo, unattended, kind, allow, denyRule }));
            const label = `${mode} yolo=${yolo} unattended=${unattended} ${kind} allow=${allow.length}`;
            assert.equal(d.action, 'deny', label);
            const reason = (d as { reason: string }).reason;
            assert.match(reason, /2번/, label);
            assert.ok(reason.includes('"rm -rf *"'), label);
            assert.match(reason, /승인 방식/, label);
            assert.match(reason, /우회하지/, label);
            assert.ok(!reason.includes('rm -rf x'), '명령 원문이 없다');
          }
        }
      }
    }
  }
  assert.equal(decide(base({ mode: 'auto' })).action, 'allow', '규칙이 없으면 그대로');
  assert.equal(denyRuleReason(denyRule), (decide(base({ denyRule })) as { reason: string }).reason);
});

test('decide: 규칙은 고정 차단 · 데이터 홈보다도 앞에서 본다(이유가 규칙 쪽)', () => {
  const d = decide(base({ denyRule: { n: 1, pattern: 'security *' }, blocked: 'security find-generic-password', touchesHome: true }));
  assert.equal(d.action, 'deny');
  assert.match((d as { reason: string }).reason, /막는 규칙/);
});

// ───────────────────────── 닿지 않는 실행기 ─────────────────────────

test('denyRulesGap: 대화는 native · Claude · Antigravity에 닿고 Codex에는 닿지 않는다. 큐 작업은 native에만 닿는다', () => {
  assert.equal(denyRulesGap('native', 'chat'), null);
  assert.equal(denyRulesGap('claude', 'chat'), null);
  assert.equal(denyRulesGap('agy', 'chat'), null);
  assert.match(denyRulesGap('codex', 'chat')!, /Codex/);
  assert.equal(denyRulesGap('native', 'queue'), null);
  for (const r of ['claude', 'codex', 'agy', 'shell']) assert.ok(denyRulesGap(r, 'queue'), `queue ${r}`);
  assert.ok(denyRulesGap('모르는것', 'chat'), '모르는 실행기는 닿지 않는 것으로 본다');
});

test('denyRulesGapFor: 프로필로 묻는다', () => {
  const w = world({ verify: [] });
  try {
    addAccount(w.db, { name: 'cx', runner: 'codex' }, 't');
    const p = addProfile(w.db, { name: 'cx', runner: 'codex', account: 'cx' }, 't');
    assert.match(denyRulesGapFor(w.db, p.id, 'chat')!, /Codex/);
    assert.match(denyRulesGapFor(w.db, 'cx', 'chat')!, /Codex/, '이름으로도');
  } finally {
    w.cleanup();
  }
});
