// 시험용 가짜 SMTP 서버: 이 컴퓨터 안(127.0.0.1의 빈 포트)에서만 듣는다. node:net으로 직접 말한다.
// 로그인(AUTH PLAIN · LOGIN) · 받는이(RCPT) · 본문(DATA)까지 받아 messages에 쌓는다. 실제 메일은 어디로도 가지 않는다.
// 행동 바꾸기: rejectRcpt(그 받는이를 550으로 거절) · dieAt(그 단계에서 답하지 않고 연결을 끊음 — "서버 죽음").
import { createServer, type Server, type Socket } from 'node:net';

export interface SmtpReceived {
  user: string | null;
  from: string;
  to: string[];
  /** 받은 원문(점 되돌림을 한 뒤, CRLF). */
  raw: string;
}

export type DieAt = 'greeting' | 'mail' | 'data_end' | null;

export class FakeSmtpServer {
  readonly user: string;
  password: string;
  rejectRcpt = new Set<string>();
  /** 4xx로 잠시 거절할 받는이(일시적). */
  deferRcpt = new Set<string>();
  dieAt: DieAt = null;
  /** 주면 XOAUTH2 로그인을 받는다(OAuth 흉내): 이 함수가 true를 주는 (아이디, 접근 토큰)만 받는다. 실패는 Gmail처럼 334 + 오류 → 535. */
  xoauth2: ((user: string, token: string) => boolean) | null = null;
  /** XOAUTH2로 받은 토큰 수(값은 남기지 않는다). */
  xoauth2Tries = 0;
  messages: SmtpReceived[] = [];
  /** 받은 명령 줄(AUTH의 인자는 남기지 않는다). */
  log: string[] = [];
  connections = 0;
  private server: Server | null = null;
  private sockets = new Set<Socket>();
  port = 0;

  constructor(o: { user: string; password: string }) {
    this.user = o.user;
    this.password = o.password;
  }

  async listen(): Promise<number> {
    this.server = createServer((sock) => this.session(sock));
    await new Promise<void>((res) => this.server!.listen(0, '127.0.0.1', () => res()));
    const a = this.server.address();
    this.port = typeof a === 'object' && a ? a.port : 0;
    return this.port;
  }

  async close(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    await new Promise<void>((res) => (this.server ? this.server.close(() => res()) : res()));
  }

