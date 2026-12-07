// 대화 파일 탐색기 5 · 2단계: 오른쪽 칸의 기능 탭 틀 · 파일 탭의 내용 찾기 · 변경 탭.
// 화면 없이 순수 모듈(web/src/sidePanel.ts)을 시험하고, 변경 묶음의 자리는 화면 파일의 글로 본다(다른 웹 시험과 같은 짜임).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { FileGitInfo, FileRoot, FileSearch } from '../web/src/filesDto.ts';
import {
  SIDE_TABS, SIDE_TAB_KEY, CONTENT_MIN_CHARS, changeCount, shownSearch, contentReady, groupSearch, parseSideTab, readSideTab, searchNote, sideTabs, splitHit, writeSideTab,
} from '../web/src/sidePanel.ts';

const root: FileRoot = { id: 'project:prj_b', kind: 'project', name: '블로그', path: '/tmp/example/blog', project_id: 'prj_b', exists: true, viewable: true, reason: null };
const mem = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

test('탭 목록: 파일 · 변경 · 진행이 한 곳에 차례로 있다', () => {
  assert.deepEqual(SIDE_TABS.map((t) => [t.id, t.label]), [['files', '파일'], ['changes', '변경'], ['run', '진행']]);
});

test('탭 수 붙이기: 0 · 없음이면 붙이지 않고, 잘렸으면 +를 붙인다', () => {
  const t = sideTabs({ changes: { count: 3, more: false }, run: { count: 0, more: false } });
  assert.deepEqual(t.map((x) => [x.id, x.badge]), [['files', null], ['changes', '3'], ['run', null]]);
  assert.equal(sideTabs({ changes: { count: 200, more: true } })[1]!.badge, '200+');
  assert.equal(sideTabs({})[1]!.badge, null);
});

test('변경 수: git이 아니면 0, 잘렸으면 more', () => {
  assert.deepEqual(changeCount(null), { count: 0, more: false });
  const git: FileGitInfo = { top: '', branch: 'main', head: null, ahead: null, changes: [{ path: 'a', status: 'modified', add: 1, del: 0 }], changes_truncated: true };
  assert.deepEqual(changeCount(git), { count: 1, more: true });
});

test('고른 탭 기억: 모르는 값 · 깨진 값 · 저장소 차단이면 파일', () => {
  assert.equal(parseSideTab('changes'), 'changes');
  assert.equal(parseSideTab('run'), 'run');
  assert.equal(parseSideTab('terminal'), 'files');
  assert.equal(parseSideTab(null), 'files');
  assert.equal(parseSideTab(3), 'files');
  assert.equal(readSideTab(null), 'files');
  assert.equal(readSideTab(mem()), 'files');
  assert.equal(readSideTab(mem({ [SIDE_TAB_KEY]: 'nope' })), 'files');
  const s = mem();
  writeSideTab('changes', s);
  assert.equal(readSideTab(s), 'changes');
  const throwing = { getItem: () => { throw new Error('막힘'); }, setItem: () => { throw new Error('막힘'); } };
  assert.equal(readSideTab(throwing), 'files');
  assert.doesNotThrow(() => writeSideTab('run', throwing));
});

test('내용 찾기는 두 글자부터', () => {
  assert.equal(CONTENT_MIN_CHARS, 2);
  assert.equal(contentReady(''), false);
  assert.equal(contentReady(' a '), false);
  assert.equal(contentReady('ab'), true);
  assert.equal(contentReady('밸'), false);
  assert.equal(contentReady('밸런'), true);
});

test('강조 자리 나누기: 앞 · 맞은 곳 · 뒤', () => {
  assert.deepEqual(splitHit('<h1>게임 밸런스란</h1>', [{ start: 7, length: 3 }]), [
    { text: '<h1>게임 ', hit: false },
    { text: '밸런스', hit: true },
    { text: '란</h1>', hit: false },
  ]);
  // 여러 곳 · 줄 처음과 끝
  assert.deepEqual(splitHit('abXabX', [{ start: 0, length: 2 }, { start: 3, length: 2 }]), [
    { text: 'ab', hit: true },
    { text: 'X', hit: false },
    { text: 'ab', hit: true },
    { text: 'X', hit: false },
  ]);
  // 순서가 뒤섞이거나 겹치거나 글 밖으로 나간 자리는 정리한다
  assert.deepEqual(splitHit('abcdef', [{ start: 3, length: 10 }, { start: 1, length: 3 }, { start: -2, length: 1 }]), [
    { text: 'a', hit: false },
    { text: 'bcdef', hit: true },
  ]);
  assert.deepEqual(splitHit('abc', []), [{ text: 'abc', hit: false }]);
});

