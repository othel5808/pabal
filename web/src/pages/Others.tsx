// 학습 · 일정 · 활동 기록 · 시스템.
import {useState} from 'react';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {CheckboxInput} from '@astryxdesign/core/CheckboxInput';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {InfoTip} from '@astryxdesign/core/InfoTip';
import {Link} from '@astryxdesign/core/Link';
import {MetadataList, MetadataListItem} from '@astryxdesign/core/MetadataList';
import {NumberInput} from '@astryxdesign/core/NumberInput';
import {HStack, VStack} from '@astryxdesign/core/Stack';
import {Switch} from '@astryxdesign/core/Switch';
import {Table, pixel, type TableColumn} from '@astryxdesign/core/Table';
import {Text} from '@astryxdesign/core/Text';
import {TextArea} from '@astryxdesign/core/TextArea';
import {TextInput} from '@astryxdesign/core/TextInput';
import {TimeInput, type ISOTimeString} from '@astryxdesign/core/TimeInput';
import {api, useData, type Row} from '../api';
import {Block, CodeText, FormDialog, Mono, Page, SCOPE, Time, fmtClock, Pick, narrowColumns, useNarrow} from '../ui';
import {parseYoloMin, yoloActive, yoloConfirmText, yoloRemainingText, type YoloInfo} from '../yolo';
import {checkpointSettingsText} from '../chatRollback';
import {WebNotifySettings} from '../components/WebNotify';
import {denyGapNotice, urlBlockText, type DenyInfo} from '../denyRules';
import {failStreakText, lastResultView, nextRunText, onceText, scheduleStateText} from '../scheduleView';

// ───────────────────────── 학습 ─────────────────────────

const LESSON_KIND: Record<string, string> = {rule: '규칙', pitfall: '함정', fact: '사실'};
const VERDICT_KO: Record<string, string> = {helped: '도움 됨', hurt: '해로움', no_effect: '효과 없음', confounded: '판단 불가'};

/** 되풀이는 됐으나 아직 가드 후보가 아닌 교훈의 표시(API 행의 guard_waiting · guard_spread · guard_need). */
const guardWaitingLabel = (l: Row): string => `가드 후보 아님 — ${l.guard_spread}/${l.guard_need}개 작업`;

function LessonDetail({lesson, onClose}: {lesson: Row; onClose: () => void}) {
  const h = useData<Row>(`/api/lessons/${lesson.id}`);
  return (
    <FormDialog title="교훈" subtitle={`${LESSON_KIND[lesson.kind] ?? lesson.kind} · ${SCOPE[lesson.scope] ?? lesson.scope} · ${lesson.revision}판`} isOpen width={720} onClose={onClose} submitLabel="닫기" onSubmit={async () => undefined}>
      <Text weight="semibold">{lesson.text}</Text>
      <MetadataList>
        <MetadataListItem label="적용 조건">{lesson.cue || '-'}</MetadataListItem>
        <MetadataListItem label="근거">{lesson.evidence || <Badge variant="warning" label="근거 없음" />}</MetadataListItem>
        <MetadataListItem label="기대 효과">{lesson.expected || '-'}</MetadataListItem>
        <MetadataListItem label="출처">{lesson.source}</MetadataListItem>
        <MetadataListItem label="적용·판정">{`적용 ${lesson.applied}번 — 도움 ${lesson.helped} · 해로움 ${lesson.hurt} · 효과 없음 ${lesson.no_effect} · 되풀이 ${lesson.recurred}`}</MetadataListItem>
        {lesson.guard_waiting && <MetadataListItem label="가드 후보">{`${guardWaitingLabel(lesson)} — 되풀이는 됐으나 걸친 작업 · 대화가 설정(guard_min_tasks)보다 적어 내 차례에 올리지 않았습니다`}</MetadataListItem>}
      </MetadataList>
      <Block title="판정 기록" hint="교훈이 들어간 실행이 끝난 뒤, 검증·검토 결과와 회고로 남긴 판정입니다.">
        <VStack gap={1}>
          {(h.data?.uses ?? []).filter((u: Row) => u.verdict).map((u: Row) => (
            <Text key={u.id} type="supporting" color="secondary">{`${fmtClock(u.judged_at)} [${VERDICT_KO[u.verdict] ?? u.verdict}] ${u.verdict_reason ?? ''} — ${u.session_title ?? u.session_id}`}</Text>
          ))}
          {!(h.data?.uses ?? []).some((u: Row) => u.verdict) && <Text type="supporting" color="secondary">아직 판정이 없습니다.</Text>}
        </VStack>
      </Block>
      <Block title="변경 기록">
        <VStack gap={1}>
          {(h.data?.changes ?? []).map((c: Row) => (
            <Text key={c.id} type="supporting" color="secondary">{`${fmtClock(c.ts)} ${c.actor} ${c.action}: ${c.reason}`}</Text>
          ))}
        </VStack>
      </Block>
    </FormDialog>
  );
}

/** 제목 옆 한 줄 요약: 교훈 수 · 승인 대기 · 꺼진 수. */
function lessonsSummary(rows: Row[] | null | undefined): string | undefined {
  if (!rows) return undefined;
  const proposed = rows.filter(l => l.status === 'proposed').length;
  const retired = rows.filter(l => l.status === 'retired').length;
  return [`교훈 ${rows.length}`, proposed ? `승인 대기 ${proposed}` : '', retired ? `꺼짐 ${retired}` : ''].filter(Boolean).join(' · ');
}

