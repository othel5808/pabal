// 요청에 붙이는 파일(이미지 · 오디오 · 영상 · 문서). 파일은 데이터 홈의 uploads/<세션>/ 아래에 두고, 메시지에는 위치만 적는다(DB를 불리지 않는다).
// 이미지는 공급자에게 보낼 때 그 자리에서 읽어 넣는다. 그 밖의 파일은 모델이 직접 받지 못하므로 위치(와 짧은 글 문서는 내용)를 요청 글에 적어 준다.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { IrisError, sha256 } from './util.ts';

export type AttachKind = 'image' | 'audio' | 'video' | 'document';

export interface Attachment {
  path: string;
  media_type: string;
  name: string;
  bytes: number;
  /** 없으면 이미지다(이미지만 받던 때의 기록). */
  kind?: AttachKind;
}

export const kindOf = (a: { kind?: unknown }): AttachKind => (a.kind === 'audio' || a.kind === 'video' || a.kind === 'document' ? a.kind : 'image');

/** 메시지 안의 이미지 블록(Iris 저장 형식). 공급자 형식으로는 보낼 때 바꾼다. */
export interface ImageRef { type: 'image'; path: string; media_type: string; name?: string }

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGES_PER_TURN = 4;

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

/** 파일 머리로 이미지 종류를 판정한다. 이름이나 보낸 쪽이 적은 종류는 믿지 않는다. */
export function sniffImage(buf: Buffer): string | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 6 && (buf.subarray(0, 6).toString('latin1') === 'GIF87a' || buf.subarray(0, 6).toString('latin1') === 'GIF89a')) return 'image/gif';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

export const uploadsDir = (home: string, sessionId: string): string => join(home, 'uploads', sessionId);

/** 이 경로가 그 세션의 첨부 폴더 안인가. */
export function insideUploads(home: string, sessionId: string, abs: string): boolean {
  const rel = relative(resolve(uploadsDir(home, sessionId)), resolve(abs));
  return rel !== '' && !(rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel));
}

