// "계정 추가" 창(login-03): 서비스 고르기 → 그 회사로 로그인(Google) 또는 앱 비밀번호 붙여 넣기(네이버) → 결과 · 첫 동기화.
// 어느 화면을 보일지는 흐름 모듈(../addAccount.ts)이 정하고, 이 파일은 그대로 그린다.
// 계정은 서버가 검증(로그인 결과 · 접속 시험)을 통과한 뒤에만 만든다 — 이 창은 POST /api/connections를 부르지 않는다.
// 비밀값(클라이언트 secret · 앱 비밀번호 · 돌아온 주소)은 입력 칸에만 잠깐 있고, 보내는 즉시 비운다(창을 닫아도 사라진다).
// 주소 · 브라우저 저장소 · 콘솔에 쓰지 않는다. 코드 · 토큰은 API가 주지 않는다.
// 창을 닫으면 진행 중인 로그인을 그만둔다(DELETE /api/oauth-logins/:id).
// "다시 로그인"(ReloginDialog)도 같은 기다림 · 확인 · 결과 패널(LoginPanel)을 쓴다.
import {useCallback, useEffect, useRef, useState} from 'react';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {Layout, LayoutContent, LayoutFooter} from '@astryxdesign/core/Layout';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {ClickableCard} from '@astryxdesign/core/ClickableCard';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Switch} from '@astryxdesign/core/Switch';
import {Text} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Badge} from '@astryxdesign/core/Badge';
import {ApiError, api, useData, type Row} from '../api';
import {Mono} from '../ui';
import {
  cancellable, checkFailed, checkSummary, existingAccount, initialFlow, loginOutcome, naverFailures, pickable, reloginFlow, remainingText, run, screenOf, shouldPoll,
  type CheckLike, type Flow, type FlowEvent, type LoginLike, type NaverResultLike, type Screen, type ServiceId, type ServiceLike,
} from '../addAccount';

/** 지우기 확인(연결 계정 화면의 것)을 열 때 넘기는 계정. */
export interface AccountRef {
  id: string;
  name: string;
}

type Act = (e: FlowEvent) => void;

/** 흐름 상태와 사건 넣기. 그 화면에서 할 수 없는 걸음이면 화면 위 오류로 보인다. */
function useFlow(init: () => Flow): [Flow, Act] {
  const [flow, setFlow] = useState<Flow>(init);
  const act = useCallback<Act>(e => {
    setFlow(f => {
      try {
        return run(f, e);
      } catch (x) {
        return {...f, error: (x as Error).message};
      }
    });
  }, []);
  return [flow, act];
}

/** 1초마다 지금 시각(남은 시간 표시용). */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

/**
 * 로그인 하나를 따라간다: 상태를 1.5초마다 읽고(끝났어도 첫 동기화가 도는 동안), 창이 닫히면(언마운트) 진행 중인 로그인을 그만둔다.
 * closed.current는 창이 닫혔는지 — 늦게 온 시작 응답이 그것을 보고 바로 그만둔다.
 */
function useLoginDriver(flow: Flow, act: Act) {
  const login = flow.login;
  const id = login?.id;
  const poll = shouldPoll(login);
  const latest = useRef<LoginLike | null>(login);
  latest.current = login;
  const closed = useRef(false);
  useEffect(() => {
    if (!id || !poll) return;
    const t = setInterval(() => {
      api<LoginLike>('GET', `/api/oauth-logins/${id}`).then(l => act({type: 'login', login: l}), () => {});
    }, 1500);
    return () => clearInterval(t);
  }, [id, poll, act]);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      const l = latest.current;
      if (l?.id && cancellable(l)) void api('DELETE', `/api/oauth-logins/${l.id}`).catch(() => {});
    };
  }, []);
  /** 늦게 온 시작 응답: 창이 이미 닫혔으면 그 로그인을 그만두고 true. */
  const dropIfClosed = (l: LoginLike): boolean => {
    if (!closed.current) return false;
    if (l.id) void api('DELETE', `/api/oauth-logins/${l.id}`).catch(() => {});
    return true;
  };
  return {dropIfClosed};
}

