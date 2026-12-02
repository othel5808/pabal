// 확인함: 사용자가 결정할 일이 모이는 한 곳. 응답이 없어도 만료되지 않는다.
import {useState} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Card} from '@astryxdesign/core/Card';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Heading} from '@astryxdesign/core/Heading';
import {Link} from '@astryxdesign/core/Link';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {api, useData, type Row} from '../api';
import {Page, Time} from '../ui';

const KIND: Record<string, string> = {
  merge_approval: '반영 승인', attempts_exhausted: '시도 상한', protected_paths: '보호 경로', baseline_broken: '기준 실패', review_limit: '리뷰 상한',
  review_unparsable: '리뷰 판정 없음', merge_blocked: '반영 막힘', account_auth: '계정 인증', config_error: '오류', calendar_login: '캘린더 로그인',
  calendar_write: '일정 쓰기', email_send: '메일 보내기', email_unknown: '보냈는지 모름', mail_login: '메일 로그인',
};

/** 줄바꿈이 있는 글을 문단·줄 단위로 그대로 보여 준다. */
export function Prose({text}: {text: string}) {
  return (
    <VStack gap={2}>
      {text.split(/\n{2,}/).map((para, i) => (
        <VStack gap={0.5} key={i}>
          {para.split('\n').map((line, j) => (
            <Text key={j} display="block" wordBreak="break-word">
              {line}
            </Text>
          ))}
        </VStack>
      ))}
    </VStack>
  );
}

/** 선택지 단추와 메모 입력. 고르면 바로 처리한다. 각 선택이 무엇을 일으키는지 함께 보여 준다. */
export function InboxActions({item, onDone}: {item: Row; onDone?: () => void}) {
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const resolve = async (choice: string) => {
    setError(null);
    try {
      await api('POST', `/api/inbox/${item.id}/resolve`, {choice, note: note.trim() || undefined});
      onDone?.();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <VStack gap={3}>
      {error && <Banner status="error" title={error} />}
      <VStack gap={1}>
        {item.options.map((o: Row) => (
          <Text key={o.id} type="supporting" color="secondary" display="block">
            <Text type="supporting" weight="semibold" color="primary">
              {o.label}
            </Text>
            {` — ${o.effect}`}
          </Text>
        ))}
      </VStack>
      <TextInput label="메모 (선택)" description="다시 작업을 고르면 작업자에게 지시로 전달됩니다." value={note} onChange={setNote} placeholder="예: 테스트는 고치지 말고 구현만 수정" />
      <HStack gap={2} wrap="wrap">
        {item.options.map((o: Row, i: number) => (
          <Button key={o.id} label={o.label} variant={o.id === 'cancel' ? 'destructive' : i === 0 ? 'primary' : 'secondary'} clickAction={() => resolve(o.id)} />
        ))}
      </HStack>
    </VStack>
  );
}

function InboxCard({item}: {item: Row}) {
  const pending = item.status === 'pending';
  return (
    <Card>
      <VStack gap={3}>
        <HStack gap={2} vAlign="center">
          <Badge label={KIND[item.kind] ?? item.kind} variant={pending ? 'purple' : 'neutral'} />
          <StackItem size="fill">
            <Heading level={3}>{item.title}</Heading>
          </StackItem>
          <Time ms={item.created_at} />
        </HStack>
        {item.task_id && (
          <Text type="supporting" color="secondary">
            {item.project_name ? `${item.project_name} · ` : ''}
            <Link href={`#/tasks/${item.task_id}`}>{item.task_title ?? item.task_id}</Link>
          </Text>
        )}
        <Prose text={item.body} />
        {pending ? (
          <InboxActions item={item} />
        ) : (
          <Text type="supporting" color="secondary">
            처리됨: {item.options.find((o: Row) => o.id === item.resolution)?.label ?? item.resolution} · {item.resolved_by}
            {item.resolved_note ? ` · “${item.resolved_note}”` : ''}
          </Text>
        )}
      </VStack>
    </Card>
  );
}

export function InboxPage() {
  const [filter, setFilter] = useState('pending');
  const inbox = useData<Row[]>(`/api/inbox?status=${filter}`);
  const items = inbox.data ?? [];
  return (
    <Page
      title="확인함"
      description="사용자가 결정해야 하는 일은 모두 여기 모입니다. 답하지 않으면 실패 처리되지 않고 그대로 기다립니다."
      width={960}
      error={inbox.error}
      actions={
        <SegmentedControl label="보기" value={filter} onChange={setFilter}>
          <SegmentedControlItem value="pending" label="대기 중" />
          <SegmentedControlItem value="all" label="전체" />
        </SegmentedControl>
      }>
      {inbox.data && items.length === 0 ? (
        <EmptyState title={filter === 'pending' ? '결정할 일이 없습니다' : '확인 요청이 없습니다'} description="작업이 승인이나 판단을 필요로 하면 여기에 올라옵니다." />
      ) : (
        items.map(item => <InboxCard key={item.id} item={item} />)
      )}
    </Page>
  );
}
