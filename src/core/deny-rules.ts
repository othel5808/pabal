// 무조건 막는 규칙 — 명령 거부 규칙(막는 규칙 1/4 코어).
// 사용자가 적어 둔 글롭 패턴에 맞는 셸 명령은 승인 방식 · yolo · 허용 기억 · unattended(큐 작업)와 상관없이 거부한다.
// 판정은 decide(src/agent/permissions.ts)가 맨 앞에서 한다. 이 파일은 규칙 저장 · 맞추기 · 사건 · 닿지 않는 실행기를 맡는다.
//
// 저장: 설정 deny_commands(문자열 목록, 기본 [])에 둔다. 바꾸기는 여기 함수(addDenyRule · removeDenyRule) 한곳으로만 — 사용자 이름표(user:*)만 되고
// 바꿀 때마다 사건(deny.rule_added · deny.rule_removed)을 남긴다. updateSettings로 직접 바꾸는 길은 막혀 있다(yolo와 같은 방식).
//
// 맞추기(matchDenyRule): 명령 전체와, 명령을 나눈 조각마다 본다. 조각은 && || ; | & 줄바꿈 · $( ) ( ) · 백틱으로 나눈다.
// 조각마다 앞의 변수 대입 · 감싸는 명령(sudo · env · eval · sh -c …)을 걷고, 따옴표 · 역슬래시를 걷고, 명령 이름의 경로를 걷은 모양도 견준다.
// 글자 모양으로 보는 장치라 못 막는 꼴이 있다(변수로 만든 이름, 옵션 순서 바꾸기, 다른 언어 · 스크립트 파일 등 — test/deny-rules.test.ts에 적었다).
// 따옴표 안의 글도 조각으로 보므로 넓게 막히는 쪽으로 틀린다.
//
// 비밀값: 명령에는 토큰 등이 섞일 수 있다(앞쪽에도 — TOKEN=… curl …). 그래서 사건 · 거부 글 · 오류 메시지에는 명령 원문을 싣지 않고 걸린 패턴과 번호만 싣는다.
import type { Db } from './db.ts';
import { IrisError } from './util.ts';
import { emit } from './events.ts';
import { byUser } from './decisions.ts';
import { getSettings, writeDenyCommandsSetting, writeDenySitesSetting } from './settings.ts';
import { normalizeSite } from './url-guard.ts';

/** 걸린 규칙: 번호(1부터)와 사용자가 적은 패턴 그대로. */
export interface DenyHit { n: number; pattern: string }

/** 규칙 하나의 최대 길이 · 최대 개수(지시서를 쓴 쪽이 정한 값이 아니라 이 작업에서 정한 값). */
export const DENY_RULE_MAX_LEN = 500;
export const DENY_RULE_MAX_COUNT = 200;

const squash = (s: string): string => s.replace(/[ \t]+/g, ' ').trim();

export function listDenyRules(db: Db): string[] {
  return [...getSettings(db).deny_commands];
}

/** 규칙을 바꾸는 처리자 검사 — 사용자 이름표만(에이전트 · 감독 · 엔진이면 forbidden 403). src/core/yolo.ts assertUserSetsYolo와 같은 방식(이름표만 본다). */
export function assertUserSetsDenyRules(actor: string): void {
  if (byUser(actor)) return;
  throw new IrisError('forbidden', `막는 규칙은 사용자만 더하고 뺍니다(처리자: ${actor || '(없음)'}). 에이전트는 스스로 규칙을 바꿀 수 없습니다 — 필요하면 사용자에게 말하세요.`, 403);
}

/** 규칙을 더한다. 앞뒤 · 연속 공백을 정리해 저장한다. 돌려주는 n은 새 규칙의 번호. */
export function addDenyRule(db: Db, pattern: string, actor: string): DenyHit {
  assertUserSetsDenyRules(actor);
  const raw = String(pattern ?? '');
  if (/[\r\n]/.test(raw)) throw new IrisError('bad_value', '막는 규칙은 한 줄로 적습니다(줄바꿈은 넣을 수 없습니다). 이어 쓴 명령은 조각마다 따로 맞춥니다.');
  const p = squash(raw);
  if (!p) throw new IrisError('bad_value', '막는 규칙이 비어 있습니다. 예: rm -rf *');
  if (p.length > DENY_RULE_MAX_LEN) throw new IrisError('bad_value', `막는 규칙은 ${DENY_RULE_MAX_LEN}자까지입니다.`);
  return db.tx(() => {
    const rules = listDenyRules(db);
    const at = rules.indexOf(p);
    if (at >= 0) throw new IrisError('bad_value', `이미 있는 규칙입니다(${at + 1}번): ${p}`);
    if (rules.length >= DENY_RULE_MAX_COUNT) throw new IrisError('bad_value', `막는 규칙은 ${DENY_RULE_MAX_COUNT}개까지입니다.`);
    const next = [...rules, p];
    writeDenyCommandsSetting(db, next);
    const hit = { n: next.length, pattern: p };
    emit(db, { type: 'deny.rule_added', actor, message: `막는 규칙 더함 (${hit.n}번): ${p}`, data: hit });
    return hit;
  });
}

