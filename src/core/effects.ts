// 작업에 묶이지 않은 확인 요청에 답했을 때 일어나는 일: 작업 제안, 스킬 제안, 학습 되돌리기·가드 올리기.
// 예외를 던지면 답 자체가 취소된다(같은 트랜잭션).
// 돌려주는 값은 그래서 실제로 일어난 일(결과 줄) — 처리한 코드가 한 일에서 만든다. 이 모듈이 다루지 않는 종류면 null.
// 메일 · 일정 승인의 결과 줄은 그 모듈이 남긴 상태만 쓴다(제목 · 본문 · 받는이는 넣지 않는다).
import type { Db, Row } from './db.ts';
import { IrisError, now, parseJson } from './util.ts';
import { emit } from './events.ts';
import { noteSectionForNewTask } from './decisions.ts';
import { createTask, setLessonStatus, oneLineTitle, type InboxOutcome } from './tasks.ts';
import { approvePendingSkill, dropPendingSkill } from '../agent/skills.ts';
import { agentApprovalRecords, noteAgentSkillSaved } from './skill-records.ts';
import { addSchedule, setScheduleEnabled } from './schedules.ts';
import { applyMailEffect } from '../gateway/mailbox.ts';
import { applyCalendarWriteEffect } from '../connect/agent-calendar.ts';
import { applyMailSendEffect } from '../connect/mail-drafts.ts';

