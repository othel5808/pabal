// Discord 접속 코드(GatewayTransport)를 로컬 모의 서버로 시험한다: 신원 확인 · 심장박동 · 끊긴 뒤 이어 붙기 · 죽은 연결 감지 · 치명적 종료 · REST 호출.
// 실제 Discord에는 닿지 않는다. 모의 서버는 Discord Gateway v10 문서의 순서(HELLO → IDENTIFY → READY …)를 따른다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { createHash } from 'node:crypto';
import type { Duplex } from 'node:stream';
import type { Row } from '../src/core/db.ts';
import { GatewayTransport } from '../src/gateway/discord.ts';

interface Conn { send: (p: Row) => void; close: (code: number) => void; got: Row[]; socket: Duplex }

/** 아주 작은 WebSocket 서버(글 프레임과 닫기 프레임만). */
function mockGateway(onConn: (c: Conn, n: number) => void, onMsg: (c: Conn, p: Row) => void): Promise<{ server: Server; url: string; http: Row[]; reply: (fn: (req: Row) => { status: number; body?: Row } | null) => void; conns: Conn[] }> {
  const http: Row[] = [];
  const conns: Conn[] = [];
  let responder: (req: Row) => { status: number; body?: Row } | null = () => null;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const entry = { method: req.method, path: req.url, auth: req.headers.authorization, body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null };
    http.push(entry);
    const r = responder(entry) ?? { status: 200, body: { id: `msg${http.length}` } };
    res.writeHead(r.status, { 'content-type': 'application/json' });
    res.end(r.body ? JSON.stringify(r.body) : '');
  });
  server.on('upgrade', (req: IncomingMessage, socket: Duplex) => {
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const frame = (opcode: number, payload: Buffer) => {
      const head = payload.length < 126 ? Buffer.from([0x80 | opcode, payload.length]) : Buffer.from([0x80 | opcode, 126, payload.length >> 8, payload.length & 0xff]);
      if (!socket.destroyed) socket.write(Buffer.concat([head, payload]));
    };
    const conn: Conn = {
      got: [], socket,
      send: (p) => frame(1, Buffer.from(JSON.stringify(p))),
      close: (code) => { const b = Buffer.alloc(2); b.writeUInt16BE(code); frame(8, b); socket.end(); },
    };
    conns.push(conn);
    let buf = Buffer.alloc(0);
    socket.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (buf.length < 2) return;
        const opcode = buf[0]! & 0x0f;
        let len = buf[1]! & 0x7f;
        let off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        if (buf.length < off + 4 + len) return;
        const mask = buf.subarray(off, off + 4);
        const data = Buffer.from(buf.subarray(off + 4, off + 4 + len));
        for (let i = 0; i < data.length; i++) data[i]! ^= mask[i % 4]!;
        buf = buf.subarray(off + 4 + len);
        if (opcode === 8) { socket.end(); return; }
        if (opcode !== 1) continue;
        const p = JSON.parse(data.toString());
        conn.got.push(p);
        onMsg(conn, p);
      }
    });
    socket.on('error', () => {});
    onConn(conn, conns.length);
  });
  return new Promise((res) => server.listen(0, '127.0.0.1', () => {
    const port = (server.address() as { port: number }).port;
    res({ server, url: `127.0.0.1:${port}`, http, conns, reply: (fn) => { responder = fn; } });
  }));
}

const until = async (cond: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('조건이 충족되지 않음(시간 초과)');
    await new Promise((r) => setTimeout(r, 10));
  }
};

