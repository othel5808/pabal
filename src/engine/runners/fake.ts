// 시험·시연용 실행기. 작업 본문의 <fake>{...}</fake> 대본대로 움직이며 외부 호출이 없다.
//
// 대본 예:
//   {"work":[{"write":{"a.txt":"1"}},{"write":{"a.txt":"2"}}],          ← 작업 실행 1회차, 2회차…(마지막 것이 반복)
//    "review":[{"verdict":"block","blocking":["이름이 틀림"]},{"verdict":"pass"}]}
// work 단계 필드: write{경로:내용}, delete[경로], exit("ok"|"rate_limit"|"auth"|"error"), say, sleep(ms), reset(한도 해제까지 ms),
//   progress(모델이 응답했다는 진행 알림 한 줄. 앞에 "시작함"을 먼저 알리고 pre ms 뒤에 보낸다. 그 뒤 sleep ms를 더 기다린다),
//   hold(절대 경로. 그 파일이 생길 때까지 기다린다 — 시험이 실행이 끝나는 때를 정한다),
//   steps(도구 호출 진행 알림을 그만큼 보냄), usage{input, cacheWrite, cacheRead, output} · cost(달러) — 결과에 실어 보낼 사용량,
//   rateLimits[{window, utilization, resets_at, status, observed_at}] — 결과에 실어 보낼 계정 한도 관측(Claude CLI의 rate_limit_event를 읽은 꼴),
//   log[줄] — 실행 로그에 그대로 덧붙일 줄(CLI의 JSON 줄을 흉내 냄),
//   early{경로:내용} — 시작하자마자(hold · sleep 전에) 작업 폴더에 씀(멈춘 실행이 남긴 파일이 다시 시도 뒤에도 남는지 보는 시험용)
// supervise(멈춤 감독, n번째 감독 실행 — 마지막 것이 반복): advice{class, recommend, note, why, user_summary, always_block}(JSON 블록으로 냄) | raw(그대로 냄),
//   write{경로:내용}(시작하자마자 작업 폴더에 씀 — 엔진이 되돌리는지 보는 시험용), exit("rate_limit"|"auth"|"error"),
//   sleep · hold(위와 같음), linger(취소된 뒤에도 그만큼 더 살아 있다가 끝남 — 늦게 끝나는 프로세스를 흉내 냄)
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Runner, RunRequest, RunResult, RunUsage } from './types.ts';
import type { RateLimitSeen } from '../tokens.ts';

interface FakeStep {
  write?: Record<string, string>;
  delete?: string[];
  exit?: 'ok' | 'rate_limit' | 'auth' | 'error';
  say?: string;
  sleep?: number;
  pre?: number;
  progress?: string;
  hold?: string;
  linger?: number;
  reset?: number;
  verdict?: 'pass' | 'block';
  blocking?: string[];
  advisory?: string[];
  resolved?: string[];
  raw?: string;
  advice?: Record<string, unknown>;
  steps?: number;
  usage?: RunUsage;
  cost?: number;
  rateLimits?: RateLimitSeen[];
  /** 실행 로그에 그대로 덧붙일 줄들(CLI가 낸 JSON 줄을 흉내 냄 — 로그를 읽는 장치의 시험용). */
  log?: string[];
  early?: Record<string, string>;
}

export function parseFakeScript(body: string): { work: FakeStep[]; review: FakeStep[]; supervise: FakeStep[] } {
  const m = /<fake>([\s\S]*?)<\/fake>/.exec(body);
  const noAdvice: FakeStep[] = [{ raw: '(fake 대본에 감독 의견이 없음)' }];
  if (!m) return { work: [{}], review: [{ verdict: 'pass' }], supervise: noAdvice };
  const s = JSON.parse(m[1]!);
  return { work: s.work?.length ? s.work : [{}], review: s.review?.length ? s.review : [{ verdict: 'pass' }], supervise: s.supervise?.length ? s.supervise : noAdvice };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((res) => {
    // 이미 끊긴 신호면 기다리지 않는다(abort 사건은 다시 오지 않는다).
    if (signal.aborted) return res();
    const t = setTimeout(res, ms);
    signal.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true });
  });
}

