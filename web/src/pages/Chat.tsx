// 대화: 하네스 본체와 직접 일하는 창구. 요청은 서버의 큐에서 처리되므로 창을 닫아도 계속되고, 다른 기기에서 이어 볼 수 있다.
import React, {Activity, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {AspectRatio} from '@astryxdesign/core/AspectRatio';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Card} from '@astryxdesign/core/Card';
import {ChatComposer, ChatComposerDrawer} from '@astryxdesign/core/Chat';
import {CodeBlock} from '@astryxdesign/core/CodeBlock';
import {Collapsible} from '@astryxdesign/core/Collapsible';
import {Divider} from '@astryxdesign/core/Divider';
import {DropdownMenu, DropdownMenuRadioGroup, DropdownMenuRadioItem} from '@astryxdesign/core/DropdownMenu';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Heading} from '@astryxdesign/core/Heading';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Tooltip} from '@astryxdesign/core/Tooltip';
import {InfoTip} from '@astryxdesign/core/InfoTip';
import {Layout, LayoutContent, LayoutFooter, LayoutHeader, LayoutPanel} from '@astryxdesign/core/Layout';
import {Link} from '@astryxdesign/core/Link';
import {ResizeHandle, useResizable} from '@astryxdesign/core/Resizable';
import {List, ListItem} from '@astryxdesign/core/List';
import {Markdown} from '@astryxdesign/core/Markdown';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {StatusDot} from '@astryxdesign/core/StatusDot';
import {Switch} from '@astryxdesign/core/Switch';
import {Text} from '@astryxdesign/core/Text';
import {ToggleButton} from '@astryxdesign/core/ToggleButton';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Thumbnail} from '@astryxdesign/core/Thumbnail';
import {Token} from '@astryxdesign/core/Token';
import {AdjustmentsHorizontalIcon, ArrowDownTrayIcon, Bars3Icon, ChevronDoubleLeftIcon, DocumentIcon, FolderOpenIcon, FilmIcon, MusicalNoteIcon, PaperClipIcon, Squares2X2Icon, XMarkIcon} from '@heroicons/react/24/outline';
import {BOARD_MAX, addToBoard, api, markSessionSeen, boardPath, fmtBytes, forgetSession, go, hasFiles, hasItem, lastBoard, lastChat, parseBoard, readItem, rememberChat, replaceRoute, startItemDrag, uploadFile, useData, type Row, type Uploaded} from '../api';
import {CodeText, FormDialog, Pick, RowGroup, SpeakerRow, Time, fmtHM, useNarrow, type PickOption} from '../ui';
import {InboxActions, Prose} from '../components/MyTurn';
import {CopyMenu, CopyableMarkdown, CopyableProse, ExportDialog} from '../copy';
import {DeleteDialog, RenameDialog, SessionRowMenu} from '../sessionMenu';
import {activityMark, afterDelete, leftSessions, noMatchText, seenTargets, shownTitle, visibleSessions, waitingButtonText, waitingFilter, waitingMeCount} from '../sessionList';
import {settingLine} from '../settingLine';
import {PROCESS_NOTE} from '../chatSettings';
import {NO_PROFILE_TEXT, changeDraft, checkModel, chooseDraftModel, createBody, createFailure, draftInput, draftYolo, draftView, newDraft, retryTarget, settleDraft, type CreatedSession, type Draft, type DraftDefaults, LOADING_SEND_TEXT, LOADING_TEXT} from '../chatDraft';
import {denyHitInResult} from '../denyRules';
import {CHAT_YOLO_DESCRIPTION, CHAT_YOLO_TITLE, chatYoloConfirmView, yoloNotesPath} from '../chatYolo';
import {agentsResultText, childAgentStatus, contextResultText, contextSettingText, contextSettingTip, contextWarnNotes, contextWindowText, statusRequestPath, type AgentsResponse, type ContextBrief, type ContextResponse, type ContextWarn} from '../chatContext';
import {GOAL_OFF_NOTE, goalBannerView, goalRecordView, goalRequest, goalResultText, goalResumeText, goalTurnView, type GoalResponse, type GoalView} from '../chatGoal';
import {checkpointNotes, restoredUndos, retryResultText, undoneLineText, type CheckpointList} from '../chatRollback';
import {RestoreDialog, RollbackListDialog, UndoDialog} from '../components/ChatRollback';
import {RELAY_HEADS, splitUserText} from '../../../src/core/transcript-export.ts';
import {bashNeedsBody, buildTranscriptItems, groupExchanges, shortFileName, thinkingPreview, toolCallHead, type ActivityStatus, type ItemSender, type TranscriptItem, type TranscriptTurn} from '../transcriptGroups';
import {TRANSCRIPT_VIEWS, TRANSCRIPT_VIEW_KEY, activityThinkingSummary, parseTranscriptView, readTranscriptView, transcriptViewRules, writeTranscriptView, type TranscriptView, type TranscriptViewRules} from '../transcriptView';
import {ModelPicker} from '../components/ModelPicker';
import {SidePanel} from '../components/SidePanel';
import {FileView} from '../components/FileView';
import {FILE_PANEL_MAX_WIDTH, FILE_PANEL_MIN_WIDTH, readPanelPrefs, writePanelPrefs, type PickedFile} from '../filePanel';
import {readSideTab, writeSideTab, type SideTab} from '../sidePanel';
import {FILE_VIEW_MAX_WIDTH, FILE_VIEW_MIN_WIDTH, fileViewLayout, readViewWidth, writeViewWidth} from '../fileView';
import {CHAT_LIST_WIDTH, chatListMode, draftSummary, folderChars, middleEllipsis, settingsSummary} from '../chatLayout';
import {ADD_PROJECT, MODEL_NOTE, NO_PROJECT, accountLineView, handoverView, inputAction, profileModelBase, profileOptions, projectOptions, resultText, sessionHeadText, settingsView, type ContinueBody, type FieldView, type PatchBody, type ProfileRef, type ProjectRef, type SessionAccount, type SessionHead, type SettingsState} from '../chatSettings';

export const MODES: Record<string, {label: string; description: string}> = {
  plan: {label: '계획', description: '읽기만 한다. 바꾸려는 내용을 계획으로 설명한다.'},
  ask: {label: '묻기', description: '파일 수정·명령 실행마다 승인을 받는다.'},
  edit: {label: '수정 자동', description: '작업 폴더 안 파일 수정은 자동, 명령 실행은 승인.'},
  auto: {label: '자동', description: '명령 실행까지 자동. 외부 공개·되돌리기 어려운 동작만 승인.'},
};
export const STATUS: Record<string, {label: string; dot: 'success' | 'warning' | 'error' | 'accent' | 'neutral'}> = {
  idle: {label: '대기', dot: 'neutral'},
  running: {label: '실행 중', dot: 'accent'},
  waiting_approval: {label: '승인 대기', dot: 'warning'},
  waiting_account: {label: '계정 대기', dot: 'warning'},
  error: {label: '오류', dot: 'error'},
};

// ── 대화 보기 방식 (기본 / 추론 보기 / 자세히) — 브라우저에 기억하고, 한 대화 보기와 보드의 모든 창이 같이 바뀐다 ──

// localStorage를 읽는 것만으로 예외가 나는 브라우저(저장소 차단)도 있어, 얻는 단계부터 감싼다.
const viewStorage = (): Storage | null => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
};
let transcriptView: TranscriptView = readTranscriptView(viewStorage());
const viewListeners = new Set<() => void>();
const emitView = () => viewListeners.forEach(f => f());

function setTranscriptView(view: TranscriptView) {
  if (view === transcriptView) return;
  transcriptView = view;
  writeTranscriptView(view, viewStorage());
  emitView();
}

function subscribeView(f: () => void) {
  viewListeners.add(f);
  // 다른 탭에서 바꾼 것도 따른다.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== TRANSCRIPT_VIEW_KEY) return;
    const next = parseTranscriptView(e.newValue);
    if (next === transcriptView) return;
    transcriptView = next;
    emitView();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    viewListeners.delete(f);
    window.removeEventListener('storage', onStorage);
  };
}

export function useTranscriptView(): TranscriptView {
  return useSyncExternalStore(subscribeView, () => transcriptView, () => transcriptView);
}

/** 제목 줄의 "대화 보기" 메뉴. */
export function TranscriptViewMenu({size}: {size?: 'sm' | 'md' | 'lg'}) {
  const view = useTranscriptView();
  const current = TRANSCRIPT_VIEWS.find(v => v.value === view) ?? TRANSCRIPT_VIEWS[0]!;
  return (
    <DropdownMenu
      renderTrigger={props => <IconButton {...props} label="대화 보기" tooltip={`대화 보기: ${current.label}`} variant="ghost" size={size} icon={<Icon icon={AdjustmentsHorizontalIcon} size="sm" />} />}
      alignment="end">
      <DropdownMenuRadioGroup label="대화 보기" value={view} onChange={v => setTranscriptView(parseTranscriptView(v))}>
        {TRANSCRIPT_VIEWS.map(v => (
          <DropdownMenuRadioItem key={v.value} value={v.value} label={v.label} description={v.description} />
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenu>
  );
}

/**
 * 접는 줄의 머리글 한 줄. 한 줄로 자르는 글(명령 · 경로 · 주소 · 파일 이름)은 띄어쓰기가 없으면 제 길이만큼 자리를 달라고 해서,
 * 그대로 두면 Collapsible의 머리글 칸이 대화 칸보다 넓어지고 화면 전체가 가로로 밀린다. 머리글의 너비를 내용이 아니라 놓인 칸이 정하게 한다.
 */
function TriggerLine({children}: {children: React.ReactNode}) {
  return (
    <HStack gap={2} vAlign="center" style={{contain: 'inline-size'}}>
      {children}
    </HStack>
  );
}

/** 도구 호출 한 줄과, 펼치면 보이는 입력·결과. */
function ToolCall({use, result, open = false}: {use: Row; result: Row | undefined; open?: boolean}) {
  const input = use.input ?? {};
  const bash = use.name === 'bash' || use.name === 'Bash';
  // 막는 규칙으로 거부된 호출은 접힌 줄에서도 걸린 규칙이 보이게 한다(거부 글 전문은 펼친 결과에 그대로).
  const denied = denyHitInResult(result);
  return (
    <Collapsible
      defaultIsOpen={open}
      chevronPosition="start"
      trigger={
        <TriggerLine>
          <StatusDot variant={!result ? 'success' : result.is_error ? 'error' : 'neutral'} label={!result ? '실행 중' : denied ? '거부' : result.is_error ? '실패' : '완료'} isPulsing={!result} />
          {denied && <Badge variant="error" label={`막는 규칙 ${denied.n}번`} />}
          <CodeText text={toolCallHead(use)} color="secondary" maxLines={1} />
        </TriggerLine>
      }>
      <VStack gap={2}>
        {!bash && <CodeBlock code={JSON.stringify(input, null, 2)} language="json" hasCopyButton={false} hasLanguageLabel={false} maxHeight={220} />}
        {bashNeedsBody(use) && <CodeBlock code={String(input.command ?? '')} language="bash" isWrapped hasCopyButton={false} hasLanguageLabel={false} maxHeight={220} />}
        {result && <CodeBlock code={String(result.content)} isWrapped hasLanguageLabel={false} maxHeight={320} />}
      </VStack>
    </Collapsible>
  );
}

/** 추론 전문(자르지 않는다). 줄바꿈은 Prose처럼 줄마다 그린다. */
function ThinkingBody({text}: {text: string}) {
  return (
    <VStack gap={2}>
      {text.trim().split(/\n{2,}/).map((para, i) => (
        <VStack gap={0.5} key={i}>
          {para.split('\n').map((line, j) => (
            <Text key={j} type="supporting" color="secondary" display="block" wordBreak="break-word">
              {line}
            </Text>
          ))}
        </VStack>
      ))}
    </VStack>
  );
}

/** 단독 추론: 한 줄로 접고, 펼치면 전문. */
function ThinkingGroup({blocks, open = false}: {blocks: string[]; open?: boolean}) {
  const label = blocks.length > 1 ? `추론 ${blocks.length}건` : '추론';
  return (
    <Collapsible
      defaultIsOpen={open}
      chevronPosition="start"
      trigger={
        <Text type="supporting" color="secondary" maxLines={1}>
          {label}
        </Text>
      }>
      <VStack gap={2}>
        {blocks.map((t, i) => (
          <ThinkingBody key={i} text={t} />
        ))}
      </VStack>
    </Collapsible>
  );
}

const ACTIVITY_DOT: Record<ActivityStatus, {variant: 'success' | 'warning' | 'error' | 'accent' | 'neutral'; label: string}> = {
  waiting_approval: {variant: 'warning', label: '승인 대기'},
  running: {variant: 'success', label: '실행 중'},
  error: {variant: 'error', label: '실패 있음'},
  pending: {variant: 'neutral', label: '결과 없음'},
  done: {variant: 'neutral', label: '완료'},
};

/** 잇단 도구 호출 · 추론 묶음: 요약 한 줄로 접고, 펼치면 호출별 줄과 추론 줄.
 * 추론 보기에서는 접힌 묶음 아래 안쪽 마지막 추론의 요약을 보인다(펼치면 안쪽 추론이 열려 있으므로 감춘다). */
function ActivityGroup({item, rules}: {item: Extract<TranscriptItem, {kind: 'activity'}>; rules: TranscriptViewRules}) {
  const dot = ACTIVITY_DOT[item.status];
  const [isOpen, setIsOpen] = useState(rules.activityOpen);
  const summary = rules.showThinkingSummary ? activityThinkingSummary(item.entries) : null;
  const group = (
    <Collapsible
      defaultIsOpen={rules.activityOpen}
      onOpenChange={setIsOpen}
      chevronPosition="start"
      trigger={
        <TriggerLine>
          <StatusDot variant={dot.variant} label={dot.label} isPulsing={item.status === 'running'} />
          <Text type="supporting" color={item.status === 'error' ? 'primary' : 'secondary'} maxLines={1}>
            {item.summary}
          </Text>
        </TriggerLine>
      }>
      <VStack gap={1}>
        {item.entries.map(e =>
          e.kind === 'tool_use' ? (
            <ToolCall key={e.key} use={e.use} result={e.result} open={rules.toolOpen} />
          ) : (
            <Collapsible
              key={e.key}
              defaultIsOpen={rules.thinkingOpen}
              chevronPosition="start"
              trigger={
                <TriggerLine>
                  <Text type="supporting" color="secondary" maxLines={1}>
                    {`추론 — ${thinkingPreview(e.text)}`}
                  </Text>
                </TriggerLine>
              }>
              <ThinkingBody text={e.text} />
            </Collapsible>
          ),
        )}
      </VStack>
    </Collapsible>
  );
  // 감싸는 짜임은 열고 닫아도, 첫 추론이 들어와 요약이 생겨도 그대로 둔다(바뀌면 Collapsible이 새로 그려져 다시 닫힌다).
  return (
    <VStack gap={1}>
      {group}
      {summary && !isOpen && (
        <Text type="supporting" color="secondary" maxLines={3} wordBreak="break-word">
          {summary}
        </Text>
      )}
    </VStack>
  );
}

// ── 첨부 (이미지 · 오디오 · 영상 · 문서) ──

const MAX_IMAGES = 4;
const MAX_FILES = 8;
export const FILE_KIND: Record<string, string> = {image: '이미지', audio: '오디오', video: '영상', document: '문서'};
const KIND_ICON = {image: DocumentIcon, audio: MusicalNoteIcon, video: FilmIcon, document: DocumentIcon} as const;

/** 파일 고르기 창을 띄운다. 종류는 서버가 파일 머리로 판정한다. */
function pickFiles(): Promise<File[]> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.click();
  });
}

