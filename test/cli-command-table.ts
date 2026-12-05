// iris 명령줄이 실제로 받는 명령 · 하위 명령 · 옵션을 코드에서 얻는다(도움말 글을 긁지 않는다).
//
// 명령줄에는 선언된 옵션 표가 없다 — parseArgs는 아무 --이름이나 받고, 옵션은 각 명령 함수가 읽는다.
// 그래서 src/cli/*.ts를 TypeScript 컴파일러(이미 있는 개발 의존성)로 읽어, 동작은 건드리지 않고 아래를 모은다.
//  - 명령: main()의 `cmd === '…'` 분기. 한 if에 여럿이면 첫째가 이름, 나머지가 별칭.
//  - 하위 명령: 그 분기가 부르는 함수 가운데 `sub`(`X._.slice(1)`의 첫째 · `X._[1]`)를 가진 함수의 `sub === '…'` · `sub !== '…'` 비교.
//    `!sub`와 같은 if에 있는 첫 이름 · `X._[1] ?? '…'`가 기본 하위 명령이다.
//  - 옵션: 옵션 자루(형이 Record<string, string | boolean | string[]>인 식 — `X.flags`든, 그것을 받은 지역 변수 ·
//    매개변수 · `const { flags } = a`의 flags든)를 읽는 곳 — `자루.이름`, `자루['이름']`, `const { 이름 } = 자루`, 그리고 key를 매개변수로 받아 자루를 읽는 도우미(str · list · num · nullable · flag …, 자동으로 찾음)를
//    글자 그대로의 이름으로 부르는 곳. `for (const k of ['imap', …])` · `ARR.find((k) => …)`처럼 상수 배열에서 오는 이름과 그 이름을 낀 템플릿 글도 푼다.
//    읽는 곳이 어느 하위 명령의 `if (sub === …)` 안에 있으면(부른 함수 안의 읽기는 부른 자리 기준) 그 하위 명령의 옵션, 밖이면 명령 전체(wide)의 옵션이다.
//  - `.out(…)` 부르기와 `out(a, …)`는 --json을 읽는다(출력 도우미).
// 풀지 못한 이름(상수로 셈할 수 없는 key)과, 자루를 위의 꼴 밖으로 쓰는 곳(Object.keys(자루) · 펼치기 · src/cli 밖 함수에 넘기기 ·
// `...rest` 등 — 어떤 이름을 읽는지 셈할 수 없다)은 unresolved로 돌려준다 — 시험이 떨어져서 이 파일을 늘리게 한다(조용히 빠뜨리지 않는다).
import ts from 'typescript';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface CodeSub {
  name: string;
  options: string[];
  /** 이 하위 명령이 처리자 이름표를 `{ relay: true }`로 읽는가(= --on-behalf를 받는다, main.ts noteActor). */
  relay: boolean;
}
export interface CodeCommand {
  name: string;
  aliases: string[];
  /** 하위 명령 분기 밖에서 읽는 옵션(그 명령의 모든 하위 명령에 걸린다). */
  wide: string[];
  subs: CodeSub[];
  defaultSub: string | null;
  /** 하위 명령 분기 밖(또는 하위 명령 없는 명령)에서 `{ relay: true }`로 이름표를 읽는가. */
  relay: boolean;
}
export interface CodeTable {
  /** main()에서 명령 분기 밖에서 읽는 옵션(--home 등). */
  mainLevel: string[];
  commands: CodeCommand[];
  /** 명령에서 닿는 곳인데 이름을 상수로 셈하지 못한 읽기(파일:줄). */
  unresolved: string[];
}

const DEFAULT_DIR = resolve(import.meta.dirname, '..', 'src', 'cli');

type Fn = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression | ts.MethodDeclaration;
const isFn = (n: ts.Node): n is Fn => ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isMethodDeclaration(n);

/** key 식을 셈한 값: 상수 이름들, 또는 둘러싼 함수의 몇째 매개변수, 또는 풀지 못함. */
type KeyVal = { consts: string[] } | { param: number; fn: Fn } | null;

/** 한 번 셈한 표를 시험 파일 안에서 다시 쓴다(프로그램을 만드는 데 몇 초 걸린다). */
const cache = new Map<string, CodeTable>();

