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
  /** 주면 표준 입력을 닫지 않고 손잡이를 넘긴다(실행 도중 더 써 넣을 때). 다 썼으면 end()를 불러야 프로세스가 끝난다. */
  onStdin?: (w: { write: (s: string) => void; end: () => void }) => void;
  /** 출력 전체를 이 파일에 남긴다(증거·로그). */
  outPath?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onLine?: (line: string) => void;
  /** 출력(표준 출력 · 오류)이 올 때마다 부른다 — 줄바꿈이 없어도. 검증 명령의 마지막 출력 시각을 재는 데 쓴다(src/core/quiet-run.ts). */
  onOutput?: () => void;
  onSpawn?: (pid: number) => void;
  /** 메모리에 들고 있을 출력 꼬리 크기. */
  keep?: number;
  /** 샌드박스 규칙 파일. 주면 명령을 macOS sandbox-exec 안에서 돌린다. */
  sandbox?: string;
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

    const [cmd, args] = opts.sandbox ? ['/usr/bin/sandbox-exec', ['-f', opts.sandbox, opts.cmd, ...(opts.args ?? [])]] : [opts.cmd, opts.args ?? []];
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env ?? process.env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });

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
      opts.onOutput?.();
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
    if (opts.onStdin) {
      if (opts.stdin) child.stdin!.write(opts.stdin);
      opts.onStdin({ write: (s) => { if (!settled && child.stdin!.writable) child.stdin!.write(s); }, end: () => { if (child.stdin!.writable) child.stdin!.end(); } });
    } else child.stdin!.end(opts.stdin ?? '');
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
