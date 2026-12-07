// 프로필(페르소나): 지침과 "어느 계정·모델을 쓸지"만 가진다. 계정 자체는 전역 한 곳에 있다.
import {useState} from 'react';
import {Button} from '@astryxdesign/core/Button';
import {CheckboxInput} from '@astryxdesign/core/CheckboxInput';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {NumberInput} from '@astryxdesign/core/NumberInput';
import {HStack, VStack} from '@astryxdesign/core/Stack';
import {Table, pixel, type TableColumn} from '@astryxdesign/core/Table';
import {Text} from '@astryxdesign/core/Text';
import {TextArea} from '@astryxdesign/core/TextArea';
import {TextInput} from '@astryxdesign/core/TextInput';
import {api, useData, type Row} from '../api';
import {ModelPicker} from '../components/ModelPicker';
import {FormDialog, Page, RUNNERS, lines, Pick, narrowColumns, useNarrow} from '../ui';

function ProfileDialog({profile, accounts, profiles, onClose, onSaved}: {profile: Row | null; accounts: Row[]; profiles: Row[]; onClose: () => void; onSaved: () => void}) {
  const [name, setName] = useState(profile?.name ?? '');
  const [runner, setRunner] = useState<string | null>(profile?.runner ?? 'native');
  const [account, setAccount] = useState<string | null>(profile?.account_id ?? null);
  const [fallback, setFallback] = useState<string[]>(profile?.fallback_account_ids ?? []);
  const [model, setModel] = useState(profile?.model ?? '');
  const [instructions, setInstructions] = useState(profile?.instructions ?? '');
  const [args, setArgs] = useState((profile?.runner_args ?? []).join('\n'));
  const [mode, setMode] = useState<string | null>(profile?.permission_mode ?? 'ask');
  const [maxTurns, setMaxTurns] = useState<number>(profile?.max_turns ?? (runner === 'claude' ? 200 : 60));
  const [windowSize, setWindowSize] = useState<number | null>(profile?.context_window ?? null);
  const [effort, setEffort] = useState<string | null>(profile?.effort ?? null);
  const [description, setDescription] = useState(profile?.description ?? '');
  const [reviewer, setReviewer] = useState<string | null>(profile?.reviewer_profile_id ?? null);
  const [autoReview, setAutoReview] = useState<boolean>(Boolean(profile?.auto_review));
  const peers = profiles.filter(p => p.runner === 'native' && p.id !== profile?.id);
  const usable = accounts.filter(a => a.runner === runner);
  const others = usable.filter(a => a.id !== account);
  return (
    <FormDialog
      title={profile ? '프로필 편집' : '프로필 추가'}
      subtitle={profile ? '계정·모델을 바꾸면 실행 중인 작업은 원래 값으로 끝내고, 다음 실행부터 적용됩니다.' : undefined}
      isOpen
      width={600}
      onClose={onClose}
      onSubmit={async () => {
        if (runner === 'native' && !model) throw new Error('모델을 고르세요. native 실행기는 모델이 꼭 있어야 합니다.');
        const body = {name, account, fallback_accounts: fallback.filter(id => id !== account && usable.some(a => a.id === id)), model: model || null, instructions, runner_args: lines(args), ...(runner === 'native' ? {permission_mode: mode, max_turns: maxTurns, context_window: windowSize, effort, description, reviewer, auto_review: autoReview} : runner === 'claude' ? {max_turns: maxTurns} : {})};
        if (profile) await api('PATCH', `/api/profiles/${profile.id}`, body);
        else await api('POST', '/api/profiles', {...body, runner});
        onSaved();
      }}>
      <TextInput label="이름" value={name} onChange={setName} isRequired placeholder="예: 구현 담당, 리뷰어" />
      {!profile && (
        <Pick label="실행기" options={RUNNERS.map(r => ({value: r, label: r}))} value={runner} onChange={v => { setRunner(v); setAccount(null); setFallback([]); if (!profile) setMaxTurns(v === 'claude' ? 200 : 60); }} />
      )}
      <Pick
        label="기본 계정"
        description={usable.length ? '이 프로필의 모든 실행(작업·리뷰)이 이 계정 선택을 따릅니다.' : `${runner} 실행기용 계정이 없습니다. 계정 화면에서 먼저 추가하세요.`}
        options={usable.map(a => ({value: a.id, label: a.name, description: a.runner === 'native' ? `${a.provider}${a.base_url ? ` · ${a.base_url}` : ''}` : (a.config_dir ?? (a.runner === 'shell' ? a.command : 'CLI 기본 로그인'))}))}
        value={account}
        onChange={setAccount}
        hasClear
        placeholder={runner === 'shell' || runner === 'native' ? '계정을 고르세요' : 'CLI 기본 로그인 (계정 상태 추적 없음)'}
      />
      {others.length > 0 && (
        <VStack gap={2}>
          <Text type="label">대체 계정</Text>
          <Text type="supporting" color="secondary">
            기본 계정이 한도·인증으로 막혔을 때만, 여기 고른 계정으로 옮깁니다. 옮긴 사실은 사유와 함께 기록됩니다. 고르지 않으면 다른 계정으로 옮기지 않고 기다립니다.
          </Text>
          {others.map(a => (
            <CheckboxInput key={a.id} label={a.name} value={fallback.includes(a.id)} onChange={on => setFallback(on ? [...fallback, a.id] : fallback.filter(x => x !== a.id))} />
          ))}
        </VStack>
      )}
      <ModelPicker
        label="모델"
        isRequired={runner === 'native'}
        description={runner === 'native' ? '공급자의 모델 ID. 계정을 고르면 그 계정이 내주는 목록이 보입니다.' : '고르지 않으면 CLI의 기본 모델을 씁니다.'}
        runner={runner}
        account={account}
        value={model || null}
        base={runner === 'native' ? null : {label: 'CLI 기본 모델', description: '모델을 적지 않고 CLI가 고르게 둡니다'}}
        onChange={m => setModel(m ?? '')}
      />
      {runner === 'native' && (
        <Pick
          label="도구 승인 방식 (대화 기본값)"
          description="큐 작업은 항상 ‘자동’으로, 리뷰는 ‘계획(읽기만)’으로 돕니다. 외부 공개·되돌리기 어려운 동작은 어느 방식에서도 승인이 필요합니다."
          options={[{value: 'plan', label: '계획 — 읽기만'}, {value: 'ask', label: '묻기 — 쓰기·실행마다 승인'}, {value: 'edit', label: '수정 자동 — 파일 수정은 자동, 실행은 승인'}, {value: 'auto', label: '자동 — 실행까지 자동'}]}
          value={mode}
          onChange={setMode}
        />
      )}
      {runner === 'claude' && <NumberInput label="요청당 최대 모델 호출" value={maxTurns} onChange={setMaxTurns} description="대화에서 요청 하나가 이만큼 돌면 CLI가 멈춥니다(--max-turns). 하던 일은 남아 있어 “이어서”라고 하면 계속합니다." />}
      {runner === 'native' && (
        <HStack gap={3}>
          <NumberInput label="요청당 최대 모델 호출" value={maxTurns} onChange={setMaxTurns} description="넘으면 정리 보고를 받고 멈춥니다." />
          <NumberInput label="컨텍스트 창(토큰)" value={windowSize} onChange={setWindowSize} description="비우면 200,000. 75%를 넘으면 요약합니다." />
          <Pick label="생각 깊이" options={['low', 'medium', 'high', 'xhigh', 'max'].map(v => ({value: v, label: v}))} value={effort} onChange={setEffort} hasClear placeholder="모델 기본값" description="Anthropic 전용" />
        </HStack>
      )}
      {runner === 'native' && (
        <TextInput label="한 줄 소개" isOptional value={description} onChange={setDescription} description="다른 에이전트의 프롬프트에 보입니다. 무엇을 맡기면 좋은 역할인지 적으면 위임·검토 대상으로 골라 씁니다." placeholder="예: 코드베이스를 넓게 조사해 요약하는 역할" />
      )}
      {runner === 'native' && (
        <Pick label="검토자 (상호 검토)" options={peers.map(p => ({value: p.id, label: p.name, description: `${p.model}${p.description ? ` · ${p.description}` : ''}`}))} value={reviewer} onChange={setReviewer} hasClear placeholder="없음" description={peers.length ? '이 프로필이 대화 중 검토를 요청하면 이 역할이 읽기 전용으로 봅니다. 다른 모델을 쓰는 역할을 고르면 독립성이 커집니다.' : '검토를 맡길 다른 native 프로필이 없습니다.'} />
      )}
      {runner === 'native' && reviewer && (
        <CheckboxInput label="대화에서 파일을 바꾸고 끝낼 때 자동으로 한 번 검토받기" description="기본은 꺼짐입니다. 켜면 턴마다 검토자 호출이 한 번 더 나가 토큰을 씁니다. 꺼 두어도 에이전트가 필요하다고 판단하면 요청합니다(요청 한 번에 2회까지)." value={autoReview} onChange={setAutoReview} />
      )}
      <TextArea label="지침" isOptional value={instructions} onChange={setInstructions} description="이 프로필이 맡는 모든 작업의 프롬프트 맨 앞에 붙습니다." placeholder="예: 변경은 최소로. 기존 코드 스타일을 따른다." />
      {(runner === 'claude' || runner === 'codex' || runner === 'agy') && (
        <TextArea label="실행기 추가 인자" isOptional value={args} onChange={setArgs} description="한 줄에 하나씩. 작업 실행에만 붙습니다(리뷰는 읽기 전용으로 고정)." placeholder={runner === 'claude' ? '--permission-mode\nacceptEdits' : '--config\nmodel_reasoning_effort="high"'} />
      )}
    </FormDialog>
  );
}

