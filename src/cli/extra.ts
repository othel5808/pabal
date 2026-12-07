// 스킬 · 기능 사용 · 학습 · Discord 명령.
import { existsSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Db, Row } from '../core/db.ts';
import { IrisError, fmtTime, fmtTokens } from '../core/util.ts';
import * as cfg from '../core/config.ts';
import * as tk from '../core/tasks.ts';
import { COST_NOTE, parseSince, runUsageByAccount, skillUsage, usageReport } from '../core/usage.ts';
import { seenAgoText, windowShortLabel } from '../core/limit-age.ts';
import { lessonHistory, VERDICT_LABEL } from '../core/learning.ts';
import { listSkills, readSkill } from '../agent/skills.ts';
import { FEATURE_OF } from '../agent/toolset.ts';
import { auditSkills, inspectSkill, installSkill, readLock, removeSkill, searchHub, updateSkills } from '../skills/hub.ts';
import { getDiscordConfig, setDiscordConfig } from '../gateway/discord.ts';
import { archiveSkill, curate, curatorStatus, listArchivedSkills, pinSkill, restoreSkill, type CurateResult, type SkillStage } from '../core/skill-curator.ts';
import { noteActor } from './main.ts';

export interface Cli {
  a: { _: string[]; flags: Record<string, string | boolean | string[]> };
  out: (value: unknown, human: () => void) => void;
  table: (headers: string[], rows: string[][]) => void;
  c: (code: string, s: string) => string;
  bold: (s: string) => string;
  dim: (s: string) => string;
  clip: (s: string, max: number) => string;
  actor: string;
}

const flag = (x: Cli, k: string): string | undefined => (typeof x.a.flags[k] === 'string' ? (x.a.flags[k] as string) : undefined);
const onOff = (v: string | undefined, name: string): boolean | undefined => {
  if (v === undefined) return undefined;
  if (v === 'on' || v === 'true') return true;
  if (v === 'off' || v === 'false') return false;
  throw new IrisError('bad_args', `--${name} 은 on 또는 off 여야 합니다.`);
};
export { onOff };

const STAGE_KO: Record<SkillStage, string> = { active: '쓰는 중', stale: '묵힘', archived: '보관' };
const ymd = (t: number | null): string => (t === null ? '-' : new Date(t).toLocaleDateString('sv-SE'));

/** iris skill curate run의 사람이 읽는 출력: 미리 보기면 첫 줄에 "옮기지 않았다". 옮긴 것마다 이름 · 새 단계 · 마지막으로 쓰인 날 · 지난 날수, 건너뛴 것 · 못 한 것과 까닭. */
function printCurate(x: Cli, r: CurateResult): void {
  if (r.dryRun) console.log(x.c('33', '미리 보기 — 옮기지 않았습니다. 실제로 옮기려면: iris skill curate run'));
  else console.log(`스킬 정리를 돌았습니다: 옮김 ${r.moved.length} · 건너뜀 ${r.skipped.length} · 못 함 ${r.failed.length}`);
  if (!r.moved.length) console.log(r.dryRun ? '옮길 스킬이 없습니다.' : '옮긴 스킬이 없습니다.');
  else {
    console.log(x.bold(r.dryRun ? '\n옮길 것' : '\n옮긴 것'));
    x.table(['이름', '단계', '마지막으로 쓰임', '지난 날수', '까닭'], r.moved.map((m) => [m.name, `${STAGE_KO[m.from]} → ${STAGE_KO[m.to]}`, m.last_used_at === null ? `쓰인 적 없음(만든 날 ${ymd(m.created_at)})` : ymd(m.last_used_at), `${m.days}일`, m.reason]));
  }
  if (r.failed.length) {
    console.log(x.bold('\n못 한 것'));
    x.table(['이름', '까닭'], r.failed.map((f) => [f.name, x.c('31', f.reason)]));
  }
  if (r.skipped.length) {
    console.log(x.bold('\n건너뛴 것'));
    x.table(['이름', '까닭'], r.skipped.map((f) => [f.name, f.reason]));
  }
}

const VERDICT_COLOR: Record<string, string> = { safe: '32', caution: '33', dangerous: '31' };
const TRUST_KO: Record<string, string> = { builtin: '공식', trusted: '신뢰 저장소', community: '커뮤니티', local: '이 컴퓨터' };

