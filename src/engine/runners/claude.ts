// Claude Code CLI를 헤드리스로 부린다. 로그인·토큰 갱신은 CLI가 단독으로 맡고 Iris는 토큰을 읽지도 저장하지도 않는다(H-08).
import { exec } from '../exec.ts';
import { claudeResultUsage, rateLimitCollector } from '../tokens.ts';
import { classifyFailure, looksLikeAccountNotice, unrecognizedModel, withoutRateLimitEvents, sayBrief, toolBrief, type Runner, type RunRequest, type RunResult } from './types.ts';

export const claudeRunner: Runner = {
  async run(req: RunRequest): Promise<RunResult> {
    const args = ['-p', '--output-format', 'stream-json', '--verbose'];
    if (req.model) args.push('--model', req.model);
    const extra: string[] = req.profile.runner_args ?? [];
    if (req.mode === 'review') {
      // 리뷰어는 읽기만 한다.
      args.push('--permission-mode', 'plan');
    } else if (!extra.includes('--permission-mode')) {
      args.push('--permission-mode', 'acceptEdits');
      if (!extra.includes('--allowedTools') && !extra.includes('--allowed-tools')) args.push('--allowedTools', 'Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep');
    }
    // 외부 공개 동작은 도구 권한으로 막는다(H-20). 환경 쪽 차단(push URL·gh 대리 실행)과 겹쳐 둔다.
    args.push('--disallowedTools', 'Bash(git push:*)', 'Bash(gh pr create:*)', 'Bash(gh pr merge:*)', 'Bash(gh repo create:*)', 'Bash(gh release create:*)');
    if (req.mode !== 'review') args.push(...extra);

    const env = { ...req.env };
    if (req.account?.config_dir) env.CLAUDE_CONFIG_DIR = req.account.config_dir;

    let finalText = '';
    let resultSeen = false;
    let isError = false;
    let cost: number | null = null;
    let usage: ReturnType<typeof claudeResultUsage> = null;
    let model: string | null = null;
    const texts: string[] = [];
    const errors: string[] = [];
    // 계정 한도 사용률(rate_limit_event): 창마다 마지막 관측. 어느 끝으로 끝나든 결과에 싣는다.
    const limits = rateLimitCollector();
    const r = await exec({
      cmd: 'claude', args, sandbox: req.sandbox, cwd: req.cwd, env, stdin: req.prompt, outPath: req.logPath, timeoutMs: req.timeoutMs, signal: req.signal, onSpawn: req.onSpawn,
      onLine: (line) => {
        if (!line.startsWith('{')) return;
        try {
          const ev = JSON.parse(line);
          // CLI가 붙이는 오류 종류(authentication_failed, rate_limit 등)를 분류에 쓴다.
          if (typeof ev.error === 'string') errors.push(ev.error);
          if (ev.type === 'rate_limit_event') limits.see(ev);
          else if (ev.type === 'system' && ev.subtype === 'init' && typeof ev.model === 'string') {
            model = ev.model;
            req.onProgress?.({ model: ev.model, activity: '시작함' });
          } else if (ev.type === 'assistant') {
            // 한도에 닿으면 CLI가 모델 대신 만든 글("…usage limit reached|…", model "<synthetic>")을 assistant로 낸다. 그것은 모델 응답이 아니다.
            const real = ev.message?.model !== '<synthetic>' && typeof ev.error !== 'string';
            for (const c of ev.message?.content ?? []) {
              if (c.type === 'text' && c.text) {
                texts.push(c.text);
                req.onProgress?.({ activity: sayBrief(c.text), reply: real && !looksLikeAccountNotice(c.text) });
              } else if (c.type === 'tool_use') req.onProgress?.({ activity: toolBrief(String(c.name), c.input), step: true, reply: real });
            }
          } else if (ev.type === 'result') {
            resultSeen = true;
            isError = Boolean(ev.is_error);
            if (typeof ev.result === 'string') finalText = ev.result;
            if (typeof ev.total_cost_usd === 'number') cost = ev.total_cost_usd;
            usage = claudeResultUsage(ev) ?? usage;
          }
        } catch {}
      },
    });
    if (!finalText) finalText = texts.at(-1) ?? '';
    if (r.aborted) return { ok: false, exitCode: r.code, finalText, failureClass: 'cancelled', failureDetail: '취소됨', costUsd: cost, usage, model, rateLimits: limits.list() };
    if (r.timedOut) return { ok: false, exitCode: r.code, finalText, failureClass: 'timeout', failureDetail: `제한 시간(${Math.round(req.timeoutMs / 60000)}분) 초과`, costUsd: cost, usage, model, rateLimits: limits.list() };
    if (r.spawnError) return { ok: false, exitCode: null, finalText, failureClass: 'error', failureDetail: `claude 실행 실패: ${r.spawnError}`, rateLimits: limits.list() };
    if (r.code === 0 && resultSeen && !isError) return { ok: true, exitCode: 0, finalText, costUsd: cost, usage, model, rateLimits: limits.list() };
    // 관측 줄(rate_limit_event)은 실패의 근거가 아니다 — 빼고 나서 꼬리를 자르고 분류한다.
    const output = withoutRateLimitEvents(r.output);
    const blob = `${errors.join('\n')}\n${finalText}\n${output.slice(-4000)}`;
    // 모델 이름을 못 알아본 것은 계정 한도 · 로그인 문제가 아니다 — 먼저 가려 쉬운 말로 알린다.
    const badModel = unrecognizedModel(blob, req.model);
    if (badModel) return { ok: false, exitCode: r.code, finalText, failureClass: 'error', failureDetail: badModel, costUsd: cost, usage, model, rateLimits: limits.list() };
    const { cls, releaseAt } = classifyFailure(blob);
    return { ok: false, exitCode: r.code, finalText, failureClass: cls, failureDetail: (finalText || output.slice(-600)).trim().slice(0, 800), releaseAt, costUsd: cost, usage, model, rateLimits: limits.list() };
  },
};
