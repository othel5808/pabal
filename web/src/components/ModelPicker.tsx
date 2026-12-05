// 공용 모델 선택 창: 쓸 수 있는 모델을 보여 주고 고르게 한다. 프로필 추가 · 고치기, 대화 설정 줄, 확인 요청의 작업자 모델 칸이 같이 쓴다.
// 목록은 GET /api/models(실행기 · 계정별)에서 받는다. 목록은 돕기만 한다 — 받는 중 · 실패해도, 목록에 없는 이름도 "직접 적기"로 넣는다.
// 계산(조회 주소 · 목록 줄 · 검색 · 알림 한 줄)은 ../modelPicker.ts, 여기는 화면만.
import {useEffect, useRef, useState} from 'react';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {Icon} from '@astryxdesign/core/Icon';
import {Layout, LayoutContent, LayoutFooter} from '@astryxdesign/core/Layout';
import {List, ListItem} from '@astryxdesign/core/List';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {api} from '../api';
import {BASE_MODEL, customModel, modelsPath, pickerView, triggerText, type BaseRow, type ModelGroup} from '../modelPicker.ts';

interface Loaded {
  path: string;
  groups: ModelGroup[] | null;
  error: string | null;
}

/**
 * 모델 칸. 닫혀 있을 때는 지금 값을 보이는 단추 하나, 누르면 선택 창이 열린다.
 * - value: 지금 모델. null이면 기본 줄(base)이 지금 값이다. onChange(null)은 기본 줄을 고른 것.
 * - base: "프로필 기본" 같은 기본 줄. 없으면 그 줄이 없다(모델이 꼭 있어야 하는 곳).
 * - runner · account: 목록을 받을 실행기 · 계정. 계정이 없으면 그 실행기의 목록.
 * - variant "inline": 설정 줄 안의 작은 단추(이름표는 부르는 쪽이 붙인다). "field": 양식 안의 칸(이름표 · 설명 포함).
 * onChange가 던지면 창을 닫지 않고 까닭을 보인다.
 */
export function ModelPicker({label, description, runner, account, value, valueText, base, onChange, variant = 'field', isDisabled, disabledMessage, isRequired}: {
  label: string;
  description?: string;
  runner: string | null | undefined;
  account?: string | null;
  value: string | null;
  /** 닫힌 단추에 보일 글. 없으면 지금 값(없으면 기본 줄의 글). */
  valueText?: string;
  base?: BaseRow | null;
  onChange: (model: string | null) => unknown;
  variant?: 'field' | 'inline';
  isDisabled?: boolean;
  disabledMessage?: string;
  isRequired?: boolean;
}) {
  const [isOpen, setOpen] = useState(false);
  const text = valueText ?? triggerText(value, base);
  const trigger = <Button label={`${label} 고르기 — 지금 ${text}`} variant={variant === 'inline' ? 'ghost' : 'secondary'} size={variant === 'inline' ? 'sm' : 'md'} isDisabled={isDisabled} tooltip={isDisabled ? disabledMessage : undefined} endContent={<Icon icon="chevronDown" size="sm" />} onClick={() => setOpen(true)}>{text}</Button>;
  return (
    <>
      {variant === 'inline' ? (
        trigger
      ) : (
        <VStack gap={1}>
          <Text type="label">{isRequired ? `${label} (필수)` : label}</Text>
          {description && (
            <Text type="supporting" color="secondary">
              {description}
            </Text>
          )}
          <HStack gap={2} vAlign="center" wrap="wrap">
            {trigger}
          </HStack>
        </VStack>
      )}
      {isOpen && <ModelPickerDialog label={label} runner={runner} account={account ?? null} value={value} base={base ?? null} onChange={onChange} onClose={() => setOpen(false)} />}
    </>
  );
}

function ModelPickerDialog({label, runner, account, value, base, onChange, onClose}: {label: string; runner: string | null | undefined; account: string | null; value: string | null; base: BaseRow | null; onChange: (model: string | null) => unknown; onClose: () => void}) {
  const path = modelsPath(runner, account);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [isRefreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const [custom, setCustom] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const seq = useRef(0);

  // 조회 한 번. 늦게 온 옛 응답은 버린다. 새로 받기가 실패하면 앞서 받은 목록은 남기고 까닭만 바꾼다.
  const load = (refresh: boolean): Promise<void> => {
    const url = modelsPath(runner, account, refresh);
    if (!path || !url) return Promise.resolve();
    const mine = ++seq.current;
    return api<{groups: ModelGroup[]}>('GET', url).then(
      r => {
        if (mine === seq.current) setLoaded({path, groups: r.groups ?? [], error: null});
      },
      (e: Error) => {
        if (mine === seq.current) setLoaded(prev => ({path, groups: prev?.path === path ? prev.groups : null, error: e.message}));
      },
    );
  };
  useEffect(() => {
    void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  const mine = loaded?.path === path ? loaded : null;
  const view = pickerView({groups: path ? mine?.groups : [], error: mine?.error, current: value, base, query});
  const pick = async (model: string | null) => {
    setBusy(model ?? BASE_MODEL);
    setError(null);
    try {
      await onChange(model);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const typed = customModel(custom);
  return (
    <Dialog isOpen onOpenChange={open => !open && onClose()} purpose="info" width={520}>
      <Layout
        header={<DialogHeader title={`${label} 고르기`} subtitle={`지금: ${view.currentText}`} onOpenChange={onClose} />}
        content={
          <LayoutContent>
            <VStack gap={3}>
              {error && <Banner status="error" title={error} />}
              <TextInput label="목록에서 찾기" type="search" value={query} onChange={setQuery} hasClear placeholder="이름의 일부를 적으면 목록이 걸러집니다" />
              <HStack gap={2} vAlign="end">
                <StackItem size="fill">
                  <TextInput label="직접 적기" description="목록에 없는 이름도 그대로 넣습니다. 실행기에 그대로 넘깁니다." value={custom} onChange={setCustom} onEnter={() => typed && void pick(typed)} placeholder="예: claude-opus-5-5" />
                </StackItem>
                <StackItem>
                  <Button label="넣기" variant="primary" isDisabled={!typed || busy !== null} onClick={() => typed && void pick(typed)} />
                </StackItem>
              </HStack>
              {view.notice &&
                (view.failed ? (
                  <Banner status="warning" title={view.notice} />
                ) : (
                  <Text type="supporting" color="secondary">
                    {view.notice}
                  </Text>
                ))}
              {view.rows.length > 0 && (
                <List density="compact" hasDividers>
                  {view.rows.map(r => (
                    <ListItem
                      key={r.value}
                      label={r.label}
                      description={r.description}
                      isSelected={r.isCurrent}
                      isDisabled={busy !== null}
                      endContent={r.isCurrent ? <Text type="supporting" color="secondary" textWrap="nowrap">지금 값</Text> : undefined}
                      onClick={() => void pick(r.value === BASE_MODEL ? null : r.value)}
                    />
                  ))}
                </List>
              )}
              {view.emptyText && (
                <Text type="supporting" color="secondary">
                  {view.emptyText}
                </Text>
              )}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button
                label="목록 새로 받기"
                variant="secondary"
                isDisabled={!path}
                isLoading={isRefreshing}
                onClick={() => {
                  setRefreshing(true);
                  void load(true).finally(() => setRefreshing(false));
                }}
              />
              <Button label="닫기" variant="secondary" onClick={onClose} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
