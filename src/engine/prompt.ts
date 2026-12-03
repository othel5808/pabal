import type { Row } from '../core/db.ts';

const SCOPE_LABEL: Record<string, string> = { global: '공통', profile: '프로필', project: '프로젝트', project_profile: '프로젝트×프로필' };

/** 앞 작업 리뷰의 권고 한 건을 지시문에 실을 때의 길이 상한(글자). 개수 상한은 recentAdvisories(ADVISORY_LIMIT)가 정한다. */
const ADVISORY_CLIP = 200;

/**
 * rules: 프로젝트 기준 문서에서 만든 "## 이 프로젝트의 작업 기준" 절(src/engine/rules.ts의 rulesSection). 없으면 싣지 않는다.
 * common: 프로젝트 공통 지시문(기준 브랜치의 common_brief 글, 길이 상한 처리를 마친 것). 본문 바로 뒤 · "## 작업 규칙" 앞에 붙는다 —
 *   본문과 같은 자리(요청)에 들어가고, 작업 규칙 · 지침 · 피드백 절은 그 뒤에 그대로 온다.
 */
export function buildWorkPrompt(o: { task: Row; project: Row; profile: Row; lessons: Row[]; advisories?: Row[]; comments: Row[]; isGit: boolean; rules?: string | null; common?: string | null }): string {
  const { task, project, profile } = o;
  const parts: string[] = [];
  if (profile.instructions) parts.push(profile.instructions.trim());
  parts.push(`# 작업 ${task.id}: ${task.title}`);
  if (task.body) parts.push(task.body.replace(/<fake>[\s\S]*?<\/fake>/g, '').trim());
  if (o.common) parts.push(o.common.replace(/<fake>[\s\S]*?<\/fake>/g, '').trim());

  const rules: string[] = [];
  if (o.isGit) {
    rules.push(`지금 폴더는 이 작업 전용 worktree다(브랜치 ${task.branch}, 기준 ${project.base_branch}). 이 폴더 안에서만 고친다.`);
    rules.push('git push, PR 만들기 같은 외부 공개 동작은 하지 않는다(차단돼 있다). 반영은 시스템이 검증을 통과한 뒤에 한다.');
    rules.push('커밋은 하지 않아도 된다. 끝나면 시스템이 변경을 커밋한다.');
  } else {
    rules.push(`작업 폴더는 ${project.path} 이다.`);
  }
  if (project.verify.length) rules.push(`완료 판정은 네 보고가 아니라 시스템이 직접 돌리는 검증 명령의 결과로 한다: ${project.verify.map((c: string) => `\`${c}\``).join(', ')}`);
  if (project.protected.length) rules.push(`보호 경로(${project.protected.join(', ')})를 바꾸면 사용자 승인이 필요하다. 검증을 통과시키려고 테스트를 고치거나 끄지 않는다.`);
  if (o.isGit && project.rules_file) rules.push(`이 프로젝트의 기준 문서(${project.rules_file})를 바꾸면 사용자 승인이 필요하다.`);
  if (o.isGit && project.common_brief) rules.push(`이 프로젝트의 공통 지시문(${project.common_brief})을 바꾸면 사용자 승인이 필요하다.`);
  rules.push('요청 범위 밖은 건드리지 않는다. 마지막 메시지에 무엇을 왜 바꿨는지 짧게 적는다.');
  parts.push(`## 작업 규칙\n${rules.map((r) => `- ${r}`).join('\n')}`);
  if (o.rules) parts.push(o.rules);

  if (o.lessons.length) parts.push(`## 지침 (이전 작업에서 배운 것)\n${o.lessons.map((l) => `- [${SCOPE_LABEL[l.scope]}] ${l.text}`).join('\n')}`);
  if (o.advisories?.length) {
    const clip = (s: string) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > ADVISORY_CLIP ? `${t.slice(0, ADVISORY_CLIP - 1)}…` : t; };
    parts.push(`## 앞 작업 리뷰의 권고 (참고)\n같은 프로젝트의 앞 작업이 반영될 때 리뷰가 남긴 권고다. 이 작업의 범위에 들어가는 것만 참고하고, 범위 밖이면 손대지 않는다.\n${o.advisories.map((f) => `- ${clip(f.text)} (작업 ${f.task_id})`).join('\n')}`);
  }
  if (task.feedback) parts.push(`## 이전 시도에서 돌아온 것 (${task.attempt + 1}번째 시도)\n이 폴더에는 이전 시도의 변경이 그대로 있다. 아래 문제를 고쳐라.\n\n${task.feedback}`);
  if (o.comments.length) parts.push(`## 사용자 추가 지시\n${o.comments.map((c) => `- ${c.body}`).join('\n')}`);
  return parts.join('\n\n');
}

