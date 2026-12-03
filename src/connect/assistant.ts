// 도우미 실행: 11단계의 에이전트 기능(아침 요약 다듬기 · 할 일 제안 판단)이 모델을 한 번 부르는 곳.
// 대화 루프를 돌리지 않는다 — 요청 한 번, 응답 한 번. 도구는 부르는 쪽이 정한 것만 주고(다듬기: 없음, 판단: 할 일 제안 하나),
// 모델이 부른 도구는 여기서 실행하지 않고 그대로 돌려준다(부르는 쪽이 이름 · 입력을 검사해 쓴다).
// 계정 고르기 · 한도 · 인증 실패 처리는 대화와 같은 함수(routedCall)를 지난다. 사용량은 model_calls에 남는다(세션 ID 자리에 "assistant:<용도>").
import type { Db, Row } from '../core/db.ts';
import { IrisError } from '../core/util.ts';
import { getSettings } from '../core/settings.ts';
import { inflateProfile } from '../core/config.ts';
import { routedCall } from '../agent/runner.ts';
import { isText, isToolUse, type ToolSpec, type ToolUseBlock } from '../agent/types.ts';

export interface AssistantResult {
  text: string;
  tools: ToolUseBlock[];
  profile: string;
  model: string;
}

/** 설정의 도우미 프로필. 없거나 쓸 수 없으면 까닭과 함께 던진다(부르는 쪽은 규칙으로 대신한다). */
export function assistantProfile(db: Db): Row {
  const id = getSettings(db).assistant_profile;
  if (!id) throw new IrisError('no_assistant', '도우미 프로필이 정해지지 않았습니다(설정 assistant_profile — native 실행기 프로필).');
  const raw = db.get('SELECT * FROM profiles WHERE id = ?', id);
  if (!raw) throw new IrisError('no_assistant', `도우미 프로필을 찾을 수 없습니다: ${id}`);
  const p = inflateProfile(raw);
  if (p.runner !== 'native') throw new IrisError('no_assistant', `도우미 프로필은 native 실행기여야 합니다: ${p.name}`);
  if (!p.model) throw new IrisError('no_assistant', `도우미 프로필에 모델이 없습니다: ${p.name}`);
  return p;
}

/** 모델을 한 번 부른다. tools는 그 실행에 줄 도구의 전부다. */
export async function assistantCall(db: Db, purpose: string, req: { system: string; user: string; tools: ToolSpec[]; maxTokens?: number; signal?: AbortSignal }): Promise<AssistantResult> {
  const p = assistantProfile(db);
  const call = routedCall(db, p.id, { session_id: `assistant:${purpose}` });
  const { res } = await call({ model: p.model, system: req.system, messages: [{ role: 'user', content: [{ type: 'text', text: req.user }] }], tools: req.tools, maxTokens: req.maxTokens ?? 2000, effort: 'low', signal: req.signal ?? AbortSignal.timeout(120_000) }, 'main');
  return { text: res.content.filter(isText).map((b) => b.text).join('').trim(), tools: res.content.filter(isToolUse), profile: p.name, model: res.model || p.model };
}
