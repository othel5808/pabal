// 엔진이 확인함에 올리는 요청 글(작업이 멈춘 종류)이 용건부터 시작하고, 고르면 각각 어떻게 되는지가 본문 안에 있는가.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { world, fake, gitIn, type World } from './helpers.ts';
import { createTask, getTask, listInbox, cancelTask, type InboxOption } from '../src/core/tasks.ts';
import { addProfile, updateProject } from '../src/core/config.ts';
import { askBody, askLine } from '../src/engine/ask-body.ts';
import type { Row } from '../src/core/db.ts';

// askUser가 선택지 설명 끝에 붙이는 메모 행방 문구 — 본문 줄에는 되풀이하지 않는다.
const MEMO_TAIL = / ?메모는 (작업자에게 결정으로 전달됩니다|기록에만 남습니다)\.$/;

/** (가) 첫 줄이 "무엇을 정해 주세요 — 고를 수 있는 것" (나) 본문 안에 선택지마다 "<label>: <효과>" 줄. */
function assertAsk(item: Row, kind: string): void {
  assert.equal(item.kind, kind);
  const first = askLine(item.body);
  assert.match(first, /주세요 — /, `${kind}: 첫 줄이 용건이어야 한다 — ${first}`);
  for (const o of item.options as InboxOption[]) {
    assert.ok(first.includes(o.label), `${kind}: 첫 줄에 고를 수 있는 것(${o.label})`);
    const effect = o.effect.replace(MEMO_TAIL, '').trim();
    assert.ok(item.body.includes(`- ${o.label}: ${effect}`), `${kind}: 본문에 "${o.label}"의 효과가 있어야 한다\n${item.body}`);
  }
}

function only(w: World, kind: string, taskId?: string): Row {
  const items = listInbox(w.db).filter((i) => i.kind === kind && (!taskId || i.task_id === taskId));
  assert.equal(items.length, 1, `${kind} 요청 하나`);
  return items[0]!;
}

test('askBody: 용건 줄 · 앞서 한 일 · 문제 · 고르면 · 확인하지 못한 것 · 원문 순서, 빈 칸은 뺀다', () => {
  const opts = [{ id: 'a', label: '가', effect: '가를 합니다.' }, { id: 'b', label: '나', effect: ' 나를 합니다. ' }];
  assert.equal(
    askBody({ ask: '정해 주세요', before: '전에 한 일', problem: '문제', unknown: '모름', detail: '원문\n둘째 줄' }, opts),
    '정해 주세요 — 가 · 나\n\n앞서 한 일: 전에 한 일\n문제: 문제\n고르면:\n- 가: 가를 합니다.\n- 나: 나를 합니다.\n확인하지 못한 것: 모름\n\n원문\n둘째 줄',
  );
  assert.equal(askBody({ ask: '정해 주세요' }, opts), '정해 주세요 — 가 · 나\n\n고르면:\n- 가: 가를 합니다.\n- 나: 나를 합니다.');
});

test('시도 상한(attempts_exhausted) · 반영 승인(merge_approval)', async () => {
  const w = world({ verify: ['test ! -f a.txt || grep -q ok a.txt'], max_attempts: 1 });
  try {
    const a = createTask(w.db, { project: 'demo', title: 'a', body: fake({ work: [{ write: { 'a.txt': 'bad\n' } }] }) }, 'test').task;
    await w.engine.drain();
    const item = only(w, 'attempts_exhausted', a.id);
    assertAsk(item, 'attempts_exhausted');
    assert.match(item.body, /마지막 실패/, '긴 원문은 그대로 붙는다');
  } finally {
    w.cleanup();
  }
  const w2 = world({ merge_policy: 'approval', verify: ['true'] });
  try {
    createTask(w2.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'a.txt': '1' } }] }) }, 'test');
    await w2.engine.drain();
    const item = only(w2, 'merge_approval');
    assertAsk(item, 'merge_approval');
    assert.match(item.body, /통과 · true/);
  } finally {
    w2.cleanup();
  }
});

