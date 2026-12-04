// R11 내보내기(CLI): iris session export <id> [--format md|html] [--from n] [--to n] [--out 파일], iris session rm의 결과 줄.
// 실제 CLI(bin/iris.mjs)를 임시 홈(--home)으로 돌린다. 운영 홈(~/.iris)에는 닿지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { world, tmp } from './helpers.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { addMessage, createSession } from '../src/core/sessions.ts';
import { addInbox } from '../src/core/tasks.ts';

const BIN = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
const iris = (home: string, ...args: string[]) => spawnSync(process.execPath, [BIN, ...args, '--home', home], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', IRIS_HOME: '' } });

function setup() {
  const w = world({ verify: [] });
  const { account } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const agent = addProfile(w.db, { name: 'agent', runner: 'native', account: account.id, model: 'fake-1' }, 't');
  const s = createSession(w.db, { profile: agent.id, project: 'demo', title: '가격 비교' }, 'user:test');
  const ids = [
    addMessage(w.db, s.id, 'user', [{ type: 'text', text: '표로 정리해 줘' }]),
    addMessage(w.db, s.id, 'assistant', [{ type: 'text', text: '| 품목 | 값 |\n|---|---|\n| 사과 | 1,000 |' }]),
    addMessage(w.db, s.id, 'user', [{ type: 'text', text: '고마워' }]),
  ];
  return { w, s, ids };
}

test('iris session export: 기본은 .md를 표준 출력으로, --out이면 파일로(확장자로 형식), --from · --to로 범위', () => {
  const { w, s, ids } = setup();
  const out = tmp('export');
  try {
    const md = iris(w.db.home, 'session', 'export', s.id);
    assert.equal(md.status, 0, md.stderr);
    assert.match(md.stdout, /^# 가격 비교\n/);
    assert.match(md.stdout, /## 사용자 · [^\n]+\n\n표로 정리해 줘/);
    assert.match(md.stdout, /\| 사과 \| 1,000 \|/);

    const file = join(out, 'a.html');
    const html = iris(w.db.home, 'session', 'export', s.id, '--out', file);
    assert.equal(html.status, 0, html.stderr);
    assert.match(html.stdout, /내보냈습니다: .*a\.html \(메시지 3개\)/);
    const content = readFileSync(file, 'utf8');
    assert.match(content, /^<!doctype html>/);
    assert.match(content, /<td[^>]*>사과<\/td>/);

    const part = iris(w.db.home, 'session', 'export', s.id, '--format', 'md', '--from', String(ids[1]), '--to', String(ids[1]));
    assert.equal(part.status, 0, part.stderr);
    assert.match(part.stdout, new RegExp(`- 범위: 메시지 ${ids[1]}–${ids[1]} \\(1개\\)`));
    assert.doesNotMatch(part.stdout, /표로 정리해 줘|고마워/);

    const bad = iris(w.db.home, 'session', 'export', s.id, '--format', 'pdf');
    assert.notEqual(bad.status, 0);
    assert.match(bad.stdout + bad.stderr, /md 또는 html/);
    // show는 메시지 번호를 보여 준다(범위를 고를 때 쓴다).
    assert.match(iris(w.db.home, 'session', 'show', s.id).stdout, new RegExp(`#${ids[1]}`));
  } finally {
    w.cleanup();
  }
});

test('iris session rm: 실행 중이면 거절, 끝났으면 지우고 함께 지운 확인 요청 수를 알린다', () => {
  const { w, s } = setup();
  try {
    addInbox(w.db, { kind: 'question', session_id: s.id, title: '미처리', options: [{ id: 'ok', label: '좋아', effect: 'none' }] }, 'agent:x');
    w.db.run("UPDATE sessions SET status = 'running' WHERE id = ?", s.id);
    const busy = iris(w.db.home, 'session', 'rm', s.id);
    assert.notEqual(busy.status, 0);
    assert.match(busy.stdout + busy.stderr, /실행 중인 대화는 지울 수 없습니다/);
    w.db.run("UPDATE sessions SET status = 'idle' WHERE id = ?", s.id);
    const ok = iris(w.db.home, 'session', 'rm', s.id);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /대화를 지웠습니다 · 처리하지 않은 확인 요청 1건도 함께 지움/);
    assert.equal(w.db.get('SELECT count(*) AS n FROM sessions WHERE id = ?', s.id)!.n, 0);
  } finally {
    w.cleanup();
  }
});

test('iris session show: 모델이 빈 프로필의 대화는 둘째 줄에 "null" 대신 "기본 모델"', () => {
  const w = world({ verify: [] });
  try {
    const p = addProfile(w.db, { name: 'nomodel', runner: 'claude' }, 't');
    const s = createSession(w.db, { profile: p.id, title: '모델 없음' }, 'user:test');
    const r = iris(w.db.home, 'session', 'show', s.id);
    assert.equal(r.status, 0, r.stderr);
    const line = r.stdout.split('\n')[1] ?? '';
    assert.match(line, /^nomodel · 기본 모델 · 승인 /);
    assert.doesNotMatch(line, /null/);
  } finally {
    w.cleanup();
  }
});
