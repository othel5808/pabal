// 연결 계정의 비밀값(앱 비밀번호 · 토큰) 보관소. Iris DB · 로그 · 이벤트에는 비밀값을 두지 않는다 — 여기에만 둔다.
//
// 운영: macOS 키체인(일반 암호 항목). 항목 이름은 서비스 "iris.connect", 계정 "<연결 ID>"다(이메일 주소를 넣지 않는다).
// 시험: 메모리 보관소, 또는 여러 프로세스에 걸친 CLI 시험용 파일 보관소(IRIS_TEST=1 에서만 열린다). 시험에서 실제 키체인은 쓰지 않는다.
//
// 키체인에 값을 넣는 방법 — 2026-12-03 이 컴퓨터(macOS 26)에서 시험용 항목(서비스 iris.connect.test)으로 실험해 정했다:
//  1) `security add-generic-password … -w`(값 없이 맨 끝)에 표준 입력으로 값을 넘기면, 터미널이 없어도 표준 입력을 읽는다.
//     하지만 "retype"으로 두 번 묻고, 두 값이 다르면 빈 값으로 항목을 만들며(종료 코드 0), 128바이트에서 말없이 잘린다.
//     갱신 토큰(수백~천 바이트 이상)에는 쓸 수 없다.
//  2) `security -i`(대화형)에 명령 한 줄을 표준 입력으로 넘기고, 값은 -X(16진수)로 준다. 명령줄 인자는 "-i" 하나뿐이라
//     다른 프로세스(ps)에 값이 보이지 않는다. 2000바이트(16진수 4000자)까지 정확히 들어갔다. 5000바이트에서는 한 줄이 잘려
//     앞부분만 저장되고 나머지가 "unknown command" 오류가 됐다 → 값 크기를 MAX_SECRET_BYTES로 묶고, 넣은 뒤 다시 읽어 맞는지 확인한다.
//  → 2)를 쓴다. 값을 명령줄 인자(-w <값>)로 넘기는 방법은 쓰지 않는다.
// 읽기(find-generic-password -w)는 값이 표준 출력으로 오므로 인자에 비밀값이 없다. 표준 출력은 글자가 아닌 바이트가 있으면 16진수로 바뀌므로
// 값은 인쇄 가능한 ASCII만 받는다(앱 비밀번호 · OAuth 토큰은 모두 여기에 든다).
// 한계: security CLI로 만든 항목은 /usr/bin/security가 "만든 앱"이 되어, 같은 사용자의 다른 프로세스가 security로 묻지 않고 읽을 수 있다.
// 그래서 에이전트 셸에서 키체인을 읽는 security 명령을 막는다(agent/tools.ts keychainRead, engine/guard.ts 대리 스크립트).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { IrisError } from '../core/util.ts';

export interface SecretStore {
  /** 어떤 보관소인지(보여 주기용): keychain · memory · file. */
  readonly kind: string;
  get(id: string): string | null;
  has(id: string): boolean;
  set(id: string, value: string): void;
  /** 지웠으면 true, 없었으면 false. 지우지 못하면 오류. */
  delete(id: string): boolean;
}

/** 실험으로 확인한 한도(2000바이트)보다 조금 작게 둔다. */
export const MAX_SECRET_BYTES = 1800;

/**
 * 비밀값 검사: 앞뒤 공백 · 줄바꿈을 떼고, 한 줄의 인쇄 가능한 ASCII(1~1800자)만 받는다.
 * 오류 글에는 값을 넣지 않는다.
 */
export function checkSecret(raw: unknown): string {
  if (typeof raw !== 'string') throw new IrisError('bad_secret', '비밀값은 글자여야 합니다.');
  const v = raw.trim();
  if (!v) throw new IrisError('bad_secret', '비밀값이 비어 있습니다.');
  if (/[\r\n]/.test(v)) throw new IrisError('bad_secret', '비밀값은 한 줄이어야 합니다.');
  if (!/^[\x20-\x7e]+$/.test(v)) throw new IrisError('bad_secret', '비밀값에는 영문 · 숫자 · 기호(인쇄 가능한 ASCII)만 쓸 수 있습니다.');
  if (v.length > MAX_SECRET_BYTES) throw new IrisError('bad_secret', `비밀값이 너무 깁니다(${v.length}자, 최대 ${MAX_SECRET_BYTES}자).`);
  return v;
}

/** 보관소 항목 이름이 될 연결 ID. 이메일 같은 개인 정보가 항목 이름에 들어가지 않게 ID 모양만 받는다. */
function checkId(id: string): string {
  if (!/^[a-z0-9_]{1,64}$/.test(id)) throw new IrisError('bad_secret_id', '보관소 항목 이름은 연결 ID여야 합니다.');
  return id;
}

export class MemorySecretStore implements SecretStore {
  readonly kind = 'memory';
  private m = new Map<string, string>();
  get(id: string) {
    return this.m.get(checkId(id)) ?? null;
  }
  has(id: string) {
    return this.m.has(checkId(id));
  }
  set(id: string, value: string) {
    this.m.set(checkId(id), checkSecret(value));
  }
  delete(id: string) {
    return this.m.delete(checkId(id));
  }
}