export function LessonsPage() {
  const lessons = useData<Row[]>('/api/lessons');
  const profiles = useData<Row[]>('/api/profiles');
  const projects = useData<Row[]>('/api/projects');
  const [isNew, setNew] = useState(false);
  const [scope, setScope] = useState<string | null>('global');
  const [kind, setKind] = useState<string | null>('rule');
  const [profile, setProfile] = useState<string | null>(null);
  const [project, setProject] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [expected, setExpected] = useState('');
  const [showRetired, setShowRetired] = useState(false);
  const [detail, setDetail] = useState<Row | null>(null);
  const needProfile = scope === 'profile' || scope === 'project_profile';
  const needProject = scope === 'project' || scope === 'project_profile';
  const set = async (l: Row, status: string) => { await api('PATCH', `/api/lessons/${l.id}`, {status}); lessons.reload(); };
  const isNarrow = useNarrow();
  const badges = (l: Row) => (
    <HStack gap={1} vAlign="center" wrap="wrap">
      <Badge variant={l.kind === 'pitfall' ? 'warning' : 'neutral'} label={LESSON_KIND[l.kind] ?? l.kind} />
      <Badge variant="neutral" label={SCOPE[l.scope] ?? l.scope} />
      {l.status === 'proposed' && <Badge variant="warning" label="승인 대기" />}
      {l.status === 'retired' && <Badge variant="neutral" label="꺼짐" />}
    </HStack>
  );
  const content = (l: Row) => (
    <VStack gap={0.5}>
      <Text>{l.text}</Text>
      <Text type="supporting" color="secondary" maxLines={2}>{`${[l.project_name, l.profile_name].filter(Boolean).join(' × ') || '모든 작업'} · 근거: ${l.evidence || '없음'}`}</Text>
    </VStack>
  );

  const columns: TableColumn<Row>[] = [
    {key: 'scope', header: '종류·범위', width: pixel(170), renderCell: badges},
    {key: 'text', header: '내용', renderCell: content},
    {key: 'applied', header: '적용', width: pixel(70), align: 'end'},
    {key: 'helped', header: '판정', width: pixel(190), renderCell: l => (
      <HStack gap={1} wrap="wrap">
        {l.helped > 0 && <Badge variant="success" label={`도움 ${l.helped}`} />}
        {l.hurt > 0 && <Badge variant="error" label={`해로움 ${l.hurt}`} />}
        {l.no_effect > 0 && <Badge variant="warning" label={`효과 없음 ${l.no_effect}`} />}
        {l.guard_waiting && <Badge variant="neutral" label={guardWaitingLabel(l)} />}
        {!l.helped && !l.hurt && !l.no_effect && <Text type="supporting" color="secondary">아직 없음</Text>}
      </HStack>
    )},
    {key: 'created_at', header: '추가', width: pixel(100), renderCell: l => <Time ms={l.created_at} />},
    {key: 'id', header: '', width: pixel(190), align: 'end', renderCell: l => (
      <HStack gap={1} hAlign="end" wrap={isNarrow ? 'wrap' : undefined}>
        <Button size="sm" variant="ghost" label="자세히" onClick={() => setDetail(l)} />
        {l.status === 'proposed' && <Button size="sm" variant="secondary" label="승인" clickAction={() => set(l, 'active')} />}
        {l.status === 'active' && <Button size="sm" variant="ghost" label="끄기" tooltip="프롬프트에서 뺍니다. 기록은 남습니다" clickAction={() => set(l, 'retired')} />}
        {l.status === 'retired' && <Button size="sm" variant="ghost" label="다시 켜기" clickAction={() => set(l, 'active')} />}
        {l.status !== 'active' && <Button size="sm" variant="ghost" label="삭제" clickAction={async () => { await api('DELETE', `/api/lessons/${l.id}`); lessons.reload(); }} />}
      </HStack>
    )},
  ];
  // 좁은 폭: 종류·범위 배지를 내용 칸 위에 붙이고, 적용 · 판정 · 추가 칸은 ‘자세히’에서 본다. 동작 단추는 좁은 칸에서 줄바꿈한다.
  const shown = narrowColumns(columns, isNarrow, {
    text: {renderCell: l => <VStack gap={1}>{badges(l)}{content(l)}</VStack>},
    id: {width: pixel(120)},
  });
  const rows = (lessons.data ?? []).filter(l => showRetired || l.status !== 'retired');
  return (
    <Page
      title="학습"
      summary={lessonsSummary(lessons.data)}
      description="실행 프롬프트에 붙는 교훈입니다. 교훈마다 근거와 기대 효과를 두고, 적용된 실행이 끝나면 판정을 쌓습니다. 해로우면 되돌리기를, 되풀이되면 검증 명령으로 올리기를 작업 화면의 “내 차례”에 제안합니다."
      error={lessons.error}
      actions={<><CheckboxInput label="꺼진 것도 보기" value={showRetired} onChange={setShowRetired} /><Button label="교훈 추가" variant="primary" onClick={() => setNew(true)} /></>}>
      <Table data={rows} columns={shown} idKey="id" verticalAlign="top" emptyState={<EmptyState title="교훈이 없습니다" description="검증 실패·검토 지적·사용자의 교정이 있었던 실행이 끝나면 회고에서 생깁니다. 직접 추가할 수도 있습니다." />} />
      {detail && <LessonDetail key={detail.id} lesson={detail} onClose={() => setDetail(null)} />}
      <FormDialog
        title="교훈 추가"
        isOpen={isNew}
        onClose={() => setNew(false)}
        onSubmit={async () => {
          await api('POST', '/api/lessons', {scope, kind, profile: needProfile ? profile : null, project: needProject ? project : null, text, expected, evidence: '사용자가 직접 정함'});
          setText('');
          setExpected('');
          lessons.reload();
        }}>
        <HStack gap={3}>
          <Pick label="종류" options={Object.entries(LESSON_KIND).map(([value, label]) => ({value, label}))} value={kind} onChange={setKind} />
          <Pick label="범위" options={Object.entries(SCOPE).map(([value, label]) => ({value, label}))} value={scope} onChange={setScope} />
        </HStack>
        {needProfile && <Pick label="프로필" options={(profiles.data ?? []).map(p => ({value: p.id, label: p.name}))} value={profile} onChange={setProfile} />}
        {needProject && <Pick label="프로젝트" options={(projects.data ?? []).map(p => ({value: p.id, label: p.name}))} value={project} onChange={setProject} />}
        <TextArea label="내용" value={text} onChange={setText} isRequired placeholder="예: 테스트를 고쳐서 통과시키지 않는다. 실패하면 구현을 고친다." />
        <TextInput label="기대 효과" isOptional value={expected} onChange={setExpected} description="이 교훈이 있으면 무엇이 달라져야 하는지. 나중에 판정할 때의 기준이 됩니다." placeholder="예: 테스트 파일을 바꾸는 변경이 나오지 않는다" />
      </FormDialog>
    </Page>
  );
}