const attUrl = (sid: string, file: string) => `/api/sessions/${sid}/attachments/${encodeURIComponent(file)}`;
const fileUrl = (sid: string, rel: string) => `/api/sessions/${sid}/files/${rel.split('/').map(encodeURIComponent).join('/')}`;

/** 메시지에 붙은 이미지. 누르면 원본을 새 창으로 연다. */
function Images({sid, blocks}: {sid: string; blocks: Row[]}) {
  const imgs = blocks.filter(b => b.type === 'image');
  if (imgs.length === 0) return null;
  return (
    <HStack gap={1} wrap="wrap">
      {imgs.map((b, i) => {
        const src = attUrl(sid, String(b.path).split('/').pop() ?? '');
        return <Thumbnail key={i} src={src} alt={b.name ?? '이미지'} label={b.name ?? '이미지'} onClick={() => window.open(src, '_blank', 'noopener')} />;
      })}
    </HStack>
  );
}

/**
 * 미디어 하나를 대화 안에서 바로 보고 재생한다: 이미지는 그림으로, 오디오·영상은 재생기로, HTML은 격리된 미리보기로.
 * 경로 글자만 보여 주고 끝내지 않는다.
 */
function MediaItem({src, kind, name, bytes}: {src: string; kind: string; name: string; bytes: number}) {
  const caption = (
    <HStack gap={2} vAlign="center" wrap="wrap">
      <Icon icon={kind === 'audio' ? MusicalNoteIcon : kind === 'video' ? FilmIcon : DocumentIcon} size="sm" color="secondary" />
      <Text type="supporting" color="secondary" maxLines={1}>
        {`${name}${bytes ? ` · ${fmtBytes(bytes)}` : ''}`}
      </Text>
      <Link href={src} target="_blank" rel="noopener" type="supporting">
        새 창에서 열기
      </Link>
    </HStack>
  );
  if (kind === 'image')
    return (
      <VStack gap={1}>
        <img src={src} alt={name} loading="lazy" style={{maxWidth: 'min(100%, 40rem)', maxHeight: '24rem', borderRadius: 'var(--radius-md)', objectFit: 'contain', alignSelf: 'flex-start'}} />
        {caption}
      </VStack>
    );
  if (kind === 'audio')
    return (
      <VStack gap={1}>
        <audio controls preload="metadata" src={src} style={{width: '100%', maxWidth: '28rem'}} />
        {caption}
      </VStack>
    );
  if (kind === 'video')
    return (
      <VStack gap={1}>
        <video controls preload="metadata" src={src} style={{maxWidth: 'min(100%, 40rem)', maxHeight: '24rem', borderRadius: 'var(--radius-md)', alignSelf: 'flex-start'}} />
        {caption}
      </VStack>
    );
  if (kind === 'html')
    return (
      <Collapsible defaultIsOpen chevronPosition="start" trigger={<TriggerLine>{caption}</TriggerLine>}>
        <AspectRatio ratio={16 / 10}>
          {/* 작업 폴더의 HTML은 격리해서 그린다: 스크립트는 돌지만 이 화면의 출처·쿠키를 갖지 못한다. */}
          <iframe src={src} title={`${name} 미리보기`} sandbox="allow-scripts" loading="lazy" style={{width: '100%', height: '100%', border: 'var(--border-width-thin, thin) solid var(--color-border-subtle)', borderRadius: 'var(--radius-md)', background: 'white'}} />
        </AspectRatio>
      </Collapsible>
    );
  return caption;
}

/** 에이전트가 만들거나 가리킨 작업 폴더의 미디어. */
function MediaList({sid, media}: {sid: string; media: Row[] | undefined}) {
  if (!media?.length) return null;
  return (
    <VStack gap={3}>
      {media.map(m => (
        <MediaItem key={m.rel} src={fileUrl(sid, m.rel)} kind={m.kind} name={m.rel} bytes={m.bytes} />
      ))}
    </VStack>
  );
}

/** 사용자가 붙인 이미지 아닌 파일(오디오 · 영상 · 문서). */
function Files({sid, files}: {sid: string; files: Row[] | undefined}) {
  if (!files?.length) return null;
  return (
    <VStack gap={2} hAlign="start">
      {files.map(f =>
        f.kind === 'audio' || f.kind === 'video' ? (
          <VStack key={f.file} gap={0} maxWidth="40rem">
            <MediaItem src={attUrl(sid, f.file)} kind={f.kind} name={f.name} bytes={f.bytes} />
          </VStack>
        ) : (
          <Token key={f.file} label={`${shortFileName(f.name)} · ${fmtBytes(f.bytes)}`} description={f.name} icon={<Icon icon={DocumentIcon} size="sm" />} href={attUrl(sid, f.file)} />
        ),
      )}
    </VStack>
  );
}

/** 사용자 메시지에서 하네스가 붙인 부분(환경 · 안내 · 첨부 설명 · 이어 온 대화의 첫 요청에 붙인 발췌)을 뗀다. 내보내기와 같은 규칙이다. */
function userText(blocks: Row[], carry?: {first: boolean; carry: Row | null | undefined}): {text: string; hint: string | undefined} {
  return splitUserText(blocks.filter(b => b.type === 'text').map(b => b.text).join('\n'), carry?.carry ?? null, carry?.first ?? false);
}

const TURN_SENDER = {user: '나', relay: '넘어온 글', agent: '에이전트'} as const;

/** 차례 하나의 줄: 말한 쪽 이름 · 시각은 왼쪽 좁은 칸에, 내 말은 옅은 바탕(ui.tsx SpeakerRow). 한 번에 보낸 것이 여기서 시작한다. */
function TurnRow({sender, at, children}: {sender: TranscriptTurn['sender']; at: number | null; children: React.ReactNode}) {
  return (
    <SpeakerRow who={sender ? TURN_SENDER[sender] : undefined} at={at !== null ? fmtHM(at) : undefined} isMine={sender === 'user'}>
      {children}
    </SpeakerRow>
  );
}

const HANDOFF: Record<string, string> = {open: '진행 중', done: '완료', failed: '실패', cancelled: '멈춤'};

export const TODO: Record<string, string> = {pending: '남음', doing: '하는 중', done: '끝', blocked: '막힘'};

/** 도는 중인 도구(대화 스트림의 tool_start). DB에 아직 저장되지 않은 호출(agy 등)을 한 줄로 보인다. */
export type LiveTool = {id: string; summary: string};

export function Transcript({detail, live, liveTool, checkpoints, restored}: {detail: Row; live: string; liveTool?: LiveTool | null; /** 이 대화의 스냅숏(GET …/checkpoints) — 남김 · 되돌림을 기록 사이에 한 줄로 보인다. 없으면(보드) 보이지 않는다. */ checkpoints?: CheckpointList; /** 실제로 되돌린 복원 직전 스냅숏 번호(사건 기록의 checkpoint.restored — chatRollback.ts restoredUndos). 없는 번호는 되돌림으로 보이지 않는다. */ restored?: ReadonlySet<number>}) {
  // 보기 방식을 바꾸면 key가 바뀌어 접기들이 새 기본 상태로 다시 그려진다(그 뒤엔 하나씩 열고 닫을 수 있다).
  const view = useTranscriptView();
  const rules = transcriptViewRules(view);
  const results = useMemo(() => {
    const map = new Map<string, Row>();
    for (const m of detail.messages as Row[]) for (const b of m.content as Row[]) if (b.type === 'tool_result') map.set(b.tool_use_id, b);
    return map;
  }, [detail.messages]);
  const messages = detail.messages as Row[];
  // 하네스는 이어 온 대화의 발췌를 첫 사용자 요청에만 붙인다 — 그 말풍선에서만 뗀다.
  const firstUserId = messages.find(m => m.role === 'user' && (m.kind ?? 'normal') === 'normal' && (m.content as Row[]).some(b => b.type === 'text'))?.id;
  const cli = Boolean(detail.profile?.runner && detail.profile.runner !== 'native');
  const items = useMemo(
    () => buildTranscriptItems(messages, results, {carry: detail.state?.carry, sessionStatus: detail.status, notes: [...checkpointNotes(checkpoints, restored), ...contextWarnNotes(detail.context_warns as ContextWarn[] | undefined)], undoneText: n => undoneLineText(n, cli)}),
    [messages, results, detail.state?.carry, detail.status, checkpoints, restored, cli, detail.context_warns],
  );
  const exchanges = useMemo(() => groupExchanges(items), [items]);
  const showLiveTool = !!liveTool && !messages.some(m => (m.content as Row[]).some(b => b.type === 'tool_use' && b.id === liveTool.id));
  /** 사람 쪽 메시지 · 설정 기록 · 이어 온 대화 줄. */
  const renderMessage = (m: Row, sender: ItemSender) => {
    const blocks = m.content as Row[];
    // 설정 기록(누가 · 언제 · 무엇을 바꿨는지)은 사람의 말이 아니다 — 말풍선 없이 한 줄로.
    if (m.kind === 'setting')
      return (
        <Text key={m.id} type="supporting" color="secondary">
          {settingLine(m.meta ?? {}, m.created_at)}
        </Text>
      );
    // 이어 온 대화: 어느 대화에서 왔는지와, 접어 둔 발췌. 발췌는 참고 자료다(사람의 새 요청이 아니다).
    if (m.kind === 'handover') {
      const h = handoverView(m.meta ?? {}, detail.state?.carry);
      return (
        <VStack key={m.id} gap={1}>
          <HStack gap={2} vAlign="center" wrap="wrap">
            <Text type="supporting" color="secondary">
              {h.title}
            </Text>
            {h.from && <Link href={`#/chat/${h.from}`} type="supporting">옛 대화 열기</Link>}
          </HStack>
          {h.excerpt !== null && (
            <Collapsible
              defaultIsOpen={false}
              chevronPosition="start"
              trigger={
                <Text type="supporting" color="secondary">
                  {`발췌 보기 — ${h.delivered}`}
                </Text>
              }>
              <CodeBlock code={h.excerpt || '(발췌할 글이 없습니다)'} isWrapped hasCopyButton={false} hasLanguageLabel={false} maxHeight={320} />
            </Collapsible>
          )}
        </VStack>
      );
    }
    // 지속 목표의 기록(세움 · 판정 · 멈춤 등, src/core/goal.ts record): 하네스 줄을 무엇인지 알아볼 수 있게 이름표를 붙여 한 줄로.
    const goalRec = goalRecordView(m, blocks.filter(b => b.type === 'text').map(b => String(b.text ?? '')).join('\n'));
    if (goalRec) return <GoalLine key={m.id} view={goalRec} />;
    if (m.role === 'user') {
      // 하네스가 이 요청에 붙인 안내(맞는 스킬·관련 교훈)는 사용자의 말과 따로 보여 준다.
      const {text, hint} = userText(blocks, {first: m.id === firstUserId, carry: detail.state?.carry});
      const hasImages = blocks.some(b => b.type === 'image');
      const files = m.meta?.files as Row[] | undefined;
      if (!text && !hasImages && !files?.length) return null;
      // 도구 결과와 함께 온 글 없는 이미지는 에이전트가 도구로 연 것이다(화면 갈무리, view_image). 사용자가 파일만 보낸 요청은 아래 사용자 말풍선으로 간다.
      if (sender === 'agent')
        return (
          <VStack key={m.id} gap={1}>
            <Text type="supporting" color="secondary">
              에이전트가 연 이미지
            </Text>
            <Images sid={detail.id} blocks={blocks} />
          </VStack>
        );
      if (m.kind === 'summary')
        return (
          <Banner key={m.id} status="info" title={`대화가 길어져 앞부분 ${m.meta.replaced ?? ''}개 메시지를 요약으로 바꿨습니다 (원문은 그대로 남아 있습니다)`}>
            <Prose text={text} />
          </Banner>
        );
      // 다른 대화의 에이전트나 우편함에서 온 요청은 사용자의 말과 다르게 보여 준다.
      const origin = RELAY_HEADS.find(([re]) => re.test(text));
      if (origin)
        return (
          <VStack key={m.id} gap={1}>
            <Badge variant="purple" label={origin[1]} />
            <Prose text={text.split('\n---\n(하네스 안내)')[0]!.trim()} />
          </VStack>
        );
      // 나누기 알림: 하네스가 에이전트에게 보낸 글이다. 전문 대신 한 줄로.
      if (m.meta?.split_nudge)
        return (
          <Text key={m.id} type="supporting" color="secondary">
            {`하네스 알림 — 일이 커져 나눠 맡기도록 알림(${m.meta.split_nudge}걸음)`}
          </Text>
        );
      // 목표가 넣은 요청(시작 · 이어 가기): 사용자의 말이 아님을 밝히고 한 줄로. 전문은 접어 둔다.
      const goalTurn = goalTurnView(text);
      if (goalTurn)
        return (
          <VStack key={m.id} gap={1}>
            <GoalLine view={goalTurn} />
            <Collapsible
              defaultIsOpen={false}
              chevronPosition="start"
              trigger={
                <Text type="supporting" color="secondary">
                  하네스가 보낸 글 보기
                </Text>
              }>
              <Prose text={text} />
            </Collapsible>
          </VStack>
        );
      if (text.startsWith('[하네스]'))
        return (
          <Text key={m.id} type="supporting" color="secondary">
            {text}
          </Text>
        );
      if (hint)
        return (
          <VStack key={m.id} gap={1} hAlign="start">
            <Images sid={detail.id} blocks={blocks} />
            <Files sid={detail.id} files={files} />
            {text && <Prose text={text} />}
            {text && <CopyMenu source={text} label="요청 복사" />}
            <Text type="supporting" color="secondary">
              {`하네스가 붙인 안내 — ${hint.replace(/\s+/g, ' ').slice(0, 220)}`}
            </Text>
          </VStack>
        );
      return (
        <VStack key={m.id} gap={1} hAlign="start">
          <Images sid={detail.id} blocks={blocks} />
          <Files sid={detail.id} files={files} />
          {text && <Prose text={text} />}
          {text && <CopyMenu source={text} label="요청 복사" />}
          {m.meta?.steer && (
            <Text type="supporting" color="secondary">
              진행 중에 보탠 말 — 하던 일에 바로 반영됨
            </Text>
          )}
        </VStack>
      );
    }
    return null;
  };
  const renderItem = (item: TranscriptItem) =>
    item.kind === 'note' ? (
      <Text key={item.key} type="supporting" color="secondary" display="block" wordBreak="break-word">
        {item.text}
      </Text>
    ) : item.kind === 'message' ? (
      <React.Fragment key={item.key}>{renderMessage(item.message, item.sender)}</React.Fragment>
    ) : item.kind === 'text' ? (
      <VStack key={item.key} gap={2}>
        <CopyableMarkdown text={item.text} />
        {item.copySource && <CopyMenu source={item.copySource} label="답 복사" />}
      </VStack>
    ) : item.kind === 'assistant_tail' ? (
      <VStack key={item.key} gap={2}>
        <MediaList sid={detail.id} media={item.message.media} />
        {item.message.meta?.stop === 'refusal' && <Badge variant="warning" label="모델이 요청을 거절함" />}
      </VStack>
    ) : item.kind === 'tool' ? (
      <ToolCall key={`${view}:${item.key}`} use={item.use} result={item.result} open={rules.toolOpen} />
    ) : item.kind === 'thinking' ? (
      <ThinkingGroup key={`${view}:${item.key}`} blocks={item.blocks} open={rules.thinkingOpen} />
    ) : (
      <ActivityGroup key={`${view}:${item.key}`} item={item} rules={rules} />
    );
  // 아직 저장되지 않은 것(도는 중인 도구 · 흘러나오는 글)은 에이전트의 지금 차례에 붙는다.
  const liveNodes = (showLiveTool && liveTool) || live ? (
    <>
      {showLiveTool && liveTool && (
        <HStack gap={2} vAlign="center">
          <StatusDot variant="success" label="실행 중" isPulsing />
          <CodeText text={liveTool.summary} color="secondary" maxLines={1} />
        </HStack>
      )}
      {live && (
        <Markdown contentWidth="100%" headingLevelStart={3} isStreaming>
          {live}
        </Markdown>
      )}
    </>
  ) : null;
  const lastTurn = exchanges[exchanges.length - 1]?.turns.slice(-1)[0];
  const liveJoins = lastTurn?.sender === 'agent';
  // 말풍선 대신 줄 짜임(시안 #chat): 차례마다 한 줄, 왼쪽 좁은 칸에 말한 쪽, 내 말은 옅은 바탕. 덩어리(요청 하나와 그 답) 사이는 조금 띄운다.
  return (
    <VStack gap={1}>
      {exchanges.map((ex, i) => (
        <VStack key={ex.key} gap={0}>
          {ex.turns.map(turn => (
            <TurnRow key={turn.key} sender={turn.sender} at={turn.at}>
              {turn.items.map(renderItem)}
              {liveJoins && turn === lastTurn && liveNodes}
            </TurnRow>
          ))}
          {!liveJoins && liveNodes && i === exchanges.length - 1 && (
            <TurnRow sender="agent" at={null}>
              {liveNodes}
            </TurnRow>
          )}
        </VStack>
      ))}
      {exchanges.length === 0 && liveNodes && (
        <TurnRow sender="agent" at={null}>
          {liveNodes}
        </TurnRow>
      )}
    </VStack>
  );
}

