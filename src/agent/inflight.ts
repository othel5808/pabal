// 대화 쪽(턴) 계정 사용 현황: 계정별로 지금 나가 있는 모델 호출 수와, "시험" 상태 계정의 시험을 맡은 세션.
// 해제 시각이 지난 계정(probe)에는 모델의 응답이 오기 전까지 한 턴만 내보낸다(H-11). 응답이 오면 계정 상태가 풀려 이 표는 더 보지 않는다.
const calls = new Map<string, number>();
const holders = new Map<string, string>();

/** 모델 호출 하나를 시작했다. 돌려준 함수로 끝을 알린다. */
export function enterCall(accountId: string): () => void {
  calls.set(accountId, (calls.get(accountId) ?? 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    calls.set(accountId, Math.max(0, (calls.get(accountId) ?? 1) - 1));
  };
}

/** 이 세션의 턴이 이 계정의 시험을 맡는다. 돌려준 함수로 내려놓는다(다른 세션이 이미 맡았으면 아무것도 하지 않는다). */
export function holdProbe(accountId: string, sessionId: string): () => void {
  if (!holders.has(accountId)) holders.set(accountId, sessionId);
  return () => {
    if (holders.get(accountId) === sessionId) holders.delete(accountId);
  };
}

/** pickAccount에 넘길 "바쁨" 판정. 호출이 나가 있거나 다른 세션이 시험을 맡고 있으면 바쁘다. */
export function busyFor(sessionId: string | null): (accountId: string) => boolean {
  return (id) => (calls.get(id) ?? 0) > 0 || (holders.has(id) && holders.get(id) !== sessionId);
}
