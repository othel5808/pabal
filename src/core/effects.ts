// 작업에 묶이지 않은 확인 요청에 답했을 때 일어나는 일: 작업 제안, 스킬 제안, 학습 되돌리기·가드 올리기.
// 예외를 던지면 답 자체가 취소된다(같은 트랜잭션).
import type { Db, Row } from './db.ts';
import { IrisError, now, parseJson } from './util.ts';
import { emit } from './events.ts';
import { createTask, setLessonStatus } from './tasks.ts';
import { approvePendingSkill, dropPendingSkill } from '../agent/skills.ts';
import { addSchedule } from './schedules.ts';
import { applyMailEffect } from '../gateway/mailbox.ts';
import { applyCalendarWriteEffect } from '../connect/agent-calendar.ts';
import { applyMailSendEffect } from '../connect/mail-drafts.ts';

export function applyInboxEffect(db: Db, item: Row, choice: string, note: string | undefined, actor: string): boolean {
  const p: Row = item.payload ?? {};
  if (String(item.kind).startsWith('mail_')) return applyMailEffect(db, item, choice, note, actor);
  switch (item.kind) {
    case 'task_proposal': {
      if (choice !== 'approve') return true;
      const body = [p.body, note?.trim() ? `## 사용자 추가 지시\n${note.trim()}` : ''].filter(Boolean).join('\n\n');
      // 제안한 대화가 어디였는지 남겨, 작업자가 필요하면 recall로 찾을 수 있게 한다.
      const { task } = createTask(db, { project: p.project_id, title: p.title, body: `${body}\n\n(대화 ${item.session_id ?? '-'}에서 제안됨)`, profile: p.profile || null }, actor);
      emit(db, { type: 'task.proposed_approved', actor, task_id: task.id, project_id: task.project_id, message: `제안된 작업을 큐에 넣음: ${task.title}`, data: { session_id: item.session_id ?? null } });
      return true;
    }
    case 'schedule_proposal': {
      if (choice !== 'approve') return true;
      // 메모에 cron 식을 적으면 제안된 주기 대신 그것을 쓴다.
      const cron = note?.trim() || p.cron;
      const s = addSchedule(db, { name: p.name, project: p.project_id, profile: p.profile || null, title: p.title, body: `${p.body}\n\n(대화 ${item.session_id ?? '-'}에서 제안된 일정)`, cron }, actor);
      emit(db, { type: 'schedule.proposed_approved', actor, project_id: s.project_id, message: `제안된 일정을 만듦: ${s.name} (${s.cron})`, data: { schedule_id: s.id, session_id: item.session_id ?? null } });
      return true;
    }
    case 'skill_proposal': {
      if (choice === 'approve') {
        const dir = approvePendingSkill(db.home, p.name);
        emit(db, { type: 'skill.saved', actor, message: `스킬 저장: ${p.name}`, data: { name: p.name, dir } });
      } else dropPendingSkill(db.home, p.name);
      return true;
    }
    case 'calendar_write':
      // 에이전트의 일정 쓰기 승인(connect/agent-calendar.ts). 실제 쓰기는 비동기로 그 모듈이 한다(같은 요청은 한 번만).
      return applyCalendarWriteEffect(db, item, choice, note);
    case 'email_send':
      // 에이전트의 메일 보내기 승인(connect/mail-drafts.ts). 실제 보내기는 비동기로 그 모듈이 한다(같은 초안은 한 번만).
      return applyMailSendEffect(db, item, choice, note);
    case 'email_unknown':
      return true;
    case 'lesson_revert':
    case 'lesson_guard': {
      if (choice === 'retire') setLessonStatus(db, p.lesson_id, 'retired', actor, item.kind === 'lesson_revert' ? '해롭다는 판정이 쌓여 끔' : '되풀이를 막지 못해 끔');
      else if (choice === 'guard') {
        const cmd = note?.trim();
        if (!cmd) throw new IrisError('bad_choice', '가드로 올리려면 메모에 검증 명령을 적어 주세요(예: npm run lint).');
        if (!item.project_id) throw new IrisError('bad_choice', '프로젝트에 속한 교훈만 검증 명령으로 올릴 수 있습니다.');
        const project = db.get('SELECT * FROM projects WHERE id = ?', item.project_id);
        if (!project) throw new IrisError('not_found', '프로젝트를 찾을 수 없습니다.', 404);
        const verify = parseJson<string[]>(project.verify, []);
        if (!verify.includes(cmd)) verify.push(cmd);
        db.run('UPDATE projects SET verify = ?, updated_at = ? WHERE id = ?', JSON.stringify(verify), now(), project.id);
        emit(db, { type: 'project.guard_added', actor, project_id: project.id, message: `교훈을 가드로 올림 — 검증 명령 추가: ${cmd}`, data: { lesson_id: p.lesson_id } });
      }
      return true;
    }
    default:
      return false;
  }
}
