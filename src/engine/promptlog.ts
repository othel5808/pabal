// 실행 하나의 지시문을 `${logPath}.prompt.txt`로 남긴다(실행기 종류와 무관 — 엔진이 runner.run 직전에 부른다).
// 기록용이라 비밀값으로 보이는 부분을 가린다. 실행기에 넘기는 지시문은 가리지 않는다.
// 소유자만 읽고 쓰게(0o600) 둔다 — 실행 로그와 달리 작업 본문 · diff 원문이 통째로 들어 있어서다.
import { chmodSync, rmSync, writeFileSync } from 'node:fs';
import { redactSecrets } from '../core/util.ts';

export const promptRecordPath = (logPath: string): string => `${logPath}.prompt.txt`;
/**
 * 실행기가 파일로 읽어야 하는 원문 지시문(shell 실행기의 IRIS_PROMPT_FILE)의 자리. 기록 파일과 따로 둔다 — 기록 파일은 처음부터 끝까지 가린 글이다.
 * 실행기가 끝나면 지우고, 엔진이 강제로 꺼져 남았으면 다시 뜰 때(recover) 지운다.
 */
export const promptInputPath = (logPath: string): string => `${logPath}.input.txt`;

export function removePromptInput(logPath: string): void {
  try {
    rmSync(promptInputPath(logPath), { force: true });
  } catch {}
}

/** 가린 지시문을 쓴다. 가린 곳이 있으면 첫 줄에 그 수를 적는다. 쓰지 못해도 실행은 막지 않는다. */
export function writePromptRecord(logPath: string, prompt: string): void {
  const { text, count } = redactSecrets(prompt);
  const path = promptRecordPath(logPath);
  try {
    writeFileSync(path, count ? `비밀값으로 보이는 ${count}곳을 가림\n${text}` : text, { mode: 0o600 });
    chmodSync(path, 0o600);
  } catch {}
}
