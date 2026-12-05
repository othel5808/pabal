// 스킬 · 외부 도구 서버 · 기능 사용 · 작업 일지 · Discord. 하네스 기능이 실제로 쓰이는지 보고, 쓰이게 만드는 화면들.
import {useState} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {CheckboxInput} from '@astryxdesign/core/CheckboxInput';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {MetadataList, MetadataListItem} from '@astryxdesign/core/MetadataList';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Table, pixel, type TableColumn} from '@astryxdesign/core/Table';
import {Text} from '@astryxdesign/core/Text';
import {TextArea} from '@astryxdesign/core/TextArea';
import {TextInput} from '@astryxdesign/core/TextInput';
import {api, useData, type Row} from '../api';
import {Block, FormDialog, Mono, Page, Pick, Time, lines} from '../ui';
import {Prose} from '../components/MyTurn';

const TRUST: Record<string, string> = {builtin: '공식', trusted: '신뢰 저장소', community: '커뮤니티', local: '이 컴퓨터'};
const VERDICT: Record<string, {label: string; variant: 'success' | 'warning' | 'error'}> = {
  safe: {label: '검사 통과', variant: 'success'},
  caution: {label: '주의 패턴', variant: 'warning'},
  dangerous: {label: '위험', variant: 'error'},
};

// ───────────────────────── 스킬 ─────────────────────────

function InstallDialog({identifier, onClose, onDone}: {identifier: string; onClose: () => void; onDone: () => void}) {
  const [info, setInfo] = useState<Row | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [force, setForce] = useState(false);
  const [started, setStarted] = useState(false);
  if (!started) {
    setStarted(true);
    api('POST', '/api/skills/inspect', {identifier}).then(setInfo, (e: Error) => setError(e.message));
  }
  const v = info ? VERDICT[info.scan.verdict] : null;
  const canForce = info && !info.allowed.ok && info.trust === 'community' && info.scan.verdict === 'caution';
  return (
    <FormDialog
      title={info ? `스킬 설치: ${info.name}` : '스킬을 받아 검사하는 중…'}
      subtitle={info ? `${info.source} · ${TRUST[info.trust] ?? info.trust} · ${info.url}` : identifier}
      isOpen
      width={760}
      onClose={onClose}
      submitLabel="설치"
      onSubmit={async () => {
        if (!info) throw new Error('아직 검사가 끝나지 않았습니다.');
        const r = await api<Row>('POST', '/api/skills/install', {identifier: info.identifier, force});
        if (!r.installed) throw new Error(r.message);
        onDone();
      }}>
      {error && <Banner status="error" title="받아 오지 못했습니다" description={error} />}
      {info && v && (
        <VStack gap={3}>
          <HStack gap={2} vAlign="center" wrap="wrap">
            <Badge variant={v.variant} label={v.label} />
            <Text type="supporting" color="secondary">{`파일 ${info.scan.files.length}개 · ${info.scan.bytes.toLocaleString()}바이트 · ${info.allowed.reason}`}</Text>
          </HStack>
          {info.description && <Text>{info.description}</Text>}
          {[...info.scan.structural.map((s: string) => `구조 문제 — ${s}`), ...info.scan.findings.slice(0, 12).map((f: Row) => `${f.severity} · ${f.category} · ${f.file}:${f.line} — ${f.match}`)].map((line: string, i: number) => (
            <Text key={i} type="supporting" color="secondary">
              {line}
            </Text>
          ))}
          {canForce && <CheckboxInput label="본문을 읽어 봤고, 주의 패턴이 있어도 설치합니다" value={force} onChange={setForce} />}
          <Block title="SKILL.md" hint="에이전트는 이 글을 그대로 따릅니다. 출처를 모르는 스킬은 읽어 본 뒤 설치하세요.">
            <Prose text={info.body.slice(0, 8000)} />
          </Block>
        </VStack>
      )}
    </FormDialog>
  );
}

