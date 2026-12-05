// 복사 · 내보내기 부품(R11). 어느 화면이든(대화 · 보드의 창 · 작업 보고 · 확인 요청 · 메일 본문) 같은 복사를 쓴다.
// 복사할 글은 화면에 그려진 모양이 아니라 원문에서 만든다(src/core/copy-format.ts) — 화면 폭이 달라도 결과가 같다.
import {useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {DropdownMenu} from '@astryxdesign/core/DropdownMenu';
import {Layout, LayoutContent, LayoutFooter} from '@astryxdesign/core/Layout';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Markdown} from '@astryxdesign/core/Markdown';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {ClipboardDocumentIcon} from '@heroicons/react/24/outline';
import {COPY_FORMATS, buildCopy, copyFormats, mdSegments, type CopyFormat, type MdPart, type SourceKind} from '../../src/core/copy-format.ts';
import {exportTranscript, transcriptEntries, type ExportEntry} from '../../src/core/transcript-export.ts';
import type {Row} from './api';
import {Pick} from './ui';

/**
 * 클립보드에 넣는다. html이 있으면 HTML과 일반 텍스트를 함께 넣어 붙이는 곳이 고르게 한다.
 * 브라우저 클립보드 API를 못 쓰는 곳(보안 연결이 아닌 주소 등)에서는 복사 이벤트로 넣는다.
 */
export async function writeClipboard(c: {text: string; html?: string}): Promise<void> {
  try {
    if (c.html && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({'text/html': new Blob([c.html], {type: 'text/html'}), 'text/plain': new Blob([c.text], {type: 'text/plain'})})]);
      return;
    }
    if (!c.html && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(c.text);
      return;
    }
  } catch {
    // 아래 방법으로 한 번 더
  }
  const onCopy = (e: ClipboardEvent) => {
    e.preventDefault();
    e.clipboardData?.setData('text/plain', c.text);
    if (c.html) e.clipboardData?.setData('text/html', c.html);
  };
  document.addEventListener('copy', onCopy);
  try {
    if (!document.execCommand('copy')) throw new Error('이 브라우저에서는 복사할 수 없습니다.');
  } finally {
    document.removeEventListener('copy', onCopy);
  }
}

/** 파일로 내려받게 한다(서버를 거치지 않는다). */
export function downloadFile(name: string, mime: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], {type: mime}));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * 복사 단추: 누르면 형식을 고르는 메뉴(서식 있는 텍스트 · Markdown 원문 · 표 TSV · CSV · 일반 텍스트 · 메신저용)가 열린다.
 * label은 무엇을 복사하는지("답 복사", "표 복사" …). kind='text'는 글 그대로인 본문(메일)이다.
 */
export function CopyMenu({source, label, kind = 'markdown'}: {source: string; label: string; kind?: SourceKind}) {
  const [done, setDone] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const copy = async (f: CopyFormat) => {
    try {
      await writeClipboard(buildCopy(source, f, kind));
      setDone(`복사함 — ${COPY_FORMATS[f].label}`);
    } catch (e) {
      setDone(`복사하지 못했습니다: ${(e as Error).message}`);
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setDone(null), 2500);
  };
  return (
    <HStack gap={1} vAlign="center">
      <DropdownMenu
        renderTrigger={props => <IconButton {...props} label={label} tooltip={`${label} — 형식 고르기`} variant="ghost" size="sm" icon={<Icon icon={ClipboardDocumentIcon} size="sm" />} />}
        items={copyFormats(source, kind).map(f => ({id: f, label: COPY_FORMATS[f].label, description: COPY_FORMATS[f].description, onClick: () => void copy(f)}))}
        alignment="end"
      />
      {done && (
        <Text type="supporting" color="secondary" role="status">
          {done}
        </Text>
      )}
    </HStack>
  );
}

const PART_LABEL = {table: '표 복사', code: '코드 복사'} as const;

/** 글 조각 안(인용 · 목록)에 든 표 · 코드 블록의 복사 단추들. 몇 번째 것인지 이름에 붙인다. */
function InnerParts({parts}: {parts: MdPart[] | undefined}) {
  if (!parts?.length) return null;
  const nth = {table: 0, code: 0};
  return (
    <HStack gap={2} vAlign="center" wrap="wrap">
      <Text type="supporting" color="secondary">
        인용 · 목록 안
      </Text>
      {parts.map((p, i) => (
        <CopyMenu key={i} source={p.source} label={`${PART_LABEL[p.kind]} ${++nth[p.kind]}`} />
      ))}
    </HStack>
  );
}

