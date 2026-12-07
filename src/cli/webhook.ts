// iris webhook: 들어오는 웹훅(밖에서 온 서명된 POST로 큐 작업을 만드는 받는 곳)을 관리한다(작업 t_x272d4vq — 들어오는 웹훅 3/4).
// 프로젝트의 --webhook <URL>(Iris가 밖으로 알리는 쪽)과 다르다.
// - 관리 명령은 서버 API를 거치지 않고 코어 함수를 데이터 홈의 DB · 비밀값 보관소에 바로 부른다(서버에는 쓰기 API가 없다). 서버가 떠 있든 아니든 같다.
// - add · rm · on · off · rotate · test는 사용자 이름표만(noteActor — --as agent · IRIS_ACTOR=agent · 에이전트 CLI 안이면 코어가 거절). list는 누구나(비밀값이 없다).
// - 비밀값은 Iris가 만들고 add · rotate 때 한 번만 보인다. 명령줄 인자로 비밀값을 받지 않는다(ps에 보이므로).
// - test는 네트워크로 보내지 않는다: 보관소의 값으로 그 방식대로 서명한 요청을 만들어 서버와 같은 코어 받기 함수(receiveInboundWebhook)에 넣는다.
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Db, Row } from '../core/db.ts';
import { IrisError, fmtTime } from '../core/util.ts';
import { defaultSecretStore } from '../connect/secrets.ts';
import {
  addInboundWebhook,
  assertUserManagesWebhooks,
  inboundWebhookSecretKey,
  listInboundWebhooks,
  receiveInboundWebhook,
  removeInboundWebhook,
  rotateInboundWebhookSecret,
  setInboundWebhookEnabled,
  type InboundScheme,
} from '../core/inbound-webhooks.ts';
import type { Cli } from './extra.ts';
import { noteActor } from './main.ts';

const flag = (x: Cli, k: string): string | undefined => (typeof x.a.flags[k] === 'string' ? (x.a.flags[k] as string) : undefined);
const flags = (x: Cli, k: string): string[] | undefined => (Array.isArray(x.a.flags[k]) ? (x.a.flags[k] as string[]) : undefined);
/** @파일이면 그 파일의 글. */
const text = (v: string | undefined): string | undefined => (v !== undefined && v.startsWith('@') ? readFileSync(v.slice(1), 'utf8') : v);

const hookPath = (name: string) => `/hooks/in/${name}`;

const SECRET_NOTE: Record<InboundScheme, string> = {
  github: 'GitHub 저장소 설정 → Webhooks의 Secret에 이 값을 넣고, Content type은 application/json으로 둡니다.',
  gitlab: 'GitLab 프로젝트 설정 → Webhooks의 Secret token에 이 값을 넣습니다(X-Gitlab-Token으로 옵니다).',
  generic: '보내는 쪽은 요청마다 아래 머리글을 붙입니다:',
};

/** add · rotate가 비밀값을 보일 때(사람이 읽는 출력). 값은 여기서 한 번만 찍는다. */
function showSecret(x: Cli, w: Row, secret: string): void {
  console.log(`받는 주소: ${x.bold(`<iris serve 주소>${hookPath(w.name)}`)}  ${x.dim('(POST — 지금 서버가 듣는 곳에서만 받는다. 밖에서 닿게 하는 방법은 직접 고른다)')}`);
  console.log(`비밀값: ${secret}`);
  console.log(x.c('33', `이 값은 다시 볼 수 없습니다 — 지금 밖의 서비스에 넣어 두세요. 잃으면 iris webhook rotate ${w.name} 로 새로 만듭니다(그때 예전 값은 바로 쓸 수 없게 됩니다).`));
  console.log(SECRET_NOTE[w.scheme as InboundScheme]);
  if (w.scheme === 'generic') {
    console.log('  X-Iris-Timestamp: <유닉스 초>   (±300초를 넘으면 거절)');
    console.log('  X-Iris-Signature: sha256=<HMAC-SHA256(비밀값, "<timestamp>.<본문 바이트>")의 16진수>');
    console.log('  X-Iris-Event: <이벤트 종류>   X-Iris-Delivery: <배달 번호>   (같은 번호는 한 번만 처리)');
  }
}

function eventsText(w: Row): string {
  return Array.isArray(w.events) && w.events.length ? w.events.join(', ') : '모두';
}

