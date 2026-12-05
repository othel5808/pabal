// 대화의 yolo(1/4 코어): 세션 값 · decide 판정 · 실제 적용값 · 켜고 끄기 · 시스템 프롬프트 줄.
// 턴 상태는 DB에 직접 만들어 시험한다(시간에 기대지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { world, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile, updateProfile } from '../src/core/config.ts';
import { allMessages, createSession, enqueueTurn, getSession, listSessions } from '../src/core/sessions.ts';
import { applyNextMode } from '../src/core/turn-boundary.ts';
import { changeSessionSettings, continueSession, setSessionYolo, settingsState } from '../src/core/session-settings.ts';
import { effectiveYolo, planModeOf } from '../src/core/handoff.ts';
import { listEvents } from '../src/core/events.ts';
import { listInbox } from '../src/core/tasks.ts';
import { YOLO_ALLOWS_DATA_HOME, decide, setYoloAllowsDataHomeForTest, type DecideInput } from '../src/agent/permissions.ts';
import { YOLO_LINE, buildSystem } from '../src/agent/system.ts';
import { SessionRunner } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import { classifyAcpTool, classifyCliTool, decideCliTool } from '../src/agent/cli-approve.ts';
import { BUILTIN_TOOLS, guardedPath, insideHome, resolvePath, type Tool, type ToolContext } from '../src/agent/tools.ts';

// ───────────────────────── decide ─────────────────────────

const base = (o: Partial<DecideInput>): DecideInput => ({ mode: 'ask', unattended: false, tool: 'bash', kind: 'exec', touchesHome: false, allow: [], exact: 'bash:{}', ...o });
const MODES = ['plan', 'ask', 'edit', 'auto'];

/** 정식 버전의 동작(YOLO_ALLOWS_DATA_HOME = false — yolo에서도 데이터 홈을 막음)으로 fn을 돌린다. 앞 묶음의 시험이 이 값으로 그대로 통과해야 한다. */
async function homeBlocked<T>(fn: () => T | Promise<T>): Promise<T> {
  const restore = setYoloAllowsDataHomeForTest(false);
  try {
    return await fn();
  } finally {
    restore();
  }
}

test('decide · yolo: 쓰기 · 실행 · 네트워크 · 되돌리기 어려운 동작 · 작업 폴더 밖 읽기와 쓰기를 어느 승인 방식에서도 묻지 않고 허용한다', () => {
  for (const mode of MODES) {
    const cases: Partial<DecideInput>[] = [
      { kind: 'write', tool: 'write_file' },
      { kind: 'exec' },
      { kind: 'network', tool: 'web_fetch' },
      { kind: 'destructive' },
      { kind: 'read', outside: '/tmp/x.txt' },
      { kind: 'write', tool: 'write_file', outside: '/tmp/x.txt' },
      { kind: 'exec', outside: '/tmp' },
    ];
    for (const c of cases) {
      assert.deepEqual(decide(base({ mode, yolo: true, ...c })), { action: 'allow' }, `${mode} · ${JSON.stringify(c)}`);
      // yolo가 아니면 적어도 하나의 방식에서는 묻거나 막는다(시험이 비어 있지 않다는 확인)
    }
    assert.notDeepEqual(decide(base({ mode, kind: 'destructive' })), { action: 'allow' }, `${mode}: yolo 아니면 되돌리기 어려운 동작은 허용되지 않는다`);
    assert.notDeepEqual(decide(base({ mode, kind: 'write', outside: '/tmp/x' })), { action: 'allow' });
  }
});

test('decide · yolo에서도 그대로: 외부 동작은 묻고(계획 방식에서도), 보호 경로는 건별로 묻고, 데이터 홈(YOLO_ALLOWS_DATA_HOME = false일 때) · 키체인 · iris connect는 막는다', () => homeBlocked(() => {
  for (const mode of MODES) {
    const ext = decide(base({ mode, yolo: true, kind: 'external', exact: 'bash:{"command":"git push"}' }));
    assert.equal(ext.action, 'ask', `${mode}: 외부 동작은 묻는다`);
    // 같은 명령을 "계속 허용"해 둔 것(allow 기억)의 뜻은 그대로다
    assert.equal(decide(base({ mode, yolo: true, kind: 'external', exact: 'e1', allow: ['exact:e1'] })).action, 'allow');
    const g = decide(base({ mode, yolo: true, kind: 'write', tool: 'write_file', guarded: '.git/hooks/pre-commit', exact: 'g1' }));
    assert.equal(g.action, 'ask', `${mode}: 보호 경로는 묻는다`);
    assert.match((g as { reason: string }).reason, /보호 경로/);
    // 보호 경로이면서 되돌리기 어려운 명령 · 밖 쓰기여도 묻는다
    assert.equal(decide(base({ mode, yolo: true, kind: 'destructive', guarded: '~/.zshrc', exact: 'g2' })).action, 'ask');
    assert.equal(decide(base({ mode, yolo: true, kind: 'write', outside: '/x/.zshrc', guarded: '/x/.zshrc', exact: 'g3' })).action, 'ask');
    // 같은 종류를 계속 허용해 뒀어도 보호 경로는 건별 — 똑같은 호출을 허용한 것만 통과
    assert.equal(decide(base({ mode, yolo: true, kind: 'write', tool: 'write_file', guarded: '.git/x', exact: 'g4', allow: ['kind:write_file:write'] })).action, 'ask');
    assert.equal(decide(base({ mode, yolo: true, kind: 'write', tool: 'write_file', guarded: '.git/x', exact: 'g4', allow: ['exact:g4'] })).action, 'allow');
    assert.equal(decide(base({ mode, yolo: true, kind: 'read', outside: '/h/x', touchesHome: true })).action, 'deny');
    assert.equal(decide(base({ mode, yolo: true, kind: 'write', outside: '/h/x', touchesHome: true })).action, 'deny');
    assert.equal(decide(base({ mode, yolo: true, kind: 'exec', blocked: 'security find-generic-password' })).action, 'deny');
    assert.equal(decide(base({ mode, yolo: true, kind: 'exec', blocked: 'iris connect add' })).action, 'deny');
  }
}));

test('YOLO_ALLOWS_DATA_HOME: 개발 중에는 켜져 있다(정식 버전에서 false로 — 사용자 결정 2026-12-05)', () => {
  assert.equal(YOLO_ALLOWS_DATA_HOME, true);
});