const resp = (more: Partial<FileSearch> = {}): FileSearch => ({
  root, path: '', q: '밸런스', git: false, matches: 3, truncated: false, reason: null,
  files: [
    { path: 'gbc/ko/01-intro.html', hits: [{ line: 4, text: '<h1>1강 — 게임 밸런스란</h1>', cut_before: false, cut_after: false, ranges: [{ start: 12, length: 3 }] }] },
    { path: 'glossary.md', hits: [
      { line: 2, text: '- balance → 밸런스', cut_before: false, cut_after: false, ranges: [{ start: 12, length: 3 }] },
      { line: 9, text: '밸런스 맞추기', cut_before: true, cut_after: true, ranges: [{ start: 0, length: 3 }] },
    ] },
  ],
  ...more,
});

test('내용 찾기 결과 묶기: 파일마다 경로(폴더 · 이름)와 맞은 줄(줄 번호 · 강조 조각 · 잘림)', () => {
  const g = groupSearch(resp());
  assert.deepEqual(g.map((f) => [f.path, f.dir, f.name, f.hits.length]), [
    ['gbc/ko/01-intro.html', 'gbc/ko', '01-intro.html', 1],
    ['glossary.md', '', 'glossary.md', 2],
  ]);
  const h = g[1]!.hits[1]!;
  assert.equal(h.line, 9);
  assert.equal(h.cutBefore, true);
  assert.equal(h.cutAfter, true);
  assert.deepEqual(h.parts, [{ text: '밸런스', hit: true }, { text: ' 맞추기', hit: false }]);
  assert.deepEqual(g[0]!.hits[0]!.parts.filter((p) => p.hit).map((p) => p.text), ['밸런스']);
});

test('내용 찾기 알림: 수 · 앞부분만(까닭) · 없음', () => {
  assert.equal(searchNote(resp()), '파일 2개에서 3곳을 찾았습니다.');
  assert.match(searchNote(resp({ truncated: true, reason: 'timeout' })), /앞부분만/);
  assert.match(searchNote(resp({ truncated: true, reason: 'timeout' })), /시간/);
  assert.match(searchNote(resp({ truncated: true, reason: 'max_matches' })), /앞부분만/);
  assert.equal(searchNote(resp({ files: [], matches: 0 })), '맞는 곳이 없습니다.');
});

test('찾는 말 · 뿌리를 바꾸면 새 응답이 오기 전까지 앞 결과를 보이지 않는다(같은 말의 다시 찾기 동안은 그대로)', () => {
  const r = resp();
  const st = { result: r, for: { root: 'project:prj_b', q: '밸런스' } };
  assert.equal(shownSearch(st, 'project:prj_b', '밸런스'), r);
  assert.equal(shownSearch(st, 'project:prj_b', ' 밸런스 '), null, '서버는 찾는 말을 그대로 찾으니 빈칸이 달라도 다른 찾기');
  assert.equal(shownSearch(st, 'project:prj_b', '밸런스 맞'), null, '찾는 말이 바뀌면 숨긴다');
  assert.equal(shownSearch(st, 'workspace', '밸런스'), null, '뿌리가 바뀌면 숨긴다');
  assert.equal(shownSearch({ result: null, for: null }, 'workspace', '밸런스'), null);
});

const src = (p: string) => readFileSync(new URL(`../web/src/${p}`, import.meta.url), 'utf8');

test('변경 묶음은 파일 탭(트리 아래)에 없고 변경 탭에 있다', () => {
  const panel = src('components/FilePanel.tsx');
  assert.doesNotMatch(panel, /changes\.map\(/, '파일 탭에서 변경 목록을 그리지 않는다');
  assert.doesNotMatch(panel, /<Collapsible/, '트리 아래의 접는 "변경" 묶음이 없다');
  const changes = src('components/ChangesTab.tsx');
  assert.match(changes, /changes\.map\(/);
  assert.match(changes, /git 아님 — 변경을 따라가지 않습니다/);
  assert.match(changes, /view: 'diff'/);
  // 칸 틀이 세 탭을 끼운다
  const side = src('components/SidePanel.tsx');
  for (const name of ['ChangesTab', 'RunTab', 'FilePanel', 'sideTabs\\(']) assert.match(side, new RegExp(name));
});

test('대화 화면에는 칸 틀을 끼우는 자리만 두고 머리 단추 이름은 "파일" 그대로', () => {
  const chat = src('pages/Chat.tsx');
  assert.match(chat, /<SidePanel\b/);
  assert.doesNotMatch(chat, /<FilePanel\b/);
  assert.doesNotMatch(chat, /<ChangesTab\b/);
});
