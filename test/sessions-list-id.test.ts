// 대화 목록을 번호로 골라 읽기(작업 t_s9vbtfyk): 웹 화면의 알림 "모두"가 오래 돈 대화를 최근 목록 밖에서도 찾게 한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createSession, listSessions } from '../src/core/sessions.ts';

test('listSessions: id를 주면 최근 순 한도와 상관없이 그 대화만 돌려준다(없는 번호면 빈 목록)', () => {
  const w = world({ verify: ['true'] });
  try {
    const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
    const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1' }, 't');
    const first = createSession(w.db, { profile: prof.id, project: 'demo', title: '오래된 대화' }, 'user:cli');
    for (let i = 0; i < 3; i++) createSession(w.db, { profile: prof.id, project: 'demo' }, 'user:cli');
    w.db.run('UPDATE sessions SET updated_at = 1 WHERE id = ?', first.id);
    assert.ok(!listSessions(w.db, { kind: 'chat', limit: 2 }).some((r) => r.id === first.id), '최근 목록에서는 밀려 있다');
    const rows = listSessions(w.db, { id: first.id, limit: 2 });
    assert.deepEqual(rows.map((r) => [r.id, r.title, r.kind, r.parent_id, r.project_name]), [[first.id, '오래된 대화', 'chat', null, 'demo']]);
    assert.deepEqual(listSessions(w.db, { id: 's_none' }), []);
  } finally {
    w.cleanup();
  }
});