test('보호 경로(protected_paths) · 기준 브랜치가 이미 실패(baseline_broken)', async () => {
  const w = world({ protected: ['test/**'], verify: ['true'] });
  try {
    createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'test/x.js': 'skip()' } }] }) }, 'test');
    await w.engine.drain();
    const item = only(w, 'protected_paths');
    assertAsk(item, 'protected_paths');
    assert.match(item.body, /test\/x\.js/);
  } finally {
    w.cleanup();
  }
  const w2 = world({ verify: ['test -f never.txt'] });
  try {
    createTask(w2.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'a.txt': '1' } }] }) }, 'test');
    await w2.engine.drain();
    const item = only(w2, 'baseline_broken');
    assertAsk(item, 'baseline_broken');
    assert.match(item.body, /명령: test -f never\.txt/);
  } finally {
    w2.cleanup();
  }
});

test('리뷰 판정 못 얻음(review_unparsable) · 리뷰 상한(review_limit) · 검토자가 정할 일(review_limit)', async () => {
  const setup = (rounds = 2) => {
    const w = world({ verify: ['true'], max_review_rounds: rounds });
    const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
    updateProject(w.db, 'demo', { reviewer_profile: reviewer.id }, 'test');
    return w;
  };
  let w = setup();
  try {
    createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'a.txt': '1' } }], review: [{ raw: '좋아 보입니다' }, { raw: '역시 좋아요' }] }) }, 'test');
    await w.engine.drain();
    assertAsk(only(w, 'review_unparsable'), 'review_unparsable');
  } finally {
    w.cleanup();
  }
  w = setup(1);
  try {
    createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'a.txt': '1' } }], review: [{ verdict: 'block', blocking: ['결함 A'] }] }) }, 'test');
    await w.engine.drain();
    const item = only(w, 'review_limit');
    assertAsk(item, 'review_limit');
    assert.match(item.body, /결함 A/);
  } finally {
    w.cleanup();
  }
  w = setup();
  try {
    createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'a.txt': '1' } }], review: [{ verdict: 'block', blocking: ['[정해야 함] 두 요구가 부딪힘'] }] }) }, 'test');
    await w.engine.drain();
    const item = only(w, 'review_limit');
    assert.equal(item.title, '검토자가 정할 일을 표시함');
    assertAsk(item, 'review_limit');
    assert.match(item.body, /두 요구가 부딪힘/);
  } finally {
    w.cleanup();
  }
});

test('반영 막힘(merge_blocked)', async () => {
  const w = world({ verify: ['true'] });
  try {
    createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ write: { 'README.md': 'from worker\n' }, sleep: 100 }] }) }, 'test');
    await w.engine.tick();
    writeFileSync(join(w.repo, 'README.md'), 'my local edit\n');
    await w.engine.drain();
    assertAsk(only(w, 'merge_blocked'), 'merge_blocked');
  } finally {
    w.cleanup();
  }
});

test('기본 로그인 인증 실패(config_error)', async () => {
  const w = world({ verify: ['true'] });
  try {
    const bare = addProfile(w.db, { name: 'bare', runner: 'fake' }, 'test');
    updateProject(w.db, 'demo', { default_profile: bare.id }, 'test');
    createTask(w.db, { project: 'demo', title: 't', body: fake({ work: [{ exit: 'auth' }] }) }, 'test');
    await w.engine.drain();
    const item = only(w, 'config_error');
    assertAsk(item, 'config_error');
    assert.match(item.body, /401 OAuth token has expired/);
  } finally {
    w.cleanup();
  }
});

