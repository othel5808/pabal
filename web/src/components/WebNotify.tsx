// 웹 화면의 알림(작업 t_s9vbtfyk): 어느 화면에 있든 내 차례가 새로 생기면 화면 한쪽에 잠깐 뜨는 한 줄 · 탭 제목 앞의 수 · (안전한 주소에서 허락했으면, 탭이 뒤에 있을 때) 브라우저 알림.
// 고르는 규칙 · 한 번만 알리기 · 제목 수는 webNotify.ts(순수 함수). 여기서는 읽고 그린다.
// 새로 읽는 길은 없다: 대기 중인 요청 목록(작업 화면의 "내 차례"가 쓰는 /api/inbox?status=pending)을 처음 한 번과 확인 요청 이벤트(inbox.*)가 올 때만 읽는다.
// "끝난 일도"(모두)일 때만, 알릴 이벤트가 오면 그 작업(/api/tasks/:id) · 대화 목록(/api/sessions?kind=chat — 대화 화면이 쓰는 목록)을 한 번 읽어 제목을 얻는다.
import {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Button} from '@astryxdesign/core/Button';
import {HStack, VStack} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {useToast} from '@astryxdesign/core/Toast';
import {api, onLiveEvent, type Row} from '../api';
import {Block, Pick} from '../ui';
import {inboxPath} from '../yolo';
import {
  NoticeTracker, WEB_NOTIFY_KEY, WEB_NOTIFY_LEVELS, allLevelNotice, allLevelTarget, browserNotifyState, focusInbox, parseLevel, readLevel, tabTitle, titleCount, type NotifyPermission, type WebNotice, type WebNotifyLevel,
} from '../webNotify';

// ── 이 브라우저에 저장한 단계 ──

const levelSubs = new Set<() => void>();
let level: WebNotifyLevel = typeof localStorage === 'undefined' ? parseLevel(null) : readLevel(localStorage);

function setLevel(v: WebNotifyLevel): void {
  level = v;
  try {
    localStorage.setItem(WEB_NOTIFY_KEY, v);
  } catch {
    /* 저장하지 못해도 이 화면에서는 바꾼 값으로 쓴다 */
  }
  levelSubs.forEach(f => f());
}

const useLevel = () =>
  useSyncExternalStore(
    f => {
      levelSubs.add(f);
      return () => levelSubs.delete(f);
    },
    () => level,
  );

// ── 브라우저 알림 ──

const hasNotification = () => typeof window !== 'undefined' && 'Notification' in window;
const permissionNow = (): NotifyPermission => (hasNotification() ? (Notification.permission as NotifyPermission) : 'default');
const browserState = () => browserNotifyState({secure: window.isSecureContext, supported: hasNotification(), permission: permissionNow()});

/** 알림을 눌렀을 때: 확인 요청이면 그 카드를 고른 뒤 작업 화면으로 간다(카드가 그리로 내려가 표시한다). */
export function openNotice(n: WebNotice): void {
  if (n.inboxId) focusInbox(n.inboxId);
  window.location.hash = n.href;
}

function showBrowserNotice(n: WebNotice): void {
  if (!browserState().usable) return;
  try {
    const shown = new Notification(n.title, {body: n.from || 'Iris', tag: n.key});
    shown.onclick = () => {
      window.focus();
      openNotice(n);
      shown.close();
    };
  } catch {
    /* 일부 브라우저(모바일)는 페이지에서 바로 만들지 못한다 — 화면 안 알림이 있다 */
  }
}

function NoticeBody({n}: {n: WebNotice}) {
  return (
    <VStack gap={0.5}>
      <Text weight="semibold" maxLines={2} wordBreak="break-word">
        {n.title}
      </Text>
      {n.from && (
        <Text type="supporting" color="secondary" maxLines={1}>
          {n.from}
        </Text>
      )}
    </VStack>
  );
}

/**
 * App 맨 위에서 한 번 부른다. summary는 /api/state의 summary(이미 이벤트마다 다시 읽는 것) — 탭 제목 수를 여기서 읽는다.
 */