function CheckLines({check}: {check: CheckLike | 'running' | null | undefined}) {
  const lines = checkSummary(check);
  if (lines.length === 0) return <Text type="supporting" color="secondary">첫 동기화 결과가 없습니다. 서버의 주기 동기화가 곧 돕니다.</Text>;
  return (
    <VStack gap={2}>
      <Text type="label">첫 동기화</Text>
      {lines.map(l => (
        <Banner
          key={l.title}
          status={l.ok === null ? 'info' : l.ok ? 'success' : 'error'}
          title={l.title}
          collapsible={false}
          description={l.ok !== false ? l.detail : undefined}>
          {l.ok === false && (
            <VStack gap={1}>
              {l.detail && <Text wordBreak="break-word">{l.detail}</Text>}
              {l.next && <Text type="supporting" wordBreak="break-word">{`다음: ${l.next}`}</Text>}
            </VStack>
          )}
        </Banner>
      ))}
    </VStack>
  );
}

/**
 * 로그인 패널(계정 추가 · 다시 로그인 공통): 기다림(새 창 · 주소 복사 · 두 길 안내 · 붙여넣기 · 남은 시간) · 계정 확인 · 결과 · 첫 동기화.
 * popup: 'opened'(새 창을 열었다) · 'blocked'(브라우저가 막았다) · null(열어 보지 않았다 — 다시 로그인).
 */
function LoginPanel({flow, act, popup, onRemove}: {flow: Flow; act: Act; popup: 'opened' | 'blocked' | null; onRemove?: (c: AccountRef) => void}) {
  const screen = screenOf(flow);
  const login = flow.login;
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const now = useNow(screen === 'waiting');
  // 다른 화면으로 가면 붙여 넣던 주소도 버린다.
  useEffect(() => {
    if (screen !== 'waiting') setPasted('');
  }, [screen]);
  if (!login) return null;
  const id = login.id!;
  const refresh = () => api<LoginLike>('GET', `/api/oauth-logins/${id}`).then(l => act({type: 'login', login: l}), () => {});

  const paste = async () => {
    const value = pasted;
    setPasted('');
    act({type: 'paste_submit'});
    setBusy(true);
    try {
      act({type: 'login', login: await api<LoginLike>('POST', `/api/oauth-logins/${id}/paste`, {url: value})});
    } catch (e) {
      act({type: 'error', message: (e as Error).message});
      void refresh();
    } finally {
      setBusy(false);
    }
  };
  const confirm = async (accept: boolean) => {
    act({type: 'confirm', accept});
    setBusy(true);
    try {
      act({type: 'login', login: await api<LoginLike>('POST', `/api/oauth-logins/${id}/confirm`, {accept})});
    } catch (e) {
      act({type: 'error', message: (e as Error).message});
      void refresh();
    } finally {
      setBusy(false);
    }
  };
  const authUrl = String((login as Row).auth_url ?? '');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(authUrl);
      setCopied(true);
    } catch {
      setCopyError(true);
    }
  };

  if (screen === 'waiting') {
    const exchanging = login.status === 'exchanging';
    return (
      <VStack gap={4}>
        <Banner status="info" title={exchanging ? '토큰을 받는 중…' : `로그인을 기다리는 중 — 남은 시간 ${remainingText(login.expires_at ?? now, now)}`} />
        {flow.mode === 'relogin' && Array.isArray((login as Row).scopes) && (
          <VStack gap={1}>
            <Text type="label">요청하는 권한(켠 기능에 맞춰)</Text>
            {((login as Row).scopes as Row[]).map(s => (
              <VStack key={s.scope} gap={0}>
                <Mono>{s.scope}</Mono>
                <Text type="supporting" color="secondary" wordBreak="break-word">{s.why}</Text>
              </VStack>
            ))}
          </VStack>
        )}
        <VStack gap={2}>
          {popup === 'opened' ? (
            <Text wordBreak="break-word">새 창에 Google 로그인 화면을 열었습니다. 그 창에서 로그인하고 동의하세요. 창이 보이지 않으면 아래 “새 창으로 열기”를 누르세요.</Text>
          ) : popup === 'blocked' ? (
            <Banner status="warning" title="브라우저가 새 창을 막았습니다" description="아래 “새 창으로 열기”를 누르거나, 주소를 복사해 브라우저에서 여세요." />
          ) : (
            <Text type="label">1. 이 주소를 브라우저에서 엽니다</Text>
          )}
          <Text type="code" wordBreak="break-all">{authUrl}</Text>
          <HStack gap={2} wrap="wrap">
            <Button size="sm" variant={popup === 'opened' ? 'secondary' : 'primary'} label="새 창으로 열기" onClick={() => window.open(authUrl, '_blank', 'noopener,noreferrer')} />
            <Button size="sm" variant="secondary" label={copied ? '복사했습니다' : '주소 복사'} onClick={copy} />
          </HStack>
          {copyError && <Text type="supporting" color="secondary">복사하지 못했습니다(브라우저가 막음). 주소를 직접 골라 복사하세요.</Text>}
        </VStack>
        <VStack gap={2}>
          <Text type="label">로그인 · 동의를 마친 뒤</Text>
          <Text type="supporting" wordBreak="break-word">· 이 컴퓨터(Iris가 도는 컴퓨터)의 브라우저라면: 자동으로 이어집니다. 이 창에 결과가 뜰 때까지 기다리세요.</Text>
          <Text type="supporting" wordBreak="break-word">
            · 다른 컴퓨터 · 폰의 브라우저라면: “사이트에 연결할 수 없음” 화면이 뜹니다(정상입니다). 그 화면의 주소창 주소 전체를 복사해 아래에 붙여 넣으세요.
          </Text>
          <HStack gap={2} wrap="wrap" vAlign="end">
            <StackItem size="fill">
              <TextInput label="돌아온 주소(또는 코드)" value={pasted} onChange={setPasted} autoComplete="off" placeholder="http://127.0.0.1:…/?state=…&code=…" />
            </StackItem>
            <Button label="넣기" variant="primary" isLoading={busy} isDisabled={!pasted.trim() || exchanging} onClick={paste} />
          </HStack>
        </VStack>
      </VStack>
    );
  }

  if (screen === 'confirm')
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

  // 결과
  const o = loginOutcome(login);
  const canRemove = login.kind === 'signin' && login.created === true && login.connection_id && checkFailed(login.check);
  return (
    <VStack gap={4}>
      <Banner status={o.tone} title={o.title} description={o.detail} />
      {login.status === 'done' && <CheckLines check={login.check} />}
      {canRemove && onRemove && (
        <VStack gap={1}>
          <Text type="supporting" wordBreak="break-word">계정은 남겨 두었습니다. 위의 “다음”을 고친 뒤 기다리면 주기 동기화가 다시 합니다. 필요 없으면 지울 수 있습니다.</Text>
          <HStack>
            <Button size="sm" variant="destructive" label="이 계정 지우기" onClick={() => onRemove({id: login.connection_id!, name: login.connection_name ?? login.connection_id!})} />
          </HStack>
        </VStack>
      )}
    </VStack>
  );
}