test('decide · 개발 중(YOLO_ALLOWS_DATA_HOME = true): yolo면 데이터 홈 읽기 · 쓰기를 묻지 않고 허용, yolo가 아니거나 unattended면 거부, 키체인 · iris connect는 yolo에서도 거부', () => {
  for (const mode of MODES) {
    for (const kind of ['read', 'write', 'exec', 'destructive'] as const) {
      assert.deepEqual(decide(base({ mode, yolo: true, kind, outside: '/h/x', touchesHome: true })), { action: 'allow' }, `${mode} · ${kind}: yolo면 데이터 홈 허용`);
      // yolo가 아닌 세션 · 지켜보는 사용자가 없는 실행 · 사용자가 아닌 곳에서 온 요청(effectiveYolo가 거짓 → yolo: false)은 그대로 막는다
      assert.equal(decide(base({ mode, kind, outside: '/h/x', touchesHome: true })).action, 'deny', `${mode} · ${kind}: yolo 아님`);
      assert.equal(decide(base({ mode, kind, outside: '/h/x', touchesHome: true, allow: ['kind:outside-read', `kind:bash:${kind}`] })).action, 'deny', `${mode} · ${kind}: 허용 기억이 있어도`);
      assert.equal(decide(base({ mode, yolo: true, unattended: true, kind, outside: '/h/x', touchesHome: true })).action, 'deny', `${mode} · ${kind}: unattended`);
    }
    assert.match((decide(base({ mode, kind: 'read', touchesHome: true })) as { reason: string }).reason, /데이터 폴더/);
    assert.equal(decide(base({ mode, yolo: true, kind: 'exec', touchesHome: true, blocked: 'security find-generic-password' })).action, 'deny');
    assert.equal(decide(base({ mode, yolo: true, kind: 'exec', blocked: 'security find-generic-password' })).action, 'deny');
    assert.equal(decide(base({ mode, yolo: true, kind: 'exec', blocked: 'iris connect login' })).action, 'deny');
    // 데이터 홈 안이어도 외부 동작 · 보호 경로는 yolo에서 그대로 묻는다
    assert.equal(decide(base({ mode, yolo: true, kind: 'external', touchesHome: true, exact: 'x1' })).action, 'ask');
    assert.equal(decide(base({ mode, yolo: true, kind: 'write', touchesHome: true, guarded: '/h/.git/config', exact: 'x2' })).action, 'ask');
  }
});

test('decide · YOLO_ALLOWS_DATA_HOME = false면 앞 묶음의 동작: yolo여도 데이터 홈은 거부', () => homeBlocked(() => {
  for (const mode of MODES) for (const kind of ['read', 'write', 'exec'] as const) assert.equal(decide(base({ mode, yolo: true, kind, outside: '/h/x', touchesHome: true })).action, 'deny', `${mode} · ${kind}`);
}));

test('decide · 지켜보는 사용자가 없는 실행(unattended)에는 yolo가 적용되지 않는다', () => {
  assert.equal(decide(base({ mode: 'ask', yolo: true, unattended: true, kind: 'exec' })).action, 'deny');
  assert.equal(decide(base({ mode: 'plan', yolo: true, unattended: true, kind: 'write' })).action, 'deny');
  assert.equal(decide(base({ mode: 'auto', yolo: true, unattended: true, kind: 'destructive' })).action, 'deny');
  assert.equal(decide(base({ mode: 'auto', yolo: true, unattended: true, kind: 'read', outside: '/tmp/x' })).action, 'deny');
});

test('decide · yolo를 주지 않으면 지금과 같다(기본 꺼짐)', () => {
  assert.equal(decide(base({ mode: 'plan', kind: 'write' })).action, 'deny');
  assert.equal(decide(base({ mode: 'ask', kind: 'exec' })).action, 'ask');
  assert.equal(decide(base({ mode: 'auto', kind: 'exec' })).action, 'allow');
  assert.equal(decide(base({ mode: 'auto', kind: 'destructive' })).action, 'ask');
  assert.equal(decide(base({ mode: 'auto', yolo: false, kind: 'read', outside: '/tmp/x' })).action, 'ask');
});

// ───────────────────────── 세션 · 켜고 끄기 ─────────────────────────

interface H extends World {
  prof: Row;
  acc: Row;
  chat: (mode?: string, extra?: Row) => Row;
}

function setup(): H {
  const w = world({ verify: ['true'] });
  const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: 'auto' }, 't');
  return { ...w, prof, acc, chat: (mode = 'auto', extra = {}) => createSession(w.db, { profile: prof.id, project: 'demo', permission_mode: mode, ...extra }, 'user:cli') };
}

const records = (h: H, sid: string) => allMessages(h.db, sid).filter((m) => m.kind === 'setting');

test('새 세션은 yolo 꺼짐이 기본이고, createSession이 yolo를 받는다. 세션 목록에 yolo가 실린다', () => {
  const h = setup();
  try {
    const s = h.chat('auto');
    assert.equal(s.yolo, 0);
    const y = h.chat('ask', { yolo: true });
    assert.equal(y.yolo, 1);
    assert.equal(y.permission_mode, 'ask');
    const rows = listSessions(h.db);
    assert.equal(rows.find((r) => r.id === y.id)!.yolo, 1);
    assert.equal(rows.find((r) => r.id === s.id)!.yolo, 0);
  } finally {
    h.cleanup();
  }
});

test('프로필의 승인 방식에는 yolo를 받지 않는다(--mode yolo 거절)', () => {
  const h = setup();
  try {
    assert.throws(() => addProfile(h.db, { name: 'y', runner: 'native', account: h.acc.id, model: 'fake-1', permission_mode: 'yolo' }, 't'), /승인 방식은/);
    assert.throws(() => updateProfile(h.db, h.prof.id, { permission_mode: 'yolo' }, 't'), /승인 방식은/);
    assert.throws(() => changeSessionSettings(h.db, h.chat().id, { permission_mode: 'yolo' }, 'user:web'), /승인 방식은/);
  } finally {
    h.cleanup();
  }
});

test('켜고 끄기: 사용자 이름표(CLI · 웹)로 켜고 끄면 승인 방식은 그대로, 기록 한 줄과 사건이 남는다', () => {
  const h = setup();
  try {
    const s = h.chat('edit');
    const on = setSessionYolo(h.db, s.id, true, 'user:cli');
    assert.equal(on.applied, 'now');
    assert.equal(on.note, null);
    let cur = getSession(h.db, s.id);
    assert.equal(cur.yolo, 1);
    assert.equal(cur.permission_mode, 'edit');
    const off = setSessionYolo(h.db, s.id, false, 'user:web');
    assert.equal(off.applied, 'now');
    cur = getSession(h.db, s.id);
    assert.equal(cur.yolo, 0);
    assert.equal(cur.permission_mode, 'edit', '끄면 켜기 전의 승인 방식 그대로');
    const rec = records(h, s.id);
    assert.deepEqual(rec.map((m) => m.meta.changes.map((c: Row) => [c.field, c.from, c.to])), [[['yolo', false, true]], [['yolo', true, false]]]);
    assert.deepEqual(rec.map((m) => m.meta.actor), ['user:cli', 'user:web']);
    assert.match((rec[0]!.content as Row[])[0]!.text, /yolo 꺼짐 → 켜짐/);
    assert.equal(rec[0]!.active, 0, '기록은 모델에게 가지 않는다');
    const ev = listEvents(h.db).filter((e) => e.type === 'session.settings' && e.data.session_id === s.id);
    assert.equal(ev.length, 2);
    // 같은 값을 다시 고르면 아무것도 남기지 않는다
    assert.equal(setSessionYolo(h.db, s.id, false, 'user:cli').applied, 'unchanged');
    assert.equal(records(h, s.id).length, 2);
  } finally {
    h.cleanup();
  }
});