export function useWebNotify(summary: Row | undefined, enabled = true): void {
  const lvl = useLevel();
  const levelRef = useRef(lvl);
  levelRef.current = lvl;
  const showToast = useToast();
  const tracker = useRef(new NoticeTracker());

  // 탭 제목 앞의 수: 내가 정할 것만. 0이면 없앤다.
  const count = titleCount(summary);
  useEffect(() => {
    document.title = tabTitle(document.title, count);
  }, [count]);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let seq = 0;
    let soon: ReturnType<typeof setTimeout> | null = null;
    const announce = (n: WebNotice) => {
      if (levelRef.current === 'off') return;
      showToast({
        body: <NoticeBody n={n} />,
        uniqueID: n.key,
        collisionBehavior: 'ignore',
        autoHideDuration: 8000,
        endContent: <Button size="sm" variant="ghost" label="보기" clickAction={() => openNotice(n)} />,
      });
      if (document.hidden) showBrowserNotice(n);
    };
    const load = () => {
      const mine = ++seq;
      api<Row[]>('GET', inboxPath('pending')).then(
        items => {
          if (!alive || mine !== seq) return;
          tracker.current.take(items, levelRef.current).forEach(announce);
        },
        () => {
          /* 읽지 못하면 다음 이벤트에서 다시 읽는다(첫 읽기가 실패했으면 그다음 읽은 것을 기준으로 삼는다) */
        },
      );
    };
    load();
    const off = onLiveEvent(ev => {
      const type = String(ev.type ?? '');
      if (/^inbox\./.test(type)) {
        // 화면을 연 뒤에 생겼다고 안 요청: 첫 읽기가 끝나기 전에 생겨 그 결과에 들어 있어도 새 요청으로 알린다.
        if (type === 'inbox.added' && ev.data?.inbox_id) tracker.current.noteAdded(String(ev.data.inbox_id));
        // 몰려 오는 이벤트는 한 번 읽기로 모은다.
        if (soon) return;
        soon = setTimeout(() => {
          soon = null;
          load();
        }, 250);
        return;
      }
      const target = allLevelTarget(ev, levelRef.current);
      if (!target || !tracker.current.once(target.key)) return;
      const path = target.kind === 'task' ? `/api/tasks/${encodeURIComponent(target.id)}` : '/api/sessions?kind=chat&limit=50';
      api<Row | Row[]>('GET', path).then(
        d => {
          if (!alive) return;
          const row = Array.isArray(d) ? d.find(r => r.id === target.id) : d;
          const n = allLevelNotice(ev, target, row);
          if (n) announce(n);
        },
        () => {},
      );
    });
    return () => {
      alive = false;
      off();
      if (soon) clearTimeout(soon);
    };
  }, [showToast, enabled]);
}

/** 웹 설정(톱니 → 시스템)의 알림 칸: 단계 고르기, 브라우저 알림 허락 단추와 지금 상태, 시험 알림 단추. 이 브라우저에만 저장한다. */
export function WebNotifySettings() {
  const lvl = useLevel();
  const showToast = useToast();
  const [state, setState] = useState(browserState);
  const permLabel = {granted: '허락됨', denied: '막힘', default: '아직 묻지 않음'}[state.permission];
  const test: WebNotice = {key: `test:${Date.now()}`, title: '시험 알림 — 내 차례가 생기면 이렇게 뜹니다', from: '이 브라우저', href: '#/tasks'};
  return (
    <Block title="웹 화면의 알림 (이 브라우저)" hint="웹으로 접속해 있는 동안 내 차례가 새로 생기면 화면 한쪽에 한 줄을 띄우고, 탭 제목 앞에 내가 정할 것의 수를 붙입니다. 이 브라우저에만 저장되며 위의 “이 컴퓨터의 알림”과는 따로입니다. 탭을 닫으면 오지 않습니다.">
      <VStack gap={3}>
        <Pick label="알릴 것" options={WEB_NOTIFY_LEVELS} value={lvl} onChange={v => setLevel(parseLevel(v))} />
        <VStack gap={1}>
          <HStack gap={2} vAlign="center" wrap="wrap">
            <Text>브라우저 알림</Text>
            <Badge variant={state.usable ? 'success' : state.permission === 'denied' || state.reason ? 'warning' : 'neutral'} label={state.reason && state.permission !== 'denied' ? '쓸 수 없음' : permLabel} />
            {!state.reason && state.permission === 'default' && (
              <Button
                size="sm"
                variant="secondary"
                label="브라우저 알림 허락"
                clickAction={async () => {
                  await Notification.requestPermission();
                  setState(browserState());
                }}
              />
            )}
          </HStack>
          <Text type="supporting" color="secondary">
            {state.reason ?? '허락하면 이 탭이 뒤에 있을 때 브라우저 알림도 띄웁니다(누르면 그 요청으로).'}
          </Text>
        </VStack>
        <HStack>
          <Button
            size="sm"
            variant="secondary"
            label="시험 알림"
            clickAction={() => {
              showToast({body: <NoticeBody n={test} />, autoHideDuration: 8000});
              const s = browserState();
              setState(s);
              if (s.usable) showBrowserNotice(test);
            }}
          />
        </HStack>
      </VStack>
    </Block>
  );
}
