// 대화: 하네스 본체와 직접 일하는 창구. 요청은 서버의 큐에서 처리되므로 창을 닫아도 계속되고, 다른 기기에서 이어 볼 수 있다.
import {useEffect, useMemo, useRef, useState} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Card} from '@astryxdesign/core/Card';
import {ChatComposer} from '@astryxdesign/core/Chat';
import {CodeBlock} from '@astryxdesign/core/CodeBlock';
import {Collapsible} from '@astryxdesign/core/Collapsible';
import {Divider} from '@astryxdesign/core/Divider';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Heading} from '@astryxdesign/core/Heading';
import {Layout, LayoutContent, LayoutFooter, LayoutHeader, LayoutPanel} from '@astryxdesign/core/Layout';
import {List, ListItem} from '@astryxdesign/core/List';
import {Markdown} from '@astryxdesign/core/Markdown';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {StatusDot} from '@astryxdesign/core/StatusDot';
import {Text} from '@astryxdesign/core/Text';
import {api, go, useData, type Row} from '../api';
import {FormDialog, Pick, Time} from '../ui';
import {InboxActions, Prose} from './Inbox';

const MODES: Record<string, {label: string; description: string}> = {
  plan: {label: '계획', description: '읽기만 한다. 바꾸려는 내용을 계획으로 설명한다.'},
  ask: {label: '묻기', description: '파일 수정·명령 실행마다 승인을 받는다.'},
  edit: {label: '수정 자동', description: '작업 폴더 안 파일 수정은 자동, 명령 실행은 승인.'},
  auto: {label: '자동', description: '명령 실행까지 자동. 외부 공개·되돌리기 어려운 동작만 승인.'},
};
const STATUS: Record<string, {label: string; dot: 'success' | 'warning' | 'error' | 'accent' | 'neutral'}> = {
  idle: {label: '대기', dot: 'neutral'},
  running: {label: '실행 중', dot: 'accent'},
  waiting_approval: {label: '승인 대기', dot: 'warning'},
  waiting_account: {label: '계정 대기', dot: 'warning'},
  error: {label: '오류', dot: 'error'},
};

function NewSessionDialog({isOpen, onClose}: {isOpen: boolean; onClose: () => void}) {
  const profiles = useData<Row[]>(isOpen ? '/api/profiles' : null);
  const projects = useData<Row[]>(isOpen ? '/api/projects' : null);
  const native = (profiles.data ?? []).filter(p => p.runner === 'native');
  const [profile, setProfile] = useState<string | null>(null);
  const [project, setProject] = useState<string | null>(null);
  const [mode, setMode] = useState<string | null>(null);
  const chosen = native.find(p => p.id === (profile ?? native[0]?.id));
  return (
    <FormDialog
      title="새 대화"
      subtitle="에이전트가 고른 폴더에서 도구를 써서 일합니다."
      isOpen={isOpen}
      onClose={onClose}
      submitLabel="시작"
      onSubmit={async () => {
        const s = await api<Row>('POST', '/api/sessions', {profile: profile ?? native[0]?.id ?? '', project, permission_mode: mode ?? undefined});
        go(`chat/${s.id}`);
      }}>
      {profiles.data && native.length === 0 && (
        <Banner status="warning" title="대화에 쓸 프로필이 없습니다" description="계정 화면에서 native 실행기 계정(Anthropic·OpenAI 호환·Ollama)을 추가하고, 프로필 화면에서 native 프로필을 만드세요." />
      )}
      <Pick label="프로필" options={native.map(p => ({value: p.id, label: p.name, description: p.model}))} value={profile ?? native[0]?.id ?? null} onChange={setProfile} />
      <Pick label="프로젝트" description="고르면 그 폴더에서 일합니다. 비우면 기본 작업 공간에서 시작합니다." options={(projects.data ?? []).map(p => ({value: p.id, label: p.name, description: p.path}))} value={project} onChange={setProject} hasClear placeholder="기본 작업 공간" />
      <Pick
        label="승인 방식"
        description={MODES[mode ?? chosen?.permission_mode ?? 'ask']?.description}
        options={Object.entries(MODES).map(([value, m]) => ({value, label: m.label, description: m.description}))}
        value={mode ?? chosen?.permission_mode ?? 'ask'}
        onChange={setMode}
      />
    </FormDialog>
  );
}

