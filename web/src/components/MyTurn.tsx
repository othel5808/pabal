// 확인 요청을 그리고 처리하는 부품들과, 작업 화면 맨 위의 "내 차례" 묶음 · 아래쪽의 "처리한 확인 요청" 칸(테두리 상자 없이 선으로 나눈 줄).
// 사용자가 답해야 진행되는 것이 한 곳(작업 화면)에 모인다. 응답이 없어도 만료되지 않는다. 셈 · 나눔은 myTurn.ts(순수 모듈)에 있다.
import {Fragment, useEffect, useRef, useState, useSyncExternalStore, type ReactNode} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Collapsible} from '@astryxdesign/core/Collapsible';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {InfoTip} from '@astryxdesign/core/InfoTip';
import {Link} from '@astryxdesign/core/Link';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {TextArea} from '@astryxdesign/core/TextArea';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Tooltip} from '@astryxdesign/core/Tooltip';
import {api, useData, type Row} from '../api';
import {ModelPicker} from './ModelPicker';
import {Pick, RowGroup, Rows, StatusBadge, Time, useNarrow} from '../ui';
import {CopyMenu} from '../copy';
import {resolverView} from '../actors';
import {inboxPath, isYoloResolved} from '../yolo';
import {adviceConfirm, inboxCardView, inboxChoices, isHardToUndo, noArrows, recommendBadge, statusLine, type CardView, type Choice} from '../inboxCard';
import {HANDLED_VIEWS, inboxPrimaryAction, myTurnGroups, myTurnTaskIds, primaryInboxId, type MyTurnGroups} from '../myTurn';
import {showsRunCounts} from '../plannedTasks.ts';
import {clearInboxFocus, focusLookupPath, focusedInbox, mergeFocused, needsFocusLookup, subscribeInboxFocus} from '../webNotify';

/** 웹 화면의 알림을 눌러 고른 요청 id(components/WebNotify.tsx openNotice). */
const useFocusedInbox = () => useSyncExternalStore(subscribeInboxFocus, focusedInbox);

const KIND: Record<string, string> = {
  merge_approval: '반영 승인', attempts_exhausted: '시도 상한', protected_paths: '보호 경로', baseline_broken: '기준 실패', verify_timeout: '검증 시간 초과', review_limit: '리뷰 상한', run_quiet: '조용한 실행',
  review_unparsable: '리뷰 판정 없음', merge_blocked: '반영 막힘', account_auth: '계정 인증', config_error: '오류', calendar_login: '캘린더 로그인',
  calendar_write: '일정 쓰기', email_send: '메일 보내기', email_unknown: '보냈는지 모름', mail_login: '메일 로그인', worker_env_login: '작업자 환경 로그인',
  lesson_guard: '가드 제안', lesson_revert: '교훈 되돌리기', task_proposal: '작업 제안', schedule_proposal: '예약 제안', skill_proposal: '스킬 제안',
  tool_approval: '도구 승인', user_question: '질문', flaky_test: '흔들리는 시험', morning_brief: '오늘 요약', calendar_conflict: '일정 겹침',
  plan_decision: '계획 결정',
};

const ADVICE_CLASS: Record<string, {label: string; variant: 'success' | 'warning' | 'neutral'}> = {
  fix: {label: '고칠 일', variant: 'success'},
  decide: {label: '정할 일', variant: 'warning'},
  unclear: {label: '모르겠음', variant: 'neutral'},
};

/**
 * 감독 의견: 세 줄 요약 · 가름 · 권하는 선택지 · 까닭 · 메모 초안 · 누가(프로필 · 모델) 썼는지.
 * 대기 중이고 권하는 선택지가 있으면 메모를 고쳐 "의견대로" 한 번에 적용할 수 있다(서버가 감독 의견에서 선택지를 읽는다).
 */