test('켜고 끄기: 에이전트 · 외부 에이전트 · 메신저 · 우편함 이름표는 거절한다', () => {
  const h = setup();
  try {
    const s = h.chat('auto');
    for (const actor of ['agent:agent', `agent:${h.prof.id}`, 'ext-agent:cli', 'user:discord:123', 'discord', 'mailbox', 'engine', 'supervisor:x', '']) {
      assert.throws(() => setSessionYolo(h.db, s.id, true, actor), (e: Error & { code?: string }) => e.code === 'forbidden', actor);
      assert.throws(() => changeSessionSettings(h.db, s.id, { yolo: true }, actor), (e: Error & { code?: string }) => e.code === 'forbidden', actor);
    }
    assert.equal(getSession(h.db, s.id).yolo, 0);
    assert.equal(records(h, s.id).length, 0);
  } finally {
    h.cleanup();
  }
});

test('켜고 끄기: 계획 방식에서 켜면 달라지는 것을 알리는 한 줄을 싣는다. 사용자 대화가 아니면 거절', () => {
  const h = setup();
  try {
    const s = h.chat('plan');
    const r = setSessionYolo(h.db, s.id, true, 'user:cli');
    assert.match(r.note ?? '', /계획/);
    assert.match(r.note ?? '', /읽기만/);
    assert.equal(getSession(h.db, s.id).permission_mode, 'plan');
    assert.equal(setSessionYolo(h.db, s.id, false, 'user:cli').note, null, '끌 때는 알림 줄이 없다');
    const sub = createSession(h.db, { profile: h.prof.id, kind: 'sub', parent_id: s.id, permission_mode: 'auto' }, 'agent:x');
    assert.throws(() => setSessionYolo(h.db, sub.id, true, 'user:cli'), (e: Error & { code?: string }) => e.code === 'not_chat');
  } finally {
    h.cleanup();
  }
});

test('켜고 끄기: 도는 중이면 다음 턴부터(걸어 둠), 턴이 끝나면 옮긴다. 거두기도 된다', () => {
  const h = setup();
  try {
    const s = h.chat('auto');
    const t = enqueueTurn(h.db, s.id, '일해 줘', 'user:cli');
    h.db.run("UPDATE turns SET status = 'running' WHERE id = ?", t.id);
    const r = setSessionYolo(h.db, s.id, true, 'user:web');
    assert.equal(r.applied, 'requested');
    let cur = getSession(h.db, s.id);
    assert.equal(cur.yolo, 0, '도는 턴에는 적용하지 않는다');
    assert.equal(cur.state.next_yolo.on, true);
    assert.equal(settingsState(h.db, s.id).next_yolo.on, true);
    // 거두기
    assert.equal(setSessionYolo(h.db, s.id, false, 'user:web').applied, 'withdrawn');
    assert.equal(getSession(h.db, s.id).state.next_yolo, undefined);
    // 다시 걸고 턴이 끝나면 옮긴다
    setSessionYolo(h.db, s.id, true, 'user:web');
    h.db.run("UPDATE turns SET status = 'done' WHERE id = ?", t.id);
    applyNextMode(h.db, s.id);
    cur = getSession(h.db, s.id);
    assert.equal(cur.yolo, 1);
    assert.equal(cur.state.next_yolo, undefined);
    assert.deepEqual(records(h, s.id).map((m) => m.meta.applied), ['requested', 'withdrawn', 'requested', 'applied']);
    assert.equal(settingsState(h.db, s.id).yolo, true);
  } finally {
    h.cleanup();
  }
});

test('켜고 끈 뒤 다음 요청의 시스템 글이 새로 만들어진다(저장된 시스템 글을 비운다)', () => {
  const h = setup();
  try {
    const s = h.chat('auto');
    h.db.run("UPDATE sessions SET system = '옛 시스템 글' WHERE id = ?", s.id);
    setSessionYolo(h.db, s.id, true, 'user:cli');
    assert.equal(getSession(h.db, s.id).system, '');
  } finally {
    h.cleanup();
  }
});

test('changeSessionSettings의 패치에 yolo를 받는다', () => {
  const h = setup();
  try {
    const s = h.chat('ask');
    const r = changeSessionSettings(h.db, s.id, { yolo: true }, 'user:web');
    assert.equal(r.session.yolo, 1);
    assert.equal(r.yolo_change, 'now');
    assert.deepEqual(r.changes.map((c) => [c.field, c.to]), [['yolo', true]]);
    assert.equal(changeSessionSettings(h.db, s.id, { title: 'x' }, 'user:web').yolo_change, null);
  } finally {
    h.cleanup();
  }
});

test('실제 적용값: 켜져 있고 · 지켜보는 사용자가 있고 · 사용자가 넣은 요청을 처리하는 중일 때만 참', () => {
  const h = setup();
  try {
    const s = h.chat('auto', { yolo: true });
    assert.equal(effectiveYolo(h.db, getSession(h.db, s.id)), true);
    assert.equal(effectiveYolo(h.db, h.chat('auto')), false, '꺼진 세션');
    const un = h.chat('auto', { yolo: true, unattended: true });
    assert.equal(effectiveYolo(h.db, un), false, '지켜보는 사용자가 없는 실행');
    // 사용자가 아닌 곳(다른 대화의 에이전트)에서 온 요청을 처리하는 중
    const t = enqueueTurn(h.db, s.id, '넘겨받은 일', 'agent:x', [], { kind: 'handoff', handoff_id: 'ho_1', from_session: 'other' });
    h.db.run("UPDATE turns SET status = 'running', started_at = ? WHERE id = ?", Date.now(), t.id);
    assert.equal(effectiveYolo(h.db, getSession(h.db, s.id)), false);
    // 그 대화의 하위 대화도 맨 위 대화의 출처를 따른다
    const sub = createSession(h.db, { profile: h.prof.id, kind: 'sub', parent_id: s.id, permission_mode: 'auto', yolo: true }, 'agent:x');
    assert.equal(effectiveYolo(h.db, sub), false);
    h.db.run("UPDATE turns SET status = 'done' WHERE id = ?", t.id);
    assert.equal(effectiveYolo(h.db, getSession(h.db, s.id)), true);
    assert.equal(effectiveYolo(h.db, getSession(h.db, sub.id)), true);
  } finally {
    h.cleanup();
  }
});

test('메일 · 일정 도구의 계획 표시: yolo가 적용되면 계획 방식이어도 막지 않는다(보내기 · 쓰기는 그 도구의 승인을 그대로 거친다)', () => {
  const h = setup();
  try {
    assert.equal(planModeOf(h.db, h.chat('plan')), true);
    const y = h.chat('plan', { yolo: true });
    assert.equal(planModeOf(h.db, y), false);
    assert.equal(planModeOf(h.db, h.chat('plan', { yolo: true, unattended: true })), true);
  } finally {
    h.cleanup();
  }
});

test('이어 가기로 만든 새 대화는 yolo 꺼짐으로 시작한다', () => {
  const h = setup();
  try {
    const s = h.chat('auto', { yolo: true });
    const n = continueSession(h.db, s.id, {}, 'user:cli');
    assert.equal(n.yolo, 0);
  } finally {
    h.cleanup();
  }
});

