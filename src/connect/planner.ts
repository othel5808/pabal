// 11단계 활용의 주기 실행: 서버(iris serve)가 돌 때 짧은 간격으로 깨어 아침 요약(brief.ts)이 때가 됐는지 보고,
// 에이전트 판단을 켰으면 판단 대기인 메일의 할 일 제안(todo-suggest.ts)을 돌린다. 일정 충돌은 캘린더 동기화 뒤에 돈다(calendar.ts).
// 서버가 꺼져 있던 동안 지난 아침 요약 시각은 켜진 뒤의 동기화(켜진 뒤 처음에는 간격을 기다리지 않고 돈다)가 한 번씩 돈 다음 한 번 보낸다(정한 늦은 시각 전에 켜졌을 때만).
import type { Db } from '../core/db.ts';
import { emit } from '../core/events.ts';
import { now } from '../core/util.ts';
import { briefTick } from './brief.ts';
import { runAgentSuggestions } from './todo-suggest.ts';

export function startPlanner(db: Db, everyMs = 30_000): () => void {
  let busy = false;
  // 켜진 때: 아침 요약은 이 뒤의 메일 · 캘린더 동기화를 반영한 다음에 보낸다(brief.ts briefTick).
  const startedAt = now();
  const ac = new AbortController();
  const fail = (what: string, e: unknown) => {
    try {
      emit(db, { type: 'planner.failed', actor: 'engine', message: `${what} 오류: ${(e as Error).message.slice(0, 250)}`, data: {} });
    } catch {}
  };
  const run = (): void => {
    if (busy) return;
    busy = true;
    void (async () => {
      try {
        await briefTick(db, { signal: ac.signal, syncedAfter: startedAt });
      } catch (e) {
        fail('아침 요약', e);
      }
      try {
        await runAgentSuggestions(db, { signal: ac.signal });
      } catch (e) {
        fail('할 일 제안(에이전트 판단)', e);
      }
    })().finally(() => { busy = false; });
  };
  const first = setTimeout(run, 4000);
  const timer = setInterval(run, everyMs);
  timer.unref();
  first.unref();
  return () => { clearTimeout(first); clearInterval(timer); ac.abort(); };
}
