// iris chat: 터미널에서 에이전트와 대화한다. 턴은 저장소에 남으므로 창을 닫아도 이어 갈 수 있다.
import { createInterface } from 'node:readline/promises';
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import type { Db, Row } from '../core/db.ts';
import { IrisError, fmtTime } from '../core/util.ts';
import { CHAT_RUNNERS, CHAT_RUNNERS_SQL, PERMISSION_MODES, resolveRef } from '../core/config.ts';
import { cancelTurns, createSession, deleteSession, enqueueTurn, getSession, allMessages } from '../core/sessions.ts';
import { applyNextMode } from '../core/turn-boundary.ts';
import { YOLO_FROM_PLAN_NOTE, assertSessionYoloActor, changePermissionMode, changeSessionSettings, checkModelName, continueSession, defaultChatProfile, setSessionYolo, settingsState } from '../core/session-settings.ts';
import { COMMAND_HELP, parseCommand, type ChatCommand } from '../core/chat-commands.ts';
import { MAX_FILE_BYTES, MAX_IMAGE_BYTES, fmtBytes, kindLabel, kindOf, saveAnyFile, sniffFile, type AttachKind, type Attachment } from '../core/attachments.ts';
import { closeMcp } from '../agent/mcp.ts';
import { ensureShims } from '../engine/guard.ts';
import { SessionRunner } from '../agent/runner.ts';
import { MODE_LABEL } from '../agent/permissions.ts';
import { compact, sessionContextUsage, type ApprovalChoice } from '../agent/loop.ts';
import { contextLines } from '../core/context-usage.ts';
import { listSessionAgents, sessionAgentLines } from '../core/agents-view.ts';
import { textOf, type Block } from '../agent/types.ts';
import { routedCall } from '../agent/runner.ts';
import { yoloRunnerNote } from '../agent/cli-turn.ts';
import { denyHitFromText, denyRulesNotice } from '../core/deny-rules.ts';
import { checkpointRunnerNote, checkpointsWanted, listCheckpoints, previewRestore, restoreCheckpoint, type Checkpoint, type RestoreEntry } from '../core/checkpoints.ts';
import { RESTORE_BUSY_MESSAGE, assertIdle, previewUndo, retryLastMessage, undoLastExchange } from '../core/session-undo.ts';
import { GOAL_NO_SESSION_TEXT, GOAL_NONE_TEXT, GOAL_OFF_NONE_TEXT, goalMaxText, goalOffText, goalSetText, goalShowText, goalTokensText } from '../core/goal-text.ts';
import { assertChat, goalOff, goalState, setGoal, setGoalMax, yieldGoalTurns, type GoalView } from '../core/goal.ts';

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code: string, s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const dim = (s: string) => c('2', s);

/** 한 번만 허용으로 도는 승인(일정 쓰기 · 메일 보내기 요청 — agent/loop.ts가 "계속 허용"도 이번 한 번으로 본다). "계속 허용"을 보이지 않는다. */
const ONE_SHOT_APPROVALS = new Set(['calendar_write', 'email_send']);

/** 터미널 승인 질문. */
export function approvalPrompt(tool: string): string {
  return ONE_SHOT_APPROVALS.has(tool) ? '  [y] 실행  [n] 거부 › ' : '  [y] 이번만 허용  [a] 이 세션에서 계속 허용  [n] 거부 › ';
}

/** 터미널 승인 답 → 선택. 한 번만 허용인 도구에서는 a도 이번 한 번(allow)이다. */
export function approvalAnswer(tool: string, raw: string): ApprovalChoice {
  const a = raw.trim().toLowerCase();
  if (a === 'y' || a === 'yes' || a === 'ㅛ') return 'allow';
  if (a === 'a') return ONE_SHOT_APPROVALS.has(tool) ? 'allow' : 'allow_always';
  return 'deny';
}

/**
 * 표준 입력(파이프)으로 받은 글의 첫 줄(앞 빈 줄 · 공백을 건너뜀)이 /명령이면 그 낱말, 아니면 null.
 * 파이프 글은 메시지 하나로 그대로 보내므로, 첫 줄이 명령이면 Iris를 거치지 않고 실행기로 넘어가지 않게 부르는 쪽이 멈춘다.
 * 첫 줄만 parseCommand에 넣는다 — 여러 줄 통째를 넣으면 다음 줄이 명령의 값으로 읽힌다.
 */
export function pipedCommand(text: string): string | null {
  const first = text.trimStart().split(/\r?\n/, 1)[0] ?? '';
  const cmd = parseCommand(first.trim(), LOCAL_COMMANDS);
  if (cmd.type === 'text') return null;
  return /^\/([a-z]+)/.exec(first)?.[1] ?? null;
}

/** iris chat --resume 첫 줄: 마지막 답의 글 블록만 한 줄로, 120자를 넘을 때만 잘라 "…"를 붙인다. */
export function lastAnswerLine(content: Block[]): string {
  const text = textOf(content).replace(/\s*\n\s*/g, ' ');
  if (!text) return '(이어 가는 세션 — 마지막 답에 글이 없습니다)';
  const chars = [...text];
  return `(이어 가는 세션 — 마지막 답: ${chars.length > 120 ? `${chars.slice(0, 120).join('')}…` : text})`;
}

export interface ChatOptions {
  profile?: string;
  project?: string;
  resume?: string;
  mode?: string;
  message?: string;
  /** 이 대화의 yolo를 켠다(새 대화는 만들 때, --resume이면 붙는 대화). 큐의 iris yolo와 따로다. */
  yolo?: boolean;
  /** --yolo · /yolo를 부른 이름표(main.ts noteActor — 에이전트 이름표면 거절된다). 주지 않으면 user:cli. 부를 때만 읽는다. */
  yoloActor?: () => string;
  /** 첫 메시지에 붙일 이미지 파일들. */
  images?: string[];
  /** 터미널 대신 쓸 입출력(시험용). 주면 대화형으로 돈다. */
  io?: { input: NodeJS.ReadableStream; output: NodeJS.WritableStream };
}

