// 하네스 기능을 모델이 쓰는 통로: 진행 단계 목록(todo) · 사용자의 할 일(user_todo) · 과거 대화 검색 · 백그라운드 실행 · 상호 검토 · 큐에 올리기 · 스킬.
// 도구는 얇다. 실제 동작은 루프가 넣어 주는 hooks(세션·DB를 아는 쪽)에 있다.
import type { Row } from '../core/db.ts';
import { capResult, classifyCommand, commandGuard, keychainRead, type Tool } from './tools.ts';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

const todo: Tool = {
  spec: {
    name: 'todo',
    description:
      '내가(에이전트가) 이번 요청에서 밟는 진행 단계 목록을 통째로 갱신한다. 사용자의 할 일(사용자가 직접 할 일 · 일정)이 아니다 — 그것은 user_todo. 세 단계 이상 걸리는 일은 시작할 때 목록을 만들고, 한 항목을 끝낼 때마다 다시 호출해 상태를 바꾼다. 목록은 대화가 요약돼도 남고 사용자 화면에 보인다. status: pending | doing | done | blocked(사용자 결정이 필요해 멈춘 것 — text에 이유를 적는다). doing은 한 번에 하나만 둔다.',
    input_schema: {
      type: 'object',
      properties: { items: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, status: { type: 'string', enum: ['pending', 'doing', 'done', 'blocked'] } }, required: ['text', 'status'] } } },
      required: ['items'],
    },
  },
  classify(input) {
    const n = Array.isArray(input.items) ? input.items.length : 0;
    return { kind: 'read', summary: `할 일 목록 갱신 (${n}개)` };
  },
  async run(input, ctx) {
    if (!ctx.hooks.todo) throw new Error('이 세션에서는 할 일 목록을 쓸 수 없습니다.');
    return ctx.hooks.todo(Array.isArray(input.items) ? (input.items as Row[]) : []);
  },
};

const userTodo: Tool = {
  spec: {
    name: 'user_todo',
    description:
      '사용자가 직접 할 일(사용자의 할 일 목록 — 일정 · 해야 할 일)을 읽고 · 적고 · 고치고 · 끝냄 처리한다. 내가 이번 요청에서 밟는 단계를 적는 todo와 다르다. 적어 두기만 하는 목록이라 적었다고 무엇이 실행되지 않는다. 사용자가 "할 일에 넣어 줘"라고 하거나 사용자의 일정에 관해 적어 둘 것이 생겼을 때 add(reason에 왜 적는지), "할 일에 있는 그거 해 줘"라고 하면 먼저 list로 찾는다. 사용자가 시키지 않은 항목을 함부로 끝냄 · 버림 처리하지 않는다. action: list(status: open 기본 | done | dropped | all, due: today | week — 밀린 것 포함) | show(id) | add(title 필수 · 한 줄, note, due, reason 필수) | update(id, title · note · due — due를 ""로 주면 기한을 지운다) | done(id) | reopen(id) | drop(id, 지우지 않고 버림으로 둔다). due는 사용자 지역 시간 기준 "2026-12-03" 또는 "2026-12-03 14:30"(또는 "오늘" · "내일" 뒤에 시각).',
    input_schema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'show', 'add', 'update', 'done', 'reopen', 'drop'] },
        id: { type: 'string' },
        title: { type: 'string' },
        note: { type: 'string' },
        due: { type: 'string', description: '"2026-12-03" | "2026-12-03 14:30" | "내일 9:00". list에서는 today | week' },
        reason: { type: 'string', description: 'add에서 왜 적는지(예: 사용자가 "할 일에 넣어 줘"라고 함)' },
        status: { type: 'string', enum: ['open', 'done', 'dropped', 'all'] },
      },
      required: ['action'],
    },
  },
  classify(input) {
    return { kind: 'read', summary: `사용자의 할 일 ${str(input.action)}${input.title ? `: ${str(input.title).slice(0, 80)}` : input.id ? ` ${str(input.id)}` : ''}` };
  },
  async run(input, ctx) {
    if (!ctx.hooks.userTodo) throw new Error('이 세션에서는 사용자의 할 일을 쓸 수 없습니다.');
    return capResult(ctx.hooks.userTodo(input), 12_000);
  },
};

