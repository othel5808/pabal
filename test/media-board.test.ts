// 멀티미디어(붙인 파일 · 에이전트가 만든 미디어)와 대화 보드의 서버 쪽 시험. 모델은 대본대로 답하는 시험용 공급자를 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { world, type World } from './helpers.ts';
import type { Row } from '../src/core/db.ts';
import { addAccount, addProfile } from '../src/core/config.ts';
import { createSession, enqueueTurn, allMessages, sessionDetail } from '../src/core/sessions.ts';
import { listInbox } from '../src/core/tasks.ts';
import { SessionRunner } from '../src/agent/runner.ts';
import { setFakeScript } from '../src/agent/providers/index.ts';
import { createApp } from '../src/server/server.ts';
import { attachmentNote, findMediaRefs, insideUploads, insideWorkspace, kindOf, saveFile, saveImage, sniffFile, stripAttachmentNote, toFileMeta } from '../src/core/attachments.ts';
import { DiscordBridge, setDiscordConfig, type DiscordTransport } from '../src/gateway/discord.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const WAV = Buffer.concat([Buffer.from('RIFF'), Buffer.from([36, 0, 0, 0]), Buffer.from('WAVEfmt '), Buffer.alloc(40, 1)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(200, 7)]);
const PDF = Buffer.from('%PDF-1.7\n%âãÏÓ\n1 0 obj\n');
const ZIP = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.alloc(30, 2)]);
const EXE = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0xff, 0xff]);

interface H extends World {
  runner: SessionRunner;
  acc: Row;
  prof: Row;
  script: (steps: Row[]) => Row[];
  settle: () => Promise<void>;
}

