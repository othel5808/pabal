// 대화 파일 탐색기 4단계: 파일 보기 칸 · 폭별 모습. 화면 없이 순수 모듈(web/src/fileView.ts)을 시험한다.
// 서버 응답 모양(web/src/filesDto.ts)을 지어낸 값으로 넣는다 — 서버 · 디스크를 쓰지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FileContent, FileGitStatus, FileKind, FileRoot } from '../web/src/filesDto.ts';
import {
  CHAT_MIN_WIDTH, FILE_VIEW_DEFAULT_WIDTH, FILE_VIEW_KEY, FILE_VIEW_MAX_WIDTH, FILE_VIEW_MIN_WIDTH,
  fileViewLayout, hasChanges, langOf, readViewWidth, viewModeOf, viewTabs, writeViewWidth, opensInTab, viewOnPick,
} from '../web/src/fileView.ts';

const root: FileRoot = { id: 'workspace', kind: 'workspace', name: '기본 작업 폴더', path: '/tmp/example/ws', project_id: null, exists: true, viewable: true, reason: null };
const content = (name: string, kind: FileKind, more: Partial<FileContent> = {}): FileContent => ({
  root, path: name, name, size: 10, mtime: 1, kind, media_type: 'text/plain; charset=utf-8',
  text: ['text', 'markdown', 'html', 'svg'].includes(kind) ? 'x' : null, truncated: false, git: null, ...more,
});

// ───────── 폭별 배치 ─────────

const base = { layoutWidth: 1280, panelWidth: 300, viewWidth: FILE_VIEW_DEFAULT_WIDTH };

test('넓은 화면: 파일 칸 닫힘이면 대화만, 칸만 열면 [대화 | 칸], 파일을 열면 [대화 | 보기 | 칸]', () => {
  for (const fileOpen of [false, true]) {
    const l = fileViewLayout({ ...base, narrow: false, panelOpen: false, fileOpen });
    assert.deepEqual(l, { mode: 'wide', content: 'chat', endView: false, endPanel: false, back: false, panelHidden: false }, `파일 ${fileOpen}`);
  }
  assert.deepEqual(fileViewLayout({ ...base, narrow: false, panelOpen: true, fileOpen: false }), { mode: 'wide', content: 'chat', endView: false, endPanel: true, back: false, panelHidden: false });
  assert.deepEqual(fileViewLayout({ ...base, narrow: false, panelOpen: true, fileOpen: true }), { mode: 'wide', content: 'chat', endView: true, endPanel: true, back: false, panelHidden: false });
});

test('가운데 폭: 보기를 붙이면 대화가 약 320폭 아래로 줄 때 보기 칸이 대화 자리를 덮는다', () => {
  // 1000 − 300 − 520 = 180 < 320
  const mid = { layoutWidth: 1000, panelWidth: 300, viewWidth: FILE_VIEW_DEFAULT_WIDTH };
  assert.deepEqual(fileViewLayout({ ...mid, narrow: false, panelOpen: true, fileOpen: true }), { mode: 'medium', content: 'view', endView: false, endPanel: true, back: false, panelHidden: false });
  // 파일을 열지 않았으면 대화와 칸 그대로
  assert.deepEqual(fileViewLayout({ ...mid, narrow: false, panelOpen: true, fileOpen: false }), { mode: 'wide', content: 'chat', endView: false, endPanel: true, back: false, panelHidden: false });
  // 칸을 닫으면 대화만
  assert.equal(fileViewLayout({ ...mid, narrow: false, panelOpen: false, fileOpen: true }).content, 'chat');
  // 경계: 남는 폭이 딱 320이면 붙인다, 하나 모자라면 덮는다
  const edge = 300 + FILE_VIEW_DEFAULT_WIDTH + CHAT_MIN_WIDTH;
  assert.equal(fileViewLayout({ ...mid, layoutWidth: edge, narrow: false, panelOpen: true, fileOpen: true }).mode, 'wide');
  assert.equal(fileViewLayout({ ...mid, layoutWidth: edge - 1, narrow: false, panelOpen: true, fileOpen: true }).mode, 'medium');
});