/**
 * 창 어디에서든 끌어 놓기를 받는다. accept가 종류 이름을 돌려주면 받을 수 있는 끌기다.
 * 끌고 있는 동안에는 그 종류를 돌려줘, 화면이 "여기에 놓으면 …"을 보여 줄 수 있다.
 */
export function useWindowDrop(accept: (e: DragEvent) => string | null, onDrop: (kind: string, e: DragEvent) => void): string | null {
  const [over, setOver] = useState<string | null>(null);
  const fns = useRef({accept, onDrop});
  fns.current = {accept, onDrop};
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const clear = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const onOver = (e: DragEvent) => {
      const kind = fns.current.accept(e);
      if (!kind) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      setOver(kind);
      // 끌기가 창 밖으로 나가면 dragover가 끊긴다. 잠깐 안 오면 안내를 내린다.
      clear();
      timer = setTimeout(() => setOver(null), 700);
    };
    const drop = (e: DragEvent) => {
      const kind = fns.current.accept(e);
      clear();
      setOver(null);
      if (!kind) return;
      e.preventDefault();
      fns.current.onDrop(kind, e);
    };
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', drop);
    return () => {
      clear();
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', drop);
    };
  }, []);
  return over;
}

/** 대화 본문: 기록 · 하위 에이전트 · 진행 단계 · 검증 · 걸려 있는 확인 요청 · 상태. 한 대화 보기와 보드의 창이 같이 쓴다. */
export function SessionBody({d, live, liveTool, onChanged, checkpoints, restored}: {d: Row; live: string; liveTool?: LiveTool | null; onChanged: () => void; checkpoints?: CheckpointList; restored?: ReadonlySet<number>}) {
  const todo = (d.state?.todo ?? []) as Row[];
  return (
    <VStack gap={4}>
      {d.messages.length === 0 && !live && <EmptyState title="무엇을 할까요?" description={`${d.cwd} 에서 파일을 읽고 고치고 명령을 실행합니다.`} isCompact />}
      <Transcript detail={d} live={live} liveTool={liveTool} checkpoints={checkpoints} restored={restored} />
      {d.children.length > 0 && (
        <Text type="supporting" color="secondary">
          하위·검토 에이전트: {d.children.map((c: Row) => `${c.title} (${childAgentStatus(c as {status: string}, STATUS[c.status]?.label ?? c.status)})`).join(' · ')}
        </Text>
      )}
      {(d.handoffs ?? []).length > 0 && (
        <VStack gap={0.5}>
          {(d.handoffs as Row[]).map(h => (
            <HStack key={h.id} gap={2} vAlign="center" wrap="wrap">
              <Badge variant={h.status === 'open' ? 'info' : h.status === 'done' ? 'neutral' : 'warning'} label={`${h.dir === 'out' ? '넘긴 일' : '넘겨받은 일'} · ${HANDOFF[h.status] ?? h.status}`} />
              <Link href={`#/chat/${h.peer_id}`}>{h.peer_title ?? h.peer_id}</Link>
              <Text type="supporting" color="secondary">{h.task}</Text>
            </HStack>
          ))}
        </VStack>
      )}
      {todo.length > 0 && (
        <RowGroup title="진행 단계" count={`${todo.filter(i => i.status === 'done').length}/${todo.length}`}>
          {todo.map((i, k) => (
            <HStack key={k} gap={2} vAlign="center">
              <StatusDot variant={i.status === 'done' ? 'neutral' : i.status === 'doing' ? 'success' : i.status === 'blocked' ? 'warning' : 'neutral'} label={TODO[i.status] ?? i.status} isPulsing={i.status === 'doing' && d.status === 'running'} />
              <Text color={i.status === 'done' ? 'secondary' : undefined}>{i.text}</Text>
              {i.status === 'blocked' && <Badge variant="warning" label="결정 필요" />}
            </HStack>
          ))}
        </RowGroup>
      )}
      {d.state?.last_verify && d.status === 'idle' && (
        <HStack gap={2} vAlign="center" wrap="wrap">
          <Badge variant={d.state.last_verify.passed ? 'success' : 'error'} label={d.state.last_verify.passed ? '시스템 검증 통과' : '시스템 검증 실패'} />
          <Text type="supporting" color="secondary">{`${d.state.last_verify.commands.join(' · ')} — 에이전트의 보고가 아니라 하네스가 직접 돌린 결과입니다`}</Text>
        </HStack>
      )}
      {d.inbox.map((item: Row) => (
        <Banner key={item.id} status="warning" title={item.title} collapsible={{defaultIsOpen: true}}>
          <VStack gap={3}>
            <CopyableProse text={item.body ?? ''} render={t => <Prose text={t} />} />
            {item.body && <CopyMenu source={item.body} label="요청 내용 복사" />}
            <Divider />
            <InboxActions item={item} onDone={onChanged} />
          </VStack>
        </Banner>
      ))}
      {(d.status === 'waiting_account' || d.status === 'error') && <Banner status={d.status === 'error' ? 'error' : 'warning'} title={d.status === 'error' ? '요청이 실패했습니다' : '계정을 기다리는 중입니다'} description={d.status_reason} />}
      {d.status === 'idle' && d.status_reason && (
        <Text type="supporting" color="secondary">
          {d.status_reason}
        </Text>
      )}
    </VStack>
  );
}

/**
 * 설정 줄의 한 칸: 작은 이름표와 그 값(또는 고르기).
 * 좁은 폭에서는 칸마다 한 줄을 차지하고 줄바꿈하지 않는다 — 이름표와 그 칸의 단추가 떨어지지 않고, 긴 값은 SettingFit 안에서 줄어든다.
 */
function SettingField({label, children}: {label: string; children: React.ReactNode}) {
  const isNarrow = useNarrow();
  const name = (
    <Text type="supporting" color="secondary" textWrap="nowrap">
      {label}
    </Text>
  );
  if (!isNarrow)
    return (
      // 줄 폭을 넘지 않는다 — 줄어드는 값(SettingFit shrink)이 그 안에서 줄어든다.
      <HStack gap={1} vAlign="center" wrap="wrap" style={{maxWidth: '100%'}}>
        {name}
        {children}
      </HStack>
    );
  // 좁은 폭: SettingFit만 줄어들고, 이름표 · 고르기 · 단추는 제 크기를 지킨다(StackItem 기본 static).
  return (
    <HStack gap={1} vAlign="center">
      <StackItem>{name}</StackItem>
      {React.Children.map(children, child => (React.isValidElement(child) && child.type === SettingFit ? child : child ? <StackItem>{child}</StackItem> : null))}
    </HStack>
  );
}

/**
 * 설정 칸 안에서 줄어들어도 되는 값(폴더 경로 · 이어 가기 상태 · 까닭). 좁은 폭에서만 남은 폭을 차지하고 그 안에서 줄어든다.
 * shrink면 넓은 폭에서도 줄 폭 안에서 줄어든다(폴더 — 가운데 폭에서 목록을 펴 대화 칸이 좁아져도 화면 밖으로 나가지 않게).
 */
function SettingFit({children, shrink = false}: {children: React.ReactNode; shrink?: boolean}) {
  return useNarrow() || shrink ? <StackItem size="fill" style={{minWidth: 0}}>{children}</StackItem> : <>{children}</>;
}

/** 설정 칸들을 늘어놓는 줄. 넓은 폭은 한 줄에 이어 붙여 줄바꿈하고, 좁은 폭은 칸마다 한 줄로 쌓는다. */
function SettingRow({children}: {children: React.ReactNode}) {
  return useNarrow() ? (
    <VStack gap={1}>{children}</VStack>
  ) : (
    <HStack gap={3} vAlign="center" wrap="wrap">
      {children}
    </HStack>
  );
}

/** 폴더 값: SettingField가 알아보도록 SettingFit 요소를 바로 돌려준다. */
function folderValue(folder: string) {
  return (
    <SettingFit shrink>
      <FolderText folder={folder} />
    </SettingFit>
  );
}

/**
 * 폴더 경로 한 줄: 길면 가운데를 줄인다(chatLayout.ts middleEllipsis — 앞뒤를 남긴다). 줄였으면 마우스를 올리거나 누르면 전체 경로가 보인다.
 * 고정폭 글꼴은 한글이 섞이지 않은 경로에만(CodeText). 폭이 더 모자라면 끝을 잘라 한 줄을 지킨다.
 */
function FolderText({folder}: {folder: string}) {
  const shown = middleEllipsis(folder, folderChars(useNarrow()));
  // 툴팁은 늘 단다 — 글자 수로 줄이지 않았어도 칸 폭에 잘릴 수 있다. Text의 잘림 툴팁은 줄인 글을 보이므로 끈다.
  return (
    <Tooltip content={folder} touchTrigger="tap">
      <CodeText text={shown} maxLines={1} hasTruncateTooltip={false} />
    </Tooltip>
  );
}

/**
 * 휴대전화 폭의 설정 줄: 칸마다 한 줄씩 쌓으면 화면 절반을 차지한다 — 한 줄 요약으로 접고 누르면 편다(칸은 그대로 다 있다).
 * 요약은 한 줄을 지키고 넘치면 끝을 줄인다. 넓은 폭은 접지 않는다. 열린 대화 · 새 대화 초안이 같이 쓴다.
 */
function SettingsFold({summary, children}: {summary: string; children: React.ReactNode}) {
  if (!useNarrow()) return <>{children}</>;
  return (
    <Collapsible
      defaultIsOpen={false}
      chevronPosition="start"
      trigger={
        // 머리글 폭을 놓인 칸이 정하게 해(TriggerLine) 긴 요약도 여러 줄로 늘지 않고 끝이 줄어든다. 전체는 펴면 다 보인다.
        <TriggerLine>
          <StackItem size="fill" style={{minWidth: 0}}>
            <Text type="supporting" color="secondary" maxLines={1} hasTruncateTooltip={false}>
              {summary}
            </Text>
          </StackItem>
        </TriggerLine>
      }
    >
      {children}
    </Collapsible>
  );
}

/** 프로젝트 · 프로필 한 칸. 고를 수 있으면 고르기, 첫 메시지 뒤면 "이어 가기" · "새 대화", 서버가 막았으면 잠근 고르기(까닭은 설정 줄 아래 한 번 — SessionSettingsRow). */
function SettingChoice({name, view, options, value, onPick, onContinue, onNew}: {name: string; view: FieldView; options: PickOption[]; value: string; onPick: (v: string) => void; onContinue: (v: string) => void; onNew?: () => void}) {
  if (view.state === 'continue')
    return (
      <SettingField label={name}>
        <SettingFit>
          <Text type="supporting" maxLines={1}>
            {view.label}
          </Text>
        </SettingFit>
        <Pick label={`다른 ${name}로 이어 가기`} isLabelHidden variant="ghost" size="sm" placeholder="이어 가기…" options={options.filter(o => o.value !== value)} value={null} onChange={v => v && onContinue(v)} />
        {onNew && <Button label="새 대화" variant="ghost" size="sm" onClick={onNew} />}
        {view.reason && <InfoTip label={`${name} — 바꿀 수 없는 까닭`} content={view.reason} />}
      </SettingField>
    );
  return (
    <SettingField label={name}>
      <Pick label={name} isLabelHidden variant="ghost" size="sm" options={options} value={value} onChange={v => v && v !== value && onPick(v)} isDisabled={view.state === 'blocked'} disabledMessage={view.reason ?? undefined} />
    </SettingField>
  );
}