export async function skillCmd(db: Db, x: Cli): Promise<void> {
  const [sub, ref] = x.a._.slice(1);
  const home = db.home;
  if (!sub || sub === 'list') {
    const project = flag(x, 'project') ? cfg.resolveRef(db, 'projects', flag(x, 'project')!, '프로젝트') : null;
    const usage = skillUsage(db);
    const lock = readLock(home);
    // 정리 단계 · 고정 · 마지막으로 쓰인 때(src/core/skill-curator.ts). 단계는 에이전트가 만든 전역 스킬만 — 그 밖은 null(표에서는 "—").
    const cur = new Map(curatorStatus(db).skills.map((r) => [r.name, r]));
    const rows = listSkills(home, project?.path ?? null, { all: true }).map((s) => {
      const c = s.scope === 'global' ? cur.get(s.name) : undefined;
      const last = Math.max(c?.last_used_at ?? 0, usage.get(s.name)?.last ?? 0) || null;
      return { ...s, loads: usage.get(s.name)?.loads ?? 0, last, market: lock[s.name] ?? null, stage: c?.origin === 'agent' ? c.stage : null, pinned: Boolean(c?.pinned), last_used_at: c?.last_used_at ?? null };
    });
    return x.out(rows, () => {
      if (!rows.length) return console.log('설치된 스킬이 없습니다. 찾아보기: iris skill search <낱말>   Hermes에 있는 것 가져오기: iris skill install hermes/<이름>');
      x.table(['이름', '분류', '출처', '단계', '고정', '불린 횟수', '마지막으로 쓰임', '설명'], rows.map((s) => [s.name, s.category || '-', s.market ? `${s.market.source}·${TRUST_KO[s.market.trust_level] ?? s.market.trust_level}` : s.scope === 'project' ? '프로젝트' : s.stage ? '에이전트' : '직접 만듦', s.stage ? (s.stage === 'stale' ? x.c('33', STAGE_KO.stale) : STAGE_KO[s.stage]) : '—', s.pinned ? '고정됨' : '-', s.loads ? String(s.loads) : x.dim('0'), s.last ? fmtTime(s.last).slice(5, 16) : '-', x.clip(s.description, 50)]));
      const unused = rows.filter((s) => !s.loads).length;
      if (unused) console.log(x.dim(`\n${rows.length}개 중 ${unused}개는 한 번도 불리지 않았습니다. 설명(description)이 "언제 쓰는지"를 말하지 않으면 에이전트가 고르지 못합니다.`));
      console.log(x.dim('단계: 에이전트가 만든 스킬의 자동 정리 단계(쓰는 중 → 묵힘 → 보관). 보관된 것은 iris skill archived, 정리 상태는 iris skill curate status.'));
    });
  }
  if (sub === 'curate') {
    const what = ref ?? 'status';
    if (what === 'status') {
      const st = curatorStatus(db);
      return x.out(st, () => {
        const s = st.settings;
        console.log(`스킬 자동 정리: ${s.enabled ? x.c('32', '켜짐') : x.dim('꺼짐')} · 묵힘 ${s.stale_days}일 · 보관 ${s.archive_days}일 · iris serve 안에서 ${s.every_days}일마다`);
        const lr = st.last_run;
        console.log(lr ? `마지막으로 돈 때: ${fmtTime(lr.at).slice(0, 16)}${lr.auto ? ' (자동)' : ` (${lr.actor})`} — 옮김 ${lr.moved.length} · 건너뜀 ${lr.skipped.length} · 못 함 ${lr.failed.length}` : '마지막으로 돈 때: 없음(서버가 켜진 뒤 주기 하나를 기다린 다음 처음 돕니다)');
        if (st.skills.length) {
          console.log();
          x.table(['이름', '출처', '단계', '고정', '마지막으로 쓰임', '지난 날수'], st.skills.map((r) => [r.name, r.origin === 'agent' ? '에이전트' : r.origin === 'market' ? '마켓' : '출처 모름', r.origin === 'agent' ? STAGE_KO[r.stage] : '—', r.pinned ? '고정됨' : '-', ymd(r.last_used_at), r.days === null ? '-' : `${r.days}일`]));
        } else console.log('전역 스킬이 없습니다.');
        console.log(x.dim(`\n보관된 스킬 ${st.archived.length}개(iris skill archived). 미리 보기: iris skill curate run --dry-run   설정: iris settings --skill-curate on|off --skill-stale-days N --skill-archive-days N --skill-curate-every-days N`));
      });
    }
    if (what === 'run') {
      const dryRun = Boolean(x.a.flags['dry-run']);
      // 처리자는 noteActor. 미리 보기는 읽기만이라 에이전트 이름표여도 되고, 실제 돌리기는 에이전트 이름표면 코어가 거절한다.
      const r = curate(db, { dryRun, actor: noteActor(x.a) });
      return x.out(r, () => printCurate(x, r));
    }
    throw new IrisError('bad_args', `모르는 명령: skill curate ${what}. status 또는 run [--dry-run]`);
  }
  if (sub === 'archived') {
    const rows = listArchivedSkills(db);
    return x.out(rows, () => {
      if (!rows.length) return console.log('보관된 스킬이 없습니다.');
      x.table(['이름', '분류', '보관한 날', '마지막으로 쓰임', '불린 횟수', '자리'], rows.map((r) => [r.name, r.category || '-', ymd(r.archived_at), ymd(r.last_used_at), String(r.use_count), x.dim(`skills/${r.dir}`)]));
      console.log(x.dim('\n보관된 스킬은 프롬프트의 스킬 목록에 나오지 않습니다(지우지 않음). 되살리기: iris skill restore <이름>'));
    });
  }
  if (sub === 'search') {
    const q = x.a._.slice(2).join(' ');
    if (!q) throw new IrisError('bad_args', '찾을 낱말을 주세요. 예: iris skill search code review');
    const r = await searchHub(home, q, { source: flag(x, 'source'), limit: Number(flag(x, 'limit') ?? 20) });
    return x.out(r, () => {
      if (!r.results.length) return console.log('찾지 못했습니다.');
      x.table(['이름', '신뢰', '출처', '식별자', '설명'], r.results.map((e) => [x.clip(e.name, 32), TRUST_KO[e.trust_level] ?? e.trust_level, e.source, x.clip(e.identifier, 52), x.clip(e.description ?? '', 46)]));
      console.log(x.dim(`\n${r.total}건 중 ${r.results.length}건 (색인: ${r.from}, ${r.generated.slice(0, 10)}). 설치 전 확인: iris skill inspect <식별자>   설치: iris skill install <식별자>`));
    });
  }
  if (sub === 'audit') {
    const rows = auditSkills(home);
    return x.out(rows, () => x.table(['이름', '판정', '걸린 패턴', '구조 문제', '출처'], rows.map((r) => [r.name, x.c(VERDICT_COLOR[r.verdict]!, r.verdict), String(r.findings), r.structural.join('; ') || '-', r.source ?? '직접 만듦'])));
  }
  if (sub === 'update') {
    const rows = await updateSkills(home, { apply: Boolean(x.a.flags.apply), only: ref ?? null, db });
    return x.out(rows, () => {
      if (!rows.length) return console.log('마켓에서 설치한 스킬이 없습니다.');
      x.table(['이름', '상태', '내용'], rows.map((r) => [r.name, r.status, r.message]));
      if (!x.a.flags.apply && rows.some((r) => r.status === 'outdated')) console.log(x.dim('\n바뀐 것을 다시 설치하려면: iris skill update --apply'));
    });
  }
  if (!ref) throw new IrisError('bad_args', '스킬 이름이나 식별자를 주세요.');
  if (sub === 'show') {
    const project = flag(x, 'project') ? cfg.resolveRef(db, 'projects', flag(x, 'project')!, '프로젝트') : null;
    const body = readSkill(home, project?.path ?? null, ref);
    return x.out({ name: ref, body }, () => console.log(body));
  }
  if (sub === 'inspect' || sub === 'install') {
    const identifier = x.a._.slice(2).join(' ');
    const printScan = (i: Row) => {
      console.log(`${x.bold(i.name)}  ${x.dim(i.identifier)}`);
      console.log(`출처: ${i.source} · ${TRUST_KO[i.trust] ?? i.trust}   ${x.dim(i.url)}`);
      if (i.description) console.log(i.description);
      console.log(`검사: ${x.c(VERDICT_COLOR[i.scan.verdict]!, i.scan.verdict)} · 파일 ${i.scan.files.length}개 · ${i.scan.bytes}바이트`);
      for (const s of i.scan.structural) console.log(x.c('31', `  구조 문제: ${s}`));
      for (const f of i.scan.findings.slice(0, 12)) console.log(`  ${x.c(f.severity === 'critical' ? '31' : '33', f.severity)} [${f.category}] ${f.file}:${f.line}  ${x.dim(f.match)}`);
      if (i.scan.findings.length > 12) console.log(x.dim(`  …외 ${i.scan.findings.length - 12}건`));
    };
    if (sub === 'inspect') {
      const i = await inspectSkill(home, identifier, { force: Boolean(x.a.flags.force) });
      rmSync(i.quarantine, { recursive: true, force: true });
      const { quarantine: _q, ...rest } = i;
      return x.out(rest, () => {
        printScan(i);
        console.log(`설치 가능: ${i.allowed.ok ? x.c('32', '예') : x.c('31', '아니오')} — ${i.allowed.reason}`);
        console.log(x.dim('\n── SKILL.md ──'));
        console.log(i.body.trim().slice(0, 6000));
      });
    }
    const r = await installSkill(home, identifier, { force: Boolean(x.a.flags.force), actor: x.actor, db });
    return x.out(r, () => {
      printScan(r.inspection);
      console.log(r.installed ? x.c('32', `\n${r.message}\n새로 시작하는 대화부터 스킬 목록에 나타납니다.`) : x.c('31', `\n설치하지 않았습니다: ${r.message}`));
      if (!r.installed) process.exitCode = 1;
    });
  }
  if (sub === 'pin' || sub === 'unpin') {
    const rec = pinSkill(db, ref, sub === 'pin', noteActor(x.a));
    return x.out(rec, () => console.log(sub === 'pin' ? `스킬을 고정했습니다: ${ref} — 자동 정리가 옮기지 않습니다.` : `스킬 고정을 풀었습니다: ${ref} — 오늘부터 다시 셉니다.`));
  }
  if (sub === 'archive') {
    const rec = archiveSkill(db, ref, noteActor(x.a));
    return x.out(rec, () => console.log(`스킬을 보관했습니다: ${ref} — 지우지 않았습니다. 되살리기: iris skill restore ${ref}`));
  }
  if (sub === 'restore') {
    const rec = restoreSkill(db, ref, noteActor(x.a));
    return x.out(rec, () => console.log(`스킬을 되살렸습니다: ${ref} — 쓰는 중으로 돌아왔고 오늘부터 다시 셉니다. 새로 시작하는 대화부터 목록에 나옵니다.`));
  }
  if (sub === 'rm' || sub === 'remove') {
    removeSkill(home, ref, x.actor, db);
    return x.out({ ok: true }, () => console.log(`스킬을 지웠습니다: ${ref}`));
  }
  throw new IrisError('bad_args', `모르는 명령: skill ${sub}`);
}