/** dir: 읽을 폴더(기본 src/cli). 시험이 작은 본보기 폴더로 이 읽개 자체를 시험할 때만 바꾼다. */
export function cliCommandTable(dir: string = DEFAULT_DIR): CodeTable {
  const hit = cache.get(dir);
  if (hit) return hit;
  const CLI_DIR = dir;
  const files = readdirSync(CLI_DIR).filter((f) => f.endsWith('.ts')).map((f) => join(CLI_DIR, f));
  const program = ts.createProgram(files, {
    target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
    allowImportingTsExtensions: true, noEmit: true, strict: true, skipLibCheck: true, types: ['node'],
  });
  const checker = program.getTypeChecker();
  const cliFiles = new Set(files.map((f) => resolve(f)));
  const inCli = (n: ts.Node) => cliFiles.has(resolve(n.getSourceFile().fileName));
  const where = (n: ts.Node) => {
    const sf = n.getSourceFile();
    return `${sf.fileName.slice(CLI_DIR.length + 1)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
  };

  const declOf = (id: ts.Node): ts.Declaration | undefined => {
    let s = checker.getSymbolAtLocation(id);
    if (s && s.flags & ts.SymbolFlags.Alias) s = checker.getAliasedSymbol(s);
    return s?.valueDeclaration ?? s?.declarations?.[0];
  };
  /** 부르는 식이 가리키는 src/cli 안의 함수. */
  const calleeFn = (call: ts.CallExpression): Fn | undefined => {
    const e = call.expression;
    if (!ts.isIdentifier(e)) return undefined;
    const d = declOf(e);
    if (!d || !inCli(d)) return undefined;
    if (ts.isFunctionDeclaration(d)) return d;
    if (ts.isVariableDeclaration(d) && d.initializer && isFn(d.initializer)) return d.initializer;
    return undefined;
  };
  /** 형이 옵션 자루(Record<string, string | boolean | string[]>)인가. (작업의 d.flags 같은 것은 any라 빠진다) */
  const isBagType = (t: ts.Type): boolean => {
    if (t.flags & ts.TypeFlags.Any || t.getProperties().length) return false;
    const idx = checker.getIndexInfoOfType(t, ts.IndexKind.String);
    if (!idx) return false;
    const parts = (idx.type.isUnion() ? idx.type.types : [idx.type]).map((x) => checker.typeToString(x)).sort();
    return parts.join('|') === ['boolean', 'string', 'string[]'].sort().join('|') || parts.join('|') === ['false', 'string', 'string[]', 'true'].sort().join('|');
  };
  /** 옵션 자루를 가리키는 식인가: `X.flags` · 자루를 받은 지역 변수 · 매개변수(선언하는 이름 자리 · `X.이름`의 이름 자리는 빼고). */
  const isBag = (e: ts.Node): e is ts.Expression => {
    if (!ts.isIdentifier(e) && !ts.isPropertyAccessExpression(e)) return false;
    const p = e.parent;
    if (ts.isIdentifier(e) && p && (p as { name?: ts.Node }).name === e) return false; // 선언 · 속성 이름 자리
    if (p && (ts.isQualifiedName(p) || ts.isTypeReferenceNode(p) || ts.isTypeQueryNode(p) || ts.isExpressionWithTypeArguments(p))) return false; // 형 자리
    return isBagType(checker.getTypeAtLocation(e));
  };
  const enclosingFn = (n: ts.Node): Fn | undefined => {
    for (let p = n.parent; p; p = p.parent) if (isFn(p)) return p;
    return undefined;
  };

  const strArray = (e: ts.Expression | undefined): string[] | null => {
    if (!e) return null;
    while (ts.isAsExpression(e) || ts.isParenthesizedExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
    if (ts.isArrayLiteralExpression(e)) {
      const out: string[] = [];
      for (const el of e.elements) {
        if (!ts.isStringLiteralLike(el)) return null;
        out.push(el.text);
      }
      return out;
    }
    if (ts.isIdentifier(e)) {
      const d = declOf(e);
      if (d && ts.isVariableDeclaration(d) && d.parent.flags & ts.NodeFlags.Const) return strArray(d.initializer);
    }
    return null;
  };

  /** 상수 객체 글(`const T = { a: …, 'b-c': … }`)의 열쇠들. */
  const objKeys = (e: ts.Expression): string[] | null => {
    if (!ts.isIdentifier(e)) return null;
    const d = declOf(e);
    if (!d || !ts.isVariableDeclaration(d) || !(d.parent.flags & ts.NodeFlags.Const) || !d.initializer || !ts.isObjectLiteralExpression(d.initializer)) return null;
    const keys: string[] = [];
    for (const p of d.initializer.properties) {
      if (!ts.isPropertyAssignment(p) || !(ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name))) return null;
      keys.push(p.name.text);
    }
    return keys;
  };

  const evalKey = (e: ts.Expression): KeyVal => {
    while (ts.isAsExpression(e) || ts.isParenthesizedExpression(e)) e = e.expression;
    if (ts.isStringLiteralLike(e)) return { consts: [e.text] };
    if (ts.isTemplateExpression(e)) {
      let acc = [e.head.text];
      for (const span of e.templateSpans) {
        const v = evalKey(span.expression);
        if (!v || !('consts' in v)) return null;
        acc = acc.flatMap((a) => v.consts.map((c) => a + c + span.literal.text));
      }
      return { consts: acc };
    }
    if (ts.isIdentifier(e)) {
      const d = declOf(e);
      if (!d) return null;
      if (ts.isParameter(d) && isFn(d.parent)) {
        const fn = d.parent;
        // ARR.find((k) => …) · some · filter · map · forEach: 상수 배열에서 온다.
        const call = fn.parent;
        if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) {
          if (ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression) && fn.parameters[0] === d) {
            const arr = strArray(call.expression.expression);
            if (arr) return { consts: arr };
          }
        }
        return { param: fn.parameters.indexOf(d), fn };
      }
      if (ts.isVariableDeclaration(d)) {
        const list = d.parent;
        if (ts.isVariableDeclarationList(list) && ts.isForOfStatement(list.parent)) {
          const arr = strArray(list.parent.expression);
          return arr ? { consts: arr } : null;
        }
        if (list.flags & ts.NodeFlags.Const && d.initializer && ts.isStringLiteralLike(d.initializer)) return { consts: [d.initializer.text] };
      }
    }
    return null;
  };

  // 모든 src/cli 파일의 노드를 한 번 훑는다.
  const allNodes: ts.Node[] = [];
  for (const sf of program.getSourceFiles()) {
    if (!cliFiles.has(resolve(sf.fileName))) continue;
    const walk = (n: ts.Node) => {
      allNodes.push(n);
      ts.forEachChild(n, walk);
    };
    walk(sf);
  }
  const isWrite = (n: ts.Node) => ts.isBinaryExpression(n.parent) && n.parent.left === n && n.parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment;

  // 도우미 찾기: 함수 F가 몇째 매개변수를 key로 써서 자루를 읽는가(고정점).
  const readers = new Map<Fn, Set<number>>();
  const addReader = (fn: Fn, i: number) => {
    const s = readers.get(fn) ?? new Set<number>();
    if (s.has(i)) return false;
    s.add(i);
    readers.set(fn, s);
    return true;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const n of allNodes) {
      if (ts.isElementAccessExpression(n) && isBag(n.expression) && !isWrite(n)) {
        const v = evalKey(n.argumentExpression);
        if (v && 'param' in v) changed = addReader(v.fn, v.param) || changed;
      } else if (ts.isCallExpression(n)) {
        const g = calleeFn(n);
        const pos = g && readers.get(g);
        if (!pos) continue;
        for (const p of pos) {
          const arg = n.arguments[p];
          const v = arg && evalKey(arg);
          if (v && 'param' in v) changed = addReader(v.fn, v.param) || changed;
        }
      }
    }
  }

  /** 노드 하나가 바로 하는 읽기(부른 함수 안은 빼고): 이름들, 또는 풀지 못함. 매개변수 key는 도우미 안이라 여기서 세지 않는다. */
  const directRead = (n: ts.Node): { names: string[]; unresolved?: string } | undefined => {
    if (ts.isPropertyAccessExpression(n) && isBag(n.expression) && !isWrite(n)) return { names: [n.name.text] };
    if (ts.isElementAccessExpression(n) && isBag(n.expression) && !isWrite(n)) {
      const v = evalKey(n.argumentExpression);
      if (v && 'consts' in v) return { names: v.consts };
      if (v && 'param' in v) return undefined;
      return { names: [], unresolved: where(n) };
    }
    // `const { 이름, 'a-b': x } = 자루` · 매개변수 `({ 이름 }: 자루형)`.
    if (ts.isObjectBindingPattern(n) && isBagType(checker.getTypeAtLocation(n))) {
      const names: string[] = [];
      for (const el of n.elements) {
        const key = el.propertyName ?? el.name;
        if (el.dotDotDotToken || !(ts.isIdentifier(key) || ts.isStringLiteralLike(key))) return { names, unresolved: where(n) };
        names.push(key.text);
      }
      return { names };
    }
    // 자루가 위 꼴(이름 읽기 · 지역 변수에 받기 · src/cli 함수에 넘기기) 밖으로 쓰이면 어떤 이름을 읽는지 셈할 수 없다.
    if (isBag(n)) {
      const p = n.parent;
      const ok =
        ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === n) ||
        (ts.isVariableDeclaration(p) && p.initializer === n) ||
        (ts.isCallExpression(p) && p.arguments.includes(n) && calleeFn(p) !== undefined) ||
        // `typeof 자루` · `if (자루)` 같은 것은 이름을 읽지 않는다.
        ts.isTypeOfExpression(p) || ts.isTypeQueryNode(p);
      if (!ok) return { names: [], unresolved: where(n) };
    }
    if (ts.isCallExpression(n)) {
      if (ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'out') return { names: ['json'] };
      const g = calleeFn(n);
      const pos = g && readers.get(g);
      if (!pos) return undefined;
      const names: string[] = [];
      for (const p of pos) {
        const arg = n.arguments[p];
        if (!arg) continue;
        const v = evalKey(arg);
        if (v && 'consts' in v) names.push(...v.consts);
        else if (!(v && 'param' in v)) return { names, unresolved: where(n) };
      }
      return { names };
    }
    return undefined;
  };

  type Reads = { names: Set<string>; unresolved: Set<string> };
  const fnReads = new Map<Fn, Reads>();
  const merge = (into: Reads, from: Reads) => {
    for (const x of from.names) into.names.add(x);
    for (const x of from.unresolved) into.unresolved.add(x);
  };
  /** 노드 아래(안에 정의된 함수 포함)의 읽기 + 거기서 부르는 src/cli 함수의 읽기(따라가며). */
  const readsIn = (root: ts.Node, skip?: (n: ts.Node) => boolean, noFollow?: Fn): Reads => {
    const r: Reads = { names: new Set(), unresolved: new Set() };
    const walk = (n: ts.Node) => {
      if (skip?.(n)) return;
      const d = directRead(n);
      if (d) {
        d.names.forEach((x) => r.names.add(x));
        if (d.unresolved) r.unresolved.add(d.unresolved);
      }
      if (ts.isCallExpression(n)) {
        const g = calleeFn(n);
        if (g && g !== noFollow) merge(r, readsOfFn(g));
      }
      ts.forEachChild(n, walk);
    };
    walk(root);
    return r;
  };
  const readsOfFn = (fn: Fn): Reads => {
    const hit = fnReads.get(fn);
    if (hit) return hit;
    const r: Reads = { names: new Set(), unresolved: new Set() };
    fnReads.set(fn, r); // 되부르기를 끊는다
    for (const p of fn.parameters) merge(r, readsIn(p)); // ({ 이름 }: 자루형) 같은 매개변수 구조 분해
    if (fn.body) merge(r, readsIn(fn.body));
    return r;
  };

  /** `f(…, { relay: true })` — 처리자 이름표를 --on-behalf를 받으며 읽는 부르기(main.ts noteActor). */
  const isRelayCall = (n: ts.Node): boolean =>
    ts.isCallExpression(n) && n.arguments.some((x) => ts.isObjectLiteralExpression(x) && x.properties.some((p) => ts.isPropertyAssignment(p) && p.name.getText() === 'relay' && p.initializer.kind === ts.SyntaxKind.TrueKeyword));
  /** 노드 아래(부르는 src/cli 함수 안까지, noFollow는 빼고)에 relay 부르기가 있는가. */
  const hasRelayCall = (root: ts.Node, noFollow?: Fn, seen = new Set<Fn>()): boolean => {
    let hit = false;
    const walk = (n: ts.Node) => {
      if (hit) return;
      if (isRelayCall(n)) hit = true;
      else if (ts.isCallExpression(n)) {
        const g = calleeFn(n);
        if (g && g !== noFollow && !seen.has(g) && g.body) {
          seen.add(g);
          if (hasRelayCall(g.body, noFollow, seen)) hit = true;
        }
      }
      ts.forEachChild(n, walk);
    };
    walk(root);
    return hit;
  };

  /** 식 안의 `<이름> === '…'`(ops에 든 연산자) 비교의 글자들. */
  const comparisons = (e: ts.Node, varName: (id: ts.Identifier) => boolean, ops: ts.SyntaxKind[]): string[] => {
    const out: string[] = [];
    const walk = (n: ts.Node) => {
      if (ts.isBinaryExpression(n) && ops.includes(n.operatorToken.kind)) {
        const [l, r] = [n.left, n.right];
        if (ts.isIdentifier(l) && varName(l) && ts.isStringLiteralLike(r)) out.push(r.text);
        if (ts.isIdentifier(r) && varName(r) && ts.isStringLiteralLike(l)) out.push(l.text);
      }
      // `TABLE[sub]`(상수 객체의 열쇠로 가르기, 예: todo의 done · reopen · drop)과 `[…].includes(sub)`도 같은 비교로 본다.
      if (ops.includes(ts.SyntaxKind.EqualsEqualsEqualsToken)) {
        if (ts.isElementAccessExpression(n) && ts.isIdentifier(n.argumentExpression) && varName(n.argumentExpression)) out.push(...(objKeys(n.expression) ?? []));
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'includes') {
          const arg = n.arguments[0];
          if (arg && ts.isIdentifier(arg) && varName(arg)) out.push(...(strArray(n.expression.expression) ?? []));
        }
      }
      if (ts.isSwitchStatement(n) && ts.isIdentifier(n.expression) && varName(n.expression)) throw new Error(`${where(n)}: switch로 가르는 명령은 아직 읽지 못합니다 — test/cli-command-table.ts를 늘리세요`);
      if (!isFn(n)) ts.forEachChild(n, walk);
    };
    walk(e);
    return out;
  };
  const hasNot = (e: ts.Node, varName: (id: ts.Identifier) => boolean): boolean => {
    let hit = false;
    const walk = (n: ts.Node) => {
      if (ts.isPrefixUnaryExpression(n) && n.operator === ts.SyntaxKind.ExclamationToken && ts.isIdentifier(n.operand) && varName(n.operand)) hit = true;
      ts.forEachChild(n, walk);
    };
    walk(e);
    return hit;
  };

  // ── 명령: main()
  const mainFile = program.getSourceFile(join(CLI_DIR, 'main.ts'))!;
  let mainFn: ts.FunctionDeclaration | undefined;
  ts.forEachChild(mainFile, (n) => {
    if (ts.isFunctionDeclaration(n) && n.name?.text === 'main') mainFn = n;
  });
  if (!mainFn?.body) throw new Error('src/cli/main.ts에 main()이 없습니다');
  const isCmd = (id: ts.Identifier) => id.text === 'cmd';
  const cmdIfs: { names: string[]; node: ts.IfStatement }[] = [];
  const findIfs = (n: ts.Node) => {
    if (ts.isIfStatement(n)) {
      const names = comparisons(n.expression, isCmd, [ts.SyntaxKind.EqualsEqualsEqualsToken]);
      if (names.length) cmdIfs.push({ names, node: n });
    }
    if (!isFn(n)) ts.forEachChild(n, findIfs);
  };
  findIfs(mainFn.body);
  const covered = new Set<ts.Node>(cmdIfs.flatMap((c) => [c.node.expression, c.node.thenStatement]));
  const mainReads = readsIn(mainFn.body, (n) => covered.has(n));

  const unresolved = new Set<string>();
  const commands: CodeCommand[] = [];
  for (const { names, node } of cmdIfs) {
    const branch = readsIn(node.expression);
    merge(branch, readsIn(node.thenStatement));
    // 분기 안에서 부르는 함수 가운데 `sub`를 가진 것.
    const called: Fn[] = [];
    const collect = (n: ts.Node) => {
      if (ts.isCallExpression(n)) {
        const g = calleeFn(n);
        if (g && !called.includes(g)) called.push(g);
      }
      ts.forEachChild(n, collect);
    };
    collect(node.thenStatement);
    let handler: Fn | undefined;
    let subDecl: ts.Declaration | undefined;
    let defaultSub: string | null = null;
    for (const g of called) {
      if (!g.body) continue;
      const scan = (n: ts.Node) => {
        if (subDecl) return;
        if (ts.isVariableDeclaration(n) && n.parent.parent && enclosingFn(n) === g) {
          const init = n.initializer?.getText() ?? '';
          if (ts.isArrayBindingPattern(n.name) && /\._\.slice\(1\)$/.test(init)) {
            const first = n.name.elements[0];
            if (first && ts.isBindingElement(first) && ts.isIdentifier(first.name) && first.name.text === 'sub') subDecl = first;
          } else if (ts.isIdentifier(n.name) && n.name.text === 'sub' && /\._\[1\]/.test(init)) {
            subDecl = n;
            const m = /\?\?\s*'([^']+)'/.exec(init);
            if (m) defaultSub = m[1]!;
          }
        }
        if (!isFn(n) || n === g) ts.forEachChild(n, scan);
      };
      scan(g);
      if (subDecl) {
        handler = g;
        break;
      }
    }
    const subs = new Map<string, Reads>();
    let wide: Reads = { names: new Set(), unresolved: new Set() };
    /** `{ relay: true }`로 부른 자리가 붙은 하위 명령(없으면 '*' = 명령 전체). */
    const relayAt = new Set<string>();
    if (handler && subDecl) {
      const isSub = (id: ts.Identifier) => declOf(id) === subDecl;
      const both = [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken];
      for (const s of comparisons(handler.body!, isSub, both)) if (!subs.has(s)) subs.set(s, { names: new Set(), unresolved: new Set() });
      // 기본 하위 명령: `!sub`와 같은 if에 있는 첫 이름.
      const findDefault = (n: ts.Node) => {
        if (ts.isIfStatement(n) && hasNot(n.expression, isSub)) {
          const eq = comparisons(n.expression, isSub, [ts.SyntaxKind.EqualsEqualsEqualsToken]);
          if (eq.length && !defaultSub) defaultSub = eq[0]!;
        }
        if (!isFn(n)) ts.forEachChild(n, findDefault);
      };
      findDefault(handler.body!);
      // 읽는 자리마다 가장 안쪽의 `if (sub === …)`를 찾아 그 하위 명령에 붙인다.
      const subsOf = (n: ts.Node): string[] | null => {
        let child = n;
        for (let p = n.parent; p && p !== handler; child = p, p = p.parent) {
          if (ts.isIfStatement(p) && (child === p.expression || child === p.thenStatement)) {
            const eq = comparisons(p.expression, isSub, [ts.SyntaxKind.EqualsEqualsEqualsToken]);
            if (eq.length) return eq;
          }
        }
        return null;
      };
      const put = (n: ts.Node, r: Reads) => {
        const target = subsOf(n);
        const g = ts.isCallExpression(n) ? calleeFn(n) : undefined;
        if (isRelayCall(n) || (g?.body && hasRelayCall(g.body))) (target ?? ['*']).forEach((x) => relayAt.add(x));
        if (!target) merge(wide, r);
        else for (const s of target) merge(subs.get(s)!, r);
      };
      const walk = (n: ts.Node) => {
        const d = directRead(n);
        if (d) put(n, { names: new Set(d.names), unresolved: new Set(d.unresolved ? [d.unresolved] : []) });
        if (ts.isCallExpression(n)) {
          const g = calleeFn(n);
          if (g) put(n, readsOfFn(g));
        }
        ts.forEachChild(n, walk);
      };
      walk(handler.body!);
      // 분기에서 처리 함수 말고 읽은 것(main 쪽의 noteActor · 처리 함수에 넘기는 인자 등)도 명령 전체에 붙인다.
      const rest = readsIn(node.thenStatement, undefined, handler);
      merge(rest, readsIn(node.expression));
      merge(wide, rest);
      if (hasRelayCall(node.thenStatement, handler)) relayAt.add('*');
    } else {
      wide = branch;
      if (hasRelayCall(node.thenStatement) || hasRelayCall(node.expression)) relayAt.add('*');
    }
    for (const r of [wide, ...subs.values()]) r.unresolved.forEach((u) => unresolved.add(u));
    const sorted = (s: Set<string>) => [...s].sort();
    commands.push({
      name: names[0]!, aliases: names.slice(1), wide: sorted(wide.names), defaultSub, relay: relayAt.has('*'),
      subs: [...subs].map(([name, r]) => ({ name, options: sorted(r.names), relay: relayAt.has(name) })),
    });
  }
  const table: CodeTable = { mainLevel: [...mainReads.names].sort(), commands, unresolved: [...unresolved].sort() };
  cache.set(dir, table);
  return table;
}
