// 학습 · 일정 · 활동 기록 · 시스템.
import {useState} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {CheckboxInput} from '@astryxdesign/core/CheckboxInput';
import {EmptyState} from '@astryxdesign/core/EmptyState';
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
import {Block, COST_NOTE, FormDialog, Mono, Page, SCOPE, Time, fmtClock, fmtTokens, Pick, narrowColumns, useNarrow} from '../ui';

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
        {lesson.guard_waiting && <MetadataListItem label="가드 후보">{`${guardWaitingLabel(lesson)} — 되풀이는 됐으나 걸친 작업 · 대화가 설정(guard_min_tasks)보다 적어 확인함에 올리지 않았습니다`}</MetadataListItem>}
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
      <Badge variant={l.kind === 'pitfall' ? 'warning' : l.kind === 'fact' ? 'neutral' : 'info'} label={LESSON_KIND[l.kind] ?? l.kind} />
      <Badge variant="neutral" label={SCOPE[l.scope] ?? l.scope} />
      {l.status === 'proposed' && <Badge variant="purple" label="승인 대기" />}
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
      description="실행 프롬프트에 붙는 교훈입니다. 교훈마다 근거와 기대 효과를 두고, 적용된 실행이 끝나면 판정을 쌓습니다. 해로우면 되돌리기를, 되풀이되면 검증 명령으로 올리기를 확인함에 제안합니다."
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

  const columns: TableColumn<Row>[] = [
    {
      key: 'name', header: '예약',
      renderCell: s => (
        <VStack gap={0.5}>
          <Text weight="semibold">{s.name}</Text>
          <Text type="supporting" color="secondary">
            만드는 작업: {s.title}
          </Text>
        </VStack>
      ),
    },
    {key: 'project_name', header: '프로젝트', width: pixel(160)},
    {key: 'cron', header: '주기', width: pixel(150), renderCell: s => <Mono>{s.cron}</Mono>},
    {key: 'next_run_at', header: '다음 실행', width: pixel(150), renderCell: s => (s.enabled ? fmtClock(s.next_run_at) : <Text color="secondary">꺼짐</Text>)},
    {key: 'last_run_at', header: '마지막 실행', width: pixel(120), renderCell: s => <Time ms={s.last_run_at} />},
    {key: 'enabled', header: '켜짐', width: pixel(80), renderCell: s => <Switch label={`${s.name} 켜기`} isLabelHidden value={Boolean(s.enabled)} changeAction={async on => { await api('PATCH', `/api/schedules/${s.id}`, {enabled: on}); schedules.reload(); }} />},
    {key: 'id', header: '', width: pixel(80), align: 'end', renderCell: s => <Button size="sm" variant="ghost" label="삭제" clickAction={async () => { await api('DELETE', `/api/schedules/${s.id}`); schedules.reload(); }} />},
  ];
  return (
    <Page
      title="예약 실행"
      description="정해진 시각에 작업을 큐에 넣습니다(캘린더 일정은 “일정” 화면). 실행·검증·반영은 다른 작업과 똑같이 엔진이 맡습니다. 같은 회차는 한 번만 만들고, 꺼져 있던 동안 밀린 회차는 몰아서 만들지 않습니다."
      error={schedules.error}
      actions={<Button label="예약 추가" variant="primary" onClick={() => setNew(true)} />}>
      <Table data={schedules.data ?? []} columns={columns} idKey="id" verticalAlign="top" emptyState={<EmptyState title="예약 실행이 없습니다" description="반복해서 돌릴 작업이 있으면 추가하세요." />} />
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
    {key: 'actor', header: '누가', width: pixel(150), renderCell: e => <Mono>{e.actor}</Mono>},
    {key: 'type', header: '종류', width: pixel(150), renderCell: e => <Text type="supporting" color="secondary">{e.type}</Text>},
    {key: 'message', header: '무엇을 · 왜'},
    {key: 'task_id', header: '작업', width: pixel(120), renderCell: e => (e.task_id ? <Link href={`#/tasks/${e.task_id}`}>{e.task_id}</Link> : null)},
  ];
  return (
    <Page title="활동 기록" description="모든 상태 변경과 설정 변경이 누가·무엇을·왜와 함께 남습니다. 지워지지 않고 추가만 됩니다." error={events.error}>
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
    <Block title="오늘 요약 · 일정 겹침 · 메일에서 할 일" hint="모두 확인함 알림(답이 필요 없는 종류)으로 오고, 이 컴퓨터의 알림 · Discord는 위 알림 설정을 그대로 따릅니다.">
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
          <Button label="저장" variant="primary" isDisabled={!Object.keys(patch).length} clickAction={save} />
        </HStack>
      </VStack>
    </Block>
  );
}

