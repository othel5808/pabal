// 맨 아래 사용량 줄(모든 화면, 전체 폭)과 누르면 그 위로 뜨는 상세 칸. 셈과 글은 usageBar.ts(순수 모듈)에 있다 — 모두 쓴 비율로 보인다.
// 값은 GET /api/accounts/summary(1분마다, 그리고 계정 쪽 실시간 이벤트가 올 때). 새로고침은 다시 읽는 길이 있는 계정(agy)만 그 길을 부르고 나머지는 다시 읽기만 한다.
import {useEffect, useRef, useState, type RefObject} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Button} from '@astryxdesign/core/Button';
import {Divider} from '@astryxdesign/core/Divider';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Link} from '@astryxdesign/core/Link';
import {Popover} from '@astryxdesign/core/Popover';
import {ProgressBar} from '@astryxdesign/core/ProgressBar';
import {ScrollableArea} from '@astryxdesign/core/ScrollableArea';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {StatusDot} from '@astryxdesign/core/StatusDot';
import {Text} from '@astryxdesign/core/Text';
import {Tooltip} from '@astryxdesign/core/Tooltip';
import {ArrowPathIcon} from '@heroicons/react/24/outline';
import {api, useAccountTick} from '../api';
import {refreshBannerView} from '../chatSettings';
import {
  DETAIL_MODE_OPTIONS, accountMark, barEntries, detailView, parseDetailMode, refreshTargets,
  type DetailMode, type ItemTone, type LimitLine, type SummaryAccount,
} from '../usageBar';

const ACCOUNTS_HREF = '#/settings/accounts';
const MODE_KEY = 'iris.usage.detail';
/** 다시 받는 주기(예전 왼쪽 "AI 계정" 칸과 같다). */
const REFRESH_MS = 60_000;
/** 줄이 좁아도 계정 단추는 줄어 잘리지 않는다 — 넘치면 줄 안에서 옆으로 민다. */
const NO_SHRINK = {flexShrink: 0} as const;
/** 맨 아래 줄의 바탕: 테마의 옅은 바탕(왼쪽 메뉴와 같은 색, 시안 관제실). */
const BAR_BACKGROUND = {backgroundColor: 'var(--color-background-muted)'} as const;
const BAR_VARIANT = {normal: 'accent', warning: 'warning', error: 'error', unknown: 'neutral'} as const;

function readMode(): DetailMode {
  try {
    return parseDetailMode(localStorage.getItem(MODE_KEY));
  } catch {
    return parseDetailMode(null);
  }
}

function saveMode(v: DetailMode): void {
  try {
    localStorage.setItem(MODE_KEY, v);
  } catch {
    /* 저장하지 못해도 화면은 그대로 쓴다 */
  }
}

/** 계정 표시: 로고 그림(늘 밝은 바탕의 작은 둥근 네모 — 검은 한 색 로고도 어두운 화면에서 보이게) 또는 실행기 글자 표시. 그림을 읽지 못하면 글자로 돌아간다. */
function Mark({runner, logos, broken, onBroken}: {runner: string; logos: string[] | null; broken: string[]; onBroken: (runner: string) => void}) {
  const m = accountMark(runner, logos, broken);
  if (m.kind === 'mark') return <Badge label={m.mark.text} variant={m.mark.variant} />;
  return (
    <img
      src={m.src}
      alt={m.mark.text}
      onError={() => onBroken(runner)}
      style={{inlineSize: '1.25rem', blockSize: '1.25rem', padding: '0.125rem', boxSizing: 'border-box', objectFit: 'contain', background: 'white', borderRadius: 'var(--radius-sm)', flexShrink: 0}}
    />
  );
}

/** 작은 막대(쓴 비율). 값을 모르면 그리지 않는다. */
function Meter({label, value, tone, width}: {label: string; value: number; tone: ItemTone; width: string}) {
  return (
    <VStack width={width}>
      <ProgressBar label={label} isLabelHidden value={value} variant={BAR_VARIANT[tone]} />
    </VStack>
  );
}

