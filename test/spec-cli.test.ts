// CLI 명세(docs/spec/cli.json)가 iris 명령줄이 실제로 받는 명령 · 하위 명령 · 옵션과 어긋나지 않는지 본다.
// 목록은 도움말 글을 긁지 않고 코드에서 얻는다(test/cli-command-table.ts — src/cli/*.ts를 TypeScript 컴파일러로 읽는다).
// 옵션 값의 꼴(bool · list)은 parseArgs가 쓰는 표(CLI_FLAG_KINDS)와 맞춘다. 뜻 · 기본값 · 보기 · 위치 인자는 손으로 맞춘 것이다.
// 이 시험은 CLI를 실행하지 않는다 — 데이터 홈(~/.iris)도 바깥 접속도 쓰지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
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

test('명세: 접속 주소 · 메일 주소 · 토큰 값을 적지 않는다(보기의 주소는 http://localhost:4747)', () => {
  const text = readFileSync(SPEC, 'utf8');
  const urls = [...text.matchAll(/https?:\/\/[^\s"'<>)]+/g)].map((m) => m[0]).filter((u) => !u.startsWith('http://localhost:4747'));
  assert.deepEqual(urls, [], '보기의 주소는 http://localhost:4747만');
  const mails = [...text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)].map((m) => m[0]).filter((m) => !/@example\.(com|org)$/.test(m));
  assert.deepEqual(mails, [], '메일 주소는 …@example.com만');
});
