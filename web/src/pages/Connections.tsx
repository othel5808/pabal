// 연결 계정: 캘린더 · 메일 서버에 붙는 계정(CalDAV · IMAP · SMTP). AI 모델용 "AI 계정" 화면과는 다르다.
// 비밀값(앱 비밀번호)은 가려진 칸으로 받아 비밀값 넣기 API로만 보낸다. 주소 · 브라우저 저장소 · 기록에 남기지 않고,
// 보내면 칸을 비운다(대화상자를 닫으면 값도 사라진다). 저장된 비밀값은 다시 보여 주지 않는다 — 있음/없음만.
// OAuth 계정(5b단계 — Google): "로그인" → 로그인 주소(새 창으로 열기 · 복사) + 돌아온 주소 붙여넣기 칸 + 진행 상태.
// 서버가 다른 컴퓨터에 있어도 되게, 로그인 뒤 "연결할 수 없음" 화면의 주소를 붙여 넣는 길을 늘 함께 보여 준다.
import {useEffect, useState} from 'react';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {Layout, LayoutContent, LayoutFooter} from '@astryxdesign/core/Layout';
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
import {Block, FormDialog, Mono, Page, Pick, Time, fmtClock} from '../ui';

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
  const [calendar, setCalendar] = useState<boolean>(conn ? conn.calendar : !(p?.caldav_oauth_only && (p?.default_auth ?? 'app_password') !== 'oauth'));
  const [auth, setAuth] = useState<string | null>(conn?.auth ?? p?.default_auth ?? 'app_password');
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
    // 미리 설정의 기본 로그인 방식(Gmail은 OAuth)을 따른다.
    const nextAuth = pr?.default_auth ?? 'app_password';
    setAuth(nextAuth);
    setCalendar(!(pr?.caldav_oauth_only && nextAuth !== 'oauth'));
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
      subtitle={editing ? `서비스: ${presets.find(x => x.name === conn!.preset)?.label ?? conn!.preset} (바꿀 수 없습니다)` : '서비스를 고르면 서버 주소가 채워집니다. 앱 비밀번호는 저장한 뒤 따로 넣고, OAuth는 저장한 뒤 “로그인”합니다.'}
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
          options={[{value: 'app_password', label: '앱 비밀번호'}, {value: 'oauth', label: 'OAuth (Google 로그인)'}]}
          value={auth}
          onChange={setAuth}
          description={
            p?.caldav_oauth_only && calendar && auth !== 'oauth'
              ? `${p.label} 캘린더(CalDAV)는 OAuth로만 로그인됩니다. 앱 비밀번호로는 캘린더를 끄세요.`
              : auth === 'oauth'
                ? editing && conn?.auth !== 'oauth'
                  ? '로그인 방식을 바꾸면 넣어 둔 앱 비밀번호는 지워지고, 저장한 뒤 “로그인”해야 합니다.'
                  : 'OAuth는 지금 Google(Gmail 미리 설정)만 됩니다. 저장한 뒤 “로그인”을 누르세요.'
                : editing && conn?.auth === 'oauth'
                  ? '로그인 방식을 바꾸면 OAuth 로그인(갱신 토큰)은 지워집니다.'
                  : undefined
          }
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

/**
 * OAuth 클라이언트(공급자별): ID는 설정에, secret은 키체인에. secret은 가려진 칸으로 받아 보내면 바로 비운다. 저장된 secret은 보여 주지 않는다.
 */
