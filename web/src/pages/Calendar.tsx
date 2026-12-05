// 일정: 여러 연결 계정 · 여러 캘린더의 일정과 기한이 있는 할 일을 한 목록에서 본다(오늘 · 이번 주 · 달).
// 기본은 이번 주의 날짜별 목록(시간 순). 좁은 화면에서도 날짜별 목록만으로 다 쓸 수 있게, 달 보기도 칸 아래에 같은 목록을 둔다.
// 캘린더 켜고 끔은 동기화가 보는 값과 같다(꺼 두면 목록에서 빠지고 동기화도 건너뛴다).
// 다른 곳(CLI · 주기 동기화 · 에이전트)에서 바뀌면 실시간 알림(/api/stream)이 와서 다시 읽는다.
// 11단계: 위쪽 "오늘 요약"(/api/today — 지금 만든 요약, 오늘 보낸 요약이 있으면 다듬은 문단까지)과 겹치는 일정의 표시(회차의 conflicts).
import {useState} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Card} from '@astryxdesign/core/Card';
import {CheckboxInput} from '@astryxdesign/core/CheckboxInput';
import {ClickableCard} from '@astryxdesign/core/ClickableCard';
import {DateInput, type DateInputProps} from '@astryxdesign/core/DateInput';
import {Drawer} from '@astryxdesign/core/Drawer';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Grid} from '@astryxdesign/core/Grid';
import {Heading} from '@astryxdesign/core/Heading';
import {Icon} from '@astryxdesign/core/Icon';
import {Link} from '@astryxdesign/core/Link';
import {IconButton} from '@astryxdesign/core/IconButton';
import {List, ListItem} from '@astryxdesign/core/List';
import {MetadataList, MetadataListItem} from '@astryxdesign/core/MetadataList';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Switch} from '@astryxdesign/core/Switch';
import {Text} from '@astryxdesign/core/Text';
import {TextArea} from '@astryxdesign/core/TextArea';
import {TextInput} from '@astryxdesign/core/TextInput';
import {TimeInput, type ISOTimeString} from '@astryxdesign/core/TimeInput';
import {Token} from '@astryxdesign/core/Token';
import {ArrowPathIcon, ChevronLeftIcon, ChevronRightIcon} from '@heroicons/react/24/outline';
import {api, go, useData, type Row} from '../api';
import {Block, FormDialog, Page, Pick, Time} from '../ui';

type View = 'day' | 'week' | 'month';
const VIEWS: {value: View; label: string}[] = [
  {value: 'day', label: '오늘'},
  {value: 'week', label: '이번 주'},
  {value: 'month', label: '달'},
];
const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = (s: string): Date => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
};
const plusDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const hm = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
type IsoDate = NonNullable<DateInputProps['value']>;
const isoDate = (s: string) => s as IsoDate;
const isoTime = (s: string) => s as ISOTimeString;
const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** 보기와 기준 날짜 → 보는 날들 [첫날, 끝날](끝날 포함). 주는 월요일부터. */
function rangeOf(view: View, anchor: Date): {first: Date; last: Date} {
  if (view === 'day') return {first: anchor, last: anchor};
  if (view === 'week') {
    const first = plusDays(anchor, -((anchor.getDay() + 6) % 7));
    return {first, last: plusDays(first, 6)};
  }
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  return {first, last: new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0)};
}

function shift(view: View, anchor: Date, dir: number): Date {
  if (view === 'day') return plusDays(anchor, dir);
  if (view === 'week') return plusDays(anchor, 7 * dir);
  return new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1);
}

function dayTitle(d: Date, today: Date): string {
  const base = `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEKDAY[d.getDay()]})`;
  const k = ymd(d);
  if (k === ymd(today)) return `오늘 · ${base}`;
  if (k === ymd(plusDays(today, 1))) return `내일 · ${base}`;
  return d.getFullYear() !== today.getFullYear() ? `${d.getFullYear()}년 ${base}` : base;
}

function rangeTitle(view: View, first: Date, last: Date): string {
  if (view === 'day') return `${first.getFullYear()}년 ${first.getMonth() + 1}월 ${first.getDate()}일 (${WEEKDAY[first.getDay()]})`;
  if (view === 'month') return `${first.getFullYear()}년 ${first.getMonth() + 1}월`;
  return `${first.getMonth() + 1}월 ${first.getDate()}일 – ${last.getMonth() + 1}월 ${last.getDate()}일`;
}

