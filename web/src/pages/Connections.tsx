// 연결 계정: 캘린더 · 메일 서버에 붙는 계정(CalDAV · IMAP · SMTP). AI 모델용 "AI 계정" 화면과는 다르다.
// 비밀값(앱 비밀번호)은 가려진 칸으로 받아 비밀값 넣기 API로만 보낸다. 주소 · 브라우저 저장소 · 기록에 남기지 않고,
// 보내면 칸을 비운다(대화상자를 닫으면 값도 사라진다). 저장된 비밀값은 다시 보여 주지 않는다 — 있음/없음만.
import {useState} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Card} from '@astryxdesign/core/Card';
import {NumberInput} from '@astryxdesign/core/NumberInput';
import {Switch} from '@astryxdesign/core/Switch';
import {Text} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {api, go, useData, type Row} from '../api';
import {Block, FormDialog, Mono, Page, Pick, Time} from '../ui';

const STATUS: Record<string, {label: string; variant: 'success' | 'error' | 'neutral'}> = {
  ok: {label: '정상', variant: 'success'},
  login_required: {label: '로그인 필요', variant: 'error'},
  disabled: {label: '꺼 둠', variant: 'neutral'},
};
const AUTH: Record<string, string> = {app_password: '앱 비밀번호', oauth: 'OAuth'};
const KINDS = [
  {key: 'imap', label: 'IMAP(메일 읽기)', uses: 'mail'},
  {key: 'smtp', label: 'SMTP(메일 보내기)', uses: 'mail'},
  {key: 'caldav', label: 'CalDAV(캘린더)', uses: 'calendar'},
] as const;
type Kind = (typeof KINDS)[number]['key'];
const SECURITY: Record<Kind, {value: string; label: string}[]> = {
  imap: [{value: 'tls', label: 'TLS(SSL)'}, {value: 'starttls', label: 'STARTTLS'}, {value: 'none', label: '암호화 없음(이 컴퓨터 안의 서버만)'}],
  smtp: [{value: 'tls', label: 'TLS(SSL)'}, {value: 'starttls', label: 'STARTTLS'}, {value: 'none', label: '암호화 없음(이 컴퓨터 안의 서버만)'}],
  caldav: [{value: 'tls', label: 'HTTPS'}, {value: 'none', label: 'HTTP(이 컴퓨터 안의 서버만)'}],
};
const PERM_ACTIONS: {key: string; label: string}[] = [
  {key: 'event_create', label: '내 일정 만들기'},
  {key: 'event_update', label: '내 일정 고치기'},
  {key: 'event_invite', label: '초대 보내기(참석자가 있는 일정)'},
  {key: 'event_delete', label: '일정 지우기'},
  {key: 'mail_draft', label: '메일 초안 쓰기'},
  {key: 'mail_send', label: '메일 보내기'},
  {key: 'mail_delete', label: '메일 지우기'},
];
const PERM_LEVELS = [
  {value: 'auto', label: '자동'},
  {value: 'approve', label: '승인 후'},
  {value: 'deny', label: '안 함'},
];
/** 승인 없이(자동)로 둘 수 없는 동작: 다른 사람에게 알림이 가는 초대, 일정 지우기, 메일 보내기 · 지우기. */
const NO_AUTO = new Set(['event_invite', 'event_delete', 'mail_send', 'mail_delete']);
/** 승인 단계가 없는 동작: 메일 초안 쓰기(보내지 않는다) — 자동 또는 안 함. */
const NO_APPROVE = new Set(['mail_draft']);
const APP_PASSWORD_HINT =
  '앱 비밀번호는 서비스의 보안 설정(보통 2단계 인증을 켠 뒤 “앱 비밀번호” 항목)에서 이 용도로 따로 발급받는 비밀번호입니다. 평소 로그인 비밀번호를 넣지 마세요.';

interface ServerFields {
  host: string;
  port: number | null;
  security: string | null;
}

