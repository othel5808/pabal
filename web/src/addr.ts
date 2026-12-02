// 메일 쓰기 화면의 주소 칸 ↔ 주소 목록. 바깥 의존이 없다(시험에서 바로 불러 쓴다).

export interface AddrLike {
  name?: string | null;
  address?: string | null;
}

/** 따옴표가 있어야 하는 표시 이름(쉼표 · 세미콜론 · 쌍점 · 꺾쇠 · 따옴표 · 괄호 · @ · 역빗금). */
const NEEDS_QUOTE = /[",;:<>()@\\[\]]/;

/** 주소 하나 → 칸에 넣을 글. 이름에 쉼표 같은 기호가 있으면 따옴표로 싸서, 다시 읽을 때 한 사람으로 읽힌다. */
export function addrField(a: AddrLike | null | undefined): string {
  if (!a) return '';
  const name = (a.name ?? '').trim();
  const address = (a.address ?? '').trim();
  if (!address) return name;
  if (!name || name === address) return address;
  return `${NEEDS_QUOTE.test(name) ? `"${name.replace(/(["\\])/g, '\\$1')}"` : name} <${address}>`;
}

export const addrsField = (xs: AddrLike[] | null | undefined): string => (xs ?? []).map(addrField).filter(Boolean).join(', ');

/**
 * 주소 칸의 글 → 주소 하나씩의 글 목록(서버가 각각을 "이름 <주소>"로 푼다).
 * 쉼표 · 세미콜론 · 줄바꿈으로 나누되 따옴표 · 꺾쇠 · 괄호 안은 나누지 않는다.
 * 따옴표 없이 쓴 "Kim, Chulsoo <a@b>"처럼 @가 없는 조각은 다음 조각의 이름으로 붙인다.
 */
export function addrInput(text: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let quoted = false;
  let angle = 0;
  let paren = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '\\' && i + 1 < text.length) {
      cur += c + text[i + 1];
      i++;
      continue;
    }
    if (c === '"' && paren === 0) quoted = !quoted;
    else if (!quoted && c === '(') paren++;
    else if (!quoted && c === ')' && paren > 0) paren--;
    else if (!quoted && paren === 0 && c === '<') angle++;
    else if (!quoted && paren === 0 && c === '>' && angle > 0) angle--;
    if (c === '\n' || c === '\r' || (!quoted && paren === 0 && angle === 0 && (c === ',' || c === ';'))) {
      parts.push(cur);
      cur = '';
      continue;
    }
    cur += c;
  }
  parts.push(cur);
  const out: string[] = [];
  let pending = '';
  for (const raw of parts) {
    const p = raw.trim();
    if (!p) continue;
    if (!p.includes('@')) {
      // 이름 조각 — 다음 조각에 붙인다.
      pending = pending ? `${pending}, ${p}` : p;
      continue;
    }
    if (pending) {
      const m = /^"((?:[^"\\]|\\.)*)"\s*(<.*)$/.exec(p);
      const rest = m ? `${m[1]!.replace(/\\(.)/g, '$1')}` : null;
      if (m) out.push(addrField({name: `${pending}, ${rest}`, address: m[2]!.replace(/^<|>$/g, '').trim()}));
      else if (/<[^>]*>\s*$/.test(p)) {
        const lt = p.lastIndexOf('<');
        out.push(addrField({name: `${pending}, ${p.slice(0, lt).trim()}`.replace(/,\s*$/, ''), address: p.slice(lt + 1).replace(/>\s*$/, '').trim()}));
      } else {
        // 이름 없는 맨 주소 앞의 조각은 이름이 아니다 — 그대로 둬 서버가 잘못된 주소로 알린다.
        out.push(pending, p);
      }
      pending = '';
      continue;
    }
    out.push(p);
  }
  if (pending) out.push(pending);
  return out;
}
