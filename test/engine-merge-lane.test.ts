import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { world, fake, gitIn, tmp } from './helpers.ts';
import { createTask, getTask, taskDetail, listInbox, resolveInbox } from '../src/core/tasks.ts';
import { addProfile, addProject, updateProject } from '../src/core/config.ts';
import { listEvents } from '../src/core/events.ts';
import { repoIdentity } from '../src/engine/git.ts';
import type { Row } from '../src/core/db.ts';
// 엔진: 반영 차례는 저장소 · 기준 브랜치마다다. 같은 저장소를 쓰는 두 프로젝트가 같은 때 반영해도 늦은 쪽은 반영 막힘이 아니라 다시 검증으로 간다.

/**
 * 반영 단계에 문을 세운다: n개 작업이 모두 반영 단계에 들어올 때까지 붙잡았다가 한꺼번에 놓는다.
 * 놓인 작업들은 같은 마이크로태스크 차례에 원래 반영 단계를 시작하므로, 모두 잠금 밖에서 **같은** 기준 끝을 읽는다
 * — 실제 엔진 흐름 그대로 "같은 순간 반영"을 만든다.
 */
function mergeGate(engine: any, n: number): { arrived: string[] } {
  const orig = engine.stageMerge.bind(engine);
  const waiting: Array<() => void> = [];
  const arrived: string[] = [];
  let open = false;
  engine.stageMerge = async (t: Row, project: Row) => {
    if (!open) {
      arrived.push(t.id);
      await new Promise<void>((res) => {
        waiting.push(res);
        if (waiting.length >= n) {
          open = true;
          for (const r of waiting) r();
        }
      });
    }
    return orig(t, project);
  };
  return { arrived };
}

const blocked = (db: any) => db.get("SELECT count(*) AS n FROM inbox WHERE kind = 'merge_blocked'").n as number;
const isAncestor = (repo: string, a: string, b: string) => {
  try {
    gitIn(repo, 'merge-base', '--is-ancestor', a, b);
    return true;
  } catch {
    return false;
  }
};
const inboxCount = (db: any) => db.get('SELECT count(*) AS n FROM inbox').n as number;

test('같은 저장소 · 같은 기준 브랜치를 쓰는 두 프로젝트가 같은 때 반영하면, 늦은 쪽은 반영 막힘 없이 다시 검증해 새 기준 위에 반영된다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const other = addProject(w.db, { name: 'demo-cx', path: w.repo, merge_policy: 'auto', default_profile: w.worker.id, verify: ['true'] }, 'test');
    assert.equal(other.path, w.project.path);
    const gate = mergeGate(w.engine, 2);
    const a = createTask(w.db, { project: 'demo', title: 'a', body: fake({ work: [{ write: { 'a.txt': 'A\n' } }] }) }, 'test').task;
    const b = createTask(w.db, { project: 'demo-cx', title: 'b', body: fake({ work: [{ write: { 'b.txt': 'B\n' } }] }) }, 'test').task;
    const start = gitIn(w.repo, 'rev-parse', 'main');
    await w.engine.drain();
    assert.equal(gate.arrived.length, 2, '둘이 같이 반영 단계에 들어왔다');
    // 둘 다 같은 기준 끝에서 갈라졌다.
    const ta = taskDetail(w.db, a.id);
    const tb = taskDetail(w.db, b.id);
    assert.equal(ta.status, 'done');
    assert.equal(tb.status, 'done');
    assert.equal(blocked(w.db), 0, '반영 막힘이 오지 않는다');
    assert.equal(inboxCount(w.db), 0, '확인함 요청 0건');
    assert.equal(readFileSync(join(w.repo, 'a.txt'), 'utf8'), 'A\n');
    assert.equal(readFileSync(join(w.repo, 'b.txt'), 'utf8'), 'B\n');
    assert.equal(gitIn(w.repo, 'rev-list', '--merges', '--count', 'main'), '0');
    // 늦은 쪽은 다시 검증 단계로 가서 새 기준 위로 다시 올렸다.
    const [first, late] = isAncestor(w.repo, ta.merged_sha, tb.merged_sha) ? [ta, tb] : [tb, ta];
    assert.equal(gitIn(w.repo, 'rev-parse', 'main'), late.merged_sha);
    assert.ok(late.evidence.some((e: any) => e.kind === 'rebase' && e.passed === 1), '늦은 쪽은 새 기준 위로 다시 올렸다');
    assert.ok(!first.evidence.some((e: any) => e.kind === 'rebase'), '먼저 반영된 쪽은 다시 올리지 않았다');
    const msgs = listEvents(w.db, { task_id: late.id, limit: 500 }).map((e: any) => e.message ?? '');
    assert.ok(msgs.some((m: string) => /같은 저장소의 다른 반영을 기다린 뒤 기준 main가 앞서 감.*다시 검증/.test(m)), `사건 기록에 사유가 남는다: ${msgs.join(' | ')}`);
    assert.ok(!late.evidence.some((e: any) => e.kind === 'merge' && e.passed === 0), '실패한 반영 시도가 없다(잠금 안에서 다시 읽고 빨리감기를 시도하지 않음)');
    assert.notEqual(start, late.merged_sha);
  } finally {
    w.cleanup();
  }
});