/** 에이전트의 답을 그린다. 표와 코드 블록마다(인용 · 목록 안의 것까지) 따로 복사 단추를 단다(조각은 원문 줄 그대로). */
export function CopyableMarkdown({text}: {text: string}) {
  const segs = mdSegments(text);
  return (
    <VStack gap={2}>
      {segs.map((s, i) =>
        s.kind === 'text' ? (
          <VStack key={i} gap={1}>
            <Markdown contentWidth="100%" headingLevelStart={3}>
              {s.source}
            </Markdown>
            <InnerParts parts={s.parts} />
          </VStack>
        ) : (
          <HStack key={i} gap={1} vAlign="start">
            <StackItem size="fill">
              <Markdown contentWidth="100%" headingLevelStart={3}>
                {s.source}
              </Markdown>
            </StackItem>
            <CopyMenu source={s.source} label={PART_LABEL[s.kind]} />
          </HStack>
        ),
      )}
    </VStack>
  );
}

/**
 * 글 그대로 보이는 본문(작업자 보고 · 확인 요청의 내용)을 그린다. 보이는 모양은 render(기존 Prose)가 정하고,
 * 원문에 든 표 · 코드 블록마다(인용 · 목록 안의 것까지) 원문 조각으로 복사 단추를 단다.
 */
export function CopyableProse({text, render}: {text: string; render: (text: string) => ReactNode}) {
  const segs = mdSegments(text);
  if (!segs.some(s => s.kind !== 'text' || s.parts?.length)) return <>{render(text)}</>;
  return (
    <VStack gap={2}>
      {segs.map((s, i) =>
        s.kind === 'text' ? (
          <VStack key={i} gap={1}>
            {render(s.source)}
            <InnerParts parts={s.parts} />
          </VStack>
        ) : (
          <HStack key={i} gap={1} vAlign="start">
            <StackItem size="fill">{render(s.source)}</StackItem>
            <CopyMenu source={s.source} label={PART_LABEL[s.kind]} />
          </HStack>
        ),
      )}
    </VStack>
  );
}

const WHO: Record<ExportEntry['who'], string> = {user: '사용자', assistant: '에이전트', relay: '넘어온 글'};
const entryLabel = (e: ExportEntry): string => `#${e.id} ${WHO[e.who]} · ${e.text.replace(/\s+/g, ' ').slice(0, 40)}`;

/**
 * 대화 내보내기 창: 형식(.md · .html)과 범위(전체 · 고른 범위)를 고르고 파일로 내려받는다. 내용은 대화 원문에서 만든다(사람과 에이전트의 글만 —
 * 도구 호출 · 하네스가 붙인 글은 빠진다). 같은 내용을 터미널에서는 iris session export 로 만든다.
 */
export function ExportDialog({detail, isOpen, onClose}: {detail: Row; isOpen: boolean; onClose: () => void}) {
  const entries = useMemo(() => transcriptEntries(detail.messages ?? [], detail.state?.carry), [detail.messages, detail.state?.carry]);
  const [format, setFormat] = useState<'md' | 'html'>('md');
  const [range, setRange] = useState<'all' | 'pick'>('all');
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const options = entries.map(e => ({value: String(e.id), label: entryLabel(e)}));
  const save = () => {
    setError(null);
    try {
      const picked = range === 'pick' ? {from: Number(from ?? entries[0]?.id), to: Number(to ?? entries[entries.length - 1]?.id)} : {};
      const r = exportTranscript({id: detail.id, title: detail.title, profile: detail.profile?.name ?? null, project: detail.project?.name ?? null}, entries, {format, now: Date.now(), ...picked});
      downloadFile(r.filename, r.mime, r.content);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Dialog isOpen={isOpen} onOpenChange={open => !open && onClose()} purpose="form" width={560}>
      <Layout
        header={<DialogHeader title="대화 내보내기" subtitle="사람과 에이전트의 글을 파일로 내려받습니다. 도구 호출 · 하네스가 붙인 글은 빠집니다." onOpenChange={onClose} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              {error && <Banner status="error" title={error} />}
              <SegmentedControl label="형식" value={format} onChange={v => setFormat(v as 'md' | 'html')}>
                <SegmentedControlItem value="md" label="Markdown (.md)" />
                <SegmentedControlItem value="html" label="웹 문서 (.html)" />
              </SegmentedControl>
              <SegmentedControl label="범위" value={range} onChange={v => setRange(v as 'all' | 'pick')}>
                <SegmentedControlItem value="all" label={`전체 (${entries.length}개)`} />
                <SegmentedControlItem value="pick" label="고른 범위" />
              </SegmentedControl>
              {range === 'pick' && (
                <VStack gap={2}>
                  <Pick label="처음 메시지" options={options} value={from ?? options[0]?.value ?? null} onChange={setFrom} />
                  <Pick label="마지막 메시지" options={options} value={to ?? options[options.length - 1]?.value ?? null} onChange={setTo} />
                </VStack>
              )}
              {entries.length === 0 && (
                <Text type="supporting" color="secondary">
                  아직 내보낼 글이 없습니다.
                </Text>
              )}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="닫기" variant="secondary" onClick={onClose} />
              <Button label="내려받기" variant="primary" onClick={save} isDisabled={entries.length === 0} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