/** 이미지를 세션의 첨부 폴더에 저장한다. 같은 내용은 한 번만 저장된다. */
export function saveImage(home: string, sessionId: string, data: Buffer, name = ''): Attachment {
  if (!data.length) throw new IrisError('bad_image', '이미지가 비어 있습니다.');
  if (data.length > MAX_IMAGE_BYTES) throw new IrisError('too_large', `이미지는 ${MAX_IMAGE_BYTES / 1024 / 1024}MB까지 붙일 수 있습니다(${(data.length / 1024 / 1024).toFixed(1)}MB).`, 413);
  const type = sniffImage(data);
  if (!type) throw new IrisError('bad_image', `이미지로 읽을 수 없는 파일입니다${name ? `: ${name}` : ''}. PNG · JPEG · GIF · WebP만 붙일 수 있습니다.`);
  const dir = uploadsDir(home, sessionId);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${sha256(data).slice(0, 16)}.${EXT[type]}`);
  if (!existsSync(path)) writeFileSync(path, data);
  return { path, media_type: type, name: (basename(name) || basename(path)).slice(0, 120), bytes: data.length };
}

/** 컴퓨터의 파일을 읽어 붙인다(CLI·도구용). */
export function saveImageFile(home: string, sessionId: string, file: string): Attachment {
  const abs = resolve(file);
  if (!existsSync(abs) || !statSync(abs).isFile()) throw new IrisError('not_found', `이미지 파일이 없습니다: ${file}`, 404);
  if (statSync(abs).size > MAX_IMAGE_BYTES) throw new IrisError('too_large', `이미지는 ${MAX_IMAGE_BYTES / 1024 / 1024}MB까지 붙일 수 있습니다: ${file}`, 413);
  return saveImage(home, sessionId, readFileSync(abs), basename(abs));
}

export const toImageRef = (a: Attachment): ImageRef => ({ type: 'image', path: a.path, media_type: a.media_type, name: a.name });

/** 보낼 때 읽는다. 파일이 사라졌으면 null. */
export function readImageBase64(ref: { path?: unknown }): string | null {
  const p = typeof ref.path === 'string' ? ref.path : '';
  if (!p || !existsSync(p)) return null;
  try {
    return readFileSync(p).toString('base64');
  } catch {
    return null;
  }
}

export const isImageRef = (b: { type?: unknown; path?: unknown }): b is ImageRef => b.type === 'image' && typeof b.path === 'string';

export const imageLabel = (b: { name?: unknown; path?: unknown }): string => `[이미지 ${String(b.name ?? (typeof b.path === 'string' ? basename(b.path) : ''))}]`;

export const extOf = (path: string): string => extname(path).slice(1).toLowerCase();

// ───────────────────────── 이미지가 아닌 첨부(오디오 · 영상 · 문서) ─────────────────────────

/** 한 파일의 상한. 오디오·영상은 크다. */
export const MAX_FILE_BYTES = 100 * 1024 * 1024;
/** 한 요청에 붙일 수 있는 파일 수(이미지 포함). */
export const MAX_FILES_PER_TURN = 8;
/** 이 크기까지의 글 문서는 내용을 요청에 그대로 싣는다(도구로 다시 열 필요가 없다). */
const INLINE_TEXT_BYTES = 12_000;
const INLINE_TOTAL = 24_000;

const TEXT_TYPES: Record<string, string> = {
  md: 'text/markdown', markdown: 'text/markdown', txt: 'text/plain', log: 'text/plain', csv: 'text/csv', tsv: 'text/tab-separated-values', json: 'application/json', jsonl: 'application/json',
  html: 'text/html', htm: 'text/html', xml: 'application/xml', yaml: 'application/yaml', yml: 'application/yaml', toml: 'application/toml',
};
const OFFICE: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export interface Sniffed { kind: AttachKind; media_type: string; ext: string }

/**
 * 파일 머리로 종류를 판정한다(이름은 같은 머리를 쓰는 형식을 가를 때만 참고한다).
 * 판정하지 못한 파일은 받지 않는다 — 실행 파일·압축 파일 같은 것을 대화에 올리지 않는다.
 */
export function sniffFile(head: Buffer, name = ''): Sniffed | null {
  const ext = extOf(name);
  const at = (o: number, s: string) => head.length >= o + s.length && head.subarray(o, o + s.length).toString('latin1') === s;
  const img = sniffImage(head);
  if (img) return { kind: 'image', media_type: img, ext: EXT[img]! };
  if (at(0, '%PDF-')) return { kind: 'document', media_type: 'application/pdf', ext: 'pdf' };
  if (at(0, 'RIFF') && at(8, 'WAVE')) return { kind: 'audio', media_type: 'audio/wav', ext: 'wav' };
  if (at(0, 'fLaC')) return { kind: 'audio', media_type: 'audio/flac', ext: 'flac' };
  if (at(0, 'OggS')) return ext === 'ogv' ? { kind: 'video', media_type: 'video/ogg', ext: 'ogv' } : { kind: 'audio', media_type: 'audio/ogg', ext: ext === 'opus' ? 'opus' : 'ogg' };
  if (at(0, 'ID3') || (ext === 'mp3' && head.length >= 2 && head[0] === 0xff && (head[1]! & 0xe0) === 0xe0)) return { kind: 'audio', media_type: 'audio/mpeg', ext: 'mp3' };
  if (at(4, 'ftyp')) {
    const brand = head.subarray(8, 12).toString('latin1');
    if (brand.startsWith('M4A') || ext === 'm4a') return { kind: 'audio', media_type: 'audio/mp4', ext: 'm4a' };
    if (brand === 'qt  ' || ext === 'mov') return { kind: 'video', media_type: 'video/quicktime', ext: 'mov' };
    return { kind: 'video', media_type: 'video/mp4', ext: 'mp4' };
  }
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    if (ext === 'weba') return { kind: 'audio', media_type: 'audio/webm', ext: 'weba' };
    return ext === 'mkv' ? { kind: 'video', media_type: 'video/x-matroska', ext: 'mkv' } : { kind: 'video', media_type: 'video/webm', ext: 'webm' };
  }
  if (at(0, 'PK\x03\x04')) return OFFICE[ext] ? { kind: 'document', media_type: OFFICE[ext]!, ext } : null;
  // 글 문서: 머리에 0 바이트가 없고 UTF-8로 읽힌다.
  if (head.length && !head.includes(0)) {
    try {
      // 머리가 글자 중간에서 잘렸을 수 있으니 끝의 몇 바이트는 빼고 본다.
      new TextDecoder('utf-8', { fatal: true }).decode(head.subarray(0, Math.max(0, head.length - 4)));
      const safe = /^[a-z0-9]{1,8}$/.test(ext) && ext !== 'env' ? ext : 'txt';
      return { kind: 'document', media_type: TEXT_TYPES[safe] ?? 'text/plain', ext: safe };
    } catch {}
  }
  return null;
}

const KIND_LABEL: Record<AttachKind, string> = { image: '이미지', audio: '오디오', video: '영상', document: '문서' };
export const kindLabel = (k: AttachKind): string => KIND_LABEL[k];

export const fmtBytes = (n: number): string => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : n >= 1024 ? `${Math.round(n / 1024)}KB` : `${n}B`);

const REJECT = '붙일 수 없는 종류의 파일입니다';
const ACCEPTED = '이미지(PNG·JPEG·GIF·WebP), 오디오(WAV·MP3·M4A·OGG·FLAC), 영상(MP4·MOV·WebM), 문서(PDF·글 파일·DOCX·XLSX·PPTX)';

/** 파일 하나를 세션의 첨부 폴더에 저장한다(메모리에 있는 내용). 이미지는 이미지 규칙(5MB)을 따른다. */
export function saveFile(home: string, sessionId: string, data: Buffer, name = ''): Attachment {
  if (!data.length) throw new IrisError('bad_file', `빈 파일입니다${name ? `: ${name}` : ''}.`);
  const t = sniffFile(data.subarray(0, 4096), name);
  if (!t) throw new IrisError('bad_file', `${REJECT}${name ? `: ${name}` : ''}. 받는 것: ${ACCEPTED}.`);
  if (t.kind === 'image') return { ...saveImage(home, sessionId, data, name), kind: 'image' };
  if (data.length > MAX_FILE_BYTES) throw new IrisError('too_large', `파일은 ${MAX_FILE_BYTES / 1024 / 1024}MB까지 붙일 수 있습니다(${fmtBytes(data.length)}).`, 413);
  const dir = uploadsDir(home, sessionId);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${sha256(data).slice(0, 16)}.${t.ext}`);
  if (!existsSync(path)) writeFileSync(path, data);
  return { path, media_type: t.media_type, name: (basename(name) || basename(path)).slice(0, 120), bytes: data.length, kind: t.kind };
}