export function usageCmd(db: Db, x: Cli): void {
  if (x.a.flags.accounts) return accountRunsCmd(db, x);
  const project = flag(x, 'project') ? cfg.resolveRef(db, 'projects', flag(x, 'project')!, '프로젝트') : null;
  const r = usageReport(db, FEATURE_OF, { days: Number(flag(x, 'days') ?? 30), project_id: project?.id ?? null });
  x.out(r, () => {
    console.log(`${x.bold('기능 사용')} — 최근 ${r.days}일 · 대화·작업 세션 ${r.sessions}개 · 세션당 도구 호출 ${r.calls_per_session}회\n`);
    const fullTest = `전체 시험 되풀이: 작업자 실행 ${r.full_test_repeat.runs}건 중 ${r.full_test_repeat.repeated}건이 한 실행에서 전체 시험을 두 번 이상 돌림`;
    if (!r.sessions) {
      console.log('아직 기록된 세션이 없습니다.');
      return console.log(`\n${fullTest}`);
    }
    x.table(['기능', '호출', '쓴 세션', '비율'], r.features.map((f: Row) => [f.feature, String(f.calls), String(f.sessions), f.feature.startsWith('하네스 자동') ? `${f.share}%` : f.share === 0 ? x.c('33', '0%') : `${f.share}%`]));
    console.log(`\n나누기 알림: 보냄 ${r.split_nudge.sent}회 · 알림 뒤 그 요청에서 delegate ${r.split_nudge.delegated}회`);
    console.log(fullTest);
    console.log(x.dim('\n"하네스 자동"은 모델이 부르지 않아도 하네스가 직접 한 일입니다(스킬 안내, 남은 할 일 돌려보냄, 시스템 검증, 회고, 나누기 알림).'));
    if (x.a.flags.all) {
      console.log();
      x.table(['도구', '호출', '오류', '거부', '세션'], r.tools.map((t: Row) => [t.tool, String(t.calls), String(t.errors), String(t.denied), String(t.sessions)]));
    } else console.log(x.dim('도구별로 보려면 --all'));
  });
}