function OAuthClientDialog({client, onClose}: {client: Row; onClose: () => void}) {
  const [clientId, setClientId] = useState<string>(client.client_id ?? '');
  const [secret, setSecret] = useState('');
  return (
    <FormDialog
      title={`${client.label} OAuth 클라이언트`}
      subtitle="자기 Google Cloud 프로젝트에서 “데스크톱 앱” 클라이언트를 만들어 넣습니다. Iris에는 클라이언트가 들어 있지 않습니다."
      isOpen
      width={600}
      onClose={() => {
        setSecret('');
        onClose();
      }}
      submitLabel="넣기"
      onSubmit={async () => {
        const value = secret;
        setSecret('');
        await api('PUT', `/api/oauth-clients/${client.provider}`, {client_id: clientId.trim(), ...(value ? {client_secret: value} : {})});
      }}>
      <VStack gap={1}>
        <Text type="label">준비(자세한 절차는 README “Google 로그인(OAuth) 준비”)</Text>
        {(client.steps as string[]).map((s, i) => (
          <Text key={s} type="supporting" wordBreak="break-word">{`${i + 1}. ${s}`}</Text>
        ))}
      </VStack>
      <TextInput label="클라이언트 ID" value={clientId} onChange={setClientId} isRequired autoComplete="off" placeholder="…apps.googleusercontent.com" />
      <TextInput
        label="클라이언트 secret"
        type="password"
        value={secret}
        onChange={setSecret}
        isRequired={!client.has_secret}
        autoComplete="off"
        description={client.has_secret ? '이미 넣어 둔 secret이 있습니다. 비워 두면 그대로 둡니다(저장된 값은 보여 주지 않습니다).' : '이 컴퓨터의 키체인에만 저장합니다. Iris DB · 기록에는 들어가지 않습니다.'}
      />
    </FormDialog>
  );
}

const LOGIN_DONE = new Set(['done', 'failed', 'expired', 'cancelled']);

/**
 * OAuth 로그인: 열면 로그인을 시작하고, 상태를 1.5초마다 읽는다. 두 길:
 *  ① Iris가 도는 컴퓨터의 브라우저 — 로그인 · 동의를 마치면 자동으로 끝난다.
 *  ② 다른 컴퓨터의 브라우저 — "연결할 수 없음" 화면의 주소창 주소 전체를 복사해 붙여 넣는다.
 * 붙여 넣은 주소는 보내면 칸을 비운다. 코드 · 토큰은 화면에 오지 않는다.
 */
