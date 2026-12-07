// 대화 보드: 여러 대화를 한 화면에 나란히 놓고 각 창에서 바로 일한다(본문 · 입력 · 승인/질문 카드).
// 무엇을 올렸는지는 주소가 정본이다(#/board/<id>,<id>). 주소를 복사하면 같은 보드가 열린다.
// 실시간 글자는 창마다 연결을 열지 않고 보드 하나가 한 연결(/api/board/stream)로 받아 나눠 준다.
import React, {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {ChatComposer} from '@astryxdesign/core/Chat';
import {Collapsible} from '@astryxdesign/core/Collapsible';
import {Divider} from '@astryxdesign/core/Divider';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Grid} from '@astryxdesign/core/Grid';
import {Heading} from '@astryxdesign/core/Heading';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Layout, LayoutContent, LayoutFooter, LayoutHeader, LayoutPanel} from '@astryxdesign/core/Layout';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {StatusDot} from '@astryxdesign/core/StatusDot';
import {Text} from '@astryxdesign/core/Text';
import {Token} from '@astryxdesign/core/Token';
import {ArrowTopRightOnSquareIcon, ArrowsPointingInIcon, ArrowsPointingOutIcon, XMarkIcon} from '@heroicons/react/24/outline';
import {BOARD_MAX, api, boardPath, forgetSession, go, hasFiles, hasItem, lastBoard, notifySession, parseBoard, readItem, rememberBoard, replaceRoute, useData, useSession, type Row} from '../api';
import {afterDelete} from '../sessionList';
import {closeFinishedDraftPane, draftPaneOpener} from '../chatDraft';
import {boardInputAction, retryResultText} from '../chatRollback';
import {goalRequest, goalResultText, type GoalResponse} from '../chatGoal';
import {agentsResultText, contextResultText, statusRequestPath, type AgentsResponse, type ContextResponse} from '../chatContext';
import {RestoreDialog, RollbackListDialog, UndoDialog} from '../components/ChatRollback';
import {DraftConversation, NoticeText, STATUS, SessionBody, SessionList, clearBoardDraft, isBusy, peekBoardDraft, switchView, TranscriptViewMenu, useMarkSeen, useNarrow, useWindowDrop} from './Chat';

interface PaneProps {
  id: string;
  live: string;
  draft: string;
  onDraft: (text: string) => void;
  /** 0이 아니면 이 창을 보이게 하고 입력에 커서를 둔다(값이 바뀔 때마다). */
  focusTick: number;
  isMaximized: boolean;
  /** 창이 하나뿐이면 크게 보기 단추가 필요 없다. */
  canMaximize: boolean;
  onMaximize: () => void;
  onRemove: () => void;
  onIdle: () => void;
}

