// 메일: 여러 연결 계정의 받은편지함(IMAP 사본)을 한 목록에서 읽는다. 읽기만 한다 — 메일 서버의 어떤 것도 바꾸지 않는다(읽음 표시도).
// AI 비서와 깃 저장소로 주고받는 편지("비서 우편함", Mailbox.tsx)와는 다른 것이다.
//
// 본문은 서버가 글로 준 것만 그린다(HTML을 그대로 그리지 않는다): 글 본문이 기본이고, HTML만 있는 메일은 서버가 글로 바꿔 준다.
// 그래서 바깥 그림 · 추적 그림 · 스크립트를 불러오지 않는다. 글 안의 주소(http · https · mailto)만 링크로 만들고, 링크 글은 실제 주소 그대로, 새 창으로 연다.
import {useState, type ReactNode} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Card} from '@astryxdesign/core/Card';
import {CheckboxInput} from '@astryxdesign/core/CheckboxInput';
import {Drawer} from '@astryxdesign/core/Drawer';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Grid} from '@astryxdesign/core/Grid';
import {Heading} from '@astryxdesign/core/Heading';
import {Icon} from '@astryxdesign/core/Icon';
import {Link} from '@astryxdesign/core/Link';
import {List, ListItem} from '@astryxdesign/core/List';
import {MetadataList, MetadataListItem} from '@astryxdesign/core/MetadataList';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {ArrowPathIcon, PaperClipIcon} from '@heroicons/react/24/outline';
import {api, fmtBytes, go, useData, type Row} from '../api';
import {Block, Page, Pick, Time} from '../ui';

type View = 'mail' | 'threads';