/** 준비 순서 목록(서비스 목록 · 미리 설정의 것). verified === false면 미확인 표시. */
export function Steps({title, steps, source, verified}: {title: string; steps: string[]; source?: string | null; verified?: boolean | null}) {
  return (
    <VStack gap={1}>
      <HStack gap={2} vAlign="center" wrap="wrap">
        <Text type="label">{title}</Text>
        {verified === false && <Badge variant="warning" label="미확인" />}
      </HStack>
      {steps.map((s, i) => (
        <Text key={s} type="supporting" wordBreak="break-word">{`${i + 1}. ${s}`}</Text>
      ))}
      {source && <Text type="supporting" color="secondary" wordBreak="break-word">{source}</Text>}
    </VStack>
  );
}

/** Google 클라이언트 준비(처음 한 번): 기존 "OAuth 클라이언트" 넣기와 같은 규칙 — secret은 가려진 칸, 보내면 비움, 저장된 값은 보여 주지 않음. */
function ClientStep({service, act}: {service: Row; act: Act}) {
  const clients = useData<Row[]>('/api/oauth-clients');
  const current = clients.data?.find(c => c.provider === 'google');
  const [clientId, setClientId] = useState<string | null>(null);
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const idValue = clientId ?? current?.client_id ?? '';
  const hasSecret = Boolean(service.client?.has_secret);
  useEffect(() => () => setSecret(''), []);
  const submit = async () => {
    const value = secret;
    setSecret('');
    act({type: 'client_submit'});
    setBusy(true);
    try {
      await api('PUT', '/api/oauth-clients/google', {client_id: idValue.trim(), ...(value ? {client_secret: value} : {})});
      act({type: 'client_saved'});
    } catch (e) {
      act({type: 'error', message: (e as Error).message});
    } finally {
      setBusy(false);
    }
  };
  return (
    <VStack gap={4}>
      <Banner status="info" title="처음 한 번: Google OAuth 클라이언트" description="Iris에는 클라이언트가 들어 있지 않습니다. 자기 Google Cloud 프로젝트에서 “데스크톱 앱” 클라이언트를 만들어 넣으면, 다음부터는 이 화면 없이 바로 로그인합니다." />
      <Steps title="준비(자세한 절차는 README “Google 로그인(OAuth) 준비”)" steps={(service.steps as string[]) ?? []} />
      <TextInput label="클라이언트 ID" value={idValue} onChange={setClientId} isRequired autoComplete="off" placeholder="…apps.googleusercontent.com" />
      <TextInput
        label="클라이언트 secret"
        type="password"
        value={secret}
        onChange={setSecret}
        isRequired={!hasSecret}
        autoComplete="off"
        description={hasSecret ? '이미 넣어 둔 secret이 있습니다. 비워 두면 그대로 둡니다(저장된 값은 보여 주지 않습니다).' : '이 컴퓨터의 키체인에만 저장합니다. Iris DB · 기록에는 들어가지 않습니다.'}
      />
      <HStack hAlign="end">
        <Button label="넣기" variant="primary" isLoading={busy} isDisabled={!idValue.trim() || (!hasSecret && !secret)} onClick={submit} />
      </HStack>
    </VStack>
  );
}

