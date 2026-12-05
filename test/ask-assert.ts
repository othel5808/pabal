// 확인함 요청 글이 용건부터 시작하고, 고르면 각각 어떻게 되는지가 본문 안에 있는지 보는 시험 도우미(엔진 · 엔진 밖 요청이 같이 쓴다).
import assert from 'node:assert/strict';
import type { InboxOption } from '../src/core/tasks.ts';
import { askLine } from '../src/engine/ask-body.ts';
import type { Row } from '../src/core/db.ts';

// askUser가 선택지 설명 끝에 붙이는 메모 행방 문구 — 본문 줄에는 되풀이하지 않는다.
const MEMO_TAIL = / ?메모는 (작업자에게 결정으로 전달됩니다|기록에만 남습니다)\.$/;

/** (가) 첫 줄이 "무엇을 정해 주세요 — 고를 수 있는 것" (나) 본문 안에 선택지마다 "<label>: <효과>" 줄. */
export function assertAsk(item: Row, kind: string): void {
  assert.equal(item.kind, kind);
  const first = askLine(item.body);
  assert.match(first, /주세요 — /, `${kind}: 첫 줄이 용건이어야 한다 — ${first}`);
  for (const o of item.options as InboxOption[]) {
    assert.ok(first.includes(o.label), `${kind}: 첫 줄에 고를 수 있는 것(${o.label})`);
    const effect = o.effect.replace(MEMO_TAIL, '').trim();
    assert.ok(item.body.includes(`- ${o.label}: ${effect}`), `${kind}: 본문에 "${o.label}"의 효과가 있어야 한다\n${item.body}`);
  }
}