export async function chatCmd(db: Db, o: ChatOptions): Promise<void> {
  ensureShims(db.home);
  const out = o.io?.output ?? process.stdout;
  const say = (s: string) => void out.write(`${s}\n`);
  // --resume이 없으면 대화를 바로 만들지 않고 초안(draft)으로 들고 있다가 첫 메시지 때 만든다 — 메시지 없이 끝내면 빈 대화가 남지 않는다.
  let session: Row | null = null;
  let draft: ChatDraft | null = null;
  const yoloActor = (): string => o.yoloActor?.() ?? 'user:cli';
  if (o.resume) {
    session = getSession(db, o.resume);
    // --yolo의 이름표를 먼저 본다 — 거절될 것이면 --mode도 바꾸지 않는다.
    const actor = o.yolo ? yoloActor() : null;
    if (actor) assertSessionYoloActor(actor);
    if (o.mode) say(dim(modeChangeText(changePermissionMode(db, session.id, checkMode(o.mode), 'user:cli').applied, o.mode, session.permission_mode)));
    if (actor) say(chatCommand(db, session.id, { type: 'yolo', value: true }, actor).text);
    session = getSession(db, session.id);
  } else {
    draft = startDraft(db, { project: o.project, profile: o.profile, mode: o.mode, yolo: o.yolo, yoloActor: o.yolo ? yoloActor() : undefined });
    // 새 대화를 --yolo로 열면 /yolo로 켤 때와 같은 알림(계획 방식 · 실행기의 다른 점)을 첫 요청 전에 보인다.
    if (draft.yolo) for (const n of draftYoloNotes(db, draft)) say(n);
  }
  // 지금 보이는 값: 대화가 있으면 대화의 것, 아직 없으면 초안의 것.
  let profile: Row = {};
  let cliRunner: string | null = null;
  const refresh = () => {
    if (session) {
      session = getSession(db, session.id);
      profile = db.get('SELECT name, model, runner FROM profiles WHERE id = ?', session.profile_id)!;
    } else profile = draftSettings(db, draft!).profile;
    cliRunner = profile.runner === 'native' ? null : profile.runner;
  };
  refresh();
  const view = () => (session ? { model: session.model, cwd: session.cwd, mode: session.permission_mode as string, id: session.id as string | null, yolo: Boolean(session.yolo) } : (() => { const v = draftSettings(db, draft!); return { model: v.model, cwd: v.cwd, mode: v.mode, id: null, yolo: draft!.yolo }; })());

  const interactive = Boolean(o.io) || (Boolean(process.stdin.isTTY) && !o.message);
  const rl = interactive ? createInterface({ input: o.io?.input ?? process.stdin, output: out }) : null;
  let streaming = false;
  const endLine = () => {
    if (streaming) out.write('\n');
    streaming = false;
  };

  // 입력 줄은 하나다: 목표의 자동 요청이 입력 대기 중에 승인을 물으면 입력 물음을 거두고(promptAc) 승인을 먼저 묻는다.
  // 입력 물음은 승인 답이 끝난 뒤(asking) 다시 띄운다.
  let promptAc: AbortController | null = null;
  let asking: Promise<void> | null = null;
  // 승인 물음을 거두는 손잡이: 멈춤(Ctrl+C · 다른 곳의 iris session stop)으로 그 대화에 도는 요청이 없어지면 답을 기다리지 않고 거부로 끝낸다.
  let approveAc: AbortController | null = null;
  const approve = rl
    ? async (sid: string, req: { tool: string; summary: string; reason: string; detail?: string }): Promise<ApprovalChoice> => {
        promptAc?.abort();
        let answered!: () => void;
        asking = new Promise<void>((res) => (answered = res));
        const ac = new AbortController();
        approveAc = ac;
        // DB가 정본이다: 요청이 멈췄으면(도는 요청이 없음) 물음을 거둔다.
        const watch = setInterval(() => {
          if (!db.get("SELECT 1 FROM turns WHERE session_id = ? AND status = 'running'", sid)) ac.abort();
        }, 200);
        try {
          endLine();
          say(c('33', `\n승인 필요 — ${req.reason}`));
          say(`  ${req.summary}`);
          // 일정 쓰기처럼 무엇이 어떻게 바뀌고 누구에게 알림이 가는지 자세한 내용이 있으면 함께 보인다.
          if (req.detail) say(req.detail.split('\n').map((l) => `  ${l}`).join('\n'));
          try {
            return approvalAnswer(req.tool, await rl.question(dim(approvalPrompt(req.tool)), { signal: ac.signal }));
          } catch (e) {
            if (!ac.signal.aborted) throw e;
            // 멈춘 요청의 루프를 지금 끊는다(다음 모델 호출로 넘어가지 않게) — tick이 DB에서 멈춘 턴을 보고 끊는다.
            runner.tick();
            out.write('\n');
            say(dim('  (멈춤 — 승인 물음을 거두고 거부로 처리했습니다)'));
            return 'deny';
          }
        } finally {
          clearInterval(watch);
          if (approveAc === ac) approveAc = null;
          asking = null;
          answered();
        }
      }
    : undefined;

  const runner = new SessionRunner(db, {
    owner: `cli:${process.pid}`,
    approve,
    onEvent: (_sid, ev) => {
      if (ev.type === 'text') {
        // 뒤에서 도는 목표 요청의 글이 입력 프롬프트 뒤에 붙지 않게 줄을 바꾼다.
        if (prompting && !streaming) out.write('\n');
        out.write(ev.delta);
        streaming = true;
      } else if (ev.type === 'tool_start') {
        endLine();
        say(dim(`  ⏺ ${ev.summary}`));
      } else if (ev.type === 'tool_end') {
        endLine();
        say(dim(`  ${toolEndLine(ev)}`));
      } else if (ev.type === 'status') {
        endLine();
        say(dim(`  … ${ev.text}`));
      }
    },
  });

  // Ctrl+C: 요청이 돌고 있으면 그 요청만 멈추고, 입력 대기 중이면 대화를 닫는다.
  let stopCurrent: (() => void) | null = null;
  rl?.on('SIGINT', () => {
    // 승인 물음 중이면 그 물음도 거둔다(답을 치지 않아도 멈춘 요청이 끝난다).
    if (stopCurrent) {
      stopCurrent();
      approveAc?.abort();
    } else rl.close();
  });
  rl?.on('close', () => {
    stopAuto();
    say(dim(session ? `\n세션 ${session.id} — 이어 가려면: iris chat --resume ${session.id}` : '\n메시지를 보내지 않아 대화를 만들지 않았습니다.'));
    // 시험용 입출력이면 프로세스를 끝내지 않는다(돌던 루프가 입력이 닫힌 것을 보고 빠져나온다).
    if (!o.io) process.exit(0);
  });

  // 다음에 보낼 메시지에 붙일 파일(--image·--file 또는 /image·/file). 이미지는 모델이 직접 보고, 그 밖의 파일은 위치로 전달된다.
  // 대화가 아직 없으면 붙일 수 있는지만 먼저 보고(대화를 만들기 전에 멈추게) 경로를 들고 있다가, 대화를 만들 때 저장한다.
  let pendingImages: Attachment[] = [];
  let draftFiles: string[] = [];
  if (session) pendingImages = (o.images ?? []).map((f) => saveAnyFile(db.home, session!.id, f));
  else for (const f of o.images ?? []) checkAttachable(f), draftFiles.push(f);
  const pendingCount = () => pendingImages.length + draftFiles.length;

  /** 첫 메시지 때 초안으로 대화를 만들고 들고 있던 파일을 붙인다. 파일 저장이 실패하면 만든 대화를 지우고 멈춘다. */
  const ensureSession = (): Row => {
    if (session) return session;
    const s = createFromDraft(db, draft!);
    try {
      pendingImages = draftFiles.map((f) => saveAnyFile(db.home, s.id, f));
    } catch (e) {
      deleteSession(db, s.id, 'user:cli');
      throw e;
    }
    draftFiles = [];
    session = s;
    draft = null;
    refresh();
    return s;
  };

  const send = async (text: string): Promise<void> => {
    const sid = ensureSession().id;
    const turn = enqueueTurn(db, sid, text, 'user:cli', pendingImages);
    pendingImages = [];
    if (auto) {
      // 사용자 메시지가 먼저다: 기다리던 목표의 자동 요청은 빼고(core/goal.ts), 도는 자동 요청이 끝나면 이 메시지를 돌린다.
      // 도는 요청이 이 메시지를 진행 중 피드백으로 받아 가면(takeSteer) 따로 돌지 않는다.
      yieldGoalTurns(db);
      endLine();
      say(dim('목표의 자동 요청이 도는 중입니다 — 그 요청이 끝나면 이 메시지를 먼저 처리합니다(바로 멈추려면 Ctrl+C).'));
      await auto;
    }
    await runTurn(turn);
  };

  // ── 지속 목표(/goal): 목표가 넣은 요청은 이 프로세스가 살아 있는 동안 입력 대기와 따로(뒤에서) 돌린다. ──
  /** 화면에 이미 보인 목표 기록(대화 기록의 kind 'goal')의 마지막 id. 이 창에서 친 /goal의 기록은 명령 결과로 보였으니 건너뛴다. */
  let goalSeen = 0;
  let waitShown: string | null = null;
  const goalMark = (sid: string) => {
    goalSeen = db.get<{ n: number }>("SELECT coalesce(max(id), 0) AS n FROM messages WHERE session_id = ? AND kind = 'goal'", sid)!.n;
    waitShown = null;
  };
  /** 새 목표 기록(판정 · 멈춤 · 자동 요청 뺌 · 다른 곳에서 바꿈)을 한 줄씩 보인다. 판정이 계정을 기다리면 그것도. */
  const goalNews = (sid: string) => {
    const rows = db.all("SELECT id, content, meta FROM messages WHERE session_id = ? AND kind = 'goal' AND id > ? ORDER BY id", sid, goalSeen);
    for (const m of rows) {
      goalSeen = Math.max(goalSeen, Number(m.id));
      const meta = parseJsonSafe(m.meta);
      const text = textOf(parseJsonSafe(m.content) as Block[]).replace(/^\[하네스\]\s*/, '');
      endLine();
      if (meta.action === 'stop') {
        const g = goalState(db, sid);
        say(c(meta.code === 'done' ? '32' : '33', `  ◎ ${text}`) + (g ? dim(` · 쓴 토큰 ${goalTokensText(g, cliRunner)}`) : ''));
        say(dim(meta.code === 'done' ? '  목표 보기: /goal' : '  다시 이어 가려면: /goal <글> · 목표 보기: /goal'));
      } else if (meta.action === 'judged') say(`  ◎ ${text}`);
      else say(dim(`  ◎ ${text}`));
    }
    const g = goalState(db, sid);
    // 계정 대기 알림은 바뀔 때 한 번만(뒤에서 자주 들여다봐도 같은 줄을 되풀이하지 않는다).
    const waiting = g?.status === 'on' ? g.waiting : null;
    if (waiting === waitShown) return;
    waitShown = waiting;
    if (g?.status === 'on' && g.waiting) say(c('33', `  ◎ 목표 판정이 계정을 기다립니다 — ${g.waiting}\n  계정이 풀리면 \`iris serve\`가 이어서 판정합니다(이 창은 입력을 받습니다).`));
  };
  let auto: Promise<void> | null = null;
  let prompting = false;
  const nextGoalTurn = (sid: string): Row | undefined => db.get("SELECT * FROM turns WHERE session_id = ? AND goal = 1 AND status = 'queued' ORDER BY created_at, rowid LIMIT 1", sid);
  /** 목표가 넣은 요청이 큐에 있으면 뒤에서 차례로 돌린다(이미 돌고 있으면 그것). 돌 것이 없으면 null. */
  const pumpGoal = (): Promise<void> | null => {
    if (auto || !session) return auto;
    const sid = String(session.id);
    if (!nextGoalTurn(sid)) return null;
    auto = (async () => {
      const seen = new Set<string>();
      for (let t = nextGoalTurn(sid); t && !seen.has(String(t.id)); t = nextGoalTurn(sid)) {
        seen.add(String(t.id));
        if (prompting) out.write('\n');
        say(c('36', goalTurnLine(String(t.input))));
        try {
          await runTurn(t);
        } catch (e) {
          endLine();
          say(c('31', (e as Error).message));
          break;
        }
      }
    })().finally(() => {
      auto = null;
      // 입력 물음이 떠 있으면 프롬프트를 다시 그린다(친 글은 그대로).
      if (prompting) rl?.prompt(true);
    });
    return auto;
  };
  /** 끝낼 때 돌던 목표의 자동 요청을 멈춘다(멈춤과 같다 — 목표도 멈춤으로 남는다). */
  const stopAuto = () => {
    if (auto && session) cancelTurns(db, session.id, 'user:cli');
  };

  // ── 한도 근처 경고: 코어가 대화마다 단계별로 한 번 남기는 사건(session.context_warn)을 답이 끝난 뒤 한 줄로 보인다. ──
  // 이 창을 연 뒤에 생긴 것만 보인다(이어 연 대화의 옛 경고는 되풀이하지 않는다). 모델에게 가는 글에는 넣지 않는다.
  let warnSeen = db.get<{ n: number }>("SELECT coalesce(max(id), 0) AS n FROM events WHERE type = 'session.context_warn'")!.n;
  // 사건은 요청 도중(모델 호출마다) 남으므로, 이 대화에 도는 요청이 없을 때(답이 끝난 뒤)만 보인다 — 이 창이 돌렸든
  // 다른 실행기(iris serve 등)가 돌렸든. 입력을 기다리는 동안에는 아래 지켜보기(goalWatch)가 보고, 입력 물음을 다시 그린다.
  const contextWarnNews = (sid: string): boolean => {
    if (db.get("SELECT 1 FROM turns WHERE session_id = ? AND status = 'running'", sid)) return false;
    const rows = db.all("SELECT id, message FROM events WHERE type = 'session.context_warn' AND id > ? AND json_extract(data, '$.session_id') = ? ORDER BY id", warnSeen, sid);
    if (!rows.length) return false;
    if (prompting && !streaming) out.write('\n');
    for (const e of rows) {
      warnSeen = Math.max(warnSeen, Number(e.id));
      endLine();
      say(c('33', `  ⚠ ${e.message}`));
    }
    return true;
  };

  // 실행기의 스냅숏 다른 점(checkpointRunnerNote)은 이 창에서 스냅숏 줄을 처음 보일 때 한 번만 덧붙인다.
  let cpRunnerNoted = false;
  /** 큐에 넣은 요청 하나를 이 창에서 돌리고 결과를 보인다(보내기 · /retry가 같이 쓴다). */
  const runTurn = async (turn: Row): Promise<void> => {
    const sid = String(turn.session_id);
    // 이 요청 앞에 스냅숏을 남겼으면 한 줄(도는 동안 틱마다 보고, 끝난 뒤 한 번 더 본다).
    let cpShown = false;
    const showCheckpoint = () => {
      if (cpShown) return;
      const cp = listCheckpoints(db, sid).find((x) => x.reason === 'turn' && x.turn_id === turn.id);
      if (!cp) return;
      cpShown = true;
      endLine();
      say(dim(checkpointLine(cp)));
      if (cliRunner && !cpRunnerNoted) {
        cpRunnerNoted = true;
        say(dim(checkpointRunnerNote(cliRunner)));
      }
    };
    let abort = false;
    const onSigint = () => {
      abort = true;
      cancelTurns(db, sid, 'user:cli');
      applyNextMode(db, sid);
      runner.tick();
    };
    stopCurrent = onSigint;
    process.on('SIGINT', onSigint);
    const watch = setInterval(() => {
      runner.tick();
      showCheckpoint();
    }, 400);
    try {
      let r = await runner.run(turn);
      // 이 창의 실행기가 이미 집어 돌리고 있으면(자동 요청이 도는 사이 tick이 이 메시지를 먼저 집었다) 끝날 때까지 기다리고 결과를 DB에서 읽는다.
      if (!r && db.get("SELECT 1 FROM turns WHERE id = ? AND status = 'running' AND owner = ?", turn.id, runner.opts.owner)) {
        await new Promise<void>((res) => {
          const w = setInterval(() => {
            if (db.get("SELECT 1 FROM turns WHERE id = ? AND status = 'running'", turn.id)) return;
            clearInterval(w);
            res();
          }, 100);
        });
        const t = db.get('SELECT status, stop_reason FROM turns WHERE id = ?', turn.id)!;
        if (t.status === 'done' || t.status === 'cancelled') r = { stop: (t.status === 'cancelled' ? 'cancelled' : t.stop_reason ?? 'end_turn') } as NonNullable<typeof r>;
      }
      showCheckpoint();
      endLine();
      if (!r) {
        const t = db.get('SELECT status, error FROM turns WHERE id = ?', turn.id)!;
        if (t.status === 'waiting') say(c('33', `${t.error}\n계정이 풀리면 \`iris serve\`가 이어서 처리합니다. 세션: ${sid}`));
        else if (t.status === 'failed') say(c('31', `오류: ${t.error}`));
        else if (t.status === 'running' || t.status === 'queued') say(dim('엔진(iris serve)이 이 요청을 처리하고 있습니다. `iris session show` 로 결과를 볼 수 있습니다.'));
      } else if (r.stop === 'cancelled') say(dim(abort ? '(멈춤)' : '(중단됨)'));
      else if (r.stop === 'budget') say(dim('(호출 한도에 도달해 정리하고 멈췄습니다. "이어서"라고 하면 계속합니다.)'));
      else if (r.stop === 'denied') say(c('33', '(승인되지 않은 동작이 이어져 멈췄습니다. 어떻게 할지 알려 주세요.)'));
      else if (r.stop === 'refusal') say(c('33', '(모델이 이 요청을 거절했습니다.)'));
      else if (r.stop === 'max_tokens') say(c('33', '(출력 한도에서 응답이 잘렸습니다.)'));
      if (!r && db.get("SELECT 1 FROM turns WHERE id = ? AND stop_reason = 'merged'", turn.id)) say(dim('(도는 요청에 진행 중 피드백으로 합쳐 전달했습니다)'));
      contextWarnNews(sid);
      goalNews(sid);
    } finally {
      clearInterval(watch);
      stopCurrent = null;
      process.off('SIGINT', onSigint);
    }
  };

  if (!rl) {
    const text = o.message ?? (await new Promise<string>((res) => { let b = ''; process.stdin.on('data', (d) => (b += d)); process.stdin.on('end', () => res(b)); }));
    if (!text.trim() && !pendingCount()) throw new IrisError('bad_args', '메시지가 비어 있습니다.');
    // 막는 규칙이 이 실행기에 닿지 않으면 한 줄(답과 섞이지 않게 표준 오류로).
    const denyNote = denyRulesNotice(db, String(profile.runner ?? 'native'));
    if (denyNote) console.error(c('33', denyNote));
    // 파이프 글은 메시지 하나로 그대로 보낸다. 첫 줄이 /명령이면 실행기가 자기 명령으로 읽지 않게 보내지 않고 멈춘다(대화도 만들지 않는다).
    const word = o.message === undefined ? pipedCommand(text) : null;
    if (word !== null) throw new IrisError('bad_args', `표준 입력(파이프)으로 받은 글은 메시지 하나로 그대로 보냅니다. 첫 줄 "/${word.slice(0, 40)}"이 명령이라 보내지 않았습니다 — /명령은 터미널에서 iris chat을 열고 치거나 --project · --profile · --mode 옵션을 쓰세요.`);
    await send(text);
    // 목표가 켜진 대화면 이 프로세스가 살아 있는 동안 자동 이어 가기를 돌린다.
    for (let p = pumpGoal(); p; p = pumpGoal()) await p;
    closeMcp(db.home);
    if (session!.yolo) console.error(c('41;97', CHAT_YOLO_HEAD));
    console.error(dim(`세션 ${session!.id} — 이어 가려면: iris chat --resume ${session!.id}`));
    return;
  }

  const head = view();
  say(`${c('1', 'iris chat')}  ${profile.name} · ${head.model ?? `${cliRunner ?? 'native'} 기본 모델`}  ${dim(head.id ? `세션 ${head.id}` : '새 대화 — 첫 메시지를 보내면 만듭니다')}`);
  say(dim(`작업 폴더 ${head.cwd}\n승인 방식: ${MODE_LABEL[head.mode]}   /project · /profile · /model · /mode · /yolo · /goal · /context · /agents · /rollback · /undo · /retry · /continue · /file <파일> · /compact · /help · /exit`));
  if (head.yolo) say(c('41;97', CHAT_YOLO_HEAD));
  const runnerNote = () => {
    if (cliRunner === 'agy') say(dim('이 대화는 Antigravity CLI(agy)가 루프와 도구를 돌립니다(Google 구독 로그인 사용). 승인이 필요한 동작은 건별로 Iris에 물어 오므로 승인 방식(계획 · 묻기 · 수정 자동 · 자동)이 그대로 적용되고, 하네스 도구(할 일 목록 · 일 넘기기 등)도 붙습니다.'));
    else if (cliRunner) say(dim(cliRunner === 'claude' ? '이 대화는 claude CLI가 루프와 도구를 돌립니다(구독 로그인 사용). 승인이 필요한 도구 호출은 Iris 확인함으로 옵니다 — 답하려면 다른 터미널에서 `iris inbox`, 또는 웹·Discord.' : '이 대화는 codex CLI가 루프와 도구를 돌립니다(구독 로그인 사용). Codex에는 승인을 넘겨받는 통로가 없어 승인 방식이 샌드박스로 번역됩니다: plan·ask → 읽기만, edit·auto → 작업 폴더 안 쓰기·실행.'));
    // 막는 규칙(iris deny)이 있는데 이 실행기에 닿지 않으면 한 줄.
    const deny = denyRulesNotice(db, String(profile.runner ?? 'native'));
    if (deny) say(c('33', deny));
  };
  runnerNote();
  const prior = session ? allMessages(db, session.id).filter((m) => m.active && m.role === 'assistant').at(-1) : undefined;
  if (prior) say(dim(lastAnswerLine(prior.content as Block[])));
  if (session) {
    goalMark(session.id);
    const g = goalState(db, session.id);
    if (g && g.status !== 'off' && (() => { try { assertChat(session!); return true; } catch { return false; } })()) say(dim(`지속 목표 ${g.status === 'on' ? '켜짐' : `멈춤(${g.stop_reason ?? ''})`}: ${clipLine(g.text, 80)} — 자동 이어 가기 ${g.used}/${g.max} · 보기: /goal`));
  }
  // 입력을 기다리는 동안에도 목표를 지켜본다: 이 창의 실행기가 뒤에서 돌린 요청(자동 요청이 도는 사이 먼저 집힌 사용자 메시지 등)의
  // 판정 뒤에 넣어진 자동 요청을 입력을 더 치지 않아도 돌리고, 그 사이 생긴 판정 · 멈춤 기록을 보인다. 앞에서 요청을 돌리는 중이면 그쪽이 맡는다.
  const goalWatch = setInterval(() => {
    if (!session || auto || stopCurrent || asking) return;
    if (contextWarnNews(String(session.id)) && prompting) rl.prompt(true);
    goalNews(String(session.id));
    pumpGoal();
  }, 300);
  rl.once('close', () => clearInterval(goalWatch));
  // 입력이 닫히면(Ctrl+D) 기다리던 물음이 끝나지 않으므로 닫힘과 겨룬다.
  const closed = new Promise<null>((res) => rl.once('close', () => res(null)));
  /** 되돌리기 확인(y/N). 빈 답 · 그 밖의 답 · 입력이 닫힘은 아니오. */
  const confirm = async (q: string): Promise<boolean> => {
    const got = await Promise.race([rl.question(c('33', `${q} [y/N] › `)), closed]);
    return got !== null && /^(y|yes|ㅛ)$/i.test(got.trim());
  };
  /** /rollback · /undo · /retry — 대화가 있어야 하고, 도는 중이면 코어가 거절한다(409 busy). */
  const historyCommand = async (sid: string, cmd: Extract<ChatCommand, { type: 'rollback' | 'undo' | 'retry' }>): Promise<void> => {
    if (cmd.type === 'retry') {
      const r = retryLastMessage(db, sid, 'user:cli');
      say(dim(`마지막 사용자 메시지를 다시 보냅니다(앞 주고받기는 기록에 남습니다): ${clipLine(String(r.turn.input), 80)}`));
      await runTurn(r.turn);
      return;
    }
    if (cmd.type === 'undo') {
      assertIdle(db, sid);
      const p = previewUndo(db, sid);
      say(`대화 기록에서 뺄 마지막 주고받기: 메시지 ${p.messages}개 — 요청 "${clipLine(p.text, 120)}"`);
      say(dim(p.files_note));
      if (p.runner_note) say(dim(p.runner_note));
      if (!(await confirm('뺄까요?'))) return say(dim('빼지 않았습니다.'));
      const r = undoLastExchange(db, sid, 'user:cli', { message_id: p.message_id, messages: p.messages });
      return say(`뺐습니다 — 메시지 ${r.removed}개. 파일은 그대로입니다(작업 폴더를 되돌리려면 /rollback).`);
    }
    if (cmd.n === null) return say(rollbackList(db, getSession(db, sid), cliRunner));
    assertIdle(db, sid, RESTORE_BUSY_MESSAGE);
    const where = `#${cmd.n}${cmd.file ? `의 ${cmd.file}` : ''}`;
    // 확인한 대상만 되돌린다: 확인을 기다리는 사이 작업 폴더가 바뀌면 코어가 409 stale로 멈추고, 새 미리 보기를 보여 다시 묻는다.
    for (;;) {
      const pv = previewRestore(db, sid, cmd.n, { file: cmd.file });
      const skippedNote = pv.skipped.length ? dim(`\n크기 상한을 넘어 스냅숏에 없는 파일 ${pv.skipped.length}개는 손대지 않습니다: ${pv.skipped.slice(0, 5).join(', ')}${pv.skipped.length > 5 ? ' …' : ''}`) : '';
      if (!pv.files.length) return say(`바뀔 파일이 없습니다 — 작업 폴더가 이미 스냅숏 ${where}과 같습니다.${skippedNote}`);
      say(restorePreviewText(where, pv.cwd, pv.files) + skippedNote);
      if (!(await confirm('되돌릴까요?'))) return say(dim('되돌리지 않았습니다.'));
      // 확인을 기다리는 사이 다른 곳에서 요청이 시작됐을 수 있다.
      assertIdle(db, sid, RESTORE_BUSY_MESSAGE);
      let r;
      try {
        r = restoreCheckpoint(db, sid, cmd.n, { file: cmd.file, actor: 'user:cli', check: pv.check });
      } catch (e) {
        if ((e as { code?: string }).code !== 'stale') throw e;
        say(c('33', '확인을 기다리는 사이 작업 폴더가 바뀌었습니다 — 되돌리지 않았습니다. 지금 상태로 다시 보입니다.'));
        continue;
      }
      return say(`스냅숏 ${cmd.file ? `#${cmd.n}의 ${cmd.file}` : `#${cmd.n}`}로 되돌림 — 파일 ${r.files.length}개 · 되돌리기를 되돌리려면 /rollback ${r.undo}`);
    }
  };
  for (;;) {
    let line: string;
    // 목표가 넣은 요청이 기다리면 뒤에서 돌린다 — 그동안에도 입력을 받는다.
    pumpGoal();
    if (asking) await asking;
    const ac = new AbortController();
    promptAc = ac;
    prompting = true;
    try {
      // 상태 줄: yolo인 동안 프롬프트 앞에 YOLO(다른 곳에서 켜고 껐거나 다음 턴부터 걸어 둔 것이 옮겨졌을 수 있어 매번 다시 읽는다).
      refresh();
      const got = await Promise.race([rl.question(view().yolo ? `\n${c('41;97', 'YOLO')} ${c('36', '› ')}` : c('36', '\n› '), { signal: ac.signal }), closed]);
      if (got === null) break;
      line = got.trim();
    } catch {
      // 뒤에서 도는 목표 요청이 승인을 물으려고 입력 물음을 거뒀다 — 승인 답 뒤 다시 띄운다.
      if (ac.signal.aborted) continue;
      break;
    } finally {
      prompting = false;
      promptAc = null;
    }
    if (!line) continue;
    const cmd = parseCommand(line, LOCAL_COMMANDS);
    if (cmd.type === 'local' && (cmd.name === 'exit' || cmd.name === 'quit')) break;
    if (cmd.type === 'local' && (cmd.name === 'image' || cmd.name === 'file')) {
      const f = cmd.arg.replace(/^['"]|['"]$/g, '');
      const names = [...pendingImages.map((a) => a.name), ...draftFiles.map((x) => basename(x))];
      if (!f) say(names.length ? `붙일 파일 ${names.length}개: ${names.join(', ')}` : '쓰는 법: /file <파일> — 다음에 보내는 메시지에 붙습니다(이미지 · 오디오 · 영상 · 문서).');
      else {
        try {
          const path = f.replace(/^~(?=\/)/, process.env.HOME ?? '~');
          let a: { name: string; kind: AttachKind; bytes: number };
          if (session) {
            const saved = saveAnyFile(db.home, session.id, path);
            pendingImages.push(saved);
            a = { name: saved.name, kind: kindOf(saved), bytes: saved.bytes };
          } else {
            a = checkAttachable(path);
            draftFiles.push(path);
          }
          say(dim(`붙였습니다: ${a.name} (${kindLabel(a.kind)}, ${fmtBytes(a.bytes)}) — 다음 메시지와 함께 갑니다.`));
        } catch (e) {
          say(c('31', (e as Error).message));
        }
      }
      continue;
    }
    if (auto && ((cmd.type === 'local' && cmd.name === 'compact') || cmd.type === 'rollback' || cmd.type === 'undo' || cmd.type === 'retry' || cmd.type === 'continue')) {
      say(c('33', '목표의 자동 요청이 도는 중입니다 — 끝난 뒤나 Ctrl+C로 멈춘 뒤 다시 하세요.'));
      continue;
    }
    if (cmd.type === 'local' && cmd.name === 'compact') {
      if (!session) {
        say(dim('아직 대화가 없습니다. 첫 메시지를 보내면 대화를 만듭니다.'));
        continue;
      }
      if (cliRunner) {
        say(dim(`대화 요약은 ${cliRunner} CLI가 스스로 합니다.`));
        continue;
      }
      const s = getSession(db, session.id);
      await compact({ db, call: routedCall(db, s.profile_id, { session_id: s.id, project_id: s.project_id }), signal: new AbortController().signal }, s.id, s.model, '사용자가 요청함');
      say(dim('대화를 요약으로 줄였습니다(원문은 기록에 남아 있습니다).'));
      continue;
    }
    if (cmd.type === 'rollback' || cmd.type === 'undo' || cmd.type === 'retry') {
      if (!session) {
        say(dim('아직 대화가 없습니다. 첫 메시지를 보내면 대화를 만듭니다.'));
        continue;
      }
      try {
        await historyCommand(session.id, cmd);
      } catch (e) {
        endLine();
        say(c('31', (e as Error).message));
      }
      continue;
    }
    if (cmd.type === 'goal' && cmd.action === 'set' && !session) {
      // 첫 메시지 전에 세우면 대화를 만들고 그 글로 바로 시작한다(코어: 쉬는 대화면 시작 요청을 넣는다).
      try {
        goalMark(ensureSession().id);
      } catch (e) {
        say(c('31', (e as Error).message));
        continue;
      }
    }
    if (cmd.type !== 'text') {
      const before = profile.runner;
      if (!session) {
        // 첫 메시지 전: 들고 있는 값만 바꾼다(대화는 아직 없다).
        const r = draftCommand(db, draft!, cmd, cmd.type === 'yolo' ? yoloActor() : undefined);
        say(r.error ? c('31', r.text) : r.text);
        draft = r.draft;
        refresh();
        if (before !== profile.runner) runnerNote();
        if (cmd.type === 'model' && cmd.value !== null && !r.error) say(dim(`${profile.name} · ${view().model ?? `${cliRunner ?? 'native'} 기본 모델`} · 작업 폴더 ${view().cwd}  새 대화 — 첫 메시지를 보내면 만듭니다`));
        continue;
      }
      const r = chatCommand(db, session.id, cmd, cmd.type === 'yolo' ? yoloActor() : undefined);
      say(r.error ? c('31', r.text) : r.text);
      // 이 창에서 바꾼 목표의 기록은 방금 보였다.
      if (cmd.type === 'goal') goalMark(session.id);
      if (r.session && r.session.id !== session.id) {
        // 이어 가기: 붙여 둔 파일은 옛 대화의 첨부라 새 대화로 가져가지 않는다.
        if (pendingImages.length) say(dim(`붙여 둔 파일 ${pendingImages.length}개는 옛 대화에 남겨 두었습니다. 새 대화에 다시 /file 로 붙이세요.`));
        pendingImages = [];
        session = r.session;
        goalMark(r.session.id);
      }
      refresh();
      const v = view();
      const modelMoved = cmd.type === 'model' && cmd.value !== null && !r.error;
      if (r.session || before !== profile.runner || modelMoved) say(dim(`${profile.name} · ${v.model ?? profile.model ?? `${cliRunner ?? 'native'} 기본 모델`} · 작업 폴더 ${v.cwd}  세션 ${v.id}`));
      continue;
    }
    line = cmd.text;
    try {
      await send(line);
    } catch (e) {
      endLine();
      say(c('31', (e as Error).message));
    }
  }
  clearInterval(goalWatch);
  if (auto) {
    say(dim('목표의 자동 요청을 멈추고 끝냅니다(목표는 멈춤으로 남습니다).'));
    stopAuto();
    await auto;
  }
  closeMcp(db.home);
  rl.close();
}

/** 목표가 넣은 요청을 돌리기 전 한 줄: 시작 요청이면 시작, 이어 가기면 횟수 / 상한과 남은 일(요청 글에서 읽는다 — core/goal.ts continueText). */
/**
 * 도구 결과 한 줄(첫 줄, 오류는 세 줄까지 · 160자). 막는 규칙에 걸린 거부면 잘라 내지 않고 걸린 규칙 번호 · 패턴을 보인다
 * (native는 거부 글 그대로, CLI 실행기는 "실행하지 않았습니다: " 뒤에 실려 돌아온다 — 둘 다 명령 원문은 없다).
 */
export function toolEndLine(ev: { is_error: boolean; result: string }): string {
  const hit = ev.is_error ? denyHitFromText(ev.result) : null;
  if (hit) return `${c('31', '✗')} 막는 규칙 ${hit.n}번("${hit.pattern}")에 걸려 실행하지 않았습니다(승인 방식 · yolo와 상관없이 막음 · 규칙 보기: iris deny list)`;
  const first = ev.result.split('\n').filter(Boolean).slice(0, ev.is_error ? 3 : 1).join(' ⏎ ').slice(0, 160);
  return `${ev.is_error ? c('31', '✗') : '✓'} ${first}`;
}

export function goalTurnLine(input: string): string {
  const n = /자동 이어 가기 (\d+)\/(\d+)/.exec(input);
  const rest = /남은 일\(판정\): (.*)/.exec(input)?.[1];
  if (n) return `  ↻ 목표 자동 이어 가기 ${n[1]}/${n[2]}${rest ? ` — 남은 일: ${clipLine(rest, 120)}` : ''}`;
  const goal = /^목표: (.*)$/m.exec(input)?.[1];
  return `  ↻ 지속 목표 시작${goal ? ` — ${clipLine(goal, 120)}` : ''}`;
}

function parseJsonSafe(v: unknown): Row {
  if (v && typeof v === 'object') return v as Row;
  try {
    return JSON.parse(String(v ?? '')) ?? {};
  } catch {
    return {};
  }
}

/** 한 줄로 줄이고 길면 자른다(요청 글을 목록 · 확인 물음에 보일 때). */
function clipLine(text: string, max: number): string {
  const t = [...text.replace(/\s+/g, ' ').trim()];
  return t.length > max ? `${t.slice(0, max).join('')}…` : t.join('');
}

/** 요청 앞에 스냅숏을 남겼다는 한 줄. */
export function checkpointLine(cp: Checkpoint): string {
  return `  ⎌ 스냅숏 #${cp.n} 남김 — 이 요청 앞 · 바뀐 파일 ${cp.changed}개${cp.skipped.length ? ` · 큰 파일 ${cp.skipped.length}개 건너뜀` : ''} · 되돌리려면 /rollback ${cp.n}`;
}

/** /rollback(인자 없음): 이 대화의 스냅숏 목록 — 시각 · 어느 요청 앞인지(요청 글) · 바뀐 파일 수. 꺼져 있으면 켜는 법, CLI 실행기면 다른 점. */
export function rollbackList(db: Db, session: Row, cliRunner: string | null): string {
  const items = listCheckpoints(db, session.id);
  const wanted = checkpointsWanted(db, session);
  const off = '되돌리기 스냅숏이 꺼져 있습니다 — 켜기: iris settings --checkpoints on (yolo인 대화는 설정과 상관없이 남깁니다).';
  const lines: string[] = [];
  if (!items.length) lines.push(`이 대화에는 스냅숏이 없습니다. ${wanted ? '에이전트가 작업 폴더를 바꾸는 요청을 하면 그 앞에 남깁니다.' : off}`);
  else {
    lines.push(`스냅숏 ${items.length}개 (작업 폴더 ${items.at(-1)!.cwd}):`);
    for (const cp of items) {
      const input = cp.turn_id ? db.get<{ input: string }>('SELECT input FROM turns WHERE id = ?', cp.turn_id)?.input : undefined;
      const what = cp.reason === 'restore' ? cp.label : `요청 앞${input !== undefined ? ` — "${clipLine(input, 40)}"` : cp.turn_id ? `(${cp.turn_id})` : ''}`;
      lines.push(`  #${String(cp.n).padEnd(3)} ${fmtTime(cp.ts).slice(5, 16)}  ${what}  · 바뀐 파일 ${cp.changed}개${cp.skipped.length ? ` · 큰 파일 ${cp.skipped.length}개 건너뜀` : ''}`);
    }
    if (!wanted) lines.push(off);
    lines.push('되돌리려면: /rollback <번호> [파일] — 바뀔 파일을 먼저 보이고 묻습니다. 되돌리기 직전 상태도 스냅숏으로 남습니다.');
  }
  if (cliRunner) lines.push(checkpointRunnerNote(cliRunner));
  return lines.join('\n');
}

const RESTORE_ACTION: Record<RestoreEntry['action'], string> = { modify: '되돌림 ', create: '다시 만듦', delete: '지움   ' };

/** /rollback <번호>의 미리 보기: 바뀔 파일과 손으로 고친 것으로 보이는 파일. 확인 전에 실제 복원 대상을 모두 보이도록 자르지 않는다. */
export function restorePreviewText(where: string, cwd: string, files: RestoreEntry[]): string {
  const hand = files.filter((f) => f.hand_edited).length;
  return [
    `스냅숏 ${where}로 되돌리면 바뀌는 파일 ${files.length}개 (작업 폴더 ${cwd}):`,
    ...files.map((f) => `  ${RESTORE_ACTION[f.action]}  ${f.path}${f.hand_edited ? '  ← 손으로 고침(마지막 요청 뒤)' : ''}`),
    ...(hand ? [`마지막 요청 뒤 손으로 고친 것으로 보이는 파일 ${hand}개는 되돌리면 그 손질이 사라집니다(되돌리기 직전 상태가 스냅숏으로 남아 다시 꺼낼 수 있습니다).`] : []),
  ].join('\n');
}

/** 승인 방식을 바꾼 결과를 한 줄로. 도는 중이면(다른 곳의 엔진이 이 대화의 턴을 돌리는 중) 다음 턴부터 적용된다. */
function modeChangeText(applied: string, mode: string, before: string): string {
  if (applied === 'requested') return `승인 방식: 지금 요청이 끝난 뒤 ${MODE_LABEL[mode]}(으)로 바뀝니다 (지금은 ${MODE_LABEL[before]})`;
  if (applied === 'withdrawn') return `승인 방식: 걸어 둔 변경을 거두고 ${MODE_LABEL[mode]} 그대로 둡니다`;
  if (applied === 'unchanged') return `승인 방식: 이미 ${MODE_LABEL[mode]}`;
  return `승인 방식 → ${MODE_LABEL[mode]}`;
}

/** 대화 yolo 머리 표시(머리 · /yolo 켬). 큐 yolo의 머리 표시(core/yolo.ts yoloHeadLine — "YOLO 켜짐 — … · 끄기: iris yolo off")와 같은 말 · 같은 모양(빨간 바탕)에, 이 대화의 것임을 붙인다. */
export const CHAT_YOLO_HEAD = '대화 YOLO 켜짐 — 이 대화만(큐의 iris yolo와 따로) · 끄기: /yolo off';

const onOff = (on: unknown): string => (on ? '켜짐' : '꺼짐');

/** /yolo 결과 글. on: 바라던 값, mode: 지금 승인 방식, notes: 켤 때 덧붙일 줄(계획 방식 알림 · 실행기의 다른 점). */
function yoloChangeText(applied: string, on: boolean, mode: string, notes: string[]): string {
  const head =
    applied === 'requested' ? `대화 YOLO: 지금 요청이 끝난 뒤 ${on ? '켜집니다' : '꺼집니다'}`
    : applied === 'withdrawn' ? `대화 YOLO: 걸어 둔 변경을 거두고 ${onOff(!on)} 그대로 둡니다`
    : applied === 'unchanged' ? `대화 YOLO: 이미 ${onOff(on)}`
    : on ? CHAT_YOLO_HEAD
    : `대화 YOLO 꺼짐 — 승인 방식 ${MODE_LABEL[mode] ?? mode} 그대로 묻습니다`;
  const tail = on && (applied === 'now' || applied === 'requested') ? notes.filter(Boolean) : [];
  return [head, ...tail].join('\n');
}

/** 대화 yolo를 켜고 끌 때 보여 줄 실행기의 다른 점(cli-turn.ts yoloRunnerNote). 초안이면 들고 있는 프로필 · 승인 방식으로 본다. */
const runnerYoloNote = (db: Db, s: Row): string => yoloRunnerNote(db, { unattended: 0, ...s, yolo: 1 });

function checkMode(m: string): string {
  if (!PERMISSION_MODES.includes(m as any)) throw new IrisError('bad_value', `승인 방식은 ${PERMISSION_MODES.join(' | ')} 중 하나여야 합니다.`);
  return m;
}

/** iris chat이 직접 다루는 낱말(웹과 같이 쓰는 명령 밖). */
const LOCAL_COMMANDS = ['file', 'image', 'compact', 'exit', 'quit'] as const;

const listProjects = (db: Db): Row[] => db.all('SELECT id, name, path FROM projects ORDER BY created_at, name');
const listChatProfiles = (db: Db): Row[] => db.all(`SELECT id, name, runner, model, permission_mode FROM profiles WHERE runner IN (${CHAT_RUNNERS_SQL}) ORDER BY (runner != 'native'), created_at, name`);

const modelLabel = (m: unknown): string => (m ? String(m) : '기본 모델');
const modelResult = (toProfile: boolean, now: unknown): string => (toProfile ? `모델 → 프로필 기본 (${modelLabel(now)})` : `모델 → ${modelLabel(now)}`);

/** /model(값 없음): 지금 모델 · 출처 · 같은 실행기를 쓰는 대화용 프로필들에 적힌 모델(빈 값 빼고 중복 없이) · 바꾸는 법. */
function modelInfo(db: Db, model: unknown, source: unknown, runner: unknown, blocked?: string): string {
  const list = [...new Set(listChatProfiles(db).filter((p) => p.runner === runner && p.model).map((p) => String(p.model)))];
  return [
    `지금: ${modelLabel(model)} (${source === 'session' ? '이 대화에서 고름' : '프로필 기본'})${blocked ? ` — ${blocked}` : ''}`,
    `같은 실행기(${runner ?? '?'}) 프로필의 모델: ${list.join(' · ') || '없음'} — 목록에 없는 이름도 쓸 수 있습니다`,
    '바꾸려면: /model <이름 | ->  ("-"는 프로필 기본)',
  ].join('\n');
}

/** 번호로 고른 것이면 목록의 그 항목 id, 아니면 받은 그대로(이름 · id · "-"). */
function pick(list: Row[], value: string): string {
  if (/^\d+$/.test(value)) {
    const n = Number(value);
    if (n >= 1 && n <= list.length) return String(list[n - 1]!.id);
  }
  return value;
}

/**
 * 설정 /명령 하나를 처리하고 보여 줄 글을 돌려준다(터미널 없이 시험할 수 있게 떼어 둠). 기록의 actor는 user:cli.
 * 이어 가기면 새 대화를 session으로 돌려준다.
 */
export function chatCommand(db: Db, sessionId: string, cmd: ChatCommand, yoloActor = 'user:cli'): { text: string; session?: Row; error?: boolean } {
  const actor = 'user:cli';
  try {
    switch (cmd.type) {
      case 'help':
        return { text: ['명령:', ...COMMAND_HELP.map(([k, v]) => `  ${k.padEnd(36)} ${v}`), `  ${'/file <파일>'.padEnd(36)} 다음 메시지에 파일 붙이기`, `  ${'/compact'.padEnd(36)} 대화를 요약으로 줄이기`, `  ${'/exit'.padEnd(36)} 끝내기`, '  글이 /로 시작하면 //로 쓰세요(//abc → /abc).'].join('\n') };
      case 'model': {
        const st = settingsState(db, sessionId);
        if (cmd.value === null) return { text: modelInfo(db, st.model, st.model_source, st.profile?.runner, st.blocked.model?.message) };
        const r = changeSessionSettings(db, sessionId, { model: cmd.value === '-' ? null : cmd.value }, actor);
        if (!r.changes.length) return { text: `모델: 그대로입니다 (${modelLabel(settingsState(db, sessionId).model)})` };
        return { text: modelResult(cmd.value === '-', settingsState(db, sessionId).model) };
      }
      case 'unknown':
      case 'error':
        return { text: cmd.message, error: true };
      case 'mode': {
        const cur = getSession(db, sessionId);
        if (!cmd.value) return { text: `지금: ${MODE_LABEL[cur.permission_mode]}${cur.state?.next_mode ? ` — 다음 턴부터 ${MODE_LABEL[cur.state.next_mode.mode]}` : ''}` };
        return { text: modeChangeText(changePermissionMode(db, sessionId, cmd.value, actor).applied, cmd.value, cur.permission_mode) };
      }
      case 'yolo': {
        // 이름 없이 치면 바라던 값(다음 턴부터 걸어 둔 것이 있으면 그것)을 뒤집는다.
        const cur = getSession(db, sessionId);
        const want = cur.state?.next_yolo ? Boolean(cur.state.next_yolo.on) : Boolean(cur.yolo);
        const on = cmd.value ?? !want;
        const r = setSessionYolo(db, sessionId, on, yoloActor);
        return { text: yoloChangeText(r.applied, on, String(r.session.permission_mode), [r.note ?? '', runnerYoloNote(db, r.session)]) };
      }
      case 'project': {
        const list = listProjects(db);
        if (cmd.value === null) {
          const st = settingsState(db, sessionId);
          return {
            text: [
              `지금: ${st.project?.name ?? '기본 작업 공간'} (${st.cwd})${st.blocked.project ? ` — ${st.blocked.project.message}` : ''}`,
              ...list.map((p, i) => `  ${i + 1}. ${p.name} — ${p.path}`),
              '  -. 기본 작업 공간',
              '바꾸려면: /project <번호 · 이름 | ->',
            ].join('\n'),
          };
        }
        const r = changeSessionSettings(db, sessionId, { project: pick(list, cmd.value) }, actor);
        return { text: r.changes.length ? `프로젝트 → ${r.session.project_id ? list.find((p) => p.id === r.session.project_id)?.name : '기본 작업 공간'} (${r.session.cwd})` : '프로젝트: 그대로입니다' };
      }
      case 'profile': {
        const list = listChatProfiles(db);
        if (cmd.value === null) {
          const st = settingsState(db, sessionId);
          return {
            text: [
              `지금: ${st.profile?.name} (${st.profile?.runner} · ${st.model ?? '기본 모델'})${st.blocked.profile ? ` — ${st.blocked.profile.message}` : ''}`,
              ...list.map((p, i) => `  ${i + 1}. ${p.name} — ${p.runner} · ${p.model ?? '기본 모델'} · ${MODE_LABEL[p.permission_mode] ?? p.permission_mode}`),
              '바꾸려면: /profile <번호 · 이름>',
            ].join('\n'),
          };
        }
        const r = changeSessionSettings(db, sessionId, { profile: pick(list, cmd.value) }, actor);
        if (!r.changes.length) return { text: '프로필: 그대로입니다' };
        return { text: `프로필 → ${list.find((p) => p.id === r.session.profile_id)?.name} · 승인 방식 ${MODE_LABEL[r.session.permission_mode]}` };
      }
      case 'goal':
        return goalCommand(db, sessionId, cmd, actor);
      case 'context':
        // 줄 만들기는 코어(src/core/context-usage.ts)에 맡긴다 — 실행기 이름으로 가르지 않고 그 결과의 known대로 보인다.
        return { text: contextLines(sessionContextUsage(db, sessionId)).join('\n') };
      case 'agents':
        return { text: sessionAgentLines(listSessionAgents(db, sessionId)).join('\n') };
      case 'continue': {
        const list = cmd.field === 'project' ? listProjects(db) : listChatProfiles(db);
        const n = continueSession(db, sessionId, { [cmd.field]: pick(list, cmd.value) }, actor);
        const carry = n.state?.carry as Row | undefined;
        return { session: n, text: `새 대화로 이어 갑니다: ${n.id} — 옛 대화(${sessionId})는 그대로 남습니다.\n발췌 ${carry?.chars ?? 0}자${carry?.omitted ? `(${carry.omitted}자 생략)` : ''}를 첫 요청과 함께 참고 자료로 건넵니다. 승인 방식: ${MODE_LABEL[n.permission_mode]}` };
      }
      default:
        return { text: '' };
    }
  } catch (e) {
    return { text: (e as Error).message, error: true };
  }
}

// ───────────────────────── 지속 목표(/goal) ─────────────────────────

// 보이는 글은 웹과 같이 쓴다(src/core/goal-text.ts).
export { goalShowText, goalTokensText };

const runnerOf = (db: Db, s: Row): string | null => {
  const r = db.get<{ runner: string }>('SELECT runner FROM profiles WHERE id = ?', s.profile_id)?.runner ?? 'native';
  return r === 'native' ? null : r;
};

/** /goal 명령 하나(대화가 있을 때). 하위 · 검토 · 작업 대화면 코어의 거절 문구가 그대로 오류로 간다. */
function goalCommand(db: Db, sessionId: string, cmd: Extract<ChatCommand, { type: 'goal' }>, actor: string): { text: string; error?: boolean } {
  const s = getSession(db, sessionId);
  if (cmd.action === 'show') {
    assertChat(s);
    const g = goalState(db, sessionId);
    return { text: g ? goalShowText(g, runnerOf(db, s)) : GOAL_NONE_TEXT };
  }
  if (cmd.action === 'off') {
    const running = db.get("SELECT 1 FROM turns WHERE session_id = ? AND goal = 1 AND status = 'running'", sessionId);
    const g = goalOff(db, sessionId, actor);
    if (!g) return { text: GOAL_OFF_NONE_TEXT };
    return { text: goalOffText(Boolean(running), 'Ctrl+C') };
  }
  if (cmd.action === 'max') {
    const before = goalState(db, sessionId)?.max;
    const g = setGoalMax(db, sessionId, cmd.max!, actor);
    return { text: goalMaxText(before, g) };
  }
  const r = setGoal(db, sessionId, cmd.text!, actor, cmd.max !== null ? { max: cmd.max } : {});
  return { text: goalSetText(r.goal, Boolean(r.turn), 'Ctrl+C') };
}

// ───────────────────────── 첫 메시지 전의 초안 ─────────────────────────
// iris chat은 --resume이 없으면 대화를 바로 만들지 않는다. 고른 값(--project · --profile · --mode, 그 뒤의 /project · /profile · /mode)을
// 들고 있다가 첫 메시지 때 만든다. 고르지 않은 칸은 웹 · 서버와 같은 기본값(defaultChatProfile · 그 프로필의 승인 방식 · 기본 작업 공간).

/** 첫 메시지 전 들고 있는 값. null은 "고르지 않음". model은 null이면 프로필 기본(프로필을 바꾸면 null로 돌아간다). */
export interface ChatDraft { project: string | null; profile: string | null; mode: string | null; model: string | null; /** 대화 yolo(--yolo · /yolo). 만들 때 setSessionYolo로 켠다. */ yolo: boolean }

const NO_PROFILE_CLI = '대화에 쓸 프로필이 없습니다. 먼저 만드세요.\n  로컬 모델:  iris account add --name local --runner native --provider openai --base-url http://127.0.0.1:11434/v1  →  iris profile add --name agent --runner native --account local --model <모델 이름>\n  구독(공식 CLI):  iris profile add --name claude --runner claude   또는   iris profile add --name codex --runner codex';

/** 대화에 쓸 수 있는 프로필(native · claude · codex · agy)만. */
function chatProfileOf(db: Db, ref: string): Row {
  const p = resolveRef(db, 'profiles', ref, '프로필');
  if (!(CHAT_RUNNERS as readonly string[]).includes(p.runner)) throw new IrisError('bad_session', `대화 세션은 native · claude · codex · agy 실행기 프로필로만 만들 수 있습니다("${p.name}"은 ${p.runner}).`);
  return p;
}

/** --project · --profile · --mode로 초안을 연다. 값이 틀렸거나 대화에 쓸 프로필이 없으면 대화를 만들기 전에 멈춘다. */
export function startDraft(db: Db, o: { project?: string; profile?: string; mode?: string; yolo?: boolean; yoloActor?: string }): ChatDraft {
  if (o.yolo) assertSessionYoloActor(o.yoloActor ?? 'user:cli');
  const d: ChatDraft = {
    project: o.project ? resolveRef(db, 'projects', o.project, '프로젝트').id : null,
    profile: o.profile ? chatProfileOf(db, o.profile).id : null,
    mode: o.mode ? checkMode(o.mode) : null,
    model: null,
    yolo: Boolean(o.yolo),
  };
  draftSettings(db, d);
  return d;
}

/** 초안의 지금 값: 고른 것, 없으면 기본값. */
export function draftSettings(db: Db, d: ChatDraft): { project: Row | null; cwd: string; profile: Row; mode: string; model: string | null } {
  const project = d.project ? resolveRef(db, 'projects', d.project, '프로젝트') : null;
  const profile = d.profile ? chatProfileOf(db, d.profile) : defaultChatProfile(db, d.project);
  if (!profile) throw new IrisError('no_profile', NO_PROFILE_CLI);
  return { project, cwd: project?.path ?? `${db.home}/workspace`, profile, mode: d.mode ?? String(profile.permission_mode), model: d.model ?? profile.model ?? null };
}

/** 프로젝트를 바꿔 실제로 쓰일 프로필(고르지 않았으면 그 프로젝트의 기본 프로필)이 달라지면 고른 모델을 버린다(다른 실행기로 넘어가지 않게). */
function keepModel(db: Db, before: ChatDraft, after: ChatDraft): ChatDraft {
  if (after.model === null || after.profile) return after;
  return defaultChatProfile(db, before.project)?.id === defaultChatProfile(db, after.project)?.id ? after : { ...after, model: null };
}

/**
 * 첫 메시지 전의 설정 /명령: 들고 있는 값만 바꾸고 대화는 만들지 않는다(기록도 없다 — 대화가 아직 없다).
 * 받지 못한 값이면 초안을 그대로 돌려주고 error. 아직 대화가 없으니 /continue는 받지 않는다.
 */
export function draftCommand(db: Db, d: ChatDraft, cmd: ChatCommand, yoloActor = 'user:cli'): { text: string; draft: ChatDraft; error?: boolean } {
  try {
    const v = draftSettings(db, d);
    switch (cmd.type) {
      case 'yolo': {
        const on = cmd.value ?? !d.yolo;
        assertSessionYoloActor(yoloActor);
        const applied = on === d.yolo ? 'unchanged' : 'now';
        return { text: yoloChangeText(applied, on, v.mode, draftYoloNotes(db, d)), draft: { ...d, yolo: on } };
      }
      case 'mode':
        if (!cmd.value) return { text: `지금: ${MODE_LABEL[v.mode] ?? v.mode}`, draft: d };
        return { text: `승인 방식 → ${MODE_LABEL[checkMode(cmd.value)]}`, draft: { ...d, mode: cmd.value } };
      case 'project': {
        const list = listProjects(db);
        if (cmd.value === null) return { text: [`지금: ${v.project?.name ?? '기본 작업 공간'} (${v.cwd})`, ...list.map((p, i) => `  ${i + 1}. ${p.name} — ${p.path}`), '  -. 기본 작업 공간', '바꾸려면: /project <번호 · 이름 | ->'].join('\n'), draft: d };
        if (cmd.value === '-') return { text: `프로젝트 → 기본 작업 공간 (${db.home}/workspace)`, draft: keepModel(db, d, { ...d, project: null }) };
        const p = resolveRef(db, 'projects', pick(list, cmd.value), '프로젝트');
        return { text: `프로젝트 → ${p.name} (${p.path})`, draft: keepModel(db, d, { ...d, project: p.id }) };
      }
      case 'profile': {
        const list = listChatProfiles(db);
        if (cmd.value === null) return { text: [`지금: ${v.profile.name} (${v.profile.runner} · ${v.profile.model ?? '기본 모델'})`, ...list.map((p, i) => `  ${i + 1}. ${p.name} — ${p.runner} · ${p.model ?? '기본 모델'} · ${MODE_LABEL[p.permission_mode] ?? p.permission_mode}`), '바꾸려면: /profile <번호 · 이름>'].join('\n'), draft: d };
        const p = chatProfileOf(db, pick(list, cmd.value));
        // 실제로 쓰일 프로필이 달라질 때만 고른 모델을 버린다 — 다른 실행기의 모델이 남아 엉뚱한 실행기로 넘어가지 않게.
        // 지금 쓰이는 프로필을 다시 고르면 모델을 그대로 둔다.
        return { text: `프로필 → ${p.name} · 승인 방식 ${MODE_LABEL[d.mode ?? p.permission_mode]}`, draft: { ...d, profile: p.id, model: p.id === v.profile.id ? d.model : null } };
      }
      case 'model': {
        if (cmd.value === null) return { text: modelInfo(db, v.model, d.model ? 'session' : 'profile', v.profile.runner), draft: d };
        if (cmd.value === '-') return { text: modelResult(true, v.profile.model), draft: { ...d, model: null } };
        const name = checkModelName(cmd.value);
        return { text: modelResult(false, name), draft: { ...d, model: name } };
      }
      case 'continue':
        return { text: '아직 대화를 만들지 않았습니다. 첫 메시지 전에는 /project · /profile로 바로 바꿉니다.', draft: d, error: true };
      case 'goal':
        // /goal <글>은 부르는 쪽(chatCmd)이 대화를 만든 뒤 chatCommand로 넘긴다. 보기 · 끄기 · 상한은 대화가 있어야 한다.
        return { text: GOAL_NO_SESSION_TEXT, draft: d, error: cmd.action !== 'show' };
      case 'context':
      case 'agents':
        return { text: CONTEXT_NO_SESSION_TEXT, draft: d };
      default: {
        // /help · 모르는 명령은 대화와 상관없다.
        const r = chatCommand(db, '', cmd);
        return { text: r.text, draft: d, error: r.error };
      }
    }
  } catch (e) {
    return { text: (e as Error).message, draft: d, error: true };
  }
}

/** 첫 메시지 전의 /context · /agents: 대화가 없어 볼 것이 없다(한 줄). */
export const CONTEXT_NO_SESSION_TEXT = '아직 대화가 없습니다 — 첫 메시지를 보내면 대화를 만듭니다.';

/** 초안을 yolo로 켤 때 덧붙일 줄: 계획 방식이면 그 알림, CLI 실행기면 다른 점(빈 줄은 뺀다). /yolo와 --yolo가 같이 쓴다. */
export function draftYoloNotes(db: Db, d: ChatDraft): string[] {
  const v = draftSettings(db, d);
  return [v.mode === 'plan' ? YOLO_FROM_PLAN_NOTE : '', runnerYoloNote(db, { id: '', profile_id: v.profile.id, permission_mode: v.mode })].filter(Boolean);
}

/** 첫 메시지 때 초안으로 대화를 만든다. 고르지 않은 승인 방식 · 모델은 넘기지 않는다(그 프로필 것). yolo면 만든 뒤 켠다. */
export function createFromDraft(db: Db, d: ChatDraft): Row {
  const v = draftSettings(db, d);
  const s = createSession(db, { profile: v.profile.id, project: v.project?.id ?? null, permission_mode: d.mode ?? undefined, model: d.model ? checkModelName(d.model) : undefined }, 'user:cli');
  if (!d.yolo) return s;
  // 켜기 함수로 켠다 — 켠 기록 · 사건이 남는다. 이름표는 --yolo · /yolo를 받을 때 이미 보았다.
  return setSessionYolo(db, s.id, true, 'user:cli').session;
}

/** 대화가 아직 없을 때 /file · --file: 붙일 수 있는 파일인지만 본다(저장은 대화를 만들 때 saveAnyFile로). */
function checkAttachable(file: string): { name: string; kind: AttachKind; bytes: number } {
  const abs = resolve(file);
  if (!existsSync(abs) || !statSync(abs).isFile()) throw new IrisError('not_found', `파일이 없습니다: ${file}`, 404);
  const bytes = statSync(abs).size;
  if (bytes > MAX_FILE_BYTES) throw new IrisError('too_large', `파일은 ${MAX_FILE_BYTES / 1024 / 1024}MB까지 붙일 수 있습니다: ${file}`, 413);
  if (!bytes) throw new IrisError('bad_file', `빈 파일입니다: ${basename(abs)}.`);
  const head = Buffer.alloc(Math.min(4096, bytes));
  const fd = openSync(abs, 'r');
  try {
    readSync(fd, head, 0, head.length, 0);
  } finally {
    closeSync(fd);
  }
  const t = sniffFile(head, basename(abs));
  if (!t) throw new IrisError('bad_file', `붙일 수 없는 형식입니다: ${basename(abs)}. 이미지 · 오디오 · 영상 · 문서를 붙일 수 있습니다.`);
  if (t.kind === 'image' && bytes > MAX_IMAGE_BYTES) throw new IrisError('too_large', `이미지는 ${MAX_IMAGE_BYTES / 1024 / 1024}MB까지 붙일 수 있습니다: ${file}`, 413);
  return { name: basename(abs), kind: t.kind, bytes };
}