/** Google: 기능 고르기와 그 범위 · 까닭, Personal 클라이언트 안내. */
function GoogleStep({service, flow, act}: {service: Row; flow: Flow; act: Act}) {
  const f = service.features as Row | undefined;
  return (
    <VStack gap={4}>
      <Text wordBreak="break-word">쓸 기능을 고르고 “Google로 로그인”을 누르세요. 새 창의 Google 화면에서 로그인 · 동의하면 계정이 만들어집니다(메일 주소 · 서버 주소는 Iris가 채웁니다).</Text>
      <VStack gap={3}>
        {(['calendar', 'mail'] as const).map(k => (
          <VStack key={k} gap={1}>
            <Switch label={k === 'calendar' ? '캘린더' : '메일'} value={flow.features[k]} onChange={v => act({type: 'feature', key: k, on: v})} />
            {flow.features[k] && f?.[k] && (
              <VStack gap={0}>
                <Mono>{f[k].scope}</Mono>
                <Text type="supporting" color="secondary" wordBreak="break-word">{f[k].why}</Text>
              </VStack>
            )}
          </VStack>
        ))}
        {!flow.features.calendar && !flow.features.mail && <Text type="supporting" color="secondary">캘린더와 메일 중 하나 이상을 켜야 합니다.</Text>}
      </VStack>
      {Array.isArray(service.identity_scopes) && (
        <VStack gap={1}>
          <Text type="label">늘 요청하는 것</Text>
          {(service.identity_scopes as Row[]).map(s => (
            <Text key={s.scope} type="supporting" color="secondary" wordBreak="break-word">{`${s.scope}: ${s.why}`}</Text>
          ))}
        </VStack>
      )}
      {service.note && <Banner status="info" title={service.note} />}
    </VStack>
  );
}