/** 보드의 창 하나 = 대화 하나. 상태(읽기 · 보내는 중 · 오류)는 창마다 따로다. */
function Pane({id, live, draft, onDraft, focusTick, isMaximized, canMaximize, onMaximize, onRemove, onIdle}: PaneProps) {
  const s = useSession(id);
  const d = s.data;
  const root = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [error, setError] = useState<string | null>(null);
  const [isSending, setSending] = useState(false);
  // 입력칸 /rollback · /undo · /retry의 결과 한 줄과 대화상자(한 대화 보기와 같은 대화상자 — 확인 없이 바꾸지 않는다).
  const [notice, setNotice] = useState<string | null>(null);
  const [rollbackList, setRollbackList] = useState(false);
  const [restoreAsk, setRestoreAsk] = useState<{n: number; file: string | null} | null>(null);
  const [undoAsk, setUndoAsk] = useState(false);
  const isReady = Boolean(d);

  // 새로 올렸거나 이미 있는 창을 다시 올리려 했을 때: 그 창을 보이게 하고 입력에 커서를 둔다.
  useEffect(() => {
    if (!focusTick || !isReady) return;
    root.current?.scrollIntoView({block: 'nearest', inline: 'nearest'});
    root.current?.querySelector<HTMLElement>('textarea, [contenteditable="true"]')?.focus();
  }, [focusTick, isReady]);
  // 본문은 창 안에서만 굴린다(보드 전체가 따라 움직이지 않게). 맨 아래를 보고 있을 때만 새 글을 따라간다.
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const onScroll = () => {
      stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    };
    el.addEventListener('scroll', onScroll, {passive: true});
    return () => el.removeEventListener('scroll', onScroll);
  }, [isReady]);
  const count = d?.messages.length ?? 0;
  useEffect(() => {
    const el = body.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [count, live, isReady]);
  const status = d?.status;
  useEffect(() => {
    if (status && status !== 'running') onIdle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, d]);

  const remove = <IconButton label="보드에서 내리기" tooltip="보드에서 내리기 (대화는 지워지지 않습니다)" variant="ghost" size="sm" icon={<Icon icon={XMarkIcon} size="sm" />} onClick={onRemove} />;
  // 창 틀: 테두리 상자 없이 위에 가는 선 하나로 창을 가른다(나란한 창 사이는 보드 격자의 간격이 가른다).
  const frame = (label: string, children: React.ReactNode) => (
    <VStack gap={0} height="100%" ref={root} role="region" aria-label={label} style={{overflow: 'hidden'}}>
      <Divider />
      <StackItem size="fill">{children}</StackItem>
    </VStack>
  );

  if (!d) {
    // 지워졌거나 없는 대화: 내리기만 할 수 있다. 연결 문제면 다시 읽을 수 있다.
    return frame(
      s.isMissing ? '열 수 없는 대화' : '대화',
      <VStack gap={3} padding={3}>
        <HStack gap={2} vAlign="center">
          <StackItem size="fill">
            <Text weight="semibold">{s.isMissing ? '열 수 없는 대화' : s.error ? '대화를 읽지 못했습니다' : '읽는 중…'}</Text>
          </StackItem>
          {remove}
        </HStack>
        {s.isMissing ? (
          <Text type="supporting" color="secondary">{`지워졌거나 없는 대화입니다 (${id}). 보드에서 내려 주세요.`}</Text>
        ) : s.error ? (
          <Banner status="error" title={s.error} endContent={<Button label="다시 읽기" variant="secondary" size="sm" onClick={s.reload} />} />
        ) : null}
      </VStack>,
    );
  }

  const st = STATUS[d.status] ?? STATUS.idle!;
  const busy = isBusy(d);
  const send = async (raw: string) => {
    if (!raw.trim() || isSending) return;
    // 되돌리기 명령은 메시지로 보내지 않는다(web/src/chatRollback.ts boardInputAction). 다른 글은 예전처럼 그대로 보낸다.
    const act = boardInputAction(raw, busy);
    setError(null);
    setNotice(null);
    if (act.kind === 'error') return setError(act.message);
    if (act.kind === 'goal') {
      // 지속 목표: 대화 화면의 입력칸과 같은 요청 · 같은 결과 줄(web/src/chatGoal.ts).
      const req = goalRequest(id, act.command);
      setSending(true);
      try {
        const r = await api<GoalResponse>(req.method, req.path, req.body);
        onDraft('');
        setNotice(goalResultText(act.command, r));
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setSending(false);
      }
      return s.reload();
    }
    if (act.kind === 'status') {
      // 상태 보기(/context · /agents): 대화 화면의 입력칸과 같은 요청 · 같은 결과 줄(web/src/chatContext.ts). 읽기만 한다.
      setSending(true);
      try {
        const path = statusRequestPath(id, act.command);
        const text = act.command.type === 'context' ? contextResultText(await api<ContextResponse>('GET', path)) : agentsResultText(await api<AgentsResponse>('GET', path));
        onDraft('');
        setNotice(text);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setSending(false);
      }
      return;
    }
    if (act.kind === 'history') {
      const c = act.command;
      if (c.type === 'rollback') {
        onDraft('');
        return c.n === null ? setRollbackList(true) : setRestoreAsk({n: c.n, file: c.file});
      }
      if (c.type === 'undo') {
        onDraft('');
        return setUndoAsk(true);
      }
      setSending(true);
      try {
        const r = await api<{turn: Row}>('POST', `/api/sessions/${id}/retry`, {});
        onDraft('');
        stick.current = true;
        setNotice(retryResultText(String(r.turn.input ?? '')));
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setSending(false);
      }
      return s.reload();
    }
    const text = act.text;
    setSending(true);
    try {
      await api('POST', `/api/sessions/${id}/messages`, {text});
      onDraft('');
      stick.current = true;
      s.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };
  return frame(
    `${d.project?.name ?? '기본 작업 공간'} — ${d.title}`,
    <Layout
      height="fill"
      header={
        <LayoutHeader hasDivider padding={2}>
          <HStack gap={1} vAlign="center">
            <StackItem size="fill">
              <VStack gap={0}>
                <Text weight="semibold" maxLines={1}>
                  {d.title}
                </Text>
                <HStack gap={1} vAlign="center">
                  {Boolean(d.yolo) && <Badge variant="error" label="YOLO" />}
                  <StatusDot variant={st.dot} label={st.label} isPulsing={d.status === 'running'} />
                  <Text type="supporting" color="secondary" maxLines={1}>
                    {`${st.label} · ${d.project?.name ?? '기본 작업 공간'} · ${d.profile?.name ?? '?'}`}
                  </Text>
                </HStack>
              </VStack>
            </StackItem>
            {canMaximize && <IconButton label={isMaximized ? '나란히 보기로 돌아가기' : '이 창 크게 보기'} tooltip={isMaximized ? '나란히 보기로 돌아가기' : '이 창 크게 보기'} variant="ghost" size="sm" icon={<Icon icon={isMaximized ? ArrowsPointingInIcon : ArrowsPointingOutIcon} size="sm" />} onClick={onMaximize} />}
            <IconButton label="한 대화 보기로 열기" tooltip="한 대화 보기로 열기 (파일 첨부는 거기서 합니다)" variant="ghost" size="sm" icon={<Icon icon={ArrowTopRightOnSquareIcon} size="sm" />} onClick={() => go(`chat/${id}`)} />
            {remove}
          </HStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={3} ref={body}>
          <VStack gap={3}>
            {/* 가진 내용은 그대로 두고, 새로 읽지 못한 사실만 알린다. */}
            {s.error && <Banner status="warning" title="새 내용을 읽지 못했습니다" description={s.error} endContent={<Button label="다시 읽기" variant="secondary" size="sm" onClick={s.reload} />} />}
            <SessionBody d={d} live={live} onChanged={s.reload} />
          </VStack>
        </LayoutContent>
      }
      footer={
        <LayoutFooter>
          <VStack gap={2}>
            {rollbackList && (
              <RollbackListDialog
                sid={id}
                turns={(d.turns ?? []) as Row[]}
                onPick={n => {
                  setRollbackList(false);
                  setRestoreAsk({n, file: null});
                }}
                onClose={() => setRollbackList(false)}
              />
            )}
            {restoreAsk && (
              <RestoreDialog
                sid={id}
                n={restoreAsk.n}
                file={restoreAsk.file}
                onDone={text => {
                  setError(null);
                  setNotice(text);
                  s.reload();
                }}
                onClose={() => setRestoreAsk(null)}
              />
            )}
            {undoAsk && (
              <UndoDialog
                sid={id}
                onDone={text => {
                  setError(null);
                  setNotice(text);
                  s.reload();
                }}
                onError={text => {
                  setNotice(null);
                  setError(text);
                }}
                onClose={() => setUndoAsk(false)}
              />
            )}
            {notice && <NoticeText text={notice} />}
            <ChatComposer
              value={draft}
              onChange={onDraft}
              onSubmit={send}
              density="compact"
              elevation="none"
              placeholder={busy ? '지금 요청이 끝나면 이어서 처리합니다…' : '이어서 시킬 일'}
              isStopShown={busy}
              onStop={async () => {
                await api('POST', `/api/sessions/${id}/stop`, {});
                s.reload();
              }}
              status={error ? {type: 'error', message: error} : undefined}
            />
          </VStack>
        </LayoutFooter>
      }
    />,
  );
}


export function BoardPage({spec}: {spec: string | null}) {
  const {ids, dropped} = parseBoard(spec);
  const key = ids.join(',');
  const idsRef = useRef(ids);
  idsRef.current = ids;
  const sessions = useData<Row[]>('/api/sessions?kind=chat');
  const projects = useData<Row[]>('/api/projects');
  const narrow = useNarrow();
  const [notice, setNotice] = useState<string | null>(null);
  // 한 창 크게 보기는 잠깐의 보기 방식이다. 주소에 넣지 않는다.
  const [max, setMax] = useState<string | null>(null);
  const [focus, setFocus] = useState<{id: string; n: number}>({id: '', n: 0});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [live, setLive] = useState<Record<string, string>>({});
  // 초안 창: 대화를 아직 만들지 않은 새 대화 하나. 화면 상태로만 들고 주소에는 넣지 않는다. 첫 메시지를 보내면 대화가 만들어지고
  // 이 창은 그 대화의 창으로 바뀐다. 창 한 자리를 차지한다. n은 열 때마다 새로 받는 번호(draftPaneOpener, 다시 쓰이지 않는다)다.
  const [openPane] = useState(draftPaneOpener);
  const [draftPane, setDraftPaneState] = useState<{project: string | null; n: number} | null>(() => {
    const seed = peekBoardDraft();
    return seed ? openPane(seed.project) : null;
  });
  const draftRef = useRef(draftPane);
  const setDraftPane = (next: {project: string | null; n: number} | null) => {
    draftRef.current = next;
    setDraftPaneState(next);
  };
  useEffect(() => clearBoardDraft(), []);
  // 보드가 화면에 떠 있는지. 초안 창의 첫 메시지 요청은 보드가 내려간 뒤에 끝날 수 있다(onDraftCreated).
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const area = useRef<HTMLDivElement>(null);

  // 주소는 밖에서 들어오는 값이다. 읽을 수 없는 조각은 버리고, 버렸다는 것을 한 번 알리고, 주소를 고쳐 둔다(기록은 늘리지 않는다).
  useEffect(() => {
    if (spec === null) {
      // 주소 없이 들어오면 이 브라우저에서 마지막으로 본 보드를 연다.
      const last = parseBoard(lastBoard().join(',')).ids;
      if (last.length) replaceRoute(boardPath(last));
      return;
    }
    if (spec !== key) {
      if (dropped > 0) setNotice(`주소에서 열 수 없는 조각 ${dropped}개를 뺐습니다 (대화 번호가 아니거나, 되풀이됐거나, ${BOARD_MAX}개를 넘었습니다).`);
      replaceRoute(boardPath(ids));
    }
    rememberBoard(ids);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec, key]);
  useEffect(() => {
    if (max && !ids.includes(max)) setMax(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, max]);

  // 실시간 글자: 보드 전체가 연결 하나를 쓴다. 글자 아닌 일은 그 대화의 창만 다시 읽게 한다.
  useEffect(() => {
    if (!key) return;
    const es = new EventSource(`/api/board/stream?ids=${encodeURIComponent(key)}`);
    es.onmessage = e => {
      let msg: Row;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      const sid = String(msg.sid ?? '');
      if (msg.ev?.type === 'text') setLive(l => ({...l, [sid]: (l[sid] ?? '') + String(msg.ev.delta ?? '')}));
      else {
        if (msg.ev?.type === 'assistant') setLive(l => (l[sid] ? {...l, [sid]: ''} : l));
        notifySession(sid);
      }
    };
    return () => es.close();
  }, [key]);

  /** 창 목록을 바꾼다(사용자가 한 일). 뒤로 가기로 되돌릴 수 있게 기록에 남긴다. */
  const setBoard = (next: string[]) => {
    rememberBoard(next);
    go(boardPath(next));
  };
  const add = (id: string) => {
    const cur = idsRef.current;
    if (cur.includes(id)) {
      // 이미 올라와 있으면 또 올리지 않고 그 창으로 간다.
      setMax(m => (m && m !== id ? id : m));
      setFocus(f => ({id, n: f.n + 1}));
      return;
    }
    if (cur.length + (draftRef.current ? 1 : 0) >= BOARD_MAX) return setNotice(`창은 ${BOARD_MAX}개까지 올릴 수 있습니다. 하나를 내리고 다시 올려 주세요.`);
    setNotice(null);
    setMax(m => (m ? id : m));
    setFocus(f => ({id, n: f.n + 1}));
    setBoard([...cur, id]);
  };
  const remove = (id: string) => {
    setDrafts(({[id]: _, ...rest}) => rest);
    setLive(({[id]: _, ...rest}) => rest);
    setNotice(null);
    setBoard(idsRef.current.filter(x => x !== id));
  };
  /**
   * 새 대화 초안 창을 올린다(projectId가 null이면 기본 작업 공간). 대화는 아직 만들지 않는다 — 첫 메시지를 보낼 때 한 대화 보기의
   * 초안과 같은 규칙(고르지 않은 칸은 서버 기본값)으로 만든다. 초안 창은 하나만 둔다: 이미 있으면 새 초안으로 갈아 끼운다.
   */
  const openDraft = (projectId: string | null) => {
    const cur = draftRef.current;
    if (!cur && idsRef.current.length >= BOARD_MAX) return setNotice(`창은 ${BOARD_MAX}개까지 올릴 수 있습니다. 하나를 내리고 다시 올려 주세요.`);
    setNotice(null);
    setMax(null);
    setDraftPane(openPane(projectId));
  };
  /**
   * 초안 창 n에서 첫 메시지로 대화가 만들어졌다: 지금 열린 초안이 그 n일 때만 닫고, 대화의 창을 올린다. 요청이 도는 사이 새 초안
   * 창을 열었으면(닫았다 다시 열었거나 다른 프로젝트로 바꿨어도 번호가 다르다) 그 창과 작성 중인 글은 건드리지 않는다.
   */
  const onDraftCreated = (n: number, id: string) => {
    // 보드가 내려간 뒤의 늦은 완료는 지금 화면(다른 주소 · 그곳의 초안)을 건드리지 않는다.
    if (!mounted.current) return;
    setDraftPane(closeFinishedDraftPane(draftRef.current, n));
    sessions.reload();
    add(id);
  };

  // 끌어 놓기: 목록에서 끈 것은 보드 위에서 받고, 파일은 받지 않는다(첨부는 한 대화 보기에서).
  const over = useWindowDrop(
    e => (hasFiles(e.dataTransfer) ? 'files' : hasItem(e.dataTransfer) && area.current?.contains(e.target as Node) ? 'item' : null),
    (kind, e) => {
      if (kind === 'files') return setNotice('보드에서는 파일을 붙일 수 없습니다. 첨부는 한 대화 보기에서 해 주세요 (창 머리의 ‘한 대화 보기로 열기’).');
      const item = readItem(e.dataTransfer);
      if (item?.type === 'session') add(item.id);
      else if (item?.type === 'project') openDraft(item.id);
    },
  );

  const all = sessions.data ?? [];
  // 보드에 띄운 창도 연 대화로 친다(새 답 표시를 지운다).
  useMarkSeen(ids, all, sessions.reload);
  const byId = new Map(all.map(s => [s.id, s]));
  const onBoard = ids.map(id => byId.get(id)).filter(Boolean) as Row[];
  const running = onBoard.filter(s => s.status === 'running').length;
  const waiting = onBoard.filter(s => s.pending_inbox).length;
  const active = all.filter(s => !ids.includes(s.id) && (s.status !== 'idle' || s.pending_inbox));
  const shown = max && ids.includes(max) ? [max] : ids;
  const paneCount = shown.length + (draftPane ? 1 : 0);
  const cols = narrow || paneCount <= 1 ? 1 : paneCount <= 4 ? 2 : 3;

  const toSingle = () => switchView('single', {board: ids, sessions: all});
  // 목록은 한 대화 보기와 같은 것이다. 여기서는 줄을 누르면 보드에 올라간다.
  const lists = (
    <SessionList
      view="board"
      sessions={all}
      projects={projects.data ?? []}
      isLoaded={Boolean(sessions.data)}
      selected={ids}
      onSwitch={to => to === 'single' && toSingle()}
      onNew={() => openDraft(null)}
      onProject={id => openDraft(id)}
      onSession={add}
      onChanged={sessions.reload}
      onDeleted={id => {
        // 지운 대화의 창은 내린다. 뒤로 가면 없는 대화가 열리므로 기록에 새 칸을 남기지 않고 주소를 바꿔 쓴다.
        forgetSession(id);
        setDrafts(({[id]: _, ...rest}) => rest);
        setLive(({[id]: _, ...rest}) => rest);
        const r = afterDelete({view: 'board', open: null, board: idsRef.current}, id);
        if (r.route) {
          rememberBoard(idsRef.current.filter(x => x !== id));
          replaceRoute(r.route);
        }
      }}
    />
  );

  return (
    <>
      <Layout
        height="fill"
        start={
          narrow ? undefined : (
            <LayoutPanel width={300} hasDivider padding={2}>
              {lists}
            </LayoutPanel>
          )
        }
        content={
          <Layout
            height="fill"
            header={
              <LayoutHeader hasDivider padding={3}>
                <VStack gap={2}>
                  <HStack gap={3} vAlign="center" wrap="wrap">
                    <StackItem size="fill">
                      <VStack gap={0.5}>
                        {/* 이 화면의 큰 제목(화면 읽기 도구가 찾는 1단계 — 다른 화면의 PageHead와 같은 단계). 목록의 "대화"는 둘째 단계다. */}
                        <Heading level={1}>대화 보드</Heading>
                        <Text type="supporting" color={over === 'item' ? 'accent' : 'secondary'}>
                          {over === 'item' ? '여기에 놓으면 보드에 올라갑니다' : over === 'files' ? '보드에서는 파일을 받지 않습니다 — 첨부는 한 대화 보기에서' : `창 ${ids.length + (draftPane ? 1 : 0)}/${BOARD_MAX}${draftPane ? ' (초안 1)' : ''} · 실행 중 ${running} · 내 확인을 기다리는 것 ${waiting}`}
                        </Text>
                      </VStack>
                    </StackItem>
                    {max && ids.length > 1 && <Button label="나란히 보기" variant="secondary" onClick={() => setMax(null)} />}
                    {/* 좁은 화면에서는 목록(보기 전환이 든 곳)이 접혀 있으니 돌아가는 길을 머리에도 둔다. */}
                    {narrow && <Button label="한 대화 보기" variant="secondary" onClick={toSingle} />}
                    {ids.length > 0 && <Button label="비우기" variant="ghost" onClick={() => setBoard([])} />}
                    <TranscriptViewMenu />
                  </HStack>
                  {notice && <Banner key={notice} status="warning" title={notice} isDismissable dismissLabel="닫기" onDismiss={() => setNotice(null)} />}
                  {(sessions.error || projects.error) && <Banner status="error" title={sessions.error ?? projects.error ?? ''} />}
                  {/* 한 창을 크게 볼 때 나머지 창은 이름과 상태만 띠로 남는다. 누르면 그 창으로 바꾼다. */}
                  {max && ids.length > 1 && (
                    <HStack gap={1} wrap="wrap" vAlign="center">
                      {ids
                        .filter(id => id !== max)
                        .map(id => {
                          const s = byId.get(id);
                          const st = STATUS[s?.status] ?? STATUS.idle!;
                          return <Token key={id} label={`${s?.title ?? '열 수 없는 대화'} · ${s?.pending_inbox ? '확인 대기' : st.label}`} icon={<StatusDot variant={s?.pending_inbox ? 'warning' : st.dot} label={st.label} isPulsing={s?.status === 'running'} />} onClick={() => setMax(id)} />;
                        })}
                    </HStack>
                  )}
                  {narrow && (
                    <Collapsible defaultIsOpen={ids.length === 0} chevronPosition="start" trigger={<Text type="label">대화 · 프로젝트 목록에서 올리기</Text>}>
                      {lists}
                    </Collapsible>
                  )}
                </VStack>
              </LayoutHeader>
            }
            content={
              <LayoutContent padding={3} ref={area} label="보드">
                {ids.length === 0 && !draftPane ? (
                  <EmptyState
                    title="보드에 올린 대화가 없습니다"
                    description={`목록에서 대화를 누르거나 이리로 끌어다 놓으세요. ${BOARD_MAX}개까지 나란히 놓고, 각 창에서 바로 승인하고 이어서 지시할 수 있습니다.`}
                    actions={
                      <>
                        <Button label="새 대화 올리기" variant="primary" onClick={() => openDraft(null)} />
                        {active.length > 0 && <Button label={`실행 중·확인 대기 대화 ${Math.min(active.length, BOARD_MAX)}개 올리기`} variant="secondary" onClick={() => setBoard(active.slice(0, BOARD_MAX).map(s => s.id))} />}
                      </>
                    }
                  />
                ) : (
                  <Grid columns={cols} gap={3} align="stretch" height="100%" style={{gridAutoRows: 'minmax(min(26rem, 80dvh), 1fr)'}}>
                    {shown.map(id => (
                      <Pane
                        key={id}
                        id={id}
                        live={live[id] ?? ''}
                        draft={drafts[id] ?? ''}
                        onDraft={text => setDrafts(d => ({...d, [id]: text}))}
                        focusTick={focus.id === id ? focus.n : 0}
                        isMaximized={max === id}
                        canMaximize={ids.length > 1}
                        onMaximize={() => setMax(m => (m === id ? null : id))}
                        onRemove={() => remove(id)}
                        onIdle={() => setLive(l => (l[id] ? {...l, [id]: ''} : l))}
                      />
                    ))}
                    {draftPane && <DraftConversation key={draftPane.n} project={draftPane.project} pane={{onCreated: id => onDraftCreated(draftPane.n, id), onClose: () => setDraftPane(null), focusTick: draftPane.n}} />}
                  </Grid>
                )}
              </LayoutContent>
            }
          />
        }
      />
    </>
  );
}