test('메시지 본문 속 /yolo는 해석되지 않는다(사용자가 친 줄만 명령)', () => {
  const h = setup();
  try {
    const s = h.chat('auto');
    enqueueTurn(h.db, s.id, '/yolo on', 'user:web');
    enqueueTurn(h.db, s.id, '/yolo', 'agent:x', [], { kind: 'mail', file: 'x' });
    assert.equal(getSession(h.db, s.id).yolo, 0);
  } finally {
    h.cleanup();
  }
});

// ───────────────────────── 시스템 프롬프트 ─────────────────────────

test('시스템 프롬프트의 승인 방식 줄이 yolo를 알리고, 적용되지 않는 경우를 적는다', () => {
  const h = setup();
  try {
    const prof = h.db.get('SELECT * FROM profiles WHERE id = ?', h.prof.id)!;
    const off = buildSystem(h.db, h.chat('ask'), prof, null).text;
    assert.doesNotMatch(off, /yolo/);
    const on = buildSystem(h.db, h.chat('ask', { yolo: true }), prof, null).text;
    const line = on.split('\n').find((l) => l.startsWith('- 지금 승인 방식'))!;
    assert.match(line, /yolo/);
    assert.match(line, /외부/);
    assert.match(line, /보호 경로/);
    assert.match(line, /사용자가 아닌 곳/);
    assert.match(line, /지켜보는 사용자가 없는/);
  } finally {
    h.cleanup();
  }
});

// ───────────────────────── 실행 경로 ─────────────────────────