/** 번호(1부터)로 규칙을 뺀다. 뒤 규칙들의 번호는 하나씩 당겨진다. */
export function removeDenyRule(db: Db, n: number, actor: string): DenyHit {
  assertUserSetsDenyRules(actor);
  return db.tx(() => {
    const rules = listDenyRules(db);
    if (!Number.isInteger(n) || n < 1 || n > rules.length) throw new IrisError('bad_value', `없는 규칙 번호입니다: ${String(n)}. 지금 규칙은 ${rules.length}개입니다(iris deny list).`);
    const pattern = rules[n - 1]!;
    writeDenyCommandsSetting(db, rules.filter((_, i) => i !== n - 1));
    emit(db, { type: 'deny.rule_removed', actor, message: `막는 규칙 뺌 (${n}번): ${pattern}`, data: { n, pattern } });
    return { n, pattern };
  });
}

// ───────────────────────── 차단 사이트(주소 차단, 막는 규칙 2/4) ─────────────────────────
// 판정 · 접속은 src/core/url-guard.ts. 저장은 명령 규칙과 같은 짜임: 설정 deny_sites, 바꾸기는 사용자 이름표만, 바꿀 때마다 사건.

/** 차단 사이트 하나: 번호(1부터)와 정리된 도메인. */
export interface DenySite { n: number; site: string }
export const DENY_SITE_MAX_COUNT = 500;

export function listDenySites(db: Db): string[] {
  return [...getSettings(db).deny_sites];
}

/** 차단 사이트를 더한다. 주소째 적어도 호스트만 남기고 소문자 · 퓨니코드로 정리한다(normalizeSite). 그 도메인과 하위 도메인이 막힌다. */
export function addDenySite(db: Db, input: string, actor: string): DenySite {
  assertUserSetsDenyRules(actor);
  const site = normalizeSite(input);
  return db.tx(() => {
    const sites = listDenySites(db);
    const at = sites.indexOf(site);
    if (at >= 0) throw new IrisError('bad_value', `이미 있는 차단 사이트입니다(${at + 1}번): ${site}`);
    if (sites.length >= DENY_SITE_MAX_COUNT) throw new IrisError('bad_value', `차단 사이트는 ${DENY_SITE_MAX_COUNT}개까지입니다.`);
    const next = [...sites, site];
    writeDenySitesSetting(db, next);
    const hit = { n: next.length, site };
    emit(db, { type: 'deny.site_added', actor, message: `차단 사이트 더함 (${hit.n}번): ${site}`, data: hit });
    return hit;
  });
}

/** 번호(1부터)로 차단 사이트를 뺀다. 뒤 번호들은 하나씩 당겨진다. */
export function removeDenySite(db: Db, n: number, actor: string): DenySite {
  assertUserSetsDenyRules(actor);
  return db.tx(() => {
    const sites = listDenySites(db);
    if (!Number.isInteger(n) || n < 1 || n > sites.length) throw new IrisError('bad_value', `없는 차단 사이트 번호입니다: ${String(n)}. 지금 차단 사이트는 ${sites.length}개입니다.`);
    const site = sites[n - 1]!;
    writeDenySitesSetting(db, sites.filter((_, i) => i !== n - 1));
    emit(db, { type: 'deny.site_removed', actor, message: `차단 사이트 뺌 (${n}번): ${site}`, data: { n, site } });
    return { n, site };
  });
}

// ───────────────────────── 맞추기 ─────────────────────────