function AdviceBlock({item, onDone, isPrimary}: {item: Row; onDone?: (resolved: Row) => void; isPrimary?: boolean}) {
  const a: Row | null = item.advice;
  const [note, setNote] = useState<string>(a?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  // 권한 선택지가 되돌리기 어려운 것(작업 취소 등)이면 "의견대로"도 한 번 더 묻는다.
  const [confirming, setConfirming] = useState(false);
  const isNarrow = useNarrow();
  if (!a) return null;
  const pending = item.status === 'pending';
  const hard = adviceConfirm(item);
  const who = [a.profile, a.runner, a.model].filter(Boolean).join(' · ');
  const cls = ADVICE_CLASS[a.class as string];
  const apply = async () => {
    setError(null);
    try {
      onDone?.(await api('POST', `/api/inbox/${item.id}/resolve`, {as_advised: true, note}));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <VStack gap={2}>
      <HStack gap={2} vAlign="center" wrap="wrap">
        <Text type="supporting" weight="semibold">
          감독 의견
        </Text>
        {a.status === 'ok' && cls && <Badge label={cls.label} variant={cls.variant} />}
        {a.status === 'ok' && a.always_block && <Badge label="언제나 막는 것" variant="error" />}
        <Text type="supporting" color="secondary" wordBreak="break-word">
          {who}
        </Text>
      </HStack>
      {a.status !== 'ok' ? (
        <Text type="supporting" color="secondary" display="block" wordBreak="break-word">
          {`의견 없음 — ${a.why ?? a.status}`}
        </Text>
      ) : (
        <VStack gap={1}>
          {a.user_summary && <Prose text={a.user_summary} />}
          <Text type="supporting" display="block" wordBreak="break-word">
            {`권함: ${a.recommend ? a.recommend_label ?? a.recommend : `없음${a.recommend_dropped ? ` (선택지에 없는 “${a.recommend_dropped}”는 버림)` : ''}`}`}
          </Text>
          {a.why && (
            <Text type="supporting" color="secondary" display="block" wordBreak="break-word">
              {`까닭: ${a.why}`}
            </Text>
          )}
          {pending && a.recommend ? (
            <TextArea label="메모 초안" isOptional value={note} onChange={setNote} description="고쳐서 적용할 수 있습니다. 작업자가 다시 도는 선택지면 사용자 결정으로 작업자에게 갑니다." />
          ) : (
            a.note && (
              <Text type="supporting" color="secondary" display="block" wordBreak="break-word">
                {`메모 초안: ${a.note}`}
              </Text>
            )
          )}
        </VStack>
      )}
      {a.auto && (
        <Text type="supporting" color="secondary" display="block" wordBreak="break-word">
          {`스스로 적용: ${a.auto.applied ? '함' : '안 함'} — ${a.auto.reason}`}
        </Text>
      )}
      {error && <Banner status="error" title={error} />}
      {pending && a.status === 'ok' && a.recommend && !confirming && (
        <HStack gap={2}>
          <Button label={`의견대로 — ${a.recommend_label ?? a.recommend}`} variant={isPrimary && !hard ? 'primary' : 'secondary'} clickAction={hard ? () => setConfirming(true) : apply} />
        </HStack>
      )}
      {pending && hard && confirming && (
        <VStack gap={2}>
          <Banner status="warning" title={`감독 의견대로 ${hard.label}할까요?`} description={hard.effect} />
          <HStack gap={2} wrap="wrap">
            <Button label={`${hard.label}하기`} variant="destructive" width={isNarrow ? '100%' : undefined} clickAction={apply} />
            <Button label="그만두기" variant="secondary" width={isNarrow ? '100%' : undefined} onClick={() => setConfirming(false)} />
          </HStack>
        </VStack>
      )}
    </VStack>
  );
}

/** 줄바꿈이 있는 글을 문단·줄 단위로 그대로 보여 준다. */
export function Prose({text}: {text: string}) {
  return (
    <VStack gap={2}>
      {text.split(/\n{2,}/).map((para, i) => (
        <VStack gap={0.5} key={i}>
          {para.split('\n').map((line, j) => (
            <Text key={j} display="block" wordBreak="break-word">
              {line}
            </Text>
          ))}
        </VStack>
      ))}
    </VStack>
  );
}

/** 추천 까닭 줄: 권한 쪽이 하나면 "까닭: …", 여럿이면 쪽마다 "까닭(에이전트): …". */
function whyLines(c: Choice): string[] {
  const rs = c.reasons.filter(r => r.why);
  if (c.by.length <= 1) return rs.map(r => `까닭: ${r.why}`);
  return rs.map(r => `까닭(${recommendBadge({by: [r.by]}).replace(/^추천 · /, '')}): ${r.why}`);
}

/**
 * 선택지 단추와 메모 입력. 위에서 아래로: 선택지 단추(고르면 한 줄 · 추천 표시 · 까닭) · 메모(메모가 쓰이는 선택지가 있을 때만) ·
 * 다르게 답하기(결정 요청의 메모로 답하기 — 선택지 없는 예전 요청이면 펴진 채로) · 되돌리기 어려운 것(덜 눈에 띄게, 누르면 한 번 더 묻는다) ·
 * 자세히(선택지마다 메모가 쓰이는 곳 · 이어서 하는 쪽, 그리고 extra). 단추를 나누는 것은 inboxCard.ts(inboxChoices)가 한다.
 * primary: 채울 단추 key(null이면 채우지 않는다 — 화면의 채운 단추가 다른 곳에 있을 때, 'advice'면 감독이 권한 선택지).
 * 주지 않으면 첫 단추를 채운다(대화 · 메일 화면).
 */
export function InboxActions({item, onDone, primary, extra}: {item: Row; onDone?: (resolved: Row) => void; primary?: string | null; extra?: ReactNode}) {
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  // 되돌리기 어려운 선택지를 눌렀을 때 한 번 더 묻는 중인 것.
  const [confirming, setConfirming] = useState<Choice | null>(null);
  // 작업자를 바꿔 다시 맡기기: null이면 지금 그대로(서버에 보내지 않는다).
  const [profile, setProfile] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const isNarrow = useNarrow();
  const options: Row[] = item.options;
  const view = inboxCardView(item);
  const {main, other, hard, memo} = inboxChoices(item);
  const empty = !note.trim();
  const changeable = options.filter(o => o.next?.worker_changeable && !isHardToUndo(o));
  const filled = (c: Choice, i: number) =>
    primary === undefined ? i === 0 : primary === 'advice' ? c.by.includes('advice') : c.key === primary;
  const resolve = async (c: Choice) => {
    setError(null);
    const o = c.option;
    const worker = o.next?.worker_changeable ? {profile: profile ?? undefined, model: model === null ? undefined : model.trim() || null} : {};
    try {
      const r = await api('POST', `/api/inbox/${item.id}/resolve`, {choice: c.choice, note: note.trim() || undefined, ...(c.pick !== null ? {pick: c.pick} : {}), ...worker});
      onDone?.(r);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  // 메모가 있어야 누를 수 있는 단추(선택지 번호로 답하는 단추는 고른 글이 결정 내용이라 메모가 없어도 된다).
  const blocked = (c: Choice) => c.pick === null && Boolean(c.option.note_required) && empty;
  const memoFor = [...main, ...hard].filter(c => c.option.note || c.option.note_required);
  const button = (c: Choice, variant: 'primary' | 'secondary') => (
    <Button
      label={c.label}
      variant={variant}
      width={isNarrow ? '100%' : undefined}
      isDisabled={blocked(c)}
      tooltip={blocked(c) ? '메모를 먼저 적어 주세요' : undefined}
      clickAction={() => resolve(c)}
    />
  );
  return (
    <VStack gap={3}>
      {error && <Banner status="error" title={error} />}
      {main.length > 0 && (
        <VStack gap={2}>
          {main.map((c, i) => (
            <HStack key={c.key} gap={2} vAlign="center" wrap="wrap">
              {button(c, filled(c, i) ? 'primary' : 'secondary')}
              <StackItem size="fill">
                <VStack gap={0}>
                  <HStack gap={1} vAlign="center" wrap="wrap">
                    {c.recommended && <Badge label={recommendBadge(c)} variant="neutral" />}
                    <Text type="supporting" color="secondary" wordBreak="break-word">
                      {c.effect}
                    </Text>
                  </HStack>
                  {whyLines(c).map(line => (
                    <Text key={line} type="supporting" color="secondary" display="block" wordBreak="break-word">
                      {line}
                    </Text>
                  ))}
                </VStack>
              </StackItem>
            </HStack>
          ))}
        </VStack>
      )}
      {memo && (
        <TextInput
          label="메모"
          isOptional={!main.some(c => c.option.note_required)}
          description={`${memoFor.map(c => `「${c.label}」`).join(' · ')}에 쓰입니다.${main.some(blocked) ? ' 메모를 적어야 누를 수 있는 선택지가 있습니다.' : ''}`}
          value={note}
          onChange={setNote}
          placeholder={item.kind === 'lesson_guard' ? '예: npm run lint' : '예: 테스트는 고치지 말고 구현만 수정'}
        />
      )}
      {changeable.length > 0 && (
        <WorkerPicker item={item} options={changeable} profile={profile} model={model} onProfile={setProfile} onModel={setModel} />
      )}
      {other.length > 0 && (
        <Collapsible defaultIsOpen={view.otherOpen} chevronPosition="start" trigger={<Text type="supporting" weight="semibold">다르게 답하기</Text>}>
          <VStack gap={2}>
            <TextInput label="결정 내용" value={note} onChange={setNote} placeholder="정한 것을 적어 주세요" />
            <HStack gap={2} wrap="wrap">
              {other.map(c => (
                <Fragment key={c.key}>{button(c, (primary === undefined ? main.length === 0 : c.key === primary) ? 'primary' : 'secondary')}</Fragment>
              ))}
            </HStack>
          </VStack>
        </Collapsible>
      )}
      {hard.length > 0 && !confirming && (
        <VStack gap={1}>
          {hard.map(c => (
            <HStack key={c.key} gap={2} vAlign="center" hAlign="end" wrap="wrap">
              {c.recommended && <Badge label={recommendBadge(c)} variant="neutral" />}
              {whyLines(c).map(line => (
                <Text key={line} type="supporting" color="secondary" wordBreak="break-word">
                  {line}
                </Text>
              ))}
              <Button label={c.label} variant="ghost" size="sm" clickAction={() => setConfirming(c)} />
            </HStack>
          ))}
        </VStack>
      )}
      {confirming && (
        <VStack gap={2}>
          <Banner status="warning" title={`${confirming.label}할까요?`} description={confirming.effect} />
          <TextInput label="메모" isOptional value={note} onChange={setNote} description={confirming.option.note ?? '기록에만 남습니다.'} />
          <HStack gap={2} wrap="wrap">
            <Button label={`${confirming.label}하기`} variant="destructive" width={isNarrow ? '100%' : undefined} clickAction={() => resolve(confirming)} />
            <Button label="그만두기" variant="secondary" width={isNarrow ? '100%' : undefined} onClick={() => setConfirming(null)} />
          </HStack>
        </VStack>
      )}
      <Collapsible defaultIsOpen={false} chevronPosition="start" trigger={<Text type="supporting" color="secondary">자세히</Text>}>
        <VStack gap={2}>
          {extra}
          {options.map(o => (
            <VStack key={o.id} gap={0.5}>
              <Text type="supporting" color="secondary" display="block" wordBreak="break-word">
                <Text type="supporting" weight="semibold" color="primary">
                  {o.label}
                </Text>
                {` — ${o.effect}`}
              </Text>
              {o.note && (
                <Text type="supporting" color="secondary" display="block" wordBreak="break-word">
                  {`메모가 쓰이는 곳: ${o.note}`}
                </Text>
              )}
              {o.next && <NextLine next={o.next} changed={o.next.worker_changeable && (profile !== null || model !== null)} />}
            </VStack>
          ))}
        </VStack>
      </Collapsible>
    </VStack>
  );
}

/** 선택지를 고르면 누가 이어서 하나(서버가 엔진과 같은 곳에서 읽은 값). 모델이 돌지 않으면 그렇게 적혀 온다. 화살표는 "다음에"로 잇는다. */
function NextLine({next, changed}: {next: Row; changed?: boolean}) {
  return (
    <Text type="supporting" color="secondary" display="block" wordBreak="break-word">
      {`이어서: ${noArrows(next.text)}${changed ? ' (위에서 고른 작업자로 바뀜)' : ''}`}
    </Text>
  );
}

/** 지금 작업자(또는 새 작업을 맡을 프로필). 작업자가 다시 도는 선택지의 기본값이다. */
function currentWorker(item: Row, options: Row[]): Row | null {
  if (item.origin?.task?.worker) return item.origin.task.worker;
  for (const o of options) {
    const w = (o.next?.steps as Row[] | undefined)?.find(st => st.role === 'worker')?.actor;
    if (w) return w;
  }
  return null;
}

/** 작업자가 다시 도는 선택지를 고를 때 작업자 프로필 · 모델을 바꿀 수 있다. 기본은 지금 것. 검사(리뷰어 금지 등)는 서버가 한다. */
function WorkerPicker({item, options, profile, model, onProfile, onModel}: {
  item: Row;
  options: Row[];
  profile: string | null;
  model: string | null;
  onProfile: (v: string | null) => void;
  onModel: (v: string | null) => void;
}) {
  const [isOpen, setOpen] = useState(false);
  const profiles = useData<Row[]>(isOpen ? '/api/profiles' : null);
  const cur = currentWorker(item, options);
  const reviewer = item.origin?.task?.reviewer?.profile_id ?? (options[0]?.next?.steps as Row[] | undefined)?.find(st => st.role === 'reviewer')?.actor?.profile_id;
  const list = (profiles.data ?? []).filter(p => p.id !== reviewer);
  const picked = profile ? list.find(p => p.id === profile) : null;
  // 모델 목록을 받을 프로필: 새로 고른 것, 없으면 지금 작업자의 프로필.
  const target = picked ?? (profiles.data ?? []).find(p => p.id === cur?.profile_id) ?? null;
  return (
    <Collapsible
      isOpen={isOpen}
      onOpenChange={setOpen}
      chevronPosition="start"
      trigger={
        <Text type="supporting" weight="semibold">
          {`작업자 바꿔서 맡기기 (선택) — 지금: ${cur ? `${cur.profile} · ${cur.runner_label} · ${cur.model ?? '실행기 기본 모델'}` : '없음'}`}
        </Text>
      }>
      <VStack gap={2}>
        <Text type="supporting" color="secondary" display="block">
          {`${options.map(o => `「${o.label}」`).join(' · ')}을(를) 고를 때만 쓰입니다. 바꾸면 그 작업의 다음 실행부터 이 프로필 · 모델로 돕니다. 검토자와 같은 프로필은 고를 수 없습니다.`}
        </Text>
        <Pick
          label="작업자 프로필"
          options={list.map(p => ({value: p.id, label: `${p.name} · ${p.runner}${p.model ? ` · ${p.model}` : ''}`}))}
          value={profile ?? cur?.profile_id ?? null}
          onChange={v => onProfile(v && v !== cur?.profile_id ? v : null)}
          placeholder="프로필 고르기"
        />
        <ModelPicker
          label="모델"
          description={`손대지 않으면 ${profile ? '그 프로필의 모델' : '지금 그대로'}입니다.`}
          runner={target?.runner ?? null}
          account={target?.account_id ?? null}
          value={(model ?? (profile ? '' : cur?.model_source === 'task' ? cur.model ?? '' : '')) || null}
          base={{label: `프로필 기본 · ${target?.model ?? '실행기 기본 모델'}`, description: picked ? `프로필 ${picked.name}의 모델` : '프로필에 적힌 모델(비어 있으면 실행기의 기본 모델)'}}
          onChange={m => onModel(m ?? '')}
        />
        {(profile !== null || model !== null) && (
          <HStack gap={2}>
            <Button label="지금 것으로 되돌리기" variant="secondary" size="sm" clickAction={() => { onProfile(null); onModel(null); }} />
          </HStack>
        )}
      </VStack>
    </Collapsible>
  );
}

function actorText(a: Row | null | undefined): string {
  if (!a) return '없음';
  return `${a.profile} · ${a.runner_label} · ${a.model ? `${a.model}${a.model_source === 'task' ? '(작업에 지정)' : ''}` : '실행기 기본 모델'}${a.fallbacks?.length ? ` (막혀 있으면 대체 계정 ${a.fallbacks.join(', ')})` : ''}`;
}

/** 요청이 "어디서 온 것인가" — 서버(inbox-view.ts)가 지금의 작업 · 교훈 · 대화에서 읽어 붙인 값. 자세한 부분은 접어 둔다. */
export function InboxOrigin({origin, isPending = true, heading = ''}: {origin: Row | undefined; isPending?: boolean; heading?: string}) {
  if (!origin) return null;
  const t: Row | null = origin.task;
  const l: Row | null = origin.lesson;
  const s: Row | null = origin.session;
  return (
    <VStack gap={1}>
      {t && !t.deleted && (
        <>
          {t.summary && (
            <Text type="supporting" display="block" wordBreak="break-word" maxLines={3}>
              {`하는 일: ${t.summary}`}
            </Text>
          )}
          <Text type="supporting" color="secondary" display="block" wordBreak="break-word">
            {statusLine(t, heading, isPending)}
          </Text>
          <Text type="supporting" color="secondary" display="block" wordBreak="break-word">
            {`작업자 ${actorText(t.worker)}${t.reviewer ? ` · 검토자 ${actorText(t.reviewer)}` : ' · 검토자 없음'}`}
          </Text>
          {showsRunCounts(t) && (
            <Collapsible
              defaultIsOpen={false}
              chevronPosition="start"
              trigger={
                <Text type="supporting" color="secondary">
                  {`지금까지: 재시도 ${t.attempt}${t.max_attempts ? `/${t.max_attempts}` : ''}회 · 리뷰 ${t.review_round}${t.max_review_rounds ? `/${t.max_review_rounds}` : ''}회차`}
                </Text>
              }>
              <VStack gap={2}>
                {(t.rounds as Row[]).length > 0 && (
                  <Text type="supporting" color="secondary" display="block">
                    {(t.rounds as Row[]).map(r => `${r.round}회차: 막는 결함 ${r.blocking}개${r.open ? `(남음 ${r.open})` : ''}`).join(' · ')}
                  </Text>
                )}
                {t.body && <Prose text={t.body} />}
              </VStack>
            </Collapsible>
          )}
        </>
      )}
      {t?.deleted && (
        <Text type="supporting" color="secondary">
          {`작업 ${t.id} — 지워짐`}
        </Text>
      )}
      {l && (
        <VStack gap={0.5}>
          <Text type="supporting" display="block" wordBreak="break-word">
            {l.deleted ? `교훈 ${l.id} — 지워짐` : `교훈: ${l.text}${l.recurred ? ` (되풀이 ${l.recurred}번)` : ''}`}
          </Text>
          {(l.origins as Row[]).map(x => (
            <Text key={`${x.task_id}:${x.finding ?? ''}`} type="supporting" color="secondary" display="block" wordBreak="break-word">
              {x.first ? '처음 나온 작업 ' : '되풀이된 작업 '}
              {x.deleted ? `${x.task_id}(지워짐)` : <Link href={`#/tasks/${x.task_id}`}>{x.title}</Link>}
              {x.finding ? ` — ${x.round ? `${x.round}회차 ` : ''}지적 “${x.finding}”` : ''}
            </Text>
          ))}
          {l.session && (
            <Text type="supporting" color="secondary" display="block">
              {'나온 대화 '}
              <Link href={`#/chat/${l.session.id}`}>{l.session.title}</Link>
            </Text>
          )}
        </VStack>
      )}
      {s && !t && (
        <Text type="supporting" color="secondary" display="block" wordBreak="break-word">
          {s.deleted ? '대화 — 지워짐' : <>{'대화 '}<Link href={`#/chat/${s.id}`}>{s.title}</Link>{s.actor ? ` · ${actorText(s.actor)}` : ''}</>}
        </Text>
      )}
      {(origin.account || origin.connection || origin.target) && (
        <Text type="supporting" color="secondary" display="block" wordBreak="break-word">
          {[origin.account ? `계정 ${origin.account.name}` : '', origin.connection ? `연결 계정 ${origin.connection.name}` : '', origin.target ?? ''].filter(Boolean).join(' · ')}
        </Text>
      )}
    </VStack>
  );
}

/** 요청에 묶인 작업(또는 고른 결과로 만들어진 작업)의 지금 상태 — 서버가 읽을 때의 값이다. */
function TaskNow({task}: {task: Row}) {
  return (
    <HStack gap={2} vAlign="center" wrap="wrap">
      <Text type="supporting" color="secondary">
        작업 지금:
      </Text>
      <StatusBadge task={task} />
      {task.done && <Badge label="끝남" variant="neutral" />}
      <Link href={`#/tasks/${task.id}`}>{task.title ?? task.id}</Link>
      {task.status_reason && (
        <Text type="supporting" color="secondary" wordBreak="break-word">
          {task.status_reason}
        </Text>
      )}
    </HStack>
  );
}

/** 메모 · 추가 지시의 글쓴이(서버가 붙인 note_author: user | agent — agent는 사용자를 대신해 CLI로 Iris를 부리는 AI). 그 밖(감독 · Iris 안의 에이전트 등)이면 아무것도 보이지 않는다. */
export function AuthorBadge({author}: {author?: string | null}) {
  if (author === 'agent') return <Badge variant="warning" label="에이전트" />;
  if (author === 'user') return <Badge variant="neutral" label="사용자" />;
  return null;
}

/** 처리된 요청: 고른 것 · 누가 · 메모, 그래서 일어난 일(결과 줄), 관련된 곳으로 가는 링크. 예전 요청은 결과 줄이 없을 수 있다. */
export function Resolved({item}: {item: Row}) {
  const refs: Row = item.outcome_refs ?? {};
  // 처리자(사용자 / 에이전트 / 에이전트가 옮긴 사용자 말). actor 원문은 마우스를 올리면 보인다.
  const by = resolverView(item);
  return (
    <VStack gap={2}>
      <HStack gap={2} vAlign="start" wrap="wrap">
        {isYoloResolved(item) && (
          <Tooltip content="yolo 모드가 켜져 있는 동안 사용자 대신 처리됨 — 사용자 결정이 아니라 에이전트 의견으로 실립니다">
            <Badge variant="error" label="yolo" />
          </Tooltip>
        )}
        {by?.resolver === 'agent' && <Badge variant="warning" label="에이전트" />}
        {by?.resolver === 'relay' && <Badge variant="warning" label="에이전트가 옮김" />}
        {item.resolved_note && !(by?.resolver === 'agent' && item.note_author === 'agent') && <AuthorBadge author={item.note_author} />}
        <StackItem size="fill">
          <Tooltip content={item.resolved_by}>
            <Text type="supporting" color="secondary" wordBreak="break-word">
              처리됨: {item.options.find((o: Row) => o.id === item.resolution)?.label ?? item.resolution} · 처리: {by?.label ?? item.resolved_by}
              {item.resolved_note ? ` · “${item.resolved_note}”` : ''}
            </Text>
          </Tooltip>
        </StackItem>
      </HStack>
      {item.outcome && (
        <Text display="block" wordBreak="break-word">
          {`결과: ${item.outcome}`}
        </Text>
      )}
      {item.task_now && <TaskNow task={item.task_now} />}
      {(refs.project_id || refs.lesson_id) && (
        <HStack gap={3} wrap="wrap">
          {refs.project_id && <Link href="#/settings/projects">{item.kind === 'lesson_guard' ? '프로젝트 설정(검증 명령)' : '프로젝트 설정'}</Link>}
          {refs.lesson_id && <Link href="#/settings/lessons">학습(교훈)</Link>}
        </HStack>
      )}
    </VStack>
  );
}

/**
 * 한 줄 사정: "프로젝트 · 어느 작업(링크) · 언제"(작업에 묶이지 않았으면 나온 곳), 에이전트 몫이면 그 표시.
 * 작업자 · 검토자 · 상태 · 하는 일 · 종류 · 누구 몫인지의 까닭은 "더 보기"로 편다(지금 있는 정보는 다 펴면 보인다).
 */
export function ContextLine({item, heading}: {item: Row; heading: string}) {
  const [isOpen, setOpen] = useState(false);
  const o: Row | undefined = item.origin;
  const project = o?.project?.name ?? item.project_name;
  const t: Row | null = o?.task ?? null;
  const pending = item.status === 'pending';
  const where = t ? (
    <>
      {project ? `${project} · ` : ''}
      {t.deleted ? `작업 ${t.id}(지워짐)` : <Link href={`#/tasks/${t.id}`}>{t.title}</Link>}
    </>
  ) : item.task_id ? (
    <>
      {project ? `${project} · ` : ''}
      <Link href={`#/tasks/${item.task_id}`}>{item.task_title ?? item.task_id}</Link>
    </>
  ) : (
    o?.line ?? project ?? null
  );
  const owner = OWNER[item.owner as string];
  return (
    <VStack gap={1}>
      <HStack gap={2} vAlign="center" wrap="wrap">
        {item.owner === 'agent' && owner && <Badge label={owner.label} variant={owner.variant} />}
        {where && (
          <Text type="supporting" color="secondary" wordBreak="break-word">
            {where}
          </Text>
        )}
        <Time ms={item.created_at} />
        <Button label={isOpen ? '접기' : '더 보기'} variant="ghost" size="sm" onClick={() => setOpen(!isOpen)} />
      </HStack>
      {isOpen && (
        <VStack gap={1}>
          <Text type="supporting" color="secondary" display="block" wordBreak="break-word">
            {[`종류: ${KIND[item.kind] ?? item.kind}`, owner ? `${owner.label}${item.owner_reason ? ` — ${item.owner_reason}` : ''}` : ''].filter(Boolean).join(' · ')}
          </Text>
          <InboxOrigin origin={item.origin} isPending={pending} heading={heading} />
        </VStack>
      )}
    </VStack>
  );
}

/** 누구 몫인지(서버가 붙인 owner: user | agent | notice)의 이름. 사용자 몫은 "내 차례" 칸이 이미 말하므로 한 줄 사정에는 에이전트 몫만 표시한다. */
const OWNER: Record<string, {label: string; variant: 'warning' | 'neutral'}> = {
  user: {label: '내가 정할 것', variant: 'warning'},
  agent: {label: '에이전트가 처리할 수 있음', variant: 'neutral'},
  notice: {label: '알림', variant: 'neutral'},
};

/** 이름 붙은 짧은 글 한 줄(무슨 문제 · 확인할 것 · 기준). */
function Fact({label, text}: {label: string; text: string | null}) {
  if (!text) return null;
  return (
    <VStack gap={0.5}>
      <Text type="supporting" weight="semibold">
        {label}
      </Text>
      <Prose text={text} />
    </VStack>
  );
}

/** 무슨 문제 · 확인할 것 · 기준 · 남은 결함(처음 몇 줄) — 있는 것만. 물음의 나머지 줄과 정해진 꼴이 아닌 본문도 여기. */
function CardFacts({v}: {v: CardView}) {
  return (
    <>
      {v.questionRest && <Prose text={v.questionRest} />}
      {v.extraBody && <Prose text={v.extraBody} />}
      <Fact label="무슨 문제" text={v.problem} />
      <Fact label="확인할 것" text={v.check} />
      <Fact label="고르는 기준" text={v.criteria} />
      <Fact label="확인하지 못한 것" text={v.unknown} />
      {v.detailShort.length > 0 && (
        <VStack gap={0}>
          {v.detailShort.map((l, i) => (
            <Text key={i} type="supporting" display="block" wordBreak="break-word">
              {l}
            </Text>
          ))}
          {v.detailMore > 0 && (
            <Text type="supporting" color="secondary" display="block">
              {`나머지 ${v.detailMore}줄은 자세히에 있습니다.`}
            </Text>
          )}
        </VStack>
      )}
    </>
  );
}

/** "자세히" 안에 같이 넣는 것: 원래 제목 · 앞서 한 일 · 자세한 글 전체 · 감독 의견 전체 · 요청 원문 복사. */
function CardMore({item, v, onDone}: {item: Row; v: CardView; onDone?: (resolved: Row) => void}) {
  const source = item.decision?.question ?? item.body ?? '';
  return (
    <VStack gap={2}>
      {v.titleNote && (
        <Text type="supporting" color="secondary" display="block" wordBreak="break-word">
          {`제목: ${v.titleNote}`}
        </Text>
      )}
      {v.before && (
        <Text type="supporting" color="secondary" display="block" wordBreak="break-word">
          {`앞서 한 일: ${v.before}`}
        </Text>
      )}
      {v.detail && v.detailMore > 0 && <Prose text={v.detail} />}
      {item.advice && <AdviceBlock key={`${item.id}:${item.advice?.at ?? ''}`} item={item} onDone={onDone} />}
      {source && <CopyMenu source={source} label="요청 내용 복사" />}
    </VStack>
  );
}

/**
 * 대기 중인 요청의 본문 — 물음 아래부터: 무슨 문제 · 확인할 것 · 기준 · 선택지 단추 · 다르게 답하기 · 되돌리기 어려운 것 · 자세히.
 * 내 차례 줄과 작업 상세 서랍이 같이 쓴다(물음 한 줄 · 한 줄 사정은 그리는 쪽이 둔다).
 */
export function InboxBody({item, onDone, primary}: {item: Row; onDone?: (resolved: Row) => void; primary?: string | null}) {
  const v = inboxCardView(item);
  return (
    <VStack gap={3}>
      <CardFacts v={v} />
      <InboxActions item={item} onDone={onDone} primary={primary} extra={<CardMore item={item} v={v} onDone={onDone} />} />
    </VStack>
  );
}

/**
 * 확인 요청 한 줄(테두리 상자 없이 — 줄 사이는 Rows의 선이 가른다). 위에서 아래로: 물음 한 줄 · 한 줄 사정 · 무슨 문제 · 기준 · 선택지 단추.
 * 대기 중인 요청은 처음부터 다 보인다(누를 것 없이 한 번 눌러 답한다). 처리된 요청은 결과를 늘 보이고 물음의 사정은 "자세히"로 접는다.
 * emphasis: 이 요청이 화면의 채운 단추를 받는가(myTurn.ts primaryInboxId) — 받으면 그 안의 한 단추(inboxPrimaryAction)가 채워진다.
 */
function InboxCard({item, fresh, onDone, onDismiss, onOpenChange, emphasis = false}: {
  item: Row;
  fresh?: boolean;
  onDone?: (resolved: Row) => void;
  onDismiss?: () => void;
  /** 알림을 눌러 이 요청으로 왔을 때 알린다(채운 단추가 이 요청으로 온다 — useTurn의 opened). */
  onOpenChange?: (open: boolean) => void;
  emphasis?: boolean;
}) {
  const pending = item.status === 'pending';
  // 대기 중인 요청은 문제 · 선택지 단추가 늘 펴져 있다(한 번 눌러 답한다). 채운 단추는 화면에 하나 — 이 요청이 받으면 그 안의 한 단추.
  const primary = emphasis ? inboxPrimaryAction(item) : null;
  // 웹 화면의 알림을 눌러 온 요청이면 그리로 내려가 표시하고 채운 단추를 이 요청으로 옮긴다. 한 번 내려가면 고른 것을 지운다(다시 들어와도 또 내려가지 않게) — 표시는 이 줄에 남는다.
  const ref = useRef<HTMLElement>(null);
  const focused = useFocusedInbox() === item.id;
  const [lit, setLit] = useState(false);
  useEffect(() => {
    if (!focused) return;
    setLit(true);
    onOpenChange?.(true);
    ref.current?.scrollIntoView({block: 'start', behavior: 'smooth'});
    clearInboxFocus();
  }, [focused]);
  const v = inboxCardView(item);
  return (
    <VStack ref={ref} gap={3}>
      <HStack gap={2} vAlign="start">
        {!pending && <Badge label={KIND[item.kind] ?? item.kind} variant="neutral" />}
        {!pending && <Badge label={item.task_now?.done ? '처리됨 · 끝남' : '처리됨'} variant={item.task_now?.done ? 'neutral' : 'success'} />}
        <StackItem size="fill">
          <VStack gap={0.5}>
            <Text weight="semibold" wordBreak="break-word">
              {v.heading}
            </Text>
            <ContextLine item={item} heading={v.heading} />
          </VStack>
        </StackItem>
      </HStack>
      {pending && (
        <VStack gap={3}>
          {lit && <Banner status="info" title="알림에서 연 요청입니다" />}
          <InboxBody item={item} onDone={onDone} primary={primary} />
        </VStack>
      )}
      {!pending && (
        <VStack gap={3}>
          {fresh && <Banner status="success" title="방금 처리했습니다" description={item.outcome ?? undefined} />}
          <Resolved item={item} />
          <Collapsible defaultIsOpen={false} chevronPosition="start" trigger={<Text type="supporting" color="secondary">자세히</Text>}>
            <VStack gap={2}>
              <CardFacts v={v} />
              <CardMore item={item} v={v} />
            </VStack>
          </Collapsible>
          {onDismiss && !item.dismissed_at && (
            <HStack gap={2} hAlign="end">
              <Button label="치우기" variant="secondary" size="sm" tooltip="방금 처리한 것에서 빼고 처리됨 보기에만 둡니다" clickAction={onDismiss} />
            </HStack>
          )}
        </VStack>
      )}
    </VStack>
  );
}

/** "내 차례"와 "처리한 확인 요청"이 같이 쓰는 상태: 대기 중인 요청, 이 화면에서 방금 처리한 것, 최근 처리 기록, 치우기. */
export interface TurnState {
  groups: MyTurnGroups;
  /** 답을 기다리는 요청이 걸린 작업 — 작업 줄에 "내 차례"를 붙인다. */
  taskIds: Set<string>;
  /** 방금 처리한 것 가운데 위 칸에 남아 있지 않은 것(최근 24시간 · 치우지 않은 것). */
  rest: Row[];
  error: string | null;
  card: (item: Row) => ReactNode;
  dismiss: (id: string) => Promise<void>;
}

/** quiet: 위에 떠 있는 겹(작업 상세 서랍)이 있어 이 묶음에는 채운 단추를 두지 않는다. */
export function useTurn(quiet = false): TurnState {
  // 이 화면에서 방금 처리한 요청. 대기 목록에서 빠져도 그 자리에 결과를 보인다(화면을 떠나면 비운다).
  const [fresh, setFresh] = useState<Record<string, Row>>({});
  // 알림으로 연 요청 id(연 차례 — 마지막이 최근). 채운 단추는 이 가운데 마지막 대기 요청, 없으면 맨 위 대기 요청 하나에만 간다.
  const [opened, setOpened] = useState<string[]>([]);
  const setItemOpen = (id: string, open: boolean) => setOpened(o => [...o.filter(x => x !== id), ...(open ? [id] : [])]);
  const [error, setError] = useState<string | null>(null);
  const inbox = useData<Row[]>(inboxPath('pending'));
  // "방금 처리한 것": 최근 24시간 · 치우지 않은 것(서버가 고른다). 작업이 진행되면 다시 읽어 지금 상태가 따라 바뀐다.
  const recent = useData<Row[]>(inboxPath('recent'));
  // 알림을 눌러 고른 요청이 대기 목록(첫 200건) 밖에 있으면 그 요청 하나만 따로 읽어 붙인다(그래야 카드가 그려지고 그리로 내려간다).
  // 붙인 것은 대기 목록을 다시 읽을 때마다 같이 다시 읽어 처리된 것은 뺀다. 이미 처리돼 없으면 고른 것을 지운다.
  const focus = useFocusedInbox();
  const [extras, setExtras] = useState<Row[]>([]);
  const firstPage = inbox.data;
  const readFor = useRef<Row[] | undefined>(undefined);
  useEffect(() => {
    if (!firstPage) return;
    // 고른 것이 지워지기만 했으면(카드로 내려간 뒤) 다시 읽지 않는다.
    if (focus === null && readFor.current === firstPage) return;
    readFor.current = firstPage;
    const want = new Set(extras.map(e => String(e.id)));
    const lookFocus = needsFocusLookup(focus, firstPage);
    if (focus && lookFocus) want.add(focus);
    // 첫 쪽에 들어온 것은 따로 읽지 않는다.
    firstPage.forEach(i => want.delete(String(i.id)));
    if (!want.size) {
      if (extras.length) setExtras([]);
      return;
    }
    let live = true;
    void Promise.all([...want].map(id => api<Row[]>('GET', focusLookupPath(id)).catch(() => [] as Row[]))).then(found => {
      if (!live) return;
      const rows = found.flat();
      setExtras(rows);
      if (focus && lookFocus && !rows.some(r => r.id === focus)) clearInboxFocus();
    });
    return () => {
      live = false;
    };
    // extras는 일부러 뺀다: 다시 읽은 결과로 또 읽지 않게(첫 쪽이 바뀌거나 새로 고를 때만).
  }, [firstPage, focus]);
  const loaded = mergeFocused(firstPage ?? [], extras);
  const recentRows = recent.data ?? [];
  const groups = myTurnGroups(loaded, fresh);
  const shown = new Set([...groups.turn, ...groups.notices].map(i => i.id));
  const primaryId = primaryInboxId([...groups.turn, ...groups.notices], opened, quiet);
  const onDone = (r: Row) => {
    setFresh(f => ({...f, [r.id]: r}));
    inbox.reload();
    recent.reload();
  };
  const dismiss = async (id: string) => {
    setError(null);
    try {
      const r = await api<Row>('POST', `/api/inbox/${id}/dismiss`, {});
      setFresh(f => (f[id] ? {...f, [id]: r} : f));
      inbox.reload();
      recent.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const card = (item: Row) => {
    // 방금 처리한 것은 다시 읽은 값(지금 작업 상태가 새로 반영된)이 있으면 그것을 쓴다.
    const live = item.status !== 'pending' ? recentRows.find(r => r.id === item.id) ?? item : item;
    return (
      <InboxCard
        key={item.id}
        item={live}
        fresh={Boolean(fresh[item.id])}
        onDone={onDone}
        onDismiss={() => dismiss(item.id)}
        onOpenChange={open => setItemOpen(String(item.id), open)}
        emphasis={primaryId === item.id}
      />
    );
  };
  // 위 칸에 남지 않은 방금 처리한 것: 서버가 고른 최근 기록에, 아직 다시 읽히지 않은 방금 것(moved)을 앞에 붙인다.
  const rest = [...groups.moved.filter(m => !recentRows.some(r => r.id === m.id)), ...recentRows.filter(r => !shown.has(r.id))];
  return {groups, taskIds: myTurnTaskIds(loaded), rest, error: inbox.error ?? error, card, dismiss};
}

/**
 * 작업 화면 맨 위의 "내 차례 (N)": 답을 기다리는 요청 전부 — 작업에 묶인 것과 대화의 도구 승인 · 학습 · 가드 제안처럼 묶이지 않은 것,
 * 사용자 몫과 에이전트가 처리할 수 있는 것(카드마다 누구 몫인지 표시가 붙는다) 모두. 기다리는 것이 없으면 그리지 않는다.
 * 알리기만 하는 것은 그 아래 접힌 칸에 둔다(내 차례 수에 세지 않는다).
 */
export function MyTurnBlock({turn}: {turn: TurnState}) {
  const g = turn.groups;
  // 알림을 눌러 고른 요청이 접힌 "알림" 칸에 있으면 칸을 연다(카드가 그려져야 그리로 내려간다).
  const focus = useFocusedInbox();
  const [noticesOpen, setNoticesOpen] = useState(false);
  const focusInNotices = focus !== null && g.notices.some(i => i.id === focus);
  useEffect(() => {
    if (focusInNotices) setNoticesOpen(true);
  }, [focusInNotices]);
  if (!g.turn.length && !g.notices.length && !turn.error) return null;
  return (
    <>
      {turn.error && <Banner status="error" title="확인 요청을 읽거나 처리하지 못했습니다" description={turn.error} />}
      {g.turn.length > 0 && (
        <RowGroup
          title="내 차례"
          count={g.turnWaiting}
          actions={<InfoTip label="내 차례 설명" content="답을 기다리는 요청입니다. 답하지 않아도 실패 처리되지 않고 그대로 기다립니다. “에이전트가 처리할 수 있음” 표시가 붙은 것은 에이전트 · 감독이 대신 처리할 수도 있습니다." />}>
          {g.turn.map(turn.card)}
        </RowGroup>
      )}
      {g.notices.length > 0 && (
        <Collapsible isOpen={noticesOpen} onOpenChange={setNoticesOpen} chevronPosition="start" trigger={<Text type="label">{`알림 ${g.noticesWaiting}`}</Text>}>
          <VStack gap={1}>
            <Text type="supporting" color="secondary">
              알리기만 하는 것입니다. 정할 것이 아니며 내 차례 숫자에 세지 않습니다.
            </Text>
            <Rows>{g.notices.map(turn.card)}</Rows>
          </VStack>
        </Collapsible>
      )}
    </>
  );
}

/** 작업 화면 아래쪽의 접힌 칸: 방금 처리한 것(최근 24시간 · 치우기)과 처리된 요청 전체 · yolo로 처리된 것. */
export function HandledBlock({turn}: {turn: TurnState}) {
  const isNarrow = useNarrow();
  const [isOpen, setOpen] = useState(false);
  const [view, setView] = useState('recent');
  const list = useData<Row[]>(isOpen && view !== 'recent' ? inboxPath(view) : null);
  const rows = view === 'recent' ? turn.rest : list.data;
  return (
    <Collapsible
      isOpen={isOpen}
      onOpenChange={setOpen}
      chevronPosition="start"
      trigger={<Text type="label">{`처리한 확인 요청${turn.rest.length ? ` — 방금 처리한 것 ${turn.rest.length}` : ''}`}</Text>}>
      <VStack gap={3}>
        <HStack gap={2} vAlign="center" wrap="wrap">
          {isNarrow ? (
            <Pick label="처리한 요청 보기" isLabelHidden variant="secondary" options={HANDLED_VIEWS} value={view} onChange={v => v && setView(v)} />
          ) : (
            <SegmentedControl label="처리한 요청 보기" value={view} onChange={setView}>
              {HANDLED_VIEWS.map(o => (
                <SegmentedControlItem key={o.value} value={o.value} label={o.label} />
              ))}
            </SegmentedControl>
          )}
        </HStack>
        <Text type="supporting" color="secondary">
          {view === 'recent'
            ? '최근 24시간 안에 고른 요청과 그 뒤 일어난 일입니다. 치우거나 하루가 지나면 처리됨 보기로만 갑니다.'
            : view === 'yolo'
              ? 'yolo 모드가 켜져 있는 동안 에이전트 · 감독이 사용자 대신 처리한 요청입니다.'
              : '지금까지 처리된 확인 요청입니다.'}
        </Text>
        {list.error && <Banner status="error" title={list.error} />}
        {rows && rows.length === 0 && <EmptyState title={view === 'recent' ? '방금 처리한 요청이 없습니다' : view === 'yolo' ? 'yolo로 처리된 요청이 없습니다' : '처리된 확인 요청이 없습니다'} isCompact />}
        <Rows>{(rows ?? []).map(item => (view === 'recent' ? turn.card(item) : <InboxCard key={item.id} item={item} />))}</Rows>
      </VStack>
    </Collapsible>
  );
}
