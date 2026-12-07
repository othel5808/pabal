// 메일: 여러 연결 계정의 받은편지함(IMAP 사본)을 한 목록에서 읽는다. 읽기는 메일 서버의 어떤 것도 바꾸지 않는다(읽음 표시도).
// 9단계: 새 메일 쓰기 · 답장(초안으로 저장) · 초안 목록 · 보낸 기록. 보내기는 초안에서 "보내기" → 계정 · 받는이를 다시 보여 주는 확인 한 번 → SMTP.
//  에이전트가 쓴 초안 중 승인 대기인 것은 여기서도 보이고(작업 화면의 내 차례와 같은 선택지로 승인 · 거절할 수 있다), 사용자가 직접 보내도 된다(그 누름이 승인).
// AI 비서와 깃 저장소로 주고받는 편지("비서 우편함", Mailbox.tsx)와는 다른 것이다.
//
// 본문은 서버가 글로 준 것만 그린다(HTML을 그대로 그리지 않는다): 글 본문이 기본이고, HTML만 있는 메일은 서버가 글로 바꿔 준다.
// 그래서 바깥 그림 · 추적 그림 · 스크립트를 불러오지 않는다. 글 안의 주소(http · https · mailto)만 링크로 만들고, 링크 글은 실제 주소 그대로, 새 창으로 연다.
import {useState, type ReactNode} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {CheckboxInput} from '@astryxdesign/core/CheckboxInput';
import {Divider} from '@astryxdesign/core/Divider';
import {Drawer} from '@astryxdesign/core/Drawer';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Heading} from '@astryxdesign/core/Heading';
import {Icon} from '@astryxdesign/core/Icon';
import {Link} from '@astryxdesign/core/Link';
import {List, ListItem} from '@astryxdesign/core/List';
import {MetadataList, MetadataListItem} from '@astryxdesign/core/MetadataList';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {TextArea} from '@astryxdesign/core/TextArea';
import {TextInput} from '@astryxdesign/core/TextInput';
import {ArrowPathIcon, PaperClipIcon, PencilSquareIcon} from '@heroicons/react/24/outline';
import {api, fmtBytes, go, useData, type Row} from '../api';
import {Block, FormDialog, GroupTitle, Page, Pick, RowGroup, Time, useNarrow} from '../ui';
import {CopyMenu} from '../copy';
import {InboxActions} from '../components/MyTurn';
import {addrField, addrInput, addrsField} from '../addr';

type View = 'mail' | 'threads' | 'drafts' | 'sent';
const VIEW_LABEL: Record<View, string> = {mail: '메일', threads: '대화 묶음', drafts: '초안', sent: '보낸 기록'};
/** 넓은 폭에서 목록 칸의 가장 좁은 너비와 계정 칸의 너비(작업 화면과 같은 짜임). */
const MAIN_MIN = 'calc(var(--spacing-12) * 10)';
const SIDE_WIDTH = 'calc(var(--spacing-12) * 6)';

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
            {!m.seen && <Badge variant="neutral" label="안 읽음" />}
            {m.flagged && <Badge variant="warning" label="별표" />}
            {m.todo_suggestion && <Badge variant="neutral" label="할 일로?" />}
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
            {t.unread > 0 && <Badge variant="neutral" label={`안 읽음 ${t.unread}`} />}
            {t.has_attachments && <Icon icon={PaperClipIcon} size="sm" color="secondary" />}
          </HStack>
        </VStack>
      }
      onClick={() => onOpen(t.latest.id)}
    />
  );
}