function ConnectionDialog({conn, presets, onClose, onSaved}: {conn: Row | null; presets: Row[]; onClose: () => void; onSaved: (c: Row, created: boolean) => void}) {
  const editing = Boolean(conn);
  const [preset, setPreset] = useState<string | null>(conn?.preset ?? 'naver');
  const [name, setName] = useState<string>(conn?.name ?? '');
  const [username, setUsername] = useState<string>(conn?.username ?? '');
  const p = presets.find(x => x.name === preset);
  const [mail, setMail] = useState<boolean>(conn ? conn.mail : preset !== 'fake');
  const [calendar, setCalendar] = useState<boolean>(conn ? conn.calendar : !p?.caldav_oauth_only);
  const [auth, setAuth] = useState<string | null>(conn?.auth ?? 'app_password');
  const [enabled, setEnabled] = useState<boolean>(conn ? conn.status !== 'disabled' : true);
  const fromConn = (k: Kind): ServerFields => ({host: conn?.[`${k}_host`] ?? '', port: conn?.[`${k}_port`] ?? null, security: conn?.[`${k}_security`] ?? null});
  const fromPreset = (pr: Row | undefined, k: Kind): ServerFields => ({host: pr?.[k]?.host ?? '', port: pr?.[k]?.port ?? null, security: pr?.[k]?.security ?? 'tls'});
  const [servers, setServers] = useState<Record<Kind, ServerFields>>({imap: conn ? fromConn('imap') : fromPreset(p, 'imap'), smtp: conn ? fromConn('smtp') : fromPreset(p, 'smtp'), caldav: conn ? fromConn('caldav') : fromPreset(p, 'caldav')});
  const isFake = preset === 'fake';

  const pickPreset = (v: string | null) => {
    setPreset(v);
    const pr = presets.find(x => x.name === v);
    // 미리 설정을 고르면 서버 주소를 채운다(직접 입력은 비운다).
    setServers({imap: fromPreset(pr, 'imap'), smtp: fromPreset(pr, 'smtp'), caldav: fromPreset(pr, 'caldav')});
    setMail(v !== 'fake');
    setCalendar(!(pr?.caldav_oauth_only && auth !== 'oauth'));
  };
  const setServer = (k: Kind, patch: Partial<ServerFields>) => setServers(s => ({...s, [k]: {...s[k], ...patch}}));

  const submit = async () => {
    const body: Row = {name, username: username.trim() || null, mail, calendar, auth};
    if (!isFake)
      for (const k of KINDS) {
        if (!(k.uses === 'mail' ? mail : calendar)) continue;
        const s = servers[k.key];
        body[`${k.key}_host`] = s.host.trim() || null;
        body[`${k.key}_port`] = s.port;
        body[`${k.key}_security`] = s.security;
      }
    if (editing) onSaved(await api('PATCH', `/api/connections/${conn!.id}`, {...body, enabled}), false);
    else onSaved(await api('POST', '/api/connections', {...body, preset}), true);
  };

  return (
    <FormDialog
      title={editing ? `연결 계정 고치기: ${conn!.name}` : '연결 계정 추가'}
      subtitle={editing ? `서비스: ${presets.find(x => x.name === conn!.preset)?.label ?? conn!.preset} (바꿀 수 없습니다)` : '서비스를 고르면 서버 주소가 채워집니다. 비밀값(앱 비밀번호)은 저장한 뒤 따로 넣습니다.'}
      isOpen
      onClose={onClose}
      width={600}
      onSubmit={submit}>
      {!editing && <Pick label="서비스" options={presets.map(x => ({value: x.name, label: x.label}))} value={preset} onChange={pickPreset} description={isFake ? '가짜 서버: 어디에도 접속하지 않습니다. 화면 확인 · 시험용입니다.' : undefined} />}
      <TextInput label="표시 이름" value={name} onChange={setName} isRequired placeholder="예: 네이버 개인, 회사 메일" />
      {!isFake && <TextInput label="아이디" value={username} onChange={setUsername} placeholder="보통 메일 주소 전체" autoComplete="off" />}
      <HStack gap={4} wrap="wrap">
        <Switch label="메일" value={mail} onChange={setMail} description="메일 읽기 · 보내기는 뒤 단계에서 붙습니다" />
        <Switch label="캘린더" value={calendar} onChange={setCalendar} />
        {editing && <Switch label="켜 둠" value={enabled} onChange={setEnabled} description="끄면 동기화하지 않습니다" />}
      </HStack>
      {!isFake && (
        <Pick
          label="로그인 방식"
          options={[{value: 'app_password', label: '앱 비밀번호'}, {value: 'oauth', label: 'OAuth (아직 연결되지 않음 — 뒤 단계)'}]}
          value={auth}
          onChange={setAuth}
          description={p?.caldav_oauth_only && calendar ? `${p.label} 캘린더(CalDAV)는 OAuth로만 로그인됩니다. 앱 비밀번호로는 캘린더를 끄세요.` : undefined}
        />
      )}
      {!isFake &&
        KINDS.filter(k => (k.uses === 'mail' ? mail : calendar)).map(k => (
          <VStack key={k.key} gap={2}>
            <Text type="label">{k.label}</Text>
            <HStack gap={2} wrap="wrap" vAlign="end">
              <TextInput label="서버 주소" value={servers[k.key].host} onChange={v => setServer(k.key, {host: v})} placeholder="호스트 이름만(https:// 없이)" />
              <NumberInput label="포트" value={servers[k.key].port} onChange={v => setServer(k.key, {port: v})} />
              <Pick label="보안" options={SECURITY[k.key]} value={servers[k.key].security} onChange={v => setServer(k.key, {security: v})} />
            </HStack>
          </VStack>
        ))}
    </FormDialog>
  );
}

