// 오른쪽 칸의 "진행" 탭(대화 파일 탐색기 5 · 3단계). 이 대화에서 지금 돌고 있는 것과 상태를 한곳에 모아 보이기만 한다:
// 창 사용(GET …/context) · 하위 에이전트 · 백그라운드 명령(GET …/agents — 그 API가 가린 명령 글은 가려진 채) · 지속 목표(GET …/goal) ·
// 되돌리기 스냅숏(GET …/checkpoints). 멈추기 · 목표 바꾸기 · 되돌리기 단추는 두지 않는다 — 되돌리기는 대화 기록의 스냅숏 줄(ChatRollback)에서 한다.
// 줄 만들기는 ../runTab.ts(순수 로직). 다시 읽는 때는 useRunData: 턴이 도는 동안은 useData와 같은 주기(서버 이벤트 · 30초),
// 멈춰 있으면 탭을 열 때 · 새로고침 때 · 턴이 끝날 때만.
import React, {useEffect, useRef, useState} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {List, ListItem} from '@astryxdesign/core/List';
import {ProgressBar} from '@astryxdesign/core/ProgressBar';
import {HStack, VStack} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {api, useTick} from '../api';
import type {ContextResponse} from '../chatContext';
import type {GoalResponse} from '../chatGoal';
import type {CheckpointList} from '../chatRollback';
import {AGENT_GROUPS, agentRows, checkpointView, contextView, goalView, type RunAgentsResponse} from '../runTab';
import {GroupTitle, Time} from '../ui';

/** useData와 같은 주기(서버 이벤트가 없을 때). */
const BUSY_POLL_MS = 30_000;

/**
 * GET 결과를 읽는다. busy(대화의 턴이 도는 중)인 동안은 서버 이벤트 · 30초마다 다시 읽고, 아니면 처음(탭을 열 때) · reloadKey가 바뀔 때만 읽는다.
 * busy가 풀리는 때에도 한 번 더 읽어 끝난 상태를 보인다.
 */
export function useRunData<T>(path: string, busy: boolean, reloadKey: string): {data: T | undefined; error: string | null} {
  const [state, setState] = useState<{path: string; data: T | undefined; error: string | null}>({path, data: undefined, error: null});
  const tick = useTick();
  const [beat, setBeat] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setBeat(b => b + 1), BUSY_POLL_MS);
    return () => clearInterval(t);
  }, [busy]);
  const live = busy ? `${tick}:${beat}` : 'idle';
  useEffect(() => {
    const mine = ++seq.current;
    api<T>('GET', path).then(
      data => mine === seq.current && setState({path, data, error: null}),
      (e: Error) => mine === seq.current && setState(prev => ({path, data: prev.path === path ? prev.data : undefined, error: e.message})),
    );
  }, [path, reloadKey, live]);
  return {data: state.path === path ? state.data : undefined, error: state.path === path ? state.error : null};
}

export interface RunTabProps {
  sessionId: string;
  /** 대화의 턴이 도는 중(다시 읽는 주기를 정한다). */
  busy: boolean;
  /** 칸의 새로고침 · 턴 끝마다 바뀐다(다시 읽는다). */
  reloadKey: string;
  /** 칸이 이미 읽은 하위 에이전트 · 백그라운드 명령(탭의 수와 같은 값). */
  agents: {data: RunAgentsResponse | undefined; error: string | null};
}

/** 묶음 하나: 묶음 제목(13 굵게 + 흐린 개수 — ui.tsx GroupTitle)과 내용. */
function Block({title, count, children}: {title: React.ReactNode; count?: number | null; children: React.ReactNode}) {
  return (
    <VStack gap={1}>
      <GroupTitle title={title} count={count || null} />
      {children}
    </VStack>
  );
}

const Note = ({children}: {children: React.ReactNode}) => (
  <Text type="supporting" color="secondary">
    {children}
  </Text>
);

export function RunTab({sessionId, busy, reloadKey, agents}: RunTabProps) {
  const base = `/api/sessions/${encodeURIComponent(sessionId)}`;
  const context = useRunData<ContextResponse>(`${base}/context`, busy, reloadKey);
  const goal = useRunData<GoalResponse>(`${base}/goal`, busy, reloadKey);
  const checkpoints = useRunData<CheckpointList>(`${base}/checkpoints`, busy, reloadKey);
  const ctx = contextView(context.data);
  // 걸린 시간은 읽은 때를 기준으로 센다(다시 읽을 때마다 새로 셈).
  const [at, setAt] = useState(() => Date.now());
  useEffect(() => setAt(Date.now()), [agents.data]);
  const rows = agentRows(agents.data, at);
  const g = goalView(goal.data);
  const cp = checkpointView(checkpoints.data);
  return (
    <VStack gap={4}>
      <Block title="이 대화의 창 사용">
        {ctx.percent != null && <ProgressBar label="창 사용" isLabelHidden value={ctx.percent} variant={ctx.tone} />}
        <Note>{context.error && !context.data ? `읽지 못했습니다: ${context.error}` : ctx.headline}</Note>
        {ctx.parts.length > 0 && (
          <List density="compact" aria-label="창 사용 큰 항목">
            {ctx.parts.map(p => (
              <ListItem
                key={p.label}
                label={<Text type="supporting">{p.label}</Text>}
                endContent={
                  <Text type="supporting" color="secondary" hasTabularNumbers textWrap="nowrap">
                    {p.text}
                  </Text>
                }
              />
            ))}
          </List>
        )}
      </Block>
      {AGENT_GROUPS.map(grp => {
        const mine = rows.filter(r => r.group === grp.id);
        if (grp.id === 'other' && !mine.length) return null;
        return (
          <Block key={grp.id} title={grp.label} count={mine.length}>
            {mine.length === 0 ? (
              <Note>{agents.error && !agents.data ? `읽지 못했습니다: ${agents.error}` : '없습니다.'}</Note>
            ) : (
              <List density="compact" aria-label={grp.label}>
                {mine.map(r => (
                  <ListItem
                    key={r.key}
                    label={
                      <Text type="supporting" maxLines={1} hasTruncateTooltip>
                        {r.title}
                      </Text>
                    }
                    description={[r.status, r.elapsed].filter(Boolean).join(' · ')}
                  />
                ))}
              </List>
            )}
          </Block>
        );
      })}
      {g && (
        <Block title="지속 목표">
          <HStack gap={2} vAlign="center">
            <Badge variant={g.tone} label={g.state} />
            <Text type="supporting" maxLines={2} hasTruncateTooltip>
              {g.text}
            </Text>
          </HStack>
          <Note>{g.detail}</Note>
        </Block>
      )}
      <Block title="되돌리기 스냅숏" count={cp.count}>
        {cp.latest ? (
          <HStack gap={1} vAlign="center" wrap="wrap">
            <Note>가장 최근: {cp.latest.text} ·</Note>
            <Time ms={cp.latest.ts} />
          </HStack>
        ) : (
          <Note>{checkpoints.error && !checkpoints.data ? `읽지 못했습니다: ${checkpoints.error}` : cp.note}</Note>
        )}
        <Note>되돌리기는 대화 기록의 스냅숏 줄이나 입력칸 /rollback에서 합니다.</Note>
      </Block>
    </VStack>
  );
}

export default RunTab;
