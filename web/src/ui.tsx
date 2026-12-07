// 여러 화면이 함께 쓰는 부품과 표기.
import {Children, createContext, isValidElement, useContext, useEffect, useState, type ComponentProps, type ReactNode} from 'react';
import {useAppShellMobile} from '@astryxdesign/core/AppShell';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Collapsible} from '@astryxdesign/core/Collapsible';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {Divider} from '@astryxdesign/core/Divider';
import {Heading} from '@astryxdesign/core/Heading';
import {Layout, LayoutContent, LayoutFooter, LayoutHeader} from '@astryxdesign/core/Layout';
import {ProgressBar} from '@astryxdesign/core/ProgressBar';
import {Selector} from '@astryxdesign/core/Selector';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import type {TableColumn} from '@astryxdesign/core/Table';
import {Text} from '@astryxdesign/core/Text';
import {Tooltip} from '@astryxdesign/core/Tooltip';
import type {Row} from './api';
import {codeFontOk} from './codeFont.ts';
import {relTime, relTimeRefreshMs} from './relTime.ts';
import {TASK_STAGE, TASK_STATUS, taskStatusView, type BadgeVariant} from './plannedTasks.ts';
import {STAGE_ORDER, stageBar, type StageTone} from './stageBar.ts';

// 상태 글 · 색은 순수 모듈(plannedTasks.ts)에 둔다 — planned(예정) 포함, Node 시험이 같은 표를 본다.
export const STATUS: Record<string, {label: string; variant: BadgeVariant}> = TASK_STATUS;

export const STAGE: Record<string, string> = TASK_STAGE;
export const RUNNERS = ['native', 'claude', 'codex', 'agy', 'shell', 'fake'];
/** 대화를 할 수 있는 실행기. */
export const CHAT_RUNNERS = ['native', 'claude', 'codex', 'agy'];
export const MERGE_POLICY: Record<string, string> = {auto: '자동 반영', approval: '승인 후 반영', none: '반영 안 함'};
export const SCOPE: Record<string, string> = {global: '공통', profile: '프로필', project: '프로젝트', project_profile: '프로젝트×프로필'};
export const ACCOUNT_STATE: Record<string, {label: string; variant: BadgeVariant}> = {
  limited: {label: '한도 대기', variant: 'warning'},
  auth_blocked: {label: '인증 막힘', variant: 'error'},
  probe: {label: '시험 중', variant: 'info'},
};

export function StatusBadge({task}: {task: Row}) {
  // 예정은 단계 없이 "예정" / "결정 필요", 그 밖은 "상태 · 단계"(목록 · 서랍 · 확인 요청 어디서나 같은 글).
  const s = taskStatusView(task);
  return <Badge variant={s.variant} label={s.label} />;
}

/** 지난 시각: 글은 relTime("방금" · "1분 전" · "어제" · "12. 05.") 한 곳에서, 마우스를 올리면 정확한 시각.
 *  화면이 다시 그려지지 않아도 시간이 흐르면 글이 바뀌도록 relTimeRefreshMs 간격으로 지금 시각을 다시 읽는다. */
export function Time({ms}: {ms: number | null | undefined}) {
  const [now, setNow] = useState(() => Date.now());
  const live = typeof ms === 'number' && ms > 0;
  const interval = live ? relTimeRefreshMs(ms, now) : 0;
  useEffect(() => {
    if (!interval) return;
    setNow(Date.now()); // ms가 바뀌었거나 간격이 바뀌면 바로 맞춘 뒤 그 간격으로
    const timer = setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(timer);
  }, [ms, interval]);
  if (!ms) return <Text color="secondary">-</Text>;
  const full = new Date(ms).toLocaleString('ko-KR', {dateStyle: 'long', timeStyle: 'medium'});
  return (
    <Tooltip content={full}>
      <Text type="supporting" color="secondary">{relTime(ms, Math.max(now, Date.now()))}</Text>
    </Tooltip>
  );
}

