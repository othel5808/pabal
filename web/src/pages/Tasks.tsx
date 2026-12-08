// 작업: 큐에 있는 일과 그 진행. 상세는 옆 서랍에서 본다.
import {useMemo, useState, type ReactNode} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {CodeBlock} from '@astryxdesign/core/CodeBlock';
import {Collapsible} from '@astryxdesign/core/Collapsible';
import {Divider} from '@astryxdesign/core/Divider';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {ChevronDownIcon, ChevronUpIcon} from '@heroicons/react/24/outline';
import {Drawer, DrawerHeader} from '@astryxdesign/core/Drawer';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Layout, LayoutContent, LayoutFooter} from '@astryxdesign/core/Layout';
import {Link} from '@astryxdesign/core/Link';
import {MetadataList, MetadataListItem} from '@astryxdesign/core/MetadataList';
import {NumberInput} from '@astryxdesign/core/NumberInput';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Switch} from '@astryxdesign/core/Switch';
import {Tab, TabList} from '@astryxdesign/core/TabList';
import {Table, pixel, type TableColumn} from '@astryxdesign/core/Table';
import {InfoTip} from '@astryxdesign/core/InfoTip';
import {Text} from '@astryxdesign/core/Text';
import {TextArea} from '@astryxdesign/core/TextArea';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Tooltip} from '@astryxdesign/core/Tooltip';
import {api, go, useData, type Row} from '../api';
import {Block, COST_NOTE, FormDialog, Mono, Page, RowGroup, STAGE, STATUS, StageBar, StatusBadge, Time, fmtClock, fmtTokens, short, Pick, useNarrow} from '../ui';
import {CopyMenu, CopyableProse} from '../copy';
import {relTime} from '../relTime';
import {actorText, decisionView, eventActorText} from '../actors';
import {AuthorBadge, ContextLine, HandledBlock, InboxBody, MyTurnBlock, Prose, Resolved, useTurn} from '../components/MyTurn';
import {inboxCardView} from '../inboxCard';
import {commentBlockView, hasPendingDecision, isAgentCreated, newTaskSubtitle, plannedSummaryLine, queueSummaryText, runStartedAt, showsRunCounts, splitQueueTasks} from '../plannedTasks.ts';
import {inboxPrimaryAction, splitTurnRows} from '../myTurn';
import {elapsedText} from '../runTab';
import {attemptKindsText} from '../../../src/core/attempt-kinds.ts';
import {queuePaused, type QueueView} from '../queuePause';
import {blockerView, quietRunLabel} from '../blocker';
import {queueDeps, queueLine} from '../queueLine';
import {pauseControl, pauseDialogText, reassignBody, reassignControl, reassignText, taskPausedLine, type PauseTaskLike, type ReassignRecordView} from '../taskPause';
import {ModelPicker} from '../components/ModelPicker';

const stripFake = (s: string) => (s ?? '').replace(/<fake>[\s\S]*?<\/fake>/g, '(fake 실행기 대본)').trim();

function NewTaskDialog({isOpen, onClose, defaultProject}: {isOpen: boolean; onClose: () => void; defaultProject: string | null}) {
  const projects = useData<Row[]>(isOpen ? '/api/projects' : null);
  const profiles = useData<Row[]>(isOpen ? '/api/profiles' : null);
  const [project, setProject] = useState<string | null>(defaultProject);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [profile, setProfile] = useState<string | null>(null);
  const [fixes, setFixes] = useState(false);
  const [after, setAfter] = useState('');
  const [brief, setBrief] = useState('');
  const [thenBriefs, setThenBriefs] = useState('');
  const [thenMax, setThenMax] = useState<number>(8);
  const [noCommon, setNoCommon] = useState(false);
  const [noSplit, setNoSplit] = useState(false);
  const [touches, setTouches] = useState('');
  const [planned, setPlanned] = useState(false);
  const [note, setNote] = useState('');
  const [question, setQuestion] = useState('');
  const [dup, setDup] = useState<Row | null>(null);
  const selected = projects.data?.find(p => p.id === project);
  const reset = () => {
    setTitle('');
    setBody('');
    setProfile(null);
    setFixes(false);
    setAfter('');
    setBrief('');
    setThenBriefs('');
    setThenMax(8);
    setNoCommon(false);
    setNoSplit(false);
    setTouches('');
    setPlanned(false);
    setNote('');
    setQuestion('');
    setDup(null);
  };
  return (
    <FormDialog
      title="새 작업"
      subtitle={newTaskSubtitle(planned)}
      isOpen={isOpen}
      width={600}
      submitLabel={planned ? '예정으로 올리기' : '큐에 넣기'}
      onClose={() => {
        reset();
        onClose();
      }}
      onSubmit={async () => {
        // 예정: 제목 · 메모 · 결정 물음만. 지시서는 나중에 서랍의 "지시서 붙여 대기열로"에서 붙인다.
        const r = planned
          ? await api<Row>('POST', '/api/tasks', {project: project ?? '', title, profile: profile ?? undefined, planned: true, note: note.trim() || undefined, needs_decision: question.trim() || undefined})
          : await api<Row>('POST', '/api/tasks', {
          project: project ?? '', title, body: brief.trim() ? undefined : body, profile: profile ?? undefined, fixes_baseline: fixes,
          after: after.trim() || undefined, brief: brief.trim() || undefined, no_common: noCommon || undefined,
          no_split: noSplit || undefined,
          touches: touches.trim() || undefined,
          ...(thenBriefs.trim() ? {then_briefs: thenBriefs.trim(), then_max: thenMax} : {}),
        });
        if (r.duplicate) {
          setDup(r.task);
          throw new Error(`같은 작업이 이미 있어 새로 만들지 않았습니다: ${r.task.id}`);
        }
        go(`tasks/${r.task.id}`);
      }}>
      {projects.data?.length === 0 && <Banner status="warning" title="프로젝트가 없습니다" description="먼저 프로젝트 화면에서 프로젝트를 추가하세요." />}
      {dup && (
        <Text type="supporting">
          <Link href={`#/tasks/${dup.id}`}>이미 있는 작업 열기</Link>
        </Text>
      )}
      <Pick label="프로젝트" options={(projects.data ?? []).map(p => ({value: p.id, label: p.name, description: p.path}))} value={project} onChange={setProject} placeholder="프로젝트 고르기" />
      <TextInput
        label="제목"
        value={title}
        onChange={setTitle}
        placeholder="예: 로그인 실패 시 오류 문구 보여 주기"
        isRequired={planned || !brief.trim()}
        isOptional={!planned && Boolean(brief.trim())}
        description={!planned && brief.trim() ? '비우면 지시문 파일의 첫 “# ” 줄을 씁니다.' : undefined}
      />
      <Switch
        label="예정으로 먼저 올리기"
        description="지시서 없이 제목만 먼저 큐에 올려 둡니다. 엔진은 실행하지 않고, 지시서를 붙이면 대기열로 넘어갑니다."
        value={planned}
        onChange={setPlanned}
      />
      {planned && (
        <>
          <TextArea label="메모" isOptional value={note} onChange={setNote} placeholder="무엇을 할 일인지 짧게. 지시서는 나중에 붙입니다." />
          <TextInput label="결정 필요 물음" isOptional value={question} onChange={setQuestion} placeholder="예: A안과 B안 중 어느 쪽으로?" description="적으면 내 차례에 결정 요청이 올라가고, 답하기 전에는 대기열로 넘기지 않습니다." />
        </>
      )}
      {!planned && !brief.trim() && <TextArea label="요청 내용" value={body} onChange={setBody} placeholder="무엇을, 어디까지 해야 하는지. 바꾸면 안 되는 범위가 있으면 함께 적습니다." />}
      <Pick
        label="작업자 프로필"
        description={selected?.default_profile_id ? '비워 두면 프로젝트의 기본 작업자가 맡습니다.' : '이 프로젝트에는 기본 작업자가 없어 골라야 합니다.'}
        options={(profiles.data ?? []).filter(p => p.id !== selected?.reviewer_profile_id).map(p => ({value: p.id, label: p.name, description: `${p.runner}${p.model ? ` · ${p.model}` : ''}`}))}
        value={profile}
        onChange={setProfile}
        hasClear
        placeholder="프로젝트 기본 작업자"
      />
      {!planned && selected?.kind === 'git' && (
        <Switch label="기준 브랜치에서 이미 실패하는 검증을 고치는 작업" description="켜면 그 실패를 묻지 않고, 통과할 때까지 작업자에게 다시 맡깁니다." value={fixes} onChange={setFixes} />
      )}
      {!planned && selected?.split === 'auto' && !brief.trim() && !thenBriefs.trim() && (
        <Switch
          label="나누지 않기"
          description="이 프로젝트는 큰 작업을 나눕니다 — 작업자가 먼저 크기를 가늠해 크면 지시서만 쓰고, 반영 뒤 그것들이 차례로 올라갑니다. 켜면 이 작업은 나누지 않고 바로 합니다."
          value={noSplit}
          onChange={setNoSplit}
        />
      )}
      {!planned && (
      <Collapsible defaultIsOpen={false} chevronPosition="start" trigger={<Text type="label">순서와 묶음</Text>}>
        <VStack gap={3}>
          <TextInput
            label="앞 작업"
            isOptional
            value={after}
            onChange={setAfter}
            placeholder="t_abc123, t_def456+"
            description="쉼표로 여럿. 모두 반영되면 시작합니다. ID 뒤에 +를 붙이면 그 작업이 이어 올린 작업까지 모두 기다립니다. 자동으로 나뉜 작업은 + 없이도 모든 조각을 기다립니다. 다른 프로젝트의 작업이어도 됩니다."
          />
          {selected?.kind === 'git' && (
            <>
              <TextInput
                label="지시문 파일"
                isOptional
                value={brief}
                onChange={setBrief}
                placeholder="docs/tasks/01-login.md"
                description="저장소 안 상대 경로. 작업이 시작될 때 기준 브랜치의 이 파일을 읽어 요청 내용으로 씁니다(앞 작업이 고친 최신 글)."
              />
              <TextInput
                label="반영되면 이어 올릴 지시문"
                isOptional
                value={thenBriefs}
                onChange={setThenBriefs}
                placeholder="docs/tasks/next-*.md"
                description="이 작업이 반영되면 기준 브랜치에서 이 글롭에 맞는 파일을 이름순으로 찾아 앞뒤를 이어 작업으로 올립니다."
              />
              {thenBriefs.trim() && <NumberInput label="이어 올릴 최대 수" value={thenMax} onChange={setThenMax} description="1~20" />}
              <TouchesInput value={touches} onChange={setTouches} />
            </>
          )}
          {selected?.common_brief && (
            <Switch label="공통 지시문을 붙이지 않기" description={`이 프로젝트는 ${selected.common_brief}를 작업자 지시문 본문 뒤에 붙입니다. 켜면 이 작업에는 붙이지 않습니다.`} value={noCommon} onChange={setNoCommon} />
          )}
        </VStack>
      </Collapsible>
      )}
    </FormDialog>
  );
}

