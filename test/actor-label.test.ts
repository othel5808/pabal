// 웹 확인함 · 작업 화면의 처리자 표시(web/src/actors.ts). 화면 없이 순수 모듈만 시험한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolverView, eventActorText, decisionView, actorText } from '../web/src/actors.ts';

test('resolverView: 서버 필드가 없으면 actor에서 처리자를 만든다', () => {
  assert.deepEqual(resolverView({ resolved_by: 'user:web' }), { resolver: 'user', label: '사용자(웹)' });
  assert.deepEqual(resolverView({ resolved_by: 'user:cli' }), { resolver: 'user', label: '사용자(CLI)' });
  assert.deepEqual(resolverView({ resolved_by: 'user:discord:1' }), { resolver: 'user', label: '사용자(Discord)' });
  assert.deepEqual(resolverView({ resolved_by: 'ext-agent:cli' }), { resolver: 'agent', label: '에이전트' });
  assert.deepEqual(resolverView({ resolved_by: 'operator:cli' }), { resolver: 'agent', label: '에이전트' });
  assert.deepEqual(resolverView({ resolved_by: 'supervisor:sup' }), { resolver: 'other', label: 'supervisor:sup' });
  assert.deepEqual(resolverView({ resolved_by: 'engine' }), { resolver: 'other', label: 'engine' });
  assert.deepEqual(resolverView({ resolved_by: 'ext-agent:cli', relayed_words: '그대로 해' }), { resolver: 'relay', label: '에이전트(사용자 말 옮김: "그대로 해")' });
  assert.equal(resolverView({ resolved_by: null }), null);
  // 정해진 웹 · CLI · Discord 꼴이 아닌 user: actor(iris demo의 user:demo 등)는 사용자로 짐작하지 않고 원문 그대로.
  assert.deepEqual(resolverView({ resolved_by: 'user:demo' }), { resolver: 'other', label: 'user:demo' });
  assert.deepEqual(resolverView({ resolved_by: 'user:' }), { resolver: 'other', label: 'user:' });
});

test('resolverView: 서버가 준 resolver · resolver_label을 먼저 쓴다', () => {
  assert.deepEqual(resolverView({ resolved_by: 'ext-agent:cli', resolver: 'relay', resolver_label: '에이전트(사용자 말 옮김: "가")' }), { resolver: 'relay', label: '에이전트(사용자 말 옮김: "가")' });
  // 라벨만 있으면 종류는 actor에서 짐작한다.
  assert.deepEqual(resolverView({ resolved_by: 'user:cli', resolver_label: '사용자(CLI)' }), { resolver: 'user', label: '사용자(CLI)' });
  // 처리된 요청에서는 서버가 준 resolver_label이 먼저다(user:demo도 서버가 "사용자"로 주면 그대로). 서버 필드가 없을 때만 원문 그대로.
  assert.deepEqual(resolverView({ resolved_by: 'user:demo', resolver: 'user', resolver_label: '사용자' }), { resolver: 'user', label: '사용자' });
});

test('eventActorText: 기록 탭의 누가 글', () => {
  assert.equal(eventActorText({ actor: 'user:web' }), '사용자(웹)');
  assert.equal(eventActorText({ actor: 'user:cli', data: {} }), '사용자(CLI)');
  assert.equal(eventActorText({ actor: 'user:discord:1' }), '사용자(Discord)');
  assert.equal(eventActorText({ actor: 'ext-agent:cli' }), '에이전트');
  assert.equal(eventActorText({ actor: 'operator:cli' }), '에이전트');
  assert.equal(eventActorText({ actor: 'supervisor:sup' }), 'supervisor:sup');
  assert.equal(eventActorText({ actor: 'engine' }), 'engine');
  assert.equal(eventActorText({ actor: 'user:demo' }), 'user:demo');
  assert.equal(eventActorText({ type: 'inbox.resolved', actor: 'user:demo', data: { by: 'user' } }), 'user:demo');
  assert.equal(eventActorText({ type: 'inbox.resolved', actor: 'ext-agent:cli', data: { by: 'relay', relayed_words: '말' } }), '에이전트(사용자 말 옮김)');
  assert.equal(eventActorText({ type: 'inbox.resolved', actor: 'ext-agent:cli', data: { by: 'agent' } }), '에이전트');
  // 다른 이벤트의 data.by는 보지 않는다.
  assert.equal(eventActorText({ type: 'task.updated', actor: 'user:cli', data: { by: 'relay' } }), '사용자(CLI)');
});

test('decisionView: 다음 실행 묶음의 옮긴 말을 가른다', () => {
  assert.deepEqual(decisionView('그대로 진행'), { relayed: false, text: '그대로 진행' });
  assert.deepEqual(decisionView('사용자 결정(에이전트가 옮김): "그대로"'), { relayed: true, text: '"그대로"' });
});

test('actorText: 작업 개요 "만든 이" 글', () => {
  assert.equal(actorText('user:cli'), '사용자(CLI)');
  assert.equal(actorText('user:web'), '사용자(웹)');
  assert.equal(actorText('ext-agent:cli'), '에이전트');
  assert.equal(actorText('schedule:주간'), 'schedule:주간');
  assert.equal(actorText('demo'), 'demo');
  assert.equal(actorText(null), '-');
  assert.equal(actorText(undefined), '-');
  assert.equal(actorText(''), '-');
});
