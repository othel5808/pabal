// 오른쪽 칸의 "진행" 탭 자리(대화 파일 탐색기 5). 이 대화에서 지금 돌고 있는 것과 상태(창 사용 · 하위 에이전트 · 백그라운드 명령 · 지속 목표 · 되돌리기 스냅숏)를
// 한곳에 모아 보이는 내용은 다음 단계(3/3)가 채운다. 지금은 자리만 둔다.
import React from 'react';
import {EmptyState} from '@astryxdesign/core/EmptyState';

export interface RunTabProps {
  sessionId: string;
  /** 칸의 새로고침을 누를 때마다 바뀐다. */
  refreshKey: number;
}

export function RunTab(_props: RunTabProps) {
  return <EmptyState isCompact title="곧 채웁니다" description="이 대화에서 돌고 있는 것과 상태를 여기에 모아 보입니다." />;
}

export default RunTab;