/** 계정별 작업 실행 사용량(실행 기록 기준): 실행 수 · 환산 비용 · 토큰 넷 · 가장 많이 쓴 실행 3건, 창 크기를 적었으면 퍼센트. */
/** 시각을 "14:32"로, 오늘이 아니면 "12. 05. 14:32"로. */
function fmtHM(ms: number): string {
  const d = new Date(ms);
  const sameDay = d.toDateString() === new Date().toDateString();
  return d.toLocaleString('ko-KR', {...(sameDay ? {} : {month: '2-digit', day: '2-digit'}), hour: '2-digit', minute: '2-digit', hour12: false});
}

/** CLI가 실행 중에 알려 준 창 하나의 사용률(초기화 전인 관측만 온다). */
function ObservedWindow({label, obs}: {label: string; obs: Row}) {
  const pct = Math.round(obs.utilization * 100);
  const tag = obs.status === 'allowed_warning' ? ' · 경고' : obs.status === 'rejected' ? ' · 한도' : '';
  return (
    <HStack gap={2} vAlign="center" wrap="wrap">
      <Badge variant={obs.status === 'rejected' ? 'error' : obs.status === 'allowed_warning' ? 'warning' : 'neutral'} label={`${label} ${pct}%${tag}`} />
      <Text type="supporting" color="secondary">{`CLI 관측 · ${fmtHM(obs.observed_at)}에 봄 · ${fmtHM(obs.resets_at)}에 초기화`}</Text>
    </HStack>
  );
}