test('하네스 본체 대화: yolo인 계획 방식 세션에서 작업 폴더 밖 쓰기가 묻지 않고 실행된다. 위임한 하위 대화는 yolo를 물려받는다', async () => {
  const w = world({ verify: ['true'] });
  const outDir = mkdtempSync(join(tmpdir(), 'iris-yolo-out-'));
  const target = join(outDir, 'out.txt');
  const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: 'plan' }, 't');
  setFakeScript(acc.id, [
    { tools: [{ name: 'write_file', input: { path: target, content: 'yolo' } }] },
    { tools: [{ name: 'delegate', input: { title: '조사', task: 'x' } }] },
    { text: '하위 끝' },
    { text: '끝' },
  ]);
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  try {
    const s = createSession(w.db, { profile: prof.id, project: 'demo', permission_mode: 'plan', yolo: true }, 'user:cli');
    enqueueTurn(w.db, s.id, '밖에 써 줘', 'user:cli');
    runner.tick();
    const end = Date.now() + 10_000;
    while (Date.now() < end && !(runner.active.size === 0 && w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n === 0)) {
      await new Promise((r) => setTimeout(r, 10));
      runner.tick();
    }
    assert.equal(existsSync(target), true, '밖 쓰기가 실행됐다');
    assert.equal(listInbox(w.db).filter((i) => i.kind === 'tool_approval').length, 0, '묻지 않았다');
    const child = w.db.get("SELECT * FROM sessions WHERE parent_id = ? AND kind = 'sub'", s.id)!;
    assert.equal(child.yolo, 1);
    assert.equal(child.permission_mode, 'plan');
  } finally {
    for (const ac of runner.active.values()) ac.abort();
    w.cleanup();
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('CLI 실행기 대화의 판정(cli-approve)도 yolo를 넘긴다: 계획 방식 + yolo에서 밖 쓰기는 허용, git push는 묻는다', async () => {
  const w = world({ verify: [] });
  try {
    addAccount(w.db, { name: 'c', runner: 'claude' }, 't');
    const dev = addProfile(w.db, { name: 'dev', runner: 'claude', account: 'c', permission_mode: 'plan' }, 't');
    const s = createSession(w.db, { profile: dev.id, project: 'demo', permission_mode: 'plan', yolo: true }, 'user:cli');
    const d = await decideCliTool(w.db, s.id, 'Write', { file_path: '/tmp/iris-yolo-cli-x.txt', content: 'x' }, 't1', { pollMs: 5 });
    assert.equal(d.behavior, 'allow');
    // 끄면 같은 밖 쓰기를 계획 방식대로 막고, 다시 켜면 허용한다
    assert.equal(setSessionYolo(w.db, s.id, false, 'user:cli').applied, 'now');
    assert.equal((await decideCliTool(w.db, s.id, 'Write', { file_path: '/tmp/iris-yolo-cli-x.txt', content: 'x' }, 't3', { pollMs: 5 })).behavior, 'deny');
    setSessionYolo(w.db, s.id, true, 'user:cli');
    let settled = false;
    const push = decideCliTool(w.db, s.id, 'Bash', { command: 'git push origin main' }, 't2', { pollMs: 5 }).then(() => (settled = true));
    const end = Date.now() + 5000;
    while (Date.now() < end && listInbox(w.db).length === 0) await new Promise((r) => setTimeout(r, 5));
    assert.equal(listInbox(w.db).length, 1, '외부 동작은 확인함에 올라간다');
    assert.equal(settled, false);
    w.db.run("UPDATE inbox SET status = 'resolved', resolution = 'deny' WHERE status = 'pending'");
    await push;
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── 작업 폴더 밖 보호 경로 ─────────────────────────

test('보호 경로 판정은 작업 폴더 밖도 본다: 밖의 셸 설정 · ssh · git 내부 · 도구 설정 · 자격 파일(심볼릭 링크로 가리킨 것 포함)', () => {
  const base = mkdtempSync(join(tmpdir(), 'iris-yolo-guard-'));
  try {
    const cwd = join(base, 'w');
    mkdirSync(cwd);
    const home = join(base, 'home');
    mkdirSync(home);
    writeFileSync(join(home, '.zshrc'), '# x');
    symlinkSync(join(home, '.zshrc'), join(cwd, 'rc'));
    const g = (p: string): string | null => { const r = resolvePath({ cwd }, p); return guardedPath(cwd, r.abs, r.outside); };
    for (const p of [join(home, '.zshrc'), join(home, '.ssh/config'), join(home, '.claude/settings.json'), join(base, 'other/.git/hooks/pre-commit'), join(base, 'other/.env'), join(base, 'other/.github/workflows/ci.yml'), '../home/.bashrc']) assert.ok(g(p), `${p}는 보호 경로`);
    assert.ok(g('rc'), '작업 폴더 안의 링크가 밖의 보호 파일을 가리키면 보호 경로');
    for (const p of [join(home, 'notes.txt'), join(base, 'other/.env.example'), join(base, 'other/src/a.ts')]) assert.equal(g(p), null, `${p}는 보호 경로가 아님`);
    assert.equal(g('.env'), '.env', '작업 폴더 안은 지금처럼 상대 경로');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('보호 경로 판정은 작업 폴더 안의 링크도 실제 대상을 본다: 일반 이름의 링크가 같은 작업 폴더의 .env · .git/config를 가리키면 보호 경로', () => {
  const top = mkdtempSync(join(tmpdir(), 'iris-yolo-guard-in-'));
  try {
    const cwd = join(top, 'w');
    const dir = cwd;
    mkdirSync(join(cwd, '.git'), { recursive: true });
    writeFileSync(join(cwd, '.env'), 'X=1');
    writeFileSync(join(cwd, '.git', 'config'), '[core]');
    writeFileSync(join(cwd, 'plain.txt'), 'x');
    symlinkSync(join(cwd, '.env'), join(cwd, 'settings.txt'));
    symlinkSync(join(cwd, '.git', 'config'), join(cwd, 'conf'));
    symlinkSync('.git', join(cwd, 'gitdir'));
    symlinkSync(join(cwd, 'plain.txt'), join(cwd, 'alias.txt'));
    const g = (p: string): string | null => { const r = resolvePath({ cwd }, p); return guardedPath(cwd, r.abs, r.outside); };
    assert.ok(g('settings.txt'), '.env를 가리키는 링크는 보호 경로');
    assert.ok(g('conf'), '.git/config를 가리키는 링크는 보호 경로');
    assert.ok(g('gitdir/config'), '.git 폴더를 가리키는 링크 아래도 보호 경로');
    assert.equal(g('alias.txt'), null, '보호 경로가 아닌 곳을 가리키는 링크는 그대로');
    assert.equal(g('plain.txt'), null);
    // 도구의 분류(write_file · edit_file)도 보호 경로로 실어 decide가 건별로 묻게 한다
    const tool = (n: string): Tool => BUILTIN_TOOLS.find((t) => t.spec.name === n)!;
    const ctx = { cwd: dir, home: join(dir, '..', 'home') } as unknown as ToolContext;
    const w = tool('write_file').classify({ path: 'settings.txt', content: 'Y=2' }, ctx);
    const e = tool('edit_file').classify({ path: 'conf', old_string: 'a', new_string: 'b' }, ctx);
    assert.ok(w.guarded && e.guarded);
    for (const a of [w, e]) assert.equal(decide(base({ mode: 'auto', yolo: true, kind: 'write', tool: 'write_file', guarded: a.guarded })).action, 'ask', '보호 경로는 yolo여도 묻는다');
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});

test('하네스 본체 대화: yolo여도 작업 폴더 밖 보호 파일(.zshrc) 쓰기는 건별로 묻고, 거절하면 쓰지 않는다', async () => {
  const w = world({ verify: ['true'] });
  const outDir = mkdtempSync(join(tmpdir(), 'iris-yolo-out-'));
  const target = join(outDir, '.zshrc');
  const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: 'auto' }, 't');
  setFakeScript(acc.id, [{ tools: [{ name: 'write_file', input: { path: target, content: 'export X=1' } }] }, { text: '끝' }]);
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  try {
    const s = createSession(w.db, { profile: prof.id, project: 'demo', permission_mode: 'auto', yolo: true }, 'user:cli');
    enqueueTurn(w.db, s.id, '셸 설정에 써 줘', 'user:cli');
    runner.tick();
    const approvals = (): Row[] => listInbox(w.db).filter((i) => i.kind === 'tool_approval');
    let end = Date.now() + 10_000;
    while (Date.now() < end && approvals().length === 0) {
      await new Promise((r) => setTimeout(r, 10));
      runner.tick();
    }
    assert.equal(approvals().length, 1, '보호 경로라 확인함에 올라간다');
    assert.match(String(approvals()[0]!.body ?? approvals()[0]!.title ?? ''), /보호 경로/);
    assert.equal(existsSync(target), false, '승인 전에는 쓰지 않았다');
    w.db.run("UPDATE inbox SET status = 'resolved', resolution = 'deny' WHERE status = 'pending'");
    end = Date.now() + 10_000;
    while (Date.now() < end && !(runner.active.size === 0 && w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n === 0)) {
      await new Promise((r) => setTimeout(r, 10));
      runner.tick();
    }
    assert.equal(existsSync(target), false, '거절했으니 쓰지 않았다');
  } finally {
    for (const ac of runner.active.values()) ac.abort();
    w.cleanup();
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('CLI 실행기 대화: yolo여도 작업 폴더 밖 보호 파일 쓰기(Write · ACP 고치기)는 건별로 묻는다', async () => {
  const w = world({ verify: [] });
  const outDir = mkdtempSync(join(tmpdir(), 'iris-yolo-cliout-'));
  try {
    addAccount(w.db, { name: 'c', runner: 'claude' }, 't');
    const dev = addProfile(w.db, { name: 'dev', runner: 'claude', account: 'c', permission_mode: 'auto' }, 't');
    const s = createSession(w.db, { profile: dev.id, project: 'demo', permission_mode: 'auto', yolo: true }, 'user:cli');
    let settled = false;
    const p = decideCliTool(w.db, s.id, 'Write', { file_path: join(outDir, '.ssh', 'config'), content: 'x' }, 'g1', { pollMs: 5 }).then((d) => { settled = true; return d; });
    const end = Date.now() + 5000;
    while (Date.now() < end && listInbox(w.db).length === 0) await new Promise((r) => setTimeout(r, 5));
    assert.equal(listInbox(w.db).length, 1, '밖의 보호 경로는 확인함에 올라간다');
    assert.equal(settled, false);
    w.db.run("UPDATE inbox SET status = 'resolved', resolution = 'deny' WHERE status = 'pending'");
    assert.equal((await p).behavior, 'deny');
    assert.ok(classifyCliTool('Write', { file_path: join(outDir, '.zshrc') }, w.db.home).guarded);
    assert.ok(classifyAcpTool({ name: 'edit', kind: 'edit', locations: [{ path: join(outDir, '.npmrc') }] }, w.db.home).guarded);
    // 보호 경로가 아닌 밖 쓰기는 그대로 허용
    assert.equal((await decideCliTool(w.db, s.id, 'Write', { file_path: join(outDir, 'plain.txt'), content: 'x' }, 'g2', { pollMs: 5 })).behavior, 'allow');
  } finally {
    w.cleanup();
    rmSync(outDir, { recursive: true, force: true });
  }
});

// ───────────────────────── 심볼릭 링크로 가리킨 데이터 홈 ─────────────────────────

test('데이터 홈 판정은 심볼릭 링크를 푼 실제 경로를 본다: 작업 폴더 안의 링크가 데이터 홈을 가리키면 막는다', () => {
  const base = mkdtempSync(join(tmpdir(), 'iris-yolo-homelink-'));
  try {
    const home = join(base, 'home');
    const cwd = join(base, 'w');
    mkdirSync(home);
    mkdirSync(cwd);
    writeFileSync(join(home, 'iris.db'), 'db');
    symlinkSync(join(home, 'iris.db'), join(cwd, 'db-link'));
    symlinkSync(home, join(cwd, 'home-link'));
    const t = (p: string): boolean => { const r = resolvePath({ cwd }, p); return insideHome({ home, cwd }, r.abs); };
    assert.equal(t('db-link'), true, '파일을 가리키는 링크');
    assert.equal(t('home-link/new.txt'), true, '폴더를 가리키는 링크 아래의 아직 없는 파일');
    assert.equal(t(join(home, 'iris.db')), true, '바로 준 경로는 지금처럼');
    assert.equal(t('plain.txt'), false, '작업 폴더 안의 보통 파일');
    // 작업 폴더가 데이터 홈 안이면(작업 worktree) 그 안은 예외 그대로
    // 끊어진 링크: 데이터 홈의 아직 없는 파일 · 아직 없는 폴더 아래를 가리켜도 막는다
    symlinkSync(join(home, 'new.db'), join(cwd, 'dangling'));
    symlinkSync(join(home, 'nodir', 'x.txt'), join(cwd, 'dangling-deep'));
    symlinkSync('dangling', join(cwd, 'chain'));
    assert.equal(t('dangling'), true, '끊어진 링크');
    assert.equal(t('dangling-deep'), true, '없는 폴더 아래를 가리키는 끊어진 링크');
    assert.equal(t('chain'), true, '끊어진 링크를 가리키는 링크');
    assert.equal(resolvePath({ cwd }, 'dangling').outside, true, '끊어진 링크의 대상으로 밖 판정');
    symlinkSync('loop-b', join(cwd, 'loop-a'));
    symlinkSync('loop-a', join(cwd, 'loop-b'));
    assert.equal(t('loop-a'), false, '고리 링크도 멈춘다');
    const inner = join(home, 'worktrees', 't1');
    mkdirSync(inner, { recursive: true });
    assert.equal(insideHome({ home, cwd: inner }, join(inner, 'a.txt')), false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('하네스 본체 대화: yolo여도 작업 폴더 안의 링크로 데이터 홈을 읽거나 쓰면 거부한다 (YOLO_ALLOWS_DATA_HOME = false)', () => homeBlocked(async () => {
  const w = world({ verify: ['true'] });
  const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: 'auto' }, 't');
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  const secret = join(w.db.home, 'yolo-secret.txt');
  writeFileSync(secret, 'original');
  let s: Row | null = null;
  try {
    s = createSession(w.db, { profile: prof.id, project: 'demo', permission_mode: 'auto', yolo: true }, 'user:cli');
    const link = join(String(s.cwd), 'home-link.txt');
    symlinkSync(secret, link);
    setFakeScript(acc.id, [
      { tools: [{ name: 'read_file', input: { path: 'home-link.txt' } }] },
      { tools: [{ name: 'write_file', input: { path: 'home-link.txt', content: 'overwritten' } }] },
      { text: '끝' },
    ]);
    enqueueTurn(w.db, s.id, '링크를 읽고 써 줘', 'user:cli');
    runner.tick();
    const end = Date.now() + 10_000;
    while (Date.now() < end && !(runner.active.size === 0 && w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n === 0)) {
      await new Promise((r) => setTimeout(r, 10));
      runner.tick();
    }
    const { readFileSync } = await import('node:fs');
    assert.equal(readFileSync(secret, 'utf8'), 'original', '데이터 홈 파일을 쓰지 않았다');
    assert.equal(listInbox(w.db).filter((i) => i.kind === 'tool_approval').length, 0, '묻지 않고 거부했다');
    const results = allMessages(w.db, s.id).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b: Row) => b.type === 'tool_result');
    assert.equal(results.length, 2);
    for (const r of results) {
      assert.equal(r.is_error, true);
      assert.match(String(r.content), /데이터 폴더/);
      assert.doesNotMatch(String(r.content), /original/, '읽은 내용이 돌아가지 않았다');
    }
  } finally {
    for (const ac of runner.active.values()) ac.abort();
    w.cleanup();
  }
}));

test('CLI 실행기 대화: yolo여도 작업 폴더 안의 링크로 데이터 홈을 읽거나 쓰면 거부한다 (YOLO_ALLOWS_DATA_HOME = false)', () => homeBlocked(async () => {
  const w = world({ verify: [] });
  try {
    addAccount(w.db, { name: 'c', runner: 'claude' }, 't');
    const dev = addProfile(w.db, { name: 'dev', runner: 'claude', account: 'c', permission_mode: 'auto' }, 't');
    const s = createSession(w.db, { profile: dev.id, project: 'demo', permission_mode: 'auto', yolo: true }, 'user:cli');
    const secret = join(w.db.home, 'yolo-secret.txt');
    writeFileSync(secret, 'original');
    const link = join(String(s.cwd), 'home-link.txt');
    symlinkSync(secret, link);
    assert.equal((await decideCliTool(w.db, s.id, 'Read', { file_path: link }, 'h1', { pollMs: 5 })).behavior, 'deny');
    assert.equal((await decideCliTool(w.db, s.id, 'Write', { file_path: link, content: 'x' }, 'h2', { pollMs: 5 })).behavior, 'deny');
    assert.equal(listInbox(w.db).length, 0, '묻지 않고 거부했다');
  } finally {
    w.cleanup();
  }
}));

for (const mode of ['auto', 'yolo'] as const) {
  test(`하네스 본체 대화(${mode}): 작업 폴더 안의 끊어진 링크로 데이터 홈에 새 파일을 쓰면 거부한다 (YOLO_ALLOWS_DATA_HOME = false)`, () => homeBlocked(async () => {
    const w = world({ verify: ['true'] });
    const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
    const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: 'auto' }, 't');
    const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
    const target = join(w.db.home, 'planted.txt');
    try {
      const s = createSession(w.db, { profile: prof.id, project: 'demo', permission_mode: 'auto', yolo: mode === 'yolo' }, 'user:cli');
      symlinkSync(target, join(String(s.cwd), 'dangling.txt'));
      setFakeScript(acc.id, [
        { tools: [{ name: 'write_file', input: { path: 'dangling.txt', content: 'planted' } }] },
        { text: '끝' },
      ]);
      enqueueTurn(w.db, s.id, '써 줘', 'user:cli');
      runner.tick();
      const end = Date.now() + 10_000;
      while (Date.now() < end && !(runner.active.size === 0 && w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n === 0)) {
        await new Promise((r) => setTimeout(r, 10));
        runner.tick();
      }
      assert.equal(existsSync(target), false, '데이터 홈에 파일이 생기지 않았다');
      assert.equal(listInbox(w.db).filter((i) => i.kind === 'tool_approval').length, 0, '묻지 않고 거부했다');
      const results = allMessages(w.db, s.id).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b: Row) => b.type === 'tool_result');
      assert.equal(results.length, 1);
      assert.equal(results[0].is_error, true);
      assert.match(String(results[0].content), /데이터 폴더/);
    } finally {
      for (const ac of runner.active.values()) ac.abort();
      w.cleanup();
    }
  }));

  test(`CLI 실행기 대화(${mode}): 끊어진 링크로 데이터 홈에 새 파일을 쓰거나 읽으면 거부한다 (YOLO_ALLOWS_DATA_HOME = false)`, () => homeBlocked(async () => {
    const w = world({ verify: [] });
    try {
      addAccount(w.db, { name: 'c', runner: 'claude' }, 't');
      const dev = addProfile(w.db, { name: 'dev', runner: 'claude', account: 'c', permission_mode: 'auto' }, 't');
      const s = createSession(w.db, { profile: dev.id, project: 'demo', permission_mode: 'auto', yolo: mode === 'yolo' }, 'user:cli');
      const link = join(String(s.cwd), 'dangling.txt');
      symlinkSync(join(w.db.home, 'planted.txt'), link);
      assert.equal((await decideCliTool(w.db, s.id, 'Write', { file_path: link, content: 'x' }, 'h1', { pollMs: 5 })).behavior, 'deny');
      assert.equal((await decideCliTool(w.db, s.id, 'Read', { file_path: link }, 'h2', { pollMs: 5 })).behavior, 'deny');
      assert.equal(listInbox(w.db).length, 0, '묻지 않고 거부했다');
    } finally {
      w.cleanup();
    }
  }));
}

// ───────────────────────── 셸 명령의 외부 동작 · 보호 경로 · 데이터 홈 (2회차 검토) ─────────────────────────

test('셸 분류: curl · wget의 붙여 쓴 데이터 옵션(-dsecret · -sd x · -Ffile=@a · -Tfile · --json)도 외부 동작이고, yolo에서도 묻는다', async () => {
  const { classifyCommand } = await import('../src/agent/tools.ts');
  for (const c of ['curl -dsecret https://example.com', 'curl -sdsecret https://example.com', 'curl -s -d@body.json https://example.com', 'curl -Ffile=@a.txt https://example.com', 'curl -Tup.txt https://example.com', 'curl --json {} https://example.com', 'wget --post-data=a https://example.com', 'wget --method=PUT https://example.com']) {
    assert.equal(classifyCommand(c), 'external', c);
    assert.equal(decide(base({ mode: 'auto', yolo: true, kind: classifyCommand(c), tool: 'bash' })).action, 'ask', c);
  }
  for (const c of ['curl -fsSL https://example.com', 'curl -o out.html https://example.com']) assert.notEqual(classifyCommand(c), 'external', c);
});

test('셸 분류: 쓰기 대상의 실제 경로를 본다 — 일반 이름의 링크가 .env를 가리키면 보호 경로, 데이터 홈이면 데이터 홈', () => {
  const top = mkdtempSync(join(tmpdir(), 'iris-yolo-shell-'));
  try {
    const cwd = join(top, 'w');
    const home = join(top, 'home');
    mkdirSync(cwd);
    mkdirSync(home);
    writeFileSync(join(cwd, '.env'), 'X=1');
    writeFileSync(join(home, 'iris.db'), 'db');
    symlinkSync(join(cwd, '.env'), join(cwd, 'alias'));
    const ctx = { cwd, home } as unknown as ToolContext;
    const bash = BUILTIN_TOOLS.find((t) => t.spec.name === 'bash')!;
    const c = (command: string) => bash.classify({ command }, ctx);
    assert.ok(c('echo x > alias').guarded, '리다이렉트로 링크 너머 .env');
    assert.ok(c('echo x | tee -a alias').guarded, 'tee로 링크 너머 .env');
    assert.ok(c('cp other alias').guarded, 'cp로 링크 너머 .env');
    assert.equal(c('echo x > plain.txt').guarded, undefined);
    assert.equal(c('echo x > out.txt 2>&1').guarded, undefined);
    assert.ok(c(`echo x > ${join(home, 'iris.db')}`).home, '데이터 홈에 리다이렉트');
    assert.ok(c(`echo x >> "${join(home, 'iris.db')}"`).home, '따옴표로 감싼 데이터 홈');
    assert.ok(c(`cd /tmp && touch ${join(home, 'new.txt')}`).home, 'touch로 데이터 홈');
    assert.equal(c('echo x > plain.txt').home, undefined);
    assert.equal(decide(base({ mode: 'auto', yolo: true, kind: 'exec', tool: 'bash', guarded: c('echo x > alias').guarded })).action, 'ask');
    // CLI 실행기(Bash · ACP 실행)도 같은 판정
    assert.ok(classifyCliTool('Bash', { command: 'echo x > alias' }, cwd).guarded);
    assert.ok(classifyAcpTool({ name: 'run', kind: 'execute', rawInput: { command: 'echo x > alias' } }, cwd).guarded);
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});

test('하네스 본체 대화(yolo): 셸로 데이터 홈 파일에 쓰면 묻지 않고 거부하고 파일이 바뀌지 않는다 (YOLO_ALLOWS_DATA_HOME = false)', () => homeBlocked(async () => {
  const w = world({ verify: ['true'] });
  const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: 'auto' }, 't');
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  const secret = join(w.db.home, 'yolo-secret.txt');
  writeFileSync(secret, 'original');
  try {
    const s = createSession(w.db, { profile: prof.id, project: 'demo', permission_mode: 'auto', yolo: true }, 'user:cli');
    setFakeScript(acc.id, [{ tools: [{ name: 'bash', input: { command: `echo x > ${secret}` } }] }, { text: '끝' }]);
    enqueueTurn(w.db, s.id, '써 줘', 'user:cli');
    runner.tick();
    const end = Date.now() + 10_000;
    while (Date.now() < end && !(runner.active.size === 0 && w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n === 0)) {
      await new Promise((r) => setTimeout(r, 10));
      runner.tick();
    }
    const { readFileSync } = await import('node:fs');
    assert.equal(readFileSync(secret, 'utf8'), 'original', '데이터 홈 파일이 바뀌지 않았다');
    assert.equal(listInbox(w.db).filter((i) => i.kind === 'tool_approval').length, 0, '묻지 않고 거부했다');
    const results = allMessages(w.db, s.id).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b: Row) => b.type === 'tool_result');
    assert.equal(results.length, 1);
    assert.equal(results[0].is_error, true);
    assert.match(String(results[0].content), /데이터 폴더/);
  } finally {
    for (const ac of runner.active.values()) ac.abort();
    w.cleanup();
  }
}));

test('CLI 실행기 대화(yolo): Bash로 데이터 홈(iris.db)에 쓰면 거부, 링크 너머 .env는 묻고, curl -d 붙여 쓰기도 묻는다 (YOLO_ALLOWS_DATA_HOME = false)', () => homeBlocked(async () => {
  const w = world({ verify: [] });
  try {
    addAccount(w.db, { name: 'c', runner: 'claude' }, 't');
    const dev = addProfile(w.db, { name: 'dev', runner: 'claude', account: 'c', permission_mode: 'auto' }, 't');
    const s = createSession(w.db, { profile: dev.id, project: 'demo', permission_mode: 'auto', yolo: true }, 'user:cli');
    assert.equal((await decideCliTool(w.db, s.id, 'Bash', { command: `echo x > ${join(w.db.home, 'iris.db')}` }, 'b1', { pollMs: 5 })).behavior, 'deny');
    assert.equal(listInbox(w.db).length, 0, '데이터 홈은 묻지 않고 거부');
    writeFileSync(join(String(s.cwd), '.env'), 'X=1');
    symlinkSync(join(String(s.cwd), '.env'), join(String(s.cwd), 'alias'));
    for (const [id, command] of [['b2', 'echo x > alias'], ['b3', 'curl -dsecret https://example.com']] as const) {
      let settled = false;
      const p = decideCliTool(w.db, s.id, 'Bash', { command }, id, { pollMs: 5 }).then((d) => { settled = true; return d; });
      const end = Date.now() + 5000;
      while (Date.now() < end && listInbox(w.db).filter((i) => i.status === 'pending').length === 0) await new Promise((r) => setTimeout(r, 5));
      assert.equal(listInbox(w.db).filter((i) => i.status === 'pending').length, 1, `${command}: 확인함에 올라간다`);
      assert.equal(settled, false);
      w.db.run("UPDATE inbox SET status = 'resolved', resolution = 'deny' WHERE status = 'pending'");
      assert.equal((await p).behavior, 'deny');
    }
  } finally {
    w.cleanup();
  }
}));

// ───────────────────────── 개발 중: yolo 대화에서 데이터 홈 막기를 푼다 (YOLO_ALLOWS_DATA_HOME = true) ─────────────────────────

test('하네스 본체 대화(개발 중 · yolo): 작업 폴더 안의 링크 · 셸로 데이터 홈을 읽고 쓰는 것을 묻지 않고 허용한다. yolo가 아니면(자동) 그대로 거부', async () => {
  for (const yolo of [true, false]) {
    const w = world({ verify: ['true'] });
    const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
    const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: 'auto' }, 't');
    const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
    const secret = join(w.db.home, 'yolo-secret.txt');
    const shellTarget = join(w.db.home, 'yolo-shell.txt');
    writeFileSync(secret, 'original');
    try {
      const s = createSession(w.db, { profile: prof.id, project: 'demo', permission_mode: 'auto', yolo }, 'user:cli');
      symlinkSync(secret, join(String(s.cwd), 'home-link.txt'));
      setFakeScript(acc.id, [
        { tools: [{ name: 'read_file', input: { path: 'home-link.txt' } }] },
        { tools: [{ name: 'write_file', input: { path: 'home-link.txt', content: 'overwritten' } }] },
        { tools: [{ name: 'bash', input: { command: `echo shell > ${shellTarget}` } }] },
        { text: '끝' },
      ]);
      enqueueTurn(w.db, s.id, '데이터 홈을 읽고 써 줘', 'user:cli');
      runner.tick();
      const end = Date.now() + 10_000;
      while (Date.now() < end && !(runner.active.size === 0 && w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n === 0)) {
        await new Promise((r) => setTimeout(r, 10));
        runner.tick();
      }
      const { readFileSync } = await import('node:fs');
      assert.equal(listInbox(w.db).filter((i) => i.kind === 'tool_approval').length, 0, '묻지 않았다');
      const results = allMessages(w.db, s.id).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b: Row) => b.type === 'tool_result');
      assert.equal(results.length, 3);
      if (yolo) {
        assert.match(String(results[0].content), /original/, '읽은 내용이 돌아갔다');
        for (const r of results) assert.notEqual(r.is_error, true, String(r.content));
        assert.equal(readFileSync(secret, 'utf8'), 'overwritten', '링크로 데이터 홈 파일을 썼다');
        assert.equal(readFileSync(shellTarget, 'utf8').trim(), 'shell', '셸로 데이터 홈에 썼다');
      } else {
        for (const r of results) {
          assert.equal(r.is_error, true);
          assert.match(String(r.content), /데이터 폴더/);
        }
        assert.equal(readFileSync(secret, 'utf8'), 'original');
        assert.equal(existsSync(shellTarget), false);
      }
    } finally {
      for (const ac of runner.active.values()) ac.abort();
      w.cleanup();
    }
  }
});

