// Codex CLI를 헤드리스로 부린다. 로그인은 CLI가 맡는다(CODEX_HOME으로 계정을 고른다).
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { exec } from '../exec.ts';
import { addUsage, codexTurnUsage } from '../tokens.ts';
import { classifyFailure, looksLikeAccountNotice, sayBrief, toolBrief, type Runner, type RunRequest, type RunResult } from './types.ts';

export const codexRunner: Runner = {
  async run(req: RunRequest): Promise<RunResult> {
    const lastMsg = `${req.logPath}.last.txt`;
    const args = ['exec', '--json', '--skip-git-repo-check', '-C', req.cwd, '-s', req.sandbox ? 'danger-full-access' : req.mode === 'review' ? 'read-only' : 'workspace-write', '-o', lastMsg];
    // req.sandbox가 있으면 Iris의 샌드박스가 쓰기 범위(작업: 작업 폴더, 리뷰: 읽기만)를 대신 가둔다. 샌드박스를 겹쳐 걸 수 없어서다.
    if (req.model) args.push('-m', req.model);
    if (req.mode !== 'review') args.push(...((req.profile.runner_args as string[]) ?? []));
    args.push('-');

    const env = { ...req.env };
    if (req.account?.config_dir) env.CODEX_HOME = req.account.config_dir;

    const texts: string[] = [];
    const errors: string[] = [];
    let usage: ReturnType<typeof codexTurnUsage> = null;
    const r = await exec({
      cmd: 'codex', args, sandbox: req.sandbox, cwd: req.cwd, env, stdin: req.prompt, outPath: req.logPath, timeoutMs: req.timeoutMs, signal: req.signal, onSpawn: req.onSpawn,
      onLine: (line) => {
        if (!line.startsWith('{')) return;
        try {
          const ev = JSON.parse(line);
          if (ev.type === 'item.completed' && ev.item?.type === 'agent_message' && ev.item.text) {
            texts.push(ev.item.text);
            req.onProgress?.({ activity: sayBrief(String(ev.item.text)), reply: !looksLikeAccountNotice(String(ev.item.text)) });
          } else if (ev.type === 'item.started' && ev.item?.type && ev.item.type !== 'agent_message' && ev.item.type !== 'reasoning') {
            req.onProgress?.({ activity: toolBrief(String(ev.item.type), ev.item), step: true, reply: true });
          }
          usage = addUsage(usage, codexTurnUsage(ev));
          if (ev.type === 'error' && ev.message) errors.push(String(ev.message));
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
    if (r.aborted) return { ok: false, exitCode: r.code, finalText, failureClass: 'cancelled', failureDetail: '취소됨', usage };
    if (r.timedOut) return { ok: false, exitCode: r.code, finalText, failureClass: 'timeout', failureDetail: `제한 시간(${Math.round(req.timeoutMs / 60000)}분) 초과`, usage };
    if (r.spawnError) return { ok: false, exitCode: null, finalText, failureClass: 'error', failureDetail: `codex 실행 실패: ${r.spawnError}`, usage };
    if (r.code === 0 && errors.length === 0) return { ok: true, exitCode: 0, finalText, usage };
    const blob = `${errors.join('\n')}\n${r.output.slice(-4000)}`;
    const { cls, releaseAt } = classifyFailure(blob);
    return { ok: false, exitCode: r.code, finalText, failureClass: cls, failureDetail: (errors.join('\n') || r.output.slice(-600)).trim().slice(0, 800), releaseAt, usage };
  },
};