/** 고칠 영역 칸(새 작업 · 지시서 붙이기 · 고칠 영역 고치기가 같이 쓴다). 값은 서버가 검사한다(src/core/overlap.ts parseTouches). */
function TouchesInput({value, onChange}: {value: string; onChange: (v: string) => void}) {
  return (
    <TextInput
      label="고칠 영역"
      isOptional
      value={value}
      onChange={onChange}
      placeholder="src/core/order.ts, test/order*.test.ts"
      description="저장소 안 상대 경로 글롭(쉼표로 여럿, 20개까지). 같은 저장소에서 영역이 겹치는 작업과는 작업 단계를 같이 돌지 않습니다 — 먼저 시작했거나 먼저 만든 쪽이 끝나기를 기다립니다. 지시문 파일 첫 20줄 안의 “touches:” 줄보다 먼저입니다."
    />
  );
}

// ───────────────────────── 작업 상세 ─────────────────────────

/** 취소 확인에 보일 한 줄: 단계 · 실행이 시작된 지 몇 분 · 도구 호출 수 · 작업자(CLI의 거절 글과 같은 내용). */
function runningLine(task: Row, run: Row): string {
  const parts = [`${STAGE[task.stage] ?? task.stage} 단계`];
  if (run.started_at) parts.push(`실행이 시작된 지 ${Math.max(0, Math.floor((Date.now() - run.started_at) / 60000))}분`, `도구 호출 ${run.steps ?? 0}번`, `작업자 ${run.profile_name ?? '알 수 없음'}`);
  return parts.join(' · ');
}

/** 실행 중인 실행이 지금 무엇을 하는지 한 줄. */
function liveLine(activity: string | null | undefined, at: number | null | undefined, steps: number | null | undefined): string {
  return `지금: ${activity ?? '아직 출력 없음'} · 도구 호출 ${steps ?? 0}번${at ? ` · 마지막 활동 ${relTime(at, Date.now())}` : ''}`;
}

function Output({path}: {path: string}) {
  const out = useData<Row>(path);
  if (out.error) return <Banner status="error" title={out.error} />;
  if (!out.data) return <Text color="secondary">읽는 중…</Text>;
  return (
    <VStack gap={1}>
      {out.data.truncated && (
        <Text type="supporting" color="secondary">
          출력이 길어 끝부분만 보여 줍니다 (전체 {out.data.size.toLocaleString()}바이트).
        </Text>
      )}
      <CodeBlock code={out.data.text || '(출력 없음)'} maxHeight={420} isWrapped hasLanguageLabel={false} />
    </VStack>
  );
}

const EVIDENCE_KIND: Record<string, string> = {verify: '검증', rebase: '기준 맞춤', review: '독립 리뷰', merge: '반영', note: '참고', baseline: '기준 결과', rules: '실린 기준', common: '공통 지시문'};

function EvidenceTab({task}: {task: Row}) {
  const [open, setOpen] = useState<string | null>(null);
  const columns: TableColumn<Row>[] = [
    {key: 'created_at', header: '시각', width: pixel(120), renderCell: e => <Text type="supporting">{fmtClock(e.created_at)}</Text>},
    {key: 'kind', header: '종류', width: pixel(90), renderCell: e => EVIDENCE_KIND[e.kind] ?? e.kind},
    {key: 'passed', header: '결과', width: pixel(90), renderCell: e => (e.kind === 'rules' || e.kind === 'common' ? <Badge variant="neutral" label="실음" /> : <Badge variant={e.passed ? 'success' : 'error'} label={e.passed ? '통과' : e.exit_code !== null ? `실패 (${e.exit_code})` : '실패'} />)},
    {
      key: 'command', header: '명령 · 비고',
      renderCell: e => (
        <VStack gap={0.5}>
          <Mono>{e.command}</Mono>
          {e.note && (
            <Text type="supporting" color="secondary">
              {e.note}
            </Text>
          )}
        </VStack>
      ),
    },
    {key: 'revision', header: '커밋', width: pixel(90), renderCell: e => <Mono>{short(e.revision)}</Mono>},
    {key: 'id', header: '', width: pixel(90), align: 'end', renderCell: e => (e.output_path ? <Button size="sm" variant="ghost" label={open === e.id ? '닫기' : '출력'} onClick={() => setOpen(open === e.id ? null : e.id)} /> : null)},
  ];
  return (
    <VStack gap={3}>
      <Text type="supporting" color="secondary">
        완료 판정의 근거입니다. 시스템이 직접 명령을 실행해 종료 코드·출력 해시·대상 커밋을 기록했습니다. 작업자의 보고는 여기에 들어가지 않습니다.
      </Text>
      <Table data={task.evidence} columns={columns} idKey="id" density="compact" verticalAlign="top" emptyState={<EmptyState title="아직 수집된 증거가 없습니다" isCompact />} />
      {open && <Output path={`/api/evidence/${open}/output`} />}
    </VStack>
  );
}

function RunsTab({task}: {task: Row}) {
  const [open, setOpen] = useState<string | null>(null);
  const runId = open ?? task.runs.at(-1)?.id ?? null;
  const columns: TableColumn<Row>[] = [
    {key: 'stage', header: '단계', width: pixel(70), renderCell: r => `${STAGE[r.stage] ?? r.stage} ${r.attempt}`},
    {
      key: 'status', header: '상태', width: pixel(130),
      renderCell: r => <Badge variant={r.status === 'ok' ? 'success' : r.status === 'running' ? 'info' : r.status === 'interrupted' ? 'warning' : 'error'} label={r.status === 'ok' ? '성공' : r.status === 'running' ? '실행 중' : r.status === 'interrupted' ? '끊김' : `실패${r.failure_class === 'step_limit' ? ' · 걸음 상한' : r.failure_class ? ` · ${r.failure_class}` : ''}`} />,
    },
    {
      key: 'account_used', header: '요청한 계정 · 실제 계정',
      renderCell: r => (r.account_requested_name ? (r.account_requested === r.account_used ? r.account_used_name : `${r.account_requested_name} · ${r.account_used_name ?? '-'}`) : '기본 로그인'),
    },
    {key: 'model', header: '모델', renderCell: r => r.model ?? '기본'},
    {key: 'steps', header: '걸음', width: pixel(70), renderCell: r => (r.steps ? String(r.steps) : '-')},
    {key: 'cost_usd', header: '환산 비용', width: pixel(90), renderCell: r => (r.cost_usd != null ? `$${r.cost_usd.toFixed(2)}` : '-')},
    {
      key: 'tokens_cache_read', header: '토큰 (새 입력 · 캐시 쓰기 · 캐시 읽기 · 출력)',
      renderCell: r => (r.tokens_in == null ? <Text color="secondary">알려 주지 않음</Text> : <Text type="supporting">{[r.tokens_in, r.tokens_cache_write, r.tokens_cache_read, r.tokens_out].map((n: number) => fmtTokens(n)).join(' · ')}</Text>),
    },
    {key: 'started_at', header: '시작', width: pixel(120), renderCell: r => <Text type="supporting">{fmtClock(r.started_at)}</Text>},
    {key: 'ended_at', header: '걸린 시간', width: pixel(90), renderCell: r => (r.ended_at ? `${Math.max(1, Math.round((r.ended_at - r.started_at) / 1000))}초` : '-')},
    {key: 'id', header: '', width: pixel(80), align: 'end', renderCell: r => <Button size="sm" variant={runId === r.id ? 'secondary' : 'ghost'} label="로그" onClick={() => setOpen(r.id)} />},
  ];
  return (
    <VStack gap={3}>
      {task.runs
        .filter((r: Row) => r.long_note)
        .map((r: Row) => (
          <Banner key={r.id} status="warning" title={`${STAGE[r.stage] ?? r.stage} ${r.attempt}: ${r.long_note}`} />
        ))}
      {task.runs
        .filter((r: Row) => r.full_test_note)
        .map((r: Row) => (
          <Banner key={`${r.id}-full-test`} status="warning" title={`${STAGE[r.stage] ?? r.stage} ${r.attempt}: ${r.full_test_note}`} />
        ))}
      <Text type="supporting" color="secondary">
        {`걸음은 도구 호출 수입니다. 환산 비용: ${COST_NOTE}. 토큰은 실행기가 알려 준 실행만 보입니다.`}
      </Text>
      <Table data={task.runs} columns={columns} idKey="id" density="compact" emptyState={<EmptyState title="아직 실행 기록이 없습니다" isCompact />} />
      {runId && <Output path={`/api/runs/${runId}/log`} />}
    </VStack>
  );
}