/** iris usage --accounts: 계정별 작업 실행 사용량(실행 기록 runs 기준). */
function accountRunsCmd(db: Db, x: Cli): void {
  const sinceArg = flag(x, 'since') ?? '5h';
  const r = runUsageByAccount(db, parseSince(sinceArg));
  x.out(r, () => {
    console.log(`${x.bold('계정별 작업 실행 사용량')} — ${/^\d/.test(sinceArg) && /[mhd]$/i.test(sinceArg) ? `최근 ${sinceArg}` : sinceArg} (${fmtTime(r.since).slice(0, 16)} 이후)\n`);
    if (!r.accounts.length) return console.log('등록된 계정이 없습니다.');
    for (const a of r.accounts) {
      const partial = a.cost_usd != null && a.cost_unknown_runs ? `, ${a.cost_unknown_runs}건은 알려 주지 않음` : '';
      const cost = !a.runs ? '' : a.cost_usd != null ? `환산 비용 $${a.cost_usd.toFixed(2)} (${COST_NOTE}${partial})` : '환산 비용 알려 주지 않음';
      console.log(`${x.bold(a.name)} ${x.dim(a.runner)} — 실행 ${a.runs}건${cost ? ` · ${cost}` : ''}`);
      // 창의 퍼센트: CLI가 알려 준 관측(초기화 전)이 하나라도 있으면 관측만 보인다. 관측이 없을 때만 창 크기로 셈한 5시간 어림값 / 안내.
      const five = a.limits?.five_hour;
      const seven = a.limits?.seven_day;
      const observed = !!(five || seven || a.limits?.groups?.length || a.limits?.others?.length);
      if (five) console.log(`  ${observedLine('5시간 창', five)}`);
      else if (observed) { /* 관측만 보인다 */ }
      else if (a.window_pct != null) console.log(`  5시간 창 약 ${a.window_pct}% (어림값 — 최근 5시간 $${a.window_cost_usd.toFixed(2)} / 창 $${a.usage_window_usd})`);
      else if (a.window_cost_unknown_runs) console.log(`  창의 퍼센트를 셈할 수 없음 — 환산 비용을 알려 주지 않은 실행 ${a.window_cost_unknown_runs}건(최근 5시간, 어림값)`);
      if (seven) console.log(`  ${observedLine('7일 창', seven)}`);
      for (const g of a.limits?.groups ?? []) {
        if (g.five_hour) console.log(`  ${observedLine(`${g.label} 5시간 창`, g.five_hour)}`);
        if (g.seven_day) console.log(`  ${observedLine(`${g.label} 7일 창`, g.seven_day)}`);
      }
      // CLI가 알려 준 그 밖의 창: 모델별 주간은 "<모델> 주간 창", 그 밖은 CLI가 준 이름 그대로.
      for (const o of a.limits?.others ?? []) console.log(`  ${observedLine(o.model ? `${windowShortLabel(o.window, o.model)} 창` : o.window, o)}`);
      if (a.tokens) console.log(`  토큰: 새 입력 ${fmtTokens(a.tokens.input)} · 캐시 쓰기 ${fmtTokens(a.tokens.cache_write)} · 캐시 읽기 ${fmtTokens(a.tokens.cache_read)} · 출력 ${fmtTokens(a.tokens.output)}`);
      else if (a.runs) console.log(x.dim('  토큰: 이 기간의 실행이 알려 주지 않음'));
      if (a.top.length) {
        console.log('  가장 많이 쓴 실행:');
        for (const t of a.top) console.log(`    ${t.title} · ${t.steps ? `${t.steps}걸음` : '걸음 -'} · 캐시 읽기 ${t.cache_read != null ? fmtTokens(t.cache_read) : '-'}${x.dim(` (${t.task_id} ${t.run_id})`)}`);
      }
      if (!observed && a.usage_window_usd == null) console.log(x.dim(`  창 크기를 설정하면 퍼센트를 보입니다: iris account set ${a.name} --usage-window-usd <달러>`));
      console.log();
    }
    console.log(x.dim('걸음: 도구 호출 수. 토큰은 실행기가 알려 준 실행만 더한다(Claude Code · Codex).'));
    console.log(x.dim('창의 퍼센트: Claude · Codex · agy 계정은 CLI가 알려 준 값(CLI 관측 — 마지막 실행 때의 값)을 보인다. 그 밖(관측이 없거나 초기화가 지난 때)은 사용자가 정한 창 크기로 셈한 어림값이다.'));
  });
}

