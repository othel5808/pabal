// 고정폭 글꼴은 코드 · 경로 · 파일 이름에만 쓴다. 한글이 섞인 값은 본문 글꼴로 보인다(docs/ui-rules.md).
const HANGUL = /[ᄀ-ᇿ㄰-㆏ꥠ-꥿가-힯ힰ-퟿]/;

/** 이 값을 고정폭 글꼴로 보여도 되는가 — 한글이 하나라도 섞이면 아니다. */
export function codeFontOk(text: string): boolean {
  return !HANGUL.test(text);
}
