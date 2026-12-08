// CLI 명세(docs/spec/cli.json)가 iris 명령줄이 실제로 받는 명령 · 하위 명령 · 옵션과 어긋나지 않는지 본다.
// 목록은 도움말 글을 긁지 않고 코드에서 얻는다(test/cli-command-table.ts — src/cli/*.ts를 TypeScript 컴파일러로 읽는다).
// 옵션 값의 꼴(bool · list)은 parseArgs가 쓰는 표(CLI_FLAG_KINDS)와 맞춘다. 뜻 · 기본값 · 보기 · 위치 인자는 손으로 맞춘 것이다.
// 이 시험은 CLI를 실행하지 않는다 — 데이터 홈(~/.iris)도 바깥 접속도 쓰지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { cliCommandTable, type CodeCommand } from './cli-command-table.ts';
import { CLI_FLAG_KINDS, HELP } from '../src/cli/main.ts';

const SPEC = join(import.meta.dirname, '..', 'docs', 'spec', 'cli.json');
const TYPES = ['bool', 'list', 'string', 'number'];

interface SpecOption { name: string; type: string; value?: string; default?: unknown; description: string; hidden?: boolean; rejected?: string; short?: string }
interface SpecSub { name: string; aliases?: string[]; summary: string; usage: string; positionals?: { name: string; required: boolean; description: string }[]; options?: SpecOption[]; exclusive?: { options: string[]; rule: string }[]; json: boolean; actor: 'user' | 'note' | 'none'; exit_codes?: { code: number; when: string }[]; example: string; hidden?: boolean }
interface SpecCommand extends SpecSub { default_sub?: string; subcommands?: SpecSub[] }

function loadSpec(): any {
  assert.ok(existsSync(SPEC), '명세 파일이 없습니다: docs/spec/cli.json');
  return JSON.parse(readFileSync(SPEC, 'utf8'));
}
const names = (xs: { name: string; aliases?: string[] }[]) => xs.flatMap((x) => [x.name, ...(x.aliases ?? [])]);
const optNames = (o: SpecOption[] | undefined) => (o ?? []).map((x) => x.name);
const diff = (a: Iterable<string>, b: Set<string>) => [...a].filter((x) => !b.has(x)).sort();
/** 코드 쪽 명령을 명세 쪽 명령(이름 또는 별칭)으로. */
function pair(spec: any): { code: CodeCommand; spec: SpecCommand }[] {
  const t = cliCommandTable();
  const byName = new Map<string, SpecCommand>();
  for (const c of spec.commands as SpecCommand[]) for (const n of names([c])) byName.set(n, c);
  return t.commands.flatMap((code) => (byName.has(code.name) ? [{ code, spec: byName.get(code.name)! }] : []));
}
/** 명세의 하위 명령(이름 또는 별칭)을 찾는다. */
const findSub = (c: SpecCommand, n: string) => (c.subcommands ?? []).find((s) => names([s]).includes(n));

test('코드 표: 옵션 이름을 상수로 셈하지 못한 읽기가 없다(있으면 test/cli-command-table.ts를 늘린다)', () => {
  assert.deepEqual(cliCommandTable().unresolved, []);
});