test('같은 프로젝트의 두 작업이 같은 때 반영 단계에 들어와도 차례로 반영되고 늦은 쪽은 다시 검증한다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const gate = mergeGate(w.engine, 2);
    const a = createTask(w.db, { project: 'demo', title: 'a', body: fake({ work: [{ write: { 'a.txt': 'A\n' } }] }) }, 'test').task;
    const b = createTask(w.db, { project: 'demo', title: 'b', body: fake({ work: [{ write: { 'b.txt': 'B\n' } }] }) }, 'test').task;
    await w.engine.drain();
    assert.equal(gate.arrived.length, 2);
    assert.equal(getTask(w.db, a.id).status, 'done');
    assert.equal(getTask(w.db, b.id).status, 'done');
    assert.equal(inboxCount(w.db), 0);
    assert.ok(existsSync(join(w.repo, 'a.txt')) && existsSync(join(w.repo, 'b.txt')));
    const rebased = [a, b].filter((x) => taskDetail(w.db, x.id).evidence.some((e: any) => e.kind === 'rebase'));
    assert.equal(rebased.length, 1, '늦은 쪽 하나만 다시 올렸다');
  } finally {
    w.cleanup();
  }
});

test('같은 프로젝트의 두 작업이 차례로 반영 단계에 오면 지금처럼 늦은 쪽은 다시 검증한 뒤 반영된다', async () => {
  const w = world({ verify: ['true'] });
  try {
    const a = createTask(w.db, { project: 'demo', title: 'a', body: fake({ work: [{ write: { 'a.txt': 'A\n' } }] }) }, 'test').task;
    const b = createTask(w.db, { project: 'demo', title: 'b', body: fake({ work: [{ write: { 'b.txt': 'B\n' } }] }) }, 'test').task;
    // 둘 다 검증을 마친 뒤, a가 먼저 반영되고 b는 그 뒤에 반영 단계를 시작한다(잠금 밖에서 이미 앞서 간 기준을 읽는다).
    const engine = w.engine as any;
    const orig = engine.stageMerge.bind(engine);
    let bArrived = false;
    const until = async (ok: () => boolean) => {
      while (!ok()) await new Promise((r) => setTimeout(r, 10));
    };
    engine.stageMerge = async (t: Row, project: Row) => {
      if (t.id === a.id) await until(() => bArrived);
      if (t.id === b.id && !bArrived) {
        bArrived = true;
        await until(() => getTask(w.db, a.id).status === 'done');
      }
      return orig(t, project);
    };
    await w.engine.drain();
    assert.equal(getTask(w.db, a.id).status, 'done');
    assert.equal(getTask(w.db, b.id).status, 'done');
    assert.equal(inboxCount(w.db), 0);
    const tb = taskDetail(w.db, b.id);
    assert.ok(tb.evidence.some((e: any) => e.kind === 'rebase' && e.passed === 1), '늦은 쪽은 다시 올렸다');
    const msgs = listEvents(w.db, { task_id: b.id, limit: 500 }).map((e: any) => e.message ?? '');
    assert.ok(msgs.some((m: string) => /기준 main가 그 사이에 바뀜 → 최신 기준에 맞춰 다시 검증/.test(m)), '잠금 밖 판정의 기존 사유 그대로');
  } finally {
    w.cleanup();
  }
});