/** 메일 하나 자세히: 머리 · 본문(글) · 첨부(요청할 때 내려받기) · 대화 묶음 · 할 일로. */
function MailDetail({id, onClose, onOpen, onReply}: {id: string; onClose: () => void; onOpen: (id: string) => void; onReply: (mail: Row) => void}) {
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
  // "할 일로" 제안(11단계): 받아들이면 그 메일과 연결된 할 일(제안의 제목 · 기한), 닫으면 다시 뜨지 않는다. 자동으로 만들지 않는다.
  const decide = async (what: 'accept' | 'dismiss') => {
    setBusy(true);
    setNote(null);
    try {
      const r = await api<Row>('POST', `/api/mail/${encodeURIComponent(id)}/suggestion/${what}`, {});
      setNote({ok: true, text: what === 'accept' ? `할 일을 만들었습니다: ${r.title}${r.due ? ` (기한 ${r.due})` : ''}` : '제안을 닫았습니다. 이 메일에는 다시 뜨지 않습니다.'});
      mail.reload();
    } catch (e) {
      setNote({ok: false, text: (e as Error).message});
    } finally {
      setBusy(false);
    }
  };
  const sug: Row | null = m?.todo_suggestion ?? null;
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
          {sug && (
            <Banner
              status="info"
              title={`할 일로 만들까요? “${sug.title}”${sug.due ? ` · 기한 ${sug.due}` : ''}`}
              description={`${sug.source === 'agent' ? '도우미의 판단' : '규칙으로 찾음'} — ${(sug.reasons as string[]).join(' · ')}`}
              endContent={
                <HStack gap={2} wrap="wrap">
                  <Button size="sm" variant="secondary" label="할 일로 만들기" isLoading={busy} onClick={() => decide('accept')} />
                  <Button size="sm" variant="secondary" label="제안 닫기" isDisabled={busy} onClick={() => decide('dismiss')} />
                </HStack>
              }
            />
          )}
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
            <Button label="답장" variant="primary" tooltip="이 메일에 답장할 초안을 씁니다(보내기 전에 받는이 · 계정을 다시 확인합니다)" onClick={() => onReply(m)} />
            <Button label="할 일로" variant="secondary" isLoading={busy} tooltip="이 메일과 연결된 할 일을 만듭니다(제목은 메일 제목)" onClick={makeTodo} />
            <Button label="닫기" variant="secondary" onClick={onClose} />
          </HStack>
          <Block title="본문" hint={m.body_source === 'html' ? 'HTML 메일을 글로 바꿔 보입니다. 그림(추적 그림 포함) · 스크립트는 불러오지 않습니다. 링크는 실제 주소 그대로, 새 창으로 열립니다.' : '링크는 실제 주소 그대로, 새 창으로 열립니다.'} actions={m.body ? <CopyMenu source={m.body} label="본문 복사" kind="text" /> : undefined}>
            <VStack gap={0}>
              <Divider />
              <VStack paddingBlock={3}>{m.body ? <MailText text={m.body} /> : <Text color="secondary">(본문 없음)</Text>}</VStack>
            </VStack>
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
              <List density="compact" hasDividers edge="outset">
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
            </Block>
          )}
        </VStack>
      )}
    </Drawer>
  );
}

// ── 9단계: 초안 · 보내기 ──

// 색은 상태에만: 승인 대기 · 알 수 없음(내가 볼 것)은 주황, 승인됨 · 보내는 중 · 보냄은 초록, 실패는 붉은색, 나머지는 흐린 색.
type BadgeVariant = 'neutral' | 'success' | 'warning' | 'error';
const DRAFT_BADGE: Record<string, BadgeVariant> = {draft: 'neutral', pending: 'warning', approved: 'success', sending: 'success', sent: 'success', failed: 'error', unknown: 'warning', discarded: 'neutral'};
const recipients = (d: Row) => [...(d.to ?? []), ...(d.cc ?? []), ...(d.bcc ?? [])] as Row[];
const addrs = (xs: Row[] | undefined) => (xs?.length ? xs.map(addr).join(', ') : '');

function DraftStatus({d}: {d: Row}) {
  return <Badge variant={DRAFT_BADGE[d.status] ?? 'neutral'} label={d.status_ko ?? d.status} />;
}

function DraftRow({d, onOpen, isSelected}: {d: Row; onOpen: (id: string) => void; isSelected: boolean}) {
  const to = recipients(d).map(a => a.name || a.address);
  return (
    <ListItem
      itemKey={d.id}
      align="first-line"
      isSelected={isSelected}
      label={
        <Text weight="semibold" wordBreak="break-word">
          {d.subject || '(제목 없음)'}
        </Text>
      }
      description={
        <VStack gap={0.5}>
          <Text type="supporting" color="secondary" wordBreak="break-word">
            {[to.length ? `받는이 ${to.slice(0, 3).join(', ')}${to.length > 3 ? ` 외 ${to.length - 3}명` : ''}` : '받는이 없음', d.connection_name].join(' · ')}
          </Text>
          {d.body && (
            <Text type="supporting" color="secondary" maxLines={1} wordBreak="break-word">
              {d.body}
            </Text>
          )}
        </VStack>
      }
      endContent={
        <VStack gap={1} hAlign="end">
          <Text type="supporting" color="secondary">{shortWhen(d.sent_at ?? d.updated_at)}</Text>
          <HStack gap={1} wrap="wrap" hAlign="end">
            <DraftStatus d={d} />
            {d.author === 'agent' && <Badge variant="neutral" label="에이전트" />}
          </HStack>
        </VStack>
      }
      onClick={() => onOpen(d.id)}
    />
  );
}

