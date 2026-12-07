// 계정: 사용자가 직접 추가한 것만 쓰인다. 이름은 언제든 바꿀 수 있고, 삭제는 실제 삭제다.
import {useEffect, useState, type ReactNode} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {InfoTip} from '@astryxdesign/core/InfoTip';
import {Link} from '@astryxdesign/core/Link';
import {NumberInput} from '@astryxdesign/core/NumberInput';
import {HStack, VStack} from '@astryxdesign/core/Stack';
import {Table, pixel, type TableColumn} from '@astryxdesign/core/Table';
import {Text} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {api, useData, type Row} from '../api';
import {canRefreshLimits, hasCliLimits, notObservedLimitsText, refreshBannerView, refreshButtonLabel, runWindowKind, type RefreshBanner} from '../chatSettings';
import {changeHint, cliWindowViews, type WindowLineView} from '../usageBar';
import {ACCOUNT_STATE, Block, CodeText, COST_NOTE, FormDialog, Page, RUNNERS, fmtClock, fmtHM, fmtTokens, Pick, narrowColumns, useNarrow} from '../ui';

const PURPOSE: Record<string, string> = {main: '대화', compact: '요약', reflect: '회고', search: '검색'};

const RUNNER_HINT: Record<string, string> = {
  native: '하네스 본체가 모델 API를 직접 부릅니다(대화·도구·승인·압축을 Iris가 맡음). Anthropic API 또는 OpenAI 호환 주소(OpenAI·Ollama·OpenRouter 등).',
  claude: 'Claude Code CLI의 로그인을 씁니다. 여러 계정을 쓰려면 계정마다 설정 폴더(CLAUDE_CONFIG_DIR)를 따로 지정합니다.',
  codex: 'Codex CLI의 로그인을 씁니다. 여러 계정을 쓰려면 계정마다 설정 폴더(CODEX_HOME)를 따로 지정합니다.',
  agy: 'Antigravity CLI(agy)의 로그인을 씁니다(Google 구독). 계정별 로그인 폴더는 지원하지 않아 CLI의 기본 로그인 하나를 씁니다.',
  shell: '직접 지정한 셸 명령을 작업자로 씁니다. 프롬프트는 표준 입력과 IRIS_PROMPT_FILE로 넘어갑니다.',
  fake: '시험·시연용. 작업 본문의 대본대로 움직이며 외부 호출이 없습니다.',
};

/** 터미널에서 칠 로그인 명령. then은 그 명령을 실행한 뒤 안에서 칠 명령, note는 덧붙이는 말. */
function loginHint(a: Row): {cmd: string; then?: string; note?: string} | null {
  if (a.runner === 'claude') return {cmd: `${a.config_dir ? `CLAUDE_CONFIG_DIR="${a.config_dir}" ` : ''}claude`, then: '/login'};
  if (a.runner === 'codex') return {cmd: `${a.config_dir ? `CODEX_HOME="${a.config_dir}" ` : ''}codex login`};
  if (a.runner === 'agy') return {cmd: 'agy', note: '터미널에서 한 번 실행해 로그인'};
  return null;
}

/** 저장 알림의 로그인 안내 한 줄. */
function LoginHint({hint}: {hint: NonNullable<ReturnType<typeof loginHint>>}) {
  return (
    <Text>
      로그인은 터미널에서 직접 합니다: <CodeText text={hint.cmd} />
      {hint.then && (
        <>
          {' 실행 후 '}
          <CodeText text={hint.then} />
          {' 입력'}
        </>
      )}
      {hint.note && ` (${hint.note})`}
    </Text>
  );
}

