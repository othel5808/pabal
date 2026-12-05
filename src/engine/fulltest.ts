// 작업자가 한 실행 안에서 전체 검증 시험을 몇 번 돌렸는지 실행 로그로 센다(재는 장치 — 작업자를 막지 않는다).
// 시스템 검증(엔진이 직접 돌리는 검증 명령)은 작업자 로그에 없으므로 세지 않는다.
// 기준은 프로젝트의 검증 명령이다: 각 명령을 &&·||·; 로 나눈 조각 가운데 준비 명령(ln · cd · export …)과
// 타입 검사 · 빌드 · 린트를 뺀 것(예: `ln … && npm test`의 `npm test`, `make check`). 명령 이름에 "test"가 없어도 된다.
// 시험 파일 하나를 돌리는 명령(`node --test test/x.test.ts`, `npm test -- x`)은 검증 조각과 같지 않으므로 세지 않는다.

const SEP = /&&|\|\||;|\n/;

/** 검증 명령 앞에 붙는 준비 명령(전체 시험이 아니다). */
const SETUP = new Set(['ln', 'cd', 'pushd', 'export', 'set', 'unset', 'source', '.', 'mkdir', 'cp', 'mv', 'rm', 'touch', 'echo', 'true', 'false', ':']);
/** 세지 않는 검증 조각: 타입 검사 · 빌드 · 린트 · 서식. */
const EXCLUDED = /(?:^|[\s:/-])(?:type-?check|tsc|build|lint|fmt|format|prettier|eslint)(?:$|[\s:])/i;

function norm(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** 프로젝트 검증 명령에서 전체 시험에 해당하는 조각들. */
export function fullTestCommands(verify: string[]): string[] {
  const out = new Set<string>();
  for (const cmd of verify) for (const part of cmd.split(SEP)) {
    const p = norm(part);
    if (p && !SETUP.has(p.split(' ')[0]!) && !EXCLUDED.test(p)) out.add(p);
  }
  return [...out];
}

/** codex가 감싸 내는 `/bin/zsh -lc '…'`를 벗긴다. */
function unwrapShell(cmd: string): string {
  const m = /^\S*\b(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(cmd.trim());
  return m ? m[2]! : cmd;
}

const NATIVE_BASH = /^ {2}⏺ (?:백그라운드 실행 )?\$ (.+)$/;

/** 실행 로그(CLI가 낸 JSON 줄 · native 작업자의 도구 시작 줄)에서 작업자가 돌린 셸 명령들. 같은 도구 호출이 여러 줄에 실려도 한 번만 센다. */
export function logCommands(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (id: unknown, cmd: unknown) => {
    if (typeof cmd !== 'string' || !cmd.trim()) return;
    if (id != null && id !== '') {
      const key = String(id);
      if (seen.has(key)) return;
      seen.add(key);
    }
    out.push(cmd);
  };
  for (const line of text.split('\n')) {
    // native 작업자: 일반 글 로그의 도구 시작 줄(`  ⏺ $ 명령`, 엔진 runners/native.ts). 도구 결과 안의 줄은 더 들여 써져 걸리지 않는다.
    const nat = NATIVE_BASH.exec(line);
    if (nat) {
      add(null, nat[1]);
      continue;
    }
    if (!line.startsWith('{')) continue;
    let ev: any;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    // Claude Code: 도구 호출(Bash)
    if (ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
      for (const c of ev.message.content) if (c?.type === 'tool_use' && c.name === 'Bash') add(`claude:${c.id ?? ''}`, c.input?.command);
      continue;
    }
    // Codex CLI: 끝난 명령 실행만(시작 알림은 같은 명령이다)
    if (ev.type === 'item.completed' && ev.item?.type === 'command_execution') {
      add(`codex:${ev.item.id ?? ''}`, typeof ev.item.command === 'string' ? unwrapShell(ev.item.command) : null);
      continue;
    }
    // Antigravity CLI: 도구 단계가 시작될 때(같은 단계 번호는 한 번)
    const su = ev.step_update;
    if (su?.step_type === 'tool' && su.state === 'ACTIVE') {
      const cmd = su.tool_info?.parameters?.command ?? su.tool_info?.parameters?.CommandLine;
      add(su.step_index != null ? `agy:${su.step_index}` : null, cmd);
    }
  }
  return out;
}

/** 명령 조각 하나를 비교할 꼴로: 앞의 환경 변수 지정과 뒤의 출력 돌리기(2>&1, > 파일)를 뗀다. */
function core(part: string): string {
  let p = norm(part);
  p = p.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, '');
  for (;;) {
    const q = p.replace(/\s+(?:\d?>>?|&>)\s*(?:&\d|\S+)$/, '').replace(/\s+\d?>&\d$/, '');
    if (q === p) break;
    p = q;
  }
  return p.trim();
}

/** 한 실행의 로그에서 전체 시험을 돌린 횟수. 명령 하나에 여러 번 들었으면 그만큼 센다. */
export function countFullTests(text: string, verify: string[]): { count: number; command: string | null } {
  const targets = fullTestCommands(verify);
  if (!targets.length) return { count: 0, command: null };
  let count = 0;
  let command: string | null = null;
  for (const cmd of logCommands(text)) {
    for (const part of cmd.split(/&&|\|\||;|\||\n/)) {
      const c = core(part);
      const hit = targets.find((t) => t === c);
      if (hit) {
        count++;
        command ??= hit;
      }
    }
  }
  return { count, command };
}

/** 두 번 이상 돌렸을 때 남기는 안내 한 줄. 한 번 이하면 null. */
export function repeatTestNote(count: number, command: string | null): string | null {
  if (count < 2 || !command) return null;
  return `이 실행에서 작업자가 전체 시험(\`${command}\`)을 ${count}번 돌렸습니다 — 끝낸 뒤 시스템이 한 번 더 돌리므로 한 번이면 됩니다. 확인은 고친 곳의 시험 파일만(예: node --test test/<이름>.test.ts)`;
}
