// 큐 작업을 하네스 본체(대화 루프)로 실행한다. 한 작업의 재시도는 같은 세션에서 이어 가므로 앞선 맥락을 잃지 않는다.
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Db } from '../../core/db.ts';
import { createSession, getSession, patchSession } from '../../core/sessions.ts';
import { runTurn } from '../../agent/loop.ts';
import { fixedCall, routedCall } from '../../agent/runner.ts';
import { ProviderError } from '../../agent/types.ts';
import type { Runner, RunRequest, RunResult } from './types.ts';
import { RUN_MARK } from '../leftover.ts';

export function nativeRunner(db: Db): Runner {
  return {
    async run(req: RunRequest): Promise<RunResult> {
      if (!req.account) return { ok: false, exitCode: null, finalText: '', failureClass: 'error', failureDetail: 'native 실행기 프로필에 계정이 없습니다.' };
      mkdirSync(dirname(req.logPath), { recursive: true });
      const log = (s: string) => appendFileSync(req.logPath, `${s}\n`);
      const review = req.mode === 'review';
      // 작업은 작업마다 세션 하나를 이어 쓰고, 리뷰는 회차마다 새 세션에서 본다(앞선 판단에 끌려가지 않게).
      // 작업자를 바꾼 뒤의 첫 실행(freshSession)은 앞 대화를 잇지 않고 새 세션을 만든다. 그 뒤로는 가장 최근 세션을 이어 쓴다.
      const existing = review || req.freshSession ? undefined : db.get("SELECT id FROM sessions WHERE task_id = ? AND kind = 'task' AND profile_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1", req.task.id, req.profile.id);
      const want = req.model ?? req.profile.model ?? null;
      if (existing) {
        // 확인함에서 모델만 바꿔 다시 맡겼으면 이어 쓰는 세션의 모델도 바꾼다(그래야 다음 호출 · runs.model이 새 모델이다).
        const cur = getSession(db, existing.id);
        if ((cur.model ?? null) !== want) patchSession(db, existing.id, { model: want });
      }
      const session = existing
        ? getSession(db, existing.id)
        : createSession(db, {
            profile: req.profile.id, project: req.task.project_id, task_id: req.task.id, cwd: req.cwd, kind: review ? 'review' : 'task', unattended: true,
            // 리뷰어는 읽기만 한다. 작업자는 작업 폴더 안에서 수정·실행까지 하고, 외부·파괴적 동작은 막힌다.
            permission_mode: review ? 'plan' : 'auto', model: req.model ?? req.profile.model, title: `${review ? '리뷰' : '작업'}: ${req.task.title}`.slice(0, 80),
          }, 'engine');
      log(`[native] session=${session.id} mode=${req.mode} model=${session.model} account=${req.account.name}`);
      req.onSpawn?.(process.pid);
      if (session.model) req.onProgress?.({ model: String(session.model), activity: '시작함' });
      const timeout = AbortSignal.timeout(req.timeoutMs);
      const signal = AbortSignal.any([req.signal, timeout]);
      try {
        // 하네스 본체는 엔진 프로세스 안에서 돈다. 실행의 표식은 도구가 띄우는 프로세스의 환경으로 넘긴다(끝난 뒤 쓸어 내기).
        const mark = req.env?.[RUN_MARK];
        const r = await runTurn({
          db, env: mark ? { [RUN_MARK]: mark } : undefined, call: fixedCall(db, req.account, { profile_id: req.profile.id, session_id: session.id, task_id: req.task.id, project_id: req.task.project_id }), signal,
          callFor: (profileId, sessionId) => routedCall(db, profileId, { session_id: sessionId, project_id: req.task.project_id, task_id: req.task.id }),
          onEvent: (ev) => {
            if (ev.type === 'assistant') {
              for (const b of ev.content) {
                if (b.type !== 'text') continue;
                const text = (b as { text: string }).text;
                log(`\n[에이전트] ${text}`);
                // 공급자 API가 답을 돌려준 뒤에만 오는 이벤트다 — 모델 응답이 온 증거.
                if (text.trim()) req.onProgress?.({ activity: text.trim().split('\n')[0]!.slice(0, 160), reply: true });
              }
            } else if (ev.type === 'tool_start') {
              log(`  ⏺ ${ev.summary}`);
              req.onProgress?.({ activity: String(ev.summary).replace(/\s+/g, ' ').slice(0, 160), step: true, reply: true });
            }
            else if (ev.type === 'tool_end') log(`  ${ev.is_error ? '✗' : '✓'} ${ev.result.split('\n').slice(0, 12).join('\n    ').slice(0, 1200)}`);
            else if (ev.type === 'status') log(`  … ${ev.text}`);
          },
        }, session.id, req.prompt);
        const s = getSession(db, session.id);
        log(`\n[native] stop=${r.stop} 누적 토큰: 입력 ${s.input_tokens} · 출력 ${s.output_tokens}`);
        if (r.stop === 'cancelled') {
          if (timeout.aborted) return { ok: false, exitCode: null, finalText: r.text, failureClass: 'timeout', failureDetail: `제한 시간(${Math.round(req.timeoutMs / 60000)}분) 초과` };
          return { ok: false, exitCode: null, finalText: r.text, failureClass: 'cancelled', failureDetail: '취소됨' };
        }
        if (r.stop === 'end_turn') return { ok: true, exitCode: 0, finalText: r.text };
        const why = r.stop === 'denied' ? '승인되지 않은 동작이 이어져 도구 쓰기를 멈췄습니다(지켜보는 사용자가 없는 실행에서는 묻는 대신 막습니다)' : r.stop === 'budget' ? '모델 호출 한도에 도달해 중간 정리만 하고 멈췄습니다' : r.stop === 'refusal' ? '모델이 요청을 거절했습니다' : '출력 한도에서 응답이 잘렸습니다';
        return { ok: false, exitCode: 1, finalText: r.text, failureClass: 'error', failureDetail: `${why}.\n${r.text}`.slice(0, 2000) };
      } catch (e) {
        log(`\n[native] 오류: ${(e as Error).message}`);
        if (e instanceof ProviderError) {
          if (e.cls === 'rate_limit') return { ok: false, exitCode: 1, finalText: '', failureClass: 'rate_limit', failureDetail: e.message, releaseAt: e.releaseAt };
          if (e.cls === 'auth') return { ok: false, exitCode: 1, finalText: '', failureClass: 'auth', failureDetail: e.message };
        }
        return { ok: false, exitCode: 1, finalText: '', failureClass: 'error', failureDetail: (e as Error).message.slice(0, 1500) };
      }
    },
  };
}