function LoginDialog({conn, onClose}: {conn: Row; onClose: () => void}) {
  const [login, setLogin] = useState<Row | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    api<Row>('POST', `/api/connections/${conn.id}/oauth/login`, {}).then(
      v => alive && setLogin(v),
      e => alive && setError((e as Error).message),
    );
    return () => {
      alive = false;
    };
  }, [conn.id]);

  const id = login?.id as string | undefined;
  const status = login?.status as string | undefined;
  useEffect(() => {
    if (!id || (status && LOGIN_DONE.has(status))) return;
    const t = setInterval(() => {
      api<Row>('GET', `/api/oauth-logins/${id}`).then(setLogin, () => {});
    }, 1500);
    return () => clearInterval(t);
  }, [id, status]);

  const close = () => {
    setPasted('');
    if (id && (status === 'waiting' || status === 'confirm')) void api('DELETE', `/api/oauth-logins/${id}`).catch(() => {});
    onClose();
  };
  const paste = async () => {
    const value = pasted;
    setPasted('');
    setBusy(true);
    setError(null);
    try {
      setLogin(await api<Row>('POST', `/api/oauth-logins/${id}/paste`, {url: value}));
    } catch (e) {
      setError((e as Error).message);
      api<Row>('GET', `/api/oauth-logins/${id}`).then(setLogin, () => {});
    } finally {
      setBusy(false);
    }
  };
  const confirm = async (accept: boolean) => {
    setBusy(true);
    try {
      setLogin(await api<Row>('POST', `/api/oauth-logins/${id}/confirm`, {accept}));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(login!.auth_url);
      setCopied(true);
    } catch {
      setError('복사하지 못했습니다(브라우저가 막음). 주소를 직접 골라 복사하세요.');
    }
  };

  const statusBanner = () => {
    if (!login) return null;
    if (status === 'waiting' || status === 'exchanging')
      return <Banner status="info" title={status === 'exchanging' ? '토큰을 받는 중…' : `로그인을 기다리는 중 — ${fmtClock(login.expires_at)}까지`} />;
    if (status === 'confirm')
      return (
        <Banner status="warning" title="로그인한 계정을 확인해 주세요" collapsible={false}>
          <VStack gap={2}>
            <Text wordBreak="break-word">{login.error}</Text>
            <HStack gap={2} wrap="wrap">
              <Button size="sm" variant="primary" label="이 계정으로 계속(아이디를 바꿈)" isLoading={busy} onClick={() => confirm(true)} />
              <Button size="sm" variant="secondary" label="그만두기(저장하지 않음)" isDisabled={busy} onClick={() => confirm(false)} />
            </HStack>
          </VStack>
        </Banner>
      );
    if (status === 'done') return <Banner status="success" title={`로그인했습니다${login.account_email ? `: ${login.account_email}` : ''}`} description="이제 “접속 시험”으로 확인할 수 있습니다. 이 창은 닫아도 됩니다." />;
    return <Banner status="error" title={login.status_ko} description={login.error ?? undefined} />;
  };

  const waiting = status === 'waiting';
  return (
    <Dialog isOpen onOpenChange={open => !open && close()} purpose="form" width={640}>
      <Layout
        header={<DialogHeader title={`${conn.name}: ${login?.provider_label ?? 'Google'} 로그인`} subtitle="처음에 한 번 로그인하면 Iris가 갱신 토큰을 키체인에 두고 이어서 씁니다." onOpenChange={close} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              {error && <Banner status="error" title={error} />}
              {!login && !error && <Text color="secondary">로그인 주소를 만드는 중…</Text>}
              {statusBanner()}
              {login && (
                <VStack gap={1}>
                  <Text type="label">요청하는 권한(켠 기능에 맞춰 처음에 한 번에)</Text>
                  {(login.scopes as Row[]).map(s => (
                    <VStack key={s.scope} gap={0}>
                      <Mono>{s.scope}</Mono>
                      <Text type="supporting" color="secondary" wordBreak="break-word">{s.why}</Text>
                    </VStack>
                  ))}
                </VStack>
              )}
              {login && waiting && (
                <VStack gap={2}>
                  <Text type="label">1. 이 주소를 브라우저에서 엽니다</Text>
                  <Text type="code" wordBreak="break-all">{login.auth_url}</Text>
                  <HStack gap={2} wrap="wrap">
                    <Button size="sm" variant="primary" label="새 창으로 열기" onClick={() => window.open(login.auth_url, '_blank', 'noopener,noreferrer')} />
                    <Button size="sm" variant="secondary" label={copied ? '복사했습니다' : '주소 복사'} onClick={copy} />
                  </HStack>
                  <Text type="label">2. 로그인 · 동의를 마친 뒤</Text>
                  <Text type="supporting" wordBreak="break-word">· Iris가 도는 컴퓨터의 브라우저라면: 자동으로 끝납니다. 이 창에 “로그인했습니다”가 뜰 때까지 기다리세요.</Text>
                  <Text type="supporting" wordBreak="break-word">
                    · 다른 컴퓨터의 브라우저라면: “사이트에 연결할 수 없음” 화면이 뜹니다(정상입니다). 그 화면의 주소창 주소 전체를 복사해 아래에 붙여 넣으세요.
                  </Text>
                  <HStack gap={2} wrap="wrap" vAlign="end">
                    <StackItem size="fill">
                      <TextInput label="돌아온 주소(또는 코드)" value={pasted} onChange={setPasted} autoComplete="off" placeholder="http://127.0.0.1:…/?state=…&code=…" />
                    </StackItem>
                    <Button label="넣기" variant="primary" isLoading={busy} isDisabled={!pasted.trim()} onClick={paste} />
                  </HStack>
                </VStack>
              )}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label={waiting ? '그만두기' : '닫기'} variant="secondary" onClick={close} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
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
  const [loginFor, setLoginFor] = useState<Row | null>(null);
  const [clientFor, setClientFor] = useState<Row | null>(null);
  const clients = useData<Row[]>('/api/oauth-clients');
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

  const logout = async (c: Row) => {
    try {
      const r = await api<Row>('POST', `/api/connections/${c.id}/oauth/logout`, {});
      setNotice(`“${c.name}”에서 로그아웃했습니다. ${r.message}`);
    } catch (e) {
      setNotice(`로그아웃 실패: ${(e as Error).message}`);
    }
    conns.reload();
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
            {c.auth === 'oauth' ? (
              <Badge variant={c.has_secret ? 'success' : 'warning'} label={c.has_secret ? '로그인됨' : '로그인 안 됨'} />
            ) : (
              <Badge variant={c.has_secret ? 'success' : 'warning'} label={c.has_secret ? '비밀값 있음' : '비밀값 없음'} />
            )}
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
          {c.auth === 'oauth' ? (
            <>
              <Button size="sm" variant={c.has_secret ? 'secondary' : 'primary'} label={c.has_secret ? '다시 로그인' : '로그인'} onClick={() => setLoginFor(c)} />
              {c.has_secret && <Button size="sm" variant="ghost" label="로그아웃" onClick={() => logout(c)} />}
            </>
          ) : (
            <Button size="sm" variant={c.has_secret ? 'secondary' : 'primary'} label={c.has_secret ? '비밀값 바꾸기' : '비밀값 넣기'} onClick={() => setSecretFor(c)} />
          )}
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
      <Block title="OAuth 클라이언트" hint="Google 계정(캘린더 · 메일)을 OAuth로 붙이려면 먼저 자기 Google Cloud 프로젝트의 “데스크톱 앱” 클라이언트를 넣습니다.">
        <VStack gap={2}>
          {(clients.data ?? []).map(cl => (
            <Card key={cl.provider} padding={3}>
              <HStack gap={2} vAlign="center" wrap="wrap">
                <StackItem size="fill">
                  <VStack gap={0.5}>
                    <Text weight="semibold">{cl.label}</Text>
                    <Text type="supporting" color="secondary" wordBreak="break-all">{`클라이언트 ID: ${cl.client_id ?? '없음'}`}</Text>
                  </VStack>
                </StackItem>
                <Badge variant={cl.client_id && cl.has_secret ? 'success' : 'warning'} label={cl.has_secret ? 'secret 있음' : 'secret 없음'} />
                <Button size="sm" variant={cl.client_id ? 'secondary' : 'primary'} label={cl.client_id ? '바꾸기' : '넣기'} onClick={() => setClientFor(cl)} />
                {cl.client_id && (
                  <Button
                    size="sm"
                    variant="ghost"
                    label="지우기"
                    onClick={async () => {
                      await api('DELETE', `/api/oauth-clients/${cl.provider}`).catch(e => setNotice(`지우지 못했습니다: ${(e as Error).message}`));
                      clients.reload();
                    }}
                  />
                )}
              </HStack>
            </Card>
          ))}
        </VStack>
      </Block>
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
            setNotice(created ? (c.auth === 'oauth' ? `“${c.name}”을(를) 추가했습니다. 이제 “로그인”을 누르세요(먼저 아래의 OAuth 클라이언트를 넣어야 합니다).` : `“${c.name}”을(를) 추가했습니다. 이제 “비밀값 넣기”로 앱 비밀번호를 넣으세요.`) : `“${c.name}”을(를) 고쳤습니다.`);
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
      {loginFor && (
        <LoginDialog
          key={loginFor.id}
          conn={loginFor}
          onClose={() => {
            setLoginFor(null);
            conns.reload();
          }}
        />
      )}
      {clientFor && (
        <OAuthClientDialog
          key={clientFor.provider}
          client={clientFor}
          onClose={() => {
            setClientFor(null);
            clients.reload();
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