/** 상세의 한도 한 줄: 이름 · 막대 · 쓴 비율 · "…뒤 초기화". 모르는 값은 "알 수 없음"과 까닭. */
function LimitRow({line, narrow}: {line: LimitLine; narrow: boolean}) {
  return (
    <VStack gap={0.5}>
      <Tooltip content={line.note} placement="start">
        <HStack gap={2} vAlign="center">
          <VStack width={narrow ? '5rem' : '7rem'}>
            <Text type="supporting" maxLines={1}>
              {line.label}
            </Text>
          </VStack>
          <StackItem size="fill">{line.usedPct != null ? <ProgressBar label={line.label} isLabelHidden value={line.usedPct} variant={BAR_VARIANT[line.tone]} /> : null}</StackItem>
          <Text type="supporting" weight="semibold">
            {line.usedText}
          </Text>
          <VStack width={narrow ? '7.5rem' : '9rem'}>
            <Text type="supporting" color="secondary" maxLines={1}>
              {line.resetText}
            </Text>
          </VStack>
        </HStack>
      </Tooltip>
      {line.usedPct == null && (
        <Text type="supporting" color="secondary" maxLines={3}>
          {line.note}
        </Text>
      )}
    </VStack>
  );
}

function DetailPanel(p: {
  accounts: SummaryAccount[];
  logos: string[] | null;
  broken: string[];
  onBroken: (r: string) => void;
  mode: DetailMode;
  onMode: (m: DetailMode) => void;
  nowMs: number;
  busy: boolean;
  note: string | null;
  onRefresh: () => void;
  onGo: () => void;
  narrow: boolean;
}) {
  const shown = p.accounts.filter(a => !a.unlimited);
  return (
    <VStack gap={3}>
      <HStack gap={2} vAlign="center" wrap="wrap">
        <StackItem size="fill">
          <Text weight="semibold">사용량 · 모든 계정</Text>
        </StackItem>
        <SegmentedControl label="보기" size="sm" value={p.mode} onChange={v => p.onMode(parseDetailMode(v))}>
          {DETAIL_MODE_OPTIONS.map(o => (
            <SegmentedControlItem key={o.value} value={o.value} label={o.label} />
          ))}
        </SegmentedControl>
        <IconButton label="새로고침" tooltip="사용량 다시 읽기" variant="ghost" size="sm" isLoading={p.busy} icon={<Icon icon={ArrowPathIcon} size="sm" />} onClick={p.onRefresh} />
      </HStack>
      {p.note && (
        <Text type="supporting" color="secondary">
          {p.note}
        </Text>
      )}
      {shown.length === 0 && (
        <Text type="supporting" color="secondary">
          한도를 보일 AI 계정이 없습니다.
        </Text>
      )}
      {shown.map((a, i) => {
        const d = detailView(a, p.nowMs, p.mode);
        return (
          <VStack key={a.id} gap={2}>
            {i > 0 && <Divider />}
            <HStack gap={2} vAlign="center">
              <Mark runner={a.runner} logos={p.logos} broken={p.broken} onBroken={p.onBroken} />
              <StackItem size="fill">
                {/* 좁은 화면에서는 실행기를 이름 아래 줄로 내려 늘 보이게 한다(계정마다 이름 · 실행기). */}
                {p.narrow ? (
                  <VStack gap={0}>
                    <HStack gap={1} vAlign="center">
                      <Text weight="semibold" maxLines={1}>
                        {d.head.name}
                      </Text>
                      {d.blocked && <Badge label={d.blocked.label} variant={d.blocked.variant} />}
                    </HStack>
                    <Text type="supporting" color="secondary" maxLines={1}>
                      {d.head.sub}
                    </Text>
                  </VStack>
                ) : (
                  <HStack gap={1} vAlign="center">
                    <Text weight="semibold" maxLines={1}>
                      {d.head.name}
                    </Text>
                    <Text type="supporting" color="secondary" maxLines={1}>
                      {d.head.sub}
                    </Text>
                    {d.blocked && <Badge label={d.blocked.label} variant={d.blocked.variant} />}
                  </HStack>
                )}
              </StackItem>
              <Text type="supporting" color="secondary" maxLines={1}>
                {d.head.resetText}
              </Text>
              {d.head.usedText !== '—' && <Meter label={`${d.head.name} 가장 급한 한도`} value={d.head.value} tone={d.head.tone} width="4rem" />}
              <Text type="supporting" weight="semibold">
                {d.head.usedText}
              </Text>
            </HStack>
            {d.lines.map((l, n) => (
              <LimitRow key={`${l.label}-${n}`} line={l} narrow={p.narrow} />
            ))}
            {d.seen && (
              <Text type="supporting" color="secondary">
                {d.seen}
              </Text>
            )}
            {d.hint && (
              <Text type="supporting" color="secondary">
                {d.hint}
              </Text>
            )}
          </VStack>
        );
      })}
      <Divider />
      <VStack gap={2}>
        <Link href={ACCOUNTS_HREF} onClick={p.onGo} type="supporting">
          사용량 세부 정보 및 기록
        </Link>
        <Link href={ACCOUNTS_HREF} onClick={p.onGo} type="supporting">
          계정 관리…
        </Link>
      </VStack>
    </VStack>
  );
}