// ───────────────────────── 예약 실행 ─────────────────────────

export function SchedulesPage() {
  const schedules = useData<Row[]>('/api/schedules');
  const projects = useData<Row[]>('/api/projects');
  const [isNew, setNew] = useState(false);
  const [name, setName] = useState('');
  const [project, setProject] = useState<string | null>(null);
  const [cron, setCron] = useState('0 3 * * *');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [runError, setRunError] = useState<string | null>(null);
  const isNarrow = useNarrow();
  // 지금 실행: 다음 실행 시각 · 켜짐은 그대로, 꺼진 예약도 된다(서버 runScheduleNow). 실패하면 위 띠에 오류를 보인다.
  const runNow = async (s: Row) => {
    setRunError(null);
    try {
      await api('POST', `/api/schedules/${s.id}/run`, {}); // 몸통 없는 POST는 서버가 bad_content_type으로 거절한다
    } catch (e) {
      setRunError(`${s.name} 지금 실행 실패: ${(e as Error).message}`);
    }
    schedules.reload();
  };
  const lastResult = (s: Row) => {
    const v = lastResultView(s);
    return v.variant ? <Badge variant={v.variant} label={v.label} /> : <Text type="supporting" color="secondary">{v.label}</Text>;
  };
  const nameCell = (s: Row) => (
    <VStack gap={0.5}>
      <HStack gap={1} vAlign="center" wrap="wrap">
        <Text weight="semibold">{s.name}</Text>
        {onceText(s) && <Badge variant="neutral" label={onceText(s)!} />}
      </HStack>
      <Text type="supporting" color="secondary">
        만드는 작업: {s.title}
      </Text>
    </VStack>
  );
  const enabledCell = (s: Row) => (
    <HStack gap={1} vAlign="center" wrap="wrap">
      <Switch label={`${s.name} 켜기`} isLabelHidden value={Boolean(s.enabled)} changeAction={async on => { await api('PATCH', `/api/schedules/${s.id}`, {enabled: on}); schedules.reload(); }} />
      <Text type="supporting" color={s.enabled ? undefined : 'secondary'}>{scheduleStateText(s)}</Text>
    </HStack>
  );

  const columns: TableColumn<Row>[] = [
    {key: 'name', header: '예약', renderCell: nameCell},
    {key: 'project_name', header: '프로젝트', width: pixel(140)},
    {key: 'cron', header: '주기', width: pixel(130), renderCell: s => (s.cron ? <Mono>{s.cron}</Mono> : <Text color="secondary">-</Text>)},
    {key: 'last_result', header: '마지막 결과', width: pixel(110), renderCell: lastResult},
    {key: 'fail_streak', header: '연속 실패', width: pixel(90), align: 'end', renderCell: s => <Text>{failStreakText(s)}</Text>},
    {key: 'next_run_at', header: '다음 실행', width: pixel(150), renderCell: s => <Text color={s.next_run_at ? undefined : 'secondary'}>{nextRunText(s, fmtClock)}</Text>},
    {key: 'last_run_at', header: '마지막 실행', width: pixel(120), renderCell: s => <Time ms={s.last_run_at} />},
    {key: 'enabled', header: '켜짐', width: pixel(130), renderCell: enabledCell},
    {key: 'id', header: '', width: pixel(170), align: 'end', renderCell: s => (
      <HStack gap={1} hAlign="end" wrap={isNarrow ? 'wrap' : undefined}>
        <Button size="sm" variant="secondary" label="지금 실행" tooltip="이 예약의 내용으로 작업 하나를 지금 만듭니다. 다음 실행 시각은 그대로입니다" clickAction={() => runNow(s)} />
        <Button size="sm" variant="ghost" label="삭제" clickAction={async () => { await api('DELETE', `/api/schedules/${s.id}`); schedules.reload(); }} />
      </HStack>
    )},
  ];
  // 좁은 폭: 예약 칸 아래에 마지막 결과 · 연속 실패 · 다음 실행을 한 줄로 붙이고, 켜짐과 동작 단추만 따로 남긴다.
  const shown = narrowColumns(columns, isNarrow, {
    name: {renderCell: s => (
      <VStack gap={1}>
        {nameCell(s)}
        <HStack gap={1} vAlign="center" wrap="wrap">
          {lastResult(s)}
          <Text type="supporting" color="secondary">{`연속 실패 ${failStreakText(s)} · 다음 ${nextRunText(s, fmtClock)}`}</Text>
        </HStack>
      </VStack>
    )},
    enabled: {width: pixel(110)},
    id: {width: pixel(110)},
  });
  return (
    <Page
      title="예약 실행"
      summary={schedules.data ? `예약 ${schedules.data.length} · 켜짐 ${schedules.data.filter(x => x.enabled).length}` : undefined}
      description="정해진 시각에 작업을 큐에 넣습니다(캘린더 일정은 “일정” 화면). 실행·검증·반영은 다른 작업과 똑같이 엔진이 맡습니다. 같은 회차는 한 번만 만들고, 꺼져 있던 동안 밀린 회차는 몰아서 만들지 않습니다. 만든 작업이 잇달아 실패하면(설정 schedule_fail_stop번, 기본 3) 예약을 자동으로 멈추고 확인 요청을 올립니다. 고치기 · 한 번만 예약은 터미널(iris schedule set · add --once/--at)에서 합니다."
      error={schedules.error}
      actions={<Button label="예약 추가" variant="primary" onClick={() => setNew(true)} />}>
      {runError && <Banner status="error" title={runError} isDismissable onDismiss={() => setRunError(null)} />}
      <Table data={schedules.data ?? []} columns={shown} idKey="id" verticalAlign="top" emptyState={<EmptyState title="예약 실행이 없습니다" description="반복해서 돌릴 작업이 있으면 추가하세요." />} />
      <FormDialog
        title="예약 추가"
        isOpen={isNew}
        onClose={() => setNew(false)}
        onSubmit={async () => {
          await api('POST', '/api/schedules', {name, project: project ?? '', cron, title, body});
          setName('');
          setTitle('');
          setBody('');
          schedules.reload();
        }}>
        <TextInput label="예약 이름" value={name} onChange={setName} isRequired placeholder="예: 야간 의존성 점검" />
        <Pick label="프로젝트" options={(projects.data ?? []).map(p => ({value: p.id, label: p.name}))} value={project} onChange={setProject} />
        <TextInput label="주기" value={cron} onChange={setCron} isRequired description='cron 5칸 "분 시 일 월 요일"(이 컴퓨터 시각) 또는 "@every 30m" / "@every 2h" / "@every 1d"' />
        <TextInput label="만들 작업의 제목" value={title} onChange={setTitle} isRequired />
        <TextArea label="작업 요청 내용" isOptional value={body} onChange={setBody} />
      </FormDialog>
    </Page>
  );
}