test('앞 작업 취소(after_cancelled) · 지시문 파일 못 읽음(brief_missing) · 이어 올리지 못함(chain_empty)', async () => {
  const w = world({ verify: ['true'], merge_policy: 'approval' });
  try {
    const a = createTask(w.db, { project: 'demo', title: 'A', body: fake({ work: [{ write: { 'a.txt': '1' } }] }) }, 'test').task;
    const b = createTask(w.db, { project: 'demo', title: 'B', body: fake({ work: [{ write: { 'b.txt': '1' } }] }), after: a.id }, 'test').task;
    await w.engine.drain();
    cancelTask(w.db, a.id, '필요 없어짐', 'user:test');
    await w.engine.drain();
    const item = only(w, 'after_cancelled', b.id);
    assertAsk(item, 'after_cancelled');
    assert.match(item.body, new RegExp(a.id));
  } finally {
    w.cleanup();
  }
  const w2 = world({ verify: ['true'] });
  try {
    createTask(w2.db, { project: 'demo', brief: 'docs/tasks/none.md' }, 'test');
    await w2.engine.drain();
    const item = only(w2, 'brief_missing');
    assertAsk(item, 'brief_missing');
    assert.match(item.body, /docs\/tasks\/none\.md/);
  } finally {
    w2.cleanup();
  }
  const w3 = world({ verify: ['true'] });
  try {
    // 이어 올릴 프로젝트가 없어 이어 올리기가 예외로 실패한다.
    const plan = createTask(w3.db, { project: 'demo', title: '계획', then_briefs: 'docs/plan/*.md', body: fake({ work: [{ write: { 'docs/plan/01-a.md': '# 단계 a\n' } }] }) }, 'test').task;
    w3.db.run("UPDATE tasks SET then_briefs = json_set(then_briefs, '$.project_id', 'p_gone') WHERE id = ?", plan.id);
    await w3.engine.drain();
    assert.equal(getTask(w3.db, plan.id).status, 'done');
    assertAsk(only(w3, 'chain_empty', plan.id), 'chain_empty');
    assert.ok(gitIn(w3.repo, 'log', '--oneline'));
  } finally {
    w3.cleanup();
  }
});

test('알림 "[확인 필요]"도 첫 줄이 용건 — ask · 앞 작업 취소 · 지시문 못 읽음 세 길', async () => {
  const sent: string[] = [];
  const real = globalThis.fetch;
  // 밖으로 접속하지 않는다: 웹훅 호출을 가로채 글만 모은다.
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    sent.push(JSON.parse(String(init?.body ?? '{}')).content);
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  const hook = 'https://hook.example.invalid/x';
  const firstLineOf = (item: Row) => {
    const msg = sent.find((s) => s.startsWith('**[확인 필요]**') && s.includes(item.task_id));
    assert.ok(msg, `${item.kind}: 알림이 가야 한다\n${sent.join('\n---\n')}`);
    return msg.split('\n', 1)[0];
  };
  try {
    const w = world({ verify: ['test ! -f a.txt || grep -q ok a.txt'], max_attempts: 1 });
    try {
      updateProject(w.db, 'demo', { notify_webhook: hook }, 'test');
      createTask(w.db, { project: 'demo', title: 'a', body: fake({ work: [{ write: { 'a.txt': 'bad\n' } }] }) }, 'test');
      await w.engine.drain();
      const item = only(w, 'attempts_exhausted');
      assert.equal(firstLineOf(item), `**[확인 필요]** ${askLine(item.body)}`);
    } finally {
      w.cleanup();
    }
    const w2 = world({ verify: ['true'], merge_policy: 'approval' });
    try {
      updateProject(w2.db, 'demo', { notify_webhook: hook }, 'test');
      const a = createTask(w2.db, { project: 'demo', title: 'A', body: fake({ work: [{ write: { 'a.txt': '1' } }] }) }, 'test').task;
      const b = createTask(w2.db, { project: 'demo', title: 'B', body: fake({ work: [{ write: { 'b.txt': '1' } }] }), after: a.id }, 'test').task;
      await w2.engine.drain();
      cancelTask(w2.db, a.id, '필요 없어짐', 'user:test');
      await w2.engine.drain();
      const item = only(w2, 'after_cancelled', b.id);
      assert.equal(firstLineOf(item), `**[확인 필요]** ${askLine(item.body)}`);
    } finally {
      w2.cleanup();
    }
    const w3 = world({ verify: ['true'] });
    try {
      updateProject(w3.db, 'demo', { notify_webhook: hook }, 'test');
      createTask(w3.db, { project: 'demo', brief: 'docs/tasks/none.md' }, 'test');
      await w3.engine.drain();
      const item = only(w3, 'brief_missing');
      assert.equal(firstLineOf(item), `**[확인 필요]** ${askLine(item.body)}`);
    } finally {
      w3.cleanup();
    }
  } finally {
    globalThis.fetch = real;
  }
});
