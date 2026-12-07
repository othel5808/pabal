// 사이드바의 "AI 계정" 칸: 연결된 계정마다 남은 양을 막대로 보인다. 셈과 글은 sidebarAccounts.ts(순수 모듈)에 있다.
import {useEffect, useRef, useState} from 'react';
import {useAppShellMobile} from '@astryxdesign/core/AppShell';
import {Badge} from '@astryxdesign/core/Badge';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Link} from '@astryxdesign/core/Link';
import {ProgressBar} from '@astryxdesign/core/ProgressBar';
import {ScrollableArea} from '@astryxdesign/core/ScrollableArea';
import {Selector} from '@astryxdesign/core/Selector';
import {SideNavSection} from '@astryxdesign/core/SideNav';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {Tooltip} from '@astryxdesign/core/Tooltip';
import {ChevronDownIcon, ChevronRightIcon} from '@heroicons/react/24/outline';
import {api, useAccountTick} from '../api';
import {FOCUS_OPTIONS, accountRowView, parseFocus, type Focus, type ItemView, type SummaryAccount} from '../sidebarAccounts';

const ACCOUNTS_HREF = '#/settings/accounts';
// 무엇을 먼저 볼지와 계정별 펼침을 이 브라우저에 기억한다.
const FOCUS_KEY = 'iris.sidenav.accounts.focus';
const OPEN_KEY = 'iris.sidenav.accounts.open';
/** 다시 받는 주기(계정 쪽 실시간 이벤트가 오면 그때도 받는다). */
const REFRESH_MS = 60_000;
/**
 * 칸의 가장 큰 높이. 계정 수와 상관없이 내용(펼친 항목까지)이 이보다 길어지면 칸 안에서만 스크롤한다 —
 * 메뉴 항목과 아래쪽 바를 가리지 않고, 펼친 내용이 아래로 잘리지 않는다. 내용이 짧으면 내용만큼만 차지한다.
 * 화면 높이에서 사이드바의 나머지(머리 · 메뉴 여섯 줄 · 칸 제목 · 아래쪽 바 · 위쪽 알림 띠 한 줄, 합쳐 32rem쯤)를 뺀 만큼이고,
 * 화면이 아주 낮아도 두세 줄은 보이게 10rem 아래로는 줄지 않는다(그때는 사이드바 전체의 스크롤이 받는다).
 */
const LIST_MAX_BLOCK = 'max(10rem, calc(100dvh - 32rem))';

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 저장하지 못해도 화면은 그대로 쓴다 */
  }
}

