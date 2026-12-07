// 대화 화면 오른쪽 칸의 기능 탭 틀(대화 파일 탐색기 5). 맨 위 한 줄: 탭(파일 · 변경 · 진행, 수가 있으면 붙임) · 새로고침 · 닫기.
// 진행 탭의 수(돌고 있는 것)를 위해 하위 에이전트 · 백그라운드 명령(GET …/agents)은 칸이 읽어 진행 탭에 넘긴다.
// 탭 목록은 ../sidePanel.ts의 SIDE_TABS 한 곳에 있고, 탭의 내용은 탭마다 파일 하나다:
//   파일 → FilePanel.tsx(뿌리 읽기도 맡는다 — 변경 탭이 같은 "어디" · git 정보를 본다), 변경 → ChangesTab.tsx(FilePanel이 끼운다), 진행 → RunTab.tsx.
// FilePanel은 진행 탭에서도 내려놓지 않아(그리지만 않는다) 고른 곳 · 펼친 폴더 · 찾기가 탭을 오가도 그대로이고, 변경 수도 계속 붙는다.
import React, {useState} from 'react';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Tab, TabList} from '@astryxdesign/core/TabList';
import {Text} from '@astryxdesign/core/Text';
import {ArrowPathIcon, XMarkIcon} from '@heroicons/react/24/outline';
import type {PickedFile} from '../filePanel';
import {parseSideTab, sideTabs, type SideTab, type TabCount} from '../sidePanel';
import {FilePanel} from './FilePanel';
import {RunTab, useRunData} from './RunTab';
import {runCount, runOpens, type RunAgentsResponse} from '../runTab';

export interface SidePanelProps {
  sessionId: string;
  projectId: string | null;
  /** 대화의 턴이 끝날 때마다 바뀐다(다시 읽는다). */
  reloadKey: number;
  /** 대화의 턴이 도는 중 — 진행 탭 · 그 수를 다시 읽는 주기를 정한다. */
  busy: boolean;
  /** 고른 탭(브라우저에 기억 — 대화 화면이 들고 있다). */
  tab: SideTab;
  onTab: (t: SideTab) => void;
  onClose: () => void;
  picked: PickedFile | null;
  onPick: (f: PickedFile) => void;
}

export function SidePanel({sessionId, projectId, reloadKey, busy, tab, onTab, onClose, picked, onPick}: SidePanelProps) {
  const [refreshKey, setRefreshKey] = useState(0);
  const [changes, setChanges] = useState<TabCount | null>(null);
  // 진행 탭의 수(돌고 있는 것)는 탭을 열지 않아도 붙인다 — 하위 에이전트 · 백그라운드 명령은 칸이 읽어 진행 탭에 넘긴다.
  const runKey = `${reloadKey}:${refreshKey}`;
  // 진행 탭을 열 때마다 /agents를 다시 읽는다(쉬는 동안 다른 탭에서 바뀐 상태도 목록 · 수에 맞춘다). 처음 그릴 때는 이미 읽으므로 세지 않는다.
  const [prevTab, setPrevTab] = useState(tab);
  const [opens, setOpens] = useState(0);
  if (prevTab !== tab) {
    setPrevTab(tab);
    setOpens(runOpens(opens, prevTab, tab));
  }
  const agentsKey = `${runKey}:${opens}`;
  const agents = useRunData<RunAgentsResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/agents`, busy, agentsKey);
  const tabs = sideTabs({changes, run: runCount(agents.data)});
  const current = tabs.find(t => t.id === tab) ?? tabs[0]!;
  return (
    <VStack gap={2}>
      <HStack gap={1} vAlign="center">
        <StackItem size="fill">
          <TabList value={tab} onChange={v => onTab(parseSideTab(v))} size="sm" role="tablist" aria-label="오른쪽 칸 기능">
            {tabs.map(t => (
              <Tab key={t.id} value={t.id} label={t.label} endContent={
                  t.badge ? (
                    <Text type="supporting" color="secondary" hasTabularNumbers>
                      {t.badge}
                    </Text>
                  ) : undefined
                } />
            ))}
          </TabList>
        </StackItem>
        <IconButton label="새로고침" tooltip={`${current.label} 다시 읽기`} variant="ghost" size="sm" icon={<Icon icon={ArrowPathIcon} size="sm" />} onClick={() => setRefreshKey(k => k + 1)} />
        <IconButton label="파일 칸 닫기" tooltip="닫기" variant="ghost" size="sm" icon={<Icon icon={XMarkIcon} size="sm" />} onClick={onClose} />
      </HStack>
      <FilePanel
        sessionId={sessionId}
        projectId={projectId}
        reloadKey={reloadKey}
        refreshKey={refreshKey}
        tab={tab}
        onChangeCount={setChanges}
        picked={picked}
        onPick={onPick}
      />
      {tab === 'run' && <RunTab sessionId={sessionId} busy={busy} reloadKey={runKey} agents={agents} />}
    </VStack>
  );
}

export default SidePanel;