/** 네이버: 준비 순서 · 아이디 · 앱 비밀번호(가려진 칸, 보내면 비움) · 기능. 실패면 기능별 까닭, 같은 아이디면 그 계정으로 보내는 단추. */
function NaverStep({service, flow, act, conns, onChangeSecret}: {
  service: Row;
  flow: Flow;
  act: Act;
  conns: Row[];
  onChangeSecret: (c: Row) => void;
}) {
  const [username, setUsername] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => () => setSecret(''), []);
  const submit = async () => {
    const value = secret;
    setSecret('');
    act({type: 'naver_submit'});
    setBusy(true);
    try {
      const r = await api<NaverResultLike>('POST', '/api/connections/quick', {preset: 'naver', username: username.trim(), secret: value, calendar: flow.features.calendar, mail: flow.features.mail});
      act({type: 'naver_result', result: r});
    } catch (e) {
      act({type: 'naver_error', message: (e as Error).message, exists: e instanceof ApiError && e.code === 'connection_exists'});
    } finally {
      setBusy(false);
    }
  };
  const failures = flow.naver && !flow.naver.ok ? naverFailures(flow.naver) : [];
  const existing = flow.naverExists ? existingAccount(conns, 'naver', username) : null;
  return (
    <VStack gap={4}>
      {failures.length > 0 && (
        <VStack gap={2}>
          <Text weight="semibold" wordBreak="break-word">접속 시험이 통과하지 못해 계정을 만들지 않았습니다(앱 비밀번호도 저장하지 않았습니다). 앱 비밀번호를 다시 넣으세요.</Text>
          {failures.map(x => (
            <Banner key={x.feature} status="error" title={`${x.feature}: ${x.title}`} collapsible={false}>
              <VStack gap={1}>
                <Text wordBreak="break-word">{x.detail}</Text>
                <Text type="supporting" wordBreak="break-word">{`다음: ${x.next}`}</Text>
              </VStack>
            </Banner>
          ))}
        </VStack>
      )}
      {flow.naverExists && existing && (
        <HStack>
          <Button size="sm" variant="primary" label={`“${existing.name}”의 앱 비밀번호 바꾸기`} onClick={() => onChangeSecret(existing)} />
        </HStack>
      )}
      <Steps title="준비 순서" steps={(service.steps as string[]) ?? []} source={service.source} verified={service.verified} />
      <TextInput label="네이버 아이디" value={username} onChange={setUsername} isRequired autoComplete="off" placeholder="네이버 아이디" />
      <TextInput
        label="앱 비밀번호"
        type="password"
        value={secret}
        onChange={setSecret}
        isRequired
        autoComplete="off"
        description="네이버 로그인 비밀번호가 아니라 애플리케이션 비밀번호입니다. 먼저 접속해 보고, 통과해야 계정을 만들고 이 컴퓨터의 키체인에 저장합니다."
      />
      <HStack gap={4} wrap="wrap">
        <Switch label="캘린더" value={flow.features.calendar} onChange={v => act({type: 'feature', key: 'calendar', on: v})} />
        <Switch label="메일" value={flow.features.mail} onChange={v => act({type: 'feature', key: 'mail', on: v})} />
      </HStack>
      <HStack hAlign="end">
        <Button label="추가" variant="primary" isLoading={busy} isDisabled={!username.trim() || !secret || (!flow.features.calendar && !flow.features.mail)} onClick={submit} />
      </HStack>
    </VStack>
  );
}

function NaverResult({r, onRemove}: {r: NaverResultLike; onRemove?: (c: AccountRef) => void}) {
  return (
    <VStack gap={4}>
      <Banner status="success" title={`새 계정 “${r.connection?.name ?? ''}”을(를) 만들었습니다`} description="접속 시험을 통과했고 앱 비밀번호를 이 컴퓨터의 키체인에 넣었습니다." />
      <CheckLines check={r.check} />
      {r.connection && checkFailed(r.check) && onRemove && (
        <HStack>
          <Button size="sm" variant="destructive" label="이 계정 지우기" onClick={() => onRemove({id: r.connection!.id, name: r.connection!.name})} />
        </HStack>
      )}
    </VStack>
  );
}

const TITLE: Record<Screen, string> = {
  closed: '계정 추가',
  pick: '계정 추가',
  client: 'Google 계정 추가 — 처음 한 번 준비',
  google: 'Google 계정 추가',
  starting: 'Google 계정 추가',
  waiting: 'Google 로그인',
  confirm: 'Google 로그인',
  result: '결과',
  naver: '네이버 계정 추가',
  manual: '직접 입력',
};

/**
 * "계정 추가" 창. 직접 입력을 고르면 onManual(기존 "연결 계정 추가" 대화상자)로 넘긴다.
 * onChangeSecret: 같은 네이버 아이디의 계정이 있을 때 그 계정의 "앱 비밀번호 바꾸기". onRemove: 동기화가 실패한 새 계정 지우기(확인은 연결 계정 화면의 것).
 */