/** worker: 새 작업을 올리는 선택지에서 사용자가 고른 작업자 · 모델(tasks.ts가 이미 검사함). 없으면 원래대로. */
export function applyInboxEffect(db: Db, item: Row, choice: string, note: string | undefined, actor: string, worker?: { profile: string; model: string | null }): InboxOutcome | null {
  const p: Row = item.payload ?? {};
  if (String(item.kind).startsWith('mail_')) return applyMailEffect(db, item, choice, note, actor) ? mailboxOutcome(db, item, choice) : null;
  switch (item.kind) {
    case 'task_proposal': {
      if (choice !== 'approve') return { text: '작업을 만들지 않음' };
      const body = [p.body, noteSectionForNewTask(note, actor, item.relayed_words)].filter(Boolean).join('\n\n');
      // 제안한 대화가 어디였는지 남겨, 작업자가 필요하면 recall로 찾을 수 있게 한다.
      // 제목은 대화 에이전트가 썼고 사람이 앞에 없으므로 거부하지 않고 한 줄로 줄인다(아래 흔들리는 시험 · 가드 작업과 같다).
      const { task, duplicate } = createTask(db, { project: p.project_id, title: oneLineTitle(String(p.title ?? '')), body: `${body}\n\n(대화 ${item.session_id ?? '-'}에서 제안됨)`, profile: worker?.profile ?? (p.profile || null), model: worker?.model ?? null }, actor);
      emit(db, { type: 'task.proposed_approved', actor, task_id: task.id, project_id: task.project_id, message: `제안된 작업을 큐에 넣음: ${task.title}`, data: { session_id: item.session_id ?? null } });
      return { text: duplicate ? `같은 작업이 이미 있어 새로 만들지 않음: ${task.id}` : `작업 큐에 넣음: ${task.id}${workerNote(db, task, worker)}`, refs: { task_id: task.id } };
    }
    case 'schedule_proposal': {
      if (choice !== 'approve') return { text: '일정을 만들지 않음' };
      // 메모에 cron 식을 적으면 제안된 주기 대신 그것을 쓴다.
      const cron = note?.trim() || p.cron;
      const s = addSchedule(db, { name: p.name, project: p.project_id, profile: p.profile || null, title: oneLineTitle(String(p.title ?? '')), body: `${p.body}\n\n(대화 ${item.session_id ?? '-'}에서 제안된 일정)`, cron }, actor);
      emit(db, { type: 'schedule.proposed_approved', actor, project_id: s.project_id, message: `제안된 일정을 만듦: ${s.name} (${s.cron})`, data: { schedule_id: s.id, session_id: item.session_id ?? null } });
      return { text: `예약 실행을 만듦: ${s.name} (${s.cron})`, refs: { project_id: s.project_id } };
    }
    case 'schedule_auto_stopped': {
      // 연속 실패로 자동으로 멈춘 예약(schedules.ts noteScheduleTaskOutcome). 다시 켜기는 손으로 켜기와 같은 길(0부터 · 다음 시각 다시).
      const s = p.schedule_id ? db.get('SELECT id, name, enabled FROM schedules WHERE id = ?', String(p.schedule_id)) : null;
      if (!s) return { text: '예약이 지워져 바뀐 것 없음', refs: item.project_id ? { project_id: item.project_id } : undefined };
      const refs = { project_id: item.project_id ?? undefined };
      if (choice !== 'enable') return { text: `예약 ${s.name}을(를) 꺼 둔 채로 둠 — 바뀐 것 없음`, refs };
      setScheduleEnabled(db, s.id, true, actor);
      const next = db.get('SELECT next_run_at FROM schedules WHERE id = ?', s.id)?.next_run_at;
      return { text: `예약 ${s.name}을(를) 다시 켬 — 연속 실패 수 0부터, 다음 실행 ${next ? new Date(next).toLocaleString() : '-'}`, refs };
    }
    case 'skill_proposal': {
      if (choice === 'approve') {
        // 출처 기록: 새로 만든 스킬 · 에이전트가 다시 승인받아 고친 스킬만 agent(지금 SKILL.md의 지문과 함께). 마켓 · 손으로 넣은 폴더에 덮어쓰면 출처를 바꾸지 않는다.
        const records = agentApprovalRecords(db, p.name);
        const dir = approvePendingSkill(db.home, p.name);
        if (records) noteAgentSkillSaved(db, p.name, dir);
        emit(db, { type: 'skill.saved', actor, message: `스킬 저장: ${p.name}`, data: { name: p.name, dir } });
        return { text: `스킬을 저장함: ${p.name}` };
      }
      dropPendingSkill(db.home, p.name);
      return { text: `제안된 스킬을 버림: ${p.name}` };
    }
    case 'calendar_write': {
      // 에이전트의 일정 쓰기 승인(connect/agent-calendar.ts). 실제 쓰기는 비동기로 그 모듈이 한다(같은 요청은 한 번만).
      applyCalendarWriteEffect(db, item, choice, note);
      const w = p.write_id ? db.get('SELECT status FROM calendar_agent_writes WHERE id = ?', String(p.write_id)) : null;
      if (w?.status === 'approved') return { text: '일정 쓰기를 승인함 — 곧 실행합니다(결과는 일정 화면에서)' };
      if (w?.status === 'rejected' && choice !== 'approve') return { text: '일정 쓰기를 거절함 — 서버에 쓰지 않음' };
      return { text: `일정 쓰기 요청이 이미 다른 상태(${w?.status ?? '없음'})라 바꾸지 않음` };
    }
    case 'email_send': {
      // 에이전트의 메일 보내기 승인(connect/mail-drafts.ts). 실제 보내기는 비동기로 그 모듈이 한다(같은 초안은 한 번만).
      const before = p.request_id ? db.get('SELECT status FROM mail_send_requests WHERE id = ?', String(p.request_id)) : null;
      applyMailSendEffect(db, item, choice, note);
      const q = p.request_id ? db.get('SELECT status FROM mail_send_requests WHERE id = ?', String(p.request_id)) : null;
      if (before?.status !== 'pending' || !q) return { text: `보내기 요청이 이미 다른 상태(${q?.status ?? '없음'})라 바꾸지 않음` };
      if (q.status === 'approved') return { text: '메일 보내기를 승인함 — 곧 보냅니다(결과는 메일 화면의 초안에서)' };
      if (q.status === 'stale') return { text: '승인 무효 — 요청 뒤에 초안이 바뀌어 보내지 않고 초안으로 돌림' };
      return { text: '보내지 않음 — 초안으로 돌림' };
    }
    case 'flaky_test': {
      if (choice !== 'fix_task') return { text: '알림을 닫음 — 이 시험으로는 다시 알리지 않음', refs: item.project_id ? { project_id: item.project_id } : undefined };
      const project = item.project_id ? db.get('SELECT * FROM projects WHERE id = ?', item.project_id) : null;
      if (!project) throw new IrisError('not_found', '프로젝트를 찾을 수 없습니다.', 404);
      const body = [
        `아래 시험이 최근 7일 동안 ${p.count ?? '여러'}번 흔들렸다(첫 번째 실행에서 떨어지고 같은 커밋을 다시 돌리면 통과). 부하 · 타이밍에 기대지 않게 고쳐라.`,
        `- 시험: ${p.test ?? '(이름 모름)'}`,
        `- 검증 명령: \`${p.command ?? '-'}\``,
        `- 흔들린 작업: ${Array.isArray(p.tasks) ? p.tasks.join(', ') : '-'}`,
        '- 시험을 지우거나 건너뛰거나 제한 시간을 늘려 감추지 않는다. 고정된 기다림 대신 상태가 될 때까지 기다리게 한다.',
        noteSectionForNewTask(note, actor, item.relayed_words),
        `(확인 요청 ${item.id}에서 올림)`,
      ].filter(Boolean).join('\n\n');
      const { task, duplicate } = createTask(db, { project: project.id, title: `흔들리는 시험 고치기: ${String(p.test ?? '').replace(/\s+/g, ' ').slice(0, 60)}`, body, profile: worker?.profile ?? null, model: worker?.model ?? null }, actor);
      return { text: duplicate ? `같은 작업이 이미 있어 새로 만들지 않음: ${task.id}` : `작업 큐에 넣음: ${task.id}${workerNote(db, task, worker)}`, refs: { task_id: task.id, project_id: project.id } };
    }
    case 'email_unknown':
      return { text: '알림을 닫음 — 다시 보내지 않음' };
    case 'lesson_revert':
    case 'lesson_guard': {
      const refs = { lesson_id: p.lesson_id ?? undefined };
      if (choice === 'retire') {
        setLessonStatus(db, p.lesson_id, 'retired', actor, item.kind === 'lesson_revert' ? '해롭다는 판정이 쌓여 끔' : '되풀이를 막지 못해 끔');
        return { text: '교훈 끔 — 더는 프롬프트에 넣지 않음(학습 화면에서 다시 켤 수 있음)', refs };
      }
      if (choice === 'guard') {
        const cmd = note?.trim();
        if (!cmd) throw new IrisError('bad_choice', '가드로 올리려면 메모에 검증 명령을 적어 주세요(예: npm run lint).');
        if (!item.project_id) throw new IrisError('bad_choice', '프로젝트에 속한 교훈만 검증 명령으로 올릴 수 있습니다.');
        const project = db.get('SELECT * FROM projects WHERE id = ?', item.project_id);
        if (!project) throw new IrisError('not_found', '프로젝트를 찾을 수 없습니다.', 404);
        const verify = parseJson<string[]>(project.verify, []);
        const had = verify.includes(cmd);
        if (!had) verify.push(cmd);
        db.run('UPDATE projects SET verify = ?, updated_at = ? WHERE id = ?', JSON.stringify(verify), now(), project.id);
        emit(db, { type: 'project.guard_added', actor, project_id: project.id, message: `교훈을 가드로 올림 — 검증 명령 추가: ${cmd}`, data: { lesson_id: p.lesson_id } });
        return {
          text: had ? `\`${cmd}\`는 이미 검증 명령에 있어 그대로 둠 — 프로젝트 설정에서 뺄 수 있음` : `검증 명령에 \`${cmd}\` 추가 — 이제 작업마다 시스템이 직접 돌림. 프로젝트 설정에서 뺄 수 있음`,
          refs: { ...refs, project_id: project.id },
        };
      }
      if (choice === 'guard_task') return guardTask(db, item, note, actor, worker);
      return { text: '교훈을 그대로 둠 — 바뀐 것 없음', refs };
    }
    default:
      return null;
  }
}