function DiffTab({task}: {task: Row}) {
  const diff = useData<Row>(`/api/tasks/${task.id}/diff`);
  if (diff.error) return <Banner status="error" title={diff.error} />;
  if (!diff.data) return <Text color="secondary">읽는 중…</Text>;
  if (!diff.data.available) return <EmptyState title="보여 줄 변경이 없습니다" description={diff.data.reason} isCompact />;
  return (
    <VStack gap={3}>
      <Text type="supporting" color="secondary">
        기준 커밋 <Mono>{short(diff.data.base)}</Mono> · 작업 커밋 <Mono>{short(diff.data.head)}</Mono>
        {task.merged_sha ? ' (반영됨)' : ''}
      </Text>
      {diff.data.stat && <CodeBlock code={diff.data.stat} hasLanguageLabel={false} hasCopyButton={false} />}
      {diff.data.diff ? <CodeBlock code={diff.data.diff} language="diff" isDiff maxHeight={640} hasLanguageLabel={false} /> : <EmptyState title="기준 브랜치와 달라진 파일이 없습니다" isCompact />}
    </VStack>
  );
}

const DEP_STATE: Record<string, string> = {done: '반영됨', waiting: '기다림', needs_user: '결정 대기', cancelled: '취소됨', waived: '넘어감'};
const depRef = (d: Row) => `${d.id}${d.chain ? '+' : ''}`;

/** 서 있는 까닭 한 줄: 다른 작업(앞 작업 · 조각) 때문에 서 있으면 맨 끝 원인과 그 작업으로 가는 링크(확인 요청이면 "확인 요청 보기"). */
function BlockerLine({task: t, detail = false}: {task: Row; detail?: boolean}) {
  const v = blockerView(t as {status: string; blocker?: never}, {detail});
  if (!v) return null;
  return (
    <Text type="supporting" color={v.userTurn ? 'accent' : 'secondary'}>
      {`${v.text} · `}
      <Link href={v.href}>{v.linkLabel}</Link>
    </Text>
  );
}

/**
 * 목록 줄의 순서: 기본은 서 있는 까닭 한 마디(queueLine — 번호 대신 앞 작업의 제목) 한 줄이고,
 * 누르면 앞 작업 목록 전부 · 이어 올림과 묶음 진행 · 원래 까닭 글 · 링크를 펴 본다(정보는 빼지 않는다).
 */
function OrderCell({task: t, titleOf}: {task: Row; titleOf: (id: string) => string | null}) {
  const [open, setOpen] = useState(false);
  const ci = t.chain_info as Row | null;
  const after = (t.after ?? []) as Row[];
  const hasBlocker = Boolean(blockerView(t as {status: string}));
  const short = queueLine(t, titleOf);
  if (!ci && !after.length && !t.order_text && !hasBlocker && !short) return <Text color="secondary">-</Text>;
  return (
    <VStack gap={0.5}>
      <HStack gap={1} vAlign="center">
        <StackItem size="fill">
          <Text type="supporting" color={short?.userTurn ? 'accent' : 'secondary'} maxLines={1}>
            {short?.text ?? '순서와 묶음'}
          </Text>
        </StackItem>
        <IconButton
          label={open ? '순서와 까닭 접기' : '순서와 까닭 펴 보기'}
          tooltip={open ? '접기' : '앞 작업 · 묶음 · 서 있는 까닭 전부'}
          variant="ghost"
          size="sm"
          aria-expanded={open}
          onClick={() => setOpen(v => !v)}
          icon={<Icon icon={open ? ChevronUpIcon : ChevronDownIcon} size="sm" />}
        />
      </HStack>
      {open && (
        <VStack gap={0.5}>
          {ci?.role === 'child' && (
            <Text type="supporting" color="secondary">
              {'묶음 '}
              <Link href={`#/tasks/${ci.parent_id}`}>{ci.parent_title ?? titleOf(ci.parent_id) ?? ci.parent_id}</Link>
              {` · ${ci.seq}/${ci.total}번째`}
            </Text>
          )}
          {ci?.role === 'parent' && ci.split && <Text type="supporting" color="secondary">{`나눔: ${ci.total}단계`}</Text>}
          {ci?.role === 'parent' && !ci.split && (
            <Text type="supporting" color="secondary">
              {ci.state === 'pending' ? `다음에 이어 올림: ${ci.glob}` : ci.state === 'empty' ? '이어 올릴 지시문 없음' : `다음에 이어 올린 묶음 ${ci.total}개`}
            </Text>
          )}
          {ci && ci.total > 0 && <Text type="supporting" color="secondary">{`묶음 진행 ${ci.done}/${ci.total}`}</Text>}
          {/* 묶음 자식도 앞 작업 전부를 각각의 상태 · 링크와 함께 보인다. */}
          {queueDeps(t, titleOf).map(d => (
            <Text key={d.id} type="supporting" color="secondary">
              {'앞 작업 '}
              <Link href={d.href}>{d.title}</Link>
              {` (${d.ref}) · ${d.state}`}
            </Text>
          ))}
          {t.order_text && <Text type="supporting" color="secondary">{t.order_text}</Text>}
          {/* 대기 줄에서 제목 아래에 두지 않은 사유 글(TaskLine)은 여기서 본다. */}
          {t.status === 'queued' && short && t.status_reason && <Text type="supporting" color="secondary">{t.status_reason}</Text>}
          <BlockerLine task={t} />
        </VStack>
      )}
    </VStack>
  );
}

/** 상세: 앞 작업 · 뒤 작업 · 이어 올린 작업. */
function OrderBlock({task}: {task: Row}) {
  const after = (task.after ?? []) as Row[];
  const before = (task.before ?? []) as Row[];
  const chain = (task.chain ?? []) as Row[];
  const ci = task.chain_info as Row | null;
  if (!after.length && !before.length && !ci && !task.brief_path) return null;
  return (
    <Block title="순서와 묶음" hint="앞 작업이 모두 반영되면 시작합니다. +는 그 작업이 이어 올린 작업까지 기다린다는 뜻입니다. 자동으로 나뉜 작업은 + 없이도 모든 조각을 기다립니다.">
      <VStack gap={2}>
        {task.order_text && <Banner status="info" title={task.order_text} />}
        {after.map(d => (
          <Text key={d.id} display="block">
            <Text type="supporting" color="secondary">{'앞 작업 — '}</Text>
            <Link href={`#/tasks/${d.id}`}>{`${depRef(d)} ${d.title ?? ''}`}</Link>
            <Text type="supporting" color="secondary">{` · ${DEP_STATE[d.state] ?? d.state}${d.chain_total != null ? ` · 묶음 ${d.chain_done}/${d.chain_total}` : ''}`}</Text>
          </Text>
        ))}
        {before.map(d => (
          <Text key={d.id} display="block">
            <Text type="supporting" color="secondary">{'뒤 작업 — '}</Text>
            <Link href={`#/tasks/${d.id}`}>{`${d.id} ${d.title}`}</Link>
            <Text type="supporting" color="secondary">{` · ${STATUS[d.status]?.label ?? d.status}`}</Text>
          </Text>
        ))}
        {task.brief_path && (
          <Text type="supporting" color="secondary">
            {`본문: 기준 브랜치의 ${task.brief_path}${task.flags?.brief_sha ? `@${short(task.flags.brief_sha)}에서 읽음` : ' — 시작할 때 읽음'}${task.flags?.no_common ? ' · 공통 지시문 붙이지 않음' : ''}`}
          </Text>
        )}
        {ci?.role === 'child' && (
          <Text type="supporting" color="secondary">
            {`묶음: `}
            <Link href={`#/tasks/${ci.parent_id}`}>{ci.parent_id}</Link>
            {` 이(가) 이어 올린 ${ci.seq}/${ci.total}번째 · 묶음 진행 ${ci.done}/${ci.total}`}
          </Text>
        )}
        {ci?.role === 'parent' && (
          <VStack gap={1}>
            <Text type="supporting" color="secondary">
              {ci.split ? `나눔: ${ci.total}단계 — 작업자가 크다고 가늠해 나눈 지시서를 차례로 올림 · 묶음 진행 ${ci.done}/${ci.total}` : `이어 올림: ${ci.glob} (최대 ${ci.max}개) — ${ci.state === 'pending' ? '반영되면 찾아 올림' : ci.state === 'empty' ? '맞는 지시문 없음 · 내 차례에 물음' : ci.state === 'skipped' ? '넘어감' : `${ci.total}개 올림 · 묶음 진행 ${ci.done}/${ci.total}`}`}
            </Text>
            {chain.map(c => (
              <Text key={c.id} display="block">
                <Text type="supporting" color="secondary">{`${c.chain_seq}. `}</Text>
                <Link href={`#/tasks/${c.id}`}>{c.title}</Link>
                <Text type="supporting" color="secondary">{` · ${STATUS[c.status]?.label ?? c.status}`}</Text>
              </Text>
            ))}
          </VStack>
        )}
      </VStack>
    </Block>
  );
}

