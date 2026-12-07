// 우편함: 사용자의 AI 비서와 깃 저장소로 주고받는 편지. 연결 · 받은 편지 처리(답장 · 보관 · 대화에 전달) · 편지 쓰기.
import {useState, type ReactNode} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {CheckboxInput} from '@astryxdesign/core/CheckboxInput';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {MetadataList, MetadataListItem} from '@astryxdesign/core/MetadataList';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Table, pixel, type TableColumn} from '@astryxdesign/core/Table';
import {Text} from '@astryxdesign/core/Text';
import {TextArea} from '@astryxdesign/core/TextArea';
import {TextInput} from '@astryxdesign/core/TextInput';
import {api, useData, type Row} from '../api';
import {Block, CodeText, FormDialog, Page, Pick, Time, narrowColumns, useNarrow} from '../ui';
import {Prose} from '../components/MyTurn';

// 색은 상태에만: 내 차례는 주황, 처리 중 · 올리는 중은 초록, 실패는 붉은색, 나머지는 흐린 색.
type Variant = 'success' | 'warning' | 'error' | 'neutral';
const LETTER: Record<string, {label: string; variant: Variant}> = {
  new: {label: '새 편지', variant: 'neutral'},
  inbox: {label: '내 차례에 있음', variant: 'warning'},
  forwarded: {label: '대화에서 처리 중', variant: 'success'},
  done: {label: '보관 대기', variant: 'neutral'},
  archived: {label: '보관됨', variant: 'neutral'},
  failed: {label: '처리 실패', variant: 'error'},
};
const OUT: Record<string, {label: string; variant: Variant}> = {
  pending: {label: '내 차례 승인 대기', variant: 'warning'},
  approved: {label: '올리는 중', variant: 'success'},
  failed: {label: '보내지 못함', variant: 'error'},
};

/** 머리말의 시각(2026-12-02T18:01:00+09:00)을 짧게. */
const when = (iso: string): string => (iso ? iso.replace('T', ' ').slice(0, 16) : '-');

/** 편지 하나를 읽고 처리한다. 받은 편지면 답장 · 보관 · 대화에 전달을 고를 수 있다. */
function LetterDialog({letter, sessions, onClose, onDone}: {letter: Row | null; sessions: Row[]; onClose: () => void; onDone: () => void}) {
  const full = useData<Row>(letter ? `/api/mailbox/letter?path=${encodeURIComponent(letter.path)}` : null);
  const [reply, setReply] = useState('');
  const [target, setTarget] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!letter) return null;
  const incoming = letter.box === 'to-claude';
  const busy = letter.status === 'forwarded';
  const close = () => {
    setReply('');
    setTarget(null);
    setError(null);
    onClose();
  };
  const act = async (f: () => Promise<unknown>) => {
    setError(null);
    try {
      await f();
      onDone();
      close();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <FormDialog
      title={letter.subject}
      subtitle={`${letter.path}${letter.created ? ` · ${letter.created}` : ''}`}
      isOpen
      onClose={close}
      width={680}
      submitLabel={incoming && !busy ? '답장하고 보관' : '닫기'}
      onSubmit={async () => {
        if (!incoming || busy) return;
        if (!reply.trim()) throw new Error('답장 내용을 적어 주세요. 답장 없이 치우려면 "답장 없이 보관"을 누르세요.');
        await api('POST', '/api/mailbox/send', {subject: `Re: ${letter.subject}`, body: reply, reply_to: `archive/${letter.file}`});
        await api('POST', '/api/mailbox/ack', {path: letter.path});
        onDone();
      }}>
      {error && <Banner status="error" title={error} />}
      {letter.error && <Banner status="warning" title={letter.error} />}
      <MetadataList>
        <MetadataListItem label="보낸 이">{letter.from_name || letter.from || '-'}</MetadataListItem>
        {incoming && <MetadataListItem label="받는 이">{letter.session_title ?? (letter.to_session || '사용자')}</MetadataListItem>}
        {letter.reply_to && <MetadataListItem label="답장 대상"><CodeText text={letter.reply_to} wordBreak="break-word" /></MetadataListItem>}
      </MetadataList>
      {full.data ? <Prose text={full.data.body || '(빈 편지)'} /> : <Text color="secondary">{full.error ?? '읽는 중…'}</Text>}
      {incoming && busy && <Banner status="info" title="이 편지는 대화에서 처리 중입니다" description="그 대화의 답이 답장으로 가고, 끝나면 편지가 보관됩니다." />}
      {incoming && !busy && (
        <VStack gap={3}>
          <TextArea label="답장" value={reply} onChange={setReply} description="비서에게 보낼 글. 비밀번호 · 토큰 같은 값은 적지 마세요(저장소에 평문으로 남습니다)." />
          <HStack gap={2} vAlign="end" wrap="wrap">
            <Pick label="대화에 전달" options={sessions.map(s => ({value: s.id, label: s.title}))} value={target} onChange={setTarget} placeholder="대화 고르기" />
            <Button label="이 대화에 넘기기" variant="secondary" isDisabled={!target} clickAction={() => act(() => api('POST', '/api/mailbox/forward', {path: letter.path, session: target}))} />
            <Button label="답장 없이 보관" variant="secondary" clickAction={() => act(() => api('POST', '/api/mailbox/ack', {path: letter.path}))} />
          </HStack>
          <Text type="supporting" color="secondary">
            대화에 넘기면 편지가 그 대화에 요청으로 들어가고, 대화의 마지막 답이 비서에게 답장으로 갑니다. 편지는 사용자의 지시로 취급되지 않습니다.
          </Text>
        </VStack>
      )}
    </FormDialog>
  );
}