/** 관측 한 창: "5시간 창 6% · 경고 (CLI 관측 · 14:32에 봄 · 19:00에 초기화) — 3시간 전에 본 값". 오늘이 아닌 시각에는 날짜를 붙인다. 아직 쓰지 않은 창(resets_at null)은 "초기화 미정". */
function observedLine(label: string, l: Row, nowMs = Date.now()): string {
  const tag = l.status === 'allowed_warning' ? ' · 경고' : l.status === 'rejected' ? ' · 한도' : '';
  return `${label} ${100 - l.remaining_pct}%${tag} (CLI 관측 · ${clockOf(l.observed_at, nowMs)}에 봄 · ${l.resets_at != null ? `${clockOf(l.resets_at, nowMs)}에 초기화` : '초기화 미정'}) — ${seenAgoText(l.observed_at, nowMs)}`;
}

/** 오늘이면 "14:32", 아니면 "12-04 14:32". */
const clockOf = (t: number, nowMs: number): string => (fmtTime(t).slice(0, 10) === fmtTime(nowMs).slice(0, 10) ? fmtTime(t).slice(11, 16) : fmtTime(t).slice(5, 16));

const kTok = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

/**
 * "알려 준 한도" 칸: native는 공급자 머리글(남은 요청 · 토큰), claude · codex · agy는 CLI 관측 창 사용률(agy는 묶음별, 그 밖의 창은 이름으로), 관측 전이면 "관측 전".
 * 창마다 언제 본 값인지 붙인다(이어진 창이 같은 때 본 값이면 한 번만: "5시간 6% · 7일 49% (3시간 전에 본 값)").
 * 초기화 시각이 지난 창은 퍼센트 없이 "5시간 지난 창(4시간 전에 본 값)" — 웹(src/core/limit-age.ts)과 같은 규칙.
 * 쓴 퍼센트는 서버가 정한 남은 양(remaining_pct)에서 100 − 남은 양으로만 바꾼다 — 사용률로 다시 셈하지 않는다(사이드바 · AI 계정 화면과 같은 값).
 * 시계(nowMs)를 넣어 준다(test/account-usage-consistency.test.ts). dim: 흐린 글(터미널 색) — 기본은 그대로.
 */