function harness(mode = 'auto'): H {
  const w = world({ verify: [] });
  const { account: acc } = addAccount(w.db, { name: 'model', runner: 'native', provider: 'fake' }, 't');
  const prof = addProfile(w.db, { name: 'agent', runner: 'native', account: acc.id, model: 'fake-1', permission_mode: mode }, 't');
  const runner = new SessionRunner(w.db, { owner: 'test', backoff: [1, 1, 1] });
  const settle = async () => {
    const end = Date.now() + 8000;
    for (;;) {
      runner.tick();
      const busy = w.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n;
      if (!busy && runner.active.size === 0) return;
      if (Date.now() > end) throw new Error('시간 초과');
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  return {
    ...w, runner, acc, prof, settle,
    script: (steps) => setFakeScript(acc.id, steps).seen as unknown as Row[],
    cleanup: () => { for (const ac of runner.active.values()) ac.abort(); w.cleanup(); },
  };
}

test('첨부: 파일 머리로 종류를 판정하고, 모르는 형식(실행 파일 · 압축)은 받지 않는다', () => {
  assert.deepEqual(sniffFile(PNG, 'x.bin'), { kind: 'image', media_type: 'image/png', ext: 'png' });
  assert.deepEqual(sniffFile(WAV, 'a.wav'), { kind: 'audio', media_type: 'audio/wav', ext: 'wav' });
  assert.deepEqual(sniffFile(MP4, 'clip.mp4'), { kind: 'video', media_type: 'video/mp4', ext: 'mp4' });
  assert.equal(sniffFile(MP4, 'voice.m4a')!.kind, 'audio', '같은 머리를 쓰는 형식은 이름으로 가른다');
  assert.deepEqual(sniffFile(PDF, 'doc.pdf'), { kind: 'document', media_type: 'application/pdf', ext: 'pdf' });
  assert.equal(sniffFile(Buffer.from('# 메모\n한 줄'), 'notes.md')!.kind, 'document');
  assert.equal(sniffFile(Buffer.from('KEY=1'), 'prod.env')!.ext, 'txt', '.env 이름을 그대로 쓰지 않는다');
  assert.equal(sniffFile(ZIP, 'report.docx')!.kind, 'document');
  assert.equal(sniffFile(ZIP, 'archive.zip'), null);
  assert.equal(sniffFile(EXE, 'tool.exe'), null);
  // 이름이 그럴듯해도 머리가 다르면 속지 않는다
  assert.equal(sniffFile(EXE, 'song.mp4'), null);
});

test('첨부: 이미지 아닌 파일은 원본을 세션 폴더에 두고, 모델에게는 위치(짧은 글은 내용까지)를 알리며, 화면용 정보는 따로 남긴다', async () => {
  const h = harness('ask');
  try {
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    assert.throws(() => saveFile(h.db.home, s.id, EXE, 'tool.exe'), /붙일 수 없는 종류/);
    const wav = saveFile(h.db.home, s.id, WAV, '../../녹음.wav');
    const txt = saveFile(h.db.home, s.id, Buffer.from('회의 메모\n- 첫째\n'), '메모.txt');
    const img = saveFile(h.db.home, s.id, PNG, 'shot.png');
    assert.deepEqual([kindOf(wav), kindOf(txt), kindOf(img)], ['audio', 'document', 'image']);
    assert.equal(wav.name, '녹음.wav');
    assert.ok(insideUploads(h.db.home, s.id, wav.path) && readFileSync(wav.path).equals(WAV), '원본을 그대로 보관한다');
    assert.equal(saveFile(h.db.home, s.id, WAV, 'again.wav').path, wav.path, '같은 내용은 한 번만 저장한다');

    const note = attachmentNote([wav, txt, img]);
    assert.match(note, /녹음\.wav \(오디오/);
    assert.ok(note.includes(wav.path) && note.includes('회의 메모') && !note.includes('shot.png'), '이미지는 안내에 넣지 않는다(이미지 블록으로 간다)');
    assert.equal(stripAttachmentNote(`해 줘\n\n${note}`), '해 줘');

    // 붙인 글 파일을 읽는 것은 "작업 폴더 밖 읽기" 승인을 받지 않는다(묻기 방식에서도).
    const seen = h.script([{ tools: [{ name: 'read_file', input: { path: txt.path } }] }, { text: '메모를 읽었습니다.' }]);
    enqueueTurn(h.db, s.id, '이것들 정리해 줘', 'user:test', [wav, txt, img]);
    await h.settle();
    assert.equal(listInbox(h.db, { status: 'pending' }).length, 0, '승인을 묻지 않는다');
    const sent = (seen[0]!.messages as Row[])[0]!.content as Row[];
    assert.deepEqual(sent.map((b) => b.type), ['text', 'image'], '이미지만 블록으로 간다');
    assert.ok(sent[0]!.text.includes('<첨부 파일>') && sent[0]!.text.includes(wav.path));
    const msgs = allMessages(h.db, s.id);
    assert.deepEqual(msgs[0]!.meta.files, [toFileMeta(wav), toFileMeta(txt)]);
    const result = msgs.flatMap((m) => (m.content as Row[]).filter((b) => b.type === 'tool_result'))[0]!;
    assert.ok(!result.is_error && String(result.content).includes('회의 메모'));
    assert.ok(!JSON.stringify(msgs).includes(WAV.toString('base64')), 'DB에는 파일 내용이 아니라 위치가 남는다');

    assert.throws(() => enqueueTurn(h.db, s.id, 'x', 'user:test', Array(9).fill(txt)), /8개까지/);
    assert.equal(enqueueTurn(h.db, s.id, '', 'user:test', [wav]).input, '(붙인 파일을 봐 주세요)');
  } finally {
    h.cleanup();
  }
});

test('미디어 찾기: 작업 폴더 안에 실제로 있는 미디어 파일만, 폴더 밖 · 숨김 경로 · 주소는 빼고 찾는다', () => {
  const h = harness();
  try {
    mkdirSync(join(h.repo, 'out'), { recursive: true });
    mkdirSync(join(h.repo, '.cache'), { recursive: true });
    writeFileSync(join(h.repo, 'out', 'chart.png'), PNG);
    writeFileSync(join(h.repo, 'out', 'page.html'), '<h1>hi</h1>');
    writeFileSync(join(h.repo, '.cache', 'x.png'), PNG);
    const refs = findMediaRefs(h.repo, `그림은 \`out/chart.png\`, 미리보기는 ${join(h.repo, 'out', 'page.html')} 입니다. 없는 것 out/none.mp4, 숨김 .cache/x.png, 밖 ../other.png, 주소 https://example.com/a.png, 집 ~/b.png, 글 README.md`);
    assert.deepEqual(refs.map((r) => [r.rel, r.kind]), [['out/chart.png', 'image'], ['out/page.html', 'html']]);
    assert.equal(refs[0]!.bytes, PNG.length);
    assert.equal(insideWorkspace(h.repo, join(h.repo, '..', 'x.png')), null);
    assert.equal(insideWorkspace(h.repo, join(h.repo, '.cache', 'x.png')), null);
    assert.equal(insideWorkspace(h.repo, join(h.repo, 'out')), null, '폴더는 파일이 아니다');
  } finally {
    h.cleanup();
  }
});

test('API: 파일을 본문 그대로 올려 대화에 붙이고, 그 세션의 첨부와 작업 폴더의 미디어만 구간 요청까지 받아 내준다', async () => {
  const h = harness();
  const app = createApp(h.db, { port: 0 });
  try {
    const { port } = await app.listen();
    const base = `http://127.0.0.1:${port}`;
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    const other = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    const up = (sid: string, data: Buffer, name: string) => fetch(`${base}/api/sessions/${sid}/uploads?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: new Uint8Array(data) });

    const bad = await up(s.id, EXE, 'tool.exe');
    assert.equal(bad.status, 400);
    assert.match(((await bad.json()) as Row).error.message, /붙일 수 없는 종류/);
    assert.equal((await up('s_nope0000', WAV, 'a.wav')).status, 404);
    const wav = (await (await up(s.id, WAV, '녹음.wav')).json()) as Row;
    const mp4 = (await (await up(s.id, MP4, 'clip.mp4')).json()) as Row;
    assert.deepEqual([wav.kind, wav.name, wav.bytes, mp4.kind, mp4.media_type], ['audio', '녹음.wav', WAV.length, 'video', 'video/mp4']);
    assert.ok(/^[0-9a-f]+\.wav$/.test(wav.file), '저장 이름은 내용에서 나온다(보낸 쪽 이름을 쓰지 않는다)');

    // 올린 파일을 메시지에 붙인다. 다른 세션이 올린 파일이나 없는 파일은 붙일 수 없다.
    const post = (sid: string, body: Row) => fetch(`${base}/api/sessions/${sid}/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    for (const [sid, file] of [[other.id, wav.file], [s.id, '../../iris.db'], [s.id, 'none.wav']] as const) {
      const r = await post(sid, { text: '붙일 수 없는 것', files: [{ file, name: 'x' }] });
      assert.ok(r.status === 400 || r.status === 404, `${file}: ${r.status}`);
    }
    assert.equal(h.db.get<{ n: number }>('SELECT count(*) AS n FROM turns')!.n, 0, '거절된 요청은 큐에 들어가지 않는다');
    mkdirSync(join(h.repo, 'out'), { recursive: true });
    writeFileSync(join(h.repo, 'out', 'chart.png'), PNG);
    writeFileSync(join(h.repo, 'out', 'page.html'), '<h1>미리보기</h1>');
    writeFileSync(join(h.repo, 'out', 'clip.mp4'), MP4);
    h.script([{ text: '만들었습니다: out/chart.png 와 out/page.html, 영상은 out/clip.mp4' }]);
    const ok = await post(s.id, { text: '이 녹음으로 차트 만들어 줘', files: [{ file: wav.file, name: wav.name }, { file: mp4.file, name: mp4.name }] });
    assert.equal(ok.status, 200);
    await h.settle();

    // 상세: 사용자 메시지에는 붙인 파일, 답에는 에이전트가 가리킨 미디어가 붙는다.
    const detail = (await (await fetch(`${base}/api/sessions/${s.id}`)).json()) as Row;
    assert.deepEqual(detail.messages[0].meta.files.map((f: Row) => [f.file, f.kind]), [[wav.file, 'audio'], [mp4.file, 'video']]);
    assert.deepEqual(detail.messages.at(-1).media.map((m: Row) => [m.rel, m.kind]), [['out/chart.png', 'image'], ['out/page.html', 'html'], ['out/clip.mp4', 'video']]);
    assert.equal(sessionDetail(h.db, other.id).messages.length, 0);

    // 첨부 내주기: 형식 · 구간 요청 · 세션 격리
    const got = await fetch(`${base}/api/sessions/${s.id}/attachments/${wav.file}`);
    assert.deepEqual([got.status, got.headers.get('content-type'), got.headers.get('accept-ranges')], [200, 'audio/wav', 'bytes']);
    assert.ok(Buffer.from(await got.arrayBuffer()).equals(WAV));
    const part = await fetch(`${base}/api/sessions/${s.id}/attachments/${mp4.file}`, { headers: { range: 'bytes=4-11' } });
    assert.deepEqual([part.status, part.headers.get('content-range'), Buffer.from(await part.arrayBuffer()).toString('latin1')], [206, `bytes 4-11/${MP4.length}`, 'ftypisom']);
    assert.equal((await fetch(`${base}/api/sessions/${other.id}/attachments/${wav.file}`)).status, 404);

    // 작업 폴더의 미디어: 격리 정책을 달아 내주고, 폴더 밖 · 숨김 경로 · 없는 파일은 내주지 않는다.
    const page = await fetch(`${base}/api/sessions/${s.id}/files/out/page.html`);
    assert.deepEqual([page.status, page.headers.get('content-type')], [200, 'text/html; charset=utf-8']);
    assert.match(page.headers.get('content-security-policy') ?? '', /^sandbox allow-scripts;/, '작업 폴더의 HTML은 이 화면의 출처로 돌지 않는다');
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
    const clip = await fetch(`${base}/api/sessions/${s.id}/files/out/clip.mp4`, { headers: { range: 'bytes=0-3' } });
    assert.deepEqual([clip.status, clip.headers.get('content-range')], [206, `bytes 0-3/${MP4.length}`]);
    await clip.arrayBuffer();
    const head = await fetch(`${base}/api/sessions/${s.id}/files/out/chart.png`, { method: 'HEAD' });
    assert.deepEqual([head.status, head.headers.get('content-length')], [200, String(PNG.length)]);
    mkdirSync(join(h.repo, '.git2'), { recursive: true });
    writeFileSync(join(h.repo, '.git2', 'x.png'), PNG);
    for (const rel of ['out/none.png', '.git2/x.png', '..%2F..%2Firis.db', '%2Fetc%2Fhosts', 'out']) assert.equal((await fetch(`${base}/api/sessions/${s.id}/files/${rel}`)).status, 404, rel);
    assert.equal((await fetch(`${base}/api/sessions/s_nope0000/files/out/chart.png`)).status, 404);
  } finally {
    await app.close();
    h.cleanup();
  }
});

test('API: 토큰을 설정하면 올리기 · 첨부 · 작업 폴더 파일 · 보드 통로도 토큰 없이는 닿지 않는다', async () => {
  const h = harness();
  const app = createApp(h.db, { port: 0, token: 'secret-token' });
  try {
    const { port } = await app.listen();
    const base = `http://127.0.0.1:${port}`;
    const s = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    writeFileSync(join(h.repo, 'a.png'), PNG);
    const img = saveImage(h.db.home, s.id, PNG, 'a.png');
    assert.equal((await fetch(`${base}/api/sessions/${s.id}/uploads?name=a.wav`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: new Uint8Array(WAV) })).status, 401);
    assert.equal((await fetch(`${base}/api/sessions/${s.id}/files/a.png`)).status, 401);
    assert.equal((await fetch(`${base}/api/sessions/${s.id}/attachments/${basename(img.path)}`)).status, 401);
    assert.equal((await fetch(`${base}/api/board/stream?ids=${s.id}`)).status, 401);
    const auth = { authorization: 'Bearer secret-token' };
    const ok = await fetch(`${base}/api/sessions/${s.id}/files/a.png`, { headers: auth });
    assert.equal(ok.status, 200);
    await ok.arrayBuffer();
    assert.equal((await fetch(`${base}/api/sessions/${s.id}/uploads?name=a.wav`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...auth }, body: new Uint8Array(WAV) })).status, 200);
  } finally {
    await app.close();
    h.cleanup();
  }
});

test('보드: 여러 대화의 실시간 조각을 한 연결로 받고, 어느 대화의 것인지 표시가 붙으며, 올리지 않은 대화의 것은 오지 않는다', async () => {
  const h = harness();
  const app = createApp(h.db, { port: 0 });
  const ac = new AbortController();
  try {
    const { port } = await app.listen();
    const base = `http://127.0.0.1:${port}`;
    const a = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    const b = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    const c = createSession(h.db, { profile: h.prof.id, project: 'demo' }, 'user:test');
    const res = await fetch(`${base}/api/board/stream?ids=${a.id},${b.id},${a.id}`, { signal: ac.signal });
    assert.deepEqual([res.status, res.headers.get('content-type')], [200, 'text/event-stream; charset=utf-8']);
    const got: Row[] = [];
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = '';
    const pump = (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        buf += dec.decode(value, { stream: true });
        for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (line.startsWith('data: ')) got.push(JSON.parse(line.slice(6)));
        }
      }
    })().catch(() => {});

    h.script([{ text: '첫 답' }, { text: '둘째 답' }, { text: '셋째 답' }]);
    enqueueTurn(h.db, a.id, '하나', 'user:test');
    await h.settle();
    enqueueTurn(h.db, c.id, '보드에 없는 대화', 'user:test');
    await h.settle();
    enqueueTurn(h.db, b.id, '둘', 'user:test');
    await h.settle();
    const end = Date.now() + 3000;
    while (!got.some((g) => g.sid === b.id && g.ev.type === 'text') && Date.now() < end) await new Promise((r) => setTimeout(r, 10));

    const texts = got.filter((g) => g.ev.type === 'text').map((g) => [g.sid, g.ev.delta]);
    assert.deepEqual(texts, [[a.id, '첫 답'], [b.id, '셋째 답']]);
    assert.ok(!got.some((g) => g.sid === c.id), '올리지 않은 대화의 일은 오지 않는다');
    assert.ok(got.some((g) => g.sid === a.id && g.ev.type !== 'text'), '글자 아닌 일은 "다시 읽어라" 신호로 온다');
    assert.ok(got.filter((g) => g.ev.type !== 'text').every((g) => Object.keys(g.ev).length === 1), '신호에는 내용을 싣지 않는다');
    ac.abort();
    await pump;
  } finally {
    ac.abort();
    await app.close();
    h.cleanup();
  }
});

