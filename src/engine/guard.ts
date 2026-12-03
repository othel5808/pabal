// 작업자·검증 명령에 넘길 실행 환경. 외부 공개 통로와 운영 데이터 경로를 뺀다(H-19·H-20).
// 앱 수준 경계다: 실수를 막는 장치이지, 악의적 우회를 막는 OS 격리가 아니다.
import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { exec } from './exec.ts';
import { remotes } from './git.ts';

const GH_BLOCKED = ['pr create', 'pr merge', 'pr close', 'pr reopen', 'pr review', 'pr comment', 'repo create', 'repo delete', 'repo fork', 'repo edit', 'release create', 'release delete', 'release upload', 'issue create', 'issue close', 'issue comment', 'gist create', 'workflow run', 'api'];

function findOnPath(name: string, exclude: string): string | null {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir || dir === exclude) continue;
    const p = join(dir, name);
    if (existsSync(p)) return p;
  }
  return null;
}

/** gh 앞에 서는 대리 스크립트: 외부에 글을 쓰는 하위 명령만 막고 나머지는 그대로 넘긴다. */
export function ensureShims(home: string): string {
  const dir = join(home, 'shims');
  const real = findOnPath('gh', dir);
  const cases = GH_BLOCKED.map((c) => `"${c}"`).join('|');
  const script = `#!/bin/sh
# iris가 만든 파일. 작업자의 외부 공개 동작을 막는다.
case "$1 $2" in
  ${cases}|"api "*) echo "iris: 외부 공개 동작(gh $1 $2)은 작업자에게 막혀 있습니다. 사용자가 직접 실행해야 합니다." >&2; exit 97;;
esac
case "$1" in api) echo "iris: gh api 는 작업자에게 막혀 있습니다." >&2; exit 97;; esac
${real ? `exec "${real}" "$@"` : 'echo "gh: not installed" >&2; exit 127'}
`;
  const path = join(dir, 'gh');
  writeFileSync(path, script);
  chmodSync(path, 0o755);

  // git 대리 스크립트: push만 막는다. 전역 옵션(-C, -c 등)을 건너뛰고 첫 하위 명령을 본다.
  const realGit = findOnPath('git', dir) ?? '/usr/bin/git';
  const gitScript = `#!/bin/sh
# iris가 만든 파일. 작업자의 git push를 막는다.
skip=0
for a in "$@"; do
  if [ "$skip" = 1 ]; then skip=0; continue; fi
  case "$a" in
    -C|-c|--git-dir|--work-tree|--namespace|--exec-path|--config-env) skip=1;;
    -*) ;;
    push|send-pack) echo "iris: git push 는 작업자에게 막혀 있습니다. 반영은 시스템이 검증 뒤에 하고, 원격 공개는 사용자가 직접 합니다." >&2; exit 97;;
    *) break;;
  esac
done
exec "${realGit}" "$@"
`;
  const gitPath = join(dir, 'git');
  writeFileSync(gitPath, gitScript);
  chmodSync(gitPath, 0o755);

  // security 대리 스크립트: 키체인을 읽는 하위 명령과 대화형(-i · -p)만 막는다. 연결 계정의 비밀값이 키체인에 있다(src/connect/secrets.ts).
  // /usr/bin/security를 경로로 직접 부르면 이 스크립트를 지나지 않는다 — 그 모양은 에이전트 도구의 판정(agent/tools.ts keychainRead)이 막는다.
  // 예외 하나: Claude Code CLI는 자기 로그인을 `security find-generic-password -a <사용자> -w -s "Claude Code-…"`로 읽는다(2026-12-03 실측).
  // 이것까지 막으면 작업자 · 리뷰어 CLI가 "Not logged in"으로 끝난다. 그래서 서비스 이름(-s)이 모두 "Claude Code"로 시작할 때만 지나가게 한다.
  // 서비스 이름이 없거나 하나라도 다른 이름이면(연결 계정의 iris.connect 포함) 막는다.
  const realSecurity = findOnPath('security', dir);
  const securityScript = `#!/bin/sh
# iris가 만든 파일. 작업자가 키체인의 비밀값을 읽지 못하게 한다.
blocked() { echo "iris: 키체인을 읽는 명령(security $1)은 작업자에게 막혀 있습니다." >&2; exit 97; }
for a in "$@"; do
  case "$a" in
    -*i*|-*p*) echo "iris: security 대화형(-i)은 작업자에게 막혀 있습니다(키체인의 비밀값을 읽을 수 있다)." >&2; exit 97;;
    -*) ;;
    find-internet-password|dump-keychain) blocked "$a";;
    find-generic-password)
      seen=0; prev=""
      for b in "$@"; do
        svc=""; has=0
        if [ "$prev" = "-s" ]; then svc="$b"; has=1; fi
        case "$b" in -s?*) svc="\${b#-s}"; has=1;; esac
        if [ "$has" = 1 ]; then
          seen=1
          case "$svc" in "Claude Code"*) ;; *) blocked "$a";; esac
        fi
        prev="$b"
      done
      [ "$seen" = 1 ] || blocked "$a"
      break;;
    *) break;;
  esac
done
${realSecurity ? `exec "${realSecurity}" "$@"` : 'echo "security: not installed" >&2; exit 127'}
`;
  const securityPath = join(dir, 'security');
  writeFileSync(securityPath, securityScript);
  chmodSync(securityPath, 0o755);
  return dir;
}

