// 실행기 로고 자리(계정 사용량 5). 데이터 홈의 logos/<실행기>.svg|png|webp가 있으면 웹 맨 아래 사용량 줄이 글자 표시 대신 그 그림을 쓴다.
// 저장소는 로고 그림을 담지 않는다(각 회사의 상표) — 사용자가 데이터 홈에 직접 넣는다.
// 실행기 이름은 등록된 실행기 목록(RUNNERS)에 있는 것만 받는다(경로 글자를 받지 않는다). 확장자는 셋만, 256KB까지, 링크는 따라가지 않는다.
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RUNNERS } from './config.ts';
import { IrisError } from './util.ts';

export const LOGO_DIR = 'logos';
export const LOGO_MAX_BYTES = 256 * 1024;
/** 찾는 차례이자 허용하는 확장자 전부. Content-Type은 이 표에 있는 것만 보낸다. */
export const LOGO_TYPES: ReadonlyArray<readonly [ext: string, type: string]> = [
  ['svg', 'image/svg+xml'],
  ['png', 'image/png'],
  ['webp', 'image/webp'],
];
/** doctor · README가 보이는 한 줄. */
export const LOGO_HINT = `로고는 <데이터 홈>/${LOGO_DIR}/<실행기>.svg|png|webp(256KB까지, 실행기: ${RUNNERS.join(' · ')})에 두면 웹 맨 아래 사용량 줄에 보인다(없으면 글자 표시)`;

const isRunner = (r: string): boolean => (RUNNERS as readonly string[]).includes(r);

/** 그 실행기의 쓸 수 있는 로고 파일(일반 파일 · 크기 안쪽). 없으면 null. */
function findLogo(home: string, runner: string): { path: string; type: string } | null {
  for (const [ext, type] of LOGO_TYPES) {
    const path = join(home, LOGO_DIR, `${runner}.${ext}`);
    try {
      const st = lstatSync(path);
      if (st.isFile() && st.size > 0 && st.size <= LOGO_MAX_BYTES) return { path, type };
    } catch {
      /* 없으면 다음 확장자 */
    }
  }
  return null;
}

/** 로고 그림이 있는 실행기 이름(RUNNERS 차례). 화면이 없는 그림을 요청하지 않게 요약 응답에 싣는다. */
export function listRunnerLogos(home: string): string[] {
  return RUNNERS.filter((r) => findLogo(home, r) !== null);
}

/** 그 실행기의 로고 바이트와 종류. 모르는 실행기 이름은 400, 그림이 없으면 404. */
export function readRunnerLogo(home: string, runner: string): { data: Buffer; type: string } {
  if (!isRunner(runner)) throw new IrisError('bad_runner', `실행기는 ${RUNNERS.join(' | ')} 중 하나여야 합니다.`);
  const f = findLogo(home, runner);
  if (!f) throw new IrisError('not_found', `${runner} 실행기의 로고가 없습니다.`, 404);
  const data = readFileSync(f.path);
  // 찾은 뒤 파일이 커졌으면 내주지 않는다.
  if (data.length > LOGO_MAX_BYTES) throw new IrisError('not_found', `${runner} 실행기의 로고가 없습니다.`, 404);
  return { data, type: f.type };
}
