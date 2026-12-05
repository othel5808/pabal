// 할 일: 사용자가 직접 진행할 일을 적어 두는 곳. 적어 두기만 한다 — 여기서 무엇을 실행하지는 않는다(실행은 "작업" 큐의 일이다).
// CLI나 대화의 에이전트가 고쳐도 실시간 알림(/api/stream)이 오면 다시 읽어 바로 보인다.
import {useState} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Card} from '@astryxdesign/core/Card';
import {CheckboxInput} from '@astryxdesign/core/CheckboxInput';
import {Divider} from '@astryxdesign/core/Divider';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Link} from '@astryxdesign/core/Link';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {TextArea} from '@astryxdesign/core/TextArea';
import {TextInput} from '@astryxdesign/core/TextInput';
import {ArrowUturnLeftIcon, PencilSquareIcon, TrashIcon} from '@heroicons/react/24/outline';
import {api, useData, type Row} from '../api';
import {Block, FormDialog, Page} from '../ui';
import {Prose} from '../components/MyTurn';

const DUE_HINT = '예: 2026-12-03, 2026-12-03 14:30, 오늘, 내일 9:00. 비우면 기한 없음.';

const pad = (n: number) => String(n).padStart(2, '0');
/** 지역 날짜 "YYYY-MM-DD" (서버의 할 일 기한도 지역 날짜다). */
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plusDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** 이번 주(월요일 시작)의 일요일. 서버의 "이번 주" 거르기와 같은 기준. */
function weekEnd(d: Date): string {
  const dow = d.getDay();
  return localDate(plusDays(d, dow === 0 ? 0 : 7 - dow));
}

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];

/** 기한을 사람이 읽는 말로: "오늘 14:30", "내일", "12월 5일 (금)", 해가 다르면 "2027년 1월 3일 (일)". */
function dueLabel(t: Row, today: Date): string {
  if (!t.due_date) return '';
  const [y, m, d] = String(t.due_date).split('-').map(Number);
  const day = new Date(y!, m! - 1, d!);
  const iso = t.due_date as string;
  const name =
    iso === localDate(today) ? '오늘'
    : iso === localDate(plusDays(today, 1)) ? '내일'
    : iso === localDate(plusDays(today, -1)) ? '어제'
    : `${y !== today.getFullYear() ? `${y}년 ` : ''}${m}월 ${d}일 (${WEEKDAY[day.getDay()]})`;
  return t.due_time ? `${name} ${t.due_time}` : name;
}

type GroupKey = 'overdue' | 'today' | 'week' | 'later' | 'undated' | 'closed';
const GROUPS: {key: GroupKey; title: string; hint?: string}[] = [
  {key: 'overdue', title: '지남', hint: '기한이 지났는데 아직 열려 있습니다.'},
  {key: 'today', title: '오늘'},
  {key: 'week', title: '이번 주', hint: '일요일까지'},
  {key: 'later', title: '그 뒤'},
  {key: 'undated', title: '기한 없음'},
  {key: 'closed', title: '끝냄 · 버림'},
];

function groupOf(t: Row, today: string, sunday: string): GroupKey {
  if (t.status !== 'open') return 'closed';
  if (t.overdue) return 'overdue';
  if (!t.due_date) return 'undated';
  if (t.due_date <= today) return 'today';
  if (t.due_date <= sunday) return 'week';
  return 'later';
}

function EditDialog({todo, onClose, onSaved}: {todo: Row | null; onClose: () => void; onSaved: () => void}) {
  const [title, setTitle] = useState(todo?.title ?? '');
  const [due, setDue] = useState(todo?.due ?? '');
  const [note, setNote] = useState(todo?.note ?? '');
  return (
    <FormDialog
      title="할 일 고치기"
      subtitle={todo?.created_by === 'agent' ? `에이전트가 적은 항목입니다${todo.reason ? ` — ${todo.reason}` : ''}` : undefined}
      isOpen={todo !== null}
      onClose={onClose}
      onSubmit={async () => {
        await api('PATCH', `/api/todos/${todo!.id}`, {title, due: due.trim() || null, note});
        // 실시간 알림을 기다리지 않고 바로 다시 읽는다(알림이 끊겼거나 늦어도 쓴 것이 곧 보이게).
        onSaved();
      }}>
      <TextInput label="제목" value={title} onChange={setTitle} isRequired hasAutoFocus />
      <TextInput label="기한" isOptional description={DUE_HINT} value={due} onChange={setDue} placeholder="기한 없음" />
      <TextArea label="메모" isOptional value={note} onChange={setNote} />
    </FormDialog>
  );
}