// ── 캘린더 색 ──
// 서버가 준 캘린더 색(#rrggbb)을 디자인 시스템의 이름 있는 색 중 가까운 것으로 옮긴다(직접 쓴 색을 들이지 않는다).
// 색이 없는 캘린더는 목록 순서대로 돌려 쓴다. 이름(계정/캘린더)도 늘 함께 보여 색만으로 가리지 않는다.
type TokenColor = 'red' | 'orange' | 'yellow' | 'green' | 'teal' | 'cyan' | 'blue' | 'purple' | 'pink' | 'gray';
const HUES: [number, TokenColor][] = [[0, 'red'], [30, 'orange'], [55, 'yellow'], [120, 'green'], [170, 'teal'], [190, 'cyan'], [220, 'blue'], [270, 'purple'], [320, 'pink'], [360, 'red']];
const CYCLE: TokenColor[] = ['blue', 'green', 'orange', 'purple', 'teal', 'pink', 'yellow', 'cyan', 'red'];

function tokenColor(hex: string | null | undefined, index: number): TokenColor {
  const m = /^#?([0-9a-f]{6})/i.exec(String(hex ?? ''));
  if (!m) return CYCLE[index % CYCLE.length]!;
  const n = parseInt(m[1]!, 16);
  const [r, g, b] = [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max - min < 0.08) return 'gray';
  const d = max - min;
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  let best: TokenColor = 'gray';
  let gap = 999;
  for (const [hue, name] of HUES) {
    if (Math.abs(hue - h) < gap) {
      gap = Math.abs(hue - h);
      best = name;
    }
  }
  return best;
}

// ── 한 날의 항목 ──

interface DayItems {
  key: string;
  date: Date;
  events: Row[];
  todos: Row[];
}

/** 일정을 걸친 날마다, 할 일을 기한 날에 놓는다. */
function byDay(first: Date, last: Date, events: Row[], todos: Row[]): DayItems[] {
  const days: DayItems[] = [];
  for (let d = first; d <= last; d = plusDays(d, 1)) days.push({key: ymd(d), date: d, events: [], todos: []});
  const at = new Map(days.map(x => [x.key, x]));
  for (const e of events) {
    if (e.all_day) {
      const endEx = e.end ? parseYmd(e.end) : plusDays(parseYmd(e.start), 1);
      for (let d = parseYmd(e.start); d < endEx; d = plusDays(d, 1)) at.get(ymd(d))?.events.push(e);
      continue;
    }
    const s = new Date(e.start_at);
    const endMs = e.end_at > e.start_at ? e.end_at - 1 : e.start_at;
    for (let d = new Date(s.getFullYear(), s.getMonth(), s.getDate()); d.getTime() <= endMs; d = plusDays(d, 1)) at.get(ymd(d))?.events.push(e);
  }
  for (const t of todos) if (t.due_date) at.get(t.due_date)?.todos.push(t);
  return days;
}

function whenText(e: Row, day: Date): string {
  if (e.all_day) return '종일';
  const s = new Date(e.start_at);
  const sameStart = ymd(s) === ymd(day);
  const sameEnd = ymd(new Date(e.end_at - 1)) === ymd(day);
  if (sameStart && sameEnd) return e.end_at > e.start_at ? `${hm(e.start_at)}–${hm(e.end_at)}` : hm(e.start_at);
  if (sameStart) return `${hm(e.start_at)}부터`;
  if (sameEnd) return `${hm(e.end_at)}까지`;
  return '종일(이어짐)';
}

/** 겹치는 일정의 이름들(표시용). */
const overlapText = (e: Row) => (e.conflicts ?? []).map((c: Row) => c.title || '(제목 없음)').join(', ');

function EventRow({e, day, color, onOpen}: {e: Row; day: Date; color: TokenColor; onOpen: (e: Row) => void}) {
  const overlaps = e.conflicts?.length > 0;
  return (
    <ListItem
      itemKey={`${e.occurrence_id}`}
      align="first-line"
      startContent={<Token label={whenText(e, day)} color={color} size="sm" />}
      label={<Text weight="medium" wordBreak="break-word" hasStrikethrough={e.status === 'cancelled'}>{e.title || '(제목 없음)'}</Text>}
      description={
        <Text type="supporting" color="secondary" wordBreak="break-word">
          {[`${e.connection_name} / ${e.calendar_name}`, e.location, e.status === 'tentative' ? '미정' : '', e.recurring ? '되풀이' : '', e.read_only ? '읽기 전용' : '', overlaps ? `겹침: ${overlapText(e)}` : ''].filter(Boolean).join(' · ')}
        </Text>
      }
      endContent={overlaps ? <Badge variant="warning" label="겹침" /> : undefined}
      onClick={() => onOpen(e)}
    />
  );
}

