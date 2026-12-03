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
import {Page, StatusBadge, Time} from '../ui';

const KIND: Record<string, string> = {
  merge_approval: '반영 승인', attempts_exhausted: '시도 상한', protected_paths: '보호 경로', baseline_broken: '기준 실패', review_limit: '리뷰 상한',
  review_unparsable: '리뷰 판정 없음', merge_blocked: '반영 막힘', account_auth: '계정 인증', config_error: '오류', calendar_login: '캘린더 로그인',
  calendar_write: '일정 쓰기', email_send: '메일 보내기', email_unknown: '보냈는지 모름', mail_login: '메일 로그인',
  lesson_guard: '가드 제안', lesson_revert: '교훈 되돌리기', task_proposal: '작업 제안', schedule_proposal: '예약 제안', skill_proposal: '스킬 제안',
  tool_approval: '도구 승인', user_question: '질문',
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

/** 선택지 단추와 메모 입력. 고르면 바로 처리한다. 각 선택이 무엇을 일으키는지, 메모가 무엇으로 쓰이는지 함께 보여 준다. */
export function InboxActions({item, onDone}: {item: Row; onDone?: (resolved: Row) => void}) {
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const options: Row[] = item.options;
  const empty = !note.trim();
  const required = options.filter(o => o.note_required);
  const blocked = empty ? required : [];
  const resolve = async (choice: string) => {
    setError(null);
    try {
      const r = await api('POST', `/api/inbox/${item.id}/resolve`, {choice, note: note.trim() || undefined});
      onDone?.(r);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <VStack gap={3}>
      {error && <Banner status="error" title={error} />}
      <VStack gap={2}>
        {options.map(o => (
          <VStack key={o.id} gap={0.5}>
            <Text type="supporting" color="secondary" display="block">
              <Text type="supporting" weight="semibold" color="primary">
                {o.label}
              </Text>
              {` — ${o.effect}`}
            </Text>
            {o.note && (
              <Text type="supporting" color="secondary" display="block">
                {`메모 → ${o.note}`}
              </Text>
            )}
          </VStack>
        ))}
      </VStack>
      <TextInput
        label="메모"
        isOptional={required.length === 0}
        description={[
          required.length ? `${required.map(o => `「${o.label}」`).join(' · ')}을(를) 고르려면 메모가 있어야 합니다.` : '',
          options.some(o => o.note) ? '선택지마다 메모가 쓰이는 곳이 위에 적혀 있습니다.' : '',
        ].filter(Boolean).join(' ') || undefined}
        value={note}
        onChange={setNote}
        placeholder={item.kind === 'lesson_guard' ? '예: npm run lint' : '예: 테스트는 고치지 말고 구현만 수정'}
      />
      <HStack gap={2} wrap="wrap">
        {options.map((o, i) => (
          <Button
            key={o.id}
            label={o.label}
            variant={o.id === 'cancel' ? 'destructive' : i === 0 ? 'primary' : 'secondary'}
            isDisabled={blocked.includes(o)}
            tooltip={blocked.includes(o) ? '메모를 먼저 적어 주세요' : undefined}
            clickAction={() => resolve(o.id)}
          />
        ))}
      </HStack>
      {blocked.length > 0 && (
        <Text type="supporting" color="secondary">
          {`${blocked.map(o => `「${o.label}」`).join(' · ')}은(는) 메모를 적어야 누를 수 있습니다.`}
        </Text>
      )}
    </VStack>
  );
}

/** 요청에 묶인 작업(또는 고른 결과로 만들어진 작업)의 지금 상태 — 서버가 읽을 때의 값이다. */
function TaskNow({task}: {task: Row}) {
  return (
    <HStack gap={2} vAlign="center" wrap="wrap">
      <Text type="supporting" color="secondary">
        작업 지금:
      </Text>
      <StatusBadge task={task} />
      <Link href={`#/tasks/${task.id}`}>{task.title ?? task.id}</Link>
      {task.status_reason && (
        <Text type="supporting" color="secondary" wordBreak="break-word">
          {task.status_reason}
        </Text>
      )}
    </HStack>
  );
}

/** 처리된 요청: 고른 것 · 누가 · 메모, 그래서 일어난 일(결과 줄), 관련된 곳으로 가는 링크. 예전 요청은 결과 줄이 없을 수 있다. */
function Resolved({item}: {item: Row}) {
  const refs: Row = item.outcome_refs ?? {};
  return (
    <VStack gap={2}>
      <Text type="supporting" color="secondary" wordBreak="break-word">
        처리됨: {item.options.find((o: Row) => o.id === item.resolution)?.label ?? item.resolution} · {item.resolved_by}
        {item.resolved_note ? ` · “${item.resolved_note}”` : ''}
      </Text>
      {item.outcome && (
        <Text display="block" wordBreak="break-word">
          {`결과: ${item.outcome}`}
        </Text>
      )}
      {item.task_now && <TaskNow task={item.task_now} />}
      {(refs.project_id || refs.lesson_id) && (
        <HStack gap={3} wrap="wrap">
          {refs.project_id && <Link href="#/projects">프로젝트 설정(검증 명령)</Link>}
          {refs.lesson_id && <Link href="#/lessons">학습(교훈)</Link>}
        </HStack>
      )}
    </VStack>
  );
}

function InboxCard({item, fresh, onDone}: {item: Row; fresh?: boolean; onDone?: (resolved: Row) => void}) {
  const pending = item.status === 'pending';
  return (
    <Card>
      <VStack gap={3}>
        {fresh && <Banner status="success" title="방금 처리했습니다" description={item.outcome ?? undefined} />}
        <HStack gap={2} vAlign="center" wrap="wrap">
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
        {pending ? <InboxActions item={item} onDone={onDone} /> : <Resolved item={item} />}
      </VStack>
    </Card>
  );
}

export function InboxPage() {
  const [filter, setFilter] = useState('pending');
  // 이 화면에서 방금 처리한 요청. "대기 중" 보기에서도 사라지지 않고 그 자리에 결과를 보인다(보기를 바꾸면 비운다).
  const [fresh, setFresh] = useState<Record<string, Row>>({});
  const inbox = useData<Row[]>(`/api/inbox?status=${filter}`);
  const loaded = inbox.data ?? [];
  const items = [...loaded.map(i => fresh[i.id] && i.status === 'pending' ? fresh[i.id]! : i), ...Object.values(fresh).filter(f => !loaded.some(i => i.id === f.id))].sort((a, b) => b.created_at - a.created_at);
  const onDone = (r: Row) => {
    setFresh(f => ({...f, [r.id]: r}));
    inbox.reload();
  };
  return (
    <Page
      title="확인함"
      description="사용자가 결정해야 하는 일은 모두 여기 모입니다. 답하지 않으면 실패 처리되지 않고 그대로 기다립니다."
      width={960}
      error={inbox.error}
      actions={
        <SegmentedControl
          label="보기"
          value={filter}
          onChange={v => {
            setFilter(v);
            setFresh({});
          }}>
          <SegmentedControlItem value="pending" label="대기 중" />
          <SegmentedControlItem value="all" label="전체" />
        </SegmentedControl>
      }>
      {inbox.data && items.length === 0 ? (
        <EmptyState title={filter === 'pending' ? '결정할 일이 없습니다' : '확인 요청이 없습니다'} description="작업이 승인이나 판단을 필요로 하면 여기에 올라옵니다." />
      ) : (
        items.map(item => {
          const live = loaded.find(i => i.id === item.id);
          // 방금 처리한 것은 다시 읽은 값(지금 작업 상태가 새로 반영된)이 있으면 그것을 쓴다.
          const shown = live && live.status !== 'pending' ? live : item;
          return <InboxCard key={item.id} item={shown} fresh={Boolean(fresh[item.id])} onDone={onDone} />;
        })
      )}
    </Page>
  );
}