test('파일 칸을 붙이면 대화가 약 320폭 아래로 줄 때(900폭에 목록까지 있을 때)는 좁은 화면처럼 하나씩 채운다', () => {
  // 600 − 300 = 300 < 320: 칸을 옆에 붙이면 대화가 세로로 무너진다
  const tight = { layoutWidth: 600, panelWidth: 300, viewWidth: FILE_VIEW_DEFAULT_WIDTH, narrow: false };
  assert.deepEqual(fileViewLayout({ ...tight, panelOpen: true, fileOpen: false }), { mode: 'narrow', content: 'panel', endView: false, endPanel: false, back: false, panelHidden: false });
  assert.deepEqual(fileViewLayout({ ...tight, panelOpen: true, fileOpen: true }), { mode: 'narrow', content: 'view', endView: false, endPanel: false, back: true, panelHidden: true });
  // 칸을 닫으면 대화만(입력칸도 다시 보인다)
  assert.deepEqual(fileViewLayout({ ...tight, panelOpen: false, fileOpen: true }), { mode: 'wide', content: 'chat', endView: false, endPanel: false, back: false, panelHidden: false });
  // 경계: 칸을 붙이고 남는 폭이 딱 320이면 옆에 붙인다, 하나 모자라면 하나씩
  assert.equal(fileViewLayout({ ...tight, layoutWidth: 300 + CHAT_MIN_WIDTH, panelOpen: true, fileOpen: false }).mode, 'wide');
  assert.equal(fileViewLayout({ ...tight, layoutWidth: 300 + CHAT_MIN_WIDTH - 1, panelOpen: true, fileOpen: false }).mode, 'narrow');
});

test('폭을 아직 모르면(재기 전) 넓은 화면으로 둔다', () => {
  assert.equal(fileViewLayout({ ...base, layoutWidth: null, narrow: false, panelOpen: true, fileOpen: true }).mode, 'wide');
});

test('좁은 화면: "파일"이면 칸이 화면을 채우고, 파일을 열면 보기가 채우며 "← 목록"이 보인다', () => {
  assert.deepEqual(fileViewLayout({ ...base, layoutWidth: 390, narrow: true, panelOpen: false, fileOpen: false }), { mode: 'narrow', content: 'chat', endView: false, endPanel: false, back: false, panelHidden: false });
  assert.deepEqual(fileViewLayout({ ...base, layoutWidth: 390, narrow: true, panelOpen: false, fileOpen: true }), { mode: 'narrow', content: 'chat', endView: false, endPanel: false, back: false, panelHidden: false });
  assert.deepEqual(fileViewLayout({ ...base, layoutWidth: 390, narrow: true, panelOpen: true, fileOpen: false }), { mode: 'narrow', content: 'panel', endView: false, endPanel: false, back: false, panelHidden: false });
  assert.deepEqual(fileViewLayout({ ...base, layoutWidth: 390, narrow: true, panelOpen: true, fileOpen: true }), { mode: 'narrow', content: 'view', endView: false, endPanel: false, back: true, panelHidden: true });
});

test('좁은 화면에서 파일을 열어도 파일 칸은 숨긴 채 남는다("← 목록"으로 돌아오면 고른 곳 · 펼친 폴더 · 찾기가 그대로)', () => {
  const narrow = { ...base, layoutWidth: 390, narrow: true };
  // 보기가 화면을 채우는 동안만 칸을 숨겨 둔다 — 칸이 보이거나 칸이 닫혔으면 숨길 것이 없다
  assert.equal(fileViewLayout({ ...narrow, panelOpen: true, fileOpen: true }).panelHidden, true);
  assert.equal(fileViewLayout({ ...narrow, panelOpen: true, fileOpen: false }).panelHidden, false);
  assert.equal(fileViewLayout({ ...narrow, panelOpen: false, fileOpen: true }).panelHidden, false);
  // 넓은 · 가운데 폭은 칸이 end에 그대로 있으니 숨길 일이 없다
  assert.equal(fileViewLayout({ ...base, layoutWidth: 1000, narrow: false, panelOpen: true, fileOpen: true }).panelHidden, false);
});

test('보기 칸 폭 기억: 없음 · 깨진 값 · 저장소 차단이면 기본 폭, 상한 · 하한으로 자른다', () => {
  const mem = new Map<string, string>();
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  assert.equal(readViewWidth(store), FILE_VIEW_DEFAULT_WIDTH);
  assert.equal(readViewWidth(null), FILE_VIEW_DEFAULT_WIDTH);
  writeViewWidth(640, store);
  assert.equal(readViewWidth(store), 640);
  writeViewWidth(5, store);
  assert.equal(readViewWidth(store), FILE_VIEW_MIN_WIDTH);
  writeViewWidth(99999, store);
  assert.equal(readViewWidth(store), FILE_VIEW_MAX_WIDTH);
  mem.set(FILE_VIEW_KEY, '{깨짐');
  assert.equal(readViewWidth(store), FILE_VIEW_DEFAULT_WIDTH);
  const blocked = { getItem: () => { throw new Error('막힘'); }, setItem: () => { throw new Error('막힘'); } };
  assert.equal(readViewWidth(blocked), FILE_VIEW_DEFAULT_WIDTH);
  writeViewWidth(600, blocked); // 던지지 않는다
});