export function limitsText(r: Row, nowMs = Date.now(), dim: (s: string) => string = (s) => s): string {
  if (r.limits) return [r.limits.requests_remaining != null ? `요청 ${r.limits.requests_remaining}/${r.limits.requests_limit ?? '?'}` : '', r.limits.tokens_remaining != null ? `토큰 ${kTok(r.limits.tokens_remaining)}/${r.limits.tokens_limit != null ? kTok(r.limits.tokens_limit) : '?'}` : '', r.limits.tokens_reset ? `리셋 ${r.limits.tokens_reset}` : ''].filter(Boolean).join(' · ');
  const cl = r.cli_limits;
  if (!cl) return dim('알려 주지 않음');
  type Seg = { text: string; seen: string };
  const win = (label: string, w: Row | null | undefined): Seg[] => (w ? [{ text: `${label} ${100 - w.remaining_pct}%${w.status === 'allowed_warning' ? ' · 경고' : w.status === 'rejected' ? ' · 한도' : ''}`, seen: seenAgoText(w.observed_at, nowMs) }] : []);
  /** 이어진 창이 같은 때 본 값이면 관측 시각을 한 번만 붙인다. */
  const joinSeen = (segs: Seg[]): string => {
    const out: string[] = [];
    segs.forEach((g, i) => out.push(segs[i + 1]?.seen === g.seen ? g.text : `${g.text} (${g.seen})`));
    return out.join(' · ');
  };
  // 모든 창이 같은 때 본 값이면(한 실행이 함께 알려 준 흔한 경우) 칸 끝에 한 번만 붙인다.
  const all = [...win('', cl.five_hour), ...win('', cl.seven_day), ...(cl.groups ?? []).flatMap((g: Row) => [...win('', g.five_hour), ...win('', g.seven_day)]), ...(cl.others ?? []).flatMap((o: Row) => win('', o))];
  const oneSeen = new Set(all.map((g) => g.seen)).size === 1 ? all[0]!.seen : null;
  const fmt = (segs: Seg[]) => (oneSeen ? segs.map((g) => g.text).join(' · ') : joinSeen(segs));
  const pair = (f: Row | null | undefined, s: Row | null | undefined) => fmt([...win('5시간', f), ...win('7일', s)]);
  // 그 밖의 창(CLI가 알려 준 모델별 주간 · 모르는 종류): 모델별 주간은 "<모델> 주간", 그 밖은 CLI가 준 이름 그대로.
  const others = fmt((cl.others ?? []).flatMap((o: Row) => win(windowShortLabel(o.window, o.model) ?? o.window, o)));
  const expired = (cl.expired ?? []).map((e: Row) => `${e.group ? `${e.group} ` : ''}${windowShortLabel(e.window, e.model) ?? e.window} 지난 창(${seenAgoText(e.observed_at, nowMs)})`).join(' · ');
  const parts = [pair(cl.five_hour, cl.seven_day), ...(cl.groups ?? []).map((g: Row) => { const p = pair(g.five_hour, g.seven_day); return p ? `${g.label} ${p}` : ''; }), others].filter(Boolean);
  return [parts.length ? `${parts.join(' / ')}${oneSeen ? ` (${oneSeen})` : ''}` : dim('관측 전'), expired].filter(Boolean).join(' / ');
}

const KIND_KO: Record<string, string> = { rule: '규칙', pitfall: '함정', fact: '사실' };
const STATUS_KO: Record<string, string> = { active: '적용 중', proposed: '승인 대기', retired: '꺼짐' };

/** 되풀이는 됐으나 아직 가드 후보가 아닌 교훈의 표시. */
const guardWaitingLabel = (l: Row): string => `가드 후보 아님 — ${l.guard_spread}/${l.guard_need}개 작업`;

