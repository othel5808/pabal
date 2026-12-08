import type { Row } from '../../core/db.ts';
import type { RateLimitSeen } from '../tokens.ts';

/** step_limit: 작업 단계 실행이 프로젝트의 걸음 상한(max_steps)을 넘어 엔진이 끊음 — 실행기가 아니라 엔진(runAgent)이 붙인다. 계정 문제가 아니다. */
export type FailureClass = 'rate_limit' | 'auth' | 'timeout' | 'cancelled' | 'error' | 'step_limit';

export interface RunRequest {
  mode: 'work' | 'review';
  /** review 모드로 도는 실행의 쓰임. supervise: 멈춤 감독(읽기 전용 · 지켜보지 않음 — 리뷰와 같은 제한). 없으면 리뷰. */
  purpose?: 'supervise';
  cwd: string;
  prompt: string;
  model: string | null;
  account: Row | null;
  /** 계정 없이 도는 실행이어도 실행 뒤 한도를 따로 읽을지(agy: 프로필에 계정이 없어도 등록된 agy 계정이 있으면 — 엔진이 그 계정들에 남긴다). */
  readLimits?: boolean;
  profile: Row;
  task: Row;
  /** 작업자에게 넘길 환경. 운영 데이터 경로와 외부 공개 통로가 빠져 있다. */
  env: NodeJS.ProcessEnv;
  logPath: string;
  timeoutMs: number;
  signal: AbortSignal;
  /** 앞 대화를 잇지 않고 새 대화로 시작한다(작업자를 바꾼 뒤 — src/core/task-pause.ts). 작업마다 세션을 이어 쓰는 native 실행기만 본다. */
  freshSession?: boolean;
  /** 이 작업의 같은 단계 실행 순번(1부터). */
  seq: number;
  onSpawn?: (pid: number) => void;
  /** 샌드박스 규칙 파일(프로젝트에 숨길 경로가 있을 때). 실행기는 CLI를 이 안에서 돌려야 한다. */
  sandbox?: string;
  /** 실행 중에 지금 무엇을 하는지 알린다. 보여 주기용이며 완료 판정에는 쓰지 않는다. */
  onProgress?: (p: RunProgress) => void;
}

export interface RunProgress {
  /** 지금 하는 일 한 줄(도구 호출 요약이나 에이전트가 한 말의 첫 줄). */
  activity?: string;
  /** 실제로 응답한 모델 이름. */
  model?: string;
  /** 도구 호출 하나를 시작했으면 true. */
  step?: boolean;
  /**
   * 모델의 응답이 실제로 왔다는 알림이면 true(모델이 한 말 · 모델이 고른 도구 호출).
   * 실행 시작 · 프로세스가 떴다는 알림, CLI가 스스로 만든 한도 안내 글에는 붙이지 않는다.
   * 한도가 풀렸는지 시험하는 실행에서 이것이 오면 엔진이 끝나기를 기다리지 않고 계정 상태를 푼다.
   */
  reply?: boolean;
}

/** 도구 호출을 한 줄로 줄인다: 이름과, 입력에서 사람이 알아볼 만한 값 하나. */
export function toolBrief(name: string, input: unknown): string {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const pick = ['command', 'file_path', 'path', 'Path', 'pattern', 'query', 'url', 'description', 'prompt'].map((k) => i[k]).find((v) => typeof v === 'string' && v);
  const text = `${name}${pick ? `: ${String(pick).replace(/\s+/g, ' ')}` : ''}`;
  return text.length > 160 ? `${text.slice(0, 159)}…` : text;
}

/** 에이전트가 한 말에서 보여 줄 한 줄. */
export function sayBrief(text: string): string {
  const line = text.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  return line.length > 160 ? `${line.slice(0, 159)}…` : line;
}

export interface RunResult {
  ok: boolean;
  exitCode: number | null;
  /** 작업자의 마지막 말. 자기보고일 뿐 완료 판정의 근거가 아니다. */
  finalText: string;
  failureClass?: FailureClass;
  failureDetail?: string;
  /** 한도 해제 시각을 알 수 있으면 채운다. */
  releaseAt?: number | null;
  costUsd?: number | null;
  /** 토큰 사용량(실행기가 알려 줄 때만). 모르면 비워 둔다 — 0으로 채우지 않는다. */
  usage?: RunUsage | null;
  /** 실제로 응답한 모델(알 수 있으면). */
  model?: string | null;
  /** 실행 중에 CLI가 알려 준 계정 한도 사용률(창마다 마지막 관측). 보여 주기용 — 한도 판단에는 쓰지 않는다. Claude(rate_limit_event)와 Codex(rate_limits — 출력 흐름 또는 rollout 파일)가 알려 준다. */
  rateLimits?: RateLimitSeen[];
  /** 실행 뒤 한도를 따로 읽는 실행기(agy의 `/usage`)가 그 읽기에 실패했을 때: 까닭과 고정 문구(CLI 출력 원문은 싣지 않는다). 꺼짐 · 쿨다운 · 취소는 실패가 아니다. */
  limitsReadError?: { reason: string; message: string };
}

