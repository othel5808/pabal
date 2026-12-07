// 들어오는 웹훅 — 설정 화면. 받는 곳의 목록과 수를 보이고, 여기서 만들기 · 고치기 · 켜고 끄기 · 비밀값 다시 만들기 · 시험 보내기 · 지우기를 한다.
// 서버의 /api/webhooks 쓰기는 웹 화면(Origin 있음)에서만 받고, 처리자는 웹의 사용자다(같은 일은 터미널의 iris webhook에서도). 에이전트에게는 이 길이 없다.
// 비밀값은 만들기 · rotate 응답에서 한 번 받아 대화상자에 보이고, 닫으면 상태에서 지운다(브라우저 저장소 · 주소에 넣지 않는다). 글과 검사는 ../inboundWebhooks.ts.
import {useState} from 'react';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Divider} from '@astryxdesign/core/Divider';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {InfoTip} from '@astryxdesign/core/InfoTip';
import {HStack, VStack} from '@astryxdesign/core/Stack';
import {Switch} from '@astryxdesign/core/Switch';
import {Table, proportional, type TableColumn} from '@astryxdesign/core/Table';
import {Text} from '@astryxdesign/core/Text';
import {TextArea} from '@astryxdesign/core/TextArea';
import {TextInput} from '@astryxdesign/core/TextInput';
import {api, useData, type Row} from '../api';
import {writeClipboard} from '../copy';
import {Block, CodeText, FormDialog, Mono, Page, Pick, Time, fmtClock, narrowColumns, useNarrow} from '../ui';
import {
  SECRET_ONCE_NOTE,
  WEBHOOK_COMMANDS,
  WEBHOOK_EMPTY_TITLE,
  WEBHOOK_LIMIT_NOTE,
  WEBHOOK_NOTE,
  WEBHOOK_SCHEMES,
  changedText,
  createWebhookBody,
  emptyWebhookForm,
  formFromLine,
  narrowSummary,
  patchWebhookBody,
  removeConfirmText,
  rotateConfirmText,
  schemeText,
  secretPlaceNote,
  secretReveal,
  testResultText,
  webhookFormError,
  webhookLines,
  type SecretReveal,
  type WebhookForm,
  type WebhookLine,
} from '../inboundWebhooks';

type LineRow = WebhookLine & Row;

function Commands() {
  return (
    <Block title="터미널에서 쓸 명령" hint="같은 일을 터미널에서 사용자로 할 때 씁니다. 에이전트 이름표(--as agent)로는 거절됩니다.">
      <VStack gap={2}>
        {WEBHOOK_COMMANDS.map(c => (
          <VStack key={c.cmd} gap={0.5}>
            <CodeText text={c.cmd} />
            <Text type="supporting" color="secondary">
              {c.what}
            </Text>
          </VStack>
        ))}
      </VStack>
    </Block>
  );
}

/** 만들기 · 고치기 양식의 칸. 고치기에서는 이름 · 서명 방식을 바꾸지 않는다(밖의 서비스 설정과 어긋나므로). */
function FormFields({form, set, mode, projects}: {form: WebhookForm; set: (f: WebhookForm) => void; mode: 'create' | 'edit'; projects: Row[]}) {
  return (
    <>
      {mode === 'create' ? (
        <TextInput label="이름" value={form.name} onChange={v => set({...form, name: v})} isRequired placeholder="예: gh-pr" description="영문 소문자 · 숫자 · “-”로 1~40자. 받는 주소 /hooks/in/<이름>에 들어갑니다." />
      ) : (
        <Text type="supporting" color="secondary">
          이름 · 서명 방식은 바꾸지 않습니다 — 밖의 서비스 설정과 어긋나므로, 바꾸려면 지우고 다시 만듭니다.
        </Text>
      )}
      <Pick label="프로젝트" options={projects.map(p => ({value: p.id, label: p.name}))} value={form.project} onChange={v => set({...form, project: v})} description="작업은 이 프로젝트의 기본 프로필이 맡습니다." />
      {mode === 'create' && (
        <Pick label="서명 방식" options={WEBHOOK_SCHEMES.map(s => ({value: s, label: schemeText(s)}))} value={form.scheme} onChange={v => set({...form, scheme: v})} />
      )}
      <TextInput label="작업 제목 틀" value={form.title} onChange={v => set({...form, title: v})} isRequired placeholder="예: PR {{payload.pull_request.title}}" description="한 줄. 쓸 수 있는 자리: {{event}} · {{delivery}} · {{webhook}} · {{payload.<점으로 이은 경로>}}" />
      <TextArea label="작업 본문 틀" isOptional value={form.body} onChange={v => set({...form, body: v})} description="받은 내용은 이 글 아래 “밖에서 온 자료”로 따로 실리며 지시로 쓰이지 않습니다." />
      <TextInput label="이벤트 종류" isOptional value={form.events} onChange={v => set({...form, events: v})} placeholder="예: pull_request, push" description="쉼표로 나눕니다. 비우면 모든 이벤트를 받습니다." />
    </>
  );
}

