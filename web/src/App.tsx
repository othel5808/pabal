import {useEffect, useState} from 'react';
import {AppShell} from '@astryxdesign/core/AppShell';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Card} from '@astryxdesign/core/Card';
import {Center} from '@astryxdesign/core/Center';
import {Heading} from '@astryxdesign/core/Heading';
import {Icon} from '@astryxdesign/core/Icon';
import {NavIcon} from '@astryxdesign/core/NavIcon';
import {SideNav, SideNavHeading, SideNavItem, SideNavSection} from '@astryxdesign/core/SideNav';
import {HStack, VStack} from '@astryxdesign/core/Stack';
import {StatusDot} from '@astryxdesign/core/StatusDot';
import {Text} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {
  ChatBubbleLeftRightIcon, EnvelopeIcon, QueueListIcon, InboxIcon, FolderIcon, UserGroupIcon, KeyIcon, AcademicCapIcon, ClockIcon, BoltIcon, Cog6ToothIcon, EyeIcon, PuzzlePieceIcon, ChartBarIcon, ChatBubbleOvalLeftEllipsisIcon, WrenchScrewdriverIcon, CheckCircleIcon, CalendarDaysIcon, LinkIcon, InboxStackIcon,
} from '@heroicons/react/24/outline';
import {api, authStore, connectLive, reconnectLive, useAuthRequired, useData, useLive, useRoute, type Row} from './api';
import {ChatPage} from './pages/Chat';
import {TasksPage} from './pages/Tasks';
import {TodosPage} from './pages/Todos';
import {InboxPage} from './pages/Inbox';
import {ProjectsPage} from './pages/Projects';
import {ProfilesPage} from './pages/Profiles';
import {AccountsPage} from './pages/Accounts';
import {CalendarPage} from './pages/Calendar';
import {ConnectionsPage} from './pages/Connections';
import {LessonsPage, SchedulesPage, EventsPage, SystemPage} from './pages/Others';
import {DiscordPage, McpPage, SkillsPage, UsagePage} from './pages/Harness';
import {BoardPage} from './pages/Board';
import {MailboxPage} from './pages/Mailbox';
import {MailPage} from './pages/Mail';
import {yoloActive, yoloRemainingText} from './yolo';

function Login() {
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    try {
      await api('POST', '/api/login', {token});
      authStore.set(false);
      reconnectLive();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Center height="100dvh">
      <Card width={380} padding={6}>
        <VStack gap={4}>
          <VStack gap={1}>
            <Heading level={1}>Iris</Heading>
            <Text type="supporting" color="secondary">
              이 서버는 접근 토큰이 필요합니다. 서버를 시작할 때 지정한 토큰을 넣으세요.
            </Text>
          </VStack>
          {error && <Banner status="error" title={error} />}
          <TextInput label="접근 토큰" type="password" value={token} onChange={setToken} onEnter={submit} hasAutoFocus />
          <Button label="들어가기" variant="primary" onClick={submit} />
        </VStack>
      </Card>
    </Center>
  );
}