test('Discord: 이미지 아닌 첨부(오디오 · 문서)도 같은 첨부로 받아 대화에 붙인다', async () => {
  const h = harness();
  const ME = '111111111111111111';
  const CH = '333333333333333333';
  const sent: Row[] = [];
  const files: Record<string, Buffer> = { 'https://cdn.test/voice.wav': WAV, 'https://cdn.test/memo.txt': Buffer.from('디스코드 메모\n'), 'https://cdn.test/tool.exe': EXE };
  const t: DiscordTransport = {
    async start() {}, async stop() {},
    async send(channel: string, payload: Row) { sent.push({ channel, payload }); return `m${sent.length}`; },
    async edit() {}, async respond() {}, async react() {},
    async dmChannel(user: string) { return `dm-${user}`; },
    status() { return { connected: true, user: 'iris', error: null }; },
    async download(url: string) { return files[url]!; },
  } as unknown as DiscordTransport;
  const bridge = new DiscordBridge(h.db, t);
  try {
    setDiscordConfig(h.db, { enabled: true, allowed_user_ids: [ME], bindings: [{ channel_id: CH, project_id: h.project.id, profile_id: h.prof.id }] }, 't');
    await bridge.start(1_000_000);
    const seen = h.script([{ text: '녹음과 메모를 받았습니다.' }]);
    await bridge.onEvent('MESSAGE_CREATE', {
      id: 'in1', channel_id: CH, guild_id: 'g1', author: { id: ME }, content: '이거 정리해줘', timestamp: new Date().toISOString(),
      attachments: [
        { url: 'https://cdn.test/voice.wav', filename: 'voice.wav', content_type: 'audio/wav', size: WAV.length },
        { url: 'https://cdn.test/memo.txt', filename: 'memo.txt', content_type: 'text/plain', size: 20 },
      ],
    });
    const end = Date.now() + 8000;
    for (;;) {
      h.runner.tick();
      await bridge.pump();
      const busy = h.db.get<{ n: number }>("SELECT count(*) AS n FROM turns WHERE status IN ('queued','running')")!.n;
      const pending = h.db.get<{ n: number }>("SELECT count(*) AS n FROM deliveries WHERE status IN ('pending','sending')")!.n;
      if (!busy && h.runner.active.size === 0 && !pending && seen.length) break;
      if (Date.now() > end) throw new Error('시간 초과');
      await new Promise((r) => setTimeout(r, 10));
    }
    const first = ((seen[0]!.messages as Row[])[0]!.content as Row[])[0]!.text as string;
    assert.ok(first.includes('voice.wav (오디오') && first.includes('디스코드 메모'), '모델에게 첨부 위치와 짧은 글 내용을 알린다');
    const s = h.db.get<Row>("SELECT id FROM sessions WHERE kind = 'chat' ORDER BY created_at DESC LIMIT 1")!;
    assert.deepEqual(allMessages(h.db, s.id)[0]!.meta.files.map((f: Row) => [f.name, f.kind]), [['voice.wav', 'audio'], ['memo.txt', 'document']]);
    assert.ok(sent.some((x) => String(x.payload.content ?? '').includes('녹음과 메모를 받았습니다')));
  } finally {
    await bridge.stop().catch(() => {});
    h.cleanup();
  }
});
