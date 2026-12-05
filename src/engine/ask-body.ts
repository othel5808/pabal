// 엔진이 확인함에 올리는 요청 글의 본문 틀 — 용건 먼저, 아래는 짧은 보고서(src/core/report-format.ts의 REPORT_FORMAT과 같은 형식).
import type { InboxOption } from '../core/tasks.ts';
import type { Row } from '../core/db.ts';

/**
 * 첫 줄은 "무엇을 정해 주세요 — 고를 수 있는 것"(선택지 label에서 만든다). 그 아래 앞서 한 일 · 문제 · 고르면(선택지마다 "<label>: <효과>")
 * · 확인하지 못한 것을 한 줄씩, 긴 원문(오류 출력 · 결함 목록 등)은 맨 아래에 그대로 붙인다.
 * "고르면" 줄은 요청에 넘기는 선택지에서 만들어 본문과 선택지가 어긋나지 않게 한다(askUser가 effect 끝에 붙이는 메모 행방 문구는 넣지 않는다).
 */
export function askBody(a: { ask: string; before?: string; problem?: string; unknown?: string; detail?: string }, options: InboxOption[]): string {
  const head = `${a.ask} — ${options.map((o) => o.label).join(' · ')}`;
  const lines = [
    a.before ? `앞서 한 일: ${a.before}` : null,
    a.problem ? `문제: ${a.problem}` : null,
    `고르면:\n${options.map((o) => `- ${o.label}: ${o.effect.trim()}`).join('\n')}`,
    a.unknown ? `확인하지 못한 것: ${a.unknown}` : null,
  ].filter(Boolean);
  return [head, lines.join('\n'), a.detail?.trim() || null].filter(Boolean).join('\n\n');
}

/** 알림 · 목록에 옮길 때 쓰는 용건 줄(본문 첫 줄). */
export function askLine(body: string): string {
  return body.split('\n', 1)[0] ?? '';
}

/** 알림 "[확인 필요]" 글 — 첫 줄이 용건(본문 첫 줄), 그 아래 프로젝트 · 작업, 그 아래 덧붙일 줄(제목 · 사유 등). */
export function askNotice(project: Row, t: Row, body: string, ...rest: string[]): string {
  return [`**[확인 필요]** ${askLine(body)}`, `${project.name} · ${t.title} (${t.id})`, ...rest].join('\n');
}
