// Codex CLI를 헤드리스로 부린다. 로그인은 CLI가 맡는다(CODEX_HOME으로 계정을 고른다).
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { exec } from '../exec.ts';
import { classifyFailure, type Runner, type RunRequest, type RunResult } from './types.ts';

export const codexRunner: Runner = {
  async run(req: RunRequest): Promise<RunResult> {
    const lastMsg = `${req.logPath}.last.txt`;
    const args = ['exec', '--json', '--skip-git-repo-check', '-C', req.cwd, '-s', req.mode === 'review' ? 'read-only' : 'workspace-write', '-o', lastMsg];
    if (req.model) args.push('-m', req.model);
    if (req.mode !== 'review') args.push(...((req.profile.runner_args as string[]) ?? []));
    args.push('-');

    const env = { ...req.env };
    if (req.account?.config_dir) env.CODEX_HOME = req.account.config_dir;

    const texts: string[] = [];
    const errors: string[] = [];
    const r = await exec({
      cmd: 'codex', args, cwd: req.cwd, env, stdin: req.prompt, outPath: req.logPath, timeoutMs: req.timeoutMs, signal: req.signal, onSpawn: req.onSpawn,
      onLine: (line) => {
        if (!line.startsWith('{')) return;
        try {
          const ev = JSON.parse(line);
          if (ev.type === 'item.completed' && ev.item?.type === 'agent_message' && ev.item.text) texts.push(ev.item.text);
          else if (ev.type === 'error' && ev.message) errors.push(String(ev.message));
          else if (ev.type === 'turn.failed') errors.push(String(ev.error?.message ?? 'turn failed'));
        } catch {}
      },
    });
    let finalText = texts.at(-1) ?? '';
    if (existsSync(lastMsg)) {
      const t = readFileSync(lastMsg, 'utf8').trim();
      if (t) finalText = t;
      rmSync(lastMsg, { force: true });
    }
    if (r.aborted) return { ok: false, exitCode: r.code, finalText, failureClass: 'cancelled', failureDetail: '취소됨' };
    if (r.timedOut) return { ok: false, exitCode: r.code, finalText, failureClass: 'timeout', failureDetail: `제한 시간(${Math.round(req.timeoutMs / 60000)}분) 초과` };
    if (r.spawnError) return { ok: false, exitCode: null, finalText, failureClass: 'error', failureDetail: `codex 실행 실패: ${r.spawnError}` };
    if (r.code === 0 && errors.length === 0) return { ok: true, exitCode: 0, finalText };
    const blob = `${errors.join('\n')}\n${r.output.slice(-4000)}`;
    const { cls, releaseAt } = classifyFailure(blob);
    return { ok: false, exitCode: r.code, finalText, failureClass: cls, failureDetail: (errors.join('\n') || r.output.slice(-600)).trim().slice(0, 800), releaseAt };
  },
};
