// 프로젝트별 · 저장소별 동시 수(개선 후보 11). 이름 · 값 · 설계는 지시서를 쓴 에이전트가 정한 것이다(사용자 결정 아님).
//
// - 프로젝트 동시 수(projects.parallel, 0 ~ 20, 0 = 상한 없음): 그 프로젝트의 작업이 동시에 차지할 수 있는 단계 수.
// - 저장소 동시 수(설정 repo_parallel, 0 ~ 20, 0 = 상한 없음): 같은 저장소(반영 차례와 같은 정규화 — git.repoIdentity)를 쓰는 프로젝트들의 작업이 동시에 차지할 수 있는 단계 수.
// 세는 것은 전역 슬롯(max_parallel)이 세는 것과 같다: 돌고 있는 작업 단계(작업 · 검증 · 리뷰 · 반영). 멈춤 감독 실행은 세지 않는다.
// verify_parallel(같은 저장소의 검증 차례)은 따로 걸린다 — 둘 다 지켜야 돈다.
//
// 판정(limitWait)은 순수 함수다. 엔진(src/engine/engine.ts)은 자기가 돌리는 작업으로, 뿌리 원인(src/core/blockers.ts)은 DB의 실행 중 작업으로 같은 함수를 부른다.
import type { Db } from './db.ts';
import { repoIdentity } from '../engine/git.ts';

/** 프로젝트 경로 → 저장소 정체. git을 틱마다 띄우지 않게 경로별로 한 번만 계산해 기억한다(경로가 바뀌면 새 열쇠라 다시 계산). */
const repoCache = new Map<string, string>();

export function repoKey(path: string): string {
  let k = repoCache.get(path);
  if (k === undefined) {
    k = repoIdentity(path);
    repoCache.set(path, k);
  }
  return k;
}

export interface LimitProject {
  path: string;
  /** 프로젝트 동시 수(0 = 상한 없음). */
  parallel: number;
}

export interface LimitHolder {
  id: string;
  project_id: string;
}

export interface LimitWait {
  scope: 'project' | 'repo';
  limit: number;
  /** 상한을 채우고 있는(돌고 있는) 작업들. */
  holders: string[];
}

export interface LimitConfig {
  projects: Map<string, LimitProject>;
  repoParallel: number;
}

/** 상한 판정에 필요한 설정을 읽는다. 상한이 하나도 걸려 있지 않으면 null — 부르는 쪽은 아무것도 하지 않는다(기본값에서 지금과 같은 동작). */
export function limitConfig(db: Db, repoParallel: number): LimitConfig | null {
  const rows = db.all<{ id: string; path: string; parallel: number }>('SELECT id, path, parallel FROM projects');
  if (repoParallel <= 0 && !rows.some((r) => r.parallel > 0)) return null;
  return { projects: new Map(rows.map((r) => [r.id, { path: r.path, parallel: r.parallel }])), repoParallel };
}

/**
 * 작업 task가 지금 시작하면 프로젝트 · 저장소 상한을 넘는가. holders는 지금 돌고 있는 작업들(task 자신이 있으면 빼고 센다).
 * 프로젝트 상한을 먼저 본다. 넘지 않으면 null.
 */
export function limitWait(cfg: LimitConfig, task: LimitHolder, holders: Iterable<LimitHolder>): LimitWait | null {
  const p = cfg.projects.get(task.project_id);
  if (!p) return null;
  const others = [...holders].filter((h) => h.id !== task.id);
  if (p.parallel > 0) {
    const same = others.filter((h) => h.project_id === task.project_id);
    if (same.length >= p.parallel) return { scope: 'project', limit: p.parallel, holders: same.map((h) => h.id) };
  }
  if (cfg.repoParallel > 0) {
    const key = repoKey(p.path);
    const same = others.filter((h) => {
      const hp = cfg.projects.get(h.project_id);
      return hp !== undefined && (hp.path === p.path || repoKey(hp.path) === key);
    });
    if (same.length >= cfg.repoParallel) return { scope: 'repo', limit: cfg.repoParallel, holders: same.map((h) => h.id) };
  }
  return null;
}

/** 대기열 작업의 사유 글. 도는 작업이 바뀌어도 글은 같다 — 사건은 상한 종류 · 값이 바뀔 때만 남는다. */
export function limitReason(w: LimitWait): string {
  return `${w.scope === 'project' ? '프로젝트' : '저장소'} 동시 수 ${w.limit}에 닿아 기다림`;
}
