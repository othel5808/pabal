// 대화 파일 탐색기 4단계: 파일 보기 칸. 파일 칸(FilePanel)에서 고른 파일을 읽기만 한다.
// 위쪽 줄: (좁은 화면) ← 목록 · 경로 · ✕ → 크기 · 고친 때 · git 상태 → 내용/변경 · 그린 모습/원문 · 내려받기 · 새 탭.
// 본문은 종류에 따라(순수 로직은 ../fileView.ts): 글 · 코드(줄 번호), 마크다운, 그림 · 소리 · 영상 · PDF(브라우저 기능), HTML · SVG는 글로, 그 밖은 내려받기만.
import React, {useEffect, useRef, useState} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {CodeBlock} from '@astryxdesign/core/CodeBlock';
import {Divider} from '@astryxdesign/core/Divider';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Markdown} from '@astryxdesign/core/Markdown';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {Spinner} from '@astryxdesign/core/Spinner';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {ArrowDownTrayIcon, ArrowTopRightOnSquareIcon, XMarkIcon} from '@heroicons/react/24/outline';
import {fileContent, fileDiff, fileRawUrl, fmtBytes, type FileContent, type FileDiff} from '../api';
import {STATUS_INFO, createLatest, type PickedFile} from '../filePanel';
import {langOf, opensInTab, viewModeOf, viewOnPick, viewTabs, type ViewMode, type ViewPick} from '../fileView';
import {Time} from '../ui';

export interface FileViewProps {
  picked: PickedFile;
  /** 바뀔 때마다 다시 읽는다(대화의 턴이 끝났을 때 · 파일 칸 새로고침). */
  reloadKey: number;
  onClose: () => void;
  /** 좁은 화면: "← 목록"으로 파일 칸에 돌아간다. */
  onBack?: () => void;
}

const KIND_LABEL: Record<ViewMode, string> = {
  text: '글',
  markdown: '마크다운',
  image: '그림',
  audio: '소리',
  video: '영상',
  pdf: 'PDF',
  source: '글로 보기',
  download: '볼 수 없는 형식',
};

const mediaStyle = {maxWidth: '100%', borderRadius: 'var(--radius-md)', objectFit: 'contain' as const, alignSelf: 'flex-start' as const};

/** 내용 찾기에서 누른 줄: 그 줄을 강조하고 보이는 곳으로 옮긴다(CodeBlock은 줄마다 data-line을 단다). */
function useJumpToLine(line: number | undefined, ready: boolean) {
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (!line || !ready) return;
    ref.current?.querySelector(`[data-line="${line}"]`)?.scrollIntoView({block: 'center'});
  }, [line, ready]);
  return {ref, highlightLines: line ? [line] : undefined};
}