/** 컴퓨터의 파일을 읽어 붙인다(CLI용). */
export function saveAnyFile(home: string, sessionId: string, file: string): Attachment {
  const abs = resolve(file);
  if (!existsSync(abs) || !statSync(abs).isFile()) throw new IrisError('not_found', `파일이 없습니다: ${file}`, 404);
  if (statSync(abs).size > MAX_FILE_BYTES) throw new IrisError('too_large', `파일은 ${MAX_FILE_BYTES / 1024 / 1024}MB까지 붙일 수 있습니다: ${file}`, 413);
  return saveFile(home, sessionId, readFileSync(abs), basename(abs));
}

/**
 * 받아 둔 임시 파일(큰 올리기는 디스크로 바로 받는다)을 첨부로 확정한다.
 * 내용 해시는 받는 쪽이 계산해 넘긴다. 판정에 실패하면 임시 파일을 지운다.
 */
export function adoptUpload(home: string, sessionId: string, tmp: string, hash: string, name = ''): Attachment {
  const bytes = statSync(tmp).size;
  const head = Buffer.alloc(Math.min(4096, bytes));
  const fd = openSync(tmp, 'r');
  try {
    readSync(fd, head, 0, head.length, 0);
  } finally {
    closeSync(fd);
  }
  const fail = (e: IrisError): never => {
    rmSync(tmp, { force: true });
    throw e;
  };
  if (!bytes) fail(new IrisError('bad_file', `빈 파일입니다${name ? `: ${name}` : ''}.`));
  const t = sniffFile(head, name) ?? fail(new IrisError('bad_file', `${REJECT}${name ? `: ${name}` : ''}. 받는 것: ${ACCEPTED}.`));
  if (t.kind === 'image' && bytes > MAX_IMAGE_BYTES) fail(new IrisError('too_large', `이미지는 ${MAX_IMAGE_BYTES / 1024 / 1024}MB까지 붙일 수 있습니다(${fmtBytes(bytes)}).`, 413));
  const path = join(uploadsDir(home, sessionId), `${hash.slice(0, 16)}.${t.ext}`);
  if (existsSync(path)) rmSync(tmp, { force: true });
  else renameSync(tmp, path);
  return { path, media_type: t.media_type, name: (basename(name) || basename(path)).slice(0, 120), bytes, kind: t.kind };
}