/**
 * 모델 칸: 공용 모델 선택 창(목록 · 검색 · 프로필 기본 · 직접 적기 · 새로 받기)과 설명. 첫 메시지 뒤에도 고른다(이어 가기가 없다).
 * 이름 검사는 서버가 한다(화면은 하지 않는다). onSet(null)은 프로필 기본. reason이 있으면(요청이 도는 중 등) 고를 수 없다.
 */
function ModelField({runner, account, current, base, text, reason, onSet}: {runner: string | null; account: string | null; current: string | null; base: {label: string; description: string}; text: string; reason?: string | null; onSet: (model: string | null) => unknown}) {
  return (
    <SettingField label="모델">
      <ModelPicker label="모델" variant="inline" runner={runner} account={account} value={current} valueText={text} base={base} isDisabled={Boolean(reason)} disabledMessage={reason ?? undefined} onChange={onSet} />
      <InfoTip label="모델 설명" content={MODEL_NOTE} />
    </SettingField>
  );
}

/**
 * 대화 yolo 켜기 확인 대화상자(설정 화면의 큐 yolo 확인과 같은 모양). 무엇이 풀리고 무엇이 그대로인지와, 서버가 준 안내
 * (계획 방식이면 달라지는 것 · CLI 실행기의 다른 점 — GET /api/sessions/yolo-notes)를 보인다. 안내를 읽기 전에는 켜지 않는다.
 * 기존 대화(설정 줄 스위치 · 입력칸 /yolo)와 초안이 같이 쓴다. profile이 없으면 서버가 기본 프로필로 본다. mode가 비면(읽는 중) 기다린다.
 */
function ChatYoloConfirm({profile, mode, onConfirm, onClose}: {profile: string | null | undefined; mode: string; onConfirm: () => unknown; onClose: () => void}) {
  const notes = useData<{notes: string[]}>(mode ? yoloNotesPath(profile, mode) : null);
  const [busy, setBusy] = useState(false);
  const view = chatYoloConfirmView(mode, notes);
  return (
    <AlertDialog
      isOpen
      onOpenChange={open => !open && !busy && onClose()}
      title="이 대화의 YOLO를 켤까요?"
      description={view.description}
      actionLabel={view.action === 'retry' ? '다시 읽기' : '켜기'}
      actionVariant="primary"
      cancelLabel="취소"
      isActionLoading={busy || view.action === 'wait'}
      onAction={async () => {
        // 안내를 읽어 보이기 전에는 켜지 않는다 — 읽기 실패면 다시 읽기만 한다(대화상자는 열어 둔다).
        if (view.action !== 'confirm') {
          if (view.action === 'retry') notes.reload();
          return;
        }
        setBusy(true);
        try {
          await onConfirm();
        } finally {
          setBusy(false);
          onClose();
        }
      }}
    />
  );
}

/** 기록 속 지속 목표 한 줄: 이름표(판정 · 멈춤 · 하네스가 넣은 요청)와 글. */
function GoalLine({view}: {view: {badge: string; variant: 'info' | 'success' | 'warning' | 'error' | 'neutral' | 'purple'; text: string}}) {
  return (
    <HStack gap={2} vAlign="center" wrap="wrap">
      <Badge variant={view.variant} label={view.badge} />
      <StackItem size="fill">
        <Text type="supporting" color="secondary">
          {view.text}
        </Text>
      </StackItem>
    </HStack>
  );
}

/** 결과 줄(설정 줄 아래). /goal 보기처럼 여러 줄인 글은 줄마다 나눠 보인다. */
export function NoticeText({text}: {text: string}) {
  const lines = text.split('\n');
  if (lines.length === 1)
    return (
      <Text type="supporting" color="secondary">
        {text}
      </Text>
    );
  return (
    <VStack gap={0.5}>
      {lines.map((l, i) => (
        <Text key={i} type="supporting" color="secondary">
          {l}
        </Text>
      ))}
    </VStack>
  );
}

/**
 * 지속 목표가 켜져 있거나 멈춰 있는 동안 대화 화면 위쪽 표시(web/src/chatGoal.ts goalBannerView): 목표 글 · 이어 간 횟수 / 상한 · 마지막 판정 · 쓴 토큰,
 * 멈췄으면 까닭과 "다시 이어 가기". 끄기는 묻지 않는다(기록은 남고 /goal <글>로 다시 세운다).
 */
function GoalBanner({sid, goal, runner, onResult, onChanged}: {sid: string; goal: GoalView | null | undefined; runner: string | null | undefined; onResult: (text: string, isError?: boolean) => void; onChanged: () => void}) {
  const v = goalBannerView(goal, runner);
  if (!v) return null;
  const post = async (path: string, done: (r: GoalResponse) => string) => {
    try {
      const r = await api<GoalResponse>('POST', `/api/sessions/${encodeURIComponent(sid)}/goal/${path}`, {});
      onResult(done(r));
    } catch (e) {
      onResult((e as Error).message, true);
    }
    onChanged();
  };
  return (
    <Banner
      status={v.status}
      container="section"
      title={v.title}
      description={v.lines.join(' · ')}
      endContent={
        <HStack gap={1} wrap="wrap">
          {v.canResume && <Button size="sm" variant="secondary" label="다시 이어 가기" tooltip="같은 목표로 다시 켭니다(이어 간 횟수는 0부터)" clickAction={() => post('resume', goalResumeText)} />}
          <Button size="sm" variant="secondary" label="끄기" tooltip={GOAL_OFF_NOTE} clickAction={() => post('off', r => goalResultText({type: 'goal', action: 'off', text: null, max: null}, r))} />
        </HStack>
      }
    />
  );
}

/** 대화 yolo가 켜져 있는 동안 대화 화면 위쪽 표시 — 모든 화면 위쪽의 큐 YOLO 표시(App.tsx YoloBanner)와 같은 모양 · 같은 말에 "대화"를 붙인다. 끄기는 묻지 않는다. */
function ChatYoloBanner({detail, onOff}: {detail?: string; onOff: () => unknown}) {
  return <Banner status="error" container="section" title={CHAT_YOLO_TITLE} description={detail ? `${CHAT_YOLO_DESCRIPTION} ${detail}` : CHAT_YOLO_DESCRIPTION} endContent={<Button size="sm" variant="secondary" label="끄기" clickAction={async () => {
    await onOff();
  }} />} />;
}

/** 설정 줄의 대화 YOLO 칸: 스위치(켜기는 확인을 거친다 — onChange(true)를 받은 쪽이 대화상자를 연다), 걸어 둔 바꾸기, 설명. */
function YoloField({on, next, reason, onChange}: {on: boolean; next?: string | null; reason?: string | null; onChange: (on: boolean) => void}) {
  return (
    <SettingField label="YOLO">
      <Switch label="대화 YOLO" isLabelHidden size="sm" value={on} isDisabled={Boolean(reason)} disabledMessage={reason ?? undefined} onChange={onChange} />
      {next && (
        <SettingFit>
          <Text type="supporting" color="secondary" maxLines={1}>
            {next}
          </Text>
        </SettingFit>
      )}
      <InfoTip label="대화 YOLO 설명" content="이 대화만 도구 승인 물음을 건너뜁니다 — 되돌리기 어려운 명령 · 작업 폴더 밖 쓰기도 묻지 않습니다. 외부 동작 · 보호 경로는 그대로 묻고 키체인은 막습니다. 개발 중에는 Iris 데이터 홈도 막지 않습니다(정식 버전에서 다시 막습니다). 끄면 켜기 전 승인 방식으로 돌아갑니다. 큐의 iris yolo(시스템 화면)와 따로 켭니다. 입력칸에서 /yolo로도 켜고 끕니다." />
    </SettingField>
  );
}

/**
 * 입력칸 위 설정 줄: 프로젝트 · 폴더 · 프로필 · 모델 · 승인 방식. 값은 서버 응답(settings)에서만 읽는다(주소에서 읽지 않는다).
 * 바꾸면 PATCH /api/sessions/:id, 첫 메시지 뒤의 프로젝트 · 프로필은 POST /api/sessions/:id/continue 로 새 대화를 열어 그리로 간다.
 * onResult에는 결과 한 줄(오류면 isError)을 넘긴다.
 */
export function SessionSettingsRow({d, projects, profiles, onChanged, onResult, onNew, onAskYolo}: {d: Row; projects: Row[]; profiles: Row[]; onChanged: () => void; onResult: (text: string, isError?: boolean) => void; onNew?: () => void; /** 대화 YOLO 스위치를 켜려 할 때(확인 대화상자를 연다). 없으면 YOLO 칸을 두지 않는다. */ onAskYolo?: () => void}) {
  const isNarrow = useNarrow();
  const s = d.settings as SettingsState | undefined;
  if (!s) return null;
  const v = settingsView(s);
  const patch = async (body: PatchBody) => {
    try {
      const r = await api<Row>('PATCH', `/api/sessions/${d.id}`, body);
      onResult(resultText(body, r as {mode_change?: string | null; yolo_change?: string | null; yolo_note?: string | null; settings: SettingsState}));
    } catch (e) {
      onResult((e as Error).message, true);
    }
    onChanged();
  };
  const cont = async (body: ContinueBody) => {
    try {
      const n = await api<Row>('POST', `/api/sessions/${d.id}/continue`, body);
      go(`chat/${n.id}`);
    } catch (e) {
      onResult((e as Error).message, true);
    }
  };
  const mode = MODES[v.mode.value];
  const ctxBrief = d.context as ContextBrief | null | undefined;
  const ctxText = contextSettingText(ctxBrief);
  const ctxWindow = contextWindowText(ctxBrief);
  const ctxLine = ctxText ? (ctxWindow ? `${ctxText} · ${ctxWindow}` : ctxText) : null;
  const row = (
      <SettingRow>
        <SettingChoice
          name="프로젝트"
          view={v.project}
          options={projectOptions(projects as ProjectRef[])}
          value={s.project?.id ?? NO_PROJECT}
          onPick={p => (p === ADD_PROJECT ? go('settings/projects') : void patch({project: p === NO_PROJECT ? null : p}))}
          onContinue={p => (p === ADD_PROJECT ? go('settings/projects') : void cont({project: p === NO_PROJECT ? null : p}))}
          onNew={onNew}
        />
        <SettingField label="폴더">
          {folderValue(v.folder)}
        </SettingField>
        <SettingChoice name="프로필" view={v.profile} options={profileOptions(profiles as ProfileRef[])} value={s.profile?.id ?? ''} onPick={p => void patch({profile: p})} onContinue={p => void cont({profile: p})} onNew={onNew} />
        <ModelField
          runner={v.model.runner}
          account={((profiles as ProfileRef[]).find(p => p.id === s.profile?.id)?.account_id ?? null) as string | null}
          current={v.model.current}
          base={profileModelBase(v.model.profileModel)}
          text={v.model.label}
          reason={v.model.state === 'blocked' ? v.model.reason : null}
          onSet={model => patch({model})}
        />
        <SettingField label="승인 방식">
          <Pick label="승인 방식" isLabelHidden variant="ghost" size="sm" options={Object.entries(MODES).map(([value, m]) => ({value, label: m.label, description: m.description}))} value={v.mode.value} onChange={m => m && void patch({permission_mode: m})} />
          <InfoTip label="승인 방식 설명" content={`${mode?.description ?? ''} 도는 중에 바꾸면 다음 턴부터 적용됩니다. ${v.mode.note}`} />
          {v.mode.next && (
            <SettingFit>
              <Text type="supporting" color="secondary" textWrap="nowrap" maxLines={isNarrow ? 1 : undefined}>
                {v.mode.next}
              </Text>
            </SettingFit>
          )}
          {v.mode.canUndo && <Button label="되돌리기" tooltip={`${v.mode.label} 그대로 둡니다`} variant="ghost" size="sm" onClick={() => void patch({permission_mode: v.mode.value})} />}
        </SettingField>
        {onAskYolo && (
          // 스위치는 바라는 값(걸어 둔 바꾸기가 있으면 그것)을 보인다. 지금 값은 위쪽 표시가 보인다.
          <YoloField on={v.yolo.next ? !v.yolo.on : v.yolo.on} next={v.yolo.next} reason={v.yolo.blocked} onChange={x => (x ? onAskYolo() : void patch({yolo: false}))} />
        )}
        {ctxText && (
          // 창 사용률: 값을 아는 대화만(실행기 종류로 가르지 않는다). 자세히는 입력칸의 /context.
          <HStack gap={1} vAlign="center">
            <Text type="supporting" color="secondary" textWrap="nowrap">
              {ctxLine}
            </Text>
            <InfoTip label="창 사용률 설명" content={contextSettingTip(ctxBrief)} />
          </HStack>
        )}
      </SettingRow>
  );
  return (
    <VStack gap={1}>
      <SettingsFold summary={settingsSummary(v, {yolo: Boolean(onAskYolo), context: ctxText})}>{row}</SettingsFold>
      {v.notes.map(note => (
        <Text key={note} type="supporting" color="secondary" display="block" wordBreak="break-word">
          {note}
        </Text>
      ))}
    </VStack>
  );
}

export const isBusy = (d: Row): boolean => d.status === 'running' || d.status === 'waiting_approval' || d.turns.some((t: Row) => t.status === 'queued' || t.status === 'running');

/** 붙인 요소의 폭을 잰다(ResizeObserver). 재기 전이면 null. 대화 틀(파일 칸 배치) · 대화 화면 틀(목록 접기)이 같이 쓴다. */
function useElementWidth(): [(el: HTMLDivElement | null) => void, number | null] {
  const [width, setWidth] = useState<number | null>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(entries => setWidth(entries[0]?.contentRect.width ?? null));
    ro.observe(el);
    observer.current = ro;
  }, []);
  return [ref, width];
}

/**
 * 대화 화면 오른쪽의 칸(기능 탭: 파일 · 변경 · 진행) · 파일 보기 칸을 여닫고 끼우는 자리. 내용은 components/SidePanel.tsx(탭마다 파일 하나) · FileView.tsx에 있다.
 * 폭별 배치는 fileView.ts의 fileViewLayout이 정한다: 넓은 화면 [대화 | 보기 | 칸], 가운데 폭(대화가 CHAT_MIN_WIDTH 아래로 줄 때) 보기가 대화 자리를 덮음,
 * 좁은 화면(useNarrow) 칸 · 보기가 한 번에 하나씩 화면을 채움. 대화의 턴이 끝나면(바쁨 → 쉼) 다시 읽게 reloadKey를 올린다.
 */