function OverviewTab({task, reload}: {task: Row; reload: () => void}) {
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const open = task.status !== 'done' && task.status !== 'cancelled';
  const commentView = commentBlockView(task);
  const blocking = task.findings.filter((f: Row) => f.severity === 'blocking');
  const advisory = task.findings.filter((f: Row) => f.severity === 'advisory');
  const send = async () => {
    setError(null);
    try {
      await api('POST', `/api/tasks/${task.id}/comments`, {body: comment});
      setComment('');
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <VStack gap={5}>
      <MetadataList columns={2}>
        <MetadataListItem label="프로젝트">{task.project.name}</MetadataListItem>
        <MetadataListItem label="작업자">{`${task.profile?.name ?? '-'} (${task.profile?.runner ?? '-'})`}</MetadataListItem>
        {showsRunCounts(task) && <MetadataListItem label="시도 · 리뷰 회차">{`${task.attempt}${attemptKindsText(task.flags) ? ` (${attemptKindsText(task.flags)})` : ''} · ${task.review_round}`}</MetadataListItem>}
        <MetadataListItem label="만든 이">{actorText(task.created_by)}</MetadataListItem>
        {task.branch && (
          <MetadataListItem label="브랜치">
            <Mono>{task.branch}</Mono>
          </MetadataListItem>
        )}
        {task.project.kind === 'git' && (
          <MetadataListItem label={`${task.project.base_branch} 반영`}>{task.merged_sha ? <Mono>{short(task.merged_sha)}</Mono> : <Text color="secondary">아직 반영 안 됨</Text>}</MetadataListItem>
        )}
        <MetadataListItem label="만든 시각">
          <Time ms={task.created_at} />
        </MetadataListItem>
        {task.wait_until && <MetadataListItem label="자동 재개">{fmtClock(task.wait_until)}</MetadataListItem>}
        {task.touches?.length > 0 && (
          <MetadataListItem label="고칠 영역">
            <Mono>{task.touches.join(', ')}</Mono>
            {task.touches_from === 'brief' && <Text type="supporting" color="secondary">{' 지시서의 touches: 줄'}</Text>}
          </MetadataListItem>
        )}
        {blockerView(task as {status: string}, {detail: true}) && (
          <MetadataListItem label={blockerView(task as {status: string}, {detail: true})!.label}>
            <BlockerLine task={task} detail />
          </MetadataListItem>
        )}
        {(task.reassigns ?? []).length > 0 && (
          <MetadataListItem label="작업자 바꾸기">
            <VStack gap={0.5}>
              {(task.reassigns as ReassignRecordView[]).map((r, i) => (
                <Text key={i} type="supporting" color="secondary" display="block" wordBreak="break-word">
                  <Time ms={r.at} />
                  {` ${reassignText(r)}`}
                </Text>
              ))}
            </VStack>
          </MetadataListItem>
        )}
        {task.times && task.times.by.length > 0 && (
          // 상태별 누적(큰 것부터). "기록 없음"은 상태 전이 기록이 빈 구간이다(추측해 채우지 않음).
          <MetadataListItem label="시간">{task.times.text}</MetadataListItem>
        )}
        {task.review_decisions && (task.review_decisions.loaded !== null || task.review_decisions.next > 0) && (
          <MetadataListItem label="검토자에게 실린 결정">
            {`${task.review_decisions.loaded !== null ? `마지막 검토 ${task.review_decisions.loaded}건` : '아직 검토 전'} · 다음 검토 ${task.review_decisions.next}건${task.review_decisions.dropped ? ` (앞선 ${task.review_decisions.dropped}건은 길이 때문에 빠짐)` : ''}`}
          </MetadataListItem>
        )}
      </MetadataList>

      <OrderBlock task={task} />

      {task.plan_note && (
        <Block title="메모">
          <Prose text={task.plan_note} />
        </Block>
      )}

      {task.body && (
        <Block title="요청">
          <Prose text={stripFake(task.body)} />
        </Block>
      )}

      {task.findings.length > 0 && (
        <Block title="독립 리뷰 지적" hint="막는 결함만 반영을 막습니다. 권고는 기록만 합니다.">
          <VStack gap={2}>
            {blocking.map((f: Row) => (
              <HStack gap={2} key={f.id} vAlign="start">
                <Badge variant={f.status === 'resolved' ? 'success' : 'error'} label={f.status === 'resolved' ? `해결 · ${f.resolved_round}회차` : `막는 결함 · ${f.round}회차`} />
                <StackItem size="fill">
                  <Text>{f.text}</Text>
                </StackItem>
              </HStack>
            ))}
            {advisory.map((f: Row) => (
              <HStack gap={2} key={f.id} vAlign="start">
                <Badge variant="neutral" label={`권고 · ${f.round}회차`} />
                <StackItem size="fill">
                  <Text color="secondary">{f.text}</Text>
                </StackItem>
              </HStack>
            ))}
          </VStack>
        </Block>
      )}

      {open && (task.next_run?.decisions?.length > 0 || task.next_run?.agent_notes?.length > 0 || task.next_run?.comments?.length > 0 || task.next_run?.supervisor_notes?.length > 0) && (
        <Block
          title={`다음 작업 실행에 실릴 사용자 결정 · ${(task.next_run.agent_notes ?? []).length > 0 || (task.next_run.comments as Row[]).some((c: Row) => c.note_author === 'agent') ? '에이전트 의견 · ' : ''}추가 지시`}
          hint="확인 요청에 답하며 적은 결정 · 의견과 아직 전달되지 않은 추가 지시입니다. 다음 작업 실행의 지시문에 그대로 실립니다. 에이전트(사용자를 대신해 CLI로 Iris를 부리는 AI)가 적은 것은 사용자 결정이 아니라 에이전트 의견으로 실립니다.">
          <VStack gap={2}>
            {(task.next_run.decisions as string[]).map((raw, i) => {
              const d = decisionView(raw);
              return (
                <HStack gap={2} key={`d${i}`} vAlign="start" wrap="wrap">
                  {d.relayed ? <Badge variant="warning" label="사용자 결정 · 에이전트가 옮김" /> : <AuthorBadge author="user" />}
                  {!d.relayed && <Badge variant="neutral" label="사용자 결정" />}
                  <StackItem size="fill">
                    <Prose text={d.text} />
                  </StackItem>
                </HStack>
              );
            })}
            {((task.next_run.agent_notes ?? []) as string[]).map((d, i) => (
              <HStack gap={2} key={`o${i}`} vAlign="start" wrap="wrap">
                <AuthorBadge author="agent" />
                <Badge variant="neutral" label="에이전트 의견 · 사용자 결정 아님" />
                <StackItem size="fill">
                  <Prose text={d} />
                </StackItem>
              </HStack>
            ))}
            {((task.next_run.supervisor_notes ?? []) as string[]).map((d, i) => (
              <HStack gap={2} key={`s${i}`} vAlign="start">
                <Badge variant="neutral" label="감독 메모" />
                <StackItem size="fill">
                  <Prose text={d} />
                </StackItem>
              </HStack>
            ))}
            {(task.next_run.comments as Row[]).map((c: Row) => (
              <HStack gap={2} key={c.id} vAlign="start" wrap="wrap">
                <AuthorBadge author={c.note_author} />
                <Badge variant="neutral" label="추가 지시" />
                <StackItem size="fill">
                  <Text>{c.body}</Text>
                </StackItem>
              </HStack>
            ))}
          </VStack>
        </Block>
      )}

      {(task.flaky_tests ?? []).length > 0 && (
        <Block title="최근 7일 흔들린 시험" hint="이 프로젝트에서 첫 번째 실행에 떨어지고 다시 돌려 통과한 시험입니다. 시스템은 시험을 건너뛰거나 고치지 않습니다.">
          <VStack gap={2}>
            {(task.flaky_tests as Row[]).slice(0, 10).map((f: Row) => (
              <HStack gap={2} key={f.name} vAlign="start">
                <Badge variant={f.this_task ? 'warning' : 'neutral'} label={`${f.count}번${f.this_task ? ' · 이 작업' : ''}`} />
                <StackItem size="fill">
                  <Text>{f.name}</Text>
                </StackItem>
              </HStack>
            ))}
          </VStack>
        </Block>
      )}

      {task.feedback && open && (
        <Block title="다음 시도에 전달되는 피드백">
          <CodeBlock code={task.feedback} isWrapped maxHeight={260} hasLanguageLabel={false} hasCopyButton={false} />
        </Block>
      )}

      {task.result && (
        <Block title="작업자 보고" hint="작업자의 자기보고입니다. 완료 판정에는 쓰이지 않습니다 — 근거는 ‘증거’ 탭을 보세요." actions={<CopyMenu source={task.result} label="보고 복사" />}>
          <CopyableProse text={task.result} render={t => <Prose text={t} />} />
        </Block>
      )}

      {commentView.show && (
        <Block title="추가 지시" hint={commentView.hint}>
          <VStack gap={2}>
            {task.comments.map((c: Row) => (
              <HStack gap={2} key={c.id} vAlign="start" wrap="wrap">
                <AuthorBadge author={c.note_author} />
                <StackItem size="fill">
                  <Text display="block" wordBreak="break-word">
                    <Text type="supporting" color="secondary">{`${fmtClock(c.created_at)} · ${c.author}${c.consumed_at ? ' · 전달됨' : ' · 전달 대기'} — `}</Text>
                    {c.body}
                  </Text>
                </StackItem>
              </HStack>
            ))}
            {error && <Banner status="error" title={error} />}
            {commentView.canAdd && (
              <HStack gap={2} vAlign="end">
                <StackItem size="fill">
                  <TextInput label="추가 지시" isLabelHidden value={comment} onChange={setComment} onEnter={send} placeholder="예: 변수 이름은 기존 규칙을 따라줘" />
                </StackItem>
                <Button label="남기기" isDisabled={!comment.trim()} clickAction={send} />
              </HStack>
            )}
          </VStack>
        </Block>
      )}
    </VStack>
  );
}

function HistoryTab({task}: {task: Row}) {
  const columns: TableColumn<Row>[] = [
    {key: 'ts', header: '시각', width: pixel(120), renderCell: e => <Text type="supporting">{fmtClock(e.ts)}</Text>},
    {key: 'actor', header: '누가', width: pixel(130), renderCell: e => (
      <Tooltip content={e.actor}>
        <Text type="supporting">{eventActorText(e)}</Text>
      </Tooltip>
    )},
    {key: 'message', header: '무엇을 · 왜'},
  ];
  return <Table data={task.events} columns={columns} idKey="id" density="compact" verticalAlign="top" />;
}

/** 예정 작업에 지시서(본문 또는 지시문 파일)를 붙여 대기열로 넘긴다(POST /api/tasks/:id/ready). */
function ReadyDialog({task, isOpen, onClose, onDone}: {task: Row; isOpen: boolean; onClose: () => void; onDone: () => void}) {
  const [body, setBody] = useState('');
  const [brief, setBrief] = useState('');
  const [touches, setTouches] = useState<string>((task.touches ?? []).join(', '));
  const isGit = task.project?.kind === 'git';
  return (
    <FormDialog
      title="지시서 붙여 대기열로"
      subtitle="지시서가 붙으면 대기열로 넘어가고, 엔진이 작업, 검증, 리뷰, 반영 순서로 진행합니다."
      isOpen={isOpen}
      width={600}
      submitLabel="대기열로 넘기기"
      onClose={onClose}
      onSubmit={async () => {
        // 고칠 영역: 비우면 지움(none), 예정 때 적은 것 그대로면 보내지 않는다.
        const tc = touches.trim() === (task.touches ?? []).join(', ') ? {} : {touches: touches.trim() || 'none'};
        await api('POST', `/api/tasks/${task.id}/ready`, {...(brief.trim() ? {brief: brief.trim()} : {body}), ...tc});
        setBody('');
        setBrief('');
        onDone();
      }}>
      {!brief.trim() && <TextArea label="요청 내용" value={body} onChange={setBody} placeholder="무엇을, 어디까지 해야 하는지. 바꾸면 안 되는 범위가 있으면 함께 적습니다." />}
      {isGit && (
        <TextInput
          label="지시문 파일"
          isOptional
          value={brief}
          onChange={setBrief}
          placeholder="docs/tasks/01-login.md"
          description="저장소 안 상대 경로. 적으면 요청 내용 대신 작업이 시작될 때 기준 브랜치의 이 파일을 읽습니다."
        />
      )}
      {isGit && <TouchesInput value={touches} onChange={setTouches} />}
    </FormDialog>
  );
}

/** 예정 작업의 제목 · 메모 고치기(PATCH /api/tasks/:id). 답을 기다리는 결정이 없을 때만 새 결정 물음을 붙일 수 있다. */
function EditPlannedDialog({task, canAsk, isOpen, onClose, onDone}: {task: Row; canAsk: boolean; isOpen: boolean; onClose: () => void; onDone: () => void}) {
  const [title, setTitle] = useState<string>(task.title ?? '');
  const [note, setNote] = useState<string>(task.plan_note ?? '');
  const [question, setQuestion] = useState('');
  return (
    <FormDialog
      title="제목 · 메모 고치기"
      isOpen={isOpen}
      width={560}
      onClose={() => {
        setTitle(task.title ?? '');
        setNote(task.plan_note ?? '');
        setQuestion('');
        onClose();
      }}
      onSubmit={async () => {
        const patch: Row = {};
        if (title !== task.title) patch.title = title;
        if (note.trim() !== (task.plan_note ?? '')) patch.note = note.trim() ? note : null;
        if (canAsk && question.trim()) patch.needs_decision = question;
        await api('PATCH', `/api/tasks/${task.id}`, patch);
        setQuestion('');
        onDone();
      }}>
      <TextInput label="제목" value={title} onChange={setTitle} isRequired />
      <TextArea label="메모" isOptional value={note} onChange={setNote} description="비우면 메모를 지웁니다." />
      {canAsk && <TextInput label="결정 필요 물음" isOptional value={question} onChange={setQuestion} placeholder="예: A안과 B안 중 어느 쪽으로?" description="적으면 내 차례에 결정 요청이 올라갑니다." />}
    </FormDialog>
  );
}

/** 끝나지 않은 작업의 고칠 영역 고치기(PATCH /api/tasks/:id {touches}). 비우면 지운다. 이미 시작한 작업은 다음 판정부터 쓰인다. */
function EditTouchesDialog({task, isOpen, onClose, onDone}: {task: Row; isOpen: boolean; onClose: () => void; onDone: () => void}) {
  const [touches, setTouches] = useState<string>((task.touches ?? []).join(', '));
  return (
    <FormDialog
      title="고칠 영역 고치기"
      subtitle="같은 저장소에서 영역이 겹치는 작업과는 작업 단계를 같이 돌지 않습니다. 지금 도는 실행은 끊지 않습니다."
      isOpen={isOpen}
      width={560}
      onClose={() => {
        setTouches((task.touches ?? []).join(', '));
        onClose();
      }}
      onSubmit={async () => {
        await api('PATCH', `/api/tasks/${task.id}`, {touches: touches.trim() || null});
        onDone();
      }}>
      <TouchesInput value={touches} onChange={setTouches} />
    </FormDialog>
  );
}

/** 세우기(까닭) · 이어 가기(추가 지시) 확인 창. 거절(반영 중 · 이미 세움 등)은 서버 글 그대로 창에 보인다. */
function PauseDialog({task, kind, isOpen, onClose, onDone}: {task: Row; kind: 'pause' | 'resume'; isOpen: boolean; onClose: () => void; onDone: () => void}) {
  const [text, setText] = useState('');
  const resume = kind === 'resume';
  return (
    <FormDialog
      title={resume ? '이어 갈까요?' : task.status === 'running' ? '실행 중인 작업을 세울까요?' : '작업을 세울까요?'}
      subtitle={resume ? '세운 단계부터 다시 대기열에 섭니다. 같은 작업 폴더에서 이어 가고, 시도 횟수 · 리뷰 회차는 늘지 않습니다.' : pauseDialogText(task as PauseTaskLike)}
      isOpen={isOpen}
      onClose={onClose}
      submitLabel={resume ? '이어 가기' : '세우기'}
      onSubmit={async () => {
        await api('POST', `/api/tasks/${task.id}/${kind}`, resume ? {note: text.trim() || null} : {reason: text.trim() || null});
        setText('');
        onDone();
      }}>
      {resume ? (
        <TextArea label="추가 지시 (선택)" value={text} onChange={setText} description="적으면 다음 작업 실행에 실립니다." />
      ) : (
        <TextInput label="까닭 (선택)" value={text} onChange={setText} description="작업 화면 · 서 있는 까닭에 함께 보입니다." />
      )}
    </FormDialog>
  );
}

/** 돌고 있지 않은 작업의 작업자 · 모델 바꾸기(한 작업씩). 검사(프로필 · 모델 · 검토자와의 독립)는 서버가 하고, 거절 글은 창에 보인다. */
function ReassignDialog({task, isOpen, onClose, onDone}: {task: Row; isOpen: boolean; onClose: () => void; onDone: () => void}) {
  const profiles = useData<Row[]>(isOpen ? '/api/profiles' : null);
  const [profile, setProfile] = useState<string | null>(null);
  // undefined: 모델을 건드리지 않음 · null: 프로필 기본(지움) · 글: 그 모델.
  const [model, setModel] = useState<string | null | undefined>(undefined);
  const list = profiles.data ?? [];
  const picked = profile ?? task.profile_id;
  const target = list.find(p => p.id === picked) ?? null;
  const same = picked === task.profile_id;
  const shownModel = model === undefined ? (same ? (task.model ?? null) : null) : model;
  return (
    <FormDialog
      title="작업자 바꾸기"
      subtitle={`지금: ${task.profile?.name ?? task.profile_id} · ${task.profile?.runner ?? '-'} · ${task.model ?? '프로필 기본 모델'}. 다음 실행부터 새 작업자가 맡습니다 — 앞 대화는 잇지 않고 같은 작업 폴더에서 새 실행으로 이어 갑니다.`}
      isOpen={isOpen}
      onClose={() => { setProfile(null); setModel(undefined); onClose(); }}
      submitLabel="바꾸기"
      onSubmit={async () => {
        await api('POST', `/api/tasks/${task.id}/reassign`, reassignBody(picked, model));
        setProfile(null);
        setModel(undefined);
        onDone();
      }}>
      <VStack gap={3}>
        <Pick
          label="작업자 프로필"
          options={list.map(p => ({value: p.id, label: `${p.name} · ${p.runner}${p.model ? ` · ${p.model}` : ''}`}))}
          value={picked}
          onChange={v => { setProfile(v); setModel(undefined); }}
          placeholder="프로필 고르기"
          description="검토자 · 감독과 같은 프로필은 서버가 거절합니다."
        />
        <ModelPicker
          label="모델"
          description={model === undefined ? (same ? '손대지 않으면 지금 모델 그대로입니다.' : '손대지 않으면 그 프로필의 모델입니다.') : undefined}
          runner={target?.runner ?? task.profile?.runner ?? null}
          account={target?.account_id ?? null}
          value={shownModel}
          base={{label: `프로필 기본 · ${target?.model ?? '실행기 기본 모델'}`, description: '프로필에 적힌 모델(비어 있으면 실행기의 기본 모델)'}}
          onChange={m => setModel(m)}
        />
      </VStack>
    </FormDialog>
  );
}

/** 확인 요청의 첫 선택지(취소면 채우지 않는다) — 서랍의 채운 단추 자리. */
const firstOption = (item: Row): string | null => inboxPrimaryAction({...item, advice: null});

function TaskDrawer({taskId, onClose}: {taskId: string | null; onClose: () => void}) {
  const detail = useData<Row>(taskId ? `/api/tasks/${taskId}` : null);
  const [tab, setTab] = useState('overview');
  const [confirm, setConfirm] = useState<'cancel' | 'ready' | 'edit' | 'done' | 'touches' | 'pause' | 'resume' | 'reassign' | null>(null);
  const [reason, setReason] = useState('');
  const [result, setResult] = useState('');
  const task = detail.data;
  const isPlanned = task?.status === 'planned';
  const decisionWaiting = task ? hasPendingDecision(task) : false;
  const pending = task?.inbox.filter((i: Row) => i.status === 'pending') ?? [];
  // 검토자가 "정할 일"로 세운 요청이 걸려 있으면 정한 것 없이 다시 실행할 수 없다(서버도 거절한다).
  const reviewDecisionWaiting = pending.some((i: Row) => (i.options ?? []).some((o: Row) => o.id === 'another_round' && o.note_required));
  const answered = task?.inbox.filter((i: Row) => i.status !== 'pending') ?? [];
  const open = task && task.status !== 'done' && task.status !== 'cancelled';
  // 실행 중인 작업이면 취소 확인에 무엇이 도는지 보인다(실행 기록이 아직 없으면 단계만).
  const runningNow: Row | null = task?.status === 'running' ? (task.runs.filter((r: Row) => r.status === 'running').at(-1) ?? {}) : null;
  // 작업 하나 세우기 · 이어 가기 · 작업자 바꾸기(web/src/taskPause.ts — 규칙과 거절은 서버 src/core/task-pause.ts).
  const pausedLine = task ? taskPausedLine(task as PauseTaskLike, Date.now()) : null;
  const pauseCtl = task ? pauseControl(task as PauseTaskLike) : null;
  const reassignCtl = task ? reassignControl(task as PauseTaskLike) : null;
  return (
    <Drawer isOpen={Boolean(taskId)} onOpenChange={o => !o && onClose()} label="작업 상세" width={860}>
      <Layout
        header={<DrawerHeader title={task?.title ?? '작업'} subtitle={taskId ?? undefined} onOpenChange={() => onClose()} endContent={task ? <StatusBadge task={task} /> : undefined} hasDivider />}
        content={
          <LayoutContent>
            {detail.error && !task && <Banner status="error" title={detail.error} />}
            {task && (
              <VStack gap={4}>
                <Text type="supporting" color="secondary">
                  {task.status_reason}
                </Text>
                {pausedLine && <Banner status="warning" title={pausedLine} description="이어 가기 전까지 시작하지 않습니다. 작업 폴더 · 브랜치 · 커밋은 그대로입니다." />}
                {task.runs
                  .filter((r: Row) => r.status === 'running')
                  .slice(-1)
                  .map((r: Row) => (
                    <Banner key={r.id} status="info" title={liveLine(r.activity, r.activity_at ?? r.started_at, r.steps)} />
                  ))}
                {quietRunLabel(task as {id: string; status: string}) && <Banner status="warning" title={`${quietRunLabel(task as {id: string; status: string})} — 마지막 활동 뒤 출력 없음`} />}
                {pending.map((item: Row, i: number) => {
                  const heading = inboxCardView(item).heading;
                  return (
                    <Banner key={item.id} status="warning" title={heading} collapsible={{defaultIsOpen: true}}>
                      {/* 내 차례와 같은 짜임: 한 줄 사정(프로젝트 · 작업 · 언제, 더 보기로 작업자 · 검토자 · 상태 · 하는 일) 다음에 문제 · 선택지 단추.
                          채운 단추는 서랍에 하나: 맨 위 확인 요청의 첫 선택지(추천이 있으면 추천 — inboxPrimaryAction). 감독 의견대로 단추는 자세히 안에 있다. */}
                      <VStack gap={3}>
                        <ContextLine item={item} heading={heading} />
                        <InboxBody item={item} onDone={detail.reload} primary={i === 0 ? firstOption(item) : null} />
                      </VStack>
                    </Banner>
                  );
                })}
                {answered.length > 0 && (
                  <Collapsible defaultIsOpen={false} chevronPosition="start" trigger={<Text type="label">{`이 작업에서 답한 확인 요청 ${answered.length}개`}</Text>}>
                    <VStack gap={3}>
                      {answered.map((item: Row) => (
                        <VStack key={item.id} gap={1}>
                          <HStack gap={2} vAlign="center" wrap="wrap">
                            <Time ms={item.resolved_at ?? item.created_at} />
                            <Text weight="semibold" wordBreak="break-word">
                              {inboxCardView(item).heading}
                            </Text>
                          </HStack>
                          <Resolved item={item} />
                        </VStack>
                      ))}
                    </VStack>
                  </Collapsible>
                )}
                <TabList value={tab} onChange={setTab} hasDivider>
                  <Tab value="overview" label="개요" />
                  <Tab value="evidence" label={`증거 ${task.evidence.length}`} />
                  <Tab value="diff" label="변경" />
                  <Tab value="runs" label={`실행 ${task.runs.length}`} />
                  <Tab value="history" label="기록" />
                </TabList>
                {tab === 'overview' && <OverviewTab task={task} reload={detail.reload} />}
                {tab === 'evidence' && <EvidenceTab task={task} />}
                {tab === 'diff' && <DiffTab task={task} />}
                {tab === 'runs' && <RunsTab task={task} />}
                {tab === 'history' && <HistoryTab task={task} />}
              </VStack>
            )}
          </LayoutContent>
        }
        footer={
          task && (open || task.status === 'cancelled') ? (
            <LayoutFooter>
              <HStack gap={2} hAlign="end" wrap="wrap">
                {isPlanned && (
                  <>
                    <Button label="제목 · 메모 고치기" variant="secondary" onClick={() => setConfirm('edit')} />
                    <Button
                      label="완료로 닫기"
                      variant="secondary"
                      isDisabled={decisionWaiting}
                      tooltip={decisionWaiting ? '답을 기다리는 결정이 있습니다. 위 확인 요청에 먼저 답하세요.' : '엔진 밖에서 끝낸 일을 완료로 남깁니다.'}
                      onClick={() => setConfirm('done')}
                    />
                    <Button
                      label="지시서 붙여 대기열로"
                      variant={pending.length ? 'secondary' : 'primary'}
                      isDisabled={decisionWaiting}
                      tooltip={decisionWaiting ? '답을 기다리는 결정이 있습니다. 위 확인 요청에 먼저 답하세요.' : '본문이나 지시문 파일을 붙여 대기열로 넘깁니다.'}
                      onClick={() => setConfirm('ready')}
                    />
                  </>
                )}
                {(task.status === 'needs_user' || (task.status === 'cancelled' && !task.merged_sha && !task.flags?.planned)) && (
                  <Button
                    label="처음부터 다시 실행"
                    isDisabled={reviewDecisionWaiting}
                    tooltip={reviewDecisionWaiting ? '검토자가 정할 일로 표시한 요청이 있습니다. 위 확인 요청에 정한 것을 적어 처리하세요.' : undefined}
                    clickAction={async () => { await api('POST', `/api/tasks/${task.id}/retry`, {}); detail.reload(); }}
                  />
                )}
                {reassignCtl && (
                  <Button
                    label="작업자 바꾸기"
                    variant="secondary"
                    isDisabled={!reassignCtl.allowed}
                    tooltip={reassignCtl.hint ?? '다음 실행부터 새 작업자 · 모델이 맡습니다(앞 대화는 잇지 않고 같은 작업 폴더에서).'}
                    onClick={() => setConfirm('reassign')}
                  />
                )}
                {pauseCtl && (
                  <Button
                    label={pauseCtl.kind === 'resume' ? '이어 가기' : '세우기'}
                    variant="secondary"
                    isDisabled={pauseCtl.disabled !== null}
                    tooltip={pauseCtl.disabled ?? (pauseCtl.kind === 'resume' ? '세운 단계부터 다시 대기열에 섭니다(시도 횟수 · 리뷰 회차는 그대로).' : '이어 가기 전까지 시작하지 않습니다. 작업 폴더는 그대로 둡니다.')}
                    onClick={() => setConfirm(pauseCtl.kind)}
                  />
                )}
                {open && task.project?.kind === 'git' && <Button label="고칠 영역" variant="secondary" tooltip="이 작업이 고칠 파일 · 폴더 글롭. 겹치는 작업과 작업 단계를 같이 돌지 않습니다." onClick={() => setConfirm('touches')} />}
                {open && <Button label="작업 취소" variant="destructive" onClick={() => setConfirm('cancel')} />}
              </HStack>
            </LayoutFooter>
          ) : undefined
        }
      />
      <FormDialog
        title={runningNow ? '실행 중인 작업을 취소할까요?' : '작업을 취소할까요?'}
        subtitle={
          runningNow
            ? `지금 도는 것: ${runningLine(task!, runningNow)}. 취소하면 그때까지의 작업자 실행이 버려지고 작업 폴더와 브랜치를 지웁니다.`
            : '실행 중인 프로세스를 멈추고 작업 폴더와 브랜치를 지웁니다. 기준 브랜치에는 아무것도 반영되지 않습니다.'
        }
        isOpen={confirm === 'cancel'}
        onClose={() => setConfirm(null)}
        submitLabel="취소하기"
        isDestructive
        onSubmit={async () => {
          // 실행 중인 작업은 이 대화상자에서 무엇이 도는지 보고 확인했다는 뜻으로 confirm: true를 보낸다(없으면 서버가 409로 거절한다).
          await api('POST', `/api/tasks/${taskId}/cancel`, {reason, ...(runningNow ? {confirm: true} : {})});
          setReason('');
          detail.reload();
        }}>
        <TextInput label="사유 (선택)" value={reason} onChange={setReason} />
      </FormDialog>
      <FormDialog
        title="완료로 닫을까요?"
        subtitle="엔진 밖에서 끝낸 일을 완료로 남깁니다. 지시서가 없는 작업이라 검증 · 반영은 하지 않습니다."
        isOpen={confirm === 'done'}
        onClose={() => setConfirm(null)}
        submitLabel="완료로 닫기"
        onSubmit={async () => {
          await api('POST', `/api/tasks/${taskId}/done`, {note: result.trim() || undefined});
          setResult('');
          detail.reload();
        }}>
        <TextInput label="결과 메모 (선택)" value={result} onChange={setResult} description="적으면 예정 메모가 이 글로 바뀝니다." />
      </FormDialog>
      {task && pauseCtl && <PauseDialog task={task} kind={pauseCtl.kind} isOpen={confirm === 'pause' || confirm === 'resume'} onClose={() => setConfirm(null)} onDone={detail.reload} />}
      {task && reassignCtl?.allowed && <ReassignDialog key={`${task.profile_id}\n${task.model ?? ''}`} task={task} isOpen={confirm === 'reassign'} onClose={() => setConfirm(null)} onDone={detail.reload} />}
      {task && open && (
        <EditTouchesDialog key={`touches\n${(task.touches ?? []).join(',')}`} task={task} isOpen={confirm === 'touches'} onClose={() => setConfirm(null)} onDone={detail.reload} />
      )}
      {task && isPlanned && (
        <>
          <ReadyDialog task={task} isOpen={confirm === 'ready'} onClose={() => setConfirm(null)} onDone={detail.reload} />
          <EditPlannedDialog key={`${task.title}\n${task.plan_note ?? ''}`} task={task} canAsk={!decisionWaiting} isOpen={confirm === 'edit'} onClose={() => setConfirm(null)} onDone={detail.reload} />
        </>
      )}
    </Drawer>
  );
}

// ───────────────────────── 작업 목록 ─────────────────────────

/** 작업 목록의 보기. 넓은 폭은 SegmentedControl, 좁은 폭은 같은 칸의 고르기(Pick)로 보인다. */
const TASK_VIEWS = [
  {value: 'open', label: '진행 중'},
  {value: 'planned', label: '예정'},
  {value: 'needs_user', label: '확인 필요'},
  {value: 'done', label: '완료'},
  {value: 'all', label: '전체'},
];

/** 작업 화면 위쪽의 큐 멈춤 · 재개 단추. 멈춰 있으면 "큐 재개", 돌고 있으면 "큐 멈춤"(사유 없이 — 사유는 CLI iris queue pause --reason). */
function QueuePauseButton({queue, onChange}: {queue: QueueView | null; onChange: () => void}) {
  const [error, setError] = useState<string | null>(null);
  if (!queue) return null;
  const paused = queuePaused(queue);
  const toggle = async () => {
    setError(null);
    try {
      await api('POST', paused ? '/api/queue/resume' : '/api/queue/pause', paused ? undefined : {});
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Button
      label={paused ? '큐 재개' : '큐 멈춤'}
      variant="secondary"
      clickAction={toggle}
      tooltip={error ?? (paused ? '대기열의 작업이 다시 시작됩니다' : '새 작업 단계를 시작하지 않습니다(돌던 실행은 끝까지 가고, 대화는 그대로)')}
    />
  );
}

/** 목록 줄의 칸 너비(테마 간격의 배수 — 줄마다 같은 자리에 오게). */
const COL_STAGE = 'calc(var(--spacing-12) * 4)';
const COL_WHO = 'calc(var(--spacing-12) * 3.5)';
const COL_ORDER = 'calc(var(--spacing-12) * 5)';
/** 넓은 폭에서 왼쪽(작업 줄) 칸의 최소 너비. 오른쪽 "끝난 것" 칸과 나란히 못 서면 그 칸이 아래로 내려간다. */
const MAIN_MIN = 'calc(var(--spacing-12) * 14)';
const SIDE_WIDTH = 'calc(var(--spacing-12) * 7)';
/** 대기 묶음에서 처음 보이는 줄 수. 나머지는 "나머지 N개 보기"로 편다. */
const WAIT_SHOWN = 10;
/** 오른쪽 "끝난 것"에 보이는 줄 수. 전부는 "완료" 보기에서 본다. */
const DONE_SHOWN = 8;

/** 작업 줄의 제목 · 꼬리표(에이전트 · 내 차례)와 그 아래 흐린 한 줄. */
function TaskTitle({t, line, turn}: {t: Row; line: ReactNode; turn: ReactNode}) {
  // 오래 조용한 실행(서버가 blocker.run.quiet_min으로 잰 값): 표시 + 글 — 색만으로 전하지 않는다.
  const quiet = quietRunLabel(t as {id: string; status: string});
  // 세워 둔 작업: 표시 + "세워 둠 — 누가 · 언제 · 까닭"을 사유 대신 보인다(세운 도는 작업은 대기열로 돌아가 상태만으로는 알 수 없다).
  const paused = taskPausedLine(t as PauseTaskLike, Date.now());
  const shown = paused ?? line;
  return (
    <VStack gap={0.5}>
      <HStack gap={2} vAlign="center" wrap="wrap">
        <Link href={`#/tasks/${t.id}`}>{t.title}</Link>
        {t.status === 'planned' && isAgentCreated(t) && <Badge variant="warning" label="에이전트" />}
        {paused && <Badge variant="warning" label="세워 둠" />}
        {quiet && <Badge variant="warning" label={quiet} />}
        {turn}
      </HStack>
      {shown && (
        <Text type="supporting" color="secondary" maxLines={1}>
          {shown}
        </Text>
      )}
    </VStack>
  );
}

/** 순서 · 묶음 정보가 있는가(앞 작업 · 이어 올림 · 묶음 조각). 진행 중 줄은 있을 때만 그 칸을 보인다. */
const hasOrder = (t: Row) => Boolean(t.chain_info) || (t.after ?? []).length > 0 || Boolean(t.order_text);

/** 지금 도는 실행이 시작된 지 얼마(실행 기록은 상세에만 있어 작업마다 상세를 읽는다 — 도는 작업은 몇 개뿐이다). */
function RunElapsed({t}: {t: Row}) {
  const detail = useData<Row>(`/api/tasks/${t.id}`);
  const since = detail.data ? runStartedAt(t, detail.data.runs, detail.data.events) : null;
  if (since == null) return null;
  return (
    <Tooltip content={`실행 시작 ${fmtClock(since)}`}>
      <Text type="supporting" color="secondary" maxLines={1}>
        {`걸린 시간 ${elapsedText(Date.now() - since)}`}
      </Text>
    </Tooltip>
  );
}

/**
 * 지금 도는 작업 한 줄: 제목 · 지금 하는 일 · 순서와 묶음 | 네 칸 단계 막대 + 단계 이름 | 작업자 · 프로젝트, 걸린 시간과 갱신 시각.
 * 좁은 폭은 세로로 쌓는다.
 */
function RunLine({t, turn, isNarrow, titleOf}: {t: Row; turn: ReactNode; isNarrow: boolean; titleOf: (id: string) => string | null}) {
  const line = t.run_activity ? liveLine(t.run_activity, t.run_activity_at, t.run_steps) : t.status_reason;
  const stage = <StageBar task={t} detail={t.attempt > 1 ? `${t.attempt}회차` : undefined} />;
  const who = <Text type="supporting" color="secondary" maxLines={1}>{[t.profile_name, t.project_name].filter(Boolean).join(' · ')}</Text>;
  const title = (
    <VStack gap={1}>
      <TaskTitle t={t} line={line} turn={turn} />
      {hasOrder(t) && <OrderCell task={t} titleOf={titleOf} />}
    </VStack>
  );
  if (isNarrow)
    return (
      <VStack gap={1}>
        {title}
        <HStack gap={2} vAlign="center" wrap="wrap">
          <StackItem size="fill">{stage}</StackItem>
          <RunElapsed t={t} />
          <Time ms={t.updated_at} />
        </HStack>
        {who}
      </VStack>
    );
  return (
    <HStack gap={3} vAlign="start">
      <StackItem size="fill">{title}</StackItem>
      <VStack width={COL_STAGE}>{stage}</VStack>
      <VStack width={COL_WHO} gap={0.5}>
        {who}
        <RunElapsed t={t} />
        <Time ms={t.updated_at} />
      </VStack>
    </HStack>
  );
}

/**
 * 그 밖의 작업 한 줄(대기 · 확인 필요 · 예정 · 완료 등): 제목 · 사유 | 상태 · 순서 | 프로젝트 · 작업자 · 재시도와 시각.
 * 예정이면 사유 대신 메모, 작업자 · 재시도 대신 만든 이, 갱신 대신 만든 시각(예전 예정 표와 같은 값).
 */
function TaskLine({t, turn, isNarrow, titleOf}: {t: Row; turn: ReactNode; isNarrow: boolean; titleOf: (id: string) => string | null}) {
  const planned = t.status === 'planned';
  // 대기 줄은 한 줄(제목 + 순서 칸의 한 마디)이 기본이다. 한 마디가 있으면 같은 말을 번호로 되풀이하는 사유 글은 순서 칸을 펴면 보인다.
  const queuedShort = t.status === 'queued' && Boolean(queueLine(t, titleOf));
  const line = planned ? plannedSummaryLine(t) : queuedShort ? null : t.status === 'running' && t.run_activity ? liveLine(t.run_activity, t.run_activity_at, t.run_steps) : t.status_reason;
  const meta = planned ? [t.project_name, actorText(t.created_by)] : [t.project_name, t.profile_name, `재시도 ${t.attempt}`];
  const state = (
    <VStack gap={0.5}>
      <HStack gap={2} vAlign="center" wrap="wrap">
        <StatusBadge task={t} />
      </HStack>
      <OrderCell task={t} titleOf={titleOf} />
    </VStack>
  );
  const right = (
    <VStack gap={0.5}>
      <Text type="supporting" color="secondary" maxLines={1}>
        {meta.filter(Boolean).join(' · ')}
      </Text>
      <Time ms={planned ? t.created_at : t.updated_at} />
    </VStack>
  );
  if (isNarrow)
    return (
      <VStack gap={1}>
        <TaskTitle t={t} line={line} turn={turn} />
        {state}
        {right}
      </VStack>
    );
  return (
    <HStack gap={3} vAlign="start">
      <StackItem size="fill">
        <TaskTitle t={t} line={line} turn={turn} />
      </StackItem>
      <VStack width={COL_ORDER}>{state}</VStack>
      <VStack width={COL_WHO}>{right}</VStack>
    </HStack>
  );
}

export function TasksPage({taskId, summary, queue = null, onQueueChange = () => {}}: {taskId: string | null; summary: Row | undefined; queue?: QueueView | null; onQueueChange?: () => void}) {
  const isNarrow = useNarrow();
  const [view, setView] = useState('open');
  const [project, setProject] = useState<string | null>(null);
  const [isNew, setNew] = useState(false);
  const [allWaiting, setAllWaiting] = useState(false);
  const projects = useData<Row[]>('/api/projects');
  const query = `/api/tasks?${view === 'open' ? 'open=1' : view === 'all' ? '' : `status=${view}`}${project ? `&project=${project}` : ''}`;
  const tasks = useData<Row[]>(query);
  // 오른쪽 "끝난 것": 진행 중 보기에서만 따로 읽는다(같은 목록 API의 완료 보기).
  const done = useData<Row[]>(view === 'open' ? `/api/tasks?status=done${project ? `&project=${project}` : ''}` : null);
  // 내 차례: 사용자가 답해야 진행되는 확인 요청. 맨 위 묶음에 모으고, 그 요청이 걸린 작업 줄에 표시를 붙인다(줄을 누르면 작업 상세에서 같은 단추로 답한다).
  // 작업 상세 서랍이 열려 있으면 그 서랍이 채운 단추를 갖는다 — 아래 내 차례 묶음에는 두지 않는다.
  const turn = useTurn(Boolean(taskId));
  const turnBadge = (t: Row) => (turn.taskIds.has(t.id) ? <Badge variant="warning" label="내 차례" /> : null);
  const split = useMemo(() => splitQueueTasks(tasks.data ?? []), [tasks.data]);
  const running = split.active.filter(t => t.status === 'running');
  // 내 차례에 이미 나온 작업은 대기 묶음에서 뺀다(내 차례 줄에 그 작업의 링크와 정하기 단추가 있다).
  const {rows: waiting, inTurn: waitingInTurn} = splitTurnRows(split.active.filter(t => t.status !== 'running'), turn.taskIds);
  // 앞 작업의 제목을 서버가 주지 않았을 때 찾을 곳: 웹이 이미 가진 목록(진행 중 · 끝난 것).
  const titles = useMemo(() => new Map([...(tasks.data ?? []), ...(done.data ?? [])].map(t => [t.id as string, t.title as string])), [tasks.data, done.data]);
  const titleOf = (id: string) => titles.get(id) ?? null;
  const recentDone = useMemo(
    () => [...(done.data ?? [])].sort((x, y) => (y.finished_at ?? y.updated_at) - (x.finished_at ?? x.updated_at)).slice(0, DONE_SHOWN),
    [done.data],
  );
  const loading = !tasks.data;
  const line = (t: Row) => <TaskLine key={t.id} t={t} turn={turnBadge(t)} isNarrow={isNarrow} titleOf={titleOf} />;
  const newButton = <Button label="새 작업" variant="secondary" onClick={() => setNew(true)} />;

  const plannedGroup = (rows: Row[], empty?: ReactNode) => (
    <RowGroup title="예정" count={rows.length} empty={empty} actions={<InfoTip label="예정 설명" content="지시서가 붙기 전의 예정 작업입니다. 엔진은 실행하지 않습니다." />}>
      {rows.map(line)}
    </RowGroup>
  );

  let main: ReactNode;
  if (loading) main = <Text color="secondary">읽는 중…</Text>;
  else if (view === 'planned')
    main = split.planned.length ? plannedGroup(split.planned) : <EmptyState title="예정된 작업이 없습니다" description="새 작업에서 “예정으로 먼저 올리기”를 켜면 지시서 없이 제목만 먼저 올려 둘 수 있습니다." />;
  else if (view === 'open') {
    const shownWaiting = allWaiting ? waiting : waiting.slice(0, WAIT_SHOWN);
    main = (
      <VStack gap={5}>
        {split.active.length === 0 && (
          <EmptyState
            title={split.planned.length ? '지금 실행 중이거나 대기열에 올라간 작업이 없습니다' : '진행 중인 작업이 없습니다'}
            description={split.planned.length ? '아래 예정 작업에 지시서를 붙이면 대기열로 넘어갑니다.' : '작업을 큐에 넣으면 엔진이 대화와 무관하게 끝까지 진행합니다.'}
            actions={split.planned.length ? undefined : newButton}
            isCompact={split.planned.length > 0}
          />
        )}
        {running.length > 0 && (
          <RowGroup title="진행 중" count={running.length}>
            {running.map(t => <RunLine key={t.id} t={t} turn={turnBadge(t)} isNarrow={isNarrow} titleOf={titleOf} />)}
          </RowGroup>
        )}
        {waiting.length > 0 && (
          <VStack gap={2}>
            <RowGroup title="대기" count={waiting.length}>
              {shownWaiting.map(line)}
            </RowGroup>
            {waitingInTurn > 0 && (
              <Text type="supporting" color="secondary">
                {`내 차례에 있는 작업 ${waitingInTurn}개는 위 내 차례에 보입니다.`}
              </Text>
            )}
            {waiting.length > WAIT_SHOWN && (
              <HStack>
                <Button label={allWaiting ? '처음 10개만 보기' : `나머지 ${waiting.length - WAIT_SHOWN}개 보기`} variant="secondary" size="sm" onClick={() => setAllWaiting(v => !v)} />
              </HStack>
            )}
          </VStack>
        )}
        {split.planned.length > 0 && plannedGroup(split.planned)}
      </VStack>
    );
  } else {
    const rows = tasks.data ?? [];
    main = rows.length ? (
      <RowGroup title={TASK_VIEWS.find(o => o.value === view)?.label ?? '작업'} count={rows.length}>
        {rows.map(line)}
      </RowGroup>
    ) : (
      <EmptyState title="작업이 없습니다" description="작업을 큐에 넣으면 엔진이 대화와 무관하게 끝까지 진행합니다." actions={newButton} />
    );
  }

  const side =
    view === 'open' ? (
      <RowGroup
        title="끝난 것"
        count={done.data ? done.data.length : undefined}
        empty={done.data ? '아직 끝난 작업이 없습니다' : '읽는 중…'}
        actions={done.data && done.data.length > DONE_SHOWN ? <Button label="모두 보기" variant="ghost" size="sm" onClick={() => setView('done')} /> : undefined}>
        {recentDone.map(t => (
          <HStack key={t.id} gap={2} vAlign="center">
            <StackItem size="fill">
              <Link href={`#/tasks/${t.id}`}>{t.title}</Link>
            </StackItem>
            <Time ms={t.finished_at ?? t.updated_at} />
          </HStack>
        ))}
      </RowGroup>
    ) : null;

  const counts = summary?.tasks;
  // 계정 한도로 기다리는 작업 요약(서버 summary.account_wait). iris status와 같은 문장이다.
  const wait = summary?.account_wait as {tasks: number; release_at: number | null; probing: boolean} | undefined;
  const waitTitle = wait?.tasks
    ? [`계정 한도로 기다리는 작업 ${wait.tasks}건`, wait.release_at ? `해제 예정 ${new Date(wait.release_at).toLocaleTimeString('ko-KR', {hour: '2-digit', minute: '2-digit', hour12: false})}` : null, wait.probing ? '지금 시험 중' : null].filter(Boolean).join(' · ')
    : null;
  const mainColumn = (
    <VStack gap={5}>
      <MyTurnBlock turn={turn} />
      {waitTitle && <Banner status="warning" title={waitTitle} description={wait?.probing ? '해제 시각이 지나 작업 하나로 시험하고 있습니다. 모델의 첫 응답이 오면 기다리던 작업이 바로 이어집니다.' : '해제 시각이 지나면 작업 하나로 먼저 시험하고, 모델이 응답하면 나머지가 이어집니다.'} />}
      {main}
      <HandledBlock turn={turn} />
    </VStack>
  );
  return (
    <>
      <Page
        title="작업"
        summary={counts ? queueSummaryText(summary!) : '큐에 있는 작업과 진행 상태'}
        error={tasks.error ?? done.error}
        actions={
          <>
            <Pick label="프로젝트" isLabelHidden variant="secondary" options={(projects.data ?? []).map(p => ({value: p.id, label: p.name}))} value={project} onChange={setProject} hasClear placeholder="모든 프로젝트" />
            {isNarrow ? (
              <Pick label="보기" isLabelHidden variant="secondary" options={TASK_VIEWS} value={view} onChange={v => v && setView(v)} />
            ) : (
              <SegmentedControl label="보기" value={view} onChange={setView}>
                {TASK_VIEWS.map(o => (
                  <SegmentedControlItem key={o.value} value={o.value} label={o.label} />
                ))}
              </SegmentedControl>
            )}
            <QueuePauseButton queue={queue} onChange={onQueueChange} />
            {newButton}
          </>
        }>
        {!side ? (
          mainColumn
        ) : isNarrow ? (
          <VStack gap={6}>
            {mainColumn}
            {side}
          </VStack>
        ) : (
          // 넓은 폭: 왼쪽 작업 줄, 오른쪽 끝난 것. 둘이 나란히 못 설 만큼 좁으면(중간 폭) 오른쪽 칸이 아래로 내려간다.
          <HStack gap={8} vAlign="start" wrap="wrap">
            <StackItem size="fill" style={{minWidth: MAIN_MIN, flexBasis: 0}}>
              {mainColumn}
            </StackItem>
            <VStack width={SIDE_WIDTH}>{side}</VStack>
          </HStack>
        )}
      </Page>
      <NewTaskDialog isOpen={isNew} onClose={() => setNew(false)} defaultProject={project} />
      <TaskDrawer key={taskId ?? 'none'} taskId={taskId} onClose={() => go('tasks')} />
    </>
  );
}