function AccountRunUsage() {
  const [since, setSince] = useState<string | null>('5h');
  const data = useData<Row>(`/api/accounts/run-usage?since=${since ?? '5h'}`);
  const columns: TableColumn<Row>[] = [
    {key: 'name', header: '계정', renderCell: a => (
      <VStack gap={0.5}>
        <Text weight="semibold">{a.name}</Text>
        <Text type="supporting" color="secondary">{`${a.runner} · 실행 ${a.runs}건`}</Text>
      </VStack>
    )},
    {key: 'cost_usd', header: '환산 비용', renderCell: a => (
      <VStack gap={0.5}>
        <Text>{a.cost_usd != null ? `$${a.cost_usd.toFixed(2)}` : '알려 주지 않음'}</Text>
        <Text type="supporting" color="secondary">{`(${COST_NOTE}${a.cost_usd != null && a.cost_unknown_runs ? `, ${a.cost_unknown_runs}건은 알려 주지 않음` : ''})`}</Text>
      </VStack>
    )},
    {key: 'limits', header: '창 사용률', renderCell: a => (
      <VStack gap={1}>
        {a.limits?.five_hour ? (
          <ObservedWindow label="5시간 창" obs={a.limits.five_hour} />
        ) : a.window_pct != null ? (
          <HStack gap={2} vAlign="center" wrap="wrap">
            <Badge variant={a.window_pct >= 100 ? 'error' : a.window_pct >= 80 ? 'warning' : 'neutral'} label={`5시간 창 약 ${a.window_pct}%`} />
            <Text type="supporting" color="secondary">{`어림값 — 최근 5시간 $${a.window_cost_usd.toFixed(2)} / 창 $${a.usage_window_usd}`}</Text>
          </HStack>
        ) : a.window_cost_unknown_runs ? (
          <Text type="supporting" color="secondary">{`창의 퍼센트를 셈할 수 없음 — 환산 비용을 알려 주지 않은 실행 ${a.window_cost_unknown_runs}건(최근 5시간, 어림값)`}</Text>
        ) : (
          <Text type="supporting" color="secondary">창 크기를 설정하면 퍼센트를 보입니다</Text>
        )}
        {a.limits?.seven_day && <ObservedWindow label="7일 창" obs={a.limits.seven_day} />}
      </VStack>
    )},
    {key: 'tokens', header: '토큰', renderCell: a => (a.tokens ? (
      <VStack gap={0.5}>
        <Text type="supporting">{`새 입력 ${fmtTokens(a.tokens.input)} · 캐시 쓰기 ${fmtTokens(a.tokens.cache_write)}`}</Text>
        <Text type="supporting">{`캐시 읽기 ${fmtTokens(a.tokens.cache_read)} · 출력 ${fmtTokens(a.tokens.output)}`}</Text>
      </VStack>
    ) : <Text color="secondary">{a.runs ? '알려 주지 않음' : '-'}</Text>)},
    {key: 'top', header: '가장 많이 쓴 실행', renderCell: a => (a.top.length ? (
      <VStack gap={0.5}>
        {a.top.map((t: Row) => (
          <Link key={t.run_id} href={`#/tasks/${t.task_id}`}>
            {`${t.title} · ${t.steps ? `${t.steps}걸음` : '걸음 -'} · 캐시 읽기 ${t.cache_read != null ? fmtTokens(t.cache_read) : '-'}`}
          </Link>
        ))}
      </VStack>
    ) : <Text color="secondary">-</Text>)},
  ];
  return (
    <Block
      title="계정별 작업 실행 사용량"
      hint="작업 실행이 남긴 환산 비용과 토큰(실행기가 알려 준 것만)을 계정별로 더합니다. 걸음은 도구 호출 수입니다. 창 사용률: Claude 계정은 CLI가 실행 중에 알려 준 값(CLI 관측 — 마지막 실행 때의 값)을 보입니다. 관측이 없거나 초기화가 지났으면 계정 편집에서 적은 5시간 창 크기로 셈한 어림값입니다(Codex · agy는 CLI가 알려 주지 않음)."
      actions={<Pick label="기간" isLabelHidden size="sm" options={[{value: '5h', label: '최근 5시간'}, {value: '24h', label: '최근 24시간'}, {value: '7d', label: '최근 7일'}]} value={since} onChange={setSince} />}>
      {data.error && <Banner status="error" title={data.error} />}
      <Table data={data.data?.accounts ?? []} columns={columns} idKey="id" verticalAlign="top" emptyState={<EmptyState title="계정이 없습니다" isCompact />} />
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
  const dirty = p !== state.settings.max_parallel || w !== state.settings.limit_wait_min || lm !== state.settings.learning || sm !== state.settings.search || sx !== (state.settings.searxng_url ?? '') || nm !== state.settings.os_notify || mu !== (state.settings.media_url ?? '') || st !== (state.settings.stale_inbox_min ?? 30);
  return (
    <Page title="시스템" description="지금 실제로 돌고 있는 것이 무엇인지 보여 줍니다." width={860}>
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
            <Mono>{state.home}</Mono>
          </MetadataListItem>
          <MetadataListItem label="접근 토큰">{state.auth ? '필요함' : '없음 (이 컴퓨터에서만 접속 가능)'}</MetadataListItem>
        </MetadataList>
      </Block>
      <AccountRunUsage />
      <Block title="엔진 설정" hint="바꾸면 바로 적용되고, 이전 값과 함께 활동 기록에 남습니다.">
        <VStack gap={3}>
          <HStack gap={3}>
            <NumberInput label="동시에 돌릴 작업 수" value={p} onChange={setParallel} description="1~16" />
            <NumberInput label="한도 해제 시각을 모를 때 대기(분)" value={w} onChange={setWait} description="공급자가 해제 시각을 알려 주지 않으면 이만큼 기다린 뒤 시험 호출 1건을 보냅니다." />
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
          <HStack gap={3}>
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
            description="서버가 도는 Mac의 알림 센터에 띄웁니다(다른 앱에서 일하는 동안 놓치지 않게). 확인함이 정본이고 알림은 사본입니다."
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
            description="작업에 묶인 결정이 이만큼 넘게 확인함에 서 있으면 알림(이 컴퓨터 · Discord · 프로젝트 웹훅)을 한 번 보내고, 그 뒤로는 한 시간에 한 번까지만 보냅니다. 0이면 끕니다."
          />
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
                await api('PATCH', '/api/settings', {max_parallel: p, limit_wait_min: w, learning: lm, search: sm, searxng_url: sx || null, os_notify: nm, media_url: mu || null, stale_inbox_min: st});
                setStale(null);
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
      <PlannerSettings settings={state.settings} reload={reload} />
    </Page>
  );
}
