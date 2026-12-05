// 계정 선택. 큐 작업·리뷰·대화·보조 호출(압축 등)·위임까지 모든 호출 경로가 이 한 곳을 지난다(H-07).
import type { Db, Row } from './db.ts';
import { now, fmtTime } from './util.ts';
import { emit } from './events.ts';
import { setAccountState, clearAccountState } from './config.ts';
import { addInbox, type InboxOption } from './tasks.ts';
import { askBody } from '../engine/ask-body.ts';
import { getSettings } from './settings.ts';
import { noteAuthComparison } from '../engine/logincheck.ts';

export type Route =
  | { account: Row | null; requested: Row | null; moved: string | null }
  | { wait: { until: number | null; reason: string; authAccount: Row | null } };

const SEVERITY: Record<string, number> = { auth_blocked: 3, limited: 2, probe: 1 };
const STATE_LABEL: Record<string, string> = { limited: '한도 대기', auth_blocked: '인증 막힘', probe: '시험 중' };

/**
 * 프로필의 기본 계정을 쓰되, 막혀 있으면 프로필에 명시된 대체 계정으로만 옮긴다.
 * 해제 시각이 지난 계정(probe)은 시험 호출 1건만 허용한다(H-11).
 * @param busy 지금 이 계정으로 진행 중인 호출이 있는지(시험 호출 중복 방지). 글을 돌려주면 그 글을 기다리는 사유로 쓴다.
 */
export function pickAccount(db: Db, profile: Row, model: string | null, reserved = new Set<string>(), busy: (accountId: string) => boolean | string = () => false): Route {
  if (!profile.account_id) return { account: null, requested: null, moved: null };
  const ids: string[] = [profile.account_id, ...profile.fallback_account_ids];
  const blocked: { account: Row; state: Row }[] = [];
  let requested: Row | null = null;
  for (const id of ids) {
    const account = db.get('SELECT * FROM accounts WHERE id = ?', id);
    if (!account) continue;
    requested ??= account;
    if (account.runner !== profile.runner) continue;
    const state = db.all("SELECT * FROM account_states WHERE account_id = ? AND model IN ('*', ?)", id, model ?? '*').sort((a, b) => SEVERITY[b.status]! - SEVERITY[a.status]!)[0];
    if (state && state.status !== 'probe') {
      blocked.push({ account, state });
      continue;
    }
    if (state?.status === 'probe') {
      const running = db.get<{ n: number }>("SELECT count(*) AS n FROM runs WHERE status = 'running' AND account_used = ?", id)!.n;
      const b = running || reserved.has(id) ? true : busy(id);
      if (b) {
        blocked.push({ account, state: { ...state, release_at: now() + 5000, reason: `${typeof b === 'string' ? b : '시험 호출이 진행 중이라 결과를 기다림'} (${state.reason})` } });
        continue;
      }
    }
    const first = blocked[0];
    return { account, requested, moved: first && account.id !== requested!.id ? `${first.account.name} ${first.state.status}: ${first.state.reason}` : null };
  }
  if (!blocked.length) return { wait: { until: null, reason: '쓸 수 있는 계정이 없습니다(계정이 삭제됐거나 실행기와 맞지 않음)', authAccount: null } };
  const limited = blocked.filter((b) => b.state.status !== 'auth_blocked');
  const until = limited.length ? Math.min(...limited.map((b) => b.state.release_at ?? now() + 60_000)) : null;
  const b = blocked[0]!;
  return {
    wait: {
      until,
      reason: blocked.map((x) => `${x.account.name}: ${STATE_LABEL[x.state.status] ?? x.state.status} — ${x.state.reason}`).join(' / '),
      authAccount: b.state.status === 'auth_blocked' && !limited.length ? b.account : null,
    },
  };
}

export function recordMove(db: Db, route: { account: Row | null; requested: Row | null; moved: string | null }, ctx: { task_id?: string | null; project_id?: string | null; session_id?: string | null }): void {
  if (!route.moved || !route.account || !route.requested) return;
  emit(db, {
    type: 'account.moved', actor: 'engine', task_id: ctx.task_id ?? null, project_id: ctx.project_id ?? null,
    message: `계정 이동: ${route.requested.name} → ${route.account.name} (사유: ${route.moved})`,
    data: { from: route.requested.id, to: route.account.id, reason: route.moved, session_id: ctx.session_id ?? null },
  });
}