export function fmtClock(ms: number | null | undefined): string {
  if (!ms) return '-';
  return new Date(ms).toLocaleString('ko-KR', {month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false});
}

/** 시각을 "14:32"로, 오늘이 아니면 "12. 05. 14:32"로. */
export function fmtHM(ms: number): string {
  const d = new Date(ms);
  const sameDay = d.toDateString() === new Date().toDateString();
  return d.toLocaleString('ko-KR', {...(sameDay ? {} : {month: '2-digit', day: '2-digit'}), hour: '2-digit', minute: '2-digit', hour12: false});
}

/** 토큰 수를 짧게: 1.2M · 340k · 999. */
export function fmtTokens(n: number): string {
  if (n >= 999_500) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(Math.round(n));
}

/** 환산 비용 옆에 늘 붙이는 꼬리표(서버의 COST_NOTE와 같은 글). */
export const COST_NOTE = 'API 환산 추정 — 구독은 과금되지 않음';

export const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 8) : '-');

/**
 * 좁은 폭(휴대폰)인가. 경계는 AppShell이 사이드 메뉴를 햄버거 메뉴로 바꾸는 폭(테마의 md, 기본 768px 미만) 하나다.
 * 화면마다 따로 재지 않고 모두 이것을 쓴다 — 메뉴가 바뀌는 폭과 화면이 바뀌는 폭이 어긋나지 않는다.
 */
export function useNarrow(): boolean {
  return useAppShellMobile().isMobile;
}

/**
 * 좁은 폭에서 표에 남길 칸만 고른다. 넓은 폭이면 columns를 그대로 돌려준다(칸 · 순서 · 너비가 같다).
 * keep의 키가 남길 칸이고, 그 값으로 칸의 속성(너비 · 머리 · 그리기)을 덮어쓴다. 순서는 columns를 따른다.
 */
export function narrowColumns<T extends Record<string, unknown>>(columns: TableColumn<T>[], isNarrow: boolean, keep: Record<string, Partial<TableColumn<T>>>): TableColumn<T>[] {
  if (!isNarrow) return columns;
  return columns.filter(c => c.key in keep).map(c => ({...c, ...keep[c.key]}));
}

/**
 * 한 화면의 틀: 머리(제목 16 + 한 줄 요약, 오른쪽에 주요 동작)와 스크롤되는 본문. 머리 아래에 선을 긋지 않는다(docs/ui-rules.md).
 * summary는 제목 옆 한 줄 요약(숫자 요약)이다 — 한 줄을 넘으면 잘리고 마우스를 올리면 전체가 보인다.
 * description은 화면 설명 글이다 — 제목 줄에 펼치지 않고 제목 줄 아래 접힌 "화면 설명"에 넣는다(누르면 펼친다).
 * 좁은 폭에서는 요약 · 동작이 아래로 줄바꿈된다.
 */
/**
 * 화면 제목을 이미 바깥(설정 대화 상자의 머리)이 보이고 있으면 true. 그 안의 Page는 제목을 한 번 더 그리지 않는다
 * (요약 · 동작 · 화면 설명은 그대로 둔다). App.tsx의 설정 대화 상자가 감싼다.
 */
export const TitleShownOutside = createContext(false);

export function Page({title, summary, description, actions, children, width, error}: {title: string; summary?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; width?: number; error?: string | null}) {
  const outside = useContext(TitleShownOutside);
  const hasHead = !outside || Boolean(summary || description || actions);
  return (
    <Layout
      height="fill"
      contentWidth={width}
      header={
        hasHead ? (
          <LayoutHeader padding={4}>
            <PageHead title={title} summary={summary} help={description} actions={actions} />
          </LayoutHeader>
        ) : undefined
      }
      content={
        <LayoutContent padding={4} role="main">
          <VStack gap={4}>
            {error && <Banner status="error" title="서버에서 읽지 못했습니다" description={error} />}
            {children}
          </VStack>
        </LayoutContent>
      }
    />
  );
}