/**
 * "가드 만들기를 작업으로 올리기": 맞는 검증 명령이 아직 없을 때, 그 실패를 잡아내는 테스트(검사)를 만드는 작업을 그 프로젝트 큐에 올린다.
 * 검증 명령 목록은 건드리지 않는다 — 새 테스트가 기존 검증 명령으로 돌게 하라고 지시한다.
 */
function guardTask(db: Db, item: Row, note: string | undefined, actor: string, worker?: { profile: string; model: string | null }): InboxOutcome {
  const p: Row = item.payload ?? {};
  if (!item.project_id) throw new IrisError('bad_choice', '프로젝트에 속한 교훈만 가드 만들기 작업으로 올릴 수 있습니다.');
  const project = db.get('SELECT * FROM projects WHERE id = ?', item.project_id);
  if (!project) throw new IrisError('not_found', '프로젝트를 찾을 수 없습니다.', 404);
  const lesson = p.lesson_id ? db.get('SELECT text FROM lessons WHERE id = ?', p.lesson_id) : null;
  const verify = parseJson<string[]>(project.verify, []);
  const body = [
    '프롬프트의 교훈(글)으로는 아래 실패가 되풀이돼 막히지 않았다. 이 실패를 잡아내는 테스트(또는 검사)를 만들어, 이 프로젝트의 기존 검증 명령을 돌리면 그 테스트도 함께 돌게 하라.',
    `- 기존 검증 명령: ${verify.length ? verify.map((c) => `\`${c}\``).join(', ') : '(없음 — 프로젝트에 검증 명령이 아직 없다. 테스트를 만들고 어떻게 돌리는지 결과에 적어라)'}`,
    '- 새 검증 명령을 따로 만들지 말고, 새 테스트가 기존 명령(예: `npm test`)에 들어가게 하라. 검증 명령 목록은 바꾸지 않는다.',
    '- 그 실패가 다시 나면 테스트가 실패하고, 고쳐진 지금 코드에서는 통과해야 한다.',
    `## 교훈\n${lesson?.text ?? '(교훈을 찾을 수 없음)'}`,
    `## 마지막 실패\n${String(p.failure ?? '').trim() || '(기록 없음 — 확인 요청 글을 보라)'}`,
    noteSectionForNewTask(note, actor, item.relayed_words),
    `(확인 요청 ${item.id}에서 올림)`,
  ].filter(Boolean).join('\n\n');
  const title = `가드 만들기: ${String(lesson?.text ?? item.title).replace(/\s+/g, ' ').slice(0, 60)}`;
  const { task, duplicate } = createTask(db, { project: project.id, title, body, profile: worker?.profile ?? null, model: worker?.model ?? null }, actor);
  emit(db, { type: 'lesson.guard_task', actor, task_id: task.id, project_id: project.id, message: `가드 만들기 작업을 큐에 넣음: ${task.title}`, data: { lesson_id: p.lesson_id ?? null, inbox_id: item.id } });
  return {
    text: duplicate ? `같은 작업이 이미 있어 새로 만들지 않음: ${task.id} — 검증 명령은 그대로` : `작업 큐에 넣음: ${task.id} — 그 실패를 잡는 테스트를 만들게 함. 검증 명령은 그대로${workerNote(db, task, worker)}`,
    refs: { task_id: task.id, project_id: project.id, lesson_id: p.lesson_id ?? undefined },
  };
}