function Body({picked, c}: {picked: PickedFile; c: FileContent}) {
  const mode = viewModeOf(c);
  // 줄로 열었으면 마크다운도 원문으로(그린 모습에는 줄이 없다).
  const [md, setMd] = useState<'rendered' | 'source'>(picked.line ? 'source' : 'rendered');
  const jump = useJumpToLine(picked.line, mode === 'text' || mode === 'source' || (mode === 'markdown' && md === 'source'));
  const raw = fileRawUrl(picked.root, picked.path);
  const cut = c.truncated && <Banner status="warning" title={`파일이 커서 앞부분만 보입니다 (모두 ${fmtBytes(c.size)}).`} description="전부 보려면 내려받으세요." />;
  switch (mode) {
    case 'text':
      return (
        <VStack gap={2}>
          {cut}
          <CodeBlock code={c.text ?? ''} language={langOf(c.path)} hasLineNumbers ref={jump.ref} highlightLines={jump.highlightLines} hasLanguageLabel={false} width="100%" container="section" />
        </VStack>
      );
    case 'source':
      return (
        <VStack gap={2}>
          <Text type="supporting" color="secondary">
            {c.kind === 'svg' ? 'SVG' : 'HTML'}는 화면에 그리지 않고 글로 보입니다.
          </Text>
          {cut}
          <CodeBlock code={c.text ?? ''} language={c.kind === 'svg' ? 'svg' : 'html'} hasLineNumbers ref={jump.ref} highlightLines={jump.highlightLines} hasLanguageLabel={false} width="100%" container="section" />
        </VStack>
      );
    case 'markdown':
      return (
        <VStack gap={2}>
          <SegmentedControl label="마크다운 보기" size="sm" value={md} onChange={v => setMd(v as 'rendered' | 'source')}>
            <SegmentedControlItem value="rendered" label="그린 모습" />
            <SegmentedControlItem value="source" label="원문" />
          </SegmentedControl>
          {cut}
          {md === 'rendered' ? (
            <Markdown contentWidth="100%" headingLevelStart={3}>
              {c.text ?? ''}
            </Markdown>
          ) : (
            <CodeBlock code={c.text ?? ''} language="markdown" hasLineNumbers ref={jump.ref} highlightLines={jump.highlightLines} hasLanguageLabel={false} width="100%" container="section" isWrapped />
          )}
        </VStack>
      );
    case 'image':
      return <img src={raw} alt={c.name} style={mediaStyle} />;
    case 'audio':
      return <audio controls preload="metadata" src={raw} style={{width: '100%'}} />;
    case 'video':
      return <video controls preload="metadata" src={raw} style={mediaStyle} />;
    case 'pdf':
      // 서버가 application/pdf로만 내준다 — 브라우저의 PDF 보기로 연다.
      return <iframe src={raw} title={`${c.name} 미리 보기`} style={{width: '100%', height: '75vh', border: 'var(--border-width-thin, thin) solid var(--color-border-subtle)', borderRadius: 'var(--radius-md)'}} />;
    default:
      return (
        <EmptyState
          isCompact
          title="이 형식은 화면에서 보지 않습니다"
          description={`${c.media_type} · ${fmtBytes(c.size)}`}
          actions={<Button label="내려받기" size="sm" href={fileRawUrl(picked.root, picked.path, {download: true})} icon={<Icon icon={ArrowDownTrayIcon} size="sm" />} />}
        />
      );
  }
}

function DiffBody({diff, error}: {diff: FileDiff | null; error: string | null}) {
  if (error) return <Banner status="error" title={error} />;
  if (!diff)
    return (
      <HStack gap={1} vAlign="center">
        <Spinner size="sm" />
        <Text type="supporting" color="secondary">
          변경을 읽는 중
        </Text>
      </HStack>
    );
  if (!diff.git) return <EmptyState isCompact title="git 저장소가 아니라 변경이 없습니다" />;
  if (!diff.diff) return <EmptyState isCompact title="커밋하지 않은 변경이 없습니다" />;
  return (
    <VStack gap={2}>
      {diff.truncated && <Banner status="warning" title="변경이 커서 앞부분만 보입니다." />}
      <CodeBlock code={diff.diff} language="diff" isDiff hasLanguageLabel={false} width="100%" container="section" />
    </VStack>
  );
}

