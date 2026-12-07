// 대화 화면 오른쪽의 파일 칸(대화 파일 탐색기 3단계). 읽기 전용.
// 위에서부터: 제목 줄 → "어디" → 경로 · git 한 줄 → 경로로 찾기 → (git이면) 상태 필터 → 트리 → 잘림 알림 → (git이면) 변경 묶음 → "읽기 전용".
// 폴더는 펼칠 때 한 폴더씩 읽는다(서버가 한 폴더씩 준다). 순수 로직은 ../filePanel.ts에 있다.
// 파일을 누르면 고른 파일(뿌리 · 경로 · 내용/변경)을 onPick으로 알린다 — 보기 칸은 FileView.tsx(대화 화면이 끼운다).
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Collapsible} from '@astryxdesign/core/Collapsible';
import {Divider} from '@astryxdesign/core/Divider';
import {Heading} from '@astryxdesign/core/Heading';
import {Icon} from '@astryxdesign/core/Icon';
import {IconButton} from '@astryxdesign/core/IconButton';
import {List, ListItem} from '@astryxdesign/core/List';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {Selector} from '@astryxdesign/core/Selector';
import {Spinner} from '@astryxdesign/core/Spinner';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {TreeList, type TreeListItemData} from '@astryxdesign/core/TreeList';
import {ArrowPathIcon, DocumentIcon, FolderIcon, LinkIcon, XMarkIcon} from '@heroicons/react/24/outline';
import {fileList, fileRoots, type DirListing, type FileRootsResponse} from '../api';
import {FILE_FILTERS, STATUS_INFO, buildTree, countHits, createFolderWatch, createRootsRequests, filterTree, findTargets, gitHeadText, whereFor, whereOptions, type FileFilter, type Listings, type PanelNode, type PickedFile} from '../filePanel';

export interface FilePanelProps {
  /** 이 대화. 바뀌면 "어디"가 그 대화의 폴더로 돌아간다. */
  sessionId: string;
  /** 이 대화의 프로젝트(없으면 null). 바뀌면(/project) 따라간다. */
  projectId: string | null;
  /** 바뀔 때마다 다시 읽는다(대화의 턴이 끝났을 때). */
  reloadKey: number;
  onClose: () => void;
  picked: PickedFile | null;
  onPick: (f: PickedFile) => void;
}

