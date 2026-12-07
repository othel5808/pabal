import {useEffect, useRef, useState, type ReactNode} from 'react';
import {AppShell, useAppShellMobile} from '@astryxdesign/core/AppShell';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Center} from '@astryxdesign/core/Center';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {DropdownMenu, type DropdownMenuOption} from '@astryxdesign/core/DropdownMenu';
import {Heading} from '@astryxdesign/core/Heading';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Layout, LayoutContent} from '@astryxdesign/core/Layout';
import {Link} from '@astryxdesign/core/Link';
import {NavIcon} from '@astryxdesign/core/NavIcon';
import {SideNav, SideNavCollapseButton, SideNavHeading, SideNavItem, SideNavSection} from '@astryxdesign/core/SideNav';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {StatusDot} from '@astryxdesign/core/StatusDot';
import {Text} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Tooltip} from '@astryxdesign/core/Tooltip';
import {TopNavItem} from '@astryxdesign/core/TopNav';
import {Divider} from '@astryxdesign/core/Divider';
import {
  ChatBubbleLeftRightIcon, EnvelopeIcon, QueueListIcon, FolderIcon, UserGroupIcon, KeyIcon, AcademicCapIcon, ClockIcon, ArrowDownTrayIcon, BoltIcon, Cog6ToothIcon, EyeIcon, PuzzlePieceIcon, ChartBarIcon, ChatBubbleOvalLeftEllipsisIcon, WrenchScrewdriverIcon, CheckCircleIcon, CalendarDaysIcon, LinkIcon, InboxStackIcon, CheckIcon, ChevronUpDownIcon,
} from '@heroicons/react/24/outline';
import {api, authStore, connectLive, go, hopSettingsLinks, reconnectLive, replaceRoute, useAuthRequired, useData, useLive, useRoute, type Row} from './api';
import {ChatPage} from './pages/Chat';
import {TasksPage} from './pages/Tasks';
import {TodosPage} from './pages/Todos';
import {ProjectsPage} from './pages/Projects';
import {ProfilesPage} from './pages/Profiles';
import {AccountsPage} from './pages/Accounts';
import {CalendarPage} from './pages/Calendar';
import {ConnectionsPage} from './pages/Connections';
import {LessonsPage, SchedulesPage, EventsPage, SystemPage} from './pages/Others';
import {WebhooksPage} from './pages/Webhooks';
import {DiscordPage, McpPage, SkillsPage, UsagePage} from './pages/Harness';
import {BoardPage} from './pages/Board';
import {MailboxPage} from './pages/Mailbox';
import {MailPage} from './pages/Mail';
import {UsageBar} from './components/UsageBar';
import {useWebNotify} from './components/WebNotify';
import {SETTINGS_GROUPS, closeTarget, resolveSettings, settingsLabel, settingsPath, type SettingsMark} from './settingsNav';
import {legacyRedirect, myTurnCount, tasksNavBadges} from './myTurn';
import {phoneNavMarks, type PhoneNavMark} from './phoneNav';
import {TitleShownOutside, useNarrow} from './ui';
import {yoloActive, yoloRemainingText} from './yolo';
import {queuePauseText, queuePaused, type QueueView} from './queuePause';

const SETTINGS_ICONS: Record<string, typeof QueueListIcon> = {
  accounts: KeyIcon, profiles: UserGroupIcon, skills: PuzzlePieceIcon, mcp: WrenchScrewdriverIcon, lessons: AcademicCapIcon,
  projects: FolderIcon, connections: LinkIcon, discord: ChatBubbleOvalLeftEllipsisIcon, mailbox: EnvelopeIcon, schedules: ClockIcon, webhooks: ArrowDownTrayIcon,
  usage: ChartBarIcon, events: BoltIcon, system: Cog6ToothIcon,
};

/** 설정 항목 메뉴(톱니 단추 · 모달 머리가 같이 쓴다). 열려 있는 항목에는 표시가, AI 계정에는 막힌 계정 수가 붙는다. */
function settingsMenu(current: string | null, blocked: number, pick: (id: string) => void): DropdownMenuOption[] {
  return SETTINGS_GROUPS.map(g => ({
    type: 'section' as const,
    title: g.title,
    items: g.items.map(i => ({
      label: i.label,
      icon: SETTINGS_ICONS[i.id],
      onClick: () => pick(i.id),
      endContent:
        i.id === 'accounts' && blocked ? <Badge label={`막힘 ${blocked}`} variant="error" /> : i.id === current ? <Icon icon={CheckIcon} size="sm" /> : undefined,
    })),
  }));
}