export function MailboxPage() {
  const box = useData<Row>('/api/mailbox');
  const sessions = useData<Row[]>('/api/sessions');
  const [path, setPath] = useState('');
  const [open, setOpen] = useState<Row | null>(null);
  const [isWriting, setIsWriting] = useState(false);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const isNarrow = useNarrow();
  const v = box.data;
  if (!v) return <Page title="비서 우편함" error={box.error}>{null}</Page>;
  const run = async (f: () => Promise<unknown>) => {
    setError(null);
    try {
      await f();
    } catch (e) {
      setError((e as Error).message);
    }
    box.reload();
  };
  const describe = '이메일이 아닙니다(이메일은 “메일” 화면). AI 비서(예: 피클)와 깃 저장소로 편지를 주고받습니다. 실시간 대화가 아니라 몇 분 단위로 오가는 편지입니다. 받는 대화가 적힌 편지는 그 대화에 요청으로 들어가고, 나머지는 작업 화면의 “내 차례”로 옵니다.';

  if (!v.enabled) {
    return (
      <Page title="비서 우편함" summary="연결 안 됨" description={describe} width={760}>
        {error && <Banner status="error" title={error} />}
        <Block title="연결" hint="Iris는 원격 주소나 인증을 다루지 않습니다. 이 컴퓨터에 받아 둔 폴더만 씁니다.">
          <VStack gap={3}>
            <Prose text={'1. 비서와 같이 쓰는 우편함 저장소(pickle-claude-bridge 형식: to-claude/ · to-pickle/ · archive/)를 이 컴퓨터에 받습니다 — git clone <주소> <폴더>\n2. 그 폴더의 전체 경로를 아래에 적고 연결합니다.\n3. 연결하면 1분마다 편지를 확인하고, 대화 명단(이름 · id · 프로젝트)을 저장소의 village/sessions.md 에 올립니다.'} />
            <HStack gap={2} vAlign="end">
              <StackItem size="fill">
                <TextInput label="우편함 저장소 폴더" value={path} onChange={setPath} placeholder="/Users/me/pickle-claude-bridge" />
              </StackItem>
              <Button label="연결" variant="primary" isDisabled={!path.trim()} clickAction={() => run(() => api('POST', '/api/mailbox/setup', {path: path.trim()}))} />
            </HStack>
          </VStack>
        </Block>
      </Page>
    );
  }

  const chats = (sessions.data ?? []).filter(s => s.kind === 'chat');
  const letters: Row[] = v.letters;
  const incoming = letters.filter(l => l.box === 'to-claude');
  const rest = letters.filter(l => l.box !== 'to-claude');
  const subjectCell = (l: Row) => <Button variant="ghost" size="sm" label={l.subject} onClick={() => setOpen(l)} />;
  /** 좁은 폭에서 빠지는 칸(받는 이 · 보낸 이 · 보낸 때)을 제목 아래 흐린 한 줄로 옮긴다. */
  const withLine = (title: ReactNode, line: string) => (
    <VStack gap={0.5}>
      {title}
      <Text type="supporting" color="secondary" wordBreak="break-word">{line}</Text>
    </VStack>
  );
  const toName = (l: Row): string => l.session_title ?? (l.to_session || '사용자');
  const inCols: TableColumn<Row>[] = [
    {key: 'subject', header: '제목', renderCell: subjectCell},
    {key: 'to', header: '받는 이', width: pixel(170), renderCell: l => l.session_title ?? (l.to_session || <Text color="secondary">사용자</Text>)},
    {key: 'status', header: '상태', width: pixel(170), renderCell: l => <Badge label={(LETTER[l.status] ?? LETTER.new!).label} variant={(LETTER[l.status] ?? LETTER.new!).variant} />},
    {key: 'created', header: '보낸 때', width: pixel(150), renderCell: l => <Text color="secondary">{when(l.created)}</Text>},
  ];
  const restCols: TableColumn<Row>[] = [
    {key: 'subject', header: '제목', renderCell: subjectCell},
    {key: 'box', header: '', width: pixel(110), renderCell: l => <Badge label={l.box === 'to-pickle' ? '보낸 편지' : '보관함'} variant="neutral" />},
    {key: 'from', header: '보낸 이', width: pixel(170), renderCell: l => l.from_name || l.from || '-'},
    {key: 'created', header: '보낸 때', width: pixel(150), renderCell: l => <Text color="secondary">{when(l.created)}</Text>},
  ];
  const outCols: TableColumn<Row>[] = [
    {key: 'subject', header: '제목', renderCell: o => o.subject},
    {key: 'from_name', header: '보낸 이', width: pixel(170), renderCell: o => o.from_name},
    {key: 'status', header: '상태', renderCell: o => (
      <HStack gap={2} vAlign="center" wrap="wrap">
        <Badge label={(OUT[o.status] ?? OUT.approved!).label} variant={(OUT[o.status] ?? OUT.approved!).variant} />
        {o.error && <Text color="secondary">{o.error}</Text>}
      </HStack>
    )},
    {key: 'x', header: '', width: pixel(110), align: 'end', renderCell: o => (o.status === 'pending' ? <Button size="sm" variant="ghost" label="내 차례" href="#/tasks" /> : <Button size="sm" variant="ghost" label="다시 보내기" clickAction={() => run(() => api('POST', `/api/mailbox/outbox/${o.id}/retry`, {}))} />)},
  ];

  return (
    <Page
      title="비서 우편함"
      summary={[`받은 편지 ${incoming.length}`, v.outbox.length ? `보내는 중 ${v.outbox.length}` : null, `보낸 편지 · 보관함 ${rest.length}`].filter(Boolean).join(' · ')}
      description={describe}
      actions={
        <HStack gap={2}>
          <Button label="지금 확인" variant="secondary" clickAction={() => run(() => api('POST', '/api/mailbox/pull', {}))} />
          <Button label="편지 쓰기" variant="primary" onClick={() => setIsWriting(true)} />
        </HStack>
      }>
      {error && <Banner status="error" title={error} />}
      {v.tampered.length > 0 && (
        <Banner
          status="error"
          title="편지가 아닌 파일이 원격에서 바뀌어 자동 처리를 멈췄습니다"
          description={`바뀐 파일: ${v.tampered.join(', ')}. 직접 바꾼 것이 맞는지 저장소에서 확인하세요. Iris는 이 저장소의 스크립트를 실행하지 않습니다.`}
          endContent={<Button size="sm" variant="secondary" label="확인했음 — 다시 처리" clickAction={() => run(() => api('POST', '/api/mailbox/trust', {}))} />}
        />
      )}
      {v.error && <Banner status="warning" title="저장소와 맞추지 못했습니다" description={v.error} />}
      <Block title="연결">
        <VStack gap={3}>
          <MetadataList>
            <MetadataListItem label="저장소 폴더"><CodeText text={v.repo} wordBreak="break-word" /></MetadataListItem>
            <MetadataListItem label="마지막 확인">{v.last_pull ? <Time ms={v.last_pull} /> : <Text color="secondary">아직 없음 — iris serve 가 1분마다 확인합니다</Text>}</MetadataListItem>
          </MetadataList>
          <CheckboxInput label="받는 대화가 적힌 편지를 그 대화에 자동으로 전달" description={`끄면 모든 편지가 내 차례로 옵니다. 켜도 같은 대화에 한 시간에 6통까지만 자동으로 넣습니다.`} value={Boolean(v.auto)} onChange={on => run(() => api('PATCH', '/api/settings', {mailbox_auto: on}))} />
          <CheckboxInput label="대화 명단을 저장소에 올리기" description="비서가 누구에게 보낼지 알 수 있게 대화의 이름 · id · 프로젝트를 village/sessions.md 에 올립니다." value={Boolean(v.roster)} onChange={on => run(() => api('PATCH', '/api/settings', {mailbox_roster: on}))} />
          <HStack gap={2} vAlign="end" wrap="wrap">
            <Pick label="에이전트가 먼저 쓰는 편지" options={[{value: 'ask', label: '내 차례에서 승인한 뒤 보냄'}, {value: 'auto', label: '바로 보냄'}]} value={v.send} onChange={send => send && run(() => api('PATCH', '/api/settings', {mailbox_send: send}))} />
            <Button label="연결 끊기" variant="ghost" clickAction={() => run(() => api('POST', '/api/mailbox/off', {}))} />
          </HStack>
        </VStack>
      </Block>
      <Block title="받은 편지" hint="제목을 누르면 읽고 답장하거나, 보관하거나, 대화에 넘길 수 있습니다.">
        <Table data={incoming} columns={narrowColumns(inCols, isNarrow, {subject: {renderCell: l => withLine(subjectCell(l), `받는 이 ${toName(l)} · ${when(l.created)}`)}, status: {}})} idKey="path" emptyState={<EmptyState title="처리할 편지가 없습니다" isCompact />} />
      </Block>
      {v.outbox.length > 0 && (
        <Block title="보내는 중">
          <Table data={v.outbox} columns={narrowColumns(outCols, isNarrow, {subject: {renderCell: o => withLine(<Text wordBreak="break-word">{o.subject}</Text>, `보낸 이 ${o.from_name || '-'}`)}, status: {}, x: {}})} idKey="id" />
        </Block>
      )}
      <Block title="보낸 편지 · 보관함" hint="최근 것부터.">
        <Table data={rest} columns={narrowColumns(restCols, isNarrow, {subject: {renderCell: l => withLine(subjectCell(l), `보낸 이 ${l.from_name || l.from || '-'} · ${when(l.created)}`)}, box: {}})} idKey="path" emptyState={<EmptyState title="아직 없습니다" isCompact />} />
      </Block>
      <LetterDialog letter={open} sessions={chats} onClose={() => setOpen(null)} onDone={box.reload} />
      <FormDialog
        title="비서에게 편지 쓰기"
        subtitle="저장소의 to-pickle/ 에 올라갑니다. 비서가 다음에 확인할 때 읽습니다."
        isOpen={isWriting}
        onClose={() => setIsWriting(false)}
        submitLabel="보내기"
        onSubmit={async () => {
          await api('POST', '/api/mailbox/send', {subject, body});
          setSubject('');
          setBody('');
          box.reload();
        }}>
        <TextInput label="제목" value={subject} onChange={setSubject} />
        <TextArea label="본문" value={body} onChange={setBody} description="비밀번호 · 토큰 같은 값은 적지 마세요(저장소에 평문으로 남습니다)." />
      </FormDialog>
    </Page>
  );
}