export const fakeRunner: Runner = {
  async run(req: RunRequest): Promise<RunResult> {
    const log = (s: string) => appendFileSync(req.logPath, `${s}\n`);
    mkdirSync(dirname(req.logPath), { recursive: true });
    let script;
    try {
      script = parseFakeScript(req.task.body);
    } catch (e) {
      return { ok: false, exitCode: 1, finalText: '', failureClass: 'error', failureDetail: `fake 대본을 읽을 수 없습니다: ${(e as Error).message}` };
    }
    const steps = req.purpose === 'supervise' ? script.supervise : req.mode === 'review' ? script.review : script.work;
    const step = steps[Math.min(req.seq - 1, steps.length - 1)]!;
    log(`[fake] mode=${req.mode} seq=${req.seq} account=${req.account?.name ?? '-'} step=${JSON.stringify(step)}`);
    // 받은 지시문은 엔진이 runner.run 직전에 `${logPath}.prompt.txt`로 남긴다(src/engine/promptlog.ts) — 시험은 그것을 읽는다.
    req.onSpawn?.(process.pid);
    if (req.purpose === 'supervise') for (const [p, c] of Object.entries(step.write ?? {})) writeFileSync(join(req.cwd, p), c);
    for (const [p, c] of Object.entries(step.early ?? {})) writeFileSync(join(req.cwd, p), c);
    if (step.progress) {
      // 프로세스가 떴다는 알림(모델 응답 아님) → 잠시 뒤 모델의 첫 응답.
      req.onProgress?.({ activity: '시작함' });
      if (step.pre) await sleep(step.pre, req.signal);
      if (!req.signal.aborted) req.onProgress?.({ activity: step.progress, reply: true });
    }
    for (let i = 0; i < (step.steps ?? 0); i++) req.onProgress?.({ activity: `도구 ${i + 1}`, step: true, reply: true });
    if (step.sleep) await sleep(step.sleep, req.signal);
    while (step.hold && !existsSync(step.hold) && !req.signal.aborted) await sleep(20, req.signal);
    if (req.signal.aborted) {
      if (step.linger) await new Promise((r) => setTimeout(r, step.linger));
      return { ok: false, exitCode: null, finalText: '', failureClass: 'cancelled', failureDetail: '취소됨' };
    }

    if (req.purpose === 'supervise') {
      if (step.exit === 'rate_limit') return { ok: false, exitCode: 1, finalText: '', failureClass: 'rate_limit', failureDetail: '429 usage limit reached (fake)', releaseAt: step.reset !== undefined ? Date.now() + step.reset : null };
      if (step.exit === 'auth') return { ok: false, exitCode: 1, finalText: '', failureClass: 'auth', failureDetail: '401 OAuth token has expired (fake)' };
      if (step.exit === 'error') return { ok: false, exitCode: 1, finalText: '', failureClass: 'error', failureDetail: step.say ?? '알 수 없는 오류 (fake)' };
      if (step.raw !== undefined) return { ok: true, exitCode: 0, finalText: step.raw };
      return { ok: true, exitCode: 0, finalText: `감독 의견입니다.\n\`\`\`json\n${JSON.stringify(step.advice ?? {})}\n\`\`\`` };
    }

    if (req.mode === 'review') {
      if (step.write) for (const [p, c] of Object.entries(step.write)) writeFileSync(join(req.cwd, p), c);
      if (step.raw !== undefined) return { ok: true, exitCode: 0, finalText: step.raw };
      const verdict = { verdict: step.verdict ?? 'pass', resolved: step.resolved ?? [], blocking: step.blocking ?? [], advisory: step.advisory ?? [] };
      return { ok: true, exitCode: 0, finalText: `검토 결과입니다.\n\`\`\`json\n${JSON.stringify(verdict)}\n\`\`\`` };
    }

    for (const [p, c] of Object.entries(step.write ?? {})) {
      const full = resolve(req.cwd, p);
      if (!full.startsWith(resolve(req.cwd))) continue;
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, c);
      log(`[fake] write ${p}`);
    }
    for (const l of step.log ?? []) log(l);
    for (const p of step.delete ?? []) rmSync(resolve(req.cwd, p), { force: true });
    const exit = step.exit ?? 'ok';
    const used = { ...(step.usage ? { usage: step.usage } : {}), ...(step.cost !== undefined ? { costUsd: step.cost } : {}), ...(step.rateLimits ? { rateLimits: step.rateLimits } : {}) };
    if (exit === 'ok') return { ok: true, exitCode: 0, finalText: step.say ?? '작업을 마쳤습니다(fake).', ...used };
    if (exit === 'rate_limit') return { ok: false, exitCode: 1, finalText: '', failureClass: 'rate_limit', failureDetail: '429 usage limit reached (fake)', releaseAt: step.reset !== undefined ? Date.now() + step.reset : null };
    if (exit === 'auth') return { ok: false, exitCode: 1, finalText: '', failureClass: 'auth', failureDetail: '401 OAuth token has expired (fake)' };
    return { ok: false, exitCode: 1, finalText: step.say ?? '', failureClass: 'error', failureDetail: step.say ?? '알 수 없는 오류 (fake)', ...used };
  },
};
