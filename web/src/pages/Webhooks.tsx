// 들어오는 웹훅 — 보기만 하는 설정 화면. 받는 곳의 목록과 수를 보이고, 바꾸는 방법은 터미널 명령으로 안내한다.
// 만들기 · 켜고 끄기 · rotate · 지우기 · 시험 보내기는 iris webhook(사용자 이름표)에서만 한다 — 서버에 그 쓰기 API가 없다.
import {Badge} from '@astryxdesign/core/Badge';
import {Divider} from '@astryxdesign/core/Divider';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {HStack, VStack} from '@astryxdesign/core/Stack';
import {Table, proportional, type TableColumn} from '@astryxdesign/core/Table';
import {Text} from '@astryxdesign/core/Text';
import {useData, type Row} from '../api';
import {Block, Mono, Page, Time, narrowColumns, useNarrow} from '../ui';
import {WEBHOOK_COMMANDS, WEBHOOK_EMPTY_TITLE, WEBHOOK_NOTE, webhookLines, type WebhookLine} from '../inboundWebhooks';

type LineRow = WebhookLine & Row;

function Commands() {
  return (
    <Block title="바꿀 때 쓸 명령" hint="터미널에서 사용자로 실행합니다. 에이전트 이름표(--as agent)로는 거절됩니다.">
      <VStack gap={2}>
        {WEBHOOK_COMMANDS.map(c => (
          <VStack key={c.cmd} gap={0.5}>
            <Mono>{c.cmd}</Mono>
            <Text type="supporting" color="secondary">
              {c.what}
            </Text>
          </VStack>
        ))}
      </VStack>
    </Block>
  );
}

export function WebhooksPage() {
  const hooks = useData<Row[]>('/api/webhooks');
  const isNarrow = useNarrow();
  const lines = webhookLines(hooks.data) as LineRow[];

  const columns: TableColumn<LineRow>[] = [
    {
      key: 'name', header: '받는 곳', width: proportional(2),
      renderCell: w => (
        <VStack gap={0.5}>
          <HStack gap={1} vAlign="center" wrap="wrap">
            <Text weight="semibold">{w.name}</Text>
            {w.secretMissing && <Badge variant="error" label="비밀값 없음" />}
          </HStack>
          <Mono>{w.path}</Mono>
          <Text type="supporting" color="secondary">
            만드는 작업: {w.title}
          </Text>
          {isNarrow && (
            <Text type="supporting" color="secondary">
              {w.project} · {w.scheme} · 이벤트 {w.events} · 받음 {w.received} · 거절 {w.rejected}
            </Text>
          )}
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
  ];

  return (
    <Page
      title="들어오는 웹훅"
      description="밖의 서비스(GitHub · GitLab 등)가 보낸 서명된 POST로 큐 작업을 만드는 받는 곳입니다. 받은 내용은 작업 본문에 “밖에서 온 자료”로 따로 실리며 지시로 쓰이지 않습니다. 프로젝트의 웹훅 주소(Iris가 밖으로 알리는 쪽)와는 다릅니다."
      error={hooks.error}>
      <VStack gap={4}>
        <Text>{WEBHOOK_NOTE}</Text>
        <Table
          data={lines}
          columns={narrowColumns(columns, isNarrow, {name: {}, enabled: {}})}
          idKey="id"
          verticalAlign="top"
          emptyState={<EmptyState title={WEBHOOK_EMPTY_TITLE} description="iris webhook add 로 만듭니다. 아래 명령을 보세요." />}
        />
        {lines.some(w => w.secretMissing) && (
          <Text color="secondary">“비밀값 없음”은 이 컴퓨터의 보관소(키체인)에 값이 없다는 뜻입니다 — 백업에서 되살렸을 때 그렇습니다. 그 받는 곳은 모든 요청을 거절하니 iris webhook rotate 로 새 값을 만들어 밖의 서비스에 다시 넣습니다.</Text>
        )}
        <Divider />
        <Commands />
      </VStack>
    </Page>
  );
}
