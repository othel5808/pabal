import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export interface ExecOptions {
  cmd: string;
  args?: string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
  stdin?: string;
  /** 출력 전체를 이 파일에 남긴다(증거·로그). */
  outPath?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onLine?: (line: string) => void;
  onSpawn?: (pid: number) => void;
  /** 메모리에 들고 있을 출력 꼬리 크기. */
  keep?: number;
}

export interface ExecResult {
  code: number | null;
  output: string;
  sha256: string;
  durationMs: number;
  timedOut: boolean;
  aborted: boolean;
  spawnError?: string;
}

/** 프로세스 그룹째로 실행·종료한다. 출력은 파일로 흘리고 해시를 계산한다. */
export function exec(opts: ExecOptions): Promise<ExecResult> {
  return new Promise((resolvePromise) => {
    const started = Date.now();
    const keep = opts.keep ?? 64_000;
    const hash = createHash('sha256');
    let tailBuf = '';
    let lineBuf = '';
    let timedOut = false;
    let aborted = false;
    let settled = false;
    let out: ReturnType<typeof createWriteStream> | null = null;
    if (opts.outPath) {
      mkdirSync(dirname(opts.outPath), { recursive: true });
      out = createWriteStream(opts.outPath, { flags: 'a' });
    }

    const child = spawn(opts.cmd, opts.args ?? [], { cwd: opts.cwd, env: opts.env ?? process.env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });

    const killGroup = () => {
      if (!child.pid) return;
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {}
      setTimeout(() => {
        try {
          process.kill(-child.pid!, 'SIGKILL');
        } catch {}
      }, 3000).unref();
    };

    const finish = (code: number | null, spawnError?: string) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      if (lineBuf && opts.onLine) opts.onLine(lineBuf);
      const done = () => resolvePromise({ code, output: tailBuf, sha256: hash.digest('hex'), durationMs: Date.now() - started, timedOut, aborted, spawnError });
      if (out) out.end(done);
      else done();
    };

    const onAbort = () => {
      aborted = true;
      killGroup();
    };
    if (opts.signal?.aborted) onAbort();
    else opts.signal?.addEventListener('abort', onAbort, { once: true });

    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          killGroup();
        }, opts.timeoutMs)
      : null;

    const onData = (chunk: Buffer) => {
      hash.update(chunk);
      out?.write(chunk);
      const s = chunk.toString('utf8');
      tailBuf = (tailBuf + s).slice(-keep);
      if (opts.onLine) {
        lineBuf += s;
        let idx: number;
        while ((idx = lineBuf.indexOf('\n')) >= 0) {
          opts.onLine(lineBuf.slice(0, idx));
          lineBuf = lineBuf.slice(idx + 1);
        }
      }
    };
    child.stdout!.on('data', onData);
    child.stderr!.on('data', onData);
    child.on('error', (e) => finish(null, e.message));
    child.on('close', (code) => finish(code));
    child.on('spawn', () => {
      if (child.pid) opts.onSpawn?.(child.pid);
    });
    child.stdin!.on('error', () => {});
    child.stdin!.end(opts.stdin ?? '');
  });
}

export function sh(command: string, opts: Omit<ExecOptions, 'cmd' | 'args'>): Promise<ExecResult> {
  return exec({ ...opts, cmd: '/bin/sh', args: ['-c', command] });
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}
