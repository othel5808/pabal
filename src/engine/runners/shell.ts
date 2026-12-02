// 임의 명령을 작업자로 쓴다(직접 만든 에이전트, 로컬 모델 등). 프롬프트는 표준 입력과 IRIS_PROMPT_FILE로 넘긴다.
import { writeFileSync } from 'node:fs';
import { sh } from '../exec.ts';
import { classifyFailure, type Runner, type RunRequest, type RunResult } from './types.ts';

export const shellRunner: Runner = {
  async run(req: RunRequest): Promise<RunResult> {
    const command = req.account?.command;
    if (!command) return { ok: false, exitCode: null, finalText: '', failureClass: 'error', failureDetail: 'shell 실행기 계정에 명령이 없습니다.' };
    const promptFile = `${req.logPath}.prompt.txt`;
    writeFileSync(promptFile, req.prompt);
    const env = { ...req.env, IRIS_PROMPT_FILE: promptFile, IRIS_MODE: req.mode, IRIS_MODEL: req.model ?? '', IRIS_TASK_ID: req.task.id };
    const r = await sh(command, { cwd: req.cwd, env, stdin: req.prompt, outPath: req.logPath, timeoutMs: req.timeoutMs, signal: req.signal, onSpawn: req.onSpawn, sandbox: req.sandbox });
    const finalText = r.output.trim().slice(-8000);
    if (r.aborted) return { ok: false, exitCode: r.code, finalText, failureClass: 'cancelled', failureDetail: '취소됨' };
    if (r.timedOut) return { ok: false, exitCode: r.code, finalText, failureClass: 'timeout', failureDetail: `제한 시간(${Math.round(req.timeoutMs / 60000)}분) 초과` };
    if (r.spawnError) return { ok: false, exitCode: null, finalText, failureClass: 'error', failureDetail: r.spawnError };
    if (r.code === 0) return { ok: true, exitCode: 0, finalText };
    const { cls, releaseAt } = classifyFailure(r.output.slice(-4000));
    return { ok: false, exitCode: r.code, finalText, failureClass: cls, failureDetail: finalText.slice(-800), releaseAt };
  },
};