test('Discord 접속: 신원 확인 → 준비 → 이벤트 전달, 심장박동, 끊기면 세션을 이어 붙인다', async () => {
  let ack = true;
  const g = await mockGateway(
    (c) => c.send({ op: 10, d: { heartbeat_interval: 40 } }),
    (c, p) => {
      if (p.op === 2) c.send({ op: 0, t: 'READY', s: 1, d: { session_id: 'sess-1', resume_gateway_url: `ws://${g.url}`, user: { id: '999', username: 'iris-bot' } } });
      else if (p.op === 6) c.send({ op: 0, t: 'RESUMED', s: 3, d: {} });
      else if (p.op === 1 && ack) c.send({ op: 11 });
    },
  );
  const t = new GatewayTransport('tok-abc', { gatewayUrl: `ws://${g.url}`, apiBase: `http://${g.url}`, retryBaseMs: 20 });
  const events: [string, Row][] = [];
  try {
    await t.start((type, d) => events.push([type, d]));
    await until(() => t.status().connected);
    assert.equal(t.status().user, 'iris-bot');
    const identify = g.conns[0]!.got.find((p) => p.op === 2)!;
    assert.equal(identify.d.token, 'tok-abc');
    // GUILDS | GUILD_MESSAGES | DIRECT_MESSAGES | MESSAGE_CONTENT
    assert.equal(identify.d.intents, 1 | (1 << 9) | (1 << 12) | (1 << 15));

    g.conns[0]!.send({ op: 0, t: 'MESSAGE_CREATE', s: 2, d: { id: 'm1', content: '안녕' } });
    await until(() => events.some(([type]) => type === 'MESSAGE_CREATE'));
    assert.equal(events.find(([type]) => type === 'MESSAGE_CREATE')![1].content, '안녕');
    await until(() => g.conns[0]!.got.filter((p) => p.op === 1).length >= 2);
    assert.equal(g.conns[0]!.got.filter((p) => p.op === 1).at(-1)!.d, 2, '심장박동은 마지막으로 받은 순번을 싣는다');

    // 서버가 연결을 끊으면: 새로 신원을 밝히지 않고 끊긴 세션을 이어 붙인다(그 사이 이벤트를 잃지 않게)
    g.conns[0]!.close(1001);
    await until(() => g.conns.length === 2 && g.conns[1]!.got.some((p) => p.op === 6));
    const resume = g.conns[1]!.got.find((p) => p.op === 6)!;
    assert.deepEqual([resume.d.session_id, resume.d.seq, resume.d.token], ['sess-1', 2, 'tok-abc']);
    assert.equal(g.conns[1]!.got.some((p) => p.op === 2), false);
    await until(() => t.status().connected);

    // 죽은 연결: 심장박동에 답이 없으면 조용히 멈춰 있지 않고 끊고 다시 붙는다
    ack = false;
    await until(() => g.conns.length >= 3, 3000);
    ack = true;
    await until(() => t.status().connected);

    // 세션이 무효라고 하면(op 9, d:false) 이어 붙지 않고 처음부터 신원을 밝힌다
    const n = g.conns.length;
    g.conns.at(-1)!.send({ op: 9, d: false });
    await until(() => g.conns.length > n && g.conns.at(-1)!.got.some((p) => p.op === 2));
  } finally {
    await t.stop();
    g.server.closeAllConnections();
    g.server.close();
  }
});

test('Discord 접속: 토큰·권한 문제로 끊기면 다시 붙지 않고 이유를 알린다', async () => {
  const g = await mockGateway((c) => c.send({ op: 10, d: { heartbeat_interval: 1000 } }), (c, p) => { if (p.op === 2) c.close(4014); });
  const t = new GatewayTransport('tok', { gatewayUrl: `ws://${g.url}`, retryBaseMs: 10 });
  try {
    await t.start(() => {});
    await until(() => Boolean(t.status().error));
    assert.match(t.status().error!, /Message Content Intent/);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(g.conns.length, 1, '고쳐지지 않을 문제로는 재접속을 되풀이하지 않는다');
    assert.equal(t.status().connected, false);
  } finally {
    await t.stop();
    g.server.closeAllConnections();
    g.server.close();
  }
});

test('Discord 접속: 글 보내기·고치기·버튼 응답·반응은 봇 토큰으로 REST를 부르고, 속도 제한에는 기다렸다 다시 보낸다', async () => {
  const g = await mockGateway(() => {}, () => {});
  const t = new GatewayTransport('tok-abc', { gatewayUrl: `ws://${g.url}`, apiBase: `http://${g.url}` });
  try {
    let limited = 1;
    g.reply((req) => (req.path === '/channels/c1/messages' && limited-- > 0 ? { status: 429, body: { retry_after: 0.01 } } : null));
    const id = await t.send('c1', { content: '답', components: [{ type: 1, components: [] }] });
    assert.equal(id, 'msg2', '429를 받으면 기다렸다가 한 번 더 보낸다');
    assert.deepEqual(g.http.map((h) => [h.method, h.path, h.auth]), [['POST', '/channels/c1/messages', 'Bot tok-abc'], ['POST', '/channels/c1/messages', 'Bot tok-abc']]);
    assert.deepEqual(g.http[1]!.body.allowed_mentions, { parse: [] }, '답에 든 @멘션이 실제 알림으로 나가지 않게 한다');
    await t.edit('c1', 'm9', { content: '닫힘', components: [] });
    await t.respond('i1', 'itok', { type: 7, data: { content: '처리됨' } });
    await t.react('c1', 'm9', '👀');
    assert.equal(await t.dmChannel('u1'), 'msg6');
    assert.deepEqual(g.http.slice(2).map((h) => [h.method, h.path]), [
      ['PATCH', '/channels/c1/messages/m9'], ['POST', '/interactions/i1/itok/callback'], ['PUT', `/channels/c1/messages/m9/reactions/${encodeURIComponent('👀')}/@me`], ['POST', '/users/@me/channels'],
    ]);
    g.reply(() => ({ status: 403, body: { message: 'Missing Access' } }));
    await assert.rejects(t.send('c2', { content: 'x' }), /HTTP 403.*Missing Access/);
  } finally {
    await t.stop();
    g.server.closeAllConnections();
    g.server.close();
  }
});
