// Antigravity CLI(agy)를 헤드리스로 부린다. 로그인은 CLI가 맡는다(Google 구독).
// 작업 큐의 실행은 전용 작업 폴더에서 사람 없이 돌므로 작업은 auto, 리뷰는 plan(읽기와 계획만)으로 돌린다.
import { exec } from '../exec.ts';
import { classifyFailure, type Runner, type RunRequest, type RunResult } from './types.ts';

export const agyRunner: Runner = {
  async run(req: RunRequest): Promise<RunResult> {
    // 지시는 인자로 넘긴다(표준 입력을 읽지 않는다). "-"로 시작하면 옵션으로 읽힐 수 있어 빈칸을 둔다.
    const args = ['-p', req.prompt.startsWith('-') ? ` ${req.prompt}` : req.prompt, '--output-format', 'stream-json', '--mode', req.mode === 'review' ? 'plan' : 'auto'];
    if (req.model) args.push('--model', req.model);
    if (req.mode !== 'review') args.push(...((req.profile.runner_args as string[]) ?? []));

    const texts = new Map<number, string>();
    const said: string[] = [];
    const errors: string[] = [];
    let response = '';
    let resultSeen = false;
    const r = await exec({
      cmd: 'agy', args, cwd: req.cwd, env: { ...req.env }, stdin: '', outPath: req.logPath, timeoutMs: req.timeoutMs, signal: req.signal, onSpawn: req.onSpawn,
      onLine: (line) => {
        if (!line.startsWith('{')) return;
        try {
          const ev = JSON.parse(line);
          const su = ev.step_update;
          if (su?.step_type === 'agent_response') {
            const i = Number(su.step_index ?? 0);
            texts.set(i, (texts.get(i) ?? '') + String(su.text_delta ?? ''));
            if (su.state === 'DONE') {
              const t = (texts.get(i) ?? '').trim();
              texts.delete(i);
              if (t) said.push(t);
            }
          } else if (ev.event === 'result') {
            resultSeen = true;
            const res = ev.result ?? {};
            if (res.status && res.status !== 'SUCCESS') errors.push(String(res.error ?? res.status));
            if (typeof res.response === 'string') response = res.response.trim();
            const denied = Array.isArray(res.denied_actions) ? res.denied_actions.map((d: { display_name?: string; action?: string }) => d.display_name ?? d.action ?? '동작') : [];
            if (denied.length) errors.push(`허용되지 않은 동작이 거부됐습니다: ${[...new Set(denied)].join(', ')}`);
          }
        } catch {}
      },
    });
    const finalText = said.at(-1) ?? response;
    if (r.aborted) return { ok: false, exitCode: r.code, finalText, failureClass: 'cancelled', failureDetail: '취소됨' };
    if (r.timedOut) return { ok: false, exitCode: r.code, finalText, failureClass: 'timeout', failureDetail: `제한 시간(${Math.round(req.timeoutMs / 60000)}분) 초과` };
    if (r.spawnError) return { ok: false, exitCode: null, finalText, failureClass: 'error', failureDetail: `agy 실행 실패: ${r.spawnError}` };
    if (r.code === 0 && resultSeen && errors.length === 0) return { ok: true, exitCode: 0, finalText };
    const blob = `${errors.join('\n')}\n${r.output.slice(-4000)}`;
    const { cls, releaseAt } = classifyFailure(blob);
    return { ok: false, exitCode: r.code, finalText, failureClass: cls, failureDetail: (errors.join('\n') || r.output.slice(-600)).trim().slice(0, 800), releaseAt };
  },
};