function TodoRow({todo, today, onEdit, onError, onChanged}: {todo: Row; today: Date; onEdit: (t: Row) => void; onError: (m: string | null) => void; onChanged: () => void}) {
  const open = todo.status === 'open';
  const setStatus = async (status: string) => {
    onError(null);
    try {
      await api('POST', `/api/todos/${todo.id}/status`, {status});
    } catch (e) {
      onError((e as Error).message);
    } finally {
      // 바로 다시 읽는다: 체크 표시가 알림을 기다리는 동안 되돌아가 보이지 않게, 실패했으면 실제 상태로.
      onChanged();
    }
  };
  const due = dueLabel(todo, today);
  return (
    <HStack gap={3} vAlign="start">
      <CheckboxInput
        label={todo.status === 'done' ? `${todo.title} 다시 열기` : `${todo.title} 끝냄`}
        isLabelHidden
        value={todo.status === 'done'}
        isDisabled={todo.status === 'dropped'}
        changeAction={on => setStatus(on ? 'done' : 'open')}
      />
      <StackItem size="fill">
        <VStack gap={1}>
          <Text weight="medium" wordBreak="break-word" color={open ? 'primary' : 'secondary'} hasStrikethrough={todo.status === 'dropped'}>
            {todo.title}
          </Text>
          {(due || !open || todo.created_by === 'agent' || todo.mail) && (
            <HStack gap={2} vAlign="center" wrap="wrap">
              {due && (todo.overdue ? <Badge variant="error" label={`지남 · ${due}`} /> : <Text type="supporting" color="secondary">{`기한 ${due}`}</Text>)}
              {todo.status === 'done' && <Badge variant="success" label="끝냄" />}
              {todo.status === 'dropped' && <Badge variant="neutral" label="버림" />}
              {todo.created_by === 'agent' && <Badge variant="purple" label="에이전트가 적음" />}
              {todo.created_by === 'agent' && todo.session_id && <Link href={`#/chat/${todo.session_id}`}>적은 대화</Link>}
              {todo.mail && <Link href={`#/mail/${todo.mail.id}`}>{`메일: ${todo.mail.subject || '(제목 없음)'}`}</Link>}
            </HStack>
          )}
          {todo.created_by === 'agent' && todo.reason && (
            <Text type="supporting" color="secondary" wordBreak="break-word">
              {`이유: ${todo.reason}`}
            </Text>
          )}
          {/* 메모는 여러 줄로 적을 수 있다 — 줄바꿈을 그대로 보인다. */}
          {todo.note && <Prose text={todo.note} />}
        </VStack>
      </StackItem>
      <HStack gap={1} vAlign="center">
        <IconButton label="고치기" tooltip="제목 · 기한 · 메모 고치기" variant="ghost" size="sm" icon={<Icon icon={PencilSquareIcon} size="sm" />} onClick={() => onEdit(todo)} />
        {todo.status === 'dropped' ? (
          <IconButton label="다시 열기" tooltip="다시 열기" variant="ghost" size="sm" icon={<Icon icon={ArrowUturnLeftIcon} size="sm" />} clickAction={() => setStatus('open')} />
        ) : (
          <IconButton label="버림" tooltip="버림 (지우지 않습니다. 끝낸 것 · 버린 것 보기에서 다시 열 수 있습니다)" variant="ghost" size="sm" icon={<Icon icon={TrashIcon} size="sm" />} clickAction={() => setStatus('dropped')} />
        )}
      </HStack>
    </HStack>
  );
}