export function loginHint(account: Row): string {
  if (account.runner === 'claude') return account.config_dir ? `CLAUDE_CONFIG_DIR="${account.config_dir}" claude  →  /login` : 'claude  →  /login';
  if (account.runner === 'codex') return account.config_dir ? `CODEX_HOME="${account.config_dir}" codex login` : 'codex login';
  if (account.runner === 'agy') return 'agy  (터미널에서 한 번 실행해 Google 계정으로 로그인)';
  if (account.runner === 'native') return account.key_env ? `환경 변수 ${account.key_env} 의 키를 확인하고 iris를 다시 시작` : account.provider === 'anthropic' ? 'ANTHROPIC_API_KEY 를 설정하거나 `ant auth login`' : '공급자의 키 설정을 확인';
  return '그 도구의 로그인 절차';
}

/** 한도 실패를 계정×모델 공유 상태로 올린다. 이 계정을 쓰는 모든 호출이 같은 판단을 따른다(X5). */
export function markLimited(db: Db, account: Row, model: string | null, detail: string, releaseAt: number | null | undefined, who: string): number {
  const waitMin = getSettings(db).limit_wait_min;
  const known = Boolean(releaseAt && releaseAt > now());
  const until = known ? releaseAt! : now() + waitMin * 60_000;
  setAccountState(db, account.id, model ?? '*', {
    status: 'limited',
    reason: `한도 도달 (${who}). ${known ? '해제 시각은 공급자 응답에서 읽음' : `해제 시각을 알 수 없어 ${waitMin}분 뒤 시험`}`,
    evidence: detail.slice(0, 500), release_at: until,
  }, 'engine');
  return until;
}

/** 인증 실패: 계정을 막고 재로그인 확인 요청을 한 번만 만든다(H-08). */
export function markAuthBlocked(db: Db, account: Row, detail: string, who: string): void {
  setAccountState(db, account.id, '*', { status: 'auth_blocked', reason: `인증 실패 (${who}). 재로그인이 필요함`, evidence: detail.slice(0, 500) }, 'engine');
  const options: InboxOption[] = [{ id: 'relogged', label: '재로그인함', effect: '계정의 인증 막힘 상태를 풀고, 기다리던 작업을 이어서 실행합니다.' }, { id: 'later', label: '나중에', effect: '상태를 그대로 둡니다. 계정 화면에서 직접 풀 수 있습니다.' }];
  const id = addInbox(db, {
    kind: 'account_auth', account_id: account.id, title: `계정 "${account.name}" 재로그인 필요`,
    body: askBody({
      ask: `계정 "${account.name}"에 다시 로그인했는지 알려 주세요`,
      before: `이 계정으로 모델을 부르다 ${account.runner === 'native' ? account.provider : account.runner} 쪽에서 인증 오류가 나, 계정을 인증 막힘으로 두었습니다. 이 계정을 쓰는 작업 · 대화는 기다립니다.`,
      problem: `다시 로그인해야 합니다. 해결 방법: ${loginHint(account)}. 해결한 뒤 "재로그인함"을 고르면 이 계정을 기다리던 작업이 이어집니다.`,
      detail: detail.slice(0, 500),
    }, options),
    options,
    dedupe_key: `account_auth:${account.id}`,
  }, 'engine');
  // 같은 로그인 확인을 작업자 환경 밖에서도 해 보고 결과를 덧붙인다(CLI 자체의 로그인 문제인지, 작업자 환경 쪽 문제인지). 기다리지 않는다.
  if (id) void noteAuthComparison(db, account, id);
}

/** 시험 호출이 성공하면 계정을 정상으로 되돌린다. 돌려준 값은 푼 상태의 수. */
export function clearProbes(db: Db, account: Row | null, who: string, why = '시험 호출 성공'): number {
  if (!account) return 0;
  let n = 0;
  for (const p of db.all("SELECT model FROM account_states WHERE account_id = ? AND status = 'probe'", account.id)) n += clearAccountState(db, account.id, p.model, `${why} (${who})`, 'engine');
  return n;
}

/** 시험 호출에서 모델의 응답이 실제로 왔다 = 한도가 풀렸다는 첫 증거. 호출이 끝나기를 기다리지 않고 계정을 정상으로 되돌린다. */
export function probeAnswered(db: Db, account: Row | null, who: string): number {
  return clearProbes(db, account, who, '시험 호출에서 모델 응답이 옴 — 끝나기 전에 풀어 줌');
}

/** 이 계정이 지금 "시험" 상태인지(해제 시각이 지나 시험 호출 1건만 허용하는 중). */
export function isProbing(db: Db, accountId: string | null | undefined): boolean {
  return Boolean(accountId && db.get("SELECT 1 AS x FROM account_states WHERE account_id = ? AND status = 'probe'", accountId));
}

export function waitText(w: { until: number | null; reason: string }): string {
  return `대기(계정): ${w.reason}${w.until ? ` · ${fmtTime(w.until)} 이후 자동 재개` : ' · 재로그인 확인 후 재개'}`;
}
