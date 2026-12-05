// 대화 기록의 잇단 도구 호출 · 추론 묶기(web/src/transcriptGroups.ts). 화면 없이 순수 함수만 시험한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bashNeedsBody, buildTranscriptItems, thinkingPreview, toolCallHead, toolCategory, type TranscriptItem } from '../web/src/transcriptGroups.ts';

type Row = Record<string, any>;
let seq = 0;
const msg = (role: string, content: Row[], extra: Row = {}): Row => ({ id: ++seq, role, content, created_at: seq, ...extra });
const use = (id: string, name: string, input: Row = {}): Row => ({ type: 'tool_use', id, name, input });
const res = (id: string, content = 'ok', isError = false): Row => ({ type: 'tool_result', tool_use_id: id, content, ...(isError ? { is_error: true } : {}) });
const text = (t: string): Row => ({ type: 'text', text: t });
const think = (t: string): Row => ({ type: 'thinking', thinking: t });

const resultsOf = (messages: Row[]): Map<string, Row> => {
  const map = new Map<string, Row>();
  for (const m of messages) for (const b of m.content as Row[]) if (b.type === 'tool_result') map.set(b.tool_use_id, b);
  return map;
};
const build = (messages: Row[], opts: { sessionStatus?: string; carry?: Row | null } = {}): TranscriptItem[] => buildTranscriptItems(messages, resultsOf(messages), opts);
const kinds = (items: TranscriptItem[]): string[] => items.map((i) => i.kind);

test('메시지를 넘어 묶기: tool_use → tool_result → tool_use → tool_result → 글은 [activity(2), text]', () => {
  const ms = [msg('user', [text('해 줘')]), msg('assistant', [use('a', 'read_file', { path: 'x.ts' })]), msg('user', [res('a')]), msg('assistant', [use('b', 'bash', { command: 'ls' })]), msg('user', [res('b')]), msg('assistant', [text('끝')])];
  const items = build(ms);
  assert.deepEqual(kinds(items), ['message', 'activity', 'text']);
  const a = items[1]!;
  assert.ok(a.kind === 'activity');
  assert.equal(a.toolCount, 2);
  assert.equal(a.status, 'done');
  assert.equal(a.summary, '도구 2번 — 읽기 1 · 명령 1');
  assert.deepEqual(a.entries.map((e) => (e.kind === 'tool_use' ? e.use.id : e.kind)), ['a', 'b']);
  assert.equal(a.entries[0]!.kind === 'tool_use' && a.entries[0]!.result?.content, 'ok');
});

test('경계에서 끊기: 사람 말 · 연 이미지 · setting · handover · summary · split_nudge · [하네스] · 글 · media · refusal', () => {
  const two = (mid: Row[]) => {
    const ms = [msg('assistant', [use('p1', 'bash', { command: 'a' })]), msg('user', [res('p1')]), ...mid, msg('assistant', [use('p2', 'bash', { command: 'b' })]), msg('user', [res('p2')])];
    return build(ms).filter((i) => i.kind === 'tool' || i.kind === 'activity');
  };
  const cases: [string, Row[]][] = [
    ['사람 말풍선', [msg('user', [text('잠깐')])]],
    ['에이전트가 연 이미지', [msg('user', [res('zz'), { type: 'image', path: '/a/b.png' }])]],
    ['setting', [msg('user', [text('')], { kind: 'setting', meta: {} })]],
    ['handover', [msg('user', [text('발췌')], { kind: 'handover', meta: {} })]],
    ['summary', [msg('user', [text('요약')], { kind: 'summary', meta: { replaced: 3 } })]],
    ['split_nudge', [msg('user', [text('나눠라')], { meta: { split_nudge: 40 } })]],
    ['[하네스]', [msg('user', [text('[하네스] 알림')])]],
    ['assistant 글', [msg('assistant', [text('중간 말')])]],
    ['media', [msg('assistant', [use('m', 'bash', { command: 'shot' })], { media: [{ path: 'a.png' }] }), msg('user', [res('m')])]],
    ['refusal', [msg('assistant', [], { meta: { stop: 'refusal' } })]],
  ];
  for (const [name, mid] of cases) {
    const groups = two(mid);
    assert.ok(groups.length >= 2, `${name}: 묶음이 끊겨야 한다 (${groups.map((g) => g.kind).join(',')})`);
  }
  // media · refusal은 assistant_tail로 메시지 끝에 따로 나온다.
  const t = build([msg('assistant', [use('q', 'bash', { command: 'shot' })], { media: [{ path: 'a.png' }] }), msg('user', [res('q')]), msg('assistant', [use('r', 'bash')])]);
  assert.deepEqual(kinds(t), ['tool', 'assistant_tail', 'tool']);
});