/** 비밀값을 한 번 보이는 대화상자. 닫으면 부르는 쪽이 값을 지운다. */
function SecretDialog({reveal, onClose}: {reveal: SecretReveal; onClose: () => void}) {
  const [copied, setCopied] = useState<string | null>(null);
  return (
    <FormDialog
      title={reveal.rotated ? `새 비밀값: ${reveal.name}` : `만들었습니다: ${reveal.name}`}
      subtitle={reveal.rotated ? '예전 값으로 서명한 요청은 이제 거절됩니다.' : `${schemeText(reveal.scheme)} · 받는 주소 ${reveal.path}`}
      isOpen
      width={620}
      submitLabel="다 넣었습니다"
      onClose={onClose}
      onSubmit={async () => undefined}>
      <Banner status="warning" title={SECRET_ONCE_NOTE} />
      <VStack gap={1}>
        <Text weight="semibold">받는 주소</Text>
        <CodeText text={`<이 서버 주소>${reveal.path}`} />
        <Text type="supporting" color="secondary">
          POST — 지금 서버가 듣는 곳에서만 받습니다. 밖에서 닿게 하는 방법은 직접 고릅니다.
        </Text>
      </VStack>
      <VStack gap={1}>
        <Text weight="semibold">비밀값</Text>
        <Mono>{reveal.secret}</Mono>
        <HStack gap={2} vAlign="center" wrap="wrap">
          <Button
            size="sm"
            variant="secondary"
            label="비밀값 복사"
            clickAction={async () => {
              try {
                await writeClipboard({text: reveal.secret});
                setCopied('복사했습니다.');
              } catch (e) {
                setCopied((e as Error).message);
              }
            }}
          />
          {copied && (
            <Text type="supporting" color="secondary">
              {copied}
            </Text>
          )}
        </HStack>
      </VStack>
      <VStack gap={0.5}>
        {secretPlaceNote(reveal.scheme).map(l => (
          <Text key={l} type="supporting" color="secondary">
            {l}
          </Text>
        ))}
      </VStack>
    </FormDialog>
  );
}

/** 제목 옆 한 줄 요약: 받는 곳 수 · 켜진 수 · 비밀값 없는 수. */
function webhooksSummary(lines: WebhookLine[], isLoaded: boolean): string | undefined {
  if (!isLoaded) return undefined;
  const parts = [`받는 곳 ${lines.length}`, `켜짐 ${lines.filter(w => w.enabled).length}`];
  const missing = lines.filter(w => w.secretMissing).length;
  if (missing) parts.push(`비밀값 없음 ${missing}`);
  return parts.join(' · ');
}

