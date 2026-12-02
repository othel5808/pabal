// 하네스가 기본으로 내주는 도구 전체.
import { BUILTIN_TOOLS, type Tool } from './tools.ts';
import { HARNESS_TOOLS } from './harness-tools.ts';

export const ALL_TOOLS: Tool[] = [...BUILTIN_TOOLS, ...HARNESS_TOOLS];

/** 도구가 어느 "하네스 기능"에 속하는지. 기능 사용 집계에 쓴다. */
export const FEATURE_OF: Record<string, string> = {
  delegate: '위임', request_review: '상호 검토', remember: '학습', load_skill: '스킬', save_skill: '스킬', todo: '할 일 목록',
  recall: '과거 기록 검색', process: '백그라운드 실행', propose_task: '작업 큐', ask_user: '사용자에게 묻기', web_fetch: '웹', web_search: '웹',
};