test('도구 1개 + 추론 없음: 겉묶음 없이 tool 1건', () => {
  const items = build([msg('assistant', [use('a', 'Read', { file_path: '/x/y.ts' })]), msg('user', [res('a')]), msg('assistant', [text('봤다')])]);
  assert.deepEqual(kinds(items), ['tool', 'text']);
  const t = items[0]!;
  assert.ok(t.kind === 'tool');
  assert.equal(t.use.id, 'a');
  assert.equal(t.result?.content, 'ok');
});

test('단독 추론: [thinking, text]는 [thinking(1), text], 전문 유지 · 공백 추론 무시', () => {
  const long = '가'.repeat(900);
  const items = build([msg('assistant', [think(long), think('   \n '), text('답')])]);
  assert.deepEqual(kinds(items), ['thinking', 'text']);
  const th = items[0]!;
  assert.ok(th.kind === 'thinking');
  assert.deepEqual(th.blocks, [long]);
  assert.equal(th.blocks[0]!.length, 900);
  const only = build([msg('assistant', [think('   ')])]);
  assert.deepEqual(kinds(only), []);
});

test('도구와 추론 섞임: 순서 유지, 마지막 글에 copySource', () => {
  const ms = [msg('assistant', [think('먼저 본다'), use('a', 'Grep', { pattern: 'foo' })]), msg('user', [res('a')]), msg('assistant', [think('고친다'), use('b', 'Edit', { file_path: 'a.ts' }), text('고쳤다')])];
  const items = build(ms);
  assert.deepEqual(kinds(items), ['activity', 'text']);
  const a = items[0]!;
  assert.ok(a.kind === 'activity');
  assert.equal(a.toolCount, 2);
  assert.equal(a.thinkingCount, 2);
  assert.deepEqual(a.entries.map((e) => (e.kind === 'tool_use' ? `t:${e.use.id}` : `h:${e.text}`)), ['h:먼저 본다', 't:a', 'h:고친다', 't:b']);
  assert.equal(a.summary, '도구 2번 · 추론 2 — 읽기 1 · 수정 1');
  const t = items[1]!;
  assert.ok(t.kind === 'text');
  assert.equal(t.text, '고쳤다');
  assert.equal(t.copySource, '고쳤다');
});

test('답 복사 원문 유지: [text1, tool_use, text2]의 copySource는 text1\\n\\ntext2, [text1, tool_use] + [tool_use]는 text1에 붙고 두 도구가 묶인다', () => {
  const a = build([msg('assistant', [text('하나'), use('a', 'bash', { command: 'x' }), text('둘')]), msg('user', [res('a')])]);
  assert.deepEqual(kinds(a), ['text', 'tool', 'text']);
  assert.ok(a[0]!.kind === 'text' && a[0]!.copySource === undefined);
  assert.ok(a[2]!.kind === 'text');
  assert.equal(a[2]!.copySource, '하나\n\n둘');

  const b = build([msg('assistant', [text('하나'), use('a', 'bash', { command: 'x' })]), msg('user', [res('a')]), msg('assistant', [use('b', 'bash', { command: 'y' })]), msg('user', [res('b')])]);
  assert.deepEqual(kinds(b), ['text', 'activity']);
  assert.ok(b[0]!.kind === 'text');
  assert.equal(b[0]!.copySource, '하나');
  assert.ok(b[1]!.kind === 'activity' && b[1]!.toolCount === 2);
});

