// 백그라운드 프로세스: 개발 서버처럼 끝나지 않는 명령을 돌려 두고, 나중에 출력과 상태를 본다.
// 프로세스는 이 하네스 프로세스의 자식이다. 하네스가 꺼지면 같이 정리한다.
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Db, Row } from '../core/db.ts';
import { fmtTime, newId, now } from '../core/util.ts';

const live = new Map<string, ChildProcess>();

function tailFile(path: string, lines: number): string {
  if (!existsSync(path)) return '';
  const size = statSync(path).size;
  const n = Math.min(size, 64_000);
  const buf = Buffer.alloc(n);
  const fd = openSync(path, 'r');
  try {
    readSync(fd, buf, 0, n, size - n);
  } finally {
    closeSync(fd);
  }
  return buf.toString('utf8').split('\n').slice(-Math.min(Math.max(lines, 1), 400)).join('\n');
}

export function startProc(db: Db, session: Row, command: string, env: NodeJS.ProcessEnv): string {
  const running = db.get<{ n: number }>("SELECT count(*) AS n FROM procs WHERE session_id = ? AND status = 'running'", session.id)!.n;
  if (running >= 5) throw new Error('이 세션에서 돌고 있는 백그라운드 프로세스가 이미 5개입니다. 안 쓰는 것을 먼저 멈추세요.');
  const id = newId('proc');
  const logPath = join(db.home, 'logs', 'procs', `${id}.log`);
  const fd = openSync(logPath, 'a');
  const child = spawn('/bin/sh', ['-c', command], { cwd: session.cwd, env, detached: true, stdio: ['ignore', fd, fd] });
  closeSync(fd);
  db.run('INSERT INTO procs (id, session_id, command, cwd, pid, status, log_path, started_at) VALUES (?,?,?,?,?,?,?,?)', id, session.id, command, session.cwd, child.pid ?? null, 'running', logPath, now());
  live.set(id, child);
  child.on('error', (e) => {
    db.run("UPDATE procs SET status = 'failed', ended_at = ? WHERE id = ? AND status = 'running'", now(), id);
    try { appendFileSync(logPath, `\n[실행 실패] ${e.message}\n`); } catch {}
    live.delete(id);
  });
  child.on('exit', (code, signal) => {
    try {
      db.run("UPDATE procs SET status = ?, exit_code = ?, ended_at = ? WHERE id = ? AND status = 'running'", signal ? 'stopped' : code === 0 ? 'exited' : 'failed', code, now(), id);
    } catch {}
    live.delete(id);
  });
  child.unref();
  return `백그라운드로 시작했습니다. id: ${id} (pid ${child.pid}). process의 status로 출력을 보고, 다 쓰면 stop으로 멈추세요.`;
}

const LABEL: Record<string, string> = { running: '실행 중', exited: '끝남(종료 코드 0)', failed: '실패로 끝남', stopped: '멈춤', lost: '하네스 재시작으로 추적을 잃음' };

export function procStatus(db: Db, session: Row, id: string | null, lines: number): string {
  if (!id) {
    const rows = db.all('SELECT * FROM procs WHERE session_id = ? ORDER BY started_at DESC LIMIT 20', session.id);
    if (!rows.length) return '이 세션에서 시작한 백그라운드 프로세스가 없습니다.';
    return rows.map((p) => `${p.id}  ${LABEL[p.status] ?? p.status}  ${fmtTime(p.started_at).slice(11)}  $ ${String(p.command).slice(0, 120)}`).join('\n');
  }
  const p = db.get('SELECT * FROM procs WHERE id = ?', id);
  if (!p) throw new Error(`그런 프로세스가 없습니다: ${id}`);
  return `$ ${p.command}\n[${LABEL[p.status] ?? p.status}${p.exit_code != null ? ` · 종료 코드 ${p.exit_code}` : ''}]\n${tailFile(p.log_path, lines) || '(출력 없음)'}`;
}

function kill(pid: number | null): void {
  if (!pid) return;
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {}
  setTimeout(() => {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {}
  }, 3000).unref();
}

export function stopProc(db: Db, id: string): string {
  const p = db.get('SELECT * FROM procs WHERE id = ?', id);
  if (!p) throw new Error(`그런 프로세스가 없습니다: ${id}`);
  if (p.status !== 'running') return `이미 끝난 프로세스입니다(${LABEL[p.status] ?? p.status}).`;
  kill(p.pid);
  db.run("UPDATE procs SET status = 'stopped', ended_at = ? WHERE id = ?", now(), id);
  return `멈췄습니다: ${id}`;
}

/** 세션을 멈추거나 지울 때, 하네스를 끌 때 그 세션의 프로세스를 정리한다. */
export function stopProcs(db: Db, sessionId: string | null): number {
  const rows = sessionId ? db.all("SELECT id, pid FROM procs WHERE session_id = ? AND status = 'running'", sessionId) : db.all("SELECT id, pid FROM procs WHERE status = 'running'");
  for (const p of rows) {
    kill(p.pid);
    db.run("UPDATE procs SET status = 'stopped', ended_at = ? WHERE id = ?", now(), p.id);
  }
  return rows.length;
}

/** 하네스가 재시작되면 이전 프로세스는 더 추적할 수 없다. 살아 있으면 멈추고 그 사실을 적는다. */
export function recoverProcs(db: Db): void {
  for (const p of db.all("SELECT id, pid FROM procs WHERE status = 'running'")) {
    if (live.has(p.id)) continue;
    kill(p.pid);
    db.run("UPDATE procs SET status = 'lost', ended_at = ? WHERE id = ?", now(), p.id);
  }
}