const recall: Tool = {
  spec: {
    name: 'recall',
    description:
      '과거 대화와 작업 기록에서 찾는다. "전에 이거 어떻게 했지", 사용자가 이전에 정한 것, 같은 오류를 만난 적이 있는지 확인할 때 추측하지 말고 먼저 찾는다. query는 띄어 쓴 낱말이 모두 들어간 기록을 찾는다. scope: project(이 프로젝트, 기본) | all.',
    input_schema: { type: 'object', properties: { query: { type: 'string' }, scope: { type: 'string', enum: ['project', 'all'] } }, required: ['query'] },
  },
  classify(input) {
    return { kind: 'read', summary: `과거 기록 찾기: ${str(input.query).slice(0, 80)}` };
  },
  async run(input, ctx) {
    if (!ctx.hooks.recall) throw new Error('이 세션에서는 과거 기록을 찾을 수 없습니다.');
    return capResult(ctx.hooks.recall(str(input.query), str(input.scope) || 'project'), 12_000);
  },
};

const processTool: Tool = {
  spec: {
    name: 'process',
    description:
      '오래 도는 명령(개발 서버, 감시 빌드, 긴 테스트)을 백그라운드로 돌린다. action: start(command 필요 — 바로 돌아오고 id를 준다) | status(id의 최근 출력과 상태, id를 비우면 목록) | stop(id). 금방 끝나는 명령은 bash를 쓴다.',
    input_schema: { type: 'object', properties: { action: { type: 'string', enum: ['start', 'status', 'stop'] }, command: { type: 'string' }, id: { type: 'string' }, lines: { type: 'integer', description: 'status에서 볼 출력 줄 수(기본 40)' } }, required: ['action'] },
  },
  classify(input) {
    const a = str(input.action);
    if (a === 'start') {
      const k = classifyCommand(str(input.command));
      return { kind: k === 'read' ? 'exec' : k, guarded: commandGuard(str(input.command)) ?? undefined, blocked: keychainRead(str(input.command)) ?? undefined, summary: `백그라운드 실행 $ ${str(input.command).replace(/\s+/g, ' ').slice(0, 160)}` };
    }
    if (a === 'stop') return { kind: 'exec', summary: `백그라운드 중지 ${str(input.id)}` };
    return { kind: 'read', summary: `백그라운드 상태 ${str(input.id) || '(목록)'}` };
  },
  async run(input, ctx) {
    const p = ctx.hooks.proc;
    if (!p) throw new Error('이 세션에서는 백그라운드 실행을 쓸 수 없습니다.');
    const a = str(input.action);
    if (a === 'start') {
      if (!str(input.command).trim()) throw new Error('command가 비어 있습니다.');
      return p.start(str(input.command));
    }
    if (a === 'stop') return p.stop(str(input.id));
    return capResult(p.status(str(input.id) || null, Number(input.lines) || 40), 12_000);
  },
};

const requestReview: Tool = {
  spec: {
    name: 'request_review',
    description:
      '다른 에이전트(다른 프로필·다른 모델)에게 지금까지의 작업을 독립적으로 검토받는다. 검토자는 이 대화를 보지 않고 변경 내용과 네가 적은 focus만 읽기 전용으로 본 뒤 "막는 결함"과 "권고"를 돌려준다. 되돌리기 어려운 변경, 설계 선택, 스스로 확신이 없는 결과물에 쓴다. 자잘한 수정마다 부르지 않는다(요청 한 번에 쓸 수 있는 횟수가 정해져 있다). focus에는 무엇을 했는지와 특히 봐 줬으면 하는 점을 스스로 완결되게 적는다. reviewer를 비우면 이 프로필에 지정된 검토자가 본다.',
    input_schema: { type: 'object', properties: { focus: { type: 'string' }, reviewer: { type: 'string', description: '검토를 맡길 프로필 이름(선택)' } }, required: ['focus'] },
  },
  classify(input) {
    return { kind: 'read', summary: `검토 요청${input.reviewer ? ` → ${str(input.reviewer)}` : ''}: ${str(input.focus).replace(/\s+/g, ' ').slice(0, 100)}` };
  },
  async run(input, ctx) {
    if (!ctx.hooks.review) throw new Error('이 세션에서는 검토를 요청할 수 없습니다.');
    return capResult(await ctx.hooks.review(str(input.focus), str(input.reviewer) || null), 12_000);
  },
};