export function ProfilesPage() {
  const profiles = useData<Row[]>('/api/profiles');
  const accounts = useData<Row[]>('/api/accounts');
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  const [remove, setRemove] = useState<Row | null>(null);
  const accName = (id: string) => accounts.data?.find(a => a.id === id)?.name ?? '?';
  const isNarrow = useNarrow();

  const columns: TableColumn<Row>[] = [
    {
      key: 'name', header: '프로필',
      renderCell: p => (
        <VStack gap={0.5}>
          <Text weight="semibold">{p.name}</Text>
          <Text type="supporting" color="secondary" maxLines={1}>
            {p.description || p.instructions || '지침 없음'}
          </Text>
        </VStack>
      ),
    },
    {key: 'runner', header: '실행기', width: pixel(90)},
    {key: 'account_id', header: '기본 계정', renderCell: p => (p.account_id ? accName(p.account_id) : <Text color="secondary">CLI 기본 로그인</Text>)},
    {key: 'fallback_account_ids', header: '대체 계정', renderCell: p => (p.fallback_account_ids.length ? p.fallback_account_ids.map(accName).join(', ') : <Text color="secondary">없음 (기다림)</Text>)},
    {key: 'model', header: '모델', width: pixel(120), renderCell: p => p.model ?? <Text color="secondary">기본</Text>},
    {key: 'reviewer_profile_id', header: '검토자', width: pixel(120), renderCell: p => (p.reviewer_profile_id ? `${profiles.data?.find(x => x.id === p.reviewer_profile_id)?.name ?? '?'}${p.auto_review ? ' (자동)' : ''}` : <Text color="secondary">없음</Text>)},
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
      title="프로필"
      description="작업자와 리뷰어의 역할입니다. 계정·모델을 한 표에서 보고 바꿉니다. 바꾼 기록은 활동 기록에 남습니다."
      summary={profiles.data ? `프로필 ${profiles.data.length}` : undefined}
      error={profiles.error}
      actions={<Button label="프로필 추가" variant="primary" onClick={() => setEdit('new')} />}>
      <Table
        data={profiles.data ?? []}
        columns={narrowColumns(columns, isNarrow, {
          // 실행기는 편집 대화상자에 보이지 않으므로(추가할 때만 고른다) 좁은 폭에서는 이름 칸에 붙인다.
          name: {renderCell: p => (
            <VStack gap={0.5}>
              <Text weight="semibold">{p.name}</Text>
              <Text type="supporting" color="secondary" maxLines={1}>
                {`${p.runner} · ${p.description || p.instructions || '지침 없음'}`}
              </Text>
            </VStack>
          )},
          id: {},
        })}
        idKey="id"
        verticalAlign="top"
        emptyState={<EmptyState title="프로필이 없습니다" description="작업을 맡을 프로필을 추가하세요." actions={<Button label="프로필 추가" variant="secondary" onClick={() => setEdit('new')} />} />}
      />
      {edit && <ProfileDialog key={edit === 'new' ? 'new' : edit.id} profile={edit === 'new' ? null : edit} accounts={accounts.data ?? []} profiles={profiles.data ?? []} onClose={() => setEdit(null)} onSaved={profiles.reload} />}
      <FormDialog
        title={`프로필 “${remove?.name}” 삭제`}
        subtitle="이 프로필을 쓰는 작업이나 프로젝트가 있으면 삭제할 수 없고, 어디서 쓰는지 알려 줍니다."
        isOpen={Boolean(remove)}
        onClose={() => setRemove(null)}
        submitLabel="삭제"
        isDestructive
        onSubmit={async () => {
          await api('DELETE', `/api/profiles/${remove!.id}`);
          profiles.reload();
        }}>
        <Text>삭제하면 되돌릴 수 없습니다.</Text>
      </FormDialog>
    </Page>
  );
}
