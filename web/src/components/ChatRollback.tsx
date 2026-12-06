// 대화의 되돌리기 대화상자(작업 t_909pqma9, 4/4 웹): /rollback 목록 · /rollback <번호> [파일]의 확인 · /undo의 확인.
// 글은 ../chatRollback.ts가 만들고, 여기는 화면만. 서버 API: GET /api/sessions/:id/checkpoints[/:n] · POST …/checkpoints/:n/restore · GET · POST …/undo.
// 쓰기(복원 · undo)는 미리 보기에서 보인 대상(check · message_id)을 함께 보내, 그 사이 바뀌었으면 서버가 409 stale로 멈춘다.
import {useState} from 'react';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {Layout, LayoutContent, LayoutFooter} from '@astryxdesign/core/Layout';
import {List, ListItem} from '@astryxdesign/core/List';
import {HStack, VStack} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {ApiError, api, useData, type Row} from '../api';
import {Time} from '../ui';
import {RESTORE_STALE_TEXT, checkpointRow, restorePreviewView, restoreResultText, rollbackListText, undoConfirmText, undoResultText, type CheckpointList, type RestorePreview, type UndoPreview} from '../chatRollback';

/** /rollback(번호 없음): 스냅숏 목록. 고르면 그 번호의 확인 대화상자를 연다(onPick). turns: 대화의 요청들(어느 요청 앞인지 요청 글로 보인다). */
export function RollbackListDialog({sid, turns, onPick, onClose}: {sid: string; turns: Row[]; onPick: (n: number) => void; onClose: () => void}) {
  const list = useData<CheckpointList>(`/api/sessions/${sid}/checkpoints`);
  const inputs = new Map<string, string>(turns.map(t => [String(t.id), String(t.input ?? '')]));
  // 최근 것이 위.
  const rows = (list.data?.items ?? []).map(cp => checkpointRow(cp, inputs)).reverse();
  return (
    <Dialog isOpen onOpenChange={open => !open && onClose()} purpose="info">
      <Layout
        header={<DialogHeader title="되돌리기 스냅숏" subtitle={list.data ? rollbackListText(list.data) : list.error ? undefined : '읽는 중…'} onOpenChange={onClose} />}
        content={
          <LayoutContent>
            <VStack gap={3}>
              {list.error && <Banner status="error" title={`스냅숏 목록을 읽지 못했습니다(${list.error})`} />}
              {rows.length > 0 && (
                <List>
                  {rows.map(r => (
                    <ListItem
                      key={r.n}
                      label={r.title}
                      description={
                        <HStack gap={1} vAlign="center" wrap="wrap">
                          <Time ms={r.ts} />
                          <Text type="supporting" color="secondary">
                            {`· ${r.detail}`}
                          </Text>
                        </HStack>
                      }
                      endContent={r.isRestore ? <Badge variant="neutral" label="되돌리기 직전" /> : undefined}
                      onClick={() => onPick(r.n)}
                    />
                  ))}
                </List>
              )}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              {list.error && <Button label="다시 읽기" variant="secondary" onClick={list.reload} />}
              <Button label="닫기" variant="secondary" onClick={onClose} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

/**
 * /rollback <번호> [파일]: 바뀔 파일(손으로 고친 것 표시)을 모두 보이고, 확인하면 그 대상으로 되돌린다.
 * 확인을 기다리는 사이 작업 폴더가 바뀌면(409 stale) 되돌리지 않고 새 미리 보기로 다시 묻는다. 바뀔 것이 없으면 되돌리기 단추가 없다.
 */
export function RestoreDialog({sid, n, file, onDone, onClose}: {sid: string; n: number; file: string | null; onDone: (text: string) => void; onClose: () => void}) {
  const pv = useData<RestorePreview>(`/api/sessions/${sid}/checkpoints/${n}${file ? `?file=${encodeURIComponent(file)}` : ''}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const view = pv.data ? restorePreviewView(pv.data) : null;
  const restore = async () => {
    if (!pv.data) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{undo: number; files: unknown[]}>('POST', `/api/sessions/${sid}/checkpoints/${n}/restore`, {file, check: pv.data.check});
      onDone(restoreResultText(n, file, r));
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'stale') {
        setError(RESTORE_STALE_TEXT);
        pv.reload();
      } else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog isOpen onOpenChange={open => !open && !busy && onClose()} purpose="form">
      <Layout
        header={<DialogHeader title={view?.title ?? `스냅숏 #${n}`} subtitle={view?.description ?? (pv.error ? undefined : '바뀔 파일을 보는 중…')} onOpenChange={() => !busy && onClose()} />}
        content={
          <LayoutContent>
            <VStack gap={3}>
              {error && <Banner status="warning" title={error} />}
              {pv.error && !pv.data && <Banner status="error" title={pv.error} />}
              {view && view.rows.length > 0 && (
                <List>
                  {view.rows.map(r => (
                    <ListItem key={r.path} label={r.path} description={r.action} endContent={r.hand ? <Badge variant="warning" label="손으로 고침" /> : undefined} />
                  ))}
                </List>
              )}
              {view?.notes.map(note => (
                <Text key={note} type="supporting" color="secondary" display="block" wordBreak="break-word">
                  {note}
                </Text>
              ))}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label={view && !view.empty ? '취소' : '닫기'} variant="secondary" isDisabled={busy} onClick={onClose} />
              {view && !view.empty && <Button label="되돌리기" variant="primary" isLoading={busy || !pv.data} onClick={restore} />}
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

/** /undo: 무엇이 빠지는지와 "파일은 되돌리지 않는다 — /rollback"을 보이고 확인 뒤 뺀다. 뺄 것이 없으면(409) 그 까닭만 보인다. */
export function UndoDialog({sid, onDone, onError, onClose}: {sid: string; onDone: (text: string) => void; onError: (text: string) => void; onClose: () => void}) {
  const pv = useData<UndoPreview>(`/api/sessions/${sid}/undo`);
  const [busy, setBusy] = useState(false);
  const description = pv.data ? undoConfirmText(pv.data) : pv.error ? pv.error : '뺄 주고받기를 보는 중…';
  return (
    <AlertDialog
      isOpen
      onOpenChange={open => !open && !busy && onClose()}
      title="마지막 주고받기를 대화 기록에서 뺄까요?"
      description={description}
      actionLabel={pv.data ? '빼기' : '닫기'}
      actionVariant={pv.data ? 'destructive' : 'secondary'}
      cancelLabel="취소"
      isActionLoading={busy || (!pv.data && !pv.error)}
      onAction={async () => {
        if (!pv.data) return onClose();
        setBusy(true);
        try {
          const r = await api<{removed: number}>('POST', `/api/sessions/${sid}/undo`, {message_id: pv.data.message_id, messages: pv.data.messages});
          onDone(undoResultText(r));
        } catch (e) {
          onError((e as Error).message);
        } finally {
          setBusy(false);
          onClose();
        }
      }}
    />
  );
}