/**
 * 화면 제목 줄: 제목(16) 옆에 흐린 한 줄 요약, 오른쪽 끝에 동작 단추. Page가 쓰고, Page 없이 머리만 필요한 화면(대화 등)도 쓴다.
 * help(긴 설명 글)는 제목 줄 아래에 접힌 채로 둔다 — 정보는 남기되 제목 줄은 한 줄로.
 */
export function PageHead({title, summary, help, actions}: {title: ReactNode; summary?: ReactNode; help?: ReactNode; actions?: ReactNode}) {
  const outside = useContext(TitleShownOutside);
  const head = (
    <HStack gap={3} vAlign="center" wrap="wrap">
      <StackItem size="fill">
        <HStack gap={3} vAlign="center" wrap="wrap">
          {!outside && <Heading level={1}>{title}</Heading>}
          {summary && <Text color="secondary" maxLines={1}>{summary}</Text>}
        </HStack>
      </StackItem>
      {actions && (
        <HStack gap={1} vAlign="center" wrap="wrap">
          {actions}
        </HStack>
      )}
    </HStack>
  );
  if (!help) return head;
  return (
    <VStack gap={1}>
      {head}
      <Collapsible defaultIsOpen={false} chevronPosition="start" trigger={<Text type="supporting" color="secondary">화면 설명</Text>}>
        <Text type="supporting" color="secondary">{help}</Text>
      </Collapsible>
    </VStack>
  );
}

/** 묶음 제목: 13 굵게 + 흐린 개수, 오른쪽에 작은 동작. 개수가 없으면 제목만. */
export function GroupTitle({title, count, actions}: {title: ReactNode; count?: number | string | null; actions?: ReactNode}) {
  return (
    <HStack gap={2} vAlign="center">
      <StackItem size="fill">
        <HStack gap={2} vAlign="center">
          <Heading level={2}>{title}</Heading>
          {count !== undefined && count !== null && <Text type="supporting" color="secondary">{count}</Text>}
        </HStack>
      </StackItem>
      {actions}
    </HStack>
  );
}

/**
 * 선으로 나눈 줄 목록: 줄마다 위에 가는 선 하나(첫 줄 포함 — 묶음 제목과 목록을 선이 가른다). 테두리 상자를 쓰지 않는다.
 * children의 각 항목이 한 줄이다(null · false는 건너뛴다). 비어 있으면 empty를 흐린 글로 보인다.
 */
export function Rows({children, empty}: {children: ReactNode; empty?: ReactNode}) {
  const items = Children.toArray(children);
  if (!items.length) return empty ? <Text color="secondary">{empty}</Text> : null;
  return (
    <VStack gap={0}>
      {items.map((item, i) => (
        <VStack key={isValidElement(item) && item.key != null ? item.key : i} gap={0}>
          <Divider />
          <VStack paddingBlock={1.5} gap={0.5}>
            {item}
          </VStack>
        </VStack>
      ))}
    </VStack>
  );
}

/** 묶음 하나: 묶음 제목 + 선으로 나눈 줄 목록. */
export function RowGroup({title, count, actions, empty, children}: {title: ReactNode; count?: number | string | null; actions?: ReactNode; empty?: ReactNode; children: ReactNode}) {
  return (
    <VStack gap={1}>
      <GroupTitle title={title} count={count} actions={actions} />
      <Rows empty={empty}>{children}</Rows>
    </VStack>
  );
}

/** 말한 쪽 칸의 너비(시안 #chat의 왼쪽 좁은 칸). "에이전트" · 시각이 한 줄에 들어가는 만큼. */
const SPEAKER_WIDTH = 'calc(var(--spacing-12) + var(--spacing-6))';
const MINE_BACKGROUND = {backgroundColor: 'var(--color-background-muted)'} as const;