// ───────────────────────── 활동 기록 ─────────────────────────

export function EventsPage() {
  const events = useData<Row[]>('/api/events?limit=300');
  const columns: TableColumn<Row>[] = [
    {key: 'ts', header: '시각', width: pixel(130), renderCell: e => <Text type="supporting">{fmtClock(e.ts)}</Text>},
    {key: 'actor', header: '누가', width: pixel(150), renderCell: e => <CodeText text={String(e.actor ?? '')} />},
    {key: 'type', header: '종류', width: pixel(150), renderCell: e => <Text type="supporting" color="secondary">{e.type}</Text>},
    {key: 'message', header: '무엇을 · 왜'},
    {key: 'task_id', header: '작업', width: pixel(120), renderCell: e => (e.task_id ? <Link href={`#/tasks/${e.task_id}`}>{e.task_id}</Link> : null)},
  ];
  return (
    <Page
      title="활동 기록"
      summary={events.data ? `최근 ${events.data.length}건` : undefined}
      description="모든 상태 변경과 설정 변경이 누가·무엇을·왜와 함께 남습니다. 지워지지 않고 추가만 됩니다."
      error={events.error}>
      <Table data={events.data ?? []} columns={columns} idKey="id" density="compact" verticalAlign="top" emptyState={<EmptyState title="아직 기록이 없습니다" isCompact />} />
    </Page>
  );
}

// ───────────────────────── 시스템 ─────────────────────────

/**
 * 11단계 활용(아침 요약 · 일정 충돌 알림 · 메일에서 할 일 제안)의 설정. 바꾼 칸만 저장한다.
 * 에이전트 기능(다듬기 · 판단)은 도우미 프로필(native 실행기)이 있어야 돌고, 없으면 규칙으로 대신한다.
 */