function TodoItem({t, onError}: {t: Row; onError: (m: string | null) => void}) {
  const done = t.status === 'done';
  const toggle = async (on: boolean) => {
    onError(null);
    try {
      await api('POST', `/api/todos/${t.id}/status`, {status: on ? 'done' : 'open'});
    } catch (err) {
      onError((err as Error).message);
    }
  };
  return (
    <ListItem
      itemKey={`todo-${t.id}`}
      align="first-line"
      startContent={<CheckboxInput label={done ? `${t.title} 다시 열기` : `${t.title} 끝냄`} isLabelHidden value={done} changeAction={toggle} />}
      label={
        <Text weight="medium" wordBreak="break-word" color={done ? 'secondary' : 'primary'} hasStrikethrough={done}>
          {t.title}
        </Text>
      }
      description={<Text type="supporting" color="secondary">{['할 일', t.due_time ? `기한 ${t.due_time}` : '', t.overdue ? '지남' : '', t.created_by === 'agent' ? '에이전트가 적음' : ''].filter(Boolean).join(' · ')}</Text>}
      endContent={<Badge variant={t.overdue ? 'error' : done ? 'success' : 'neutral'} label={t.overdue ? '지남' : done ? '끝냄' : '할 일'} />}
    />
  );
}

function DayBlock({d, today, colorOf, onOpen, onError}: {d: DayItems; today: Date; colorOf: (calId: string) => TokenColor; onOpen: (e: Row) => void; onError: (m: string | null) => void}) {
  const allDay = d.events.filter(e => e.all_day);
  const timed = d.events.filter(e => !e.all_day);
  const isToday = d.key === ymd(today);
  return (
    <Block title={dayTitle(d.date, today)} actions={isToday ? <Badge variant="info" label="오늘" /> : undefined}>
      <Card padding={1}>
        <List density="compact" hasDividers>
          {allDay.map(e => (
            <EventRow key={e.occurrence_id} e={e} day={d.date} color={colorOf(e.calendar_id)} onOpen={onOpen} />
          ))}
          {d.todos.map(t => (
            <TodoItem key={t.id} t={t} onError={onError} />
          ))}
          {timed.map(e => (
            <EventRow key={e.occurrence_id} e={e} day={d.date} color={colorOf(e.calendar_id)} onOpen={onOpen} />
          ))}
        </List>
      </Card>
    </Block>
  );
}

// ── 달 보기의 칸 ──

function MonthGrid({first, last, days, today, onPick}: {first: Date; last: Date; days: DayItems[]; today: Date; onPick: (d: Date) => void}) {
  const lead = (first.getDay() + 6) % 7;
  const cells: (DayItems | null)[] = [...Array.from({length: lead}, () => null), ...days];
  while (cells.length % 7) cells.push(null);
  return (
    <VStack gap={1}>
      <Grid columns={7} gap={1}>
        {['월', '화', '수', '목', '금', '토', '일'].map(w => (
          <Text key={w} type="supporting" color="secondary" justify="center">
            {w}
          </Text>
        ))}
      </Grid>
      <Grid columns={7} gap={1}>
        {cells.map((c, i) =>
          c ? (
            <ClickableCard key={c.key} label={`${dayTitle(c.date, today)}: 일정 ${c.events.length}개, 할 일 ${c.todos.length}개 — 그날 보기`} padding={1} variant={c.key === ymd(today) ? 'blue' : 'default'} onClick={() => onPick(c.date)}>
              <VStack gap={0.5}>
                <Text weight={c.key === ymd(today) ? 'semibold' : 'normal'}>{String(c.date.getDate())}</Text>
                {c.events.length > 0 && <Text type="supporting" color="secondary">{`일정 ${c.events.length}`}</Text>}
                {c.todos.length > 0 && <Text type="supporting" color="secondary">{`할 일 ${c.todos.length}`}</Text>}
              </VStack>
            </ClickableCard>
          ) : (
            <Text key={`blank-${i}`} type="supporting" color="secondary">
              {' '}
            </Text>
          ),
        )}
      </Grid>
      <Text type="supporting" color="secondary">{`${rangeTitle('month', first, last)} — 날짜를 누르면 그날만 봅니다. 아래는 일이 있는 날의 목록입니다.`}</Text>
    </VStack>
  );
}

// ── 자세히 · 만들기 · 고치기 · 지우기 ──

function attendeeText(a: Row): string {
  const st: Record<string, string> = {accepted: '수락', declined: '거절', tentative: '미정', 'needs-action': '응답 없음'};
  return `${a.name ?? a.email ?? '(이름 없음)'}${a.name && a.email ? ` <${a.email}>` : ''} — ${st[a.status] ?? a.status}`;
}

/** 에이전트가 만들거나 고친 일정: 언제 · 어느 대화에서(그 대화로 가는 링크). */
function AgentWrite({label, w}: {label: string; w: Row}) {
  return (
    <MetadataListItem label={label}>
      <HStack gap={2} vAlign="center" wrap="wrap">
        <Badge variant="purple" label={label} />
        <Text type="supporting" color="secondary">
          {new Date(w.at).toLocaleString('ko-KR', {month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false})}
        </Text>
        {w.session_id ? <Link href={`#/chat/${w.session_id}`}>{w.session_title ? `대화: ${w.session_title}` : '그 대화'}</Link> : <Text type="supporting" color="secondary">대화가 지워짐</Text>}
      </HStack>
    </MetadataListItem>
  );
}

