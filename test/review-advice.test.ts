// 앞 단계 독립 리뷰의 권고(막지 않는 지적)를 고친 것의 회귀 시험(작업 t_emqsj53k).
// 이 컴퓨터 밖으로 접속하지 않는다. 비밀값 · 주소 · 아이디는 모두 지어낸 것이다. 실제 키체인은 건드리지 않는다(가짜 security 스크립트).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmp, world } from './helpers.ts';
import { openDb } from '../src/core/db.ts';
import { keychainRead } from '../src/agent/tools.ts';
import { ensureShims, workerEnv } from '../src/engine/guard.ts';
import { sh } from '../src/engine/exec.ts';
import { addConnection, setConnectionSecret, updateConnection } from '../src/connect/accounts.ts';
import { FakeCalendarServer, registerFakeServer } from '../src/connect/fake.ts';
import { listOccurrences, syncConnection } from '../src/connect/calendar.ts';
import { createCalendarEvent } from '../src/connect/calendar-write.ts';
import { parseIcs } from '../src/connect/ical.ts';
import { patchIcs } from '../src/connect/icalwrite.ts';
import { CalDavAdapter } from '../src/connect/caldav.ts';
import { FakeCalDavServer } from './fake-caldav.ts';
import { FileSecretStore, KeychainSecretStore, MemorySecretStore } from '../src/connect/secrets.ts';
import { createDraft } from '../src/connect/mail-drafts.ts';
import { smtpSender, SendError } from '../src/connect/smtp.ts';
import { approvalAnswer, approvalPrompt } from '../src/cli/chat.ts';
import { spawnSync } from 'node:child_process';
import { PRESETS } from '../src/connect/accounts.ts';
import { addTodo, listTodos } from '../src/core/todos.ts';
import { userTodoOp } from '../src/agent/harness-ops.ts';
import { FEATURE_OF } from '../src/agent/toolset.ts';

