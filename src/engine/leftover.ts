// 실행이 끝난 뒤 남은 프로세스 쓸어 내기.
// 엔진은 실행(작업자 · 리뷰어 · 감독 · 검증 명령)마다 환경에 IRIS_RUN_MARK=<그 실행만의 값>을 넣는다. 자식 프로세스는 환경을 물려받으므로,
// 작업자가 새 세션 · 새 묶음으로 띄워 프로세스 묶음 신호가 닿지 않는 프로세스도 이 표식으로 찾을 수 있다.
// 실행이 어떤 길로든 끝나면 이 사용자의 프로세스 가운데 그 표식이 든 것을 찾아 끈다(TERM → 2초 뒤에도 살아 있으면 KILL).
// 작업 폴더 경로 · 포트 번호로 추측해 끄지 않는다. 표식이 있는 것만 끈다.
//
// 알려진 한계: 환경을 지우고(env -i 등) 띄운 프로세스는 표식이 없어 잡지 못한다.
// macOS는 시스템 실행 파일(/bin/sleep 등 Apple 서명 바이너리)의 환경을 다른 프로세스에 보여 주지 않아 그런 프로세스도 잡지 못한다.
// macOS의 ps eww는 환경을 공백으로 이어 보여 주어 항목의 경계를 알 수 없다(다른 변수 값 · 명령 인자에 공백으로 둘러싸인 표식 글과 진짜 표식을 글만으로는 가려내지 못한다).
// 그래서 ps eww로는 후보만 고르고, 끄기 전에 커널이 주는 그 프로세스의 인자 · 환경(KERN_PROCARGS2, NUL로 나뉜 항목)을 읽어 항목 하나가 정확히 표식인지 확인한다.
// 이 읽기는 macOS에 딸린 /usr/bin/perl의 syscall로 한다(Node에는 sysctl을 부를 길이 없다). 읽지 못하면 끄지 않는다.
import { execFile, execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { pidAlive } from './exec.ts';

export const RUN_MARK = 'IRIS_RUN_MARK';

export interface Leftover {
  pid: number;
  /** 명령 앞 80자. */
  command: string;
}

const COMMAND_MAX = 80;
const GRACE_MS = 2000;

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function psLines(text: string): Map<number, string> {
  const out = new Map<number, string>();
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+) (.*)$/.exec(line);
    if (m) out.set(Number(m[1]), m[2]!);
  }
  return out;
}

/**
 * macOS: `ps eww -o pid=,command=`(명령 인자 뒤에 환경이 붙는다)와 `ps ww -o pid=,command=`(명령 인자만) 두 출력에서 환경에 표식이 든 pid를 뽑는다.
 * 앞 출력의 줄에서 명령 인자(뒤 출력의 같은 pid 줄)를 떼어 낸 나머지 — 환경 — 에서만 찾으므로, 명령 인자에 든 표식 글은 잡지 않는다.
 * 뒤 출력에 그 pid가 없거나 명령 인자가 맞지 않으면(두 번 읽는 사이에 바뀐 프로세스) 잡지 않는다.
 * 환경 안에서는 공백 뒤에 따로 선 `IRIS_RUN_MARK=<mark>`일 때만 잡는다(`X=IRIS_RUN_MARK=…`처럼 다른 변수 값의 앞에 붙은 것이나, 표식이 더 긴 값의 앞부분인 경우는 잡지 않는다).
 */
export function markedPidsPs(envText: string, argsText: string, mark: string): number[] {
  const re = new RegExp(`(?:^| )${RUN_MARK}=${escapeRe(mark)}(?= |$)`);
  const args = psLines(argsText);
  const out: number[] = [];
  for (const [pid, line] of psLines(envText)) {
    const a = args.get(pid);
    if (a === undefined) continue;
    const cmd = a.trimEnd();
    if (!line.startsWith(cmd)) continue;
    const env = line.slice(cmd.length);
    if (!env.startsWith(' ')) continue;
    if (re.test(env.slice(1))) out.push(pid);
  }
  return out;
}

/** Linux `/proc/<pid>/environ`(NUL로 나뉜 항목) 목록에서 항목 하나가 정확히 `IRIS_RUN_MARK=<mark>`인 pid를 뽑는다. */
export function markedPidsProc(entries: [number, string][], mark: string): number[] {
  const want = `${RUN_MARK}=${mark}`;
  return entries.filter(([, env]) => env.split('\0').includes(want)).map(([pid]) => pid);
}

/**
 * macOS KERN_PROCARGS2 버퍼(argc, 실행 파일 경로, 채움 NUL, 명령 인자 argc개, 환경, 빈 항목, apple 문자열)에서 환경 항목만 뽑는다.
 * 버퍼가 모자라 명령 인자를 다 읽지 못하면 null.
 */
