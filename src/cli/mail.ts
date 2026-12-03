// iris mail: 연결 계정들의 메일(IMAP 사본) — 목록 · 보기 · 동기화 · 더 오래된 것 가져오기 · 메일함 · 할 일로.
// 읽기는 메일 서버의 어떤 것도 바꾸지 않는다(읽음 표시도). AI 비서끼리의 편지(iris mailbox, "우편함")와는 다른 것이다.
// 9단계: 초안(draft · drafts · discard · copy)과 보내기(send — 받는이 · 계정을 보여 주고 확인을 받는다. --yes로 생략). 보내기는 SMTP(connect/smtp.ts).
// 숨은 명령 `fake-seed <계정>`이 가짜(fake) 계정의 메일함에 예시 메일을 채운다(화면 확인용).
import type { Db, Row } from '../core/db.ts';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { IrisError, fmtTime, now } from '../core/util.ts';
import { defaultSecretStore, type SecretStore } from '../connect/secrets.ts';
import { getConnection } from '../connect/accounts.ts';
import { ERROR_KIND_KO, type CalendarErrorKind } from '../connect/adapter.ts';
import { addressText, fetchOlderMail, listFolders, listMail, listThreads, openMail, syncMailNow, todoFromMail, type MailSyncResult } from '../connect/mail.ts';
import { fakeMailPath, fakeMailServerFor, seedFakeMail } from '../connect/fake-imap.ts';
import { copyDraft, createDraft, discardDraft, getDraft, listDrafts, sendDraft } from '../connect/mail-drafts.ts';
import { acceptSuggestion, dismissSuggestion } from '../connect/todo-suggest.ts';
import type { Cli } from './extra.ts';

const flag = (x: Cli, k: string): string | undefined => {
  const v = x.a.flags[k];
  return typeof v === 'string' ? v : Array.isArray(v) ? v.at(-1) : undefined;
};

const pad = (n: number) => String(n).padStart(2, '0');
const when = (ms: number | null) => {
  if (!ms) return '-';
  const d = new Date(ms);
  const today = new Date();
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.toDateString() === today.toDateString() ? `오늘 ${hm}` : `${d.getFullYear() !== today.getFullYear() ? `${d.getFullYear()}-` : ''}${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`;
};

export function mailResultLine(x: Cli, r: MailSyncResult): string {
  if (r.skipped) return `${r.name}: ${x.dim(`건너뜀 — ${r.skipped}`)}`;
  if (!r.ok) return `${r.name}: ${x.c('31', `실패 — ${ERROR_KIND_KO[r.error!.kind as CalendarErrorKind] ?? r.error!.kind}`)} ${x.dim(r.error!.message)}`;
  const errs = r.folder_errors.length ? x.c('33', ` · 메일함 오류 ${r.folder_errors.map((e) => `${e.folder}: ${e.message}`).join(' / ')}`) : '';
  return `${r.name}: ${x.c('32', '동기화함')} — 메일함 ${r.folders}개 · 더함 ${r.added} · 고침 ${r.updated} · 지움 ${r.removed}${errs}`;
}

const list = (x: Cli, k: string): string[] | undefined => {
  const v = x.a.flags[k];
  if (v === undefined || typeof v === 'boolean') return undefined;
  return Array.isArray(v) ? v : [v];
};
const recips = (d: Row) => [...d.to, ...d.cc, ...d.bcc].map((a: Row) => a.address);
const addrs = (xs: Row[]) => (xs.length ? xs.map((a) => addressText({ name: a.name ?? null, address: a.address })).join(', ') : '(없음)');

function statusText(x: Cli, d: Row): string {
  const color: Record<string, string> = { sent: '32', failed: '31', unknown: '33', pending: '35', approved: '35', sending: '36' };
  return color[d.status] ? x.c(color[d.status]!, d.status_ko) : d.status_ko;
}

function printDraft(x: Cli, d: Row, full = false): void {
  console.log(`계정: ${d.connection_name} <${d.from.address}>`);
  console.log(`받는이: ${addrs(d.to)}`);
  if (d.cc.length) console.log(`참조: ${addrs(d.cc)}`);
  if (d.bcc.length) console.log(`숨은 참조: ${addrs(d.bcc)}`);
  console.log(`제목: ${d.subject || '(제목 없음)'}`);
  if (d.reply) console.log(`답장 대상: "${d.reply.subject || '(제목 없음)'}" — ${d.reply.from || ''}`);
  console.log(`상태: ${statusText(x, d)} · 쓴 이 ${d.author === 'agent' ? `에이전트(${d.actor})` : '나'} · 판 ${d.revision}${d.error ? ` · ${d.error}` : ''}`);
  if (full || d.body.length <= 2000) console.log(`\n${d.body || x.dim('(본문 없음)')}\n`);
  else console.log(`\n${d.body.slice(0, 2000)}\n${x.dim(`…(본문 ${d.body.length}자 중 앞 2000자 — 전체: iris mail drafts ${d.id})`)}\n`);
}

