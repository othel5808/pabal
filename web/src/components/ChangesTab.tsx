// 오른쪽 칸의 "변경" 탭(대화 파일 탐색기 5 · 2단계). 3 ~ 4단계에서 파일 트리 아래에 있던 "변경" 묶음을 옮겨 왔다. 읽기 전용.
// 위에 브랜치 · 머리 커밋 · push 전 커밋 수, 그 아래 커밋하지 않은 변경(상태 · 경로 · +줄 −줄). 누르면 보기 칸에 변경(diff)으로 연다.
// 뿌리(어디)와 git 정보는 파일 칸(FilePanel)이 읽은 것을 그대로 받는다 — 파일 탭과 같은 곳을 본다.
import React from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {List, ListItem} from '@astryxdesign/core/List';
import {VStack} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {GroupTitle} from '../ui';
import type {FileGitInfo} from '../api';
import {STATUS_INFO, gitHeadText, type PickedFile} from '../filePanel';

export interface ChangesTabProps {
  /** 보는 뿌리(파일 칸의 "어디") */
  root: string;
  /** null이면 git 아님 */
  git: FileGitInfo | null;
  picked: PickedFile | null;
  onPick: (f: PickedFile) => void;
}

export function ChangesTab({root, git, picked, onPick}: ChangesTabProps) {
  if (!git) return <EmptyState isCompact title="git 아님 — 변경을 따라가지 않습니다" />;
  const changes = git.changes;
  return (
    <VStack gap={2}>
      <Text type="supporting" color="secondary" maxLines={2} hasTruncateTooltip>
        {gitHeadText(git)}
      </Text>
      <GroupTitle title="커밋하지 않은 변경" count={changes.length ? `${changes.length}${git.changes_truncated ? '+' : ''}` : null} />
      {changes.length === 0 ? (
        <Text type="supporting" color="secondary">
          커밋하지 않은 변경이 없습니다.
        </Text>
      ) : (
        <List density="compact" aria-label="커밋하지 않은 변경">
          {changes.map(c => (
            <ListItem
              key={c.path}
              label={
                <Text type="code" maxLines={1} hasTruncateTooltip>
                  {c.path}
                </Text>
              }
              startContent={<Badge variant={STATUS_INFO[c.status].variant} label={STATUS_INFO[c.status].short} />}
              endContent={
                <Text type="supporting" color="secondary" hasTabularNumbers textWrap="nowrap">
                  {c.add === null && c.del === null ? '바이너리' : `+${c.add ?? '?'} −${c.del ?? '?'}`}
                </Text>
              }
              isSelected={picked?.root === root && picked.path === c.path && picked.view === 'diff'}
              onClick={() => onPick({root, path: c.path, view: 'diff'})}
            />
          ))}
        </List>
      )}
      {git.changes_truncated && (
        <Text type="supporting" color="secondary">
          변경이 많아 앞부분만 보입니다.
        </Text>
      )}
    </VStack>
  );
}

export default ChangesTab;