/** 시험 요청의 머리글: 그 받는 곳의 방식대로 서명한다(서버가 받는 것과 같은 꼴). */
function signedHeaders(scheme: InboundScheme, secret: string, body: Buffer, event: string, delivery: string): Record<string, string> {
  if (scheme === 'github') return { 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`, 'x-github-event': event, 'x-github-delivery': delivery };
  if (scheme === 'gitlab') return { 'x-gitlab-token': secret, 'x-gitlab-event': event, 'x-gitlab-event-uuid': delivery };
  const ts = String(Math.floor(Date.now() / 1000));
  return { 'x-iris-timestamp': ts, 'x-iris-signature': `sha256=${createHmac('sha256', secret).update(`${ts}.`).update(body).digest('hex')}`, 'x-iris-event': event, 'x-iris-delivery': delivery };
}

export function webhookCmd(db: Db, x: Cli): void {
  const [sub, ref] = x.a._.slice(1);
  const store = defaultSecretStore();
  if (!sub || sub === 'list' || sub === 'ls') {
    const rows = listInboundWebhooks(db, store);
    return x.out(rows, () => {
      x.table(
        ['이름', '프로젝트', '방식', '상태', '이벤트', '마지막으로 받은 때', '받음', '거절', '비밀값'],
        rows.map((w) => [w.name, w.project_name, w.scheme, w.enabled ? x.c('32', '켜짐') : x.dim('꺼짐'), x.clip(eventsText(w), 30), w.last_received_at ? fmtTime(w.last_received_at) : '-', String(w.received_count), String(w.rejected_count), w.has_secret ? '있음' : x.c('31', '없음(rotate로 새로 만드세요)')]),
      );
      if (!rows.length) console.log(x.dim('만들기: iris webhook add <이름> --project <p> --scheme generic|github|gitlab --title "<제목 틀>"'));
      else console.log(x.dim(`받는 주소: <iris serve 주소>/hooks/in/<이름> (POST). 비밀값은 보이지 않는다 — 잃었으면 iris webhook rotate <이름>`));
    });
  }
  if (sub === 'add') {
    if (!ref) throw new IrisError('bad_args', '받는 곳 이름을 주세요: iris webhook add <이름> --project <p> --scheme generic|github|gitlab --title "<제목 틀>"');
    const actor = noteActor(x.a);
    const r = addInboundWebhook(db, store, { name: ref, project: flag(x, 'project') ?? '', scheme: (flag(x, 'scheme') ?? '') as InboundScheme, title_tpl: text(flag(x, 'title')) ?? '', body_tpl: text(flag(x, 'body')), events: flags(x, 'event') ?? null }, actor);
    return x.out({ webhook: r.webhook, secret: r.secret, path: hookPath(r.webhook.name) }, () => {
      console.log(`들어오는 웹훅을 만들었습니다: ${r.webhook.name} (${r.webhook.scheme} · 이벤트 ${eventsText(r.webhook)})`);
      showSecret(x, r.webhook, r.secret);
    });
  }
  if (!ref) throw new IrisError('bad_args', '받는 곳 이름을 주세요. 목록: iris webhook list');
  if (sub === 'on' || sub === 'off') {
    setInboundWebhookEnabled(db, ref, sub === 'on', noteActor(x.a));
    return x.out({ ok: true }, () => console.log(sub === 'on' ? '켰습니다.' : '껐습니다 — 이 받는 곳으로 오는 요청은 모두 거절됩니다.'));
  }
  if (sub === 'rm') {
    removeInboundWebhook(db, store, ref, noteActor(x.a));
    return x.out({ ok: true }, () => console.log('지웠습니다(이 컴퓨터의 보관소에 있던 비밀값도 함께).'));
  }
  if (sub === 'rotate') {
    const r = rotateInboundWebhookSecret(db, store, ref, noteActor(x.a));
    return x.out({ webhook: r.webhook, secret: r.secret, path: hookPath(r.webhook.name) }, () => {
      console.log(`비밀값을 새로 만들었습니다: ${r.webhook.name} — 예전 값의 서명은 이제 거절됩니다.`);
      showSecret(x, r.webhook, r.secret);
    });
  }
  if (sub === 'test') {
    assertUserManagesWebhooks(noteActor(x.a));
    const w = listInboundWebhooks(db, store).find((v) => v.name === ref || v.id === ref);
    if (!w) throw new IrisError('not_found', `들어오는 웹훅을 찾을 수 없습니다: ${ref.slice(0, 60)}`, 404);
    const pf = flag(x, 'payload');
    const body = pf ? readFileSync(pf) : Buffer.from(JSON.stringify({ iris_test: true, webhook: w.name, note: 'iris webhook test가 만든 시험 요청' }));
    const event = flags(x, 'event')?.[0] ?? (Array.isArray(w.events) && w.events.length ? w.events[0] : 'ping');
    const delivery = `iris-test-${randomBytes(8).toString('hex')}`;
    const secret = store.get(inboundWebhookSecretKey(w.id));
    // 비밀값이 없으면 지어낸 값으로 서명한다 — 받기 함수가 "비밀값 없음"으로 거절하고 거절 수에 센다(서버에 온 요청과 같게).
    const headers = signedHeaders(w.scheme as InboundScheme, secret ?? randomBytes(32).toString('hex'), body, event, delivery);
    const r = receiveInboundWebhook(db, store, { name: w.name, headers, rawBody: body });
    const realNote = '시험으로 만든 작업도 진짜 작업입니다 — 엔진이 돌면 실행됩니다. 필요 없으면 iris task cancel <id>';
    // 작업이 생겼으면 --json 결과에도 진짜 작업이라는 표시와 안내를 싣는다.
    const res = { ...r, webhook: w.name, event, delivery, ...(r.task_id ? { real_task: true, note: realNote } : {}) };
    if (r.status !== 201) process.exitCode = 1;
    return x.out(res, () => {
      if (r.task_id) {
        console.log(`작업을 만들었습니다: ${r.task_id} (이벤트 ${event} · 배달 ${delivery})`);
        console.log(x.dim(realNote));
        return;
      }
      const why = !w.enabled ? ' — 꺼져 있습니다(켜기: iris webhook on)' : !secret ? ' — 이 컴퓨터의 보관소에 비밀값이 없습니다(iris webhook rotate)' : '';
      console.log(`${x.c('31', '거절')}(${r.status} ${r.code}): ${r.message}${why}`);
    });
  }
  throw new IrisError('bad_args', `모르는 명령: webhook ${sub}. iris webhook list | add | rm | on | off | rotate | test`);
}