/**
 * 대화 기록의 한 차례: 왼쪽 좁은 칸에 말한 쪽 이름(흐린 작은 글)과 시각, 오른쪽에 내용. 말풍선 · 테두리 상자를 쓰지 않는다.
 * isMine(내 말)이면 줄 전체에 옅은 바탕을 깐다. who가 없으면 왼쪽 칸은 비워 둔다(내용 줄이 같은 자리에서 시작한다).
 */
export function SpeakerRow({who, at, isMine, children}: {who?: ReactNode; at?: ReactNode; isMine?: boolean; children: ReactNode}) {
  return (
    <HStack gap={3} paddingInline={3} paddingBlock={2} style={isMine ? MINE_BACKGROUND : undefined}>
      <VStack gap={0} width={SPEAKER_WIDTH} style={{flexShrink: 0}} aria-hidden={!who}>
        {who && (
          <Text type="supporting" color="secondary">
            {who}
          </Text>
        )}
        {at && (
          <Text type="supporting" color="secondary" hasTabularNumbers>
            {at}
          </Text>
        )}
      </VStack>
      <StackItem size="fill" style={{minWidth: 0}}>
        <VStack gap={2}>{children}</VStack>
      </StackItem>
    </HStack>
  );
}

const STAGE_CELL_VARIANT: Record<StageTone, 'success' | 'warning' | 'error' | 'neutral'> = {good: 'success', warn: 'warning', bad: 'error', neutral: 'neutral'};

/**
 * 단계 막대의 한 칸. Astryx ProgressBar는 최소 너비(48px)가 있어 좁은 칸에서 넘쳐 옆 글과 겹친다 —
 * 칸 밖으로 나간 부분을 잘라 칸 너비만큼만 보이게 한다(채움 0 또는 100만 쓰므로 잘라도 모양이 같다).
 */
function StageCell({label, value, variant}: {label: string; value: number; variant: 'success' | 'warning' | 'error' | 'neutral'}) {
  return (
    <StackItem size="fill" style={{overflow: 'hidden'}} aria-hidden>
      <ProgressBar label={label} isLabelHidden value={value} variant={variant} />
    </StackItem>
  );
}

/**
 * 네 칸 단계 막대(작업 · 검증 · 리뷰 · 반영) + 지금 단계 이름. 화살표 글("작업 → 검증 …") 대신 이것을 쓴다.
 * 값은 stageBar.ts의 stageBar(task)가 만든다. detail은 단계 이름 뒤에 " · "로 붙는 짧은 글(예: "2회차", "npm test").
 * 끝난 칸은 흐린 채움, 지금 칸은 상태 색(진행 초록 · 내 차례 주황 · 취소 붉은색 · 기다림은 반만 채운 흐린 색), 남은 칸은 빈 칸.
 */
export function StageBar({task, detail, isLabelHidden}: {task: Row; detail?: ReactNode; isLabelHidden?: boolean}) {
  const v = stageBar(task);
  const where = v.cells.map((c, i) => `${v.names[i]} ${c === 'done' ? '끝남' : c === 'current' ? '지금' : '아직'}`).join(', ');
  return (
    <HStack gap={2} vAlign="center" wrap="nowrap">
      <Tooltip content={where}>
        <HStack gap={0.5} vAlign="center" width="var(--spacing-12)" role="img" aria-label={`단계: ${v.label} (${where})`}>
          {v.cells.map((c, i) =>
            c === 'current' && v.tone === 'neutral' ? (
              // 기다림: 칸을 반으로 나눠 앞 반만 채운다(칸이 잘려 보이므로 값 50으로는 반이 되지 않는다).
              <StackItem key={STAGE_ORDER[i]} size="fill" aria-hidden>
                <HStack gap={0}>
                  <StageCell label={v.names[i]} value={100} variant="neutral" />
                  <StageCell label={v.names[i]} value={0} variant="neutral" />
                </HStack>
              </StackItem>
            ) : (
              <StageCell key={STAGE_ORDER[i]} label={v.names[i]} value={c === 'todo' ? 0 : 100} variant={c === 'current' ? STAGE_CELL_VARIANT[v.tone] : 'neutral'} />
            ),
          )}
        </HStack>
      </Tooltip>
      {!isLabelHidden && (
        <Text type="supporting">
          {v.label}
          {detail ? <> · {detail}</> : null}
        </Text>
      )}
    </HStack>
  );
}