/** "12월 3일 (목) 14:30" 꼴. 여러 날에 걸친 시각 일정은 끝도 날짜와 함께 보인다. */
const longTime = (ms: number) => new Date(ms).toLocaleString('ko-KR', {month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false});

function EventDetail({e, onClose, onEdit, onDelete}: {e: Row | null; onClose: () => void; onEdit: (e: Row) => void; onDelete: (e: Row) => void}) {
  if (!e) return null;
  const when = e.all_day
    ? `${e.start}${e.end && ymd(plusDays(parseYmd(e.end), -1)) !== e.start ? ` ~ ${ymd(plusDays(parseYmd(e.end), -1))}` : ''} (종일)`
    : `${longTime(e.start_at)} – ${ymd(new Date(e.end_at)) === ymd(new Date(e.start_at)) ? hm(e.end_at) : longTime(e.end_at)}${e.tz ? ` (${e.tz})` : ''}`;
  return (
    <Drawer isOpen onOpenChange={o => !o && onClose()} label="일정 자세히" padding={4} experimental={{isFullWidthOnMobile: true}}>
      <VStack gap={4}>
        <VStack gap={1}>
          <Heading level={2}>{e.title || '(제목 없음)'}</Heading>
          <Text type="supporting" color="secondary">{`${e.connection_name} / ${e.calendar_name}`}</Text>
        </VStack>
        {e.conflicts?.length > 0 && (
          <Banner status="warning" title="다른 일정과 겹칩니다" collapsible={false}>
            <VStack gap={0.5}>
              {(e.conflicts as Row[]).map(c => (
                <Text key={c.occurrence_id} wordBreak="break-word">{`${c.title || '(제목 없음)'} — ${hm(c.start_at)}–${hm(c.end_at)} · ${c.connection_name} / ${c.calendar_name}`}</Text>
              ))}
            </VStack>
          </Banner>
        )}
        {!e.editable && e.lock_reason && <Banner status="info" title="여기서 고칠 수 없는 일정" description={e.lock_reason} />}
        {e.recurrence_incomplete && <Banner status="warning" title="되풀이 규칙을 다 풀지 못했습니다" description="지원하지 않는 되풀이 규칙이라 일부 회차가 빠졌을 수 있습니다." />}
        <MetadataList>
          <MetadataListItem label="때">{when}</MetadataListItem>
          {e.location && <MetadataListItem label="장소">{e.location}</MetadataListItem>}
          <MetadataListItem label="되풀이">{e.recurring ? '예 — 되풀이 일정의 한 회차입니다' : '아니요'}</MetadataListItem>
          {e.status && e.status !== 'confirmed' && <MetadataListItem label="상태">{e.status === 'tentative' ? '미정' : e.status === 'cancelled' ? '취소됨' : e.status}</MetadataListItem>}
          {e.organizer && <MetadataListItem label="주최">{e.organizer_is_me ? `${e.organizer} (나)` : e.organizer}</MetadataListItem>}
          <MetadataListItem label="계정">{e.connection_name}</MetadataListItem>
          <MetadataListItem label="캘린더">{`${e.calendar_name}${e.read_only ? ' (읽기 전용)' : ''}`}</MetadataListItem>
          {e.agent?.created && <AgentWrite label="에이전트가 만듦" w={e.agent.created} />}
          {e.agent?.updated && <AgentWrite label="에이전트가 고침" w={e.agent.updated} />}
        </MetadataList>
        {e.attendees?.length > 0 && (
          <Block title={`참석자 ${e.attendees.length}명`}>
            <VStack gap={1}>
              {e.attendees.map((a: Row, i: number) => (
                <Text key={`${a.email ?? i}`} wordBreak="break-word">
                  {attendeeText(a)}
                </Text>
              ))}
            </VStack>
          </Block>
        )}
        {e.description && (
          <Block title="설명">
            <Text display="block" wordBreak="break-word">
              {e.description}
            </Text>
          </Block>
        )}
        <HStack gap={2} wrap="wrap">
          <Button label="고치기" variant="primary" isDisabled={!e.editable} tooltip={e.lock_reason ?? undefined} onClick={() => onEdit(e)} />
          <Button label="지우기" variant="destructive" isDisabled={!e.editable} tooltip={e.lock_reason ?? undefined} onClick={() => onDelete(e)} />
          <Button label="닫기" variant="secondary" onClick={onClose} />
        </HStack>
      </VStack>
    </Drawer>
  );
}

