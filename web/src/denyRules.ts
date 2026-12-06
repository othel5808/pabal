// 웹의 막는 규칙 표시(막는 규칙 4/4 — 작업 t_p0rp139a): 시스템 화면의 "막는 규칙" 칸과 대화 기록의 거부 표시.
// 화면 없이 시험한다(test/deny-web.test.ts). 서버 쪽 정본은 src/core/deny-rules.ts · src/core/url-guard.ts이고,
// 여기는 서버가 준 값(GET /api/deny, 대화 기록의 도구 결과)을 글로 옮기기만 한다.

/** GET /api/deny · 바꾸는 POST · DELETE의 응답. */
export interface DenyInfo {
  rules: {n: number; pattern: string}[];
  sites: {n: number; site: string}[];
  /** 사설망 · 루프백을 막는가(기본 true). 메타데이터 · 링크 로컬은 이 값과 상관없이 늘 막힌다. */
  block_private: boolean;
  /** 지금 프로필 가운데 명령 규칙이 닿지 않는 실행기(대화 · 큐 작업). */
  gaps: {chat: string[]; queue: string[]};
  /** gaps를 사람이 읽는 한 줄(서버 denyGapText). */
  gap_text: string;
}

/** 걸린 규칙: 번호(1부터)와 사용자가 적은 패턴. */
export interface DenyHit {
  n: number;
  pattern: string;
}

// 서버의 거부 글(src/core/deny-rules.ts denyRuleReason)과 같은 꼴. native는 "실행하지 않았습니다: " 뒤에, CLI 실행기는 그 글을 그대로 받는다.
const HIT_RE = /사용자가 정한 막는 규칙 (\d+)번\("([\s\S]*)"\)에 걸려 실행하지 않았습니다/;

const resultText = (content: unknown): string => {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(c => (c && typeof c === 'object' && typeof (c as {text?: unknown}).text === 'string' ? (c as {text: string}).text : '')).join('\n');
  return '';
};

/** 대화 기록의 도구 결과가 막는 규칙으로 거부된 것이면 걸린 규칙, 아니면 null. 성공한 결과는 보지 않는다. */
export function denyHitInResult(result: {is_error?: unknown; content?: unknown} | null | undefined): DenyHit | null {
  if (!result?.is_error) return null;
  const m = HIT_RE.exec(resultText(result.content));
  return m ? {n: Number(m[1]), pattern: m[2]!} : null;
}

/** 시스템 화면에 띄울 "규칙이 닿지 않는 실행기" 한 줄: 명령 규칙이 하나라도 있고 닿지 않는 실행기가 있을 때만. */
export function denyGapNotice(info: DenyInfo | null | undefined): string | null {
  if (!info?.rules.length) return null;
  if (!info.gaps.chat.length && !info.gaps.queue.length) return null;
  return info.gap_text;
}

/** 사설망 · 루프백 스위치 아래에 보일 한 단락(무엇이 막히는지). */
export function urlBlockText(blockPrivate: boolean): string {
  const always = '클라우드 메타데이터 주소와 링크 로컬 주소(169.254.x.x · fe80::)는 이 스위치와 상관없이 늘 막습니다.';
  const tools = '대상: 대화 도구 web_fetch와, 설정에 적은 주소로 접속하는 웹 검색(SearXNG) · 미디어 생성 · HTTP MCP 서버 — 이 셋은 설정에 직접 적은 호스트면 사설망 · 루프백이라도 지나갑니다. 리다이렉트로 옮겨 간 주소도 같은 검사를 합니다. 셸 명령 안의 접속(curl 등)은 보지 않습니다 — 그것은 명령 규칙으로 막으세요.';
  return blockPrivate
    ? `지금 막음(기본) — 대화 도구가 이 컴퓨터(127.0.0.1 · localhost)와 사설망(10.x · 172.16~31.x · 192.168.x 등) 주소에 접속하지 않습니다. 로컬 개발 서버를 web_fetch로 읽으려면 풀어야 합니다. ${always} ${tools}`
    : `지금 풀림 — 대화 도구가 이 컴퓨터와 사설망 주소에도 접속할 수 있습니다. ${always} ${tools}`;
}