/** 도구 호출 한 줄과, 펼치면 보이는 입력·결과. */
function ToolCall({use, result}: {use: Row; result: Row | undefined}) {
  const input = use.input ?? {};
  const head = use.name === 'bash' ? `$ ${input.command ?? ''}` : `${use.name} ${input.path ?? input.pattern ?? input.url ?? input.title ?? input.name ?? ''}`;
  return (
    <Collapsible
      defaultIsOpen={false}
      chevronPosition="start"
      trigger={
        <HStack gap={2} vAlign="center">
          <StatusDot variant={!result ? 'accent' : result.is_error ? 'error' : 'success'} label={!result ? '실행 중' : result.is_error ? '실패' : '완료'} isPulsing={!result} />
          <Text type="code" maxLines={1}>
            {head.replace(/\s+/g, ' ').slice(0, 160)}
          </Text>
        </HStack>
      }>
      <VStack gap={2}>
        {use.name !== 'bash' && <CodeBlock code={JSON.stringify(input, null, 2)} language="json" hasCopyButton={false} hasLanguageLabel={false} maxHeight={220} />}
        {result && <CodeBlock code={String(result.content)} isWrapped hasLanguageLabel={false} maxHeight={320} />}
      </VStack>
    </Collapsible>
  );
}

const TODO: Record<string, string> = {pending: '남음', doing: '하는 중', done: '끝', blocked: '막힘'};

function Transcript({detail, live}: {detail: Row; live: string}) {
  const results = useMemo(() => {
    const map = new Map<string, Row>();
    for (const m of detail.messages as Row[]) for (const b of m.content as Row[]) if (b.type === 'tool_result') map.set(b.tool_use_id, b);
    return map;
  }, [detail.messages]);
  const messages = detail.messages as Row[];
  return (
    <VStack gap={4}>
      {messages.map(m => {
        const blocks = m.content as Row[];
        if (m.role === 'user') {
          const raw = blocks.filter(b => b.type === 'text').map(b => b.text).join('\n').replace(/^<환경>[\s\S]*?<\/환경>\s*/, '');
          // 하네스가 이 요청에 붙인 안내(맞는 스킬·관련 교훈)는 사용자의 말과 따로 보여 준다.
          const hint = /<하네스 안내>\n?([\s\S]*?)\n?<\/하네스 안내>/.exec(raw)?.[1];
          const text = raw.replace(/\s*<하네스 안내>[\s\S]*?<\/하네스 안내>\s*/, '');
          if (!text) return null;
          if (m.kind === 'summary')
            return (
              <Banner key={m.id} status="info" title={`대화가 길어져 앞부분 ${m.meta.replaced ?? ''}개 메시지를 요약으로 바꿨습니다 (원문은 그대로 남아 있습니다)`}>
                <Prose text={text} />
              </Banner>
            );
          if (text.startsWith('[하네스]'))
            return (
              <Text key={m.id} type="supporting" color="secondary">
                {text}
              </Text>
            );
          if (hint)
            return (
              <VStack key={m.id} gap={1} hAlign="end">
                <Card variant="muted" maxWidth="80%" padding={3}>
                  <Prose text={text} />
                </Card>
                <Text type="supporting" color="secondary">
                  {`하네스가 붙인 안내 — ${hint.replace(/\s+/g, ' ').slice(0, 220)}`}
                </Text>
              </VStack>
            );
          return (
            <HStack key={m.id} hAlign="end">
              <Card variant="muted" maxWidth="80%" padding={3}>
                <Prose text={text} />
              </Card>
            </HStack>
          );
        }
        return (
          <VStack key={m.id} gap={2}>
            {blocks.map((b, i) =>
              b.type === 'text' && b.text ? (
                <Markdown key={i} contentWidth="100%" headingLevelStart={3}>
                  {b.text}
                </Markdown>
              ) : b.type === 'tool_use' ? (
                <ToolCall key={i} use={b} result={results.get(b.id)} />
              ) : b.type === 'thinking' && b.thinking ? (
                <Text key={i} type="supporting" color="secondary">
                  {String(b.thinking).slice(0, 400)}
                </Text>
              ) : null,
            )}
            {m.meta?.stop === 'refusal' && <Badge variant="warning" label="모델이 요청을 거절함" />}
          </VStack>
        );
      })}
      {live && (
        <Markdown contentWidth="100%" headingLevelStart={3} isStreaming>
          {live}
        </Markdown>
      )}
    </VStack>
  );
}