export function WebhooksPage() {
  const hooks = useData<Row[]>('/api/webhooks');
  const projects = useData<Row[]>('/api/projects');
  const isNarrow = useNarrow();
  const lines = webhookLines(hooks.data) as LineRow[];
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<WebhookLine | null>(null);
  const [form, setForm] = useState<WebhookForm>(emptyWebhookForm());
  const [reveal, setReveal] = useState<SecretReveal | null>(null);
  const [confirm, setConfirm] = useState<{kind: 'rotate' | 'remove'; line: WebhookLine} | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ok: boolean; text: string} | null>(null);
  const at = (name: string) => `/api/webhooks/${encodeURIComponent(name)}`;

  /** 줄의 동작(켜고 끄기 · 시험 보내기)을 보내고 다시 읽는다. 실패하면 서버의 글을 띠로 보인다. */
  const act = async (run: () => Promise<void>) => {
    setNotice(null);
    try {
      await run();
    } catch (e) {
      setNotice({ok: false, text: (e as Error).message});
    }
    hooks.reload();
  };

  const runConfirm = async () => {
    if (!confirm) return;
    setBusy(true);
    setNotice(null);
    try {
      if (confirm.kind === 'rotate') setReveal(secretReveal(await api('POST', `${at(confirm.line.name)}/rotate`, {}), true));
      else await api('DELETE', at(confirm.line.name));
      setConfirm(null);
    } catch (e) {
      setConfirm(null);
      setNotice({ok: false, text: (e as Error).message});
    }
    setBusy(false);
    hooks.reload();
  };

  const actions = (w: LineRow) => (
    <HStack gap={1} vAlign="center" wrap="wrap">
      <Switch label={`${w.name} 켜기`} isLabelHidden value={w.enabled} changeAction={on => act(async () => void (await api('PATCH', at(w.name), {enabled: on})))} />
      <Button size="sm" variant="ghost" label="고치기" onClick={() => (setForm(formFromLine(w)), setEditing(w))} />
      <Button size="sm" variant="ghost" label="시험 보내기" tooltip="이 받는 곳의 방식대로 서명한 시험 요청을 넣습니다. 만들어진 작업도 진짜 작업입니다." clickAction={() => act(async () => setNotice(testResultText(await api('POST', `${at(w.name)}/test`, {}))))} />
      <Button size="sm" variant="ghost" label="비밀값 다시 만들기" onClick={() => setConfirm({kind: 'rotate', line: w})} />
      <Button size="sm" variant="ghost" label="지우기" onClick={() => setConfirm({kind: 'remove', line: w})} />
    </HStack>
  );

  const columns: TableColumn<LineRow>[] = [
    {
      key: 'name', header: '받는 곳', width: proportional(2),
      renderCell: w => (
        <VStack gap={0.5}>
          <HStack gap={1} vAlign="center" wrap="wrap">
            <Text weight="semibold">{w.name}</Text>
            {w.secretMissing && <Badge variant="error" label="비밀값 없음" />}
            {isNarrow && !w.enabled && <Badge variant="neutral" label="꺼짐" />}
          </HStack>
          <CodeText text={w.path} />
          <Text type="supporting" color="secondary">
            만드는 작업: {w.title}
          </Text>
          {isNarrow && (
            <Text type="supporting" color="secondary">
              {narrowSummary(w, fmtClock)}
            </Text>
          )}
          {isNarrow && actions(w)}
        </VStack>
      ),
    },
    {key: 'project', header: '프로젝트', width: proportional(1)},
    {key: 'scheme', header: '방식', width: proportional(1)},
    {key: 'enabled', header: '상태', width: proportional(1), renderCell: w => (w.enabled ? <Badge variant="success" label="켜짐" /> : <Badge variant="neutral" label="꺼짐" />)},
    {key: 'events', header: '이벤트', width: proportional(1)},
    {key: 'lastReceivedAt', header: '마지막으로 받은 때', width: proportional(1), renderCell: w => <Time ms={w.lastReceivedAt} />},
    {key: 'received', header: '받음', width: proportional(1)},
    {key: 'rejected', header: '거절', width: proportional(1)},
    {key: 'changedAt', header: '마지막으로 바꾼 때', width: proportional(1), renderCell: w => <Text type="supporting">{changedText(w, fmtClock)}</Text>},
    {key: 'id', header: '', width: proportional(2), renderCell: actions},
  ];

  const editError = editing ? webhookFormError(form, 'edit') : null;
  const createError = creating ? webhookFormError(form, 'create') : null;

  return (
    <Page
      title="들어오는 웹훅"
      description="밖의 서비스(GitHub · GitLab 등)가 보낸 서명된 POST로 큐 작업을 만드는 받는 곳입니다. 받은 내용은 작업 본문에 “밖에서 온 자료”로 따로 실리며 지시로 쓰이지 않습니다. 프로젝트의 웹훅 주소(Iris가 밖으로 알리는 쪽)와는 다릅니다."
      summary={webhooksSummary(lines, hooks.data != null)}
      error={hooks.error}
      actions={<Button label="받는 곳 만들기" variant="primary" onClick={() => (setForm(emptyWebhookForm()), setCreating(true))} />}>
      <VStack gap={4}>
        <HStack gap={1} vAlign="center">
          <Text type="supporting" color="secondary">
            서명이 맞는 요청만 그 프로젝트에 큐 작업 하나를 만듭니다.
          </Text>
          <InfoTip
            label="받는 곳 설명과 알려진 한계"
            content={
              <VStack gap={1}>
                <Text>{WEBHOOK_NOTE}</Text>
                <Text>{WEBHOOK_LIMIT_NOTE}</Text>
              </VStack>
            }
          />
        </HStack>
        {notice && <Banner status={notice.ok ? 'success' : 'error'} title={notice.text} isDismissable onDismiss={() => setNotice(null)} />}
        <Table
          data={lines}
          columns={narrowColumns(columns, isNarrow, {name: {}})}
          idKey="id"
          verticalAlign="top"
          emptyState={<EmptyState title={WEBHOOK_EMPTY_TITLE} description="“받는 곳 만들기”나 터미널의 iris webhook add 로 만듭니다." />}
        />
        {lines.some(w => w.secretMissing) && (
          <Text color="secondary">“비밀값 없음”은 이 컴퓨터의 보관소(키체인)에 값이 없다는 뜻입니다 — 백업에서 되살렸을 때 그렇습니다. 그 받는 곳은 모든 요청을 거절하니 “비밀값 다시 만들기”로 새 값을 만들어 밖의 서비스에 다시 넣습니다.</Text>
        )}
        <Divider />
        <Commands />
      </VStack>

      <FormDialog
        title="받는 곳 만들기"
        subtitle="만든 뒤 비밀값과 받는 주소를 한 번만 보입니다."
        isOpen={creating}
        width={620}
        submitLabel="만들기"
        onClose={() => setCreating(false)}
        onSubmit={async () => {
          if (createError) throw new Error(createError);
          const r = await api('POST', '/api/webhooks', createWebhookBody(form));
          setForm(emptyWebhookForm());
          setReveal(secretReveal(r, false));
          hooks.reload();
        }}>
        <FormFields form={form} set={setForm} mode="create" projects={projects.data ?? []} />
      </FormDialog>

      {editing && (
        <FormDialog
          title={`고치기: ${editing.name}`}
          subtitle={`${editing.scheme} · ${editing.path}`}
          isOpen
          width={620}
          onClose={() => setEditing(null)}
          onSubmit={async () => {
            if (editError) throw new Error(editError);
            const body = patchWebhookBody(form, editing);
            if (Object.keys(body).length) await api('PATCH', at(editing.name), body);
            hooks.reload();
          }}>
          <FormFields form={form} set={setForm} mode="edit" projects={projects.data ?? []} />
        </FormDialog>
      )}

      {reveal && <SecretDialog reveal={reveal} onClose={() => setReveal(null)} />}

      {confirm && (
        <AlertDialog
          isOpen
          onOpenChange={open => !open && !busy && setConfirm(null)}
          title={confirm.kind === 'rotate' ? '비밀값을 다시 만들까요?' : '받는 곳을 지울까요?'}
          description={confirm.kind === 'rotate' ? rotateConfirmText(confirm.line.name) : removeConfirmText(confirm.line.name)}
          actionLabel={confirm.kind === 'rotate' ? '다시 만들기' : '지우기'}
          cancelLabel="취소"
          isActionLoading={busy}
          onAction={runConfirm}
        />
      )}
    </Page>
  );
}
