// 하네스가 기본으로 내주는 도구 전체.
import { BUILTIN_TOOLS, type Tool } from './tools.ts';
import { HARNESS_TOOLS } from './harness-tools.ts';

export const ALL_TOOLS: Tool[] = [...BUILTIN_TOOLS, ...HARNESS_TOOLS];

/** 도구가 어느 "하네스 기능"에 속하는지. 기능 사용 집계에 쓴다. */
export const FEATURE_OF: Record<string, string> = {
  delegate: '위임', request_review: '상호 검토', remember: '학습', load_skill: '스킬', save_skill: '스킬', todo: '할 일 목록', user_todo: '사용자의 할 일',
  recall: '과거 기록 검색', process: '백그라운드 실행', propose_task: '작업 큐', propose_schedule: '일정', ask_user: '사용자에게 묻기', web_fetch: '웹', web_search: '웹', view_image: '이미지 보기', media_generate: '미디어 생성', handoff: '일 넘기기', mail: '우편함', email: '메일', email_draft: '메일', email_send: '메일',
};

/** 외부 도구 서버(MCP)의 도구는 이름이 정해져 있지 않으므로 접두어로 묶는다. */
export const MCP_FEATURE = '외부 도구(MCP)';
export const featureOf = (tool: string): string | undefined => (tool.startsWith('mcp__') ? MCP_FEATURE : FEATURE_OF[tool]);