/**
 * 비밀값 넣기. 값은 이 대화상자 안에서만 잠깐 들고 있다가, 보내면 바로 비운다(실패해도 비운다).
 * 주소 · 브라우저 저장소 · 콘솔에 쓰지 않는다. 비밀번호 관리자가 채우거나 저장하지 않게 autocomplete를 끈다.
 */
function SecretDialog({conn, onClose}: {conn: Row; onClose: () => void}) {
  const [secret, setSecret] = useState('');
  return (
    <FormDialog
      title={`비밀값 넣기: ${conn.name}`}
      subtitle={conn.has_secret ? '이미 넣어 둔 비밀값이 있습니다. 새 값을 넣으면 바뀝니다(저장된 값은 보여 주지 않습니다).' : '아직 넣은 비밀값이 없습니다.'}
      isOpen
      onClose={() => {
        setSecret('');
        onClose();
      }}
      submitLabel="넣기"
      onSubmit={async () => {
        const value = secret;
        setSecret('');
        await api('PUT', `/api/connections/${conn.id}/secret`, {secret: value});
      }}>
      <Banner status="info" title="앱 비밀번호란" description={APP_PASSWORD_HINT} />
      <TextInput label="앱 비밀번호" type="password" value={secret} onChange={setSecret} isRequired hasAutoFocus autoComplete="off" description="이 컴퓨터의 키체인에만 저장합니다. Iris DB · 기록 · 에이전트에게 가는 글에는 들어가지 않습니다." />
    </FormDialog>
  );
}

function PermissionsDialog({conn, onClose}: {conn: Row; onClose: () => void}) {
  const [perms, setPerms] = useState<Row>({...conn.permissions});
  return (
    <FormDialog
      title={`에이전트 쓰기 권한: ${conn.name}`}
      subtitle="에이전트가 이 계정으로 할 수 있는 쓰기. 자동은 바로, 승인 후는 확인함에서 승인해야 실행됩니다. 읽기(일정 보기)는 늘 됩니다."
      isOpen
      onClose={onClose}
      onSubmit={() => api('PATCH', `/api/connections/${conn.id}`, {permissions: perms})}>
      {PERM_ACTIONS.map(a => (
        // 초대 · 일정 지우기는 더 조일 수만 있다(승인 없이 둘 수 없다).
        <Pick key={a.key} label={a.label} options={PERM_LEVELS.filter(l => !(NO_AUTO.has(a.key) && l.value === 'auto') && !(NO_APPROVE.has(a.key) && l.value === 'approve'))} value={perms[a.key] ?? null} onChange={v => v && setPerms(p => ({...p, [a.key]: v}))} />
      ))}
      <Button label="기본값으로" variant="ghost" onClick={() => setPerms({event_create: 'auto', event_update: 'auto', event_invite: 'approve', event_delete: 'approve', mail_draft: 'auto', mail_send: 'approve', mail_delete: 'approve'})} />
    </FormDialog>
  );
}

