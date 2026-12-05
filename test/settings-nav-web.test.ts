// 화면 1/3(작업 t_fxebbvjz): 구성 · 기록을 사이드바에서 빼고 톱니 단추의 메뉴 → 모달로 모은 것의 주소 로직(web/src/settingsNav.ts).
// 순수 함수만 본다(브라우저 · 서버를 띄우지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { SETTINGS_GROUPS, closeTarget, resolveSettings, settingsLabel, settingsPath } from '../web/src/settingsNav.ts';

const OLD = ['projects', 'profiles', 'connections', 'accounts', 'skills', 'mcp', 'lessons', 'schedules', 'discord', 'mailbox', 'usage', 'events', 'system'];

test('설정 메뉴는 세 묶음이고 항목 이름 · 순서가 지시서와 같다', () => {
  assert.deepEqual(
    SETTINGS_GROUPS.map(g => [g.title, g.items.map(i => i.label)]),
    [
      ['AI', ['AI 계정', '프로필', '스킬', '외부 도구', '학습']],
      ['연결', ['프로젝트', '연결 계정', 'Discord', '비서 우편함', '예약 실행']],
      ['기록 · 시스템', ['기능 사용', '활동 기록', '시스템']],
    ],
  );
  assert.deepEqual(SETTINGS_GROUPS.flatMap(g => g.items.map(i => i.id)).sort(), [...OLD].sort());
  assert.equal(settingsLabel('mcp'), '외부 도구');
});

test('옛 주소 13개는 모두 그 항목의 모달을 연 새 주소로 옮겨진다', () => {
  for (const id of OLD) {
    assert.deepEqual(resolveSettings([id]), { item: id, redirect: `settings/${id}` }, id);
    assert.deepEqual(resolveSettings([id, 'extra']), { item: id, redirect: `settings/${id}` }, id);
    assert.deepEqual(resolveSettings(['settings', id]), { item: id, redirect: null }, id);
    assert.equal(settingsPath(id), `settings/${id}`);
  }
});

test('운영 화면 주소는 건드리지 않는다', () => {
  for (const r of [[], ['chat'], ['chat', 's_1'], ['board', 'a,b'], ['todos'], ['calendar', 'week', '2026-12-05'], ['mail', 'm1'], ['tasks', 't_1'], ['inbox']]) {
    assert.deepEqual(resolveSettings(r), { item: null, redirect: null }, r.join('/'));
  }
});

test('항목이 없거나 모르는 설정 주소는 첫 항목(AI 계정)으로 옮긴다', () => {
  assert.deepEqual(resolveSettings(['settings']), { item: 'accounts', redirect: 'settings/accounts' });
  assert.deepEqual(resolveSettings(['settings', 'nope']), { item: 'accounts', redirect: 'settings/accounts' });
});

test('닫기: 앱 안의 화면에서 열었으면 뒤로 가기, 아니면(새로 고침 전 기록이 없거나 주소로 바로 옴) 뒤 화면 주소로 바꾼다', () => {
  assert.deepEqual(closeTarget({ fromPage: true }, 'chat/s_1'), { back: true });
  assert.deepEqual(closeTarget({ fromPage: false }, 'chat/s_1'), { replace: 'chat/s_1' });
  assert.deepEqual(closeTarget(null, ''), { replace: 'chat' });
  assert.deepEqual(closeTarget(undefined, 'settings/profiles'), { replace: 'chat' });
  assert.deepEqual(closeTarget({ fromPage: false }, 'profiles'), { replace: 'chat' });
});

test('화면 코드에 옛 주소로 보내는 링크 · 이동이 남아 있지 않다', () => {
  const dir = join(import.meta.dirname, '..', 'web', 'src');
  const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter(f => /\.tsx?$/.test(f));
  const old = new RegExp(`(#/|go\\(['\`])(${OLD.join('|')})\\b`);
  const hits: string[] = [];
  for (const f of files) {
    readFileSync(join(dir, f), 'utf8').split('\n').forEach((line, i) => {
      if (old.test(line)) hits.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(hits, []);
});