test('toolCategory: 네 실행기의 도구 이름을 다섯 갈래로', () => {
  const expect: [string, string][] = [
    ['read_file', '읽기'], ['Read', '읽기'], ['Grep', '읽기'], ['Glob', '읽기'], ['list_files', '읽기'], ['search', '읽기'], ['view_image', '읽기'], ['recall', '읽기'], ['load_skill', '읽기'], ['LS', '읽기'], ['NotebookRead', '읽기'], ['view_file', '읽기'], ['view_file_outline', '읽기'], ['find_by_name', '읽기'], ['grep_search', '읽기'], ['list_dir', '읽기'],
    ['write_file', '수정'], ['edit_file', '수정'], ['Write', '수정'], ['Edit', '수정'], ['MultiEdit', '수정'], ['NotebookEdit', '수정'], ['write_to_file', '수정'], ['replace_file_content', '수정'], ['multi_replace_file_content', '수정'],
    ['bash', '명령'], ['Bash', '명령'], ['process', '명령'], ['run_command', '명령'],
    ['web_fetch', '웹'], ['web_search', '웹'], ['WebFetch', '웹'], ['WebSearch', '웹'], ['read_url_content', '웹'], ['search_web', '웹'],
    ['delegate', '기타'], ['Agent', '기타'], ['mcp__iris__inbox', '기타'], ['', '기타'],
  ];
  for (const [name, cat] of expect) assert.equal(toolCategory(name), cat, name);
});

test('toolCallHead: 네 실행기의 입력 모양', () => {
  assert.equal(toolCallHead({ name: 'bash', input: { command: 'npm  test\n--x' } }), '$ npm test --x');
  assert.equal(toolCallHead({ name: 'Bash', input: { command: 'ls' } }), '$ ls');
  assert.equal(toolCallHead({ name: 'Read', input: { file_path: '/a/b.ts' } }), 'Read /a/b.ts');
  assert.equal(toolCallHead({ name: 'read_file', input: { path: 'b.ts' } }), 'read_file b.ts');
  assert.equal(toolCallHead({ name: 'view_file', input: { AbsolutePath: '/c.ts' } }), 'view_file /c.ts');
  assert.equal(toolCallHead({ name: 'write_to_file', input: { TargetFile: '/d.ts' } }), 'write_to_file /d.ts');
  assert.equal(toolCallHead({ name: 'list_dir', input: { Path: '/e' } }), 'list_dir /e');
  assert.equal(toolCallHead({ name: 'Grep', input: { pattern: 'foo' } }), 'Grep foo');
  assert.equal(toolCallHead({ name: 'WebSearch', input: { query: '날씨' } }), 'WebSearch 날씨');
  assert.equal(toolCallHead({ name: 'web_fetch', input: { url: 'https://example.test' } }), 'web_fetch https://example.test');
  assert.equal(toolCallHead({ name: 'delegate', input: { title: '조사' } }), 'delegate 조사');
  assert.equal(toolCallHead({ name: 'load_skill', input: { name: 'pdf' } }), 'load_skill pdf');
  assert.equal(toolCallHead({ name: 'edit_file', input: { changes: [{ kind: 'update', path: 'a.ts' }, { kind: 'add', path: 'b.ts' }] } }), 'edit_file update a.ts, add b.ts');
  assert.equal(toolCallHead({ name: 'todo', input: {} }), 'todo');
  assert.equal(toolCallHead({ name: 'bash', input: { command: 'x'.repeat(300) } }).length, 160);
});

test('thinkingPreview: 공백을 한 줄로, 앞 max자와 …', () => {
  assert.equal(thinkingPreview('  가\n\n나   다 '), '가 나 다');
  assert.equal(thinkingPreview('abcdef', 3), 'abc…');
  assert.equal(thinkingPreview('a'.repeat(120)), 'a'.repeat(120));
  assert.equal(thinkingPreview('a'.repeat(121)), `${'a'.repeat(120)}…`);
});