export function lessonCmd(db: Db, x: Cli): void {
  const [sub, ref] = x.a._.slice(1);
  if (!sub || sub === 'list') {
    const rows = tk.listLessons(db).filter((l) => x.a.flags.all || l.status !== 'retired');
    return x.out(rows, () => {
      x.table(['ID', '상태', '종류', '범위', '적용', '도움(약)/해로움/무효', '내용', '근거'], rows.map((l) => [
        l.id, l.status === 'active' ? STATUS_KO.active! : x.c('33', STATUS_KO[l.status] ?? l.status), KIND_KO[l.kind] ?? l.kind, [l.project_name, l.profile_name].filter(Boolean).join('×') || '공통', String(l.applied),
        `${l.helped}${l.maybe_helped ? `(+${l.maybe_helped})` : ''}/${l.hurt ? x.c('31', String(l.hurt)) : 0}/${l.no_effect}`, `${l.guard_waiting ? x.c('33', `[${guardWaitingLabel(l)}] `) : ''}${x.clip(l.text, 50)}`, l.evidence ? x.clip(l.evidence, 28) : x.c('33', '근거 없음'),
      ]));
      console.log(x.dim('\n적용: 대화 세션과 큐 작업의 실행에 실린 횟수. 도움(약): 실린 작업이 리뷰 1회차에 같은 지적 없이 통과한 횟수(약한 신호, 도움 됨으로 세지 않음).'));
      if (rows.some((l) => l.guard_waiting)) console.log(x.dim('가드 후보 아님: 되풀이는 됐으나 걸친 작업 · 대화가 설정(guard_min_tasks)보다 적어 확인함에 올리지 않음.'));
      console.log(x.dim('자세히: iris lesson show <id>   승인: iris lesson approve <id>   끄기: iris lesson retire <id>   취소된 작업의 교훈 정리: iris lesson cleanup   꺼진 것까지: --all'));
    });
  }
  if (sub === 'add') {
    if (!ref) throw new IrisError('bad_args', '내용을 주세요.');
    const l = tk.addLesson(db, { scope: flag(x, 'scope') ?? 'global', profile: flag(x, 'profile'), project: flag(x, 'project'), text: ref, kind: flag(x, 'kind'), cue: flag(x, 'cue'), evidence: flag(x, 'evidence') ?? '사용자가 직접 정함', expected: flag(x, 'expected'), source: flag(x, 'source') ?? '사용자 입력' }, x.actor);
    return x.out(l ?? { duplicate: true }, () => console.log(l ? `학습을 추가했습니다: ${l.id}` : '같은 내용이 이미 있습니다.'));
  }
  if (sub === 'cleanup') {
    // 취소된 작업에서만 나온 교훈을 끈다. 먼저 무엇이 꺼질지 보여 주고, --apply를 줘야 실제로 끈다.
    const apply = Boolean(x.a.flags.apply);
    const rows = apply ? tk.retireCancelledTaskLessons(db, x.actor) : tk.cancelledTaskLessons(db);
    return x.out({ applied: apply, lessons: rows }, () => {
      if (!rows.length) return console.log('취소된 작업에서만 나온 교훈이 없습니다.');
      console.log(apply ? `${rows.length}건을 껐습니다(지우지 않음 — iris lesson restore <id>로 다시 켤 수 있습니다).` : `취소된 작업에서만 나온 교훈 ${rows.length}건 — 아래를 끕니다:`);
      x.table(['ID', '상태', '나온 작업', '내용'], rows.map((l) => [l.id, apply ? STATUS_KO.retired! : STATUS_KO[l.status] ?? l.status, l.origin_tasks ?? '-', x.clip(l.text, 70)]));
      if (!apply) console.log(x.dim('\n실제로 끄려면: iris lesson cleanup --apply   (다른 작업에서 되풀이된 교훈, 사람이 고치거나 켠 교훈은 대상이 아닙니다)'));
    });
  }
  if (!ref) throw new IrisError('bad_args', '학습 ID를 주세요.');
  if (sub === 'show') {
    const l = tk.listLessons(db).find((r) => r.id === ref);
    if (!l) throw new IrisError('not_found', `학습 항목을 찾을 수 없습니다: ${ref}`, 404);
    const h = lessonHistory(db, ref);
    return x.out({ ...l, ...h }, () => {
      console.log(`${x.bold(l.text)}\n${x.dim(`${l.id} · ${STATUS_KO[l.status] ?? l.status} · ${KIND_KO[l.kind] ?? l.kind} · ${[l.project_name, l.profile_name].filter(Boolean).join(' × ') || '공통'} · ${l.revision}판`)}`);
      console.log(`적용 조건: ${l.cue || '-'}\n근거: ${l.evidence || x.c('33', '근거 없음')}\n기대 효과: ${l.expected || '-'}\n출처: ${l.source}`);
      const taskUses = h.uses.filter((u: Row) => u.task_id && !u.session_id).length;
      console.log(`적용 ${l.applied}번${taskUses ? ` (최근 50건 중 큐 작업 실행 ${taskUses}건)` : ''} — 도움 ${l.helped} · 도움 됐을 수 있음 ${l.maybe_helped ?? 0} · 해로움 ${l.hurt} · 효과 없음 ${l.no_effect} · 되풀이 ${l.recurred}`);
      if (l.guard_waiting) console.log(x.c('33', `${guardWaitingLabel(l)} (되풀이 ${l.recurred}번이지만 걸친 작업 · 대화가 설정 guard_min_tasks보다 적어 확인함에 올리지 않음)`));
      if (h.origins.length) console.log(`나온 작업: ${h.origins.map((o: Row) => `${o.task_id}${o.finding_id ? `(${o.finding_id})` : ''}${o.task_status === 'cancelled' ? ' 취소됨' : ''}`).join(', ')}`);
      for (const u of h.uses) {
        const where = u.session_id ? `대화 ${u.session_title ?? u.session_id}` : `작업 ${u.task_id}${u.task_title ? ` ${x.clip(u.task_title, 30)}` : ''} · 실행 ${u.run_id ?? '-'}`;
        const v = u.verdict ? `[${VERDICT_LABEL[u.verdict as keyof typeof VERDICT_LABEL] ?? u.verdict}] ${u.verdict_reason ?? ''}` : '[판정 없음]';
        console.log(x.dim(`  ${fmtTime(u.judged_at ?? u.created_at).slice(5, 16)} ${u.revision}판 ${v} (${where})`));
      }
      for (const ch of h.changes) console.log(x.dim(`  ${fmtTime(ch.ts).slice(5, 16)} ${ch.actor} ${ch.action}: ${ch.reason}`));
    });
  }
  if (sub === 'approve' || sub === 'retire' || sub === 'restore') {
    tk.setLessonStatus(db, ref, sub === 'retire' ? 'retired' : 'active', x.actor, flag(x, 'reason') ?? '');
    return x.out({ ok: true }, () => console.log(sub === 'retire' ? '껐습니다. 기록은 남아 있고 restore로 다시 켤 수 있습니다.' : '적용했습니다. 새로 시작하는 실행부터 들어갑니다.'));
  }
  if (sub === 'rm') {
    tk.removeLesson(db, ref, x.actor);
    return x.out({ ok: true }, () => console.log('삭제했습니다.'));
  }
  throw new IrisError('bad_args', `모르는 명령: lesson ${sub}`);
}