/** 표준 입력에서 한 줄을 읽어 y면 true. 입력이 없으면(파이프가 닫힘) false. */
async function confirm(q: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: false });
  try {
    process.stdout.write(q);
    const line = await new Promise<string>((res) => {
      rl.once('line', (l) => res(l));
      rl.once('close', () => res(''));
    });
    if (!process.stdin.isTTY) process.stdout.write('\n');
    return /^\s*(y|yes|예|네)\s*$/i.test(line);
  } finally {
    rl.close();
  }
}

export async function mailCmd(db: Db, x: Cli, store: SecretStore = defaultSecretStore()): Promise<void> {
  const [sub, ref] = x.a._.slice(1);

  if (!sub || sub === 'list' || sub === 'ls') {
    const q = {
      account: flag(x, 'account') ?? null, unread: x.a.flags.unread === true || flag(x, 'unread') === 'on', from: flag(x, 'from') ?? null, q: flag(x, 'q') ?? null,
      limit: flag(x, 'limit') ? Number(flag(x, 'limit')) : 50,
    };
    if (x.a.flags.threads) {
      const rows = listThreads(db, q);
      return x.out(rows, () => {
        if (!rows.length) return console.log('메일이 없습니다. 동기화: iris mail sync');
        x.table(['때', '계정', '대화', '수', '안 읽음', 'ID'], rows.map((t) => [when(t.latest_at), t.connection_name, x.clip(`${t.subject || '(제목 없음)'} — ${t.participants.join(', ')}`, 60), String(t.count), t.unread ? x.c('33', String(t.unread)) : '', x.dim(t.latest.id)]));
      });
    }
    const rows = listMail(db, q);
    return x.out(rows, () => {
      if (!rows.length) return console.log(q.account || q.unread || q.from || q.q ? '조건에 맞는 메일이 없습니다.' : '메일이 없습니다. 메일을 켠 연결 계정을 동기화하세요: iris mail sync');
      x.table(
        ['때', '계정', '보낸이', '제목', '표시', '제안', 'ID'],
        rows.map((m) => [
          when(m.date), m.connection_name, x.clip(m.from_text || '-', 28), x.clip(m.subject || '(제목 없음)', 50), [m.seen ? '' : x.c('33', '안 읽음'), m.flagged ? '별표' : '', m.has_attachments ? `첨부 ${m.attachment_count}` : ''].filter(Boolean).join(' · '),
          m.todo_suggestion ? x.c('36', `할 일로?${m.todo_suggestion.due ? ` (기한 ${m.todo_suggestion.due})` : ''}`) : '', x.dim(m.id),
        ]),
      );
      if (rows.some((m) => m.todo_suggestion)) console.log(x.dim('"할 일로?" 제안: 받아들이기 iris mail accept <ID> · 닫기 iris mail dismiss <ID> (자동으로 만들지 않습니다)'));
    });
  }

  if (sub === 'show') {
    if (!ref) throw new IrisError('bad_args', '메일 ID를 주세요: iris mail show <id> (목록: iris mail list)');
    const m = await openMail(db, store, ref);
    return x.out(m, () => {
      console.log(x.bold(m.subject || '(제목 없음)'));
      console.log(`보낸이: ${m.from_text || '-'}`);
      if (m.to?.length) console.log(`받는이: ${m.to.map(addressText).join(', ')}`);
      if (m.cc?.length) console.log(`참조: ${m.cc.map(addressText).join(', ')}`);
      console.log(`때: ${m.date ? fmtTime(m.date) : '-'} · ${m.connection_name}/${m.folder_name}${m.seen ? '' : ' · 안 읽음'}${m.flagged ? ' · 별표' : ''}`);
      const att = (m.attachments as Row[]).filter((a) => !a.inline);
      if (att.length) console.log(`첨부: ${att.map((a) => `${a.name} (${a.type}, ${a.size}바이트)`).join(', ')}`);
      if (m.todo_suggestion) console.log(x.c('36', `할 일로? "${m.todo_suggestion.title}"${m.todo_suggestion.due ? ` · 기한 ${m.todo_suggestion.due}` : ''} — ${m.todo_suggestion.reasons.join(' · ')}`) + x.dim(`  (iris mail accept ${m.id} · dismiss ${m.id})`));
      if (m.thread.length > 1) console.log(x.dim(`대화 묶음 ${m.thread.length}통: ${m.thread.map((t: Row) => `${when(t.date)} ${t.from_text}`).join(' → ')}`));
      if (m.body_source === 'html') console.log(x.dim('(HTML 메일을 글로 바꿔 보입니다 — 그림 · 스크립트는 뺐습니다)'));
      if (m.body_error) console.log(x.c('33', `본문을 가져오지 못했습니다: ${m.body_error}`));
      console.log('');
      console.log(m.body ?? x.dim('(본문 없음)'));
      if (m.truncated) console.log(x.dim('\n(본문이 길어 앞부분만 가져왔습니다)'));
    });
  }

  if (sub === 'sync') {
    const results = await syncMailNow(db, store, ref ?? flag(x, 'account') ?? null, { actor: x.actor });
    return x.out(results, () => {
      if (!results.length) return console.log('메일을 켠 연결 계정이 없습니다. 추가: iris connect add … --mail on');
      for (const r of results) console.log(mailResultLine(x, r));
    });
  }

  if (sub === 'older') {
    const account = ref ?? flag(x, 'account');
    if (!account) throw new IrisError('bad_args', 'iris mail older <계정> [--count N]');
    const r = await fetchOlderMail(db, store, account, { count: flag(x, 'count') ? Number(flag(x, 'count')) : 100, actor: x.actor });
    return x.out(r, () => console.log(`더 오래된 메일 ${r.added}통을 가져왔습니다(본문은 열 때 가져옵니다).${r.has_older ? ' 서버에 더 있습니다.' : ''}`));
  }

  if (sub === 'folders') {
    const rows = listFolders(db, { account: flag(x, 'account') ?? ref ?? null });
    return x.out(rows, () => {
      if (!rows.length) return console.log('메일함이 없습니다. 동기화하면 생깁니다: iris mail sync');
      x.table(['계정', '메일함', '경로', '동기화', '메일', '안 읽음', '마지막 동기화', '결과'], rows.map((f) => [f.connection_name, f.name, f.path, f.sync ? x.c('32', '함') : x.dim('안 함'), String(f.message_count), String(f.unread_count), f.last_sync_at ? fmtTime(f.last_sync_at) : x.dim('-'), f.last_sync_result === 'ok' ? '정상' : f.last_sync_result ? x.c('33', x.clip(f.last_sync_result, 40)) : x.dim('-')]));
    });
  }

  if (sub === 'todo') {
    if (!ref) throw new IrisError('bad_args', 'iris mail todo <메일 ID> [--title <제목>] [--due <기한>]');
    const t = todoFromMail(db, ref, x.actor, { title: flag(x, 'title') ?? null, due: flag(x, 'due') ?? null });
    return x.out(t, () => console.log(`할 일을 만들었습니다: ${t.title}  ${x.dim(t.id)} (메일과 연결)`));
  }

  if (sub === 'accept' || sub === 'dismiss') {
    if (!ref) throw new IrisError('bad_args', `iris mail ${sub} <메일 ID>  ("할 일로" 제안이 붙은 메일 — iris mail list의 "제안" 칸)`);
    if (sub === 'accept') {
      const t = acceptSuggestion(db, ref, x.actor);
      return x.out(t, () => console.log(`할 일을 만들었습니다: ${t.title}${t.due ? ` (기한 ${t.due})` : ''}  ${x.dim(t.id)} (메일과 연결)`));
    }
    const s = dismissSuggestion(db, ref, x.actor);
    return x.out(s, () => console.log(`제안을 닫았습니다: ${s.title} — 이 메일에는 다시 뜨지 않습니다.`));
  }

  if (sub === 'draft') {
    const body = flag(x, 'body');
    const d = createDraft(db, {
      account: flag(x, 'account') ?? null, reply_to: flag(x, 'reply-to') ?? null,
      to: list(x, 'to'), cc: list(x, 'cc') ?? [], bcc: list(x, 'bcc') ?? [],
      subject: flag(x, 'subject'), body: body?.startsWith('@') ? readFileSync(body.slice(1), 'utf8') : body ?? '',
    }, { author: 'user', actor: x.actor });
    return x.out(d, () => {
      console.log(`초안을 저장했습니다(보내지 않음)  ${x.dim(d.id)}`);
      printDraft(x, d);
      console.log(x.dim(`보내기: iris mail send ${d.id}`));
    });
  }

  if (sub === 'drafts') {
    if (ref) {
      const d = getDraft(db, ref);
      return x.out(d, () => printDraft(x, d, true));
    }
    const box = x.a.flags.sent ? 'sent' : x.a.flags.all ? 'all' : 'drafts';
    const rows = listDrafts(db, { box, account: flag(x, 'account') ?? null });
    return x.out(rows, () => {
      if (!rows.length) return console.log(box === 'sent' ? '보낸 기록이 없습니다.' : '초안이 없습니다. 쓰기: iris mail draft --account <계정> --to <주소> --subject <제목> --body <글>');
      x.table(['때', '상태', '계정', '받는이', '제목', '쓴 이', 'ID'], rows.map((d) => [
        when(d.sent_at ?? d.updated_at), statusText(x, d), d.connection_name, x.clip(recips(d).join(', ') || '-', 36), x.clip(d.subject || '(제목 없음)', 40), d.author === 'agent' ? '에이전트' : '나', x.dim(d.id),
      ]));
    });
  }

  if (sub === 'send') {
    if (!ref) throw new IrisError('bad_args', 'iris mail send <초안 id> [--yes]');
    const d = getDraft(db, ref);
    // 받는이 · 계정을 보여 주고 확인을 받는다. 확인한 그 판만 보낸다(사이에 바뀌면 보내지 않는다).
    if (!x.a.flags.yes) {
      console.log(x.bold('이 메일을 보냅니다:'));
      printDraft(x, d);
      const ok = await confirm('보낼까요? [y/N] ');
      if (!ok) return x.out({ sent: false, draft: d }, () => console.log('보내지 않았습니다.'));
    }
    const r = await sendDraft(db, store, d.id, { revision: d.revision, actor: x.actor });
    // 보내지 못했거나(failed) 보냈는지 모르면(unknown) 실패로 끝낸다(스크립트가 알 수 있게).
    if (r.status !== 'sent') process.exitCode = 1;
    return x.out(r, () => {
      if (r.status === 'sent') {
        console.log(`${x.c('32', '보냈습니다')}: ${r.subject || '(제목 없음)'} → ${(r.result?.accepted ?? []).join(', ')}  ${x.dim(`메시지 ID ${r.message_id}`)}`);
        if (r.result?.rejected?.length) console.log(x.c('33', `서버가 거절한 받는이: ${r.result.rejected.map((y: Row) => y.address).join(', ')}`));
      } else if (r.status === 'unknown') console.log(x.c('33', `보냈는지 알 수 없습니다 — 다시 보내지 않습니다. 보낸편지함에서 메시지 ID ${r.message_id}로 확인하세요. ${r.error ?? ''}`));
      else console.log(x.c('31', `보내지 못했습니다(나가지 않음): ${r.error ?? r.status}`));
    });
  }

  if (sub === 'discard') {
    if (!ref) throw new IrisError('bad_args', 'iris mail discard <초안 id>');
    const d = discardDraft(db, ref, { author: 'user', actor: x.actor });
    return x.out(d, () => console.log(`초안을 버렸습니다: ${d.subject || '(제목 없음)'}`));
  }

  if (sub === 'copy') {
    if (!ref) throw new IrisError('bad_args', 'iris mail copy <초안 id>');
    const d = copyDraft(db, ref, { author: 'user', actor: x.actor });
    return x.out(d, () => console.log(`같은 내용으로 새 초안을 만들었습니다  ${x.dim(d.id)}`));
  }

  // 숨은 명령: 가짜 계정에 예시 메일을 채운다(테스트 · 화면 확인용).
  if (sub === 'fake-seed') {
    if (!ref) throw new IrisError('bad_args', 'iris mail fake-seed <가짜 계정>');
    const c = getConnection(db, store, ref);
    if (c.preset !== 'fake') throw new IrisError('bad_args', `가짜(fake) 계정에만 쓸 수 있습니다: ${c.name}`);
    const s = fakeMailServerFor(db.home, c.id);
    const n = seedFakeMail(s, now());
    s.saveTo(fakeMailPath(db.home, c.id));
    return x.out({ connection_id: c.id, added: n }, () => console.log(`가짜 계정 ${c.name}의 받은편지함에 예시 메일 ${n}통을 넣었습니다. 가져오려면: iris mail sync "${c.name}"${c.mail ? '' : ` (먼저 메일을 켜세요: iris connect set "${c.name}" --mail on)`}`));
  }

  throw new IrisError('bad_args', `모르는 명령: mail ${sub}`);
}