/** 맨 위의 빠른 추가: 제목만 치고 Enter. 기한과 메모는 펼쳐서 넣는다(선택). */
function QuickAdd({onAdded}: {onAdded: () => void}) {
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [note, setNote] = useState('');
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = async () => {
    if (busy || !title.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api('POST', '/api/todos', {title, due: due.trim() || null, note});
      setTitle('');
      setDue('');
      setNote('');
      onAdded();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card padding={3}>
      <VStack gap={3}>
        {error && <Banner status="error" title={error} />}
        <HStack gap={2} vAlign="end" wrap="wrap">
          <StackItem size="fill">
            <TextInput label="새 할 일" isLabelHidden value={title} onChange={setTitle} onEnter={add} placeholder="할 일을 적고 Enter" />
          </StackItem>
          <HStack gap={2} vAlign="center">
            <Button label={more ? '기한 · 메모 접기' : '기한 · 메모'} variant="ghost" onClick={() => setMore(!more)} />
            <Button label="추가" variant="primary" isLoading={busy} isDisabled={!title.trim()} onClick={add} />
          </HStack>
        </HStack>
        {more && (
          <VStack gap={3}>
            <TextInput label="기한" isOptional description={DUE_HINT} value={due} onChange={setDue} onEnter={add} placeholder="기한 없음" />
            <TextArea label="메모" isOptional value={note} onChange={setNote} />
          </VStack>
        )}
      </VStack>
    </Card>
  );
}

export function TodosPage() {
  const [showClosed, setShowClosed] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [error, setError] = useState<string | null>(null);
  const todos = useData<Row[]>(`/api/todos?status=${showClosed ? 'all' : 'open'}`);
  const items = todos.data ?? [];
  const now = new Date();
  const today = localDate(now);
  const sunday = weekEnd(now);
  const grouped = new Map<GroupKey, Row[]>();
  for (const t of items) {
    const g = groupOf(t, today, sunday);
    grouped.set(g, [...(grouped.get(g) ?? []), t]);
  }
  const openCount = items.filter(t => t.status === 'open').length;
  return (
    <Page
      title="할 일"
      description="내가 직접 할 일을 적어 두는 곳입니다. 적어 두기만 하고 실행되지는 않습니다 — 에이전트에게 맡기려면 대화에서 말로 넘기세요."
      width={880}
      error={todos.error}>
      <QuickAdd onAdded={todos.reload} />
      <HStack hAlign="end">
        <CheckboxInput label="끝낸 것 · 버린 것 보기" value={showClosed} onChange={setShowClosed} />
      </HStack>
      {error && <Banner status="error" title={error} />}
      {todos.data && openCount === 0 && !grouped.has('closed') ? (
        <EmptyState title="열린 할 일이 없습니다" description="위 칸에 적고 Enter를 누르면 추가됩니다. 대화에서 에이전트에게 “할 일에 넣어 줘”라고 해도 됩니다." />
      ) : !todos.data ? (
        <EmptyState title="읽는 중…" isCompact />
      ) : (
        GROUPS.filter(g => grouped.has(g.key)).map(g => {
          const rows = grouped.get(g.key)!;
          return (
            <Block key={g.key} title={g.title} hint={g.hint} actions={<Badge variant={g.key === 'overdue' ? 'error' : 'neutral'} label={String(rows.length)} />}>
              <Card padding={3}>
                <VStack gap={3}>
                  {rows.map((t, i) => (
                    <VStack key={t.id} gap={3}>
                      {i > 0 && <Divider />}
                      <TodoRow todo={t} today={now} onEdit={setEditing} onError={setError} onChanged={todos.reload} />
                    </VStack>
                  ))}
                </VStack>
              </Card>
            </Block>
          );
        })
      )}
      <EditDialog key={editing?.id ?? 'none'} todo={editing} onClose={() => setEditing(null)} onSaved={todos.reload} />
    </Page>
  );
}
