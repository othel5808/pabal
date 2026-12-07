// 프로젝트: 저장소와 "무엇으로 완료를 판정하고 어떻게 반영할지"를 정한다.
import {useState} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Button} from '@astryxdesign/core/Button';
import {CheckboxInput} from '@astryxdesign/core/CheckboxInput';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {NumberInput} from '@astryxdesign/core/NumberInput';
import {HStack, VStack} from '@astryxdesign/core/Stack';
import {Table, pixel, proportional, type TableColumn} from '@astryxdesign/core/Table';
import {Text} from '@astryxdesign/core/Text';
import {TextArea} from '@astryxdesign/core/TextArea';
import {TextInput} from '@astryxdesign/core/TextInput';
import {api, useData, type Row} from '../api';
import {CodeText, FormDialog, MERGE_POLICY, Page, lines, Pick, narrowColumns, useNarrow} from '../ui';

function ProjectDialog({project, profiles, onClose, onSaved}: {project: Row | null; profiles: Row[]; onClose: () => void; onSaved: () => void}) {
  const [name, setName] = useState(project?.name ?? '');
  const [path, setPath] = useState(project?.path ?? '');
  const [base, setBase] = useState(project?.base_branch ?? '');
  const [verify, setVerify] = useState((project?.verify ?? []).join('\n'));
  const [policy, setPolicy] = useState<string | null>(project?.merge_policy ?? 'approval');
  const [worker, setWorker] = useState<string | null>(project?.default_profile_id ?? null);
  const [reviewer, setReviewer] = useState<string | null>(project?.reviewer_profile_id ?? null);
  const [protectedPaths, setProtected] = useState((project?.protected ?? []).join('\n'));
  const [maxAttempts, setMaxAttempts] = useState<number>(project?.max_attempts ?? 3);
  const [maxRounds, setMaxRounds] = useState<number>(project?.max_review_rounds ?? 3);
  const [timeout, setTimeoutMin] = useState<number>(project?.stage_timeout_min ?? 60);
  // 새 프로젝트의 기본값은 서버(DEFAULT_MAX_STEPS)가 정한다 — 화면에서 고치지 않았으면 보내지 않는다.
  const [maxSteps, setMaxSteps] = useState<number | null>(project ? project.max_steps ?? null : null);
  const [parallel, setParallel] = useState<number | null>(project?.parallel ?? 0);
  const [chatVerify, setChatVerify] = useState<boolean>(project ? Boolean(project.chat_verify) : true);
  const [webhook, setWebhook] = useState('');
  const [rulesFile, setRulesFile] = useState<string>(project?.rules_file ?? '');
  const [commonBrief, setCommonBrief] = useState<string>(project?.common_brief ?? '');
  const [supervisor, setSupervisor] = useState<string | null>(project?.supervisor_profile_id ?? null);
  const [supAuto, setSupAuto] = useState<string | null>(project?.supervisor_auto ?? 'off');
  const [supMax, setSupMax] = useState<number>(project?.supervisor_max ?? 2);
  const [split, setSplit] = useState<boolean>(project?.split === 'auto');
  const options = profiles.map(p => ({value: p.id, label: p.name, description: `${p.runner}${p.model ? ` · ${p.model}` : ''}`}));
  const isGit = project ? project.kind === 'git' : true;
  return (
    <FormDialog
      title={project ? `프로젝트 “${project.name}” 편집` : '프로젝트 추가'}
      isOpen
      width={640}
      onClose={onClose}
      onSubmit={async () => {
        const body: Row = {
          name, verify: lines(verify), merge_policy: policy, default_profile: worker, reviewer_profile: reviewer, protected: lines(protectedPaths),
          max_attempts: maxAttempts, max_review_rounds: maxRounds, stage_timeout_min: timeout, ...(project ? {chat_verify: chatVerify} : {}),
          ...(maxSteps != null ? {max_steps: maxSteps} : {}),
          parallel: parallel ?? 0,
          supervisor_profile: supervisor, supervisor_auto: supAuto ?? 'off', supervisor_max: supMax,
        };
        if (base) body.base_branch = base;
        if (isGit) body.rules_file = rulesFile.trim() || null;
        if (isGit) body.common_brief = commonBrief.trim() || null;
        if (isGit) body.split = split ? 'auto' : 'off';
        if (webhook) body.notify_webhook = webhook === '-' ? null : webhook;
        if (project) await api('PATCH', `/api/projects/${project.id}`, body);
        else await api('POST', '/api/projects', {...body, path});
        onSaved();
      }}>
      <TextInput label="이름" value={name} onChange={setName} isRequired />
      {!project && <TextInput label="폴더 경로" value={path} onChange={setPath} isRequired placeholder="/Users/me/code/myapp" description="git 저장소면 작업마다 전용 worktree를 만들어 반영까지 맡고, 일반 폴더면 그 자리에서 보고 작업만 합니다." />}
      {isGit && <TextInput label="기준 브랜치" isOptional={!project} value={base} onChange={setBase} description="완료(done)는 이 브랜치에 실제로 반영됐다는 뜻입니다. 비워 두면 지금 체크아웃된 브랜치." placeholder="main" />}
      <TextArea
        label="검증 명령"
        value={verify}
        onChange={setVerify}
        description="한 줄에 하나씩. 시스템이 작업 폴더에서 직접 실행하고 종료 코드로 완료를 판정합니다. 새 worktree에서 돌므로 의존성 설치가 필요하면 함께 적습니다."
        placeholder={'npm ci\nnpm test'}
      />
      {isGit && (
        <Pick
          label="반영 정책"
          options={Object.entries(MERGE_POLICY).map(([value, label]) => ({value, label, description: value === 'auto' ? '검증(과 리뷰)을 통과하면 바로 기준 브랜치에 반영' : value === 'approval' ? '통과하면 내 차례에 승인 요청을 올리고, 승인한 커밋만 반영' : '검증까지만 하고 작업 브랜치에 남김'}))}
          value={policy}
          onChange={setPolicy}
        />
      )}
      <HStack gap={3}>
        <Pick label="기본 작업자" options={options.filter(o => o.value !== reviewer)} value={worker} onChange={setWorker} hasClear placeholder="없음" />
        <Pick label="독립 리뷰어" description="작업자와 다른 프로필만 됩니다." options={options.filter(o => o.value !== worker)} value={reviewer} onChange={setReviewer} hasClear placeholder="리뷰 없음" />
      </HStack>
      {isGit && (
        <TextArea label="보호 경로" isOptional value={protectedPaths} onChange={setProtected} description="glob, 한 줄에 하나씩. 작업자가 이 경로를 바꾸면 사용자 승인 없이는 넘어가지 않습니다(테스트 무력화 방지)." placeholder={'test/**\n**/*.test.ts'} />
      )}
      {isGit && (
        <TextInput
          label="작업 기준 문서"
          isOptional
          value={rulesFile}
          onChange={setRulesFile}
          description="저장소 뿌리 기준 상대 경로. 기준 브랜치의 이 문서에서 “### 검토자” · “### 작업자” 기준을 뽑아 검토 · 작업 지시문에 싣습니다. 작업이 이 문서를 바꾸면 보호 경로처럼 승인을 받습니다. 비우면 싣지 않습니다."
          placeholder="docs/working-rules.md"
        />
      )}
      {isGit && (
        <TextInput
          label="공통 지시문"
          isOptional
          value={commonBrief}
          onChange={setCommonBrief}
          description="저장소 뿌리 기준 상대 경로. 기준 브랜치의 이 파일을 모든 작업자 지시문의 본문 뒤에 붙입니다(작업마다 끌 수 있음). 작업이 이 파일을 바꾸면 보호 경로처럼 승인을 받습니다. 비우면 붙이지 않습니다."
          placeholder="docs/tasks/_common.md"
        />
      )}
      {isGit && (
        <CheckboxInput
          label="큰 작업은 나눠서 올리기"
          description="새 작업마다 작업자가 먼저 크기를 가늠합니다. 작으면 바로 하고, 크면 직접 하지 않고 docs/tasks/split/<작업 id>-NN-*.md 지시서만 써서 끝냅니다. 그 지시서는 검증 · 리뷰를 거쳐 반영된 뒤 차례로 작업으로 올라갑니다. 새 작업 화면에서 작업마다 끌 수 있습니다."
          value={split}
          onChange={setSplit}
        />
      )}
      <HStack gap={3} wrap="wrap">
        <NumberInput label="최대 시도" value={maxAttempts} onChange={setMaxAttempts} description="넘으면 내 차례로" />
        <NumberInput label="최대 리뷰 회차" value={maxRounds} onChange={setMaxRounds} description="넘으면 내 차례로" />
        <NumberInput label="단계 제한 시간(분)" value={timeout} onChange={setTimeoutMin} />
        <NumberInput label="걸음 상한" value={maxSteps} onChange={setMaxSteps} placeholder="기본 250" min={0} max={5000} isIntegerOnly description="작업 실행 한 번의 도구 호출 수. 넘으면 끊고 시도 하나를 씀 · 0이면 없음" />
        <NumberInput label="동시 수" value={parallel} onChange={setParallel} placeholder="0" min={0} max={20} isIntegerOnly description="이 프로젝트의 작업이 동시에 차지할 단계 수. 닿으면 건너뛰고 다음 작업이 돎 · 0이면 없음" />
      </HStack>
      <Pick
        label="멈춤 감독"
        description="작업이 결정 대기(리뷰 상한 · 시도 상한 · 리뷰 판정 없음 · 반영 막힘 · 기준 실패 · 오류)로 서면 이 프로필이 읽기 전용으로 한 번 돌아 그 확인 요청에 의견(고칠 일 / 정할 일, 권하는 선택지, 메모 초안)을 붙입니다. 작업자와 다른 프로필만 됩니다."
        options={options.filter(o => o.value !== worker)}
        value={supervisor}
        onChange={setSupervisor}
        hasClear
        placeholder="감독 없음"
      />
      {supervisor && (
        <HStack gap={3} wrap="wrap">
          <Pick
            label="스스로 돌려보내기"
            options={[
              {value: 'off', label: '의견만', description: '의견을 붙이고 사용자가 고릅니다'},
              {value: 'fix', label: '고칠 일은 돌려보내기', description: '가름이 “고칠 일”이고 다시 돌리는 선택지(한 번 더 고치기 · 다시 시도 · 리뷰 다시 · 검증만 다시)를 권하면 메모와 함께 스스로 적용합니다. 반영 · 승인 · 취소는 언제나 사용자가 고릅니다.'},
            ]}
            value={supAuto}
            onChange={setSupAuto}
          />
          {supAuto === 'fix' && <NumberInput label="작업 하나에 최대" value={supMax} onChange={setSupMax} description="감독이 스스로 돌려보내는 횟수. 넘거나 같은 결함이 남으면 사용자에게 남깁니다." />}
        </HStack>
      )}
      {project && (
        <CheckboxInput label="대화에서도 시스템이 검증 명령을 직접 돌리기" description="대화 중 에이전트가 파일을 바꾸고 답을 끝내면, 위 검증 명령을 하네스가 돌려 결과를 남기고 실패하면 에이전트에게 돌려보냅니다." value={chatVerify} onChange={setChatVerify} />
      )}
      <TextInput
        label="알림 웹훅"
        isOptional
        type="url"
        value={webhook}
        onChange={setWebhook}
        description={`완료·확인 필요를 보냅니다(Discord 웹훅 호환, 스레드는 ?thread_id=). ${project?.notify_webhook ? '지금 설정돼 있습니다 — 바꾸려면 새 주소를, 지우려면 - 를 넣으세요.' : '주소는 저장 뒤 화면에 다시 보이지 않습니다.'}`}
        placeholder="https://discord.com/api/webhooks/…"
      />
    </FormDialog>
  );
}