/** 새 메일 · 답장 · 고치기. 저장하면 초안이 된다(보내지 않는다). */
function ComposeDialog({conns, draft, reply, onClose, onSaved}: {conns: Row[]; draft?: Row | null; reply?: Row | null; onClose: () => void; onSaved: (d: Row) => void}) {
  const replyTo = reply ? (reply.reply_to?.[0] ?? reply.from) : null;
  const [account, setAccount] = useState<string | null>(draft?.connection_id ?? reply?.connection_id ?? (conns.length === 1 ? conns[0]!.id : null));
  // 칸에 채울 때는 쉼표가 든 이름을 따옴표로 싼다 — 저장할 때 한 사람으로 읽힌다.
  const [to, setTo] = useState(draft ? addrsField(draft.to) : replyTo ? addrField(replyTo) : '');
  const [cc, setCc] = useState(draft ? addrsField(draft.cc) : '');
  const [bcc, setBcc] = useState(draft ? addrsField(draft.bcc) : '');
  const [subject, setSubject] = useState(draft?.subject ?? (reply ? (/^\s*re\s*:/i.test(reply.subject ?? '') ? reply.subject : `Re: ${reply.subject ?? ''}`) : ''));
  const [body, setBody] = useState(draft?.body ?? '');
  const submit = async () => {
    const fields = {account, to: addrInput(to), cc: addrInput(cc), bcc: addrInput(bcc), subject, body};
    const d = draft ? await api<Row>('PATCH', `/api/mail/drafts/${encodeURIComponent(draft.id)}`, fields) : await api<Row>('POST', '/api/mail/drafts', {...fields, reply_to: reply?.id ?? null});
    onSaved(d);
  };
  const info = draft?.reply ?? (reply ? {subject: reply.subject, from: addr(reply.from)} : null);
  return (
    <FormDialog
      title={draft ? '초안 고치기' : reply ? '답장 쓰기' : '새 메일'}
      subtitle={`초안으로 저장합니다. 보내기는 저장한 뒤 초안에서 받는이 · 계정을 다시 확인하고 누릅니다.${draft?.pending_request ? ' 고치면 열려 있던 승인 요청은 무효가 됩니다.' : ''}`}
      isOpen
      width={640}
      onClose={onClose}
      submitLabel="초안 저장"
      onSubmit={submit}>
      {info && <Banner status="info" title={`답장 대상: ${info.subject || '(제목 없음)'}`} description={info.from || undefined} />}
      <Pick label="보내는 계정" options={conns.map(c => ({value: c.id, label: c.name}))} value={account} onChange={setAccount} placeholder="계정 고르기" />
      <TextInput label="받는이" value={to} onChange={setTo} placeholder="이름 <주소>, 주소 (여럿은 쉼표로)" />
      <TextInput label="참조" isOptional value={cc} onChange={setCc} />
      <TextInput label="숨은 참조" isOptional value={bcc} onChange={setBcc} />
      <TextInput label="제목" value={subject} onChange={setSubject} />
      <TextArea label="본문" value={body} onChange={setBody} />
    </FormDialog>
  );
}

/** 보내기 확인: 계정 · 받는이를 다시 보여 준다. 그 판(revision)만 보낸다 — 사이에 바뀌면 서버가 거절한다. */
function SendConfirm({d, onClose, onSent}: {d: Row; onClose: () => void; onSent: (d: Row) => void}) {
  return (
    <FormDialog
      title="이 메일을 보낼까요?"
      subtitle="보내면 되돌릴 수 없습니다. 받는이와 보내는 계정을 확인하세요."
      isOpen
      onClose={onClose}
      submitLabel="보내기"
      onSubmit={async () => onSent(await api<Row>('POST', `/api/mail/drafts/${encodeURIComponent(d.id)}/send`, {revision: d.revision}))}>
      <MetadataList>
        <MetadataListItem label="보내는 계정">{`${d.connection_name} <${d.from?.address ?? ''}>`}</MetadataListItem>
        <MetadataListItem label="받는이">{addrs(d.to) || '(없음)'}</MetadataListItem>
        {d.cc?.length > 0 && <MetadataListItem label="참조">{addrs(d.cc)}</MetadataListItem>}
        {d.bcc?.length > 0 && <MetadataListItem label="숨은 참조">{addrs(d.bcc)}</MetadataListItem>}
        <MetadataListItem label="제목">{d.subject || '(제목 없음)'}</MetadataListItem>
      </MetadataList>
      {d.pending_request?.unknown_recipients?.length > 0 && <Banner status="warning" title={`처음 보는 받는이: ${d.pending_request.unknown_recipients.join(', ')}`} description="대화에서 준 주소도, 주고받은 메일의 주소도 아닙니다. 맞는 주소인지 확인하세요." />}
    </FormDialog>
  );
}

