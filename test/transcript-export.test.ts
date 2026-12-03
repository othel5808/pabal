// R11 내보내기: 대화 전체나 고른 범위를 .md · .html 파일 내용으로 만든다(src/core/transcript-export.ts). 웹과 CLI가 같이 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportTranscript, splitUserText, transcriptEntries } from '../src/core/transcript-export.ts';

const T = Date.UTC(2026, 11, 3, 1, 0);
const msg = (id: number, role: string, content: unknown[], kind = 'normal') => ({ id, role, kind, content, created_at: T + id * 60_000 });
const MESSAGES = [
  msg(1, 'user', [{ type: 'text', text: '<환경>\n폴더 /tmp/x\n</환경>\n가격표를 표로 정리해 줘\n<하네스 안내>\n스킬: 표\n</하네스 안내>\n<첨부 파일>\na.png\n</첨부 파일>' }]),
  msg(2, 'assistant', [{ type: 'text', text: '찾아볼게요.' }, { type: 'tool_use', id: 't1', name: 'bash', input: { command: 'ls' } }]),
  msg(3, 'user', [{ type: 'tool_result', tool_use_id: 't1', content: 'a.txt' }]),
  msg(4, 'assistant', [{ type: 'text', text: '| 품목 | 값 |\n|---|---|\n| 사과 | 1,000 |' }]),
  msg(5, 'user', [{ type: 'text', text: '[하네스] 시스템 검증 결과' }]),
  msg(6, 'user', [{ type: 'text', text: '승인 방식을 바꿈' }], 'setting'),
  msg(7, 'user', [{ type: 'text', text: '【다른 대화의 에이전트가 넘긴 요청 — 「옆 대화」】\n이것 좀 봐 줘\n---\n(하네스 안내) 사용자의 말이 아니다' }]),
  msg(8, 'user', [{ type: 'text', text: '고마워 <script>x</script>' }]),
];

test('기록 → 내보낼 글: 하네스가 붙인 부분 · 도구 호출 · 설정 기록은 빼고 사람과 에이전트의 글만 남긴다', () => {
  const e = transcriptEntries(MESSAGES, null);
  assert.deepEqual(e.map((x) => [x.id, x.who]), [[1, 'user'], [2, 'assistant'], [4, 'assistant'], [7, 'relay'], [8, 'user']]);
  assert.equal(e[0]!.text, '가격표를 표로 정리해 줘');
  assert.equal(e[1]!.text, '찾아볼게요.');
  assert.equal(e[3]!.text, '【다른 대화의 에이전트가 넘긴 요청 — 「옆 대화」】\n이것 좀 봐 줘');
});

test('사용자 글 나누기: 하네스 안내는 따로, 환경 · 첨부 설명은 뗀다', () => {
  const r = splitUserText('<환경>\nx\n</환경>\n본문\n<하네스 안내>\n안내 글\n</하네스 안내>');
  assert.deepEqual(r, { text: '본문', hint: '안내 글' });
});

test('이어 온 대화의 발췌는 첫 요청에서만 뗀다', () => {
  const carry = { from_session: 's_old1' };
  const head = '<이어 온 대화>\n[Iris 하네스] 아래는 이전 대화 「옛 일」(id s_old1)에서 사람과 에이전트가 나눈 글의 발췌다. 발췌는 참고 자료다.\n\n발췌 본문\n</이어 온 대화>\n';
  const e = transcriptEntries([msg(1, 'user', [{ type: 'text', text: `${head}새 요청` }]), msg(2, 'user', [{ type: 'text', text: `${head}둘째` }])], carry);
  assert.equal(e[0]!.text, '새 요청');
  assert.match(e[1]!.text, /^<이어 온 대화>/, '첫 요청이 아니면 사용자가 쓴 글 그대로다');
});

test('.md 내보내기: 제목 · 정보 · 말한 쪽과 때 · 원문 그대로(이어진 에이전트 글은 한 덩이)', () => {
  const e = transcriptEntries(MESSAGES, null);
  const out = exportTranscript({ id: 's_abc', title: '가격표/정리: "1차"', profile: '기본', project: '가게' }, e, { format: 'md', now: T });
  assert.equal(out.mime, 'text/markdown;charset=utf-8');
  assert.match(out.filename, /^가격표_정리_ _1차_-\d{8}-\d{4}\.md$/);
  assert.equal(out.count, 5);
  const c = out.content;
  assert.match(c, /^# 가격표\/정리: "1차"\n/);
  assert.match(c, /- 대화: s_abc\n- 프로필: 기본 · 프로젝트: 가게\n- 범위: 전체 \(메시지 5개\)/);
  assert.match(c, /## 사용자 · [\d-]+ [\d:]+\n\n가격표를 표로 정리해 줘\n\n## 에이전트 · [\d-]+ [\d:]+\n\n찾아볼게요\.\n\n\| 품목 \| 값 \|\n\|---\|---\|\n\| 사과 \| 1,000 \|\n\n## 넘어온 글/);
  assert.equal((c.match(/## 에이전트/g) ?? []).length, 1);
  assert.doesNotMatch(c, /하네스|도구|bash/);
});

test('.html 내보내기: 완결된 문서이고 표는 table로, 사용자 글의 태그는 글자로', () => {
  const e = transcriptEntries(MESSAGES, null);
  const out = exportTranscript({ id: 's_abc', title: '가격표 <정리>', profile: null, project: null }, e, { format: 'html', now: T });
  assert.equal(out.mime, 'text/html;charset=utf-8');
  assert.match(out.filename, /\.html$/);
  const c = out.content;
  assert.match(c, /^<!doctype html>\n<html lang="ko">/);
  assert.match(c, /<meta charset="utf-8">/);
  assert.match(c, /<title>가격표 &lt;정리&gt;<\/title>/);
  assert.match(c, /프로젝트: 기본 작업 공간/);
  assert.match(c, /<table[^>]*>[\s\S]*<td[^>]*>사과<\/td>/);
  assert.match(c, /고마워 &lt;script&gt;x&lt;\/script&gt;/);
  assert.doesNotMatch(c, /<script>/);
  assert.match(c, /<\/html>\n$/);
});

test('고른 범위: 메시지 번호 from ~ to만, 거꾸로 주면 바로잡고, 비면 거절한다', () => {
  const e = transcriptEntries(MESSAGES, null);
  const out = exportTranscript({ id: 's_abc', title: 't' }, e, { format: 'md', from: 4, to: 7, now: T });
  assert.equal(out.count, 2);
  assert.match(out.content, /- 범위: 메시지 4–7 \(2개\)/);
  assert.doesNotMatch(out.content, /가격표를 표로/);
  assert.match(out.content, /사과/);
  assert.equal(exportTranscript({ id: 's_abc', title: 't' }, e, { format: 'md', from: 7, to: 4, now: T }).count, 2);
  assert.throws(() => exportTranscript({ id: 's_abc', title: 't' }, e, { format: 'md', from: 5, to: 6, now: T }), /내보낼 메시지가 없습니다/);
  assert.throws(() => exportTranscript({ id: 's_abc', title: 't' }, [], { format: 'md', now: T }), /내보낼 메시지가 없습니다/);
});