/** 제목 옆 한 줄 요약: 프로젝트 수와 검증 명령이 없는 프로젝트 수. */
function projectsSummary(rows: Row[] | null | undefined): string | undefined {
  if (!rows) return undefined;
  const noVerify = rows.filter(p => !p.verify?.length).length;
  return noVerify ? `프로젝트 ${rows.length} · 검증 명령 없음 ${noVerify}` : `프로젝트 ${rows.length}`;
}

export function ProjectsPage() {
  const projects = useData<Row[]>('/api/projects');
  const profiles = useData<Row[]>('/api/profiles');
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  const [remove, setRemove] = useState<Row | null>(null);
  const profName = (id: string | null) => (id ? (profiles.data?.find(p => p.id === id)?.name ?? '?') : null);
  const isNarrow = useNarrow();

  const columns: TableColumn<Row>[] = [
    {
      key: 'name', header: '프로젝트', width: proportional(2, {minWidth: 260}),
      renderCell: p => (
        <VStack gap={0.5}>
          <Text weight="semibold">{p.name}</Text>
          <Text type="supporting" color="secondary" maxLines={1}>
            {p.path}
          </Text>
          {/* 좁은 폭에서는 '기준 · 반영' 칸이 숨으므로, 일반 폴더라는 종류를 이름 칸에 남긴다(편집 대화상자에는 종류 표시가 없다). */}
          {isNarrow && p.kind !== 'git' && (
            <Text type="supporting" color="secondary">
              일반 폴더 (보고 작업)
            </Text>
          )}
        </VStack>
      ),
    },
    {
      key: 'kind', header: '기준 · 반영',
      renderCell: p =>
        p.kind === 'git' ? (
          <VStack gap={0.5}>
            <Text>{`${p.base_branch} · ${MERGE_POLICY[p.merge_policy]}`}</Text>
            {p.rules_file && (
              <Text type="supporting" color="secondary" maxLines={1}>
                {`기준 문서 ${p.rules_file}`}
              </Text>
            )}
            {p.common_brief && (
              <Text type="supporting" color="secondary" maxLines={1}>
                {`공통 지시문 ${p.common_brief}`}
              </Text>
            )}
            {p.split === 'auto' && (
              <Text type="supporting" color="secondary" maxLines={1}>
                큰 작업은 나눠서 올림
              </Text>
            )}
          </VStack>
        ) : (
          <Text color="secondary">일반 폴더 (보고 작업)</Text>
        ),
    },
    {
      key: 'verify', header: '검증 명령',
      renderCell: p =>
        p.verify.length ? (
          <VStack gap={0.5}>
            {p.verify.map((v: string) => (
              <CodeText key={v} text={v} />
            ))}
          </VStack>
        ) : (
          <Badge variant="warning" label="없음 — 증거 없이 완료됨" />
        ),
    },
    {key: 'default_profile_id', header: '작업자', renderCell: p => profName(p.default_profile_id) ?? <Text color="secondary">없음</Text>},
    {
      key: 'reviewer_profile_id', header: '리뷰어 · 감독',
      renderCell: p => (
        <VStack gap={0.5}>
          {profName(p.reviewer_profile_id) ?? <Text color="secondary">리뷰 없음</Text>}
          {p.supervisor_profile_id && (
            <Text type="supporting" color="secondary">
              {`감독 ${profName(p.supervisor_profile_id)} · ${p.supervisor_auto === 'fix' ? `고칠 일은 ${p.supervisor_max}번까지 돌려보냄` : '의견만'}`}
            </Text>
          )}
        </VStack>
      ),
    },
    {key: 'notify_webhook', header: '알림', width: pixel(80), renderCell: p => (p.notify_webhook ? '켜짐' : <Text color="secondary">꺼짐</Text>)},
    {
      key: 'id', header: '', width: pixel(150), align: 'end',
      renderCell: p => (
        <HStack gap={1} hAlign="end">
          <Button size="sm" variant="ghost" label="편집" onClick={() => setEdit(p)} />
          <Button size="sm" variant="ghost" label="삭제" onClick={() => setRemove(p)} />
        </HStack>
      ),
    },
  ];

  return (
    <Page
      title="프로젝트"
      description="모든 작업은 프로젝트에 속합니다. 검증 명령과 반영 정책이 ‘완료’의 뜻을 정합니다."
      summary={projectsSummary(projects.data)}
      error={projects.error}
      actions={<Button label="프로젝트 추가" variant="primary" onClick={() => setEdit('new')} />}>
      <Table
        data={projects.data ?? []}
        columns={narrowColumns(columns, isNarrow, {name: {width: proportional(1)}, id: {}})}
        idKey="id"
        verticalAlign="top"
        emptyState={<EmptyState title="프로젝트가 없습니다" description="작업할 저장소나 폴더를 추가하세요." actions={<Button label="프로젝트 추가" variant="secondary" onClick={() => setEdit('new')} />} />}
      />
      {edit && <ProjectDialog key={edit === 'new' ? 'new' : edit.id} project={edit === 'new' ? null : edit} profiles={profiles.data ?? []} onClose={() => setEdit(null)} onSaved={projects.reload} />}
      <FormDialog
        title={`프로젝트 “${remove?.name}” 등록 지우기`}
        subtitle="Iris의 등록과 끝난 작업 기록만 지웁니다. 폴더와 저장소는 건드리지 않습니다. 끝나지 않은 작업이 있으면 지울 수 없습니다."
        isOpen={Boolean(remove)}
        onClose={() => setRemove(null)}
        submitLabel="지우기"
        isDestructive
        onSubmit={async () => {
          await api('DELETE', `/api/projects/${remove!.id}`);
          projects.reload();
        }}>
        <CodeText text={remove?.path ?? ''} />
      </FormDialog>
    </Page>
  );
}