const proposeTask: Tool = {
  spec: {
    name: 'propose_task',
    description:
      '지금 대화에서 바로 끝낼 수 없는 일을 작업 큐에 올리자고 제안한다(예: 사용자가 "이거 목표로 넣어 줘"라고 했을 때, 범위 밖에서 발견한 고칠 거리, 오래 걸리는 별개의 일). 사용자가 확인함에서 승인하면 큐에 들어가 전용 작업 폴더에서 실행 → 시스템 검증 → 독립 리뷰 → 반영까지 사람이 지켜보지 않아도 진행된다. body에는 목표·관련 파일·끝난 상태의 기준을 이 대화를 모르는 작업자가 읽어도 되게 적는다.',
    input_schema: { type: 'object', properties: { title: { type: 'string' }, body: { type: 'string' }, profile: { type: 'string', description: '맡길 프로필 이름(선택, 기본은 프로젝트의 기본 프로필)' } }, required: ['title', 'body'] },
  },
  classify(input) {
    return { kind: 'read', summary: `큐에 올리기 제안: ${str(input.title).slice(0, 100)}` };
  },
  async run(input, ctx) {
    if (!ctx.hooks.proposeTask) throw new Error('이 세션은 프로젝트에 속하지 않아 작업을 제안할 수 없습니다.');
    return ctx.hooks.proposeTask(str(input.title), str(input.body), str(input.profile) || null);
  },
};

const proposeSchedule: Tool = {
  spec: {
    name: 'propose_schedule',
    description:
      '되풀이해서 돌릴 일을 일정으로 만들자고 제안한다(예: 사용자가 "매일 아침 이거 확인해 줘", "매주 의존성 점검해 줘"라고 했을 때). 사용자가 확인함에서 승인하면, 정한 시각마다 작업이 큐에 만들어져 지켜보지 않아도 진행된다. cron은 "분 시 일 월 요일" 다섯 칸(이 컴퓨터의 시간대) 또는 "@every 30m" 꼴. body에는 매번 할 일을 이 대화를 모르는 작업자가 읽어도 되게 적는다.',
    input_schema: { type: 'object', properties: { name: { type: 'string', description: '일정 이름(짧게)' }, cron: { type: 'string', description: '예: "0 9 * * 1-5"(평일 9시), "@every 6h"' }, title: { type: 'string', description: '매번 만들어질 작업의 제목' }, body: { type: 'string' }, profile: { type: 'string', description: '맡길 프로필 이름(선택)' } }, required: ['name', 'cron', 'title', 'body'] },
  },
  classify(input) {
    return { kind: 'read', summary: `일정 제안: ${str(input.name)} (${str(input.cron)})` };
  },
  async run(input, ctx) {
    if (!ctx.hooks.proposeSchedule) throw new Error('이 세션은 프로젝트에 속하지 않아 일정을 제안할 수 없습니다.');
    return ctx.hooks.proposeSchedule({ name: str(input.name), cron: str(input.cron), title: str(input.title), body: str(input.body), profile: str(input.profile) || null });
  },
};

const saveSkill: Tool = {
  spec: {
    name: 'save_skill',
    description:
      '되풀이해서 쓸 절차를 스킬로 저장한다. 여러 단계를 거쳐 어렵게 알아낸 방법, 사용자가 "앞으로 이렇게 해"라고 정한 작업 순서가 대상이다. 한 문장짜리 사실은 remember를 쓴다. description은 "언제 이 스킬을 불러야 하는지"가 드러나게 적는다(다음 세션은 이 한 줄만 보고 판단한다). 같은 이름이 있으면 고쳐 쓴다. 저장한 스킬은 사용자가 승인한 뒤 목록에 나타난다.',
    input_schema: { type: 'object', properties: { name: { type: 'string', description: '영문 소문자·숫자·하이픈' }, description: { type: 'string' }, body: { type: 'string', description: '절차 본문(마크다운). 단계, 쓸 명령, 흔한 함정, 끝났는지 확인하는 방법.' } }, required: ['name', 'description', 'body'] },
  },
  classify(input) {
    return { kind: 'read', summary: `스킬 저장: ${str(input.name)}` };
  },
  async run(input, ctx) {
    if (!ctx.hooks.saveSkill) throw new Error('이 세션에서는 스킬을 저장할 수 없습니다.');
    return ctx.hooks.saveSkill(str(input.name), str(input.description), str(input.body));
  },
};

export const HARNESS_TOOLS: Tool[] = [todo, userTodo, recall, processTool, requestReview, proposeTask, proposeSchedule, saveSkill];
