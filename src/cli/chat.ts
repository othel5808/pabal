// iris chat: 터미널에서 에이전트와 대화한다. 턴은 저장소에 남으므로 창을 닫아도 이어 갈 수 있다.
import { createInterface } from 'node:readline/promises';
import type { Db, Row } from '../core/db.ts';
import { IrisError } from '../core/util.ts';
import { PERMISSION_MODES, resolveRef } from '../core/config.ts';
import { cancelTurns, createSession, enqueueTurn, getSession, patchSession, allMessages } from '../core/sessions.ts';
import { ensureShims } from '../engine/guard.ts';
import { SessionRunner } from '../agent/runner.ts';
import { MODE_LABEL } from '../agent/permissions.ts';
import { compact, type ApprovalChoice } from '../agent/loop.ts';
import { routedCall } from '../agent/runner.ts';

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code: string, s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const dim = (s: string) => c('2', s);

export interface ChatOptions {
  profile?: string;
  project?: string;
  resume?: string;
  mode?: string;
  message?: string;
}

export async function chatCmd(db: Db, o: ChatOptions): Promise<void> {
  ensureShims(db.home);
  let session: Row;
  if (o.resume) {
    session = getSession(db, o.resume);
    if (o.mode) patchSession(db, session.id, { permission_mode: checkMode(o.mode) });
  } else {
    const profiles = db.all("SELECT * FROM profiles WHERE runner = 'native' ORDER BY created_at");
    const project = o.project ? resolveRef(db, 'projects', o.project, '프로젝트') : null;
    const profileRef = o.profile ?? (project?.default_profile_id && profiles.some((p) => p.id === project.default_profile_id) ? project.default_profile_id : profiles[0]?.id);
    if (!profileRef) throw new IrisError('no_profile', 'native 실행기 프로필이 없습니다. 먼저 만드세요:\n  iris account add --name local --runner native --provider openai --base-url http://127.0.0.1:11434/v1\n  iris profile add --name agent --runner native --account local --model <모델 이름>');
    session = createSession(db, { profile: profileRef, project: project?.id ?? null, permission_mode: o.mode ? checkMode(o.mode) : undefined }, 'user:cli');
  }
  session = getSession(db, session.id);
  const profile = db.get('SELECT name, model FROM profiles WHERE id = ?', session.profile_id)!;

  const interactive = Boolean(process.stdin.isTTY) && !o.message;
  const rl = interactive ? createInterface({ input: process.stdin, output: process.stdout }) : null;
  let streaming = false;
  const endLine = () => {
    if (streaming) process.stdout.write('\n');
    streaming = false;
  };

  const approve = rl
    ? async (_sid: string, req: { tool: string; summary: string; reason: string }): Promise<ApprovalChoice> => {
        endLine();
        console.log(c('33', `\n승인 필요 — ${req.reason}`));
        console.log(`  ${req.summary}`);
        const a = (await rl.question(dim('  [y] 이번만 허용  [a] 이 세션에서 계속 허용  [n] 거부 › '))).trim().toLowerCase();
        return a === 'y' || a === 'yes' || a === 'ㅛ' ? 'allow' : a === 'a' ? 'allow_always' : 'deny';
      }
    : undefined;

  const runner = new SessionRunner(db, {
    owner: `cli:${process.pid}`,
    approve,
    onEvent: (_sid, ev) => {
      if (ev.type === 'text') {
        process.stdout.write(ev.delta);
        streaming = true;
      } else if (ev.type === 'tool_start') {
        endLine();
        console.log(dim(`  ⏺ ${ev.summary}`));
      } else if (ev.type === 'tool_end') {
        endLine();
        const first = ev.result.split('\n').filter(Boolean).slice(0, ev.is_error ? 3 : 1).join(' ⏎ ').slice(0, 160);
        console.log(dim(`  ${ev.is_error ? c('31', '✗') : '✓'} ${first}`));
      } else if (ev.type === 'status') {
        endLine();
        console.log(dim(`  … ${ev.text}`));
      }
    },
  });

  // Ctrl+C: 요청이 돌고 있으면 그 요청만 멈추고, 입력 대기 중이면 대화를 닫는다.
  let stopCurrent: (() => void) | null = null;
  rl?.on('SIGINT', () => (stopCurrent ? stopCurrent() : rl.close()));
  rl?.on('close', () => {
    console.log(dim(`\n세션 ${session.id} — 이어 가려면: iris chat --resume ${session.id}`));
    process.exit(0);
  });

  const send = async (text: string): Promise<void> => {
    const turn = enqueueTurn(db, session.id, text, 'user:cli');
    let abort = false;
    const onSigint = () => {
      abort = true;
      cancelTurns(db, session.id, 'user:cli');
      runner.tick();
    };
    stopCurrent = onSigint;
    process.on('SIGINT', onSigint);
    const watch = setInterval(() => runner.tick(), 400);
    try {
      const r = await runner.run(turn);
      endLine();
      if (!r) {
        const t = db.get('SELECT status, error FROM turns WHERE id = ?', turn.id)!;
        if (t.status === 'waiting') console.log(c('33', `${t.error}\n계정이 풀리면 \`iris serve\`가 이어서 처리합니다. 세션: ${session.id}`));
        else if (t.status === 'failed') console.log(c('31', `오류: ${t.error}`));
        else if (t.status === 'running' || t.status === 'queued') console.log(dim('엔진(iris serve)이 이 요청을 처리하고 있습니다. `iris session show` 로 결과를 볼 수 있습니다.'));
      } else if (r.stop === 'cancelled') console.log(dim(abort ? '(멈춤)' : '(중단됨)'));
      else if (r.stop === 'budget') console.log(dim('(호출 한도에 도달해 정리하고 멈췄습니다. "이어서"라고 하면 계속합니다.)'));
      else if (r.stop === 'refusal') console.log(c('33', '(모델이 이 요청을 거절했습니다.)'));
      else if (r.stop === 'max_tokens') console.log(c('33', '(출력 한도에서 응답이 잘렸습니다.)'));
    } finally {
      clearInterval(watch);
      stopCurrent = null;
      process.off('SIGINT', onSigint);
    }
  };

  if (!rl) {
    const text = o.message ?? (await new Promise<string>((res) => { let b = ''; process.stdin.on('data', (d) => (b += d)); process.stdin.on('end', () => res(b)); }));
    if (!text.trim()) throw new IrisError('bad_args', '메시지가 비어 있습니다.');
    await send(text);
    console.error(dim(`세션 ${session.id} — 이어 가려면: iris chat --resume ${session.id}`));
    return;
  }

  console.log(`${c('1', 'iris chat')}  ${profile.name} · ${session.model ?? profile.model}  ${dim(`세션 ${session.id}`)}`);
  console.log(dim(`작업 폴더 ${session.cwd}\n승인 방식: ${MODE_LABEL[session.permission_mode]}   /mode <plan|ask|edit|auto> · /compact · /exit`));
  const prior = allMessages(db, session.id).filter((m) => m.active && m.role === 'assistant').at(-1);
  if (prior) console.log(dim(`(이어 가는 세션 — 마지막 답: ${JSON.stringify(prior.content).slice(0, 120)}…)`));
  for (;;) {
    let line: string;
    try {
      line = (await rl.question(c('36', '\n› '))).trim();
    } catch {
      break;
    }
    if (!line) continue;
    if (line === '/exit' || line === '/quit') break;
    if (line.startsWith('/mode')) {
      const m = line.split(/\s+/)[1];
      if (!m) console.log(`지금: ${MODE_LABEL[getSession(db, session.id).permission_mode]}`);
      else {
        try {
          patchSession(db, session.id, { permission_mode: checkMode(m) });
          console.log(`승인 방식 → ${MODE_LABEL[m]}`);
        } catch (e) {
          console.log(c('31', (e as Error).message));
        }
      }
      continue;
    }
    if (line === '/compact') {
      const s = getSession(db, session.id);
      await compact({ db, call: routedCall(db, s.profile_id, { session_id: s.id, project_id: s.project_id }), signal: new AbortController().signal }, s.id, s.model, '사용자가 요청함');
      console.log(dim('대화를 요약으로 줄였습니다(원문은 기록에 남아 있습니다).'));
      continue;
    }
    if (line.startsWith('/')) {
      console.log(dim('명령: /mode <plan|ask|edit|auto> · /compact · /exit'));
      continue;
    }
    await send(line);
  }
  rl.close();
}

function checkMode(m: string): string {
  if (!PERMISSION_MODES.includes(m as any)) throw new IrisError('bad_value', `승인 방식은 ${PERMISSION_MODES.join(' | ')} 중 하나여야 합니다.`);
  return m;
}