export function AddAccountDialog({conns, onClose, onManual, onChangeSecret, onRemove}: {
  conns: Row[];
  onClose: () => void;
  onManual: () => void;
  onChangeSecret: (c: Row) => void;
  onRemove: (c: AccountRef) => void;
}) {
  const [flow, act] = useFlow(() => run(initialFlow(), {type: 'open'}));
  const services = useData<ServiceLike[]>('/api/connection-services');
  useEffect(() => {
    if (services.data) act({type: 'services', services: services.data});
  }, [services.data, act]);
  const {dropIfClosed} = useLoginDriver(flow, act);
  const [popup, setPopup] = useState<'opened' | 'blocked' | null>(null);
  const screen = screenOf(flow);
  const service = flow.services.find(s => s.id === flow.service) as Row | undefined;

  useEffect(() => {
    if (screen === 'manual') onManual();
  }, [screen, onManual]);

  /**
   * "Google로 로그인": 누른 그 순간에 빈 새 창을 먼저 연다(비동기 응답 뒤의 window.open은 브라우저가 막을 수 있다).
   * 로그인 주소를 받으면 그 창을 주소로 보낸다(opener는 끊는다). 막혔으면 "새 창으로 열기" · "주소 복사"를 보인다.
   */
  const signin = async () => {
    if (!flow.features.calendar && !flow.features.mail) return act({type: 'signin'});
    const w = window.open('', '_blank');
    setPopup(w ? 'opened' : 'blocked');
    act({type: 'signin'});
    try {
      const l = await api<LoginLike>('POST', '/api/oauth-signins', {provider: 'google', calendar: flow.features.calendar, mail: flow.features.mail});
      if (dropIfClosed(l)) {
        w?.close();
        return;
      }
      if (w && !w.closed) {
        try {
          w.opener = null;
          w.location.href = String((l as Row).auth_url);
        } catch {
          setPopup('blocked');
        }
      } else setPopup('blocked');
      act({type: 'login', login: l});
    } catch (e) {
      w?.close();
      act({type: 'error', message: (e as Error).message});
      services.reload();
    }
  };

  const canBack = screen === 'client' || screen === 'google' || screen === 'naver' || (screen === 'result' && flow.service === 'google' && flow.login?.status !== 'done');
  const failed = screen === 'result' && flow.service === 'google' && flow.login && flow.login.status !== 'done';

  return (
    <Dialog isOpen onOpenChange={open => !open && onClose()} purpose="form" width={640}>
      <Layout
        header={
          <DialogHeader
            title={TITLE[screen]}
            subtitle={screen === 'pick' ? '서비스를 고르면 그 회사로 로그인하거나(Google) 앱 비밀번호를 붙여 넣어(네이버) 계정을 추가합니다. 서버 주소는 Iris가 채웁니다.' : undefined}
            onOpenChange={onClose}
          />
        }
        content={
          <LayoutContent>
            <VStack gap={4}>
              {flow.error && <Banner status="error" title={flow.error} />}
              {screen === 'pick' &&
                (flow.services.length === 0 ? (
                  <Text color="secondary">{services.error ? `서비스 목록을 읽지 못했습니다: ${services.error}` : '서비스 목록을 읽는 중…'}</Text>
                ) : (
                  <VStack gap={2}>
                    {flow.services.map(s => (
                      <ClickableCard key={s.id} label={s.label} padding={3} isDisabled={!pickable(s)} onClick={() => act({type: 'pick', service: s.id as ServiceId})}>
                        <VStack gap={0.5}>
                          <HStack gap={2} vAlign="center" wrap="wrap">
                            <Text weight="semibold">{s.label}</Text>
                            {s.id === 'microsoft' && <Badge variant="neutral" label="준비 중" />}
                          </HStack>
                          <Text type="supporting" color="secondary" wordBreak="break-word">
                            {s.id === 'google'
                              ? s.ready
                                ? 'Google로 로그인합니다(캘린더 · Gmail).'
                                : 'Google로 로그인합니다. 처음 한 번 OAuth 클라이언트를 넣는 화면이 먼저 나옵니다.'
                              : s.id === 'naver'
                                ? '앱 비밀번호를 붙여 넣습니다(메일 · 캘린더). 네이버는 로그인 단추로는 메일 · 캘린더를 쓸 수 없습니다.'
                                : s.id === 'microsoft'
                                  ? (s.reason ?? '준비 중입니다.')
                                  : '서버 주소 · 아이디 · 로그인 방식을 직접 넣습니다(가짜(시험용)도 여기서).'}
                          </Text>
                        </VStack>
                      </ClickableCard>
                    ))}
                  </VStack>
                ))}
              {screen === 'client' && service && <ClientStep service={service} act={act} />}
              {screen === 'google' && service && <GoogleStep service={service} flow={flow} act={act} />}
              {screen === 'starting' && <Text color="secondary">로그인 주소를 만드는 중…</Text>}
              {(screen === 'waiting' || screen === 'confirm' || (screen === 'result' && flow.service === 'google')) && <LoginPanel flow={flow} act={act} popup={popup} onRemove={onRemove} />}
              {screen === 'naver' && service && <NaverStep service={service} flow={flow} act={act} conns={conns} onChangeSecret={onChangeSecret} />}
              {screen === 'result' && flow.service === 'naver' && flow.naver && <NaverResult r={flow.naver} onRemove={onRemove} />}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end" wrap="wrap">
              {canBack && <Button label="다른 서비스" variant="ghost" onClick={() => act({type: 'back'})} />}
              <Button label={screen === 'waiting' || screen === 'confirm' || screen === 'starting' ? '그만두기' : '닫기'} variant="secondary" onClick={onClose} />
              {screen === 'google' && <Button label="Google로 로그인" variant="primary" isDisabled={!flow.features.calendar && !flow.features.mail} onClick={signin} />}
              {failed && <Button label="다시 하기" variant="primary" onClick={() => act({type: 'retry'})} />}
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

/** 기존 OAuth 계정의 "로그인" · "다시 로그인": 열면 로그인을 시작하고, 계정 추가와 같은 패널을 쓴다. 기존 확인(confirm) 흐름은 그대로. */
export function ReloginDialog({conn, onClose}: {conn: Row; onClose: () => void}) {
  const [flow, act] = useFlow(reloginFlow);
  const {dropIfClosed} = useLoginDriver(flow, act);
  const screen = screenOf(flow);
  // 시작 요청이 이미 나가 있으면 또 보내지 않는다(개발 모드의 효과 두 번 실행에도 로그인이 하나만 생기게).
  const inflight = useRef(false);
  const start = useCallback(() => {
    if (inflight.current) return;
    inflight.current = true;
    api<LoginLike>('POST', `/api/connections/${conn.id}/oauth/login`, {})
      .then(
        l => !dropIfClosed(l) && act({type: 'login', login: l}),
        e => act({type: 'error', message: (e as Error).message}),
      )
      .finally(() => {
        inflight.current = false;
      });
  }, [conn.id, act]);
  useEffect(() => {
    if (flow.starting && !flow.login && !flow.error) start();
    // 처음 열 때와 "다시 하기"(retry)에서만 시작한다.
  }, [flow.starting]);
  const failed = screen === 'result' && flow.login?.status !== 'done';
  return (
    <Dialog isOpen onOpenChange={open => !open && onClose()} purpose="form" width={640}>
      <Layout
        header={<DialogHeader title={`${conn.name}: Google 로그인`} subtitle="처음에 한 번 로그인하면 Iris가 갱신 토큰을 키체인에 두고 이어서 씁니다. 로그인 직후 첫 동기화를 돌립니다." onOpenChange={onClose} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              {flow.error && <Banner status="error" title={flow.error} />}
              {screen === 'starting' && !flow.error && <Text color="secondary">로그인 주소를 만드는 중…</Text>}
              <LoginPanel flow={flow} act={act} popup={null} />
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end" wrap="wrap">
              <Button label={screen === 'waiting' || screen === 'confirm' ? '그만두기' : '닫기'} variant="secondary" onClick={onClose} />
              {failed && <Button label="다시 하기" variant="primary" onClick={() => act({type: 'retry'})} />}
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