/** 펼친 폴더의 자리 표시 — 그려지면(누가 펼쳤든) 그 폴더를 읽는다. TreeList는 펼침을 안에서 들고 알려 주지 않는다. */
function LoadOnShow({onShow, error}: {onShow: () => void; error: string | null}) {
  useEffect(() => {
    if (!error) onShow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (error) {
    return (
      <Text type="supporting" color="secondary" maxLines={2}>
        읽지 못했습니다: {error}
      </Text>
    );
  }
  return (
    <HStack gap={1} vAlign="center">
      <Spinner size="sm" />
      <Text type="supporting" color="secondary">
        읽는 중
      </Text>
    </HStack>
  );
}

function StatusMark({node}: {node: PanelNode}) {
  const info = node.git ? STATUS_INFO[node.git] : null;
  return (
    <HStack gap={1} vAlign="center">
      {node.changed > 0 && (
        <Text type="supporting" color="secondary" hasTabularNumbers>
          {node.changed}
        </Text>
      )}
      {/* 폴더는 통째로 미추적 · 무시일 때만 표시(바뀐 것은 수로 보인다) */}
      {info && (node.children === undefined || node.git === 'ignored' || node.git === 'untracked') && <Badge variant={info.variant} label={info.short} />}
    </HStack>
  );
}

export function FilePanel({sessionId, projectId, reloadKey, onClose, picked, onPick}: FilePanelProps) {
  const [roots, setRoots] = useState<FileRootsResponse | null>(null);
  const [where, setWhere] = useState<string | null>(null);
  const [listings, setListings] = useState<Listings>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [rootError, setRootError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FileFilter>('all');
  // 늦게 온 응답(다른 "어디" · 이전 새로고침)은 버린다.
  const gen = useRef(0);
  const listingsRef = useRef<Listings>({});
  listingsRef.current = listings;
  const whereRef = useRef<string | null>(null);
  whereRef.current = where;
  // 뿌리 목록 요청: 대화가 바뀌는 사이 앞 대화의 응답이 늦게 오면 버린다(지금 대화의 폴더를 덮지 않게).
  // 적용되지 않은 초기화는 뒤에 겹친 새로고침이 이어받는다.
  const rootsReq = useRef(createRootsRequests());
  // 찾는 동안 저절로 읽은 폴더 — 다시 읽기 때 다시 읽지 않고 버린다(찾기가 이어지면 다시 읽는다).
  const crawled = useRef(new Set<string>());
  const [finding, setFinding] = useState(false);

  /** 한 뿌리를 처음부터(또는 읽어 둔 폴더들을 다시) 읽는다. */
  const readRoot = useCallback(async (root: string, paths: string[]) => {
    const g = ++gen.current;
    crawled.current = new Set();
    setLoading(true);
    const want = ['', ...paths.filter(p => p !== '')];
    const got = await Promise.all(want.map(p => fileList(root, p).then(l => [p, l, null] as const, (e: Error) => [p, null, e.message] as const)));
    if (g !== gen.current) return;
    const next: Listings = {};
    const errs: Record<string, string> = {};
    for (const [p, l, err] of got) {
      if (l) next[p] = l;
      else if (p === '') errs[''] = err ?? '읽지 못했습니다';
      // 펼쳐 둔 폴더가 사라졌으면 말없이 뺀다(다시 펼치면 읽는다).
    }
    setListings(next);
    setErrors(errs);
    setRootError(errs[''] ?? null);
    setLoading(false);
  }, []);

  /** 뿌리 목록을 읽고 "어디"를 정한 뒤 그 뿌리를 읽는다. reset이면 그 대화의 폴더로 돌아간다. */
  const refresh = useCallback(
    async (reset: boolean) => {
      const ticket = rootsReq.current.begin(reset);
      let resp: FileRootsResponse;
      try {
        resp = await fileRoots(sessionId);
      } catch (e) {
        if (rootsReq.current.isCurrent(ticket)) setRootError((e as Error).message);
        return;
      }
      if (!rootsReq.current.isCurrent(ticket)) return;
      rootsReq.current.done(ticket);
      setRoots(resp);
      const next = whereFor(ticket.reset ? null : whereRef.current, resp, {reset: ticket.reset});
      const same = next === whereRef.current;
      if (!same) {
        setListings({});
        setErrors({});
        setQuery('');
        setFilter('all');
      }
      setWhere(next);
      void readRoot(next, same ? Object.keys(listingsRef.current).filter(p => !crawled.current.has(p)) : []);
    },
    [sessionId, readRoot],
  );

  // 칸을 열 때 · 대화가 바뀔 때 · 대화의 프로젝트가 바뀔 때: 그 대화의 폴더로.
  // 좁은 화면에서 숨겼다가 다시 보일 때(effect가 다시 돈다)는 바뀐 것이 없으니 고른 곳 · 펼친 폴더 · 찾기를 그대로 둔다.
  const watch = useRef(createFolderWatch());
  useEffect(() => {
    if (watch.current.changed(sessionId, projectId)) void refresh(true);
  }, [refresh, sessionId, projectId]);
  // 대화의 턴이 끝났을 때: 고른 곳은 그대로 두고 다시 읽는다.
  useEffect(() => {
    if (watch.current.reloaded(reloadKey)) void refresh(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  const choose = (id: string) => {
    if (id === where) return;
    // 고른 뒤에 도착한 (그 전에 시작한) 뿌리 목록 응답이 고른 것을 되돌리지 않게.
    rootsReq.current.cancel();
    gen.current++;
    setWhere(id);
    setListings({});
    setErrors({});
    setQuery('');
    setFilter('all');
    void readRoot(id, []);
  };

  const loadDir = useCallback((path: string) => {
    const root = whereRef.current;
    if (!root || listingsRef.current[path]) return;
    const g = gen.current;
    fileList(root, path).then(
      (l: DirListing) => {
        if (g !== gen.current || whereRef.current !== root) return;
        setListings(cur => ({...cur, [path]: l}));
      },
      (e: Error) => {
        if (g !== gen.current || whereRef.current !== root) return;
        setErrors(cur => ({...cur, [path]: e.message}));
      },
    );
  }, []);

  const top = listings[''] ?? null;
  const git = top?.git ?? null;
  const session = roots?.session ?? null;
  const tree = useMemo(() => buildTree(listings, {expandTo: session && session.root_id === where ? session.rel : ''}), [listings, session, where]);
  const shown = useMemo(() => filterTree(tree, {query, filter, git}), [tree, query, filter, git]);
  const filtering = query.trim() !== '' || (git !== null && filter !== 'all');
  // "바뀜 · 미추적"은 변경 목록 안에서 찾으니 폴더를 읽을 일이 없다.
  const searching = query.trim() !== '' && !(git !== null && (filter === 'changed' || filter === 'untracked'));
  const hits = useMemo(() => (searching ? countHits(shown, query) : 0), [searching, shown, query]);
  const unreadLeft = useMemo(() => {
    const has = (ns: PanelNode[]): boolean => ns.some(n => n.children === null || (n.children ? has(n.children) : false));
    return searching && has(shown);
  }, [searching, shown]);

  // 경로로 찾는 동안 안 읽은 폴더를 차례로 읽는다(큰 폴더 · 상한 밖은 펼치면 읽는다). 한 번에 4개씩.
  useEffect(() => {
    const root = where;
    if (!searching || !root || !top) return;
    const g = gen.current;
    let stop = false;
    setFinding(true);
    void (async () => {
      let local: Listings = {...listingsRef.current};
      const failed = new Set<string>(Object.keys(errors));
      for (;;) {
        const next = findTargets(local, {failed}).slice(0, 4);
        if (next.length === 0) break;
        const got = await Promise.all(next.map(p => fileList(root, p).then(l => [p, l] as const, () => [p, null] as const)));
        if (stop || g !== gen.current || whereRef.current !== root) return;
        const add: Listings = {};
        for (const [p, l] of got) {
          if (l) {
            add[p] = l;
            crawled.current.add(p);
          } else failed.add(p); // 펼치면 다시 읽고 그때 까닭을 보인다
        }
        local = {...local, ...add};
        setListings(cur => ({...add, ...cur}));
      }
      if (!stop) setFinding(false);
    })();
    return () => {
      stop = true;
      setFinding(false);
    };
    // 폴더를 하나 읽을 때마다 다시 돌지 않게 listings · errors는 넣지 않는다(뿌리를 다시 읽으면 top이 바뀌어 다시 돈다).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searching, where, top]);

  const toItems = (nodes: PanelNode[]): TreeListItemData[] =>
    nodes.map(n => {
      const isDir = n.children !== undefined;
      const outside = n.kind === 'link_outside' || n.kind === 'link_broken';
      const item: TreeListItemData = {
        id: n.path,
        label: n.name,
        startContent: <Icon icon={outside || n.link ? LinkIcon : isDir ? FolderIcon : DocumentIcon} size="sm" color="secondary" />,
        endContent: <StatusMark node={n} />,
        isExpanded: n.expanded,
      };
      if (n.kind === 'link_outside') item.description = '뿌리 밖 링크 — 따라가지 않습니다';
      else if (n.kind === 'link_broken') item.description = '끊긴 링크';
      else if (n.project) item.description = `프로젝트 — ${n.project}`;
      else if (n.heavy) item.description = '큰 폴더 — 펼치면 읽습니다';
      if (n.children !== undefined) {
        const sub = listings[n.path];
        if (n.children === null) {
          item.children = [{id: `${n.path}\0wait`, label: <LoadOnShow key={errors[n.path] ?? 'wait'} error={errors[n.path] ?? null} onShow={() => loadDir(n.path)} />}];
        } else if (n.children.length === 0) {
          item.children = [{id: `${n.path}\0empty`, label: <Text type="supporting" color="secondary">비어 있음</Text>}];
        } else {
          item.children = toItems(n.children);
          if (!filtering && sub?.truncated) item.children.push({id: `${n.path}\0cut`, label: <Text type="supporting" color="secondary">{`앞 ${sub.entries.length}개만 보입니다 (모두 ${sub.total}개)`}</Text>});
        }
      } else if (!outside && where) {
        const root = where;
        item.onClick = () => onPick({root, path: n.path, view: 'content'});
        item.isSelected = picked?.root === where && picked.path === n.path;
      }
      return item;
    });

  const options = roots ? whereOptions(roots) : [];
  const rootInfo = roots?.roots.find(r => r.id === where) ?? null;
  const changes = git?.changes ?? [];

  return (
    <VStack gap={2}>
      <HStack gap={1} vAlign="center">
        <StackItem size="fill">
          <Heading level={3}>파일</Heading>
        </StackItem>
        {loading && <Spinner size="sm" />}
        <IconButton label="새로고침" tooltip="다시 읽기" variant="ghost" size="sm" icon={<Icon icon={ArrowPathIcon} size="sm" />} onClick={() => void refresh(false)} />
        <IconButton label="파일 칸 닫기" tooltip="닫기" variant="ghost" size="sm" icon={<Icon icon={XMarkIcon} size="sm" />} onClick={onClose} />
      </HStack>
      {roots && where && (
        <Selector
          label="어디"
          isLabelHidden
          size="sm"
          options={options.map(o => ({value: o.value, label: o.label, disabled: o.disabled, ...(o.description ? {description: o.description} : {})}))}
          value={where}
          onChange={v => v && choose(v)}
        />
      )}
      {rootInfo && (
        <VStack gap={0.5}>
          <Text type="code" color="secondary" maxLines={1} hasTruncateTooltip>
            {rootInfo.path ?? rootInfo.name}
          </Text>
          {top && (
            <Text type="supporting" color="secondary" maxLines={1} hasTruncateTooltip>
              {gitHeadText(git)}
            </Text>
          )}
        </VStack>
      )}
      {rootError && <Banner status="error" title={rootError} />}
      {top && (
        <>
          <TextInput type="search" label="경로로 찾기" placeholder="경로로 찾기" isLabelHidden size="sm" value={query} onChange={setQuery} hasClear />
          {git && (
            <SegmentedControl label="상태" size="sm" layout="fill" value={filter} onChange={v => setFilter(v as FileFilter)}>
              {FILE_FILTERS.map(f => (
                <SegmentedControlItem key={f.value} value={f.value} label={f.label} />
              ))}
            </SegmentedControl>
          )}
          {query.trim() !== '' && (
            <HStack gap={1} vAlign="center">
              {finding && <Spinner size="sm" />}
              <Text type="supporting" color="secondary">
                {!searching
                  ? '변경 목록 안에서 찾습니다.'
                  : finding
                    ? '폴더를 읽으며 찾는 중입니다.'
                    : unreadLeft
                      ? '큰 폴더(node_modules 등) · 읽지 못한 폴더는 접힌 채 남습니다 — 펼치면 그 안에서도 찾습니다.'
                      : '모든 폴더에서 찾았습니다.'}
              </Text>
            </HStack>
          )}
          {searching && !finding && hits === 0 && shown.length > 0 && (
            <Text type="supporting" color="secondary">
              읽은 폴더에서는 맞는 파일이 없습니다.
            </Text>
          )}
          {shown.length > 0 ? (
            <TreeList key={`${where}|${query}|${filter}`} aria-label="파일 트리" density="compact" variant="noGuides" items={toItems(shown)} />
          ) : (
            <Text type="supporting" color="secondary">
              {filtering ? '맞는 파일이 없습니다.' : '빈 폴더입니다.'}
            </Text>
          )}
          {top.truncated && !filtering && <Banner status="warning" title={`파일이 많아 앞 ${top.entries.length}개만 보입니다 (모두 ${top.total}개).`} />}
          {git && (
            <>
              <Divider />
              <Collapsible
                defaultIsOpen={false}
                chevronPosition="start"
                trigger={
                  <Text type="label">
                    변경 {changes.length}
                    {git.changes_truncated ? '+' : ''}
                  </Text>
                }>
                {changes.length === 0 ? (
                  <Text type="supporting" color="secondary">
                    커밋하지 않은 변경이 없습니다.
                  </Text>
                ) : (
                  <List density="compact">
                    {changes.map(c => (
                      <ListItem
                        key={c.path}
                        label={
                          <Text type="code" maxLines={1} hasTruncateTooltip>
                            {c.path}
                          </Text>
                        }
                        startContent={<Badge variant={STATUS_INFO[c.status].variant} label={STATUS_INFO[c.status].short} />}
                        endContent={
                          <Text type="supporting" color="secondary" hasTabularNumbers textWrap="nowrap">
                            {c.add === null && c.del === null ? '바이너리' : `+${c.add ?? '?'} −${c.del ?? '?'}`}
                          </Text>
                        }
                        isSelected={picked?.root === where && picked.path === c.path && picked.view === 'diff'}
                        onClick={() => where && onPick({root: where, path: c.path, view: 'diff'})}
                      />
                    ))}
                  </List>
                )}
                {git.changes_truncated && (
                  <Text type="supporting" color="secondary">
                    변경이 많아 앞부분만 보입니다.
                  </Text>
                )}
              </Collapsible>
            </>
          )}
        </>
      )}
      <Divider />
      <Text type="supporting" color="secondary">
        읽기 전용 — 이 칸에서는 파일을 고치지 않습니다.
      </Text>
    </VStack>
  );
}

export default FilePanel;