function TestResult({r}: {r: Row}) {
  const mail = Array.isArray(r.mailboxes);
  if (r.ok && mail)
    return <Banner status="success" title={`${r.name}: 메일(IMAP) 접속됨 — 메일함 ${r.mailboxes.length}개`} description={r.mailboxes.map((b: Row) => b.name).join(', ') || '메일함이 없습니다.'} />;
  if (r.ok)
    return (
      <Banner status="success" title={`${r.name}: 접속됨 — 캘린더 ${r.calendars.length}개`} description={r.calendars.map((c: Row) => `${c.name}${c.read_only ? '(읽기 전용)' : ''}`).join(', ') || '보이는 캘린더가 없습니다.'} />
    );
  return (
    <Banner status="error" title={`${r.name}${mail ? ' 메일' : ''}: ${r.error?.kind_ko ?? '접속 실패'}`} collapsible={false}>
      <VStack gap={1}>
        <Text wordBreak="break-word">{r.error?.message}</Text>
        <Text type="supporting" wordBreak="break-word">{`다음: ${r.error?.next ?? ''}`}</Text>
      </VStack>
    </Banner>
  );
}

export function ConnectionsPage() {
  const conns = useData<Row[]>('/api/connections');
  const presets = useData<Row[]>('/api/connection-presets');
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  const [secretFor, setSecretFor] = useState<Row | null>(null);
  const [permsFor, setPermsFor] = useState<Row | null>(null);
  const [remove, setRemove] = useState<Row | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, Row | 'running'>>({});
  const presetLabel = (name: string) => presets.data?.find(p => p.name === name)?.label ?? name;

  /** 접속 시험: 캘린더(CalDAV) 또는 메일(IMAP 로그인 · 메일함 목록). 결과는 계정 · 종류마다 따로 보인다. */
  const runTest = async (c: Row, kind: 'calendar' | 'mail' = 'calendar') => {
    const key = kind === 'mail' ? `${c.id}:mail` : c.id;
    setTests(t => ({...t, [key]: 'running'}));
    try {
      const r = await api<Row>('POST', `/api/connections/${c.id}/${kind === 'mail' ? 'test-mail' : 'test'}`, {});
      setTests(t => ({...t, [key]: r}));
    } catch (e) {
      setTests(t => ({...t, [key]: {ok: false, name: c.name, ...(kind === 'mail' ? {mailboxes: []} : {}), error: {kind_ko: '접속 시험 실패', message: (e as Error).message, next: ''}}}));
    }
  };

  /** 계정 하나: 좁은 화면에서도 깨지지 않게 표 대신 카드로 둔다(단추는 줄을 바꿔 감싼다). */
  const card = (c: Row) => (
    <Card key={c.id} padding={3}>
      <VStack gap={2}>
        <HStack gap={2} vAlign="center" wrap="wrap">
          <StackItem size="fill">
            <VStack gap={0.5}>
              <Text weight="semibold" wordBreak="break-word">{c.name}</Text>
              <Text type="supporting" color="secondary" wordBreak="break-word">{[presetLabel(c.preset), c.username, AUTH[c.auth] ?? c.auth].filter(Boolean).join(' · ')}</Text>
            </VStack>
          </StackItem>
          <HStack gap={1} wrap="wrap">
            <Badge variant={STATUS[c.status]?.variant ?? 'neutral'} label={STATUS[c.status]?.label ?? c.status} />
            <Badge variant={c.has_secret ? 'success' : 'warning'} label={c.has_secret ? '비밀값 있음' : '비밀값 없음'} />
          </HStack>
        </HStack>
        <HStack gap={2} vAlign="center" wrap="wrap">
          <Text type="supporting" color="secondary">{`쓰는 기능: ${[c.calendar ? '캘린더' : '', c.mail ? '메일' : ''].filter(Boolean).join(' · ')}`}</Text>
          {c.calendar && (
            <HStack gap={1} vAlign="center">
              <Text type="supporting" color="secondary">· 마지막 동기화</Text>
              <Time ms={c.last_sync_at} />
            </HStack>
          )}
        </HStack>
        {c.mail && (
          <HStack gap={1} vAlign="center" wrap="wrap">
            <Text type="supporting" color="secondary">메일 마지막 동기화</Text>
            <Time ms={c.mail_last_sync_at} />
          </HStack>
        )}
        {c.last_sync_error && <Text type="supporting" color="secondary" wordBreak="break-word">{`동기화 오류: ${c.last_sync_error}`}</Text>}
        {c.mail_last_sync_error && <Text type="supporting" color="secondary" wordBreak="break-word">{`메일 동기화 오류: ${c.mail_last_sync_error}`}</Text>}
        <HStack gap={1} wrap="wrap">
          <Button size="sm" variant={c.has_secret ? 'secondary' : 'primary'} label={c.has_secret ? '비밀값 바꾸기' : '비밀값 넣기'} onClick={() => setSecretFor(c)} />
          {c.calendar && <Button size="sm" variant="secondary" label={c.mail ? '캘린더 접속 시험' : '접속 시험'} isLoading={tests[c.id] === 'running'} onClick={() => runTest(c)} />}
          {c.mail && <Button size="sm" variant="secondary" label="메일 접속 시험" isLoading={tests[`${c.id}:mail`] === 'running'} onClick={() => runTest(c, 'mail')} />}
          <Button size="sm" variant="ghost" label="에이전트 권한" onClick={() => setPermsFor(c)} />
          <Button size="sm" variant="ghost" label="고치기" onClick={() => setEdit(c)} />
          <Button size="sm" variant="ghost" label="지우기" onClick={() => setRemove(c)} />
        </HStack>
      </VStack>
    </Card>
  );

  const results = Object.values(tests).filter((r): r is Row => r !== 'running');

  return (
    <Page
      title="연결 계정"
      description="캘린더 · 메일 서버에 붙는 계정입니다(CalDAV · IMAP · SMTP). AI 모델용 계정은 “AI 계정” 화면에 있습니다."
      error={conns.error}
      actions={<Button label="연결 계정 추가" variant="primary" onClick={() => setEdit('new')} />}>
      <Banner status="info" title="앱 비밀번호" description={APP_PASSWORD_HINT} />
      {notice && <Banner status="success" title={notice} isDismissable onDismiss={() => setNotice(null)} />}
      {results.map(r => (
        <TestResult key={`${r.connection_id ?? r.name}${Array.isArray(r.mailboxes) ? ':mail' : ''}`} r={r} />
      ))}
      {!conns.data ? (
        <EmptyState title="읽는 중…" isCompact />
      ) : conns.data.length === 0 ? (
        <EmptyState title="연결 계정이 없습니다" description="캘린더 · 메일 서버 계정을 추가하세요. 화면을 시험해 보려면 서비스로 “가짜(시험용)”를 고르세요." actions={<Button label="연결 계정 추가" variant="primary" onClick={() => setEdit('new')} />} />
      ) : (
        <VStack gap={3}>{conns.data.map(card)}</VStack>
      )}
      <Block title="일정 보기" hint="동기화한 캘린더의 일정은 일정 화면에 모입니다.">
        <HStack>
          <Button label="일정 화면으로" variant="secondary" onClick={() => go('calendar')} />
        </HStack>
      </Block>
      {edit && (
        <ConnectionDialog
          key={edit === 'new' ? 'new' : edit.id}
          conn={edit === 'new' ? null : edit}
          presets={presets.data ?? []}
          onClose={() => setEdit(null)}
          onSaved={(c, created) => {
            setNotice(created ? `“${c.name}”을(를) 추가했습니다. 이제 “비밀값 넣기”로 앱 비밀번호를 넣으세요.` : `“${c.name}”을(를) 고쳤습니다.`);
            conns.reload();
          }}
        />
      )}
      {secretFor && (
        <SecretDialog
          key={secretFor.id}
          conn={secretFor}
          onClose={() => {
            setSecretFor(null);
            conns.reload();
          }}
        />
      )}
      {permsFor && <PermissionsDialog key={permsFor.id} conn={permsFor} onClose={() => setPermsFor(null)} />}
      {remove && (
        <FormDialog
          title={`연결 계정 “${remove.name}” 지우기`}
          subtitle="이 계정과 키체인의 비밀값, 이 계정에서 가져온 캘린더 · 일정 사본을 지웁니다. 서버에 있는 일정 자체는 건드리지 않습니다."
          isOpen
          onClose={() => setRemove(null)}
          submitLabel="지우기"
          isDestructive
          onSubmit={async () => {
            await api('DELETE', `/api/connections/${remove.id}`);
            setNotice(null);
            conns.reload();
          }}>
          <Text>
            정말 지울까요? 다시 쓰려면 새로 추가하고 비밀값도 다시 넣어야 합니다. <Mono>{remove.id}</Mono>
          </Text>
        </FormDialog>
      )}
    </Page>
  );
}