/** 만들기(event 없음) · 고치기. 종일의 끝은 "마지막 날"로 받고 서버에는 다음 날(끝 날짜 제외)로 보낸다. */
function EventForm({event, day, calendars, onClose}: {event: Row | null; day: Date; calendars: Row[]; onClose: () => void}) {
  const writable = calendars.filter(c => !c.read_only && c.connection_status !== 'disabled');
  const editing = Boolean(event);
  const startDay = event ? (event.all_day ? event.start : ymd(new Date(event.start_at))) : ymd(day);
  const lastDay = event?.all_day && event.end ? ymd(plusDays(parseYmd(event.end), -1)) : startDay;
  const [calendar, setCalendar] = useState<string | null>(event?.calendar_id ?? writable[0]?.id ?? null);
  const [title, setTitle] = useState<string>(event?.title ?? '');
  const [allDay, setAllDay] = useState<boolean>(Boolean(event?.all_day));
  const [sDate, setSDate] = useState<IsoDate | undefined>(isoDate(startDay));
  const [sTime, setSTime] = useState<ISOTimeString | undefined>(isoTime(event && !event.all_day ? hm(event.start_at) : '09:00'));
  const [eDate, setEDate] = useState<IsoDate | undefined>(isoDate(event && !event.all_day ? ymd(new Date(event.end_at)) : lastDay));
  const [eTime, setETime] = useState<ISOTimeString | undefined>(isoTime(event && !event.all_day ? hm(event.end_at) : '10:00'));
  const [location, setLocation] = useState<string>(event?.location ?? '');
  const [description, setDescription] = useState<string>(event?.description ?? '');
  const timeLocked = editing && event!.recurring;
  const submit = async () => {
    const when = timeLocked
      ? {}
      : allDay
        ? {all_day: true, start: sDate, end: eDate ? ymd(plusDays(parseYmd(eDate), 1)) : null}
        : {all_day: false, start: `${sDate}T${sTime ?? '09:00'}`, end: eDate && eTime ? `${eDate}T${eTime}` : null, tz: localZone()};
    const body = {title, location: location.trim() || null, description: description.trim() || null, ...when};
    if (editing) await api('PATCH', `/api/calendar-events/${encodeURIComponent(event!.event_id)}`, body);
    else await api('POST', '/api/calendar-events', {...body, calendar});
  };
  return (
    <FormDialog
      title={editing ? '일정 고치기' : '일정 만들기'}
      subtitle={editing ? `${event!.connection_name} / ${event!.calendar_name}` : '어느 계정 · 어느 캘린더에 넣을지 고르세요. 참석자 초대는 아직 여기서 하지 않습니다.'}
      isOpen
      onClose={onClose}
      submitLabel={editing ? '저장' : '만들기'}
      onSubmit={submit}>
      {!editing &&
        (writable.length ? (
          <Pick label="계정 / 캘린더" options={writable.map(c => ({value: c.id, label: `${c.connection_name} / ${c.name}`}))} value={calendar} onChange={setCalendar} description="읽기 전용 캘린더(공유받은 것 등)는 고를 수 없습니다." />
        ) : (
          <Banner status="warning" title="일정을 넣을 수 있는 캘린더가 없습니다" description="연결 계정을 추가하고 동기화하세요. 읽기 전용 캘린더에는 넣을 수 없습니다." />
        ))}
      <TextInput label="제목" value={title} onChange={setTitle} isRequired hasAutoFocus />
      {timeLocked ? (
        <Banner status="info" title="되풀이 일정" description="제목 · 장소 · 설명을 고치면 모든 회차에 적용됩니다. 시각은 여기서 바꾸지 않습니다(모든 회차가 옮겨지므로)." />
      ) : (
        <VStack gap={3}>
          <Switch label="종일" value={allDay} onChange={setAllDay} />
          <HStack gap={3} wrap="wrap">
            <DateInput label={allDay ? '첫날' : '시작 날짜'} value={sDate} onChange={v => { setSDate(v); if (v && (!eDate || eDate < v)) setEDate(v); }} isRequired weekStartsOn="mon" />
            {!allDay && <TimeInput label="시작 시각" value={sTime} onChange={setSTime} hourFormat="24h" isRequired />}
          </HStack>
          <HStack gap={3} wrap="wrap">
            <DateInput label={allDay ? '마지막 날' : '끝 날짜'} value={eDate} onChange={setEDate} min={sDate} weekStartsOn="mon" />
            {!allDay && <TimeInput label="끝 시각" value={eTime} onChange={setETime} hourFormat="24h" />}
          </HStack>
        </VStack>
      )}
      <TextInput label="장소" isOptional value={location} onChange={setLocation} />
      <TextArea label="설명" isOptional value={description} onChange={setDescription} />
    </FormDialog>
  );
}

// ── 옆: 동기화 · 캘린더 켜고 끔 · 기한 없는 할 일 ──

