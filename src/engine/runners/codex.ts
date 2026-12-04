// Codex CLI를 헤드리스로 부린다. 로그인은 CLI가 맡는다(CODEX_HOME으로 계정을 고른다).
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { exec } from '../exec.ts';
import { addUsage, codexRateLimits, codexTurnUsage, rateLimitCollector, type RateLimitSeen } from '../tokens.ts';
import { classifyFailure, looksLikeAccountNotice, sayBrief, toolBrief, withoutRateLimitEvents, type Runner, type RunRequest, type RunResult } from './types.ts';

/** 스레드를 모를 때 mtime으로 찾는 날짜 폴더 수(최신부터). 오래된 기록 전체를 훑지 않는다. */
const RECENT_DAY_DIRS = 7;

const isRollout = (name: string): boolean => name.startsWith('rollout-') && name.endsWith('.jsonl');
const dirsDesc = (p: string): string[] => {
  try {
    return readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort().reverse();
  } catch {
    return [];
  }
};
const filesIn = (p: string): string[] => {
  try {
    return readdirSync(p).filter(isRollout);
  } catch {
    return [];
  }
};

/**
 * Codex가 `<CODEX_HOME>/sessions/<년>/<월>/<일>/rollout-*.jsonl`에 남긴 한도 사용률(5시간 · 7일 창)을 읽는다.
 * sessions 아래의 rollout 파일만 연다(auth.json 등 다른 파일은 열지 않는다). 사용률 · 초기화 시각 숫자만 꺼내고 대화 글 · credits 등은 옮기지 않는다.
 * threadId가 든 파일 이름을 먼저 찾고(최신 날짜부터), 없으면 sinceMs(-2초) 뒤에 바뀐 가장 새 파일 하나만 본다.
 * 창마다 마지막 관측을 돌려준다. 폴더 없음 · 권한 오류 · 파싱 오류는 모두 [].
 */
export function readCodexRolloutLimits(codexHome: string, opts: { threadId?: string | null; sinceMs: number; nowMs?: number }): RateLimitSeen[] {
  try {
    const root = join(codexHome, 'sessions');
    if (!existsSync(root)) return [];
    const days: string[] = [];
    for (const y of dirsDesc(root)) for (const m of dirsDesc(join(root, y))) for (const d of dirsDesc(join(root, y, m))) days.push(join(root, y, m, d));
    let file: string | null = null;
    if (opts.threadId) {
      for (const dir of days) {
        const hit = filesIn(dir).filter((n) => n.includes(opts.threadId!)).sort().at(-1);
        if (hit) {
          file = join(dir, hit);
          break;
        }
      }
    }
    if (!file) {
      let best = -Infinity;
      for (const dir of days.slice(0, RECENT_DAY_DIRS)) {
        for (const n of filesIn(dir)) {
          try {
            const m = statSync(join(dir, n)).mtimeMs;
            if (m >= opts.sinceMs - 2000 && m > best) {
              best = m;
              file = join(dir, n);
            }
          } catch {}
        }
      }
    }
    if (!file) return [];
    const at = opts.nowMs ?? Date.now();
    const c = rateLimitCollector(codexRateLimits);
    for (const line of readFileSync(file, 'utf8').split('\n')) if (line.includes('rate_limits')) c.see(line, at);
    return c.list();
  } catch {
    return [];
  }
}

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
    // 한도 사용률: 출력 흐름에 오면 바로 쓰고, 없으면 끝난 뒤 이번 실행의 rollout 파일에서 보충한다. 보여 주기용 — 한도 판단에는 쓰지 않는다.
    const startedAt = Date.now();
    const limits = rateLimitCollector(codexRateLimits);
    let threadId: string | null = null;
    const r = await exec({
      cmd: 'codex', args, sandbox: req.sandbox, cwd: req.cwd, env, stdin: req.prompt, outPath: req.logPath, timeoutMs: req.timeoutMs, signal: req.signal, onSpawn: req.onSpawn,
      onLine: (line) => {
        if (!line.startsWith('{')) return;
        try {
          const ev = JSON.parse(line);
          if (ev.type === 'thread.started' && typeof ev.thread_id === 'string') threadId = ev.thread_id;
          limits.see(ev);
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
    let rateLimits = limits.list();
    if (!rateLimits.length && !r.spawnError && req.account) {
      rateLimits = readCodexRolloutLimits(req.account.config_dir || env.CODEX_HOME || join(homedir(), '.codex'), { threadId, sinceMs: startedAt });
    }
    if (r.aborted) return { ok: false, exitCode: r.code, finalText, failureClass: 'cancelled', failureDetail: '취소됨', usage, rateLimits };
    if (r.timedOut) return { ok: false, exitCode: r.code, finalText, failureClass: 'timeout', failureDetail: `제한 시간(${Math.round(req.timeoutMs / 60000)}분) 초과`, usage, rateLimits };
    if (r.spawnError) return { ok: false, exitCode: null, finalText, failureClass: 'error', failureDetail: `codex 실행 실패: ${r.spawnError}`, usage, rateLimits };
    if (r.code === 0 && errors.length === 0) return { ok: true, exitCode: 0, finalText, usage, rateLimits };
    // 한도 관측 줄(rate_limits)은 실패의 근거가 아니다 — 빼고 나서 꼬리를 자르고 분류한다.
    const output = withoutRateLimitEvents(r.output);
    const blob = `${errors.join('\n')}\n${output.slice(-4000)}`;
    const { cls, releaseAt } = classifyFailure(blob);
    return { ok: false, exitCode: r.code, finalText, failureClass: cls, failureDetail: (errors.join('\n') || output.slice(-600)).trim().slice(0, 800), releaseAt, usage, rateLimits };
  },
};