/** 이미 올라와 있는 첨부(파일 이름으로 가리킨다)를 다시 읽어 첨부 정보로 만든다. 그 세션의 첨부 폴더 밖은 받지 않는다. */
export function describeUpload(home: string, sessionId: string, file: string, name = ''): Attachment {
  const path = join(uploadsDir(home, sessionId), basename(file));
  if (!insideUploads(home, sessionId, path) || !existsSync(path) || !statSync(path).isFile()) throw new IrisError('not_found', `올려 둔 첨부를 찾을 수 없습니다: ${name || file}`, 404);
  const bytes = statSync(path).size;
  const head = Buffer.alloc(Math.min(4096, bytes));
  const fd = openSync(path, 'r');
  try {
    readSync(fd, head, 0, head.length, 0);
  } finally {
    closeSync(fd);
  }
  const t = sniffFile(head, basename(path));
  if (!t) throw new IrisError('bad_file', `${REJECT}: ${name || file}`);
  return { path, media_type: t.media_type, name: (basename(name) || basename(path)).slice(0, 120), bytes, kind: t.kind };
}

/** 화면에 보여 줄 첨부 정보(위치는 파일 이름만). 메시지의 meta.files에 남긴다. */
export const toFileMeta = (a: Attachment): { file: string; name: string; kind: AttachKind; media_type: string; bytes: number } => ({ file: basename(a.path), name: a.name, kind: kindOf(a), media_type: a.media_type, bytes: a.bytes });

/**
 * 이미지가 아닌 첨부를 모델에게 알리는 글. 모델은 이 파일들을 직접 받지 못하므로 위치를 적어 주고,
 * 짧은 글 문서는 내용을 그대로 싣는다. 요청 글 뒤에 붙인다.
 */
export function attachmentNote(files: Attachment[]): string {
  const rest = files.filter((a) => kindOf(a) !== 'image');
  if (!rest.length) return '';
  const isText = (a: Attachment) => a.media_type.startsWith('text/') || ['application/json', 'application/xml', 'application/yaml', 'application/toml'].includes(a.media_type);
  let budget = INLINE_TOTAL;
  const inline: string[] = [];
  const lines = rest.map((a) => {
    let how = kindOf(a) === 'document' ? (isText(a) ? '글 파일 — read_file로 읽는다' : '도구로 연다') : '내용을 직접 받지 못한다 — 필요하면 도구(bash)로 다룬다';
    if (isText(a) && a.bytes <= INLINE_TEXT_BYTES && a.bytes <= budget && existsSync(a.path)) {
      try {
        inline.push(`<첨부 내용 name="${a.name.replace(/"/g, "'")}">\n${readFileSync(a.path, 'utf8')}\n</첨부 내용>`);
        budget -= a.bytes;
        how = '내용을 아래에 실었다';
      } catch {}
    }
    return `- ${a.name} (${kindLabel(kindOf(a))}, ${fmtBytes(a.bytes)}; ${how}): ${a.path}`;
  });
  return `<첨부 파일>\n사용자가 이 요청에 붙인 파일이다.\n${lines.join('\n')}\n</첨부 파일>${inline.length ? `\n${inline.join('\n')}` : ''}`;
}