/**
 * rules: 프로젝트 기준 문서에서 만든 "## 이 프로젝트의 검토 기준" 절. "판정 기준" 앞에 싣는다. 출력 형식 절은 언제나 맨 뒤다.
 */
export function buildReviewPrompt(o: { task: Row; project: Row; reviewer: Row; diff: string; stat: string; open: Row[]; round: number; evidence: Row[]; rules?: string | null }): string {
  const { task } = o;
  const parts: string[] = [];
  if (o.reviewer.instructions) parts.push(o.reviewer.instructions.trim());
  parts.push(
    `# 독립 리뷰 — 작업 ${task.id} (${o.round}회차)\n너는 이 변경을 만든 작업자와 다른 리뷰어다. 지금 폴더(읽기 전용으로 다룬다)에 변경이 적용돼 있다. 파일을 고치지 않는다.`,
  );
  parts.push(`## 작업 요청\n**${task.title}**\n\n${(task.body ?? '').replace(/<fake>[\s\S]*?<\/fake>/g, '').trim()}`);
  if (o.evidence.length) parts.push(`## 시스템이 수집한 검증 결과\n${o.evidence.map((e) => `- \`${e.command}\` → ${e.passed ? '통과' : '실패'} (종료 코드 ${e.exit_code})`).join('\n')}`);
  parts.push(`## 변경 요약\n\`\`\`\n${o.stat}\n\`\`\``);
  parts.push(`## 변경 내용 (기준 ${o.project.base_branch} 대비)\n\`\`\`diff\n${o.diff}\n\`\`\``);
  if (o.open.length) {
    parts.push(
      `## 이전 회차의 막는 결함 — 먼저 해결 여부를 판정한다\n${o.open.map((f) => `- [${f.id}] ${f.text}`).join('\n')}\n\n해결된 것은 "resolved"에 id를 넣고, 아직 남은 것은 넣지 않는다(다시 적지 않아도 열린 채로 남는다).`,
    );
  }
  if (o.rules) parts.push(o.rules);
  parts.push(
    [
      '## 판정 기준',
      '- **막는 결함(blocking)**: 요청과 다르게 동작함, 버그·회귀, 테스트를 무력화함, 보안·데이터 손실 위험. 이것만 반영을 막는다.',
      '- 막는 결함에는 재현 조건("어떤 입력 · 조작 → 어떤 잘못된 결과")과 해결 조건("무엇이 되면 해결인가")을 함께 적는다. 적지 못하면 권고로 낸다.',
      '- **권고(advisory)**: 취향, 범위 밖 개선, 사소한 정리. 반영을 막지 않는다.',
      '- 1회차에 변경 전체를 본다. 2회차부터는 이전 막는 결함의 해결 여부를 먼저 보고, 새 막는 결함은 이번 수정으로 새로 생겼거나 중대한 것(비밀값 유출 · 데이터 손실 · 승인 없는 외부 동작 · 권한 넓어짐)만 낸다.',
      '- 요청의 다른 요구와 부딪히는 지적은 결함 설명 맨 앞에 "[정해야 함]"을 붙인다. 작업자가 고칠 일이 아니라 사람이 정할 일로 넘어간다.',
      '',
      '## 출력',
      '설명 뒤에, 마지막에 아래 형식의 JSON 코드 블록 하나를 반드시 붙인다.',
      '```json',
      '{"verdict": "pass" | "block", "resolved": ["<이전 결함 id>"], "blocking": ["<결함 설명>"], "advisory": ["<권고>"]}',
      '```',
    ].join('\n'),
  );
  return parts.join('\n\n');
}

export interface Verdict {
  verdict: 'pass' | 'block';
  resolved: string[];
  blocking: string[];
  advisory: string[];
}

/** 리뷰어 출력에서 판정 JSON을 꺼낸다. 형식이 틀리면 null(추측하지 않는다). */
export function parseVerdict(text: string): Verdict | null {
  const candidates: string[] = [];
  for (const m of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)) candidates.push(m[1]!);
  const brace = text.lastIndexOf('{"verdict"');
  if (brace >= 0) candidates.push(text.slice(brace));
  for (const c of candidates.reverse()) {
    try {
      const j = JSON.parse(c.trim());
      if (j && (j.verdict === 'pass' || j.verdict === 'block')) {
        const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : (x?.text ?? JSON.stringify(x)))).filter(Boolean) : []);
        return { verdict: j.verdict, resolved: list(j.resolved), blocking: list(j.blocking), advisory: list(j.advisory) };
      }
    } catch {}
  }
  return null;
}