/**
 * 화면 맨 아래 한 줄: "사용" · 계정마다 [표시] 이름 쓴 비율 · 남은 때 · 새로고침 · (오른쪽 끝) 엔진 상태.
 * narrow: 좁은 화면(AppShell의 좁은 폭)이면 표시와 비율만, 상세 칸은 화면 아래에서 올라오는 칸.
 */
export function UsageBar({narrow, engineOn, engineText, running}: {narrow: boolean; engineOn: boolean; engineText: string; running: boolean}) {
  const tick = useAccountTick();
  const [data, setData] = useState<{accounts: SummaryAccount[]; logos: string[]} | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [beat, setBeat] = useState(0);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<DetailMode>(readMode);
  const [broken, setBroken] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const seq = useRef(0);

  const load = () => {
    const mine = ++seq.current;
    return api<{accounts: SummaryAccount[]; logos?: string[]}>('GET', '/api/accounts/summary').then(
      d => {
        if (mine !== seq.current) return;
        setData({accounts: d.accounts, logos: d.logos ?? []});
        setNowMs(Date.now());
      },
      () => {
        /* 받지 못하면 앞서 받은 것을 그대로 둔다 */
      },
    );
  };
  useEffect(() => {
    void load();
  }, [tick, beat]);
  useEffect(() => {
    const t = setInterval(() => setBeat(b => b + 1), REFRESH_MS);
    return () => clearInterval(t);
  }, []);

  const refresh = async () => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    const notes: string[] = [];
    try {
      for (const id of refreshTargets(data?.accounts ?? [])) {
        const name = data?.accounts.find(a => a.id === id)?.name ?? id;
        try {
          const res = await api<{status?: string; message?: string; retry_after_sec?: number}>('POST', `/api/accounts/${encodeURIComponent(id)}/refresh-limits`, {});
          if (res?.status !== 'ok') notes.push(`${name}: ${refreshBannerView(res).title}`);
        } catch (e) {
          const b = refreshBannerView(e instanceof Error ? e : new Error(String(e)));
          notes.push(`${name}: ${b.title}${b.description ? ` — ${b.description}` : ''}`);
        }
      }
      await load();
    } finally {
      setNote(notes.length ? notes.join(' · ') : null);
      setBusy(false);
    }
  };
  const pickMode = (m: DetailMode) => {
    setMode(m);
    saveMode(m);
  };
  const markBroken = (r: string) => setBroken(prev => (prev.includes(r) ? prev : [...prev, r]));

  const accounts = data?.accounts ?? [];
  const entries = barEntries(accounts, nowMs);
  const logos = data?.logos ?? null;
  const refreshButton = <IconButton label="사용량 새로고침" tooltip="사용량 다시 읽기" variant="ghost" size="sm" isLoading={busy} icon={<Icon icon={ArrowPathIcon} size="sm" />} onClick={() => void refresh()} />;

  return (
    <VStack gap={0}>
      <Divider />
      <HStack gap={1} vAlign="center" paddingInline={2} paddingBlock={narrow ? 1 : 0.5} style={BAR_BACKGROUND}>
        <Button ref={anchor} label={open ? '사용량 상세 닫기' : '사용량 상세 열기'} variant="ghost" size={narrow ? 'md' : 'sm'} aria-pressed={open} style={NO_SHRINK}>
          사용
        </Button>
        <StackItem size="fill">
          <HStack gap={1} vAlign="center" style={{overflowX: 'auto', scrollbarWidth: 'none'}}>
            {data && entries.length === 0 && (
              <Link href={ACCOUNTS_HREF} type="supporting">
                AI 계정 추가
              </Link>
            )}
            {entries.map(e => (
              <Tooltip key={e.id} content={<TipLines text={e.tip} />} placement="above">
                <Button
                  label={`${e.name} ${e.text} — 사용량 상세 열기`}
                  variant="ghost"
                  size={narrow ? 'md' : 'sm'}
                  style={NO_SHRINK}
                  onClick={() => setOpen(true)}>
                  <HStack gap={1} vAlign="center">
                    <Mark runner={e.runner} logos={logos} broken={broken} onBroken={markBroken} />
                    {!narrow && (
                      <Text type="supporting" color="secondary" maxLines={1}>
                        {e.name}
                      </Text>
                    )}
                    {(e.tone === 'warning' || e.tone === 'error') && <StatusDot variant={e.tone} label={e.blocked?.label ?? '한도 가까움'} />}
                    <Text type="supporting" weight="semibold">
                      {narrow ? e.short : e.text}
                    </Text>
                  </HStack>
                </Button>
              </Tooltip>
            ))}
          </HStack>
        </StackItem>
        {refreshButton}
        {!narrow && (
          <HStack gap={1} vAlign="center">
            <StatusDot variant={engineOn ? 'success' : 'warning'} label={engineOn ? '엔진 실행 중' : '엔진 꺼짐'} isPulsing={engineOn && running} />
            <Text type="supporting" color="secondary" maxLines={1}>
              {engineText}
            </Text>
          </HStack>
        )}
      </HStack>
      <Popover
        anchorRef={anchor as RefObject<HTMLElement>}
        isOpen={open}
        onOpenChange={setOpen}
        label="사용량 상세"
        placement="above"
        alignment="start"
        presentation={narrow ? 'bottom-sheet' : 'popover'}
        width="min(40rem, 96vw)"
        padding={4}
        content={
          <ScrollableArea label="사용량 상세 내용" style={{maxBlockSize: narrow ? '80dvh' : 'min(36rem, calc(100dvh - 6rem))'}}>
          <DetailPanel
            accounts={accounts}
            logos={logos}
            broken={broken}
            onBroken={markBroken}
            mode={mode}
            onMode={pickMode}
            nowMs={nowMs}
            busy={busy}
            note={note}
            onRefresh={() => void refresh()}
            onGo={() => setOpen(false)}
            narrow={narrow}
          />
          </ScrollableArea>
        }
      />
    </VStack>
  );
}

function TipLines({text}: {text: string}) {
  return (
    <VStack gap={0.5}>
      {text.split('\n').map((line, i) => (
        <Text key={i} type="supporting" color="inherit">
          {line}
        </Text>
      ))}
    </VStack>
  );
}