/** 실행 한 번의 토큰: 새 입력 · 캐시 쓰기 · 캐시 읽기 · 출력. */
export interface RunUsage {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

export interface Runner {
  run(req: RunRequest): Promise<RunResult>;
}

const RATE_RE = /(usage limit|rate.?limit|hit your limit|limit reached|too many requests|\b429\b|quota exceeded|overloaded|exceeded your current quota)/i;
const AUTH_RE = /(invalid api key|please run \/login|not logged in|oauth (token|session) (has )?(expired|revoked)|failed to authenticate|authentication[_ ](error|failed)|could not be refreshed|unauthorized|\b401\b|invalid_grant|token_expired|login required|credit balance is too low)/i;

/** 모델이 한 말처럼 보이지만 실은 한도 · 인증 안내인 글(CLI가 스스로 만든 글)이면 true. 이런 글은 "응답이 왔다"는 증거로 치지 않는다. */
export function looksLikeAccountNotice(text: string): boolean {
  return classifyFailure(text).cls !== 'error';
}

/**
 * Claude Code가 모델 이름을 못 알아보고 끝난 출력이면 사용자에게 보일 쉬운 말을, 아니면 null을 돌려준다.
 * 2026-12-05 실제 CLI(2.1.330)에서 확인: 틀린 이름이면 모델을 부르기 전에 `[claude-code:unrecognized_model] {"model":"<이름>",…}` 줄을 내고 종료 코드 1로 끝난다.
 * 계정 한도 · 로그인 문제가 아니므로 이것을 먼저 보고, 맞으면 한도 · 막힘으로 분류하지 않는다.
 */
export function unrecognizedModel(output: string, model: string | null | undefined): string | null {
  const tagged = /\[claude-code:unrecognized_model\]\s*(\{[^\n]*\})?/.exec(output);
  if (!tagged && !/There's an issue with the selected model/i.test(output)) return null;
  let name = model || '';
  try {
    const m = tagged?.[1] ? JSON.parse(tagged[1]).model : null;
    if (typeof m === 'string' && m) name = m;
  } catch {}
  return `모델 ${name ? `"${name}"` : ''}을 Claude가 받지 않습니다. 목록에서 다시 고르거나 이름을 확인하세요(iris model list --runner claude).`.replace('모델 을', '고른 모델을');
}

/** 실패 출력을 한도/인증/기타로 나눈다. "대기(한도)"와 "막힘(오류)"을 서로 다른 상태로 다루기 위해서다(H-12). */
export function classifyFailure(text: string): { cls: FailureClass; releaseAt: number | null } {
  if (AUTH_RE.test(text)) return { cls: 'auth', releaseAt: null };
  if (RATE_RE.test(text)) return { cls: 'rate_limit', releaseAt: parseReset(text) };
  return { cls: 'error', releaseAt: null };
}

/**
 * 출력에서 한도 관측 줄(Claude CLI의 `"type":"rate_limit_event"`, Codex의 `rate_limits`를 실은 줄)을 뺀다. 이 줄은 실행마다 오는 사용률 알림이라
 * 이벤트 이름이 한도 정규식에 걸려도 실패의 근거가 아니다. 한도 판단은 실제 실패 출력(result · 오류 글)으로만 한다.
 * 줄 단위로 보므로 출력 전체에 먼저 쓰고 그다음에 꼬리를 자른다(잘린 조각은 어느 줄인지 알 수 없다).
 * JSON으로 풀리지 않는 줄도 맨 앞이 그 꼴이면 뺀다. 다른 줄은 그대로 둔다.
 */
export function withoutRateLimitEvents(text: string): string {
  if (!text.includes('rate_limit_event') && !text.includes('"rate_limits"')) return text;
  return text.split('\n').filter((line) => {
    const s = line.trim();
    if (!s.startsWith('{')) return true;
    try {
      const ev = JSON.parse(s);
      if (ev?.type === 'rate_limit_event') return false;
      // Codex: 줄 맨 위나 payload에 rate_limits 객체를 실은 관측 줄. 실제 한도 실패는 error · turn.failed 줄로 온다.
      const rl = ev?.rate_limits ?? ev?.payload?.rate_limits;
      return !(rl && typeof rl === 'object' && ev?.type !== 'error' && ev?.type !== 'turn.failed');
    } catch {
      return !/^\{\s*"type"\s*:\s*"rate_limit_event"/.test(s);
    }
  }).join('\n');
}

/** 출력에서 한도 해제 시각을 찾는다. 못 찾으면 null(호출한 쪽이 기본 대기 시간을 쓴다). */
export function parseReset(text: string, nowMs = Date.now()): number | null {
  const epoch = /limit reached\|(\d{10})/.exec(text);
  if (epoch) return Number(epoch[1]) * 1000;
  const iso = /resets?(?: at| in)?[^0-9]{0,12}(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)/i.exec(text);
  if (iso) {
    const t = Date.parse(iso[1]!);
    if (!Number.isNaN(t)) return t;
  }
  const rel = /(?:try again|retry|resets?) in (\d+)\s*(second|minute|hour|day)s?/i.exec(text);
  if (rel) return nowMs + Number(rel[1]) * { second: 1e3, minute: 6e4, hour: 36e5, day: 864e5 }[rel[2]!.toLowerCase() as 'second']!;
  const clock = /resets?(?: at)?\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i.exec(text);
  if (clock) {
    let h = Number(clock[1]) % 12;
    if (clock[3]!.toLowerCase() === 'pm') h += 12;
    const d = new Date(nowMs);
    d.setHours(h, Number(clock[2] ?? 0), 0, 0);
    if (d.getTime() <= nowMs) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  return null;
}