function useFilePanel(d: Row | undefined) {
  const narrow = useNarrow();
  const [prefs, setPrefs] = useState(() => readPanelPrefs(viewStorage()));
  const [viewWidth, setViewWidth] = useState(() => readViewWidth(viewStorage()));
  const [picked, setPicked] = useState<PickedFile | null>(null);
  // 칸에서 고른 탭: 이 브라우저에 기억(모르는 값이면 파일).
  const [tab, setTabState] = useState<SideTab>(() => readSideTab(viewStorage()));
  const setTab = (t: SideTab) => {
    setTabState(t);
    writeSideTab(t, viewStorage());
  };
  const [reloadKey, setReloadKey] = useState(0);
  // 대화 화면 틀의 폭(가운데 폭 판정). 재기 전이면 null.
  const [layoutRef, layoutWidth] = useElementWidth();
  const resizable = useResizable({
    defaultSize: prefs.width,
    minSize: FILE_PANEL_MIN_WIDTH,
    maxSize: FILE_PANEL_MAX_WIDTH,
    onSizeChange: (width: number) => {
      if (width <= 0) return;
      setPrefs(p => {
        const next = {...p, width};
        writePanelPrefs(next, viewStorage());
        return next;
      });
    },
  });
  const viewResizable = useResizable({
    defaultSize: viewWidth,
    minSize: FILE_VIEW_MIN_WIDTH,
    maxSize: FILE_VIEW_MAX_WIDTH,
    onSizeChange: (width: number) => {
      if (width <= 0) return;
      setViewWidth(width);
      writeViewWidth(width, viewStorage());
    },
  });
  const busy = d ? isBusy(d) : false;
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current && !busy) setReloadKey(k => k + 1);
    wasBusy.current = busy;
  }, [busy]);
  const setOpen = (open: boolean) => {
    const next = {...prefs, open};
    setPrefs(next);
    writePanelPrefs(next, viewStorage());
    // 칸을 닫으면 보기도 닫는다(보기는 칸에서 고른 파일이다).
    if (!open) setPicked(null);
  };
  const layout = fileViewLayout({narrow, panelOpen: prefs.open, fileOpen: picked !== null, layoutWidth, panelWidth: prefs.width, viewWidth});
  const panelBody = (sessionId: string, projectId: string | null) => (
    <SidePanel sessionId={sessionId} projectId={projectId} reloadKey={reloadKey} busy={busy} tab={tab} onTab={setTab} onClose={() => setOpen(false)} picked={picked} onPick={setPicked} />
  );
  const viewBody = () =>
    picked && (
      <FileView
        picked={picked}
        reloadKey={reloadKey}
        // 좁은 화면의 ✕는 대화로 돌아간다(칸도 닫는다). 넓은 화면 · 가운데 폭은 파일만 닫아 대화가 다시 넓어진다.
        onClose={() => (layout.back ? setOpen(false) : setPicked(null))}
        onBack={layout.back ? () => setPicked(null) : undefined}
      />
    );
  return {
    open: prefs.open,
    setOpen,
    picked,
    layoutRef,
    /** 좁은 화면에서 칸 · 보기가 화면을 채우는 동안(입력칸을 숨긴다). */
    fillsScreen: layout.mode === 'narrow' && layout.content !== 'chat',
    /** 대화 자리에 대화 대신 둘 것(좁은 화면의 칸 · 보기, 가운데 폭의 보기). null이면 대화. */
    fill: (sessionId: string, projectId: string | null) =>
      layout.mode === 'narrow' && (layout.content === 'panel' || layout.panelHidden) ? (
        // 좁은 화면: 보기가 화면을 채우는 동안 칸은 Activity로 숨긴 채 남긴다 — "← 목록"으로 돌아오면 고른 곳 · 펼친 폴더 · 찾기가 그대로.
        <>
          <Activity mode={layout.panelHidden ? 'hidden' : 'visible'}>{panelBody(sessionId, projectId)}</Activity>
          {layout.content === 'view' && viewBody()}
        </>
      ) : layout.content === 'view' ? (
        viewBody()
      ) : null,
    end: (sessionId: string, projectId: string | null) =>
      layout.endPanel ? (
        <>
          {layout.endView && (
            <>
              <ResizeHandle resizable={viewResizable} isReversed hasDivider label="파일 보기 칸 폭" />
              <LayoutPanel resizable={viewResizable} padding={3} label="파일 보기" role="region">
                {viewBody()}
              </LayoutPanel>
            </>
          )}
          <ResizeHandle resizable={resizable} isReversed hasDivider label="파일 칸 폭" />
          <LayoutPanel resizable={resizable} padding={2} label="파일" role="complementary">
            {panelBody(sessionId, projectId)}
          </LayoutPanel>
        </>
      ) : undefined,
  };
}

