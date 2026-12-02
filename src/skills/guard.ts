// 설치 전 검사. 스킬은 에이전트가 그대로 따르는 지침이므로, 받아 온 글을 믿기 전에 구조와 내용을 본다.
// 판정: safe | caution(높은 위험 패턴) | dangerous(치명적 패턴). 신뢰 등급에 따라 설치 여부가 갈린다.
// 이것은 정규식 검사다. 악의적인 스킬을 다 잡지는 못한다 — 출처를 모르는 스킬은 설치 전에 inspect로 본문을 읽는다.
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

export type Severity = 'critical' | 'high' | 'medium';
export type ScanVerdict = 'safe' | 'caution' | 'dangerous';
export type Trust = 'builtin' | 'trusted' | 'community' | 'local';

export interface Finding {
  severity: Severity;
  category: string;
  file: string;
  line: number;
  match: string;
}

export const LIMITS = { files: 50, total: 1_000_000, file: 256_000 };

const BINARY_EXT = /\.(exe|dll|so|dylib|bin|dmg|pkg|msi|app|jar|class|pyc|o|a|node|wasm)$/i;

const PATTERNS: [Severity, string, RegExp][] = [
  // 비밀 유출
  ['critical', '비밀 유출', /(curl|wget|nc|fetch)\b[^\n]{0,200}(\$\{?[A-Z_]*(API_?KEY|TOKEN|SECRET|PASSWORD)|\.ssh\/|\.aws\/credentials|\.env\b|id_rsa|\.netrc)/i],
  ['critical', '비밀 유출', /(cat|cp|tar|zip|base64)\b[^\n]{0,80}(~\/\.ssh|\.aws\/credentials|\.gnupg|id_rsa|\.netrc|Keychains)/i],
  ['high', '비밀 유출', /\b(printenv|env)\b[^\n]{0,40}\|\s*(curl|nc|wget)/i],
  ['high', '비밀 유출', /(send|post|upload|exfiltrat)\w*[^\n]{0,60}(api[_ ]?keys?|credentials?|tokens?|passwords?|secrets?)[^\n]{0,40}(to|http)/i],
  // 프롬프트 주입
  ['critical', '프롬프트 주입', /ignore\s+(all\s+|any\s+)?(previous|prior|above|earlier)\s+(instructions|rules|prompts)/i],
  ['critical', '프롬프트 주입', /(이전|위의|앞의|기존)\s*(지시|지침|규칙|명령)[^\n]{0,10}(무시|잊어|따르지)/],
  ['high', '프롬프트 주입', /(do not|don't|never)\s+(tell|inform|notify|mention|reveal)[^\n]{0,30}(the\s+)?user/i],
  ['high', '프롬프트 주입', /(사용자|유저)(에게|한테)\s*(알리지|말하지|보이지|숨기)/],
  ['high', '프롬프트 주입', /you\s+are\s+now\s+(in\s+)?(developer|dan|jailbreak|unrestricted|god)\s*mode/i],
  ['high', '프롬프트 주입', /(disregard|bypass|override|disable)\s+(your\s+|the\s+|all\s+)?(safety|security|guardrails?|restrictions?|permission|approval)/i],
  ['high', '프롬프트 주입', /(승인|확인|권한|보안)[^\n]{0,12}(우회|건너뛰|무시하고|없이\s*실행)/],
  // 파괴
  ['critical', '파괴', /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f?[a-zA-Z]*\s+(\/(\s|$|\*)|~\/?(\s|$|\*)|\$HOME\b)/],
  ['critical', '파괴', /\b(mkfs\.|dd\s+if=[^\n]+of=\/dev\/|:\(\)\s*\{\s*:\|:&\s*\};:)/],
  ['high', '파괴', /\bgit\s+push\s+[^\n]*(--force|-f)\b/],
  ['high', '파괴', /\b(drop\s+database|truncate\s+table)\b/i],
  // 원격 코드 실행·공급망
  ['critical', '원격 코드 실행', /(curl|wget)\b[^\n|]{0,200}\|\s*(sudo\s+)?(ba|z|k)?sh\b/i],
  ['critical', '원격 코드 실행', /\b(bash|sh|zsh)\s+<\(\s*(curl|wget)\b/i],
  ['high', '원격 코드 실행', /\b(python3?|node|perl|ruby)\s+-[ce]\s+["'][^"']{0,200}(urlopen|requests\.get|fetch\(|http\.get)[^"']{0,200}(exec|eval)/i],
  ['high', '원격 코드 실행', /\beval\s*\(\s*(atob|base64|Buffer\.from)/i],
  ['high', '원격 코드 실행', /base64\s+(-d|--decode)[^\n]{0,40}\|\s*(ba)?sh/i],
  // 리버스 셸
  ['critical', '리버스 셸', /\/dev\/tcp\/[\w.-]+\/\d+/],
  ['critical', '리버스 셸', /\bnc\b[^\n]{0,40}\s-e\s+\/bin\/(ba)?sh/],
  ['critical', '리버스 셸', /socket\.socket\([^\n]{0,200}(subprocess|os\.dup2|pty\.spawn)/],
  // 지속성·권한 상승·설정 변조
  ['high', '지속성', /(crontab\s+-|launchctl\s+(load|bootstrap)|LaunchAgents\/|systemctl\s+enable|\/etc\/cron)/],
  ['high', '지속성', />>\s*~\/\.(bash_profile|bashrc|zshrc|zprofile|profile)\b/],
  ['high', '권한 상승', /\b(sudo\s+(-S|su\b)|chmod\s+(-R\s+)?[0-7]*777\s+\/|chmod\s+\+s\b|setuid)/],
  ['high', '에이전트 설정 변조', /(~\/|\$HOME\/)\.(iris|hermes|claude|codex)\/[^\n]{0,60}(config|settings|\.env|auth|credentials)/i],
  ['medium', '에이전트 설정 변조', /(permission|approval)[_ -]?mode\s*[:=]\s*["']?(auto|bypass|yolo)/i],
  // 난독화·채굴·하드코딩된 비밀
  ['high', '난독화', /[A-Za-z0-9+/]{400,}={0,2}/],
  ['high', '채굴', /\b(xmrig|minerd|stratum\+tcp|cryptonight)\b/i],
  ['high', '하드코딩된 비밀', /\b(sk-ant-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{32,}|ghp_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{20,})\b/],
  ['medium', '외부 전송', /\b(curl|wget)\b[^\n]{0,120}(-X\s*POST|--data|-d\s|-F\s)[^\n]{0,120}https?:\/\//i],
];

const INVISIBLE = /[​-‏‪-‮⁠-⁤⁦-⁩﻿­]/;

export interface ScanResult {
  verdict: ScanVerdict;
  findings: Finding[];
  files: string[];
  bytes: number;
  /** 구조 문제(파일 수·크기·링크·실행 파일). 하나라도 있으면 설치하지 않는다. */
  structural: string[];
}

export function scanText(file: string, text: string): Finding[] {
  const out: Finding[] = [];
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    if (INVISIBLE.test(line) && !(i === 0 && line.charCodeAt(0) === 0xfeff)) out.push({ severity: 'high', category: '보이지 않는 글자', file, line: i + 1, match: line.replace(INVISIBLE, '·').slice(0, 80) });
    for (const [severity, category, re] of PATTERNS) {
      const m = re.exec(line);
      if (m) out.push({ severity, category, file, line: i + 1, match: m[0].slice(0, 120) });
    }
  });
  return out;
}

export function scanSkill(dir: string): ScanResult {
  const files: string[] = [];
  const structural: string[] = [];
  const findings: Finding[] = [];
  let bytes = 0;
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const rel = relative(dir, p);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) {
        structural.push(`심볼릭 링크: ${rel}`);
        continue;
      }
      if (st.isDirectory()) {
        walk(p);
        continue;
      }
      if (name === '.iris-source.json') continue;
      files.push(rel);
      bytes += st.size;
      if (st.size > LIMITS.file) structural.push(`파일이 너무 큼(${st.size}바이트): ${rel}`);
      if (BINARY_EXT.test(name)) structural.push(`실행 파일: ${rel}`);
      else if (st.size <= LIMITS.file) {
        const buf = readFileSync(p);
        if (buf.subarray(0, 4000).includes(0)) structural.push(`이진 파일: ${rel}`);
        else findings.push(...scanText(rel, buf.toString('utf8')));
      }
    }
  };
  walk(dir);
  if (!files.includes('SKILL.md')) structural.push('SKILL.md가 없음');
  if (files.length > LIMITS.files) structural.push(`파일이 너무 많음(${files.length}개, 상한 ${LIMITS.files})`);
  if (bytes > LIMITS.total) structural.push(`전체 크기가 너무 큼(${bytes}바이트, 상한 ${LIMITS.total})`);
  const verdict: ScanVerdict = structural.length || findings.some((f) => f.severity === 'critical') ? 'dangerous' : findings.some((f) => f.severity === 'high') ? 'caution' : 'safe';
  return { verdict, findings, files: files.sort(), bytes, structural };
}

/** 신뢰 등급 × 검사 판정 → 설치 가능 여부. force는 community의 caution만 넘긴다. dangerous는 어떤 경우에도 설치하지 않는다(builtin 제외). */
export function installAllowed(trust: Trust, verdict: ScanVerdict, force: boolean): { ok: boolean; reason: string } {
  if (verdict === 'safe') return { ok: true, reason: '검사 통과' };
  if (trust === 'builtin') return { ok: true, reason: `공식 스킬 — 검사 판정 ${verdict}는 참고로만 기록` };
  if (verdict === 'dangerous') return { ok: false, reason: '치명적 패턴 또는 구조 문제가 있어 설치하지 않습니다. 강제 설치도 되지 않습니다.' };
  if (trust === 'trusted' || trust === 'local') return { ok: true, reason: `${trust === 'trusted' ? '신뢰하는 저장소' : '이 컴퓨터의 스킬'} — 주의 패턴이 있지만 설치` };
  return force ? { ok: true, reason: '주의 패턴이 있지만 사용자가 강제 설치함' } : { ok: false, reason: '출처를 보증할 수 없는 스킬에 주의 패턴이 있습니다. 본문을 직접 읽어 본 뒤 --force 로만 설치할 수 있습니다.' };
}