const pad = (n: number) => String(n).padStart(2, '0');
/** 목록의 때: 오늘이면 시각, 올해면 월-일, 그 밖은 연-월-일. */
function shortWhen(ms: number | null | undefined): string {
  if (!ms) return '';
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}월 ${d.getDate()}일`;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
const longWhen = (ms: number | null | undefined) => (ms ? new Date(ms).toLocaleString('ko-KR', {year: 'numeric', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false}) : '-');
const addr = (a: Row | null | undefined) => (!a ? '' : a.name && a.address ? `${a.name} <${a.address}>` : (a.address ?? a.name ?? ''));
const who = (a: Row | null | undefined) => (!a ? '(보낸이 없음)' : a.name || a.address || '(보낸이 없음)');

/** 글 안의 주소만 링크로. http · https · mailto만 — 링크 글은 실제 주소 그대로, 새 창으로 연다. */
const URL_RE = /\b(?:https?:\/\/|mailto:)[^\s<>"'`]+/gi;
function linkify(line: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of line.matchAll(URL_RE)) {
    let url = m[0];
    // 문장 끝의 구두점 · 닫는 괄호는 주소에서 뺀다.
    while (/[).,;:!?\]]$/.test(url) && !(url.endsWith(')') && url.includes('('))) url = url.slice(0, -1);
    const at = m.index ?? 0;
    if (at > last) out.push(line.slice(last, at));
    out.push(
      <Link key={`${at}-${url}`} href={url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" isExternalLink tooltip={`새 창으로 엽니다: ${url}`}>
        {url}
      </Link>,
    );
    last = at + url.length;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

const MAX_LINES = 3000;

/** 본문 글: 줄마다 그리고, 빈 줄은 빈 칸으로 둔다. 너무 길면 앞부분만. */
function MailText({text}: {text: string}) {
  const lines = text.split('\n');
  const shown = lines.slice(0, MAX_LINES);
  return (
    <VStack gap={0}>
      {shown.map((l, i) => (
        <Text key={i} display="block" wordBreak="break-word">
          {l ? linkify(l) : ' '}
        </Text>
      ))}
      {lines.length > MAX_LINES && <Text type="supporting" color="secondary">{`…(뒤 ${lines.length - MAX_LINES}줄 생략)`}</Text>}
    </VStack>
  );
}

function MailRow({m, onOpen, isSelected}: {m: Row; onOpen: (id: string) => void; isSelected: boolean}) {
  return (
    <ListItem
      itemKey={m.id}
      align="first-line"
      isSelected={isSelected}
      label={
        <Text weight={m.seen ? 'normal' : 'semibold'} wordBreak="break-word">
          {m.subject || '(제목 없음)'}
        </Text>
      }
      description={
        <VStack gap={0.5}>
          <Text type="supporting" color="secondary" wordBreak="break-word">
            {[who(m.from), m.connection_name].join(' · ')}
          </Text>
          {m.preview && (
            <Text type="supporting" color="secondary" maxLines={2} wordBreak="break-word">
              {m.preview}
            </Text>
          )}
        </VStack>
      }
      endContent={
        <VStack gap={1} hAlign="end">
          <Text type="supporting" color="secondary">{shortWhen(m.date)}</Text>
          <HStack gap={1} wrap="wrap" hAlign="end">
            {!m.seen && <Badge variant="info" label="안 읽음" />}
            {m.flagged && <Badge variant="warning" label="별표" />}
            {m.has_attachments && <Icon icon={PaperClipIcon} size="sm" color="secondary" />}
          </HStack>
        </VStack>
      }
      onClick={() => onOpen(m.id)}
    />
  );
}

function ThreadRow({t, onOpen, isSelected}: {t: Row; onOpen: (id: string) => void; isSelected: boolean}) {
  return (
    <ListItem
      itemKey={t.id}
      align="first-line"
      isSelected={isSelected}
      label={
        <Text weight={t.unread ? 'semibold' : 'normal'} wordBreak="break-word">
          {t.subject || '(제목 없음)'}
        </Text>
      }
      description={
        <VStack gap={0.5}>
          <Text type="supporting" color="secondary" wordBreak="break-word">
            {[t.participants.join(', '), t.connection_name].filter(Boolean).join(' · ')}
          </Text>
          {t.latest?.preview && (
            <Text type="supporting" color="secondary" maxLines={1} wordBreak="break-word">
              {t.latest.preview}
            </Text>
          )}
        </VStack>
      }
      endContent={
        <VStack gap={1} hAlign="end">
          <Text type="supporting" color="secondary">{shortWhen(t.latest_at)}</Text>
          <HStack gap={1} wrap="wrap" hAlign="end">
            {t.count > 1 && <Badge variant="neutral" label={`${t.count}통`} />}
            {t.unread > 0 && <Badge variant="info" label={`안 읽음 ${t.unread}`} />}
            {t.has_attachments && <Icon icon={PaperClipIcon} size="sm" color="secondary" />}
          </HStack>
        </VStack>
      }
      onClick={() => onOpen(t.latest.id)}
    />
  );
}

/** 메일 하나 자세히: 머리 · 본문(글) · 첨부(요청할 때 내려받기) · 대화 묶음 · 할 일로. */
function MailDetail({id, onClose, onOpen}: {id: string; onClose: () => void; onOpen: (id: string) => void}) {
  const mail = useData<Row>(`/api/mail/${encodeURIComponent(id)}`);
  const [note, setNote] = useState<{ok: boolean; text: string} | null>(null);
  const [busy, setBusy] = useState(false);
  const m = mail.data;
  const makeTodo = async () => {
    setBusy(true);
    setNote(null);
    try {
      const t = await api<Row>('POST', `/api/mail/${encodeURIComponent(id)}/todo`, {});
      setNote({ok: true, text: `할 일을 만들었습니다: ${t.title}`});
      mail.reload();
    } catch (e) {
      setNote({ok: false, text: (e as Error).message});
    } finally {
      setBusy(false);
    }
  };
  const attachments = (m?.attachments ?? []).filter((a: Row) => !a.inline);
  return (
    <Drawer isOpen onOpenChange={o => !o && onClose()} label="메일 자세히" padding={4} experimental={{isFullWidthOnMobile: true}}>
      {!m ? (
        mail.error ? <Banner status="error" title="메일을 읽지 못했습니다" description={mail.error} /> : <EmptyState title="읽는 중…" isCompact />
      ) : (
        <VStack gap={4}>
          <VStack gap={1}>
            <Heading level={2}>{m.subject || '(제목 없음)'}</Heading>
            <Text type="supporting" color="secondary">{`${m.connection_name} / ${m.folder_name}`}</Text>
          </VStack>
          {note && <Banner status={note.ok ? 'success' : 'error'} title={note.text} isDismissable onDismiss={() => setNote(null)} endContent={note.ok ? <Button size="sm" variant="secondary" label="할 일 화면" onClick={() => go('todos')} /> : undefined} />}
          {m.body_error && <Banner status="warning" title="본문을 서버에서 가져오지 못했습니다" description={m.body_error} />}
          <MetadataList>
            <MetadataListItem label="보낸이">{addr(m.from) || '-'}</MetadataListItem>
            {m.to?.length > 0 && <MetadataListItem label="받는이">{m.to.map(addr).join(', ')}</MetadataListItem>}
            {m.cc?.length > 0 && <MetadataListItem label="참조">{m.cc.map(addr).join(', ')}</MetadataListItem>}
            <MetadataListItem label="때">{longWhen(m.date)}</MetadataListItem>
            <MetadataListItem label="표시">{[m.seen ? '읽음' : '안 읽음', m.flagged ? '별표' : '', m.answered ? '답장함' : ''].filter(Boolean).join(' · ')}</MetadataListItem>
          </MetadataList>
          {m.todos?.length > 0 && (
            <Block title="이 메일에서 만든 할 일">
              <VStack gap={1}>
                {m.todos.map((t: Row) => (
                  <Text key={t.id} wordBreak="break-word">{`${t.title}${t.status === 'done' ? ' (끝남)' : t.status === 'dropped' ? ' (버림)' : ''}`}</Text>
                ))}
              </VStack>
            </Block>
          )}
          <HStack gap={2} wrap="wrap">
            <Button label="할 일로" variant="primary" isLoading={busy} tooltip="이 메일과 연결된 할 일을 만듭니다(제목은 메일 제목)" onClick={makeTodo} />
            <Button label="닫기" variant="secondary" onClick={onClose} />
          </HStack>
          <Block title="본문" hint={m.body_source === 'html' ? 'HTML 메일을 글로 바꿔 보입니다. 그림(추적 그림 포함) · 스크립트는 불러오지 않습니다. 링크는 실제 주소 그대로, 새 창으로 열립니다.' : '링크는 실제 주소 그대로, 새 창으로 열립니다.'}>
            <Card padding={3}>{m.body ? <MailText text={m.body} /> : <Text color="secondary">(본문 없음)</Text>}</Card>
            {m.truncated && <Text type="supporting" color="secondary">본문이 길어 앞부분만 가져왔습니다.</Text>}
          </Block>
          {attachments.length > 0 && (
            <Block title={`첨부 ${attachments.length}개`} hint="내용은 내려받을 때 메일 서버에서 가져옵니다(25MB까지). 파일을 열기 전에 보낸이를 확인하세요.">
              <VStack gap={1}>
                {attachments.map((a: Row) => (
                  <HStack key={a.part} gap={2} vAlign="center" wrap="wrap">
                    <Icon icon={PaperClipIcon} size="sm" color="secondary" />
                    <Link href={`/api/mail/${encodeURIComponent(m.id)}/attachments/${encodeURIComponent(a.part)}`} download={a.name}>
                      {a.name}
                    </Link>
                    <Text type="supporting" color="secondary">{`${a.type} · ${fmtBytes(a.size)}`}</Text>
                  </HStack>
                ))}
              </VStack>
            </Block>
          )}
          {m.thread?.length > 1 && (
            <Block title={`대화 묶음 ${m.thread.length}통`}>
              <Card padding={1}>
                <List density="compact" hasDividers>
                  {m.thread.map((t: Row) => (
                    <ListItem
                      key={t.id}
                      itemKey={t.id}
                      isSelected={t.id === m.id}
                      label={<Text weight={t.seen ? 'normal' : 'semibold'} wordBreak="break-word">{who(t.from)}</Text>}
                      description={<Text type="supporting" color="secondary" maxLines={1} wordBreak="break-word">{t.preview || t.subject}</Text>}
                      endContent={<Text type="supporting" color="secondary">{shortWhen(t.date)}</Text>}
                      onClick={() => onOpen(t.id)}
                    />
                  ))}
                </List>
              </Card>
            </Block>
          )}
        </VStack>
      )}
    </Drawer>
  );
}

/** 계정별 상태 · 마지막 동기화 · 더 오래된 메일 가져오기. */
function AccountsPanel({conns, folders, onError, onDone}: {conns: Row[]; folders: Row[]; onError: (m: string | null) => void; onDone: (m: string) => void}) {
  const [busy, setBusy] = useState<string | null>(null);
  const older = async (c: Row) => {
    setBusy(c.id);
    onError(null);
    try {
      const r = await api<Row>('POST', '/api/mail/older', {account: c.id, count: 100});
      onDone(`${c.name}: 더 오래된 메일 ${r.added}통을 가져왔습니다(본문은 열 때 가져옵니다).${r.has_older ? ' 서버에 더 있습니다.' : ''}`);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Block title="메일 계정" hint="받은편지함만 동기화합니다. 처음에는 최근 메일만 가져옵니다.">
      {conns.length === 0 ? (
        <EmptyState isCompact title="메일을 쓰는 연결 계정이 없습니다" description="연결 계정에서 메일(IMAP)을 켜고 앱 비밀번호를 넣으세요." actions={<Button label="연결 계정 화면" variant="secondary" onClick={() => go('connections')} />} />
      ) : (
        <VStack gap={3}>
          {conns.map(c => {
            const fs = folders.filter(f => f.connection_id === c.id && f.sync);
            const hasOlder = fs.some(f => f.has_older);
            return (
              <Card key={c.id} padding={3}>
                <VStack gap={2}>
                  <HStack gap={2} vAlign="center" wrap="wrap">
                    <StackItem size="fill">
                      <Text weight="semibold" wordBreak="break-word">{c.name}</Text>
                    </StackItem>
                    {c.status === 'login_required' ? <Badge variant="error" label="로그인 필요" /> : c.status === 'disabled' ? <Badge variant="neutral" label="꺼 둠" /> : c.mail_last_sync_error ? <Badge variant="warning" label="동기화 실패" /> : <Badge variant="success" label="정상" />}
                  </HStack>
                  <HStack gap={1} vAlign="center" wrap="wrap">
                    <Text type="supporting" color="secondary">마지막 동기화</Text>
                    <Time ms={c.mail_last_sync_at} />
                  </HStack>
                  {fs.map(f => (
                    <Text key={f.id} type="supporting" color="secondary">{`${f.name}: ${f.message_count}통 · 안 읽음 ${f.unread_count}`}</Text>
                  ))}
                  {c.mail_last_sync_error && (
                    <Text type="supporting" color="secondary" wordBreak="break-word">
                      {`오류: ${c.mail_last_sync_error}`}
                    </Text>
                  )}
                  <HStack gap={1} wrap="wrap">
                    {c.status === 'login_required' && <Button size="sm" variant="secondary" label="비밀값 넣기" onClick={() => go('connections')} />}
                    {hasOlder && <Button size="sm" variant="ghost" label="더 오래된 메일 가져오기" isLoading={busy === c.id} onClick={() => older(c)} />}
                  </HStack>
                </VStack>
              </Card>
            );
          })}
        </VStack>
      )}
    </Block>
  );
}

export function MailPage() {
  const [view, setView] = useState<View>('mail');
  const [account, setAccount] = useState<string | null>(null);
  const [unread, setUnread] = useState(false);
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState<{ok: boolean; lines: string[]} | null>(null);

  const params = new URLSearchParams();
  if (account) params.set('account', account);
  if (unread) params.set('unread', '1');
  if (q.trim()) params.set('q', q.trim());
  params.set('limit', '300');
  const qs = params.toString();
  const mails = useData<Row[]>(view === 'mail' ? `/api/mail?${qs}` : null);
  const threads = useData<Row[]>(view === 'threads' ? `/api/mail/threads?${qs}` : null);
  const connections = useData<Row[]>('/api/connections');
  const folders = useData<Row[]>('/api/mail-folders');
  const conns = (connections.data ?? []).filter(c => c.mail);
  const needLogin = conns.filter(c => c.status === 'login_required');
  const rows = view === 'mail' ? mails.data : threads.data;

  const syncNow = async () => {
    setSyncing(true);
    setSyncNote(null);
    try {
      const res = await api<Row[]>('POST', '/api/mail/sync', {});
      const bad = res.filter(r => !r.ok && !r.skipped);
      setSyncNote({
        ok: bad.length === 0,
        lines: res.length
          ? res.map(r => (r.skipped ? `${r.name}: 건너뜀 — ${r.skipped}` : r.ok ? `${r.name}: 동기화함 (더함 ${r.added} · 고침 ${r.updated} · 지움 ${r.removed})${r.folder_errors.length ? ` · 메일함 오류 ${r.folder_errors.length}건` : ''}` : `${r.name}: 실패 — ${r.error?.message ?? ''}`))
          : ['메일을 켠 연결 계정이 없습니다.'],
      });
    } catch (err) {
      setSyncNote({ok: false, lines: [(err as Error).message]});
    } finally {
      setSyncing(false);
      // 바뀐 메일이 없으면 실시간 알림이 오지 않으니 바로 다시 읽는다.
      connections.reload();
      folders.reload();
      mails.reload();
      threads.reload();
    }
  };

  return (
    <Page
      title="메일"
      description="여러 연결 계정의 받은편지함을 한 목록에서 읽습니다. 읽기만 합니다 — 메일 서버의 메일은 바뀌지 않습니다(읽음 표시도). AI 비서와 주고받는 편지는 “비서 우편함”에 있습니다."
      width={1100}
      error={(view === 'mail' ? mails.error : threads.error) ?? connections.error}
      actions={<Button label="지금 동기화" variant="secondary" icon={<Icon icon={ArrowPathIcon} size="sm" />} isLoading={syncing} onClick={syncNow} />}>
      {needLogin.length > 0 && (
        <Banner status="error" title={`로그인이 필요한 계정: ${needLogin.map(c => c.name).join(', ')}`} description="앱 비밀번호가 없거나 메일 서버가 받지 않았습니다. 그동안 이 계정은 동기화하지 않고, 이미 가져온 메일만 보입니다."
          endContent={<Button size="sm" variant="secondary" label="연결 계정 화면으로" onClick={() => go('connections')} />}
        />
      )}
      {syncNote && (
        <Banner status={syncNote.ok ? 'success' : 'warning'} title={syncNote.ok ? '동기화를 마쳤습니다' : '동기화하지 못한 계정이 있습니다'} isDismissable onDismiss={() => setSyncNote(null)} collapsible={false}>
          <VStack gap={0.5}>
            {syncNote.lines.map(l => (
              <Text key={l} wordBreak="break-word">{l}</Text>
            ))}
          </VStack>
        </Banner>
      )}
      {error && <Banner status="error" title={error} isDismissable onDismiss={() => setError(null)} />}
      <HStack gap={2} vAlign="end" wrap="wrap">
        <StackItem size="fill">
          <TextInput label="찾기" isLabelHidden value={search} onChange={setSearch} onEnter={() => setQ(search)} placeholder="제목 · 보낸이 · 본문에서 찾기 (Enter)" />
        </StackItem>
        <Button label="찾기" variant="secondary" onClick={() => setQ(search)} />
        {q && (
          <Button
            label="찾기 지움"
            variant="ghost"
            onClick={() => {
              setSearch('');
              setQ('');
            }}
          />
        )}
      </HStack>
      <HStack gap={3} vAlign="center" wrap="wrap">
        <SegmentedControl label="보기" size="sm" value={view} onChange={v => setView(v as View)}>
          <SegmentedControlItem value="mail" label="메일" />
          <SegmentedControlItem value="threads" label="대화 묶음" />
        </SegmentedControl>
        <Pick label="계정" isLabelHidden variant="secondary" hasClear placeholder="모든 계정" options={conns.map(c => ({value: c.id, label: c.name}))} value={account} onChange={setAccount} />
        <CheckboxInput label="안 읽은 것만" value={unread} onChange={setUnread} />
      </HStack>
      <Grid columns={{minWidth: 320, max: 2}} gap={4} align="start">
        <VStack gap={2}>
          {!rows ? (
            <EmptyState title="읽는 중…" isCompact />
          ) : rows.length === 0 ? (
            <EmptyState
              title={q || unread || account ? '조건에 맞는 메일이 없습니다' : '메일이 없습니다'}
              description={conns.length ? '“지금 동기화”를 누르면 받은편지함의 최근 메일을 가져옵니다.' : '연결 계정에서 메일(IMAP)을 켜면 여기에 보입니다.'}
            />
          ) : (
            <Card padding={1}>
              <List hasDividers>
                {view === 'mail'
                  ? rows.map(m => <MailRow key={m.id} m={m} isSelected={open === m.id} onOpen={setOpen} />)
                  : rows.map(t => <ThreadRow key={t.id} t={t} isSelected={open === t.latest?.id} onOpen={setOpen} />)}
              </List>
            </Card>
          )}
          {rows && rows.length >= 300 && <Text type="supporting" color="secondary">최근 300개까지 보입니다. 찾기로 좁히세요.</Text>}
        </VStack>
        <AccountsPanel conns={conns} folders={folders.data ?? []} onError={setError} onDone={m => setSyncNote({ok: true, lines: [m]})} />
      </Grid>
      {open && <MailDetail key={open} id={open} onClose={() => setOpen(null)} onOpen={setOpen} />}
    </Page>
  );
}