function Conversation({id}: {id: string}) {
  const detail = useData<Row>(`/api/sessions/${id}`);
  const [draft, setDraft] = useState('');
  const [live, setLive] = useState('');
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLElement>(null);
  const d = detail.data;

  // 글자 조각은 실시간으로 받아 보여 주고, 메시지가 저장되면 서버에서 다시 읽는다.
  useEffect(() => {
    const es = new EventSource(`/api/sessions/${id}/stream`);
    es.onmessage = e => {
      const ev = JSON.parse(e.data);
      if (ev.type === 'text') setLive(t => t + ev.delta);
      else {
        if (ev.type === 'assistant') setLive('');
        detail.reload();
      }
    };
    return () => es.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useEffect(() => {
    if (d && d.status !== 'running') setLive('');
  }, [d?.status, d]);
  const count = d?.messages.length ?? 0;
  useEffect(() => {
    bottom.current?.scrollIntoView({block: 'end'});
  }, [count, live]);

  if (detail.error && !d) return <Layout content={<LayoutContent><Banner status="error" title={detail.error} /></LayoutContent>} />;
  if (!d) return <Layout content={<LayoutContent>{null}</LayoutContent>} />;
  const st = STATUS[d.status] ?? STATUS.idle!;
  const busy = d.status === 'running' || d.status === 'waiting_approval' || d.turns.some((t: Row) => t.status === 'queued' || t.status === 'running');
  const send = async (text: string) => {
    if (!text.trim()) return;
    setError(null);
    try {
      await api('POST', `/api/sessions/${id}/messages`, {text});
      setDraft('');
      detail.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Layout
      height="fill"
      contentWidth={900}
      header={
        <LayoutHeader hasDivider padding={3}>
          <HStack gap={3} vAlign="center">
            <StackItem size="fill">
              <VStack gap={0.5}>
                <Heading level={2} maxLines={1}>
                  {d.title}
                </Heading>
                <Text type="supporting" color="secondary" maxLines={1}>
                  {`${d.profile?.name} · ${d.model} · ${d.project?.name ?? '기본 작업 공간'} · ${d.cwd} · 토큰 ${d.input_tokens.toLocaleString()}/${d.output_tokens.toLocaleString()}`}
                </Text>
              </VStack>
            </StackItem>
            <HStack gap={2} vAlign="center">
              <StatusDot variant={st.dot} label={st.label} isPulsing={d.status === 'running'} />
              <Text type="supporting" textWrap="nowrap">
                {st.label}
              </Text>
            </HStack>
            <Pick label="승인 방식" isLabelHidden variant="secondary" options={Object.entries(MODES).map(([value, m]) => ({value, label: `승인: ${m.label}`, description: m.description}))} value={d.permission_mode} onChange={async v => { await api('PATCH', `/api/sessions/${id}`, {permission_mode: v}); detail.reload(); }} />
          </HStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={4}>
          <VStack gap={4}>
            {d.messages.length === 0 && !live && <EmptyState title="무엇을 할까요?" description={`${d.cwd} 에서 파일을 읽고 고치고 명령을 실행합니다. 승인 방식은 위에서 바꿀 수 있습니다.`} isCompact />}
            <Transcript detail={d} live={live} />
            {d.children.length > 0 && (
              <Text type="supporting" color="secondary">
                하위·검토 에이전트: {d.children.map((c: Row) => `${c.title} (${STATUS[c.status]?.label ?? c.status})`).join(' · ')}
              </Text>
            )}
            {(d.state?.todo ?? []).length > 0 && (
              <Card padding={3}>
                <VStack gap={1}>
                  <Text type="label">{`할 일 ${d.state.todo.filter((i: Row) => i.status === 'done').length}/${d.state.todo.length}`}</Text>
                  {d.state.todo.map((i: Row, k: number) => (
                    <HStack key={k} gap={2} vAlign="center">
                      <StatusDot variant={i.status === 'done' ? 'success' : i.status === 'doing' ? 'accent' : i.status === 'blocked' ? 'warning' : 'neutral'} label={TODO[i.status] ?? i.status} isPulsing={i.status === 'doing' && d.status === 'running'} />
                      <Text color={i.status === 'done' ? 'secondary' : undefined}>{i.text}</Text>
                      {i.status === 'blocked' && <Badge variant="warning" label="결정 필요" />}
                    </HStack>
                  ))}
                </VStack>
              </Card>
            )}
            {d.state?.last_verify && d.status === 'idle' && (
              <HStack gap={2} vAlign="center">
                <Badge variant={d.state.last_verify.passed ? 'success' : 'error'} label={d.state.last_verify.passed ? '시스템 검증 통과' : '시스템 검증 실패'} />
                <Text type="supporting" color="secondary">{`${d.state.last_verify.commands.join(' · ')} — 에이전트의 보고가 아니라 하네스가 직접 돌린 결과입니다`}</Text>
              </HStack>
            )}
            {d.inbox.map((item: Row) => (
              <Banner key={item.id} status="warning" title={item.title} collapsible={{defaultIsOpen: true}}>
                <VStack gap={3}>
                  <Prose text={item.body} />
                  <Divider />
                  <InboxActions item={item} onDone={detail.reload} />
                </VStack>
              </Banner>
            ))}
            {(d.status === 'waiting_account' || d.status === 'error') && <Banner status={d.status === 'error' ? 'error' : 'warning'} title={d.status === 'error' ? '요청이 실패했습니다' : '계정을 기다리는 중입니다'} description={d.status_reason} />}
            {d.status === 'idle' && d.status_reason && (
              <Text type="supporting" color="secondary">
                {d.status_reason}
              </Text>
            )}
            <HStack ref={bottom} />
          </VStack>
        </LayoutContent>
      }
      footer={
        <LayoutFooter>
          <ChatComposer
            value={draft}
            onChange={setDraft}
            onSubmit={send}
            placeholder={busy ? '지금 요청이 끝나면 이어서 처리합니다…' : '무엇을 할지 적으세요'}
            isStopShown={busy}
            onStop={async () => { await api('POST', `/api/sessions/${id}/stop`, {}); detail.reload(); }}
            status={error ? {type: 'error', message: error} : undefined}
          />
        </LayoutFooter>
      }
    />
  );
}

export function ChatPage({sessionId}: {sessionId: string | null}) {
  const sessions = useData<Row[]>('/api/sessions?kind=chat');
  const [isNew, setNew] = useState(false);
  const list = sessions.data ?? [];
  return (
    <>
      <Layout
        height="fill"
        start={
          <LayoutPanel width={300} hasDivider padding={2}>
            <VStack gap={2}>
              <Button label="새 대화" variant="primary" onClick={() => setNew(true)} />
              <List density="compact">
                {list.map(s => (
                  <ListItem
                    key={s.id}
                    label={s.title}
                    description={`${s.profile_name}${s.project_name ? ` · ${s.project_name}` : ''}`}
                    href={`#/chat/${s.id}`}
                    isSelected={s.id === sessionId}
                    endContent={s.pending_inbox ? <Badge variant="purple" label="확인" /> : s.status !== 'idle' ? <StatusDot variant={STATUS[s.status]?.dot ?? 'neutral'} label={STATUS[s.status]?.label ?? s.status} isPulsing={s.status === 'running'} /> : <Time ms={s.updated_at} />}
                  />
                ))}
              </List>
              {sessions.data && list.length === 0 && (
                <Text type="supporting" color="secondary">
                  아직 대화가 없습니다.
                </Text>
              )}
            </VStack>
          </LayoutPanel>
        }
        content={
          sessionId ? (
            <Conversation key={sessionId} id={sessionId} />
          ) : (
            <LayoutContent>
              <EmptyState
                title="에이전트와 대화하기"
                description="대화는 서버의 큐에서 처리됩니다. 창을 닫아도 진행되고, 승인이 필요하면 확인함에 올라옵니다. 터미널에서는 iris chat 으로 같은 세션을 이어 갈 수 있습니다."
                actions={<Button label="새 대화" variant="primary" onClick={() => setNew(true)} />}
              />
              {sessions.error && <Banner status="error" title={sessions.error} />}
            </LayoutContent>
          )
        }
      />
      <NewSessionDialog isOpen={isNew} onClose={() => setNew(false)} />
    </>
  );
}
