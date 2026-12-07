// 파일 탭의 "내용" 찾기(대화 파일 탐색기 5 · 2단계). 서버(GET /api/files/search)가 뿌리 안 파일의 글에서 찾는다 — 글 그대로, 대소문자 가리지 않음.
// 찾기 상태(useContentSearch)는 파일 칸(FilePanel)이 들고 있어 탭을 바꾸거나 좁은 화면에서 보기에 다녀와도 결과가 남는다.
// 결과는 파일마다 묶어 경로와 맞은 줄(줄 번호 · 맞은 곳 강조)을 보이고, 누르면 보기 칸에 그 파일을 그 줄로 연다. 순수 로직은 ../sidePanel.ts.
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Banner} from '@astryxdesign/core/Banner';
import {List, ListItem} from '@astryxdesign/core/List';
import {Spinner} from '@astryxdesign/core/Spinner';
import {HStack, VStack} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {fileSearch, type FileSearch} from '../api';
import {createLatest, type PickedFile} from '../filePanel';
import {CONTENT_MIN_CHARS, contentReady, groupSearch, searchNote, type HitPart} from '../sidePanel';

/** 글자를 칠 때마다 서버에 묻지 않게 잠깐 멈춘 뒤 찾는다. */
const TYPE_PAUSE_MS = 300;

export interface ContentSearchState {
  result: FileSearch | null;
  error: string | null;
  busy: boolean;
}

/**
 * 내용 찾기. active가 아니거나 찾는 말이 짧으면 찾지 않는다. root · q · reloadKey가 바뀌면 다시 찾는다.
 * 늦게 온 응답(앞 찾는 말 · 다른 뿌리)은 버린다.
 */
export function useContentSearch(root: string | null, q: string, active: boolean, reloadKey: string): ContentSearchState {
  const [state, setState] = useState<ContentSearchState>({result: null, error: null, busy: false});
  const req = useRef(createLatest());
  const ready = active && root !== null && contentReady(q);
  useEffect(() => {
    if (!ready || !root) {
      req.current.cancel();
      setState({result: null, error: null, busy: false});
      return;
    }
    const t = req.current.begin();
    setState(s => ({...s, busy: true, error: null}));
    const timer = setTimeout(() => {
      fileSearch(root, '', q).then(
        r => req.current.isCurrent(t) && setState({result: r, error: null, busy: false}),
        (e: Error) => req.current.isCurrent(t) && setState({result: null, error: e.message, busy: false}),
      );
    }, TYPE_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [ready, root, q, reloadKey]);
  return state;
}

function HitLine({parts, cutBefore, cutAfter}: {parts: HitPart[]; cutBefore: boolean; cutAfter: boolean}) {
  return (
    <Text type="code" color="secondary" maxLines={2}>
      {cutBefore && '…'}
      {parts.map((p, i) =>
        p.hit ? (
          <Text key={i} type="code" color="accent" weight="bold">
            {p.text}
          </Text>
        ) : (
          <React.Fragment key={i}>{p.text}</React.Fragment>
        ),
      )}
      {cutAfter && '…'}
    </Text>
  );
}

export interface ContentResultsProps {
  root: string;
  q: string;
  state: ContentSearchState;
  picked: PickedFile | null;
  onPick: (f: PickedFile) => void;
}

export function ContentResults({root, q, state, picked, onPick}: ContentResultsProps) {
  const groups = useMemo(() => (state.result ? groupSearch(state.result) : []), [state.result]);
  if (q.trim() === '') {
    return (
      <Text type="supporting" color="secondary">
        파일 안의 글에서 찾습니다(글 그대로 · 대소문자 가리지 않음). git 저장소면 무시된 파일은 빼고 찾습니다.
      </Text>
    );
  }
  if (!contentReady(q)) {
    return (
      <Text type="supporting" color="secondary">
        {CONTENT_MIN_CHARS}글자 이상 넣으면 찾습니다.
      </Text>
    );
  }
  if (state.error) return <Banner status="error" title={state.error} />;
  const r = state.result;
  return (
    <VStack gap={2}>
      <HStack gap={1} vAlign="center">
        {state.busy && <Spinner size="sm" />}
        <Text type="supporting" color="secondary">
          {r ? searchNote(r) : '찾는 중'}
        </Text>
      </HStack>
      {r?.truncated && <Banner status="warning" title="앞부분만 보입니다." description="찾는 말을 더 길게 하면 좁혀집니다." />}
      {groups.length > 0 && (
        <List density="compact" aria-label="내용 찾기 결과">
          {groups.flatMap(g => [
            <ListItem
              key={g.path}
              label={
                <Text type="label" maxLines={1} hasTruncateTooltip>
                  {g.path}
                </Text>
              }
              endContent={
                <Text type="supporting" color="secondary" hasTabularNumbers>
                  {g.hits.length}
                </Text>
              }
              isSelected={picked?.root === root && picked.path === g.path && picked.view === 'content' && picked.line === undefined}
              onClick={() => onPick({root, path: g.path, view: 'content'})}
            />,
            ...g.hits.map(h => (
              <ListItem
                key={`${g.path}\0${h.line}`}
                startContent={
                  <Text type="code" color="secondary" hasTabularNumbers textWrap="nowrap">
                    {h.line}
                  </Text>
                }
                label={<HitLine parts={h.parts} cutBefore={h.cutBefore} cutAfter={h.cutAfter} />}
                isSelected={picked?.root === root && picked.path === g.path && picked.line === h.line}
                onClick={() => onPick({root, path: g.path, view: 'content', line: h.line})}
              />
            )),
          ])}
        </List>
      )}
    </VStack>
  );
}