// 설정 모달 뒤에 깔 화면(모달을 열기 전에 보던 주소)과 사이드바 접힘을 이 브라우저에 기억한다.
const BEHIND_KEY = 'iris.settings.behind';
const COLLAPSED_KEY = 'iris.sidenav.collapsed';
const MARK = 'irisSettings';

function stored(store: 'session' | 'local', key: string): string | null {
  try {
    return (store === 'session' ? sessionStorage : localStorage).getItem(key);
  } catch {
    return null;
  }
}

function store(kind: 'session' | 'local', key: string, value: string): void {
  try {
    (kind === 'session' ? sessionStorage : localStorage).setItem(key, value);
  } catch {
    /* 저장하지 못해도 화면은 그대로 쓴다 */
  }
}

function settingsMark(): SettingsMark | null {
  return (window.history.state as Record<string, SettingsMark> | null)?.[MARK] ?? null;
}

/** 설정 항목 하나를 모달로 띄운다. 페이지 컴포넌트를 그대로 넣는다. 좁은 화면에서는 화면 전체를 덮는다. */
function SettingsModal({item, blocked, onPick, onClose, children}: {item: string; blocked: number; onPick: (id: string) => void; onClose: () => void; children: ReactNode}) {
  const isNarrow = useNarrow();
  return (
    <Dialog isOpen onOpenChange={open => !open && onClose()} purpose="form" variant={isNarrow ? 'fullscreen' : 'standard'} width="92dvw" maxHeight="92dvh">
      <VStack height={isNarrow ? '100%' : '84dvh'}>
        <Layout
          height="fill"
          header={
            <DialogHeader
              title={settingsLabel(item)}
              subtitle="설정"
              onOpenChange={onClose}
              endContent={
                <DropdownMenu
                  items={settingsMenu(item, blocked, onPick)}
                  alignment="end"
                  renderTrigger={props => <IconButton {...props} label="다른 설정 항목" tooltip="다른 설정 항목으로" variant="ghost" icon={<Icon icon={ChevronUpDownIcon} size="sm" />} />}
                />
              }
            />
          }
          content={
            <LayoutContent padding={0}>
              <TitleShownOutside.Provider value>{children}</TitleShownOutside.Provider>
            </LayoutContent>
          }
        />
      </VStack>
    </Dialog>
  );
}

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
      <VStack gap={4} width="100%" maxWidth={380} padding={6}>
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