test('요약 줄 · 상태: 실패 포함', () => {
  const ms = [
    msg('assistant', [use('1', 'read_file', { path: 'a' }), use('2', 'Read', { file_path: 'b' }), use('3', 'Grep', { pattern: 'c' }), use('4', 'Glob', { pattern: 'd' })]),
    msg('user', [res('1'), res('2'), res('3'), res('4')]),
    msg('assistant', [use('5', 'bash', { command: 'x' })]),
    msg('user', [res('5', 'boom', true)]),
    msg('assistant', [use('6', 'Bash', { command: 'y' }), use('7', 'delegate', { title: 'z' })]),
    msg('user', [res('6'), res('7')]),
  ];
  const [a] = build(ms);
  assert.ok(a!.kind === 'activity');
  assert.equal(a.status, 'error');
  assert.equal(a.errorCount, 1);
  assert.equal(a.pendingTool, null);
  assert.equal(a.summary, '도구 7번 (실패 1) — 읽기 4 · 명령 2 · 기타 1');
});

test('요약 줄 · 상태: 실행 중 · 승인 대기 · 결과 없음', () => {
  const ms = [msg('assistant', [use('a', 'Read', { file_path: 'x.ts' })]), msg('user', [res('a')]), msg('assistant', [use('b', 'Bash', { command: 'npm test' })])];
  const [r] = build(ms, { sessionStatus: 'running' });
  assert.ok(r!.kind === 'activity');
  assert.equal(r.status, 'running');
  assert.equal(r.pendingTool, '$ npm test');
  assert.equal(r.summary, '실행 중 (2번째) — $ npm test');
  const [w] = build(ms, { sessionStatus: 'waiting_approval' });
  assert.ok(w!.kind === 'activity');
  assert.equal(w.status, 'waiting_approval');
  assert.equal(w.summary, '승인 대기 (2번째) — $ npm test');
  const [p] = build(ms, { sessionStatus: 'idle' });
  assert.ok(p!.kind === 'activity');
  assert.equal(p.status, 'pending');
  assert.equal(p.summary, '도구 2번 — 읽기 1 · 명령 1');
  // 추론 + 도구 1개가 도는 중이면 (N번째)를 붙이지 않는다.
  const [one] = build([msg('assistant', [think('본다'), use('c', 'Bash', { command: 'ls' })])], { sessionStatus: 'running' });
  assert.ok(one!.kind === 'activity');
  assert.equal(one.summary, '실행 중 — $ ls');
});

test('도는 중 묶음 뒤에 호출이 늘어나도 key가 그대로다', () => {
  const base = [msg('user', [text('시작')]), msg('assistant', [use('a', 'bash', { command: '1' })]), msg('user', [res('a')]), msg('assistant', [use('b', 'bash', { command: '2' })])];
  const k1 = build(base, { sessionStatus: 'running' })[1]!.key;
  const more = [...base, msg('user', [res('b')]), msg('assistant', [use('c', 'bash', { command: '3' })])];
  const after = build(more, { sessionStatus: 'running' });
  assert.equal(after.length, 2);
  assert.equal(after[1]!.key, k1);
  assert.ok(after[1]!.kind === 'activity' && after[1]!.toolCount === 3);
});

test('단독 추론 여러 건은 한 묶음', () => {
  const items = build([msg('assistant', [think('하나')]), msg('assistant', [think('둘'), text('답')])]);
  assert.deepEqual(kinds(items), ['thinking', 'text']);
  assert.ok(items[0]!.kind === 'thinking');
  assert.deepEqual(items[0]!.blocks, ['하나', '둘']);
});

test('bash 명령 원문: 짧은 한 줄이라도 펼친 본문에 보인다(좁은 화면에서 제목 줄이 잘려도 잃지 않게)', () => {
  assert.equal(bashNeedsBody({ name: 'bash', input: { command: 'ls' } }), true);
  assert.equal(bashNeedsBody({ name: 'Bash', input: { command: 'x'.repeat(120) } }), true);
  assert.equal(bashNeedsBody({ name: 'bash', input: { command: 'a\nb' } }), true);
  assert.equal(bashNeedsBody({ name: 'bash', input: { command: '' } }), false);
  assert.equal(bashNeedsBody({ name: 'bash', input: {} }), false);
  assert.equal(bashNeedsBody({ name: 'Read', input: { command: 'ls' } }), false);
});

