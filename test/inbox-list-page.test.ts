// 대기 목록을 여러 쪽으로 읽기(작업 t_s9vbtfyk): 웹 화면의 알림이 끊긴 동안 200건 넘게 생긴 새 요청도 빠짐없이 보게 한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import { addInbox, listInbox } from '../src/core/tasks.ts';

test('listInbox: before · before_id로 다음 쪽을 읽는다 — 만든 때가 같은 요청도 쪽 경계에서 빠지거나 겹치지 않는다', () => {
  const w = world({ verify: ['true'] });
  try {
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push(addInbox(w.db, { kind: 'question', title: `요청 ${i}`, options: [{ key: 'ok', label: '확인' }] as any }, 'user:cli')!);
    // 만든 때를 일부러 겹치게 한다.
    ids.forEach((id, i) => w.db.run('UPDATE inbox SET created_at = ? WHERE id = ?', 1000 + Math.floor(i / 3), id));
    const seen: string[] = [];
    let before: { created_at: number; id: string } | undefined;
    for (let n = 0; n < 10; n++) {
      const page = listInbox(w.db, { status: 'pending', limit: 3, before });
      seen.push(...page.map((r) => r.id));
      if (page.length < 3) break;
      const last = page[page.length - 1]!;
      before = { created_at: last.created_at, id: last.id };
    }
    assert.deepEqual([...seen].sort(), [...ids].sort(), '모두 한 번씩');
    assert.equal(new Set(seen).size, seen.length, '겹치지 않는다');
    const ca = seen.map((id) => Number(w.db.get('SELECT created_at FROM inbox WHERE id = ?', id)!.created_at));
    assert.deepEqual(ca, [...ca].sort((a, b) => b - a), '새것부터');
  } finally {
    w.cleanup();
  }
});
