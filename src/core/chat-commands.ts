// 대화 입력 줄의 /명령 해석. 웹 입력칸과 iris chat이 같이 쓴다 — Node 모듈을 가져오지 않는다.
// 명령은 사용자가 친 줄에서만 해석한다. 메시지 API는 본문을 해석하지 않는다(에이전트 글 속 "/mode auto"는 그냥 글).

export const COMMAND_MODES = ['plan', 'ask', 'edit', 'auto'] as const;
export type CommandMode = (typeof COMMAND_MODES)[number];

export type ChatCommand =
  | { type: 'text'; text: string }
  /** value가 null이면 지금 값과 고를 수 있는 것을 보여 준다. "-"는 프로젝트 없음(기본 작업 공간). */
  | { type: 'project'; value: string | null }
  | { type: 'profile'; value: string | null }
  | { type: 'mode'; value: CommandMode | null }
  | { type: 'continue'; field: 'project' | 'profile'; value: string }
  | { type: 'help' }
  /** value가 null이면 지금 모델과 고를 수 있는 것을 보여 준다. "-"는 프로필 기본. 첫 메시지 뒤에도 바꾼다. */
  | { type: 'model'; value: string | null }
  /** 대화의 yolo. value가 null이면 지금 값을 뒤집는다(켜고 끄기 바꾸기), true · false는 /yolo on · off. */
  | { type: 'yolo'; value: boolean | null }
  /** 되돌리기 스냅숏. n이 null이면 목록, 번호를 주면 그 스냅숏으로 되돌리기(미리 보기 → 확인 → 복원). file은 그 파일 하나만. */
  | { type: 'rollback'; n: number | null; file: string | null }
  /** 마지막 주고받기 한 쌍을 대화 기록에서 빼기(확인을 받는다 — 파일은 되돌리지 않는다). */
  | { type: 'undo' }
  /** 마지막 사용자 메시지를 다시 보내기(앞 주고받기는 그대로 남는다). */
  | { type: 'retry' }
  /**
   * 이 대화의 지속 목표(src/core/goal.ts). show: 지금 목표와 진행 보기 · off: 끄기 · set: 세우기(있으면 바꾸기, max를 주면 상한도) ·
   * max: 상한만 바꾸기. 상한은 GOAL_MAX_MIN ~ GOAL_MAX_LIMIT, 기본 GOAL_DEFAULT_MAX.
   */
  | { type: 'goal'; action: 'show' | 'off' | 'set' | 'max'; text: string | null; max: number | null }
  /** 이 대화의 창 사용 내역(src/core/context-usage.ts): 창 크기, 쓴 양과 퍼센트, 자동 요약 문턱, 범주별 어림(늘 다 보인다). */
  | { type: 'context' }
  /** 이 대화가 만든 하위 대화 · 위임, 올린 큐 작업 · 예약, 도는 중인 백그라운드 실행. */
  | { type: 'agents' }
  /** 부르는 쪽이 따로 다루는 낱말(CLI의 /file · /image · /compact · /exit). */
  | { type: 'local'; name: string; arg: string }
  | { type: 'unknown'; name: string; message: string }
  | { type: 'error'; message: string };

export const COMMAND_HELP: [string, string][] = [
  ['/project', '지금 프로젝트와 고를 수 있는 프로젝트'],
  ['/project <번호 · 이름 | ->', '프로젝트 바꾸기(첫 메시지 전). "-"는 기본 작업 공간'],
  ['/profile', '지금 프로필과 고를 수 있는 프로필'],
  ['/profile <번호 · 이름>', '프로필 바꾸기(첫 메시지 전)'],
  ['/model', '지금 모델과 고를 수 있는 모델'],
  ['/model <이름 | ->', '모델 바꾸기(첫 메시지 뒤에도). "-"는 프로필 기본'],
  ['/mode <plan|ask|edit|auto>', '승인 방식 바꾸기(도는 중이면 다음 턴부터)'],
  ['/yolo [on|off]', '이 대화의 yolo 켜고 끄기(도구 승인 물음을 건너뜀 — 외부 동작 · 보호 경로는 그대로 묻는다). 큐의 iris yolo와 따로'],
  ['/rollback', '되돌리기 스냅숏 목록(시각 · 어느 요청 앞인지 · 바뀐 파일 수)'],
  ['/rollback <번호> [파일]', '그 스냅숏으로 작업 폴더 되돌리기(바뀔 파일을 보이고 확인 뒤. 파일을 주면 그 하나만). 되돌리기 직전 상태도 스냅숏으로 남는다'],
  ['/undo', '마지막 주고받기를 대화 기록에서 빼기(확인 뒤). 파일은 되돌리지 않는다 — 파일은 /rollback'],
  ['/retry', '마지막 사용자 메시지를 다시 보내기(앞 주고받기는 남는다)'],
  ['/goal', '이 대화의 지속 목표와 진행(이어 간 횟수 / 상한, 마지막 판정, 쓴 토큰)'],
  ['/goal <글>', '지속 목표 세우기(있으면 바꾸기). 답이 끝날 때마다 끝났는지 판정하고, 안 끝났으면 남은 일을 붙여 스스로 이어 보낸다'],
  ['/goal --max <N> [글]', '자동으로 이어 갈 상한 바꾸기(1 ~ 100, 기본 20). 글을 주면 목표도 함께 세운다'],
  ['/goal off', '지속 목표 끄기(자동 이어 가기를 하지 않는다)'],
  ['/context', '이 대화의 창 사용 내역(창 크기 · 쓴 양과 퍼센트 · 자동 요약 문턱 · 범주별 어림). CLI 실행기가 알려 주지 않으면 "알 수 없음"'],
  ['/agents', '이 대화에서 도는 것(하위 대화 · 위임, 올린 큐 작업 · 예약, 백그라운드 실행)과 상태 · 시작 · 마지막 활동'],
  ['/continue project <번호 · 이름 | ->', '다른 프로젝트의 새 대화로 이어 가기(발췌를 들고 감)'],
  ['/continue profile <번호 · 이름>', '다른 프로필의 새 대화로 이어 가기'],
  ['/help', '명령 목록'],
];