function PlannerSettings({settings, reload}: {settings: Row; reload: () => void}) {
  const profiles = useData<Row[]>('/api/profiles');
  const [patch, setPatch] = useState<Row>({});
  const [error, setError] = useState<string | null>(null);
  const v = (k: string) => (k in patch ? patch[k] : settings[k]);
  const set = (k: string, x: unknown) => setPatch(p => ({...p, [k]: x}));
  const natives = (profiles.data ?? []).filter(p => p.runner === 'native');
  const save = async () => {
    setError(null);
    try {
      await api('PATCH', '/api/settings', patch);
      setPatch({});
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Block
      title="오늘 요약 · 일정 겹침 · 메일에서 할 일"
      hint="모두 작업 화면의 알림으로 옵니다."
      actions={<InfoTip label="알림이 오는 곳" content="모두 작업 화면의 알림(답이 필요 없는 종류, “내 차례” 아래 접힌 칸)으로 오고, 이 컴퓨터의 알림 · Discord는 위 알림 설정을 그대로 따릅니다." />}>
      <VStack gap={3}>
        {error && <Banner status="error" title={error} isDismissable onDismiss={() => setError(null)} />}
        <Switch label="아침 요약" description="정한 시각에 오늘의 일정 · 오늘과 지난 기한의 할 일 · 지난 요약 뒤에 온 안 읽은 메일(보낸이 · 제목만)을 한 번 알립니다. 같은 날 두 번 가지 않습니다." value={Boolean(v('morning_brief'))} onChange={x => set('morning_brief', x)} />
        <HStack gap={3} wrap="wrap">
          <TimeInput label="보낼 시각" value={v('morning_brief_time') as ISOTimeString} onChange={x => set('morning_brief_time', x)} hourFormat="24h" description="이 컴퓨터의 지역 시간입니다." />
          <TimeInput label="늦으면 보내지 않는 시각" value={v('morning_brief_until') as ISOTimeString} onChange={x => set('morning_brief_until', x)} hourFormat="24h" description="서버가 그 시각에 꺼져 있었으면 켜진 뒤 이 시각 전까지만 보냅니다." />
        </HStack>
        <Switch label="도우미가 한 문단으로 다듬기" description="메일은 보낸이 · 제목만 넘기고 본문은 넘기지 않습니다. 실패하면 목록 그대로 보냅니다." value={Boolean(v('morning_brief_agent'))} onChange={x => set('morning_brief_agent', x)} />
        <Switch label="일정 충돌 알림" description="동기화 뒤 앞으로 7일 안에 새로 겹치는 일정(종일 · 취소 · 내가 거절한 일정 제외)을 한 번 알리고, 일정 화면에 표시합니다." value={Boolean(v('calendar_conflicts'))} onChange={x => set('calendar_conflicts', x)} />
        <Switch label="메일에서 할 일 제안" description="새 메일 중 요청 · 기한이 있는 것에 “할 일로” 제안을 붙입니다(규칙). 자동으로 할 일을 만들지 않습니다." value={Boolean(v('mail_todo_suggest'))} onChange={x => set('mail_todo_suggest', x)} />
        <Switch label="도우미가 제안을 판단" description="규칙 대신 도우미가 봅니다. 그 실행에는 할 일 제안 도구 하나만 주고, 메일 본문은 자료로 감싸 넘깁니다." value={Boolean(v('mail_todo_agent'))} onChange={x => set('mail_todo_agent', x)} />
        <Pick
          label="도우미 프로필"
          hasClear
          placeholder="없음 — 에이전트 기능은 규칙으로 대신"
          description="다듬기 · 판단을 돌릴 프로필(native 실행기만)."
          options={natives.map(p => ({value: p.id, label: `${p.name}${p.model ? ` · ${p.model}` : ''}`}))}
          value={(v('assistant_profile') as string | null) ?? null}
          onChange={x => set('assistant_profile', x)}
        />
        <HStack>
          <Button label="저장" variant="secondary" isDisabled={!Object.keys(patch).length} clickAction={save} />
        </HStack>
      </VStack>
    </Block>
  );
}

/**
 * 대화 되돌리기 스냅숏 스위치(settings.checkpoints — 사용자만 바꾼다, 서버 src/core/settings.ts). 바꾸면 바로 저장한다.
 * 설명 · 한도 글은 ../chatRollback.ts checkpointSettingsText. 한도 값은 터미널(iris settings --checkpoint-*)에서 바꾼다.
 */
function CheckpointSettings({settings, reload}: {settings: Row; reload: () => void}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toggle = async (on: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await api('PATCH', '/api/settings', {checkpoints: on});
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <Block
      title="대화 되돌리기 스냅숏"
      hint="대화 에이전트가 작업 폴더를 바꾸기 직전에 스냅숏을 남깁니다."
      actions={<InfoTip label="대화 되돌리기 스냅숏 설명" content={checkpointSettingsText(settings)} />}>
      <VStack gap={3}>
        {error && <Banner status="error" title={error} isDismissable onDismiss={() => setError(null)} />}
        <Switch
          label="대화 되돌리기 스냅숏"
          description={settings.checkpoints ? '켜짐 — 모든 대화가 작업 폴더를 바꾸기 전에 남깁니다.' : '꺼짐 — 대화 YOLO가 켜진 대화만 남깁니다.'}
          value={Boolean(settings.checkpoints)}
          isDisabled={busy}
          onChange={x => void toggle(x)}
        />
      </VStack>
    </Block>
  );
}

/**
 * yolo 모드 스위치(src/core/yolo.ts — 켜고 끄는 처리자는 웹의 사용자). 켤 때는 확인 대화상자를 한 번 거치고, 끌 때는 바로 끈다.
 * 바꾼 뒤 reload로 /api/state를 다시 읽어 모든 화면 위쪽의 표시가 따라오게 한다.
 */
function YoloSettings({reload}: {reload: () => void}) {
  const info = useData<YoloInfo>('/api/yolo');
  const [min, setMin] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const y = info.data;
  const on = yoloActive(y, Date.now());
  const send = async (body: Row) => {
    setBusy(true);
    setError(null);
    try {
      await api('POST', '/api/yolo', body);
      info.reload();
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
    setConfirming(false);
  };
  const parsed = parseYoloMin(min);
  const askOn = () => {
    if ('error' in parsed) return setError(parsed.error);
    setError(null);
    setConfirming(true);
  };
  return (
    <Block
      title="YOLO 모드"
      hint="켜 두는 동안 작업에 묶인 사용자 몫 요청을 에이전트 · 감독이 사용자 말 없이 처리합니다."
      actions={<InfoTip label="YOLO 모드 설명" content="켜 두는 동안 작업에 묶인 사용자 몫 요청(예정 작업의 결정 · 검토자가 세운 정할 일 · 보호 경로 승인 · 설정으로 사용자 몫에 둔 큐 종류)을 에이전트 · 감독이 사용자 말 없이 처리합니다. 기록에는 “(yolo)”로 남고 사용자 결정으로 싣지 않습니다. 밖으로 나가는 것(메일 · 일정 쓰기) · 직접 로그인해야 하는 것 · 대화에서 나온 요청은 켜져 있어도 그대로 묻습니다. 검증 · 검토 · 보호 경로 감지는 그대로 돕니다. 끄는 순간 대기 중인 사용자 몫 요청은 다시 사용자만 처리합니다." />}>
      <VStack gap={3}>
        {error && <Banner status="error" title={error} isDismissable onDismiss={() => setError(null)} />}
        {!y ? (
          <Text color="secondary">{info.error ?? '읽는 중…'}</Text>
        ) : (
          <>
            <HStack gap={2} vAlign="center" wrap="wrap">
              <Badge variant={on ? 'error' : 'neutral'} label={on ? 'YOLO 켜짐' : '꺼짐'} />
              {on && <Text type="supporting" color="secondary">{`${yoloRemainingText(y.until, Date.now())}${y.since ? ` · ${fmtClock(Date.parse(y.since))} 켬` : ''}`}</Text>}
            </HStack>
            <Switch
              label="YOLO 모드"
              description={on ? '끄면 바로 꺼집니다.' : '켜기 전에 무엇이 풀리는지 한 번 더 보여 줍니다.'}
              value={on}
              isDisabled={busy}
              onChange={x => (x ? askOn() : void send({on: false}))}
            />
            <NumberInput
              label={on ? '다시 켤 때 꺼질 시간(분)' : '꺼질 시간(분)'}
              isOptional
              hasClear
              isIntegerOnly
              min={1}
              value={min}
              onChange={setMin}
              placeholder="비우면 끌 때까지"
              description={on ? '켜진 채로 시간을 새로 정하려면 적고 “시간 새로 정하기”를 누르세요.' : '적으면 그만큼 뒤 스스로 꺼집니다. 비우면 끌 때까지 켜져 있습니다.'}
            />
            {on && (
              <HStack>
                <Button label="시간 새로 정하기" variant="secondary" isDisabled={busy} clickAction={askOn} />
              </HStack>
            )}
          </>
        )}
      </VStack>
      {y && confirming && !('error' in parsed) && (
        <AlertDialog
          isOpen
          onOpenChange={open => !open && !busy && setConfirming(false)}
          title={on ? 'YOLO 시간을 새로 정할까요?' : 'YOLO 모드를 켤까요?'}
          description={yoloConfirmText(y, parsed.min)}
          actionLabel="켜기"
          actionVariant="primary"
          cancelLabel="취소"
          isActionLoading={busy}
          onAction={() => send({on: true, min: parsed.min})}
        />
      )}
    </Block>
  );
}

/**
 * 무조건 막는 규칙(src/core/deny-rules.ts · url-guard.ts — 바꾸는 처리자는 웹의 사용자). 명령 규칙 · 차단 사이트 목록과 더하기 · 빼기,
 * 사설망 · 루프백 막기 스위치. 바꾸면 서버가 바뀐 뒤 전체를 돌려주므로 그 값으로 다시 그린다. 글은 ../denyRules.ts.
 */
function DenySettings() {
  const info = useData<DenyInfo>('/api/deny');
  const [pattern, setPattern] = useState('');
  const [site, setSite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const d = info.data;
  const send = async (method: string, path: string, body?: Row): Promise<boolean> => {
    setBusy(true);
    setError(null);
    let ok = false;
    try {
      await api(method, path, body);
      info.reload();
      ok = true;
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
    return ok;
  };
  const gap = denyGapNotice(d);
  return (
    <Block
      title="막는 규칙"
      hint="승인 방식 · YOLO · 큐 작업과 상관없이 실행하지 않게 못 박아 두는 규칙입니다."
      actions={<InfoTip label="막는 규칙 설명" content="승인 방식 · YOLO · 큐 작업과 상관없이 실행하지 않게 못 박아 두는 규칙입니다. 걸린 호출은 대화에 “막는 규칙 n번”으로 보이고 활동 기록에 남습니다. 에이전트는 이 규칙을 바꿀 수 없습니다 — 여기와 터미널(iris deny)에서 사용자만 바꿉니다." />}>
      <VStack gap={4}>
        {error && <Banner status="error" title={error} isDismissable onDismiss={() => setError(null)} />}
        {!d ? (
          <Text color="secondary">{info.error ?? '읽는 중…'}</Text>
        ) : (
          <>
            <VStack gap={2}>
              <HStack gap={1} vAlign="center">
                <Text weight="semibold">명령 규칙</Text>
                <InfoTip label="명령 규칙 설명" content="셸 명령이 글롭 패턴(* 아무 글자, ? 한 글자)에 맞으면 거부합니다. 명령 전체와, && ; | 등으로 이어 쓴 조각마다 맞춥니다. 글자 모양으로 보는 장치라 변수로 만든 이름 · 스크립트 파일 · 다른 언어로 돌린 명령은 막지 못합니다." />
              </HStack>
              <Text type="supporting" color="secondary">
                셸 명령이 글롭 패턴(* 아무 글자, ? 한 글자)에 맞으면 거부합니다.
              </Text>
              {d.rules.length ? (
                d.rules.map(r => (
                  <HStack key={`${r.n}:${r.pattern}`} gap={2} vAlign="center" wrap="wrap">
                    <Badge variant="neutral" label={`${r.n}번`} />
                    <CodeText text={r.pattern} />
                    <Button size="sm" variant="secondary" label="빼기" isDisabled={busy} clickAction={() => void send('DELETE', `/api/deny/rules/${r.n}`)} />
                  </HStack>
                ))
              ) : (
                <Text type="supporting" color="secondary">명령 규칙 없음</Text>
              )}
              <HStack gap={2} vAlign="end" wrap="wrap">
                <TextInput label="더할 패턴" value={pattern} onChange={setPattern} placeholder="예: rm -rf *" />
                <Button label="더하기" variant="secondary" isDisabled={busy || !pattern.trim()} clickAction={async () => { if (await send('POST', '/api/deny/rules', {pattern})) setPattern(''); }} />
              </HStack>
              {gap && <Banner status="warning" title={gap} />}
            </VStack>
            <VStack gap={2}>
              <Text weight="semibold">차단 사이트</Text>
              <Text type="supporting" color="secondary">적은 도메인과 그 하위 도메인으로는 대화 도구(web_fetch 등)가 접속하지 않습니다. 주소째 적어도 도메인만 남깁니다.</Text>
              {d.sites.length ? (
                d.sites.map(x => (
                  <HStack key={`${x.n}:${x.site}`} gap={2} vAlign="center" wrap="wrap">
                    <Badge variant="neutral" label={`${x.n}번`} />
                    <Mono>{x.site}</Mono>
                    <Button size="sm" variant="secondary" label="빼기" isDisabled={busy} clickAction={() => void send('DELETE', `/api/deny/sites/${x.n}`)} />
                  </HStack>
                ))
              ) : (
                <Text type="supporting" color="secondary">차단 사이트 없음</Text>
              )}
              <HStack gap={2} vAlign="end" wrap="wrap">
                <TextInput label="더할 도메인" value={site} onChange={setSite} placeholder="예: example.com" />
                <Button label="더하기" variant="secondary" isDisabled={busy || !site.trim()} clickAction={async () => { if (await send('POST', '/api/deny/sites', {site})) setSite(''); }} />
              </HStack>
            </VStack>
            <Switch
              label="사설망 · 루프백 주소 막기"
              description={urlBlockText(d.block_private)}
              value={d.block_private}
              isDisabled={busy}
              onChange={x => void send('POST', '/api/deny/private', {block: x})}
            />
          </>
        )}
      </VStack>
    </Block>
  );
}

export function SystemPage({state, reload}: {state: Row | undefined; reload: () => void}) {
  const [parallel, setParallel] = useState<number | null>(null);
  const [wait, setWait] = useState<number | null>(null);
  const [learning, setLearning] = useState<string | null>(null);
  const [search, setSearch] = useState<string | null>(null);
  const [searxng, setSearxng] = useState<string | null>(null);
  const [notify, setNotify] = useState<string | null>(null);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [stale, setStale] = useState<number | null>(null);
  const [quietRun, setQuietRun] = useState<number | null>(null);
  const [quietRepeat, setQuietRepeat] = useState<number | null>(null);
  const [verifyParallel, setVerifyParallel] = useState<number | null>(null);
  const [repoParallel, setRepoParallel] = useState<number | null>(null);
  const [verifyRetry, setVerifyRetry] = useState<number | null>(null);
  const [reviewRetries, setReviewRetries] = useState<number | null>(null);
  const [timeoutAskAt, setTimeoutAskAt] = useState<number | null>(null);
  const media = useData<Row>('/api/media');
  if (!state) return <Page title="시스템">{null}</Page>;
  const engine = state.engine;
  const p = parallel ?? state.settings.max_parallel;
  const w = wait ?? state.settings.limit_wait_min;
  const lm = learning ?? state.settings.learning;
  const sm = search ?? state.settings.search;
  const sx = searxng ?? state.settings.searxng_url ?? '';
  const nm = notify ?? state.settings.os_notify;
  const mu = mediaUrl ?? state.settings.media_url ?? '';
  const st = stale ?? state.settings.stale_inbox_min ?? 30;
  // 오래 조용한 실행 경고(src/core/quiet-run.ts). 기본값은 서버 DEFAULTS와 같다.
  const qrSaved = state.settings.quiet_run_min ?? 20;
  const qpSaved = state.settings.quiet_run_repeat_min ?? 60;
  const qr = quietRun ?? qrSaved;
  const qp = quietRepeat ?? qpSaved;
  // 기본값은 서버(src/core/settings.ts DEFAULTS)와 같다 — 그 칸을 모르는 옛 서버의 응답에서도 칸이 비지 않게.
  const vpSaved = state.settings.verify_parallel ?? 1;
  const rpSaved = state.settings.repo_parallel ?? 0;
  const vrSaved = state.settings.verify_retry_max ?? 1;
  const rrSaved = state.settings.review_parse_retries ?? 1;
  const taSaved = state.settings.verify_timeout_ask_at ?? 2;
  const vp = verifyParallel ?? vpSaved;
  const rp = repoParallel ?? rpSaved;
  const vr = verifyRetry ?? vrSaved;
  const rr = reviewRetries ?? rrSaved;
  const ta = timeoutAskAt ?? taSaved;
  const dirty = p !== state.settings.max_parallel || w !== state.settings.limit_wait_min || lm !== state.settings.learning || sm !== state.settings.search || sx !== (state.settings.searxng_url ?? '') || nm !== state.settings.os_notify || mu !== (state.settings.media_url ?? '') || st !== (state.settings.stale_inbox_min ?? 30) || vp !== vpSaved || rp !== rpSaved || vr !== vrSaved || rr !== rrSaved || ta !== taSaved || qr !== qrSaved || qp !== qpSaved;
  return (
    <Page
      title="시스템"
      summary={engine.running ? `엔진 실행 중 · 돌리는 작업 ${engine.active?.length ?? 0}` : '엔진 꺼짐'}
      description="지금 실제로 돌고 있는 것이 무엇인지 보여 줍니다."
      width={860}>
      <Block title="실행 중인 버전">
        <MetadataList>
          <MetadataListItem label="웹 서버 버전">
            <Mono>{state.version}</Mono>
          </MetadataListItem>
          <MetadataListItem label="엔진">
            {engine.running ? (
              <HStack gap={2} vAlign="center">
                <Badge variant="success" label="실행 중" />
                <Text>{`pid ${engine.pid} · 버전 ${engine.version} · ${fmtClock(engine.started_at)} 시작`}</Text>
              </HStack>
            ) : (
              <Badge variant="warning" label="꺼짐" />
            )}
          </MetadataListItem>
          <MetadataListItem label="지금 돌리는 작업">
            {engine.active?.length ? (
              <HStack gap={2} wrap="wrap">
                {engine.active.map((id: string) => (
                  <Link key={id} href={`#/tasks/${id}`}>
                    {id}
                  </Link>
                ))}
              </HStack>
            ) : (
              <Text color="secondary">없음</Text>
            )}
          </MetadataListItem>
          <MetadataListItem label="데이터 홈">
            <CodeText text={state.home} />
          </MetadataListItem>
          <MetadataListItem label="접근 토큰">{state.auth ? '필요함' : '없음 (이 컴퓨터에서만 접속 가능)'}</MetadataListItem>
        </MetadataList>
      </Block>
      <Text type="supporting" color="secondary">
        계정별 작업 실행 사용량과 한도 창 사용률은 AI 계정 화면으로 옮겼습니다. <Link href="#/settings/accounts">AI 계정 화면에서 보기</Link>
      </Text>
      <Block title="엔진 설정" hint="바꾸면 바로 적용되고, 이전 값과 함께 활동 기록에 남습니다.">
        <VStack gap={3}>
          <HStack gap={3} wrap="wrap">
            <NumberInput label="동시에 돌릴 작업 수" value={p} onChange={setParallel} description="1~16" />
            <NumberInput label="한도 해제 시각을 모를 때 대기(분)" value={w} onChange={setWait} description="공급자가 해제 시각을 알려 주지 않으면 이만큼 기다린 뒤 시험 호출 1건을 보냅니다." />
          </HStack>
          <HStack gap={3} wrap="wrap">
            <NumberInput label="같은 저장소의 검증 동시 수" value={vp} onChange={setVerifyParallel} description="1~16. 같은 프로젝트 경로에서 동시에 돌릴 검증 단계 수입니다(1이면 차례로). 작업 · 검토 단계는 이 값과 상관없이 같이 돕니다." />
            <NumberInput label="같은 저장소의 작업 동시 수" value={rp} onChange={setRepoParallel} min={0} max={20} isIntegerOnly description="0~20. 같은 저장소를 쓰는 프로젝트들의 작업이 동시에 차지할 단계 수입니다(0이면 상한 없음). 닿으면 그 작업은 건너뛰고 다음 작업이 돕니다. 프로젝트마다의 상한은 프로젝트 편집의 “동시 수”." />
            <NumberInput label="흔들린 검증 다시 돌리기(커밋당)" value={vr} onChange={setVerifyRetry} description="0~5. 흔들림이 의심되는 검증 실패를 같은 커밋에서 그 명령만 다시 돌리는 횟수입니다. 0이면 다시 돌리지 않습니다." />
          </HStack>
          <HStack gap={3} wrap="wrap">
            <NumberInput label="시간 초과뿐인 검증 실패에서 물을 차례" value={ta} onChange={setTimeoutAskAt} description="1~10. 같은 커밋에서 시간 초과로만 떨어진 검증이 이 횟수째가 되면 검증만 다시 하지 않고 내 차례에 묻습니다." />
            <NumberInput label="리뷰 판정을 못 얻었을 때 다시 돌리기" value={rr} onChange={setReviewRetries} description="0~5. 리뷰어 출력에서 판정을 못 얻으면 묻기 전에 리뷰를 이만큼 다시 돌립니다. 0이면 처음 실패에서 바로 묻습니다." />
          </HStack>
          <Pick
            label="회고 학습"
            description="실패·검토 지적·사용자의 교정이 있었던 실행이 끝나면 하네스가 그 기록을 한 번 돌아보고 교훈을 뽑습니다. 아무 일 없이 끝난 실행은 회고하지 않습니다."
            options={[
              {value: 'auto', label: '바로 적용', description: '프로젝트 범위에 바로 적용하고, 근거·판정·되돌리기로 관리합니다'},
              {value: 'propose', label: '승인 뒤 적용', description: '학습 화면에서 승인해야 프롬프트에 들어갑니다'},
              {value: 'off', label: '끄기', description: '회고를 돌리지 않습니다'},
            ]}
            value={lm}
            onChange={setLearning}
          />
          <HStack gap={3} wrap="wrap">
            <Pick
              label="웹 검색"
              description="쓸 수 있는 길이 없으면 에이전트에게 검색 도구를 내주지 않습니다."
              options={[
                {value: 'auto', label: '켜기', description: '검색 서버 주소가 있으면 그것을, 없으면 계정 공급자의 내장 검색(Anthropic 계정)을 씁니다'},
                {value: 'off', label: '끄기'},
              ]}
              value={sm}
              onChange={setSearch}
            />
            <TextInput label="검색 서버 주소 (SearXNG)" isOptional value={sx} onChange={setSearxng} placeholder="http://127.0.0.1:8888" description="직접 띄운 SearXNG의 주소. 로컬 모델만 쓸 때 검색을 쓰려면 필요합니다. 새 외부 키는 필요 없습니다." />
          </HStack>
          <Pick
            label="이 컴퓨터의 알림"
            description="서버가 도는 Mac의 알림 센터에 띄웁니다(다른 앱에서 일하는 동안 놓치지 않게). 작업 화면의 “내 차례”가 정본이고 알림은 사본입니다."
            options={[
              {value: 'inbox', label: '내 결정이 필요할 때만', description: '승인·질문 등 확인 요청이 생겼을 때'},
              {value: 'all', label: '끝난 일도', description: '대화 응답이 끝났을 때와 작업이 완료됐을 때도 알립니다'},
              {value: 'off', label: '끄기'},
            ]}
            value={nm}
            onChange={setNotify}
          />
          <NumberInput
            label="오래 선 결정 알림(분)"
            value={st}
            onChange={setStale}
            description="작업에 묶인 결정과 에이전트가 처리할 수 있는 요청이 이만큼 넘게 답을 기다리며 서 있으면 알림(이 컴퓨터 · Discord · 프로젝트 웹훅)을 한 번 보내고, 그 뒤로는 한 시간에 한 번까지만 보냅니다. 0이면 끕니다."
          />
          <HStack gap={3} wrap="wrap">
            <NumberInput label="오래 조용한 실행 경고(분)" value={qr} onChange={setQuietRun} min={0} max={1440} isIntegerOnly description="0~1440. 큐 실행(작업 · 검증 · 검토)이 마지막 활동 뒤 이만큼 조용하면 작업 줄에 “N분째 조용함”을 보이고 내 차례에 확인 요청(계속 기다림 · 멈추고 다시 시도 · 작업 취소)을 한 번 엽니다. 0이면 끕니다." />
            <NumberInput label="조용함 다시 열기 간격(분)" value={qp} onChange={setQuietRepeat} min={0} max={1440} isIntegerOnly description="0~1440. 같은 실행이 또 조용해졌을 때, 마지막으로 연 뒤 이만큼 지나야 확인 요청을 다시 엽니다." />
          </HStack>
          <TextInput label="미디어 생성 서버 주소" isOptional value={mu} onChange={setMediaUrl} placeholder="http://127.0.0.1:11234" description="이 컴퓨터에서 도는 생성 서버(mlx-serve)의 주소. 적으면 에이전트가 이미지·음악을 만들 수 있습니다. 이 컴퓨터 자신의 주소만 받습니다 — 지시문이 밖으로 나가지 않습니다. 비우면 끕니다." />
          {state.settings.media_url && media.data && (
            <HStack gap={2} vAlign="center" wrap="wrap">
              <Badge variant={media.data.ok ? 'success' : 'warning'} label={media.data.ok ? '생성 서버 연결됨' : '생성 서버에 닿지 못함'} />
              <Text type="supporting" color="secondary">
                {media.data.ok ? `이미지 모델 ${media.data.image.length}개${media.data.image[0] ? ` (${media.data.image[0].id})` : ''} · 음악 모델 ${media.data.music.length}개${media.data.music[0] ? ` (${media.data.music[0].id})` : ''}` : media.data.error}
              </Text>
              {media.data.lock && (
                <>
                  <Badge variant="warning" label={media.data.lock.state === 'running' ? '지금 만드는 중' : '결과를 모르는 요청이 있어 잠김'} />
                  {media.data.lock.state === 'unknown' && <Button size="sm" variant="secondary" label="잠금 풀기" clickAction={async () => { await api('POST', '/api/media/unlock', {}); media.reload(); }} />}
                </>
              )}
            </HStack>
          )}
          <HStack>
            <Button
              label="저장"
              variant="primary"
              isDisabled={!dirty}
              clickAction={async () => {
                await api('PATCH', '/api/settings', {max_parallel: p, limit_wait_min: w, learning: lm, search: sm, searxng_url: sx || null, os_notify: nm, media_url: mu || null, stale_inbox_min: st, verify_parallel: vp, repo_parallel: rp, verify_retry_max: vr, review_parse_retries: rr, verify_timeout_ask_at: ta, quiet_run_min: qr, quiet_run_repeat_min: qp});
                setStale(null);
                setQuietRun(null);
                setQuietRepeat(null);
                setVerifyParallel(null);
                setRepoParallel(null);
                setVerifyRetry(null);
                setReviewRetries(null);
                setTimeoutAskAt(null);
                setMediaUrl(null);
                media.reload();
                setNotify(null);
                setSearch(null);
                setSearxng(null);
                setParallel(null);
                setWait(null);
                setLearning(null);
                reload();
              }}
            />
          </HStack>
        </VStack>
      </Block>
      <WebNotifySettings />
      <YoloSettings reload={reload} />
      <DenySettings />
      <CheckpointSettings settings={state.settings} reload={reload} />
      <PlannerSettings settings={state.settings} reload={reload} />
    </Page>
  );
}