export function discordCmd(db: Db, x: Cli): void {
  const [sub] = x.a._.slice(1);
  const names = () => new Map(cfg.listProjects(db).map((p) => [p.id, p.name]));
  const show = (c: Row) => x.out({ ...c, token_present: Boolean(process.env[c.token_env]) }, () => {
    const n = names();
    console.log(`Discord 연동: ${c.enabled ? x.c('32', '켜짐') : x.dim('꺼짐')}`);
    console.log(`봇 토큰: 환경 변수 ${x.bold(c.token_env)} ${process.env[c.token_env] ? x.c('32', '(이 셸에 있음)') : x.c('33', '(이 셸에 없음 — iris serve 를 띄우는 셸에 설정해야 합니다)')}`);
    console.log(`허용 사용자 ID: ${c.allowed_user_ids.length ? c.allowed_user_ids.join(', ') : x.c('33', '없음 — 아무도 지시할 수 없습니다')}`);
    console.log(`채널 연결: ${c.bindings.length ? '' : '없음'}`);
    for (const b of c.bindings) console.log(`  ${b.channel_id} → ${n.get(b.project_id) ?? b.project_id}${b.profile_id ? ` (프로필 ${b.profile_id})` : ''}`);
    console.log(`DM: ${c.dm_project_id ? n.get(c.dm_project_id) ?? c.dm_project_id : '받지 않음'}   알림 채널: ${c.notify_channel_id ?? '허용 사용자에게 DM'}`);
    console.log(x.dim('\n바꾼 설정은 iris serve 를 다시 시작하면 적용됩니다.'));
  });
  const cur = getDiscordConfig(db);
  if (!sub || sub === 'status') return show(cur);
  if (sub === 'setup') {
    const users = Array.isArray(x.a.flags.user) ? (x.a.flags.user as string[]) : undefined;
    return show(setDiscordConfig(db, { enabled: true, token_env: flag(x, 'token-env'), allowed_user_ids: users, notify_channel_id: flag(x, 'notify-channel') }, x.actor));
  }
  if (sub === 'on' || sub === 'off') return show(setDiscordConfig(db, { enabled: sub === 'on' }, x.actor));
  if (sub === 'bind') {
    const channel = flag(x, 'channel');
    if (!channel || !flag(x, 'project')) throw new IrisError('bad_args', 'iris discord bind --channel <채널 ID> --project <프로젝트> [--profile <프로필>]');
    const project = cfg.resolveRef(db, 'projects', flag(x, 'project')!, '프로젝트');
    const profile = flag(x, 'profile') ? cfg.resolveRef(db, 'profiles', flag(x, 'profile')!, '프로필') : null;
    return show(setDiscordConfig(db, { bindings: [...cur.bindings.filter((b) => b.channel_id !== channel), { channel_id: channel, project_id: project.id, profile_id: profile?.id ?? null }] }, x.actor));
  }
  if (sub === 'unbind') return show(setDiscordConfig(db, { bindings: cur.bindings.filter((b) => b.channel_id !== flag(x, 'channel')) }, x.actor));
  if (sub === 'dm') {
    const project = flag(x, 'project') ? cfg.resolveRef(db, 'projects', flag(x, 'project')!, '프로젝트') : null;
    const profile = flag(x, 'profile') ? cfg.resolveRef(db, 'profiles', flag(x, 'profile')!, '프로필') : null;
    return show(setDiscordConfig(db, { dm_project_id: project?.id ?? null, dm_profile_id: profile?.id ?? null }, x.actor));
  }
  throw new IrisError('bad_args', `모르는 명령: discord ${sub}`);
}

/** 이 컴퓨터에 Hermes가 있으면 그 스킬을 가져올 수 있다고 알려 준다. */
export function hermesHint(): string | null {
  return existsSync(join(homedir(), '.hermes', 'skills')) ? '이 컴퓨터의 Hermes에 설치된 스킬은 `iris skill install hermes/<이름>` 으로 가져올 수 있습니다.' : null;
}