function AccountDialog({account, isOpen, onClose, onSaved}: {account: Row | null; isOpen: boolean; onClose: () => void; onSaved: (r: Row) => void}) {
  const [name, setName] = useState(account?.name ?? '');
  const [runner, setRunner] = useState<string | null>(account?.runner ?? 'native');
  const [configDir, setConfigDir] = useState(account?.config_dir ?? '');
  const [command, setCommand] = useState(account?.command ?? '');
  const [identity, setIdentity] = useState(account?.identity ?? '');
  const [note, setNote] = useState(account?.note ?? '');
  const [provider, setProvider] = useState<string | null>(account?.provider ?? 'anthropic');
  const [baseUrl, setBaseUrl] = useState(account?.base_url ?? '');
  const [keyEnv, setKeyEnv] = useState(account?.key_env ?? '');
  const [priceIn, setPriceIn] = useState<number | null>(account?.price_in ?? null);
  const [priceOut, setPriceOut] = useState<number | null>(account?.price_out ?? null);
  const [dailyTokens, setDailyTokens] = useState<number | null>(account?.daily_tokens ?? null);
  const [dailyUsd, setDailyUsd] = useState<number | null>(account?.daily_budget_usd ?? null);
  const [windowUsd, setWindowUsd] = useState<number | null>(account?.usage_window_usd ?? null);
  return (
    <FormDialog
      title={account ? '계정 편집' : '계정 추가'}
      subtitle={account ? `내부 ID ${account.id} 는 바뀌지 않습니다. 이름을 바꿔도 프로필의 참조는 그대로입니다.` : '여기서 추가한 계정만 쓰입니다. 다른 도구의 로그인 정보를 몰래 가져오지 않습니다.'}
      isOpen={isOpen}
      onClose={onClose}
      onSubmit={async () => {
        const native = runner === 'native' ? {base_url: baseUrl || null, key_env: keyEnv || null, price_in: priceIn, price_out: priceOut, daily_tokens: dailyTokens, daily_budget_usd: dailyUsd} : {};
        const body = {name, config_dir: configDir || null, command: command || null, identity: identity || null, note: note || null, usage_window_usd: windowUsd, ...native};
        onSaved(account ? await api('PATCH', `/api/accounts/${account.id}`, body) : await api('POST', '/api/accounts', {...body, runner, ...(runner === 'native' ? {provider} : {})}));
      }}>
      <TextInput label="표시 이름" value={name} onChange={setName} isRequired placeholder="예: 개인 Max, 회사 계정" />
      {!account && <Pick label="실행기" options={RUNNERS.map(r => ({value: r, label: r}))} value={runner} onChange={setRunner} description={RUNNER_HINT[runner ?? 'native']} />}
      {runner === 'native' && !account && (
        <Pick label="공급자" options={[{value: 'anthropic', label: 'Anthropic (Claude API)'}, {value: 'openai', label: 'OpenAI 호환 (OpenAI · Ollama · OpenRouter · LM Studio)'}]} value={provider} onChange={setProvider} />
      )}
      {runner === 'native' && (
        <TextInput
          label="API 주소"
          isOptional={provider === 'anthropic'}
          value={baseUrl}
          onChange={setBaseUrl}
          description={provider === 'anthropic' ? '비워 두면 Anthropic 공식 주소를 씁니다.' : '예: https://api.openai.com/v1 · http://127.0.0.1:11434/v1 (Ollama)'}
          placeholder={provider === 'anthropic' ? '' : 'http://127.0.0.1:11434/v1'}
        />
      )}
      {runner === 'native' && (
        <TextInput
          label="API 키가 든 환경 변수 이름"
          isOptional
          value={keyEnv}
          onChange={setKeyEnv}
          description={`키 값이 아니라 변수 이름을 넣습니다. Iris는 키를 저장하지 않고, 실행할 때 그 변수에서 읽습니다.${provider === 'anthropic' ? ' 비워 두면 ANTHROPIC_API_KEY 또는 ant auth login 프로필을 씁니다.' : ' 로컬 모델(Ollama)은 비워 둡니다.'}`}
          placeholder={provider === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY'}
        />
      )}
      {(runner === 'claude' || runner === 'codex') && (
        <TextInput label="CLI 설정 폴더" isOptional value={configDir} onChange={setConfigDir} description="비워 두면 CLI의 기본 로그인을 씁니다." placeholder="예: /Users/me/.claude-work" />
      )}
      {runner === 'shell' && <TextInput label="셸 명령" value={command} onChange={setCommand} isRequired placeholder='예: my-agent --prompt-file "$IRIS_PROMPT_FILE"' />}
      <TextInput label="실제 계정 ID" isOptional value={identity} onChange={setIdentity} description="공급자 쪽 계정 식별자(조직/사용자 ID 등). 같은 계정을 두 번 등록하면 경고하는 데 씁니다." />
      <TextInput label="메모" isOptional value={note} onChange={setNote} />
      <NumberInput label="5시간 창 크기 ($, 환산)" value={windowUsd} onChange={setWindowUsd} description="이 계정의 5시간 사용 창을 환산 비용으로 얼마로 볼지 적습니다. 적으면 시스템 화면의 계정별 실행 사용량에 “창의 약 N%”가 보입니다. 공급자의 실제 한도가 아니라 사용자가 정한 기준입니다." />
      {runner === 'native' && (
        <VStack gap={2}>
          <Text type="label">사용량과 예산</Text>
          <Text type="supporting" color="secondary">
            단가를 적으면 비용을 추정해 보여 줍니다(적지 않으면 토큰만 셉니다). 하루 예산을 넘으면 이 계정은 다음 날 0시까지 쉬고, 프로필에 적어 둔 대체 계정이 있으면 그쪽으로 옮깁니다.
          </Text>
          <HStack gap={3}>
            <NumberInput label="입력 단가 ($/100만 토큰)" value={priceIn} onChange={setPriceIn} />
            <NumberInput label="출력 단가 ($/100만 토큰)" value={priceOut} onChange={setPriceOut} />
          </HStack>
          <HStack gap={3}>
            <NumberInput label="하루 예산 (토큰)" value={dailyTokens} onChange={setDailyTokens} description="입력·출력·캐시를 합친 값" />
            <NumberInput label="하루 예산 ($)" value={dailyUsd} onChange={setDailyUsd} description="단가를 적었을 때만" />
          </HStack>
        </VStack>
      )}
    </FormDialog>
  );
}

// 이 화면의 표에는 자세히 화면이 없으므로, 좁은 폭에서는 계정 칸 하나에 다른 칸의 내용을 머리글과 함께 줄로 붙인다(사용량 · 작업 실행 사용량 표).
const usageLine = (label: string, value: ReactNode) => (
  <VStack gap={0.5}>
    <Text type="supporting" color="secondary">{label}</Text>
    {value}
  </VStack>
);

/**
 * CLI가 알려 준 창 하나: 사용률과 언제 본 값인지. 초기화가 지난 창(지난 창)은 퍼센트 없이 "지난 창"과 까닭 한 줄.
 * 줄의 셈 · 글은 usageBar.ts cliWindowViews(순수 모듈 — 사이드바 · 터미널과 같은 규칙).
 */
function ObservedWindow({w}: {w: WindowLineView}) {
  if (w.expired) return (
    <HStack gap={2} vAlign="center" wrap="wrap">
      <Badge variant="neutral" label={`${w.label} 지난 창`} />
      <Text type="supporting" color="secondary">{`${w.note} · ${w.seen}${w.resets_at != null ? ` · ${fmtHM(w.resets_at)}에 초기화됨` : ''}`}</Text>
    </HStack>
  );
  const tag = w.status === 'allowed_warning' ? ' · 경고' : w.status === 'rejected' ? ' · 한도' : '';
  return (
    <HStack gap={2} vAlign="center" wrap="wrap">
      <Badge variant={w.status === 'rejected' ? 'error' : w.status === 'allowed_warning' ? 'warning' : 'neutral'} label={`${w.label} ${w.usedPct}%${tag}`} />
      <Text type="supporting" color="secondary">{`CLI 관측 · ${w.seen}${w.resets_at != null ? ` · ${fmtHM(w.resets_at)}에 초기화` : ' · 초기화 미정'}`}</Text>
    </HStack>
  );
}

/** CLI 관측 창 모두 — 5시간 · 7일 창, agy 묶음별 창, CLI가 알려 준 그 밖의 창(이름 그대로), 그다음 지난 창. */
function CliLimitsView({limits}: {limits: Row}) {
  const nowMs = Date.now();
  return (
    <VStack gap={1}>
      {cliWindowViews(limits, nowMs).map((w, n) => (
        <ObservedWindow key={`${w.label}-${n}`} w={w} />
      ))}
    </VStack>
  );
}

/** 계정별 작업 실행 사용량(실행 기록 기준): 실행 수 · 환산 비용 · 토큰 넷 · 가장 많이 쓴 실행 3건, 창 크기를 적었으면 퍼센트. (시스템 화면에서 옮겨 옴) */
function AccountRunUsage({isNarrow, refreshSeq = 0}: {isNarrow: boolean; refreshSeq?: number}) {
  const [since, setSince] = useState<string | null>('5h');
  const data = useData<Row>(`/api/accounts/run-usage?since=${since ?? '5h'}`);
  // 위 표에서 한도를 새로고침하면(성공) SSE가 잠시 끊겨 있어도 바로 다시 읽는다.
  useEffect(() => {
    if (refreshSeq > 0) data.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshSeq]);
  const nameCell = (a: Row) => (
    <VStack gap={0.5}>
      <Text weight="semibold">{a.name}</Text>
      <Text type="supporting" color="secondary">{`${a.runner} · 실행 ${a.runs}건`}</Text>
    </VStack>
  );
  const costCell = (a: Row) => (
    <VStack gap={0.5}>
      <Text>{a.cost_usd != null ? `$${a.cost_usd.toFixed(2)}` : '알려 주지 않음'}</Text>
      <Text type="supporting" color="secondary">{`(${COST_NOTE}${a.cost_usd != null && a.cost_unknown_runs ? `, ${a.cost_unknown_runs}건은 알려 주지 않음` : ''})`}</Text>
    </VStack>
  );
  // CLI 관측(5시간 · 7일 창 또는 agy 묶음)이 하나라도 있으면 관측만, 없으면 5시간 창 어림값 / 안내.
  const windowCell = (a: Row) => {
    const kind = runWindowKind(a);
    if (kind === 'observed') return <CliLimitsView limits={a.limits} />;
    if (kind === 'estimate') return (
      <HStack gap={2} vAlign="center" wrap="wrap">
        <Badge variant={a.window_pct >= 100 ? 'error' : a.window_pct >= 80 ? 'warning' : 'neutral'} label={`5시간 창 약 ${a.window_pct}%`} />
        <Text type="supporting" color="secondary">{`어림값 — 최근 5시간 $${a.window_cost_usd.toFixed(2)} / 창 $${a.usage_window_usd}`}</Text>
      </HStack>
    );
    if (kind === 'cost_unknown') return <Text type="supporting" color="secondary">{`창의 퍼센트를 셈할 수 없음 — 환산 비용을 알려 주지 않은 실행 ${a.window_cost_unknown_runs}건(최근 5시간, 어림값)`}</Text>;
    return <Text type="supporting" color="secondary">창 크기를 설정하면 퍼센트를 보입니다</Text>;
  };
  const tokensCell = (a: Row) => (a.tokens ? (
    <VStack gap={0.5}>
      <Text type="supporting">{`새 입력 ${fmtTokens(a.tokens.input)} · 캐시 쓰기 ${fmtTokens(a.tokens.cache_write)}`}</Text>
      <Text type="supporting">{`캐시 읽기 ${fmtTokens(a.tokens.cache_read)} · 출력 ${fmtTokens(a.tokens.output)}`}</Text>
    </VStack>
  ) : <Text color="secondary">{a.runs ? '알려 주지 않음' : '-'}</Text>);
  const topCell = (a: Row) => (a.top.length ? (
    <VStack gap={0.5}>
      {a.top.map((t: Row) => (
        <Link key={t.run_id} href={`#/tasks/${t.task_id}`}>
          {`${t.title} · ${t.steps ? `${t.steps}걸음` : '걸음 -'} · 캐시 읽기 ${t.cache_read != null ? fmtTokens(t.cache_read) : '-'}`}
        </Link>
      ))}
    </VStack>
  ) : <Text color="secondary">-</Text>);
  const columns: TableColumn<Row>[] = [
    {key: 'name', header: '계정', renderCell: nameCell},
    {key: 'cost_usd', header: '환산 비용', renderCell: costCell},
    {key: 'limits', header: '창 사용률', renderCell: windowCell},
    {key: 'tokens', header: '토큰', renderCell: tokensCell},
    {key: 'top', header: '가장 많이 쓴 실행', renderCell: topCell},
  ];
  return (
    <Block
      title="계정별 작업 실행 사용량"
      hint="작업 실행이 남긴 환산 비용과 토큰을 계정별로 더합니다."
      actions={
        <HStack gap={2} vAlign="center">
          <InfoTip label="계정별 작업 실행 사용량 설명" content="작업 실행이 남긴 환산 비용과 토큰(실행기가 알려 준 것만)을 계정별로 더합니다. 걸음은 도구 호출 수입니다. 창 사용률: Claude · Codex · agy 계정은 CLI가 알려 준 값(CLI 관측 — 마지막 실행 때의 값, agy는 모델 묶음별)을 보입니다. 관측마다 언제 본 값인지 붙습니다. 관측이 없거나 초기화가 지났으면 계정 편집에서 적은 5시간 창 크기로 셈한 어림값입니다(지난 창은 위 “사용량” 표에 알립니다)." />
          <Pick label="기간" isLabelHidden size="sm" options={[{value: '5h', label: '최근 5시간'}, {value: '24h', label: '최근 24시간'}, {value: '7d', label: '최근 7일'}]} value={since} onChange={setSince} />
        </HStack>
      }>
      {data.error && <Banner status="error" title={data.error} />}
      <Table
        data={data.data?.accounts ?? []}
        columns={narrowColumns(columns, isNarrow, {
          name: {header: '계정 · 작업 실행 사용량', renderCell: a => (
            <VStack gap={2}>
              {nameCell(a)}
              {usageLine('환산 비용', costCell(a))}
              {usageLine('창 사용률', windowCell(a))}
              {usageLine('토큰', tokensCell(a))}
              {usageLine('가장 많이 쓴 실행', topCell(a))}
            </VStack>
          )},
        })}
        idKey="id"
        verticalAlign="top"
        emptyState={<EmptyState title="계정이 없습니다" isCompact />}
      />
    </Block>
  );
}

/** 제목 옆 한 줄 요약: 계정 수와 정상이 아닌 상태별 계정 수. */
function accountsSummary(rows: Row[] | null | undefined): string | undefined {
  if (!rows) return undefined;
  const parts = [`계정 ${rows.length}`];
  for (const [status, v] of Object.entries(ACCOUNT_STATE)) {
    const n = rows.filter(a => a.states?.some((s: Row) => s.status === status)).length;
    if (n) parts.push(`${v.label} ${n}`);
  }
  return parts.join(' · ');
}

export function AccountsPage() {
  const accounts = useData<Row[]>('/api/accounts');
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  const [remove, setRemove] = useState<Row | null>(null);
  const [notice, setNotice] = useState<{account: Row; warnings: string[]} | null>(null);
  const usage = useData<Row[]>('/api/accounts/usage');
  const isNarrow = useNarrow();
  // agy 한도 새로고침: 사용자가 단추를 누를 때만 부른다(자동 · 주기 조회 없음).
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  // 결과는 누른 계정의 단추 바로 아래에 보인다.
  const [refreshNote, setRefreshNote] = useState<{id: string; banner: RefreshBanner} | null>(null);
  const [refreshSeq, setRefreshSeq] = useState(0);
  const refreshLimits = async (u: Row) => {
    if (refreshingId) return;
    setRefreshingId(u.id);
    setRefreshNote(null);
    try {
      const res = await api<Row>('POST', `/api/accounts/${encodeURIComponent(u.id)}/refresh-limits`, {});
      setRefreshNote({id: u.id, banner: refreshBannerView(res)});
      if (res?.status === 'ok') {
        usage.reload();
        setRefreshSeq(n => n + 1);
      }
    } catch (e) {
      setRefreshNote({id: u.id, banner: refreshBannerView(e instanceof Error ? e : new Error(String(e)))});
    } finally {
      setRefreshingId(null);
    }
  };
  const tok = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
  const period = (u: Row, p: Row, runs?: Row) =>
    u.runner === 'native'
      ? `${p.calls}회 · ${tok(p.tokens)}${p.cost != null ? ` · $${p.cost.toFixed(2)}` : ''}`
      // 구독 계정(claude·codex CLI)은 대화와 작업 실행이 따로 쌓인다 — 둘 다 보여 준다.
      : [`대화 ${p.calls}회 · ${tok(p.tokens)}`, runs?.n ? `작업 ${runs.n}건${runs.cost != null ? ` · $${runs.cost.toFixed(2)}` : ''}` : ''].filter(Boolean).join(' + ');
  const todayCell = (u: Row) => (
    <VStack gap={0.5}>
      <Text>{period(u, u.today, u.cli_runs.today)}</Text>
      {u.failed_today > 0 && <Text type="supporting" color="secondary">{`실패한 호출 ${u.failed_today}건`}</Text>}
    </VStack>
  );
  const monthCell = (u: Row) => (
    <VStack gap={0.5}>
      <Text>{period(u, u.month, u.cli_runs.month)}</Text>
      {u.by_purpose.length > 1 && <Text type="supporting" color="secondary">{u.by_purpose.map((p: Row) => `${PURPOSE[p.purpose] ?? p.purpose} ${tok(p.tokens)}`).join(' · ')}</Text>}
    </VStack>
  );
  const budgetCell = (u: Row) =>
    u.budget_used == null ? <Text color="secondary">없음</Text> : (
      <HStack gap={2} vAlign="center">
        <Badge variant={u.budget_used >= 100 ? 'error' : u.budget_used >= 80 ? 'warning' : 'neutral'} label={`${u.budget_used}% 씀`} />
        <Text type="supporting" color="secondary">{u.daily_tokens != null ? `${tok(u.daily_tokens)} 토큰` : `$${u.daily_budget_usd}`}</Text>
      </HStack>
    );
  const limitsCell = (u: Row) =>
    u.limits ? (
      <VStack gap={0.5}>
        <Text>{[u.limits.requests_remaining != null ? `요청 ${u.limits.requests_remaining}/${u.limits.requests_limit ?? '?'}` : '', u.limits.tokens_remaining != null ? `토큰 ${tok(u.limits.tokens_remaining)}/${u.limits.tokens_limit != null ? tok(u.limits.tokens_limit) : '?'}` : ''].filter(Boolean).join(' · ')}</Text>
        <Text type="supporting" color="secondary">{`${u.limits.tokens_reset ? `리셋까지 ${u.limits.tokens_reset} · ` : ''}${fmtClock(u.limits.measured_at)} 기준`}</Text>
      </VStack>
    ) : u.cli_limits != null ? (
      <VStack gap={1}>
        {!hasCliLimits(u.cli_limits) && <Text color="secondary">{notObservedLimitsText(u.runner)}</Text>}
        <CliLimitsView limits={u.cli_limits} />
        {!canRefreshLimits(u.runner) && changeHint(u.runner) && <Text type="supporting" color="secondary">{changeHint(u.runner)}</Text>}
        {canRefreshLimits(u.runner) && (
          <HStack gap={2} vAlign="center" wrap="wrap">
            <Button
              size="sm"
              variant="secondary"
              label={refreshButtonLabel(refreshingId === u.id)}
              isLoading={refreshingId === u.id}
              isDisabled={refreshingId !== null && refreshingId !== u.id}
              tooltip="agy -p /usage로 지금 한도를 읽어 옵니다(모델 호출 없음 · 60초 간격)"
              onClick={() => refreshLimits(u)}
            />
            {refreshingId === u.id && <Text type="supporting" color="secondary">{refreshButtonLabel(true)}</Text>}
          </HStack>
        )}
        {refreshNote && refreshNote.id === u.id && (
          <Banner status={refreshNote.banner.status} title={refreshNote.banner.title} description={refreshNote.banner.description} isDismissable onDismiss={() => setRefreshNote(null)} collapsible={false} />
        )}
      </VStack>
    ) : u.runner === 'native' ? (
      <Text color="secondary">알려 주지 않음</Text>
    ) : <Text color="secondary">CLI가 남은 양을 알려 주지 않음 — 쓴 양만 앎</Text>;
  const usageColumns: TableColumn<Row>[] = [
    {key: 'name', header: '계정', renderCell: u => <Text weight="semibold">{u.name}</Text>},
    {key: 'today', header: '오늘', renderCell: todayCell},
    {key: 'week', header: '7일', renderCell: u => period(u, u.week, u.cli_runs.week)},
    {key: 'month', header: '30일', renderCell: monthCell},
    {key: 'budget_used', header: '하루 예산', width: pixel(170), renderCell: budgetCell},
    {key: 'limits', header: '알려 준 한도', renderCell: limitsCell},
  ];

  const columns: TableColumn<Row>[] = [
    {
      key: 'name', header: '계정',
      renderCell: a => (
        <VStack gap={0.5}>
          <Text weight="semibold">{a.name}</Text>
          <Text type="supporting" color="secondary">
            {a.id}
            {a.identity ? ` · 실제 ID ${a.identity}` : ''}
          </Text>
        </VStack>
      ),
    },
    {key: 'runner', header: '실행기', width: pixel(90)},
    {key: 'config_dir', header: '로그인 위치', renderCell: a => (a.runner === 'native' ? <Text>{`${a.provider}${a.base_url ? ` · ${a.base_url}` : ''}${a.key_env ? ` · 키: $${a.key_env}` : ''}`}</Text> : a.runner === 'shell' ? <CodeText text={a.command} /> : a.config_dir ? <CodeText text={a.config_dir} /> : <Text color="secondary">CLI 기본 로그인</Text>)},
    {
      key: 'states', header: '상태 — 사유 · 측정 시각 · 해제 조건',
      renderCell: a =>
        a.states.length === 0 ? (
          <Badge variant="success" label="정상" />
        ) : (
          <VStack gap={2}>
            {a.states.map((s: Row) => (
              <VStack gap={0.5} key={s.model}>
                <HStack gap={2} vAlign="center">
                  <Badge variant={ACCOUNT_STATE[s.status]?.variant ?? 'neutral'} label={`${ACCOUNT_STATE[s.status]?.label ?? s.status}${s.model !== '*' ? ` · ${s.model}` : ''}`} />
                  <Button size="sm" variant="ghost" label="해제" tooltip="이 상태를 정상으로 되돌립니다(기록에 남습니다)" clickAction={async () => { await api('POST', `/api/accounts/${a.id}/clear`, {model: s.model, reason: '사용자가 화면에서 해제함'}); accounts.reload(); }} />
                </HStack>
                <Text type="supporting">{s.reason}</Text>
                <Text type="supporting" color="secondary">
                  {`측정 ${fmtClock(s.measured_at)} · ${s.set_by} · ${s.release_at ? `${fmtClock(s.release_at)} 이후 시험 호출` : s.status === 'auth_blocked' ? '재로그인 확인 후 해제' : '시험 호출 성공 시 해제'}`}
                </Text>
                {s.evidence && (
                  <Text type="supporting" color="secondary" maxLines={2}>
                    근거: {s.evidence}
                  </Text>
                )}
              </VStack>
            ))}
          </VStack>
        ),
    },
    {key: 'used_by', header: '쓰는 프로필', renderCell: a => (a.used_by.length ? a.used_by.map((u: Row) => `${u.name}${u.as === 'fallback' ? ' (대체)' : ''}`).join(', ') : <Text color="secondary">없음</Text>)},
    {
      key: 'id', header: '', width: pixel(150), align: 'end',
      renderCell: a => (
        <HStack gap={1} hAlign="end">
          <Button size="sm" variant="ghost" label="편집" onClick={() => setEdit(a)} />
          <Button size="sm" variant="ghost" label="삭제" onClick={() => setRemove(a)} />
        </HStack>
      ),
    },
  ];

  return (
    <Page
      title="AI 계정"
      description="모델을 부를 자격증명의 위치를 등록합니다(캘린더 · 메일 서버 계정은 “연결 계정” 화면). Iris는 API 키나 토큰을 저장하지 않습니다 — 키는 환경 변수에서 읽고, CLI 로그인은 각 CLI가 단독으로 관리합니다."
      summary={accountsSummary(accounts.data)}
      error={accounts.error}
      actions={<Button label="계정 추가" variant="primary" onClick={() => setEdit('new')} />}>
      {notice && (
        <Banner status={notice.warnings.length ? 'warning' : 'success'} title={`계정 “${notice.account.name}” 저장됨`} isDismissable onDismiss={() => setNotice(null)} collapsible={false}>
          <VStack gap={1}>
            {notice.warnings.map(w => (
              <Text key={w}>주의: {w}</Text>
            ))}
            {loginHint(notice.account) && <LoginHint hint={loginHint(notice.account)!} />}
          </VStack>
        </Banner>
      )}
      <Table
        data={accounts.data ?? []}
        columns={narrowColumns(columns, isNarrow, {
          // 실행기 · 공급자는 편집 대화상자에 보이지 않으므로(추가할 때만 고른다) 좁은 폭에서는 이름 칸에 붙인다.
          name: {renderCell: a => (
            <VStack gap={0.5}>
              <Text weight="semibold">{a.name}</Text>
              <Text type="supporting" color="secondary">
                {`${a.runner}${a.runner === 'native' ? ` · ${a.provider}` : ''} · ${a.id}`}
                {a.identity ? ` · 실제 ID ${a.identity}` : ''}
              </Text>
            </VStack>
          )},
          states: {header: '상태'},
          id: {},
        })}
        idKey="id"
        verticalAlign="top"
        emptyState={<EmptyState title="계정이 없습니다" description="작업자가 쓸 로그인을 추가하세요. fake 실행기는 계정 없이도 됩니다." actions={<Button label="계정 추가" variant="secondary" onClick={() => setEdit('new')} />} />}
      />
      <Block
        title="사용량"
        hint="모든 모델 호출을 계정별로 셉니다."
        actions={<InfoTip label="사용량 설명" content="모든 모델 호출(대화·요약·회고·검색·위임·검토)을 계정별로 셉니다. 토큰은 입력·출력·캐시를 합친 값이고, 비용은 계정에 적은 단가로 셈한 추정입니다. “알려 준 한도”는 값마다 언제 본 값인지 붙고, 초기화 시각이 지난 값은 퍼센트 없이 “지난 창”으로 알립니다. agy 계정은 “한도 새로고침”으로 실행 없이 지금 값을 읽을 수 있고(모델 호출 없음 · 60초 간격), Claude · Codex 계정은 그 계정으로 실행이 돌 때 바뀝니다." />}>
        <Table data={usage.data ?? []} columns={narrowColumns(usageColumns, isNarrow, {
            name: {header: '계정 · 사용량', renderCell: u => (
              <VStack gap={2}>
                <Text weight="semibold">{u.name}</Text>
                {usageLine('오늘', todayCell(u))}
                {usageLine('7일', <Text>{period(u, u.week, u.cli_runs.week)}</Text>)}
                {usageLine('30일', monthCell(u))}
                {usageLine('하루 예산', budgetCell(u))}
                {usageLine('알려 준 한도', limitsCell(u))}
              </VStack>
            )},
          })}
          idKey="id" verticalAlign="top" emptyState={<EmptyState title="아직 사용 기록이 없습니다" isCompact />} />
      </Block>
      <AccountRunUsage isNarrow={isNarrow} refreshSeq={refreshSeq} />
      {edit && (
        <AccountDialog
          key={edit === 'new' ? 'new' : edit.id}
          account={edit === 'new' ? null : edit}
          isOpen
          onClose={() => setEdit(null)}
          onSaved={r => {
            setNotice({account: r.account, warnings: r.warnings ?? []});
            accounts.reload();
          }}
        />
      )}
      <FormDialog
        title={`계정 “${remove?.name}” 삭제`}
        subtitle="실제로 삭제합니다. 숨김 상태로 남지 않으며, 다른 계정을 추가해도 되살아나지 않습니다. CLI의 로그인 자체는 건드리지 않습니다."
        isOpen={Boolean(remove)}
        onClose={() => setRemove(null)}
        submitLabel="삭제"
        isDestructive
        onSubmit={async () => {
          await api('DELETE', `/api/accounts/${remove!.id}`);
          accounts.reload();
        }}>
        {remove?.used_by.length ? <Banner status="warning" title={`이 계정을 쓰는 프로필: ${remove.used_by.map((u: Row) => u.name).join(', ')}`} description="먼저 프로필의 계정을 바꿔야 삭제할 수 있습니다." /> : <Text>이 계정을 쓰는 프로필이 없습니다.</Text>}
      </FormDialog>
    </Page>
  );
}
