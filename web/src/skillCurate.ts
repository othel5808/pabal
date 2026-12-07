// 스킬 자동 정리(서버 src/core/skill-curator.ts)를 스킬 화면(pages/Harness.tsx SkillsPage)에 보일 글. React 없이 — 시험(test/skill-curate-web.test.ts)이 직접 부른다.
// 글은 iris skill list · iris skill curate status(src/cli/extra.ts)와 같은 말을 쓴다.

import {ro} from './settingLine.ts';

type Row = Record<string, any>;

export const STAGE_LABEL: Record<string, string> = {active: '쓰는 중', stale: '묵힘', archived: '보관'};

/** 정리 대상(에이전트가 만든 전역 스킬)인가. 서버가 stage를 붙인 것만 대상이다. */
export const isCurated = (s: Row): boolean => s.scope === 'global' && s.origin === 'agent' && typeof s.stage === 'string';

/** 출처 칸의 글. 마켓 → "출처 · 신뢰", 프로젝트 → "프로젝트", 에이전트가 만든 것 → "에이전트가 만듦",
 *  그 밖(origin unknown) → "출처 확인 못 함" — 손으로 넣은 스킬과 이 기능 전에 에이전트가 만든 스킬(예전 기록에 지문이 없다)을
 *  가릴 수 없으므로 "직접 만듦"이라 단정하지 않는다. 둘 다 정리 대상이 아니다. */
export function skillSourceText(s: Row, trust: Record<string, string>): string {
  if (s.market) return `${s.market.source} · ${trust[s.market.trust_level] ?? s.market.trust_level}`;
  if (s.scope === 'project') return '프로젝트';
  if (isCurated(s)) return '에이전트가 만듦';
  if (s.origin === 'market') return '마켓 · 정리 대상 아님';
  return '출처 확인 못 함 · 정리 대상 아님';
}

/** 마지막으로 쓰인 때: load_skill 기록(last_used)과 정리 기록(last_used_at — CLI 실행기 · 큐 작업자의 SKILL.md 읽기 포함) 가운데 늦은 것. */
export function lastUsedAt(s: Row): number | null {
  return Math.max(s.last_used ?? 0, s.last_used_at ?? 0) || null;
}

/** 정리 설정 한 줄. */
export function curateSettingsText(st: {enabled: boolean; stale_days: number; archive_days: number; every_days: number}): string {
  const rule = `마지막으로 쓰인 뒤(쓰인 적 없으면 만든 뒤) ${st.stale_days}일이면 묵힘, ${st.archive_days}일이면 보관`;
  return st.enabled ? `켜짐 — ${rule}. iris serve 안에서 ${st.every_days}일마다 돕니다.` : `꺼짐 — 자동으로 돌지 않습니다(미리 보기 · 지금 돌리기는 됩니다). 켜면: ${rule}, ${st.every_days}일마다.`;
}

/** 마지막으로 돈 정리의 요약(시각은 화면이 따로 보인다). 돈 적이 없으면 첫 실행 안내. */
export function lastRunText(lr: Row | null | undefined): string {
  if (!lr) return '아직 돈 적이 없습니다. 서버가 켜진 뒤 주기 하나를 기다린 다음 처음 돕니다.';
  return `${lr.auto ? '자동' : '사람이 돌림'} — 옮김 ${lr.moved.length} · 건너뜀 ${lr.skipped.length} · 못 함 ${lr.failed.length}`;
}

/** 옮김 한 줄의 단계 글: "쓰는 중에서 보관으로". */
export const moveText = (m: Row): string => { const to = STAGE_LABEL[m.to] ?? m.to; return `${STAGE_LABEL[m.from] ?? m.from}에서 ${to}${ro(to)}`; };

/** 돌리기 · 미리 보기 결과의 머리 글. 미리 보기면 "옮기지 않았다"가 먼저 온다. */
export function curateResultTitle(r: Row): string {
  if (r.dryRun) return r.moved.length ? `미리 보기 — 옮기지 않았습니다. 지금 돌리면 ${r.moved.length}개를 옮깁니다.` : '미리 보기 — 옮길 스킬이 없습니다.';
  return r.moved.length ? `정리를 돌았습니다 — ${r.moved.length}개를 옮겼습니다.` : '정리를 돌았습니다 — 옮긴 스킬이 없습니다.';
}
