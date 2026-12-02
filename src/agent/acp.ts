// Agent Client Protocol(ACP) 클라이언트. Antigravity CLI의 `agy acp`와 표준 입출력으로 JSON-RPC(한 줄에 메시지 하나)를 주고받는다.
// `agy -p`와 달리 이 통로에서는 (1) 대화마다 도구 서버를 붙일 수 있고 (2) 승인이 필요한 동작을 건별로 물어 온다(2026-12-02 실측, agy 1.5.13).
// 그래서 CLI의 전역 설정을 건드리지 않고 하네스 도구와 Iris의 승인 판정을 붙일 수 있다.
//
// 턴마다 프로세스를 하나 띄운다: initialize → (session/resume | session/new) → session/set_mode → session/prompt → 종료.
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';
import type { Row } from '../core/db.ts';

export interface AcpServer {
  name: string;
  command: string;
  args: string[];
  env: { name: string; value: string }[];
}

export interface AcpOptions {
  cmd: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  logPath: string;
  signal: AbortSignal;
  timeoutMs: number;
  /** 이어 갈 대화 id. 잇지 못하면 새 대화로 시작한다(resumed=false). */
  resume: string | null;
  mcpServers: AcpServer[];
  /** 시스템 지침에 덧붙일 글(`_meta.antigravity.systemPrompt.append`). */
  system: string;
  mode: string;
  model: string | null;
  prompt: string;
  onUpdate: (update: Row) => void;
  /** 승인 요청 하나. true면 허용. */
  onPermission: (toolCall: Row, aborted: () => boolean) => Promise<boolean>;
}

export interface AcpResult {
  ok: boolean;
  sessionId: string | null;
  /** resume을 줬는데 잇지 못해 새 대화로 시작했으면 false. */
  resumed: boolean;
  model: string | null;
  stopReason: string | null;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
  error: string | null;
  authRequired: boolean;
  aborted: boolean;
  timedOut: boolean;
  spawnError?: string;
  /** 표준 오류의 꼬리(실패 원인을 가릴 때 쓴다). */
  tail: string;
}

class RpcError extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

/** ACP의 "로그인 필요" 오류 코드. */
const AUTH_REQUIRED = -32000;