/** 승인 대기인 에이전트 초안: 내 차례의 그 요청을 여기서도 답한다(같은 선택지). 채운 단추는 초안의 "보내기…" 하나라 여기 선택지는 채우지 않는다. */
function PendingApproval({inboxId}: {inboxId: string}) {
  const inbox = useData<Row[]>('/api/inbox?status=pending');
  const item = (inbox.data ?? []).find(i => i.id === inboxId);
  if (!item) return null;
  return (
    <VStack gap={2}>
      <Divider />
      <Text weight="semibold">에이전트가 보내기 승인을 기다립니다</Text>
      <InboxActions item={item} onDone={inbox.reload} primary={null} />
      <Divider />
    </VStack>
  );
}

/** 초안 하나 자세히: 상태 · 계정 · 받는이 · 본문, 보내기 · 고치기 · 버리기 · 복사. */
function DraftDetail({id, conns, onClose, onOpen, onOpenMail}: {id: string; conns: Row[]; onClose: () => void; onOpen: (id: string) => void; onOpenMail: (mailId: string) => void}) {
  const draft = useData<Row>(`/api/mail/drafts/${encodeURIComponent(id)}`);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState<{ok: boolean; text: string} | null>(null);
  const d = draft.data;
  const act = async (path: string, done: (r: Row) => void) => {
    setNote(null);
    try {
      done(await api<Row>('POST', `/api/mail/drafts/${encodeURIComponent(id)}/${path}`, {}));
      draft.reload();
    } catch (e) {
      setNote({ok: false, text: (e as Error).message});
    }
  };
  const canSend = d && ['draft', 'pending', 'failed'].includes(d.status);
  const canEdit = d && ['draft', 'pending', 'approved', 'failed'].includes(d.status);
  return (
    <Drawer isOpen onOpenChange={o => !o && onClose()} label="메일 초안" padding={4} experimental={{isFullWidthOnMobile: true}}>
      {!d ? (
        draft.error ? <Banner status="error" title="초안을 읽지 못했습니다" description={draft.error} /> : <EmptyState title="읽는 중…" isCompact />
      ) : (
        <VStack gap={4}>
          <VStack gap={1}>
            <Heading level={2}>{d.subject || '(제목 없음)'}</Heading>
            <HStack gap={1} wrap="wrap" vAlign="center">
              <DraftStatus d={d} />
              <Text type="supporting" color="secondary">{d.author === 'agent' ? `에이전트가 씀(${d.actor})` : '내가 씀'}</Text>
            </HStack>
          </VStack>
          {note && <Banner status={note.ok ? 'success' : 'error'} title={note.text} isDismissable onDismiss={() => setNote(null)} />}
          {d.status === 'unknown' && <Banner status="warning" title="보냈는지 알 수 없습니다" description={`같은 메일이 두 번 가지 않게 다시 보내지 않습니다. 보낸편지함에서 메시지 ID ${d.message_id ?? ''}로 확인하고, 나가지 않았으면 "새 초안으로 복사"로 다시 보내세요.`} />}
          {d.status === 'failed' && <Banner status="error" title="보내지 못했습니다(나가지 않음)" description={d.error ?? undefined} />}
          {d.status === 'sent' && d.error && <Banner status="warning" title="일부 받는이를 서버가 거절했습니다" description={d.error} />}
          {d.last_decision?.status === 'rejected' && d.status === 'draft' && <Banner status="info" title="보내기 요청을 거절했습니다" description={d.last_decision.note ?? undefined} />}
          {d.pending_request?.unknown_recipients?.length > 0 && <Banner status="warning" title={`처음 보는 받는이: ${d.pending_request.unknown_recipients.join(', ')}`} description="대화에서 준 주소도, 답장 대상 · 주고받은 메일의 주소도 아닙니다. 에이전트가 지어냈거나 메일 글에서 가져온 주소일 수 있습니다." />}
          {d.status === 'pending' && d.pending_request?.inbox_id && <PendingApproval inboxId={d.pending_request.inbox_id} />}
          <MetadataList>
            <MetadataListItem label="보내는 계정">{`${d.connection_name} <${d.from?.address ?? ''}>`}</MetadataListItem>
            <MetadataListItem label="받는이">{addrs(d.to) || '(없음)'}</MetadataListItem>
            {d.cc?.length > 0 && <MetadataListItem label="참조">{addrs(d.cc)}</MetadataListItem>}
            {d.bcc?.length > 0 && <MetadataListItem label="숨은 참조">{addrs(d.bcc)}</MetadataListItem>}
            {d.reply && <MetadataListItem label="답장 대상">{`${d.reply.subject || '(제목 없음)'} — ${d.reply.from ?? ''}`}</MetadataListItem>}
            {d.sent_at && <MetadataListItem label="보낸 때">{longWhen(d.sent_at)}</MetadataListItem>}
            {d.message_id && <MetadataListItem label="메시지 ID">{d.message_id}</MetadataListItem>}
          </MetadataList>
          <HStack gap={2} wrap="wrap">
            {canSend && <Button label="보내기…" variant="primary" onClick={() => setConfirming(true)} />}
            {canEdit && <Button label="고치기" variant="secondary" onClick={() => setEditing(true)} />}
            {canEdit && <Button label="버리기" variant="ghost" onClick={() => act('discard', () => setNote({ok: true, text: '초안을 버렸습니다.'}))} />}
            {['sent', 'unknown', 'failed', 'discarded'].includes(d.status) && <Button label="새 초안으로 복사" variant="secondary" onClick={() => act('copy', r => onOpen(r.id))} />}
            {d.reply_to_mail_id && <Button label="원래 메일" variant="ghost" onClick={() => onOpenMail(d.reply_to_mail_id)} />}
          </HStack>
          <Block title="본문">
            <VStack gap={0}>
              <Divider />
              <VStack paddingBlock={3}>{d.body ? <MailText text={d.body} /> : <Text color="secondary">(본문 없음)</Text>}</VStack>
            </VStack>
          </Block>
        </VStack>
      )}
      {editing && d && <ComposeDialog conns={conns} draft={d} onClose={() => setEditing(false)} onSaved={() => draft.reload()} />}
      {confirming && d && (
        <SendConfirm
          d={d}
          onClose={() => setConfirming(false)}
          onSent={r => {
            setNote(r.status === 'sent' ? {ok: true, text: '보냈습니다.'} : {ok: false, text: r.status === 'unknown' ? '보냈는지 알 수 없습니다. 다시 보내지 않습니다.' : `보내지 못했습니다: ${r.error ?? r.status}`});
            draft.reload();
          }}
        />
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
    <VStack gap={2}>
      {conns.length === 0 ? (
        <VStack gap={2}>
          <GroupTitle title="메일 계정" />
          <EmptyState isCompact title="메일을 쓰는 연결 계정이 없습니다" description="연결 계정에서 메일(IMAP)을 켜고 앱 비밀번호를 넣으세요." actions={<Button label="연결 계정 화면" variant="secondary" onClick={() => go('settings/connections')} />} />
        </VStack>
      ) : (
        <RowGroup title="메일 계정" count={conns.length}>
          {conns.map(c => {
            const fs = folders.filter(f => f.connection_id === c.id && f.sync);
            const hasOlder = fs.some(f => f.has_older);
            return (
              <VStack key={c.id} gap={2}>
                <HStack gap={2} vAlign="center" wrap="wrap">
                  <StackItem size="fill">
                    <Text weight="semibold" wordBreak="break-word">{c.name}</Text>
                  </StackItem>
                  {c.status === 'login_required' ? <Badge variant="error" label="로그인 필요" /> : c.status === 'disabled' ? <Badge variant="neutral" label="꺼 둠" /> : c.mail_last_sync_error ? <Badge variant="error" label="동기화 실패" /> : <Badge variant="success" label="정상" />}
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
                  {c.status === 'login_required' && <Button size="sm" variant="secondary" label="비밀값 넣기" onClick={() => go('settings/connections')} />}
                  {hasOlder && <Button size="sm" variant="ghost" label="더 오래된 메일 가져오기" isLoading={busy === c.id} onClick={() => older(c)} />}
                </HStack>
              </VStack>
            );
          })}
        </RowGroup>
      )}
      <Text type="supporting" color="secondary">받은편지함만 동기화합니다. 처음에는 최근 메일만 가져옵니다.</Text>
    </VStack>
  );
}

/** mailId: 주소(#/mail/<메일 ID>)로 바로 열 메일(할 일의 "연결된 메일" 링크 등). */
export function MailPage({mailId = null}: {mailId?: string | null} = {}) {
  const [view, setView] = useState<View>('mail');
  const [account, setAccount] = useState<string | null>(null);
  const [unread, setUnread] = useState(false);
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(mailId);
  const [openDraft, setOpenDraft] = useState<string | null>(null);
  const [compose, setCompose] = useState<{reply: Row | null} | null>(null);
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
  const drafts = useData<Row[]>(`/api/mail/drafts?box=${view === 'sent' ? 'sent' : 'drafts'}${account ? `&account=${encodeURIComponent(account)}` : ''}`);
  const isDraftView = view === 'drafts' || view === 'sent';
  // 승인 대기 중인 에이전트 메일은 보낸 기록(sent)을 볼 때도 알린다 — 그때는 초안 목록을 따로 읽는다.
  const pendingDrafts = useData<Row[]>(view === 'sent' ? `/api/mail/drafts?box=drafts${account ? `&account=${encodeURIComponent(account)}` : ''}` : null);
  const pendingAgent = ((view === 'sent' ? pendingDrafts.data : drafts.data) ?? []).filter(d => d.status === 'pending' && d.author === 'agent');
  const connections = useData<Row[]>('/api/connections');
  const folders = useData<Row[]>('/api/mail-folders');
  const conns = (connections.data ?? []).filter(c => c.mail);
  const needLogin = conns.filter(c => c.status === 'login_required');
  const rows = view === 'mail' ? mails.data : view === 'threads' ? threads.data : drafts.data;
  const isNarrow = useNarrow();
  const summary = [
    rows ? `${VIEW_LABEL[view]} ${rows.length}${rows.length >= 300 ? '+' : ''}` : null,
    `계정 ${conns.length}`,
    pendingAgent.length ? `승인 대기 ${pendingAgent.length}` : null,
    needLogin.length ? `로그인 필요 ${needLogin.length}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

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

  const list = (
    <VStack gap={2}>
      {!rows ? (
        <EmptyState title="읽는 중…" isCompact />
      ) : rows.length === 0 && isDraftView ? (
        <EmptyState title={view === 'sent' ? '보낸 기록이 없습니다' : '초안이 없습니다'} description={view === 'sent' ? '보낸 메일 · 보냈는지 모르는 메일이 여기에 남습니다.' : '“새 메일”이나 메일의 “답장”으로 초안을 씁니다. 에이전트가 쓴 초안도 여기에 보입니다.'} />
      ) : rows.length === 0 ? (
        <EmptyState
          title={q || unread || account ? '조건에 맞는 메일이 없습니다' : '메일이 없습니다'}
          description={conns.length ? '“지금 동기화”를 누르면 받은편지함의 최근 메일을 가져옵니다.' : '연결 계정에서 메일(IMAP)을 켜면 여기에 보입니다.'}
        />
      ) : (
        <VStack gap={1}>
          <GroupTitle title={VIEW_LABEL[view]} count={rows.length} />
          <VStack gap={0}>
            <Divider />
            <List hasDividers edge="outset">
              {view === 'mail'
                ? rows.map(m => <MailRow key={m.id} m={m} isSelected={open === m.id} onOpen={setOpen} />)
                : view === 'threads'
                  ? rows.map(t => <ThreadRow key={t.id} t={t} isSelected={open === t.latest?.id} onOpen={setOpen} />)
                  : rows.map(d => <DraftRow key={d.id} d={d} isSelected={openDraft === d.id} onOpen={setOpenDraft} />)}
            </List>
          </VStack>
        </VStack>
      )}
      {rows && rows.length >= 300 && <Text type="supporting" color="secondary">최근 300개까지 보입니다. 찾기로 좁히세요.</Text>}
    </VStack>
  );
  // 넓은 폭: 왼쪽 메일 목록, 오른쪽 계정. 나란히 못 설 만큼 좁으면(중간 폭) 계정 칸이 아래로 내려간다. 휴대전화 폭은 위아래로.
  const side = <AccountsPanel conns={conns} folders={folders.data ?? []} onError={setError} onDone={m => setSyncNote({ok: true, lines: [m]})} />;
  return (
    <Page
      title="메일"
      summary={summary}
      description="여러 연결 계정의 받은편지함을 한 목록에서 읽고, 초안을 써서 보냅니다. 읽기는 메일 서버의 메일을 바꾸지 않습니다(읽음 표시도). 보내기는 받는이 · 계정을 다시 확인한 뒤에만 나갑니다. AI 비서와 주고받는 편지는 “비서 우편함”에 있습니다."
      width={1100}
      error={(view === 'mail' ? mails.error : view === 'threads' ? threads.error : drafts.error) ?? connections.error}
      actions={
        <>
          <Button label="새 메일" variant="primary" icon={<Icon icon={PencilSquareIcon} size="sm" />} isDisabled={conns.length === 0} onClick={() => setCompose({reply: null})} />
          <Button label="지금 동기화" variant="secondary" icon={<Icon icon={ArrowPathIcon} size="sm" />} isLoading={syncing} onClick={syncNow} />
        </>
      }>
      {pendingAgent.length > 0 && (
        <Banner status="warning" title={`에이전트가 보내기 승인을 기다리는 메일 ${pendingAgent.length}통`} description="작업 화면의 “내 차례”에 있는 것과 같은 요청입니다. 초안을 열어 받는이 · 본문을 확인하고 승인하거나 거절하세요."
          endContent={<Button size="sm" variant="secondary" label="초안 보기" onClick={() => (pendingAgent.length === 1 ? setOpenDraft(pendingAgent[0]!.id) : setView('drafts'))} />}
        />
      )}
      {needLogin.length > 0 && (
        <Banner status="error" title={`로그인이 필요한 계정: ${needLogin.map(c => c.name).join(', ')}`} description="앱 비밀번호가 없거나 메일 서버가 받지 않았습니다. 그동안 이 계정은 동기화하지 않고, 이미 가져온 메일만 보입니다."
          endContent={<Button size="sm" variant="secondary" label="연결 계정 화면으로" onClick={() => go('settings/connections')} />}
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
      {!isDraftView && (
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
      )}
      <HStack gap={3} vAlign="center" wrap="wrap">
        <SegmentedControl label="보기" size="sm" value={view} onChange={v => setView(v as View)}>
          <SegmentedControlItem value="mail" label="메일" />
          <SegmentedControlItem value="threads" label="대화 묶음" />
          <SegmentedControlItem value="drafts" label="초안" />
          <SegmentedControlItem value="sent" label="보낸 기록" />
        </SegmentedControl>
        <Pick label="계정" isLabelHidden variant="secondary" hasClear placeholder="모든 계정" options={conns.map(c => ({value: c.id, label: c.name}))} value={account} onChange={setAccount} />
        {!isDraftView && <CheckboxInput label="안 읽은 것만" value={unread} onChange={setUnread} />}
      </HStack>
      {isNarrow ? (
        <VStack gap={6}>
          {list}
          {side}
        </VStack>
      ) : (
        <HStack gap={8} vAlign="start" wrap="wrap">
          <StackItem size="fill" style={{minWidth: MAIN_MIN, flexBasis: 0}}>
            {list}
          </StackItem>
          <VStack width={SIDE_WIDTH}>{side}</VStack>
        </HStack>
      )}
      {open && <MailDetail key={open} id={open} onClose={() => setOpen(null)} onOpen={setOpen} onReply={m => setCompose({reply: m})} />}
      {openDraft && <DraftDetail key={openDraft} id={openDraft} conns={conns} onClose={() => setOpenDraft(null)} onOpen={setOpenDraft} onOpenMail={mailId => {
            setOpenDraft(null);
            setOpen(mailId);
          }} />}
      {compose && (
        <ComposeDialog
          conns={conns}
          reply={compose.reply}
          onClose={() => setCompose(null)}
          onSaved={d => {
            setOpen(null);
            setView('drafts');
            setOpenDraft(d.id);
            drafts.reload();
          }}
        />
      )}
    </Page>
  );
}