/** 글롭: * 는 아무 글자(없어도 됨, 공백 포함), ? 는 한 글자. 나머지는 글자 그대로. 대소문자를 가린다. 전체가 맞아야 한다. */
export function globMatch(pattern: string, text: string): boolean {
  const re = pattern.split('').map((c) => (c === '*' ? '[\\s\\S]*' : c === '?' ? '[\\s\\S]' : c.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('');
  return new RegExp(`^${re}$`).test(text);
}

const ASSIGN = /^[A-Za-z_]\w*=(?:"(?:[^"\\]|\\.)*"|'[^']*'|\S)*\s*/;
const WRAPPER = /^(?:sudo|doas|env|command|builtin|nohup|time|exec|eval|xargs|nice)(?:\s+-\S+)*\s+/;
const SHELL_C = /^(?:\S*\/)?(?:sh|bash|zsh|dash|ksh)\s+(?:-\S+\s+)*-\S*c\S*\s+/;

/** 조각 하나에서 앞의 변수 대입 · 감싸는 명령을 걷는다(몇 겹이어도). */
function unwrap(seg: string): string {
  let s = seg;
  for (let i = 0; i < 20; i++) {
    const next = s.replace(ASSIGN, '').replace(WRAPPER, '').replace(SHELL_C, '');
    if (next === s) break;
    s = next;
  }
  return s;
}

/**
 * 명령 줄에서 규칙과 견줄 글들: 정리한 전체, 나눈 조각, 조각에서 대입 · 감싸는 명령 · 따옴표 · 역슬래시 · 명령 이름의 경로를 걷은 모양.
 * 걷기는 따옴표를 먼저 걷은 뒤에도 한 번 더 한다(sh -c '…' · eval '…').
 */
export function commandPieces(command: string): string[] {
  const out = new Set<string>();
  const add = (s: string) => {
    const t = squash(s);
    if (t) out.add(t);
  };
  add(command.replace(/\n/g, ' '));
  for (const seg of command.split(/&&|\|\||\$\(|[;|&\n()`]/)) {
    const variants = [seg, unwrap(squash(seg))];
    const unq = squash(seg.replace(/\\(.)/g, '$1').replace(/["']/g, ''));
    variants.push(unq, unwrap(unq));
    for (const v of variants) {
      add(v);
      // 명령 이름의 경로(/bin/rm → rm)
      const t = squash(v);
      const m = /^(\S*\/)([^\s/]+)(.*)$/.exec(t);
      if (m) add(`${m[2]}${m[3]}`);
    }
  }
  return [...out];
}

/** 규칙 목록에서 명령에 처음 걸리는 것(앞 번호부터). 없으면 null. */
export function matchDenyRule(rules: string[], command: string): DenyHit | null {
  if (!rules.length || !command.trim()) return null;
  const pieces = commandPieces(command);
  for (const [i, pattern] of rules.entries()) {
    const p = squash(pattern);
    if (p && pieces.some((x) => globMatch(p, x))) return { n: i + 1, pattern };
  }
  return null;
}

/** 저장된 규칙으로 맞춘다. 셸 명령을 판정하기 전(loop.ts · cli-approve.ts)에 부른다. */
export function denyRuleFor(db: Db, command: string): DenyHit | null {
  return matchDenyRule(listDenyRules(db), command);
}

/** 사용자에게 보이는 한 줄(실시간 도구 알림의 요약 등). 명령 원문은 넣지 않고 걸린 규칙 번호 · 패턴만. */
export function denyRuleSummary(tool: string, hit: DenyHit): string {
  return `${tool} 거부 — 막는 규칙 ${hit.n}번("${hit.pattern}")`;
}

/** 거부 이유 글(에이전트에게 돌아간다). 명령 원문은 넣지 않는다 — 에이전트는 이미 제 명령을 안다. */
export function denyRuleReason(hit: DenyHit): string {
  return `사용자가 정한 막는 규칙 ${hit.n}번("${hit.pattern}")에 걸려 실행하지 않았습니다. 이 규칙은 승인 방식 · yolo와 상관없이 막습니다. 같은 일을 다른 명령 · 스크립트 · 다른 도구로 우회하지 마세요 — 꼭 필요하면 사용자에게 알리고 지시를 기다리세요.`;
}

/** 규칙으로 거부된 호출의 사건. 세션 · 실행기 · 도구 이름 · 걸린 패턴만 싣는다(명령 원문은 앞부분이든 일부든 싣지 않는다). */
export function recordDenyCommand(db: Db, o: { session_id: string; project_id?: string | null; task_id?: string | null; runner: string; tool: string; hit: DenyHit }): number {
  return emit(db, {
    type: 'deny.command', actor: 'engine', project_id: o.project_id ?? null, task_id: o.task_id ?? null,
    message: `막는 규칙 ${o.hit.n}번("${o.hit.pattern}")에 걸려 ${o.tool} 호출을 거부함`,
    data: { session_id: o.session_id, runner: o.runner, tool: o.tool, n: o.hit.n, pattern: o.hit.pattern },
  });
}

// ───────────────────────── 닿지 않는 실행기 ─────────────────────────

/**
 * 이 실행기에서 규칙이 닿지 않으면 그 까닭(한 줄), 닿으면 null. 알리는 글은 뒤 단계(CLI · 웹)가 이 값으로 쓴다.
 * - 대화(chat): native는 셸 도구(bash · process)를 Iris가 판정한다. Claude · Antigravity는 승인 다리(cli-approve.ts)로 셸 호출을 Iris에 묻는다.
 *   Codex는 승인을 물어 오는 통로가 없어 샌드박스만 쓴다(cli-turn.ts cliPermission) — 닿지 않는다.
 * - 큐 작업(queue, src/engine/runners): native만 대화와 같은 판정(unattended)을 지난다. Claude(--allowedTools Bash) · Codex · Antigravity · shell은 Iris에 묻지 않는다.
 * 모르는 실행기는 닿지 않는 것으로 본다.
 */
export function denyRulesGap(runner: string, where: 'chat' | 'queue'): string | null {
  if (runner === 'native') return null;
  if (where === 'chat') {
    if (runner === 'claude' || runner === 'agy') return null;
    if (runner === 'codex') return 'Codex 실행기는 셸 명령을 Iris에 묻지 않고 샌드박스만 써서 막는 규칙이 적용되지 않습니다.';
    return `${runner || '이'} 실행기는 셸 명령을 Iris에 묻지 않아 막는 규칙이 적용되지 않습니다.`;
  }
  const name = runner === 'claude' ? 'Claude' : runner === 'codex' ? 'Codex' : runner === 'agy' ? 'Antigravity' : runner || '이';
  return `큐 작업의 ${name} 실행기는 셸 명령을 Iris에 묻지 않아 막는 규칙이 적용되지 않습니다(큐 작업에서는 native 실행기만 적용됩니다).`;
}

/** 프로필(id 또는 이름)로 묻는다. 프로필이 없으면 닿지 않는 것으로 본다. */
export function denyRulesGapFor(db: Db, profile: string, where: 'chat' | 'queue'): string | null {
  const p = db.get<{ runner: string }>('SELECT runner FROM profiles WHERE id = ? OR name = ?', profile, profile);
  return denyRulesGap(String(p?.runner ?? ''), where);
}

/**
 * 대화를 열 때(iris chat) 알리는 한 줄: 막는 규칙이 하나라도 있고 이 실행기에 닿지 않을 때만. 그 밖에는 null.
 * (막는 규칙 3/4 CLI)
 */
export function denyRulesNotice(db: Db, runner: string): string | null {
  const n = listDenyRules(db).length;
  if (!n) return null;
  const gap = denyRulesGap(runner, 'chat');
  return gap ? `막는 규칙 ${n}개가 있지만 이 대화에는 적용되지 않습니다 — ${gap}` : null;
}

const CHAT_CAPABLE = new Set(['native', 'claude', 'codex', 'agy']);

/** 지금 프로필이 쓰는 실행기 가운데 규칙이 닿지 않는 것(대화 · 큐 작업, 이름순). iris deny list · iris status가 한 줄로 알린다. */
export function denyGapRunners(db: Db): { chat: string[]; queue: string[] } {
  const runners = db.all<{ runner: string }>('SELECT DISTINCT runner FROM profiles').map((r) => String(r.runner)).sort();
  return {
    chat: runners.filter((r) => CHAT_CAPABLE.has(r) && denyRulesGap(r, 'chat') !== null),
    queue: runners.filter((r) => denyRulesGap(r, 'queue') !== null),
  };
}

/** denyGapRunners를 사람이 읽는 한 줄로. 닿지 않는 것이 없으면 그렇게. */
export function denyGapText(g: { chat: string[]; queue: string[] }): string {
  const parts = [g.chat.length ? `대화 ${g.chat.join(', ')}` : '', g.queue.length ? `큐 작업 ${g.queue.join(', ')}` : ''].filter(Boolean);
  return parts.length
    ? `규칙이 닿지 않는 실행기(지금 프로필 기준): ${parts.join(' · ')} — 셸 명령을 Iris에 묻지 않아 이 규칙으로 막지 못합니다(큐 작업은 native만 적용).`
    : '규칙이 닿지 않는 실행기: 없음(지금 프로필 기준 — 대화의 Codex, 큐 작업의 native 밖 실행기에는 적용되지 않습니다).';
}

/**
 * 거부 글(denyRuleReason — native는 그대로, CLI 실행기는 "실행하지 않았습니다: " 뒤에 실려 돌아온다)에서 걸린 규칙을 읽는다. 없으면 null.
 * iris chat이 도구 결과 줄을 잘라 보일 때 규칙 번호 · 패턴이 잘리지 않게 쓴다.
 */
export function denyHitFromText(text: string): DenyHit | null {
  const m = /사용자가 정한 막는 규칙 (\d+)번\("([\s\S]*)"\)에 걸려 실행하지 않았습니다/.exec(text);
  return m ? { n: Number(m[1]), pattern: m[2]! } : null;
}