export function FileView({picked, reloadKey, onClose, onBack}: FileViewProps) {
  const [content, setContent] = useState<FileContent | null>(null);
  const [contentError, setContentError] = useState<string | null>(null);
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);
  // 파일 칸에서 새로 고를 때마다(같은 파일을 다시 눌러도) 고른 쪽 보기로 돌아가고 본문을 새로 연다.
  const [pickState, setPickState] = useState<ViewPick<PickedFile>>(() => viewOnPick(null, picked));
  const pick = viewOnPick(pickState, picked);
  if (pick !== pickState) setPickState(pick);
  const tab = pick.tab;
  const setTab = (t: 'content' | 'diff') => setPickState({...pick, tab: t});
  // 다른 파일을 고르는 사이 늦게 온 응답은 버린다.
  const contentReq = useRef(createLatest());
  const diffReq = useRef(createLatest());
  const key = `${picked.root}\0${picked.path}`;

  useEffect(() => {
    const t = contentReq.current.begin();
    setContent(null);
    setContentError(null);
    fileContent(picked.root, picked.path).then(
      c => contentReq.current.isCurrent(t) && setContent(c),
      (e: Error) => contentReq.current.isCurrent(t) && setContentError(e.message),
    );
    // diff는 다시 읽게 비운다(변경 탭을 열면 읽는다).
    diffReq.current.cancel();
    setDiff(null);
    setDiffError(null);
  }, [key, reloadKey, picked.root, picked.path]);

  const status = content?.git ?? null;
  const tabs = viewTabs({status, contentFailed: contentError !== null, picked: picked.view});
  const shownTab = tabs.includes(tab) ? tab : tabs[0]!;

  useEffect(() => {
    if (shownTab !== 'diff' || diff || diffError) return;
    const t = diffReq.current.begin();
    fileDiff(picked.root, picked.path).then(
      d => diffReq.current.isCurrent(t) && setDiff(d),
      (e: Error) => diffReq.current.isCurrent(t) && setDiffError(e.message),
    );
  }, [shownTab, diff, diffError, picked.root, picked.path]);

  const mode = content ? viewModeOf(content) : null;
  const info = status ? STATUS_INFO[status] : diff?.status ? STATUS_INFO[diff.status] : null;

  return (
    <VStack gap={2}>
      <HStack gap={1} vAlign="center">
        {onBack && <Button label="← 목록" variant="ghost" size="sm" onClick={onBack} />}
        <StackItem size="fill">
          <Text type="code" maxLines={1} hasTruncateTooltip>
            {picked.path}
          </Text>
        </StackItem>
        <IconButton label="파일 닫기" tooltip="닫기" variant="ghost" size="sm" icon={<Icon icon={XMarkIcon} size="sm" />} onClick={onClose} />
      </HStack>
      <HStack gap={2} vAlign="center" wrap="wrap">
        {content && (
          <>
            <Text type="supporting" color="secondary" hasTabularNumbers>
              {fmtBytes(content.size)}
            </Text>
            <Text type="supporting" color="secondary">
              <Time ms={content.mtime} />
            </Text>
            {mode && (
              <Text type="supporting" color="secondary">
                {KIND_LABEL[mode]}
              </Text>
            )}
          </>
        )}
        {info && <Badge variant={info.variant} label={info.label} />}
        <StackItem size="fill" />
        {tabs.length > 1 && (
          <SegmentedControl label="내용 / 변경" size="sm" value={shownTab} onChange={v => setTab(v as 'content' | 'diff')}>
            <SegmentedControlItem value="content" label="내용" />
            <SegmentedControlItem value="diff" label="변경" />
          </SegmentedControl>
        )}
        {content && (
          <Button label="내려받기" isIconOnly tooltip="내려받기" variant="ghost" size="sm" href={fileRawUrl(picked.root, picked.path, {download: true})} icon={<Icon icon={ArrowDownTrayIcon} size="sm" />} />
        )}
        {mode && opensInTab(mode) && (
          <Button label="새 탭에서 열기" isIconOnly tooltip="새 탭에서 열기" variant="ghost" size="sm" href={fileRawUrl(picked.root, picked.path)} target="_blank" rel="noopener" icon={<Icon icon={ArrowTopRightOnSquareIcon} size="sm" />} />
        )}
      </HStack>
      <Divider />
      {shownTab === 'diff' ? (
        <DiffBody diff={diff} error={diffError} />
      ) : contentError ? (
        <Banner status="error" title={contentError} />
      ) : !content ? (
        <HStack gap={1} vAlign="center">
          <Spinner size="sm" />
          <Text type="supporting" color="secondary">
            읽는 중
          </Text>
        </HStack>
      ) : (
        <Body key={`${key}\0${pick.seq}`} picked={picked} c={content} />
      )}
    </VStack>
  );
}

export default FileView;