function SyncPanel({conns, calendars, colorOf, onError}: {conns: Row[]; calendars: Row[]; colorOf: (calId: string) => TokenColor; onError: (m: string | null) => void}) {
  const toggle = async (c: Row, on: boolean) => {
    onError(null);
    try {
      await api('PATCH', `/api/calendars/${c.id}`, {visible: on});
    } catch (err) {
      onError((err as Error).message);
    }
  };
  return (
    <Block title="계정 · 캘린더" hint="끈 캘린더는 목록에서 빠지고 동기화도 건너뜁니다.">
      {conns.length === 0 ? (
        <EmptyState isCompact title="캘린더를 쓰는 연결 계정이 없습니다" actions={<Button label="연결 계정 추가" variant="secondary" onClick={() => go('settings/connections')} />} />
      ) : (
        <VStack gap={3}>
          {conns.map(n => {
            const cals = calendars.filter(c => c.connection_id === n.id);
            return (
              <Card key={n.id} padding={3}>
                <VStack gap={2}>
                  <HStack gap={2} vAlign="center" wrap="wrap">
                    <StackItem size="fill">
                      <Text weight="semibold" wordBreak="break-word">{n.name}</Text>
                    </StackItem>
                    {n.status === 'login_required' ? <Badge variant="error" label="로그인 필요" /> : n.status === 'disabled' ? <Badge variant="neutral" label="꺼 둠" /> : n.last_sync_error ? <Badge variant="warning" label="동기화 실패" /> : <Badge variant="success" label="정상" />}
                  </HStack>
                  <HStack gap={1} vAlign="center" wrap="wrap">
                    <Text type="supporting" color="secondary">마지막 동기화</Text>
                    <Time ms={n.last_sync_at} />
                  </HStack>
                  {n.last_sync_error && (
                    <Text type="supporting" color="secondary" wordBreak="break-word">
                      {`오류: ${n.last_sync_error}`}
                    </Text>
                  )}
                  {n.status === 'login_required' && <Button size="sm" variant="secondary" label="연결 계정에서 비밀값 넣기" onClick={() => go('settings/connections')} />}
                  {cals.length === 0 ? (
                    <Text type="supporting" color="secondary">아직 가져온 캘린더가 없습니다. “지금 동기화”를 누르세요.</Text>
                  ) : (
                    cals.map(c => (
                      <HStack key={c.id} gap={2} vAlign="center">
                        <Token label={c.read_only ? '읽기' : '쓰기'} color={colorOf(c.id)} size="sm" />
                        <StackItem size="fill">
                          <Switch label={c.name} value={c.visible} changeAction={on => toggle(c, on)} size="sm" labelPosition="start" labelSpacing="spread" />
                        </StackItem>
                      </HStack>
                    ))
                  )}
                </VStack>
              </Card>
            );
          })}
        </VStack>
      )}
    </Block>
  );
}

/** 오늘 요약: 오늘의 일정 · 오늘과 지난 기한의 할 일 · 지난 요약 뒤에 온 안 읽은 메일(보낸이 · 제목만). 오늘 보낸 요약이 있으면 그 문단(도우미가 다듬은 것)도. */
function TodayBrief() {
  const t = useData<Row>('/api/today');
  if (!t.data) return null;
  const {data: d, sent, settings} = t.data;
  const todos: Row[] = [...d.todos.overdue, ...d.todos.today];
  const status = sent ? `${hm(sent.at)} 보냄` : t.data.skipped ? '오늘은 안 보냄' : settings.morning_brief ? `${settings.morning_brief_time} 예정` : '알림 꺼짐';
  return (
    <Block title="오늘 요약" hint="지금 기준으로 만든 요약입니다. 아침 알림은 시스템 화면의 설정에서 켜고 끕니다." actions={<Badge variant={sent ? 'success' : 'neutral'} label={status} />}>
      <Card padding={3}>
        <VStack gap={3}>
          {sent?.polished && <Text wordBreak="break-word">{sent.polished}</Text>}
          <Grid columns={{minWidth: 220, max: 3}} gap={3} align="start">
            <VStack gap={1}>
              <Text weight="semibold">{d.events.length ? `일정 ${d.events.length}건` : '일정 없음'}</Text>
              {d.events.map((e: Row, i: number) => (
                <Text key={`ev-${i}`} type="supporting" wordBreak="break-word">{`${e.all_day ? '종일' : `${hm(e.start_at)}–${hm(e.end_at)}`} ${e.title} · ${e.connection_name}`}</Text>
              ))}
            </VStack>
            <VStack gap={1}>
              <Text weight="semibold">{todos.length ? `할 일 ${todos.length}건${d.todos.overdue.length ? ` (지남 ${d.todos.overdue.length})` : ''}` : '오늘 기한인 할 일 없음'}</Text>
              {d.todos.overdue.map((x: Row) => (
                <Text key={x.id} type="supporting" color="secondary" wordBreak="break-word">{`지남(${x.due}) ${x.title}`}</Text>
              ))}
              {d.todos.today.map((x: Row) => (
                <Text key={x.id} type="supporting" wordBreak="break-word">{`${x.due_time ?? '오늘'} ${x.title}`}</Text>
              ))}
            </VStack>
            <VStack gap={1}>
              <Text weight="semibold">{d.mail.total ? `새 메일 ${d.mail.total}통 — ${d.mail.by_account.map((a: Row) => `${a.name} ${a.count}`).join(' · ')}` : '새 안 읽은 메일 없음'}</Text>
              {d.mail.items.map((m: Row, i: number) => (
                <Text key={`m-${i}`} type="supporting" wordBreak="break-word" maxLines={1}>{`${m.from}: ${m.subject}`}</Text>
              ))}
            </VStack>
          </Grid>
        </VStack>
      </Card>
    </Block>
  );
}