/** CLI 시험용: 여러 프로세스가 같은 값을 보도록 파일(JSON)에 둔다. 평문이므로 시험(IRIS_TEST=1)에서만 열린다. */
export class FileSecretStore implements SecretStore {
  readonly kind = 'file';
  readonly path: string;
  constructor(path: string) {
    this.path = path;
    if (process.env.IRIS_TEST !== '1') throw new IrisError('test_only', '파일 비밀값 보관소는 시험(IRIS_TEST=1)에서만 쓸 수 있습니다.');
  }
  private load(): Record<string, string> {
    return existsSync(this.path) ? JSON.parse(readFileSync(this.path, 'utf8')) : {};
  }
  private save(m: Record<string, string>) {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(m), { mode: 0o600 });
  }
  get(id: string) {
    return this.load()[checkId(id)] ?? null;
  }
  has(id: string) {
    return checkId(id) in this.load();
  }
  set(id: string, value: string) {
    const m = this.load();
    m[checkId(id)] = checkSecret(value);
    this.save(m);
  }
  delete(id: string) {
    const m = this.load();
    if (!(checkId(id) in m)) return false;
    delete m[id];
    this.save(m);
    return true;
  }
}

const SECURITY = '/usr/bin/security';
/** security의 "항목 없음" 종료 코드(errSecItemNotFound). */
const NOT_FOUND = 44;

/** macOS 키체인(로그인 키체인의 일반 암호 항목). */
export class KeychainSecretStore implements SecretStore {
  readonly kind = 'keychain';
  /** 시험에서 어떤 인자로 security를 불렀는지 본다(비밀값이 인자에 없는지 확인용). */
  onSpawn: ((args: string[]) => void) | null = null;
  readonly service: string;
  private readonly bin: string;
  /** bin은 시험에서 가짜 security를 쓰려고만 바꾼다(운영은 /usr/bin/security). */
  constructor(service = 'iris.connect', bin = SECURITY) {
    this.service = service;
    this.bin = bin;
    if (!/^[a-z0-9.]+$/.test(service)) throw new IrisError('bad_secret_id', '키체인 서비스 이름이 올바르지 않습니다.');
  }

  private run(args: string[], input?: string): { code: number | null; stdout: string } {
    if (process.platform !== 'darwin') throw new IrisError('keychain_unavailable', '비밀값 보관(키체인)은 macOS에서만 됩니다.');
    this.onSpawn?.(args);
    const r = spawnSync(this.bin, args, { input: input ?? '', encoding: 'utf8', timeout: 20_000, stdio: ['pipe', 'pipe', 'pipe'] });
    // 오류 글(stderr)은 옮기지 않는다: -i 실패 때 넘긴 명령(16진수 값)이 그대로 찍힌다.
    if (r.error) throw new IrisError('keychain_error', `키체인을 부르지 못했습니다(${(r.error as NodeJS.ErrnoException).code ?? 'error'}). 키체인이 잠겨 있거나 응답이 없을 수 있습니다.`, 500);
    return { code: r.status, stdout: r.stdout };
  }

  private fail(what: string, code: number | null): never {
    throw new IrisError('keychain_error', `키체인 ${what}에 실패했습니다(security 종료 코드 ${code}). 키체인이 잠겨 있으면 풀고 다시 하세요.`, 500);
  }

  get(id: string): string | null {
    const r = this.run(['find-generic-password', '-s', this.service, '-a', checkId(id), '-w']);
    if (r.code === NOT_FOUND) return null;
    if (r.code !== 0) this.fail('읽기', r.code);
    return r.stdout.replace(/\n$/, '');
  }

  has(id: string): boolean {
    // -w · -g 없이 부르면 속성만 나오고 값은 나오지 않는다.
    const r = this.run(['find-generic-password', '-s', this.service, '-a', checkId(id)]);
    if (r.code === NOT_FOUND) return false;
    if (r.code !== 0) this.fail('조회', r.code);
    return true;
  }

  set(id: string, value: string): void {
    const v = checkSecret(value);
    const hex = Buffer.from(v, 'utf8').toString('hex');
    // security -i는 안의 명령이 실패해도 종료 코드 0으로 끝날 수 있다 → 넣기 전 값을 알아 두고, 다시 읽은 값과 견준다.
    const prev = this.get(id);
    // 명령줄 인자는 "-i" 하나. 넣을 명령(값 포함)은 표준 입력으로만 간다.
    const r = this.run(['-i'], `add-generic-password -U -s ${this.service} -a ${checkId(id)} -X ${hex}\n`);
    if (r.code !== 0) this.fail('저장', r.code);
    const got = this.get(id);
    if (got === v) return;
    // 그대로면(넣기가 실패해 아무것도 바뀌지 않았다) 예전의 유효한 값을 지우지 않는다.
    if (got === prev) throw new IrisError('keychain_error', '키체인 저장에 실패했습니다(값이 바뀌지 않았습니다 — 예전 값은 그대로입니다). 키체인이 잠겨 있으면 풀고 다시 하세요.', 500);
    // 잘리거나 바뀌어 들어갔다. 망가진 항목을 남기지 않는다.
    {
      try {
        this.delete(id);
      } catch {}
      throw new IrisError('keychain_error', '키체인에 넣은 값이 다시 읽은 값과 다릅니다. 항목을 지웠습니다. 다시 넣어 주세요.', 500);
    }
  }

  delete(id: string): boolean {
    const r = this.run(['delete-generic-password', '-s', this.service, '-a', checkId(id)]);
    if (r.code === NOT_FOUND) return false;
    if (r.code !== 0) this.fail('지우기', r.code);
    return true;
  }
}

/** 운영에서 쓸 보관소. 시험(IRIS_TEST=1)에서는 실제 키체인을 고르지 않는다. */
let testMemory: MemorySecretStore | null = null;
export function defaultSecretStore(): SecretStore {
  if (process.env.IRIS_TEST === '1') {
    if (process.env.IRIS_SECRETS_FILE) return new FileSecretStore(process.env.IRIS_SECRETS_FILE);
    return (testMemory ??= new MemorySecretStore());
  }
  return new KeychainSecretStore();
}
