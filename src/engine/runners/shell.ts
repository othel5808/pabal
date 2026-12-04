// 임의 명령을 작업자로 쓴다(직접 만든 에이전트, 로컬 모델 등). 프롬프트는 표준 입력과 IRIS_PROMPT_FILE로 넘긴다.
import { writeFileSync } from 'node:fs';
import { sh } from '../exec.ts';
import { promptInputPath, removePromptInput } from '../promptlog.ts';
import { classifyFailure, type Runner, type RunRequest, type RunResult } from './types.ts';

export const shellRunner: Runner = {
  async run(req: RunRequest): Promise<RunResult> {
    const command = req.account?.command;
    if (!command) return { ok: false, exitCode: null, finalText: '', failureClass: 'error', failureDetail: 'shell 실행기 계정에 명령이 없습니다.' };
    // IRIS_PROMPT_FILE은 명령의 입력이라 가리지 않은 지시문을 둔다. 엔진이 남긴 기록 파일(`.prompt.txt`, 가린 글)과는 다른 파일이다 — 기록은 실행 중에도 가려져 있다.
    // 명령이 끝나면 지운다(엔진이 강제로 꺼져 남으면 다시 뜰 때 지운다).
    const promptFile = promptInputPath(req.logPath);
    writeFileSync(promptFile, req.prompt, { mode: 0o600 });
    const env = { ...req.env, IRIS_PROMPT_FILE: promptFile, IRIS_MODE: req.mode, IRIS_MODEL: req.model ?? '', IRIS_TASK_ID: req.task.id };
    let r;
    try {
      r = await sh(command, { cwd: req.cwd, env, stdin: req.prompt, outPath: req.logPath, timeoutMs: req.timeoutMs, signal: req.signal, onSpawn: req.onSpawn, sandbox: req.sandbox });
    } finally {
      removePromptInput(req.logPath);
    }
    const finalText = r.output.trim().slice(-8000);
    if (r.aborted) return { ok: false, exitCode: r.code, finalText, failureClass: 'cancelled', failureDetail: '취소됨' };
    if (r.timedOut) return { ok: false, exitCode: r.code, finalText, failureClass: 'timeout', failureDetail: `제한 시간(${Math.round(req.timeoutMs / 60000)}분) 초과` };
    if (r.spawnError) return { ok: false, exitCode: null, finalText, failureClass: 'error', failureDetail: r.spawnError };
    if (r.code === 0) return { ok: true, exitCode: 0, finalText };
    const { cls, releaseAt } = classifyFailure(r.output.slice(-4000));
    return { ok: false, exitCode: r.code, finalText, failureClass: cls, failureDetail: finalText.slice(-800), releaseAt };
  },
};