export function procargsEnv(buf: Buffer): string[] | null {
  if (buf.length < 4) return null;
  const argc = buf.readInt32LE(0);
  if (argc < 0) return null;
  let pos = buf.indexOf(0, 4);
  if (pos < 0) return null;
  while (pos < buf.length && buf[pos] === 0) pos++;
  const next = (): string | null => {
    if (pos >= buf.length) return null;
    let end = buf.indexOf(0, pos);
    if (end < 0) end = buf.length;
    const s = buf.toString('latin1', pos, end);
    pos = end + 1;
    return s;
  };
  for (let i = 0; i < argc; i++) if (next() === null) return null;
  const env: string[] = [];
  for (let s = next(); s !== null && s !== ''; s = next()) env.push(s);
  return env;
}

/** macOS: 프로세스 인자 · 환경 글(한 줄에 `<pid> <KERN_PROCARGS2 버퍼의 16진수>`)에서 환경 항목 하나가 정확히 `IRIS_RUN_MARK=<mark>`인 pid를 뽑는다. */
export function markedPidsProcargs(text: string, mark: string): number[] {
  const want = `${RUN_MARK}=${mark}`;
  const out: number[] = [];
  for (const line of text.split('\n')) {
    const m = /^(\d+) ((?:[0-9a-f]{2})*)$/.exec(line.trim());
    if (!m) continue;
    const env = procargsEnv(Buffer.from(m[2]!, 'hex'));
    if (env?.includes(want)) out.push(Number(m[1]));
  }
  return out;
}

// 인자로 받은 pid마다 KERN_PROCARGS2(CTL_KERN=1, 49)를 읽어 `<pid> <16진수>` 한 줄로 쓴다. 버퍼 크기는 KERN_ARGMAX(CTL_KERN=1, 8). 202 = SYS___sysctl.
const PROCARGS_PL = `
my $m = pack("i2", 1, 8); my $a = "\\0" x 4; my $l = pack("Q", 4);
my $max = syscall(202, $m, 2, $a, $l, 0, 0) == 0 ? unpack("i", $a) : 1048576;
for my $pid (@ARGV) {
  my $mib = pack("i3", 1, 49, $pid); my $buf = "\\0" x $max; my $len = pack("Q", $max);
  next if syscall(202, $mib, 3, $buf, $len, 0, 0) != 0;
  print $pid, " ", unpack("H*", substr($buf, 0, unpack("Q", $len))), "\\n";
}`;
const PERL = '/usr/bin/perl';

function run(cmd: string, args: string[]): Promise<string | null> {
  return new Promise((res) => {
    execFile(cmd, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 15_000 }, (err, stdout) => res(err && !stdout ? null : stdout));
  });
}

function runSync(cmd: string, args: string[]): string | null {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 15_000, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (e) {
    const out = (e as { stdout?: string }).stdout;
    return out ? out : null;
  }
}

/** Linux: /proc에서 이 사용자의 프로세스 환경을 읽어 표식마다 고른다. */
function findProc(uid: number, marks: string[]): Map<string, Leftover[]> {
  const found = new Map<string, Leftover[]>();
  const entries: [number, string][] = [];
  const cmds = new Map<number, string>();
  let names: string[] = [];
  try {
    names = readdirSync('/proc');
  } catch {
    return found;
  }
  for (const n of names) {
    if (!/^\d+$/.test(n)) continue;
    const pid = Number(n);
    try {
      if (statSync(`/proc/${n}`).uid !== uid) continue;
      entries.push([pid, readFileSync(`/proc/${n}/environ`, 'latin1')]);
      cmds.set(pid, readFileSync(`/proc/${n}/cmdline`, 'utf8').replace(/\0+$/, '').replace(/\0/g, ' '));
    } catch {}
  }
  for (const mark of marks) {
    const pids = markedPidsProc(entries, mark).filter((p) => p !== process.pid);
    if (pids.length) found.set(mark, pids.map((pid) => ({ pid, command: (cmds.get(pid) ?? '').slice(0, COMMAND_MAX) })));
  }
  return found;
}