/** yolo가 켜져 있는 동안의 위쪽 표시. 끄기는 묻지 않고 바로 끈다(켤 때만 설정 화면에서 확인을 거친다). */
function YoloBanner({until, onOff}: {until: string | null; onOff: () => void}) {
  const [error, setError] = useState<string | null>(null);
  const off = async () => {
    setError(null);
    try {
      await api('POST', '/api/yolo', {on: false});
      onOff();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Banner
      status="error"
      container="section"
      title="YOLO — 에이전트가 승인 없이 처리 중"
      description={error ?? `${yoloRemainingText(until, Date.now())} · 작업에 묶인 사용자 몫 요청을 에이전트 · 감독이 처리합니다. 설정은 시스템 화면에 있습니다.`}
      endContent={<Button size="sm" variant="secondary" label="끄기" clickAction={off} />}
    />
  );
}

export function App() {
  const route = useRoute();
  const page = route[0] ?? 'chat';
  const authRequired = useAuthRequired();
  const live = useLive();
  const state = useData<Row>(authRequired ? null : '/api/state');
  useEffect(connectLive, []);

  if (authRequired) return <Login />;

  const s = state.data;
  const summary = s?.summary;
  const engineOn = Boolean(s?.engine?.running);
  const count = (n: number | undefined) => (n ? <Badge label={String(n)} variant="purple" /> : undefined);
  const nav = (id: string, label: string, icon: typeof QueueListIcon, endContent?: React.ReactNode) => (
    <SideNavItem key={id} label={label} icon={icon} href={`#/${id}`} isSelected={page === id || (id === 'chat' && page === 'board')} endContent={endContent} />
  );

  // yolo가 켜져 있으면 모든 화면 위쪽에 표시한다(상태는 /api/state를 새로 읽을 때 따라온다 — 시간이 다 되면 다음 읽기에서 사라진다).
  const yolo = yoloActive(s?.yolo, Date.now()) ? s!.yolo : null;
  const engineBanner =
    s && !engineOn ? (
      <Banner status="warning" container="section" title="엔진이 꺼져 있습니다" description="작업은 엔진이 돌 때만 진행됩니다. 터미널에서 iris serve 를 실행하세요(--no-engine 없이)." />
    ) : state.error && !s ? (
      <Banner status="error" container="section" title="서버에 연결할 수 없습니다" description={state.error} />
    ) : null;
  const yoloBanner = yolo ? <YoloBanner until={yolo.until} onOff={state.reload} /> : null;
  return (
    <AppShell
      contentPadding={0}
      banner={
        yoloBanner && engineBanner ? (
          <VStack gap={0}>
            {yoloBanner}
            {engineBanner}
          </VStack>
        ) : (yoloBanner ?? engineBanner ?? undefined)
      }
      sideNav={
        <SideNav
          collapsible
          header={<SideNavHeading heading="Iris" subheading="에이전트 하네스" headingHref="#/chat" icon={<NavIcon icon={<Icon icon={EyeIcon} size="sm" />} />} />}
          footer={
            <VStack gap={1} padding={3}>
              <HStack gap={2} vAlign="center">
                <StatusDot variant={engineOn ? 'success' : 'warning'} label={engineOn ? '엔진 실행 중' : '엔진 꺼짐'} isPulsing={engineOn && (summary?.tasks.running ?? 0) > 0} />
                <Text type="supporting">{engineOn ? `엔진 실행 중 · 작업 ${s?.engine.active.length ?? 0}개` : '엔진 꺼짐'}</Text>
              </HStack>
              <Text type="supporting" color="secondary">
                {s ? `버전 ${s.version}` : '…'}
                {live === 'offline' ? ' · 실시간 연결 끊김' : ''}
              </Text>
            </VStack>
          }>
          <SideNavSection title="운영" isHeaderHidden>
            {nav('chat', '대화', ChatBubbleLeftRightIcon)}
            {nav('todos', '할 일', CheckCircleIcon, summary?.todos_open ? <Badge label={summary.todos_overdue ? `${summary.todos_open} · 지남 ${summary.todos_overdue}` : String(summary.todos_open)} variant={summary.todos_overdue ? 'error' : 'neutral'} /> : undefined)}
            {nav('calendar', '일정', CalendarDaysIcon)}
            {nav('mail', '메일', InboxStackIcon)}
            {nav('tasks', '작업', QueueListIcon, summary?.tasks.running ? <Badge label={`실행 ${summary.tasks.running}`} variant="info" /> : undefined)}
            {nav('inbox', '확인함', InboxIcon, count(summary?.inbox_pending))}
          </SideNavSection>
          <SideNavSection title="구성">
            {nav('projects', '프로젝트', FolderIcon)}
            {nav('profiles', '프로필', UserGroupIcon)}
            {nav('connections', '연결 계정', LinkIcon)}
            {nav('accounts', 'AI 계정', KeyIcon, summary?.accounts_blocked ? <Badge label={`막힘 ${summary.accounts_blocked}`} variant="error" /> : undefined)}
            {nav('skills', '스킬', PuzzlePieceIcon)}
            {nav('mcp', '외부 도구', WrenchScrewdriverIcon)}
            {nav('lessons', '학습', AcademicCapIcon)}
            {nav('schedules', '예약 실행', ClockIcon)}
            {nav('discord', 'Discord', ChatBubbleOvalLeftEllipsisIcon)}
            {nav('mailbox', '비서 우편함', EnvelopeIcon)}
          </SideNavSection>
          <SideNavSection title="기록">
            {nav('usage', '기능 사용', ChartBarIcon)}
            {nav('events', '활동 기록', BoltIcon)}
            {nav('system', '시스템', Cog6ToothIcon)}
          </SideNavSection>
        </SideNav>
      }>
      {page === 'chat' && <ChatPage sessionId={route[1] ?? null} />}
      {page === 'board' && <BoardPage spec={route[1] ?? null} />}
      {page === 'mcp' && <McpPage />}
      {page === 'todos' && <TodosPage />}
      {page === 'tasks' && <TasksPage taskId={route[1] ?? null} summary={summary} />}
      {page === 'inbox' && <InboxPage />}
      {page === 'projects' && <ProjectsPage />}
      {page === 'profiles' && <ProfilesPage />}
      {page === 'accounts' && <AccountsPage />}
      {page === 'calendar' && <CalendarPage />}
      {page === 'connections' && <ConnectionsPage />}
      {page === 'lessons' && <LessonsPage />}
      {page === 'skills' && <SkillsPage />}
      {page === 'usage' && <UsagePage />}
      {page === 'discord' && <DiscordPage />}
      {page === 'mailbox' && <MailboxPage />}
      {page === 'mail' && <MailPage key={route[1] ?? ''} mailId={route[1] ?? null} />}
      {page === 'schedules' && <SchedulesPage />}
      {page === 'events' && <EventsPage />}
      {page === 'system' && <SystemPage state={s} reload={state.reload} />}
    </AppShell>
  );
}