export function runAcp(o: AcpOptions): Promise<AcpResult> {
  return new Promise((resolveRun) => {
    const res: AcpResult = { ok: false, sessionId: o.resume, resumed: Boolean(o.resume), model: o.model, stopReason: null, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, error: null, authRequired: false, aborted: false, timedOut: false, tail: '' };
    mkdirSync(dirname(o.logPath), { recursive: true });
    const log = createWriteStream(o.logPath, { flags: 'a' });
    const child = spawn(o.cmd, o.args, { cwd: o.cwd, env: o.env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let settled = false;
    let exited = false;
    let nextId = 1;
    /** session/load가 지난 대화를 다시 흘려보내는 동안에는 알림을 버린다. */
    let replaying = false;
    const waits = new Map<number, { ok: (v: Row) => void; fail: (e: Error) => void }>();
    const jobs = new Set<Promise<void>>();

    const kill = () => {
      if (!child.pid || exited) return;
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {}
      setTimeout(() => {
        try {
          process.kill(-child.pid!, 'SIGKILL');
        } catch {}
      }, 3000).unref();
    };
    const finish = (patch: Partial<AcpResult> = {}) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      o.signal.removeEventListener('abort', onAbort);
      Object.assign(res, patch);
      for (const w of waits.values()) w.fail(new Error('실행이 끝났습니다.'));
      waits.clear();
      kill();
      log.end(() => resolveRun(res));
    };
    const write = (msg: Row) => {
      if (exited || !child.stdin.writable) return;
      const line = JSON.stringify({ jsonrpc: '2.0', ...msg });
      log.write(`> ${line.slice(0, 4000)}\n`);
      child.stdin.write(`${line}\n`);
    };
    const request = (method: string, params: Row): Promise<Row> =>
      new Promise((ok, fail) => {
        const id = nextId++;
        waits.set(id, { ok, fail });
        write({ id, method, params });
      });

    const onAbort = () => {
      res.aborted = true;
      // 돌던 요청을 멈추라고 알리고 잠깐 기다린 뒤 끝낸다.
      if (res.sessionId) write({ method: 'session/cancel', params: { sessionId: res.sessionId } });
      setTimeout(() => finish(), 1500).unref();
    };
    const timer = setTimeout(() => finish({ timedOut: true }), o.timeoutMs);
    timer.unref();

    child.on('error', (e) => {
      exited = true;
      finish({ spawnError: e.message });
    });
    child.on('exit', (code) => {
      exited = true;
      if (!settled) finish({ error: res.error ?? `agy가 답을 끝내기 전에 종료됐습니다(종료 코드 ${code ?? '?'}).` });
    });
    child.stdin.on('error', () => {});
    child.stderr.on('data', (d) => {
      const t = String(d);
      log.write(t);
      res.tail = (res.tail + t).slice(-4000);
    });

    createInterface({ input: child.stdout }).on('line', (line) => {
      log.write(`${line.slice(0, 8000)}\n`);
      if (!line.startsWith('{')) return;
      let m: Row;
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      // 내가 보낸 요청의 답
      if (m.id !== undefined && m.id !== null && !m.method) {
        const w = waits.get(m.id);
        if (!w) return;
        waits.delete(m.id);
        if (m.error) w.fail(new RpcError(Number(m.error.code ?? 0), String(m.error.message ?? JSON.stringify(m.error))));
        else w.ok((m.result ?? {}) as Row);
        return;
      }
      if (m.method === 'session/update') {
        if (replaying || settled) return;
        try {
          o.onUpdate((m.params?.update ?? {}) as Row);
        } catch {}
        return;
      }
      if (m.method === 'session/request_permission') {
        const options = (Array.isArray(m.params?.options) ? m.params.options : []) as Row[];
        const pick = (kinds: string[]) => options.find((x) => kinds.includes(String(x.kind)))?.optionId;
        const job: Promise<void> = (async () => {
          let allow = false;
          try {
            allow = await o.onPermission((m.params?.toolCall ?? {}) as Row, () => settled || res.aborted);
          } catch {
            allow = false; // 판정하지 못하면 허용하지 않는다
          }
          if (settled || res.aborted) return write({ id: m.id, result: { outcome: { outcome: 'cancelled' } } });
          // "항상 허용"은 고르지 않는다 — 계속 허용할지는 Iris가 세션 단위로 기억한다.
          const optionId = allow ? pick(['allow_once']) : pick(['reject_once', 'reject_always']);
          write({ id: m.id, result: { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } } });
        })().finally(() => jobs.delete(job));
        jobs.add(job);
        return;
      }
      // 그 밖에 CLI가 내게 하는 요청(파일 읽기·터미널 등)은 받지 않는다고 답한다.
      if (m.id !== undefined && m.id !== null) write({ id: m.id, error: { code: -32601, message: 'Iris는 이 요청을 지원하지 않습니다.' } });
    });

    if (o.signal.aborted) {
      res.aborted = true;
      finish();
      return;
    }
    o.signal.addEventListener('abort', onAbort, { once: true });

    (async () => {
      await request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'iris', version: '1' } });
      const base = { cwd: o.cwd, mcpServers: o.mcpServers, ...(o.system ? { _meta: { antigravity: { systemPrompt: { append: o.system } } } } : {}) };
      let opened: Row | null = null;
      if (o.resume) {
        try {
          opened = await request('session/resume', { sessionId: o.resume, ...base });
        } catch (e) {
          if ((e as RpcError).code === AUTH_REQUIRED) throw e;
          try {
            replaying = true;
            opened = await request('session/load', { sessionId: o.resume, ...base });
          } catch (e2) {
            if ((e2 as RpcError).code === AUTH_REQUIRED) throw e2;
          } finally {
            replaying = false;
          }
        }
      }
      if (!opened) {
        opened = await request('session/new', base);
        res.resumed = false;
        res.sessionId = String(opened.sessionId ?? '') || null;
      }
      if (!res.sessionId) throw new Error('agy가 대화 id를 돌려주지 않았습니다.');
      const sessionId = res.sessionId;
      const models = (opened.models ?? {}) as Row;
      // 승인 방식. 못 바꿔도 승인 요청은 Iris의 판정을 지나므로 계속 간다.
      await request('session/set_mode', { sessionId, modeId: o.mode }).catch(() => {});
      if (o.model) {
        try {
          await request('session/set_model', { sessionId, modelId: o.model });
        } catch (e) {
          const ids = (Array.isArray(models.availableModels) ? (models.availableModels as Row[]) : []).map((x) => String(x.modelId)).filter(Boolean);
          throw new Error(`Antigravity에서 모델 "${o.model}"을 고르지 못했습니다: ${(e as Error).message}${ids.length ? `\n쓸 수 있는 모델: ${ids.join(', ')}` : ''}`);
        }
      } else if (models.currentModelId) res.model = String(models.currentModelId);
      if (res.aborted) return;
      const done = await request('session/prompt', { sessionId, prompt: [{ type: 'text', text: o.prompt }] });
      await Promise.allSettled([...jobs]);
      const u = (done.usage ?? {}) as Row;
      res.usage = { input: Number(u.inputTokens ?? 0), output: Number(u.outputTokens ?? 0), cacheRead: Number(u.cachedReadTokens ?? 0), cacheWrite: Number(u.cachedWriteTokens ?? 0) };
      res.stopReason = String(done.stopReason ?? '');
      if (res.stopReason === 'cancelled') return finish({ aborted: true });
      if (res.stopReason === 'refusal') return finish({ error: 'Antigravity가 이 요청을 거절했습니다.' });
      finish({ ok: true });
    })().catch((e) => {
      if (settled) return;
      finish({ error: (e as Error).message, authRequired: (e as RpcError).code === AUTH_REQUIRED });
    });
  });
}