function Conversation({id, onNew, onMissing}: {id: string; onNew: (project: string | null) => void; onMissing: () => void}) {
  const detail = useData<Row>(`/api/sessions/${id}`);
  useEffect(() => {
    if (detail.isMissing) onMissing();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.isMissing]);
  const projects = useData<Row[]>('/api/projects');
  const profiles = useData<Row[]>('/api/profiles');
  const [draft, setDraft] = useState('');
  const [live, setLive] = useState('');
  // 도는 중인 도구 한 줄(스트림의 tool_start). 끝나거나 답이 저장되면 비운다.
  const [liveTool, setLiveTool] = useState<LiveTool | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 설정 줄 · /명령의 결과 한 줄(오류는 error로).
  const [notice, setNotice] = useState<string | null>(null);
  // 대화 YOLO 켜기 확인 대화상자(설정 줄 스위치 · 입력칸 /yolo가 연다).
  const [yoloAsk, setYoloAsk] = useState(false);
  // 되돌리기 대화상자(입력칸 /rollback · /undo가 연다): 스냅숏 목록, 한 스냅숏의 확인, undo의 확인.
  const [rollbackList, setRollbackList] = useState(false);
  const [restoreAsk, setRestoreAsk] = useState<{n: number; file: string | null} | null>(null);
  const [undoAsk, setUndoAsk] = useState(false);
  // 스냅숏 목록 — 기록 사이의 한 줄(남김 · 되돌림)에 쓴다. 메시지 · 상태가 바뀌면 다시 읽는다.
  const checkpoints = useData<CheckpointList>(`/api/sessions/${id}/checkpoints`);
  // 되돌렸다는 줄의 근거: 사건 기록의 checkpoint.restored(복원 직전 스냅숏만 남고 멈춘 복원은 되돌림으로 보이지 않게). 복원 직전 스냅숏이 있을 때만 읽는다.
  const hasRestore = Boolean(checkpoints.data?.items.some(c => c.reason === 'restore'));
  const events = useData<Row[]>(hasRestore ? '/api/events?limit=1000' : null);
  const restored = useMemo(() => restoredUndos(events.data, id), [events.data, id]);
  const [exporting, setExporting] = useState(false);
  const [files, setFilesState] = useState<Uploaded[]>([]);
  const [uploading, setUploading] = useState(0);
  // 올리기는 하나씩 끝난다. 한도는 "지금까지 붙은 것"으로 봐야 하므로 최신 목록을 따로 든다.
  const filesRef = useRef<Uploaded[]>([]);
  const setFiles = (next: Uploaded[]) => {
    filesRef.current = next;
    setFilesState(next);
  };
  const bottom = useRef<HTMLElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const d = detail.data;
  // 오른쪽 파일 칸(components/FilePanel): 열림 · 폭은 이 브라우저에 기억(기본은 닫힘). 고른 파일은 보기 칸(components/FileView)이 받는다.
  const panel = useFilePanel(d);

  // 글자 조각은 실시간으로 받아 보여 주고, 메시지가 저장되면 서버에서 다시 읽는다.
  useEffect(() => {
    const es = new EventSource(`/api/sessions/${id}/stream`);
    es.onmessage = e => {
      const ev = JSON.parse(e.data);
      if (ev.type === 'text') {
        setLiveTool(null);
        setLive(t => t + ev.delta);
      } else {
        if (ev.type === 'tool_start' && ev.id) setLiveTool({id: String(ev.id), summary: String(ev.summary ?? ev.name ?? '')});
        if (ev.type === 'tool_end' || ev.type === 'assistant') setLiveTool(null);
        if (ev.type === 'assistant') setLive('');
        detail.reload();
      }
    };
    return () => es.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useEffect(() => {
    if (d && d.status !== 'running') {
      setLive('');
      setLiveTool(null);
    }
  }, [d?.status, d]);
  const count = d?.messages.length ?? 0;
  useEffect(() => {
    bottom.current?.scrollIntoView({block: 'end'});
  }, [count, live]);
  useEffect(() => {
    checkpoints.reload();
    events.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, d?.status]);

  /** 파일을 이 대화의 첨부로 올린다. 종류(이미지 · 오디오 · 영상 · 문서)는 서버가 파일 머리로 판정하고, 모르는 형식은 거절한다. */
  const attach = async (picked: File[]) => {
    if (picked.length === 0) return;
    setError(null);
    const problems: string[] = [];
    const take = picked.slice(0, Math.max(0, MAX_FILES - filesRef.current.length));
    if (take.length < picked.length) problems.push(`한 번에 ${MAX_FILES}개까지 붙일 수 있습니다.`);
    setUploading(n => n + take.length);
    for (const f of take) {
      try {
        const up = await uploadFile(id, f);
        const cur = filesRef.current;
        if (cur.some(x => x.file === up.file)) continue;
        if (up.kind === 'image' && cur.filter(x => x.kind === 'image').length >= MAX_IMAGES) problems.push(`이미지는 한 번에 ${MAX_IMAGES}장까지 붙일 수 있습니다.`);
        else if (cur.length >= MAX_FILES) problems.push(`한 번에 ${MAX_FILES}개까지 붙일 수 있습니다.`);
        else setFiles([...cur, up]);
      } catch (e) {
        problems.push(`${f.name || '파일'}: ${(e as Error).message}`);
      } finally {
        setUploading(n => n - 1);
      }
    }
    if (problems.length) setError([...new Set(problems)].join(' '));
  };
  // 갈무리한 화면이나 복사한 파일을 그대로 붙여넣을 수 있다.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const pasted = [...(e.clipboardData?.files ?? [])];
      if (pasted.length === 0) return;
      e.preventDefault();
      void attach(pasted);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  // 끌어 놓기: 파일은 첨부로, 목록의 다른 대화는 이 대화와 나란히 보드로.
  const over = useWindowDrop(
    e => (hasFiles(e.dataTransfer) ? 'files' : hasItem(e.dataTransfer) && content.current?.contains(e.target as Node) ? 'item' : null),
    (kind, e) => {
      if (kind === 'files') return void attach([...(e.dataTransfer?.files ?? [])]);
      const item = readItem(e.dataTransfer);
      if (item?.type === 'session' && item.id !== id) go(boardPath([id, item.id]));
      else if (item?.type === 'project') {
        // 대화는 아직 만들지 않는다: 지금 대화와 나란히 그 프로젝트의 초안 창을 올리고, 첫 메시지 때 만든다.
        boardDraftSeed = {project: item.id};
        go(boardPath([id]));
      }
    },
  );

  if (detail.error && !d) return <Layout content={<LayoutContent><Banner status="error" title={detail.error} /></LayoutContent>} />;
  if (!d) return <Layout content={<LayoutContent>{null}</LayoutContent>} />;
  const st = STATUS[d.status] ?? STATUS.idle!;
  const busy = isBusy(d);
  const settings = d.settings as SettingsState | undefined;
  const onResult = (text: string, isError?: boolean) => {
    if (isError) {
      setNotice(null);
      setError(text);
    } else {
      setError(null);
      setNotice(text || null);
    }
  };
  const send = async (raw: string) => {
    // 입력칸에 친 글만 /명령으로 해석한다(에이전트 글 · 기록 속 "/…"는 해석하지 않는다). 명령은 메시지로 보내지 않는다.
    const act = settings ? inputAction(raw, {settings, projects: (projects.data ?? []) as ProjectRef[], profiles: (profiles.data ?? []) as ProfileRef[], busy}) : ({kind: 'send', text: raw} as const);
    // 입력칸은 보내면 글을 비운다. 보내지 않은 명령(모르는 명령 · 실패)은 고칠 수 있게 글을 되돌려 둔다.
    const keep = () => setTimeout(() => setDraft(raw), 0);
    if (act.kind === 'error') {
      keep();
      return onResult(act.message, true);
    }
    if (act.kind === 'info') {
      setDraft('');
      return onResult(act.message);
    }
    if (act.kind === 'history') {
      // 되돌리기: 목록 · 확인 대화상자를 연다(확인 없이 바꾸지 않는다). /retry만 바로 보낸다 — 앞 주고받기는 화면에 그대로 남는다.
      setError(null);
      setNotice(null);
      const c = act.command;
      if (c.type === 'rollback') {
        setDraft('');
        return c.n === null ? setRollbackList(true) : setRestoreAsk({n: c.n, file: c.file});
      }
      if (c.type === 'undo') {
        setDraft('');
        return setUndoAsk(true);
      }
      try {
        const r = await api<{turn: Row}>('POST', `/api/sessions/${id}/retry`, {});
        setDraft('');
        onResult(retryResultText(String(r.turn.input ?? '')));
      } catch (e) {
        keep();
        onResult((e as Error).message, true);
      }
      return detail.reload();
    }
    if (act.kind === 'goal') {
      // 지속 목표: 서버에 보내고 iris chat과 같은 결과 줄을 보인다(web/src/chatGoal.ts). 세우기 · 끄기 · 상한은 같은 출처에서만 받는다(서버 originRequired).
      setError(null);
      setNotice(null);
      const req = goalRequest(id, act.command);
      try {
        const r = await api<GoalResponse>(req.method, req.path, req.body);
        setDraft('');
        onResult(goalResultText(act.command, r));
      } catch (e) {
        keep();
        onResult((e as Error).message, true);
      }
      return detail.reload();
    }
    if (act.kind === 'status') {
      // 상태 보기(/context · /agents): 읽기만 하고 결과 줄로 보인다(web/src/chatContext.ts). 모델에게 보내지 않는다.
      setError(null);
      setNotice(null);
      try {
        const path = statusRequestPath(id, act.command);
        const text = act.command.type === 'context' ? contextResultText(await api<ContextResponse>('GET', path)) : agentsResultText(await api<AgentsResponse>('GET', path));
        setDraft('');
        onResult(text);
      } catch (e) {
        keep();
        onResult((e as Error).message, true);
      }
      return;
    }
    if (act.kind === 'patch' && act.confirm === 'yolo') {
      // 켜기는 확인 대화상자를 거친 뒤 보낸다(입력칸에 확인 없이 켜는 길을 두지 않는다).
      setDraft('');
      setError(null);
      setNotice(null);
      return setYoloAsk(true);
    }
    if (act.kind === 'patch' || act.kind === 'continue') {
      setError(null);
      setNotice(null);
      try {
        if (act.kind === 'continue') {
          const n = await api<Row>('POST', `/api/sessions/${id}/continue`, act.body);
          setDraft('');
          return go(`chat/${n.id}`);
        }
        const r = await api<Row>('PATCH', `/api/sessions/${id}`, act.body);
        setDraft('');
        onResult(resultText(act.body, r as {mode_change?: string | null; yolo_change?: string | null; yolo_note?: string | null; settings: SettingsState}));
      } catch (e) {
        keep();
        onResult((e as Error).message, true);
      }
      return detail.reload();
    }
    const text = act.kind === 'send' ? act.text : '';
    if (!text.trim() && files.length === 0) return;
    if (uploading > 0) return setError('파일을 올리는 중입니다. 다 올라간 뒤에 보내 주세요.');
    setError(null);
    setNotice(null);
    try {
      await api('POST', `/api/sessions/${id}/messages`, {text, files: files.map(f => ({file: f.file, name: f.name}))});
      setDraft('');
      setFiles([]);
      detail.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  /** 대화 YOLO 켜고 끄기(위쪽 표시의 끄기 · 확인 대화상자의 켜기). 결과는 설정 줄 아래 한 줄. */
  const setYolo = async (on: boolean) => {
    try {
      const r = await api<Row>('PATCH', `/api/sessions/${id}`, {yolo: on});
      onResult(resultText({yolo: on}, r as {yolo_change?: string | null; yolo_note?: string | null; settings: SettingsState}));
    } catch (e) {
      onResult((e as Error).message, true);
    }
    detail.reload();
  };
  const hasAv = files.some(f => f.kind === 'audio' || f.kind === 'video');
  const hasDoc = files.some(f => f.kind === 'document');
  const fill = panel.fill(id, settings?.project?.id ?? null);
  return (
    <Layout
      ref={panel.layoutRef}
      height="fill"
      contentWidth={panel.open ? undefined : 900}
      end={panel.end(id, settings?.project?.id ?? null)}
      header={
        <LayoutHeader hasDivider padding={3}>
          <VStack gap={0.5}>
            {Boolean(settings?.yolo) && <ChatYoloBanner onOff={() => setYolo(false)} />}
            <GoalBanner sid={id} goal={d.goal as GoalView | null | undefined} runner={d.profile?.runner} onResult={onResult} onChanged={detail.reload} />
            {yoloAsk && settings && <ChatYoloConfirm profile={settings.profile?.id} mode={settings.permission_mode} onConfirm={() => setYolo(true)} onClose={() => setYoloAsk(false)} />}
            {rollbackList && (
              <RollbackListDialog
                sid={id}
                turns={d.turns as Row[]}
                onPick={n => {
                  setRollbackList(false);
                  setRestoreAsk({n, file: null});
                }}
                onClose={() => setRollbackList(false)}
              />
            )}
            {restoreAsk && (
              <RestoreDialog
                sid={id}
                n={restoreAsk.n}
                file={restoreAsk.file}
                onDone={text => {
                  onResult(text);
                  checkpoints.reload();
                  events.reload();
                }}
                onClose={() => setRestoreAsk(null)}
              />
            )}
            {undoAsk && (
              <UndoDialog
                sid={id}
                onDone={text => {
                  onResult(text);
                  detail.reload();
                }}
                onError={text => onResult(text, true)}
                onClose={() => setUndoAsk(false)}
              />
            )}
            <HStack gap={2} vAlign="center" wrap="wrap">
              {/* 제목이 너무 줄면(가운데 폭 · 휴대전화) 오른쪽 단추들이 아랫줄로 내려간다. */}
              <StackItem size="fill" style={{flexBasis: 0, minWidth: 'calc(var(--spacing-12) * 4)'}}>
                <HStack gap={2} vAlign="center" wrap="wrap">
                  {/* 이 화면의 큰 제목(다른 화면의 PageHead와 같은 단계). 목록의 "대화"는 대화를 연 동안 둘째 단계다. */}
                  <Heading level={1} maxLines={1}>
                    {d.title}
                  </Heading>
                  <Text type="supporting" color="secondary" maxLines={1}>
                    {sessionHeadText(d as SessionHead)}
                  </Text>
                </HStack>
              </StackItem>
              <HStack gap={2} vAlign="center">
                <StatusDot variant={st.dot} label={st.label} isPulsing={d.status === 'running'} />
                <Text type="supporting" textWrap="nowrap">
                  {st.label}
                </Text>
              </HStack>
              <IconButton label="대화 내보내기" tooltip="대화 전체나 고른 범위를 .md · .html 파일로" variant="ghost" icon={<Icon icon={ArrowDownTrayIcon} size="sm" />} onClick={() => setExporting(true)} />
              <IconButton label="보드에 올리기" tooltip="다른 대화와 나란히 보기 (목록의 대화를 이 화면 가운데로 끌어다 놓아도 됩니다)" variant="ghost" icon={<Icon icon={Squares2X2Icon} size="sm" />} onClick={() => go(`board/${addToBoard(id)}`)} />
              <TranscriptViewMenu />
              <StackItem>
                <Button label="되돌리기" tooltip="스냅숏 목록을 열어 고른 때로 파일을 되돌립니다 (입력칸 /rollback과 같음)" variant="ghost" size="sm" onClick={() => setRollbackList(true)} />
              </StackItem>
              <StackItem>
                <Button label="파일" variant={panel.open ? 'secondary' : 'ghost'} size="sm" icon={<Icon icon={FolderOpenIcon} size="sm" />} aria-pressed={panel.open} onClick={() => panel.setOpen(!panel.open)} />
              </StackItem>
              {exporting && <ExportDialog detail={d} isOpen onClose={() => setExporting(false)} />}
            </HStack>
            {'account' in d && <AccountLine account={d.account as SessionAccount | null} />}
          </VStack>
        </LayoutHeader>
      }
      content={
        fill ? (
          <LayoutContent padding={2}>{fill}</LayoutContent>
        ) : (
        <LayoutContent padding={4} ref={content}>
          <VStack gap={4}>
            <SessionBody d={d} live={live} liveTool={liveTool} onChanged={detail.reload} checkpoints={checkpoints.data} restored={restored} />
            <HStack ref={bottom} />
          </VStack>
        </LayoutContent>
        )
      }
      footer={
        panel.fillsScreen ? undefined : (
        <LayoutFooter hasDivider>
          <VStack gap={2}>
            {over === 'files' && <Banner status="info" title="여기에 놓으면 이 대화에 붙입니다" description="이미지 · 오디오 · 영상 · 문서를 받습니다." />}
            {over === 'item' && <Banner status="info" title="여기에 놓으면 이 대화와 나란히 대화 보드에 올립니다" description="프로젝트를 놓으면 그 프로젝트에서 새 대화를 만들어 나란히 올립니다." />}
            <SessionSettingsRow d={d} projects={projects.data ?? []} profiles={profiles.data ?? []} onChanged={detail.reload} onResult={onResult} onNew={() => onNew(null)} onAskYolo={() => setYoloAsk(true)} />
            {notice && <NoticeText text={notice} />}
            <ChatComposer
              value={draft}
              onChange={setDraft}
              onSubmit={send}
              elevation="none"
              placeholder={files.length ? '붙인 파일로 무엇을 할지 적으세요' : busy ? (['native', 'claude'].includes(d.profile?.runner) ? '보탤 말을 적으세요 — 지금 하고 있는 일에 바로 반영됩니다' : '지금 요청이 끝나면 이어서 처리합니다…') : '무엇을 할지 적으세요 (파일은 붙여넣거나 끌어다 놓을 수 있습니다 · 명령은 /help)'}
              headerActions={<IconButton label="파일 붙이기" tooltip={`이미지 · 오디오 · 영상 · 문서를 붙입니다 (한 번에 ${MAX_FILES}개, 이미지는 ${MAX_IMAGES}장 · 장당 5MB, 그 밖은 100MB까지)`} variant="ghost" size="sm" icon={<Icon icon={PaperClipIcon} size="sm" />} clickAction={async () => attach(await pickFiles())} />}
              drawer={
                files.length > 0 || uploading > 0 ? (
                  <ChatComposerDrawer>
                    <VStack gap={2}>
                      <HStack gap={1} wrap="wrap" vAlign="center">
                        {files.map(f =>
                          f.kind === 'image' ? (
                            <Thumbnail key={f.file} src={attUrl(id, f.file)} alt={f.name} label={f.name} showRemoveOn="always" onRemove={() => setFiles(filesRef.current.filter(x => x.file !== f.file))} />
                          ) : (
                            <Token key={f.file} label={`${FILE_KIND[f.kind]} · ${shortFileName(f.name)} · ${fmtBytes(f.bytes)}`} description={f.name} icon={<Icon icon={KIND_ICON[f.kind]} size="sm" />} onRemove={() => setFiles(filesRef.current.filter(x => x.file !== f.file))} />
                          ),
                        )}
                        {uploading > 0 && (
                          <Text type="supporting" color="secondary">
                            {`${uploading}개 올리는 중…`}
                          </Text>
                        )}
                      </HStack>
                      {/* 모델이 받지 못하는 것은 보내기 전에 알린다. */}
                      {hasAv && (
                        <Text type="supporting" color="secondary">
                          오디오 · 영상은 내용이 모델에 직접 들어가지 않습니다. 원본을 저장해 두고 그 위치를 알려 주어, 에이전트가 도구로 다룹니다.
                        </Text>
                      )}
                      {hasDoc && (
                        <Text type="supporting" color="secondary">
                          문서는 짧은 글이면 내용을 함께 보내고, PDF · 오피스 문서 · 긴 글은 저장 위치를 알려 주어 에이전트가 읽게 합니다.
                        </Text>
                      )}
                    </VStack>
                  </ChatComposerDrawer>
                ) : undefined
              }
              isStopShown={busy}
              onStop={async () => { await api('POST', `/api/sessions/${id}/stop`, {}); detail.reload(); }}
              status={error ? {type: 'error', message: error} : undefined}
            />
          </VStack>
        </LayoutFooter>
        )
      }
    />
  );
}

/**
 * 다른 화면에서 보드로 옮겨 가며 초안 창을 하나 올려 달라고 할 때 쓴다(한 대화 보기에 프로젝트를 끌어다 놓았을 때). 주소에 넣지 않는
 * 화면 상태다 — 보드가 열릴 때 한 번 읽고(peekBoardDraft) 지운다(clearBoardDraft).
 */
let boardDraftSeed: {project: string | null} | null = null;
export const peekBoardDraft = (): {project: string | null} | null => boardDraftSeed;
export const clearBoardDraft = (): void => {
  boardDraftSeed = null;
};

/** 보드의 창으로 쓸 때(창 하나 = 초안 하나). 대화가 만들어지면 onCreated로 그 번호를 넘긴다. 보드의 창은 파일을 받지 않는다. */
export interface DraftPane {
  onCreated: (id: string) => void;
  onClose: () => void;
  /** 0이 아니면 입력에 커서를 둔다(값이 바뀔 때마다). */
  focusTick: number;
}

/**
 * 초안(#/chat/new, 또는 보드의 초안 창): 대화를 만들지 않고 바로 입력칸을 연다. 고른 프로젝트 · 프로필 · 승인 방식은 이 화면의 상태로만
 * 들고 있다가(주소에 넣지 않는다) 첫 메시지를 보낼 때 POST /api/sessions → 파일 올리기 → 메시지 보내기 → 그 대화 주소로 옮긴다
 * (보드에서는 그 창을 만들어진 대화로 바꾼다).
 */
export function DraftConversation({project, pane}: {project: string | null; pane?: DraftPane}) {
  const [draft, setDraftState] = useState<Draft>(() => newDraft(project));
  const defaults = useData<DraftDefaults>(`/api/sessions/defaults${draft.project ? `?project=${encodeURIComponent(draft.project)}` : ''}`);
  // 프로젝트를 바꾸면 기본값을 다시 읽는다. 읽는 동안은 앞의 값을 보인다(설정 줄이 깜빡이지 않게).
  const lastDefaults = useRef<DraftDefaults | undefined>(undefined);
  if (defaults.data) lastDefaults.current = defaults.data;
  const projects = useData<Row[]>('/api/projects');
  const profiles = useData<Row[]>('/api/profiles');
  const [text, setText] = useState('');
  const [files, setFilesState] = useState<File[]>([]);
  const filesRef = useRef<File[]>([]);
  const setFiles = (next: File[]) => {
    filesRef.current = next;
    setFilesState(next);
  };
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [noProfile, setNoProfile] = useState(false);
  const [sending, setSending] = useState(false);
  // 대화 YOLO 켜기 확인 대화상자(설정 줄 스위치 · 입력칸 /yolo가 연다). 켜면 보일 결과 한 줄을 들고 있다.
  const [yoloAsk, setYoloAsk] = useState<string | null>(null);
  // 대화를 만든 뒤 파일 · 메시지 보내기가 실패하면, 다시 보낼 때 설정이 그대로면 그 대화를 쓰고 바뀌었으면 새로 만든다(retryTarget —
  // 앞 대화는 지우지 않는다).
  const created = useRef<CreatedSession | null>(null);
  // 이 초안이 아직 화면에 있는지. 보내는 중에 "새 대화"로 새 초안을 열었거나 다른 대화로 갔으면(이 초안은 내려갔다) 늦게 온 완료가
  // 주소를 바꿔 뒤 초안의 글을 잃게 하지 않는다 — 만든 대화는 목록에 남는다.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // 고른 모델을 든 채 거친 프로젝트(modelCheck)의 기본 프로필을 읽어 모델을 둘지 정한다(checkModel). 화면의 기본값 읽기는 지금 프로젝트만 따라가므로
  // 중간 프로젝트를 거쳐 돌아오면 그 응답이 오지 않는다 — 여기서 따로 읽는다. 못 읽으면 확인 중인 채로 두고(보내지 않는다) 다시 고르라고 알린다.
  const checkKey = JSON.stringify(draft.model === null ? [] : (draft.modelCheck ?? []));
  useEffect(() => {
    const pending = JSON.parse(checkKey) as (string | null)[];
    if (pending.length === 0) return;
    let live = true;
    for (const p of pending) {
      api<DraftDefaults>('GET', `/api/sessions/defaults${p ? `?project=${encodeURIComponent(p)}` : ''}`).then(
        got => live && setDraftState(cur => checkModel(cur, p, got.profile?.id ?? null)),
        (e: Error) => live && setError(`고른 모델을 확인하지 못했습니다: ${e.message} — /model로 다시 고르거나 /model -로 되돌리세요`),
      );
    }
    return () => {
      live = false;
    };
  }, [checkKey]);

  const root = useRef<HTMLDivElement>(null);
  const addFiles = (picked: File[]) => {
    if (picked.length === 0 || pane) return;
    const room = Math.max(0, MAX_FILES - filesRef.current.length);
    if (picked.length > room) setError(`한 번에 ${MAX_FILES}개까지 붙일 수 있습니다.`);
    setFiles([...filesRef.current, ...picked.slice(0, room)]);
  };
  useEffect(() => {
    // 보드의 초안 창은 파일을 받지 않는다(보드가 붙여넣기 · 끌어놓기를 맡는다).
    if (pane) return;
    const onPaste = (e: ClipboardEvent) => {
      const pasted = [...(e.clipboardData?.files ?? [])];
      if (pasted.length === 0) return;
      e.preventDefault();
      addFiles(pasted);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const over = useWindowDrop(
    e => (!pane && hasFiles(e.dataTransfer) ? 'files' : null),
    (_kind, e) => addFiles([...(e.dataTransfer?.files ?? [])]),
  );
  const d = lastDefaults.current;
  const focusTick = pane?.focusTick ?? 0;
  const isReady = Boolean(d);
  useEffect(() => {
    if (!focusTick || !isReady) return;
    root.current?.scrollIntoView({block: 'nearest', inline: 'nearest'});
    root.current?.querySelector<HTMLElement>('textarea, [contenteditable="true"]')?.focus();
  }, [focusTick, isReady]);

  // 보드에서는 창(Card)에 넣고 머리에 닫기 단추를 둔다. 한 대화 보기에서는 화면 그대로.
  const close = pane && <IconButton label="초안 닫기" tooltip="초안 닫기 (아무것도 남지 않습니다)" variant="ghost" size="sm" icon={<Icon icon={XMarkIcon} size="sm" />} onClick={pane.onClose} />;
  const frame = (children: React.ReactElement) =>
    pane ? (
      <Card padding={0} height="100%" ref={root} role="region" aria-label="새 대화 초안" style={{overflow: 'hidden'}}>
        {children}
      </Card>
    ) : (
      children
    );
  const bare = (children: React.ReactNode) =>
    frame(
      <Layout
        height="fill"
        header={
          pane ? (
            <LayoutHeader hasDivider padding={2}>
              <HStack gap={1} vAlign="center">
                <StackItem size="fill">
                  <Text weight="semibold">새 대화</Text>
                </StackItem>
                {close}
              </HStack>
            </LayoutHeader>
          ) : undefined
        }
        content={<LayoutContent padding={pane ? 3 : undefined}>{children}</LayoutContent>}
      />,
    );

  if (!d && (defaults.error || projects.error || profiles.error)) return bare(<Banner status="error" title={defaults.error ?? projects.error ?? profiles.error ?? ''} />);
  if (!d) return bare(null);
  const ctx = {defaults: d, projects: (projects.data ?? []) as ProjectRef[], profiles: (profiles.data ?? []) as ProfileRef[]};
  // 프로젝트를 바꿔 기본 프로필이 달라졌으면(새 기본값이 왔을 때) 고른 모델을 버린다.
  const settled = settleDraft(draft, ctx);
  if (settled !== draft) setDraftState(settled);
  const v = draftView(draft, ctx);
  if (noProfile || v.noProfile) return bare(<EmptyState title={NO_PROFILE_TEXT} description="AI 계정을 추가한 뒤 프로필 화면에서 native · claude · codex · agy 실행기 프로필을 만들면 바로 대화할 수 있습니다." actions={<Button label="프로필 화면" variant="primary" onClick={() => go('settings/profiles')} />} isCompact={Boolean(pane)} />);
  const setDraft = (next: Draft, message: string) => {
    setDraftState(next);
    setError(null);
    setNotice(message);
  };
  const send = async (raw: string) => {
    if (sending) return;
    const act = draftInput(raw, draft, ctx, filesRef.current.length > 0);
    const keep = () => setTimeout(() => setText(raw), 0);
    if (act.kind === 'error') {
      keep();
      setNotice(null);
      return setError(act.message);
    }
    if (act.kind === 'info') {
      setText('');
      setError(null);
      return setNotice(act.message);
    }
    if (act.kind === 'draft' && act.confirm === 'yolo') {
      // 켜기는 확인 대화상자를 거친 뒤 초안 값만 바꾼다(서버에 보내지 않는다).
      setText('');
      setError(null);
      return setYoloAsk(act.message);
    }
    if (act.kind === 'draft') {
      setText('');
      return setDraft(act.draft, act.message);
    }
    const msg = act.kind === 'send' ? act.text : '';
    // /goal <글>: 첫 메시지 대신 목표를 세운다(대화를 만든 뒤 POST …/goal — 서버가 시작 요청을 넣는다).
    const goal = act.kind === 'goal' ? act : null;
    if (!goal && !msg.trim() && filesRef.current.length === 0) return;
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      const target = retryTarget(created.current, draft);
      let id: string;
      if (target.kind === 'reuse') id = target.id;
      else {
        // 앞서 만든 대화가 있어도 지우지 않고 목록에 남긴다.
        created.current = null;
        const body = createBody(draft);
        try {
          id = (await api<Row>('POST', '/api/sessions', body)).id as string;
        } catch (e) {
          const f = createFailure(e as {code?: string; message?: string});
          if (f.kind === 'no_profile') return setNoProfile(true);
          throw e;
        }
        created.current = {id, body};
      }
      if (goal) await api('POST', `/api/sessions/${id}/goal`, {text: goal.text, ...(goal.max !== null ? {max: goal.max} : {})});
      else {
        const up: Uploaded[] = [];
        for (const f of filesRef.current) up.push(await uploadFile(id, f));
        await api('POST', `/api/sessions/${id}/messages`, {text: msg, files: up.map(f => ({file: f.file, name: f.name}))});
      }
      if (pane) pane.onCreated(id);
      else if (alive.current) go(`chat/${id}`);
    } catch (e) {
      keep();
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };
  const modeInfo = MODES[v.mode];
  // 직접 적기 대화상자의 placeholder: 초안이 쓸 프로필의 모델.
  /** 설정 줄 스위치 · 위쪽 표시의 끄기: 켜기는 확인 대화상자로, 끄기는 바로(승인 방식은 그대로). */
  const toggleYolo = (on: boolean) => {
    const act = draftYolo(draft, on, v.mode);
    if (act.kind === 'draft' && act.confirm === 'yolo') setYoloAsk(act.message);
    else if (act.kind === 'draft') setDraft(act.draft, act.message);
  };
  // 기본값을 읽기 전에 보내려 했던 안내는 기본값이 오면 거둔다.
  const shownError = error === LOADING_SEND_TEXT && v.ready ? null : error;
  return frame(
    <Layout
      height="fill"
      contentWidth={pane ? undefined : 900}
      header={
        <LayoutHeader hasDivider padding={pane ? 2 : 3}>
          <HStack gap={1} vAlign="center">
            <StackItem size="fill">
              <VStack gap={0.5}>
                {pane ? (
                  <Text weight="semibold" maxLines={1}>
                    새 대화
                  </Text>
                ) : (
                  <Heading level={1} maxLines={1}>
                    새 대화
                  </Heading>
                )}
                <Text type="supporting" color="secondary" maxLines={1}>
                  첫 메시지를 보내면 대화를 만듭니다. 그 전에는 아래 설정을 바꿔도 아무것도 남지 않습니다.
                </Text>
              </VStack>
            </StackItem>
            {close}
          </HStack>
          {draft.yolo && <ChatYoloBanner detail="첫 메시지로 만드는 대화에 적용됩니다." onOff={() => toggleYolo(false)} />}
          {yoloAsk !== null && (
            <ChatYoloConfirm
              profile={draft.profile ?? (v.ready ? ctx.defaults.profile?.id : null)}
              mode={v.ready || draft.profile ? v.mode : ''}
              onConfirm={() => setDraft({...draft, yolo: true}, yoloAsk)}
              onClose={() => setYoloAsk(null)}
            />
          )}
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={pane ? 3 : 4}>
          <EmptyState title="무엇을 할까요?" description={`${v.folder} 에서 파일을 읽고 고치고 명령을 실행합니다.`} isCompact />
        </LayoutContent>
      }
      footer={
        <LayoutFooter hasDivider>
          <VStack gap={2}>
            {over === 'files' && <Banner status="info" title="여기에 놓으면 첫 메시지에 붙입니다" description="이미지 · 오디오 · 영상 · 문서를 받습니다." />}
            <SettingsFold summary={draftSummary(v, Boolean(draft.yolo))}>
            <SettingRow>
              <SettingField label="프로젝트">
                <Pick label="프로젝트" isLabelHidden variant="ghost" size="sm" options={projectOptions(ctx.projects)} value={v.projectValue} onChange={p => (p === ADD_PROJECT ? go('settings/projects') : p && setDraft(changeDraft(draft, {project: p === NO_PROJECT ? null : p}, ctx), ''))} />
              </SettingField>
              <SettingField label="폴더">
                {folderValue(v.folder)}
              </SettingField>
              <SettingField label="프로필">
                <Pick label="프로필" isLabelHidden variant="ghost" size="sm" options={profileOptions(ctx.profiles)} value={v.profileValue || null} placeholder={v.profileLabel} onChange={p => p && setDraft(changeDraft(draft, {profile: p}, ctx), '')} />
              </SettingField>
              <ModelField
                runner={v.modelRunner}
                account={v.modelAccount}
                current={draft.model}
                base={v.modelBase}
                text={v.modelLabel}
                onSet={model => {
                  const act = chooseDraftModel(draft, ctx, model);
                  if (act.kind === 'draft') setDraft(act.draft, act.message);
                  else if (act.kind === 'error') setError(act.message);
                }}
              />
              <SettingField label="승인 방식">
                <Pick label="승인 방식" isLabelHidden variant="ghost" size="sm" options={Object.entries(MODES).map(([value, m]) => ({value, label: m.label, description: m.description}))} value={v.mode || null} placeholder={LOADING_TEXT} onChange={m => m && setDraft({...draft, mode: m}, '')} />
                <InfoTip label="승인 방식 설명" content={`${modeInfo?.description ?? ''} 고르지 않으면 프로필의 기본 승인 방식을 씁니다. ${PROCESS_NOTE}`} />
              </SettingField>
              <YoloField on={Boolean(draft.yolo)} onChange={toggleYolo} />
            </SettingRow>
            </SettingsFold>
            {(sending || notice) && (
              <Text type="supporting" color="secondary">
                {sending ? '대화를 만들고 보내는 중…' : notice}
              </Text>
            )}
            <ChatComposer
              value={text}
              onChange={setText}
              onSubmit={send}
              density={pane ? 'compact' : undefined}
              elevation="none"
              placeholder={pane ? '무엇을 할지 적으세요 (명령은 /help · 파일 첨부는 한 대화 보기에서)' : '무엇을 할지 적으세요 (파일은 붙여넣거나 끌어다 놓을 수 있습니다 · 명령은 /help)'}
              headerActions={pane ? undefined : <IconButton label="파일 붙이기" tooltip={`이미지 · 오디오 · 영상 · 문서를 붙입니다 (한 번에 ${MAX_FILES}개, 이미지는 ${MAX_IMAGES}장 · 장당 5MB, 그 밖은 100MB까지)`} variant="ghost" size="sm" icon={<Icon icon={PaperClipIcon} size="sm" />} clickAction={async () => addFiles(await pickFiles())} />}
              drawer={
                files.length > 0 ? (
                  <ChatComposerDrawer>
                    <HStack gap={1} wrap="wrap" vAlign="center">
                      {files.map((f, i) => (
                        <Token key={`${i}:${f.name}`} label={`${f.name || '붙여넣은 파일'} · ${fmtBytes(f.size)}`} icon={<Icon icon={DocumentIcon} size="sm" />} onRemove={() => setFiles(filesRef.current.filter(x => x !== f))} />
                      ))}
                    </HStack>
                  </ChatComposerDrawer>
                ) : undefined
              }
              isDisabled={sending}
              status={shownError ? {type: 'error', message: shownError} : !v.ready && defaults.error ? {type: 'error', message: defaults.error} : undefined}
            />
          </VStack>
        </LayoutFooter>
      }
    />
  );
}

// ── 대화 목록: 한 대화 보기와 대화 보드가 같이 쓴다 ──
// 두 보기는 같은 대화를 보는 두 방식이다. 목록은 하나이고, 줄을 눌렀을 때 하는 일만 보기에 따라 다르다.

export type ChatView = 'single' | 'board';

const LIST_HELP: Record<ChatView, string> = {
  single:
    '대화를 누르면 엽니다. 대화를 가운데로 끌어다 놓으면 지금 대화와 나란히 대화 보드에 올라갑니다. 프로젝트를 누르면 그 프로젝트에서 새 대화를 시작하고, 가운데로 끌어다 놓으면 그 프로젝트의 새 대화 초안을 나란히 올립니다. ' +
    '위에서 ‘대화 보드’를 고르면 여러 대화를 한 화면에서 봅니다. 찾기 칸에 글자를 넣으면 제목에 그 글자가 든 대화만 보이고, 줄 끝의 ‘더 보기’로 이름을 바꾸거나 지웁니다.',
  board:
    '대화를 누르거나 보드로 끌어다 놓으면 창으로 올라갑니다. 프로젝트를 누르거나 끌어다 놓으면 그 프로젝트의 새 대화 초안이 창으로 올라가고, 첫 메시지를 보낼 때 대화가 만들어집니다. ' +
    `창은 ${BOARD_MAX}개까지 올릴 수 있고, 주소를 복사하면 같은 보드가 열립니다. 창 머리의 단추로 한 창을 크게 보거나, 한 대화 보기로 열거나, 보드에서 내립니다. ` +
    '보드의 창에서는 글만 보냅니다. 파일 첨부는 한 대화 보기에서 합니다. 찾기 칸으로 제목을 거르고, 줄 끝의 ‘더 보기’로 이름을 바꾸거나 지웁니다.',
};

/** 보기를 바꾼다. 보드로 갈 때는 이 브라우저의 마지막 보드(없으면 지금 대화 하나), 한 대화로 갈 때는 마지막으로 본 대화(없으면 보드의 첫 창). */
export function switchView(to: ChatView, at: {current?: string | null; board?: string[]; sessions: Row[]}): void {
  if (to === 'board') {
    const last = parseBoard(lastBoard().join(',')).ids;
    go(boardPath(last.length ? last : at.current ? [at.current] : []));
    return;
  }
  const last = lastChat();
  const pick = last && at.sessions.some(s => s.id === last) ? last : at.board?.[0];
  go(pick ? `chat/${pick}` : 'chat');
}

interface SessionListProps {
  view: ChatView;
  sessions: Row[];
  projects: Row[];
  isLoaded: boolean;
  /** 한 대화 보기에서는 열려 있는 대화, 보드에서는 올라가 있는 대화들. */
  selected: string[];
  onSwitch: (to: ChatView) => void;
  onNew: () => void;
  onProject: (id: string) => void;
  /** 보드에서 대화 줄을 눌렀을 때. 한 대화 보기에서는 줄이 그 대화의 주소로 가는 링크다. */
  onSession?: (id: string) => void;
  /** 이름을 바꾸거나 지운 뒤 목록을 다시 읽는다. */
  onChanged: () => void;
  /** 대화를 지웠다(서버가 성공으로 답한 뒤). 열려 있던 대화 · 보드의 창을 정리한다. */
  onDeleted: (id: string) => void;
  /** 목록 제목의 단계. 열린 대화가 없어 목록이 화면의 주인일 때 1(화면의 큰 제목), 대화를 연 동안은 2(대화 제목이 1). */
  titleLevel?: 1 | 2;
  /** 가운데 폭에서 편 목록을 다시 접는다(chatLayout.ts chatListMode의 open). 없으면 접기 단추를 두지 않는다. */
  onCollapse?: () => void;
}

export function SessionList({view, sessions, projects, isLoaded, selected, onSwitch, onNew, onProject, onSession, onChanged, onDeleted, titleLevel = 2, onCollapse}: SessionListProps) {
  const board = view === 'board';
  // 이름으로 찾기: 화면이 가진 목록을 거르기만 한다(선택 · 보드의 창 · 주소는 그대로).
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<Row | null>(null);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [result, setResult] = useState<{text: string; isError: boolean} | null>(null);
  // 나를 기다리는 대화만 추려 보기. 수가 0이 되면 필터는 저절로 풀리고 단추는 숨는다(waitingFilter).
  const [waitingOnly, setWaitingOnly] = useState(false);
  const waitingCount = waitingMeCount(sessions);
  const waiting = waitingFilter(waitingOnly, waitingCount);
  useEffect(() => {
    if (waitingOnly && !waiting.on) setWaitingOnly(false);
  }, [waitingOnly, waiting.on]);
  const shown = visibleSessions(sessions, query, waiting.on);
  return (
    <VStack gap={3}>
      <HStack gap={1} vAlign="center">
        <Heading level={titleLevel}>대화</Heading>
        <InfoTip label="대화 목록 쓰는 법" content={LIST_HELP[view]} />
        {onCollapse && (
          <StackItem size="fill">
            <HStack hAlign="end">
              <IconButton label="대화 목록 접기" tooltip="대화 칸을 넓힙니다" variant="ghost" size="sm" icon={<Icon icon={ChevronDoubleLeftIcon} size="sm" />} onClick={onCollapse} />
            </HStack>
          </StackItem>
        )}
      </HStack>
      <SegmentedControl label="보기 방식" size="sm" layout="fill" value={view} onChange={v => v !== view && onSwitch(v as ChatView)}>
        <SegmentedControlItem value="single" label="한 대화" />
        <SegmentedControlItem value="board" label="대화 보드" />
      </SegmentedControl>
      {/* 채운 단추는 화면의 가장 중요한 일(보내기)에만 — 목록의 새 대화는 조용한 단추. */}
      <Button label={board ? '새 대화를 보드에' : '새 대화'} variant="secondary" onClick={onNew} />
      {projects.length > 0 && (
        <VStack gap={1}>
          <Text type="supporting" color="secondary">
            {board ? '프로젝트 — 누르면 그 프로젝트의 새 대화 초안을 올립니다' : '프로젝트 — 누르면 그 프로젝트에서 새 대화를 시작합니다'}
          </Text>
          <List density="compact">
            {projects.map(p => (
              <ListItem key={p.id} label={p.name} description={p.path} onClick={() => onProject(p.id)} draggable onDragStart={(e: React.DragEvent) => startItemDrag(e, {type: 'project', id: p.id})} />
            ))}
          </List>
        </VStack>
      )}
      <VStack gap={1}>
        {projects.length > 0 && (
          <Text type="supporting" color="secondary">
            {board ? '대화 — 누르면 보드에 올립니다' : '대화 — 누르면 엽니다'}
          </Text>
        )}
        {sessions.length > 0 && <TextInput type="search" label="대화 찾기" placeholder="대화 찾기" isLabelHidden size="sm" value={query} onChange={setQuery} hasClear />}
        {waiting.showButton && <ToggleButton label={waitingButtonText(waitingCount)} size="sm" isPressed={waiting.on} onPressedChange={setWaitingOnly} />}
        {result && <Banner status={result.isError ? 'error' : 'success'} title={result.text} isDismissable onDismiss={() => setResult(null)} />}
        <List density="compact">
          {shown.map(s => {
            const on = selected.includes(s.id);
            return (
              <ListItem
                key={s.id}
                label={shownTitle(s)}
                description={`${board && on ? '보드에 있음 · ' : ''}${s.profile_name}${s.project_name ? ` · ${s.project_name}` : ''}`}
                isSelected={on}
                {...(board ? {onClick: () => onSession?.(s.id)} : {href: `#/chat/${s.id}`})}
                draggable
                onDragStart={(e: React.DragEvent) => {
                  // "더 보기" 단추에서 시작한 끌기는 대화 끌기가 아니다.
                  if ((e.target as HTMLElement).closest?.('[aria-haspopup]')) return e.preventDefault();
                  startItemDrag(e, {type: 'session', id: s.id});
                }}
                endContent={
                  <HStack gap={1} vAlign="center">
                    {Boolean(s.yolo) && <Badge variant="error" label="YOLO" />}
                    <ActivityEnd s={s} />
                    <SessionRowMenu
                      s={s}
                      onRename={() => {
                        setResult(null);
                        setRenaming(s);
                      }}
                      onDelete={() => {
                        setResult(null);
                        setDeleting(s);
                      }}
                    />
                  </HStack>
                }
              />
            );
          })}
        </List>
        {isLoaded && sessions.length === 0 && (
          <Text type="supporting" color="secondary">
            아직 대화가 없습니다.
          </Text>
        )}
        {sessions.length > 0 && shown.length === 0 && (
          <Text type="supporting" color="secondary">
            {waiting.on && !query.trim() ? '나를 기다리는 대화가 없습니다' : noMatchText(query)}
          </Text>
        )}
      </VStack>
      {renaming && <RenameDialog s={renaming} onClose={() => setRenaming(null)} onDone={onChanged} />}
      {deleting && (
        <DeleteDialog
          s={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={id => {
            setResult({text: '대화를 지웠습니다', isError: false});
            onDeleted(id);
            onChanged();
          }}
          onFailed={message => setResult({text: message, isError: true})}
        />
      )}
    </VStack>
  );
}

/** 대화 줄 끝: 상태 값(서버 계산 — 나를 기다림 · 실패 · 멈춤 · 도는 중 · 하위 작업 도는 중 · 새 답)의 점 + 글. 상태가 없으면 마지막 시각. */
function ActivityEnd({s}: {s: Row}) {
  const m = activityMark(s.activity);
  if (!m) return <Time ms={s.updated_at} />;
  return (
    <HStack gap={1} vAlign="center">
      <StatusDot variant={m.variant} label={m.text} isPulsing={m.pulsing} />
      <Text type="supporting" color="secondary" maxLines={1}>
        {m.text}
      </Text>
    </HStack>
  );
}

/**
 * 열려 있는 대화(한 대화 보기의 대화 · 보드의 창)를 본 것으로 친다(seenTargets — 새 답 · 본 적 없음 · 본 뒤 바뀜, 더 급한 상태에 가려진 새 답 포함).
 * 대화를 떠날 때(다른 대화로 옮김 · 창 닫기)도 떠난 대화를 한 번 더 부른다(leftSessions). 실패해도 화면을 막지 않는다.
 */
export function useMarkSeen(open: string[], list: Row[], reload: () => void): void {
  const key = seenTargets(open, list as {id: string}[]).join(',');
  useEffect(() => {
    if (!key) return;
    Promise.all(key.split(',').map(id => markSessionSeen(id))).then(reload, () => {});
  }, [key, reload]);
  const openKey = open.join(',');
  const prev = useRef<string[]>([]);
  useEffect(() => {
    const now = openKey ? openKey.split(',') : [];
    const left = leftSessions(prev.current, now);
    prev.current = now;
    if (left.length) Promise.all(left.map(id => markSessionSeen(id))).then(reload, () => {});
  }, [openKey, reload]);
  // 화면을 떠날 때(다른 메뉴로 옮김) 열려 있던 대화도 부른다.
  useEffect(() => () => {
    for (const id of prev.current) markSessionSeen(id).catch(() => {});
  }, []);
}

/** 좁은 화면인지(보드는 창을 한 줄로 세우고 목록을 접어 넣고, 한 대화 보기는 목록과 대화를 나눠 보인다). 경계는 ui.tsx의 useNarrow 하나다. */
export {useNarrow};

/** 초안의 주소. 초안에서 고른 값은 주소에 넣지 않는다(화면 상태로만 든다). */
export const DRAFT_ID = 'new';

export function ChatPage({sessionId}: {sessionId: string | null}) {
  const sessions = useData<Row[]>('/api/sessions?kind=chat');
  const projects = useData<Row[]>('/api/projects');
  // 초안을 열 때 들고 갈 프로젝트(목록의 프로젝트를 눌렀으면 그것). n은 "새 대화"를 다시 누르면 초안을 새로 열게 한다.
  const [seed, setSeed] = useState<{project: string | null; n: number}>({project: null, n: 0});
  const isDraft = sessionId === DRAFT_ID;
  const list = sessions.data ?? [];
  // 열려 있던 대화를 열 수 없게 됐다(다른 곳에서 지움). 다른 대화를 열면 지운다.
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (sessionId) setMissing(false);
  }, [sessionId]);
  // 좁은 화면에서는 목록과 대화를 나란히 두지 않는다: 대화(초안)를 열면 대화만, 아니면 목록만(옆 메뉴의 "대화"로 목록에 돌아온다).
  const narrow = useNarrow();
  // 가운데 폭(900 안팎): 목록을 붙이면 대화 칸이 좁아진다 — 접고 여는 단추만 둔다(chatLayout.ts chatListMode). 대화를 옮기면 다시 접는다.
  const [pageRef, pageWidth] = useElementWidth();
  const [listOpen, setListOpen] = useState(false);
  useEffect(() => setListOpen(false), [sessionId]);
  const listMode = chatListMode({narrow, hasOpen: Boolean(sessionId), pageWidth, listOpen});
  useEffect(() => {
    if (sessionId && !isDraft) rememberChat(sessionId);
  }, [sessionId, isDraft]);
  useMarkSeen(sessionId && !isDraft ? [sessionId] : [], list, sessions.reload);
  const startDraft = (project: string | null) => {
    setSeed(s => ({project, n: s.n + 1}));
    go(`chat/${DRAFT_ID}`);
  };
  const lists = (
    <SessionList
      view="single"
      titleLevel={sessionId ? 2 : 1}
      onCollapse={listMode === 'open' ? () => setListOpen(false) : undefined}
      sessions={list}
      projects={projects.data ?? []}
      isLoaded={Boolean(sessions.data)}
      selected={sessionId && !isDraft ? [sessionId] : []}
      onSwitch={to => switchView(to, {current: isDraft ? null : sessionId, sessions: list})}
      onNew={() => startDraft(null)}
      onProject={id => startDraft(id)}
      onChanged={sessions.reload}
      onDeleted={id => {
        // 이 기기의 기억에서 빼고, 지운 대화를 열고 있었으면 대화 없음 화면으로(기록 칸은 늘리지 않는다).
        forgetSession(id);
        const r = afterDelete({view: 'single', open: isDraft ? null : sessionId, board: []}, id);
        if (r.route) replaceRoute(r.route);
      }}
    />
  );
  if (narrow && !sessionId) return <Layout height="fill" content={<LayoutContent padding={2}>{lists}</LayoutContent>} />;
  return (
    <Layout
      ref={pageRef}
      height="fill"
      start={
        listMode === 'hidden' ? undefined : listMode === 'rail' ? (
          <LayoutPanel hasDivider padding={1} label="대화 목록(접힘)">
            <IconButton label="대화 목록 펴기" tooltip="대화 목록을 엽니다" variant="ghost" icon={<Icon icon={Bars3Icon} size="sm" />} onClick={() => setListOpen(true)} />
          </LayoutPanel>
        ) : (
          <LayoutPanel width={CHAT_LIST_WIDTH} hasDivider padding={2}>
            {lists}
          </LayoutPanel>
        )
      }
      content={
        isDraft ? (
          <DraftConversation key={seed.n} project={seed.project} />
        ) : sessionId ? (
          <Conversation
            key={sessionId}
            id={sessionId}
            onNew={startDraft}
            onMissing={() => {
              // 다른 기기 · 탭에서 지웠거나 없는 대화: 말없이 다른 대화를 열지 않고, 알린 뒤 대화 없음 화면으로.
              forgetSession(sessionId);
              setMissing(true);
              replaceRoute('chat');
            }}
          />
        ) : (
          <LayoutContent>
            <EmptyState
              title="에이전트와 대화하기"
              description="대화는 서버의 큐에서 처리됩니다. 창을 닫아도 진행되고, 승인이 필요하면 작업 화면의 “내 차례”에 올라옵니다. 터미널에서는 iris chat 으로 같은 세션을 이어 갈 수 있습니다."
              actions={
                <>
                  <Button label="새 대화" variant="primary" onClick={() => startDraft(null)} />
                  {list.length > 1 && <Button label="여러 대화를 나란히 보기" variant="secondary" onClick={() => switchView('board', {current: null, sessions: list})} />}
                </>
              }
            />
            {missing && <Banner status="warning" title="열려 있던 대화를 열 수 없습니다" description="다른 곳에서 지웠거나 없는 대화입니다." isDismissable onDismiss={() => setMissing(false)} />}
            {(sessions.error || projects.error) && <Banner status="error" title={sessions.error ?? projects.error ?? ''} />}
          </LayoutContent>
        )
      }
    />
  );
}

/** 머리줄 아래 줄: 이 대화의 계정과 남은 양 한 줄(chatSettings accountLineView). 줄 전체가 AI 계정 화면으로 가는 링크 — 쓴 양 · 창 표가 거기 있다. */
function AccountLine({account}: {account: SessionAccount | null}) {
  const v = accountLineView(account, fmtHM);
  return (
    <HStack gap={1} vAlign="center">
      {v.badge && <Badge variant={v.badge.variant} label={v.badge.label} />}
      {v.toneBadge && <Badge variant={v.toneBadge.variant} label={v.toneBadge.label} />}
      <StackItem size="fill">
        <Link href="#/settings/accounts" type="supporting" color="secondary" maxLines={1}>
          {v.text}
        </Link>
      </StackItem>
      <InfoTip
        label="계정 · 한도 자세히"
        content={
          <VStack gap={0.5}>
            <Text type="supporting" color="inherit" weight="semibold">
              {v.full}
            </Text>
            {v.detail.split('\n').map(line => (
              <Text key={line} type="supporting" color="inherit">
                {line}
              </Text>
            ))}
          </VStack>
        }
      />
    </HStack>
  );
}