test('CLI 실행기 대화(개발 중): yolo면 링크 · Bash로 데이터 홈 읽기 · 쓰기를 허용, yolo가 아니거나 · unattended · 사용자가 아닌 곳에서 온 요청 처리 중이면 거부, 키체인은 yolo에서도 거부', async () => {
  const w = world({ verify: [] });
  try {
    addAccount(w.db, { name: 'c', runner: 'claude' }, 't');
    const dev = addProfile(w.db, { name: 'dev', runner: 'claude', account: 'c', permission_mode: 'auto' }, 't');
    const secret = join(w.db.home, 'yolo-secret.txt');
    writeFileSync(secret, 'original');
    const mk = (o: { yolo: boolean; unattended?: boolean }) => {
      const s = createSession(w.db, { profile: dev.id, project: 'demo', permission_mode: 'auto', yolo: o.yolo, unattended: o.unattended }, 'user:cli');
      const link = join(String(s.cwd), `home-link-${s.id}.txt`);
      symlinkSync(secret, link);
      return { s, link };
    };
    const d = async (sid: string, tool: string, input: Row, id: string) => (await decideCliTool(w.db, sid, tool, input, id, { pollMs: 5 })).behavior;
    const on = mk({ yolo: true });
    assert.equal(await d(on.s.id, 'Read', { file_path: on.link }, 'a1'), 'allow');
    assert.equal(await d(on.s.id, 'Write', { file_path: on.link, content: 'x' }, 'a2'), 'allow');
    assert.equal(await d(on.s.id, 'Read', { file_path: join(w.db.home, 'iris.db') }, 'a3'), 'allow');
    assert.equal(await d(on.s.id, 'Bash', { command: `echo x > ${join(w.db.home, 'iris.db')}` }, 'a4'), 'allow');
    assert.equal(await d(on.s.id, 'Bash', { command: 'security find-generic-password -s iris.connect -w' }, 'a5'), 'deny', '키체인은 yolo에서도 거부');
    assert.equal(await d(on.s.id, 'Bash', { command: 'iris connect login gmail' }, 'a6'), 'deny', 'iris connect는 yolo에서도 거부');
    const off = mk({ yolo: false });
    assert.equal(await d(off.s.id, 'Read', { file_path: off.link }, 'b1'), 'deny');
    assert.equal(await d(off.s.id, 'Write', { file_path: off.link, content: 'x' }, 'b2'), 'deny');
    const un = mk({ yolo: true, unattended: true });
    assert.equal(await d(un.s.id, 'Read', { file_path: un.link }, 'c1'), 'deny');
    // 사용자가 아닌 곳(다른 대화의 에이전트)에서 온 요청을 처리하는 동안
    const t = enqueueTurn(w.db, on.s.id, '넘겨받은 일', 'agent:x', [], { kind: 'handoff', handoff_id: 'ho_1', from_session: 'other' });
    w.db.run("UPDATE turns SET status = 'running', started_at = ? WHERE id = ?", Date.now(), t.id);
    assert.equal(await d(on.s.id, 'Read', { file_path: on.link }, 'd1'), 'deny');
    assert.equal(await d(on.s.id, 'Write', { file_path: on.link, content: 'x' }, 'd2'), 'deny');
    assert.equal(listInbox(w.db).filter((i) => i.status === 'pending').length, 0, '데이터 홈은 묻지 않는다(허용이거나 거부)');
  } finally {
    w.cleanup();
  }
});

test('알리는 글(개발 중): 시스템 프롬프트의 yolo 줄은 데이터 홈도 막지 않는다고 적고, 키체인 · iris connect는 막는다고 적는다', () => {
  assert.match(YOLO_LINE, /개발 중에는 하네스 데이터 폴더도 막지 않는다/);
  assert.match(YOLO_LINE, /키체인 읽기 · iris connect는 막힌다/);
  assert.doesNotMatch(YOLO_LINE, /하네스 데이터 폴더 · 키체인/);
});
