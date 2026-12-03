// 실행이 끝난 뒤 남은 프로세스 쓸어 내기.
// 엔진은 실행(작업자 · 리뷰어 · 감독 · 검증 명령)마다 환경에 IRIS_RUN_MARK=<그 실행만의 값>을 넣는다. 자식 프로세스는 환경을 물려받으므로,
// 작업자가 새 세션 · 새 묶음으로 띄워 프로세스 묶음 신호가 닿지 않는 프로세스도 이 표식으로 찾을 수 있다.
// 실행이 어떤 길로든 끝나면 이 사용자의 프로세스 가운데 그 표식이 든 것을 찾아 끈다(TERM → 2초 뒤에도 살아 있으면 KILL).
// 작업 폴더 경로 · 포트 번호로 추측해 끄지 않는다. 표식이 있는 것만 끈다.
//
// 알려진 한계: 환경을 지우고(env -i 등) 띄운 프로세스는 표식이 없어 잡지 못한다.
// macOS는 시스템 실행 파일(/bin/sleep 등 Apple 서명 바이너리)의 환경을 다른 프로세스에 보여 주지 않아 그런 프로세스도 잡지 못한다.
import { execFile } from 'node:child_process';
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

/**
 * macOS `ps eww -o pid=,command=` 출력에서 환경에 표식이 든 pid를 뽑는다.
 * 줄은 "pid 명령 인자… 변수=값 …" 꼴이다. 표식은 공백 뒤에 따로 선 `IRIS_RUN_MARK=<mark>`일 때만 잡는다
 * (다른 변수의 값 일부로 든 `X=IRIS_RUN_MARK=…`이나, 표식이 더 긴 값의 앞부분인 경우는 잡지 않는다).
 */
export function markedPidsPs(text: string, mark: string): number[] {
  const re = new RegExp(`\\s${RUN_MARK}=${escapeRe(mark)}(?=\\s|$)`);
  const out: number[] = [];
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s(.*)$/.exec(line);
    if (!m) continue;
    if (re.test(m[2]!)) out.push(Number(m[1]));
  }
  return out;
}

/** Linux `/proc/<pid>/environ`(NUL로 나뉜 항목) 목록에서 항목 하나가 정확히 `IRIS_RUN_MARK=<mark>`인 pid를 뽑는다. */
export function markedPidsProc(entries: [number, string][], mark: string): number[] {
  const want = `${RUN_MARK}=${mark}`;
  return entries.filter(([, env]) => env.split('\0').includes(want)).map(([pid]) => pid);
}

function run(cmd: string, args: string[]): Promise<string | null> {
  return new Promise((res) => {
    execFile(cmd, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 15_000 }, (err, stdout) => res(err && !stdout ? null : stdout));
  });
}

/** 표식마다 그 표식이 든 이 사용자의 프로세스(엔진 자신은 빼고). 프로세스 목록을 읽지 못하면 빈 결과. */
async function findMarked(marks: string[]): Promise<Map<string, Leftover[]>> {
  const found = new Map<string, Leftover[]>();
  if (!marks.length) return found;
  const uid = process.getuid?.();
  if (uid === undefined) return found;
  if (process.platform === 'linux') {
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
  const text = await run('ps', ['eww', '-o', 'pid=,command=', '-U', String(uid)]);
  if (text === null) return found;
  const all = new Set<number>();
  const byMark = new Map<string, number[]>();
  for (const mark of marks) {
    const pids = markedPidsPs(text, mark).filter((p) => p !== process.pid);
    if (pids.length) byMark.set(mark, pids);
    for (const p of pids) all.add(p);
  }
  if (!all.size) return found;
  // 보여 줄 명령은 환경 없이 다시 읽는다(환경 글이 섞이지 않게).
  const cmds = new Map<number, string>();
  const plain = await run('ps', ['-o', 'pid=,command=', '-p', [...all].join(',')]);
  for (const line of (plain ?? '').split('\n')) {
    const m = /^\s*(\d+)\s(.*)$/.exec(line);
    if (m) cmds.set(Number(m[1]), m[2]!.trim());
  }
  for (const [mark, pids] of byMark) found.set(mark, pids.map((pid) => ({ pid, command: (cmds.get(pid) ?? '').slice(0, COMMAND_MAX) })));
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
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {}
  }
  const end = Date.now() + GRACE_MS;
  while (pids.some(pidAlive) && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  for (const pid of pids) {
    if (!pidAlive(pid)) continue;
    try {
      process.kill(pid, 'SIGKILL');
    } catch {}
  }
  return found;
}

/** 이벤트 한 줄에 실을 글. */
export function leftoverMessage(procs: Leftover[], lead = '실행이 끝난 뒤 남은'): string {
  return `${lead} 프로세스 ${procs.length}개를 끔: ${procs.map((p) => `pid ${p.pid} \`${p.command}\``).join(' · ')}`;
}