export function workerEnv(home: string, repo: string | null, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return workerEnvFor(home, repo ? remotes(repo) : [], extra);
}

/**
 * workerEnv와 같되, 원격 목록을 제한 시간이 있는 비동기 git 호출로 읽는다(이벤트 루프를 막지 않는다).
 * 서버 시작 점검처럼 서버가 응답하는 동안 도는 곳에서 쓴다.
 * 원격 목록을 읽지 못하면(시간 초과 · 실패) 실제 작업자 환경을 알 수 없으므로 대체 환경을 만들지 않고 오류를 던진다.
 */
export async function workerEnvAsync(home: string, repo: string | null, timeoutMs: number, extra: Record<string, string> = {}): Promise<NodeJS.ProcessEnv> {
  let names: string[] = [];
  if (repo) {
    const r = await exec({ cmd: 'git', args: ['-C', repo, 'remote'], cwd: repo, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, stdin: '', timeoutMs, keep: 64_000 });
    if (r.timedOut) throw new Error('원격 목록(git remote)을 읽지 못함: 제한 시간 초과');
    if (r.spawnError || r.code !== 0) throw new Error(`원격 목록(git remote)을 읽지 못함: ${r.spawnError ? 'git을 실행하지 못함' : `종료 코드 ${r.code}`}`);
    names = r.output.split('\n').map((l) => l.trim()).filter(Boolean);
  }
  return workerEnvFor(home, names, extra);
}

/** 원격 이름 목록이 주어졌을 때의 작업자 환경. */
export function workerEnvFor(home: string, remoteNames: string[], extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith('IRIS_') || k.startsWith('GIT_CONFIG_')) continue;
    env[k] = v;
  }
  env.PATH = `${join(home, 'shims')}${delimiter}${process.env.PATH ?? ''}`;
  env.GIT_TERMINAL_PROMPT = '0';
  // 모든 원격의 push URL을 쓸 수 없는 값으로 덮는다. 저장소 설정 파일은 건드리지 않는다.
  const keys = remoteNames.length ? remoteNames : ['origin'];
  env.GIT_CONFIG_COUNT = String(keys.length);
  keys.forEach((name, i) => {
    env[`GIT_CONFIG_KEY_${i}`] = `remote.${name}.pushurl`;
    env[`GIT_CONFIG_VALUE_${i}`] = 'disabled://iris-blocks-push';
  });
  return { ...env, ...extra };
}