/** 화면에 보여 줄 때 첨부 안내를 뗀다(첨부는 따로 그린다). */
export const stripAttachmentNote = (text: string): string => text.replace(/\s*<첨부 파일>[\s\S]*?<\/첨부 파일>/g, '').replace(/\s*<첨부 내용 [^>]*>[\s\S]*?<\/첨부 내용>/g, '');

// ───────────────────────── 에이전트가 만들거나 가리킨 미디어 ─────────────────────────

export type MediaKind = 'image' | 'audio' | 'video' | 'html' | 'pdf';
const MEDIA_EXT: Record<string, MediaKind> = {
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image',
  wav: 'audio', mp3: 'audio', m4a: 'audio', ogg: 'audio', opus: 'audio', flac: 'audio', weba: 'audio',
  mp4: 'video', webm: 'video', mov: 'video', ogv: 'video',
  html: 'html', htm: 'html', pdf: 'pdf',
};
export const mediaKindOf = (path: string): MediaKind | null => MEDIA_EXT[extOf(path)] ?? null;

export interface MediaRef { rel: string; kind: MediaKind; name: string; bytes: number }

/** 작업 폴더 안의 실제 파일인가(심볼릭 링크로 밖을 가리키면 아니다). 숨김 폴더·파일은 내주지 않는다. */
export function insideWorkspace(cwd: string, abs: string): string | null {
  try {
    const root = realpathSync(cwd);
    const real = realpathSync(abs);
    const rel = relative(root, real);
    if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
    if (rel.split(sep).some((seg) => seg.startsWith('.'))) return null;
    return statSync(real).isFile() ? rel.split(sep).join('/') : null;
  } catch {
    return null;
  }
}

const PATH_RE = /(?:^|[\s`'"(\[<>=:])((?:~\/|\.{0,2}\/)?[\w@%+.\-가-힣\/]+\.(?:png|jpe?g|gif|webp|svg|wav|mp3|m4a|ogg|opus|flac|weba|mp4|webm|mov|ogv|html?|pdf))(?=$|[\s`'")\]<>,;:!?]|\.(?:\s|$))/gi;

/**
 * 글에서 작업 폴더 안의 미디어 파일을 가리키는 경로를 찾는다. 실제로 있는 파일만 돌려준다.
 * 에이전트가 "generated/image/a.png 에 저장했습니다"라고만 쓰고 끝내도 화면이 그 파일을 바로 보여 주게 하려는 것이다.
 */
export function findMediaRefs(cwd: string, text: string, max = 8): MediaRef[] {
  const out: MediaRef[] = [];
  const seen = new Set<string>();
  if (!text || text.length > 400_000) return out;
  for (const m of text.matchAll(PATH_RE)) {
    const raw = m[1]!;
    if (raw.startsWith('~/') || /^https?:/i.test(raw) || raw.includes('://')) continue;
    const kind = mediaKindOf(raw);
    if (!kind) continue;
    const rel = insideWorkspace(cwd, isAbsolute(raw) ? raw : resolve(cwd, raw));
    if (!rel || seen.has(rel)) continue;
    seen.add(rel);
    let bytes = 0;
    try {
      bytes = statSync(resolve(cwd, rel)).size;
    } catch {}
    out.push({ rel, kind, name: basename(rel), bytes });
    if (out.length >= max) break;
  }
  return out;
}