/** 큐가 멈춰 있는 동안의 위쪽 표시(yolo 표시 옆). 재개는 묻지 않고 바로 한다 — 멈춤은 권한을 줄이는 쪽이라 되돌리기도 가볍다. */
function QueuePauseBanner({queue, onResume}: {queue: QueueView; onResume: () => void}) {
  const [error, setError] = useState<string | null>(null);
  const resume = async () => {
    setError(null);
    try {
      await api('POST', '/api/queue/resume');
      onResume();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Banner
      status="warning"
      container="section"
      title="큐 멈춤 — 새 작업 단계를 시작하지 않습니다"
      description={error ?? `${queuePauseText(queue, Date.now())}. 대화는 그대로 돕니다.`}
      endContent={<Button size="sm" variant="secondary" label="재개" clickAction={resume} />}
    />
  );
}

/** 사이드바 아래쪽의 엔진 상태 · 버전. 사이드바를 접으면 상태 점만 남는다(글은 점의 이름표로 읽힌다). */
function NavFooter({collapsed, engineOn, running, text, version}: {collapsed: boolean; engineOn: boolean; running: boolean; text: string; version: string}) {
  const isNarrow = useNarrow();
  const dot = <StatusDot variant={engineOn ? 'success' : 'warning'} label={collapsed && !isNarrow ? `${text} · ${version}` : engineOn ? '엔진 실행 중' : '엔진 꺼짐'} isPulsing={engineOn && running} />;
  if (collapsed && !isNarrow) return <Center padding={3}>{dot}</Center>;
  return (
    <VStack gap={1} padding={3}>
      <HStack gap={2} vAlign="center">
        {dot}
        <Text type="supporting">{text}</Text>
      </HStack>
      <Text type="supporting" color="secondary">
        {version}
      </Text>
    </VStack>
  );
}

type Collapsible = {isCollapsed: boolean; onCollapsedChange: (isCollapsed: boolean) => void; hasButton: boolean};

/** 사이드바 맨 아래 단추 줄: 접기 · 펼치기와 설정(톱니). 톱니를 누르면 설정 항목 메뉴가 뜨고, 막힌 AI 계정 수가 옆에 붙는다. */
function NavFooterIcons({collapsible, item, blocked, onPick}: {collapsible: Collapsible; item: string | null; blocked: number; onPick: (id: string) => void}) {
  const {isMobile, closeMobileNav} = useAppShellMobile();
  const collapsed = collapsible.isCollapsed && !isMobile;
  const Row = collapsed ? VStack : HStack;
  // 좁은 화면에서는 덮어 연 메뉴를 닫고 모달을 띄운다(모달을 닫았을 때 메뉴가 남아 있지 않게).
  const pick = (id: string) => {
    closeMobileNav();
    onPick(id);
  };
  const toggle = <SideNavCollapseButton collapsible={collapsible} label={collapsed ? '메뉴 펼치기' : '메뉴 접기'} />;
  // 접힌 상태에서는 펼치기 단추를 맨 아래에 둔다(톱니의 풍선말이 그 위에 떠도 가리지 않게).
  return (
    <Row gap={1} {...(collapsed ? {hAlign: 'center' as const} : {vAlign: 'center' as const})}>
      {!collapsed && toggle}
      <DropdownMenu
        items={settingsMenu(item, blocked, pick)}
        placement={collapsed ? 'end' : 'above'}
        alignment={collapsed ? 'end' : 'start'}
        renderTrigger={props => <IconButton {...props} label="설정" tooltip={blocked ? `설정 · AI 계정 막힘 ${blocked}` : '설정'} variant={item ? 'secondary' : 'ghost'} aria-pressed={Boolean(item)} icon={<Icon icon={Cog6ToothIcon} size="sm" />} />}
      />
      {blocked > 0 && <Badge label={collapsed ? String(blocked) : `막힘 ${blocked}`} variant="error" />}
      {collapsed && toggle}
    </Row>
  );
}

/**
 * 휴대전화 폭의 맨 위 가로 줄: 이름 · 화면 항목(가로로 넘겨 본다) · 엔진 상태 점 · 설정(톱니)과 막힌 AI 계정 수.
 * 넓은 화면의 왼쪽 메뉴와 같은 항목 · 같은 표시를 싣는다. 엔진 상태 · 버전 글은 점의 풍선말로 읽힌다.
 */
/** 맨 위 가로 줄 · 맨 아래 사용량 줄의 바탕: 테마의 옅은 바탕(왼쪽 메뉴와 같은 색). */
const MUTED_BAR = {backgroundColor: 'var(--color-background-muted)'} as const;
/** 휴대전화 맨 위 줄의 메뉴 항목: 줄어들지도 줄바꿈하지도 않는다. */
const NAV_ITEM_KEEP = {flexShrink: 0, whiteSpace: 'nowrap'} as const;

function PhoneNav({items, selected, item, blocked, onPick, engineOn, running, engineText, version}: {
  items: {id: string; label: string; phone?: PhoneNavMark}[];
  selected: (id: string) => boolean;
  item: string | null;
  blocked: number;
  onPick: (id: string) => void;
  engineOn: boolean;
  running: boolean;
  engineText: string;
  version: string;
}) {
  // TopNav는 휴대전화 폭에서 항목을 접어 넣은 좁은 줄이 되므로, 항목을 늘 보이는 가로 줄을 직접 짠다(TopNavItem 그대로).
  return (
    <VStack gap={0}>
      {/* 터치 화면에서는 Astryx가 글을 16으로 키워 390폭에서 다섯 항목이 22px 넘쳤다 — 항목 사이 · 양 끝 간격을 줄여 한 줄에 든다(넘치면 여전히 가로로 넘겨 본다). */}
      <HStack as="nav" aria-label="화면" gap={0.5} vAlign="center" paddingInline={0.5} paddingBlock={1} style={MUTED_BAR}>
        <Link href="#/chat" aria-label="Iris 처음 화면">
          <Text weight="semibold">Iris</Text>
        </Link>
        <StackItem size="fill" style={{minWidth: 0}}>
          <HStack gap={0} vAlign="center" style={{overflowX: 'auto', scrollbarWidth: 'none'}}>
            {items.map(n => (
              // 줄이 좁아도 항목을 줄이지 않는다(글자가 한 자씩 꺾이지 않게) — 넘치는 항목은 가로로 넘겨 본다.
              <StackItem key={n.id} style={NAV_ITEM_KEEP}>
                <TopNavItem label={n.label} href={`#/${n.id}`} isSelected={selected(n.id)}>
                  <HStack gap={1} vAlign="center" wrap="nowrap">
                    {n.label}
                    {/* 왼쪽 메뉴의 이름 붙은 배지 대신 숫자 하나(phoneNav.ts) — 다섯 항목이 390폭 한 줄에 든다. 전체 글은 풍선말로. */}
                    {n.phone && (
                      <Tooltip content={n.phone.title}>
                        <Badge label={n.phone.label} variant={n.phone.variant} />
                      </Tooltip>
                    )}
                  </HStack>
                </TopNavItem>
              </StackItem>
            ))}
          </HStack>
        </StackItem>
        <Tooltip content={`${engineText} · ${version}`}>
          <StatusDot variant={engineOn ? 'success' : 'warning'} label={`${engineText} · ${version}`} isPulsing={engineOn && running} />
        </Tooltip>
        <DropdownMenu
          items={settingsMenu(item, blocked, onPick)}
          alignment="end"
          renderTrigger={props => <IconButton {...props} label="설정" tooltip={blocked ? `설정 · AI 계정 막힘 ${blocked}` : '설정'} variant={item ? 'secondary' : 'ghost'} aria-pressed={Boolean(item)} icon={<Icon icon={Cog6ToothIcon} size="sm" />} />}
        />
        {blocked > 0 && <Badge label={String(blocked)} variant="error" />}
      </HStack>
      <Divider />
    </VStack>
  );
}

/** AppShell 안에서만 좁은 폭을 안다 — 그 값을 AppShell 밖(맨 아래 사용량 줄)으로 알린다. 그리는 것은 없다. */
function NarrowReport({onChange}: {onChange: (narrow: boolean) => void}) {
  const isNarrow = useNarrow();
  useEffect(() => onChange(isNarrow), [isNarrow, onChange]);
  return null;
}

export function App() {
  const route = useRoute();
  const routeKey = route.join('/');
  // #/settings/<항목>은 그 항목의 모달이 열린 상태다. 본문에는 모달을 열기 전에 보던 화면이 그대로 남는다.
  const {item, redirect} = resolveSettings(route);
  const legacy = legacyRedirect(route);
  const isNarrow = useNarrow();
  const behind = useRef<string[]>((stored('session', BEHIND_KEY) ?? '').split('/').filter(Boolean));
  if (!item) behind.current = route;
  const pageRoute = item ? behind.current : route;
  const page = pageRoute[0] ?? 'chat';
  const cameFromPage = useRef(false);
  const [collapsed, setCollapsed] = useState(() => stored('local', COLLAPSED_KEY) === '1');
  const [shellNarrow, setShellNarrow] = useState(false);
  const authRequired = useAuthRequired();
  const live = useLive();
  const state = useData<Row>(authRequired ? null : '/api/state');
  useEffect(connectLive, []);
  // 웹 화면의 알림: 어느 화면에 있든 새 내 차례를 한 줄 · 탭 제목 수 · (될 때만) 브라우저 알림으로(components/WebNotify.tsx).
  useWebNotify(state.data?.summary, state.data?.last_event_id, state.data?.server_time, !authRequired);
  useEffect(() => {
    // 옛 주소(항목 이름만 있는 주소)는 새 주소로 고쳐 쓴다(기록을 늘리지 않는다).
    if (redirect) replaceRoute(redirect);
    // 없어진 "확인 요청 모음" 화면의 옛 주소(inbox)는 작업 화면(맨 위 "내 차례")으로 옮긴다.
    else if (legacy) replaceRoute(legacy);
    // 새로 생긴 설정 칸에는 앱 안의 화면에서 넘어왔는지를 적어 둔다 — 닫을 때 뒤로 갈지, 주소를 바꿀지를 이것으로 정한다.
    if (item && !settingsMark()) window.history.replaceState({[MARK]: {fromPage: cameFromPage.current} satisfies SettingsMark}, '');
    if (!item) store('session', BEHIND_KEY, routeKey);
    cameFromPage.current = !item;
  }, [routeKey, item, redirect, legacy]);

  // 모달이 열려 있는 동안 화면 안의 설정 링크는 지금 칸을 바꾼다(뒤로 가기 한 번에 닫히게).
  const modalOpen = item !== null;
  useEffect(() => (modalOpen ? hopSettingsLinks() : undefined), [modalOpen]);

  if (authRequired) return <Login />;

  const s = state.data;
  const summary = s?.summary;
  const engineOn = Boolean(s?.engine?.running);
  const blocked = summary?.accounts_blocked ?? 0;
  const openSettings = (id: string) => go(settingsPath(id));
  const closeSettings = () => {
    const t = closeTarget(settingsMark(), behind.current.join('/'));
    if ('back' in t) window.history.back();
    else replaceRoute(t.replace);
  };
  const collapsible = {
    isCollapsed: collapsed,
    onCollapsedChange: (c: boolean) => {
      setCollapsed(c);
      store('local', COLLAPSED_KEY, c ? '1' : '0');
    },
    hasButton: false,
  };
  // "작업" 항목의 배지: 내 차례(답을 기다리는 확인 요청) 수와 실행 중인 작업 수. 접은 사이드바에는 항목 옆 배지가 나오지 않으므로 내 차례 수만 아이콘 아래에 따로 둔다.
  const navBadges = tasksNavBadges(summary);
  const turn = myTurnCount(summary);
  const railTurn =
    collapsed && !isNarrow && turn > 0 ? (
      <Center>
        <Tooltip content={`내 차례 ${turn} — 답을 기다리는 확인 요청`}>
          <Link href="#/tasks" aria-label={`내 차례 ${turn}`}>
            <Badge label={String(turn)} variant="warning" />
          </Link>
        </Tooltip>
      </Center>
    ) : null;
  // 왼쪽 메뉴(넓은 화면)와 맨 위 가로 줄(휴대전화)이 같은 항목을 같은 순서로 쓴다. 순서는 시안 관제실을 따른다(작업이 맨 위).
  const todoBadge = summary?.todos_open ? <Badge label={summary.todos_overdue ? `${summary.todos_open} · 지남 ${summary.todos_overdue}` : String(summary.todos_open)} variant={summary.todos_overdue ? 'error' : 'neutral'} /> : undefined;
  const taskBadges = navBadges.length ? <HStack gap={1}>{navBadges.map(b => <Badge key={b.key} label={b.label} variant={b.variant} />)}</HStack> : undefined;
  // 휴대전화 맨 위 줄은 같은 배지를 숫자 하나로 줄여 싣는다(phone). 무엇의 수인지는 풍선말 · 작업 화면 머리 줄 · 할 일 화면에서 본다.
  const phoneMarks = phoneNavMarks(summary);
  const navItems: {id: string; label: string; icon: typeof QueueListIcon; end?: ReactNode; phone?: PhoneNavMark}[] = [
    {id: 'tasks', label: '작업', icon: QueueListIcon, end: taskBadges, phone: phoneMarks.tasks},
    {id: 'chat', label: '대화', icon: ChatBubbleLeftRightIcon},
    {id: 'todos', label: '할 일', icon: CheckCircleIcon, end: todoBadge, phone: phoneMarks.todos},
    {id: 'calendar', label: '일정', icon: CalendarDaysIcon},
    {id: 'mail', label: '메일', icon: InboxStackIcon},
  ];
  const selected = (id: string) => page === id || (id === 'chat' && page === 'board');

  // yolo가 켜져 있으면 모든 화면 위쪽에 표시한다(상태는 /api/state를 새로 읽을 때 따라온다 — 시간이 다 되면 다음 읽기에서 사라진다).
  const yolo = yoloActive(s?.yolo, Date.now()) ? s!.yolo : null;
  const engineBanner =
    s && !engineOn ? (
      <Banner status="warning" container="section" title="엔진이 꺼져 있습니다" description="작업은 엔진이 돌 때만 진행됩니다. 터미널에서 iris serve 를 실행하세요(--no-engine 없이)." />
    ) : state.error && !s ? (
      <Banner status="error" container="section" title="서버에 연결할 수 없습니다" description={state.error} />
    ) : null;
  const yoloBanner = yolo ? <YoloBanner until={yolo.until} onOff={state.reload} /> : null;
  // 큐가 멈춰 있으면 yolo 표시 옆(아래)에 멈춤 표시와 "재개" 단추.
  const queueBanner = queuePaused(s?.queue) ? <QueuePauseBanner queue={s!.queue} onResume={state.reload} /> : null;
  const banners = [yoloBanner, queueBanner, engineBanner].filter(Boolean);
  const engineText = engineOn ? `엔진 실행 중 · 작업 ${s?.engine.active.length ?? 0}개` : '엔진 꺼짐';
  const running = (summary?.tasks.running ?? 0) > 0;
  const versionText = `${s ? `버전 ${s.version}` : '…'}${live === 'offline' ? ' · 실시간 연결 끊김' : ''}`;
  // AppShell은 아래 줄 자리를 주지 않으므로 세로로 감싸, 모든 화면의 맨 아래에 전체 폭 사용량 줄을 둔다.
  return (
    <VStack height="100dvh" gap={0}>
      <StackItem size="fill" style={{minHeight: 0}}>
        <AppShell
          style={{height: '100%'}}
          contentPadding={0}
          variant="section"
          // 휴대전화 폭에서는 왼쪽 메뉴를 덮어 여는 서랍 대신 맨 위 가로 줄(PhoneNav)로 보인다 — 서랍과 그 여는 단추는 쓰지 않는다.
          mobileNav={{hasToggle: false}}
          topNav={shellNarrow ? <PhoneNav items={navItems} selected={selected} item={item} blocked={blocked} onPick={openSettings} engineOn={engineOn} running={running} engineText={engineText} version={versionText} /> : undefined}
          banner={
            banners.length > 1 ? (
              <VStack gap={0}>
                {yoloBanner}
                {queueBanner}
                {engineBanner}
              </VStack>
            ) : (banners[0] ?? undefined)
          }
          sideNav={
            <SideNav
              collapsible={collapsible}
              header={<SideNavHeading heading="Iris" subheading="에이전트 하네스" headingHref="#/chat" icon={<NavIcon icon={<Icon icon={EyeIcon} size="sm" />} />} />}
              footerIcons={<NavFooterIcons collapsible={collapsible} item={item} blocked={blocked} onPick={openSettings} />}
              footer={<NavFooter collapsed={collapsed} engineOn={engineOn} running={running} text={engineText} version={versionText} />}>
              <SideNavSection title="운영" isHeaderHidden>
                {navItems.map(n => (
                  <SideNavItem key={n.id} label={n.label} icon={n.icon} href={`#/${n.id}`} isSelected={selected(n.id)} endContent={n.end} />
                ))}
                {railTurn}
              </SideNavSection>
            </SideNav>
          }>
          <NarrowReport onChange={setShellNarrow} />
          {page === 'chat' && <ChatPage sessionId={pageRoute[1] ?? null} />}
          {page === 'board' && <BoardPage spec={pageRoute[1] ?? null} />}
          {page === 'todos' && <TodosPage />}
          {page === 'tasks' && <TasksPage taskId={pageRoute[1] ?? null} summary={summary} queue={s?.queue ?? null} onQueueChange={state.reload} />}
          {page === 'calendar' && <CalendarPage route={pageRoute} />}
          {page === 'mail' && <MailPage key={pageRoute[1] ?? ''} mailId={pageRoute[1] ?? null} />}
          {item && (
            <SettingsModal item={item} blocked={blocked} onPick={openSettings} onClose={closeSettings}>
              {item === 'accounts' && <AccountsPage />}
              {item === 'profiles' && <ProfilesPage />}
              {item === 'skills' && <SkillsPage />}
              {item === 'mcp' && <McpPage />}
              {item === 'lessons' && <LessonsPage />}
              {item === 'projects' && <ProjectsPage />}
              {item === 'connections' && <ConnectionsPage />}
              {item === 'discord' && <DiscordPage />}
              {item === 'mailbox' && <MailboxPage />}
              {item === 'schedules' && <SchedulesPage />}
              {item === 'webhooks' && <WebhooksPage />}
              {item === 'usage' && <UsagePage />}
              {item === 'events' && <EventsPage />}
              {item === 'system' && <SystemPage state={s} reload={state.reload} />}
            </SettingsModal>
          )}
        </AppShell>
      </StackItem>
      <UsageBar narrow={shellNarrow} engineOn={engineOn} engineText={engineText} running={running} />
    </VStack>
  );
}