function readOpen(): string[] {
  try {
    const v = JSON.parse(read(OPEN_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

const BAR_VARIANT = {normal: 'accent', warning: 'warning', error: 'error', unknown: 'neutral'} as const;

/** 항목 하나의 막대. 모르는 값은 빈 막대에 "알 수 없음", 초기화가 지난 값은 빈 막대에 "지난 창". 펼쳤을 때는 아래에 언제 본 값인지. */
function ItemBar({item, showSeen}: {item: ItemView; showSeen: boolean}) {
  const bar = <ProgressBar label={item.label} value={item.value} variant={BAR_VARIANT[item.tone]} isDisabled={item.tone === 'unknown'} hasValueLabel formatValueLabel={() => item.text} />;
  const notes = showSeen ? [item.seen, item.expired].filter((n): n is string => !!n) : [];
  if (!notes.length) return bar;
  return (
    <VStack gap={0.5}>
      {bar}
      {notes.map(n => (
        <Text key={n} type="supporting" color="secondary" maxLines={2}>
          {n}
        </Text>
      ))}
    </VStack>
  );
}

function AccountRow({account, focus, isOpen, onToggle, onGo, nowMs}: {account: SummaryAccount; focus: Focus; isOpen: boolean; onToggle: () => void; onGo: () => void; nowMs: number}) {
  const v = accountRowView(account, focus, nowMs);
  const rest = v.main ? v.items.filter(i => i !== v.main && !(i.label === v.main!.label && i.text === v.main!.text)) : v.items;
  // 펼치면 나머지 항목, 항목마다 언제 본 값인지, 값이 언제 바뀌는지(실행기마다)가 보인다.
  const canOpen = rest.length > 0 || !!v.main?.seen || !!v.main?.expired || !!v.hint;
  const tip = (
    <VStack gap={0.5}>
      {v.tip.split('\n').map((line, i) => (
        <Text key={i} type="supporting" color="inherit">
          {line}
        </Text>
      ))}
    </VStack>
  );
  return (
    <Tooltip content={tip} placement="end" hasHoverIndication={false}>
      <VStack gap={1} paddingInline={2}>
        <HStack gap={1} vAlign="center">
          {canOpen && (
            <IconButton
              label={isOpen ? `${account.name} 접기` : `${account.name} 펼치기`}
              variant="ghost"
              size="sm"
              aria-expanded={isOpen}
              icon={<Icon icon={isOpen ? ChevronDownIcon : ChevronRightIcon} size="sm" />}
              onClick={onToggle}
            />
          )}
          <StackItem size="fill">
            <Link href={ACCOUNTS_HREF} onClick={onGo} color="primary" weight="medium" type="supporting" display="block" maxLines={1} label={`${account.name} — AI 계정 화면으로`}>
              {account.name}
            </Link>
          </StackItem>
          {v.blocked && <Badge label={v.blocked.label} variant={v.blocked.variant} />}
        </HStack>
        {v.unlimited && (
          <Text type="supporting" color="secondary">
            한도 없음
          </Text>
        )}
        {v.main && <ItemBar item={v.main} showSeen={canOpen && isOpen} />}
        {canOpen && isOpen && rest.map((i, n) => <ItemBar key={`${i.label}-${n}`} item={i} showSeen />)}
        {canOpen && isOpen && v.hint && (
          <Text type="supporting" color="secondary">
            {v.hint}
          </Text>
        )}
      </VStack>
    </Tooltip>
  );
}

/** 사이드바를 접었을 때(넓은 화면)는 그리지 않는다 — 막힌 계정 수는 아래 톱니 단추 옆에 남는다. */
export function SidebarAccounts({collapsed}: {collapsed: boolean}) {
  const {isMobile, closeMobileNav} = useAppShellMobile();
  const tick = useAccountTick();
  const [accounts, setAccounts] = useState<SummaryAccount[] | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [focus, setFocus] = useState<Focus>(() => parseFocus(read(FOCUS_KEY)));
  const [open, setOpen] = useState<string[]>(readOpen);
  const [beat, setBeat] = useState(0);
  const seq = useRef(0);
  const hidden = collapsed && !isMobile;

  useEffect(() => {
    if (hidden) return;
    const mine = ++seq.current;
    api<{accounts: SummaryAccount[]}>('GET', '/api/accounts/summary').then(
      d => {
        if (mine !== seq.current) return;
        setAccounts(d.accounts);
        setNowMs(Date.now());
      },
      () => {
        /* 받지 못하면 앞서 받은 것을 그대로 둔다 */
      },
    );
  }, [tick, beat, hidden]);
  useEffect(() => {
    const t = setInterval(() => setBeat(b => b + 1), REFRESH_MS);
    return () => clearInterval(t);
  }, []);

  if (hidden || accounts === null) return null;
  const pickFocus = (v: string | null) => {
    const f = parseFocus(v);
    setFocus(f);
    write(FOCUS_KEY, f);
  };
  const toggle = (id: string) => {
    setOpen(prev => {
      const next = prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id];
      write(OPEN_KEY, JSON.stringify(next));
      return next;
    });
  };
  // 좁은 화면에서는 덮어 연 메뉴를 닫고 설정 모달을 띄운다.
  const onGo = () => closeMobileNav();
  const rows = (
    <VStack gap={3} paddingBlock={1}>
      {accounts.map(a => (
        <AccountRow key={a.id} account={a} focus={focus} isOpen={open.includes(a.id)} onToggle={() => toggle(a.id)} onGo={onGo} nowMs={nowMs} />
      ))}
    </VStack>
  );
  return (
    <SideNavSection
      title="AI 계정"
      endContent={accounts.length > 0 ? <Selector label="먼저 볼 항목" isLabelHidden size="sm" variant="ghost" options={FOCUS_OPTIONS} value={focus} onChange={pickFocus} /> : undefined}>
      {accounts.length === 0 ? (
        <VStack paddingInline={2}>
          <Link href={ACCOUNTS_HREF} onClick={onGo} type="supporting">
            AI 계정 추가
          </Link>
        </VStack>
      ) : (
        <ScrollableArea label="AI 계정 목록" paddingInlineEnd={2} style={{maxBlockSize: LIST_MAX_BLOCK}}>
          {rows}
        </ScrollableArea>
      )}
    </SideNavSection>
  );
}