function home() {
  const dir = tmp('advice');
  const db = openDb(dir);
  const store = new MemorySecretStore();
  return { db, dir, store, done: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

// ───────────────────────── ① 키체인 읽기 판정 ─────────────────────────

test('키체인 판정: 붙여 쓴 리다이렉션(-i<파일)과 값을 붙인 프롬프트(-p1), 묶은 옵션(-qi)도 대화형으로 막는다', () => {
  for (const c of ['security -i<cmds.txt', 'security -p1', 'security -qp x', 'security -qi', 'security -i>out.txt', "security -p'> '", 'security -v -p"$"'])
    assert.ok(keychainRead(c), c);
  // -l(누수 검사, 값을 받지 않는 옵션) 뒤의 하위 명령도 본다.
  assert.ok(keychainRead('security -l find-generic-password -s iris.connect -w'));
  // 무관한 것은 그대로.
  for (const c of ['security -h', 'security -q list-keychains', 'security -l help']) assert.equal(keychainRead(c), null, c);
});

test('작업자 대리 security: -l 뒤의 키체인 읽기도 막고, Claude Code 로그인 읽기 예외는 그대로 지나간다', async () => {
  const w = world();
  try {
    ensureShims(w.db.home);
    const env = workerEnv(w.db.home, w.repo);
    for (const c of ['security -l find-generic-password -s iris.connect -w', 'security -i<\/dev/null', 'security -p1 <\/dev/null']) {
      const r = await sh(c, { cwd: w.repo, env });
      assert.equal(r.code, 97, `${c}: ${r.output}`);
    }
    if (process.platform === 'darwin') {
      const r = await sh('security find-generic-password -a nobody-iris-test -w -s "Claude Code-credentials-iris-test" >/dev/null 2>&1; echo "code=$?"', { cwd: w.repo, env });
      assert.doesNotMatch(r.output, /code=97/, 'Claude Code CLI의 로그인 읽기는 막지 않는다');
    }
  } finally {
    w.cleanup();
  }
});

// ───────────────────────── ① 키체인 저장 실패 때 기존 값 지키기 ─────────────────────────

test('키체인 저장: security -i가 오류를 내고 종료 코드 0으로 끝나도 기존의 유효한 비밀값을 지우지 않는다', { skip: process.platform !== 'darwin' && 'macOS에서만' }, () => {
  const dir = tmp('fake-security');
  try {
    const log = join(dir, 'calls.log');
    const bin = join(dir, 'security');
    // 가짜 security: 저장(-i)은 오류만 찍고 0으로 끝난다. 읽기는 늘 예전 값. 지우기는 기록만 한다.
    writeFileSync(bin, `#!/bin/sh
echo "$1" >> "${log}"
case "$1" in
  -i) cat >/dev/null; echo "security: SecKeychainItemCreateFromContent: User interaction is not allowed." >&2; exit 0;;
  find-generic-password) echo "FAKE-old-valid-secret"; exit 0;;
  delete-generic-password) exit 0;;
esac
exit 1
`);
    chmodSync(bin, 0o755);
    const k = new KeychainSecretStore('iris.connect.test', bin);
    assert.throws(() => k.set('cn_abc', 'FAKE-new-secret-value'), (e: Error) => /저장/.test(e.message) && !/FAKE-new/.test(e.message));
    const calls = readFileSync(log, 'utf8');
    assert.doesNotMatch(calls, /delete-generic-password/, '기존 항목을 지우지 않는다');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ───────────────────────── ① 연결 계정 입력 검사 ─────────────────────────

test('연결 계정: 미리 설정 이름으로 toString · constructor 같은 프로토타입 키를 받지 않는다', () => {
  const h = home();
  try {
    for (const preset of ['toString', 'constructor', '__proto__', 'hasOwnProperty'])
      assert.throws(() => addConnection(h.db, h.store, { name: `x-${preset}`, preset: preset as never, calendar: false, imap_host: 'imap.example.test', smtp_host: 'smtp.example.test' }, 'test'), /미리 설정/, preset);
    assert.equal(h.db.get<{ n: number }>('SELECT count(*) AS n FROM connections')!.n, 0);
  } finally {
    h.done();
  }
});

test('연결 계정: JSON으로 온 값의 형이 틀리면(켜기 · 끄기가 글자, 아이디가 객체 등) 400으로 거부한다', () => {
  const h = home();
  try {
    const base = { name: '형 검사', preset: 'custom', calendar: false, imap_host: 'imap.example.test', smtp_host: 'smtp.example.test' };
    const bad: Record<string, unknown>[] = [{ mail: 'yes' }, { calendar: 1 }, { username: { a: 1 } }, { name: 42 }, { auth: ['oauth'] }, { imap_port: '99x' }];
    for (const b of bad) assert.throws(() => addConnection(h.db, h.store, { ...base, ...b } as never, 'test'), (e: { status?: number }) => e.status === 400, JSON.stringify(b));
    const c = addConnection(h.db, h.store, base as never, 'test');
    for (const b of [{ mail: 'no' }, { enabled: 'false' }, { username: 7 }]) assert.throws(() => updateConnection(h.db, h.store, c.id, b as never, 'test'), (e: { status?: number }) => e.status === 400, JSON.stringify(b));
  } finally {
    h.done();
  }
});

// ───────────────────────── ① SMTP: 시험 중 바깥 접속 막기 ─────────────────────────

test('SMTP: 시험(IRIS_TEST=1) 중에는 이 컴퓨터 밖의 서버에 접속하지 않는다', async () => {
  const conn = { id: 'cn_x', name: '바깥', preset: 'custom', auth: 'app_password', username: 'someone@example.test', smtp_host: 'smtp.example.test', smtp_port: 465, smtp_security: 'tls' };
  await assert.rejects(
    smtpSender.send(null as never, conn, 'FAKE-pass-123', { from: { name: null, address: 'someone@example.test' }, to: [{ name: null, address: 'a@example.test' }], cc: [], bcc: [], subject: 'x', text: 'y', messageId: '<x@example.test>' } as never, null),
    (e: Error) => e instanceof SendError && /시험/.test(e.message),
  );
});


// ───────────────────────── ① 터미널 승인: 한 번만 되는 승인에 "계속 허용"을 보이지 않는다 ─────────────────────────

test('터미널 승인: 일정 쓰기 · 메일 보내기 요청에는 "[a] 이 세션에서 계속 허용"을 보이지 않고, a를 눌러도 이번 한 번이다', () => {
  for (const tool of ['calendar_write', 'email_send']) {
    assert.doesNotMatch(approvalPrompt(tool), /\[a\]|계속 허용/, tool);
    assert.match(approvalPrompt(tool), /\[y\] 실행/);
    assert.equal(approvalAnswer(tool, 'a'), 'allow');
    assert.equal(approvalAnswer(tool, 'y'), 'allow');
    assert.equal(approvalAnswer(tool, 'n'), 'deny');
  }
  assert.match(approvalPrompt('bash'), /\[a\] 이 세션에서 계속 허용/);
  assert.equal(approvalAnswer('bash', 'a'), 'allow_always');
  assert.equal(approvalAnswer('bash', ''), 'deny');
});

// ───────────────────────── ① iris connect secret: 위치 인자로 온 비밀값 거부 · IPv6 루프백 ─────────────────────────

function cli() {
  const dir = tmp('advice-cli');
  const secrets = join(tmp('advice-cli-secrets'), 'secrets.json');
  const bin = join(import.meta.dirname, '..', 'bin', 'iris.mjs');
  const iris = (args: string[], input = '') => {
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', bin, ...args, '--home', dir], { encoding: 'utf8', input, env: { ...process.env, NO_COLOR: '1', IRIS_SECRETS_FILE: secrets } });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  return { dir, secrets, iris, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('iris connect secret <이름> <여분 인자>: 실수로 비밀값을 명령줄에 넣으면 기다리지 않고 거부하고, 값을 출력하지 않는다', () => {
  const c = cli();
  try {
    assert.equal(c.iris(['connect', 'add', '--name', '개인', '--preset', 'naver', '--user', 'fake-user']).code, 0);
    const r = c.iris(['connect', 'secret', '개인', 'FAKE-typed-on-cmdline-77'], 'FAKE-stdin-value-88\n');
    assert.equal(r.code, 1, r.out + r.err);
    assert.match(r.err, /명령줄|인자/);
    assert.doesNotMatch(r.out + r.err, /FAKE-typed-on-cmdline-77/);
    assert.equal(existsSync(c.secrets) && readFileSync(c.secrets, 'utf8').includes('FAKE-stdin-value-88'), false, '표준 입력의 값도 넣지 않았다');
  } finally {
    c.done();
  }
});

test('iris connect add: 대괄호 없는 IPv6 루프백(--caldav ::1)과 [::1]:포트를 호스트로 읽는다', () => {
  const c = cli();
  try {
    const a = c.iris(['connect', 'add', '--name', 'v6', '--preset', 'custom', '--mail', 'off', '--caldav', '::1', '--caldav-security', 'none', '--json']);
    assert.equal(a.code, 0, a.err);
    assert.deepEqual([JSON.parse(a.out).caldav_host, JSON.parse(a.out).caldav_port], ['::1', 80]);
    const b = c.iris(['connect', 'add', '--name', 'v6b', '--preset', 'custom', '--mail', 'off', '--caldav', '[::1]:8443', '--caldav-security', 'none', '--json']);
    assert.equal(b.code, 0, b.err);
    assert.deepEqual([JSON.parse(b.out).caldav_host, JSON.parse(b.out).caldav_port], ['::1', 8443]);
  } finally {
    c.done();
  }
});

// ───────────────────────── ② 미리 설정 + 일부만 바꿈 ─────────────────────────

test('연결 계정(미리 설정): 서버를 명시적으로 비우면(null) 미리 설정 주소를 넣지 않고, 보안 방식만 바꾸면 그 방식의 표준 포트를 쓴다', () => {
  const h = home();
  try {
    const a = addConnection(h.db, h.store, { name: '캘린더 끔', preset: 'naver', calendar: false, caldav_host: null, caldav_port: null, caldav_security: null }, 'test');
    assert.deepEqual([a.caldav_host, a.caldav_port, a.caldav_security], [null, null, null]);
    const b = addConnection(h.db, h.store, { name: 'starttls', preset: 'naver', smtp_security: 'starttls' }, 'test');
    assert.deepEqual([b.smtp_host, b.smtp_port, b.smtp_security], [PRESETS.naver.smtp!.host, 587, 'starttls']);
    const c = addConnection(h.db, h.store, { name: '그대로', preset: 'naver' }, 'test');
    assert.deepEqual([c.smtp_port, c.smtp_security, c.caldav_host], [465, 'tls', PRESETS.naver.caldav!.host], '아무것도 안 바꾸면 미리 설정 그대로');
  } finally {
    h.done();
  }
});

// ───────────────────────── ② · ③ 사용자의 할 일 ─────────────────────────

test('할 일 목록: due(오늘 · 이번 주)와 to를 함께 주면 둘 다 적용된다(더 이른 끝 날짜) — 주석과 동작이 같다', () => {
  const h = home();
  try {
    const at = new Date(2026, 11, 3, 9).getTime(); // 2026-12-03(목) 지역 시각
    addTodo(h.db, { title: '어제', due: '2026-12-02' }, 'user:test', at);
    addTodo(h.db, { title: '오늘', due: '2026-12-03' }, 'user:test', at);
    addTodo(h.db, { title: '토요일', due: '2026-12-05' }, 'user:test', at);
    const titles = (q: Parameters<typeof listTodos>[1]) => listTodos(h.db, { ...q, at }).map((t) => t.title);
    assert.deepEqual(titles({ due: 'week', to: '2026-12-02' }), ['어제'], 'to가 이번 주 끝보다 이르면 to');
    assert.deepEqual(titles({ due: 'today', to: '2026-12-31' }), ['어제', '오늘'], 'due가 더 이르면 due');
    assert.deepEqual(titles({ due: 'week', from: '2026-12-03' }), ['오늘', '토요일']);
  } finally {
    h.done();
  }
});

test('에이전트 user_todo show: 메모 전문(여러 줄 그대로)과 적은 까닭 · 대화 · 시각을 보인다', () => {
  const h = home();
  try {
    const long = `첫 줄\n둘째 줄\n${'가'.repeat(400)}\n끝 줄`;
    const t = addTodo(h.db, { title: '긴 메모', note: long, due: '2026-12-10', agent: { reason: '사용자가 회의에서 부탁함', session_id: null } }, 'agent:p', Date.UTC(2026, 11, 3));
    const out = userTodoOp(h.db, { id: 's_x' }, 'p', { action: 'show', id: t.id });
    assert.ok(out.includes(long), '메모를 자르거나 줄을 합치지 않는다');
    assert.match(out, /까닭: 사용자가 회의에서 부탁함/);
    assert.match(out, /만든 때: 2026-12-03/);
    // 목록 한 줄은 예전처럼 짧게.
    assert.ok(!userTodoOp(h.db, { id: 's_x' }, 'p', { action: 'list' }).includes('끝 줄'));
  } finally {
    h.done();
  }
});

test('iris todo list 안내: 시각이 있는 기한 예시는 따옴표로 묶는다(그대로 쳐도 시각이 제목에 붙지 않게)', () => {
  const c = cli();
  try {
    const r = c.iris(['todo', 'list']);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /--due "2026-12-03 14:30"/);
  } finally {
    c.done();
  }
});

// ───────────────────────── ② 일정: 되풀이 · 시각 비교 · 긴 일정 · 변경 표식 ─────────────────────────

const CAL_PASS = 'FAKE-cal-pass-RA77';
const vcal = (...lines: string[]) => `${['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//iris test//EN', ...lines, 'END:VCALENDAR'].join('\r\n')}\r\n`;
async function calWorld(events: string[]) {
  const w = world();
  const store = new MemorySecretStore();
  const A = addConnection(w.db, store, { name: '가짜 일정', preset: 'fake' }, 'test');
  setConnectionSecret(w.db, store, A.id, CAL_PASS, 'test');
  const s = new FakeCalendarServer({ password: CAL_PASS });
  s.addCalendar('/w/mine/', { name: '내 캘린더' });
  for (const e of events) s.putEvent('/w/mine/', e);
  registerFakeServer(A.id, s);
  const r = await syncConnection(w.db, store, A.id, { at: Date.UTC(2026, 11, 3) });
  assert.equal(r.ok, true, JSON.stringify(r));
  return { w, db: w.db, store, s, cal: w.db.get('SELECT * FROM calendars WHERE name = ?', '내 캘린더')! };
}

test('일정: DTSTART보다 앞선 RDATE 회차도 조회에 나온다', async () => {
  const { w, db } = await calWorld([vcal('BEGIN:VEVENT', 'UID:rd', 'SUMMARY:앞선 더한 날', 'DTSTART:20261210T010000Z', 'DTEND:20261210T020000Z', 'RDATE:20261201T010000Z', 'END:VEVENT')]);
  try {
    const got = listOccurrences(db, { from: Date.UTC(2026, 10, 30), to: Date.UTC(2026, 11, 2) });
    assert.deepEqual(got.map((o) => o.title), ['앞선 더한 날']);
  } finally {
    w.cleanup();
  }
});

test('iCalendar: VALUE=date(소문자)도 종일 날짜로, RDATE;VALUE=period(소문자)는 기간으로 알아본다', () => {
  // 값에 시각이 붙어 있어도 VALUE=date면 날짜로 본다(매개변수 값은 대소문자를 가리지 않는다 — RFC 5545 3.2).
  const [ev] = parseIcs(vcal('BEGIN:VEVENT', 'UID:v', 'SUMMARY:소문자', 'DTSTART;VALUE=date:20261203T090000', 'RDATE;value=Period:20261205T010000Z/PT1H', 'END:VEVENT'));
  assert.deepEqual(ev!.start, { date: '2026-12-03', time: null, tz: null });
  assert.deepEqual(ev!.rdates, [], 'PERIOD 값은 날짜 목록에 넣지 않는다');
});

test('patchIcs: 바뀐 회차를 UTC 시각(Occurrence.recurrence_id 꼴)으로 줘도 TZID로 적힌 RECURRENCE-ID를 찾는다', () => {
  const raw = vcal(
    'BEGIN:VEVENT', 'UID:r1', 'SUMMARY:매일', 'DTSTART;TZID=Asia/Seoul:20261201T100000', 'DTEND;TZID=Asia/Seoul:20261201T110000', 'RRULE:FREQ=DAILY;COUNT=5', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:r1', 'SUMMARY:둘째 날(옮김)', 'RECURRENCE-ID;TZID=Asia/Seoul:20261202T100000', 'DTSTART;TZID=Asia/Seoul:20261202T120000', 'DTEND;TZID=Asia/Seoul:20261202T130000', 'END:VEVENT',
  );
  const out = patchIcs(raw, { summary: '둘째 날(고침)' }, { stamp: Date.UTC(2026, 11, 3), recurrenceId: { date: '2026-12-02', time: '01:00:00', tz: 'UTC' } });
  const comps = parseIcs(out);
  assert.deepEqual(comps.map((c) => c.summary), ['매일', '둘째 날(고침)']);
});

test('일정 저장: 400일 넘게 걸치는 일정도 만든 뒤 다시 읽기에서 bad_range로 실패하지 않는다', async () => {
  const { w, db, store, cal } = await calWorld([]);
  try {
    const made = await createCalendarEvent(db, store, { calendar: cal.id, title: '아주 긴 일정', start: '2026-12-10T14:00', end: '2028-02-10T15:00', tz: 'Asia/Seoul' }, 'test', { at: Date.UTC(2026, 11, 3) });
    assert.equal(made.title, '아주 긴 일정');
  } finally {
    w.cleanup();
  }
});

test('CalDAV(sync-collection 없는 서버): 한 어댑터로 목록을 다시 묻지 않고 변경분을 두 번 가져와도 그 사이 바뀐 것을 놓치지 않는다', async () => {
  const s = new FakeCalDavServer({ username: 'fake.user@example.invalid', password: CAL_PASS, syncCollection: false });
  await s.start();
  try {
    const href = s.addCalendar('personal', { name: '개인' });
    s.putEvent(href, 'a.ics', vcal('BEGIN:VEVENT', 'UID:a', 'SUMMARY:하나', 'DTSTART:20261207T010000Z', 'DTEND:20261207T020000Z', 'END:VEVENT'));
    const ad = new CalDavAdapter({ baseUrl: s.baseUrl, username: 'fake.user@example.invalid', password: CAL_PASS });
    const cals = await ad.listCalendars();
    const abs = cals.find((c) => c.name === '개인')!.href;
    const first = await ad.fetchChanges(abs, null);
    const known = new Map(first.events.map((e) => [e.href, e.etag]));
    s.putEvent(href, 'b.ics', vcal('BEGIN:VEVENT', 'UID:b', 'SUMMARY:둘', 'DTSTART:20261208T010000Z', 'DTEND:20261208T020000Z', 'END:VEVENT'));
    const second = await ad.fetchChanges(abs, first.syncToken, known);
    assert.deepEqual(second.events.map((e) => parseIcs(e.ics)[0]!.summary), ['둘']);
  } finally {
    await s.stop();
  }
});

test('CalDAV: 응답하지 않는 서버에서 첫 요청이 시간 초과되면 찾기의 다음 요청을 또 기다리지 않는다(시간 초과가 쌓이지 않게)', async () => {
  const sockets: Socket[] = [];
  let requests = 0;
  const srv = createServer((sock) => {
    sockets.push(sock);
    sock.on('data', () => requests++);
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  try {
    const port = (srv.address() as AddressInfo).port;
    const ad = new CalDavAdapter({ baseUrl: `http://127.0.0.1:${port}/`, username: 'fake.user@example.invalid', password: CAL_PASS, timeoutMs: 300 });
    await assert.rejects(ad.listCalendars(), (e: Error) => /시간 초과/.test(e.message));
    assert.equal(requests, 1, `요청 수 ${requests}`);
  } finally {
    for (const s of sockets) s.destroy();
    await new Promise((r) => srv.close(r));
  }
});

test('iris mail send: 보내지 못했거나(failed) 보냈는지 모르면 종료 코드 1', () => {
  const c = cli();
  try {
    const db = openDb(c.dir);
    const store = new FileSecretStore(c.secrets);
    // 닫힌 포트(127.0.0.1:1)의 SMTP → 접속 거부로 실패한다(이 컴퓨터 밖으로 나가지 않는다).
    const conn = addConnection(db, store, { name: '보내기 실패', preset: 'custom', mail: true, calendar: false, username: 'me@example.test', imap_host: '127.0.0.1', imap_port: 1, imap_security: 'none', smtp_host: '127.0.0.1', smtp_port: 1, smtp_security: 'none' }, 'test');
    setConnectionSecret(db, store, conn.id, 'FAKE-smtp-pass-1', 'test');
    const d = createDraft(db, { account: conn.id, to: ['a@example.test'], subject: '실패할 메일', body: 'x' }, { author: 'user', actor: 'user:test' });
    db.close();
    const r = c.iris(['mail', 'send', d.id, '--yes']);
    assert.match(r.out + r.err, /보내지 못했습니다/);
    assert.equal(r.code, 1, r.out + r.err);
  } finally {
    c.done();
  }
});

test('기능 사용 집계의 이름: 진행 단계 목록(todo)과 사용자의 할 일(user_todo)이 헷갈리지 않는다', () => {
  assert.equal(FEATURE_OF.todo, '진행 단계');
  assert.equal(FEATURE_OF.user_todo, '사용자의 할 일');
});

test('연결 계정 화면: 예전에 저장된, 지금은 고를 수 없는 권한 값을 대화상자에서 서버가 실제로 쓰는 수준으로 보인다(그대로 저장해도 거절되지 않게)', async () => {
  const { normalizePerms, allowedLevels } = await import('../web/src/connPerms.ts');
  const actions = ['event_create', 'event_invite', 'event_delete', 'mail_draft', 'mail_send', 'mail_delete'];
  const got = normalizePerms({ event_create: 'auto', event_invite: 'auto', event_delete: 'auto', mail_draft: 'approve', mail_send: 'auto', mail_delete: 'weird' }, actions);
  assert.deepEqual(got, { event_create: 'auto', event_invite: 'approve', event_delete: 'approve', mail_draft: 'auto', mail_send: 'approve', mail_delete: null });
  for (const a of actions) if (got[a]) assert.ok(allowedLevels(a).includes(got[a]!), a);
  // 서버 규칙과 같다: 보인 값 그대로 저장해도 받아들인다.
  const h = home();
  try {
    const c = addConnection(h.db, h.store, { name: '권한', preset: 'fake' }, 'test');
    const clean = Object.fromEntries(Object.entries(got).filter(([, v]) => v));
    assert.doesNotThrow(() => updateConnection(h.db, h.store, c.id, { permissions: clean as never }, 'test'));
  } finally {
    h.done();
  }
});

test('할 일 개수(/api/state의 todos_open · todos_overdue): 목록 상한(1000)과 상관없이 집계 쿼리로 센다', async () => {
  const { todoCounts } = await import('../src/core/todos.ts');
  const h = home();
  try {
    const at = new Date(2026, 11, 3, 15, 0).getTime();
    h.db.tx(() => {
      for (let i = 0; i < 1003; i++) h.db.run("INSERT INTO todos (id, title, due_date, due_time, status, created_by, actor, created_at, updated_at) VALUES (?, ?, ?, NULL, 'open', 'user', 'user:test', ?, ?)", `td_bulk${i}`, `t${i}`, i < 2 ? '2026-12-01' : null, at, at);
    });
    addTodo(h.db, { title: '오늘 14:30(지남)', due: '2026-12-03 14:30' }, 'user:test', at);
    addTodo(h.db, { title: '오늘 16:00', due: '2026-12-03 16:00' }, 'user:test', at);
    addTodo(h.db, { title: '오늘(날짜만)', due: '2026-12-03' }, 'user:test', at);
    const done = addTodo(h.db, { title: '끝낸 지난 것', due: '2026-11-01' }, 'user:test', at);
    h.db.run("UPDATE todos SET status = 'done' WHERE id = ?", done.id);
    assert.deepEqual(todoCounts(h.db, at), { todos_open: 1006, todos_overdue: 3 });
  } finally {
    h.done();
  }
});

test('iris connect add 안내: --preset 목록에 fake(가짜 서버)도 보인다(main.ts · README와 같게)', () => {
  const c = cli();
  try {
    const r = c.iris(['connect', 'add', '--name', 'x']);
    assert.equal(r.code, 1);
    assert.match(r.err, /naver\|gmail\|custom\|fake/);
  } finally {
    c.done();
  }
});