function OpenTodos({todos, onError}: {todos: Row[]; onError: (m: string | null) => void}) {
  return (
    <Block title="기한 없는 할 일" hint="열린 것만. 고치거나 더하려면 할 일 화면에서." actions={<Button size="sm" variant="ghost" label="할 일 화면" onClick={() => go('todos')} />}>
      {todos.length === 0 ? (
        <EmptyState isCompact title="없습니다" />
      ) : (
        <Card padding={1}>
          <List density="compact" hasDividers>
            {todos.map(t => (
              <TodoItem key={t.id} t={t} onError={onError} />
            ))}
          </List>
        </Card>
      )}
    </Block>
  );
}

/** route는 이 화면의 주소다(설정 모달이 떠 있는 동안에는 모달을 열기 전의 주소 — App이 넘긴다). */
export function CalendarPage({route}: {route: string[]}) {
  const view: View = route[1] === 'day' || route[1] === 'month' ? route[1] : 'week';
  const today = new Date();
  const anchor = route[2] && /^\d{4}-\d{2}-\d{2}$/.test(route[2]) ? parseYmd(route[2]) : today;
  const {first, last} = rangeOf(view, anchor);
  const from = ymd(first);
  const to = ymd(last);
  const events = useData<Row[]>(`/api/calendar-events?from=${from}&to=${to}`);
  const dated = useData<Row[]>(`/api/todos?status=all&from=${from}&to=${to}`);
  const open = useData<Row[]>('/api/todos?status=open');
  const calendars = useData<Row[]>('/api/calendars');
  const connections = useData<Row[]>('/api/connections');
  const [selected, setSelected] = useState<Row | null>(null);
  const [form, setForm] = useState<{event: Row | null; day: Date} | null>(null);
  const [removing, setRemoving] = useState<Row | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState<{ok: boolean; lines: string[]} | null>(null);

  const cals = calendars.data ?? [];
  const colorOf = (calId: string) => {
    const i = cals.findIndex(c => c.id === calId);
    return tokenColor(cals[i]?.color, Math.max(i, 0));
  };
  const conns = (connections.data ?? []).filter(c => c.calendar);
  const needLogin = conns.filter(c => c.status === 'login_required');
  const todos = (dated.data ?? []).filter(t => t.status !== 'dropped');
  const days = byDay(first, last, events.data ?? [], todos);
  const shown = view === 'day' ? days : days.filter(d => d.events.length || d.todos.length || (view === 'week' && d.key === ymd(today)));
  const undated = (open.data ?? []).filter(t => !t.due_date);
  const setRoute = (v: View, d: Date) => go(`calendar/${v}/${ymd(d)}`);

  const syncNow = async () => {
    setSyncing(true);
    setSyncNote(null);
    try {
      const res = await api<Row[]>('POST', '/api/calendars/sync', {});
      const bad = res.filter(r => !r.ok && !r.skipped);
      setSyncNote({
        ok: bad.length === 0,
        lines: res.length
          ? res.map(r => (r.skipped ? `${r.name}: 건너뜀 — ${r.skipped}` : r.ok ? `${r.name}: 동기화함 (더함 ${r.added} · 고침 ${r.updated} · 지움 ${r.removed})${r.calendar_errors.length ? ` · 캘린더 오류 ${r.calendar_errors.length}건` : ''}` : `${r.name}: 실패 — ${r.error?.message ?? ''}`))
          : ['캘린더를 쓰는 켜 둔 연결 계정이 없습니다.'],
      });
    } catch (err) {
      setSyncNote({ok: false, lines: [(err as Error).message]});
    } finally {
      setSyncing(false);
      // 바뀐 일정이 없는 동기화는 실시간 이벤트가 오지 않을 수 있다. 캘린더 목록 · 실패 표시 · 마지막 동기화 때를 바로 새로 읽는다.
      connections.reload();
      calendars.reload();
      events.reload();
    }
  };

  return (
    <Page
      title="일정"
      description="여러 연결 계정의 캘린더 일정과 기한이 있는 할 일을 한 목록에서 봅니다."
      width={1100}
      error={events.error ?? dated.error ?? calendars.error ?? connections.error ?? open.error}
      actions={
        <HStack gap={2} wrap="wrap" vAlign="center">
          <Button label="지금 동기화" variant="secondary" icon={<Icon icon={ArrowPathIcon} size="sm" />} isLoading={syncing} onClick={syncNow} />
          <Button label="일정 만들기" variant="primary" onClick={() => setForm({event: null, day: view === 'day' ? anchor : today})} />
        </HStack>
      }>
      {needLogin.length > 0 && (
        <Banner status="error" title={`로그인이 필요한 계정: ${needLogin.map(c => c.name).join(', ')}`} description="앱 비밀번호가 없거나 서버가 받지 않았습니다. 그동안 이 계정은 동기화하지 않고, 이미 가져온 일정만 보입니다."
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
      <TodayBrief />
      <HStack gap={2} vAlign="center" wrap="wrap">
        <SegmentedControl label="보기" size="sm" value={view} onChange={v => setRoute(v as View, v === 'day' && view !== 'day' ? today : anchor)}>
          {VIEWS.map(v => (
            <SegmentedControlItem key={v.value} value={v.value} label={v.label} />
          ))}
        </SegmentedControl>
        <HStack gap={1} vAlign="center">
          <IconButton label="이전" tooltip="이전" variant="ghost" size="sm" icon={<Icon icon={ChevronLeftIcon} size="sm" />} onClick={() => setRoute(view, shift(view, anchor, -1))} />
          <Button size="sm" variant="ghost" label="오늘로" onClick={() => setRoute(view, today)} />
          <IconButton label="다음" tooltip="다음" variant="ghost" size="sm" icon={<Icon icon={ChevronRightIcon} size="sm" />} onClick={() => setRoute(view, shift(view, anchor, 1))} />
        </HStack>
        <Heading level={2}>{rangeTitle(view, first, last)}</Heading>
      </HStack>
      <Grid columns={{minWidth: 320, max: 2}} gap={4} align="start">
        <VStack gap={4}>
          {view === 'month' && <MonthGrid first={first} last={last} days={days} today={today} onPick={d => setRoute('day', d)} />}
          {!events.data || !dated.data ? (
            <EmptyState title="읽는 중…" isCompact />
          ) : shown.every(d => !d.events.length && !d.todos.length) ? (
            <EmptyState
              title={view === 'day' ? '이날은 일정도 기한 있는 할 일도 없습니다' : '이 기간에 일정도 기한 있는 할 일도 없습니다'}
              description={cals.length ? '꺼 둔 캘린더의 일정은 보이지 않습니다.' : '연결 계정을 추가하고 “지금 동기화”를 누르면 일정이 들어옵니다.'}
              actions={<Button label="일정 만들기" variant="secondary" onClick={() => setForm({event: null, day: anchor})} />}
            />
          ) : (
            shown.map(d => <DayBlock key={d.key} d={d} today={today} colorOf={colorOf} onOpen={setSelected} onError={setError} />)
          )}
        </VStack>
        <VStack gap={4}>
          <SyncPanel conns={conns} calendars={cals} colorOf={colorOf} onError={setError} />
          <OpenTodos todos={undated} onError={setError} />
        </VStack>
      </Grid>
      <EventDetail
        e={selected}
        onClose={() => setSelected(null)}
        onEdit={e => {
          setSelected(null);
          setForm({event: e, day: anchor});
        }}
        onDelete={e => {
          setSelected(null);
          setRemoving(e);
        }}
      />
      {form && <EventForm key={form.event?.occurrence_id ?? 'new'} event={form.event} day={form.day} calendars={cals} onClose={() => setForm(null)} />}
      {removing && (
      <FormDialog
        title={`일정 “${removing.title || '(제목 없음)'}” 지우기`}
        subtitle={`${removing.connection_name} / ${removing.calendar_name}`}
        isOpen
        onClose={() => setRemoving(null)}
        submitLabel="지우기"
        isDestructive
        onSubmit={() => api('DELETE', `/api/calendar-events/${encodeURIComponent(removing.event_id)}`)}>
        <Text>{removing.recurring ? '되풀이 일정입니다. 지우면 모든 회차가 캘린더 서버에서 지워집니다. 되돌릴 수 없습니다.' : '캘린더 서버에서 지웁니다. 되돌릴 수 없습니다.'}</Text>
      </FormDialog>
      )}
    </Page>
  );
}