// ───────── 종류 → 보기 방식 ─────────

test('종류마다 보기 방식: 글 · 마크다운 · 그림 · 소리 · 영상 · PDF, HTML · SVG는 글로, 그 밖은 내려받기만', () => {
  assert.equal(viewModeOf(content('a.ts', 'text')), 'text');
  assert.equal(viewModeOf(content('README.md', 'markdown')), 'markdown');
  assert.equal(viewModeOf(content('a.png', 'image', { media_type: 'image/png' })), 'image');
  assert.equal(viewModeOf(content('a.mp3', 'audio', { media_type: 'audio/mpeg' })), 'audio');
  assert.equal(viewModeOf(content('a.mp4', 'video', { media_type: 'video/mp4' })), 'video');
  assert.equal(viewModeOf(content('a.pdf', 'pdf', { media_type: 'application/pdf' })), 'pdf');
  assert.equal(viewModeOf(content('a.html', 'html')), 'source');
  assert.equal(viewModeOf(content('a.svg', 'svg')), 'source');
  assert.equal(viewModeOf(content('a.bin', 'binary', { media_type: 'application/octet-stream' })), 'download');
  // 글 종류인데 글이 오지 않았으면 내려받기만
  assert.equal(viewModeOf(content('a.txt', 'text', { text: null })), 'download');
});

test('새 탭에서 열기는 PDF · 그림만', () => {
  assert.equal(opensInTab('pdf'), true);
  assert.equal(opensInTab('image'), true);
  for (const m of ['text', 'markdown', 'audio', 'video', 'source', 'download'] as const) assert.equal(opensInTab(m), false, m);
});

test('"내용 / 변경" 바꾸기는 커밋하지 않은 변경이 있을 때만(무시 · 상태 없음 · git 아님이면 안 보임)', () => {
  const yes: FileGitStatus[] = ['modified', 'added', 'deleted', 'untracked'];
  for (const s of yes) assert.equal(hasChanges(s), true, s);
  assert.equal(hasChanges('ignored'), false);
  assert.equal(hasChanges(null), false);
});

test('보일 탭: 변경이 있으면 내용 · 변경, 지워진 파일(내용을 못 읽음)은 변경만, 변경이 없으면 내용만', () => {
  assert.deepEqual(viewTabs({ status: 'modified', contentFailed: false }), ['content', 'diff']);
  assert.deepEqual(viewTabs({ status: null, contentFailed: false }), ['content']);
  assert.deepEqual(viewTabs({ status: 'ignored', contentFailed: false }), ['content']);
  assert.deepEqual(viewTabs({ status: 'deleted', contentFailed: true }), ['diff']);
  // 변경 묶음에서 연 파일은 내용을 못 읽어도 변경은 본다
  assert.deepEqual(viewTabs({ status: null, contentFailed: true, picked: 'diff' }), ['diff']);
  // 트리에서 열었는데 못 읽었으면 내용(오류를 보인다)
  assert.deepEqual(viewTabs({ status: null, contentFailed: true, picked: 'content' }), ['content']);
});

test('코드 색칠 언어는 확장자로, 모르면 없음', () => {
  assert.equal(langOf('src/a.ts'), 'typescript');
  assert.equal(langOf('a.tsx'), 'tsx');
  assert.equal(langOf('a.py'), 'python');
  assert.equal(langOf('a.json'), 'json');
  assert.equal(langOf('a.sh'), 'bash');
  assert.equal(langOf('a.yml'), 'yaml');
  assert.equal(langOf('page.html'), 'html');
  assert.equal(langOf('Dockerfile'), undefined);
  assert.equal(langOf('.env'), undefined);
  assert.equal(langOf('notes.txt'), undefined);
});

test('같은 파일을 다시 골라도(보기 종류를 손으로 바꾼 뒤) 고른 쪽의 보기(내용 · 변경)로 돌아가고 본문을 새로 연다', () => {
  const a: { root: string; path: string; view: 'content' | 'diff'; line?: number } = { root: 'workspace', path: 'a.md', view: 'diff' };
  const first = viewOnPick(null, a);
  assert.equal(first.tab, 'diff');
  const manual = { ...first, tab: 'content' as const };
  assert.equal(viewOnPick(manual, a), manual, '같은 고름(같은 값)은 손으로 바꾼 보기를 지킨다');
  const again = viewOnPick(manual, { ...a });
  assert.equal(again.tab, 'diff', '다시 고르면 고른 쪽 보기로');
  assert.notEqual(again.seq, manual.seq, '본문(줄 옮김 · 마크다운 원문)을 새로 연다');
  const line = viewOnPick(again, { root: 'workspace', path: 'a.md', view: 'content' as const, line: 3 });
  assert.equal(line.tab, 'content');
});