test('반영 승인 뒤 다른 프로젝트의 반영으로 기준이 앞서 가도(같은 때 반영) 변경 내용이 같으면 승인을 다시 묻지 않는다', async () => {
  const w = world({ merge_policy: 'approval', verify: ['true'] });
  try {
    const reviewer = addProfile(w.db, { name: 'reviewer', runner: 'fake' }, 'test');
    updateProject(w.db, 'demo', { reviewer_profile: reviewer.id }, 'test');
    addProject(w.db, { name: 'demo-cx', path: w.repo, merge_policy: 'approval', default_profile: w.worker.id, reviewer_profile: reviewer.id, verify: ['true'] }, 'test');
    const a = createTask(w.db, { project: 'demo', title: 'a', body: fake({ work: [{ write: { 'a.txt': 'A\n' } }, {}] }) }, 'test').task;
    const b = createTask(w.db, { project: 'demo-cx', title: 'b', body: fake({ work: [{ write: { 'b.txt': 'B\n' } }, {}] }) }, 'test').task;
    await w.engine.drain();
    const pending = (id: string) => listInbox(w.db).filter((i: any) => i.task_id === id && i.status === 'pending');
    const reviews = () => w.db.get<{ n: number }>("SELECT count(*) AS n FROM runs WHERE stage = 'review'")!.n;
    const asks = (id: string) => w.db.get<{ n: number }>("SELECT count(*) AS n FROM inbox WHERE task_id = ? AND kind = 'merge_approval'", id)!.n;
    assert.equal(pending(a.id)[0]?.kind, 'merge_approval');
    assert.equal(pending(b.id)[0]?.kind, 'merge_approval');
    assert.equal(reviews(), 2);
    const gate = mergeGate(w.engine, 2);
    resolveInbox(w.db, pending(a.id)[0].id, 'approve', undefined, 'user:test');
    resolveInbox(w.db, pending(b.id)[0].id, 'approve', undefined, 'user:test');
    await w.engine.drain();
    assert.equal(gate.arrived.length, 2, '둘이 같이 반영 단계에 들어왔다');
    assert.equal(getTask(w.db, a.id).status, 'done');
    assert.equal(getTask(w.db, b.id).status, 'done');
    assert.equal(reviews(), 2, '리뷰를 다시 받지 않는다');
    assert.equal(asks(a.id), 1);
    assert.equal(asks(b.id), 1, '승인을 다시 묻지 않는다');
    assert.equal(blocked(w.db), 0);
    assert.ok(existsSync(join(w.repo, 'a.txt')) && existsSync(join(w.repo, 'b.txt')));
    const late = [a, b].find((x) => taskDetail(w.db, x.id).evidence.some((e: any) => e.kind === 'rebase'))!;
    const msgs = listEvents(w.db, { task_id: late.id, limit: 500 }).map((e: any) => e.message ?? '');
    assert.ok(msgs.some((m: string) => /같은 저장소의 다른 반영을 기다린 뒤.*변경 내용이 같으면 다시 묻지 않음/.test(m)), '잠금 안 판정에서 승인 지문을 들고 갔다');
    assert.ok(msgs.some((m: string) => /승인 뒤 기준이 앞서 가 다시 올림 · 변경 내용 같음 · 검증 통과 → 반영/.test(m)));
  } finally {
    w.cleanup();
  }
});

test('반영 차례 열쇠: 같은 저장소를 다른 표기로 등록해도 같게, 기준 브랜치가 다르면 다르게 본다', () => {
  const w = world({ verify: ['true'] });
  try {
    const engine = w.engine as any;
    const repo = w.repo;
    const key = (path: string, base = 'main') => engine.mergeLane({ path, base_branch: base });
    // 심볼릭 링크 · 끝 슬래시 · 하위 폴더 표기 · 같은 저장소의 다른 worktree.
    const links = tmp('links');
    symlinkSync(repo, join(links, 'via-link'));
    mkdirSync(join(repo, 'sub'));
    const wt = join(tmp('wt'), 'other');
    gitIn(repo, 'worktree', 'add', '-q', '-b', 'side', wt);
    const k = key(repo);
    assert.equal(key(join(links, 'via-link')), k, '심볼릭 링크');
    assert.equal(key(`${repo}/`), k, '끝 슬래시');
    assert.equal(key(join(repo, 'sub')), k, '하위 폴더');
    assert.equal(key(wt), k, '같은 저장소의 다른 worktree(기준 ref를 같이 쓴다)');
    assert.equal(repoIdentity(join(links, 'via-link')), repoIdentity(repo));
    // 대소문자를 가리지 않는 파일 시스템이면 대소문자만 다른 표기도 같다.
    const upper = repo.toUpperCase();
    if (upper !== repo && existsSync(upper)) assert.equal(key(upper), k, '대소문자만 다른 표기');
    // 기준 브랜치가 다르면 서로 기다리지 않는다.
    assert.notEqual(key(repo, 'develop'), k);
    // 다른 저장소는 다르다.
    const w2 = world();
    try {
      assert.notEqual(key(w2.repo), k);
    } finally {
      w2.cleanup();
    }
  } finally {
    w.cleanup();
  }
});

test('빨리감기가 기준이 앞서 간 것 말고 다른 까닭으로 실패하면 지금처럼 반영 막힘을 묻는다 (두 프로젝트 같은 저장소)', async () => {
  const w = world({ verify: ['true'] });
  try {
    addProject(w.db, { name: 'demo-cx', path: w.repo, merge_policy: 'auto', default_profile: w.worker.id, verify: ['true'] }, 'test');
    const { task } = createTask(w.db, { project: 'demo-cx', title: 't', body: fake({ work: [{ write: { 'README.md': 'from worker\n' }, sleep: 100 }] }) }, 'test');
    await w.engine.tick();
    // 기준 브랜치가 체크아웃된 폴더에 겹치는 미커밋 변경.
    writeFileSync(join(w.repo, 'README.md'), 'my local edit\n');
    await w.engine.drain();
    assert.equal(getTask(w.db, task.id).status, 'needs_user');
    assert.equal(listInbox(w.db)[0].kind, 'merge_blocked');
    assert.equal(readFileSync(join(w.repo, 'README.md'), 'utf8'), 'my local edit\n');
  } finally {
    w.cleanup();
  }
});