test('요약 줄 · 상태: 실패 뒤 다음 도구가 실행 중 · 승인 대기여도 접힌 줄에 실패가 보인다', () => {
  const ms = [msg('assistant', [use('a', 'Bash', { command: 'make' })]), msg('user', [res('a', 'boom', true)]), msg('assistant', [use('b', 'Bash', { command: 'npm test' })])];
  const [r] = build(ms, { sessionStatus: 'running' });
  assert.ok(r!.kind === 'activity');
  assert.equal(r.status, 'running');
  assert.equal(r.errorCount, 1);
  assert.equal(r.summary, '실행 중 (2번째 · 실패 1) — $ npm test');
  const [w] = build(ms, { sessionStatus: 'waiting_approval' });
  assert.ok(w!.kind === 'activity');
  assert.equal(w.status, 'waiting_approval');
  assert.equal(w.summary, '승인 대기 (2번째 · 실패 1) — $ npm test');
  const [p] = build(ms, { sessionStatus: 'idle' });
  assert.ok(p!.kind === 'activity');
  assert.equal(p.status, 'error');
  assert.equal(p.summary, '도구 2번 (실패 1) — 명령 2');
});

// ── 한 번에 보낸 것의 경계(주고받음 · 차례) ──

import { groupExchanges, shortFileName } from '../web/src/transcriptGroups.ts';

const shape = (messages: Row[], opts: { sessionStatus?: string; carry?: Row | null } = {}) =>
  groupExchanges(build(messages, opts)).map((ex) => ex.turns.map((t) => `${t.sender ?? '-'}:${t.items.map((i) => i.kind).join('+')}`));

test('주고받음: 사용자 요청 하나와 그 답 전체(글 · 도구 · 미디어)가 한 덩어리, 답은 한 차례로 묶인다', () => {
  const ms = [
    msg('user', [text('해 줘')]),
    msg('assistant', [think('찾자'), use('a', 'Read', { file_path: 'x' }), use('b', 'Grep', { pattern: 'y' })]),
    msg('user', [res('a'), res('b')]),
    msg('assistant', [text('찾았다'), use('c', 'Edit', { file_path: 'x' })]),
    msg('user', [res('c')]),
    msg('assistant', [text('끝')], { media: [{ rel: 'a.png' }] }),
    msg('user', [text('하나 더')]),
    msg('assistant', [text('네')]),
    msg('assistant', [text('덧붙임')]),
  ];
  assert.deepEqual(shape(ms), [
    ['user:message', 'agent:activity+text+tool+text+assistant_tail'],
    ['user:message', 'agent:text+text'],
  ]);
  const ex = groupExchanges(build(ms));
  // 차례 머리에 쓸 시각: 그 차례의 첫 메시지 시각.
  assert.equal(ex[0]!.turns[0]!.at, ms[0]!.created_at);
  assert.equal(ex[0]!.turns[1]!.at, ms[1]!.created_at);
  assert.equal(ex[1]!.turns[1]!.at, ms[7]!.created_at);
  // 열쇠는 첫 항목에서 와서, 뒤에 조각이 붙어도 바뀌지 않는다(접기 상태가 유지된다).
  const more = groupExchanges(build([...ms, msg('assistant', [use('z', 'bash', { command: 'ls' })])]));
  assert.deepEqual(more.map((e) => e.key), ex.map((e) => e.key));
  assert.deepEqual(more.flatMap((e) => e.turns.map((t) => t.key)), ex.flatMap((e) => e.turns.map((t) => t.key)));
});

test('주고받음: 사용자가 이어 보낸 말은 저마다 새 덩어리, 넘어온 요청도 새 덩어리(보낸 이는 relay)', () => {
  const ms = [msg('user', [text('하나')]), msg('user', [text('둘')], { meta: { steer: true } }), msg('assistant', [text('답')]), msg('user', [text('【넘긴 일의 보고】 끝남')]), msg('assistant', [text('확인')])];
  assert.deepEqual(shape(ms), [['user:message'], ['user:message', 'agent:text'], ['relay:message', 'agent:text']]);
});

