// 대화 보기 방식(기본 / 추론 보기 / 자세히)의 순수 규칙 — web/src/transcriptView.ts.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  TRANSCRIPT_VIEWS,
  TRANSCRIPT_VIEW_KEY,
  activityThinkingSummary,
  parseTranscriptView,
  readTranscriptView,
  transcriptViewRules,
  writeTranscriptView,
  type ViewStorage,
} from '../web/src/transcriptView.ts';
import type {ActivityEntry} from '../web/src/transcriptGroups.ts';

function memStorage(init: Record<string, string> = {}): ViewStorage & {map: Map<string, string>} {
  const map = new Map(Object.entries(init));
  return {map, getItem: k => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v)};
}

test('parseTranscriptView: 아는 값만 그대로, 그 밖은 normal', () => {
  for (const v of ['normal', 'thinking', 'verbose'] as const) assert.equal(parseTranscriptView(v), v);
  for (const v of [null, undefined, '', 'all', 1, 0, {}, 'Verbose']) assert.equal(parseTranscriptView(v), 'normal');
});

test('readTranscriptView / writeTranscriptView: 쓰고 읽으면 같은 값', () => {
  const s = memStorage();
  assert.equal(readTranscriptView(s), 'normal');
  writeTranscriptView('verbose', s);
  assert.equal(s.map.get(TRANSCRIPT_VIEW_KEY), 'verbose');
  assert.equal(readTranscriptView(s), 'verbose');
  writeTranscriptView('thinking', s);
  assert.equal(readTranscriptView(s), 'thinking');
});

test('readTranscriptView / writeTranscriptView: 저장소가 없거나 예외를 던져도 죽지 않는다', () => {
  assert.equal(readTranscriptView(null), 'normal');
  assert.equal(readTranscriptView(undefined), 'normal');
  assert.doesNotThrow(() => writeTranscriptView('verbose', null));
  const broken: ViewStorage = {
    getItem: () => {
      throw new Error('denied');
    },
    setItem: () => {
      throw new Error('quota');
    },
  };
  assert.equal(readTranscriptView(broken), 'normal');
  assert.doesNotThrow(() => writeTranscriptView('thinking', broken));
});

test('readTranscriptView: 깨진 값은 normal', () => {
  assert.equal(readTranscriptView(memStorage({[TRANSCRIPT_VIEW_KEY]: 'all'})), 'normal');
  assert.equal(readTranscriptView(memStorage({[TRANSCRIPT_VIEW_KEY]: ''})), 'normal');
});

test('transcriptViewRules: 세 방식의 표시 규칙', () => {
  assert.deepEqual(transcriptViewRules('normal'), {activityOpen: false, toolOpen: false, thinkingOpen: false, showThinkingSummary: false});
  assert.deepEqual(transcriptViewRules('thinking'), {activityOpen: false, toolOpen: false, thinkingOpen: true, showThinkingSummary: true});
  assert.deepEqual(transcriptViewRules('verbose'), {activityOpen: true, toolOpen: true, thinkingOpen: true, showThinkingSummary: false});
});

test('activityThinkingSummary: 추론이 없으면 null, 있으면 마지막 추론을 공백 정리해', () => {
  const tool: ActivityEntry = {kind: 'tool_use', key: 't1', use: {name: 'Read'}, result: undefined};
  assert.equal(activityThinkingSummary([]), null);
  assert.equal(activityThinkingSummary([tool]), null);
  assert.equal(activityThinkingSummary([tool, {kind: 'thinking', key: 'h0', text: '  \n '}]), null);
  assert.equal(
    activityThinkingSummary([
      {kind: 'thinking', key: 'h1', text: '처음 생각'},
      tool,
      {kind: 'thinking', key: 'h2', text: '  파일을\n\n  읽어 보고\t고친다  '},
    ]),
    '파일을 읽어 보고 고친다',
  );
  assert.equal(activityThinkingSummary([{kind: 'thinking', key: 'h1', text: '하나뿐인 추론'}, tool]), '하나뿐인 추론');
});

test('TRANSCRIPT_VIEWS: 세 항목 모두 이름과 설명이 있다', () => {
  assert.deepEqual(
    TRANSCRIPT_VIEWS.map(v => v.value),
    ['normal', 'thinking', 'verbose'],
  );
  for (const v of TRANSCRIPT_VIEWS) {
    assert.ok(v.label.trim().length > 0);
    assert.ok(v.description.trim().length > 0);
  }
  assert.equal(TRANSCRIPT_VIEW_KEY, 'iris.transcriptView');
});