test('코드 표 읽개: 옵션 자루를 지역 변수 · 매개변수 · 구조 분해로 받아 읽어도 옵션을 얻고, 셈할 수 없는 쓰임은 unresolved로 알린다', () => {
  // 작은 본보기 명령줄(임시 폴더)을 읽게 한다 — 읽개가 놓치면 실제 src/cli에서도 명세 빠짐을 못 잡는다.
  const dir = mkdtempSync(join(tmpdir(), 'iris-cli-table-'));
  try {
    writeFileSync(join(dir, 'main.ts'), `
interface Args { _: string[]; flags: Record<string, string | boolean | string[]> }
type Bag = Record<string, string | boolean | string[]>;
function str(a: Args, k: string): string | undefined { const v = a.flags[k]; return typeof v === 'string' ? v : undefined; }
function pick(bag: Bag): unknown { return bag.kappa; }
function shaped({ lambda }: Bag): unknown { return lambda; }
function fooCmd(a: Args): void {
  const [sub] = a._.slice(1);
  const f = a.flags;
  const { flags } = a;
  if (sub === 'x') {
    const g = f;
    const { gamma, 'delta-e': d } = a.flags;
    console.log(f.alpha, f['beta'], g.epsilon, gamma, d);
  }
  if (sub === 'y') console.log(flags.zeta, str(a, 'eta'), pick(flags), shaped(f));
  if (sub === 'z') console.log(Object.keys(f), { ...flags });
  const { ...rest } = a.flags;
  console.log(rest);
}
export function main(argv: string[]): void {
  const a: Args = { _: argv, flags: {} };
  const cmd = a._[0];
  if (cmd === 'foo') fooCmd(a);
}
`);
    const t = cliCommandTable(dir);
    const foo = t.commands.find((c) => c.name === 'foo')!;
    const sub = (n: string) => foo.subs.find((s) => s.name === n)?.options;
    assert.deepEqual(sub('x'), ['alpha', 'beta', 'delta-e', 'epsilon', 'gamma']);
    assert.deepEqual(sub('y'), ['eta', 'kappa', 'lambda', 'zeta']);
    // Object.keys(자루) · 펼치기(17줄), ...rest(18줄)와 그 rest를 밖 함수에 넘기기(19줄)는 어떤 이름을 읽는지 셈할 수 없다 — 알린다.
    assert.deepEqual(t.unresolved, ['main.ts:17', 'main.ts:18', 'main.ts:19']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('명세: 코드가 받는 명령(별칭 포함)과 cli.json의 명령이 양쪽으로 같다', () => {
  const spec = loadSpec();
  const code = cliCommandTable().commands;
  const inCode = new Set(names(code.map((c) => ({ name: c.name, aliases: c.aliases }))));
  const inSpec = new Set(names(spec.commands));
  const missing = diff(inCode, inSpec);
  const extra = diff(inSpec, inCode);
  assert.deepEqual({ missing, extra }, { missing: [], extra: [] }, `명세에 빠진 명령(missing) · 코드에 없는 명령(extra)\n빠짐: ${missing.join(', ')}\n남음: ${extra.join(', ')}`);
  // 별칭이 같은 명령에 묶였는지(코드의 한 분기 = 명세의 한 명령).
  for (const { code: c, spec: s } of pair(spec)) assert.deepEqual(names([s]).sort(), [c.name, ...c.aliases].sort(), `명령 ${c.name}의 이름 · 별칭이 코드와 다릅니다`);
});

test('명세: 명령마다 하위 명령(별칭 포함)과 기본 하위 명령이 코드와 양쪽으로 같다', () => {
  const problems: string[] = [];
  for (const { code, spec } of pair(loadSpec())) {
    const inCode = new Set(code.subs.map((s) => s.name));
    const inSpec = new Set(names(spec.subcommands ?? []));
    for (const m of diff(inCode, inSpec)) problems.push(`빠짐: ${code.name} ${m}`);
    for (const m of diff(inSpec, inCode)) problems.push(`남음: ${code.name} ${m}`);
    if ((code.defaultSub ?? undefined) !== spec.default_sub) problems.push(`${code.name}: 기본 하위 명령 코드 ${code.defaultSub ?? '없음'} · 명세 ${spec.default_sub ?? '없음'}`);
  }
  assert.deepEqual(problems, []);
});

test('명세: 명령 · 하위 명령마다 옵션이 코드가 읽는 옵션과 양쪽으로 같고, --json 출력 여부가 맞다', () => {
  const spec = loadSpec();
  const global = new Set(optNames(spec.global_options));
  const problems: string[] = [];
  const own = (xs: string[]) => new Set(xs.filter((x) => x !== 'json' && !global.has(x)));
  for (const { code, spec: c } of pair(spec)) {
    const wide = own(code.wide);
    const top = new Set(optNames(c.options));
    if (!code.subs.length) {
      for (const m of diff(wide, top)) problems.push(`빠짐: ${code.name} --${m}`);
      for (const m of diff(top, wide)) problems.push(`남음: ${code.name} --${m}`);
      if (c.json !== code.wide.includes('json')) problems.push(`${code.name}: json 코드 ${code.wide.includes('json')} · 명세 ${c.json}`);
      continue;
    }
    // 명령 수준의 옵션은 분기 밖에서 읽는 것만.
    for (const m of diff(top, wide)) problems.push(`남음: ${code.name} --${m} (명령 수준 옵션인데 코드는 하위 명령 분기 밖에서 읽지 않음)`);
    const usedSomewhere = new Set(top);
    for (const s of code.subs) {
      const sub = findSub(c, s.name);
      if (!sub) continue; // 하위 명령 시험이 알린다
      const mine = own(s.options);
      const declared = new Set(optNames(sub.options));
      declared.forEach((x) => usedSomewhere.add(x));
      // 코드가 그 분기에서 읽는 것은 모두 명세에(하위 명령 또는 명령 수준).
      for (const m of diff(mine, new Set([...declared, ...top]))) problems.push(`빠짐: ${code.name} ${s.name} --${m}`);
      // 명세의 것은 그 분기나 분기 밖에서 코드가 읽는 것.
      for (const m of diff(declared, new Set([...mine, ...wide]))) problems.push(`남음: ${code.name} ${s.name} --${m}`);
      const json = s.options.includes('json') || code.wide.includes('json');
      if (sub.json !== json) problems.push(`${code.name} ${s.name}: json 코드 ${json} · 명세 ${sub.json}`);
    }
    // 분기 밖에서 읽는 옵션은 명령 수준이나 어느 하위 명령에든 적혀 있어야 한다.
    for (const m of diff(wide, usedSomewhere)) problems.push(`빠짐: ${code.name} --${m} (하위 명령 분기 밖에서 읽음 — 명령 수준이나 쓰는 하위 명령에 적는다)`);
  }
  assert.deepEqual(problems, []);
});

test('명세: 공통 옵션은 main()이 명령 분기 밖에서 읽는 것과 --json · --help다', () => {
  const spec = loadSpec();
  const want = new Set([...cliCommandTable().mainLevel, 'json', 'help']);
  const got = new Set(optNames(spec.global_options));
  assert.deepEqual({ missing: diff(want, got), extra: diff(got, want) }, { missing: [], extra: [] });
});

/** 명세의 모든 (자리, 옵션). */
function allOptions(spec: any): { at: string; o: SpecOption }[] {
  const out: { at: string; o: SpecOption }[] = (spec.global_options ?? []).map((o: SpecOption) => ({ at: '공통', o }));
  for (const c of spec.commands as SpecCommand[]) {
    for (const o of c.options ?? []) out.push({ at: c.name, o });
    for (const s of c.subcommands ?? []) for (const o of s.options ?? []) out.push({ at: `${c.name} ${s.name}`, o });
  }
  return out;
}

test('명세: 옵션의 값 꼴이 parseArgs와 같다(bool = 값 없는 옵션, list = 여러 번 줄 수 있는 옵션)', () => {
  const problems: string[] = [];
  for (const { at, o } of allOptions(loadSpec())) {
    if (!TYPES.includes(o.type)) problems.push(`${at} --${o.name}: 모르는 형 ${o.type}`);
    const want = CLI_FLAG_KINDS.bool.has(o.name) ? 'bool' : CLI_FLAG_KINDS.multi.has(o.name) ? 'list' : null;
    if (want && o.type !== want) problems.push(`${at} --${o.name}: 형 ${o.type}, parseArgs는 ${want}`);
    if (!want && (o.type === 'bool' || o.type === 'list')) problems.push(`${at} --${o.name}: 형 ${o.type}인데 parseArgs는 값을 하나 받는 옵션으로 읽음`);
    if (typeof o.description !== 'string' || !o.description.trim()) problems.push(`${at} --${o.name}: description 없음`);
    if (o.type !== 'bool' && o.type !== 'list' && !o.value) problems.push(`${at} --${o.name}: 값 자리 표시(value) 없음`);
  }
  assert.deepEqual(problems, []);
});

test('명세: 숨은 옵션 표시가 도움말과 맞다(숨음 = 도움말에 --이름이 없음)', () => {
  const inHelp = (n: string) => new RegExp(`--${n.replace(/[-]/g, '\\-')}(?![a-z-])`).test(HELP);
  const problems: string[] = [];
  for (const { at, o } of allOptions(loadSpec())) {
    if (o.hidden && inHelp(o.name)) problems.push(`${at} --${o.name}: hidden인데 도움말에 있음`);
    if (!o.hidden && !inHelp(o.name)) problems.push(`${at} --${o.name}: 도움말에 없음 — hidden: true로 표시`);
  }
  assert.deepEqual(problems, []);
});

test('명세: 명령 · 하위 명령마다 요약 · 사용법 · 보기 · 이름표 · json 여부가 있고, 이름표 표시가 --as를 읽는지와 맞다', () => {
  const spec = loadSpec();
  const problems: string[] = [];
  const check = (at: string, s: SpecSub, opts: string[]) => {
    for (const k of ['summary', 'usage', 'example'] as const) if (typeof s[k] !== 'string' || !s[k].trim()) problems.push(`${at}: ${k} 없음`);
    if (typeof s.example === 'string' && !s.example.startsWith('iris ')) problems.push(`${at}: 보기가 iris 로 시작하지 않음`);
    if (typeof s.json !== 'boolean') problems.push(`${at}: json 없음`);
    if (!['user', 'note', 'none'].includes(s.actor)) problems.push(`${at}: actor는 user · note · none`);
    if ((s.actor === 'note') !== opts.includes('as')) problems.push(`${at}: actor ${s.actor}인데 --as ${opts.includes('as') ? '를 읽음' : '를 읽지 않음'}`);
    for (const group of s.exclusive ?? []) {
      if (!group.rule) problems.push(`${at}: exclusive에 rule 없음`);
      for (const n of group.options) if (!opts.includes(n)) problems.push(`${at}: exclusive의 --${n}가 옵션에 없음`);
    }
    for (const e of s.exit_codes ?? []) if (!Number.isInteger(e.code) || !e.when) problems.push(`${at}: exit_codes 꼴`);
  };
  for (const c of spec.commands as SpecCommand[]) {
    const top = optNames(c.options);
    if (c.subcommands?.length) {
      if (typeof c.summary !== 'string' || !c.summary.trim()) problems.push(`${c.name}: summary 없음`);
      for (const s of c.subcommands) check(`${c.name} ${s.name}`, s, [...top, ...optNames(s.options)]);
    } else check(c.name, c, top);
  }
  assert.ok(Array.isArray(spec.exit_codes) && spec.exit_codes.some((e: any) => e.code === 0) && spec.exit_codes.some((e: any) => e.code === 1), '공통 끝남 코드(0 · 1)가 없음');
  assert.deepEqual(problems, []);
});

const HANDLING = ['accepted', 'rejected', 'conditional'];
/** 명세의 모든 --on-behalf 자리: [명령, 하위 명령 | null, 옵션]. */
function onBehalfAt(spec: any): { cmd: string; sub: string | null; o: any }[] {
  const out: { cmd: string; sub: string | null; o: any }[] = [];
  for (const c of spec.commands as SpecCommand[]) {
    for (const o of c.options ?? []) if (o.name === 'on-behalf') out.push({ cmd: c.name, sub: null, o });
    for (const s of c.subcommands ?? []) for (const o of s.options ?? []) if (o.name === 'on-behalf') out.push({ cmd: c.name, sub: s.name, o });
  }
  return out;
}

test('명세: --on-behalf의 handling(받음 · 거절 · 조건부)이 있고, accepted는 코드가 { relay: true }로 이름표를 읽는 곳과 양쪽으로 같다', () => {
  const spec = loadSpec();
  const problems: string[] = [];
  const at = onBehalfAt(spec);
  assert.ok(at.length > 0, '명세에 --on-behalf가 없음');
  for (const { cmd, sub, o } of at) {
    const where = `${cmd}${sub ? ` ${sub}` : ''}`;
    if (!HANDLING.includes(o.handling)) problems.push(`${where} --on-behalf: handling은 ${HANDLING.join(' · ')}`);
    if (typeof o.handling_rule !== 'string' || !o.handling_rule.trim()) problems.push(`${where} --on-behalf: handling_rule 없음`);
    if ('rejected' in o) problems.push(`${where} --on-behalf: rejected 대신 handling으로 적는다`);
  }
  const accepted = new Set(at.filter((x) => x.o.handling === 'accepted').map((x) => `${x.cmd}${x.sub ? ` ${x.sub}` : ''}`));
  const relay = new Set<string>();
  for (const c of cliCommandTable().commands) {
    if (c.relay) relay.add(c.name);
    for (const s of c.subs) if (s.relay) relay.add(`${c.name} ${s.name}`);
  }
  assert.ok(relay.size > 0, '코드에서 { relay: true } 부르기를 찾지 못함 — test/cli-command-table.ts를 확인');
  problems.push(...diff(relay, accepted).map((x) => `${x}: 코드는 --on-behalf를 받는데 명세가 accepted가 아님`));
  problems.push(...diff(accepted, relay).map((x) => `${x}: 명세는 accepted인데 코드는 { relay: true }로 읽지 않음`));
  assert.deepEqual(problems, []);
});

// ── 실제 iris 명령으로 --on-behalf의 받음 · 거절 · 조건부 · 무시를 확인한다(임시 데이터 홈, 바깥 접속 없음).
const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
function iris(home: string, args: string[]) {
  const env: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', IRIS_TEST: '1' };
  delete env.IRIS_ACTOR;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', BIN, ...args, '--home', home], { encoding: 'utf8', env, input: '' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
const RELAY_ERR = '--on-behalf 는 확인 요청 처리(iris inbox resolve)에만 씁니다';
/** handling: rejected인 자리마다 돌려 볼 명령(이름표를 읽기 전에 다른 검사에 걸리지 않게 인자를 채웠다). 명세에 rejected가 늘면 여기도 는다. */
const REJECTED_RUNS: Record<string, string[]> = {
  'task add': ['task', 'add', '--project', 'demo', '제목', '--body', 'b'],
  'task edit': ['task', 'edit', 't_x', '--title', 'z'],
  'task ready': ['task', 'ready', 't_x', '--body', 'b'],
  'task say': ['task', 'say', 't_x', '말'],
  'task done': ['task', 'done', 't_x'],
  'task cancel': ['task', 'cancel', 't_x'],
  'task pause': ['task', 'pause', 't_x'],
  'task resume': ['task', 'resume', 't_x'],
  'task after': ['task', 'after', 't_x', 't_y'],
  'task retry': ['task', 'retry', 't_x'],
  'inbox dismiss': ['inbox', 'dismiss', 'i_x'],
  'inbox recommend': ['inbox', 'recommend', 'i_x', 'approve', '--why', 'x'],
  'yolo on': ['yolo', 'on'],
  'yolo off': ['yolo', 'off'],
  'deny add': ['deny', 'add', 'rm -rf *'],
  'deny rm': ['deny', 'rm', '1'],
  'deny site': ['deny', 'site', 'add', 'tracker.example'],
  'deny private': ['deny', 'private', 'off'],
  'queue pause': ['queue', 'pause'],
  'queue resume': ['queue', 'resume'],
  'mailbox trust': ['mailbox', 'trust', 'm_x'],
  'mailbox ack': ['mailbox', 'ack', 'm_x'],
  'mailbox forward': ['mailbox', 'forward', 'm_x'],
  'checkpoints prune': ['checkpoints', 'prune', 's_x', '--yes'],
  'backup create': ['backup', 'create'],
  'restore': ['restore', 'x.tar.gz', '--yes'],
  'update': ['update', '--from', 'x', '--check'],
  'skill curate': ['skill', 'curate', 'run', '--dry-run'],
  'skill pin': ['skill', 'pin', 'x'],
  'skill unpin': ['skill', 'unpin', 'x'],
  'skill archive': ['skill', 'archive', 'x'],
  'skill restore': ['skill', 'restore', 'x'],
  'webhook add': ['webhook', 'add', 'x', '--project', 'demo', '--scheme', 'github', '--title', 't'],
  'webhook rm': ['webhook', 'rm', 'x'],
  'webhook on': ['webhook', 'on', 'x'],
  'webhook off': ['webhook', 'off', 'x'],
  'webhook rotate': ['webhook', 'rotate', 'x'],
  'webhook test': ['webhook', 'test', 'x'],
};

test('실제 명령: handling rejected는 bad_args로 거절, conditional은 조건일 때만 거절, 명세에 없는 명령은 무시한다', () => {
  const spec = loadSpec();
  const home = mkdtempSync(join(tmpdir(), 'iris-spec-cli-'));
  try {
    const problems: string[] = [];
    const at = onBehalfAt(spec);
    const rejected = at.filter((x) => x.o.handling === 'rejected').map((x) => `${x.cmd}${x.sub ? ` ${x.sub}` : ''}`).sort();
    assert.deepEqual(rejected, Object.keys(REJECTED_RUNS).sort(), '명세의 rejected 자리와 이 시험이 돌리는 명령이 다름 — REJECTED_RUNS를 맞춘다');
    for (const [where, args] of Object.entries(REJECTED_RUNS)) {
      const r = iris(home, [...args, '--on-behalf', '사용자 말']);
      if (r.code === 0 || !r.out.includes(RELAY_ERR)) problems.push(`${where}: 거절되지 않음 (끝남 ${r.code}) ${r.out.slice(0, 200)}`);
    }
    // conditional: settings는 --inbox-owner와 함께일 때만, chat은 --yolo와 함께일 때만 거절.
    const conditional = at.filter((x) => x.o.handling === 'conditional').map((x) => x.cmd).sort();
    assert.deepEqual(conditional, ['chat', 'settings'], '명세의 conditional 자리가 바뀜 — 이 시험을 맞춘다');
    const s1 = iris(home, ['settings', '--on-behalf', '사용자 말']);
    if (s1.code !== 0 || s1.out.includes(RELAY_ERR)) problems.push(`settings(--inbox-owner 없음): 무시되지 않음 (끝남 ${s1.code}) ${s1.out.slice(0, 200)}`);
    const s2 = iris(home, ['settings', '--inbox-owner', 'plan_decision=user', '--on-behalf', '사용자 말']);
    if (s2.code === 0 || !s2.out.includes(RELAY_ERR)) problems.push(`settings --inbox-owner: 거절되지 않음 (끝남 ${s2.code}) ${s2.out.slice(0, 200)}`);
    const c2 = iris(home, ['chat', '--yolo', '--on-behalf', '사용자 말']);
    if (c2.code === 0 || !c2.out.includes(RELAY_ERR)) problems.push(`chat --yolo: 거절되지 않음 (끝남 ${c2.code}) ${c2.out.slice(0, 200)}`);
    // 명세에 --on-behalf가 없는 명령: 읽지 않으므로 오류 없이 무시.
    const t = iris(home, ['task', 'list', '--on-behalf', '사용자 말']);
    if (t.code !== 0 || t.out.includes(RELAY_ERR)) problems.push(`task list: 무시되지 않음 (끝남 ${t.code}) ${t.out.slice(0, 200)}`);
    assert.deepEqual(problems, []);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('명세: IP 주소를 적지 않는다(루프백도 글로 적는다)', () => {
  const text = readFileSync(SPEC, 'utf8');
  const v4 = [...text.matchAll(/(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.])/g)].map((m) => m[0]);
  const v6 = [...text.matchAll(/(?<![\w:])(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}(?![\w:])/g)].map((m) => m[0]).filter((x) => /[0-9A-Fa-f]/.test(x));
  assert.deepEqual({ v4, v6 }, { v4: [], v6: [] });
});

test('명세: 접속 주소 · 메일 주소 · 토큰 값을 적지 않는다(보기의 주소는 http://localhost:4747)', () => {
  const text = readFileSync(SPEC, 'utf8');
  const urls = [...text.matchAll(/https?:\/\/[^\s"'<>)]+/g)].map((m) => m[0]).filter((u) => !u.startsWith('http://localhost:4747'));
  assert.deepEqual(urls, [], '보기의 주소는 http://localhost:4747만');
  const mails = [...text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)].map((m) => m[0]).filter((m) => !/@example\.(com|org)$/.test(m));
  assert.deepEqual(mails, [], '메일 주소는 …@example.com만');
});