/** 입력 양식 대화상자. 저장 중 표시와 서버 오류 표시를 맡는다. */
export function FormDialog({title, subtitle, isOpen, onClose, onSubmit, submitLabel = '저장', isDestructive, width = 520, children}: {
  title: string;
  subtitle?: string;
  isOpen: boolean;
  onClose: () => void;
  onSubmit: () => Promise<unknown>;
  submitLabel?: string;
  isDestructive?: boolean;
  width?: number;
  children: ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => {
    setError(null);
    onClose();
  };
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSubmit();
      close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog isOpen={isOpen} onOpenChange={open => !open && close()} purpose="form" width={width}>
      <Layout
        header={<DialogHeader title={title} subtitle={subtitle} onOpenChange={close} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              {error && <Banner status="error" title={error} />}
              {children}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="닫기" variant="secondary" onClick={close} />
              <Button label={submitLabel} variant={isDestructive ? 'destructive' : 'primary'} isLoading={busy} onClick={submit} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

/** 쉼표나 줄바꿈으로 나눈 목록 입력을 배열로. */
export const lines = (text: string): string[] => text.split('\n').map(s => s.trim()).filter(Boolean);

export function Mono({children}: {children: ReactNode}) {
  return <Text type="code">{children}</Text>;
}

/** 코드 · 경로 · 파일 이름 한 줄. 한글이 섞이면 고정폭 대신 본문 글꼴로 보인다. */
export function CodeText({text, ...rest}: {text: string} & Omit<ComponentProps<typeof Text>, 'type' | 'children'>) {
  return (
    <Text type={codeFontOk(text) ? 'code' : 'body'} {...rest}>
      {text}
    </Text>
  );
}

/** 구역 제목과 그 아래 내용. */
export function Block({title, hint, children, actions}: {title: string; hint?: string; children: ReactNode; actions?: ReactNode}) {
  return (
    <VStack gap={2}>
      <HStack gap={2} vAlign="center">
        <StackItem size="fill">
          <VStack gap={0.5}>
            <Heading level={3}>{title}</Heading>
            {hint && (
              <Text type="supporting" color="secondary">
                {hint}
              </Text>
            )}
          </VStack>
        </StackItem>
        {actions}
      </HStack>
      {children}
    </VStack>
  );
}

export interface PickOption {
  value: string;
  label: string;
  description?: string;
}

/**
 * 목록에서 하나 고르기. hasClear면 비울 수 있다(값 null). isDisabled면 고를 수 없고 disabledMessage로 까닭을 알린다.
 * valueText를 주면 닫힌 고르기에 고른 항목의 이름 대신 그 글을 보인다(목록의 글은 그대로).
 */
export function Pick({label, options, value, onChange, hasClear, description, placeholder, variant, isLabelHidden, isDisabled, disabledMessage, size, valueText}: {
  label: string;
  options: PickOption[];
  value: string | null;
  onChange: (value: string | null) => void;
  hasClear?: boolean;
  description?: string;
  placeholder?: string;
  variant?: 'input' | 'secondary' | 'ghost';
  isLabelHidden?: boolean;
  isDisabled?: boolean;
  disabledMessage?: string;
  size?: 'sm' | 'md' | 'lg';
  valueText?: string;
}) {
  const common = {label, options, description, placeholder, variant, isLabelHidden, isDisabled, disabledMessage, size, ...(valueText !== undefined ? {renderValue: () => valueText} : {})};
  if (hasClear) return <Selector {...common} value={value} onChange={onChange} hasClear />;
  return <Selector {...common} value={value ?? undefined} onChange={v => onChange(v)} />;
}
