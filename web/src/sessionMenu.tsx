// 대화 목록 줄의 "더 보기" 메뉴와 그 창들(R18-3 · R18-4): 이름 바꾸기 · 삭제. 한 대화 보기와 대화 보드의 목록이 같이 쓴다.
// 요청이 성공한 뒤에만 화면을 바꾼다(목록은 서버에서 다시 읽는다). 보이는 글 · 판단은 sessionList.ts에 있다.
import {useRef, useState} from 'react';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {DropdownMenu} from '@astryxdesign/core/DropdownMenu';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Layout, LayoutContent, LayoutFooter} from '@astryxdesign/core/Layout';
import {HStack} from '@astryxdesign/core/Stack';
import {TextInput} from '@astryxdesign/core/TextInput';
import {EllipsisHorizontalIcon} from '@heroicons/react/24/outline';
import {api, type Row} from './api';
import {deleteConfirm, renameValue, shownTitle} from './sessionList';

/** 줄 끝의 "더 보기" 단추. 줄 누르기(열기 · 보드에 올리기)로 번지지 않는다. */
export function SessionRowMenu({s, onRename, onDelete}: {s: Row; onRename: () => void; onDelete: () => void}) {
  return (
    <DropdownMenu
      renderTrigger={props => (
        <IconButton
          {...props}
          onClick={e => {
            e.stopPropagation();
            props.onClick(e);
          }}
          label={`${shownTitle(s)} 더 보기`}
          variant="ghost"
          size="sm"
          icon={<Icon icon={EllipsisHorizontalIcon} size="sm" />}
        />
      )}
      items={[
        {id: 'rename', label: '이름 바꾸기', onClick: onRename},
        {id: 'delete', label: '삭제', variant: 'destructive', onClick: onDelete},
      ]}
      alignment="end"
    />
  );
}

/** 이름 바꾸기 창: 지금 제목을 채운 채 연다. Enter · 저장으로 저장, Esc · 취소로 닫는다. 빈 값 · 같은 값이면 요청 없이 닫는다. 실패하면 이유를 보이고 닫지 않는다. */
export function RenameDialog({s, onClose, onDone}: {s: Row; onClose: () => void; onDone: () => void}) {
  const [value, setValue] = useState(shownTitle(s));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (busy) return;
    const v = renameValue(String(s.title ?? ''), value);
    if (v === null) return onClose();
    setBusy(true);
    setError(null);
    try {
      await api('PATCH', `/api/sessions/${encodeURIComponent(s.id)}`, {title: v});
      onDone();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog isOpen onOpenChange={open => !open && onClose()} purpose="form" width={480}>
      <Layout
        header={<DialogHeader title="대화 이름 바꾸기" onOpenChange={onClose} />}
        content={
          <LayoutContent>
            {error && <Banner status="error" title={error} />}
            <TextInput label="대화 이름" value={value} onChange={setValue} onEnter={save} hasAutoFocus />
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="취소" variant="secondary" onClick={onClose} />
              <Button label="저장" variant="primary" isLoading={busy} onClick={save} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

/**
 * 삭제 확인 창. 확인하면 DELETE를 한 번만 보내고(도는 동안 다시 눌러도 보내지 않는다), 성공 응답 뒤에만 onDeleted를 부른다.
 * 실패하면 서버가 준 이유를 onFailed로 넘긴다(목록 · 열린 대화 · 주소는 그대로).
 */
export function DeleteDialog({s, onClose, onDeleted, onFailed}: {s: Row; onClose: () => void; onDeleted: (id: string, r: Row) => void; onFailed: (message: string) => void}) {
  const [busy, setBusy] = useState(false);
  // 같은 차례에 두 번 눌려도 요청은 한 번(상태 반영을 기다리지 않는 표시).
  const sent = useRef(false);
  const c = deleteConfirm({id: s.id, title: s.title, pending_inbox: s.pending_inbox, todos: s.todos});
  const run = async () => {
    if (sent.current) return;
    sent.current = true;
    setBusy(true);
    try {
      const r = await api<Row>('DELETE', `/api/sessions/${encodeURIComponent(s.id)}`);
      onDeleted(s.id, r);
    } catch (e) {
      onFailed((e as Error).message);
    }
    onClose();
  };
  return <AlertDialog isOpen onOpenChange={open => !open && !busy && onClose()} title={c.title} description={c.description} actionLabel="삭제" cancelLabel="취소" onAction={run} isActionLoading={busy} />;
}