  private session(sock: Socket): void {
    this.connections++;
    this.sockets.add(sock);
    sock.on('close', () => this.sockets.delete(sock));
    sock.on('error', () => {});
    const say = (line: string) => {
      if (!sock.destroyed) sock.write(`${line}\r\n`);
    };
    if (this.dieAt === 'greeting') {
      sock.destroy();
      return;
    }
    let authed: string | null = null;
    let from: string | null = null;
    let to: string[] = [];
    let mode: 'cmd' | 'data' | 'auth_login_user' | 'auth_login_pass' | 'auth_plain' | 'auth_xoauth2' | 'auth_xoauth2_fail' = 'cmd';
    let loginUser = '';
    let data: string[] = [];
    let buf: Buffer = Buffer.alloc(0);
    const check = (u: string, p: string) => {
      if (u === this.user && p === this.password) {
        authed = u;
        say('235 2.7.0 Authentication successful');
      } else say('535 5.7.8 Authentication credentials invalid');
    };
    const plain = (b64: string) => {
      const parts = Buffer.from(b64, 'base64').toString('utf8').split('\0');
      check(parts[1] ?? '', parts[2] ?? '');
    };
    const xoauth2 = (b64: string) => {
      this.xoauth2Tries++;
      const fields = Buffer.from(b64, 'base64').toString('utf8').split('\x01');
      const user = (fields.find((f) => f.startsWith('user=')) ?? '').slice(5);
      const token = (/^auth=Bearer (.+)$/.exec(fields.find((f) => f.startsWith('auth=')) ?? '') ?? [])[1] ?? '';
      if (this.xoauth2?.(user, token)) {
        authed = user;
        return say('235 2.7.0 Accepted');
      }
      mode = 'auth_xoauth2_fail';
      say(`334 ${Buffer.from(JSON.stringify({ status: '400', schemes: 'Bearer', scope: 'https://mail.google.com/' })).toString('base64')}`);
    };
    const onLine = (line: string) => {
      if (mode === 'auth_xoauth2') {
        mode = 'cmd';
        return xoauth2(line);
      }
      if (mode === 'auth_xoauth2_fail') {
        mode = 'cmd';
        return say('535 5.7.8 Username and Password not accepted');
      }
      if (mode === 'data') {
        if (line === '.') {
          mode = 'cmd';
          if (this.dieAt === 'data_end') {
            // 본문은 다 받았지만 답하지 않고 죽는다 — 보낸 쪽은 갔는지 모른다.
            this.messages.push({ user: authed, from: from ?? '', to, raw: data.join('\r\n') + '\r\n' });
            sock.destroy();
            return;
          }
          this.messages.push({ user: authed, from: from ?? '', to, raw: data.join('\r\n') + '\r\n' });
          from = null;
          to = [];
          data = [];
          say('250 2.0.0 Ok: queued');
          return;
        }
        data.push(line.startsWith('..') ? line.slice(1) : line);
        return;
      }
      if (mode === 'auth_plain') {
        mode = 'cmd';
        return plain(line);
      }
      if (mode === 'auth_login_user') {
        loginUser = Buffer.from(line, 'base64').toString('utf8');
        mode = 'auth_login_pass';
        return say('334 UGFzc3dvcmQ6');
      }
      if (mode === 'auth_login_pass') {
        mode = 'cmd';
        return check(loginUser, Buffer.from(line, 'base64').toString('utf8'));
      }
      const [verb = '', ...rest] = line.split(' ');
      const v = verb.toUpperCase();
      this.log.push(v === 'AUTH' ? `AUTH ${rest[0] ?? ''}` : line);
      if (v === 'EHLO' || v === 'HELO') {
        say('250-fake.smtp.test');
        say(this.xoauth2 ? '250-AUTH PLAIN LOGIN XOAUTH2' : '250-AUTH PLAIN LOGIN');
        say('250-8BITMIME');
        say('250-SMTPUTF8');
        return say('250 PIPELINING');
      }
      if (v === 'AUTH') {
        const mech = (rest[0] ?? '').toUpperCase();
        if (mech === 'PLAIN') {
          if (rest[1]) return plain(rest[1]);
          mode = 'auth_plain';
          return say('334 ');
        }
        if (mech === 'XOAUTH2' && this.xoauth2) {
          if (rest[1]) return xoauth2(rest[1]);
          mode = 'auth_xoauth2';
          return say('334 ');
        }
        if (mech === 'LOGIN') {
          mode = 'auth_login_user';
          return say('334 VXNlcm5hbWU6');
        }
        return say('504 5.5.4 Unrecognized authentication type');
      }
      if (v === 'MAIL') {
        if (!authed) return say('530 5.7.0 Authentication required');
        if (this.dieAt === 'mail') {
          sock.destroy();
          return;
        }
        from = /<([^>]*)>/.exec(line)?.[1] ?? '';
        to = [];
        return say('250 2.1.0 Ok');
      }
      if (v === 'RCPT') {
        const addr = (/<([^>]*)>/.exec(line)?.[1] ?? '').toLowerCase();
        if (this.rejectRcpt.has(addr)) return say(`550 5.1.1 <${addr}>: Recipient address rejected: User unknown`);
        if (this.deferRcpt.has(addr)) return say(`450 4.2.1 <${addr}>: Mailbox busy, try later`);
        to.push(addr);
        return say('250 2.1.5 Ok');
      }
      if (v === 'DATA') {
        if (!to.length) return say('554 5.5.1 Error: no valid recipients');
        mode = 'data';
        data = [];
        return say('354 End data with <CR><LF>.<CR><LF>');
      }
      if (v === 'RSET') {
        from = null;
        to = [];
        return say('250 2.0.0 Ok');
      }
      if (v === 'NOOP') return say('250 2.0.0 Ok');
      if (v === 'QUIT') {
        say('221 2.0.0 Bye');
        sock.end();
        return;
      }
      say('502 5.5.2 Error: command not recognized');
    };
    sock.on('data', (chunk: Buffer) => {
      // 여러 바이트 글자가 조각 경계에서 잘리지 않게 바이트로 모아 줄 단위로 푼다.
      buf = Buffer.concat([buf, chunk]);
      let i: number;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.subarray(0, i).toString('utf8');
        buf = buf.subarray(i + 2);
        onLine(line);
        if (sock.destroyed) return;
      }
    });
    say('220 fake.smtp.test ESMTP ready');
  }
}
