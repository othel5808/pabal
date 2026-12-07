// 대화 파일 탐색기 API(GET /api/files/…)의 응답 모양. api.ts가 다시 내보낸다 — 순수 모듈(filePanel.ts)과 시험이 브라우저 전용인 api.ts 없이 쓰게 따로 둔다.

export interface FileRoot {
  /** `workspace` 또는 `project:<프로젝트 id>` */
  id: string;
  kind: 'workspace' | 'project';
  name: string;
  /** 보여 주기용 절대 경로(요청에는 쓰지 않는다). 볼 수 없는 뿌리는 null — 데이터 홈 경로를 싣지 않는다. */
  path: string | null;
  project_id: string | null;
  exists: boolean;
  viewable: boolean;
  reason: string | null;
}
export interface SessionFolder {
  root_id: string;
  rel: string;
  /** false면 대화 폴더가 어느 뿌리에도 안 들어 기본 작업 폴더 맨 위로 둔 것 */
  matched: boolean;
}
export interface FileRootsResponse {
  roots: FileRoot[];
  /** session을 주었을 때 그 대화의 폴더, 아니면 null */
  session: SessionFolder | null;
}
export type FileGitStatus = 'modified' | 'added' | 'deleted' | 'untracked' | 'ignored';
export interface FileGitChange {
  path: string;
  status: Exclude<FileGitStatus, 'ignored'>;
  add: number | null;
  del: number | null;
}
export interface FileGitInfo {
  top: string;
  branch: string | null;
  head: {hash: string; subject: string} | null;
  /** push 전 커밋 수(상류가 없으면 null) */
  ahead: number | null;
  changes: FileGitChange[];
  changes_truncated: boolean;
}
export interface FileEntry {
  name: string;
  path: string;
  kind: 'file' | 'dir' | 'link_outside' | 'link_broken';
  link: boolean;
  size: number | null;
  mtime: number | null;
  git: FileGitStatus | null;
  changed: number;
  heavy: boolean;
  project: {id: string; name: string} | null;
}
export interface DirListing {
  root: FileRoot;
  path: string;
  entries: FileEntry[];
  total: number;
  truncated: boolean;
  /** null이면 "git 아님" */
  git: FileGitInfo | null;
}
export type FileKind = 'text' | 'markdown' | 'image' | 'audio' | 'video' | 'pdf' | 'html' | 'svg' | 'binary';
export interface FileContent {
  root: FileRoot;
  path: string;
  name: string;
  size: number;
  mtime: number;
  kind: FileKind;
  media_type: string;
  /** 글(글 · 마크다운 · HTML · SVG)이면 앞부분, 아니면 null */
  text: string | null;
  truncated: boolean;
  git: FileGitStatus | null;
}
export interface FileDiff {
  root: FileRoot;
  path: string;
  git: boolean;
  status: FileGitStatus | null;
  diff: string;
  truncated: boolean;
}
/** 내용 찾기의 맞은 곳: text 안의 자리(UTF-16 단위 — String.slice로 그대로 쓴다). */
export interface FileSearchRange {
  start: number;
  length: number;
}
export interface FileSearchHit {
  /** 줄 번호(1부터) */
  line: number;
  /** 줄 글(길면 첫 맞은 곳 둘레만) */
  text: string;
  cut_before: boolean;
  cut_after: boolean;
  ranges: FileSearchRange[];
}
export interface FileSearchFile {
  /** 뿌리 기준 경로 — fileContent · fileDiff에 그대로 */
  path: string;
  hits: FileSearchHit[];
}
export interface FileSearch {
  root: FileRoot;
  /** 찾은 폴더(뿌리 기준) */
  path: string;
  q: string;
  /** git grep으로 찾았는가(무시된 파일 제외) */
  git: boolean;
  files: FileSearchFile[];
  matches: number;
  /** 상한에 닿아 앞부분만 */
  truncated: boolean;
  reason: 'max_matches' | 'max_files' | 'timeout' | 'output' | null;
}