test('주고받음: 사람의 말이 아닌 줄(설정 기록 · 하네스 알림 · 요약)은 덩어리를 새로 열지 않고, 답 가운데 오면 답을 끊지 않는다', () => {
  const ms = [
    msg('user', [text('')], { kind: 'setting', meta: {} }),
    msg('user', [text('해 줘')]),
    msg('user', [text('[하네스] 알림')]),
    msg('assistant', [text('하는 중')]),
    msg('user', [text('나눠라')], { meta: { split_nudge: 40 } }),
    msg('assistant', [text('끝')]),
    msg('user', [res('zz'), { type: 'image', path: '/a/b.png' }]),
  ];
  assert.deepEqual(shape(ms), [['-:message'], ['user:message', '-:message', 'agent:text+message+text+message']]);
});

test('주고받음: 답으로 시작하는 대화도 묶인다 · 빈 대화는 빈 목록', () => {
  assert.deepEqual(shape([msg('assistant', [text('먼저 말함')])]), [['agent:text']]);
  assert.deepEqual(shape([]), []);
});

test('shortFileName: 긴 파일 이름은 가운데를 줄이고 확장자를 남긴다 · 짧으면 그대로', () => {
  assert.equal(shortFileName('보고서.pdf'), '보고서.pdf');
  const long = `${'아주-긴-이름-'.repeat(20)}끝.pdf`;
  const s = shortFileName(long, 40);
  assert.ok(s.length <= 40, `${s.length}자`);
  assert.ok(s.startsWith('아주-긴-이름-') && s.endsWith('끝.pdf') && s.includes('…'), s);
  assert.equal(shortFileName('a'.repeat(100), 40).length, 40);
});

test('주고받음: 글 없이 이미지 · 문서만 보낸 사용자 요청도 새 사용자 덩어리다 · 에이전트가 도구로 연 이미지(도구 결과와 함께 온다)는 답에 낀다', () => {
  const img = { type: 'image', path: '/u/a.png', media_type: 'image/png', name: 'a.png' };
  const doc = { file: 'r.pdf', name: 'r.pdf', kind: 'document', media_type: 'application/pdf', bytes: 10 };
  // 사용자가 글 없이 이미지만 보냄(글 블록은 비어 있다).
  assert.deepEqual(shape([msg('user', [text('첫 요청')]), msg('assistant', [text('답')]), msg('user', [text(''), img]), msg('assistant', [text('봤다')])]), [
    ['user:message', 'agent:text'],
    ['user:message', 'agent:text'],
  ]);
  // 사용자가 글 없이 문서만 보냄(글에는 하네스가 붙인 첨부 설명만 있다).
  const note = '\n\n<첨부 파일>\n사용자가 이 요청에 붙인 파일이다.\n- r.pdf (문서, 10 B; 도구로 연다): /u/r.pdf\n</첨부 파일>';
  const filesOnly = [msg('user', [text('첫 요청')]), msg('assistant', [text('답')]), msg('user', [text(note)], { meta: { files: [doc] } }), msg('assistant', [text('읽었다')])];
  assert.deepEqual(shape(filesOnly), [
    ['user:message', 'agent:text'],
    ['user:message', 'agent:text'],
  ]);
  const item = build(filesOnly)[2]!;
  assert.ok(item.kind === 'message' && item.sender === 'user');
  // 에이전트가 도구로 연 이미지: 도구 결과와 같은 메시지에 실린다 — 새 덩어리를 열지 않는다.
  const opened = [msg('user', [text('화면 봐 줘')]), msg('assistant', [use('v', 'view_image', { path: 'a.png' })]), msg('user', [res('v'), img]), msg('assistant', [text('봤다')])];
  assert.deepEqual(shape(opened), [['user:message', 'agent:tool+message+text']]);
  const o = build(opened)[2]!;
  assert.ok(o.kind === 'message' && o.sender === 'agent');
});
