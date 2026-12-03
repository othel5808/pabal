// 시험용 최소 IMAP 서버(node:net, 암호화 없음, 127.0.0.1에서만). imapflow를 실제로 태워 보는 데 쓴다.
// 받는 명령: CAPABILITY · LOGIN · NAMESPACE · LIST · LSUB · EXAMINE · SELECT(기록만) · UID SEARCH · UID FETCH · NOOP · LOGOUT. 그 밖은 OK로 답하고 기록한다.
// 메일은 한 부분짜리 text/plain(base64)만 다룬다. 받은 명령은 모두 commands에 남긴다(바꾸는 명령이 없었는지 테스트가 본다).
import { createServer, type Server, type Socket } from 'node:net';

export interface WireMessage {
  uid: number;
  flags: string[];
  date: Date;
  header: string;
  /** 몸통(전송 인코딩 그대로, base64). */
  body: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const imapDate = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ${d.toISOString().slice(11, 19)} +0000`;

function inSet(set: string, uid: number, max: number): boolean {
  return set.split(',').some((p) => {
    const [a, b] = p.split(':');
    const lo = a === '*' ? max : Number(a);
    if (b === undefined) return uid === lo;
    const hi = b === '*' ? max : Number(b);
    return uid >= Math.min(lo, hi) && uid <= Math.max(lo, hi);
  });
}

/** 따옴표 문자열 · 원자 · 이미 풀린 리터럴을 낱말로. */
function tokens(s: string, literals: string[]): string[] {
  const out: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"|\u0000(\d+)\u0000|(\S+)/g;
  for (let m = re.exec(s); m; m = re.exec(s)) out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2] !== undefined ? literals[Number(m[2])]! : m[3]!);
  return out;
}

export class WireImapServer {
  readonly user: string;
  readonly pass: string;
  messages: WireMessage[] = [];
  commands: string[] = [];
  /** 주면 AUTHENTICATE XOAUTH2(SASL-IR)를 받는다: 이 함수가 true를 주는 (아이디, 접근 토큰)만 받는다. */
  xoauth2: ((user: string, token: string) => boolean) | null = null;
  private server: Server;
  port = 0;

  constructor(user: string, pass: string) {
    this.user = user;
    this.pass = pass;
    this.server = createServer((sock) => this.session(sock));
  }

  async start(): Promise<number> {
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.port = (this.server.address() as { port: number }).port;
    return this.port;
  }

  async stop(): Promise<void> {
    await new Promise<void>((r) => this.server.close(() => r()));
  }

  private session(sock: Socket): void {
    let buf = Buffer.alloc(0);
    let pending: { head: string; need: number; literals: string[] } | null = null;
    const send = (s: string | Buffer) => sock.write(s);
    sock.on('error', () => {});
    send(`* OK [CAPABILITY ${this.caps()}] iris wire test ready\r\n`);
    sock.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (pending && pending.need > 0) {
          if (buf.length < pending.need) return;
          pending.literals.push(buf.subarray(0, pending.need).toString('utf8'));
          pending.head += `\u0000${pending.literals.length - 1}\u0000`;
          buf = buf.subarray(pending.need);
          pending.need = 0;
        }
        const nl = buf.indexOf('\r\n');
        if (nl < 0) return;
        const line = buf.subarray(0, nl).toString('utf8');
        buf = buf.subarray(nl + 2);
        const cur = pending ?? { head: '', need: 0, literals: [] };
        cur.head += line;
        const lit = /\{(\d+)(\+?)\}$/.exec(line);
        if (lit) {
          cur.head = cur.head.slice(0, -lit[0].length);
          cur.need = Number(lit[1]);
          pending = cur;
          if (!lit[2]) send('+ go ahead\r\n');
          continue;
        }
        pending = null;
        this.command(cur.head, cur.literals, send, sock);
      }
    });
  }

  private caps(): string {
    return `IMAP4rev1${this.xoauth2 ? ' AUTH=XOAUTH2 SASL-IR' : ''}`;
  }

  private command(line: string, literals: string[], send: (s: string | Buffer) => void, sock: Socket): void {
    const sp = line.indexOf(' ');
    const tag = line.slice(0, sp);
    const rest = line.slice(sp + 1);
    const upper = rest.toUpperCase();
    // 비밀번호는 기록하지 않는다.
    this.commands.push(upper.startsWith('LOGIN') ? 'LOGIN ***' : upper.startsWith('AUTHENTICATE') ? 'AUTHENTICATE ***' : rest);
    const ok = (t = 'completed') => send(`${tag} OK ${t}\r\n`);
    if (upper.startsWith('CAPABILITY')) {
      send(`* CAPABILITY ${this.caps()}\r\n`);
      return ok();
    }
    if (upper.startsWith('LOGIN')) {
      const [, user, pass] = tokens(rest, literals);
      if (user === this.user && pass === this.pass) return ok('LOGIN completed');
      return send(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`);
    }
    if (upper.startsWith('AUTHENTICATE XOAUTH2 ') && this.xoauth2) {
      const fields = Buffer.from(rest.split(' ')[2] ?? '', 'base64').toString('utf8').split('\x01');
      const user = (fields.find((f) => f.startsWith('user=')) ?? '').slice(5);
      const token = (/^auth=Bearer (.+)$/.exec(fields.find((f) => f.startsWith('auth=')) ?? '') ?? [])[1] ?? '';
      if (this.xoauth2(user, token)) return ok('AUTHENTICATE completed');
      return send(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)\r\n`);
    }
    if (upper.startsWith('NAMESPACE')) {
      send('* NAMESPACE (("" "/")) NIL NIL\r\n');
      return ok();
    }
    if (upper.startsWith('LIST') || upper.startsWith('LSUB')) {
      send(`* ${upper.startsWith('LSUB') ? 'LSUB' : 'LIST'} (\\HasNoChildren) "/" INBOX\r\n`);
      return ok();
    }
    if (upper.startsWith('EXAMINE') || upper.startsWith('SELECT')) {
      const max = Math.max(0, ...this.messages.map((m) => m.uid));
      send(`* ${this.messages.length} EXISTS\r\n* 0 RECENT\r\n* FLAGS (\\Seen \\Flagged \\Answered \\Deleted \\Draft)\r\n* OK [UIDVALIDITY 777] UIDs valid\r\n* OK [UIDNEXT ${max + 1}] next\r\n`);
      return ok(upper.startsWith('EXAMINE') ? '[READ-ONLY] EXAMINE completed' : '[READ-WRITE] SELECT completed');
    }
    if (upper.startsWith('UID SEARCH')) {
      send(`* SEARCH ${this.messages.map((m) => m.uid).join(' ')}\r\n`);
      return ok();
    }
    if (upper.startsWith('UID FETCH')) {
      const set = rest.split(' ')[2]!;
      const max = Math.max(0, ...this.messages.map((m) => m.uid));
      this.messages.forEach((m, i) => {
        if (!inSet(set, m.uid, max)) return;
        const items: (string | Buffer)[] = [`UID ${m.uid}`];
        if (upper.includes('FLAGS')) items.push(`FLAGS (${m.flags.join(' ')})`);
        if (upper.includes('RFC822.SIZE')) items.push(`RFC822.SIZE ${Buffer.byteLength(m.header) + Buffer.byteLength(m.body)}`);
        if (upper.includes('INTERNALDATE')) items.push(`INTERNALDATE "${imapDate(m.date)}"`);
        if (upper.includes('BODYSTRUCTURE')) items.push(`BODYSTRUCTURE ("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "BASE64" ${Buffer.byteLength(m.body)} ${m.body.split('\r\n').length} NIL NIL NIL NIL)`);
        if (/BODY(\.PEEK)?\[HEADER\]/.test(upper)) items.push(`BODY[HEADER] {${Buffer.byteLength(m.header)}}\r\n${m.header}`);
        if (/BODY(\.PEEK)?\[1\]/.test(upper)) items.push(`BODY[1]${/BODY(\.PEEK)?\[1\]<0\.\d+>/.test(upper) ? '<0>' : ''} {${Buffer.byteLength(m.body)}}\r\n${m.body}`);
        send(`* ${i + 1} FETCH (${items.join(' ')})\r\n`);
      });
      return ok();
    }
    if (upper.startsWith('LOGOUT')) {
      send('* BYE logging out\r\n');
      ok();
      sock.end();
      return;
    }
    ok();
  }
}
