// iris mail: 연결 계정들의 메일(IMAP 사본) — 목록 · 보기 · 동기화 · 더 오래된 것 가져오기 · 메일함 · 할 일로.
// 메일 서버의 어떤 것도 바꾸지 않는다(읽음 표시도). AI 비서끼리의 편지(iris mailbox, "우편함")와는 다른 것이다.
// 숨은 명령 `fake-seed <계정>`이 가짜(fake) 계정의 메일함에 예시 메일을 채운다(화면 확인용).
import type { Db, Row } from '../core/db.ts';
import { IrisError, fmtTime, now } from '../core/util.ts';
import { defaultSecretStore, type SecretStore } from '../connect/secrets.ts';
import { getConnection } from '../connect/accounts.ts';
import { ERROR_KIND_KO, type CalendarErrorKind } from '../connect/adapter.ts';
import { addressText, fetchOlderMail, listFolders, listMail, listThreads, openMail, syncMailNow, todoFromMail, type MailSyncResult } from '../connect/mail.ts';
import { fakeMailPath, fakeMailServerFor, seedFakeMail } from '../connect/fake-imap.ts';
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
        ['때', '계정', '보낸이', '제목', '표시', 'ID'],
        rows.map((m) => [when(m.date), m.connection_name, x.clip(m.from_text || '-', 28), x.clip(m.subject || '(제목 없음)', 50), [m.seen ? '' : x.c('33', '안 읽음'), m.flagged ? '별표' : '', m.has_attachments ? `첨부 ${m.attachment_count}` : ''].filter(Boolean).join(' · '), x.dim(m.id)]),
      );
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