const KNOWN = new Set(['project', 'profile', 'mode', 'continue', 'help', 'model', 'yolo', 'rollback', 'undo', 'retry', 'goal', 'context', 'agents']);

/** 지속 목표의 자동 이어 가기 상한: 기본과 고를 수 있는 범위(정수). */
export const GOAL_DEFAULT_MAX = 20;
export const GOAL_MAX_MIN = 1;
export const GOAL_MAX_LIMIT = 100;
export const GOAL_MAX_MESSAGE = `상한은 ${GOAL_MAX_MIN} ~ ${GOAL_MAX_LIMIT}의 정수여야 합니다. 쓰는 법: /goal --max <N> [글]`;

/** 앞뒤 따옴표 하나씩을 뗀다("내 프로젝트"). */
const unquote = (s: string): string => s.trim().replace(/^(["'])(.*)\1$/, '$2').trim();

/**
 * 한 줄을 해석한다. 줄이 "/영문소문자 낱말"로 시작하고 그 뒤가 공백이거나 끝일 때만 명령 후보다.
 * "//…"은 앞 "/"를 떼고 글로, "/Users/…"처럼 붙은 글 · 대문자 낱말은 그냥 글이다. 모르는 낱말은 보내지 않고 안내한다.
 * local: 부르는 쪽이 따로 다루는 낱말(예: CLI의 file · image · compact · exit · quit).
 */
export function parseCommand(line: string, local: readonly string[] = []): ChatCommand {
  if (line.startsWith('//')) return { type: 'text', text: line.slice(1) };
  const m = /^\/([a-z]+)(?:\s+([\s\S]*))?$/.exec(line.trimEnd());
  if (!m) return { type: 'text', text: line };
  const name = m[1]!;
  const rest = (m[2] ?? '').trim();
  if (local.includes(name)) return { type: 'local', name, arg: rest };
  if (!KNOWN.has(name)) return { type: 'unknown', name, message: `모르는 명령입니다: /${name} — 명령 목록은 /help, 글로 보내려면 //${name}` };
  switch (name) {
    case 'project':
    case 'profile':
    case 'model':
      return { type: name, value: rest ? unquote(rest) : null };
    case 'mode': {
      if (!rest) return { type: 'mode', value: null };
      if (!(COMMAND_MODES as readonly string[]).includes(rest)) return { type: 'error', message: `승인 방식은 ${COMMAND_MODES.join(' | ')} 중 하나여야 합니다.` };
      return { type: 'mode', value: rest as CommandMode };
    }
    case 'yolo': {
      if (!rest) return { type: 'yolo', value: null };
      if (rest !== 'on' && rest !== 'off') return { type: 'error', message: '쓰는 법: /yolo (켜고 끄기 바꾸기) · /yolo on · /yolo off' };
      return { type: 'yolo', value: rest === 'on' };
    }
    case 'rollback': {
      if (!rest) return { type: 'rollback', n: null, file: null };
      const r = /^#?(\d+)(?:\s+([\s\S]+))?$/.exec(rest);
      if (!r || Number(r[1]) < 1) return { type: 'error', message: '쓰는 법: /rollback (스냅숏 목록) · /rollback <번호> [파일]' };
      return { type: 'rollback', n: Number(r[1]), file: r[2] ? unquote(r[2]) || null : null };
    }
    case 'undo':
    case 'retry':
    case 'context':
    case 'agents':
      if (rest) return { type: 'error', message: `쓰는 법: /${name} (뒤에 아무것도 붙이지 않습니다)` };
      return { type: name };
    case 'goal': {
      if (!rest) return { type: 'goal', action: 'show', text: null, max: null };
      if (rest === 'off') return { type: 'goal', action: 'off', text: null, max: null };
      const g = /^--max(?:\s+(\S+))?(?:\s+([\s\S]*))?$/.exec(rest);
      if (!g) return { type: 'goal', action: 'set', text: rest, max: null };
      const n = g[1] ?? '';
      if (!/^\d+$/.test(n) || Number(n) < GOAL_MAX_MIN || Number(n) > GOAL_MAX_LIMIT) return { type: 'error', message: GOAL_MAX_MESSAGE };
      const text = (g[2] ?? '').trim();
      return text ? { type: 'goal', action: 'set', text, max: Number(n) } : { type: 'goal', action: 'max', text: null, max: Number(n) };
    }
    case 'continue': {
      const c = /^(project|profile)\s+([\s\S]+)$/.exec(rest);
      if (!c) return { type: 'error', message: '쓰는 법: /continue project <번호 · 이름 | -> 또는 /continue profile <번호 · 이름>' };
      return { type: 'continue', field: c[1] as 'project' | 'profile', value: unquote(c[2]!) };
    }
    default:
      return { type: 'help' };
  }
}