/** 사용자가 작업자를 골라 올렸으면 결과 줄에 그 사실을 남긴다. */
function workerNote(db: Db, task: Row, worker?: { profile: string; model: string | null }): string {
  if (!worker) return '';
  const p = db.get('SELECT name, model FROM profiles WHERE id = ?', task.profile_id);
  return ` · 작업자 ${p?.name ?? task.profile_id}(${task.model ?? (p?.model ? `프로필 모델 ${p.model}` : '실행기 기본 모델')})로 골라 올림`;
}

/** 비서 우편함(gateway/mailbox.ts)의 요청: 그 모듈이 한 일. 편지 내용은 넣지 않는다. */
function mailboxOutcome(db: Db, item: Row, choice: string): InboxOutcome {
  const p: Row = item.payload ?? {};
  if (item.kind === 'mail_letter') {
    if (choice === 'keep') return { text: '그대로 둠 — 바뀐 것 없음' };
    if (choice === 'reply') return { text: '답장을 보낼 편지함에 넣고 편지를 처리됨으로 표시' };
    return { text: '편지를 처리됨으로 표시' };
  }
  if (item.kind === 'mail_send') {
    const o = p.outbox_id ? db.get('SELECT status FROM mail_outbox WHERE id = ?', p.outbox_id) : null;
    if (o?.status === 'approved') return { text: '편지를 보내기로 승인함 — 곧 우편함 저장소에 올림' };
    if (o?.status === 'rejected') return { text: '편지를 버림' };
    return { text: `편지가 이미 다른 상태(${o?.status ?? '없음'})라 바꾸지 않음` };
  }
  if (item.kind === 'mail_tampered') {
    if (choice === 'trust') return { text: '바뀐 파일을 확인함 — 편지 처리를 다시 시작' };
    if (choice === 'off') return { text: '우편함 연결을 끔' };
  }
  return { text: '바뀐 것 없음' };
}
