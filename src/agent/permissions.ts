// 도구 승인 판정. 규칙 문서가 아니라 여기서 강제한다(X8).
import type { ActionKind } from './tools.ts';

export type Decision = { action: 'allow' } | { action: 'ask'; reason: string } | { action: 'deny'; reason: string };

export const MODE_LABEL: Record<string, string> = {
  plan: '계획(읽기만)',
  ask: '묻기(쓰기·실행마다 승인)',
  edit: '수정 자동(파일 수정은 자동, 실행은 승인)',
  auto: '자동(실행까지 자동, 외부·파괴적 동작만 승인)',
};

export interface DecideInput {
  mode: string;
  /** 사용자가 지켜보지 않는 실행(큐 작업·리뷰). 물을 수 없으므로 "묻기"는 "거부"가 된다. */
  unattended: boolean;
  tool: string;
  kind: ActionKind;
  /** 작업 폴더 밖 경로를 건드리면 그 경로. */
  outside?: string;
  /** 하네스 자신의 데이터 홈을 건드리는지. */
  touchesHome: boolean;
  /** 이 세션에서 사용자가 "항상 허용"한 것들. */
  allow: string[];
  /** 외부·파괴적 동작의 "항상 허용"은 같은 명령에만 적용된다. */
  exact: string;
}

export const allowKey = (tool: string, kind: ActionKind, exact: string): string => (kind === 'external' || kind === 'destructive' ? `exact:${exact}` : kind === 'network' ? 'kind:network' : `kind:${tool}:${kind}`);

export function decide(i: DecideInput): Decision {
  if (i.touchesHome) return { action: 'deny', reason: '하네스의 데이터 폴더는 에이전트가 읽거나 쓸 수 없습니다.' };
  const ask = (reason: string): Decision => (i.unattended ? { action: 'deny', reason: `${reason} — 지켜보는 사용자가 없는 실행이라 승인을 받을 수 없어 막았습니다.` } : { action: 'ask', reason });
  const remembered = i.allow.includes(allowKey(i.tool, i.kind, i.exact));

  if (i.kind === 'read') {
    if (!i.outside) return { action: 'allow' };
    return i.allow.includes('kind:outside-read') ? { action: 'allow' } : ask(`작업 폴더 밖을 읽으려 합니다: ${i.outside}`);
  }
  if (i.mode === 'plan') return { action: 'deny', reason: '계획 모드에서는 읽기만 할 수 있습니다. 바꾸려는 내용을 계획으로 설명하세요.' };
  if (i.kind === 'external') return remembered ? { action: 'allow' } : ask('외부에 공개하거나 외부 시스템을 바꾸는 동작입니다');
  if (i.kind === 'destructive') return remembered ? { action: 'allow' } : ask('되돌리기 어려운 동작입니다');
  if (i.outside) return ask(`작업 폴더 밖에 쓰려 합니다: ${i.outside}`);
  if (remembered) return { action: 'allow' };
  if (i.kind === 'write') return i.mode === 'ask' ? ask('파일을 바꿉니다') : { action: 'allow' };
  if (i.kind === 'network') return i.mode === 'ask' ? ask('외부 주소를 읽습니다') : { action: 'allow' };
  // exec
  return i.mode === 'auto' ? { action: 'allow' } : ask('명령을 실행합니다');
}