export function SkillsPage() {
  const skills = useData<Row[]>('/api/skills');
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Row | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [install, setInstall] = useState<string | null>(null);
  const [direct, setDirect] = useState('');
  const [view, setView] = useState<Row | null>(null);
  const search = async () => {
    if (!q.trim()) return;
    setSearching(true);
    setError(null);
    try {
      setFound(await api<Row>('GET', `/api/skills/search?q=${encodeURIComponent(q)}`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSearching(false);
    }
  };
  const installed: TableColumn<Row>[] = [
    {key: 'name', header: '스킬', renderCell: s => (
      <VStack gap={0.5}>
        <Text weight="semibold">{s.name}</Text>
        <Text type="supporting" color="secondary" maxLines={2}>{s.description}</Text>
      </VStack>
    )},
    {key: 'category', header: '분류', width: pixel(130), renderCell: s => s.category || <Text color="secondary">-</Text>},
    {key: 'source', header: '출처', width: pixel(170), renderCell: s => (s.market ? `${s.market.source} · ${TRUST[s.market.trust_level] ?? s.market.trust_level}` : s.scope === 'project' ? '프로젝트' : '직접 만듦')},
    {key: 'loads', header: '불린 횟수', width: pixel(110), renderCell: s => (s.loads ? String(s.loads) : <Badge variant="warning" label="한 번도 안 불림" />)},
    {key: 'last_used', header: '마지막', width: pixel(110), renderCell: s => <Time ms={s.last_used} />},
    {key: 'path', header: '', width: pixel(140), align: 'end', renderCell: s => (
      <HStack gap={1} hAlign="end">
        <Button size="sm" variant="ghost" label="보기" clickAction={async () => setView(await api<Row>('GET', `/api/skills/${encodeURIComponent(s.name)}`))} />
        {s.scope === 'global' && <Button size="sm" variant="ghost" label="삭제" clickAction={async () => { await api('DELETE', `/api/skills/${encodeURIComponent(s.name)}`); skills.reload(); }} />}
      </HStack>
    )},
  ];
  const market: TableColumn<Row>[] = [
    {key: 'name', header: '스킬', renderCell: e => (
      <VStack gap={0.5}>
        <Text weight="semibold" maxLines={1}>{e.name}</Text>
        <Text type="supporting" color="secondary" maxLines={2}>{e.description}</Text>
      </VStack>
    )},
    {key: 'trust_level', header: '신뢰', width: pixel(120), renderCell: e => <Badge variant={e.trust_level === 'community' ? 'neutral' : 'info'} label={TRUST[e.trust_level] ?? e.trust_level} />},
    {key: 'source', header: '출처', width: pixel(100)},
    {key: 'identifier', header: '식별자', width: pixel(280), renderCell: e => <Mono>{e.identifier}</Mono>},
    {key: 'tags', header: '', width: pixel(110), align: 'end', renderCell: e => <Button size="sm" variant="secondary" label="검사·설치" onClick={() => setInstall(e.identifier)} />},
  ];
  const unused = (skills.data ?? []).filter(s => !s.loads).length;
  return (
    <Page title="스킬" description="되풀이해 쓰는 절차입니다. 프롬프트에는 이름과 한 줄 설명만 들어가고, 에이전트가 필요할 때 본문을 불러옵니다. 요청에 맞는 스킬은 하네스가 먼저 찾아 알려 줍니다." error={skills.error}>
      <Block title={`설치된 스킬 ${skills.data?.length ?? 0}개`} hint={unused ? `${unused}개는 한 번도 불리지 않았습니다. 설명이 “언제 쓰는지”를 말하지 않으면 에이전트가 고르지 못합니다.` : undefined}>
        <Table data={skills.data ?? []} columns={installed} idKey="path" verticalAlign="top" emptyState={<EmptyState title="설치된 스킬이 없습니다" description="아래에서 마켓을 찾아 설치하거나, 에이전트가 save_skill로 제안한 것을 작업 화면의 “내 차례”에서 승인하세요." isCompact />} />
      </Block>
      <Block title="스킬 마켓" hint="Hermes Skills Hub의 색인에서 찾습니다. 설치는 받아서 격리 → 검사 → 신뢰 등급 판정을 거칩니다. 위험 판정은 강제로도 설치되지 않습니다.">
        <VStack gap={3}>
          <HStack gap={2} vAlign="end">
            <StackItem size="fill">
              <TextInput label="찾기" value={q} onChange={setQ} onEnter={search} placeholder="예: code review, debugging, pdf" />
            </StackItem>
            <Button label="찾기" variant="primary" isLoading={searching} onClick={search} />
          </HStack>
          <HStack gap={2} vAlign="end">
            <StackItem size="fill">
              <TextInput label="식별자로 바로 설치" isOptional value={direct} onChange={setDirect} placeholder="official/devops/docker-management · anthropics/skills/pdf · hermes/<이름> · https://…/SKILL.md" />
            </StackItem>
            <Button label="검사·설치" variant="secondary" isDisabled={!direct.trim()} onClick={() => setInstall(direct.trim())} />
          </HStack>
          {error && <Banner status="error" title={error} />}
          {found && (
            <VStack gap={2}>
              <Text type="supporting" color="secondary">{`${found.total}건 중 ${found.results.length}건 · 색인: ${found.from} (${String(found.generated).slice(0, 10)})`}</Text>
              <Table data={found.results} columns={market} idKey="identifier" verticalAlign="top" emptyState={<EmptyState title="찾지 못했습니다" isCompact />} />
            </VStack>
          )}
        </VStack>
      </Block>
      {install && <InstallDialog key={install} identifier={install} onClose={() => setInstall(null)} onDone={skills.reload} />}
      <FormDialog title={view?.name ?? ''} isOpen={Boolean(view)} width={760} onClose={() => setView(null)} submitLabel="닫기" onSubmit={async () => undefined}>
        <Prose text={view?.body ?? ''} />
      </FormDialog>
    </Page>
  );
}

// ───────────────────────── 외부 도구 서버(MCP) ─────────────────────────

const MCP_STATE: Record<string, {label: string; variant: 'success' | 'warning' | 'error' | 'neutral'}> = {
  off: {label: '꺼 둠', variant: 'neutral'},
  idle: {label: '아직 연결 안 함', variant: 'neutral'},
  ready: {label: '연결됨', variant: 'success'},
  failed: {label: '연결 실패', variant: 'error'},
};
const MCP_KIND: Record<string, string> = {network: '읽기(바깥)', exec: '실행 — 승인 방식에 따라 물음', destructive: '되돌리기 어려움 — 늘 물음'};

export function McpPage() {
  const mcp = useData<Row>('/api/mcp');
  const [isAdding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const [url, setUrl] = useState('');
  const [env, setEnv] = useState('');
  const [authEnv, setAuthEnv] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const servers = (mcp.data?.servers ?? []) as Row[];
  const presets = (mcp.data?.presets ?? []) as Row[];
  const act = async (f: () => Promise<unknown>, done?: (r: unknown) => string) => {
    setError(null);
    setNote(null);
    try {
      const r = await f();
      if (done) setNote(done(r));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      mcp.reload();
    }
  };
  const columns: TableColumn<Row>[] = [
    {key: 'name', header: '서버', width: pixel(150), renderCell: s => <Text weight="semibold">{s.name}</Text>},
    {key: 'transport', header: '연결', renderCell: s => (
      <VStack gap={0.5}>
        <Mono>{s.transport === 'http' ? s.url : [s.command, ...s.args].join(' ')}</Mono>
        {(s.env.length > 0 || s.auth_env) && <Text type="supporting" color="secondary">{`넘기는 환경 변수: ${[...s.env, s.auth_env].filter(Boolean).join(', ')}`}</Text>}
      </VStack>
    )},
    {key: 'state', header: '상태', width: pixel(240), renderCell: s => (
      <VStack gap={0.5}>
        <HStack gap={2} vAlign="center">
          <Badge variant={MCP_STATE[s.state]?.variant ?? 'neutral'} label={MCP_STATE[s.state]?.label ?? s.state} />
          {s.state === 'ready' && <Text type="supporting" color="secondary">{`도구 ${s.tools.length}개`}</Text>}
        </HStack>
        {s.error && <Text type="supporting" color="secondary" maxLines={3}>{s.error}</Text>}
      </VStack>
    )},
    {key: 'id', header: '', width: pixel(230), align: 'end', renderCell: s => (
      <HStack gap={1} hAlign="end">
        <Button size="sm" variant="secondary" label="연결 시험" clickAction={() => act(() => api<Row>('POST', `/api/mcp/${s.id}/test`, {}), r => `${s.name}: 연결됐습니다 — 도구 ${(r as Row).tools.length}개`)} />
        <Button size="sm" variant="ghost" label={s.enabled ? '끄기' : '켜기'} clickAction={() => act(() => api('PATCH', `/api/mcp/${s.id}`, {enabled: !s.enabled}))} />
        <Button size="sm" variant="ghost" label="삭제" clickAction={() => act(() => api('DELETE', `/api/mcp/${s.id}`))} />
      </HStack>
    )},
  ];
  const tools: Row[] = servers.flatMap(s => (s.tools as Row[]).map(t => ({...t, server: s.name})));
  const toolColumns: TableColumn<Row>[] = [
    {key: 'tool', header: '도구', width: pixel(300), renderCell: t => <Mono>{t.tool}</Mono>},
    {key: 'kind', header: '승인', width: pixel(230), renderCell: t => <Text type="supporting">{MCP_KIND[t.kind] ?? t.kind}</Text>},
    {key: 'description', header: '설명', renderCell: t => <Text type="supporting" color="secondary" maxLines={2}>{t.description}</Text>},
  ];
  return (
    <Page
      title="외부 도구"
      description="MCP 서버를 붙여 에이전트의 도구를 늘립니다(브라우저 조작 등). 붙인 서버의 도구도 다른 도구와 같은 승인 판정을 지나고, 서버가 돌려준 글은 지시가 아니라 자료로 다룹니다."
      error={mcp.error}
      actions={<Button label="서버 추가" variant="primary" onClick={() => setAdding(true)} />}>
      {error && <Banner status="error" title={error} />}
      {note && <Banner status="success" title={note} />}
      <Block title={`서버 ${servers.length}개`} hint="켜 둔 서버는 대화가 시작될 때 연결합니다. 연결에 실패한 서버는 그 대화에서 빠지고 1분 뒤 다시 시도합니다.">
        <Table data={servers} columns={columns} idKey="id" verticalAlign="top" emptyState={<EmptyState title="붙인 서버가 없습니다" description="‘서버 추가’에서 묶음을 고르거나 명령·주소를 적으세요." isCompact />} />
      </Block>
      {presets.length > 0 && (
        <Block title="바로 붙일 수 있는 묶음">
          <VStack gap={2}>
            {presets.map(p => (
              <HStack key={p.name} gap={3} vAlign="center">
                <StackItem size="fill">
                  <VStack gap={0.5}>
                    <Text weight="semibold">{p.name}</Text>
                    <Text type="supporting" color="secondary">{p.about}</Text>
                    <Mono>{p.command}</Mono>
                  </VStack>
                </StackItem>
                <Button label={servers.some(s => s.name === p.name) ? '붙어 있음' : '붙이기'} variant="secondary" isDisabled={servers.some(s => s.name === p.name)} clickAction={() => act(() => api('POST', '/api/mcp', {name: p.name, preset: p.name}), () => `${p.name} 서버를 붙였습니다. ‘연결 시험’으로 확인하세요(처음에는 받느라 시간이 걸립니다).`)} />
              </HStack>
            ))}
          </VStack>
        </Block>
      )}
      <Block title={`쓸 수 있는 도구 ${tools.length}개`} hint="연결된 서버가 내놓은 도구입니다. 서버가 ‘읽기 전용’이라고 밝힌 도구만 묻지 않고 쓰고, 나머지는 명령 실행과 같게 다룹니다.">
        <Table data={tools} columns={toolColumns} idKey="tool" verticalAlign="top" emptyState={<EmptyState title="연결된 도구가 없습니다" description="서버를 붙이고 ‘연결 시험’을 누르면 여기에 나옵니다." isCompact />} />
      </Block>
      <FormDialog
        title="도구 서버 추가"
        subtitle="이 컴퓨터에서 띄우는 명령이나, 원격 서버의 주소 가운데 하나를 적습니다."
        isOpen={isAdding}
        width={620}
        onClose={() => setAdding(false)}
        submitLabel="추가"
        onSubmit={async () => {
          await api('POST', '/api/mcp', {name: name.trim(), command: command.trim() || undefined, url: url.trim() || undefined, env: lines(env), auth_env: authEnv.trim() || undefined});
          setName('');
          setCommand('');
          setUrl('');
          setEnv('');
          setAuthEnv('');
          mcp.reload();
        }}>
        <TextInput label="이름" value={name} onChange={setName} description="영문 소문자·숫자·하이픈. 도구 이름 앞에 붙습니다(mcp__이름__도구)." placeholder="browser" />
        <TextInput label="명령" isOptional value={command} onChange={setCommand} description="이 컴퓨터에서 띄울 서버의 명령 한 줄. 셸을 거치지 않고 그대로 실행합니다." placeholder="npx -y @playwright/mcp@latest" />
        <TextInput label="주소" isOptional value={url} onChange={setUrl} description="원격 서버(HTTP)를 쓸 때. 명령과 주소 중 하나만 적습니다." placeholder="https://example.com/mcp" />
        <TextArea label="서버에 넘길 환경 변수 이름" isOptional value={env} onChange={setEnv} description="한 줄에 하나, 이름만 적습니다(값은 적지 않습니다). iris serve 를 띄운 셸에 있는 값이 서버 프로세스로 넘어갑니다. 적지 않은 변수는 넘어가지 않습니다." placeholder="GITHUB_TOKEN" />
        <TextInput label="인증 토큰이 든 환경 변수 이름" isOptional value={authEnv} onChange={setAuthEnv} description="주소 방식에서 Authorization 머리에 실을 토큰. 이름만 적습니다. Iris는 토큰을 저장하지 않습니다." placeholder="EXAMPLE_MCP_TOKEN" />
      </FormDialog>
    </Page>
  );
}

// ───────────────────────── 기능 사용 · 작업 일지 ─────────────────────────

export function UsagePage() {
  const [days, setDays] = useState<string | null>('30');
  const usage = useData<Row>(`/api/usage?days=${days ?? '30'}`);
  const journal = useData<Row[]>('/api/journal');
  const u = usage.data;
  const features: TableColumn<Row>[] = [
    {key: 'feature', header: '기능', renderCell: f => (f.feature.startsWith('하네스 자동') ? <HStack gap={2} vAlign="center"><Badge variant="info" label="자동" /><Text>{f.feature.replace('하네스 자동: ', '')}</Text></HStack> : f.feature)},
    {key: 'calls', header: '호출', width: pixel(100), align: 'end'},
    {key: 'sessions', header: '쓴 세션', width: pixel(100), align: 'end'},
    {key: 'share', header: '세션 비율', width: pixel(160), renderCell: f => (f.calls === 0 ? <Badge variant="warning" label="안 쓰임" /> : `${f.share}%`)},
  ];
  const entries: TableColumn<Row>[] = [
    {key: 'created_at', header: '때', width: pixel(110), renderCell: j => <Time ms={j.created_at} />},
    {key: 'project_name', header: '프로젝트', width: pixel(120), renderCell: j => j.project_name ?? '-'},
    {key: 'outcome', header: '결과', width: pixel(200)},
    {key: 'title', header: '한 일', renderCell: j => (
      <VStack gap={0.5}>
        <Text weight="semibold" maxLines={1}>{j.title}</Text>
        <Text type="supporting" color="secondary" maxLines={2}>{j.summary}</Text>
      </VStack>
    )},
  ];
  return (
    <Page
      title="기능 사용"
      description="하네스 기능이 실제로 쓰였는지를 기록으로 봅니다. ‘자동’은 모델이 부르지 않아도 하네스가 직접 한 일입니다(맞는 스킬 안내, 남은 진행 단계 돌려보냄, 시스템 검증, 회고)."
      error={usage.error}
      actions={<Pick label="기간" isLabelHidden variant="secondary" options={[{value: '7', label: '최근 7일'}, {value: '30', label: '최근 30일'}, {value: '90', label: '최근 90일'}]} value={days} onChange={setDays} />}>
      <MetadataList>
        <MetadataListItem label="대화·작업 세션">{u ? String(u.sessions) : '…'}</MetadataListItem>
        <MetadataListItem label="세션당 도구 호출">{u ? String(u.calls_per_session) : '…'}</MetadataListItem>
      </MetadataList>
      <Block title="기능별">
        <Table data={u?.features ?? []} columns={features} idKey="feature" emptyState={<EmptyState title="아직 기록이 없습니다" isCompact />} />
      </Block>
      <Block title="작업 일지" hint="끝난 요청·작업이 한 줄씩 남습니다. 같은 프로젝트의 다음 세션은 최근 일지를 프롬프트로 받고, 자세한 내용은 recall로 찾습니다.">
        <Table data={journal.data ?? []} columns={entries} idKey="id" verticalAlign="top" emptyState={<EmptyState title="일지가 없습니다" description="파일을 바꾼 대화나 큐 작업이 끝나면 쌓입니다." isCompact />} />
      </Block>
    </Page>
  );
}

// ───────────────────────── Discord ─────────────────────────

export function DiscordPage() {
  const cfg = useData<Row>('/api/discord');
  const projects = useData<Row[]>('/api/projects');
  const profiles = useData<Row[]>('/api/profiles');
  const [users, setUsers] = useState<string | null>(null);
  const [tokenEnv, setTokenEnv] = useState<string | null>(null);
  const [notify, setNotify] = useState<string | null>(null);
  const [channel, setChannel] = useState('');
  const [project, setProject] = useState<string | null>(null);
  const [profile, setProfile] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const c = cfg.data;
  if (!c) return <Page title="Discord" error={cfg.error}>{null}</Page>;
  const save = async (patch: Row) => {
    setError(null);
    try {
      await api('PATCH', '/api/discord', patch);
      setUsers(null);
      setTokenEnv(null);
      setNotify(null);
      cfg.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const pname = (id: string) => projects.data?.find(p => p.id === id)?.name ?? id;
  const native = (profiles.data ?? []).filter(p => p.runner === 'native');
  const conn = c.connection;
  const bindings: TableColumn<Row>[] = [
    {key: 'channel_id', header: '채널 ID', renderCell: b => <Mono>{b.channel_id}</Mono>},
    {key: 'project_id', header: '프로젝트', renderCell: b => pname(b.project_id)},
    {key: 'profile_id', header: '프로필', renderCell: b => (b.profile_id ? profiles.data?.find(p => p.id === b.profile_id)?.name ?? '?' : <Text color="secondary">프로젝트 기본</Text>)},
    {key: 'x', header: '', width: pixel(90), align: 'end', renderCell: b => <Button size="sm" variant="ghost" label="끊기" clickAction={() => save({bindings: c.bindings.filter((x: Row) => x.channel_id !== b.channel_id)})} />},
  ];
  return (
    <Page title="Discord" description="채널이나 DM에 쓴 글을 지시로 받고, 답과 확인 요청을 보내고, 버튼으로 승인을 받습니다. 공개 웹훅 없이 이 컴퓨터가 밖으로 여는 연결만 씁니다. 작업 화면의 “내 차례”가 정본이고 Discord는 사본입니다." width={900} error={cfg.error}>
      {error && <Banner status="error" title={error} />}
      <Block title="연결" hint="설정을 바꾼 뒤에는 iris serve 를 다시 시작해야 적용됩니다.">
        <VStack gap={3}>
          <MetadataList>
            <MetadataListItem label="상태">
              <HStack gap={2} vAlign="center" wrap="wrap">
                <Badge variant={c.enabled ? (conn?.connected ? 'success' : 'warning') : 'neutral'} label={!c.enabled ? '꺼짐' : conn?.connected ? `연결됨${conn.user ? ` (${conn.user})` : ''}` : '연결 안 됨'} />
                {c.enabled && conn?.error && <Text color="secondary">{conn.error}</Text>}
              </HStack>
            </MetadataListItem>
            <MetadataListItem label="봇 토큰">
              <HStack gap={2} vAlign="center" wrap="wrap">
                <Text>환경 변수</Text>
                <Mono>{c.token_env}</Mono>
                <Badge variant={c.token_present ? 'success' : 'warning'} label={c.token_present ? '서버 프로세스에 있음' : '서버 프로세스에 없음'} />
              </HStack>
            </MetadataListItem>
          </MetadataList>
          <CheckboxInput label="Discord 연동 켜기" value={Boolean(c.enabled)} onChange={on => save({enabled: on})} />
          <TextInput label="토큰이 든 환경 변수 이름" value={tokenEnv ?? c.token_env} onChange={setTokenEnv} description="토큰 값은 여기에 적지 않습니다. iris serve 를 띄우는 셸에 이 이름으로 토큰을 넣어 두세요. Iris는 토큰을 저장하지 않습니다." />
          <TextArea label="허용 사용자 ID" value={users ?? c.allowed_user_ids.join('\n')} onChange={setUsers} description="한 줄에 하나. 여기 적힌 사람만 지시하고 버튼을 누를 수 있습니다. 비어 있으면 아무도 못 합니다. 이름이나 역할은 보지 않습니다. (Discord 설정 → 고급 → 개발자 모드 → 내 프로필에서 ‘사용자 ID 복사’)" placeholder="123456789012345678" />
          <TextInput label="알림 채널 ID" isOptional value={notify ?? c.notify_channel_id ?? ''} onChange={setNotify} description="프로젝트에 묶이지 않은 확인 요청(계정 재로그인 등)을 보낼 곳. 비우면 허용 사용자에게 DM으로 보냅니다." />
          <HStack>
            <Button label="저장" variant="primary" isDisabled={users === null && tokenEnv === null && notify === null} clickAction={() => save({allowed_user_ids: users === null ? undefined : lines(users), token_env: tokenEnv ?? undefined, notify_channel_id: notify === null ? undefined : notify.trim() || null})} />
          </HStack>
        </VStack>
      </Block>
      <Block title="채널 연결" hint="연결한 채널에 쓴 글만 지시가 됩니다. 한 채널은 한 프로젝트에 묶이고, 채널마다 대화 하나가 이어집니다(!new 로 새 대화).">
        <VStack gap={3}>
          <Table data={c.bindings} columns={bindings} idKey="channel_id" emptyState={<EmptyState title="연결된 채널이 없습니다" isCompact />} />
          <HStack gap={2} vAlign="end">
            <TextInput label="채널 ID" value={channel} onChange={setChannel} placeholder="채널을 오른쪽 클릭 → 채널 ID 복사" />
            <Pick label="프로젝트" options={(projects.data ?? []).map(p => ({value: p.id, label: p.name}))} value={project} onChange={setProject} />
            <Pick label="프로필" options={native.map(p => ({value: p.id, label: p.name}))} value={profile} onChange={setProfile} hasClear placeholder="프로젝트 기본" />
            <Button label="연결" variant="secondary" isDisabled={!channel.trim() || !project} clickAction={async () => { await save({bindings: [...c.bindings.filter((x: Row) => x.channel_id !== channel.trim()), {channel_id: channel.trim(), project_id: project, profile_id: profile}]}); setChannel(''); }} />
          </HStack>
        </VStack>
      </Block>
      <Block title="DM" hint="봇에게 DM으로 보낸 지시를 처리할 프로젝트입니다. 비우면 DM 지시는 받지 않습니다.">
        <HStack gap={2} vAlign="end">
          <Pick label="프로젝트" options={(projects.data ?? []).map(p => ({value: p.id, label: p.name}))} value={c.dm_project_id} onChange={v => save({dm_project_id: v})} hasClear placeholder="받지 않음" />
          <Pick label="프로필" options={native.map(p => ({value: p.id, label: p.name}))} value={c.dm_profile_id} onChange={v => save({dm_profile_id: v})} hasClear placeholder="프로젝트 기본" />
        </HStack>
      </Block>
      <Block title="채널에서 쓸 수 있는 명령">
        <Prose text={'!new [지시] — 새 대화 시작\n!stop — 돌고 있는 요청 멈춤\n!status — 작업·확인 요청 현황\n!task 제목 (다음 줄부터 내용) — 작업 큐에 바로 넣기\n!help — 안내'} />
      </Block>
    </Page>
  );
}