/** 표식마다 그 표식이 든 이 사용자의 프로세스(엔진 자신은 빼고). 프로세스 목록을 읽지 못하면 빈 결과. */
async function findMarked(marks: string[]): Promise<Map<string, Leftover[]>> {
  const uid = process.getuid?.();
  if (!marks.length || uid === undefined) return new Map();
  if (process.platform === 'linux') return findProc(uid, marks);
  const u = String(uid);
  const envText = await run('ps', ['eww', '-o', 'pid=,command=', '-U', u]);
  const argsText = envText === null ? null : await run('ps', ['ww', '-o', 'pid=,command=', '-U', u]);
  if (envText === null || argsText === null) return new Map();
  const cand = candidatesPs(envText, argsText, marks);
  if (!cand.length) return new Map();
  const procargs = await run(PERL, ['-e', PROCARGS_PL, ...cand.map(String)]);
  return pickProcargs(procargs ?? '', argsText, marks);
}

/** findMarked와 같되 동기로 읽는다(엔진 시작 복구용). */
function findMarkedSync(marks: string[]): Map<string, Leftover[]> {
  const uid = process.getuid?.();
  if (!marks.length || uid === undefined) return new Map();
  if (process.platform === 'linux') return findProc(uid, marks);
  const u = String(uid);
  const envText = runSync('ps', ['eww', '-o', 'pid=,command=', '-U', u]);
  const argsText = envText === null ? null : runSync('ps', ['ww', '-o', 'pid=,command=', '-U', u]);
  if (envText === null || argsText === null) return new Map();
  const cand = candidatesPs(envText, argsText, marks);
  if (!cand.length) return new Map();
  const procargs = runSync(PERL, ['-e', PROCARGS_PL, ...cand.map(String)]);
  return pickProcargs(procargs ?? '', argsText, marks);
}

/** ps 글에서 어느 표식이든 보이는 pid(엔진 자신은 빼고) — 확인 전의 후보. */
function candidatesPs(envText: string, argsText: string, marks: string[]): number[] {
  const set = new Set<number>();
  for (const mark of marks) for (const p of markedPidsPs(envText, argsText, mark)) if (p !== process.pid) set.add(p);
  return [...set];
}

function pickProcargs(procargs: string, argsText: string, marks: string[]): Map<string, Leftover[]> {
  const found = new Map<string, Leftover[]>();
  const cmds = psLines(argsText);
  for (const mark of marks) {
    const pids = markedPidsProcargs(procargs, mark).filter((p) => p !== process.pid);
    if (pids.length) found.set(mark, pids.map((pid) => ({ pid, command: (cmds.get(pid) ?? '').trim().slice(0, COMMAND_MAX) })));
  }
  return found;
}

/**
 * 표식이 든 프로세스를 찾아 끈다: TERM을 보내고, 2초 안에 모두 끝나면 거기서 멈추고, 아니면 남은 것에 KILL.
 * 돌려주는 값은 표식마다 신호를 보낸 프로세스. 찾지 못했으면 그 표식은 빠진다.
 */
export async function sweepMarks(marks: string[]): Promise<Map<string, Leftover[]>> {
  let found: Map<string, Leftover[]>;
  try {
    found = await findMarked(marks);
  } catch {
    return new Map();
  }
  const pids = [...found.values()].flat().map((l) => l.pid);
  if (!pids.length) return found;
  term(pids);
  const end = Date.now() + GRACE_MS;
  while (pids.some(pidAlive) && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  kill(pids);
  return found;
}

function term(pids: number[]): void {
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {}
  }
}

function kill(pids: number[]): void {
  for (const pid of pids) {
    if (!pidAlive(pid)) continue;
    try {
      process.kill(pid, 'SIGKILL');
    } catch {}
  }
}

/**
 * sweepMarks와 같되 동기로 한다(엔진 시작 복구용 — 쓸어 낸 뒤에야 실행을 "끊김"으로 적기 위해).
 * TERM 뒤 기다림은 모두 끝나면 바로 멈춘다. TERM을 무시하는 프로세스가 있을 때만 최대 2초 막힌다.
 */
export function sweepMarksSync(marks: string[]): Map<string, Leftover[]> {
  let found: Map<string, Leftover[]>;
  try {
    found = findMarkedSync(marks);
  } catch {
    return new Map();
  }
  const pids = [...found.values()].flat().map((l) => l.pid);
  if (!pids.length) return found;
  term(pids);
  const nap = new Int32Array(new SharedArrayBuffer(4));
  const end = Date.now() + GRACE_MS;
  while (pids.some(pidAlive) && Date.now() < end) Atomics.wait(nap, 0, 0, 50);
  kill(pids);
  return found;
}

/** 이벤트 한 줄에 실을 글. */
export function leftoverMessage(procs: Leftover[], lead = '실행이 끝난 뒤 남은'): string {
  return `${lead} 프로세스 ${procs.length}개를 끔: ${procs.map((p) => `pid ${p.pid} \`${p.command}\``).join(' · ')}`;
}
